import type { DirectCandidateEvidence, DirectDelivery, DirectExecutionEvidence, DirectJointDeclaration, DirectJointSource, DirectVerification } from '../../src/model/direct-delivery.ts';
import { DirectPlanError, deriveExecutionContract, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { jointDeclarations, jointProofSources } from './direct-delivery-joint-proof.ts';
import { replayCompiledJoint, type CompiledJointReview } from './direct-delivery-receipt-chain.ts';
import { assertRequiredArtifacts } from './direct-delivery-verification.ts';
import type { createJointSources } from './direct-delivery-joint-source.ts';
import { mainLocale } from './i18n.ts';
import copy from './direct-delivery-joint-flow.json' with { type: 'json' };

export const jointText = () => copy[mainLocale()];
export const hasJoint = (value: DirectDelivery) => value.contract?.value.objectives.some(text => text.startsWith('joint/')) ?? false;

export function requestedJoint(value: DirectDelivery) {
  const inputs = value.change ? [...(value.change.context ?? []), value.change.input] : value.inputs;
  return inputs.flatMap(input => input.text.split(/\r?\n/).map(line => line.trim()).filter(line => /^joint\/\S+\s+\{/.test(line)));
}

export function jointPlan(value: DirectDelivery, draft: NonNullable<DirectDelivery['draft']>, affected?: readonly string[]) {
  const previous = value.contract?.value ?? value.superseded?.at(-1)?.contract.value;
  const rules = jointDeclarations(draft.contract, previous);
  // Explicit customer lines constrain the proposal only. They never enable reads.
  for (const line of requestedJoint(value)) {
    const [required] = jointDeclarations({ ...draft.contract, objectives: [line] });
    if (!required || !rules.some(rule => receiptDigest(rule) === receiptDigest(required)))
      throw new DirectPlanError([{ field: 'objectives', message: jointText().plan }]);
  }
  if (!rules.length) return;
  if (value.selfTestProfile !== 'worker-test/v1' || deriveExecutionContract(draft.contract).contractSha256 !== draft.digest)
    throw new DirectPlanError([{ field: 'objectives', message: jointText().stale }]);
  if (affected && rules.some(rule => !affected.includes(rule.workItemId)))
    throw new DirectPlanError([{ field: 'affectedItemIds', message: jointText().plan }]);
}

export function approvedJoint(value: DirectDelivery) {
  const contract = value.contract;
  if (!contract) return [];
  const rules = jointDeclarations(contract.value, value.superseded?.at(-1)?.contract.value);
  if (rules.length && (value.selfTestProfile !== 'worker-test/v1'
    || deriveExecutionContract(contract.value).contractSha256 !== contract.digest
    || !contract.decisionId || !value.decisions.some(row => row.id === contract.decisionId && ['approve', 'approve-change'].includes(row.option))))
    throw new Error(jointText().stale);
  return rules;
}

export function sourceView(sources: readonly DirectJointSource[]) {
  return sources.map(({ projectId, taskId, revisionId, path, status, sha256, candidateId, sharedContract, contractDigest }) =>
    ({ projectId, taskId, revisionId, path, status, sha256, candidateId, sharedContract, contractDigest }));
}

export function jointReady(value: DirectDelivery, port: ReturnType<typeof createJointSources>) {
  const rules = approvedJoint(value);
  if (!rules.length) return true;
  try {
    assertRequiredArtifacts(value);
    const sources = jointProofSources(value);
    return sources.every(source => source.status === 'delivered') && port.current(value, rules, sources)
      && value.verificationEvidence?.contractDigest === value.contract?.digest
      && receiptDigest(value.verificationEvidence?.rows) === receiptDigest(value.verification?.rows)
      && !rules.some(rule => value.acceptedMissing?.ids.includes(rule.criterionId));
  } catch { return false; }
}

// The verifier judges semantics. Check its citations against the bytes supplied
// and one complete execution, so a bare "pass" or invented quotes cannot settle.
function citations(detail: string, rule: DirectJointDeclaration, files: readonly DirectCandidateEvidence[], outputs: string[]) {
  let rows;
  try { rows = JSON.parse(detail); } catch { return false; }
  if (!Array.isArray(rows) || rows.length !== rule.modules.length) return false;
  const source = (path: string) => files.find(file => file.path === path)?.text;
  const local = [source(rule.entry), ...rule.modules.filter(mod => !mod.projectId).map(mod => source(mod.path))];
  const quote = (text: unknown): text is string => typeof text === 'string' && text.trim().length >= 4;
  return outputs.some(output => rule.modules.every(mod => {
    const row = rows.find(item => item?.path === mod.path);
    return row && quote(row.implementation) && source(mod.path)?.includes(row.implementation)
      && quote(row.call) && quote(row.assertion) && row.call !== row.assertion
      && !/^(?:import\b|from\b|require\b|print\s*\(|console\.log\b)/.test(row.call.trim())
      && !/\b(?:mock|stub|fake|dummy)\w*\b/i.test(row.call)
      && !/\bassert(?:\.\w+)?[\s(]+(?:true|false|[0-9]+)\s*(?:$|[),;=])/i.test(row.assertion)
      && !/\b(\w+)\s*(?:===?|,)\s*\1\b/.test(row.assertion)
      && local.some(text => text?.includes(row.call)) && local.some(text => text?.includes(row.assertion))
      && quote(row.output) && row.output.includes(mod.path) && row.output.replace(mod.path, '').trim().length >= 3
      && output.includes(row.output) && !local.some(text => text?.includes(row.output));
  }));
}

export function checkJointReport(report: DirectVerification, rules: DirectJointDeclaration[], files: readonly DirectCandidateEvidence[],
  checks: readonly { criterionId: string; receiptRule?: 1;
    proofs: readonly { id: string; output?: { stdout: string }; execution?: DirectExecutionEvidence }[] }[],
  sources: readonly DirectJointSource[], currentProofs: boolean, compiled?: ReadonlyMap<string, CompiledJointReview>) {
  for (const rule of rules) {
    const row = report.rows.find(row => row.id === rule.criterionId);
    if (!row || row.status !== 'pass') continue;
    const check = checks.find(item => item.criterionId === row.id);
    const context = compiled?.get(row.id);
    // Never fall back to text matching after a compiled execution fails replay.
    const verified = currentProofs && check && (context
      ? replayCompiledJoint(rule, files, row.detail, check, context)
      : citations(row.detail, rule, files, check.proofs.flatMap(proof => proof.output?.stdout ?? [])));
    const reason = !currentProofs ? jointText().stale
      : !verified ? jointText().missing
      : sources.some(source => source.status !== 'delivered') ? jointText().preview : undefined;
    if (!reason) continue;
    row.status = 'missing';
    row.detail = reason + '\n' + row.detail;
    if (reason !== jointText().missing) row.retestPaths = [rule.entry];
    report.summary = reason;
  }
}

// Revoke even while a model or the operator is idle. The execution hooks and
// final checks are authoritative, independently of this cancellation timer.
export async function watchJoint<T>(current: () => boolean, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const check = () => {
    try { if (current()) return; } catch { /* fail closed */ }
    controller.abort(new Error(jointText().stale));
  };
  const timer = setInterval(check, 1000);
  try {
    check();
    controller.signal.throwIfAborted();
    const result = await run(controller.signal);
    check();
    controller.signal.throwIfAborted();
    return result;
  } finally { clearInterval(timer); }
}
