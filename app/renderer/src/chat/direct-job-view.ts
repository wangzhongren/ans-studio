import type { DirectDeliveryView } from "@/lib/platform";
import { translate } from "../i18n/index.ts";

type Job = DirectDeliveryView["jobs"][number];
const executionKinds = new Set<Job["kind"]>(["baseline", "assignment", "worker", "integration", "delivery"]);

export function hasTwoRoles(delivery: DirectDeliveryView | null | undefined) {
  return delivery?.flowVersion === "two-roles" && delivery.joint !== true;
}

export function isExecutionJob(job: Job, delivery?: DirectDeliveryView): boolean {
  // A revision may turn an ordinary delivery into a joint one. Keep the original job owner.
  return executionKinds.has(job.kind) || (delivery?.flowVersion === "two-roles" && job.kind === "verification"
    && job.role === translate("zh-CN", "ui.directDelivery.execution"));
}

export function currentDeliveryRoleWork(delivery: DirectDeliveryView | null | undefined) {
  const running = !!delivery && !delivery.canStart && !delivery.receipt;
  const verification = running && delivery.rolesActivity?.verification === true;
  const execution = running && (delivery.rolesActivity?.execution === true || !!delivery.activeWorkers?.length);
  return { execution, verification };
}

export function deliveryExecutionStatus(delivery: DirectDeliveryView | null | undefined) {
  if (!delivery || delivery.canStart || delivery.receipt) return;
  const approval = delivery.approval;
  if (approval?.kind === "contract" || (hasTwoRoles(delivery) && approval?.kind === "delivery")
    || (approval && approval.kind !== "change"
    && delivery.jobs.some((job) => job.id === approval.jobId && isExecutionJob(job, delivery)))) return "awaiting-confirm";
  if (delivery.rolesActivity?.execution) return "working";
}
