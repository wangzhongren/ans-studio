import { BusySpinner } from "@/chat/BusySpinner";
import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { useLocaleState, useT, type MessageKey } from "@/i18n";
import messages from "@/i18n/two-roles.json";
import type { DirectDeliveryPlanningView, DirectDeliveryView, ReviewMode, ReviewRisk } from "@/lib/platform";
import "@/chat/planning-delivery-changes.css";

const stageLabels = {
  queued: "ui.directDelivery.activityReceived",
  drafting: "ui.directDelivery.activityPlanningStarted",
  correcting: "ui.directDelivery.planning.correcting",
  "awaiting-approval": "ui.directDelivery.activityPlanningCompleted",
  complete: "ui.directDelivery.activityPlanningCompleted",
  attention: "ui.directDelivery.activityIssue",
} satisfies Record<DirectDeliveryPlanningView["status"], MessageKey>;

const issueLabels = {
  format: "ui.directDelivery.planning.invalidFormat",
  interrupted: "main.directDelivery.handbackInterrupted",
  failed: "ui.directDelivery.planning.failed",
} satisfies Record<NonNullable<DirectDeliveryPlanningView["issue"]>["kind"], MessageKey>;

export function PlanningDeliveryReply({ deliveryId, planning, stale, animateReceipt, planningActive, historical }: {
  deliveryId: string;
  planning: DirectDeliveryPlanningView;
  stale: boolean;
  animateReceipt: boolean;
  planningActive: boolean;
  historical?: boolean;
}) {
  const t = useT();
  const { contract, status } = planning;
  const issue = stale || historical ? undefined : planning.issue;
  const issueMessage = issue && (status !== "correcting" || issue.kind !== "format") ? t(issueLabels[issue.kind]) : undefined;
  const working = !historical && !animateReceipt && (status === "drafting" || (status === "correcting" && planningActive));
  if (stale && !contract) return null;

  return (
    <section className="planning-delivery-changes planning-change-response planning-contract-reply"
      aria-label={t("ui.directDelivery.planning")} data-planning-reply={deliveryId} data-planning-stage={stale ? undefined : status}>
      <DeliveryRoleAvatar role="planning" />
      <div>
        <div className="planning-change-author">{t("ui.directDelivery.planning")}</div>
        {!stale && (!historical || status === "complete") ? (
          <p className="planning-change-text planning-live-label planning-delivery-event" role={historical ? undefined : "status"}
            data-event-id={animateReceipt ? `${deliveryId}:received` : undefined}
            data-event-kind={animateReceipt || status === "queued" ? "request-received" : undefined}
            data-entering={animateReceipt || undefined}>
            {working ? <BusySpinner /> : null}
            <span>{t(animateReceipt ? stageLabels.queued : stageLabels[status], { count: planning.correctionCount })}</span>
          </p>
        ) : null}
        {issue && (issueMessage || issue.fields?.length) ? (
          <p className="planning-change-text" data-planning-issue={issue.kind}>
            {issueMessage}
            {issue.fields?.length ? <code className="planning-contract-fields">{issue.fields.join(" · ")}</code> : null}
          </p>
        ) : null}
        {contract ? <PlanningContractDetails key={contract.digest} contract={contract} /> : null}
      </div>
    </section>
  );
}

export function ReviewPlan({ mode, risk, joint, proposed }: {
  mode?: ReviewMode; risk?: ReviewRisk; joint?: boolean; proposed?: boolean;
}) {
  const copy = messages[useLocaleState((state) => state.locale)];
  if (!mode || !risk) return null;
  return (
    <section className="planning-contract-section" data-review-mode={mode}>
      <strong>{proposed ? copy.proposed + " · " : ""}{copy[mode]}</strong> · {joint ? copy.joint + " · " : ""}{copy.scope}
      <p className="direct-delivery-body">{risk.basis}</p>
      <ul>{(["payment", "access", "migration", "requested"] as const).map((key) =>
        <li key={key}>{copy[key]} · {risk[key] ? copy.yes : copy.no}</li>)}</ul>
    </section>
  );
}

export function ReviewProgress({ delivery, compact = false }: { delivery: DirectDeliveryView; compact?: boolean }) {
  const t = useT();
  const copy = messages[useLocaleState((state) => state.locale)];
  const { review, verification, receipt } = delivery;
  if (!review) return null;
  const { mode, active, judged, total, blocked } = review;
  const report = verification?.judge === review.judge ? verification : undefined;
  const defects = report?.rows.some((row) => row.status === "defect");
  const missing = report?.rows.some((row) => row.status === "missing" && !row.acceptedMissing);
  const accepted = report?.rows.some((row) => row.acceptedMissing);
  const verdict = defects ? missing ? copy.issues : copy.rework : missing ? copy.evidence
    : accepted ? copy.approvedMissing : report?.rows.length === total && total > 0 ? copy.passed : undefined;
  return (
    <section className="direct-workspace-card" data-review-judge={review.judge}>
      <strong>{copy[mode]} · {copy.judged} {judged}/{total}</strong>
      {active && mode === "execution" ? <span> · {t("shared.common.working")}</span> : null}
      {mode === "independent" ? <p className="direct-workspace-meta">{copy.temporary} · {
        active ? copy.reviewing : report ? copy.submitted : judged > 0 ? copy.arrived : copy.notActive
      }</p> : null}
      {verdict ? <p className="direct-delivery-body">{verdict}</p> : null}
      {blocked ? <p className="direct-delivery-body">{copy.blocked} · {blocked}</p> : null}
      {!compact ? <>
        <ReviewPlan mode={mode} risk={review.risk} joint={delivery.joint} />
        <p className="direct-workspace-meta">{copy.delivery} · {receipt ? t("ui.durableWorkflow.status.delivered")
          : delivery.approval?.kind === "delivery" ? t("ui.directDelivery.activityDeliveryApproval") : copy.pendingReceipt}</p>
      </> : null}
    </section>
  );
}

export function PlanningContractDetails({ contract }: { contract: NonNullable<DirectDeliveryPlanningView["contract"]> }) {
  const t = useT();
  const copy = messages[useLocaleState((state) => state.locale)];
  return (
    <details className="planning-contract-details" data-planning-contract={contract.digest}>
      <summary>{t("ui.durableWorkflow.milestone.contract")}</summary>
      <ReviewPlan mode={contract.reviewMode} risk={contract.reviewRisk} />
      <section className="planning-contract-section" data-planning-objectives>
        <h3>{t("ui.directDelivery.planning.objectives")}</h3>
        <ul>{contract.objectives.map((objective, index) => <li key={index}>{objective}</li>)}</ul>
      </section>
      <section className="planning-contract-section" data-planning-work-items>
        <h3>{t("ui.directDelivery.workspace.executionOrders")}</h3>
        <ul>{contract.workItems.map(({ id, roleId }) => (
          <li key={id}><code>{id}</code> · {t("shared.common.role")} <code>{roleId}</code></li>
        ))}</ul>
      </section>
      {contract.reviewTeams?.length ? (
        <section className="planning-contract-section" data-planning-review-teams>
          <h3>{contract.reviewMode === "independent" ? copy.independent : t("ui.directDelivery.acceptance")}</h3>
          <ul>{contract.reviewTeams.map(({ id, duty, criterionIds }) => (
            <li key={id} data-review-team={id}>
              <code>{id}</code> · {duty}
              <div>{t("ui.directDelivery.planning.acceptanceCriteria")} · <code>{criterionIds.join(" · ")}</code></div>
            </li>
          ))}</ul>
        </section>
      ) : null}
      <section className="planning-contract-section" data-planning-criteria>
        <h3>{t("ui.directDelivery.planning.acceptanceCriteria")}</h3>
        <ul>{contract.acceptance.map(({ id, behavior }) => <li key={id}><code>{id}</code> · {behavior}</li>)}</ul>
      </section>
    </details>
  );
}
