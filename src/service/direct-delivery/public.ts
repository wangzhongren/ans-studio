import { createHash, randomUUID } from 'node:crypto';
import type { DirectApproval, DirectDelivery, DirectDeliveryView, DirectInput, DirectJob } from '../../model/direct-delivery.ts';
import type { DurableExecutionContractWorkItem } from '../../model/durable-workflow.ts';
import type { RuntimeKind } from '../../common/shared/runtime-shared.ts';
import { createDirectDeliveryLedger, type DirectDeliveryLedger } from '../../provider/direct-delivery/public.ts';

export const receiptDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function deliveryView(value: DirectDelivery): DirectDeliveryView {
  const result = value.receipt ? '已写回项目并送达。' : value.closed ? '本次交付已结束。' : undefined;
  const decision = value.decisions.at(-1);
  const activeWorkers = value.closed ? [] : value.jobs.filter(job => job.kind === 'worker' && job.status === 'active')
    .map(({ id, role }) => ({ id, role }));
  return {
    id: value.id,
    requirement: value.inputs[0]!.text,
    runtime: value.runtime,
    inputs: value.inputs.map(({ id, text }) => ({ id, text })),
    jobs: value.jobs.map(({ id, role, title, status, detail }) => ({ id, role, title, status, detail,
      retryable: status === 'attention' && value.approval?.jobId === id && value.approval.options.some(option => option.id === 'retry') })),
    activeWorkers,
    approval: value.approval,
    receipt: value.receipt,
    ...(decision?.label ? { lastDecision: { id: decision.id, actor: decision.actor, label: decision.label, detail: decision.detail } } : {}),
    summary: result,
    canStart: !!value.closed,
  };
}

export function enqueue(value: DirectDelivery, kind: DirectJob['kind'], role: string, title: string,
  options: Partial<Pick<DirectJob, 'itemId' | 'itemIds' | 'instructions' | 'baseId' | 'workerIds' | 'evidenceOnly' | 'testPaths'>> = {}): DirectJob {
  const job: DirectJob = { id: randomUUID(), kind, role, title, status: 'queued', attempt: 0, contractDigest: value.contract?.digest, ...options };
  value.jobs.push(job);
  return job;
}

export function contractApproval(value: DirectDelivery, draft: NonNullable<DirectDelivery['draft']>, jobId: string): DirectApproval {
  const details = [
    ...draft.contract.objectives,
    '范围之外',
    ...draft.contract.outOfScope,
    '写入权限',
    ...draft.contract.roles.map(role => role.id + ' · ' + role.writePaths.join(', ')),
    '实施工单',
    ...draft.contract.workItems.map(item => item.id + ' · ' + item.roleId + (item.dependsOn.length ? ' · 依赖 ' + item.dependsOn.join(', ') : '')),
    '验收要求',
    ...draft.contract.acceptance.map(row => row.id + ' · ' + row.behavior),
    '摘要 ' + draft.digest,
  ].join('\n');
  return { id: receiptDigest([value.id, 'contract', draft.digest, jobId, value.inputs.map(input => input.id)]), kind: 'contract',
    summary: '批准这份执行契约后，应用将按列出的写域准备角色，执行开始派工。', details,
    recommendedOption: 'approve',
    options: [
      { id: 'approve', label: '批准开工' },
      { id: 'revise', label: '退回规划', requiresDetail: true },
      { id: 'cancel', label: '结束交付' },
    ] };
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
  const previous = value.contract?.value ?? value.draft?.contract;
  delete value.contract;
  delete value.draft;
  delete value.base;
  delete value.integrated;
  delete value.verification;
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

export class DirectDeliveryService {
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

  latest(projectRoot: string): DirectDelivery | undefined {
    return this.#ledger.latest<DirectDelivery>(projectRoot);
  }

  active(): DirectDelivery[] {
    return this.#ledger.active<DirectDelivery>().map(row => row.value);
  }

  start(projectRoot: string, identity: string, runtime: RuntimeKind, input: DirectInput): DirectDelivery {
    const previous = this.#ledger.request<DirectDelivery>(projectRoot, input.id);
    if (previous?.identity === identity) {
      if (receiptDigest(previous.inputs[0]) !== receiptDigest(input) || previous.runtime !== runtime)
        throw new Error('请求标识已用于不同的输入。');
      return previous;
    }
    if (previous) throw new Error('原项目路径已指向另一个目录。');
    const current = this.current(projectRoot);
    if (current) {
      if (current.identity !== identity) throw new Error('原项目路径已指向另一个目录。');
      const previousInput = current.inputs.find(row => row.id === input.id);
      if (previousInput) {
        if (receiptDigest(previousInput) !== receiptDigest(input)) throw new Error('请求标识已用于不同的输入。');
        return current;
      }
      if (current.runtime !== runtime) throw new Error('请切回本交付使用的运行时再补充。');
      if (current.contract) throw new Error('本项目已有获批工单。当前执行状态和后续处置可在任务中心查看。');
      return this.modify(current, value => {
        if (value.inputs.some(row => row.id === input.id)) return;
        if (value.contract) throw new Error('契约已批准，继续变更须提交修订。');
        if (value.inputs.length >= 16) throw new Error('该交付的补充输入已达上限。');
        const combined = [...value.inputs, input].flatMap(input => input.images ?? []);
        if (combined.length > 8 || combined.reduce((sum, image) => sum + image.data.length, 0) > 32 * 1024 * 1024)
          throw new Error('该交付的附图已超过总量上限。');
        value.inputs.push(input);
        delete value.draft;
        delete value.approval;
        for (const job of value.jobs.filter(row => row.kind === 'planning' && row.status !== 'done')) {
          job.status = 'done';
          job.detail = '客户补充了需求，原草案已失效。';
        }
        enqueue(value, 'planning', '规划', '更新执行契约');
      });
    }
    const value: DirectDelivery = { id: 'direct-' + randomUUID(), requestId: input.id, projectRoot, identity,
      runtime, inputs: [input], jobs: [], decisions: [] };
    enqueue(value, 'planning', '规划', '起草执行契约');
    const stored = this.#ledger.create(projectRoot, input.id, value).value;
    if (stored.identity !== identity || stored.runtime !== runtime || receiptDigest(stored.inputs[0]) !== receiptDigest(input))
      throw new Error('请求标识已用于不同的项目或输入。');
    return stored;
  }

  modify(value: DirectDelivery, apply: (current: DirectDelivery) => void): DirectDelivery {
    return this.#ledger.update<DirectDelivery>(value.projectRoot, current => {
      if (current.id !== value.id) throw new Error('当前交付已经变更。');
      apply(current);
      return current;
    }, value.requestId);
  }

  close(value: DirectDelivery, reason: NonNullable<DirectDelivery['closed']>, apply?: (current: DirectDelivery) => void): DirectDelivery {
    return this.#ledger.finish<DirectDelivery>(value.projectRoot, value.requestId, current => {
      apply?.(current);
      current.closed = reason;
      delete current.approval;
      return current;
    });
  }

  retry(value: DirectDelivery, jobId: string): DirectDelivery {
    return this.modify(value, current => {
      const job = current.jobs.find(row => row.id === jobId && row.status === 'attention');
      if (!job || current.approval?.jobId !== jobId || !current.approval.options.some(option => option.id === 'retry'))
        throw new Error('这项工单当前不能重试。');
      retryExisting(job, job.detail);
      delete current.approval;
    });
  }

  decide(value: DirectDelivery, approvalId: string, option: string, detail: string,
    actor: 'customer' | 'delegated', applyIssue: (current: DirectDelivery, approval: DirectApproval, option: string, detail: string) => void): DirectDelivery {
    const prior = value.decisions.find(decision => decision.id === approvalId);
    if (prior) {
      if (prior.option !== option || (prior.detail ?? '') !== detail) throw new Error('该决定已签发，不能更改。');
      return value;
    }
    const record = (current: DirectDelivery): DirectApproval => {
      const approval = current.approval;
      const choice = approval?.options.find(row => row.id === option);
      const textReply = actor === 'customer' && option === 'reply' && !!detail;
      if (!approval || approval.id !== approvalId || (!choice && !textReply) || (choice?.requiresDetail && !detail))
        throw new Error('该决定已经变更，或未填写需要的说明。');
      current.decisions.push({ id: approvalId, option, label: choice?.label ?? '补充说明', ...(detail ? { detail } : {}), at: new Date().toISOString(), actor });
      delete current.approval;
      return approval;
    };
    if (option === 'cancel') return this.close(value, 'canceled', record);
    return this.modify(value, current => {
      const approval = record(current);
      if (option === 'retry') {
        const job = current.jobs.find(row => row.id === approval.jobId && row.status === 'attention');
        if (!job) throw new Error('原工单已处理。');
        retryExisting(job, detail || job.detail);
        return;
      }
      if (approval.kind === 'contract' && (option === 'revise' || option === 'reply')) {
        reviseApprovedContract(current, detail);
        return;
      }
      if (approval.kind === 'contract' && option === 'approve' && current.draft) {
        current.contract = { value: current.draft.contract, digest: current.draft.digest, decisionId: approvalId };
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
