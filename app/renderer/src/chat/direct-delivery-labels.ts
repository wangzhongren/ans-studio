import type { MessageKey, Translator } from "../i18n/index.ts";
import type { DirectDeliveryApproval, DirectDeliveryView } from "../lib/platform.ts";

export function latestDecisionSource(delivery: Pick<DirectDeliveryView, "lastDecision" | "activity">, t: Translator) {
  // Older decisions without a recorded label are only available in the activity log.
  const kind = delivery.lastDecision
    ? `decision-${delivery.lastDecision.actor}`
    : delivery.activity?.findLast((event) => event.kind.startsWith("decision-"))?.kind;
  switch (kind) {
    case "decision-customer": return t("ui.directDelivery.decisionSource.customer");
    case "decision-delegated": return t("ui.directDelivery.decisionSource.delegated");
    case "decision-mcp": return "MCP";
  }
}

export const approvalLabels = {
  contract: "ui.directDelivery.contract",
  delivery: "ui.directDelivery.delivery",
  issue: "ui.directDelivery.issue",
  change: "ui.directDelivery.change.approval",
} satisfies Record<DirectDeliveryApproval["kind"], MessageKey>;

export const jobLabels = {
  queued: "ui.directDelivery.queued",
  active: "ui.directDelivery.active",
  done: "ui.directDelivery.done",
  attention: "ui.directDelivery.attention",
} satisfies Record<DirectDeliveryView["jobs"][number]["status"], MessageKey>;
