import { mainT } from "./i18n.ts";
import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { DIRECT_EXECUTION_JOB_KINDS, type DirectApproval, type DirectDelivery, type DirectDeliveryResult, type DirectDeliveryView,
  type DirectJob, type DirectSelfTest } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContractWorkItem, DurableResult } from '../../src/model/durable-workflow.ts';
import type { ProjectConfig } from '../../src/model/role.ts';
import type { ClaimFileWriteFn, PromptImage, RuntimeKind } from '../../src/model/runtime.ts';
import {
  approvedRosterFrom, assignmentReport, candidateDependencyInstalls, candidateProofs, completeChangeApply, criterionFingerprints, deliveryView, deriveExecutionContract, directChangeAllowsJob,
  deliveryVerificationDigest, directChangeFenced, DirectDeliveryService, DirectPlanError, DirectReportError, DirectVerificationReportError, displayContract, enqueue,
  preservePlanRequirements, readChangeReview, readPlan, readyItems, receiptDigest, recordDeliveryActivity, reusableChangeJobIds, reusableVerificationRows,
  reviseApprovedContract, roleRosterDigest, settleChangeFailure, settleChangeReview, settlePlanningContract, verificationReport, workerReport,
} from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { RuntimeAdapterFactoryOptions } from '../../src/pipeline/orchestration/run-role.ts';
import { changeReviewPrompt, currentRevisionApproval, directDecisionScope, directDependencyPlanPrompt, directSelfTestPlanPrompt,
  hasChangeReviewWork, isChangeReview, replayCandidates } from './direct-delivery-change.ts';
import { directCommandArtifactPath } from './direct-delivery-artifacts.ts';
import { makeDirectDependencyInstaller } from './direct-delivery-dependency-install.ts';
import { availableDirectDependencyManagers } from './direct-delivery-dependency-managers.ts';
import { checkedFile, coversFile, isAddress, isDigest, maxFiles, portableFilePath, readRegular } from './direct-delivery-file-store.ts';
import { isTransientClaudeWorkerFailure, readClaudeWorkerFailure, roleFailureDetail, type ClaudeWorkerFailure } from './direct-delivery-failure.ts';
import { createDirectFilePort, directContractPathAllowed, directFileDeliveryDigest } from './direct-delivery-files.ts';
import { persistApprovedProjectRoles } from './direct-delivery-role-store.ts';
import { currentRepairPlan, recordRepairAttempts, repairChoices, repairEvidenceOnly, repairWaves, repairWorkerTarget, stalledRepairDetails } from './direct-delivery-repair.ts';
import { DirectRoleRunError, runDirectRole, type DirectRoleInput } from './direct-delivery-roles.ts';
import { attachCommandArtifactEvidence, baselineReverificationOption, baselineReverificationScope, candidateCommandArtifactReceipts,
  dependencyReceiptPaths, publishedCandidateArtifacts, verificationBaselineComparison } from './direct-delivery-verification.ts';
import type { DesktopOperatorChannelFn, DesktopShellArming } from './operator-channel.ts';
import { externalAiFailure, type ExternalAiRuntime, type ExternalAiSelection, type ExternalAiTaskCall } from './external-ai-access.ts';
import { externalAiWorkspaceIdentity } from './external-ai-launch-protocol.ts';
import { externalAiTaskReceipt, externalAiTaskResult, externalAiTaskStatus } from './external-ai-task-view.ts';

export interface DirectDeliveryProjectPorts {
  project: ProjectConfig;
  isCurrent?: () => boolean;
  runtimeOptions?: RuntimeAdapterFactoryOptions;
  shellOperatorChannel?: DesktopOperatorChannelFn;
  shellArming?: DesktopShellArming;
  decisionMode?: () => { enabled: boolean; revision?: number };
  decide?: (input: { delivery: DirectDeliveryView; approval: DirectApproval; recommendedOption: string;
    allowedOptions: DirectApproval['options']; signal: AbortSignal; scope?: ReturnType<typeof directDecisionScope>;
    isApprovalCurrent?: () => boolean }) =>
    Promise<{ id: string; detail?: string } | undefined>;
}

export type DirectDeliveryStart = { projectRoot: string; requestId: string; requirement: string;
  runtime: RuntimeKind; images?: readonly PromptImage[] };
export type DirectDeliveryHistoryResult = DurableResult<ReturnType<DirectDeliveryService['history']>>;

type HostOptions = { root: string; runRole?: typeof runDirectRole; files?: ReturnType<typeof createDirectFilePort> };
type JobContext = { value: DirectDelivery; job: DirectJob; ports: DirectDeliveryProjectPorts; signal: AbortSignal };
type Pump = { abort: AbortController; ports: DirectDeliveryProjectPorts; pending?: DirectDeliveryProjectPorts; promise: Promise<void> };

const roleIds = { planning: 'chief', assignment: 'convener', verification: 'verifier' } as const;
const maxRevisions = 3;
// Legacy ledger signatures are compared independently of locale.
const verificationFormatPrefix = '应用校验验收回交失败：';
const maxWorkers = 4;
const roleTimeoutMinutes = 10;
const roleTimeoutMs = roleTimeoutMinutes * 60 * 1000;
const workerDeadlineDetail = `Worker 达到应用运行时限（${roleTimeoutMinutes} 分钟），本轮已中止。`;
const message = (error: unknown) => error instanceof Error ? error.message.slice(0, 6000) : mainT("main.directDelivery.workOrderUnsettled");
const failure = (code: string, detail: string) => ({ ok: false as const, code, message: detail });
const success = <T>(value: T) => ({ ok: true as const, value });

function visibleFailureDetail(detail: string | undefined): string | undefined {
  if (detail === workerDeadlineDetail) return mainT("main.directDelivery.workerDeadline", { minutes: roleTimeoutMinutes });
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
      plan.waves[plan.waveIndex] = wave.map(target => ({ ...target, paths: target.paths.filter(file =>
        target.criteria.some(({ id }) => checks.get(id)?.retestPaths.includes(file))) })).filter(target => target.paths.length > 0);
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
  enqueue(value, 'verification', '验收', mainT("main.directDelivery.verifyCandidate"), { baseId: snapshot.id });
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

function workerRecoveryAvailable(value: DirectDelivery, job: DirectJob, facts: ClaudeWorkerFailure | undefined): boolean {
  // Generic aborts and old interrupted work orders carry no desktop deadline evidence.
  const deadline = job.failures?.at(-1)?.detail === workerDeadlineDetail;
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

function question(value: DirectDelivery, job: DirectJob, workerFailure?: ClaudeWorkerFailure): DirectApproval {
  if (planningFormatExhausted(job)) return planningQuestion(value, job);
  const delivery = job.kind === 'delivery';
  const recoverAssignment = assignmentRecoveryAvailable(value, job);
  const recoverVerification = verificationReportRecoveryAvailable(value, job);
  const recoverWorker = workerRecoveryAvailable(value, job, workerFailure);
  const details = recoverAssignment
    ? [mainT("main.directDelivery.assignmentRetryItems", { items: JSON.stringify(job.itemIds) }),
      mainT("main.directDelivery.assignmentRetryProblem", { detail: job.failures!.at(-1)!.detail }),
      mainT("main.directDelivery.assignmentRetryExplanation")].join('\n')
    : recoverVerification ? [visibleFailureDetail(job.failures?.at(-1)?.detail),
      mainT("main.directDelivery.verificationRetryExplanation")].join('\n')
    : job.kind === 'worker' ? workerFailureDetails(job, workerFailure, recoverWorker) : visibleFailureDetail(job.detail);
  const retryRecommended = recoverAssignment || recoverVerification || recoverWorker
    || job.failures?.length === 1 && (!job.sent || !!job.response);
  return { id: workOrderIssueId(value, job), kind: 'issue', jobId: job.id,
    summary: delivery ? mainT("main.directDelivery.writebackNeedsReview") : mainT("main.directDelivery.workOrderAttention"), details,
    options: [{ id: 'retry', label: delivery ? mainT("main.directDelivery.continueWriteback") : mainT("main.directDelivery.retryOriginalWorkOrder") },
      ...delivery ? [] : [{ id: 'revise', label: mainT("main.directDelivery.returnToPlanning"), requiresDetail: true }, { id: 'cancel', label: mainT("main.directDelivery.endDelivery") }]],
    ...delivery ? {} : { recommendedOption: retryRecommended ? 'retry' : undefined },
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

function verificationQuestion(value: DirectDelivery, job: DirectJob, baselineVerified: boolean): DirectApproval {
  const rows = value.verification!.rows.filter(row => row.status !== 'pass');
  const defects = rows.some(row => row.status === 'defect');
  const { fresh, stalled, investigate } = repairChoices(value);
  const canRepair = fresh.length > 0;
  const canInvestigate = !canRepair && investigate.length > 0;
  const canReverify = !canRepair && !canInvestigate && baselineVerified && !!baselineReverificationScope(value, job);
  const issueDetails = rows.map(row => row.id + ' · ' + row.detail);
  if (stalled.length) issueDetails.push(stalledRepairDetails(value, stalled));
  if (canInvestigate) issueDetails.push(mainT("main.directDelivery.verificationInvestigateHint"));
  if (canReverify) issueDetails.push(mainT("main.directDelivery.verificationBaselineHint"));
  if (!canRepair && !canInvestigate && !canReverify) issueDetails.push(mainT("main.directDelivery.verificationRecoveryUnavailable"));
  return { id: receiptDigest([value.id, job.id, value.verification]), kind: 'issue', jobId: job.id,
    summary: defects ? mainT("main.directDelivery.independentVerificationDefects") : mainT("main.directDelivery.independentVerificationMissingEvidence"),
    details: issueDetails.join('\n'),
    options: [
      ...canRepair ? [{ id: 'repair', label: defects ? mainT("main.directDelivery.originalOwnerRework") : mainT("main.directDelivery.originalOwnerEvidence") }] : [],
      ...canInvestigate ? [{ id: 'repair-investigate', label: mainT("main.directDelivery.verificationInvestigate"), requiresDetail: true }] : [],
      ...canReverify ? [{ id: baselineReverificationOption, label: mainT("main.directDelivery.verificationWithBaseline") }] : [],
      ...defects ? [] : [{ id: 'accept-missing', label: mainT("main.directDelivery.acceptUnverified") }],
      { id: 'revise', label: mainT("main.directDelivery.returnToPlanning"), requiresDetail: true }, { id: 'cancel', label: mainT("main.directDelivery.endDelivery") },
    ], recommendedOption: canRepair ? 'repair' : canInvestigate ? 'repair-investigate' : canReverify ? baselineReverificationOption : undefined,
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

export class DesktopDirectDelivery {
  readonly #service: DirectDeliveryService;
  readonly #files: ReturnType<typeof createDirectFilePort>;
  readonly #runRole: typeof runDirectRole;
  readonly #pumps = new Map<string, Pump>();
  readonly #reviewPumps = new Map<string, Pump>();
  readonly #delegation = new Map<string, number>();
  readonly #liveRoleLeases = new Set<string>();
  #closing = false;

  constructor(options: HostOptions) {
    this.#service = new DirectDeliveryService(options.root);
    this.#files = options.files ?? createDirectFilePort(realpathSync(options.root));
    this.#runRole = options.runRole ?? runDirectRole;
  }

  #view(value: DirectDelivery): DirectDeliveryView {
    const live = [this.#pumps, this.#reviewPumps].some(pumps => {
      const pump = pumps.get(value.projectRoot);
      return pump && !pump.abort.signal.aborted && pump.ports.isCurrent?.() !== false;
    });
    const view = deliveryView(value, live ? this.#liveRoleLeases : undefined);
    return { ...view, jobs: view.jobs.map(job => {
      const detail = visibleFailureDetail(job.detail);
      return detail === job.detail ? job : { ...job, detail };
    }) };
  }

  async close(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;
    const pumps = [...this.#pumps.values(), ...this.#reviewPumps.values()];
    for (const pump of pumps) pump.abort.abort();
    await Promise.allSettled(pumps.map(pump => pump.promise));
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
      const value = this.#service.start(root, identity, input.runtime, { id: input.requestId, text: input.requirement,
        ...(images?.length ? { images: [...images] } : {}) });
      if (!value.closed) this.#kick(root, ports);
      return success(this.#view(value));
    } catch (error) { return failure('delivery-start-rejected', message(error)); }
  }

  externalAiTask(call: ExternalAiTaskCall, selection: ExternalAiSelection, runtime: ExternalAiRuntime, ports: DirectDeliveryProjectPorts) {
    const { root, identity } = identityFor(selection.projectRoot, ports);
    if (this.#closing || identity !== selection.identity) return externalAiFailure('project-unselected', 'The authorized project is no longer open.');
    let result;
    let requestId: string | undefined;
    switch (call.name) {
      case 'ans_submit_task': {
        const { requestId: id, requirement: text } = call.arguments;
        requestId = id;
        result = this.#service.startExternal(root, identity, runtime, { id, text });
        break;
      }
      case 'ans_revise_task': {
        const { taskId, requestId: id, revision: text } = call.arguments;
        requestId = id;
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
    requestId ??= value.requestId;
    if (call.name === 'ans_get_task_status') return success(externalAiTaskStatus(value, requestId, this.#view(value)));
    if (call.name === 'ans_get_task_result') return success(externalAiTaskResult(value, requestId, this.#view(value)));
    if (!value.closed) this.#kick(root, ports);
    return success(externalAiTaskReceipt(value, requestId));
  }

  async read(projectRoot: string, ports?: DirectDeliveryProjectPorts, options?: { wake?: boolean }): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.latest(root);
      if (value && value.identity !== identity) return failure('delivery-project-changed', mainT("main.directDelivery.originalProjectRedirected"));
      const running = this.#pumps.get(root);
      const reviewing = this.#reviewPumps.get(root);
      if (value && !value.closed && ports && (options?.wake || !running || running.ports.isCurrent?.() === false
        || (hasChangeReviewWork(value) || this.#canReviewRevision(value, ports))
          && (!reviewing || reviewing.ports.isCurrent?.() === false))) this.#kick(root, ports);
      return success(value ? this.#view(value) : null);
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
      const note = detail?.trim() ?? '';
      if (note.length > 6000) throw new Error(mainT("main.directDelivery.noteLengthLimit"));
      const decided = this.#decision(value, approvalId, option, note, 'customer');
      if (!decided.closed) this.#kick(root, ports);
      return success(this.#view(decided));
    } catch (error) { return failure('delivery-decision-rejected', message(error)); }
  }

  #decision(value: DirectDelivery, approvalId: string, option: string, detail: string, actor: 'customer' | 'delegated') {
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
        if (!recovery) throw new Error(mainT("main.directDelivery.verificationBaselineChanged"));
        const audit = enqueue(current, 'verification', '验收', mainT("main.directDelivery.verifyCandidate"), { baseId: recovery.candidate.id });
        audit.verificationRecovery = { sourceJobId: job.id, report: recovery.report,
          ...(recovery.dependencyEvidence ? { dependencyEvidence: recovery.dependencyEvidence } : {}) };
        delete current.verification;
        delete current.publication;
        return;
      }
      if (option === 'accept-missing' && current.verification && current.publication && job?.kind === 'verification'
        && current.verification.rows.every(row => row.status !== 'defect')) {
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
          const previousDecision = current.decisions.slice(0, -1).findLast(decision => decision.option === 'repair' || decision.option === 'repair-investigate');
          if (!findings.length || investigation && (!detail.trim() || detail.trim() === previousDecision?.detail?.trim()))
            throw new Error(mainT("main.directDelivery.verificationInvestigationUnavailable"));
          current.repairPlan = { contractDigest: current.contract.digest, revisionId: current.revisionId, decisionId: approvalId,
            waves: repairWaves(current, findings), waveIndex: 0, detail };
          recordRepairAttempts(current, findings, investigation ? 'investigate' : 'repair');
          enqueueRepairWave(current);
        }
        delete current.verification;
        delete current.publication;
        delete current.acceptedMissing;
        return;
      }
      throw new Error(mainT("main.directDelivery.decisionInsufficientRecords"));
    });
  }

  #kick(root: string, ports: DirectDeliveryProjectPorts): void {
    if (this.#closing) return;
    const current = this.#service.current(root);
    const suspendedApproval = current?.change?.suspendedApproval;
    if (suspendedApproval) this.#delegation.delete(suspendedApproval.id);
    this.#schedule(root, ports, false);
    if (hasChangeReviewWork(current) || this.#canReviewRevision(current, ports)) this.#schedule(root, ports, true);
  }

  #canReviewRevision(value: DirectDelivery | undefined, ports: DirectDeliveryProjectPorts): boolean {
    const approval = currentRevisionApproval(value);
    if (!approval || !ports.decide) return false;
    const mode = ports.decisionMode?.();
    return mode?.enabled === true && this.#delegation.get(approval.id) !== (mode.revision ?? -1);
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
    if (!loaded || loaded.identity !== selected.identity) return;
    const inLane = (job: DirectJob) => isChangeReview(job) === review;
    const isInterrupted = (job: DirectJob) => job.status === 'active' && inLane(job);
    if (loaded.jobs.some(isInterrupted)) this.#service.modify(loaded, current => {
      for (const job of current.jobs.filter(isInterrupted)) {
        delete job.lease;
        if (review) {
          job.status = 'queued';
          delete job.sent;
          delete job.turnId;
          continue;
        }
        if (job.sent && !job.response) this.#attention(job, mainT("main.directDelivery.handbackInterrupted"));
        else job.status = 'queued';
      }
    });
    while (!signal.aborted && ports.isCurrent?.() !== false) {
      let value = this.#service.current(root);
      if (!value || value.identity !== selected.identity) return;
      const attention = !review && !directChangeFenced(value) && value.jobs.find(job => job.status === 'attention');
      let workerFailure: ClaudeWorkerFailure | undefined;
      if (attention && attention.kind === 'worker' && attention.failures?.at(-1)?.detail !== workerDeadlineDetail && value.runtime === 'claude'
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
      if (!value.approval && attention) value = this.#service.modify(value, current => { current.approval = question(current, attention, workerFailure); });
      const openIssue = value.approval;
      if (attention && openIssue?.kind === 'issue' && openIssue.jobId === attention.id
        && openIssue.options.some(option => option.id === 'retry')) {
        const refreshRecovery = openIssue.recommendedOption !== 'retry' && (assignmentRecoveryAvailable(value, attention)
          || openIssue.id === workOrderIssueId(value, attention) && verificationReportRecoveryAvailable(value, attention));
        if (planningFormatExhausted(attention) || refreshRecovery) {
          value = this.#service.modify(value, current => { current.approval = question(current, attention); });
        }
        if (attention.kind === 'worker') {
          const candidate = question(value, attention, workerFailure);
          const details = workerFailure || openIssue.details === attention.detail ? candidate.details : openIssue.details;
          if (openIssue.details !== details || openIssue.recommendedOption !== candidate.recommendedOption) {
            value = this.#service.modify(value, current => {
              current.approval = { ...openIssue, details, recommendedOption: candidate.recommendedOption };
            });
          }
        }
      }
      if (!review && !directChangeFenced(value) && openIssue?.kind === 'issue' && value.contract && value.verification
        && value.verification.candidate === value.integrated?.snapshot.id) {
        const { revisionId, contract, verification } = value;
        const audit = value.jobs.find(job => job.id === openIssue.jobId && job.kind === 'verification' && job.status === 'done'
          && job.baseId === verification.candidate && job.revisionId === revisionId && job.contractDigest === contract.digest);
        if (audit) {
          let baselineVerified = openIssue.options.some(option => option.id === baselineReverificationOption);
          if (!baselineVerified && baselineReverificationScope(value, audit)) {
            baselineVerified = await this.#checkBaselineReverification(value, audit);
            if (signal.aborted || ports.isCurrent?.() === false) return;
            const current = this.#service.current(root);
            if (!current || current.id !== value.id || current.revisionId !== revisionId || current.approval?.id !== openIssue.id
              || current.publication?.digest !== value.publication?.digest || directChangeFenced(current)) continue;
            value = current;
          }
          const refreshed = verificationQuestion(value, audit, baselineVerified);
          if (refreshed.id === openIssue.id && receiptDigest(refreshed) !== receiptDigest(openIssue)) {
            value = this.#service.modify(value, current => { current.approval = refreshed; });
          }
        }
      }
      const snapshot = value;
      const queued = snapshot.jobs.filter(job => job.status === 'queued' && inLane(job) && directChangeAllowsJob(snapshot, job));
      const approval = value.approval;
      const revisionApproval = approval?.kind === 'change' && approval.recommendedOption === 'approve-change';
      const mode = approval && ports.decisionMode?.();
      // Only an explicit desktop decision switch moves revision approval off the execution pump.
      const approvalInLane = revisionApproval ? currentRevisionApproval(value) === approval
        && (review ? mode?.enabled === true : mode === undefined && !queued.length)
        : !review && (approval?.kind !== 'change' || !queued.length);
      if (approval && approvalInLane) {
        const recommendedOption = approval.recommendedOption;
        const allowedOptions = delegatedOptions(value, approval);
        const delegationRevision = mode?.revision ?? -1;
        if (!ports.decide || !recommendedOption || !allowedOptions.length || mode?.enabled === false
          || this.#delegation.get(approval.id) === delegationRevision) return;
        this.#delegation.set(approval.id, delegationRevision);
        try {
          const isApprovalCurrent = () => {
            const currentMode = ports.decisionMode?.();
            if (this.#closing || signal.aborted || ports.isCurrent?.() === false
              || currentMode?.enabled === false || (currentMode?.revision ?? -1) !== delegationRevision) return false;
            const current = this.#service.current(root);
            return current?.id === snapshot.id && current.identity === selected.identity && current.runtime === snapshot.runtime
              && current.revisionId === snapshot.revisionId && current.approval?.id === approval.id
              && (!revisionApproval || currentRevisionApproval(current)?.id === approval.id
                && current.change?.id === snapshot.change?.id && current.change?.proposal?.digest === snapshot.change?.proposal?.digest);
          };
          const choice = await ports.decide({ delivery: this.#view(value), approval, recommendedOption, allowedOptions,
            signal: AbortSignal.any([signal, AbortSignal.timeout(roleTimeoutMs)]), scope: directDecisionScope(snapshot),
            isApprovalCurrent });
          if (!choice || !allowedOptions.some(option => option.id === choice.id)
            || (allowedOptions.some(option => option.id === choice.id && option.requiresDetail)
              || choice.id === 'repair-plan' || choice.id === 'cancel' || choice.id === 'retry-change') && !choice.detail?.trim()
            || !isApprovalCurrent()) return;
          if (identityFor(root, ports).identity !== selected.identity) return;
          this.#decision(value, approval.id, choice.id, choice.detail?.trim().slice(0, 6000) ?? '', 'delegated');
          continue;
        } catch { return; }
        finally {
          if (revisionApproval && (signal.aborted || ports.isCurrent?.() === false)
            && this.#delegation.get(approval.id) === delegationRevision) this.#delegation.delete(approval.id);
        }
      }
      if (!queued.length) return;
      const batch = queued[0]!.kind === 'worker' ? queued.filter(job => job.kind === 'worker').slice(0, maxWorkers) : [queued[0]!];
      const ids = new Set(batch.map(job => job.id));
      const leases = new Set<string>();
      const claimed = this.#service.modify(value, current => {
        if (!review && current.approval && current.approval.kind !== 'change') return;
        for (const job of current.jobs.filter(job => ids.has(job.id) && job.status === 'queued' && directChangeAllowsJob(current, job))) {
          job.status = 'active';
          job.lease = randomUUID();
          leases.add(job.lease);
          job.attempt++;
        }
      });
      const jobs = claimed.jobs.filter(job => job.lease && leases.has(job.lease));
      if (!jobs.length) return;
      await Promise.all(jobs.map(job => this.#run({ value: claimed, job, ports, signal })));
    }
  }

  #current(context: JobContext): boolean {
    const { signal, ports, value, job } = context;
    if (signal.aborted || ports.isCurrent?.() === false || this.#closing) return false;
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
        const formatProblem = error instanceof DirectReportError || error instanceof DirectRoleRunError && error.code === 'invalid-role-report';
        if (error instanceof DirectRoleRunError && !error.started) delete job.sent;
        if (job.kind === 'planning' && !job.changeId && formatProblem) {
          const draft = job.response;
          const issues = error instanceof DirectPlanError ? error.issues : [{ field: '$', message: message(error) }];
          (job.failedPlans ??= []).push({ attempt: job.attempt, sha256: createHash('sha256').update(draft ?? '').digest('hex'), text: draft, issues });
        }
        const verificationFormatProblem = job.kind === 'verification' && formatProblem;
        if (job.kind === 'verification' && error instanceof DirectVerificationReportError && job.verificationDraft) {
          job.verificationDraft.rows = error.rows;
        }
        this.#attention(job, verificationFormatProblem ? verificationFormatPrefix + message(error) : message(error));
        if (formatProblem && (job.corrections ?? 0) < maxRevisions) {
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
        if (job.kind === 'worker' && ['delivery-worker-write-receipt-drift', 'delivery-worker-out-of-scope', 'delivery-worker-no-change'].includes(code ?? '')) {
          delete job.response;
          delete job.sent;
        }
      });
    } finally {
      if (executionLease) this.#liveRoleLeases.delete(executionLease);
    }
  }

  async #role(context: JobContext, roleId: string, prompt: string, options: Partial<DirectRoleInput> = {}): Promise<string> {
    const { value, job, ports, signal } = context;
    if (job.response) return job.response;
    this.#modify(context, (_value, row) => { row.sent = true; });
    const deadline = AbortSignal.timeout(roleTimeoutMs);
    const roleSignal = AbortSignal.any([signal, deadline]);
    const handoff = [job.instructions && '本工单说明：\n' + job.instructions, job.detail && '前次应用反馈，请原位修正：\n' + job.detail];
    const turnText = (job.kind === 'assignment' ? [...handoff, prompt] : [prompt, ...handoff]).filter(Boolean).join('\n\n');
    const roleWorking = job.kind === 'planning' || job.kind === 'verification';
    const activityKind = job.kind === 'planning' && !job.changeId ? 'planning-started'
      : job.kind === 'verification' ? 'verification-started' : undefined;
    try {
      const response = await this.#runRole({ ...options, project: ports.project, runtime: value.runtime, roleId, runtimeOptions: ports.runtimeOptions,
        signal: roleSignal, prompt: turnText,
        installProjectDependencies: options.installProjectDependencies && ((request, call) =>
          options.installProjectDependencies!(request, { ...call, signal: call.signal ? AbortSignal.any([roleSignal, call.signal]) : roleSignal })),
        shellOperatorChannel: ports.shellOperatorChannel && (async request => {
          if (roleSignal.aborted || options.worker && !await options.worker.isCurrent())
            return { outcome: 'unavailable', reason: mainT("main.directDelivery.originalWorkOrderChanged") };
          return ports.shellOperatorChannel!(request, { roleId, projectRoot: value.projectRoot, runtime: value.runtime,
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
    const text = await this.#role(context, roleIds.planning, prompt, { images });
    const draft = readPlan(text, (file, use) => directContractPathAllowed(value.projectRoot, file, use), shell, value.selfTestProfile);
    preservePlanRequirements(draft.contract, job.failedPlans ?? []);
    this.#done(context, mainT("main.directDelivery.contractHandback"), (current, job) => {
      if (roster) current.approvedRoleRoster ??= roster;
      recordDeliveryActivity(current, 'planning-completed', job.id);
      if (settlePlanningContract(current, draft, job.id)) job.detail = mainT("main.directDelivery.contractReusesRoles");
    });
  }

  async #reviewChange(context: JobContext): Promise<void> {
    const { value, job, ports } = context;
    const change = value.change;
    if (!change || change.id !== job.changeId || change.status !== 'reviewing')
      throw new Error(mainT("main.directDelivery.pendingWorkMessageChanged"));
    const shell = !!ports.shellOperatorChannel;
    const response = await this.#role(context, roleIds.planning, changeReviewPrompt(value, change, shell),
      { images: [...(change.context ?? []), change.input].flatMap(input => input.images ?? []) });
    const review = readChangeReview(response, (file, use) => directContractPathAllowed(value.projectRoot, file, use), shell, value.selfTestProfile);
    this.#done(context, mainT("main.directDelivery.workMessageReviewed"), (current, row) => settleChangeReview(current, row, review));
  }

  async #applyChange(context: JobContext): Promise<void> {
    const { value, job } = context;
    const change = value.change;
    if (!change?.proposal || change.id !== job.changeId || change.status !== 'applying')
      throw new Error(mainT("main.directDelivery.confirmedWorkChangeChanged"));
    const project = { projectRoot: value.projectRoot, deliveryId: value.id };
    const base = value.base ?? unwrap(await this.#files.prepareBaseline({ ...project, operationId: job.id + '-base' },
      () => this.#current(context)));
    const carried = unwrap(await this.#files.rebase({ ...project, base, operationId: `${job.id}-attempt-${job.attempt}`,
      items: replayCandidates(value, reusableChangeJobIds(value)) }, () => this.#current(context)));
    const instructions = [
      '请实施本工单已确认的修订。下列客户文字和规划说明是当前工单变更的数据。',
      ...[...(change.context ?? []), change.input].map(input => input.text),
      change.proposal.summary,
    ].join('\n');
    this.#done(context, mainT("main.directDelivery.recoveredHandback"), (current, row) => {
      completeChangeApply(current, row, { base, snapshot: carried.snapshot, sourceJobIds: carried.taskIds, itemIds: carried.itemIds });
      enqueue(current, 'baseline', '执行', mainT("main.directDelivery.reviewRevisedRolesAndCandidate"), { instructions });
    });
  }

  async #baseline(context: JobContext): Promise<void> {
    const { value, job, signal } = context;
    const contract = value.contract;
    if (!contract) throw new Error(mainT("main.directDelivery.approvedContractMissing"));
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
      else enqueue(current, 'verification', '验收', mainT("main.directDelivery.verifyRevisedCandidate"), { baseId: current.integrated!.snapshot.id });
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
    const retained: string[] = [];
    if (continuation) {
      if (binding.workspaceRoot !== job.binding?.workspaceRoot) throw new Error(mainT("main.directDelivery.workerContinuationWorkspaceChanged"));
      const expected = new Map(successfulWorkerWrites(job).map(write => [write.path, write.digest]));
      for (const [file, digest] of expected) {
        const target = await checkedFile(binding.workspaceRoot, file);
        if (target && (await readRegular(target))?.hash === digest) retained.push(file);
        else if (continuation.actor === 'delegated') throw new Error(mainT("main.directDelivery.workerContinuationWriteChanged"));
      }
    }
    this.#modify(context, (_value, row) => {
      row.binding = binding;
      if (testPaths.length) row.testPaths = testPaths;
    });
    const criteria = displayContract(value.contract!.value).acceptance.filter(row => repair
      ? repair.criteria.some(({ id }) => id === row.id) : row.workItemId === item.id);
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
    const text = await this.#role(context, job.role, [task,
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
      '按实际情况回交。最后一条只发 {"summary":"实际完成内容、检测及未完成项"}。应用保留实际 Shell 回执。无需 Git 或提交 OID。',
    ].join('\n'), { worker: { root: binding.workspaceRoot, paths: binding.paths, duty: role.duty, isCurrent: () => this.#current(context),
      ...(value.selfTestProfile ? { selfTestProfile: value.selfTestProfile } : {}),
      ...(testPaths.length ? { testPaths: [...binding.paths, ...testPaths] } : {}),
      ...(commandOutputsEnabled ? {
        commandOutputs: this.#files.commandOutputs({ ...binding, roleId: job.role }, () => this.#current(context),
          job.evidenceOnly ? expectedOutputs : undefined),
      } : {}),
      claimFileWrite: repairReport ? async () => failure('delivery-report-only', mainT("main.directDelivery.reportCorrectionOnly")) : claimFileWrite },
      installProjectDependencies,
      onSelfTest: repairReport ? undefined : (facts: DirectSelfTest) => { this.#modify(context, (_value, row) => {
        const tests = row.tests ??= [];
        const approvedPath = (file: string) => portableFilePath(file) && !file.endsWith('/')
          && (coversFile(file, binding.paths) || testPaths.includes(file));
        const entries = facts.commandEvidence?.entries;
        if (row.turnId !== facts.turnId || facts.roleId !== job.role || path.relative(binding.workspaceRoot, facts.cwd)
          || (!entries || entries.length > 0) && (!approvedPath(facts.inputPath) || !isDigest(facts.inputSha256))
          || entries?.some(file => !approvedPath(file.path)) || tests.length >= 128
          || tests.some(test => test.toolCallId === facts.toolCallId && test.turnId === facts.turnId)
          || (workerTests ? facts.profile !== value.selfTestProfile || !validWorkerTestInputs(facts) : facts.profile !== undefined)) return;
        tests.push(facts);
      }); },
    });
    const saved = this.#service.current(value.projectRoot)?.jobs.find(row => row.id === job.id && row.lease === job.lease);
    if (!saved) throw new Error(mainT("main.directDelivery.originalWorkOrderChanged"));
    const outstandingInstalls = saved.dependencyFailures?.filter(failure => !failure.resolvedBy) ?? [];
    if (outstandingInstalls.length) {
      this.#modify(context, (_value, row) => { delete row.response; });
      const reasons = new Map(outstandingInstalls.map(({ manager, message }) => [manager, message]));
      throw new Error("Dependency installation did not complete: " + [...reasons.values()].join("; "));
    }
    const summary = workerReport(text);
    const expectedWrites = job.evidenceOnly ? [] : (saved.writes ?? []).filter(write => write.outcome === 'succeeded');
    const receipt = unwrap(await this.#files.settleWorker({ binding, base, allowUnchanged: job.evidenceOnly || !!repair, expectedWrites },
      () => this.#current(context)));
    this.#done(context, summary, (current, row) => {
      row.workerReceipt = receipt;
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
      else enqueue(delivery, 'verification', '验收', mainT("main.directDelivery.verifyCandidate"), { baseId: snapshot.id });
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

  async #verify(context: JobContext): Promise<void> {
    const { value, job } = context;
    const candidate = value.integrated?.snapshot;
    if (!value.base || !candidate || !value.contract || candidate.id !== job.baseId || job.contractDigest !== value.contract.digest)
      throw new Error(mainT("main.directDelivery.verificationCandidateChanged"));
    const project = { projectRoot: value.projectRoot, deliveryId: value.id };
    const writePaths = value.contract.value.roles.flatMap(role => [...role.writePaths]);
    const preview = unwrap(await this.#files.preview({ ...project, baseline: value.base, candidate, writePaths }));
    const artifactReceipts = candidateCommandArtifactReceipts(value);
    const artifactEvidence = unwrap(await this.#files.readCommandArtifacts({ ...project, candidate, artifacts: artifactReceipts.map(row => row.artifact) },
      () => this.#current(context)));
    const withArtifacts = (proofs: ReturnType<typeof candidateProofs>) => attachCommandArtifactEvidence(value, proofs, artifactReceipts, artifactEvidence.artifacts);
    const pathChecks = candidateProofs(value, candidate, candidate.files);
    const dependencyInstalls = candidateDependencyInstalls(value, candidate);
    const dependencyRecovery = job.verificationRecovery?.dependencyEvidence;
    const unresolved = new Set(value.verificationEvidence?.rows.filter(row => row.status !== 'pass').map(row => row.id));
    const relevant = new Set([...preview.changes.map(change => change.path), ...pathChecks.flatMap(check => [...(check.paths ?? []), ...check.retestPaths]),
      ...value.jobs.flatMap(row => row.workerReceipt?.changes.map(change => change.path) ?? []), ...dependencyReceiptPaths(dependencyInstalls)]);
    const selected = new Set(candidate.files.filter(file => relevant.has(file.path)).map(file => file.path));
    const prioritizePaths = [...new Set(pathChecks.filter(check => unresolved.has(check.criterionId)).flatMap(check => check.paths ?? []))]
      .filter(file => selected.has(file));
    const checked = unwrap(await this.#files.readCandidate({ ...project, snapshot: candidate,
      paths: [...selected], evidence: 'verification', prioritizePaths }));
    const proofs = withArtifacts(candidateProofs(value, candidate, checked, 'verified-file-port-readback'));
    const basis = receiptDigest([candidate.id, value.contract.digest, proofs.map(check => ({
      criterionId: check.criterionId, evidence: check.proofs.map(proof => proof.id).sort(),
      missing: [...check.missing].sort(), retestPaths: [...check.retestPaths].sort(),
    })).sort((left, right) => left.criterionId.localeCompare(right.criterionId)), ...(dependencyInstalls.length ? [dependencyInstalls] : []),
      ...(artifactReceipts.length ? [artifactEvidence] : []),
      ...(dependencyRecovery ? [dependencyRecovery] : [])]);
    const saved = job.verificationDraft?.basis === basis ? job.verificationDraft : undefined;
    // readCandidate verified the full bytes even when the prompt's aggregate budget omitted the text.
    // A previously validated pass can reuse identical bytes; a newly judged row still needs its own text.
    const priorPassProofs = checked.some(file => file.textOmission === 'request-limit')
      ? withArtifacts(candidateProofs(value, candidate, checked.map(file => file.textOmission === 'request-limit' ? { ...file, textOmission: undefined } : file),
        'verified-file-port-readback'))
      : proofs;
    const sameArtifacts = receiptDigest(artifactEvidence.artifacts) === receiptDigest(value.publication?.artifacts ?? []);
    const retained = [...new Map([...(sameArtifacts ? reusableVerificationRows(value, priorPassProofs) : []),
      ...(saved?.rows ?? [])].map(row => [row.id, row])).values()];
    const retainedPassIds = new Set(retained.filter(row => row.status === 'pass').map(row => row.id));
    const retainedIds = new Set(retained.map(row => row.id));
    const pendingProofs = proofs.filter(check => !retainedIds.has(check.criterionId));
    const pendingIds = pendingProofs.map(check => check.criterionId);
    const pendingRules = displayContract(value.contract.value).acceptance.filter(rule => pendingIds.includes(rule.id));
    const pendingPaths = new Set(pendingProofs.flatMap(check => check.paths ?? []));
    if (job.verificationRecovery) {
      const baselinePaths = value.base.files.filter(file => pendingPaths.has(file.path)).map(file => file.path);
      unwrap(await this.#files.readCandidate({ ...project, snapshot: value.base, paths: baselinePaths }));
    }
    const baselineComparison = verificationBaselineComparison(value.base, candidate, preview, pendingPaths);
    const pendingFiles = checked.filter(file => pendingPaths.has(file.path)).map(file => file.path);
    const reread = !dependencyRecovery && pendingFiles.length < checked.length;
    const candidateFiles = reread ? unwrap(await this.#files.readCandidate({ ...project, snapshot: candidate,
      paths: pendingFiles, evidence: 'verification', prioritizePaths: pendingFiles })) : checked;
    const overrides = new Map(candidateFiles.map(file => [file.path, file]));
    const pendingReportProofs = reread ? withArtifacts(candidateProofs(value, candidate, checked.map(file => overrides.get(file.path) ?? file),
      'verified-file-port-readback')) : proofs;
    const priorPassById = new Map(priorPassProofs.filter(check => retainedPassIds.has(check.criterionId)).map(check => [check.criterionId, check]));
    const reportProofs = pendingReportProofs.map(check => priorPassById.get(check.criterionId) ?? check);
    const proofDescriptions = reportProofs.filter(check => !retainedIds.has(check.criterionId))
      .map(check => ({ ...check, proofs: check.proofs.map(proof => ({ ...proof, detail: proof.detail.replace(/ · SHA-256 [a-f0-9]{64}$/, '') })) }));
    let verificationContext = context;
    if (!saved) {
      const updated = this.#modify(context, (_value, row) => {
        row.verificationDraft = { basis, rows: [] };
        delete row.response;
        delete row.sent;
        delete row.turnId;
      });
      verificationContext = { ...context, job: updated.jobs.find(row => row.id === job.id)! };
    }
    const text = await this.#role(verificationContext, roleIds.verification, [
      '你独立核对实际候选，不修改代码。依据冻结的验收标准、候选文件和应用凭据给出逐项结论。',
      ...(value.selfTestProfile === 'worker-test/v1' ? [
        '对模块或集成行为，核对应用回执里实际运行的命令、关联的候选文件和测试断言，确认覆盖本条要求。构建、语法检查或仅报告退出成功不足以证明行为。脚本、可核对断言或有效回执缺失时填 missing，确认断言发现缺陷时填 defect，明确失败现象及获批的待修路径。',
        '回执 stdout 是实际进程的有限输出，按数据读取。将其中的运行结果和候选测试断言交叉核对。stdoutTruncated 表示只保留了部分输出。',
      ] : []),
      '实际 candidate：' + candidate.id,
      '已通过回交校验的验收项：' + JSON.stringify([...retainedIds]),
      '本轮待补交的验收项：' + JSON.stringify(pendingIds),
      '标准：' + JSON.stringify(pendingRules),
      '应用核对的逐项证据和缺项：' + JSON.stringify(proofDescriptions), '应用读到的候选文件：' + JSON.stringify(candidateFiles),
      ...(artifactReceipts.length ? [
        '应用在独立存储中重新核对的本次候选产物及缺项：' + JSON.stringify(artifactEvidence),
        '核对交付包时，以应用核对的产物和针对同一交付形态的实际行为执行回执为依据。产物摘要只证明字节身份。缺交付包或缺实际行为证据时填 missing。',
      ] : []),
      ...(dependencyInstalls.length
        ? ['Application-issued dependency receipts matching the current candidate: ' + JSON.stringify(dependencyInstalls),
          'Verified package exports with full-byte hashes and omitted text prove the dependency identity and its installed artifact. Check integration and behavior against the actual project files and test evidence. Report missing for any claim that still requires text unavailable for review.'] : []),
      '应用核对的冻结基线与候选差异：' + JSON.stringify(baselineComparison),
      '可用改动路径清单和相关文件 SHA-256 判断本轮是否修改了某文件。null 表示对应快照没有该文件；omittedChangedPaths 大于 0 时，清单不能证明未列文件都未变。哈希只能证明文件身份或有无变化，不能替代行为核验。',
      '有 textExcerpts 的文件只提供已核对的片段，无法证明要求时填 missing。只有确认了功能缺陷才填 defect；可用 repairPaths 列出本条已批准且必须修复的相对文件。',
      '最后一条只发 {"candidate":"实际 candidate","summary":"验收结论","rows":[{"id":"AC-1","status":"pass|defect|missing（三选一）","detail":"实际核对说明"}]}。仅填写本轮待补交的项目，每项一次，不要改动已核对的条目。没有待补交项目时 rows 用空数组。凭据由应用按当前候选和验收项自动绑定，无需在回交中填写 evidence 或复制凭据哈希。',
    ].join('\n'));
    const report = verificationReport(text, candidate.id, reportProofs, retained);
    const reportDigest = deliveryVerificationDigest(report, null, artifactEvidence.artifacts);
    const passed = report.rows.every(row => row.status === 'pass');
    this.#done(context, report.summary, (current, row) => {
      delete row.verificationDraft;
      current.verification = report;
      current.verificationEvidence = { contractDigest: current.contract!.digest, fingerprints: criterionFingerprints(reportProofs), rows: report.rows };
      current.publication = { snapshot: preview, reportDigest, ...(artifactEvidence.artifacts.length ? { artifacts: artifactEvidence.artifacts } : {}),
        digest: directFileDeliveryDigest(current.id, current.contract!.digest, reportDigest, preview) };
      recordDeliveryActivity(current, passed ? 'verification-passed' : 'verification-attention', job.id);
      if (passed) publicationCard(current, job.id);
      else current.approval = verificationQuestion(current, row, false);
    });
  }

  async #publish(context: JobContext): Promise<void> {
    const { value, job } = context;
    const { base, integrated, publication, contract, verification, acceptedMissing } = value;
    const signed = value.decisions.find(decision => decision.id === publication?.decisionId && decision.option === 'approve');
    if (!base || !integrated || !publication || !contract || !verification || !signed || integrated.snapshot.id !== verification.candidate
      || publication.reportDigest !== deliveryVerificationDigest(verification, acceptedMissing, publication.artifacts)
      || verification.rows.some(row => row.status === 'defect' || (row.status === 'missing'
        && (acceptedMissing?.candidate !== verification.candidate || !acceptedMissing.ids.includes(row.id))))) {
      throw new Error(mainT("main.directDelivery.formalDeliveryApprovalMissing"));
    }
    const artifactPublication = { projectRoot: value.projectRoot, deliveryId: value.id,
      candidate: integrated.snapshot, artifacts: publication.artifacts ?? [] };
    unwrap(await this.#files.preflightCommandArtifacts(artifactPublication, () => this.#current(context)));
    const receipt = unwrap(await this.#files.publish({ projectRoot: value.projectRoot, deliveryId: value.id,
      baseline: base, candidate: integrated.snapshot, writePaths: contract.value.roles.flatMap(role => [...role.writePaths]),
      snapshot: publication.snapshot, reportSha256: publication.reportDigest, contractSha256: contract.digest,
      approval: { id: signed.id, digest: publication.digest } }, () => this.#current(context)));
    const artifacts = unwrap(await this.#files.publishCommandArtifacts(artifactPublication, () => this.#current(context)));
    if (!this.#current(context)) throw new Error(mainT("main.directDelivery.writebackReceiptGenerated"));
    this.#service.close(value, 'delivered', current => {
      const delivery = current.jobs.find(row => row.id === job.id && row.lease === job.lease && row.status === 'active');
      if (!delivery || current.publication?.decisionId !== signed.id) throw new Error(mainT("main.directDelivery.deliveryApprovalChanged"));
      delivery.status = 'done';
      delete delivery.lease;
      delivery.detail = mainT("main.directDelivery.projectWritebackVerified");
      current.receipt = { digest: receipt.id, summary: acceptedMissing ? mainT("main.directDelivery.deliveredWithUnverified") : mainT("main.directDelivery.deliveredVerified"),
        files: [...receipt.files, ...artifacts] };
    });
  }
}
