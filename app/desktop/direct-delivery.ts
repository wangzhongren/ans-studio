import { mainT } from "./i18n.ts";
import { auditFailure, checkedFailure, modelRecovery } from './direct-delivery-delegation.ts';
import type { DirectModelFailure } from '../../src/model/direct-delivery.ts';
import type { RuntimeModelFailure, RuntimeModelRecovery } from '../../src/model/runtime.ts';
import { bindJointTest, jointProofSources } from './direct-delivery-joint-proof.ts';
import { sessionEvidence } from './direct-delivery-session-evidence.ts';
import { executionPrompt, recordExecutionBatch, replayExecution } from './direct-delivery-execution.ts';
import { beginReview, recountReview, replayBindingConflict, reviewFailure, reviewOf, reviewSession, stopReview, storeReview, verifyReview } from './direct-delivery-session-review.ts';
import { runReviewTeams, stopReviewTeams } from './direct-delivery-review-teams.ts';
import { runPlanning } from './direct-delivery-planning.ts';
import { checkVerifierBudget, closeUnconfirmed, deadlineError, firstPrompt, incompleteError, sessionText, verifierExchange } from './direct-delivery-session.ts';
import { beginProgress, migrating, progressOf, replayReadAttempt, replayRenewals, storeProgress, verifyProgress } from './direct-delivery-session-recovery.ts';
import { exploreEvidence } from './direct-delivery-explore-evidence.ts';
import { checkExploration, exploration, exploreText, type Exploration } from './direct-delivery-explore-host.ts';
import { approvedJoint, hasJoint, jointPlan, jointReady, jointText, requestedJoint, sourceView, watchJoint } from './direct-delivery-joint-flow.ts';
import { createJointSources } from './direct-delivery-joint-source.ts';
import { decisionParticipants, verifyRetryFiles, frozenMigrationMatches } from './direct-delivery-mcp.ts';
import { FileDeliveryError, scanFiles, stable } from './direct-delivery-file-store.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { createDiagnosticLogger } from '../../src/common/shared/diagnostics.ts';
import { DIRECT_EXECUTION_JOB_KINDS, type DirectApproval, type DirectDelivery, type DirectDeliveryResult, type DirectDeliveryView,
  type DirectJob, type DirectJointSource, type DirectReviewOffer, type DirectSelfTest } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContractWorkItem, DurableResult } from '../../src/model/durable-workflow.ts';
import type { ProjectConfig } from '../../src/model/role.ts';
import type { ClaimFileWriteFn, PromptImage, RuntimeKind } from '../../src/model/runtime.ts';
import {
  approvedRosterFrom, assignmentReport, candidateDependencyInstalls, candidateProofs as legacyCandidateProofs, completeChangeApply, criterionFingerprints, deliveryView, deriveExecutionContract, directChangeAllowsJob,
  deliveryVerificationDigest, verificationFormat, directChangeFenced, DirectDeliveryService, DirectPlanError, DirectReportError, displayContract, enqueue,
  preservePlanRequirements, readChangeReview, readPlan, readyItems, receiptDigest, recordDeliveryActivity, reusableChangeJobIds, reusableVerificationRows,
  reviewProgressValid, reviseApprovedContract, roleRosterDigest, settleChangeFailure, settleChangeReview, settlePlanningContract, workerEvidence, workerReport,
} from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { RuntimeAdapterFactoryOptions } from '../../src/pipeline/orchestration/run-role.ts';
import { changeReviewPrompt, currentRevisionApproval, directDecisionScope, directDependencyPlanPrompt, directSelfTestPlanPrompt,
  decisionFields, hasChangeReviewWork, isChangeReview, parseDecisionHandoff, replayCandidates, revisionSource, canRetestInherited, type DelegationNotice } from './direct-delivery-change.ts';
import { directCommandArtifactPath } from './direct-delivery-artifacts.ts';
import { makeDirectDependencyInstaller } from './direct-delivery-dependency-install.ts';
import { availableDirectDependencyManagers } from './direct-delivery-dependency-managers.ts';
import { checkedFile, coversFile, isAddress, isDigest, maxFiles, portableFilePath, readRegular } from './direct-delivery-file-store.ts';
import { isTransientClaudeWorkerFailure, readClaudeWorkerFailure, roleFailureDetail, verifiedRequestFailure, type ClaudeWorkerFailure } from './direct-delivery-failure.ts';
import { createDirectFilePort, directContractPathAllowed, directFileDeliveryDigest } from './direct-delivery-files.ts';
import { persistApprovedProjectRoles } from './direct-delivery-role-store.ts';
import { currentRepairPlan, recordRepairAttempts, recordVerificationFailures, repairChoices, repairEvidenceOnly, repairWaves, repairWorkerTarget, stalledRepairDetails, supersededByRepair } from './direct-delivery-repair.ts';
import { DirectRoleRunError, VerifierHostError, runDirectRole, type DirectRoleInput } from './direct-delivery-roles.ts';
import { attachCommandArtifactEvidence, baselineReverificationOption, baselineReverificationScope, candidateCommandArtifactReceipts,
  candidateProofs, assertRequiredArtifacts, legacyAttachCommandArtifactEvidence, legacyCandidateCommandArtifactReceipts,
  dependencyReceiptPaths, publishedCandidateArtifacts, verificationBaselineComparison } from './direct-delivery-verification.ts';
import { blockRecovery, legacyBindingFailure, legacyReviewFailure, recoveryBlocked, contentKey, recoveryText, savedTimeout, storeTimeout, timeoutRecord } from './direct-delivery-recovery.ts';
import type { DesktopOperatorChannelFn, DesktopShellArming } from './operator-channel.ts';
import { externalAiFailure, type ExternalAiDecisionCall, type ExternalAiRuntime, type ExternalAiSelection, type ExternalAiTaskCall } from './external-ai-access.ts';
import { externalAiWorkspaceIdentity } from './external-ai-launch-protocol.ts';
import { externalAiTaskReceipt, externalAiTaskResult, externalAiTaskStatus } from './external-ai-task-view.ts';
import { ContractError, SharedContracts, type ContractScope } from './shared-contract.ts';

export interface DirectDeliveryProjectPorts {
  project: ProjectConfig;
  isCurrent?: () => boolean;
  runtimeOptions?: RuntimeAdapterFactoryOptions;
  shellOperatorChannel?: DesktopOperatorChannelFn;
  shellArming?: DesktopShellArming;
  decisionMode?: () => { enabled: boolean; revision?: number };
  decide?: (input: { delivery: DirectDeliveryView; approval: DirectApproval; recommendedOption: string;
    allowedOptions: DirectApproval['options']; signal: AbortSignal; scope?: ReturnType<typeof directDecisionScope>; contractText?: string;
    onPending?: (notice: DelegationNotice, unsafe?: boolean, stopped?: RuntimeModelFailure) => void;
    modelRecovery?: () => RuntimeModelRecovery;
    isApprovalCurrent?: () => boolean }) =>
    Promise<{ id: string; detail?: string } | undefined>;
}

export type DirectDeliveryStart = { projectRoot: string; requestId: string; requirement: string;
  runtime: RuntimeKind; images?: readonly PromptImage[] };
export type DirectDeliveryHistoryResult = DurableResult<ReturnType<DirectDeliveryService['history']>>;

type HostOptions = { root: string; runRole?: typeof runDirectRole; files?: ReturnType<typeof createDirectFilePort>;
  contractScope?: (identity: string) => ContractScope | undefined };
type JobContext = { value: DirectDelivery; job: DirectJob; ports: DirectDeliveryProjectPorts; signal: AbortSignal };
type Pump = { abort: AbortController; ports: DirectDeliveryProjectPorts; pending?: DirectDeliveryProjectPorts; promise: Promise<void> };

const roleIds = { planning: 'chief', assignment: 'convener', verification: 'verifier' } as const;
const maxRevisions = 3;
// Legacy ledger signatures are compared independently of locale.
const verificationFormatPrefix = '应用校验验收回交失败：';
const maxWorkers = 4;
const roleTimeoutMs = 10 * 60 * 1000;
const workerTimeoutMinutes = 60;
const workerDeadlineDetail = `Worker 达到应用运行时限（${workerTimeoutMinutes} 分钟），本轮已中止。`;
const message = (error: unknown) => error instanceof Error ? error.message.slice(0, 6000) : mainT("main.directDelivery.workOrderUnsettled");
const failure = (code: string, detail: string) => ({ ok: false as const, code, message: detail });
const success = <T>(value: T) => ({ ok: true as const, value });
type DesktopApproval = DirectApproval & { delegation?: DelegationNotice; delegationAttempt?: string };

// Project only the closed vocabulary, even if an older ledger contains extra properties.
function safeNotice(info: DelegationNotice, contract = ''): DelegationNotice {
  const blocked = { reason: 'not-allowed' } as const;
  if (!info || typeof info !== 'object' || Array.isArray(info)) return blocked;
  const { reason } = info;
  const keys = Object.keys(info);
  if (!keys.includes('reason')) return blocked;
  if (keys.length === 1 && (reason === 'manual' || reason === 'not-allowed' || reason === 'model-error' || reason === 'write-failed'))
    return { reason };
  if (keys.length === 2 && reason === 'manual' && keys.includes('handoff')) {
    const result = parseDecisionHandoff(info.handoff, contract);
    if (result.kind === 'manual') return { reason, handoff: result.handoff };
  }
  if (keys.length === 2 && reason === 'invalid-format' && decisionFields.includes(info.field)) return { reason, field: info.field };
  return blocked;
}

function delegationNotice(approval: DesktopApproval): DelegationNotice | undefined {
  return approval.delegation === undefined ? undefined : safeNotice(approval.delegation);
}

function refreshedApproval(previous: DesktopApproval, next: DirectApproval): DesktopApproval {
  if (previous.id === next.id && previous.delegationAttempt) return { ...next, delegationAttempt: previous.delegationAttempt };
  return previous.id === next.id && previous.delegation !== undefined ? { ...next, delegation: delegationNotice(previous) } : next;
}

function workerDeadlineMinutes(detail: string | undefined): number | undefined {
  if (detail === workerDeadlineDetail) return workerTimeoutMinutes;
  return detail === 'Worker 达到应用运行时限（10 分钟），本轮已中止。' ? 10 : undefined;
}

function visibleFailureDetail(detail: string | undefined): string | undefined {
  const minutes = workerDeadlineMinutes(detail);
  if (minutes !== undefined) return mainT("main.directDelivery.workerDeadline", { minutes });
  if (detail?.startsWith(verificationFormatPrefix)) {
    return mainT("main.directDelivery.verificationFormatFailure", { detail: detail.slice(verificationFormatPrefix.length) });
  }
  return detail;
}

function unwrap<T>(result: DurableResult<T>): T {
  if (!result.ok) throw new Error(result.message, { cause: result });
  return result.value;
}

function validWorkerTestInputs(test: DirectSelfTest): boolean {
  const inputs = test.inputs;
  const entries = test.commandEvidence?.entries;
  const unbound = entries?.length === 0;
  if (unbound && (test.inputPath || test.inputSha256)) return false;
  if (!inputs?.length) return unbound;
  if (inputs.length > maxFiles || inputs.some(file => !portableFilePath(file.path) || file.path.endsWith('/') || !isDigest(file.sha256))) return false;
  const observed = new Map(inputs.map(file => [file.path, file.sha256]));
  return observed.size === inputs.length && (unbound || observed.get(test.inputPath) === test.inputSha256)
    && (!entries || new Set(entries.map(file => file.path)).size === entries.length
      && entries.every(file => observed.get(file.path) === file.sha256));
}

export function directDeliveryWorkspace(root: string) {
  if (!path.isAbsolute(root)) throw new Error(mainT("main.directDelivery.selectProjectDirectory"));
  const workspace = externalAiWorkspaceIdentity(root);
  if (!workspace) throw new Error(mainT("main.directDelivery.invalidProjectDirectory"));
  return workspace;
}

function identityFor(root: string, ports?: DirectDeliveryProjectPorts) {
  const selected = directDeliveryWorkspace(root);
  if (ports && (ports.isCurrent?.() === false || directDeliveryWorkspace(ports.project.projectRoot).identity !== selected.identity))
    throw new Error(mainT("main.directDelivery.projectSwitched"));
  return selected;
}

function jobPending(job: DirectJob): boolean {
  return job.status === 'queued' || job.status === 'active' || job.status === 'attention';
}

function assignment(value: DirectDelivery, items: readonly string[], instructions?: string, testPaths?: string[]): DirectJob {
  if (!items.length || !value.integrated) throw new Error(mainT("main.directDelivery.noAssignableWork"));
  const evidenceOnly = testPaths !== undefined;
  const revisionInstructions = value.revisionId && value.jobs.findLast(job =>
    job.kind === 'baseline' && !job.changeId && job.revisionId === value.revisionId)?.instructions;
  return enqueue(value, 'assignment', '执行', evidenceOnly ? mainT("main.directDelivery.assignEvidenceRepair") : mainT("main.directDelivery.assignApprovedWork"),
    { itemIds: [...items], baseId: value.integrated.snapshot.id, evidenceOnly, testPaths,
      instructions: instructions || (!evidenceOnly && revisionInstructions) || undefined });
}

function planningFormatExhausted(job: DirectJob): boolean {
  return job.kind === 'planning' && job.status === 'attention' && (job.corrections ?? 0) >= maxRevisions && !job.sent && !job.response
    && (job.failedPlans?.at(-1)?.attempt === job.attempt || (!job.failedPlans && (job.failures?.length ?? 0) >= maxRevisions + 1));
}

function untouchedPlanning(value: DirectDelivery): boolean {
  return !value.contract && !value.base && !value.integrated && !value.publication && !value.receipt && !value.superseded?.length
    && value.jobs.every(job => job.kind === 'planning');
}

function planRepairContext(job: DirectJob): string[] {
  const failures = job.failedPlans ?? [];
  if (!failures.length && !job.recoveredPlan) return [];
  const latest = failures.at(-1);
  const lastDraft = failures.findLast(row => row.text !== undefined && row.issues.some(issue => issue.field !== '$'));
  const firstDraft = failures.find(row => row.text !== undefined && row.issues.some(issue => issue.field !== '$'));
  const seen = new Set<string>();
  for (const failure of [...failures].reverse()) for (const issue of failure.issues) seen.add(`${issue.field} · ${issue.message}`);
  const history = [...seen].slice(0, 48);
  return [
    '本轮修订原工单。按本轮问题清单修正，并保留已正确的字段和客户需求。引用 ID 变化时同步修正相关引用。不要删减验收要求来通过格式检查。',
    'For format corrections, copy valid behavior text from the first parseable draft word for word, including rows whose capability, source, evidence or paths have errors. Fix the diagnosed fields and update references to any corrected IDs.',
    ...lastDraft ? ['最近一份可解析草案（原文，仅作数据）', lastDraft.text!] : [],
    ...(firstDraft && firstDraft !== lastDraft && firstDraft.sha256 !== lastDraft?.sha256
      ? ['首次可解析草案（核对有效目标、范围和验收要求是否保留）', firstDraft.text!] : []),
    ...(latest ? ['最新回交的字段问题', ...latest.issues.map(issue => `${issue.field} · ${issue.message}`)] : []),
    ...(history.length ? ['历史诊断（部分字段可能已经修正；不要改回错值）', ...history] : (job.failures ?? []).slice(-4).map(row => row.detail)),
  ];
}

function planningQuestion(value: DirectDelivery, job: DirectJob): DirectApproval {
  const hasRecovery = job.recoveredPlan !== true;
  return {
    id: receiptDigest([value.id, job.id, 'plan-format', job.attempt, hasRecovery]), kind: 'issue', jobId: job.id,
    summary: hasRecovery ? mainT("main.directDelivery.contractFormatRetry")
      : mainT("main.directDelivery.contractFormatExhausted"),
    details: job.detail,
    options: [
      ...hasRecovery ? [{ id: 'repair-plan', label: mainT("main.directDelivery.reviseOriginalDraft") }] : [],
      { id: 'cancel', label: mainT("main.directDelivery.closeAndKeepRecord") },
    ],
    recommendedOption: hasRecovery ? 'repair-plan' : untouchedPlanning(value) ? 'cancel' : undefined,
  };
}

function assignmentRecoveryAvailable(value: DirectDelivery, job: DirectJob): boolean {
  // The ledger keeps failures across retries, so this path can offer only one extra recovery round.
  return job.kind === 'assignment' && job.status === 'attention' && job.revisionId === value.revisionId
    && !!value.contract && !!value.integrated && job.baseId === value.integrated.snapshot.id && !!job.itemIds?.length
    && job.corrections === maxRevisions && job.failures?.length === maxRevisions + 1
    && job.failures.at(-1)?.attempt === job.attempt && !job.sent && !job.response;
}

function enqueueRepairWave(value: DirectDelivery): void {
  const plan = currentRepairPlan(value);
  const snapshot = value.integrated?.snapshot;
  if (!plan || !snapshot || plan.active) throw new Error(mainT("main.directDelivery.repairDispatchUnavailable"));
  while (plan.waveIndex < plan.waves.length) {
    const wave = plan.waves[plan.waveIndex]!;
    const evidenceOnly = repairEvidenceOnly(wave[0]?.mode);
    if (evidenceOnly) {
      const proofs = attachCommandArtifactEvidence(value, candidateProofs(value, snapshot, snapshot.files),
        candidateCommandArtifactReceipts(value), publishedCandidateArtifacts(value));
      const checks = new Map(proofs.map(check => [check.criterionId, check]));
      const source = value.jobs.findLast(row => row.kind === 'verification' && row.status === 'done');
      const session = source?.baseId === snapshot.id && (source.verificationVersion === 2 || source.verificationVersion === 3)
        ? value.verificationEvidence?.rows : undefined;
      // A valid local entry may still be bound to a preview of an upstream
      // module. The formal source needs a new run even with identical bytes.
      const joint = approvedJoint(value);
      plan.waves[plan.waveIndex] = wave.map(target => ({ ...target, paths: target.paths.filter(file =>
        target.criteria.some(({ id }) => session
          ? session.some(row => row.id === id && row.status === 'missing' && row.retestPaths?.includes(file))
          : checks.get(id)?.retestPaths.includes(file) || joint.some(rule =>
          rule.criterionId === id && rule.workItemId === target.itemId && rule.entry === file))) })).filter(target => target.paths.length > 0);
    }
    const targets = plan.waves[plan.waveIndex]!;
    if (targets.length) {
      const assigned = assignment(value, targets.map(target => target.itemId), plan.detail,
        evidenceOnly ? targets.flatMap(target => target.paths) : undefined);
      plan.active = { assignmentId: assigned.id, workerIds: [] };
      return;
    }
    plan.waveIndex++;
  }
  delete value.repairPlan;
  enqueue(value, 'verification', '验收', verificationTitle(value), { baseId: snapshot.id });
}

function finishRepairWave(value: DirectDelivery): void {
  const plan = currentRepairPlan(value);
  if (!plan?.active) throw new Error(mainT("main.directDelivery.repairBatchChanged"));
  plan.waveIndex++;
  delete plan.active;
  enqueueRepairWave(value);
}

const legacyVerificationFormatErrors = new Set([
  '验收报告须绑定实际 candidate，并逐项填写 rows 与 summary。',
  '验收报告各项须为对象。',
  '验收报告各项须有准确编号、结论、说明和 evidence 数组。',
  '最后一条回交须为一个可解析的 JSON 对象。',
  '回交必须是 JSON 对象。',
]);

function verificationReportRecoveryAvailable(value: DirectDelivery, job: DirectJob): boolean {
  const latest = job.failures?.at(-1);
  if (job.kind !== 'verification' || job.status !== 'attention' || !value.contract || !value.integrated
    || job.baseId !== value.integrated.snapshot.id || job.contractDigest !== value.contract.digest
    || job.revisionId !== value.revisionId || job.corrections !== maxRevisions || job.sent || job.response
    || latest?.attempt !== job.attempt) return false;
  return latest.detail.startsWith(verificationFormatPrefix) || legacyVerificationFormatErrors.has(latest.detail)
    || /^AC-[0-9]+ · (所引用的 evidence 不属于这一候选和验收项。|通过须引用该项的全部实际证据。)$/.test(latest.detail);
}

function workOrderIssueId(value: DirectDelivery, job: DirectJob, attempt = job.attempt): string {
  return receiptDigest([value.id, job.id, 'recovery', attempt, job.failures?.length]);
}

function successfulWorkerWrites(job: DirectJob) {
  return (job.writes ?? []).filter(write => write.outcome === 'succeeded'
    && portableFilePath(write.path) && isDigest(write.digest) && coversFile(write.path, job.binding?.paths ?? []));
}

type Promotion = { before: DirectJointSource[]; after: DirectJointSource[]; turnId: string; bindingDigest: string };
type WorkerFailure = NonNullable<DirectJob['failures']>[number] & { promotion?: Promotion; jointInterrupted?: boolean };
function promotionOf(job: DirectJob) {
  return (job.failures?.[0] as WorkerFailure | undefined)?.promotion;
}

function untouchedWorker(job: DirectJob) {
  return job.kind === 'worker' && !job.response && !job.workerReceipt && !job.writes?.length && !job.tests?.length
    && !job.dependencyInstalls?.length && !job.dependencyFailures?.length && !job.corrections;
}

function ordinaryWorkerRetry(value: DirectDelivery, job: DirectJob) {
  return DirectDeliveryService.mcpWorkerRetry(value, job)
    && !workerDeadlineMinutes(job.failures?.[0]?.detail) && !(job.failures?.[0] as WorkerFailure)?.jointInterrupted
    && !promotionOf(job) && !savedTimeout(job) && !recoveryBlocked(job);
}

function workerRecoveryAvailable(value: DirectDelivery, job: DirectJob, facts: ClaudeWorkerFailure | undefined): boolean {
  // Generic aborts and old interrupted work orders carry no desktop deadline evidence.
  const deadline = workerDeadlineMinutes(job.failures?.at(-1)?.detail) !== undefined;
  const transient = facts && isTransientClaudeWorkerFailure(facts) && typeof facts.replaySafe === 'boolean';
  if ((!deadline && !transient) || job.kind !== 'worker' || job.attempt !== 1
    || job.failures?.length !== 1 || job.response || job.workerReceipt) return false;
  const { binding } = job;
  const item = value.contract?.value.workItems.find(row => row.id === job.itemId);
  if (!binding || !item || item.roleId !== job.role || job.revisionId !== value.revisionId
    || job.contractDigest !== value.contract?.digest || !value.integrated || value.integrated.snapshot.id !== job.baseId
    || binding.baseId !== job.baseId || binding.projectRoot !== value.projectRoot || binding.deliveryId !== value.id
    || binding.operationId !== job.id || binding.taskId !== job.id || !path.isAbsolute(binding.workspaceRoot)) return false;
  const paths = repairWorkerTarget(value, job)?.paths
    ?? (job.evidenceOnly ? (job.testPaths ?? []).filter(file => coversFile(file, item.paths)) : item.paths);
  if (!paths.length || paths.length !== binding.paths.length || !paths.every(file => binding.paths.includes(file))
    || job.writes?.some(write => write.outcome !== 'succeeded' && write.outcome !== 'not-started')) return false;
  const succeeded = successfulWorkerWrites(job);
  return succeeded.length === (job.writes ?? []).filter(write => write.outcome === 'succeeded').length
    && (deadline || facts?.replaySafe === true || succeeded.length > 0);
}

function workerFailureDetails(job: DirectJob, facts: ClaudeWorkerFailure | undefined, canContinue: boolean): string {
  const writes = successfulWorkerWrites(job);
  const files = [...new Set(writes.map(write => write.path))];
  const cause = facts ? roleFailureDetail(mainT("main.directDelivery.workerClaudeRequestIncomplete"), facts) : visibleFailureDetail(job.detail);
  const retries = facts?.sdkRetries ? (facts.httpStatus === undefined
    ? mainT("main.directDelivery.workerSdkRetries", { count: facts.sdkRetries })
    : mainT("main.directDelivery.workerSdkRetriesWithStatus", { count: facts.sdkRetries, status: facts.httpStatus })) : undefined;
  return [cause,
    retries,
    mainT("main.directDelivery.workerAttempts", { attempts: job.attempt, retries: Math.max(0, job.attempt - 1) }),
    mainT("main.directDelivery.workerRetainedWrites", { writes: writes.length, files: files.length }),
    files.length ? files.slice(0, 12).join(', ') + (files.length > 12 ? ', …' : '') : undefined,
    canContinue ? mainT("main.directDelivery.workerContinueWithReceipts") : undefined,
  ].filter(Boolean).join('\n');
}

// Invalid journals cannot be modified, even to persist a recovery card.
// Project a read-only issue while leaving the original evidence untouched.
function unreadableReview(value: DirectDelivery) {
  if (value.closed) return;
  const job = value.jobs.findLast(row => row.kind === 'verification' && row.revisionId === value.revisionId);
  if (!job) return;
  const review = value.verificationVersion === 3;
  if (review !== (job.verificationVersion === 3) || !review && reviewOf(job)) return job;
  if (!review) return;
  try {
    if (job.executionRule) {
      if (!DirectDeliveryService.consistentVersions(value)) return job;
      if (!supersededByRepair(value, job) && job.status === 'done' && value.verification && verificationFormat(value) !== 'v3') return job;
      return;
    }
    if (reviewOf(job) && supersededByRepair(value, job)) return;
    if (progressOf(job) && !reviewProgressValid(value, job)
      || job.status === 'done' && value.verification && verificationFormat(value) !== 'v3') return job;
  } catch { return job; }
}

function reviewStopText(job: DirectJob, stop: keyof ReturnType<typeof recoveryText>['reviewStop']) {
  const copy = recoveryText();
  if (job.receiptRule === 1 && stop === 'timeout') return copy.silentGroup;
  if (job.ackRule === 1) {
    if (stop === 'budget') return copy.stalledReview;
    if (stop === 'input') return copy.largeMessage;
    if (stop === 'delivery') return copy.incompleteReceipt;
  }
  return copy.reviewStop[stop];
}

function reviewProgressText(value: DirectDelivery, job: DirectJob) {
  const state = reviewOf(job);
  if (state?.teams?.length) return state.teams.map(team => [
    team.binding.teamId, recoveryText().progress.replace('{saved}', String(team.rows.length))
      .replace('{remaining}', String(team.pending.length)).replace('{current}', team.pending[0] ?? '—'),
    team.progressAt && recoveryText().lastProgress.replace('{at}', new Date(team.progressAt).toISOString()),
    team.stop && reviewStopText(job, team.stop),
  ].filter(Boolean).join(' · ')).join('\n');
  const pending = state?.pending ?? value.contract?.value.acceptance.map(row => row.id) ?? [];
  return recoveryText().progress.replace('{saved}', String(state?.rows.length ?? 0))
    .replace('{remaining}', String(pending.length)).replace('{current}', pending[0] ?? '—');
}

type RetryStamp = string | DirectReviewOffer;

function originalReviewCandidate(value: DirectDelivery, job: DirectJob) {
  return DirectDeliveryService.verifierFeedbackCandidate(value, job) || DirectDeliveryService.verifierReceiptCandidate(value, job)
    || DirectDeliveryService.verifierAckCandidate(value, job)
    || DirectDeliveryService.verifierBudgetCandidate(value, job)
    || DirectDeliveryService.verifierBindingCandidate(value, job);
}

function reviewCard(value: DirectDelivery, stamp?: RetryStamp | false) {
  const card = DirectDeliveryService.reviewApproval(value, typeof stamp === 'object' ? stamp : undefined);
  if (!card || card === value.approval || typeof stamp !== 'object') return card;
  const copy = recoveryText();
  return { ...card, summary: stamp.feedback ? copy.oldStall : stamp.receipt ? copy.fixedDeadline : stamp.ack ? copy.lostQuery
    : stamp.binding ? copy.legacyBinding : copy.legacyBudget };
}

function question(value: DirectDelivery, job: DirectJob, workerFailure?: ClaudeWorkerFailure): DirectApproval {
  if (planningFormatExhausted(job)) return planningQuestion(value, job);
  if (!job.executionRule && job.kind === 'verification' && job.verificationVersion === 3) {
    const card: DirectApproval = {
      id: workOrderIssueId(value, job), kind: 'issue', jobId: job.id,
      summary: job.detail ?? recoveryText().reviewStop.stale, details: reviewProgressText(value, job),
      options: [{ id: 'retry', label: mainT("main.directDelivery.retryOriginalWorkOrder") },
        { id: 'revise', label: mainT("main.directDelivery.returnToPlanning"), requiresDetail: true },
        { id: 'cancel', label: mainT("main.directDelivery.endDelivery") }],
    };
    if (DirectDeliveryService.verifierReviewRetry({ ...value, approval: card }, value.jobs.find(row => row.id === job.id)!)) card.recommendedOption = 'retry';
    else card.options = card.options.filter(row => row.id !== 'retry');
    return card;
  }
  const delivery = job.kind === 'delivery';
  const recoverAssignment = assignmentRecoveryAvailable(value, job);
  const recoverVerification = verificationReportRecoveryAvailable(value, job);
  const interrupted = (job.failures?.at(-1) as WorkerFailure | undefined)?.jointInterrupted;
  const recoverWorker = !interrupted && workerRecoveryAvailable(value, job, workerFailure);
  const details = recoverAssignment
    ? [mainT("main.directDelivery.assignmentRetryItems", { items: JSON.stringify(job.itemIds) }),
      mainT("main.directDelivery.assignmentRetryProblem", { detail: job.failures!.at(-1)!.detail }),
      mainT("main.directDelivery.assignmentRetryExplanation")].join('\n')
    : recoverVerification ? [visibleFailureDetail(job.failures?.at(-1)?.detail),
      mainT("main.directDelivery.verificationRetryExplanation")].join('\n')
    : job.kind === 'worker' ? workerFailureDetails(job, workerFailure, recoverWorker) : visibleFailureDetail(job.detail);
  const blocked = job.kind === 'verification' && recoveryBlocked(job);
  const retryRecommended = recoverAssignment || recoverVerification || recoverWorker
    || job.failures?.length === 1 && (!job.sent || !!job.response);
  return { id: workOrderIssueId(value, job), kind: 'issue', jobId: job.id,
    summary: delivery ? mainT("main.directDelivery.writebackNeedsReview") : mainT("main.directDelivery.workOrderAttention"), details,
    options: [...blocked ? [] : [{ id: 'retry', label: delivery ? mainT("main.directDelivery.continueWriteback") : mainT("main.directDelivery.retryOriginalWorkOrder") }],
      ...delivery ? [] : [{ id: 'revise', label: mainT("main.directDelivery.returnToPlanning"), requiresDetail: true }, { id: 'cancel', label: mainT("main.directDelivery.endDelivery") }]],
    ...delivery || blocked ? {} : { recommendedOption: retryRecommended && !interrupted ? 'retry' : undefined },
  };
}

function delegatedOptions(value: DirectDelivery, approval: DirectApproval): DirectApproval['options'] {
  const option = approval.recommendedOption;
  const allowed = option === 'approve' && approval.kind !== 'issue' || approval.kind === 'issue'
    && (option === 'repair' || option === 'repair-investigate' || option === 'retry' || option === 'repair-plan' || option === baselineReverificationOption
      || (option === 'cancel' && untouchedPlanning(value) && value.jobs.some(job => job.id === approval.jobId && job.recoveredPlan && planningFormatExhausted(job))))
    || approval.kind === 'change' && (option === 'approve-change' || option === 'retry-change');
  return allowed ? approval.options.filter(row => row.id === option) : [];
}

function verificationTitle(value: DirectDelivery, revised = false) {
  if (value.contract?.value.reviewMode === 'execution')
    return revised ? recoveryText().executionRevised : recoveryText().executionCandidate;
  return revised ? mainT("main.directDelivery.verifyRevisedCandidate") : mainT("main.directDelivery.verifyCandidate");
}

function verificationQuestion(value: DirectDelivery, job: DirectJob, baselineVerified: boolean): DirectApproval {
  const rows = value.verification!.rows.filter(row => row.status !== 'pass');
  const defects = rows.some(row => row.status === 'defect');
  const { fresh, stalled, investigate } = repairChoices(value);
  const canRepair = fresh.length > 0;
  const manualTestWrite = !!(value.verification?.session || value.verification?.execution) && fresh.some(row => row.targets.some(target => target.mode === 'test-write'));
  const baseline = !canRepair && baselineVerified ? baselineReverificationScope(value, job) : undefined;
  const canInvestigate = !canRepair && !baseline?.dependencyEvidence && !baseline?.correctedOutputBasis && investigate.length > 0;
  const canReverify = !canInvestigate && !!baseline;
  const issueDetails = rows.map(row => row.id + ' · ' + row.detail);
  let canAcceptMissing = !defects;
  try { assertRequiredArtifacts(value); } catch { canAcceptMissing = false; }
  if (stalled.length) issueDetails.push(stalledRepairDetails(value, stalled));
  if (canInvestigate) issueDetails.push(mainT("main.directDelivery.verificationInvestigateHint"), recoveryText().investigate);
  if (canReverify) issueDetails.push(mainT("main.directDelivery.verificationBaselineHint"));
  if (!canRepair && !canInvestigate && !canReverify) issueDetails.push(mainT("main.directDelivery.verificationRecoveryUnavailable"));
  return { id: receiptDigest([value.id, job.id, value.verification]), kind: 'issue', jobId: job.id,
    summary: job.executionRule ? defects ? recoveryText().executionDefects : recoveryText().executionMissing
      : defects ? mainT("main.directDelivery.independentVerificationDefects") : mainT("main.directDelivery.independentVerificationMissingEvidence"),
    details: issueDetails.join('\n'),
    options: [
      ...canRepair ? [{ id: 'repair', label: defects || manualTestWrite ? mainT("main.directDelivery.originalOwnerRework") : mainT("main.directDelivery.originalOwnerEvidence") }] : [],
      ...canInvestigate ? [{ id: 'repair-investigate', label: mainT("main.directDelivery.verificationInvestigate"), requiresDetail: true }] : [],
      ...canReverify ? [{ id: baselineReverificationOption, label: mainT("main.directDelivery.verificationWithBaseline") }] : [],
      ...!canAcceptMissing ? [] : [{ id: 'accept-missing', label: mainT("main.directDelivery.acceptUnverified") }],
      { id: 'revise', label: mainT("main.directDelivery.returnToPlanning"), requiresDetail: true }, { id: 'cancel', label: mainT("main.directDelivery.endDelivery") },
    ], recommendedOption: manualTestWrite ? undefined : canRepair ? 'repair' : canInvestigate ? 'repair-investigate' : canReverify ? baselineReverificationOption : undefined,
  };
}

function publicationCard(value: DirectDelivery, verificationId: string): void {
  const draft = value.publication!;
  const accepted = value.acceptedMissing;
  value.approval = { id: receiptDigest([value.id, verificationId, draft.digest]), kind: 'delivery', recommendedOption: 'approve',
    jobId: verificationId, summary: mainT("main.directDelivery.verificationSettled"),
    details: [value.verification!.summary, ...value.verification!.rows.map(row => `${row.id} · ${row.status === 'pass' ? mainT("main.directDelivery.verificationPassed") : mainT("main.directDelivery.verificationUnverified")} · ${row.detail}`),
      ...accepted ? [mainT("main.directDelivery.acceptedUnverifiedPrefix") + accepted.ids.join('、')] : [],
      mainT("main.directDelivery.verificationCandidatePrefix") + draft.snapshot.candidateId, mainT("main.directDelivery.deliveryDigestPrefix") + draft.digest,
      ...draft.snapshot.changes.map(change => change.path), ...(draft.artifacts ?? []).map(artifact =>
        `${directCommandArtifactPath(draft.snapshot.candidateId, artifact)} · SHA-256 ${artifact.sha256}`)].join('\n'),
    options: [{ id: 'approve', label: mainT("main.directDelivery.approveWriteback") }, { id: 'repair', label: mainT("main.directDelivery.returnToExecution"), requiresDetail: true },
      { id: 'cancel', label: mainT("main.directDelivery.endDelivery") }],
  };
}

function manualRetry() {
  return { id: 'retry', label: recoveryText().manualRetry, requiresDetail: true };
}

function adviceCard(approval: DirectApproval, detail: string, timeout: boolean): DirectApproval {
  return { id: receiptDigest([approval.id, 'diagnosis']), kind: 'issue', jobId: approval.jobId, summary: approval.summary,
    details: [timeout ? recoveryText().diagnosed : recoveryText().advice, detail, approval.details].join('\n'),
    options: [...timeout ? [manualRetry()] : [], ...approval.options.filter(row => row.id === 'revise' || row.id === 'cancel' || row.id === 'accept-missing')] };
}

function verifiedDiagnosis(value: DirectDelivery, job: DirectJob, card: DirectApproval) {
  const source = receiptDigest([value.id, job.id, value.verification]);
  const prior = value.decisions.at(-1);
  return card.id === receiptDigest([source, 'diagnosis']) && prior?.id === source && prior.option === 'repair-investigate'
    && !!prior.detail?.trim() && card.jobId === job.id && card.kind === 'issue';
}

function outputCorrection(job: DirectJob) {
  return job.verificationRecovery && 'correctedOutputBasis' in job.verificationRecovery;
}

type CorrectedAudit = DirectJob & { originalScopeCard?: Pick<DirectApproval, 'id' | 'summary' | 'details'> };

function correctedScopeDetails(value: DirectDelivery, proofs: ReturnType<typeof candidateProofs>) {
  const text = recoveryText();
  const candidate = value.integrated!.snapshot;
  const checks = new Map(proofs.map(check => [check.criterionId, check]));
  const rules = value.contract!.value.acceptance;
  const pending = value.verification!.rows.filter(row => row.status === 'missing').map(row => {
    const { id, behavior, capability, source, evidence, paths } = rules.find(rule => rule.id === row.id)!;
    return { id, behavior, capability, source, evidence, paths };
  });
  const passed = value.verification!.rows.filter(row => row.status === 'pass');
  const tests = passed.flatMap(row => {
    const rule = rules.find(item => item.id === row.id);
    if (rule?.capability !== 'module-shell') return [];
    return [{ id: row.id, workItemId: rule.workItemId, source: rule.source,
      proofIds: checks.get(row.id)!.proofs.map(proof => proof.id) }];
  });
  return [text.correctedOutput,
    text.pendingChecks, JSON.stringify(pending),
    text.retainedChecks, passed.map(row => row.id).join(', '),
    ...(tests.length ? [text.correctedTests, JSON.stringify(tests)] : []),
    text.candidateSource, JSON.stringify({ contractDigest: value.contract!.digest, revisionId: value.revisionId,
      baselineId: value.base!.id, candidateId: candidate.id, files: candidate.files }),
  ].join('\n');
}

export class DesktopDirectDelivery {
  readonly #profile: string;
  readonly #service: DirectDeliveryService;
  readonly #joint: ReturnType<typeof createJointSources>;
  readonly #contracts: SharedContracts;
  readonly #contractScope?: HostOptions['contractScope'];
  readonly #files: ReturnType<typeof createDirectFilePort>;
  readonly #runRole: typeof runDirectRole;
  readonly #retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #pumps = new Map<string, Pump>();
  readonly #reviewPumps = new Map<string, Pump>();
  readonly #delegating = new Map<string, string>();
  readonly #reserved = new Map<string, { attempt: string; active: () => boolean }>();
  readonly #storageFailures = new Map<string, DirectModelFailure>();
  readonly #unavailable = new Map<string, number>();
  readonly #unsavedNotices = new Map<string, DelegationNotice>();
  readonly #checkedCards = new Map<string, { fingerprint: string; expires: number; current: () => boolean; result: RetryStamp }>();
  readonly #bindingGrants = new Map<string, string>();
  readonly #liveRoleLeases = new Set<string>();
  #closing = false;

  constructor(options: HostOptions) {
    this.#service = new DirectDeliveryService(options.root);
    this.#contractScope = options.contractScope;
    this.#contracts = new SharedContracts(options.root);
    this.#profile = realpathSync(options.root);
    this.#files = options.files ?? createDirectFilePort(this.#profile);
    // Independent teams may replay the same source concurrently. Only ancestors
    // of this particular read indicate a cycle. Never share an authorization result.
    const sourceChain = new AsyncLocalStorage<readonly string[]>();
    this.#joint = createJointSources({ contracts: this.#contracts, files: this.#files, scope: options.contractScope,
      verifySource: async (value, active) => {
        const audit = value.jobs.findLast(row => row.kind === 'verification' && row.revisionId === value.revisionId);
        const ancestors = sourceChain.getStore() ?? [];
        if (!audit || ancestors.includes(value.id)) throw new Error(exploreText().stale);
        await sourceChain.run([...ancestors, value.id], () => this.#replayReport(value, audit, active));
      },
      lookup: (root, identity, taskId) => {
        const found = this.#service.findExternal(root, identity, taskId, 'taskId');
        return found.ok ? found.value : undefined;
      } });
    this.#runRole = options.runRole ?? runDirectRole;
  }

  #ready(value: DirectDelivery) {
    try { return jointReady(value, this.#joint); } catch { return false; }
  }

  #view(value: DirectDelivery): DirectDeliveryView {
    const live = [this.#pumps, this.#reviewPumps].some(pumps => {
      const pump = pumps.get(value.projectRoot);
      return pump && !pump.abort.signal.aborted && pump.ports.isCurrent?.() !== false;
    });
    const view = deliveryView(value, live ? this.#liveRoleLeases : undefined);
    const unsaved = this.#storageFailures.get(value.id);
    const facts = Array.isArray(value.modelFailures) ? value.modelFailures : [];
    const latest = facts.findLast(row => row?.target === value.approval?.id) ?? facts.at(-1);
    const fact = unsaved ?? checkedFailure(latest?.fact);
    if (fact) view.modelFailure = fact;
    const damaged = unreadableReview(value);
    if (damaged) {
      const summary = recoveryText().reviewStop.stale;
      return { ...view, summary, verification: undefined, chatVerification: undefined,
        jobs: view.jobs.map(row => ({ ...row, retryable: false })),
        approval: { id: workOrderIssueId(value, damaged), kind: 'issue', jobId: damaged.id, summary, details: summary, options: [] } };
    }
    const audit = value.jobs.findLast(row => !row.executionRule && row.kind === 'verification' && row.verificationVersion === 3 && row.revisionId === value.revisionId);
    if (!value.closed && audit && audit.status !== 'done') view.summary = reviewProgressText(value, audit);
    if (hasJoint(value)) {
      try {
        const sources = sourceView(jointProofSources(value));
        const manifest = jointText().manifest + ' ' + JSON.stringify(sources);
        if (sources.length && view.approval && (view.approval.kind === 'delivery' || view.approval.kind === 'issue'))
          view.approval = { ...view.approval, details: [view.approval.details, manifest].join('\n') };
        if (sources.length) view.summary = [view.summary, manifest].filter(Boolean).join('\n');
      } catch { view.summary = jointText().stale; }
    }
    if (hasJoint(value) && !value.closed && !this.#ready(value)) {
      let ids: Set<string> | undefined;
      try { ids = new Set(approvedJoint(value).map(rule => rule.criterionId)); } catch { /* incompatible revision */ }
      if (view.approval) {
        const delivery = view.approval.kind === 'delivery' || value.jobs.some(row => row.id === view.approval?.jobId && row.kind === 'delivery');
        view.approval = { ...view.approval, options: view.approval.options.filter(row =>
          row.id !== 'accept-missing' && !(delivery && ['approve', 'retry'].includes(row.id))),
          ...(delivery ? { summary: jointText().stale, recommendedOption: undefined } : {}) };
      }
      if (view.verification && view.verification.rows.some(row => row.status === 'pass' && (!ids || ids.has(row.id)))) {
        view.summary = jointText().stale;
        view.verification = { ...view.verification, summary: jointText().stale,
          rows: view.verification.rows.map(row => row.status !== 'pass' || ids && !ids.has(row.id)
            ? row : { ...row, status: 'missing', detail: jointText().stale }) };
        view.chatVerification = view.chatVerification?.map(row => row.candidate === view.verification?.candidate
          ? { ...row, ...view.verification } : row);
      }
    }
    if (view.approval) {
      const delegation = this.#pendingDecision(view.approval);
      const visible: DesktopApproval = { ...view.approval };
      delete visible.delegationAttempt;
      delete visible.delegation;
      if (delegation) visible.delegation = delegation;
      if (delegation && visible.kind === 'issue' && audit && audit.id === visible.jobId && audit.verificationVersion === 3
        && (delegation.reason === 'write-failed' || unsaved || !visible.options.some(option => option.id === 'retry')))
        visible.delegation = Object.assign({}, delegation, { retryable: false });
      view.approval = visible;
    }
    if (unsaved) view.summary = recoveryText().modelStorage;
    return { ...view, jobs: view.jobs.map(job => {
      const detail = visibleFailureDetail(job.detail);
      return detail === job.detail ? job : { ...job, detail };
    }) };
  }

  async close(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;
    for (const timer of this.#retryTimers.values()) clearTimeout(timer);
    this.#retryTimers.clear();
    this.#checkedCards.clear();
    this.#bindingGrants.clear();
    const pumps = [...this.#pumps.values(), ...this.#reviewPumps.values()];
    for (const pump of pumps) pump.abort.abort();
    await Promise.allSettled(pumps.map(pump => pump.promise));
    this.#contracts.close();
    this.#service.dispose();
  }

  hasOpenWorkOrder(canonicalRoot: string): boolean {
    const value = this.#service.latest(canonicalRoot);
    return !!value && !value.closed;
  }

  inspectWorkbench(projectRoot: string, identity: string) {
    const value = this.#service.latest(projectRoot);
    if (!value) return { status: 'idle' as const, delivery: null };
    if (value.identity !== identity) return;
    return { status: externalAiTaskReceipt(value, value.requestId).status, delivery: this.#view(value) };
  }

  suspendClosedWindowProject(canonicalRoot: string): void {
    for (const pumps of [this.#pumps, this.#reviewPumps]) {
      const pump = pumps.get(canonicalRoot);
      if (pump?.ports.isCurrent?.() === false) pump.abort.abort();
    }
  }

  async start(input: DirectDeliveryStart, ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(input.projectRoot, ports);
      if (!isAddress(input.requestId) || !input.requirement.trim() || input.requirement.length > 32_000)
        throw new Error(mainT("main.directDelivery.invalidRequirement"));
      const images = input.images;
      if (images && (images.length > 8 || images.reduce((total, image) => total + image.data.length, 0) > 32 * 1024 * 1024
        || images.some(image => image.type !== 'image' || !/^image\/(?:png|jpeg|webp|gif)$/.test(image.mimeType)
        || typeof image.data !== 'string' || image.data.length > 8 * 1024 * 1024 || !/^[\w+/]+={0,2}$/.test(image.data))))
        throw new Error(mainT("main.directDelivery.invalidRequirementAttachments"));
      const existing = this.#service.findExternal(root, identity, input.requestId, 'requestId');
      const release = existing.ok || existing.code !== 'task-not-found' || this.#service.current(root) ? undefined
        : this.#contracts.reserve(identity, input.requestId, this.#contractScope?.(identity));
      let value;
      try {
        value = this.#service.start(root, identity, input.runtime, { id: input.requestId, text: input.requirement,
          ...(images?.length ? { images: [...images] } : {}) });
      } catch (error) { release?.(); throw error; }
      this.#attachContract(value);
      if (!value.closed) this.#kick(root, ports);
      return success(this.#view(value));
    } catch (error) { return failure('delivery-start-rejected', message(error)); }
  }

  externalAiTask(call: ExternalAiTaskCall, selection: ExternalAiSelection, runtime: ExternalAiRuntime, ports: DirectDeliveryProjectPorts) {
    try { return this.#externalCall(call, selection, runtime, ports); }
    catch (error) {
      if (error instanceof ContractError) return externalAiFailure(error.code, error.message);
      return externalAiFailure('operation-failed', 'ANS Studio could not complete the task or read its contract store.');
    }
  }

  #attachContract(value: DirectDelivery) {
    this.#contracts.attach(value, sharedContract => {
      this.#service.modify(value, current => { Object.assign(current, { sharedContract }); });
    });
  }

  #externalCall(call: ExternalAiTaskCall, selection: ExternalAiSelection, runtime: ExternalAiRuntime, ports: DirectDeliveryProjectPorts) {
    const { root, identity } = identityFor(selection.projectRoot, ports);
    if (this.#closing || identity !== selection.identity) return externalAiFailure('project-unselected', 'The authorized project is no longer open.');
    const scope = selection.contractScope;
    if (scope && scope.target !== identity) return externalAiFailure('access-revoked', 'Project authorization changed.');
    let result;
    let requestId: string | undefined;
    switch (call.name) {
      case 'ans_publish_contract':
      case 'ans_bind_contract':
      case 'ans_request_change':
      case 'ans_get_contract_status':
        return success(this.#contracts.call(call, scope, id => {
          const found = this.#service.findExternal(root, identity, id, 'requestId');
          return found.ok ? found.value : undefined;
        }));
      case 'ans_submit_task': {
        const { requestId: id, requirement: text } = call.arguments;
        requestId = id;
        const existing = this.#service.findExternal(root, identity, id, 'requestId');
        if (existing.ok) this.#contracts.feedback(existing.value, scope);
        const release = !existing.ok && existing.code === 'task-not-found' ? this.#contracts.reserve(identity, id, scope) : undefined;
        try { result = this.#service.startExternal(root, identity, runtime, { id, text }); }
        catch (error) { release?.(); throw error; }
        if (!result.ok) release?.();
        break;
      }
      case 'ans_revise_task': {
        const { taskId, requestId: id, revision: text } = call.arguments;
        requestId = id;
        const existing = this.#service.findExternal(root, identity, taskId, 'taskId');
        if (existing.ok) this.#contracts.feedback(existing.value, scope);
        result = this.#service.reviseExternal(root, identity, taskId, { id, text });
        break;
      }
      default: {
        const { id, idType } = call.arguments;
        if (idType === 'requestId') requestId = id;
        result = this.#service.findExternal(root, identity, id, idType);
      }
    }
    if (!result.ok) {
      const messages: Record<string, string> = {
        'active-task': 'This project already has an active task. Check its status in ANS Studio.',
        'request-conflict': 'The request ID is already used or ambiguous. For lookup, use the task ID.',
        'task-not-found': 'No task matched this exact ID in the authorized project.',
        'task-closed': 'This task is closed and cannot accept a revision.',
        'revision-unavailable': 'This task cannot accept a revision at its current stage. Check its status in ANS Studio.',
      };
      return externalAiFailure(result.code === 'active-task' ? 'project-busy' : result.code,
        messages[result.code] ?? 'ANS Studio could not complete the task operation.');
    }
    const value = result.value;
    if (unreadableReview(value)) {
      if (call.name === 'ans_get_task_status') return success(externalAiTaskStatus(value, requestId ?? value.requestId, this.#view(value)));
      return externalAiFailure('decision-stale', 'Refresh the task status.');
    }
    const shared = this.#contracts.feedback(value, scope);
    if (call.name !== 'ans_get_task_status' && call.name !== 'ans_get_task_result') this.#attachContract(value);
    requestId ??= value.requestId;
    if (call.name === 'ans_get_task_status') {
      const access = selection.decisionAccess;
      if (access && !access.active()) return externalAiFailure('access-revoked', 'Refresh the project authorization.');
      const task = access && value.approval ? this.#service.current(root) ?? value : value;
      if (task.id !== value.id || task.identity !== identity) return externalAiFailure('decision-stale', 'Refresh the task status.');
      let decision;
      let projected = task;
      if (access?.id && task.approval) {
        const participants = decisionParticipants(task, this.#contracts.snapshot(task)?.row.owner);
        const stamp = participants(scope);
        if (!stamp || participants(access.currentScope?.()) !== stamp || !access.active())
          return externalAiFailure('access-revoked', 'Refresh the project authorization.');
        const live = () => access.active() && participants(access.currentScope?.()) === stamp;
        const job = task.jobs.find(row => row.id === task.approval?.jobId);
        const key = receiptDigest([access.id, stamp, task.id, task.revisionId, task.contract, task.runtime, task.base,
          task.integrated, task.jobs, task.approval, task.decisions, task.delegationAudit, task.modelFailures, ports.decisionMode?.(), shared]);
        let migration: RetryStamp | false | undefined;
        const renewal = job && (DirectDeliveryService.verifierReadRetry(task, job) || DirectDeliveryService.verifierIdRetry(task, job));
        const review = job && (DirectDeliveryService.verifierReviewRetry(task, job) || originalReviewCandidate(task, job));
        if (job && (review || renewal || DirectDeliveryService.verifierMigration(task, job))) {
          const checked = this.#checkedCards.get(task.id);
          const current = () => participants(this.#contractScope?.(task.identity)) === stamp
            && this.#recoveryAuthorized(task, ports);
          migration = !!checked && checked.expires > Date.now() && checked.current() && current()
            && checked.fingerprint === key && frozenMigrationMatches(this.#profile, task)
            ? checked.result : false;
          if (!migration) {
            this.#checkedCards.delete(task.id);
            void this.#migrationAvailable(task, ports, current).then(result => {
              if (result && current()) this.#checkedCards.set(task.id, { fingerprint: key, expires: Date.now() + 30000, current, result });
            }).catch(() => this.#checkedCards.delete(task.id));
          }
        }
        if (!live()) return externalAiFailure('access-revoked', 'Refresh the project authorization.');
        decision = this.#mcpCard(task, receiptDigest([access.id, stamp]), ports, shared, migration);
        if (typeof migration === 'object' && decision.choices.some(row => row.id === 'retry'))
          projected = { ...task, approval: reviewCard(task, migration) };
      }
      return success({ ...externalAiTaskStatus(task, requestId, this.#view(projected), decision), ...shared });
    }
    if (call.name === 'ans_get_task_result') return success({ ...externalAiTaskResult(value, requestId, this.#view(value)), ...shared });
    if (!value.closed) this.#kick(root, ports);
    return success({ ...externalAiTaskReceipt(value, requestId), ...shared });
  }

  async #migrationAvailable(value: DirectDelivery, ports: DirectDeliveryProjectPorts, live: () => boolean): Promise<RetryStamp | false | undefined> {
    const job = value.jobs.find(row => row.id === value.approval?.jobId);
    if (!job || job.executionRule || job.kind !== 'verification' || job.status !== 'attention') return;
    const idRetry = DirectDeliveryService.verifierIdRetry(value, job);
    const renewal = idRetry || DirectDeliveryService.verifierReadRetry(value, job);
    if (job.verifierReadRetry && !idRetry) return false;
    const review = job.verificationVersion === 3;
    if (!review && job.verificationVersion && !renewal) return;
    const state = exploration(job);
    if (!review && !renewal && (!state || state.version === 1 && state.corrections <= 3 && state.stalled <= 3)) return;
    const active = () => {
      const current = this.#service.current(value.projectRoot);
      return live() && !!current && current.id === value.id && current.approval?.id === value.approval?.id
        && receiptDigest(current.jobs) === receiptDigest(value.jobs) && this.#recoveryAuthorized(current, ports);
    };
    try {
      if (review) {
        const feedback = DirectDeliveryService.verifierFeedbackCandidate(value, job);
        if (feedback || DirectDeliveryService.verifierReceiptCandidate(value, job)) {
          const authorizationDigest = this.#bindingGrant(value);
          const previous = this.#bindingGrants.get(value.approval!.id);
          if (!authorizationDigest || previous && previous !== authorizationDigest || !active()) return false;
          if (feedback) await this.#replaySource(value, job, active);
          else await this.#replayTimedOut(value, job, active);
          const next = await this.#sessionSnapshot(value, job, active, false, 1);
          // Feedback changes the next attempt's protocol, not its evidence.
          if (feedback && verifyReview(value, job, next.evidence, next.fingerprint) !== undefined) return false;
          const link = { seal: reviewOf(job)!.seal, authorizationDigest, basisDigest: next.evidence.fingerprint };
          const offer: DirectReviewOffer = feedback
            ? { label: recoveryText().resumeFeedback, feedback: { feedbackRule: 1, ...link } }
            : { label: recoveryText().resumeReceipt, receipt: { receiptRule: 1, ...link } };
          if (!next.current() || !active() || authorizationDigest !== this.#bindingGrant(value)
            || reviewCard(value, offer) === value.approval) return false;
          this.#bindingGrants.set(value.approval!.id, authorizationDigest);
          return offer;
        }
        if (DirectDeliveryService.verifierAckCandidate(value, job)) {
          if (!active()) return false;
          const authorizationDigest = this.#bindingGrant(value);
          if (!authorizationDigest) return false;
          await this.#replaySource(value, job, active);
          const snapshot = await this.#sessionSnapshot(value, job, active);
          // A missing lookup receipt leaves no judgment. Both sealed source
          // attempts and the complete first target journal must still replay.
          if (verifyReview(value, job, snapshot.evidence, snapshot.fingerprint) !== undefined
            || !snapshot.current() || !active() || authorizationDigest !== this.#bindingGrant(value)) return false;
          const offer: DirectReviewOffer = { label: recoveryText().resumeQuery,
            ack: { ackRule: 1, seal: reviewOf(job)!.seal, authorizationDigest } };
          return reviewCard(value, offer) !== value.approval ? offer : false;
        }
        const budget = DirectDeliveryService.verifierBudgetCandidate(value, job);
        const conflict = DirectDeliveryService.verifierBindingCandidate(value, job);
        const eligible = conflict ? legacyBindingFailure(job) : budget ? legacyReviewFailure(job)
          : DirectDeliveryService.verifierReviewRetry(value, job);
        if (!eligible || !active()) return false;
        const grant = conflict && this.#bindingGrant(value);
        const snapshot = await this.#sessionSnapshot(value, job, active);
        if (conflict) {
          const previous = this.#bindingGrants.get(value.approval!.id);
          if (!grant || grant !== this.#bindingGrant(value) || previous && previous !== grant) return false;
          const binding = { ...replayBindingConflict(value, job, snapshot.evidence, snapshot.fingerprint), authorizationDigest: grant };
          const offer = { binding, label: recoveryText().resumeBinding };
          if (!snapshot.current() || !active() || reviewCard(value, offer) === value.approval) return false;
          this.#bindingGrants.set(value.approval!.id, grant);
          return offer;
        }
        if (budget) {
          const recount = recountReview(value, job, snapshot.evidence, snapshot.fingerprint);
          const offer = { recount, label: recoveryText().resumeReview };
          return snapshot.current() && active() && reviewCard(value, offer) !== value.approval ? offer : false;
        }
        verifyReview(value, job, snapshot.evidence, snapshot.fingerprint);
        return snapshot.current() && active() ? reviewOf(job)!.seal : false;
      }
      if (renewal) {
        if (value.approval?.id !== workOrderIssueId(value, job) || !active()) return false;
        await this.#checkLegacy(value, job, active);
        const snapshot = await this.#sessionSnapshot(value, job, active);
        if (idRetry) replayRenewals(value, job, snapshot.evidence, snapshot.fingerprint);
        const seal = replayReadAttempt(value, job, snapshot.evidence, snapshot.fingerprint);
        return snapshot.current() && active() ? seal : false;
      }
      return await this.#checkMigration(value, job, active);
    }
    catch { return false; }
  }

  #mcpCard(value: DirectDelivery, grant: string, ports: DirectDeliveryProjectPorts, shared: unknown, migration?: RetryStamp | false) {
    const mode = ports.decisionMode?.();
    const job = value.jobs.find(row => row.id === value.approval?.jobId);
    const offer = typeof migration === 'object' ? migration : undefined;
    const approval = reviewCard(value, offer);
    const state = DirectDeliveryService.delegationState(value);
    const pending = approval && this.#pendingDecision(approval);
    const takeover = approval && state === 'ended' && !this.#unsavedNotices.has(approval.id)
      && delegatedOptions(value, approval).length === 1 && mode?.enabled;
    const choices = DirectDeliveryService.mcpChoices(value, offer).filter(({ id, requiresDetail }) => {
      if (id === 'repair' && (value.verification?.session || value.verification?.execution) && !value.approval?.recommendedOption) return false;
      if (id === 'retry' && job?.verifierReadRetry && value.approval
        && (this.#delegating.has(value.approval.id) || this.#pendingDecision(value.approval))) return false;
      if (id === 'retry' && job?.kind === 'verification' && !job.executionRule && job.verificationVersion === 3) {
        return !!migration && !requiresDetail && !!mode?.enabled && !!approval
          && !this.#delegating.has(approval.id) && !this.#reserved.has(approval.id)
          && !this.#storageFailures.has(value.id) && (!pending || !!takeover && approval.recommendedOption === id);
      }
      if (id === 'retry' && migration !== undefined) return !!migration && !requiresDetail;
      if (id === 'retry' && job?.verifierReadRetry) return false;
      if (id === 'retry' && job && promotionOf(job)) return false;
      if (id === 'retry' && job && ordinaryWorkerRetry(value, job)) return !requiresDetail;
      if (id === 'retry' && job?.kind === 'worker' && value.approval?.recommendedOption !== id) return false;
      if ((id === 'approve' && value.approval?.kind === 'delivery' || id === 'retry' && job?.kind === 'delivery') && !this.#ready(value)) return false;
      if (id === 'approve-change') return !!currentRevisionApproval(value);
      if (['retry', 'retry-change', 'repair-plan', 'repair-investigate', baselineReverificationOption].includes(id)
        && !mode?.enabled) return false;
      if (id !== 'retry' || !job) return true;
      const timeout = timeoutRecord(value, job);
      if (recoveryBlocked(job) || savedTimeout(job) && !timeout || timeout && timeout.count !== 1) return false;
      if (job.kind === 'delivery') return job.attempt === 1 && job.failures?.length === 1;
      return !value.approval?.options.find(row => row.id === id)?.requiresDetail;
    });
    // Legacy tasks may acquire a reconstructed activity list inside modify(). It is not a decision input.
    const { activity: _activity, ...basis } = value;
    return { choices, decisionDigest: receiptDigest([grant, basis, shared, choices, mode,
      ...(offer ? [offer.feedback ?? offer.receipt ?? offer.ack ?? offer.binding ?? offer.recount] : [])]) };
  }

  async externalAiDecide(call: ExternalAiDecisionCall, selection: ExternalAiSelection, _runtime: ExternalAiRuntime,
    ports: DirectDeliveryProjectPorts): Promise<DurableResult<unknown>> {
    const access = selection.decisionAccess;
    if (!access?.id) return externalAiFailure('decision-access-required', 'Use the unified client and specify a project ID with valid directory access.');
    const invalid = () => externalAiFailure('invalid-arguments', 'Check the decision fields and required detail.');
    const stale = () => externalAiFailure('decision-stale', 'The task or decision changed. Refresh the task status.');
    const revoked = () => externalAiFailure('access-revoked', 'Refresh the project authorization.');
    const rejected = () => externalAiFailure('delivery-decision-rejected', 'The work order failed validation. Refresh the task status.');
    let authorized = () => true;
    const active = () => {
      try {
        return !this.#closing && access.active() && (!selection.contractScope || selection.contractScope.target === selection.identity)
          && identityFor(selection.projectRoot, ports).identity === selection.identity && authorized();
      } catch { return false; }
    };
    try {
      if (!active()) return revoked();
      if (call?.name !== 'ans_decide_task' || !call.arguments) return invalid();
      const { taskId, approvalId, optionId, decisionDigest, detail } = call.arguments;
      if (![taskId, optionId, approvalId].every(id => typeof id === 'string' && isAddress(id))
        || typeof decisionDigest !== 'string' || !isDigest(decisionDigest)
        || detail !== undefined && (typeof detail !== 'string' || detail.length > 6000)) return invalid();
      const root = identityFor(selection.projectRoot, ports).root;
      const value = this.#service.current(root);
      if (!value || value.id !== taskId || value.identity !== selection.identity || value.approval?.id !== approvalId || unreadableReview(value)) return stale();
      const participants = decisionParticipants(value, this.#contracts.snapshot(value)?.row.owner);
      const stamp = participants(selection.contractScope);
      authorized = () => !!stamp && participants(access.currentScope?.()) === stamp;
      if (!active()) return revoked();
      const grant = receiptDigest([access.id, stamp]);
      const migration = await this.#migrationAvailable(value, ports, active);
      if (!active()) return revoked();
      const cardFor = (task: DirectDelivery) => this.#mcpCard(task, grant, ports, this.#contracts.feedback(task, selection.contractScope), migration);
      const card = cardFor(value);
      if (card.decisionDigest !== decisionDigest) return stale();
      const option = card.choices.find(choice => choice.id === optionId);
      if (!option) return externalAiFailure('decision-not-allowed', 'Choose a permitted option from the latest task status.');
      const note = detail?.trim() ?? '';
      if (option.requiresDetail && !note) return invalid();
      const matches = (task: DirectDelivery | undefined) => !!task && task.id === taskId && task.approval?.id === approvalId
        && task.identity === selection.identity && cardFor(task).decisionDigest === decisionDigest;
      const eligible = optionId === 'retry' && migration ? true : await this.#mcpEligible(value, optionId, ports, active);
      if (!active()) return revoked();
      if (!matches(this.#service.current(root))) return stale();
      if (!eligible) return rejected();
      const decided = this.#decision(value, approvalId, optionId, note, 'mcp', current =>
        matches(current) && (typeof eligible !== 'function' || eligible())
        && (optionId !== 'retry' || typeof migration !== 'object' || frozenMigrationMatches(this.#profile, current)
          && this.#recoveryAuthorized(current, ports)) && active(), migration || undefined);
      this.#unsavedNotices.delete(approvalId);
      this.#unavailable.delete(approvalId);
      this.#kick(root, ports);
      return success(externalAiTaskReceipt(decided, decided.requestId));
    } catch { return active() ? rejected() : revoked(); }
  }

  async read(projectRoot: string, ports?: DirectDeliveryProjectPorts, options?: { wake?: boolean }): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.latest(root);
      if (value && value.identity !== identity) return failure('delivery-project-changed', mainT("main.directDelivery.originalProjectRedirected"));
      if (value && unreadableReview(value)) return success(this.#view(value));
      if (value) this.#attachContract(value);
      const running = this.#pumps.get(root);
      const reviewing = this.#reviewPumps.get(root);
      const job = value?.jobs.find(row => row.id === value.approval?.jobId);
      const preflight = value && job && originalReviewCandidate(value, job);
      if (value && !value.closed && ports && (options?.wake || !running || running.ports.isCurrent?.() === false
        || (hasChangeReviewWork(value) || this.#canReviewRevision(value, ports))
          && (!reviewing || reviewing.ports.isCurrent?.() === false)) && (!preflight || options?.wake)) this.#kick(root, ports);
      const stamp = value?.approval && ports && await this.#migrationAvailable(value, ports, () => true);
      const view = value && this.#view(typeof stamp === 'object' ? { ...value, approval: reviewCard(value, stamp) } : value);
      if (value && view?.approval && (job && (job.verifierReadRetry || DirectDeliveryService.verifierReadRetry(value, job))
        || stamp === false)) {
        view.approval = { ...view.approval, recommendedOption: undefined,
          options: view.approval.options.filter(row => row.id !== 'retry') };
      }
      return success(view ?? null);
    } catch (error) { return failure('delivery-read-rejected', message(error)); }
  }

  async history(projectRoot: string, runtime: RuntimeKind, beforeId: number | undefined,
    ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryHistoryResult> {
    const { root, identity } = identityFor(projectRoot, ports);
    return success(this.#service.history(root, identity, runtime, beforeId));
  }

  resume(ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    // Opening the project or reauthorizing delegation may happen during an older pending decision.
    return this.read(ports.project.projectRoot, ports, { wake: true });
  }

  async retry(projectRoot: string, jobId: string, ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.current(root);
      if (!value || value.identity !== identity || value.approval?.jobId !== jobId) throw new Error(mainT("main.directDelivery.originalWorkOrderChanged"));
      return this.decide(root, value.id, value.approval.id, 'retry', '', ports);
    } catch (error) { return failure('delivery-retry-rejected', message(error)); }
  }

  async decide(projectRoot: string, deliveryId: string, approvalId: string, option: string, detail: string | undefined,
    ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.latest(root);
      if (!value || value.id !== deliveryId || value.identity !== identity) throw new Error(mainT("main.directDelivery.deliveryRequestMismatch"));
      if (unreadableReview(value)) throw new Error(recoveryText().reviewStop.stale);
      const note = detail?.trim() ?? '';
      if (note.length > 6000) throw new Error(mainT("main.directDelivery.noteLengthLimit"));
      if (option === 'retry-delegation') {
        // Reserve only after replaying the *effective* card. The token is durable,
        // but its authority to start a model call is deliberately process-local.
        const mode = ports.decisionMode?.();
        const modeDigest = receiptDigest(mode ?? null);
        const active = () => !this.#closing && ports.isCurrent?.() !== false && !!mode?.enabled
          && modeDigest === receiptDigest(ports.decisionMode?.() ?? null);
        const stamp = await this.#migrationAvailable(value, ports, active);
        const expected = DirectDeliveryService.delegationBasis(value);
        const retryable = (current: DirectDelivery) => {
          const approval = reviewCard(current, stamp);
          if (note || !approval || approval.id !== approvalId || current.closed || current.identity !== identity || !active()
            || this.#storageFailures.has(current.id)
            || stamp === false || this.#reserved.has(approvalId) || this.#delegating.has(approvalId) || !ports.decide
            || current.decisions.some(row => row.id === approvalId) || delegatedOptions(current, approval).length !== 1
            || approval.recommendedOption === 'approve-change' && !currentRevisionApproval(current)) return false;
          const pending = this.#pendingDecision(approval);
          if (typeof stamp === 'object' && (DirectDeliveryService.delegationState(current) === 'blocked'
            || !frozenMigrationMatches(this.#profile, current) || !this.#recoveryAuthorized(current, ports))) return false;
          return pending?.reason === 'invalid-format' || pending?.reason === 'model-error' || pending?.reason === 'write-failed'
            || pending?.reason === 'manual' && !pending.handoff;
        };
        if (!retryable(value)) return failure('delegation-retry-unavailable', mainT('main.directDelivery.decisionInsufficientRecords'));
        const attempt = randomUUID();
        const cleared = this.#service.modify(value, current => {
          if (expected !== DirectDeliveryService.delegationBasis(current)
            || receiptDigest(current.delegationAudit ?? []) !== receiptDigest(value.delegationAudit ?? [])
            || !retryable(current)) throw new Error(mainT('main.directDelivery.deliveryApprovalChanged'));
          delete (current.approval as DesktopApproval).delegation;
          (current.approval as DesktopApproval).delegationAttempt = attempt;
          (current.delegationAudit ??= []).push({ version: 1, approvalId, attempt, origin: 'explicit',
            state: 'started', basis: DirectDeliveryService.delegationBasis(current) });
        });
        this.#reserved.set(approvalId, { attempt, active });
        this.#unsavedNotices.delete(approvalId);
        this.#unavailable.delete(approvalId);
        this.#kick(root, ports);
        return success(this.#view(cleared));
      }
      const job = value.jobs.find(row => row.id === value.approval?.jobId);
      if (job && value.approval?.id === approvalId && option === 'retry' && job.attempt === 1 && promotionOf(job)
        && !await this.#canRepeatPromotion(value, job, ports)) return failure('delivery-retry-rejected', jointText().stale);
      if (job && value.approval?.id === approvalId && (option === 'retry' || option === 'reply')
        && (savedTimeout(job) || timeoutRecord(value, job) || recoveryBlocked(job))) {
        const manual = (timeoutRecord(value, job)?.count ?? 0) >= 2;
        if (option !== 'retry' || manual && !note || !await this.#eligibleRetry(value, job, ports, true, manual ? 'manual' : 'retry'))
          return failure('delivery-retry-rejected', value.approval.details ?? recoveryText().blocked);
      }
      if (job && value.approval?.id === approvalId && option === 'repair-investigate') {
        if (timeoutRecord(value, job) ? !await this.#eligibleRetry(value, job, ports, true, 'diagnose')
          : !await this.#checkInvestigation(value, job, ports)) throw new Error(recoveryText().blocked);
      }
      if (job && value.approval?.id === approvalId && option === baselineReverificationOption
        && (verifiedDiagnosis(value, job, value.approval) || baselineReverificationScope(value, job)?.correctedOutputBasis)
        && !await this.#canCorrectOutputs(value, job, ports)) throw new Error(mainT("main.directDelivery.verificationBaselineChanged"));
      const stamp = await this.#reviewDecision(value, option, ports);
      const decided = this.#decision(value, approvalId, option, note, 'customer', current =>
        ports.isCurrent?.() !== false && (typeof stamp !== 'object' || frozenMigrationMatches(this.#profile, current)
          && this.#recoveryAuthorized(current, ports)), stamp);
      this.#reserved.delete(approvalId);
      this.#unsavedNotices.delete(approvalId);
      this.#unavailable.delete(approvalId);
      if (!decided.closed) this.#kick(root, ports);
      return success(this.#view(decided));
    } catch (error) { return failure('delivery-decision-rejected', message(error)); }
  }

  async #reviewDecision(value: DirectDelivery, option: string, ports: DirectDeliveryProjectPorts) {
    const job = value.jobs.find(row => row.id === value.approval?.jobId);
    if ((option === 'retry' || option === 'reply') && job && (job.verifierReadRetry || DirectDeliveryService.verifierReadRetry(value, job)))
      throw new Error(recoveryText().blocked);
    if (option === 'retry' && job?.kind === 'verification') {
      const stamp = await this.#migrationAvailable(value, ports, () => true);
      if (stamp === false) throw new Error(exploreText().stale);
      return stamp;
    }
    if (option === 'repair' && (value.verification?.session || value.verification?.execution) && (!job || !await this.#checkInvestigation(value, job, ports)))
      throw new Error(exploreText().stale);
    if (!(option === 'accept-missing' || option === 'approve' && value.approval?.kind === 'delivery'
      || option === 'retry' && job?.kind === 'delivery')) return;
    const audit = value.jobs.findLast(row => row.kind === 'verification' && row.revisionId === value.revisionId);
    const active = () => {
      const now = this.#service.current(value.projectRoot);
      return !!now && now.id === value.id && now.approval?.id === value.approval?.id
        && now.publication?.digest === value.publication?.digest && receiptDigest(now.jobs) === receiptDigest(value.jobs)
        && this.#recoveryAuthorized(now, ports);
    };
    if (!audit || !active()) throw new Error(exploreText().stale);
    const snapshot = await this.#replayReport(value, audit, active);
    assertRequiredArtifacts(value, snapshot.proofs);
    if (!active()) throw new Error(exploreText().stale);
    return value.publication?.digest;
  }

  #decision(value: DirectDelivery, approvalId: string, option: string, detail: string, actor: DirectDelivery['decisions'][number]['actor'],
    authorizeMcp?: (current: DirectDelivery) => boolean, stamp?: RetryStamp) {
    const grant = typeof stamp === 'object' && (stamp.feedback ?? stamp.receipt ?? stamp.ack ?? stamp.binding);
    if (value.decisions.some(row => row.id === approvalId && (row.verifierReceiptRetry || row.verifierBindingRetry
      || row.verifierReviewRetry?.ackDigest || row.verifierReviewRetry?.feedbackDigest))
      || grant && this.#bindingGrant(value) !== grant.authorizationDigest)
      throw new Error(exploreText().stale);
    if (option === 'approve' && value.approval?.kind === 'contract' && value.draft) jointPlan(value, value.draft);
    if (option === 'approve-change' && value.change?.proposal) jointPlan(value, value.change.proposal, value.change.proposal.affectedItemIds);
    const publish = option === 'accept-missing' || option === 'approve' && value.approval?.kind === 'delivery'
      || option === 'retry' && value.jobs.some(job => job.id === value.approval?.jobId && job.kind === 'delivery');
    if (publish && !this.#ready(value)) throw new Error(jointText().blocked);
    return this.#service.decide(value, approvalId, option, detail, actor, (current, approval) => {
      const job = current.jobs.find(row => row.id === approval.jobId);
      if (approval.kind === 'issue' && job && planningFormatExhausted(job) && (option === 'repair-plan' || option === 'reply')) {
        if (job.recoveredPlan) {
          if (option !== 'reply') throw new Error(mainT("main.directDelivery.formatRevisionAlreadyUsed"));
          reviseApprovedContract(current, detail);
          return;
        }
        job.recoveredPlan = true;
        job.status = 'queued';
        if (detail) job.instructions = [job.instructions, detail].filter(Boolean).join('\n');
        delete job.lease;
        delete job.sent;
        delete job.turnId;
        return;
      }
      if (job && option === 'repair-investigate' && timeoutRecord(current, job)?.count === 2) {
        current.approval = adviceCard(approval, detail, true);
        return;
      }
      if (job?.kind === 'delivery') {
        if (option !== 'reply') throw new Error(mainT("main.directDelivery.writebackStarted"));
        job.detail = [job.detail, mainT("main.directDelivery.customerNotePrefix") + detail].filter(Boolean).join('\n');
        (job.failures ??= []).push({ attempt: job.attempt, detail: job.detail, at: new Date().toISOString() });
        current.approval = question(current, job);
        return;
      }
      if (approval.kind === 'issue' && job?.status === 'attention' && option === 'reply') {
        job.detail = detail;
        job.status = 'queued';
        job.corrections = 0;
        delete job.lease;
        delete job.response;
        return;
      }
      if (option === 'revise' || option === 'reply') {
        reviseApprovedContract(current, detail);
        return;
      }
      if (option === baselineReverificationOption && approval.kind === 'issue' && job) {
        const recovery = baselineReverificationScope(current, job);
        if (!recovery || !recovery.correctedOutputBasis && approval.id !== receiptDigest([current.id, job.id, current.verification]))
          throw new Error(mainT("main.directDelivery.verificationBaselineChanged"));
        const audit = enqueue(current, 'verification', '验收', verificationTitle(current), { baseId: recovery.candidate.id });
        audit.verificationRecovery = { sourceJobId: job.id, report: recovery.report,
          ...(recovery.correctedOutputBasis ? { correctedOutputBasis: recovery.correctedOutputBasis } : {}),
          ...(recovery.dependencyEvidence ? { dependencyEvidence: recovery.dependencyEvidence } : {}) };
        delete current.verification;
        delete current.publication;
        return;
      }
      if (option === 'accept-missing' && current.verification && current.publication && job?.kind === 'verification'
        && current.verification.rows.every(row => row.status !== 'defect')) {
        assertRequiredArtifacts(current);
        const ids = current.verification.rows.filter(row => row.status === 'missing').map(row => row.id);
        if (!ids.length) throw new Error(mainT("main.directDelivery.noMissingEvidence"));
        current.acceptedMissing = { candidate: current.verification.candidate, approvalId, ids };
        current.publication.reportDigest = deliveryVerificationDigest(current.verification, current.acceptedMissing, current.publication.artifacts);
        current.publication.digest = directFileDeliveryDigest(current.id, current.contract!.digest, current.publication.reportDigest, current.publication.snapshot);
        publicationCard(current, job.id);
        return;
      }
      if ((option === 'repair' || option === 'repair-investigate') && current.verification && current.contract
        && job?.kind === 'verification' && job.status === 'done' && job.revisionId === current.revisionId
        && job.contractDigest === current.contract.digest && job.baseId === current.integrated?.snapshot.id
        && current.verification.candidate === job.baseId) {
        if (approval.kind === 'delivery') {
          const owner = current.publication?.snapshot.changes.flatMap(change =>
            [...current.contract!.value.workItems].reverse().find(item => coversFile(change.path, item.paths))?.id ?? [])[0];
          if (!owner) throw new Error(mainT("main.directDelivery.noApprovedOwner"));
          assignment(current, [owner], detail);
        } else {
          const options = repairChoices(current);
          const investigation = option === 'repair-investigate';
          const findings = investigation ? options.investigate : options.fresh;
          if ((current.verification.session || current.verification.execution) && actor !== 'customer' && findings.some(finding =>
            finding.targets.some(target => target.mode === 'test-write'))) throw new Error(recoveryText().blocked);
          const previousDecision = current.decisions.slice(0, -1).findLast(decision => decision.option === 'repair' || decision.option === 'repair-investigate');
          if (!findings.length || investigation && (!detail.trim() || detail.trim() === previousDecision?.detail?.trim()))
            throw new Error(mainT("main.directDelivery.verificationInvestigationUnavailable"));
          recordRepairAttempts(current, findings, investigation ? 'investigate' : 'repair');
          const waves = repairWaves(current, findings);
          if (investigation) {
            // Only a read-only self-test has an automatic alternative: correct its approved test entry.
            if (!waves.length || findings.some(row => !row.targets.length || row.previous.includes('test-write'))
              || waves.some(wave => wave.some(target => target.mode !== 'self-test'))) {
              current.approval = adviceCard(approval, detail, false);
              return;
            }
            for (const wave of waves) for (const target of wave) target.mode = 'test-write';
          }
          current.repairPlan = { contractDigest: current.contract.digest, revisionId: current.revisionId, decisionId: approvalId,
            waves, waveIndex: 0, detail };
          enqueueRepairWave(current);
        }
        delete current.verification;
        delete current.publication;
        delete current.acceptedMissing;
        return;
      }
      throw new Error(mainT("main.directDelivery.decisionInsufficientRecords"));
    }, authorizeMcp, typeof stamp === 'object' ? (stamp.feedback ?? stamp.receipt ?? stamp.ack ?? stamp.binding ?? stamp.recount).seal
      : stamp ?? (publish && actor === 'mcp' ? value.publication?.digest : undefined),
    option === 'retry' && typeof stamp === 'object' ? stamp : undefined);
  }

  async #mcpEligible(value: DirectDelivery, option: string, ports: DirectDeliveryProjectPorts, active: () => boolean) {
    const card = value.approval!;
    if (card.kind === 'contract') return !!value.draft && deriveExecutionContract(value.draft.contract).contractSha256 === value.draft.digest;
    const job = value.jobs.find(row => row.id === card.jobId);
    if (!job || job.revisionId !== value.revisionId) return false;
    const grant = value.contract;
    if (grant && deriveExecutionContract(grant.value).contractSha256 !== grant.digest) return false;
    if (card.kind === 'change') {
      const change = value.change;
      return !!grant && !!change && change.parentDigest === grant.digest && job.changeId === change.id
        && (option !== 'approve-change' || !!change.proposal
          && deriveExecutionContract(change.proposal.contract).contractSha256 === change.proposal.digest);
    }
    if (option === 'revise') return true;
    if (option === 'repair-plan') return planningFormatExhausted(job) && !job.recoveredPlan;
    if (option === 'retry' && job.kind === 'planning') return !grant && !planningFormatExhausted(job)
      && question(value, job).recommendedOption === 'retry' && card.id === workOrderIssueId(value, job);
    if (!grant || job.contractDigest !== grant.digest || !this.#recoveryAuthorized(value, ports)) return false;
    if (card.kind === 'delivery' && option === 'approve' || option === 'retry' && job.kind === 'delivery')
      return this.#mcpWriteback(value, job, active);
    if (option === baselineReverificationOption) {
      if (verifiedDiagnosis(value, job, card) || baselineReverificationScope(value, job)?.correctedOutputBasis)
        return !!await this.#canCorrectOutputs(value, job, ports);
      return this.#checkBaselineReverification(value, job);
    }
    if (option === 'repair-investigate') return timeoutRecord(value, job)
      ? this.#eligibleRetry(value, job, ports, true, 'diagnose') : this.#checkInvestigation(value, job, ports);
    if (option === 'repair') return this.#checkInvestigation(value, job, ports);
    if (option !== 'retry' || card.id !== workOrderIssueId(value, job) || recoveryBlocked(job)) return false;
    if (timeoutRecord(value, job) || savedTimeout(job)) return this.#eligibleRetry(value, job, ports, true, 'retry');
    if (job.baseId && job.baseId !== value.integrated?.snapshot.id) return false;
    if (job.kind === 'worker') {
      const facts = value.runtime === 'claude' && !workerDeadlineMinutes(job.failures?.at(-1)?.detail)
        ? await readClaudeWorkerFailure(job) : undefined;
      if (ordinaryWorkerRetry(value, job)) {
        // An old worker has no independently pinned external source manifest.
        // Never infer its original inputs from today's candidate.
        if (!verifiedRequestFailure(job, facts) || value.receipt || repairWorkerTarget(value, job)
          || approvedJoint(value).some(rule => rule.workItemId === job.itemId && rule.modules.some(mod => mod.projectId))) return false;
        return verifyRetryFiles(this.#profile, this.#files, value, job, active);
      }
      if (job.binding || job.sent || job.writes?.length) {
        if (!workerRecoveryAvailable(value, job, facts)) return false;
        const expected = new Map(successfulWorkerWrites(job).map(write => [write.path, write.digest]));
        for (const [file, digest] of expected) {
          const target = await checkedFile(job.binding!.workspaceRoot, file);
          if (!target || (await readRegular(target))?.hash !== digest) return false;
        }
      }
      return question(value, job, facts).recommendedOption === 'retry';
    }
    return question(value, job).recommendedOption === 'retry';
  }

  // Re-read the frozen inputs and match every accepted proof. No model turn or command is run here.
  async #mcpWriteback(value: DirectDelivery, job: DirectJob, active: () => boolean) {
    const { publication, verification, contract } = value;
    if (!publication || !verification || !contract || value.acceptedMissing || value.receipt) return false;
    const retry = job.kind === 'delivery';
    const audit = retry ? value.jobs.find(row => row.kind === 'verification'
      && receiptDigest([value.id, row.id, publication.digest]) === publication.decisionId) : job;
    if (!audit || audit.kind !== 'verification' || audit.status !== 'done' || audit.revisionId !== value.revisionId
      || publication.snapshot.baselineId !== value.base?.id || publication.snapshot.candidateId !== verification.candidate
      || (retry ? !value.decisions.some(row => row.id === publication.decisionId && row.option === 'approve')
        : publication.decisionId || value.approval?.id !== receiptDigest([value.id, job.id, publication.digest]))) return false;
    const snapshot = await this.#replayReport(value, audit, active);
    assertRequiredArtifacts(value, snapshot.proofs);
    const { preview, proofs, artifactEvidence } = snapshot;
    const rows = ['v2', 'v3'].includes(verificationFormat(value)) ? verification.rows : reusableVerificationRows(value, proofs);
    if (!active() || rows.length !== contract.value.acceptance.length || rows.length !== verification.rows.length
      || receiptDigest(artifactEvidence.artifacts) !== receiptDigest(publication.artifacts ?? [])
      || receiptDigest(preview) !== receiptDigest(publication.snapshot)
      || publication.digest !== directFileDeliveryDigest(value.id, contract.digest, publication.reportDigest, preview)) return false;
    return rows.every(row => {
      const saved = verification.rows.find(entry => entry.id === row.id);
      return saved?.status === 'pass' && !!saved.evidence?.length
        && receiptDigest([...saved.evidence].sort()) === receiptDigest([...(row.evidence ?? [])].sort());
    });
  }

  #bindingGrant(value: DirectDelivery) {
    const scope = this.#contractScope?.(value.identity);
    const owner = this.#contracts.snapshot(value)?.row.owner;
    if (scope || owner || 'externalRequests' in value || approvedJoint(value).some(rule => rule.modules.some(module => module.projectId)))
      return decisionParticipants(value, owner)(scope);
    return receiptDigest(['local', value.identity, value.projectRoot]);
  }

  #recoveryAuthorized(value: DirectDelivery, ports: DirectDeliveryProjectPorts) {
    try {
      if (this.#closing || ports.isCurrent?.() === false || value.closed || directChangeFenced(value)
        || identityFor(value.projectRoot, ports).identity !== value.identity || !value.contract
        || deriveExecutionContract(value.contract.value).contractSha256 !== value.contract.digest) return false;
      const roster = approvedRosterFrom(value);
      if (!roster || value.contract.roleReuse && value.contract.roleReuse.rosterDigest !== roleRosterDigest(roster)) return false;
      const scope = this.#contractScope?.(value.identity);
      if ('externalRequests' in value && (scope?.target !== value.identity || !scope.projects.has(value.identity))) return false;
      this.#contracts.feedback(value, scope);
      const migrated = value.decisions.find(row => row.verifierBindingRetry)?.verifierBindingRetry;
      if (migrated && (!migrated.authorizationDigest || migrated.authorizationDigest !== this.#bindingGrant(value))) return false;
      if (value.decisions.some(row => row.verifierReceiptRetry
        && row.verifierReceiptRetry.authorizationDigest !== this.#bindingGrant(value))) return false;
      if (value.jobs.some(row => row.verifierReviewRetry?.feedback
        && row.verifierReviewRetry.feedback.authorizationDigest !== this.#bindingGrant(value))) return false;
      return true;
    } catch { return false; }
  }

  #promotionCurrent(value: DirectDelivery, job: DirectJob, ports: DirectDeliveryProjectPorts) {
    const proof = promotionOf(job);
    if (!proof || !untouchedWorker(job) || !job.binding || !proof.turnId || job.failures?.length !== 1
      || job.failures[0]?.attempt !== 1 || job.revisionId !== value.revisionId || job.contractDigest !== value.contract?.digest
      || job.baseId !== value.integrated?.snapshot.id || proof.bindingDigest !== receiptDigest(job.binding)
      || !this.#recoveryAuthorized(value, ports)) return false;
    if (job.status === 'attention') {
      if (!job.sent || job.turnId !== proof.turnId || job.attempt !== 1 || job.lease) return false;
    } else if (job.status !== 'active' || job.attempt !== 2 || job.sent || !job.lease) return false;
    const rules = approvedJoint(value).filter(rule => rule.workItemId === job.itemId);
    return this.#joint.promoted(value, rules, proof.before, proof.after);
  }

  async #canRepeatPromotion(value: DirectDelivery, job: DirectJob, ports: DirectDeliveryProjectPorts) {
    try {
      if (!this.#promotionCurrent(value, job, ports)) return false;
      const rules = approvedJoint(value).filter(rule => rule.workItemId === job.itemId);
      const bundle = await this.#joint.read(value, rules, () => this.#promotionCurrent(value, job, ports));
      const files = await scanFiles(job.binding!.workspaceRoot, async () => {});
      return stable(files) === stable(value.integrated!.snapshot.files) && bundle.current();
    } catch { return false; }
  }

  async #canCorrectOutputs(value: DirectDelivery, job: DirectJob, ports: DirectDeliveryProjectPorts) {
    const card = value.approval;
    const scope = baselineReverificationScope(value, job);
    if (!scope?.correctedOutputBasis || !card || card.jobId !== job.id || card.kind !== 'issue' || !value.publication || !value.contract
      || card.id !== receiptDigest([value.id, job.id, value.verification]) && !verifiedDiagnosis(value, job, card)
      || value.decisions.some(row => row.id === card.id) || value.jobs.some(row => row.status !== 'done')
      || value.publication.digest !== directFileDeliveryDigest(value.id, value.contract.digest, value.publication.reportDigest, scope.preview))
      return false;
    const current = () => {
      const now = this.#service.current(value.projectRoot);
      return !!now && now.id === value.id && now.approval?.id === card.id && now.identity === value.identity
        && now.publication?.digest === value.publication?.digest && receiptDigest(now.jobs) === receiptDigest(value.jobs)
        && now.jobs.every(row => row.status === 'done') && this.#recoveryAuthorized(now, ports)
        && baselineReverificationScope(now, job)?.correctedOutputBasis === scope.correctedOutputBasis;
    };
    try {
      if (!current() || !await this.#checkBaselineReverification(value, job)) return false;
      assertRequiredArtifacts(value);
      const { proofs, artifactEvidence } = await this.#verificationInputs(value, job, current);
      const passed = scope.report.rows.filter(row => row.status === 'pass');
      if (!proofs.every(check => !check.missing.length && check.proofs.length)
        || receiptDigest(artifactEvidence.artifacts) !== receiptDigest(value.publication?.artifacts ?? [])
        || reusableVerificationRows(value, proofs).length !== passed.length || !current()) return false;
      return correctedScopeDetails(value, proofs);
    } catch { return false; }
  }

  async #checkInvestigation(value: DirectDelivery, job: DirectJob, ports: DirectDeliveryProjectPorts) {
    const current = () => {
      const now = this.#service.current(value.projectRoot);
      return !!now && now.id === value.id && now.approval?.id === value.approval?.id
        && now.publication?.digest === value.publication?.digest && contentKey(now) === contentKey(value)
        && this.#recoveryAuthorized(now, ports);
    };
    try {
      if (!current() || job.status !== 'done' || job.revisionId !== value.revisionId) return false;
      const { preview } = (value.verification?.session || value.verification?.execution) ? await this.#replayReport(value, job, current, true)
        : await this.#verificationInputs(value, job, current);
      return preview.digest === value.publication?.snapshot.digest && current();
    } catch { return false; }
  }

  async #eligibleRetry(value: DirectDelivery, job: DirectJob, ports: DirectDeliveryProjectPorts, due: boolean, action: 'retry' | 'diagnose' | 'manual') {
    const record = timeoutRecord(value, job);
    const saved = savedTimeout(job);
    const original = workOrderIssueId(value, job);
    const diagnosed = action === 'manual' && value.decisions.some(row => row.id === original && row.option === 'repair-investigate');
    const expected = diagnosed ? receiptDigest([original, 'diagnosis']) : original;
    if (!record || (action === 'manual' ? record.count < 2 : record.count !== (action === 'diagnose' ? 2 : 1))
      || saved && receiptDigest(record) !== receiptDigest(saved)
      || due && Date.parse(record.retryAt) > Date.now() || job.revisionId !== value.revisionId
      || value.verification || value.publication || value.jobs.some(other => other.id !== job.id && other.status !== 'done')
      || value.approval && (value.approval.id !== expected || value.approval.jobId !== job.id)
      || value.decisions.some(row => row.id === expected)) return false;
    const current = () => {
      const now = this.#service.current(value.projectRoot);
      return !!now && now.id === value.id && now.runtime === value.runtime && now.approval?.id === value.approval?.id
        && now.identity === value.identity && now.revisionId === value.revisionId && now.contract?.digest === value.contract?.digest
        && receiptDigest(now.jobs) === receiptDigest(value.jobs) && contentKey(now) === record.key && this.#recoveryAuthorized(now, ports);
    };
    try {
      if (!current()) return false;
      if (job.verificationVersion === 2) {
        const snapshot = await this.#sessionSnapshot(value, job, current);
        verifyProgress(value, job, snapshot.evidence, snapshot.fingerprint);
        return snapshot.current();
      }
      const { basis } = await this.#verificationInputs(value, job, current);
      if (job.verificationDraft?.basis !== basis
        && job.verificationDraft?.basis !== (await this.#verificationInputs(value, job, current, true)).basis) return false;
      return current();
    } catch { return false; }
  }

  #deferRetry(root: string, ports: DirectDeliveryProjectPorts, delay: number, waiting = false) {
    clearTimeout(this.#retryTimers.get(root));
    const revision = ports.decisionMode?.()?.revision;
    const timer = setTimeout(() => {
      this.#retryTimers.delete(root);
      const mode = ports.decisionMode?.();
      if ((waiting || mode?.enabled && mode.revision === revision) && ports.isCurrent?.() !== false) this.#kick(root, ports);
    }, Math.min(delay, 60000));
    timer.unref();
    this.#retryTimers.set(root, timer);
  }

  #kick(root: string, ports: DirectDeliveryProjectPorts): void {
    if (this.#closing) return;
    const current = this.#service.current(root);
    const suspendedApproval = current?.change?.suspendedApproval;
    if (suspendedApproval) {
      this.#unavailable.delete(suspendedApproval.id);
      this.#delegating.delete(suspendedApproval.id);
    }
    this.#schedule(root, ports, false);
    if (hasChangeReviewWork(current) || this.#canReviewRevision(current, ports)) this.#schedule(root, ports, true);
  }

  #canReviewRevision(value: DirectDelivery | undefined, ports: DirectDeliveryProjectPorts): boolean {
    const approval = currentRevisionApproval(value);
    if (!approval || !ports.decide) return false;
    const mode = ports.decisionMode?.();
    return mode?.enabled === true && !this.#pendingDecision(approval)
      && !this.#delegating.has(approval.id) && this.#unavailable.get(approval.id) !== (mode.revision ?? -1);
  }

  #pendingDecision(approval: DesktopApproval): DelegationNotice | undefined {
    const reservation = this.#reserved.get(approval.id);
    const interrupted = Object.hasOwn(approval, 'delegationAttempt')
      && (!approval.delegationAttempt || approval.delegationAttempt !== this.#delegating.get(approval.id)
        && !(reservation?.attempt === approval.delegationAttempt && reservation.active()));
    return this.#unsavedNotices.get(approval.id) ?? delegationNotice(approval) ?? (interrupted ? { reason: 'write-failed' } : undefined);
  }

  #withdrawAttempt(value: DirectDelivery, attempt: string) {
    const find = (row: DirectDelivery) => [row.approval, row.change?.suspendedApproval]
      .find((card: DesktopApproval | undefined) => card?.delegationAttempt === attempt) as DesktopApproval | undefined;
    const current = this.#service.current(value.projectRoot);
    if (!current || current.id !== value.id || !find(current)) return;
    this.#service.modify(current, row => {
      const card = find(row);
      if (!card) return;
      const audit = row.delegationAudit?.findLast(entry => entry.attempt === attempt);
      const stopped = row.modelFailures?.find(entry => entry.target === card.id)?.fact;
      if (audit && stopped?.stage === 'delegation' && (stopped.stopReason === 'cancelled' || stopped.stopReason === 'deadline')) {
        audit.state = 'blocked';
        card.delegation = { reason: 'model-error' };
        stopped.next = 'manual';
      } else if (audit && audit.origin !== 'automatic') {
        audit.state = 'blocked';
        card.delegation = { reason: 'write-failed' };
      } else if (audit) {
        row.delegationAudit = row.delegationAudit!.filter(entry => entry !== audit);
        if (!row.delegationAudit.length) delete row.delegationAudit;
      }
      delete card.delegationAttempt;
    });
  }

  #holdDecision(value: DirectDelivery, approval: DirectApproval, notice: DelegationNotice, unsafe = false, stopped?: RuntimeModelFailure) {
    const log = createDiagnosticLogger({ component: 'desktop.direct-delivery', projectRoot: value.projectRoot });
    try {
      const held = this.#service.modify(value, current => {
        if (current.approval?.id !== approval.id || current.decisions.some(row => row.id === approval.id)) return;
        const token = (current.approval as DesktopApproval).delegationAttempt;
        if (token && token !== this.#delegating.get(approval.id)) return;
        const audit = current.delegationAudit?.findLast(row => row.attempt === token);
        (current.approval as DesktopApproval).delegation = notice;
        delete (current.approval as DesktopApproval).delegationAttempt;
        if (!audit) return;
        audit.state = 'blocked';
        if (!unsafe && (notice.reason === 'model-error' || notice.reason === 'invalid-format')) audit.state = 'ended';
        audit.basis = DirectDeliveryService.delegationBasis(current);
        const saved = current.modelFailures?.find(row => row.target === approval.id);
        if (saved && checkedFailure(saved.fact)) {
          if (['storage', 'cancelled', 'authorization', 'retrying'].includes(saved.fact.stopReason)) audit.state = 'blocked';
          if (saved.fact.stopReason === 'unsafe') {
            const { callId, stage, runtime, role, next, ...transport } = saved.fact;
            if (audit.state === 'ended' && notice.reason === 'model-error' && stage === 'delegation'
              && stopped && !transport.replaySafe && receiptDigest(stopped) === receiptDigest(transport)) audit.stoppedCallId = callId;
            else audit.state = 'blocked';
          }
          saved.fact.next = 'manual';
          if (audit.state === 'ended') saved.fact.next = 'decision';
        }
      });
      const fact = checkedFailure(held.modelFailures?.find(row => row.target === approval.id)?.fact);
      if (fact) auditFailure(held, fact);
      log.record('delivery.delegation.held', { requestId: approval.id, reasonCode: notice.reason,
        errorCode: notice.reason === 'invalid-format' ? notice.field : undefined });
    } catch {
      // Keep a blocked card visible without polling the model if the store is unavailable.
      this.#unsavedNotices.set(approval.id, notice.reason === 'manual' || notice.reason === 'not-allowed'
        ? notice : { reason: 'write-failed' });
      log.record('delivery.delegation.hold.failed', { requestId: approval.id, reasonCode: 'write-failed' });
    }
  }

  #schedule(root: string, ports: DirectDeliveryProjectPorts, review: boolean): void {
    if (this.#closing) return;
    const pumps = review ? this.#reviewPumps : this.#pumps;
    const existing = pumps.get(root);
    if (existing) {
      existing.pending = ports;
      if (existing.ports.isCurrent?.() === false) existing.abort.abort();
      return;
    }
    const abort = new AbortController();
    const promise = Promise.resolve().then(() => this.#drive(root, ports, abort.signal, review)).catch(() => {
      // Per-job errors are recorded before leaving the pump. Reload triggers recovery for interrupted host work.
    }).finally(() => {
      pumps.delete(root);
      if (pump.pending) this.#schedule(root, pump.pending, review);
      if (!this.#closing && !abort.signal.aborted && ports.isCurrent?.() !== false) {
        if (review) this.#schedule(root, ports, false);
        else if (hasChangeReviewWork(this.#service.current(root)) && !this.#reviewPumps.has(root))
          this.#schedule(root, ports, true);
      }
    });
    const pump: Pump = { abort, ports, promise };
    pumps.set(root, pump);
  }

  async #drive(root: string, ports: DirectDeliveryProjectPorts, signal: AbortSignal, review: boolean): Promise<void> {
    const selected = identityFor(root, ports);
    const loaded = this.#service.current(root);
    if (!loaded || loaded.identity !== selected.identity || unreadableReview(loaded)) return;
    const inLane = (job: DirectJob) => isChangeReview(job) === review;
    const isInterrupted = (job: DirectJob) => job.status === 'active' && inLane(job);
    if (!review && hasJoint(loaded)) {
      for (const job of loaded.jobs.filter(isInterrupted)) {
        if (job.binding && job.kind === 'worker') unwrap(await this.#files.recoverJoint(job.binding));
      }
    }
    if (loaded.jobs.some(isInterrupted)) this.#service.modify(loaded, current => {
      for (const job of current.jobs.filter(isInterrupted)) {
        delete job.lease;
        if (review) {
          job.status = 'queued';
          delete job.sent;
          delete job.turnId;
          continue;
        }
        if (job.kind === 'verification' && job.verificationVersion === 3) {
          // Reclaim the same attempt and replay its journal before opening any session.
          job.status = 'queued';
          continue;
        }
        if (job.kind === 'worker' && (promotionOf(job) || job.sent && hasJoint(current)
          && approvedJoint(current).some(rule => rule.workItemId === job.itemId && rule.modules.some(mod => mod.projectId)))) {
          // The in-flight source and effect checks did not finish. Do not replay
          // a saved response or automatically launch a third attempt on restart.
          delete job.response;
          this.#attention(job, mainT("main.directDelivery.handbackInterrupted"));
          Object.assign(job.failures!.at(-1)!, { jointInterrupted: true });
        } else if (job.sent && !job.response) this.#attention(job, mainT("main.directDelivery.handbackInterrupted"));
        else job.status = 'queued';
      }
    });
    while (!signal.aborted && ports.isCurrent?.() !== false) {
      let value = this.#service.current(root);
      if (!value || value.identity !== selected.identity) return;
      const attention = !review && !directChangeFenced(value) && value.jobs.find(job => job.status === 'attention');
      let workerFailure: ClaudeWorkerFailure | undefined;
      if (attention && attention.kind === 'worker' && workerDeadlineMinutes(attention.failures?.at(-1)?.detail) === undefined && value.runtime === 'claude'
        && (!value.approval || value.approval.kind === 'issue' && value.approval.jobId === attention.id)) {
        workerFailure = await readClaudeWorkerFailure(attention);
        if (signal.aborted || ports.isCurrent?.() === false) return;
        const refreshed = this.#service.current(root);
        if (!refreshed || refreshed.closed || refreshed.identity !== selected.identity) return;
        if (refreshed.id !== value.id || refreshed.revisionId !== value.revisionId || refreshed.approval?.id !== value.approval?.id
          || directChangeFenced(refreshed) || !refreshed.jobs.some(job => job.id === attention.id && job.status === 'attention'
            && job.turnId === attention.turnId && job.attempt === attention.attempt)) continue;
        value = refreshed;
        if (workerFailure) {
          const verified = workerFailureDetails(attention, workerFailure, false);
          if (!attention.failures?.at(-1)?.detail.endsWith(verified)) value = this.#service.modify(value, current => {
            const previous = current.jobs.find(job => job.id === attention.id)?.failures?.at(-1);
            if (previous?.attempt === attention.attempt) previous.detail += '\n' + verified;
          });
        }
      }
      const timeout = attention ? timeoutRecord(value, attention) : undefined;
      const diagnose = timeout?.count === 2;
      if (attention && (timeout || savedTimeout(attention)) && (!value.approval
        || value.approval.kind === 'issue' && value.approval.jobId === attention.id && value.approval.id === workOrderIssueId(value, attention))) {
        const manual = !!timeout && timeout.count > 2;
        const eligible = await this.#eligibleRetry(value, attention, ports, false, manual ? 'manual' : diagnose ? 'diagnose' : 'retry');
        if (signal.aborted || ports.isCurrent?.() === false) return;
        const latest = this.#service.current(root);
        if (!latest || latest.id !== value.id || receiptDigest(latest) !== receiptDigest(value)) continue;
        const card = question(value, attention);
        const text = recoveryText();
        card.recommendedOption = eligible && !manual ? diagnose ? 'repair-investigate' : 'retry' : undefined;
        if (!eligible || diagnose || manual) card.options = card.options.filter(row => row.id !== 'retry');
        if (eligible && (diagnose || manual)) card.options.unshift(manualRetry());
        if (eligible && diagnose) card.options.unshift({ id: 'repair-investigate', label: text.diagnose, requiresDetail: true });
        card.details += '\n' + (!eligible ? text.blocked : manual || diagnose ? text.stopped : text.retry + ' ' + timeout!.retryAt);
        const refreshed = value.approval ? refreshedApproval(value.approval, card) : card;
        if (!value.approval || receiptDigest(value.approval) !== receiptDigest(refreshed) || timeout && !savedTimeout(attention))
          value = this.#service.modify(value, current => {
            if (timeout && !savedTimeout(attention)) storeTimeout(current.jobs.find(row => row.id === attention.id)!, timeout);
            current.approval = refreshed;
          });
        if (!eligible || manual || !ports.decisionMode?.().enabled) return;
        const delay = Date.parse(timeout!.retryAt) - Date.now();
        if (delay > 0) {
          if (ports.decide && !this.#pendingDecision(refreshed)) this.#deferRetry(root, ports, delay);
          return;
        }
      }
      if (!value.approval && attention) value = this.#service.modify(value, current => { current.approval = question(current, attention, workerFailure); });
      const openIssue = value.approval;
      if (attention && openIssue?.kind === 'issue' && openIssue.jobId === attention.id
        && openIssue.options.some(option => option.id === 'retry')) {
        const refreshRecovery = openIssue.recommendedOption !== 'retry' && (assignmentRecoveryAvailable(value, attention)
          || openIssue.id === workOrderIssueId(value, attention) && verificationReportRecoveryAvailable(value, attention));
        if (planningFormatExhausted(attention) || refreshRecovery) {
          value = this.#service.modify(value, current => { current.approval = refreshedApproval(openIssue, question(current, attention)); });
        }
        if (attention.kind === 'worker') {
          const candidate = question(value, attention, workerFailure);
          if (promotionOf(attention)) {
            const eligible = openIssue.id === workOrderIssueId(value, attention) && await this.#canRepeatPromotion(value, attention, ports);
            const latest = this.#service.current(root);
            if (signal.aborted || ports.isCurrent?.() === false) return;
            if (!latest || receiptDigest(latest) !== receiptDigest(value)) continue;
            candidate.recommendedOption = eligible ? 'retry' : undefined;
          }
          const details = workerFailure || openIssue.details === attention.detail ? candidate.details : openIssue.details;
          if (openIssue.details !== details || openIssue.recommendedOption !== candidate.recommendedOption) {
            value = this.#service.modify(value, current => {
              current.approval = { ...openIssue, details, recommendedOption: candidate.recommendedOption };
            });
          }
        }
      }
      let outputAudit: DirectJob | undefined;
      if (!review && !directChangeFenced(value) && openIssue?.kind === 'issue' && value.contract && value.verification
        && value.verification.candidate === value.integrated?.snapshot.id) {
        const { revisionId, contract, verification } = value;
        const audit = value.jobs.find(job => job.id === openIssue.jobId && job.kind === 'verification' && job.status === 'done'
          && job.baseId === verification.candidate && job.revisionId === revisionId && job.contractDigest === contract.digest);
        if (audit) {
          const scope = baselineReverificationScope(value, audit);
          const correction = scope?.correctedOutputBasis;
          const diagnosed = verifiedDiagnosis(value, audit, openIssue);
          let facts: string | false = false;
          const offered = openIssue.options.some(option => option.id === baselineReverificationOption);
          let baselineVerified = offered;
          if (correction || diagnosed || !baselineVerified && scope) {
            if (correction) facts = await this.#canCorrectOutputs(value, audit, ports);
            baselineVerified = correction ? !!facts
              : !diagnosed && await this.#checkBaselineReverification(value, audit);
            if (signal.aborted || ports.isCurrent?.() === false) return;
            const current = this.#service.current(root);
            if (!current || current.id !== value.id || current.revisionId !== revisionId || current.approval?.id !== openIssue.id
              || current.publication?.digest !== value.publication?.digest || directChangeFenced(current)) continue;
            value = current;
          }
          let next = verificationQuestion(value, audit, baselineVerified);
          if (correction || diagnosed && offered) {
            const options = openIssue.options.filter(row => row.id !== baselineReverificationOption);
            if (baselineVerified) {
              outputAudit = audit;
              options.unshift({ id: baselineReverificationOption, label: mainT("main.directDelivery.verificationWithBaseline") });
            }
            next = { ...openIssue, options, recommendedOption: baselineVerified ? baselineReverificationOption : undefined,
              summary: facts ? recoveryText().correctedTitle : mainT("main.directDelivery.workOrderAttention"),
              details: facts || recoveryText().blocked };
          }
          const refreshed = refreshedApproval(openIssue, next);
          if (refreshed.id === openIssue.id && receiptDigest(refreshed) !== receiptDigest(openIssue)) {
            value = this.#service.modify(value, current => {
              const row: CorrectedAudit = current.jobs.find(item => item.id === audit.id)!;
              if (correction || diagnosed) row.originalScopeCard ??= {
                id: openIssue.id, summary: openIssue.summary, details: openIssue.details,
              };
              current.approval = refreshed;
            });
          }
        }
      }
      const snapshot = value;
      const queued = snapshot.jobs.filter(job => job.status === 'queued' && inLane(job) && directChangeAllowsJob(snapshot, job));
      // A legacy card has no stored retry. Project a recommendation only after
      // the same frozen replay used by manual and MCP decisions.
      const beforeMode = ports.decisionMode?.();
      const offer = !review && attention && originalReviewCandidate(value, attention)
        && ports.decide && ports.decisionMode?.().enabled
        ? await this.#migrationAvailable(value, ports, () => !signal.aborted) : undefined;
      const grant = typeof offer === 'object' && (offer.feedback ?? offer.receipt ?? offer.ack ?? offer.binding);
      const approval = reviewCard(value, offer);
      const revisionApproval = approval?.kind === 'change' && approval.recommendedOption === 'approve-change';
      const mode = approval && ports.decisionMode?.();
      // Only an explicit desktop decision switch moves revision approval off the execution pump.
      const approvalInLane = revisionApproval ? currentRevisionApproval(value) === approval
        && (review ? mode?.enabled === true : mode === undefined && !queued.length)
        : !review && (approval?.kind !== 'change' || !queued.length);
      if (approval && approvalInLane) {
        const recommendedOption = approval.recommendedOption;
        const promotion = attention && recommendedOption === 'retry' && promotionOf(attention);
        if ((promotion || value.verificationVersion === 3) && !mode?.enabled) return;
        if (attention && !attention.executionRule && attention.kind === 'verification' && attention.verificationVersion === 3
          && recommendedOption === 'retry' && !offer && !await this.#migrationAvailable(value, ports, () => !signal.aborted)) return;
        if (approval.kind === 'issue' && recommendedOption === 'repair' && hasJoint(value)
          && value.verification?.rows.some(row => row.detail.startsWith(jointText().preview))) {
          const prior = jointProofSources(value);
          if (this.#joint.current(value, approvedJoint(value), prior)) {
            this.#deferRetry(root, ports, 5000, true);
            return;
          }
        }
        if (approval.kind === 'delivery' && !this.#ready(value)) return;
        const allowedOptions = delegatedOptions(value, approval);
        const delegationRevision = mode?.revision ?? -1;
        const reservation = this.#reserved.get(approval.id);
        const pendingReason = this.#pendingDecision(approval);
        const state = DirectDeliveryService.delegationState(value);
        const legacy = state === 'legacy' && pendingReason?.reason === 'model-error' && mode?.enabled
          && !this.#unsavedNotices.has(approval.id);
        if (!ports.decide || !recommendedOption || allowedOptions.length !== 1 || mode?.enabled === false
          || beforeMode?.revision !== mode?.revision || pendingReason && !legacy || this.#storageFailures.has(value.id)
          || !reservation && !legacy && state !== 'fresh' || reservation && !reservation.active()
          || this.#delegating.has(approval.id) || this.#unavailable.get(approval.id) === delegationRevision) return;
        if (legacy && !offer) {
          const eligible = await this.#mcpEligible(value, recommendedOption, ports, () => !signal.aborted && ports.isCurrent?.() !== false);
          if (!eligible || typeof eligible === 'function' && !eligible()) return;
        }
        const investigation = !timeout && recommendedOption === 'repair-investigate' ? value.jobs.find(job => job.id === approval.jobId) : undefined;
        if (outputAudit && !mode?.enabled || investigation && (!mode?.enabled || !await this.#checkInvestigation(value, investigation, ports))) return;
        const attempt = reservation?.attempt ?? randomUUID();
        let writing = false;
        let started = false;
        const participants = decisionParticipants(value, this.#contracts.snapshot(value)?.row.owner);
        const authority = participants(this.#contractScope?.(value.identity));
        this.#delegating.set(approval.id, attempt);
        const isApprovalCurrent = (current = this.#service.current(root), interrupting = false) => {
          const currentMode = ports.decisionMode?.();
          if (!interrupting && (this.#closing || signal.aborted) || ports.isCurrent?.() === false || this.#delegating.get(approval.id) !== attempt
            || currentMode?.enabled === false || (currentMode?.revision ?? -1) !== delegationRevision
            || participants(this.#contractScope?.(value.identity)) !== authority) return false;
          const audit = current?.delegationAudit?.findLast(row => row.approvalId === approval.id);
          return current?.id === snapshot.id && current.identity === selected.identity && current.runtime === snapshot.runtime
            && audit?.attempt === attempt && audit.state === 'started'
            && (current.approval as DesktopApproval | undefined)?.delegationAttempt === attempt
            && (!offer || DirectDeliveryService.delegationBasis(current) === audit.basis)
            && current.revisionId === snapshot.revisionId && current.approval?.id === approval.id
            && current.contract?.digest === snapshot.contract?.digest && current.publication?.digest === snapshot.publication?.digest
            && (!grant || this.#bindingGrant(current) === grant.authorizationDigest)
            && (approval.kind !== 'delivery' || this.#ready(current))
            && (!promotion || current.jobs.some(row => row.id === attention?.id && this.#promotionCurrent(current, row, ports)))
            && !this.#pendingDecision(current.approval) && !current.decisions.some(row => row.id === approval.id)
            && receiptDigest(delegatedOptions(current, reviewCard(current, offer)!)) === receiptDigest(allowedOptions)
            && (!revisionApproval || currentRevisionApproval(current)?.id === approval.id
              && current.change?.id === snapshot.change?.id && current.change?.proposal?.digest === snapshot.change?.proposal?.digest);
        };
        try {
          const pin = this.#contracts.snapshot(value);
          const contractText = pin?.data.body;
          let contract = '';
          if (pin && outputAudit) {
            const { contractId, version, digest } = pin.row;
            const { body, ...data } = pin.data;
            contract = [recoveryText().correctedContract, JSON.stringify({ contractId, version, digest }), body,
              JSON.stringify(data)].join('\n');
          } else if (pin) contract = this.#contracts.prompt(value);
          // Reserve before calling the provider. An interrupted save must not silently repeat on restart.
          writing = true;
          const claimed = this.#service.modify(value, current => {
            const card: DesktopApproval | undefined = current.approval;
            if (card?.id !== approval.id || DirectDeliveryService.delegationBasis(current) !== DirectDeliveryService.delegationBasis(value)
              || receiptDigest(current.delegationAudit ?? []) !== receiptDigest(value.delegationAudit ?? [])
              || DirectDeliveryService.delegationState(current) !== state
              || offer && (!this.#recoveryAuthorized(current, ports) || !frozenMigrationMatches(this.#profile, current)))
              throw new Error(mainT('main.directDelivery.deliveryApprovalChanged'));
            if (reservation) {
              if (card.delegationAttempt !== attempt || !reservation.active()) throw new Error(recoveryText().blocked);
              return;
            }
            delete card.delegation;
            card.delegationAttempt = attempt;
            (current.delegationAudit ??= []).push({ version: 1, approvalId: card.id, attempt,
              origin: legacy ? 'legacy' : 'automatic', state: 'started', basis: DirectDeliveryService.delegationBasis(current) });
          });
          this.#reserved.delete(approval.id);
          started = true;
          writing = false;
          if (!isApprovalCurrent(claimed)) return this.#withdrawAttempt(value, attempt);
          const deadlineAt = Date.now() + roleTimeoutMs;
          const deadline = AbortSignal.timeout(roleTimeoutMs);
          const decisionSignal = AbortSignal.any([signal, deadline]);
          let pending: DelegationNotice | undefined;
          let unsafe = false;
          let stopped: RuntimeModelFailure | undefined;
          const scope = directDecisionScope(snapshot);
          // The corrected decision has its own verified scope. Keep historic advice and old job instructions in the ledger.
          const delivery: DirectDeliveryView = outputAudit
            ? { id: value.id, runtime: value.runtime, requirement: recoveryText().correctedContext, inputs: [], jobs: [],
              activeWorkers: [], canStart: false }
            : this.#view(offer ? { ...value, approval } : value);
          const displayApproval = hasJoint(value) && approval.kind === 'delivery' ? delivery.approval ?? approval : approval;
          const decisionCard = outputAudit
            ? { id: approval.id, kind: approval.kind, summary: approval.summary, options: allowedOptions,
              details: [contract, approval.details].filter(Boolean).join('\n\n') }
            : contract ? { ...displayApproval, details: [displayApproval.details, contract].join('\n\n') } : displayApproval;
          const choice = await ports.decide({ delivery, contractText, approval: decisionCard, recommendedOption, allowedOptions,
            signal: decisionSignal, scope: outputAudit ? { approvedCurrentScope: scope.approvedCurrentScope } : scope,
            modelRecovery: () => modelRecovery(value, approval.id, 'delegation',
              { signal: decisionSignal, deadlineAt, isCurrent: () => isApprovalCurrent() && !this.#storageFailures.has(value.id) },
              (update, interrupting) => {
                if (!isApprovalCurrent(undefined, interrupting)) return;
                this.#service.modify(value, current => {
                  if (!isApprovalCurrent(current, interrupting)) throw new Error(recoveryText().blocked);
                  update(current);
                });
              }, fact => this.#storageFailures.set(value.id, fact)),
            isApprovalCurrent, onPending: (notice, unresolved, proof) => {
              pending = safeNotice(notice, contractText);
              unsafe ||= unresolved === true;
              stopped = proof;
            } });
          if (!isApprovalCurrent() || identityFor(root, ports).identity !== selected.identity) return this.#withdrawAttempt(value, attempt);
          if (this.#storageFailures.has(value.id)) return this.#holdDecision(value, approval, { reason: 'write-failed' });
          if (pending || deadline.aborted) return this.#holdDecision(value, approval, pending ?? { reason: 'model-error' },
            unsafe || deadline.aborted, stopped);
          // Legacy ports can withdraw without returning a model response. No consent is inferred.
          if (!choice) { this.#unavailable.set(approval.id, delegationRevision); return this.#withdrawAttempt(value, attempt); }
          const option = allowedOptions.find(option => option.id === choice.id);
          if (!option) return this.#holdDecision(value, approval, { reason: 'not-allowed' });
          const detail = choice.detail?.trim() ?? '';
          if (detail.length > 6000 || !detail && (option.requiresDetail || ['repair-plan', 'cancel', 'retry-change'].includes(choice.id)))
            return this.#holdDecision(value, approval, { reason: 'invalid-format', field: 'detail' });
          if (timeout && attention && (!await this.#eligibleRetry(value, attention, ports, true, diagnose ? 'diagnose' : 'retry') || !isApprovalCurrent())
            || promotion && attention && (!await this.#canRepeatPromotion(value, attention, ports) || !isApprovalCurrent())
            || outputAudit && (!await this.#canCorrectOutputs(value, outputAudit, ports) || !isApprovalCurrent())
            || investigation && (!await this.#checkInvestigation(value, investigation, ports) || !isApprovalCurrent())) {
            this.#withdrawAttempt(value, attempt);
            continue;
          }
          writing = true;
          const stamp = await this.#reviewDecision(value, choice.id, ports);
          if (!isApprovalCurrent()) return this.#withdrawAttempt(value, attempt);
          this.#decision(value, approval.id, choice.id, detail, 'delegated', current =>
            !decisionSignal.aborted && Date.now() < deadlineAt && isApprovalCurrent(current)
            && (typeof stamp !== 'object' || frozenMigrationMatches(this.#profile, current)
              && this.#recoveryAuthorized(current, ports)), stamp);
          this.#unavailable.delete(approval.id);
          continue;
        } catch {
          if (!started && writing) {
            const current = this.#service.current(root);
            if (current?.id === value.id && receiptDigest(current.approval ?? null) === receiptDigest(value.approval ?? null))
              this.#holdDecision(value, approval, { reason: 'write-failed' });
          }
          else if (isApprovalCurrent()) this.#holdDecision(value, approval, { reason: writing ? 'write-failed' : 'model-error' }, true);
          else this.#withdrawAttempt(value, attempt);
          return;
        } finally {
          if (this.#delegating.get(approval.id) === attempt) this.#delegating.delete(approval.id);
        }
      }
      if (!queued.length) return;
      let ready = queued;
      if (hasJoint(snapshot) && !review) {
        // A queued, unsent job with a diagnostic may already be waiting, even
        // across restarts or locale changes. Only the source port can tell.
        const waiting = new Set<string>();
        for (const job of queued) {
          if (!job.detail || job.sent || promotionOf(job) || job.kind !== 'worker' && job.kind !== 'verification') continue;
          const current = () => {
            if (signal.aborted || this.#closing || ports.isCurrent?.() === false) return false;
            const latest = this.#service.current(root);
            return latest?.id === snapshot.id && latest.identity === selected.identity && latest.revisionId === snapshot.revisionId
              && latest.contract?.digest === snapshot.contract?.digest && latest.jobs.some(row =>
                row.id === job.id && row.status === 'queued' && directChangeAllowsJob(latest, row));
          };
          try {
            const rules = approvedJoint(snapshot).filter(rule => job.kind === 'verification' || rule.workItemId === job.itemId);
            if (!rules.some(rule => rule.modules.some(mod => mod.projectId))) continue;
            await this.#joint.read(snapshot, rules, current, job.kind === 'verification' ? 'verification' : undefined);
          } catch (error) {
            // Other errors must reach the original job diagnostics, including
            // authorization failures. Never reuse this probe as an execution grant.
            if (error instanceof FileDeliveryError && error.code === 'joint-source-pending') waiting.add(job.id);
          }
          if (!current()) return;
        }
        ready = queued.filter(job => !waiting.has(job.id));
        if (!ready.length) {
          this.#deferRetry(root, ports, 5000, true);
          return;
        }
      }
      const batch = ready[0]!.kind === 'worker' ? ready.filter(job => job.kind === 'worker').slice(0, maxWorkers) : [ready[0]!];
      const ids = new Set(batch.map(job => job.id));
      const leases = new Set<string>();
      const claimed = this.#service.modify(value, current => {
        if (!review && current.approval && current.approval.kind !== 'change') return;
        for (const job of current.jobs.filter(job => ids.has(job.id) && job.status === 'queued' && directChangeAllowsJob(current, job))) {
          job.status = 'active';
          job.lease = randomUUID();
          leases.add(job.lease);
          if (job.kind === 'verification' && job.verificationVersion === 3) {
            if (!job.attempt || job.attempt === 1 && job.verifierReviewRetry || job.executionRule && job.failures?.at(-1)?.attempt === job.attempt) job.attempt++;
            continue;
          }
          const progress = progressOf(job);
          const correction = job.verifierIdRetry;
          if (job.kind === 'verification' && (correction || current.decisions.some(row => row.verifierIdRetry?.jobId === job.id))) {
            if (correction && job.attempt === correction.attempt && DirectDeliveryService.verifierIdHistory(current, job)
              && progress?.seal === correction.seal && receiptDigest(progress) === receiptDigest(correction.previous)) {
              correction.deadline = Date.now() + roleTimeoutMs;
              job.attempt++;
            }
            continue;
          }
          const renewal = job.verifierReadRetry;
          const recorded = current.decisions.find(row => row.verifierReadRetry?.jobId === job.id);
          if ((renewal || recorded) && job.kind === 'verification') {
            if (renewal && recorded?.verifierReadRetry?.seal === renewal.seal && recorded?.id === renewal.approvalId
              && job.attempt === renewal.attempt && renewal.deadline === undefined) {
              renewal.deadline = Date.now() + roleTimeoutMs;
              job.attempt++;
            }
            continue;
          }
          const restoring = job.kind === 'verification' && (progress?.attempt === job.attempt
            || migrating(job) && job.verifierMigration?.attempt === job.attempt - 1);
          if (!restoring || job.failures?.at(-1)?.attempt === job.attempt) job.attempt++;
        }
      });
      const jobs = claimed.jobs.filter(job => job.lease && leases.has(job.lease));
      if (!jobs.length) return;
      await Promise.all(jobs.map(job => this.#run({ value: claimed, job, ports, signal })));
    }
  }

  #current(context: JobContext, interrupting = false): boolean {
    const { signal, ports, value, job } = context;
    if (!interrupting && (signal.aborted || this.#closing) || ports.isCurrent?.() === false) return false;
    try {
      if (directDeliveryWorkspace(value.projectRoot).identity !== value.identity) return false;
      const current = this.#service.current(value.projectRoot);
      return current?.id === value.id && current.revisionId === job.revisionId
        && (job.kind !== 'delivery' || !directChangeFenced(current))
        && current.jobs.some(row => row.id === job.id && row.lease === job.lease && row.status === 'active');
    } catch { return false; }
  }

  #modify(context: JobContext, apply: (value: DirectDelivery, job: DirectJob) => void): DirectDelivery {
    if (!this.#current(context)) throw new Error(mainT("main.directDelivery.workOrderChanged"));
    return this.#service.modify(context.value, current => {
      const job = current.jobs.find(row => row.id === context.job.id && row.lease === context.job.lease && row.status === 'active');
      if (!job) throw new Error(mainT("main.directDelivery.workOrderNoLongerCurrent"));
      apply(current, job);
    });
  }

  #done(context: JobContext, detail: string, handoff: (value: DirectDelivery, job: DirectJob) => void): void {
    this.#modify(context, (value, job) => {
      job.status = 'done';
      job.detail = detail;
      delete job.lease;
      handoff(value, job);
    });
  }

  #attention(job: DirectJob, detail: string): void {
    job.status = 'attention';
    job.detail = detail;
    (job.failures ??= []).push({ attempt: job.attempt, detail, at: new Date().toISOString() });
    delete job.lease;
  }

  async #run(context: JobContext): Promise<void> {
    const executionLease = DIRECT_EXECUTION_JOB_KINDS.includes(context.job.kind) && this.#current(context) ? context.job.lease : undefined;
    if (executionLease) this.#liveRoleLeases.add(executionLease);
    try {
      this.#contracts.snapshot(context.value);
      switch (context.job.kind) {
        case 'planning':
          if (isChangeReview(context.job)) await this.#reviewChange(context);
          else await this.#plan(context);
          break;
        case 'baseline':
          if (context.job.changeId) await this.#applyChange(context);
          else await this.#baseline(context);
          break;
        case 'assignment': await this.#assign(context); break;
        case 'worker': await this.#work(context); break;
        case 'integration': await this.#integrate(context); break;
        case 'verification': await this.#verify(context); break;
        case 'delivery': await this.#publish(context); break;
      }
    } catch (error) {
      if (!this.#current(context)) return;
      this.#modify(context, (value, job) => {
        if (job.kind === 'verification' && job.verificationVersion === 3) {
          if (job.executionRule) {
            this.#attention(job, message(error));
            return;
          }
          let state = reviewOf(job);
          const reason = !job.receiptRule && Date.now() >= job.reviewDeadline! ? 'timeout'
            : !this.#recoveryAuthorized(value, context.ports) ? 'revoked' : undefined;
          if (state?.attempt === job.attempt && reviewProgressValid(value, job)) {
            if (job.reviewRule === 3) {
              stopReviewTeams(value, job, reason, error);
              state = reviewOf(job);
            } else {
              if (reason) stopReview(state, reason);
              else reviewFailure(state, error);
              storeReview(job, state);
            }
          }
          delete job.sent;
          const stop = reason ?? (state?.attempt === job.attempt && state.stop || 'stale');
          this.#attention(job, stop === 'budget' && state?.rule === 2 ? recoveryText().stalledReview : reviewStopText(job, stop));
          return;
        }
        if (error instanceof FileDeliveryError && error.code === 'joint-source-pending' && !job.sent && !promotionOf(job) && !job.verifierReadRetry) {
          job.status = 'queued';
          delete job.lease;
          job.attempt--;
          job.detail = jointText().pending;
          return;
        }
        const formatProblem = error instanceof DirectReportError || error instanceof DirectRoleRunError && error.code === 'invalid-role-report';
        if (error instanceof DirectRoleRunError && !error.started) delete job.sent;
        if (job.kind === 'planning' && !job.changeId && formatProblem) {
          const draft = job.response;
          const issues = error instanceof DirectPlanError ? error.issues : [{ field: '$', message: message(error) }];
          (job.failedPlans ??= []).push({ attempt: job.attempt, sha256: createHash('sha256').update(draft ?? '').digest('hex'), text: draft, issues });
        }
        const verificationFormatProblem = job.kind === 'verification' && formatProblem;
        if (job.kind === 'verification' && (savedTimeout(job) || outputCorrection(job)) && !formatProblem
          && (!(error instanceof DirectRoleRunError) || !error.started || !this.#recoveryAuthorized(value, context.ports))) {
          this.#attention(job, error instanceof VerifierHostError && this.#recoveryAuthorized(value, context.ports)
            ? [message(error), recoveryText().blocked].join('\n') : recoveryText().blocked);
          blockRecovery(job);
          return;
        }
        this.#attention(job, verificationFormatProblem ? verificationFormatPrefix + message(error) : message(error));
        if (job.kind === 'verification') storeTimeout(job, error instanceof DirectRoleRunError && error.started
          ? timeoutRecord(value, job, error.facts) : undefined);
        if (formatProblem && !job.verifierIdRetry && (job.corrections ?? 0) < maxRevisions) {
          job.corrections = (job.corrections ?? 0) + 1;
          job.status = 'queued';
          delete job.response;
          delete job.sent;
          delete job.turnId;
        } else if (formatProblem) {
          delete job.response;
          delete job.sent;
        }
        if (job.changeId && job.status === 'attention') settleChangeFailure(value, job, message(error));
        const code = error instanceof Error ? (error.cause as Partial<{ code: string }> | undefined)?.code : undefined;
        if (job.kind === 'worker' && code === 'joint-source-stale') {
          delete job.response;
          Object.assign(job.failures!.at(-1)!, { jointInterrupted: true });
        }
        if (job.kind === 'worker' && ['delivery-worker-write-receipt-drift', 'delivery-worker-out-of-scope', 'delivery-worker-no-change'].includes(code ?? '')) {
          delete job.response;
          delete job.sent;
        }
      });
    } finally {
      if (executionLease) this.#liveRoleLeases.delete(executionLease);
    }
  }

  #jobRecovery(context: JobContext, signal: AbortSignal, deadlineAt?: number, valid?: () => boolean) {
    const { value, job } = context;
    const stage = job.kind;
    if (stage !== 'planning' && stage !== 'assignment' && stage !== 'worker' && stage !== 'verification')
      throw new Error(recoveryText().blocked);
    const participants = decisionParticipants(value, this.#contracts.snapshot(value)?.row.owner);
    const grant = participants(this.#contractScope?.(value.identity));
    const isCurrent = () => !signal.aborted && !this.#storageFailures.has(value.id) && this.#current(context)
      && valid?.() !== false && participants(this.#contractScope?.(value.identity)) === grant;
    return modelRecovery(value, job.id, stage, { signal, deadlineAt, isCurrent },
      (update, interrupting) => {
        if (!this.#current(context, interrupting) || participants(this.#contractScope?.(value.identity)) !== grant) return;
        this.#service.modify(value, current => {
          if (current.revisionId === job.revisionId && current.jobs.some(row =>
            row.id === job.id && row.lease === job.lease && row.status === 'active')) update(current);
        });
      },
      fact => this.#storageFailures.set(value.id, fact));
  }

  async #role(context: JobContext, roleId: string, prompt: string, options: Partial<DirectRoleInput> = {}, manifest?: string,
    onOperation?: () => void): Promise<string> {
    const { value, job, ports, signal } = context;
    if (job.response) return job.response;
    this.#modify(context, (_value, row) => { row.sent = true; });
    const duration = job.kind === 'worker' ? workerTimeoutMinutes * 60 * 1000 : roleTimeoutMs;
    const deadlineAt = Date.now() + duration;
    const deadline = AbortSignal.timeout(duration);
    const roleSignal = AbortSignal.any([signal, deadline, ...options.signal ? [options.signal] : []]);
    const handoff = [job.instructions && '本工单说明：\n' + job.instructions, job.detail && '前次应用反馈，请原位修正：\n' + job.detail];
    const turnText = (job.kind === 'assignment' ? [...handoff, prompt] : [prompt, ...handoff]).filter(Boolean).join('\n\n');
    const shared = this.#contracts.prompt(value);
    const retest = job.evidenceOnly && value.selfTestProfile === 'worker-test/v1'
      && (value.verificationEvidence?.session || value.verificationEvidence?.execution) && repairWorkerTarget(value, job)?.mode === 'self-test';
    const roleWorking = job.kind === 'planning';
    const activityKind = roleWorking && !job.changeId ? 'planning-started' : undefined;
    try {
      const response = await this.#runRole({ ...options, project: ports.project, runtime: value.runtime, roleId, runtimeOptions: ports.runtimeOptions,
        modelRecovery: this.#jobRecovery(context, roleSignal, deadlineAt),
        signal: roleSignal, prompt: shared ? shared + '\n\n' + turnText : turnText,
        installProjectDependencies: options.installProjectDependencies && ((request, call) => {
          onOperation?.();
          return options.installProjectDependencies!(request, { ...call, signal: call.signal ? AbortSignal.any([roleSignal, call.signal]) : roleSignal });
        }),
        shellOperatorChannel: ports.shellOperatorChannel && (async request => {
          onOperation?.();
          if (roleSignal.aborted || options.worker && !await options.worker.isCurrent())
            return { outcome: 'unavailable', reason: mainT("main.directDelivery.originalWorkOrderChanged") };
          const approvalContext = request.approvalContext;
          if (retest) {
            const worker = options.worker!;
            const entries = request.argv.slice(1).filter(arg => !arg.startsWith('-')).map(arg => arg.replaceAll('\\', '/').replace(/^\.\//, ''));
            const script = entries[0];
            if (!script || entries.length !== 1 || !worker.paths.includes(script) || path.relative(request.cwd, worker.root)
              || approvalContext?.scripts?.some(row => row.path !== script || value.integrated?.snapshot.files
                .find(file => file.path === script)?.sha256 !== row.sha256))
              return { outcome: 'unavailable', reason: mainT("main.directDelivery.noSelfTestInputs") };
            // Reserve before opening the authorization channel. A refusal or
            // disconnect must not lead to another prompt for the same entry.
            let reserved = false;
            this.#modify(context, (_current, row: DirectJob & { retests?: string[] }) => {
              if (row.retests?.includes(script)) return;
              (row.retests ??= []).push(script);
              reserved = true;
            });
            if (!reserved) return { outcome: 'unavailable', reason: exploreText().duplicate };
          }
          const prompt = manifest ? { ...request, approvalContext: { ...approvalContext,
            note: [approvalContext?.note, manifest].filter(Boolean).join('\n') } } : request;
          return ports.shellOperatorChannel!(prompt, { roleId, projectRoot: value.projectRoot, runtime: value.runtime,
            signal: roleSignal, turnText: turnText.slice(0, 4096), directWorkerRoot: options.worker?.root });
        }), shellArming: ports.shellArming,
        onStart: ({ turnId }) => {
          this.#modify(context, (current, row) => {
            row.turnId = turnId;
            if (activityKind) recordDeliveryActivity(current, activityKind, row.id);
          });
          if (roleWorking && job.lease) this.#liveRoleLeases.add(job.lease);
        },
      });
      options.signal?.throwIfAborted();
      if (options.worker && manifest && !await options.worker.isCurrent()) throw new Error(jointText().stale);
      this.#modify(context, (_value, row) => { row.response = response; });
      return response;
    } catch (error) {
      if (job.kind === 'worker' && deadline.aborted && error instanceof DirectRoleRunError && error.cause === deadline.reason) {
        throw new DirectRoleRunError('worker-deadline-exceeded', error.started, workerDeadlineDetail);
      }
      throw error;
    } finally {
      if (roleWorking && job.lease) this.#liveRoleLeases.delete(job.lease);
    }
  }

  async #planning(context: JobContext, prompt: string, images: readonly PromptImage[]) {
    const { value, ports, job, signal } = context;
    if (value.reviewRule !== 3)
      return { text: await this.#role(context, roleIds.planning, prompt, { images }), expanded: false };
    const source = (task: DirectDelivery) => {
      const scope = this.#contractScope?.(task.identity);
      this.#contracts.feedback(task, scope);
      if ('externalRequests' in task && scope && (scope.target !== task.identity || !scope.projects.has(task.identity)))
        throw new Error(recoveryText().blocked);
      return receiptDigest([task.identity, task.runtime, task.inputs, task.contract, task.revisionId,
        task.change?.id, task.change?.context, task.change?.input, task.change?.status, task.queuedChangeInputs,
        task.approvedRoleRoster ?? this.#service.approvedRoles(task.projectRoot, task.identity),
        task.sharedContract, this.#contracts.prompt(task), scope?.client, scope?.grants?.get(task.identity),
        scope?.grants?.get(this.#contracts.snapshot(task)?.row.owner ?? ''), decisionParticipants(task)(scope),
        !!ports.shellOperatorChannel]);
    };
    const inputDigest = source(value);
    const current = () => this.#current(context) && source(this.#service.current(value.projectRoot)!) === inputDigest;
    const guard = () => { if (!current()) throw new Error(mainT('main.directDelivery.workOrderChanged')); };
    const background = [this.#contracts.prompt(value), prompt, job.instructions, job.detail].filter(Boolean).join('\n\n');
    const round = new AbortController();
    try {
      return await watchJoint(current, cancellation => runPlanning({
        job, inputDigest, flowVersion: value.flowVersion, prompt: background, timeout: roleTimeoutMs, capacity: maxWorkers, guard,
        signal: AbortSignal.any([signal, cancellation, round.signal]),
        save: update => { this.#modify(context, update); },
        run: (prompt, signal, start, deadlineAt) => this.#runRole({
          modelRecovery: this.#jobRecovery(context, signal, deadlineAt, current),
          project: ports.project, runtime: value.runtime, roleId: roleIds.planning, runtimeOptions: ports.runtimeOptions,
          prompt, images, signal, onStart: ({ turnId }) => {
            start(turnId);
            if (job.lease && !signal.aborted) this.#liveRoleLeases.add(job.lease);
          },
        }),
      }));
    } finally {
      // A rejected guard in one branch may end Promise.all before the other sessions finish.
      round.abort();
      if (job.lease) this.#liveRoleLeases.delete(job.lease);
    }
  }

  async #plan(context: JobContext): Promise<void> {
    const { value, ports, job, signal } = context;
    const roster = value.approvedRoleRoster ?? this.#service.approvedRoles(value.projectRoot, value.identity);
    if (roster) await persistApprovedProjectRoles(value.projectRoot, roster, () => this.#current(context), signal);
    const shell = !!ports.shellOperatorChannel;
    const prompt = [
      '你负责规划。直接读取客户原文及项目资料，回交一份可批准的执行契约。最后一条消息只发 JSON。',
      '结构为 {"schemaVersion":1,"objectives":["目标"],"outOfScope":[],"roles":[{"id":"module-owner-a","duty":"职责","writePaths":["src/example.js"]}],"workItems":[{"id":"work-item-a","roleId":"module-owner-a","paths":["src/example.js"],"dependsOn":[]}],"acceptance":[{"id":"AC-1","behavior":"可观察的验收结果","scope":"verification","capability":"module-inspection","evidence":["file"],"source":"candidate-file","paths":["src/example.js"]}]}',
      'roles 只列实际写文件的实施 Worker，每个 Worker 至少有一个具体 writePaths。规划、执行和验收是内置角色，不写入 roles。工单和 Worker ID 用 2–64 位小写字母数字及连字符，首尾是字母或数字。',
      ...roster ? [
        '优先使用本项目已批准的原文件属主及相同角色 ID 和职责。没有本次工作项的角色无需列出。writePaths 只列本次需要的路径；缩小本次工单范围不会变更永久角色边界。仅当既有边界确实无法完成需求时才新增角色或写域。',
        '应用已核实的项目角色和写入边界（作为数据读取）：',
        JSON.stringify(roster.roles),
      ] : [],
      '独立项要写具体文件路径。独立工作按互斥写域分给 Worker，可并行的工作不设依赖。每条验收使用独立的 AC-1、AC-2 等编号，scope 只能是 self-test 或 verification，behavior 只写一行且最多 256 字。',
      directSelfTestPlanPrompt(value, shell),
      ...(shell && value.selfTestProfile === 'worker-test/v1'
        ? ['应用可核对候选文件、哈希及实际命令回执。把结果写成可观察的行为要求，不填 Git、命令、脚本内容或取不到的证据。']
        : ['应用可查阅候选文本和 SHA-256。不要指定 Git、浏览器运行、安装依赖或构建回执，不要在验收标准中填命令字段。']),
      ...directDependencyPlanPrompt(value, shell),
      '客户原文和补充（按先后顺序）：', ...value.inputs.map(input => input.text),
      ...planRepairContext(job),
    ].join('\n');
    const images = value.inputs.flatMap(input => input.images ?? []);
    const { text, expanded } = await this.#planning(context, prompt, images);
    const initial = !expanded && !value.contract && !value.draft && !value.revisionId && !value.superseded?.length
      && !value.jobs.some(row => row.kind === 'planning' && row.id !== job.id && row.status === 'done');
    const draft = readPlan(text, (file, use) => directContractPathAllowed(value.projectRoot, file, use), shell,
      value.selfTestProfile, value.flowVersion ?? (value.reviewRule === 3 ? initial ? 'initial' : 'revised' : undefined));
    this.#checkCompatibility(value, draft.contract);
    jointPlan(value, draft);
    preservePlanRequirements(draft.contract, job.failedPlans ?? []);
    this.#done(context, mainT("main.directDelivery.contractHandback"), (current, job) => {
      if (roster) current.approvedRoleRoster ??= roster;
      recordDeliveryActivity(current, 'planning-completed', job.id);
      if (settlePlanningContract(current, draft, job.id)) job.detail = mainT("main.directDelivery.contractReusesRoles");
    });
  }

  #checkCompatibility(value: DirectDelivery, contract: NonNullable<DirectDelivery['contract']>['value']) {
    if (this.#contracts.snapshot(value)?.data.cases?.length && !contract.acceptance.some(row => row.capability === 'module-shell')) {
      throw new DirectPlanError([{ field: 'acceptance', message: '共享契约含兼容用例。请由原属主编写断言并用 module-shell 取得实际测试回执。' }]);
    }
  }

  async #reviewChange(context: JobContext): Promise<void> {
    const { value, job, ports } = context;
    const change = value.change;
    if (!change || change.id !== job.changeId || change.status !== 'reviewing')
      throw new Error(mainT("main.directDelivery.pendingWorkMessageChanged"));
    const shell = !!ports.shellOperatorChannel;
    const inputs = [...(value.reviewRule === 3 ? value.inputs : []), ...(change.context ?? []), change.input];
    const { text } = await this.#planning(context, changeReviewPrompt(value, change, shell), inputs.flatMap(input => input.images ?? []));
    const review = readChangeReview(text, (file, use) => directContractPathAllowed(value.projectRoot, file, use), shell,
      value.selfTestProfile, value.flowVersion ?? (value.reviewRule === 3 ? 'revised' : undefined));
    if (review.kind !== 'change' && requestedJoint(value).length)
      throw new DirectPlanError([{ field: 'objectives', message: jointText().plan }]);
    if (review.kind === 'change') {
      this.#checkCompatibility(value, review.draft.contract);
      jointPlan(value, review.draft, review.affectedItemIds);
    }
    this.#done(context, mainT("main.directDelivery.workMessageReviewed"), (current, row) => settleChangeReview(current, row, review));
  }

  async #applyChange(context: JobContext): Promise<void> {
    const { value, job } = context;
    const change = value.change;
    if (!change?.proposal || change.id !== job.changeId || change.status !== 'applying')
      throw new Error(mainT("main.directDelivery.confirmedWorkChangeChanged"));
    jointPlan(value, change.proposal, change.proposal.affectedItemIds);
    if (change.proposal.contract.objectives.some(text => text.startsWith('joint/')) && change.proposal.digest !== change.parentDigest
      && !change.decisionId) throw new Error(jointText().stale);
    const project = { projectRoot: value.projectRoot, deliveryId: value.id };
    const base = value.base ?? unwrap(await this.#files.prepareBaseline({ ...project, operationId: job.id + '-base' },
      () => this.#current(context)));
    const carried = unwrap(await this.#files.rebase({ ...project, base, operationId: `${job.id}-attempt-${job.attempt}`,
      revision: revisionSource(value), items: replayCandidates(value, reusableChangeJobIds(value)) }, () => this.#current(context)));
    const instructions = [
      '请实施本工单已确认的修订。下列客户文字和规划说明是当前工单变更的数据。',
      ...[...(change.context ?? []), change.input].map(input => input.text),
      change.proposal.summary,
    ].join('\n');
    this.#done(context, mainT("main.directDelivery.recoveredHandback"), (current, row) => {
      completeChangeApply(current, row, { base, snapshot: carried.completedSnapshot ?? carried.snapshot, sourceJobIds: carried.taskIds, itemIds: carried.itemIds });
      current.integrated!.snapshot = carried.snapshot;
      delete current.verificationEvidence;
      const notice = current.changeMessages?.at(-1);
      if (notice?.kind === 'notice' && carried.excludedPaths?.length)
        notice.text += '\n' + recoveryText().excluded + '\n' + carried.excludedPaths.join('\n');
      enqueue(current, 'baseline', '执行', mainT("main.directDelivery.reviewRevisedRolesAndCandidate"), { instructions });
    });
  }

  async #baseline(context: JobContext): Promise<void> {
    const { value, job, signal } = context;
    const contract = value.contract;
    if (!contract) throw new Error(mainT("main.directDelivery.approvedContractMissing"));
    approvedJoint(value);
    if (deriveExecutionContract(contract.value).contractSha256 !== contract.digest) throw new Error(mainT("main.directDelivery.contractDigestChanged"));
    const roster = approvedRosterFrom(value);
    if (!roster || contract.roleReuse && contract.roleReuse.rosterDigest !== roleRosterDigest(roster))
      throw new Error(mainT("main.directDelivery.roleApprovalUnverifiable"));
    await persistApprovedProjectRoles(value.projectRoot, roster, () => this.#current(context), signal);
    const recovered = value.revisionId && value.base && value.integrated;
    const base = recovered ? value.base! : unwrap(await this.#files.prepareBaseline({ projectRoot: value.projectRoot,
      deliveryId: value.id, operationId: job.id }, () => this.#current(context)));
    this.#done(context, mainT("main.directDelivery.projectBaselineVerified"), current => {
      current.approvedRoleRoster ??= roster;
      current.base = base;
      if (!recovered) current.integrated = { snapshot: base, itemIds: [] };
      const items = readyItems(current);
      if (items.length) assignment(current, items.map(item => item.id), job.instructions);
      else enqueue(current, 'verification', '验收', verificationTitle(current, true), { baseId: current.integrated!.snapshot.id });
    });
  }

  #item(value: DirectDelivery, id: string | undefined): DurableExecutionContractWorkItem {
    const item = value.contract?.value.workItems.find(row => row.id === id);
    if (!item) throw new Error(mainT("main.directDelivery.workOrderNotInContract"));
    return item;
  }

  async #assign(context: JobContext): Promise<void> {
    const { value, job } = context;
    const ids = job.itemIds ?? [];
    if (!value.contract || !value.integrated || job.baseId !== value.integrated.snapshot.id || !ids.length)
      throw new Error(mainT("main.directDelivery.executionCandidateChanged"));
    const plan = currentRepairPlan(value);
    const targets = plan?.active?.assignmentId === job.id ? plan.waves[plan.waveIndex] : undefined;
    const tasks = ids.map(id => {
      const item = this.#item(value, id);
      const target = targets?.find(target => target.itemId === id);
      return target ? { ...item, paths: target.paths, verificationFindings: target.criteria } : item;
    });
    const lastFailure = job.failures?.at(-1);
    const prompt = [job.evidenceOnly ? '你是执行，只安排原属主补证，不重复修改业务文件。' : '你是执行。在冻结的执行契约内组织下列 Worker 工作项。',
      '完整执行契约仅用于了解项目。以下批次清单决定本轮可以派发的工单。',
      ...(value.selfTestProfile === 'worker-test/v1' ? [job.evidenceOnly
        ? '让原模块属主通过 Shell 审批运行工单已绑定的测试脚本来补交回执。'
        : '由各模块属主选用项目测试命令，通过 Shell 审批运行获批范围内有断言的测试。最终集成工单就绪时，安排属主在合入依赖后的候选上实际测试模块协作及获批的交付形态，具体指出要验证的行为和需带回的失败原因。'] : []),
      JSON.stringify(displayContract(value.contract.value)), JSON.stringify(tasks),
      ...(lastFailure ? ['最近一次应用校验错误：' + lastFailure.detail] : []),
      '最后一条只发下列 JSON。保留列出的全部 itemId，每项恰好一次。用实际执行说明替换 instructions，每项说明不超过 4000 字。契约和修订说明中其他批次的工单留到它们具备派发条件再处理。应用会按获批的属主、范围和依赖派发。',
      JSON.stringify({ assignments: ids.map(itemId => ({ itemId, instructions: '说明任务、相互约定及真正可取得的自测证据' })) }),
    ].join('\n');
    const report = assignmentReport(await this.#role(context, roleIds.assignment, prompt), ids);
    this.#done(context, mainT("main.directDelivery.assignmentHandback"), current => {
      const active = currentRepairPlan(current)?.active;
      if (targets && active?.assignmentId !== job.id) throw new Error(mainT("main.directDelivery.repairDispatchBatchChanged"));
      for (const id of report.priority) {
        const item = this.#item(current, id);
        const target = targets?.find(target => target.itemId === id);
        if (targets && !target) throw new Error(mainT("main.directDelivery.repairDispatchOutsideBatch"));
        const findings = target && '原验收发现：\n' + target.criteria.map(row => row.id + ' · ' + row.detail).join('\n');
        const worker = enqueue(current, 'worker', item.roleId, (job.evidenceOnly ? mainT("main.directDelivery.selfTestRepairPrefix") : mainT("main.directDelivery.implementationPrefix")) + item.id,
          { itemId: id, baseId: job.baseId, evidenceOnly: job.evidenceOnly, testPaths: job.testPaths,
            instructions: [findings, job.instructions, report.instructions.get(id)].filter(Boolean).join('\n') });
        if (targets) active!.workerIds.push(worker.id);
        recordDeliveryActivity(current, 'worker-assigned', worker.id, worker.role);
      }
    });
  }

  #claimWrite(context: JobContext, root: string, paths: readonly string[]): ClaimFileWriteFn {
    return async input => {
      const relative = path.relative(root, input.targetPath).split(path.sep).join('/');
      if (context.job.evidenceOnly || input.signal?.aborted || !path.isAbsolute(input.targetPath) || !isAddress(input.operationId)
        || !isDigest(input.contentSha256) || !portableFilePath(relative) || !coversFile(relative, paths)) {
        return failure('delivery-write-out-of-scope', mainT("main.directDelivery.writeNotAuthorized"));
      }
      try {
        this.#modify(context, (_value, job) => {
          const writes = job.writes ??= [];
          if (writes.some(write => write.id === input.operationId) || writes.length >= 2000)
            throw new Error(mainT("main.directDelivery.writeOperationRejected"));
          writes.push({ id: input.operationId, path: relative, digest: input.contentSha256 });
        });
      } catch (error) { return failure('delivery-write-claim-rejected', message(error)); }
      return success({ finish: async outcome => {
        this.#modify(context, (_value, job) => {
          const claim = job.writes?.find(write => write.id === input.operationId);
          if (!claim || (claim.outcome && claim.outcome !== outcome)) throw new Error(mainT("main.directDelivery.writeReceiptChanged"));
          claim.outcome = outcome;
        });
      } });
    };
  }

  async #work(context: JobContext): Promise<void> {
    const { value, job } = context;
    const base = value.integrated?.snapshot;
    const item = this.#item(value, job.itemId);
    const rules = approvedJoint(value).filter(rule => rule.workItemId === item.id);
    const active = () => this.#current(context);
    const bundle = rules.length ? await this.#joint.read(value, rules, active) : undefined;
    const external = bundle?.sources.length ? bundle : undefined;
    const current = bundle?.current ?? active;
    const role = value.contract?.value.roles.find(role => role.id === item.roleId);
    if (!base || base.id !== job.baseId || !role || role.id !== job.role) throw new Error(mainT("main.directDelivery.workerBaselineOrOwnerMismatch"));
    const workerTests = value.selfTestProfile === 'worker-test/v1';
    const repair = repairWorkerTarget(value, job);
    const paths = repair?.paths ?? (job.evidenceOnly ? (job.testPaths ?? []).filter(file => coversFile(file, item.paths)) : item.paths);
    if (!paths.length || paths.some(file => !coversFile(file, item.paths)) || repair && repairEvidenceOnly(repair.mode) !== !!job.evidenceOnly)
      throw new Error(mainT("main.directDelivery.noSelfTestInputs"));
    const existing = new Set(base.files.map(file => file.path));
    const testPaths = workerTests && repair?.mode === 'write' ? [...new Set(value.jobs.filter(row =>
      row.status === 'done' && row.role === job.role && row.itemId === item.id && row.workerReceipt).flatMap(row =>
      (row.tests ?? []).filter(test => test.profile === value.selfTestProfile && existing.has(test.inputPath)
        && coversFile(test.inputPath, item.paths) && !coversFile(test.inputPath, paths)
        && (coversFile(test.inputPath, row.workerReceipt!.binding.paths) || row.testPaths?.includes(test.inputPath)))
        .map(test => test.inputPath)))].sort() : [];
    const binding = unwrap(await this.#files.prepareWorker({ projectRoot: value.projectRoot, deliveryId: value.id, operationId: job.id,
      taskId: job.id, base, paths }, () => this.#current(context)));
    const continuation = job.attempt === 2 && job.binding && !job.response
      ? value.decisions.find(decision => decision.option === 'retry' && decision.id === workOrderIssueId(value, job, 1)) : undefined;
    if (job.attempt === 2 && promotionOf(job) && (!continuation || stable(binding) !== stable(job.binding) || !current()
      || !await this.#canRepeatPromotion(value, job, context.ports))) throw new Error(jointText().stale);
    const retained: string[] = [];
    if (continuation) {
      if (binding.workspaceRoot !== job.binding?.workspaceRoot) throw new Error(mainT("main.directDelivery.workerContinuationWorkspaceChanged"));
      const expected = new Map(successfulWorkerWrites(job).map(write => [write.path, write.digest]));
      for (const [file, digest] of expected) {
        const target = await checkedFile(binding.workspaceRoot, file);
        if (target && (await readRegular(target))?.hash === digest) retained.push(file);
        else if (continuation.actor !== 'customer') throw new Error(mainT("main.directDelivery.workerContinuationWriteChanged"));
      }
    }
    this.#modify(context, (_value, row) => {
      row.binding = binding;
      if (testPaths.length) row.testPaths = testPaths;
    });
    const criteria = displayContract(value.contract!.value).acceptance.filter(row => {
      if (repair) return repair.criteria.some(({ id }) => id === row.id);
      if (row.workItemId || value.verificationVersion !== 3) return row.workItemId === item.id;
      return !row.paths?.length || row.paths.some(file => coversFile(file, item.paths)
        || item.paths.some(path => coversFile(path, [file])));
    });
    const repairReport = !!job.corrections && (job.writes?.some(write => write.outcome === 'succeeded') || !!job.tests?.length);
    const expectedOutputs = job.evidenceOnly ? repair?.artifactPaths ?? [] : [];
    const commandOutputsEnabled = workerTests && !repairReport && !!context.ports.shellOperatorChannel
      && (!job.evidenceOnly || expectedOutputs.length > 0);
    const claimFileWrite = this.#claimWrite(context, binding.workspaceRoot, binding.paths);
    const dependencyManagers = availableDirectDependencyManagers(binding.paths);
    const installProjectDependencies = workerTests && !job.evidenceOnly && !repairReport && context.ports.shellOperatorChannel
      && dependencyManagers.length ? makeDirectDependencyInstaller({
        root: binding.workspaceRoot, paths: binding.paths, projectRoot: value.projectRoot, runtime: value.runtime, roleId: job.role,
        signal: context.signal, review: context.ports.shellOperatorChannel, claimWrite: claimFileWrite,
        current: turnId => this.#current(context) && !!this.#service.current(value.projectRoot)?.jobs.some(row =>
          row.id === job.id && row.lease === job.lease && row.status === 'active' && row.turnId === turnId),
        record: receipt => {
          this.#modify(context, (_value, row) => {
            (row.dependencyInstalls ??= []).push(receipt);
            for (const failure of row.dependencyFailures ?? []) {
              if (failure.manager === receipt.manager && !failure.resolvedBy)
                failure.resolvedBy = { turnId: receipt.turnId, toolCallId: receipt.toolCallId };
            }
          });
        },
        recordFailure: failure => {
          this.#modify(context, (_value, row) => { (row.dependencyFailures ??= []).push(failure); });
        },
      }) : undefined;
    const task = repairReport ? '上一次的实际文件和自测凭据已留存。只修正回交格式。' : job.evidenceOnly
      ? workerTests ? '通过 Shell 运行冻结候选的获批测试脚本补回执，不能写任何文件。'
        : '只为这个冻结候选补语法检查回执，不能写任何文件。' : repair
        ? repair.mode === 'test-write' ? '为列出的缺证项补写或补全行为测试脚本，并通过 Shell 申请执行。只在本工单获批范围内处理自测，保留业务实现。'
          : '仅修复列出的验收缺陷和本工单获批文件。无实际改动时，如实说明核对的问题和结论后回交。'
        : '在当前隔离副本完成获批工单，并做自测。';
    const testInstructions = workerTests ? context.ports.shellOperatorChannel
      ? '为本工单的实际功能写断言，断言失败时以非零状态退出。测试脚本放在你的获批工单范围内。选择合适的项目命令，经 Shell 逐条申请运行，参数使用实际项目入口。在只补证时使用已有脚本。若负责集成，在当前候选上实际运行交付形态并验证约定行为。回交实际结果和未解决的审批或运行原因。'
      : '当前没有 Shell 审批通道。若要求动态证据，如实回交缺项。'
      : '自测命令只可对当前工单中的 JavaScript 源文件执行 node --check <文件>。';
    const retestInherited = canRetestInherited(value, job, base);
    const manifest = bundle && jointText().manifest + ' ' + JSON.stringify({ rules, sources: sourceView(bundle.sources) });
    let operationRequested = false;
    let valid = true;
    const check = async () => {
      if (!valid || !current()) return false;
      if (external && !(await this.#files.checkJoint(binding, external, active)).ok) valid = false;
      return valid && current();
    };
    const run = (signal?: AbortSignal) => this.#role(context, job.role, [task,
      ...bundle ? [jointText().worker, manifest, JSON.stringify(bundle.evidence)] : [],
      ...(retestInherited ? [recoveryText().inherited] : []),
      ...(continuation ? ['已批准从原工单继续。这是新会话。先检查已有文件和既有自测回执，已完成且仍有效的工作直接保留，只补余下部分。',
        '应用已核对的成功写入文件：' + JSON.stringify(retained),
        '已有自测回执数：' + (job.tests?.length ?? 0)] : []),
      '当前工作项：' + JSON.stringify({ ...item, paths }), '验收要求：' + JSON.stringify(criteria),
      ...(testPaths.length ? ['本工单已有以下只读测试脚本，可经 Shell 审批运行，不在本轮写域内：' + JSON.stringify(testPaths)] : []),
      ...(!repairReport ? [testInstructions] : []),
      ...(!job.evidenceOnly && !repairReport && workerTests && context.ports.shellOperatorChannel ? [
        '交付工单可在 run_shell 里为实际成品显式传 outputs:[文件名]，由命令把成品写到 ANS_COMMAND_OUTPUT_DIR。只登记同一层的普通文件。应实际运行该成品验证约定行为，保留运行回执。原有工单写域仍适用。',
      ] : []),
      ...(commandOutputsEnabled && job.evidenceOnly ? [
        '用已批准的原脚本从冻结候选重产缺失交付包并完成原行为测试。只能为下列同层文件申请 run_shell 的 outputs，将文件写入 ANS_COMMAND_OUTPUT_DIR：' + JSON.stringify(expectedOutputs),
      ] : []),
      ...(installProjectDependencies ? dependencyManagers.flatMap(manager => manager.workerInstructions) : []),
      ...(installProjectDependencies && job.dependencyFailures?.some(failure => !failure.resolvedBy)
        ? ['Previous unresolved dependency requests must actually succeed before work can settle: ' + JSON.stringify(
          job.dependencyFailures.filter(failure => !failure.resolvedBy).slice(-4).map(({ manager, message }) => ({ manager, message })))] : []),
      ...(value.verificationVersion === 3 ? recoveryText().workerEvidence : [
        '按实际情况回交。最后一条只发 {"summary":"实际完成内容、检测及未完成项"}。应用保留实际 Shell 回执。无需 Git 或提交 OID。',
      ]),
    ].join('\n'), { signal, worker: { root: binding.workspaceRoot, paths: binding.paths, duty: role.duty, isCurrent: bundle ? check : active,
      ...(value.selfTestProfile ? { selfTestProfile: value.selfTestProfile } : {}),
      ...(testPaths.length ? { testPaths: [...binding.paths, ...testPaths] } : {}),
      ...(commandOutputsEnabled ? {
        commandOutputs: this.#files.commandOutputs({ ...binding, roleId: job.role }, () => this.#current(context),
          job.evidenceOnly ? expectedOutputs : undefined),
      } : {}),
      claimFileWrite: repairReport ? async () => failure('delivery-report-only', mainT("main.directDelivery.reportCorrectionOnly")) : claimFileWrite },
      installProjectDependencies,
      onSelfTest: repairReport ? undefined : (facts: DirectSelfTest) => {
        operationRequested = true;
        if (!current() || !valid || signal?.aborted) throw new Error(jointText().stale);
        this.#modify(context, (delivery, row) => {
        const tests = row.tests ??= [];
        const approvedPath = (file: string) => portableFilePath(file) && !file.endsWith('/')
          && (coversFile(file, binding.paths) || testPaths.includes(file));
        const entries = facts.commandEvidence?.entries;
        if (row.turnId !== facts.turnId || facts.roleId !== job.role || path.relative(binding.workspaceRoot, facts.cwd)
          || (!entries || entries.length > 0) && (!approvedPath(facts.inputPath) || !isDigest(facts.inputSha256))
          || entries?.some(file => !approvedPath(file.path)) || tests.length >= 128
          || tests.some(test => test.toolCallId === facts.toolCallId && test.turnId === facts.turnId)
          || (workerTests ? facts.profile !== value.selfTestProfile || !validWorkerTestInputs(facts) : facts.profile !== undefined)) return;
        tests.push(bundle ? bindJointTest(delivery, row, facts, bundle.sources) : facts);
      }); },
    }, manifest, () => { operationRequested = true; });
    if (external) unwrap(await this.#files.stageJoint(binding, external, active));
    let text;
    try {
      text = bundle ? await watchJoint(current, run) : await run();
      if (bundle && !await check()) throw new Error(jointText().stale);
    } finally {
      if (external) {
        const clear = await this.#files.clearJoint(binding, external, active);
        if (!clear.ok && clear.code === 'joint-source-stale' && !operationRequested && job.attempt === 1 && active()
          && external.sources.some(source => source.status === 'candidate')) {
          // The old turn has ended. Never settle it. Only a fully verified
          // promotion with no prior effects can go to the normal retry card.
          const latest = await this.#joint.read(value, rules, active).catch(() => undefined);
          if (latest?.current() && this.#joint.promoted(value, rules, external.sources, latest.sources)) {
            this.#modify(context, (delivery, row) => {
              if (!untouchedWorker(row) || !row.sent || !row.turnId || row.failures?.length
                || !this.#recoveryAuthorized(delivery, context.ports)) unwrap(clear);
              const promotion: Promotion = { before: external.sources, after: latest.sources,
                turnId: row.turnId!, bindingDigest: receiptDigest(binding) };
              this.#attention(row, 'joint/v1 · candidate → delivered · ' + jointText().preview);
              Object.assign(row.failures![0]!, { promotion, jointInterrupted: true });
            });
          }
        }
        unwrap(clear);
      }
    }
    const saved = this.#service.current(value.projectRoot)?.jobs.find(row => row.id === job.id && row.lease === job.lease);
    if (!saved) throw new Error(mainT("main.directDelivery.originalWorkOrderChanged"));
    const outstandingInstalls = saved.dependencyFailures?.filter(failure => !failure.resolvedBy) ?? [];
    if (outstandingInstalls.length) {
      this.#modify(context, (_value, row) => { delete row.response; });
      const reasons = new Map(outstandingInstalls.map(({ manager, message }) => [manager, message]));
      throw new Error("Dependency installation did not complete: " + [...reasons.values()].join("; "));
    }
    if (workerTests && job.evidenceOnly && repair?.mode === 'self-test' && (value.verificationEvidence?.session || value.verificationEvidence?.execution)
      && paths.some(file => !(saved as DirectJob & { retests?: string[] }).retests?.includes(file)
        || !saved.tests?.some(test => test.inputPath === file && test.process?.started && test.writeAuditPassed
          && test.strictAudit?.status === 'passed' && test.outcome.exitCode === 0)))
      throw new Error(mainT("main.directDelivery.noSelfTestInputs"));
    const summary = workerReport(text);
    const expectedWrites = job.evidenceOnly ? [] : (saved.writes ?? []).filter(write => write.outcome === 'succeeded');
    const receipt = unwrap(await this.#files.settleWorker({ binding, base, allowUnchanged: job.evidenceOnly || !!repair || retestInherited, expectedWrites },
      current));
    if (!current()) throw new Error(jointText().stale);
    this.#done(context, summary, (current, row) => {
      row.workerReceipt = receipt;
      if (current.verificationVersion === 3) row.evidence = workerEvidence(text, current, row);
      recordDeliveryActivity(current, 'worker-reported', row.id, row.role);
      if (repair) {
        const active = currentRepairPlan(current)?.active;
        if (!active?.workerIds.includes(row.id)) throw new Error(mainT("main.directDelivery.repairHandbackBatchChanged"));
        const workers = active.workerIds.map(id => current.jobs.find(job => job.id === id));
        if (workers.some(worker => !worker)) throw new Error(mainT("main.directDelivery.repairWorkOrdersMissing"));
        if (workers.some(worker => jobPending(worker!))) return;
        if (workers.some(worker => !worker?.workerReceipt)) throw new Error(mainT("main.directDelivery.repairHandbacksMissing"));
        if (repairEvidenceOnly(repair.mode)) finishRepairWave(current);
        else {
          const integration = enqueue(current, 'integration', '执行', mainT("main.directDelivery.integrateHandbacks"),
            { baseId: base.id, workerIds: [...active.workerIds] });
          active.integrationId = integration.id;
        }
        return;
      }
      const sameRevision = (other: DirectJob) => other.revisionId === current.revisionId && other.contractDigest === current.contract?.digest;
      if (current.jobs.some(other => other.kind === 'worker' && sameRevision(other) && jobPending(other))) return;
      const workers = current.jobs.filter(other => other.kind === 'worker' && other.baseId === base.id && other.status === 'done'
        && sameRevision(other) && other.workerReceipt && !other.evidenceOnly);
      if (row.evidenceOnly) enqueue(current, 'verification', '验收', mainT("main.directDelivery.verifyAdditionalEvidence"), { baseId: base.id });
      else enqueue(current, 'integration', '执行', mainT("main.directDelivery.integrateHandbacks"), { baseId: base.id, workerIds: workers.map(worker => worker.id) });
    });
  }

  async #integrate(context: JobContext): Promise<void> {
    const { value, job } = context;
    const current = value.integrated;
    const workers = (job.workerIds ?? []).map(id => value.jobs.find(row => row.id === id && row.kind === 'worker' && row.workerReceipt));
    if (!current || current.snapshot.id !== job.baseId || !workers.length || workers.some(row => !row)) throw new Error(mainT("main.directDelivery.integrationWorkOrdersMissing"));
    const snapshot = unwrap(await this.#files.integrate({ projectRoot: value.projectRoot, deliveryId: value.id, operationId: job.id,
      base: current.snapshot, workers: workers.map(row => row!.workerReceipt!) }, () => this.#current(context)));
    this.#done(context, mainT("main.directDelivery.candidateLocked"), delivery => {
      delivery.integrated = { snapshot, itemIds: [...new Set([...current.itemIds, ...workers.map(row => row!.itemId!)])] };
      if (currentRepairPlan(delivery)?.active?.integrationId === job.id) {
        finishRepairWave(delivery);
        return;
      }
      const items = readyItems(delivery);
      if (items.length) assignment(delivery, items.map(item => item.id));
      else enqueue(delivery, 'verification', '验收', verificationTitle(delivery), { baseId: snapshot.id });
    });
  }

  async #checkBaselineReverification(value: DirectDelivery, job: DirectJob): Promise<boolean> {
    const recovery = baselineReverificationScope(value, job);
    if (!recovery) return false;
    const { base, candidate, paths, preview, dependencyEvidence } = recovery;
    const project = { projectRoot: value.projectRoot, deliveryId: value.id };
    const wanted = new Set(paths);
    const baselinePaths = base.files.filter(file => wanted.has(file.path)).map(file => file.path);
    const writePaths = value.contract!.value.roles.flatMap(role => [...role.writePaths]);
    const [comparison, oldFiles, newFiles] = await Promise.all([
      this.#files.preview({ ...project, baseline: base, candidate, writePaths }),
      this.#files.readCandidate({ ...project, snapshot: base, paths: baselinePaths }),
      this.#files.readCandidate({ ...project, snapshot: candidate, paths, ...(dependencyEvidence ? { evidence: 'verification' } : {}) }),
    ]);
    if (!comparison.ok || comparison.value.digest !== preview.digest || !oldFiles.ok || oldFiles.value.length !== baselinePaths.length
      || !newFiles.ok || newFiles.value.length !== paths.length) return false;
    if (!dependencyEvidence) return true;
    const unresolved = new Set(recovery.report.rows.filter(row => row.status === 'missing').map(row => row.id));
    const withoutProvenance = new Set(candidateProofs(value, candidate, newFiles.value)
      .filter(check => check.missing.length).map(check => check.criterionId));
    return candidateProofs(value, candidate, newFiles.value, 'verified-file-port-readback')
      .some(check => unresolved.has(check.criterionId) && withoutProvenance.has(check.criterionId) && !check.missing.length);
  }

  async #verificationInputs(value: DirectDelivery, job: DirectJob, current: () => boolean, legacy = false) {
    const candidate = value.integrated?.snapshot;
    if (!value.base || !candidate || !value.contract || candidate.id !== job.baseId || job.contractDigest !== value.contract.digest)
      throw new Error(job.executionRule ? recoveryText().executionChanged : mainT("main.directDelivery.verificationCandidateChanged"));
    const project = { projectRoot: value.projectRoot, deliveryId: value.id };
    const writePaths = value.contract.value.roles.flatMap(role => [...role.writePaths]);
    const preview = unwrap(await this.#files.preview({ ...project, baseline: value.base, candidate, writePaths }));
    const receipts = legacy ? [] : candidateCommandArtifactReceipts(value);
    const artifactReceipts = legacy ? legacyCandidateCommandArtifactReceipts(value) : receipts;
    const artifactEvidence = unwrap(await this.#files.readCommandArtifacts({ ...project, candidate, artifacts: artifactReceipts.map(row => row.artifact),
      ...legacy ? {} : { receipts } }, current));
    const withArtifacts = (proofs: ReturnType<typeof candidateProofs>) => legacy
      ? legacyAttachCommandArtifactEvidence(value, proofs, artifactReceipts, artifactEvidence.artifacts)
      : attachCommandArtifactEvidence(value, proofs, receipts, artifactEvidence.artifacts);
    const collect = legacy ? legacyCandidateProofs : candidateProofs;
    const pathChecks = job.receiptRule && !legacy
      ? candidateProofs(value, candidate, candidate.files, undefined, undefined, 3, job.receiptRule)
      : collect(value, candidate, candidate.files);
    const dependencyInstalls = candidateDependencyInstalls(value, candidate);
    const dependencyRecovery = job.verificationRecovery?.dependencyEvidence;
    const unresolved = new Set(value.verificationEvidence?.rows.filter(row => row.status !== 'pass').map(row => row.id));
    const relevant = new Set([...preview.changes.map(change => change.path), ...pathChecks.flatMap(check => [...(check.paths ?? []), ...check.retestPaths]),
      ...value.jobs.flatMap(row => row.workerReceipt?.changes.map(change => change.path) ?? []), ...dependencyReceiptPaths(dependencyInstalls)]);
    if (job.executionRule) for (const worker of value.jobs) for (const test of worker.tests ?? [])
      for (const input of test.inputs ?? []) relevant.add(input.path);
    const selected = new Set(candidate.files.filter(file => relevant.has(file.path)).map(file => file.path));
    const rules = approvedJoint(value);
    const priority = rules.flatMap(rule => [rule.entry, ...rule.modules.filter(mod => !mod.projectId).map(mod => mod.path)]);
    const prioritizePaths = [...new Set(priority.length ? priority : pathChecks.filter(check => unresolved.has(check.criterionId)).flatMap(check => check.paths ?? []))]
      .filter(file => selected.has(file));
    const checked = unwrap(await this.#files.readCandidate({ ...project, snapshot: candidate,
      paths: [...selected], evidence: 'verification', prioritizePaths }));
    const proofs = withArtifacts(job.receiptRule && !legacy
      ? candidateProofs(value, candidate, checked, 'verified-file-port-readback', undefined, 3, job.receiptRule)
      : collect(value, candidate, checked, 'verified-file-port-readback'));
    const basis = receiptDigest([candidate.id, value.contract.digest, proofs.map(check => ({
      criterionId: check.criterionId, evidence: check.proofs.map(proof => proof.id).sort(),
      missing: [...check.missing].sort(), retestPaths: [...check.retestPaths].sort(),
    })).sort((left, right) => left.criterionId.localeCompare(right.criterionId)), ...(dependencyInstalls.length ? [dependencyInstalls] : []),
      ...(artifactReceipts.length ? [artifactEvidence] : []),
      ...(dependencyRecovery ? [dependencyRecovery] : [])]);
    return { project, candidate, preview, artifactReceipts, artifactEvidence, withArtifacts, dependencyInstalls, dependencyRecovery, checked, proofs, basis };
  }

  #verificationGuard(context: JobContext) {
    const { job, value, ports } = context;
    const binding = (task: DirectDelivery) => receiptDigest([task.identity, task.runtime, task.contract, task.base,
      task.integrated, task.sharedContract, task.approvedRoleRoster, task.retainedWorkerJobIds,
      task.jobs.filter(row => row.id !== job.id), task.verificationEvidence, task.decisions, task.approval,
      ...(job.kind === 'delivery' ? [task.publication, task.verification, task.acceptedMissing, task.decisions.at(-1)] : [])]);
    const expected = binding(value);
    const participants = decisionParticipants(value, this.#contracts.snapshot(value)?.row.owner);
    const grant = participants(this.#contractScope?.(value.identity));
    return () => {
      const current = this.#service.current(value.projectRoot);
      return (!(job.verifierIdRetry || value.flowVersion && 'externalRequests' in value) || !!grant) && !!current && this.#current(context)
        && binding(current) === expected && this.#recoveryAuthorized(current, ports)
        && participants(this.#contractScope?.(value.identity)) === grant;
    };
  }

  #preflight(value: DirectDelivery, audit: DirectJob, snapshot: {
    fingerprint: string; evidence: Awaited<ReturnType<typeof exploreEvidence>>; joint?: { currentProofs: boolean };
  }) {
    const state = exploration(audit);
    if (!state) return; // Existing formal R3 reports retain their original approval path.
    if (!state.summary || state.fingerprint !== snapshot.fingerprint || !value.verification) throw new Error(exploreText().stale);
    const reused = reusableVerificationRows(value, snapshot.evidence.proofs)
      .filter(row => !state.rows.some(saved => saved.id === row.id));
    const report = checkExploration(state, audit.baseId!, reused, snapshot.evidence, snapshot.joint?.currentProofs ?? true);
    if (receiptDigest(report) !== receiptDigest(value.verification)) throw new Error(exploreText().stale);
  }

  async #evidenceInputs(value: DirectDelivery, job: DirectJob, active: () => boolean, repair = false) {
    const inputs = await this.#verificationInputs(value, job, active);
    const { candidate, preview, artifactEvidence, project, checked } = inputs;
    const rules = approvedJoint(value);
    const latest = rules.length ? await this.#joint.read(value, rules, active, 'verification') : undefined;
    const sources = latest && jointProofSources(value);
    // A preview never grants writeback. Only a fresh, identical delivery can
    // authorize a retest. Replay the original missing report against its own
    // preview metadata and the actual bytes read from the delivered source.
    const promotion = repair && latest && sources && this.#joint.promoted(value, rules, sources, latest.sources)
      && rules.every(rule => value.verification?.rows.some(row => row.id === rule.criterionId && row.status === 'missing'
        && row.retestPaths?.includes(rule.entry)));
    const bundle = promotion ? { ...latest, sources } : latest;
    const current = () => active() && (!bundle || bundle.current());
    const paths = new Set(inputs.proofs.flatMap(check => check.paths ?? []));
    // The blob store is content-addressed. Re-read every distinct body once,
    // even when the baseline and candidate contain many identical files.
    const seen = new Set<string>();
    for (const snapshot of [value.base!, candidate]) {
      if (!current()) throw new Error(exploreText().stale);
      const paths = snapshot.files.flatMap(file => {
        const key = file.sha256 + '/' + file.size;
        if (seen.has(key)) return [];
        seen.add(key);
        return [file.path];
      });
      unwrap(await this.#files.readCandidate({ ...project, snapshot, paths }));
    }
    // After approval the publication journal owns drift and interrupted writes.
    if (!value.receipt && !value.publication?.decisionId && stable(await scanFiles(value.projectRoot, async () => {}))
      !== stable(value.base!.files)) throw new Error(exploreText().stale);
    const baselineComparison = verificationBaselineComparison(value.base!, candidate, preview, paths);
    const shared = this.#contracts.prompt(value);
    const joint = bundle && { rules, sources: sourceView(bundle.sources), currentProofs: !!promotion || this.#joint.current(value, rules, jointProofSources(value)) };
    const fingerprint = (evidenceDigest: string) => receiptDigest([value.id, value.identity, value.runtime, value.revisionId, job.id, job.baseId,
      value.contract, value.base, candidate, inputs.basis, inputs.dependencyInstalls, preview, artifactEvidence, joint,
      checked.map(file => file.path), evidenceDigest, shared]);
    if (!current()) throw new Error(exploreText().stale);
    return { inputs: { ...inputs, baselineComparison, shared }, current, joint, bundle, fingerprint };
  }

  async #explore(value: DirectDelivery, job: DirectJob, active: () => boolean) {
    const parts = await this.#evidenceInputs(value, job, active);
    const { inputs, bundle, joint, current } = parts;
    const evidence = await exploreEvidence(value, inputs, this.#files, bundle, current);
    if (!current()) throw new Error(exploreText().stale);
    return { ...inputs, evidence, current, joint, fingerprint: parts.fingerprint(evidence.fingerprint), proofs: evidence.proofs };
  }

  async #sessionSnapshot(value: DirectDelivery, job: DirectJob, active: () => boolean, repair = false, receiptRule = job.receiptRule) {
    const parts = await this.#evidenceInputs(value, receiptRule === job.receiptRule ? job : { ...job, receiptRule }, active, repair);
    const { inputs, bundle, joint, current } = parts;
    const evidence = await sessionEvidence(value, inputs, this.#files, bundle, current, joint?.currentProofs ?? true, receiptRule, job.feedbackRule);
    const feedback = job.verifierReviewRetry?.feedback;
    if (feedback && (feedback.authorizationDigest !== this.#bindingGrant(value)
      || feedback.basisDigest !== evidence.fingerprint)) throw new Error(exploreText().stale);
    if (job.receiptSourceId) {
      const link = value.decisions.find(row => row.verifierReceiptRetry?.replacementId === job.id)?.verifierReceiptRetry;
      if (!link || link.jobId !== job.receiptSourceId || link.authorizationDigest !== this.#bindingGrant(value)
        || link.basisDigest !== evidence.fingerprint) throw new Error(exploreText().stale);
    }
    if (!current()) throw new Error(exploreText().stale);
    return { ...inputs, evidence, current, joint, fingerprint: parts.fingerprint(evidence.fingerprint), proofs: evidence.proofs };
  }

  async #replayTimedOut(value: DirectDelivery, job: DirectJob, active: () => boolean) {
    if (job.receiptRule || job.receiptSourceId || !active()) throw new Error(exploreText().stale);
    await this.#replayBindingSource(value, job, active);
    const prior = await this.#sessionSnapshot(value, job, active);
    if (verifyReview(value, job, prior.evidence, prior.fingerprint) !== undefined || !prior.current() || !active())
      throw new Error(exploreText().stale);
  }

  async #replaySource(value: DirectDelivery, audit: DirectJob, active: () => boolean) {
    if (!audit.receiptSourceId) return this.#replayBindingSource(value, audit, active);
    const prior = value.jobs.find(row => row.id === audit.receiptSourceId && row.receiptReplacementId === audit.id);
    const link = value.decisions.find(row => row.verifierReceiptRetry?.replacementId === audit.id)?.verifierReceiptRetry;
    if (!prior || !link || link.jobId !== prior.id || prior.status !== 'done' || prior.baseId !== audit.baseId
      || link.authorizationDigest !== this.#bindingGrant(value) || link.seal !== reviewOf(prior)?.seal)
      throw new Error(exploreText().stale);
    await this.#replayTimedOut(value, prior, active);
  }

  async #replayBindingSource(value: DirectDelivery, audit: DirectJob, active: () => boolean) {
    if (!audit.reviewSourceId) return;
    const source = value.jobs.find(row => row.id === audit.reviewSourceId && row.reviewReplacementId === audit.id);
    const link = value.decisions.find(row => row.verifierBindingRetry?.replacementId === audit.id)?.verifierBindingRetry;
    if (!source || !link || link.authorizationDigest !== this.#bindingGrant(value)
      || source.baseId !== audit.baseId || !active()) throw new Error(exploreText().stale);
    const prior = await this.#sessionSnapshot(value, source, active);
    const replay = replayBindingConflict(value, source, prior.evidence, prior.fingerprint);
    if (replay.seal !== link.seal || replay.previousSeal !== link.previousSeal || !active() || !prior.current()
      || link.authorizationDigest !== this.#bindingGrant(value))
      throw new Error(exploreText().stale);
  }

  async #replayReport(value: DirectDelivery, audit: DirectJob, active: () => boolean, repair = false) {
    const format = verificationFormat(value);
    if (format === 'invalid' || !active()) throw new Error(exploreText().stale);
    if (format === 'legacy') {
      const snapshot = await this.#explore(value, audit, active);
      this.#preflight(value, audit, snapshot);
      return snapshot;
    }
    if (audit.verifierIdRetry) {
      if (!DirectDeliveryService.verifierIdHistory(value, audit)) throw new Error(exploreText().stale);
      await this.#checkLegacy(value, audit, active);
    }
    await this.#replaySource(value, audit, active);
    const snapshot = await this.#sessionSnapshot(value, audit, active, repair, audit.executionRule ?? audit.receiptRule);
    if (audit.verifierIdRetry) replayRenewals(value, audit, snapshot.evidence, snapshot.fingerprint);
    if (audit.executionRule) replayExecution(value, audit, snapshot.evidence);
    const report = audit.executionRule ? DirectDeliveryService.executionReport(value, audit)
      : (format === 'v3' ? verifyReview : verifyProgress)(value, audit, snapshot.evidence, snapshot.fingerprint);
    if (!report || !audit.executionRule && !(format === 'v3' ? reviewOf(audit) : progressOf(audit))?.summary
      || receiptDigest(report) !== receiptDigest(value.verification)
      || receiptDigest(criterionFingerprints(snapshot.proofs)) !== receiptDigest(value.verificationEvidence?.fingerprints)
      || receiptDigest(snapshot.preview) !== receiptDigest(value.publication!.snapshot)
      || value.publication!.digest !== directFileDeliveryDigest(value.id, value.contract!.digest,
        value.publication!.reportDigest, snapshot.preview)
      || receiptDigest(snapshot.artifactEvidence.artifacts) !== receiptDigest(value.publication!.artifacts ?? [])
      || !snapshot.current()) throw new Error(exploreText().stale);
    return snapshot;
  }

  async #checkMigration(value: DirectDelivery, job: DirectJob, active: () => boolean) {
    const prior = exploration(job);
    if (!prior || !DirectDeliveryService.verifierMigration(value, job) || !active()) throw new Error(exploreText().stale);
    const snapshot = await this.#explore(value, job, active);
    if (snapshot.fingerprint !== prior.fingerprint || snapshot.basis !== job.verificationDraft?.basis)
      throw new Error(exploreText().stale);
    checkExploration(prior, job.baseId!, [], snapshot.evidence, snapshot.joint?.currentProofs ?? true);
    if (!snapshot.current()) throw new Error(exploreText().stale);
    return prior.fingerprint;
  }

  async #checkLegacy(value: DirectDelivery, job: DirectJob, active: () => boolean) {
    const migration = job.verifierMigration;
    const legacy = migration?.legacy as Exploration | undefined;
    if (!migration || !legacy || migration.attempt !== legacy.attempt || migration.version !== 2
      || migration.fingerprint !== legacy.fingerprint || !active()) throw new Error(exploreText().stale);
    const old = await this.#explore(value, job, active);
    if (old.fingerprint !== legacy.fingerprint) throw new Error(exploreText().stale);
    checkExploration(legacy, job.baseId!, [], old.evidence, old.joint?.currentProofs ?? true);
    if (!old.current()) throw new Error(exploreText().stale);
  }

  async #verifyExecution(context: JobContext): Promise<void> {
    const { value, job, ports, signal } = context;
    const valid = this.#verificationGuard(context);
    let seal = job.executionSeal;
    const active = () => valid() && this.#service.current(value.projectRoot)?.jobs.find(row => row.id === job.id)?.executionSeal === seal;
    const stale = () => new Error(exploreText().stale);
    const refresh = async () => {
      if (!active()) throw stale();
      const current = this.#service.current(value.projectRoot)!;
      const audit = current.jobs.find(row => row.id === job.id)!;
      const snapshot = await this.#sessionSnapshot(current, audit, active, false, 1);
      const prompt = executionPrompt(current, audit, snapshot.evidence);
      return { current, audit, snapshot, prompt };
    };
    let batch = await refresh();
    let corrections = 0;
    while (batch.prompt) {
      const prompt = (corrections ? 'Correct the rejected batch.\n' : '') + batch.prompt;
      const deadlineAt = Date.now() + roleTimeoutMs;
      const deadline = AbortSignal.timeout(roleTimeoutMs);
      let turn: string | undefined;
      let open = true;
      let response: string;
      try {
        response = await watchJoint(active, cancellation => {
          const running = AbortSignal.any([signal, cancellation, deadline]);
          return this.#runRole({ project: ports.project, runtime: value.runtime, runtimeOptions: ports.runtimeOptions,
            roleId: 'convener', executionReview: true, prompt, signal: running,
            modelRecovery: this.#jobRecovery(context, running, deadlineAt, active),
            onStart: ({ roleId, runtime, turnId }) => {
              if (!open || running.aborted || !active() || turn || !turnId.trim() || roleId !== 'convener' || runtime !== value.runtime
                || batch.audit.executionProgress?.batches.some(row => row.turnId === turnId)) throw stale();
              this.#modify(context, (_current, row) => {
                row.sent = true;
                row.turnId = turnId;
              });
              turn = turnId;
              this.#liveRoleLeases.add(job.lease!);
            },
          });
        });
      } catch (error) {
        if (!(error instanceof DirectRoleRunError) || error.code !== 'invalid-role-report' || !error.started) throw error;
        response = '';
      } finally {
        open = false;
        this.#liveRoleLeases.delete(job.lease!);
      }
      if (!turn || deadline.aborted) throw stale();
      const fresh = await refresh();
      if (batch.prompt !== fresh.prompt || batch.snapshot.fingerprint !== fresh.snapshot.fingerprint || !active()) throw stale();
      const turnId = turn;
      // Only a rejected answer can be corrected. A failed transaction must
      // stop here so an unknown commit is never retried as a new model turn.
      let rejected = false;
      const saved = this.#modify(context, (current, row) => {
        if (row.turnId !== turnId || row.executionSeal !== seal) throw stale();
        try { recordExecutionBatch(current, row, fresh.snapshot.evidence, turnId, prompt, response); }
        catch {
          if (row.executionSeal !== seal) throw stale();
          rejected = true;
        }
      });
      if (rejected) {
        if (++corrections > maxRevisions) throw new Error(mainT('main.directDelivery.roleReportInvalid'));
        batch = fresh;
      } else {
        corrections = 0;
        seal = saved.jobs.find(row => row.id === job.id)!.executionSeal;
        batch = await refresh();
      }
    }
    const { current, audit, snapshot } = batch;
    replayExecution(current, audit, snapshot.evidence);
    const report = DirectDeliveryService.executionReport(current, audit);
    if (!snapshot.current()) throw stale();
    this.#done(context, report.summary, (delivery, row) => {
      if (row.executionSeal !== seal) throw stale();
      this.#settleReport(delivery, row, report, audit.executionProgress!.fingerprints, snapshot.preview, snapshot.artifactEvidence.artifacts);
    });
  }

  async #verify(context: JobContext): Promise<void> {
    const { value, job, ports, signal } = context;
    if (job.executionRule) return this.#verifyExecution(context);
    const correction = job.verifierIdRetry;
    const renewal = correction ?? job.verifierReadRetry;
    const review = job.verificationVersion === 3;
    const deadline = review ? job.reviewDeadline! : renewal?.deadline ?? Date.now() + roleTimeoutMs;
    if (job.receiptRule ? !review || job.reviewRule !== 3 || job.ackRule !== 1 || deadline !== 0
      : review && (!Number.isSafeInteger(deadline) || deadline <= Date.now() || deadline > Date.now() + roleTimeoutMs))
      throw deadlineError();
    const retry = savedTimeout(job);
    const decision = value.decisions.at(-1);
    const authorized = () => job.verifierReviewRetry?.feedback
      ? job.attempt === 2 && decision?.id === job.verifierReviewRetry.approvalId && decision.option === 'retry'
        && decision.verifierReviewRetry?.jobId === job.id && !!decision.verifierReviewRetry.feedbackDigest
        && (decision.actor === 'customer' || ports.decisionMode?.().enabled === true)
      : job.receiptSourceId
      ? decision?.option === 'retry' && (decision.actor === 'customer' || ports.decisionMode?.().enabled === true)
        && (job.verifierReviewRetry ? decision.verifierReviewRetry?.jobId === job.id
          : decision.verifierReceiptRetry?.replacementId === job.id)
      : job.verifierReviewRetry?.ack
      ? job.attempt === 2 && decision?.id === job.verifierReviewRetry.approvalId && decision.option === 'retry'
        && decision.verifierReviewRetry?.jobId === job.id && !!decision.verifierReviewRetry.ackDigest
        && (decision.actor === 'customer' || ports.decisionMode?.().enabled === true)
      : job.reviewSourceId
      ? decision?.verifierBindingRetry?.replacementId === job.id && decision.option === 'retry'
        && (decision.actor === 'customer' || ports.decisionMode?.().enabled === true)
      : job.verifierReviewRetry?.recount
      ? decision?.id === job.verifierReviewRetry.approvalId && decision.option === 'retry'
        && (decision.actor === 'customer' || ports.decisionMode?.().enabled === true)
      : !retry || decision?.option === 'retry'
      && (decision.actor === 'customer' ? retry.count === 1 || !!decision.detail?.trim()
        : retry.count === 1 && ports.decisionMode?.().enabled === true);
    const valid = this.#verificationGuard(context);
    const active = () => authorized() && valid();
    if (!active()) throw new Error(recoveryText().blocked);
    const corrected = value.decisions.find(row => row.verifierIdRetry?.jobId === job.id);
    if ((correction || corrected) && (!DirectDeliveryService.verifierIdHistory(value, job)
      || value.verification || value.publication || value.receipt || value.approval || value.change || value.queuedChangeInputs?.length
      || job.sent || job.changeId || job.verificationRecovery || value.jobs.some(row => row.id !== job.id && row.status !== 'done')))
      throw new Error(exploreText().stale);
    const recorded = correction ? corrected : value.decisions.find(row => row.verifierReadRetry?.jobId === job.id);
    if (recorded && (!renewal || (correction ? recorded.verifierIdRetry : recorded.verifierReadRetry)?.seal !== renewal.seal))
      throw new Error(exploreText().stale);
    if (renewal) {
      if (!recorded || recorded !== decision || renewal.version !== 1 || renewal.taskId !== value.id || renewal.revisionId !== (value.revisionId ?? null)
        || renewal.jobId !== job.id || renewal.candidateId !== job.baseId || renewal.attempt + 1 !== job.attempt
        || !Number.isSafeInteger(renewal.deadline) || deadline > Date.now() + roleTimeoutMs
        || decision?.actor !== 'mcp' || decision.option !== 'retry' || decision.id !== renewal.approvalId
        || decision.id !== workOrderIssueId(value, job, renewal.attempt) || job.verificationVersion !== 2
        || renewal.attempt !== (job.verifierMigration?.attempt ?? -1) + (correction ? 2 : 1)) throw new Error(exploreText().stale);
      if (deadline <= Date.now()) throw deadlineError();
      await this.#checkLegacy(value, job, active);
    } else if (migrating(job)) {
      const prior = job.verifierMigration;
      if (!prior || prior.attempt + 1 !== job.attempt || job.verificationVersion !== 2
        || decision?.id !== prior.approvalId || decision.option !== 'retry') throw new Error(exploreText().stale);
      await this.#checkLegacy(value, job, active);
    }
    await this.#replaySource(value, job, active);
    let snapshot = await this.#sessionSnapshot(value, job, active);
    const { preview, artifactEvidence, proofs: reportProofs, basis, fingerprint } = snapshot;
    if (renewal) {
      replayRenewals(value, job, snapshot.evidence, fingerprint);
      const stored = progressOf(job);
      if (!stored || (stored.attempt === renewal.attempt ? stored.seal !== renewal.seal : stored.deadline !== deadline))
        throw new Error(exploreText().stale);
    }
    if (retry && (retry.key !== contentKey(value) || job.verificationVersion !== 2 && job.verificationDraft?.basis !== basis
      && job.verificationDraft?.basis !== (await this.#verificationInputs(value, job, active, true)).basis))
      throw new Error(recoveryText().blocked);
    const sameArtifacts = receiptDigest(artifactEvidence.artifacts) === receiptDigest(value.publication?.artifacts ?? []);
    const grouped = job.reviewRule === 3;
    const legacy = grouped ? undefined : review ? beginReview(value, job, snapshot.evidence, fingerprint, sameArtifacts)
      : beginProgress(value, job, snapshot.evidence, fingerprint, deadline, sameArtifacts);
    const expires = legacy?.deadline ?? deadline;
    const timeout = job.receiptRule ? undefined : AbortSignal.timeout(Math.max(0, expires - Date.now()));
    let expected = receiptDigest(job);
    const guard = () => {
      if (timeout && (timeout.aborted || Date.now() >= expires)) throw deadlineError();
      const row = this.#service.current(value.projectRoot)?.jobs.find(entry => entry.id === job.id);
      if (signal.aborted) throw new VerifierHostError(sessionText().canceled);
      if (!active()) throw new VerifierHostError(sessionText().revoked);
      if (!row || expected !== receiptDigest(row) || !snapshot.current()) throw new VerifierHostError(sessionText().changed);
    };
    const commit = (update: (current: DirectDelivery, row: DirectJob) => void) => {
      guard();
      const updated = this.#modify(context, (current, row) => {
        if (expected !== receiptDigest(row)) throw new VerifierHostError(exploreText().stale);
        update(current, row);
      });
      expected = receiptDigest(updated.jobs.find(row => row.id === job.id));
      return updated;
    };
    const refresh = async () => {
      guard();
      const latest = this.#service.current(value.projectRoot)!;
      snapshot = await this.#sessionSnapshot(latest, job, active);
      guard();
      if (snapshot.fingerprint !== fingerprint) throw new VerifierHostError(sessionText().changed);
      if (!grouped) (review ? verifyReview : verifyProgress)(latest, latest.jobs.find(row => row.id === job.id)!, snapshot.evidence, fingerprint);
      return snapshot.evidence;
    };
    const runGroups = async () => {
      try {
        await runReviewTeams({
          value, job, evidence: snapshot.evidence, fingerprint, sameArtifacts, guard, save: commit, refresh,
          run: (session, onStart, teamSignal) => watchJoint(active, cancellation => this.#runRole({
            modelRecovery: this.#jobRecovery(context, AbortSignal.any([signal, cancellation, teamSignal]), expires || undefined, active),
            project: ports.project, runtime: value.runtime, roleId: roleIds.verification, runtimeOptions: ports.runtimeOptions,
            signal: AbortSignal.any([signal, cancellation, teamSignal, ...timeout ? [timeout] : []]),
            prompt: session.prompt, verifierReview: session.verifierReview,
            onStart: ({ turnId }) => {
              onStart(turnId);
              if (job.lease) this.#liveRoleLeases.add(job.lease);
            },
          })),
        });
        guard();
        return reviewOf(this.#service.current(value.projectRoot)!.jobs.find(row => row.id === job.id)!)!;
      } finally {
        if (job.lease) this.#liveRoleLeases.delete(job.lease);
      }
    };
    const state = legacy ?? await runGroups();
    if (outputCorrection(job) && (value.verificationEvidence?.session || value.verificationEvidence?.execution) && state.pending.some(id => !job.verificationRecovery!.report.rows.some(row => row.status === 'missing' && row.id === id)))
      throw new Error(recoveryText().blocked);
    const save = (sent = false, turnId?: string) => commit((current, row) => {
      if (state.version === 3) storeReview(row, state, sent);
      else storeProgress(row, state, sent);
      if (turnId) {
        row.turnId = turnId;
        recordDeliveryActivity(current, 'verification-started', job.id);
      }
    });
    if (state.version === 2) closeUnconfirmed(state);
    if (!grouped) save();
    if (state.version === 3) {
      while (!grouped && !state.summary && !state.stop) {
        let open = true;
        const assertOpen = () => { if (!open) throw new VerifierHostError(exploreText().stale); };
        const session = reviewSession(state, snapshot.evidence, async () => {
          assertOpen();
          const evidence = await refresh();
          assertOpen();
          return evidence;
        }, () => { assertOpen(); save(); }, job.verifierReviewRetry?.previous);
        save(true);
        try {
          await watchJoint(active, cancellation => this.#runRole({
            project: ports.project, runtime: value.runtime, roleId: roleIds.verification, runtimeOptions: ports.runtimeOptions,
            modelRecovery: this.#jobRecovery(context, AbortSignal.any([signal, cancellation, timeout!]), expires, active),
            signal: AbortSignal.any([signal, cancellation, timeout!]), prompt: session.prompt, verifierReview: session.verifierReview,
            onStart: ({ turnId }) => {
              assertOpen();
              session.started(turnId);
              save(true, turnId);
              if (job.lease) this.#liveRoleLeases.add(job.lease);
            },
          }));
        } finally {
          open = false;
          if (job.lease) this.#liveRoleLeases.delete(job.lease);
        }
        if (!session.rotate()) break;
      }
      if (state.stop || !state.summary || state.pending.length) throw new VerifierHostError(sessionText().unfinished);
    } else if (!state.summary) {
      checkVerifierBudget(state);
      const prompt = firstPrompt(value, snapshot.evidence, state, snapshot.joint);
      let open = true;
      const assertOpen = () => { if (!open) throw new VerifierHostError(exploreText().stale); };
      const verifier = verifierExchange(state, async () => {
        assertOpen();
        try {
          const result = await refresh();
          assertOpen();
          return result;
        } catch (error) {
          if (error instanceof VerifierHostError) throw error;
          throw new VerifierHostError(active() ? sessionText().changed : sessionText().revoked);
        }
      }, () => { assertOpen(); save(); });
      save(true);
      try {
        await watchJoint(active, cancellation => this.#runRole({
          project: ports.project, runtime: value.runtime, roleId: roleIds.verification, runtimeOptions: ports.runtimeOptions,
          modelRecovery: this.#jobRecovery(context, AbortSignal.any([signal, cancellation, timeout!]), expires, active),
          signal: AbortSignal.any([signal, cancellation, timeout!]), prompt, verifier,
          onStart: ({ turnId }) => {
            assertOpen();
            save(true, turnId);
            if (job.lease) this.#liveRoleLeases.add(job.lease);
          },
        }));
      } catch (error) {
        if (timeout?.aborted) throw deadlineError();
        if (signal.aborted || error instanceof DirectRoleRunError && error.facts.outcome === 'aborted')
          throw new VerifierHostError(sessionText().canceled);
        if (!active()) throw new VerifierHostError(sessionText().revoked);
        throw error;
      } finally {
        open = false;
        if (job.lease) this.#liveRoleLeases.delete(job.lease);
      }
    }
    await this.#replaySource(value, job, active);
    await refresh();
    if (!state.summary || state.pending.length) throw state.version === 2 ? incompleteError(state) : new VerifierHostError(sessionText().unfinished);
    const latest = this.#service.current(value.projectRoot)!;
    const report = grouped ? verifyReview(latest, latest.jobs.find(row => row.id === job.id)!, snapshot.evidence, fingerprint)
      : snapshot.evidence.report(state.submissions, state.delivered, state.summary);
    if (!report) throw new VerifierHostError(sessionText().unfinished);
    guard();
    this.#done(context, report.summary, (current, row) => {
      if (state.version === 2) storeProgress(row, state);
      else if (!grouped) storeReview(row, state);
      this.#settleReport(current, row, report, criterionFingerprints(reportProofs), preview, artifactEvidence.artifacts);
    });
  }

  #settleReport(current: DirectDelivery, row: DirectJob, report: NonNullable<DirectDelivery['verification']>,
    fingerprints: NonNullable<DirectDelivery['verificationEvidence']>['fingerprints'],
    preview: NonNullable<DirectDelivery['publication']>['snapshot'], artifacts: NonNullable<NonNullable<DirectDelivery['publication']>['artifacts']>) {
    const reportDigest = deliveryVerificationDigest(report, null, artifacts);
    const passed = report.rows.every(row => row.status === 'pass');
    current.verification = report;
    current.verificationEvidence = { contractDigest: current.contract!.digest, fingerprints, rows: report.rows,
      ...report.execution ? { execution: report.execution } : { session: report.session } };
    current.publication = { snapshot: preview, reportDigest, ...(artifacts.length ? { artifacts } : {}),
      digest: directFileDeliveryDigest(current.id, current.contract!.digest, reportDigest, preview) };
    if (verificationFormat(current) !== (row.verificationVersion === 3 ? 'v3' : 'v2')) throw new Error(exploreText().stale);
    recordVerificationFailures(current, row);
    recordDeliveryActivity(current, passed ? 'verification-passed' : 'verification-attention', row.id);
    if (passed) publicationCard(current, row.id);
    else current.approval = verificationQuestion(current, row, false);
  }

  async #publish(context: JobContext): Promise<void> {
    const { value } = context;
    const rules = approvedJoint(value);
    if (!this.#ready(value)) throw new Error(jointText().blocked);
    const audit = value.jobs.find(row => row.kind === 'verification' && row.status === 'done'
      && row.revisionId === value.revisionId && receiptDigest([value.id, row.id, value.publication?.digest]) === value.publication?.decisionId);
    if (!audit) throw new Error(jointText().stale);
    const active = this.#verificationGuard(context);
    unwrap(await this.#files.preflightCommandArtifacts({ projectRoot: value.projectRoot, deliveryId: value.id,
      candidate: value.integrated!.snapshot, artifacts: value.publication?.artifacts ?? [], receipts: candidateCommandArtifactReceipts(value) }, active));
    const snapshot = await this.#replayReport(value, audit, active);
    if (!rules.length) return this.#writeback(context, snapshot.current, snapshot.proofs);
    const rows = ['v2', 'v3'].includes(verificationFormat(value)) ? value.verification!.rows : reusableVerificationRows(value, snapshot.proofs);
    if (!rules.every(rule => rows.some(row => row.id === rule.criterionId && row.status === 'pass'))) throw new Error(jointText().blocked);
    await this.#joint.commit(value, rules, jointProofSources(value), () => this.#writeback(context, snapshot.current, snapshot.proofs));
  }

  async #writeback(context: JobContext, active: () => boolean, proofs: ReturnType<typeof candidateProofs>): Promise<void> {
    const { value, job } = context;
    const { base, integrated, publication, contract, verification, acceptedMissing } = value;
    const signed = value.decisions.find(decision => decision.id === publication?.decisionId && decision.option === 'approve');
    if (!base || !integrated || !publication || !contract || !verification || !signed || integrated.snapshot.id !== verification.candidate
      || publication.reportDigest !== deliveryVerificationDigest(verification, acceptedMissing, publication.artifacts)
      || verification.rows.some(row => row.status === 'defect' || (row.status === 'missing'
        && (acceptedMissing?.candidate !== verification.candidate || !acceptedMissing.ids.includes(row.id))))) {
      throw new Error(mainT("main.directDelivery.formalDeliveryApprovalMissing"));
    }
    assertRequiredArtifacts(value, proofs);
    const artifactPublication = { projectRoot: value.projectRoot, deliveryId: value.id,
      candidate: integrated.snapshot, artifacts: publication.artifacts ?? [], receipts: candidateCommandArtifactReceipts(value) };
    unwrap(await this.#files.preflightCommandArtifacts(artifactPublication, active));
    const receipt = unwrap(await this.#files.publish({ projectRoot: value.projectRoot, deliveryId: value.id,
      baseline: base, candidate: integrated.snapshot, writePaths: contract.value.roles.flatMap(role => [...role.writePaths]),
      snapshot: publication.snapshot, reportSha256: publication.reportDigest, contractSha256: contract.digest,
      approval: { id: signed.id, digest: publication.digest } }, active));
    const artifacts = unwrap(await this.#files.publishCommandArtifacts(artifactPublication, active));
    if (!active()) throw new Error(mainT("main.directDelivery.writebackReceiptGenerated"));
    this.#service.close(value, 'delivered', current => {
      const delivery = current.jobs.find(row => row.id === job.id && row.lease === job.lease && row.status === 'active');
      if (!delivery || current.publication?.decisionId !== signed.id) throw new Error(mainT("main.directDelivery.deliveryApprovalChanged"));
      delivery.status = 'done';
      delete delivery.lease;
      delivery.detail = mainT("main.directDelivery.projectWritebackVerified");
      current.receipt = { digest: receipt.id, summary: acceptedMissing ? mainT("main.directDelivery.deliveredWithUnverified") : mainT("main.directDelivery.deliveredVerified"),
        files: [...receipt.files, ...artifacts] };
    }, publication.digest);
  }
}
