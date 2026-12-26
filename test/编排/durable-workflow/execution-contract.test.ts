import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBoundarySection1 } from '../../../src/common/门禁引擎/boundary-parse.ts';
import { parseBoundaryYaml } from '../../../src/common/门禁引擎/boundary-yaml.ts';
import { DURABLE_EVIDENCE_AUDIT_CAPABILITIES } from '../../../src/model/durable-workflow.ts';
import { digest, stableJson } from '../../../src/provider/durable-workflow/public.ts';
import { deriveExecutionContract, parseExecutionContract, type ExecutionContractIssue,
  type ExecutionContractValidationContext } from '../../../src/service/durable-workflow/execution-contract.ts';

const root = 'docs/verification/project-work/';
const fixture = () => ({
  schemaVersion: 1,
  objectives: ['生成按条目核对的本地报表。'],
  outOfScope: ['不做远端发布。'],
  roles: [
    { id: 'report-core', duty: '维护报表转换器。', writePaths: ['src/core/'] },
    { id: 'report-format', duty: '<固定格式>输出。', writePaths: ['src/output.ts'] },
  ],
  workItems: [
    { id: 'convert-report', roleId: 'report-core', paths: ['src/core/convert.ts'], dependsOn: [] as string[] },
    { id: 'format-report', roleId: 'report-format', paths: ['src/output.ts'], dependsOn: [] as string[] },
  ],
  acceptance: [
    { id: 'AC-1', behavior: '同一输入得到相同转换结果。', stage: 'A11', capability: 'module-shell',
      source: 'task-command', evidence: ['command-receipt'], workItemId: 'convert-report' },
    { id: 'AC-2', behavior: '候选中的格式公开入口包含输出约定。', stage: 'A12b', capability: 'module-inspection',
      source: 'candidate-file', evidence: ['file'], paths: ['src/output.ts'] },
  ],
});
const context: ExecutionContractValidationContext = {
  capabilities: { stage: 'A12a', status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => capability === 'approved-build'
    ? { capability, status: 'unavailable', reason: '当前入口无实际构建取证能力' } : { capability, status: 'available' }) },
  pathAllowed(path) { return !path.startsWith('src/link/'); },
  evidenceWriteRoot: root,
  reservedRoleIds: new Set(['reserved-worker']),
};
function rejected(value: unknown, code: ExecutionContractIssue['code'], field: string, options = context) {
  const result = parseExecutionContract(value, options);
  assert.equal(result.ok, false, JSON.stringify(result));
  if (result.ok) throw new Error('Invalid execution contract was accepted');
  assert.equal(result.issues[0]?.code, code);
  assert.equal(result.issues[0]?.field, field);
}

test('execution contract derives exact file/directory grants in both real boundary readers', () => {
  const payload = fixture();
  const result = parseExecutionContract(payload, context);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.sha256, digest(stableJson(payload)));
  const changedKeyOrder = Object.fromEntries(Object.entries(payload).reverse());
  assert.deepEqual(parseExecutionContract(changedKeyOrder, context), result);
  const rerun = parseExecutionContract(JSON.parse(JSON.stringify(payload)), context);
  assert.ok(rerun.ok);
  const generated = deriveExecutionContract(result.contract);
  assert.deepEqual(deriveExecutionContract(rerun.contract), generated);
  assert.equal(generated.contractSha256, result.sha256);
  assert.deepEqual(generated.roster, [
    { roleId: 'report-core', moduleIds: ['convert-report'], mode: 'implementation' },
    { roleId: 'report-format', moduleIds: ['format-report'], mode: 'implementation' },
  ]);
  assert.deepEqual(generated.workItems.map(row => [row.id, row.moduleId, row.roleId, row.paths, row.dependsOn]),
    [['convert-report', 'convert-report', 'report-core', ['src/core/convert.ts'], []],
      ['format-report', 'format-report', 'report-format', ['src/output.ts'], []]]);
  assert.deepEqual(generated.writeSets, [{ roleId: 'report-core', paths: ['src/core/'] }, { roleId: 'report-format', paths: ['src/output.ts'] }]);
  for (const role of generated.roles) {
    assert.deepEqual(role.documents.map(doc => doc.path), ['role-card.md', 'boundary.md', 'boundary.yaml'].map(name => '角色卡/' + role.roleId + '/' + name));
    const [card, markdown, yaml] = role.documents;
    for (const item of role.documents) assert.equal(item.sha256, digest(item.content));
    assert.match(card!.content, /当前应用签发工单交集/);
    const fromMarkdown = parseBoundarySection1(markdown!.content, 'project');
    assert.deepEqual(fromMarkdown, parseBoundaryYaml(yaml!.content));
    assert.equal(fromMarkdown[0]?.kind, role.roleId === 'report-core' ? 'directory' : 'file');
    assert.equal(fromMarkdown[0]?.path, role.roleId === 'report-core' ? 'src/core' : 'src/output.ts');
  }
  assert.match(generated.roles[1]!.documents[0]!.content, /&lt;固定格式&gt;/);
  payload.roles[0]!.duty = '修改后的职责。';
  assert.equal(result.contract.roles[0]?.duty, '维护报表转换器。');
  const changed = parseExecutionContract(payload, context);
  assert.ok(changed.ok);
  assert.notEqual(changed.sha256, result.sha256);
  assert.notEqual(deriveExecutionContract(changed.contract).roles[0]?.documents[0]?.sha256, generated.roles[0]?.documents[0]?.sha256);
});

const direct: ExecutionContractValidationContext = { ...context, mode: 'direct-delivery' };
const team = (id: string, ...criterionIds: string[]) => ({ id, duty: '核对报表。', criterionIds });

const twoRoles: ExecutionContractValidationContext = { ...context, mode: 'direct-two-roles' };
const ordinary = () => ({ ...fixture(), reviewMode: 'execution', reviewRisk: {
  payment: false, access: false, migration: false, requested: false, basis: '仅本地生成报表，客户未要求另行复核。',
} });

test('two-role contract binds the exact risks, reason, mode and criteria without granting a review team', () => {
  const raw = ordinary();
  const result = parseExecutionContract(raw, twoRoles);
  assert.ok(result.ok);
  assert.deepEqual(result.contract, raw);
  assert.equal(Object.hasOwn(result.contract, 'reviewTeams'), false);
  assert.equal(result.sha256, digest(stableJson(raw)));
  assert.deepEqual(parseExecutionContract(JSON.parse(JSON.stringify(raw)), twoRoles), result);
  const generated = deriveExecutionContract(result.contract);
  assert.equal(generated.contractSha256, result.sha256);
  assert.deepEqual(generated.roster.map(role => role.roleId), raw.roles.map(role => role.id));
  assert.deepEqual(generated.acceptance, raw.acceptance);
  for (const updated of [
    { ...raw, reviewRisk: { ...raw.reviewRisk, basis: '仅本地格式转换。' } },
    { ...raw, acceptance: raw.acceptance.map(row => ({ ...row, behavior: '另一个行为' })) },
  ]) {
    const changed = parseExecutionContract(updated, twoRoles);
    assert.ok(changed.ok);
    assert.notEqual(changed.sha256, result.sha256);
  }
  raw.reviewRisk.payment = true;
  assert.equal(result.contract.reviewRisk?.payment, false);
});

test('fixed protocol rejects incomplete, coerced and downgraded two-role plans', () => {
  const raw = ordinary();
  rejected(raw, 'shape', 'schemaVersion');
  rejected(raw, 'shape', 'schemaVersion', direct);
  rejected(fixture(), 'shape', 'reviewRisk', twoRoles);
  rejected({ ...fixture(), reviewTeams: [team('review-all', 'AC-1', 'AC-2')] }, 'shape', 'reviewRisk', twoRoles);
  rejected({ ...fixture(), reviewRisk: raw.reviewRisk }, 'shape', 'reviewMode', twoRoles);
  rejected({ ...raw, mode: 'direct-delivery' }, 'shape', 'schemaVersion', twoRoles);
  rejected({ ...raw, reviewMode: 'independent' }, 'conflict', 'reviewMode', twoRoles);
  rejected({ ...raw, reviewMode: 'worker' }, 'shape', 'reviewMode', twoRoles);
  for (const key of Object.keys(raw.reviewRisk)) {
    const partial = Object.fromEntries(Object.entries(raw.reviewRisk).filter(([name]) => name !== key));
    rejected({ ...raw, reviewRisk: partial }, 'shape', 'reviewRisk', twoRoles);
  }
  for (const basis of ['', ' ', '\n', 'a'.repeat(2049), false]) {
    rejected({ ...raw, reviewRisk: { ...raw.reviewRisk, basis } }, 'shape', 'reviewRisk.basis', twoRoles);
  }
  for (const bad of [null, [], { approval: true }, { migration: 0 }, { requested: 'false' }, { access: undefined }, { payment: 1 }])
    rejected({ ...raw, reviewRisk: bad && !Array.isArray(bad) ? { ...raw.reviewRisk, ...bad } : bad }, 'shape', 'reviewRisk', twoRoles);
  for (const reviewTeams of [undefined, [], [team('review-all', 'AC-1', 'AC-2')]])
    rejected({ ...raw, reviewTeams }, 'conflict', 'reviewTeams', twoRoles);
  raw.acceptance[1]!.id = 'AC-1';
  rejected(raw, 'conflict', 'acceptance', twoRoles);
});

test('each risk and a joint declaration require independent coverage of every item including self-tests', () => {
  const raw = ordinary();
  const reviewTeams = [team('review-all', 'AC-1', 'AC-2')];
  const variants = ['payment', 'access', 'migration', 'requested'].map(key =>
    ({ ...raw, reviewRisk: { ...raw.reviewRisk, [key]: true, basis: '必须整单复核。' } }));
  // The host validates the actual declaration and source authorization separately.
  variants.push({ ...raw, objectives: [...raw.objectives, 'joint/v1 example'] });
  const digests = new Set<string>();
  for (const variant of variants) {
    rejected(variant, 'conflict', 'reviewMode', twoRoles);
    const required = { ...variant, reviewMode: 'independent' };
    rejected(required, 'shape', 'reviewTeams', twoRoles);
    rejected({ ...required, reviewTeams: [team('review-final', 'AC-2')] }, 'dependency', 'reviewTeams', twoRoles);
    const grouped = { ...required, reviewTeams };
    rejected(grouped, 'shape', 'schemaVersion', direct);
    const result = parseExecutionContract(grouped, twoRoles);
    assert.ok(result.ok);
    assert.deepEqual(result.contract, grouped);
    assert.equal(result.sha256, digest(stableJson(grouped)));
    digests.add(result.sha256);
  }
  assert.equal(digests.size, variants.length);
});

test('only the host opts into required review teams, preserving the original six-field digest', () => {
  const original = fixture();
  const legacy = parseExecutionContract(original, context);
  assert.ok(legacy.ok);
  assert.equal(legacy.sha256, 'ae446870b28ab752159fd20e0310eeb42a4137ef2f2d41f2e189612559b42bd9');
  assert.deepEqual(legacy.contract, original);
  const grouped = { ...original, reviewTeams: [team('review-all', 'AC-1', 'AC-2')] };
  rejected(grouped, 'shape', 'schemaVersion');
  rejected({ ...grouped, mode: 'direct-delivery' }, 'shape', 'schemaVersion');
  rejected(original, 'shape', 'reviewTeams', direct);
  const result = parseExecutionContract(grouped, direct);
  assert.ok(result.ok);
  assert.equal(result.sha256, digest(stableJson(grouped)));
  assert.notEqual(result.sha256, legacy.sha256);
  assert.deepEqual(deriveExecutionContract(result.contract), { ...deriveExecutionContract(legacy.contract), contractSha256: result.sha256 });
  grouped.reviewTeams[0]!.criterionIds.reverse();
  assert.deepEqual(result.contract.reviewTeams?.[0]?.criterionIds, ['AC-1', 'AC-2']);
  const reordered = parseExecutionContract(grouped, direct);
  assert.ok(reordered.ok);
  assert.notEqual(reordered.sha256, result.sha256);
});

test('one to four independent teams cover self-tests and integration criteria exactly once', () => {
  const draft = fixture();
  draft.acceptance.push(...['AC-3', 'AC-4'].map(id => ({ ...draft.acceptance[1]!, id })));
  const ids = draft.acceptance.map(row => row.id);
  for (const count of [1, 2, 3, 4]) {
    const reviewTeams = Array.from({ length: count }, (_, i) => team('review-' + i, ...ids.filter((_, j) => j % count === i)));
    const result = parseExecutionContract({ ...draft, reviewTeams }, direct);
    assert.ok(result.ok);
    assert.deepEqual(result.contract.reviewTeams, reviewTeams);
    assert.equal(deriveExecutionContract(result.contract).contractSha256, result.sha256);
  }
});

test('direct review rejects unknown, duplicate, omitted or ambiguous assignments and any extra authority', () => {
  const first = team('review-core', 'AC-1'), second = team('review-format', 'AC-2');
  const deny = (reviewTeams: unknown, code: ExecutionContractIssue['code'], field: string) =>
    rejected({ ...fixture(), reviewTeams }, code, field, direct);
  for (const value of [null, undefined, {}, [], Array(5).fill(first)]) deny(value, 'shape', 'reviewTeams');
  for (const row of [null, { ...first, duty: ' ' }, { ...first, duty: 'a'.repeat(1025) }, { ...first, id: 'BAD' },
    { ...first, writePaths: [] }, { ...first, permissions: ['write'] }, { ...first, roleId: 'report-core' }])
    deny([row, second], 'shape', 'reviewTeams[0]');
  for (const id of ['chief', 'convener', 'verifier', 'acceptance-evidence-collector', 'reserved-worker', 'report-core'])
    deny([{ ...first, id }, second], 'permission', 'reviewTeams[0].id');
  deny([first, { ...second, id: first.id }], 'conflict', 'reviewTeams[1].id');
  for (const criterionIds of [null, [], [1], ['AC-1', 'AC-1']])
    deny([{ ...first, criterionIds }, second], 'shape', 'reviewTeams[0].criterionIds');
  deny([first, team('review-all', 'AC-1', 'AC-2')], 'conflict', 'reviewTeams[1].criterionIds');
  deny([first, team('review-all', 'AC-3')], 'dependency', 'reviewTeams[1].criterionIds');
  deny([first], 'dependency', 'reviewTeams');
  deny([second], 'dependency', 'reviewTeams');
  const ambiguous = fixture();
  ambiguous.acceptance[1]!.id = 'AC-1';
  assert.ok(parseExecutionContract(ambiguous, context).ok);
  rejected({ ...ambiguous, reviewTeams: [first] }, 'conflict', 'acceptance', direct);
});

test('execution contract denies reserved roles, forged authority and unowned work', () => {
  rejected({ ...fixture(), schemaVersion: 2 }, 'shape', 'schemaVersion');
  rejected({ ...fixture(), approval: { source: 'customer' } }, 'permission', 'approval');
  for (const roleId of ['chief', 'planner', 'convener', 'orchestrator', 'verifier', 'su', 'liaison', 'product', 'rapporteur', 'nominator',
    'host', 'application', 'customer', 'delegated-chief', 'system', 'reserved-worker']) {
    const draft = fixture();
    draft.roles[0]!.id = roleId;
    rejected(draft, 'permission', 'roles[0].id');
  }
  const draft = fixture();
  draft.roles[1]!.id = draft.roles[0]!.id;
  rejected(draft, 'conflict', 'roles[1].id');
  const missing = fixture();
  missing.workItems[0]!.roleId = 'unknown-worker';
  rejected(missing, 'permission', 'workItems[0].roleId');
  const overwrite = fixture();
  overwrite.workItems[0]!.paths = ['src/output.ts'];
  rejected(overwrite, 'permission', 'workItems[0].paths[0]');
  const fileOnly = fixture();
  fileOnly.workItems[1]!.paths = ['src/output.ts/other'];
  rejected(fileOnly, 'permission', 'workItems[1].paths[0]');
  const unused = fixture();
  unused.roles[0]!.writePaths.push('src/unused-file.ts');
  rejected(unused, 'permission', 'roles[0].writePaths');
});

test('execution contract denies Windows aliases, escaping bytes and ancestor grants over governance', () => {
  for (const path of ['/absolute.ts', 'C:/absolute.ts', 'src\\different.ts', 'src/../outside.ts', 'src//duplicate.ts', 'src/*',
    'src/zero. ', 'src/LPT1.ts', 'src/a(b).ts', 'src/a or b.ts', 'src/link/escape.ts', 'docs/', 'docs/quality/review.md', 'src/.Git/config',
    '.gitignore', '角色卡/worker/boundary.md']) {
    const draft = fixture();
    draft.roles[0]!.writePaths = [path];
    rejected(draft, 'permission', 'roles[0].writePaths[0]');
  }
  const overlap = fixture();
  overlap.roles[1]!.writePaths = ['src/CORE/convert.ts'];
  rejected(overlap, 'conflict', 'roles[1].writePaths');
});

test('execution contract separates parallel scopes and recognizes transitive ordered work', () => {
  const draft = fixture();
  const first = draft.workItems[0]!;
  const second = { id: 'format-converted', roleId: first.roleId, paths: [first.paths[0]!], dependsOn: [] as string[] };
  draft.workItems.push(second);
  rejected(draft, 'conflict', 'workItems[2].paths');
  draft.workItems[1]!.dependsOn.push(first.id);
  second.dependsOn.push(draft.workItems[1]!.id);
  assert.ok(parseExecutionContract(draft, context).ok);
  first.dependsOn.push(second.id);
  rejected(draft, 'dependency', 'workItems[0].dependsOn');
  first.dependsOn.splice(0, 1, 'unlisted-item');
  rejected(draft, 'dependency', 'workItems[0].dependsOn');
});

test('execution contract ties every evidence claim to a registered capable source and never embeds shell argv', () => {
  const draft = fixture();
  const independent = draft.acceptance[1]!;
  const withAcceptance = (change: Record<string, unknown>) => ({ ...draft, acceptance: [draft.acceptance[0], { ...independent, ...change }] });
  rejected(withAcceptance({ command: ['node', '--test', 'src/exec.mjs'] }), 'permission', 'acceptance[1].command');
  rejected(withAcceptance({ capability: 'workspace-browser' }), 'availability', 'acceptance[1].capability');
  rejected(withAcceptance({ capability: 'approved-build', source: 'task-command', evidence: ['file', 'command-receipt'] }), 'availability', 'acceptance[1].capability');
  rejected(withAcceptance({ source: 'external-session' }), 'shape', 'acceptance[1].evidence');
  rejected(withAcceptance({ evidence: ['git-commit'] }), 'shape', 'acceptance[1].evidence');
  rejected(withAcceptance({ workItemId: 'convert-report' }), 'permission', 'acceptance[1].paths');
  assert.ok(parseExecutionContract(withAcceptance({ workItemId: 'format-report' }), context).ok);
  rejected(withAcceptance({ paths: ['src/'] }), 'permission', 'acceptance[1].paths[0]');
  rejected(withAcceptance({ behavior: '长'.repeat(257) }), 'shape', 'acceptance[1]');
  rejected({ ...draft, acceptance: [{ ...draft.acceptance[0], paths: ['src/core/convert.ts'] }, independent] }, 'shape', 'acceptance[0].paths');
  rejected({ ...draft, acceptance: [draft.acceptance[0], independent, { ...independent }] }, 'conflict', 'acceptance[2]');
  const differentBehavior = { ...independent, behavior: '同编号的另一项独立核对。' };
  assert.ok(parseExecutionContract({ ...draft, acceptance: [draft.acceptance[0], independent, differentBehavior] }, context).ok);
  rejected({ ...draft, acceptance: [draft.acceptance[0]] }, 'shape', 'acceptance');
});

test('execution contract allows a declared non-Git evidence Worker only within the host isolation root', () => {
  const draft = fixture();
  const role = { id: 'acceptance-evidence-collector', duty: '在获批写域存放取证产物。', writePaths: [root] };
  draft.roles.push(role);
  const checked = parseExecutionContract(draft, context);
  assert.ok(checked.ok, JSON.stringify(checked));
  const derived = deriveExecutionContract(checked.contract);
  assert.deepEqual(derived.roster.at(-1), { roleId: role.id, moduleIds: [], mode: 'evidence' });
  assert.deepEqual(derived.writeSets.at(-1), { roleId: role.id, paths: [root] });
  assert.deepEqual(parseBoundaryYaml(derived.roles.at(-1)!.documents[2]!.content),
    [{ root: 'project', kind: 'directory', path: root.slice(0, -1), purpose: '获批取证写域' }]);
  draft.workItems[0]!.roleId = role.id;
  rejected(draft, 'permission', 'workItems[0].roleId');
  draft.workItems[0]!.roleId = draft.roles[0]!.id;
  rejected(draft, 'permission', 'roles[2].writePaths[0]', { ...context, evidenceWriteRoot: 'docs/verification/other-flow/' });
  role.writePaths[0] = 'docs/verification/';
  rejected(draft, 'permission', 'roles[2].writePaths[0]');
});
