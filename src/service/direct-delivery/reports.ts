import { isAbsolute } from 'node:path';
import { normalizeAcId } from '../../common/编排/evidence-check.ts';
import type { DirectCandidateEvidence, DirectChangeReview, DirectDelivery, DirectFileSnapshot, DirectJob, DirectPlanDiagnostic, DirectPlanDraftFailure,
  DirectSelfTest, DirectSelfTestProfile, DirectVerification } from '../../model/direct-delivery.ts';
import type { ProjectDependencyReceipt } from '../../model/runtime.ts';
import { DEFAULT_EVIDENCE_COLLECTOR, type DurableExecutionContract, type DurableExecutionContractAcceptance } from '../../model/durable-workflow.ts';
import { executionContractPathIssue, isExecutionContractId, isReservedExecutionContractWorkerId, parseExecutionContract,
  type ExecutionContractPathUse, type ExecutionContractValidationContext } from '../durable-workflow/execution-contract.ts';
import { receiptDigest, sourceWorkerJob } from './job-state.ts';

export class DirectReportError extends Error {}

export class DirectVerificationReportError extends DirectReportError {
  readonly rows: DirectVerification['rows'];

  constructor(issues: readonly string[], rows: DirectVerification['rows']) {
    super(issues.join('\n'));
    this.rows = rows;
  }
}

export class DirectPlanError extends DirectReportError {
  readonly issues: readonly DirectPlanDiagnostic[];

  constructor(issues: readonly DirectPlanDiagnostic[]) {
    super(issues.map(issue => `${issue.field} · ${issue.message}`).join('\n'));
    this.issues = issues;
  }
}

export function reportObject(text: string): Record<string, unknown> {
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(text.trim());
  let value: unknown;
  try { value = JSON.parse(fenced ? fenced[1]! : text); }
  catch { throw new DirectReportError('最后一条回交须为一个可解析的 JSON 对象。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DirectReportError('回交必须是 JSON 对象。');
  return value as Record<string, unknown>;
}

const supportedCapabilities = (shellAvailable: boolean): ExecutionContractValidationContext['capabilities'] => ({ stage: 'A12a', status: [
  { capability: 'module-inspection', status: 'available' },
  { capability: 'module-shell', status: shellAvailable ? 'available' : 'unavailable' },
] });

const maxPlanIssues = 32;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const shown = (value: unknown) => typeof value === 'string' ? JSON.stringify(value.slice(0, 100)) : value === undefined ? '缺失' : JSON.stringify(value).slice(0, 100);

/** Collect independent shape errors before handing permissions and graph relations to the canonical validator. */
function diagnosePlan(raw: Record<string, unknown>, context: ExecutionContractValidationContext, shellAvailable: boolean,
  selfTestProfile?: DirectSelfTestProfile): readonly DirectPlanDiagnostic[] {
  const issues: DirectPlanDiagnostic[] = [];
  const add = (field: string, message: string) => { if (issues.length < maxPlanIssues) issues.push({ field, message }); };
  const rows = (value: unknown, field: string, min: number, max: number): unknown[] => {
    if (!Array.isArray(value)) { add(field, `需要数组，允许 ${min}–${max} 项。`); return []; }
    if (value.length < min || value.length > max) add(field, `收到 ${value.length} 项，允许 ${min}–${max} 项。`);
    return value.slice(0, max);
  };
  const text = (value: unknown, field: string, limit: number): void => {
    if (typeof value !== 'string') add(field, `需要非空字符串，长度上限 ${limit}。`);
    else if (value.length < 1 || value.length > limit) add(field, `当前长度 ${value.length}，允许 1–${limit}。`);
    else if (value !== value.trim() || /[\x00-\x1f\x7f]/.test(value)) add(field, `当前长度 ${value.length}，须去除首尾空白和换行等控制字符。`);
  };
  const fields = (row: Record<string, unknown>, address: string, allowed: readonly string[]): void => {
    for (const key of Object.keys(row).filter(key => !allowed.includes(key))) {
      const field = /^[a-zA-Z][a-zA-Z0-9]*$/.test(key) ? (address ? `${address}.${key}` : key) : `${address || '$'}[${shown(key)}]`;
      add(field, key === 'command' ? '验收标准只描述实际行为和证据。命令由执行时的受派角色选择。'
        : key === 'stage' ? '请填 scope，允许 self-test 或 verification。' : '该字段不属于可提交的执行契约。');
    }
  };
  const shapes = (name: string, cap: number, allowed: readonly string[], check: (row: Record<string, unknown>, field: string) => void): void => {
    for (const [index, row] of rows(raw[name], name, 1, cap).entries()) {
      const field = `${name}[${index}]`;
      if (!isObject(row)) { add(field, '需要对象。'); continue; }
      fields(row, field, allowed);
      check(row, field);
    }
  };
  const unique = (value: string, field: string, seen: Set<string>): void => {
    if (seen.has(value)) add(field, `${shown(value)} 已在同一列表使用，请保持唯一。`);
    seen.add(value);
  };
  const paths = (value: unknown, field: string, use: ExecutionContractPathUse): void => {
    for (const [index, entry] of rows(value, field, 1, 24).entries()) {
      const issue = executionContractPathIssue(entry, `${field}[${index}]`, context, use);
      if (issue) add(issue.field, `${issue.message} 收到 ${shown(entry)}。`);
    }
  };
  const id = (value: unknown, field: string) => {
    if (!isExecutionContractId(value)) add(field, `收到 ${shown(value)}。需用 2–64 位小写字母、数字、连字符，首尾为字母或数字。`);
  };

  fields(raw, '', ['schemaVersion', 'objectives', 'outOfScope', 'roles', 'workItems', 'acceptance']);
  if (raw.schemaVersion !== 1) add('schemaVersion', `只允许整数 1，收到 ${shown(raw.schemaVersion)}。`);
  for (const key of ['objectives', 'outOfScope']) {
    const seen = new Set<string>();
    for (const [index, entry] of rows(raw[key], key, key === 'objectives' ? 1 : 0, 32).entries()) {
      const field = `${key}[${index}]`;
      text(entry, field, 2048);
      if (typeof entry === 'string') unique(entry, field, seen);
    }
  }

  const roleIds = new Set<string>();
  shapes('roles', 32, ['id', 'duty', 'writePaths'], (row, field) => {
    id(row.id, `${field}.id`);
    if (isExecutionContractId(row.id)) {
      if (isReservedExecutionContractWorkerId(row.id) || row.id === DEFAULT_EVIDENCE_COLLECTOR)
        add(`${field}.id`, `${shown(row.id)} 为保留 ID。roles 仅列实际写文件的实施 Worker。规划、执行、验收已有内置身份。`);
      unique(row.id, `${field}.id`, roleIds);
    }
    text(row.duty, `${field}.duty`, 1024);
    paths(row.writePaths, `${field}.writePaths`, 'production-write');
  });

  const workItems = new Map<string, { field: string; dependsOn: unknown[]; paths: unknown }>();
  const workIds = new Set<string>();
  shapes('workItems', 64, ['id', 'roleId', 'paths', 'dependsOn'], (row, field) => {
    id(row.id, `${field}.id`);
    id(row.roleId, `${field}.roleId`);
    if (isExecutionContractId(row.roleId) && (!roleIds.has(row.roleId) || isReservedExecutionContractWorkerId(row.roleId) || row.roleId === DEFAULT_EVIDENCE_COLLECTOR))
      add(`${field}.roleId`, `收到 ${shown(row.roleId)}。须引用 roles 中有效的实施 Worker ID；更正 Worker ID 时同步更新这里。`);
    paths(row.paths, `${field}.paths`, 'production-write');
    const dependsOn = rows(row.dependsOn, `${field}.dependsOn`, 0, 64);
    if (isExecutionContractId(row.id)) {
      unique(row.id, `${field}.id`, workIds);
      workItems.set(row.id, { field, dependsOn, paths: row.paths });
    }
  });
  for (const [itemId, item] of workItems) {
    const seen = new Set<string>();
    for (const [index, entry] of item.dependsOn.entries()) {
      const field = `${item.field}.dependsOn[${index}]`;
      id(entry, field);
      if (isExecutionContractId(entry)) {
        unique(entry, field, seen);
        if (!workIds.has(entry) || itemId === entry) add(field, `收到 ${shown(entry)}。须引用另一条已声明工作项。`);
      }
    }
  }

  const criteria = new Set<string>();
  let hasIndependentReview = false;
  shapes('acceptance', 96, ['id', 'behavior', 'scope', 'capability', 'evidence', 'source', 'workItemId', 'paths'], (row, field) => {
    if (typeof row.id !== 'string' || row.id.length > 24 || normalizeAcId(row.id) !== row.id)
      add(`${field}.id`, `收到 ${shown(row.id)}。使用规范编号 AC-1、AC-2 等，最多 24 个字符。`);
    else unique(row.id, `${field}.id`, criteria);
    text(row.behavior, `${field}.behavior`, 256);
    const verification = row.scope === 'verification';
    const selfTest = row.scope === 'self-test';
    if (!verification && !selfTest) add(`${field}.scope`, `收到 ${shown(row.scope)}。只允许 self-test 或 verification。`);
    hasIndependentReview ||= verification;
    if (row.capability !== 'module-inspection' && !(shellAvailable && row.capability === 'module-shell'))
      add(`${field}.capability`, `收到 ${shown(row.capability)}。当前可用 ${shellAvailable ? 'module-inspection 或 module-shell' : 'module-inspection'}。`);
    const commandTest = row.capability === 'module-shell';
    if (commandTest && verification) add(`${field}.scope`, 'module-shell 须绑定 Worker 自测，使用 self-test。验收会复核这条凭据。');
    if (row.capability === 'module-inspection' || commandTest) {
      const source = commandTest ? 'task-command' : 'candidate-file';
      const evidence = commandTest ? 'command-receipt' : 'file';
      if (row.source !== source) add(`${field}.source`, `收到 ${shown(row.source)}。该能力的来源须为 ${source}。`);
      if (!Array.isArray(row.evidence) || row.evidence.length !== 1 || row.evidence[0] !== evidence)
        add(`${field}.evidence`, `收到 ${shown(row.evidence)}。该能力须填写 [${JSON.stringify(evidence)}]。`);
    }
    if (selfTest || Object.hasOwn(row, 'workItemId')) {
      if (typeof row.workItemId !== 'string' || !workItems.has(row.workItemId))
        add(`${field}.workItemId`, `收到 ${shown(row.workItemId)}。须引用已声明的工作项 ID。`);
      else if (commandTest && !selfTestProfile) {
        const work = workItems.get(row.workItemId)!;
        if (!Array.isArray(work.paths) || !work.paths.some(path => typeof path === 'string' && (path.endsWith('/') || /\.(?:js|mjs|cjs)$/i.test(path))))
          add(`${field}.workItemId`, '用于语法检查的工作项至少需要一个 JavaScript 文件或目录。');
      }
    }
    if (selfTest && Object.hasOwn(row, 'paths')) add(`${field}.paths`, '自测沿用工作项路径，删除此字段。');
    else if (verification && row.capability === 'module-inspection' || Object.hasOwn(row, 'paths')) paths(row.paths, `${field}.paths`, 'candidate-file');
  });
  if (criteria.size > 0 && !hasIndependentReview) add('acceptance', '至少需要一条 scope=verification 的独立验收项。');
  return issues;
}

export function readPlan(text: string, pathAllowed: ExecutionContractValidationContext['pathAllowed'], shellAvailable: boolean,
  selfTestProfile?: DirectSelfTestProfile) {
  let raw: Record<string, unknown>;
  try { raw = reportObject(text); }
  catch (error) { if (error instanceof DirectReportError) throw new DirectPlanError([{ field: '$', message: error.message }]); throw error; }
  const context = { pathAllowed, capabilities: supportedCapabilities(shellAvailable) };
  const issues = diagnosePlan(raw, context, shellAvailable, selfTestProfile);
  if (issues.length) throw new DirectPlanError(issues);
  const acceptance = (raw.acceptance as Record<string, unknown>[]).map(({ scope, ...fields }) => ({
    ...fields, stage: scope === 'self-test' ? 'A11' : 'A12b',
  }));
  const parsed = parseExecutionContract({ ...raw, acceptance }, context);
  if (!parsed.ok) throw new DirectPlanError(parsed.issues.map(issue => ({ field: issue.field.replace(/\.stage\b/g, '.scope'),
    message: issue.message.replaceAll('A11', '模块自测').replaceAll('A12b', '独立验收') })));
  return { contract: parsed.contract, digest: parsed.sha256 };
}

export function readChangeReview(text: string, pathAllowed: ExecutionContractValidationContext['pathAllowed'], shellAvailable: boolean,
  selfTestProfile?: DirectSelfTestProfile): DirectChangeReview {
  const raw = reportObject(text);
  const shortText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 6000;
  if ((raw.kind === 'answer' || raw.kind === 'clarify') && shortText(raw.text)
    && Object.keys(raw).every(key => key === 'kind' || key === 'text')) return { kind: raw.kind, text: raw.text.trim() };
  if (raw.kind === 'change' && shortText(raw.summary) && isObject(raw.contract) && Array.isArray(raw.affectedItemIds)
    && raw.affectedItemIds.length <= 128 && raw.affectedItemIds.every(isExecutionContractId)
    && Object.keys(raw).every(key => ['kind', 'summary', 'contract', 'affectedItemIds'].includes(key))) {
    const draft = readPlan(JSON.stringify(raw.contract), pathAllowed, shellAvailable, selfTestProfile);
    return { kind: 'change', summary: raw.summary.trim(), draft, affectedItemIds: [...new Set(raw.affectedItemIds)] };
  }
  throw new DirectPlanError([{ field: 'kind', message: '请返回 answer/clarify + text，或 change + summary、contract 与 affectedItemIds。' }]);
}

export function preservePlanRequirements(contract: DurableExecutionContract, prior: readonly DirectPlanDraftFailure[]): void {
  const first = prior.find(row => row.text && row.issues.some(issue => issue.field !== '$'));
  if (!first?.text) return;
  const raw = reportObject(first.text);
  const issues: DirectPlanDiagnostic[] = [];
  const clean = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
  for (const key of ['objectives', 'outOfScope'] as const) {
    const before = raw[key];
    if (!Array.isArray(before)) continue;
    for (const [index, item] of before.slice(0, 32).entries()) if (clean(item, 2048) && !contract[key].includes(item)) {
      issues.push({ field: `${key}[${index}]`, message: '首次草案中这个有效业务字段被删改。当前只修复格式，请保留原文。' });
    }
  }
  if (Array.isArray(raw.acceptance)) for (const [index, row] of raw.acceptance.slice(0, 96).entries()) {
    if (!isObject(row) || !clean(row.behavior, 256)) continue;
    const supported = row.capability === 'module-inspection' || row.capability === 'module-shell';
    if (!contract.acceptance.some(item => item.behavior === row.behavior && (!supported || item.capability === row.capability))) {
      issues.push({ field: `acceptance[${index}].behavior`, message: '首次草案中的有效验收行为或取证能力被删改。当前只修复格式，请保留该要求。' });
    }
  }
  if (issues.length) throw new DirectPlanError(issues.slice(0, maxPlanIssues));
}

export function displayContract(value: DurableExecutionContract) {
  return { ...value, acceptance: value.acceptance.map(({ stage, ...row }) => ({ ...row, scope: stage === 'A11' ? 'self-test' : 'verification' })) };
}

export function assignmentReport(text: string, expected: readonly string[]): { priority: string[]; instructions: Map<string, string> } {
  const { assignments } = reportObject(text);
  if (!Array.isArray(assignments) || assignments.length !== expected.length)
    throw new DirectReportError('assignments 必须覆盖本次发给执行的全部工单，每项一次。');
  const instructions = new Map<string, string>();
  for (const row of assignments) {
    if (!row || typeof row !== 'object' || typeof row.itemId !== 'string' || !expected.includes(row.itemId)
      || instructions.has(row.itemId) || typeof row.instructions !== 'string' || !row.instructions.trim() || row.instructions.length > 4000) {
      throw new DirectReportError('assignments 的每项须包含获批 itemId 与不超过 4000 字的执行说明。');
    }
    instructions.set(row.itemId, row.instructions.trim());
  }
  return { priority: [...instructions.keys()], instructions };
}

export function workerReport(text: string): string {
  const row = reportObject(text);
  if (typeof row.summary !== 'string' || !row.summary.trim() || row.summary.length > 4000)
    throw new DirectReportError('工单回交需要不超过 4000 字的 summary。');
  return row.summary.trim();
}

type Evidence = { id: string; detail: string; output?: { stdout: string; stdoutTruncated: boolean } };
export type DirectCriterionProof = {
  criterionId: string;
  proofs: Evidence[];
  missing: string[];
  retestPaths: string[];
  paths?: string[];
  fingerprint?: string;
};
const covers = (root: string, file: string) => root === file || root.endsWith('/') && file.startsWith(root);
const textOmissionDetails: Record<NonNullable<DirectCandidateEvidence['textOmission']>, string> = {
  'file-limit': '超过单文件验收正文读取上限',
  'request-limit': '本轮验收正文读取预算已用完',
  'not-utf8': '无法提供 UTF-8 正文',
};

function pathsFor(row: DurableExecutionContractAcceptance, jobList: readonly DirectJob[]): string[] {
  if (row.paths?.length) return [...row.paths];
  const files = jobList.filter(job => job.itemId === row.workItemId)
    .flatMap(job => job.workerReceipt?.changes.filter(change => change.after !== null).map(change => change.path) ?? []);
  return [...new Set(files)];
}

function criterionDependencyPaths(value: DirectDelivery, row: DurableExecutionContractAcceptance, paths: readonly string[]): string[] {
  const items = value.contract?.value.workItems ?? [];
  const byId = new Map(items.map(item => [item.id, item]));
  const sources = items.filter(item => item.id === row.workItemId
    || item.paths.some(scope => paths.some(path => covers(scope, path) || covers(path, scope))));
  const dependencies = new Set<string>();
  const pending = sources.flatMap(item => [...item.dependsOn]);
  while (pending.length) {
    const id = pending.pop()!;
    if (dependencies.has(id)) continue;
    dependencies.add(id);
    pending.push(...(byId.get(id)?.dependsOn ?? []));
  }
  return [...dependencies].flatMap(id => byId.get(id)?.paths ?? []);
}

function workerTestInvocation(test: DirectSelfTest): string | undefined {
  if (test.profile !== 'worker-test/v1') return;
  const { argv, inputPath } = test;
  if (test.commandEvidence) {
    if (!argv[0] || !test.commandEvidence.entries.length
      || argv[0] === 'node' && argv.some(part => part === '--check' || part === '-c')) return;
    return `项目行为测试 · ${JSON.stringify(argv).slice(0, 500)}`;
  }
  if (argv.length === 3 && argv[0] === 'node' && argv[1] === '--test' && argv[2] === inputPath && /\.(?:js|mjs|cjs)$/i.test(inputPath))
    return 'Node 行为测试';
  if (argv.length === 2 && argv[0] === 'python' && argv[1] === inputPath && /\.py$/i.test(inputPath)) return 'Python 行为测试';
}

function workerTestInputsMatch(test: DirectSelfTest, original: ReadonlyMap<string, string>, requiredFiles: readonly string[]): boolean {
  if (!test.inputs?.length || test.inputs.length > 6000) return false;
  const observed = new Map(test.inputs.map(({ path, sha256 }) => [path, sha256]));
  return observed.size === test.inputs.length && observed.get(test.inputPath) === test.inputSha256
    && test.inputs.every(({ path, sha256 }) => /^[a-f0-9]{64}$/.test(sha256) && original.get(path) === sha256)
    && (!test.commandEvidence || test.commandEvidence.entries.length > 0
      && test.commandEvidence.entries.every(({ path, sha256 }) => observed.get(path) === sha256))
    && requiredFiles.every(file => observed.has(file));
}

function actualWorkerTestPassed(test: DirectSelfTest): boolean {
  const transport = test.process?.transport;
  const argv = test.argv[0] === 'python' ? ['-B', '-S', test.inputPath] : ['--test', test.inputPath];
  return !!test.reviewedBy?.trim() && test.process?.started === true && !!transport && isAbsolute(transport.executable)
    && (test.commandEvidence || transport.argv.length === argv.length && argv.every((part, index) => transport.argv[index] === part))
    && test.outcome.exitCode === 0 && !test.outcome.error && !test.outcome.timedOut && !test.outcome.signal
    && test.writeAuditPassed && test.strictAudit?.status === 'passed' && /^[a-f0-9]{64}$/.test(test.strictAudit.digest);
}

function workerTestFailure(test: DirectSelfTest): string | undefined {
  const reason = test.failure || test.outcome.error
    || (test.strictAudit?.status === 'failed' ? test.strictAudit.reason : undefined)
    || (test.outcome.timedOut ? '命令执行超时。' : undefined)
    || (test.outcome.signal ? `命令被信号 ${test.outcome.signal} 中止。` : undefined)
    || (typeof test.outcome.exitCode === 'number' && test.outcome.exitCode !== 0 ? `命令实际退出码 ${test.outcome.exitCode}。` : undefined);
  if (!reason) return;
  const output = test.output?.stderr.trim();
  return `${reason.trim()}${output ? ` ${output}` : ''}`.replace(/\s+/g, ' ').slice(0, 420);
}

function collectWorkerTestProof(check: DirectCriterionProof, candidate: DirectFileSnapshot, jobs: readonly DirectJob[],
  observed: ReadonlyMap<string, DirectCandidateEvidence>, original: ReadonlyMap<string, string>,
  ownerPaths: readonly string[], requiredFiles: readonly string[]): void {
  const failures = new Set<string>();
  for (const job of jobs) {
    const binding = job.workerReceipt!.binding;
    for (const test of job.tests ?? []) {
      if (test.roleId !== job.role || test.cwd !== binding.workspaceRoot || !test.turnId || !test.toolCallId) continue;
      const failure = workerTestFailure(test);
      if (failure) failures.add(failure);
      const runner = workerTestInvocation(test);
      if (!runner) continue;
      const entries = test.commandEvidence?.entries ?? [{ path: test.inputPath, sha256: test.inputSha256 }];
      const inputsMatch = workerTestInputsMatch(test, original, requiredFiles) && actualWorkerTestPassed(test);
      for (const { path: file, sha256 } of entries) {
        if (!original.has(file) || !ownerPaths.some(scope => covers(scope, file))
          || !binding.paths.some(scope => covers(scope, file)) && !job.testPaths?.includes(file)) continue;
        const script = observed.get(file);
        const authored = jobs.some(owner => owner.workerReceipt!.changes.some(change => change.path === file && change.after === sha256));
        if (!script || script.text === undefined && script.textOmission || !authored || !inputsMatch) {
          if (!check.retestPaths.includes(file)) check.retestPaths.push(file);
          continue;
        }
        const id = receiptDigest([candidate.id, check.criterionId, job.id, test.turnId, test.toolCallId,
          ...(test.commandEvidence ? [file] : [])]);
        const stdout = test.commandEvidence && test.output?.stdout.trim();
        if (!check.proofs.some(row => row.id === id)) check.proofs.push({ id,
          detail: `${runner} · ${file} · 实际退出 0 · SHA-256 ${sha256}`,
          ...(stdout ? { output: { stdout: stdout.slice(-1200), stdoutTruncated: test.output!.stdoutTruncated || stdout.length > 1200 } } : {}),
        });
      }
    }
  }
  if (!check.proofs.length) {
    check.missing.push('缺少原属主测试脚本在当前候选上的有效执行凭据。');
    check.missing.push(...[...failures].slice(-3).map(reason => `工单命令失败：${reason}`));
  }
}

export function candidateDependencyInstalls(value: DirectDelivery, candidate: DirectFileSnapshot): ProjectDependencyReceipt[] {
  if (value.integrated?.snapshot.id !== candidate.id || !value.contract) return [];
  const { workItems, roles } = value.contract.value;
  const hashes = new Map(candidate.files.map(file => [file.path, file.sha256]));
  const digest = /^[a-f0-9]{64}$/;
  return value.jobs.flatMap(job => {
    if (!sourceWorkerJob(value, job) || job.evidenceOnly || !value.integrated!.itemIds.includes(job.itemId ?? '')) return [];
    const item = workItems.find(item => item.id === job.itemId && item.roleId === job.role);
    const role = roles.find(role => role.id === job.role);
    if (!item || !role) return [];
    const approved = (file: string) => [item.paths, role.writePaths, job.workerReceipt!.binding.paths]
      .every(paths => paths.some(scope => covers(scope, file)));
    return (job.dependencyInstalls ?? []).filter(receipt => {
      if (!receipt.manager || !receipt.approvedBy?.trim() || !receipt.turnId || !receipt.toolCallId
        || typeof receipt.manifestPath !== 'string' || typeof receipt.lockPath !== 'string'
        || receipt.manifestPath === receipt.lockPath || !approved(receipt.manifestPath)
        || !digest.test(receipt.manifestSha256) || hashes.get(receipt.manifestPath) !== receipt.manifestSha256
        || !digest.test(receipt.lockSha256) || hashes.get(receipt.lockPath) !== receipt.lockSha256
        || !Array.isArray(receipt.files)
        || !receipt.files.every(file => file && typeof file.path === 'string' && approved(file.path)
          && digest.test(file.sha256) && hashes.get(file.path) === file.sha256)) return false;
      const targets = new Set(receipt.files.map(file => file.path));
      return targets.size === receipt.files.length && !targets.has(receipt.manifestPath)
        && receipt.files.some(file => file.path === receipt.lockPath && file.sha256 === receipt.lockSha256);
    });
  }).slice(-16);
}

export function candidateProofs(value: DirectDelivery, candidate: DirectFileSnapshot, checked: readonly DirectCandidateEvidence[],
  mode?: 'verified-file-port-readback'): DirectCriterionProof[] {
  const original = new Map(candidate.files.map(file => [file.path, file.sha256]));
  const observed = new Map(checked.filter(file => original.get(file.path) === file.sha256).map(file => [file.path, file]));
  const jobs = value.jobs.filter(job => sourceWorkerJob(value, job));
  const dependencyExports = new Map<string, Evidence>();
  for (const receipt of mode ? candidateDependencyInstalls(value, candidate) : []) {
    if (!observed.has(receipt.manifestPath) || receipt.files.some(file => !observed.has(file.path))) continue;
    for (const file of receipt.files) {
      const readback = observed.get(file.path);
      if (file.path === receipt.lockPath || !file.package?.trim() || !file.version?.trim() || !file.source?.trim()
        || readback?.text !== undefined || readback?.textOmission !== 'file-limit') continue;
      dependencyExports.set(file.path, {
        id: receiptDigest([receipt, file.path]),
        detail: `${file.path} · Verified ${receipt.manager} export ${file.package}@${file.version} (${file.source}); full bytes hashed, source text omitted at the file limit · SHA-256 ${file.sha256}`,
      });
    }
  }
  return (value.contract?.value.acceptance ?? []).map(row => {
    const item = value.contract?.value.workItems.find(item => item.id === row.workItemId);
    const workerTest = value.selfTestProfile === 'worker-test/v1' && row.capability === 'module-shell';
    const declaredPaths = workerTest ? [...(item?.paths ?? [])] : pathsFor(row, jobs);
    const paths = [...new Set(declaredPaths.flatMap(scope => {
      if (!scope.endsWith('/')) return [scope];
      const matches = candidate.files.filter(file => covers(scope, file.path)).map(file => file.path);
      return matches.length ? matches : [scope];
    }))];
    const check: DirectCriterionProof = { criterionId: row.id, proofs: [], missing: [], retestPaths: [], paths };
    const scope = [...declaredPaths, ...criterionDependencyPaths(value, row, declaredPaths)];
    const relevantFiles = candidate.files.filter(file => !scope.length || scope.some(path => covers(path, file.path)))
      .map(file => [file.path, file.sha256]).sort(([a], [b]) => a!.localeCompare(b!));
    const finish = () => {
      // Proof IDs change with the candidate and command execution. Equivalent evidence should not count as progress.
      check.fingerprint = receiptDigest([value.contract?.digest, row.id, relevantFiles,
        check.proofs.map(proof => proof.output ? JSON.stringify([proof.detail, proof.output]) : proof.detail).sort(),
        [...check.missing].sort(), [...check.retestPaths].sort(),
        ...(workerTest ? [value.selfTestProfile] : [])]);
      return check;
    };
    if (workerTest) {
      const requiredFiles = relevantFiles.map(([file]) => file!);
      check.paths = requiredFiles;
      collectWorkerTestProof(check, candidate, jobs.filter(job => job.itemId === item?.id && job.role === item?.roleId),
        observed, original, declaredPaths, requiredFiles);
      return finish();
    }
    if (row.capability === 'module-shell') {
      const testedPaths = paths.filter(file => /\.(?:js|mjs|cjs)$/i.test(file) && item?.paths.some(root => covers(root, file))
        && original.has(file));
      if (!testedPaths.length) check.missing.push('候选中没有该工单产出的 JavaScript 文件。');
      for (const file of testedPaths) {
        const input = observed.get(file);
        const receipt = input && jobs.filter(job => job.itemId === row.workItemId && job.role === item?.roleId
          && job.workerReceipt?.binding.paths.some(path => covers(path, file)))
          .flatMap(job => job.tests ?? []).find(test => test.inputPath === file && test.inputSha256 === input.sha256
            && test.profile === undefined
            && test.argv.length === 3 && test.argv[0] === 'node' && test.argv[1] === '--check' && test.argv[2] === file
            && test.outcome.exitCode === 0 && !test.outcome.error && !test.outcome.timedOut && test.writeAuditPassed && test.process?.started);
        if (!receipt) {
          check.missing.push(`${file} 缺当前内容的语法检查凭据。`);
          if (input) check.retestPaths.push(file);
          continue;
        }
        check.proofs.push({ id: receiptDigest([candidate.id, row.id, file, receipt.inputSha256, receipt.turnId, receipt.toolCallId]),
          detail: `${file} · node --check 退出 0 · SHA-256 ${receipt.inputSha256}` });
      }
      return finish();
    }
    if (!paths.length) check.missing.push('候选中没有可核对的工作项文件。');
    for (const file of paths) {
      const observedFile = observed.get(file);
      if (!observedFile) { check.missing.push(`${file} 缺当前候选文件。`); continue; }
      const provenance = row.source === 'candidate-file' && dependencyExports.get(file);
      if (provenance) {
        check.proofs.push({ id: receiptDigest([candidate.id, row.id, provenance.id]), detail: provenance.detail });
        continue;
      }
      if (observedFile.textOmission && observedFile.text === undefined) {
        check.missing.push(`${file} ${textOmissionDetails[observedFile.textOmission]}，${observedFile.textExcerpts?.length
          ? '已附候选片段，尚缺完整正文' : '当前仅有文件摘要'}。`);
      }
      check.proofs.push({ id: receiptDigest([candidate.id, row.id, file, observedFile.sha256]),
        detail: `${file} · SHA-256 ${observedFile.sha256}` });
    }
    return finish();
  });
}

type VerificationRow = DirectVerification['rows'][number];

export function criterionFingerprints(checks: readonly DirectCriterionProof[]): Record<string, string> {
  return Object.fromEntries(checks.flatMap(check => check.fingerprint ? [[check.criterionId, check.fingerprint]] : []));
}

export function reusableVerificationRows(value: DirectDelivery, checks: readonly DirectCriterionProof[]): VerificationRow[] {
  const saved = value.verificationEvidence;
  if (!saved || saved.contractDigest !== value.contract?.digest) return [];
  const byId = new Map(saved.rows.map(row => [row.id, row]));
  return checks.flatMap(check => {
    const row = byId.get(check.criterionId);
    if (!row || row.status !== 'pass' || !check.fingerprint || saved.fingerprints[check.criterionId] !== check.fingerprint
      || check.missing.length || !check.proofs.length) return [];
    return [{ id: row.id, status: row.status, detail: row.detail, evidence: check.proofs.map(proof => proof.id) }];
  });
}

function verificationRow(row: Record<string, unknown>, check: DirectCriterionProof, detailLimit = 4000): VerificationRow | string {
  const { status, detail, evidence, repairPaths } = row;
  if (status !== 'pass' && status !== 'defect' && status !== 'missing') return 'status 只允许 pass、defect 或 missing。';
  if (typeof detail !== 'string' || !detail.trim() || detail.length > detailLimit) return 'detail 必须是 1–4000 字的核对说明。';
  let identifiedPaths: string[] | undefined;
  if (repairPaths !== undefined) {
    if (!Array.isArray(repairPaths) || repairPaths.length > (check.paths?.length ?? 0)
      || repairPaths.length > 0 && (status !== 'defect' || repairPaths.some(path => typeof path !== 'string'
        || path.endsWith('/') || !check.paths?.includes(path)))) return 'repairPaths 只可在存在缺陷时填入此验收项对应的候选文件路径。';
    if (repairPaths.length) identifiedPaths = [...new Set(repairPaths as string[])];
  }
  const admissible = new Set(check.proofs.map(proof => proof.id));
  let claimed = [...admissible];
  if (evidence !== undefined) {
    if (!Array.isArray(evidence) || evidence.length > 6000) return '如填写 evidence，须为有效的证据 ID 数组。';
    const wrong = evidence.filter(id => typeof id !== 'string' || !admissible.has(id));
    if (wrong.length) {
      const ids = wrong.filter(id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)).slice(0, 3).map(id => `${id.slice(0, 12)}…`);
      return `所引用的 evidence 不属于这一候选和验收项${ids.length ? `（${ids.join('、')}）` : ''}。请省略 evidence，由应用绑定。`;
    }
    claimed = [...new Set(evidence as string[])];
  }
  const unjustified = status === 'pass' && (check.missing.length > 0 || !admissible.size);
  if (status === 'pass' && !unjustified && claimed.length !== admissible.size)
    return '通过须引用该项的全部实际证据。可省略 evidence，由应用绑定。';
  const applicationFindings = (unjustified ? check.missing : check.missing.filter(reason => reason.startsWith('工单命令失败：')))
    .filter(reason => !detail.includes(reason));
  return { id: check.criterionId, status: unjustified ? 'missing' : status, evidence: claimed,
    detail: [...applicationFindings, detail].join('\n'),
    ...(identifiedPaths ? { repairPaths: identifiedPaths } : {}),
    ...((unjustified || status === 'missing') && check.retestPaths.length ? { retestPaths: check.retestPaths } : {}),
  };
}

export function verificationReport(text: string, candidate: string, checks: readonly DirectCriterionProof[],
  retained: readonly VerificationRow[] = []): DirectVerification {
  const expected = new Map(checks.map(check => [check.criterionId, check]));
  const accepted = new Map<string, VerificationRow>();
  for (const row of retained) {
    const check = expected.get(row.id);
    if (!check) continue;
    const detailLimit = 4000 + (row.status !== 'pass' ? check.missing.join('\n').length + 1 : 0);
    const validated = verificationRow(row, check, detailLimit);
    if (typeof validated !== 'string') accepted.set(row.id, validated);
  }
  const inContractOrder = () => checks.flatMap(({ criterionId }) => {
    const row = accepted.get(criterionId);
    return row ? [row] : [];
  });
  let report: Record<string, unknown>;
  try { report = reportObject(text); }
  catch (error) {
    if (!(error instanceof DirectReportError)) throw error;
    throw new DirectVerificationReportError([error.message], inContractOrder());
  }
  if (report.candidate !== candidate)
    throw new DirectVerificationReportError([`candidate 须绑定当前冻结候选 ${candidate}。`], inContractOrder());
  if (!Array.isArray(report.rows))
    throw new DirectVerificationReportError(['rows 须为待回交验收条目的数组。'], inContractOrder());

  const issues: string[] = [];
  const settled = new Set(accepted.keys());
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const [index, raw] of (report.rows as unknown[]).entries()) {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : '';
    const check = expected.get(id);
    if (!isObject(raw) || !check) {
      const label = /^AC-[0-9]{1,12}$/.test(id) ? `（${id}）` : '';
      issues.push(`rows[${index}]${label} · 须填写本次契约中的验收编号。`);
      continue;
    }
    if (settled.has(id)) continue;
    if (seen.has(id)) {
      accepted.delete(id);
      if (!duplicates.has(id)) issues.push(`${id} · 同一条目只能填写一次。`);
      duplicates.add(id);
      continue;
    }
    seen.add(id);
    const validated = verificationRow(raw, check);
    if (typeof validated === 'string') issues.push(`${id} · ${validated}`);
    else accepted.set(id, validated);
  }
  const missing = checks.filter(({ criterionId }) => !accepted.has(criterionId) && !seen.has(criterionId));
  if (missing.length) issues.push(`尚未填写 ${missing.map(({ criterionId }) => criterionId).join('、')}。`);
  const summary = typeof report.summary === 'string' ? report.summary.trim() : '';
  if (!summary || summary.length > 6000) issues.push('summary 必须是 1–6000 字的验收结论。');
  const rows = inContractOrder();
  if (issues.length) throw new DirectVerificationReportError(issues, rows);
  return { candidate, summary, rows };
}
