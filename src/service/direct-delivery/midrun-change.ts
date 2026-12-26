import { randomUUID } from 'node:crypto';
import type { DirectApproval, DirectChange, DirectChangeReview, DirectDelivery, DirectDeliveryView, DirectFileSnapshot,
  DirectInput, DirectJob } from '../../model/direct-delivery.ts';
import type { DurableExecutionContract, DurableExecutionContractAcceptance, DurableExecutionContractWorkItem } from '../../model/durable-workflow.ts';
import { enqueue, groupedContract, receiptDigest, sourceWorkerJob } from './job-state.ts';
import { applyRosterChanges, approvedRosterFrom } from './role-roster.ts';
import { DirectPlanError } from './reports.ts';

export function directChangeFenced(value: DirectDelivery): boolean {
  return !!value.change && (value.flowVersion === 'two-roles' || value.change.status !== 'clarifying') && !value.closed;
}

export function directChangeAllowsJob(value: DirectDelivery, job: DirectJob): boolean {
  const change = value.change;
  if (job.changeId) return job.changeId === change?.id && job.id === change.jobId
    && (change.status === 'reviewing' || change.status === 'applying');
  if (!directChangeFenced(value)) return true;
  if (change?.status === 'reviewing') return job.kind !== 'delivery';
  return change?.status === 'awaiting-approval' && job.kind === 'worker' && !!job.itemId
    && job.contractDigest === value.contract?.digest && job.revisionId === value.revisionId
    && change.proposal?.affectedItemIds.includes(job.itemId) === false;
}

export function changeView(value: DirectDelivery): DirectDeliveryView['change'] {
  const change = value.change;
  if (!change || value.closed) return;
  const proposed = change.proposal?.contract;
  return { id: change.id, status: change.status, publicationHeld: directChangeFenced(value),
    ...(proposed?.reviewRisk && { reviewMode: proposed.reviewMode, reviewRisk: structuredClone(proposed.reviewRisk) }),
    ...(change.proposal ? { summary: change.proposal.summary, affectedItemIds: change.proposal.affectedItemIds } : {}) };
}

function appendMessage(value: DirectDelivery, change: DirectChange, kind: 'answer' | 'clarification' | 'proposal' | 'notice',
  text: string, approvalId?: string): void {
  const id = receiptDigest([change.id, change.input.id, kind, approvalId ?? null]);
  (value.changeMessages ??= []).push({ id, kind, inputId: change.input.id, text, ...(approvalId ? { approvalId } : {}) });
}

function beginReview(value: DirectDelivery, input: DirectInput, clarification?: DirectChange): void {
  if (!value.contract) throw new Error('该交付现在没有有效契约。');
  const id = clarification?.id ?? 'change-' + randomUUID();
  const task = enqueue(value, 'planning', '规划', '核对执行中的来信', { changeId: id });
  value.change = { id, status: 'reviewing', parentDigest: value.contract.digest, input, jobId: task.id,
    ...(clarification ? { context: [...(clarification.context ?? []), clarification.input] } : {}),
    ...(value.approval ? { suspendedApproval: value.approval } :
      clarification?.suspendedApproval ? { suspendedApproval: clarification.suspendedApproval } : {}) };
  delete value.approval;
}

function nextQueued(value: DirectDelivery, clarification?: DirectChange): void {
  const inputId = value.queuedChangeInputs?.shift();
  if (inputId) {
    const input = value.changeInputs?.find(row => row.id === inputId);
    if (!input) throw new Error('找不到已登记的客户来信。');
    beginReview(value, input, clarification);
  }
}

export function admitChangeInput(value: DirectDelivery, input: DirectInput): void {
  if (value.jobs.some(job => job.kind === 'delivery' && job.attempt > 0))
    throw new Error('原工单已开始写回。请等本次交付结束，再从规划提出新需求。');
  (value.changeInputs ??= []).push(input);
  (value.changeMessages ??= []).push({ id: input.id, kind: 'input', text: input.text });
  if (value.change && value.change.status !== 'clarifying') {
    (value.queuedChangeInputs ??= []).push(input.id);
  } else beginReview(value, input, value.change);
}

function activeChange(value: DirectDelivery, job: DirectJob): DirectChange {
  const change = value.change;
  if (!change || change.id !== job.changeId || change.jobId !== job.id || change.parentDigest !== value.contract?.digest)
    throw new Error('补充需求或原契约已变化，请在当前工单继续。');
  return change;
}

function closeChange(value: DirectDelivery, change: DirectChange, outcome: 'answered' | 'kept' | 'applied', retainedItemIds?: readonly string[]): void {
  (value.changeHistory ??= []).push({ ...change, outcome, ...(retainedItemIds ? { retainedItemIds } : {}) });
  delete value.change;
  value.approval = outcome === 'applied' ? undefined : change.suspendedApproval;
  nextQueued(value);
}

const sorted = <T extends string>(values: readonly T[]) => [...values].sort();
const equals = (first: unknown, second: unknown) => receiptDigest(first ?? null) === receiptDigest(second ?? null);

function normalizeItem(row: DurableExecutionContractWorkItem | undefined) {
  return row && { roleId: row.roleId, paths: sorted(row.paths), dependsOn: sorted(row.dependsOn) };
}

function normalizeAcceptance(row: DurableExecutionContractAcceptance | undefined) {
  return row && { ...row, evidence: sorted(row.evidence), ...(row.paths ? { paths: sorted(row.paths) } : {}) };
}

function overlaps(first: string, second: string): boolean {
  const a = first.toLowerCase().replace(/\/$/, '');
  const b = second.toLowerCase().replace(/\/$/, '');
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

function owners(row: DurableExecutionContractAcceptance | undefined, items: DurableExecutionContract['workItems']): string[] {
  if (!row) return [];
  if (row.workItemId && items.some(item => item.id === row.workItemId)) return [row.workItemId];
  return items.filter(item => row.paths?.some(file => item.paths.some(root => overlaps(file, root)))).map(item => item.id);
}

/** Identify the affected work from signed descriptors, criteria and both versions of the dependency graph. */
export function compareChangeScope(previous: DurableExecutionContract, next: DurableExecutionContract, declared: readonly string[]) {
  const allItems = [...previous.workItems, ...next.workItems];
  const itemIds = new Set(allItems.map(item => item.id));
  if (declared.some(id => !itemIds.has(id))) throw new DirectPlanError([{ field: 'affectedItemIds', message: '必须引用原契约或拟修订契约的工作项 ID。' }]);
  const affected = new Set(declared);
  const objectiveChange = !equals(sorted(previous.objectives), sorted(next.objectives)) || !equals(sorted(previous.outOfScope), sorted(next.outOfScope));
  const teamChange = !equals(previous.reviewTeams, next.reviewTeams);
  const reviewChange = previous.reviewMode !== next.reviewMode || !equals(previous.reviewRisk, next.reviewRisk);
  let requiresApproval = objectiveChange || teamChange || !!previous.reviewMode || !!next.reviewMode;
  if (objectiveChange && !declared.length) for (const id of itemIds) affected.add(id);

  const roleIds = new Set([...previous.roles, ...next.roles].map(role => role.id));
  for (const id of roleIds) {
    const old = previous.roles.find(role => role.id === id);
    const updated = next.roles.find(role => role.id === id);
    if (old && updated && old.duty === updated.duty && equals(sorted(old.writePaths), sorted(updated.writePaths))) continue;
    requiresApproval = true;
    for (const item of allItems.filter(item => item.roleId === id)) affected.add(item.id);
  }

  for (const id of itemIds) {
    const old = normalizeItem(previous.workItems.find(item => item.id === id));
    const updated = normalizeItem(next.workItems.find(item => item.id === id));
    if (!equals(old, updated)) affected.add(id);
    if (old?.roleId !== updated?.roleId || !equals(old?.paths, updated?.paths)) requiresApproval = true;
  }

  const criteria = new Set([...previous.acceptance, ...next.acceptance].map(row => row.id));
  for (const id of criteria) {
    const old = normalizeAcceptance(previous.acceptance.find(row => row.id === id));
    const updated = normalizeAcceptance(next.acceptance.find(row => row.id === id));
    if (equals(old, updated)) continue;
    requiresApproval = true;
    const beforeOwners = owners(old, previous.workItems);
    const afterOwners = owners(updated, next.workItems);
    // Independent verification will reread both changed files and retained proof files on the new candidate.
    const sameIndependentInputs = old?.stage === 'A12b' && updated?.stage === 'A12b' && !old.workItemId && !updated.workItemId
      && old.source === 'candidate-file' && updated.source === 'candidate-file' && old.capability === updated.capability
      && old.paths?.length && equals(old.paths, updated.paths) && equals(old.evidence, updated.evidence)
      && equals(sorted(beforeOwners), sorted(afterOwners));
    if (sameIndependentInputs && beforeOwners.some(item => declared.includes(item))) continue;
    const related = [...beforeOwners, ...afterOwners];
    for (const item of related.length ? related : itemIds) affected.add(item);
  }
  for (const pending of affected) for (const item of allItems) if (item.dependsOn.includes(pending)) affected.add(item.id);
  if (!affected.size && !teamChange && !reviewChange) throw new DirectPlanError([{ field: 'affectedItemIds', message: '实施修订须明确至少一项实际返工。若只是询问，请直接回复。' }]);
  return { requiresApproval, affectedItemIds: [...affected].sort() };
}

function enqueueApply(value: DirectDelivery, change: DirectChange): void {
  const task = enqueue(value, 'baseline', '执行', '核对可沿用回执并准备修订', { changeId: change.id });
  change.jobId = task.id;
  change.status = 'applying';
}

function makeChangeApproval(value: DirectDelivery, change: DirectChange): DirectApproval {
  const proposal = change.proposal!;
  const { contract } = proposal;
  const previous = value.contract!.value;
  const details = [proposal.summary, `原契约摘要 ${change.parentDigest}`, `修订契约摘要 ${proposal.digest}`,
    ...(contract.reviewRisk ? [(contract.reviewMode === 'execution' ? '执行验收' : '独立复核') + ' · ' + contract.reviewRisk.basis] : []),
    `需重新核对的工作项 ${proposal.affectedItemIds.join('、')}`,
    ...contract.objectives, '范围之外', ...contract.outOfScope,
    '修订后的角色与写域', ...contract.roles.map(role => `${role.id} · ${role.duty} · ${role.writePaths.join('、')}`),
    '修订后的验收要求', ...contract.acceptance.map(row => `${row.id} · ${row.behavior}`),
    ...(contract.reviewTeams ?? []).map(team => `${team.id} · ${team.duty} · ${team.criterionIds.join('、')}`),
    ...previous.acceptance.filter(old => !contract.acceptance.some(item => item.id === old.id)).map(row => `移除验收项 ${row.id} · ${row.behavior}`),
  ].join('\n');
  return { id: receiptDigest([value.id, change.id, change.parentDigest, proposal.digest, proposal.affectedItemIds]), kind: 'change',
    summary: '这份补充需求改动了已批准的契约。请决定采用这份修订，或继续原工单。', details, jobId: change.jobId,
    options: [{ id: 'approve-change', label: '批准契约修订' }, { id: 'keep-current', label: '继续原工单' }], recommendedOption: 'approve-change' };
}

export function settleChangeReview(value: DirectDelivery, job: DirectJob, review: DirectChangeReview): void {
  const change = activeChange(value, job);
  if (change.status !== 'reviewing') throw new Error('原规划回合已结算。');
  if (review.kind === 'answer') {
    appendMessage(value, change, 'answer', review.text);
    closeChange(value, change, 'answered');
    return;
  }
  if (review.kind === 'clarify') {
    appendMessage(value, change, 'clarification', review.text);
    change.status = 'clarifying';
    if (!value.flowVersion) {
      value.approval = change.suspendedApproval;
      delete change.suspendedApproval;
    }
    nextQueued(value, change);
    return;
  }
  if (review.kind !== 'change') throw new Error('规划没有给出可处理结果。');
  if (value.flowVersion && !groupedContract(review.draft.contract, review.draft.digest, value.flowVersion))
    throw new DirectPlanError([{ field: 'reviewMode', message: '修订契约的复核方式、依据或分组与当前流程不符。' }]);
  if (!value.flowVersion && value.reviewRule === 3 && !review.draft.contract.reviewTeams?.length)
    throw new DirectPlanError([{ field: 'reviewTeams', message: '修订契约须明确验收分组。' }]);
  const scope = compareChangeScope(value.contract!.value, review.draft.contract, review.affectedItemIds);
  applyRosterChanges(value.approvedRoleRoster?.roles ?? value.contract!.value.roles, review.draft.contract.roles);
  change.proposal = { ...review.draft, ...scope, summary: review.summary };
  if (scope.requiresApproval) {
    change.status = 'awaiting-approval';
    value.approval = makeChangeApproval(value, change);
    appendMessage(value, change, 'proposal', review.summary, value.approval.id);
  } else {
    appendMessage(value, change, 'proposal', review.summary);
    enqueueApply(value, change);
  }
}

export function settleChangeFailure(value: DirectDelivery, job: DirectJob, message: string): void {
  const change = activeChange(value, job);
  value.approval = { id: receiptDigest([value.id, change.id, job.id, 'retry', job.attempt]), kind: 'change',
    summary: '补充需求处理遇到问题，可重试当前工作或继续原工单。', details: message, jobId: job.id,
    options: [{ id: 'retry-change', label: '重试补充需求处理' }, { id: 'keep-current', label: '继续原工单' }],
    recommendedOption: change.retried ? undefined : 'retry-change' };
}

export function decideChange(value: DirectDelivery, approval: DirectApproval, option: string): void {
  const change = value.change;
  const job = value.jobs.find(row => row.id === approval.jobId);
  if (!change || !job) throw new Error('找不到当前修订工单。');
  activeChange(value, job);
  if (option === 'keep-current') {
    if (job.status !== 'done') {
      job.status = 'done';
      delete job.lease;
      job.detail = '保留原已批准工单。';
    }
    appendMessage(value, change, 'notice', '已选择继续原工单。');
    closeChange(value, change, 'kept');
    return;
  }
  if (option === 'retry-change' && job.status === 'attention') {
    change.retried = true;
    job.status = 'queued';
    job.corrections = 0;
    delete job.lease;
    delete job.sent;
    delete job.turnId;
    if (job.kind === 'planning') delete job.response;
    return;
  }
  if (option !== 'approve-change' || change.status !== 'awaiting-approval' || !change.proposal?.requiresApproval)
    throw new Error('该修订决定已失效。');
  change.decisionId = approval.id;
  enqueueApply(value, change);
}

function compatibleSource(value: DirectDelivery, job: DirectJob): boolean {
  const proposal = value.change?.proposal;
  if (!proposal || !job.itemId || !sourceWorkerJob(value, job) || proposal.affectedItemIds.includes(job.itemId)) return false;
  const previous = value.contract?.value.workItems.find(item => item.id === job.itemId && item.roleId === job.role);
  const next = proposal.contract.workItems.find(item => item.id === job.itemId && item.roleId === job.role);
  return !!previous && !!next && equals(normalizeItem(previous), normalizeItem(next));
}

export function reusableChangeJobIds(value: DirectDelivery): string[] {
  return value.jobs.filter(job => !job.evidenceOnly && compatibleSource(value, job)).map(job => job.id);
}

export function completeChangeApply(value: DirectDelivery, job: DirectJob, reconstructed: {
  base: DirectFileSnapshot; snapshot: DirectFileSnapshot; sourceJobIds: readonly string[]; itemIds: readonly string[];
}): void {
  const change = activeChange(value, job);
  const old = value.contract!;
  const proposal = change.proposal;
  if (change.status !== 'applying' || !proposal || value.flowVersion && (!proposal.requiresApproval
    || !groupedContract(proposal.contract, proposal.digest, value.flowVersion)
    || change.decisionId !== makeChangeApproval(value, change).id)
    || (proposal.requiresApproval && !value.decisions.some(row =>
    row.id === change.decisionId && row.option === 'approve-change'))) throw new Error('没有当前修订的有效批准。');
  if (value.base && value.base.id !== reconstructed.base.id) throw new Error('重建候选与已批准的项目基线不一致。');
  const eligible = new Set(reusableChangeJobIds(value));
  const sources = new Set(reconstructed.sourceJobIds);
  const retained = new Set(reconstructed.itemIds);
  const sourceItems = new Set(value.jobs.filter(row => sources.has(row.id)).map(row => row.itemId));
  if ((retained.size ? reconstructed.snapshot.operationId !== `${job.id}-attempt-${job.attempt}` : reconstructed.snapshot.id !== reconstructed.base.id)
    || sources.size !== reconstructed.sourceJobIds.length || retained.size !== reconstructed.itemIds.length
    || [...sources].some(id => !eligible.has(id)) || sourceItems.size !== retained.size || [...retained].some(id => !sourceItems.has(id))
    || [...retained].some(id => !proposal.contract.workItems.find(item => item.id === id)?.dependsOn.every(dependency => retained.has(dependency))))
    throw new Error('可沿用的实际回交与修订的工作项、依赖或基线不一致。');
  const evidenceJobs = value.jobs.filter(row => row.evidenceOnly && row.itemId && retained.has(row.itemId) && compatibleSource(value, row));
  const inherited = !change.decisionId && proposal.digest !== old.digest ? approvedRosterFrom(value) : undefined;
  if (!change.decisionId && proposal.digest !== old.digest && !inherited) throw new Error('原项目角色批准来源无法核对。');
  if (change.decisionId) {
    const proposedRoles = new Map(proposal.contract.roles.map(role => [role.id, role.duty]));
    value.approvedRoleRoster = { roles: applyRosterChanges(value.approvedRoleRoster?.roles ?? old.value.roles, proposal.contract.roles)
      .map(role => ({ ...role, duty: proposedRoles.get(role.id) ?? role.duty })),
    source: { deliveryId: value.id, contractDigest: proposal.digest, decisionId: change.decisionId } };
  }
  (value.superseded ??= []).push({ contract: old, verification: value.verification, candidateId: value.integrated?.snapshot.id,
    publication: value.publication, acceptedMissing: value.acceptedMissing });
  if (change.decisionId) value.contract = { value: proposal.contract, digest: proposal.digest, decisionId: change.decisionId };
  else if (inherited) {
    value.approvedRoleRoster ??= inherited;
    value.contract = { value: proposal.contract, digest: proposal.digest,
      roleReuse: { ...inherited.source, rosterDigest: receiptDigest(inherited.roles) },
      reusedScope: { parentDigest: old.digest,
        signature: old.decisionId ? { decisionId: old.decisionId, digest: old.digest } : old.reusedScope?.signature } };
  } else value.contract = { ...old, value: proposal.contract, digest: proposal.digest };
  value.draft = { contract: proposal.contract, digest: proposal.digest };
  value.revisionId = change.id;
  value.retainedWorkerJobIds = [...sources, ...evidenceJobs.map(row => row.id)];
  value.base = reconstructed.base;
  value.integrated = { snapshot: reconstructed.snapshot, itemIds: [...retained] };
  delete value.verification;
  if (value.flowVersion) delete value.verificationEvidence;
  delete value.publication;
  delete value.acceptedMissing;
  for (const previous of value.jobs) if (previous.id !== job.id && previous.status !== 'done') {
    previous.status = 'done';
    previous.detail = '原工作项已转入修订，历史记录保留。';
    delete previous.lease;
  }
  appendMessage(value, change, 'notice', `已采用修订。沿用已核对工作项：${retained.size ? [...retained].join('、') : '无'}。`);
  closeChange(value, change, 'applied', [...retained]);
}
