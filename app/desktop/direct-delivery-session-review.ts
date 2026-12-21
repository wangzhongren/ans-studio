import type { DirectDelivery, DirectJob, DirectReviewBudget, DirectReviewPackage, DirectReviewProgress,
  DirectReviewStop } from '../../src/model/direct-delivery.ts';
import { VERIFIER_REVIEW_REJECTION_MESSAGE, type VerifierReviewEvent, type VerifierSessionBinding,
  type VerifierSessionReply, type VerifierReviewToolArgs } from '../../src/model/runtime.ts';
import { receiptDigest, reviewProgressValid } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { fileDigest, stable } from './direct-delivery-file-store.ts';
import { DirectRoleRunError, VerifierHostError, type DirectRoleInput } from './direct-delivery-roles.ts';
import { evidenceDiagnostic, type SessionEvidence, type SessionPage } from './direct-delivery-session-evidence.ts';
import { mainLocale } from './i18n.ts';
import messages from './direct-delivery-session.json' with { type: 'json' };

type Request = Extract<VerifierReviewEvent, { requestId: string }>;
type Turn = { id: string; turnId: string; digest: string; confirmed: boolean; empty?: true; followup?: string };
type Call = {
  id: string; turnId: string; callId: string; digest: string;
  requestId?: string; result?: string; message?: string; ok?: boolean; delivered?: boolean;
  page?: SessionPage; content?: boolean; category: 'submit' | 'lookup' | 'other'; code?: string;
};
type Review = DirectReviewProgress & {
  locale: keyof typeof messages; delivered: SessionPage[]; turns: Turn[]; calls: Call[];
  conflict?: VerifierReviewToolArgs['verify_submit'];
};

const inputLimit = 96 * 1024;
const messageLimit = 48 * 1024;
const seal = (state: Review) => receiptDigest({ ...state, seal: undefined });
const same = (a: unknown, b: unknown) => receiptDigest(a) === receiptDigest(b);
const current = (state: Review) => state.pending[0]!;
const budget = (state: Review, id: string): DirectReviewBudget => state.budgets[id]!;
const exhausted = (b: DirectReviewBudget) => b.calls >= 12 || b.stalled >= 4 || b.bytes >= inputLimit;
const inFlight = (state: Review) => state.packages.some(pack => !pack.delivered)
  || state.turns.some(turn => !turn.confirmed) || state.calls.some(call => call.page && !call.delivered);
const requestDigest = (event: Request) => receiptDigest(stable([event.binding, event.tool, event.args]));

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

export function stopReview(state: Review, reason: DirectReviewStop, safe = false) {
  if (state.stop) return;
  const id = current(state);
  state.stop = reason;
  if (reason === 'runtime' && safe && state.attempt === 1 && id && !inFlight(state)
    && Date.now() < state.deadline && !exhausted(budget(state, id))) state.safeToRetry = true;
}

export function reviewFailure(state: Review, error: unknown) {
  const facts = error instanceof DirectRoleRunError ? error.facts : undefined;
  if (Date.now() >= state.deadline || facts?.outcome === 'timed_out' || facts?.timeoutKind)
    return stopReview(state, 'timeout');
  if (facts?.outcome === 'aborted') return stopReview(state, 'canceled');
  if (inFlight(state)) return stopReview(state, 'delivery');
  if (error instanceof VerifierHostError) return stopReview(state, 'stale');
  stopReview(state, 'runtime', facts?.replaySafe === true && facts.outcome === 'failed'
    && (facts.errorCode === 'MODEL_REQUEST_FAILED' || facts.errorCode === 'MODEL_REQUEST_RETRY_EXHAUSTED'));
}

function envelope(state: Review, evidence: SessionEvidence, id: string, saved: number, accepted?: string) {
  const { packet, pages } = evidence.packageFor(id, state.binding, saved);
  const message = accepted === undefined
    ? [...messages[state.locale].review, JSON.stringify({ packet })].join('\n')
    : JSON.stringify({ accepted, packet });
  return { message, pages };
}

// The sealed journal contains locators and digests, never a copy of a packet.
// Rebuild successful evidence replies and the grant log in contract order.
function replay(state: Review, evidence: SessionEvidence, previous?: Review) {
  const reused = new Set(state.reused);
  const carried = previous ? previous.delivered.filter(page => !page.request.items.includes(current(previous)))
    : state.delivered.filter(page => page.carried);
  const pages = [...carried];
  const ids = evidence.items.map(item => item.id).filter(id => !reused.has(id)
    && !previous?.rows.some(row => row.id === id));
  const calls = new Map(state.calls.map(call => [call.callId, call]));
  const turns = new Map(state.turns.map(turn => [turn.turnId, turn]));
  requireValid(calls.size === state.calls.length && turns.size === state.turns.length);
  const packs = state.packages.filter(pack => pack.attempt === state.attempt);
  const usage = Object.fromEntries(evidence.items.map(({ id }) =>
    [id, { bytes: 0, calls: 0, lookups: 0, ...previous?.budgets[id] }]));
  for (const turn of state.turns) {
    if (turn.empty) usage[turn.id]!.calls++;
    if (turn.followup) usage[turn.followup]!.bytes += Buffer.byteLength(messages[state.locale].reviewNext);
  }
  for (const call of state.calls) {
    const b = usage[call.id]!;
    b.calls++;
    if (call.category === 'lookup') b.lookups = Math.min(4, b.lookups + 1);
    if (call.code) b.bytes += Buffer.byteLength(VERIFIER_REVIEW_REJECTION_MESSAGE);
    if (call.message) {
      requireValid(fileDigest(call.message) === call.result);
      b.bytes += Buffer.byteLength(call.message);
    }
    requireValid(turns.has(call.turnId));
    if (call.ok && call.category === 'submit') {
      const row = state.submissions.find(row => row.id === call.id);
      requireValid(row);
      const { basisDigest, ...args } = row;
      requireValid(receiptDigest(stable([state.binding, 'verify_submit', args])) === call.digest);
    }
  }
  for (const [index, pack] of packs.entries()) {
    const id = ids[index]!;
    const saved = (previous?.rows.length ?? reused.size) + index;
    const link = pack.callId ? calls.get(pack.callId) : undefined;
    const turn = pack.turnId && turns.get(pack.turnId);
    const rebuilt = envelope(state, evidence, id, saved, link?.id);
    usage[id]!.bytes += pack.bytes;
    requireValid(pack.id === id && pack.digest === fileDigest(rebuilt.message)
      && pack.bytes === Buffer.byteLength(rebuilt.message) && turn
      && (pack.requestId ? link?.requestId === pack.requestId && link.turnId === pack.turnId
        && link.id === ids[index - 1] && link.result === pack.digest && link.ok && !!link.delivered === pack.delivered
        : turn.digest === pack.digest && turn.id === id && turn.confirmed === pack.delivered));
    if (!pack.delivered) continue;
    pages.push(...rebuilt.pages);
    for (const call of state.calls) {
      if (call.id !== id || !call.page) continue;
      const { op, ...args } = call.page.request;
      const event = { phase: 'request', binding: state.binding, callId: call.callId, requestId: call.requestId,
        tool: 'verify_' + op, args: { ...args, ...(call.page.channel && { channel: call.page.channel }) } } as Request;
      const result = evidence.prepare(event, pages);
      usage[id]!.bytes += Buffer.byteLength(result.message);
      requireValid(call.ok && call.digest === requestDigest(event) && call.result === fileDigest(result.message)
        && call.content === !!JSON.parse(result.message).text?.trim()
        && same(call.page, result.page));
      if (call.delivered) pages.push(result.page);
    }
  }
  for (const [id, b] of Object.entries(usage)) {
    const recorded = budget(state, id);
    requireValid(recorded && recorded.calls === b.calls && recorded.lookups === b.lookups
      && (recorded.bytes === b.bytes || state.stop === 'input'));
  }
  requireValid(same(pages, state.delivered) && state.rows.every(row => reused.has(row.id)
    || previous?.rows.some(prior => prior.id === row.id)
    || state.calls.some(call => call.id === row.id && call.ok && call.category === 'submit')));
  evidence.replay(pages);
  if (state.blocked) {
    requireValid(state.conflict?.status === 'blocked' && state.conflict.id === state.blocked.id
      && state.conflict.detail === state.blocked.detail);
    evidence.blocked(state.conflict, pages);
  }
  if (!state.submissions.length) return;
  const report = evidence.report(state.submissions, pages, state.binding.candidateId, !!state.pending.length);
  requireValid(same(report.rows, state.rows) && same(report.session!.submissions, state.submissions)
    && (state.pending.length || report.summary === state.summary));
  return report;
}

export function verifyReview(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string) {
  const state = reviewOf(job);
  requireValid(state && state.fingerprint === fingerprint && reviewProgressValid(value, job));
  const previous = job.verifierReviewRetry?.previous as Review | undefined;
  if (state.attempt === 2 && previous) replay(previous, evidence);
  return replay(state, evidence, state.attempt === 2 ? previous : undefined);
}

export function beginReview(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence, fingerprint: string, sameArtifacts: boolean): Review {
  requireValid(value.verificationVersion === 3 && job.verificationVersion === 3
    && job.reviewDeadline && job.baseId === value.integrated!.snapshot.id && job.response === undefined);
  const binding: VerifierSessionBinding = { version: 3, projectId: value.identity, taskId: value.id,
    revisionId: value.revisionId ?? null, candidateId: job.baseId, jobId: job.id, attempt: job.attempt };
  const prior = reviewOf(job);
  if (prior) {
    verifyReview(value, job, evidence, fingerprint);
    const state = structuredClone(prior);
    if (state.attempt === job.attempt) {
      // A restarted process cannot prove delivery to the vanished session.
      if (job.sent || inFlight(state) || state.packages.some(p => p.id === current(state) && p.attempt === state.attempt))
        stopReview(state, 'delivery');
      return state;
    }
    requireValid(job.attempt === 2 && prior.attempt === 1 && job.verifierReviewRetry?.previous.seal === state.seal);
    state.delivered = state.delivered.filter(page => !page.request.items.includes(current(state)));
    delete state.safeToRetry;
    delete state.stop;
    return { ...state, attempt: 2, binding, deadline: job.reviewDeadline, calls: [], turns: [], seal: '' };
  }
  requireValid(job.attempt === 1 && !job.verifierReviewRetry && !('exploration' in job && job.exploration));
  const source = value.jobs.findLast(row => row.kind === 'verification' && row.status === 'done'
    && row.contractDigest === job.contractDigest && row.revisionId === job.revisionId);
  const previous = source && reviewOf(source);
  const reuse = sameArtifacts && previous?.summary && previous.seal === seal(previous)
    ? evidence.reuse(previous.delivered) : { rows: [], delivered: [] };
  const pending = evidence.items.filter(item => !reuse.rows.some(row => row.id === item.id)).map(item => item.id);
  const report = reuse.rows.length ? evidence.report(reuse.rows, reuse.delivered, binding.candidateId, !!pending.length) : undefined;
  const budgets = Object.fromEntries(evidence.items.map(({ id }) => [id, { bytes: 0, calls: 0, stalled: 0, lookups: 0 }]));
  const state: Review = { version: 3, binding, fingerprint, deadline: job.reviewDeadline, attempt: 1,
    rows: report?.rows ?? [], submissions: report?.session?.submissions ?? [], reused: reuse.rows.map(row => row.id),
    delivered: reuse.delivered, pending, budgets, packages: [], turns: [], calls: [], seal: '', locale: mainLocale() };
  if (!pending.length) state.summary = report!.summary;
  if (job.sent) stopReview(state, 'delivery');
  return state;
}

// One instance per blank model session. A session can span many prompt turns
// and many criteria. Only an accepted boundary can request a rotation.
export function reviewSession(state: Review, evidence: SessionEvidence, refresh: () => Promise<SessionEvidence>, save: () => void) {
  const copy = messages[state.locale];
  let bytes = 0;
  let rotate = false;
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
    if (closed || state.stop) throw new VerifierHostError(copy.unfinished);
    if (Date.now() >= state.deadline) halt('timeout');
  }
  function charge(id: string, message: string) {
    const size = Buffer.byteLength(message);
    const b = budget(state, id);
    if (size > messageLimit || size + b.bytes > inputLimit) halt('input');
    b.bytes += size;
    bytes += size;
    return size;
  }
  function register(id: string, message: string, turnId: string, call?: Call) {
    const pack: DirectReviewPackage = { id, attempt: state.attempt, delivered: false,
      bytes: charge(id, message), digest: fileDigest(message), turnId,
      ...(call && { callId: call.callId, requestId: call.requestId }) };
    state.packages.push(pack);
  }
  function started(turnId: string) {
    check();
    if (turn || !turnId.trim() || state.turns.some(t => t.turnId === turnId)) halt('delivery');
    const id = current(state);
    if (!state.packages.some(p => p.id === id && p.attempt === state.attempt)) register(id, expected, turnId);
    turn = { id, turnId, digest: fileDigest(expected), confirmed: false };
    state.turns.push(turn);
  }
  function activate(source: SessionEvidence, pack: DirectReviewPackage) {
    const call = pack.callId ? state.calls.find(row => row.callId === pack.callId) : undefined;
    const rebuilt = envelope(state, source, pack.id, state.rows.length, call?.id);
    if (pack.id !== current(state) || pack.delivered || pack.digest !== fileDigest(rebuilt.message)) halt('delivery');
    source.replay([...state.delivered, ...rebuilt.pages]);
    state.delivered.push(...rebuilt.pages);
    pack.delivered = true;
  }
  function checkBudget(id: string) {
    if (current(state) === id && exhausted(budget(state, id))) halt('budget');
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
    const report = source.report([...state.submissions, row], state.delivered, state.binding.candidateId, state.pending.length > 1);
    state.submissions = report.session!.submissions;
    state.rows = report.rows;
    state.pending.shift();
    budget(state, call.id).stalled = 0;
    call.ok = true;
    const accepted = call.id;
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
  function request(source: SessionEvidence, call: Call, event: Request) {
    try {
      if (event.tool === 'verify_submit') {
        if (event.args.id !== call.id) return reject(call, copy.invalid);
        return submit(source, call, event.args);
      }
      if (event.args.items.length !== 1 || event.args.items[0] !== call.id) return reject(call, copy.invalid);
      const { page, message } = source.prepare(event, state.delivered);
      charge(call.id, message);
      call.page = page;
      call.content = !!JSON.parse(message).text?.trim();
      call.ok = true;
      return message;
    } catch (error) {
      if (error instanceof VerifierHostError || state.stop) throw error;
      const diagnostic = evidenceDiagnostic(error);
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
      const novel = (page.request.op === 'read' || page.request.op === 'receipt') && call.content
        && !state.delivered.some(p => p.digest === page.digest && p.request.items.includes(call.id));
      source.replay([...state.delivered, page]);
      state.delivered.push(page);
      const b = budget(state, call.id);
      b.stalled = novel ? 0 : b.stalled + 1;
    }
    call.delivered = true;
    save();
    checkBudget(call.id);
  }
  function repeat(source: SessionEvidence, call: Call, event: Request) {
    const pack = state.packages.find(p => p.attempt === state.attempt && p.requestId === call.requestId);
    const terminal = call.ok && call.category === 'submit' && !pack;
    if (terminal ? !rotate && !state.summary : (pack?.id ?? call.id) !== current(state)) halt('delivery');
    const message = call.message ?? (pack ? envelope(state, source, pack.id, state.rows.length, call.id).message
      : source.prepare(event, state.delivered).message);
    if (fileDigest(message) !== call.result) halt('delivery');
    return { requestId: event.requestId, message, ok: !!call.ok };
  }
  function processEvent(source: SessionEvidence, event: VerifierReviewEvent, turnId: string): VerifierSessionReply | undefined {
    if (stable(event.binding) !== stable(state.binding)) halt('delivery');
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
    const prior = state.calls.find(row => row.callId === event.callId);
    const local = event.phase === 'rejected';
    const digest = local ? receiptDigest([event.category, event.code]) : requestDigest(event);
    if (prior) {
      if (prior.digest !== digest || prior.turnId !== turnId) halt('delivery');
      if (local) return;
      if (prior.requestId !== event.requestId) {
        // The runtime assigns a fresh transport ID when replaying the same
        // native call. It cannot acknowledge an earlier in-flight result.
        if (!event.requestId.trim() || prior.ok && !prior.delivered
          || state.calls.some(row => row.requestId === event.requestId)
          || replayIds.has(event.requestId) && replayIds.get(event.requestId) !== prior.callId) halt('delivery');
        if (event.phase === 'delivered' && !replayIds.has(event.requestId)) halt('delivery');
        replayIds.set(event.requestId, prior.callId);
      }
      if (event.phase === 'delivered') {
        delivered(source, prior);
        return;
      }
      return repeat(source, prior, event);
    }
    if (!local && (event.phase !== 'request' || !event.requestId?.trim()
      || replayIds.has(event.requestId) || state.calls.some(row => row.requestId === event.requestId))) halt('delivery');
    const id = current(state);
    if (!id || rotate) halt('delivery');
    if (!local && (!turn.confirmed || inFlight(state))) halt('delivery');
    checkBudget(id);
    const b = budget(state, id);
    const category = local ? event.category : event.tool === 'verify_submit' ? 'submit' : 'lookup';
    const call: Call = { id, turnId, callId: event.callId, digest, category };
    state.calls.push(call);
    b.calls++;
    const over = category === 'lookup' && b.lookups >= 4;
    if (category === 'lookup' && !over) b.lookups++;
    if (local) {
      call.code = event.code;
      b.stalled++;
      charge(id, VERIFIER_REVIEW_REJECTION_MESSAGE);
      save();
      if (!turn.confirmed) halt('delivery');
      checkBudget(id);
      return;
    }
    call.requestId = event.requestId;
    const message = over ? reject(call, copy.reviewLimit) : request(source, call, event);
    call.result = fileDigest(message);
    save();
    if (!call.page) checkBudget(id);
    return { requestId: event.requestId, ok: !!call.ok, message };
  }

  check();
  requireValid(first && !inFlight(state) && !state.packages.some(p => p.attempt === state.attempt && p.id === first));
  checkBudget(first);
  try { expected = envelope(state, evidence, first, state.rows.length).message; }
  catch { return halt('input'); }
  if (Buffer.byteLength(expected) > messageLimit || budget(state, first).bytes + Buffer.byteLength(expected) > inputLimit)
    halt('input');
  const verifierReview: NonNullable<DirectRoleInput['verifierReview']> = {
    binding: structuredClone(state.binding),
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
      try { await refresh(); }
      finally { busy = false; }
      check();
      if (!turn?.confirmed || inFlight(state)) halt('delivery');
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
      charge(id, expected);
      turn.followup = id;
      turn = undefined;
      save();
      return expected;
    },
  };
  return { prompt: expected, started, verifierReview, rotate: () => rotate && closed };
}
