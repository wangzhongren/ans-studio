import type { DirectDelivery, DirectJob, DirectSessionSubmission, DirectVerification } from '../../src/model/direct-delivery.ts';
import type { VerifierSessionBinding, VerifierSessionEvent, VerifierToolName } from '../../src/model/runtime.ts';
import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { stable } from './direct-delivery-file-store.ts';
import { exploreText } from './direct-delivery-explore-host.ts';
import type { SessionPage, SessionEvidence } from './direct-delivery-session-evidence.ts';

type SavedCall = {
  callId: string; tool: VerifierToolName; digest: string; result: string; ok: boolean; message?: string;
  page?: SessionPage; delivered?: boolean;
};
type Exchange = {
  id: string; callId: string; digest: string; phase: 'pending' | 'confirmed' | 'closed';
  content?: boolean; conflict?: string;
};
export type Progress = {
  exchanges?: Exchange[];
  version: 2; attempt: number; deadline: number; fingerprint: string; binding: VerifierSessionBinding;
  corrections: number; stalled: number; calls: SavedCall[]; delivered: SessionPage[];
  submissions: DirectSessionSubmission[]; rows: DirectVerification['rows']; pending: string[];
  feedback?: string; summary?: string; seal: string;
};

export const progressOf = (job: DirectJob) => (job as DirectJob & { exploration?: Progress }).exploration;
export const migrating = (job: DirectJob) => (job as DirectJob & { exploration?: { migrating?: boolean } }).exploration?.migrating === true;
const seal = (state: Progress) => receiptDigest({ ...state, seal: undefined });
const bindingFor = (value: DirectDelivery, job: DirectJob): VerifierSessionBinding => ({
  version: 2, projectId: value.identity, taskId: value.id, revisionId: value.revisionId ?? null,
  candidateId: value.integrated!.snapshot.id, jobId: job.id, attempt: job.attempt,
});

export function storeProgress(job: DirectJob, state: Progress, sent = false) {
  state.seal = seal(state);
  Object.assign(job, { exploration: structuredClone(state), verificationVersion: 2, corrections: Math.min(3, state.corrections) });
  delete job.verificationDraft;
  delete job.response;
  if (sent) job.sent = true;
  else delete job.sent;
}

export function verifyProgress(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string) {
  const state = progressOf(job);
  if (!state || state.version !== 2 || job.verificationVersion !== 2 || job.verificationDraft || job.response !== undefined
    || seal(state) !== state.seal || state.fingerprint !== fingerprint || state.attempt !== job.attempt
    || receiptDigest(state.binding) !== receiptDigest(bindingFor(value, job)) || !Number.isSafeInteger(state.deadline))
    throw new Error(exploreText().stale);
  const byCall = new Map(state.calls.map(call => [call.callId, call]));
  const binding = receiptDigest(stable(state.binding));
  if (byCall.size !== state.calls.length || state.delivered.some(page => {
    if (page.carried) return page.binding === binding;
    const call = byCall.get(page.callId);
    return page.binding !== binding || !call?.delivered || !call.ok || receiptDigest(call.page) !== receiptDigest(page);
  }) || state.calls.some(call => call.delivered && call.page && !state.delivered.some(page => page.ref === call.page!.ref)))
    throw new Error(exploreText().stale);
  evidence.replay(state.delivered);
  const pending = evidence.items.filter(item => !state.submissions.some(row => row.id === item.id)).map(item => item.id);
  const report = state.submissions.length ? evidence.report(state.submissions, state.delivered,
    state.summary ?? state.binding.candidateId, !state.summary) : undefined;
  if (receiptDigest(state.pending) !== receiptDigest(pending) || receiptDigest(report?.rows ?? []) !== receiptDigest(state.rows)
    || !!state.summary && (!report || pending.length)) throw new Error(exploreText().stale);
  return report;
}

// Rejections have no recorded arguments. The service validates those sealed
// metadata records. Successful page calls must also reproduce their exact
// argument and reply digests from the authorized files, in delivery order.
export function replayReadAttempt(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string) {
  verifyProgress(value, job, evidence, fingerprint);
  const state = progressOf(job)!;
  let delivered = state.delivered.filter(page => page.carried).length;
  for (const [index, call] of state.calls.entries()) {
    if (call.ok && call.tool === 'verify_progress' && receiptDigest(stable([state.binding, call.tool, {}])) !== call.digest)
      throw new Error(exploreText().stale);
    if (!call.ok || !call.page) continue;
    const { op, ...input } = call.page.request;
    const args = { ...input, ...(call.page.channel ? { channel: call.page.channel } : {}) };
    const event = { phase: 'request', binding: state.binding, tool: call.tool, args, callId: call.callId,
      requestId: call.callId } as VerifierSessionEvent;
    if (call.tool !== 'verify_' + op || receiptDigest(stable([state.binding, call.tool, args])) !== call.digest)
      throw new Error(exploreText().stale);
    // verifyProgress has already replayed the grants in delivery order.
    // Reuse that log to avoid reopening every prefix of a long session.
    const { message, page } = evidence.prepare(event, state.delivered);
    if (receiptDigest(message) !== call.result || receiptDigest(page) !== receiptDigest(call.page)
      || receiptDigest(page) !== receiptDigest(state.delivered[delivered++])) throw new Error(exploreText().stale);
    if (state.exchanges) {
      const body = JSON.parse(message);
      const exchange = state.exchanges[index];
      if (exchange?.callId !== call.callId || exchange.content !== !!(body.entries?.length || body.hits?.length || body.text?.length))
        throw new Error(exploreText().stale);
    }
  }
  if (delivered !== state.delivered.length) throw new Error(exploreText().stale);
  return state.seal;
}

export function replayRenewals(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string) {
  for (const retry of [job.verifierReadRetry, job.verifierIdRetry]) {
    if (!retry) continue;
    const archived = { ...job, attempt: retry.attempt, exploration: retry.previous };
    if (retry.seal !== replayReadAttempt(value, archived, evidence, fingerprint)) throw new Error(exploreText().stale);
  }
}

export function beginProgress(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string,
  deadline: number, sameArtifacts: boolean): Progress {
  const prior = progressOf(job);
  const binding = bindingFor(value, job);
  if (job.verificationVersion === 2 && !migrating(job)) {
    if (!prior || ![job.attempt, job.attempt - 1].includes(prior.attempt)) throw new Error(exploreText().stale);
    verifyProgress(value, { ...job, attempt: prior.attempt }, evidence, fingerprint);
    const state = structuredClone(prior);
    if (prior.attempt !== job.attempt) {
      if (job.failures?.at(-1)?.attempt !== prior.attempt) throw new Error(exploreText().stale);
      // Keep the backing pages of settled rows solely for report replay. A
      // different attempt must obtain and acknowledge its own grants again.
      const refs = new Set(state.submissions.flatMap(row => row.refs.map(ref => ref.id)));
      const inventory = state.delivered.some(p => p.request.op === 'list' && refs.has(p.ref));
      state.delivered = state.delivered.filter(p => refs.has(p.ref) || inventory && p.request.op === 'list')
        .map(page => ({ ...page, carried: true }));
      delete state.feedback;
      delete state.exchanges;
      Object.assign(state, { binding, attempt: job.attempt, deadline, calls: [], corrections: 0, stalled: 0 });
    }
    return state;
  }
  if (job.response !== undefined || prior && !migrating(job) && Number(prior.version) !== 1
    || job.verifierMigration && !migrating(job)) throw new Error(exploreText().stale);
  const source = value.jobs.findLast(row => row.kind === 'verification' && row.status === 'done'
    && row.contractDigest === job.contractDigest && row.revisionId === job.revisionId);
  const previous = source && progressOf(source);
  const reused = sameArtifacts && previous?.version === 2 && previous.seal === seal(previous)
    ? evidence.reuse(previous.delivered) : { rows: [], delivered: [] };
  const { rows: submissions, delivered } = reused;
  const rows = submissions.length ? evidence.report(submissions, delivered, binding.candidateId, true).rows : [];
  const pending = evidence.items.filter(item => !rows.some(row => row.id === item.id)).map(item => item.id);
  return { version: 2, binding, attempt: job.attempt, deadline, fingerprint, corrections: 0, stalled: 0,
    delivered, submissions, rows, pending, calls: [], seal: '' };
}
