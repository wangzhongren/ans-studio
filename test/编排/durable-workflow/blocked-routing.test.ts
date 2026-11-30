import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { DURABLE_EVIDENCE_AUDIT_CAPABILITIES, DURABLE_VERIFICATION_CAPABILITIES } from '../../../src/model/durable-workflow.ts';
import { parseProjectModules, parseProjectRoster, PROJECT_MODULES_SCHEMA_EXAMPLE, PROJECT_ROSTER_SCHEMA_EXAMPLE } from '../../../src/common/编排/workflow-preconditions.ts';
import type { DurableCapabilityEvent, DurableResult, DurableTaskBinding, DurableVerificationCapabilitySnapshot } from '../../../src/model/durable-workflow.ts';
import type { ProjectConfig } from '../../../src/model/role.ts';
import { preflightDurableImplementationOwner } from '../../../src/pipeline/orchestration/run-role.ts';
import { DurableLedger, digest } from '../../../src/provider/durable-workflow/public.ts';
import { claimsHistoricalNodeTestScope, collectHistoricalNodeTestScope, commandCaseSourcesOverlap, historicalBundledNodeMajor, historicalNodeTestScope,
  implementationWorkOrder, implementationWorkOrderMatches, observedCommandCase, readVerificationPlan } from '../../../src/service/durable-workflow/blocked-routing.ts';
import { DurableWorkflowService, parseDefinition, verifyImplementationRetestInputs } from '../../../src/service/durable-workflow/public.ts';
import { blockedReplyEffect, fixture, git, pathAV8Source, pinPathAV8 } from './fixture.ts';

const current = () => true;
const standard = '---\nverificationRequirements:\n  - {id: AC-1, stage: A12b, capability: workspace-browser, evidence: [browser-input, browser-screenshot]}\n---\n'
  + '```ans-criteria\nschema: ans-criteria/v1\nflowId: tool\nversion: 1\nstatus: final\ncriteria:\n  - {id: AC-1, priority: P0, title: Use the actual page}\n```\n';
const refFor = (text = standard) => ({ path: 'docs/quality/tool-criteria-v1.md', sha256: digest(text) });

test('historical Node report wrappers preserve exact assertions and require explicit separate passed files', () => {
  const old = '独立运行模块自测，验证每次配置产生相同报告。';
  const signed = '以文件级 argv `node --test src/a.test.js src/b.test.js` 运行实际 Node 24 进程，exit 0，tests 5 / pass 5 / fail 0（分文件回执 R1 2/2、R2 3/3）；验证每次配置产生相同报告。';
  assert.deepEqual(historicalNodeTestScope(old, signed, 'collector'), [{ path: 'src/a.test.js', tests: 2, nodeMajor: '24' }, { path: 'src/b.test.js', tests: 3, nodeMajor: '24' }]);
  assert.deepEqual(historicalNodeTestScope(old, signed.replace('Node 24', 'Node'), 'collector'), [{ path: 'src/a.test.js', tests: 2 }, { path: 'src/b.test.js', tests: 3 }]);
  assert.equal(historicalBundledNodeMajor(undefined, '2026-11-28T00:00:00.000Z', '24'), false);
  for (const drift of [signed.replace('相同', '不同'), signed.replace('分文件回执 R1 2/2、R2 3/3', '回执 R1'),
    signed.replace('R2 3/3', 'R2 3/2'), signed.replace('R2 3/3', 'R1 3/3'), signed.replace('tests 5 / pass 5', 'tests 6 / pass 6'),
    signed.replace('src/b.test.js', 'src/a.test.js'), '责任 wrong-role：' + signed]) {
    assert.equal(historicalNodeTestScope(old, drift, 'collector'), undefined);
  }
});

test('unchanged explicit Node evidence still needs every signed file receipt at the signed count and major', () => {
  const signed = '以文件级 argv `node --test src/a.test.js src/b.test.js src/c.test.js` 运行实际 Node 24 进程，exit 0，tests 9 / pass 9 / fail 0（分文件回执 E2 2/2、E3 3/3、E4 4/4）；验证生成相同结果。';
  const scope = historicalNodeTestScope(signed, signed, 'collector');
  assert.ok(scope);
  const observed = new Map([
    ['src/a.test.js', { id: 'E2', tests: 2, nodeMajor: '24' }],
    ['src/b.test.js', { id: 'E3', tests: 3, nodeMajor: '24' }],
    ['src/c.test.js', { id: 'E4', tests: 4, nodeMajor: '24' }],
  ]);
  const verify = () => collectHistoricalNodeTestScope(scope, ({ path, tests, nodeMajor }) => {
    const receipt = observed.get(path);
    return receipt?.tests === tests && receipt.nodeMajor === nodeMajor ? receipt.id : undefined;
  });
  assert.deepEqual(verify(), ['E2', 'E3', 'E4']);
  observed.set('src/c.test.js', { id: 'E4', tests: 5, nodeMajor: '24' });
  assert.equal(verify(), undefined);
  observed.set('src/c.test.js', { id: 'E4', tests: 4, nodeMajor: '22' });
  assert.equal(verify(), undefined);
  observed.delete('src/c.test.js');
  assert.equal(verify(), undefined);
  const unsupported = signed.replace('exit 0', 'exit 1');
  assert.equal(claimsHistoricalNodeTestScope(unsupported), true);
  assert.equal(historicalNodeTestScope(unsupported, unsupported, 'collector'), undefined);
  assert.equal(claimsHistoricalNodeTestScope('独立运行模块自测，验证产生相同结果。'), false);
});

function unwrap<T>(result: DurableResult<T>): T {
  if (!result.ok) assert.fail(result.code + ': ' + result.message);
  return result.value;
}

function capabilities(browser: 'available' | 'candidate-pending' | 'unavailable'): DurableVerificationCapabilitySnapshot {
  return { stage: 'A12a', status: DURABLE_VERIFICATION_CAPABILITIES.map(capability => ({ capability,
    status: capability === 'workspace-browser' ? browser : 'available',
    ...(capability === 'workspace-browser' && browser !== 'available' ? { reason: 'Actual browser is temporarily unavailable.' } : {}) })) };
}

test('v8 opt-in preserves every signed requirement and separates evidence from declared availability', async () => {
  const yaml = await pathAV8Source();
  const definition = unwrap(parseDefinition(yaml));
  assert.equal(definition.version, 8);
  for (const step of ['open-standard', 'implement', 'assess']) assert.equal('blockedRouting' in definition.steps[step]!, true);
  assert.equal(parseDefinition(yaml.replace('blockedRouting: true', 'blockedRouting: false')).ok, false);
  const valid = (text: string) => readVerificationPlan(refFor(text), Buffer.from(text), 'tool', capabilities('candidate-pending'));
  const plan = unwrap(valid(standard));
  assert.equal(plan.requirements[0]?.stage, 'A12b');
  assert.equal(plan.capabilities.status.find(item => item.capability === 'workspace-browser')?.status, 'candidate-pending');
  for (const invalid of [ standard.replace('browser-input, ', ''), standard.replace('stage: A12b', 'stage: A11'),
    standard.replace('verificationRequirements', 'placeholder'), standard.replace('id: AC-1, stage:', 'id: AC-2, stage:'),
    standard.replace('workspace-browser, evidence: [browser-input, browser-screenshot]', 'module-shell, evidence: [command-receipt], command: [echo, passed]'),
  ]) assert.equal(valid(invalid).ok, false);
});

test('v11 admits the exact non-production evidence scope and refuses legacy or foreign ownership', async () => {
  const yaml = await readFile(new URL('../../../docs/workflows/path-a.yaml', import.meta.url), 'utf8');
  const definition = unwrap(parseDefinition(yaml));
  assert.equal(definition.version, 11);
  assert.equal(definition.schema, 2);
  assert.equal(unwrap(parseDefinition(yaml.replace('id: path-a', 'id: external-audit'))).version, 11);
  const role = 'acceptance-evidence-collector';
  const path = 'docs/verification/demo/';
  const module = (text: string) => text.replaceAll('core', 'acceptance-evidence')
    .replace('category: acceptance-evidence', 'category: evidence').replaceAll('src/', path);
  const roster = module(PROJECT_ROSTER_SCHEMA_EXAMPLE).replaceAll('implementer', role);
  assert.equal(parseProjectModules(module(PROJECT_MODULES_SCHEMA_EXAMPLE), 'demo', role).ok, true);
  assert.equal(parseProjectRoster(roster, 'demo', role).ok, true);
  for (const rejected of [roster, roster.replaceAll(path, 'docs/verification/foreign/'), roster.replaceAll(role, 'other-owner')]) {
    assert.equal(parseProjectRoster(rejected, 'demo', rejected === roster ? undefined : role).ok, false);
  }
  const auditStandard = standard.replace('workspace-browser, evidence: [browser-input, browser-screenshot]',
    'external-execution, behavior: Complete the signed scenario, source: external-session, evidence: [execution-session]');
  const snapshot = { stage: 'A12a' as const, status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => ({ capability,
    status: 'unavailable' as const, reason: 'No approved external executor.' })) };
  assert.equal(readVerificationPlan(refFor(standard), Buffer.from(standard), 'tool', snapshot, [], true).ok, false);
  assert.equal(readVerificationPlan(refFor(auditStandard), Buffer.from(auditStandard), 'tool', snapshot, [], true).ok, true);
});

test('historical standards preserve argv and new signing accepts distinct behaviors without argv', () => {
  const snapshot: DurableVerificationCapabilitySnapshot = { stage: 'A12a', status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => ({ capability, status: 'available' })) };
  const parse = (rows: readonly object[], mode: 'signed-history' | 'issue' = 'signed-history') => {
    const text = '---\nverificationRequirements:\n' + rows.map(row => '  - ' + JSON.stringify(row)).join('\n') + '\n---\n'
      + standard.slice(standard.indexOf('```ans-criteria'));
    return readVerificationPlan(refFor(text), Buffer.from(text), 'tool', snapshot, [{ id: 'core', roleId: 'owner', paths: ['src/'] }], true, mode);
  };
  const base = { id: 'AC-1', capability: 'module-shell', evidence: ['command-receipt'] };
  const first = ['node', '--test', 'src/core/', 'src/cli/'];
  const second = ['node', '--test', 'src/cli/', 'src/core/'];
  const audit = { ...base, stage: 'A12b', source: 'task-command', behavior: 'Actual test result', command: first };
  const module = { ...base, stage: 'A11', workItemId: 'core', command: first };
  assert.deepEqual(unwrap(parse([module, { ...module, command: second }, audit, { ...audit, command: second }]))
    .requirements.map(row => row.command), [first, second, first, second]);
  assert.equal(parse([{ ...module, command: undefined }, audit]).ok, true);
  for (const rows of [[audit, { ...audit, behavior: 'Different description, same command' }],
    [module, { ...module, command: undefined }, audit], [{ ...module, command: undefined }, module, audit],
    [audit, { ...audit, command: undefined }], [{ ...audit, workItemId: 'core' }],
    [{ ...module, workItemId: 'foreign' }, audit], [module], [{ ...audit, stage: 'A13' }],
    [{ ...audit, command: ['node', 'src/cli/main.js', '--seed', 'abc'] }]]) {
    assert.equal(parse(rows).ok, false);
  }
  const { command: _oldModuleCommand, ...moduleWithoutCommand } = module;
  const { command: _oldAuditCommand, ...auditWithoutCommand } = audit;
  const issued = unwrap(parse([moduleWithoutCommand, auditWithoutCommand, { ...auditWithoutCommand, behavior: 'Another case' }], 'issue'));
  assert.deepEqual(issued.requirements.map(row => [row.behavior, row.source]), [
    ['Use the actual page', 'task-command'], ['Actual test result', 'task-command'], ['Another case', 'task-command'],
  ]);
  assert.ok(issued.requirements.every(row => !Object.hasOwn(row, 'command')));
  const limit = '😀'.repeat(128);
  assert.equal(parse([{ ...auditWithoutCommand, behavior: limit }], 'issue').ok, true, 'use the existing UTF-16 length boundary');
  const overlong = parse([moduleWithoutCommand, { ...auditWithoutCommand, behavior: limit + 'a' },
    { ...auditWithoutCommand, behavior: limit + '😀' }], 'issue');
  assert.ok(!overlong.ok);
  assert.equal(overlong.code, 'verification-behavior-length');
  assert.match(overlong.message, /第 2 条 AC-1 A12b behavior 实长 257，上限 256/);
  assert.match(overlong.message, /第 3 条 AC-1 A12b behavior 实长 258，上限 256/);
  assert.ok(!overlong.message.includes(limit));
  const historicalFileStandard = unwrap(parse([moduleWithoutCommand, {
    id: 'AC-1', stage: 'A12b', capability: 'module-inspection', evidence: ['file'], source: 'candidate-file',
    behavior: 'Inspect signed output', paths: ['src/result.js'],
  }]));
  const instance = { ref: { projectId: 'project', instanceId: 'instance', definitionId: 'path-a', definitionVersion: 11,
    definitionDigest: digest('definition'), executor: 'workflow', activityContract: 1 } };
  const item = { id: 'core', roleId: 'owner', paths: ['src/'] };
  const task: DurableTaskBinding = { stage: 'A11', stageAttempt: 1, executionAttempt: 1, taskId: 'worker', roleId: 'owner', parentTaskId: 'operations' };
  const previousProjection = { ...historicalFileStandard, requirements: historicalFileStandard.requirements.map(row => {
    if (row.stage === 'A12b') return row;
    const { behavior: _inferred, source: _source, ...previous } = row;
    return previous;
  }) };
  const historicalOrder = implementationWorkOrder(instance, item, task, previousProjection);
  const rawOrder = JSON.stringify(historicalOrder);
  assert.notEqual(implementationWorkOrder(instance, item, task, historicalFileStandard).digest, historicalOrder.digest);
  assert.equal(implementationWorkOrderMatches(instance, item, task, historicalFileStandard, historicalOrder), true);
  assert.equal(JSON.stringify(historicalOrder), rawOrder);
  assert.equal(implementationWorkOrderMatches(instance, item, task, historicalFileStandard, { ...historicalOrder, digest: digest('wrong') }), false);
  const rejected = parse([module, auditWithoutCommand], 'issue');
  assert.match(rejected.ok ? '' : rejected.message, /AC-1 A11.*command/);
  const illegal = parse([{ ...audit, command: ['node', 'src/cli/main.js', '--seed', 'abc'] }]);
  assert.match(illegal.ok ? '' : illegal.message, /AC-1 A12b.*\["node","src\/cli\/main\.js","--seed","abc"\]/);
});

test('trusted Node output identifies actual cases, rejects fabricated successes, and separates disjoint inputs', async t => {
  const { project } = await fixture(t);
  const file = 'cases.test.mjs';
  const { NODE_TEST_CONTEXT: _testContext, ...env } = process.env;
  const name = 'reads src/core/index.js';
  const run = async (outputLine: string, reporter: 'spec' | 'tap') => {
    await writeFile(join(project, file), 'import test from "node:test";\n'
      + 'test("suite", async t => { await t.test(' + JSON.stringify(name) + ', () => { ' + outputLine + ' }); });\n'
      + 'test("skipped", { skip: true }, () => {});\n');
    const argv = ['node', '--test', file];
    const stdout = execFileSync(process.execPath, ['--test', '--test-reporter=' + reporter, file], { cwd: project, env, encoding: 'utf8' });
    return { argv, cwd: project, roleId: 'worker', turnId: 'turn', toolCallId: 'call', reviewedBy: 'operator',
      outcome: { exitCode: 0 }, writeAuditPassed: true,
      process: { started: true, transport: { kind: 'bundled-node' as const, executable: process.execPath, argv: argv.slice(1) } },
      output: { stdout, stderr: '', stdoutTruncated: false, stderrTruncated: false } };
  };
  for (const reporter of ['spec', 'tap'] as const) {
    const verified = await run('', reporter);
    assert.equal(observedCommandCase(verified, {}, name), true);
    assert.equal(observedCommandCase(verified, {}, 'skipped'), false);
    assert.equal(observedCommandCase({ ...verified, output: { ...verified.output, stdoutTruncated: true } }, {}, name), false);
    const invented = await run('console.log("✔ invented (0.9999ms)");', reporter);
    assert.equal(observedCommandCase(invented, {}, 'invented'), false);
    assert.equal(observedCommandCase(invented, {}, name), reporter === 'tap');
  }
  assert.equal(commandCaseSourcesOverlap(['node', '--test', 'a.test.mjs'], ['node', '--test', 'b.test.mjs']), false);
  assert.equal(commandCaseSourcesOverlap(['node', '--test', '--test-name-pattern', 'x', './a.test.mjs'], ['node', '--test', 'a.test.mjs']), true);
  assert.equal(commandCaseSourcesOverlap(['npm', 'test'], ['node', '--test', 'a.test.mjs']), true);
});

test('strict A11 Node inputs use all actual tracked module paths and read-only options', async t => {
  const { project } = await fixture(t);
  for (const file of ['test/race/first.test.mjs', 'test/race/second.test.mjs', 'elsewhere/other.test.mjs']) {
    await mkdir(join(project, file, '..'), { recursive: true });
    await writeFile(join(project, file), 'export {};\n');
  }
  git(project, 'add', '.');
  git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Tracked Node module tests');
  const candidate = git(project, 'rev-parse', 'HEAD');
  const prove = (...args: string[]) => verifyImplementationRetestInputs(project, candidate, ['test/race/'], ['node', ...args]);
  assert.equal((await prove('--test', '--test-name-pattern', 'signed group', 'test/race/first.test.mjs', 'test/race/second.test.mjs')).ok, true);
  assert.equal((await prove('--check', 'test/race/first.test.mjs')).ok, true);
  for (const args of [
    ['--test'],
    ['--test', 'test/race/first.test.mjs', 'elsewhere/other.test.mjs'],
    ['--test', '--', 'test/race/first.test.mjs', '../outside.mjs'],
    ['--test', 'test/race/first.test.mjs', 'test/race/not-tracked.test.mjs'],
    ['--test', join(project, 'test/race/first.test.mjs')],
    ['--test', '--test-reporter-destination=result.out', 'test/race/first.test.mjs'],
    ['--test', '--test-update-snapshots', 'test/race/first.test.mjs'],
  ]) assert.equal((await prove(...args)).ok, false, args.join(' '));
  assert.equal((await verifyImplementationRetestInputs(project, candidate, ['test/race/', 'elsewhere/'], ['node', '--test'])).ok, true);
});

test('A11 owner preflight proves the directory as well as its exact dry probe', async t => {
  const { project, directory } = await fixture(t);
  const roles: ProjectConfig['roles'] = {};
  async function role(id: string, entries: readonly { path: string; kind: string }[]) {
    const root = '角色卡/' + id;
    await mkdir(join(project, root), { recursive: true });
    const card = root + '/role-card.md';
    const boundary = root + '/boundary.yaml';
    await writeFile(join(project, card), '# Implementation owner\n');
    await writeFile(join(project, boundary), `role: ${id}\nentries:\n` + entries.map(entry =>
      `  - root: project\n    kind: ${entry.kind}\n    path: ${entry.path}\n    purpose: fixture task\n`).join(''));
    roles[id] = { card, boundary };
  }
  const probe = '__ans_write_preflight__';
  await role('directory-owner', [{ path: 'entry/', kind: 'directory' }, { path: 'manifest.json', kind: 'file' }]);
  await role('narrow-owner', [{ path: 'entry/' + probe, kind: 'file' }, { path: 'entry/narrow/', kind: 'directory' }]);
  const config: ProjectConfig = { projectRoot: project, skillRoot: project, governanceModel: 'trio', roles, builtInRoles: ['verifier'],
    governanceBoundary: { path: '', acceptance: { accepted: true, source: 'fixture customer approval' } } };
  const inspect = (roleId: string, ...paths: string[]) => preflightDurableImplementationOwner({ project: config, roleId, paths });
  await mkdir(join(project, 'entry'), { recursive: true });
  assert.deepEqual(await inspect('directory-owner', 'entry/', 'entry/new-module/', 'manifest.json'), { ok: true, value: true });
  await assert.rejects(lstat(join(project, 'entry', probe)), { code: 'ENOENT' });
  assert.equal((await inspect('narrow-owner', 'entry/' + probe)).ok, true);
  assert.equal((await inspect('narrow-owner', 'entry/')).ok, false);
  assert.equal((await inspect('verifier', 'entry/')).ok, false);
  for (const path of ['entry/../entry/', 'entry//', 'entry\\sub/', '../entry/', 'manifest-other.json']) {
    assert.equal((await inspect('directory-owner', path)).ok, false, path);
  }
  const unaccepted: ProjectConfig = { ...config, governanceBoundary: { path: '', acceptance: { accepted: false, source: 'fixture pending' } } };
  assert.equal((await preflightDurableImplementationOwner({ project: unaccepted, roleId: 'directory-owner', paths: ['entry/'] })).ok, false);
  await t.test('existing real-path gate rejects internal aliases and external junctions', async linkTest => {
    const outside = join(directory, 'outside');
    await mkdir(outside);
    await mkdir(join(project, 'actual'));
    try {
      await symlink(outside, join(project, 'entry/external'), 'junction');
      await symlink(join(project, 'actual'), join(project, 'entry/alias'), 'junction');
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      linkTest.skip('This Windows test host does not grant junction creation.');
      return;
    }
    assert.equal((await inspect('directory-owner', 'entry/external/')).ok, false);
    assert.equal((await inspect('directory-owner', 'entry/alias/')).ok, false);
  });
});

for (const reportStatus of ['completed', 'blocked'] as const) test(`known unavailable A12a parks a ${reportStatus} author report until actual capability proof`, async t => {
  const { project, definitions, dataDir, cleanup } = await fixture(t);
  await pinPathAV8(definitions);
  let service = new DurableWorkflowService(dataDir, process.cwd());
  cleanup.push(() => service.close());
  const definition = unwrap(await service.validateDefinition(project, 'path-a', { source: 'project' }));
  const text = 'Choose and verify the current actual page.';
  const activation = unwrap(await service.proposeWorkflowStart({ projectRoot: project, definitionId: definition.id, source: 'project',
    expectedDigest: definition.digest, reason: 'New fixture page', requirement: { inputId: 'test', turnId: 'start', text, digest: digest(text), runtime: 'claude' } }, current));
  unwrap(await service.decideWorkflowStart({ projectRoot: project, activationId: activation.activationId, requestId: activation.requestId, action: 'approve' }, current));
  const ref = unwrap(await service.startApprovedWorkflow(project, activation.activationId, current)).instanceRef!;
  const branch = 'ans/task/' + ref.instanceId;
  git(project, 'switch', '-c', branch);
  const oid = git(project, 'rev-parse', 'HEAD');
  const address = { stepId: 'open-standard', attempt: 1, flowId: 'tool' };
  const task: DurableTaskBinding = { taskId: 'current-verifier', roleId: 'verifier', stage: 'A12a', stageAttempt: 1,
    executionAttempt: 1, parentTaskId: ref.instanceId };
  const doc = refFor();
  service.close();
  const ledger = new DurableLedger(dataDir);
  const value = ledger.instance(ref.instanceId)!;
  Object.assign(value, { stepId: address.stepId, entry: 11, baseline: { branch, oid }, engine: 'healthy' });
  Object.assign(value.graph!, { flowId: 'tool', proofs: { appointed: 'appointment', 'team-plan': 'plan' } });
  value.graph!.tasks.push({ ...address, task, taskId: task.taskId, roleId: task.roleId, state: 'pending', baselineOid: oid,
    capability: 'independent-standard', dispatch: { actor: 'application', text }, reviewWritePath: doc.path, verificationCapabilities: capabilities('unavailable') });
  ledger.save(value);
  ledger.close();
  service = new DurableWorkflowService(dataDir, process.cwd());
  const model = unwrap(service.claimEffect(ref, { ...address, key: 'model:' + task.taskId, kind: 'model-send', task,
    expected: { roleId: task.roleId, runtime: 'claude' } }));
  unwrap(service.settleEffect(ref, { key: model.key, token: model.token, outcome: 'succeeded', evidence: 'Observed actual role turn.', result: { turnId: 'standard-turn' } }));
  const write = unwrap(service.claimEffect(ref, { ...address, key: 'standard-write', kind: 'task-write', task,
    expected: { paths: [doc.path], contentSha256: doc.sha256 } }));
  await mkdir(join(project, 'docs/quality'), { recursive: true });
  await writeFile(join(project, doc.path), standard);
  unwrap(service.settleEffect(ref, { key: write.key, token: write.token, outcome: 'succeeded', evidence: 'Observed actual criteria write.' }));
  const reportKey = 'report:standard-report';
  const report = unwrap(service.storeEvidence(ref, { report: { version: 1, reportId: 'standard-report', taskId: task.taskId, status: reportStatus,
    origin: 'submitted-report', source: { roleId: task.roleId, turnId: 'standard-turn', runtime: 'claude' }, summary: { text: 'Authored actual standard.' } } }));
  unwrap(await service.submitCapability(ref, { ...address, key: reportKey, source: { roleId: task.roleId, originId: 'standard-turn', parentTaskId: task.taskId },
    input: { kind: 'task-report', task, evidence: report } }));
  if (reportStatus === 'blocked') assert.deepEqual(service.apply({ ref, ...address, entry: 11, turn: 0 }), { entry: 11 });
  const close = () => service.submitCapability(ref, { ...address, key: 'close-standard', source: { roleId: 'host', originId: task.taskId, parentTaskId: ref.instanceId },
    input: { kind: 'task-closed', task, reportKey, outcome: reportStatus === 'completed' ? 'accepted' : 'rejected', documents: [doc] } });
  const initial = await close();
  assert.equal(initial.ok ? undefined : initial.code, 'verification-capability-unavailable');
  const scope = service.lookup(ref)!.blockedRouting!;
  assert.equal(scope.capability, 'workspace-browser');
  assert.deepEqual(scope.options.map(item => item.id), ['wait', 'stop']);
  assert.equal((await service.submitCapability(ref, { ...address, key: 'forged-choice', source: { roleId: 'host', originId: ref.instanceId },
    input: { kind: 'blocked-scope-decided', decision: { ...scope.binding, option: 'wait', provenance: { source: 'customer' } } } }, current)).ok, false);
  const choice = { ...scope.binding, option: 'wait', provenance: { source: 'customer' } } as const;
  assert.equal((await service.decideBlockedScopeChange(ref, { ...choice, option: 'revise' }, current)).ok, false);
  assert.equal((await service.decideBlockedScopeChange(ref, choice, () => false)).ok, false);
  await writeFile(join(project, doc.path), standard + 'Drift');
  assert.equal((await service.decideBlockedScopeChange(ref, choice, current)).ok, false);
  await writeFile(join(project, doc.path), standard);
  if (reportStatus === 'completed') {
    const binding = scope.replyRequest!;
    assert.deepEqual(binding, scope.binding);
    const text = '请解释阻塞，保留原文。\r\n  再补一轮可核对的证据。  ';
    const input = { ...binding, kind: 'reply' as const, text, provenance: { source: 'customer' as const } };
    for (const malformed of [
      { ...input, text: '\r\n \t' }, { ...input, text: '含\u0000非法字符' }, { ...input, text: '长'.repeat(4001) },
      { ...input, option: 'stop' }, { ...input, generation: binding.generation + 1 },
    ]) assert.equal((await service.decideBlockedScopeChange(ref, malformed, current)).ok, false);
    assert.equal((await service.decideBlockedScopeChange(ref, input, () => false)).ok, false);
    assert.equal((await service.decideBlockedScopeChange({ ...ref, projectId: 'other-project' }, input, current)).ok, false);
    const simultaneous = await Promise.all([
      service.decideBlockedScopeChange(ref, input, current),
      service.decideBlockedScopeChange(ref, input, current),
    ]);
    assert.ok(simultaneous[0]!.ok && simultaneous[1]!.ok);
    assert.equal((await service.decideBlockedScopeChange(ref, { ...input, provenance: { ...binding,
      source: 'delegated-chief', delegationRevision: 3, reason: text } }, current)).ok, false);
    const saved = service.lookup(ref)!.blockedRouting!;
    assert.equal(saved.decision, undefined);
    assert.equal(saved.replyRequest, undefined);
    assert.deepEqual(saved.reply?.target, task);
    assert.equal(saved.reply?.text, text);
    assert.deepEqual(saved.reply?.card, scope.binding);
    assert.equal((await service.decideBlockedScopeChange(ref, choice, current)).ok, false, 'choice on the answered presentation is stale');
    const forged = { ...saved.reply!, target: { ...task, roleId: 'chief' } };
    assert.equal((await service.submitCapability(ref, { ...address, key: 'blocked-scope-replied:forged',
      source: { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId },
      input: { kind: 'blocked-scope-replied', reply: forged } }, current)).ok, false);
    service.close();
    service = new DurableWorkflowService(dataDir, process.cwd());
    const recorded = service.lookup(ref)!.blockedRouting!.reply!;
    assert.deepEqual(recorded, saved.reply);
    const effect = blockedReplyEffect(recorded);
    assert.equal(service.claimEffect(ref, { ...effect, kind: 'task-write' }).ok, false);
    assert.equal(service.claimEffect(ref, { ...effect, expected: { ...effect.expected, inputDigest: digest('other body') } }).ok, false);
    assert.equal(service.claimEffect(ref, { ...effect, key: effect.key + ':forged' }).ok, false);
    const claimed = unwrap(service.claimEffect(ref, effect));
    assert.equal(claimed.execute, true);
    assert.equal(unwrap(service.claimEffect(ref, effect)).execute, false);
    assert.equal(service.settleEffect(ref, { key: claimed.key, token: claimed.token, outcome: 'succeeded', evidence: 'No receipt' }).ok, false);
    unwrap(service.settleEffect(ref, { key: claimed.key, token: claimed.token, outcome: 'succeeded',
      evidence: 'Fixture model turn receipt', result: { turnId: 'blocked-reply-turn' } }));
    assert.equal(unwrap(service.claimEffect(ref, effect)).state, 'succeeded');
    assert.equal(service.listFacts(ref).filter(row => row.fact.kind === 'capability-event'
      && row.fact.event.input.kind === 'blocked-scope-replied').length, 1);
  }
  const waitChoice = { ...choice, ...(reportStatus === 'completed' ? { afterReply: scope.binding.requestId } : {}) };
  const decided = unwrap(await service.decideBlockedScopeChange(ref, waitChoice, current));
  assert.deepEqual(service.apply({ ref, ...address, entry: 11, turn: 0 }), { entry: 11 });
  service.close();
  service = new DurableWorkflowService(dataDir, process.cwd());
  assert.deepEqual(unwrap(await service.decideBlockedScopeChange(ref, waitChoice, current)), decided);
  assert.equal((await service.resumeBlockedScopeChange(ref, scope.binding.requestId, async () => ({ ok: true, value: capabilities('candidate-pending') }), current)).ok, false);
  unwrap(await service.resumeBlockedScopeChange(ref, scope.binding.requestId, async () => ({ ok: true, value: capabilities('available') }), current));
  if (reportStatus === 'blocked') {
    assert.equal(service.lookup(ref)?.blockedRouting?.resumePending, true);
    assert.equal(service.apply({ ref, ...address, entry: 11, turn: 1 }).next, 'open-standard');
    assert.equal(service.lookup(ref)?.attempt, 2);
    assert.equal(service.lookup(ref)?.pendingTasks?.find(item => item.taskId === task.taskId)?.outcome, 'rework');
    assert.equal(service.lookup(ref)?.verificationPlan, undefined);
  } else {
    assert.equal(service.lookup(ref)?.blockedRouting, undefined);
    unwrap(await close());
    assert.equal(service.apply({ ref, ...address, entry: 11, turn: 1 }).next, 'implement');
    assert.equal(service.lookup(ref)?.verificationPlan?.standard.sha256, doc.sha256);
  }
});
