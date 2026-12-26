import { randomUUID } from 'node:crypto';
import { DIRECT_EXECUTION_JOB_KINDS, type DirectApproval, type DirectDelivery, type DirectDeliveryActivity, type DirectDeliveryPlanning, type DirectDeliveryView,
  type DirectInput, type DirectJob, type DirectReviewOffer, type DirectRoleRoster, type DirectSessionSubmission, type DirectVerification } from '../../model/direct-delivery.ts';
import type { DirectExecutionProgress, DirectPlanningRound, DirectReviewProgress } from '../../model/direct-delivery.ts';
import type { VerifierSessionBinding, VerifierToolName } from '../../model/runtime.ts';
import { isRuntimeModelFailure } from '../../model/runtime.ts';
import { stableJson } from '../../provider/durable-workflow/public.ts';
import type { DurableExecutionContractWorkItem } from '../../model/durable-workflow.ts';
import type { RuntimeKind } from '../../common/shared/runtime-shared.ts';
import { createDirectDeliveryLedger, DirectDeliveryLedgerError, type DirectDeliveryLedger } from '../../provider/direct-delivery/public.ts';
import { alignTaskRoles, applyRosterChanges, approvedRosterFrom, reusesApprovedRoles, rosterChangeDetails } from './role-roster.ts';
import { consistentVersions, deliveryVerificationDigest, enqueue, executionReport, executionSeal, idHistoryDigest, idHistoryMatches, receiptDigest, reviewProgressValid,
  ackHistoryDigest, aggregateReview, bindingHistoryDigest, clockUpdateAllowed, groupedContract, legacyBudgetStop,
  feedbackHistoryDigest, feedbackStop, lostLookup, matchingRecount, receiptHistoryDigest, recountDigest, timelyFailure,
  reviewState, reviewTeams, safeReviewStop, verificationFormat } from './job-state.ts';
import { deriveExecutionContract } from '../durable-workflow/execution-contract.ts';
import { admitChangeInput, changeView, decideChange, directChangeFenced } from './midrun-change.ts';
import { executionRows, reviewTeamReport } from './reports.ts';

export { deliveryVerificationDigest, enqueue, receiptDigest, reviewProgressValid, verificationFormat } from './job-state.ts';
export { readPlan, readChangeReview, sessionVerificationReport, candidateProofs, workerEvidence, workerReport, type DirectCriterionProof } from './reports.ts';

export const roleRosterDigest = (roster: DirectRoleRoster): string => receiptDigest(roster.roles);

function appendActivity(activity: DirectDeliveryActivity[], id: string, kind: DirectDeliveryActivity['kind'], role?: string): void {
  if (!activity.some(row => row.id === id)) activity.push({ id, kind, ...(role === undefined ? {} : { role }) });
}

function approvalActivity(activity: DirectDeliveryActivity[], approval: Pick<DirectApproval, 'id' | 'kind'>): void {
  const kind = approval.kind === 'contract' ? 'contract-approval' : approval.kind === 'delivery' ? 'delivery-approval' : 'issue';
  appendActivity(activity, approval.id, kind);
}

function decisionActivity(activity: DirectDeliveryActivity[], decision: DirectDelivery['decisions'][number]): void {
  appendActivity(activity, `${decision.id}:decision`, `decision-${decision.actor}`);
}

function closedActivity(value: DirectDelivery, activity: DirectDeliveryActivity[]): void {
  if (value.closed === 'delivered' && value.receipt) appendActivity(activity, value.receipt.digest, 'delivered');
  if (value.closed === 'canceled') appendActivity(activity, receiptDigest([value.id, 'closed']), 'closed');
}

/** Older ledgers have no timeline. Reproduce only the milestones backed by a decision or receipt. */
function knownLegacyActivity(value: DirectDelivery): DirectDeliveryActivity[] {
  const activity: DirectDeliveryActivity[] = [];
  const addReceipts = () => {
    for (const job of value.jobs) if (job.kind === 'worker' && job.workerReceipt) {
      appendActivity(activity, receiptDigest([value.id, 'worker-reported', job.id]), 'worker-reported', job.role);
    }
  };
  for (const decision of value.decisions) {
    if (decision.id === value.contract?.decisionId) approvalActivity(activity, { id: decision.id, kind: 'contract' });
    if (decision.id === value.publication?.decisionId) {
      addReceipts();
      approvalActivity(activity, { id: decision.id, kind: 'delivery' });
    }
    decisionActivity(activity, decision);
  }
  addReceipts();
  if (value.approval) approvalActivity(activity, value.approval);
  closedActivity(value, activity);
  return activity;
}

export function recordDeliveryActivity(value: DirectDelivery, kind: DirectDeliveryActivity['kind'], key: string, role?: string): void {
  const activity = value.activity ??= knownLegacyActivity(value);
  appendActivity(activity, receiptDigest([value.id, kind, key]), kind, role);
}

function verifiedCandidate(value: DirectDelivery): DirectDeliveryView['verification'] {
  if (verificationFormat(value) === 'invalid') return;
  const { contract, integrated, publication, verification } = value;
  if (!contract || !verification || !publication || verification.candidate !== integrated?.snapshot.id || verification.candidate !== publication.snapshot.candidateId
    || publication.reportDigest !== deliveryVerificationDigest(verification, value.acceptedMissing, publication.artifacts)) return;
  return verificationView(value, contract, verification, value.acceptedMissing);
}

function verificationView(value: DirectDelivery, contract: NonNullable<DirectDelivery['contract']>, verification: DirectVerification,
  waiver?: DirectDelivery['acceptedMissing']): DirectDeliveryView['verification'] {
  const requirements = new Map(contract.value.acceptance.map(row => [row.id, row.behavior]));
  if (verification.rows.length !== requirements.size || new Set(verification.rows.map(row => row.id)).size !== requirements.size
    || verification.rows.some(row => !requirements.has(row.id))) return;
  const acceptedMissing = waiver?.candidate === verification.candidate && value.decisions.some(decision =>
    decision.id === waiver.approvalId && decision.actor === 'customer' && decision.option === 'accept-missing') ? waiver.ids : [];
  return { candidate: verification.candidate, summary: verification.summary,
    ...(value.flowVersion && { judge: verification.execution ? 'convener' : 'verifier' }),
    rows: verification.rows.map(({ id, status, detail }) => ({ id, behavior: requirements.get(id)!, status, detail,
      ...(status === 'missing' && acceptedMissing.includes(id) ? { acceptedMissing: true as const } : {}) })) };
}

type RevisionInput = (revisionId: string | undefined) => string | null | undefined;

function chatVerification(value: DirectDelivery, current: DirectDeliveryView['verification'], revisionInput: RevisionInput):
  NonNullable<DirectDeliveryView['chatVerification']> {
  const superseded = value.superseded ?? [];
  const revisions = value.jobs.map(job => job.revisionId).filter((id, index, all) => index === 0 || id !== all[index - 1]);
  // Both ways of superseding a contract append an archive and then begin a new job revision.
  // A complete job timeline can disambiguate identical candidates and contract digests across rounds.
  const completeTimeline = revisions[0] === undefined && revisions.length === superseded.length + 1
    && new Set(revisions).size === revisions.length && revisions.at(-1) === value.revisionId;
  const activityIds = new Set(value.activity?.map(({ id }) => id));
  const reports: NonNullable<DirectDeliveryView['chatVerification']>[number][] = [];
  for (const [index, entry] of superseded.entries()) {
    const { contract, verification, candidateId, publication, acceptedMissing } = entry;
    if (!verification || candidateId !== undefined && candidateId !== verification.candidate) continue;
    if (publication && (publication.snapshot.candidateId !== verification.candidate
      || publication.reportDigest !== deliveryVerificationDigest(verification, acceptedMissing, publication.artifacts))) continue;
    const kind = verification.rows.every(row => row.status === 'pass') ? 'verification-passed' : 'verification-attention';
    const jobs = value.jobs.filter(job => job.kind === 'verification' && job.status === 'done' && job.revisionId !== value.revisionId
      && (!completeTimeline || job.revisionId === revisions[index]) && job.contractDigest === contract.digest && job.baseId === verification.candidate
      && (job.detail === verification.summary || activityIds.has(receiptDigest([value.id, kind, job.id]))));
    const exact = jobs.filter(job => job.detail === verification.summary);
    // In a partial timeline, surviving jobs can be equally plausible for several archives.
    const competingArchives = completeTimeline ? [] : superseded.filter((row, offset) => offset !== index && row.contract.digest === contract.digest
      && (row.verification?.candidate ?? row.candidateId) === verification.candidate);
    const matches = exact.length ? (competingArchives.some(row => row.verification?.summary === verification.summary) ? [] : exact)
      : competingArchives.length ? [] : jobs;
    const matched = matches[0];
    const unambiguous = matched && matches.every(job => job.revisionId === matched.revisionId);
    if (!unambiguous && !publication) continue;
    const report = verificationView(value, contract, verification, acceptedMissing);
    if (report) reports.push({ ...report, revisionInputId: unambiguous ? revisionInput(matched.revisionId) : null });
  }
  if (current) reports.push({ ...current, revisionInputId: revisionInput(value.revisionId) });
  return reports;
}

function completedWriteback(value: DirectDelivery, job: DirectJob): boolean {
  return job.kind === 'delivery' && job.status === 'done' && job.attempt > 0
    && job.revisionId === value.revisionId && !!value.contract && job.contractDigest === value.contract.digest;
}

function jobOutcome(value: DirectDelivery, job: DirectJob): Pick<DirectDeliveryView['jobs'][number], 'paths' | 'result'> {
  const current = job.contractDigest === value.contract?.digest ? value.contract : undefined;
  if (job.kind === 'worker') {
    const contract = current ?? value.superseded?.find(row => row.contract.digest === job.contractDigest)?.contract;
    if (!contract) return {};
    const item = contract.value.workItems.find(row => row.id === job.itemId && row.roleId === job.role);
    if (!item) return {};
    const belongsToJob = (binding: NonNullable<DirectJob['binding']>) => binding.projectRoot === value.projectRoot
      && binding.deliveryId === value.id && binding.taskId === job.id && binding.operationId === job.id && binding.baseId === job.baseId;
    const binding = job.binding && belongsToJob(job.binding) ? job.binding : undefined;
    const scope = binding?.paths ?? (job.evidenceOnly ? (job.testPaths ?? []) : item.paths);
    const paths = scope.filter(file => item.paths.some(root => file === root || root.endsWith('/') && file.startsWith(root)));
    const receipt = job.status === 'done' && job.workerReceipt && belongsToJob(job.workerReceipt.binding) ? job.workerReceipt : undefined;
    const result = receipt ? job.evidenceOnly ? '补证工单已回交，验收可复核凭据。' : `已核对 ${receipt.changes.length} 个文件的变更回交。` : undefined;
    return { ...(current && paths.length ? { paths } : {}), ...(result ? { result } : {}) };
  }
  if (!current || job.status !== 'done') return {};
  if (job.kind === 'baseline' && job.id === value.base?.operationId) return { result: '角色权限与项目基线已核对。' };
  if (job.kind === 'integration' && job.id === value.integrated?.snapshot.operationId) return { result: '文件回交已整合为验收候选。' };
  if (job.kind === 'delivery' && value.closed === 'delivered' && value.receipt
    && (value.revisionId === undefined || completedWriteback(value, job))) return { result: value.receipt.summary };
  return {};
}

const planningFields = [
  /^review(?:Mode|Risk(?:\.(?:payment|migration|access|requested|basis))?)$/,
  /^reviewTeams(?:\[\d\](?:\.(?:id|duty|criterionIds(?:\[\d{1,2}\])?))?)?$/,
  /^(?:\$|schemaVersion|(?:objectives|outOfScope)(?:\[\d{1,2}\])?)$/,
  /^roles(?:\[\d{1,2}\](?:\.(?:id|duty|writePaths(?:\[\d{1,2}\])?))?)?$/,
  /^workItems(?:\[\d{1,2}\](?:\.(?:id|roleId|(?:paths|dependsOn)(?:\[\d{1,2}\])?))?)?$/,
  /^acceptance(?:\[\d{1,2}\](?:\.(?:id|behavior|scope|capability|source|workItemId|(?:paths|evidence)(?:\[\d{1,2}\])?))?)?$/,
];

function primaryPlanningJob(job: DirectJob): boolean {
  return job.kind === 'planning' && !job.changeId;
}

function planningIssue(job: DirectJob, correcting: boolean, interrupted: boolean): DirectDeliveryPlanning['issue'] {
  const failure = job.failedPlans?.at(-1);
  if (failure && (failure.attempt === job.attempt || correcting)) {
    const fields = [...new Set(failure.issues.map(({ field }) => field)
      .filter(field => planningFields.some(pattern => pattern.test(field))))].slice(0, 8);
    return { kind: 'format', ...(fields.length ? { fields } : {}) };
  }
  if (interrupted) return { kind: 'interrupted' };
  if (job.status === 'attention') return { kind: 'failed' };
}

function planningIssueDetail(issue: DirectDeliveryPlanning['issue']): string | undefined {
  if (issue?.kind === 'format') return '执行契约格式校验未通过。' + (issue.fields ? ' 涉及字段 ' + issue.fields.join('、') + '。' : '');
  if (issue?.kind === 'interrupted') return '未能核对仍在运行的规划回合。';
  if (issue?.kind === 'failed') return '规划工单需要处理。';
}

function contractApprovalId(value: DirectDelivery, digest: string, jobId: string): string {
  return receiptDigest([value.id, 'contract', digest, jobId, value.inputs.map(input => input.id),
    ...(value.selfTestProfile ? [value.selfTestProfile] : [])]);
}

function planningContract(contract: NonNullable<DirectDelivery['contract']>['value'], digest: string) {
  return {
    digest,
    objectives: [...contract.objectives],
    ...(contract.reviewMode && { reviewMode: contract.reviewMode, reviewRisk: structuredClone(contract.reviewRisk) }),
    ...(contract.reviewTeams && { reviewTeams: structuredClone(contract.reviewTeams) }),
    workItems: contract.workItems.map(({ id, roleId, dependsOn }) => ({ id, roleId, dependsOn: [...dependsOn] })),
    acceptance: contract.acceptance.map(({ id, behavior }) => ({ id, behavior })),
  };
}

function correctionCount(job: DirectJob | undefined): number {
  const count = job?.corrections ?? 0;
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

function planningView(value: DirectDelivery, isLive: (job: DirectJob) => boolean): DirectDeliveryPlanning | undefined {
  const job = value.jobs.findLast(row => primaryPlanningJob(row) && row.revisionId === value.revisionId);
  const corrections = correctionCount(job);
  const basis = { ...(job ? { jobId: job.id } : {}), correctionCount: corrections };
  const pending = !value.closed && job?.status === 'done' && value.draft && value.approval?.kind === 'contract'
    && value.approval.id === contractApprovalId(value, value.draft.digest, job.id) ? value.draft : undefined;
  const contract = value.contract?.value ?? pending?.contract;
  if (contract) return { ...basis, status: value.contract ? 'complete' : 'awaiting-approval',
    contract: planningContract(contract, value.contract?.digest ?? pending!.digest) };
  if (!job || value.closed || job.status === 'done') return;
  const live = isLive(job);
  const interrupted = !!job.sent && !job.response && !live
    && (job.status === 'active' && !!job.turnId || job.status === 'attention' && !job.lease);
  const correcting = !interrupted && job.status !== 'attention' && (corrections > 0 || job.recoveredPlan === true);
  const issue = planningIssue(job, correcting, interrupted);
  const status = job.status === 'attention' || interrupted ? 'attention' : correcting ? 'correcting'
    : live ? 'drafting' : 'queued';
  return { ...basis, status, ...(issue ? { issue } : {}) };
}

function initialPlanningView(value: DirectDelivery): DirectDeliveryPlanning | null {
  const contract = value.superseded?.[0]?.contract;
  const job = value.jobs.findLast(row => primaryPlanningJob(row) && row.revisionId === undefined);
  if (!contract || job?.status !== 'done') return null;
  return { jobId: job.id, status: 'complete', correctionCount: correctionCount(job),
    contract: planningContract(contract.value, contract.digest) };
}

function reviewView(value: DirectDelivery, active: boolean): DirectDeliveryView['review'] {
  const contract = value.contract?.value ?? value.draft?.contract;
  if (!value.flowVersion || !contract?.reviewMode || !contract.reviewRisk) return;
  const audit = value.jobs.findLast(job => job.kind === 'verification' && job.revisionId === value.revisionId
    && job.contractDigest === value.contract?.digest && job.baseId === value.integrated?.snapshot.id);
  const mode = contract.reviewMode;
  const state = audit && reviewState(audit);
  const blocked = !value.closed && (state?.blocked?.detail || (audit?.status === 'attention' && audit.detail)
    || (value.approval?.kind === 'issue' && value.approval.summary));
  return { mode, risk: structuredClone(contract.reviewRisk), judge: mode === 'execution' ? 'convener' : 'verifier',
    judged: audit?.executionProgress?.rows.length ?? state?.rows.length ?? 0,
    total: contract.acceptance.length, active, ...(blocked ? { blocked } : {}) };
}

export function deliveryView(value: DirectDelivery, liveRoleLeases?: ReadonlySet<string>): DirectDeliveryView {
  const result = value.receipt ? '已写回项目并送达。' : value.closed ? '本次交付已结束。' : undefined;
  const decision = value.decisions.at(-1);
  const activeWorkers = value.closed ? [] : value.jobs.filter(job => job.kind === 'worker' && job.status === 'active')
    .map(({ id, role }) => ({ id, role }));
  const isLive = (job: DirectJob) => job.status === 'active' && !!job.lease && liveRoleLeases?.has(job.lease);
  const hasLiveTurn = (job: DirectJob) => !!job.turnId && !job.response && isLive(job) === true;
  const verificationActive = !value.closed && value.jobs.some(job => job.kind === 'verification' && !job.executionRule && hasLiveTurn(job));
  const executionReviewActive = !value.closed && value.jobs.some(job => job.executionRule && hasLiveTurn(job));
  const review = reviewView(value, verificationActive || executionReviewActive);
  const planning = planningView(value, hasLiveTurn);
  const planningActive = !value.closed && value.jobs.some(job => job.kind === 'planning' && hasLiveTurn(job)
    && (job.changeId ? value.change?.jobId === job.id && value.change.status === 'reviewing'
      : planning?.jobId === job.id && ['drafting', 'correcting'].includes(planning.status)));
  const issueJob = value.approval?.kind === 'issue' && value.jobs.find(job => primaryPlanningJob(job) && job.id === value.approval?.jobId);
  const approval = issueJob && value.approval ? { ...value.approval, details: planningIssueDetail(
    planning?.jobId === issueJob.id ? planning.issue : planningIssue(issueJob, false, false)) } : value.approval;
  const executionActive = executionReviewActive || !value.closed && !value.approval && value.jobs.some(job => DIRECT_EXECUTION_JOB_KINDS.includes(job.kind) && isLive(job));
  const verification = verifiedCandidate(value);
  const change = changeView(value);
  const appliedChanges = new Map(value.changeHistory?.filter(row => row.outcome === 'applied').map(row => [row.id, row.input.id]));
  const revisionInput: RevisionInput = revisionId => revisionId === undefined ? undefined : appliedChanges.get(revisionId) ?? null;
  const receiptRevisionInputId = value.receipt && value.revisionId !== undefined
    ? value.closed === 'delivered' && value.jobs.some(job => completedWriteback(value, job)) ? revisionInput(value.revisionId) : null
    : undefined;
  return {
    id: value.id,
    ...(value.flowVersion && { flowVersion: value.flowVersion,
      joint: (value.contract?.value ?? value.draft?.contract)?.objectives.some(text => text.startsWith('joint/')) ?? false }),
    ...(review && { review }),
    requirement: value.inputs[0]!.text,
    runtime: value.runtime,
    inputs: value.inputs.map(({ id, text }) => ({ id, text })),
    ...(value.changeMessages?.length ? { changeMessages: value.changeMessages } : {}),
    ...(change ? { change } : {}),
    jobs: value.jobs.map(job => {
      const { id, kind, role, title, status, detail } = job;
      const privatePlanningDetail = primaryPlanningJob(job) && (status !== 'done' || !!job.failures?.length || !!job.failedPlans?.length);
      const shownDetail = privatePlanningDetail ? planningIssueDetail(planning?.jobId === id ? planning.issue : undefined) : detail;
      const revisionInputId = revisionInput(job.revisionId);
      return { id, kind, role, title, status, detail: shownDetail, ...jobOutcome(value, job),
        ...(revisionInputId === undefined ? {} : { revisionInputId }),
        retryable: status === 'attention' && value.approval?.jobId === id && value.approval.options.some(option => option.id === 'retry') };
    }),
    activeWorkers,
    rolesActivity: { planning: planningActive, execution: executionActive, verification: verificationActive },
    activity: value.activity ?? knownLegacyActivity(value),
    ...(planning ? { planning } : {}),
    ...(appliedChanges.size ? { chatInitialPlanning: initialPlanningView(value) } : {}),
    ...(verification ? { verification } : {}),
    chatVerification: chatVerification(value, verification, revisionInput),
    approval,
    receipt: value.receipt,
    ...(receiptRevisionInputId === undefined ? {} : { receiptRevisionInputId }),
    ...(decision?.label ? { lastDecision: { id: decision.id, actor: decision.actor, label: decision.label, detail: decision.detail } } : {}),
    summary: result,
    canStart: !!value.closed,
  };
}

function contractApproval(value: DirectDelivery, draft: NonNullable<DirectDelivery['draft']>, jobId: string): DirectApproval {
  const existing = value.approvedRoleRoster?.roles ?? [];
  const changes = rosterChangeDetails(existing, applyRosterChanges(existing, draft.contract.roles));
  const details = [
    ...draft.contract.objectives,
    ...(draft.contract.reviewRisk ? [
      (draft.contract.reviewMode === 'execution' ? '执行验收' : '独立复核') + ' · ' + draft.contract.reviewRisk.basis,
    ] : []),
    '范围之外',
    ...draft.contract.outOfScope,
    '写入权限',
    ...draft.contract.roles.map(role => role.id + ' · ' + role.writePaths.join(', ')),
    '项目角色变更',
    ...changes,
    '实施工单',
    ...draft.contract.workItems.map(item => item.id + ' · ' + item.roleId + (item.dependsOn.length ? ' · 依赖 ' + item.dependsOn.join(', ') : '')),
    '验收要求',
    ...draft.contract.acceptance.map(row => row.id + ' · ' + row.behavior),
    ...(draft.contract.reviewTeams ?? []).map(team => team.id + ' · ' + team.duty + ' · ' + team.criterionIds.join('、')),
    '摘要 ' + draft.digest,
  ].join('\n');
  return { id: contractApprovalId(value, draft.digest, jobId), kind: 'contract',
    summary: '本次需要新增角色或调整写域。批准后，应用将保存项目角色并开始派工。', details,
    recommendedOption: 'approve',
    options: [
      { id: 'approve', label: '批准开工' },
      { id: 'revise', label: '退回规划', requiresDetail: true },
      { id: 'cancel', label: '结束交付' },
    ] };
}

export function settlePlanningContract(value: DirectDelivery, plan: NonNullable<DirectDelivery['draft']>, jobId: string): boolean {
  if (value.reviewRule === 3 && !groupedContract(plan.contract, plan.digest, value.flowVersion))
    throw new Error('Invalid review team contract');
  const roster = value.approvedRoleRoster;
  const draft = alignTaskRoles(plan, roster?.roles ?? []);
  value.draft = draft;
  if (roster && !(value.flowVersion && value.revisionId) && !draft.contract.objectives.some(text => text.startsWith('joint/'))
    && reusesApprovedRoles(roster.roles, draft.contract.roles)) {
    value.contract = { value: draft.contract, digest: draft.digest,
      roleReuse: { ...roster.source, rosterDigest: roleRosterDigest(roster) } };
    enqueue(value, 'baseline', '执行', '沿用项目角色并准备代码基线');
    return true;
  }
  value.approval = contractApproval(value, draft, jobId);
  return false;
}

export function readyItems(value: DirectDelivery): readonly DurableExecutionContractWorkItem[] {
  const completed = new Set(value.integrated?.itemIds);
  return value.contract?.value.workItems.filter(item => !completed.has(item.id)
    && item.dependsOn.every(dependency => completed.has(dependency))) ?? [];
}

function retryExisting(job: DirectJob, correction?: string): void {
  job.status = 'queued';
  job.corrections = 0;
  delete job.lease;
  delete job.sent;
  delete job.turnId;
  job.detail = correction;
}

export function reviseApprovedContract(value: DirectDelivery, detail: string): void {
  if (value.contract) {
    (value.superseded ??= []).push({ contract: value.contract, verification: value.verification,
      candidateId: value.integrated?.snapshot.id });
  }
  if (value.change?.status === 'clarifying') {
    (value.changeHistory ??= []).push({ ...value.change, outcome: 'kept' });
    delete value.change;
  }
  if (value.contract) value.revisionId = randomUUID();
  delete value.retainedWorkerJobIds;
  const previous = value.contract?.value ?? value.draft?.contract;
  delete value.contract;
  delete value.draft;
  delete value.base;
  delete value.integrated;
  delete value.verification;
  if (value.flowVersion) delete value.verificationEvidence;
  delete value.publication;
  delete value.acceptedMissing;
  for (const job of value.jobs) if (job.status !== 'done') {
    job.status = 'done';
    job.detail = '原契约需修订，保留本工单历史。';
  }
  const prior = previous && { ...previous, acceptance: previous.acceptance.map(({ stage, ...row }) =>
    ({ ...row, scope: stage === 'A11' ? 'self-test' : 'verification' })) };
  enqueue(value, 'planning', '规划', '修订执行契约', { instructions: detail + (prior ? '\n原契约供参考：' + JSON.stringify(prior) : '') });
}

type ExternalInput = Pick<DirectInput, 'id' | 'text'>;
type ExternalRequest = { id: string; mode: 'submit' | 'revise'; textDigest: string };
type LedgerDelivery = DirectDelivery & { externalRequests?: ExternalRequest[] };
type ExternalDeliveryCode = 'active-task' | 'request-conflict' | 'task-not-found' | 'task-closed' | 'revision-unavailable';
type ExternalDeliveryResult = { ok: true; value: DirectDelivery } | { ok: false; code: ExternalDeliveryCode };
type RequestMatch = { value: LedgerDelivery; external?: ExternalRequest };

class ExternalAdmissionHalted extends Error {
  readonly result: ExternalDeliveryResult;

  constructor(result: ExternalDeliveryResult) {
    super();
    this.result = result;
  }
}

class SupplementLimit extends Error {}

function externalRequest(value: LedgerDelivery, id: string): ExternalRequest | undefined {
  return value.externalRequests?.find(request => request.id === id);
}

function rejectExternalRequest(value: LedgerDelivery, id: string): void {
  if (externalRequest(value, id)) throw new Error('请求标识已用于外部工单。');
}

function addDeliveryInput(value: DirectDelivery, input: DirectInput): void {
  const combined = [...value.inputs, ...(value.changeInputs ?? []), input].flatMap(row => row.images ?? []);
  if (combined.length > 8 || combined.reduce((sum, image) => sum + image.data.length, 0) > 32 * 1024 * 1024)
    throw new SupplementLimit('该交付的附图已超过总量上限。');
  if (value.contract) {
    admitChangeInput(value, input);
    return;
  }
  if (value.inputs.length >= 16) throw new SupplementLimit('该交付的补充输入已达上限。');
  value.inputs.push(input);
  delete value.draft;
  delete value.approval;
  for (const job of value.jobs.filter(row => row.kind === 'planning' && row.status !== 'done')) {
    job.status = 'done';
    job.detail = '客户补充了需求，原草案已失效。';
  }
  enqueue(value, 'planning', '规划', '更新执行契约');
}

const mcpOptions: Record<DirectApproval['kind'], readonly string[]> = {
  contract: ['approve', 'revise'],
  change: ['approve-change', 'retry-change', 'keep-current'],
  issue: ['retry', 'repair', 'repair-plan', 'repair-investigate', 'reverify-baseline', 'revise'],
  delivery: ['approve', 'repair'],
};

type LegacyVerification = {
  version: number; attempt: number; deadline: number; fingerprint: string; corrections: number; stalled: number;
  rows: DirectVerification['rows']; seen: unknown[]; received?: string; summary?: string;
  trace: { attempt: number; round: number; bytes: number; from: number; count: number; responseDigest: string;
    elapsed: number; responseBytes: number; accepted: string[] }[];
};
const privateExploration = (job: DirectJob) => (job as DirectJob & { exploration?: LegacyVerification }).exploration;
const exhaustedLegacy = (state?: LegacyVerification) => state?.version === 1 && (state.corrections > 3 || state.stalled > 3);
const legacyStalled = (reason?: string) =>
  /^(?:重复取件或回交未推进验收，已停止本次尝试。|Verification stopped after repeated requests or replies without progress\.)(?:\n|$)/.test(reason ?? '');
const needsMigration = (job: DirectJob) => job.kind === 'verification'
  && (exhaustedLegacy(privateExploration(job)) || !job.verificationVersion && legacyStalled(job.failures?.at(-1)?.detail));

function legacyTraceMatches(state: LegacyVerification) {
  if (!Array.isArray(state.trace) || !Array.isArray(state.seen) || !Array.isArray(state.rows)
    || !Number.isFinite(state.deadline) || !/^[a-f0-9]{64}$/.test(state.fingerprint)
    || !Number.isInteger(state.corrections) || !Number.isInteger(state.stalled)
    || state.corrections < 0 || state.stalled < 0 || state.corrections > 4 || state.stalled > 4
    || state.summary !== undefined || state.received !== undefined) return false;
  let start = 0;
  let attempt = 0;
  let rounds = 0;
  const accepted: string[] = [];
  for (const [index, turn] of state.trace.entries()) {
    if (!turn || turn.round !== index + 1 || !Number.isSafeInteger(turn.attempt)
      || turn.attempt < 1 || turn.attempt < attempt || turn.attempt > state.attempt
      || turn.from !== start || !Number.isSafeInteger(turn.count) || turn.count < 0
      || !(turn.bytes > 0 && turn.bytes <= 48 * 1024) || !Number.isFinite(turn.elapsed) || turn.elapsed < 0
      || !/^[a-f0-9]{64}$/.test(turn.responseDigest) || !Number.isSafeInteger(turn.responseBytes)
      || turn.responseBytes < 0 || !Array.isArray(turn.accepted)) return false;
    start += turn.count;
    attempt = turn.attempt;
    if (attempt === state.attempt) rounds++;
    accepted.push(...turn.accepted);
  }
  return rounds >= Math.max(state.stalled, state.corrections) && state.seen.length === start
    && receiptDigest(accepted) === receiptDigest(state.rows.map(row => row?.id));
}

type ArchivedPage = {
  callId: string; binding: string; digest: string; ref: string; carried?: boolean;
  request: { op: string }; channel?: string;
};
type ArchivedCall = {
  callId: string; tool: VerifierToolName; digest: string; result: string; ok: boolean; message?: string;
  delivered?: boolean; page?: ArchivedPage;
};
type ArchivedProgress = {
  exchanges?: { id: string; callId: string; digest: string; phase: string; content?: boolean; conflict?: string }[];
  version: 2; binding: VerifierSessionBinding; attempt: number; deadline: number; fingerprint: string;
  corrections: number; stalled: number; calls: ArchivedCall[]; delivered: ArchivedPage[];
  submissions: DirectSessionSubmission[]; rows: DirectVerification['rows']; pending: string[];
  feedback?: string; summary?: string; seal: string;
};
const archivedProgress = (job: DirectJob) => (job as DirectJob & { exploration?: ArchivedProgress }).exploration;
const digestField = (field: unknown): field is string => typeof field === 'string' && /^[0-9a-f]{64}$/.test(field);
const textField = (field: unknown): field is string => typeof field === 'string' && !!field.trim();

function savedReply(call: ArchivedCall): Record<string, unknown> | undefined {
  if (!textField(call.message) || Buffer.byteLength(call.message) > 48 * 1024 || receiptDigest(call.message) !== call.result) return;
  try {
    const reply = JSON.parse(call.message);
    if (reply && typeof reply === 'object' && !Array.isArray(reply) && JSON.stringify(reply) === call.message) return reply;
  } catch (error) {
    // An invalid archived message is ineligible. Do not emit private JSON through the status response.
    if (!(error instanceof SyntaxError)) throw error;
  }
}

// Reconstruct only the old accounting and the order of the recorded acknowledgements.
// The desktop separately reopens every successful page and checks its argument and response digests.
// For a rejection there was never a persisted request body to reconstruct.
function archivedReadTrace(state: ArchivedProgress, criteria: string[]) {
  if (!Array.isArray(state.calls) || !Array.isArray(state.delivered) || !Array.isArray(state.rows)
    || !Array.isArray(state.submissions) || !Array.isArray(state.pending) || state.summary !== undefined || Object.hasOwn(state, 'exchanges')
    || state.corrections !== 4 || !textField(state.feedback) || state.submissions.length !== state.rows.length
    || state.rows.some((row, index) => !row || row.id !== state.submissions[index]?.id
      || row.status !== state.submissions[index]?.status || !criteria.includes(row.id))
    || new Set(state.rows.map(row => row.id)).size !== state.rows.length) return false;
  const replies = new Map<string, Record<string, unknown>>();
  const submitted = new Set<string>();
  const seenCalls = new Set<string>();
  for (const call of state.calls) {
    if (!call || !textField(call.callId) || seenCalls.has(call.callId) || typeof call.ok !== 'boolean'
      || !digestField(call.digest) || !digestField(call.result)) return false;
    seenCalls.add(call.callId);
    if (call.page) continue;
    const reply = savedReply(call);
    if (!reply) return false;
    replies.set(call.callId, reply);
    if (call.tool === 'verify_submit' && call.ok) {
      if (!textField(reply.accepted) || submitted.has(reply.accepted) || !state.rows.some(row => row.id === reply.accepted)) return false;
      submitted.add(reply.accepted);
    }
  }
  const accepted = new Set(state.rows.filter(row => !submitted.has(row.id)).map(row => row.id));
  const pending = () => criteria.filter(id => !accepted.has(id));
  const seenPages = new Set<string>();
  let delivered = 0;
  while (state.delivered[delivered]?.carried === true) {
    seenPages.add(state.delivered[delivered]!.digest);
    delivered++;
  }
  let rejected = 0;
  let stalled = 0;
  let feedback: string | undefined;
  for (const call of state.calls) {
    if (rejected >= 4 || stalled > 3) return false;
    if (call.ok && call.page) {
      const page = call.page;
      const recorded = state.delivered[delivered++];
      if (!recorded || call.delivered !== true || page.carried || call.message !== undefined
        || !['verify_list', 'verify_read', 'verify_search', 'verify_receipt'].includes(call.tool)
        || page.request?.op !== call.tool.slice(7) || page.callId !== call.callId || !digestField(page.binding)
        || !digestField(page.digest) || !textField(page.ref) || receiptDigest(page) !== receiptDigest(recorded)) return false;
      if (seenPages.has(page.digest)) stalled++;
      else stalled = 0;
      seenPages.add(page.digest);
      continue;
    }
    const reply = replies.get(call.callId);
    if (!reply || !textField(reply.next) || !Array.isArray(reply.saved) || !Array.isArray(reply.pending)) return false;
    if (!call.ok) {
      if (call.tool !== 'verify_read' || call.delivered !== undefined || call.page !== undefined
        || reply.field !== call.tool || !textField(reply.action) || !textField(reply.reason) || reply.reason.length > 400
        || reply.accepted !== undefined || reply.complete !== undefined) return false;
      feedback = reply.reason;
      rejected++;
      stalled++;
    } else if (call.tool === 'verify_submit') {
      accepted.add(reply.accepted as string);
      feedback = undefined;
      stalled = 0;
    } else if (call.tool === 'verify_progress' && reply.feedback === feedback) stalled++;
    else return false;
    const saved = state.rows.filter(row => accepted.has(row.id)).map(({ id, status }) => ({ id, status }));
    if (receiptDigest(saved) !== receiptDigest(reply.saved) || receiptDigest(pending()) !== receiptDigest(reply.pending)) return false;
  }
  return rejected === 4 && stalled <= 3 && stalled === state.stalled && feedback === state.feedback
    && delivered === state.delivered.length && receiptDigest(pending()) === receiptDigest(state.pending);
}

// Persisted diagnostics from the pre-suggestion session protocol. Match the
// exact localized payload, independently of the currently selected locale.
const idStops = [
  {
    next: '请用工具取证并提交剩余编号。',
    reason: 'id 须为本次目录已发给你的可读编号。',
    action: '用 verify_list 获取编号，正文用 verify_read 或 verify_search，回执用 verify_receipt。',
    receiptEnd: 'end 须为起始行至末行之间的整数，含首尾。',
    receiptAction: '在范围内选择结束行，或省略 end 并按 next 续读。',
    stop: '连续 4 次未推进验收，超过上限 3 次，已停止本次验收。请核对待验项，补查新证据或提交已核实的条目，齐项后提交总结。\n最近反馈',
  },
  {
    next: 'Check evidence and submit the remaining items using tools.',
    reason: "id must be a readable ID issued in this session's index.",
    action: 'Call verify_list. Use verify_read or verify_search for documents and verify_receipt for receipts.',
    receiptEnd: 'end must be an integer between the starting and last lines, inclusive.',
    receiptAction: 'Choose an end in range or omit end and follow next.',
    stop: 'Verification stopped after 4 consecutive actions without progress, exceeding the limit of 3. Check pending items, read new evidence or submit verified items, then finish with a summary.\nLatest feedback',
  },
];

function archivedIdTrace(state: ArchivedProgress, criteria: string[], detail: string) {
  const { calls, exchanges, delivered, pending } = state;
  const copy = idStops.find(row => state.feedback === row.reason + '\n' + row.action && detail === row.stop + '\n' + state.feedback);
  if (!copy || state.stalled !== 4 || state.corrections !== 4 || state.summary !== undefined
    || !Array.isArray(state.rows) || state.rows.length || !Array.isArray(state.submissions) || state.submissions.length
    || !Array.isArray(pending) || !pending.length || receiptDigest(pending) !== receiptDigest(criteria)
    || !Array.isArray(calls) || calls.length < 4 || !Array.isArray(exchanges) || exchanges.length !== calls.length
    || !Array.isArray(delivered) || Object.keys(state).some(key => ![
      'version', 'binding', 'attempt', 'deadline', 'fingerprint', 'corrections', 'stalled', 'calls', 'exchanges',
      'delivered', 'submissions', 'rows', 'pending', 'feedback', 'seal',
    ].includes(key))) return false;
  const status = { saved: [], pending, next: copy.next };
  const expected = JSON.stringify({ ...status, field: 'id', reason: copy.reason, action: copy.action });
  const binding = receiptDigest(JSON.stringify(state.binding, Object.keys(state.binding).sort()));
  const callIds = new Set<string>();
  const exchangeIds = new Set<string>();
  const pages = new Set<string>();
  let index = 0;
  let stalled = 0;
  let corrections = 0;
  for (const [position, call] of calls.entries()) {
    const exchange = exchanges[position];
    if (stalled >= 4 || !call || !textField(call.callId) || callIds.has(call.callId)
      || !digestField(call.digest) || !digestField(call.result) || typeof call.ok !== 'boolean'
      || !exchange || !digestField(exchange.id) || exchangeIds.has(exchange.id) || exchange.conflict !== undefined
      || exchange.callId !== call.callId || exchange.digest !== call.digest
      || Object.keys(call).some(key => !['callId', 'digest', 'result', 'tool', 'ok', 'message', 'page', 'delivered'].includes(key))
      || Object.keys(exchange).some(key => !['id', 'digest', 'callId', 'phase', 'content'].includes(key))) return false;
    callIds.add(call.callId);
    exchangeIds.add(exchange.id);
    if (position >= calls.length - 4 && (call.tool !== 'verify_search' || call.ok || call.message !== expected)) return false;
    if (call.tool === 'verify_progress') {
      const reply = savedReply(call);
      if (!call.ok || call.page !== undefined || !reply || exchange.content !== undefined
        || exchange.phase !== 'confirmed' || call.delivered !== true
        || (reply.feedback !== undefined && !textField(reply.feedback))
        || call.message !== JSON.stringify({ ...status, feedback: reply.feedback })) return false;
      stalled++;
      continue;
    }
    if (!['verify_list', 'verify_read', 'verify_receipt', 'verify_search'].includes(call.tool)) return false;
    if (!call.ok) {
      const reply = savedReply(call);
      if (!reply || exchange.phase !== 'closed' || exchange.content !== undefined || call.delivered !== undefined
        || call.page !== undefined || !textField(reply.reason) || !textField(reply.action) || !textField(reply.field)
        || !['id', 'items', 'line', 'end', 'offset', 'query', 'channel', 'args', 'budget', call.tool].includes(reply.field)
        || reply.field === 'id' && call.tool !== 'verify_list' && call.message !== expected
        || call.message !== JSON.stringify({ ...status, field: reply.field, reason: reply.reason, action: reply.action, range: reply.range })) return false;
      const range = reply.range as { min?: number; max?: number } | undefined;
      if (['line', 'end', 'offset', 'query', 'budget'].includes(reply.field) !== (range !== undefined)
        || range !== undefined && (!range || !Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max)
          || range.min! < 0 || range.min! > range.max! || Object.keys(range).length !== 2
          || !reply.reason.endsWith(' [' + range.min + ', ' + range.max + ']'))) return false;
      if (reply.field === 'end' && (call.tool !== 'verify_read' && call.tool !== 'verify_receipt'
        || call.tool === 'verify_receipt' && (reply.reason !== copy.receiptEnd + ' [' + range!.min + ', ' + range!.max + ']'
          || reply.action !== copy.receiptAction))) return false;
      stalled++;
      corrections++;
      continue;
    }
    const page = call.page;
    const recorded = delivered[index++];
    if (!page || !recorded || page.carried !== undefined || call.message !== undefined || call.delivered !== true
      || exchange.phase !== 'confirmed' || typeof exchange.content !== 'boolean' || page.binding !== binding
      || page.callId !== call.callId || page.request?.op !== call.tool.slice(7) || !digestField(page.digest)
      || !textField(page.ref) || receiptDigest(page) !== receiptDigest(recorded)) return false;
    if (exchange.content && !pages.has(page.digest)) stalled = corrections = 0;
    else stalled++;
    pages.add(page.digest);
  }
  return index === delivered.length && stalled === state.stalled && corrections === state.corrections;
}

function readRetryCandidate(job: DirectJob) {
  return job.kind === 'verification' && job.verifierMigration !== undefined && job.verificationVersion === 2
    && legacyStalled(job.failures?.at(-1)?.detail) && archivedProgress(job)?.corrections === 4;
}

// A missing marker or a damaged counter cannot turn this into a normal recommended
// retry. Old v1 attempts and unrelated v2 failures keep their existing routes.
function usedReadRetry(value: DirectDelivery, job: DirectJob) {
  return job.verifierReadRetry !== undefined || job.verifierIdRetry !== undefined
    || value.decisions.some(row => row.verifierReadRetry?.jobId === job.id || row.verifierIdRetry?.jobId === job.id);
}

function protectedReadRetry(value: DirectDelivery, job: DirectJob) {
  if (job.kind !== 'verification') return false;
  if (usedReadRetry(value, job)) return true;
  const state = archivedProgress(job);
  if (job.verificationVersion !== 2 && state?.version !== 2) return false;
  if (job.verifierMigration && job.attempt >= job.verifierMigration.attempt + 2
    && Array.isArray(state?.calls) && state.calls.slice(-4).length === 4
    && state.calls.slice(-4).every(call => call?.tool === 'verify_search' && call.ok === false)) return true;
  const previous = job.attempt - 1;
  const priorId = receiptDigest([value.id, job.id, 'recovery', previous, previous]);
  if (!job.verifierMigration && !value.decisions.some(row => row.id === priorId && row.option === 'retry')) return false;
  const rejected = Array.isArray(state?.calls) && state.calls.filter(call => call?.tool === 'verify_read' && call.ok === false).length === 4;
  return (legacyStalled(job.detail) || legacyStalled(job.failures?.at(-1)?.detail)) && (rejected || state?.corrections === 4 || !state)
    || rejected && state?.corrections === 4 && state.stalled <= 3;
}

function priorMigrationMatches(value: DirectDelivery, job: DirectJob) {
  const migration = job.verifierMigration;
  const failures = job.failures;
  if (!migration || migration.version !== 2 || !Number.isSafeInteger(migration.attempt)
    || migration.attempt < 1 || migration.attempt + 1 !== job.attempt || !Array.isArray(failures)
    || failures.length !== job.attempt || failures.some((failure, index) => !failure || failure.attempt !== index + 1
      || !Number.isFinite(Date.parse(failure.at)) || !textField(failure.detail))) return false;
  const legacy = migration.legacy as LegacyVerification | undefined;
  const previous = failures.at(-2)! as NonNullable<DirectJob['failures']>[number] & {
    timeout?: unknown; recoveryBlocked?: boolean; jointInterrupted?: boolean;
  };
  const decision = value.decisions.at(-1);
  const expected = receiptDigest([value.id, job.id, 'recovery', migration.attempt, failures.length - 1]);
  return !!legacy && exhaustedLegacy(legacy) && legacy.attempt === migration.attempt
    && legacy.fingerprint === migration.fingerprint && legacyTraceMatches(legacy) && legacyStalled(previous.detail)
    && !previous.timeout && !previous.recoveryBlocked && !previous.jointInterrupted
    && migration.approvalId === expected && decision?.id === expected && decision.option === 'retry'
    && (decision.actor === 'mcp' || decision.actor === 'customer' || decision.actor === 'delegated' && migration.attempt === 1)
    && value.decisions.filter(row => row.id === expected).length === 1
    && Date.parse(previous.at) <= Date.parse(decision.at) && Date.parse(decision.at) <= Date.parse(failures.at(-1)!.at);
}

function sealedAttempt(value: DirectDelivery, job: DirectJob, state: ArchivedProgress, attempt: number) {
  const binding: VerifierSessionBinding = { version: 2, projectId: value.identity, taskId: value.id, revisionId: value.revisionId ?? null,
    candidateId: job.baseId!, jobId: job.id, attempt };
  const failure = job.failures?.[attempt - 1];
  return !!failure && state.version === 2 && state.attempt === attempt && Number.isSafeInteger(state.deadline)
    && state.deadline >= Date.parse(failure.at) && digestField(state.fingerprint) && !!state.binding
    && receiptDigest(binding) === receiptDigest(state.binding)
    && digestField(state.seal) && state.seal === receiptDigest({ ...state, seal: undefined });
}

// Check the previous two grants against the original prefixes of the failure
// and decision logs. Never clear either grant to make a new attempt eligible.
function readHistoryMatches(value: DirectDelivery, job: DirectJob, current: ArchivedProgress) {
  const retry = job.verifierReadRetry;
  const previous = retry?.previous as ArchivedProgress | undefined;
  const failures = job.failures;
  if (!retry || retry.version !== 1 || !previous || !value.contract || !Array.isArray(failures)
    || !job.verifierMigration || job.verifierMigration.attempt + 1 !== retry.attempt
    || retry.taskId !== value.id || retry.revisionId !== (value.revisionId ?? null)
    || retry.jobId !== job.id || retry.candidateId !== job.baseId || retry.attempt + 1 !== current.attempt
    || retry.deadline !== current.deadline || retry.seal !== previous.seal || previous.fingerprint !== current.fingerprint
    || retry.approvalId !== receiptDigest([value.id, job.id, 'recovery', retry.attempt, retry.attempt])
    || failures.length !== current.attempt || failures.some((failure, i) => !failure || failure.attempt !== i + 1
      || !textField(failure.detail) || !Number.isFinite(Date.parse(failure.at)) || i > 0 && Date.parse(failure.at) < Date.parse(failures[i - 1]!.at)
      || Object.keys(failure).some(key => !['attempt', 'detail', 'at', 'timeout'].includes(key))
      || (failure as { timeout?: unknown }).timeout != null)) return false;
  const index = value.decisions.findIndex(row => row.id === retry.approvalId);
  const decision = value.decisions[index];
  const stopped = failures[retry.attempt - 1]!;
  const last = failures.at(-1)!;
  if (index < 1 || !decision || decision.actor !== 'mcp' || decision.option !== 'retry'
    || decision.verifierReadRetry?.jobId !== job.id || decision.verifierReadRetry.seal !== previous.seal
    || value.decisions.filter(row => row.id === retry.approvalId || row.verifierReadRetry?.jobId === job.id).length !== 1
    || !(previous.deadline - 600_000 <= Date.parse(stopped.at) && Date.parse(stopped.at) < previous.deadline)
    || !legacyStalled(stopped.detail) || stopped.detail.split('\n').slice(1).join('\n') !== previous.feedback
    || !(Date.parse(stopped.at) <= Date.parse(decision.at) && Date.parse(decision.at) <= current.deadline - 600_000
      && current.deadline - 600_000 <= Date.parse(last.at) && Date.parse(last.at) < current.deadline)
    || !priorMigrationMatches({ ...value, decisions: value.decisions.slice(0, index) },
      { ...job, attempt: retry.attempt, failures: failures.slice(0, retry.attempt) })) return false;
  const criteria = value.contract.value.acceptance.map(row => row.id);
  return sealedAttempt(value, job, previous, retry.attempt) && archivedReadTrace(previous, criteria) && !previous.rows.length
    && sealedAttempt(value, job, current, retry.attempt + 1) && archivedIdTrace(current, criteria, last.detail);
}

type ConflictTrace = DirectReviewProgress & {
  turns: { confirmed: boolean; turnId: string }[];
  calls: { turnId: string; category: string; digest: string; id: string; delivered?: boolean; code?: string;
    ok?: boolean; page?: unknown; message?: string; requestId?: string }[];
};

function knownDelivery(state: ConflictTrace) {
  return state.packages.every(row => row.delivered) && Array.isArray(state.turns) && state.turns.length > 0
    && state.turns.every(row => row.confirmed) && Array.isArray(state.calls)
    && state.calls.every(call => call.code !== 'unconfirmed-delivery' && (!call.ok || call.delivered)
      && state.turns.some(row => row.turnId === call.turnId));
}

function approvedContract(value: DirectDelivery) {
  const contract = value.contract;
  if (!contract) return false;
  const roster = value.approvedRoleRoster;
  if (contract.roleReuse) return !!roster && !(value.flowVersion && (value.revisionId || contract.value.objectives.some(text => text.startsWith('joint/'))))
    && contract.roleReuse.rosterDigest === roleRosterDigest(roster)
    && contract.roleReuse.decisionId === roster.source.decisionId && contract.roleReuse.deliveryId === roster.source.deliveryId
    && contract.roleReuse.contractDigest === roster.source.contractDigest && reusesApprovedRoles(roster.roles, contract.value.roles);
  if (value.flowVersion) {
    const changed = value.changeHistory?.find(row => row.id === value.revisionId && row.outcome === 'applied');
    if (changed) return !!changed.proposal && changed.proposal.digest === contract.digest && changed.decisionId === contract.decisionId
      && changed.decisionId === receiptDigest([value.id, changed.id, changed.parentDigest, contract.digest, changed.proposal.affectedItemIds])
      && value.decisions.some(row => row.id === contract.decisionId && row.option === 'approve-change');
    return value.jobs.some(row => primaryPlanningJob(row) && row.revisionId === value.revisionId && row.status === 'done'
      && contractApprovalId(value, contract.digest, row.id) === contract.decisionId)
      && value.decisions.some(row => row.id === contract.decisionId && row.option === 'approve');
  }
  return !!contract.decisionId && value.decisions.some(row => row.id === contract.decisionId
    && (row.option === 'approve-change' || row.option === 'approve'));
}

function planningSeal(value: DirectDelivery, job: DirectJob, round: Omit<DirectPlanningRound, 'seal'>) {
  return receiptDigest(['direct-planning/v1', value.id, value.identity, job.id, job.changeId, job.revisionId,
    round.inputDigest, round.deadline, round.branches]);
}

function assertVersions(value: DirectDelivery) {
  if (!consistentVersions(value)) throw new Error('Incompatible delivery verification versions');
  if (value.flowVersion && value.contract && !approvedContract(value)) throw new Error('Invalid approved contract');
  if (value.jobs.some(job => job.planningRound && job.planningRound.seal !== planningSeal(value, job, job.planningRound)))
    throw new Error('Planning history changed');
  const source = value.jobs.find(job => (job.reviewReplacementId || job.receiptReplacementId) && job.revisionId === value.revisionId);
  if (source && source.revisionId === value.revisionId && (!approvedContract(value) || !value.contract
    || value.contract.digest !== source.contractDigest || deriveExecutionContract(value.contract.value).contractSha256 !== source.contractDigest))
    throw new Error('Verification replacement scope changed');
}

/** Grant the deadline inside the ledger claim, before any host I/O. Restoring the
 * original claim keeps its deadline even if it crashed before the first prompt. */
function isolatedReview(value: DirectDelivery, job: DirectJob) {
  return !value.closed && !value.receipt && !value.verification && !value.publication && !value.acceptedMissing
    && !value.change && !value.queuedChangeInputs?.length && !job.verificationRecovery && !job.changeId
    && !!value.base && !!value.contract && deriveExecutionContract(value.contract.value).contractSha256 === job.contractDigest
    && value.jobs.includes(job) && !value.jobs.some(other => other !== job && !archivedFor(value, other, job) && (other.lease || other.status !== 'done'
      || other.id === job.id || other.kind === 'verification' && other.revisionId === job.revisionId
        && other.baseId === job.baseId && !!reviewState(other)?.stop));
}

/** Called only after consistentVersions has checked both links and their sealed decision. */
function archivedFor(value: DirectDelivery, source: DirectJob, target: DirectJob) {
  if (source.id === target.reviewSourceId && source.reviewReplacementId === target.id) return true;
  if (!target.receiptSourceId) return false;
  const prior = value.jobs.find(row => row.id === target.receiptSourceId && row.receiptReplacementId === target.id);
  return !!prior && (source === prior || source.id === prior.reviewSourceId && source.reviewReplacementId === prior.id);
}

/** The only unfinished turn allowed at expiry is read-only with every result accounted for. */
function timedOutJournal(job: DirectJob, group: DirectReviewProgress) {
  const trace = group as ConflictTrace & { opening?: boolean; conflict?: unknown };
  const turns = trace.turns as (ConflictTrace['turns'][number] & { id: string; closed?: true; isolated?: true })[];
  const calls = trace.calls as (ConflictTrace['calls'][number] & { voided?: true })[];
  if (trace.opening || trace.conflict || group.blocked || group.safeToRetry
    || (group.pending.length ? group.stop !== 'timeout' : !!group.stop || !group.summary)
    || !Array.isArray(turns) || !Array.isArray(calls) || !group.packages.every(pack => pack.delivered)
    || !group.feedbackRule && Object.values(group.budgets).some(budget => budget.stalled >= 4)) return false;
  const submitted = new Set<string>();
  for (const call of calls) {
    const turn = turns.find(row => row.turnId === call.turnId);
    if (!turn || call.id !== turn.id || call.code === 'unconfirmed-delivery' || call.code === 'delivery-conflict'
      || call.ok && !call.delivered && !(call.voided && turn.isolated && call.category === 'lookup')) return false;
    if (call.category === 'submit' && !call.code) {
      if (!turn.closed || call.ok === undefined) return false;
      if (call.ok && call.delivered) submitted.add(call.id);
    }
  }
  const previous = group.attempt === 2 && job.verifierReviewRetry?.previous.teams?.find(row => row.binding.teamId === group.binding.teamId);
  return turns.every((turn, i) => turn.confirmed && (turn.closed || turn.isolated
    || i === turns.length - 1 && turn.id === group.pending[0]))
    && group.submissions.every(row => group.reused?.includes(row.id) || submitted.has(row.id)
      || previous && previous.submissions.some(prior => receiptDigest(prior) === receiptDigest(row)));
}

function extendsExecution(previous: DirectExecutionProgress | undefined, next: DirectExecutionProgress) {
  if (next.batches.length !== (previous?.batches.length ?? 0) + 1) return false;
  if (!previous) return true;
  return receiptDigest(next.batches.slice(0, -1)) === receiptDigest(previous.batches)
    && previous.rows.every(row => receiptDigest(next.rows.find(item => item.id === row.id) ?? null) === receiptDigest(row))
    && Object.entries(previous.fingerprints).every(([id, hash]) => hash === next.fingerprints[id]);
}

function guardReviewUpdates(value: DirectDelivery) {
  assertVersions(value);
  const { id, flowVersion } = value;
  const version = value.verificationVersion;
  const rule = value.reviewRule;
  const receiptLinks = value.decisions.filter(row => row.verifierReceiptRetry || row.verifierReviewRetry?.feedbackDigest)
    .map(row => receiptDigest(row));
  const before = new Map(value.jobs.filter(job => version && job.kind === 'verification')
    .map(job => [job.id, { attempt: job.attempt, status: job.status, deadline: job.reviewDeadline,
      execution: structuredClone(job.executionProgress), executionSeal: job.executionSeal, lease: job.lease,
      seal: reviewState(job)?.seal, rule: reviewState(job)?.rule, retry: job.verifierReviewRetry?.approvalId,
      ackRule: job.ackRule, feedbackRule: job.feedbackRule,
      counters: structuredClone(reviewState(job)?.budgets), accepted: reviewState(job)?.submissions.map(row => receiptDigest(row)) }]));
  return () => {
    assertVersions(value);
    if (receiptLinks.some(digest => !value.decisions.some(row => receiptDigest(row) === digest)))
      throw new Error('Receipt review history changed');
    if (version !== value.verificationVersion || rule !== value.reviewRule || value.flowVersion !== flowVersion
      || flowVersion && value.id !== id) throw new Error('Cannot change delivery verification version');
    if (!version) return;
    if (flowVersion && [...before.keys()].some(key => !value.jobs.some(job => job.id === key && job.kind === 'verification')))
      throw new Error('Missing review history');
    for (const job of value.jobs) {
      if (job.kind !== 'verification') continue;
      const previous = before.get(job.id);
      if (job.executionRule) {
        if (!previous) {
          if (job.status !== 'queued' || job.attempt !== 0 || job.executionProgress || job.baseId !== value.integrated?.snapshot.id
            || job.revisionId !== value.revisionId) throw new Error('Invalid execution review queue');
          continue;
        }
        if (job.executionSeal !== previous.executionSeal && (previous.status !== 'active' || job.status !== 'active'
          || !job.lease || job.lease !== previous.lease || job.revisionId !== value.revisionId || job.baseId !== value.integrated?.snapshot.id
          || !job.executionProgress || !extendsExecution(previous.execution, job.executionProgress)))
          throw new Error('Invalid execution review update');
        if (job.revisionId !== value.revisionId) continue;
        if (previous.status === 'queued' && job.status === 'active') {
          if (!job.lease || job.baseId !== value.integrated?.snapshot.id || job.attempt < 1
            || job.attempt < previous.attempt || job.attempt > previous.attempt + 1
            || value.jobs.some(other => other !== job && other.kind === 'verification'
              && other.revisionId === job.revisionId && other.status !== 'done')) throw new Error('Invalid execution review claim');
        } else if (job.attempt !== previous.attempt || job.status === 'active' && (previous.status !== 'active' || job.lease !== previous.lease)
          || previous.status === 'done' && job.status !== 'done'
          || job.status === 'done' && previous.status !== 'done' && (previous.status !== 'active' || verificationFormat(value) !== 'v3'))
          throw new Error('Invalid execution review transition');
        continue;
      }
      if (job.revisionId !== value.revisionId) continue;
      const state = reviewState(job);
      const retry = job.verifierReviewRetry;
      if (job.reviewDeadline !== previous?.deadline) throw new Error('Verification deadline changed');
      if (previous && previous.feedbackRule !== job.feedbackRule && !(retry?.feedback && previous.status === 'attention'
        && job.status === 'queued' && !previous.retry && previous.seal === retry.previous.seal))
        throw new Error('Feedback rule changed');
      if (previous && previous.ackRule !== job.ackRule && !(retry?.ack && previous.status === 'attention'
        && job.status === 'queued' && !previous.retry)) throw new Error('Receipt rule changed');
      if (previous?.rule === 2 && state?.rule !== 2) throw new Error('Review progress rule changed');
      if (job.status === 'active' && previous?.status === 'queued') {
        const granted = retry ? 2 : 1;
        if (job.attempt !== granted || !job.lease || job.baseId !== value.integrated?.snapshot.id
          || value.jobs.some(other => other !== job && !archivedFor(value, other, job) && other.kind === 'verification' && other.revisionId === job.revisionId
            && other.baseId === job.baseId && (reviewState(other)?.stop || other.status !== 'done')))
          throw new Error('Unapproved verification attempt');
        if (job.reviewSourceId && (!isolatedReview(value, job) || value.approval || (retry?.ack || retry?.feedback
          ? job.failures?.length !== 1 || value.decisions.at(-1)?.id !== retry.approvalId || previous.attempt === 1 && job.sent
          : job.failures?.length || value.decisions.at(-1)?.verifierBindingRetry?.replacementId !== job.id)))
          throw new Error('Superseded verification replacement');
        if (job.receiptSourceId && (!isolatedReview(value, job) || value.approval
          || (retry ? value.decisions.at(-1)?.id !== retry.approvalId
            : value.decisions.at(-1)?.verifierReceiptRetry?.replacementId !== job.id)))
          throw new Error('Invalid receipt review replacement');
        if ((retry?.recount || retry?.feedback) && (!isolatedReview(value, job) || value.approval || job.failures?.length !== 1
          || value.decisions.at(-1)?.id !== retry.approvalId || previous.attempt === 1 && job.sent))
          throw new Error('Review retry no longer current');
        if (previous.attempt !== granted) {
          if (previous.attempt !== granted - 1 || retry && (!previous.retry || previous.seal !== retry.previous.seal
            || !value.decisions.some(row => row.id === retry.approvalId && row.verifierReviewRetry?.jobId === job.id
              && row.verifierReviewRetry.seal === retry.previous.seal))) throw new Error('Missing verification decision');
          job.reviewDeadline = job.receiptRule ? 0 : Date.now() + 600_000;
        }
        if ((job.receiptRule ? job.reviewDeadline !== 0 : !job.reviewDeadline) || (state || retry) && !reviewProgressValid(value, job))
          throw new Error('Missing verification deadline or progress');
      } else if (job.attempt !== (previous?.attempt ?? 0) || (job.status === 'active' && previous?.status !== 'active')
        || (job.status === 'queued' && previous?.status === 'attention' && (!retry || previous.retry || previous.attempt !== 1)))
        throw new Error('Unapproved verification transition');
      if (state?.seal !== previous?.seal || previous?.status === 'active' && job.status === 'done'
        || job.status === 'queued' && previous?.status === 'attention') {
        if (!state || !reviewProgressValid(value, job)) throw new Error('Invalid review progress');
        const retained = new Set(state.submissions.map(row => receiptDigest(row)));
        if (previous?.accepted?.some(key => !retained.has(key)) || Object.entries(previous?.counters ?? {}).some(([id, old]) => {
          const next = state.budgets[id];
          return !next || next.calls < old.calls || next.bytes < old.bytes || next.lookups < old.lookups;
        })) throw new Error('Review history changed');
        if (!job.receiptRule && (job.status === 'active' && !state.stop || job.status === 'done'
          || state.rule === 3 && state.submissions.length > (previous?.accepted?.length ?? 0)) && Date.now() >= job.reviewDeadline!)
          throw new Error('Verification deadline exceeded');
        if (job.status === 'done' && verificationFormat(value) !== 'v3') throw new Error('Invalid verification settlement');
      }
    }
  };
}

export class DirectDeliveryService {
  static consistentVersions = consistentVersions;
  static executionReport = executionReport;
  static saveExecutionProgress(value: DirectDelivery, job: DirectJob, next: Omit<DirectExecutionProgress, 'seal'>,
    previousSeal?: string): DirectExecutionProgress {
    assertVersions(value);
    if (!value.jobs.includes(job) || value.closed || job.executionRule !== 1 || job.status !== 'active' || !job.lease
      || !job.attempt || job.revisionId !== value.revisionId || job.baseId !== value.integrated?.snapshot.id
      || job.executionProgress?.seal !== previousSeal) throw new Error('Stale execution review update');
    const progress = { ...structuredClone(next), seal: executionSeal(value, job, next) };
    const updated = { ...job, executionProgress: progress, executionSeal: progress.seal };
    if (!extendsExecution(job.executionProgress, progress)
      || !consistentVersions({ ...value, jobs: value.jobs.map(row => row === job ? updated : row) }))
      throw new Error('Invalid execution review batch');
    job.executionProgress = progress;
    job.executionSeal = progress.seal;
    return progress;
  }
  static executionRows = executionRows;
  static reviewTeamReport = reviewTeamReport;
  static reviewTeams = reviewTeams;

  /** Called inside modify. Read the current ledger row, never replace sibling journals from a host snapshot. */
  static mergeReviewTeam(value: DirectDelivery, job: DirectJob, next: DirectReviewProgress, previousSeal?: string) {
    const saved = reviewState(job);
    const journals = saved?.teams ?? [];
    const teamId = next.binding.teamId;
    const prior = journals.find(row => row.binding.teamId === teamId);
    if (!teamId || next.rule !== 3 || !value.jobs.includes(job) || job.status !== 'active' || !job.lease
      || value.closed || job.reviewRule !== 3 || job.attempt !== next.attempt || next.deadline !== job.reviewDeadline
      || !clockUpdateAllowed(prior, next, Date.now())
      || !reviewTeams(value, job).some(team => team.id === teamId) || prior?.seal !== previousSeal
      || saved && !reviewProgressValid(value, job) || prior && (prior.fingerprint !== next.fingerprint
        || prior.attempt === next.attempt && (prior.summary || prior.stop) && prior.seal !== next.seal))
      throw new Error('Stale verification team update');
    const merged = aggregateReview(value, job, [...journals.filter(row => row !== prior), structuredClone(next)]);
    if (!reviewProgressValid(value, { ...job, exploration: merged } as DirectJob))
      throw new Error('Invalid verification team update');
    Object.assign(job, { exploration: merged });
    return merged;
  }

  /** The checklist and branch replies never occupy the main response slot. */
  static savePlanningRound(value: DirectDelivery, job: DirectJob, round: Omit<DirectPlanningRound, 'seal'>, previousSeal?: string) {
    const old = job.planningRound;
    const { inputDigest, deadline, branches } = round;
    if (!value.jobs.includes(job) || value.closed || value.reviewRule !== 3 || job.reviewRule !== 3
      || job.kind !== 'planning' || job.status !== 'active' || !job.lease || job.response !== undefined
      || job.revisionId !== value.revisionId || job.changeId && value.change?.jobId !== job.id
      || !digestField(inputDigest) || !Number.isSafeInteger(deadline) || old?.seal !== previousSeal
      || old && (old.seal !== planningSeal(value, job, old) || old.inputDigest !== inputDigest
        || old.deadline !== deadline || old.branches.length !== branches.length)
      || branches.length < 2 || branches.length > 4 || new Set(branches.map(row => row.id)).size !== branches.length)
      throw new Error('Invalid planning round');
    for (const [i, row] of branches.entries()) {
      const before = old?.branches[i];
      if (!textField(row.id) || !textField(row.question) || !['queued', 'active', 'done', 'failed'].includes(row.status)
        || before && (before.id !== row.id || before.question !== row.question
          || before.status === 'active' && row.status === 'queued'
          || before.startedAt !== undefined && before.startedAt !== row.startedAt
          || before.turnId !== undefined && before.turnId !== row.turnId
          || ['done','failed'].includes(before.status) && receiptDigest(row) !== receiptDigest(before))
        || row.status === 'done' && (!textField(row.response) || before?.status !== 'active'
          && before?.status !== 'done' || !Number.isSafeInteger(row.endedAt) || row.endedAt! > deadline
          || before.status === 'active' && Date.now() >= deadline)
        || row.status !== 'done' && row.response !== undefined
        || row.startedAt !== undefined && (!Number.isSafeInteger(row.startedAt) || row.startedAt > deadline
          || row.endedAt !== undefined && row.startedAt > row.endedAt))
        throw new Error('Invalid planning branch transition');
    }
    job.planningRound = { inputDigest, deadline, branches: structuredClone(branches), seal: planningSeal(value, job, round) };
    return job.planningRound;
  }

  static verifierBindingCandidate(value: DirectDelivery, job: DirectJob): boolean {
    const card = value.approval;
    const state = reviewState(job);
    const retry = job.verifierReviewRetry;
    const failed = job.failures?.[1];
    const contract = value.contract;
    if (!card || value.reviewRule || job.reviewRule || job.status !== 'attention' || job.sent || job.lease
      || job.attempt !== 2 || !state || state.attempt !== 2 || state.rule !== 2 || state.stop !== 'budget'
      || state.submissions.length || state.summary || !retry?.recount || retry.previous.submissions.length
      || value.decisions.at(-1)?.id !== retry.approvalId || value.decisions.some(row => row.verifierBindingRetry || row.id === card.id)
      || job.failures?.length !== 2 || failed?.attempt !== 2 || failed.detail !== job.detail
      || job.failures.some(row => Object.keys(row).some(key => !['attempt','detail','at'].includes(key)))
      || !(Date.parse(failed.at) >= state.deadline - 600_000 && Date.parse(failed.at) < state.deadline)
      || card.kind !== 'issue' || card.jobId !== job.id || card.id !== receiptDigest([value.id, job.id, 'recovery', 2, 2])
      || card.summary !== failed.detail || card.recommendedOption || card.options.length !== 2
      || !card.options.some(row => row.id === 'revise' && row.requiresDetail) || !card.options.some(row => row.id === 'cancel')
      || !contract || !approvedContract(value) || !isolatedReview(value, job) || !reviewProgressValid(value, job))
      return false;
    const first = state.pending[0]!;
    const budget = state.budgets[first], prior = retry.recount.budgets[first];
    const calls = (state as ConflictTrace).calls;
    return !!budget && !!prior && prior.stalled === 0 && budget.stalled === 4 && budget.calls === prior.calls + 4
      && state.packages.some(pack => pack.attempt === 2 && pack.id === first)
      && knownDelivery(retry.previous as ConflictTrace) && knownDelivery(state as ConflictTrace)
      && calls.length === 4 && calls[0]?.category === 'lookup'
      && calls[0].digest === receiptDigest(stableJson([state.binding, 'verify_list', { id: 'index', items: [] }]))
      && calls.every(call => call.id === first && call.ok === false && !call.delivered && !call.page
        && !!call.message && !!call.requestId && digestField(call.digest));
  }

  /** No retry flag is added to the old journal. The desktop must replay all inputs and the live grant. */
  static verifierAckCandidate(value: DirectDelivery, job: DirectJob): boolean {
    const state = reviewState(job);
    const card = value.approval;
    const failure = job.failures?.[0];
    const migration = value.decisions.at(-1);
    const source = value.jobs.find(row => row.id === job.reviewSourceId);
    return !!state && !!source && !!card && !!failure && !!job.reviewSourceId && !job.verifierReviewRetry
      && !job.ackRule && job.status === 'attention' && job.attempt === 1 && !job.sent && !job.lease
      && !job.changeId && !job.verificationRecovery && !!migration?.verifierBindingRetry
      && migration.verifierBindingRetry.replacementId === job.id && job.failures?.length === 1 && failure.attempt === 1
      && failure.detail === job.detail && card.summary === failure.detail && !!failure.detail.trim()
      && Object.keys(failure).every(key => ['attempt','at','detail'].includes(key))
      && Date.parse(migration.at) <= state.deadline - 600_000
      && Date.parse(failure.at) >= state.deadline - 600_000 && Date.parse(failure.at) < state.deadline
      && card.id === receiptDigest([value.id, job.id, 'recovery', 1, 1]) && card.kind === 'issue' && card.jobId === job.id
      && !card.recommendedOption && card.options.length === 2 && card.options.some(row => row.id === 'revise' && row.requiresDetail)
      && card.options.some(row => row.id === 'cancel') && !value.decisions.some(row => row.id === card.id)
      && isolatedReview(value, job) && approvedContract(value) && reviewProgressValid(value, source)
      && reviewProgressValid(value, job) && lostLookup(state);
  }

  /** Desktop replays the historical evidence, checks isolation and resolves the new material digest. */
  static verifierReceiptCandidate(value: DirectDelivery, job: DirectJob): boolean {
    const state = reviewState(job);
    const failure = job.failures?.at(-1);
    const card = value.approval;
    if (!state || !card || !failure || job.status !== 'attention' || job.receiptRule || job.reviewRule !== 3
      || job.sent || job.lease || job.receiptReplacementId || job.receiptSourceId
      || state.attempt !== job.attempt || job.attempt !== job.failures!.length || state.stop !== 'timeout'
      || !state.pending.length || state.summary || state.deadline !== job.reviewDeadline || state.deadline <= 0
      || state.deadline > Date.now() || !(Date.parse(failure.at) >= state.deadline)
      || failure.attempt !== job.attempt || failure.detail !== job.detail || card.summary !== failure.detail
      || Object.keys(failure).some(key => !['attempt','at','detail'].includes(key))
      || card.kind !== 'issue' || card.jobId !== job.id || card.recommendedOption
      || card.id !== receiptDigest([value.id, job.id, 'recovery', job.attempt, job.failures!.length])
      || card.options.length !== 2 || !card.options.some(row => row.id === 'revise' && row.requiresDetail)
      || !card.options.some(row => row.id === 'cancel') || value.decisions.some(row => row.id === card.id)
      || !approvedContract(value) || !isolatedReview(value, job) || !reviewProgressValid(value, job)
      || state.teams?.length !== reviewTeams(value, job).length || !state.teams.every(group => timedOutJournal(job, group))) return false;
    const source = value.jobs.find(row => row.id === job.reviewSourceId);
    return !job.reviewSourceId || !!source && reviewProgressValid(value, source);
  }

  /** Eligibility only. The host replays the old sessions and checks isolation, material and authorization. */
  static verifierFeedbackCandidate(value: DirectDelivery, job: DirectJob): boolean {
    const state = reviewState(job);
    const card = value.approval;
    const failure = job.failures?.[0];
    if (!state || !card || !failure || job.status !== 'attention' || job.attempt !== 1 || job.feedbackRule
      || job.receiptRule !== 1 || job.verifierReviewRetry || job.sent || job.lease || job.receiptReplacementId
      || job.failures!.length !== 1 || failure.attempt !== 1 || failure.detail !== job.detail || card.summary !== failure.detail
      || Object.keys(failure).some(key => !['attempt','at','detail'].includes(key))
      || card.kind !== 'issue' || card.jobId !== job.id || card.recommendedOption
      || card.id !== receiptDigest([value.id, job.id, 'recovery', 1, 1])
      || card.options.length !== 2 || !card.options.some(row => row.id === 'revise' && row.requiresDetail)
      || !card.options.some(row => row.id === 'cancel') || value.decisions.some(row => row.id === card.id)
      || !approvedContract(value) || !isolatedReview(value, job) || !reviewProgressValid(value, job)
      || !feedbackStop(value, job, state)) return false;
    const prior = value.jobs.find(row => row.id === job.receiptSourceId);
    const source = value.jobs.find(row => row.id === (prior?.reviewSourceId ?? job.reviewSourceId));
    return (!prior || reviewProgressValid(value, prior)) && (!source || reviewProgressValid(value, source));
  }

  /** The desktop additionally replays the original files and checks current authorization. */
  static verifierReviewRetry(value: DirectDelivery, job: DirectJob): boolean {
    return this.#reviewRetry(value, job, false);
  }

  /** Only a preflight. No retry option exists until the host replays this exact attempt. */
  static verifierBudgetCandidate(value: DirectDelivery, job: DirectJob): boolean {
    return this.#reviewRetry(value, job, true);
  }

  static reviewApproval(value: DirectDelivery, offer?: DirectReviewOffer): DirectApproval | undefined {
    const card = value.approval;
    if (!offer || !card) return card;
    const job = value.jobs.find(row => row.id === card.jobId);
    if (!job) return card;
    if (offer.feedback) {
      const link = offer.feedback;
      const source = value.decisions.find(row => row.verifierReceiptRetry?.replacementId === job.id)?.verifierReceiptRetry;
      const binding = value.decisions.find(row => row.verifierBindingRetry?.replacementId === job.id)?.verifierBindingRetry;
      if (offer.binding || offer.ack || offer.receipt || offer.recount || link.feedbackRule !== 1
        || !this.verifierFeedbackCandidate(value, job) || link.seal !== reviewState(job)!.seal
        || !digestField(link.authorizationDigest) || !digestField(link.basisDigest)
        || source && (source.authorizationDigest !== link.authorizationDigest || source.basisDigest !== link.basisDigest)
        || binding && binding.authorizationDigest !== link.authorizationDigest) return card;
    } else if (offer.receipt) {
      const receipt = offer.receipt;
      const old = value.decisions.find(row => row.verifierBindingRetry?.replacementId === job.id)?.verifierBindingRetry;
      if (offer.binding || offer.recount || offer.ack || receipt.receiptRule !== 1 || !this.verifierReceiptCandidate(value, job)
        || receipt.seal !== reviewState(job)!.seal || !digestField(receipt.authorizationDigest) || !digestField(receipt.basisDigest)
        || old && old.authorizationDigest !== receipt.authorizationDigest) return card;
    } else if (offer.ack) {
      if (offer.binding || offer.recount || offer.ack.ackRule !== 1 || !this.verifierAckCandidate(value, job)
        || offer.ack.seal !== reviewState(job)!.seal || !digestField(offer.ack.authorizationDigest)
        || offer.ack.authorizationDigest !== value.decisions.at(-1)?.verifierBindingRetry?.authorizationDigest) return card;
    } else if (offer.binding) {
      if (offer.binding.rule !== 3 || !digestField(offer.binding.authorizationDigest) || !this.verifierBindingCandidate(value, job)
        || offer.binding.seal !== reviewState(job)!.seal || offer.binding.previousSeal !== job.verifierReviewRetry!.previous.seal)
        return card;
    } else if (!offer.recount || !this.verifierBudgetCandidate(value, job) || !matchingRecount(reviewState(job)!, offer.recount)) return card;
    return { ...card, recommendedOption: 'retry', options: [{ id: 'retry', label: offer.label }, ...card.options] };
  }

  static #reviewRetry(value: DirectDelivery, job: DirectJob, budget: boolean): boolean {
    const card = value.approval;
    const state = reviewState(job);
    const failure = job.failures?.[0] as (NonNullable<DirectJob['failures']>[number] & {
      recoveryBlocked?: boolean; timeout?: unknown; jointInterrupted?: boolean;
    }) | undefined;
    return job.status === 'attention' && job.attempt === 1 && !job.reviewSourceId && !job.sent && !job.lease && !job.changeId
      && !!state && reviewProgressValid(value, job) && (budget ? legacyBudgetStop(state) : safeReviewStop(state))
      && job.failures?.length === 1 && !!failure && failure.attempt === 1 && failure.detail === job.detail
      && !failure.timeout && !failure.jointInterrupted && !failure.recoveryBlocked
      && timelyFailure(state, failure.at)
      && !!card && card.kind === 'issue' && card.jobId === job.id && card.id === receiptDigest([value.id, job.id, 'recovery', 1, 1])
      && (budget ? !card.recommendedOption && card.summary === failure.detail && card.options.length === 2
        && card.options.some(item => item.id === 'revise' && item.requiresDetail) && card.options.some(item => item.id === 'cancel')
        && isolatedReview(value, job)
        : card.options.filter(item => item.id === 'retry').length === 1 && card.options.some(item => item.id === 'retry' && !item.requiresDetail))
      && !value.decisions.some(row => row.id === card.id) && !value.closed && !value.receipt && !value.verification
      && !value.publication && !value.acceptedMissing && !directChangeFenced(value) && !!value.base && !!value.contract
      && deriveExecutionContract(value.contract.value).contractSha256 === job.contractDigest
      && value.jobs.includes(job) && !value.jobs.some(other => other !== job && !archivedFor(value, other, job) && (other.lease || other.status !== 'done'
        || other.id === job.id || other.kind === 'verification' && other.revisionId === job.revisionId
          && other.baseId === job.baseId && !!reviewState(other)?.stop));
  }
  /** Metadata gate. The host must additionally reopen all three frozen attempts. */
  static verifierIdRetry(value: DirectDelivery, job: DirectJob): boolean {
    const state = archivedProgress(job);
    const card = value.approval;
    const read = job.verifierReadRetry;
    if (!read || !state || job.kind !== 'verification' || job.status !== 'attention' || job.verificationVersion !== 2
      || job.attempt !== state.attempt || job.corrections !== 3 || job.verificationDraft || job.verificationRecovery
      || job.verifierIdRetry !== undefined || job.sent || job.response !== undefined || job.changeId || job.revisionId !== value.revisionId
      || !Array.isArray(job.failures) || job.failures.at(-1)?.detail !== job.detail
      || !card || card.kind !== 'issue' || card.jobId !== job.id || !Array.isArray(card.options) || card.details !== job.detail
      || card.id !== receiptDigest([value.id, job.id, 'recovery', job.attempt, job.failures.length])
      || card.options.filter(choice => choice.id === 'retry').length !== 1
      || !card.options.some(choice => choice.id === 'retry' && !choice.requiresDetail)
      || value.decisions.some(row => row.id === card.id || row.verifierIdRetry?.jobId === job.id)
      || value.decisions.at(-1)?.id !== read.approvalId || value.closed || value.receipt || value.verification
      || value.publication || value.acceptedMissing || value.change || value.queuedChangeInputs?.length || !value.base || !value.contract
      || value.jobs.filter(row => row.id === job.id).length !== 1 || !value.jobs.includes(job)
      || value.jobs.some(row => row.lease || row !== job && row.status !== 'done')
      || !digestField(job.baseId) || job.baseId !== value.integrated?.snapshot.id
      || job.contractDigest !== value.contract.digest || deriveExecutionContract(value.contract.value).contractSha256 !== job.contractDigest) return false;
    return readHistoryMatches(value, job, state);
  }

  static verifierIdHistory(value: DirectDelivery, job: DirectJob): boolean {
    const state = job.verifierIdRetry?.previous as ArchivedProgress | undefined;
    return !!state && idHistoryMatches(value, job) && readHistoryMatches(value, job, state);
  }

  /** The original retry option only. The caller must also recheck the frozen objects and authorization. */
  static verifierReadRetry(value: DirectDelivery, job: DirectJob): boolean {
    const card = value.approval;
    const state = archivedProgress(job);
    const failure = job.failures?.at(-1) as (NonNullable<DirectJob['failures']>[number] & {
      recoveryBlocked?: boolean; timeout?: unknown; jointInterrupted?: boolean;
    }) | undefined;
    if (!readRetryCandidate(job) || !state || state.version !== 2 || !failure || usedReadRetry(value, job)
      || job.status !== 'attention' || job.verificationDraft || job.verificationRecovery || job.changeId
      || job.revisionId !== value.revisionId || job.corrections !== 3 || job.sent || job.response !== undefined
      || !card || card.kind !== 'issue' || card.jobId !== job.id || !Array.isArray(card.options)
      || card.id !== receiptDigest([value.id, job.id, 'recovery', job.attempt, job.failures?.length])
      || card.options.filter(choice => choice.id === 'retry').length !== 1
      || !card.options.some(choice => choice.id === 'retry' && !choice.requiresDetail)
      || value.decisions.some(row => row.id === card.id) || value.closed || value.receipt || value.verification
      || value.publication || value.acceptedMissing || directChangeFenced(value) || !value.base || !value.contract
      || value.jobs.filter(row => row.id === job.id).length !== 1 || !value.jobs.includes(job)
      || value.jobs.some(row => row.lease || row !== job && row.status !== 'done')
      || !digestField(job.baseId) || job.baseId !== value.integrated?.snapshot.id
      || job.contractDigest !== value.contract.digest || deriveExecutionContract(value.contract.value).contractSha256 !== job.contractDigest
      || failure.recoveryBlocked || failure.timeout || failure.jointInterrupted || failure.detail !== job.detail
      || failure.detail.split('\n').slice(1).join('\n') !== state.feedback || !priorMigrationMatches(value, job)) return false;
    return sealedAttempt(value, job, state, job.attempt)
      && archivedReadTrace(state, value.contract.value.acceptance.map(row => row.id));
  }
  /** Static part only. The desktop must additionally recompute the legacy fingerprint from the original file port. */
  static verifierMigration(value: DirectDelivery, job: DirectJob): boolean {
    const card = value.approval;
    const state = privateExploration(job);
    const failure = job.failures?.at(-1) as (NonNullable<DirectJob['failures']>[number] & {
      recoveryBlocked?: boolean; timeout?: unknown; jointInterrupted?: boolean;
    }) | undefined;
    return !!state && exhaustedLegacy(state) && !!card && card.kind === 'issue' && card.jobId === job.id
      && card.id === receiptDigest([value.id, job.id, 'recovery', job.attempt, job.failures?.length])
      && card.options.filter(choice => choice.id === 'retry').length === 1
      && card.options.some(choice => choice.id === 'retry' && !choice.requiresDetail)
      && !value.closed && !value.receipt && !value.verification && !value.publication && !value.acceptedMissing
      && !directChangeFenced(value) && !value.decisions.some(row => row.id === card.id)
      && value.jobs.filter(row => row.id === job.id).length === 1 && value.jobs.includes(job)
      && !value.jobs.some(row => row.lease || row.status === 'active' || row.status === 'queued'
        || row.id !== job.id && row.status === 'attention' && row.revisionId === value.revisionId)
      && job.kind === 'verification' && job.status === 'attention' && job.revisionId === value.revisionId
      && !job.verificationVersion && !job.verifierMigration && !usedReadRetry(value, job) && !job.sent && !job.turnId && job.response === undefined
      && !!value.contract && job.contractDigest === value.contract.digest && !!job.baseId && job.baseId === value.integrated?.snapshot.id
      && deriveExecutionContract(value.contract.value).contractSha256 === job.contractDigest
      && !!job.verificationDraft && !job.verificationDraft.rows.length && /^[a-f0-9]{64}$/.test(job.verificationDraft.basis)
      && state.attempt === job.attempt && Number.isSafeInteger(job.attempt) && job.attempt >= 1
      && job.corrections === Math.min(state.corrections, 3)
      && !!failure && failure.attempt === job.attempt && !failure.recoveryBlocked && !failure.timeout && !failure.jointInterrupted
      && failure.detail === job.detail && legacyStalled(failure.detail)
      && legacyTraceMatches(state);
  }
  // A visible choice still needs a matching model failure and a verified workspace at commit.
  static mcpWorkerRetry(value: DirectDelivery, job: DirectJob): boolean {
    const card = value.approval;
    return card?.kind === 'issue' && card.jobId === job.id && job.kind === 'worker'
      && job.status === 'attention' && job.attempt === 1 && job.failures?.length === 1 && job.failures[0]?.attempt === 1
      && job.sent === true && !job.evidenceOnly && !job.corrections && !job.changeId
      && !value.repairPlan?.active?.workerIds.includes(job.id)
      && job.response === undefined && !job.workerReceipt && !job.lease
      && card.options.some(choice => choice.id === 'retry' && !choice.requiresDetail);
  }

  /** The original card stays unmodified by projection. Bind each failed delegation to
   * its actual inputs, including the sealed journals, independently of display text. */
  static delegationBasis(value: DirectDelivery) {
    const { activity, delegationAudit, modelFailures, ...basis } = value;
    return receiptDigest(basis);
  }

  static delegationState(value: DirectDelivery): 'fresh' | 'legacy' | 'ended' | 'blocked' {
    const card = value.approval as (DirectApproval & { delegationAttempt?: string; delegation?: { reason: string; field?: string } }) | undefined;
    if (!card || value.closed || !consistentVersions(value) || value.decisions.some(row => row.id === card.id)
      || Object.hasOwn(card, 'delegationAttempt') || value.delegationAudit !== undefined && !Array.isArray(value.delegationAudit)) return 'blocked';
    const records = value.delegationAudit ?? [];
    if (records.some(row => !row || row.version !== 1 || Object.keys(row).length !== 6 + Number(Object.hasOwn(row, 'stoppedCallId'))
      || Object.hasOwn(row, 'stoppedCallId') && (row.state !== 'ended' || typeof row.stoppedCallId !== 'string'
        || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.stoppedCallId)) || !digestField(row.basis)
      || typeof row.approvalId !== 'string' || typeof row.attempt !== 'string'
      || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.attempt)
      || !['automatic', 'legacy', 'explicit'].includes(row.origin) || !['started', 'ended', 'blocked', 'settled'].includes(row.state)))
      return 'blocked';
    if (value.modelFailures !== undefined && (!Array.isArray(value.modelFailures)
      || value.modelFailures.some(row => !row || !row.fact || typeof row.target !== 'string'))) return 'blocked';
    const latest = records.findLast(row => row.approvalId === card.id);
    if (!Object.hasOwn(card, 'delegation')) return latest ? 'blocked' : 'fresh';
    const notice = card.delegation;
    if (!notice || Array.isArray(notice) || !(notice.reason === 'model-error' && Object.keys(notice).length === 1
      || notice.reason === 'invalid-format' && Object.keys(notice).length === 2
        && ['json','shape','id','detail','handoff','handoff.reason','handoff.evidence','handoff.authority'].includes(notice.field!))) return 'blocked';
    if (value.jobs.some(row => row.lease || row.status === 'active' || row.status === 'queued'
      || row.status === 'attention' && row.id !== card.jobId
      || row.writes?.some(write => write.outcome !== 'succeeded'))) return 'blocked';
    const fault = value.modelFailures?.find(row => row.target === card.id)?.fact;
    if (latest) {
      if (latest.state !== 'ended' || latest.basis !== this.delegationBasis(value)) return 'blocked';
      if (latest.stoppedCallId && (fault?.callId !== latest.stoppedCallId || fault.stopReason !== 'unsafe')) return 'blocked';
      if (fault) {
        const { runtime, role, stage, callId, next, ...transport } = fault;
        if (runtime !== value.runtime || role !== 'chief' || stage !== 'delegation' || next !== 'decision'
          || typeof callId !== 'string' || !isRuntimeModelFailure(transport)
          || transport.stopReason === 'unsafe' && (notice.reason !== 'model-error' || transport.replaySafe || latest.stoppedCallId !== callId)
          || ['storage', 'cancelled', 'authorization', 'retrying'].includes(transport.stopReason)) return 'blocked';
      }
      return 'ended';
    }
    // Pre-audit versions wrote only a final notice after the model returned.
    if (fault
      || Object.keys(card).some(key => !['id','kind','summary','details','options','jobId','recommendedOption','delegation'].includes(key)))
      return 'blocked';
    if (notice.reason === 'model-error') return 'legacy';
    return 'ended';
  }

  static mcpChoices(value: DirectDelivery, offer?: DirectReviewOffer): DirectApproval['options'] {
    const card = this.reviewApproval(value, offer);
    if (!card || !consistentVersions(value) || value.closed || !Object.hasOwn(mcpOptions, card.kind) || value.decisions.some(row => row.id === card.id)
      || directChangeFenced(value) && card.kind !== 'change') return [];
    // Contract cards bind the planning job in their digest and historically omit jobId.
    const job = card.kind === 'contract' ? value.jobs.find(row => row.kind === 'planning' && !row.changeId
      && row.status === 'done' && row.revisionId === value.revisionId && value.draft
      && card.id === contractApprovalId(value, value.draft.digest, row.id)) : value.jobs.find(row => row.id === card.jobId);
    if (!job) return [];
    return card.options.filter(({ id }) => {
      if (!mcpOptions[card.kind].includes(id)) return false;
      if (!job.executionRule && job.verificationVersion === 3 && job.kind === 'verification' && job.status === 'attention')
        return id === 'revise' || id === 'retry' && card.recommendedOption === id
          && ['fresh', 'ended'].includes(this.delegationState(value))
          && (card !== value.approval || DirectDeliveryService.verifierReviewRetry(value, job));
      if (id === 'retry' && protectedReadRetry(value, job))
        return DirectDeliveryService.verifierReadRetry(value, job) || DirectDeliveryService.verifierIdRetry(value, job);
      if (id === 'retry' && needsMigration(job))
        return DirectDeliveryService.verifierMigration(value, job);
      if (id === 'retry-change') return !value.change?.retried && job.status === 'attention' && card.recommendedOption === id;
      if (id === 'retry' && (job.status !== 'attention' || job.kind !== 'delivery' && card.recommendedOption !== id
        && !DirectDeliveryService.mcpWorkerRetry(value, job))) return false;
      if (id === 'approve' && card.kind === 'delivery' || id === 'retry' && job.kind === 'delivery') {
        const verified = verifiedCandidate(value);
        return !value.acceptedMissing && !!verified?.rows.length && verified.rows.every(row => row.status === 'pass')
          && !!value.verificationEvidence && value.verificationEvidence.contractDigest === value.contract?.digest
          && receiptDigest(value.verificationEvidence.rows) === receiptDigest(value.verification?.rows)
          && !!value.verification?.rows.every(row => row.evidence?.length);
      }
      return true;
    }).map(choice => ({ ...choice, requiresDetail: !!choice.requiresDetail
      || ['revise', 'repair-plan', 'repair-investigate', 'retry-change'].includes(choice.id)
      || card.kind === 'delivery' && choice.id === 'repair' }));
  }

  readonly #ledger: DirectDeliveryLedger;

  constructor(root: string) {
    this.#ledger = createDirectDeliveryLedger(root);
  }

  dispose(): void {
    this.#ledger.close();
  }

  current(projectRoot: string): DirectDelivery | undefined {
    return this.#ledger.get<DirectDelivery>(projectRoot);
  }

  view(projectRoot: string): DirectDeliveryView | null {
    const value = this.#ledger.latest<DirectDelivery>(projectRoot);
    return value ? deliveryView(value) : null;
  }

  history(projectRoot: string, identity: string, runtime: RuntimeKind, beforeId?: number): { deliveries: DirectDeliveryView[]; nextCursor?: number } {
    const { values, nextCursor } = this.#ledger.completed<DirectDelivery>(projectRoot, identity, runtime, beforeId);
    return { deliveries: values.map(value => deliveryView(value)), ...(nextCursor === undefined ? {} : { nextCursor }) };
  }

  latest(projectRoot: string): DirectDelivery | undefined {
    return this.#ledger.latest<DirectDelivery>(projectRoot);
  }

  approvedRoles(projectRoot: string, identity: string): DirectRoleRoster | undefined {
    return this.#ledger.latestValue<DirectDelivery, DirectRoleRoster>(projectRoot,
      value => value.identity === identity ? approvedRosterFrom(value) : undefined);
  }

  active(): DirectDelivery[] {
    return this.#ledger.active<DirectDelivery>().map(row => row.value);
  }

  #newDelivery(projectRoot: string, identity: string, runtime: RuntimeKind, input: DirectInput): LedgerDelivery {
    const approvedRoleRoster = this.approvedRoles(projectRoot, identity);
    // v7 timestamp with random rand_a/rand_b and the original RFC variant.
    // Distinct from archived v4 and v8 orders even if version fields are removed.
    const uuid = randomUUID();
    const time = Date.now().toString(16).padStart(12, '0');
    const id = 'direct-' + time.slice(0, 8) + '-' + time.slice(8) + '-7' + uuid.slice(15);
    const value: LedgerDelivery = { id, flowVersion: 'two-roles', verificationVersion: 3, reviewRule: 3,
      requestId: input.id, projectRoot, identity,
      runtime, selfTestProfile: 'worker-test/v1', inputs: [input], jobs: [], activity: [], decisions: [],
      ...(approvedRoleRoster ? { approvedRoleRoster } : {}) };
    enqueue(value, 'planning', '规划', '起草执行契约');
    return value;
  }

  #findTask(projectRoot: string, identity: string, taskId: string): DirectDelivery | undefined {
    return this.#ledger.latestValue<DirectDelivery, DirectDelivery>(projectRoot,
      value => value.identity === identity && value.id === taskId ? value : undefined);
  }

  // Legacy desktop supplements did not reserve IDs after a task closed.
  #findRequest(projectRoot: string, id: string, identity?: string): RequestMatch | 'ambiguous' | undefined {
    let match: RequestMatch | undefined;
    const duplicate = this.#ledger.latestValue<LedgerDelivery, true>(projectRoot, value => {
      if (identity !== undefined && value.identity !== identity) return;
      const external = externalRequest(value, id);
      if (!external && value.requestId !== id && !value.inputs.some(input => input.id === id)
        && !value.changeInputs?.some(input => input.id === id)) return;
      if (match) return true;
      match = { value, ...(external ? { external } : {}) };
    });
    return duplicate ? 'ambiguous' : match;
  }

  #rejectExternalRequest(projectRoot: string, id: string): void {
    this.#ledger.latestValue<LedgerDelivery, never>(projectRoot, value => {
      rejectExternalRequest(value, id);
      return undefined;
    });
  }

  #externalReplay(projectRoot: string, identity: string, request: ExternalRequest, taskId?: string): ExternalDeliveryResult | undefined {
    const match = this.#findRequest(projectRoot, request.id);
    if (!match) return;
    if (match !== 'ambiguous' && match.value.identity === identity
      && match.external?.mode === request.mode && match.external.textDigest === request.textDigest
      && (request.mode === 'submit' || match.value.id === taskId))
      return { ok: true, value: match.value };
    return { ok: false, code: 'request-conflict' };
  }

  findExternal(projectRoot: string, identity: string, id: string, idType: 'taskId' | 'requestId'): ExternalDeliveryResult {
    if (idType === 'taskId') {
      const value = this.#findTask(projectRoot, identity, id);
      return value ? { ok: true, value } : { ok: false, code: 'task-not-found' };
    }
    const match = this.#findRequest(projectRoot, id, identity);
    if (match === 'ambiguous') return { ok: false, code: 'request-conflict' };
    return match ? { ok: true, value: match.value } : { ok: false, code: 'task-not-found' };
  }

  startExternal(projectRoot: string, identity: string, runtime: RuntimeKind, input: ExternalInput): ExternalDeliveryResult {
    const { id, text } = input;
    const value = this.#newDelivery(projectRoot, identity, runtime, { id, text });
    const request: ExternalRequest = { id, mode: 'submit', textDigest: receiptDigest(text) };
    value.externalRequests = [request];
    try {
      const stored = this.#ledger.create(projectRoot, id, value, () => {
        const replay = this.#externalReplay(projectRoot, identity, request);
        if (replay?.ok === false) throw new ExternalAdmissionHalted(replay);
      }).value;
      return { ok: true, value: stored };
    } catch (error) {
      if (error instanceof ExternalAdmissionHalted) return error.result;
      if (error instanceof DirectDeliveryLedgerError && error.code === 'active-delivery') return { ok: false, code: 'active-task' };
      throw error;
    }
  }

  reviseExternal(projectRoot: string, identity: string, taskId: string, input: ExternalInput): ExternalDeliveryResult {
    const task = this.#findTask(projectRoot, identity, taskId);
    if (!task) return { ok: false, code: 'task-not-found' };
    const { id, text } = input;
    const request: ExternalRequest = { id, mode: 'revise', textDigest: receiptDigest(text) };
    const replay = () => this.#externalReplay(projectRoot, identity, request, taskId);
    const previous = replay();
    if (previous) return previous;
    if (task.closed) return { ok: false, code: 'task-closed' };
    try {
      const value = this.modify(task, (current: LedgerDelivery) => {
        const concurrent = replay();
        if (concurrent) throw new ExternalAdmissionHalted(concurrent);
        if (current.contract && current.jobs.some(job => job.kind === 'delivery' && job.attempt > 0))
          throw new ExternalAdmissionHalted({ ok: false, code: 'revision-unavailable' });
        addDeliveryInput(current, { id, text });
        (current.externalRequests ??= []).push(request);
      });
      return { ok: true, value };
    } catch (error) {
      if (error instanceof ExternalAdmissionHalted) return error.result;
      if (error instanceof SupplementLimit) return { ok: false, code: 'revision-unavailable' };
      if (error instanceof DirectDeliveryLedgerError && (error.code === 'stale-delivery' || error.code === 'delivery-not-found'))
        return replay() ?? { ok: false, code: 'task-closed' };
      throw error;
    }
  }

  start(projectRoot: string, identity: string, runtime: RuntimeKind, input: DirectInput): DirectDelivery {
    const previous = this.#ledger.request<DirectDelivery>(projectRoot, input.id);
    if (previous?.identity === identity) {
      rejectExternalRequest(previous, input.id);
      if (receiptDigest(previous.inputs[0]) !== receiptDigest(input) || previous.runtime !== runtime)
        throw new Error('请求标识已用于不同的输入。');
      return previous;
    }
    if (previous) throw new Error('原项目路径已指向另一个目录。');
    const current = this.current(projectRoot);
    const existingChange = (current?.changeInputs?.some(row => row.id === input.id) ? current : undefined)
      ?? this.#ledger.latestValue<DirectDelivery, DirectDelivery>(projectRoot,
        value => value.changeInputs?.some(row => row.id === input.id) ? value : undefined);
    if (existingChange) {
      rejectExternalRequest(existingChange, input.id);
      const original = existingChange.changeInputs!.find(row => row.id === input.id);
      if (existingChange.identity !== identity || existingChange.runtime !== runtime || receiptDigest(original) !== receiptDigest(input))
        throw new Error('请求标识已用于不同的项目或输入。');
      return existingChange;
    }
    if (current) {
      if (current.identity !== identity) throw new Error('原项目路径已指向另一个目录。');
      const previousInput = current.inputs.find(row => row.id === input.id);
      if (previousInput) {
        rejectExternalRequest(current, input.id);
        if (receiptDigest(previousInput) !== receiptDigest(input)) throw new Error('请求标识已用于不同的输入。');
        return current;
      }
      if (current.runtime !== runtime) throw new Error('请切回本交付使用的运行时再补充。');
      return this.modify(current, value => {
        this.#rejectExternalRequest(projectRoot, input.id);
        const duplicate = [...value.inputs, ...(value.changeInputs ?? [])].find(row => row.id === input.id);
        if (duplicate) {
          if (receiptDigest(duplicate) !== receiptDigest(input)) throw new Error('请求标识已用于不同的输入。');
          return;
        }
        addDeliveryInput(value, input);
      });
    }
    const value = this.#newDelivery(projectRoot, identity, runtime, input);
    const stored = this.#ledger.create(projectRoot, input.id, value, () => this.#rejectExternalRequest(projectRoot, input.id)).value;
    if (stored.identity !== identity || stored.runtime !== runtime || receiptDigest(stored.inputs[0]) !== receiptDigest(input))
      throw new Error('请求标识已用于不同的项目或输入。');
    return stored;
  }

  modify(value: DirectDelivery, apply: (current: DirectDelivery) => void): DirectDelivery {
    return this.#ledger.update<DirectDelivery>(value.projectRoot, current => {
      if (current.id !== value.id || current.verificationVersion !== value.verificationVersion || current.flowVersion !== value.flowVersion)
        throw new Error('当前交付已经变更。');
      const validate = guardReviewUpdates(current);
      const previousApproval = current.approval;
      current.activity ??= knownLegacyActivity(current);
      apply(current);
      validate();
      if (directChangeFenced(current) && current.approval && current.approval.kind !== 'change') {
        current.change!.suspendedApproval = current.approval;
        current.approval = previousApproval?.kind === 'change' ? previousApproval : undefined;
      }
      if (current.approval && current.approval.id !== previousApproval?.id) approvalActivity(current.activity, current.approval);
      return current;
    }, value.requestId);
  }

  close(value: DirectDelivery, reason: NonNullable<DirectDelivery['closed']>, apply?: (current: DirectDelivery) => void,
    jointPublication?: string): DirectDelivery {
    return this.#ledger.finish<DirectDelivery>(value.projectRoot, value.requestId, current => {
      const validate = guardReviewUpdates(current);
      if (current.id !== value.id || current.verificationVersion !== value.verificationVersion || current.flowVersion !== value.flowVersion)
        throw new Error('Invalid delivery identity');
      if (reason === 'delivered') this.#requireJointReview(current, jointPublication);
      current.activity ??= knownLegacyActivity(current);
      apply?.(current);
      if (current.flowVersion) {
        validate();
        if (reason === 'delivered') {
          this.#requireJointReview(current, jointPublication);
          if (!current.receipt || !current.publication?.decisionId || !current.decisions.some(row =>
            row.id === current.publication?.decisionId && row.option === 'approve')) throw new Error('Missing delivery approval or receipt');
        }
      }
      current.closed = reason;
      delete current.approval;
      closedActivity(current, current.activity);
      return current;
    });
  }

  #requireJointReview(value: DirectDelivery, reviewed?: string, acceptingMissing = false) {
    if (value.flowVersion && (directChangeFenced(value) || value.queuedChangeInputs?.length || !approvedContract(value)))
      throw new Error('Delivery approval is suspended');
    if (value.verification || value.publication) {
      const format = verificationFormat(value);
      if (format === 'invalid' || format !== 'legacy' && (!reviewed || reviewed !== value.publication?.digest))
        throw new Error('Missing current verification replay');
      if (format === 'v3') {
        const rows = value.verification!.rows;
        const missing = rows.filter(row => row.status === 'missing').map(row => row.id);
        const waiver = value.acceptedMissing;
        if (rows.some(row => row.status === 'defect' || row.status === 'pass' && !row.evidence?.length)
          || acceptingMissing && (!missing.length || !!waiver)
          || !acceptingMissing && (missing.length || waiver) && (!waiver || waiver.candidate !== value.verification!.candidate
            || receiptDigest(waiver.ids) !== receiptDigest(missing)
            || !value.decisions.some(entry => entry.id === waiver.approvalId && entry.actor === 'customer' && entry.option === 'accept-missing')))
          throw new Error('Unresolved review findings');
      }
    } else if (value.verificationVersion === 3) throw new Error('Missing current verification report');
    if (!value.contract?.value.objectives.some(text => text.startsWith('joint/'))) return;
    if (!reviewed || reviewed !== value.publication?.digest || !value.verificationEvidence
      || value.verificationEvidence.contractDigest !== value.contract.digest
      || value.verification?.candidate !== value.integrated?.snapshot.id
      || receiptDigest(value.verificationEvidence.rows) !== receiptDigest(value.verification?.rows))
      throw new Error('Missing current joint verification');
  }

  retry(value: DirectDelivery, jobId: string): DirectDelivery {
    return this.modify(value, current => {
      const job = current.jobs.find(row => row.id === jobId && row.status === 'attention');
      if (!job || current.approval?.jobId !== jobId || !current.approval.options.some(option => option.id === 'retry'))
        throw new Error('这项工单当前不能重试。');
      if (job.kind === 'delivery') this.#requireJointReview(current);
      if (!job.executionRule && job.kind === 'verification' && job.verificationVersion === 3 || needsMigration(job) || protectedReadRetry(current, job))
        throw new Error('Verification migration requires a decision');
      retryExisting(job, job.detail);
      delete current.approval;
    });
  }

  decide(value: DirectDelivery, approvalId: string, option: string, detail: string,
    actor: DirectDelivery['decisions'][number]['actor'],
    applyIssue: (current: DirectDelivery, approval: DirectApproval, option: string, detail: string) => void,
    authorizeMcp?: (current: DirectDelivery) => boolean, jointPublication?: string, offer?: DirectReviewOffer): DirectDelivery {
    const prior = value.decisions.find(decision => decision.id === approvalId);
    if (prior) {
      if (actor === 'mcp' || prior.option !== option || (prior.detail ?? '') !== detail) throw new Error('该决定已签发，不能更改。');
      return value;
    }
    const record = (current: DirectDelivery): DirectApproval => {
      const approval = DirectDeliveryService.reviewApproval(current, option === 'retry' ? offer : undefined);
      if (option === 'accept-missing' || option === 'approve' && approval?.kind === 'delivery'
        || option === 'retry' && current.jobs.some(job => job.id === approval?.jobId && job.kind === 'delivery'))
        this.#requireJointReview(current, jointPublication, option === 'accept-missing');
      if (actor === 'mcp' && (!authorizeMcp || detail.length > 6000 || detail !== detail.trim())
        || authorizeMcp && !authorizeMcp(current))
        throw new Error('该决定已失效。');
      const choices = actor === 'mcp' ? DirectDeliveryService.mcpChoices(current, offer) : approval?.options;
      const choice = choices?.find(row => row.id === option);
      const textReply = actor === 'customer' && option === 'reply' && !!detail;
      if (!approval || approval.id !== approvalId || (!choice && !textReply) || (choice?.requiresDetail && !detail)
        || directChangeFenced(current) && approval.kind !== 'change')
        throw new Error('该决定已经变更，或未填写需要的说明。');
      const job = current.jobs.find(row => row.id === approval.jobId);
      if (option === 'accept-missing' && actor !== 'customer') throw new Error('Customer decision required');
      if (actor === 'delegated' && current.verificationVersion === 3 && approval.recommendedOption !== option)
        throw new Error('Unrecommended decision');
      const review = current.verificationVersion === 3 && job?.kind === 'verification' && !job.executionRule;
      if (current.flowVersion && approval.kind === 'delivery' && option === 'approve'
        && (!job || job.kind !== 'verification' || !current.publication || current.publication.decisionId
          || approval.id !== receiptDigest([current.id, job.id, current.publication.digest])))
        throw new Error('Invalid delivery approval');
      if (job?.executionRule && offer) throw new Error('Invalid independent review grant');
      if (review && job.status === 'attention' && !['retry', 'revise', 'cancel'].includes(option))
        throw new Error('Cannot resume a stopped review without a retry decision');
      if (job?.status === 'attention' && option === 'reply' && protectedReadRetry(current, job))
        throw new Error('A reply cannot authorize another verification attempt');
      if (option === 'retry' && job?.kind === 'verification' && !job.executionRule) {
        const state = privateExploration(job);
        if (review) {
          const previous = reviewState(job);
          if (!previous || (offer ? approval === current.approval || receiptDigest(value.jobs) !== receiptDigest(current.jobs)
            : !DirectDeliveryService.verifierReviewRetry(current, job)) || jointPublication !== previous.seal
            || actor !== 'customer' && approval.recommendedOption !== option)
            throw new Error('Verification retry is unavailable');
          if (!offer?.binding && !offer?.receipt) {
            job.verifierReviewRetry = { approvalId, previous: structuredClone(previous),
              ...(offer?.feedback && { feedback: structuredClone(offer.feedback) }),
              ...(offer?.ack && { ack: structuredClone(offer.ack) }),
              ...(offer?.recount && { recount: structuredClone(offer.recount) }) };
            if (offer?.ack) job.ackRule = 1;
            if (offer?.feedback) job.feedbackRule = 1;
          }
        } else if (protectedReadRetry(current, job)) {
          const previous = archivedProgress(job);
          const idRetry = DirectDeliveryService.verifierIdRetry(current, job);
          if (actor !== 'mcp' || !previous || jointPublication !== previous.seal
            || (idRetry ? !!detail : !DirectDeliveryService.verifierReadRetry(current, job)))
            throw new Error('Verification retry is unavailable');
          const record = { version: 1 as const, taskId: current.id, revisionId: current.revisionId ?? null, jobId: job.id,
            candidateId: job.baseId!, attempt: job.attempt, approvalId, seal: previous.seal,
            previous: structuredClone(previous), turnId: job.turnId };
          if (idRetry) job.verifierIdRetry = { ...record, historyDigest: '' };
          else job.verifierReadRetry = record;
        } else if (needsMigration(job)) {
          if (!state || !DirectDeliveryService.verifierMigration(current, job) || jointPublication !== state.fingerprint
            || actor === 'delegated' && approval.recommendedOption !== option)
            throw new Error('Verification migration is unavailable');
          job.verifierMigration = { version: 2, approvalId, attempt: job.attempt, fingerprint: state.fingerprint, legacy: state };
          job.verificationVersion = 2;
          Object.assign(job, { exploration: { version: 2, migrating: true } });
          delete job.verificationDraft;
        }
      }
      const decision: DirectDelivery['decisions'][number] = { id: approvalId, option, label: choice?.label ?? '补充说明',
        ...(detail ? { detail } : {}), at: new Date().toISOString(), actor };
      if (option === 'retry' && job?.verifierReadRetry?.approvalId === approvalId)
        decision.verifierReadRetry = { jobId: job.id, seal: job.verifierReadRetry.seal };
      if (option === 'retry' && job?.verifierReviewRetry?.approvalId === approvalId)
        decision.verifierReviewRetry = { jobId: job.id, seal: job.verifierReviewRetry.previous.seal };
      current.decisions.push(decision);
      if (decision.verifierReviewRetry && job?.verifierReviewRetry?.recount)
        decision.verifierReviewRetry.recountDigest = recountDigest(current, job, current.decisions.length - 1);
      if (decision.verifierReviewRetry && job?.verifierReviewRetry?.ack)
        decision.verifierReviewRetry.ackDigest = ackHistoryDigest(current, job, current.decisions.length - 1);
      if (decision.verifierReviewRetry && job?.verifierReviewRetry?.feedback)
        decision.verifierReviewRetry.feedbackDigest = feedbackHistoryDigest(current, job, current.decisions.length - 1);
      if (option === 'retry' && job?.verifierIdRetry?.approvalId === approvalId) {
        decision.verifierIdRetry = { jobId: job.id, seal: job.verifierIdRetry.seal };
        job.verifierIdRetry.historyDigest = idHistoryDigest(current, job, current.decisions.length - 1);
        if (!DirectDeliveryService.verifierIdHistory(current, job)) throw new Error('Verification retry history changed');
      }
      decisionActivity(current.activity ??= [], decision);
      const audit = Array.isArray(current.delegationAudit) && current.delegationAudit.findLast(row => row?.approvalId === approvalId);
      if (audit && audit.version === 1 && audit.state === 'started') audit.state = 'settled';
      const saved = Array.isArray(current.modelFailures) && current.modelFailures.find(row => row?.target === approvalId);
      if (saved && saved.fact?.next === 'decision') saved.fact.next = 'inspect';
      delete current.approval;
      return approval;
    };
    if (option === 'cancel') return this.close(value, 'canceled', record);
    return this.modify(value, current => {
      const approval = record(current);
      if (approval.kind === 'change') {
        decideChange(current, approval, option);
        return;
      }
      if (option === 'retry') {
        const job = current.jobs.find(row => row.id === approval.jobId && row.status === 'attention');
        if (!job) throw new Error('原工单已处理。');
        if (offer?.receipt && job.kind === 'verification' && job.verificationVersion === 3) {
          const decision = current.decisions.at(-1)!;
          job.status = 'done';
          const next = enqueue(current, 'verification', job.role, job.title, { baseId: job.baseId });
          next.receiptSourceId = job.id;
          job.receiptReplacementId = next.id;
          decision.verifierReceiptRetry = { ...offer.receipt, jobId: job.id, replacementId: next.id, historyDigest: '' };
          decision.verifierReceiptRetry.historyDigest = receiptHistoryDigest(current, job, current.decisions.length - 1);
          return;
        }
        if (offer?.binding && job.kind === 'verification' && job.verificationVersion === 3) {
          const decision = current.decisions.at(-1)!;
          job.status = 'done';
          decision.verifierBindingRetry = { jobId: job.id, replacementId: '', seal: offer.binding.seal,
            previousSeal: offer.binding.previousSeal, authorizationDigest: offer.binding.authorizationDigest, historyDigest: '' };
          const next = enqueue(current, 'verification', job.role, job.title, { baseId: job.baseId });
          next.reviewSourceId = job.id;
          job.reviewReplacementId = decision.verifierBindingRetry.replacementId = next.id;
          decision.verifierBindingRetry.historyDigest = bindingHistoryDigest(current, job, current.decisions.length - 1);
          return;
        }
        retryExisting(job, detail || job.detail);
        return;
      }
      if (approval.kind === 'contract' && (option === 'revise' || option === 'reply')) {
        reviseApprovedContract(current, detail);
        return;
      }
      if (approval.kind === 'contract' && option === 'approve' && current.draft) {
        const { contract, digest } = current.draft;
        current.approvedRoleRoster = {
          roles: applyRosterChanges(current.approvedRoleRoster?.roles ?? [], contract.roles),
          source: { deliveryId: current.id, contractDigest: digest, decisionId: approvalId },
        };
        current.contract = { value: contract, digest, decisionId: approvalId };
        enqueue(current, 'baseline', '执行', '准备角色权限和代码基线');
        return;
      }
      if (approval.kind === 'delivery' && option === 'approve' && current.publication) {
        current.publication.decisionId = approvalId;
        enqueue(current, 'delivery', '执行', '写回并确认送达');
        return;
      }
      applyIssue(current, approval, option, detail);
    });
  }
}
