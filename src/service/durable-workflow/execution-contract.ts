import { stringify as stringifyYaml } from 'yaml';
import { normalizeAcId } from '../../common/编排/evidence-check.ts';
import { DEFAULT_EVIDENCE_COLLECTOR } from '../../model/durable-workflow.ts';
import type { DurableExecutionContract, DurableExecutionContractAcceptance, DurableExecutionContractDerivation,
  DurableExecutionContractReviewMode, DurableExecutionContractReviewRisk, DurableExecutionContractReviewTeam,
  DurableExecutionContractRole, DurableExecutionContractWorkItem,
  DurableVerificationCapabilitySnapshot } from '../../model/durable-workflow.ts';
import { digest, stableJson } from '../../provider/durable-workflow/public.ts';

export type ExecutionContractPathUse = 'production-write' | 'evidence-write' | 'candidate-file' | 'build-artifact';

export interface ExecutionContractValidationContext {
  /** Selected by the host from the order's creation protocol, never inferred from a draft. */
  readonly mode?: 'direct-delivery' | 'direct-two-roles';
  readonly capabilities: DurableVerificationCapabilitySnapshot;
  /** Consult the application's current project path and ownership observations. */
  readonly pathAllowed: (path: string, use: ExecutionContractPathUse) => boolean;
  readonly evidenceWriteRoot?: string;
  readonly reservedRoleIds?: ReadonlySet<string>;
}

export interface ExecutionContractIssue {
  readonly code: 'shape' | 'permission' | 'availability' | 'conflict' | 'dependency';
  readonly field: string;
  readonly message: string;
}

type Invalid = { readonly ok: false; readonly issues: readonly ExecutionContractIssue[] };
export type ExecutionContractParseResult = Invalid | {
  readonly ok: true;
  readonly contract: DurableExecutionContract;
  readonly sha256: string;
};

const invalid = (code: ExecutionContractIssue['code'], field: string, message: string): Invalid =>
  ({ ok: false, issues: [{ code, field, message }] });
const reservedWorkerIds = new Set(['chief', 'convener', 'verifier', 'su', 'liaison', 'product', 'rapporteur', 'nominator', 'planner', 'orchestrator',
  'module-owner', 'host', 'application', 'customer', 'delegated-chief', 'system']);
const protectedPaths = ['.git', '.gitignore', '.gitmodules', '.gitattributes', '.ans', '角色卡', 'governance-boundary.yaml',
  'docs/intents', 'docs/product', 'docs/proposals', 'docs/contracts', 'docs/scheduling', 'docs/quality',
  'docs/verification', 'docs/evidence', 'docs/skills', 'docs/mcp', 'docs/audit', 'docs/bootstrap-manifest.md'];
const deviceName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const stableId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(value)
  && !deviceName.test(value);
const literal = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit
  && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean =>
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const list = (value: unknown, limit: number, empty = false): value is unknown[] =>
  Array.isArray(value) && (empty || value.length > 0) && value.length <= limit;
const literalList = (value: unknown, limit: number, chars: number, empty = false): value is string[] =>
  list(value, limit, empty) && Array.from(value).every(item => literal(item, chars)) && new Set(value).size === value.length;

function canonicalPath(value: unknown): value is string {
  return literal(value, 4096) && value.normalize('NFC') === value && !/\s+or\s+/i.test(value)
    && value.replace(/\/$/, '').split('/').every(segment => /^[\p{L}\p{M}\p{N}._@+ -]+$/u.test(segment)
      && segment.trim() === segment && !/[. ]$/.test(segment) && !deviceName.test(segment));
}

const basePath = (path: string) => path.toLowerCase().replace(/\/$/, '');
const overlaps = (first: string, second: string) => {
  const a = basePath(first), b = basePath(second);
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
};
const covers = (root: string, path: string) => root === path || root.endsWith('/') && path.startsWith(root);
const protectedPath = (path: string) => {
  const base = basePath(path);
  return protectedPaths.some(root => ('/' + base + '/').includes('/' + root + '/') || root.startsWith(base + '/'));
};

export const isExecutionContractId = stableId;
export const isReservedExecutionContractWorkerId = (id: string) => reservedWorkerIds.has(id);

export function executionContractPathIssue(value: unknown, field: string, context: ExecutionContractValidationContext,
  use: ExecutionContractPathUse): ExecutionContractIssue | undefined {
  if (!canonicalPath(value) || (use === 'candidate-file' || use === 'build-artifact') && value.endsWith('/'))
    return { code: 'permission', field, message: '路径须为规范项目相对地址；候选和构建证据须指向确切文件。' };
  const isolated = use === 'evidence-write' || use === 'build-artifact';
  const allowed = isolated ? context.evidenceWriteRoot && /^docs\/(?:verification|evidence)\/[a-z0-9][a-z0-9-]{0,62}[a-z0-9]\/$/.test(context.evidenceWriteRoot)
    && (use === 'evidence-write' ? value === context.evidenceWriteRoot
      : value.startsWith(context.evidenceWriteRoot) && !protectedPath(value.slice(context.evidenceWriteRoot.length)))
    : !protectedPath(value);
  if (!allowed || !context.pathAllowed(value, use))
    return { code: 'permission', field, message: `路径 ${JSON.stringify(value)} 不在可核验的项目范围内。` };
}

function checkPaths(value: unknown, field: string, context: ExecutionContractValidationContext,
  use: ExecutionContractPathUse): Invalid | { ok: true; paths: string[] } {
  if (!list(value, 24)) return invalid('shape', field, '请填写字面项目相对路径；目录保留末尾斜杠。');
  const paths: string[] = [];
  for (const [index, path] of value.entries()) {
    const entry = field + '[' + index + ']';
    const issue = executionContractPathIssue(path, entry, context, use);
    if (issue) return { ok: false, issues: [issue] };
    const checkedPath = path as string; // The path validator above requires a canonical string.
    if (paths.some(prior => overlaps(prior, checkedPath)))
      return invalid('conflict', entry, `路径 ${JSON.stringify(checkedPath)} 与同一列表已有路径重叠。`);
    paths.push(checkedPath);
  }
  return { ok: true, paths };
}

function readRoles(raw: readonly unknown[], context: ExecutionContractValidationContext): Invalid | { ok: true; roles: DurableExecutionContractRole[] } {
  const roles: DurableExecutionContractRole[] = [];
  for (const [index, row] of raw.entries()) {
    const field = 'roles[' + index + ']';
    if (!record(row) || !fields(row, ['id', 'duty', 'writePaths']) || !stableId(row.id) || !literal(row.duty, 1024))
      return invalid('shape', field, '每个 Worker 须声明一个稳定 ID、职责和 writePaths。');
    const id = row.id;
    if (isReservedExecutionContractWorkerId(id) || context.reservedRoleIds?.has(id))
      return invalid('permission', field + '.id', '内置、历史和应用保留 ID 不可在项目中注册为 Worker。');
    if (roles.some(role => role.id === id)) return invalid('conflict', field + '.id', 'Worker ID 必须唯一。');
    const collector = id === DEFAULT_EVIDENCE_COLLECTOR;
    const paths = checkPaths(row.writePaths, field + '.writePaths', context, collector ? 'evidence-write' : 'production-write');
    if (!paths.ok) return paths;
    if (paths.paths.some(path => roles.some(role => role.writePaths.some(root => overlaps(root, path)))))
      return invalid('conflict', field + '.writePaths', '一个路径只能有一个获批属主。');
    roles.push({ id, duty: row.duty, writePaths: paths.paths });
  }
  return { ok: true, roles };
}

function readWorkItems(raw: readonly unknown[], roles: readonly DurableExecutionContractRole[], context: ExecutionContractValidationContext):
  Invalid | { ok: true; workItems: DurableExecutionContractWorkItem[] } {
  const workItems = new Map<string, DurableExecutionContractWorkItem>();
  for (const [index, row] of raw.entries()) {
    const field = 'workItems[' + index + ']';
    if (!record(row) || !fields(row, ['id', 'roleId', 'paths', 'dependsOn']) || !stableId(row.id)
      || !stableId(row.roleId) || !literalList(row.dependsOn, 64, 64, true) || !row.dependsOn.every(stableId))
      return invalid('shape', field, '工作项须声明稳定 ID、Worker、精确路径及 dependsOn。');
    const role = roles.find(role => role.id === row.roleId);
    if (!role || role.id === DEFAULT_EVIDENCE_COLLECTOR)
      return invalid('permission', field + '.roleId', '生产工作项须由已声明的实施 Worker 负责。');
    if (workItems.has(row.id)) return invalid('conflict', field + '.id', '工作项 ID 必须唯一。');
    const paths = checkPaths(row.paths, field + '.paths', context, 'production-write');
    if (!paths.ok) return paths;
    const outside = paths.paths.findIndex(path => !role.writePaths.some(root => covers(root, path)));
    if (outside !== -1) return invalid('permission', field + '.paths[' + outside + ']', `路径 ${paths.paths[outside]} 超出 ${role.id} 的写域。`);
    workItems.set(row.id, { id: row.id, roleId: role.id, paths: paths.paths, dependsOn: [...row.dependsOn] });
  }

  const items = [...workItems.values()];
  const unusedRole = roles.findIndex(role => role.id !== DEFAULT_EVIDENCE_COLLECTOR && role.writePaths.some(root =>
    !items.some(item => item.roleId === role.id && item.paths.some(path => covers(root, path)))));
  if (unusedRole !== -1)
    return invalid('permission', 'roles[' + unusedRole + '].writePaths', '每个实施写域须对应同属主的批准工作项。');
  for (const [index, item] of items.entries()) {
    if (item.dependsOn.some(parent => !workItems.has(parent) || parent === item.id))
      return invalid('dependency', 'workItems[' + index + '].dependsOn', '依赖须指向同一契约中的其他工作项。');
  }
  const ancestors = new Map<string, Set<string>>();
  const visiting = new Set<string>();
  function dependencies(id: string): Set<string> | undefined {
    if (visiting.has(id)) return;
    if (ancestors.has(id)) return ancestors.get(id);
    visiting.add(id);
    const all = new Set<string>();
    for (const parent of workItems.get(id)!.dependsOn) {
      const inherited = dependencies(parent);
      if (!inherited) return;
      all.add(parent);
      for (const ancestor of inherited) all.add(ancestor);
    }
    visiting.delete(id);
    ancestors.set(id, all);
    return all;
  }
  for (const [index, item] of items.entries()) {
    if (!dependencies(item.id)) return invalid('dependency', 'workItems[' + index + '].dependsOn', '工作项依赖不能形成循环。');
  }
  for (const [index, item] of items.entries()) {
    for (const earlier of items.slice(0, index)) {
      const ordered = ancestors.get(item.id)!.has(earlier.id) || ancestors.get(earlier.id)!.has(item.id);
      if (item.paths.some(path => earlier.paths.some(prior => overlaps(prior, path)
        && (prior !== path && !covers(prior, path) && !covers(path, prior) || !ordered))))
        return invalid('conflict', 'workItems[' + index + '].paths', `工作项与 ${earlier.id} 存在冲突写域；可并行的工作项写域必须互斥。`);
    }
  }
  return { ok: true, workItems: items };
}

type Acceptance = DurableExecutionContractAcceptance;
const evidenceContracts = {
  'module-inspection': { source: 'candidate-file', evidence: ['file'], deferred: false },
  'module-shell': { source: 'task-command', evidence: ['command-receipt'], deferred: false },
  'governed-commit': { source: 'candidate-commit', evidence: ['git-commit'], deferred: false },
  'external-execution': { source: 'external-session', evidence: ['execution-session'], deferred: true },
  'approved-build': { source: 'task-command', evidence: ['command-receipt', 'file'], deferred: true },
} as const satisfies Record<Acceptance['capability'], {
  source: Acceptance['source']; evidence: readonly Acceptance['evidence'][number][]; deferred: boolean;
}>;
const knownCapability = (value: unknown): value is Acceptance['capability'] => typeof value === 'string' && Object.hasOwn(evidenceContracts, value);

function readAcceptance(raw: readonly unknown[], workItems: readonly DurableExecutionContractWorkItem[],
  roles: readonly DurableExecutionContractRole[], context: ExecutionContractValidationContext):
  Invalid | { ok: true; acceptance: Acceptance[] } {
  const acceptance: Acceptance[] = [];
  const claims = new Set<string>();
  const collector = roles.some(role => role.id === DEFAULT_EVIDENCE_COLLECTOR);
  for (const [index, row] of raw.entries()) {
    const field = 'acceptance[' + index + ']';
    if (record(row) && Object.hasOwn(row, 'command'))
      return invalid('permission', field + '.command', '验收契约填写行为、执行能力和证据。实际命令由受派角色在应用审批下选择。');
    if (!record(row) || !fields(row, ['id', 'behavior', 'stage', 'capability', 'evidence', 'source'], ['workItemId', 'paths'])
      || !literal(row.id, 24) || normalizeAcId(row.id) !== row.id || !literal(row.behavior, 256) || (row.stage !== 'A11' && row.stage !== 'A12b'))
      return invalid('shape', field, '验收项须声明规范编号、阶段和不超过 256 字符的实际行为。');
    if (!knownCapability(row.capability))
      return invalid('availability', field + '.capability', '该验收能力未登记。');
    const rule = evidenceContracts[row.capability];
    const available = context.capabilities.status.filter(entry => entry.capability === row.capability);
    if (available.length !== 1 || !(available[0]!.status === 'available' || rule.deferred && available[0]!.status === 'candidate-pending'))
      return invalid('availability', field + '.capability', '当前应用能力快照不能核验此证据。');
    const evidence = row.evidence;
    if (row.source !== rule.source || !Array.isArray(evidence) || evidence.length !== rule.evidence.length
      || !rule.evidence.every(kind => evidence.includes(kind)))
      return invalid('shape', field + '.evidence', '来源和所需证据类型须与所选能力一致。');
    const namedWorkItem = Object.hasOwn(row, 'workItemId');
    const item = namedWorkItem ? workItems.find(item => item.id === row.workItemId) : undefined;
    if (row.stage === 'A11' && (!item || rule.deferred || Object.hasOwn(row, 'paths'))
      || row.stage === 'A12b' && namedWorkItem && (!item || rule.source !== 'candidate-file'))
      return invalid('shape', field + (row.stage === 'A11' && Object.hasOwn(row, 'paths') ? '.paths' : '.workItemId'),
        'A11 使用已批准工作项写域和实施能力。最终核对仅在检查候选文件时可引用该文件所属工作项。');
    const build = row.capability === 'approved-build';
    if (build && !collector) return invalid('permission', field + '.capability', '构建产物须有合同中声明的隔离取证 Worker。');
    const pathRequired = row.stage === 'A12b' && (row.capability === 'module-inspection' || build);
    const checked = Object.hasOwn(row, 'paths') || pathRequired
      ? checkPaths(row.paths, field + '.paths', context, build ? 'build-artifact' : 'candidate-file') : undefined;
    if (checked && !checked.ok) return checked;
    if (item && row.stage === 'A12b' && !checked?.paths.every(path => item.paths.some(root => covers(root, path))))
      return invalid('permission', field + '.paths', '候选文件须位于所引用已审批工作项的写域。');
    const requirement: Acceptance = { id: row.id, behavior: row.behavior, stage: row.stage, capability: row.capability,
      source: rule.source, evidence: [...evidence], ...(item ? { workItemId: item.id } : {}), ...(checked ? { paths: checked.paths } : {}) };
    const subject = stableJson([requirement.id, requirement.stage, requirement.capability, requirement.behavior, requirement.workItemId ?? null]);
    if (claims.has(subject)) return invalid('conflict', field, '同一验收编号、阶段、能力与业务行为不得重复。');
    claims.add(subject);
    acceptance.push(requirement);
  }
  if (!acceptance.some(row => row.stage === 'A12b')) return invalid('shape', 'acceptance',
    context.mode === 'direct-two-roles' ? '契约须含最终候选核对项。' : '契约须含独立验收项。');
  return { ok: true, acceptance };
}

function readReviewPolicy(input: Record<string, unknown>, objectives: readonly string[]): Invalid | {
  ok: true; reviewRisk: DurableExecutionContractReviewRisk; reviewMode: DurableExecutionContractReviewMode;
} {
  const risk = input.reviewRisk;
  if (!Object.hasOwn(input, 'reviewRisk') || !record(risk)
    || !fields(risk, ['payment', 'access', 'migration', 'requested', 'basis'])
    || typeof risk.payment !== 'boolean' || typeof risk.access !== 'boolean'
    || typeof risk.migration !== 'boolean' || typeof risk.requested !== 'boolean')
    return invalid('shape', 'reviewRisk', '请用布尔值逐项说明支付结算、访问权限变更、已有数据迁移和客户点名复核，并填写依据。');
  if (!literal(risk.basis, 2048))
    return invalid('shape', 'reviewRisk.basis', '请用不超过 2048 字符的一行文字说明本次判定依据。');
  if (!Object.hasOwn(input, 'reviewMode') || (input.reviewMode !== 'execution' && input.reviewMode !== 'independent'))
    return invalid('shape', 'reviewMode', '请明确填写 execution 或 independent。');
  const { payment, access, migration, requested, basis } = risk;
  const joint = objectives.some(text => text.startsWith('joint/'));
  const reviewMode = joint || payment || access || migration || requested ? 'independent' : 'execution';
  if (input.reviewMode !== reviewMode)
    return invalid('conflict', 'reviewMode', joint ? '联合声明要求整单独立复核。' : '复核方式与风险判定不符，应为 ' + reviewMode + '。');
  if (reviewMode === 'execution' && Object.hasOwn(input, 'reviewTeams'))
    return invalid('conflict', 'reviewTeams', '执行核对全部验收项，请删除 reviewTeams。');
  return { ok: true, reviewRisk: { payment, access, migration, requested, basis }, reviewMode };
}

function readReviewTeams(raw: unknown, roles: readonly DurableExecutionContractRole[], acceptance: readonly Acceptance[],
  context: ExecutionContractValidationContext): Invalid | { ok: true; teams: DurableExecutionContractReviewTeam[] } {
  if (!list(raw, 4)) return invalid('shape', 'reviewTeams', '直交契约须明确列出 1 至 4 个验收组。');
  const criteria = new Set(acceptance.map(row => row.id));
  const assigned = new Set<string>();
  const teams: DurableExecutionContractReviewTeam[] = [];
  for (const [index, row] of raw.entries()) {
    const field = 'reviewTeams[' + index + ']';
    if (!record(row) || !fields(row, ['id', 'duty', 'criterionIds']) || !stableId(row.id) || !literal(row.duty, 1024))
      return invalid('shape', field, '验收组仅填写稳定 ID、职责和验收编号列表。');
    const id = row.id;
    if (isReservedExecutionContractWorkerId(id) || id === DEFAULT_EVIDENCE_COLLECTOR || context.reservedRoleIds?.has(id)
      || roles.some(role => role.id === id))
      return invalid('permission', field + '.id', '验收组不可使用实施、取证或保留角色编号。');
    if (teams.some(team => team.id === id)) return invalid('conflict', field + '.id', '验收组编号必须唯一。');
    if (!literalList(row.criterionIds, 96, 24))
      return invalid('shape', field + '.criterionIds', '每组须列出不重复的验收编号，不能为空。');
    for (const criterion of row.criterionIds) {
      if (!criteria.has(criterion)) return invalid('dependency', field + '.criterionIds', '验收编号未在契约中声明。');
      if (assigned.has(criterion)) return invalid('conflict', field + '.criterionIds', '同一验收编号只能交给一个组。');
      assigned.add(criterion);
    }
    teams.push({ id, duty: row.duty, criterionIds: [...row.criterionIds] });
  }
  if (assigned.size !== criteria.size) return invalid('dependency', 'reviewTeams', '全部验收项（含自测）都须分配验收组。');
  return { ok: true, teams };
}

export function parseExecutionContract(input: unknown, context: ExecutionContractValidationContext): ExecutionContractParseResult {
  const authority = record(input) && ['approval', 'decision', 'projectRoot', 'instanceId', 'generation', 'requirement', 'originalRequirement']
    .find(key => Object.hasOwn(input, key));
  if (authority) return invalid('permission', authority, '实例、原文、代次和批准由宿主绑定。');
  const grouped = context.mode === 'direct-delivery';
  const twoRoles = context.mode === 'direct-two-roles';
  if (context.mode !== undefined && !grouped && !twoRoles) return invalid('shape', 'mode', '未知的契约解析模式。');
  if (!record(input) || !fields(input, ['schemaVersion', 'objectives', 'outOfScope', 'roles', 'workItems', 'acceptance'],
    twoRoles ? ['reviewRisk', 'reviewMode', 'reviewTeams'] : grouped ? ['reviewTeams'] : []) || input.schemaVersion !== 1)
    return invalid('shape', 'schemaVersion', '仅接收 schemaVersion 1 与声明的业务字段。实例、原文和批准由宿主绑定。');
  if (!literalList(input.objectives, 32, 2048)) return invalid('shape', 'objectives', '须填写明确的目标。');
  const policy = twoRoles ? readReviewPolicy(input, input.objectives) : undefined;
  if (policy && !policy.ok) return policy;
  const needsTeams = grouped || policy?.reviewMode === 'independent';
  if (needsTeams && !Object.hasOwn(input, 'reviewTeams')) return invalid('shape', 'reviewTeams', '独立复核须提供验收分组。');
  if (!literalList(input.outOfScope, 32, 2048, true)) return invalid('shape', 'outOfScope', '须明确声明不在范围内的项，可为空数组。');
  if (!list(input.roles, 32)) return invalid('shape', 'roles', '须填写 Worker 列表。');
  if (!list(input.workItems, 64)) return invalid('shape', 'workItems', '须填写实施工作项。');
  if (!list(input.acceptance, 96)) return invalid('shape', 'acceptance', '须填写验收项。');
  const roles = readRoles(input.roles, context);
  if (!roles.ok) return roles;
  const items = readWorkItems(input.workItems, roles.roles, context);
  if (!items.ok) return items;
  const acceptance = readAcceptance(input.acceptance, items.workItems, roles.roles, context);
  if (!acceptance.ok) return acceptance;
  if ((grouped || twoRoles) && new Set(acceptance.acceptance.map(row => row.id)).size !== acceptance.acceptance.length)
    return invalid('conflict', 'acceptance', '直交验收编号必须唯一。');
  const review = needsTeams ? readReviewTeams(input.reviewTeams, roles.roles, acceptance.acceptance, context) : undefined;
  if (review && !review.ok) return review;
  const contract: DurableExecutionContract = { schemaVersion: 1, objectives: [...input.objectives], outOfScope: [...input.outOfScope],
    roles: roles.roles, workItems: items.workItems, acceptance: acceptance.acceptance,
    ...(policy && { reviewRisk: policy.reviewRisk, reviewMode: policy.reviewMode }), ...(review && { reviewTeams: review.teams }) };
  return { ok: true, contract, sha256: digest(stableJson(contract)) };
}

export function deriveRoleDocuments(role: DurableExecutionContractRole): DurableExecutionContractDerivation['roles'][number] {
  const purpose = role.id === DEFAULT_EVIDENCE_COLLECTOR ? '获批取证写域' : '获批实施写域';
  const entries = role.writePaths.map(path => ({ kind: path.endsWith('/') ? 'directory' : 'file', path, purpose }));
  const table = entries.map(({ kind, path }) => `| ${kind === 'directory' ? '目录' : '单文件'} | \`${path}\` | ${purpose} |`).join('\n');
  const duty = role.duty.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const heading = '# ' + role.id + '\n\n';
  const files = [
    ['role-card.md', heading + '## 工作立场\n\n负责维护当前工单所列业务。核对依赖和原有设计，并以可复查的结果正式回交。\n\n'
      + '## 已批准职责\n\n> ' + duty + '\n\n以 [角色边界](boundary.md) 和当前应用签发工单交集为写入范围。命令、派工与验收权限均由实际应用门禁校验。\n'],
    ['boundary.md', heading + '## Section 1: 可修改文件与目录\n\n| 类型 | 可操作路径 | 用途 |\n| --- | --- | --- |\n' + table + '\n'],
    ['boundary.yaml', stringifyYaml({ role: role.id, entries }, { lineWidth: 0 })],
  ] as const;
  return { roleId: role.id, documents: files.map(([name, content]) => ({ path: `角色卡/${role.id}/${name}`, content, sha256: digest(content) })) };
}

/** Deterministic preview. The result does not create a role or grant access. */
export function deriveExecutionContract(contract: DurableExecutionContract): DurableExecutionContractDerivation {
  const workItems = contract.workItems.map(item => ({ ...item, moduleId: item.id }));
  const roster = contract.roles.map(role => ({ roleId: role.id, moduleIds: workItems.filter(item => item.roleId === role.id).map(item => item.moduleId),
    mode: role.id === DEFAULT_EVIDENCE_COLLECTOR ? 'evidence' as const : 'implementation' as const }));
  const roles = contract.roles.map(deriveRoleDocuments);
  return { contractSha256: digest(stableJson(contract)), roster, writeSets: contract.roles.map(role => ({ roleId: role.id, paths: role.writePaths })),
    workItems, acceptance: contract.acceptance, roles };
}
