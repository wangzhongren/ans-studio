import { randomUUID } from 'node:crypto';
import { createDiagnosticLogger } from '../../src/common/shared/diagnostics.ts';
import { RUNTIME_KINDS } from '../../src/common/shared/runtime-shared.ts';
import type { DirectDelivery, DirectModelFailure } from '../../src/model/direct-delivery.ts';
import { isRuntimeModelFailure, type RuntimeModelFailure, type RuntimeModelRecovery } from '../../src/model/runtime.ts';
import { recoveryText } from './direct-delivery-recovery.ts';

const roles = { planning: 'chief', assignment: 'convener', worker: 'worker', verification: 'verifier', delegation: 'chief' } as const;
const nextSteps = ['waiting', 'recovered', 'decision', 'manual', 'storage', 'inspect'];

function nextStep(reason: DirectModelFailure['stopReason']): DirectModelFailure['next'] {
  if (reason === 'retrying') return 'waiting';
  if (reason === 'recovered') return 'recovered';
  if (reason === 'storage') return 'storage';
  return 'inspect';
}

// Validate again at the ledger boundary. Never spread an untrusted record into
// the renderer, MCP or the diagnostic logger.
export function checkedFailure(row: DirectModelFailure | undefined): DirectModelFailure | undefined {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return;
  const { runtime, role, stage, callId, next, ...fact } = row;
  if (!RUNTIME_KINDS.includes(runtime) || typeof stage !== 'string' || !Object.hasOwn(roles, stage) || roles[stage] !== role && !(stage === 'verification' && role === 'convener')
    || typeof callId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(callId)
    || !nextSteps.includes(next) || !isRuntimeModelFailure(fact)) return;
  return { runtime, role, stage, callId, next, ...fact };
}

export function failureExplanation(fact: DirectModelFailure) {
  const copy = recoveryText();
  return [copy.failureCause[fact.category], fact.status && 'HTTP ' + fact.status, copy.failureNext[fact.next]].filter(Boolean).join(' · ');
}

export function auditFailure(value: DirectDelivery, fact: DirectModelFailure) {
  createDiagnosticLogger({ component: 'desktop.direct-delivery', projectRoot: value.projectRoot }).record('delivery.model.failure', {
    requestId: fact.callId, sourceRoleId: fact.role, mode: fact.runtime, phase: fact.stage, errorType: fact.category,
    errorCode: fact.status, attempt: fact.attempts, replayPlan: fact.replaySafe, reasonCode: fact.stopReason,
    outcome: fact.next, errorMessage: String(fact.at) + ' ' + failureExplanation(fact),
  });
}

export function modelRecovery(value: DirectDelivery, target: string, stage: DirectModelFailure['stage'],
  control: Omit<RuntimeModelRecovery, 'onFailure' | 'onObservation'>,
  save: (update: (current: DirectDelivery) => void, interrupting: boolean) => void,
  blocked: (failure: DirectModelFailure) => void): RuntimeModelRecovery {
  const callId = randomUUID();
  let observed: RuntimeModelFailure | undefined;
  let interrupted = false;
  const persist = (raw: RuntimeModelFailure, interrupting = false) => {
    if (!isRuntimeModelFailure(raw) || !RUNTIME_KINDS.includes(value.runtime)) throw new Error(recoveryText().blocked);
    const role = stage === 'verification' && value.flowVersion === 'two-roles'
      && value.jobs.some(job => job.id === target && job.executionRule === 1) ? 'convener' : roles[stage];
    const fact: DirectModelFailure = { ...raw, callId, stage, runtime: value.runtime, role, next: nextStep(raw.stopReason) };
    let saved = false;
    try {
      save(current => {
        const entries = current.modelFailures ?? [];
        if (!Array.isArray(entries) || entries.some(row => !row || typeof row.target !== 'string' || !checkedFailure(row.fact)))
          throw new Error(recoveryText().blocked);
        // Cancellation can precede the runtime's final callback. Amend only
        // this pre-existing checkpoint, never a newer branch or another call.
        if (interrupting || observed) {
          const prior = entries.find(row => row.target === target)?.fact;
          if (prior?.callId !== callId || prior.at !== observed?.at || prior.attempts !== observed.attempts) return;
        }
        current.modelFailures = [...entries.filter(row => row.target !== target), { target, fact }];
        saved = true;
      }, interrupting);
      if (saved) auditFailure(value, fact);
      return saved;
    } catch {
      const storage: DirectModelFailure = { ...fact, next: 'storage', stopReason: 'storage' };
      blocked(storage);
      auditFailure(value, storage);
      throw new Error(recoveryText().modelStorage);
    }
  };
  const interrupt = () => {
    if (!observed) return;
    interrupted = true;
    const expired = control.signal?.reason?.name === 'TimeoutError' || Date.now() >= (control.deadlineAt ?? Infinity);
    try { persist({ ...observed, stopReason: expired ? 'deadline' : 'cancelled' }, true); }
    catch { return; } // persist has already recorded the storage failure. Never delay abort.
  };
  return {
    ...control,
    onObservation(raw) {
      if (interrupted || observed || control.signal?.aborted || Date.now() >= (control.deadlineAt ?? Infinity) || control.isCurrent() !== true) return;
      if (!isRuntimeModelFailure(raw) || raw.stopReason !== 'unsafe' || raw.replaySafe) throw new Error(recoveryText().blocked);
      if (!persist(raw)) return;
      observed = { ...raw };
      control.signal?.addEventListener('abort', interrupt, { once: true });
    },
    onFailure(raw) {
      if (interrupted || control.signal?.aborted || control.isCurrent() !== true) return;
      if (!isRuntimeModelFailure(raw)) throw new Error(recoveryText().blocked);
      control.signal?.removeEventListener('abort', interrupt);
      interrupted = raw.stopReason === 'cancelled' || raw.stopReason === 'deadline';
      let final = raw;
      if (observed && interrupted && !raw.replaySafe) final = { ...observed, stopReason: raw.stopReason };
      const saved = persist(final);
      observed = undefined;
      if (!saved && raw.stopReason === 'retrying') throw new Error(recoveryText().modelStorage);
    },
  };
}
