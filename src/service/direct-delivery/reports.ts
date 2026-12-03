import { normalizeAcId } from '../../common/编排/evidence-check.ts';
import type { DirectChangeReview, DirectDelivery, DirectFileSnapshot, DirectJob, DirectPlanDiagnostic, DirectPlanDraftFailure,
  DirectVerification } from '../../model/direct-delivery.ts';
import { DEFAULT_EVIDENCE_COLLECTOR, type DurableExecutionContract, type DurableExecutionContractAcceptance } from '../../model/durable-workflow.ts';
import { executionContractPathIssue, isExecutionContractId, isReservedExecutionContractWorkerId, parseExecutionContract,
  type ExecutionContractPathUse, type ExecutionContractValidationContext } from '../durable-workflow/execution-contract.ts';
import { receiptDigest, sourceWorkerJob } from './job-state.ts';

export class DirectReportError extends Error {}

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
function diagnosePlan(raw: Record<string, unknown>, context: ExecutionContractValidationContext, shellAvailable: boolean): readonly DirectPlanDiagnostic[] {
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
    const syntax = row.capability === 'module-shell';
    if (syntax && verification) add(`${field}.scope`, 'module-shell 须绑定 Worker 自测，使用 self-test。验收会复核这条凭据。');
    if (row.capability === 'module-inspection' || syntax) {
      const source = syntax ? 'task-command' : 'candidate-file';
      const evidence = syntax ? 'command-receipt' : 'file';
      if (row.source !== source) add(`${field}.source`, `收到 ${shown(row.source)}。该能力的来源须为 ${source}。`);
      if (!Array.isArray(row.evidence) || row.evidence.length !== 1 || row.evidence[0] !== evidence)
        add(`${field}.evidence`, `收到 ${shown(row.evidence)}。该能力须填写 [${JSON.stringify(evidence)}]。`);
    }
    if (selfTest || Object.hasOwn(row, 'workItemId')) {
      if (typeof row.workItemId !== 'string' || !workItems.has(row.workItemId))
        add(`${field}.workItemId`, `收到 ${shown(row.workItemId)}。须引用已声明的工作项 ID。`);
      else if (syntax) {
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

export function readPlan(text: string, pathAllowed: ExecutionContractValidationContext['pathAllowed'], shellAvailable: boolean) {
  let raw: Record<string, unknown>;
  try { raw = reportObject(text); }
  catch (error) { if (error instanceof DirectReportError) throw new DirectPlanError([{ field: '$', message: error.message }]); throw error; }
  const context = { pathAllowed, capabilities: supportedCapabilities(shellAvailable) };
  const issues = diagnosePlan(raw, context, shellAvailable);
  if (issues.length) throw new DirectPlanError(issues);
  const acceptance = (raw.acceptance as Record<string, unknown>[]).map(({ scope, ...fields }) => ({
    ...fields, stage: scope === 'self-test' ? 'A11' : 'A12b',
  }));
  const parsed = parseExecutionContract({ ...raw, acceptance }, context);
  if (!parsed.ok) throw new DirectPlanError(parsed.issues.map(issue => ({ field: issue.field.replace(/\.stage\b/g, '.scope'),
    message: issue.message.replaceAll('A11', '模块自测').replaceAll('A12b', '独立验收') })));
  return { contract: parsed.contract, digest: parsed.sha256 };
}

export function readChangeReview(text: string, pathAllowed: ExecutionContractValidationContext['pathAllowed'], shellAvailable: boolean): DirectChangeReview {
  const raw = reportObject(text);
  const shortText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 6000;
  if ((raw.kind === 'answer' || raw.kind === 'clarify') && shortText(raw.text)
    && Object.keys(raw).every(key => key === 'kind' || key === 'text')) return { kind: raw.kind, text: raw.text.trim() };
  if (raw.kind === 'change' && shortText(raw.summary) && isObject(raw.contract) && Array.isArray(raw.affectedItemIds)
    && raw.affectedItemIds.length <= 128 && raw.affectedItemIds.every(isExecutionContractId)
    && Object.keys(raw).every(key => ['kind', 'summary', 'contract', 'affectedItemIds'].includes(key))) {
    const draft = readPlan(JSON.stringify(raw.contract), pathAllowed, shellAvailable);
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

type Evidence = { id: string; detail: string };
export type DirectCriterionProof = { criterionId: string; proofs: Evidence[]; missing: string[]; retestPaths: string[] };
type CandidateEntry = DirectFileSnapshot['files'][number];
const covers = (root: string, file: string) => root === file || root.endsWith('/') && file.startsWith(root);

function pathsFor(row: DurableExecutionContractAcceptance, jobList: readonly DirectJob[]): string[] {
  if (row.paths?.length) return [...row.paths];
  const files = jobList.filter(job => job.itemId === row.workItemId)
    .flatMap(job => job.workerReceipt?.changes.filter(change => change.after !== null).map(change => change.path) ?? []);
  return [...new Set(files)];
}

export function candidateProofs(value: DirectDelivery, candidate: DirectFileSnapshot, checked: readonly CandidateEntry[]): DirectCriterionProof[] {
  const original = new Map(candidate.files.map(file => [file.path, file.sha256]));
  const observed = new Map(checked.filter(file => original.get(file.path) === file.sha256).map(file => [file.path, file]));
  const jobs = value.jobs.filter(job => sourceWorkerJob(value, job));
  return (value.contract?.value.acceptance ?? []).map(row => {
    const check: DirectCriterionProof = { criterionId: row.id, proofs: [], missing: [], retestPaths: [] };
    const paths = pathsFor(row, jobs);
    if (row.capability === 'module-shell') {
      const item = value.contract?.value.workItems.find(item => item.id === row.workItemId);
      const testedPaths = paths.filter(file => /\.(?:js|mjs|cjs)$/i.test(file) && item?.paths.some(root => covers(root, file))
        && original.has(file));
      if (!testedPaths.length) check.missing.push('候选中没有该工单产出的 JavaScript 文件。');
      for (const file of testedPaths) {
        const input = observed.get(file);
        const receipt = input && jobs.filter(job => job.itemId === row.workItemId && job.role === item?.roleId
          && job.workerReceipt?.binding.paths.some(path => covers(path, file)))
          .flatMap(job => job.tests ?? []).find(test => test.inputPath === file && test.inputSha256 === input.sha256
            && test.argv.length === 3 && test.argv[0] === 'node' && test.argv[1] === '--check' && test.argv[2] === file
            && test.outcome.exitCode === 0 && !test.outcome.error && !test.outcome.timedOut && test.writeAuditPassed && test.process?.started);
        if (!receipt) {
          check.missing.push(`${file} 缺当前内容的语法检查凭据。`);
          if (input) check.retestPaths.push(file);
          continue;
        }
        check.proofs.push({ id: receiptDigest([candidate.id, file, receipt.inputSha256, receipt.turnId, receipt.toolCallId]),
          detail: `${file} · node --check 退出 0 · SHA-256 ${receipt.inputSha256}` });
      }
      return check;
    }
    if (!paths.length) check.missing.push('候选中没有可核对的工作项文件。');
    for (const file of paths) {
      const observedFile = observed.get(file);
      if (!observedFile) { check.missing.push(`${file} 缺当前候选文件。`); continue; }
      check.proofs.push({ id: receiptDigest([candidate.id, file, observedFile.sha256]),
        detail: `${file} · SHA-256 ${observedFile.sha256}` });
    }
    return check;
  });
}

export function verificationReport(text: string, candidate: string, checks: readonly DirectCriterionProof[]): DirectVerification {
  const report = reportObject(text);
  if (report.candidate !== candidate || typeof report.summary !== 'string' || !report.summary.trim() || report.summary.length > 6000
    || !Array.isArray(report.rows) || report.rows.length !== checks.length)
    throw new DirectReportError('验收报告须绑定实际 candidate，并逐项填写 rows 与 summary。');
  const expected = new Map(checks.map(check => [check.criterionId, check]));
  const rows: DirectVerification['rows'] = [];
  for (const raw of report.rows as unknown[]) {
    if (!raw || typeof raw !== 'object') throw new DirectReportError('验收报告各项须为对象。');
    const row = raw as Record<string, unknown>;
    const check = typeof row.id === 'string' ? expected.get(row.id) : undefined;
    if (!check || typeof row.id !== 'string' || typeof row.status !== 'string' || !['pass', 'defect', 'missing'].includes(row.status)
      || typeof row.detail !== 'string' || !row.detail.trim()
      || row.detail.length > 4000 || !Array.isArray(row.evidence) || row.evidence.length > 6000) {
      throw new DirectReportError('验收报告各项须有准确编号、结论、说明和 evidence 数组。');
    }
    expected.delete(row.id);
    const admissible = new Set(check.proofs.map(proof => proof.id));
    const claimed = new Set(row.evidence as unknown[]);
    if ([...claimed].some(id => typeof id !== 'string' || !admissible.has(id)))
      throw new DirectReportError(`${row.id} · 所引用的 evidence 不属于这一候选和验收项。`);
    const unjustified = row.status === 'pass' && (check.missing.length > 0 || !admissible.size);
    if (row.status === 'pass' && !unjustified && [...admissible].some(id => !claimed.has(id)))
      throw new DirectReportError(`${row.id} · 通过须引用该项的全部实际证据。`);
    rows.push({ id: row.id, status: unjustified ? 'missing' : row.status as DirectVerification['rows'][number]['status'], evidence: [...claimed] as string[],
      detail: unjustified ? [...check.missing, row.detail].join('\n') : row.detail,
      ...((unjustified || row.status === 'missing') && check.retestPaths.length ? { retestPaths: check.retestPaths } : {}),
    });
  }
  return { candidate, summary: report.summary.trim(), rows };
}
