import { createHash } from 'node:crypto';
import { basename, isAbsolute } from 'node:path';
import { normalizeAcId } from '../../common/编排/evidence-check.ts';
import type { DirectCandidateEvidence, DirectChangeReview, DirectDelivery, DirectFileSnapshot, DirectJob, DirectPlanDiagnostic, DirectPlanDraftFailure,
  DirectExecutionBatch, DirectExecutionEvidence, DirectExecutionNote, DirectExecutionRange, DirectJointDeclaration,
  DirectSelfTest, DirectSelfTestProfile, DirectSessionSubmission, DirectVerification, DirectWorkerEvidence } from '../../model/direct-delivery.ts';
import type { ProjectDependencyReceipt, VerifierReviewFeedback } from '../../model/runtime.ts';
import { DEFAULT_EVIDENCE_COLLECTOR, type DurableExecutionContract, type DurableExecutionContractAcceptance } from '../../model/durable-workflow.ts';
import { executionContractPathIssue, isExecutionContractId, isReservedExecutionContractWorkerId, parseExecutionContract,
  type ExecutionContractPathUse, type ExecutionContractValidationContext } from '../durable-workflow/execution-contract.ts';
import { groupedContract, receiptDigest, reviewProgressValid, reviewState, reviewSummary, sourceWorkerJob, teamReceipts } from './job-state.ts';

export class DirectReportError extends Error {
  readonly issue?: VerifierReviewFeedback;
  constructor(message: string, issue?: VerifierReviewFeedback) {
    super(message);
    if (issue) this.issue = issue;
  }
}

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

  fields(raw, '', ['schemaVersion', 'objectives', 'outOfScope', 'roles', 'workItems', 'acceptance',
    ...(context.mode === 'direct-two-roles' ? ['reviewRisk', 'reviewMode', 'reviewTeams']
      : context.mode === 'direct-delivery' ? ['reviewTeams'] : [])]);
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
  if (criteria.size > 0 && !hasIndependentReview) add('acceptance', context.mode === 'direct-two-roles'
    ? '至少需要一条 scope=verification 的最终候选核对项。' : '至少需要一条 scope=verification 的独立验收项。');
  return issues;
}

export function readPlan(text: string, pathAllowed: ExecutionContractValidationContext['pathAllowed'], shellAvailable: boolean,
  selfTestProfile?: DirectSelfTestProfile, planning?: 'initial' | 'revised' | 'two-roles') {
  let raw: Record<string, unknown>;
  try { raw = reportObject(text); }
  catch (error) { if (error instanceof DirectReportError) throw new DirectPlanError([{ field: '$', message: error.message }]); throw error; }
  const context: ExecutionContractValidationContext = { pathAllowed, capabilities: supportedCapabilities(shellAvailable),
    ...(planning && { mode: planning === 'two-roles' ? 'direct-two-roles' : 'direct-delivery' }) };
  const issues = diagnosePlan(raw, context, shellAvailable, selfTestProfile);
  if (issues.length) throw new DirectPlanError(issues);
  const acceptance = (raw.acceptance as Record<string, unknown>[]).map(({ scope, ...fields }) => ({
    ...fields, stage: scope === 'self-test' ? 'A11' : 'A12b',
  }));
  if (planning === 'initial' && !Object.hasOwn(raw, 'reviewTeams')) {
    raw.reviewTeams = [{ id: 'review-all', duty: '独立核验全部验收项',
      criterionIds: (raw.acceptance as { id: string }[]).map(item => item.id) }];
  }
  const parsed = parseExecutionContract({ ...raw, acceptance }, context);
  if (!parsed.ok) throw new DirectPlanError(parsed.issues.map(issue => ({ field: issue.field.replace(/\.stage\b/g, '.scope'),
    message: issue.message.replaceAll('A11', '模块自测').replaceAll('A12b', planning === 'two-roles' ? '最终候选核对' : '独立验收') })));
  return { contract: parsed.contract, digest: parsed.sha256 };
}

export function readChangeReview(text: string, pathAllowed: ExecutionContractValidationContext['pathAllowed'], shellAvailable: boolean,
  selfTestProfile?: DirectSelfTestProfile, planning?: 'revised' | 'two-roles'): DirectChangeReview {
  const raw = reportObject(text);
  const shortText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 6000;
  if ((raw.kind === 'answer' || raw.kind === 'clarify') && shortText(raw.text)
    && Object.keys(raw).every(key => key === 'kind' || key === 'text')) return { kind: raw.kind, text: raw.text.trim() };
  if (raw.kind === 'change' && shortText(raw.summary) && isObject(raw.contract) && Array.isArray(raw.affectedItemIds)
    && raw.affectedItemIds.length <= 128 && raw.affectedItemIds.every(isExecutionContractId)
    && Object.keys(raw).every(key => ['kind', 'summary', 'contract', 'affectedItemIds'].includes(key))) {
    const draft = readPlan(JSON.stringify(raw.contract), pathAllowed, shellAvailable, selfTestProfile, planning);
    return { kind: 'change', summary: raw.summary.trim(), draft, affectedItemIds: [...new Set(raw.affectedItemIds)] };
  }
  throw new DirectPlanError([{ field: 'kind', message: '请返回 answer/clarify + text，或 change + summary、contract 与 affectedItemIds。' }]);
}

export function preservePlanRequirements(contract: DurableExecutionContract, prior: readonly DirectPlanDraftFailure[]): void {
  const first = prior.find(row => row.text && row.issues.some(issue => issue.field !== '$'));
  if (!first?.text) return;
  const raw = reportObject(first.text);
  const issues: DirectPlanDiagnostic[] = [];
  if (contract.reviewRisk && isObject(raw.reviewRisk)) {
    for (const key of ['payment', 'access', 'migration', 'requested'] as const)
      if (raw.reviewRisk[key] === true && !contract.reviewRisk[key])
        issues.push({ field: 'reviewRisk.' + key, message: '格式纠正不能取消已声明的复核要求。' });
  }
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

function summaryOf(row: Record<string, unknown>): string {
  if (typeof row.summary !== 'string' || !row.summary.trim() || row.summary.length > 4000)
    throw new DirectReportError('工单回交需要不超过 4000 字的 summary。');
  return row.summary.trim();
}

export function workerReport(text: string): string {
  return summaryOf(reportObject(text));
}

const locatorPath = (path: unknown): path is string => typeof path === 'string'
  && !/[\\:\u0000-\u001f]/.test(path) && path.split('/').every(part => !!part && part !== '.' && part !== '..');

/** Parse only hints for criteria assigned to this worker, including a narrowed repair wave.
 * A bad locator must never cause a second worker execution. */
export function workerEvidence(text: string, value: DirectDelivery, job: DirectJob): DirectWorkerEvidence[] {
  const report = reportObject(text);
  summaryOf(report);
  if (value.verificationVersion !== 3 || job.verificationVersion !== 3 || job.kind !== 'worker'
    || job.revisionId !== value.revisionId || job.contractDigest !== value.contract?.digest) return [];
  const contract = value.contract?.value;
  const item = contract?.workItems.find(row => row.id === job.itemId && row.roleId === job.role);
  if (!contract || !item) return [];
  const repair = value.repairPlan;
  const target = repair?.active?.workerIds.includes(job.id)
    ? repair.waves[repair.waveIndex]?.find(row => row.itemId === item.id) : undefined;
  const raw = report.evidence;
  const entries = Array.isArray(raw) ? raw.filter(isObject) : [];
  return contract.acceptance.flatMap(rule => {
    if (target && !target.criteria.some(row => row.id === rule.id)) return [];
    const paths = rule.paths?.length ? rule.paths : item.paths;
    if (rule.workItemId ? rule.workItemId !== item.id
      : !paths.some(path => item.paths.some(scope => covers(scope, path) || covers(path, scope)))) return [];
    const scope = [...paths, ...criterionDependencyPaths(value, rule, paths)];
    const found = entries.filter(row => row.id === rule.id);
    const row = found.length === 1 ? found[0] : undefined;
    const result: DirectWorkerEvidence = { id: rule.id, detail: typeof row?.detail === 'string' ? row.detail.trim() : '', files: [], runs: [] };
    const gaps = new Set<string>();
    if (!row || !result.detail) gaps.add(found.length > 1 ? 'duplicate' : 'incomplete');
    for (const file of Array.isArray(row?.files) ? row.files : []) {
      if (isObject(file) && locatorPath(file.path) && scope.some(root => covers(root, file.path as string))
        && (file.use === 'implementation' || file.use === 'call' || file.use === 'assertion' || file.use === 'evidence')
        && typeof file.line === 'number' && Number.isSafeInteger(file.line) && file.line > 0
        && typeof file.end === 'number' && Number.isSafeInteger(file.end) && file.end >= file.line
        && (file.module === undefined || locatorPath(file.module))) {
        result.files.push({ path: file.path, use: file.use, line: file.line, end: file.end, ...(file.module ? { module: file.module } : {}) });
      } else gaps.add('file');
    }
    for (const run of Array.isArray(row?.runs) ? row.runs : []) {
      if (isObject(run) && locatorPath(run.entry) && item.paths.some(root => covers(root, run.entry as string))
        && (run.channel === 'stdout' || run.channel === 'stderr')
        && typeof run.text === 'string' && /[\p{L}_]/u.test(run.text) && !/[\r\n]/.test(run.text)
        && !/^(?:ok|pass(?:ed)?|success|exit\s*0)$/i.test(run.text.trim()))
        result.runs.push({ entry: run.entry, channel: run.channel, text: run.text });
      else gaps.add('run');
    }
    if (!job.evidenceOnly && !result.files.length) gaps.add('file');
    if (rule.capability === 'module-shell' && !result.runs.length) gaps.add('run');
    if (gaps.size) result.gaps = [...gaps];
    return [result];
  });
}

type Evidence = { id: string; detail: string; output?: { stdout: string; stdoutTruncated: boolean }; execution?: DirectExecutionEvidence };
export type DirectCriterionProof = {
  version?: 2 | 3;
  receiptRule?: 1;
  observations?: DirectExecutionEvidence[];
  hints?: DirectWorkerEvidence[];
  joint?: boolean;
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

function criterionDependencyPaths(value: DirectDelivery, row: Pick<DurableExecutionContractAcceptance, 'workItemId'>, paths: readonly string[]): string[] {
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

type JointChecks = { declarations: readonly DirectJointDeclaration[]; verified: ReadonlySet<DirectSelfTest> };

function workerTestInputsMatch(test: DirectSelfTest, original: ReadonlyMap<string, string>, requiredFiles: readonly string[],
  joint?: DirectJointDeclaration, derivedEntry?: string): boolean {
  if (!test.inputs?.length || test.inputs.length > 6000) return false;
  const observed = new Map(test.inputs.map(({ path, sha256 }) => [path, sha256]));
  const external = new Map<string, string>();
  if (joint) {
    if (!test.joint?.criterionIds.includes(joint.criterionId)) return false;
    const local = new Set([...original.keys()].map(file => file.toLowerCase()));
    for (const source of test.joint.sources) {
      if (local.has(source.path.toLowerCase()) || external.has(source.path)) return false;
      external.set(source.path, source.sha256);
    }
    // The sealed test tree includes every staged dependency. Never trim it
    // to the local candidate or treat a dependency as a deliverable.
    if (observed.size !== original.size + external.size || joint.modules.some(mod =>
      !(mod.projectId ? external : original).has(mod.path))) return false;
  }
  return observed.size === test.inputs.length && observed.get(derivedEntry ?? test.inputPath) === (derivedEntry && original.get(derivedEntry) || test.inputSha256)
    && test.inputs.every(({ path, sha256 }) => /^[a-f0-9]{64}$/.test(sha256) && (original.get(path) ?? external.get(path)) === sha256)
    && (!!derivedEntry || !test.commandEvidence || test.commandEvidence.entries.length > 0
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

const textDigest = (text: string) => createHash('sha256').update(text).digest('hex');
const testProgram = (path: string) => basename(path.replaceAll('\\', '/')).toLowerCase().replace(/\.(?:cmd|exe)$/, '');
const testPath = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '');

function exactLaunch(test: DirectSelfTest) {
  const launch = test.process?.transport;
  const [program, ...args] = test.argv;
  if (!launch || !program || !isAbsolute(launch.executable) || !actualWorkerTestPassed(test) || test.failure
    || !test.output || test.output.stdoutTruncated !== false || test.output.stderrTruncated !== false
    || typeof test.output.stdout !== 'string' || typeof test.output.stderr !== 'string'
    || !test.output.stdout.trim() && !test.output.stderr.trim()) return false;
  if (!test.commandEvidence && program === 'python') args.unshift('-B', '-S');
  if (launch.kind === 'bundled-npm') {
    const cli = launch.argv[0];
    return program === 'npm' && launch.executable === process.execPath && !!cli && isAbsolute(cli)
      && /[/\\]npm[/\\]bin[/\\]npm-cli\.js$/i.test(cli) && receiptDigest(launch.argv.slice(1)) === receiptDigest(args);
  }
  if (receiptDigest(launch.argv) !== receiptDigest(args)) return false;
  if (launch.kind === 'bundled-node') return program === 'node' && launch.executable === process.execPath;
  if (launch.kind === 'direct' && /^(?:python3?|python3?\.exe)$/i.test(program))
    return /^python(?:3(?:\.\d+)?)?$/.test(testProgram(launch.executable));
  return launch.kind === 'direct' && (program === launch.executable
    || !/[/\\]/.test(program) && testProgram(program) === testProgram(launch.executable));
}

function boundExecution(value: DirectDelivery, job: DirectJob, test: DirectSelfTest, includeFailures = false) {
  const binding = job.binding;
  const itemId = (test as DirectSelfTest & { workItemId?: string }).workItemId;
  if (!binding || !isAbsolute(binding.workspaceRoot) || receiptDigest(binding) !== receiptDigest(job.workerReceipt!.binding)
    || test.roleId !== job.role || test.cwd !== binding.workspaceRoot || !test.turnId || !test.toolCallId
    || !job.itemId || itemId !== undefined && itemId !== job.itemId || job.turnId !== test.turnId
    || !value.integrated?.itemIds.includes(job.itemId)
    || job.tests?.filter(other => other.turnId === test.turnId && other.toolCallId === test.toolCallId).length !== 1
    || !includeFailures && !exactLaunch(test)) return false;
  const assignment = value.jobs.slice(0, value.jobs.indexOf(job)).findLast(row => row.kind === 'assignment'
    && row.revisionId === job.revisionId && row.contractDigest === job.contractDigest && row.itemIds?.includes(job.itemId!));
  if (assignment?.status !== 'done' || assignment.baseId !== job.baseId || !!assignment.evidenceOnly !== !!job.evidenceOnly) return false;
  if (includeFailures && job.evidenceOnly && (!assignment.testPaths?.length
    || receiptDigest(assignment.testPaths) !== receiptDigest(job.testPaths ?? []))) return false;
  if (job.evidenceOnly) return !job.workerReceipt!.changes.length && !job.writes?.length
    && job.baseId === value.integrated.snapshot.id;
  return value.jobs.some(row => row.kind === 'integration' && row.status === 'done'
    && row.contractDigest === job.contractDigest && row.revisionId === job.revisionId
    && row.baseId === job.baseId && row.workerIds?.includes(job.id));
}

// Recognize only a deterministic default discovery. Do not infer authorization for a script
// from its hash, or materialize an entry on an old command observation.
function discoveryTarget(test: DirectSelfTest) {
  const [program, flag, module, action, ...args] = test.argv;
  if (!program || !/^python3?$/.test(testProgram(program)) || flag !== '-m' || module !== 'unittest' || action !== 'discover') return;
  const options = args.filter(arg => arg !== '-v');
  if (args.length > 3 || options.length !== 2 || options[0] !== '-s' || !options[1] || options[1].startsWith('-')) return;
  const directory = testPath(options[1]).replace(/\/$/, '');
  if (!directory.split('/').every(part => /^[\w-]+$/.test(part))) return;
  const under = test.inputs?.filter(row => row.path.startsWith(directory + '/')) ?? [];
  const matches = under.filter(row => /(?:^|\/)test[^/]*\.py$/i.test(row.path));
  const entry = matches[0];
  if (!entry || matches.length !== 1 || !/^test\w*\.py$/.test(entry.path.slice(directory.length + 1))
    || under.some(row => /(?:^|\/)__init__\.py$|\.py[co]$/i.test(row.path))) return;
  return { entry, verbose: args.includes('-v') };
}

function standardUnittest(test: DirectSelfTest) {
  return !test.inputs?.some(input => /(?:^|\/)(?:unittest(?:\/|\.py[co]?$)|(?:sitecustomize|usercustomize)\.py[co]?$)/i.test(input.path));
}

function namedResults(test: DirectSelfTest, script: DirectCandidateEvidence): DirectExecutionEvidence['derived'] {
  const source = script.text;
  if (!source) return;
  const names = new Set<string>();
  let suite = '';
  const module = basename(script.path, '.py');
  for (const line of source.split(/\r?\n/)) {
    if (/^\S/.test(line) && !line.startsWith('#')) suite = /^class\s+(\w+)\s*\(\s*(?:unittest\.)?TestCase\s*\)\s*:/.exec(line)?.[1] ?? '';
    const name = /^\s+def\s+(test\w*)\(\s*self\s*\)\s*(?:->\s*None\s*)?:/.exec(line)?.[1];
    if (!name) continue;
    const qualified = [module, suite, name].join('.');
    if (!suite || names.has(qualified)) return;
    names.add(qualified);
  }
  if (!names.size || !test.output) return;
  const lines = test.output.stderr.trimEnd().split(/\r?\n/);
  if (lines.length !== names.size + 5 || lines.at(-5) !== '' || !/^-{5,}$/.test(lines.at(-4)!)
    || !/^Ran \d+ tests? in \d+(?:\.\d+)?s$/.test(lines.at(-3)!) || Number(lines.at(-3)!.split(' ')[1]) !== names.size
    || lines.at(-2) !== '' || lines.at(-1) !== 'OK') return;
  for (const line of lines.slice(0, -5)) {
    const match = /^(test\w*) \((\w+\.\w+\.\w+)\) \.\.\. ok$/.exec(line);
    if (!match || !match[2]!.endsWith('.' + match[1]) || !names.delete(match[2]!)) return;
  }
  return { channel: 'stderr', line: 1, end: lines.length, sha256: script.sha256 };
}

function directEntry(test: DirectSelfTest, file: string) {
  const [program, ...args] = test.argv;
  if (!program || !args.length) return false;
  const executable = testProgram(program);
  if (/^python[23]?$/.test(executable)) {
    while (args[0] && /^-(?:I|B|S|u|E|s)$/.test(args[0])) args.shift();
    if (args[0] === '-m' && args[1] === 'unittest') {
      const targets = args.slice(2).filter(arg => arg !== '-v');
      return args.length <= 4 && targets.length === 1 && !targets[0]!.startsWith('-')
        && testPath(targets[0]!) === file && file.endsWith('.py') && standardUnittest(test);
    }
  }
  if (executable === 'node' && args[0] === '--test') return args.slice(1).some(arg => testPath(arg) === file);
  if (['npm', 'pnpm', 'yarn'].includes(executable)) return ['run', 'test', 'run-script'].includes(args[0] ?? '');
  return !!args[0] && !args[0].startsWith('-') && testPath(args[0]) === file;
}

/** Match the issuer's authority separately from the consumer's required inputs.
 * Earlier protocol versions keep their original single-owner material set. */
function collectCandidateReceipts(value: DirectDelivery, check: DirectCriterionProof, candidate: DirectFileSnapshot,
  jobs: readonly DirectJob[], observed: ReadonlyMap<string, DirectCandidateEvidence>, original: ReadonlyMap<string, string>,
  required: readonly string[], authors: ReadonlyMap<string, Set<string>>, consumer?: string, joint?: DirectJointDeclaration,
  jointChecks?: JointChecks) {
  const contract = value.contract!.value;
  const attempts: { proof: Evidence; run: DirectExecutionEvidence; source: DirectJob }[] = [];
  const seen = new Set<string>();
  const retests = new Set<string>();
  for (const job of jobs) {
    const item = contract.workItems.find(row => row.id === job.itemId && row.roleId === job.role);
    const role = contract.roles.find(row => row.id === job.role);
    const binding = job.workerReceipt!.binding;
    if (!item || !role || value.jobs.filter(other => other.id === job.id).length !== 1) continue;
    const permitted = (path: string) => authors.get(item.id)?.has(path)
      && [role.writePaths, item.paths].every(paths => paths.some(scope => covers(scope, path)))
      && (!job.evidenceOnly || job.testPaths?.includes(path))
      && (binding.paths.some(scope => covers(scope, path)) || job.testPaths?.includes(path));
    for (const test of job.tests ?? []) {
      if (test.profile !== 'worker-test/v1' || !boundExecution(value, job, test, true)
        || !test.reviewedBy?.trim() || !test.process?.started || !test.process.transport
        || !test.writeAuditPassed || test.strictAudit?.status !== 'passed' || !/^[a-f0-9]{64}$/.test(test.strictAudit.digest)
        || joint && !test.joint || test.joint && !jointChecks?.verified.has(test)) continue;
      const discovery = discoveryTarget(test);
      const listed = test.commandEvidence?.entries ?? [{ path: test.inputPath, sha256: test.inputSha256 }];
      const derivedEntry = !test.joint && !listed.length && test.inputPath === '' && test.inputSha256 === '' && discovery;
      const entries = derivedEntry ? [derivedEntry.entry] : listed;
      if (!entries.length || new Set(entries.map(entry => entry.path)).size !== entries.length
        || !entries.every(entry => permitted(entry.path) && entry.sha256 === original.get(entry.path))
        || !derivedEntry && (entries[0]?.path !== test.inputPath || entries[0]?.sha256 !== test.inputSha256)) continue;
      const dependencies = criterionDependencyPaths(value, { workItemId: item.id }, []);
      const inputs = [...required, ...candidate.files.filter(row => dependencies.some(path => covers(path, row.path))).map(row => row.path)];
      for (const { path: file, sha256 } of entries) {
        // An ordinary item can cite a verified joint run. Its issuer's declaration
        // still controls the entry and the complete staged input manifest.
        const origin = joint ?? (test.joint && jointChecks?.declarations.find(rule =>
          rule.workItemId === item.id && rule.entry === file && test.joint!.criterionIds.includes(rule.criterionId)));
        if (test.joint && (!origin || origin.entry !== file || origin.workItemId !== item.id
          || !joint && test.joint.sources.some(source => source.status !== 'delivered'))) continue;
        if (consumer === item.id) retests.add(file);
        const script = observed.get(file);
        if (!script?.text?.trim() || textDigest(script.text) !== sha256 || script.size !== Buffer.byteLength(script.text)
          || !workerTestInputsMatch(test, original, inputs, origin, derivedEntry ? file : undefined)) continue;
        let derived: DirectExecutionEvidence['derived'];
        if (discovery) {
          if (entries.length !== 1 || discovery.entry.path !== file || discovery.entry.sha256 !== sha256
            || !standardUnittest(test) || /\b(?:load_tests|TestLoader|TestSuite|defaultTestLoader|setattr|exec|eval|discover)\b/.test(script.text)) continue;
          if (derivedEntry) {
            if (!discovery.verbose || test.inputs?.length !== original.size) continue;
            derived = namedResults(test, script);
          }
        } else if (!directEntry(test, file)) continue;
        const identity = [job.id, test.turnId, test.toolCallId, file, receiptDigest(test)];
        const key = receiptDigest(identity);
        if (seen.has(key)) continue;
        seen.add(key);
        const passed = exactLaunch(test) && (!derivedEntry || !!derived);
        const run: DirectExecutionEvidence = { jobId: job.id, roleId: job.role, itemId: item.id,
          turnId: test.turnId, toolCallId: test.toolCallId, entry: file, receiptDigest: receiptDigest(test),
          inputPaths: test.inputs!.map(row => row.path), status: passed ? 'passed' : 'failed',
          stdoutDigest: textDigest(test.output?.stdout ?? ''), stderrDigest: textDigest(test.output?.stderr ?? ''),
          ...(derived && { derived }) };
        const proof: Evidence = { id: receiptDigest([candidate.id, check.criterionId, ...identity]), execution: run,
          detail: item.id + ' · ' + job.role + ' · ' + file + ' · SHA-256 ' + sha256 };
        if (joint && passed) {
          proof.detail += ' · joint/v1 ' + test.joint!.digest;
          proof.output = { stdout: test.output!.stdout, stdoutTruncated: false };
        }
        if (derived) proof.detail += ' · unittest discover · stderr 1–' + derived.end;
        // Only a dispatched retest of this issuer's entry replaces a prior observation.
        // A new job, matching basename or another command in the same job is insufficient.
        if (passed && job.testPaths?.includes(file)) for (const old of attempts) {
          if (old.source !== job && old.run.itemId === item.id && old.run.roleId === job.role && old.run.entry === file)
            old.run.status = 'superseded';
        }
        attempts.push({ proof, run, source: job });
      }
    }
  }
  check.observations = [];
  for (const { proof, run } of attempts) {
    if (run.status === 'passed') {
      check.proofs.push(proof);
      if (consumer === run.itemId) retests.delete(run.entry);
    } else {
      check.observations.push(run);
      if (consumer && run.status === 'failed') check.missing.push('执行结果仍有冲突：' + run.itemId + ' · ' + run.entry);
    }
  }
  if (consumer) {
    for (const run of check.observations) if (run.status === 'failed' && run.itemId === consumer) retests.add(run.entry);
    check.retestPaths = [...retests];
    if (!check.proofs.length) check.missing.push('缺少覆盖当前验收项及依赖的有效执行回执。');
  }
}

function collectSessionProofs(value: DirectDelivery, check: DirectCriterionProof, candidate: DirectFileSnapshot, jobs: readonly DirectJob[],
  observed: ReadonlyMap<string, DirectCandidateEvidence>, original: ReadonlyMap<string, string>,
  ownerPaths: readonly string[], requiredFiles: readonly string[], authors: ReadonlySet<string>, joint?: DirectJointDeclaration,
  verified?: ReadonlySet<DirectSelfTest>) {
  const targets = new Set<string>();
  const confirmed = new Set<string>();
  const failures = new Set<string>();
  // A later worker's genuine retest supersedes the earlier entry. Within a
  // worker keep conflicting observations visible, independent of its hints.
  const attempts = new Map<string, { job: DirectJob; failed: boolean; receipts: Evidence[] }>();
  for (const job of jobs) for (const test of job.tests ?? []) {
    const binding = job.workerReceipt!.binding;
    if (test.profile !== 'worker-test/v1') continue;
    const discovery = discoveryTarget(test);
    const listed = test.commandEvidence?.entries ?? [{ path: test.inputPath, sha256: test.inputSha256 }];
    const legacy = !joint && !listed.length && test.inputPath === '' && test.inputSha256 === '' && !!discovery;
    let entries = listed;
    if (legacy) entries = [discovery!.entry];
    if (!entries.length || new Set(entries.map(entry => entry.path)).size !== entries.length) continue;
    const authorized = (file: string) => ownerPaths.some(scope => covers(scope, file)) && authors.has(file)
      && (binding.paths.some(scope => covers(scope, file)) || !!job.testPaths?.includes(file));
    if (!entries.every(entry => authorized(entry.path))) continue;
    const aligned = legacy || listed[0]?.path === test.inputPath && listed[0]?.sha256 === test.inputSha256;
    const launch = boundExecution(value, job, test);
    const failure = workerTestFailure(test);
    if (failure && test.roleId === job.role && test.cwd === binding.workspaceRoot && test.turnId === job.turnId) failures.add(failure);
    for (const { path: file, sha256 } of entries) {
      if (joint && file !== joint.entry) continue;
      targets.add(file);
      const script = observed.get(file);
      if (check.version === 3 && script?.sha256 === sha256 && test.roleId === job.role
        && test.cwd === binding.workspaceRoot && test.turnId === job.turnId && test.process?.started
        && workerTestInputsMatch(test, original, requiredFiles, joint, legacy ? file : undefined)) {
        if (attempts.get(file)?.job !== job) attempts.set(file, { job, failed: false, receipts: [] });
        if (!launch) attempts.get(file)!.failed = true;
      }
      if (!script || !script.text?.trim() || textDigest(script.text) !== sha256 || script.size !== Buffer.byteLength(script.text)
        || original.get(file) !== sha256 || !aligned || !launch || joint && !verified?.has(test)) continue;
      let derived: DirectExecutionEvidence['derived'];
      if (discovery) {
        if (entries.length !== 1 || discovery.entry.path !== file || discovery.entry.sha256 !== sha256
          || !standardUnittest(test) || /\b(?:load_tests|TestLoader|TestSuite|defaultTestLoader|setattr|exec|eval|discover)\b/.test(script.text)) continue;
        if (legacy) {
          if (!discovery.verbose || test.inputs?.length !== original.size) continue;
          derived = namedResults(test, script);
          if (!derived) continue;
        }
      } else if (!directEntry(test, file)) continue;
      if (!workerTestInputsMatch(test, original, requiredFiles, joint, derived && file)) continue;
      const execution: DirectExecutionEvidence = { jobId: job.id, turnId: test.turnId, toolCallId: test.toolCallId, entry: file,
        receiptDigest: receiptDigest(test), stdoutDigest: textDigest(test.output!.stdout), stderrDigest: textDigest(test.output!.stderr) };
      if (derived) execution.derived = derived;
      const id = receiptDigest([candidate.id, check.criterionId, job.id, test.turnId, test.toolCallId,
        ...(test.commandEvidence ? [file] : []), ...(joint ? [test.joint!.digest] : [])]);
      const proof: Evidence = { id, execution, detail: file + ' · SHA-256 ' + sha256 };
      if (joint) {
        proof.detail += ' · joint/v1 ' + test.joint!.digest;
        proof.output = { stdout: test.output!.stdout, stdoutTruncated: false };
      }
      if (derived) proof.detail += ' · unittest discover · stderr 1–' + derived.end;
      if (check.version === 3) {
        attempts.get(file)?.receipts.push(proof);
        continue;
      }
      confirmed.add(file);
      check.proofs.push(proof);
    }
  }
  for (const [path, attempt] of attempts) {
    if (attempt.failed || !attempt.receipts.length) {
      check.missing.push('Current execution failed or could not be verified: ' + path);
      continue;
    }
    confirmed.add(path);
    check.proofs.push(...attempt.receipts);
  }
  check.retestPaths = [...targets].filter(path => !confirmed.has(path));
  if (!check.proofs.length) {
    check.missing.push('缺少可核实的测试入口、同次完整输出或当前候选执行凭据。');
    check.missing.push(...[...failures].slice(-3).map(reason => '工单命令失败：' + reason));
  }
}

function verifiedHints(value: DirectDelivery, check: DirectCriterionProof, jobs: readonly DirectJob[],
  observed: ReadonlyMap<string, DirectCandidateEvidence>, joint?: DirectJointDeclaration): DirectWorkerEvidence[] {
  const hints: DirectWorkerEvidence[] = [];
  for (const job of jobs) {
    const hint = job.evidence?.find(entry => entry.id === check.criterionId);
    if (!hint || !job.binding || receiptDigest(job.binding) !== receiptDigest(job.workerReceipt!.binding)
      || !value.integrated?.itemIds.includes(job.itemId!)
      || (!job.evidenceOnly && !value.retainedWorkerJobIds?.includes(job.id)
        && !value.jobs.some(batch => batch.kind === 'integration' && batch.status === 'done'
          && batch.revisionId === job.revisionId && batch.contractDigest === job.contractDigest
          && batch.baseId === job.baseId && batch.workerIds?.includes(job.id)))) continue;
    const gaps = new Set(hint.gaps);
    const files = hint.files.filter(file => {
      if (file.module && !joint?.modules.some(mod => mod.path === file.module)) return false;
      if (file.module && file.use === 'call' && file.path !== joint?.entry) return false;
      const source = observed.get(file.path);
      return check.paths?.includes(file.path) && source?.text !== undefined && textDigest(source.text) === source.sha256
        && source.size === Buffer.byteLength(source.text) && file.line > 0 && file.line <= file.end
        && file.end <= source.text.split(/\r?\n/).length;
    });
    if (files.length !== hint.files.length) gaps.add('file');
    const runs = hint.runs.flatMap(run => {
      const matches = check.proofs.filter(({ execution }) => {
        if (!execution || execution.jobId !== job.id || execution.entry !== run.entry) return false;
        const test = job.tests?.find(test => test.turnId === execution.turnId && test.toolCallId === execution.toolCallId);
        const output = test?.output?.[run.channel];
        return !!output && output.includes(run.text);
      });
      if (matches.length === 1) {
        const { turnId, toolCallId } = matches[0]!.execution!;
        const output = job.tests!.find(test => test.turnId === turnId && test.toolCallId === toolCallId)!.output![run.channel];
        if (output.indexOf(run.text) === output.lastIndexOf(run.text)) return [{ ...run, proofId: matches[0]!.id }];
      }
      gaps.add(matches.length ? 'ambiguous' : 'run');
      return [];
    });
    hints.push({ id: hint.id, detail: hint.detail, files, runs, ...(gaps.size ? { gaps: [...gaps] } : {}) });
  }
  return hints;
}

function collectWorkerTestProof(check: DirectCriterionProof, candidate: DirectFileSnapshot, jobs: readonly DirectJob[],
  observed: ReadonlyMap<string, DirectCandidateEvidence>, original: ReadonlyMap<string, string>,
  ownerPaths: readonly string[], requiredFiles: readonly string[], authors: ReadonlySet<string>, joint?: DirectJointDeclaration,
  verified?: ReadonlySet<DirectSelfTest>): void {
  const failures = new Set<string>();
  for (const job of jobs) {
    const binding = job.workerReceipt!.binding;
    for (const test of job.tests ?? []) {
      if (test.roleId !== job.role || test.cwd !== binding.workspaceRoot || !test.turnId || !test.toolCallId) continue;
      const failure = workerTestFailure(test);
      if (failure) failures.add(failure);
      if (joint && test.commandEvidence?.entries.some(entry => entry.path === joint.entry)) {
        if (!test.output?.stdout.trim()) failures.add('缺少可供核验的联合调用输出。');
        else if (test.output.stdoutTruncated || test.output.stderrTruncated) failures.add('联合测试输出已截断，无法核验完整调用。');
        else if (!verified?.has(test)) failures.add('联合来源、工作区或命令绑定不匹配。');
      }
      const runner = workerTestInvocation(test);
      if (!runner) continue;
      const entries = test.commandEvidence?.entries ?? [{ path: test.inputPath, sha256: test.inputSha256 }];
      const inputsMatch = (!joint || verified?.has(test)) && workerTestInputsMatch(test, original, requiredFiles, joint)
        && actualWorkerTestPassed(test);
      for (const { path: file, sha256 } of entries) {
        if (joint && file !== joint.entry) continue;
        if (!original.has(file) || !ownerPaths.some(scope => covers(scope, file))
          || !binding.paths.some(scope => covers(scope, file)) && !job.testPaths?.includes(file)) continue;
        const script = observed.get(file);
        const authored = authors.has(file) && original.get(file) === sha256;
        if (!script || script.text === undefined && script.textOmission || !authored || !inputsMatch) {
          if (!check.retestPaths.includes(file)) check.retestPaths.push(file);
          continue;
        }
        const id = receiptDigest([candidate.id, check.criterionId, job.id, test.turnId, test.toolCallId,
          ...(test.commandEvidence ? [file] : []), ...(joint ? [test.joint!.digest] : [])]);
        const stdout = test.commandEvidence && test.output?.stdout.trim();
        if (!check.proofs.some(row => row.id === id)) check.proofs.push({ id,
          detail: `${runner} · ${file} · 实际退出 0 · SHA-256 ${sha256}` + (joint ? ' · joint/v1 ' + test.joint!.digest : ''),
          ...(stdout ? { output: joint ? { stdout: test.output!.stdout, stdoutTruncated: false }
            : { stdout: stdout.slice(-1200), stdoutTruncated: test.output!.stdoutTruncated || stdout.length > 1200 } } : {}),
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
  mode?: 'verified-file-port-readback', jointChecks?: JointChecks, version?: 2 | 3, receiptRule?: 1): DirectCriterionProof[] {
  if (receiptRule !== undefined && (version !== 3 || receiptRule !== 1))
    throw new DirectReportError('Receipt version mismatch');
  if (version !== undefined && (version === 3) !== (value.verificationVersion === 3))
    throw new DirectReportError('Verification version mismatch');
  const original = new Map(candidate.files.map(file => [file.path, file.sha256]));
  const observed = new Map(checked.filter(file => original.get(file.path) === file.sha256).map(file => [file.path, file]));
  const jobs = value.jobs.filter(job => sourceWorkerJob(value, job));
  // A script may survive a merge or be changed by a dependent item. Only
  // its bytes and provenance are shared. Execution stays on the named job.
  const authors = new Map<string, Set<string>>();
  if (value.selfTestProfile === 'worker-test/v1' && value.contract) {
    const current = value.contract.value;
    const integrated = new Set(value.jobs.flatMap(job => job.kind === 'integration' && job.status === 'done' ? job.workerIds ?? [] : []));
    for (const job of value.jobs) {
      const receipt = job.workerReceipt;
      if (!receipt || job.kind !== 'worker' || job.status !== 'done' || job.evidenceOnly || !job.itemId) continue;
      const { binding } = receipt;
      const active = job.contractDigest === value.contract.digest && job.revisionId === value.revisionId;
      const origin = active ? current : value.superseded?.find(row => row.contract.digest === job.contractDigest)?.contract.value;
      const source = origin?.workItems.find(item => item.id === job.itemId && item.roleId === job.role);
      const role = origin?.roles.find(role => role.id === job.role);
      if (!source || !role || binding.projectRoot !== value.projectRoot || binding.deliveryId !== value.id
        || binding.baseId !== job.baseId || binding.taskId !== job.id || binding.operationId !== job.id) continue;
      const inherited = value.retainedWorkerJobIds?.includes(job.id);
      const frozen = value.integrated?.snapshot.id === candidate.id && (integrated.has(job.id) || inherited);
      for (const { path, after } of receipt.changes) {
        if (after !== original.get(path) || ![source.paths, role.writePaths, binding.paths].every(paths => paths.some(scope => covers(scope, path)))) continue;
        if (version && (!job.binding || receiptDigest(binding) !== receiptDigest(job.binding) || !frozen
          || job.writes?.findLast(write => write.path === path && write.outcome === 'succeeded')?.digest !== after)) continue;
        const owners = current.roles.filter(owner => owner.writePaths.some(scope => covers(scope, path)));
        if (owners.length !== 1 || owners[0]!.id !== job.role) continue;
        for (const target of current.workItems) {
          if (target.roleId !== job.role || !target.paths.some(scope => covers(scope, path))) continue;
          if ((!active || target.id !== job.itemId) && !frozen) continue;
          const scripts = authors.get(target.id) ?? new Set<string>();
          scripts.add(path);
          authors.set(target.id, scripts);
        }
      }
    }
  }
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
    if (version) check.version = version;
    if (receiptRule) check.receiptRule = receiptRule;
    const scope = [...declaredPaths, ...criterionDependencyPaths(value, row, declaredPaths)];
    const relevantFiles = candidate.files.filter(file => !scope.length || scope.some(path => covers(path, file.path)))
      .map(file => [file.path, file.sha256]).sort(([a], [b]) => a!.localeCompare(b!));
    const finish = () => {
      if (version === 3) {
        const owners = jobs.filter(job => !row.workItemId || job.itemId === row.workItemId && item?.roleId === job.role);
        check.hints = verifiedHints(value, check, owners, observed, jointChecks?.declarations.find(rule => rule.criterionId === row.id));
      }
      // Proof IDs change with the candidate and command execution. Equivalent evidence should not count as progress.
      check.fingerprint = receiptDigest([value.contract?.digest, row.id, relevantFiles,
        check.proofs.map(proof => proof.output ? JSON.stringify([proof.detail, proof.output]) : proof.detail).sort(),
        [...check.missing].sort(), [...check.retestPaths].sort(),
        ...(workerTest ? [value.selfTestProfile] : []),
        ...(version ? [version, check.proofs.map(proof => proof.execution)] : []),
        ...(receiptRule ? [receiptRule, check.observations, [...new Set([...(check.paths ?? []),
          ...check.proofs.flatMap(proof => proof.execution?.inputPaths ?? [])])].map(path => [path, observed.get(path)?.textOmission,
          observed.get(path)?.text !== undefined]), candidateDependencyInstalls(value, candidate)] : [])]);
      return check;
    };
    if (workerTest) {
      if (version && (candidate.id !== value.integrated?.snapshot.id
        || receiptDigest(value.integrated.snapshot) !== receiptDigest(candidate))) {
        check.missing.push('验收候选和当前冻结快照不一致。');
        return finish();
      }
      const joint = jointChecks?.declarations.find(declaration => declaration.criterionId === row.id);
      if (version && joint) check.joint = true;
      if (!jointChecks && value.contract?.value.objectives.some(text => text.startsWith('joint/'))) {
        check.missing.push('联合声明尚未核对。');
        return finish();
      }
      const local = joint ? [joint.entry, ...joint.modules.filter(mod => !mod.projectId).map(mod => mod.path)] : [];
      const requiredFiles = [...new Set([...relevantFiles.map(([file]) => file!), ...local])];
      check.paths = requiredFiles;
      if (joint && (candidate.id !== value.integrated?.snapshot.id || local.some(path => !observed.has(path)
        || mode && !observed.get(path)?.text?.trim()))) {
        check.missing.push('缺少可核验的联合测试入口或本地模块源码。');
        for (const path of local) {
          const omission = observed.get(path)?.textOmission;
          if (omission) check.missing.push(`${path} ${textOmissionDetails[omission]}。`);
        }
        return finish();
      }
      if (receiptRule) collectCandidateReceipts(value, check, candidate, jobs, observed, original, requiredFiles,
        authors, item?.id, joint, jointChecks);
      else if (version) collectSessionProofs(value, check, candidate, jobs.filter(job => job.itemId === item?.id && job.role === item?.roleId),
        observed, original, declaredPaths, requiredFiles, authors.get(item?.id ?? '') ?? new Set(), joint, jointChecks?.verified);
      else collectWorkerTestProof(check, candidate, jobs.filter(job => job.itemId === item?.id && job.role === item?.roleId),
        observed, original, declaredPaths, requiredFiles, authors.get(item?.id ?? '') ?? new Set(), joint, jointChecks?.verified);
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
    if (receiptRule && paths.length && value.selfTestProfile === 'worker-test/v1'
      && receiptDigest(value.integrated?.snapshot ?? null) === receiptDigest(candidate)) {
      collectCandidateReceipts(value, check, candidate, jobs, observed, original, relevantFiles.map(([file]) => file!),
        authors, undefined, undefined, jointChecks);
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
  // Execution keeps its own sent ranges. Independent sessions cannot inherit them.
  if (!saved || saved.execution || value.contract?.value.reviewMode === 'execution'
    || saved.contractDigest !== value.contract?.digest) return [];
  const byId = new Map(saved.rows.map(row => [row.id, row]));
  return checks.flatMap(check => {
    const row = byId.get(check.criterionId);
    const owners = value.contract?.value.reviewTeams;
    if (owners && !saved.session?.teams?.some(team => team.criterionIds.includes(check.criterionId)
      && owners.some(owner => owner.id === team.id && owner.criterionIds.includes(check.criterionId)))) return [];
    if (value.verificationVersion === 3 && check.version !== 3) return [];
    if (check.version && (check.joint || saved.session?.version !== check.version
      || !saved.session.submissions.some(entry => entry.status === 'pass' && entry.id === check.criterionId
        && entry.detail === row?.detail && /^[a-f0-9]{64}$/.test(entry.basisDigest)))) return [];
    if (!row || row.status !== 'pass' || !check.fingerprint || saved.fingerprints[check.criterionId] !== check.fingerprint
      || check.missing.length || !check.proofs.length) return [];
    return [{ id: row.id, status: row.status, detail: row.detail, evidence: check.proofs.map(proof => proof.id) }];
  });
}

/** The host has reopened these exact ranges and checked their content and call chain.
 * Bind only evidence used in the final note, never the whole set of available proofs. */
export function executionRows(value: DirectDelivery, job: DirectJob, checks: readonly DirectCriterionProof[],
  batches: readonly DirectExecutionBatch[], rows: DirectVerification['rows']): DirectVerification['rows'] {
  const contract = value.contract;
  const candidate = value.integrated?.snapshot;
  if (value.flowVersion !== 'two-roles' || value.selfTestProfile !== 'worker-test/v1' || value.verificationVersion !== 3
    || !contract || contract.value.reviewMode !== 'execution' || !groupedContract(contract.value, contract.digest, value.flowVersion)
    || !candidate || job.baseId !== candidate.id || job.contractDigest !== contract.digest || job.revisionId !== value.revisionId
    || job.kind !== 'verification' || job.role !== '执行' || job.executionRule !== 1 || job.receiptRule !== undefined || reviewState(job))
    throw new DirectReportError('Stale or incompatible execution review');
  const rules = new Map(contract.value.acceptance.map(rule => [rule.id, rule]));
  const current = new Map(checks.map(check => [check.criterionId, check]));
  const files = new Map(candidate.files.map(file => [file.path, file.sha256]));
  const sent = new Map<string, DirectExecutionRange>();
  const notes = new Map<string, DirectExecutionNote>();
  const turns = new Set<string>();
  const digest = (s?: string) => !!s && /^[a-f0-9]{64}$/.test(s);
  if (!batches.length || current.size !== checks.length || new Set(rows.map(row => row.id)).size !== rows.length)
    throw new DirectReportError('Missing batches or duplicate execution items');
  for (const batch of batches) {
    if (!batch.turnId?.trim() || turns.has(batch.turnId) || !digest(batch.promptDigest) || !digest(batch.responseDigest)
      || !batch.items.length || new Set(batch.items).size !== batch.items.length
      || batch.items.some(id => !rules.has(id) || !current.has(id)))
      throw new DirectReportError('Invalid execution batch');
    turns.add(batch.turnId);
    for (const range of batch.ranges) {
      const check = current.get(range.criterionId);
      const proof = check?.proofs.find(p => p.id === range.proofId);
      if (!check || !batch.items.includes(range.criterionId) || !range.id?.trim() || sent.has(range.id)
        || !digest(range.sha256) || !Number.isSafeInteger(range.line) || !Number.isSafeInteger(range.end)
        || range.line < 1 || range.end < range.line || range.proofId !== undefined && !proof
        || !['implementation','assertion','call','evidence','result'].includes(range.use)
        || (range.use === 'result' ? !proof?.execution || proof.execution.entry !== range.path
          || !['stdout','stderr'].includes(range.channel ?? '') : range.channel !== undefined || !files.has(range.path)))
        throw new DirectReportError(range.criterionId + ' · Invalid execution range');
      sent.set(range.id, range);
    }
    for (const note of batch.notes) {
      if (!batch.items.includes(note.id) || !note.detail?.trim() || !Array.isArray(note.refs)
        || new Set(note.refs).size !== note.refs.length || note.refs.some(id => sent.get(id)?.criterionId !== note.id))
        throw new DirectReportError(note.id + ' · Cite only ranges already sent for this item');
      notes.set(note.id, note);
    }
  }
  return rows.map(row => {
    const { id } = row;
    const note = notes.get(id);
    const check = current.get(id);
    const rule = rules.get(id);
    if (!note || !rule || !check || check.joint || check.version !== 3 || check.receiptRule !== 1 || !digest(check.fingerprint)
      || note.detail !== row.detail || row.status !== 'missing' && !note.refs.length)
      throw new DirectReportError(id + ' · Missing or mismatched execution note');
    const refs = note.refs.map(ref => sent.get(ref)!);
    const cited = new Set<string>();
    const results = refs.filter(ref => ref.use === 'result');
    const behavior = rule.capability === 'module-shell' || results.length > 0;
    for (const ref of refs) {
      if (ref.use === 'result') cited.add(ref.proofId!);
      else if (!behavior && ref.use === 'implementation') {
        const proof = receiptDigest([candidate.id, id, ref.path, files.get(ref.path)]);
        if (!check.paths?.includes(ref.path) || ref.proofId !== undefined && ref.proofId !== proof
          || !check.proofs.some(item => item.id === proof))
          throw new DirectReportError(id + ' · Invalid implementation location');
        cited.add(proof);
      }
    }
    if (row.status === 'pass') {
      if (check.missing.length || !refs.some(ref => ref.use === 'implementation')
        || behavior && (!refs.some(ref => ref.use === 'assertion') || !results.length
          || check.observations?.some(run => run.status === 'failed')))
        throw new DirectReportError(id + ' · Missing or conflicting execution evidence');
      for (const proofId of cited) {
        const run = check.proofs.find(proof => proof.id === proofId)?.execution;
        if (!run) continue;
        const source = value.jobs.find(other => other.id === run.jobId);
        const test = source?.tests?.find(t => t.turnId === run.turnId && t.toolCallId === run.toolCallId);
        if (run.status !== 'passed' || !source || !sourceWorkerJob(value, source) || !test || !boundExecution(value, source, test)
          || source.itemId !== run.itemId || source.role !== run.roleId || receiptDigest(test) !== run.receiptDigest
          || proofId !== receiptDigest([candidate.id, id, source.id, run.turnId, run.toolCallId, run.entry, run.receiptDigest])
          || !workerTestInputsMatch(test, files, [...(check.paths ?? []), run.entry,
            ...refs.filter(ref => ref.use !== 'result').map(ref => ref.path)], undefined, run.derived ? run.entry : undefined))
          throw new DirectReportError(id + ' · Receipt does not cover the cited inputs');
      }
    }
    const evidence = [...cited];
    if (row.evidence !== undefined && (!Array.isArray(row.evidence) || row.evidence.length !== evidence.length
      || !evidence.every(proof => row.evidence!.includes(proof))))
      throw new DirectReportError(id + ' · Evidence does not match the cited ranges');
    const verified = verificationRow({ ...row, evidence }, { ...check, proofs: check.proofs.filter(proof => cited.has(proof.id)) });
    if (typeof verified === 'string') throw new DirectReportError(id + ' · ' + verified);
    return { ...verified, detail: note.detail };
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

export function reviewTeamReport(value: DirectDelivery, job: DirectJob, report: DirectVerification): DirectVerification {
  const state = reviewState(job);
  if (job.executionRule || report.execution || value.contract?.value.reviewMode === 'execution'
    || state?.rule !== 3 || !state.summary || state.stop || state.pending.length || !reviewProgressValid(value, job)
    || report.candidate !== job.baseId || report.summary !== state.summary || report.session?.version !== 3
    || receiptDigest(report.rows) !== receiptDigest(state.rows)
    || receiptDigest(report.session.submissions) !== receiptDigest(state.submissions))
    throw new DirectReportError('Incomplete or inconsistent team review');
  return { ...report, session: { ...report.session, teams: teamReceipts(state) } };
}

function checkSubmissionFields(item: DirectSessionSubmission, check: DirectCriterionProof, behavior: boolean) {
  const reject = (kind: string, field: string, reason: string, action: string): never => {
    const issue = { kind, field, reason, action: action + ' 改好后用新调用号提交。 Retry with a new call ID.' };
    throw new DirectReportError(JSON.stringify(issue), issue);
  };
  if (!['pass','defect','missing'].includes(item.status))
    reject('submission', 'status', '判断类型不正确。 Invalid judgment.', '使用 pass、defect 或 missing。 Use pass, defect or missing.');
  if (typeof item.detail !== 'string' || !item.detail.trim() || item.detail.length > 4000)
    reject('submission', 'detail', '说明为空或过长。 Empty or oversized detail.', '填写 1–4000 个字符。 Provide 1–4000 characters.');
  if (item.repairPaths !== undefined && (!Array.isArray(item.repairPaths) || item.repairPaths.length > (check.paths?.length ?? 0)
    || item.repairPaths.some(path => item.status !== 'defect' || typeof path !== 'string' || path.endsWith('/') || !check.paths?.includes(path))))
    reject('submission', 'repairPaths', '修复范围无效。 Invalid repair scope.',
      '仅为缺陷填写本项候选文件。 Only list current item files for a defect.');
  if (!Array.isArray(item.refs)) reject('references', 'refs', '缺少引用数组。 Expected an array.',
    '将本项引用写进数组。 Supply an array of references for this item.');
  for (const [i, ref] of item.refs.entries()) {
    const field = 'refs[' + i + ']';
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) reject('references', field,
      '引用格式不正确。 Invalid reference.', '使用含 id、use 的对象。 Supply an object with id and use.');
    if (typeof ref.id !== 'string' || !ref.id.trim()) reject('references', field + '.id',
      '没有本项可用的已签收引用。 No usable signed reference for this item.',
      '使用本项包或新读页的 ref。 Use the ref from this item’s package or a new read.');
    if (!['implementation','assertion','result','call','evidence'].includes(ref.use))
      reject('references', field + '.use', '引用用途无效。 Invalid use.',
        '按原件选择 implementation、assertion、result、call 或 evidence。 Choose the matching use for the cited material.');
  }
  if (item.status === 'missing') return;
  const required = behavior && item.status === 'pass'
    ? ['implementation','assertion','result', ...(check.joint ? ['call'] : [])] : [];
  const absent = required.filter(use => !item.refs.some(ref => ref.use === use));
  if (absent.length || !item.refs.length) reject('references', 'refs',
    absent.length ? '缺少证据用途。 Missing evidence uses: ' + absent.join(', ') : '判断缺少引用。 No supporting references.',
    '补上支持本项判断的已签收引用。 Cite signed evidence supporting this judgment.');
}

/** This accepts application-resolved references only. The file port reopens the cited
 * fragments and checks their semantics independently at submit and at each replay. */
export function sessionVerificationReport(value: DirectDelivery, checks: readonly DirectCriterionProof[],
  submissions: readonly DirectSessionSubmission[], summary: string, partial = false, feedbackRule?: 1): DirectVerification {
  if (value.flowVersion && value.contract?.value.reviewMode !== 'independent')
    throw new DirectReportError('Execution review cannot submit an independent report');
  const version = value.verificationVersion ?? 2;
  if (feedbackRule !== undefined && (feedbackRule !== 1 || version !== 3))
    throw new DirectReportError('Feedback version mismatch');
  if (version === 3) summary = reviewSummary(submissions);
  const candidate = value.integrated?.snapshot.id;
  const rules = value.contract?.value.acceptance;
  const selected = new Map(submissions.map(row => [row.id, row]));
  const proofs = new Map(checks.map(check => [check.criterionId, check]));
  if (!candidate || !rules || !selected.size || selected.size !== submissions.length || proofs.size !== checks.length
    || !summary?.trim() || summary.length > 6000) throw new DirectReportError('Invalid verification scope, duplicate item or empty summary');
  const rows: DirectVerification['rows'] = [];
  const ordered: DirectSessionSubmission[] = [];
  for (const rule of rules) {
    const item = selected.get(rule.id);
    if (!item && partial) continue;
    const check = proofs.get(rule.id);
    if (feedbackRule && item && check?.version === version && /^[a-f0-9]{64}$/.test(check.fingerprint ?? '')
      && /^[a-f0-9]{64}$/.test(item.basisDigest)) {
      if (check.receiptRule !== 1) throw new DirectReportError('Receipt version mismatch');
      checkSubmissionFields(item, check, rule.capability === 'module-shell' && value.selfTestProfile === 'worker-test/v1');
    }
    if (!item || check?.version !== version || !/^[a-f0-9]{64}$/.test(check.fingerprint ?? '')
      || !/^[a-f0-9]{64}$/.test(item.basisDigest) || !Array.isArray(item.refs)
      || item.refs.some(ref => !ref?.id?.trim() || !['implementation', 'assertion', 'result', 'call', 'evidence'].includes(ref.use)))
      throw new DirectReportError(rule.id + ' · Missing submission or invalid references. Read current evidence and retry.');
    const uses = new Set(item.refs.map(ref => ref.use));
    if (version === 3 && item.status === 'pass' && !uses.size)
      throw new DirectReportError(rule.id + ' · Cite verified evidence for this item.');
    if (item.status === 'pass' && (check.missing.length || !check.proofs.length))
      throw new DirectReportError(rule.id + ' · Proof unavailable. Check the missing evidence or submit missing.');
    if (item.status === 'defect' && !uses.size)
      throw new DirectReportError(rule.id + ' · Cite the defect and retry.');
    if (item.status === 'pass' && rule.capability === 'module-shell' && value.selfTestProfile === 'worker-test/v1'
      && (!check.proofs.some(proof => proof.execution) || !uses.has('implementation') || !uses.has('assertion')
        || !uses.has('result') || check.joint && !uses.has('call')))
      throw new DirectReportError(rule.id + ' · Read and cite implementation, assertion and result, and each joint call.');
    const report = verificationReport(JSON.stringify({ candidate, rows: [item], summary }), candidate, [check]);
    rows.push(report.rows[0]!);
    ordered.push(item);
  }
  if (ordered.length !== submissions.length) throw new DirectReportError('Unexpected verification item');
  return { candidate, summary: summary.trim(), rows, session: { version, submissions: structuredClone(ordered) } };
}
