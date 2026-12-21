import type { DirectDelivery, DirectVerification } from '../../src/model/direct-delivery.ts';
import type { VerifierSessionEvent } from '../../src/model/runtime.ts';
import { displayContract, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { stable } from './direct-delivery-file-store.ts';
import { exploreText } from './direct-delivery-explore-host.ts';
import { VerifierHostError, type DirectRoleInput } from './direct-delivery-roles.ts';
import { evidenceDiagnostic, type SessionEvidence } from './direct-delivery-session-evidence.ts';
import type { Progress } from './direct-delivery-session-recovery.ts';
import { mainLocale } from './i18n.ts';
import messages from './direct-delivery-session.json' with { type: 'json' };

type Call = Progress['calls'][number];
const limit = 48 * 1024;
export const sessionText = () => messages[mainLocale()];
const copy = sessionText;
const json = (value: unknown) => {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > limit) throw new VerifierHostError(exploreText().oversize);
  return text;
};

function status(state: Progress) {
  const saved = state.rows.map(({ id, status }) => ({ id, status }));
  return { saved, pending: state.pending, next: state.pending.length ? copy().pending : copy().finish };
}

export function firstPrompt(value: DirectDelivery, evidence: SessionEvidence, state: Progress, joint: unknown) {
  const criteria = displayContract(value.contract!.value).acceptance.filter(rule => state.pending.includes(rule.id))
    .map(rule => {
      const { behavior: behavioral, ...item } = evidence.items.find(item => item.id === rule.id)!;
      return { ...rule, ...item, behavioral, paths: rule.paths ?? evidence.proofs.find(row => row.criterionId === rule.id)?.paths };
    });
  const packet = { candidate: state.binding.candidateId, ...status(state), criteria, index: 'index', joint,
    feedback: state.feedback, findings: state.rows.map(row => ({ id: row.id, detail: row.detail.slice(0, 160) })) };
  const prompt = [...copy().guide, json(packet)].join('\n');
  if (Buffer.byteLength(prompt) > limit) throw new VerifierHostError(exploreText().oversize);
  return prompt;
}

export function deadlineError() {
  return new VerifierHostError([exploreText().expired, copy().deadline].join('\n'));
}

export function checkVerifierBudget(state: Progress) {
  if (state.deadline <= Date.now()) throw deadlineError();
  if (state.summary) return;
  const reasons = [];
  if (state.stalled > 3) reasons.push(copy().stalled.replace('{count}', String(state.stalled)));
  if (!reasons.length) return;
  if (state.feedback) reasons.push(copy().last, state.feedback);
  throw new VerifierHostError(reasons.join('\n'));
}

export function incompleteError(state: Progress) {
  checkVerifierBudget(state);
  return new VerifierHostError([copy().unfinished, status(state).next].join('\n'));
}

function progress(state: Progress) {
  state.corrections = state.stalled = 0;
  delete state.feedback;
}

function noProgress(state: Progress, reason: string) {
  state.stalled++;
  state.feedback = reason;
}

// An interrupted turn has no live adapter left to confirm delivery. The
// closed state is saved with the counter so restart cannot count it twice.
export function closeUnconfirmed(state: Progress) {
  for (const entry of state.exchanges ?? []) {
    if (entry.phase !== 'pending') continue;
    entry.phase = 'closed';
    if (!state.summary && state.stalled <= 3) noProgress(state, copy().unconfirmed);
  }
}

function adopt(state: Progress, report: DirectVerification) {
  state.rows = report.rows;
  state.submissions = report.session!.submissions;
  state.pending = state.pending.filter(id => !state.rows.some(row => row.id === id));
  progress(state);
}

// Only metadata and bounded non-evidence replies persist. Regenerate page bytes
// from the frozen port on every replay and match the original response digest.
function request(state: Progress, evidence: SessionEvidence, event: VerifierSessionEvent) {
  const { callId, tool } = event;
  const digest = receiptDigest(stable([event.binding, tool, event.args]));
  const prior = state.calls.find(call => call.callId === callId);
  if (prior) {
    if (prior.digest !== digest) {
      state.corrections++;
      state.stalled++;
      state.feedback = copy().invalid;
      return { message: json({ ...status(state), reason: state.feedback }), ok: false };
    }
    const message = prior.message ?? evidence.prepare(event, state.delivered).message;
    if (receiptDigest(message) !== prior.result) throw new VerifierHostError(exploreText().stale);
    if (!prior.page) noProgress(state, copy().repeat);
    return { message, ok: prior.ok, call: prior };
  }
  const call: Call = { callId, digest, tool, ok: true, result: '' };
  let message: string;
  try {
    if (state.summary) throw new Error(exploreText().duplicate);
    if (event.tool === 'verify_progress') {
      message = json({ ...status(state), feedback: state.feedback });
      noProgress(state, copy().progress);
    } else if (event.tool === 'verify_submit') {
      if (!state.pending.includes(event.args.id)) throw new Error(exploreText().duplicate);
      const submission = evidence.submit(event.args, state.delivered);
      const report = evidence.report([...state.submissions, submission], state.delivered, state.binding.candidateId, true);
      adopt(state, report);
      message = json({ ...status(state), accepted: submission.id });
    } else if (event.tool === 'verify_finish') {
      if (state.pending.length || !event.args.summary.trim()) throw new Error(status(state).next);
      const report = evidence.report(state.submissions, state.delivered, event.args.summary);
      adopt(state, report);
      state.summary = report.summary;
      closeUnconfirmed(state);
      message = json({ saved: status(state).saved, pending: [], complete: true });
    } else {
      const prepared = evidence.prepare(event, state.delivered);
      call.page = prepared.page;
      message = prepared.message;
    }
  } catch (error) {
    if (error instanceof VerifierHostError) throw error;
    state.stalled++;
    state.corrections++;
    call.ok = false;
    const diagnostic = evidenceDiagnostic(error);
    if (diagnostic) {
      // Only the evidence port can supply authorized bounds. Never echo the
      // request, an arbitrary exception or a document in a read rejection.
      state.feedback = [diagnostic.reason, diagnostic.action].join('\n');
      const reply = { ...status(state), ...diagnostic };
      message = json(reply);
      if (diagnostic.field === 'id' && (tool === 'verify_read' || tool === 'verify_search' || tool === 'verify_receipt')) {
        // Only this reply may carry index data. Preserve complete IDs and
        // measure the entire serialized envelope, including saved and pending.
        const suggestions = evidence.suggestions(tool, state.delivered);
        while (suggestions.length) {
          const candidate = JSON.stringify({ ...reply, hint: copy().indexHint, suggestions });
          if (Buffer.byteLength(candidate) <= limit) {
            message = candidate;
            break;
          }
          suggestions.pop();
        }
      }
    } else {
      const report = tool === 'verify_submit' || tool === 'verify_finish';
      state.feedback = report && error instanceof Error ? error.message.slice(0, 400) : copy().readFailed;
      message = json({ ...status(state), field: tool, reason: state.feedback, action: copy().rejected });
    }
  }
  if (Buffer.byteLength(message) > limit) throw new VerifierHostError(exploreText().oversize);
  if (!call.page) call.message = message;
  call.result = receiptDigest(message);
  state.calls.push(call);
  return { call, message, ok: call.ok };
}

export function verifierExchange(state: Progress, refresh: () => Promise<SessionEvidence>, save: () => void): NonNullable<DirectRoleInput['verifier']> {
  let requests = 0;
  return {
    binding: structuredClone(state.binding),
    async exchange(event) {
      if (!event.requestId || !event.callId || receiptDigest(state.binding) !== receiptDigest(event.binding))
        throw new VerifierHostError(copy().invalid);
      const evidence = await refresh();
      const { requestId, callId } = event;
      const id = receiptDigest(requestId);
      const digest = receiptDigest(stable([event.binding, event.tool, event.args]));
      const exchanges = state.exchanges ??= [];
      const entry = exchanges.find(row => row.id === id);
      if (entry && (entry.callId !== callId || entry.digest !== digest)) throw new VerifierHostError(copy().invalid);
      const saved = state.calls.find(row => row.callId === callId);
      if (event.phase === 'request') {
        checkVerifierBudget(state);
        requests++;
        if (entry) {
          if (entry.conflict) return { requestId, ok: false, message: entry.conflict };
          if (!saved || saved.digest !== digest) throw new VerifierHostError(copy().invalid);
          const message = saved.message ?? evidence.prepare(event, state.delivered).message;
          if (receiptDigest(message) !== saved.result) throw new VerifierHostError(exploreText().stale);
          return { requestId, message, ok: saved.ok };
        }
        const { call, message, ok } = request(state, evidence, event);
        // This is the evidence port's own serialized page. Never parse model
        // text or infer progress from an ID, range or a nonempty envelope.
        const page = call?.page && JSON.parse(message);
        exchanges.push({ id, digest, callId, phase: call?.page ? 'pending' : 'closed',
          ...(page ? { content: !!(page.entries?.length || page.hits?.length || page.text?.length) } : {}),
          ...(!call ? { conflict: message } : {}) });
        save();
        return { requestId, message, ok };
      }
      if (event.phase !== 'delivered' || !entry || !saved?.ok || saved.digest !== digest)
        throw new VerifierHostError(copy().invalid);
      if (entry.phase === 'confirmed' || entry.phase === 'closed' && saved.page) return;
      if (saved.page) {
        checkVerifierBudget(state);
        const page = saved.page;
        const repeated = state.delivered.some(row => !row.carried && row.digest === page.digest);
        if (!saved.delivered) {
          evidence.replay([...state.delivered, page]);
          state.delivered.push(page);
        }
        if (!entry.content) noProgress(state, copy().empty);
        else if (repeated) noProgress(state, copy().repeat);
        else progress(state);
      }
      entry.phase = 'confirmed';
      saved.delivered = true;
      save();
    },
    async settled() {
      await refresh();
      if (state.summary) return;
      checkVerifierBudget(state);
      // A turn consisting only of provider-level rejections is one idle turn.
      if (!requests) {
        state.corrections++;
        noProgress(state, copy().required);
      }
      closeUnconfirmed(state);
      requests = 0;
      save();
      checkVerifierBudget(state);
      return json({ ...status(state), feedback: state.feedback });
    },
  };
}
