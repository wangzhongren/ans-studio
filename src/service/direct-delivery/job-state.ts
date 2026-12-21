import { createHash, randomUUID } from 'node:crypto';
import type { DirectDelivery, DirectJob, DirectReviewProgress, DirectVerification } from '../../model/direct-delivery.ts';
import type { DirectCommandArtifact } from '../../model/runtime.ts';

export const receiptDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function deliveryVerificationDigest(verification: DirectVerification, acceptedMissing: DirectDelivery['acceptedMissing'] | null,
  artifacts?: readonly DirectCommandArtifact[]): string {
  if (verification.session?.version === 3)
    return receiptDigest(['direct-verification/v3', verification, acceptedMissing ?? null, artifacts ?? []]);
  if (Object.hasOwn(verification, 'session'))
    return receiptDigest(['direct-verification/v2', verification, acceptedMissing ?? null, artifacts ?? []]);
  return receiptDigest([verification, acceptedMissing ?? null, ...(artifacts?.length ? [artifacts] : [])]);
}

export const reviewState = (job: DirectJob) => (job as DirectJob & { exploration?: DirectReviewProgress }).exploration;
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const within = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;

export function reviewSummary(entries: readonly Pick<DirectVerification['rows'][number], 'status'>[]): string {
  return (['pass', 'defect', 'missing'] as const)
    .map(status => status + ' ' + entries.filter(row => row.status === status).length).join(' · ');
}

/** The UUID version nibble also identifies new records if JSON version fields disappear. */
export function consistentVersions(value: DirectDelivery): boolean {
  const current = value.verificationVersion === 3;
  if (!current && (Object.hasOwn(value, 'verificationVersion') || /^direct-[\da-f]{8}-[\da-f]{4}-8/i.test(value.id)
    || value.decisions.some(entry => entry.verifierReviewRetry))) return false;
  if (current && (value.selfTestProfile !== 'worker-test/v1' || value.verification && value.verification.session?.version !== 3
    || value.verificationEvidence && value.verificationEvidence.session?.version !== 3
    || value.decisions.some(entry => entry.verifierIdRetry || entry.verifierReadRetry))) return false;
  for (const session of [value.verification?.session, value.verificationEvidence?.session,
    ...(value.superseded ?? []).map(row => row.verification?.session)])
    if (session && session.version !== (current ? 3 : 2)) return false;
  return value.jobs.every(job => {
    const state = reviewState(job);
    if (!current) return (job.verificationVersion === undefined || job.verificationVersion === 2)
      && state?.version !== 3 && !job.verifierReviewRetry && job.reviewDeadline === undefined;
    return job.verificationVersion === 3 && (!state || state.version === 3) && !job.verifierMigration
      && !job.verifierReadRetry && !job.verifierIdRetry && !job.verificationDraft;
  });
}

function validProgress(value: DirectDelivery, job: DirectJob, state: DirectReviewProgress, attempt: number): boolean {
  const binding = state.binding;
  const rules = value.contract?.value.acceptance;
  if (!rules?.length || state.version !== 3 || state.attempt !== attempt || binding?.version !== 3
    || binding.attempt !== attempt || binding.projectId !== value.identity || binding.taskId !== value.id
    || binding.jobId !== job.id || binding.candidateId !== job.baseId || binding.revisionId !== (value.revisionId ?? null)
    || !Number.isSafeInteger(state.deadline) || !digest(state.fingerprint)
    || state.seal !== receiptDigest({ ...state, seal: undefined }) || !Array.isArray(state.pending)
    || !Array.isArray(state.submissions) || !Array.isArray(state.rows) || !Array.isArray(state.packages)
    || !state.budgets || typeof state.budgets !== 'object' || Array.isArray(state.budgets)
    || (state.reused !== undefined && !Array.isArray(state.reused))) return false;
  const criteria = new Set(rules.map(rule => rule.id));
  const accepted = new Map(state.submissions.map(row => [row.id, row]));
  const reused = new Set(state.reused);
  if (accepted.size !== state.submissions.length || accepted.size !== state.rows.length
    || state.pending.length + accepted.size !== criteria.size
    || receiptDigest(state.pending) !== receiptDigest([...criteria].filter(id => !accepted.has(id)))
    || receiptDigest(state.rows.map(row => row.id)) !== receiptDigest([...criteria].filter(id => accepted.has(id)))
    || reused.size !== (state.reused?.length ?? 0) || [...reused].some(id => accepted.get(id)?.status !== 'pass')
    || state.summary !== undefined && (state.pending.length || state.summary !== reviewSummary(state.rows))
    || state.stop !== undefined && !['runtime','timeout','budget','input','tools','delivery','canceled','revoked','stale','blocked'].includes(state.stop)
    || !!state.blocked !== (state.stop === 'blocked') || state.blocked && (state.blocked.id !== state.pending[0] || !state.blocked.detail?.trim())
    || state.safeToRetry && state.stop !== 'runtime') return false;
  for (const [id, budget] of Object.entries(state.budgets)) {
    if (!criteria.has(id) || !budget || !within(budget.bytes, 96 * 1024) || !within(budget.calls, 12)
      || !within(budget.lookups, Math.min(4, budget.calls)) || !within(budget.stalled, Math.min(4, budget.calls))) return false;
  }
  const sent = new Map<string, number>();
  const seen = new Set<string>();
  for (const pack of state.packages) {
    const key = pack.attempt + '/' + pack.id;
    const bytes = (sent.get(pack.id) ?? 0) + pack.bytes;
    if (seen.has(key) || (!accepted.has(pack.id) && pack.id !== state.pending[0]) || !digest(pack.digest)
      || !within(pack.attempt, attempt) || pack.attempt < 1 || !within(pack.bytes, 48 * 1024) || !pack.bytes
      || bytes > (state.budgets[pack.id]?.bytes ?? 0) || typeof pack.delivered !== 'boolean'
      || pack.delivered && !pack.turnId?.trim() || !!pack.requestId !== !!pack.callId) return false;
    sent.set(pack.id, bytes);
    seen.add(key);
  }
  return state.rows.every(row => {
    const entry = accepted.get(row.id);
    return entry?.status === row.status && ['pass', 'defect', 'missing'].includes(row.status) && !!entry.detail?.trim()
      && digest(entry.basisDigest) && Array.isArray(entry.refs) && (row.status === 'missing' || !!entry.refs.length)
      && (reused.has(row.id) || !!state.budgets[row.id]?.calls
        && state.packages.some(pack => pack.id === row.id && pack.delivered));
  });
}

export function reviewProgressValid(value: DirectDelivery, job: DirectJob): boolean {
  const state = reviewState(job);
  if (!state || value.verificationVersion !== 3 || !consistentVersions(value) || job.kind !== 'verification'
    || job.verificationVersion !== 3 || job.response !== undefined || job.revisionId !== value.revisionId
    || job.contractDigest !== value.contract?.digest || job.baseId !== value.integrated?.snapshot.id
    || !validProgress(value, job, state, state.attempt)) return false;
  const decisions = value.decisions.filter(row => row.verifierReviewRetry?.jobId === job.id);
  const retry = job.verifierReviewRetry;
  if (!retry) return !decisions.length && job.attempt === 1 && state.attempt === 1 && job.reviewDeadline === state.deadline;
  const decision = decisions[0];
  const previous = retry.previous;
  const failed = job.failures?.[0];
  if (decisions.length !== 1 || !decision || decision.option !== 'retry'
    || decision.id !== retry.approvalId || !previous || decision.verifierReviewRetry?.seal !== previous.seal
    || retry.approvalId !== receiptDigest([value.id, job.id, 'recovery', 1, 1])
    || failed?.attempt !== 1 || !(Date.parse(failed.at) >= previous.deadline - 600_000 && Date.parse(failed.at) < previous.deadline)
    || !(Date.parse(decision.at) >= Date.parse(failed.at))
    || !validProgress(value, job, previous, 1) || !safeReviewStop(previous)
    || previous.fingerprint !== state.fingerprint || state.deadline < previous.deadline
    || receiptDigest(previous.packages) !== receiptDigest(state.packages.filter(pack => pack.attempt === 1))) return false;
  // Recheck the exact sealed attempt during the queue/claim window before
  // the host has issued the first prompt under the replacement binding.
  if (state.attempt === 1) return state.seal === previous.seal && (job.status === 'queued' || job.status === 'active')
    && (job.attempt === 1 && job.reviewDeadline === previous.deadline
      || job.attempt === 2 && job.reviewDeadline! >= Date.parse(decision.at) + 600_000);
  if (job.attempt !== 2 || state.attempt !== 2 || state.deadline !== job.reviewDeadline
    || state.deadline < Date.parse(decision.at) + 600_000) return false;
  return previous.submissions.every(row => state.submissions.some(item => item.id === row.id && receiptDigest(row) === receiptDigest(item)))
    && Object.entries(previous.budgets).every(([id, prior]) => {
      const now = state.budgets[id];
      return now && now.calls >= prior.calls && now.lookups >= prior.lookups && now.bytes >= prior.bytes
        && (now.calls > prior.calls || now.stalled >= prior.stalled);
    });
}

export function safeReviewStop(state: DirectReviewProgress): boolean {
  const id = state.pending[0];
  const budget = id && state.budgets[id];
  return !!id && state.stop === 'runtime' && state.safeToRetry === true && !state.summary
    && state.packages.every(pack => pack.delivered)
    && (!budget || budget.calls < 12 && budget.stalled < 4 && budget.bytes < 96 * 1024);
}

// Commit the history at the instant of the MCP decision. The next claim adds
// a deadline and later publication may append other, unrelated decisions.
export function idHistoryDigest(value: DirectDelivery, job: DirectJob, decisionIndex: number) {
  const retry = job.verifierIdRetry!;
  return receiptDigest(['direct-id-retry/v1', value.identity, value.id, value.revisionId, job.contractDigest,
    job.id, job.baseId, job.verifierMigration, job.verifierReadRetry, job.failures,
    value.decisions.slice(0, decisionIndex + 1), retry.attempt, retry.turnId, retry.approvalId, retry.seal]);
}

export function idHistoryMatches(value: DirectDelivery, job: DirectJob) {
  const retry = job.verifierIdRetry;
  const read = job.verifierReadRetry;
  const migration = job.verifierMigration;
  if (!retry || retry.version !== 1 || !read || !migration || job.kind !== 'verification' || job.verificationVersion !== 2
    || retry.taskId !== value.id || retry.revisionId !== (value.revisionId ?? null) || retry.jobId !== job.id
    || job.revisionId !== value.revisionId || job.contractDigest !== value.contract?.digest
    || retry.candidateId !== job.baseId || job.baseId !== value.integrated?.snapshot.id
    || migration.attempt + 1 !== read.attempt || read.attempt + 1 !== retry.attempt
    || job.failures?.length !== retry.attempt
    || retry.approvalId !== receiptDigest([value.id, job.id, 'recovery', retry.attempt, retry.attempt])) return false;
  const index = value.decisions.findIndex(row => row.id === retry.approvalId);
  const decision = value.decisions[index];
  const original = retry.previous as { seal?: string; attempt?: number; deadline?: number; fingerprint?: string } | undefined;
  const previous = read.previous as { fingerprint?: string } | undefined;
  if (index < 2 || !decision || decision.verifierIdRetry?.jobId !== job.id || decision.verifierIdRetry.seal !== retry.seal
    || decision.actor !== 'mcp' || decision.option !== 'retry' || decision.detail !== undefined
    || value.decisions.filter(row => row.id === retry.approvalId || row.verifierIdRetry?.jobId === job.id).length !== 1
    || !original || original.attempt !== retry.attempt || original.deadline !== read.deadline
    || original.fingerprint !== previous?.fingerprint || original.seal !== retry.seal
    || retry.seal !== receiptDigest({ ...original, seal: undefined }) || retry.historyDigest !== idHistoryDigest(value, job, index)) return false;
  const signed = Date.parse(decision.at);
  const failure = job.failures.at(-1);
  if (!failure || !(signed >= Date.parse(failure.at))) return false;
  return job.attempt === retry.attempt ? retry.deadline === undefined && job.status !== 'done'
    : job.attempt === retry.attempt + 1 && Number.isSafeInteger(retry.deadline) && retry.deadline! >= signed + 600_000;
}

/** The publication and its owning audit must agree even if one marker was lost on disk.
 * The host also replays actual frozen inputs before signing or publishing. */
export function verificationFormat(value: DirectDelivery): 'legacy' | 'v2' | 'v3' | 'invalid' {
  const { verification, publication, contract, integrated, verificationEvidence } = value;
  if (!verification || !publication || !contract || !integrated || !consistentVersions(value) || verification.candidate !== integrated.snapshot.id
    || publication.snapshot.candidateId !== verification.candidate
    || publication.reportDigest !== deliveryVerificationDigest(verification, value.acceptedMissing, publication.artifacts)) return 'invalid';
  const audit = value.jobs.findLast(job => job.kind === 'verification' && job.revisionId === value.revisionId
    && job.baseId === verification.candidate && job.contractDigest === contract.digest);
  if (value.verificationVersion === 3) {
    if (!audit || !reviewProgressValid(value, audit)) return 'invalid';
    const progress = reviewState(audit)!;
    if (progress.pending.length || progress.stop || !progress.summary
      || verification.session?.version !== 3 || receiptDigest(verification.session.submissions ?? null) !== receiptDigest(progress.submissions))
      return 'invalid';
  }
  const state = (audit as (DirectJob & { exploration?: {
    version?: number; fingerprint?: string; summary?: string; rows?: DirectVerification['rows']; attempt?: number; deadline?: number;
  } }) | undefined)?.exploration;
  const retry = audit?.verifierReadRetry;
  const retries = value.decisions.filter(row => row.verifierReadRetry && row.verifierReadRetry.jobId === audit?.id);
  const renewal = audit?.verifierIdRetry;
  const recorded = value.decisions.some(row => row.verifierIdRetry && row.verifierIdRetry.jobId === audit?.id);
  if ((renewal !== undefined || recorded) && (!audit || !idHistoryMatches(value, audit))) return 'invalid';
  if (audit && (retry !== undefined || retries.length)) {
    const original = retry?.previous as { seal?: string; attempt?: number; fingerprint?: string } | undefined;
    if (!retry || retry.version !== 1 || !audit.verifierMigration || audit.verifierMigration.attempt + 1 !== retry.attempt
      || retry.taskId !== value.id || retry.revisionId !== (value.revisionId ?? null) || retry.jobId !== audit.id
      || retry.candidateId !== verification.candidate || (renewal ?? retry).attempt + 1 !== audit.attempt
      || !Number.isSafeInteger(retry.deadline) || state?.deadline !== (renewal ?? retry).deadline
      || !original || original.attempt !== retry.attempt || original.fingerprint !== state?.fingerprint
      || original.seal !== retry.seal || retry.seal !== receiptDigest({ ...original, seal: undefined })
      || retry.approvalId !== receiptDigest([value.id, audit.id, 'recovery', retry.attempt, retry.attempt])
      || retries.length !== 1 || retries[0]!.id !== retry.approvalId || retries[0]!.actor !== 'mcp'
      || retries[0]!.option !== 'retry' || retries[0]!.verifierReadRetry?.seal !== retry.seal) return 'invalid';
  }
  if (!Object.hasOwn(verification, 'session') && !verificationEvidence?.session && !audit?.verifierMigration
    && retry === undefined && audit?.verificationVersion === undefined && (state === undefined || state?.version === 1)) return 'legacy';
  const session = verification.session;
  const version = value.verificationVersion ?? 2;
  if (session?.version !== version || !Array.isArray(session.submissions) || !Array.isArray(verification.rows)
    || !audit || audit.status !== 'done' || audit.verificationVersion !== version || state?.version !== version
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
  return version === 3 ? 'v3' : 'v2';
}

export function enqueue(value: DirectDelivery, kind: DirectJob['kind'], role: string, title: string,
  options: Partial<Pick<DirectJob, 'itemId' | 'itemIds' | 'instructions' | 'baseId' | 'workerIds' | 'evidenceOnly' | 'testPaths' | 'changeId'>> = {}): DirectJob {
  const job: DirectJob = { id: randomUUID(), kind, role, title, status: 'queued', attempt: 0, contractDigest: value.contract?.digest,
    revisionId: value.revisionId, ...options, ...(value.verificationVersion === 3 ? { verificationVersion: 3 } : {}) };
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
