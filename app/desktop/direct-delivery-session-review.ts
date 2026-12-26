import { randomUUID } from 'node:crypto';
import type { DirectDelivery, DirectJob, DirectReviewBudget, DirectReviewPackage, DirectReviewProgress,
  DirectReviewRecount, DirectReviewStop } from '../../src/model/direct-delivery.ts';
import { VERIFIER_REVIEW_WAIT_MESSAGE, VERIFIER_REVIEW_REJECTION_MESSAGE, type VerifierReviewEvent, type VerifierReviewFeedback, type VerifierLegacyReviewEvent, type VerifierSessionBinding,
  type VerifierSessionReply, type VerifierReviewToolArgs } from '../../src/model/runtime.ts';
import { DirectDeliveryService, receiptDigest, reviewProgressValid } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { fileDigest, stable } from './direct-delivery-file-store.ts';
import { DirectRoleRunError, VerifierHostError, type DirectRoleInput } from './direct-delivery-roles.ts';
import { evidenceDiagnostic, type SessionEvidence, type SessionPage } from './direct-delivery-session-evidence.ts';
import { mainLocale } from './i18n.ts';
import messages from './direct-delivery-session.json' with { type: 'json' };

type Request = Extract<VerifierReviewEvent, { requestId: string }>;
type InternalRequest = Extract<VerifierLegacyReviewEvent, { requestId: string }>;
type Turn = { sessionId?: string; isolated?: true; followupBytes?: number; closed?: true; id: string; turnId: string; digest: string; confirmed: boolean; empty?: true; followup?: string };
type Call = {
  feedback?: string; feedbackDigest?: string;
  bytes?: number; waitingFor?: { requestId: string; callId: string }; argumentDigest?: string;
  deliveredAfter?: number; voided?: true; progressAt?: number;
  id: string; turnId: string; callId: string; digest: string;
  requestId?: string; result?: string; message?: string; ok?: boolean; delivered?: boolean;
  page?: SessionPage; content?: boolean; category: 'submit' | 'lookup' | 'other'; code?: string;
};
export type Review = DirectReviewProgress & {
  opening?: true; locale: keyof typeof messages; delivered: SessionPage[]; turns: Turn[]; calls: Call[];
  conflict?: VerifierReviewToolArgs['verify_submit'];
};

const inputLimit = 96 * 1024;
const messageLimit = 48 * 1024;
export const seal = (state: Review) => receiptDigest({ ...state, seal: undefined });
const same = (a: unknown, b: unknown) => receiptDigest(a) === receiptDigest(b);
const current = (state: Review) => state.pending[0]!;
const budget = (state: Review, id: string): DirectReviewBudget => state.budgets[id]!;
const exhausted = (state: Review, b: DirectReviewBudget) => (!state.rule && b.calls >= 12) || !state.feedbackRule && b.stalled >= 4 || !state.ackRule && b.bytes >= inputLimit;
const inFlight = (state: Review) => state.packages.some(pack => !pack.delivered)
  || state.turns.some(turn => !turn.confirmed) || state.calls.some(call => (call.page || state.rule === 3 && call.ok) && !call.delivered && !call.voided);
// A delivered acceptance cannot be advanced by a runtime retry before
// the corresponding model turn has actually settled.
function awaitingSettlement(state: Review) {
  const last = state.turns.at(-1);
  return state.rule === 3 && last && !last.closed && last.id !== current(state);
}

function requestDigest(event: InternalRequest, turnId: string) {
  return receiptDigest(stable([event.binding, ...(event.binding.rule === 3 ? [turnId] : []), event.tool, event.args]));
}

// Only the host can attach a criterion. Never overwrite model-supplied keys.
function internalRequest(event: Request, id: string): InternalRequest {
  if (event.binding.rule !== 3) return event as InternalRequest;
  const { sourceTurnId, ...request } = event;
  const allowed = {
    verify_list: ['id', 'offset'], verify_search: ['id', 'query', 'line', 'offset'],
    verify_read: ['id', 'line', 'end', 'offset'], verify_receipt: ['id', 'channel', 'line', 'end', 'offset'],
    verify_submit: ['status', 'detail', 'refs', 'repairPaths'],
  };
  requireValid(event.args && Object.keys(event.args).every(key => allowed[event.tool].includes(key))
    && (event.tool !== 'verify_list' || event.args.id === 'index'));
  return { ...request, args: { ...event.args, ...(event.tool === 'verify_submit' ? { id } : { items: [id] }) } } as InternalRequest;
}

function preventsIsolation(state: Review, call: Call) {
  return call.category === 'submit' && !call.code && (!state.feedbackRule || call.ok !== false);
}

function validIssue(value: unknown): value is VerifierReviewFeedback {
  return !!value && typeof value === 'object' && Object.keys(value).length === 4
    && ['kind', 'field', 'reason', 'action'].every(key => {
      const field = (value as Record<string, unknown>)[key];
      return typeof field === 'string' && !!field.trim();
    });
}

function validFeedback(message?: string, digest?: string, bytes?: number, early = false) {
  if (!message || Buffer.byteLength(message) !== bytes || bytes > messageLimit || fileDigest(message) !== digest) return false;
  try {
    const issue = JSON.parse(message);
    return validIssue(issue) && (!early || issue.kind === 'arguments');
  } catch { return false; }
}

function rejectionDigest(category: Call['category'], code: string, waitingFor?: Call['waitingFor'], argumentDigest?: string, feedbackDigest?: string) {
  if (feedbackDigest) return receiptDigest([category, code, argumentDigest, feedbackDigest]);
  return receiptDigest([category, code, ...(waitingFor ? [waitingFor, argumentDigest] : [])]);
}

function matchesWaiting(call: Call | undefined, waitingFor: Call['waitingFor']) {
  return !!call?.page && !!call.ok && call.category === 'lookup' && !!waitingFor
    && waitingFor.requestId === call.requestId && waitingFor.callId === call.callId;
}

function discardItem(pages: SessionPage[], id: string) {
  for (let i = pages.length - 1; i >= 0; --i) if (pages[i]!.request.items.includes(id)) pages.splice(i, 1);
}

function acceptedReply(id: string, last: boolean, rotate: boolean) {
  return JSON.stringify(last ? { accepted: id, complete: true } : rotate ? { accepted: id, rotate: true } : { accepted: id });
}

function shouldRotate(state: Review, id: string, beforeReply: number) {
  return beforeReply + (state.ackRule ? Buffer.byteLength(acceptedReply(id, false, false)) : 0) >= inputLimit;
}

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new VerifierHostError(messages[mainLocale()].changed);
}

export function reviewOf(job: DirectJob) {
  const state = (job as DirectJob & { exploration?: Review }).exploration;
  return state?.version === 3 ? state : undefined;
}

export function storeReview(job: DirectJob, state: Review, sent = false) {
  requireValid(job.verificationVersion === 3 && job.attempt === state.attempt);
  state.seal = seal(state);
  Object.assign(job, { exploration: structuredClone(state) });
  if (sent) job.sent = true;
  else delete job.sent;
}

export function reviewExpires(state: Review) {
  return state.receiptRule ? state.progressAt! + 600_000 : state.deadline;
}

export function stopReview(state: Review, reason: DirectReviewStop, safe = false) {
  if (state.stop) return;
  const id = current(state);
  state.stop = reason;
  if (reason === 'runtime' && safe && state.attempt === 1 && id && !inFlight(state) && !awaitingSettlement(state)
    && Date.now() < reviewExpires(state) && !exhausted(state, budget(state, id))) state.safeToRetry = true;
}

export function reviewFailure(state: Review, error: unknown) {
  const facts = error instanceof DirectRoleRunError ? error.facts : undefined;
  if (Date.now() >= reviewExpires(state) || !state.receiptRule && (facts?.outcome === 'timed_out' || facts?.timeoutKind))
    return stopReview(state, 'timeout');
  if (facts?.outcome === 'aborted') return stopReview(state, 'canceled');
  if (inFlight(state) || awaitingSettlement(state)) return stopReview(state, 'delivery');
  if (error instanceof VerifierHostError) return stopReview(state, 'stale');
  // A recovery terminal already consumed the transport policy. The old
  // explicit second-attempt path only applies to legacy request failures.
  stopReview(state, 'runtime', !facts?.modelFailure && facts?.replaySafe === true && facts.outcome === 'failed'
    && (facts.errorCode === 'MODEL_REQUEST_FAILED' || facts.errorCode === 'MODEL_REQUEST_RETRY_EXHAUSTED'));
}

function envelope(state: Review, evidence: SessionEvidence, id: string, saved: number, accepted?: string, sessionId?: string) {
  const { packet, pages } = evidence.packageFor(id, state.binding, saved, sessionId);
  if (Buffer.byteLength(JSON.stringify(packet)) > 40 * 1024) throw new Error('Evidence packet exceeds input limit');
  const copy = messages[state.locale];
  const message = accepted === undefined
    ? [...(state.feedbackRule ? [...copy.boundReview.slice(0, 2), copy.feedbackGuide]
      : state.rule === 3 ? copy.boundReview : state.rule ? copy.review : copy.legacyReview), ...(state.ackRule ? [copy.ackGuide] : []),
      ...(state.receiptRule ? [copy.receiptGuide] : []), JSON.stringify({ packet })].join('\n')
    : JSON.stringify({ accepted, packet });
  return { message, pages, excerpts: packet.excerpts };
}

// The new rule tracks only locations. These in-memory sets never issue grants
// or references. A packet seeds coverage, but cannot itself reset a stall.
function coverage() {
  const seen = new Set<string>();
  const positions = new Map<string, Set<number>>();
  let item: string;
  function observe(id: string, page: SessionPage, result: {
    entries?: { id?: string }[]; hits?: { line: number; offset: number }[]; text?: string;
  }) {
    if (item !== id) {
      seen.clear();
      positions.clear();
      item = id;
    }
    const { request, channel } = page;
    if (request.op === 'list' || request.op === 'search') {
      const before = seen.size;
      for (const entry of result.entries ?? []) seen.add('entry/' + (entry.id ?? receiptDigest(entry)));
      for (const hit of result.hits ?? []) seen.add([request.id, hit.line, hit.offset].join('/'));
      return seen.size > before;
    }
    let novel = false;
    let line = page.line ?? request.line ?? 1;
    let offset = page.offset ?? request.offset ?? 0;
    for (const row of (result.text ?? '').split('\n')) {
      const key = [request.id, channel, line++].join('/');
      if (row.trim()) {
        const columns = positions.get(key) ?? new Set<number>();
        const before = columns.size;
        // Source offsets count UTF-16 units, including both halves of a pair.
        for (let i = 0; i < row.length; ++i) if (row[i]!.trim()) columns.add(offset + i);
        if (columns.size > before) novel = true;
        positions.set(key, columns);
      }
      offset = 0;
    }
    return novel;
  }
  function seed(id: string, rebuilt: ReturnType<typeof envelope>) {
    for (const [index, excerpt] of (rebuilt.excerpts ?? []).entries()) observe(id, rebuilt.pages[index]!, excerpt);
  }
  return { seed, observe };
}

const advance = (b: DirectReviewBudget, novel: boolean) => { b.stalled = novel ? 0 : b.stalled + 1; };
const legacyNovel = (pages: SessionPage[], call: Call) => !!call.content
  && (call.page!.request.op === 'read' || call.page!.request.op === 'receipt')
  && !pages.some(p => p.digest === call.page!.digest && p.request.items.includes(call.id));

// Rebuild the sealed journal in event order. Only legacy turns may span multiple items,
// and a rejected request ends without a transport acknowledgement.
function replay(state: Review, evidence: SessionEvidence, previous?: Review,
  initial = previous?.budgets, material = coverage()) {
  const bound = state.rule === 3;
  // The service checks time order. Recompute novelty from signed source
  // pages as well, so a re-sealed duplicate cannot extend the window.
  const fresh = new Set<Call>();
  const reused = new Set(state.reused);
  const pages = previous ? previous.delivered.filter(page => !page.request.items.includes(current(previous)))
    : state.delivered.filter(page => page.carried);
  const ids = evidence.items.map(item => item.id).filter(id => !reused.has(id)
    && !previous?.rows.some(row => row.id === id));
  const packs = state.packages.filter(pack => pack.attempt === state.attempt);
  const usage: Record<string, DirectReviewBudget> = Object.fromEntries(evidence.items.map(({ id }) =>
    [id, { bytes: 0, calls: 0, stalled: 0, lookups: 0, ...initial?.[id] }]));
  const revised = structuredClone(usage);
  const requests = new Set<string>();
  requireValid(new Set(state.calls.map(call => bound ? stable([call.turnId, call.callId]) : call.callId)).size === state.calls.length
    && new Set(state.turns.map(turn => turn.turnId)).size === state.turns.length);
  let index = 0, packIndex = 0, callIndex = 0, sessionBytes = 0;
  let followup = false, rotate = false;
  let ready = false;
  let consecutiveLimit = false;
  const copy = messages[state.locale];
  function charge(id: string, message: string) {
    const size = Buffer.byteLength(message);
    requireValid(size <= messageLimit && (state.ackRule || usage[id]!.bytes + size <= inputLimit));
    usage[id]!.bytes += size;
    sessionBytes += size;
  }
  function count(id: string, lookup: boolean) {
    const b = usage[id]!;
    requireValid(!exhausted(state, b));
    b.calls++;
    const over = lookup && !state.rule && b.lookups >= 4;
    if (lookup && !over) b.lookups++;
    if (lookup) revised[id]!.lookups++;
    return over;
  }
  function progress(id: string, novel: boolean, old = novel) {
    advance(usage[id]!, state.rule ? novel : old);
    advance(revised[id]!, novel);
    if (!state.feedbackRule && revised[id]!.stalled >= 4) consecutiveLimit = true;
  }
  function packet(turn: Turn, link?: Call) {
    const id = ids[index]!;
    const pack = packs[packIndex++];
    const rebuilt = envelope(state, evidence, id, (previous?.rows.length ?? reused.size) + index, link?.id, turn.sessionId);
    requireValid(pack && pack.id === id && pack.turnId === turn.turnId && pack.callId === link?.callId
      && pack.requestId === link?.requestId && pack.digest === fileDigest(rebuilt.message)
      && pack.bytes === Buffer.byteLength(rebuilt.message)
      && (link ? link.result === pack.digest && !!link.delivered === pack.delivered && !link.message
        : turn.digest === pack.digest && turn.confirmed === pack.delivered));
    charge(id, rebuilt.message);
    ready = pack.delivered;
    if (ready) {
      pages.push(...rebuilt.pages);
      material.seed(id, rebuilt);
    }
  }
  for (const [turnIndex, turn] of state.turns.entries()) {
    requireValid(turn.turnId.trim() && turn.id === ids[index] && typeof turn.confirmed === 'boolean');
    const prior = state.turns[turnIndex - 1];
    if (bound && prior) requireValid(prior.closed || state.ackRule && prior.isolated);
    if (state.ackRule) {
      requireValid(turn.sessionId && (!prior?.isolated || turn.id === prior.id && prior.sessionId !== turn.sessionId));
      if (prior?.sessionId !== turn.sessionId) sessionBytes = 0;
      else if (!followup) requireValid(!rotate);
    }
    if (followup) requireValid(turn.digest === fileDigest(copy.reviewNext));
    else {
      requireValid(!ready && (bound || turnIndex === 0 || sessionBytes >= inputLimit));
      if (!state.ackRule && sessionBytes >= inputLimit) sessionBytes = 0;
      packet(turn);
    }
    const start = callIndex;
    let waiting: { call: Call; acknowledge(): void } | undefined;
    while (state.calls[callIndex]?.turnId === turn.turnId) {
      const call = state.calls[callIndex++]!;
      const { id, requestId, category, page, message } = call;
      if (state.ackRule) {
        requireValid(Number.isSafeInteger(call.bytes) && (call.code === 'waiting-delivery') === !!waiting);
        if (call.code === 'waiting-delivery') {
          requireValid(matchesWaiting(waiting?.call, call.waitingFor) && /^[a-f0-9]{64}$/.test(call.argumentDigest ?? '')
            && category !== 'other' && call.bytes === Buffer.byteLength(VERIFIER_REVIEW_WAIT_MESSAGE)
            && call.digest === rejectionDigest(category, call.code, call.waitingFor, call.argumentDigest)
            && turn.confirmed && turn.id === id && !page && !message && !requestId && call.ok === undefined);
          count(id, category === 'lookup');
          progress(id, false);
          charge(id, VERIFIER_REVIEW_WAIT_MESSAGE);
          if (waiting?.call.deliveredAfter === callIndex) {
            requireValid(state.feedbackRule || usage[id]!.stalled < 4);
            waiting.acknowledge();
            waiting = undefined;
          }
          continue;
        }
        if (!page && !call.code) requireValid(call.bytes === Buffer.byteLength(message ?? ''));
      }
      requireValid(turn.confirmed && ready && (!bound || turn.id === id) && id === ids[index] && call.callId.trim()
        && /^[a-f0-9]{64}$/.test(call.digest) && (call.delivered === undefined || typeof call.delivered === 'boolean')
        && (!call.delivered || call.ok));
      const over = count(id, category === 'lookup');
      if (call.code) {
        requireValid(['submit', 'lookup', 'other'].includes(category)
          && ['invalid-arguments', 'invalid-call', 'unavailable-tool', 'unconfirmed-delivery'].includes(call.code)
          && (state.feedbackRule
            ? validFeedback(call.feedback, call.feedbackDigest, call.bytes, true) && /^[a-f0-9]{64}$/.test(call.argumentDigest ?? '')
              && call.digest === rejectionDigest(category, call.code, undefined, call.argumentDigest, call.feedbackDigest)
            : call.digest === receiptDigest([category, call.code])) && !requestId && !message && !page
          && call.ok === undefined && !call.result);
        progress(id, false);
        if (state.ackRule) requireValid(call.code !== 'unconfirmed-delivery'
          && (state.feedbackRule || call.bytes === Buffer.byteLength(VERIFIER_REVIEW_REJECTION_MESSAGE)));
        if (!state.ackRule && usage[id]!.bytes + Buffer.byteLength(VERIFIER_REVIEW_REJECTION_MESSAGE) > inputLimit)
          requireValid(state.stop === 'input' && callIndex === state.calls.length);
        else charge(id, state.feedbackRule ? call.feedback! : VERIFIER_REVIEW_REJECTION_MESSAGE);
        continue;
      }
      const requestKey = turn.sessionId ? stable([turn.sessionId, requestId]) : requestId;
      requireValid(requestId && requestId.trim() && requestKey && !requests.has(requestKey) && (category === 'submit' || category === 'lookup'));
      requests.add(requestKey);
      if (message) {
        requireValid(fileDigest(message) === call.result);
        charge(id, message);
      }
      if (call.ok === false) {
        requireValid(message && !page && !call.delivered && call.content === undefined);
        const feedback = JSON.parse(message);
        if (state.feedbackRule && category === 'submit')
          requireValid(validFeedback(message, call.feedbackDigest, call.bytes) && call.result === call.feedbackDigest);
        else requireValid(feedback.id === id && typeof feedback.reason === 'string' && feedback.action === copy.reviewNext
          && (feedback.reason === copy.reviewLimit) === over);
        progress(id, false);
      } else if (page) {
        requireValid(!over && category === 'lookup' && call.ok && !message);
        const { op, ...args } = page.request;
        const event = { phase: 'request', binding: state.binding, callId: call.callId, requestId,
          tool: 'verify_' + op, args: { ...args, ...(page.channel && { channel: page.channel }) } } as InternalRequest;
        const result = evidence.prepare(event, pages, turn.sessionId, turn.turnId);
        const body = JSON.parse(result.message);
        requireValid(args.items.length === 1 && args.items[0] === id && call.digest === requestDigest(event, turn.turnId)
          && call.result === fileDigest(result.message) && call.content === !!body.text?.trim() && same(page, result.page));
        charge(id, result.message);
        if (state.ackRule) requireValid(call.bytes === Buffer.byteLength(result.message));
        ready = false;
        const acknowledge = () => {
          const novel = material.observe(id, page, body);
          if (novel) fresh.add(call);
          progress(id, novel, legacyNovel(pages, call));
          pages.push(page);
          ready = true;
        };
        if (call.delivered && (call.deliveredAfter ?? callIndex) === callIndex) acknowledge();
        else if (state.ackRule) waiting = { call, acknowledge };
      } else if (call.ok) {
        const row = state.submissions.find(row => row.id === id);
        requireValid(category === 'submit' && row && call.content === undefined);
        const { basisDigest, ...args } = row;
        requireValid(receiptDigest(stable([state.binding, ...(bound ? [turn.turnId] : []), 'verify_submit', args])) === call.digest);
        fresh.add(call);
        progress(id, true);
        ++index;
        ready = false;
        if (!message && !call.result && state.stop === 'input') continue;
        if (bound) {
          rotate = !!message && !!ids[index] && shouldRotate(state, id, sessionBytes - Buffer.byteLength(message));
          requireValid(message && message === acceptedReply(id, !ids[index], rotate)
            && (!turn.closed || call.delivered));
        } else if (ids[index] && !message) {
          requireValid(sessionBytes < inputLimit);
          packet(turn, call);
        } else {
          requireValid(message === JSON.stringify(ids[index] ? { accepted: id, rotate: true } : { accepted: id, complete: true })
            && (!ids[index] || sessionBytes - Buffer.byteLength(message) >= inputLimit));
        }
      } else {
        requireValid(!message && !call.result && callIndex === state.calls.length
          && (state.stop === 'input' || state.stop === 'blocked' && category === 'submit'
            && receiptDigest(stable([state.binding, ...(bound ? [turn.turnId] : []), 'verify_submit', state.conflict])) === call.digest));
      }
    }
    if (state.ackRule && turn.isolated) {
      requireValid(waiting?.call.voided && !waiting.call.delivered && !turn.closed && !turn.followup
        && !state.calls.slice(start, callIndex).some(call => preventsIsolation(state, call))
        && (state.feedbackRule || usage[turn.id]!.stalled < 4));
      progress(turn.id, false);
      discardItem(pages, turn.id);
    } else if (waiting) {
      requireValid(!waiting.call.delivered && !waiting.call.voided && !turn.closed && turnIndex === state.turns.length - 1);
    }
    if (turn.empty) {
      requireValid(start === callIndex && turn.confirmed && ready);
      count(turn.id, false);
      progress(turn.id, false);
    }
    if (bound && turn.closed !== undefined) requireValid(turn.closed === true && turn.confirmed
      && (turn.followup || !ready && state.calls[callIndex - 1]?.category === 'submit'
        && state.calls[callIndex - 1]?.ok && state.calls[callIndex - 1]?.delivered));
    followup = !!turn.followup;
    if (turn.followup) {
      requireValid((!bound || turn.closed) && ready && turn.confirmed && turn.followup === ids[index] && (turn.empty || start < callIndex)
        && !exhausted(state, usage[turn.followup]!));
      if (state.ackRule) requireValid(turn.followupBytes === Buffer.byteLength(copy.reviewNext));
      charge(turn.followup, copy.reviewNext);
    }
  }
  requireValid(callIndex === state.calls.length && packIndex === packs.length
    && same(ids.slice(index), state.pending) && same(pages, state.delivered));
  for (const [id, b] of Object.entries(usage)) {
    const recorded = budget(state, id);
    requireValid(recorded && recorded.calls === b.calls && recorded.lookups === b.lookups
      && recorded.stalled === b.stalled && recorded.bytes === b.bytes);
    revised[id]!.bytes = b.bytes;
    revised[id]!.calls = b.calls;
  }
  requireValid(state.calls.every(call => (call.progressAt !== undefined) === (!!state.receiptRule && fresh.has(call))));
  evidence.replay(pages);
  if (state.blocked) {
    requireValid(state.conflict?.status === 'blocked' && state.conflict.id === state.blocked.id
      && state.conflict.detail === state.blocked.detail);
    evidence.blocked(state.conflict, pages);
  }
  if (bound) {
    requireValid(!state.summary || !state.stop && !state.pending.length && !inFlight(state)
      && (!state.turns.length || state.turns.at(-1)!.closed));
    requireValid(!!state.blocked === !!state.conflict);
    if (state.blocked) {
      const last = state.calls.at(-1);
      requireValid(last && last.category === 'submit' && last.ok === undefined && !last.code
        && last.id === state.blocked.id && last.turnId === state.turns.at(-1)?.turnId);
    }
    if (state.safeToRetry) requireValid(!state.opening && !awaitingSettlement(state) && !inFlight(state));
  }
  const report = state.submissions.length
    ? evidence.report(state.submissions, pages, state.binding.candidateId, bound || !!state.pending.length) : undefined;
  if (report) requireValid(same(report.rows, state.rows) && same(report.session!.submissions, state.submissions)
    && (state.pending.length || bound && !state.summary || report.summary === state.summary));
  return { report, revised, material, consecutiveLimit };
}

function recount(state: Review, evidence: SessionEvidence, result: ReturnType<typeof replay>): DirectReviewRecount {
  const id = current(state);
  const prior = budget(state, id);
  requireValid(!state.rule && state.attempt === 1 && state.stop === 'budget' && id && !state.summary
    && !state.safeToRetry && !inFlight(state) && !result.consecutiveLimit && !state.turns.at(-1)?.followup
    && !state.calls.some(call => call.code === 'unconfirmed-delivery')
    && (prior.stalled === 4 || prior.calls === 12) && prior.bytes < inputLimit);
  const next = { ...state, rule: 2 as const, binding: { ...state.binding, attempt: 2 } };
  const size = Buffer.byteLength(envelope(next, evidence, id, state.rows.length).message);
  requireValid(size <= messageLimit && size + prior.bytes <= inputLimit);
  return { rule: 2, seal: state.seal, fingerprint: state.fingerprint, id, budgets: result.revised };
}

export function recountReview(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string): DirectReviewRecount {
  const state = reviewOf(job);
  requireValid(state && state.fingerprint === fingerprint && reviewProgressValid(value, job));
  return recount(state, evidence, replay(state, evidence));
}

export function replayBindingConflict(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string) {
  verifyReview(value, job, evidence, fingerprint);
  const state = reviewOf(job)!;
  const first = state.calls[0];
  const prior = job.verifierReviewRetry?.previous as Review | undefined;
  requireValid(prior && job.verifierReviewRetry?.recount && !prior.rows.length && !inFlight(prior)
    && !state.rows.length && !inFlight(state) && !state.turns.at(-1)?.followup
    && state.attempt === 2 && state.rule === 2 && state.stop === 'budget'
    && state.calls.length === 4 && budget(state, current(state)).stalled === 4
    && state.calls.every(call => call.id === current(state) && call.ok === false && !call.delivered)
    && first?.category === 'lookup' && first.digest === receiptDigest(stable([state.binding, 'verify_list', { id: 'index', items: [] }]))
    && JSON.parse(first.message!).reason === messages[state.locale].invalid);
  return { rule: 3 as const, seal: state.seal, previousSeal: prior.seal };
}

type Team = ReturnType<typeof DirectDeliveryService.reviewTeams>[number];

export function teamEvidence(evidence: SessionEvidence, team: Team): SessionEvidence {
  const items = evidence.items.filter(item => team.criterionIds.includes(item.id));
  requireValid(items.length && items.length === team.criterionIds.length);
  return { ...evidence, items };
}

function verifyTeams(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string, state: Review) {
  const teams = DirectDeliveryService.reviewTeams(value, job);
  requireValid(state.rule === 3 && state.teams?.length && evidence.receiptRule === job.receiptRule);
  const pages: SessionPage[] = [];
  for (const entry of state.teams) {
    const team = teams.find(row => row.id === entry.binding.teamId);
    requireValid(team && entry.fingerprint === receiptDigest([fingerprint, team]));
    const scoped = teamEvidence(evidence, team);
    if (entry.reused?.length) {
      const source = value.jobs.slice(0, value.jobs.findIndex(row => row.id === job.id)).findLast(row =>
        row.kind === 'verification' && row.status === 'done' && row.contractDigest === job.contractDigest
        && row.revisionId === job.revisionId);
      const aggregate = source && reviewOf(source);
      const original = aggregate?.teams?.find(row => row.binding.teamId === team.id) as Review | undefined;
      requireValid(aggregate?.summary && aggregate.seal === seal(aggregate) && original?.summary && !original.stop
        && original.seal === seal(original) && original.binding.contractDigest === job.contractDigest
        && entry.reused.every(id => original.submissions.some(row => row.id === id && same(row, entry.submissions.find(item => item.id === id)))));
      const refs = new Set(original.submissions.filter(row => entry.reused!.includes(row.id)).flatMap(row => row.refs.map(ref => ref.id)));
      const carried = (entry as Review).delivered.filter(page => page.carried);
      requireValid(carried.length === refs.size && carried.every(page => refs.has(page.ref)
        && original.delivered.some(prior => same({ ...prior, carried: true }, page))));
    } else requireValid(!(entry as Review).delivered.some(page => page.carried));
    const previous = job.verifierReviewRetry?.previous.teams?.find(row => row.binding.teamId === team.id) as Review | undefined;
    if (entry.attempt === 2) {
      requireValid(previous && (job.verifierReviewRetry?.ack
        ? previous.stop === 'delivery' && !previous.ackRule && entry.ackRule === 1
        : job.verifierReviewRetry?.feedback
        ? previous.stop === 'budget' && !previous.feedbackRule && entry.feedbackRule === 1 && !inFlight(previous) && !awaitingSettlement(previous)
        : previous.safeToRetry && previous.stop === 'runtime' && !inFlight(previous)));
      const prior = replay(previous, scoped);
      replay(entry as Review, scoped, previous, previous.budgets, prior.material);
    } else replay(entry as Review, scoped);
    pages.push(...(entry as Review).delivered);
  }
  if (!state.summary) return;
  requireValid(!state.stop && state.teams.length === teams.length && state.teams.every(row => row.summary && !row.stop));
  const report = evidence.report(state.submissions, pages, state.summary);
  requireValid(report.summary === state.summary && same(report.rows, state.rows) && same(report.session?.submissions, state.submissions));
  return DirectDeliveryService.reviewTeamReport(value, job, report);
}

export function verifyReview(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string) {
  const state = reviewOf(job);
  requireValid(state && reviewProgressValid(value, job));
  if (job.reviewRule === 3) return verifyTeams(value, job, evidence, fingerprint, state);
  requireValid(state.fingerprint === fingerprint);
  const previous = job.verifierReviewRetry?.previous as Review | undefined;
  if (!previous) return replay(state, evidence).report;
  const result = replay(previous, evidence);
  const updated = job.verifierReviewRetry?.recount;
  if (updated) requireValid(same(updated, recount(previous, evidence, result)));
  if (state.attempt === 1) return result.report;
  return replay(state, evidence, previous, updated?.budgets, result.material).report;
}

export function beginReview(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string, sameArtifacts: boolean, team?: Team): Review {
  requireValid((job.reviewRule === 3) === !!team);
  requireValid(value.verificationVersion === 3 && job.verificationVersion === 3
    && (!job.feedbackRule || job.receiptRule === 1) && job.receiptRule === evidence.receiptRule && job.reviewDeadline !== undefined
    && (job.receiptRule ? team && job.ackRule === 1 && job.reviewDeadline === 0 : job.reviewDeadline > 0)
    && job.baseId === value.integrated!.snapshot.id && job.response === undefined);
  const binding: VerifierSessionBinding = { version: 3, projectId: value.identity, taskId: value.id,
    revisionId: value.revisionId ?? null, candidateId: job.baseId, jobId: job.id, attempt: job.attempt,
    ...(team && { rule: 3 as const, teamId: team.id, contractDigest: job.contractDigest!, ...(job.ackRule && { ackRule: job.ackRule }),
      ...(job.receiptRule && { receiptRule: job.receiptRule }), ...(job.feedbackRule && { feedbackRule: job.feedbackRule }) }) } as VerifierSessionBinding;
  const now = Date.now();
  const clock = job.receiptRule && { receiptRule: job.receiptRule, startedAt: now, progressAt: now,
    ...(job.feedbackRule && { feedbackRule: job.feedbackRule }) };
  const saved = reviewOf(job);
  const prior = team ? saved?.teams?.find(entry => entry.binding.teamId === team.id) as Review | undefined : saved;
  if (team) {
    if (saved) verifyReview(value, job, evidence, fingerprint);
    fingerprint = receiptDigest([fingerprint, team]);
    evidence = teamEvidence(evidence, team);
  }
  if (prior) {
    if (!team) verifyReview(value, job, evidence, fingerprint);
    const state = structuredClone(prior);
    if (team && state.summary) return state;
    if (state.attempt === job.attempt) {
      // A restarted process cannot prove delivery to the vanished session.
      if ((team ? state.opening || state.turns.length && !state.turns.at(-1)?.closed && !state.turns.at(-1)?.isolated : job.sent) || inFlight(state) || state.packages.some(p => p.id === current(state) && p.attempt === state.attempt
        && !state.turns.some(t => t.turnId === p.turnId && t.isolated)))
        stopReview(state, 'delivery');
      delete state.opening;
      return state;
    }
    requireValid(job.attempt === 2 && prior.attempt === 1 && job.verifierReviewRetry && (team
      ? job.verifierReviewRetry.previous.teams?.some(entry => entry.seal === state.seal && (entry.safeToRetry
        || job.verifierReviewRetry?.ack && entry.stop === 'delivery'
        || job.verifierReviewRetry?.feedback && entry.stop === 'budget' && !entry.feedbackRule))
      : job.verifierReviewRetry.previous.seal === state.seal));
    state.delivered = state.delivered.filter(page => !page.request.items.includes(current(state)));
    const updated = job.verifierReviewRetry.recount;
    if (updated) {
      state.rule = updated.rule;
      state.budgets = structuredClone(updated.budgets);
    }
    delete state.safeToRetry;
    delete state.stop;
    return { ...state, ...clock, ...(job.ackRule && { ackRule: job.ackRule }), attempt: 2, binding, deadline: job.reviewDeadline, calls: [], turns: [], seal: '' };
  }
  requireValid(job.attempt === 1 && !job.verifierReviewRetry && (team || !('exploration' in job && job.exploration)));
  const source = value.jobs.findLast(row => row.id !== job.id && row.kind === 'verification' && row.status === 'done'
    && row.contractDigest === job.contractDigest && row.revisionId === job.revisionId);
  const aggregate = source && reviewOf(source);
  const previous = team ? aggregate?.teams?.find(row => row.binding.teamId === team.id) as Review | undefined : aggregate;
  const reuse = sameArtifacts && aggregate?.summary && aggregate.seal === seal(aggregate)
    && previous?.summary && previous.seal === seal(previous) && !previous.stop
    && (!team || previous.binding.contractDigest === binding.contractDigest && previous.rule === 3)
    ? evidence.reuse(previous.delivered) : { rows: [], delivered: [] };
  if (team) {
    reuse.rows = reuse.rows.filter(row => team.criterionIds.includes(row.id)
      && previous?.submissions.some(saved => same(saved, row)));
    reuse.delivered = reuse.delivered.filter(page => reuse.rows.some(row => row.refs.some(ref => ref.id === page.ref)));
  }
  const pending = evidence.items.filter(item => !reuse.rows.some(row => row.id === item.id)).map(item => item.id);
  const report = reuse.rows.length ? evidence.report(reuse.rows, reuse.delivered, binding.candidateId, !!team || !!pending.length) : undefined;
  const budgets = Object.fromEntries(evidence.items.map(({ id }) => [id, { bytes: 0, calls: 0, stalled: 0, lookups: 0 }]));
  const state: Review = { version: 3, rule: team ? 3 : 2, ...clock, ...(job.ackRule && { ackRule: job.ackRule }), binding, fingerprint, deadline: job.reviewDeadline, attempt: 1,
    rows: report?.rows ?? [], submissions: report?.session?.submissions ?? [], reused: reuse.rows.map(row => row.id),
    delivered: reuse.delivered, pending, budgets, packages: [], turns: [], calls: [], seal: '', locale: mainLocale() };
  if (!pending.length) state.summary = report!.summary;
  if (job.sent && !team) stopReview(state, 'delivery');
  return state;
}

// One instance per blank model session. A session can span many prompt turns
// and many criteria. Only an accepted boundary can request a rotation.
export function reviewSession(state: Review, evidence: SessionEvidence, refresh: () => Promise<SessionEvidence>, save: () => void,
  previous?: DirectReviewProgress) {
  requireValid(state.attempt !== 2 || !state.rule || previous?.attempt === 1 && previous.fingerprint === state.fingerprint);
  const sessionId = state.ackRule ? randomUUID() : undefined;
  const prior = previous as Review | undefined;
  const material = previous && state.rule ? replay(previous as Review, evidence).material : coverage();
  if (state.ackRule && state.turns.length) replay(state, evidence, prior, prior?.budgets, material);
  let missing: Call | undefined;
  let isolated = false;
  let pendingMessage: string | undefined;
  const copy = messages[state.locale];
  let bytes = 0;
  let rotate = false;
  let finalSummary: string | undefined;
  let closed = false;
  let busy = false;
  let visible = false;
  const replayIds = new Map<string, string>();
  let turn: Turn | undefined;
  let expected: string;
  const first = current(state);

  function halt(reason: DirectReviewStop): never {
    stopReview(state, reason);
    save();
    throw new VerifierHostError(copy.unfinished);
  }
  function check() {
    if (closed || isolated || state.stop) throw new VerifierHostError(copy.unfinished);
    if (Date.now() >= reviewExpires(state)) halt('timeout');
  }
  function progressed(call: Call) {
    if (!state.receiptRule) return;
    const now = Date.now();
    if (now < state.progressAt! || now >= reviewExpires(state)) {
      // Validation can span the boundary. An unsaved submission has no
      // result or delivery record, unlike an already prepared lookup.
      if (call.category === 'submit') {
        requireValid(state.calls.pop() === call);
        budget(state, call.id).calls--;
      }
      halt(now < state.progressAt! ? 'stale' : 'timeout');
    }
    call.progressAt = state.progressAt = now;
  }
  function charge(id: string, message: string) {
    const size = Buffer.byteLength(message);
    const b = budget(state, id);
    if (size > messageLimit || !state.ackRule && size + b.bytes > inputLimit) halt('input');
    b.bytes += size;
    bytes += size;
    return size;
  }
  function register(id: string, message: string, turnId: string, call?: Call) {
    const pack: DirectReviewPackage = { id, ...(sessionId && { sessionId }), attempt: state.attempt, delivered: false,
      bytes: charge(id, message), digest: fileDigest(message), turnId,
      ...(call && { callId: call.callId, requestId: call.requestId }) };
    state.packages.push(pack);
  }
  function started(turnId: string) {
    check();
    if (turn || !turnId.trim() || state.turns.some(t => t.turnId === turnId)) halt('delivery');
    const id = current(state);
    if (!state.packages.some(p => p.id === id && p.attempt === state.attempt && p.sessionId === sessionId)) register(id, expected, turnId);
    turn = { id, turnId, ...(sessionId && { sessionId }), digest: fileDigest(expected), confirmed: false };
    state.turns.push(turn);
  }
  function activate(source: SessionEvidence, pack: DirectReviewPackage) {
    const call = pack.callId ? state.calls.find(row => row.callId === pack.callId) : undefined;
    const rebuilt = envelope(state, source, pack.id, state.rows.length, call?.id, sessionId);
    if (pack.id !== current(state) || pack.delivered || pack.digest !== fileDigest(rebuilt.message)) halt('delivery');
    source.replay([...state.delivered, ...rebuilt.pages]);
    material.seed(pack.id, rebuilt);
    state.delivered.push(...rebuilt.pages);
    pack.delivered = true;
  }
  function checkBudget(id: string) {
    if (current(state) !== id) return;
    const b = budget(state, id);
    if (state.rule && !state.ackRule && b.bytes >= inputLimit) halt('input');
    if (exhausted(state, b)) halt('budget');
  }
  function reject(call: Call, reason: string) {
    const message = JSON.stringify({ id: call.id, reason, action: copy.reviewNext });
    charge(call.id, message);
    budget(state, call.id).stalled++;
    call.ok = false;
    call.message = message;
    return message;
  }
  function submit(source: SessionEvidence, call: Call, args: VerifierReviewToolArgs['verify_submit']) {
    const { status } = args;
    if (status === 'blocked') {
      source.blocked(args, state.delivered);
      state.blocked = { id: args.id, detail: args.detail };
      state.conflict = structuredClone(args);
      halt('blocked');
    }
    const row = source.submit({ ...args, status }, state.delivered);
    const report = source.report([...state.submissions, row], state.delivered, state.binding.candidateId, state.rule === 3 || state.pending.length > 1);
    progressed(call);
    state.submissions = report.session!.submissions;
    state.rows = report.rows;
    state.pending.shift();
    budget(state, call.id).stalled = 0;
    call.ok = true;
    const accepted = call.id;
    if (state.rule === 3) {
      if (!state.pending.length) finalSummary = report.summary;
      else rotate = shouldRotate(state, accepted, bytes);
      const message = acceptedReply(accepted, !!finalSummary, rotate);
      charge(accepted, message);
      call.message = message;
      return message;
    }
    if (!state.pending.length) state.summary = report.summary;
    else if (bytes >= inputLimit) rotate = true;
    else {
      // This reply belongs to the next item. Never lose an already accepted
      // submission if even the smallest new packet cannot be constructed.
      let message: string;
      try { message = envelope(state, source, current(state), state.rows.length, accepted).message; }
      catch { return halt('input'); }
      register(current(state), message, call.turnId, call);
      return message;
    }
    const message = JSON.stringify(rotate ? { accepted, rotate } : { accepted, complete: true });
    charge(accepted, message);
    call.message = message;
    return message;
  }
  function request(source: SessionEvidence, call: Call, event: InternalRequest) {
    try {
      if (event.tool === 'verify_submit') {
        if (event.args.id !== call.id) return reject(call, copy.invalid);
        return submit(source, call, event.args);
      }
      if (event.args.items.length !== 1 || event.args.items[0] !== call.id) return reject(call, copy.invalid);
      const { page, message } = source.prepare(event, state.delivered, sessionId, call.turnId);
      charge(call.id, message);
      pendingMessage = message;
      call.page = page;
      call.content = !!JSON.parse(message).text?.trim();
      call.ok = true;
      return message;
    } catch (error) {
      if (error instanceof VerifierHostError || state.stop) throw error;
      const diagnostic = evidenceDiagnostic(error);
      if (state.feedbackRule && (event.tool === 'verify_submit' || !diagnostic)) {
        if (event.tool === 'verify_submit' && error instanceof Error && 'issue' in error && validIssue(error.issue)) {
          const { kind, field, reason, action } = error.issue;
          const message = JSON.stringify({ kind, field, reason, action });
          if (Buffer.byteLength(message) <= messageLimit) {
            charge(call.id, message);
            budget(state, call.id).stalled++;
            call.ok = false;
            call.message = message;
            call.feedbackDigest = fileDigest(message);
            return message;
          }
        }
        // Never turn a host failure into a repairable model response.
        requireValid(state.calls.pop() === call);
        budget(state, call.id).calls--;
        if (call.category === 'lookup') budget(state, call.id).lookups--;
        return halt('stale');
      }
      if (state.rule === 3 && diagnostic && ['id', 'items', 'budget'].includes(diagnostic.field))
        return reject(call, copy.readFailed);
      return reject(call, diagnostic ? [diagnostic.reason, diagnostic.action].join('\n')
        : event.tool === 'verify_submit' && error instanceof Error ? error.message.slice(0, 400) : copy.readFailed);
    }
  }
  function delivered(source: SessionEvidence, call: Call) {
    if (call.delivered) return;
    if (!call.ok) halt('delivery');
    const pack = state.packages.find(p => p.attempt === state.attempt && p.requestId === call.requestId);
    if (pack) activate(source, pack);
    const page = call.page;
    if (page) {
      if (!pendingMessage || fileDigest(pendingMessage) !== call.result) halt('delivery');
      source.replay([...state.delivered, page]);
      const novel = state.rule ? material.observe(call.id, page, JSON.parse(pendingMessage))
        : legacyNovel(state.delivered, call);
      if (novel) progressed(call);
      if (state.ackRule) call.deliveredAfter = state.calls.length;
      pendingMessage = undefined;
      state.delivered.push(page);
      advance(budget(state, call.id), novel);
    }
    call.delivered = true;
    save();
    checkBudget(call.id);
  }
  function repeat(source: SessionEvidence, call: Call, event: InternalRequest) {
    const pack = state.packages.find(p => p.attempt === state.attempt && p.requestId === call.requestId);
    const terminal = call.ok && call.category === 'submit' && !pack;
    if (state.rule !== 3 && (terminal ? !rotate && !state.summary : (pack?.id ?? call.id) !== current(state))) halt('delivery');
    const message = call.message ?? (pack ? envelope(state, source, pack.id, state.rows.length, call.id).message
      : source.prepare(event, state.delivered, sessionId, call.turnId).message);
    if (fileDigest(message) !== call.result) halt('delivery');
    return { requestId: event.requestId, message, ok: !!call.ok };
  }
  function processEvent(source: SessionEvidence, event: VerifierReviewEvent, turnId: string): VerifierSessionReply | undefined {
    if (missing || stable(event.binding) !== stable(state.binding)
      || (state.rule === 3 ? event.sourceTurnId !== turnId : event.sourceTurnId !== undefined)) halt('delivery');
    if (!turn && event.phase === 'prompt') started(turnId);
    if (!turn || turn.turnId !== turnId) halt('delivery');
    if (event.phase === 'prompt') {
      if (event.promptDigest !== turn.digest) halt('delivery');
      if (turn.confirmed) return;
      const pack = state.packages.find(p => !p.requestId && p.turnId === turnId && p.attempt === state.attempt);
      if (pack) activate(source, pack);
      turn.confirmed = true;
      save();
      return;
    }
    visible = true;
    if (!event.callId?.trim()) halt('delivery');
    const prior = state.calls.find(row => row.callId === event.callId && (state.rule !== 3 || row.turnId === turnId));
    if (state.rule === 3 && (!turn.confirmed || !prior && turn.id !== current(state))) halt('delivery');
    const local = event.phase === 'rejected';
    const waiting = local && event.code === 'waiting-delivery';
    const early = local && state.feedbackRule && ['invalid-arguments', 'invalid-call', 'unavailable-tool'].includes(event.code);
    if (local && (early
      ? event.waitingFor || !/^[a-f0-9]{64}$/.test(event.argumentDigest ?? '')
        || !validFeedback(event.feedback, event.feedbackDigest, event.feedbackBytes, true)
      : event.feedback !== undefined || event.feedbackDigest !== undefined || event.feedbackBytes !== undefined)) halt('delivery');
    if (waiting && prior) {
      if (!state.ackRule || prior.code !== event.code || prior.digest !== rejectionDigest(
        event.category, event.code, event.waitingFor, event.argumentDigest)) halt('delivery');
      return;
    }
    if (local && (waiting || event.code === 'missing-delivery' || event.code === 'delivery-conflict')) {
      if (!state.ackRule || !turn.confirmed || event.code === 'delivery-conflict') halt('delivery');
      const open = state.calls.filter(row => row.ok && !row.delivered && !row.voided);
      const lookup = open[0];
      if (open.length !== 1 || lookup?.turnId !== turnId || !matchesWaiting(lookup, event.waitingFor)
        || !pendingMessage || lookup.result !== fileDigest(pendingMessage)) halt('delivery');
      if (event.code === 'missing-delivery') {
        if (prior !== lookup || event.category !== 'lookup'
          || state.calls.some(row => row.turnId === turnId && preventsIsolation(state, row))) halt('delivery');
        missing = lookup;
        return;
      }
      if (event.category === 'other' || !/^[a-f0-9]{64}$/.test(event.argumentDigest ?? '')) halt('delivery');
    } else if (local && (event.waitingFor || !early && event.argumentDigest || state.ackRule && event.code === 'unconfirmed-delivery')) halt('delivery');
    const requestEvent = local ? undefined : internalRequest(event, turn.id);
    const digest = local ? rejectionDigest(event.category, event.code, event.waitingFor, event.argumentDigest, event.feedbackDigest) : requestDigest(requestEvent!, turnId);
    const usedRequest = (id: string) => state.calls.some(row => row.requestId === id
      && (!sessionId || state.turns.some(t => t.turnId === row.turnId && t.sessionId === sessionId)));
    if (prior) {
      if (prior.digest !== digest || prior.turnId !== turnId) halt('delivery');
      if (local) return;
      if (prior.requestId !== event.requestId) {
        // The runtime assigns a fresh transport ID when replaying the same
        // native call. It cannot acknowledge an earlier in-flight result.
        if (!event.requestId.trim() || prior.ok && !prior.delivered
          || usedRequest(event.requestId)
          || replayIds.has(event.requestId) && replayIds.get(event.requestId) !== prior.callId) halt('delivery');
        if (event.phase === 'delivered' && !replayIds.has(event.requestId)) halt('delivery');
        replayIds.set(event.requestId, prior.callId);
      }
      if (event.phase === 'delivered') {
        delivered(source, prior);
        return;
      }
      return repeat(source, prior, requestEvent!);
    }
    if (!local && (event.phase !== 'request' || !event.requestId?.trim()
      || replayIds.has(event.requestId) || usedRequest(event.requestId))) halt('delivery');
    const id = current(state);
    if (!id || rotate) halt('delivery');
    if (!waiting && (!local || state.rule) && (!turn.confirmed || inFlight(state))) halt('delivery');
    checkBudget(id);
    const b = budget(state, id);
    const category = local ? event.category : event.tool === 'verify_submit' ? 'submit' : 'lookup';
    const call: Call = { id, turnId, callId: event.callId, digest, category, ...(state.ackRule && { bytes: 0 }) };
    state.calls.push(call);
    b.calls++;
    const over = !state.rule && category === 'lookup' && b.lookups >= 4;
    if (category === 'lookup' && !over) b.lookups++;
    if (local) {
      call.code = event.code;
      b.stalled++;
      const charged = charge(id, waiting ? VERIFIER_REVIEW_WAIT_MESSAGE : event.feedback ?? VERIFIER_REVIEW_REJECTION_MESSAGE);
      if (state.ackRule) call.bytes = charged;
      if (early) {
        call.feedback = event.feedback;
        call.feedbackDigest = event.feedbackDigest;
        call.argumentDigest = event.argumentDigest;
      }
      if (waiting) {
        call.waitingFor = structuredClone(event.waitingFor);
        call.argumentDigest = event.argumentDigest;
      }
      save();
      if (!turn.confirmed) halt('delivery');
      checkBudget(id);
      return;
    }
    call.requestId = event.requestId;
    const message = over ? reject(call, copy.reviewLimit) : request(source, call, requestEvent!);
    call.result = fileDigest(message);
    if (state.ackRule) call.bytes = Buffer.byteLength(message);
    save();
    if (!call.page) checkBudget(id);
    return { requestId: event.requestId, ok: !!call.ok, message };
  }

  check();
  requireValid(first && !inFlight(state) && !state.packages.some(p => p.attempt === state.attempt && p.id === first && p.sessionId === sessionId));
  checkBudget(first);
  try { expected = envelope(state, evidence, first, state.rows.length, undefined, sessionId).message; }
  catch { return halt('input'); }
  if (Buffer.byteLength(expected) > messageLimit || !state.ackRule && budget(state, first).bytes + Buffer.byteLength(expected) > inputLimit)
    halt('input');
  const verifierReview: NonNullable<DirectRoleInput['verifierReview']> = {
    binding: structuredClone(state.binding),
    expires: () => reviewExpires(state),
    ...(state.ackRule && { isolated() { isolated = true; } }),
    async exchange(event, turnId) {
      check();
      if (busy) halt('delivery');
      busy = true;
      try {
        const source = await refresh();
        check();
        return processEvent(source, event, turnId);
      } finally { busy = false; }
    },
    async settled() {
      check();
      if (busy) halt('delivery');
      busy = true;
      let fresh: SessionEvidence;
      try { fresh = await refresh(); }
      finally { busy = false; }
      check();
      if (missing) { closed = true; return; }
      if (!turn?.confirmed || inFlight(state)) halt('delivery');
      if (state.rule === 3 && turn.id !== current(state)) {
        turn.closed = true;
        if (finalSummary) state.summary = finalSummary;
        if (finalSummary || rotate) {
          closed = true;
          save();
          return;
        }
        turn = undefined;
        visible = false;
        save();
        try { expected = envelope(state, fresh, current(state), state.rows.length, undefined, sessionId).message; }
        catch { return halt('input'); }
        if (Buffer.byteLength(expected) > messageLimit || !state.ackRule && budget(state, current(state)).bytes + Buffer.byteLength(expected) > inputLimit)
          halt('input');
        return expected;
      }
      if (state.summary || rotate) {
        closed = true;
        return;
      }
      const id = current(state);
      if (!visible) {
        turn.empty = true;
        const b = budget(state, id);
        b.calls++;
        b.stalled++;
      }
      checkBudget(id);
      visible = false;
      expected = copy.reviewNext;
      const charged = charge(id, expected);
      if (state.ackRule) turn.followupBytes = charged;
      turn.followup = id;
      if (state.rule === 3) turn.closed = true;
      turn = undefined;
      save();
      return expected;
    },
  };
  function discardMissing() {
    // The terminal signal identifies the only unconfirmed lookup. Isolation
    // is separately attested by the owner after the old handle is disposed.
    if (!missing || !isolated || busy || !turn?.confirmed || turn.closed || state.stop || state.summary
      || missing.delivered || missing.voided || missing.id !== current(state) || missing.turnId !== turn.turnId) return false;
    missing.voided = true;
    turn.isolated = true;
    discardItem(state.delivered, missing.id);
    if (++budget(state, missing.id).stalled >= 4 && !state.feedbackRule) stopReview(state, 'budget');
    return true;
  }
  return { prompt: expected, started, verifierReview, discardMissing, rotate: () => rotate && closed };
}
