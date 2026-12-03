import type { MessageKey } from "@/i18n";
import type { DirectDeliveryApproval, DirectDeliveryView } from "@/lib/platform";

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
