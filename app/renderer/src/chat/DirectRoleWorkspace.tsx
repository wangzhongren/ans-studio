import { ChevronRight, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { approvalLabels, jobLabels } from "@/chat/direct-delivery-labels";
import { hasTwoRoles, isExecutionJob } from "@/chat/direct-job-view";
import { ReviewProgress } from "@/chat/PlanningDeliveryReply";
import { useLocaleState, useT, type MessageKey } from "@/i18n";
import messages from "@/i18n/two-roles.json";
import type { DirectDeliveryView } from "@/lib/platform";
import { openDrawerTab, queueDrawerFocus, useDrawerStore } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";
import "@/chat/direct-role-workspace.css";

type Job = DirectDeliveryView["jobs"][number];
type Report = NonNullable<DirectDeliveryView["verification"]>;
type Approval = NonNullable<DirectDeliveryView["approval"]>;
export type DirectWorkspaceRole = "execution" | "verification";

const criterionLabels = {
  pass: "ui.directDelivery.workspace.criterionPass",
  defect: "ui.directDelivery.workspace.criterionDefect",
  missing: "ui.directDelivery.workspace.criterionMissing",
} satisfies Record<Report["rows"][number]["status"], MessageKey>;

function DirectIssueDetails({ approval, job }: { approval: Approval; job?: Job }) {
  const details = approval.details?.trim();
  return (
    <>
      {job ? <p className="direct-issue-job">{job.title} · {job.role}</p> : null}
      {details && details !== approval.summary.trim() ? <p className="direct-issue-details">{details}</p> : null}
      {approval.options.length ? (
        <ul className="direct-issue-options">
          {approval.options.map((option) => <li key={option.id}>{option.label}</li>)}
        </ul>
      ) : null}
    </>
  );
}

function WorkOrder({ job, role, stale, hasReceipt, workerLabel }: {
  job: Job; role: DirectWorkspaceRole; stale: boolean; hasReceipt: boolean; workerLabel?: string;
}) {
  const t = useT();
  const assignee = job.kind === "worker" ? job.role : t(role === "execution" ? "ui.directDelivery.execution" : "ui.directDelivery.acceptance");
  const unknown = stale && job.status === "active";
  const statusLabel = unknown ? "ui.directDelivery.workspace.statusUnavailable"
    : job.status === "done" && !job.result ? "ui.directDelivery.workspace.jobClosed" : jobLabels[job.status];
  const workerSummary = job.kind === "worker" && job.status === "done" && job.result && job.detail !== job.result ? job.detail : undefined;
  return (
    <li className="direct-workspace-card" data-work-order={job.id} data-job-kind={job.kind}>
      <div className="direct-workspace-card-heading">
        <div>
          <h3>{job.title}</h3>
          <p className="direct-workspace-meta">{assignee}{workerLabel ? " · " + workerLabel : null}</p>
        </div>
        <span className="direct-workspace-status" data-status={unknown ? "unknown" : job.status}>{t(statusLabel)}</span>
      </div>
      {job.result ? <p className="direct-workspace-result" data-workspace-receipt={hasReceipt || undefined}>{job.result}</p> : null}
      {workerSummary ? (
        <details className="direct-workspace-worker-report">
          <summary>{t("ui.directDelivery.workspace.workerReport")}</summary>
          <p className="direct-workspace-result">{workerSummary}</p>
        </details>
      ) : null}
      {job.paths?.length ? (
        <ul className="direct-workspace-paths" aria-label={t("ui.directDelivery.workspace.paths")}>
          {job.paths.map((file) => <li key={file}><code>{file}</code></li>)}
        </ul>
      ) : null}
    </li>
  );
}

function VerificationReport({ report }: { report: Report }) {
  const t = useT();
  const copy = messages[useLocaleState((state) => state.locale)];
  return (
    <section className="direct-workspace-report" aria-labelledby="direct-workspace-report-title">
      <h2 id="direct-workspace-report-title">{report.judge === "convener" ? copy.executionReport
        : report.judge === "verifier" ? copy.independentReport : t("ui.directDelivery.workspace.report")}</h2>
      <p className="direct-workspace-summary">{report.summary}</p>
      <p className="direct-workspace-meta">{t("ui.directDelivery.workspace.verifiedCandidate")} <code>{report.candidate}</code></p>
      <ul className="direct-workspace-list">
        {report.rows.map((row) => (
          <li className="direct-workspace-card" key={row.id} data-criterion={row.id}>
            <div className="direct-workspace-card-heading">
              <h3><code>{row.id}</code> {row.behavior}</h3>
              <span className="direct-workspace-status" data-status={row.status}>{t(criterionLabels[row.status])}</span>
            </div>
            {row.detail ? <p className="direct-workspace-result">{row.detail}</p> : null}
            {row.status === "missing" && row.acceptedMissing ? (
              <p className="direct-workspace-meta">{t("ui.directDelivery.workspace.acceptedMissing")}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DirectRoleWorkspace({ role, delivery, stale, insideDrawer = false }: {
  role: DirectWorkspaceRole;
  delivery?: DirectDeliveryView | null;
  stale: boolean;
  insideDrawer?: boolean;
}) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const tab = useDrawerStore((state) => state.tab);
  const execution = role === "execution";
  const copy = messages[useLocaleState((state) => state.locale)];
  const combined = execution && hasTwoRoles(delivery);
  const activeWorkerCount = execution && !stale ? delivery?.activeWorkers?.length ?? 0 : 0;
  const jobs = delivery?.jobs.filter((job) => execution ? isExecutionJob(job, delivery) || combined && job.kind === "verification"
    : job.kind === "verification" && !isExecutionJob(job, delivery)) ?? [];
  const report = combined || !execution ? delivery?.verification : undefined;
  const members = [...new Set(delivery?.planning?.contract?.workItems.map((item) => item.roleId))];
  const approval = delivery?.approval;
  const approvalJob = jobs.find((job) => job.id === approval?.jobId);
  const pending = !!approval && approval.kind !== "change" && (!!approvalJob
    || (execution && approval.kind === "contract") || ((!execution || combined) && approval.kind === "delivery"));
  const tasksOpen = drawerOpen && tab === "tasks";
  const receipt = delivery?.receipt;
  const receiptJob = execution && receipt ? jobs.find((job) => job.kind === "delivery" && job.result === receipt.summary) : undefined;
  const openTasks = (invoker: HTMLButtonElement) => {
    if (insideDrawer) {
      queueDrawerFocus("#drawer-close");
      openDrawerTab("tasks");
    } else {
      openDrawerTab("tasks", invoker);
    }
  };

  return (
    <section className="direct-role-workspace" data-role-workspace={role}
      aria-label={t(execution ? "ui.directDelivery.workspace.executionOrders" : "ui.directDelivery.workspace.verificationOrders")}>
      {combined && members.length ? <p className="direct-workspace-meta">{copy.team} · {members.join(" · ")}</p> : null}
      {activeWorkerCount > 0 ? (
        <p className="direct-workspace-meta" data-execution-workers={activeWorkerCount} role="status">
          {t("ui.directDelivery.activeWorkers", { count: activeWorkerCount })}
        </p>
      ) : null}
      {stale ? (
        <p className="direct-workspace-notice" role="status"><CircleAlert size={16} aria-hidden="true" />
          {t(delivery ? "ui.directDelivery.workspace.stale" : "ui.directDelivery.workspace.unavailable")}
        </p>
      ) : null}
      {delivery?.change?.publicationHeld && !stale ? (
        <p className="direct-workspace-notice" role="status" data-publication-held>
          <CircleAlert size={16} aria-hidden="true" />{t("ui.directDelivery.change.publicationHeld")}
        </p>
      ) : null}
      {pending && approval ? (
        <div className="direct-workspace-notice" data-workspace-approval={approval.kind}>
          <CircleAlert size={16} aria-hidden="true" />
          <div role={approval.kind === "issue" ? "status" : undefined}>
            <strong>{t(approvalLabels[approval.kind])}</strong>
            <p>{approval.summary}</p>
            {approval.kind === "issue" && !stale ? <DirectIssueDetails approval={approval} job={approvalJob} /> : null}
          </div>
          {!stale ? (
            <Button type="button" size="sm" variant="outline" aria-haspopup={insideDrawer ? undefined : "dialog"} aria-expanded={tasksOpen}
              onClick={(event) => openTasks(event.currentTarget)}>
              {t("ui.directDelivery.workspace.openDecision")}<ChevronRight size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : null}
      {delivery === undefined ? <p className="direct-workspace-empty" role="status">{t("ui.directDelivery.workspace.loading")}</p> : null}
      {delivery !== undefined && jobs.length === 0 && !report && !pending && (!stale || !!delivery) ? (
        <p className="direct-workspace-empty">{t(execution ? "ui.directDelivery.workspace.executionEmpty" : "ui.directDelivery.workspace.verificationEmpty")}</p>
      ) : null}
      {delivery?.review && !stale ? <ReviewProgress delivery={delivery} /> : null}
      {report ? <VerificationReport report={report} /> : null}
      {jobs.length > 0 ? (
        <ul className="direct-workspace-list" aria-label={t(execution ? "ui.directDelivery.workspace.executionOrders" : "ui.directDelivery.workspace.verificationOrders")}>
          {jobs.map((job) => <WorkOrder key={job.id} job={job}
            workerLabel={combined && job.kind === "worker" ? copy.tests : undefined}
            role={job.kind === "verification" && !isExecutionJob(job, delivery ?? undefined) ? "verification" : role}
            stale={stale} hasReceipt={job.id === receiptJob?.id} />)}
        </ul>
      ) : null}
      {receipt && !receiptJob ? (
        <p className="direct-workspace-receipt" data-workspace-receipt>{receipt.summary}</p>
      ) : null}
      {!pending || stale ? (
        <Button className="direct-workspace-open-logs" type="button" size="sm" variant="ghost"
          aria-haspopup={insideDrawer ? undefined : "dialog"} aria-expanded={tasksOpen} onClick={(event) => openTasks(event.currentTarget)}>
          {t("ui.directDelivery.workspace.openLogs")}<ChevronRight size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </section>
  );
}
