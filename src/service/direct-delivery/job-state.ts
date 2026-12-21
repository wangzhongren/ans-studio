import { createHash, randomUUID } from 'node:crypto';
import type { DirectDelivery, DirectJob, DirectVerification } from '../../model/direct-delivery.ts';
import type { DirectCommandArtifact } from '../../model/runtime.ts';

export const receiptDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function deliveryVerificationDigest(verification: DirectVerification, acceptedMissing: DirectDelivery['acceptedMissing'] | null,
  artifacts?: readonly DirectCommandArtifact[]): string {
  if (Object.hasOwn(verification, 'session'))
    return receiptDigest(['direct-verification/v2', verification, acceptedMissing ?? null, artifacts ?? []]);
  return receiptDigest([verification, acceptedMissing ?? null, ...(artifacts?.length ? [artifacts] : [])]);
}

/** The publication and its owning audit must agree even if one marker was lost on disk.
 * The host also replays actual frozen inputs before signing or publishing. */
export function verificationFormat(value: DirectDelivery): 'legacy' | 'v2' | 'invalid' {
  const { verification, publication, contract, integrated, verificationEvidence } = value;
  if (!verification || !publication || !contract || !integrated || verification.candidate !== integrated.snapshot.id
    || publication.snapshot.candidateId !== verification.candidate
    || publication.reportDigest !== deliveryVerificationDigest(verification, value.acceptedMissing, publication.artifacts)) return 'invalid';
  const audit = value.jobs.findLast(job => job.kind === 'verification' && job.revisionId === value.revisionId
    && job.baseId === verification.candidate && job.contractDigest === contract.digest);
  const state = (audit as (DirectJob & { exploration?: {
    version?: number; fingerprint?: string; summary?: string; rows?: DirectVerification['rows']; attempt?: number; deadline?: number;
  } }) | undefined)?.exploration;
  const retry = audit?.verifierReadRetry;
  const retries = value.decisions.filter(row => row.verifierReadRetry && row.verifierReadRetry.jobId === audit?.id);
  if (audit && (retry !== undefined || retries.length)) {
    const original = retry?.previous as { seal?: string; attempt?: number; fingerprint?: string } | undefined;
    if (!retry || retry.version !== 1 || !audit.verifierMigration || audit.verifierMigration.attempt + 1 !== retry.attempt
      || retry.taskId !== value.id || retry.revisionId !== (value.revisionId ?? null) || retry.jobId !== audit.id
      || retry.candidateId !== verification.candidate || retry.attempt + 1 !== audit.attempt
      || !Number.isSafeInteger(retry.deadline) || state?.deadline !== retry.deadline
      || !original || original.attempt !== retry.attempt || original.fingerprint !== state?.fingerprint
      || original.seal !== retry.seal || retry.seal !== receiptDigest({ ...original, seal: undefined })
      || retry.approvalId !== receiptDigest([value.id, audit.id, 'recovery', retry.attempt, retry.attempt])
      || retries.length !== 1 || retries[0]!.id !== retry.approvalId || retries[0]!.actor !== 'mcp'
      || retries[0]!.option !== 'retry' || retries[0]!.verifierReadRetry?.seal !== retry.seal) return 'invalid';
  }
  if (!Object.hasOwn(verification, 'session') && !verificationEvidence?.session && !audit?.verifierMigration
    && retry === undefined && audit?.verificationVersion === undefined && (state === undefined || state?.version === 1)) return 'legacy';
  const session = verification.session;
  if (session?.version !== 2 || !Array.isArray(session.submissions) || !Array.isArray(verification.rows)
    || !audit || audit.status !== 'done' || audit.verificationVersion !== 2 || state?.version !== 2
    || state.attempt !== audit.attempt || !/^[a-f0-9]{64}$/.test(state.fingerprint ?? '')
    || audit.response !== undefined || audit.verificationDraft || !verification.summary?.trim() || state.summary !== verification.summary
    || !verificationEvidence || verificationEvidence.contractDigest !== contract.digest
    || receiptDigest(verificationEvidence.session ?? null) !== receiptDigest(session)
    || !Array.isArray(state.rows) || receiptDigest(state.rows) !== receiptDigest(verification.rows)
    || receiptDigest(verificationEvidence.rows ?? null) !== receiptDigest(verification.rows)
    || session.submissions.length !== contract.value.acceptance.length || verification.rows.length !== session.submissions.length) return 'invalid';
  for (const [index, rule] of contract.value.acceptance.entries()) {
    const submission = session.submissions[index];
    const row = verification.rows[index];
    if (!row || row.id !== rule.id || submission?.id !== rule.id || submission.status !== row.status
      || !Array.isArray(submission.refs) || !/^[a-f0-9]{64}$/.test(submission.basisDigest)
      || !/^[a-f0-9]{64}$/.test(verificationEvidence.fingerprints?.[rule.id] ?? '')) return 'invalid';
  }
  return 'v2';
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
