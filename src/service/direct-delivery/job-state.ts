import { createHash, randomUUID } from 'node:crypto';
import type { DirectDelivery, DirectJob, DirectVerification } from '../../model/direct-delivery.ts';
import type { DirectCommandArtifact } from '../../model/runtime.ts';

export const receiptDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function deliveryVerificationDigest(verification: DirectVerification, acceptedMissing: DirectDelivery['acceptedMissing'] | null,
  artifacts?: readonly DirectCommandArtifact[]): string {
  return receiptDigest([verification, acceptedMissing ?? null, ...(artifacts?.length ? [artifacts] : [])]);
}

export function enqueue(value: DirectDelivery, kind: DirectJob['kind'], role: string, title: string,
  options: Partial<Pick<DirectJob, 'itemId' | 'itemIds' | 'instructions' | 'baseId' | 'workerIds' | 'evidenceOnly' | 'testPaths' | 'changeId'>> = {}): DirectJob {
  const job: DirectJob = { id: randomUUID(), kind, role, title, status: 'queued', attempt: 0, contractDigest: value.contract?.digest,
    revisionId: value.revisionId, ...options };
  value.jobs.push(job);
  return job;
}

export function sourceWorkerJob(value: DirectDelivery, job: DirectJob): boolean {
  const receipt = job.workerReceipt;
  return job.kind === 'worker' && job.status === 'done' && !!receipt && receipt.binding.deliveryId === value.id
    && receipt.binding.projectRoot === value.projectRoot && receipt.binding.taskId === job.id && receipt.binding.operationId === job.id
    && receipt.binding.baseId === job.baseId
    && (job.revisionId === value.revisionId && job.contractDigest === value.contract?.digest || !!value.retainedWorkerJobIds?.includes(job.id));
}
