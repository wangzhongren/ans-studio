import { statSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { parseCriteriaText } from '../../common/编排/evidence-check.ts';
import { DURABLE_EVIDENCE_AUDIT_CAPABILITIES, DURABLE_VERIFICATION_CAPABILITIES } from '../../model/durable-workflow.ts';
import type { DurableA11Disposition, DurableA11GitObservation, DurableAcceptancePreparationObservation, DurableBlockedRoutingProjection, DurableEffectIntent, DurableEvidenceAuditBasis, DurableEvidenceRef, DurableImplementationItem, DurableImplementationWorkOrder,
  DurableBlockedScopeReply, DurableBlockedScopeReplyInput, DurableCapabilityEvent, DurableDecisionBinding, DurablePendingTask, DurableResult, DurableTaskBinding, DurableVerificationCapability, DurableVerificationCapabilitySnapshot,
  DurableRevisionBehaviorLengthIssue, DurableVerificationPlan, DurableVerificationRequirement } from '../../model/durable-workflow.ts';
import { digest, stableJson } from '../../provider/durable-workflow/public.ts';
import type { ImplementationSelfTestObservation, RuntimeReportSnapshotV1 } from '../../model/runtime.ts';
import type { DurableLedger, StoredInstance } from '../../provider/durable-workflow/public.ts';
import { acceptancePreparationObservation, acceptancePreparationReworkStep, isPreparationBlocker } from './acceptance-workspace.ts';
import { activeAction, assessmentDispositionEnabled, decisionProvenanceMatches, equal, fail, hashValid, liveEffect, oidValid, ok, safePath, sameTask, validKey, workflowOwnsDispatch } from './rules.ts';

const requiredEvidence: Readonly<Record<DurableVerificationCapability, readonly string[]>> = {
  'module-inspection': ['file'], 'module-shell': ['command-receipt'], 'governed-commit': ['git-commit'],
  'workspace-build': ['command-receipt'], 'workspace-preview': ['file'], 'workspace-browser': ['browser-input', 'browser-screenshot'],
  'external-execution': ['execution-session'], 'approved-build': ['command-receipt', 'file'],
};
const deferred = (name: DurableVerificationCapability) => name.startsWith('workspace-') || name === 'external-execution' || name === 'approved-build';
const auditSources = { 'module-inspection': 'candidate-file', 'module-shell': 'task-command', 'governed-commit': 'candidate-commit',
  'external-execution': 'external-session', 'approved-build': 'task-command' } as const;

export function blockedRoutingEnabled(value: StoredInstance): boolean {
  const step = value.definition.steps[value.stepId];
  return workflowOwnsDispatch(value) && !!step && 'blockedRouting' in step && step.blockedRouting === true;
}

export function verificationCapabilitiesValid(value: unknown, evidenceAudit = false): value is DurableVerificationCapabilitySnapshot {
  const known = evidenceAudit ? DURABLE_EVIDENCE_AUDIT_CAPABILITIES : DURABLE_VERIFICATION_CAPABILITIES;
  if (!value || typeof value !== 'object' || !('stage' in value) || (value.stage !== 'A12a' && value.stage !== 'A12b') || !('status' in value)
    || !Array.isArray(value.status) || value.status.length !== known.length) return false;
  return new Set(value.status.map(row => row?.capability)).size === known.length && value.status.every(row =>
    row && known.some(item => item === row.capability) && ['available', 'candidate-pending', 'unavailable'].includes(row.status)
    && (row.status !== 'candidate-pending' || deferred(row.capability))
    && (row.status === 'available' && row.reason === undefined || typeof row.reason === 'string' && validKey(row.reason.trim())));
}

export function implementationTestCommand(argv: readonly string[]): boolean {
  if (!Array.isArray(argv) || !argv.length || argv.length > 32 || !argv.every(arg => typeof arg === 'string' && validKey(arg))) return false;
  const [entry, op, name] = argv;
  const executable = basename(entry!.replaceAll('\\', '/')).toLowerCase().replace(/\.(?:cmd|exe|ps1)$/, '');
  if (executable === 'node') return op === '--check' && typeof name === 'string' || op === '--test';
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(executable)) return false;
  return op === 'test' || !!name && ['run', 'run-script'].includes(op ?? '') && /^(?:test|lint|typecheck|check|build)(?:[-:_][a-zA-Z0-9._:-]+)?$/.test(name);
}

export function implementationNodeFiles(argv: readonly string[]): string[] | undefined {
  if (argv[1] === '--check' && argv.length !== 3) return;
  const files: string[] = [];
  let options = argv[1] === '--test';
  const withValue = new Set(['--test-concurrency', '--test-name-pattern', '--test-skip-pattern', '--test-shard', '--test-timeout']);
  for (let index = 2; index < argv.length; index++) {
    const arg = argv[index]!;
    if (options && arg === '--') {
      options = false;
      continue;
    }
    if (options && arg.startsWith('-')) {
      const [flag, ...value] = arg.split('=');
      if (arg === '--test-only') continue;
      if (!withValue.has(flag!) || (value.length ? !value.join('=') : !argv[index + 1] || argv[index + 1]!.startsWith('-'))) return;
      if (!value.length) index++;
      continue;
    }
    const file = arg.replaceAll('\\', '/').replace(/^\.\//, '');
    if (!safePath(file) || !file.split('/').every(part => /^[\p{L}\p{N}._@+ -]+$/u.test(part)
      && !part.startsWith('-') && !/[. ]$/.test(part))) return;
    files.push(file);
  }
  return files;
}

function commandInputFiles(argv: readonly string[]): string[] {
  const executable = basename(argv[0]?.replaceAll('\\', '/') ?? '').toLowerCase().replace(/\.(?:cmd|exe|ps1)$/, '');
  return executable === 'node' && (argv[1] === '--test' || argv[1] === '--check') ? implementationNodeFiles(argv) ?? [] : [];
}

/** A generic runner may have executed any file in its allowed scope. */
export function commandCaseSourcesOverlap(first: readonly string[], second: readonly string[]): boolean {
  const firstFiles = commandInputFiles(first);
  const secondFiles = commandInputFiles(second);
  return !firstFiles.length || !secondFiles.length || firstFiles.some(file => secondFiles.includes(file));
}

export function implementationTestMatches(requirement: DurableVerificationRequirement, argv: readonly string[]): boolean {
  return requirement.capability === 'module-shell' && implementationTestCommand(argv);
}

const behaviorKey = (requirement: DurableVerificationRequirement) => stableJson([
  requirement.id, requirement.stage, requirement.workItemId ?? null, requirement.capability, requirement.source ?? null,
  requirement.behavior ?? null, requirement.paths ?? [],
]);

export function verificationBehaviorGroups(requirements: readonly DurableVerificationRequirement[]): DurableVerificationRequirement[] {
  return [...new Map(requirements.map(requirement => [behaviorKey(requirement), requirement])).values()];
}

export function implementationTestRulesText(requirements: readonly DurableVerificationRequirement[]): string {
  const tests = verificationBehaviorGroups(requirements.filter(req => req.capability === 'module-shell'));
  return tests.length ? tests.map(req => [req.id, req.behavior].filter(Boolean).join(' ')).join('\n')
    + '\n选择获批模块内受候选 Git 跟踪的实际测试文件，在原项目根使用前台 run_shell，并通过原运行审批和写审计。'
    + '例如 node --test <实际模块测试文件>。node --check 仅可核对明确签发的语法要求，case 使用 syntax:<实际文件路径>。'
    + ' 正式 submit_report.evidence 每行用 JSON 写 requirementId、receiptId 和 case，case 填真实通过的测试名称。'
    + ' 同一验收项有多个签发行为时，另写原 behavior 并逐项选择不同的实际观察。' : '';
}

export function citesImplementationTest(text: string, token: string): boolean {
  const words = text.split(/[\s`"'，。；、()[\]{}]+/);
  return words.some(word => word === token || word.replace(/[,.!?;]+$/, '') === token);
}

export function revisionBehaviorLengthIssues(rows: unknown): DurableRevisionBehaviorLengthIssue[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || row.stage !== 'A12b'
      || typeof row.behavior !== 'string' || row.behavior.length <= 256) return [];
    const requirementId = typeof row.id === 'string' && /^AC-[0-9]+$/.test(row.id) && validKey(row.id) ? row.id : '未识别验收项';
    return [{ requirementId, index: index + 1, stage: 'A12b', actualLength: row.behavior.length, limit: 256 }];
  });
}

export function revisionBehaviorLengthMessage(issues: readonly DurableRevisionBehaviorLengthIssue[]): string {
  return 'verificationRequirements 的 A12b behavior 超限。' + issues.map(issue => '第 ' + issue.index + ' 条 '
    + issue.requirementId + ' A12b behavior 实长 ' + issue.actualLength + '，上限 ' + issue.limit).join('；') + '。';
}

export function readVerificationPlan(document: DurableEvidenceRef, bytes: Buffer, flowId: string,
  capabilities: DurableVerificationCapabilitySnapshot, items?: readonly DurableImplementationItem[], evidenceAudit = false,
  mode: 'signed-history' | 'issue' = 'signed-history', executionContract = false): DurableResult<DurableVerificationPlan> {
  const invalid = (reason: string) => fail('verification-plan-invalid', reason);
  const known = evidenceAudit ? DURABLE_EVIDENCE_AUDIT_CAPABILITIES : DURABLE_VERIFICATION_CAPABILITIES;
  if (!verificationCapabilitiesValid(capabilities, evidenceAudit) || digest(bytes) !== document.sha256) return invalid('当前验收能力快照或标准摘要无效。');
  const content = bytes.toString('utf8');
  const criteria = parseCriteriaText(content, { flowId, fileName: basename(document.path) });
  if (!criteria.ok || criteria.doc.status !== 'final') return invalid('当前标准须使用已签发的 final ans-criteria 条目。');
  const header = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  let raw: unknown;
  try {
    const yaml = header && parseDocument(header[1]!, { uniqueKeys: true });
    if (yaml?.errors.length) return invalid('标准 YAML 前置区无法解析。请修订 verificationRequirements 所在的前置区。');
    if (yaml) {
      const frontMatter = yaml.toJS({ maxAliasCount: 0 });
      if (mode === 'issue' && frontMatter && Object.hasOwn(frontMatter, 'command'))
        return invalid('正式标准不能签发 command。请保留业务行为、证据来源和种类，命令由执行角色选择。');
      raw = frontMatter?.verificationRequirements;
    }
  } catch { return invalid('标准 YAML 前置区无法核对。请修订 verificationRequirements 所在的前置区。'); }
  if (!Array.isArray(raw) || !raw.length || raw.length > 96) return invalid('标准须写入每项 verificationRequirements。');
  if (mode === 'issue') {
    const invalidA11Paths = raw.flatMap((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row) || row.stage !== 'A11' || !Object.hasOwn(row, 'paths')) return [];
      const criterion = criteria.doc.criteria.find(item => item.id === row.id);
      return ['第 ' + (index + 1) + ' 条' + (criterion ? ' ' + criterion.id : '') + ' A11 含不适用的 paths'];
    });
    if (invalidA11Paths.length) return invalid('verificationRequirements：' + invalidA11Paths.join('；')
      + '。请移除这些行的 paths，保留 A11 的 workItemId 以使用已批准工作项写域。独立验收文件路径写入对应的 A12b 条目。');
    const overlong = evidenceAudit ? revisionBehaviorLengthIssues(raw) : [];
    if (overlong.length) return fail('verification-behavior-length', revisionBehaviorLengthMessage(overlong));
  }
  const requirements: DurableVerificationRequirement[] = [];
  const legacyCommands = mode === 'signed-history' && raw.some(row => row && typeof row === 'object' && Object.hasOwn(row, 'command'));
  for (const row of raw) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['id', 'stage', 'capability', 'evidence', 'workItemId', 'command',
      ...(evidenceAudit ? ['behavior', 'source', 'paths'] : row.stage === 'A11' ? ['behavior'] : [])].includes(key))
      || (row.stage !== 'A11' && row.stage !== 'A12b') || !known.some(item => item === row.capability)) return invalid('标准缺少有效的阶段与能力，新合同不得引用退役工作区执行。');
    const capability: DurableVerificationCapability = row.capability;
    const linkedIndependentFile = evidenceAudit && executionContract && row.stage === 'A12b' && capability === 'module-inspection'
      && validKey(row.workItemId) && Array.isArray(row.paths) && row.paths.length > 0 && (items === undefined || items.some(item =>
        item.id === row.workItemId && row.paths.every((path: unknown) => typeof path === 'string'
          && item.paths.some(root => path === root || root.endsWith('/') && path.startsWith(root)))));
    if (mode === 'issue' && Object.hasOwn(row, 'command')) {
      const criterion = criteria.doc.criteria.find(item => item.id === row.id);
      return invalid(`verificationRequirements 中${criterion ? ' ' + criterion.id : ''} ${row.stage} 含旧 command 字段。请改为实际行为和证据要求，由执行角色选择命令。`);
    }
    if (row.command !== undefined && (!['module-shell', 'approved-build'].includes(capability) || !implementationTestCommand(row.command))) {
      const id = typeof row.id === 'string' ? row.id.slice(0, 80) : '未知条目';
      const argv = JSON.stringify(row.command).slice(0, 1400);
      return invalid(`verificationRequirements 中 ${id} ${row.stage} 的命令 ${argv} 不符合受治理的命令入口。`
        + '可用 node --test <测试文件>，并在测试内部验证业务命令及其预期退出结果。');
    }
    const criterion = criteria.doc.criteria.find(item => item.id === row.id);
    if (!criterion || !Array.isArray(row.evidence) || !row.evidence.length
      || !equal([...row.evidence].sort(), [...requiredEvidence[capability]].sort())
      || (row.stage === 'A11' ? deferred(row.capability) || typeof row.workItemId !== 'string' || !validKey(row.workItemId)
        || items !== undefined && !items.some(item => item.id === row.workItemId)
        : row.workItemId !== undefined && !linkedIndependentFile || !evidenceAudit && (row.capability === 'module-shell' || row.capability === 'governed-commit'))) {
      return invalid('标准条目的阶段、能力、证据类型或实施归属不匹配。');
    }
    const currentImplementation = evidenceAudit && row.stage === 'A11' && !legacyCommands;
    const behavior = currentImplementation ? row.behavior ?? criterion.title : row.behavior;
    const source = currentImplementation ? row.source ?? auditSources[capability as keyof typeof auditSources] : row.source;
    const sameGroup = requirements.filter(prior => prior.id === row.id && prior.stage === row.stage
      && prior.capability === capability && prior.workItemId === row.workItemId);
    if (sameGroup.length && (row.command !== undefined || sameGroup.some(prior => prior.command))) {
      if (!evidenceAudit || capability !== 'module-shell') return invalid('标准含重复的阶段能力与证据要求。');
      if (!row.command || sameGroup.some(prior => !prior.command)) {
        return invalid(`verificationRequirements 中 ${row.id} ${row.stage} 的同组 module-shell 要求须逐条写明字面 command。`);
      }
      if (sameGroup.some(prior => equal(prior.command, row.command))) {
        return invalid(`verificationRequirements 中 ${row.id} ${row.stage} 重复声明命令 ${JSON.stringify(row.command)}。`);
      }
    }
    if (evidenceAudit && row.stage === 'A12b' && (!validKey(row.behavior) || row.source !== auditSources[row.capability as keyof typeof auditSources]
      || (row.capability === 'module-inspection' || row.capability === 'approved-build') && !row.paths
      || row.paths !== undefined && (!Array.isArray(row.paths) || !row.paths.length || row.paths.length > 24
        || !row.paths.every(safePath) || new Set(row.paths).size !== row.paths.length))) {
      return invalid('独立审计项须明确实际行为、允许的来源及需核对的交付文件。');
    }
    if (mode === 'issue' && row.stage === 'A11' && ((currentImplementation || row.behavior !== undefined) && !validKey(behavior)
      || row.source !== undefined && row.source !== auditSources[capability as keyof typeof auditSources] || row.paths !== undefined)) {
      return invalid('A11 项须使用实际业务行为、对应能力的证据来源和已批准工作项。');
    }
    if (sameGroup.length && row.command === undefined && !sameGroup.some(prior => prior.command)
      && sameGroup.some(prior => prior.behavior === behavior && prior.source === source)) {
      return invalid('标准含重复的阶段、能力、证据来源与业务行为。');
    }
    requirements.push({ id: row.id, stage: row.stage, capability: row.capability, evidence: [...row.evidence],
      ...(row.stage === 'A11' && !legacyCommands ? {
        ...(behavior === undefined ? {} : { behavior }),
        ...(source === undefined ? {} : { source }),
      } : {}),
      ...(row.stage === 'A12b' && evidenceAudit ? { behavior: row.behavior, source: row.source, ...(row.paths ? { paths: row.paths } : {}) } : {}),
      ...(row.workItemId === undefined ? {} : { workItemId: row.workItemId }), ...(row.command === undefined ? {} : { command: [...row.command] }) });
  }
  if (criteria.doc.criteria.some(item => !requirements.some(row => row.id === item.id && (item.priority !== 'P0' || row.stage === 'A12b')))) {
    return invalid('每个签发条目须有有效职责及证据，所有 P0 条目须有独立验收职责。');
  }
  return ok({ standard: document, capabilities, capabilitiesDigest: digest(stableJson(capabilities)), requirements });
}

export function currentVerificationPlan(ledger: DurableLedger, value: StoredInstance): DurableVerificationPlan | undefined {
  const standard = value.graph?.tasks.findLast(task => task.capability === 'independent-standard' && task.outcome === 'accepted'
    && task.baselineOid === value.baseline?.oid);
  const document = standard?.documents?.find(doc => /^docs\/quality\/[a-z0-9-]+-criteria-v[1-9][0-9]*\.md$/.test(doc.path));
  const bytes = document && ledger.evidence(value.ref.instanceId, document.sha256);
  if (!standard?.verificationCapabilities || !document || !bytes) return;
  const audit = value.definition.schema === 2 && !!value.definition.evidenceAudit;
  const parsed = readVerificationPlan(document, bytes, standard.flowId, standard.verificationCapabilities, undefined, audit, 'signed-history',
    value.definition.schema === 2 && !!value.definition.executionContract);
  return parsed.ok && (audit || !unavailableVerification(parsed.value)) ? parsed.value : undefined;
}

export function unavailableVerification(plan: DurableVerificationPlan) {
  return plan.capabilities.status.find(row => row.status === 'unavailable' && plan.requirements.some(req => req.capability === row.capability));
}

export function implementationWorkOrder(value: Pick<StoredInstance, 'ref'>, item: DurableImplementationItem, task: DurableTaskBinding,
  plan: DurableVerificationPlan): DurableImplementationWorkOrder {
  const requirements = plan.requirements.filter(row => row.stage === 'A11' && row.workItemId === item.id);
  if (!requirements.length) {
    requirements.push({ id: 'module-review', stage: 'A11', capability: 'module-inspection', evidence: ['file'], workItemId: item.id });
  }
  const order = { schema: 'implementation-work-order/v1' as const, task, workItemId: item.id, paths: [...item.paths],
    standard: plan.standard, capabilitiesDigest: plan.capabilitiesDigest, requirements, deferredChecks: plan.requirements.filter(row => row.stage === 'A12b') };
  return { ...order, digest: digest(stableJson([value.ref, order])) };
}

export function implementationWorkOrderMatches(value: Pick<StoredInstance, 'ref'>, item: DurableImplementationItem, task: DurableTaskBinding,
  plan: DurableVerificationPlan, original: DurableImplementationWorkOrder): boolean {
  if (equal(original, implementationWorkOrder(value, item, task, plan))) return true;
  // Older A11 work orders carried neither behavior nor source, even when the signed document supplied these fields.
  const historical = { ...plan, requirements: plan.requirements.map(requirement => {
    if (requirement.stage !== 'A11') return requirement;
    const { behavior: _behavior, source: _source, ...row } = requirement;
    return row;
  }) };
  return equal(original, implementationWorkOrder(value, item, task, historical));
}

export function workOrderText(order: DurableImplementationWorkOrder): string {
  const checks = implementationTestRulesText(order.requirements);
  const semantics = checks
    ? '先在批准范围内完成实现并提交，随后在干净的已提交候选上通过原 run_shell 审批执行。命中语法后仍需核对项目文件、实际执行器和写审计。\n' + checks
    : '按获批职责做相称的模块自查，核对本模块文件、内容和说明，完成实际提交。';
  const { requirements, deferredChecks, ...identity } = order;
  const display = (items: readonly DurableVerificationRequirement[]) => verificationBehaviorGroups(items)
    .map(({ command: _historicalCommand, ...requirement }) => requirement);
  return '应用生成的本轮实施工单（已批准工作项及正式验收依据）：\n' + JSON.stringify({ ...identity, requirements: display(requirements), deferredChecks: display(deferredChecks) })
    + '\n按已批准产品意图、提案和工作项实施本模块。' + semantics
    + '唯一提交完成后不可再次暂存。正式回交应列实际提交、自测的应用回执引用（工具调用或回执 ID）、结果及限制。'
    + '应用保存实际执行原件，正式报告须逐项提供可复核观察。项目级执行由经批准的执行方完成，取证工单登记实际来源，独立质检审计证据。';
}

export type CommandEvidenceClaim = { requirementId: string; receiptId: string; case: string; behavior?: string };

export function commandEvidenceClaim(text: string): CommandEvidenceClaim | undefined {
  try {
    const row = JSON.parse(text) as CommandEvidenceClaim;
    if (row && validKey(row.requirementId) && validKey(row.receiptId) && validKey(row.case)
      && (row.behavior === undefined || validKey(row.behavior))) return row;
  } catch { /* Other structured or ordinary report evidence is allowed. */ }
}

export function commandClaimMatches(requirements: readonly DurableVerificationRequirement[], requirement: DurableVerificationRequirement,
  claim: CommandEvidenceClaim): boolean {
  if (claim.requirementId !== requirement.id) return false;
  const group = verificationBehaviorGroups(requirements.filter(other => other.id === requirement.id
    && other.capability === requirement.capability && other.source === requirement.source));
  return claim.behavior === undefined ? group.length === 1 : claim.behavior === requirement.behavior;
}

/** A signed descriptive wrapper may name actual single-file runs, but may not replace the signed assertion. */
const historicalNodeTestWrapper = /^(?:责任 ([a-z0-9-]+)：)?以文件级(?:完整)? argv `node --test ([^`]+)` 运行实际 Node(?: (\d+))? 进程，exit 0，tests (\d+) \/ pass (\d+) \/ fail 0（([^）]+)）；(.+)$/u;
type HistoricalNodeTestFile = { path: string; tests: number; nodeMajor?: string };

export function claimsHistoricalNodeTestScope(behavior: string | undefined): boolean {
  return /以文件级(?:完整)?\s+argv\s+`node\s+--test\b|运行实际\s+Node\s+\d+\s*进程|`node\s+--test\b[^`]+`[^。]*(?:分文件回执|tests\s+\d+\s*\/\s*pass)/iu.test(behavior ?? '');
}

export function historicalNodeTestScope(previous: string | undefined, current: string | undefined, collector: string): HistoricalNodeTestFile[] | undefined {
  if (!previous || !current) return;
  const signed = historicalNodeTestWrapper.exec(current);
  if (!signed || signed[1] && signed[1] !== collector || signed[4] !== signed[5]) return;
  const [, , commandPaths, nodeMajor, total, , label, behavior] = signed;
  if (previous !== current) {
    const original = /^(?:独立)?运行[^，；。]+，(.+)$/u.exec(previous)?.[1];
    const normalize = (text: string) => text.replace(/；退出码为 0 且摘要包含断言计数。$/u, '。').replaceAll('真实 Node 进程', '真实进程');
    if (!original || normalize(original) !== normalize(behavior!)) return;
  }
  const files = commandPaths!.split(' ');
  if (new Set(files).size !== files.length || !files.every(path => safePath(path) && /\.[cm]?[jt]s$/u.test(path))) return;
  const version = nodeMajor ? { nodeMajor } : {};
  if (files.length === 1 && /^回执 [A-Z][0-9]+$/u.test(label!)) return [{ path: files[0]!, tests: Number(total), ...version }];
  if (files.length < 2 || !label!.startsWith('分文件回执 ')) return;
  const splits = label!.slice('分文件回执 '.length).split('、').map(item => /^([A-Z][0-9]+) (\d+)\/(\d+)$/u.exec(item));
  if (splits.length !== files.length || splits.some(match => !match || match[2] !== match[3])
    || new Set(splits.map(match => match?.[1])).size !== files.length) return;
  const scope = files.map((path, position) => ({ path, tests: Number(splits[position]![2]), ...version }));
  return scope.reduce((count, row) => count + row.tests, 0) === Number(total) ? scope : undefined;
}

export function collectHistoricalNodeTestScope<T>(scope: readonly HistoricalNodeTestFile[],
  verifyFile: (file: HistoricalNodeTestFile) => T | undefined): T[] | undefined {
  const certified = scope.map(verifyFile);
  return certified.every(file => file !== undefined) ? certified : undefined;
}

export function historicalBundledNodeMajor(observation: ImplementationSelfTestObservation | undefined, observedAt: string, major: string): boolean {
  const transport = observation?.process?.transport;
  if (!observation?.process?.started || transport?.kind !== 'bundled-node' || !isAbsolute(transport.executable)
    || !equal(transport.argv, observation.argv.slice(1)) || !process.versions.electron || process.versions.node.split('.')[0] !== major) return false;
  const canonical = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  if (canonical(transport.executable) !== canonical(process.execPath)) return false;
  try {
    // Inspect the current trusted executable only. A replaced or newer host cannot attest this older receipt.
    const { birthtimeMs, ctimeMs, mtimeMs } = statSync(process.execPath);
    const observedMs = Date.parse(observedAt);
    return [birthtimeMs, ctimeMs, mtimeMs].every(time => time > 0 && time <= observedMs);
  } catch { return false; }
}

export function readCommandObservation(ledger: DurableLedger, value: StoredInstance, ref: DurableEvidenceRef): ImplementationSelfTestObservation | undefined {
  if (ref.path !== 'ans-evidence/' + ref.sha256) return;
  const bytes = ledger.evidence(value.ref.instanceId, ref.sha256);
  if (!bytes || digest(bytes) !== ref.sha256) return;
  try {
    const original = JSON.parse(bytes.toString('utf8')) as ImplementationSelfTestObservation
      | { kind: 'implementation-self-test-observation'; observation: ImplementationSelfTestObservation };
    const observation = 'observation' in original ? original.kind === 'implementation-self-test-observation' ? original.observation : undefined : original;
    if (!observation || !Array.isArray(observation.argv) || !observation.outcome || typeof observation.outcome !== 'object') return;
    return observation;
  } catch { return; }
}

export function observedCommandCase(observation: ImplementationSelfTestObservation, requirement: Pick<DurableVerificationRequirement, 'behavior'>,
  name: string): boolean {
  const output = observation.output;
  if (!output || typeof output.stdout !== 'string' || typeof output.stderr !== 'string'
    || output.stdoutTruncated !== false || output.stderrTruncated !== false || !observation.process?.started
    || !observation.process.transport || !observation.writeAuditPassed || !validKey(observation.reviewedBy)
    || observation.outcome.exitCode !== 0 || observation.outcome.signal || observation.outcome.error
    || observation.outcome.timedOut || observation.failure) return false;
  const executable = basename(observation.argv[0]?.replaceAll('\\', '/') ?? '').toLowerCase().replace(/\.(?:cmd|exe|ps1)$/, '');
  if (executable === 'node' && observation.argv[1] === '--check') {
    const file = observation.argv[2]?.replaceAll('\\', '/').replace(/^\.\//, '');
    return !!requirement.behavior && /^(?:syntax(?: check)?(?:\s*[:：]|\s+of\b|$)|语法检查(?:\s*[:：]|\s|$))/iu.test(requirement.behavior)
      && observation.argv.length === 3 && safePath(file) && name === 'syntax:' + file
      && !output.stdout.trim() && !output.stderr.trim();
  }
  const lines = output.stdout.trimEnd().split(/\r?\n/);
  const tap = lines.includes('TAP version 13');
  const summaryRow = tap ? /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)\s*$/u
    : /^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)\s*$/u;
  const summaryFields = ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms'];
  const resultLines = lines.slice(0, -summaryFields.length);
  const summary = lines.slice(-summaryFields.length).map(line => summaryRow.exec(line));
  if (!summaryFields.every((field, index) => summary[index]?.[1] === field) || resultLines.some(line => summaryRow.test(line))) return false;
  const [tests, suites, passed, failed, cancelled, skipped, todo] = summary.map(match => Number(match?.[2]));
  if (![tests, suites, passed, failed, cancelled, skipped, todo].every(Number.isSafeInteger)
    || tests !== passed! + skipped! + todo! || !passed || failed !== 0 || cancelled !== 0) return false;
  // File wrappers, suite summaries, skip/todo directives and duplicate names cannot identify a passed case.
  if (commandInputFiles(observation.argv).includes(name.replaceAll('\\', '/').replace(/^\.\//, ''))) return false;
  if (/^(?:[a-z]:)?(?:[./\\\w@+-]+[/\\])*[.\w@+-]+\.[cm]?[jt]s$/i.test(name)) return false;
  if (tap) {
    const pending = new Map<number, { name: string; suite: boolean }>();
    let matches = 0;
    for (const line of resultLines) {
      const start = /^(\s*)# Subtest: (.+)$/u.exec(line);
      if (start) {
        const depth = start[1]!.length;
        for (const [parent, test] of pending) if (parent < depth) test.suite = true;
        pending.set(depth, { name: start[2]!, suite: false });
      }
      const result = /^(\s*)ok \d+ - (.+)$/u.exec(line);
      if (!result) continue;
      const depth = result[1]!.length;
      const test = pending.get(depth);
      pending.delete(depth);
      if (test?.name === name && !test.suite && result[2] === name) matches++;
    }
    return matches === 1;
  }
  const passes = resultLines.flatMap(line => {
    const match = /^(\s*)✔ (.+) \(\d+(?:\.\d+)?ms\)\s*$/u.exec(line);
    return match ? [{ indentation: match[1]!, name: match[2]! }] : [];
  });
  if (passes.length !== passed + suites!) return false;
  return passes.filter(row => row.name === name && !resultLines.includes(row.indentation + '▶ ' + row.name)).length === 1;
}

type SelfTestReport = { report: RuntimeReportSnapshotV1; retestKey?: string };

export function implementationCoverage(ledger: DurableLedger, value: StoredInstance, child: DurablePendingTask, candidateOid: string,
  reports: readonly SelfTestReport[]) {
  const order = child.workOrder;
  if (!order) return [];
  const requirements = verificationBehaviorGroups(order.requirements.filter(req => req.capability === 'module-shell'));
  const facts = ledger.facts(value.ref.instanceId).flatMap(row => {
    if (row.receipt.state === 'ignored' || row.fact.kind !== 'capability-event' || row.fact.event.input.kind !== 'implementation-self-test'
      || row.fact.event.stepId !== child.stepId || row.fact.event.attempt !== child.attempt) return [];
    const { receipt } = row.fact.event.input;
    return sameTask(receipt.task, child.task) && receipt.workOrderDigest === order.digest && receipt.candidateOid === candidateOid
      && receipt.executionEvidence?.sha256 === receipt.executionDigest
      && (!receipt.retest || receipt.retest.standardSha256 === order.standard.sha256) ? [{ key: row.fact.key, receipt }] : [];
  });
  const claimed = reports.flatMap(({ report, retestKey }) => {
    if (report.origin !== 'submitted-report' || report.status !== 'completed' || report.taskId !== child.taskId
      || report.source.roleId !== child.roleId) return [];
    return (report.evidence ?? []).flatMap(evidence => {
      const claim = commandEvidenceClaim(evidence.text);
      if (!claim) return [];
      const requirement = requirements.find(req => commandClaimMatches(requirements, req, claim));
      if (!requirement) return [];
      const match = facts.filter(({ key, receipt }) => receipt.turnId === report.source.turnId && receipt.retest?.key === retestKey
        && (claim.receiptId === key || claim.receiptId === receipt.toolCallId));
      if (match.length !== 1) return [];
      const [{ key, receipt }] = match;
      const observed = readCommandObservation(ledger, value, receipt.executionEvidence!);
      if (!observed || observed.roleId !== child.roleId || observed.turnId !== receipt.turnId || observed.toolCallId !== receipt.toolCallId
        || observed.reviewedBy !== receipt.reviewedBy || !equal(observed.argv, receipt.argv) || receipt.retest
        && (observed.strictAudit?.status !== 'passed' || observed.strictAudit.digest !== receipt.retest.auditDigest)
        || !observedCommandCase(observed, requirement, claim.case)) return [];
      return [{ key, receipt, requirement, case: claim.case }];
    });
  });
  return claimed.filter(row => !claimed.some(other => row.case === other.case
    && behaviorKey(row.requirement) !== behaviorKey(other.requirement)
    && (row.key === other.key || commandCaseSourcesOverlap(row.receipt.argv, other.receipt.argv))));
}

export function missingImplementationTests(ledger: DurableLedger, value: StoredInstance, child: DurablePendingTask, candidateOid: string,
  reports: readonly SelfTestReport[]): DurableVerificationRequirement[] {
  const covered = new Set(implementationCoverage(ledger, value, child, candidateOid, reports).map(row => behaviorKey(row.requirement)));
  return verificationBehaviorGroups(child.workOrder?.requirements.filter(req => req.capability === 'module-shell') ?? [])
    .filter(requirement => !covered.has(behaviorKey(requirement)));
}

export function cleanRetestObservation(disposition: Pick<DurableA11Disposition, 'candidateOid' | 'branch'>,
  observation: DurableA11GitObservation): boolean {
  return observation.head === disposition.candidateOid && observation.branch === disposition.branch && !!observation.indexDigest
    && !!observation.worktreeDigest && !observation.lock && !observation.stagedPaths.length && !observation.trackedDirty
    && observation.untrackedPaths?.length === 0;
}

function activeBlockedScope(ledger: DurableLedger, value: StoredInstance): DurableBlockedRoutingProjection | undefined {
  if (value.status !== 'waiting') return;
  const rows = ledger.facts(value.ref.instanceId).flatMap(row => row.receipt.state !== 'ignored' && row.fact.kind === 'capability-event'
    && (!['evidence-revision-limit-exhausted', 'customer-missing-evidence-accepted'].includes(row.fact.event.input.kind) || row.receipt.state === 'consumed')
    && row.fact.event.stepId === value.stepId && row.fact.event.attempt === value.attempt ? [row.fact.event.input] : []);
  const assessment = assessmentDispositionEnabled(value) && rows.findLast(row => row.kind === 'assessment-disposition-recorded');
  if (assessment && assessment.kind === 'assessment-disposition-recorded' && assessment.disposition.kind === 'scope'
    && !assessment.disposition.scopeRevision
    && rows.some(row => row.kind === 'assessment-disposition-notified' && row.dispositionKey === assessment.disposition.key)) {
    const item = assessment.disposition;
    const reason = item.reason + ' 受影响的签发项：' + item.requirements?.join('、') + '。当前无经核对可直接执行的签发修订，保留原批准依据。';
    const scope = newBlockedScope(value, item.task, item.basis.standard, reason, item.basis.candidateOid, undefined, false);
    const decision = rows.find(row => row.kind === 'blocked-scope-decided' && row.decision.requestId === scope.binding.requestId);
    return { ...scope, ...(decision?.kind === 'blocked-scope-decided' ? { decision: decision.decision } : {}) };
  }
  const audit = rows.findLast(row => row.kind === 'evidence-audit-blocked' && row.scope.origin.entry === value.entry);
  const scope = audit?.kind === 'evidence-audit-blocked' ? currentEvidenceAuditScope(rows, audit.scope) : undefined;
  const resumedEvidence = scope && rows.find(row => row.kind === 'blocked-scope-resumed' && row.requestId === scope.binding.requestId && row.evidenceAction);
  if (audit?.kind === 'evidence-audit-blocked' && !scope
    || resumedEvidence?.kind === 'blocked-scope-resumed' && resumedEvidence.evidenceAction !== 'rework') return;
  if (audit?.kind === 'evidence-audit-blocked' && scope && !rows.some(row => row.kind === 'evidence-collection-recorded'
    && row.basis.candidateOid === audit.basis.candidateOid && row.basis.generation > audit.basis.generation)) {
    const decision = rows.find(row => row.kind === 'blocked-scope-decided' && row.decision.requestId === scope.binding.requestId);
    const retired = decision?.kind === 'blocked-scope-decided' && decision.decision.option === 'compromise'
      ? value.graph?.documentRevisions?.findLast(revision => revision.status === 'withdrawn' && revision.origin.entry === value.entry
        && revision.origin.stepId === value.stepId && revision.origin.attempt === value.attempt
        && revision.origin.taskId === scope.origin.task.taskId && revision.withdrawal?.scopeRequestId === scope.binding.requestId) : undefined;
    const withdrawal = retired && ledger.fact(value.ref.instanceId, 'document-revision:' + retired.id + ':withdrawn');
    return { ...scope, ...(decision?.kind === 'blocked-scope-decided' ? { decision: decision.decision } : {}),
      ...(retired && withdrawal?.receipt.state === 'consumed' && withdrawal.fact.kind === 'document-revision'
        && withdrawal.fact.state === 'withdrawn' && withdrawal.fact.revisionId === retired.id && equal(withdrawal.fact.withdrawal, retired.withdrawal)
        ? { retiredRevisionId: retired.id } : {}),
      ...(resumedEvidence ? { resumePending: true as const } : {}) };
  }
  if (!blockedRoutingEnabled(value)) return;
  const preparation = acceptancePreparationObservation(ledger, value);
  if (preparation && isPreparationBlocker(preparation.result)) {
    const scope = acceptancePreparationScope(value, preparation);
    if (!scope) return;
    const decisions = rows.flatMap(row => row.kind === 'blocked-scope-decided' ? [row.decision] : []);
    const decision = decisions.find(row => row.requestId === scope.binding.requestId)
      ?? (!preparation.confirmation ? decisions.findLast(row => row.option === 'wait' && rows.some(saved =>
        saved.kind === 'acceptance-preparation-observed' && saved.observation.prepareKey === preparation.prepareKey
        && acceptancePreparationScope(value, saved.observation)?.binding.requestId === row.requestId)) : undefined);
    return { ...scope, ...(decision ? { decision } : {}) };
  }
  const a11 = a11DispositionProjection(ledger, value);
  if (a11?.state === 'parked' && (!a11.retest || a11.retest.blocker || !cleanRetestObservation(a11, a11.observation)
    || a11.standardState !== 'verified' || a11.resumeExhausted || a11.confirmation)) {
    const scope = a11Scope(value, a11);
    const current = rows.find(row => row.kind === 'blocked-scope-decided' && row.decision.requestId === scope.binding.requestId);
    if (current?.kind === 'blocked-scope-decided') return { ...scope, decision: current.decision };
    if (a11.confirmation || a11.resumeExhausted) return scope;

    const belongsToCurrentDisposition = (disposition: DurableA11Disposition) => disposition.key === a11.key && disposition.entry === a11.entry;
    const lastResume = rows.findLastIndex(row => row.kind === 'a11-disposition-resumed' && belongsToCurrentDisposition(row.disposition));
    const parkedRequests = new Set<string>();
    let decision: DurableBlockedRoutingProjection['decision'];
    for (const row of rows.slice(lastResume + 1)) {
      if ((row.kind === 'a11-disposition-updated' || row.kind === 'a11-retest-observed') && row.disposition.state === 'parked'
        && belongsToCurrentDisposition(row.disposition)) {
        parkedRequests.add(a11Scope(value, row.disposition).binding.requestId);
      } else if (row.kind === 'blocked-scope-decided' && row.decision.option === 'wait' && parkedRequests.has(row.decision.requestId)) {
        decision = row.decision;
      }
    }
    return { ...scope, ...(decision ? { decision } : {}) };
  }
  const prepared = rows.findLast(row => row.kind === 'blocked-scope-prepared');
  if (prepared?.kind !== 'blocked-scope-prepared' || prepared.scope.origin.entry !== value.entry) return;
  const resumed = rows.some(row => row.kind === 'blocked-scope-resumed' && row.requestId === prepared.scope.binding.requestId);
  const resumePending = resumed && prepared.scope.origin.task.stage === 'A12a' && value.graph?.tasks.some(task =>
    sameTask(task.task, prepared.scope.origin.task) && task.outcome === 'rework');
  if (resumed && !resumePending) return;
  const decision = rows.find(row => row.kind === 'blocked-scope-decided' && row.decision.requestId === prepared.scope.binding.requestId);
  return { ...prepared.scope, ...(decision?.kind === 'blocked-scope-decided' ? { decision: decision.decision } : {}),
    ...(resumePending ? { resumePending: true as const } : {}) };
}

export const blockedScopeReplyFactKey = (requestId: string) => 'blocked-scope-replied:' + requestId;
export const blockedScopeReplyModelPrefix = 'model:blocked-scope-reply:';

export function blockedScopeReplyRecord(ledger: DurableLedger, value: StoredInstance, requestId: string) {
  const row = ledger.fact(value.ref.instanceId, blockedScopeReplyFactKey(requestId));
  return row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event'
    && row.fact.event.input.kind === 'blocked-scope-replied' ? { reply: row.fact.event.input.reply, receipt: row.receipt } : undefined;
}

function blockedScopeReplyTarget(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection): DurableTaskBinding | undefined {
  if (value.engine !== 'healthy' || scope.resumePending || !scope.candidateOid || !value.graph?.flowId
    || scope.origin.entry !== value.entry || scope.origin.attempt !== value.attempt || scope.origin.stepId !== value.stepId
    || scope.governanceDigest !== scopeGovernanceDigest(value)) return;
  const currentTask = (binding: DurableTaskBinding) => value.graph?.tasks.find(task => sameTask(task.task, binding)
    && task.stepId === value.stepId && task.attempt === value.attempt && task.flowId === value.graph?.flowId
    && task.taskId === binding.taskId && task.roleId === binding.roleId && !task.outcome
    && (task.state === 'pending' || task.state === 'reported'));
  if (!currentTask(scope.origin.task)) {
    const task = scope.origin.task;
    const dispatch = ledger.effect(value.ref.instanceId, 'model:' + task.taskId);
    if (!scope.evidenceAuditKey || activeAction(value) !== 'b3-implement-and-accept' || value.scope?.attempt !== value.attempt
      || value.task?.parentTaskId !== task.taskId || task.roleId !== 'convener' || task.stage !== 'B3'
      || task.stageAttempt !== value.attempt || task.parentTaskId !== value.ref.instanceId
      || dispatch?.state !== 'succeeded' || dispatch.intent.kind !== 'model-send' || !sameTask(dispatch.intent.task, task)
      || dispatch.intent.stepId !== value.stepId || dispatch.intent.attempt !== value.attempt
      || dispatch.intent.expected?.roleId !== task.roleId) return;
  }
  if (scope.a11DispositionKey) {
    const disposition = a11DispositionProjection(ledger, value);
    if (disposition?.key !== scope.a11DispositionKey || disposition.state !== 'parked' || disposition.confirmation
      || !sameTask(disposition.childTask, scope.origin.task) || !equal(disposition.standard, scope.document)
      || disposition.candidateOid !== scope.candidateOid) return;
    const parent = currentTask(disposition.parentTask);
    return parent?.capability === 'operations-implementation' && !parent.workItemId
      && scope.origin.task.parentTaskId === parent.taskId ? parent.task : undefined;
  }
  if (scope.a12bPrepareKey) {
    const preparation = acceptancePreparationObservation(ledger, value);
    if (preparation?.prepareKey !== scope.a12bPrepareKey || preparation.confirmation
      || !sameTask(preparation.basis.assessmentTask, scope.origin.task)) return;
  }
  return scope.origin.task;
}

function blockedScopeReplyAddress(value: StoredInstance, scope: DurableBlockedRoutingProjection,
  target: DurableTaskBinding): DurableDecisionBinding {
  const wait = scope.decision;
  if (wait?.option !== 'wait') return scope.binding;
  return {
    requestId: 'workflow-blocked-reply:' + digest(stableJson([value.ref, wait.requestId, wait.digest, wait.generation])),
    digest: digest(stableJson([value.ref, scope.binding, wait, target])),
    generation: scope.binding.generation,
  };
}

function recoveryDispositionKey(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection,
  target: DurableTaskBinding): string | undefined {
  if (scope.revisionLimitExhausted && sameTask(scope.origin.task, target)) {
    const fact = ledger.fact(value.ref.instanceId, scope.revisionLimitExhausted.key);
    if (fact?.receipt.state === 'consumed' && fact.fact.kind === 'capability-event' && fact.fact.event.input.kind === 'evidence-revision-limit-exhausted'
      && sameTask(fact.fact.event.input.task, target) && equal(fact.fact.event.input.scope.revisionLimitExhausted, scope.revisionLimitExhausted)
      && sameScopeMaterial(fact.fact.event.input.basis, scope) && fact.fact.event.input.scope.origin.entry === value.entry
      && fact.fact.stepId === value.stepId && fact.fact.attempt === value.attempt) return fact.fact.key;
  }
  const recovery = value.recovery;
  if (!recovery || value.status !== 'waiting' || !scope.evidenceAuditKey || activeAction(value) !== 'operations-implementation'
    || recovery.target.stepId !== value.stepId || recovery.target.attempt !== value.attempt || recovery.target.entry !== value.entry
    || scope.origin.stepId !== value.stepId || scope.origin.attempt !== value.attempt || scope.origin.entry !== value.entry
    || !sameTask(scope.origin.task, recovery.handback.parentTask) || !sameTask(target, recovery.handback.parentTask)) return;
  const checkpoint = ledger.fact(value.ref.instanceId, recovery.key);
  if (checkpoint?.receipt.state !== 'consumed' || checkpoint.fact.kind !== 'capability-event'
    || checkpoint.fact.event.input.kind !== 'blocked-workflow-recovered' || !equal(checkpoint.fact.event.input.checkpoint, recovery)) return;
  if (scope.evidenceReverificationKey) {
    const row = ledger.fact(value.ref.instanceId, scope.evidenceReverificationKey);
    if (row?.receipt.state !== 'consumed' || row.fact.kind !== 'capability-event' || row.fact.stepId !== value.stepId
      || row.fact.attempt !== value.attempt || row.fact.event.input.kind !== 'evidence-collection-revalidated') return;
    const revalidation = row.fact.event.input;
    const previous = revalidation.replacement && ledger.fact(value.ref.instanceId, 'evidence-audit-blocked:' + revalidation.replacement.scopeKey);
    const blocker = previous?.receipt.state !== 'ignored' && previous?.fact.kind === 'capability-event' ? previous.fact.event.input : undefined;
    const collector = value.graph?.tasks.find(task => sameTask(task.task, revalidation.task));
    if (!revalidation.replacement?.scope || !equal(revalidation.replacement.scope.binding, scope.binding)
      || !equal(revalidation.replacement.scope.origin, scope.origin) || !collector?.evidenceWorkOrder || collector.report?.key !== revalidation.reportKey
      || !sameTask(collector.evidenceWorkOrder.parentTask, target) || blocker?.kind !== 'evidence-audit-blocked' || blocker.legacy
      || !replaceableEvidenceScope(value, blocker.scope, revalidation.basis, target)
      || revalidation.basis.candidateOid !== recovery.handback.basis.candidateOid || revalidation.basis.branch !== recovery.handback.basis.branch) return;
    return recovery.key;
  }
  const row = ledger.fact(value.ref.instanceId, 'evidence-audit-blocked:' + scope.evidenceAuditKey);
  const blocker = row?.receipt.state !== 'ignored' && row?.fact.kind === 'capability-event' ? row.fact.event.input : undefined;
  if (blocker?.kind !== 'evidence-audit-blocked' || blocker.legacy
    || !sameTask(blocker.task, recovery.handback.task) && !sameTask(blocker.task, target)
    || !equal(blocker.scope.binding, scope.binding) || !equal(blocker.scope.origin, scope.origin)
    || !equal(blocker.basis, { ...recovery.handback.basis, generation: scope.binding.generation })) return;
  return recovery.key;
}

function projectedBlockedScopeReply(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection,
  reply: DurableBlockedScopeReply): DurableBlockedScopeReply {
  const key = recoveryDispositionKey(ledger, value, scope, reply.target);
  return reply.recoveryDispositionKey === key ? reply : { ...reply, recoveryDispositionKey: key };
}

export function blockedRoutingProjection(ledger: DurableLedger, value: StoredInstance): DurableBlockedRoutingProjection | undefined {
  const scope = activeBlockedScope(ledger, value);
  if (!scope) return;
  if (scope.evidenceReverificationKey && ledger.fact(value.ref.instanceId, scope.evidenceReverificationKey)?.receipt.state !== 'consumed') return scope;
  if (scope.a11DispositionKey && a11DispositionProjection(ledger, value)?.resumeExhausted) return scope;
  const current = blockedScopeReplyRecord(ledger, value, scope.binding.requestId);
  if (current) return { ...scope, reply: projectedBlockedScopeReply(ledger, value, scope, current.reply) };
  const target = blockedScopeReplyTarget(ledger, value, scope);
  if (!target || scope.decision && scope.decision.option !== 'wait') return scope;
  const replyRequest = blockedScopeReplyAddress(value, scope, target);
  const prior = blockedScopeReplyRecord(ledger, value, replyRequest.requestId)
    ?? (scope.decision?.option === 'wait' ? blockedScopeReplyRecord(ledger, value, scope.decision.requestId) : undefined);
  return prior ? { ...scope, reply: projectedBlockedScopeReply(ledger, value, scope, prior.reply) } : { ...scope, replyRequest };
}

export function revalidatedEvidenceScope(rows: readonly DurableCapabilityEvent['input'][], scope: DurableBlockedRoutingProjection): DurableBlockedRoutingProjection | undefined {
  const latest = rows.findLast(row => row.kind === 'evidence-collection-revalidated' && row.replacement?.scopeKey === scope.evidenceAuditKey);
  return latest?.kind === 'evidence-collection-revalidated' && latest.replacement ? latest.replacement.scope : scope;
}

function sameScopeMaterial(basis: DurableEvidenceAuditBasis, scope: DurableBlockedRoutingProjection): boolean {
  return basis.candidateOid === scope.candidateOid && basis.approvalDigest === scope.governanceDigest && equal(basis.standard, scope.document);
}

export function currentEvidenceAuditScope(rows: readonly DurableCapabilityEvent['input'][], original: DurableBlockedRoutingProjection): DurableBlockedRoutingProjection | undefined {
  let scope: DurableBlockedRoutingProjection | undefined = original;
  for (const row of rows) {
    if (!scope) return;
    if (row.kind === 'evidence-collection-revalidated' && row.replacement?.scopeKey === scope.evidenceAuditKey) scope = row.replacement?.scope;
    else if (row.kind === 'evidence-revision-limit-exhausted' && equal(row.replaces ?? row.previous, scope.binding) && sameScopeMaterial(row.basis, scope)) scope = row.scope;
    else if (row.kind === 'customer-missing-evidence-accepted' && equal(row.decision.scopeBinding, scope.binding) && sameScopeMaterial(row.basis, scope)) scope = row.replacement;
  }
  return scope;
}

export function replaceableEvidenceScope(value: StoredInstance, scope: DurableBlockedRoutingProjection | undefined, basis: DurableEvidenceAuditBasis,
  parent: DurableTaskBinding | undefined): (DurableBlockedRoutingProjection & { evidenceAuditKey: string }) | undefined {
  if (scope?.evidenceAuditKey && parent && sameTask(scope.origin.task, parent) && scope.origin.entry === value.entry
    && scope.origin.stepId === value.stepId && scope.origin.attempt === value.attempt && scope.binding.generation === basis.generation
    && scope.governanceDigest === basis.approvalDigest && scope.candidateOid === basis.candidateOid && equal(scope.document, basis.standard)) {
    return { ...scope, evidenceAuditKey: scope.evidenceAuditKey };
  }
}

export function blockedScopeReplyTextValid(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 4000 && !!text.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text);
}

export function newBlockedScopeReply(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection,
  input: DurableBlockedScopeReplyInput): DurableBlockedScopeReply | undefined {
  const request = scope.replyRequest;
  const target = blockedScopeReplyTarget(ledger, value, scope);
  if (!request || !target || !scope.candidateOid || !value.graph?.flowId || input.kind !== 'reply'
    || input.requestId !== request.requestId || input.digest !== request.digest || input.generation !== request.generation
    || !blockedScopeReplyTextValid(input.text) || !decisionProvenanceMatches(input.provenance?.source, input.provenance, request)
    || input.provenance.source === 'delegated-chief' && input.provenance.reason !== input.text) return;
  const { text, provenance } = input;
  const effectKey = blockedScopeReplyModelPrefix + digest(stableJson([value.ref, request]));
  const source = provenance.source === 'customer' ? '本人' : '获授权幕僚';
  const workOrder = value.graph.tasks.find(task => sameTask(task.task, scope.origin.task))?.workOrder;
  const recoveryKey = recoveryDispositionKey(ledger, value, scope, target);
  const deliveryText = [
    '工作流卡点收到' + source + '的直接回复。请按当前原工单职责处理。涉及签发材料、范围或权限的变更，须沿原受信审批入口提出。',
    '原卡：' + scope.binding.requestId,
    '原卡点任务：' + scope.origin.task.taskId + '（' + scope.origin.task.roleId + '）',
    '当前接收任务：' + target.taskId,
    '原卡点：' + scope.reason,
    '依据：' + scope.document.path + '（SHA-256 ' + scope.document.sha256 + '），候选 ' + scope.candidateOid,
    ...(workOrder ? ['原工单范围：' + workOrder.paths.join('、') + '（工单摘要 ' + workOrder.digest + '）'] : []),
    ...(scope.decision?.option === 'wait' ? ['原处置：保留原标准并等待。'] : []),
    ...(recoveryKey && scope.revisionLimitExhausted ? [
      '本回合只读核对原证据和未解决事项。修订额度已用尽。禁止运行命令、重跑测试、追加取证、改标准、派工或停止。',
    ] : recoveryKey ? [
      '本回合只核对已保留的原取证回执，按现有入口处置缺项或申请修订。请使用只读查阅；本回合禁止执行任何命令、重跑测试或追加取证。',
      '原执行回执：' + value.recovery!.handback.executionKeys.join('、'),
    ] : []),
    '回复原文：\n' + text,
  ].join('\n');
  return {
    ...request, kind: 'reply', text, provenance, ref: value.ref, flowId: value.graph.flowId, card: scope.binding,
    ...(scope.decision?.option === 'wait' ? { wait: scope.decision } : {}),
    ...(workOrder ? { workOrder: { digest: workOrder.digest, paths: workOrder.paths } } : {}),
    ...(recoveryKey ? { recoveryDispositionKey: recoveryKey } : {}),
    origin: scope.origin, document: scope.document, candidateOid: scope.candidateOid, governanceDigest: scope.governanceDigest,
    target, effectKey, deliveryText,
  };
}

export function blockedScopeReplyEffectCurrent(ledger: DurableLedger, value: StoredInstance, scope: DurableBlockedRoutingProjection,
  intent: DurableEffectIntent): boolean {
  const reply = scope.reply;
  const target = blockedScopeReplyTarget(ledger, value, scope);
  return !!reply && !!target && intent.kind === 'model-send' && intent.key === reply.effectKey
    && intent.stepId === value.stepId && intent.attempt === value.attempt && equal(reply.card, scope.binding)
    && equal(reply.ref, value.ref) && reply.flowId === value.graph?.flowId && equal(reply.origin, scope.origin)
    && equal(reply.document, scope.document) && reply.governanceDigest === scope.governanceDigest && reply.candidateOid === scope.candidateOid
    && (!scope.decision || scope.decision.option === 'wait'
      && (equal(reply.wait, scope.decision) || scope.decision.afterReply === reply.requestId))
    && sameTask(target, reply.target) && sameTask(intent.task, target)
    && intent.requestId === reply.requestId && intent.snapshotDigest === reply.digest
    && intent.expected?.roleId === target.roleId && intent.expected.inputDigest === digest(reply.deliveryText)
    && (!reply.workOrder || value.graph?.tasks.some(task => sameTask(task.task, reply.origin.task)
      && task.workOrder?.digest === reply.workOrder?.digest && equal(task.workOrder?.paths, reply.workOrder?.paths)));
}

export function blockedScopeEvent(input: DurableCapabilityEvent['input']): boolean {
  return ['blocked-scope-prepared', 'blocked-scope-decided', 'blocked-scope-replied', 'blocked-scope-resumed',
    'a11-disposition-updated', 'a11-disposition-resumed', 'a11-retest-observed', 'acceptance-preparation-observed',
    'evidence-collection-dispatched', 'evidence-collection-recorded', 'evidence-collection-revalidated', 'evidence-collection-closed', 'evidence-execution-recorded',
    'evidence-audit-blocked', 'customer-missing-evidence-accepted', 'document-revision-limit-refused', 'evidence-revision-limit-exhausted', 'assessment-disposition-recorded', 'assessment-disposition-notified',
    'b2-evidence-scope-prepared', 'b2-evidence-scope-decided'].includes(input.kind);
}

export function newEvidenceAuditScope(value: StoredInstance, task: DurableTaskBinding, basis: import('../../model/durable-workflow.ts').DurableEvidenceAuditBasis,
  reason: string, actions: Pick<DurableBlockedRoutingProjection, 'evidenceRoute' | 'evidenceCompromise' | 'evidenceRework'> = {},
  evidenceReverificationKey?: string, revisionLimitExhausted?: DurableBlockedRoutingProjection['revisionLimitExhausted'], customerAcceptanceKey?: string): DurableBlockedRoutingProjection {
  const original = newBlockedScope(value, task, basis.standard, reason, basis.candidateOid, undefined, false);
  const step = value.definition.steps[value.stepId];
  const stopId = step && 'action' in step ? step.on?.blocked ?? ('onFailure' in step ? step.onFailure : undefined) : undefined;
  const target = stopId ? value.definition.steps[stopId] : undefined;
  const retryEvidence = assessmentDispositionEnabled(value) && !!value.graph?.proofs['assessment-disposition'];
  if (revisionLimitExhausted) actions = { evidenceRoute: actions.evidenceRoute, evidenceRework: actions.evidenceRework };
  const options = retryEvidence && !revisionLimitExhausted && !customerAcceptanceKey && !actions.evidenceCompromise && !actions.evidenceRework ? []
    : original.options.filter(option => (option.id !== 'wait' || !customerAcceptanceKey && !revisionLimitExhausted && !evidenceReverificationKey && !actions.evidenceCompromise?.reviewOnly && !actions.evidenceRework)
      && (option.id !== 'stop' || target && 'terminal' in target && ['blocked', 'stopped'].includes(target.terminal)));
  if (actions.evidenceRoute && (!retryEvidence || activeAction(value) === 'operations-implementation')) options.unshift({ id: 'route', label: '换用已核实的取证来源', impact: '在同一候选和签发标准下，由原授权属主核对并提交已有证据。来源：'
    + actions.evidenceRoute.artifacts.map(artifact => artifact.path || artifact.receiptId).join('、') });
  if (actions.evidenceRework) options.unshift({ id: 'rework', label: '派原属主补齐签发文件',
    impact: '仅派 ' + actions.evidenceRework.ownerTask.roleId + ' 在原获批写域补齐 ' + actions.evidenceRework.paths.join('、')
      + '。按原工单、候选提交和验收门禁核验。' });
  const compromise = actions.evidenceCompromise;
  if (compromise) options.unshift({ id: 'compromise', label: '申请调整签发要求', impact: compromise.reviewOnly
    ? '请原运营发起原签发标准的正式审查，由原签发属主说明各缺项拟调整的来源、范围和影响，再经原文件批准。现有签发条件及缺项继续有效。'
    : '原条目 ' + compromise.requirementIds.join('、') + ' 改用可核候选文件时，当前无法实证的行为仍缺原执行证明。提议参考 '
      + compromise.paths.join('、') + '，需经原文件修订审批并重新审计。' });
  const evidenceAuditKey = digest(stableJson([value.ref, original.origin, basis, reason, options, actions, ...(evidenceReverificationKey ? [evidenceReverificationKey] : []),
    ...(revisionLimitExhausted ? [revisionLimitExhausted] : []), ...(customerAcceptanceKey ? [customerAcceptanceKey] : [])]));
  return { ...original, ...actions, options, evidenceAuditKey,
    ...(evidenceReverificationKey ? { evidenceReverificationKey } : {}),
    ...(revisionLimitExhausted ? { revisionLimitExhausted } : {}),
    binding: { requestId: 'workflow-blocked-scope:' + evidenceAuditKey, digest: evidenceAuditKey, generation: basis.generation } };
}

function acceptancePreparationScope(value: StoredInstance, observation: DurableAcceptancePreparationObservation): DurableBlockedRoutingProjection | undefined {
  if (!isPreparationBlocker(observation.result)) return;
  const conflict = observation.materials.find(material => material.state !== 'verified');
  const extra = conflict ? ' 原签发依据当前状态：' + ({ missing: '缺失', drifted: '摘要已变', unreadable: '无法读取', verified: '已核对' })[conflict.state] + '。' : '';
  const scope = newBlockedScope(value, observation.basis.assessmentTask, observation.basis.criteria,
    observation.result.reason + extra, observation.basis.candidateOid, undefined, false);
  const retry = acceptancePreparationReworkStep(value);
  const rework = !observation.confirmation && !conflict && !!observation.rework
    && observation.effect?.state !== 'claimed' && observation.effect?.state !== 'unknown' && retry
    && (value.visits[retry.id] ?? 0) < retry.maxVisits;
  const options = observation.confirmation ? scope.options.map(option => option.id === 'wait'
    ? { ...option, label: '取消停止，继续等待' } : option)
    : rework ? [{ id: 'rework' as const, label: '由原运营安排 A11 返工',
      impact: '仅向获批原属主派发已核实的文件改动，真实收口后重新验收新候选。' }, ...scope.options] : scope.options;
  const sha = digest(stableJson([value.ref, observation.prepareKey, observation.digest, observation.generation, options]));
  return { ...scope, options, a12bPrepareKey: observation.prepareKey,
    binding: { requestId: 'workflow-blocked-scope:' + sha, digest: sha, generation: observation.generation } };
}

export function a11DispositionProjection(ledger: DurableLedger, value: StoredInstance): DurableA11Disposition | undefined {
  if (!blockedRoutingEnabled(value) || value.status !== 'waiting' || activeAction(value) !== 'operations-implementation') return;
  for (const row of ledger.facts(value.ref.instanceId).reverse()) {
    if (row.receipt.state === 'ignored' || row.fact.kind !== 'capability-event'
      || row.fact.stepId !== value.stepId || row.fact.attempt !== value.attempt) continue;
    const input = row.fact.event.input;
    if ((input.kind === 'a11-disposition-updated' || input.kind === 'a11-disposition-resumed' || input.kind === 'a11-retest-observed')
      && input.disposition.entry === value.entry) return input.disposition;
  }
}

export const a11RecoveryEffectKey = (key: string): string => 'a11-index-recovery:' + key;
export const a11ResumeModelKey = (key: string): string => 'model:a11-resume:' + key;
export function a11OperationsWakeModelKey(task: DurablePendingTask, disposition?: DurableA11Disposition): string {
  const generation = disposition?.retest?.reportReviewGeneration;
  return 'model:a11-wake:' + task.taskId + ':' + task.report?.key
    + (generation && sameTask(task.task, disposition?.childTask) ? ':review:' + generation : '');
}

export function a11ObservationValid(observation: DurableA11GitObservation): boolean {
  const sortedPaths = (paths: readonly string[] | undefined) => Array.isArray(paths) && paths.length <= 256
    && paths.every(path => safePath(path)) && new Set(paths).size === paths.length;
  return !!observation && validKey(observation.reason) && typeof observation.trackedDirty === 'boolean'
    && (observation.branch === undefined || validKey(observation.branch))
    && (observation.head === undefined || oidValid(observation.head))
    && (observation.indexDigest === undefined || hashValid(observation.indexDigest))
    && (observation.worktreeDigest === undefined || hashValid(observation.worktreeDigest))
    && (observation.lock === undefined || validKey(observation.lock))
    && sortedPaths(observation.stagedPaths) && (observation.untrackedPaths === undefined || sortedPaths(observation.untrackedPaths))
    && (observation.files === undefined || Array.isArray(observation.files)
      && observation.files.every(file => file && safePath(file.path) && hashValid(file.sha256))
      && sortedPaths(observation.files.map(file => file.path)));
}

export function a11RecoveryProof(ledger: DurableLedger, value: StoredInstance, child: DurablePendingTask,
  commitKey: string, candidateOid: string): DurableA11Disposition['recovery'] {
  const effects = ledger.effects(value.ref.instanceId);
  const after = effects.slice(effects.findIndex(effect => effect.intent.key === commitKey) + 1);
  const taskEffects = after.filter(effect => sameTask(effect.intent.task, child.task) && effect.intent.kind === 'task-write'
    && effect.state !== 'not-started');
  const additions = taskEffects.filter(effect => effect.intent.key.startsWith('git-add:'));
  const addition = additions[0];
  const expected = addition?.intent.expected;
  const result = addition?.result?.result;
  if (additions.length !== 1 || !addition || !addition.intent.key.startsWith('git-add:v2:') || addition.state !== 'succeeded'
    || after.some(effect => effect.intent.stepId === child.stepId && effect.intent.attempt === child.attempt
      && (effect.intent.kind === 'task-write' || effect.intent.kind === 'task-commit') && liveEffect(effect.state))
    || expected?.head !== candidateOid || expected.branch !== value.baseline?.branch
    || result?.beforeIndex !== expected.indexDigest || typeof result.beforeIndex !== 'string' || !hashValid(result.beforeIndex)
    || typeof result.afterIndex !== 'string' || !hashValid(result.afterIndex) || result.beforeIndex === result.afterIndex
    || result.afterBranch !== expected.branch || result.afterHead !== candidateOid || result.exitCode !== '0'
    || !Array.isArray(expected.paths) || !expected.paths.length || new Set(expected.paths).size !== expected.paths.length
    || expected.paths.some(path => !safePath(path) || /[*?\[\]]/.test(path)
      || /^(?:docs\/(?:product|intents|proposals|contracts|scheduling|quality|acceptance)\/)/.test(path)
      || !child.workOrder?.paths.some(root => path === root || root.endsWith('/') && path.startsWith(root)))) return;
  const paths = [...expected.paths].sort();
  const writes: DurableEvidenceRef[] = [];
  const beforeAdd = taskEffects.slice(0, taskEffects.indexOf(addition));
  for (const path of paths) {
    const recorded = beforeAdd.filter(effect => effect.state === 'succeeded' && effect.intent.key.startsWith('file:')
      && effect.intent.expected?.operation === 'write' && equal(effect.intent.expected.paths, [path]));
    const sha256 = recorded[0]?.intent.expected?.contentSha256;
    if (recorded.length !== 1 || typeof sha256 !== 'string' || !hashValid(sha256) || after.some(effect =>
      effect !== addition && effect !== recorded[0] && effect.intent.kind === 'task-write' && effect.state !== 'not-started'
      && Array.isArray(effect.intent.expected?.paths) && effect.intent.expected.paths.includes(path))) return;
    writes.push({ path, sha256 });
  }
  return { addEffectKey: addition.intent.key, beforeIndex: result.beforeIndex, afterIndex: result.afterIndex, paths, writes };
}

export function a11RecoveryObservationMatches(disposition: DurableA11Disposition): boolean {
  const { observation, recovery, candidateOid, branch } = disposition;
  return !!recovery && observation.head === candidateOid && observation.branch === branch
    && observation.indexDigest === recovery.afterIndex && !observation.trackedDirty && observation.untrackedPaths?.length === 0
    && !!observation.worktreeDigest && !observation.lock
    && equal([...observation.stagedPaths].sort(), [...recovery.paths].sort()) && !!observation.files
    && recovery.writes.every(write => observation.files!.some(file => equal(file, write)));
}

export function a11RecoveryClaimMatches(disposition: DurableA11Disposition, intent: DurableEffectIntent): boolean {
  const expected = intent.expected;
  return disposition.state === 'parked' && !disposition.resumeExhausted && disposition.standardState === 'verified'
    && a11RecoveryObservationMatches(disposition)
    && intent.kind === 'a11-index-recovery' && intent.key === a11RecoveryEffectKey(disposition.key)
    && sameTask(intent.task, disposition.childTask) && expected?.head === disposition.candidateOid
    && expected.branch === disposition.branch && expected.beforeIndex === disposition.recovery?.afterIndex
    && expected.worktreeDigest === disposition.observation.worktreeDigest
    && equal(expected.paths, disposition.recovery?.paths) && typeof expected.afterIndex === 'string' && hashValid(expected.afterIndex)
    && expected.afterIndex !== expected.beforeIndex && typeof expected.lockPid === 'string' && /^[1-9][0-9]*$/.test(expected.lockPid)
    && typeof expected.lockFileId === 'string' && validKey(expected.lockFileId);
}

export function a11IsolatedRetestBudgetAvailable(ledger: DurableLedger, value: StoredInstance, disposition: DurableA11Disposition): boolean {
  return !disposition.isolatedRecovery && !ledger.facts(value.ref.instanceId).some(row => row.receipt.state !== 'ignored'
    && row.fact.kind === 'capability-event' && row.fact.event.input.kind === 'a11-disposition-resumed'
    && !!row.fact.event.input.disposition.isolatedRecovery
    && row.fact.event.input.disposition.workOrderDigest === disposition.workOrderDigest
    && row.fact.event.input.disposition.candidateOid === disposition.candidateOid);
}

export function a11IsolatedRetestAvailable(ledger: DurableLedger, value: StoredInstance, disposition: DurableA11Disposition): boolean {
  return disposition.state === 'parked' && !!disposition.resumeExhausted && !!disposition.retest && !disposition.confirmation
    && !disposition.retest.pendingReportReview && !disposition.retest.failure?.assertionFailure
    && disposition.standardState === 'verified' && cleanRetestObservation(disposition, disposition.observation)
    && value.metadata.runtime === 'claude' && a11IsolatedRetestBudgetAvailable(ledger, value, disposition)
    && !ledger.effects(value.ref.instanceId).some(effect => effect.intent.stepId === value.stepId
      && effect.intent.attempt === value.attempt && liveEffect(effect.state));
}

function a11Scope(value: StoredInstance, disposition: DurableA11Disposition): DurableBlockedRoutingProjection {
  const state = {
    verified: '签发标准字节已核对。', missing: '原签发标准文件缺失。', drifted: '原签发标准文件摘要已变化。', unreadable: '原签发标准文件当前不可读取。',
  }[disposition.standardState];
  const scope = newBlockedScope(value, disposition.childTask, disposition.standard,
    [disposition.observation.reason, disposition.observation.lock, state, disposition.retest?.blocker,
      disposition.resumeExhausted && (disposition.isolatedRecovery ? '同一候选的一次隔离重测机会已使用。'
        : disposition.isolatedRetestUnavailable ?? (!disposition.isolatedRetest ? '当前没有经核对可执行的隔离补测。' : undefined)),
      disposition.retest && implementationTestRulesText(disposition.retest.missingRequirements)].filter(Boolean).join(' '),
    disposition.candidateOid, undefined, false);
  const options: DurableBlockedRoutingProjection['options'] = disposition.resumeExhausted
    ? [...(!disposition.confirmation && disposition.isolatedRetest && !disposition.isolatedRecovery ? [{ id: 'isolated-retest' as const,
        label: '在隔离会话中重测一次', impact: '由原属主只读补测同一候选，仍须实际命令审批、写审计和正式回交。' }] : []),
      ...scope.options.filter(option => option.id === 'stop')]
    : disposition.confirmation ? scope.options.map(option => option.id === 'wait'
      ? { ...option, label: '取消停止，继续等待' } : option) : scope.options;
  const sha = digest(stableJson([value.ref, disposition, options, ...(disposition.resumeExhausted ? ['a11-isolated-retest-v1'] : [])]));
  return { ...scope, options, a11DispositionKey: disposition.key,
    binding: { requestId: 'workflow-blocked-scope:' + sha, digest: sha, generation: disposition.generation } };
}

export function scopeGovernanceDigest(value: StoredInstance): string {
  const proofs = value.graph?.proofs;
  return digest(stableJson([value.ref, value.baseline, value.graph?.approvedProposalRequestId, proofs?.['intent-approved'],
    proofs?.['proposal-approved'], proofs?.appointed, proofs?.['team-plan'], proofs?.['standard-open'],
    ...(value.definition.schema === 2 && value.definition.executionContract
      ? [proofs?.['execution-contract-submitted'], proofs?.['execution-contract-approved']] : []),
    ...(value.scope?.evidenceRequirements?.length ? [value.scope.key, value.scope.evidenceRequirements, value.scope.evidenceAuthorization] : [])]));
}

export function newBlockedScope(value: StoredInstance, task: DurableTaskBinding, document: DurableEvidenceRef, reason: string,
  candidateOid: string | undefined, capability: DurableVerificationCapability | undefined, canRevise: boolean): DurableBlockedRoutingProjection {
  const origin = { stepId: value.stepId, entry: value.entry, attempt: value.attempt, task };
  const options = [
    { id: 'wait' as const, label: '保留原标准并等待', impact: '等待原要求的前置条件可核验，保持现有批准材料。' },
    ...(canRevise ? [{ id: 'revise' as const, label: '请原属主提出修订', impact: '只能提出具体新版本，经原文件授权与核验后才可恢复。' }] : []),
    { id: 'stop' as const, label: '停止本次工作流', impact: '保留工作及不满足的证据，按原阻塞出口结束。' },
  ];
  const governanceDigest = scopeGovernanceDigest(value);
  const details = { origin, document, reason, candidateOid, capability, options, governanceDigest };
  const sha = digest(stableJson([value.ref, details]));
  return { kind: 'scope-change', binding: { requestId: 'workflow-blocked-scope:' + sha, digest: sha, generation: value.attempt }, ...details };
}
