import { readdir } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { isMap, isScalar, isSeq, parseDocument, stringify } from 'yaml';
import { parseCriteriaText } from '../../common/编排/evidence-check.ts';
import { loadLatestRoster, parseTeamPlan } from '../../common/编排/workflow-preconditions.ts';
import type { DurableCapabilityEvent, DurableDocumentRevision, DurableDocumentRevisionDecisionInput, DurableDocumentRevisionReview, DurableEvidenceRef,
  DurableDocumentRevisionReturnInput, DurableDocumentRevisionCorrection, DurableDocumentRevisionWithdrawInput, DurableDocumentRevisionWithdrawal,
  DurableEffectIntent, DurableFact, DurableInstanceRef, DurableResult, DurableRevisionBehaviorLengthIssue, DurableRevisionBehaviorLengthRepair,
  DurableRevisionHistoricalLengthRejection, DurableTaskBinding } from '../../model/durable-workflow.ts';
import { documentRevisionCorrectionModelKey } from '../../model/durable-workflow.ts';
import { digest, publishRevisionProjectFile, readRevisionProjectFile, stableJson } from '../../provider/durable-workflow/public.ts';
import type { DurableLedger, StoredDocumentRevision, StoredEffect, StoredInstance } from '../../provider/durable-workflow/public.ts';
import { currentProposalDecision, storedFact } from './facts.ts';
import { blockedRoutingEnabled, blockedRoutingProjection, readVerificationPlan, revisionBehaviorLengthIssues, revisionBehaviorLengthMessage,
  scopeGovernanceDigest, unavailableVerification } from './blocked-routing.ts';
import { decisionProvenanceMatches, engineExecutionId, equal, evidenceAuditConfiguration, fail, hashValid, liveEffect, ok, sameTask, validKey, workflowOwnsDispatch } from './rules.ts';

const MaxDocumentBytes = 128 * 1024;
const maxRevisionsPerInstance = 16;
export const documentRevisionLimitReached = (value: StoredInstance) => (value.graph?.documentRevisions?.length ?? 0) >= maxRevisionsPerInstance;
type Source = DurableCapabilityEvent['source'];
type RevisionUpdate = NonNullable<StoredDocumentRevision['updates']>[number];
type Submission = { revisionId: string; content: string; source: Source };
type DocumentKind = 'intent' | 'proposal' | 'modules' | 'roster' | 'architecture' | 'team' | 'criteria' | 'report' | 'role';
type Owner = { role: DurableDocumentRevision['roleId']; stage: DurableTaskBinding['stage']; kind: DocumentKind };
type AuthorizeChangedDocument = (facts: { value: StoredInstance; original: DurableEvidenceRef; task: DurableTaskBinding;
  canRevise: boolean }) => Promise<DurableResult<true>>;
const newer = (path: string) => path.replace(/-v([1-9]\d*)\.md$/, (_name, n) => `-v${Number(n) + 1}.md`);
const versionOf = (path: string) => Number(/-v([1-9]\d*)\.md$/.exec(path)?.[1] ?? 0);
const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export function documentRevisionOwner(path: string, flow: string, assignedRoles: readonly string[]): Owner | undefined {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(flow) || path.length > 500) return undefined;
  const roleDocument = /^角色卡\/([a-z0-9][a-z0-9-]{0,79})\/(?:role-card\.md|boundary\.(?:md|yaml))$/.exec(path);
  if (roleDocument && assignedRoles.includes(roleDocument[1]!)) return { role: 'nominator', stage: 'A8', kind: 'role' };
  const match = new RegExp(`^docs/(product|proposals|contracts|scheduling|quality)/${flow}-([a-z]+)-v([1-9][0-9]{0,5})\\.md$`).exec(path);
  if (!match) return undefined;
  const [directory, kind] = [match[1], match[2]];
  if (directory === 'product' && kind === 'intent') return { role: 'product', stage: 'A2', kind };
  if (directory === 'proposals' && (kind === 'proposal' || kind === 'modules' || kind === 'roster') || directory === 'contracts' && kind === 'architecture') {
    return { role: 'rapporteur', stage: 'A5', kind: kind as 'proposal' | 'modules' | 'roster' | 'architecture' };
  }
  if (directory === 'scheduling' && kind === 'team') return { role: 'convener', stage: 'A9', kind };
  if (directory === 'quality' && kind === 'criteria') return { role: 'verifier', stage: 'A12a', kind };
  if (directory === 'quality' && kind === 'report') return { role: 'verifier', stage: 'A12b', kind };
  return undefined;
}

export function documentRevisionEnabled(value: StoredInstance): boolean {
  const step = value.definition.steps[value.stepId];
  return value.definition.schema === 2 && !value.definition.executionContract && workflowOwnsDispatch(value) && !!step && 'action' in step
    && step.action === 'operations-implementation' && 'documentRevision' in step && step.documentRevision === true;
}

export function currentDocumentRevision(value: StoredInstance): StoredDocumentRevision | undefined {
  return value.graph?.documentRevisions?.findLast(item => item.origin.stepId === value.stepId
    && item.origin.entry === value.entry && item.origin.attempt === value.attempt);
}

export const revisionFormatRetryModelPrefix = 'model:revision-format-retry:';
export const revisionBehaviorLengthRetryModelPrefix = 'model:revision-behavior-length-retry:';
const originalRevisionEndedReasons = new Set([
  '修订回合已经结束，尚未通过专用入口提交候选。',
  '原修订回合已经结束，尚未通过专用入口提交候选。',
]);

function reviewOnlyCriteriaRevision(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision): boolean {
  if (revision.roleId !== 'verifier' || revision.task.stage !== 'A12a' || revision.missingOriginal) return false;
  const scope = blockedRoutingProjection(ledger, value);
  return !!scope?.evidenceAuditKey && scope.evidenceCompromise?.reviewOnly === true && scope.decision?.option === 'compromise'
    && scope.origin.stepId === revision.origin.stepId && scope.origin.entry === revision.origin.entry
    && scope.origin.attempt === revision.origin.attempt && scope.origin.task.taskId === revision.origin.taskId
    && scope.origin.task.roleId === 'convener' && revision.task.parentTaskId === revision.origin.taskId
    && equal(scope.document, revision.original) && scope.governanceDigest === scopeGovernanceDigest(value);
}

function revisionModelEffect(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision,
  key: string): StoredEffect | undefined {
  const effect = ledger.effect(value.ref.instanceId, key);
  return effect?.intent.kind === 'model-send' && effect.intent.stepId === revision.origin.stepId && effect.intent.attempt === revision.origin.attempt
    && sameTask(effect.intent.task, revision.task) && effect.intent.expected?.roleId === revision.roleId
    && (effect.executionId ?? value.ref.instanceId) === engineExecutionId(value) ? effect : undefined;
}

function submittedRevisionEffect(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision) {
  const source = revision.submittedBy;
  if (!source || source.roleId !== revision.roleId || source.parentTaskId !== revision.task.taskId || !validKey(source.originId)) return;
  return ['model:' + revision.task.taskId, revisionFormatRetryModelPrefix + revision.id, revisionBehaviorLengthRetryModelPrefix + revision.id]
    .map(key => revisionModelEffect(ledger, value, revision, key)).find(effect => effect?.state === 'succeeded'
      && effect.result?.result?.turnId === source.originId && typeof effect.intent.expected?.runtime === 'string'
      && validKey(effect.intent.expected.runtime));
}

function correctionFactKey(revision: StoredDocumentRevision, status = revision.status): string {
  return `document-revision:${revision.id}:correction:${revision.correction?.key}:${status}`;
}

function revisionCorrectionRecorded(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision): boolean {
  const correction = revision.correction;
  if (!correction || !reviewOnlyCriteriaRevision(ledger, value, revision) || !equal(revision.original, correction.original)) return false;
  const row = ledger.fact(value.ref.instanceId, correctionFactKey(revision, 'pending'));
  const original = revisionModelEffect(ledger, value, revision, correction.originalEffectKey);
  return row?.receipt.state === 'consumed' && row.fact.kind === 'document-revision' && row.fact.source === 'host'
    && row.fact.revisionId === revision.id && row.fact.state === 'pending' && row.fact.stepId === revision.origin.stepId
    && row.fact.attempt === revision.origin.attempt && equal(row.fact.correction, correction)
    && original?.state === 'succeeded' && original.intent.expected?.runtime === correction.runtime
    && original.result?.result?.turnId === correction.originalTurnId;
}

export function revisionCorrectionIntentMatches(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision,
  intent: DurableEffectIntent): boolean {
  const correction = revision.correction;
  return value.status === 'waiting' && value.engine === 'healthy' && revision.status === 'pending' && !revision.candidate && !!correction
    && revisionCorrectionRecorded(ledger, value, revision) && intent.kind === 'model-send'
    && intent.key === documentRevisionCorrectionModelKey(correction.key) && intent.stepId === revision.origin.stepId
    && intent.attempt === revision.origin.attempt && sameTask(intent.task, revision.task)
    && intent.expected?.roleId === revision.roleId && intent.expected.runtime === correction.runtime
    && intent.expected.revisionCorrectionKey === correction.key;
}

function closedWithoutRevisionCandidate(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision): boolean {
  if (revision.status !== 'blocked' || !originalRevisionEndedReasons.has(revision.blockedReason ?? '')
    || revision.candidate || revision.updates || revision.reviewDigest || revision.decision || revision.submittedBy || revision.candidateInputDigest) return false;
  const row = ledger.fact(value.ref.instanceId, 'document-revision:' + revision.id + ':blocked');
  return row?.receipt.state === 'consumed' && row.fact.kind === 'document-revision' && row.fact.source === 'host'
    && row.fact.revisionId === revision.id && row.fact.state === 'blocked' && row.fact.approval === undefined
    && row.fact.stepId === revision.origin.stepId && row.fact.attempt === revision.origin.attempt;
}

export function revisionFormatRetryIntentMatches(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision,
  intent: DurableEffectIntent): boolean {
  if (value.status !== 'waiting' || value.engine !== 'healthy' || revision.candidate
    || revision.status !== 'pending' && !closedWithoutRevisionCandidate(ledger, value, revision)
    || !reviewOnlyCriteriaRevision(ledger, value, revision) || intent.kind !== 'model-send'
    || intent.key !== revisionFormatRetryModelPrefix + revision.id || intent.stepId !== revision.origin.stepId
    || intent.attempt !== revision.origin.attempt || !sameTask(intent.task, revision.task)
    || intent.expected?.roleId !== revision.roleId) return false;
  const original = revisionModelEffect(ledger, value, revision, 'model:' + revision.task.taskId);
  const turnId = original?.result?.result?.turnId;
  return original?.state === 'succeeded' && typeof turnId === 'string' && validKey(turnId)
    && typeof original.intent.expected?.runtime === 'string' && original.intent.expected.runtime === intent.expected.runtime
    && intent.expected.revisionFormatRetryOf === turnId;
}

function behaviorLengthRepairSource(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision) {
  const scope = blockedRoutingProjection(ledger, value);
  if (!reviewOnlyCriteriaRevision(ledger, value, revision) || !scope || revision.candidate || revision.decision
    || (revision.status !== 'pending' && !closedWithoutRevisionCandidate(ledger, value, revision))) return;
  const generic = revisionModelEffect(ledger, value, revision, revisionFormatRetryModelPrefix + revision.id);
  const turnId = generic?.result?.result?.turnId;
  const runtime = generic?.intent.expected?.runtime;
  if (generic?.state !== 'succeeded' || typeof turnId !== 'string' || !validKey(turnId) || typeof runtime !== 'string') return;
  return { generic, turnId, runtime, scopeDigest: scope.binding.digest };
}

function behaviorLengthRepairFact(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision) {
  const repair = revision.behaviorLengthRepair;
  if (!repair || repair.draft.path !== 'ans-evidence/' + repair.draft.sha256) return;
  const row = ledger.fact(value.ref.instanceId, repair.key);
  return row?.receipt.state === 'consumed' && row.fact.kind === 'document-revision'
    && row.fact.source === 'host' && row.fact.revisionId === revision.id && equal(row.fact.behaviorLengthRepair, repair) ? row.fact : undefined;
}

function behaviorLengthRepairDraft(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision): string | undefined {
  const repair = behaviorLengthRepairFact(ledger, value, revision)?.behaviorLengthRepair;
  if (!repair) return;
  const bytes = ledger.evidence(value.ref.instanceId, repair.draft.sha256);
  if (!bytes || digest(bytes) !== repair.draft.sha256) return;
  try {
    const stored = JSON.parse(bytes.toString('utf8')) as { content?: string };
    return typeof stored.content === 'string' ? stored.content : undefined;
  } catch { return; }
}

export function revisionBehaviorLengthRetryIntentMatches(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision,
  intent: DurableEffectIntent): boolean {
  const repair = revision.behaviorLengthRepair;
  const proof = behaviorLengthRepairSource(ledger, value, revision);
  return value.status === 'waiting' && value.engine === 'healthy' && !!repair && !!proof
    && repair.turnId === proof.turnId && repair.runtime === proof.runtime && repair.scopeDigest === proof.scopeDigest
    && intent.kind === 'model-send' && intent.key === revisionBehaviorLengthRetryModelPrefix + revision.id
    && intent.stepId === revision.origin.stepId && intent.attempt === revision.origin.attempt && sameTask(intent.task, revision.task)
    && intent.expected?.roleId === revision.roleId && intent.expected.runtime === proof.runtime
    && intent.expected.revisionBehaviorLengthRepairKey === repair.key && !!behaviorLengthRepairDraft(ledger, value, revision);
}

export function revisionParksNode(value: StoredInstance): boolean {
  const active = currentDocumentRevision(value);
  return active !== undefined && active.status !== 'resumed' && active.status !== 'withdrawn';
}

export function documentRevisionProjection(value: StoredInstance): DurableDocumentRevision | undefined {
  const revision = currentDocumentRevision(value);
  return revision && revisionProjection(revision);
}

function revisionBinding(revision: StoredDocumentRevision, digest: string) {
  return { requestId: `document-revision:${revision.id}:${digest}`, generation: revision.origin.attempt + (revision.correction ? 1 : 0), digest };
}

function revisionApproval(revision: StoredDocumentRevision): DurableDocumentRevision['approval'] {
  if (revision.approval) return revision.approval;
  const previous = revision.decision;
  if (previous?.authority === 'customer') {
    return { ...revisionBinding(revision, previous.digest), decision: previous.decision, at: previous.at, provenance: { source: 'customer' } };
  }
}

function revisionProjection(current: StoredDocumentRevision): DurableDocumentRevision {
  const { id, path, reason, roleId, task, origin, status, original, candidate, reviewDigest, blockedReason, behaviorLengthRepair, correction, withdrawal } = current;
  const approval = revisionApproval(current);
  return { id, path, reason, roleId, task, origin, status, original, candidate, reviewDigest, blockedReason,
    ...(behaviorLengthRepair ? { behaviorLengthRepair } : {}), ...(correction ? { correction } : {}),
    ...(approval ? { approval } : {}), ...(withdrawal ? { withdrawal } : {}) };
}

type WithdrawalBase = Omit<DurableDocumentRevisionWithdrawal, 'authority' | 'authorizedAt'>;
type WithdrawalReduction = { revisionId: string; withdrawal: DurableDocumentRevisionWithdrawal; reason?: string };
const withdrawalFactKey = (id: string, state: 'withdrawing' | 'withdrawn') => `document-revision:${id}:${state}`;

class RevisionBehaviorLengthError extends Error {}

export function effectiveRevisionEvidence(value: StoredInstance, original: DurableEvidenceRef): DurableEvidenceRef {
  let effective = original;
  for (const revision of value.graph?.documentRevisions ?? []) {
    if (revision.status !== 'resumed') continue;
    const update = revision.updates?.find(item => equal(item.original, effective));
    if (update) effective = update.candidate;
  }
  return effective;
}

function currentVerifierStandard(ledger: DurableLedger, value: StoredInstance) {
  const proof = value.graph?.proofs['standard-open'];
  const closed = proof ? ledger.fact(value.ref.instanceId, proof) : undefined;
  if (closed?.receipt.state !== 'consumed' || closed.fact.kind !== 'capability-event' || !value.baseline) return undefined;
  const { event } = closed.fact;
  const input = event.input;
  if (input.kind !== 'task-closed' || event.flowId !== value.graph?.flowId || input.outcome !== 'accepted'
    || input.task.stage !== 'A12a' || input.task.roleId !== 'verifier') return undefined;
  return value.graph.tasks.find(task => task.capability === 'independent-standard' && task.roleId === 'verifier'
    && sameTask(task.task, input.task) && task.stepId === event.stepId && task.attempt === event.attempt
    && task.flowId === event.flowId && task.state === 'accepted' && task.outcome === 'accepted'
    && task.baselineOid === value.baseline!.oid && task.documents?.some(doc => input.documents?.some(ref =>
      equal(effectiveRevisionEvidence(value, ref), doc))));
}

function validateCriteriaRevision(ledger: DurableLedger, value: StoredInstance, original: DurableEvidenceRef,
  content: string, path: string, allowedSourceVersions?: readonly number[]): void {
  const standard = currentVerifierStandard(ledger, value);
  if (!standard?.documents?.some(ref => equal(ref, original))) {
    throw new Error('修订须绑定当前基线、流程及已接受的内置 A12a 质检任务和文件。');
  }
  const flowId = standard.flowId;
  const parsed = parseCriteriaText(content, { flowId, ...(allowedSourceVersions ? {} : { fileName: basename(path) }) });
  if (!parsed.ok) throw new Error(parsed.code + '：' + parsed.rejection.missing.join('；'));
  if (parsed.doc.status !== 'final') throw new Error('当前批准的 A12a 标准须是 final 版本。');
  if (allowedSourceVersions && !allowedSourceVersions.includes(parsed.doc.version)) {
    throw new Error('候选标准版本与应用绑定的当前及后继版本不一致。');
  }
  if (blockedRoutingEnabled(value) && standard.verificationCapabilities && !allowedSourceVersions) {
    const bytes = Buffer.from(content, 'utf8');
    const audit = value.definition.schema === 2 && !!value.definition.evidenceAudit;
    const plan = readVerificationPlan({ path, sha256: digest(bytes) }, bytes, flowId, standard.verificationCapabilities, undefined, audit, 'issue');
    if (!plan.ok) throw plan.code === 'verification-behavior-length' ? new RevisionBehaviorLengthError(plan.message) : new Error(plan.message);
    if (unavailableVerification(plan.value)) throw new Error('修订后的标准须明确实际可核验职责与证据。');
    const approved = currentProposalDecision(ledger, value);
    const header = markdownHeader(content)?.values;
    if (approved && (header?.proposalDecisionDigest !== approved.selectionDigest || !equal(header.decisionValues, approved.values))) {
      throw new Error('修订后的标准须继续绑定当前 A6 决策及实际选择。');
    }
  }
}

function currentBasis(ledger: DurableLedger, value: StoredInstance): DurableEvidenceRef[] {
  const facts = ledger.facts(value.ref.instanceId).flatMap(row => row.receipt.state === 'consumed'
    && row.fact.kind === 'capability-event' ? [row.fact.event.input] : []);
  const all = facts.flatMap(input => {
    if (input.kind === 'card-prepared' && facts.some(decision => decision.kind === 'card-decided'
      && decision.requestId === input.card.requestId && decision.digest === input.card.digest && decision.decision === 'approve')) {
      return [...input.card.documents];
    }
    if (input.kind === 'baseline-verified' || input.kind === 'role-activated') return [...input.documents ?? []];
    return [];
  });
  for (const task of value.graph?.tasks ?? []) {
    if (task.outcome === 'accepted' && task.roleId === 'verifier' && task.baselineOid === value.baseline?.oid
      && task.capability === 'independent-assessment') all.push(...task.documents ?? []);
  }
  all.push(...currentVerifierStandard(ledger, value)?.documents ?? []);
  const current = all.map(ref => effectiveRevisionEvidence(value, ref));
  const byPath = new Map<string, DurableEvidenceRef>();
  for (const ref of current) {
    const prior = byPath.get(ref.path);
    if (prior && !equal(prior, ref)) throw new Error(`当前文件具有冲突的批准摘要：${ref.path}`);
    byPath.set(ref.path, ref);
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function parentOf(value: StoredInstance) {
  return value.graph?.tasks.find(task => task.capability === 'operations-implementation' && !task.workItemId
    && task.stepId === value.stepId && task.attempt === value.attempt && task.roleId === 'convener' && task.state === 'pending');
}

function sourceOwnsTurn(ledger: DurableLedger, value: StoredInstance, task: DurableTaskBinding, source: Source, initialKey?: string): boolean {
  if (!validKey(source.originId) || source.roleId !== task.roleId || source.parentTaskId !== task.taskId) return false;
  return ledger.effects(value.ref.instanceId).some(effect => effect.intent.kind === 'model-send'
    && effect.intent.stepId === value.stepId && effect.intent.attempt === value.attempt && sameTask(effect.intent.task, task)
    && (!initialKey || effect.intent.key === initialKey) && effect.intent.expected?.roleId === task.roleId
    && (effect.state === 'claimed' || effect.state === 'succeeded' && effect.result?.result?.turnId === source.originId));
}

function revisionCandidateSource(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision, source: Source): boolean {
  if (revision.correction) {
    const correction = revision.correction;
    const send = revisionModelEffect(ledger, value, revision, documentRevisionCorrectionModelKey(correction.key));
    return revisionCorrectionRecorded(ledger, value, revision) && send?.state === 'succeeded'
      && send.result?.result?.turnId === source.originId && source.originId !== correction.originalTurnId
      && send.intent.expected?.runtime === correction.runtime && send.intent.expected.revisionCorrectionKey === correction.key
      && sourceOwnsTurn(ledger, value, revision.task, source, send.intent.key);
  }
  const lengthRetry = revisionModelEffect(ledger, value, revision, revisionBehaviorLengthRetryModelPrefix + revision.id);
  const lengthProof = behaviorLengthRepairFact(ledger, value, revision);
  if (lengthRetry) {
    const waiting = revision.status === 'pending' || revision.status === 'blocked';
    return !!lengthProof && lengthRetry.state === 'succeeded' && lengthRetry.result?.result?.turnId === source.originId
      && sourceOwnsTurn(ledger, value, revision.task, source, lengthRetry.intent.key)
      && lengthRetry.intent.expected?.revisionBehaviorLengthRepairKey === lengthProof.behaviorLengthRepair?.key
      && (!waiting || revisionBehaviorLengthRetryIntentMatches(ledger, value, revision, lengthRetry.intent));
  }
  if (lengthProof?.historicalLengthRejection) return false;
  const originalKey = 'model:' + revision.task.taskId;
  const retry = revisionModelEffect(ledger, value, revision, revisionFormatRetryModelPrefix + revision.id);
  const reviewOnly = reviewOnlyCriteriaRevision(ledger, value, revision);
  if (!reviewOnly && !retry) return sourceOwnsTurn(ledger, value, revision.task, source, originalKey);
  if ((!reviewOnly && revision.status === 'pending') || !sourceOwnsTurn(ledger, value, revision.task, source, retry?.intent.key ?? originalKey))
    return false;
  const original = revisionModelEffect(ledger, value, revision, originalKey);
  const originalTurn = original?.result?.result?.turnId;
  return original?.state === 'succeeded' && typeof originalTurn === 'string' && validKey(originalTurn)
    && (retry ? retry.state === 'succeeded' && source.originId !== originalTurn && retry.result?.result?.turnId === source.originId
      && retry.intent.expected?.revisionFormatRetryOf === originalTurn && retry.intent.expected.runtime === original.intent.expected?.runtime
      : source.originId === originalTurn);
}

function revisionAwaitsCandidate(ledger: DurableLedger, value: StoredInstance, revision: StoredDocumentRevision, source: Source): boolean {
  if (revision.status === 'pending') return true;
  if (!closedWithoutRevisionCandidate(ledger, value, revision) || !reviewOnlyCriteriaRevision(ledger, value, revision)) return false;
  const retry = revisionModelEffect(ledger, value, revision, revisionBehaviorLengthRetryModelPrefix + revision.id)
    ?? revisionModelEffect(ledger, value, revision, revisionFormatRetryModelPrefix + revision.id);
  return retry?.state === 'succeeded' && retry.result?.result?.turnId === source.originId;
}

function idleForRevision(ledger: DurableLedger, value: StoredInstance, parent: DurableTaskBinding): boolean {
  return !value.graph?.tasks.some(task => task.task.parentTaskId === parent.taskId
    && task.stepId === value.stepId && task.attempt === value.attempt && task.workItemId && task.state === 'pending')
    && !ledger.effects(value.ref.instanceId).some(effect => liveEffect(effect.state)
      && !(effect.state === 'claimed' && effect.intent.kind === 'model-send' && sameTask(effect.intent.task, parent)));
}

type Header = { original: string; values: Record<string, unknown>; textAfter: string };
function markdownHeader(text: string): Header | undefined {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!header) return undefined;
  const parsed = parseDocument(header[1]!, { uniqueKeys: true, strict: true, merge: false });
  if (parsed.errors.length || parsed.warnings.length) throw new Error('候选元数据 YAML 无效或含歧义。');
  const values: unknown = parsed.toJS({ maxAliasCount: 0 });
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('候选元数据必须为映射。');
  return { original: header[1]!, values: values as Record<string, unknown>, textAfter: text.slice(header[0].length) };
}

function replaceBehaviorYaml(header: Header, issues: readonly { index: number }[], replacement: (index: number) => string): string | undefined {
  const doc = parseDocument(header.original, { uniqueKeys: true, strict: true, merge: false });
  const rows = doc.get('verificationRequirements', true);
  if (!isSeq(rows)) return;
  let cursor = 0;
  let result = '';
  for (const { index } of issues) {
    const row = rows.items[index - 1];
    const value = isMap(row) ? row.get('behavior', true) : undefined;
    const range = isScalar(value) ? value.range : undefined;
    if (!range || range[0] < cursor || range[0] >= range[1]) return;
    result += header.original.slice(cursor, range[0]) + replacement(index);
    // A YAML block scalar can consume the physical line break before the next key.
    const lineBreaks = /(?:\r?\n)+$/.exec(header.original.slice(range[0], range[1]))?.[0];
    cursor = range[1] - (lineBreaks?.length ?? 0);
  }
  return result + header.original.slice(cursor);
}

function behaviorLengthCandidate(original: string, input: string, issues: readonly { index: number }[]): string | undefined {
  if (!input.trimStart().startsWith('{')) return input;
  const request = JSON.parse(input);
  if (!request || typeof request !== 'object' || Object.keys(request).length !== 1 || !Array.isArray(request.behaviorEdits)
    || request.behaviorEdits.length !== issues.length) return;
  const edits = new Map<number, string>();
  const indices = new Set(issues.map(issue => issue.index));
  for (const edit of request.behaviorEdits) {
    if (!edit || typeof edit !== 'object' || Object.keys(edit).length !== 2 || !indices.delete(edit.index) || typeof edit.behavior !== 'string') return;
    edits.set(edit.index, edit.behavior);
  }
  const header = markdownHeader(original);
  if (!header) return;
  const yaml = replaceBehaviorYaml(header, issues, index => JSON.stringify(edits.get(index)!));
  if (yaml === undefined) return;
  const start = original.indexOf('\n') + 1;
  return original.slice(0, start) + yaml + original.slice(start + header.original.length);
}

function conditionalObligations(description: string): Map<string, string> {
  const obligations = new Map<string, string>();
  for (const sentence of description.split(/[。！？!?；;\r\n]+|\.(?=\s|$)/u)) {
    const clause = /(?:^|[，,])\s*((?:若|如果|一旦|当|(?:if|when|once)\b).*)/iu.exec(sentence)?.[1]?.trim();
    if (!clause) continue;
    const compact = clause.normalize('NFKC').replaceAll('`', '');
    if (!/(?:[,，:：]|则|时|\bthen\b).*?(?:应|须|需|必须|不得|不可|不应|\b(?:must|shall|should|required)\b)/iu.test(compact)) continue;
    obligations.set(compact.replaceAll(/\s+/gu, '').replaceAll(/[,，:：]/gu, ','), clause);
  }
  return obligations;
}

function behaviorFileReferences(description: string): Set<string> {
  return new Set(description.match(/(?<![\w./\\-])(?:[\w.-]+[/\\])*[\w][\w.-]*\.[a-z][a-z0-9]{0,9}(?![\w/\\-]|\.[\w./\\-])/giu) ?? []);
}

function behaviorChangeProblem(before: string, after: string, issue: Pick<DurableRevisionBehaviorLengthIssue, 'index' | 'requirementId' | 'limit'>,
  requireShorter = true): string | undefined {
  const at = `第 ${issue.index} 条 ${issue.requirementId} A12b behavior`;
  if (!validKey(after) || !after.trim() || after.length > issue.limit || requireShorter && after.length >= before.length) return `${at} 须缩至 ${issue.limit} 以内。`;
  const oldClauses = conditionalObligations(before);
  const nextClauses = conditionalObligations(after);
  const lost = [...oldClauses].filter(([key]) => !nextClauses.has(key));
  const added = [...nextClauses].filter(([key]) => !oldClauses.has(key));
  const oldFiles = behaviorFileReferences(before);
  const nextFiles = behaviorFileReferences(after);
  const missingFiles = [...oldFiles].filter(file => !nextFiles.has(file));
  const addedFiles = [...nextFiles].filter(file => !oldFiles.has(file));
  const details = [...lost.map(([, clause]) => `保留条件义务「${clause}」`), ...added.map(([, clause]) => `移除新增或改写的条件义务「${clause}」`),
    ...missingFiles.map(file => `保留文件引用「${file}」`), ...addedFiles.map(file => `移除新增文件引用「${file}」`)];
  const terms = (description: string) => new Set(description.toLowerCase().match(
    /(?:(?:[<>]=?|[≤≥=])\s*)?[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:\s*%)?|\b(?:not|never|without|cannot|no)\b|不得|不能|禁止|不允许|必须|至少|至多|不少于|不超过|不/gu,
  )?.map(term => term.replace(/\s+/g, '').replace('>=', '≥').replace('<=', '≤')) ?? []);
  const required = terms(before);
  const retained = terms(after);
  if (required.size !== retained.size || [...required].some(term => !retained.has(term))) details.push('保留原数字、阈值及否定限制');
  return details.length ? `${at} ${details.join('，')}。` : undefined;
}

function behaviorLengthChanges(before: unknown, after: unknown, issues: readonly DurableRevisionBehaviorLengthIssue[]) {
  if (!Array.isArray(before) || !Array.isArray(after)) throw new Error('超长修订的原草案或候选缺少验收行为。');
  return issues.map(({ index, requirementId, stage }) => {
    const first = before[index - 1];
    const next = after[index - 1];
    if (first?.id !== requirementId || next?.id !== requirementId || first.stage !== stage || next.stage !== stage
      || typeof first.behavior !== 'string' || typeof next.behavior !== 'string') throw new Error(`第 ${index} 条 ${requirementId} 的原行为或候选无法核对。`);
    return { stage, requirementId, index, before: first.behavior, after: next.behavior };
  });
}

function behaviorChangeProblems(changes: ReturnType<typeof behaviorLengthChanges>, issues: readonly DurableRevisionBehaviorLengthIssue[]) {
  return changes.map((change, index) => behaviorChangeProblem(change.before, change.after, issues[index]!)).filter(Boolean).join('\n') || undefined;
}

function behaviorLengthProblem(original: string, candidate: string, issues: readonly DurableRevisionBehaviorLengthIssue[]): string | undefined {
  const drift = '本次仅可缩短明确报错的 behavior，并保留其余 YAML 内容及 Markdown 正文。';
  const before = markdownHeader(original);
  const after = markdownHeader(candidate);
  if (!before || !after || before.textAfter !== after.textAfter || !issues.length
    || !equal(revisionBehaviorLengthIssues(before.values.verificationRequirements), issues)) return drift;
  const mask = () => '<修正的 behavior>';
  const masked = replaceBehaviorYaml(before, issues, mask);
  if (!masked || masked !== replaceBehaviorYaml(after, issues, mask)) return drift;
  const rows = after.values.verificationRequirements as { behavior: string }[];
  const changes = behaviorLengthChanges(before.values.verificationRequirements, rows, issues);
  for (const change of changes) rows[change.index - 1]!.behavior = change.before;
  if (!equal(before.values, after.values)) return drift;
  return behaviorChangeProblems(changes, issues);
}

function selectedBehavior(header: Header | undefined, index: number, requirementId: string): string | undefined {
  const rows = header?.values.verificationRequirements;
  const row = Array.isArray(rows) ? rows[index - 1] : undefined;
  return row?.id === requirementId && row.stage === 'A12b' && typeof row.behavior === 'string' ? row.behavior : undefined;
}

function correctionBehavior(original: string, candidate: string, correction: DurableDocumentRevisionCorrection): string {
  const before = selectedBehavior(markdownHeader(original), correction.index, correction.requirementId);
  const after = selectedBehavior(markdownHeader(candidate), correction.index, correction.requirementId);
  const at = `第 ${correction.index} 条 ${correction.requirementId} A12b behavior`;
  if (before !== correction.originalBehavior || !after || !validKey(after)) throw new Error(`${at} 须绑定已签发原行并保留 256 上限。`);
  const text = after.trimEnd();
  const ending = text.endsWith(correction.clause) ? text : text.replace(/[。.!！?？]$/u, '');
  const rest = ending.endsWith(correction.clause) ? ending.slice(0, -correction.clause.length).trimEnd() : '';
  if (!/[。；;.!！?？]$/u.test(rest) || rest.includes(correction.clause)) {
    throw new Error(`${at} 须在末尾独立完整保留本人授权的纠正条款「${correction.clause}」。`);
  }
  const problem = behaviorChangeProblem(before, rest, { index: correction.index, requirementId: correction.requirementId, limit: 256 }, false);
  if (problem) throw new Error(problem);
  return after;
}

function versionedText(content: string, originalPath: string, targetPath: string): string {
  const before = versionOf(originalPath);
  const after = versionOf(targetPath);
  const header = markdownHeader(content);
  if (header && header.values.version !== undefined && header.values.version !== before && header.values.version !== after) {
    throw new Error('候选文档版本与应用绑定的原版本不一致。');
  }
  if (header?.values.version !== undefined) {
    const version = /^version:[ \t]*\d+[ \t]*$/m;
    if (!version.test(header.original)) throw new Error('候选版本须是普通整数。');
    content = `---\n${header.original.replace(version, `version: ${after}`)}\n---\n${header.textAfter}`;
  }
  return content.replace(/(```ans-criteria\r?\n[\s\S]*?^version:[ \t]*)\d+(?=[ \t]*\r?$)/m, (_full, leading) => `${leading}${after}`);
}

function sameHeader(before: string, after: string, flow: string): boolean {
  const old = markdownHeader(before)?.values;
  const next = markdownHeader(after)?.values;
  if (!old || !next) return old === next;
  const { version: _oldVersion, ...oldTerms } = old;
  const { version: _newVersion, ...newTerms } = next;
  return (oldTerms.flowId === undefined || oldTerms.flowId === flow) && equal(oldTerms, newTerms);
}

type Bundle = { original: DurableEvidenceRef; candidate: DurableEvidenceRef; bytes: Buffer };

async function compatibleRoster(value: StoredInstance, changes: readonly Bundle[]) {
  const flowId = value.graph!.flowId!;
  const projectRoot = value.projectRoot;
  const evidenceCollectorRoleId = evidenceAuditConfiguration(value)?.collectorRoleId;
  const old = await loadLatestRoster({ projectRoot, flowId, evidenceCollectorRoleId });
  if (!old.ok || !equal({ path: old.path, sha256: old.sha256 }, value.graph?.proposalRoster)) {
    throw new Error(old.ok ? '当前名单不是本流程批准的有效版本。' : old.reason);
  }
  const overlay = new Map(changes.map(item => [item.candidate.path, item.bytes]));
  const mockNames = async (root: string) => [...new Set([...(await readdir(root)), ...[...overlay.keys()].flatMap(file => {
    const parts = file.split('/');
    return relative(root, join(projectRoot, ...parts.slice(0, -1))) === '' ? [parts.at(-1)!] : [];
  })])];
  const mockRead = async (path: string, encoding?: string) => {
    const file = relative(projectRoot, path).split(sep).join('/');
    const bytes = overlay.get(file) ?? await readRevisionProjectFile(projectRoot, file, MaxDocumentBytes);
    if (!bytes) throw new Error('缺少关联文件：' + file);
    return encoding ? bytes.toString('utf8') : bytes;
  };
  const proposed = await loadLatestRoster({ projectRoot, flowId, evidenceCollectorRoleId, readdirFn: mockNames as typeof readdir,
    readFileFn: mockRead as Parameters<typeof loadLatestRoster>[0]['readFileFn'] });
  if (!proposed.ok) throw new Error(proposed.reason);
  if (!equal(old.roster.roles, proposed.roster.roles) || !equal(old.roster.modules, proposed.roster.modules)
    || !equal(old.roster.envBootstrap, proposed.roster.envBootstrap)) throw new Error('候选改变了名单、职责或模块所有权，须重新通过方案、任命及激活门。');
  return old;
}

export class DocumentRevisionService {
  readonly #inFlight = new Map<string, Promise<DurableResult<DurableDocumentRevision>>>();
  readonly ledger: DurableLedger;
  readonly find: (ref: DurableInstanceRef) => StoredInstance | undefined;
  readonly owns: (value: StoredInstance) => boolean;
  readonly verifyResume: (value: StoredInstance, expectedCandidate?: string) => Promise<DurableResult<true>>;

  constructor(ledger: DurableLedger, find: (ref: DurableInstanceRef) => StoredInstance | undefined, owns: (value: StoredInstance) => boolean,
    verifyResume: (value: StoredInstance, expectedCandidate?: string) => Promise<DurableResult<true>>) {
    this.ledger = ledger;
    this.find = find;
    this.owns = owns;
    this.verifyResume = verifyResume;
  }

  #active(ref: DurableInstanceRef, id?: string) {
    const value = this.find(ref);
    const revision = value && currentDocumentRevision(value);
    return value && value.status === 'waiting' && value.engine === 'healthy' && this.owns(value) && documentRevisionEnabled(value)
      && (!id || revision?.id === id) ? { value, revision } : undefined;
  }

  #record(value: StoredInstance, revision: StoredDocumentRevision): DurableResult<DurableDocumentRevision> {
    this.ledger.save(value);
    const key = revision.correction ? correctionFactKey(revision) : `document-revision:${revision.id}:${revision.status}`;
    if (!this.ledger.fact(value.ref.instanceId, key)) {
      const fact: DurableFact = { kind: 'document-revision', source: 'host', key, stepId: revision.origin.stepId,
        attempt: revision.origin.attempt, revisionId: revision.id, state: revision.status,
        ...(revision.approval ? { approval: revision.approval } : {}), ...(revision.correction ? { correction: revision.correction } : {}),
        ...(revision.correction && revision.reviewDigest && revision.candidate
          ? { correctionReview: { binding: revisionBinding(revision, revision.reviewDigest), candidate: revision.candidate } } : {}) };
      this.ledger.saveFact(value.ref.instanceId, storedFact(fact, { key, state: revision.status === 'resumed' ? 'pending' : 'consumed' }));
    }
    return ok(documentRevisionProjection(value)!);
  }

  #blocked(value: StoredInstance, revision: StoredDocumentRevision, reason: string): DurableResult<DurableDocumentRevision> {
    revision.status = 'blocked';
    revision.blockedReason = reason;
    return this.#record(value, revision);
  }

  async #verifyBasis(value: StoredInstance, revision: StoredDocumentRevision, restoration: 'waiting' | 'applying' | 'completed' = 'waiting'): Promise<void> {
    if (!equal(currentBasis(this.ledger, value), revision.basis)) throw new Error('修订的有效依据已变动。');
    for (const ref of revision.basis) {
      if (ref.path === revision.path && revision.missingOriginal && restoration === 'applying') continue;
      const bytes = await readRevisionProjectFile(value.projectRoot, ref.path, MaxDocumentBytes);
      if (ref.path === revision.path && revision.missingOriginal && restoration === 'waiting') {
        if (!bytes) continue;
        throw new Error(`等待中的修订原文件已重新出现：${ref.path}`);
      }
      if (!bytes || digest(bytes) !== ref.sha256) throw new Error(`修订所依据的文件已经漂移：${ref.path}`);
    }
  }

  #signedCorrectionOriginal(value: StoredInstance, original: DurableEvidenceRef): string {
    const bytes = this.ledger.evidence(value.ref.instanceId, original.sha256);
    if (!bytes || digest(bytes) !== original.sha256) throw new Error('纠正缺少已签发标准的原件或摘要不匹配。');
    return bytes.toString('utf8');
  }

  #returnSource(value: StoredInstance, revision: StoredDocumentRevision) {
    const update = revision.updates?.[0];
    if (revision.status !== 'awaiting-approval' || revision.correction || revisionApproval(revision)
      || !revision.original || !revision.candidate || revision.updates?.length !== 1 || !revision.reviewDigest
      || !equal(update?.original, revision.original) || !equal(update?.candidate, revision.candidate)
      || !reviewOnlyCriteriaRevision(this.ledger, value, revision)) return;
    const awaiting = this.ledger.fact(value.ref.instanceId, `document-revision:${revision.id}:awaiting-approval`);
    if (awaiting?.receipt.state !== 'consumed' || awaiting.fact.kind !== 'document-revision' || awaiting.fact.source !== 'host'
      || awaiting.fact.state !== 'awaiting-approval' || awaiting.fact.revisionId !== revision.id
      || awaiting.fact.stepId !== revision.origin.stepId || awaiting.fact.attempt !== revision.origin.attempt) return;
    return submittedRevisionEffect(this.ledger, value, revision);
  }

  #withdrawSource(value: StoredInstance, revision: StoredDocumentRevision): WithdrawalBase | undefined {
    if (value.definitionSource !== 'preset' || value.definition.id !== 'path-a' || !value.baseline
      || !['awaiting-approval', 'withdrawing'].includes(revision.status) || revisionApproval(revision)
      || !revision.original || !revision.candidate || !revision.reviewDigest || revision.updates?.length !== 1
      || !equal(revision.updates[0], { original: revision.original, candidate: revision.candidate })
      || !reviewOnlyCriteriaRevision(this.ledger, value, revision)) return;
    const { instanceId } = value.ref;
    const parent = parentOf(value);
    const scope = blockedRoutingProjection(this.ledger, value);
    if (!parent || !scope?.candidateOid || !sameTask(parent.task, scope.origin.task) || !idleForRevision(this.ledger, value, parent.task)
      || !currentVerifierStandard(this.ledger, value)?.documents?.some(ref => equal(ref, revision.original))) return;
    const decisionKey = 'blocked-scope-decided:' + scope.binding.requestId;
    const decision = this.ledger.fact(instanceId, decisionKey);
    const wake = this.ledger.effect(instanceId, 'model:a11-scope-revise:' + scope.binding.requestId);
    if (decision?.receipt.state === 'ignored' || decision?.fact.kind !== 'capability-event' || decision.fact.event.input.kind !== 'blocked-scope-decided'
      || !equal(decision.fact.event.input.decision, scope.decision) || decision.fact.stepId !== value.stepId || decision.fact.attempt !== value.attempt
      || wake?.state !== 'succeeded' || wake.intent.kind !== 'model-send' || !sameTask(wake.intent.task, parent.task)
      || wake.intent.stepId !== value.stepId || wake.intent.attempt !== value.attempt || (wake.executionId ?? instanceId) !== engineExecutionId(value)
      || wake.intent.expected?.roleId !== 'convener' || revision.requestedBy.roleId !== 'convener'
      || revision.requestedBy.parentTaskId !== parent.taskId || wake.result?.result?.turnId !== revision.requestedBy.originId) return;
    const awaiting = this.ledger.fact(instanceId, revision.correction ? correctionFactKey(revision, 'awaiting-approval')
      : `document-revision:${revision.id}:awaiting-approval`);
    const author = revision.correction ? revisionModelEffect(this.ledger, value, revision, documentRevisionCorrectionModelKey(revision.correction.key))
      : submittedRevisionEffect(this.ledger, value, revision);
    if (awaiting?.receipt.state !== 'consumed' || awaiting.fact.kind !== 'document-revision' || awaiting.fact.revisionId !== revision.id
      || awaiting.fact.state !== 'awaiting-approval' || awaiting.fact.stepId !== value.stepId || awaiting.fact.attempt !== value.attempt
      || author?.state !== 'succeeded' || !revision.submittedBy?.originId || author.result?.result?.turnId !== revision.submittedBy.originId
      || this.ledger.effects(instanceId).some(effect => liveEffect(effect.state) && sameTask(effect.intent.task, parent.task))
      || this.ledger.facts(instanceId).some(row => row.fact.kind === 'document-revision' && row.fact.revisionId === revision.id
        && (row.fact.approval?.decision === 'approve' || ['ready', 'applying', 'resumed'].includes(row.fact.state)))) return;
    const base = { ...revisionBinding(revision, revision.reviewDigest), candidate: revision.candidate, standard: revision.original,
      scopeRequestId: scope.binding.requestId, candidateOid: scope.candidateOid, branch: value.baseline.branch,
      approvalDigest: scope.governanceDigest, executionId: engineExecutionId(value) };
    return base;
  }

  async #verifyWithdrawal(value: StoredInstance, revision: StoredDocumentRevision, proof: WithdrawalBase): Promise<void> {
    await this.#verifyBasis(value, revision);
    for (const document of [proof.candidate, proof.standard]) {
      const bytes = this.ledger.evidence(value.ref.instanceId, document.sha256);
      if (!bytes || digest(bytes) !== document.sha256) throw new Error('撤回缺少可核对的草案或已签发原件。');
    }
    if (await readRevisionProjectFile(value.projectRoot, proof.candidate.path, MaxDocumentBytes)) throw new Error('未签发版本的路径已出现实际文件。');
    const checked = await this.verifyResume(value, proof.candidateOid);
    if (!checked.ok) throw new Error(checked.message);
  }

  #saveWithdrawalFact(value: StoredInstance, revision: StoredDocumentRevision, state: 'withdrawing' | 'withdrawn'): void {
    const key = withdrawalFactKey(revision.id, state);
    const fact: DurableFact = { kind: 'document-revision', source: 'host', key, stepId: revision.origin.stepId,
      attempt: revision.origin.attempt, revisionId: revision.id, state, withdrawal: revision.withdrawal };
    this.ledger.saveFact(value.ref.instanceId, storedFact(fact, { key, state: state === 'withdrawing' ? 'pending' : 'consumed' }));
  }

  #recordedWithdrawal(value: StoredInstance, revision: StoredDocumentRevision, matches: (proof: WithdrawalBase) => boolean): boolean {
    const { withdrawal, status } = revision;
    if (!withdrawal || !matches(withdrawal) || status !== 'withdrawing' && status !== 'withdrawn') return false;
    const row = this.ledger.fact(value.ref.instanceId, withdrawalFactKey(revision.id, status));
    return row?.receipt.state === (status === 'withdrawing' ? 'pending' : 'consumed') && row.fact.kind === 'document-revision'
      && row.fact.revisionId === revision.id && row.fact.state === status && equal(row.fact.withdrawal, withdrawal);
  }

  async withdraw(ref: DurableInstanceRef, input: DurableDocumentRevisionWithdrawInput, isCurrent: () => boolean): Promise<DurableResult<DurableDocumentRevision>> {
    const invalid = () => fail('document-revision-withdraw-stale', '撤回须由当前本人确认同一改订草案、审批卡及正在生效的签发标准。');
    const matches = (proof: WithdrawalBase) => proof.requestId === input.requestId && proof.digest === input.digest && proof.generation === input.generation
      && proof.candidate.sha256 === input.candidateSha256 && proof.standard.sha256 === input.standardSha256;
    const first = this.#active(ref, input.revisionId);
    const revision = first?.revision;
    if (!first || !revision || input.authority !== 'customer' || !isCurrent()) return invalid();
    if (this.#recordedWithdrawal(first.value, revision, matches)) return ok(revisionProjection(revision));
    const proof = this.#withdrawSource(first.value, revision);
    if (revision.status !== 'awaiting-approval' || !proof || !matches(proof)) return invalid();
    try {
      await this.#verifyWithdrawal(first.value, revision, proof);
      return this.ledger.transaction(() => {
        const current = this.#active(ref, input.revisionId);
        const live = current?.revision;
        if (!current || !live || !isCurrent()) return invalid();
        if (this.#recordedWithdrawal(current.value, live, matches)) return ok(revisionProjection(live));
        if (!equal(live, revision) || !equal(this.#withdrawSource(current.value, live), proof) || !equal(currentBasis(this.ledger, current.value), live.basis)) return invalid();
        live.status = 'withdrawing';
        live.withdrawal = { ...proof, authority: 'customer', authorizedAt: new Date().toISOString() };
        this.ledger.save(current.value);
        this.#saveWithdrawalFact(current.value, live, 'withdrawing');
        return ok(revisionProjection(live));
      });
    } catch (error) { return fail('document-revision-withdraw-drift', reasonOf(error)); }
  }

  async prepareWithdrawal(ref: DurableInstanceRef): Promise<WithdrawalReduction | undefined> {
    const active = this.#active(ref);
    const revision = active?.revision;
    if (!active || revision?.status !== 'withdrawing' || !revision.withdrawal) return;
    const reduction = { revisionId: revision.id, withdrawal: revision.withdrawal };
    try {
      const { authority: _authority, authorizedAt: _at, ...base } = revision.withdrawal;
      if (!equal(this.#withdrawSource(active.value, revision), base)) throw new Error('原撤回所依据的修订、运营或实际作用已变化。');
      await this.#verifyWithdrawal(active.value, revision, base);
      return reduction;
    } catch (error) { return { ...reduction, reason: reasonOf(error) }; }
  }

  reduceWithdrawal(value: StoredInstance, proof: WithdrawalReduction | undefined): void {
    const revision = currentDocumentRevision(value);
    if (!proof || revision?.status !== 'withdrawing' || revision.id !== proof.revisionId || !equal(revision.withdrawal, proof.withdrawal)) return;
    const request = this.ledger.fact(value.ref.instanceId, withdrawalFactKey(revision.id, 'withdrawing'));
    if (request?.receipt.state !== 'pending' || request.fact.kind !== 'document-revision' || request.fact.state !== 'withdrawing'
      || request.fact.stepId !== value.stepId || request.fact.attempt !== value.attempt || request.fact.revisionId !== revision.id
      || !equal(request.fact.withdrawal, proof.withdrawal)) return;
    const { authority: _authority, authorizedAt: _at, ...base } = proof.withdrawal;
    if (proof.reason || !equal(this.#withdrawSource(value, revision), base) || !equal(currentBasis(this.ledger, value), revision.basis)) {
      revision.blockedReason = proof.reason ?? '原撤回所依据的修订、运营或实际作用已变化。';
      return;
    }
    revision.status = 'withdrawn';
    delete revision.blockedReason;
    this.ledger.saveFact(value.ref.instanceId, { ...request, receipt: { ...request.receipt, state: 'consumed' } });
    this.#saveWithdrawalFact(value, revision, 'withdrawn');
  }

  async returnForCorrection(ref: DurableInstanceRef, input: DurableDocumentRevisionReturnInput, isCurrent: () => boolean): Promise<DurableResult<DurableDocumentRevision>> {
    const invalid = () => fail('document-revision-correction-stale', '退回须绑定当前本人审批卡、同一原修订及待批候选摘要。');
    const matches = (revision: StoredDocumentRevision) => revision.reviewDigest === input.digest && revision.candidate?.sha256 === input.candidateSha256
      && revisionBinding(revision, input.digest).requestId === input.requestId && revisionBinding(revision, input.digest).generation === input.generation;
    const repeated = (revision: StoredDocumentRevision) => {
      const prior = revision.correction;
      return revision.status === 'pending' && prior && equal(prior.retiredReview, { requestId: input.requestId, generation: input.generation, digest: input.digest })
        && prior.retiredCandidate.sha256 === input.candidateSha256 && prior.index === input.index && prior.requirementId === input.requirementId
        && prior.clause === input.clause && prior.reason === input.reason;
    };
    if (!Number.isSafeInteger(input.index) || input.index < 1 || typeof input.requirementId !== 'string' || !/^AC-\d+$/u.test(input.requirementId)
      || !validKey(input.clause) || input.clause !== input.clause.trim() || typeof input.reason !== 'string' || !input.reason.trim()
      || input.reason.length > 1024 || /[\x00-\x09\x0b-\x1f]/u.test(input.reason)) {
      return fail('document-revision-correction-target-invalid', '请提供明确的 A12b 条目序号、验收编号、完整纠正条款和退回原因。');
    }
    const active = this.#active(ref, input.revisionId);
    const revision = active?.revision;
    if (!active || !revision || !isCurrent()) return invalid();
    if (repeated(revision) && revisionCorrectionRecorded(this.ledger, active.value, revision)) return ok(revisionProjection(revision));
    const source = this.#returnSource(active.value, revision);
    if (!source || !matches(revision)) return invalid();
    try {
      const verified = await this.review(ref, revision.id, isCurrent);
      if (!verified.ok) return verified;
      const original = revision.original!;
      const text = this.#signedCorrectionOriginal(active.value, original);
      const originalBehavior = selectedBehavior(markdownHeader(text), input.index, input.requirementId);
      if (!originalBehavior || originalBehavior.includes(input.clause)) {
        return fail('document-revision-correction-target-invalid', '指定条目与已签发标准的 A12b 行不匹配，或已包含该纠正条款。');
      }
      const currentGit = await this.verifyResume(active.value);
      if (!currentGit.ok) return currentGit;
      return this.ledger.transaction(() => {
        const live = this.#active(ref, revision.id);
        const next = live?.revision;
        if (!live || !next || !isCurrent()) return invalid();
        if (repeated(next) && revisionCorrectionRecorded(this.ledger, live.value, next)) return ok(revisionProjection(next));
        if (!matches(next) || !equal(next, revision) || this.#returnSource(live.value, next)?.token !== source.token) return invalid();
        const retiredReview = revisionBinding(next, input.digest);
        const key = digest(stableJson([ref, next.id, next.origin, original, next.candidate, retiredReview,
          input.index, input.requirementId, input.clause, input.reason]));
        next.correction = { key, original, originalBehavior, index: input.index, requirementId: input.requirementId,
          clause: input.clause, reason: input.reason, retiredCandidate: next.candidate!, retiredReview,
          originalEffectKey: source.intent.key, originalTurnId: source.result!.result!.turnId as string, runtime: source.intent.expected!.runtime as string,
          requestedAt: new Date().toISOString(), authority: 'customer' };
        next.status = 'pending';
        delete next.candidate;
        delete next.updates;
        delete next.submittedBy;
        delete next.candidateInputDigest;
        delete next.reviewDigest;
        delete next.blockedReason;
        return this.#record(live.value, next);
      });
    } catch (error) { return fail('document-revision-correction-basis-stale', reasonOf(error)); }
  }

  async verifyCorrection(ref: DurableInstanceRef, revisionId: string, key: string): Promise<DurableResult<true>> {
    const active = this.#active(ref, revisionId);
    const revision = active?.revision;
    const stale = () => fail('document-revision-correction-stale', '纠正的原修订、签发标准或现行地址已变化。');
    if (!active || !revision || revision.status !== 'pending' || revision.correction?.key !== key
      || !revisionCorrectionRecorded(this.ledger, active.value, revision)) return stale();
    try {
      await this.#verifyBasis(active.value, revision);
      const git = await this.verifyResume(active.value);
      if (!git.ok) return git;
      const live = this.#active(ref, revisionId);
      return live?.revision && equal(live.revision, revision) && revisionCorrectionRecorded(this.ledger, live.value, live.revision) ? ok(true) : stale();
    } catch (error) { return fail('document-revision-correction-basis-stale', reasonOf(error)); }
  }

  async request(ref: DurableInstanceRef, input: { path: string; reason: string; source: Source }, isCurrent: () => boolean,
    authorizeChangedDocument?: AuthorizeChangedDocument) {
    const active = this.#active(ref);
    const parent = active && parentOf(active.value);
    const invalid = () => fail('document-revision-source', '只有当前已启用修订的 A11 运营回合可提出文件修订。');
    if (!active || !parent || !isCurrent() || !sourceOwnsTurn(this.ledger, active.value, parent.task, input.source)) return invalid();
    if (typeof input.path !== 'string' || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 4000) {
      return fail('document-revision-request-invalid', '提交项目相对路径与 1–4000 字的具体原因。');
    }
    const { value, revision } = active;
    const flow = value.graph?.flowId;
    const owner = flow && documentRevisionOwner(input.path, flow, value.graph?.expectedRoles ?? []);
    if (!owner) return fail('document-revision-owner', '文件不属于当前流程的固定内置角色归属。');
    const prior = value.graph?.documentRevisions?.find(item => item.origin.entry === value.entry && item.path === input.path && item.reason === input.reason.trim());
    if (prior) return ok(prior);
    if (revisionParksNode(value)) return fail('document-revision-busy', '已有需要办结的治理文件修订。');
    if (!idleForRevision(this.ledger, value, parent.task)) return fail('document-revision-busy', '先等待当前实施子任务回交并结算所有实际作用。');
    try {
      const basis = currentBasis(this.ledger, value);
      const original = basis.find(item => item.path === input.path);
      if (!original || basis.some(item => newer(original.path) === item.path && item.path !== original.path)) {
        return fail('document-revision-file', '只接受本流程实际已登记的生效文件。');
      }
      const bytes = await readRevisionProjectFile(value.projectRoot, original.path, MaxDocumentBytes);
      if (bytes && digest(bytes) !== original.sha256) return fail('document-revision-drift', '原文件与本流程已核验摘要不同，需要先处理漂移。');
      const candidate: StoredDocumentRevision = {
        id: 'rev-' + digest(stableJson([ref, value.entry, original, input.reason.trim()])).slice(0, 40),
        path: input.path, reason: input.reason.trim(), roleId: owner.role, status: 'pending', original, basis,
        origin: { stepId: value.stepId, entry: value.entry, attempt: value.attempt, taskId: parent.taskId }, requestedBy: input.source,
        missingOriginal: !bytes,
        task: { stage: owner.stage, roleId: owner.role, stageAttempt: value.attempt, executionAttempt: 1, parentTaskId: parent.taskId,
          taskId: 'dw-' + digest(stableJson([ref, value.entry, original, input.reason.trim(), owner.role])).slice(0, 30) },
      };
      await this.#verifyBasis(value, candidate);
      if (bytes && authorizeChangedDocument) {
        const cap = await authorizeChangedDocument({ value, original, task: parent.task,
          canRevise: !['intent', 'role', 'report'].includes(owner.kind) });
        if (!cap.ok) return cap;
      }
      return this.ledger.transaction(() => {
        const current = this.#active(ref);
        const assigned = current && parentOf(current.value);
        if (!current || !assigned || current.value.entry !== value.entry || current.value.stepId !== value.stepId
          || current.value.attempt !== value.attempt || !sameTask(assigned.task, parent.task) || !isCurrent()
          || !sourceOwnsTurn(this.ledger, current.value, parent.task, input.source)
          || !equal(currentBasis(this.ledger, current.value), basis)) return invalid();
        if (!equal(current.revision, revision) || revisionParksNode(current.value) || !idleForRevision(this.ledger, current.value, parent.task)) {
          return fail('document-revision-busy', '另一项实际派发或修订已受理。');
        }
        const items = current.value.graph!.documentRevisions ??= [];
        if (documentRevisionLimitReached(current.value)) return fail('document-revision-limit', '工作流修订次数已达到限制。');
        if (bytes) this.ledger.saveEvidence(ref.instanceId, original.sha256, bytes);
        items.push(candidate);
        return this.#record(current.value, candidate);
      });
    } catch (error) { return fail('document-revision-request-evidence', reasonOf(error)); }
  }

  async #bundle(value: StoredInstance, revision: StoredDocumentRevision, content: string): Promise<Bundle[]> {
    const original = revision.original!;
    const owner = documentRevisionOwner(original.path, value.graph!.flowId!, value.graph!.expectedRoles ?? [])!;
    const frozen = this.ledger.evidence(value.ref.instanceId, original.sha256);
    if (revision.missingOriginal) {
      const bytes = Buffer.from(content, 'utf8');
      if (digest(bytes) !== original.sha256) throw new Error('原文件缺失，当前入口只能恢复已经批准的同一摘要。');
      if (owner.kind === 'criteria') validateCriteriaRevision(this.ledger, value, original, content, original.path);
      return [{ original, candidate: original, bytes }];
    }
    if (!frozen || digest(frozen) !== original.sha256) throw new Error('缺少原审批的固定文件字节。');
    const old = frozen.toString('utf8');
    if (old === content || old === versionedText(content, original.path, original.path)) throw new Error('候选没有实际修改。');
    if (owner.kind === 'intent') throw new Error('产品意图变更会影响已批准的跨角色方案引用，须回到意图及方案确认。');
    if (owner.kind === 'role') throw new Error('任命角色文档需通过原三份角色文件一致性及激活门，当前单文件候选未生效。');
    if (owner.kind === 'report') throw new Error('既有验收报告绑定前一候选和判定，须在对应 A12b 独立验收重新生成。');
    const add = (ref: DurableEvidenceRef, text: string): Bundle => {
      const path = newer(ref.path);
      if (path === ref.path || versionOf(path) > 999999) throw new Error('文件缺少可分配的后继规范版本。');
      const bytes = Buffer.from(versionedText(text, ref.path, path), 'utf8');
      if (bytes.length > MaxDocumentBytes) throw new Error('生成的修订文档超过大小限制。');
      return { original: ref, candidate: { path, sha256: digest(bytes) }, bytes };
    };
    if (owner.kind !== 'criteria' && !sameHeader(old, content, value.graph!.flowId!)) {
      throw new Error('候选改变了正式结构或授权字段，须由原确认与核验节点处理。');
    }
    if (owner.kind === 'criteria') validateCriteriaRevision(this.ledger, value, original, content, original.path,
      [versionOf(original.path), versionOf(newer(original.path))]);
    const main = add(original, content);
    const changes = [main];
    if (owner.role === 'rapporteur') {
      const lookup = (kind: DocumentKind) => revision.basis.find(ref => documentRevisionOwner(ref.path, value.graph!.flowId!, [])?.kind === kind);
      const companion = async (kind: DocumentKind) => {
        const ref = lookup(kind);
        if (!ref) throw new Error('缺少已批准的同属主关联文档：' + kind);
        const bytes = await readRevisionProjectFile(value.projectRoot, ref.path, MaxDocumentBytes);
        if (!bytes || digest(bytes) !== ref.sha256) throw new Error('关联文档已漂移：' + ref.path);
        const text = changes.reduce((body, change) => {
          if (kind !== 'roster') return body.replaceAll(change.original.path, change.candidate.path);
          // The roster's module snapshot is part of the already approved authority. Advance top-level document references only.
          const old = change.original.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const field = new RegExp(`^(proposal|architecture|modulesDoc):([ \\t]*)(["']?)${old}\\3([ \\t]*)(?=\\r?$)`, 'm');
          return body.replace(field, (_original, key, indent, quote, tail) => `${key}:${indent}${quote}${change.candidate.path}${quote}${tail}`);
        }, bytes.toString('utf8'));
        changes.push(add(ref, text));
      };
      if (owner.kind === 'proposal') await companion('architecture');
      if (owner.kind !== 'roster') await companion('roster');
      await compatibleRoster(value, changes);
    } else if (owner.kind === 'team') {
      const roster = await compatibleRoster(value, []);
      const header = markdownHeader(old)?.values;
      const modulesRef = header?.modules as DurableEvidenceRef | undefined;
      const rosterRef = header?.roster as DurableEvidenceRef | undefined;
      if (!modulesRef || !rosterRef) throw new Error('团队计划缺原有正式模块与名单引用。');
      const expectedRoster = { path: roster.path, sha256: roster.sha256 };
      const effectiveModules = effectiveRevisionEvidence(value, modulesRef);
      if (!equal(effectiveRevisionEvidence(value, rosterRef), expectedRoster) || !revision.basis.some(ref => equal(ref, effectiveModules)
        && documentRevisionOwner(ref.path, value.graph!.flowId!, [])?.kind === 'modules')) {
        throw new Error('团队计划引用须关联已批准的当前模块与名单依据。');
      }
      for (const ref of [modulesRef, rosterRef]) {
        const bytes = await readRevisionProjectFile(value.projectRoot, ref.path, MaxDocumentBytes);
        if (!bytes || digest(bytes) !== ref.sha256) throw new Error('团队计划引用的原始文件与摘要不匹配：' + ref.path);
      }
      const parsed = parseTeamPlan(main.bytes.toString('utf8'), { flowId: value.graph!.flowId!, version: versionOf(main.candidate.path),
        modules: modulesRef, roster: rosterRef, rosterFacts: roster.roster });
      if (!parsed.ok) throw new Error(parsed.reason);
      const scope = parsed.plan.roleRows.map(({ roleId, writesets }) => ({ roleId, paths: writesets }));
      if (!equal(scope, value.graph?.writeSets)) throw new Error('候选团队计划写集与本节点已批准的有效写集不一致。');
    }
    if (owner.kind === 'criteria') validateCriteriaRevision(this.ledger, value, original, main.bytes.toString('utf8'), main.candidate.path);
    const pathSet = new Set<string>();
    for (const doc of changes) {
      if (pathSet.has(doc.candidate.path) || await readRevisionProjectFile(value.projectRoot, doc.candidate.path, MaxDocumentBytes)) {
        throw new Error('规范后继版本已经存在：' + doc.candidate.path);
      }
      pathSet.add(doc.candidate.path);
    }
    return changes;
  }

  async #rememberBehaviorLengthRepair(ref: DurableInstanceRef, input: Submission, isCurrent: () => boolean,
    historical?: DurableRevisionHistoricalLengthRejection): Promise<DurableResult<DurableDocumentRevision>> {
    const invalid = () => fail('document-revision-behavior-length-source', '缺少同一修订的原通用重提、真实超长草案和原拒绝回执。');
    const active = this.#active(ref, input.revisionId);
    const revision = active?.revision;
    const original = active && revision && behaviorLengthRepairSource(this.ledger, active.value, revision);
    if (!active || !revision || !original || !isCurrent() || input.source.roleId !== revision.roleId
      || input.source.parentTaskId !== revision.task.taskId || input.source.originId !== original.turnId
      || this.ledger.effect(ref.instanceId, revisionBehaviorLengthRetryModelPrefix + revision.id)) return invalid();
    try {
      const header = markdownHeader(input.content);
      const diagnostics = revisionBehaviorLengthIssues(header?.values.verificationRequirements);
      if (!header || !diagnostics.length) return invalid();
      if (historical) {
        const result = typeof historical.rejectionText === 'string' ? historical.rejectionText.trim()
          .replace(/^submit_document_revision：document-revision-candidate-evidence · /u, '') : '';
        if (!validKey(historical.nativeSessionId) || !validKey(historical.toolUseId) || historical.runtime !== original.runtime
          || !hashValid(historical.deliveryInputDigest) || historical.deliveryInputDigest !== original.generic.intent.expected?.inputDigest
          || !['独立审计项须明确实际行为、允许的来源及需核对的交付文件。', '修订后的标准须明确实际可核验职责与证据。',
            revisionBehaviorLengthMessage(diagnostics)].includes(result)) return invalid();
      }
      const diagnosticValues = structuredClone(header.values);
      const rows = diagnosticValues.verificationRequirements as { behavior?: string }[];
      const originalBehaviors = diagnostics.map(({ index }) => ({ index, behavior: rows[index - 1]!.behavior! }));
      for (const issue of diagnostics) rows[issue.index - 1]!.behavior = 'Behavior length diagnostic for requirement ' + issue.index;
      await this.#verifyBasis(active.value, revision);
      // Recheck the rest of the actual rejected draft with the ordinary gate. It must be repairable through these fields alone.
      await this.#bundle(active.value, revision, '---\n' + stringify(diagnosticValues, { lineWidth: 0 }) + '---\n' + header.textAfter);
      const bytes = Buffer.from(stableJson({ content: input.content, originalBehaviors }));
      const sha256 = digest(bytes);
      const draft = { path: 'ans-evidence/' + sha256, sha256 };
      const key = 'document-revision-behavior-length-rejected:' + digest(stableJson([ref, revision.id, original.scopeDigest,
        original.turnId, original.runtime, draft, diagnostics]));
      const repair: DurableRevisionBehaviorLengthRepair = { key, scopeDigest: original.scopeDigest,
        turnId: original.turnId, runtime: original.runtime, draft, diagnostics };
      return this.ledger.transaction(() => {
        const latest = this.#active(ref, revision.id);
        const pending = latest?.revision;
        const current = latest && pending && behaviorLengthRepairSource(this.ledger, latest.value, pending);
        if (!latest || !pending || !current || !isCurrent() || current.scopeDigest !== original.scopeDigest
          || current.turnId !== original.turnId || current.generic.token !== original.generic.token
          || this.ledger.effect(ref.instanceId, revisionBehaviorLengthRetryModelPrefix + revision.id)) return invalid();
        const existing = behaviorLengthRepairFact(this.ledger, latest.value, pending);
        if (existing?.behaviorLengthRepair?.key === key) return ok(revisionProjection(pending));
        if (historical && existing) return invalid();
        const fact: DurableFact = { kind: 'document-revision', source: 'host', key, state: pending.status,
          stepId: revision.origin.stepId, attempt: revision.origin.attempt, revisionId: revision.id, behaviorLengthRepair: repair,
          ...(historical ? { historicalLengthRejection: historical } : {}) };
        this.ledger.saveEvidence(ref.instanceId, sha256, bytes);
        this.ledger.saveFact(ref.instanceId, storedFact(fact, { key, state: 'consumed' }));
        pending.behaviorLengthRepair = repair;
        this.ledger.save(latest.value);
        return ok(revisionProjection(pending));
      });
    } catch { return invalid(); }
  }

  async submit(ref: DurableInstanceRef, input: Submission, isCurrent: () => boolean,
    historical?: DurableRevisionHistoricalLengthRejection) {
    const active = this.#active(ref, input.revisionId);
    const revision = active?.revision;
    if (typeof input.content !== 'string' || !input.content.trim() || Buffer.byteLength(input.content) > MaxDocumentBytes || input.content.includes('\0')) {
      return fail('document-revision-candidate-invalid', '修订须回交有界的完整 UTF-8 文件内容。');
    }
    if (historical) return this.#rememberBehaviorLengthRepair(ref, input, isCurrent, historical);
    if (!active || !revision || !isCurrent() || !revisionCandidateSource(this.ledger, active.value, revision, input.source))
      return fail('document-revision-candidate-source', '当前回合不持有实际内置角色修订任务。');
    if (!revisionAwaitsCandidate(this.ledger, active.value, revision, input.source)) {
      return equal(revision.submittedBy, input.source) && revision.candidateInputDigest === digest(input.content) ? ok(documentRevisionProjection(active.value)!)
        : fail('document-revision-candidate-state', '本修订不再接受候选。');
    }
    let bundle: Bundle[];
    try {
      await this.#verifyBasis(active.value, revision);
      let candidate = input.content;
      if (revision.correction) {
        const proof = revision.correction;
        const verified = await this.verifyResume(active.value);
        if (!verified.ok) return verified;
        const original = this.#signedCorrectionOriginal(active.value, proof.original);
        const edited = input.content.trimStart().startsWith('{') ? behaviorLengthCandidate(original, input.content, [proof]) : undefined;
        if (!edited) return fail('document-revision-correction-input-invalid', '只接受本次批准条目的单项 behaviorEdits。');
        correctionBehavior(original, edited, proof);
        candidate = edited;
      } else if (revisionModelEffect(this.ledger, active.value, revision, revisionBehaviorLengthRetryModelPrefix + revision.id)) {
        const original = behaviorLengthRepairDraft(this.ledger, active.value, revision);
        const repair = revision.behaviorLengthRepair;
        const edited = original && repair && behaviorLengthCandidate(original, input.content, repair.diagnostics);
        if (!original || !repair || !edited) return fail('document-revision-behavior-length-drift', '请仅提交明确报错条目的序号和缩短后的 behavior。');
        const overlong = revisionBehaviorLengthIssues(markdownHeader(edited)?.values.verificationRequirements);
        if (overlong.length) throw new RevisionBehaviorLengthError(revisionBehaviorLengthMessage(overlong));
        const problem = behaviorLengthProblem(original, edited, repair.diagnostics);
        if (problem) return fail('document-revision-behavior-length-drift', problem);
        candidate = edited;
      }
      bundle = await this.#bundle(active.value, revision, candidate);
    } catch (error) {
      if (error instanceof RevisionBehaviorLengthError) await this.#rememberBehaviorLengthRepair(ref, input, isCurrent);
      return fail('document-revision-candidate-evidence', reasonOf(error));
    }
    return this.ledger.transaction(() => {
      const latest = this.#active(ref, revision.id);
      const draft = latest?.revision;
      if (!latest || !draft || !revisionAwaitsCandidate(this.ledger, latest.value, draft, input.source) || !equal(draft, revision) || !isCurrent()
        || !revisionCandidateSource(this.ledger, latest.value, draft, input.source)) {
        return fail('document-revision-candidate-stale', '实际修订回合或有效依据在处理期间已变化。');
      }
      for (const doc of bundle) this.ledger.saveEvidence(ref.instanceId, doc.candidate.sha256, doc.bytes);
      draft.updates = bundle.map(({ original, candidate }) => ({ original, candidate }));
      draft.candidate = bundle[0]!.candidate;
      draft.submittedBy = input.source;
      draft.candidateInputDigest = digest(input.content);
      draft.status = draft.missingOriginal ? 'ready' : 'awaiting-approval';
      delete draft.blockedReason;
      draft.reviewDigest = digest(stableJson([ref, draft.id, draft.origin, draft.basis, draft.updates, ...(draft.correction ? [draft.correction.key] : [])]));
      return this.#record(latest.value, draft);
    });
  }

  #reviewBehaviorLength(value: StoredInstance, revision: StoredDocumentRevision, candidateContent: string) {
    const effect = revisionModelEffect(this.ledger, value, revision, revisionBehaviorLengthRetryModelPrefix + revision.id);
    if (effect?.state !== 'succeeded' || effect.result?.result?.turnId !== revision.submittedBy?.originId) return;
    const original = behaviorLengthRepairDraft(this.ledger, value, revision);
    const repair = revision.behaviorLengthRepair;
    if (!original || !repair) throw new Error('超长修订的受信原草案缺失或已变化。');
    const changes = behaviorLengthChanges(markdownHeader(original)?.values.verificationRequirements,
      markdownHeader(candidateContent)?.values.verificationRequirements, repair.diagnostics);
    const problem = behaviorChangeProblems(changes, repair.diagnostics);
    if (problem) throw new Error(problem);
    return changes;
  }

  #reviewCorrection(value: StoredInstance, revision: StoredDocumentRevision, candidateContent: string) {
    const proof = revision.correction;
    if (!proof) return;
    if (!revision.candidate || !revision.submittedBy || !revisionCandidateSource(this.ledger, value, revision, revision.submittedBy)) {
      throw new Error('纠正候选缺少同一原修订的新正式回合和审批依据。');
    }
    const original = this.#signedCorrectionOriginal(value, proof.original);
    const candidateBehavior = correctionBehavior(original, candidateContent, proof);
    const edit = JSON.stringify({ behaviorEdits: [{ index: proof.index, behavior: candidateBehavior }] });
    const expected = behaviorLengthCandidate(original, edit, [proof]);
    if (!expected || versionedText(expected, proof.original.path, revision.candidate.path) !== candidateContent) {
      throw new Error('纠正候选必须沿用已签发原件及其余 YAML 和 Markdown 字节。');
    }
    return { ...proof, candidateBehavior };
  }

  async review(ref: DurableInstanceRef, id: string, isCurrent = () => true): Promise<DurableResult<DurableDocumentRevisionReview>> {
    const stale = () => fail('document-revision-decision-stale', '原修订决定的应用来源或委托已变化。');
    const active = this.#active(ref, id);
    const revision = active?.revision;
    if (!active || revision?.status !== 'awaiting-approval' || !revision.reviewDigest || !revision.updates?.length) {
      return fail('document-revision-review-unavailable', '没有等待本人确认的当前候选。');
    }
    try {
      await this.#verifyBasis(active.value, revision);
      if (!isCurrent()) return stale();
      const previews = [];
      for (const item of revision.updates) {
        const bytes = this.ledger.evidence(ref.instanceId, item.candidate.sha256);
        if (!bytes || digest(bytes) !== item.candidate.sha256) throw new Error('候选证据缺失或已变化。');
        if (await readRevisionProjectFile(active.value.projectRoot, item.candidate.path, MaxDocumentBytes)) {
          throw new Error('候选版本路径提前被占用：' + item.candidate.path);
        }
        if (!isCurrent()) return stale();
        previews.push({ ...item, content: bytes.toString('utf8') });
      }
      const candidateContent = previews[0]!.content;
      const changes = this.#reviewBehaviorLength(active.value, revision, candidateContent);
      const correction = this.#reviewCorrection(active.value, revision, candidateContent);
      const withdrawal = this.#withdrawSource(active.value, revision);
      return ok({ ...revisionBinding(revision, revision.reviewDigest), originalContent: revision.original
        && this.ledger.evidence(ref.instanceId, revision.original.sha256)?.toString('utf8'), candidateContent,
        documents: revision.updates.map(item => item.candidate), previews, ...(changes ? { behaviorLengthChanges: changes } : {}),
        ...(this.#returnSource(active.value, revision) && revision.candidate ? { returnForCorrection: { candidateSha256: revision.candidate.sha256 } } : {}),
        ...(withdrawal ? { withdrawDraft: { candidateSha256: withdrawal.candidate.sha256, standardSha256: withdrawal.standard.sha256 } } : {}),
        ...(correction ? { correction } : {}) });
    } catch (error) { return fail('document-revision-review-drift', reasonOf(error)); }
  }

  async decide(ref: DurableInstanceRef, input: DurableDocumentRevisionDecisionInput, isCurrent?: () => boolean) {
    const provenance = input.provenance ?? { source: 'customer' };
    if (!isCurrent?.() || input.authority !== provenance.source || !['approve', 'reject'].includes(input.decision)) {
      return fail('document-revision-decision-authority', '修订决定须来自当前桌面确认卡的有权来源。');
    }
    const matches = (revision: StoredDocumentRevision) => {
      const binding = revisionBinding(revision, input.digest);
      return revision.reviewDigest === input.digest
        && (input.requestId === undefined || input.requestId === binding.requestId)
        && (input.generation === undefined || input.generation === binding.generation)
        && decisionProvenanceMatches(provenance.source, provenance, binding);
    };
    const replay = (revision: StoredDocumentRevision) => {
      const recorded = revisionApproval(revision);
      if (!recorded) return;
      return recorded.decision === input.decision && recorded.digest === input.digest && equal(recorded.provenance, provenance)
        ? ok(revisionProjection(revision))
        : fail('document-revision-decision-conflict', '同一修订已记录其他决定。');
    };
    const previous = this.find(ref)?.graph?.documentRevisions?.find(item => item.id === input.revisionId);
    if (!previous || !matches(previous)) return fail('document-revision-decision-stale', '决定未匹配当前候选、请求或代次。');
    const recorded = replay(previous);
    if (recorded) return recorded;
    const checked = await this.review(ref, input.revisionId, isCurrent);
    if (!checked.ok) return checked;
    return this.ledger.transaction(() => {
      const latest = this.#active(ref, input.revisionId);
      const revision = latest?.revision;
      if (!latest || !revision || !matches(revision) || !isCurrent()) {
        return fail('document-revision-decision-stale', '当前候选、确认卡或发出来源已更新。');
      }
      const saved = replay(revision);
      if (saved) return saved;
      if (revision.status !== 'awaiting-approval' || !equal(revision, previous) || checked.value.digest !== input.digest) {
        return fail('document-revision-decision-stale', '当前候选、确认卡或发出来源已更新。');
      }
      revision.approval = { ...revisionBinding(revision, input.digest), provenance, decision: input.decision, at: new Date().toISOString() };
      if (input.decision === 'reject') return this.#blocked(latest.value, revision, '修订被拒绝。旧批准仍有效，原节点等待处理该缺项。');
      revision.status = 'ready';
      return this.#record(latest.value, revision);
    });
  }

  fail(ref: DurableInstanceRef, input: { revisionId: string; reason: string; turnId?: string }) {
    return this.ledger.transaction(() => {
      const active = this.#active(ref, input.revisionId);
      const revision = active?.revision;
      if (!active || revision?.status !== 'pending' || !input.reason.trim())
        return fail('document-revision-failure-source', '修订失败未绑定真实的原派发或实际回合。');
      const original = revisionModelEffect(this.ledger, active.value, revision, 'model:' + revision.task.taskId);
      const reviewOnly = reviewOnlyCriteriaRevision(this.ledger, active.value, revision);
      const correction = revision.correction && revisionModelEffect(this.ledger, active.value, revision, documentRevisionCorrectionModelKey(revision.correction.key));
      const retry = correction || reviewOnly && (revisionModelEffect(this.ledger, active.value, revision, revisionBehaviorLengthRetryModelPrefix + revision.id)
        ?? revisionModelEffect(this.ledger, active.value, revision, revisionFormatRetryModelPrefix + revision.id));
      const effect = retry || original;
      if (revision.correction && !correction || reviewOnly && original?.state === 'succeeded' && !retry
        || !(effect?.state === 'succeeded' && !!input.turnId && effect.result?.result?.turnId === input.turnId
          || retry && retry.state === 'unknown' && effect?.result?.result?.turnId === input.turnId
          || (effect === undefined || effect.state === 'not-started') && !input.turnId)) {
        return fail('document-revision-failure-source', '修订失败未绑定真实的原派发或实际回合。');
      }
      return this.#blocked(active.value, revision, input.reason.slice(0, 1000));
    });
  }

  resume(ref: DurableInstanceRef) {
    const pending = this.#inFlight.get(ref.instanceId);
    if (pending) return pending;
    const result = this.#apply(ref).finally(() => this.#inFlight.delete(ref.instanceId));
    this.#inFlight.set(ref.instanceId, result);
    return result;
  }

  async #apply(ref: DurableInstanceRef): Promise<DurableResult<DurableDocumentRevision>> {
    const active = this.#active(ref);
    const revision = active?.revision;
    const approval = revision && revisionApproval(revision);
    const binding = revision && approval && revisionBinding(revision, approval.digest);
    if (!active || !revision?.updates?.length || !['ready', 'applying'].includes(revision.status)
      || !revision.missingOriginal && (!approval || !binding || approval.decision !== 'approve' || approval.digest !== revision.reviewDigest
        || approval.requestId !== binding.requestId || approval.generation !== binding.generation
        || !decisionProvenanceMatches(approval.provenance.source, approval.provenance, binding))) {
      return fail('document-revision-apply-state', '当前治理文件修订没有有效批准或待核对结果。');
    }
    try {
      await this.#verifyBasis(active.value, revision, revision.status === 'applying' ? 'applying' : 'waiting');
      if (!revision.missingOriginal) {
        const verified = await this.verifyResume(active.value);
        if (!verified.ok) throw new Error(verified.message);
      }
      const claim = this.ledger.transaction(() => {
        const live = this.#active(ref, revision.id);
        if (!live?.revision || !equal(live.revision, revision)) return false;
        live.revision.status = 'applying';
        this.#record(live.value, live.revision);
        return true;
      });
      if (!claim) return fail('document-revision-apply-stale', '候选或本人决定已变化。');
      for (const update of revision.updates) {
        const bytes = this.ledger.evidence(ref.instanceId, update.candidate.sha256);
        if (!bytes || digest(bytes) !== update.candidate.sha256) throw new Error('候选存档与本人确认的摘要不一致。');
        if (equal(update.candidate, revision.candidate)) {
          const content = bytes.toString('utf8');
          this.#reviewBehaviorLength(active.value, revision, content);
          this.#reviewCorrection(active.value, revision, content);
        }
        if (revision.task.stage === 'A12a') validateCriteriaRevision(this.ledger, active.value, update.original,
          bytes.toString('utf8'), update.candidate.path);
        await publishRevisionProjectFile(active.value.projectRoot, update.candidate.path, bytes, revision.status === 'applying');
      }
      await this.#verifyBasis(active.value, revision, 'completed');
      for (const update of revision.updates) {
        const bytes = await readRevisionProjectFile(active.value.projectRoot, update.candidate.path, MaxDocumentBytes);
        if (!bytes || digest(bytes) !== update.candidate.sha256) throw new Error('落盘的修订版本或摘要不完整：' + update.candidate.path);
      }
      const verified = await this.verifyResume(active.value);
      if (!verified.ok) throw new Error(verified.message);
      const rosterUpdate = revision.updates.find(change => equal(change.original, active.value.graph?.proposalRoster)
        && !equal(change.original, change.candidate));
      if (rosterUpdate) {
        const roster = await loadLatestRoster({ projectRoot: active.value.projectRoot, flowId: active.value.graph!.flowId!,
          evidenceCollectorRoleId: evidenceAuditConfiguration(active.value)?.collectorRoleId });
        if (!roster.ok || !equal({ path: roster.path, sha256: roster.sha256 }, rosterUpdate.candidate)) {
          throw new Error(roster.ok ? '实际生效名单没有绑定已确认的修订版本。' : roster.reason);
        }
      }
      return this.ledger.transaction(() => {
        const live = this.#active(ref, revision.id);
        const current = live?.revision;
        if (!live || current?.status !== 'applying' || current.reviewDigest !== revision.reviewDigest || !parentOf(live.value)
          || !equal(current.updates, revision.updates)) return fail('document-revision-apply-stale', '修订或原运营父任务已变化，须核对实际落盘。');
        const graph = live.value.graph!;
        if (rosterUpdate) graph.proposalRoster = rosterUpdate.candidate;
        for (const task of graph.tasks) {
          if (task.roleId !== 'verifier' || task.outcome !== 'accepted') continue;
          task.documents = task.documents?.map(doc => revision.updates!.find(change => equal(doc, change.original))?.candidate ?? doc);
        }
        current.status = 'resumed';
        delete current.blockedReason;
        return this.#record(live.value, current);
      });
    } catch (error) {
      return this.ledger.transaction(() => {
        const live = this.#active(ref, revision.id);
        if (!live?.revision || !['ready', 'applying'].includes(live.revision.status)) {
          return fail('document-revision-apply-stale', '原实例或候选已变化，待核对实际文件。');
        }
        return this.#blocked(live.value, live.revision, reasonOf(error));
      });
    }
  }
}
