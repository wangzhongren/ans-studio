import { ChevronRight, CircleAlert, CircleCheck, ClipboardCheck, Dot } from "lucide-react";
import { BusySpinner } from "@/chat/BusySpinner";
import { DelegationNotice, ModelFailureNotice } from "@/chat/DelegationNotice";
import { Button } from "@/components/ui/button";
import { PendingPlanningChange } from "@/chat/PlanningDeliveryChanges";
import { ReviewProgress } from "@/chat/PlanningDeliveryReply";
import { currentDeliveryRoleWork, isExecutionJob } from "@/chat/direct-job-view";
import { useT, type MessageKey } from "@/i18n";
import type { DirectDeliveryView } from "@/lib/platform";
import { openDrawerTab, useDrawerStore } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";
import "@/chat/planning-delivery-activity.css";

const currentLabels = {
  "request-received": "ui.directDelivery.activityReceived",
  "planning-active": "ui.directDelivery.planning",
  "execution-active": "ui.directDelivery.execution",
  "verification-active": "ui.reportCard.independentAcceptance",
  stale: "ui.directDelivery.activityUnavailable",
  issue: "ui.directDelivery.activityIssue",
  "contract-approval": "ui.directDelivery.activityContractApproval",
  "delivery-approval": "ui.directDelivery.activityDeliveryApproval",
  delivered: "ui.directDelivery.activityDelivered",
  closed: "ui.directDelivery.activityClosed",
} satisfies Record<string, MessageKey>;

type CurrentStatus = { id: string; kind: keyof typeof currentLabels; working?: true };

function currentStatuses(delivery: DirectDeliveryView | null | undefined, stale: boolean, animateReceipt: boolean): CurrentStatus[] {
  if (stale) return [{ id: `${delivery?.id ?? "project"}:stale`, kind: "stale" }];
  if (!delivery) return [];
  if (delivery.receipt) return [{ id: delivery.receipt.digest, kind: "delivered" }];
  if (delivery.canStart) return [{ id: `${delivery.id}:closed`, kind: "closed" }];

  const statuses: CurrentStatus[] = [];
  const { approval, change, rolesActivity, planning } = delivery;
  const { execution, verification } = currentDeliveryRoleWork(delivery);
  if (approval && approval.kind !== "change") {
    statuses.push({ id: approval.id, kind: approval.kind === "issue" ? "issue" : `${approval.kind}-approval` });
  }
  if (!planning && !change && !approval && !execution && !verification && rolesActivity?.planning
    && !delivery.jobs.some((job) => isExecutionJob(job) || job.kind === "verification")) {
    statuses.push({ id: `${delivery.id}:planning`, kind: "planning-active", working: true });
  }
  if (execution) statuses.push({ id: `${delivery.id}:execution`, kind: "execution-active", working: true });
  if (verification) statuses.push({ id: `${delivery.id}:verification`, kind: "verification-active", working: true });
  if (!planning && !change && !approval && (animateReceipt || !statuses.length)) {
    statuses.unshift({ id: `${delivery.id}:received`, kind: "request-received" });
  }
  return statuses;
}

export function PlanningDeliveryStatus({ delivery, stale, animateReceipt }: {
  delivery?: DirectDeliveryView | null; stale: boolean; animateReceipt: boolean;
}) {
  const t = useT();
  const statuses = currentStatuses(delivery, stale, animateReceipt);
  const showChange = delivery?.change && !stale && !delivery.canStart && !delivery.receipt;
  const showFailure = delivery?.modelFailure && !stale;
  const showProgress = !stale && delivery?.review;
  if (!statuses.length && !showChange && !showFailure && !showProgress) return null;
  return (
    <section id="planning-delivery-status" className="planning-delivery-status" aria-label={t("ui.directDelivery.activityLabel")}
      data-delivery-status={delivery?.id}>
      {statuses.map((current) => (
        <CurrentDeliveryLine key={current.id} delivery={delivery} current={current} animateReceipt={animateReceipt} />
      ))}
      {showChange ? <PendingPlanningChange delivery={delivery} /> : null}
      {showProgress ? <ReviewProgress delivery={delivery} compact /> : null}
      {showFailure ? <ModelFailureNotice delivery={delivery} /> : null}
    </section>
  );
}

function CurrentDeliveryLine({ delivery, current, animateReceipt }: {
  delivery?: DirectDeliveryView | null; current: CurrentStatus; animateReceipt: boolean;
}) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const tab = useDrawerStore((state) => state.tab);
  const approval = delivery?.approval?.id === current.id ? delivery.approval : undefined;
  const attention = !!approval || current.kind === "stale";
  const receipt = current.kind === "request-received";
  const Icon = attention ? CircleAlert : receipt ? CircleCheck : current.kind === "delivered" ? ClipboardCheck : Dot;

  return (
    <div className="planning-delivery-event planning-delivery-current" data-current-status={current.kind}
      data-event-id={current.id} data-event-kind={current.kind} data-entering={receipt && animateReceipt || undefined}
      data-tone={attention ? "attention" : current.working || receipt || current.kind === "delivered" ? "success" : undefined}>
      {current.working ? <BusySpinner /> : <Icon size={16} aria-hidden="true" />}
      <div className="planning-delivery-summary">
        <strong role="status">{t(currentLabels[current.kind])}{current.working ? " · " + t("shared.common.working") : ""}</strong>
        {approval?.delegation ? <DelegationNotice approval={approval} modelFailure={delivery?.modelFailure} /> : null}
      </div>
      {approval ? (
        <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-expanded={drawerOpen && tab === "tasks"}
          onClick={(event) => openDrawerTab("tasks", event.currentTarget)}>
          {t(approval.delegation || approval.kind === "issue" ? "ui.directDelivery.workspace.openDecision" : "ui.chatStream.empty.showTasks")}
          <ChevronRight size={13} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
