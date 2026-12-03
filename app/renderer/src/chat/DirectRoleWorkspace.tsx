import { ChevronRight, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { approvalLabels, jobLabels } from "@/chat/direct-delivery-labels";
import { isExecutionJob } from "@/chat/direct-job-view";
import { useT, type MessageKey } from "@/i18n";
import type { DirectDeliveryView } from "@/lib/platform";
import { openDrawerTab, useDrawerStore } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";
import "@/chat/direct-role-workspace.css";

type Job = DirectDeliveryView["jobs"][number];
type Report = NonNullable<DirectDeliveryView["verification"]>;
export type DirectWorkspaceRole = "execution" | "verification";

const criterionLabels = {
  pass: "ui.directDelivery.workspace.criterionPass",
  defect: "ui.directDelivery.workspace.criterionDefect",
  missing: "ui.directDelivery.workspace.criterionMissing",
} satisfies Record<Report["rows"][number]["status"], MessageKey>;

function WorkOrder({ job, role, stale, hasReceipt }: { job: Job; role: DirectWorkspaceRole; stale: boolean; hasReceipt: boolean }) {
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
          <p className="direct-workspace-meta">{assignee}</p>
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
  return (
    <section className="direct-workspace-report" aria-labelledby="direct-workspace-report-title">
      <h2 id="direct-workspace-report-title">{t("ui.directDelivery.workspace.report")}</h2>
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

export function DirectRoleWorkspace({ role, delivery, stale }: {
  role: DirectWorkspaceRole;
  delivery?: DirectDeliveryView | null;
  stale: boolean;
}) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const tab = useDrawerStore((state) => state.tab);
  const execution = role === "execution";
  const jobs = delivery?.jobs.filter((job) => execution ? isExecutionJob(job) : job.kind === "verification") ?? [];
  const report = execution ? undefined : delivery?.verification;
  const approval = delivery?.approval;
  const pending = !!approval && approval.kind !== "change" && (jobs.some((job) => job.id === approval.jobId)
    || (execution ? approval.kind === "contract" : approval.kind === "delivery"));
  const tasksOpen = drawerOpen && tab === "tasks";
  const receipt = delivery?.receipt;
  const receiptJob = execution && receipt ? jobs.find((job) => job.kind === "delivery" && job.result === receipt.summary) : undefined;

  return (
    <section className="direct-role-workspace" data-role-workspace={role}
      aria-label={t(execution ? "ui.directDelivery.workspace.executionOrders" : "ui.directDelivery.workspace.verificationOrders")}>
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
          <div><strong>{t(approvalLabels[approval.kind])}</strong><p>{approval.summary}</p></div>
          {!stale ? (
            <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-expanded={tasksOpen}
              onClick={(event) => openDrawerTab("tasks", event.currentTarget)}>
              {t("ui.directDelivery.workspace.openDecision")}<ChevronRight size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : null}
      {delivery === undefined ? <p className="direct-workspace-empty" role="status">{t("ui.directDelivery.workspace.loading")}</p> : null}
      {delivery !== undefined && jobs.length === 0 && !report && !pending && (!stale || !!delivery) ? (
        <p className="direct-workspace-empty">{t(execution ? "ui.directDelivery.workspace.executionEmpty" : "ui.directDelivery.workspace.verificationEmpty")}</p>
      ) : null}
      {report ? <VerificationReport report={report} /> : null}
      {jobs.length > 0 ? (
        <ul className="direct-workspace-list" aria-label={t(execution ? "ui.directDelivery.workspace.executionOrders" : "ui.directDelivery.workspace.verificationOrders")}>
          {jobs.map((job) => <WorkOrder key={job.id} job={job} role={role} stale={stale} hasReceipt={job.id === receiptJob?.id} />)}
        </ul>
      ) : null}
      {receipt && !receiptJob ? (
        <p className="direct-workspace-receipt" data-workspace-receipt>{receipt.summary}</p>
      ) : null}
      {!pending || stale ? (
        <Button className="direct-workspace-open-logs" type="button" size="sm" variant="ghost"
          aria-haspopup="dialog" aria-expanded={tasksOpen} onClick={(event) => openDrawerTab("tasks", event.currentTarget)}>
          {t("ui.directDelivery.workspace.openLogs")}<ChevronRight size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </section>
  );
}
