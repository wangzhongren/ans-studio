import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { DIRECT_EXECUTION_JOB_KINDS, type DirectApproval, type DirectDelivery, type DirectDeliveryResult, type DirectDeliveryView,
  type DirectJob } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContractWorkItem, DurableResult } from '../../src/model/durable-workflow.ts';
import type { ProjectConfig } from '../../src/model/role.ts';
import type { ClaimFileWriteFn, PromptImage, RuntimeKind } from '../../src/model/runtime.ts';
import {
  approvedRosterFrom, assignmentReport, candidateProofs, completeChangeApply, deliveryView, deriveExecutionContract, directChangeAllowsJob,
  directChangeFenced, DirectDeliveryService, DirectPlanError, DirectReportError, displayContract, enqueue,
  preservePlanRequirements, readChangeReview, readPlan, readyItems, receiptDigest, recordDeliveryActivity, reusableChangeJobIds,
  reviseApprovedContract, roleRosterDigest, settleChangeFailure, settleChangeReview, settlePlanningContract, verificationReport, workerReport,
} from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { RuntimeAdapterFactoryOptions } from '../../src/pipeline/orchestration/run-role.ts';
import { changeReviewPrompt, directDecisionScope, hasChangeReviewWork, isChangeReview, replayCandidates } from './direct-delivery-change.ts';
import { coversFile, isAddress, isDigest, portableFilePath } from './direct-delivery-file-store.ts';
import { createDirectFilePort, directContractPathAllowed, directFileDeliveryDigest } from './direct-delivery-files.ts';
import { persistApprovedProjectRoles } from './direct-delivery-role-store.ts';
import { DirectRoleRunError, runDirectRole, type DirectRoleInput } from './direct-delivery-roles.ts';
import type { DesktopOperatorChannelFn, DesktopShellArming } from './operator-channel.ts';

export interface DirectDeliveryProjectPorts {
  project: ProjectConfig;
  isCurrent?: () => boolean;
  runtimeOptions?: RuntimeAdapterFactoryOptions;
  shellOperatorChannel?: DesktopOperatorChannelFn;
  shellArming?: DesktopShellArming;
  decide?: (input: { delivery: DirectDeliveryView; approval: DirectApproval; recommendedOption: string;
    allowedOptions: DirectApproval['options']; signal: AbortSignal; scope?: ReturnType<typeof directDecisionScope>;
    isApprovalCurrent?: () => boolean }) =>
    Promise<{ id: string; detail?: string } | undefined>;
}

export type DirectDeliveryStart = { projectRoot: string; requestId: string; requirement: string;
  runtime: RuntimeKind; images?: readonly PromptImage[] };

type HostOptions = { root: string; runRole?: typeof runDirectRole; files?: ReturnType<typeof createDirectFilePort> };
type JobContext = { value: DirectDelivery; job: DirectJob; ports: DirectDeliveryProjectPorts; signal: AbortSignal };
type Pump = { abort: AbortController; ports: DirectDeliveryProjectPorts; pending?: DirectDeliveryProjectPorts; promise: Promise<void> };

const roleIds = { planning: 'chief', assignment: 'convener', verification: 'verifier' } as const;
const maxRevisions = 3;
const maxWorkers = 4;
const roleTimeoutMs = 10 * 60 * 1000;
const message = (error: unknown) => error instanceof Error ? error.message.slice(0, 6000) : '应用未能结算本工单。';
const failure = (code: string, detail: string) => ({ ok: false as const, code, message: detail });
const success = <T>(value: T) => ({ ok: true as const, value });

function unwrap<T>(result: DurableResult<T>): T {
  if (!result.ok) throw new Error(result.message, { cause: result });
  return result.value;
}

function workspace(root: string) {
  if (!path.isAbsolute(root)) throw new Error('请选择项目目录。');
  const selected = lstatSync(root);
  if (!selected.isDirectory() || selected.isSymbolicLink()) throw new Error('项目必须指向真实目录。');
  const canonical = realpathSync(root);
  const stat = lstatSync(canonical);
  return { root: canonical, identity: receiptDigest([canonical, stat.dev, stat.ino, stat.birthtimeMs]) };
}

function identityFor(root: string, ports?: DirectDeliveryProjectPorts) {
  const selected = workspace(root);
  if (ports && (ports.isCurrent?.() === false || workspace(ports.project.projectRoot).identity !== selected.identity))
    throw new Error('项目已切换，请在原项目中继续。');
  return selected;
}

function jobPending(job: DirectJob): boolean {
  return job.status === 'queued' || job.status === 'active' || job.status === 'attention';
}

function assignment(value: DirectDelivery, items: readonly string[], instructions?: string, testPaths?: string[]): void {
  if (!items.length || !value.integrated) throw new Error('没有实际可派的工作项。');
  const evidenceOnly = testPaths !== undefined;
  const revisionInstructions = value.revisionId && value.jobs.findLast(job =>
    job.kind === 'baseline' && !job.changeId && job.revisionId === value.revisionId)?.instructions;
  enqueue(value, 'assignment', '执行', evidenceOnly ? '组织原属主补证' : '组织获批工作项',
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
    summary: hasRecovery ? '执行契约格式仍有错误。可从原工单带着草案和字段清单再修订一轮。'
      : '额外修订已用完，执行契约仍未通过格式校验。可以结束并保留记录，也可补充说明后重新规划。',
    details: job.detail,
    options: [
      ...hasRecovery ? [{ id: 'repair-plan', label: '带原草案继续修订' }] : [],
      { id: 'cancel', label: '结束并保留记录' },
    ],
    recommendedOption: hasRecovery ? 'repair-plan' : untouchedPlanning(value) ? 'cancel' : undefined,
  };
}

function question(value: DirectDelivery, job: DirectJob): DirectApproval {
  if (planningFormatExhausted(job)) return planningQuestion(value, job);
  const delivery = job.kind === 'delivery';
  return { id: receiptDigest([value.id, job.id, 'recovery', job.attempt, job.failures?.length]), kind: 'issue', jobId: job.id,
    summary: delivery ? '文件写回需要核对，请处理报告中的冲突后从此工单继续。' : '这项工单需要处置。', details: job.detail,
    options: [{ id: 'retry', label: delivery ? '核对后继续写回' : '从原工单重试' },
      ...delivery ? [] : [{ id: 'revise', label: '返回规划调整契约', requiresDetail: true }, { id: 'cancel', label: '结束交付' }]],
    ...delivery ? {} : { recommendedOption: (job.failures?.length === 1 && (!job.sent || !!job.response)) ? 'retry' : undefined },
  };
}

function delegatedOptions(value: DirectDelivery, approval: DirectApproval): DirectApproval['options'] {
  const option = approval.recommendedOption;
  const allowed = option === 'approve' && approval.kind !== 'issue' || approval.kind === 'issue'
    && (option === 'repair' || option === 'retry' || option === 'repair-plan'
      || (option === 'cancel' && untouchedPlanning(value) && value.jobs.some(job => job.id === approval.jobId && job.recoveredPlan && planningFormatExhausted(job))))
    || approval.kind === 'change' && (option === 'approve-change' || option === 'retry-change');
  return allowed ? approval.options.filter(row => row.id === option) : [];
}

function criterionItems(value: DirectDelivery, ids: readonly string[], shellOnly = false): string[] {
  const contract = value.contract!.value;
  const items = new Set<string>();
  for (const rule of contract.acceptance.filter(row => ids.includes(row.id))) {
    if (shellOnly && rule.capability !== 'module-shell') continue;
    if (rule.workItemId) items.add(rule.workItemId);
    for (const file of rule.paths ?? []) {
      const owner = [...contract.workItems].reverse().find(item => coversFile(file, item.paths));
      if (owner) items.add(owner.id);
    }
  }
  return [...items];
}

function repairEvidence(value: DirectDelivery, ids: readonly string[]): { itemIds: string[]; testPaths?: string[] } {
  const rows = value.verification!.rows.filter(row => ids.includes(row.id));
  const evidenceOnly = rows.length > 0 && rows.every(row => row.status === 'missing'
    && value.contract?.value.acceptance.find(rule => rule.id === row.id)?.capability === 'module-shell');
  if (!evidenceOnly) return { itemIds: criterionItems(value, ids) };
  const pending = rows.filter(row => row.retestPaths?.length);
  return { itemIds: criterionItems(value, pending.map(row => row.id), true),
    testPaths: [...new Set(pending.flatMap(row => row.retestPaths ?? []))] };
}

function verificationQuestion(value: DirectDelivery, job: DirectJob): DirectApproval {
  const rows = value.verification!.rows.filter(row => row.status !== 'pass');
  const defects = rows.some(row => row.status === 'defect');
  const ids = rows.map(row => row.id);
  const canRepair = repairEvidence(value, ids).itemIds.length > 0;
  return { id: receiptDigest([value.id, job.id, value.verification]), kind: 'issue', jobId: job.id,
    summary: defects ? '独立验收发现缺陷。' : '独立验收有证据缺项，请选择如何继续。',
    details: rows.map(row => `${row.id} · ${row.detail}`).join('\n'),
    options: [
      ...canRepair ? [{ id: 'repair', label: defects ? '原属主返工' : '请原属主补证' }] : [],
      ...defects ? [] : [{ id: 'accept-missing', label: '接受这些未验证项' }],
      { id: 'revise', label: '返回规划调整契约', requiresDetail: true }, { id: 'cancel', label: '结束交付' },
    ], recommendedOption: canRepair && value.jobs.filter(row => row.kind === 'verification').length === 1 ? 'repair' : undefined,
  };
}

function publicationCard(value: DirectDelivery, verificationId: string): void {
  const draft = value.publication!;
  const accepted = value.acceptedMissing;
  value.approval = { id: receiptDigest([value.id, verificationId, draft.digest]), kind: 'delivery', recommendedOption: 'approve',
    jobId: verificationId, summary: '验收已结算。批准后应用将写回下列候选文件。',
    details: [value.verification!.summary, ...value.verification!.rows.map(row => `${row.id} · ${row.status === 'pass' ? '已通过' : '未验证'} · ${row.detail}`),
      ...accepted ? ['已明确接受未验证项 ' + accepted.ids.join('、')] : [],
      '验收候选 ' + draft.snapshot.candidateId, '交付摘要 ' + draft.digest, ...draft.snapshot.changes.map(change => change.path)].join('\n'),
    options: [{ id: 'approve', label: '批准写回并送达' }, { id: 'repair', label: '退回执行处理', requiresDetail: true },
      { id: 'cancel', label: '结束交付' }],
  };
}

export class DesktopDirectDelivery {
  readonly #service: DirectDeliveryService;
  readonly #files: ReturnType<typeof createDirectFilePort>;
  readonly #runRole: typeof runDirectRole;
  readonly #pumps = new Map<string, Pump>();
  readonly #reviewPumps = new Map<string, Pump>();
  readonly #delegation = new Set<string>();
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
    return deliveryView(value, live ? this.#liveRoleLeases : undefined);
  }

  async close(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;
    const pumps = [...this.#pumps.values(), ...this.#reviewPumps.values()];
    for (const pump of pumps) pump.abort.abort();
    await Promise.allSettled(pumps.map(pump => pump.promise));
    this.#service.dispose();
  }

  async start(input: DirectDeliveryStart, ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(input.projectRoot, ports);
      if (!isAddress(input.requestId) || !input.requirement.trim() || input.requirement.length > 32_000)
        throw new Error('请填写有效项目需求（不超过 32000 字）。');
      const images = input.images;
      if (images && (images.length > 8 || images.reduce((total, image) => total + image.data.length, 0) > 32 * 1024 * 1024
        || images.some(image => image.type !== 'image' || !/^image\/(?:png|jpeg|webp|gif)$/.test(image.mimeType)
        || typeof image.data !== 'string' || image.data.length > 8 * 1024 * 1024 || !/^[\w+/]+={0,2}$/.test(image.data))))
        throw new Error('需求附件格式无效或超过大小上限。');
      const value = this.#service.start(root, identity, input.runtime, { id: input.requestId, text: input.requirement,
        ...(images?.length ? { images: [...images] } : {}) });
      if (!value.closed) this.#kick(root, ports);
      return success(this.#view(value));
    } catch (error) { return failure('delivery-start-rejected', message(error)); }
  }

  async read(projectRoot: string, ports?: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.latest(root);
      if (value && value.identity !== identity) return failure('delivery-project-changed', '原项目路径已指向另一个目录。');
      const running = this.#pumps.get(root);
      const reviewing = this.#reviewPumps.get(root);
      if (value && !value.closed && ports && (!running || running.ports.isCurrent?.() === false
        || hasChangeReviewWork(value) && (!reviewing || reviewing.ports.isCurrent?.() === false))) this.#kick(root, ports);
      return success(value ? this.#view(value) : null);
    } catch (error) { return failure('delivery-read-rejected', message(error)); }
  }

  resume(ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    return this.read(ports.project.projectRoot, ports);
  }

  async retry(projectRoot: string, jobId: string, ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.current(root);
      if (!value || value.identity !== identity || value.approval?.jobId !== jobId) throw new Error('原工单已变更。');
      return this.decide(root, value.id, value.approval.id, 'retry', '', ports);
    } catch (error) { return failure('delivery-retry-rejected', message(error)); }
  }

  async decide(projectRoot: string, deliveryId: string, approvalId: string, option: string, detail: string | undefined,
    ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
    try {
      const { root, identity } = identityFor(projectRoot, ports);
      const value = this.#service.latest(root);
      if (!value || value.id !== deliveryId || value.identity !== identity) throw new Error('该请求与当前交付不一致。');
      const note = detail?.trim() ?? '';
      if (note.length > 6000) throw new Error('说明不能超过 6000 字。');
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
          if (option !== 'reply') throw new Error('原工单的一次额外格式修订已经用完。');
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
        if (option !== 'reply') throw new Error('写回已经开始，请返回原写回工单继续。');
        job.detail = [job.detail, '客户说明：' + detail].filter(Boolean).join('\n');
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
      if (option === 'accept-missing' && current.verification && current.publication && job?.kind === 'verification'
        && current.verification.rows.every(row => row.status !== 'defect')) {
        const ids = current.verification.rows.filter(row => row.status === 'missing').map(row => row.id);
        if (!ids.length) throw new Error('没有待处理的证据缺项。');
        current.acceptedMissing = { candidate: current.verification.candidate, approvalId, ids };
        current.publication.reportDigest = receiptDigest([current.verification, current.acceptedMissing]);
        current.publication.digest = directFileDeliveryDigest(current.id, current.contract!.digest, current.publication.reportDigest, current.publication.snapshot);
        publicationCard(current, job.id);
        return;
      }
      if (option === 'repair' && current.verification) {
        const rows = current.verification.rows.filter(row => row.status !== 'pass');
        const { itemIds: ids, testPaths } = repairEvidence(current, rows.map(row => row.id));
        const fallback = current.publication?.snapshot.changes.flatMap(change =>
          [...current.contract!.value.workItems].reverse().find(item => coversFile(change.path, item.paths))?.id ?? []) ?? [];
        const itemIds = ids.length ? ids : [...new Set(fallback)].slice(0, 1);
        if (!itemIds.length) throw new Error('没有已批准的文件属主，请提交契约修订。');
        assignment(current, testPaths ? itemIds : itemIds.slice(0, 1), detail || approval.details, testPaths);
        delete current.verification;
        delete current.publication;
        delete current.acceptedMissing;
        return;
      }
      throw new Error('这些记录不足以执行该决定。');
    });
  }

  #kick(root: string, ports: DirectDeliveryProjectPorts): void {
    if (this.#closing) return;
    const current = this.#service.current(root);
    const suspendedApproval = current?.change?.suspendedApproval;
    if (suspendedApproval) this.#delegation.delete(suspendedApproval.id);
    this.#schedule(root, ports, false);
    if (hasChangeReviewWork(current)) this.#schedule(root, ports, true);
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
        if (job.sent && !job.response) this.#attention(job, '上次请求可能已发给模型，应用没有收到可核对的回交。核对后可在原工单重试。');
        else job.status = 'queued';
      }
    });
    while (!signal.aborted && ports.isCurrent?.() !== false) {
      let value = this.#service.current(root);
      if (!value || value.identity !== selected.identity) return;
      const attention = !review && !directChangeFenced(value) && value.jobs.find(job => job.status === 'attention');
      if (!value.approval && attention) value = this.#service.modify(value, current => { current.approval = question(current, attention); });
      if (attention && planningFormatExhausted(attention) && value.approval?.kind === 'issue' && value.approval.jobId === attention.id
        && value.approval.options.some(option => option.id === 'retry')) {
        value = this.#service.modify(value, current => { current.approval = planningQuestion(current, attention); });
      }
      const snapshot = value;
      const queued = snapshot.jobs.filter(job => job.status === 'queued' && inLane(job) && directChangeAllowsJob(snapshot, job));
      if (value.approval && !review && (value.approval.kind !== 'change' || !queued.length)) {
        const approval = value.approval;
        const recommendedOption = approval.recommendedOption;
        const allowedOptions = delegatedOptions(value, approval);
        if (!ports.decide || !recommendedOption || !allowedOptions.length || this.#delegation.has(approval.id)) return;
        this.#delegation.add(approval.id);
        try {
          const isApprovalCurrent = () => {
            if (this.#closing || signal.aborted || ports.isCurrent?.() === false) return false;
            const current = this.#service.current(root);
            return current?.id === snapshot.id && current.revisionId === snapshot.revisionId && current.approval?.id === approval.id;
          };
          const choice = await ports.decide({ delivery: this.#view(value), approval, recommendedOption, allowedOptions,
            signal: AbortSignal.any([signal, AbortSignal.timeout(roleTimeoutMs)]), scope: directDecisionScope(snapshot),
            isApprovalCurrent });
          if (!choice || !allowedOptions.some(option => option.id === choice.id)
            || (choice.id === 'repair-plan' || choice.id === 'cancel' || choice.id === 'retry-change') && !choice.detail?.trim()
            || signal.aborted || ports.isCurrent?.() === false) return;
          if (identityFor(root, ports).identity !== selected.identity) return;
          this.#decision(value, approval.id, choice.id, choice.detail?.trim().slice(0, 6000) ?? '', 'delegated');
          continue;
        } catch { return; }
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
      if (workspace(value.projectRoot).identity !== value.identity) return false;
      const current = this.#service.current(value.projectRoot);
      return current?.id === value.id && current.revisionId === job.revisionId
        && (job.kind !== 'delivery' || !directChangeFenced(current))
        && current.jobs.some(row => row.id === job.id && row.lease === job.lease && row.status === 'active');
    } catch { return false; }
  }

  #modify(context: JobContext, apply: (value: DirectDelivery, job: DirectJob) => void): DirectDelivery {
    if (!this.#current(context)) throw new Error('项目或工单已切换。');
    return this.#service.modify(context.value, current => {
      const job = current.jobs.find(row => row.id === context.job.id && row.lease === context.job.lease && row.status === 'active');
      if (!job) throw new Error('工单已经变更。');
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
        this.#attention(job, message(error));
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
    const roleSignal = AbortSignal.any([signal, AbortSignal.timeout(roleTimeoutMs)]);
    const turnText = [prompt, job.instructions && '本工单说明：\n' + job.instructions, job.detail && '前次应用反馈，请原位修正：\n' + job.detail]
      .filter(Boolean).join('\n\n');
    const roleWorking = job.kind === 'planning' || job.kind === 'verification';
    const activityKind = job.kind === 'planning' && !job.changeId ? 'planning-started'
      : job.kind === 'verification' ? 'verification-started' : undefined;
    try {
      const response = await this.#runRole({ ...options, project: ports.project, runtime: value.runtime, roleId, runtimeOptions: ports.runtimeOptions,
        signal: roleSignal, prompt: turnText,
        shellOperatorChannel: ports.shellOperatorChannel && (request => ports.shellOperatorChannel!(request,
          { roleId, projectRoot: value.projectRoot, runtime: value.runtime, signal: roleSignal, turnText: turnText.slice(0, 4096) })), shellArming: ports.shellArming,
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
      shell ? 'Worker 可对自己写的 JavaScript 运行受授权的 node --check。需要它的条目用 scope=self-test、capability=module-shell、source=task-command、evidence=["command-receipt"]、workItemId，不填 paths。独立验收也会复核实际回执。' : '当前项目无法取命令回执。只拟定可从候选文件核实的要求。',
      '应用可查阅候选文本和 SHA-256。不要指定 Git、浏览器运行、安装依赖或构建回执，不要在验收标准中填命令字段。',
      '客户原文和补充（按先后顺序）：', ...value.inputs.map(input => input.text),
      ...planRepairContext(job),
    ].join('\n');
    const images = value.inputs.flatMap(input => input.images ?? []);
    const text = await this.#role(context, roleIds.planning, prompt, { images });
    const draft = readPlan(text, (file, use) => directContractPathAllowed(value.projectRoot, file, use), shell);
    preservePlanRequirements(draft.contract, job.failedPlans ?? []);
    this.#done(context, '执行契约已回交，等待开工决定。', (current, job) => {
      if (roster) current.approvedRoleRoster ??= roster;
      recordDeliveryActivity(current, 'planning-completed', job.id);
      if (settlePlanningContract(current, draft, job.id)) job.detail = '执行契约已回交，沿用本项目获批角色和写域。';
    });
  }

  async #reviewChange(context: JobContext): Promise<void> {
    const { value, job, ports } = context;
    const change = value.change;
    if (!change || change.id !== job.changeId || change.status !== 'reviewing')
      throw new Error('待辨别的工单消息已经变化。');
    const shell = !!ports.shellOperatorChannel;
    const response = await this.#role(context, roleIds.planning, changeReviewPrompt(value, change, shell),
      { images: [...(change.context ?? []), change.input].flatMap(input => input.images ?? []) });
    const review = readChangeReview(response, (file, use) => directContractPathAllowed(value.projectRoot, file, use), shell);
    this.#done(context, '规划已回交本次执行中的消息。', (current, row) => settleChangeReview(current, row, review));
  }

  async #applyChange(context: JobContext): Promise<void> {
    const { value, job } = context;
    const change = value.change;
    if (!change?.proposal || change.id !== job.changeId || change.status !== 'applying')
      throw new Error('已确认的工单变更已经变化。');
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
    this.#done(context, '已从原工单恢复可核对的回交。', (current, row) => {
      completeChangeApply(current, row, { base, snapshot: carried.snapshot, sourceJobIds: carried.taskIds, itemIds: carried.itemIds });
      enqueue(current, 'baseline', '执行', '核对修订后的角色权限和候选', { instructions });
    });
  }

  async #baseline(context: JobContext): Promise<void> {
    const { value, job, signal } = context;
    const contract = value.contract;
    if (!contract) throw new Error('没有已确认的执行契约。');
    if (deriveExecutionContract(contract.value).contractSha256 !== contract.digest) throw new Error('执行契约摘要发生变化。');
    const roster = approvedRosterFrom(value);
    if (!roster || contract.roleReuse && contract.roleReuse.rosterDigest !== roleRosterDigest(roster))
      throw new Error('项目角色的批准来源无法核对。');
    await persistApprovedProjectRoles(value.projectRoot, roster, () => this.#current(context), signal);
    const recovered = value.revisionId && value.base && value.integrated;
    const base = recovered ? value.base! : unwrap(await this.#files.prepareBaseline({ projectRoot: value.projectRoot,
      deliveryId: value.id, operationId: job.id }, () => this.#current(context)));
    this.#done(context, '角色卡、边界和项目文件基线已核对。', current => {
      current.approvedRoleRoster ??= roster;
      current.base = base;
      if (!recovered) current.integrated = { snapshot: base, itemIds: [] };
      const items = readyItems(current);
      if (items.length) assignment(current, items.map(item => item.id), job.instructions);
      else enqueue(current, 'verification', '验收', '独立核对修订候选和自测凭据', { baseId: current.integrated!.snapshot.id });
    });
  }

  #item(value: DirectDelivery, id: string | undefined): DurableExecutionContractWorkItem {
    const item = value.contract?.value.workItems.find(row => row.id === id);
    if (!item) throw new Error('工单未在获批契约中登记。');
    return item;
  }

  async #assign(context: JobContext): Promise<void> {
    const { value, job } = context;
    const ids = job.itemIds ?? [];
    if (!value.contract || !value.integrated || job.baseId !== value.integrated.snapshot.id || !ids.length)
      throw new Error('执行工单对应的候选已变化。');
    const tasks = ids.map(id => this.#item(value, id));
    const prompt = [job.evidenceOnly ? '你是执行，只安排原属主补证，不重复修改业务文件。' : '你是执行。在冻结的执行契约内组织下列 Worker 工作项。',
      JSON.stringify(displayContract(value.contract.value)), JSON.stringify(tasks),
      '最后一条只发 {"assignments":[{"itemId":"获批的工作项 ID","instructions":"说明任务、相互约定及真正可取得的自测证据"}]}。每项一次。不改变属主、范围或依赖，应用会根据获批文件边界派发。',
    ].join('\n');
    const report = assignmentReport(await this.#role(context, roleIds.assignment, prompt), ids);
    this.#done(context, '执行已回交派工安排。', current => {
      for (const id of report.priority) {
        const item = this.#item(current, id);
        const worker = enqueue(current, 'worker', item.roleId, (job.evidenceOnly ? '补交自测 ' : '实施并自测 ') + item.id,
          { itemId: id, baseId: job.baseId, evidenceOnly: job.evidenceOnly, testPaths: job.testPaths,
            instructions: [job.instructions, report.instructions.get(id)].filter(Boolean).join('\n') });
        recordDeliveryActivity(current, 'worker-assigned', worker.id, worker.role);
      }
    });
  }

  #claimWrite(context: JobContext, root: string, paths: readonly string[]): ClaimFileWriteFn {
    return async input => {
      const relative = path.relative(root, input.targetPath).split(path.sep).join('/');
      if (context.job.evidenceOnly || input.signal?.aborted || !path.isAbsolute(input.targetPath) || !isAddress(input.operationId)
        || !isDigest(input.contentSha256) || !portableFilePath(relative) || !coversFile(relative, paths)) {
        return failure('delivery-write-out-of-scope', '本工单没有这项写入授权。');
      }
      try {
        this.#modify(context, (_value, job) => {
          const writes = job.writes ??= [];
          if (writes.some(write => write.id === input.operationId) || writes.length >= 2000)
            throw new Error('工单写入操作标识已使用，或超过写入上限。');
          writes.push({ id: input.operationId, path: relative, digest: input.contentSha256 });
        });
      } catch (error) { return failure('delivery-write-claim-rejected', message(error)); }
      return success({ finish: async outcome => {
        this.#modify(context, (_value, job) => {
          const claim = job.writes?.find(write => write.id === input.operationId);
          if (!claim || (claim.outcome && claim.outcome !== outcome)) throw new Error('写入回执已经变化。');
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
    if (!base || base.id !== job.baseId || !role || role.id !== job.role) throw new Error('Worker 工单与当前基线或文件属主不一致。');
    const paths = job.evidenceOnly ? (job.testPaths ?? []).filter(file => coversFile(file, item.paths)) : item.paths;
    if (!paths.length) throw new Error('当前工单没有缺失且可补核的自测输入。');
    const binding = unwrap(await this.#files.prepareWorker({ projectRoot: value.projectRoot, deliveryId: value.id, operationId: job.id,
      taskId: job.id, base, paths }, () => this.#current(context)));
    this.#modify(context, (_value, row) => { row.binding = binding; });
    const criteria = displayContract(value.contract!.value).acceptance.filter(row => row.workItemId === item.id);
    const repairReport = !!job.corrections && (job.writes?.some(write => write.outcome === 'succeeded') || !!job.tests?.length);
    const task = repairReport ? '上一次的实际文件和自测凭据已留存。只修正回交格式。' : job.evidenceOnly
      ? '只为这个冻结候选补语法检查回执，不能写任何文件。' : '在当前隔离副本完成获批工单，并做自测。';
    const text = await this.#role(context, job.role, [task,
      '当前工作项：' + JSON.stringify({ ...item, paths }), '验收要求：' + JSON.stringify(criteria),
      '自测命令只可对当前工单中的 JavaScript 源文件执行 node --check <文件>。按实际情况回交。最后一条只发 {"summary":"实际完成内容、检测及未完成项"}。无需 Git、提交 OID、构建脚本或其他 shell 命令。',
    ].join('\n'), { worker: { root: binding.workspaceRoot, paths: binding.paths, duty: role.duty, isCurrent: () => this.#current(context),
      claimFileWrite: repairReport ? async () => failure('delivery-report-only', '本轮只纠正回交格式。') : this.#claimWrite(context, binding.workspaceRoot, binding.paths) },
      onSelfTest: repairReport ? undefined : facts => { this.#modify(context, (_value, row) => {
        const tests = row.tests ??= [];
        if (row.turnId === facts.turnId && facts.roleId === job.role && coversFile(facts.inputPath, binding.paths)
          && isDigest(facts.inputSha256) && tests.length < 128 && !tests.some(test => test.toolCallId === facts.toolCallId && test.turnId === facts.turnId)) tests.push(facts);
      }); },
    });
    const summary = workerReport(text);
    const saved = this.#service.current(value.projectRoot)?.jobs.find(row => row.id === job.id && row.lease === job.lease);
    if (!saved) throw new Error('原工单已变更。');
    const expectedWrites = job.evidenceOnly ? [] : (saved.writes ?? []).filter(write => write.outcome === 'succeeded');
    const receipt = unwrap(await this.#files.settleWorker({ binding, base, allowUnchanged: job.evidenceOnly, expectedWrites },
      () => this.#current(context)));
    this.#done(context, summary, (current, row) => {
      row.workerReceipt = receipt;
      recordDeliveryActivity(current, 'worker-reported', row.id, row.role);
      const sameRevision = (other: DirectJob) => other.revisionId === current.revisionId && other.contractDigest === current.contract?.digest;
      if (current.jobs.some(other => other.kind === 'worker' && sameRevision(other) && jobPending(other))) return;
      const workers = current.jobs.filter(other => other.kind === 'worker' && other.baseId === base.id && other.status === 'done'
        && sameRevision(other) && other.workerReceipt && !other.evidenceOnly);
      if (row.evidenceOnly) enqueue(current, 'verification', '验收', '复核补交证据', { baseId: base.id });
      else enqueue(current, 'integration', '执行', '核对并整合实际文件回交', { baseId: base.id, workerIds: workers.map(worker => worker.id) });
    });
  }

  async #integrate(context: JobContext): Promise<void> {
    const { value, job } = context;
    const current = value.integrated;
    const workers = (job.workerIds ?? []).map(id => value.jobs.find(row => row.id === id && row.kind === 'worker' && row.workerReceipt));
    if (!current || current.snapshot.id !== job.baseId || !workers.length || workers.some(row => !row)) throw new Error('候选整合缺少可核对的本轮工单。');
    const snapshot = unwrap(await this.#files.integrate({ projectRoot: value.projectRoot, deliveryId: value.id, operationId: job.id,
      base: current.snapshot, workers: workers.map(row => row!.workerReceipt!) }, () => this.#current(context)));
    this.#done(context, '候选文件已锁定。', delivery => {
      delivery.integrated = { snapshot, itemIds: [...new Set([...current.itemIds, ...workers.map(row => row!.itemId!)])] };
      const items = readyItems(delivery);
      if (items.length) assignment(delivery, items.map(item => item.id));
      else enqueue(delivery, 'verification', '验收', '独立核对候选和自测凭据', { baseId: snapshot.id });
    });
  }

  async #verify(context: JobContext): Promise<void> {
    const { value, job } = context;
    const candidate = value.integrated?.snapshot;
    if (!value.base || !candidate || !value.contract || candidate.id !== job.baseId) throw new Error('独立验收的候选已变化。');
    const project = { projectRoot: value.projectRoot, deliveryId: value.id };
    const writePaths = value.contract.value.roles.flatMap(role => [...role.writePaths]);
    const preview = unwrap(await this.#files.preview({ ...project, baseline: value.base, candidate, writePaths }));
    const relevant = new Set([...preview.changes.map(change => change.path), ...value.contract.value.acceptance.flatMap(row => row.paths ?? []),
      ...value.jobs.flatMap(row => row.workerReceipt?.changes.map(change => change.path) ?? [])]);
    const checked = unwrap(await this.#files.readCandidate({ ...project, snapshot: candidate, paths: [...relevant] }));
    const proofs = candidateProofs(value, candidate, checked);
    const text = await this.#role(context, roleIds.verification, [
      '你独立核对实际候选，不修改代码。依据冻结的验收标准、候选文件和应用凭据给出逐项结论。',
      '实际 candidate：' + candidate.id, '标准：' + JSON.stringify(displayContract(value.contract.value).acceptance),
      '应用核对的逐项证据和缺项：' + JSON.stringify(proofs), '应用读到的候选文件：' + JSON.stringify(checked),
      '最后一条只发 {"candidate":"实际 candidate","summary":"验收结论","rows":[{"id":"AC-1","status":"pass|defect|missing（三选一）","detail":"实际核对说明","evidence":["应用提供的对应 proof id"]}]}。每项一次，pass 必须引用该项全部真实凭据。实际无法证明则报 missing，发现功能问题则报 defect。',
    ].join('\n'));
    const report = verificationReport(text, candidate.id, proofs);
    const reportDigest = receiptDigest([report, null]);
    const passed = report.rows.every(row => row.status === 'pass');
    this.#done(context, report.summary, current => {
      current.verification = report;
      current.publication = { snapshot: preview, reportDigest,
        digest: directFileDeliveryDigest(current.id, current.contract!.digest, reportDigest, preview) };
      recordDeliveryActivity(current, passed ? 'verification-passed' : 'verification-attention', job.id);
      if (passed) publicationCard(current, job.id);
      else current.approval = verificationQuestion(current, job);
    });
  }

  async #publish(context: JobContext): Promise<void> {
    const { value, job } = context;
    const { base, integrated, publication, contract, verification, acceptedMissing } = value;
    const signed = value.decisions.find(decision => decision.id === publication?.decisionId && decision.option === 'approve');
    if (!base || !integrated || !publication || !contract || !verification || !signed || integrated.snapshot.id !== verification.candidate
      || publication.reportDigest !== receiptDigest([verification, acceptedMissing ?? null])
      || verification.rows.some(row => row.status === 'defect' || (row.status === 'missing'
        && (acceptedMissing?.candidate !== verification.candidate || !acceptedMissing.ids.includes(row.id))))) {
      throw new Error('没有绑定当前候选、报告和证据处置的正式交付批准。');
    }
    const receipt = unwrap(await this.#files.publish({ projectRoot: value.projectRoot, deliveryId: value.id,
      baseline: base, candidate: integrated.snapshot, writePaths: contract.value.roles.flatMap(role => [...role.writePaths]),
      snapshot: publication.snapshot, reportSha256: publication.reportDigest, contractSha256: contract.digest,
      approval: { id: signed.id, digest: publication.digest } }, () => this.#current(context)));
    if (!this.#current(context)) throw new Error('写回回执已生成，请从原工单完成结算。');
    this.#service.close(value, 'delivered', current => {
      const delivery = current.jobs.find(row => row.id === job.id && row.lease === job.lease && row.status === 'active');
      if (!delivery || current.publication?.decisionId !== signed.id) throw new Error('交付批准或原工单已变化。');
      delivery.status = 'done';
      delete delivery.lease;
      delivery.detail = '已核对真实项目文件和送达回执。';
      current.receipt = { digest: receipt.id, summary: acceptedMissing ? '已送达，回执保留已接受的未验证项。' : '已送达，候选文件和验收证据已核对。', files: receipt.files };
    });
  }
}
