import { basename, dirname, isAbsolute, join, relative, win32 } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import type { readFile } from 'node:fs/promises';
import { parseDocument } from 'yaml';
import { DURABLE_ACTIVITY_CONTRACT, DURABLE_EXECUTOR, DURABLE_GRAPH_ACTIVITY_CONTRACT, DURABLE_GRAPH_EXECUTOR,
  DURABLE_EVIDENCE_AUDIT_EXECUTOR, DURABLE_EVIDENCE_AUDIT_ACTIVITY_CONTRACT, DURABLE_EXECUTION_CONTRACT_EXECUTOR,
  DURABLE_EXECUTION_CONTRACT_ACTIVITY_CONTRACT, evidenceHandbackModelKey } from '../../model/durable-workflow.ts';
import type {
  DurableAcceptMissingEvidenceInput, DurableAcceptedMissingEvidenceRow, DurableAcceptanceDispatchPermit, DurableAssessmentDisposition, DurableAcceptancePreparationInput, DurableAcceptancePreparationObservation,
  DurableAcceptancePreparationPath, DurableAcceptancePreparationRework, DurableAcceptancePreparationResult,
  DurableCloseEvidenceCollectionInput, DurableDispatchEvidenceCollectionInput, DurableEvidenceAuditProjection, DurableEvidenceAuditRecord,
  DurableB2EvidenceDecision, DurableEvidenceBlockerInput, DurableEvidenceCollectionArtifact, DurableRecordEvidenceCollectionInput,
  DurableEvidenceCollectionHandback, DurableFailEvidenceCollectionHandbackInput, DurableRejectEvidenceCollectionReportInput,
  DurableEvidenceCollectionReverification,
  DurableEvidenceFormalRecovery,
  DurableWorkflowRecovery, DurableWorkflowRecoveryCheckpoint,
  DurableA11Disposition, DurableA11GitObservation, DurableA11IsolatedRetestPreflight, DurableStandardRework,
  DurableAcceptanceEnvironmentDispatch, DurableAcceptanceEnvironmentMissing, DurableAcceptanceEnvironmentSettlement,
  DurableAcceptanceWorkspaceBrowserCaptureReceipt, DurableAcceptanceWorkspaceProjection, DurableAcceptanceWorkspaceRunReceipt, DurableGraphCard, DurableProposalDecision,
  DurableBlockedRoutingProjection, DurableBlockedScopeDecisionInput, DurableBlockedScopeReplyInput, DurableBlockedScopeRequest, DurableVerificationCapabilitySnapshot, DurableVerificationPreflightFn,
  DurableCapabilityEvent, DurableDecisionBinding, DurableDefinitionSelection, DurableDefinitionSnapshot, DurableDelivery, DurableDomainRequest, DurableEffect, DurableEffectClaim, DurableEffectIntent, DurableEffectOutcome, DurableEffectRecord,
  DurableExecutionContractBaselinePermit, DurableExecutionContractDecisionInput, DurableExecutionContractPreparedRole, DurableExecutionContractReviewPermit,
  DurableStartExecutionContractInput,
  DurableExecutionContractIntegrationProof, DurableExecutionContractIntegrationRequest, DurableExecutionContractIntegrationReservation,
  DurableExecutionContractWorkerRequest, DurableExecutionContractWorkerReservation, DurableExecutionTaskWorktreeBinding,
  DurableEvidenceRef, DurableFact, DurableFactReceipt, DurableInstanceRef, DurableOwner, DurablePendingTask, DurableProjection, DurableResult, DurableStartInput,
  DurableReleaseDecisionInput, DurableStartProposal, DurableStartProposalDecisionInput, DurableStartProposalInput, DurableTaskBinding, DurableReviewPreflightFn,
} from '../../model/durable-workflow.ts';
import {
  changeWorkspaceOwner, DurableLedger, definitionFiles, digest, ensureManagedDirectory, gitRead, pinRepositoryDefinition, publishRevisionProjectFile,
  readCandidateBlob, readImportedDefinition, readProjectFile, readRevisionProjectFile, releaseOwner,
  repositoryIdentity, repositoryOwner, reserveOwnerState, reserveWorkspace, saveDefinitionFile, stableJson, workspaceIdentity, workspaceOwner,
} from '../../provider/durable-workflow/public.ts';
import type { OutboxItem, StoredInstance, StoredStartSelection, WorkspaceIdentity, WorkspaceReservation } from '../../provider/durable-workflow/public.ts';
import { checkGitProtectionFactsCurrent, readGitProtectionFacts } from '../../provider/trunk/public/trunk-store.ts';
import { createRuntimeSessionStore } from '../../provider/runtime/session-store.ts';
import { deriveDurableEvidenceWriter, deriveDurablePathBWriteSets, finalizeIntent, preflightTeamPlanFixed, readWorkflowLedger } from '../../common/编排/workflow-service.ts';
import type { CompleteTeamPlanFixedInput } from '../../common/编排/workflow-service.ts';
import { appendTaskEvent, DEFAULT_TASKS_MAX_BYTES, readTaskState, TASKS_STATE_REL, taskEvent, validateTaskStateEvent } from '../../common/编排/task-state.ts';
import { loadLatestRoster, parseIntentDecisionRequirements, parseProposalDecisionFields, proposalDecisionChoices, proposalDecisionQuestions, reviewRoleIdOfRoster } from '../../common/编排/workflow-preconditions.ts';
import { parseCriteriaText, parseEvidenceMeta } from '../../common/编排/evidence-check.ts';
import { domainWorkflowView, withWorkflowValidation } from '../../common/编排/workflow-state.ts';
import { WORKFLOW_LEDGER_SCHEMA } from '../../model/runtime.ts';
import type { ImplementationSelfTestObservation, WorkflowDocumentRef, WorkflowEvent, WorkflowStage } from '../../model/runtime.ts';
import { readIntentEntryFacts } from '../../common/shared/intent-entry-contract.ts';
import { RUNTIME_KINDS } from '../../common/shared/runtime-shared.ts';
import type { RuntimeKind } from '../../common/shared/runtime-shared.ts';
import { parseDefinition } from './definition.ts';
import { preflightScriptVerified, recoveryEvent, recoveryMissing, recoveryOwners, recoveryProjection, validMissingEvidence } from './acceptance-environment.ts';
import { acceptancePreparationEffectIdentity, acceptancePreparationEnabled, acceptancePreparationObservation, acceptancePreparationPermit,
  acceptancePreparationReworkStep, acceptanceWorkspaceProjection, isBrowserCaptureArtifact, isPreparationBlocker, verifyBrowserCaptureEvents,
  workspaceWasPrepared } from './acceptance-workspace.ts';
import { a11DispositionProjection, a11IsolatedRetestAvailable, a11ObservationValid, a11RecoveryClaimMatches, a11RecoveryEffectKey, a11RecoveryProof,
  a11ResumeModelKey, blockedRoutingEnabled, blockedRoutingProjection, blockedScopeEvent, blockedScopeReplyFactKey, blockedScopeReplyModelPrefix,
  blockedScopeReplyRecord, blockedScopeReplyTextValid, cleanRetestObservation, commandClaimMatches, currentVerificationPlan, historicalNodeTestScope, implementationNodeFiles, implementationTestCommand, implementationTestMatches,
  implementationWorkOrderMatches, newBlockedScope, newBlockedScopeReply, newEvidenceAuditScope, readCommandObservation, readVerificationPlan, replaceableEvidenceScope, scopeGovernanceDigest,
  unavailableVerification, verificationCapabilitiesValid } from './blocked-routing.ts';
import { DocumentRevisionService, currentDocumentRevision, documentRevisionEnabled, documentRevisionOwner, documentRevisionProjection, effectiveRevisionEvidence,
  revisionParksNode } from './document-revision.ts';
import { WorkflowStartActivation, readExecutionContractRequirement, validExecutionContractRequirement } from './activation.ts';
import { deriveExecutionContract, parseExecutionContract } from './execution-contract.ts';
import type { ExecutionContractValidationContext } from './execution-contract.ts';
import { capabilities, graphNeedsWrite, workflowTaskRoles } from './capabilities.ts';
import { acceptedImplementationCoverage, activeAssessmentRetry, admitCapability, applyGraph, assessmentDispositionProjection, assessmentRetryStep, auditCommandReceipt, auditReportCovers, capabilityEvidence, graphCardDigest, graphTaskId, implementationAggregate,
  evidenceAuditDeliveryPermit, evidenceAuditProjection, executionContractAuthorRejection, executionContractAuthorRejectionKey,
  executionContractBaselinePlan, executionContractPlannerTurn, executionContractProjection, executionContractRoleEffectKey,
  executionContractEvidenceKey, executionContractHasCollector, executionContractIntegrationPlan, executionContractOrchestratorTurn,
  executionContractWorkerPlan, executionContractWorktreeKey,
  implementationChildren, implementationDispatchItems, implementationHead, implementationItems,
  evidenceCollectionReportSource, evidenceCollectionReverification, evidenceFormalRecoveryFactKey, evidenceFormalRecoveryGrant, evidenceFormalRecoveryProjection, evidenceFormalRecoveryRecorded,
  evidenceHandbackExecutionKeys, evidenceHandbackFailureKey, evidenceHandbackFor, evidenceHandbackFormalReport, evidenceHandbackKey, recoveryCheckpointMatches, rejectedEvidenceReport,
  chosenMissingEvidenceRows, currentEvidenceRevisionLimit, implementationPreparationRepair, missingAuditEvidence, missingEvidenceAfterChoice, pendingMissingEvidenceDecision, previousCollectorReceipt, proposalRevisionContext, revisionLimitContext, runtimeReportFromEvidence, sameAuditBasis,
  standardReworkBasis, standardReworkBudget, standardReworkProjection, unverifiedRequirements, validAuditCommandRecords } from './path-a.ts';
import { graphDocumentRoots, graphImplementationPaths, requiresEffectResolution, takeEffect, settleEffect, teamBaselineTurnCurrent } from './effects.ts';
import { acceptancePreparationArchitecture, admitFact, b2EvidenceDecisionProjection, currentProposalDecision, deliveryFor, evidenceRequirementsFromB1, releaseCandidateOid, scopeDecisionFor, storedFact } from './facts.ts';
import { actionOf, activeAction, applyStep, assessmentDispositionEnabled, decisionProvenanceMatches, engineActivityIsCurrent, engineExecutionId, equal, evidenceAuditConfiguration, factShape, fail, hashValid, liveEffect, oidValid, ok, project as baseProjection, proposalQuestionGroupsEnabled, safePath, sameInstance, sameTask, validKey, workflowOwnsDispatch } from './rules.ts';
import type { ActivityInput, ActivityOutcome } from './rules.ts';

export type { ActivityInput, ActivityOutcome } from './rules.ts';
export { parseDefinition } from './definition.ts';
export { implementationTestCommand, implementationTestMatches, implementationTestRulesText, workOrderText as implementationWorkOrderText } from './blocked-routing.ts';

export async function verifyImplementationRetestInputs(projectRoot: string, candidateOid: string, paths: readonly string[],
  argv: readonly string[], standard?: DurableEvidenceRef): Promise<DurableResult<true>> {
  const unusable = (message: string) => fail('workflow-a11-retest-command-unavailable', message);
  if (!implementationTestCommand(argv) || !oidValid(candidateOid)) return unusable('命令不符合当前正式模块自测语法。');
  const executable = basename(argv[0]!.replaceAll('\\', '/')).toLowerCase().replace(/\.(?:cmd|exe|ps1)$/, '');
  try {
    if (standard && digest(await readProjectFile(projectRoot, standard.path, MaxEvidenceBytes)) !== standard.sha256)
      return unusable('本轮原签发标准的实际字节已变化。');
    if (executable === 'node') {
      const files = implementationNodeFiles(argv);
      const covered = (file: string) => paths.some(root => file === root || root.endsWith('/') && file.startsWith(root));
      if (!files) return unusable('补测无法核对 Node 参数或字面路径；请使用允许的只读参数和项目内具体模块文件。');
      const actualFile = async (file: string) => (await lstat(join(projectRoot, file))).isFile()
        && relative(projectRoot, await realpath(join(projectRoot, file))).replaceAll('\\', '/') === file;
      if (!files.length) {
        const tracked = (await gitRead(projectRoot, ['ls-tree', '-r', '--name-only', '-z', candidateOid])).split('\0').filter(Boolean);
        const recognized = tracked.filter(file => safePath(file)
          && /(?:^|\/)(?:test\/.*|test(?:[-_].*)?|[^/]+[.](?:test|spec))[.](?:[cm]?[jt]s)$/u.test(file));
        if (!recognized.some(covered) || recognized.some(file => !covered(file)))
          return unusable('无法在整个候选的默认 Node 测试发现范围内隔离当前模块。请选择获批范围内的实际模块测试文件。');
        files.push(...recognized);
      }
      if (!files.every(covered) || !await trackedFiles(projectRoot, candidateOid, files) || !(await Promise.all(files.map(actualFile))).every(Boolean))
        return unusable('全部模块测试或语法检查文件须由同候选跟踪、处于获批模块并且当前可读：' + files.join('、'));
      return ok(true);
    }
    if (!await trackedFiles(projectRoot, candidateOid, ['package.json'])) return unusable('同候选缺受 Git 跟踪的 package.json。');
    const manifest = JSON.parse((await readProjectFile(projectRoot, 'package.json', MaxEvidenceBytes)).toString('utf8')) as { scripts?: Record<string, unknown> };
    const scriptName = argv[1] === 'test' ? 'test' : argv[2]!;
    const script = manifest.scripts && Object.hasOwn(manifest.scripts, scriptName) ? manifest.scripts[scriptName] : undefined;
    if (typeof script !== 'string' || !script.trim()) return unusable('同候选 package.json 中缺实际包脚本：' + scriptName);
    const env = (key: string) => Object.entries(process.env).find(([name]) => name.toUpperCase() === key)?.[1];
    const withinProject = (file: string | undefined) => {
      if (!file || !isAbsolute(file)) return false;
      const rel = relative(projectRoot, file).replaceAll('\\', '/');
      return !!rel && safePath(rel);
    };
    if (executable !== 'npm' || !withinProject(env('NPM_CONFIG_CACHE')) || !withinProject(env('NPM_CONFIG_LOGS_DIR'))
      || argv.slice(2).some(arg => /^--(?:cache|logs-dir|userconfig|globalconfig|prefix|workspace|workspaces)(?:=|$)/.test(arg))) {
      return unusable('当前包执行器缓存或日志的实际写入范围无法纳入补测观测，不能签发补测回执。');
    }
    if ([script, manifest.scripts?.['pre' + scriptName], manifest.scripts?.['post' + scriptName], ...argv.slice(2)].some(part =>
      typeof part === 'string' && /(?:^|[\s;&|])(?:--write|--fix|--test-update-snapshots|--test-reporter-destination|mkdir|touch|del|rm|mv|cp|git|install)(?:[=\s;&|]|$)/i.test(part))) {
      return unusable('当前包脚本或参数包含补测期间禁用的写入操作。');
    }
    return ok(true);
  } catch (error) { return unusable('当前自测命令的实际项目输入无法读取：' + message(error)); }
}

const MaxDefinitionBytes = 128 * 1024;
const MaxEvidenceBytes = 2 * 1024 * 1024;
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

export interface DurableDefinitionEntry {
  file: string;
  ok: boolean;
  definition?: DurableDefinitionSnapshot;
  source: 'project' | 'preset';
  code?: string;
  message?: string;
  path?: string;
}

type Evidence = { ref: DurableEvidenceRef; bytes: Buffer };

function acceptsExactMissingEvidence(bytes: Buffer | undefined, rows: readonly DurableAcceptedMissingEvidenceRow[]): boolean {
  if (!bytes) return false;
  const prefix = '- 客户接受未验证 | ';
  const actual = bytes.toString('utf8').split(/\r?\n/u).filter(line => line.startsWith(prefix))
    .map(line => line.split(' | ').slice(1, 4).join(' | ')).sort();
  return equal(actual, rows.map(row => [row.rowId, row.decisionKey, row.requirementId].join(' | ')).sort());
}
type A11StandardObservation = Pick<DurableA11Disposition, 'standardState' | 'observedStandardSha256'>;
type A11Availability = { unavailable?: string; isolatedRetest?: DurableA11IsolatedRetestPreflight };
type A11IsolatedRetestPreflight = () => Promise<DurableResult<DurableA11IsolatedRetestPreflight>>;
const blockerText = (reason: string | undefined) => reason?.trim().replace(/\s+/g, ' ').slice(0, 512) || undefined;
function implementationTransportMatches(observation: ImplementationSelfTestObservation, strict: boolean): boolean {
  const process = observation.process;
  if (!process) return !strict;
  const transport = process.transport;
  if (!process.started || !transport) return false;
  const [entry, ...args] = observation.argv;
  const program = entry && basename(entry.replaceAll('\\', '/')).toLowerCase().replace(/\.(?:cmd|exe|ps1)$/, '');
  const absolute = (file: string) => isAbsolute(file) || win32.isAbsolute(file);
  if (strict && !absolute(transport.executable)) return false;
  if (transport.kind === 'direct') return transport.executable === entry && equal(transport.argv, args);
  if (!absolute(transport.executable)) return false;
  if (transport.kind === 'bundled-node') return program === 'node' && equal(transport.argv, args);
  const [cli, ...npmArgs] = transport.argv;
  return program === 'npm' && !!cli && absolute(cli) && /[/\\]npm[/\\]bin[/\\]npm-cli\.js$/i.test(cli) && equal(npmArgs, args);
}
type DirectIntentDraft = DurableEvidenceRef & { intentId: string; version: number };
type LoadedDefinitionEntry = DurableDefinitionEntry & { fileDigest?: string };
const ownerSlot = (definitionId: string): string => definitionId === 'path-b' ? 'path-b' : 'read-only:' + definitionId;
const fingerprintStart = (input: DurableStartInput) => digest(stableJson([
  input.definitionId, input.source ?? null, input.expectedDigest ?? null, input.customerPurpose ?? null, input.metadata ?? {},
]));
const startContextStale = () => fail('workflow-start-source-stale', '当前项目已变化或原发起回合尚未结束。');

async function trackedFiles(projectRoot: string, head: string, files: readonly string[]): Promise<boolean> {
  if (!oidValid(head) || files.some(file => !safePath(file))) return false;
  const entries = await Promise.all(files.map(file => gitRead(projectRoot, ['ls-tree', '-z', '--full-tree', head, '--', ':(literal)' + file])));
  return entries.every(entry => /^100(?:644|755) blob [a-f0-9]{40,64}\t/.test(entry) && entry.endsWith('\0'));
}

async function assessmentJournalIsUndispatched(projectRoot: string, taskId: string): Promise<boolean> {
  const tasks = await readTaskState(projectRoot);
  if (tasks.records.has(taskId)) return false;
  const legacyClosure = 'task.closed direct creator/source binding invalid';
  const segments = new Map<string, readonly string[]>();
  for (const error of tasks.errors) {
    if (error.message !== legacyClosure || error.line < 1 || !/^tasks\.jsonl(?:\.[1-9][0-9]*)?$/.test(error.file)) return false;
    let lines = segments.get(error.file);
    if (!lines) {
      const bytes = await readProjectFile(projectRoot, dirname(TASKS_STATE_REL) + '/' + error.file, DEFAULT_TASKS_MAX_BYTES);
      lines = bytes.toString('utf8').split(/\r?\n/);
      segments.set(error.file, lines);
    }
    // Check the original row: only a rejected closure of a different, known task is harmless here.
    const row = JSON.parse(lines[error.line - 1] ?? 'null') as { kind?: unknown; taskId?: unknown } | null;
    if (row?.kind !== 'task.closed' || typeof row.taskId !== 'string' || row.taskId === taskId || !tasks.records.get(row.taskId)?.created) {
      return false;
    }
    const parsed = validateTaskStateEvent(row);
    if (parsed.ok || parsed.message !== legacyClosure) return false;
  }
  return true;
}

function blockedRecoveryCandidate(ledger: DurableLedger, value: StoredInstance) {
  if (value.recovery || value.status !== 'blocked' || value.definition.schema !== 2 || !value.graph?.flowId || !value.commonDir) return;
  const failed = ledger.facts(value.ref.instanceId).findLast(row => row.receipt.state === 'consumed' && row.receipt.reason === undefined
    && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'evidence-collection-handback-failed');
  if (failed?.fact.kind !== 'capability-event' || failed.fact.event.input.kind !== 'evidence-collection-handback-failed') return;
  const failure = failed.fact.event.input;
  const report = failure.failure.report;
  const source = failed.fact.event.source;
  const step = value.definition.steps[failed.fact.stepId];
  if (!report || !step || !('action' in step) || step.action !== 'operations-implementation' || step.onFailure !== value.stepId
    || failed.fact.attempt !== value.attempt || failed.fact.event.flowId !== value.graph.flowId || source.roleId !== 'host'
    || source.originId !== value.ref.instanceId || source.parentTaskId !== value.ref.instanceId) return;
  const collector = value.graph.tasks.find(task => sameTask(task.task, failure.task) && task.attempt === value.attempt && task.stepId === failed.fact.stepId);
  const handback = collector && evidenceHandbackFor(ledger, value, collector);
  const parent = handback && value.graph.tasks.find(task => sameTask(task.task, handback.parentTask) && task.attempt === value.attempt && task.stepId === failed.fact.stepId);
  if (!collector || collector.report || collector.outcome !== 'rejected' || !parent || parent.outcome || parent.report
    || !handback || handback.state !== 'failed' || failure.handbackKey !== handback.key || !sameTask(report.task, handback.task)
    || report.generation !== handback.basis.generation || !report.diagnostics.length || failed.fact.key !== evidenceHandbackFailureKey(handback)) return;
  return { failed: failed.fact, report, collector, handback };
}

function recoveryProjectionFor(ledger: DurableLedger, value: StoredInstance): DurableWorkflowRecovery | undefined {
  const recovery = value.recovery;
  if (!recovery) {
    const eligible = blockedRecoveryCandidate(ledger, value);
    return eligible && { failureFactKey: eligible.failed.key, state: 'eligible' };
  }
  if (!recoveryCheckpointMatches(ledger, value)) return { failureFactKey: recovery.original.failureFactKey,
    executionId: recovery.executionId, state: 'failed', message: '活动执行地址缺少匹配的持久恢复检查点。' };
  const message = value.businessReason ?? value.engineReason;
  return { failureFactKey: recovery.original.failureFactKey, executionId: recovery.executionId,
    state: value.status === 'blocked' || value.engine === 'history-missing' || value.engine === 'incompatible' ? 'failed'
      : value.scheduled && value.engine === 'healthy' ? 'running' : 'starting',
    ...(message ? { message } : {}) };
}

function project(ledger: DurableLedger, value: StoredInstance): DurableProjection {
  const projection = baseProjection(ledger, value);
  const executionContract = executionContractProjection(ledger, value);
  if (!projection.blockedReason && value.status === 'waiting' && ledger.outboxRetrying(value.ref.instanceId)) {
    projection.blockedReason = 'Dapr 尚未确认业务唤醒。应用按退避继续投递，原业务事实仍已保存。';
  }
  const revision = documentRevisionProjection(value);
  const acceptanceEnvironment = recoveryProjection(ledger, value);
  const acceptanceWorkspace = acceptanceWorkspaceProjection(ledger, value);
  const proposalDecision = currentProposalDecision(ledger, value);
  const auditConfiguration = evidenceAuditConfiguration(value);
  const routing = blockedRoutingEnabled(value) || !!auditConfiguration;
  const blockedRouting = blockedRoutingProjection(ledger, value);
  const a11Disposition = routing ? a11DispositionProjection(ledger, value) : undefined;
  const implementationRepair = implementationPreparationRepair(ledger, value);
  const assessmentDisposition = assessmentDispositionProjection(ledger, value);
  const standardRework = standardReworkProjection(ledger, value);
  const assessmentWait = activeAction(value) === 'independent-assessment' && assessmentDisposition?.task.stageAttempt === value.attempt
    ? '质检报告已登记，等候幕僚及实际处置。' : undefined;
  const audit = evidenceAuditProjection(ledger, value);
  const evidenceFormalRecovery = audit && evidenceFormalRecoveryProjection(ledger, value, audit);
  const reverification = evidenceCollectionReverification(ledger, value, audit);
  const blockedWorkflowRecovery = recoveryProjectionFor(ledger, value);
  const evidenceCollectionHandback = audit?.handback ?? value.graph?.tasks.filter(task => task.evidenceWorkOrder
    && (value.status === 'blocked' || value.status === 'waiting' && task.stepId === value.stepId && task.attempt === value.attempt))
    .map(task => evidenceHandbackFor(ledger, value, task)).findLast(item => !!item && (value.status === 'waiting' || item.state === 'failed'));
  const b2Evidence = b2EvidenceDecisionProjection(ledger, value);
  const verificationPlan = routing ? currentVerificationPlan(ledger, value) : undefined;
  const verificationCapabilities = verificationPlan?.capabilities ?? (routing ? value.graph?.tasks.find(task =>
    task.stepId === value.stepId && task.attempt === value.attempt && task.capability === 'independent-standard')?.verificationCapabilities : undefined);
  const revisionWait = revisionParksNode(value)
    ? revision?.status === 'awaiting-approval' ? '等候本人确认治理文件修订'
      : revision?.status === 'withdrawing' ? revision.blockedReason ?? '本人撤回已保存，等候原工作流结算' : '等候治理文件修订' : undefined;
  return { ...projection, schema: value.definition.schema, definitionSource: value.definitionSource ?? 'project', definitionFile: value.definitionFile,
    workflowOwnedDispatch: workflowOwnsDispatch(value),
    ...(executionContract ? { executionContract } : {}),
    ...(projection.action === 'operations-implementation' || (routing || executionContract) && projection.action === 'independent-standard' ? {
      implementationItems: implementationDispatchItems(ledger, value).filter(item => item.roleId !== value.graph?.tasks.find(task => task.stepId === value.stepId
        && task.attempt === value.attempt && task.capability === 'independent-standard')?.roleId),
    } : {}),
    ...(acceptanceEnvironment ? { acceptanceEnvironment } : {}),
    ...(acceptanceWorkspace ? { acceptanceWorkspace } : {}),
    ...(proposalDecision ? { proposalDecision } : {}),
    ...(proposalQuestionGroupsEnabled(value) ? { proposalQuestionGroupsEnabled: true as const } : {}),
    ...(proposalQuestionGroupsEnabled(value) ? { standardReworkEnabled: true as const, standardRework } : {}),
    ...(routing ? { blockedRoutingEnabled: true, verificationPlan, verificationCapabilities } : {}),
    ...(blockedRouting ? { blockedRouting } : {}),
    ...(a11Disposition ? { a11Disposition } : {}),
    ...(implementationRepair ? { implementationRepair } : {}),
    ...(auditConfiguration ? { evidenceAuditEnabled: true as const, evidenceCollectorRoleId: auditConfiguration.collectorRoleId } : {}),
    ...(assessmentDispositionEnabled(value) ? { assessmentDispositionEnabled: true as const,
      assessmentDisposition } : {}),
    ...(audit ? { evidenceAudit: audit } : {}),
    ...(evidenceCollectionHandback ? { evidenceCollectionHandback } : {}),
    ...(evidenceFormalRecovery ? { evidenceFormalRecovery } : {}),
    ...(reverification ? { evidenceCollectionReverification: reverification } : {}),
    ...(blockedWorkflowRecovery ? { blockedWorkflowRecovery } : {}),
    ...(b2Evidence ? { b2EvidenceDecision: b2Evidence } : {}),
    ...(documentRevisionEnabled(value) ? { documentRevisionEnabled: true, documentRevision: revision } : {}),
    ...(revisionWait ? { waitingFor: revisionWait } : {}),
    ...(assessmentWait ? { waitingFor: assessmentWait } : {}),
    ...(standardRework && projection.action === 'independent-standard' && !standardRework.exhausted && !projection.blockedReason
      ? { waitingFor: `原质检正在修订 A12a 标准，已用 ${standardRework.retriesUsed}/2 次返工。` } : {}),
    ...(revision?.blockedReason ? { blockedReason: revision.blockedReason } : {}),
    flowId: value.graph?.flowId, pendingTasks: value.graph?.tasks, writeSets: value.graph?.writeSets,
    acceptanceArchive: value.graph?.acceptanceArchive,
    scopeDecision: ledger.scopeDecision(value.ref.instanceId), delivery: ledger.delivery(value.ref.instanceId) };
}

export class DurableWorkflowService {
  readonly #ledger: DurableLedger;
  readonly #presetRoot?: string;
  readonly #modernPathAPreset: boolean;
  readonly #activation: WorkflowStartActivation;
  readonly #documentRevisions: DocumentRevisionService;
  readonly #finishingIntent = new Map<string, Promise<DurableResult<DurableFactReceipt>>>();
  readonly #provisioningExecutionContracts = new Set<string>();

  constructor(dataDir: string, presetRoot?: string) {
    this.#ledger = new DurableLedger(dataDir);
    this.#presetRoot = presetRoot;
    let modern = false;
    if (presetRoot) try {
      const preset = parseDefinition(readFileSync(join(presetRoot, 'docs', 'workflows', 'path-a.yaml'), 'utf8'));
      modern = preset.ok && preset.value.schema === 2 && preset.value.id === 'path-a' && preset.value.executionContract?.version === 1;
    } catch { /* Custom preset roots may contain no Path A. */ }
    this.#modernPathAPreset = modern;
    this.#documentRevisions = new DocumentRevisionService(this.#ledger, ref => this.#find(ref), value => this.#owns(value),
      async (value, expectedCandidate) => {
        const basis = await this.#verifyImplementationAuthority(value);
        if (!basis.ok) return basis;
        const head = implementationHead(value);
        return head && (!expectedCandidate || head === expectedCandidate) ? this.#verifyImplementationGit(value, head)
          : fail('workflow-implementation-head-missing', '原节点缺与当前作用一致的实施候选。');
      });
    this.#activation = new WorkflowStartActivation(this.#ledger, async (root, id) => {
      const selected = await this.#selectDefinition(root, id, {}, true);
      if (!selected.ok || !this.#modernPathAPreset) return selected;
      const definition = selected.value.definition;
      return definition.id === 'path-b' && !this.#retiredPathA(definition)
        && (definition.schema !== 2 || actionOf(definition.steps[definition.start]!) === 'observe-existing') ? selected
        : fail('workflow-start-purpose-retired', 'Planner 只可为已有仓库提出路径 B。新工作通过主窗口直接启动新版路径 A。');
    },
      (input, selection, current) => this.#start(input, selection, current));
    try {
      this.#recoverBusinessRecords();
    } catch (error) {
      this.#ledger.close();
      throw error;
    }
  }

  get modernPathAPreset(): boolean { return this.#modernPathAPreset; }

  #retiredPathA(definition: DurableDefinitionSnapshot): boolean {
    if (!this.#modernPathAPreset || definition.schema === 2 && definition.executionContract) return false;
    return definition.id === 'path-a' || definition.schema === 2 && Object.values(definition.steps).some(step => 'action' in step
      && ['product-prepare', 'product-prepare-direct', 'author-intent', 'author-intent-direct', 'planning-prepare', 'author-proposal',
        'personnel-prepare', 'activate-roles', 'team-baseline', 'confirm-appointment'].includes(step.action));
  }

  isRetiredLegacyPathA(ref: DurableInstanceRef): boolean {
    const value = this.#find(ref);
    return !!value && this.#retiredPathA(value.definition);
  }

  #project(value: StoredInstance): DurableProjection {
    const view = project(this.#ledger, value);
    return this.#retiredPathA(value.definition) ? { ...view, retiredLegacyPathA: true } : view;
  }

  #recoverBusinessRecords(): void {
    const ledger = this.#ledger;
    ledger.transaction(() => {
      for (const value of ledger.missingBusinessRecords()) {
        if (this.#retiredPathA(value.definition)) continue;
        const id = value.ref.instanceId;
        const recordedAt = new Date().toISOString();
        if (value.scope && !ledger.scopeDecision(id)) {
          const scope = scopeDecisionFor(ledger, value, ledger.fact(id, value.scope.key), recordedAt);
          if (scope) ledger.saveScopeDecision(id, scope);
        }
        if (value.release?.decision?.action === 'approve' && !ledger.delivery(id)) {
          for (const source of ledger.facts(id)) {
            const delivery = deliveryFor(ledger, value, source, recordedAt);
            if (!delivery) continue;
            ledger.saveDelivery(id, source.fact.key, delivery);
            break;
          }
        }
      }
    });
  }
  close(): void { this.#ledger.close(); }

  async requestDocumentRevision(ref: DurableInstanceRef, input: Parameters<DocumentRevisionService['request']>[1], isCurrent: () => boolean) {
    const result = await this.#documentRevisions.request(ref, input, isCurrent, async ({ value, task, original, canRevise }) => {
      if (!blockedRoutingEnabled(value)) return ok(true);
      const scope = blockedRoutingProjection(this.#ledger, value);
      if (scope?.revisionLimitExhausted) return fail('document-revision-limit', '工作流修订次数已达到限制。');
      if (scope?.retiredRevisionId) return fail('document-revision-route-retired', '本次原修订路线已按本人决定撤回。');
      const wake = scope && this.#ledger.effect(ref.instanceId, 'model:a11-scope-revise:' + scope.binding.requestId);
      if ((scope?.decision?.option === 'revise' || scope?.decision?.option === 'compromise' && scope.evidenceCompromise)
        && sameTask(scope.origin.task, task) && equal(scope.document, original)
        && scope.governanceDigest === scopeGovernanceDigest(value) && scope.candidateOid === implementationHead(value)
        && wake?.intent.kind === 'model-send' && sameTask(wake.intent.task, task) && wake.intent.expected?.roleId === 'convener'
        && (wake.state === 'claimed' || wake.state === 'succeeded' && wake.result?.result?.turnId === input.source.originId)) return ok(true);
      const prepared = await this.#prepareBlockedScope(value, task, original, input.reason, undefined, canRevise, isCurrent);
      return prepared.ok ? fail('workflow-blocked-scope-decision-required', '已批准文件要改变，须先在当前应用决定卡选择实际处置。') : prepared;
    });
    if (!result.ok && result.code === 'document-revision-limit' && isCurrent()) {
      const value = this.#find(ref);
      const context = value && revisionLimitContext(this.#ledger, value, evidenceAuditProjection(this.#ledger, value), blockedRoutingProjection(this.#ledger, value));
      if (value && context && context.proof.turnId === input.source.originId && context.proof.task.taskId === input.source.parentTaskId
        && context.proof.task.roleId === input.source.roleId && context.proof.basis.standard.path === input.path) {
        await this.#submitAuditEvent(value, context.refusedKey, { kind: 'document-revision-limit-refused', ...context.proof }, isCurrent);
      }
    }
    return result;
  }
  submitDocumentRevision(...input: Parameters<DocumentRevisionService['submit']>) { return this.#documentRevisions.submit(...input); }
  readDocumentRevisionReview(...input: Parameters<DocumentRevisionService['review']>) { return this.#documentRevisions.review(...input); }
  returnDocumentRevisionForCorrection(...input: Parameters<DocumentRevisionService['returnForCorrection']>) { return this.#documentRevisions.returnForCorrection(...input); }
  verifyDocumentRevisionCorrection(...input: Parameters<DocumentRevisionService['verifyCorrection']>) { return this.#documentRevisions.verifyCorrection(...input); }
  decideDocumentRevision(...input: Parameters<DocumentRevisionService['decide']>) { return this.#documentRevisions.decide(...input); }
  withdrawDocumentRevision(...input: Parameters<DocumentRevisionService['withdraw']>) { return this.#documentRevisions.withdraw(...input); }
  resumeDocumentRevision(...input: Parameters<DocumentRevisionService['resume']>) { return this.#documentRevisions.resume(...input); }
  failDocumentRevision(...input: Parameters<DocumentRevisionService['fail']>) { return this.#documentRevisions.fail(...input); }

  async listDefinitions(projectRoot: string): Promise<DurableDefinitionEntry[]> {
    return (await this.#listDefinitions(projectRoot)).map(({ fileDigest, ...item }) => item.definition && this.#retiredPathA(item.definition)
      ? { ...item, ok: false, code: 'workflow-legacy-path-a-retired', message: '旧路径 A 定义仅供历史核对。' } : item);
  }

  async #listDefinitions(projectRoot: string): Promise<LoadedDefinitionEntry[]> {
    const project = await this.#definitionsFrom(projectRoot, 'project');
    const preset = this.#presetRoot ? await this.#definitionsFrom(this.#presetRoot, 'preset') : [];
    return [...project, ...preset.filter(item => !item.ok || item.definition?.schema === 2)];
  }

  async #definitionsFrom(projectRoot: string, source: 'project' | 'preset'): Promise<LoadedDefinitionEntry[]> {
    let files: string[];
    try {
      files = await definitionFiles(projectRoot);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : [
        { file: 'docs/workflows', source, ok: false, code: 'definition-directory-invalid', message: message(error) },
      ];
    }
    return Promise.all(files.map(async file => {
      try {
        const bytes = await readProjectFile(projectRoot, file, MaxDefinitionBytes);
        const result = parseDefinition(bytes.toString('utf8'));
        return result.ok ? { file, source, ok: true, definition: result.value, fileDigest: digest(bytes) } : { file, source, ...result };
      } catch (error) {
        return { file, source, ok: false, code: 'definition-unreadable', message: message(error) };
      }
    }));
  }

  async #selectDefinition(projectRoot: string, id: string, selection: DurableDefinitionSelection,
    requireEffectiveSource = false): Promise<DurableResult<StoredStartSelection>> {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) return fail('definition-id-invalid', '工作流定义 ID 无效。');
    const entries = await this.#listDefinitions(projectRoot);
    const unavailable = requireEffectiveSource && entries.find(item => item.source === 'project'
      && item.file === 'docs/workflows' && !item.ok);
    if (unavailable) return fail('definition-directory-invalid', unavailable.message ?? '无法核验当前项目的有效工作流来源。');
    const base = 'docs/workflows/' + id;
    const all = entries.filter(item => item.definition?.id === id || item.file === base + '.yaml' || item.file === base + '.yml');
    const source = selection.source ?? (all.some(item => item.source === 'project') ? 'project' : 'preset');
    const matches = all.filter(item => item.source === source);
    if (matches.length > 1) return fail('definition-id-conflict', '项目中多个 YAML 声明相同定义。');
    const entry = matches[0];
    if (entry?.definition?.id === id && entry.fileDigest) {
      if (selection.expectedDigest !== undefined && entry.definition.digest !== selection.expectedDigest) return fail('definition-digest-changed', '所选定义已修改，请重新校验。');
      return ok({ file: entry.file, source, definition: entry.definition, fileDigest: entry.fileDigest });
    }
    if (entry && !entry.ok) {
      return { ok: false, code: entry.code!, message: entry.message!, path: entry.path };
    }
    return fail('definition-not-found', '项目工作流定义未找到。');
  }

  async validateDefinition(projectRoot: string, id: string, selection: DurableDefinitionSelection = {}): Promise<DurableResult<DurableDefinitionSnapshot>> {
    const selected = await this.#selectDefinition(projectRoot, id, selection);
    return selected.ok ? ok(selected.value.definition) : selected;
  }

  async #installDefinition(projectRoot: string, bytes: Buffer): Promise<DurableResult<DurableDefinitionEntry & { definition: DurableDefinitionSnapshot }>> {
    const parsed = parseDefinition(bytes.toString('utf8'));
    if (!parsed.ok) return parsed;
    const matches = (await this.#definitionsFrom(projectRoot, 'project')).some(item => item.definition?.id === parsed.value.id);
    if (matches) return fail('definition-id-conflict', '项目内已有同名定义。');
    try {
      const file = await saveDefinitionFile(projectRoot, parsed.value.id, bytes);
      return ok({ file, source: 'project', ok: true, definition: parsed.value });
    } catch (error) {
      return fail((error as NodeJS.ErrnoException).code === 'EEXIST' ? 'definition-id-conflict' : 'definition-import-failed', message(error));
    }
  }

  async copyPreset(projectRoot: string, definitionId: string) {
    if (!this.#presetRoot) return fail('definition-not-found', '随包预设目录不可用。');
    const selected = await this.#selectDefinition(projectRoot, definitionId, { source: 'preset' });
    if (!selected.ok) return selected;
    try {
      return await this.#installDefinition(projectRoot, await readProjectFile(this.#presetRoot, selected.value.file, MaxDefinitionBytes));
    } catch (error) { return fail('definition-import-failed', message(error)); }
  }

  async importDefinition(projectRoot: string, selectedFilePath: string) {
    try {
      return await this.#installDefinition(projectRoot, await readImportedDefinition(selectedFilePath, MaxDefinitionBytes));
    } catch (error) { return fail('definition-import-failed', message(error)); }
  }

  proposeWorkflowStart(input: DurableStartProposalInput, current?: () => boolean): Promise<DurableResult<DurableStartProposal>> {
    return this.#activation.propose(input, current);
  }

  listWorkflowStartProposals(projectRoot: string): Promise<DurableStartProposal[]> {
    return this.#activation.list(projectRoot);
  }

  refreshWorkflowStartProposal(projectRoot: string, activationId: string, current?: () => boolean): Promise<DurableResult<DurableStartProposal>> {
    return this.#activation.refresh(projectRoot, activationId, current);
  }

  decideWorkflowStart(input: DurableStartProposalDecisionInput, current?: () => boolean): Promise<DurableResult<DurableStartProposal>> {
    return this.#activation.decide(input, current);
  }

  startApprovedWorkflow(projectRoot: string, activationId: string, current?: () => boolean): Promise<DurableResult<DurableStartProposal>> {
    return this.#activation.startApproved(projectRoot, activationId, current);
  }

  start(input: DurableStartInput): Promise<DurableResult<DurableProjection>> {
    return this.#start(input);
  }

  async startExecutionContractWorkflow(input: DurableStartExecutionContractInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableProjection>> {
    if (!isCurrent() || !validKey(input.requestId) || !validExecutionContractRequirement(input.requirement)
      || !['project', 'preset'].includes(input.source) || !hashValid(input.expectedDigest)) {
      return fail('execution-contract-start-invalid', '启动须绑定本窗口的客户原始需求和当前选定定义。');
    }
    const selected = await this.#selectDefinition(input.projectRoot, input.definitionId, input, true);
    if (!selected.ok) return selected;
    if (selected.value.definition.schema !== 2 || selected.value.definition.executionContract?.version !== 1)
      return fail('execution-contract-profile-required', '选定定义未声明新版执行契约。');
    return this.#start({ projectRoot: input.projectRoot, definitionId: input.definitionId, source: input.source, expectedDigest: input.expectedDigest,
      requestId: 'execution-contract:' + digest(input.requirement.inputId), customerPurpose: 'new-work',
      metadata: { executionContractRequirement: stableJson(input.requirement), runtime: input.requirement.runtime,
        workflowOwnedDispatch: 'true', workflowReviewPreflight: 'true' } }, selected.value, isCurrent, true);
  }

  async #start(input: DurableStartInput, approved?: StoredStartSelection, current?: () => boolean, executionContract = false): Promise<DurableResult<DurableProjection>> {
    if (!validKey(input.requestId)) return fail('start-request-invalid', '启动请求缺有效且稳定的操作键。');
    if (!executionContract && Object.hasOwn(input.metadata ?? {}, 'executionContractRequirement'))
      return fail('execution-contract-start-invalid', '客户需求只可从当前主窗口的新版启动入口绑定。');
    const workspace = await workspaceIdentity(input.projectRoot).catch(() => undefined);
    if (!workspace) return fail('workflow-workspace-invalid', '请选择可核验的工作区根目录。');
    if (current && !current()) return startContextStale();
    const repo = workspace.repository;
    const ledger = this.#ledger;
    const fingerprint = fingerprintStart(input);
    const previous = ledger.request(workspace.projectId, input.requestId) ?? (repo && ledger.request(repo.projectId, input.requestId));
    if (previous && this.#retiredPathA(previous.definition)) return fail('workflow-legacy-path-a-retired', '旧路径 A 执行已退休，历史仍可查阅。');
    if (previous) return (previous.startupFingerprint ? previous.startupFingerprint === fingerprint
      : previous.definition.id === input.definitionId && equal(previous.metadata, input.metadata ?? {})
        && (input.source === undefined || input.source === (previous.definitionSource ?? 'project'))
        && (input.expectedDigest === undefined || input.expectedDigest === previous.definition.digest))
      ? ok(project(ledger, previous)) : fail('start-key-conflict', '相同启动键已绑定其他请求。');
    if (approved && ledger.instancesForRoot(workspace.root).some(item => item.status === 'waiting')) {
      return fail('workflow-workspace-busy', '该项目已有运行中的工作流。');
    }
    if (approved) {
      const legacy = await readWorkflowLedger(workspace.root);
      const closed = new Set(legacy.events.filter(item => item.kind === 'workflow.closed').map(item => item.workflowId));
      if (legacy.badLines || legacy.errors.length || legacy.events.some(item => item.kind === 'workflow.started' && !closed.has(item.workflowId))) {
        return fail('workflow-workspace-busy', '该项目已有活动或待核对的既有工作流。');
      }
    }

    const heldWorkspace = workspaceOwner(workspace.root);
    if (heldWorkspace?.engine === 'dapr' && heldWorkspace.state === 'reserved' && heldWorkspace.dataDir === ledger.dataDir
      && heldWorkspace.requestId === input.requestId && heldWorkspace.definition?.schema === 2) {
      if (this.#retiredPathA(heldWorkspace.definition)) return fail('workflow-legacy-path-a-retired', '旧路径 A 定义仅供查阅。');
      if (!!heldWorkspace.definition.executionContract !== executionContract)
        return fail('execution-contract-start-invalid', '新版执行契约须从专用客户入口启动。');
      if (heldWorkspace.fingerprint !== fingerprint) return fail('start-key-conflict', '原申请的来源、摘要或内容已经固定。');
      return this.#startGraph(workspace, input, heldWorkspace.definition, heldWorkspace.source ?? 'project', heldWorkspace.definitionFile, heldWorkspace, current);
    }
    const selected = approved ? ok(approved) : await this.#selectDefinition(workspace.root, input.definitionId, input);
    if (!selected.ok) return selected;
    const { definition, source: definitionSource } = selected.value;
    if (this.#retiredPathA(definition)) return fail('workflow-legacy-path-a-retired', '旧路径 A 定义仅供历史核对。');
    if ((definition.schema === 2 && !!definition.executionContract) !== executionContract)
      return fail('execution-contract-start-invalid', '新版执行契约须从专用客户入口启动。');
    const definitionFile = definitionSource === 'project' ? selected.value.file : undefined;
    if (definition.schema === 2) return this.#startGraph(workspace, input, definition, definitionSource, definitionFile, undefined, current);
    if (!repo) return fail('b-repository-required', '工作流须从已有 Git 根目录启动。');
    if (definition.id === 'path-b' && this.#workspaceReservation(workspace)?.engine === 'dapr') {
      return fail('workflow-workspace-busy', '此工作区已由另一持久工作流申请或占用。');
    }
    const slot = ownerSlot(definition.id);
    const instanceId = 'dw-' + digest(stableJson([repo.projectId, input.requestId])).slice(0, 36);
    const requestedOwner = { engine: 'dapr' as const, instanceId, dataDir: ledger.dataDir };
    const held = repositoryOwner(repo, slot);
    const finalized = held?.engine === 'dapr' && held.dataDir === ledger.dataDir ? ledger.instance(held.instanceId) : undefined;
    if (held && finalized && finalized.status !== 'waiting') releaseOwner(repo, held, slot);
    else if (held && (held.engine !== 'dapr' || held.dataDir !== requestedOwner.dataDir || held.instanceId !== instanceId)) {
      return fail('workflow-workspace-busy', '规范化 Git 仓库已有其他工作流所有者。');
    }
    if (slot === 'path-b') {
      try {
        const protection = await readGitProtectionFacts(repo.root);
        if (!checkGitProtectionFactsCurrent(protection)) {
          const details = protection.reasons.join(' / ') || '核对期间 Git 仓库事实发生变化';
          return fail('workflow-git-protection-unavailable', '当前仓库无法提供路径 B 所需的写入保护。请选择受现有 Git 门支持的仓库布局与本地配置（' + details + '）。');
        }
      } catch (error) {
        return fail('workflow-git-protection-unavailable', '无法核对此仓库的写入保护（' + message(error) + '）。');
      }
    }
    if (current && !current()) return startContextStale();
    const reserved = reserveOwnerState(repo, requestedOwner, slot);
    if (reserved === 'conflict') {
      return fail('workflow-workspace-busy', '规范化 Git 仓库已有其他工作流所有者。');
    }
    let retained = reserved === 'already-owned';
    try {
      if (slot === 'path-b') {
        const state = await readWorkflowLedger(repo.root);
        const closed = new Set(state.events.filter(event => event.kind === 'workflow.closed').map(event => event.workflowId));
        if (state.badLines > 0 || state.errors.length > 0
          || state.events.some(event => event.kind === 'workflow.started' && !closed.has(event.workflowId))) {
          return fail('workflow-workspace-busy', '项目存在活动的既有工作流。');
        }
      }
      return ledger.transaction(() => {
        if (current && !current()) return startContextStale();
        const concurrent = ledger.request(repo.projectId, input.requestId);
        if (concurrent) return concurrent.startupFingerprint === fingerprint
          ? ok(project(ledger, concurrent)) : fail('start-key-conflict', '相同启动键已绑定其他请求。');
        if (approved && ledger.instancesForRoot(workspace.root).some(item => item.status === 'waiting')) {
          return fail('workflow-workspace-busy', '该项目已有运行中的工作流。');
        }
        const pinned = ledger.definition(repo.projectId, definition.id, definition.version);
        if (pinned && pinned.digest !== definition.digest || !pinRepositoryDefinition(repo, definition)) {
          return fail('definition-version-conflict', '此项目的同版本定义已固定到不同摘要。');
        }
        ledger.pin(repo.projectId, definition);
        const ref: DurableInstanceRef = {
          projectId: repo.projectId, instanceId, definitionId: definition.id, definitionVersion: definition.version,
          definitionDigest: definition.digest, executor: DURABLE_EXECUTOR, activityContract: DURABLE_ACTIVITY_CONTRACT,
        };
        const step = definition.steps[definition.start]!;
        const value: StoredInstance = {
          ref, definition, definitionSource, definitionFile, startupFingerprint: fingerprint, projectRoot: repo.root, commonDir: repo.commonDir, requestId: input.requestId,
          metadata: { ...input.metadata }, stepId: definition.start, entry: 0, attempt: 1, status: 'waiting',
          engine: 'pending', scheduled: false, scheduling: false, visits: {},
          ...('action' in step ? {
            actionIntent: { key: 'intent:' + instanceId + ':0', action: step.action, stepId: definition.start, attempt: 1 },
          } : {}),
        };
        ledger.save(value);
        retained = true;
        return ok(project(ledger, value));
      });
    } finally {
      if (!retained) releaseOwner(repo, requestedOwner, slot);
    }
  }

  #workspaceReservation(workspace: WorkspaceIdentity): WorkspaceReservation | undefined {
    const direct = workspaceOwner(workspace.root);
    if (direct || !workspace.repository) return direct;
    const primary = dirname(workspace.repository.commonDir);
    return primary !== workspace.root ? workspaceOwner(primary) : undefined;
  }

  async #startGraph(workspace: WorkspaceIdentity, input: DurableStartInput,
    definition: Extract<DurableDefinitionSnapshot, { schema: 2 }>, definitionSource: 'project' | 'preset', definitionFile?: string,
    resume?: WorkspaceReservation, current?: () => boolean): Promise<DurableResult<DurableProjection>> {
    const { root, repository: repo, projectId } = workspace;
    const ledger = this.#ledger;
    const write = graphNeedsWrite(definition);
    const entry = definition.steps[definition.start]!;
    const action = 'action' in entry ? entry.action : undefined;
    const fingerprint = fingerprintStart(input);
    const instanceId = 'dw-' + digest(stableJson([projectId, input.requestId])).slice(0, 36);
    const owner = { engine: 'dapr' as const, instanceId, dataDir: ledger.dataDir };
    if (action === 'observe-existing' && (!repo || input.customerPurpose === 'new-work')) {
      return fail('workflow-existing-change-unavailable', '此定义要求可核验的既有实现及变更；新工作须走完整治理。');
    }
    let observedHead = resume?.initialHead;
    let observedStatus: string | undefined;
    if (repo) {
      try {
        if (write && !checkGitProtectionFactsCurrent(await readGitProtectionFacts(root))) return fail('workflow-git-protection-unavailable', '仓库布局或配置不支持受治理写入。');
        if (action === 'observe-existing') {
          observedHead ??= await gitRead(root, ['rev-parse', '--verify', 'HEAD']);
          observedStatus = resume?.initialStatus ?? await gitRead(root, ['status', '--porcelain=v1', '-uno']);
        }
      } catch (error) { return fail('workflow-git-protection-unavailable', message(error)); }
    }
    let reserved: WorkspaceReservation | undefined;
    let shared: 'acquired' | 'already-owned' | 'conflict' | undefined;
    let active = false;
    try {
      if (current && !current()) return startContextStale();
      if (write) {
        const held = this.#workspaceReservation(workspace);
        if (held && (held.instanceId !== instanceId || held.fingerprint !== fingerprint || held.dataDir !== ledger.dataDir || held.engine !== 'dapr')) {
          return fail('workflow-workspace-busy', '当前工作区已由另一流程独占。');
        }
        reserved = reserveWorkspace(root, { ...owner, projectId, requestId: input.requestId, fingerprint, state: 'reserved',
          source: definitionSource, definitionFile, definition, initialHead: observedHead, initialStatus: observedStatus });
        if (reserved.instanceId !== instanceId || reserved.fingerprint !== fingerprint || reserved.dataDir !== ledger.dataDir || reserved.engine !== 'dapr') {
          reserved = undefined;
          return fail('workflow-workspace-busy', '当前工作区已由另一流程独占。');
        }
        if (repo) {
          shared = reserveOwnerState(repo, owner);
          if (shared === 'conflict') return fail('workflow-workspace-busy', '规范化 Git 仓库已有其他所有者。');
        }
        const legacy = await readWorkflowLedger(root);
        const closed = new Set(legacy.events.filter(item => item.kind === 'workflow.closed').map(item => item.workflowId));
        if (legacy.badLines || legacy.errors.length || legacy.events.some(item => item.kind === 'workflow.started' && !closed.has(item.workflowId))) {
          return fail('workflow-workspace-busy', '项目存在活动或未核验的既有工作流。');
        }
      }
      const result = ledger.transaction(() => {
        if (current && !current()) return startContextStale();
        const previous = ledger.request(projectId, input.requestId);
        if (previous) return previous.startupFingerprint === fingerprint ? ok(project(ledger, previous))
          : fail('start-key-conflict', '相同启动键已绑定其他请求。');
        if (current && ledger.instancesForRoot(root).some(item => item.status === 'waiting')) {
          return fail('workflow-workspace-busy', '该项目已有运行中的工作流。');
        }
        const pinned = ledger.definition(projectId, definition.id, definition.version);
        if (pinned && pinned.digest !== definition.digest || repo && !pinRepositoryDefinition(repo, definition)) {
          return fail('definition-version-conflict', '此项目的同版本定义已固定到不同摘要。');
        }
        ledger.pin(projectId, definition);
        const ref = { projectId, instanceId, definitionId: definition.id, definitionVersion: definition.version,
          definitionDigest: definition.digest, executor: definition.executionContract ? DURABLE_EXECUTION_CONTRACT_EXECUTOR
            : definition.evidenceAudit ? DURABLE_EVIDENCE_AUDIT_EXECUTOR : DURABLE_GRAPH_EXECUTOR,
          activityContract: definition.executionContract ? DURABLE_EXECUTION_CONTRACT_ACTIVITY_CONTRACT
            : definition.evidenceAudit ? DURABLE_EVIDENCE_AUDIT_ACTIVITY_CONTRACT : DURABLE_GRAPH_ACTIVITY_CONTRACT };
        const value: StoredInstance = { ref, definition, definitionSource, definitionFile, startupFingerprint: fingerprint,
          projectRoot: root, commonDir: repo?.commonDir ?? '', requestId: input.requestId,
          metadata: { ...input.metadata, ...(current && input.metadata?.activationId ? { workflowOwnedDispatch: 'true', workflowReviewPreflight: 'true' } : {}) },
          stepId: definition.start, entry: 0, attempt: 1, status: 'waiting', engine: 'pending', scheduling: false, scheduled: false,
          visits: {}, graph: { observedHead, observedStatus, customerPurpose: input.customerPurpose, tasks: [], proofs: {} },
          ...(action ? { actionIntent: { key: 'intent:' + instanceId + ':0', action, stepId: definition.start, attempt: 1 } } : {}) };
        ledger.save(value);
        return ok(project(ledger, value));
      });
      if (result.ok) {
        active = true;
        if (reserved) changeWorkspaceOwner(root, reserved, true);
      }
      return result;
    } catch (error) { return fail('workflow-owner-unavailable', message(error)); }
    finally {
      if (!active && !resume) {
        if (repo && shared === 'acquired') releaseOwner(repo, owner);
        if (reserved?.state === 'reserved') changeWorkspaceOwner(root, reserved, false);
      }
    }
  }

  async owner(projectRoot: string, instanceId?: string): Promise<DurableOwner | undefined> {
    const workspace = await workspaceIdentity(projectRoot).catch(() => undefined);
    if (!workspace) return undefined;
    const repo = workspace.repository;
    const value = instanceId === undefined ? undefined : this.#ledger.instance(instanceId);
    if (value && (value.ref.projectId === repo?.projectId || value.ref.projectId === workspace.projectId)) {
      return { engine: 'dapr', instanceId: value.ref.instanceId, projectId: value.ref.projectId, ownedByThisDataDir: true };
    }
    const directory = this.#workspaceReservation(workspace);
    if (directory && (instanceId === undefined || instanceId === directory.instanceId)) return {
      engine: directory.engine, instanceId: directory.instanceId, projectId: directory.projectId, ownedByThisDataDir: directory.dataDir === this.#ledger.dataDir,
    };
    if (!repo) {
      const local = this.#ledger.active(workspace.projectId)[0];
      return local ? { engine: 'dapr', instanceId: local.ref.instanceId, projectId: workspace.projectId, ownedByThisDataDir: true } : undefined;
    }
    const row = repositoryOwner(repo) ?? this.#ledger.active(repo.projectId)
      .map(item => repositoryOwner(repo, ownerSlot(item.definition.id))).find(item => item !== undefined);
    if (!row) {
      const local = this.#ledger.active(workspace.projectId).find(item => item.graph && this.#owns(item)
        && (instanceId === undefined || instanceId === item.ref.instanceId));
      return local ? { engine: 'dapr', instanceId: local.ref.instanceId, projectId: workspace.projectId, ownedByThisDataDir: true } : undefined;
    }
    if (instanceId !== undefined && instanceId !== row.instanceId) return undefined;
    return { engine: row.engine, instanceId: row.instanceId, projectId: repo.projectId, ownedByThisDataDir: row.dataDir === this.#ledger.dataDir };
  }

  async listProjections(projectRoot: string): Promise<DurableProjection[]> {
    const workspace = await workspaceIdentity(projectRoot).catch(() => undefined);
    if (!workspace) return [];
    const local = this.#ledger.instances(workspace.projectId);
    const legacy = workspace.repository ? this.#ledger.instances(workspace.repository.projectId) : [];
    return [...local, ...legacy].map(value => this.#project(value));
  }

  async projection(projectRoot: string, instanceId?: string): Promise<DurableProjection | undefined> {
    const all = await this.listProjections(projectRoot);
    return instanceId === undefined ? all.find(value => !value.retiredLegacyPathA && value.status === 'waiting' && value.schema === 2 && value.action !== 'readonly-report')
      ?? all.find(value => !value.retiredLegacyPathA && value.status === 'waiting' && value.schema === 1 && value.ref.definitionId === 'path-b')
      ?? all.find(value => !value.retiredLegacyPathA && value.status === 'waiting') ?? all[0] : all.find(value => value.ref.instanceId === instanceId);
  }

  lookup(ref: DurableInstanceRef): DurableProjection | undefined {
    const value = this.#find(ref);
    return value && this.#project(value);
  }

  activeProjections(): DurableProjection[] {
    return this.#ledger.active().filter(value => !this.#retiredPathA(value.definition)).map(value => this.#project(value));
  }

  recoveryEngineSource(ref: DurableInstanceRef, failureFactKey: string): DurableResult<{
    executionId: string; definition: DurableDefinitionSnapshot; prepared?: DurableWorkflowRecovery;
  }> {
    const value = this.#find(ref);
    const recovery = value && recoveryProjectionFor(this.#ledger, value);
    if (!value || this.#retiredPathA(value.definition) || recovery?.failureFactKey !== failureFactKey || !recoveryCheckpointMatches(this.#ledger, value))
      return fail('workflow-recovery-source-invalid', '当前实例没有与请求匹配的已终止 A11 取证补交格式失败。');
    return ok({ executionId: value.recovery?.original.executionId ?? ref.instanceId, definition: value.definition,
      ...(value.recovery ? { prepared: recovery } : {}) });
  }

  async prepareBlockedWorkflowRecovery(ref: DurableInstanceRef, failureFactKey: string, executionId: string,
    isCurrent: () => boolean): Promise<DurableResult<DurableWorkflowRecovery>> {
    const ledger = this.#ledger;
    const stale = () => fail('workflow-recovery-source-invalid', '原阻塞地址、已终止执行或当前项目选择已经变化。');
    const value = this.#find(ref);
    if (!value || !isCurrent() || ref.instanceId !== executionId) return stale();
    const currentRecovery = recoveryProjectionFor(ledger, value);
    if (value.recovery) return currentRecovery?.failureFactKey === failureFactKey && recoveryCheckpointMatches(ledger, value)
      ? ok(currentRecovery) : stale();
    const source = blockedRecoveryCandidate(ledger, value);
    const activityKey = ledger.blockedActivity(ref.instanceId, value.entry);
    if (!source || source.failed.key !== failureFactKey || !activityKey || ledger.delivery(ref.instanceId)
      || ledger.effects(ref.instanceId).some(effect => liveEffect(effect.state))) return stale();
    const { failed, report, collector, handback } = source;
    const target = { stepId: failed.stepId, attempt: failed.attempt, entry: value.entry + 1 };
    const reopened: StoredInstance = { ...value, ...target, status: 'waiting' };
    try {
      const workspace = await workspaceIdentity(value.projectRoot);
      const repo = workspace.repository;
      if (!repo || workspace.projectId !== ref.projectId || workspace.root !== value.projectRoot
        || repo.commonDir !== value.commonDir || repo.root !== value.projectRoot)
        return fail('workflow-recovery-repository-drift', '当前工作区或 Git 仓库与原恢复实例不一致。');
      const { digest: definitionDigest, ...definition } = value.definition;
      const rejected = evidenceHandbackFormalReport(ledger, value, collector, handback, report.evidence);
      if (definitionDigest !== ref.definitionDigest || definitionDigest !== digest(stableJson(definition))
        || rejected?.reportId !== report.reportId || rejected.source.turnId !== report.turnId || rejected.source.runtime !== report.runtime
        || report.diagnostics.some(item => !Number.isSafeInteger(item.index) || item.index < 1 || item.index > rejected.evidence.length || !item.reason.trim()))
        return fail('workflow-recovery-report-invalid', '原补交的已结算回合、正式报告、拒收行或冻结定义无法复核。');
      const audit = evidenceAuditProjection(ledger, reopened);
      const authority = await this.#verifyImplementationAuthority(value);
      const protection = await readGitProtectionFacts(repo.root);
      const legacy = await readWorkflowLedger(repo.root);
      const closedFlows = new Set(legacy.events.filter(item => item.kind === 'workflow.closed').map(item => item.workflowId));
      if (legacy.badLines || legacy.errors.length || legacy.events.some(item => item.kind === 'workflow.started' && !closedFlows.has(item.workflowId)))
        return fail('workflow-recovery-owner-conflict', '项目存在活动或未核验的既有工作流。');
      const indexPath = await gitRead(repo.root, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
      const indexLocked = await lstat(indexPath + '.lock').then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT');
      if (!authority.ok || !checkGitProtectionFactsCurrent(protection) || indexLocked || !audit || !sameTask(audit.collector, handback.task)
        || !equal(audit.basis, handback.basis) || !await this.#auditMaterialCurrent(value, handback.basis))
        return fail('workflow-recovery-basis-drift', '原批准、签发标准、Git 候选、分支或工作区条件无法核验。');
      const executionKeys = evidenceHandbackExecutionKeys(ledger, value, handback.task, handback.basis, handback.originalTurnId);
      if (!equal(executionKeys, handback.executionKeys)
        || !executionKeys.length && audit.requirements.some(requirement => requirement.source === 'task-command'))
        return fail('workflow-recovery-execution-invalid', '原取证报告绑定的实际执行回执不齐。');
      for (const key of executionKeys) {
        const row = ledger.fact(ref.instanceId, key);
        const event = row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
        const observed = event?.kind === 'evidence-execution-recorded' && readCommandObservation(ledger, value, event.receipt);
        if (!observed || !event || event.kind !== 'evidence-execution-recorded'
          || !equal(event.argv, observed.argv) || event.toolCallId !== observed.toolCallId || event.turnId !== observed.turnId
          || observed.roleId !== handback.task.roleId || relative(value.projectRoot, observed.cwd) !== ''
          || !validKey(observed.reviewedBy) || !implementationTransportMatches(observed, true)
          || !observed.writeAuditPassed || observed.strictAudit?.status !== 'passed' || !hashValid(observed.strictAudit.digest)
          || typeof observed.output?.stdout !== 'string' || typeof observed.output?.stderr !== 'string'
          || observed.outcome.exitCode !== 0 || observed.outcome.signal || observed.outcome.error || observed.outcome.timedOut)
          return fail('workflow-recovery-execution-invalid', '原取证命令回执、审批或严格审计不一致：' + key);
      }
      const original: DurableWorkflowRecoveryCheckpoint['original'] = {
        executionId, stepId: value.stepId, attempt: value.attempt, entry: value.entry, activityKey, failureFactKey,
        rejectionFactKey: handback.key, failedReport: report.evidence, failedReportId: report.reportId, failedTurnId: report.turnId,
        handbackEffectKey: evidenceHandbackModelKey(handback.task.taskId, handback.basis.generation),
      };
      const identity = digest(stableJson([ref, original, target, handback.basis, handback.task, handback.parentTask, executionKeys]));
      const key = 'blocked-workflow-recovery:' + identity;
      const checkpoint: DurableWorkflowRecoveryCheckpoint = { key, ref, executionId: 'dw-recovery-' + identity.slice(0, 40), original, target,
        handback: { key, recoveryKey: key, task: handback.task, parentTask: handback.parentTask, basis: handback.basis,
          originalEffectKey: handback.originalEffectKey, originalReportKey: handback.originalReportKey, originalReport: handback.originalReport,
          originalTurnId: handback.originalTurnId, runtime: handback.runtime, diagnostics: report.diagnostics, executionKeys } };
      const owner = { engine: 'dapr' as const, instanceId: ref.instanceId, dataDir: ledger.dataDir };
      let acquiredWorkspace: WorkspaceReservation | undefined;
      let acquiredRepository = false;
      try {
        return ledger.transaction(() => {
          if (!isCurrent()) return stale();
          const current = this.#find(ref);
          if (current?.recovery) return current.recovery.key === checkpoint.key && recoveryCheckpointMatches(ledger, current)
            ? ok(recoveryProjectionFor(ledger, current)!) : stale();
          const still = current && blockedRecoveryCandidate(ledger, current);
          if (!current || current.entry !== value.entry || still?.failed.key !== failureFactKey || !equal(still.handback, handback)
            || ledger.fact(ref.instanceId, key) || ledger.effects(ref.instanceId).some(effect => liveEffect(effect.state))) return stale();
          if (ledger.instancesForRoot(current.projectRoot).some(other => other.ref.instanceId !== ref.instanceId && other.status === 'waiting'))
            return fail('workflow-recovery-owner-conflict', '当前项目已有其他活动工作流。');
          const proposed = { ...owner, projectId: ref.projectId, requestId: current.requestId, fingerprint: key, state: 'reserved' as const };
          const directory = workspaceOwner(current.projectRoot) ?? reserveWorkspace(current.projectRoot, proposed);
          if (directory.engine !== owner.engine || directory.instanceId !== owner.instanceId || directory.dataDir !== owner.dataDir
            || directory.projectId !== ref.projectId)
            return fail('workflow-recovery-owner-conflict', '当前工作区已有其他持久所有者。');
          acquiredWorkspace = directory;
          if (reserveOwnerState(repo, owner) === 'conflict')
            return fail('workflow-recovery-owner-conflict', '当前 Git 仓库已有其他持久所有者。');
          acquiredRepository = true;
          changeWorkspaceOwner(current.projectRoot, directory, true);
          if (!this.#owns(current)) return fail('workflow-recovery-owner-conflict', '无法确认恢复已取得原工作区和 Git 仓库所有权。');
          const task = still.collector;
          task.state = 'pending';
          delete task.outcome;
          Object.assign(current, target, { recovery: checkpoint, status: 'waiting', scheduled: false, scheduling: false, engine: 'pending' });
          delete current.businessReason;
          delete current.engineReason;
          current.actionIntent = { key: 'intent:' + ref.instanceId + ':' + target.entry, action: 'operations-implementation',
            ...target, sourceKey: key };
          for (const row of ledger.facts(ref.instanceId, true))
            ledger.saveFact(ref.instanceId, { ...row, receipt: { ...row.receipt, state: 'ignored', reason: 'execution-retired' } });
          const event: DurableCapabilityEvent = { key, ...target, flowId: current.graph!.flowId!,
            source: { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId },
            input: { kind: 'blocked-workflow-recovered', checkpoint } };
          ledger.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', key, stepId: target.stepId, attempt: target.attempt,
            source: 'host', event }, { key, state: 'consumed' }));
          ledger.save(current);
          return ok(recoveryProjectionFor(ledger, current)!);
        });
      } finally {
        if (!this.#find(ref)?.recovery) ledger.transaction(() => {
          if (this.#find(ref)?.recovery) return;
          if (acquiredRepository) releaseOwner(repo, owner);
          if (acquiredWorkspace) {
            const directory = workspaceOwner(value.projectRoot);
            if (directory?.engine === owner.engine && directory.instanceId === owner.instanceId && directory.dataDir === owner.dataDir)
              changeWorkspaceOwner(value.projectRoot, directory, false);
          }
        });
      }
    } catch (error) { return fail('workflow-recovery-verification-failed', '恢复前置核验失败：' + message(error)); }
  }

  #find(ref: DurableInstanceRef): StoredInstance | undefined {
    const value = this.#ledger.instance(ref.instanceId);
    return value && sameInstance(value.ref, ref) ? value : undefined;
  }

  #owns(value: StoredInstance): boolean {
    if (this.#retiredPathA(value.definition)) return false;
    if (value.definition.schema === 2) {
      if (!graphNeedsWrite(value.definition)) return true;
      const directory = workspaceOwner(value.projectRoot);
      if (directory?.engine !== 'dapr' || directory.projectId !== value.ref.projectId
        || directory.instanceId !== value.ref.instanceId || directory.dataDir !== this.#ledger.dataDir) return false;
      if (!value.commonDir) return true;
      const repo = repositoryOwner(value);
      return repo?.engine === 'dapr' && repo.instanceId === value.ref.instanceId && repo.dataDir === this.#ledger.dataDir;
    }
    const registered = repositoryOwner(value, ownerSlot(value.definition.id));
    return registered?.engine === 'dapr' && registered.instanceId === value.ref.instanceId
      && registered.dataDir === this.#ledger.dataDir;
  }

  async bindRepository(ref: DurableInstanceRef, request: { effectKey: string; baselineOid: string; branch: string }): Promise<DurableResult<DurableProjection>> {
    const initial = this.#find(ref);
    if (!initial || initial.definition.schema !== 2 || activeAction(initial) !== 'team-baseline' || !this.#owns(initial)) {
      return fail('workflow-repository-binding-invalid', '当前节点没有仓库绑定权限。');
    }
    const repo = await repositoryIdentity(initial.projectRoot).catch(() => undefined);
    if (!repo || dirname(repo.commonDir) !== repo.root || !oidValid(request.baselineOid)
      || request.branch !== 'ans/task/' + ref.instanceId) return fail('workflow-repository-binding-invalid', 'Git 仓库身份或基线不匹配。');
    const protection = await readGitProtectionFacts(repo.root);
    if (!checkGitProtectionFactsCurrent(protection)) return fail('workflow-git-protection-unavailable', '核对 Git 绑定时仓库保护不可用。');
    const [head, branch] = await Promise.all([gitRead(repo.root, ['rev-parse', '--verify', 'HEAD']), gitRead(repo.root, ['symbolic-ref', '--short', 'HEAD'])]);
    if (head !== request.baselineOid || branch !== request.branch) return fail('workflow-repository-binding-drift', '实际任务分支与基线回执不一致。');
    const ledger = this.#ledger;
    return ledger.transaction(() => {
      const current = this.#find(ref);
      const effect = ledger.effect(ref.instanceId, request.effectKey);
      if (!current || current.stepId !== initial.stepId || !this.#owns(current) || effect?.intent.kind !== 'baseline'
        || effect.state !== 'succeeded' || !equal(current.baseline, { oid: request.baselineOid, branch: request.branch })) {
        return fail('workflow-repository-binding-invalid', '基线回执或当前目录占用已变化。');
      }
      if (current.commonDir && current.commonDir !== repo.commonDir) return fail('workflow-repository-binding-drift', '实例已绑定其他仓库。');
      if (reserveOwnerState(repo, { engine: 'dapr', instanceId: ref.instanceId, dataDir: ledger.dataDir }) === 'conflict') {
        return fail('workflow-workspace-busy', 'Git 仓库已存在其他所有者。');
      }
      current.commonDir = repo.commonDir;
      ledger.save(current);
      return ok(project(ledger, current));
    });
  }

  async readEvidence(projectRoot: string, path: string): Promise<DurableResult<DurableEvidenceRef>> {
    try {
      const bytes = await readProjectFile(projectRoot, path, MaxEvidenceBytes);
      return ok({ path, sha256: digest(bytes) });
    } catch (error) {
      return fail('evidence-unreadable', message(error));
    }
  }

  storeEvidence(ref: DurableInstanceRef, body: unknown): DurableResult<DurableEvidenceRef> {
    const value = this.#find(ref);
    if (!value) return fail('workflow-not-found', '作用域与已有实例不匹配。');
    if (this.#retiredPathA(value.definition)) return fail('workflow-definition-retired', '历史 Path A 实例只可读取。');
    const serial = stableJson(body);
    if (serial === undefined) return fail('evidence-invalid', '持久证据需要可序列化的 JSON。');
    const bytes = Buffer.from(serial);
    if (bytes.length > MaxEvidenceBytes) return fail('evidence-too-large', '报告超出持久证据大小限制。');
    const sha256 = digest(bytes);
    this.#ledger.saveEvidence(ref.instanceId, sha256, bytes);
    return ok({ path: 'ans-evidence/' + sha256, sha256 });
  }

  getEvidence(ref: DurableInstanceRef, evidence: DurableEvidenceRef): unknown {
    if (!this.#find(ref)) return undefined;
    const bytes = this.#ledger.evidence(ref.instanceId, evidence.sha256);
    if (!bytes || digest(bytes) !== evidence.sha256) return undefined;
    return evidence.path === 'ans-evidence/' + evidence.sha256 ? JSON.parse(bytes.toString('utf8')) : bytes.toString('utf8');
  }

  async prepareDirectIntentGate(ref: DurableInstanceRef): Promise<DurableResult<DirectIntentDraft | undefined>> {
    const value = this.#find(ref);
    if (!value || value.status !== 'waiting' || activeAction(value) !== 'confirm-intent' || !this.#owns(value)) {
      return fail('workflow-intent-gate-not-open', '当前实例没有可核验的意图确认节点。');
    }
    const graph = value.graph;
    const flowId = graph?.flowId;
    const task = graph?.tasks.find(item => item.capability === 'author-intent-direct' && item.attempt === value.attempt
      && item.flowId === flowId && item.state === 'accepted' && item.report?.key === graph.proofs['intent-written']);
    if (!flowId || !task) return ok(undefined);
    let checked: DurableResult<DirectIntentDraft>;
    try {
      const readOwnedText = async (file: Parameters<typeof readFile>[0]): Promise<string> => {
        const path = relative(value.projectRoot, String(file)).replaceAll('\\', '/');
        return (await readProjectFile(value.projectRoot, path, MaxEvidenceBytes)).toString('utf8');
      };
      const facts = await readIntentEntryFacts({ projectRoot: value.projectRoot, flowId, readFileFn: readOwnedText as unknown as typeof readFile });
      const path = facts.productIntentPath;
      if (!path) {
        checked = fail('workflow-intent-draft-missing', '未找到当前产品任务的版本化意图稿。');
      } else {
        const version = Number(/-intent-v([1-9][0-9]*)\.md$/.exec(path)?.[1]);
        const bytes = await readProjectFile(value.projectRoot, path, 256 * 1024);
        const text = bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const parts = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(text);
        const document = parts && parseDocument(parts[1]!, { uniqueKeys: true });
        const header = document && !document.errors.length && document.toJS({ maxAliasCount: 0 }) as Record<string, unknown>;
        const intentId = header && header.intentId;
        const sha256 = digest(bytes);
        if (!header || header.schema !== 'project-intent/v1' || header.flowId !== flowId
          || !Number.isSafeInteger(version) || header.version !== version || (header.status !== undefined && header.status !== 'draft')
          || typeof intentId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(intentId) || !parts?.[2]?.trim()) {
          checked = fail('workflow-intent-draft-invalid', '意图稿需匹配当前流程、规范版本、意图标识和非空正文。');
        } else {
          const written = this.#ledger.effects(ref.instanceId).some(effect => effect.intent.kind === 'task-write'
            && effect.state === 'succeeded' && effect.intent.stepId === task.stepId && effect.intent.attempt === task.attempt
            && !!effect.intent.task && equal(effect.intent.task, task.task)
            && equal(effect.intent.expected?.paths, [path]) && effect.intent.expected?.contentSha256 === sha256);
          checked = written ? ok({ path, sha256, intentId, version })
            : fail('workflow-intent-draft-unverified', '最新意图稿字节与当前产品任务的已核验写入不匹配。');
        }
      }
    } catch {
      checked = fail('workflow-intent-draft-unreadable', '当前意图稿无法安全读取。');
    }
    return this.#ledger.transaction(() => {
      const current = this.#find(ref);
      if (!current?.graph || current.status !== 'waiting' || current.stepId !== value.stepId || current.attempt !== value.attempt
        || current.graph.proofs['intent-written'] !== task.report?.key || !this.#owns(current)) {
        return fail('workflow-intent-gate-stale', '核对时原意图确认节点已变化。');
      }
      if (checked.ok) {
        current.graph.proofs.intentId = checked.value.intentId;
        if (current.businessReason?.startsWith('workflow-intent-draft-')) delete current.businessReason;
      } else {
        delete current.graph.proofs.intentId;
        current.businessReason = checked.code + ': ' + checked.message;
      }
      this.#ledger.save(current);
      return checked;
    });
  }

  async #capture(value: StoredInstance, ref: DurableEvidenceRef): Promise<Evidence> {
    if (!hashValid(ref.sha256)) throw new Error('无效证据摘要。');
    const bytes = ref.path === 'ans-evidence/' + ref.sha256
      ? this.#ledger.evidence(value.ref.instanceId, ref.sha256) : await readProjectFile(value.projectRoot, ref.path, MaxEvidenceBytes);
    if (!bytes || digest(bytes) !== ref.sha256) throw new Error('报告字节与固定摘要不匹配。');
    return { ref, bytes };
  }

  async #captureEffective(value: StoredInstance, original: DurableEvidenceRef): Promise<Evidence> {
    const effective = effectiveRevisionEvidence(value, original);
    if (!equal(effective, original)) await this.#capture(value, original);
    return this.#capture(value, effective);
  }

  #verifyIntentDecisionCard(card: DurableGraphCard, intentPath: string | undefined, evidence: readonly Evidence[], approving = false): DurableResult<true> {
    const intent = intentPath ? evidence.find(item => item.ref.path === intentPath) : undefined;
    if (intentPath && !intent) return fail('workflow-intent-draft-drift', '意图确认卡未绑定当前有效的意图稿及摘要。');
    const parsed = parseIntentDecisionRequirements(intent?.bytes.toString('utf8') ?? '');
    if (approving && !parsed.ok) return parsed;
    if (card.decisionFields === undefined && card.payload?.decisionOptions === undefined
      && card.proposalDecisionMode === undefined && card.payload?.decisionQuestions === undefined
      && (parsed.ok ? card.decisionProblem === undefined : card.decisionProblem === parsed.message
        && equal([...(card.options ?? [])].sort(), ['reject', 'revise']))) return ok(true);
    return fail('workflow-intent-decision-card-drift', 'A3 卡须显示当前意图的定案核对结果，无效声明只允许修订或拒绝。');
  }

  #proposalCardMatchesMaterials(value: StoredInstance, card: DurableGraphCard, flowId: string, evidence: readonly Evidence[]): boolean {
    const versioned = (prefix: string) => evidence.find(item => item.ref.path.startsWith(prefix)
      && /^[1-9][0-9]*\.md$/.test(item.ref.path.slice(prefix.length)));
    const proposal = versioned('docs/proposals/' + flowId + '-proposal-v');
    const intent = versioned('docs/product/' + flowId + '-intent-v');
    const questionGroups = proposalQuestionGroupsEnabled(value);
    const parsed = parseProposalDecisionFields(proposal?.bytes.toString('utf8') ?? '', intent?.bytes.toString('utf8') ?? '', { questionGroups });
    if (parsed.ok && !parsed.value.length) return card.decisionFields === undefined && card.decisionProblem === undefined
      && card.proposalDecisionMode === undefined && card.payload?.decisionOptions === undefined && card.payload?.decisionQuestions === undefined;
    if (!proposal || !intent) return false;
    const authored = value.graph?.tasks.findLast(task => task.capability === 'author-proposal' && task.outcome === 'accepted');
    if (!authored?.documents?.some(document => document.path === proposal.ref.path && document.sha256 === proposal.ref.sha256)) return false;
    if (questionGroups && (authored.attempt !== value.attempt || authored.flowId !== flowId)) return false;
    if (!parsed.ok) return card.proposalDecisionMode === undefined && card.payload?.decisionQuestions === undefined
      && equal(card.decisionFields, []) && card.decisionProblem === parsed.message
      && equal(card.payload?.decisionOptions ?? {}, {}) && equal([...(card.options ?? [])].sort(), ['reject', 'revise']);
    if (questionGroups) {
      const questions = proposalDecisionQuestions(parsed.value);
      const options = ['accept', 'revise', 'reject', ...questions.flatMap(question => question.options.map(option => option.id))];
      return card.proposalDecisionMode === 'question-groups' && card.decisionProblem === undefined && equal(card.decisionFields, parsed.value)
        && card.payload?.decisionOptions === undefined && equal(card.payload?.decisionQuestions, questions)
        && equal([...(card.options ?? [])].sort(), options.sort());
    }
    const options = proposalDecisionChoices(parsed.value);
    return card.proposalDecisionMode === undefined && card.payload?.decisionQuestions === undefined
      && card.decisionProblem === undefined && equal(card.decisionFields, parsed.value)
      && equal(card.payload?.decisionOptions, options)
      && equal([...(card.options ?? [])].sort(), [...Object.keys(options), 'reject', 'revise'].sort());
  }

  #reviewMatchesProposal(content: string, proposal: DurableProposalDecision): boolean {
    const frontmatter = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
    const header = frontmatter && parseDocument(frontmatter[1]!, { uniqueKeys: true });
    const fields = header && !header.errors.length ? header.toJS({ maxAliasCount: 0 }) as Record<string, unknown> | undefined : undefined;
    return fields?.proposalDecisionDigest === proposal.selectionDigest && equal(fields.decisionValues, proposal.values);
  }

  #browserEvidenceMatchesStandard(workspace: DurableAcceptanceWorkspaceProjection, flowId: string, standard: Evidence,
    attachments: readonly Evidence[], requiredBrowserIds?: readonly string[]): boolean {
    const { binding, receipt, browserEvidence, closeReceipt } = workspace;
    if (!binding || !receipt || !closeReceipt || !browserEvidence?.captureReceiptIds?.length) return false;
    const criteria = parseCriteriaText(standard.bytes.toString('utf8'), { flowId, fileName: basename(standard.ref.path) });
    const expected = criteria.ok && criteria.doc.status === 'final'
      ? [...new Set(requiredBrowserIds ?? criteria.doc.criteria.filter(item => item.priority === 'P0').map(item => item.id))].sort() : [];
    if (!expected.length || !equal(expected, [...browserEvidence.checks].sort())) return false;
    const turnId = receipt.kind === 'acceptance-workspace-static-run' ? receipt.stage.turnId : receipt.build.turnId;
    const earned = new Set<string>();
    for (const shot of attachments.filter(file => file.ref.path.endsWith('.png'))) {
      const sidecar = attachments.find(file => file.ref.path === shot.ref.path + '.meta.json');
      if (!sidecar) return false;
      const text = sidecar.bytes.toString('utf8');
      const metadata = parseEvidenceMeta(text);
      if (!metadata.ok || 'collection' in metadata.meta || metadata.meta.artifact !== shot.ref.path
        || metadata.meta.bytes !== shot.bytes.length || metadata.meta.sha256 !== shot.ref.sha256) return false;
      const { acceptanceWorkspace } = JSON.parse(text) as { acceptanceWorkspace?: Record<string, unknown> };
      const capturedAt = Date.parse(metadata.meta.generatedAt);
      if (acceptanceWorkspace?.candidateOid !== workspace.basis.candidateOid || acceptanceWorkspace.criteriaSha256 !== standard.ref.sha256
        || acceptanceWorkspace.taskId !== workspace.basis.assessmentTask.taskId || acceptanceWorkspace.turnId !== turnId
        || acceptanceWorkspace.previewUrl !== receipt.preview.url || acceptanceWorkspace.runReceiptId !== workspace.runReceiptId
        || acceptanceWorkspace.proposalDecisionDigest !== binding.proposalDecisionDigest
        || !(capturedAt >= Date.parse(receipt.preview.openedAt) && capturedAt <= Date.parse(closeReceipt.closedAt)
          && capturedAt <= Date.parse(browserEvidence.observedAt) && capturedAt <= Date.parse(receipt.preview.expiresAt))) return false;
      for (const check of metadata.meta.acIds ?? []) if (expected.includes(check)) earned.add(check);
    }
    return equal(expected, [...earned].sort());
  }

  graphCardDigest = graphCardDigest;

  listCapabilityEvents(ref: DurableInstanceRef): readonly { event: DurableCapabilityEvent; receipt: DurableFactReceipt }[] {
    if (!this.#find(ref)) return [];
    return this.#ledger.facts(ref.instanceId).flatMap(({ fact, receipt }) => fact.kind === 'capability-event' ? [{ event: fact.event, receipt }] : []);
  }

  async #workflowExistingPaths(value: StoredInstance): Promise<DurableResult<readonly string[]>> {
    const head = value.graph?.observedHead ?? await gitRead(value.projectRoot, ['rev-parse', '--verify', 'HEAD']);
    if (!value.metadata.summary?.trim() || !oidValid(head)) return fail('workflow-existing-purpose-unverified', '既有变更缺少原始需求或 Git 基线。');
    const request = [value.metadata.summary, value.metadata.selectionReason].filter(Boolean).join('\n');
    const entries = await gitRead(value.projectRoot, ['ls-tree', '-r', '-z', '--full-tree', head]);
    const requestedPaths = entries.split('\0').flatMap(entry => {
      const file = /^100(?:644|755) blob [a-f0-9]{40,64}\t(.+)$/.exec(entry)?.[1];
      if (!file || !safePath(file)) return [];
      const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reference = new RegExp('(?:^|[^a-zA-Z0-9_./-])(?:\\./)?' + escaped + '(?=$|[^a-zA-Z0-9_./-]|\\.(?:$|\\s))');
      return reference.test(request) ? [file] : [];
    });
    return requestedPaths.length > 0 && requestedPaths.length <= 5 ? ok(requestedPaths)
      : fail('workflow-existing-scope-ambiguous', '请补充本次变更涉及的具体 Git 跟踪文件，再提请确认工作流。');
  }

  async prepareWorkflowDispatch(ref: DurableInstanceRef, reviewerPreflight?: DurableReviewPreflightFn,
    verificationPreflight?: DurableVerificationPreflightFn): Promise<DurableResult<DurableProjection>> {
    const value = this.#find(ref);
    if (!value || !value.graph || !workflowOwnsDispatch(value)) return fail('workflow-dispatch-not-open', '实例未由工作流接管固定派发。');
    const finish = () => ok(project(this.#ledger, this.#find(ref)!));
    if (value.status !== 'waiting' || value.engine !== 'healthy' || revisionParksNode(value) || blockedRoutingProjection(this.#ledger, value)) return finish();
    const action = activeAction(value);
    if (!action) return finish();
    const { attempt, stepId, projectRoot } = value;
    const original = value.graph.existingRequest?.input;
    const flowId = value.graph.flowId ?? 'intake-' + digest(ref.instanceId).slice(0, 24);
    const summary = value.metadata.summary ?? '';
    const dispatch = { actor: 'application', flowId, runtime: value.metadata.runtime, text: summary };
    const address = { stepId, attempt, flowId };
    const source = { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId };
    const isCurrent = () => {
      const current = this.#find(ref);
      return !!current && current.status === 'waiting' && current.engine === 'healthy' && current.stepId === stepId
        && current.attempt === attempt && this.#owns(current);
    };
    const bind = async (fact: DurableFact): Promise<DurableResult<DurableProjection>> => {
      if (!isCurrent()) return finish();
      const saved = await this.submit(ref, fact);
      return saved.ok ? finish() : saved;
    };
    try {
      if (action === 'observe-existing') {
        if (original) return finish();
        const paths = await this.#workflowExistingPaths(value);
        if (!paths.ok) return paths;
        const observed = await this.submitCapability(ref, { ...address, key: 'workflow-observe:' + stepId + ':' + attempt, source,
          input: { kind: 'stage-request', workflowPath: 'B', stage: 'B1', requestDigest: digest(summary), dispatch,
            existingPaths: paths.value, reason: '已批准的需求及选流理由引用的实际跟踪文件。' } }, isCurrent);
        return observed.ok ? finish() : observed;
      }
      if (action === 'verify-stop') {
        const key = 'workflow-stop:' + stepId + ':' + attempt;
        const settled = await this.submitCapability(ref, { ...address, key, source, input: { kind: 'stop-verified', reportKey: key } }, isCurrent);
        return settled.ok ? finish() : settled;
      }
      if (action === 'accept-b3-advance-with-b2-scope') {
        if (value.scope || !value.analysisReport || !value.baseline) return finish();
        const scopeFiles = value.analysisReport.modulePaths;
        const owners = await deriveDurablePathBWriteSets({ projectRoot, flowId, scopeFiles });
        if (!owners.ok) return owners;
        const evidenceRequirements = evidenceRequirementsFromB1(this.#ledger, value);
        const knownEvidenceAuthority = b2EvidenceDecisionProjection(this.#ledger, value);
        const scopeId = 'b2-evidence-scope:' + digest(stableJson([ref, address, value.analysisReport.key, value.baseline, owners.writesets]));
        if (knownEvidenceAuthority?.decision === 'approve' && (knownEvidenceAuthority.scopeId !== scopeId
          || !equal(knownEvidenceAuthority.requirements, evidenceRequirements)
          || !equal(knownEvidenceAuthority.writePaths, await deriveDurableEvidenceWriter(projectRoot, flowId, knownEvidenceAuthority.roleId)))) {
          return fail('b2-acceptance-evidence-approval-mismatch', '已批准的取证身份、原变更范围或写域已变化。');
        }
        if (knownEvidenceAuthority && !knownEvidenceAuthority.decision) return finish();
        if (!knownEvidenceAuthority && evidenceRequirements.length && evidenceRequirements.every(requirement =>
          requirement.source === 'candidate-file' && requirement.paths?.every(path => scopeFiles.includes(path)))) {
          const roleId = 'acceptance-evidence-collector';
          const writePaths = await deriveDurableEvidenceWriter(projectRoot, flowId, roleId);
          if (writePaths?.length && !owners.writesets.some(owner => owner.roleId === roleId)) {
            const sha = digest(stableJson([scopeId, roleId, writePaths, evidenceRequirements]));
            const binding = { requestId: scopeId + ':' + sha.slice(0, 12), digest: sha, generation: value.attempt };
            const request = { binding, scopeId, roleId, writePaths, requirements: evidenceRequirements };
            const prepared = await this.#submitAuditEvent(value, 'b2-evidence-scope-prepared:' + binding.requestId,
              { kind: 'b2-evidence-scope-prepared', request }, isCurrent);
            return prepared.ok ? finish() : prepared;
          }
        }
        return await bind({ kind: 'b3-advance', source: 'host', stepId, attempt, key: 'workflow-scope:' + stepId + ':' + attempt,
          sourceTaskId: ref.instanceId, requestDigest: digest(summary), reportKey: value.analysisReport.key,
          b1Attempt: value.analysisReport.attempt, baselineOid: value.baseline.oid, candidateSource: 'modulePaths',
          candidates: scopeFiles, writeSets: owners.writesets, reason: '使用本次可用 B1 报告、既有跟踪文件与实际边界核定范围。', dispatch,
          ...(evidenceRequirements.length ? { evidenceRequirements } : {}),
          ...(knownEvidenceAuthority?.decision === 'approve' ? { evidenceAuthorization: knownEvidenceAuthority } : {}) });
      }
      if (action === 'b1-impact-readonly' || action === 'readonly-report' || action === 'b3-implement-and-accept') {
        if (value.task) return finish();
        const requests = this.#ledger.facts(ref.instanceId).filter(item => item.fact.kind === 'stage-request'
          && item.fact.stepId === stepId && item.fact.attempt === attempt);
        let scopeFiles = original?.kind === 'stage-request' ? original.existingPaths : undefined;
        if (action === 'readonly-report' && !scopeFiles) {
          const paths = await this.#workflowExistingPaths(value);
          if (!paths.ok) return paths;
          scopeFiles = paths.value;
          if (!requests.length) return await bind({ kind: 'stage-request', source: 'host', stepId, attempt,
            key: 'workflow-readonly:' + stepId + ':' + attempt, sourceTaskId: ref.instanceId, requestDigest: digest(summary), dispatch });
        }
        if ((action === 'readonly-report' || action === 'b1-impact-readonly' && attempt === 1)
          && !requests.some(item => item.receipt.state === 'consumed')) return finish();
        const owners = action === 'b3-implement-and-accept' && value.scope ? { ok: true as const, writesets: value.scope.writeSets }
          : scopeFiles?.length ? await deriveDurablePathBWriteSets({ projectRoot, flowId, scopeFiles }) : undefined;
        if (!owners) return fail('workflow-existing-scope-ambiguous', '固定任务缺少已核验的既有文件。');
        if (!owners.ok) return owners;
        if (owners.writesets.length !== 1) return fail('workflow-owner-ambiguous', '此步骤需要唯一模块属主，请核对范围。');
        const { roleId, paths } = owners.writesets[0]!;
        const stage = action === 'b1-impact-readonly' ? 'B1' : action === 'b3-implement-and-accept' ? 'B3' : 'readonly';
        if (stage === 'B1') dispatch.text += '\n若当前已确认需求确有必须交出的验收证据，在正式回交 evidence 逐项补 JSON {"kind":"b2-evidence-requirement","requirementId":"实际编号","reason":"对应正式要求"}。可由当前受控候选文件证明时补 source:"candidate-file" 和 B2 字面候选 paths 数组。此记录不授予额外写域。';
        const task: DurableTaskBinding = { stage, stageAttempt: attempt, executionAttempt: 1, roleId,
          taskId: graphTaskId(ref, roleId, stepId, attempt), parentTaskId: graphTaskId(ref, 'convener', stepId, attempt) };
        return await bind({ kind: 'task-bound', source: 'host', key: 'workflow-bind:' + task.taskId,
          stepId, attempt, task, modulePaths: paths, dispatch });
      }
      const descriptor = capabilities[action];
      const execution = executionContractProjection(this.#ledger, value);
      const selected = value.definition.steps[stepId]!;
      const selector = 'action' in selected ? selected.role ?? (descriptor.independent ? 'verifier' : workflowTaskRoles[action]) : undefined;
      if (action === 'author-execution-contract') {
        const requirement = readExecutionContractRequirement(value.metadata);
        if (!requirement) return fail('execution-contract-requirement-missing', '缺原始客户输入。');
        dispatch.text = requirement.text;
        const feedbackKey = value.graph.proofs['execution-contract-feedback'];
        const feedback = feedbackKey && this.#ledger.fact(ref.instanceId, feedbackKey)?.fact;
        if (feedback && feedback.kind === 'capability-event' && feedback.event.input.kind === 'execution-contract-decided')
          Object.assign(dispatch, { summary: feedback.event.input.feedback });
      }
      const review = activeAssessmentRetry(this.#ledger, value);
      const parent = value.graph.tasks.find(task => task.capability === 'operations-implementation' && task.stepId === stepId
        && task.attempt === attempt && !task.workItemId && task.roleId === 'convener');
      if (review?.kind === 'scope' && review.scopeRevision && parent) {
        const audit = evidenceAuditProjection(this.#ledger, value);
        const previous = this.#ledger.facts(ref.instanceId).some(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
          && row.fact.event.input.kind === 'evidence-audit-blocked' && row.fact.event.input.assessmentDispositionKey === review.key);
        if (!previous && audit?.missing.length && sameAuditBasis(audit.basis, review.basis)
          && equal(await this.#assessmentScopeRevision(value, audit, review.scopeRevision.requirementIds), review.scopeRevision)) {
          const scope = newEvidenceAuditScope(value, parent.task, audit.basis, review.reason, { evidenceCompromise: review.scopeRevision });
          const receipt = await this.#submitAuditEvent(value, 'evidence-audit-blocked:' + scope.evidenceAuditKey, {
            kind: 'evidence-audit-blocked', basis: audit.basis, task: parent.task, scope, missing: audit.missing,
            assessmentDispositionKey: review.key,
          }, isCurrent);
          return receipt.ok ? finish() : receipt;
        }
      }
      if (!selector || !descriptor.stage || ['product-prepare-direct', 'author-intent-direct'].includes(action)
        || value.graph.tasks.some(task => task.stepId === stepId && task.attempt === attempt)) return finish();
      let roleId: string = selector;
      let modulePaths: readonly string[] | undefined;
      let reviewWritePath: string | undefined;
      let verificationCapabilities: DurableVerificationCapabilitySnapshot | undefined;
      const requiresReviewPreflight = descriptor.independent
        && (value.metadata.workflowReviewPreflight === 'true' || selector !== 'independent-reviewer');
      const standardRework = action === 'independent-standard' ? standardReworkProjection(this.#ledger, value) : undefined;
      const reviewFailure = async (problem: { code: string; message: string },
        observedCapabilities?: DurableVerificationCapabilitySnapshot): Promise<DurableResult<never>> => {
        if (requiresReviewPreflight) await this.#submitCapability(ref, { ...address, key: 'review-preflight:' + stepId + ':' + attempt, source,
          input: { kind: 'review-preflight-failed', roleId, reason: (problem.code + ' ' + problem.message).slice(0, 1500),
            ...(observedCapabilities ? { verificationCapabilities: observedCapabilities } : {}) } }, isCurrent, false, !!observedCapabilities);
        return { ok: false, ...problem };
      };
      if (selector === 'independent-reviewer') {
        const roster = await loadLatestRoster({ projectRoot, flowId, evidenceCollectorRoleId: evidenceAuditConfiguration(value)?.collectorRoleId });
        const reviewer = roster.ok ? reviewRoleIdOfRoster(roster.roster) : undefined;
        if (!reviewer || requiresReviewPreflight && (!roster.ok
          || !equal(value.graph.proposalRoster, { path: roster.path, sha256: roster.sha256 }))) {
          return reviewFailure({ code: 'workflow-reviewer-unavailable', message: '本次冻结批准名单中缺可核验的独立验收角色。' });
        }
        roleId = reviewer;
      } else if (selector === 'module-owner') {
        const roster = await loadLatestRoster({ projectRoot, flowId, evidenceCollectorRoleId: evidenceAuditConfiguration(value)?.collectorRoleId });
        if (!roster.ok || !equal(value.graph.proposalRoster, { path: roster.path, sha256: roster.sha256 })) {
          return fail('workflow-roster-drift', '实施目标需要本次获批的实际名单。');
        }
        const reviewer = reviewRoleIdOfRoster(roster.roster);
        const approved = (value.graph.writeSets ?? []).filter(entry => entry.roleId !== reviewer
          && entry.roleId !== evidenceAuditConfiguration(value)?.collectorRoleId);
        if (approved.length !== 1) return fail('workflow-owner-ambiguous', '已任命的团队计划没有唯一的当前实施写集。');
        ({ roleId, paths: modulePaths } = approved[0]!);
      }
      if (descriptor.independent && roleId === evidenceAuditConfiguration(value)?.collectorRoleId) {
        return reviewFailure({ code: 'workflow-reviewer-unavailable', message: '取证属主不能承担同一候选的独立验收。' });
      }
      const taskId = graphTaskId(ref, roleId, stepId, attempt);
      if (action === 'operations-implementation') {
        const items = implementationDispatchItems(this.#ledger, value);
        const roles = await this.#verifyImplementationAuthority(value);
        if (!roles.ok) return roles;
        const currentTip = implementationHead(value);
        if ((!items.length && review?.kind !== 'evidence' && review?.kind !== 'scope')
          || !currentTip || !value.graph.proofs['standard-open'] || !value.graph.proofs.appointed
          || !value.graph.proofs['team-plan']) return fail('workflow-implementation-not-open', '实施缺少获批工作项、任命、基线或已通过的验收标准。');
        const head = await this.#verifyImplementationGit(value, currentTip);
        if (!head.ok) return head;
      }
      if (action === 'operations-environment-recovery') {
        const missing = recoveryMissing(this.#ledger, value)?.missing;
        if (!missing) return fail('environment-recovery-not-open', '恢复任务缺已核验的验收环境缺项。');
        const owners = recoveryOwners(value, missing);
        dispatch.text = '核对当前独立验收缺少的本地 npm 执行入口 ' + missing.condition.executable
          + '，候选 ' + missing.basis.candidateOid + '，标准 ' + missing.basis.criteria.path + '。'
          + (owners.length ? '使用 dispatch_task 在以下已任命的清单属主中安排一名：' + owners.join('、') + '。收到回交后用 close_created_task 收口。'
            : '当前没有获批的清单属主，请提交正式的阻塞回交。')
          + '本任务只补齐本地依赖。保持源文件、标准、锁文件及候选提交。';
      }
      if ((descriptor.stage === 'A12a' || descriptor.stage === 'A12b') && requiresReviewPreflight) {
        if (!reviewerPreflight) return fail('workflow-review-preflight-unavailable', '独立验收派发需要应用核对实际写门。');
        if (roleId !== 'verifier') {
          const roster = await loadLatestRoster({ projectRoot, flowId, evidenceCollectorRoleId: evidenceAuditConfiguration(value)?.collectorRoleId });
          if (!roster.ok || !equal(value.graph.proposalRoster, { path: roster.path, sha256: roster.sha256 })
            || !roster.roster.roles.some(entry => entry.id === roleId)) {
            return reviewFailure({ code: 'workflow-reviewer-unavailable', message: '具名验收角色不在当前冻结的批准名单中。' });
          }
        }
        if (descriptor.stage === 'A12a') {
          if (!value.baseline) return reviewFailure({ code: 'workflow-review-baseline-unavailable', message: '缺本次已核验基线。' });
          if (execution) {
            const authority = await this.#verifyImplementationAuthority(value);
            if (!authority.ok) return reviewFailure(authority);
          }
          if (standardRework && (standardRework.exhausted || standardRework.task.stageAttempt >= attempt
            || standardRework.task.roleId !== roleId || !equal(standardRework.basis, standardReworkBasis(this.#ledger, value)))) {
            return reviewFailure({ code: 'workflow-standard-authority-drift', message: '原 A12a 的质检或批准依据已变化。' });
          }
          const head = standardRework ? await this.#verifyStandardAuthority(value, standardRework.basis, roleId)
            : await this.#verifyImplementationGit(value, value.baseline.oid);
          if (!head.ok) return reviewFailure(head);
        } else {
          const standard = value.graph.tasks.findLast(task => task.capability === 'independent-standard' && task.outcome === 'accepted'
            && task.roleId === roleId && task.baselineOid === value.baseline?.oid);
          const candidateOid = value.graph.proofs.implementationTip ?? value.graph.proofs.acceptedTip;
          if (!standard?.documents?.length || !candidateOid || !value.implementation) {
            return reviewFailure({ code: 'workflow-review-proof-unavailable', message: '本次候选缺独立标准或已核验实施提交。' });
          }
          if (!acceptancePreparationEnabled(value)) {
            try {
              const documents = await Promise.all(standard.documents.map(document => this.#capture(value, document)));
              const approved = currentProposalDecision(this.#ledger, value);
              if (approved && !documents.some(document => document.ref.path.startsWith('docs/quality/' + flowId + '-criteria-v')
                && this.#reviewMatchesProposal(document.bytes.toString('utf8'), approved))) {
                return reviewFailure({ code: 'workflow-review-proposal-decision-mismatch', message: '验收标准须沿用当前批准的 A6 选择与摘要。' });
              }
            } catch {
              return reviewFailure({ code: 'workflow-review-standard-drift', message: '已核验的独立验收标准发生变化。' });
            }
            const head = await this.#verifyImplementationGit(value, candidateOid);
            if (!head.ok) return reviewFailure(head);
          }
        }
        const suffix = descriptor.stage === 'A12a' ? 'criteria' : 'report';
        const prefix = flowId + '-' + suffix;
        const files = await readdir(projectRoot + '/docs/quality').catch(error => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
          throw error;
        });
        const versionFor = (file: string) => Number(new RegExp('^' + prefix + '-v([1-9][0-9]*)\\.md$').exec(file)?.[1] ?? 0);
        const existing = files.map(versionFor);
        const priorVersion = standardRework ? versionFor(basename(standardRework.expectedPath)) : 0;
        const nextVersion = Math.max(priorVersion, ...existing) + 1;
        if (!Number.isSafeInteger(nextVersion)) return reviewFailure({ code: 'workflow-review-version-unavailable', message: '无法分配新的验收文件版本路径。' });
        reviewWritePath = 'docs/quality/' + prefix + '-v' + nextVersion + '.md';
        const permit = execution && this.#executionContractReviewPermit(value, taskId, roleId, descriptor.stage, reviewWritePath);
        if (execution && !permit) return reviewFailure({ code: 'execution-contract-review-unavailable', message: '缺已签约定和同一真实验收候选。' });
        const executionContractAuthority = permit ? { permit, isCurrent: () => {
          const live = this.#find(ref);
          return isCurrent() && !!live && equal(this.#executionContractReviewPermit(live, taskId, roleId, descriptor.stage as 'A12a' | 'A12b', permit.path), permit);
        } } : undefined;
        const checked = await reviewerPreflight({ ...address, projectRoot, roleId, taskId, stage: descriptor.stage, path: reviewWritePath, executionContractAuthority });
        if (!checked.ok) return reviewFailure(checked);
        if (descriptor.stage === 'A12a' && (blockedRoutingEnabled(value) || evidenceAuditConfiguration(value) || execution)) {
          if (!verificationPreflight || !value.baseline) return fail('verification-capabilities-unavailable', '独立标准需要应用实际核对验收能力。');
          const caps = await verificationPreflight({ ...address, ref, projectRoot, roleId, taskId, stage: descriptor.stage, path: reviewWritePath,
            baselineOid: value.baseline.oid, proposalDecisionDigest: currentProposalDecision(this.#ledger, value)?.selectionDigest });
          if (!caps.ok) return reviewFailure(caps);
          if (!verificationCapabilitiesValid(caps.value, !!evidenceAuditConfiguration(value) || !!execution))
            return fail('verification-capabilities-invalid', '应用验收能力快照不完整或无法核对。');
          if (execution?.review?.contract.acceptance.some(requirement => caps.value.status.find(capability =>
            capability.capability === requirement.capability)?.status === 'unavailable')) {
            return reviewFailure({ code: 'execution-contract-evidence-unavailable', message: '已签契约中的实际取证能力已变化。' }, caps.value);
          }
          if (standardRework && !equal(caps.value, standardRework.capabilities)) {
            return reviewFailure({ code: 'workflow-standard-capabilities-drift', message: '原 A12a 的实际能力快照已变化，须沿原前检阻塞处置。' }, caps.value);
          }
          verificationCapabilities = caps.value;
        }
      }
      const task = { stage: descriptor.stage, stageAttempt: attempt, executionAttempt: 1, roleId, taskId,
        parentTaskId: action === 'governed-implementation' ? graphTaskId(ref, 'convener', stepId, attempt) : ref.instanceId };
      const submitted = await this.#submitCapability(ref, { ...address, key: 'workflow-bind:' + taskId,
        source: { ...source, originId: taskId }, input: { kind: 'task-bound', task, dispatch, modulePaths, reviewWritePath,
          ...(verificationCapabilities ? { verificationCapabilities } : {}) } }, isCurrent, false, !!verificationCapabilities);
      return submitted.ok ? finish() : submitted;
    } catch (error) {
      return fail('workflow-dispatch-prepare-failed', message(error));
    }
  }

  async #verifyImplementationGit(value: StoredInstance, tip: string, base?: string,
    paths?: readonly string[], worktree?: DurableExecutionTaskWorktreeBinding): Promise<DurableResult<true>> {
    if (!value.baseline || !oidValid(tip) || base && !oidValid(base)) return fail('workflow-implementation-git-invalid', '缺有效的任务分支或提交起点。');
    const root = worktree?.worktreeRoot ?? value.projectRoot;
    const read = (...args: string[]) => gitRead(root, ['--no-optional-locks', ...args]);
    if (worktree) {
      const repo = await repositoryIdentity(root);
      const index = await read('rev-parse', '--path-format=absolute', '--git-path', 'index').then(path => realpath(path));
      if (repo.root !== root || repo.commonDir !== value.commonDir || worktree.commonDir !== repo.commonDir
        || relative(worktree.indexPath, index) || await read('status', '--porcelain=v1', '--untracked-files=all'))
        return fail('execution-contract-worktree-invalid', '工作项未在同一干净的独立工作树和索引中结算。');
    }
    const [head, branch, staged, dirty] = await Promise.all([
      read('rev-parse', '--verify', 'HEAD'), read('symbolic-ref', '--short', 'HEAD'),
      read('diff', '--cached', '--name-only', '-z'), read('diff', '--name-only', '-z'),
    ]);
    if (head !== tip || branch !== (worktree?.branch ?? value.baseline.branch) || staged || dirty) {
      return fail('workflow-implementation-head-drift', '实际 HEAD、任务分支、暂存区或已追踪文件已变化，请核对原任务。');
    }
    if (base && paths) {
      const files = (await read('diff', '--no-renames', '--name-only', '-z', base, tip)).split('\0').filter(Boolean);
      if (!files.length || files.some(file => !safePath(file) || !paths.some(path => file === path || path.endsWith('/') && file.startsWith(path)))) {
        return fail('workflow-implementation-diff-invalid', '候选变更缺失或超出获批写集。');
      }
    }
    return ok(true);
  }

  #executionContractReviewPermit(value: StoredInstance, taskId: string, roleId: string, stage: 'A12a' | 'A12b',
    path: string): DurableExecutionContractReviewPermit | undefined {
    const review = executionContractProjection(this.#ledger, value);
    const candidateOid = stage === 'A12a' ? value.baseline?.oid : value.graph?.proofs.implementationTip;
    const action = stage === 'A12a' ? 'independent-standard' : 'independent-assessment';
    if (value.status !== 'waiting' || value.engine !== 'healthy' || activeAction(value) !== action || roleId !== 'verifier'
      || review?.state !== 'ready' || !review.review || !value.baseline || !candidateOid
      || taskId !== graphTaskId(value.ref, roleId, value.stepId, value.attempt)
      || !new RegExp('^docs/quality/' + value.graph?.flowId + '-' + (stage === 'A12a' ? 'criteria' : 'report') + '-v[1-9][0-9]*\\.md$').test(path)) return;
    return { ref: value.ref, projectRoot: value.projectRoot, stepId: value.stepId, entry: value.entry, attempt: value.attempt,
      roleId, taskId, stage, path, approvalDigest: review.review.digest, baselineOid: value.baseline.oid, candidateOid };
  }

  async executionContractReviewWritePermit(ref: DurableInstanceRef, task: DurableTaskBinding,
    isCurrent: () => boolean): Promise<DurableResult<DurableExecutionContractReviewPermit>> {
    const failPermit = () => fail('execution-contract-review-unavailable', '缺当前独立验收任务、角色文件或同一签发候选。');
    const value = this.#find(ref);
    const assigned = value?.graph?.tasks.find(row => sameTask(row.task, task) && !row.outcome && row.state === 'pending'
      && row.stepId === value.stepId && row.attempt === value.attempt);
    if (!value || !assigned?.reviewWritePath || (task.stage !== 'A12a' && task.stage !== 'A12b') || !this.#owns(value) || !isCurrent())
      return failPermit();
    const permit = this.#executionContractReviewPermit(value, task.taskId, task.roleId, task.stage, assigned.reviewWritePath);
    if (!permit) return failPermit();
    try {
      const basis = await this.#verifyImplementationAuthority(value);
      if (!basis.ok) return basis;
      const head = await this.#verifyImplementationGit(value, permit.candidateOid);
      if (!head.ok) return head;
      const protection = await readGitProtectionFacts(value.projectRoot);
      const linked = checkGitProtectionFactsCurrent(protection) ? undefined : await this.#executionContractPrimaryWorktrees(value, protection);
      if (!linked && !checkGitProtectionFactsCurrent(protection)) return failPermit();
      const live = this.#find(ref);
      return isCurrent() && live && this.#owns(live) && equal(this.#executionContractReviewPermit(live, task.taskId, task.roleId, task.stage, permit.path), permit)
        ? ok({ ...permit, ...(linked ? { managedWorktreeProtection: linked } : {}) }) : failPermit();
    } catch { return failPermit(); }
  }

  async #executionContractPrimaryWorktrees(value: StoredInstance, protection: Awaited<ReturnType<typeof readGitProtectionFacts>>) {
    const commonDir = value.commonDir;
    if (value.definition.schema !== 2 || !value.definition.executionContract || !commonDir || protection.projectRoot !== value.projectRoot
      || relative(join(value.projectRoot, '.git'), commonDir) || protection.coverage !== 'unknown'
      || !equal(protection.reasons, ['Other worktree roots were found; shared execution coverage is unknown', 'Error: git-indirection-unsupported:worktrees'])) return;
    const baselineKey = value.graph?.proofs['baseline'];
    const baselineRow = baselineKey ? this.#ledger.fact(value.ref.instanceId, baselineKey) : undefined;
    const baseline = baselineRow?.receipt.state === 'consumed' && baselineRow.fact.kind === 'capability-event' ? baselineRow.fact.event.input : undefined;
    if (baseline?.kind !== 'execution-contract-baseline-verified' || !hashValid(baseline.configSha256)) return;
    const repository = await repositoryIdentity(value.projectRoot);
    if (repository.root !== value.projectRoot || repository.commonDir !== commonDir) return;
    const worktrees = join(commonDir, 'worktrees');
    const directories = [commonDir, worktrees];
    const directoryIdentity = await Promise.all(directories.map(async directory => {
      const info = await lstat(directory);
      return info.isDirectory() && !info.isSymbolicLink() && !relative(directory, await realpath(directory))
        ? [info.dev, info.ino, info.birthtimeMs] : undefined;
    }));
    if (directoryIdentity.some(identity => !identity)) return;
    const unexpected = [join(value.projectRoot, '.gitmodules'), ...['commondir', 'config.worktree', 'objects/info/alternates',
      'objects/info/http-alternates', 'info/grafts', 'shallow', 'refs/replace', 'modules'].map(path => join(commonDir, path))];
    for (const path of unexpected) {
      if (await lstat(path).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; })) return;
    }
    const entries = await readdir(worktrees, { withFileTypes: true });
    const known = value.graph?.tasks.flatMap(task => task.contractWorktree ? [task.contractWorktree] : []) ?? [];
    const protectedRoots = [commonDir];
    for (const entry of entries) {
      const here = join(worktrees, entry.name);
      const binding = known.find(item => !relative(dirname(item.indexPath), here));
      if (!entry.isDirectory() || !binding || binding.commonDir !== commonDir || relative(here, await realpath(here))) return;
      const peer = await repositoryIdentity(binding.worktreeRoot);
      if (peer.root !== binding.worktreeRoot || peer.commonDir !== commonDir) return;
      protectedRoots.push(peer.root);
    }
    if (!equal(protectedRoots.sort(), protection.protectedGitRoots)) return;
    const config = join(commonDir, 'config');
    const configInfo = await lstat(config);
    if (!configInfo.isFile() || configInfo.isSymbolicLink() || configInfo.nlink !== 1 || configInfo.size > 32 * 1024) return;
    const configBytes = await readRevisionProjectFile(value.projectRoot, '.git/config', 32 * 1024).catch(() => undefined);
    if (!configBytes || digest(configBytes) !== baseline.configSha256) return;
    return { protectedGitRoots: protectedRoots, basisDigest: digest(stableJson([protection.basisDigest, directoryIdentity, baseline.configSha256])) };
  }

  async #verifyImplementationAuthority(value: StoredInstance): Promise<DurableResult<true>> {
    if (value.definition.schema === 2 && value.definition.executionContract) {
      const execution = executionContractProjection(this.#ledger, value);
      const proof = value.graph?.proofs['baseline'];
      const row = proof && this.#ledger.fact(value.ref.instanceId, proof);
      const baseline = row && row.receipt.state === 'consumed' && row.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
      if (execution?.state !== 'ready' || execution.review?.digest !== (baseline?.kind === 'execution-contract-baseline-verified'
        ? baseline.permit.approvalDigest : undefined) || baseline?.kind !== 'execution-contract-baseline-verified'
        || !equal(value.baseline, { branch: baseline.permit.branch, oid: baseline.oid }))
        return fail('workflow-implementation-basis-unavailable', '本次实施缺同一已签契约和已核验的实际基线。');
      try {
        for (const document of baseline.permit.documents) {
          const bytes = await readRevisionProjectFile(value.projectRoot, document.path, MaxEvidenceBytes);
          if (!bytes || digest(bytes) !== document.sha256) throw new Error(document.path);
        }
      } catch (error) { return fail('workflow-implementation-basis-drift', '已签约定的角色资料已变化：' + message(error)); }
      return ok(true);
    }
    const roles = await this.#verifyActivatedRoleDocuments(value);
    if (!roles.ok) return roles;
    const graph = value.graph!;
    const key = graph.proofs['team-plan'];
    const source = key && this.#ledger.fact(value.ref.instanceId, key);
    const input = source && source.fact.kind === 'capability-event' ? source.fact.event.input : undefined;
    if (input?.kind !== 'baseline-verified' || input.baselineOid !== value.baseline?.oid
      || input.branch !== value.baseline?.branch || !input.documents?.length) {
      return fail('workflow-implementation-basis-unavailable', '本次实施缺已核验的团队计划和基线记录。');
    }
    try {
      await Promise.all(input.documents.map(document => this.#captureEffective(value, document)));
    } catch {
      return fail('workflow-implementation-basis-drift', '本次实施的团队计划、名单或依据文件已变化。');
    }
    return ok(true);
  }

  async #verifyImplementationEvent(value: StoredInstance, event: DurableCapabilityEvent): Promise<DurableResult<true>> {
    const input = event.input;
    const executionContract = value.definition.schema === 2 && !!value.definition.executionContract;
    if (executionContract && input.kind === 'implementation-dispatch' && !input.contractWorktree)
      return fail('execution-contract-worktree-required', '实施派工需要当前获批工作项的实际隔离工作树。');
    if ((blockedRoutingEnabled(value) || evidenceAuditConfiguration(value) || executionContract)
      && (input.kind === 'implementation-dispatch' || input.kind === 'task-closed' && input.outcome === 'accepted')) {
      const plan = currentVerificationPlan(this.#ledger, value);
      if (!plan) return fail('verification-standard-unavailable', '当前实施缺已签发能力标准。');
      try { await this.#capture(value, plan.standard); }
      catch { return fail('verification-standard-drift', '当前签发标准文件已缺失或变化，先按原授权恢复或核准新版本。'); }
    }
    if (input.kind === 'implementation-dispatch') {
      const head = implementationHead(value);
      if (!head) return fail('workflow-implementation-git-invalid', '缺本次已核验的任务分支 HEAD。');
      const roles = await this.#verifyImplementationAuthority(value);
      return roles.ok ? this.#verifyImplementationGit(value, head) : roles;
    }
    if (input.kind === 'task-closed') {
      const child = implementationChildren(value).find(task => equal(task.task, input.task));
      if (!child?.baseOid || !child.modulePaths?.length) return fail('workflow-implementation-child-invalid', '没有对应受派子任务。');
      const effect = this.#ledger.effects(value.ref.instanceId).find(record => record.intent.kind === 'task-commit'
        && record.state === 'succeeded' && equal(record.intent.task, input.task));
      const oid = effect?.result?.result?.oid;
      if (typeof oid !== 'string' && input.tipOid || oid !== undefined && (typeof oid !== 'string' || oid !== input.tipOid
        || effect?.intent.expected?.head !== child.baseOid || effect.intent.expected.branch !== (child.contractWorktree?.branch ?? value.baseline?.branch))) {
        return fail('workflow-implementation-child-unverified', '任务提交未绑定本次已核验起点。');
      }
      const verified = await this.#verifyImplementationGit(value, typeof oid === 'string' ? oid : child.baseOid,
        typeof oid === 'string' ? child.baseOid : undefined, child.modulePaths, child.contractWorktree);
      if (!verified.ok || typeof oid !== 'string') return verified;
      if (await gitRead(value.projectRoot, ['show', '-s', '--format=%P', oid]) !== child.baseOid)
        return fail('workflow-implementation-commit-chain', '子任务提交父链与已核验前序不匹配。');
      const disposition = a11DispositionProjection(this.#ledger, value);
      if (input.outcome === 'accepted' && disposition?.retest && sameTask(disposition.childTask, child.task))
        return this.#verifyImplementationAuthority(value).then(authority => authority.ok ? this.#a11CleanCandidate(value, child, oid) : authority);
      return ok(true);
    }
    if (input.kind === 'task-report' && input.task.roleId === 'convener') {
      const report = this.getEvidence(value.ref, input.evidence) as { report?: { status?: string } } | undefined;
      if (report?.report?.status !== 'completed') return ok(true);
      const aggregate = implementationAggregate(this.#ledger, value);
      if (!aggregate || !value.baseline) return fail('workflow-implementation-summary-incomplete', '仍缺少获批工作项的正式报告与提交。');
      const roles = await this.#verifyImplementationAuthority(value);
      if (!roles.ok) return roles;
      return this.#verifyImplementationGit(value, aggregate.tipOid, value.baseline.oid, implementationItems(value, this.#ledger).flatMap(item => item.paths));
    }
    return ok(true);
  }

  async #verifyRecoveryArtifacts(value: StoredInstance, missing: DurableAcceptanceEnvironmentMissing): Promise<DurableResult<true>> {
    const { basis, manifest, lock, condition } = missing;
    const candidate = value.graph?.proofs.implementationTip ?? value.graph?.proofs.acceptedTip;
    const standard = value.graph?.tasks.findLast(task => task.capability === 'independent-standard' && task.roleId === basis.assessmentTask.roleId
      && task.outcome === 'accepted' && task.baselineOid === value.baseline?.oid);
    if (candidate !== basis.candidateOid || basis.branch !== value.baseline?.branch
      || !standard?.documents?.some(document => equal(document, basis.criteria))) {
      return fail('environment-recovery-basis-drift', '当前候选、任务分支或验收标准已变化。');
    }
    const head = await this.#verifyImplementationGit(value, candidate);
    if (!head.ok) return head;
    const paths = [manifest.path, ...(lock ? [lock.path] : [])];
    if (!await trackedFiles(value.projectRoot, candidate, paths)) {
      return fail('environment-recovery-manifest-drift', '本地依赖依据未绑定当前候选的普通跟踪清单或锁。');
    }
    const [captured, criteria, capturedLock] = await Promise.all([this.#capture(value, manifest), this.#capture(value, basis.criteria),
      ...(lock ? [this.#capture(value, lock)] : [])]);
    if (!lock) {
      const trackedLock = await gitRead(value.projectRoot, ['ls-tree', '-z', candidate, '--', 'package-lock.json']);
      const entries = await readdir(value.projectRoot);
      if (trackedLock || entries.some(file => file.toLowerCase() === 'package-lock.json')) {
        return fail('environment-recovery-lock-drift', '当前候选或工作树存在锁文件，不能按无锁恢复。');
      }
    }
    const packageManifest = JSON.parse(captured.bytes.toString('utf8')) as { scripts?: Record<string, unknown> };
    const verified = missing.origin === 'preflight'
      ? preflightScriptVerified(condition, packageManifest, capturedLock && JSON.parse(capturedLock.bytes.toString('utf8')),
        criteria.bytes.toString('utf8'))
      : typeof packageManifest.scripts?.[condition.script] === 'string';
    if (!verified) {
      return fail('environment-recovery-script-unverified', '缺项未对应候选清单中的实际 npm 检查脚本。');
    }
    return ok(true);
  }

  async #verifyStaticWorkspaceOutput(value: StoredInstance,
    receipt: Extract<DurableAcceptanceWorkspaceRunReceipt, { kind: 'acceptance-workspace-static-run' }>): Promise<DurableResult<true>> {
    const { binding, stage } = receipt;
    const { candidateOid } = binding.basis;
    const entries = (await gitRead(value.projectRoot, ['ls-tree', '-rz', '--full-tree', candidateOid])).split('\0');
    const blobs = new Map<string, string>();
    for (const entry of entries) {
      const match = /^100(?:644|755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t(.+)$/.exec(entry);
      if (match) blobs.set(match[2]!, match[1]!);
    }
    let remaining = 48 * 1024 * 1024;
    for (const file of stage.files) {
      const expectedOid = blobs.get(file.path);
      const path = join(binding.outputRoot, file.path);
      const stat = await lstat(path);
      if (!expectedOid || !stat.isFile() || stat.nlink !== 1 || stat.size > remaining || relative(path, await realpath(path)) !== '') {
        return fail('acceptance-workspace-static-output-drift', '静态预览输出与原候选的受控文件清单不符。');
      }
      const bytes = await readProjectFile(value.projectRoot, relative(value.projectRoot, path).replaceAll('\\', '/'), stat.size);
      const blob = createHash(expectedOid.length === 40 ? 'sha1' : 'sha256').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
      if (digest(bytes) !== file.sha256 || blob !== expectedOid) {
        return fail('acceptance-workspace-static-output-drift', '静态预览文件字节与本次回执或原候选不符。');
      }
      remaining -= bytes.length;
    }
    return ok(true);
  }

  recordAcceptanceEnvironmentMissing(ref: DurableInstanceRef, missing: DurableAcceptanceEnvironmentMissing,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const evidence = missing.origin === 'report' ? { ...missing, origin: undefined } : missing;
    return this.#submitEnvironmentEvent(ref, missing.basis.assessmentTask, 'environment-missing:' + missing.basis.assessmentTask.taskId,
      { kind: 'environment-missing', missing: evidence }, isCurrent);
  }

  dispatchAcceptanceEnvironment(ref: DurableInstanceRef, dispatch: DurableAcceptanceEnvironmentDispatch,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    return this.#submitEnvironmentEvent(ref, dispatch.parentTask, 'environment-child:' + dispatch.parentTask.taskId,
      { kind: 'environment-recovery-dispatch', dispatch }, isCurrent);
  }

  settleAcceptanceEnvironment(ref: DurableInstanceRef, settlement: DurableAcceptanceEnvironmentSettlement,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    return this.#submitEnvironmentEvent(ref, settlement.parentTask, 'environment-result:' + settlement.parentTask.taskId,
      { kind: 'environment-recovery-settled', settlement }, isCurrent);
  }

  async recordImplementationSelfTest(ref: DurableInstanceRef, input: { task: DurableTaskBinding; observation: ImplementationSelfTestObservation },
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const observation = input.observation;
    const invalid = () => fail('implementation-self-test-invalid', '模块自测须由当前获批工单在实际已提交候选上执行，正常退出并通过写入审计。');
    if (!value || !blockedRoutingEnabled(value) && !evidenceAuditConfiguration(value) || value.status !== 'waiting' || value.engine !== 'healthy'
      || activeAction(value) !== 'operations-implementation' || !isCurrent() || observation.roleId !== input.task.roleId
      || !implementationTestCommand(observation.argv)) return invalid();
    const child = implementationChildren(value).find(item => sameTask(item.task, input.task));
    const executionRoot = child?.contractWorktree?.worktreeRoot ?? value.projectRoot;
    if (!child?.workOrder?.requirements.some(requirement => implementationTestMatches(requirement, observation.argv)) || child.report
      || relative(executionRoot, observation.cwd)) return invalid();
    const disposition = a11DispositionProjection(this.#ledger, value);
    const retest = disposition?.retest && sameTask(disposition.childTask, child.task) ? disposition : undefined;
    if (retest && (retest.state !== 'resumed' || !retest.retest?.missingRequirements.some(req => implementationTestMatches(req, observation.argv))
      || this.#ledger.effect(ref.instanceId, a11ResumeModelKey(retest.key))?.result?.result?.turnId !== observation.turnId
      || retest.workOrderDigest !== child.workOrder.digest)) return invalid();
    const committed = this.#ledger.effects(ref.instanceId).findLast(effect => effect.intent.kind === 'task-commit'
      && effect.state === 'succeeded' && sameTask(effect.intent.task, child.task));
    const candidateOid = committed?.result?.result?.oid;
    if (typeof candidateOid !== 'string' || retest && (retest.candidateOid !== candidateOid || retest.commitEffectKey !== committed?.intent.key)) return invalid();
    try {
      const ensure = retest ? await this.#a11CleanCandidate(value, child, candidateOid)
        : await this.#verifyImplementationGit(value, candidateOid, child.baseOid, child.modulePaths, child.contractWorktree);
      if (retest && (!ensure.ok || (await this.#a11StandardObservation(value, retest.standard)).standardState !== 'verified'
        || !observation.writeAuditPassed || !validKey(observation.reviewedBy) || observation.outcome.exitCode !== 0
        || observation.outcome.signal || observation.outcome.timedOut || observation.outcome.error || observation.failure
        || !implementationTransportMatches(observation, true) || observation.strictAudit?.status !== 'passed'
        || !hashValid(observation.strictAudit.digest))) {
        await this.#recordA11RetestFailure(value, retest, observation, ensure.ok, isCurrent);
        return invalid();
      }
      if (!ensure.ok) return ensure;
      if (!implementationTransportMatches(observation, !!retest) || !observation.writeAuditPassed || !validKey(observation.reviewedBy) || observation.outcome.exitCode !== 0
        || observation.outcome.signal || observation.outcome.timedOut || observation.outcome.error) return invalid();
      if (await gitRead(executionRoot, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...child.workOrder.paths])) return invalid();
      if (observation.argv[1] === '--check') {
        const path = observation.argv[2]!.replaceAll('\\', '/').replace(/^\.\//, '');
        const repair = implementationPreparationRepair(this.#ledger, value);
        const original = repair && value.graph?.tasks.find(task => sameTask(task.task, repair.ownerTask)
          && task.workOrder?.digest === repair.workOrderDigest);
        const readable = original?.workOrder && repair?.workItemId === child.workItemId ? original.workOrder.paths : child.workOrder.paths;
        if (!safePath(path) || !readable.some(root => path === root || root.endsWith('/') && path.startsWith(root))
          || !await trackedFiles(value.projectRoot, candidateOid, [path])) return invalid();
      }
      if (observation.process && observation.argv[1] !== '--check') {
        if (child.contractWorktree) await this.#capture(value, child.workOrder.standard);
        const checked = await verifyImplementationRetestInputs(executionRoot, candidateOid, child.workOrder.paths, observation.argv,
          child.contractWorktree ? undefined : child.workOrder.standard);
        if (!checked.ok) return checked;
      }
      if (!isCurrent()) return invalid();
      const { turnId, toolCallId, reviewedBy, argv, outcome, strictAudit } = observation;
      const bytes = Buffer.from(stableJson({ kind: 'implementation-self-test-observation', observation }), 'utf8');
      const sha256 = digest(bytes);
      const executionEvidence = { path: 'ans-evidence/' + sha256, sha256 };
      const receipt = { task: child.task, workOrderDigest: child.workOrder.digest, candidateOid, turnId, toolCallId, argv: [...argv],
        reviewedBy, exitCode: 0 as const, writeAuditPassed: true as const,
        executionDigest: observation.process ? sha256 : digest(stableJson(outcome)),
        ...(observation.process ? { executionEvidence } : {}),
        ...(retest && strictAudit?.status === 'passed' ? { retest: { key: retest.key, standardSha256: retest.standard.sha256, auditDigest: strictAudit.digest } } : {}) };
      return this.#submitCapability(ref, { key: 'implementation-self-test:' + child.taskId + ':' + digest(toolCallId),
        stepId: child.stepId, attempt: child.attempt, flowId: child.flowId,
        source: { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId }, input: { kind: 'implementation-self-test', receipt } },
      () => isCurrent() && (!retest || equal(a11DispositionProjection(this.#ledger, this.#find(ref) ?? value), retest)), false, true,
      observation.process ? { ref: executionEvidence, bytes } : undefined);
    } catch { return invalid(); }
  }

  async #recordA11RetestFailure(value: StoredInstance, prior: DurableA11Disposition, observation: ImplementationSelfTestObservation,
    clean: boolean, isCurrent: () => boolean): Promise<void> {
    if (!prior.retest || !isCurrent() || !validKey(observation.toolCallId)) return;
    const bytes = Buffer.from(stableJson({ kind: 'a11-retest-command-observation', key: prior.key, observation }), 'utf8');
    const sha256 = digest(bytes);
    const output = observation.output && !observation.output.stdoutTruncated && !observation.output.stderrTruncated
      ? observation.output.stdout + '\n' + observation.output.stderr : '';
    const matchedAssertion = /(?:^|\n)\s*not ok\s+\d+\b/.test(output)
      && /(?:^|\n)\s*(?:name:\s*['"]?AssertionError|code:\s*['"]?ERR_ASSERTION)\b/.test(output)
      || /(?:^|\n)\s*✖\s+/.test(output) && /(?:^|\n)\s*AssertionError\s+\[ERR_ASSERTION\]:/.test(output);
    const assertionFailure = clean && matchedAssertion && observation.argv[1] === '--test' && implementationTransportMatches(observation, true)
      && observation.strictAudit?.status === 'passed' && hashValid(observation.strictAudit.digest)
      && validKey(observation.reviewedBy) && observation.outcome.exitCode === 1 && !observation.failure
      && !observation.outcome.timedOut && !observation.outcome.signal && !observation.outcome.error;
    const blocker = blockerText(observation.failure ?? (observation.strictAudit?.status === 'failed' ? observation.strictAudit.reason : undefined)
      ?? (assertionFailure ? '实际测试断言失败，等待同一属主正式回交可复核依据。' : '当期命令缺少可核验的执行、签发或严格写审计事实。'));
    const evidence = { path: 'ans-evidence/' + sha256, sha256 };
    const disposition = { ...prior, generation: prior.generation + 1,
      retest: { ...prior.retest, blocker, failure: { toolCallId: observation.toolCallId, turnId: observation.turnId, evidence, assertionFailure } } };
    this.#ledger.transaction(() => {
      const current = this.#find(value.ref);
      if (!current || !this.#a11Current(value, prior, isCurrent) || !equal(a11DispositionProjection(this.#ledger, current), prior)
        || prior.retest?.failure?.toolCallId === observation.toolCallId) return;
      const key = 'a11-retest-observed:' + prior.key + ':' + disposition.generation;
      const event: DurableCapabilityEvent = { key, stepId: current.stepId, attempt: current.attempt, flowId: current.graph!.flowId!,
        source: { roleId: 'host', originId: value.ref.instanceId, parentTaskId: value.ref.instanceId },
        input: { kind: 'a11-retest-observed', disposition } };
      const admitted = admitCapability(this.#ledger, current, event, true, false, true);
      if (!admitted.ok) return;
      this.#ledger.saveEvidence(value.ref.instanceId, sha256, bytes);
      this.#ledger.saveFact(value.ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key,
        stepId: event.stepId, attempt: event.attempt, event }, admitted.value));
    });
  }

  async failA11Retest(ref: DurableInstanceRef, key: string, reason: string,
    isCurrent: () => boolean): Promise<DurableResult<DurableA11Disposition>> {
    const value = this.#find(ref);
    const disposition = value && a11DispositionProjection(this.#ledger, value);
    const blocker = blockerText(reason);
    if (!value || disposition?.key !== key || !disposition.retest || !blocker || !isCurrent()) return this.#a11Unresolved();
    if (disposition.state === 'parked' && disposition.resumeExhausted) return ok(disposition);
    if (disposition.state !== 'resumed') return this.#a11Unresolved();
    const effect = this.#ledger.effect(ref.instanceId, a11ResumeModelKey(key));
    if (effect?.state === 'claimed' || effect?.state === 'succeeded'
      && value.graph?.tasks.some(task => sameTask(task.task, disposition.childTask) && task.report)) return this.#a11Unresolved();
    return this.#saveA11Disposition(value, { ...disposition, state: 'parked', generation: disposition.generation + 1,
      ...(effect && effect.state !== 'not-started' ? { resumeExhausted: true as const } : {}),
      retest: { ...disposition.retest, blocker: disposition.retest.blocker ?? blocker } }, 'a11-retest-observed', isCurrent);
  }

  async #a11StandardObservation(value: StoredInstance, standard: DurableEvidenceRef): Promise<A11StandardObservation> {
    try {
      const bytes = await readProjectFile(value.projectRoot, standard.path, MaxEvidenceBytes);
      const observedStandardSha256 = digest(bytes);
      return { standardState: observedStandardSha256 === standard.sha256 ? 'verified' : 'drifted', observedStandardSha256 };
    } catch (error) {
      return { standardState: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable', observedStandardSha256: undefined };
    }
  }

  #a11Current(value: StoredInstance, disposition: DurableA11Disposition, isCurrent: () => boolean): boolean {
    const current = this.#find(value.ref);
    return this.#scopeCurrent(value, current, isCurrent) && current!.entry === disposition.entry
      && scopeGovernanceDigest(current!) === disposition.governanceDigest;
  }

  #a11Unresolved() {
    return fail('workflow-a11-disposition-unverified', '缺当前已回交实施工单、真实提交或符合原授权的 Git 状态。');
  }

  async parkA11Disposition(ref: DurableInstanceRef, input: { childTask: DurableTaskBinding; observation: DurableA11GitObservation;
    receiptCheck?: { reportKey: string; event: DurableCapabilityEvent; unavailable?: string } },
    isCurrent: () => boolean): Promise<DurableResult<DurableA11Disposition>> {
    const value = this.#find(ref);
    if (!value || !isCurrent() || !a11ObservationValid(input.observation) || activeAction(value) !== 'operations-implementation'
      || !blockedRoutingEnabled(value) || value.status !== 'waiting') return this.#a11Unresolved();
    const existing = a11DispositionProjection(this.#ledger, value);
    if (existing?.state === 'parked' && sameTask(existing.childTask, input.childTask))
      return this.observeA11Disposition(ref, existing.key, input.observation, isCurrent, input.receiptCheck);
    if (existing?.state === 'resumed' && sameTask(existing.childTask, input.childTask)) {
      if (!existing.retest || !input.receiptCheck) return this.#a11Unresolved();
      const { event, reportKey } = input.receiptCheck;
      if (event.input.kind !== 'task-closed' || event.input.outcome !== 'accepted' || event.input.tipOid !== existing.candidateOid
        || event.input.reportKey !== reportKey || !sameTask(event.input.task, existing.childTask)
        || !admitCapability(this.#ledger, value, event, true, false, false, true).ok) return this.#a11Unresolved();
      const material = await this.#a11StandardObservation(value, existing.standard);
      const actual = input.observation;
      const fresh = cleanRetestObservation(existing, actual);
      const child = implementationChildren(value).find(task => sameTask(task.task, existing.childTask));
      const verified = fresh && child && (await this.#a11CleanCandidate(value, child, existing.candidateOid).catch(() => undefined))?.ok;
      if (verified && material.standardState === 'verified') return this.#a11Unresolved();
      return this.#saveA11Disposition(value, { ...existing, ...material, state: 'parked', resumeExhausted: true,
        generation: existing.generation + 1, observation: actual, retest: { ...existing.retest, pendingReportReview: true,
          blocker: verified ? '已保存当期正式回交，等待原签发标准恢复。' : '已保存当期正式回交，等待同一候选和干净 Git 状态恢复。' } },
      'a11-retest-observed', isCurrent);
    }
    const children = implementationChildren(value).filter(task => !task.outcome);
    const child = children.length === 1 && sameTask(children[0]!.task, input.childTask) ? children[0] : undefined;
    const parent = value.graph?.tasks.find(task => task.taskId === child?.task.parentTaskId && task.capability === 'operations-implementation'
      && task.stepId === value.stepId && task.attempt === value.attempt && !task.workItemId && !task.outcome);
    const plan = currentVerificationPlan(this.#ledger, value);
    const item = implementationDispatchItems(this.#ledger, value).find(item => item.id === child?.workItemId && item.roleId === child.roleId);
    const actions = this.#ledger.effects(ref.instanceId).filter(effect => effect.intent.kind === 'task-commit'
      && sameTask(effect.intent.task, input.childTask) && effect.state !== 'not-started');
    const commit = actions[0];
    const expected = commit?.intent.expected;
    const result = commit?.result?.result;
    const candidateOid = result?.oid;
    const branch = value.baseline?.branch;
    const observation = input.observation;
    if (!child?.report || child.state !== 'reported' || !parent || !plan || !item || !child.workOrder || !child.baseOid || !branch
      || child.baseOid !== implementationHead(value) || !implementationWorkOrderMatches(value, item, child.task, plan, child.workOrder)
      || !equal(child.workOrder.paths, item.paths) || !sameTask(child.workOrder.task, child.task)
      || actions.length !== 1 || commit?.state !== 'succeeded' || expected?.head !== child.baseOid || expected.branch !== branch
      || typeof candidateOid !== 'string' || !oidValid(candidateOid)
      || typeof expected.diffDigest !== 'string' || !hashValid(expected.diffDigest) || result?.diffDigest !== expected.diffDigest
      || typeof expected.marker !== 'string' || !validKey(expected.marker) || !Array.isArray(expected.paths) || !expected.paths.length
      || !expected.paths.every(path => safePath(path) && item.paths.some(root => path === root || root.endsWith('/') && path.startsWith(root)))) return this.#a11Unresolved();
    const gitBlocked = observation.stagedPaths.length || observation.lock || observation.trackedDirty || !observation.indexDigest
      || observation.head !== candidateOid || observation.branch !== branch;
    const receiptCheck = input.receiptCheck;
    if (receiptCheck ? !cleanRetestObservation({ candidateOid, branch }, observation)
      : !gitBlocked) return this.#a11Unresolved();
    let missing: DurableA11Disposition['retest'];
    if (receiptCheck) {
      const { event, reportKey } = receiptCheck;
      if (event.input.kind !== 'task-closed' || event.input.outcome !== 'accepted' || event.input.tipOid !== candidateOid
        || reportKey !== child.report.key || event.input.reportKey !== reportKey || !sameTask(event.input.task, child.task)) return this.#a11Unresolved();
      const checked = admitCapability(this.#ledger, value, event, true, false, false, true);
      if (checked.ok || checked.code !== 'workflow-implementation-self-test-missing' || !checked.missingImplementationTests?.length)
        return this.#a11Unresolved();
      missing = { missingRequirements: checked.missingImplementationTests,
        ...(blockerText(receiptCheck.unavailable) ? { blocker: blockerText(receiptCheck.unavailable) } : {}) };
      const authority = await this.#verifyImplementationAuthority(value);
      if (!authority.ok) return authority;
    }
    try {
      const [head, currentBranch, commitText, files] = await Promise.all([
        gitRead(value.projectRoot, ['--no-optional-locks', 'rev-parse', '--verify', 'HEAD']).catch(() => undefined),
        gitRead(value.projectRoot, ['--no-optional-locks', 'symbolic-ref', '--short', 'HEAD']).catch(() => undefined),
        gitRead(value.projectRoot, ['--no-optional-locks', 'show', '-s', '--format=%P%n%B', candidateOid]),
        gitRead(value.projectRoot, ['--no-optional-locks', 'diff', '--name-only', '-z', child.baseOid, candidateOid]),
      ]);
      const [parents, ...body] = commitText.split(/\r?\n/);
      if (observation.head !== undefined && head !== observation.head
        || observation.branch !== undefined && currentBranch !== observation.branch
        || parents !== child.baseOid || !body.includes(expected.marker)
        || !equal(files.split('\0').filter(Boolean).sort(), [...expected.paths].sort())) return this.#a11Unresolved();
      if (missing) {
        const git = await this.#a11CleanCandidate(value, child, candidateOid);
        if (!git.ok) return git;
      }
      const recovery = missing ? undefined : a11RecoveryProof(this.#ledger, value, child, commit.intent.key, candidateOid);
      const governanceDigest = scopeGovernanceDigest(value);
      const key = digest(stableJson([ref, value.stepId, value.entry, value.attempt, child.task, parent.task,
        governanceDigest, child.workOrder.digest, commit.intent.key, candidateOid, recovery, ...(missing ? ['retest', plan.standard] : [])]));
      const disposition: DurableA11Disposition = { key, state: 'parked', entry: value.entry, generation: 1,
        childTask: child.task, parentTask: parent.task, candidateOid, branch, baseOid: child.baseOid, commitEffectKey: commit.intent.key,
        governanceDigest, workOrderDigest: child.workOrder.digest, standard: plan.standard,
        ...await this.#a11StandardObservation(value, plan.standard), observation: { ...observation, head, branch: currentBranch },
        childReport: child.report,
        ...(parent.report ? { parentReport: parent.report } : {}), ...(recovery ? { recovery } : {}), ...(missing ? { retest: missing } : {}) };
      return await this.#saveA11Disposition(value, disposition, 'a11-disposition-updated', isCurrent);
    } catch { return this.#a11Unresolved(); }
  }

  async observeA11Disposition(ref: DurableInstanceRef, key: string, observation: DurableA11GitObservation,
    isCurrent: () => boolean, availability?: A11Availability): Promise<DurableResult<DurableA11Disposition>> {
    const value = this.#find(ref);
    const disposition = value && a11DispositionProjection(this.#ledger, value);
    if (!value || disposition?.key !== key || disposition.state !== 'parked' || !isCurrent()
      || !a11ObservationValid(observation)) return this.#a11Unresolved();
    const material = await this.#a11StandardObservation(value, disposition.standard);
    const retest = disposition.retest && availability && !disposition.resumeExhausted
      ? { ...disposition.retest, blocker: blockerText(availability.unavailable) } : disposition.retest;
    const next = { ...disposition, ...material, observation };
    if (disposition.resumeExhausted && !disposition.confirmation) {
      next.isolatedRetest = undefined;
      next.isolatedRetestUnavailable = blockerText(availability?.unavailable);
      if (availability?.isolatedRetest && !next.isolatedRetestUnavailable && hashValid(availability.isolatedRetest.isolationDigest)) {
        if (a11IsolatedRetestAvailable(this.#ledger, value, next)) {
          const checked = await this.#verifyA11IsolatedRetestBasis(value, next);
          if (checked.ok) next.isolatedRetest = { isolationDigest: availability.isolatedRetest.isolationDigest };
          else next.isolatedRetestUnavailable = checked.message;
        } else if (this.#ledger.effect(ref.instanceId, a11ResumeModelKey(key))?.state === 'unknown') {
          next.isolatedRetestUnavailable = '原补测送达结果待核对，无法安全再次送达。';
        }
      }
    }
    if (material.standardState === disposition.standardState && material.observedStandardSha256 === disposition.observedStandardSha256
      && equal(disposition.observation, observation) && equal(retest, disposition.retest)
      && equal(next.isolatedRetest, disposition.isolatedRetest) && next.isolatedRetestUnavailable === disposition.isolatedRetestUnavailable) return ok(disposition);
    const parentReport = value.graph?.tasks.find(task => sameTask(task.task, disposition.parentTask))?.report;
    return this.#saveA11Disposition(value, { ...next, generation: disposition.generation + 1,
      ...(!disposition.resumeExhausted ? { confirmation: undefined } : {}),
      ...(parentReport ? { parentReport } : {}), ...(retest ? { retest } : {}) }, 'a11-disposition-updated', isCurrent);
  }

  async requestA11DispositionStop(ref: DurableInstanceRef, key: string,
    isCurrent: () => boolean): Promise<DurableResult<DurableA11Disposition>> {
    const value = this.#find(ref);
    const disposition = value && a11DispositionProjection(this.#ledger, value);
    if (!value || disposition?.key !== key || disposition.state !== 'parked' || !isCurrent()) return this.#a11Unresolved();
    const scope = blockedRoutingProjection(this.#ledger, value);
    if (scope?.decision?.option !== 'wait' && !disposition.confirmation && !(disposition.resumeExhausted && scope && !scope.decision)) {
      return this.#a11Unresolved();
    }
    const material = await this.#a11StandardObservation(value, disposition.standard);
    if (disposition.confirmation && !scope?.decision && material.standardState === disposition.standardState
      && material.observedStandardSha256 === disposition.observedStandardSha256) return ok(disposition);
    return this.#saveA11Disposition(value, { ...disposition, ...material, generation: disposition.generation + 1,
      confirmation: 'stop' }, 'a11-disposition-updated', isCurrent);
  }

  async resumeA11Disposition(ref: DurableInstanceRef, key: string, observation: DurableA11GitObservation,
    isCurrent: () => boolean, availability?: A11Availability): Promise<DurableResult<DurableA11Disposition>> {
    const value = this.#find(ref);
    const disposition = value && a11DispositionProjection(this.#ledger, value);
    if (!value || disposition?.key !== key || !isCurrent() || !a11ObservationValid(observation)) return this.#a11Unresolved();
    if (disposition.state === 'resumed') return ok(disposition);
    const scope = blockedRoutingProjection(this.#ledger, value);
    const effect = this.#ledger.effect(ref.instanceId, a11RecoveryEffectKey(key));
    const proof = effect?.result?.result;
    const matchingNative = effect?.state === 'succeeded' && proof?.indexDigest === observation.indexDigest
      && proof?.worktreeDigest === observation.worktreeDigest;
    const unsettledNative = effect?.state === 'unknown' && effect.intent.expected?.afterIndex === observation.indexDigest
      && effect.intent.expected?.worktreeDigest === observation.worktreeDigest;
    if (disposition.resumeExhausted && !disposition.retest?.pendingReportReview || scope?.decision?.option === 'stop' || disposition.confirmation && !scope?.decision
      || disposition.retest && (!availability || availability.unavailable || !observation.worktreeDigest
        || !observation.untrackedPaths || observation.untrackedPaths.length)
      || observation.branch !== disposition.branch
      || observation.head !== disposition.candidateOid || !observation.indexDigest || observation.lock
      || observation.stagedPaths.length || observation.trackedDirty || effect?.state === 'claimed' || unsettledNative
      || effect && !matchingNative && scope?.decision?.option !== 'wait') return this.#a11Unresolved();
    try {
      const child = implementationChildren(value).find(task => sameTask(task.task, disposition.childTask));
      const plan = currentVerificationPlan(this.#ledger, value);
      const item = implementationDispatchItems(this.#ledger, value).find(item => item.id === child?.workItemId && item.roleId === child.roleId);
      if (!child?.workOrder || !plan || !item || child.workOrder.digest !== disposition.workOrderDigest
        || !implementationWorkOrderMatches(value, item, child.task, plan, child.workOrder) || !equal(plan.standard, disposition.standard)
        || (await this.#a11StandardObservation(value, disposition.standard)).standardState !== 'verified') return this.#a11Unresolved();
      const authority = await this.#verifyImplementationAuthority(value);
      if (!authority.ok) return authority;
      const git = disposition.retest ? await this.#a11CleanCandidate(value, child, disposition.candidateOid)
        : await this.#verifyImplementationGit(value, disposition.candidateOid, disposition.baseOid, child.modulePaths);
      if (!git.ok) return git;
      const parentReport = value.graph?.tasks.find(task => sameTask(task.task, disposition.parentTask))?.report;
      return this.#saveA11Disposition(value, { ...disposition, state: 'resumed', generation: disposition.generation + 1, observation,
        ...(disposition.retest ? { retest: { ...disposition.retest, blocker: undefined, pendingReportReview: undefined,
          ...(disposition.retest.pendingReportReview ? { reportReviewGeneration: disposition.generation + 1 } : {}) } }
          : { recoveryMode: matchingNative ? 'native' : 'manual' }), standardState: 'verified', observedStandardSha256: disposition.standard.sha256,
        confirmation: undefined,
        ...(parentReport ? { parentReport } : {}) }, 'a11-disposition-resumed', isCurrent);
    } catch { return this.#a11Unresolved(); }
  }

  async #a11CleanCandidate(value: StoredInstance, child: { baseOid?: string; modulePaths?: readonly string[] }, candidateOid: string): Promise<DurableResult<true>> {
    const git = await this.#verifyImplementationGit(value, candidateOid, child.baseOid, child.modulePaths);
    if (!git.ok) return git;
    const read = (...args: string[]) => gitRead(value.projectRoot, ['--no-optional-locks', ...args]);
    if (await read('ls-files', '--others', '--exclude-standard', '-z') || await read('show', '-s', '--format=%P', candidateOid) !== child.baseOid)
      return fail('workflow-a11-candidate-drift', '当前候选父链或未追踪项目文件已变化。');
    const index = await read('rev-parse', '--path-format=absolute', '--git-path', 'index');
    const unlocked = await lstat(index + '.lock').then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
    return unlocked ? ok(true) : fail('workflow-a11-candidate-drift', '完整索引当前不可核验。');
  }

  async #verifyA11IsolatedRetestBasis(value: StoredInstance, disposition: DurableA11Disposition): Promise<DurableResult<true>> {
    const stale = (message: string) => fail('workflow-a11-isolated-retest-unavailable', message);
    if (!this.#a11Current(value, disposition, () => true) || value.metadata.runtime !== 'claude'
      || !cleanRetestObservation(disposition, disposition.observation)) return stale('当前项目、候选或干净 Git 状态无法核对。');
    const child = implementationChildren(value).find(task => sameTask(task.task, disposition.childTask));
    const parent = value.graph?.tasks.find(task => sameTask(task.task, disposition.parentTask));
    const plan = currentVerificationPlan(this.#ledger, value);
    const item = implementationDispatchItems(this.#ledger, value).find(item => item.id === child?.workItemId && item.roleId === child.roleId);
    const original = child && this.#ledger.effect(value.ref.instanceId, 'model:' + child.taskId);
    const commit = this.#ledger.effect(value.ref.instanceId, disposition.commitEffectKey);
    if (!child?.workOrder || child.outcome || !parent || parent.outcome || parent.workItemId
      || child.task.parentTaskId !== parent.taskId || parent.capability !== 'operations-implementation'
      || child.baseOid !== disposition.baseOid || child.baseOid !== implementationHead(value)
      || !plan || !item || child.workOrder.digest !== disposition.workOrderDigest || !equal(plan.standard, disposition.standard)
      || !implementationWorkOrderMatches(value, item, child.task, plan, child.workOrder)
      || original?.state !== 'succeeded' || original.intent.kind !== 'model-send' || !sameTask(original.intent.task, child.task)
      || original.intent.expected?.roleId !== child.roleId || original.intent.expected.runtime !== 'claude'
      || commit?.state !== 'succeeded' || commit.intent.kind !== 'task-commit' || !sameTask(commit.intent.task, child.task)
      || commit.intent.expected?.head !== disposition.baseOid || commit.intent.expected.branch !== disposition.branch
      || commit.result?.result?.oid !== disposition.candidateOid) return stale('无法核对原工单、角色、签发标准或候选提交作用。');
    try {
      if ((await this.#a11StandardObservation(value, disposition.standard)).standardState !== 'verified') {
        return stale('原签发标准缺失或字节已变化。');
      }
      const authority = await this.#verifyImplementationAuthority(value);
      if (!authority.ok) return authority;
      return await this.#a11CleanCandidate(value, child, disposition.candidateOid);
    } catch { return stale('无法读取当前 Git 状态或批准依据。'); }
  }

  async #saveA11Disposition(value: StoredInstance, disposition: DurableA11Disposition,
    kind: 'a11-disposition-updated' | 'a11-disposition-resumed' | 'a11-retest-observed', isCurrent: () => boolean): Promise<DurableResult<DurableA11Disposition>> {
    const row = await this.#submitScope(value, kind + ':' + disposition.key + ':' + disposition.generation, { kind, disposition },
      () => this.#a11Current(value, disposition, isCurrent));
    return row.ok ? ok(disposition) : row;
  }

  #scopeCurrent(value: StoredInstance, current: StoredInstance | undefined, isCurrent: () => boolean): boolean {
    return !!current && current.status === 'waiting' && current.engine === 'healthy' && this.#owns(current) && blockedRoutingEnabled(current) && isCurrent()
      && current.stepId === value.stepId && current.entry === value.entry && current.attempt === value.attempt
      && scopeGovernanceDigest(current) === scopeGovernanceDigest(value) && implementationHead(current) === implementationHead(value);
  }

  acceptanceDispatchPermit(ref: DurableInstanceRef, task: DurableTaskBinding): DurableResult<DurableAcceptanceDispatchPermit> {
    const value = this.#find(ref);
    return value && this.#owns(value) ? acceptancePreparationPermit(this.#ledger, value, task)
      : fail('acceptance-preparation-dispatch-held', '当前验收实例或项目归属已变化。');
  }

  evidenceAuditAccess(ref: DurableInstanceRef, task: DurableTaskBinding): 'audit' | 'collect' | undefined {
    const value = this.#find(ref);
    if (!value || value.status !== 'waiting' || !this.#owns(value)) return;
    const assigned = value.graph?.tasks.find(row => sameTask(row.task, task) && row.stepId === value.stepId && row.attempt === value.attempt);
    return assigned?.evidenceWorkOrder ? 'collect' : assigned?.capability === 'independent-assessment' ? 'audit' : undefined;
  }

  async decideB2EvidenceScope(ref: DurableInstanceRef, input: DurableDecisionBinding &
    { action: 'approve' | 'decline'; provenance: DurableB2EvidenceDecision['provenance'] },
  isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const current = value && b2EvidenceDecisionProjection(this.#ledger, value);
    const invalid = () => fail('b2-acceptance-evidence-approval-mismatch', 'B2 额外证据授权的身份、范围或当前批准已变化。');
    if (!value || !current || !value.graph?.flowId || !isCurrent() || input.provenance?.source !== 'customer' || !['approve', 'decline'].includes(input.action)
      || current.binding.requestId !== input.requestId || current.binding.digest !== input.digest || current.binding.generation !== input.generation
      || !decisionProvenanceMatches(input.provenance.source, input.provenance, current.binding)) return invalid();
    const key = 'b2-evidence-scope-decided:' + input.requestId;
    if (current.decision) {
      const recorded = this.#ledger.fact(ref.instanceId, key);
      return current.decision === input.action && equal(current.provenance, input.provenance) && recorded ? ok(recorded.receipt) : invalid();
    }
    if (input.action === 'approve') {
      const analysis = value.analysisReport;
      if (!analysis || !value.baseline) return invalid();
      const address = { stepId: value.stepId, attempt: value.attempt, flowId: value.graph.flowId };
      const owners = await deriveDurablePathBWriteSets({ projectRoot: value.projectRoot, flowId: value.graph.flowId, scopeFiles: analysis.modulePaths });
      if (!owners.ok || current.scopeId !== 'b2-evidence-scope:' + digest(stableJson([ref, address, analysis.key, value.baseline, owners.writesets]))
        || !equal(current.requirements, evidenceRequirementsFromB1(this.#ledger, value))
        || !equal(current.writePaths, await deriveDurableEvidenceWriter(value.projectRoot, value.graph.flowId, current.roleId))) return invalid();
    }
    return this.#submitAuditEvent(value, key, { kind: 'b2-evidence-scope-decided', request: { ...current, decision: input.action, provenance: input.provenance } }, isCurrent);
  }

  evidenceAuditDispatchPermit(ref: DurableInstanceRef, task: DurableTaskBinding): DurableResult<{ generation?: number }> {
    const value = this.#find(ref);
    return value && this.#owns(value) ? evidenceAuditDeliveryPermit(this.#ledger, value, task)
      : fail('evidence-audit-dispatch-held', '当前实例归属缺失。');
  }

  #submitAuditEvent(value: StoredInstance, key: string, input: DurableCapabilityEvent['input'], isCurrent: () => boolean,
    parent?: { task: DurableTaskBinding; originId: string }, evidence?: Evidence) {
    return this.#submitCapability(value.ref, { key, input, stepId: value.stepId, attempt: value.attempt, flowId: value.graph!.flowId!,
      source: parent ? { roleId: parent.task.roleId, originId: parent.originId, parentTaskId: parent.task.taskId }
        : { roleId: 'host', originId: value.ref.instanceId, parentTaskId: value.ref.instanceId } },
    () => {
      const current = this.#find(value.ref);
      return !!current && current.status === 'waiting' && current.engine === 'healthy' && this.#owns(current)
        && current.stepId === value.stepId && current.entry === value.entry && current.attempt === value.attempt && isCurrent();
    }, false, true, evidence);
  }

  async requestEvidenceFormalRecovery(ref: DurableInstanceRef, input: { task: DurableTaskBinding; key: string },
    isCurrent: () => boolean): Promise<DurableResult<DurableEvidenceFormalRecovery>> {
    const invalid = () => fail('evidence-formal-recovery-unavailable', '当前原工单已有正式回交，或缺失可核对的已送达回合、执行回执、候选与签发标准。');
    const value = this.#find(ref);
    const selected = value && evidenceFormalRecoveryProjection(this.#ledger, value);
    if (!isCurrent() || !value || !this.#owns(value) || !selected || selected.key !== input.key || !sameTask(selected.task, input.task)) return invalid();
    if (selected.state !== 'eligible') return ok(selected);
    if (!await this.#auditMaterialCurrent(value, selected.basis).catch(() => false)) {
      return fail('evidence-formal-recovery-basis-stale', '当前候选、分支或签发标准已经变化。');
    }
    return this.#ledger.transaction(() => {
      const live = this.#find(ref);
      const latest = live && evidenceFormalRecoveryProjection(this.#ledger, live);
      if (!isCurrent() || !live || !this.#owns(live) || !latest || latest.key !== selected.key) return invalid();
      if (latest.state !== 'eligible') return ok(latest);
      const { state: _state, ...recovery } = latest;
      const key = evidenceFormalRecoveryFactKey(recovery.key);
      if (this.#ledger.fact(ref.instanceId, key)) return invalid();
      const event: DurableCapabilityEvent = { key, stepId: live.stepId, attempt: live.attempt, flowId: live.graph!.flowId!,
        source: { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId },
        input: { kind: 'evidence-formal-recovery-granted', task: recovery.task, recovery } };
      this.#ledger.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key,
        stepId: live.stepId, attempt: live.attempt, event }, { key, state: 'consumed' }));
      return ok({ ...recovery, state: 'granted' });
    });
  }

  async verifyEvidenceFormalRecovery(ref: DurableInstanceRef, task: DurableTaskBinding, key: string): Promise<DurableResult<true>> {
    const current = () => {
      const value = this.#find(ref);
      const formal = value && evidenceFormalRecoveryProjection(this.#ledger, value);
      return value && this.#owns(value) && formal && formal.state !== 'eligible' && formal.key === key && sameTask(formal.task, task)
        ? { value, formal } : undefined;
    };
    const active = current();
    return active && await this.#auditMaterialCurrent(active.value, active.formal.basis).catch(() => false) && current()
      ? ok(true) : fail('evidence-formal-recovery-basis-stale', '正式回交恢复缺当前授权、原任务、候选或签发标准。');
  }

  async rejectEvidenceCollectionReport(ref: DurableInstanceRef, input: DurableRejectEvidenceCollectionReportInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const collector = value?.graph?.tasks.find(task => sameTask(task.task, input.task));
    const order = collector?.evidenceWorkOrder;
    const invalid = () => fail('evidence-collection-handback-source-invalid', '退回报告无法绑定本次实际取证送达、原件和当前工单。');
    if (!value || !collector || !order || input.generation !== order.basis.generation) return invalid();
    const key = evidenceHandbackKey(input.task, input.generation);
    const handback = evidenceHandbackFor(this.#ledger, value, collector);
    if (handback?.failure?.report && equal(handback.failure.report, input)) {
      const prior = this.#ledger.fact(ref.instanceId, evidenceHandbackFailureKey(handback));
      if (prior) return ok(prior.receipt);
    }
    if (handback?.originalReportKey === 'report:' + input.reportId && handback.originalTurnId === input.turnId
      && handback.runtime === input.runtime && equal(handback.originalReport, input.evidence) && equal(handback.diagnostics, input.diagnostics)) {
      const prior = this.#ledger.fact(ref.instanceId, key);
      if (prior) return ok(prior.receipt);
    }
    if (!isCurrent() || collector.report || handback && handback.state !== 'pending'
      || !rejectedEvidenceReport(this.#ledger, value, collector, input, handback?.key)) return invalid();
    if (handback) {
      return this.#failEvidenceHandback(value, handback, '唯一一次取证补交仍含不合规范的证据条目。', isCurrent, input);
    }
    return this.#submitAuditEvent(value, key, {
      kind: 'evidence-collection-handback-rejected', task: input.task, handback: {
        key, task: input.task, parentTask: order.parentTask, basis: order.basis, originalEffectKey: 'model:' + collector.taskId,
        originalReportKey: 'report:' + input.reportId, originalReport: input.evidence, originalTurnId: input.turnId,
        runtime: input.runtime, diagnostics: input.diagnostics,
        executionKeys: evidenceHandbackExecutionKeys(this.#ledger, value, input.task, order.basis, input.turnId),
      },
    }, isCurrent);
  }

  async verifyEvidenceCollectionHandback(ref: DurableInstanceRef, task: DurableTaskBinding, handbackKey: string): Promise<DurableResult<true>> {
    const value = this.#find(ref);
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const handback = audit?.handback;
    const stale = () => fail('evidence-collection-handback-basis-stale', '取证补交的工单、候选、分支、签发标准或取证代次已变化。');
    if (!value || value.engine !== 'healthy' || !this.#owns(value) || !recoveryCheckpointMatches(this.#ledger, value)
      || !handback || handback.state === 'failed' || handbackKey !== handback.key
      || !sameTask(handback.task, task) || !equal(audit?.basis, handback.basis)) return stale();
    try {
      if (!await this.#auditMaterialCurrent(value, handback.basis)) return stale();
      const current = this.#find(ref);
      const latest = current && evidenceAuditProjection(this.#ledger, current);
      return current?.engine === 'healthy' && this.#owns(current) && recoveryCheckpointMatches(this.#ledger, current) && latest?.handback?.key === handback.key
        && latest.handback.state !== 'failed' && equal(latest.basis, handback.basis) ? ok(true) : stale();
    } catch { return stale(); }
  }

  async failEvidenceCollectionHandback(ref: DurableInstanceRef, input: DurableFailEvidenceCollectionHandbackInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const collector = value?.graph?.tasks.find(task => sameTask(task.task, input.task));
    const handback = value && collector && evidenceHandbackFor(this.#ledger, value, collector);
    if (!value || !collector || !handback || input.handbackKey !== handback.key) {
      return fail('evidence-collection-handback-failure-stale', '补交处置缺原工单和当前持久绑定。');
    }
    const prior = this.#ledger.fact(ref.instanceId, evidenceHandbackFailureKey(handback));
    if (prior) return ok(prior.receipt);
    const send = this.#ledger.effect(ref.instanceId, evidenceHandbackModelKey(input.task.taskId, handback.basis.generation, handback.recoveryKey));
    const registered = collector.report && this.#ledger.fact(ref.instanceId, 'evidence-collection-recorded:' + collector.taskId + ':' + collector.report.key);
    if (send?.state === 'claimed' || registered && registered.receipt.state !== 'ignored') {
      return fail('evidence-collection-handback-failure-stale', '补交发送尚待实际结算，或有效登记已完成。');
    }
    return this.#failEvidenceHandback(value, handback, input.reason, isCurrent);
  }

  #failEvidenceHandback(value: StoredInstance, handback: DurableEvidenceCollectionHandback, reason: string, isCurrent: () => boolean,
    report?: DurableRejectEvidenceCollectionReportInput): Promise<DurableResult<DurableFactReceipt>> {
    return this.#submitAuditEvent(value, evidenceHandbackFailureKey(handback), {
      kind: 'evidence-collection-handback-failed', task: handback.task, handbackKey: handback.key,
      failure: { reason, responsibleRoleId: handback.parentTask.roleId, ...(report ? { report } : {}) },
    }, isCurrent);
  }

  async dispatchEvidenceCollection(ref: DurableInstanceRef, input: DurableDispatchEvidenceCollectionInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const graph = value?.graph;
    const b3 = value && activeAction(value) === 'b3-implement-and-accept';
    const b2Authority = b3 && value.scope?.evidenceAuthorization;
    const forbidden = () => fail('evidence-collection-dispatch-invalid', '缺当前运营、正式生产候选或独立取证写域批准。');
    if (!value || !audit || !graph?.flowId || !isCurrent() || !b3 && activeAction(value) !== 'operations-implementation'
      || input.roleId !== audit.collectorRoleId || (b3 ? !b2Authority || b2Authority.decision !== 'approve' || b2Authority.roleId !== input.roleId
        : !graph.expectedRoles?.includes(input.roleId) || !graph.activatedRoles?.includes(input.roleId))
      || !validKey(input.requestId)) return forbidden();
    const taskId = graphTaskId(ref, input.roleId, value.stepId + ':evidence:' + input.requestId, value.attempt);
    const key = 'evidence-collection:' + taskId;
    const previous = this.#ledger.fact(ref.instanceId, key);
    const saved = previous?.fact.kind === 'capability-event' ? previous.fact.event : undefined;
    if (saved?.input.kind === 'evidence-collection-dispatched' && previous?.receipt.state !== 'ignored'
      && saved.source.roleId === input.parentTask.roleId && saved.source.originId === input.originId
      && sameTask(saved.input.workOrder.parentTask, input.parentTask) && sameAuditBasis(saved.input.workOrder.basis, audit.basis)) return ok(previous!.receipt);
    const writePath = 'docs/verification/' + graph.flowId + '/' + taskId + '/';
    const approved = b2Authority ? b2Authority.writePaths : graph.writeSets?.find(set => set.roleId === input.roleId)?.paths ?? [];
    if (!approved.some(path => path === writePath || path.startsWith('docs/verification/') && path.endsWith('/') && writePath.startsWith(path))) return forbidden();
    try {
      if (b3) {
        if (!equal(approved, await deriveDurableEvidenceWriter(value.projectRoot, graph.flowId, input.roleId))) return forbidden();
      } else {
        const authority = await this.#verifyImplementationAuthority(value);
        if (!authority.ok) return authority;
      }
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return forbidden();
      const task: DurableTaskBinding = { stage: b3 ? 'B3' : 'A11', stageAttempt: value.attempt, executionAttempt: 1,
        taskId, roleId: input.roleId, parentTaskId: input.parentTask.taskId };
      const refresh = activeAssessmentRetry(this.#ledger, value);
      const sourceReceipts = this.#implementationAuditReceipts(value, audit).filter(row =>
        refresh?.kind !== 'evidence' || !refresh.requirements?.includes(row.requirementId));
      const workOrder = { basis: audit.basis, task, parentTask: input.parentTask, writePaths: [writePath],
        requirementIds: [...new Set(audit.requirements.map(requirement => requirement.id))], sourceReceipts,
        ...(audit.route ? { approvedArtifacts: audit.route.artifacts } : {}) };
      return this.#submitAuditEvent(value, key, { kind: 'evidence-collection-dispatched', workOrder },
        isCurrent, { task: input.parentTask, originId: input.originId });
    } catch { return forbidden(); }
  }

  #implementationAuditReceipts(value: StoredInstance, audit: DurableEvidenceAuditProjection) {
    return (value.graph?.tasks ?? []).flatMap(child =>
      acceptedImplementationCoverage(this.#ledger, value, child, audit.basis.candidateOid).flatMap(row => {
        if (!equal(child.workOrder?.standard, audit.basis.standard)) return [];
        return audit.requirements.filter(requirement => requirement.source === 'task-command' && requirement.capability === 'module-shell'
          && requirement.id === row.requirement.id && (row.requirement.behavior === undefined || row.requirement.behavior === requirement.behavior))
          .map(requirement => ({ receiptId: row.key, taskId: child.taskId, argv: row.receipt.argv, requirementId: requirement.id,
            case: row.case, ...(requirement.behavior === undefined ? {} : { behavior: requirement.behavior }) }));
      }));
  }

  async #auditMaterialCurrent(value: StoredInstance, basis: DurableEvidenceAuditProjection['basis']): Promise<boolean> {
    if (scopeGovernanceDigest(value) !== basis.approvalDigest) return false;
    await this.#capture(value, basis.standard);
    if (value.scope?.evidenceRequirements?.length) {
      const approval = value.scope.evidenceAuthorization;
      if (!approval || approval.decision !== 'approve' || !value.graph?.flowId
        || !equal(approval.writePaths, await deriveDurableEvidenceWriter(value.projectRoot, value.graph.flowId, approval.roleId))) return false;
    }
    return (await this.#verifyImplementationGit(value, basis.candidateOid)).ok;
  }

  async #verifyCurrentAudit(value: StoredInstance, audit: DurableEvidenceAuditProjection): Promise<DurableResult<true>> {
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis) || audit.missing.length
        || (audit.state !== 'ready' && audit.state !== 'audited')) throw new Error('audit not ready');
      for (const record of audit.records) await this.#verifyAuditRecord(value, audit.basis, record, audit.historicalCompletion === true);
      if (audit.state === 'audited' && audit.acceptedMissingEvidence?.length) {
        const auditor = value.graph?.tasks.find(row => audit.auditTask && sameTask(row.task, audit.auditTask));
        const report = auditor?.report && runtimeReportFromEvidence(this.#ledger, value, auditor.report.evidence);
        if (!report || report.origin !== 'submitted-report' || report.status !== 'completed' || !auditReportCovers(report, audit))
          throw new Error('audit exception lineage changed');
      }
      return ok(true);
    } catch { return fail('evidence-audit-lineage-drift', '当前候选、签发标准或已登记的实际原件无法复核。'); }
  }

  async #verifyAuditRecord(value: StoredInstance, basis: DurableEvidenceAuditProjection['basis'], record: DurableEvidenceAuditRecord, historicalCompletion = false): Promise<void> {
    if (record.source === 'candidate-file') {
      if (!record.artifact || digest(await readCandidateBlob(value.projectRoot, basis.candidateOid, record.artifact.path, MaxEvidenceBytes))
        !== record.artifact.sha256) throw new Error('candidate artifact drift');
      await this.#capture(value, record.artifact);
      return;
    }
    if (record.source === 'candidate-commit') {
      if (record.sourceId !== basis.candidateOid) throw new Error('candidate commit drift');
      return;
    }
    if (record.reusedCollection) {
      const receipt = auditCommandReceipt(this.#ledger, value, basis, record);
      if (!receipt || receipt.exitCode !== 0) throw new Error('original collector receipt or current case claim has changed');
      await this.#capture(value, receipt.receipt);
      for (const witness of receipt.revalidatedScope ?? []) {
        await this.#capture(value, witness.receipt);
        await readCandidateBlob(value.projectRoot, basis.candidateOid, witness.argv[2]!, MaxEvidenceBytes);
      }
      for (const path of implementationNodeFiles(receipt.argv) ?? []) {
        await readCandidateBlob(value.projectRoot, basis.candidateOid, path, MaxEvidenceBytes);
      }
      return;
    }
    const row = this.#ledger.fact(value.ref.instanceId, record.sourceId);
    const source = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
    const ref = source?.kind === 'evidence-execution-recorded' && sameAuditBasis(source.basis, basis) && sameTask(record.sourceTask, source.task)
      ? source.receipt : source?.kind === 'implementation-self-test' && source.receipt.candidateOid === basis.candidateOid
      && sameTask(record.sourceTask, source.receipt.task) ? source.receipt.executionEvidence : undefined;
    if (!ref || !historicalCompletion && (!record.case || !record.collectionTask || !record.collectionReport)
      || !auditCommandReceipt(this.#ledger, value, basis, record)) throw new Error('execution or report receipt missing');
    await this.#capture(value, ref);
  }

  async verifyEvidenceAudit(ref: DurableInstanceRef, task: DurableTaskBinding, generation?: number): Promise<DurableResult<true>> {
    const value = this.#find(ref);
    const permit = this.evidenceAuditDispatchPermit(ref, task);
    if (!value || !permit.ok) return !permit.ok ? permit : fail('workflow-not-found', '当前审计实例不可用。');
    if (permit.value.generation === undefined) return ok(true);
    const audit = evidenceAuditProjection(this.#ledger, value);
    if (!audit || permit.value.generation !== generation) return fail('evidence-audit-generation-stale', '审计送达缺当前证据代次。');
    const checked = await this.#verifyCurrentAudit(value, audit);
    if (!checked.ok) return checked;
    const live = this.evidenceAuditDispatchPermit(ref, task);
    return live.ok && live.value.generation === generation ? ok(true)
      : fail('evidence-audit-generation-stale', '核对期间审计证据已变化。');
  }

  async verifyEvidenceAuditRelease(ref: DurableInstanceRef): Promise<DurableResult<true>> {
    const value = this.#find(ref);
    if (!value || !this.#owns(value) || value.status !== 'waiting') return fail('workflow-not-found', '当前发布实例不可用。');
    if (!evidenceAuditConfiguration(value) && !value.scope?.evidenceRequirements?.length) return ok(true);
    const audit = evidenceAuditProjection(this.#ledger, value);
    return audit?.state === 'audited' ? this.#verifyCurrentAudit(value, audit)
      : fail('evidence-audit-publish-held', '当前发布缺已审计的证据链。');
  }

  async recordEvidenceExecution(ref: DurableInstanceRef, input: { task: DurableTaskBinding; observation: ImplementationSelfTestObservation },
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref), observation = input.observation;
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const invalid = () => fail('evidence-execution-unverified', '缺当前受控命令、实际批准、进程结算或写入核验。');
    if (!value || !audit || audit.reuseOnly || audit.handback || !sameTask(audit.collector, input.task) || !isCurrent() || observation.roleId !== input.task.roleId
      || relative(value.projectRoot, observation.cwd) || !validKey(observation.reviewedBy) || !validKey(observation.toolCallId)
      || !implementationTestCommand(observation.argv) || !audit.requirements.some(req => req.source === 'task-command' && req.capability === 'module-shell')
      || !implementationTransportMatches(observation, true) || observation.strictAudit?.status !== 'passed' || !hashValid(observation.strictAudit.digest) || !observation.writeAuditPassed
      || !Number.isSafeInteger(observation.outcome.exitCode) || observation.outcome.signal || observation.outcome.error || observation.outcome.timedOut) return invalid();
    try {
      const requirements = audit.requirements.filter(req => req.source === 'task-command' && req.capability === 'module-shell');
      const modulePaths = assessmentDispositionEnabled(value)
        ? (value.graph?.writeSets ?? []).filter(set => set.roleId !== input.task.roleId && value.graph?.tasks.some(task =>
          task.capability === 'operations-implementation' && task.task.stage === 'A11' && task.flowId === value.graph?.flowId
          && task.roleId === set.roleId && task.workItemId && task.outcome === 'accepted' && task.workOrder)).flatMap(set => set.paths)
        : [...implementationItems(value, this.#ledger).flatMap(item => item.paths), ...requirements.flatMap(row => row.paths ?? [])];
      if (!await this.#auditMaterialCurrent(value, audit.basis)
        || !(await verifyImplementationRetestInputs(value.projectRoot, audit.basis.candidateOid, modulePaths, observation.argv)).ok) return invalid();
      const bytes = Buffer.from(stableJson(observation), 'utf8');
      const sha256 = digest(bytes);
      const receipt = { path: 'ans-evidence/' + sha256, sha256 };
      const key = 'evidence-execution:' + input.task.taskId + ':' + digest(observation.toolCallId);
      const previous = this.#ledger.fact(ref.instanceId, key);
      const recorded = previous?.fact.kind === 'capability-event' ? previous.fact.event.input : undefined;
      if (previous) return recorded?.kind === 'evidence-execution-recorded' && equal(recorded.receipt, receipt)
        ? ok(previous.receipt) : invalid();
      return this.#submitAuditEvent(value, key,
        { kind: 'evidence-execution-recorded', task: input.task, basis: audit.basis, receipt, turnId: observation.turnId,
          toolCallId: observation.toolCallId, argv: observation.argv, observedAt: new Date().toISOString(), exitCode: observation.outcome.exitCode! },
        isCurrent, undefined, { ref: receipt, bytes });
    } catch { return invalid(); }
  }

  async #recordAuditArtifact(value: StoredInstance, audit: DurableEvidenceAuditProjection, input: DurableEvidenceCollectionArtifact,
    at: string, collector?: DurablePendingTask): Promise<DurableEvidenceAuditRecord | undefined> {
    const relevant = audit.requirements.filter(requirement => requirement.id === input.requirementId && requirement.source === input.source);
    if (!relevant.length || input.source === 'external-session') return;
    if (input.source === 'candidate-file' && relevant.some(req => req.paths?.includes(input.path)) && safePath(input.path)) {
      const bytes = await readCandidateBlob(value.projectRoot, audit.basis.candidateOid, input.path, MaxEvidenceBytes);
      const artifact = { path: input.path, sha256: digest(bytes) };
      await this.#capture(value, artifact);
      const sourceId = audit.basis.candidateOid + ':' + input.path;
      return { id: digest(stableJson([audit.basis, input.requirementId, sourceId, artifact])), requirementId: input.requirementId,
        source: 'candidate-file', sourceId, artifact, observedAt: at, outcome: 'recorded' };
    }
    if (input.source !== 'task-command' || !input.receiptId || !validKey(input.receiptId) || input.path !== ''
      || typeof input.case !== 'string' || !validKey(input.case) || (input.behavior !== undefined && !validKey(input.behavior))) return;
    const claim = { requirementId: input.requirementId, receiptId: input.receiptId, case: input.case, behavior: input.behavior };
    const requirement = relevant.find(req => req.capability === 'module-shell' && commandClaimMatches(relevant, req, claim));
    if (!requirement) return;
    const row = this.#ledger.fact(value.ref.instanceId, input.receiptId);
    const receipt = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
    let sourceTask: DurableTaskBinding, observedAt: string;
    if (receipt?.kind === 'evidence-execution-recorded' && sameAuditBasis(receipt.basis, audit.basis)
      && receipt.basis.generation === audit.basis.generation && sameTask(audit.collector, receipt.task)
      && receipt.exitCode === 0 && !!collector?.report && sameTask(collector.task, receipt.task)) {
      await this.#capture(value, receipt.receipt);
      ({ task: sourceTask, observedAt } = receipt);
    } else if (receipt?.kind === 'implementation-self-test' && receipt.receipt.candidateOid === audit.basis.candidateOid
      && receipt.receipt.executionEvidence) {
      const refresh = activeAssessmentRetry(this.#ledger, value);
      if (refresh?.kind === 'evidence' && refresh.requirements?.includes(input.requirementId)) return;
      const original = value.graph?.tasks.find(task => sameTask(task.task, receipt.receipt.task) && task.outcome === 'accepted'
        && task.workOrder?.digest === receipt.receipt.workOrderDigest && equal(task.workOrder.standard, audit.basis.standard));
      const report = original?.report && runtimeReportFromEvidence(this.#ledger, value, original.report.evidence);
      if (!original || !report || typeof report.at !== 'string') return;
      await this.#capture(value, receipt.receipt.executionEvidence);
      sourceTask = original.task;
      observedAt = report.at;
    } else return;
    const record: DurableEvidenceAuditRecord = {
      id: digest(stableJson([audit.basis, input.requirementId, requirement.behavior ?? null, input.receiptId, input.case])),
      requirementId: input.requirementId, source: 'task-command', sourceId: input.receiptId, sourceTask, observedAt, outcome: 'executed',
      case: input.case, ...(requirement.behavior === undefined ? {} : { behavior: requirement.behavior }),
      ...(collector?.report ? { collectionTask: collector.task, collectionReport: collector.report.evidence } : {}),
    };
    if (audit.handback && collector?.report) {
      const report = evidenceCollectionReportSource(this.#ledger, value, collector, collector.report.evidence, audit.handback.key);
      if (!report) return;
      record.collectionHandback = { key: audit.handback.key, originalReport: audit.handback.originalReport,
        originalTurnId: audit.handback.originalTurnId, reportTurnId: report.source.turnId };
    }
    const commandReceipt = auditCommandReceipt(this.#ledger, value, audit.basis, record);
    return commandReceipt ? { ...record, commandReceipt } : undefined;
  }

  async recordEvidenceCollection(ref: DurableInstanceRef, input: DurableRecordEvidenceCollectionInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const pending = value?.graph?.tasks.find(task => sameTask(task.task, input.task));
    const invalid = () => fail('evidence-collection-source-invalid', '证据登记缺当前取证工单和实际正式回交。');
    if (!value || !audit || !pending?.evidenceWorkOrder || !pending.report || !sameTask(audit.collector, input.task)
      || !isCurrent() || input.generation !== pending.evidenceWorkOrder.basis.generation || input.reportKey && input.reportKey !== pending.report.key
      || !Array.isArray(input.artifacts) || input.artifacts.length > 96) return invalid();
    const key = 'evidence-collection-recorded:' + pending.taskId + ':' + pending.report.key;
    const existing = this.#ledger.fact(ref.instanceId, key);
    if (existing) return ok(existing.receipt);
    const formal = evidenceFormalRecoveryGrant(this.#ledger, value, pending);
    const report = evidenceCollectionReportSource(this.#ledger, value, pending, pending.report.evidence, formal?.key ?? audit.handback?.key);
    if (!report || (audit.handback && audit.handback.reportKey !== pending.report.key) || input.generation !== audit.basis.generation) return invalid();
    const reported = new Set((report.evidence ?? []).flatMap(evidence => {
      try { return [stableJson(JSON.parse(evidence.text))]; } catch { return []; }
    }));
    if (input.artifacts.some(artifact => !reported.has(stableJson(artifact)))) return invalid();
    const route = activeAction(value) === 'operations-implementation' && pending.evidenceWorkOrder.approvedArtifacts;
    if (route && input.artifacts.some(artifact => !route.some(approved => equal(artifact, approved)))) return invalid();
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return invalid();
      const rows = await Promise.all(input.artifacts.map(artifact => this.#recordAuditArtifact(value, audit, artifact, report.at, pending).catch(() => undefined)));
      const commits = audit.requirements.filter(requirement => requirement.source === 'candidate-commit').map(requirement => ({
        id: digest(stableJson([audit.basis, requirement.id, 'candidate-commit'])), requirementId: requirement.id,
        source: 'candidate-commit' as const, sourceId: audit.basis.candidateOid, observedAt: report.at, outcome: 'recorded' as const,
      }));
      const records = [...new Map([...rows.flatMap(row => row ? [[row.id, row] as const] : []), ...commits.map(row => [row.id, row] as const)]).values()];
      const refresh = activeAssessmentRetry(this.#ledger, value);
      if (route) {
        for (const record of audit.records) {
          try {
            await this.#verifyAuditRecord(value, audit.basis, record);
            const duplicate = records.findIndex(row => row.requirementId === record.requirementId && row.source === record.source
              && row.sourceId === record.sourceId && row.case === record.case && row.behavior === record.behavior);
            if (duplicate === -1) records.push(record);
            else records[duplicate] = record;
          } catch { /* Keep the named missing requirement. */ }
        }
      } else if (pending.evidenceWorkOrder.approvedArtifacts || refresh?.kind === 'evidence') {
        const prior = this.#ledger.facts(ref.instanceId).findLast(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
          && row.fact.event.input.kind === 'evidence-collection-recorded' && sameAuditBasis(row.fact.event.input.basis, audit.basis)
          && row.fact.event.input.basis.generation < audit.basis.generation);
        const previous = prior?.fact.kind === 'capability-event' ? prior.fact.event.input : undefined;
        if (previous?.kind === 'evidence-collection-recorded') {
          for (const record of previous.records) {
            const sourceTask = record.source === 'task-command';
            if (refresh?.kind === 'evidence' && refresh.requirements?.includes(record.requirementId)) continue;
            const commandReceipt = sourceTask ? auditCommandReceipt(this.#ledger, value, audit.basis, record) : undefined;
            if (sourceTask && (!record.case || !commandReceipt || commandReceipt.exitCode !== 0 || !audit.requirements.some(requirement =>
              requirement.id === record.requirementId && requirement.source === 'task-command' && requirement.behavior === record.behavior))) continue;
            if (records.some(current => current.requirementId === record.requirementId && current.source === record.source
              && (sourceTask ? current.sourceId === record.sourceId && current.case === record.case && current.behavior === record.behavior
                : current.artifact?.path === record.artifact?.path))) continue;
            try {
              await this.#verifyAuditRecord(value, audit.basis, record);
              records.push(commandReceipt ? { ...record, commandReceipt } : record);
            } catch { /* Keep the named missing requirement. */ }
          }
        }
      }
      const reused = await this.#reusedCollectorRecords(value, audit, pending, input.artifacts);
      const covered = validAuditCommandRecords([...records, ...reused]);
      const missing = missingAuditEvidence(audit.requirements, covered);
      return this.#submitAuditEvent(value, key, { kind: 'evidence-collection-recorded', task: input.task, reportKey: pending.report.key,
        basis: { ...audit.basis, generation: audit.basis.generation + 1 }, records: covered, missing }, isCurrent);
    } catch { return invalid(); }
  }

  async #reusedCollectorRecords(value: StoredInstance, audit: DurableEvidenceAuditProjection, collector: DurablePendingTask,
    artifacts: readonly DurableEvidenceCollectionArtifact[]): Promise<DurableEvidenceAuditRecord[]> {
    if (activeAction(value) !== 'operations-implementation' || !audit.reuseOnly || !collector.report || revisionParksNode(value)) return [];
    const prior = this.#ledger.facts(value.ref.instanceId).flatMap(row => row.receipt.state === 'consumed' && row.fact.kind === 'capability-event'
      && row.fact.event.input.kind === 'evidence-collection-recorded' && row.fact.event.input.basis.generation < audit.basis.generation
      ? [{ key: row.fact.key, records: row.fact.event.input.records }] : []).reverse();
    const reused: DurableEvidenceAuditRecord[] = [];
    for (const requirement of audit.requirements.filter(row => row.source === 'task-command' && row.capability === 'module-shell' && row.behavior)) {
      const claims = artifacts.filter(artifact => artifact.source === 'task-command' && artifact.path === '' && artifact.case && artifact.receiptId
        && commandClaimMatches(audit.requirements, requirement, { requirementId: artifact.requirementId, receiptId: artifact.receiptId,
          case: artifact.case, behavior: artifact.behavior }));
      if (!claims.length) continue;
      for (const collection of prior) {
        const former = collection.records.filter(row => row.source === 'task-command' && row.outcome === 'executed'
          && row.requirementId === requirement.id && row.case && !row.reusedCollection && (row.behavior === requirement.behavior
            || historicalNodeTestScope(row.behavior, requirement.behavior, row.sourceTask?.roleId ?? '')));
        if (!former.length || former.some(row => !claims.some(claim => claim.receiptId === row.sourceId && claim.case === row.case))) continue;
        const records = former.map((old): DurableEvidenceAuditRecord => ({ ...old,
          id: digest(stableJson([audit.basis, requirement, collection.key, old.id])), collectionTask: collector.task, behavior: requirement.behavior,
          collectionReport: collector.report!.evidence, collectionHandback: undefined, reusedCollection: { key: collection.key, recordId: old.id },
          commandReceipt: undefined,
        }));
        const verified = await Promise.all(records.map(async record => {
          const receipt = previousCollectorReceipt(this.#ledger, value, audit.basis, record);
          const paths = receipt?.argv[1] === '--test' ? implementationNodeFiles(receipt.argv) : undefined;
          if (receipt?.exitCode !== 0 || !paths?.length) return;
          try {
            const source = await Promise.all(paths.map(path => readCandidateBlob(value.projectRoot, audit.basis.candidateOid, path, MaxEvidenceBytes)));
            const name = record.case!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const declaration = new RegExp('\\b(?:test|it)\\s*\\(\\s*([\'"`])' + name + '\\1\\s*,', 'u');
            if (!source.some(bytes => {
              const text = bytes.toString('utf8');
              const match = declaration.exec(text);
              if (!match) return false;
              const body = text.slice(match.index + match[0].length).split(/\r?\n\s*(?:test|it)\s*\(/u, 1)[0]!;
              return /\bassert\s*(?:\.[a-z]+)?\s*\(/iu.test(body);
            })) return;
            for (const witness of receipt.revalidatedScope ?? []) {
              if (!paths.includes(witness.argv[2]!)) await readCandidateBlob(value.projectRoot, audit.basis.candidateOid, witness.argv[2]!, MaxEvidenceBytes);
            }
            const commandReceipt = auditCommandReceipt(this.#ledger, value, audit.basis, record);
            return commandReceipt ? { ...record, commandReceipt } : undefined;
          } catch { return; }
        }));
        if (verified.every(row => row !== undefined)) {
          const cases = new Map<string, DurableEvidenceAuditRecord>();
          for (const row of verified) {
            const key = stableJson([row.case, row.commandReceipt?.argv]);
            if (!cases.has(key)) cases.set(key, row);
          }
          reused.push(...cases.values());
          break;
        }
      }
    }
    return reused;
  }

  async reverifyEvidenceCollection(ref: DurableInstanceRef, input: Omit<DurableEvidenceCollectionReverification, 'state'>,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const invalid = () => fail('evidence-collection-reverification-stale', '复核缺当前签发标准、同一候选、原正式取证回交或当前本人授权。');
    const value = this.#find(ref);
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const eligible = value && evidenceCollectionReverification(this.#ledger, value, audit);
    const collector = value?.graph?.tasks.find(row => sameTask(row.task, input.task));
    if (!value || !audit || !eligible || !collector?.report || !this.#owns(value) || !isCurrent()
      || eligible.key !== input.key || !equal(eligible.basis, input.basis) || !sameTask(eligible.task, input.task) || eligible.reportKey !== input.reportKey) return invalid();
    const prior = this.#ledger.fact(ref.instanceId, input.key);
    if (prior) return ok(prior.receipt);
    const handback = evidenceHandbackFor(this.#ledger, value, collector);
    const formal = evidenceFormalRecoveryGrant(this.#ledger, value, collector);
    const report = evidenceCollectionReportSource(this.#ledger, value, collector, collector.report.evidence, formal?.key ?? handback?.key);
    if (!report || !await this.#auditMaterialCurrent(value, audit.basis).catch(() => false)) return invalid();
    const artifacts = (report.evidence ?? []).slice(0, 96).flatMap(item => {
      try {
        const row = JSON.parse(item.text) as DurableEvidenceCollectionArtifact;
        return row?.source === 'task-command' ? [row] : [];
      } catch { return []; }
    });
    const reused = await this.#reusedCollectorRecords(value, audit, collector, artifacts);
    const all = new Map<string, DurableEvidenceAuditRecord>();
    for (const row of [...audit.records, ...reused]) {
      const identity = row.source === 'task-command' ? stableJson([row.requirementId, row.behavior, row.case, row.sourceId]) : row.id;
      if (!all.has(identity)) all.set(identity, row);
    }
    const records = validAuditCommandRecords([...all.values()]);
    const previousKey = 'evidence-collection-recorded:' + collector.taskId + ':' + input.reportKey;
    const missing = missingAuditEvidence(audit.requirements, records);
    const previousScope = replaceableEvidenceScope(value, blockedRoutingProjection(this.#ledger, value), audit.basis, collector.evidenceWorkOrder?.parentTask);
    const actions = previousScope && missing.length ? await this.#evidenceBlockerActions(value, { ...audit, records, missing }) : undefined;
    const limit = currentEvidenceRevisionLimit(this.#ledger, value, audit.basis);
    const scope = previousScope && actions ? newEvidenceAuditScope(value, previousScope.origin.task, audit.basis,
      '已复核原取证回执，仍缺签发证据：' + [...new Set(missing.map(row => row.requirementId))].join('、') + '。', actions, input.key, limit) : undefined;
    const replacement = previousScope ? { scopeKey: previousScope.evidenceAuditKey, ...(scope ? { scope } : {}) } : undefined;
    if (!await this.#auditMaterialCurrent(value, audit.basis).catch(() => false)) return invalid();
    return this.#submitAuditEvent(value, input.key, { kind: 'evidence-collection-revalidated', task: input.task, basis: input.basis,
      previousKey, reportKey: input.reportKey, records, missing, ...(replacement ? { replacement } : {}) }, isCurrent);
  }

  async closeEvidenceCollection(ref: DurableInstanceRef, input: DurableCloseEvidenceCollectionInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const invalid = () => fail('evidence-collection-close-invalid', '收口需要当前候选和实际运营回合。');
    if (!value || !audit || !isCurrent() || !sameTask(audit.collector, input.task)) return invalid();
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return invalid();
      if (input.outcome === 'accepted') {
        if (audit.missing.length) return invalid();
        for (const record of audit.records) await this.#verifyAuditRecord(value, audit.basis, record);
      }
      return this.#submitAuditEvent(value, 'evidence-collection-closed:' + input.task.taskId + ':' + input.reportKey,
        { kind: 'evidence-collection-closed', task: input.task, parentTask: input.parentTask, reportKey: input.reportKey,
          outcome: input.outcome, basis: audit.basis }, isCurrent, { task: input.parentTask, originId: input.originId });
    } catch { return invalid(); }
  }

  async acceptMissingEvidence(ref: DurableInstanceRef, input: DurableAcceptMissingEvidenceInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const stale = () => fail('customer-missing-evidence-stale', '本人决定须对应当前候选、签发依据及未验证的具体条目。');
    const value = this.#find(ref);
    if (!value || !isCurrent() || input.provenance?.source !== 'customer' || !hashValid(input.digest) || !this.#owns(value)) return stale();
    const key = 'customer-missing-evidence-accepted:' + input.digest;
    if (!Array.isArray(input.rowIds) || !input.rowIds.length || !input.rowIds.every(hashValid)) return stale();
    const canonical: DurableAcceptMissingEvidenceInput = { requestId: input.requestId, digest: input.digest, generation: input.generation,
      scopeBinding: input.scopeBinding, rowIds: [...input.rowIds].sort(), provenance: { source: 'customer' } };
    const replay = () => {
      const stored = this.#ledger.fact(ref.instanceId, key);
      const prior = stored?.fact.kind === 'capability-event' ? stored.fact.event.input : undefined;
      if (prior?.kind === 'customer-missing-evidence-accepted') return stored && stored.receipt.state !== 'ignored' && equal(prior.decision, canonical)
        ? ok(stored.receipt) : stale();
    };
    const previous = replay();
    if (previous) return previous;
    const audit = evidenceAuditProjection(this.#ledger, value);
    const scope = blockedRoutingProjection(this.#ledger, value);
    const rows = chosenMissingEvidenceRows(audit?.missingEvidenceDecision, canonical);
    if (!audit || !scope || !rows) return stale();
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return stale();
      for (const record of audit.records) await this.#verifyAuditRecord(value, audit.basis, record);
      const missing = missingEvidenceAfterChoice(audit, rows);
      const selected = rows.map(row => ({ ...row, decisionKey: key }));
      const actions = missing.length ? await this.#evidenceBlockerActions(value, { ...audit, missing,
        acceptedMissingEvidence: [...audit.acceptedMissingEvidence ?? [], ...selected] }) : undefined;
      const replacement = actions ? newEvidenceAuditScope(value, scope.origin.task, audit.basis,
        '本人已选择接受部分未验证项。仍待处理：' + [...new Set(missing.map(row => row.requirementId))].join('、') + '。',
        actions, undefined, currentEvidenceRevisionLimit(this.#ledger, value, audit.basis), key) : undefined;
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return stale();
      const admitted = await this.#submitAuditEvent(value, key, { kind: 'customer-missing-evidence-accepted', basis: audit.basis, task: scope.origin.task,
        entry: value.entry, executionId: engineExecutionId(value), decision: canonical, rows, acceptedAt: new Date().toISOString(),
        ...(replacement ? { replacement } : {}) }, isCurrent);
      return admitted.ok || !isCurrent() ? admitted : replay() ?? admitted;
    } catch { return stale(); }
  }

  async recordEvidenceBlocker(ref: DurableInstanceRef, input: DurableEvidenceBlockerInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const audit = value && evidenceAuditProjection(this.#ledger, value);
    const original = value && isCurrent() && this.#ledger.facts(ref.instanceId).findLast(row => row.receipt.state !== 'ignored'
      && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'evidence-audit-blocked'
      && row.fact.event.input.scope.origin.entry === value.entry && row.fact.event.source.originId === input.originId
      && sameTask(row.fact.event.input.scope.origin.task, input.parentTask));
    if (original) return ok(original.receipt);
    if (!value || !audit || audit.route || !isCurrent() || audit.basis.generation !== input.generation || !audit.missing.length)
      return fail('evidence-audit-blocker-stale', '缺当前运营任务或已核实的取证缺项。');
    const reason = audit.missing.map(item => item.requirementId + ' ' + item.reason).join(' ').slice(0, 700);
    const actions = await this.#evidenceBlockerActions(value, audit);
    const limit = currentEvidenceRevisionLimit(this.#ledger, value, audit.basis);
    const scope = newEvidenceAuditScope(value, input.parentTask, audit.basis,
      limit ? '修订额度仍已用尽（16 次）。' + reason : reason, actions, undefined, limit);
    return this.#submitAuditEvent(value, 'evidence-audit-blocked:' + scope.evidenceAuditKey,
      { kind: 'evidence-audit-blocked', basis: audit.basis, task: audit.collector ?? input.parentTask, missing: audit.missing, scope },
      isCurrent, { task: input.parentTask, originId: input.originId });
  }

  async #evidenceFileRework(value: StoredInstance, audit: DurableEvidenceAuditProjection,
    missing: readonly DurableEvidenceAuditProjection['missing'][number][]): Promise<DurableAcceptancePreparationRework | undefined> {
    const aggregate = implementationAggregate(this.#ledger, value);
    if (!aggregate || aggregate.tipOid !== audit.basis.candidateOid) return;
    const items = implementationItems(value, this.#ledger);
    const plan = currentVerificationPlan(this.#ledger, value);
    if (!plan) return;
    const facts = this.listCapabilityEvents(value.ref).filter(row => row.receipt.state !== 'ignored');
    const resumed = new Set(facts.flatMap(({ event }) => event.input.kind === 'blocked-scope-resumed' && event.input.evidenceAction === 'rework'
      ? [event.input.requestId] : []));
    const attempted = new Set(facts.flatMap(({ event }) => {
      const scope = event.input.kind === 'evidence-audit-blocked' ? event.input.scope
        : event.input.kind === 'evidence-revision-limit-exhausted' ? event.input.scope
        : event.input.kind === 'evidence-collection-revalidated' ? event.input.replacement?.scope : undefined;
      return scope && resumed.has(scope.binding.requestId) ? scope.evidenceRework?.paths ?? [] : [];
    }));
    for (const requirement of unverifiedRequirements(audit).map(row => row.requirement).filter(item => item.source === 'candidate-file'
      && missing.some(gap => gap.requirementId === item.id))) {
      for (const path of requirement.paths ?? []) {
        if (!safePath(path) || attempted.has(path)) continue;
        const covering = (root: string) => path === root || root.endsWith('/') && path.startsWith(root);
        const owners = items.filter(item => item.paths.some(covering));
        if (owners.length !== 1) continue;
        const item = owners[0]!;
        if (plan.requirements.some(row => row.stage === 'A11' && row.workItemId === item.id && row.capability === 'module-shell')) continue;
        const accepted = aggregate.entries.find(entry => entry.workItemId === item.id);
        if (!accepted) continue;
        const child = value.graph?.tasks.find(task => task.taskId === accepted.taskId && task.roleId === item.roleId
          && task.outcome === 'accepted' && task.report?.key === accepted.reportKey && task.commitOid === accepted.commitOid
          && task.workOrder && equal(task.workOrder.standard, audit.basis.standard) && task.workOrder.paths.some(covering));
        if (!child?.workOrder || !this.#ledger.effects(value.ref.instanceId).some(effect => effect.intent.kind === 'task-commit'
          && effect.state === 'succeeded' && sameTask(effect.intent.task, child.task) && effect.intent.expected?.branch === audit.basis.branch
          && effect.result?.result?.oid === child.commitOid)) continue;
        const read = (...args: string[]) => gitRead(value.projectRoot, ['--no-optional-locks', ...args]);
        const destination = join(value.projectRoot, path);
        const missingOnDisk = await lstat(destination).then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
        if (!missingOnDisk || await realpath(dirname(destination)).catch(() => undefined) !== dirname(destination)
          || await read('ls-tree', '--full-tree', '-z', audit.basis.candidateOid, '--', ':(literal)' + path)) continue;
        const ignored = await read('check-ignore', '--no-index', '--', path).then(() => true,
          (error: { code?: string | number }) => error.code !== 1);
        if (ignored) continue;
        return { sourceCandidateOid: audit.basis.candidateOid, ownerTask: child.task, workItemId: item.id,
          workOrderDigest: child.workOrder.digest, paths: [path], writeEffectKeys: [],
          inherited: aggregate.entries.filter(entry => entry.workItemId !== item.id), reason: requirement.id + ' 缺候选中已签发的文件 ' + path + '。' };
      }
    }
  }

  async #evidenceBlockerActions(value: StoredInstance, audit: DurableEvidenceAuditProjection): Promise<Pick<DurableBlockedRoutingProjection, 'evidenceRoute' | 'evidenceCompromise' | 'evidenceRework'>> {
    const limit = currentEvidenceRevisionLimit(this.#ledger, value, audit.basis);
    const review = activeAssessmentRetry(this.#ledger, value);
    if (!limit && review?.kind === 'scope' && review.scopeRevision && sameAuditBasis(review.basis, audit.basis)) {
      const revision = await this.#assessmentScopeRevision(value, audit, review.scopeRevision.requirementIds);
      return equal(revision, review.scopeRevision) ? { evidenceCompromise: review.scopeRevision } : {};
    }
    const collector = value.graph?.tasks.find(task => audit.collector && sameTask(task.task, audit.collector));
    if (!audit.collectorRoleId || !collector?.report || audit.legacy) return {};
    const missing = new Set(audit.missing.map(item => item.requirementId));
    const artifacts: DurableEvidenceCollectionArtifact[] = [];
    const verified: DurableEvidenceAuditRecord[] = [];
    const currentFacts = this.#ledger.facts(value.ref.instanceId).flatMap(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
      ? [{ key: row.fact.key, state: row.receipt.state, event: row.fact.event.input }] : []);
    const operations = activeAction(value) === 'operations-implementation';
    const scopes = currentFacts.flatMap(({ event }) => {
      const scope = event.kind === 'evidence-audit-blocked' ? event.scope
        : event.kind === 'evidence-revision-limit-exhausted' ? event.scope
        : event.kind === 'evidence-collection-revalidated' ? event.replacement?.scope : undefined;
      return scope && 'basis' in event && sameAuditBasis(event.basis, audit.basis)
        && currentFacts.some(row => row.event.kind === 'blocked-scope-resumed' && row.event.evidenceAction === 'route'
          && row.event.requestId === scope.binding.requestId && (!operations || row.state === 'consumed')) ? [scope] : [];
    });
    const attempted = new Set(operations ? scopes.filter(scope => scope.origin.entry === value.entry
      && scope.origin.stepId === value.stepId && scope.origin.attempt === value.attempt)
      .flatMap(scope => scope.evidenceRoute?.artifacts.map(artifact => stableJson(artifact)) ?? []) : []);
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return {};
      const recorded = runtimeReportFromEvidence(this.#ledger, value, collector.report.evidence);
      if (!recorded || typeof recorded.at !== 'string') return {};
      for (const requirement of unverifiedRequirements(audit).map(row => row.requirement).filter(item => missing.has(item.id))) {
        const proposed: DurableEvidenceCollectionArtifact[] = requirement.source === 'candidate-file' ? (requirement.paths ?? []).map(path => ({
          requirementId: requirement.id, path, source: 'candidate-file',
        })) : requirement.source === 'task-command' ? this.#implementationAuditReceipts(value, audit)
          .filter(row => row.requirementId === requirement.id && row.behavior === requirement.behavior)
          .map(({ requirementId, receiptId, case: name, behavior }) => ({
            requirementId, path: '', source: 'task-command' as const, receiptId, case: name, ...(behavior === undefined ? {} : { behavior }),
          })) : [];
        for (const artifact of proposed) {
          if (attempted.has(stableJson(artifact))) continue;
          if (operations && artifact.source === 'candidate-file' && audit.records.some(row => row.source === 'candidate-file'
            && row.requirementId === artifact.requirementId && row.artifact?.path === artifact.path)) continue;
          const record = await this.#recordAuditArtifact(value, audit, artifact, recorded.at).catch(() => undefined);
          if (record && record.outcome !== 'failed') { artifacts.push(artifact); verified.push(record); }
        }
      }
      const unique = [...new Map(artifacts.map(artifact => [stableJson(artifact), artifact])).values()];
      const unresolved = missingEvidenceAfterChoice({ ...audit, records: [...audit.records, ...verified] }, []);
      const evidenceRoute = unique.length && (operations || !unresolved.length)
        && !scopes.some(scope => equal(scope.evidenceRoute?.artifacts, unique))
        ? { roleId: audit.collectorRoleId, artifacts: unique, fromGeneration: audit.basis.generation } : undefined;
      const evidenceRework = operations ? await this.#evidenceFileRework(value, audit, unresolved).catch(() => undefined) : undefined;
      const available = { ...(evidenceRoute ? { evidenceRoute } : {}), ...(evidenceRework ? { evidenceRework } : {}) };
      if (limit) return available;
      const standardOwner = value.graph?.flowId
        ? documentRevisionOwner(audit.basis.standard.path, value.graph.flowId, value.graph.expectedRoles ?? []) : undefined;
      const standard = value.graph?.tasks.find(task => task.outcome === 'accepted' && task.task.stage === 'A12a' && task.roleId === 'verifier'
        && task.documents?.some(document => equal(document, audit.basis.standard)));
      const reviewItems = evidenceRoute ? unresolved : audit.missing;
      if (!reviewItems.length || standardOwner?.kind !== 'criteria' || !standard || !documentRevisionEnabled(value)) return available;
      if (operations) {
        const parent = value.graph?.tasks.find(task => task.stepId === value.stepId && task.attempt === value.attempt
          && task.capability === 'operations-implementation' && !task.workItemId && !task.evidenceWorkOrder
          && !task.outcome && collector.evidenceWorkOrder && sameTask(task.task, collector.evidenceWorkOrder.parentTask));
        const proof = value.graph?.proofs['standard-open'];
        const closure = proof ? this.#ledger.fact(value.ref.instanceId, proof) : undefined;
        const signed = closure?.receipt.state === 'consumed' && closure.fact.kind === 'capability-event' ? closure.fact.event : undefined;
        if (!parent || signed?.input.kind !== 'task-closed' || signed.input.outcome !== 'accepted' || signed.flowId !== value.graph?.flowId
          || !sameTask(signed.input.task, standard.task) || !signed.input.documents?.some(ref =>
            equal(effectiveRevisionEvidence(value, ref), audit.basis.standard))) return available;
        const paths = new Set<string>();
        const production = implementationItems(value, this.#ledger);
        const reasons = reviewItems.map(item => {
          const signedPaths = new Set(audit.requirements.filter(requirement => requirement.id === item.requirementId
            && requirement.source === 'candidate-file').flatMap(requirement => requirement.paths ?? []));
          const notes = [...signedPaths].map(path => {
            paths.add(path);
            const owners = [...new Set(production.filter(work => work.paths.some(root => path === root || root.endsWith('/') && path.startsWith(root)))
              .map(work => work.roleId))];
            return owners.length === 1 ? '签发路径「' + path + '」的现有获批实现属主为 ' + owners[0] + '。'
              : owners.length > 1 ? '签发路径「' + path + '」的获批实现属主不唯一。'
                : '签发路径「' + path + '」不在现有获批候选写域，原取证工单的非 Git 写域无法补入候选。';
          });
          return { requirementId: item.requirementId, reason: [item.reason, ...notes].join(' ') };
        });
        return { ...available, evidenceCompromise: { requirementIds: reviewItems.map(item => item.requirementId),
          paths: [...paths].sort(), reviewOnly: true, reasons } };
      }
      const compromisePaths = new Set<string>();
      for (const missing of reviewItems) {
        const proposed = audit.requirements.filter(requirement => requirement.id === missing.requirementId).flatMap(requirement => requirement.paths ?? []);
        if (!proposed.length) return {};
        for (const path of new Set(proposed)) {
          const bytes = await readCandidateBlob(value.projectRoot, audit.basis.candidateOid, path, MaxEvidenceBytes);
          await this.#capture(value, { path, sha256: digest(bytes) });
          compromisePaths.add(path);
        }
      }
      return { evidenceCompromise: { requirementIds: reviewItems.map(item => item.requirementId), paths: [...compromisePaths] } };
    } catch { return {}; }
  }

  async #assessmentScopeRevision(value: StoredInstance, audit: DurableEvidenceAuditProjection,
    requirementIds: readonly string[]): Promise<DurableAssessmentDisposition['scopeRevision']> {
    if (value.definition.schema === 2 && value.definition.executionContract) return;
    const targets = requirementIds.map(id => audit.requirements.filter(row => row.id === id).flatMap(row => row.paths ?? []));
    if (!requirementIds.length || targets.some(paths => !paths.length) || !value.graph?.flowId
      || documentRevisionOwner(audit.basis.standard.path, value.graph.flowId, value.graph.expectedRoles ?? [])?.kind !== 'criteria') return;
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return;
      const paths = [...new Set(targets.flat())].sort();
      for (const path of paths) {
        const bytes = await readCandidateBlob(value.projectRoot, audit.basis.candidateOid, path, MaxEvidenceBytes);
        await this.#capture(value, { path, sha256: digest(bytes) });
      }
      return { requirementIds, paths };
    } catch { return; }
  }

  async prepareEvidenceAudit(ref: DurableInstanceRef,
    options?: { verifiedLegacyFailure: true }): Promise<DurableResult<DurableEvidenceAuditProjection | undefined>> {
    const value = this.#find(ref);
    if (!value) return fail('workflow-not-found', '证据核验缺当前实例。');
    const current = evidenceAuditProjection(this.#ledger, value);
    const action = activeAction(value);
    if (current?.state === 'collecting' && !current.collector && value.definition.schema === 2 && value.definition.executionContract
      && !executionContractHasCollector(this.#ledger, value) && value.graph?.flowId && value.engine === 'healthy' && this.#owns(value)) {
      const key = executionContractEvidenceKey(current.basis);
      if (this.#ledger.fact(ref.instanceId, key)) return ok(current);
      try {
        if (!await this.#auditMaterialCurrent(value, current.basis)) return ok(current);
        const records = new Map<string, DurableEvidenceAuditRecord>();
        const at = new Date().toISOString();
        for (const requirement of current.requirements) {
          if (requirement.source === 'candidate-commit') {
            const sourceId = current.basis.candidateOid;
            const id = digest(stableJson([current.basis, requirement.id, sourceId]));
            records.set(id, { id, requirementId: requirement.id, source: 'candidate-commit', sourceId, observedAt: at, outcome: 'recorded' });
          } else if (requirement.source === 'candidate-file') {
            for (const path of requirement.paths ?? []) {
              try {
                const result = await this.#recordAuditArtifact(value, current, { requirementId: requirement.id, source: 'candidate-file', path }, at);
                if (result) records.set(result.id, result);
              } catch { /* A missing or changed candidate file remains an unmet signed requirement. */ }
            }
          }
        }
        const sameCandidate = () => {
          const live = this.#find(ref);
          return !!live && this.#owns(live) && live.entry === value.entry && live.engine === 'healthy'
            && equal(evidenceAuditProjection(this.#ledger, live)?.basis, current.basis);
        };
        const registered = await this.#recordExecutionContract(value, key, { kind: 'execution-contract-evidence-recorded',
          basis: current.basis, records: [...records.values()] }, sameCandidate,
        { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId });
        return registered.ok ? ok(evidenceAuditProjection(this.#ledger, this.#find(ref)!)) : registered;
      } catch (error) { return fail('execution-contract-evidence-stale', message(error)); }
    }
    if (current?.state === 'blocked' && !current.legacy) {
      const scope = blockedRoutingProjection(this.#ledger, value);
      if (pendingMissingEvidenceDecision(this.#ledger, value, scope)) return ok(current);
      const revisionLimit = revisionLimitContext(this.#ledger, value, current, scope);
      if (revisionLimit) {
        await this.#prepareRevisionLimit(value, current, revisionLimit);
        const live = this.#find(ref);
        return ok(live ? evidenceAuditProjection(this.#ledger, live) : current);
      }
      if (!scope?.evidenceAuditKey || scope.evidenceReverificationKey || scope.revisionLimitExhausted || scope.decision && scope.decision.option !== 'wait') return ok(current);
      const actions = await this.#evidenceBlockerActions(value, current);
      if (equal(actions.evidenceRoute, scope.evidenceRoute) && equal(actions.evidenceCompromise, scope.evidenceCompromise)
        && equal(actions.evidenceRework, scope.evidenceRework)) return ok(current);
      const basis = { ...current.basis, generation: current.basis.generation + 1 };
      if (actions.evidenceRoute) actions.evidenceRoute = { ...actions.evidenceRoute, fromGeneration: basis.generation };
      const update = newEvidenceAuditScope(value, scope.origin.task, basis, scope.reason, actions);
      const stored = await this.#submitAuditEvent(value, 'evidence-audit-blocked:' + update.evidenceAuditKey,
        { kind: 'evidence-audit-blocked', basis, task: scope.origin.task, scope: update, missing: current.missing, observation: true },
        () => { const live = this.#find(ref); return !!live && blockedRoutingProjection(this.#ledger, live)?.binding.digest === scope.binding.digest; });
      const live = this.#find(ref);
      if (live && (stored.ok || blockedRoutingProjection(this.#ledger, live)?.binding.requestId === update.binding.requestId))
        return ok(evidenceAuditProjection(this.#ledger, live));
      return stored.ok ? ok(current) : stored;
    }
    if (current || evidenceAuditConfiguration(value) || value.status !== 'waiting') return ok(current);
    if (action === 'operations-environment-recovery' || action === 'open-environment-recovery') {
      const recovery = recoveryProjection(this.#ledger, value);
      if (!recovery?.basis || !recovery.missing) return ok(undefined);
      const settled = this.#ledger.facts(ref.instanceId).some(row => row.receipt.state !== 'ignored' && row.fact.stepId === value.stepId
        && row.fact.attempt === value.attempt && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'environment-recovery-settled');
      if (settled) return ok(undefined);
      const task = recovery.childTask ?? recovery.parentTask ?? recovery.basis.assessmentTask;
      const basis = { candidateOid: recovery.basis.candidateOid, branch: recovery.basis.branch, standard: recovery.basis.criteria,
        generation: 1, approvalDigest: scopeGovernanceDigest(value) };
      const reason = '旧冻结验收缺原恢复和实操回执，旧独立验收执行入口已退役。';
      const scope = newEvidenceAuditScope(value, task, basis, reason);
      const stored = await this.#submitAuditEvent(value, 'evidence-audit-blocked:' + scope.evidenceAuditKey, { kind: 'evidence-audit-blocked',
        basis, task, scope, missing: [{ requirementId: 'legacy-environment', reason }], legacy: true }, () => true);
      const live = this.#find(ref);
      return stored.ok && live ? ok(evidenceAuditProjection(this.#ledger, live)) : stored.ok ? ok(undefined) : stored;
    }
    if (action !== 'independent-assessment') return ok(undefined);
    const workspace = acceptanceWorkspaceProjection(this.#ledger, value);
    const plan = currentVerificationPlan(this.#ledger, value);
    const required = plan?.requirements.filter(requirement => requirement.stage === 'A12b' && requirement.capability.startsWith('workspace-')) ?? [];
    if (!workspace || !required.length && !workspaceWasPrepared(this.#ledger, value, workspace.basis.assessmentTask.taskId)) return ok(undefined);
    const assessment = value.graph?.tasks.find(task => sameTask(task.task, workspace.basis.assessmentTask));
    const historicalCaptures = assessment?.report && workspace.closeReceipt && workspace.binding?.browserEvidenceSource === 'application-browser'
      && this.#ledger.effects(ref.instanceId).filter(effect => effect.intent.kind === 'acceptance-workspace-browser-capture'
        && effect.state === 'succeeded' && sameTask(effect.intent.task, assessment.task)
        && effect.intent.expected?.runReceiptId === workspace.runReceiptId);
    const browserReady = workspace.browserEvidence
      ? required.every(req => req.capability !== 'workspace-browser' || workspace.browserEvidence?.checks.includes(req.id))
      : Array.isArray(historicalCaptures) && historicalCaptures.length > 0;
    const needsBrowser = workspace.binding?.requiresBrowserEvidence === true || required.some(req => req.capability === 'workspace-browser');
    const complete = !options?.verifiedLegacyFailure && workspace.receipt && workspace.closeReceipt && (!needsBrowser || browserReady)
      && required.every(req => req.capability !== 'workspace-build' || workspace.receipt?.kind === 'acceptance-workspace-run');
    const basis = { candidateOid: workspace.basis.candidateOid, branch: workspace.basis.branch, standard: workspace.basis.criteria,
      generation: 1, approvalDigest: scopeGovernanceDigest(value) };
    if (complete) {
      try {
        if (await this.#auditMaterialCurrent(value, basis)) {
          await Promise.all((workspace.browserEvidence?.artifacts ?? []).map(artifact => this.#capture(value, artifact)));
          return ok(undefined);
        }
      } catch { /* Preserve known facts and expose the unavailable historical prerequisites. */ }
    }
    const task = workspace.basis.assessmentTask;
    const reason = '旧冻结验收所需的实际执行、关闭、来源或原件无法完整复核。旧执行入口已退役。';
    const missing = (required.length ? [...new Set(required.map(req => req.id))] : ['legacy-workspace']).map(requirementId => ({ requirementId, reason }));
    const scope = newEvidenceAuditScope(value, task, basis, reason);
    const stored = await this.#submitAuditEvent(value, 'evidence-audit-blocked:' + scope.evidenceAuditKey,
      { kind: 'evidence-audit-blocked', basis, task, scope, missing, legacy: true }, () => true);
    const live = this.#find(ref);
    return stored.ok && live ? ok(evidenceAuditProjection(this.#ledger, live)) : stored.ok ? ok(undefined) : stored;
  }

  async #prepareRevisionLimit(value: StoredInstance, audit: DurableEvidenceAuditProjection, context: NonNullable<ReturnType<typeof revisionLimitContext>>): Promise<void> {
    const id = value.ref.instanceId;
    if (this.#ledger.fact(id, context.key)) return;
    const { proof } = context;
    if (!(RUNTIME_KINDS as readonly string[]).includes(proof.runtime)) return;
    try {
      const role = createRuntimeSessionStore({ projectRoot: value.projectRoot, roleId: proof.task.roleId, runtime: proof.runtime as RuntimeKind });
      const [{ reports }, replay] = await Promise.all([role.readReports!(), role.readReplay()]);
      const exact = (row: NonNullable<typeof replay[number]['event']>) => row.roleId === proof.task.roleId && row.runtime === proof.runtime && row.turnId === proof.turnId;
      const settled = replay.findLastIndex(row => row.event?.kind === 'settled' && exact(row.event));
      if (settled === -1) return;
      const report = reports.find(row => row.origin === 'submitted-report' && row.status === 'blocked' && row.taskId === proof.task.taskId
        && row.source.roleId === proof.task.roleId && row.source.runtime === proof.runtime && row.source.turnId === proof.turnId);
      if (!report || !await this.#auditMaterialCurrent(value, audit.basis)) return;
      const refused = this.#ledger.fact(id, context.refusedKey);
      const source = refused?.receipt.state !== 'ignored' && refused?.fact.kind === 'capability-event'
        && refused.fact.event.input.kind === 'document-revision-limit-refused' ? 'request-limit' : 'historical-limit';
      if (source === 'historical-limit' && !replay.slice(0, settled).some(row => {
        const event = row.event;
        if (event?.kind !== 'denied' || !exact(event)) return false;
        const detail = event.detail as { phase?: string; toolName?: string; ok?: boolean; display?: { resultText?: { text?: string } } } | undefined;
        return detail?.phase === 'result' && detail.toolName === 'request_document_revision' && detail.ok === false
          && detail.display?.resultText?.text === 'request_document_revision：document-revision-limit · 工作流修订次数已达到限制。';
      })) return;
      const info = { key: context.key, previousRequestId: proof.previous.requestId, limit: 16 as const };
      const actions = await this.#evidenceBlockerActions(value, audit);
      const reason = '本次 A11 修订额度已用尽（16 次）。仍缺签发证据：' + [...new Set(audit.missing.map(row => row.requirementId))].join('、') + '。';
      const next = newEvidenceAuditScope(value, proof.task, proof.basis, reason, actions, undefined, info);
      const bytes = Buffer.from(stableJson({ report }));
      const sha256 = digest(bytes);
      const evidence = { path: 'ans-evidence/' + sha256, sha256 };
      await this.#submitAuditEvent(value, context.key, { kind: 'evidence-revision-limit-exhausted', ...proof, report: evidence,
        scope: next, missing: audit.missing, source, ...(context.replaces ? { replaces: context.replaces } : {}) }, () => true, undefined, { ref: evidence, bytes });
    } catch { /* The original blocker remains current if the role or signed material cannot be verified. */ }
  }

  async #acceptancePreparationMaterials(value: StoredInstance,
    basis: DurableAcceptancePreparationInput['basis']): Promise<DurableAcceptancePreparationObservation['materials']> {
    const architecture = acceptancePreparationArchitecture(this.#ledger, value);
    return Promise.all((architecture ? [basis.criteria, architecture] : [basis.criteria]).map(async ref => {
      const path = join(value.projectRoot, ref.path);
      try {
        if (!(await lstat(path)).isFile() || relative(path, await realpath(path)))
          return { ref, state: 'unreadable' as const };
      } catch (error) {
        return { ref, state: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' as const : 'unreadable' as const };
      }
      const actual = await this.#a11StandardObservation(value, ref);
      return { ref, state: actual.standardState, ...(actual.observedStandardSha256 ? { observedSha256: actual.observedStandardSha256 } : {}) };
    }));
  }

  async #acceptancePreparationCandidate(value: StoredInstance, basis: DurableAcceptancePreparationInput['basis']):
    Promise<Extract<DurableAcceptancePreparationResult, { candidate: unknown }>['candidate']> {
    const read = (...args: string[]) => gitRead(value.projectRoot, ['--no-optional-locks', ...args]).catch(() => undefined);
    const [oid, branch] = await Promise.all([read('rev-parse', '--verify', 'HEAD'), read('symbolic-ref', '--short', 'HEAD')]);
    const fields = { ...(oid && oidValid(oid) ? { oid } : {}), ...(branch && validKey(branch) ? { branch } : {}) };
    if (!oid || !branch) return { state: 'unreadable', ...fields };
    if (oid !== basis.candidateOid || branch !== basis.branch) return { state: 'changed', ...fields };
    const verified = await this.#verifyImplementationGit(value, basis.candidateOid).catch(() => undefined);
    return { state: verified?.ok ? 'verified' : verified ? 'changed' : 'unreadable', ...fields };
  }

  async #acceptancePreparationPaths(value: StoredInstance, input: DurableAcceptancePreparationInput,
    materials: DurableAcceptancePreparationObservation['materials']): Promise<DurableAcceptancePreparationPath[]> {
    const result = input.result;
    if (!isPreparationBlocker(result) || !result.paths?.length) return [];
    const architecture = materials.find(material => material.ref.path.startsWith('docs/contracts/') && material.state === 'verified');
    const declared = architecture ? await this.#capture(value, architecture.ref).then(item =>
      [...item.bytes.toString('utf8').matchAll(/\x60([a-zA-Z0-9_][a-zA-Z0-9_./-]*)\x60/g)].map(match => match[1])) : [];
    const verified: DurableAcceptancePreparationPath[] = [];
    for (const proposed of result.paths) {
      const material = materials.find(item => item.ref.path === proposed.path);
      if (material) {
        verified.push({ path: proposed.path, state: material.state === 'missing' ? 'missing' : material.state === 'unreadable' ? 'unverified' : 'present' });
        continue;
      }
      try {
        const entry = await gitRead(value.projectRoot, ['ls-tree', '-z', '--full-tree', input.basis.candidateOid, '--', ':(literal)' + proposed.path]);
        if (/^100(?:644|755) blob [a-f0-9]{40,64}\t/.test(entry) && entry.endsWith('\0')) verified.push({ path: proposed.path, state: 'present' });
        else if (!entry && declared.includes(proposed.path)) verified.push({ path: proposed.path, state: 'missing' });
        else if (declared.includes(proposed.path)) verified.push({ path: proposed.path, state: 'unverified' });
      } catch {
        if (declared.includes(proposed.path)) verified.push({ path: proposed.path, state: 'unverified' });
      }
    }
    return verified.sort((a, b) => a.path.localeCompare(b.path));
  }

  async #acceptancePreparationRepair(value: StoredInstance, input: DurableAcceptancePreparationInput,
    result: DurableAcceptancePreparationResult): Promise<DurableAcceptancePreparationRework | undefined> {
    const retry = acceptancePreparationReworkStep(value);
    if (!retry || (value.visits[retry.id] ?? 0) >= retry.maxVisits || result.kind !== 'candidate-defect'
      || result.stage !== 'entry' || result.code !== 'static-entry-rejected' || result.candidate.state !== 'verified'
      || !result.paths?.length || result.paths.some(path => path.state !== 'present'
        || /^(?:docs\/(?:product|intents|proposals|contracts|scheduling|quality|acceptance|verification)\/)/.test(path.path))) return;
    if (this.#ledger.effects(value.ref.instanceId).some(effect => (effect.intent.kind === 'model-send' || effect.intent.kind === 'dispatch')
      && !effect.intent.key.startsWith(blockedScopeReplyModelPrefix)
      && sameTask(effect.intent.task, input.basis.assessmentTask) && effect.state !== 'not-started')) return;
    return this.#originalAssessmentOwnerRepair(value, input.basis.candidateOid, input.basis.branch, input.basis.criteria,
      result.paths.map(path => path.path), result.reason);
  }

  async #originalAssessmentOwnerRepair(value: StoredInstance, candidate: string, branch: string, criteria: DurableEvidenceRef,
    paths: readonly string[], reason: string): Promise<DurableAcceptancePreparationRework | undefined> {
    const prior = value.graph?.tasks.findLast(task => task.capability === 'operations-implementation' && task.state === 'accepted'
      && task.aggregate?.tipOid === candidate);
    if (!prior?.aggregate || !value.implementation) return;
    const items = implementationItems(value, this.#ledger);
    const slot = (path: string, scope: readonly string[]) => scope.some(root => path === root || root.endsWith('/') && path.startsWith(root));
    const owners = paths.map(path => items.filter(item => slot(path, item.paths)));
    const item = owners[0]?.[0];
    if (!item || !owners.every(matches => matches.length === 1 && matches[0]!.id === item.id)) return;
    const previous = prior.aggregate.entries.find(entry => entry.workItemId === item.id);
    const child = previous && value.graph?.tasks.find(task => task.taskId === previous.taskId && task.report?.key === previous.reportKey
      && task.workItemId === item.id && task.roleId === item.roleId && task.state === 'accepted' && task.commitOid === previous.commitOid);
    const order = child?.workOrder;
    if (!child || !order || !sameTask(child.task, order.task) || !equal(order.standard, criteria)
      || !paths.every(path => slot(path, order.paths))) return;
    const closed = this.#ledger.facts(value.ref.instanceId).some(row => row.receipt.state === 'consumed' && row.fact.kind === 'capability-event'
      && row.fact.event.input.kind === 'task-closed' && row.fact.event.input.outcome === 'accepted'
      && sameTask(row.fact.event.input.task, child.task) && row.fact.event.input.reportKey === previous.reportKey
      && row.fact.event.input.tipOid === previous.commitOid);
    if (!closed || !(await this.#verifyImplementationAuthority(value)).ok) return;
    const effects = this.#ledger.effects(value.ref.instanceId);
    const commit = effects.find(effect => effect.intent.kind === 'task-commit' && effect.state === 'succeeded'
      && sameTask(effect.intent.task, child.task) && effect.result?.result?.oid === child.commitOid
      && effect.intent.expected?.branch === (child.contractWorktree?.branch ?? branch) && effect.intent.expected.head === child.baseOid);
    if (!commit) return;
    const writeEffectKeys: string[] = [];
    for (const path of paths) {
      const write = effects.slice(0, effects.indexOf(commit)).findLast(effect => effect.state === 'succeeded'
        && effect.intent.kind === 'task-write' && effect.intent.key.startsWith('file:') && sameTask(effect.intent.task, child.task)
        && equal(effect.intent.expected?.paths, [path]) && ['write', 'edit'].includes(String(effect.intent.expected?.operation)));
      const sha256 = write?.intent.expected?.contentSha256;
      if (!write || typeof sha256 !== 'string' || !hashValid(sha256)) return;
      const actual = await this.#capture(value, { path, sha256 }).catch(() => undefined);
      const diff = await gitRead(value.projectRoot, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z',
        child.commitOid!, candidate, '--', ':(literal)' + path]);
      if (!actual || diff) return;
      writeEffectKeys.push(write.intent.key);
    }
    return { sourceCandidateOid: candidate, ownerTask: child.task, workItemId: item.id, workOrderDigest: order.digest, paths, writeEffectKeys,
      inherited: prior.aggregate.entries.filter(entry => entry.workItemId !== item.id), reason };
  }

  async recordAcceptancePreparation(ref: DurableInstanceRef, input: DurableAcceptancePreparationInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableAcceptancePreparationObservation>> {
    const invalid = () => fail('acceptance-preparation-observation-invalid', '准备结果未匹配当前实际候选、工作区和签发依据。');
    const value = this.#find(ref);
    const workspace = value && acceptanceWorkspaceProjection(this.#ledger, value);
    if (!value || !workspace?.preparationGate || !isCurrent() || value.engine !== 'healthy' || workspace.prepareKey !== input.prepareKey
      || !equal(input.basis, workspace.basis) || !input.result || !['prepared', 'not-applicable', 'candidate-defect', 'material-conflict', 'unavailable']
        .includes(input.result.kind)) return invalid();
    const previous = workspace.preparation;
    if (['stop', 'rework'].includes(blockedRoutingProjection(this.#ledger, value)?.decision?.option ?? '')) return invalid();
    const observed = input.result;
    if (isPreparationBlocker(observed) && (!/^[a-z][a-z0-9-]{0,95}$/.test(observed.code) || !validKey(observed.reason)
      || /(?:\b[A-Za-z]:[\\/]|(?:\s|^)[\\/])/.test(observed.reason.trim())
      || !['candidate', 'materials', 'entry', 'registration', 'workspace', 'reconciliation'].includes(observed.stage)
      || observed.paths && (!Array.isArray(observed.paths) || observed.paths.length > 24 || !observed.paths.every(path => path && safePath(path.path))
        || new Set(observed.paths.map(path => path.path)).size !== observed.paths.length))) return invalid();
    try {
      const effect = acceptancePreparationEffectIdentity(this.#ledger.effect(ref.instanceId, input.prepareKey));
      const materials = await this.#acceptancePreparationMaterials(value, input.basis);
      const candidate = await this.#acceptancePreparationCandidate(value, input.basis);
      const conflicts = materials.some(material => material.state !== 'verified');
      const approved = currentProposalDecision(this.#ledger, value);
      const criteria = !conflicts && approved ? await this.#capture(value, input.basis.criteria) : undefined;
      const mismatch = !!(approved && criteria && !this.#reviewMatchesProposal(criteria.bytes.toString('utf8'), approved));
      let result: DurableAcceptancePreparationResult = observed;
      if (conflicts || mismatch) {
        result = { kind: 'material-conflict', stage: 'materials', code: conflicts ? 'workspace-signed-material-changed' : 'workspace-standard-proposal-mismatch',
          candidate, reason: conflicts ? '当前签发标准或批准架构缺失、漂移或暂不可读。' : '当期标准与已批准的 A6 定案不符。',
          paths: materials.filter(material => conflicts ? material.state !== 'verified' : equal(material.ref, input.basis.criteria))
            .map(material => ({ path: material.ref.path, state: material.state === 'missing' ? 'missing' : material.state === 'unreadable' ? 'unverified' : 'present' })) };
      } else if (candidate.state !== 'verified') {
        result = { kind: 'unavailable', stage: 'candidate', code: 'workspace-candidate-unverified', candidate,
          reason: '当前 Git 分支、提交或已跟踪工作区无法匹配原候选。' };
      } else if (observed.kind === 'prepared') {
        if (!hashValid(observed.receiptId) || !workspace.binding || effect?.state !== 'succeeded' || effect.receiptId !== observed.receiptId) return invalid();
      } else if (observed.kind === 'not-applicable') {
        const plan = currentVerificationPlan(this.#ledger, value);
        const selectedBrowser = Object.entries(approved?.values ?? {}).some(([field, selection]) =>
          /^(?:runtime-?|delivery-?)?platform$/i.test(field) && typeof selection === 'string' && /^(?:desktop-)?static-browser(?:-file|-http)?$/.test(selection));
        if (observed.authority !== 'no-workspace-required' || !plan || !equal(plan.standard, input.basis.criteria)
          || selectedBrowser || plan.requirements.some(row => row.stage === 'A12b' && row.capability.startsWith('workspace-'))
          || effect && effect.state !== 'not-started') return invalid();
      } else {
        const paths = await this.#acceptancePreparationPaths(value, input, materials);
        result = { ...observed, candidate, paths };
      }
      const rework = observed.kind === 'candidate-defect' && result.kind === 'candidate-defect'
        && observed.paths?.length === result.paths?.length ? await this.#acceptancePreparationRepair(value, input, result) : undefined;
      const details = { prepareKey: input.prepareKey, basis: input.basis, result, entry: value.entry,
        governanceDigest: scopeGovernanceDigest(value), materials, ...(effect ? { effect } : {}),
        ...(rework ? { rework, action: 'rework' as const } : {}) };
      const observationDigest = digest(stableJson([ref, { ...details,
        result: isPreparationBlocker(result) ? { ...result, reason: undefined } : result,
        rework: rework ? { ...rework, reason: undefined } : undefined }]));
      if (previous?.digest === observationDigest && this.#scopeCurrent(value, this.#find(ref), isCurrent)
        && acceptancePreparationObservation(this.#ledger, this.#find(ref)!)?.generation === previous.generation) return ok(previous);
      return this.#saveAcceptancePreparation(value, { ...details, digest: observationDigest, generation: (previous?.generation ?? 0) + 1 }, isCurrent);
    } catch { return invalid(); }
  }

  async #saveAcceptancePreparation(value: StoredInstance, observation: DurableAcceptancePreparationObservation,
    isCurrent: () => boolean): Promise<DurableResult<DurableAcceptancePreparationObservation>> {
    const key = 'acceptance-preparation-observed:' + observation.prepareKey + ':' + observation.generation;
    const saved = await this.#submitScope(value, key, { kind: 'acceptance-preparation-observed', observation }, isCurrent);
    return saved.ok ? ok(observation) : saved;
  }

  async requestAcceptancePreparationStop(ref: DurableInstanceRef, prepareKey: string,
    isCurrent: () => boolean): Promise<DurableResult<DurableAcceptancePreparationObservation>> {
    const value = this.#find(ref);
    const observation = value && acceptancePreparationObservation(this.#ledger, value);
    const scope = value && blockedRoutingProjection(this.#ledger, value);
    if (!value || !isCurrent() || !observation || observation.prepareKey !== prepareKey
      || scope?.a12bPrepareKey !== prepareKey || scope.decision?.option !== 'wait' && !observation.confirmation)
      return fail('workflow-blocked-scope-stale', '当前准备阻塞不在已选等待状态。');
    if (observation.confirmation && !scope.decision) return ok(observation);
    return this.#saveAcceptancePreparation(value, { ...observation, generation: observation.generation + 1, confirmation: 'stop' }, isCurrent);
  }

  async recordAssessmentDisposition(ref: DurableInstanceRef,
    input: { task: DurableTaskBinding; reportKey: string; reportDocument: DurableEvidenceRef },
    isCurrent: () => boolean): Promise<DurableResult<DurableAssessmentDisposition>> {
    const value = this.#find(ref);
    const invalid = () => fail('assessment-disposition-unverified', '未核对当期质检任务、报告写入回执及候选。');
    if (!value || !assessmentDispositionEnabled(value) || !isCurrent()) return invalid();
    const prior = assessmentDispositionProjection(this.#ledger, value);
    if (prior && sameTask(prior.task, input.task)) return prior.reportKey === input.reportKey
      && equal(prior.reportDocument, input.reportDocument) ? ok(prior) : invalid();
    if (activeAction(value) !== 'independent-assessment' || !this.#scopeCurrent(value, value, isCurrent)) return invalid();
    const task = value.graph?.tasks.find(row => sameTask(row.task, input.task));
    const audit = evidenceAuditProjection(this.#ledger, value);
    if (!task?.report || task.state !== 'reported' || task.capability !== 'independent-assessment'
      || task.stepId !== value.stepId || task.attempt !== value.attempt || task.report.key !== input.reportKey
      || task.reviewWritePath !== input.reportDocument.path || !audit || !sameTask(audit.auditTask, task.task)) return invalid();
    const report = runtimeReportFromEvidence(this.#ledger, value, task.report.evidence);
    const model = this.#ledger.effect(ref.instanceId, 'model:' + task.taskId);
    if (report?.status !== 'blocked' || report.origin !== 'submitted-report' || model?.state !== 'succeeded'
      || report.source.turnId !== model.result?.result?.turnId
      || model.intent.expected?.evidenceAuditGeneration !== String(audit.basis.generation)
      || !this.#ledger.effects(ref.instanceId).some(effect => effect.intent.kind === 'task-write' && effect.state === 'succeeded'
        && sameTask(effect.intent.task, task.task) && equal(effect.intent.expected?.paths, [input.reportDocument.path])
        && effect.intent.expected?.contentSha256 === input.reportDocument.sha256)) return invalid();
    try {
      const document = await this.#capture(value, input.reportDocument);
      const content = document.bytes.toString('utf8');
      const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
      const parsed = header && parseDocument(header[1]!, { uniqueKeys: true });
      const verdict = parsed && !parsed.errors.length ? parsed.toJS({ maxAliasCount: 0 }) : undefined;
      const decision = currentProposalDecision(this.#ledger, value);
      if (!verdict || !['blocked', 'rework'].includes(verdict.outcome) || verdict.candidateOid !== audit.basis.candidateOid
        || decision && !this.#reviewMatchesProposal(content, decision)) return invalid();
      const key = digest(stableJson([ref, value.entry, input, audit.basis]));
      const reason = report.summary.text.replace(/\s+/g, ' ').trim().slice(0, 800);
      const details: DurableAssessmentDisposition = { ...input, basis: audit.basis, key, kind: 'unclassified', reason };
      const requested = verdict.disposition;
      const retry = assessmentRetryStep(value);
      if (requested && await this.#auditMaterialCurrent(value, audit.basis).catch(() => false)) {
        const requirements = Array.isArray(requested.requirements) && requested.requirements.length
          && requested.requirements.length <= 96 && requested.requirements.every((id: unknown) => typeof id === 'string' && validKey(id)
            && audit.requirements.some(item => item.id === id)) ? [...new Set<string>(requested.requirements)] : undefined;
        const canRetry = retry && (value.visits[retry.id] ?? 0) < retry.maxVisits;
        const inherited = value.graph?.tasks.findLast(row => row.state === 'accepted' && row.capability === 'operations-implementation'
          && row.aggregate?.tipOid === audit.basis.candidateOid)?.aggregate?.entries;
        if (requested.kind === 'evidence' && requirements && canRetry && audit.collector && inherited?.length
          && audit.requirements.filter(item => requirements.includes(item.id)).every(item => item.source !== 'external-session'
            && item.capability !== 'approved-build')) {
          Object.assign(details, { kind: 'evidence', requirements, inherited });
        } else if (requested.kind === 'rework' && canRetry && Array.isArray(requested.paths) && requested.paths.length
          && requested.paths.length <= 24 && requested.paths.every((path: unknown) => typeof path === 'string' && safePath(path)
            && !/^docs\/(?:product|intents|proposals|contracts|scheduling|quality|acceptance|verification)\//.test(path))) {
          const paths = [...new Set<string>(requested.paths)];
          const rework = await this.#originalAssessmentOwnerRepair(value, audit.basis.candidateOid, audit.basis.branch,
            audit.basis.standard, paths, reason);
          if (rework) Object.assign(details, { kind: 'rework', rework });
        } else if (requested.kind === 'scope' && requirements) {
          Object.assign(details, { kind: 'scope', requirements });
          const operations = retry && value.definition.steps[retry.implementId];
          if (canRetry && inherited?.length && operations && 'documentRevision' in operations && operations.documentRevision === true) {
            const scopeRevision = await this.#assessmentScopeRevision(value, audit, requirements);
            if (scopeRevision) Object.assign(details, { scopeRevision, inherited });
          }
        }
      }
      const saved = await this.#submitScope(value, 'assessment-disposition-recorded:' + key,
        { kind: 'assessment-disposition-recorded', disposition: details }, isCurrent);
      return !saved.ok ? saved : saved.value.state === 'ignored' ? invalid() : ok(details);
    } catch { return invalid(); }
  }

  async acknowledgeAssessmentDisposition(ref: DurableInstanceRef, dispositionKey: string,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const item = value && assessmentDispositionProjection(this.#ledger, value);
    const invalid = () => fail('assessment-disposition-stale', '当前质检处置与实际幕僚通知回执不一致。');
    if (!value || !item || item.key !== dispositionKey || !isCurrent()) return invalid();
    const key = 'assessment-disposition-notified:' + item.key;
    const prior = this.#ledger.fact(ref.instanceId, key);
    if (prior && prior.receipt.state !== 'ignored') return ok(prior.receipt);
    if (activeAction(value) !== 'independent-assessment' || item.task.stageAttempt !== value.attempt) return invalid();
    try {
      await this.#capture(value, item.reportDocument);
      return this.#submitScope(value, key, { kind: 'assessment-disposition-notified', dispositionKey }, isCurrent);
    } catch { return invalid(); }
  }

  #submitScope(value: StoredInstance, key: string, input: DurableCapabilityEvent['input'], isCurrent: () => boolean) {
    return this.#submitCapability(value.ref, { key, stepId: value.stepId, attempt: value.attempt, flowId: value.graph!.flowId!,
      source: { roleId: 'host', originId: value.ref.instanceId, parentTaskId: value.ref.instanceId }, input },
    () => this.#scopeCurrent(value, this.#find(value.ref), isCurrent), false, true);
  }

  async #prepareBlockedScope(value: StoredInstance, task: DurableTaskBinding, document: DurableEvidenceRef, reason: string,
    capability: DurableBlockedScopeRequest['capability'] | undefined, canRevise: boolean,
    isCurrent: () => boolean): Promise<DurableResult<DurableBlockedRoutingProjection>> {
    const description = reason.trim().replace(/\s+/g, ' ').slice(0, 256);
    if (!this.#scopeCurrent(value, this.#find(value.ref), isCurrent) || !validKey(description)) {
      return fail('workflow-blocked-scope-stale', '当前阻塞来源或原审批已变化。');
    }
    const candidate = implementationHead(value);
    if (!candidate) return fail('workflow-blocked-scope-candidate', '当前阻塞缺合法候选或基线。');
    const head = await this.#verifyImplementationGit(value, candidate);
    if (!head.ok) return head;
    const scope = newBlockedScope(value, task, document, description, candidate, capability, canRevise);
    const saved = await this.#submitScope(value, 'blocked-scope-prepared:' + scope.binding.requestId, { kind: 'blocked-scope-prepared', scope }, isCurrent);
    if (!saved.ok) return saved;
    return ok(blockedRoutingProjection(this.#ledger, this.#find(value.ref)!) ?? scope);
  }

  async prepareBlockedScopeChange(ref: DurableInstanceRef, input: DurableBlockedScopeRequest,
    isCurrent: () => boolean, preflight?: DurableVerificationPreflightFn): Promise<DurableResult<DurableBlockedRoutingProjection>> {
    const value = this.#find(ref);
    const task = value?.graph?.tasks.find(item => sameTask(item.task, input.task));
    const invalid = () => fail('workflow-blocked-scope-unverified', '缺当前独立标准、实际角色报告或受信的不可用能力。');
    if (!value || !task || task.stepId !== value.stepId || task.attempt !== value.attempt || !blockedRoutingEnabled(value) || !isCurrent()) return invalid();
    if (task.capability === 'independent-assessment' && task.state === 'pending' && !task.report && preflight && value.baseline && task.reviewWritePath) {
      const plan = currentVerificationPlan(this.#ledger, value);
      const sent = this.#ledger.effects(ref.instanceId).some(effect => sameTask(effect.intent.task, task.task)
        && !effect.intent.key.startsWith(blockedScopeReplyModelPrefix)
        && (effect.intent.kind === 'dispatch' || effect.intent.kind === 'model-send'));
      if (!plan || sent || !equal(plan.standard, input.document) || !plan.requirements.some(row => row.stage === 'A12b' && row.capability === input.capability)) return invalid();
      const checked = await preflight({ ref, projectRoot: value.projectRoot, roleId: task.roleId, taskId: task.taskId,
        stepId: task.stepId, attempt: task.attempt, flowId: task.flowId, stage: 'A12b', path: task.reviewWritePath,
        baselineOid: value.baseline.oid, proposalDecisionDigest: currentProposalDecision(this.#ledger, value)?.selectionDigest });
      if (!checked.ok || !verificationCapabilitiesValid(checked.value) || checked.value.stage !== 'A12b') return invalid();
      const unavailable = checked.value.status.find(row => row.status === 'unavailable' && row.capability === input.capability);
      if (!unavailable) return invalid();
      return this.#prepareBlockedScope(value, task.task, input.document, (unavailable.reason ?? '本次独立验收的实际能力不可用。').slice(0, 256),
        unavailable.capability, false, isCurrent);
    }
    if (!task.verificationCapabilities || task.state !== 'reported' || task.capability !== 'independent-standard' || !task.report
      || !this.#ledger.effects(ref.instanceId).some(effect => effect.intent.kind === 'task-write' && effect.state === 'succeeded'
        && sameTask(effect.intent.task, task.task) && equal(effect.intent.expected?.paths, [input.document.path])
        && effect.intent.expected?.contentSha256 === input.document.sha256)
      || this.#ledger.effect(ref.instanceId, 'model:' + task.taskId)?.state !== 'succeeded') return invalid();
    try {
      const formal = this.getEvidence(ref, task.report.evidence) as { report?: { status?: string; origin?: string } } | undefined;
      if (formal?.report?.origin !== 'submitted-report' || !['completed', 'blocked'].includes(formal.report.status ?? '')) return invalid();
      const bytes = await this.#capture(value, input.document);
      const approved = currentProposalDecision(this.#ledger, value);
      if (approved && !this.#reviewMatchesProposal(bytes.bytes.toString('utf8'), approved)) return invalid();
      const planned = readVerificationPlan(input.document, bytes.bytes, task.flowId, task.verificationCapabilities,
        implementationItems(value, this.#ledger).filter(item => item.roleId !== task.roleId), false, 'issue');
      const missing = planned.ok && unavailableVerification(planned.value);
      if (!missing || missing.capability !== input.capability) return invalid();
      const reason = '当前标准要求 ' + missing.capability + '，实际应用能力不可用。' + (missing.reason ?? '');
      return this.#prepareBlockedScope(value, task.task, input.document, reason.slice(0, 256), missing.capability, false, isCurrent);
    } catch { return invalid(); }
  }

  async #replyToBlockedScope(ref: DurableInstanceRef, input: DurableBlockedScopeReplyInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    if (!blockedScopeReplyTextValid(input.text) || Object.keys(input).length !== 6) {
      return fail('workflow-blocked-scope-reply-invalid', '请单独提交非空正文，最多 4,000 字符，且只能使用普通文本、制表符及换行。');
    }
    const value = this.#find(ref);
    const stale = () => fail('workflow-blocked-scope-stale', '直接回复没有匹配当前阻塞卡、任务或依据。');
    if (!value || value.engine !== 'healthy' || value.status !== 'waiting' || !this.#owns(value) || !isCurrent()
      || !validKey(input.requestId) || !hashValid(input.digest) || !Number.isSafeInteger(input.generation)) return stale();
    const a11 = a11DispositionProjection(this.#ledger, value);
    if (a11?.state === 'parked' && a11.resumeExhausted) return stale();
    const previous = blockedScopeReplyRecord(this.#ledger, value, input.requestId);
    if (previous) {
      const { kind, requestId, digest, generation, text, provenance } = previous.reply;
      return equal(input, { kind, requestId, digest, generation, text, provenance }) ? ok(previous.receipt)
        : fail('fact-key-conflict', '本次阻塞已经保存另一次直接回复。');
    }
    const scope = blockedRoutingProjection(this.#ledger, value);
    const reply = scope && newBlockedScopeReply(this.#ledger, value, scope, input);
    if (!scope || !reply) return stale();
    try {
      if (scope.a11DispositionKey) {
        const a11 = a11DispositionProjection(this.#ledger, value);
        if (!a11) return stale();
        const read = (...args: string[]) => gitRead(value.projectRoot, ['--no-optional-locks', ...args]).catch(() => undefined);
        const [observed, head, branch, staged, dirty] = await Promise.all([
          this.#a11StandardObservation(value, a11.standard), read('rev-parse', '--verify', 'HEAD'),
          read('symbolic-ref', '--short', 'HEAD'), read('diff', '--cached', '--name-only', '-z'), read('diff', '--name-only', '-z'),
        ]);
        if (head !== a11.observation.head || branch !== a11.observation.branch
          || staged !== undefined && !equal(staged.split('\0').filter(safePath).slice(0, 256).sort(), [...a11.observation.stagedPaths].sort())
          || dirty !== undefined && !!dirty !== a11.observation.trackedDirty
          || observed.standardState !== a11.standardState || observed.observedStandardSha256 !== a11.observedStandardSha256) return stale();
      } else if (scope.a12bPrepareKey) {
        const preparation = acceptancePreparationObservation(this.#ledger, value);
        if (!preparation || !isPreparationBlocker(preparation.result)) return stale();
        const [materials, candidate] = await Promise.all([
          this.#acceptancePreparationMaterials(value, preparation.basis), this.#acceptancePreparationCandidate(value, preparation.basis),
        ]);
        if (!equal(materials, preparation.materials) || !equal(candidate, preparation.result.candidate)
          || !equal(preparation.effect, acceptancePreparationEffectIdentity(this.#ledger.effect(ref.instanceId, preparation.prepareKey)))) return stale();
      } else {
        await this.#capture(value, scope.document);
        const assessment = assessmentDispositionProjection(this.#ledger, value);
        if (assessment?.kind === 'scope' && sameTask(assessment.task, scope.origin.task)) {
          await this.#capture(value, assessment.reportDocument);
        }
        const checked = await this.#verifyImplementationGit(value, reply.candidateOid);
        if (!checked.ok) return checked;
      }
    } catch { return stale(); }
    return this.#submitAuditEvent(value, blockedScopeReplyFactKey(reply.requestId), { kind: 'blocked-scope-replied', reply }, isCurrent);
  }

  async decideBlockedScopeChange(ref: DurableInstanceRef, input: DurableBlockedScopeDecisionInput | DurableBlockedScopeReplyInput,
    isCurrent: () => boolean, preflight?: A11IsolatedRetestPreflight): Promise<DurableResult<DurableFactReceipt>> {
    if ('kind' in input) return this.#replyToBlockedScope(ref, input, isCurrent);
    const decision = input;
    if ('text' in decision) return fail('workflow-blocked-scope-reply-invalid', '快捷选择和直接回复须分开提交。');
    const value = this.#find(ref);
    const key = 'blocked-scope-decided:' + decision.requestId;
    if (!value || !isCurrent()) return fail('workflow-blocked-scope-stale', '原决定来源已变化。');
    const disposition = a11DispositionProjection(this.#ledger, value);
    if (disposition?.resumeExhausted && decision.option === 'wait') return fail('workflow-blocked-scope-stale', '原等待决定仅保留为历史。');
    const previous = this.#ledger.fact(ref.instanceId, key);
    if (previous?.fact.kind === 'capability-event' && previous.fact.event.input.kind === 'blocked-scope-decided') {
      return equal(previous.fact.event.input.decision, decision) ? ok(previous.receipt) : fail('fact-key-conflict', '本次阻塞已记录其它处置。');
    }
    const scope = blockedRoutingProjection(this.#ledger, value);
    if (!scope || !decisionProvenanceMatches(decision.provenance.source, decision.provenance, scope.binding)
      || !scope.candidateOid || scope.binding.requestId !== decision.requestId) return fail('workflow-blocked-scope-stale', '决定未匹配当前阻塞卡。');
    if (scope.evidenceAuditKey) {
      if (!scope.options.some(option => option.id === decision.option)) return fail('workflow-blocked-scope-stale', '冻结节点没有本决定的现行出口。');
      if (scope.revisionLimitExhausted && decision.option === 'stop' && decision.provenance.source !== 'customer')
        return fail('workflow-blocked-scope-stale', '当前实例须由本人决定停止。');
      const audit = evidenceAuditProjection(this.#ledger, value);
      if (!audit || scope.binding.generation !== audit.basis.generation) return fail('workflow-blocked-scope-stale', '已换代的证据卡无法结算。');
      if (scope.revisionLimitExhausted && decision.option === 'stop' && !await this.#auditMaterialCurrent(value, audit.basis).catch(() => false))
        return fail('workflow-blocked-scope-stale', '候选或签发依据已变化，请重新核对当前处置。');
      if (decision.option === 'route' || decision.option === 'compromise' || decision.option === 'rework') {
        const available = await this.#evidenceBlockerActions(value, audit);
        const expected = decision.option === 'route' ? scope.evidenceRoute : decision.option === 'rework' ? scope.evidenceRework : scope.evidenceCompromise;
        const checked = decision.option === 'route' ? available.evidenceRoute : decision.option === 'rework' ? available.evidenceRework : available.evidenceCompromise;
        if (!expected || !equal(checked, expected)) {
          return fail('workflow-blocked-scope-stale', '本次实际取证路线或拟调整依据已变化。');
        }
      }
      return this.#submitAuditEvent(value, key, { kind: 'blocked-scope-decided', decision }, isCurrent);
    }
    const preparation = scope.a12bPrepareKey && acceptancePreparationObservation(this.#ledger, value);
    if (preparation && isPreparationBlocker(preparation.result)) {
      const effect = acceptancePreparationEffectIdentity(this.#ledger.effect(ref.instanceId, preparation.prepareKey));
      const [materials, candidate] = await Promise.all([
        this.#acceptancePreparationMaterials(value, preparation.basis), this.#acceptancePreparationCandidate(value, preparation.basis),
      ]);
      if (!equal(materials, preparation.materials) || !equal(candidate, preparation.result.candidate) || !equal(effect, preparation.effect)) {
        await this.recordAcceptancePreparation(ref, preparation, isCurrent);
        return fail('workflow-blocked-scope-stale', '当前准备条件已变化，请查看新的实际观察。');
      }
      if (decision.option === 'rework' && (effect?.state === 'unknown' || effect?.state === 'claimed'
        || !preparation.rework || !equal(preparation.rework, await this.#acceptancePreparationRepair(value, preparation, preparation.result)))) {
        return fail('workflow-blocked-scope-stale', '返工需匹配当前候选、原工单及实际文件作用。');
      }
      return this.#submitScope(value, key, { kind: 'blocked-scope-decided', decision }, isCurrent);
    }
    const a11 = scope.a11DispositionKey && a11DispositionProjection(this.#ledger, value);
    if (a11) {
      const material = await this.#a11StandardObservation(value, a11.standard);
      if (material.standardState !== a11.standardState || material.observedStandardSha256 !== a11.observedStandardSha256) {
        await this.observeA11Disposition(ref, a11.key, a11.observation, isCurrent);
        return fail('workflow-blocked-scope-stale', '当前签发文件的观察状态已变化，请重新查看处置。');
      }
      if (decision.option === 'isolated-retest') {
        const expected = a11.isolatedRetest;
        const stale = (message: string) => fail('workflow-a11-isolated-retest-unavailable', message);
        if (!preflight || !expected || !a11IsolatedRetestAvailable(this.#ledger, value, a11)) {
          return stale('当前卡缺可信的隔离补测预检。');
        }
        const fresh = await preflight().catch(() => stale('应用无法复核隔离会话、实际工具或原属主。'));
        const basis = await this.#verifyA11IsolatedRetestBasis(value, a11);
        if (!fresh.ok || !basis.ok || !equal(fresh.value, expected)) {
          const reason = !fresh.ok ? fresh.message : !basis.ok ? basis.message : 'Claude 隔离会话的实际位置已变化。';
          const current = () => isCurrent() && this.#find(ref) !== undefined
            && blockedRoutingProjection(this.#ledger, this.#find(ref)!)?.binding.requestId === scope.binding.requestId;
          if (current()) await this.observeA11Disposition(ref, a11.key, a11.observation, current, { unavailable: reason });
          return stale(reason);
        }
      }
      return this.#submitScope(value, key, { kind: 'blocked-scope-decided', decision }, isCurrent);
    }
    try {
      await this.#capture(value, scope.document);
      const head = await this.#verifyImplementationGit(value, scope.candidateOid);
      if (!head.ok) return head;
      return this.#submitScope(value, key, { kind: 'blocked-scope-decided', decision }, isCurrent);
    } catch { return fail('workflow-blocked-scope-drift', '当前阻塞的文件已发生变化。'); }
  }

  async resumeBlockedScopeChange(ref: DurableInstanceRef, requestId: string, preflight?: DurableVerificationPreflightFn,
    isCurrent: () => boolean = () => false): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const scope = value && blockedRoutingProjection(this.#ledger, value);
    const insufficient = () => fail('workflow-blocked-scope-unresolved', '当前阻塞缺真实恢复的能力或已核对的新批准文件。');
    if (!value || !isCurrent()) return insufficient();
    const recorded = this.#ledger.fact(ref.instanceId, 'blocked-scope-resumed:' + requestId);
    if (recorded?.fact.kind === 'capability-event' && recorded.fact.event.input.kind === 'blocked-scope-resumed') return ok(recorded.receipt);
    if (!scope?.decision || scope.binding.requestId !== requestId || !scope.candidateOid || scope.retiredRevisionId) return insufficient();
    try {
      const head = await this.#verifyImplementationGit(value, scope.candidateOid);
      if (!head.ok) return head;
      await this.#capture(value, scope.document);
      let evidence: DurableEvidenceRef = scope.document;
      let verificationCapabilities: DurableVerificationCapabilitySnapshot | undefined;
      if (scope.evidenceAuditKey && scope.decision.option === 'route') {
        const audit = evidenceAuditProjection(this.#ledger, value);
        if (!audit || !scope.evidenceRoute || !equal((await this.#evidenceBlockerActions(value, audit)).evidenceRoute, scope.evidenceRoute)) return insufficient();
        return this.#submitAuditEvent(value, 'blocked-scope-resumed:' + requestId,
          { kind: 'blocked-scope-resumed', requestId, evidence, evidenceAction: 'route' }, isCurrent);
      }
      if (scope.evidenceAuditKey && scope.decision.option === 'rework' && scope.evidenceRework) {
        const audit = evidenceAuditProjection(this.#ledger, value);
        if (!audit || !equal((await this.#evidenceBlockerActions(value, audit)).evidenceRework, scope.evidenceRework)
          || !(await this.#verifyImplementationAuthority(value)).ok) return insufficient();
        return this.#submitAuditEvent(value, 'blocked-scope-resumed:' + requestId,
          { kind: 'blocked-scope-resumed', requestId, evidence, evidenceAction: 'rework' }, isCurrent);
      }
      if (scope.decision.option === 'revise' || scope.decision.option === 'compromise' && scope.evidenceCompromise) {
        const revision = documentRevisionProjection(value);
        if (!revision || revision.status !== 'resumed' || revision.approval?.decision !== 'approve' || !revision.candidate
          || !equal(revision.original, scope.document) || revision.origin.taskId !== scope.origin.task.taskId) return insufficient();
        evidence = revision.candidate;
      } else if (scope.decision.option === 'wait' && scope.capability && preflight && value.baseline
        && (scope.origin.task.stage === 'A12a' || scope.origin.task.stage === 'A12b')) {
        const task = value.graph?.tasks.find(task => sameTask(task.task, scope.origin.task));
        if (!task || !task.reviewWritePath) return insufficient();
        const prepared = await preflight({ ref, projectRoot: value.projectRoot, roleId: task.roleId, taskId: task.taskId,
          stepId: task.stepId, attempt: task.attempt, flowId: task.flowId, stage: scope.origin.task.stage, path: task.reviewWritePath,
          baselineOid: value.baseline.oid, proposalDecisionDigest: currentProposalDecision(this.#ledger, value)?.selectionDigest });
        if (!prepared.ok) return prepared;
        verificationCapabilities = prepared.value;
      } else return insufficient();
      await this.#capture(value, evidence);
      if (scope.evidenceAuditKey && scope.decision.option === 'compromise') {
        const plan = currentVerificationPlan(this.#ledger, value);
        if (!plan || !equal(plan.standard, evidence)) return insufficient();
        return this.#submitAuditEvent(value, 'blocked-scope-resumed:' + requestId,
          { kind: 'blocked-scope-resumed', requestId, evidence, evidenceAction: 'compromise' }, isCurrent);
      }
      return this.#submitScope(value, 'blocked-scope-resumed:' + requestId, { kind: 'blocked-scope-resumed', requestId, evidence,
        ...(verificationCapabilities ? { verificationCapabilities } : {}) }, isCurrent);
    } catch { return insufficient(); }
  }

  #submitEnvironmentEvent(ref: DurableInstanceRef, binding: DurableTaskBinding, key: string,
    input: DurableCapabilityEvent['input'], isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    if (value && evidenceAuditConfiguration(value)) return Promise.resolve(fail('evidence-audit-execution-retired', '当前证据审计合同没有旧独立执行入口。'));
    const task = value?.graph?.tasks.find(item => equal(item.task, binding));
    if (!task || !isCurrent?.()) {
      return Promise.resolve(fail('environment-recovery-source-stale', '环境事实缺当前应用来源或持久任务。'));
    }
    const source = input.kind === 'environment-recovery-dispatch'
      ? { roleId: 'convener', originId: input.dispatch.originId, parentTaskId: binding.taskId }
      : { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId };
    return this.#submitCapability(ref, { key, stepId: task.stepId, attempt: task.attempt, flowId: task.flowId, source, input },
      isCurrent, true);
  }

  submitCapability(ref: DurableInstanceRef, event: DurableCapabilityEvent, isCurrent?: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    return this.#submitCapability(ref, event, isCurrent);
  }

  async submitExecutionContract(ref: DurableInstanceRef, input: { task: DurableTaskBinding; originId: string; contract: unknown },
    context: ExecutionContractValidationContext, isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    const stale = () => fail('execution-contract-source-invalid', '执行契约须由当前应用实际派发的 Planner 回合提交。');
    const requirement = value && readExecutionContractRequirement(value.metadata);
    const flowId = value?.graph?.flowId;
    if (!value || !requirement || !flowId || !isCurrent() || !this.#owns(value)) return stale();
    const referral = executionContractProjection(ledger, value)?.referral;
    if (value.graph?.proofs['execution-contract-referral'] && !referral) return stale();
    const key = 'execution-contract-submitted:' + input.task.taskId;
    const existing = ledger.fact(ref.instanceId, key);
    if (!existing && !executionContractPlannerTurn(ledger, value, input.task, input.originId)) return stale();
    const source = { roleId: 'chief', originId: input.originId, parentTaskId: ref.instanceId };
    const reject = async (code: string, field: string, message: string) => {
      if (!existing) {
        let artifact: Evidence | undefined;
        if (code === 'shape') {
          try {
            const raw = JSON.stringify(input.contract);
            if (raw && Buffer.byteLength(raw) <= 48 * 1024) {
              const bytes = Buffer.from(raw);
              const sha256 = digest(bytes);
              artifact = { ref: { path: 'ans-evidence/' + sha256, sha256 }, bytes };
            }
          } catch { /* An unserializable draft cannot be retried automatically. */ }
        }
        const rejectionKey = executionContractAuthorRejectionKey(input.task, !!artifact);
        if (!ledger.fact(ref.instanceId, rejectionKey)) await this.#recordExecutionContract(value, rejectionKey,
          { kind: 'execution-contract-author-rejected', task: input.task,
            diagnostic: { field, message, ...(artifact ? { draft: artifact.ref } : {}) } }, isCurrent, source, artifact);
      }
      return { ok: false as const, code: 'execution-contract-' + code, message, path: field };
    };
    if (!verificationCapabilitiesValid(context.capabilities, true) || context.capabilities.stage !== 'A12a')
      return reject('availability', 'acceptance', '当前应用的取证能力快照未通过核验。');
    const parsed = parseExecutionContract(input.contract, { ...context, evidenceWriteRoot: 'docs/verification/' + flowId + '/' });
    if (!parsed.ok) {
      const issue = parsed.issues[0]!;
      return reject(issue.code, issue.field, issue.message);
    }
    if (referral?.previousContractSha256 === parsed.sha256)
      return reject('conflict', 'contract', '请根据已核验的范围问题提出实际不同的新版本。');
    if (existing?.fact.kind === 'capability-event') {
      const prior = existing.fact.event;
      return prior.input.kind === 'execution-contract-submitted' && prior.source.originId === input.originId
        && sameTask(prior.input.task, input.task) && prior.input.contractSha256 === parsed.sha256
        && equal(prior.input.capabilities, context.capabilities) ? ok(existing.receipt) : stale();
    }
    const bytes = Buffer.from(stableJson(parsed.contract));
    if (bytes.length > MaxEvidenceBytes) return reject('shape', 'contract', '执行契约原件超出应用存档容量。');
    const artifact = { path: 'ans-evidence/' + parsed.sha256, sha256: parsed.sha256 };
    return this.#recordExecutionContract(value, key, {
      kind: 'execution-contract-submitted', task: input.task, contract: parsed.contract, contractSha256: parsed.sha256,
      artifact, inputDigest: requirement.digest, capabilities: structuredClone(context.capabilities),
    }, isCurrent, source, { ref: artifact, bytes });
  }

  async settleExecutionContractAuthor(ref: DurableInstanceRef, input: { task: DurableTaskBinding; turnId: string },
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt | undefined>> {
    const ledger = this.#ledger;
    const { task, turnId } = input;
    const current = () => {
      const live = this.#find(ref);
      return isCurrent() && !!live && this.#owns(live) && executionContractPlannerTurn(ledger, live, task, turnId);
    };
    const value = this.#find(ref);
    if (!value || !isCurrent() || !this.#owns(value)) return ok(undefined);
    const key = 'execution-contract-author-ended:' + task.taskId;
    const prior = ledger.fact(ref.instanceId, key);
    if (prior?.fact.kind === 'capability-event' && prior.fact.event.input.kind === 'execution-contract-author-ended'
      && prior.fact.event.input.turnId === turnId && sameTask(prior.fact.event.input.task, task)) return ok(prior.receipt);
    const rejected = executionContractAuthorRejection(ledger, value, task, turnId);
    const runtime = value.metadata.runtime as RuntimeKind;
    if (!rejected || !current() || !RUNTIME_KINDS.includes(runtime)) return ok(undefined);
    try {
      const session = createRuntimeSessionStore({ projectRoot: value.projectRoot, roleId: 'chief', runtime });
      const { reports } = await session.readReports!();
      const report = reports.find(item => item.taskId === task.taskId && item.source.roleId === 'chief'
        && item.source.runtime === runtime && item.source.turnId === turnId);
      if (!report || report.origin !== 'terminal-fallback' || report.status === 'completed' || !current()) return ok(undefined);
      const bytes = Buffer.from(stableJson({ report }));
      const sha256 = digest(bytes);
      const artifact = { path: 'ans-evidence/' + sha256, sha256 };
      return this.#recordExecutionContract(value, key, { kind: 'execution-contract-author-ended', task, turnId,
        rejectionKey: rejected.key, report: artifact }, current, { roleId: 'host', originId: turnId, parentTaskId: ref.instanceId },
      { ref: artifact, bytes });
    } catch (error) { return fail('execution-contract-author-report-unreadable', message(error)); }
  }

  decideExecutionContract(ref: DurableInstanceRef, input: DurableExecutionContractDecisionInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    const stale = () => fail('execution-contract-review-stale', '决定须对应当期真实客户窗口和同一个执行契约批准对象。');
    if (!value || !isCurrent() || !input.provenance || !decisionProvenanceMatches(input.authority, input.provenance, input))
      return Promise.resolve(stale());
    const { requestId, digest: sha256, generation, decision, authority, provenance, feedback } = input;
    const event = { kind: 'execution-contract-decided' as const, requestId, digest: sha256, generation, decision, authority,
      provenance, ...(feedback === undefined ? {} : { feedback }) };
    const key = 'execution-contract-decided:' + requestId;
    const previous = this.#ledger.fact(ref.instanceId, key);
    if (previous?.fact.kind === 'capability-event') return Promise.resolve(equal(previous.fact.event.input, event) ? ok(previous.receipt) : stale());
    if (!value.graph?.flowId || !this.#owns(value) || value.engine !== 'healthy') return Promise.resolve(stale());
    return this.#recordExecutionContract(value, key, event, isCurrent, { roleId: 'host', originId: requestId, parentTaskId: ref.instanceId });
  }

  #recordExecutionContract(value: StoredInstance, key: string, input: DurableCapabilityEvent['input'], isCurrent: () => boolean,
    source: DurableCapabilityEvent['source'], evidence?: Evidence): Promise<DurableResult<DurableFactReceipt>> {
    return this.#submitCapability(value.ref, { stepId: value.stepId, attempt: value.attempt, flowId: value.graph!.flowId!, key, input, source },
      isCurrent, false, false, evidence, true);
  }

  async provisionExecutionContractRoles(ref: DurableInstanceRef, isCurrent: () => boolean): Promise<DurableResult<DurableProjection>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    const projection = value && executionContractProjection(ledger, value);
    const review = projection?.review;
    const approvalKey = value?.graph?.proofs['execution-contract-approved'];
    const stale = () => fail('execution-contract-provision-stale', '角色准备须属于同一项目已签发的有效契约。');
    if (!value || !review || !approvalKey || !isCurrent() || !this.#owns(value)) return stale();
    const id = ref.instanceId;
    if (projection.state === 'ready' || this.#provisioningExecutionContracts.has(id)) return ok(project(ledger, value));
    if (projection.state !== 'provisioning' || value.engine !== 'healthy') return stale();
    const current = () => {
      const live = this.#find(ref);
      return isCurrent() && !!live && this.#owns(live) && live.entry === value.entry && live.status === 'waiting' && live.engine === 'healthy'
        && activeAction(live) === 'provision-execution-contract-roles' && live.graph?.proofs['execution-contract-approved'] === approvalKey;
    };
    const event = (input: Extract<DurableCapabilityEvent['input'], { kind: 'execution-contract-roles-prepared' | 'execution-contract-roles-blocked' }>) =>
      this.#recordExecutionContract(value, input.kind + ':' + digest(approvalKey), input, current,
        { roleId: 'host', originId: id, parentTaskId: id });
    const finish = () => ok(project(ledger, this.#find(ref)!));
    const read = async (path: string) => readRevisionProjectFile(value.projectRoot, path, MaxEvidenceBytes).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    });
    if (['execution-contract-roles-blocked', 'execution-contract-roles-prepared'].some(kind =>
      ledger.fact(id, kind + ':' + digest(approvalKey))?.receipt.state === 'pending')) return finish();
    this.#provisioningExecutionContracts.add(id);
    try {
      for (const document of review.generated.roles.flatMap(role => role.documents)) {
        try {
          const existing = await read(document.path);
          if (!existing || digest(existing) === document.sha256) continue;
        } catch {
          // The protected reader refuses role paths with ambiguous identity or ownership.
        }
        const blocked = await event({ kind: 'execution-contract-roles-blocked', approvalKey,
          reason: '既有角色资料与当前签发模板冲突或无法核验：' + document.path + '。请核对现有文件与契约。' });
        return blocked.ok ? finish() : blocked;
      }
      const roles: DurableExecutionContractPreparedRole[] = [];
      for (const role of review.generated.roles) {
        const documents = role.documents.map(({ path, sha256 }) => ({ path, sha256 }));
        const key = executionContractRoleEffectKey(approvalKey, role.roleId);
        const intent: DurableEffectIntent = { kind: 'role-activation', key, stepId: value.stepId, attempt: value.attempt,
          requestId: review.requestId, snapshotDigest: review.digest,
          expected: { approvalKey, roleId: role.roleId, documents: documents.map(doc => doc.sha256) } };
        const claim = ledger.transaction(() => current() ? takeEffect(ledger, this.#find(ref)!, intent) : stale());
        if (!claim.ok) return claim;
        try {
          if (!current()) return stale();
          await ensureManagedDirectory(value.projectRoot, ['角色卡', role.roleId]);
          for (const document of role.documents) {
            if (!current()) return stale();
            const existing = await read(document.path);
            if (existing && digest(existing) !== document.sha256) throw new Error('角色文件已变化：' + document.path);
            if (!existing && claim.value.state !== 'succeeded') {
              await publishRevisionProjectFile(value.projectRoot, document.path, Buffer.from(document.content), !claim.value.execute);
            }
            const actual = await read(document.path);
            if (!actual || digest(actual) !== document.sha256) throw new Error('角色文件读回与签发摘要不一致：' + document.path);
          }
          if (!current()) return stale();
          if (claim.value.state !== 'succeeded') {
            const saved = ledger.transaction(() => current() ? settleEffect(ledger, this.#find(ref)!, {
              key, token: claim.value.token, outcome: 'succeeded', evidence: '应用逐字读回同一批准的角色三件套。',
              result: { approvalKey, roleId: role.roleId, documents: documents.map(doc => doc.sha256) },
            }) : stale());
            if (!saved.ok) return saved;
          }
        } catch (error) {
          if (claim.value.state === 'claimed' && current()) ledger.transaction(() => settleEffect(ledger, this.#find(ref)!, {
            key, token: claim.value.token, outcome: 'unknown', evidence: '应用角色准备待按原签发摘要核对。',
          }));
          return fail('execution-contract-provision-unresolved', message(error));
        }
        roles.push({ roleId: role.roleId, effectKey: key, documents });
      }
      const complete = await event({ kind: 'execution-contract-roles-prepared', approvalKey, roles });
      return complete.ok ? finish() : complete;
    } finally { this.#provisioningExecutionContracts.delete(id); }
  }

  async executionContractBaselinePermit(ref: DurableInstanceRef, isCurrent: () => boolean): Promise<DurableResult<DurableExecutionContractBaselinePermit>> {
    const stale = () => fail('execution-contract-baseline-stale', 'Git 基线缺实际项目所有权、当前签发或已读回角色资料。');
    const value = this.#find(ref);
    const permit = value && executionContractBaselinePlan(this.#ledger, value);
    if (!value || !permit || !isCurrent() || !this.#owns(value)) return stale();
    try {
      const workspace = await workspaceIdentity(value.projectRoot);
      if (workspace.root !== value.projectRoot || workspace.projectId !== ref.projectId) return stale();
      for (const document of permit.documents) {
        const bytes = await readRevisionProjectFile(value.projectRoot, document.path, MaxEvidenceBytes);
        if (!bytes || digest(bytes) !== document.sha256)
          return fail('execution-contract-role-drift', '已准备的角色文件已变化：' + document.path);
      }
    } catch (error) { return fail('execution-contract-role-drift', message(error)); }
    const live = this.#find(ref);
    return isCurrent() && live && this.#owns(live) && equal(permit, executionContractBaselinePlan(this.#ledger, live)) ? ok(permit) : stale();
  }

  async claimExecutionContractBaseline(ref: DurableInstanceRef, input: { permit: DurableExecutionContractBaselinePermit;
    repositoryBefore: 'absent' | 'existing'; mainBefore: string }, isCurrent: () => boolean): Promise<DurableResult<DurableEffectClaim>> {
    const verified = await this.executionContractBaselinePermit(ref, isCurrent);
    if (!verified.ok) return verified;
    const stale = () => fail('execution-contract-baseline-stale', '基线认领与当前实际仓库起点或签发不匹配。');
    const { permit, repositoryBefore, mainBefore } = input;
    if (!equal(verified.value, permit) || !['absent', 'existing'].includes(repositoryBefore)
      || (repositoryBefore === 'absent' ? mainBefore !== '' : mainBefore !== '' && !oidValid(mainBefore))) return stale();
    const ledger = this.#ledger;
    const value = this.#find(ref)!;
    const intent: DurableEffectIntent = { key: permit.key, kind: 'baseline', attempt: permit.attempt, stepId: permit.stepId,
      snapshotDigest: permit.approvalDigest, expected: { branch: permit.branch, contractSha256: permit.contractSha256,
        entry: String(permit.entry), repositoryBefore, mainBefore } };
    const prior = ledger.effect(ref.instanceId, permit.key);
    if (!prior || prior.state === 'not-started') {
      try {
        const { repository } = await workspaceIdentity(value.projectRoot);
        if (repository ? repositoryBefore !== 'existing' || dirname(repository.commonDir) !== repository.root
          || repository.commonDir !== value.commonDir
          || await gitRead(repository.root, ['rev-parse', '--verify', 'refs/heads/main']).catch(() => '') !== mainBefore
          : repositoryBefore !== 'absent' || !!value.commonDir) return stale();
      } catch { return stale(); }
    }
    return ledger.transaction(() => {
      const live = this.#find(ref);
      if (!isCurrent() || !live || !this.#owns(live) || !equal(executionContractBaselinePlan(ledger, live), permit)) return stale();
      return takeEffect(ledger, live, intent);
    });
  }

  async settleExecutionContractBaseline(ref: DurableInstanceRef, outcome: DurableEffectOutcome,
    isCurrent: () => boolean): Promise<DurableResult<DurableProjection>> {
    const verified = await this.executionContractBaselinePermit(ref, isCurrent);
    if (!verified.ok) return verified;
    const ledger = this.#ledger;
    const permit = verified.value;
    const value = this.#find(ref)!;
    const effect = ledger.effect(ref.instanceId, permit.key);
    const stale = () => fail('execution-contract-baseline-stale', '基线回执须由当前专用作用和实际任务分支共同证明。');
    if (outcome.key !== permit.key || effect?.token !== outcome.token || effect.intent.kind !== 'baseline'
      || effect.intent.snapshotDigest !== permit.approvalDigest || !outcome.evidence.trim()) return stale();
    if (outcome.outcome === 'not-started' && effect.state === 'unknown') return stale();
    const current = () => {
      const live = this.#find(ref);
      return isCurrent() && !!live && this.#owns(live) && equal(executionContractBaselinePlan(ledger, live), permit);
    };
    if (outcome.outcome !== 'succeeded') {
      const settled = ledger.transaction(() => current() ? settleEffect(ledger, this.#find(ref)!, outcome) : stale());
      return settled.ok ? ok(project(ledger, this.#find(ref)!)) : settled;
    }
    const oid = outcome.result?.oid;
    if (typeof oid !== 'string' || !oidValid(oid) || outcome.result?.branch !== permit.branch) return stale();
    try {
      const repo = await repositoryIdentity(value.projectRoot);
      const protection = await readGitProtectionFacts(repo.root);
      const configSha256 = protection.identity?.configDigest;
      if (repo.root !== value.projectRoot || dirname(repo.commonDir) !== repo.root || value.commonDir && value.commonDir !== repo.commonDir
        || !configSha256 || !checkGitProtectionFactsCurrent(protection)) return stale();
      const read = (args: readonly string[]) => gitRead(repo.root, ['--no-optional-locks', ...args]);
      const [head, branch, main, reflog, dirty] = await Promise.all([
        read(['rev-parse', '--verify', 'HEAD']), read(['symbolic-ref', '--short', 'HEAD']),
        read(['rev-parse', '--verify', 'refs/heads/main']), read(['reflog', '-1', '--format=%gs', 'refs/heads/' + permit.branch]),
        read(['status', '--porcelain=v1', '-uno']),
      ]);
      const marker = digest(ref.instanceId + '\0' + outcome.token);
      if (head !== oid || main !== oid || branch !== permit.branch || reflog !== 'ANS durable baseline ' + marker || dirty !== '') return stale();
      const mainBefore = effect.intent.expected?.mainBefore;
      if (mainBefore !== oid) {
        const [parents, body, changed] = await Promise.all([
          read(['show', '-s', '--format=%P', oid]), read(['show', '-s', '--format=%B', oid]),
          read(['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', oid]),
        ]);
        if (parents !== mainBefore || !body.split(/\r?\n/).includes('ANS durable baseline ' + marker) || changed !== '.gitignore') return stale();
      }
      const settled = ledger.transaction(() => {
        if (!current() || !checkGitProtectionFactsCurrent(protection)) return stale();
        const live = this.#find(ref)!;
        if (reserveOwnerState(repo, { engine: 'dapr', instanceId: ref.instanceId, dataDir: ledger.dataDir }) === 'conflict') return stale();
        live.commonDir = repo.commonDir;
        const recorded = settleEffect(ledger, live, { ...outcome, result: { ...outcome.result, configSha256 } });
        if (recorded.ok) ledger.save(live);
        return recorded;
      });
      if (!settled.ok) return settled;
      const fact = await this.#recordExecutionContract(value, 'baseline-verified:' + permit.key,
        { kind: 'execution-contract-baseline-verified', permit, oid, configSha256 }, current,
        { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId });
      return fact.ok ? ok(project(ledger, this.#find(ref)!)) : fact;
    } catch (error) { return fail('execution-contract-baseline-unverified', message(error)); }
  }

  async reserveExecutionContractWorker(ref: DurableInstanceRef, input: DurableExecutionContractWorkerRequest,
    isCurrent: () => boolean): Promise<DurableResult<DurableExecutionContractWorkerReservation>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    const denied = () => fail('execution-contract-worktree-invalid', '隔离工作树须来自当前获批实施工单和调度官实际回合。');
    if (!value || !isCurrent() || !this.#owns(value)) return denied();
    const planned = executionContractWorkerPlan(ledger, value, input);
    if (!planned.ok) return planned;
    const authority = await this.#verifyImplementationAuthority(value);
    if (!authority.ok) return authority;
    const plan = currentVerificationPlan(ledger, value);
    if (!plan) return fail('verification-standard-unavailable', '实施派发须等候已签发且与契约一致的独立验收计划。');
    try {
      await this.#capture(value, plan.standard);
      const { task, item, baseOid, contractSha256 } = planned.value;
      const key = executionContractWorktreeKey(task);
      const storage = await this.#executionContractStorage(value);
      const worktree = { projectRoot: value.projectRoot, worktreeRoot: join(storage, digest(task.taskId).slice(0, 24)), workflowId: ref.instanceId,
        parentTaskId: task.parentTaskId, taskId: task.taskId, workItemId: item.id, contractSha256, baseOid, paths: [...item.paths].sort() };
      const review = executionContractProjection(ledger, value)?.review;
      const intent: DurableEffectIntent = { key, kind: 'execution-contract-worktree', task, stepId: value.stepId, attempt: value.attempt,
        snapshotDigest: review?.digest, expected: { worktreeRoot: worktree.worktreeRoot, commonDir: value.commonDir, baseOid, contractSha256,
          workItemId: item.id, paths: worktree.paths } };
      return ledger.transaction(() => {
        const live = this.#find(ref);
        if (!isCurrent() || !live || !this.#owns(live) || live.entry !== value.entry
          || !equal(executionContractWorkerPlan(ledger, live, input), planned)) return denied();
        const active = implementationChildren(live);
        const busy = active.some(child => child.taskId !== task.taskId && child.roleId === task.roleId && !child.outcome)
          || ledger.effects(ref.instanceId).some(effect => effect.intent.kind === 'execution-contract-worktree' && effect.intent.key !== key
            && effect.intent.stepId === live.stepId && effect.intent.attempt === live.attempt && effect.intent.task?.roleId === task.roleId
            && (liveEffect(effect.state) || effect.state === 'succeeded' && !active.some(child => sameTask(effect.intent.task, child.task))));
        if (busy || ledger.effects(ref.instanceId).some(effect => effect.intent.kind === 'execution-contract-integration'
          && effect.intent.stepId === live.stepId && effect.intent.attempt === live.attempt && (liveEffect(effect.state)
            || effect.state === 'succeeded' && ledger.fact(ref.instanceId, 'execution-contract-integrated:' + digest(effect.intent.key))?.receipt.state !== 'consumed')))
          return fail('execution-contract-worker-busy', '工作角色已有实际工单或当前整合仍在核对。');
        const claim = takeEffect(ledger, live, intent);
        return claim.ok ? ok({ claim: claim.value, task, worktree: { ...worktree, ...(!claim.value.execute ? { reconcileOnly: true } : {}) } }) : claim;
      });
    } catch (error) { return fail('execution-contract-worktree-invalid', message(error)); }
  }

  async confirmExecutionContractWorker(ref: DurableInstanceRef, input: { request: DurableExecutionContractWorkerRequest;
    reservation: DurableExecutionContractWorkerReservation; binding: DurableExecutionTaskWorktreeBinding },
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    const { request, reservation, binding } = input;
    const denied = () => fail('execution-contract-worktree-invalid', '工单任务、写域或独立 Git 工作树与实际认领不一致。');
    if (!value || !isCurrent() || !this.#owns(value)) return denied();
    const planned = executionContractWorkerPlan(ledger, value, request);
    if (!planned.ok) return planned;
    const key = executionContractWorktreeKey(planned.value.task);
    const effect = ledger.effect(ref.instanceId, key);
    const actual = effect?.intent.expected;
    const evidence = { branch: binding.branch, indexPath: binding.indexPath, worktreeRoot: binding.worktreeRoot, commonDir: binding.commonDir };
    if (effect?.intent.kind !== 'execution-contract-worktree' || effect.state === 'not-started' || effect.token !== reservation.claim.token
      || reservation.claim.key !== key || !sameTask(reservation.task, planned.value.task) || !sameTask(effect.intent.task, planned.value.task)
      || !actual || binding.projectRoot !== value.projectRoot || binding.workflowId !== ref.instanceId || binding.taskId !== reservation.task.taskId
      || binding.parentTaskId !== request.parentTask.taskId || binding.workItemId !== request.workItemId || binding.baseOid !== actual.baseOid
      || binding.contractSha256 !== actual.contractSha256 || !equal(binding.paths, actual.paths)
      || binding.worktreeRoot !== actual.worktreeRoot || binding.commonDir !== actual.commonDir || binding.commonDir !== value.commonDir
      || !/^ans\/contract-worker\/[a-f0-9]{64}$/.test(binding.branch) || !isAbsolute(binding.indexPath)) return denied();
    const eventKey = 'a11-dispatch:' + request.parentTask.taskId + ':' + reservation.task.taskId;
    const previous = ledger.fact(ref.instanceId, eventKey);
    if (previous?.fact.kind === 'capability-event' && previous.fact.event.input.kind === 'implementation-dispatch')
      return equal(previous.fact.event.input.contractWorktree, binding) ? ok(previous.receipt) : denied();
    const current = () => {
      const live = this.#find(ref);
      return isCurrent() && !!live && this.#owns(live) && live.entry === value.entry && equal(executionContractWorkerPlan(ledger, live, request), planned);
    };
    try {
      const repo = await repositoryIdentity(binding.worktreeRoot);
      const [branch, head, indexPath] = await Promise.all([
        gitRead(repo.root, ['symbolic-ref', '--short', 'HEAD']), gitRead(repo.root, ['rev-parse', '--verify', 'HEAD']),
        gitRead(repo.root, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).then(path => realpath(path)),
      ]);
      const indexRelative = relative(join(value.commonDir, 'worktrees'), indexPath);
      if (repo.root !== binding.worktreeRoot || repo.commonDir !== binding.commonDir || branch !== binding.branch || head !== binding.baseOid
        || relative(indexPath, binding.indexPath) || !indexRelative || isAbsolute(indexRelative) || indexRelative.split(/[\\/]/).includes('..')) return denied();
      const recorded = ledger.transaction(() => {
        const live = this.#find(ref);
        const prior = ledger.effect(ref.instanceId, key);
        if (!live || !current() || prior?.token !== effect.token) return denied();
        if (prior.state === 'succeeded') return equal(prior.result?.result, evidence) ? ok(true) : denied();
        const result = settleEffect(ledger, live, { key, token: effect.token, outcome: 'succeeded',
          evidence: '应用核验实际任务分支、批准基点、共用仓库与独立 index。', result: evidence });
        return result.ok ? ok(true) : result;
      });
      if (!recorded.ok) return recorded;
      return this.#recordExecutionContract(value, eventKey, { kind: 'implementation-dispatch', roleId: request.roleId,
        workItemId: request.workItemId, requestId: reservation.task.taskId, text: request.text || '处理当前已签工作项。',
        rework: !!request.rework, modulePaths: planned.value.item.paths, contractWorktree: binding },
      current, { roleId: 'convener', originId: request.originId, parentTaskId: request.parentTask.taskId });
    } catch (error) { return fail('execution-contract-worktree-invalid', message(error)); }
  }

  failExecutionContractWorker(ref: DurableInstanceRef, reservation: DurableExecutionContractWorkerReservation,
    reason: string, isCurrent: () => boolean): DurableResult<DurableEffectClaim> {
    const ledger = this.#ledger;
    return ledger.transaction(() => {
      const value = this.#find(ref);
      const key = executionContractWorktreeKey(reservation.task);
      const effect = ledger.effect(ref.instanceId, key);
      if (!value || !this.#owns(value) || !isCurrent() || activeAction(value) !== 'operations-implementation'
        || effect?.intent.kind !== 'execution-contract-worktree' || effect.intent.stepId !== value.stepId || effect.intent.attempt !== value.attempt
        || effect.state !== 'claimed' || effect.token !== reservation.claim.token || !sameTask(effect.intent.task, reservation.task) || !reason.trim())
        return fail('execution-contract-worktree-invalid', '仅当前已认领作用可以保留待核对结果。');
      return settleEffect(ledger, value, { key, token: effect.token, outcome: 'unknown', evidence: reason.slice(0, 1800) });
    });
  }

  executionContractWorkerBinding(ref: DurableInstanceRef, taskId: string, roleId: string): DurableExecutionTaskWorktreeBinding | undefined {
    const value = this.#find(ref);
    if (!value || !this.#owns(value) || value.status !== 'waiting' || value.engine !== 'healthy' || activeAction(value) !== 'operations-implementation') return;
    const task = implementationChildren(value).find(row => row.taskId === taskId && row.roleId === roleId && !row.outcome && row.contractWorktree);
    const fact = task?.bindingKey && this.#ledger.fact(ref.instanceId, task.bindingKey);
    if (fact && fact.receipt.state === 'consumed') return task!.contractWorktree;
  }

  async #executionContractStorage(value: StoredInstance): Promise<string> {
    const applicationRoot = await realpath(this.#ledger.dataDir);
    const outside = relative(value.projectRoot, applicationRoot);
    if (!outside || !isAbsolute(outside) && outside !== '..' && !/^\.\.[\\/]/.test(outside))
      throw new Error('工作树只能使用项目仓库以外的应用专用目录。');
    return ensureManagedDirectory(applicationRoot, ['ec-worktrees', digest(value.ref.instanceId).slice(0, 24)]);
  }

  async reserveExecutionContractIntegration(ref: DurableInstanceRef, request: DurableExecutionContractIntegrationRequest,
    isCurrent: () => boolean): Promise<DurableResult<DurableExecutionContractIntegrationReservation | undefined>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    const denied = () => fail('execution-contract-integration-stale', '整合须对应当前调度官回合和已收口的同基点工单。');
    if (!value || !this.#owns(value) || !isCurrent() || !executionContractOrchestratorTurn(ledger, value, request.parentTask, request.originId)) return denied();
    const planned = executionContractIntegrationPlan(ledger, value, request);
    if (!planned) return ok(undefined);
    const authority = await this.#verifyImplementationAuthority(value);
    if (!authority.ok) return authority;
    try {
      const storage = await this.#executionContractStorage(value);
      const { operationKey, baseOid, commits, contractSha256, approvalDigest } = planned;
      const worktreeRoot = join(storage, 'i-' + digest(operationKey).slice(0, 24));
      const intent: DurableEffectIntent = { key: operationKey, kind: 'execution-contract-integration', task: request.parentTask,
        stepId: value.stepId, attempt: value.attempt, snapshotDigest: approvalDigest,
        expected: { branch: value.baseline!.branch, baseOid, contractSha256, worktreeRoot,
          commits: commits.map(item => item.binding.taskId + ':' + item.commitOid) } };
      return ledger.transaction(() => {
        const live = this.#find(ref);
        if (!live || !this.#owns(live) || !isCurrent() || live.entry !== value.entry
          || !equal(executionContractIntegrationPlan(ledger, live, request), planned)) return denied();
        if (ledger.effects(ref.instanceId).some(effect => effect.intent.stepId === live.stepId && effect.intent.attempt === live.attempt
          && effect.intent.key !== operationKey && liveEffect(effect.state)
          && ['execution-contract-worktree', 'execution-contract-integration', 'task-write', 'task-commit'].includes(effect.intent.kind)))
          return fail('execution-contract-integration-busy', '仍有工作树、文件或提交作用等待核对。');
        const claim = takeEffect(ledger, live, intent);
        return claim.ok ? ok({ claim: claim.value, plan: { operationKey, baseOid, contractSha256, worktreeRoot, commits,
          projectRoot: value.projectRoot, workflowId: ref.instanceId, parentTaskId: request.parentTask.taskId,
          ...(value.definitionFile ? { definitionFile: value.definitionFile } : {}), ...(!claim.value.execute ? { reconcileOnly: true } : {}) } }) : claim;
      });
    } catch (error) { return fail('execution-contract-integration-stale', message(error)); }
  }

  async settleExecutionContractIntegration(ref: DurableInstanceRef, input: { request: DurableExecutionContractIntegrationRequest;
    reservation: DurableExecutionContractIntegrationReservation; proof: DurableExecutionContractIntegrationProof },
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    const { request, reservation, proof } = input;
    const denied = () => fail('execution-contract-integration-stale', '整合后的候选、原提交或当前调度授权不匹配。');
    if (!value || !this.#owns(value) || !isCurrent() || !Array.isArray(proof.commits) || !Array.isArray(proof.changedPaths)) return denied();
    const prepared = executionContractIntegrationPlan(ledger, value, request);
    const effect = ledger.effect(ref.instanceId, reservation.claim.key);
    const { replay: _nativeReplay, ...nativeProof } = proof;
    // The native receipt orders commits by taskId. The reservation identity orders them by workItemId.
    const artifact = { ...nativeProof, commits: [...proof.commits].sort((a, b) => a.workItemId.localeCompare(b.workItemId)) };
    const eventKey = 'execution-contract-integrated:' + digest(reservation.claim.key);
    const prior = ledger.fact(ref.instanceId, eventKey);
    if (prior?.fact.kind === 'capability-event' && prior.fact.event.input.kind === 'execution-contract-integrated'
      && effect?.token === reservation.claim.token && sameTask(effect.intent.task, request.parentTask))
      return equal(prior.fact.event.input.proof, artifact) ? ok(prior.receipt) : denied();
    if (!prepared || !value.baseline || effect?.intent.kind !== 'execution-contract-integration' || effect.token !== reservation.claim.token
      || reservation.claim.key !== prepared.operationKey || effect.intent.snapshotDigest !== prepared.approvalDigest
      || !sameTask(effect.intent.task, request.parentTask) || !oidValid(proof.candidateOid) || proof.baseOid !== prepared.baseOid
      || proof.branch !== value.baseline.branch) return denied();
    const claimed = prepared.commits.map(item => item.binding.taskId + ':' + item.commitOid);
    if (!equal(effect.intent.expected?.commits, claimed) || !equal(artifact.commits.map(({ commitOid, changedPaths, ...binding }) => ({ commitOid, binding })),
      prepared.commits)) return denied();
    try {
      const read = (...args: string[]) => gitRead(value.projectRoot, ['--no-optional-locks', ...args]);
      const pathnameDiff = async (oid: string) => (await read('diff', '--no-renames', '--name-only', '-z', prepared.baseOid, oid)).split('\0').filter(Boolean).sort();
      const files = new Set<string>();
      for (const child of proof.commits) {
        const actual = await this.#verifyImplementationGit(value, child.commitOid, prepared.baseOid, child.paths, child);
        if (!actual.ok || await read('show', '-s', '--format=%P', child.commitOid) !== prepared.baseOid) return denied();
        const changed = await pathnameDiff(child.commitOid);
        if (!equal(changed, [...child.changedPaths].sort()) || changed.some(path => files.has(path))) return denied();
        for (const file of changed) files.add(file);
        const tree = (oid: string) => read('ls-tree', '-r', '-z', oid, '--', ...changed.map(path => ':(literal)' + path));
        if (await tree(child.commitOid) !== await tree(proof.candidateOid)) return denied();
      }
      const verified = await this.#verifyImplementationGit(value, proof.candidateOid, prepared.baseOid, [...files]);
      if (!verified.ok || !equal([...files].sort(), [...proof.changedPaths].sort()) || !equal(await pathnameDiff(proof.candidateOid), [...files].sort())
        || await read('show', '-s', '--format=%P', proof.candidateOid) !== prepared.baseOid) return denied();
      const current = () => {
        const live = this.#find(ref);
        return isCurrent() && !!live && this.#owns(live) && live.entry === value.entry
          && equal(executionContractIntegrationPlan(ledger, live, request), prepared);
      };
      const settled = ledger.transaction(() => {
        if (!current()) return denied();
        return settleEffect(ledger, this.#find(ref)!, { key: prepared.operationKey, token: effect.token, outcome: 'succeeded',
          evidence: '应用读回实际整合候选及每项独立提交的变动路径与文件快照。',
          result: { candidateOid: proof.candidateOid, baseOid: prepared.baseOid, commits: claimed } });
      });
      if (!settled.ok) return settled;
      return this.#recordExecutionContract(value, eventKey,
        { kind: 'execution-contract-integrated', parentTask: request.parentTask, operationKey: prepared.operationKey,
          contractSha256: prepared.contractSha256, proof: artifact }, current,
        { roleId: 'convener', originId: request.originId, parentTaskId: request.parentTask.taskId });
    } catch (error) { return fail('execution-contract-integration-stale', message(error)); }
  }

  failExecutionContractIntegration(ref: DurableInstanceRef, reservation: DurableExecutionContractIntegrationReservation,
    reason: string, isCurrent: () => boolean): DurableResult<DurableEffectClaim> {
    const ledger = this.#ledger;
    return ledger.transaction(() => {
      const value = this.#find(ref);
      const key = reservation.plan.operationKey;
      const effect = ledger.effect(ref.instanceId, key);
      if (!value || !this.#owns(value) || !isCurrent() || activeAction(value) !== 'operations-implementation'
        || effect?.intent.kind !== 'execution-contract-integration' || effect.intent.stepId !== value.stepId || effect.intent.attempt !== value.attempt
        || effect.state !== 'claimed' || effect.token !== reservation.claim.token || !reason.trim())
        return fail('execution-contract-integration-stale', '仅当前整合作用可以保留待核对结果。');
      return settleEffect(ledger, value, { key, token: effect.token, outcome: 'unknown', evidence: reason.slice(0, 1800) });
    });
  }

  #a11ParkedParentReport(value: StoredInstance, event: DurableCapabilityEvent): boolean {
    const disposition = a11DispositionProjection(this.#ledger, value);
    return disposition?.state === 'parked' && event.input.kind === 'task-report' && sameTask(event.input.task, disposition.parentTask);
  }

  async #verifyStandardAuthority(value: StoredInstance, basis: DurableStandardRework['basis'], roleId: string): Promise<DurableResult<true>> {
    const authority = await this.#verifyImplementationAuthority(value);
    if (!authority.ok) return authority;
    try {
      const approved = this.#ledger.fact(value.ref.instanceId, value.graph!.proofs['proposal-approved']!);
      const decision = approved?.fact.kind === 'capability-event' ? approved.fact.event.input : undefined;
      if (approved?.receipt.state !== 'consumed' || decision?.kind !== 'card-decided' || decision.decision !== 'approve'
        || decision.requestId !== value.graph?.approvedProposalRequestId || decision.decisionValues !== undefined && !basis.proposal) {
        return fail('workflow-standard-authority-unverified', '无法核对本次已批准的 A6 决定。');
      }
      const prepared = this.#ledger.fact(value.ref.instanceId, 'card-prepared:' + decision.requestId);
      const card = prepared?.fact.kind === 'capability-event' ? prepared.fact.event.input : undefined;
      if (prepared?.receipt.state !== 'consumed' || card?.kind !== 'card-prepared' || card.card.digest !== decision.digest
        || card.card.generation !== decision.generation || !card.card.documents.some(document => equal(document, basis.roster))) {
        return fail('workflow-standard-authority-unverified', '无法核对本次批准的 A6 卡和名单。');
      }
      await Promise.all(card.card.documents.map(document => this.#captureEffective(value, document)));
      const roster = await loadLatestRoster({ projectRoot: value.projectRoot, flowId: value.graph!.flowId!,
        evidenceCollectorRoleId: evidenceAuditConfiguration(value)?.collectorRoleId });
      if (!roster.ok || !equal(basis.roster, { path: roster.path, sha256: roster.sha256 })
        || roleId !== 'verifier' && !roster.roster.roles.some(entry => entry.id === roleId)) {
        return fail('workflow-standard-authority-drift', '原独立质检及已批准名单无法复核。');
      }
      return await this.#verifyImplementationGit(value, basis.baseline.oid);
    } catch { return fail('workflow-standard-authority-drift', '原已批准 A6 材料、团队依据或基线无法复核。'); }
  }

  async #readStandardOriginal(value: StoredInstance, task: DurablePendingTask, path: string,
    references: readonly DurableEvidenceRef[]): Promise<DurableResult<Evidence | undefined>> {
    const unverified = () => fail('workflow-standard-original-unverified', '当前标准存在、曾写入或已引用，但无法由原任务回执核实字节。');
    const writes = this.#ledger.effects(value.ref.instanceId).filter(effect => effect.intent.kind === 'task-write'
      && effect.intent.stepId === task.stepId && effect.intent.attempt === task.attempt && sameTask(effect.intent.task, task.task)
      && equal(effect.intent.expected?.paths, [path]) && effect.state !== 'not-started');
    let stat;
    try {
      for (const directory of ['docs', 'docs/quality']) {
        const parent = await lstat(join(value.projectRoot, directory));
        if (!parent.isDirectory() || parent.isSymbolicLink()) return unverified();
      }
      stat = await lstat(join(value.projectRoot, path));
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' && !references.length && !writes.length ? ok(undefined) : unverified();
    }
    if (!stat.isFile() || stat.isSymbolicLink()) return unverified();
    try {
      const bytes = await readProjectFile(value.projectRoot, path, MaxEvidenceBytes);
      const ref = { path, sha256: digest(bytes) };
      if (references.some(reference => !equal(reference, ref)) || !writes.some(effect => effect.state === 'succeeded'
        && effect.result?.outcome === 'succeeded' && effect.result.key === effect.intent.key && effect.result.token === effect.token
        && effect.intent.expected?.contentSha256 === ref.sha256)) return unverified();
      return ok({ ref, bytes });
    } catch { return unverified(); }
  }

  async #verifyStandardClose(value: StoredInstance, event: DurableCapabilityEvent): Promise<DurableResult<{
    original?: Evidence; rework?: DurableStandardRework; basis: DurableStandardRework['basis']; entry: number;
  }>> {
    const invalid = () => fail('workflow-standard-close-unverified', '签发须绑定当前质检任务、原正式回交、实际送达和预检路径。');
    const input = event.input;
    if (input.kind !== 'task-closed' || input.outcome !== 'accepted') return invalid();
    const ledger = this.#ledger;
    const id = value.ref.instanceId;
    const task = value.graph?.tasks.find(row => sameTask(row.task, input.task));
    if (!task?.report || task.state !== 'reported' || task.outcome || task.capability !== 'independent-standard'
      || !task.reviewWritePath || !new RegExp('^docs/quality/' + event.flowId + '-criteria-v[1-9][0-9]*\\.md$').test(task.reviewWritePath)
      || value.graph?.flowId !== event.flowId || task.flowId !== event.flowId || value.stepId !== task.stepId || value.attempt !== task.attempt
      || event.stepId !== task.stepId || event.attempt !== task.attempt || value.status !== 'waiting' || value.engine !== 'healthy' || !this.#owns(value)
      || event.source.roleId !== 'host' || event.source.originId !== task.taskId || event.source.parentTaskId !== id
      || task.report.key !== input.reportKey || input.tipOid !== undefined) return invalid();
    const row = ledger.fact(id, input.reportKey);
    const source = row?.fact.kind === 'capability-event' ? row.fact.event : undefined;
    const report = runtimeReportFromEvidence(ledger, value, task.report.evidence);
    const effect = ledger.effect(id, 'model:' + task.taskId);
    if (!source || row?.receipt.state === 'ignored' || source.stepId !== task.stepId || source.attempt !== task.attempt
      || source.input.kind !== 'task-report' || !sameTask(source.input.task, task.task) || !equal(source.input.evidence, task.report.evidence)
      || report?.origin !== 'submitted-report' || report.status !== 'completed' || report.taskId !== task.taskId || report.source?.roleId !== task.roleId
      || source.source.roleId !== task.roleId || source.source.originId !== report.source.turnId || source.source.parentTaskId !== task.taskId
      || effect?.intent.kind !== 'model-send' || effect.intent.stepId !== task.stepId || effect.intent.attempt !== task.attempt
      || !sameTask(effect.intent.task, task.task) || effect.intent.expected?.roleId !== task.roleId || effect.intent.expected?.runtime !== report.source.runtime
      || effect.state !== 'succeeded' || effect.result?.outcome !== 'succeeded' || effect.result.result?.turnId !== report.source.turnId) return invalid();
    const capabilities = task.verificationCapabilities;
    if (!verificationCapabilitiesValid(capabilities, true) || capabilities.stage !== 'A12a') {
      return fail('verification-capabilities-invalid', '原 A12a 能力快照无法核对。');
    }
    const basis = standardReworkBasis(ledger, value);
    if (!basis || task.baselineOid !== basis.baseline.oid) return invalid();
    const previous = standardReworkProjection(ledger, value);
    if (previous && (!equal(previous.basis, basis) || !equal(previous.capabilities, capabilities) || previous.task.roleId !== task.roleId)) {
      return fail('workflow-standard-authority-drift', '原 A12a 的批准依据、质检或能力已变化，须沿原处置核对。');
    }
    const authority = await this.#verifyStandardAuthority(value, basis, task.roleId);
    if (!authority.ok) return authority;
    const snapshot = this.getEvidence(value.ref, task.report.evidence) as { artifacts?: readonly DurableEvidenceRef[] };
    const refs = [...(input.documents ?? []), ...(snapshot.artifacts ?? [])];
    const observed = await this.#readStandardOriginal(value, task, task.reviewWritePath, refs);
    if (!observed.ok) return observed;
    const original = observed.value;
    const checked = original ? readVerificationPlan(original.ref, original.bytes, event.flowId, capabilities,
      implementationItems(value, this.#ledger).filter(item => item.roleId !== task.roleId), true, 'issue')
      : fail('workflow-standard-original-missing', `当前正式回交未交付本次唯一预检文件 ${task.reviewWritePath}。请在新分配路径交付完整标准。`);
    const diagnostic = !checked.ok ? { code: checked.code, message: checked.message }
      : basis.proposal && original && !this.#reviewMatchesProposal(original.bytes.toString('utf8'), basis.proposal)
        ? { code: 'workflow-review-proposal-decision-mismatch', message: '标准 YAML 前置区中的 proposalDecisionDigest 或 decisionValues 与当前批准的 A6 选择不一致。请按所附批准值修订。' }
        : undefined;
    const rework: DurableStandardRework | undefined = diagnostic ? {
      task: task.task, reportKey: task.report.key, report: task.report.evidence, turnId: report.source.turnId,
      stepId: value.stepId, entry: value.entry, expectedPath: task.reviewWritePath,
      ...(original ? { original: original.ref } : { missingOriginal: true }),
      diagnostic: { code: diagnostic.code, message: diagnostic.message.slice(0, 1800) },
      basis, capabilities, capabilitiesDigest: digest(stableJson(capabilities)), ...standardReworkBudget(ledger, value),
    } : undefined;
    return ok({ original, rework, basis, entry: value.entry });
  }

  async #submitCapability(ref: DurableInstanceRef, event: DurableCapabilityEvent, isCurrent?: () => boolean,
    trustedEnvironment = false, trustedBlockedRouting = false, observedEvidence?: Evidence, trustedExecutionContract = false): Promise<DurableResult<DurableFactReceipt>> {
    const ledger = this.#ledger;
    const value = this.#find(ref);
    if (!value) return fail('workflow-not-found', '作用域与已有实例不匹配。');
    if (!recoveryCheckpointMatches(ledger, value)) return fail('workflow-recovery-checkpoint-invalid', '当前执行缺少匹配的恢复检查点。');
    const submitted = event;
    const executionContract = executionContractProjection(ledger, value);
    const closingStandard = !executionContract && proposalQuestionGroupsEnabled(value) && submitted.input.kind === 'task-closed'
      && submitted.input.task.stage === 'A12a' && submitted.input.outcome === 'accepted';
    const standardRequestDigest = closingStandard ? digest(stableJson(submitted)) : undefined;
    const decision = event.input.kind === 'card-decided' ? event.input : undefined;
    const sourceStale = () => fail('capability-source-stale', '原应用来源或授权已变化。');
    if ((event.input.kind.startsWith('execution-contract-') || event.input.kind === 'implementation-dispatch' && event.input.contractWorktree)
      && (!trustedExecutionContract || !isCurrent?.())) return sourceStale();
    if (decision && !isCurrent?.()) return sourceStale();
    if (recoveryEvent(event.input) && (!trustedEnvironment || !isCurrent?.())) return sourceStale();
    if (blockedScopeEvent(event.input) && (!trustedBlockedRouting || !isCurrent?.())) return sourceStale();
    const disposition = a11DispositionProjection(ledger, value);
    if (disposition?.state === 'resumed' && (event.key === disposition.childReport.key || event.key === disposition.parentReport?.key))
      return ok({ key: event.key, state: 'ignored', reason: '原回交保留为历史，本次恢复需要新的正式回交。' });
    let fact: Extract<DurableFact, { kind: 'capability-event' }> = { kind: 'capability-event', source: 'host', key: event.key, stepId: event.stepId, attempt: event.attempt, event };
    const replay = (original: ReturnType<DurableLedger['fact']>): DurableResult<DurableFactReceipt> | undefined => {
      if (!original) return;
      if (equal(original.fact, fact) || (decision || event.input.kind === 'execution-contract-decided')
        && original.fact.kind === 'capability-event' && equal(original.fact.event, event)) {
        return ok(original.receipt);
      }
      const prior = original.fact.kind === 'capability-event' ? original.fact.event : undefined;
      if (standardRequestDigest && prior?.input.kind === 'standard-rework-recorded' && prior.input.requestDigest === standardRequestDigest) {
        return ok(original.receipt);
      }
      if (closingStandard && submitted.input.kind === 'task-closed' && !submitted.input.documents?.length
        && prior?.input.kind === 'task-closed' && equal({ ...prior, input: { ...prior.input, documents: submitted.input.documents } }, submitted)) {
        return ok(original.receipt);
      }
      if (prior?.input.kind === 'implementation-dispatch' && event.input.kind === 'implementation-dispatch'
        && isCurrent?.() && event.source.roleId === 'convener' && prior.source.roleId === 'convener'
        && event.source.parentTaskId === prior.source.parentTaskId && equal(prior.input, event.input)
        && prior.flowId === event.flowId && prior.stepId === event.stepId && prior.attempt === event.attempt) return ok(original.receipt);
      if (prior?.input.kind === 'environment-recovery-dispatch' && event.input.kind === 'environment-recovery-dispatch'
        && prior.input.dispatch.requestId === event.input.dispatch.requestId && prior.input.dispatch.roleId === event.input.dispatch.roleId
        && prior.stepId === event.stepId && prior.attempt === event.attempt
        && equal(prior.input.dispatch.parentTask, event.input.dispatch.parentTask)) return ok(original.receipt);
      return fail('fact-key-conflict', '同一事实键已绑定其他内容。');
    };
    const previous = replay(ledger.fact(ref.instanceId, event.key));
    if (previous) return previous;
    if ((blockedRoutingProjection(ledger, value) || disposition?.retest && disposition.state === 'parked')
      && !blockedScopeEvent(event.input) && !this.#a11ParkedParentReport(value, event)) {
      return fail('workflow-blocked-scope-parked', '当前节点等待实际阻塞决定或原授权恢复。');
    }
    if (revisionParksNode(value)) return fail('document-revision-node-parked', '当前节点正在处理内置文件修订。');
    const card = value.graph?.card;
    if (decision && (!card || card.requestId !== decision.requestId || card.digest !== decision.digest
      || card.generation !== decision.generation || !decisionProvenanceMatches(decision.authority, decision.provenance, card))) {
      return fail('capability-card-decision-invalid', '决定未匹配当前卡、代次或受限委托证据。');
    }
    const evidence: Evidence[] = observedEvidence ? [observedEvidence] : [];
    try {
      let standardClose: { basis: DurableStandardRework['basis']; entry: number } | undefined;
      if (closingStandard && submitted.input.kind === 'task-closed') {
        const checked = await this.#verifyStandardClose(value, submitted);
        if (!checked.ok) return checked;
        standardClose = checked.value;
        if (checked.value.original) evidence.push(checked.value.original);
        event = { ...submitted, input: checked.value.rework
          ? { kind: 'standard-rework-recorded', task: submitted.input.task, requestDigest: standardRequestDigest!, rework: checked.value.rework }
          : { ...submitted.input, documents: [checked.value.original!.ref] } };
        fact = { ...fact, event };
      }
      const input = event.input;
      let intentPath: string | undefined;
      if (input.kind === 'task-report' && input.evidenceHandbackKey) {
        const formal = evidenceFormalRecoveryProjection(ledger, value);
        const currentHandback = formal?.key === input.evidenceHandbackKey
          ? await this.verifyEvidenceFormalRecovery(ref, input.task, input.evidenceHandbackKey)
          : await this.verifyEvidenceCollectionHandback(ref, input.task, input.evidenceHandbackKey);
        if (!currentHandback.ok) return currentHandback;
      }
      const preflight = input.kind === 'environment-missing' && input.missing.origin === 'preflight' ? input.missing : undefined;
      if (input.kind === 'environment-missing' || input.kind === 'environment-recovery-dispatch'
        || input.kind === 'environment-recovery-settled' && input.settlement.outcome.kind !== 'blocked') {
        const missing = input.kind === 'environment-missing' ? input.missing : recoveryMissing(ledger, value)?.missing;
        if (!missing || !validMissingEvidence(missing)) return fail('environment-recovery-evidence-invalid', '缺少应用确认的依赖与报告证据。');
        const checked = await this.#verifyRecoveryArtifacts(value, missing);
        if (!checked.ok) return checked;
        if (preflight && !await assessmentJournalIsUndispatched(value.projectRoot, preflight.basis.assessmentTask.taskId)) {
          return fail('environment-preflight-assessment-started', '应用派发账本已有本次任务，或无法核对尚未派发状态。');
        }
        if (input.kind !== 'environment-missing') {
          const authority = await this.#verifyImplementationAuthority(value);
          if (!authority.ok) return authority;
        }
        if (input.kind === 'environment-recovery-settled' && input.settlement.outcome.kind === 'restored') {
          const result = input.settlement.outcome;
          const verified = this.getEvidence(ref, result.verification) as Record<string, unknown> | undefined;
          if (verified?.kind !== 'npm-local-executable-verified' || verified.candidateOid !== missing.basis.candidateOid
            || !equal(verified.criteria, missing.basis.criteria) || !equal(verified.manifest, missing.manifest) || !equal(verified.lock, missing.lock)
            || verified.taskId !== input.settlement.childTask?.taskId || verified.commandReceiptId !== result.commandReceiptId
            || verified.executable !== missing.condition.executable) {
            return fail('environment-recovery-verification-invalid', '安装结果缺本任务对同候选和实际本地执行入口的复测。');
          }
        }
      }
      if (activeAction(value) === 'operations-implementation') {
        const checked = await this.#verifyImplementationEvent(value, event);
        if (!checked.ok) return checked;
      }
      if (evidenceAuditConfiguration(value) && activeAction(value) === 'independent-assessment'
        && (input.kind === 'task-report' || input.kind === 'task-closed')) {
        const audit = evidenceAuditProjection(ledger, value);
        if (!audit) return fail('evidence-audit-dispatch-held', '正式审计缺当期收口证据。');
        const reported = assessmentDispositionEnabled(value) && input.kind === 'task-report'
          ? runtimeReportFromEvidence(ledger, value, input.evidence) : undefined;
        if (reported?.origin !== 'submitted-report' || reported.status !== 'blocked') {
          const checked = await this.#verifyCurrentAudit(value, audit);
          if (!checked.ok) return checked;
        }
      }
      if (activeAction(value) === 'confirm-intent' &&
        (event.input.kind === 'card-prepared' || event.input.kind === 'card-decided' && event.input.decision === 'approve')) {
        const currentDraft = await this.prepareDirectIntentGate(ref);
        if (!currentDraft.ok) return currentDraft;
        intentPath = currentDraft.value?.path;
        const documents = event.input.kind === 'card-prepared' ? event.input.card.documents : value.graph?.card?.documents;
        if (currentDraft.value) {
          const { path, sha256 } = currentDraft.value;
          if (!documents?.some(document => document.path === path && document.sha256 === sha256)) {
            return fail('workflow-intent-draft-drift', '意图确认卡未绑定当前有效的意图稿及摘要。');
          }
        }
      }
      for (const item of capabilityEvidence(event)) {
        if (!evidence.some(captured => equal(captured.ref, item))) evidence.push(await this.#capture(value, item));
      }
      if (input.kind === 'archive-verified') {
        const audit = evidenceAuditProjection(ledger, value);
        const accepted = audit?.acceptedMissingEvidence ?? [];
        const captured = (ref: DurableEvidenceRef) => evidence.find(item => equal(item.ref, ref))?.bytes;
        if (!equal(input.acceptedMissingEvidence ?? [], accepted)
          || accepted.length && (!audit || audit.state !== 'audited' || !(await this.#verifyCurrentAudit(value, audit)).ok
            || !acceptsExactMissingEvidence(captured(input.report), accepted) || !acceptsExactMissingEvidence(captured(input.archive), accepted))) {
          return fail('evidence-audit-exception-archive-invalid', '归档和审计正文须保留当前本人接受未验证清单及原决定引用。');
        }
      }
      if (activeAction(value) === 'independent-assessment' && input.kind === 'task-closed' && input.outcome === 'accepted') {
        const audit = evidenceAuditProjection(ledger, value);
        const accepted = audit?.acceptedMissingEvidence ?? [];
        const author = value.graph?.tasks.find(row => sameTask(row.task, input.task));
        const report = evidence.find(item => item.ref.path === author?.reviewWritePath);
        if (accepted.length && !acceptsExactMissingEvidence(report?.bytes, accepted))
          return fail('evidence-audit-exception-report-invalid', '独立审计正文须逐项标明客户接受未验证及原决定引用。');
      }
      if (input.kind === 'card-prepared' && input.card.cardKind === 'intent-confirm') {
        const actual = intentPath ?? (await readIntentEntryFacts({ projectRoot: value.projectRoot, flowId: event.flowId })).productIntentPath;
        const checked = this.#verifyIntentDecisionCard(input.card, actual, evidence);
        if (!checked.ok) return checked;
      }
      if (input.kind === 'card-prepared' && input.card.cardKind === 'proposal'
        && !this.#proposalCardMatchesMaterials(value, input.card, event.flowId, evidence)) {
        return fail('workflow-proposal-decision-fields-drift', 'A6 定案选项须来自当前正式意图与提案。');
      }
      const currentProposal = currentProposalDecision(ledger, value);
      const eventStep = value.definition.steps[event.stepId];
      const reviewAction = eventStep && 'action' in eventStep ? eventStep.action : undefined;
      if (reviewAction === 'author-proposal' && input.kind === 'task-closed' && input.outcome === 'accepted') {
        const revision = proposalRevisionContext(ledger, value);
        if (revision) {
          const prefix = 'docs/proposals/' + event.flowId + '-proposal-v';
          const proposals = input.documents?.filter(document => document.path.startsWith(prefix)
            && /^[1-9][0-9]*\.md$/.test(document.path.slice(prefix.length))) ?? [];
          const version = Number(proposals[0]?.path.slice(prefix.length, -3));
          if (proposals.length !== 1 || !Number.isSafeInteger(version) || version <= revision.version) {
            return fail('workflow-proposal-revision-version-required', 'A5 修订须提供本次实际退回版本 v' + revision.version + ' 之后的新提案文件。');
          }
        }
      }
      const auditConfigured = !!evidenceAuditConfiguration(value);
      if (!standardClose && input.kind === 'task-closed' && input.outcome !== 'rework' && (blockedRoutingEnabled(value) || auditConfigured || executionContract)
        && reviewAction === 'independent-standard') {
        const assigned = value.graph?.tasks.find(task => sameTask(task.task, input.task));
        const standard = evidence.find(item => item.ref.path === assigned?.reviewWritePath);
        if (assigned?.verificationCapabilities && standard) {
          const plan = readVerificationPlan(standard.ref, standard.bytes, event.flowId, assigned.verificationCapabilities,
            implementationItems(value, this.#ledger).filter(item => item.roleId !== assigned.roleId), auditConfigured || !!executionContract, 'issue',
            !!executionContract);
          if (!plan.ok && input.outcome === 'accepted') return plan;
          if (input.outcome === 'accepted' && executionContract && (!executionContract.review || !plan.ok
            || !equal(plan.value.requirements, executionContract.review.contract.acceptance)
            || !this.#ledger.effects(ref.instanceId).some(effect => effect.state === 'succeeded' && effect.intent.kind === 'task-write'
              && sameTask(effect.intent.task, input.task) && equal(effect.intent.expected?.paths, [standard.ref.path])
              && effect.intent.expected?.contentSha256 === standard.ref.sha256)))
            return fail('execution-contract-standard-drift', '独立验收签发须沿用已批准的完整行为、能力、写域和证据，并引用当前实际文件写入。');
          const missing = plan.ok && unavailableVerification(plan.value);
          if (missing && !auditConfigured) {
            const opened = await this.prepareBlockedScopeChange(ref, { task: input.task, document: standard.ref,
              capability: missing.capability, reason: missing.reason ?? '应用核对能力不可用。' }, isCurrent ?? (() => true));
            return opened.ok ? fail('verification-capability-unavailable', '已创建当前能力不可用的应用处置卡，暂缓签发。') : opened;
          }
        } else if (input.outcome === 'accepted') {
          return fail('verification-plan-invalid', '缺本次正式标准与应用能力依据。');
        }
      }
      if (!standardClose && currentProposal && input.kind === 'task-closed' && input.outcome !== 'rejected'
        && (reviewAction === 'independent-standard' || reviewAction === 'independent-assessment')) {
        const suffix = reviewAction === 'independent-standard' ? 'criteria' : 'report';
        const document = evidence.find(item => item.ref.path.startsWith('docs/quality/' + event.flowId + '-' + suffix + '-v'));
        if (!document || !this.#reviewMatchesProposal(document.bytes.toString('utf8'), currentProposal)) {
          return fail('workflow-review-proposal-decision-mismatch', '正式验收文档须沿用当前批准的 A6 选择与摘要。');
        }
      }
      const closingWorkspace = input.kind === 'task-closed' && activeAction(value) === 'independent-assessment'
        ? acceptanceWorkspaceProjection(ledger, value) : undefined;
      if (closingWorkspace?.receipt && !closingWorkspace.closeReceipt && input.kind === 'task-closed'
        && sameTask(input.task, closingWorkspace.basis.assessmentTask)) {
        const close = ledger.effect(ref.instanceId, closingWorkspace.closeKey);
        if (input.outcome !== 'rejected' || close?.state !== 'unknown' || close.intent.kind !== 'acceptance-workspace-close'
          || !sameTask(close.intent.task, input.task)) {
          return fail('acceptance-workspace-preview-still-open', '本次验收的回环预览尚未核对关闭。');
        }
      }
      if (workflowOwnsDispatch(value) && activeAction(value) === 'independent-assessment'
        && event.input.kind === 'task-closed' && event.input.outcome !== 'rejected') {
        const { tipOid, outcome, documents } = event.input;
        const prefix = 'docs/quality/' + event.flowId + '-report-v';
        const identified = evidence.find(item => item.ref.path.startsWith(prefix));
        const document = identified && /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(identified.bytes.toString('utf8'));
        const header = document && parseDocument(document[1]!, { uniqueKeys: true });
        const facts = header && !header.errors.length ? header.toJS({ maxAliasCount: 0 }) as Record<string, unknown> : undefined;
        if (!facts || facts.outcome !== outcome || facts.candidateOid !== tipOid) {
          return fail('capability-review-candidate-mismatch', '独立验收报告须记录同一候选的提交与正式结论。');
        }
        if ((blockedRoutingEnabled(value) || auditConfigured) && outcome === 'accepted') {
          const plan = currentVerificationPlan(ledger, value);
          const independent = plan?.requirements.filter(row => row.stage === 'A12b');
          const excepted = new Set(evidenceAuditProjection(ledger, value)?.acceptedMissingEvidence?.map(row => row.requirementId) ?? []);
          const required = independent && [...new Set(independent.filter(row => !excepted.has(row.id)).map(row => row.id))].sort();
          if (!independent?.length || !Array.isArray(facts.verifiedCriteria) || !equal([...facts.verifiedCriteria].sort(), required)) {
            return fail('verification-assessment-proof-required', '正式独立验收报告未逐项回交当前签发要求。');
          }
          const actual = closingWorkspace;
          if (independent!.some(row => row.capability === 'workspace-browser' && (!actual?.browserEvidence?.captureReceiptIds?.length
            || !actual.browserEvidence.checks.includes(row.id)) || row.capability === 'workspace-build' && actual?.receipt?.kind !== 'acceptance-workspace-run'
            || row.capability === 'workspace-preview' && (!actual?.receipt || !actual.closeReceipt))) {
            return fail('verification-assessment-proof-required', '当前候选缺签发标准所需的实物构建、预览关闭或实际浏览器证据。');
          }
        }
        if (outcome === 'accepted' && workspaceWasPrepared(ledger, value, event.input.task.taskId)) {
          const workspace = closingWorkspace;
          if (!workspace?.binding || !workspace.receipt || !workspace.closeReceipt || workspace.state !== 'ready-for-review'
            || !sameTask(event.input.task, workspace.basis.assessmentTask) || tipOid !== workspace.basis.candidateOid) {
            return fail('acceptance-workspace-proof-required', '本次独立验收缺获批实际操作、回环预览或关闭核验。');
          }
          const acceptedBrowserEvidence = workspace.browserEvidence?.artifacts;
          if (workspace.binding.requiresBrowserEvidence && (!acceptedBrowserEvidence?.length || acceptedBrowserEvidence.some(item =>
            !documents?.some(document => equal(document, item))))) {
            return fail('acceptance-workspace-browser-proof-required', '本次验收标准需要实际浏览器操作及已复核的附件。');
          }
          const head = await this.#verifyImplementationGit(value, workspace.basis.candidateOid);
          if (!head.ok) return head;
          const pathFromProject = (absolute: string) => relative(value.projectRoot, absolute).replaceAll('\\', '/');
          if (workspace.receipt.kind === 'acceptance-workspace-static-run') {
            const requirements = workspace.binding.staticRequirements!;
            if (requirements.build || requirements.requireDeliveryStartup || requirements.requireLogicTest) {
              return fail('acceptance-workspace-static-check-required', '静态准备不能证明签发标准要求的实际构建、交付启动或逻辑测试。');
            }
            if (requirements.deliveryStartup && facts.deliveryStartup !== 'not-verified') {
              return fail('acceptance-workspace-static-startup-missing', '验收报告须单列交付启动器状态 deliveryStartup: not-verified。');
            }
            const verified = await this.#verifyStaticWorkspaceOutput(value, workspace.receipt);
            if (!verified.ok) return verified;
          } else {
            await this.#capture(value, { path: pathFromProject(join(workspace.binding.outputRoot, 'index.html')),
              sha256: workspace.receipt.build.entrySha256 });
          }
          const [criteriaBytes, , ...attachments] = await Promise.all([
            this.#capture(value, workspace.basis.criteria),
            this.#capture(value, { path: pathFromProject(workspace.binding.launcherPath), sha256: workspace.binding.launcherSha256 }),
            ...(acceptedBrowserEvidence ?? []).map(item => this.#capture(value, item)),
          ]);
          if (workspace.binding.browserEvidenceSource === 'application-browser'
            && !this.#browserEvidenceMatchesStandard(workspace, event.flowId, criteriaBytes, attachments,
              blockedRoutingEnabled(value) ? currentVerificationPlan(ledger, value)?.requirements
                .filter(row => row.stage === 'A12b' && row.capability === 'workspace-browser').map(row => row.id) : undefined)) {
            return fail('acceptance-workspace-browser-proof-required', '当前 P0 标准缺少同一应用浏览器回合的实际证据与元数据。');
          }
        }
      }
      let intentId: string | undefined;
      let confirmedRoster: Awaited<ReturnType<typeof loadLatestRoster>> | undefined;
      if (event.input.kind === 'stage-request' && activeAction(value) === 'observe-existing') {
        const paths = event.input.existingPaths;
        const head = value.graph?.observedHead;
        if (!head || !oidValid(head) || !paths?.length || paths.length > 5 || paths.some(path => !safePath(path))
          || value.graph?.customerPurpose === 'new-work' || !event.input.reason?.trim()) {
          return fail('workflow-existing-purpose-unverified', '变更须绑定真实请求、理由及已存在的模块文件。');
        }
        const owners = await deriveDurablePathBWriteSets({ projectRoot: value.projectRoot, flowId: event.flowId, scopeFiles: paths });
        if (!owners.ok) return owners;
        if (!await trackedFiles(value.projectRoot, head, paths)) return fail('workflow-existing-purpose-unverified', '既有范围须核验到具体已追踪的普通文件。');
      }
      if (event.input.kind === 'task-bound' && (activeAction(value) === 'independent-standard' || activeAction(value) === 'independent-assessment')) {
        if (executionContract && event.input.task.roleId !== 'verifier')
          return fail('capability-task-role-invalid', '新版验收任务只由实际独立验收官负责。');
        if (!executionContract) {
          const roster = await loadLatestRoster({ projectRoot: value.projectRoot, flowId: event.flowId, evidenceCollectorRoleId: evidenceAuditConfiguration(value)?.collectorRoleId });
          const step = value.definition.steps[event.stepId];
          const role = step && 'action' in step ? step.role ?? 'verifier' : undefined;
          const explicit = role !== undefined && role !== 'independent-reviewer';
          if (!roster.ok || (explicit ? role !== event.input.task.roleId || role !== 'verifier' && !roster.roster.roles.some(entry => entry.id === role)
            : reviewRoleIdOfRoster(roster.roster) !== event.input.task.roleId)
            || value.graph?.proposalRoster && !equal(value.graph.proposalRoster, { path: roster.path, sha256: roster.sha256 })) {
            return fail('capability-task-role-invalid', '独立验收角色须来自当前已核验名单。');
          }
        }
      }
      if (decision && activeAction(value) === 'confirm-intent') {
        const facts = await readIntentEntryFacts({ projectRoot: value.projectRoot, flowId: event.flowId });
        if (!facts.productIntentId || !facts.intentEntryExists || facts.intentEntryIntentId !== facts.productIntentId
          || !card?.documents.some(item => item.path === facts.productIntentPath)
          || !card.documents.some(item => item.path === facts.intentEntryPath)) {
          return fail('intent-entry-missing', '产品意图缺少匹配的真实意图入口。');
        }
        intentPath = facts.productIntentPath;
      }
      if (event.input.kind === 'task-closed' && event.input.outcome === 'accepted' && activeAction(value) === 'author-intent') {
        const actual = await readIntentEntryFacts({ projectRoot: value.projectRoot, flowId: event.flowId });
        if (!actual.productIntentId || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(actual.productIntentId)) {
          return fail('intent-document-invalid', '正式产品意图缺有效 intentId。');
        }
        intentId = actual.productIntentId;
      }
      if (decision && activeAction(value) === 'confirm-proposal') {
        const roster = await loadLatestRoster({ projectRoot: value.projectRoot, flowId: event.flowId, evidenceCollectorRoleId: evidenceAuditConfiguration(value)?.collectorRoleId });
        const documents = card?.documents ?? [];
        const paths = documents.map(item => item.path);
        const approved = ledger.facts(ref.instanceId).findLast(row => row.receipt.state === 'consumed'
          && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'card-decided'
          && row.fact.event.input.decision === 'approve' && row.fact.key === value.graph?.proofs['intent-approved']);
        const approvedDecision = approved?.fact.kind === 'capability-event' && approved.fact.event.input;
        const approvedPreparation = approvedDecision && approvedDecision.kind === 'card-decided'
          ? ledger.fact(ref.instanceId, 'card-prepared:' + approvedDecision.requestId)?.fact : undefined;
        const approvedIntent = approvedPreparation?.kind === 'capability-event' && approvedPreparation.event.input.kind === 'card-prepared'
          ? approvedPreparation.event.input.card.documents : undefined;
        if (!roster.ok || !documents.some(item => item.path === roster.path && item.sha256 === roster.sha256)
          || ![roster.roster.intent, roster.roster.proposal, roster.roster.architecture].every(path => paths.includes(path))
          || !(roster.roster.modulesDoc ? paths.includes(roster.roster.modulesDoc)
            : paths.some(path => path.startsWith('docs/proposals/' + event.flowId + '-modules-v')))
          || !approvedIntent?.some(item => item.path === roster.roster.intent && documents.some(doc => equal(item, doc)))) {
          return fail('workflow-roster-drift', '任命名单须源自本次经确认的提案。');
        }
        if (decision.decision === 'approve') confirmedRoster = roster;
      }
      if (decision && card) {
        if (!isCurrent?.()) return sourceStale();
        for (const document of card.documents) {
          evidence.push(await this.#capture(value, document));
          if (!isCurrent()) return sourceStale();
        }
        if (card.cardKind === 'intent-confirm' && decision.decision === 'approve') {
          const checked = this.#verifyIntentDecisionCard(card, intentPath, evidence, true);
          if (!checked.ok) return checked;
        }
        if (card.cardKind === 'proposal' && !this.#proposalCardMatchesMaterials(value, card, event.flowId, evidence)) {
          return fail('workflow-proposal-decision-fields-drift', 'A6 定案选项须来自当前正式意图与提案。');
        }
        if (activeAction(value) === 'confirm-appointment') {
          const verified = await this.#verifyActivatedRoleDocuments(value);
          if (!verified.ok) return verified;
        }
      }
      if (event.input.kind === 'task-closed' && event.input.outcome === 'accepted' && activeAction(value) === 'activate-roles') {
        const verified = await this.#verifyActivatedRoleDocuments(value);
        if (!verified.ok) return verified;
      }
      return ledger.transaction(() => {
        if (isCurrent && !isCurrent()) return sourceStale();
        const original = replay(ledger.fact(ref.instanceId, event.key));
        if (original) return original;
        const current = this.#find(ref)!;
        if (!recoveryCheckpointMatches(ledger, current)) return fail('workflow-recovery-checkpoint-invalid', '当前执行缺少匹配的恢复检查点。');
        if (!this.#owns(current)) return fail('workflow-owner-conflict', '实例缺当前目录或仓库写占用。');
        if (revisionParksNode(current)) return fail('document-revision-node-parked', '当前节点正在处理内置文件修订。');
        const currentDisposition = a11DispositionProjection(ledger, current);
        if ((blockedRoutingProjection(ledger, current) || currentDisposition?.retest && currentDisposition.state === 'parked')
          && !blockedScopeEvent(event.input) && !this.#a11ParkedParentReport(current, event)) {
          return fail('workflow-blocked-scope-parked', '当前节点等待实际阻塞决定或原授权恢复。');
        }
        if (decision && !equal(current.graph?.card, card)) return sourceStale();
        if (standardClose && (current.engine !== 'healthy' || current.entry !== standardClose.entry
          || current.stepId !== event.stepId || current.attempt !== event.attempt
          || !equal(standardClose.basis, standardReworkBasis(ledger, current)))) return sourceStale();
        if (preflight) {
          const rootTreePresent = readdirSync(current.projectRoot).some(entry => entry.toLowerCase() === 'node_modules');
          if (rootTreePresent && preflight.installTarget !== 'assessment-private') {
            return fail('environment-preflight-install-tree-present', '当前工作树已存在 node_modules，保留原目录并继续正式验收。');
          }
          if (!rootTreePresent && preflight.installTarget === 'assessment-private') {
            return fail('environment-preflight-install-tree-changed', '原项目依赖目录状态已变化，需重新核对本次候选的安装位置。');
          }
        }
        const admitted = admitCapability(ledger, current, event, isCurrent !== undefined, trustedEnvironment, trustedBlockedRouting || !!standardClose,
          false, trustedExecutionContract);
        if (!admitted.ok) return admitted;
        if (current.graph && intentId) current.graph.proofs.intentId = intentId;
        if (current.graph && confirmedRoster?.ok && event.input.kind === 'card-decided') {
          current.graph.proposalRoster = { path: confirmedRoster.path, sha256: confirmedRoster.sha256 };
          current.graph.approvedProposalRequestId = event.input.requestId;
          current.graph.expectedRoles = confirmedRoster.roster.roles.map(role => role.id);
          current.graph.roleDocumentPaths = current.graph.expectedRoles.flatMap(id =>
            ['role-card.md', 'boundary.md', 'boundary.yaml'].map(name => '角色卡/' + id + '/' + name));
        }
        for (const item of evidence) ledger.saveEvidence(ref.instanceId, item.ref.sha256, item.bytes);
        ledger.save(current);
        ledger.saveFact(ref.instanceId, storedFact(decision || event.input.kind === 'execution-contract-decided'
          ? { ...fact, decisionRecordedAt: new Date().toISOString() } : fact, admitted.value));
        return admitted;
      });
    } catch (error) { return fail('capability-evidence-invalid', message(error)); }
  }

  completeIntentDecision(ref: DurableInstanceRef, input: DurableDecisionBinding, isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    if (!isCurrent?.() || !validKey(input.requestId) || !hashValid(input.digest) || !Number.isSafeInteger(input.generation)) {
      return Promise.resolve(fail('intent-decision-apply-stale', '原意图确认卡的项目状态已变化。'));
    }
    const { requestId, digest: cardDigest, generation } = input;
    const key = digest(stableJson([ref, requestId, cardDigest, generation]));
    const pending = this.#finishingIntent.get(key);
    if (pending) return pending;
    const operation = this.#completeIntentDecision(ref, input, isCurrent).finally(() => this.#finishingIntent.delete(key));
    this.#finishingIntent.set(key, operation);
    return operation;
  }

  async #completeIntentDecision(ref: DurableInstanceRef, input: DurableDecisionBinding,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const ledger = this.#ledger;
    const id = ref.instanceId;
    const key = 'intent-decision-applied:' + input.requestId;
    const stale = () => fail('intent-decision-apply-stale', '意图写回必须绑定已结算的当前批准请求。');
    const value = this.#find(ref);
    if (!value || !isCurrent()) return stale();
    const previous = ledger.fact(id, key);
    if (previous?.fact.kind === 'intent-decision-applied') {
      return previous.fact.digest === input.digest && previous.fact.generation === input.generation
        && previous.fingerprint === digest(stableJson(previous.fact)) ? ok(previous.receipt) : stale();
    }
    const saved = ledger.fact(id, 'card-decided:' + input.requestId);
    const prepared = ledger.fact(id, 'card-prepared:' + input.requestId);
    const decision = saved?.fact.kind === 'capability-event' ? saved.fact.event.input : undefined;
    const preparation = prepared?.fact.kind === 'capability-event' ? prepared.fact.event : undefined;
    const card = preparation?.input.kind === 'card-prepared' ? preparation.input.card : undefined;
    if (saved?.fact.kind !== 'capability-event' || !saved.fact.decisionRecordedAt || saved.receipt.state !== 'pending'
      || saved.fingerprint !== digest(stableJson(saved.fact)) || !prepared || prepared.receipt.state === 'ignored'
      || prepared.fingerprint !== digest(stableJson(prepared.fact))
      || decision?.kind !== 'card-decided' || decision.decision !== 'approve' || decision.digest !== input.digest
      || decision.generation !== input.generation || card?.cardKind !== 'intent-confirm' || !equal(value.graph?.card, card)
      || !decisionProvenanceMatches(decision.authority, decision.provenance, card)) return stale();
    const { stepId, attempt, flowId } = saved.fact.event;
    const stillCurrent = () => {
      const current = this.#find(ref);
      return isCurrent() && current?.status === 'waiting' && current.stepId === stepId && current.attempt === attempt
        && this.#owns(current) && activeAction(current) === 'confirm-intent' && equal(current.graph?.card, card);
    };
    if (!stillCurrent()) return stale();
    const documentRefs = card.payload?.documentRefs as WorkflowDocumentRef[] | undefined;
    const intentId = card.payload?.intentId;
    if (!Array.isArray(documentRefs) || typeof intentId !== 'string'
      || documentRefs.some(item => !item || typeof item.path !== 'string' || typeof item.sha256 !== 'string')
      || !equal(documentRefs.map(({ path, sha256 }) => ({ path, sha256 })), card.documents)) return stale();
    const at = saved.fact.decisionRecordedAt;
    const provenance = decision.provenance;
    const selected = [...(decision.selected ?? [])];
    const resolved = taskEvent('request.resolved', {
      requestId: input.requestId, decisionId: 'decision-' + input.requestId, workflowId: id, stage: 'A3',
      by: decision.authority === 'delegated-chief' ? 'chief-delegated' : 'customer', cardKind: 'intent-confirm',
      documentRefs, intentId, selectedOptionIds: selected, choice: 'confirm',
      ...(provenance?.source === 'delegated-chief' ? {
        actionSource: { kind: 'chief-delegated', actorRoleId: 'chief', originRoleId: preparation!.source.roleId,
          requestId: input.requestId, baseDigest: provenance.digest, delegationRevision: provenance.delegationRevision,
          disposition: 'select', selected, reason: provenance.reason, at },
      } : {}),
    }, () => new Date(at));
    try {
      const state = await readTaskState(value.projectRoot);
      const mirror = state.events.find(event => event.kind === 'request.resolved' && event.requestId === input.requestId);
      if (mirror && !equal({ ...mirror, at: resolved.at }, resolved)) {
        return fail('intent-decision-mirror-conflict', '意图写回的任务记录与已结算的决定不一致。');
      }
      for (const document of card.documents) {
        await this.#capture(value, document);
        if (!stillCurrent()) return stale();
      }
      const finalized = await this.withDomainOperation(ref, { stepId, attempt, flowId, operation: 'intent-card' },
        () => finalizeIntent({ projectRoot: value.projectRoot, flowId, workflowId: id, event: resolved }));
      if (!finalized.ok) return finalized;
      if (!finalized.value.ok) return fail(finalized.value.code, finalized.value.message);
      if (!stillCurrent()) return stale();
      if (!mirror) {
        const appended = await appendTaskEvent(value.projectRoot, resolved);
        if (!appended.ok) return fail('intent-decision-mirror-failed', appended.message);
      }
      return ledger.transaction(() => {
        if (!stillCurrent() || ledger.fact(id, saved.fact.key)?.fingerprint !== saved.fingerprint) return stale();
        const fact: DurableFact = { kind: 'intent-decision-applied', source: 'host', key, stepId, attempt,
          requestId: input.requestId, digest: input.digest, generation: input.generation, appliedAt: new Date().toISOString() };
        const receipt: DurableFactReceipt = { key, state: 'pending' };
        ledger.saveFact(id, storedFact(fact, receipt));
        return ok(receipt);
      });
    } catch (error) { return fail('intent-decision-apply-failed', message(error)); }
  }

  submit(ref: DurableInstanceRef, fact: DurableFact): Promise<DurableResult<DurableFactReceipt>> {
    return this.#submit(ref, fact);
  }

  decideRelease(ref: DurableInstanceRef, input: DurableReleaseDecisionInput,
    isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    if (!isCurrent?.() || !input.provenance || !decisionProvenanceMatches(input.provenance.source, input.provenance, input)) {
      return Promise.resolve(fail('release-decision-authority', '发布决定须来自当前应用确认卡的有权来源。'));
    }
    const { key, stepId, attempt, requestId, digest, generation, action, provenance } = input;
    return this.#submit(ref, { kind: 'release-decision', key, stepId, attempt, requestId, digest, generation, action,
      source: provenance.source, provenance }, isCurrent);
  }

  async #verifyReleaseDecision(value: StoredInstance, fact: Extract<DurableFact, { kind: 'release-decision' }>,
    isCurrent: () => boolean): Promise<DurableResult<true>> {
    const release = value.release;
    const snapshot = release?.snapshot;
    const stale = () => fail('release-preview-drift', '已验收候选、基线、发布证据或当前项目来源已变化。');
    if (value.status !== 'waiting' || !snapshot || !['approve', 'reject'].includes(fact.action)
      || !value.baseline || snapshot.baselineOid !== value.baseline.oid || snapshot.branch !== value.baseline.branch
      || value.implementation?.key !== snapshot.b3CloseKey || !equal(value.implementation.operatorReport, snapshot.operatorReport)) return stale();
    const ledger = this.#ledger;
    if (releaseCandidateOid(ledger, value) !== snapshot.tipOid) return stale();
    const documents = [snapshot.operatorReport, ...(snapshot.operatorReportArtifacts ?? [])];
    if (evidenceAuditConfiguration(value) || value.scope?.evidenceRequirements?.length) {
      const audit = evidenceAuditProjection(ledger, value);
      if (!audit || audit.state !== 'audited' || !(await this.#verifyCurrentAudit(value, audit)).ok) return stale();
    }
    if (activeAction(value) === 'customer-publish') {
      const recorded = this.listCapabilityEvents(value.ref).findLast(row => row.receipt.state === 'consumed'
        && row.event.input.kind === 'archive-verified' && row.event.input.tipOid === snapshot.tipOid)?.event.input;
      if (recorded?.kind !== 'archive-verified' || !equal(recorded.archive, snapshot.acceptanceArchive)
        || !equal(recorded.archive, value.graph?.acceptanceArchive)
        || !equal(recorded.acceptedMissingEvidence ?? [], snapshot.acceptedMissingEvidence ?? [])
        || !equal(recorded.acceptedMissingEvidence ?? [], evidenceAuditProjection(ledger, value)?.acceptedMissingEvidence ?? [])) return stale();
      documents.push(recorded.criteria, recorded.report, recorded.archive);
    }
    try {
      for (const document of documents) {
        await this.#capture(value, document);
        if (!isCurrent()) return stale();
      }
      const protection = await readGitProtectionFacts(value.projectRoot);
      if (!isCurrent() || !checkGitProtectionFactsCurrent(protection)
        && !await this.#executionContractPrimaryWorktrees(value, protection)) return stale();
      const [branch, tip, main, dirty] = await Promise.all([
        gitRead(value.projectRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
        gitRead(value.projectRoot, ['rev-parse', '--verify', 'HEAD']),
        gitRead(value.projectRoot, ['rev-parse', '--verify', 'refs/heads/main']),
        gitRead(value.projectRoot, ['status', '--porcelain=v1', '-uno']),
      ]);
      return isCurrent() && branch === snapshot.branch && tip === snapshot.tipOid && main === snapshot.mainOid && !dirty
        ? ok(true) : stale();
    } catch { return stale(); }
  }

  async #submit(ref: DurableInstanceRef, fact: DurableFact, isCurrent?: () => boolean): Promise<DurableResult<DurableFactReceipt>> {
    const value = this.#find(ref);
    if (!value) return fail('workflow-not-found', '作用域与已有实例不匹配。');
    const ledger = this.#ledger;
    const replay = (): DurableResult<DurableFactReceipt> | undefined => {
      const original = ledger.fact(ref.instanceId, fact.key);
      if (!original) return undefined;
      const normalizedLegacyCustomer = fact.kind === 'release-decision' && fact.source === 'customer'
        && fact.provenance?.source === 'customer' && original.fact.kind === 'release-decision'
        && original.fact.source === 'customer' && original.fact.provenance === undefined
        && original.fingerprint === digest(stableJson({ ...fact, provenance: undefined }));
      return normalizedLegacyCustomer || original.fingerprint === digest(stableJson(fact)) ? ok(original.receipt)
        : fail('fact-key-conflict', '同一业务事实键已绑定不同内容。');
    };
    const trustedRelease = fact.kind === 'release-decision' && isCurrent !== undefined;
    const stale = () => fail('release-decision-stale', '当前发布卡、项目来源或委托已变化。');
    if (trustedRelease && !isCurrent()) return stale();
    if (fact.kind === 'release-decision') {
      const checked = factShape(value, fact, trustedRelease);
      if (!checked.ok) return checked;
    }
    const original = replay();
    if (original) return original;
    const shape = factShape(value, fact, trustedRelease);
    if (!shape.ok) return shape;
    if (trustedRelease) {
      const release = value.release;
      if (!this.#owns(value) || !release || value.stepId !== fact.stepId || value.attempt !== fact.attempt
        || release.requestId !== fact.requestId || release.digest !== fact.digest || release.generation !== fact.generation) return stale();
      const checked = await this.#verifyReleaseDecision(value, fact, isCurrent);
      if (!checked.ok) return checked;
    } else if (fact.kind === 'release-decision' && workflowOwnsDispatch(value)) {
      return fail('release-decision-authority', '当前发布须通过应用确认卡提交决定。');
    }
    const evidence: Evidence[] = [];
    if (fact.attempt === value.attempt && value.status === 'waiting') {
      try {
        if (fact.kind === 'task-report' || fact.kind === 'operator-report') evidence.push(await this.#capture(value, fact.evidence));
        if (fact.kind === 'implementation-accepted') evidence.push(await this.#capture(value, fact.operatorReport));
        if (fact.kind === 'release-preview') {
          if (evidenceAuditConfiguration(value) || value.scope?.evidenceRequirements?.length) {
            const audit = evidenceAuditProjection(ledger, value);
            if (!audit || audit.state !== 'audited') return fail('evidence-audit-publish-held', '发布等候当前证据链的正式审计。');
            const checked = await this.#verifyCurrentAudit(value, audit);
            if (!checked.ok) return checked;
          }
          const body = this.getEvidence(ref, fact.snapshot.operatorReport) as { artifacts?: readonly DurableEvidenceRef[] } | undefined;
          const original = body?.artifacts ?? [];
          const artifacts = fact.snapshot.operatorReportArtifacts ?? [];
          const originalPaths = [...new Set(original.map(item => item.path))].sort();
          const submittedPaths = artifacts.map(item => item.path).sort();
          if (artifacts.length > 32 || !equal(originalPaths, submittedPaths)) {
            return fail('release-evidence-paths-mismatch', '发布证据须覆盖已收口报告中记录的工件路径。');
          }
          for (const artifact of artifacts) evidence.push(await this.#capture(value, artifact));
          if (fact.snapshot.acceptanceArchive) evidence.push(await this.#capture(value, fact.snapshot.acceptanceArchive));
        }
        if (fact.kind === 'b3-advance') {
          if (!value.baseline || !value.analysisReport) return fail('b2-prerequisite-missing', '尚无本次 B1 报告与基线。');
          await this.#capture(value, value.analysisReport.evidence);
          const [branch, head] = await Promise.all([
            gitRead(value.projectRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
            gitRead(value.projectRoot, ['rev-parse', '--verify', 'HEAD']),
          ]);
          if (branch !== value.baseline.branch || head !== value.baseline.oid) return fail('b2-baseline-drift', '本次 B1 的任务分支或基线已漂移。');
          if (value.definition.schema === 2) {
            const original = value.graph?.existingRequest;
            if (original?.input.kind !== 'stage-request' || original.flowId !== fact.dispatch?.flowId || !original.input.existingPaths?.length) {
              return fail('workflow-existing-purpose-unverified', '派发缺少本次经核验的既有实现变更。');
            }
            if (!await trackedFiles(value.projectRoot, head, fact.candidates)) {
              return fail('b2-existing-paths-unverified', 'B3 候选须落在经核验的现有已追踪文件。');
            }
          }
          const startRequest = ledger.facts(ref.instanceId).find(item => item.fact.kind === 'stage-request'
            && item.fact.attempt === fact.b1Attempt && item.receipt.state === 'consumed')?.fact;
          if (startRequest?.kind === 'stage-request' && startRequest.dispatch.flowId !== fact.dispatch?.flowId) {
            return fail('b2-flow-mismatch', 'B3 advance 须沿用本次 B1 的真实阶段请求归属。');
          }
          const verified = await deriveDurablePathBWriteSets({
            projectRoot: value.projectRoot, flowId: value.metadata.flowId ?? fact.dispatch?.flowId ?? 'default', scopeFiles: fact.candidates,
          });
          if (!verified.ok) return verified;
          if (!equal(verified.writesets, fact.writeSets)) return fail('b2-write-set-mismatch', 'B3 写集须匹配现有角色名单与边界。');
        }
      } catch (error) {
        return fail('fact-evidence-invalid', message(error));
      }
    }
    try {
      return ledger.transaction(() => {
        if (trustedRelease && !isCurrent()) return stale();
        const previous = replay();
        if (previous) return previous;
        const current = this.#find(ref)!;
        if (trustedRelease && (!this.#owns(current) || !equal(current.release?.snapshot, value.release?.snapshot)
          || current.release?.requestId !== fact.requestId)) return stale();
        const admitted = admitFact(ledger, current, fact);
        if (!admitted.ok) return admitted;
        const { noWrite, ...receipt } = admitted.value;
        if (noWrite) return ok(receipt);
        const stored = storedFact(fact, receipt);
        const savedAt = new Date().toISOString();
        const newScope = fact.kind === 'b3-advance' && receipt.state === 'pending';
        const newDelivery = fact.kind === 'release-merged' && receipt.state === 'pending';
        const scope = newScope ? scopeDecisionFor(ledger, current, stored, savedAt, savedAt) : undefined;
        const delivery = newDelivery ? deliveryFor(ledger, current, stored, savedAt) : undefined;
        if (newScope && !scope) return fail('scope-audit-evidence-invalid', '无法将 B2 决定绑定到持久的 B1 证据与原 B3 请求。');
        if (newDelivery && !delivery) return fail('delivery-evidence-invalid', '合并回执与已批准的交付证据不一致。');
        if (delivery) delete current.businessReason;
        for (const item of evidence) ledger.saveEvidence(ref.instanceId, item.ref.sha256, item.bytes);
        ledger.save(current);
        ledger.saveFact(ref.instanceId, stored);
        if (scope) ledger.saveScopeDecision(ref.instanceId, scope);
        if (delivery) ledger.saveDelivery(ref.instanceId, fact.key, delivery);
        return ok(receipt);
      });
    } catch (error) {
      return fail('fact-write-failed', message(error));
    }
  }

  acknowledgeDelivery(ref: DurableInstanceRef, input: { deliveryId: string; requestId: string }): DurableResult<DurableDelivery> {
    const ledger = this.#ledger;
    try {
      return ledger.transaction(() => {
        const instance = this.#find(ref);
        if (!instance) return fail('workflow-not-found', '作用域与已有实例不匹配。');
        const delivery = ledger.delivery(ref.instanceId);
        if (!delivery || delivery.id !== input.deliveryId || delivery.releaseRequestId !== input.requestId
          || instance.release?.requestId !== input.requestId) {
          return fail('delivery-note-not-found', '交付说明与本次实例及发布请求不匹配。');
        }
        if (delivery.state === 'delivered') return ok(delivery);
        ledger.saveDeliveryReceipt(delivery.id, new Date().toISOString());
        return ok(ledger.delivery(ref.instanceId)!);
      });
    } catch (error) {
      return fail('delivery-receipt-write-failed', message(error));
    }
  }

  listFacts(ref: DurableInstanceRef): readonly { fact: DurableFact; receipt: DurableFactReceipt }[] {
    return this.#find(ref) ? this.#ledger.facts(ref.instanceId).map(({ fact, receipt }) => ({ fact, receipt })) : [];
  }

  listEffects(ref: DurableInstanceRef, kind?: DurableEffect): DurableEffectRecord[] {
    if (!this.#find(ref)) return [];
    return this.#ledger.effects(ref.instanceId).filter(effect => !kind || effect.intent.kind === kind);
  }

  claimEffect(ref: DurableInstanceRef, intent: DurableEffectIntent): DurableResult<DurableEffectClaim> {
    if (intent.kind === 'a11-index-recovery') return fail('workflow-a11-recovery-claim-invalid', '索引恢复需要实际保留 Git 验证锁的应用入口。');
    if (intent.key.startsWith('execution-contract-role:')) return fail('execution-contract-provision-stale', '角色资料只可由专用签发后的宿主入口准备。');
    if (intent.key.startsWith('git:execution-contract-baseline:')) return fail('execution-contract-baseline-stale', '新版基线须由专用宿主入口实际核对后认领。');
    if (intent.kind === 'execution-contract-worktree' || intent.key.startsWith('git:execution-contract-worktree:'))
      return fail('execution-contract-worktree-invalid', '工作树由当期调度官工单专用入口认领。');
    if (intent.kind === 'execution-contract-integration' || intent.key.startsWith('git:execution-contract-integration:'))
      return fail('execution-contract-integration-stale', '整合由已核对的当前调度官和正式工单在专用入口认领。');
    return this.#ledger.transaction(() => {
      const value = this.#find(ref);
      if (!value) return fail('workflow-not-found', '作用域与已有实例不匹配。');
      if (!recoveryCheckpointMatches(this.#ledger, value)) return fail('workflow-recovery-checkpoint-invalid', '当前执行缺少匹配的恢复检查点。');
      if (value.status === 'waiting' && !this.#owns(value)) return fail('workflow-owner-conflict', '当前实例缺仓库持久所有权。');
      const a11 = a11DispositionProjection(this.#ledger, value);
      if (a11?.isolatedRecovery && intent.key === a11ResumeModelKey(a11.key)) {
        return fail('workflow-a11-resume-delivery-invalid', '隔离补测须由应用复核后从原属主入口实际送达。');
      }
      if (intent.task && !intent.key.startsWith(blockedScopeReplyModelPrefix)) {
        const missing = this.#ledger.fact(ref.instanceId, 'environment-missing:' + intent.task.taskId);
        const fact = missing?.fact;
        if (missing?.receipt.state !== 'ignored' && fact?.kind === 'capability-event' && fact.event.input.kind === 'environment-missing'
          && fact.event.input.missing.origin === 'preflight' && sameTask(intent.task, fact.event.input.missing.basis.assessmentTask)) {
          return fail('environment-preflight-assessment-retired', '本次独立验收已由应用前检转交环境恢复。');
        }
      }
      return takeEffect(this.#ledger, value, intent);
    });
  }

  async claimA11IsolatedRetestDelivery(ref: DurableInstanceRef, intent: DurableEffectIntent,
    isCurrent: () => boolean, preflight: A11IsolatedRetestPreflight): Promise<DurableResult<DurableEffectClaim>> {
    const value = this.#find(ref);
    const disposition = value && a11DispositionProjection(this.#ledger, value);
    const stale = (message = '隔离补测已换代或未绑定本次真实送达。') => fail('workflow-a11-resume-delivery-invalid', message);
    if (!value || disposition?.state !== 'resumed' || !disposition.isolatedRecovery || intent.key !== a11ResumeModelKey(disposition.key)
      || !this.#a11Current(value, disposition, isCurrent)) return stale();
    const fresh = await preflight().catch(() => stale('应用无法复核当前 Claude 隔离会话。'));
    if (!fresh.ok) return fresh;
    if (fresh.value.isolationDigest !== disposition.isolatedRecovery.isolationDigest) return stale('Claude 隔离会话的实际位置已变化。');
    const checked = await this.#verifyA11IsolatedRetestBasis(value, disposition);
    if (!checked.ok) return checked;
    return this.#ledger.transaction(() => {
      const current = this.#find(ref);
      if (!current || !this.#a11Current(value, disposition, isCurrent)
        || !equal(a11DispositionProjection(this.#ledger, current), disposition)
        || this.#ledger.effects(ref.instanceId).some(effect => effect.intent.key !== intent.key
          && effect.intent.stepId === current.stepId && effect.intent.attempt === current.attempt && liveEffect(effect.state))) return stale();
      return takeEffect(this.#ledger, current, intent);
    });
  }

  claimA11RecoveryEffect(ref: DurableInstanceRef, intent: DurableEffectIntent,
    isCurrent: () => boolean): Promise<DurableResult<DurableEffectClaim>> {
    return this.#claimA11RecoveryEffect(ref, intent, isCurrent, false);
  }

  retryA11RecoveryEffect(ref: DurableInstanceRef, intent: DurableEffectIntent,
    isCurrent: () => boolean): Promise<DurableResult<DurableEffectClaim>> {
    return this.#claimA11RecoveryEffect(ref, intent, isCurrent, true);
  }

  async #claimA11RecoveryEffect(ref: DurableInstanceRef, intent: DurableEffectIntent,
    isCurrent: () => boolean, retry: boolean): Promise<DurableResult<DurableEffectClaim>> {
    const value = this.#find(ref);
    const disposition = value && a11DispositionProjection(this.#ledger, value);
    const invalid = () => fail('workflow-a11-recovery-claim-invalid', '索引恢复未绑定当前 Git 保留、实施工单和原批准依据。');
    if (!value || !disposition || !this.#a11Current(value, disposition, isCurrent) || !a11RecoveryClaimMatches(disposition, intent)
      || (await this.#a11StandardObservation(value, disposition.standard)).standardState !== 'verified') return invalid();
    const authority = await this.#verifyImplementationAuthority(value);
    if (!authority.ok) return authority;
    return this.#ledger.transaction(() => {
      const current = this.#find(ref);
      if (!current || !this.#a11Current(value, disposition, isCurrent)
        || !equal(a11DispositionProjection(this.#ledger, current), disposition)) return invalid();
      const scope = blockedRoutingProjection(this.#ledger, current);
      if (!scope || scope.decision?.option === 'stop' || disposition.confirmation && scope.decision?.option !== 'wait'
        || intent.stepId !== current.stepId || intent.attempt !== current.attempt) return invalid();
      if (!retry) return takeEffect(this.#ledger, current, intent);
      const previous = this.#ledger.effect(ref.instanceId, intent.key);
      const stableIntent = (candidate: DurableEffectIntent) => ({ ...candidate,
        expected: { ...candidate.expected, lockPid: undefined, lockFileId: undefined } });
      if (!previous || previous.state === 'succeeded' || !equal(stableIntent(previous.intent), stableIntent(intent))) return invalid();
      this.#ledger.saveEffect(ref.instanceId, { ...previous, intent, state: 'claimed', result: undefined });
      return ok({ key: intent.key, token: previous.token, state: 'claimed', execute: true });
    });
  }

  settleEffect(ref: DurableInstanceRef, outcome: DurableEffectOutcome): DurableResult<DurableEffectClaim> {
    if (outcome.key.startsWith('execution-contract-role:')) return fail('execution-contract-provision-stale', '角色准备回执须来自实际读回。');
    if (outcome.key.startsWith('git:execution-contract-baseline:')) return fail('execution-contract-baseline-stale', '新版基线回执须由专用宿主入口核对实际仓库。');
    if (outcome.key.startsWith('git:execution-contract-worktree:')) return fail('execution-contract-worktree-invalid', '工作树回执须来自专用的实际 Git 核验。');
    if (outcome.key.startsWith('git:execution-contract-integration:')) return fail('execution-contract-integration-stale', '整合回执须来自专用的实际 Git 核验。');
    return this.#ledger.transaction(() => {
      const value = this.#find(ref);
      if (!value) return fail('workflow-not-found', '作用域与已有实例不匹配。');
      if (this.#retiredPathA(value.definition)) return fail('workflow-legacy-path-a-retired', '历史旧路径 A 作用不再接受结算。');
      if (!recoveryCheckpointMatches(this.#ledger, value)) return fail('workflow-recovery-checkpoint-invalid', '当前执行缺少匹配的恢复检查点。');
      return settleEffect(this.#ledger, value, outcome);
    });
  }

  /** The application supplies a live isolated browser lease and owns the original capture files. */
  async settleAcceptanceBrowserCapture(ref: DurableInstanceRef, outcome: DurableEffectOutcome,
    isCurrent: () => boolean): Promise<DurableResult<DurableEffectClaim>> {
    const invalid = () => fail('acceptance-browser-capture-invalid', '真实浏览器回执缺当前应用会话、输入时间序列或截图原件。');
    if (!isCurrent() || outcome.outcome !== 'succeeded') return invalid();
    const value = this.#find(ref);
    const effect = this.#ledger.effect(ref.instanceId, outcome.key);
    const receiptId = outcome.result?.receiptId;
    const workspace = value && acceptanceWorkspaceProjection(this.#ledger, value);
    if (!value || !workspace?.binding || effect?.intent.kind !== 'acceptance-workspace-browser-capture'
      || effect.token !== outcome.token || typeof receiptId !== 'string' || !hashValid(receiptId)) return invalid();
    try {
      const receipt = this.getEvidence(ref, { path: 'ans-evidence/' + receiptId, sha256: receiptId }) as DurableAcceptanceWorkspaceBrowserCaptureReceipt | undefined;
      if (receipt?.kind !== 'acceptance-workspace-browser-capture' || !equal(receipt.binding, workspace.binding)
        || !isBrowserCaptureArtifact(workspace.binding, receipt.events, 'json') || !Array.isArray(receipt.screenshots)
        || receipt.screenshots.length > 4 || !receipt.screenshots.every(file => isBrowserCaptureArtifact(receipt.binding, file, 'png'))) return invalid();
      const read = async (file: DurableEvidenceRef) => {
        const path = join(value.projectRoot, file.path);
        const before = await lstat(path, { bigint: true });
        if (!before.isFile() || before.nlink !== 1n || relative(path, await realpath(path)) !== '') throw new Error('capture file identity');
        const evidence = await this.#capture(value, file);
        const after = await lstat(path, { bigint: true });
        if (!after.isFile() || after.nlink !== 1n || before.ino !== after.ino || before.dev !== after.dev || before.mtimeNs !== after.mtimeNs
          || before.ctimeNs !== after.ctimeNs || before.size !== after.size || relative(path, await realpath(path)) !== '') throw new Error('capture file drift');
        return evidence;
      };
      const [events, ...shots] = await Promise.all([read(receipt.events), ...receipt.screenshots.map(read)]);
      if (!events || events.bytes.length > 128 * 1024 || !verifyBrowserCaptureEvents(receipt, events.bytes)
        || shots.some(shot => shot.bytes.length < 33 || shot.bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
          || shot.bytes.subarray(12, 16).toString('ascii') !== 'IHDR')) return invalid();
      return this.#ledger.transaction(() => {
        if (!isCurrent()) return invalid();
        const current = this.#find(ref);
        if (!current || !this.#owns(current)) return invalid();
        const settled = settleEffect(this.#ledger, current, outcome, true);
        if (settled.ok) for (const item of [events, ...shots]) this.#ledger.saveEvidence(ref.instanceId, item.ref.sha256, item.bytes);
        return settled;
      });
    } catch { return invalid(); }
  }

  block(ref: DurableInstanceRef, code: string, detail: string): void {
    this.#ledger.transaction(() => {
      const value = this.#find(ref);
      if (!value || value.status !== 'waiting' || this.#retiredPathA(value.definition)) return;
      value.businessReason = code + ': ' + detail;
      this.#ledger.save(value);
    });
  }

  async #verifyActivatedRoleDocuments(value: StoredInstance): Promise<DurableResult<true>> {
    const graph = value.graph;
    if (!graph?.expectedRoles?.length || !graph.expectedRoles.every(role => graph.activatedRoles?.includes(role))) {
      return fail('workflow-required-roles-incomplete', '批准名单中的必需角色尚未全部激活。');
    }
    const activations = this.listCapabilityEvents(value.ref).filter(row => row.receipt.state !== 'ignored'
      && row.event.input.kind === 'role-activated' && row.event.input.proposalRequestId === graph.approvedProposalRequestId);
    try {
      for (const role of graph.expectedRoles) {
        const activation = activations.find(row => row.event.input.kind === 'role-activated' && row.event.input.roleId === role)?.event.input;
        if (activation?.kind !== 'role-activated') {
          return fail('workflow-required-role-unverified', '缺少已批准角色的激活记录：' + role);
        }
        await Promise.all(activation.documents.map(document => this.#captureEffective(value, document)));
      }
    } catch {
      return fail('workflow-role-documents-drift', '已激活角色的角色卡或边界文件缺失或与批准字节不一致。');
    }
    return ok(true);
  }

  async preflightTeamBaseline(ref: DurableInstanceRef, input: {
    stepId: string; attempt: number; flowId: string; task: DurableTaskBinding; originId: string; operationId: string; plan: CompleteTeamPlanFixedInput['plan'];
  }, isCurrent: () => boolean) {
    const stale = () => ({ ok: false as const, code: 'workflow-baseline-forbidden', message: '团队计划预检须绑定当前实际运营回合和批准名单。' });
    const value = this.#find(ref);
    if (!value || value.baseline || !this.#owns(value) || value.stepId !== input.stepId || value.attempt !== input.attempt || value.graph?.flowId !== input.flowId
      || !teamBaselineTurnCurrent(this.#ledger, value, input.task, input.originId) || !isCurrent()) return stale();
    const graph = value.graph;
    const approved = graph.proofs['proposal-approved'] && this.#ledger.fact(ref.instanceId, graph.proofs['proposal-approved']);
    const decision = approved && approved.receipt.state === 'consumed' && approved.fact.kind === 'capability-event' ? approved.fact.event.input : undefined;
    const prepared = decision?.kind === 'card-decided' && decision.decision === 'approve' && this.#ledger.fact(ref.instanceId, 'card-prepared:' + decision.requestId);
    const card = prepared && prepared.receipt.state === 'consumed' && prepared.fact.kind === 'capability-event' ? prepared.fact.event.input : undefined;
    const roster = graph.proposalRoster;
    if (card?.kind !== 'card-prepared' || !roster || !card.card.documents.some(document => equal(document, roster))) return stale();
    const evidenceCollectorRoleId = evidenceAuditConfiguration(value)?.collectorRoleId;
    const current = () => {
      const live = this.#find(ref);
      return isCurrent() && !!live && this.#owns(live) && !live.baseline && live.entry === value.entry
        && live.stepId === input.stepId && live.attempt === input.attempt && live.graph?.flowId === input.flowId
        && live.graph.proofs['proposal-approved'] === graph.proofs['proposal-approved'] && equal(live.graph.proposalRoster, roster)
        && teamBaselineTurnCurrent(this.#ledger, live, input.task, input.originId);
    };
    try {
      const checkedRoster = await loadLatestRoster({ projectRoot: value.projectRoot, flowId: input.flowId, evidenceCollectorRoleId });
      if (!checkedRoster.ok || roster.path !== checkedRoster.path || roster.sha256 !== checkedRoster.sha256 || !current()) return stale();
      const preparedPlan = await this.#withDomainOperation(ref, { stepId: input.stepId, attempt: input.attempt, flowId: input.flowId,
        taskId: input.task.taskId, operation: 'team-baseline' }, () => preflightTeamPlanFixed({ projectRoot: value.projectRoot,
        flowId: input.flowId, workflowId: ref.instanceId, actorRoleId: input.task.roleId, operationId: input.operationId, plan: input.plan, evidenceCollectorRoleId }), current);
      if (!current()) return stale();
      if (!preparedPlan.ok) return preparedPlan;
      if (!preparedPlan.value.ok) return preparedPlan.value;
      const authorities = preparedPlan.value.documents.filter(document => document.kind === 'roster' || document.kind === 'modules');
      if (authorities.length !== 2 || !authorities.every(document => card.card.documents.some(ref => ref.path === document.path && ref.sha256 === document.sha256))) return stale();
      return { ...preparedPlan.value, entry: value.entry };
    } catch { return stale(); }
  }

  withDomainOperation<T>(ref: DurableInstanceRef, request: DurableDomainRequest, operation: () => Promise<T>): Promise<DurableResult<T>> {
    return this.#withDomainOperation(ref, request, operation);
  }

  async #withDomainOperation<T>(ref: DurableInstanceRef, request: DurableDomainRequest, operation: () => Promise<T>,
    preflightCurrent?: () => boolean): Promise<DurableResult<T>> {
    const value = this.#find(ref);
    const graph = value?.graph;
    if (!value || !graph || !this.#owns(value) || value.status !== 'waiting' || graph.flowId !== request.flowId || revisionParksNode(value)
      || value.engine === 'incompatible' || value.engine === 'history-missing') {
      return fail('workflow-domain-not-open', '该实例没有当前可信业务操作。');
    }
    const step = value.definition.steps[request.stepId];
    const action = step && 'action' in step ? step.action : undefined;
    const descriptor = action && capabilities[action];
    const active = value.stepId === request.stepId && value.attempt === request.attempt;
    const task = graph.tasks.find(item => item.taskId === request.taskId && item.stepId === request.stepId
      && item.attempt === request.attempt && !item.outcome);
    const close = request.operation === 'close-task' && !!task && !!task.report;
    const opening = active && descriptor && descriptor.domain === request.operation;
    if (!descriptor || !descriptor.stage || !(opening || close && action === 'independent-standard')
      || request.operation === 'close-task' && !close) return fail('workflow-domain-not-open', '原业务操作未绑定当前能力和实际任务。');
    if (evidenceAuditConfiguration(value) && request.operation === 'archive-acceptance') {
      const audit = evidenceAuditProjection(this.#ledger, value);
      if (!audit || audit.state !== 'audited') return fail('evidence-audit-archive-held', '归档等候当前证据链的正式审计。');
      const checked = await this.#verifyCurrentAudit(value, audit);
      if (!checked.ok) return checked;
    }
    const expectedEffect = request.operation === 'team-baseline' ? 'baseline'
      : request.operation === 'activate-roles' ? 'role-activation'
        : request.operation === 'archive-acceptance' ? 'acceptance-archive' : undefined;
    if (request.reconcileEffectKey && request.operation !== 'team-baseline') {
      return fail('workflow-domain-effect-missing', '该兼容操作没有待核对的恢复入口。');
    }
    if (expectedEffect && !(expectedEffect === 'baseline' && !request.reconcileEffectKey && preflightCurrent?.())
      && !this.#ledger.effects(ref.instanceId).some(effect => effect.intent.kind === expectedEffect
      && effect.intent.stepId === request.stepId && effect.intent.attempt === request.attempt
      && (request.reconcileEffectKey ? request.reconcileEffectKey === effect.intent.key && ['claimed', 'unknown'].includes(effect.state)
        : effect.state === 'claimed') && (!request.taskId || effect.intent.task?.taskId === request.taskId))) {
      return fail('workflow-domain-effect-missing', '业务兼容校验须发生在同一已认领作用内。');
    }
    const prior: [string, WorkflowStage][] = [
      ['product-ready', 'A1'], ['intent-written', 'A2'], ['intent-approved', 'A3'], ['plan-ready', 'A4'],
      ['proposal-written', 'A5'], ['proposal-approved', 'A6'], ['personnel-ready', 'A7'], ['roles-active', 'A8'],
      ['team-plan', 'A9'], ['appointed', 'A10'], ['implementation', 'A11'], ['assessment', 'A12b'],
    ];
    const appointment = request.operation === 'appointment-card';
    if (appointment && (!value.baseline || !value.commonDir || !graph.proofs['team-plan'] || !graph.proposalRoster)) {
      return fail('workflow-appointment-not-open', '任命卡缺少本次已核验的团队计划、仓库基线或名单。');
    }
    if (opening && action === 'confirm-intent') {
      const checked = await this.prepareDirectIntentGate(ref);
      if (!checked.ok) return checked;
    }
    if (request.operation === 'team-baseline' || appointment) {
      const verified = await this.#verifyActivatedRoleDocuments(value);
      if (!verified.ok) return verified;
    }
    const previousStage = appointment ? 'A9' : opening && action === 'confirm-intent' && !graph.card ? 'A2' : undefined;
    const stage = previousStage ?? descriptor.stage;
    const view = domainWorkflowView(ref.instanceId, request.flowId, stage, request.attempt,
      prior.filter(([proof]) => graph.proofs[proof]).map(([, priorStage]) => priorStage), previousStage ? 'completed' : 'requested');
    const at = new Date().toISOString();
    const events: WorkflowEvent[] = [{ v: 1, at, schema: WORKFLOW_LEDGER_SCHEMA, idempotencyKey: 'domain:' + ref.instanceId,
      kind: 'workflow.started', workflowId: ref.instanceId, flowId: request.flowId, path: view.path,
      trigger: { by: 'chief', reason: 'Durable application validation' }, sourceTaskId: ref.instanceId }];
    const facts = this.listCapabilityEvents(ref);
    for (const row of facts) {
      if (row.receipt.state !== 'consumed' || row.event.input.kind !== 'role-activated') continue;
      const input = row.event.input;
      const roster = graph.proposalRoster;
      if (!roster) continue;
      const effect = this.#ledger.effect(ref.instanceId, row.event.key);
      const activationKey = effect?.result?.result?.activationKey;
      if (typeof activationKey !== 'string') continue;
      events.push({ ...events[0]!, kind: 'role.activated', idempotencyKey: activationKey, roleId: input.roleId,
        roster, decisionRef: 'decision-' + input.proposalRequestId, documents: [...input.documents] });
    }
    view.activatedRoleIds = graph.activatedRoles?.slice();
    return ok(await withWorkflowValidation({ projectRoot: value.projectRoot, operation: request.operation, view, events }, operation));
  }

  taskGitScope(ref: DurableInstanceRef, taskId: string, roleId: string): {
    taskId: string; workflowId: string; branch: string; paths: string[];
    worktreeRoot?: string; indexPath?: string;
  } | undefined {
    const value = this.#find(ref);
    if (!value || value.status !== 'waiting' || !value.baseline || !this.#owns(value) || revisionParksNode(value) || a11DispositionProjection(this.#ledger, value)?.state === 'parked'
      || value.engine === 'incompatible' || value.engine === 'history-missing') return undefined;
    const retest = a11DispositionProjection(this.#ledger, value);
    if (retest?.retest && retest.childTask.taskId === taskId) return undefined;
    if (activeAction(value) === 'governed-implementation' || activeAction(value) === 'operations-implementation') {
      const task = value.graph?.tasks.find(item => item.taskId === taskId && item.roleId === roleId);
      const paths = graphImplementationPaths(value, task);
      if (value.definition.schema === 2 && value.definition.executionContract && task?.workItemId) {
        const actual = this.executionContractWorkerBinding(ref, taskId, roleId);
        return actual && paths.length ? { taskId, workflowId: ref.instanceId, branch: actual.branch, paths: [...paths],
          worktreeRoot: actual.worktreeRoot, indexPath: actual.indexPath } : undefined;
      }
      return paths.length ? { taskId, workflowId: ref.instanceId, branch: value.baseline.branch, paths: [...paths] } : undefined;
    }
    if (activeAction(value) !== 'b3-implement-and-accept' || value.task?.taskId !== taskId || value.task.roleId !== roleId) return undefined;
    const scope = value.scope?.writeSets.find(set => set.roleId === roleId);
    if (!scope?.paths.length) return undefined;
    const binding = this.#ledger.facts(ref.instanceId).find(item => item.fact.kind === 'task-bound' && item.fact.task.taskId === taskId)?.fact;
    const paths = binding?.kind === 'task-bound' ? binding.modulePaths?.filter(path => scope.paths.includes(path)) : undefined;
    return paths?.length ? { taskId, workflowId: ref.instanceId, branch: value.baseline.branch, paths: [...paths] } : undefined;
  }

  taskWriteScope(ref: DurableInstanceRef, taskId: string, roleId: string): readonly string[] | undefined {
    const git = this.taskGitScope(ref, taskId, roleId);
    if (git) return git.paths;
    const value = this.#find(ref);
    const task = value?.graph?.tasks.find(item => item.roleId === roleId && item.taskId === taskId && item.state === 'pending');
    if (!value || !task || value.status !== 'waiting' || !this.#owns(value) || revisionParksNode(value) || a11DispositionProjection(this.#ledger, value)?.state === 'parked'
      || value.engine === 'incompatible' || value.engine === 'history-missing') return undefined;
    const retest = a11DispositionProjection(this.#ledger, value);
    if (retest?.retest && retest.childTask.taskId === taskId) return undefined;
    if (evidenceHandbackFor(this.#ledger, value, task) || evidenceFormalRecoveryRecorded(this.#ledger, value, task)) return undefined;
    if (task.stepId !== value.stepId && (task.capability !== 'independent-standard' || task.baselineOid !== value.baseline?.oid
      || task.bindingKey !== value.graph?.proofs['standard-open'])) return undefined;
    return task.evidenceWorkOrder?.writePaths ?? (task.reviewWritePath ? [task.reviewWritePath] : graphDocumentRoots(task.capability));
  }

  async checkExistingBaseline(ref: DurableInstanceRef): Promise<DurableResult<true>> {
    const value = this.#find(ref);
    const graph = value?.graph;
    if (!value || !graph?.existingRequest || activeAction(value) !== 'prepare-existing-branch' || !this.#owns(value)) {
      return fail('baseline-not-open', '既有模块尚未核验。');
    }
    try {
      const protection = await readGitProtectionFacts(value.projectRoot);
      if (!checkGitProtectionFactsCurrent(protection)) return fail('workflow-git-protection-unavailable', protection.reasons.join('；'));
      const [head, status] = await Promise.all([gitRead(value.projectRoot, ['rev-parse', '--verify', 'HEAD']),
        gitRead(value.projectRoot, ['status', '--porcelain=v1', '-uno'])]);
      const current = this.#find(ref);
      return current?.stepId === value.stepId && current.attempt === value.attempt && this.#owns(current)
          && head === graph.observedHead && status === graph.observedStatus && status === ''
        ? ok(true) : fail('workflow-existing-baseline-drift', '已观察 HEAD 或工作区已变化，须核对实际 Git 状态后重试。');
    } catch (error) { return fail('workflow-existing-baseline-drift', message(error)); }
  }

  checkCompatibility(contracts: readonly { executor: string; activityContract: number }[]): string | undefined {
    for (const value of this.#ledger.active()) {
      if (this.#retiredPathA(value.definition)) continue;
      if (!this.#owns(value)) return '在途实例缺仓库持久所有权：' + value.ref.instanceId;
      const { digest: storedDigest, ...definition } = value.definition;
      if (!contracts.some(contract => contract.executor === value.ref.executor && contract.activityContract === value.ref.activityContract)
        || storedDigest !== value.ref.definitionDigest || digest(stableJson(definition)) !== storedDigest) {
        return '无法注册在途实例需要的工作流或活动契约：' + value.ref.executor + '/' + value.ref.activityContract;
      }
    }
    return undefined;
  }

  engineStatus(status: DurableProjection['engine'], reason?: string, ref?: DurableInstanceRef, executionId?: string): void {
    this.#ledger.transaction(() => {
      for (const value of this.#ledger.active()) {
        if (this.#retiredPathA(value.definition)) continue;
        if (ref && !sameInstance(ref, value.ref)) continue;
        if (executionId !== undefined && engineExecutionId(value) !== executionId) continue;
        if (value.engine === 'history-missing' && status === 'offline') continue;
        value.engine = status;
        value.engineReason = reason;
        this.#ledger.save(value);
      }
    });
  }

  engineInputs(): { ref: DurableInstanceRef; definition: DurableDefinitionSnapshot; scheduled: boolean; scheduling: boolean;
    executionId: string; recovery?: DurableWorkflowRecoveryCheckpoint }[] {
    return this.#ledger.active().flatMap(value => {
      if (this.#retiredPathA(value.definition)) return [];
      if (!recoveryCheckpointMatches(this.#ledger, value)) {
        this.engineStatus('history-missing', '当前执行缺少匹配的恢复检查点。', value.ref, engineExecutionId(value));
        return [];
      }
      if (!this.#owns(value)) {
        this.engineStatus('history-missing', '当前实例缺仓库持久所有权。', value.ref, engineExecutionId(value));
        return [];
      }
      const { ref, definition, scheduled, scheduling, recovery } = value;
      return [{ ref, definition, scheduled, scheduling, executionId: engineExecutionId(value), recovery }];
    });
  }

  markScheduling(ref: DurableInstanceRef, scheduled: boolean, executionId = ref.instanceId): boolean {
    let current = false;
    this.#ledger.transaction(() => {
      const value = this.#find(ref);
      if (!value || this.#retiredPathA(value.definition) || value.status !== 'waiting' || engineExecutionId(value) !== executionId
        || !recoveryCheckpointMatches(this.#ledger, value) || !scheduled && value.scheduled) return;
      value.scheduling = !scheduled;
      value.scheduled = scheduled;
      this.#ledger.save(value);
      current = true;
    });
    return current;
  }

  async prepareA11BlockedReduction(input: ActivityInput): Promise<void> {
    const value = this.#find(input.ref);
    if (!value || !engineActivityIsCurrent(value, input) || !recoveryCheckpointMatches(this.#ledger, value)
      || value.status !== 'waiting' || value.engine !== 'healthy' || input.stepId !== value.stepId || input.entry !== value.entry
      || activeAction(value) !== 'operations-implementation' || !blockedRoutingEnabled(value) || currentDocumentRevision(value)?.status === 'withdrawing'
      || a11DispositionProjection(this.#ledger, value)?.state === 'parked') return;
    const children = implementationChildren(value).filter(child => !child.outcome);
    if (children.length !== 1 || children[0]?.state !== 'reported') return;
    const child = children[0];
    const parent = value.graph?.tasks.find(task => task.taskId === child.task.parentTaskId && task.report);
    const report = parent?.report && this.getEvidence(input.ref, parent.report.evidence) as
      { report?: { status?: string; origin?: string } } | undefined;
    if (report?.report?.status !== 'blocked' || report.report.origin !== 'submitted-report') return;
    const candidate = this.#ledger.effects(input.ref.instanceId).find(effect => effect.intent.kind === 'task-commit'
      && effect.state === 'succeeded' && sameTask(effect.intent.task, child.task));
    if (!candidate) return;
    const read = (...args: string[]) => gitRead(value.projectRoot, ['--no-optional-locks', ...args]).catch(() => undefined);
    const [head, branch, staged, dirty, indexPath] = await Promise.all([
      read('rev-parse', '--verify', 'HEAD'), read('symbolic-ref', '--short', 'HEAD'),
      read('diff', '--cached', '--name-only', '-z'), read('diff', '--name-only', '-z'),
      read('rev-parse', '--path-format=absolute', '--git-path', 'index'),
    ]);
    const indexLock = indexPath ? await lstat(indexPath + '.lock').then(() => '实际索引锁待核对。', (error: NodeJS.ErrnoException) =>
      error.code === 'ENOENT' ? undefined : '实际索引锁状态无法读取。') : undefined;
    const lock = indexLock ?? (staged === undefined || dirty === undefined ? '当前 Git 索引或工作区无法读取。' : undefined);
    if (!lock && !staged && !dirty && head === candidate.result?.result?.oid && branch === value.baseline?.branch) return;
    const observed: DurableA11GitObservation = { head, branch, lock, stagedPaths: (staged ?? '').split('\0').filter(safePath).slice(0, 256),
      trackedDirty: !!dirty, reason: '正式运营阻塞报告已保存，实际 Git 收口条件需要核对。' };
    await this.parkA11Disposition(input.ref, { childTask: child.task, observation: observed }, () => {
      const current = this.#find(input.ref);
      return !!current && engineActivityIsCurrent(current, input) && current.stepId === input.stepId && current.entry === input.entry && current.engine === 'healthy'
        && a11DispositionProjection(this.#ledger, current)?.state !== 'parked'
        && current.graph?.tasks.some(task => task.taskId === child.task.parentTaskId && task.report?.key === parent?.report?.key) === true;
    });
  }

  async prepareDocumentRevisionWithdrawal(input: ActivityInput) {
    const value = this.#find(input.ref);
    if (value && engineActivityIsCurrent(value, input) && recoveryCheckpointMatches(this.#ledger, value)
      && input.stepId === value.stepId && input.entry === value.entry) return this.#documentRevisions.prepareWithdrawal(input.ref);
  }

  async prepareCustomerMissingEvidenceReduction(input: ActivityInput): Promise<string | undefined> {
    const value = this.#find(input.ref);
    if (!value || !engineActivityIsCurrent(value, input) || !recoveryCheckpointMatches(this.#ledger, value)
      || value.status !== 'waiting' || value.engine !== 'healthy' || value.stepId !== input.stepId || value.entry !== input.entry
      || !this.#owns(value) || activeAction(value) !== 'operations-implementation') return;
    const pending = this.#ledger.facts(value.ref.instanceId, true).find(row => row.fact.kind === 'capability-event'
      && row.fact.stepId === value.stepId && row.fact.attempt === value.attempt && row.fact.event.input.kind === 'customer-missing-evidence-accepted');
    if (pending?.fact.kind !== 'capability-event' || pending.fact.event.input.kind !== 'customer-missing-evidence-accepted') return;
    const decision = pending.fact.event.input;
    const audit = evidenceAuditProjection(this.#ledger, value);
    if (!audit || !equal(decision.basis, audit.basis) || !equal(chosenMissingEvidenceRows(audit.missingEvidenceDecision, decision.decision), decision.rows)) return;
    try {
      if (!await this.#auditMaterialCurrent(value, audit.basis)) return;
      for (const record of audit.records) await this.#verifyAuditRecord(value, audit.basis, record);
      return pending.fingerprint;
    } catch { /* Preserve the actual missing rows when signed material or evidence cannot be rechecked. */ }
  }

  apply(input: ActivityInput, withdrawal?: Awaited<ReturnType<DocumentRevisionService['prepareWithdrawal']>>, verifiedMissingEvidence?: string): ActivityOutcome {
    if (this.isRetiredLegacyPathA(input.ref)) return { entry: input.entry };
    const ledger = this.#ledger;
    const next = ledger.transaction(() => {
      const value = this.#find(input.ref);
      if (!value) throw new Error('工作流活动引用未知实例。');
      if (!engineActivityIsCurrent(value, input)) throw new Error('工作流活动的引擎执行已退休。');
      if (!recoveryCheckpointMatches(ledger, value)) throw new Error('当前执行缺少匹配的恢复检查点。');
      const key = (value.recovery ? 'apply:' + value.recovery.executionId + ':' : 'apply:') + input.entry + ':' + input.turn;
      const existing = ledger.activity<ActivityOutcome>(value.ref.instanceId, key);
      if (existing) return { value, existing };
      if (value.status === 'waiting' && !this.#owns(value)) throw new Error('当前实例缺仓库持久所有权。');
      let outcome: ActivityOutcome;
      if (value.status === 'waiting' && value.stepId === input.stepId && value.entry === input.entry
        && currentDocumentRevision(value)?.status === 'withdrawing') {
        this.#documentRevisions.reduceWithdrawal(value, withdrawal);
        outcome = { entry: value.entry };
      } else {
        outcome = value.definition.schema === 2 ? applyGraph(ledger, value, input, verifiedMissingEvidence) : applyStep(ledger, value, input);
      }
      ledger.save(value);
      ledger.saveActivity(value.ref.instanceId, key, outcome);
      return { value, existing: outcome };
    });
    if (next.value.status !== 'waiting') ledger.transaction(() => {
      const value = this.#find(input.ref);
      if (!value || value.status === 'waiting' || !engineActivityIsCurrent(value, input) || !recoveryCheckpointMatches(ledger, value)) return;
      const owner = { engine: 'dapr' as const, dataDir: ledger.dataDir, instanceId: value.ref.instanceId };
      if (value.definition.schema === 1) releaseOwner(value, owner, ownerSlot(value.definition.id));
      if (value.definition.schema === 2 && !ledger.effects(value.ref.instanceId).some(item => requiresEffectResolution(ledger, value, item))) {
        if (value.commonDir) releaseOwner(value, owner);
        const directory = workspaceOwner(value.projectRoot);
        if (directory?.engine === owner.engine && directory.dataDir === owner.dataDir && directory.instanceId === owner.instanceId) {
          changeWorkspaceOwner(value.projectRoot, directory, false);
        }
      }
    });
    return next.existing;
  }

  pendingOutbox(instanceIds?: readonly string[]): OutboxItem[] {
    const eligible = this.#modernPathAPreset ? this.#ledger.active().filter(value => !this.#retiredPathA(value.definition)
      && (!instanceIds || instanceIds.includes(value.ref.instanceId))).map(value => value.ref.instanceId) : instanceIds;
    return this.#ledger.outbox(Date.now(), eligible).flatMap(item => {
      const value = this.#ledger.instance(item.instanceId);
      return value?.status === 'waiting' && recoveryCheckpointMatches(this.#ledger, value) ? [{ ...item, executionId: engineExecutionId(value) }] : [];
    });
  }

  claimOutbox(item: OutboxItem): OutboxItem | undefined {
    return this.#ledger.transaction(() => {
      const value = this.#ledger.instance(item.instanceId);
      if (value?.status !== 'waiting' || this.#retiredPathA(value.definition) || engineExecutionId(value) !== item.executionId
        || !recoveryCheckpointMatches(this.#ledger, value)) return;
      return this.#ledger.claimOutbox(item, Date.now());
    });
  }

  postponeOutbox(item: OutboxItem, accepted: boolean): void {
    this.#ledger.transaction(() => {
      const value = this.#ledger.instance(item.instanceId);
      if (value?.status === 'waiting' && !this.#retiredPathA(value.definition)
        && engineExecutionId(value) === (item.executionId ?? item.instanceId) && recoveryCheckpointMatches(this.#ledger, value))
        this.#ledger.postponed(item, accepted);
    });
  }
}
