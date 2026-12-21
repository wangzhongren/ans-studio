import type { DirectDelivery, DirectJob, DirectVerification } from '../../src/model/direct-delivery.ts';
import { displayContract, verificationReport } from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { exploreEvidence, ExploreQuote, ExploreRequest, ExploreSeen } from './direct-delivery-explore-evidence.ts';
import { jointText } from './direct-delivery-joint-flow.ts';
import { mainLocale } from './i18n.ts';
import messages from './direct-delivery-explore-host.json' with { type: 'json' };

type Evidence = Awaited<ReturnType<typeof exploreEvidence>>;
type Row = DirectVerification['rows'][number];
type Trace = { attempt: number; round: number; bytes: number; start: number; elapsed?: number;
  from: number; count: number; responseBytes?: number; responseDigest?: string; accepted?: string[] };
type Citation = { id: string; line: number; offset: number; length: number };
type QuoteMap = Record<string, Citation[]>;
export type Exploration = {
  version: 1; fingerprint: string; attempt: number; deadline: number; corrections: number; stalled: number;
  issued: string[]; seen: ExploreSeen[]; trace: Trace[]; requests: ExploreRequest[]; rows: Row[];
  quotes: QuoteMap; notes: Record<string, string>; feedback: string[]; received?: string; summary?: string;
};
type PrivateJob = DirectJob & { exploration?: Exploration };
const budget = 48 * 1024;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
export const exploreText = () => messages[mainLocale()];
export const exploration = (job: DirectJob) => (job as PrivateJob).exploration;

export function saveExploration(job: DirectJob, state: Exploration, basis: string) {
  (job as PrivateJob).exploration = state;
  // Older desktop builds may consume either of these fields without checking a private version.
  job.verificationDraft = { basis, rows: [] };
  job.corrections = state.corrections;
  delete job.response;
  delete job.sent;
  delete job.turnId;
}

export function resumeExploration(job: DirectJob, fingerprint: string, deadline: number): Exploration {
  const prior = exploration(job);
  if (!prior) return { version: 1, attempt: job.attempt, deadline, fingerprint, corrections: job.corrections ?? 0,
    stalled: 0, trace: [], seen: [], issued: [], rows: [], requests: [], quotes: {}, notes: {}, feedback: [] };
  if (prior.version !== 1 || prior.fingerprint !== fingerprint || !Number.isFinite(prior.deadline)
    || prior.attempt > job.attempt) throw new Error(exploreText().stale);
  const state = structuredClone(prior);
  // Only a newly authorized retry advances the attempt. Reclaiming a lease does not.
  if (state.attempt !== job.attempt) {
    state.attempt = job.attempt;
    state.deadline = deadline;
    state.stalled = 0;
    state.corrections = job.corrections ?? 0;
  }
  return state;
}


function restoreQuotes(state: Exploration, evidence: Evidence, ids: string[]): Record<string, ExploreQuote[]> {
  return Object.fromEntries(ids.map(id => [id, (state.quotes[id] ?? []).map(ref => evidence.extract(state.seen, ref))]));
}

function handoff(state: Exploration, value: DirectDelivery, evidence: Evidence, retained: Row[], joint: unknown) {
  const saved = [...retained, ...state.rows];
  const rules = displayContract(value.contract!.value).acceptance;
  const pending = rules.map(rule => rule.id).filter(id => !saved.some(row => row.id === id));
  const focus = [...new Set([...state.requests.flatMap(request => request?.items ?? []), ...pending])];
  const items = pending.length ? focus.filter(id => pending.includes(id)) : [];
  const quotes: Record<string, unknown> = {};
  const notes: Record<string, string> = {};
  const criteria: unknown[] = [];
  const findings = pending.length ? undefined : saved.map(row => ({ id: row.id, status: row.status,
    detail: row.detail.slice(0, 160), references: [...new Set(state.quotes[row.id]?.map(quote => quote.id) ?? [])] }));
  const packet = { candidate: value.integrated!.snapshot.id, round: state.trace.length + 1, pending, saved: saved.map(row => row.id),
    joint, criteria, quotes, notes, findings, feedback: state.feedback, action: pending.length ? undefined : exploreText().summary };
  for (const id of items) {
    const rule = rules.find(row => row.id === id)!;
    if (pending.length) criteria.push({ ...rule, ...evidence.items.find(item => item.id === id) });
    if (state.notes[id]) notes[id] = state.notes[id];
    if (state.quotes[id]) quotes[id] = state.quotes[id].map(ref => ({ ...ref, ...evidence.extract(state.seen, ref) }));
    if (bytes(packet) > budget / 2) {
      if (pending.length && criteria.length > 1) criteria.pop();
      delete notes[id];
      delete quotes[id];
      break;
    }
  }
  return packet;
}

// A request only counts as seen when it is part of the final serialized handoff.
export function nextHandoff(state: Exploration, value: DirectDelivery, evidence: Evidence, retained: Row[], joint?: unknown) {
  const prefix = exploreText().guide.join('\n') + (joint ? '\n' + jointText().verify : '') + '\n';
  const packet = handoff(state, value, evidence, retained, joint);
  const available = budget - Buffer.byteLength(prefix) - bytes(packet) - 32;
  if (available < 1024) throw new Error(exploreText().oversize);
  const batch = state.requests.length ? evidence.take(state.requests, state.issued, available)
    : packet.pending.length ? evidence.page(Math.min(available, 12 * 1024)) : { data: [], issued: [], seen: [] };
  const sources: unknown[] = [];
  const issued = new Set(state.issued);
  const paths = new Set(evidence.proofs.filter(row => packet.pending.includes(row.criterionId)).flatMap(row => row.paths ?? []));
  let space = Math.min(4096, available - bytes(batch.data));
  const relevant = (entry: Evidence['entries'][number]) => paths.has(entry.path ?? '')
    || !!entry.items?.some(id => packet.pending.includes(id));
  for (const priority of [true, false]) {
    for (const entry of evidence.entries) {
      if (space < 64) break;
      if (!entry.id || !issued.has(entry.id) || relevant(entry) !== priority) continue;
      const item = { id: entry.id, path: entry.path, kind: entry.kind, entry: entry.entry, items: entry.items };
      space -= bytes(item) + 1;
      if (space >= 0) sources.push(item);
    }
  }
  const withSources = prefix + JSON.stringify({ ...packet, sources, data: batch.data });
  const prompt = Buffer.byteLength(withSources) <= budget ? withSources : prefix + JSON.stringify({ ...packet, data: batch.data });
  const length = Buffer.byteLength(prompt);
  if (length > budget) throw new Error(exploreText().oversize);
  const trace = { round: packet.round, attempt: state.attempt, bytes: length, start: Date.now(), from: state.seen.length, count: 0 };
  state.trace.push(trace);
  return { prompt, confirm() {
    trace.count = batch.seen.length;
    state.issued = [...new Set([...state.issued, ...batch.issued])];
    state.seen.push(...batch.seen);
  } };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function retainClues(state: Exploration, reply: Record<string, unknown>, pending: string[], evidence: Evidence) {
  if (record(reply.notes)) for (const [id, text] of Object.entries(reply.notes)) {
    if (pending.includes(id) && typeof text === 'string') state.notes[id] = text.slice(0, 300);
  }
  const rejected = new Set<string>();
  if (record(reply.quotes)) for (const [id, quotes] of Object.entries(reply.quotes)) {
    if (!pending.includes(id) || !Array.isArray(quotes)) continue;
    const saved = state.quotes[id] ??= [];
    for (const quote of quotes) {
      try {
        if (!record(quote) || typeof quote.id !== 'string' || typeof quote.quote !== 'string') throw new Error();
        const entry = { id: quote.id, quote: quote.quote };
        const { id, line, offset } = evidence.locate(state.seen, entry);
        const length = entry.quote.length;
        if (!saved.some(prior => prior.id === id && prior.line === line && prior.offset === offset && prior.length === length)) {
          if (saved.length >= 32 || saved.reduce((sum, ref) => sum + ref.length, length) > 4096) throw new Error();
          saved.push({ id, line, offset, length });
        }
      } catch {
        rejected.add(id);
        state.feedback.push(id + ' ' + exploreText().quote);
      }
    }
  }
  return rejected;
}

function processReply(state: Exploration, reply: unknown, candidate: string, retained: Row[], evidence: Evidence, currentProofs: boolean) {
  const text = exploreText();
  if (!record(reply) || reply.candidate !== candidate
    || Object.keys(reply).some(key => !['candidate','requests','rows','summary','quotes','notes'].includes(key))) {
    state.feedback.push(text.invalid);
    return;
  }
  const pending = evidence.proofs.map(check => check.criterionId).filter(id => ![...retained, ...state.rows].some(row => row.id === id));
  const rejected = retainClues(state, reply, pending, evidence);
  const rows = Array.isArray(reply.rows) ? reply.rows : [];
  if (reply.rows !== undefined && !Array.isArray(reply.rows)) state.feedback.push(text.invalid);
  for (const row of rows) {
    const id = row?.id;
    if (!pending.includes(id) || rows.filter(other => other?.id === id).length !== 1) {
      state.feedback.push(text.duplicate);
      continue;
    }
    if (rejected.has(id)) continue;
    try {
      const check = evidence.proofs.find(proof => proof.criterionId === id)!;
      const batch = verificationReport(JSON.stringify({ candidate, rows: [row], summary: id }), candidate, [check]);
      evidence.validate(batch, state.seen, currentProofs, restoreQuotes(state, evidence, [id]));
      state.rows.push(batch.rows[0]!);
    } catch (error) {
      state.feedback.push(id + ' ' + (error instanceof Error ? error.message.slice(0, 400) : text.invalid));
    }
  }
  if (reply.requests !== undefined) {
    if (!Array.isArray(reply.requests) || reply.requests.length > 24 || bytes(reply.requests) > 16384
      || reply.requests.some(req => !record(req) || !Array.isArray(req.items) || !req.items.length && req.op !== 'list'
        || req.items.some(id => !evidence.items.some(item => item.id === id)))) state.feedback.push(text.invalid);
    else state.requests = reply.requests;
  }
  if (!state.feedback.length && !state.requests.length && retained.length + state.rows.length === evidence.proofs.length
    && typeof reply.summary === 'string' && reply.summary.trim() && reply.summary.length <= 6000) state.summary = reply.summary.trim();
  if (!state.summary && !rows.length && !state.requests.length) state.feedback.push(text.invalid);
}

export function consumeExploration(state: Exploration, candidate: string, retained: Row[], evidence: Evidence, currentProofs: boolean) {
  const trace = state.trace.at(-1)!;
  const text = state.received!;
  const prior = state.rows.length;
  state.feedback = [];
  state.requests = [];
  delete state.received;
  let reply: unknown;
  try { reply = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')); } catch { /* invalid reply below */ }
  processReply(state, reply, candidate, retained, evidence, currentProofs);
  state.feedback = [...new Set(state.feedback)].slice(0, 8);
  if (state.feedback.length) state.corrections++;
  trace.accepted = state.rows.slice(prior).map(row => row.id);
  const priorDigests = new Set(state.seen.slice(0, trace.from).map(entry => entry.digest));
  const progressed = !!trace.accepted.length || state.seen.slice(trace.from).some(entry => !priorDigests.has(entry.digest));
  state.stalled = progressed || state.summary ? 0 : state.stalled + 1;
}

export function checkExploration(state: Exploration, candidate: string, retained: Row[], evidence: Evidence, currentProofs: boolean) {
  if (state.version !== 1 || !state.fingerprint) throw new Error(exploreText().stale);
  const byId = new Set(state.rows.map(row => row.id));
  if (byId.size !== state.rows.length || retained.some(row => byId.has(row.id))) throw new Error(exploreText().stale);
  const checks = state.summary ? evidence.proofs : evidence.proofs.filter(check => byId.has(check.criterionId));
  const saved = state.summary ? [...retained, ...state.rows] : state.rows;
  const report = verificationReport(JSON.stringify({ candidate, rows: [], summary: state.summary ?? candidate }), candidate, checks, saved);
  if (report.rows.length !== saved.length) throw new Error(exploreText().stale);
  evidence.validate({ ...report, rows: report.rows.filter(row => byId.has(row.id)) }, state.seen, currentProofs,
    restoreQuotes(state, evidence, [...byId]));
  if (saved.some(row => row.status !== report.rows.find(checked => checked.id === row.id)?.status)) throw new Error(exploreText().stale);
  return report;
}
