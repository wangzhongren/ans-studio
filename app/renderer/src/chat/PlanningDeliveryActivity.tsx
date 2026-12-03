import { ChevronRight, CircleAlert, CircleCheck, ClipboardCheck, Dot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT, type MessageKey } from "@/i18n";
import type { DirectDeliveryActivity, DirectDeliveryView } from "@/lib/platform";
import { openDrawerTab, useDrawerStore } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";
import "@/chat/planning-delivery-activity.css";

const activityLabels = {
  "request-received": "ui.directDelivery.activityReceived",
  "planning-started": "ui.directDelivery.activityPlanningStarted",
  "planning-completed": "ui.directDelivery.activityPlanningCompleted",
  "worker-assigned": "ui.directDelivery.activityWorkerAssigned",
  "worker-reported": "ui.directDelivery.activityWorkerReported",
  "verification-started": "ui.directDelivery.activityVerificationStarted",
  "verification-passed": "ui.directDelivery.activityVerificationPassed",
  "verification-attention": "ui.directDelivery.activityVerificationAttention",
  "contract-approval": "ui.directDelivery.activityContractApproval",
  "delivery-approval": "ui.directDelivery.activityDeliveryApproval",
  issue: "ui.directDelivery.activityIssue",
  "decision-customer": "ui.directDelivery.activityDecisionCustomer",
  "decision-delegated": "ui.directDelivery.activityDecisionDelegated",
  delivered: "ui.directDelivery.activityDelivered",
  closed: "ui.directDelivery.activityClosed",
} satisfies Record<DirectDeliveryActivity["kind"] | "request-received", MessageKey>;

type ActivityLine = DirectDeliveryActivity | { id: string; kind: "request-received"; role?: undefined };

function currentApproval(delivery: DirectDeliveryView): ActivityLine | undefined {
  if (!delivery.approval || delivery.approval.kind === "change" || delivery.canStart || delivery.receipt) return;
  const { id, kind } = delivery.approval;
  return { id, kind: kind === "issue" ? "issue" : kind === "contract" ? "contract-approval" : "delivery-approval" };
}

export function deliveryActivityLines(delivery: DirectDeliveryView): ActivityLine[] {
  const received = { id: delivery.id + ":received", kind: "request-received" } as const;
  const changeApprovalIds = new Set(delivery.changeMessages?.map((message) => message.approvalId));
  if (delivery.approval?.kind === "change") changeApprovalIds.add(delivery.approval.id);
  const activity: ActivityLine[] = [received, ...(delivery.activity ?? []).filter((line) => !changeApprovalIds.has(line.id))];
  const awaiting = currentApproval(delivery);
  if (awaiting && !activity.some(({ id }) => id === awaiting.id)) activity.push(awaiting);
  if (delivery.receipt && !activity.some(({ kind }) => kind === "delivered")) {
    activity.push({ id: delivery.receipt.digest, kind: "delivered" });
  } else if (delivery.canStart && !delivery.receipt && !activity.some(({ kind }) => kind === "closed")) {
    activity.push({ id: delivery.id + ":closed", kind: "closed" });
  }
  return activity;
}

export function PlanningDeliveryActivity({ delivery, lines, stale, animateReceipt }: {
  delivery: DirectDeliveryView;
  lines: ActivityLine[];
  stale: boolean;
  animateReceipt: boolean;
}) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const tab = useDrawerStore((state) => state.tab);
  const approvalId = currentApproval(delivery)?.id;

  return (
    <ol id="planning-delivery-activity" className="planning-delivery-activity" role="log" aria-live="polite"
      aria-relevant="additions text" aria-label={t("ui.directDelivery.activityLabel")}>
      {lines.map((line) => {
        const approval = approvalId === line.id;
        const issue = line.kind === "issue" || line.kind === "verification-attention";
        const done = line.kind === "delivered" || line.kind === "verification-passed";
        const received = line.kind === "request-received";
        const Icon = received ? CircleCheck : issue || approval ? CircleAlert : done ? ClipboardCheck : Dot;
        return (
          <li className="planning-delivery-event" key={line.id} data-event-id={line.id} data-event-kind={line.kind}
            data-tone={issue || approval ? "attention" : received || done ? "success" : undefined}
            data-entering={received && animateReceipt ? true : undefined}>
            <Icon size={16} aria-hidden="true" />
            <span>{t(activityLabels[line.kind], line.role ? { role: line.role } : undefined)}</span>
            {approval && !stale ? (
              <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-expanded={drawerOpen && tab === "tasks"}
                onClick={(event) => openDrawerTab("tasks", event.currentTarget)}>
                {t("ui.chatStream.empty.showTasks")}<ChevronRight size={13} aria-hidden="true" />
              </Button>
            ) : null}
          </li>
        );
      })}
      {stale && !delivery.canStart ? (
        <li className="planning-delivery-event" data-event-kind="stale" data-tone="attention">
          <CircleAlert size={16} aria-hidden="true" /><span>{t("ui.directDelivery.activityUnavailable")}</span>
        </li>
      ) : null}
    </ol>
  );
}
