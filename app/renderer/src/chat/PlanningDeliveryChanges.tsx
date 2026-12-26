import { ChevronRight, CircleAlert } from "lucide-react";
import { BusySpinner } from "@/chat/BusySpinner";
import { DelegationNotice } from "@/chat/DelegationNotice";
import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { ReviewPlan } from "@/chat/PlanningDeliveryReply";
import { Button } from "@/components/ui/button";
import { useT, type MessageKey } from "@/i18n";
import type { DirectDeliveryView } from "@/lib/platform";
import { openDrawerTab, useDrawerStore } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";
import "@/chat/planning-delivery-changes.css";

type Change = NonNullable<DirectDeliveryView["change"]>;

const changeLabels = {
  reviewing: "ui.directDelivery.change.reviewing",
  clarifying: "ui.directDelivery.change.clarifying",
  "awaiting-approval": "ui.directDelivery.change.awaitingApproval",
  applying: "ui.directDelivery.change.applying",
} satisfies Record<Change["status"], MessageKey>;

export function PlanningDeliveryChanges({ messages, historical }: {
  messages: NonNullable<DirectDeliveryView["changeMessages"]>;
  historical?: boolean;
}) {
  const t = useT();
  if (!messages.length) return null;
  return (
    <section className="planning-delivery-changes" aria-label={t("ui.directDelivery.change.label")}>
      <ol className="planning-change-messages" role={historical ? undefined : "log"}
        aria-live={historical ? undefined : "polite"} aria-relevant={historical ? undefined : "additions text"}>
        {messages.map((message) => message.kind === "input" ? (
          <li className="chat-row planning-change-message" key={message.id} data-change-message={message.id} data-kind={message.kind}>
            <p className="msg msg-user planning-change-text">{message.text}</p>
          </li>
        ) : (
          <li className="planning-change-message planning-change-response" key={message.id} data-change-message={message.id} data-kind={message.kind}>
            <DeliveryRoleAvatar role="planning" />
            <div>
              <div className="planning-change-author">{t("ui.directDelivery.planning")}</div>
              {message.kind === "clarification" ? <strong>{t("ui.directDelivery.change.question")}</strong> : null}
              <p className="planning-change-text">{message.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function PendingPlanningChange({ delivery }: { delivery: DirectDeliveryView }) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const drawerTab = useDrawerStore((state) => state.tab);
  const { change, changeMessages = [] } = delivery;
  if (!change) return null;
  // A failed review or application can offer retry-change before its phase changes.
  const pending = delivery.approval?.kind === "change" ? delivery.approval : undefined;
  const reviewing = !pending && change.status === "reviewing" && delivery.rolesActivity?.planning === true;
  const summary = change.summary && !changeMessages.some((message) => message.kind === "proposal" && message.text === change.summary)
    ? change.summary : undefined;

  return (
    <div className="planning-change-current" data-change-status={change.status}>
      <p className="planning-change-text planning-live-label" role="status">
        {reviewing ? <BusySpinner /> : null}
        <span>{t(pending && change.status !== "awaiting-approval" ? "ui.directDelivery.activityIssue" : changeLabels[change.status])}</span>
      </p>
      {summary ? <p className="planning-change-text">{summary}</p> : null}
      <ReviewPlan mode={change.reviewMode} risk={change.reviewRisk} proposed />
      {change.publicationHeld ? <p className="planning-change-hold" data-publication-held>{t("ui.directDelivery.change.publicationHeld")}</p> : null}
      {pending ? (
        <>
          <dl className="planning-change-impact">
            <dt>{t("ui.directDelivery.change.originalOrder")}</dt><dd><code>{delivery.id}</code></dd>
            {change.affectedItemIds?.length ? <>
              <dt>{t("ui.directDelivery.change.affected")}</dt><dd>{change.affectedItemIds.map((id) => <code key={id}>{id}</code>)}</dd>
            </> : null}
            {change.retainedItemIds?.length ? <>
              <dt>{t("ui.directDelivery.change.retained")}</dt><dd>{change.retainedItemIds.map((id) => <code key={id}>{id}</code>)}</dd>
            </> : null}
          </dl>
          {pending.delegation ? <DelegationNotice approval={pending} modelFailure={delivery.modelFailure} /> : null}
          <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-expanded={drawerOpen && drawerTab === "tasks"}
            onClick={(event) => openDrawerTab("tasks", event.currentTarget)}>
            {t("ui.directDelivery.change.openApproval")}<ChevronRight size={14} aria-hidden="true" />
          </Button>
        </>
      ) : null}
    </div>
  );
}
