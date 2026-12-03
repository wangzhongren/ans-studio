import type {
  DurableCapability, DurableDomainOperation, DurableGraphDefinition, DurableGraphStep, DurableResult,
  DurableRoleSelector, DurableTerminal,
} from '../../model/durable-workflow.ts';
import { DEFAULT_EVIDENCE_COLLECTOR } from '../../model/durable-workflow.ts';
import type { WorkflowStage } from '../../model/runtime.ts';
import { digest, stableJson } from '../../provider/durable-workflow/public.ts';

export type Proof = 'observed' | 'baseline' | 'analysis' | 'usable-analysis' | 'implementation-authorized'
  | 'execution-contract-submitted' | 'execution-contract-approved'
  | 'product-ready' | 'intent-written' | 'intent-approved' | 'plan-ready' | 'proposal-written' | 'proposal-approved'
  | 'personnel-ready' | 'roles-active' | 'team-plan' | 'appointed' | 'standard-open' | 'implementation'
  | 'assessment' | 'environment-missing' | 'archive' | 'published' | 'readonly-closed' | 'stopped';

interface CapabilityDescriptor {
  stage?: WorkflowStage;
  actor: 'chief' | 'convener' | 'host';
  role?: DurableRoleSelector;
  domain?: DurableDomainOperation;
  requires: readonly Proof[];
  outcomes: Readonly<Record<string, readonly Proof[]>>;
  retires?: readonly Proof[];
  writable?: boolean;
  independent?: boolean;
}

const fixed = (actor: CapabilityDescriptor['actor'], needs: readonly Proof[], produces: readonly Proof[], stage?: WorkflowStage) =>
  ({ actor, requires: needs, outcomes: { done: produces }, stage }) satisfies CapabilityDescriptor;
const approval = (domain: DurableDomainOperation, stage: WorkflowStage, needs: readonly Proof[], produces: readonly Proof[]) =>
  ({ stage, actor: 'chief', domain, requires: needs, outcomes: { approved: produces, revise: [], rejected: [] } }) satisfies CapabilityDescriptor;

export const capabilities: Readonly<Record<DurableCapability, CapabilityDescriptor>> = {
  'author-execution-contract': { stage: 'A5', actor: 'host', role: 'chief', requires: [],
    outcomes: { submitted: ['execution-contract-submitted'], retryable: [], blocked: [] } },
  'confirm-execution-contract': { stage: 'A6', actor: 'host', requires: ['execution-contract-submitted'],
    outcomes: { approved: ['execution-contract-approved'], revise: [], rejected: ['stopped'], 'defer-amendment': [] } },
  'retry-execution-contract': { ...fixed('host', [], []), retires: ['execution-contract-submitted', 'execution-contract-approved'] },
  'provision-execution-contract-roles': { stage: 'A8', actor: 'host', requires: ['execution-contract-approved'], writable: true,
    outcomes: { ready: ['roles-active'], blocked: [] } },
  'establish-execution-contract-baseline': { ...fixed('host', ['execution-contract-approved', 'roles-active'],
    ['baseline', 'team-plan', 'appointed', 'implementation-authorized'], 'A9'), writable: true },
  'observe-existing': fixed('chief', [], ['observed'], 'B1'),
  'prepare-existing-branch': { ...fixed('host', ['observed'], ['baseline']), writable: true },
  'b1-impact-readonly': { stage: 'B1', actor: 'convener', role: 'module-owner', requires: ['observed'],
    outcomes: { usable: ['analysis', 'usable-analysis'], needsFollowup: ['analysis'], blocked: ['analysis'] } },
  'b1-open-followup-attempt': { ...fixed('host', ['analysis'], []), retires: ['analysis', 'usable-analysis', 'implementation-authorized'] },
  'finish-readonly': fixed('host', ['observed', 'analysis'], ['readonly-closed']),
  'accept-b3-advance-with-b2-scope': fixed('chief', ['usable-analysis', 'baseline'], ['implementation-authorized']),
  'b3-implement-and-accept': { ...fixed('convener', ['implementation-authorized', 'baseline'], ['implementation'], 'B3'), writable: true },
  'b4-customer-merge-main': { stage: 'B4', actor: 'host', writable: true, requires: ['implementation', 'baseline', 'usable-analysis'],
    outcomes: { merged: ['published'], rejected: ['stopped'] } },
  'readonly-report': { ...fixed('convener', [], ['analysis']), role: 'module-owner' },
  'wait-for-review': { actor: 'convener', requires: ['analysis'], outcomes: { accepted: ['readonly-closed'], blocked: [] } },
  'product-prepare': fixed('convener', [], ['product-ready'], 'A1'),
  'product-prepare-direct': { stage: 'A1', actor: 'host', role: 'product', requires: [],
    outcomes: { ready: ['product-ready'], blocked: [] } },
  'author-intent': { ...fixed('convener', ['product-ready'], ['intent-written'], 'A2'), writable: true, domain: 'close-task' },
  'author-intent-direct': { stage: 'A2', actor: 'host', role: 'product', requires: ['product-ready'], writable: true,
    outcomes: { ready: ['intent-written'], clarify: [], blocked: [] } },
  'confirm-intent': { ...approval('intent-card', 'A3', ['intent-written'], ['intent-approved']), writable: true },
  'planning-prepare': fixed('convener', ['intent-approved'], ['plan-ready'], 'A4'),
  'author-proposal': { ...fixed('convener', ['plan-ready', 'intent-approved'], ['proposal-written'], 'A5'), writable: true, domain: 'close-task' },
  'confirm-proposal': approval('proposal-card', 'A6', ['proposal-written', 'intent-approved'], ['proposal-approved']),
  'personnel-prepare': fixed('convener', ['proposal-approved'], ['personnel-ready'], 'A7'),
  'activate-roles': { ...fixed('convener', ['personnel-ready', 'proposal-approved'], ['roles-active'], 'A8'), writable: true, domain: 'activate-roles' },
  'team-baseline': { ...fixed('convener', ['roles-active', 'proposal-approved'], ['baseline', 'team-plan'], 'A9'), writable: true, domain: 'team-baseline' },
  'confirm-appointment': approval('appointment-card', 'A10', ['team-plan', 'roles-active', 'baseline'], ['appointed', 'implementation-authorized']),
  'independent-standard': { ...fixed('chief', ['baseline', 'implementation-authorized'], ['standard-open'], 'A12a'),
    writable: true, independent: true, role: 'independent-reviewer', domain: 'close-task' },
  'governed-implementation': { ...fixed('convener', ['appointed', 'team-plan', 'baseline', 'standard-open'], ['implementation'], 'A11'),
    writable: true, role: 'module-owner', domain: 'close-task' },
  'operations-implementation': { ...fixed('host', ['appointed', 'team-plan', 'baseline', 'standard-open'], ['implementation'], 'A11'),
    writable: true, role: 'convener' },
  'independent-assessment': { stage: 'A12b', actor: 'chief', role: 'independent-reviewer', domain: 'close-task', writable: true,
    independent: true, requires: ['baseline', 'standard-open', 'implementation'],
    retires: ['environment-missing'], outcomes: { accepted: ['assessment'], rework: [], blocked: [],
      'environment-missing': ['environment-missing'], 'contract-change': [] } },
  'open-environment-recovery': fixed('host', ['environment-missing'], []),
  'operations-environment-recovery': { stage: 'A12b', actor: 'host', role: 'convener', writable: true,
    requires: ['appointed', 'team-plan', 'baseline', 'standard-open', 'implementation', 'environment-missing'],
    outcomes: { restored: [], retryable: ['environment-missing'], blocked: [] }, retires: ['environment-missing'] },
  'archive-acceptance': { ...fixed('host', ['standard-open', 'assessment', 'implementation'], ['archive'], 'A12b'),
    writable: true, domain: 'archive-acceptance' },
  'customer-publish': { stage: 'A13', actor: 'host', writable: true, requires: ['implementation', 'baseline', 'archive'],
    outcomes: { merged: ['published'], rejected: ['stopped'] } },
  'verify-stop': fixed('convener', [], ['stopped']),
  'retry-intent': { ...fixed('host', ['product-ready'], []), retires: ['intent-written', 'intent-approved', 'proposal-written', 'proposal-approved'] },
  'retry-proposal': { ...fixed('host', ['plan-ready', 'intent-approved'], []), retires: ['proposal-written', 'proposal-approved', 'personnel-ready', 'roles-active', 'team-plan', 'appointed', 'implementation-authorized'] },
  'retry-implementation': { ...fixed('host', ['standard-open', 'implementation-authorized'], []), retires: ['implementation', 'assessment', 'archive'] },
};

export const workflowTaskRoles: Readonly<Partial<Record<DurableCapability, DurableRoleSelector>>> = {
  'product-prepare': 'product',
  'author-intent': 'product',
  'planning-prepare': 'rapporteur',
  'author-proposal': 'rapporteur',
  'personnel-prepare': 'nominator',
  'activate-roles': 'nominator',
  'team-baseline': 'convener',
  'independent-standard': 'independent-reviewer',
  'governed-implementation': 'module-owner',
  'operations-implementation': 'convener',
  'operations-environment-recovery': 'convener',
  'independent-assessment': 'independent-reviewer',
  'b3-implement-and-accept': 'module-owner',
};

const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const terminals = new Set<DurableTerminal>(['blocked', 'stopped', 'delivered', 'completed']);
const boundedActions: Partial<Record<DurableCapability, DurableCapability>> = {
  'retry-execution-contract': 'author-execution-contract',
  'b1-open-followup-attempt': 'b1-impact-readonly',
  'retry-intent': 'author-intent',
  'retry-proposal': 'author-proposal',
  'retry-implementation': 'governed-implementation',
  'open-environment-recovery': 'operations-environment-recovery',
};
const legacySingletonActions = new Set<DurableCapability>([
  'prepare-existing-branch', 'b1-impact-readonly', 'b1-open-followup-attempt', 'accept-b3-advance-with-b2-scope',
  'b3-implement-and-accept', 'b4-customer-merge-main', 'readonly-report', 'wait-for-review', 'customer-publish',
]);
const invalid = (message: string, path: string): DurableResult<never> => ({ ok: false, code: 'definition-invalid', message, path });
const mapping = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const unknownKey = (obj: object, allowed: readonly string[]) => Object.keys(obj).find(key => !allowed.includes(key));

export function parseGraphDefinition(input: Record<string, unknown>): DurableResult<DurableGraphDefinition> {
  const extra = unknownKey(input, ['schema', 'id', 'version', 'name', 'start', 'steps', 'evidenceAudit', 'executionContract']);
  if (extra !== undefined) return invalid('未知配置字段。', extra);
  if (!identifier(input.id)) return invalid('id 须为小写标识。', 'id');
  if (!Number.isSafeInteger(input.version) || Number(input.version) < 1) return invalid('version 须为正整数。', 'version');
  if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120)) return invalid('name 须是 1–120 字名称。', 'name');
  if (!identifier(input.start)) return invalid('start 须为步骤标识。', 'start');
  if (!mapping(input.steps) || !Object.keys(input.steps).length || Object.keys(input.steps).length > 32) return invalid('steps 须含 1–32 个步骤。', 'steps');
  const execution = input.executionContract;
  if (execution !== undefined && (!mapping(execution) || unknownKey(execution, ['version']) !== undefined || execution.version !== 1))
    return invalid('执行契约只支持 version 1。', 'executionContract');
  const audit = input.evidenceAudit;
  if (audit !== undefined && (!mapping(audit) || unknownKey(audit, ['version', 'collectorRoleId']) !== undefined
    || audit.version !== 1 || !identifier(audit.collectorRoleId)
    || ['chief', 'convener', 'product', 'rapporteur', 'nominator', 'verifier', 'su', 'liaison', 'host'].includes(audit.collectorRoleId))) {
    return invalid('验收证据链只支持审计合同 v1 和独立项目取证角色。', 'evidenceAudit');
  }
  if (execution && (!mapping(audit) || audit.collectorRoleId !== DEFAULT_EVIDENCE_COLLECTOR))
    return invalid('执行契约须使用同一审计合同和隔离取证角色。', 'evidenceAudit');

  const steps: Record<string, DurableGraphStep> = Object.create(null);
  const singletonActions = new Set<DurableCapability>();
  for (const [key, value] of Object.entries(input.steps)) {
    const path = 'steps.' + key;
    if (!identifier(key) || !mapping(value)) return invalid('无效步骤或步骤标识。', path);
    if (Object.hasOwn(value, 'terminal')) {
      if (!terminals.has(value.terminal as DurableTerminal) || Object.keys(value).length !== 1) return invalid('终态无效。', path);
      steps[key] = { terminal: value.terminal as DurableTerminal };
      continue;
    }
    if (typeof value.action !== 'string' || !Object.hasOwn(capabilities, value.action)) return invalid('未知注册能力。', path + '.action');
    const action = value.action as DurableCapability;
    if (legacySingletonActions.has(action)) {
      if (singletonActions.has(action)) return invalid('单一业务记录的能力只能配置一个节点。', path + '.action');
      singletonActions.add(action);
    }
    const descriptor = capabilities[action];
    const bounded = boundedActions[action] !== undefined;
    const optionalOutcomes = ['environment-missing', 'contract-change', 'defer-amendment'];
    if (action === 'author-execution-contract') optionalOutcomes.push('retryable');
    const resultNames = Object.keys(descriptor.outcomes).filter(result => !optionalOutcomes.includes(result)
      || mapping(value.on) && Object.hasOwn(value.on, result));
    const branching = resultNames.length > 1;
    const role = descriptor.role ?? workflowTaskRoles[action];
    const extraStep = unknownKey(value, ['action', ...(role ? ['role'] : []), branching ? 'on' : 'next',
      ...(action === 'operations-implementation' ? ['documentRevision'] : []),
      ...(['independent-standard', 'operations-implementation', 'independent-assessment'].includes(action) ? ['blockedRouting'] : []),
      ...(workflowTaskRoles[action] && !branching ? ['onFailure'] : []),
      ...(bounded ? ['maxVisits', 'onLimit'] : [])]);
    if (extraStep !== undefined) return invalid('能力不支持此字段。', path + '.' + extraStep);
    if (descriptor.independent ? value.role !== undefined && !identifier(value.role)
      : descriptor.role !== undefined ? descriptor.role !== value.role : value.role !== undefined && role !== value.role)
      return invalid('角色选择器不符合该能力。', path + '.role');
    const step: Exclude<DurableGraphStep, { terminal: DurableTerminal }> = { action };
    if (value.documentRevision !== undefined) {
      if (value.documentRevision !== true) return invalid('内置文件修订启用值须为 true。', path + '.documentRevision');
      step.documentRevision = true;
    }
    if (value.blockedRouting !== undefined) {
      if (value.blockedRouting !== true) return invalid('阻塞分流启用值须为 true。', path + '.blockedRouting');
      step.blockedRouting = true;
    }
    if (typeof value.role === 'string') step.role = value.role;
    if (branching) {
      if (!mapping(value.on) || Object.keys(value.on).length !== resultNames.length) return invalid('分支须完整。', path + '.on');
      const on: Record<string, string> = Object.create(null);
      for (const result of resultNames) {
        if (!identifier(value.on[result])) return invalid('分支目标缺失或无效。', path + '.on.' + result);
        on[result] = value.on[result];
      }
      step.on = on;
    } else if (identifier(value.next)) step.next = value.next;
    else return invalid('能力需要 next 步骤。', path + '.next');
    if (value.onFailure !== undefined) {
      if (!identifier(value.onFailure)) return invalid('角色任务失败出口无效。', path + '.onFailure');
      step.onFailure = value.onFailure;
    }
    if (bounded) {
      const limit = action === 'open-environment-recovery' ? 2 : 3;
      if (!Number.isSafeInteger(value.maxVisits) || Number(value.maxVisits) < 1 || Number(value.maxVisits) > limit || !identifier(value.onLimit))
        return invalid('需要 1–' + limit + ' 次额度及安全出口。', path);
      step.maxVisits = Number(value.maxVisits);
      step.onLimit = value.onLimit;
    }
    steps[key] = step;
  }

  const initial = steps[input.start];
  const starts = execution ? ['author-execution-contract'] : ['product-prepare', 'product-prepare-direct', 'observe-existing', 'readonly-report'];
  if (!initial || 'terminal' in initial || !starts.includes(initial.action)) {
    return invalid('首步须为受信准备或只读观察。', 'start');
  }
  const executionError = verifyExecutionContractProfile(steps, input.start, execution !== undefined);
  if (executionError) return executionError;
  const error = verifyEnvironmentRecovery(steps) ?? proveGraph(steps, input.start);
  if (error) return error;
  if (audit && !['independent-standard', 'operations-implementation', 'independent-assessment', 'archive-acceptance'].every(action =>
    Object.values(steps).some(step => 'action' in step && step.action === action))) {
    return invalid('审计合同需要既有签发、实施协调、独立审计和归档节点。', 'evidenceAudit');
  }
  const graph = { schema: 2 as const, id: input.id, version: Number(input.version), name: String(input.name ?? input.id), start: input.start, steps,
    ...(execution ? { executionContract: { version: 1 as const } } : {}),
    ...(audit ? { evidenceAudit: { version: 1 as const, collectorRoleId: audit.collectorRoleId as string } } : {}) };
  return { ok: true, value: { ...graph, digest: digest(stableJson(graph)) } };
}

interface ProofState { guaranteed: Set<Proof>; independent: boolean; writable: boolean }

function verifyExecutionContractProfile(steps: Record<string, DurableGraphStep>, start: string, enabled: boolean): DurableResult<never> | undefined {
  const modern = ['author-execution-contract', 'confirm-execution-contract', 'retry-execution-contract',
    'provision-execution-contract-roles', 'establish-execution-contract-baseline'];
  const allowed = [...modern, 'independent-standard', 'operations-implementation', 'independent-assessment', 'retry-implementation',
    'archive-acceptance', 'customer-publish'];
  const nodes = Object.values(steps).filter(step => 'action' in step);
  if (!enabled) return nodes.some(step => modern.includes(step.action) || !!step.on?.['contract-change'])
    ? invalid('执行契约能力须声明 version 1。', 'executionContract') : undefined;
  const allowedRoute = nodes.every(step => allowed.includes(step.action)
    && (!capabilities[step.action].independent || step.role === 'verifier') && !step.documentRevision);
  const author = nodes.find(step => step.action === 'author-execution-contract');
  const decision = nodes.find(step => step.action === 'confirm-execution-contract');
  const retry = nodes.find(step => step.action === 'retry-execution-contract');
  const provision = nodes.find(step => step.action === 'provision-execution-contract-roles');
  const baseline = nodes.find(step => step.action === 'establish-execution-contract-baseline');
  const assessment = nodes.find(step => step.action === 'independent-assessment');
  const referral = assessment?.on?.['contract-change'];
  const deferred = decision?.on?.['defer-amendment'];
  if (!allowedRoute || !modern.every(action => nodes.filter(step => step.action === action).length === 1) || !author || !decision || !retry || !provision || !baseline
    || steps[author.on!.submitted!] !== decision || steps[decision.on!.approved!] !== provision || steps[decision.on!.revise!] !== retry
    || retry.next !== start || author.on!.retryable && steps[author.on!.retryable] !== retry || steps[provision.on!.ready!] !== baseline
    || Boolean(referral) !== Boolean(deferred) || referral && (steps[referral] !== retry || !assessment?.blockedRouting)
    || [author.on!.blocked, provision.on!.blocked, deferred].some(target => !!target && steps[target] && (!('terminal' in steps[target]!) || steps[target]!.terminal !== 'blocked'))
    || (steps[decision.on!.rejected!] as { terminal?: string } | undefined)?.terminal !== 'stopped') {
    return invalid('执行契约须由独立 Planner 送达、真实批准、有限更正和宿主逐角色准备后建立基线。', 'executionContract');
  }
}

function verifyEnvironmentRecovery(steps: Record<string, DurableGraphStep>): DurableResult<never> | undefined {
  const used = new Set<string>();
  const active = (id: string | undefined) => {
    const step = id === undefined ? undefined : steps[id];
    return step && 'action' in step ? step : undefined;
  };
  const blocked = (id: string | undefined) => {
    const step = id === undefined ? undefined : steps[id];
    return step && 'terminal' in step && step.terminal === 'blocked';
  };
  for (const [id, assessment] of Object.entries(steps)) {
    if (!('action' in assessment) || assessment.action !== 'independent-assessment' || !assessment.on?.['environment-missing']) continue;
    const budgetId = assessment.on['environment-missing'];
    const budget = active(budgetId);
    const recovery = active(budget?.next);
    if (budget?.action !== 'open-environment-recovery' || recovery?.action !== 'operations-environment-recovery'
      || !budget.next || used.has(budgetId) || used.has(budget.next)
      || recovery.on?.restored !== id || recovery.on.retryable !== budgetId
      || !blocked(recovery.on.blocked) || !blocked(budget.onLimit)) {
      return invalid('验收环境恢复须经有限额度及运营补齐，成功返回同一独立验收步骤，异常进入阻塞。', 'steps.' + id + '.on.environment-missing');
    }
    used.add(budgetId);
    used.add(budget.next);
  }
  for (const [id, step] of Object.entries(steps)) {
    if ('action' in step && (step.action === 'open-environment-recovery' || step.action === 'operations-environment-recovery') && !used.has(id)) {
      return invalid('验收环境恢复只接受已启用的独立验收闭环。', 'steps.' + id);
    }
  }
}

function proveGraph(steps: Record<string, DurableGraphStep>, start: string): DurableResult<never> | undefined {
  const between = new Map<string, string[]>();
  for (const [key, step] of Object.entries(steps)) {
    if ('terminal' in step) continue;
    const next = step.on ? Object.values(step.on) : [step.next!];
    if (step.onFailure) {
      const failure = steps[step.onFailure];
      if (!failure || !('terminal' in failure) || failure.terminal !== 'blocked') {
        return invalid('角色任务失败须进入阻塞终态。', 'steps.' + key + '.onFailure');
      }
      next.push(step.onFailure);
    }
    if (step.action === 'product-prepare-direct' || step.action === 'author-intent-direct') {
      for (const result of step.action === 'product-prepare-direct' ? ['blocked'] : ['clarify', 'blocked']) {
        const target = steps[step.on![result]!];
        if (!target || !('terminal' in target) || target.terminal !== 'blocked') {
          return invalid('产品任务的澄清或阻塞结果须进入阻塞终态。', 'steps.' + key + '.on.' + result);
        }
      }
    }
    if (step.onLimit) {
      const expected = steps[step.next!];
      const limit = steps[step.onLimit];
      if (!expected || !('action' in expected) || (expected.action !== boundedActions[step.action]
        && !(step.action === 'retry-intent' && expected.action === 'author-intent-direct')
        && !(step.action === 'retry-implementation' && expected.action === 'operations-implementation'))
        || !limit || !('terminal' in limit) || !['blocked', 'stopped'].includes(limit.terminal)) {
        return invalid('返工目标或额度出口违反能力约束。', 'steps.' + key);
      }
      next.push(step.onLimit);
    }
    if (next.some(target => !Object.hasOwn(steps, target))) return invalid('目标步骤不存在。', 'steps.' + key);
    between.set(key, step.onLimit ? [step.onLimit] : next);
  }
  const busy = new Set<string>(), checked = new Set<string>();
  const reviewRoles = new Set(Object.values(steps).flatMap(step =>
    'action' in step && capabilities[step.action].independent ? [step.role ?? 'verifier'] : []));
  if (reviewRoles.size > 1) return invalid('独立验收标准与候选复核须使用同一角色。', 'steps');
  const cycle = (name: string): boolean => {
    if (busy.has(name)) return true;
    if (checked.has(name)) return false;
    busy.add(name);
    if ((between.get(name) ?? []).some(cycle)) return true;
    busy.delete(name);
    checked.add(name);
    return false;
  };
  if (Object.keys(steps).some(cycle)) return invalid('检测到未经持久额度限制的工作流循环。', 'steps');

  const state = new Map<string, ProofState>([[start, { guaranteed: new Set(), independent: false, writable: false }]]);
  const queue = [start];
  while (queue.length) {
    const name = queue.shift()!;
    const before = state.get(name)!;
    const step = steps[name]!;
    const at = 'steps.' + name;
    if ('terminal' in step) {
      if (step.terminal === 'delivered' && !before.guaranteed.has('published')
        || step.terminal === 'completed' && (!before.guaranteed.has('readonly-closed') || before.writable)
        || step.terminal === 'stopped' && !before.guaranteed.has('stopped') && before.writable) {
        return invalid('终点缺少所有进入路径均能证明的发布、只读或停稳依据。', at);
      }
      continue;
    }
    const descriptor = capabilities[step.action];
    const missing = descriptor.requires.find(fact => !before.guaranteed.has(fact));
    if (missing) return invalid('无法证明能力前置事实 ' + missing, at + '.action');
    if ((step.action === 'finish-readonly' && before.writable)
      || (step.action === 'b4-customer-merge-main' && before.independent)) {
      return invalid('路线违反只读或独立归档前置条件。', at + '.action');
    }
    const edges = step.on ? Object.entries(step.on) : [['done', step.next!]];
    if (step.onFailure) edges.push(['failure', step.onFailure]);
    if (step.onLimit) edges.push(['limit', step.onLimit]);
    for (const [result, target] of edges) {
      const after = new Set(before.guaranteed);
      if (result === 'limit') after.add('stopped');
      else {
        for (const item of descriptor.retires ?? []) after.delete(item);
        for (const item of descriptor.outcomes[result!] ?? []) after.add(item);
      }
      const previous = state.get(target!);
      const merged = previous ? new Set([...previous.guaranteed].filter(value => after.has(value))) : after;
      const independent = before.independent || descriptor.independent === true || previous?.independent === true;
      const writable = before.writable || descriptor.writable === true || previous?.writable === true;
      if (!previous || merged.size !== previous.guaranteed.size || independent !== previous.independent || writable !== previous.writable) {
        state.set(target!, { guaranteed: merged, independent, writable });
        queue.push(target!);
      }
    }
  }
  if (state.size !== Object.keys(steps).length) return invalid('步骤从 start 不可达。', 'steps.' + Object.keys(steps).find(key => !state.has(key)));
  return undefined;
}

export function graphNeedsWrite(definition: DurableGraphDefinition): boolean {
  return Object.values(definition.steps).some(step => 'action' in step && capabilities[step.action].writable === true);
}
