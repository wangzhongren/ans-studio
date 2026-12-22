import { BusySpinner } from "@/chat/BusySpinner";
import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { useT, type MessageKey } from "@/i18n";
import type { DirectDeliveryPlanningView } from "@/lib/platform";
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

export function PlanningContractDetails({ contract }: { contract: NonNullable<DirectDeliveryPlanningView["contract"]> }) {
  const t = useT();
  return (
    <details className="planning-contract-details" data-planning-contract={contract.digest}>
      <summary>{t("ui.durableWorkflow.milestone.contract")}</summary>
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
          <h3>{t("ui.directDelivery.acceptance")}</h3>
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
