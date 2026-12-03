import type {
  DurableA11Disposition, DurableAssessmentDisposition, DurableBlockedRoutingProjection, DurableCapability, DurableCapabilityEvent, DurableEvidenceRef, DurableFact, DurableFactReceipt, DurableGraphCard,
  DurableAcceptancePreparationRework, DurableImplementationAggregate, DurableImplementationItem,
  DurableEvidenceAuditBasis, DurableEvidenceAuditProjection, DurableEvidenceAuditRecord, DurableEvidenceCollectionMissing,
  DurableEvidenceCollectionHandback, DurableEvidenceCollectionHandbackBinding, DurableRejectEvidenceCollectionReportInput,
  DurableEffectIntent, DurableEvidenceCollectionReverification, DurableEvidenceFormalRecovery, DurableEvidenceFormalRecoveryBinding,
  DurableVerificationRequirement, DurableAcceptedMissingEvidenceRow, DurableAcceptMissingEvidenceInput, DurableMissingEvidenceDecisionCard, DurableMissingEvidenceRow,
  DurableExecutionContractBaselinePermit, DurableExecutionContractIntegrationRequest, DurableExecutionContractProjection, DurableExecutionContractReferral,
  DurableExecutionContractWorkerRequest, DurableInstanceRef, DurablePendingTask,
  DurableResult, DurableStandardRework, DurableTaskBinding,
} from '../../model/durable-workflow.ts';
import type { RuntimeReportSnapshotV1 } from '../../model/runtime.ts';
import { evidenceFormalRecoveryModelKey, evidenceHandbackModelKey } from '../../model/durable-workflow.ts';
import type { DurableLedger, StoredFact, StoredInstance } from '../../provider/durable-workflow/public.ts';
import { digest, stableJson } from '../../provider/durable-workflow/public.ts';
import { INTENT_DECISION_REQUIREMENTS_AUTHORING, proposalDecisionAnswers, proposalDecisionChoiceId, proposalDecisionValuesValid } from '../../common/编排/workflow-preconditions.ts';
import { capabilities, workflowTaskRoles } from './capabilities.ts';
import { assessmentBasis, privateRecoveryVerificationMatches, recoveryBudget, recoveryCommandConfirms, recoveryInstallKey, recoveryMissing, recoveryOwners, recoveryTasks, recoveryVisitsKey,
  validMissingEvidence } from './acceptance-environment.ts';
import { acceptancePreparationEffectIdentity, acceptancePreparationEnabled, acceptancePreparationObservation, acceptancePreparationPermit,
  acceptancePreparationReworkStep, acceptanceWorkspaceProjection, isPreparationBlocker } from './acceptance-workspace.ts';
import { a11DispositionProjection, a11IsolatedRetestAvailable, a11OperationsWakeModelKey, a11RecoveryEffectKey, a11ResumeModelKey, blockedRoutingEnabled, blockedRoutingProjection,
  blockedScopeReplyFactKey, blockedScopeReplyModelPrefix, citesImplementationTest, currentVerificationPlan, implementationTestMatches,
  claimsHistoricalNodeTestScope, collectHistoricalNodeTestScope, commandCaseSourcesOverlap, commandEvidenceClaim, historicalBundledNodeMajor, historicalNodeTestScope,
  implementationCoverage, implementationTestRulesText, implementationWorkOrder, missingImplementationTests, newBlockedScopeReply,
  currentEvidenceAuditScope, newEvidenceAuditScope, observedCommandCase, readCommandObservation, replaceableEvidenceScope, verificationBehaviorGroups,
  scopeGovernanceDigest, verificationCapabilitiesValid, workOrderText } from './blocked-routing.ts';
import { requiresEffectResolution } from './effects.ts';
import { b2EvidenceDecisionProjection, currentProposalDecision, proposalDecisionTaskText, storedFact } from './facts.ts';
import { currentDocumentRevision, documentRevisionLimitReached, effectiveRevisionEvidence, revisionParksNode } from './document-revision.ts';
import { activeAction, applyStep, assessmentDispositionEnabled, changeStep, decisionProvenanceMatches, engineExecutionId, equal, evidenceAuditConfiguration, fail, hashValid, liveEffect, oidValid, ok, proposalQuestionGroupsEnabled, safePath, sameInstance, sameTask, validKey, workflowOwnsDispatch } from './rules.ts';
import type { ActivityInput, ActivityOutcome } from './rules.ts';
import { readExecutionContractRequirement } from './activation.ts';
import { deriveExecutionContract } from './execution-contract.ts';

const preparations = ['product-prepare', 'planning-prepare', 'personnel-prepare'] as const;
const legacyActions = new Set<DurableCapability>([
  'b1-impact-readonly', 'b1-open-followup-attempt', 'accept-b3-advance-with-b2-scope', 'b3-implement-and-accept',
  'b4-customer-merge-main', 'customer-publish', 'readonly-report', 'wait-for-review',
]);
const cardKinds = { 'confirm-intent': 'intent-confirm', 'confirm-proposal': 'proposal', 'confirm-appointment': 'appointment' } as const;
const evidencePath = (ref: DurableEvidenceRef) => hashValid(ref.sha256) && (safePath(ref.path)
  || /^角色卡\/[a-z0-9][a-z0-9-]*\/(?:role-card\.md|boundary\.(?:yaml|md))$/.test(ref.path));

export function executionContractRoleEffectKey(approvalKey: string, roleId: string): string {
  return 'execution-contract-role:' + digest(stableJson([approvalKey, roleId]));
}

export function executionContractPlannerTurn(ledger: DurableLedger, value: StoredInstance, task: DurableTaskBinding, originId: string): boolean {
  const assigned = value.graph?.tasks.find(row => row.stepId === value.stepId && row.attempt === value.attempt
    && row.capability === 'author-execution-contract' && sameTask(row.task, task));
  const delivery = ledger.effect(value.ref.instanceId, 'model:' + task.taskId);
  return value.definition.schema === 2 && !!value.definition.executionContract && value.status === 'waiting' && value.engine === 'healthy'
    && activeAction(value) === 'author-execution-contract' && task.roleId === 'chief' && assigned?.state === 'pending' && !assigned.outcome
    && validKey(originId) && delivery?.state === 'succeeded' && delivery.intent.kind === 'model-send'
    && delivery.intent.stepId === value.stepId && delivery.intent.attempt === value.attempt
    && sameTask(delivery.intent.task, task) && delivery.intent.expected?.roleId === 'chief'
    && delivery.intent.expected.runtime === value.metadata.runtime && delivery.result?.result?.turnId === originId
    && (delivery.executionId ?? value.ref.instanceId) === engineExecutionId(value);
}

export function executionContractAuthorRejectionKey(task: DurableTaskBinding, retryable: boolean): string {
  return 'execution-contract-author-rejected:' + task.taskId + (retryable ? ':format' : ':blocked');
}

export function executionContractAuthorRejection(ledger: DurableLedger, value: StoredInstance, task: DurableTaskBinding, turnId: string) {
  for (const retryable of [false, true]) {
    const key = executionContractAuthorRejectionKey(task, retryable);
    const row = ledger.fact(value.ref.instanceId, key);
    const event = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event : undefined;
    if (event?.input.kind === 'execution-contract-author-rejected' && sameTask(event.input.task, task)
      && event.source.roleId === 'chief' && event.source.originId === turnId && event.source.parentTaskId === value.ref.instanceId
      && event.stepId === value.stepId && event.attempt === value.attempt && event.flowId === value.graph?.flowId) {
      return { key, diagnostic: event.input.diagnostic };
    }
  }
}

function executionContractReferral(ledger: DurableLedger, value: StoredInstance): DurableExecutionContractReferral | undefined {
  const id = value.ref.instanceId;
  const previous = (proof: string) => {
    const key = value.graph?.proofs[proof];
    const row = key ? ledger.fact(id, key) : undefined;
    return row?.receipt.state === 'consumed' && row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  };
  const original = previous('execution-contract-prior-submission');
  const approval = previous('execution-contract-prior-approval');
  const record = previous('execution-contract-referral');
  if (original?.kind !== 'execution-contract-submitted' || approval?.kind !== 'execution-contract-decided' || approval.decision !== 'approve'
    || record?.kind !== 'assessment-disposition-recorded' || record.disposition.kind !== 'scope' || !record.disposition.requirements?.length) return;
  const { artifact, contractSha256 } = original;
  const { basis, reportDocument, requirements, reason } = record.disposition;
  const originalBytes = ledger.evidence(id, artifact.sha256);
  const reportBytes = ledger.evidence(id, reportDocument.sha256);
  if (!originalBytes || digest(originalBytes) !== contractSha256 || artifact.sha256 !== contractSha256
    || !reportBytes || digest(reportBytes) !== reportDocument.sha256 || basis.candidateOid !== value.graph?.proofs.implementationTip
    || !requirements.every(requirement => original.contract.acceptance.some(row => row.id === requirement))) return;
  return { previousArtifact: artifact, previousContractSha256: contractSha256, previousApprovalDigest: approval.digest,
    candidateOid: basis.candidateOid, reportDocument, requirements, reason };
}

export function executionContractProjection(ledger: DurableLedger, value: StoredInstance): DurableExecutionContractProjection | undefined {
  if (value.definition.schema !== 2 || !value.definition.executionContract || !value.graph) return;
  const requirement = readExecutionContractRequirement(value.metadata);
  if (!requirement) return;
  const id = value.ref.instanceId;
  const graph = value.graph;
  const submissionKey = graph.proofs['execution-contract-submitted'];
  const source = submissionKey ? ledger.fact(id, submissionKey) : undefined;
  const submission = source?.receipt.state === 'consumed' && source.fact.kind === 'capability-event' ? source.fact.event : undefined;
  const draft = submission?.input.kind === 'execution-contract-submitted' && submission.input;
  const artifact = draft && ledger.evidence(id, draft.artifact.sha256);
  const currentDraft = draft && artifact && draft.inputDigest === requirement.digest && digest(artifact) === draft.artifact.sha256
    && draft.artifact.sha256 === draft.contractSha256 && artifact.toString('utf8') === stableJson(draft.contract) ? draft : undefined;
  const referral = executionContractReferral(ledger, value);
  const review = currentDraft && submission ? {
    requestId: 'execution-contract-card:' + digest(stableJson([value.ref, submission.key])),
    generation: submission.attempt,
    digest: digest(stableJson([value.ref, value.projectRoot, requirement.inputId, requirement.digest,
      submission.key, submission.attempt, currentDraft.contractSha256, currentDraft.capabilities, ...(referral ? [referral] : [])])),
    artifact: currentDraft.artifact, contract: currentDraft.contract, contractSha256: currentDraft.contractSha256,
    generated: deriveExecutionContract(currentDraft.contract),
  } : undefined;
  const approvalKey = graph.proofs['execution-contract-approved'];
  const approval = approvalKey ? ledger.fact(id, approvalKey) : undefined;
  const decided = approval?.receipt.state === 'consumed' && approval.fact.kind === 'capability-event' && approval.fact.event.input.kind === 'execution-contract-decided'
    && approval.fact.event.input.decision === 'approve' && approval.fact.event.input.digest === review?.digest;
  const preparation = decided && graph.proofs['roles-active'] ? ledger.fact(id, graph.proofs['roles-active']) : undefined;
  const roles = preparation?.receipt.state === 'consumed' && preparation.fact.kind === 'capability-event'
    && preparation.fact.event.input.kind === 'execution-contract-roles-prepared' && preparation.fact.event.input.approvalKey === approvalKey
    ? preparation.fact.event.input.roles : undefined;
  const action = activeAction(value);
  const state = value.status === 'blocked' ? 'blocked' : value.status === 'stopped' ? 'rejected' : roles ? 'ready'
    : decided ? action === 'provision-execution-contract-roles' ? 'provisioning' : 'approved'
    : review && action === 'confirm-execution-contract' ? 'awaiting-approval' : 'planning';
  const plannerTask = action === 'author-execution-contract' ? graph.tasks.find(task => task.capability === action
    && task.stepId === value.stepId && task.attempt === value.attempt)?.task : undefined;
  const retryKey = graph.proofs['execution-contract-format-retry'];
  const retry = action === 'author-execution-contract' && retryKey ? ledger.fact(id, retryKey) : undefined;
  const diagnostic = retry?.receipt.state === 'consumed' && retry.fact.kind === 'capability-event'
    && retry.fact.event.input.kind === 'execution-contract-author-rejected' ? retry.fact.event.input.diagnostic : undefined;
  const retryBytes = diagnostic?.draft && ledger.evidence(id, diagnostic.draft.sha256);
  return { profile: 'execution-contract/v1', state, requirement, ...(plannerTask ? { plannerTask } : {}),
    ...(diagnostic?.draft && retryBytes && digest(retryBytes) === diagnostic.draft.sha256
      ? { formatRetry: { ...diagnostic, draft: diagnostic.draft } } : {}),
    ...(review ? { review, capabilities: currentDraft!.capabilities } : {}), ...(roles ? { preparedRoles: roles } : {}),
    ...(referral ? { referral } : {}) };
}

export function executionContractBaselinePlan(ledger: DurableLedger, value: StoredInstance): DurableExecutionContractBaselinePermit | undefined {
  if (value.status !== 'waiting' || value.engine !== 'healthy' || activeAction(value) !== 'establish-execution-contract-baseline') return;
  const execution = executionContractProjection(ledger, value);
  const review = execution?.review;
  if (execution?.state !== 'ready' || !review || !execution.preparedRoles?.length) return;
  return { key: 'git:execution-contract-baseline:' + digest(stableJson([value.ref, review.digest])),
    stepId: value.stepId, attempt: value.attempt, entry: value.entry, approvalDigest: review.digest, contractSha256: review.contractSha256,
    documents: execution.preparedRoles.flatMap(role => role.documents), branch: 'ans/task/' + value.ref.instanceId };
}

export function executionContractWorktreeKey(task: DurableTaskBinding): string {
  return 'git:execution-contract-worktree:' + task.taskId;
}

export function executionContractEvidenceKey(basis: DurableEvidenceAuditBasis): string {
  return 'execution-contract-evidence:' + digest(stableJson(basis));
}

export function executionContractHasCollector(ledger: DurableLedger, value: StoredInstance): boolean {
  return executionContractProjection(ledger, value)?.review?.generated.roster.some(role => role.mode === 'evidence') === true;
}

export function executionContractOrchestratorTurn(ledger: DurableLedger, value: StoredInstance, parentTask: DurableTaskBinding, originId: string): boolean {
  const parent = value.graph?.tasks.find(row => row.capability === 'operations-implementation' && row.stepId === value.stepId
    && row.attempt === value.attempt && !row.workItemId && !row.report && !row.outcome && sameTask(row.task, parentTask));
  const id = value.ref.instanceId;
  return value.definition.schema === 2 && !!value.definition.executionContract && value.status === 'waiting' && value.engine === 'healthy'
    && activeAction(value) === 'operations-implementation' && parent?.roleId === 'convener' && parent.state === 'pending'
    && validKey(originId) && ledger.effects(id).some(effect => effect.intent.kind === 'model-send' && effect.state === 'succeeded'
      && effect.intent.stepId === value.stepId && effect.intent.attempt === value.attempt && sameTask(effect.intent.task, parentTask)
      && effect.intent.expected?.roleId === parentTask.roleId && effect.intent.expected.runtime === value.metadata.runtime
      && effect.result?.result?.turnId === originId && (effect.executionId ?? id) === engineExecutionId(value));
}

export function executionContractWorkerPlan(ledger: DurableLedger, value: StoredInstance, input: DurableExecutionContractWorkerRequest) {
  const execution = executionContractProjection(ledger, value);
  const approved = execution?.review?.generated.workItems.find(entry => entry.id === input.workItemId);
  const target = implementationDispatchItems(ledger, value).find(entry => entry.id === input.workItemId);
  const item = approved && target && { ...approved, paths: target.paths };
  const baseOid = value.graph?.proofs.implementationTip ?? value.baseline?.oid;
  const denied = () => fail('execution-contract-work-item-invalid', '实施工单须匹配当前调度官、实际基线和已签工作项写域。');
  if (execution?.state !== 'ready' || !execution.review || !item || !value.commonDir || !baseOid || !oidValid(baseOid)
    || !executionContractOrchestratorTurn(ledger, value, input.parentTask, input.originId) || input.roleId !== item.roleId
    || !Array.isArray(input.paths) || !equal([...input.paths].sort(), [...item.paths].sort())) return denied();
  const children = implementationChildren(value);
  if (item.dependsOn.some(dependency => !value.graph?.tasks.some(child => child.workItemId === dependency && child.outcome === 'accepted'
      && child.commitOid && value.graph?.proofs['execution-contract-integrated:' + dependency] === child.commitOid))) {
    return fail('execution-contract-dependency-pending', '工作项依赖须先正式收口并纳入当前候选。');
  }
  const prior = children.findLast(child => child.workItemId === item.id);
  const confirmed = prior && prior.outcome !== 'rework';
  const repair = implementationPreparationRepair(ledger, value);
  if (confirmed && Boolean(input.rework) !== (!!repair || prior.task.executionAttempt > 1) || !confirmed && !!input.rework !== (!!prior || !!repair)
    || !confirmed && (prior?.task.executionAttempt ?? 0) >= 3 || prior?.outcome === 'rejected') {
    return fail('execution-contract-work-item-rework-invalid', '返工须对应原工作项、原属主和剩余额度。');
  }
  const executionAttempt = confirmed ? prior.task.executionAttempt : (prior?.task.executionAttempt ?? 0) + 1;
  const task: DurableTaskBinding = { stage: 'A11', stageAttempt: value.attempt, executionAttempt, parentTaskId: input.parentTask.taskId,
    taskId: graphTaskId(value.ref, item.roleId, value.stepId + ':' + item.id + ':' + executionAttempt, value.attempt), roleId: item.roleId };
  return ok({ task, item, baseOid: confirmed ? prior.baseOid ?? baseOid : baseOid, contractSha256: execution.review.contractSha256 });
}

export function executionContractIntegrationPlan(ledger: DurableLedger, value: StoredInstance, request: DurableExecutionContractIntegrationRequest) {
  const execution = executionContractProjection(ledger, value);
  const review = execution?.review;
  const baseOid = implementationHead(value);
  if (execution?.state !== 'ready' || !review || !baseOid || !oidValid(baseOid)
    || !executionContractOrchestratorTurn(ledger, value, request.parentTask, request.originId)) return;
  const children = implementationChildren(value);
  const active = children.filter(child => child.contractWorktree && child.baseOid === baseOid
    && (!child.commitOid || value.graph?.proofs['execution-contract-integrated:' + child.workItemId] !== child.commitOid));
  if (!active.length || active.some(child => !child.outcome)) return;
  const facts = ledger.facts(value.ref.instanceId);
  if (active.some(child => child.outcome === 'accepted' && (!child.report || !facts.some(row => row.receipt.state === 'consumed'
    && row.fact.kind === 'capability-event' && row.fact.stepId === value.stepId && row.fact.attempt === value.attempt
    && row.fact.event.input.kind === 'task-closed' && sameTask(row.fact.event.input.task, child.task)
    && row.fact.event.input.outcome === 'accepted' && row.fact.event.input.tipOid === child.commitOid
    && row.fact.event.input.reportKey === child.report!.key)))) return;
  const commits = active.flatMap(child => child.outcome === 'accepted' && child.commitOid && child.contractWorktree
    && child.report && child.contractWorktree.contractSha256 === review.contractSha256
    ? [{ binding: child.contractWorktree, commitOid: child.commitOid }] : []).sort((a, b) => a.binding.workItemId.localeCompare(b.binding.workItemId));
  if (!commits.length) return;
  const operationKey = 'git:execution-contract-integration:' + digest(stableJson([value.ref, value.entry, review.digest, baseOid,
    request.parentTask, commits.map(commit => [commit.binding.taskId, commit.commitOid])]));
  return { operationKey, baseOid, commits, contractSha256: review.contractSha256, approvalDigest: review.digest };
}

export function graphCardDigest(ref: DurableInstanceRef, input: Pick<DurableGraphCard, 'cardKind' | 'documents' | 'options' | 'payload' | 'decisionFields' | 'decisionProblem' | 'proposalDecisionMode'> &
  { stepId: string; attempt: number }): string {
  return digest(stableJson([ref.projectId, ref.instanceId, input.stepId, input.attempt, input.cardKind, input.documents,
    input.options ?? [], input.payload ?? {}, ...(input.decisionFields !== undefined || input.decisionProblem !== undefined
      ? [{ fields: input.decisionFields, problem: input.decisionProblem }] : []),
    ...(input.proposalDecisionMode === undefined ? [] : [input.proposalDecisionMode])]));
}

export function capabilityEvidence(event: DurableCapabilityEvent): readonly DurableEvidenceRef[] {
  switch (event.input.kind) {
    case 'task-report': return [event.input.evidence];
    case 'evidence-collection-handback-rejected': return [event.input.handback.originalReport];
    case 'evidence-collection-handback-failed': return event.input.failure.report ? [event.input.failure.report.evidence] : [];
    case 'assessment-disposition-recorded': return [event.input.disposition.reportDocument];
    case 'product-intake-recovery':
    case 'product-intent-recovery': return [event.input.evidence];
    case 'operator-report': return [event.input.evidence];
    case 'task-closed': return event.input.documents ?? [];
    case 'environment-missing': {
      const { basis, report, manifest, lock } = event.input.missing;
      return [basis.criteria, manifest, ...(lock ? [lock] : []), ...(report ? [report] : [])];
    }
    case 'environment-recovery-settled': {
      const outcome = event.input.settlement.outcome;
      return outcome.kind === 'restored' ? [outcome.verification] : [];
    }
    case 'card-prepared': return event.input.card.documents;
    case 'role-activated': return event.input.documents;
    case 'baseline-verified': return event.input.documents ?? [];
    case 'archive-verified': return [event.input.criteria, event.input.report, event.input.archive];
    case 'stop-verified': return event.input.evidence ? [event.input.evidence] : [];
    default: return [];
  }
}

function recordBinding(event: DurableCapabilityEvent, capability: DurableCapability, task: DurableTaskBinding): DurablePendingTask {
  if (event.input.kind !== 'task-bound') throw new Error('Capability task binding has an invalid source.');
  return { stepId: event.stepId, attempt: event.attempt, flowId: event.flowId, capability,
    task, taskId: task.taskId, roleId: task.roleId, state: 'pending', dispatch: event.input.dispatch, modulePaths: event.input.modulePaths,
    ...(event.input.reviewWritePath ? { reviewWritePath: event.input.reviewWritePath } : {}),
    ...(event.input.verificationCapabilities ? { verificationCapabilities: event.input.verificationCapabilities } : {}) };
}

export function runtimeReportFromEvidence(
  ledger: DurableLedger, instance: StoredInstance, evidence: DurableEvidenceRef,
): RuntimeReportSnapshotV1 | undefined {
  if (evidence.path !== 'ans-evidence/' + evidence.sha256) return undefined;
  const bytes = ledger.evidence(instance.ref.instanceId, evidence.sha256);
  if (!bytes || digest(bytes) !== evidence.sha256) return undefined;
  try {
    const { report } = JSON.parse(bytes.toString('utf8')) as { report?: RuntimeReportSnapshotV1 };
    if (report?.version !== 1 || !validKey(report.reportId) || typeof report.summary?.text !== 'string'
      || !['submitted-report', 'terminal-fallback'].includes(report.origin)
      || !['completed', 'blocked', 'failed', 'aborted', 'unreported'].includes(report.status)
      || report.origin === 'terminal-fallback' && report.status === 'completed') return undefined;
    return report;
  } catch { return undefined; }
}

export function standardReworkBasis(ledger: DurableLedger, value: StoredInstance): DurableStandardRework['basis'] | undefined {
  const graph = value.graph;
  const teamPlanKey = graph?.proofs['team-plan'];
  if (!value.baseline || !graph?.proposalRoster || !teamPlanKey || !graph.proofs.appointed || !graph.proofs['proposal-approved']) return;
  const proposal = currentProposalDecision(ledger, value);
  return { definitionDigest: value.ref.definitionDigest, baseline: value.baseline, teamPlanKey, roster: graph.proposalRoster,
    governanceDigest: digest(stableJson([scopeGovernanceDigest(value), graph.expectedRoles, graph.activatedRoles, graph.writeSets, proposal])),
    ...(proposal ? { proposal } : {}) };
}

export function standardReworkProjection(ledger: DurableLedger, value: StoredInstance): DurableStandardRework | undefined {
  if (!proposalQuestionGroupsEnabled(value)) return;
  const row = ledger.facts(value.ref.instanceId).findLast(row => row.receipt.state !== 'ignored'
    && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'standard-rework-recorded');
  const event = row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  return event?.kind === 'standard-rework-recorded' ? event.rework : undefined;
}

const maxStandardReworks = 2;

export function standardReworkBudget(ledger: DurableLedger, value: StoredInstance): Pick<DurableStandardRework, 'retriesUsed' | 'exhausted'> {
  const used = ledger.facts(value.ref.instanceId).filter(row => row.receipt.state === 'consumed' && row.fact.stepId === value.stepId
    && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'standard-rework-recorded'
    && !row.fact.event.input.rework.exhausted).length;
  return { retriesUsed: Math.min(used + 1, maxStandardReworks), exhausted: used >= maxStandardReworks };
}

const reportText = (report: RuntimeReportSnapshotV1) =>
  [report.summary.text, ...(report.evidence ?? []).map(item => item.text)].join('\n');

function retestMissing(ledger: DurableLedger, instance: StoredInstance, child: DurablePendingTask,
  disposition: DurableA11Disposition, report: RuntimeReportSnapshotV1) {
  const original = runtimeReportFromEvidence(ledger, instance, disposition.childReport.evidence);
  const resume = ledger.effect(instance.ref.instanceId, a11ResumeModelKey(disposition.key));
  if (!original || original.origin !== 'submitted-report' || original.status !== 'completed'
    || original.taskId !== child.taskId || original.source.roleId !== child.roleId
    || original.source.turnId === report.source.turnId || resume?.state !== 'succeeded'
    || resume.result?.result?.turnId !== report.source.turnId || report.origin !== 'submitted-report'
    || report.status !== 'completed' || !citesImplementationTest(reportText(report), disposition.candidateOid))
    return child.workOrder?.requirements.filter(req => req.capability === 'module-shell') ?? [];
  return missingImplementationTests(ledger, instance, child, disposition.candidateOid, [
    { report: original }, { report, retestKey: disposition.key },
  ]);
}

/** A12b may cite only case coverage attached to the accepted operator work item. */
export function acceptedImplementationCoverage(ledger: DurableLedger, value: StoredInstance, child: DurablePendingTask, candidateOid: string) {
  if (child.outcome !== 'accepted' || child.commitOid !== candidateOid || !child.workOrder || !child.report) return [];
  const accepted = runtimeReportFromEvidence(ledger, value, child.report.evidence);
  if (!accepted) return [];
  const resume = ledger.facts(value.ref.instanceId).findLast(row => {
    if (row.receipt.state === 'ignored' || row.fact.kind !== 'capability-event'
      || row.fact.event.stepId !== child.stepId || row.fact.event.attempt !== child.attempt
      || row.fact.event.input.kind !== 'a11-disposition-resumed') return false;
    const item = row.fact.event.input.disposition;
    const send = ledger.effect(value.ref.instanceId, a11ResumeModelKey(item.key));
    return sameTask(item.childTask, child.task) && item.candidateOid === candidateOid && item.workOrderDigest === child.workOrder?.digest
      && send?.state === 'succeeded' && send.result?.result?.turnId === accepted.source.turnId;
  });
  const item = resume?.fact.kind === 'capability-event' && resume.fact.event.input.kind === 'a11-disposition-resumed'
    ? resume.fact.event.input.disposition : undefined;
  if (!item) return implementationCoverage(ledger, value, child, candidateOid, [{ report: accepted }]);
  const original = runtimeReportFromEvidence(ledger, value, item.childReport.evidence);
  return implementationCoverage(ledger, value, child, candidateOid, [
    ...(original ? [{ report: original }] : []),
    { report: accepted, ...(item.retest ? { retestKey: item.key } : {}) },
  ]);
}

const directProducts = {
  'product-prepare-direct': { stage: 'A1', recovery: 'product-intake-recovery', legacy: 'product-prepare', key: 'intake-recovery' },
  'author-intent-direct': { stage: 'A2', recovery: 'product-intent-recovery', legacy: 'author-intent', key: 'intent-recovery' },
} as const;
type DirectProductCapability = keyof typeof directProducts;
const productDirect = (capability: DurableCapability): capability is DirectProductCapability => Object.hasOwn(directProducts, capability);

function directProductTask(instance: StoredInstance, capability: DirectProductCapability, summary: string, decisionProblem?: string): DurablePendingTask {
  const { ref, stepId, attempt, graph, metadata } = instance;
  const flowId = graph!.flowId ?? 'intake-' + digest(ref.instanceId).slice(0, 24);
  const roleId = 'product';
  const taskId = graphTaskId(ref, roleId, stepId, attempt);
  const { stage } = directProducts[capability];
  const instruction = stage === 'A1'
    ? '请只做产品受理。核对需求、初步范围和待澄清问题。使用 submit_report 回交受理结论，' +
      '可继续时提交 completed，无法继续时提交 blocked 并说明原因。本步不撰写正式意图文档，不创建或修改项目文件。'
    : '请起草本次产品意图。使用原始需求和可得参考即可。区分已确认目标、实施范围、非目标、' +
      '可验收结果、合理假设及待澄清事项。一般细节优先按可逆的最小可玩方案起草，把小范围默认值标为假设。' +
      '仅在缺少关键决定而确实无法起草时，用 submit_report 提交 blocked 并列出具体问题。' +
      '完成时请用 submit_report 提交 completed 并引用实际草稿相对路径。' +
      '只写 docs/product/' + flowId + '-intent-vN.md。文件前置元数据使用 schema: project-intent/v1、' +
      'flowId: ' + flowId + '、intentId: ' + flowId + '-intent、version: N（数字，和文件名一致）。' +
      INTENT_DECISION_REQUIREMENTS_AUTHORING +
      '首次用 v1，若已有同 flow 的版本则用下一版；正文写明上述内容，勿创建客户审批入口。'
      + (decisionProblem ? '\n上一次 A3 已明确要求修订意图。应用核对结果：' + decisionProblem : '');
  return {
    stepId, attempt, flowId, capability, taskId, roleId, state: 'pending',
    task: { stage, stageAttempt: attempt, executionAttempt: 1, parentTaskId: ref.instanceId, taskId, roleId },
    dispatch: { actor: 'application', flowId, runtime: metadata.runtime, text: '客户需求：' + summary + '\n\n' + instruction },
  };
}

function revisedIntentDecisionProblem(ledger: DurableLedger, instance: StoredInstance): string | undefined {
  const id = instance.ref.instanceId;
  const revised = ledger.facts(id).findLast(row => {
    if (row.receipt.state !== 'consumed' || row.fact.kind !== 'capability-event') return false;
    const { input, flowId, stepId, attempt } = row.fact.event;
    const step = instance.definition.steps[stepId];
    return input.kind === 'card-decided' && input.decision === 'revise' && flowId === instance.graph?.flowId && attempt < instance.attempt
      && step && 'action' in step && step.action === 'confirm-intent';
  });
  const decision = revised?.fact.kind === 'capability-event' ? revised.fact.event.input : undefined;
  if (decision?.kind !== 'card-decided') return;
  const prepared = ledger.fact(id, 'card-prepared:' + decision.requestId);
  const preparation = prepared?.fact.kind === 'capability-event' ? prepared.fact.event.input : undefined;
  if (prepared?.receipt.state === 'consumed' && preparation?.kind === 'card-prepared'
    && preparation.card.cardKind === 'intent-confirm' && preparation.card.generation === decision.generation
    && preparation.card.digest === decision.digest) return preparation.card.decisionProblem;
}

/** A revision is admitted and consumed by the exact earlier A6 card before the bounded retry edge. */
export function proposalRevisionContext(ledger: DurableLedger, instance: StoredInstance) {
  const flow = instance.graph?.flowId;
  const key = instance.graph?.proofs['proposal-revision'];
  if (!proposalQuestionGroupsEnabled(instance) || activeAction(instance) !== 'author-proposal' || !flow || !key) return;
  const id = instance.ref.instanceId;
  const prior = ledger.fact(id, key);
  const event = prior?.fact.kind === 'capability-event' ? prior.fact.event : undefined;
  const decision = event?.input;
  if (prior?.receipt.state !== 'consumed' || !event || decision?.kind !== 'card-decided' || decision.decision !== 'revise'
    || event.flowId !== flow || event.attempt + 1 !== instance.attempt || key !== 'card-decided:' + decision.requestId) return;
  const assessment = instance.definition.steps[event.stepId];
  const retryId = assessment && 'action' in assessment && assessment.action === 'confirm-proposal' ? assessment.on?.revise : undefined;
  const retry = retryId && instance.definition.steps[retryId];
  if (!retry || !('action' in retry) || retry.action !== 'retry-proposal' || retry.next !== instance.stepId) return;
  const stored = ledger.fact(id, 'card-prepared:' + decision.requestId);
  const prepared = stored?.fact.kind === 'capability-event' ? stored.fact.event : undefined;
  const card = prepared?.input.kind === 'card-prepared' ? prepared.input.card : undefined;
  if (stored?.receipt.state !== 'consumed' || !prepared || prepared.stepId !== event.stepId
    || prepared.attempt !== event.attempt || prepared.flowId !== event.flowId || card?.cardKind !== 'proposal'
    || card.requestId !== decision.requestId || card.digest !== decision.digest || card.generation !== decision.generation
    || graphCardDigest(instance.ref, { ...card, stepId: prepared.stepId, attempt: prepared.attempt }) !== card.digest
    || !decisionProvenanceMatches(decision.authority, decision.provenance, card)) return;
  const versioned = new RegExp('^docs/proposals/' + flow + '-proposal-v([1-9][0-9]*)\\.md$');
  const proposal = card.documents.find(document => versioned.test(document.path));
  const version = Number(proposal && versioned.exec(proposal.path)?.[1]);
  if (!proposal || !Number.isSafeInteger(version) || !instance.graph?.tasks.some(task => task.capability === 'author-proposal'
    && task.attempt === event.attempt && task.flowId === flow && task.outcome === 'accepted'
    && task.documents?.some(document => equal(document, proposal)))) return;
  return { proposal, version, requestId: card.requestId, digest: card.digest, generation: card.generation,
    problem: card.decisionProblem,
    reason: decision.provenance?.source === 'delegated-chief' ? decision.provenance.reason : undefined };
}

export function graphTaskId(ref: DurableInstanceRef, roleId: string, stepId: string, attempt: number): string {
  return 'dw-' + digest(stableJson([ref.projectId, ref.instanceId, roleId, stepId, attempt])).slice(0, 32);
}

export function implementationItems(value: StoredInstance, ledger?: DurableLedger): DurableImplementationItem[] {
  if (value.definition.schema === 2 && value.definition.executionContract) {
    const execution = ledger && executionContractProjection(ledger, value);
    return execution?.state === 'ready' ? execution.review?.generated.workItems.map(({ id, roleId, paths }) => ({ id, roleId, paths })) ?? [] : [];
  }
  const graph = value.graph;
  const reviewer = graph?.tasks.findLast(task => task.capability === 'independent-standard' && task.outcome === 'accepted'
    && task.baselineOid === value.baseline?.oid)?.roleId;
  const collector = evidenceAuditConfiguration(value)?.collectorRoleId;
  return (graph?.writeSets ?? []).filter(set => set.paths.length > 0 && set.roleId !== reviewer && set.roleId !== collector
    && graph?.expectedRoles?.includes(set.roleId) && graph.activatedRoles?.includes(set.roleId))
    .map(set => ({ id: set.roleId, roleId: set.roleId, paths: set.paths }));
}

export function implementationChildren(value: StoredInstance): DurablePendingTask[] {
  return value.graph?.tasks.filter(task => task.capability === 'operations-implementation'
    && task.stepId === value.stepId && task.attempt === value.attempt && task.workItemId) ?? [];
}

export function implementationHead(value: StoredInstance): string | undefined {
  if (value.definition.schema === 2 && value.definition.executionContract) return value.graph?.proofs.implementationTip ?? value.baseline?.oid;
  return implementationChildren(value).findLast(task => task.commitOid)?.commitOid
    ?? value.graph?.proofs.implementationTip ?? value.baseline?.oid;
}

export function blockedScopeAuditBasisCurrent(ledger: DurableLedger, instance: StoredInstance, scope: DurableBlockedRoutingProjection): boolean {
  if (!scope.evidenceAuditKey) return true;
  const audit = evidenceAuditProjection(ledger, instance);
  return audit?.basis.generation === scope.binding.generation
    && audit.basis.candidateOid === scope.candidateOid && equal(audit.basis.standard, scope.document);
}

export function assessmentRetryStep(value: StoredInstance, assessmentId = value.stepId) {
  const assess = value.definition.steps[assessmentId];
  if (!assessmentDispositionEnabled(value) || !assess || !('action' in assess)
    || assess.action !== 'independent-assessment' || !assess.on?.rework) return;
  const id = assess.on.rework;
  const retry = value.definition.steps[id];
  const next = retry && 'action' in retry ? retry.next : undefined;
  const implement = next ? value.definition.steps[next] : undefined;
  if (retry && 'action' in retry && retry.action === 'retry-implementation' && retry.maxVisits
    && next && implement && 'action' in implement && implement.action === 'operations-implementation' && implement.next === assessmentId) {
    return { id, implementId: next, maxVisits: retry.maxVisits };
  }
}

export function assessmentDispositionProjection(ledger: DurableLedger, value: StoredInstance): DurableAssessmentDisposition | undefined {
  if (!assessmentDispositionEnabled(value)) return;
  const id = value.ref.instanceId;
  const facts = ledger.facts(id);
  const latest = facts.findLast(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
    && row.fact.event.input.kind === 'assessment-disposition-recorded');
  const input = latest?.fact.kind === 'capability-event' ? latest.fact.event.input : undefined;
  if (input?.kind === 'assessment-disposition-recorded') {
    const ack = ledger.fact(id, 'assessment-disposition-notified:' + input.disposition.key);
    return { ...input.disposition, ...(ack && ack.receipt.state !== 'ignored' ? { notified: true } : {}) };
  }
}

export function activeAssessmentRetry(ledger: DurableLedger, value: StoredInstance) {
  const key = value.graph?.proofs['assessment-disposition'];
  if (!key || activeAction(value) !== 'operations-implementation') return;
  const row = ledger.fact(value.ref.instanceId, key);
  const event = row?.fact.kind === 'capability-event' ? row.fact.event : undefined;
  if (event?.input.kind !== 'assessment-disposition-recorded' || row?.receipt.state !== 'consumed'
    || event.attempt + 1 !== value.attempt || assessmentRetryStep(value, event.stepId)?.implementId !== value.stepId) return;
  return event.input.disposition;
}

export function implementationPreparationRepair(ledger: DurableLedger, value: StoredInstance): DurableAcceptancePreparationRework | undefined {
  const evidenceKey = value.graph?.proofs['evidence-file-rework'];
  const evidence = evidenceKey ? ledger.fact(value.ref.instanceId, evidenceKey) : undefined;
  if (evidence?.receipt.state === 'consumed' && evidence.fact.kind === 'capability-event'
    && evidence.fact.stepId === value.stepId && evidence.fact.attempt + 1 === value.attempt) {
    const input = evidence.fact.event.input;
    if (input.kind === 'evidence-audit-blocked') return input.scope.evidenceRework;
    if (input.kind === 'evidence-revision-limit-exhausted') return input.scope.evidenceRework;
    if (input.kind === 'evidence-collection-revalidated') return input.replacement?.scope?.evidenceRework;
  }
  const assessment = activeAssessmentRetry(ledger, value);
  if (assessment?.kind === 'rework') return assessment.rework;
  const retry = acceptancePreparationReworkStep(value, 'assess');
  const key = value.graph?.proofs['preparation-rework-observation'];
  if (!retry || value.stepId !== retry.implementId || !key) return;
  const row = ledger.fact(value.ref.instanceId, key);
  const input = row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  if (row?.receipt.state === 'consumed' && input?.kind === 'acceptance-preparation-observed'
    && value.attempt === input.observation.basis.assessmentTask.stageAttempt + 1) return input.observation.rework;
}

export function implementationDispatchItems(ledger: DurableLedger, value: StoredInstance): DurableImplementationItem[] {
  const assessment = activeAssessmentRetry(ledger, value);
  if (assessment?.kind === 'evidence' || assessment?.kind === 'scope') return [];
  const items = implementationItems(value, ledger);
  const repair = implementationPreparationRepair(ledger, value);
  return repair ? items.filter(item => item.id === repair.workItemId && item.roleId === repair.ownerTask.roleId)
    .map(item => ({ ...item, paths: repair.paths })) : items;
}

export function implementationAggregate(ledger: DurableLedger, value: StoredInstance): DurableImplementationAggregate | undefined {
  const children = implementationChildren(value);
  const items = implementationItems(value, ledger);
  const repair = implementationPreparationRepair(ledger, value);
  const tipOid = implementationHead(value);
  if (!items.length || !tipOid || children.some(task => !task.outcome || task.outcome === 'rejected')) return undefined;
  const assessment = activeAssessmentRetry(ledger, value);
  const inherited = assessment?.kind === 'evidence' || assessment?.kind === 'scope' ? assessment.inherited : repair?.inherited;
  const entries = items.flatMap(item => {
    const task = children.find(child => child.workItemId === item.id && child.outcome === 'accepted');
    if (task?.commitOid && task.report && (!task.contractWorktree || value.graph?.proofs['execution-contract-integrated:' + item.id] === task.commitOid))
      return [{ workItemId: item.id, taskId: task.taskId, reportKey: task.report.key, commitOid: task.commitOid }];
    return inherited?.filter(entry => entry.workItemId === item.id) ?? [];
  });
  return entries.length === items.length ? { tipOid, entries } : undefined;
}

export function sameAuditBasis(first: DurableEvidenceAuditBasis, second: DurableEvidenceAuditBasis): boolean {
  return first.candidateOid === second.candidateOid && first.branch === second.branch
    && first.approvalDigest === second.approvalDigest && equal(first.standard, second.standard);
}

function revisionLimitRoute(ledger: DurableLedger, value: StoredInstance, audit: DurableEvidenceAuditProjection,
  scope: DurableBlockedRoutingProjection) {
  if (scope.decision) return { binding: scope.binding, decision: scope.decision };
  if (scope.reply || scope.resumePending || !scope.evidenceAuditKey) return;
  const events = ledger.facts(value.ref.instanceId).flatMap(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
    && row.fact.stepId === value.stepId && row.fact.attempt === value.attempt && row.fact.event.flowId === value.graph?.flowId ? [row.fact.event] : []);
  const cardIndex = events.findLastIndex(event => event.key === 'evidence-audit-blocked:' + scope.evidenceAuditKey
    && event.input.kind === 'evidence-audit-blocked' && !event.input.legacy && equal(event.input.scope.binding, scope.binding));
  const refreshed = events[cardIndex];
  if (refreshed?.input.kind !== 'evidence-audit-blocked' || refreshed.input.observation || !equal(refreshed.input.basis, audit.basis)
    || !equal(refreshed.input.missing, audit.missing) || refreshed.source.roleId !== scope.origin.task.roleId
    || refreshed.source.parentTaskId !== scope.origin.task.taskId) return;
  const newestDecision = events.findLast(event => event.input.kind === 'blocked-scope-decided');
  const choice = newestDecision?.input.kind === 'blocked-scope-decided' ? newestDecision.input.decision : undefined;
  if (!choice || !newestDecision || events.indexOf(newestDecision) >= cardIndex) return;
  const original = events.slice(0, cardIndex).findLast(event => event.input.kind === 'evidence-audit-blocked' && !event.input.legacy
    || event.input.kind === 'evidence-collection-revalidated' && event.input.replacement?.scope);
  const source = original?.input;
  const prior = source?.kind === 'evidence-audit-blocked' ? source.scope
    : source?.kind === 'evidence-collection-revalidated' ? source.replacement?.scope : undefined;
  if (!prior || !source || !('basis' in source) || !('missing' in source) || !equal(source.basis, audit.basis) || !equal(source.missing, audit.missing)
    || !equal(prior.origin, scope.origin) || prior.binding.requestId !== choice.requestId || prior.binding.digest !== choice.digest
    || prior.binding.generation !== choice.generation) return;
  return { binding: prior.binding, decision: choice, replaces: scope.binding, refreshTurnId: refreshed.source.originId };
}

export function revisionLimitContext(ledger: DurableLedger, value: StoredInstance, audit: DurableEvidenceAuditProjection | undefined,
  scope: DurableBlockedRoutingProjection | undefined) {
  if (value.status !== 'waiting' || value.engine !== 'healthy' || activeAction(value) !== 'operations-implementation'
    || !workflowOwnsDispatch(value) || !documentRevisionLimitReached(value) || revisionParksNode(value) || a11DispositionProjection(ledger, value)?.state === 'parked'
    || !audit?.missing.length || audit.state !== 'blocked' || audit.legacy || !scope?.evidenceAuditKey || scope.revisionLimitExhausted || scope.retiredRevisionId
    || !replaceableEvidenceScope(value, scope, audit.basis, scope.origin.task)) return;
  const route = revisionLimitRoute(ledger, value, audit, scope);
  if (!route || route.decision.option !== 'revise' && route.decision.option !== 'compromise') return;
  const parent = value.graph?.tasks.find(task => sameTask(task.task, scope.origin.task) && task.capability === 'operations-implementation'
    && task.task.stage === 'A11' && task.roleId === 'convener' && task.flowId === value.graph?.flowId
    && task.stepId === value.stepId && task.attempt === value.attempt && !task.outcome && !task.workItemId && !task.evidenceWorkOrder);
  if (!parent) return;
  const id = value.ref.instanceId;
  const saved = ledger.fact(id, 'blocked-scope-decided:' + route.binding.requestId);
  const selected = saved?.receipt.state !== 'ignored' && saved?.fact.kind === 'capability-event' ? saved.fact.event : undefined;
  const effectKey = 'model:a11-scope-revise:' + route.binding.requestId;
  const effect = ledger.effect(id, effectKey);
  const turnId = effect?.result?.result?.turnId;
  const runtime = effect?.intent.expected?.runtime;
  const executionId = engineExecutionId(value);
  if (selected?.input.kind !== 'blocked-scope-decided' || !equal(selected.input.decision, route.decision)
    || selected.stepId !== value.stepId || selected.attempt !== value.attempt || selected.flowId !== parent.flowId
    || effect?.state !== 'succeeded' || effect.intent.kind !== 'model-send' || !sameTask(effect.intent.task, parent.task)
    || effect.intent.stepId !== value.stepId || effect.intent.attempt !== value.attempt || (effect.executionId ?? id) !== executionId
    || effect.intent.expected?.roleId !== parent.roleId || typeof runtime !== 'string' || runtime !== value.metadata.runtime
    || typeof turnId !== 'string' || !validKey(turnId) || route.refreshTurnId !== undefined && route.refreshTurnId !== turnId
    || value.graph?.documentRevisions?.some(revision => revision.origin.entry === value.entry && revision.origin.taskId === parent.taskId
      && revision.requestedBy.originId === turnId)
    || ledger.effects(id).some(row => liveEffect(row.state) && row.intent.stepId === value.stepId && row.intent.attempt === value.attempt)) return;
  const proof = { task: parent.task, basis: audit.basis, previous: route.binding, effectKey, turnId, runtime, executionId };
  const identity = digest(stableJson([value.ref, value.entry, proof]));
  return { proof, replaces: route.replaces, refusedKey: 'document-revision-limit-refused:' + identity, key: 'evidence-revision-limit-exhausted:' + identity };
}

export function currentEvidenceRevisionLimit(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis) {
  if (!documentRevisionLimitReached(value) || activeAction(value) !== 'operations-implementation') return;
  const row = ledger.facts(value.ref.instanceId).findLast(row => row.receipt.state === 'consumed' && row.fact.kind === 'capability-event'
    && row.fact.event.input.kind === 'evidence-revision-limit-exhausted' && sameAuditBasis(row.fact.event.input.basis, basis)
    && row.fact.event.input.scope.origin.entry === value.entry && row.fact.stepId === value.stepId && row.fact.attempt === value.attempt);
  return row?.fact.kind === 'capability-event' && row.fact.event.input.kind === 'evidence-revision-limit-exhausted'
    ? row.fact.event.input.scope.revisionLimitExhausted : undefined;
}

export function evidenceHandbackKey(task: DurableTaskBinding, generation: number): string {
  return 'evidence-collection-handback-rejected:' + task.taskId + ':' + generation;
}

export function evidenceHandbackFailureKey(handback: DurableEvidenceCollectionHandbackBinding): string {
  return 'evidence-collection-handback-failed:' + handback.task.taskId + ':' + handback.basis.generation
    + (handback.recoveryKey ? ':recovery:' + handback.recoveryKey : '');
}

export function evidenceHandbackFor(ledger: DurableLedger, value: StoredInstance,
  collector: DurablePendingTask): DurableEvidenceCollectionHandback | undefined {
  const order = collector.evidenceWorkOrder;
  if (!order) return;
  const id = value.ref.instanceId;
  const row = ledger.fact(id, evidenceHandbackKey(order.task, order.basis.generation));
  const rejected = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  if (rejected?.kind !== 'evidence-collection-handback-rejected' || !sameTask(rejected.handback.task, collector.task)
    || !sameTask(rejected.handback.parentTask, order.parentTask) || !equal(rejected.handback.basis, order.basis)) return;
  const recovered = value.recovery?.handback;
  const handback = recovered && sameTask(recovered.task, order.task) && equal(recovered.basis, order.basis) ? recovered : rejected.handback;
  const failureRow = ledger.fact(id, evidenceHandbackFailureKey(handback));
  const failed = failureRow?.receipt.state !== 'ignored' && failureRow?.fact.kind === 'capability-event' ? failureRow.fact.event.input : undefined;
  if (failed?.kind === 'evidence-collection-handback-failed' && failed.handbackKey === handback.key) {
    return { ...handback, state: 'failed', failure: failed.failure };
  }
  return collector.report ? { ...handback, state: 'reported', reportKey: collector.report.key }
    : { ...handback, state: 'pending' };
}

export function recoveryCheckpointMatches(ledger: DurableLedger, value: StoredInstance): boolean {
  const checkpoint = value.recovery;
  if (!checkpoint) return true;
  if (!validKey(checkpoint.key) || !sameInstance(checkpoint.ref, value.ref)) return false;
  const row = ledger.fact(value.ref.instanceId, checkpoint.key);
  return row?.receipt.state === 'consumed' && row.fact.kind === 'capability-event'
    && row.fact.event.input.kind === 'blocked-workflow-recovered' && equal(row.fact.event.input.checkpoint, checkpoint);
}

function formalRecoveryKey(value: StoredInstance, collector: DurablePendingTask): string {
  return digest(stableJson([value.ref, engineExecutionId(value), collector.bindingKey, collector.task]));
}

function formalRecoveryBinding(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask): DurableEvidenceFormalRecoveryBinding | undefined {
  const checkpoint = value.recovery;
  const order = collector.evidenceWorkOrder;
  if (!checkpoint || !order || !collector.bindingKey || order.task.stage !== 'A11' || !sameTask(collector.task, order.task)
    || collector.dispatch.actor !== 'application' || collector.flowId !== value.graph?.flowId
    || !recoveryCheckpointMatches(ledger, value) || evidenceHandbackFor(ledger, value, collector)) return;
  const id = value.ref.instanceId;
  const recorded = ledger.fact(id, collector.bindingKey);
  const dispatch = recorded?.receipt.state !== 'ignored' && recorded?.fact.kind === 'capability-event' ? recorded.fact.event : undefined;
  if (dispatch?.input.kind !== 'evidence-collection-dispatched' || !equal(dispatch.input.workOrder, order)
    || dispatch.key !== 'evidence-collection:' + collector.taskId || dispatch.source.roleId !== order.parentTask.roleId
    || dispatch.source.parentTaskId !== order.parentTask.taskId || dispatch.flowId !== collector.flowId
    || dispatch.stepId !== collector.stepId || dispatch.attempt !== collector.attempt) return;
  const originalEffectKey = 'model:' + collector.taskId;
  const original = ledger.effect(id, originalEffectKey);
  const originalTurnId = original?.result?.result?.turnId;
  const runtime = original?.intent.expected?.runtime;
  if (original?.state !== 'succeeded' || original.executionId !== engineExecutionId(value)
    || original.intent.kind !== 'model-send' || original.intent.stepId !== collector.stepId || original.intent.attempt !== collector.attempt
    || !sameTask(original.intent.task, collector.task) || original.intent.expected?.roleId !== collector.roleId
    || typeof originalTurnId !== 'string' || !validKey(originalTurnId) || typeof runtime !== 'string' || !validKey(runtime)) return;
  const historical = checkpoint.handback;
  if (historical.basis.candidateOid !== order.basis.candidateOid || historical.basis.branch !== order.basis.branch
    || historical.executionKeys.some(key => {
      const prior = ledger.fact(id, key);
      const input = prior?.receipt.state !== 'ignored' && prior?.fact.kind === 'capability-event' ? prior.fact.event.input : undefined;
      if (input?.kind !== 'evidence-execution-recorded' || !sameTask(input.task, historical.task) || !equal(input.basis, historical.basis)
        || input.turnId !== historical.originalTurnId || input.exitCode !== 0) return true;
      const observed = readCommandObservation(ledger, value, input.receipt);
      return !observed || observed.roleId !== historical.task.roleId || observed.turnId !== historical.originalTurnId
        || observed.toolCallId !== input.toolCallId || !equal(observed.argv, input.argv) || observed.outcome.exitCode !== 0
        || observed.strictAudit?.status !== 'passed' || !hashValid(observed.strictAudit.digest);
    })) return;
  const key = formalRecoveryKey(value, collector);
  return { key, task: collector.task, parentTask: order.parentTask, basis: order.basis, originalEffectKey, originalTurnId, runtime,
    priorExecutionKeys: historical.executionKeys };
}

export function evidenceFormalRecoveryFactKey(key: string): string {
  return 'evidence-formal-recovery-granted:' + key;
}

export function evidenceFormalRecoveryRecorded(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask): boolean {
  return !!value.recovery && !!collector.evidenceWorkOrder
    && !!ledger.fact(value.ref.instanceId, evidenceFormalRecoveryFactKey(formalRecoveryKey(value, collector)));
}

export function evidenceFormalRecoveryGrant(ledger: DurableLedger, value: StoredInstance,
  collector: DurablePendingTask, binding = formalRecoveryBinding(ledger, value, collector)): DurableEvidenceFormalRecoveryBinding | undefined {
  if (!binding) return;
  const row = ledger.fact(value.ref.instanceId, evidenceFormalRecoveryFactKey(binding.key));
  const event = row?.receipt.state === 'consumed' && row.fact.kind === 'capability-event' ? row.fact.event : undefined;
  return event?.input.kind === 'evidence-formal-recovery-granted' && event.source.roleId === 'host'
    && event.source.originId === value.ref.instanceId && event.source.parentTaskId === value.ref.instanceId
    && event.stepId === collector.stepId && event.attempt === collector.attempt && event.flowId === collector.flowId
    && sameTask(event.input.task, collector.task) && equal(event.input.recovery, binding) ? event.input.recovery : undefined;
}

export function evidenceFormalRecoveryProjection(ledger: DurableLedger, value: StoredInstance,
  audit = evidenceAuditProjection(ledger, value)): DurableEvidenceFormalRecovery | undefined {
  if (value.status !== 'waiting' || value.engine !== 'healthy' || !value.recovery || !audit?.reuseOnly
    || activeAction(value) !== 'operations-implementation' || !audit.collector || revisionParksNode(value)) return;
  const task = audit.collector;
  const collector = value.graph?.tasks.find(row => sameTask(row.task, task) && row.stepId === value.stepId && row.attempt === value.attempt);
  if (!collector) return;
  const binding = formalRecoveryBinding(ledger, value, collector);
  if (!binding || audit.collectorRoleId !== binding.task.roleId || !sameAuditBasis(audit.basis, binding.basis)) return;
  const grant = evidenceFormalRecoveryGrant(ledger, value, collector, binding);
  if (!grant && evidenceFormalRecoveryRecorded(ledger, value, collector)) return;
  if (collector.report && grant) return { ...grant, state: 'reported' };
  const parent = value.graph?.tasks.find(row => sameTask(row.task, binding.parentTask) && row.stepId === value.stepId && row.attempt === value.attempt);
  if (collector.report || collector.state !== 'pending' || collector.outcome || !parent || parent.state !== 'pending' || parent.report
    || audit.state !== 'collecting' || !equal(audit.basis, binding.basis) || blockedRoutingProjection(ledger, value)) return;
  return { ...binding, state: grant ? 'granted' : 'eligible' };
}

export function evidenceFormalRecoveryIntentMatches(ledger: DurableLedger, value: StoredInstance, intent: DurableEffectIntent): boolean {
  const grant = evidenceFormalRecoveryProjection(ledger, value);
  return grant?.state === 'granted' && intent.kind === 'model-send' && intent.key === evidenceFormalRecoveryModelKey(grant.key)
    && intent.stepId === value.stepId && intent.attempt === value.attempt && sameTask(intent.task, grant.task)
    && intent.expected?.evidenceFormalRecoveryKey === grant.key && intent.expected.roleId === grant.task.roleId && intent.expected.runtime === grant.runtime;
}

function reportMatchesCollectionSend(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask,
  report: RuntimeReportSnapshotV1 | undefined, expectedRuntime: string | undefined, key: string, handbackKey?: string): report is RuntimeReportSnapshotV1 {
  const send = ledger.effect(value.ref.instanceId, key);
  return report?.origin === 'submitted-report' && typeof report.at === 'string' && report.taskId === collector.taskId
    && report.source?.roleId === collector.roleId && !!expectedRuntime && report.source.runtime === expectedRuntime
    && validKey(report.source.turnId) && send?.state === 'succeeded' && send.intent.kind === 'model-send'
    && send.intent.stepId === collector.stepId && send.intent.attempt === collector.attempt && sameTask(send.intent.task, collector.task)
    && send.intent.expected?.roleId === collector.roleId && send.intent.expected.runtime === report.source.runtime
    && send.intent.expected.evidenceHandbackKey === handbackKey && send.result?.result?.turnId === report.source.turnId;
}

export function evidenceCollectionReportSource(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask,
  evidence: DurableEvidenceRef, handbackKey?: string): RuntimeReportSnapshotV1 | undefined {
  const report = runtimeReportFromEvidence(ledger, value, evidence);
  const formal = evidenceFormalRecoveryGrant(ledger, value, collector);
  if (formal) {
    const key = evidenceFormalRecoveryModelKey(formal.key);
    const send = ledger.effect(value.ref.instanceId, key);
    return formal.key === handbackKey && report?.source?.turnId !== formal.originalTurnId
      && (report?.status === 'completed' || report?.status === 'blocked') && send?.executionId === engineExecutionId(value)
      && send.intent.expected?.evidenceFormalRecoveryKey === formal.key
      && reportMatchesCollectionSend(ledger, value, collector, report, formal.runtime, key) ? report : undefined;
  }
  if (evidenceFormalRecoveryRecorded(ledger, value, collector)) return;
  const handback = evidenceHandbackFor(ledger, value, collector);
  if (!handback) {
    return handbackKey === undefined && report && reportMatchesCollectionSend(ledger, value, collector, report, report.source?.runtime,
      'model:' + collector.taskId) ? report : undefined;
  }
  return handback.state !== 'failed' && handback.key === handbackKey
    ? evidenceHandbackFormalReport(ledger, value, collector, handback, evidence) : undefined;
}

export function evidenceHandbackFormalReport(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask,
  handback: DurableEvidenceCollectionHandbackBinding, evidence: DurableEvidenceRef): RuntimeReportSnapshotV1 | undefined {
  const original = runtimeReportFromEvidence(ledger, value, handback.originalReport);
  const report = runtimeReportFromEvidence(ledger, value, evidence);
  return report?.source?.turnId !== handback.originalTurnId
    && 'report:' + report?.reportId !== handback.originalReportKey
    && original?.source?.turnId === handback.originalTurnId && 'report:' + original.reportId === handback.originalReportKey
    && reportMatchesCollectionSend(ledger, value, collector, original, handback.runtime, handback.originalEffectKey)
    && reportMatchesCollectionSend(ledger, value, collector, report, handback.runtime,
      evidenceHandbackModelKey(collector.taskId, handback.basis.generation, handback.recoveryKey), handback.key) ? report : undefined;
}

export function rejectedEvidenceReport(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask,
  rejected: DurableRejectEvidenceCollectionReportInput, handbackKey?: string): RuntimeReportSnapshotV1 | undefined {
  const report = evidenceCollectionReportSource(ledger, value, collector, rejected.evidence, handbackKey);
  if (!report || report.reportId !== rejected.reportId || report.source.turnId !== rejected.turnId || report.source.runtime !== rejected.runtime
    || !Array.isArray(rejected.diagnostics) || !rejected.diagnostics.length || rejected.diagnostics.length > (report.evidence?.length ?? 0)
    || rejected.diagnostics.some((item, position) => !item || !Number.isSafeInteger(item.index) || item.index < 1
      || item.index > (report.evidence?.length ?? 0) || position > 0 && item.index <= rejected.diagnostics[position - 1]!.index
      || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 2048)) return;
  return report;
}

export function evidenceHandbackExecutionKeys(ledger: DurableLedger, value: StoredInstance, task: DurableTaskBinding,
  basis: DurableEvidenceAuditBasis, originalTurnId: string): string[] {
  return ledger.facts(value.ref.instanceId).flatMap(row => {
    const input = row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
    return input?.kind === 'evidence-execution-recorded' && sameTask(input.task, task) && equal(input.basis, basis)
      && input.turnId === originalTurnId && input.exitCode === 0 ? [row.fact.key] : [];
  });
}

function revisedAuditBasis(ledger: DurableLedger, value: StoredInstance, previous: DurableEvidenceAuditBasis, current: DurableEvidenceAuditBasis): boolean {
  if (equal(previous.standard, current.standard) || previous.candidateOid !== current.candidateOid || previous.branch !== current.branch
    || previous.approvalDigest !== current.approvalDigest || previous.generation >= current.generation) return false;
  const id = value.ref.instanceId;
  const bytes = ledger.evidence(id, previous.standard.sha256);
  const signed = value.graph?.proofs['standard-open'];
  const origin = signed ? ledger.fact(id, signed) : undefined;
  const closure = origin?.receipt.state === 'consumed' && origin.fact.kind === 'capability-event' ? origin.fact.event : undefined;
  if (!bytes || digest(bytes) !== previous.standard.sha256 || closure?.input.kind !== 'task-closed' || closure.input.outcome !== 'accepted'
    || closure.flowId !== value.graph?.flowId || closure.input.task.stage !== 'A12a' || closure.input.task.roleId !== 'verifier'
    || !closure.input.documents?.some(doc => equal(effectiveRevisionEvidence(value, doc), current.standard))) return false;
  let standard = previous.standard;
  for (const revision of value.graph?.documentRevisions ?? []) {
    const next = revision.updates?.find(update => equal(update.original, standard));
    if (revision.status !== 'resumed' || !next) continue;
    const suffix = revision.correction ? ':correction:' + revision.correction.key : '';
    const row = ledger.fact(id, 'document-revision:' + revision.id + suffix + ':resumed');
    if (revision.roleId !== 'verifier' || revision.approval?.decision !== 'approve' || row?.receipt.state !== 'consumed'
      || row.fact.kind !== 'document-revision' || !equal(row.fact.approval, revision.approval)) return false;
    standard = next.candidate;
    if (equal(standard, current.standard)) return true;
  }
  return false;
}

function originalCollectorReceipt(ledger: DurableLedger, value: StoredInstance,
  prior: Extract<DurableCapabilityEvent['input'], { kind: 'evidence-collection-recorded' }>, original: DurableEvidenceAuditRecord) {
  const id = value.ref.instanceId;
  if (original.reusedCollection || !original.case || original.source !== 'task-command' || original.outcome !== 'executed'
    || !sameTask(original.sourceTask, prior.task) || !sameTask(original.collectionTask, prior.task)) return;
  const execution = ledger.fact(id, original.sourceId);
  const executed = execution?.receipt.state === 'consumed' && execution.fact.kind === 'capability-event' ? execution.fact.event.input : undefined;
  const oldTask = value.graph?.tasks.find(task => sameTask(task.task, prior.task));
  const work = oldTask?.bindingKey ? ledger.fact(id, oldTask.bindingKey) : undefined;
  const oldOrder = work?.receipt.state === 'consumed' && work.fact.kind === 'capability-event' ? work.fact.event : undefined;
  const ack = ledger.effect(id, 'model:' + prior.task.taskId);
  if (executed?.kind !== 'evidence-execution-recorded' || !oldTask?.evidenceWorkOrder || oldTask.task.stage !== 'A11'
    || oldTask.flowId !== value.graph?.flowId || oldOrder?.input.kind !== 'evidence-collection-dispatched'
    || !equal(oldOrder.input.workOrder, oldTask.evidenceWorkOrder) || !equal(executed.basis, oldTask.evidenceWorkOrder.basis)
    || !sameTask(executed.task, oldTask.task) || ack?.state !== 'succeeded' || ack.intent.kind !== 'model-send'
    || !sameTask(ack.intent.task, oldTask.task) || ack.intent.stepId !== oldTask.stepId || ack.intent.attempt !== oldTask.attempt
    || ack.intent.expected?.roleId !== oldTask.roleId || typeof ack.intent.expected.runtime !== 'string'
    || ack.result?.result?.turnId !== executed.turnId) return;
  const receipt = auditCommandReceipt(ledger, value, prior.basis, original);
  return receipt && { receipt: { ...receipt, executionStandard: executed.basis.standard }, observedAt: executed.observedAt };
}

export function previousCollectorReceipt(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  record: DurableEvidenceAuditRecord): DurableEvidenceAuditRecord['commandReceipt'] {
  const reuse = record.reusedCollection;
  const sourceTask = record.sourceTask;
  if (!reuse || !record.case || !sourceTask || record.source !== 'task-command' || record.outcome !== 'executed') return;
  const row = ledger.fact(value.ref.instanceId, reuse.key);
  const prior = row?.receipt.state === 'consumed' && row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  if (prior?.kind !== 'evidence-collection-recorded' || !revisedAuditBasis(ledger, value, prior.basis, basis)) return;
  const original = prior.records.find(item => item.id === reuse.recordId && item.sourceId === record.sourceId && item.requirementId === record.requirementId
    && item.case === record.case && sameTask(item.sourceTask, sourceTask));
  const proof = original && originalCollectorReceipt(ledger, value, prior, original);
  if (!original || !proof) return;
  const { receipt } = proof;
  const scope = historicalNodeTestScope(original.behavior, record.behavior, sourceTask.roleId);
  if (!scope) return original.behavior === record.behavior && !claimsHistoricalNodeTestScope(record.behavior)
    ? { ...receipt, generation: basis.generation } : undefined;
  const certified = collectHistoricalNodeTestScope(scope, ({ path, tests, nodeMajor }) => {
    const match = prior.records.find(item => item.commandReceipt?.argv.length === 3 && item.commandReceipt.argv[1] === '--test'
      && item.commandReceipt.argv[2] === path && item.commandReceipt.exitCode === 0);
    const proof = match && originalCollectorReceipt(ledger, value, prior, match);
    const observed = proof?.receipt;
    return match && proof && observed && observed.argv.length === 3 && observed.argv[1] === '--test' && observed.argv[2] === path
      && (!nodeMajor || historicalBundledNodeMajor(readCommandObservation(ledger, value, observed.receipt), proof.observedAt, nodeMajor))
      && observed.testSummary?.split('\n').every(line => !/\b(?:tests|pass|fail)\b/u.test(line)
        || line.endsWith('tests ' + tests) || line.endsWith('pass ' + tests) || line.endsWith('fail 0'))
      ? { sourceId: match.sourceId, receipt: observed.receipt, argv: observed.argv, tests } : undefined;
  });
  if (!certified?.some(row => row.sourceId === record.sourceId)) return;
  const mentionsSnapshot = (text: string | undefined) => /(?:快照|\bsnapshot\b)/iu.test(text ?? '');
  if (mentionsSnapshot(record.behavior) && !prior.records.some(item => {
    if (item.requirementId !== original.requirementId || item.behavior !== original.behavior || !mentionsSnapshot(item.case)
      || !certified.some(witness => witness.sourceId === item.sourceId && equal(witness.argv, receipt.argv))) return false;
    const snapshot = originalCollectorReceipt(ledger, value, prior, item)?.receipt;
    return snapshot?.exitCode === 0 && equal(snapshot.argv, receipt.argv);
  })) return;
  return { ...receipt, generation: basis.generation, revalidatedScope: certified };
}

export function evidenceCollectionReverification(ledger: DurableLedger, value: StoredInstance,
  audit: DurableEvidenceAuditProjection | undefined): DurableEvidenceCollectionReverification | undefined {
  if (value.status !== 'waiting' || value.engine !== 'healthy' || activeAction(value) !== 'operations-implementation'
    || !audit?.collector || !audit.reuseOnly || audit.legacy) return;
  const task = audit.collector;
  const collector = value.graph?.tasks.find(row => sameTask(row.task, task) && row.stepId === value.stepId && row.attempt === value.attempt);
  if (!collector?.report || !collector.evidenceWorkOrder
    || collector.state !== 'reported' && (collector.state !== 'accepted' || collector.outcome !== 'accepted')) return;
  const reportKey = collector.report.key;
  const id = value.ref.instanceId;
  const old = ledger.fact(id, 'evidence-collection-recorded:' + task.taskId + ':' + reportKey);
  const register = old?.receipt.state === 'consumed' && old.fact.kind === 'capability-event' ? old.fact.event.input : undefined;
  if (register?.kind !== 'evidence-collection-recorded' || !sameAuditBasis(register.basis, audit.basis) || !sameTask(register.task, task)) return;
  const key = collectionReverificationKey(value, task, register.basis, reportKey);
  const previous = ledger.fact(id, key);
  const recorded = previous?.fact.kind === 'capability-event' ? previous.fact.event.input : undefined;
  if (recorded?.kind === 'evidence-collection-revalidated' && previous?.receipt.state !== 'ignored'
    && (collector.state === 'reported' || previous?.receipt.state === 'consumed')
    && recorded.reportKey === reportKey && sameTask(recorded.task, task) && equal(recorded.basis, register.basis)) {
    return { key, task, basis: register.basis, reportKey, state: 'recorded' };
  }
  if (collector.state !== 'reported') return;
  const scope = blockedRoutingProjection(ledger, value);
  if (revisionParksNode(value) || !equal(register.basis, audit.basis) || scope?.decision && !['wait', 'compromise'].includes(scope.decision.option)) return;
  return { key, task, basis: audit.basis, reportKey, state: 'eligible' };
}

function collectionReverificationKey(value: StoredInstance, task: DurableTaskBinding, basis: DurableEvidenceAuditBasis, reportKey: string): string {
  return 'evidence-collection-revalidated:' + digest(stableJson([value.ref, value.recovery?.executionId, value.stepId,
    value.entry, value.attempt, task, basis, reportKey]));
}

const evidenceReverifiedWakeSuffix = ':reverified:';
export function isEvidenceReverifiedOperationsWake(key: string): boolean {
  return key.startsWith('model:a11-wake:') && key.includes(evidenceReverifiedWakeSuffix);
}

export function evidenceReverifiedOperationsWake(ledger: DurableLedger, value: StoredInstance, parent: DurablePendingTask | undefined) {
  const flowId = value.graph?.flowId;
  if (!parent || parent.state !== 'pending' || parent.outcome || parent.report || parent.evidenceWorkOrder || parent.workItemId
    || parent.capability !== 'operations-implementation' || parent.roleId !== 'convener' || parent.task.stage !== 'A11'
    || parent.stepId !== value.stepId || parent.attempt !== value.attempt || !flowId || parent.flowId !== flowId
    || !workflowOwnsDispatch(value) || blockedRoutingProjection(ledger, value) || a11DispositionProjection(ledger, value)?.state === 'parked') return;
  if (revisionParksNode(value)) return;
  const audit = evidenceAuditProjection(ledger, value);
  const proof = evidenceCollectionReverification(ledger, value, audit);
  if (!audit || audit.missing.length || proof?.state !== 'recorded' || !sameAuditBasis(proof.basis, audit.basis)
    || audit.basis.generation < proof.basis.generation) return;
  const collector = value.graph?.tasks.find(task => sameTask(task.task, proof.task) && task.flowId === flowId
    && task.stepId === value.stepId && task.attempt === value.attempt && task.state === 'reported' && task.report?.key === proof.reportKey);
  if (!collector?.evidenceWorkOrder || !sameTask(collector.evidenceWorkOrder.parentTask, parent.task)
    || !sameAuditBasis(collector.evidenceWorkOrder.basis, proof.basis) || collector.evidenceWorkOrder.basis.generation + 1 !== proof.basis.generation) return;
  const row = ledger.fact(value.ref.instanceId, proof.key);
  if (row?.receipt.state !== 'consumed' || row.fact.kind !== 'capability-event' || row.fact.stepId !== value.stepId
    || row.fact.attempt !== value.attempt || row.fact.event.flowId !== flowId || row.fact.event.source.roleId !== 'host'
    || row.fact.event.source.originId !== value.ref.instanceId || row.fact.event.source.parentTaskId !== value.ref.instanceId) return;
  const revalidated = row.fact.event.input;
  if (revalidated.kind !== 'evidence-collection-revalidated' || revalidated.missing.length
    || revalidated.reportKey !== proof.reportKey || !sameTask(revalidated.task, collector.task) || !equal(revalidated.basis, proof.basis)) return;
  return { key: a11OperationsWakeModelKey(collector) + evidenceReverifiedWakeSuffix + proof.key, generation: audit.basis.generation };
}

/** Rehydrate the display receipt from the immutable execution original, including older recorded rows. */
export function auditCommandReceipt(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  record: DurableEvidenceAuditRecord): DurableEvidenceAuditRecord['commandReceipt'] {
  if (record.source !== 'task-command') return;
  if (record.reusedCollection) {
    const collector = value.graph?.tasks.find(task => sameTask(record.collectionTask, task.task));
    if (!collector?.evidenceWorkOrder || !record.collectionReport || !equal(collector.report?.evidence, record.collectionReport)
      || !sameAuditBasis(collector.evidenceWorkOrder.basis, basis) || collector.evidenceWorkOrder.basis.generation > basis.generation) return;
    const handback = evidenceHandbackFor(ledger, value, collector);
    const formal = evidenceFormalRecoveryGrant(ledger, value, collector);
    const report = evidenceCollectionReportSource(ledger, value, collector, record.collectionReport, formal?.key ?? handback?.key);
    if (!report?.evidence?.some(item => {
      const claim = commandEvidenceClaim(item.text) as (ReturnType<typeof commandEvidenceClaim> & { source?: string; path?: string });
      return claim?.source === 'task-command' && claim.path === '' && claim.requirementId === record.requirementId
        && claim.receiptId === record.sourceId && claim.case === record.case && (claim.behavior === undefined || claim.behavior === record.behavior);
    })) return;
    return previousCollectorReceipt(ledger, value, basis, record);
  }
  const row = ledger.fact(value.ref.instanceId, record.sourceId);
  const input = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  const command = input?.kind === 'evidence-execution-recorded' && sameAuditBasis(input.basis, basis) && input.basis.generation <= basis.generation
    && sameTask(record.sourceTask, input.task) ? input
    : input?.kind === 'implementation-self-test' && input.receipt.candidateOid === basis.candidateOid
      && sameTask(record.sourceTask, input.receipt.task) ? input.receipt : undefined;
  if (!command) return;
  const receipt = 'receipt' in command ? command.receipt : command.executionEvidence;
  if (!receipt || receipt.path !== 'ans-evidence/' + receipt.sha256
    || record.outcome !== (command.exitCode === 0 ? 'executed' : 'failed')) return;
  const observed = readCommandObservation(ledger, value, receipt);
  if (!observed || !equal(command.argv, observed.argv) || command.exitCode !== observed.outcome.exitCode
    || command.turnId !== observed.turnId || command.toolCallId !== observed.toolCallId || observed.roleId !== record.sourceTask?.roleId) return;
  if (record.case) {
    if (!observedCommandCase(observed, { behavior: record.behavior }, record.case)) return;
    if (input?.kind === 'evidence-execution-recorded') {
      const collector = value.graph?.tasks.find(task => sameTask(task.task, input.task));
      if (observed.strictAudit?.status !== 'passed' || !hashValid(observed.strictAudit.digest)
        || collector?.evidenceWorkOrder?.basis.generation !== input.basis.generation
        || !sameAuditBasis(collector.evidenceWorkOrder.basis, basis)) return;
    }
    if (input?.kind === 'implementation-self-test') {
      const owner = value.graph?.tasks.find(task => sameTask(task.task, input.receipt.task)
        && equal(task.workOrder?.standard, basis.standard));
      if (!owner || !acceptedImplementationCoverage(ledger, value, owner, basis.candidateOid).some(row =>
        row.key === record.sourceId && row.requirement.id === record.requirementId && row.case === record.case
        && (row.requirement.behavior === undefined || row.requirement.behavior === record.behavior))) return;
    }
    if (record.collectionReport || record.collectionTask) {
      const collector = value.graph?.tasks.find(task => sameTask(record.collectionTask, task.task));
      if (!collector?.evidenceWorkOrder || !record.collectionReport || !equal(collector.report?.evidence, record.collectionReport)
        || !sameAuditBasis(collector.evidenceWorkOrder.basis, basis) || collector.evidenceWorkOrder.basis.generation > basis.generation
        || input?.kind === 'evidence-execution-recorded' && !sameTask(collector.task, input.task)) return;
      const handback = evidenceHandbackFor(ledger, value, collector);
      const formal = evidenceFormalRecoveryGrant(ledger, value, collector);
      const report = evidenceCollectionReportSource(ledger, value, collector, record.collectionReport, formal?.key ?? record.collectionHandback?.key);
      if (!report || (handback && (!record.collectionHandback || !equal(record.collectionHandback, {
        key: handback.key, originalReport: handback.originalReport, originalTurnId: handback.originalTurnId, reportTurnId: report.source.turnId,
      }))) || (!handback && record.collectionHandback)
        || input?.kind === 'evidence-execution-recorded' && (handback
          ? input.turnId !== handback.originalTurnId || !equal(input.basis, handback.basis) || !handback.executionKeys.includes(record.sourceId)
          : report.source.turnId !== input.turnId)
        || !(report.evidence ?? []).some(evidence => {
          const claim = commandEvidenceClaim(evidence.text) as (ReturnType<typeof commandEvidenceClaim> & { source?: string; path?: string });
          return claim?.source === 'task-command' && claim.path === '' && claim.requirementId === record.requirementId
            && claim.receiptId === record.sourceId && claim.case === record.case
            && (claim.behavior === undefined || claim.behavior === record.behavior);
        })) return;
    }
  }
  const counts = observed.output?.stdout?.split(/\r?\n/)
    .flatMap(line => /^(?:#|ℹ)\s+(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)\s*$/u.exec(line)?.[0] ?? [])
    .slice(-8);
  const testSummary = counts && ['tests', 'pass', 'fail'].every(name => counts.some(line => line.includes(' ' + name + ' ')))
    ? counts.join('\n') : undefined;
  return { argv: command.argv, exitCode: command.exitCode, candidateOid: basis.candidateOid,
    generation: basis.generation, receipt, ...('basis' in command ? { executionGeneration: command.basis.generation } : {}),
    ...(testSummary ? { testSummary } : {}) };
}

export function validAuditCommandRecords(records: readonly DurableEvidenceAuditRecord[]): DurableEvidenceAuditRecord[] {
  const commands = records.filter(record => record.source === 'task-command' && record.case && record.commandReceipt?.exitCode === 0);
  return records.filter(record => record.source !== 'task-command' || !!record.case && record.commandReceipt?.exitCode === 0
    && !commands.some(other => record.case === other.case && (record.requirementId !== other.requirementId || record.behavior !== other.behavior)
      && (record.sourceId === other.sourceId || commandCaseSourcesOverlap(record.commandReceipt!.argv, other.commandReceipt!.argv))));
}

const verificationRowId = (requirement: DurableVerificationRequirement) => digest(stableJson(requirement));

function evidenceForRequirement(requirement: DurableVerificationRequirement, records: readonly DurableEvidenceAuditRecord[]) {
  return records.filter(row => row.requirementId === requirement.id && row.source === requirement.source
    && (row.source !== 'task-command' || row.outcome === 'executed' && requirement.behavior === row.behavior)
    && (!requirement.paths?.length || !!row.artifact && requirement.paths.includes(row.artifact.path)));
}

function actualMissingEvidence(requirements: readonly DurableVerificationRequirement[], records: readonly DurableEvidenceAuditRecord[]) {
  const usable = validAuditCommandRecords(records);
  return verificationBehaviorGroups(requirements).flatMap(requirement => {
    const rows = evidenceForRequirement(requirement, usable);
    const artifact = !requirement.paths?.length || requirement.paths.every(path => rows.some(row => row.artifact?.path === path));
    if (rows.length && artifact) return [];
    const reason = requirement.source === 'external-session' ? '当前批准执行通道没有可核实的同候选外部会话来源。'
      : requirement.capability === 'approved-build' ? '当前构建通道缺同一次批准进程所产生的前后原件摘要及获批产物绑定。'
      : requirement.source === 'task-command' ? `缺少已签发行为「${requirement.behavior ?? requirement.id}」的实际通过用例及对应回执。`
      : '缺少当前签发项所需的可核验证据。';
    return [{ requirement, reason, existingEvidenceIds: rows.map(row => row.id).sort() }];
  });
}

function groupMissingEvidence(rows: readonly { requirementId: string; reason: string }[]): DurableEvidenceCollectionMissing[] {
  const missing = new Map<string, Set<string>>();
  for (const row of rows) {
    const reasons = missing.get(row.requirementId) ?? new Set<string>();
    reasons.add(row.reason);
    missing.set(row.requirementId, reasons);
  }
  return [...missing].map(([requirementId, reasons]) => ({ requirementId, reason: [...reasons].join(' ') }));
}

export function missingAuditEvidence(requirements: readonly DurableVerificationRequirement[], records: readonly DurableEvidenceAuditRecord[]): DurableEvidenceCollectionMissing[] {
  return groupMissingEvidence(actualMissingEvidence(requirements, records).map(({ requirement, reason }) => ({ requirementId: requirement.id, reason })));
}

function selectableMissingRows(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  missing: ReturnType<typeof actualMissingEvidence>, records: readonly DurableEvidenceAuditRecord[]): DurableMissingEvidenceRow[] {
  const observedFailures = ledger.facts(value.ref.instanceId).flatMap(row => {
    const input = row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
    return input?.kind === 'evidence-execution-recorded' && input.exitCode !== 0 && sameAuditBasis(input.basis, basis)
      && input.basis.generation <= basis.generation ? [input.argv] : [];
  });
  return missing.flatMap(({ requirement, reason, existingEvidenceIds }) => {
    if (!requirement.source || ['workspace-browser', 'workspace-build', 'workspace-preview'].includes(requirement.capability)
      || records.some(record => record.outcome === 'failed' && record.requirementId === requirement.id
      && record.source === requirement.source && record.behavior === requirement.behavior)
      || requirement.source === 'task-command' && observedFailures.some(argv => !requirement.command || equal(argv, requirement.command))) return [];
    return [{ rowId: verificationRowId(requirement), requirementId: requirement.id, source: requirement.source,
      ...(requirement.behavior === undefined ? {} : { behavior: requirement.behavior }), paths: requirement.paths ?? [], reason, existingEvidenceIds,
      impact: '独立审计将把本项按客户接受未验证记载，保留当前签发要求和缺证。' }];
  });
}

type MissingEvidenceFact = Extract<DurableCapabilityEvent['input'], { kind: 'customer-missing-evidence-accepted' }>;

export function pendingMissingEvidenceDecision(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection | undefined): boolean {
  return !!scope && ledger.facts(value.ref.instanceId, true).some(row => row.fact.kind === 'capability-event'
    && row.fact.stepId === value.stepId && row.fact.attempt === value.attempt && row.fact.event.input.kind === 'customer-missing-evidence-accepted'
    && equal(row.fact.event.input.decision.scopeBinding, scope.binding));
}

function acceptedMissingRows(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  collector: DurablePendingTask | undefined, eligible: readonly DurableMissingEvidenceRow[]): DurableAcceptedMissingEvidenceRow[] {
  if (!collector?.evidenceWorkOrder || collector.task.stage !== 'A11') return [];
  const chosen = new Map<string, DurableAcceptedMissingEvidenceRow>();
  for (const row of ledger.facts(value.ref.instanceId)) {
    if (row.receipt.state !== 'consumed' || row.fact.kind !== 'capability-event') continue;
    const input = row.fact.event.input;
    if (input.kind !== 'customer-missing-evidence-accepted' || input.executionId !== engineExecutionId(value)
      || row.fact.event.flowId !== collector.flowId || row.fact.stepId !== collector.stepId || row.fact.attempt !== collector.attempt
      || !sameTask(input.task, collector.evidenceWorkOrder.parentTask) || !sameAuditBasis(input.basis, basis)
      || input.basis.generation > basis.generation || input.decision.provenance?.source !== 'customer'
      || row.fact.key !== 'customer-missing-evidence-accepted:' + input.decision.digest
      || digest(stableJson(row.fact)) !== row.fingerprint) continue;
    for (const selected of input.rows) {
      if (eligible.some(current => equal(current, selected))) chosen.set(selected.rowId, { ...selected, decisionKey: row.fact.key });
    }
  }
  return [...chosen.values()].sort((a, b) => a.rowId.localeCompare(b.rowId));
}

function evidenceDecisionRegistration(ledger: DurableLedger, value: StoredInstance, collector: DurablePendingTask | undefined,
  basis: DurableEvidenceAuditBasis): StoredFact | undefined {
  if (!collector?.report || !collector.evidenceWorkOrder || !sameAuditBasis(collector.evidenceWorkOrder.basis, basis)) return;
  const row = ledger.fact(value.ref.instanceId, 'evidence-collection-recorded:' + collector.taskId + ':' + collector.report.key);
  const event = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event : undefined;
  const input = event?.input;
  if (!event || input?.kind !== 'evidence-collection-recorded' || event.flowId !== collector.flowId || event.stepId !== collector.stepId || event.attempt !== collector.attempt
    || event.source.roleId !== 'host' || event.source.originId !== value.ref.instanceId || event.source.parentTaskId !== value.ref.instanceId
    || !sameTask(input.task, collector.task) || input.reportKey !== collector.report.key
    || !sameAuditBasis(input.basis, basis) || input.basis.generation <= collector.evidenceWorkOrder.basis.generation || input.basis.generation > basis.generation) return;
  const formal = evidenceFormalRecoveryGrant(ledger, value, collector);
  const handback = evidenceHandbackFor(ledger, value, collector);
  const report = evidenceCollectionReportSource(ledger, value, collector, collector.report.evidence, formal?.key ?? handback?.key);
  if (report && 'report:' + report.reportId === collector.report.key) return row;
}

function missingEvidenceCard(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection | undefined,
  basis: DurableEvidenceAuditBasis, collector: DurablePendingTask | undefined, rows: readonly DurableMissingEvidenceRow[]): DurableMissingEvidenceDecisionCard | undefined {
  if (!scope || scope.decision && scope.decision.option !== 'wait' || scope.resumePending || !rows.length
    || !collector?.evidenceWorkOrder || collector.state !== 'reported' || !collector.report || value.engine !== 'healthy' || revisionParksNode(value)
    || !evidenceDecisionRegistration(ledger, value, collector, basis)
    || !replaceableEvidenceScope(value, scope, basis, collector.evidenceWorkOrder.parentTask)) return;
  const previousReply = ledger.facts(value.ref.instanceId).findLast(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
    && row.fact.event.input.kind === 'blocked-scope-replied' && equal(row.fact.event.input.reply.card, scope.binding));
  if (previousReply?.fact.kind === 'capability-event' && previousReply.fact.event.input.kind === 'blocked-scope-replied'
    && ledger.effect(value.ref.instanceId, previousReply.fact.event.input.reply.effectKey)?.state !== 'succeeded') return;
  const identity = digest(stableJson([value.ref, engineExecutionId(value), scope.origin, scope.binding, basis, rows]));
  return { requestId: 'workflow-missing-evidence:' + identity, digest: identity, generation: basis.generation, scopeBinding: scope.binding, basis, rows };
}

export function chosenMissingEvidenceRows(card: DurableMissingEvidenceDecisionCard | undefined,
  input: DurableAcceptMissingEvidenceInput): DurableMissingEvidenceRow[] | undefined {
  if (!card || input.provenance?.source !== 'customer' || card.requestId !== input.requestId || card.digest !== input.digest || card.generation !== input.generation
    || !equal(card.scopeBinding, input.scopeBinding) || !Array.isArray(input.rowIds) || !input.rowIds.length || new Set(input.rowIds).size !== input.rowIds.length) return;
  const rows = card.rows.filter(row => input.rowIds.includes(row.rowId));
  return rows.length === input.rowIds.length ? rows : undefined;
}

export function missingEvidenceAfterChoice(audit: DurableEvidenceAuditProjection, rows: readonly DurableMissingEvidenceRow[]): DurableEvidenceCollectionMissing[] {
  return groupMissingEvidence(unverifiedRequirements(audit, rows));
}

export function unverifiedRequirements(audit: DurableEvidenceAuditProjection, rows: readonly DurableMissingEvidenceRow[] = []) {
  const covered = new Set([...rows, ...(audit.acceptedMissingEvidence ?? [])].map(row => row.rowId));
  return actualMissingEvidence(audit.requirements, audit.records)
    .filter(({ requirement }) => !covered.has(verificationRowId(requirement)))
    .map(({ requirement, reason }) => ({ requirementId: requirement.id, requirement, reason }));
}

export function customerMissingEvidenceCloseKey(key: string): boolean {
  return key.startsWith('model:a11-wake:') && key.includes(':accepted-missing:');
}

export function evidenceAuditProjection(ledger: DurableLedger, value: StoredInstance): DurableEvidenceAuditProjection | undefined {
  const configuration = evidenceAuditConfiguration(value);
  const action = activeAction(value);
  const id = value.ref.instanceId;
  const facts = ledger.facts(id).flatMap(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
    && (!['evidence-revision-limit-exhausted', 'customer-missing-evidence-accepted', 'execution-contract-evidence-recorded'].includes(row.fact.event.input.kind)
      || row.receipt.state === 'consumed') ? [row.fact.event.input] : []);
  const legacy = facts.findLast(event => event.kind === 'evidence-audit-blocked' && event.legacy && event.scope.origin.entry === value.entry);
  if (!configuration) {
    const original = value.task ?? value.implementation?.task;
    if ((action === 'b3-implement-and-accept' || action === 'b4-customer-merge-main') && value.status === 'waiting'
      && value.scope?.evidenceRequirements?.length && value.baseline && value.analysisReport && original) {
      const produced = ledger.effects(id).findLast(effect => effect.intent.kind === 'task-commit' && effect.state === 'succeeded'
        && sameTask(effect.intent.task, original) && effect.intent.expected?.branch === value.baseline?.branch);
      const candidateOid = produced?.result?.result?.oid;
      if (typeof candidateOid !== 'string' || !oidValid(candidateOid)) return;
      const current = facts.findLast(event => event.kind === 'evidence-audit-blocked' && event.scope.origin.entry === value.entry);
      const basis = { candidateOid, branch: value.baseline.branch, standard: value.analysisReport.evidence, generation: 1,
        approvalDigest: scopeGovernanceDigest(value) };
      const authority = value.scope.evidenceAuthorization;
      if (authority?.decision === 'approve') {
        const requirements = authority.requirements.map(requirement => ({ id: requirement.requirementId, stage: 'A12b' as const,
          capability: 'module-inspection' as const, evidence: ['file' as const], behavior: requirement.reason,
          source: 'candidate-file' as const, paths: requirement.paths }));
        return projectAuditCollection(ledger, value, basis, requirements, authority.roleId, facts, action === 'b4-customer-merge-main');
      }
      const missing = value.scope.evidenceRequirements.map(row => ({ requirementId: row.requirementId,
        reason: 'B2 同一范围缺已批准的独立取证工单及写域。' }));
      return { basis, requirements: [], state: current ? 'blocked' : 'collecting', records: [], missing, writePaths: [] };
    }
    if (legacy?.kind !== 'evidence-audit-blocked' || value.status !== 'waiting') return;
    return { basis: legacy.basis, state: 'blocked', legacy: true, requirements: [], auditTask: legacy.task, records: [], missing: legacy.missing, writePaths: [] };
  }
  const plan = currentVerificationPlan(ledger, value);
  const candidate = action === 'operations-implementation' ? implementationAggregate(ledger, value)?.tipOid
    : value.graph?.proofs.implementationTip;
  if (!plan || !candidate || !value.baseline || value.status !== 'waiting'
    || !['operations-implementation', 'independent-assessment', 'archive-acceptance', 'customer-publish'].includes(action ?? '')) return;
  const basis = { candidateOid: candidate, branch: value.baseline.branch, standard: plan.standard,
    approvalDigest: scopeGovernanceDigest(value), generation: 1 };
  return projectAuditCollection(ledger, value, basis, verificationBehaviorGroups(plan.requirements.filter(item => item.stage === 'A12b')), configuration.collectorRoleId, facts, false);
}

function consumedAuditEvent(ledger: DurableLedger, value: StoredInstance, key: string): DurableCapabilityEvent | undefined {
  const row = ledger.fact(value.ref.instanceId, key);
  if (row?.receipt.state === 'consumed' && row.fact.kind === 'capability-event' && row.fact.stepId === value.stepId
    && row.fact.attempt === value.attempt && row.fact.event.flowId === value.graph?.flowId) return row.fact.event;
}

function consumedEvidenceRoute(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  scope: DurableBlockedRoutingProjection | undefined, collectorRoleId: string): boolean {
  const route = scope?.evidenceRoute;
  if (!scope?.evidenceAuditKey || !route || route.roleId !== collectorRoleId || route.fromGeneration !== scope.binding.generation
    || scope.origin.entry !== value.entry || scope.origin.stepId !== value.stepId || scope.origin.attempt !== value.attempt
    || scope.candidateOid !== basis.candidateOid || scope.governanceDigest !== basis.approvalDigest || !equal(scope.document, basis.standard)) return false;
  const decision = consumedAuditEvent(ledger, value, 'blocked-scope-decided:' + scope.binding.requestId)?.input;
  const resumed = consumedAuditEvent(ledger, value, 'blocked-scope-resumed:' + scope.binding.requestId)?.input;
  return decision?.kind === 'blocked-scope-decided' && decision.decision.option === 'route'
    && equal(scope.binding, { requestId: decision.decision.requestId, generation: decision.decision.generation, digest: decision.decision.digest })
    && resumed?.kind === 'blocked-scope-resumed' && resumed.evidenceAction === 'route'
    && resumed.requestId === scope.binding.requestId && equal(resumed.evidence, scope.document);
}

function routedEvidencePredecessor(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  scope: DurableBlockedRoutingProjection, collectorRoleId: string, successor: DurablePendingTask | undefined) {
  const route = scope.evidenceRoute!;
  const id = value.ref.instanceId;
  if (successor && (!successor.evidenceWorkOrder || !equal(successor.evidenceWorkOrder.approvedArtifacts, route.artifacts)
    || successor.evidenceWorkOrder.basis.generation !== route.fromGeneration + 1 || !sameTask(successor.evidenceWorkOrder.parentTask, scope.origin.task))) return;
  const predecessor = value.graph?.tasks.findLast(task => task.evidenceWorkOrder && task.stepId === value.stepId && task.attempt === value.attempt
    && task.flowId === value.graph?.flowId && task.roleId === collectorRoleId && task.task.stage === 'A11'
    && sameTask(task.evidenceWorkOrder.parentTask, scope.origin.task) && sameAuditBasis(task.evidenceWorkOrder.basis, basis)
    && task.evidenceWorkOrder.basis.generation < route.fromGeneration + 1);
  if (!predecessor?.report || !predecessor.bindingKey || predecessor.outcome !== 'rework' || !predecessor.evidenceWorkOrder) return;
  const dispatch = consumedAuditEvent(ledger, value, predecessor.bindingKey);
  const reportKey = predecessor.report.key;
  const registrationKey = 'evidence-collection-recorded:' + predecessor.taskId + ':' + reportKey;
  const registered = consumedAuditEvent(ledger, value, registrationKey)?.input;
  if (dispatch?.input.kind !== 'evidence-collection-dispatched' || dispatch.source.roleId !== scope.origin.task.roleId
    || dispatch.source.parentTaskId !== scope.origin.task.taskId || !equal(dispatch.input.workOrder, predecessor.evidenceWorkOrder)
    || registered?.kind !== 'evidence-collection-recorded') return;
  if (!sameTask(registered.task, predecessor.task) || registered.reportKey !== reportKey || !sameAuditBasis(registered.basis, basis)
    || registered.basis.generation <= predecessor.evidenceWorkOrder.basis.generation || registered.basis.generation > route.fromGeneration) return;
  const handback = evidenceHandbackFor(ledger, value, predecessor);
  const grant = evidenceFormalRecoveryGrant(ledger, value, predecessor);
  const report = evidenceCollectionReportSource(ledger, value, predecessor, predecessor.report.evidence, grant?.key ?? handback?.key);
  const reportRow = ledger.fact(id, reportKey);
  const source = reportRow?.receipt.state !== 'ignored' && reportRow?.fact.kind === 'capability-event' ? reportRow.fact.event : undefined;
  if (!report || 'report:' + report.reportId !== reportKey || source?.input.kind !== 'task-report'
    || source.stepId !== value.stepId || source.attempt !== value.attempt || source.flowId !== predecessor.flowId
    || !sameTask(source.input.task, predecessor.task) || !equal(source.input.evidence, predecessor.report.evidence)
    || source.source.roleId !== predecessor.roleId || source.source.parentTaskId !== predecessor.taskId || source.source.originId !== report.source.turnId) return;
  const proofKey = collectionReverificationKey(value, predecessor.task, registered.basis, reportKey);
  const proof = ledger.fact(id, proofKey);
  if (!proof && !scope.evidenceReverificationKey) return registered;
  const rechecked = consumedAuditEvent(ledger, value, proofKey)?.input;
  if (rechecked?.kind !== 'evidence-collection-revalidated' || scope.evidenceReverificationKey && scope.evidenceReverificationKey !== proofKey) return;
  if (rechecked.previousKey !== registrationKey || rechecked.reportKey !== reportKey || !sameTask(rechecked.task, predecessor.task)
    || !equal(rechecked.basis, registered.basis) || scope.evidenceReverificationKey && !equal(rechecked.replacement?.scope?.binding, scope.binding)) return;
  return rechecked;
}

function projectAuditCollection(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis, requirements: readonly DurableVerificationRequirement[],
  collectorRoleId: string, facts: readonly DurableCapabilityEvent['input'][], completedLegacyB3: boolean): DurableEvidenceAuditProjection {
  const opened = facts.findLast(event => event.kind === 'evidence-audit-blocked' && !event.legacy
    && event.scope.origin.entry === value.entry && sameAuditBasis(event.basis, basis));
  const scope = opened?.kind === 'evidence-audit-blocked' ? currentEvidenceAuditScope(facts, opened.scope) : undefined;
  const inA11 = activeAction(value) === 'operations-implementation';
  const route = scope && ledger.fact(value.ref.instanceId, 'blocked-scope-resumed:' + scope.binding.requestId);
  const resumed = (inA11 ? consumedEvidenceRoute(ledger, value, basis, scope, collectorRoleId)
    : route?.receipt.state !== 'ignored' && route?.fact.kind === 'capability-event'
      && route.fact.event.input.kind === 'blocked-scope-resumed' && route.fact.event.input.evidenceAction === 'route') ? scope : undefined;
  const refresh = facts.findLast(event => event.kind === 'assessment-disposition-recorded'
    && (event.disposition.kind === 'evidence' || event.disposition.kind === 'scope' && event.disposition.scopeRevision)
    && 'assessment-disposition-recorded:' + event.disposition.key === value.graph?.proofs['assessment-disposition']
    && sameAuditBasis(event.disposition.basis, basis));
  const minimumGeneration = Math.max(resumed ? resumed.binding.generation + 1 : 1,
    refresh?.kind === 'assessment-disposition-recorded' ? refresh.disposition.basis.generation + 1 : 1);
  const collector = value.graph?.tasks.findLast(task => !!task.evidenceWorkOrder && task.evidenceWorkOrder.basis.generation >= minimumGeneration
    && sameAuditBasis(task.evidenceWorkOrder.basis, basis));
  const recorded = collector && facts.findLast(event => (event.kind === 'evidence-collection-recorded' || event.kind === 'evidence-collection-revalidated')
    && sameTask(event.task, collector.task) && sameAuditBasis(event.basis, basis));
  const latest = recorded?.kind === 'evidence-collection-recorded' || recorded?.kind === 'evidence-collection-revalidated' ? recorded : undefined;
  const previousGeneration = facts.reduce((highest, event) => {
    const previous = event.kind === 'evidence-collection-dispatched' ? event.workOrder.basis
      : event.kind === 'evidence-collection-recorded' || event.kind === 'evidence-audit-blocked' && !event.legacy ? event.basis : undefined;
    return previous && !sameAuditBasis(previous, basis) ? Math.max(highest, previous.generation) : highest;
  }, 0);
  const generation = Math.max(latest?.basis.generation ?? collector?.evidenceWorkOrder?.basis.generation ?? previousGeneration + 1,
    minimumGeneration, opened?.kind === 'evidence-audit-blocked' ? opened.basis.generation : 1);
  const predecessor = !latest && inA11 && resumed ? routedEvidencePredecessor(ledger, value, basis, resumed, collectorRoleId, collector) : undefined;
  const direct = !collector && value.definition.schema === 2 && value.definition.executionContract && facts.findLast(event =>
    event.kind === 'execution-contract-evidence-recorded' && sameAuditBasis(event.basis, basis) && event.basis.generation === generation);
  const records = (latest?.records ?? predecessor?.records ?? (direct && direct.kind === 'execution-contract-evidence-recorded' ? direct.records : []))
    .flatMap(({ commandReceipt: _recorded, ...record }) => {
    const commandReceipt = auditCommandReceipt(ledger, value, { ...basis, generation }, record);
    if (predecessor) {
      if (!requirements.some(requirement => requirement.id === record.requirementId && requirement.source === record.source
        && (record.source === 'task-command' ? requirement.behavior === record.behavior : record.source === 'candidate-file'
          ? !!record.artifact && requirement.paths?.includes(record.artifact.path) : record.source === 'candidate-commit'))) return [];
      if (record.source === 'task-command' && (!record.case || commandReceipt?.exitCode !== 0)) return [];
      if (record.source === 'candidate-commit' && record.sourceId !== basis.candidateOid) return [];
      if (record.source === 'candidate-file') {
        const artifact = record.artifact;
        if (!artifact || !hashValid(artifact.sha256) || !safePath(artifact.path) || record.sourceId !== basis.candidateOid + ':' + artifact.path) return [];
      }
    }
    return [commandReceipt ? { ...record, commandReceipt } : record];
  });
  const blocker = scope?.binding.generation === generation;
  const auditor = value.graph?.tasks.findLast(task => task.capability === 'independent-assessment'
    && (activeAction(value) === 'independent-assessment' ? task.stepId === value.stepId && task.attempt === value.attempt
      : task.evidenceAuditGeneration === generation && task.outcome === 'accepted'));
  const hasHistoricalCommands = records.some(record => record.source === 'task-command' && !record.case);
  const historicalCompletion = latest && collector?.outcome === 'accepted' && hasHistoricalCommands
    && historicalAuditCompletion(ledger, value, { ...basis, generation }, requirements, records, auditor);
  const currentBasis = { ...basis, generation };
  const raw = historicalCompletion ? [] : actualMissingEvidence(requirements, records);
  const selectable = collector?.task.stage === 'A11' && raw.length ? selectableMissingRows(ledger, value, currentBasis, raw, records) : [];
  const accepted = selectable.length ? acceptedMissingRows(ledger, value, currentBasis, collector, selectable) : [];
  const verifiedEvidenceRows = accepted.length ? verificationBehaviorGroups(requirements).flatMap(requirement => {
    if (!requirement.source || raw.some(row => verificationRowId(row.requirement) === verificationRowId(requirement))) return [];
    return [{ rowId: verificationRowId(requirement), requirementId: requirement.id, source: requirement.source,
      behavior: requirement.behavior, paths: requirement.paths ?? [], evidenceIds: evidenceForRequirement(requirement, validAuditCommandRecords(records)).map(record => record.id) }];
  }) : undefined;
  const remaining = raw.filter(({ requirement }) => !accepted.some(row => row.rowId === verificationRowId(requirement)));
  const missing = groupMissingEvidence(remaining.map(({ requirement, reason }) => ({ requirementId: requirement.id, reason })));
  const decided = scope && facts.findLast(event => event.kind === 'blocked-scope-decided' && event.decision.requestId === scope.binding.requestId);
  const cardScope = scope && decided?.kind === 'blocked-scope-decided' ? { ...scope, decision: decided.decision } : scope;
  const missingEvidenceDecision = inA11 && blocker ? missingEvidenceCard(ledger, value, cardScope, currentBasis, collector,
    selectable.filter(row => !accepted.some(chosen => chosen.rowId === row.rowId))) : undefined;
  const parentTask = collector?.evidenceWorkOrder?.parentTask;
  const missingEvidenceClose = inA11 && !scope && parentTask && collector?.report && accepted.length && !missing.length
    && (collector.state === 'reported' || collector.state === 'accepted')
    && evidenceDecisionRegistration(ledger, value, collector, currentBasis)?.receipt.state === 'consumed' ? {
      key: a11OperationsWakeModelKey(collector).slice('model:'.length) + ':accepted-missing:' + digest(stableJson([currentBasis, accepted])),
      reportKey: collector.report.key, parentTask,
    } : undefined;
  const ready = !missing.length && (collector?.outcome === 'accepted' && !!latest || !!direct);
  const completed = ready && (auditor?.outcome === 'accepted' || completedLegacyB3);
  const handback = collector && evidenceHandbackFor(ledger, value, collector);
  return { basis: { ...basis, generation }, requirements, collectorRoleId,
    state: completed ? 'audited' : ready ? 'ready' : blocker ? 'blocked' : 'collecting',
    ...(historicalCompletion ? { historicalCompletion: true as const } : {}),
    ...(!collector && resumed?.evidenceRoute ? { route: { ...resumed.evidenceRoute,
      requestId: resumed.binding.requestId, parentTask: resumed.origin.task } } : {}),
    collector: collector?.task, auditTask: auditor?.task, records, missing, writePaths: collector?.evidenceWorkOrder?.writePaths ?? [],
    ...(accepted.length ? { acceptedMissingEvidence: accepted, verifiedEvidenceRows,
      actualMissing: groupMissingEvidence(raw.map(({ requirement, reason }) => ({ requirementId: requirement.id, reason }))) } : {}),
    ...(missingEvidenceDecision ? { missingEvidenceDecision } : {}), ...(missingEvidenceClose ? { missingEvidenceClose } : {}),
    ...(value.recovery || collector?.evidenceWorkOrder?.approvedArtifacts || inA11 && resumed?.evidenceRoute ? { reuseOnly: true as const } : {}),
    ...(handback ? { handback } : {}) };
}

function historicalAuditCompletion(ledger: DurableLedger, value: StoredInstance, basis: DurableEvidenceAuditBasis,
  requirements: readonly DurableVerificationRequirement[], records: readonly DurableEvidenceAuditRecord[], auditor: DurablePendingTask | undefined): boolean {
  if (!auditor?.report || auditor.outcome !== 'accepted' || auditor.evidenceAuditGeneration !== basis.generation
    || !['archive-acceptance', 'customer-publish'].includes(activeAction(value) ?? '')
    || records.some(record => record.source === 'task-command' && record.commandReceipt?.exitCode !== 0)
    || missingAuditEvidence(requirements.filter(requirement => requirement.source !== 'task-command'), records).length) return false;
  const id = value.ref.instanceId;
  const report = runtimeReportFromEvidence(ledger, value, auditor.report.evidence);
  const row = ledger.fact(id, auditor.report.key);
  const event = row?.fact.kind === 'capability-event' && row.fact.event;
  const send = ledger.effect(id, 'model:' + auditor.taskId);
  return !!report && report.origin === 'submitted-report' && report.status === 'completed' && report.taskId === auditor.taskId
    && report.source.roleId === auditor.roleId && auditReportCovers(report, { requirements, records })
    && !!event && row?.receipt.state === 'consumed' && event.input.kind === 'task-report'
    && sameTask(event.input.task, auditor.task) && event.input.evidenceAuditGeneration === basis.generation
    && equal(event.input.evidence, auditor.report.evidence) && event.source.originId === report.source.turnId
    && send?.state === 'succeeded' && send.result?.result?.turnId === report.source.turnId
    && send.intent.expected?.evidenceAuditGeneration === String(basis.generation)
    && ledger.facts(id).some(close => close.receipt.state === 'consumed' && close.fact.kind === 'capability-event'
      && close.fact.event.input.kind === 'task-closed' && sameTask(close.fact.event.input.task, auditor.task)
      && close.fact.event.input.outcome === 'accepted' && close.fact.event.input.reportKey === auditor.report!.key
      && close.fact.event.input.tipOid === basis.candidateOid);
}

export function evidenceAuditDeliveryPermit(ledger: DurableLedger, value: StoredInstance, task: DurableTaskBinding): DurableResult<{ generation?: number }> {
  if (task.stage !== 'A12b') return ok({});
  const assigned = value.graph?.tasks.find(row => sameTask(row.task, task));
  if (assigned?.environmentRecovery) return fail('evidence-audit-execution-retired', '旧独立验收执行任务已退役。');
  const audit = evidenceAuditProjection(ledger, value);
  if (audit?.legacy && audit.state === 'blocked') return fail('evidence-audit-legacy-blocked', '旧冻结标准所需执行或关闭回执缺失。');
  if (!evidenceAuditConfiguration(value)) return ok({});
  return value.engine === 'healthy' && activeAction(value) === 'independent-assessment' && audit?.state === 'ready'
    && assigned?.capability === 'independent-assessment' && sameTask(audit.auditTask, task)
    ? ok({ generation: audit.basis.generation }) : fail('evidence-audit-dispatch-held', '审计派发等待当前候选的正式取证及运营收口。');
}

export function auditReportCovers(report: RuntimeReportSnapshotV1, audit: Pick<DurableEvidenceAuditProjection, 'requirements' | 'records' | 'acceptedMissingEvidence' | 'verifiedEvidenceRows'>): boolean {
  if (report.status !== 'completed') return true;
  if (audit.records.some(record => record.outcome === 'failed')) return false;
  if (audit.acceptedMissingEvidence?.length) return auditReportDistinguishesMissingEvidence(report, audit);
  const expected = [...new Set(audit.requirements.map(req => req.id))].sort();
  const rows = new Map<string, readonly string[]>();
  for (const evidence of report.evidence ?? []) {
    try {
      const row = JSON.parse(evidence.text) as { requirementId?: unknown; evidenceIds?: unknown };
      if (typeof row.requirementId === 'string' && Array.isArray(row.evidenceIds) && row.evidenceIds.every(id => typeof id === 'string')) {
        if (rows.has(row.requirementId)) return false;
        rows.set(row.requirementId, row.evidenceIds);
      }
    } catch { /* Existing documentary evidence references may accompany formal verdict rows. */ }
  }
  return equal([...rows.keys()].sort(), expected) && expected.every(id =>
    equal([...(rows.get(id) ?? [])].sort(), audit.records.filter(row => row.requirementId === id).map(row => row.id).sort()));
}

function auditReportDistinguishesMissingEvidence(report: RuntimeReportSnapshotV1,
  audit: Pick<DurableEvidenceAuditProjection, 'records' | 'acceptedMissingEvidence' | 'verifiedEvidenceRows'>): boolean {
  const accepted = audit.acceptedMissingEvidence ?? [];
  const acceptedIds = new Set(accepted.map(row => row.requirementId));
  const expected = new Map<string, readonly string[]>();
  for (const row of audit.verifiedEvidenceRows ?? []) {
    const key = acceptedIds.has(row.requirementId) ? row.rowId : row.requirementId;
    expected.set(key, [...new Set([...(expected.get(key) ?? []), ...row.evidenceIds])].sort());
  }
  const seen = new Set<string>();
  for (const item of report.evidence ?? []) {
    let row: { requirementId?: string; rowId?: string; decisionKey?: string; disposition?: string; evidenceIds?: string[] };
    try { row = JSON.parse(item.text); } catch { continue; }
    if (!row || typeof row.requirementId !== 'string') continue;
    const exception = row.disposition !== undefined || row.decisionKey !== undefined;
    if (exception) {
      if (row.disposition !== 'customer-accepted-unverified' || row.evidenceIds !== undefined || !row.rowId
        || seen.has(row.rowId) || !accepted.some(item => item.rowId === row.rowId && item.requirementId === row.requirementId && item.decisionKey === row.decisionKey)) return false;
      seen.add(row.rowId);
    } else {
      const mixed = acceptedIds.has(row.requirementId);
      const key = mixed ? row.rowId : row.requirementId;
      if (!key || seen.has(key) || !Array.isArray(row.evidenceIds) || !row.evidenceIds.length
        || mixed && !audit.verifiedEvidenceRows?.some(item => item.rowId === key && item.requirementId === row.requirementId)
        || !equal([...row.evidenceIds].sort(), expected.get(key))) return false;
      seen.add(key);
    }
  }
  return accepted.every(row => seen.has(row.rowId)) && [...expected.keys()].every(key => seen.has(key));
}

export function admitCapability(ledger: DurableLedger, instance: StoredInstance, event: DurableCapabilityEvent,
  trustedLiveSource = false, trustedEnvironment = false, trustedBlockedRouting = false,
  receiptCheckOnly = false, trustedExecutionContract = false): DurableResult<DurableFactReceipt> {
  const state = instance.graph;
  const definition = instance.definition;
  const id = instance.ref.instanceId;
  const { roleId, originId, parentTaskId } = event.source;
  const { stepId, attempt, flowId, input, key } = event;
  if (!state || definition.schema !== 2 || instance.status !== 'waiting') return fail('capability-not-open', '实例没有活动 v2 节点。');
  if (![key, roleId, originId].every(validKey) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(flowId)
    || state.flowId && state.flowId !== flowId) return fail('capability-source-invalid', '业务事实的来源、流程或操作键不匹配。');
  const step = definition.steps[stepId];
  if (!step || !('action' in step)) return fail('capability-not-open', '步骤不在固定定义中。');
  const descriptor = capabilities[step.action];
  const binding = 'task' in input ? state.tasks.find(item => sameTask(item.task, input.task)
    && item.stepId === stepId && item.attempt === attempt && item.flowId === flowId) : undefined;
  if (binding?.capability === 'author-execution-contract' && (input.kind === 'task-report' || input.kind === 'task-closed'))
    return fail('execution-contract-source-invalid', 'Planner 使用专用执行契约提交入口。');
  if (binding?.capability === 'independent-assessment' && acceptancePreparationEnabled(instance)
    && ['task-report', 'task-closed', 'task-dispatch-failed'].includes(input.kind)) {
    const permit = acceptancePreparationPermit(ledger, instance, binding.task);
    if (!permit.ok) return permit;
  }
  const continuation = binding && !binding.outcome && (input.kind === 'task-report' || input.kind === 'task-closed')
    && (instance.attempt === attempt || binding.capability === 'independent-standard' && binding.baselineOid === instance.baseline?.oid
      && state.proofs['standard-open'] === binding.bindingKey);
  if (!continuation && (instance.stepId !== stepId || instance.attempt !== attempt)) {
    return fail('capability-not-current', '步骤、尝试或任务已经退役。');
  }
  const facts = () => ledger.facts(id).filter(item => item.fact.kind === 'capability-event'
    && item.fact.stepId === stepId && item.fact.attempt === attempt && item.receipt.state !== 'ignored');
  const actor = roleId === descriptor.actor;
  const workflowOwned = workflowOwnsDispatch(instance);
  const host = workflowOwned && roleId === 'host' && parentTaskId === id;
  const modelOrigin = (operationKey: string) => {
    const effect = ledger.effect(id, operationKey);
    const turnId = effect?.result?.result?.turnId;
    return effect?.intent.kind === 'model-send' && effect.intent.stepId === stepId && effect.intent.attempt === attempt
      && effect.intent.expected?.roleId === roleId && (effect.state === 'claimed' || turnId === originId && effect.state !== 'not-started');
  };
  const implementationParent = step.action === 'operations-implementation' ? state.tasks.find(task =>
    task.capability === step.action && task.stepId === stepId && task.attempt === attempt && !task.workItemId) : undefined;
  const disposition = implementationParent ? a11DispositionProjection(ledger, instance) : undefined;
  const currentResume = disposition?.state === 'resumed' ? disposition : undefined;
  const resumedChild = !!(binding && currentResume && sameTask(binding.task, currentResume.childTask));
  const resumedModel = currentResume && ledger.effect(id, a11ResumeModelKey(currentResume.key));
  const resetReports = (tasks: readonly DurablePendingTask[]) => {
    for (const task of tasks) {
      const prior = task.report && ledger.fact(id, task.report.key);
      if (prior?.receipt.state === 'pending') consume(ledger, id, prior);
      delete task.report;
      delete task.aggregate;
      task.state = 'pending';
    }
  };
  const retiredParentReport = currentResume?.parentReport && runtimeReportFromEvidence(ledger, instance, currentResume.parentReport.evidence);
  const resumedParentOperation = (operation: string) => {
    if (customerMissingEvidenceCloseKey(operation)) {
      const wake = evidenceAuditProjection(ledger, instance)?.missingEvidenceClose;
      return input.kind === 'evidence-collection-closed' && input.outcome === 'accepted' && !!wake && operation === 'model:' + wake.key
        && sameTask(wake.parentTask, input.parentTask) && wake.reportKey === input.reportKey;
    }
    if (isEvidenceReverifiedOperationsWake(operation)) return input.kind === 'evidence-collection-closed' && input.outcome === 'accepted'
      && operation === evidenceReverifiedOperationsWake(ledger, instance, implementationParent)?.key;
    if (!currentResume) return true;
    const children = implementationChildren(instance);
    const collector = evidenceAuditProjection(ledger, instance)?.collector;
    const collection = state.tasks.find(task => sameTask(collector, task.task) && task.stepId === stepId && task.attempt === attempt
      && sameTask(task.evidenceWorkOrder?.parentTask, implementationParent?.task!));
    if (collection?.report && facts().some(row => {
      const input = row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
      if (!input || input.kind !== 'evidence-collection-recorded' && input.kind !== 'evidence-collection-closed'
        || !sameTask(input.task, collection.task) || input.reportKey !== collection.report?.key) return false;
      return input.kind === 'evidence-collection-recorded' && collection.state === 'reported'
        ? operation === a11OperationsWakeModelKey(collection)
        : input.kind === 'evidence-collection-closed' && collection.outcome === input.outcome
          && operation === 'model:a11-progress:' + collection.taskId + ':' + row.fact.key;
    })) return true;
    const resumedIndex = children.findIndex(child => sameTask(child.task, currentResume.childTask));
    return resumedIndex >= 0 && children.slice(resumedIndex).some(child =>
      child.report && operation === a11OperationsWakeModelKey(child, currentResume)
      || child.outcome && facts().some(row => {
        const input = row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
        return input?.kind === 'task-closed' && sameTask(input.task, child.task)
          && operation === 'model:a11-progress:' + child.taskId + ':' + row.fact.key;
      }));
  };
  const parentEffect = () => implementationParent && ledger.effects(id).find(effect => effect.intent.kind === 'model-send'
    && !effect.intent.key.startsWith(blockedScopeReplyModelPrefix)
    && sameTask(effect.intent.task, implementationParent.task)
    && effect.intent.stepId === stepId && effect.intent.attempt === attempt
    && (!retiredParentReport || retiredParentReport.source.turnId !== originId)
    && (effect.state === 'succeeded' && effect.result?.result?.turnId === originId
      || effect.state === 'claimed' && trustedLiveSource && !effect.result)
    && resumedParentOperation(effect.intent.key));
  const parentTool = () => workflowOwned && roleId === 'convener' && trustedLiveSource && !!implementationParent
    && parentTaskId === implementationParent.taskId && !implementationParent.report && !!parentEffect();
  const b3ParentTool = () => workflowOwned && roleId === 'convener' && trustedLiveSource && step.action === 'b3-implement-and-accept'
    && !!parentTaskId && parentTaskId === instance.task?.parentTaskId && ledger.effects(id).some(effect =>
      effect.intent.kind === 'model-send' && effect.intent.stepId === stepId && effect.intent.attempt === attempt
      && effect.intent.task?.taskId === parentTaskId && effect.intent.task.roleId === roleId
      && effect.state === 'succeeded' && effect.result?.result?.turnId === originId
      && (effect.intent.key === 'model:' + parentTaskId || effect.intent.key.startsWith('model:report:')
        || effect.intent.key.startsWith('model:evidence-b3:') || effect.intent.key.startsWith('model:evidence-route:')));
  if (receiptCheckOnly && (step.action !== 'operations-implementation' || input.kind !== 'task-closed' || input.outcome !== 'accepted'
    || parentEffect()?.state !== 'succeeded'))
    return fail('capability-close-invalid', '回执预核仅支持当前正式接受请求。');
  switch (input.kind) {
    case 'execution-contract-author-rejected': {
      const { diagnostic } = input;
      if (!trustedExecutionContract || !trustedLiveSource || !binding || roleId !== 'chief' || parentTaskId !== id
        || !executionContractPlannerTurn(ledger, instance, input.task, originId)
        || key !== executionContractAuthorRejectionKey(input.task, !!diagnostic.draft)
        || !diagnostic.field || !diagnostic.message || diagnostic.draft
          && (diagnostic.draft.path !== 'ans-evidence/' + diagnostic.draft.sha256 || !hashValid(diagnostic.draft.sha256))) {
        return fail('execution-contract-source-invalid', '契约校验退回须来自当前应用实际派发的 Planner 回合。');
      }
      break;
    }
    case 'execution-contract-author-ended': {
      const rejected = executionContractAuthorRejection(ledger, instance, input.task, input.turnId);
      if (!trustedExecutionContract || !trustedLiveSource || !host || !binding || originId !== input.turnId
        || !executionContractPlannerTurn(ledger, instance, input.task, input.turnId)
        || rejected?.key !== input.rejectionKey || key !== 'execution-contract-author-ended:' + input.task.taskId
        || input.report.path !== 'ans-evidence/' + input.report.sha256 || !hashValid(input.report.sha256)) {
        return fail('execution-contract-source-invalid', '契约退回须绑定同一已确认回合的校验事实和实际结束回执。');
      }
      binding.state = binding.outcome = 'rejected';
      break;
    }
    case 'execution-contract-submitted': {
      const start = readExecutionContractRequirement(instance.metadata);
      if (!trustedExecutionContract || !trustedLiveSource || !binding || roleId !== 'chief' || parentTaskId !== id
        || !executionContractPlannerTurn(ledger, instance, input.task, originId) || !start || input.inputDigest !== start.digest
        || key !== 'execution-contract-submitted:' + binding.taskId || input.artifact.path !== 'ans-evidence/' + input.contractSha256
        || input.artifact.sha256 !== input.contractSha256 || digest(stableJson(input.contract)) !== input.contractSha256
        || !verificationCapabilitiesValid(input.capabilities, true) || input.capabilities.stage !== 'A12a')
        return fail('execution-contract-source-invalid', '执行契约须由实际 Planner 通过同一受派回合提交。');
      binding.state = binding.outcome = 'accepted';
      break;
    }
    case 'execution-contract-decided': {
      const projected = executionContractProjection(ledger, instance);
      const review = projected?.review;
      if (!trustedExecutionContract || !trustedLiveSource || !host || !review || projected.state !== 'awaiting-approval'
        || review.requestId !== input.requestId || review.digest !== input.digest || review.generation !== input.generation
        || key !== 'execution-contract-decided:' + input.requestId || originId !== input.requestId
        || !['approve', 'revise', 'reject'].includes(input.decision) || !input.provenance
        || !decisionProvenanceMatches(input.authority, input.provenance, review)
        || (input.decision === 'revise' ? !validKey(input.feedback ?? '') : input.feedback !== undefined))
        return fail('execution-contract-review-stale', '决定须属于当前主窗口客户或当期有效的业务代决定。');
      break;
    }
    case 'execution-contract-roles-blocked':
    case 'execution-contract-roles-prepared': {
      const projected = executionContractProjection(ledger, instance);
      if (!trustedExecutionContract || !trustedLiveSource || !host || originId !== id || projected?.state !== 'provisioning'
        || instance.engine !== 'healthy' || activeAction(instance) !== 'provision-execution-contract-roles'
        || input.approvalKey !== state.proofs['execution-contract-approved']
        || key !== input.kind + ':' + digest(input.approvalKey))
        return fail('execution-contract-provision-stale', '角色资料须由同一次已签契约的实际应用准备。');
      if (input.kind === 'execution-contract-roles-prepared' && !equal(input.roles,
        projected.review?.generated.roles.map(role => ({
          roleId: role.roleId, effectKey: executionContractRoleEffectKey(input.approvalKey, role.roleId),
          documents: role.documents.map(({ path, sha256 }) => ({ path, sha256 })),
        })))) return fail('execution-contract-provision-stale', '角色资料与当前批准对象不同。');
      if (input.kind === 'execution-contract-roles-prepared' && !input.roles.every(role => {
        const effect = ledger.effect(id, role.effectKey);
        return effect?.state === 'succeeded' && effect.intent.kind === 'role-activation'
          && effect.intent.stepId === stepId && effect.intent.attempt === attempt && (effect.executionId ?? id) === engineExecutionId(instance)
          && equal(effect.result?.result, { approvalKey: input.approvalKey, roleId: role.roleId, documents: role.documents.map(doc => doc.sha256) });
      })) return fail('execution-contract-provision-stale', '角色资料缺实际准备和读回回执。');
      break;
    }
    case 'execution-contract-baseline-verified': {
      const expected = executionContractBaselinePlan(ledger, instance);
      const effect = expected && ledger.effect(id, expected.key);
      if (!trustedExecutionContract || !trustedLiveSource || !host || originId !== id || !expected || !equal(input.permit, expected)
        || key !== 'baseline-verified:' + expected.key || !instance.commonDir || !oidValid(input.oid) || !hashValid(input.configSha256)
        || effect?.state !== 'succeeded' || effect.intent.kind !== 'baseline' || (effect.executionId ?? id) !== engineExecutionId(instance)
        || effect.result?.result?.oid !== input.oid || effect.result?.result?.branch !== expected.branch
        || effect.result?.result?.configSha256 !== input.configSha256
        || !equal(instance.baseline, { branch: expected.branch, oid: input.oid }))
        return fail('execution-contract-baseline-stale', '基线须绑定当前签发、已读回的角色资料和实际 Git 回执。');
      break;
    }
    case 'execution-contract-integrated': {
      const expected = executionContractIntegrationPlan(ledger, instance, { parentTask: input.parentTask, originId });
      const effect = expected && ledger.effect(id, expected.operationKey);
      if (!trustedExecutionContract || !trustedLiveSource || !expected || !effect || roleId !== 'convener'
        || parentTaskId !== input.parentTask.taskId || input.operationKey !== expected.operationKey
        || key !== 'execution-contract-integrated:' + digest(expected.operationKey) || input.contractSha256 !== expected.contractSha256
        || input.proof.baseOid !== expected.baseOid || input.proof.branch !== instance.baseline?.branch || !oidValid(input.proof.candidateOid)
        || effect?.state !== 'succeeded' || effect.intent.kind !== 'execution-contract-integration' || (effect.executionId ?? id) !== engineExecutionId(instance)
        || effect.result?.result?.candidateOid !== input.proof.candidateOid
        || !equal(effect.result?.result?.commits, expected.commits.map(commit => commit.binding.taskId + ':' + commit.commitOid)))
        return fail('execution-contract-integration-stale', '整合完成须保存实际候选、提交回执和原调度官的核验身份。');
      break;
    }
    case 'execution-contract-evidence-recorded': {
      const audit = evidenceAuditProjection(ledger, instance);
      if (!trustedExecutionContract || !trustedLiveSource || !host || !definition.executionContract || originId !== id
        || !audit || audit.state !== 'collecting' || audit.collector || executionContractHasCollector(ledger, instance)
        || key !== executionContractEvidenceKey(audit.basis) || !equal(input.basis, audit.basis)
        || input.records.some(record => record.outcome !== 'recorded' || !audit.requirements.some(requirement =>
          requirement.id === record.requirementId && requirement.source === record.source && (record.source === 'candidate-commit'
            ? record.sourceId === audit.basis.candidateOid : record.source === 'candidate-file' && !!record.artifact
              && evidencePath(record.artifact) && requirement.paths?.includes(record.artifact.path)
              && record.sourceId === audit.basis.candidateOid + ':' + record.artifact.path))))
        return fail('execution-contract-evidence-stale', '只有当前签发候选的实际 Git 原件可直接用于独立验收。');
      break;
    }
    case 'blocked-workflow-recovered':
      return fail('workflow-recovery-host-required', '恢复检查点须由已核对原引擎终态的应用入口登记。');
    case 'assessment-disposition-recorded': {
      const item = input.disposition;
      const actual = state.tasks.find(task => sameTask(task.task, item.task));
      const audit = evidenceAuditProjection(ledger, instance);
      if (!trustedBlockedRouting || !host || !assessmentDispositionEnabled(instance) || step.action !== 'independent-assessment'
        || actual?.capability !== 'independent-assessment' || actual.state !== 'reported' || actual.report?.key !== item.reportKey
        || actual.reviewWritePath !== item.reportDocument.path || !audit || !equal(audit.basis, item.basis)
        || key !== 'assessment-disposition-recorded:' + item.key) {
        return fail('assessment-disposition-stale', '处置未绑定本轮正式质检报告与同代候选。');
      }
      break;
    }
    case 'assessment-disposition-notified': {
      const item = assessmentDispositionProjection(ledger, instance);
      if (!trustedBlockedRouting || !host || step.action !== 'independent-assessment' || !item || item.task.stageAttempt !== attempt
        || item.key !== input.dispositionKey || key !== 'assessment-disposition-notified:' + item.key) {
        return fail('assessment-disposition-stale', '通知回执不属于本轮实际质检处置。');
      }
      break;
    }
    case 'b2-evidence-scope-prepared':
    case 'b2-evidence-scope-decided': {
      const prior = b2EvidenceDecisionProjection(ledger, instance);
      const request = input.request;
      const prepared = input.kind === 'b2-evidence-scope-prepared';
      if (!trustedBlockedRouting || !host || step.action !== 'accept-b3-advance-with-b2-scope'
        || request.binding.generation !== attempt || key !== input.kind + ':' + request.binding.requestId
        || (prepared ? !!prior || !!request.decision || !request.requirements.length
          : !prior || prior.decision || !['approve', 'decline'].includes(request.decision ?? '') || request.provenance?.source !== 'customer'
            || !equal({ ...request, decision: undefined, provenance: undefined }, prior)
            || !decisionProvenanceMatches(request.provenance.source, request.provenance, prior.binding))) {
        return fail('b2-acceptance-evidence-approval-mismatch', 'B2 取证选择须绑定当前实际待批范围。');
      }
      break;
    }
    case 'evidence-collection-dispatched': {
      const audit = evidenceAuditProjection(ledger, instance);
      const order = input.workOrder;
      const refresh = activeAssessmentRetry(ledger, instance);
      const prior = state.tasks.findLast(task => task.evidenceWorkOrder && sameAuditBasis(task.evidenceWorkOrder.basis, order.basis)
        && !(refresh?.kind === 'evidence' && task.outcome === 'accepted' && task.evidenceWorkOrder.basis.generation < order.basis.generation));
      const b3 = b3ParentTool();
      if (!trustedBlockedRouting || !parentTool() && !b3 || !audit || audit.state !== 'collecting'
        || prior && prior.outcome !== 'rework' || (b3 ? order.parentTask.taskId !== parentTaskId || order.parentTask.roleId !== roleId
          : !implementationParent || !sameTask(order.parentTask, implementationParent.task))
        || !equal(order.basis, audit.basis) || !b3 && !equal(order.approvedArtifacts, audit.route?.artifacts)
        || order.task.roleId !== audit.collectorRoleId || order.task.stage !== (b3 ? 'B3' : 'A11')
        || order.task.stageAttempt !== attempt || order.task.parentTaskId !== parentTaskId
        || !order.writePaths.length || !order.writePaths.every(path => path.startsWith('docs/verification/' + flowId + '/'))
        || key !== 'evidence-collection:' + order.task.taskId || state.tasks.some(task => task.taskId === order.task.taskId)) {
        return fail('evidence-collection-dispatch-stale', '取证须由当前运营按批准属主、证据写域和可核验候选派发。');
      }
      state.tasks.push({ capability: b3 ? 'b3-implement-and-accept' : 'operations-implementation', stepId, attempt, flowId, taskId: order.task.taskId,
        roleId: order.task.roleId, task: order.task, state: 'pending', bindingKey: key, evidenceWorkOrder: order,
        dispatch: { actor: 'application', flowId, runtime: instance.metadata.runtime,
          text: '应用验收取证工单。按真实来源提交原件引用和明确缺项。\n' + JSON.stringify({ ...order, requirements: audit.requirements.map(({ command: _historicalCommand, ...requirement }) => requirement) }) } });
      break;
    }
    case 'evidence-formal-recovery-granted':
      return fail('evidence-formal-recovery-source-invalid', '正式回交恢复授权由当前主窗口专用入口登记。');
    case 'evidence-collection-handback-rejected': {
      const audit = evidenceAuditProjection(ledger, instance);
      const handback = input.handback;
      const order = binding?.evidenceWorkOrder;
      const report = binding && !evidenceHandbackFor(ledger, instance, binding) && rejectedEvidenceReport(ledger, instance, binding, {
        task: input.task, generation: handback.basis.generation, evidence: handback.originalReport,
        reportId: handback.originalReportKey.slice('report:'.length), turnId: handback.originalTurnId,
        runtime: handback.runtime, diagnostics: handback.diagnostics,
      });
      if (!trustedBlockedRouting || !host || !binding || binding.state !== 'pending' || !order || !audit || !report
        || !sameTask(audit.collector, input.task) || !sameTask(handback.task, input.task) || !sameTask(handback.parentTask, order.parentTask)
        || !equal(audit.basis, handback.basis) || !equal(order.basis, handback.basis) || handback.originalEffectKey !== 'model:' + binding.taskId
        || handback.originalReportKey !== 'report:' + report.reportId || key !== handback.key
        || key !== evidenceHandbackKey(binding.task, order.basis.generation)
        || !equal(handback.executionKeys, evidenceHandbackExecutionKeys(ledger, instance, binding.task, order.basis, report.source.turnId))) {
        return fail('evidence-collection-handback-source-invalid', '取证退回须绑定当前工单、原送达、实际回交和原执行事实。');
      }
      break;
    }
    case 'evidence-collection-handback-failed': {
      const handback = binding && evidenceHandbackFor(ledger, instance, binding);
      const report = input.failure.report;
      const send = handback && ledger.effect(id, evidenceHandbackModelKey(handback.task.taskId, handback.basis.generation, handback.recoveryKey));
      const registration = binding?.report && ledger.fact(id, 'evidence-collection-recorded:' + binding.taskId + ':' + binding.report.key);
      if (!trustedBlockedRouting || !host || !binding || binding.outcome || !handback || handback.state === 'failed'
        || input.handbackKey !== handback.key || key !== evidenceHandbackFailureKey(handback)
        || send?.state === 'claimed' || registration && registration.receipt.state !== 'ignored'
        || input.failure.responsibleRoleId !== handback.parentTask.roleId
        || typeof input.failure.reason !== 'string' || !input.failure.reason.trim() || input.failure.reason.length > 2048
        || report && (!sameTask(report.task, binding.task) || report.generation !== handback.basis.generation
          || !rejectedEvidenceReport(ledger, instance, binding, report, handback.key))) {
        return fail('evidence-collection-handback-failure-stale', '取证补交处置缺当前补交绑定或真实补交报告。');
      }
      binding.state = binding.outcome = 'rejected';
      break;
    }
    case 'evidence-execution-recorded': {
      const audit = evidenceAuditProjection(ledger, instance);
      const effect = binding && ledger.effect(id, 'model:' + binding.taskId);
      if (!trustedBlockedRouting || !host || !binding?.evidenceWorkOrder || binding.state !== 'pending' || !audit
        || evidenceHandbackFor(ledger, instance, binding) || evidenceFormalRecoveryRecorded(ledger, instance, binding)
        || !equal(audit.basis, input.basis) || !equal(binding.evidenceWorkOrder.basis, input.basis)
        || effect?.state !== 'succeeded' || effect.result?.result?.turnId !== input.turnId
        || key !== 'evidence-execution:' + binding.taskId + ':' + digest(input.toolCallId)) {
        return fail('evidence-execution-stale', '命令回执缺当期真实取证任务和回合。');
      }
      break;
    }
    case 'standard-rework-recorded': {
      const rework = input.rework;
      if (!trustedBlockedRouting || !host || !proposalQuestionGroupsEnabled(instance) || step.action !== 'independent-standard'
        || !binding || binding.state !== 'reported' || binding.outcome || originId !== binding.taskId
        || !sameTask(rework.task, binding.task) || rework.reportKey !== binding.report?.key || !equal(rework.report, binding.report.evidence)
        || rework.entry !== instance.entry || rework.stepId !== stepId || rework.expectedPath !== binding.reviewWritePath
        || !equal(rework.basis, standardReworkBasis(ledger, instance)) || !equal(rework.capabilities, binding.verificationCapabilities)
        || rework.capabilitiesDigest !== digest(stableJson(binding.verificationCapabilities))
        || !equal({ retriesUsed: rework.retriesUsed, exhausted: rework.exhausted }, standardReworkBudget(ledger, instance))) {
        return fail('workflow-standard-rework-stale', '标准退回须匹配当前质检、正式回交和已批准依据。');
      }
      binding.state = binding.outcome = rework.exhausted ? 'rejected' : 'rework';
      if (rework.original) binding.documents = [rework.original];
      break;
    }
    case 'evidence-collection-recorded': {
      const audit = evidenceAuditProjection(ledger, instance);
      if (!trustedBlockedRouting || !host || !binding?.evidenceWorkOrder || !binding.report || binding.state !== 'reported'
        || binding.report.key !== input.reportKey || !audit || !sameTask(audit.collector, binding.task)
        || !sameAuditBasis(audit.basis, input.basis) || input.basis.generation !== audit.basis.generation + 1
        || key !== 'evidence-collection-recorded:' + binding.taskId + ':' + input.reportKey) {
        return fail('evidence-collection-record-stale', '证据登记缺当前真实取证回交或代次。');
      }
      break;
    }
    case 'evidence-collection-revalidated': {
      const audit = evidenceAuditProjection(ledger, instance);
      const eligible = evidenceCollectionReverification(ledger, instance, audit);
      const previous = replaceableEvidenceScope(instance, blockedRoutingProjection(ledger, instance), input.basis, binding?.evidenceWorkOrder?.parentTask);
      const scope = input.replacement?.scope;
      if (!trustedBlockedRouting || !host || !binding || !audit || eligible?.state !== 'eligible' || eligible.key !== key
        || !sameTask(eligible.task, input.task) || !equal(input.basis, eligible.basis) || input.reportKey !== eligible.reportKey
        || input.previousKey !== 'evidence-collection-recorded:' + binding.taskId + ':' + input.reportKey
        || !equal(input.missing, missingAuditEvidence(audit.requirements, input.records))
        || input.replacement?.scopeKey !== previous?.evidenceAuditKey || !!scope !== (!!previous && input.missing.length > 0)
        || scope && previous && !equal(scope, newEvidenceAuditScope(instance, previous.origin.task, input.basis, scope.reason,
          { ...(scope.evidenceRoute ? { evidenceRoute: scope.evidenceRoute } : {}),
            ...(scope.evidenceRework ? { evidenceRework: scope.evidenceRework } : {}),
            ...(scope.evidenceCompromise ? { evidenceCompromise: scope.evidenceCompromise } : {}) }, key, currentEvidenceRevisionLimit(ledger, instance, input.basis)))
        || input.records.some(record => record.reusedCollection && !auditCommandReceipt(ledger, instance, input.basis, record))) {
        return fail('evidence-collection-reverification-stale', '复核须绑定同候选的当前取证回交和原已核执行。');
      }
      break;
    }
    case 'evidence-collection-closed': {
      const audit = evidenceAuditProjection(ledger, instance);
      const exceptionClose = audit?.missingEvidenceClose && input.outcome === 'accepted'
        && sameTask(audit.missingEvidenceClose.parentTask, input.parentTask) && audit.missingEvidenceClose.reportKey === input.reportKey
        && evidenceDecisionRegistration(ledger, instance, binding, input.basis)?.receipt.state === 'consumed';
      const collected = exceptionClose || facts().some(row => row.fact.kind === 'capability-event'
        && row.fact.event.input.kind === 'evidence-collection-recorded'
        && sameTask(row.fact.event.input.task, input.task) && row.fact.event.input.reportKey === input.reportKey
        && equal(row.fact.event.input.basis, input.basis));
      if (!trustedBlockedRouting || !(parentTool() && implementationParent && sameTask(input.parentTask, implementationParent.task)
        || b3ParentTool() && input.parentTask.taskId === parentTaskId && input.parentTask.roleId === roleId)
        || !binding?.evidenceWorkOrder || binding.state !== 'reported' || binding.report?.key !== input.reportKey || !audit
        || !collected || !equal(audit.basis, input.basis) || (input.outcome === 'accepted' && audit.missing.length)
        || key !== 'evidence-collection-closed:' + binding.taskId + ':' + input.reportKey) {
        return fail('evidence-collection-close-invalid', '运营收口须核对当前真实回交及签发证据。');
      }
      binding.state = binding.outcome = input.outcome;
      break;
    }
    case 'customer-missing-evidence-accepted': {
      const audit = evidenceAuditProjection(ledger, instance);
      const scope = blockedRoutingProjection(ledger, instance);
      const rows = chosenMissingEvidenceRows(audit?.missingEvidenceDecision, input.decision);
      if (!trustedBlockedRouting || !host || !audit || !scope || !rows || !equal(rows, input.rows) || !equal(input.basis, audit.basis)
        || !equal(scope.binding, input.decision.scopeBinding) || !sameTask(input.task, scope.origin.task) || input.entry !== instance.entry
        || input.executionId !== engineExecutionId(instance) || key !== 'customer-missing-evidence-accepted:' + input.decision.digest
        || !Number.isFinite(Date.parse(input.acceptedAt)) || ledger.effects(id).some(effect => liveEffect(effect.state)
          && effect.intent.stepId === stepId && effect.intent.attempt === attempt)) {
        return fail('customer-missing-evidence-stale', '本人选择的缺证、当前取证回交或批准依据已经变化。');
      }
      const remaining = missingEvidenceAfterChoice(audit, rows);
      const replacement = input.replacement;
      if (!!replacement !== (remaining.length > 0) || replacement && !equal(replacement,
        newEvidenceAuditScope(instance, input.task, input.basis, replacement.reason, {
          evidenceRoute: replacement.evidenceRoute, evidenceRework: replacement.evidenceRework, evidenceCompromise: replacement.evidenceCompromise,
        }, undefined, currentEvidenceRevisionLimit(ledger, instance, input.basis), key))) {
        return fail('customer-missing-evidence-stale', '选择后的剩余缺证与当前处置不匹配。');
      }
      break;
    }
    case 'document-revision-limit-refused':
    case 'evidence-revision-limit-exhausted': {
      const audit = evidenceAuditProjection(ledger, instance);
      const previous = blockedRoutingProjection(ledger, instance);
      const context = revisionLimitContext(ledger, instance, audit, previous);
      const { task, basis, previous: binding, effectKey, turnId, runtime, executionId } = input;
      if (!trustedBlockedRouting || !host || !context || !audit || !equal(context.proof, { task, basis, previous: binding, effectKey, turnId, runtime, executionId })
        || key !== (input.kind === 'document-revision-limit-refused' ? context.refusedKey : context.key)) {
        return fail('workflow-revision-limit-stale', '修订额度及对应的实际处置、回合或审计依据已失配。');
      }
      if (input.kind === 'evidence-revision-limit-exhausted') {
        const info = { key, previousRequestId: binding.requestId, limit: 16 as const };
        const allowed = { evidenceRoute: input.scope.evidenceRoute, evidenceRework: input.scope.evidenceRework };
        if (!equal(input.replaces, context.replaces) || !evidencePath(input.report) || input.report.path !== 'ans-evidence/' + input.report.sha256 || !equal(input.missing, audit.missing)
          || !['request-limit', 'historical-limit'].includes(input.source)
          || !equal(input.scope, newEvidenceAuditScope(instance, task, basis, input.scope.reason, allowed, undefined, info))) {
          return fail('workflow-revision-limit-stale', '额度用尽的处置缺实际受阻报告或已核可行出口。');
        }
      }
      break;
    }
    case 'evidence-audit-blocked': {
      const audit = evidenceAuditProjection(ledger, instance);
      const previous = blockedRoutingProjection(ledger, instance);
      if (pendingMissingEvidenceDecision(ledger, instance, previous)) return fail('customer-missing-evidence-pending', '本人决定已登记，等待原工作流消费。');
      const limit = !input.legacy && revisionLimitContext(ledger, instance, audit, previous);
      if (limit && ledger.fact(id, limit.key)?.receipt.state === 'pending'
        && (input.observation || originId === limit.proof.turnId && sameTask(input.scope.origin.task, limit.proof.task))) {
        return fail('workflow-revision-limit-pending', '原修订超限处置已保存，等候当前执行结算。');
      }
      const assessment = input.assessmentDispositionKey && activeAssessmentRetry(ledger, instance);
      const scopeFromReport = assessment && assessment.kind === 'scope' && assessment.key === input.assessmentDispositionKey
        && !!assessment.scopeRevision && equal(assessment.scopeRevision, input.scope.evidenceCompromise)
        && !!implementationParent && sameTask(input.scope.origin.task, implementationParent.task);
      if (!trustedBlockedRouting || (input.legacy ? !host || !['independent-assessment', 'open-environment-recovery', 'operations-environment-recovery'].includes(step.action)
        : input.observation ? !host || !previous?.evidenceAuditKey || !!previous.decision && previous.decision.option !== 'wait'
          || !sameTask(previous.origin.task, input.scope.origin.task) : !(input.assessmentDispositionKey ? host && scopeFromReport : parentTool() || b3ParentTool()))
        || !input.missing.length || input.scope.origin.entry !== instance.entry
        || input.scope.governanceDigest !== scopeGovernanceDigest(instance)
        || input.scope.binding.generation !== input.basis.generation || !input.scope.evidenceAuditKey
        || key !== 'evidence-audit-blocked:' + input.scope.evidenceAuditKey
        || !input.legacy && (!audit || !equal({ ...audit.basis, generation: audit.basis.generation + (input.observation ? 1 : 0) }, input.basis)
          || !equal(audit.missing, input.missing))) {
        return fail('evidence-audit-blocker-stale', '证据缺项须由当期获准角色或可信宿主核对。');
      }
      break;
    }
    case 'stage-request':
      if ((workflowOwned ? !host || originId !== id || step.action !== 'observe-existing'
        || input.dispatch.actor !== 'application' : roleId !== 'chief' || input.dispatch.actor !== 'chief'
          || !modelOrigin('model:chief-intake:' + stepId + ':' + attempt))
        || !descriptor.stage || input.stage !== descriptor.stage || descriptor.actor === 'host'
        || input.workflowPath !== (input.stage.startsWith('A') ? 'A' : 'B') || !hashValid(input.requestDigest)
        || digest(input.dispatch.text) !== input.requestDigest || input.dispatch.flowId !== flowId
        || facts().some(item => item.fact.kind === 'capability-event' && item.fact.event.input.kind === 'stage-request')) {
        return fail('stage-request-invalid', '阶段请求未绑定当前能力或真实幕僚输入。');
      }
      state.flowId = flowId;
      if (step.action === 'observe-existing') state.existingRequest = event;
      break;
    case 'task-bound': {
      const plannedRole = step.role ?? (descriptor.independent ? 'verifier' : workflowTaskRoles[step.action]);
      const expectedParent = step.action === 'governed-implementation'
        ? graphTaskId(instance.ref, 'convener', stepId, attempt) : id;
      const workflowBinding = host && !!plannedRole && originId === input.task.taskId
        && input.task.taskId === graphTaskId(instance.ref, input.task.roleId, stepId, attempt)
        && input.task.parentTaskId === expectedParent && input.task.executionAttempt === 1
        && input.dispatch.actor === 'application' && (descriptor.independent && plannedRole === 'independent-reviewer' || plannedRole === 'module-owner'
          || plannedRole === input.task.roleId)
        && !state.tasks.some(task => task.stepId === stepId && task.attempt === attempt);
      if (productDirect(step.action)
        || (step.action === 'product-prepare' || step.action === 'author-intent')
          && facts().some(item => item.fact.kind === 'capability-event'
            && (item.fact.event.input.kind === 'product-intake-recovery' || item.fact.event.input.kind === 'product-intent-recovery'))
        || (workflowOwned ? !workflowBinding : !actor || input.dispatch.actor !== roleId
          || (descriptor.actor === 'convener' && (!parentTaskId || parentTaskId !== input.task.parentTaskId || !modelOrigin('model:' + parentTaskId)
            || !facts().some(item => item.receipt.state === 'consumed' && item.fact.kind === 'capability-event'
              && item.fact.event.input.kind === 'stage-request')))
          || (descriptor.actor === 'chief' && (input.task.parentTaskId !== originId || !modelOrigin('model:chief-intake:' + stepId + ':' + attempt))))
        || input.task.stage !== descriptor.stage || input.task.stageAttempt !== attempt || input.task.executionAttempt < 1
        || ![input.task.taskId, input.task.roleId, input.task.parentTaskId].every(validKey)
        || state.tasks.some(item => item.taskId === input.task.taskId)
        || input.dispatch.flowId !== flowId) {
        return fail('capability-task-invalid', '生产或验收任务缺少当前实际父请求及角色绑定。');
      }
      const expectedRole = step.action === 'product-prepare' || step.action === 'author-intent' ? 'product'
        : step.action === 'planning-prepare' || step.action === 'author-proposal' ? 'rapporteur'
          : step.action === 'personnel-prepare' || step.action === 'activate-roles' ? 'nominator' : undefined;
      if (expectedRole && input.task.roleId !== expectedRole) return fail('capability-task-role-invalid', '目标角色不符合注册能力。');
      if (descriptor.independent && (input.task.roleId === roleId || ['chief', 'product', 'rapporteur', 'convener', 'nominator'].includes(input.task.roleId))) {
        return fail('capability-task-role-invalid', '验收任务须绑定独立验收角色。');
      }
      if (descriptor.independent && input.reviewWritePath !== undefined) {
        const suffix = step.action === 'independent-standard' ? 'criteria' : 'report';
        if (!new RegExp('^docs/quality/' + flowId + '-' + suffix + '-v[1-9][0-9]*\\.md$').test(input.reviewWritePath))
          return fail('capability-review-path-invalid', '独立验收必须绑定本流程的规范证据路径。');
      }
      if (descriptor.independent && facts().some(row => row.fact.kind === 'capability-event'
        && row.fact.event.input.kind === 'review-preflight-failed')) return fail('workflow-review-preflight-invalid', '本次验收派发已因前检失败停止。');
      if (step.action === 'governed-implementation' && (!state.writeSets?.some(set => set.roleId === input.task.roleId
        && input.modulePaths?.every(path => set.paths.some(base => path === base || base.endsWith('/') && path.startsWith(base))))
        || !input.modulePaths?.length)) return fail('capability-write-set-invalid', '实施派发不在任命及计划写集中。');
      state.flowId ??= flowId;
      const configuration = evidenceAuditConfiguration(instance);
      const executionContract = !!definition.executionContract;
      const verification = (blockedRoutingEnabled(instance) || !!configuration || executionContract) && step.action === 'independent-standard';
      if (verification ? !host || !trustedBlockedRouting || !verificationCapabilitiesValid(input.verificationCapabilities, !!configuration || executionContract)
        || input.verificationCapabilities.stage !== 'A12a'
        : input.verificationCapabilities !== undefined) return fail('verification-capabilities-invalid', '验收能力须由当前应用实际核对。');
      const bound: DurablePendingTask = { ...recordBinding(event, step.action, input.task), bindingKey: event.key, baselineOid: instance.baseline?.oid };
      if (step.action === 'author-proposal') {
        const revision = proposalRevisionContext(ledger, instance);
        bound.dispatch = { ...bound.dispatch, text: bound.dispatch.text
          + '\n如已确认意图要求 A6 定案，正式提案 YAML 前置区必须含 decisionFields 数组。每项包含 id、label、required、options（由 value、label 组成），可声明集合内的 defaultValue。须完整覆盖意图要求的标识与固定值，保留标识大小写，条件性要求照已确认正文处理。'
          + (proposalQuestionGroupsEnabled(instance) ? '\n本流程在 A6 按题选择。每题必须有 1–4 个实际选项，字段在同一张卡一次提交。' : '')
          + (revision ? '\n本轮是 A6 实际退回后的修订派发。上一张卡的正式提案、请求及代次：'
            + JSON.stringify({ proposal: revision.proposal, version: revision.version, requestId: revision.requestId,
              digest: revision.digest, generation: revision.generation })
            + (revision.problem ? '\n应用校验结果：' + revision.problem : '')
            + (revision.reason ? '\n原卡已记录的修订说明：' + revision.reason : '')
            + '\n请提交大于 v' + revision.version + ' 的新正式提案版本及一致的配套材料供 A6 重审。' : '')
          + (configuration ? '\n候选名单应提议独立项目角色 ' + configuration.collectorRoleId
            + '（验收取证）。模块清单与名单中使用 acceptance-evidence、category: evidence，唯一属主为该角色，唯一路径 docs/verification/'
            + flowId + '/。该角色只按应用工单收集和回交原件与索引。' : '') };
      }
      if (verification) {
        bound.dispatch = { ...bound.dispatch, text: bound.dispatch.text + '\n本次 A12a 的应用实际验收能力：'
          + JSON.stringify(input.verificationCapabilities) + (configuration
            ? '\n签发 final ans-criteria，文件 YAML 前置区写 verificationRequirements。A11 保留获批 workItemId，逐条说明可观察的 behavior 及 source；A12b 每条写 id、stage、capability、evidence、behavior、source。静态候选文件用 module-inspection + [file] + candidate-file 与 paths；提交用 governed-commit + [git-commit] + candidate-commit；执行观察用 module-shell + [command-receipt] + task-command；构建用 approved-build + [command-receipt,file] + task-command 和获批产物 paths；真实外部实跑用 external-execution + [execution-session] + external-session。命令由执行角色在原审批下选择，标准省略 command。质检逐项审计签发行为和实际证据。'
            : '\n签发 final ans-criteria。文件 YAML 前置区写 verificationRequirements 数组，覆盖每个实际条目的 id，给出 stage（A11 或 A12b）、capability、evidence 数组。A11 项填写实际 workItemId；模块运行需要 command-receipt，命令由执行角色选择，标准省略 command。每个 P0 都需要 A12b 的独立检查实际职责。核对旧冻结所需证据已实际存在。') };
      } else if (step.action === 'independent-assessment' && configuration) {
        const audit = evidenceAuditProjection(ledger, instance);
        if (!audit || audit.state !== 'ready') return fail('evidence-audit-dispatch-held', '独立审计需已收口的同候选实际证据。');
        bound.evidenceAuditGeneration = audit.basis.generation;
        bound.dispatch = { ...bound.dispatch, text: bound.dispatch.text + '\n完成只读审计。以下证据是已登记的当期候选、代次和签发内容。'
          + JSON.stringify({ basis: audit.basis, requirements: audit.requirements, records: audit.records,
            ...(audit.acceptedMissingEvidence?.length ? { acceptedMissingEvidence: audit.acceptedMissingEvidence, verifiedEvidenceRows: audit.verifiedEvidenceRows } : {}) })
          + '\n按每项实际来源和限制出具结论。规范报告写 verifiedCriteria；submit_report 的 evidence 逐条列 JSON {"requirementId":"AC-1","evidenceIds":["实际证据 ID"]}。运行、预览和取证写入不属于该任务。'
          + (audit.acceptedMissingEvidence?.length ? '\nverifiedCriteria 只列全部义务经实际证据核验的编号。同编号含客户接受未验证时，已核验行单列 rowId 和 evidenceIds。接受条目单列 requirementId、rowId、decisionKey 和 disposition="customer-accepted-unverified"，不附 evidenceIds。正文每项写「- 客户接受未验证 | <rowId> | <decisionKey> | <requirementId>」。' : '')
          + (assessmentDispositionEnabled(instance)
            ? '\n命令记录的 commandReceipt 是应用从原始回执核验的 argv、exitCode、候选、代次和测试摘要。核对逐项 case、签发 behavior、正式回交与原始执行。来源任务的 A11 标签保留实际取证时点；它与签发项所需的 A12b 独立审计职责不同。按记录的 requirements 和实际回执判断。'
              + '\n受阻报告写当期 candidateOid、outcome: blocked，并在 YAML 前置区写 disposition。缺证据使用 {kind: evidence, requirements: [签发项 ID]}。确认发现候选缺陷时使用 {kind: rework, paths: [已核定的候选路径]}，正文写实际证据及复现。确需改变已批准的标准或范围时使用 {kind: scope, requirements: [受影响的签发项 ID]}，写明原因、提议及影响。未核实类别时保持报告，等待幕僚复核。'
            : '') };
      } else if (step.action === 'independent-assessment' && blockedRoutingEnabled(instance)) {
        const plan = currentVerificationPlan(ledger, instance);
        if (!plan) return fail('verification-standard-unavailable', '独立验收缺当前签发的能力标准。');
        bound.dispatch = { ...bound.dispatch, text: bound.dispatch.text + '\n本次签发的独立验收要求：'
          + JSON.stringify(plan.requirements.filter(item => item.stage === 'A12b'))
          + '\n正式报告 YAML 前置区写 verifiedCriteria，列出依实际证据完成的 A12b 条目编号。通过时须逐项完成。' };
      }
      const standardRework = verification ? standardReworkProjection(ledger, instance) : undefined;
      if (standardRework && !standardRework.exhausted && standardRework.task.stageAttempt < attempt) {
        bound.dispatch = { ...bound.dispatch, text: bound.dispatch.text
          + '\n应用退回原 A12a 标准。请修正当前错误后提交正式完成回交。\n'
          + JSON.stringify({ ...standardRework, newPath: input.reviewWritePath })
          + '\n保留原件及批准的业务范围，仅写本次预检分配的新标准路径。正式回交应注明新路径和实际修正。' };
      }
      const approved = currentProposalDecision(ledger, instance);
      if (approved && (input.task.stage === 'A11' || input.task.stage === 'A12a' || input.task.stage === 'A12b')
        && step.action !== 'operations-environment-recovery') {
        bound.dispatch = { ...bound.dispatch, text: bound.dispatch.text + proposalDecisionTaskText(approved, input.task.stage) };
      }
      if (step.action === 'operations-environment-recovery') bound.environmentRecovery = 'parent';
      state.tasks.push(bound);
      break;
    }
    case 'environment-missing': {
      const missing = input.missing;
      const assessed = state.tasks.find(task => sameTask(task.task, missing.basis.assessmentTask));
      if (!trustedEnvironment || !host || !recoveryBudget(instance, stepId) || !validMissingEvidence(missing)
        || !equal(assessmentBasis(instance), missing.basis) || !assessed || assessed.outcome) {
        return fail('environment-missing-unverified', '缺项未绑定当前候选、标准和独立验收任务。');
      }
      if (missing.origin === 'preflight') {
        if (instance.engine !== 'healthy' || assessed.state !== 'pending' || assessed.report
          || ledger.effects(id).some(effect => sameTask(effect.intent.task, assessed.task))) {
          return fail('environment-preflight-assessment-started', '本次验收已有派发、运行作用或回交，须使用正式验收回交。');
        }
        assessed.outcome = 'rejected';
        assessed.state = 'rejected';
        break;
      }
      const report = runtimeReportFromEvidence(ledger, instance, missing.report);
      const sent = ledger.effect(id, 'model:' + assessed.taskId);
      const checks = ledger.effects(id).filter(effect => effect.intent.kind === 'acceptance-check-command'
        && sameTask(effect.intent.task, assessed.task) && (liveEffect(effect.state)
          || effect.result?.result?.script === missing.condition.script));
      const agrees = checks.some(effect => effect.state === 'succeeded' && effect.result?.result?.receiptId === missing.commandReceiptId
        && effect.result?.result?.missingExecutable === missing.condition.executable);
      const unresolvedOrIncompatible = checks.some(effect => effect.state !== 'succeeded' || effect.result?.result?.decision !== 'allowed'
        || effect.result?.result?.turnId !== missing.originId || !/^[1-9][0-9]*$/.test(String(effect.result?.result?.verifiedExit)));
      if (assessed.report && !equal(assessed.report, { key: missing.reportKey, evidence: missing.report })
        || !report || report.origin !== 'submitted-report' || report.status !== 'blocked'
        || report.taskId !== assessed.taskId || report.source?.roleId !== assessed.roleId
        || report.source.turnId !== missing.originId || missing.reportKey !== 'report:' + report.reportId
        || sent?.state !== 'succeeded' || sent.intent.kind !== 'model-send' || !sameTask(sent.intent.task, assessed.task)
        || sent.result?.result?.turnId !== missing.originId || sent.intent.expected?.runtime !== report.source.runtime
        || (checks.length > 0 || missing.commandReceiptId) && (!agrees || unresolvedOrIncompatible)) {
        return fail('environment-missing-unverified', '缺项未绑定当前候选、标准、质检回交和已有应用命令回执。');
      }
      assessed.report = { key: missing.reportKey, evidence: missing.report };
      assessed.outcome = 'rejected';
      assessed.state = 'rejected';
      break;
    }
    case 'environment-recovery-dispatch': {
      const dispatch = input.dispatch;
      const { parent, child } = recoveryTasks(instance);
      const missing = recoveryMissing(ledger, instance)?.missing;
      const sent = parent && ledger.effect(id, 'model:' + parent.taskId);
      if (!trustedEnvironment || !trustedLiveSource || step.action !== 'operations-environment-recovery'
        || roleId !== 'convener' || !parent || parent.outcome || parent.report || child || !missing
        || !sameTask(parent.task, dispatch.parentTask) || parentTaskId !== parent.taskId || originId !== dispatch.originId
        || !validKey(dispatch.requestId) || !recoveryOwners(instance, missing).includes(dispatch.roleId)
        || sent?.intent.kind !== 'model-send' || !sameTask(sent.intent.task, parent.task)
        || !(sent.state === 'succeeded' && sent.result?.result?.turnId === originId || sent.state === 'claimed' && !sent.result)) {
        return fail('environment-recovery-owner-invalid', '恢复子任务未绑定当前运营回合及已任命的清单属主。');
      }
      const taskId = graphTaskId(instance.ref, dispatch.roleId, stepId + ':environment-child', attempt);
      const task: DurableTaskBinding = { stage: 'A12b', stageAttempt: attempt, executionAttempt: parent.task.executionAttempt,
        parentTaskId: parent.taskId, taskId, roleId: dispatch.roleId };
      state.tasks.push({ stepId, attempt, flowId, task, taskId, roleId: task.roleId, state: 'pending',
        capability: step.action, bindingKey: key, environmentRecovery: 'child',
        dispatch: { actor: 'application', flowId, runtime: instance.metadata.runtime,
          text: '本任务仅补齐当前验收候选所需的本地 npm 依赖：' + missing.condition.executable
            + '。使用应用提供的环境恢复工具并核对结果，经 submit_report 回交真实事实。保持候选和标准，禁止修改或提交项目文件。' } });
      break;
    }
    case 'environment-recovery-settled': {
      const { parentTask, childTask, outcome, originId: closeTurn } = input.settlement;
      const { parent, child } = recoveryTasks(instance);
      const install = child && ledger.effect(id, recoveryInstallKey(child));
      const report = child?.report && runtimeReportFromEvidence(ledger, instance, child.report.evidence);
      const wake = child?.report && ledger.effect(id, 'model:environment-recovery-wake:' + child.taskId + ':' + child.report.key);
      const validClose = parent && child && wake?.intent.kind === 'model-send' && sameTask(wake.intent.task, parent.task) && closeTurn
        && (wake.state === 'succeeded' && wake.result?.result?.turnId === closeTurn || trustedLiveSource && wake.state === 'claimed' && !wake.result);
      const command = outcome.commandReceiptId;
      if (!trustedEnvironment || !host || step.action !== 'operations-environment-recovery' || !parent || parent.outcome
        || !['restored', 'retryable', 'blocked'].includes(outcome.kind)
        || !sameTask(parent.task, parentTask) || (childTask ? !sameTask(child?.task, childTask) : !!child)
        || command !== undefined && (!validKey(command) || install?.state !== 'succeeded' || install.result?.result?.commandReceiptId !== command)
        || outcome.kind !== 'blocked' && (!validClose || !command || report?.origin !== 'submitted-report'
          || report.status !== (outcome.kind === 'restored' ? 'completed' : 'blocked')
          || !child || ledger.effect(id, 'model:' + child.taskId)?.state !== 'succeeded'
          || !recoveryCommandConfirms(ledger, instance, command, child, report.source.turnId, outcome.kind))
        || outcome.kind !== 'restored' && (typeof outcome.reason !== 'string' || !outcome.reason.trim() || outcome.reason.length > 1500)) {
        return fail('environment-recovery-result-invalid', '恢复结果未对应本次父子任务、正式回交和当前安装回执。');
      }
      if (outcome.kind === 'restored' && recoveryMissing(ledger, instance)?.missing.installTarget === 'assessment-private'
        && (!install || !privateRecoveryVerificationMatches(ledger, instance, install.intent, outcome.commandReceiptId, outcome.verification))) {
        return fail('environment-recovery-verification-invalid', '专用安装位置、目录身份或完整依赖摘要未匹配本次获批回执。');
      }
      parent.state = parent.outcome = outcome.kind === 'restored' ? 'accepted' : 'rejected';
      if (child) child.state = child.outcome = parent.outcome;
      break;
    }
    case 'implementation-dispatch': {
      const isolated = input.contractWorktree;
      const modern = !!definition.executionContract;
      if (!parentTool() || !implementationParent || !/^[a-zA-Z0-9_.:-]{1,100}$/.test(input.requestId)
        || key !== 'a11-dispatch:' + implementationParent.taskId + ':' + input.requestId
        || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 6000) {
        return fail('workflow-implementation-source-invalid', '实施派发须绑定当前运营父任务和实际回合。');
      }
      if (modern !== !!isolated) return fail('execution-contract-worktree-invalid', '当前派发须使用本工作流的真实 Git 隔离方式。');
      if (isolated) {
        const expected = executionContractWorkerPlan(ledger, instance, { parentTask: implementationParent.task, originId,
          workItemId: input.workItemId, roleId: input.roleId, paths: input.modulePaths ?? [], rework: input.rework });
        const effect = expected.ok && ledger.effect(id, executionContractWorktreeKey(expected.value.task));
        if (!trustedExecutionContract || !expected.ok || !effect || effect.state !== 'succeeded' || effect.intent.kind !== 'execution-contract-worktree'
          || (effect.executionId ?? id) !== engineExecutionId(instance) || isolated.taskId !== expected.value.task.taskId
          || isolated.baseOid !== expected.value.baseOid || isolated.contractSha256 !== expected.value.contractSha256
          || isolated.workflowId !== id || isolated.parentTaskId !== implementationParent.taskId || isolated.workItemId !== input.workItemId
          || input.requestId !== isolated.taskId || input.requestedRoleId !== undefined
          || !equal(effect.result?.result, { branch: isolated.branch, indexPath: isolated.indexPath, worktreeRoot: isolated.worktreeRoot,
            commonDir: isolated.commonDir })) return fail('execution-contract-worktree-invalid', '实施派发缺当期实际隔离工作树回执。');
      }
      const routing = blockedRoutingEnabled(instance) || !!evidenceAuditConfiguration(instance);
      const repair = implementationPreparationRepair(ledger, instance);
      const matchingItems = implementationDispatchItems(ledger, instance).filter(row => row.id === input.workItemId);
      const item = matchingItems.length === 1 ? matchingItems[0] : undefined;
      if (!item || (!routing || repair) && (input.roleId !== item.roleId || input.requestedRoleId !== undefined)
        || !validKey(input.roleId) || input.requestedRoleId !== undefined && !validKey(input.requestedRoleId)
        || input.modulePaths && !equal([...input.modulePaths].sort(), [...item.paths].sort())) {
        return fail('workflow-implementation-write-set-invalid', item && blockedRoutingEnabled(instance)
          ? `当前工作项 ${item.id} 的唯一获批属主为 ${item.roleId}，阶段为 A11，写集为 ${item.paths.join('、')}。按该工单重新请求派发。`
          : '目标属主或写集超出当前已任命的工作项。');
      }
      const children = implementationChildren(instance);
      const previous = children.findLast(task => task.workItemId === item.id);
      if ((!isolated ? children.some(task => !task.outcome || task.outcome === 'rejected')
        : children.some(task => task.roleId === item.roleId && !task.outcome)) || !isolated && ledger.effects(id).some(effect =>
        effect.intent.stepId === stepId && effect.intent.attempt === attempt && requiresEffectResolution(ledger, instance, effect)
        && (effect.state === 'unknown' || !sameTask(effect.intent.task, implementationParent.task)))) {
        return fail('workflow-implementation-busy', '上一写入任务或作用仍待核对。');
      }
      const validRequest = previous ? input.rework && previous.outcome === 'rework' : !!repair === input.rework;
      if (!validRequest || (previous?.task.executionAttempt ?? 0) >= 3) {
        return fail('workflow-implementation-rework-invalid', '新派发或返工与同工作项的实际状态及剩余额度不符。');
      }
      const baseOid = isolated?.baseOid ?? implementationHead(instance);
      if (!baseOid || !oidValid(baseOid)) return fail('workflow-implementation-baseline-invalid', '工作项缺已核验的任务分支基线。');
      const executionAttempt = (previous?.task.executionAttempt ?? 0) + 1;
      const taskId = graphTaskId(instance.ref, item.roleId, stepId + ':' + item.id + ':' + executionAttempt, attempt);
      const task: DurableTaskBinding = { stage: 'A11', stageAttempt: attempt, executionAttempt,
        parentTaskId: implementationParent.taskId, taskId, roleId: item.roleId };
      const approved = currentProposalDecision(ledger, instance);
      const verificationPlan = routing ? currentVerificationPlan(ledger, instance) : undefined;
      if (routing && !verificationPlan) return fail('verification-standard-unavailable', '实施工作项缺本次已签发能力标准。');
      const workOrder = verificationPlan ? implementationWorkOrder(instance, item, task, verificationPlan) : undefined;
      state.tasks.push({ ...{ task, stepId, attempt, flowId, taskId, roleId: item.roleId, baseOid },
        capability: step.action, state: 'pending', bindingKey: key, workItemId: item.id,
        ...(isolated ? { contractWorktree: isolated } : {}),
        ...(workOrder ? { workOrder } : {}),
        modulePaths: item.paths, dispatch: { actor: 'application', flowId, runtime: instance.metadata.runtime,
          text: (workOrder ? workOrderText(workOrder) : input.text) + (approved ? proposalDecisionTaskText(approved, 'A11') : '') } });
      break;
    }
    case 'implementation-self-test': {
      const receipt = input.receipt;
      const child = implementationChildren(instance).find(item => sameTask(item.task, receipt.task));
      const retest = currentResume?.retest && child && sameTask(child.task, currentResume.childTask) ? currentResume : undefined;
      const sent = retest ? resumedModel : child && ledger.effect(id, 'model:' + child.taskId);
      const committed = child && ledger.effects(id).find(effect => effect.intent.kind === 'task-commit' && effect.state === 'succeeded'
        && sameTask(effect.intent.task, child.task) && effect.result?.result?.oid === receipt.candidateOid);
      if (!trustedBlockedRouting || !host || !blockedRoutingEnabled(instance) && !evidenceAuditConfiguration(instance) || step.action !== 'operations-implementation'
        || !child?.workOrder || child.report || child.outcome || !committed || !validKey(receipt.turnId) || !validKey(receipt.toolCallId)
        || key !== 'implementation-self-test:' + child.taskId + ':' + digest(receipt.toolCallId)
        || receipt.workOrderDigest !== child.workOrder.digest || !hashValid(receipt.executionDigest)
        || !child.workOrder.requirements.some(req => implementationTestMatches(req, receipt.argv))
        || (retest ? receipt.retest?.key !== retest.key || receipt.retest.standardSha256 !== retest.standard.sha256
          || !hashValid(receipt.retest.auditDigest) || receipt.executionEvidence?.sha256 !== receipt.executionDigest
          || receipt.executionEvidence.path !== 'ans-evidence/' + receipt.executionDigest
          || retest.candidateOid !== receipt.candidateOid || retest.commitEffectKey !== committed.intent.key
          || sent?.state !== 'succeeded' : receipt.retest !== undefined)
        || receipt.exitCode !== 0 || receipt.writeAuditPassed !== true || !validKey(receipt.reviewedBy)
        || sent?.intent.kind !== 'model-send' || !sameTask(sent.intent.task, child.task)
        || !(sent.state === 'claimed' || sent.state === 'succeeded' && sent.result?.result?.turnId === receipt.turnId)) {
        return fail('implementation-self-test-invalid', '模块自测缺当前实施工单、提交和实际执行回合。');
      }
      break;
    }
    case 'blocked-scope-prepared': {
      const scope = input.scope;
      const owner = state.tasks.find(task => sameTask(task.task, scope.origin.task));
      if (!trustedBlockedRouting || !host || !blockedRoutingEnabled(instance) || blockedRoutingProjection(ledger, instance)
        || !owner || owner.outcome || owner.stepId !== stepId || owner.attempt !== attempt
        || scope.origin.stepId !== stepId || scope.origin.attempt !== attempt || scope.origin.entry !== instance.entry
        || scope.governanceDigest !== scopeGovernanceDigest(instance) || scope.binding.generation !== attempt
        || owner.capability === 'independent-assessment' && ledger.effects(id).some(effect => sameTask(effect.intent.task, owner.task)
          && !effect.intent.key.startsWith(blockedScopeReplyModelPrefix)
          && (effect.intent.kind === 'model-send' || effect.intent.kind === 'dispatch'))
        || key !== 'blocked-scope-prepared:' + scope.binding.requestId) {
        return fail('workflow-blocked-scope-stale', '阻塞决定未绑定当前任务与获批依据。');
      }
      break;
    }
    case 'blocked-scope-decided': {
      const scope = blockedRoutingProjection(ledger, instance);
      const decision = input.decision;
      const recovery = disposition && ledger.effect(id, a11RecoveryEffectKey(disposition.key));
      const preparation = scope?.a12bPrepareKey ? acceptancePreparationObservation(ledger, instance) : undefined;
      const preparing = preparation && acceptancePreparationEffectIdentity(ledger.effect(id, preparation.prepareKey));
      const afterReply = scope?.reply && equal(scope.reply.card, scope.binding) ? scope.reply.requestId : undefined;
      if (!trustedBlockedRouting || !host || !scope || scope.decision || scope.governanceDigest !== scopeGovernanceDigest(instance)
        || pendingMissingEvidenceDecision(ledger, instance, scope)
        || scope.revisionLimitExhausted && decision.option === 'stop' && decision.provenance.source !== 'customer'
        || decision.afterReply !== afterReply || afterReply !== undefined && decision.provenance.source !== 'customer'
        || scope.a11DispositionKey && (recovery?.state === 'claimed' || recovery?.state === 'succeeded'
          && disposition?.observation.indexDigest === recovery.intent.expected?.beforeIndex)
        || preparation && (!equal(preparing, preparation.effect) || preparing?.state === 'claimed'
          || decision.option === 'rework' && (!preparation.rework || preparing?.state === 'unknown'))
        || decision.option === 'rework' && !preparation && !scope.evidenceRework
        || key !== 'blocked-scope-decided:' + decision.requestId || decision.requestId !== scope.binding.requestId
        || decision.generation !== scope.binding.generation || decision.digest !== scope.binding.digest
        || !scope.options.some(option => option.id === decision.option)
        || !decisionProvenanceMatches(decision.provenance.source, decision.provenance, scope.binding)) {
        return fail('workflow-blocked-scope-stale', '决定未匹配当前卡、可行选项及真实授权。');
      }
      if (scope.a11DispositionKey && disposition?.resumeExhausted && decision.option === 'stop') {
        if (disposition.confirmation && decision.provenance.source !== 'customer') {
          return fail('workflow-blocked-scope-stale', '停止本次工作流须本人确认。');
        }
        if (!disposition.confirmation) {
          const next: DurableA11Disposition = { ...disposition, generation: disposition.generation + 1, confirmation: 'stop' };
          const kind = 'a11-disposition-updated';
          const nextKey = kind + ':' + next.key + ':' + next.generation;
          const nextEvent: DurableCapabilityEvent = { ...event, key: nextKey, input: { kind, disposition: next } };
          ledger.saveFact(id, storedFact({ key: nextKey, stepId, attempt, kind: 'capability-event', source: 'host', event: nextEvent },
            { key: nextKey, state: 'pending' }));
        }
      }
      if (decision.option === 'isolated-retest') {
        const child = disposition && implementationChildren(instance).find(task => sameTask(task.task, disposition.childTask));
        if (!implementationParent || !child || child.outcome || disposition?.key !== scope.a11DispositionKey || !disposition.retest
          || !disposition.isolatedRetest || !hashValid(disposition.isolatedRetest.isolationDigest)
          || !a11IsolatedRetestAvailable(ledger, instance, disposition)) {
          return fail('workflow-a11-isolated-retest-unavailable', '当前候选没有可执行的额外隔离补测。');
        }
        const { requestId, digest: cardDigest, generation } = decision;
        const isolatedRecovery = { ...disposition.isolatedRetest, priorKey: disposition.key, decision: { requestId, digest: cardDigest, generation } };
        const next: DurableA11Disposition = { ...disposition,
          key: digest(stableJson([instance.ref, stepId, instance.entry, attempt, disposition.childTask, disposition.workOrderDigest,
            disposition.candidateOid, isolatedRecovery])),
          state: 'resumed', generation: disposition.generation + 1, isolatedRecovery,
          isolatedRetest: undefined, isolatedRetestUnavailable: undefined,
          parentReport: implementationParent.report ?? disposition.parentReport,
          retest: { missingRequirements: disposition.retest.missingRequirements } };
        resetReports([child, implementationParent]);
        const kind = 'a11-disposition-resumed';
        const nextKey = kind + ':' + next.key + ':' + next.generation;
        const nextEvent: DurableCapabilityEvent = { ...event, key: nextKey, input: { kind, disposition: next } };
        ledger.saveFact(id, storedFact({ key: nextKey, stepId, attempt, kind: 'capability-event', source: 'host', event: nextEvent },
          { key: nextKey, state: 'pending' }));
      }
      break;
    }
    case 'blocked-scope-replied': {
      const scope = blockedRoutingProjection(ledger, instance);
      const { reply } = input;
      const current = scope && newBlockedScopeReply(ledger, instance, scope, reply);
      if (!trustedBlockedRouting || !trustedLiveSource || !host || originId !== id || !scope || !current
        || pendingMissingEvidenceDecision(ledger, instance, scope)
        || !blockedScopeAuditBasisCurrent(ledger, instance, scope)
        || key !== blockedScopeReplyFactKey(reply.requestId) || !equal(current, reply)) {
        return fail('workflow-blocked-scope-stale', '直接回复未匹配当前普通卡、真实来源、卡点及接收任务。');
      }
      break;
    }
    case 'acceptance-preparation-observed': {
      const next = input.observation;
      const workspace = acceptanceWorkspaceProjection(ledger, instance);
      const prior = workspace?.preparation;
      const scope = blockedRoutingProjection(ledger, instance);
      if (!trustedBlockedRouting || !host || !acceptancePreparationEnabled(instance) || !workspace
        || workspace.prepareKey !== next.prepareKey || !equal(workspace.basis, next.basis)
        || next.entry !== instance.entry || next.generation !== (prior?.generation ?? 0) + 1
        || next.governanceDigest !== scopeGovernanceDigest(instance)
        || !equal(next.effect, acceptancePreparationEffectIdentity(ledger.effect(id, next.prepareKey)))
        || ['stop', 'rework'].includes(scope?.decision?.option ?? '')
        || key !== 'acceptance-preparation-observed:' + next.prepareKey + ':' + next.generation
        || next.result.kind === 'prepared' && (!workspace.binding || next.effect?.state !== 'succeeded'
          || next.result.receiptId !== next.effect.receiptId)
        || next.confirmation && (!prior || !isPreparationBlocker(next.result) || next.digest !== prior.digest)
        || next.rework && next.result.kind !== 'candidate-defect') {
        return fail('acceptance-preparation-observation-stale', '准备结果、当期候选或处置已变化。');
      }
      break;
    }
    case 'a11-disposition-updated':
    case 'a11-disposition-resumed': {
      const next = input.disposition;
      const child = implementationChildren(instance).find(item => sameTask(item.task, next.childTask));
      const recovery = ledger.effect(id, a11RecoveryEffectKey(next.key));
      const scope = blockedRoutingProjection(ledger, instance);
      const resume = input.kind === 'a11-disposition-resumed';
      const sameChild = disposition && sameTask(disposition.childTask, next.childTask);
      const sameExhaustedRetest = sameChild && disposition?.retest && disposition.resumeExhausted && equal(disposition.childReport, next.childReport);
      if (!trustedBlockedRouting || !host || !blockedRoutingEnabled(instance) || !implementationParent || !child
        || (!sameExhaustedRetest && (child.state !== 'reported' || !child.report || !equal(next.childReport, child.report)))
        || !sameTask(implementationParent.task, next.parentTask) || implementationParent.outcome
        || next.entry !== instance.entry || next.governanceDigest !== scopeGovernanceDigest(instance)
        || next.workOrderDigest !== child.workOrder?.digest
        || recovery?.state === 'claimed' || scope?.decision?.option === 'stop'
        || key !== input.kind + ':' + next.key + ':' + next.generation
        || (sameChild ? disposition.state !== 'parked' || next.key !== disposition.key || next.generation !== disposition.generation + 1
          : next.generation !== 1 || scope !== undefined)
        || (resume ? !sameChild || next.state !== 'resumed' || next.standardState !== 'verified' : next.state !== 'parked')) {
        return fail('workflow-a11-disposition-stale', '原挂起、回交或治理依据已变化。');
      }
      if (resume) {
        resetReports(next.retest?.reportReviewGeneration ? [implementationParent] : [child, implementationParent]);
        if (instance.businessReason === '实际作用结果待核对：a11-index-recovery') delete instance.businessReason;
      }
      break;
    }
    case 'a11-retest-observed': {
      const next = input.disposition;
      const child = implementationChildren(instance).find(item => sameTask(item.task, next.childTask));
      if (!trustedBlockedRouting || !host || !currentResume?.retest || !next.retest || !child || child.outcome
        || currentResume.key !== next.key || !sameTask(currentResume.childTask, next.childTask)
        || currentResume.workOrderDigest !== next.workOrderDigest || scopeGovernanceDigest(instance) !== next.governanceDigest
        || next.generation !== currentResume.generation + 1
        || key !== input.kind + ':' + next.key + ':' + next.generation
        || (next.state === 'parked' ? !next.retest.blocker || !next.resumeExhausted && !!resumedModel && resumedModel.state !== 'not-started'
          : !next.retest.failure)) {
        return fail('workflow-a11-disposition-stale', '同候选补测回合或依据已变化。');
      }
      if (next.state === 'parked' && !next.resumeExhausted) {
        child.report = currentResume.childReport;
        child.state = 'reported';
        if (implementationParent && currentResume.parentReport) {
          implementationParent.report = currentResume.parentReport;
          implementationParent.state = 'reported';
        }
      }
      break;
    }
    case 'blocked-scope-resumed': {
      const scope = blockedRoutingProjection(ledger, instance);
      if (!trustedBlockedRouting || !host || !scope?.decision || scope.decision.option === 'stop'
        || scope.retiredRevisionId
        || scope.governanceDigest !== scopeGovernanceDigest(instance) || input.requestId !== scope.binding.requestId
        || key !== 'blocked-scope-resumed:' + input.requestId) return fail('workflow-blocked-scope-stale', '恢复未匹配当前实际决定。');
      if (scope.evidenceAuditKey) {
        if (input.evidenceAction !== scope.decision.option) return fail('workflow-blocked-scope-stale', '证据处置与已批准选择不符。');
        if (input.evidenceAction === 'rework' && scope.evidenceRework && equal(input.evidence, scope.document)) {
          const owner = state.tasks.find(task => sameTask(task.task, scope.evidenceRework!.ownerTask));
          const audit = evidenceAuditProjection(ledger, instance);
          const collector = audit?.collector && state.tasks.find(task => sameTask(task.task, audit.collector!));
          if (step.action !== 'operations-implementation' || owner?.outcome !== 'accepted' || !owner.workOrder
            || owner.workOrder.digest !== scope.evidenceRework.workOrderDigest || audit?.basis.candidateOid !== scope.evidenceRework.sourceCandidateOid
            || !collector || collector.state !== 'reported' || !collector.evidenceWorkOrder)
            return fail('workflow-blocked-scope-stale', '原获批缺文件属主、工单或候选已变化。');
          collector.state = collector.outcome = 'rework';
          break;
        }
        if (input.evidenceAction === 'route' && scope.evidenceRoute && equal(input.evidence, scope.document)) {
          const audit = evidenceAuditProjection(ledger, instance);
          const child = audit?.collector && state.tasks.find(task => sameTask(task.task, audit.collector!));
          if (!child || !child.report || !child.evidenceWorkOrder || child.outcome === 'accepted')
            return fail('workflow-blocked-scope-stale', '换路须接在当前取证任务的正式缺项之后。');
          child.state = child.outcome = 'rework';
          break;
        }
        const revision = currentDocumentRevision(instance);
        if (input.evidenceAction === 'compromise' && scope.evidenceCompromise && revision?.status === 'resumed'
          && revision.origin.taskId === scope.origin.task.taskId && equal(revision.candidate, input.evidence)) {
          const previous = state.tasks.findLast(task => task.evidenceWorkOrder && equal(task.evidenceWorkOrder.basis.standard, scope.document)
            && sameTask(task.evidenceWorkOrder.parentTask, scope.origin.task));
          if (previous && previous.state === 'reported') previous.state = previous.outcome = 'rework';
          break;
        }
        return fail('workflow-blocked-scope-stale', '证据处置缺受信路线或正式修订结算。');
      }
      if (scope.decision.option === 'wait') {
        const report = state.tasks.find(task => sameTask(task.task, scope.origin.task));
        if (!report || !equal(input.evidence, scope.document) || !verificationCapabilitiesValid(input.verificationCapabilities)
          || input.verificationCapabilities.stage !== report.task.stage
          || !input.verificationCapabilities.status.some(row => row.capability === scope.capability && row.status === 'available')) {
          return fail('workflow-blocked-scope-unresolved', '原能力未实际恢复。');
        }
        if (report.task.stage === 'A12a') {
          const author = report.report && runtimeReportFromEvidence(ledger, instance, report.report.evidence);
          if (author?.status === 'blocked') {
            report.state = report.outcome = 'rework';
          } else {
            report.verificationCapabilities = input.verificationCapabilities;
          }
        }
      }
      break;
    }
    case 'review-preflight-failed':
      if (!host || originId !== id || !descriptor.independent || !validKey(input.roleId)
        || key !== 'review-preflight:' + stepId + ':' + attempt || !input.reason.trim() || input.reason.length > 1500
        || input.verificationCapabilities !== undefined && (!trustedBlockedRouting || step.action !== 'independent-standard'
          || !proposalQuestionGroupsEnabled(instance) || !verificationCapabilitiesValid(input.verificationCapabilities, true))
        || state.tasks.some(task => task.stepId === stepId && task.attempt === attempt)) {
        return fail('workflow-review-preflight-invalid', '验收前检异常未绑定当前未派发步骤。');
      }
      break;
    case 'product-intake-recovery':
    case 'product-intent-recovery': {
      const target = directProducts[input.kind === 'product-intake-recovery' ? 'product-prepare-direct' : 'author-intent-direct'];
      const report = runtimeReportFromEvidence(ledger, instance, input.evidence);
      const taskId = graphTaskId(instance.ref, 'convener', stepId, attempt);
      const effect = ledger.effect(id, 'model:' + taskId);
      const request = facts().find(item => item.receipt.state === 'consumed' && item.fact.kind === 'capability-event'
        && item.fact.event.input.kind === 'stage-request')?.fact;
      if (step.action !== target.legacy || !instance.metadata.summary?.trim() || roleId !== 'convener' || parentTaskId !== taskId
        || key !== target.key + ':' + stepId + ':' + attempt || report?.origin !== 'submitted-report' || report.status !== 'blocked'
        || report.taskId !== taskId || report.source?.roleId !== roleId || report.source.turnId !== originId
        || request?.kind !== 'capability-event' || request.event.flowId !== flowId
        || state.tasks.some(task => task.stepId === stepId && task.attempt === attempt)
        || effect?.state !== 'succeeded' || effect.intent.kind !== 'model-send' || effect.intent.stepId !== stepId
        || effect.intent.attempt !== attempt || effect.intent.expected?.roleId !== roleId
        || effect.intent.expected.runtime !== report.source.runtime || effect.result?.result?.turnId !== originId
        || !sameTask(effect.intent.task, {
          stage: target.stage, stageAttempt: attempt, executionAttempt: 1, parentTaskId: request.event.source.originId, taskId, roleId,
        })) {
        return fail(target.key + '-unverified', '现有产品步骤未证明原运营回合明确阻塞且子任务未登记。');
      }
      break;
    }
    case 'product-dispatch-failed':
    case 'task-dispatch-failed': {
      const sent = binding && ledger.effect(id, 'model:' + binding.taskId);
      const allowed = input.kind === 'task-dispatch-failed' ? workflowOwned && binding?.dispatch.actor === 'application'
        : binding?.capability === 'author-intent-direct';
      if (!binding || !allowed || binding.state !== 'pending' || roleId !== 'host'
        || originId !== binding.taskId || parentTaskId !== binding.taskId || key !== input.kind + ':' + binding.taskId
        || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 1024
        || sent && sent.state !== 'not-started') {
        return fail('product-dispatch-failure-unverified', '产品发送失败未绑定尚未开始的直接派发。');
      }
      binding.outcome = 'rejected';
      binding.state = 'rejected';
      break;
    }
    case 'task-report': {
      if (!binding || binding.roleId !== roleId || binding.report || !hashValid(input.evidence.sha256)) {
        return fail('capability-report-invalid', '报告未绑定原生产或验收任务。');
      }
      const operationKey = 'model:' + binding.taskId;
      const handback = evidenceHandbackFor(ledger, instance, binding);
      const formal = evidenceFormalRecoveryGrant(ledger, instance, binding);
      if (!formal && evidenceFormalRecoveryRecorded(ledger, instance, binding)) {
        return fail('evidence-formal-recovery-report-invalid', '正式补交缺可复核的原工单授权事实。');
      }
      if (formal) {
        const active = evidenceFormalRecoveryProjection(ledger, instance);
        const report = evidenceCollectionReportSource(ledger, instance, binding, input.evidence, input.evidenceHandbackKey);
        if (!trustedLiveSource || active?.state !== 'granted' || active.key !== formal.key || !report
          || key !== 'report:' + report.reportId || parentTaskId !== binding.taskId || report.source.turnId !== originId) {
          return fail('evidence-formal-recovery-report-invalid', '正式补交须由原取证角色从唯一已结算的实际新回合回交。');
        }
      } else if (handback || input.evidenceHandbackKey !== undefined) {
        const audit = evidenceAuditProjection(ledger, instance);
        const report = evidenceCollectionReportSource(ledger, instance, binding, input.evidence, input.evidenceHandbackKey);
        if (!handback || handback.state !== 'pending' || !trustedLiveSource || !audit || !sameTask(audit.collector, binding.task)
          || !equal(audit.basis, handback.basis) || !report || key !== 'report:' + report.reportId
          || parentTaskId !== binding.taskId || report.source.turnId !== originId || !report.evidence?.length) {
          return fail('evidence-collection-handback-report-invalid', '补交须由原角色在当前候选范围内从唯一已结算补交回合正式提交。');
        }
      } else if (binding.evidenceWorkOrder && instance.recovery) {
        const eligible = evidenceFormalRecoveryProjection(ledger, instance);
        if (eligible?.state === 'eligible' && sameTask(eligible.task, binding.task)
          && !evidenceCollectionReportSource(ledger, instance, binding, input.evidence)) {
          return fail('evidence-formal-recovery-report-invalid', '原回交须由原取证角色从旧已结算回合正式提交。');
        }
      }
      if (productDirect(binding.capability) || workflowOwned) {
        const report = runtimeReportFromEvidence(ledger, instance, input.evidence);
        const controller = binding === implementationParent;
        const reportEffectKey = formal ? evidenceFormalRecoveryModelKey(formal.key)
          : handback ? evidenceHandbackModelKey(binding.taskId, handback.basis.generation, handback.recoveryKey) : operationKey;
        const effect = controller ? parentEffect() : resumedChild ? resumedModel : ledger.effect(id, reportEffectKey);
        const effectTurnId = effect?.result?.result?.turnId;
        if (!report || key !== 'report:' + report.reportId || parentTaskId !== binding.taskId
          || report.taskId !== binding.taskId || report.source?.roleId !== roleId || report.source.turnId !== originId
          || effect?.intent.kind !== 'model-send' || !sameTask(effect.intent.task, binding.task)
          || effect.intent.stepId !== stepId || effect.intent.attempt !== attempt
          || effect.intent.expected?.roleId !== roleId || effect.intent.expected.runtime !== report.source.runtime
          || effect.state === 'not-started' || (effectTurnId !== undefined ? effectTurnId !== originId : !liveEffect(effect.state))) {
          return fail('capability-report-invalid', '产品报告未绑定当前真实派发及原模型回合。');
        }
        if (binding.capability === 'independent-assessment' && evidenceAuditConfiguration(instance)) {
          const audit = evidenceAuditProjection(ledger, instance);
          const blocked = assessmentDispositionEnabled(instance) && report.status === 'blocked';
          if (!audit || !blocked && audit.state !== 'ready' || input.evidenceAuditGeneration !== audit.basis.generation
            || effect.intent.expected?.evidenceAuditGeneration !== String(audit.basis.generation)
            || report.origin !== 'submitted-report' || !auditReportCovers(report, audit)) {
            return fail('evidence-audit-verdict-invalid', '正式结论须审计同代证据并逐条列明实际证据 ID。');
          }
        }
        if (resumedChild ? !trustedLiveSource || input.recoveryKey !== currentResume?.key || effect.state !== 'succeeded'
          || report.status === 'completed' && report.origin !== 'submitted-report'
          : input.recoveryKey !== undefined) {
          return fail('workflow-a11-resume-report-invalid', '恢复回交须由原属主从绑定的新回合正式提交。');
        }
        if (controller) {
          if (report.origin !== 'submitted-report' || effect.state !== 'succeeded')
            return fail('workflow-implementation-intermediate', '运营派工回合结束，继续等待已派子任务。');
          if (disposition?.state === 'parked' && report.status !== 'blocked') {
            return fail('workflow-blocked-scope-parked', '原挂起仅保留本次阻塞报告。');
          }
          if (report.status === 'completed') {
            if (evidenceAuditConfiguration(instance) && evidenceAuditProjection(ledger, instance)?.state !== 'ready') {
              return fail('evidence-audit-collection-pending', '请先由运营收口当前候选的正式取证。');
            }
            const aggregate = implementationAggregate(ledger, instance);
            const summary = [report.summary.text, ...(report.evidence ?? []).map(item => item.text)].join('\n');
            if (!aggregate || !aggregate.entries.every(row => summary.includes(row.taskId)
              && summary.includes(row.commitOid)) || !summary.includes(aggregate.tipOid)) {
              return fail('workflow-implementation-summary-incomplete', '运营汇总需列出全部获准子任务与实际提交。');
            }
            binding.aggregate = aggregate;
          }
        }
      } else if (!handback && !modelOrigin(operationKey)) {
        return fail('capability-report-invalid', '报告未绑定原生产或验收任务。');
      }
      binding.report = { key, evidence: input.evidence };
      binding.state = 'reported';
      if (resumedChild && currentResume) {
        const report = runtimeReportFromEvidence(ledger, instance, input.evidence);
        const missing = currentResume.retest && report
          ? retestMissing(ledger, instance, binding, currentResume, report) : undefined;
        const defect = currentResume.retest?.failure;
        const defectReported = defect?.assertionFailure && report?.origin === 'submitted-report' && report.status !== 'completed'
          && report.source.turnId === defect.turnId && citesImplementationTest(reportText(report), defect.toolCallId);
        if (!defectReported && (report?.status !== 'completed' || missing?.length)) {
          const disposition = { ...currentResume, state: 'parked' as const, resumeExhausted: true as const,
            generation: currentResume.generation + 1, childReport: currentResume.retest ? currentResume.childReport : binding.report, observation: {
              ...currentResume.observation, reason: '同一工作项的恢复回合未正式完成：' + (report?.status ?? '未报告'),
            }, ...(currentResume.retest ? { retest: { ...currentResume.retest,
              missingRequirements: missing?.length ? missing : currentResume.retest.missingRequirements,
              blocker: currentResume.retest.blocker ?? '本轮正式回交未提供齐备且可核对的当期自测回执。' } } : {}) };
          const kind = currentResume.retest ? 'a11-retest-observed' as const : 'a11-disposition-updated' as const;
          const parkedKey = kind + ':' + disposition.key + ':' + disposition.generation;
          const parked = { key: parkedKey, stepId, attempt, flowId, source: { roleId: 'host', originId: id, parentTaskId: id },
            input: { kind, disposition } };
          ledger.saveFact(id, storedFact({ key: parkedKey, stepId, attempt, kind: 'capability-event', source: 'host', event: parked },
            { key: parkedKey, state: 'pending' }));
        }
      }
      break;
    }
    case 'operator-report':
      if (step.action !== 'governed-implementation' || roleId !== 'convener' || parentTaskId !== input.parentTaskId
        || !state.tasks.some(item => item.stepId === stepId && item.attempt === attempt && item.task.parentTaskId === input.parentTaskId
          && item.report && modelOrigin('model:graph-report:' + item.taskId + ':' + item.report.key))
        || !hashValid(input.evidence.sha256)
        || facts().some(item => item.fact.kind === 'capability-event' && item.fact.event.input.kind === 'operator-report'
          && item.fact.event.input.parentTaskId === input.parentTaskId)) {
        return fail('capability-report-invalid', '运营报告未绑定本次真实实施任务的父派发。');
      }
      break;
    case 'task-closed':
      if (binding?.capability === 'independent-assessment' && assessmentDispositionEnabled(instance) && input.outcome !== 'accepted')
        return fail('assessment-disposition-required', '当前版本须先保留并交回幕僚处理本轮质检阻塞。');
      if (!binding || binding.environmentRecovery || binding.outcome || binding.report?.key !== input.reportKey
        || (step.action === 'operations-implementation' ? !binding.workItemId || !parentTool()
          || binding.task.parentTaskId !== implementationParent?.taskId
          || ledger.effect(id, 'model:' + binding.taskId)?.state !== 'succeeded'
          : workflowOwned ? !host || originId !== binding.taskId
          || ledger.effect(id, 'model:' + binding.taskId)?.state !== 'succeeded'
          : !actor || !modelOrigin('model:graph-report:' + binding.taskId + ':' + input.reportKey))
        || !['accepted', 'rework', 'rejected'].includes(input.outcome)
        || input.documents?.some(ref => !evidencePath(ref))) {
        return fail('capability-close-invalid', '收口对象、任务创建者或报告证据不匹配。');
      }
      if (step.action === 'operations-implementation') {
        if (disposition?.retest && disposition.state === 'parked' && sameTask(binding.task, disposition.childTask))
          return fail('workflow-blocked-scope-parked', '本工作项已挂起，等待补测或原授权处置。');
        const report = runtimeReportFromEvidence(ledger, instance, binding.report.evidence);
        const actions = ledger.effects(id).filter(effect => sameTask(effect.intent.task, binding.task));
        const commit = actions.find(effect => effect.intent.kind === 'task-commit' && effect.state === 'succeeded');
        if (actions.some(effect => requiresEffectResolution(ledger, instance, effect)) || commit && commit.result?.result?.oid !== input.tipOid
          || input.tipOid && !oidValid(input.tipOid) || input.outcome === 'accepted'
          && (report?.origin !== 'submitted-report' || report.status !== 'completed' || !commit)) {
          return fail('workflow-implementation-child-unverified', '子任务报告、提交或未结算作用仍待核验。');
        }
        const originalReport = resumedChild && currentResume && runtimeReportFromEvidence(ledger, instance, currentResume.childReport.evidence);
        const inherited = !currentResume?.retest && originalReport && input.tipOid === currentResume?.candidateOid && binding.workOrder?.digest === currentResume.workOrderDigest
          && commit?.intent.key === currentResume.commitEffectKey && report?.source.turnId === resumedModel?.result?.result?.turnId
          && report?.source.turnId !== originalReport.source.turnId
          && !missingImplementationTests(ledger, instance, binding, input.tipOid, [{ report: originalReport }]).length;
        if ((blockedRoutingEnabled(instance) || evidenceAuditConfiguration(instance)) && input.outcome === 'accepted') {
          if (!binding.workOrder || !input.tipOid || !report || report.taskId !== binding.taskId
            || report.source.roleId !== binding.roleId) return fail('workflow-implementation-child-unverified', '正式回交未匹配当前工单和原属主。');
          const missing = currentResume?.retest && resumedChild ? retestMissing(ledger, instance, binding, currentResume, report)
            : inherited ? [] : missingImplementationTests(ledger, instance, binding, input.tipOid, [{ report }]);
          if (missing.length) return { ok: false, code: 'workflow-implementation-self-test-missing', missingImplementationTests: missing,
            message: '当前提交缺获批工单要求的实际模块自测。应用按当前工单和候选核对同属主补测。\n' + implementationTestRulesText(missing) };
        }
        if (resumedChild && currentResume?.retest && input.outcome !== 'accepted') {
          const defect = currentResume.retest.failure;
          if (!defect?.assertionFailure || !report || report.origin !== 'submitted-report'
            || report.source.turnId !== defect.turnId || !citesImplementationTest(reportText(report), defect.toolCallId)
            || !input.defectNote || input.defectNote.length > 1600 || !citesImplementationTest(input.defectNote, defect.toolCallId)
            || input.defectNote.replace(defect.toolCallId, '').trim().length < 4) {
            return fail('workflow-a11-retest-defect-unverified', '本轮未记录可复核的候选代码缺陷，请按当前补测处置。');
          }
          if (binding.task.executionAttempt >= 3) {
            const blocker = '原运营已核对同候选的实际测试缺陷，原实施返工额度已用尽。';
            const disposition = { ...currentResume, state: 'parked' as const, resumeExhausted: true as const,
              generation: currentResume.generation + 1, retest: { ...currentResume.retest, blocker, defectNote: input.defectNote } };
            const kind = 'a11-retest-observed' as const;
            const parkedKey = kind + ':' + disposition.key + ':' + disposition.generation;
            const parked = { key: parkedKey, stepId, attempt, flowId, source: { roleId: 'host', originId: id, parentTaskId: id },
              input: { kind, disposition } };
            ledger.saveFact(id, storedFact({ key: parkedKey, stepId, attempt, kind: 'capability-event', source: 'host', event: parked },
              { key: parkedKey, state: 'pending' }));
            return fail('workflow-a11-implementation-rework-exhausted', blocker);
          }
        }
        if (receiptCheckOnly) return ok({ key, state: 'pending' });
        binding.commitOid = input.tipOid;
        binding.outcome = input.outcome === 'rework' && binding.task.executionAttempt >= 3 ? 'rejected' : input.outcome;
        binding.state = binding.outcome;
        break;
      }
      if (workflowOwned && input.outcome !== 'rejected') {
        const report = runtimeReportFromEvidence(ledger, instance, binding.report.evidence);
        if (report?.origin !== 'submitted-report' || report.taskId !== binding.taskId
          || (input.outcome === 'accepted' ? report.status !== 'completed' : report.status !== 'blocked' || step.action !== 'independent-assessment')) {
          return fail('capability-close-invalid', '收口结果与原角色提交的报告结论不匹配。');
        }
        if (step.action === 'independent-assessment' && (!input.tipOid || !oidValid(input.tipOid)
          || input.tipOid !== (state.proofs.implementationTip ?? state.proofs.acceptedTip))) {
          return fail('capability-review-candidate-mismatch', '独立验收未绑定本次受信候选提交。');
        }
        if (descriptor.independent && !input.documents?.some(document => {
          const suffix = step.action === 'independent-standard' ? 'criteria' : 'report';
          const expected = new RegExp('^docs/quality/' + flowId + '-' + suffix + '-v[1-9][0-9]*\\.md$');
          return expected.test(document.path) && ledger.effects(id).some(effect => effect.intent.kind === 'task-write'
            && effect.state === 'succeeded' && sameTask(effect.intent.task, input.task)
            && equal(effect.intent.expected?.paths, [document.path]) && effect.intent.expected?.contentSha256 === document.sha256);
        })) return fail('capability-independent-evidence-invalid', '独立验收文件缺少同一任务的实际写入回执。');
      }
      if (step.action === 'governed-implementation' && input.outcome === 'accepted'
        && (!input.tipOid || !ledger.effects(id).some(effect => effect.intent.kind === 'task-commit'
          && effect.state === 'succeeded' && sameTask(effect.intent.task, input.task) && effect.result?.result?.oid === input.tipOid))) {
        return fail('capability-commit-invalid', '实施收口缺少同一任务及候选的受信提交。');
      }
      if (step.action === 'activate-roles' && input.outcome === 'accepted' && (!state.expectedRoles?.length
        || !state.expectedRoles.every(role => state.activatedRoles?.includes(role)))) {
        return fail('workflow-required-roles-incomplete', '批准名单中的必需角色尚未全部激活。');
      }
      binding.outcome = input.outcome;
      binding.state = input.outcome;
      binding.documents = input.documents;
      break;
    case 'card-prepared': {
      const card = input.card;
      const expected = cardKinds[step.action as keyof typeof cardKinds];
      if (expected !== card.cardKind || roleId !== 'chief' && roleId !== 'host' || !card.documents.length
        || card.cardKind !== 'proposal' && card.decisionFields !== undefined
        || card.proposalDecisionMode !== undefined && (card.proposalDecisionMode !== 'question-groups' || card.cardKind !== 'proposal'
          || !proposalQuestionGroupsEnabled(instance) || !card.decisionFields?.length)
        || card.cardKind === 'appointment' && card.decisionProblem !== undefined
        || !validKey(card.requestId) || !Number.isSafeInteger(card.generation) || card.generation < 1
        || card.requestId !== 'dw-card:' + card.digest + ':' + card.generation
        || card.digest !== graphCardDigest(instance.ref, { ...card, stepId, attempt })
        || card.cardKind === 'appointment' && (!state.proposalRoster
          || !card.documents.some(document => equal(document, state.proposalRoster))
          || !equal([...(card.options ?? [])].sort(), [...(state.expectedRoles ?? [])].sort()))
        || state.card && (card.generation !== state.card.generation + 1 || state.card.digest === card.digest
          || facts().some(row => row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'card-decided'
            && row.fact.event.input.requestId === state.card!.requestId))) {
        return fail('capability-card-invalid', '客户卡被绑定到其他能力、证据或代次。');
      }
      state.card = card;
      break;
    }
    case 'card-decided': {
      const card = state.card;
      const selected = input.selected ?? [];
      const structuredApproval = card?.cardKind === 'proposal' && !!card.decisionFields?.length && input.decision === 'approve';
      const groupedApproval = structuredApproval && card.proposalDecisionMode === 'question-groups';
      const answers = groupedApproval ? proposalDecisionAnswers(card.decisionFields!, selected) : undefined;
      const expectedChoice = input.decision === 'approve' ? card?.cardKind === 'intent-confirm' ? 'confirm'
        : structuredApproval && !groupedApproval && input.decisionValues ? proposalDecisionChoiceId(input.decisionValues) : 'accept' : input.decision;
      if (!trustedLiveSource || !card || cardKinds[step.action as keyof typeof cardKinds] !== card.cardKind
        || card.requestId !== input.requestId || card.digest !== input.digest || card.generation !== input.generation
        || key !== 'card-decided:' + card.requestId || originId !== card.requestId
        || !decisionProvenanceMatches(input.authority, input.provenance, card)
        || input.authority === 'customer' && (roleId !== 'customer' || input.delegationRevision !== undefined)
        || input.authority === 'delegated-chief' && (roleId !== 'chief' || input.provenance?.source !== 'delegated-chief'
          || input.delegationRevision !== input.provenance.delegationRevision)
        || !['approve', 'revise', 'reject'].includes(input.decision)
        || input.decision === 'approve' && card.decisionProblem !== undefined
        || (groupedApproval ? !answers?.ok || !equal(answers.value, input.decisionValues)
          : structuredApproval ? !proposalDecisionValuesValid(card.decisionFields!, input.decisionValues)
          || !equal((card.payload?.decisionOptions as Record<string, unknown> | undefined)?.[expectedChoice], input.decisionValues)
          : input.decisionValues !== undefined)
        || facts().some(item => item.fact.kind === 'capability-event' && item.fact.event.input.kind === 'card-decided'
          && item.fact.event.input.requestId === input.requestId)
        || !Array.isArray(selected) || new Set(selected).size !== selected.length || selected.some(choice => !card.options?.includes(choice))
        || (card.cardKind === 'appointment' ? input.decision !== 'approve' || selected.length === 0
          || selected.some(role => !state.activatedRoles?.includes(role))
          : !groupedApproval && (selected.length !== 1 || selected[0] !== expectedChoice))) {
        return fail('capability-card-decision-invalid', '客户裁决不匹配此能力的当前有效卡。');
      }
      if (card.cardKind === 'appointment' && input.decision === 'approve') {
        state.writeSets = state.writeSets?.filter(set => input.selected!.includes(set.roleId));
      }
      break;
    }
    case 'role-activated':
      if (roleId !== 'nominator' || step.action !== 'activate-roles' || !state.expectedRoles?.includes(input.roleId) || !validKey(input.roleId)
        || !equal(input.documents.map(document => document.path).sort(),
          ['boundary.md', 'boundary.yaml', 'role-card.md'].map(file => '角色卡/' + input.roleId + '/' + file))
        || input.proposalRequestId !== state.approvedProposalRequestId
        || !ledger.effects(id).some(effect => effect.intent.key === key && effect.intent.kind === 'role-activation'
          && effect.state === 'succeeded' && effect.result?.result?.roleId === input.roleId
          && effect.result.result.rosterSha256 === state.proposalRoster?.sha256
          && equal(effect.intent.expected?.paths, input.documents.map(document => document.path))
          && equal(effect.intent.expected?.hashes, input.documents.map(document => document.sha256)))
        || !ledger.facts(id).some(item => item.fact.kind === 'capability-event' && item.fact.event.input.kind === 'card-decided'
          && item.fact.event.input.decision === 'approve' && item.fact.event.input.requestId === input.proposalRequestId)) {
        return fail('capability-role-activation-invalid', '角色激活缺少已确认的提案及真实角色文件。');
      }
      state.activatedRoles = [...new Set([...(state.activatedRoles ?? []), input.roleId])];
      break;
    case 'baseline-verified': {
      const effect = ledger.effect(id, input.effectKey);
      if (step.action !== 'team-baseline' && step.action !== 'prepare-existing-branch'
        || roleId !== 'convener' && roleId !== 'host' || effect?.intent.kind !== 'baseline' || effect.state !== 'succeeded'
        || instance.commonDir === '' || !oidValid(input.baselineOid)
        || effect.result?.result?.oid !== input.baselineOid || effect.result.result.branch !== input.branch
        || input.branch !== 'ans/task/' + id) return fail('capability-baseline-invalid', '基线缺少本次受信 Git 操作和仓库绑定。');
      if (step.action === 'team-baseline' && (!input.documents?.some(document => document.path === effect.intent.expected?.planPath
        && document.sha256 === effect.intent.expected.planSha256) || !input.writeSets?.length
        || input.writeSets.some(set => !state.expectedRoles?.includes(set.roleId) || !set.paths.length
          || set.paths.some(path => !safePath(path.replace(/\/$/, '')))))) {
        return fail('capability-team-plan-invalid', '团队基线缺少已核验的计划及名单限定写集。');
      }
      state.writeSets = input.writeSets ?? state.writeSets;
      break;
    }
    case 'archive-verified': {
      const effect = ledger.effect(id, input.effectKey);
      const standard = state.tasks.find(task => task.capability === 'independent-standard' && task.outcome === 'accepted'
        && task.baselineOid === instance.baseline?.oid && task.documents?.some(document => equal(document, input.criteria)));
      const assessment = state.tasks.find(task => task.capability === 'independent-assessment' && task.outcome === 'accepted'
        && task.attempt === attempt && task.documents?.some(document => equal(document, input.report)));
      const audit = evidenceAuditProjection(ledger, instance);
      if (step.action !== 'archive-acceptance' || roleId !== 'host' || effect?.intent.kind !== 'acceptance-archive'
        || effect.state !== 'succeeded' || !oidValid(input.tipOid)
        || !standard || !assessment || standard.roleId !== assessment.roleId
        || effect.intent.expected?.criteriaSha256 !== input.criteria.sha256 || effect.intent.expected?.criteriaPath !== input.criteria.path
        || effect.intent.expected?.reportSha256 !== input.report.sha256 || effect.intent.expected?.reportPath !== input.report.path
        || effect.result?.result?.archivePath !== input.archive.path || effect.result.result.archiveSha256 !== input.archive.sha256
        || effect.result.result.tipOid !== input.tipOid
        || input.tipOid !== (state.proofs.implementationTip ?? state.proofs.acceptedTip)
        || !equal(input.acceptedMissingEvidence ?? [], audit?.acceptedMissingEvidence ?? [])) {
        return fail('capability-archive-invalid', '归档未绑定本次标准、报告和已接受候选。');
      }
      break;
    }
    case 'stop-verified':
      if (!(workflowOwned ? host && originId === id : actor) || step.action !== 'verify-stop' || !validKey(input.reportKey) ||
        !(workflowOwned || input.evidence && ledger.effect(id, 'model:stop:' + stepId + ':' + attempt)?.state === 'succeeded'
          || state.tasks.some(task => task.report?.key === input.reportKey && task.outcome))
        || ledger.effects(id).some(effect => requiresEffectResolution(ledger, instance, effect)) || state.tasks.some(task =>
          !task.outcome && !(task.report && preparations.includes(task.capability as typeof preparations[number])))) {
        return fail('capability-stop-invalid', '未证明任务和实际作用已停稳。');
      }
      break;
  }
  return ok({ key, state: 'pending' });
}

function consume(ledger: DurableLedger, id: string, item: StoredFact, reason?: string) {
  item.receipt = { ...item.receipt, state: reason ? 'ignored' : 'consumed', reason };
  ledger.saveFact(id, item);
}

function settleBlockedRouteRegistration(ledger: DurableLedger, value: StoredInstance, blocker: DurableBlockedRoutingProjection): void {
  if (!blocker.evidenceAuditKey || activeAction(value) !== 'operations-implementation') return;
  const audit = evidenceAuditProjection(ledger, value);
  const child = audit?.collector && value.graph?.tasks.find(task => sameTask(task.task, audit.collector!));
  const order = child?.evidenceWorkOrder;
  const report = child?.report;
  if (audit?.state !== 'blocked' || child?.state !== 'reported' || !child.bindingKey || !order?.approvedArtifacts?.length || !report
    || child.stepId !== value.stepId || child.attempt !== value.attempt || child.flowId !== value.graph?.flowId
    || !sameTask(order.parentTask, blocker.origin.task) || !sameAuditBasis(order.basis, audit.basis) || !audit.missing.length
    || blocker.binding.generation !== audit.basis.generation || blocker.candidateOid !== audit.basis.candidateOid
    || blocker.governanceDigest !== audit.basis.approvalDigest || !equal(blocker.document, audit.basis.standard)) return;
  const id = value.ref.instanceId;
  const dispatch = ledger.fact(id, child.bindingKey);
  const registration = ledger.fact(id, 'evidence-collection-recorded:' + child.taskId + ':' + report.key);
  if (dispatch?.receipt.state !== 'pending' && registration?.receipt.state !== 'pending') return;
  const exact = (row: StoredFact | undefined) => row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event'
    && row.fact.stepId === value.stepId && row.fact.attempt === value.attempt && row.fact.event.flowId === child.flowId ? row.fact.event : undefined;
  const bound = exact(dispatch);
  const recorded = exact(registration)?.input;
  if (!dispatch || !registration || bound?.input.kind !== 'evidence-collection-dispatched' || !equal(bound.input.workOrder, order)
    || bound.source.roleId !== order.parentTask.roleId || bound.source.parentTaskId !== order.parentTask.taskId
    || recorded?.kind !== 'evidence-collection-recorded' || !sameTask(recorded.task, child.task) || recorded.reportKey !== report.key
    || !sameAuditBasis(recorded.basis, audit.basis) || recorded.basis.generation !== order.basis.generation + 1
    || recorded.basis.generation > audit.basis.generation || !sameTask(order.task, child.task)) return;
  const prefix = 'model:evidence-route:';
  const effect = ledger.effects(id).find(row => row.intent.key.startsWith(prefix) && row.intent.kind === 'model-send'
    && row.state === 'succeeded' && row.result?.result?.turnId === bound.source.originId && sameTask(row.intent.task, order.parentTask)
    && row.intent.expected?.roleId === order.parentTask.roleId && row.intent.expected.runtime === value.metadata.runtime
    && row.intent.stepId === value.stepId && row.intent.attempt === value.attempt && (row.executionId ?? id) === engineExecutionId(value));
  if (!effect) return;
  const requestId = effect.intent.key.slice(prefix.length);
  const scope = ledger.facts(id).flatMap(row => {
    const input = row.receipt.state === 'consumed' && row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
    if (input?.kind === 'evidence-audit-blocked' && !input.legacy && sameAuditBasis(input.basis, audit.basis)) return [input.scope];
    if (input?.kind === 'evidence-revision-limit-exhausted' && sameAuditBasis(input.basis, audit.basis)) return [input.scope];
    if (input?.kind === 'evidence-collection-revalidated' && input.replacement?.scope && sameAuditBasis(input.basis, audit.basis)) return [input.replacement.scope];
    return [];
  }).findLast(item => item.binding.requestId === requestId);
  if (!scope || !sameTask(scope.origin.task, order.parentTask) || scope.binding.generation + 1 !== order.basis.generation
    || !equal(scope.evidenceRoute?.artifacts, order.approvedArtifacts) || !consumedEvidenceRoute(ledger, value, audit.basis, scope, child.roleId)) return;
  if (dispatch.receipt.state === 'pending') consume(ledger, id, dispatch);
  if (registration.receipt.state === 'pending') consume(ledger, id, registration);
}

function settleRevisionLimit(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection, item: StoredFact): void {
  const input = item.fact.kind === 'capability-event' ? item.fact.event.input : undefined;
  if (input?.kind !== 'document-revision-limit-refused' && input?.kind !== 'evidence-revision-limit-exhausted') return;
  const context = revisionLimitContext(ledger, value, evidenceAuditProjection(ledger, value), scope);
  const { task, basis, previous, effectKey, turnId, runtime, executionId } = input;
  if (!context || !equal(context.proof, { task, basis, previous, effectKey, turnId, runtime, executionId })) return;
  const id = value.ref.instanceId;
  if (input.kind === 'document-revision-limit-refused') {
    if (item.fact.key === context.refusedKey) consume(ledger, id, item);
    return;
  }
  if (item.fact.key !== context.key || !equal(input.replaces, context.replaces)) return;
  const report = runtimeReportFromEvidence(ledger, value, input.report);
  if (report?.origin === 'submitted-report' && report.status === 'blocked' && report.taskId === task.taskId
    && report.source.roleId === task.roleId && report.source.runtime === runtime && report.source.turnId === turnId) consume(ledger, id, item);
}

function settleMissingEvidenceDecision(ledger: DurableLedger, value: StoredInstance, item: StoredFact, decision: MissingEvidenceFact): void {
  const audit = evidenceAuditProjection(ledger, value);
  const selected = chosenMissingEvidenceRows(audit?.missingEvidenceDecision, decision.decision);
  if (!audit || !selected || !equal(selected, decision.rows) || !equal(audit.basis, decision.basis)
    || item.fact.key !== 'customer-missing-evidence-accepted:' + decision.decision.digest || decision.entry !== value.entry
    || decision.executionId !== engineExecutionId(value)) return;
  const task = audit.collector;
  const collector = value.graph?.tasks.find(row => task && sameTask(row.task, task));
  const registration = evidenceDecisionRegistration(ledger, value, collector, audit.basis);
  if (!registration || !collector?.evidenceWorkOrder || !sameTask(decision.task, collector.evidenceWorkOrder.parentTask)) return;
  if (registration.receipt.state === 'pending') consume(ledger, value.ref.instanceId, registration);
  consume(ledger, value.ref.instanceId, item);
}

function relayExistingRequest(ledger: DurableLedger, instance: StoredInstance): void {
  const event = instance.graph?.existingRequest;
  if (activeAction(instance) !== 'b1-impact-readonly' || instance.attempt !== 1 || event?.input.kind !== 'stage-request') return;
  const key = 'b1-request:' + instance.attempt;
  if (ledger.fact(instance.ref.instanceId, key)) return;
  const fact: DurableFact = { kind: 'stage-request', source: workflowOwnsDispatch(instance) ? 'host' : 'chief', key, stepId: instance.stepId, attempt: instance.attempt,
    sourceTaskId: event.source.originId, requestDigest: event.input.requestDigest, dispatch: event.input.dispatch };
  ledger.saveFact(instance.ref.instanceId, storedFact(fact, { key, state: 'pending' }));
}

export function applyGraph(ledger: DurableLedger, instance: StoredInstance, input: ActivityInput, verifiedMissingEvidence?: string): ActivityOutcome {
  const graph = instance.graph;
  const action = activeAction(instance);
  const id = instance.ref.instanceId;
  if (!graph || !action) return applyStep(ledger, instance, input);
  const pending = ledger.facts(id, true);
  const handbackFailurePending = pending.some(({ fact }) => fact.kind === 'capability-event'
    && fact.stepId === instance.stepId && fact.attempt === instance.attempt && fact.event.input.kind === 'evidence-collection-handback-failed');
  if (legacyActions.has(action) && !handbackFailurePending) {
    for (const item of pending) {
      if (item.fact.kind !== 'capability-event') continue;
      const event = item.fact.event;
      if (event.input.kind === 'evidence-collection-handback-rejected'
        && item.fact.stepId === instance.stepId && item.fact.attempt === instance.attempt) consume(ledger, id, item);
      if (!('task' in event.input) || !['task-report', 'task-closed'].includes(event.input.kind)) continue;
      const binding = event.input.task;
      if (graph.tasks.some(task => task.capability === 'independent-standard' && sameTask(task.task, binding)
        && task.baselineOid === instance.baseline?.oid)) consume(ledger, id, item);
    }
    const outcome = applyStep(ledger, instance, input);
    if (outcome.next && action === 'b3-implement-and-accept' && instance.implementation) {
      const implemented = instance.implementation.task;
      const knownTip = ledger.effects(id).filter(effect => effect.intent.kind === 'task-commit' && effect.state === 'succeeded'
        && sameTask(effect.intent.task, implemented)).at(-1)?.result?.result?.oid;
      if (typeof knownTip === 'string') graph.proofs.acceptedTip = knownTip;
    }
    return outcome;
  }
  if (input.stepId !== instance.stepId || input.entry !== instance.entry) throw new Error('工作流重放步骤不一致。');
  const step = instance.definition.steps[instance.stepId]!;
  if ('terminal' in step) return { terminal: step.terminal, entry: instance.entry };
  for (const item of pending) {
    if (item.fact.kind === 'document-revision' || revisionParksNode(instance) && item.fact.kind === 'effect-settled') consume(ledger, id, item);
    if (item.fact.kind === 'capability-event' && item.fact.event.input.kind === 'blocked-scope-replied') consume(ledger, id, item);
  }
  if (revisionParksNode(instance)) return { entry: instance.entry };
  const events = pending.filter((item): item is StoredFact & { fact: Extract<DurableFact, { kind: 'capability-event' }> } =>
    item.fact.kind === 'capability-event' && (item.fact.attempt === instance.attempt
      || graph.tasks.some(task => task.capability === 'independent-standard' && task.stepId === item.fact.stepId
        && task.attempt === item.fact.attempt && task.baselineOid === instance.baseline?.oid)));
  const here = events.filter(item => item.fact.stepId === instance.stepId);
  if (action === 'operations-implementation' && instance.definition.schema === 2 && instance.definition.executionContract) {
    for (const item of here) {
      const integrated = item.fact.event.input;
      if (integrated.kind === 'task-closed') {
        const worker = implementationChildren(instance).find(child => !!child.contractWorktree && sameTask(child.task, integrated.task));
        const report = worker?.report?.key === integrated.reportKey && ledger.fact(id, integrated.reportKey);
        if (report && report.receipt.state === 'pending') consume(ledger, id, report);
      }
      if (integrated.kind !== 'execution-contract-integrated' || integrated.proof.baseOid !== implementationHead(instance)) continue;
      const effect = ledger.effect(id, integrated.operationKey);
      if (effect?.state !== 'succeeded' || effect.intent.kind !== 'execution-contract-integration'
        || effect.result?.result?.candidateOid !== integrated.proof.candidateOid) continue;
      graph.proofs.implementationTip = integrated.proof.candidateOid;
      for (const child of integrated.proof.commits) graph.proofs['execution-contract-integrated:' + child.workItemId] = child.commitOid;
      consume(ledger, id, item);
    }
  }
  const find = (kind: DurableCapabilityEvent['input']['kind']) => here.find(item => item.fact.event.input.kind === kind);
  const closed = find('task-closed');
  const close = closed?.fact.event.input;
  const closeEffect = action === 'independent-assessment' && close?.kind === 'task-closed' && close.outcome === 'rejected'
    ? ledger.effect(id, 'acceptance-workspace-close:' + close.task.taskId) : undefined;
  const failedClose = closeEffect?.state === 'unknown' && closeEffect.intent.kind === 'acceptance-workspace-close'
    && close?.kind === 'task-closed' && sameTask(closeEffect.intent.task, close.task) ? closeEffect : undefined;
  const workspace = action === 'independent-assessment' ? acceptanceWorkspaceProjection(ledger, instance) : undefined;
  const rejectedTask = close?.kind === 'task-closed' && close.outcome === 'rejected' && (workspace?.closeReceipt || failedClose)
    ? close.task : undefined;
  const busy = (stopKind?: 'a11-index-recovery' | 'acceptance-workspace-prepare') => Boolean(workspace?.receipt && !workspace.closeReceipt && !failedClose)
    || ledger.effects(id).some(effect => effect.intent.stepId === instance.stepId && effect.intent.attempt === instance.attempt
      && requiresEffectResolution(ledger, instance, effect) && effect.intent.key !== failedClose?.intent.key
      && !(stopKind === effect.intent.kind && effect.state === 'unknown')
      && !(rejectedTask && effect.intent.kind === 'acceptance-workspace-browser-capture' && effect.state === 'unknown'
        && sameTask(effect.intent.task, rejectedTask)));
  let outcome: string | undefined;
  let source: StoredFact | undefined;
  const baseline = find('baseline-verified');
  const operator = find('operator-report')?.fact.event.input;
  const productTask = graph.tasks.find(item => item.stepId === instance.stepId && item.attempt === instance.attempt
    && productDirect(item.capability));
  const recoveryAction = action === 'product-prepare' && find('product-intake-recovery') ? 'product-prepare-direct'
    : action === 'author-intent' && find('product-intent-recovery') ? 'author-intent-direct' : undefined;
  const directAction = productDirect(action) ? action
    : productTask && productDirect(productTask.capability) ? productTask.capability : recoveryAction;
  const workflowOwned = workflowOwnsDispatch(instance);
  const assigned = workflowOwned ? graph.tasks.find(task => task.stepId === instance.stepId && task.attempt === instance.attempt) : undefined;
  const sendFailed = find('task-dispatch-failed');
  const taskReport = assigned?.report && runtimeReportFromEvidence(ledger, instance, assigned.report.evidence);
  const deliveredReport = assigned && taskReport && ledger.effect(id, 'model:' + assigned.taskId)?.state === 'succeeded' ? taskReport : undefined;
  const preparation = preparations.includes(action as typeof preparations[number]);
  const assessmentNeedsDisposition = (action === 'independent-assessment' || action === 'independent-standard' && blockedRoutingEnabled(instance)) && deliveredReport?.status === 'blocked'
    && deliveredReport.origin === 'submitted-report' && !assigned?.outcome;
  const assessmentDisposition = action === 'independent-assessment' ? assessmentDispositionProjection(ledger, instance) : undefined;
  const preflight = find('review-preflight-failed');
  const returnedStandard = find('standard-rework-recorded');
  const environmentMissing = find('environment-missing');
  const blocked = blockedRoutingProjection(ledger, instance);
  const contractReferral = step.on?.['contract-change'] && assessmentDisposition?.kind === 'scope' && assessmentDisposition.requirements?.length
    && assessmentDisposition.notified && assigned && sameTask(assigned.task, assessmentDisposition.task) && !busy()
    && !ledger.effects(id).some(effect => liveEffect(effect.state) && requiresEffectResolution(ledger, instance, effect))
    && executionContractProjection(ledger, instance)?.state === 'ready' && graph.proofs['execution-contract-approved']
    && graph.proofs['execution-contract-submitted'] && graph.proofs.implementationTip === assessmentDisposition.basis.candidateOid
    && (!blocked?.decision || blocked.decision.option === 'wait')
    ? ledger.fact(id, 'assessment-disposition-recorded:' + assessmentDisposition.key) : undefined;
  const handbackFailed = find('evidence-collection-handback-failed');
  if (!handbackFailed && !blocked && action === 'operations-implementation' && a11DispositionProjection(ledger, instance)?.state === 'parked') {
    for (const item of pending) {
      if (item.fact.kind === 'effect-settled' || item.fact.kind === 'capability-event'
        && ['a11-disposition-updated', 'a11-retest-observed'].includes(item.fact.event.input.kind)) consume(ledger, id, item);
    }
    return { entry: instance.entry };
  }
  if (action === 'author-execution-contract') {
    source = find('execution-contract-submitted') ?? sendFailed;
    if (source) outcome = source === sendFailed ? 'blocked' : 'submitted';
    const ended = find('execution-contract-author-ended');
    if (!source && ended?.fact.event.input.kind === 'execution-contract-author-ended') {
      const input = ended.fact.event.input;
      const rejected = executionContractAuthorRejection(ledger, instance, input.task, input.turnId);
      const report = runtimeReportFromEvidence(ledger, instance, input.report);
      if (rejected?.key === input.rejectionKey && report?.origin === 'terminal-fallback' && report.taskId === input.task.taskId
        && report.source.roleId === 'chief' && report.source.runtime === instance.metadata.runtime && report.source.turnId === input.turnId) {
        source = ended;
        const { field, message, draft } = rejected.diagnostic;
        if (draft && step.on?.retryable) {
          outcome = 'retryable';
          graph.proofs['execution-contract-format-retry'] = rejected.key;
        } else {
          outcome = 'blocked';
          instance.businessReason = `执行契约未通过校验（${field}）。${message}`;
        }
      }
    }
  } else if (action === 'confirm-execution-contract') {
    const answer = find('execution-contract-decided');
    if (answer?.fact.event.input.kind === 'execution-contract-decided') {
      source = answer;
      const decision = answer.fact.event.input.decision;
      outcome = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'revise';
      if (decision === 'revise') {
        graph.proofs['execution-contract-feedback'] = answer.fact.key;
        delete graph.proofs['execution-contract-format-retry'];
      } else if (graph.proofs['execution-contract-referral'] && step.on?.['defer-amendment']) {
        outcome = 'defer-amendment';
        graph.proofs['execution-contract-amendment-decision'] = answer.fact.key;
        instance.businessReason = decision === 'approve'
          ? '新版契约的签发决定已记录。启用前须核验新角色边界和原候选。当前保持原签发与候选。'
          : '客户已拒绝新版契约。当前保持原签发与候选，原验收问题仍待处理。';
      }
    }
  } else if (action === 'establish-execution-contract-baseline') {
    const checked = find('execution-contract-baseline-verified');
    if (checked?.fact.event.input.kind === 'execution-contract-baseline-verified' && instance.baseline && instance.commonDir && !busy()) {
      source = checked;
      outcome = 'done';
    }
  } else if (action === 'provision-execution-contract-roles') {
    const blocked = find('execution-contract-roles-blocked');
    const ready = find('execution-contract-roles-prepared');
    if (blocked?.fact.event.input.kind === 'execution-contract-roles-blocked') {
      source = blocked;
      instance.businessReason = blocked.fact.event.input.reason;
      outcome = 'blocked';
    } else if (ready?.fact.event.input.kind === 'execution-contract-roles-prepared' && !busy()) {
      source = ready;
      graph.expectedRoles = ready.fact.event.input.roles.map(role => role.roleId);
      graph.activatedRoles = [...graph.expectedRoles];
      graph.roleDocumentPaths = ready.fact.event.input.roles.flatMap(role => role.documents.map(doc => doc.path));
      graph.writeSets = executionContractProjection(ledger, instance)?.review?.generated.writeSets.map(row => ({ ...row })) ?? [];
      outcome = 'ready';
    }
  } else if (contractReferral && contractReferral.receipt.state !== 'ignored' && assessmentDisposition && assigned) {
    source = contractReferral;
    outcome = 'contract-change';
    assigned.state = assigned.outcome = 'rework';
    graph.proofs['execution-contract-referral'] = contractReferral.fact.key;
    graph.proofs['execution-contract-prior-approval'] = graph.proofs['execution-contract-approved']!;
    graph.proofs['execution-contract-prior-submission'] = graph.proofs['execution-contract-submitted']!;
    delete graph.proofs['execution-contract-format-retry'];
    delete graph.proofs['execution-contract-feedback'];
    const report = here.find(row => row.fact.key === assessmentDisposition.reportKey);
    if (report?.receipt.state === 'pending') consume(ledger, id, report);
  } else if (handbackFailed?.fact.event.input.kind === 'evidence-collection-handback-failed') {
    const { failure } = handbackFailed.fact.event.input;
    source = handbackFailed;
    instance.businessReason = '取证补交受阻：' + failure.reason + ' 后续由 ' + failure.responsibleRoleId + ' 核对。';
    outcome = 'failure';
  } else if (blocked?.a12bPrepareKey) {
    const decision = blocked.decision?.option;
    const preparation = acceptancePreparationObservation(ledger, instance);
    if (decision === 'rework' && preparation?.rework && !busy()) {
      source = here.find(item => item.fact.key === 'blocked-scope-decided:' + blocked.binding.requestId);
      if (!source) return { entry: instance.entry };
      graph.proofs['preparation-rework-observation'] = 'acceptance-preparation-observed:' + preparation.prepareKey + ':' + preparation.generation;
      outcome = 'rework';
    } else if (decision === 'stop' && !busy('acceptance-workspace-prepare')) {
      source = here.find(item => item.fact.key === 'blocked-scope-decided:' + blocked.binding.requestId);
      if (!source) return { entry: instance.entry };
      instance.businessReason = '已按当期准备阻塞处置停止：' + blocked.reason;
      outcome = 'blocked';
    } else {
      for (const item of pending) {
        if (item.fact.kind === 'effect-settled' || item.fact.kind === 'capability-event'
          && (item.fact.event.input.kind === 'acceptance-preparation-observed'
            || item.fact.event.input.kind === 'blocked-scope-decided' && item.fact.event.input.decision.option === 'wait')) {
          consume(ledger, id, item);
        }
      }
      return { entry: instance.entry };
    }
  } else if (blocked) {
    if (assessmentDisposition?.kind === 'scope' && !assessmentDisposition.scopeRevision) {
      for (const row of here) {
        if (row.fact.key === assessmentDisposition.reportKey || row.fact.event.input.kind === 'assessment-disposition-recorded'
          || row.fact.event.input.kind === 'assessment-disposition-notified'
          || row.fact.event.input.kind === 'blocked-scope-decided' && row.fact.event.input.decision.option === 'wait') consume(ledger, id, row);
      }
    }
    const renewed = blocked.resumePending && here.find(row => row.fact.key === 'blocked-scope-resumed:' + blocked.binding.requestId);
    if (renewed && !busy()) {
      if (renewed.fact.event.input.kind === 'blocked-scope-resumed' && renewed.fact.event.input.evidenceAction === 'rework'
        && blocked.evidenceRework && blocked.evidenceAuditKey) {
        graph.proofs['evidence-file-rework'] = blocked.evidenceReverificationKey
          ?? (blocked.revisionLimitExhausted && ledger.fact(id, 'evidence-audit-blocked:' + blocked.evidenceAuditKey) === undefined
            ? blocked.revisionLimitExhausted.key : 'evidence-audit-blocked:' + blocked.evidenceAuditKey);
        graph.proofs.implementationTip = blocked.evidenceRework.sourceCandidateOid;
        const routed = ledger.fact(id, graph.proofs['evidence-file-rework']);
        if (routed?.receipt.state === 'pending') consume(ledger, id, routed);
      }
      consume(ledger, id, renewed);
      instance.attempt++;
      changeStep(instance, instance.stepId, renewed.fact.key);
      return { next: instance.stepId, entry: instance.entry };
    }
    if (blocked.decision?.option !== 'stop' || busy(blocked.a11DispositionKey ? 'a11-index-recovery' : undefined)) {
      for (const item of here) {
        if (item.fact.event.input.kind === 'evidence-collection-revalidated') consume(ledger, id, item);
        if (item.fact.event.input.kind === 'customer-missing-evidence-accepted' && item.fingerprint === verifiedMissingEvidence
          && item.fingerprint === digest(stableJson(item.fact))) settleMissingEvidenceDecision(ledger, instance, item, item.fact.event.input);
        if (item.fact.event.input.kind === 'document-revision-limit-refused' || item.fact.event.input.kind === 'evidence-revision-limit-exhausted') {
          settleRevisionLimit(ledger, instance, blocked, item);
        }
      }
      if (here.some(item => item.fact.event.input.kind === 'evidence-collection-recorded'
        || item.fact.event.input.kind === 'evidence-collection-dispatched')) settleBlockedRouteRegistration(ledger, instance, blocked);
      if (blocked.a11DispositionKey) {
        for (const item of pending) {
          if (item.fact.kind === 'effect-settled' || item.fact.kind === 'capability-event'
            && ['a11-disposition-updated', 'a11-retest-observed', 'blocked-scope-decided'].includes(item.fact.event.input.kind)) consume(ledger, id, item);
        }
      }
      return { entry: instance.entry };
    }
    source = here.find(item => item.fact.key === 'blocked-scope-decided:' + blocked.binding.requestId);
    instance.businessReason = '已按当期真实处置停止：' + blocked.reason;
    outcome = step.on?.blocked ? 'blocked' : 'failure';
  } else if (assessmentDisposition && assigned && sameTask(assigned.task, assessmentDisposition.task)) {
    const record = ledger.fact(id, 'assessment-disposition-recorded:' + assessmentDisposition.key);
    const ack = ledger.fact(id, 'assessment-disposition-notified:' + assessmentDisposition.key);
    const retry = assessmentRetryStep(instance);
    if (record && assessmentDisposition.notified && ack && retry && (instance.visits[retry.id] ?? 0) < retry.maxVisits
      && (assessmentDisposition.kind === 'evidence' || assessmentDisposition.kind === 'rework' && assessmentDisposition.rework
        || assessmentDisposition.kind === 'scope' && assessmentDisposition.scopeRevision)
      && !busy()) {
      graph.proofs['assessment-disposition'] = record.fact.key;
      assigned.outcome = assigned.state = 'rework';
      source = ack;
      outcome = 'rework';
    }
    const report = here.find(row => row.fact.key === assessmentDisposition.reportKey);
    if (report?.receipt.state === 'pending') consume(ledger, id, report);
  } else if (action === 'independent-assessment' && step.on?.['environment-missing'] && environmentMissing && !busy()) {
    source = environmentMissing;
    outcome = 'environment-missing';
  } else if (action === 'open-environment-recovery' && !busy()) {
    const origin = recoveryMissing(ledger, instance);
    if (!origin || !step.maxVisits) throw new Error('恢复额度缺少当前冻结缺项。');
    const key = recoveryVisitsKey(origin.missing.basis);
    const visits = instance.visits[key] ?? 0;
    if (visits >= step.maxVisits) {
      const attempts = ledger.facts(id).findLast(row => row.fact.kind === 'capability-event'
        && row.fact.event.input.kind === 'environment-recovery-settled');
      const last = attempts?.fact.kind === 'capability-event' && attempts.fact.event.input.kind === 'environment-recovery-settled'
        ? attempts.fact.event.input.settlement.outcome : undefined;
      instance.businessReason = '验收环境补齐额度已用尽（' + origin.missing.condition.executable + '，候选 '
        + origin.missing.basis.candidateOid + '，已尝试 ' + visits + ' 次）'
        + (last && last.kind !== 'restored' ? '：' + last.reason : '。');
      outcome = 'limit';
    } else {
      instance.visits[key] = visits + 1;
      instance.attempt++;
      outcome = 'done';
    }
  } else if (action === 'operations-environment-recovery') {
    const settled = find('environment-recovery-settled');
    const result = settled?.fact.event.input;
    const otherLiveEffects = () => ledger.effects(id).some(effect => effect.intent.stepId === instance.stepId
      && effect.intent.attempt === instance.attempt && liveEffect(effect.state)
      && (result?.kind !== 'environment-recovery-settled' || result.settlement.outcome.kind !== 'blocked'
        || (effect.intent.kind !== 'environment-install'
          && !(effect.state === 'unknown' && ['model-send', 'dispatch', 'report-delivery'].includes(effect.intent.kind)))));
    if (settled && result?.kind === 'environment-recovery-settled' && !otherLiveEffects()) {
      source = settled;
      outcome = result.settlement.outcome.kind;
      if (result.settlement.outcome.kind === 'blocked') instance.businessReason = '验收环境补齐受阻：' + result.settlement.outcome.reason;
    } else if (sendFailed && !otherLiveEffects()) {
      source = sendFailed;
      outcome = 'blocked';
      const failure = sendFailed.fact.event.input;
      if (failure.kind === 'task-dispatch-failed') instance.businessReason = '验收环境补齐任务未送达：' + failure.reason;
    }
  } else if (preflight?.fact.event.input.kind === 'review-preflight-failed' && !busy()) {
    source = preflight;
    instance.businessReason = '独立验收派发前检未通过（' + preflight.fact.event.input.roleId + '）：' + preflight.fact.event.input.reason;
    outcome = step.on?.blocked ? 'blocked' : 'failure';
  } else if (workflowOwned && (sendFailed || assigned && !directAction && (assigned.outcome === 'rejected' && !returnedStandard
    || !assigned.outcome && deliveredReport && deliveredReport.status !== 'completed' && !assessmentNeedsDisposition)) && !busy()) {
    source = sendFailed ?? closed ?? here.find(item => item.fact.key === assigned?.report?.key);
    const failure = sendFailed?.fact.event.input;
    instance.businessReason = failure?.kind === 'task-dispatch-failed' ? '任务未送达：' + failure.reason
      : failedClose ? '验收回环预览关闭无法核验：' + failedClose.result?.evidence
        : '当前角色未完成任务：' + (deliveredReport?.summary.text.replace(/\s+/g, ' ').slice(0, 400) ?? '正式收口未通过。');
    if (assigned) {
      assigned.outcome = 'rejected';
      assigned.state = 'rejected';
    }
    outcome = step.on?.blocked ? 'blocked' : 'failure';
  } else if (directAction) {
    if (!productTask) {
      const summary = instance.metadata.summary?.trim();
      if (summary) {
        const problem = directAction === 'author-intent-direct' ? revisedIntentDecisionProblem(ledger, instance) : undefined;
        const opened = directProductTask(instance, directAction, summary, problem);
        graph.flowId = opened.flowId;
        graph.tasks.push(opened);
      } else {
        instance.businessReason = '产品任务缺少原始需求。';
        if (productDirect(action)) outcome = 'blocked';
      }
    } else if (!busy()) {
      const failed = find('product-dispatch-failed');
      const failure = failed?.fact.event.input;
      if (failure?.kind === 'product-dispatch-failed') {
        source = failed;
        instance.businessReason = '产品任务未送达：' + failure.reason;
        if (productDirect(action)) outcome = 'blocked';
      } else if (productTask.report) {
        const report = runtimeReportFromEvidence(ledger, instance, productTask.report.evidence);
        const delivery = ledger.effect(id, 'model:' + productTask.taskId);
        if (report && delivery?.state === 'succeeded' && delivery.result?.result?.turnId === report.source.turnId) {
          source = here.find(item => item.fact.key === productTask.report?.key);
          if (source) {
            const ready = report.status === 'completed';
            const clarify = directAction === 'author-intent-direct' && report.origin === 'submitted-report' && report.status === 'blocked';
            productTask.outcome = ready ? 'accepted' : 'rejected';
            productTask.state = productTask.outcome;
            outcome = productDirect(action) ? (ready ? 'ready' : clarify ? 'clarify' : 'blocked') : (ready ? 'done' : undefined);
            if (!ready) {
              const label = clarify ? '产品请求澄清' : '产品任务未完成（' + report.status + '）';
              instance.businessReason = label + '：' + report.summary.text.replace(/\s+/g, ' ').slice(0, 400);
            }
          }
        }
      }
    }
  } else if (action === 'operations-implementation') {
    const children = implementationChildren(instance);
    const rejected = children.find(child => child.outcome === 'rejected');
    if (!busy() && (rejected || assigned?.report)) {
      const aggregate = assigned?.aggregate;
      const retry = activeAssessmentRetry(ledger, instance);
      const lastAccepted = children.findLast(task => task.outcome === 'accepted' && (task.contractWorktree
        ? aggregate?.entries.some(entry => entry.taskId === task.taskId && entry.commitOid === task.commitOid && entry.reportKey === task.report?.key)
        : task.commitOid === aggregate?.tipOid))
        ?? (retry?.kind === 'evidence' || retry?.kind === 'scope' ? graph.tasks.findLast(task => task.attempt < instance.attempt && task.workItemId
          && task.commitOid === aggregate?.tipOid && task.outcome === 'accepted') : undefined);
      if (assigned?.report && aggregate && lastAccepted && !rejected) {
        source = here.find(item => item.fact.key === assigned.report?.key);
        if (source) {
          assigned.state = 'accepted';
          assigned.outcome = 'accepted';
          graph.proofs.implementationTip = aggregate.tipOid;
          instance.implementation = { kind: 'implementation-accepted', source: 'convener', key: source.fact.key,
            stepId: instance.stepId, attempt: instance.attempt, task: lastAccepted.task,
            reportKey: lastAccepted.report!.key, operatorReport: assigned.report.evidence };
          outcome = 'done';
        }
      } else {
        const report = assigned?.report && runtimeReportFromEvidence(ledger, instance, assigned.report.evidence);
        instance.businessReason = rejected ? '实施工作项未获接受或返工已达额度：' + rejected.workItemId
          : '运营报告实施受阻：' + (report?.summary.text.replace(/\s+/g, ' ').slice(0, 400) ?? '未提交完整汇总。');
        outcome = 'failure';
      }
    }
  } else if (workflowOwned && preparation) {
    if (assigned && deliveredReport?.status === 'completed' && !busy()) {
      assigned.outcome = 'accepted';
      assigned.state = 'accepted';
      source = here.find(item => item.fact.key === assigned.report?.key);
      outcome = 'done';
    }
  } else if (workflowOwned && action === 'independent-standard') {
    const returned = returnedStandard;
    if (returned?.fact.event.input.kind === 'standard-rework-recorded'
      && returned.fact.attempt === instance.attempt && assigned && sameTask(assigned.task, returned.fact.event.input.task) && !busy()) {
      const rework = returned.fact.event.input.rework;
      const report = here.find(item => item.fact.key === rework.reportKey);
      if (report) consume(ledger, id, report);
      if (!rework.exhausted) {
        for (const item of pending) if (item !== returned && item.fact.attempt === instance.attempt
          && (item.fact.kind === 'effect-settled' || item.fact.kind === 'capability-event' && item.fact.event.input.kind === 'task-bound')) consume(ledger, id, item);
        consume(ledger, id, returned);
        instance.attempt++;
        changeStep(instance, instance.stepId, returned.fact.key);
        return { next: instance.stepId, entry: instance.entry };
      }
      instance.businessReason = `A12a 标准两次自动返工后仍无法签发（${rework.expectedPath}，${rework.reportKey}）。${rework.diagnostic.message}`;
      source = returned;
      outcome = 'failure';
    } else if (assigned?.outcome === 'accepted' && !busy()) {
      source = closed;
      outcome = 'done';
    }
  } else if (preparation || action === 'independent-standard') {
    source = find('task-bound');
    if (source) outcome = 'done';
  } else if (action === 'author-intent' || action === 'author-proposal' || action === 'governed-implementation') {
    if (close?.kind === 'task-closed' && close.outcome === 'accepted' && !busy()
      && (action === 'governed-implementation' ? operator?.kind === 'operator-report'
        && operator.parentTaskId === close.task.parentTaskId : workflowOwned || !!close.documents?.length)) {
      source = closed;
      outcome = 'done';
      if (action === 'governed-implementation' && close.tipOid && operator?.kind === 'operator-report') {
        graph.proofs.implementationTip = close.tipOid;
        instance.implementation = { kind: 'implementation-accepted', source: 'convener', key: closed!.fact.key,
          stepId: instance.stepId, attempt: instance.attempt, task: close.task, reportKey: close.reportKey,
          operatorReport: operator.evidence };
      }
    }
  } else if (action === 'confirm-intent' || action === 'confirm-proposal' || action === 'confirm-appointment') {
    const decision = find('card-decided');
    const result = decision?.fact.event.input;
    if (decision && result?.kind === 'card-decided') {
      const applied = action === 'confirm-intent' && result.decision === 'approve' && decision.fact.decisionRecordedAt
        ? pending.find(row => row.fact.kind === 'intent-decision-applied' && row.fact.stepId === instance.stepId
          && row.fact.attempt === instance.attempt && row.fact.requestId === result.requestId
          && row.fact.digest === result.digest && row.fact.generation === result.generation
          && digest(stableJson(row.fact)) === row.fingerprint)
        : undefined;
      if (applied) consume(ledger, id, applied);
      if (action !== 'confirm-intent' || result.decision !== 'approve' || !decision.fact.decisionRecordedAt || applied) {
        source = decision;
        if (action === 'confirm-proposal' && proposalQuestionGroupsEnabled(instance)) {
          if (result.decision === 'revise') graph.proofs['proposal-revision'] = decision.fact.key;
          else delete graph.proofs['proposal-revision'];
        }
        outcome = result.decision === 'approve' ? 'approved' : result.decision === 'reject' ? 'rejected' : 'revise';
      }
    }
  } else if (action === 'activate-roles') {
    const activated = find('role-activated');
    const known = graph.activatedRoles ?? [];
    if (graph.expectedRoles?.length && graph.expectedRoles.every(role => known.includes(role))
      && close?.kind === 'task-closed' && close.outcome === 'accepted' && !busy()) {
      source = closed ?? activated;
      outcome = 'done';
    }
  } else if (action === 'team-baseline' || action === 'prepare-existing-branch') {
    if (instance.baseline && instance.commonDir && (action === 'prepare-existing-branch' || !!baseline) && !busy()) {
      source = baseline;
      outcome = 'done';
      if (assigned) {
        assigned.outcome = 'accepted';
        assigned.state = 'accepted';
      }
    }
  } else if (action === 'observe-existing') {
    source = find('stage-request');
    if (graph.observedHead && source && graph.existingRequest?.key === source.fact.key && !busy()) outcome = 'done';
    else source = undefined;
  } else if (action === 'finish-readonly') {
    if (!ledger.effects(id).some(effect => effect.intent.kind !== 'model-send' && effect.intent.kind !== 'dispatch'
      && effect.intent.kind !== 'report-delivery' && effect.state !== 'not-started') && !busy()) outcome = 'done';
  } else if (action === 'independent-assessment') {
    if (close?.kind === 'task-closed' && graph.tasks.some(task => task.capability === 'independent-standard' && task.outcome === 'accepted')
      && !busy()) {
      source = closed;
      outcome = close.outcome === 'rejected' ? 'blocked' : close.outcome;
    }
  } else if (action === 'archive-acceptance' || action === 'verify-stop') {
    source = find(action === 'archive-acceptance' ? 'archive-verified' : 'stop-verified');
    if (source) {
      outcome = 'done';
      const closure = source.fact.kind === 'capability-event' && source.fact.event.input;
      if (closure && closure.kind === 'archive-verified') graph.acceptanceArchive = closure.archive;
    }
  } else if (step.maxVisits && !busy()) {
    const visited = instance.visits[instance.stepId] ?? 0;
    if (visited >= step.maxVisits) {
      outcome = 'limit';
      const formatKey = graph.proofs['execution-contract-format-retry'];
      const rejected = action === 'retry-execution-contract' && formatKey ? ledger.fact(id, formatKey)?.fact : undefined;
      if (rejected?.kind === 'capability-event' && rejected.event.input.kind === 'execution-contract-author-rejected') {
        const { field, message } = rejected.event.input.diagnostic;
        instance.businessReason = `执行契约已用尽 ${step.maxVisits} 次更正额度（${field}）。${message} 请从客户入口核对需求后重新发起。`;
      }
    } else {
      instance.visits[instance.stepId] = visited + 1;
      instance.attempt++;
      outcome = 'done';
    }
  }
  for (const item of pending) {
    if (item.fact.kind === 'effect-settled') consume(ledger, id, item);
    if (item.fact.attempt < instance.attempt && !events.includes(item as typeof events[number])) consume(ledger, id, item, 'attempt-retired');
  }
  for (const item of events) {
    if ((directAction || workflowOwned) && item.fact.stepId === instance.stepId
      && item.fact.event.input.kind === 'task-report' && item !== source
      && !(outcome && (action === 'operations-environment-recovery' || outcome === 'environment-missing'))) continue;
    if (item === source || (item.fact.event.input.kind !== 'stage-request' || action !== 'observe-existing')
      && ['stage-request', 'task-bound', 'task-report', 'implementation-dispatch', 'environment-recovery-dispatch',
        'implementation-self-test', 'blocked-scope-prepared', 'blocked-scope-decided', 'blocked-scope-resumed', 'acceptance-preparation-observed',
        'evidence-collection-dispatched', 'evidence-collection-handback-rejected',
        'evidence-collection-recorded', 'evidence-collection-revalidated', 'evidence-collection-closed', 'evidence-execution-recorded', 'evidence-audit-blocked',
        'execution-contract-evidence-recorded', 'execution-contract-author-rejected',
        'assessment-disposition-recorded', 'assessment-disposition-notified',
        'a11-disposition-updated', 'a11-disposition-resumed', 'a11-retest-observed',
        'product-intake-recovery', 'product-intent-recovery', 'card-prepared', 'role-activated'].includes(item.fact.event.input.kind)
      || action === 'operations-implementation' && item.fact.event.input.kind === 'task-closed'
      || item.fact.event.input.kind === 'operator-report' && outcome === 'done'
      || item.fact.stepId !== instance.stepId && item.fact.event.input.kind === 'task-closed') consume(ledger, id, item);
  }
  if (!outcome) return { entry: instance.entry };
  const descriptor = capabilities[action];
  for (const retired of descriptor.retires ?? []) delete graph.proofs[retired];
  for (const proof of descriptor.outcomes[outcome] ?? []) graph.proofs[proof] = source?.fact.key ?? input.stepId;
  const next = outcome === 'limit' ? step.onLimit : outcome === 'failure'
    ? ('onFailure' in step ? step.onFailure : undefined) : step.on?.[outcome] ?? step.next;
  if (!next && outcome === 'failure') {
    instance.status = 'blocked';
    delete instance.actionIntent;
    instance.entry++;
    for (const item of ledger.facts(id, true)) consume(ledger, id, item, 'instance-terminal');
    return { terminal: 'blocked', entry: instance.entry };
  }
  if (!next) throw new Error('工作流没有固定分支。');
  if (action.startsWith('confirm-')) delete graph.card;
  changeStep(instance, next, source?.fact.key);
  relayExistingRequest(ledger, instance);
  const nextStep = instance.definition.steps[next]!;
  if ('terminal' in nextStep) {
    for (const item of ledger.facts(id, true)) consume(ledger, id, item, 'instance-terminal');
    return { terminal: nextStep.terminal, entry: instance.entry };
  }
  return { next, entry: instance.entry };
}
