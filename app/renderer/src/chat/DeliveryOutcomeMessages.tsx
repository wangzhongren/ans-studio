import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { isExecutionJob } from "@/chat/direct-job-view";
import { useT } from "@/i18n";
import type { DirectDeliveryView } from "@/lib/platform";
import "@/chat/planning-delivery-changes.css";

type Reply = {
  id: string;
  role: "execution" | "verification";
  kind: "worker" | "issue" | "verification" | "delivery";
  text: string;
  title?: string;
  detail?: string;
  verdicts?: ("pass" | "defect" | "missing")[];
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
    replies.set(id, { id, role: "execution", kind: "worker", title: job.title, text: result,
      detail: detail !== result ? detail : undefined });
  }

  const approval = !stale && delivery.approval?.kind === "issue" ? delivery.approval : undefined;
  const issueJob = approval && delivery.jobs.find((job) => job.id === approval.jobId);
  const issueRole = issueJob?.kind === "verification" ? "verification"
    : issueJob && isExecutionJob(issueJob) ? "execution" : undefined;
  const report = delivery.verification;
  const reportText = shortText(report?.summary);
  const reportOwnsIssue = !!reportText && issueRole === "verification" && issueJob?.status === "done";
  if (approval && issueRole && !reportOwnsIssue) {
    const text = shortText(approval.summary);
    const detail = shortText(approval.details) ?? shortText(issueJob?.detail);
    if (text) {
      const id = `${delivery.id}:issue:${approval.id}`;
      replies.set(id, { id, role: issueRole, kind: "issue", title: issueJob?.title, text,
        detail: detail !== text ? detail : undefined });
    }
  }

  if (report && reportText) {
    const id = `${delivery.id}:verification:${report.candidate}`;
    const reason = reportOwnsIssue ? shortText(approval?.details) ?? shortText(approval?.summary) : undefined;
    const statuses = new Set(report.rows.map((row) => row.status));
    if (statuses.size > 1) statuses.delete("pass");
    replies.set(id, { id, role: "verification", kind: "verification", text: reportText,
      detail: reason !== reportText ? reason : undefined, verdicts: [...statuses] });
  }

  const receiptText = shortText(delivery.receipt?.summary);
  if (delivery.receipt && receiptText) {
    const id = `${delivery.id}:delivery:${delivery.receipt.digest}`;
    replies.set(id, { id, role: "execution", kind: "delivery", text: receiptText });
  }
  return [...replies.values()];
}

export function DeliveryOutcomeMessages({ replies }: { replies: readonly Reply[] }) {
  const t = useT();
  if (!replies.length) return null;

  return (
    <ol className="planning-delivery-changes planning-change-messages delivery-outcome-messages" aria-label={t("ui.directDelivery.delivery")}>
      {replies.map((reply) => (
        <li key={reply.id} className="planning-change-response" data-delivery-reply={reply.id}
          data-role={reply.role} data-kind={reply.kind}>
          <DeliveryRoleAvatar role={reply.role} />
          <div className="delivery-outcome-body">
            <div className="planning-change-author">
              {t(reply.role === "execution" ? "ui.directDelivery.execution" : "ui.directDelivery.acceptance")}
            </div>
            <strong className="delivery-outcome-title">
              {reply.title ?? t(reply.kind === "verification" ? "ui.directDelivery.workspace.report" : "ui.directDelivery.receipt")}
            </strong>
            {reply.verdicts?.length ? <p className="planning-change-text">{reply.verdicts.map((status) => t(verdictLabels[status])).join(" · ")}</p> : null}
            <p className="planning-change-text delivery-outcome-summary">{reply.text}</p>
            {reply.detail ? <p className="planning-change-text">{reply.detail}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
