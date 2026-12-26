import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { isExecutionJob } from "@/chat/direct-job-view";
import { useLocaleState, useT } from "@/i18n";
import messages from "@/i18n/two-roles.json";
import type { DirectDeliveryView } from "@/lib/platform";
import "@/chat/planning-delivery-changes.css";

type Reply = {
  id: string;
  role: "execution" | "verification";
  kind: "worker" | "issue" | "verification" | "delivery";
  text: string;
  revisionInputId?: string | null;
  title?: string;
  detail?: string;
  verdicts?: ("pass" | "defect" | "missing")[];
  judge?: "convener" | "verifier";
  acceptedMissing?: boolean;
};

const verdictLabels = {
  pass: "ui.directDelivery.workspace.criterionPass",
  defect: "ui.directDelivery.workspace.criterionDefect",
  missing: "ui.directDelivery.workspace.criterionMissing",
} as const;

function shortText(text?: string) {
  const full = text?.trim();
  if (!full) return undefined;
  const preview = Array.from(full.split(/\r?\n/).slice(0, 4).join("\n")).slice(0, 420).join("");
  return preview.length < full.length ? preview.trimEnd() + "…" : preview;
}

export function deliveryOutcomeReplies(delivery: DirectDeliveryView | null | undefined, stale: boolean): Reply[] {
  if (!delivery) return [];
  const replies = new Map<string, Reply>();
  for (const job of delivery.jobs) {
    const result = job.kind === "worker" && job.status === "done" ? shortText(job.result) : undefined;
    if (!result) continue;
    const id = `${delivery.id}:worker:${job.id}`;
    const detail = shortText(job.detail);
    replies.set(id, { id, role: "execution", kind: "worker", title: job.title, text: result, revisionInputId: job.revisionInputId,
      detail: detail !== result ? detail : undefined });
  }

  const approval = !stale && delivery.approval?.kind === "issue" ? delivery.approval : undefined;
  const issueJob = approval && delivery.jobs.find((job) => job.id === approval.jobId);
  const issueRole = issueJob && isExecutionJob(issueJob, delivery) ? "execution"
    : issueJob?.kind === "verification" ? "verification" : undefined;
  const reports: NonNullable<DirectDeliveryView["chatVerification"]> = delivery.chatVerification
    ?? (delivery.verification ? [delivery.verification] : []);
  const issueReports = issueJob?.kind === "verification" && issueJob.status === "done" && issueJob.revisionInputId !== null
    ? reports.filter((report) => report.candidate === delivery.verification?.candidate && shortText(report.summary)
      && report.revisionInputId === issueJob.revisionInputId) : [];
  const owner = issueReports.length === 1 ? issueReports[0] : undefined;
  if (approval && issueRole && !owner) {
    const text = shortText(approval.summary);
    const detail = shortText(approval.details) ?? shortText(issueJob?.detail);
    if (text) {
      const id = `${delivery.id}:issue:${approval.id}`;
      replies.set(id, { id, role: issueRole, kind: "issue", title: issueJob?.title, text, revisionInputId: issueJob?.revisionInputId,
        detail: detail !== text ? detail : undefined });
    }
  }

  const unassignedOccurrences = new Map<string, number>();
  for (const report of reports) {
    const reportText = shortText(report.summary);
    if (!reportText) continue;
    const suffix = typeof report.revisionInputId === "string" ? `:revision:${report.revisionInputId}`
      : report.revisionInputId === null ? ":unassigned" : "";
    const reportId = `${delivery.id}:verification:${report.candidate}${suffix}`;
    let id = reportId;
    if (report.revisionInputId === null) {
      // Unassigned reports may come from separate replans with the same candidate.
      const occurrence = (unassignedOccurrences.get(reportId) ?? 0) + 1;
      unassignedOccurrences.set(reportId, occurrence);
      if (occurrence > 1) id = `${reportId}:${occurrence}`;
    }
    const reason = report === owner ? shortText(approval?.details) ?? shortText(approval?.summary) : undefined;
    const statuses = new Set(report.rows.map((row) => row.status));
    if (statuses.size > 1) statuses.delete("pass");
    replies.set(id, { id, role: report.judge === "convener" ? "execution" : "verification",
      kind: "verification", judge: report.judge, text: reportText, revisionInputId: report.revisionInputId,
      acceptedMissing: !!report.judge && report.rows.some((row) => row.acceptedMissing),
      detail: reason !== reportText ? reason : undefined, verdicts: [...statuses] });
  }

  const receiptText = shortText(delivery.receipt?.summary);
  if (delivery.receipt && receiptText) {
    const id = `${delivery.id}:delivery:${delivery.receipt.digest}`;
    replies.set(id, { id, role: "execution", kind: "delivery", text: receiptText, revisionInputId: delivery.receiptRevisionInputId });
  }
  return [...replies.values()];
}

export function DeliveryOutcomeMessages({ replies, revisionInputId }: { replies: readonly Reply[]; revisionInputId?: string }) {
  const t = useT();
  const copy = messages[useLocaleState((state) => state.locale)];
  if (!replies.length) return null;

  return (
    <ol className="planning-delivery-changes planning-change-messages delivery-outcome-messages"
      aria-label={t("ui.directDelivery.delivery")} data-revision-input={revisionInputId}>
      {replies.map((reply) => (
        <li key={reply.id} className="planning-change-response" data-delivery-reply={reply.id}
          data-role={reply.role} data-kind={reply.kind}>
          <DeliveryRoleAvatar role={reply.role} />
          <div className="delivery-outcome-body">
            <div className="planning-change-author">
              {t(reply.role === "execution" ? "ui.directDelivery.execution" : "ui.directDelivery.acceptance")}
            </div>
            <strong className="delivery-outcome-title">
              {reply.title ?? (reply.judge === "convener" ? copy.executionReport : reply.judge === "verifier"
                ? copy.independentReport : t(reply.kind === "verification" ? "ui.directDelivery.workspace.report" : "ui.directDelivery.receipt"))}
            </strong>
            {reply.verdicts?.length ? <p className="planning-change-text">{reply.verdicts.map((status) => t(verdictLabels[status])).join(" · ")}</p> : null}
            {reply.acceptedMissing ? <p className="planning-change-text">{copy.approvedMissing}</p> : null}
            <p className="planning-change-text delivery-outcome-summary">{reply.text}</p>
            {reply.detail ? <p className="planning-change-text">{reply.detail}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
