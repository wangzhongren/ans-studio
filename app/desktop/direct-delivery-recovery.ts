import { translate } from '../../src/common/shared/i18n/index.ts';
import type { DirectDelivery, DirectJob } from '../../src/model/direct-delivery.ts';
import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { DirectRoleFailureFacts } from './direct-delivery-failure.ts';
import text from './direct-delivery-recovery-text.json' with { type: 'json' };
import { progressOf } from './direct-delivery-session-recovery.ts';
import { mainLocale } from './i18n.ts';

export function recoveryText() { return text[mainLocale()]; }

export function legacyReviewFailure(job: DirectJob) {
  return Object.values(text).some(copy => copy.reviewStop.budget === job.detail);
}

export function legacyBindingFailure(job: DirectJob) {
  return Object.values(text).some(copy => copy.reviewStop.budget === job.failures?.[0]?.detail)
    && Object.values(text).some(copy => copy.stalledReview === job.failures?.[1]?.detail);
}

export function contentKey(value: DirectDelivery) {
  const files = value.integrated?.snapshot.files.map(file => [file.path, file.size, file.sha256] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  return receiptDigest([value.id, value.revisionId, value.contract?.digest, files]);
}

type Timeout = { reason: 'first-byte'; count: number; requests: number; key: string; attemptId: string; retryAt: string };
type Failure = NonNullable<DirectJob['failures']>[number] & { timeout?: Timeout | null; recoveryBlocked?: boolean };

// Only the exact historical terminal message is recoverable without structured failure facts.
function legacyTimeout(detail: string) {
  return (['zh-CN', 'en-US'] as const).some(locale => detail === [
    translate(locale, 'main.directDelivery.roleRequestFirstByteTimeout'),
    translate(locale, 'main.directDelivery.failureModelErrorCode', { code: 'MODEL_REQUEST_RETRY_EXHAUSTED' }),
    translate(locale, 'main.directDelivery.failureModelAttempts', { count: 3 }),
    translate(locale, 'main.directDelivery.failureModelTimeoutStage', { stage: 'first-byte' }),
  ].join('\n'));
}

export function timeoutRecord(value: DirectDelivery, job: DirectJob, facts?: DirectRoleFailureFacts): Timeout | undefined {
  const last: Failure | undefined = job.failures?.at(-1);
  const basis = job.verificationVersion === 2 ? progressOf(job)?.fingerprint : job.verificationDraft?.basis;
  if (job.kind !== 'verification' || job.status !== 'attention' || !last || last.attempt !== job.attempt
    || last.detail !== job.detail || !Number.isFinite(Date.parse(last.at)) || !job.turnId || job.sent !== true
    || job.response !== undefined || job.lease || !basis) return;
  if (facts) {
    if (!facts.replaySafe || facts.outcome !== 'failed' || facts.timeoutKind !== 'first-byte'
      || !['MODEL_REQUEST_RETRY_EXHAUSTED', 'request-timeout-first-byte'].includes(facts.errorCode ?? '')) return;
  } else if (last.timeout === null || !last.timeout && !legacyTimeout(last.detail)) return;
  const key = contentKey(value);
  const attemptId = receiptDigest([key, job.id, job.baseId, job.attempt, job.turnId, basis]);
  const previous: Failure | undefined = job.failures?.at(-2);
  const count = previous?.timeout?.key === key ? previous.timeout.count + 1 : previous && previous.timeout === undefined && legacyTimeout(previous.detail) ? 2 : 1;
  return { reason: 'first-byte', key, count, requests: facts?.attempts ?? last.timeout?.requests ?? 3, attemptId,
    retryAt: new Date(Date.parse(last.at) + 1000).toISOString() };
}

export function storeTimeout(job: DirectJob, timeout: Timeout | undefined) {
  const last: Failure | undefined = job.failures?.at(-1);
  if (last) last.timeout = timeout ?? null;
}

export function blockRecovery(job: DirectJob) {
  const last: Failure | undefined = job.failures?.at(-1);
  if (last) last.recoveryBlocked = true;
}

export function recoveryBlocked(job: DirectJob) {
  return (job.failures?.at(-1) as Failure | undefined)?.recoveryBlocked === true;
}

export function savedTimeout(job: DirectJob) {
  return (job.failures?.at(-1) as Failure | undefined)?.timeout;
}
