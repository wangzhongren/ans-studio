import type { DirectDeliveryView } from "@/lib/platform";

type Job = DirectDeliveryView["jobs"][number];
const executionKinds = new Set<Job["kind"]>(["baseline", "assignment", "worker", "integration", "delivery"]);

export function isExecutionJob(job: Job): boolean {
  return executionKinds.has(job.kind);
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
  if (approval?.kind === "contract" || (approval && approval.kind !== "change"
    && delivery.jobs.some((job) => job.id === approval.jobId && isExecutionJob(job)))) return "awaiting-confirm";
  if (delivery.rolesActivity?.execution) return "working";
}
