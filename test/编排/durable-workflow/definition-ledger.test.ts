import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { DurableExecutionTaskCommitProof, DurablePendingTask, DurableResult } from '../../../src/model/durable-workflow.ts';
import { DURABLE_EVIDENCE_AUDIT_CAPABILITIES } from '../../../src/model/durable-workflow.ts';
import { requestStage } from '../../../src/common/编排/workflow-service.ts';
import { makeReportSnapshot } from '../../../src/common/runtime-core/report-provenance.ts';
import { DurableLedger } from '../../../src/provider/durable-workflow/public.ts';
import { createRuntimeSessionStore } from '../../../src/provider/runtime/session-store.ts';
import { releaseCandidateOid, storedFact } from '../../../src/service/durable-workflow/facts.ts';
import { DurableWorkflowService, parseDefinition } from '../../../src/service/durable-workflow/public.ts';
import { fixture, git, legacyPathA, legacyPathB } from './fixture.ts';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
function unwrap<T>(result: DurableResult<T>): T {
  if (!result.ok) assert.fail(result.code + ': ' + result.message);
  return (result as { value: T }).value;
}

const executionContractDefinition = `schema: 2
id: contract-path
version: 12
executionContract: {version: 1}
evidenceAudit: {version: 1, collectorRoleId: acceptance-evidence-collector}
start: plan
steps:
  plan:
    action: author-execution-contract
    role: chief
    on: {submitted: sign, blocked: blocked}
  sign:
    action: confirm-execution-contract
    on: {approved: roles, revise: revise, rejected: stopped}
  revise:
    action: retry-execution-contract
    next: plan
    maxVisits: 2
    onLimit: blocked
  roles:
    action: provision-execution-contract-roles
    on: {ready: baseline, blocked: blocked}
  baseline: {action: establish-execution-contract-baseline, next: standard}
  standard: {action: independent-standard, role: verifier, next: implementation, onFailure: blocked}
  implementation: {action: operations-implementation, role: convener, next: assessment, onFailure: blocked}
  assessment:
    action: independent-assessment
    role: verifier
    on: {accepted: archive, rework: retry, blocked: blocked}
  retry: {action: retry-implementation, next: implementation, maxVisits: 2, onLimit: blocked}
  archive: {action: archive-acceptance, next: release}
  release:
    action: customer-publish
    on: {merged: delivered, rejected: stopped}
  blocked: {terminal: blocked}
  stopped: {terminal: stopped}
  delivered: {terminal: delivered}
`;
const executionContractWithReferral = executionContractDefinition
  .replace('revise: revise, rejected: stopped}', 'revise: revise, rejected: stopped, defer-amendment: blocked}')
  .replace('action: independent-assessment\n', 'action: independent-assessment\n    blockedRouting: true\n')
  .replace('rework: retry, blocked: blocked}', 'rework: retry, blocked: blocked, contract-change: revise}');

test('execution contract YAML requires the Planner, signed provisioning, and its registered profile', () => {
  assert.ok(parseDefinition(executionContractDefinition).ok);
  assert.ok(parseDefinition(executionContractDefinition.replace('submitted: sign, blocked:', 'submitted: sign, retryable: revise, blocked:')).ok);
  assert.ok(parseDefinition(executionContractWithReferral).ok);
  for (const altered of [
    executionContractDefinition.replace('executionContract: {version: 1}\n', ''),
    executionContractDefinition.replace('version: 1}', 'version: 2}'),
    executionContractDefinition.replace('approved: roles', 'approved: baseline'),
    executionContractDefinition.replace('role: chief', 'role: rapporteur'),
    executionContractDefinition.replace('role: verifier', 'role: independent-reviewer'),
    executionContractDefinition.replace('submitted: sign, blocked:', 'submitted: sign, retryable: roles, blocked:'),
    executionContractWithReferral.replace('defer-amendment: blocked', 'defer-amendment: roles'),
  ]) assert.equal(parseDefinition(altered).ok, false, altered);
});

for (const hardFailure of [false, true]) test('execution contract format retry reads the actual ended Planner report and preserves its budget across restart (' + hardFailure + ')', async t => {
  const { project, definitions, dataDir, cleanup } = await fixture(t);
  const yaml = executionContractDefinition.replace('submitted: sign, blocked:', 'submitted: sign, retryable: revise, blocked:');
  await writeFile(join(definitions, 'contract-path.yaml'), yaml);
  let service = new DurableWorkflowService(dataDir);
  cleanup.push(() => service.close());
  const current = () => true;
  const definition = unwrap(await service.validateDefinition(project, 'contract-path', { source: 'project' }));
  const text = 'Keep the same customer bytes.\r\n';
  const requirement = { inputId: 'retry-input', text, digest: hash(text), runtime: 'claude' as const };
  const { ref } = unwrap(await service.startExecutionContractWorkflow({ projectRoot: project, definitionId: definition.id,
    source: 'project', expectedDigest: definition.digest, requestId: 'contract-format', requirement }, current));
  const context = { capabilities: { stage: 'A12a' as const, status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => (
    { capability, status: 'available' as const })) }, pathAllowed: () => true };
  const role = createRuntimeSessionStore({ projectRoot: project, roleId: 'chief', runtime: 'claude' });
  const contract = { schemaVersion: 1, objectives: ['Preserve exact content.'], outOfScope: [],
    roles: [{ id: 'report-worker', duty: 'Write the report.', writePaths: ['src/report.ts'] }],
    workItems: [{ id: 'implement-report', roleId: 'report-worker', paths: ['src/report.ts'], dependsOn: [] }] };
  for (let attempt = 1; attempt <= (hardFailure ? 1 : 3); attempt++) {
    service.engineStatus('healthy', undefined, ref);
    const view = unwrap(await service.prepareWorkflowDispatch(ref));
    const task = view.executionContract!.plannerTask!;
    const turnId = 'actual-rejected-author-' + attempt;
    const delivery = unwrap(service.claimEffect(ref, { key: 'model:' + task.taskId, kind: 'model-send', stepId: 'plan', attempt, task,
      expected: { roleId: 'chief', runtime: 'claude', inputDigest: requirement.digest } }));
    unwrap(service.settleEffect(ref, { key: delivery.key, token: delivery.token, outcome: 'succeeded',
      evidence: 'Observed Planner acknowledgment.', result: { turnId } }));
    const rejected = await service.submitExecutionContract(ref, { task, originId: turnId, contract }, context, current);
    assert.ok(!rejected.ok && rejected.code === 'execution-contract-shape' && rejected.path === 'schemaVersion');
    if (hardFailure) {
      const unauthorized = await service.submitExecutionContract(ref, { task, originId: turnId, contract: { ...contract, approval: true } }, context, current);
      assert.ok(!unauthorized.ok && unauthorized.code === 'execution-contract-permission');
    }
    assert.equal(unwrap(await service.settleExecutionContractAuthor(ref, { task, turnId }, current)), undefined);
    assert.equal(service.lookup(ref)?.executionContract?.review, undefined);
    await role.saveReport!(makeReportSnapshot({ source: { roleId: 'chief', runtime: 'claude', turnId }, taskId: task.taskId,
      origin: 'terminal-fallback', status: 'unreported', summary: 'Planner turn ended after an invalid draft.', evidence: [],
      at: new Date().toISOString() }, text => ({ text, truncated: false, redacted: false })));
    assert.equal(unwrap(await service.settleExecutionContractAuthor(ref, { task, turnId: 'wrong-turn' }, current)), undefined);
    const ended = unwrap(await service.settleExecutionContractAuthor(ref, { task, turnId }, current));
    assert.ok(ended?.state === 'pending');
    assert.deepEqual(unwrap(await service.settleExecutionContractAuthor(ref, { task, turnId }, current)), ended);
    const entry = (attempt - 1) * 2;
    assert.deepEqual(service.apply({ ref, stepId: 'plan', entry, turn: 0 }), hardFailure
      ? { terminal: 'blocked', entry: entry + 1 } : { next: 'revise', entry: entry + 1 });
    if (hardFailure) {
      assert.match(service.lookup(ref)?.blockedReason ?? '', /approval/);
      break;
    }
    assert.deepEqual(service.apply({ ref, stepId: 'revise', entry: entry + 1, turn: 0 }), attempt === 3
      ? { terminal: 'blocked', entry: entry + 2 } : { next: 'plan', entry: entry + 2 });
    if (attempt === 3) {
      assert.match(service.lookup(ref)?.blockedReason ?? '', /2 次更正额度/);
      assert.equal(service.listEffects(ref, 'model-send').length, 3);
    } else {
      service.close();
      service = new DurableWorkflowService(dataDir);
      const restored = service.lookup(ref)?.executionContract;
      assert.deepEqual(restored?.requirement, requirement);
      assert.ok(restored?.formatRetry?.field === 'schemaVersion');
      assert.deepEqual(service.getEvidence(ref, restored.formatRetry.draft), contract);
      assert.equal(restored.review, undefined);
    }
  }
});

test('shipped execution contract retires prior Path A activities without changing their records and admits current Path B', async t => {
  const { project, definitions, dataDir, cleanup } = await fixture(t);
  const previousDefinition = legacyPathA.replace('id: path-a', 'id: historical-a');
  await writeFile(join(definitions, 'historical-a.yaml'), previousDefinition);
  let service = new DurableWorkflowService(dataDir);
  cleanup.push(() => service.close());
  const request = { projectRoot: project, definitionId: 'historical-a', requestId: 'old-path-a' };
  const { ref } = unwrap(await service.start(request));
  const stored = unwrap(service.storeEvidence(ref, { proof: 'retained original' }));
  service.engineStatus('healthy', undefined, ref);
  const old = service.lookup(ref)!;
  service.close();
  service = new DurableWorkflowService(dataDir, process.cwd());
  assert.equal(service.modernPathAPreset, true);
  assert.deepEqual(service.lookup(ref), { ...old, retiredLegacyPathA: true });
  assert.deepEqual(service.getEvidence(ref, stored), { proof: 'retained original' });
  assert.equal((await service.start(request)).ok, false);
  assert.equal((await service.start({ ...request, requestId: 'later-old-request' })).ok, false);
  assert.equal((await service.listDefinitions(project)).find(item => item.definition?.id === 'historical-a')?.ok, false);
  assert.deepEqual(service.engineInputs(), []);
  assert.deepEqual(service.activeProjections(), []);
  service.engineStatus('offline', 'No old activity', ref);
  service.block(ref, 'not-allowed', 'No old changes');
  assert.deepEqual(service.apply({ ref, stepId: old.stepId, entry: 0, turn: 0 }), { entry: 0 });
  assert.deepEqual(service.lookup(ref), { ...old, retiredLegacyPathA: true });
  const b = await fixture(t);
  const existing = unwrap(await service.start({ projectRoot: b.project, definitionId: 'path-b', requestId: 'current-path-b' }));
  assert.equal(existing.retiredLegacyPathA, undefined);
  assert.ok(service.engineInputs().some(row => row.ref.instanceId === existing.ref.instanceId));
});

for (const conflict of [false, true]) test('execution contract authorizes actual Planner delivery and reads back approved roles without replacing old bytes (' + conflict + ')', async t => {
  const { directory, dataDir, cleanup } = await fixture(t);
  const project = join(directory, 'isolated');
  await mkdir(join(project, 'docs', 'workflows'), { recursive: true });
  await writeFile(join(project, 'docs', 'workflows', 'contract-path.yaml'), executionContractWithReferral);
  let service = new DurableWorkflowService(dataDir);
  cleanup.push(() => service.close());
  const current = () => true;
  const definition = unwrap(await service.validateDefinition(project, 'contract-path', { source: 'project' }));
  const text = '原始客户需求。\r\n必须如实返回报表。\n';
  const start = { projectRoot: project, definitionId: definition.id, source: 'project' as const,
    expectedDigest: definition.digest, requestId: 'live-frame-click', requirement: { inputId: 'original-input', text, digest: hash(text), runtime: 'claude' } };
  assert.equal((await service.start(start)).ok, false, 'generic startup cannot admit a modern contract');
  assert.equal((await service.startExecutionContractWorkflow(start, () => false)).ok, false);
  const { ref } = unwrap(await service.startExecutionContractWorkflow(start, current));
  assert.deepEqual(unwrap(await service.startExecutionContractWorkflow({ ...start, requestId: 'duplicate-click' }, current)).ref, ref);
  service.engineStatus('healthy', undefined, ref);
  let view = unwrap(await service.prepareWorkflowDispatch(ref));
  const task = view.executionContract?.plannerTask;
  assert.ok(task && task.roleId === 'chief');
  assert.deepEqual(view.executionContract?.requirement, start.requirement);
  assert.equal(view.pendingTasks?.[0]?.dispatch.text, text);
  assert.equal((await service.provisionExecutionContractRoles(ref, current)).ok, false);
  await assert.rejects(access(join(project, '角色卡')), { code: 'ENOENT' });
  const contract = { schemaVersion: 1, objectives: ['生成报表。'], outOfScope: [], roles: [
    { id: 'report-worker', duty: '实现本地报表。', writePaths: ['src/report.ts'] },
    { id: 'format-worker', duty: '实现输出格式。', writePaths: ['src/format/'] },
  ], workItems: [
    { id: 'implement-report', roleId: 'report-worker', paths: ['src/report.ts'], dependsOn: [] },
    { id: 'implement-format', roleId: 'format-worker', paths: ['src/format/index.ts'], dependsOn: [] },
  ], acceptance: [
    { id: 'AC-1', stage: 'A12b', behavior: '检查报告入口存在。', source: 'candidate-file', capability: 'module-inspection',
      evidence: ['file'], paths: ['src/report.ts'], workItemId: 'implement-report' },
  ] };
  const context = { capabilities: { stage: 'A12a' as const, status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => (
    { capability, status: 'available' as const })) }, pathAllowed: () => true };
  const submission = { task, originId: 'actual-planner-ack', contract };
  assert.equal((await service.submitExecutionContract(ref, submission, context, current)).ok, false);
  const delivery = unwrap(service.claimEffect(ref, { key: 'model:' + task.taskId, kind: 'model-send', stepId: 'plan', attempt: 1, task,
    expected: { roleId: 'chief', runtime: 'claude', inputDigest: hash(text) } }));
  unwrap(service.settleEffect(ref, { key: delivery.key, token: delivery.token, outcome: 'succeeded',
    evidence: 'Observed Planner delivery.', result: { turnId: submission.originId } }));
  assert.equal((await service.submitExecutionContract(ref, { ...submission, originId: 'forged-origin' }, context, current)).ok, false);
  const malformed = await service.submitExecutionContract(ref, { ...submission, contract: { ...contract, objectives: [] } }, context, current);
  assert.ok(!malformed.ok && malformed.code === 'execution-contract-shape' && malformed.path === 'objectives');
  const submitted = unwrap(await service.submitExecutionContract(ref, submission, context, current));
  assert.equal(submitted.state, 'pending');
  assert.deepEqual(service.apply({ ref, stepId: 'plan', entry: 0, turn: 0 }), { next: 'sign', entry: 1 });
  const review = service.lookup(ref)?.executionContract?.review;
  assert.ok(review);
  assert.deepEqual(service.getEvidence(ref, review.artifact), contract);
  service.close();
  service = new DurableWorkflowService(dataDir);
  service.engineStatus('healthy', undefined, ref);
  assert.deepEqual(service.lookup(ref)?.executionContract?.review, review);
  const decision = { requestId: review.requestId, generation: review.generation, digest: review.digest,
    decision: 'approve' as const, authority: 'customer' as const, provenance: { source: 'customer' as const } };
  assert.equal((await service.decideExecutionContract(ref, { ...decision, generation: 2 }, current)).ok, false);
  assert.equal((await service.decideExecutionContract(ref, decision, () => false)).ok, false);
  const approved = unwrap(await service.decideExecutionContract(ref, decision, current));
  assert.deepEqual(unwrap(await service.decideExecutionContract(ref, decision, current)), approved);
  assert.equal((await service.provisionExecutionContractRoles(ref, current)).ok, false);
  assert.deepEqual(service.apply({ ref, stepId: 'sign', entry: 1, turn: 0 }), { next: 'roles', entry: 2 });
  view = service.lookup(ref)!;
  assert.equal(view.executionContract?.state, 'provisioning');
  if (conflict) {
    await mkdir(join(project, '角色卡', 'format-worker'), { recursive: true });
    await writeFile(join(project, '角色卡', 'format-worker', 'role-card.md'), 'existing unrelated bytes');
  }
  unwrap(await service.provisionExecutionContractRoles(ref, current));
  assert.equal((await service.provisionExecutionContractRoles(ref, current)).ok, true);
  const after = service.apply({ ref, stepId: 'roles', entry: 2, turn: 0 });
  if (conflict) {
    assert.deepEqual(after, { terminal: 'blocked', entry: 3 });
    assert.equal(await readFile(join(project, '角色卡', 'format-worker', 'role-card.md'), 'utf8'), 'existing unrelated bytes');
    await assert.rejects(access(join(project, '角色卡', 'report-worker')), { code: 'ENOENT' });
    assert.equal(service.listEffects(ref, 'role-activation').length, 0);
    await assert.rejects(access(join(project, '.git')), { code: 'ENOENT' });
  } else {
    assert.deepEqual(after, { next: 'baseline', entry: 3 });
    assert.equal(service.lookup(ref)?.executionContract?.state, 'ready');
    assert.equal(service.listEffects(ref, 'role-activation').length, 2);
    assert.equal(service.lookup(ref)?.executionContract?.preparedRoles?.length, 2);
    for (const role of review.generated.roles) for (const file of role.documents)
      assert.equal(hash(await readFile(join(project, file.path), 'utf8')), file.sha256);
    await assert.rejects(access(join(project, '.git')), { code: 'ENOENT' });
    const permit = unwrap(await service.executionContractBaselinePermit(ref, current));
    const origin = { permit, repositoryBefore: 'absent' as const, mainBefore: '' };
    assert.equal((await service.claimExecutionContractBaseline(ref, { ...origin,
      permit: { ...permit, contractSha256: hash('other contract') } }, current)).ok, false);
    const roleFile = review.generated.roles[0]!.documents[0]!;
    await writeFile(join(project, roleFile.path), 'unauthorized replacement in fixture');
    assert.equal((await service.executionContractBaselinePermit(ref, current)).ok, false);
    await writeFile(join(project, roleFile.path), roleFile.content);
    const baseline = unwrap(await service.claimExecutionContractBaseline(ref, origin, current));
    assert.equal(baseline.execute, true);
    assert.equal(unwrap(await service.claimExecutionContractBaseline(ref, origin, current)).execute, false);
    const marker = 'ANS durable baseline ' + hash(ref.instanceId + '\0' + baseline.token);
    const success = { key: baseline.key, token: baseline.token, outcome: 'succeeded' as const, evidence: 'Actual refs read back.',
      result: { branch: permit.branch, oid: hash('invalid oid').slice(0, 40) } };
    assert.equal((await service.settleExecutionContractBaseline(ref, success, current)).ok, false);
    git(project, 'init', '-b', 'main');
    await writeFile(join(project, '.gitignore'), '.ans/\n');
    git(project, 'add', '--', '.gitignore');
    git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Application baseline', '-m', marker);
    const oid = git(project, 'rev-parse', 'HEAD');
    git(project, 'update-ref', '--create-reflog', '-m', marker, 'refs/heads/' + permit.branch, oid, '0'.repeat(oid.length));
    git(project, 'switch', permit.branch);
    service.close();
    service = new DurableWorkflowService(dataDir);
    service.engineStatus('healthy', undefined, ref);
    assert.equal(unwrap(await service.claimExecutionContractBaseline(ref, origin, current)).token, baseline.token);
    unwrap(await service.settleExecutionContractBaseline(ref, { ...success, result: { ...success.result, oid } }, current));
    unwrap(await service.settleExecutionContractBaseline(ref, { ...success, result: { ...success.result, oid } }, current));
    assert.deepEqual(service.apply({ ref, stepId: 'baseline', entry: 3, turn: 0 }), { next: 'standard', entry: 4 });
    assert.deepEqual(service.lookup(ref)?.baseline, { branch: permit.branch, oid });
    const verifier = unwrap(await service.prepareWorkflowDispatch(ref, async () => ({ ok: true, value: true }),
      async () => ({ ok: true, value: context.capabilities })));
    assert.equal(verifier.pendingTasks?.find(task => task.capability === 'independent-standard')?.roleId, 'verifier');
    assert.deepEqual(verifier.implementationItems, [
      { id: 'implement-report', roleId: 'report-worker', paths: ['src/report.ts'] },
      { id: 'implement-format', roleId: 'format-worker', paths: ['src/format/index.ts'] },
    ]);
    const acknowledge = (pending: DurablePendingTask, turnId: string) => {
      const effect = unwrap(service.claimEffect(ref, { key: 'model:' + pending.taskId, kind: 'model-send', stepId: pending.stepId,
        attempt: pending.attempt, task: pending.task, expected: { roleId: pending.roleId, runtime: 'claude',
          ...(pending.evidenceAuditGeneration !== undefined ? { evidenceAuditGeneration: String(pending.evidenceAuditGeneration) } : {}) } }));
      unwrap(service.settleEffect(ref, { key: effect.key, token: effect.token, outcome: 'succeeded',
        evidence: 'Fixture Planner/Verifier/Worker delivery acknowledgement.', result: { turnId } }));
    };
    const report = async (pending: DurablePendingTask, originId: string, summary: string, status = 'completed', verdict: string[] = []) => {
      const reportId = 'formal-' + pending.taskId;
      const evidence = unwrap(service.storeEvidence(ref, { report: { version: 1, reportId, taskId: pending.taskId, origin: 'submitted-report',
        status, summary: { text: summary }, evidence: verdict.map(text => ({ text })), at: new Date().toISOString(),
        source: { roleId: pending.roleId, turnId: originId, runtime: 'claude' } } }));
      const key = 'report:' + reportId;
      unwrap(await service.submitCapability(ref, { key, stepId: pending.stepId, attempt: pending.attempt, flowId: pending.flowId,
        source: { roleId: pending.roleId, originId, parentTaskId: pending.taskId }, input: { kind: 'task-report', task: pending.task, evidence,
          ...(pending.evidenceAuditGeneration !== undefined ? { evidenceAuditGeneration: pending.evidenceAuditGeneration } : {}) } }, current));
      return key;
    };
    const independent = verifier.pendingTasks!.find(task => task.capability === 'independent-standard')!;
    const standards = independent.reviewWritePath!;
    const flight = { stepId: independent.stepId, attempt: independent.attempt, flowId: independent.flowId };
    acknowledge(independent, 'bound-verifier-turn');
    const criteria = '---\nverificationRequirements: ' + JSON.stringify(contract.acceptance)
      + '\n---\n\n```ans-criteria\nschema: ans-criteria/v1\nflowId: ' + independent.flowId
      + '\nversion: 1\nstatus: final\ncriteria:\n  - id: AC-1\n    priority: P0\n    title: Signed independent file evidence\n```\n';
    const authored = unwrap(service.claimEffect(ref, { key: 'file:independent-standard', kind: 'task-write', stepId: flight.stepId,
      attempt: flight.attempt, task: independent.task, expected: { paths: [standards], contentSha256: hash(criteria), operation: 'write' } }));
    await mkdir(join(project, 'docs', 'quality'), { recursive: true });
    await writeFile(join(project, standards), criteria);
    unwrap(service.settleEffect(ref, { key: authored.key, token: authored.token, outcome: 'succeeded', evidence: 'Actual signed criteria written.' }));
    const signed = await report(independent, 'bound-verifier-turn', 'Signed the exact contract criteria.');
    unwrap(await service.submitCapability(ref, { ...flight, key: 'close:standard', source: { roleId: 'host', originId: independent.taskId, parentTaskId: ref.instanceId },
      input: { kind: 'task-closed', task: independent.task, reportKey: signed, documents: [{ path: standards, sha256: hash(criteria) }],
        outcome: 'accepted', tipOid: oid } }, current));
    assert.deepEqual(service.apply({ ref, stepId: 'standard', entry: 4, turn: 0 }), { next: 'implementation', entry: 5 });
    const working = unwrap(await service.prepareWorkflowDispatch(ref));
    const orchestrator = working.pendingTasks!.find(pending => pending.capability === 'operations-implementation' && !pending.workItemId)!;
    acknowledge(orchestrator, 'bound-orchestrator-turn');
    const asOrchestrator = { parentTask: orchestrator.task, originId: 'bound-orchestrator-turn' };
    const workers = await Promise.all(contract.workItems.map(async item => {
      const request = { ...asOrchestrator, workItemId: item.id, roleId: item.roleId, paths: item.paths };
      const reservation = unwrap(await service.reserveExecutionContractWorker(ref, request, current));
      assert.equal(reservation.worktree.baseOid, oid);
      return { request, reservation };
    }));
    const confirmed = [];
    for (const { request, reservation } of workers) {
      const { reconcileOnly: _reconciling, ...worktree } = reservation.worktree;
      const branch = 'ans/contract-worker/' + hash(reservation.task.taskId);
      git(project, 'worktree', 'add', '-b', branch, worktree.worktreeRoot, oid);
      const binding = { ...worktree, commonDir: join(project, '.git'),
        indexPath: git(worktree.worktreeRoot, 'rev-parse', '--path-format=absolute', '--git-path', 'index').replaceAll('/', '\\'), branch };
      if (process.platform !== 'win32') binding.indexPath = binding.indexPath.replaceAll('\\', '/');
      assert.equal((await service.confirmExecutionContractWorker(ref, { request, reservation, binding: { ...binding, indexPath: join(project, '.git', 'index') } }, current)).ok, false);
      unwrap(await service.confirmExecutionContractWorker(ref, { request, reservation, binding }, current));
      assert.equal(service.executionContractWorkerBinding(ref, reservation.task.taskId, request.roleId), undefined);
      confirmed.push({ binding, task: reservation.task });
    }
    assert.deepEqual(service.apply({ ref, stepId: 'implementation', entry: 5, turn: 0 }), { entry: 5 });
    assert.notEqual(confirmed[0]!.binding.indexPath, confirmed[1]!.binding.indexPath);
    const nativeCommit = (root: string, description: string) => {
      git(root, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', description);
      return git(root, 'rev-parse', 'HEAD');
    };
    const commits: DurableExecutionTaskCommitProof[] = [];
    for (const [i, { binding, task }] of confirmed.entries()) {
      const pending = service.lookup(ref)!.pendingTasks!.find(row => row.taskId === task.taskId)!;
      const turn = 'bound-worker-turn-' + i;
      acknowledge(pending, turn);
      const file = binding.paths[0]!;
      const expected = { branch: binding.branch, head: binding.baseOid, paths: [file],
        worktreeRoot: binding.worktreeRoot, indexPath: binding.indexPath };
      assert.equal(service.claimEffect(ref, { key: 'commit:unisolated-' + i, kind: 'task-commit', stepId: pending.stepId, attempt: pending.attempt,
        task, expected: { ...expected, worktreeRoot: project } }).ok, false);
      const claim = unwrap(service.claimEffect(ref, { key: 'commit:isolated-' + i, kind: 'task-commit', stepId: pending.stepId, attempt: pending.attempt,
        task, expected }));
      await mkdir(join(binding.worktreeRoot, file, '..'), { recursive: true });
      await writeFile(join(binding.worktreeRoot, file), 'export const proof = ' + (i + 1) + ';\n');
      git(binding.worktreeRoot, 'add', '--', file);
      const commitOid = nativeCommit(binding.worktreeRoot, 'Actual isolated work item');
      unwrap(service.settleEffect(ref, { key: claim.key, token: claim.token, outcome: 'succeeded', evidence: 'Actual isolated commit.', result: { oid: commitOid } }));
      const reportKey = await report(pending, turn, 'Actual worker report ' + commitOid);
      unwrap(await service.submitCapability(ref, { key: 'close:worker-' + i, stepId: pending.stepId, attempt: pending.attempt, flowId: pending.flowId,
        source: { roleId: 'convener', originId: asOrchestrator.originId, parentTaskId: asOrchestrator.parentTask.taskId },
        input: { kind: 'task-closed', task, reportKey, outcome: 'accepted', tipOid: commitOid } }, current));
      commits.push({ ...binding, commitOid, changedPaths: [file] });
      if (i === 0) assert.equal(unwrap(await service.reserveExecutionContractIntegration(ref, asOrchestrator, current)), undefined);
    }
    assert.equal(unwrap(await service.reserveExecutionContractIntegration(ref, asOrchestrator, current)), undefined, 'Workers must be consumed');
    assert.deepEqual(service.apply({ ref, stepId: 'implementation', entry: 5, turn: 1 }), { entry: 5 });
    const integration = unwrap(await service.reserveExecutionContractIntegration(ref, asOrchestrator, current));
    assert.ok(integration?.claim.execute);
    const ordered = integration.plan.commits.map(source => commits.find(commit => commit.taskId === source.binding.taskId)!);
    for (const child of ordered) {
      const file = child.changedPaths[0]!;
      await mkdir(join(project, file, '..'), { recursive: true });
      await writeFile(join(project, file), await readFile(join(child.worktreeRoot, file)));
      git(project, 'add', '--', file);
    }
    const shippedOid = nativeCommit(project, 'Actual combined candidate');
    const proof = { candidateOid: shippedOid, branch: permit.branch, baseOid: oid, commits: [...ordered].reverse(),
      changedPaths: ordered.flatMap(child => child.changedPaths), replay: false };
    assert.equal((await service.settleExecutionContractIntegration(ref, { request: asOrchestrator, reservation: integration,
      proof: { ...proof, candidateOid: oid } }, current)).ok, false);
    assert.equal((await service.settleExecutionContractIntegration(ref, { request: asOrchestrator, reservation: integration,
      proof: { ...proof, commits: [ordered[0]!, ordered[0]!] } }, current)).ok, false);
    const integrated = unwrap(await service.settleExecutionContractIntegration(ref, { request: asOrchestrator, reservation: integration, proof }, current));
    assert.deepEqual(unwrap(await service.settleExecutionContractIntegration(ref, { request: asOrchestrator, reservation: integration,
      proof: { ...proof, replay: true } }, current)), integrated);
    assert.deepEqual(service.apply({ ref, stepId: 'implementation', entry: 5, turn: 2 }), { entry: 5 });
    assert.equal(service.listFacts(ref).find(row => row.fact.key === integrated.key)?.receipt.state, 'consumed');
    assert.equal(service.listEffects(ref, 'execution-contract-integration').length, 1);
    assert.equal(service.lookup(ref)?.evidenceAudit?.state, 'collecting');
    unwrap(await service.prepareEvidenceAudit(ref));
    assert.deepEqual(service.apply({ ref, stepId: 'implementation', entry: 5, turn: 3 }), { entry: 5 });
    const audit = service.lookup(ref)?.evidenceAudit;
    assert.equal(audit?.state, 'ready');
    assert.equal(audit?.collector, undefined);
    assert.deepEqual(audit?.records.map(row => [row.requirementId, row.sourceId]),
      [['AC-1', shippedOid + ':src/report.ts']]);
    await report(orchestrator, asOrchestrator.originId, [shippedOid, ...commits.flatMap(item => [item.taskId, item.commitOid])].join('\n'));
    assert.deepEqual(service.apply({ ref, stepId: 'implementation', entry: 5, turn: 4 }), { next: 'assessment', entry: 6 });
    const assessor = unwrap(await service.prepareWorkflowDispatch(ref, async () => ({ ok: true, value: true })));
    const reviewer = assessor.pendingTasks?.find(item => item.capability === 'independent-assessment');
    assert.ok(reviewer?.roleId === 'verifier');
    assert.equal(assessor.evidenceAudit?.basis.candidateOid, shippedOid);
    const permitted = unwrap(await service.executionContractReviewWritePermit(ref, reviewer.task, current));
    assert.equal(permitted.path, reviewer.reviewWritePath);
    assert.equal(permitted.candidateOid, shippedOid);
    assert.ok(ordered.every(child => permitted.managedWorktreeProtection?.protectedGitRoots.includes(child.worktreeRoot)));
    const ledger = new DurableLedger(dataDir);
    try {
      const stored = ledger.instance(ref.instanceId)!;
      assert.equal(releaseCandidateOid(ledger, stored), shippedOid);
      assert.ok(ordered.every(child => child.commitOid !== shippedOid));
    } finally { ledger.close(); }
    git(project, 'worktree', 'add', '--detach', join(directory, 'unregistered-worktree'), oid);
    assert.equal((await service.executionContractReviewWritePermit(ref, reviewer.task, current)).ok, false);
    git(project, 'worktree', 'remove', join(directory, 'unregistered-worktree'));

    const authorTurn = 'actual-independent-assessor';
    acknowledge(reviewer, authorTurn);
    const reportPath = reviewer.reviewWritePath!;
    const reportContent = `---\noutcome: blocked\ncandidateOid: ${shippedOid}\ndisposition: {kind: scope, requirements: [AC-1]}\n---\n`;
    const reportDocument = { path: reportPath, sha256: hash(reportContent) };
    const reportAction = unwrap(service.claimEffect(ref, { key: 'file:independent-assessment', kind: 'task-write', stepId: reviewer.stepId,
      attempt: reviewer.attempt, task: reviewer.task, expected: { paths: [reportPath], contentSha256: reportDocument.sha256, operation: 'write' } }));
    await writeFile(join(project, reportPath), reportContent);
    unwrap(service.settleEffect(ref, { key: reportAction.key, token: reportAction.token, outcome: 'succeeded', evidence: 'Actual Verifier opinion file.' }));
    const verdict = JSON.stringify({ requirementId: 'AC-1', evidenceIds: assessor.evidenceAudit!.records.map(item => item.id) });
    const reportKey = await report(reviewer, authorTurn, 'The signed behavior must change.', 'blocked', [verdict]);
    const disposition = unwrap(await service.recordAssessmentDisposition(ref, { task: reviewer.task, reportKey, reportDocument }, current));
    assert.equal(disposition.kind, 'scope');
    assert.deepEqual(service.apply({ ref, stepId: 'assessment', entry: 6, turn: 0 }), { entry: 6 });
    unwrap(await service.acknowledgeAssessmentDisposition(ref, disposition.key, current));
    assert.deepEqual(service.apply({ ref, stepId: 'assessment', entry: 6, turn: 1 }), { next: 'revise', entry: 7 });
    assert.deepEqual(service.apply({ ref, stepId: 'revise', entry: 7, turn: 0 }), { next: 'plan', entry: 8 });
    const replan = unwrap(await service.prepareWorkflowDispatch(ref));
    assert.equal(replan.executionContract?.referral?.previousApprovalDigest, review.digest);
    assert.equal(replan.executionContract?.referral?.candidateOid, shippedOid);
    assert.equal(replan.executionContract?.referral?.reportDocument.sha256, reportDocument.sha256);
    assert.deepEqual(service.getEvidence(ref, replan.executionContract!.referral!.previousArtifact), contract);
    const planner = replan.pendingTasks!.find(item => item.taskId === replan.executionContract!.plannerTask!.taskId)!;
    assert.notEqual(planner.taskId, task.taskId);
    acknowledge(planner, 'fresh-amendment-author');
    const amended = { ...contract, objectives: ['Proposed change to the signed report.'] };
    unwrap(await service.submitExecutionContract(ref, { task: planner.task, originId: 'fresh-amendment-author', contract: amended }, context, current));
    assert.deepEqual(service.apply({ ref, stepId: 'plan', entry: 8, turn: 0 }), { next: 'sign', entry: 9 });
    const amendment = service.lookup(ref)!.executionContract!.review!;
    assert.notEqual(amendment.digest, review.digest);
    assert.equal((await service.decideExecutionContract(ref, decision, current)).ok, true, 'old decision can replay only its own historical receipt');
    assert.equal(service.lookup(ref)?.executionContract?.state, 'awaiting-approval');
    unwrap(await service.decideExecutionContract(ref, { ...decision, requestId: amendment.requestId,
      digest: amendment.digest, generation: amendment.generation }, current));
    assert.deepEqual(service.apply({ ref, stepId: 'sign', entry: 9, turn: 0 }), { terminal: 'blocked', entry: 10 });
    assert.match(service.lookup(ref)?.blockedReason ?? '', /新版契约的签发决定已记录/);
    assert.equal((await service.provisionExecutionContractRoles(ref, current)).ok, false);
    assert.equal(git(project, 'rev-parse', 'HEAD'), shippedOid);
    assert.equal(await readFile(join(project, roleFile.path), 'utf8'), roleFile.content);
  }
});

test('strict YAML rejects unsafe fields, unauthorized jumps, aliases and unreachable steps', async () => {
  const source = legacyPathB;
  assert.equal(parseDefinition(source).ok, true);
  for (const malformed of [
    source.replace('version: 1', 'version: 1\nversion: 2'),
    source.replace('name: 路径 B', 'name: &name 路径 B'),
    source + '---\nid: another',
    source.replace('next: implement', 'next: release'),
    source.replace('merged: delivered', 'merged: stopped'),
    source.replace('role: module-owner', 'role: unknown'),
    source.replace('on:', 'shell: git status\n    on:'),
    source.replace('    on:\n      usable: scope', '    on:\n      extra: blocked'),
    source + '  unreachable: { terminal: blocked }',
  ]) {
    const rejected = parseDefinition(malformed);
    assert.equal(rejected.ok, false, malformed);
    if (!rejected.ok) assert.ok(rejected.path);
  }
});

test('repository owner is exclusive across data roots and worktrees; snapshots are project scoped', async t => {
  const { project, definitions, dataDir, directory, cleanup } = await fixture(t);
  const first = new DurableWorkflowService(dataDir);
  const other = new DurableWorkflowService(join(directory, 'other-app-data'));
  cleanup.push(() => { first.close(); other.close(); });
  const started = unwrap(await first.start({ projectRoot: project, definitionId: 'path-b', requestId: 'entry-1' }));
  assert.deepEqual(unwrap(await first.start({ projectRoot: project, definitionId: 'path-b', requestId: 'entry-1' })).ref, started.ref);
  const worktree = join(directory, 'worktree');
  git(project, 'worktree', 'add', '-b', 'other-worktree', worktree);
  assert.equal((await other.owner(worktree))?.instanceId, started.ref.instanceId);
  assert.equal((await other.owner(worktree))?.ownedByThisDataDir, false);
  assert.equal((await other.start({ projectRoot: worktree, definitionId: 'path-b', requestId: 'entry-2' })).ok, false);
  const legacy = await requestStage({
    projectRoot: project, flowId: 'prototype-test', stage: 'B1', workflowPath: 'B',
    requestDigest: hash('legacy request'), sourceTaskId: 'customer-legacy', text: 'legacy request',
  });
  assert.equal(legacy.ok, false);
  if (!legacy.ok) assert.equal(legacy.code, 'workflow-owner-conflict');

  const alternative = unwrap(await first.start({ projectRoot: project, definitionId: 'read-only-example', requestId: 'read-1' }));
  assert.notEqual(alternative.ref.instanceId, started.ref.instanceId);
  const original = legacyPathB;
  await writeFile(join(definitions, 'path-b.yaml'), original.replace('version: 1', 'version: 2'));
  assert.equal(first.lookup(started.ref)?.ref.definitionVersion, 1);
  assert.equal(unwrap(await first.validateDefinition(project, 'path-b')).version, 2);
  assert.equal((await first.submit({ ...started.ref, instanceId: alternative.ref.instanceId }, {
    kind: 'stage-request', source: 'chief', key: 'invalid', stepId: 'impact', attempt: 1,
    sourceTaskId: 'customer', requestDigest: hash('inspect'), dispatch: { text: 'inspect' },
  })).ok, false);
});

test('unsupported Git configuration blocks a write workflow before ownership but leaves the read-only graph available', async t => {
  const { project, dataDir, cleanup } = await fixture(t);
  git(project, 'config', '--local', 'core.autocrlf', 'false');
  const service = new DurableWorkflowService(dataDir);
  cleanup.push(() => service.close());
  const rejected = await service.start({ projectRoot: project, definitionId: 'path-b', requestId: 'write' });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.code, 'workflow-git-protection-unavailable');
    assert.match(rejected.message, /git-config-executable-or-unsupported/);
  }
  assert.deepEqual(service.activeProjections(), []);
  assert.equal(await service.owner(project), undefined);
  await assert.rejects(access(join(project, '.git', 'ans-workflow-ownership.sqlite')), { code: 'ENOENT' });
  assert.equal(unwrap(await service.start({ projectRoot: project, definitionId: 'read-only-example', requestId: 'read' })).status, 'waiting');
});

test('out-of-order reports and closure remain durable until prerequisites and the Worker activity', async t => {
  const { project, dataDir, cleanup } = await fixture(t);
  let service = new DurableWorkflowService(dataDir);
  cleanup.push(() => service.close());
  const ref = unwrap(await service.start({ projectRoot: project, definitionId: 'read-only-example', requestId: 'read-1' })).ref;
  const task = { stage: 'readonly' as const, stageAttempt: 1, executionAttempt: 1, parentTaskId: 'operator', taskId: 'inspect-1', roleId: 'owner' };
  const evidence = unwrap(service.storeEvidence(ref, { report: 'Repository examined' }));
  const operation = { stepId: 'inspect', attempt: 1 };
  const report = { ...operation, kind: 'task-report' as const, source: 'host' as const, key: 'report', task, evidence };
  const request = { ...operation, kind: 'stage-request' as const, source: 'chief' as const, key: 'stage-b1',
    sourceTaskId: 'customer', requestDigest: hash('inspect'), dispatch: { text: 'inspect' } };
  unwrap(await service.submit(ref, report));
  unwrap(await service.submit(ref, request));
  unwrap(await service.submit(ref, { kind: 'readonly-review', source: 'convener', key: 'review', stepId: 'review', attempt: 1, reportKey: 'report', outcome: 'accepted' }));
  assert.equal(service.pendingOutbox().length, 3);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const reportWake = service.pendingOutbox().find(item => item.key === report.key)!;
  assert.equal(service.claimOutbox({ ...reportWake, executionId: 'expired-execution' }), undefined);
  const firstClaim = service.claimOutbox(reportWake)!;
  assert.equal(firstClaim.phase, 'sending');
  assert.equal(firstClaim.attempts, 1);
  assert.equal(service.claimOutbox(reportWake), undefined);
  service.close();
  service = new DurableWorkflowService(dataDir);
  assert.ok(!service.pendingOutbox().some(item => item.key === report.key));
  t.mock.timers.tick(4500);
  const afterCrash = service.pendingOutbox().find(item => item.key === report.key)!;
  assert.equal(afterCrash.phase, 'sending');
  const secondClaim = service.claimOutbox(afterCrash)!;
  service.postponeOutbox(firstClaim, true);
  service.postponeOutbox(secondClaim, false);
  assert.ok(!service.pendingOutbox().some(item => item.key === report.key));
  t.mock.timers.tick(1000);
  const afterUnknown = service.pendingOutbox().find(item => item.key === report.key)!;
  assert.equal(afterUnknown.phase, 'unknown');
  const acknowledged = service.claimOutbox(afterUnknown)!;
  service.postponeOutbox(acknowledged, true);
  service.postponeOutbox(acknowledged, false);
  t.mock.timers.tick(600_000);
  assert.ok(!service.pendingOutbox().some(item => item.key === report.key));
  assert.equal(service.listFacts(ref).find(item => item.fact.key === report.key)?.receipt.state, 'pending');
  const turn0 = { ref, stepId: 'inspect', entry: 0, turn: 0 };
  assert.deepEqual(service.apply(turn0), { entry: 0 });
  assert.equal(service.pendingOutbox().length, 1);
  service.close();
  service = new DurableWorkflowService(dataDir);
  assert.deepEqual(service.getEvidence(ref, evidence), { report: 'Repository examined' });
  assert.equal(unwrap(await service.submit(ref, report)).state, 'pending');
  assert.equal((await service.submit(ref, { ...report, evidence: { ...evidence, path: 'a' } })).ok, false);
  unwrap(await service.submit(ref, { ...operation, kind: 'task-bound', source: 'host', key: 'binding', task }));
  const turn1 = { ...turn0, turn: 1 };
  assert.deepEqual(service.apply(turn1), { next: 'review', entry: 1 });
  assert.deepEqual(service.apply(turn1), { next: 'review', entry: 1 });
  assert.equal(service.apply({ ref, stepId: 'review', entry: 1, turn: 0 }).terminal, 'completed');
  assert.equal(service.lookup(ref)?.status, 'completed');
  assert.equal(service.pendingOutbox().length, 0);
});

test('outbox filters historical ACKs and non-resumable instances before its fair bounded page', async t => {
  const { project, dataDir, cleanup } = await fixture(t);
  const service = new DurableWorkflowService(dataDir);
  const ledger = new DurableLedger(dataDir);
  const sqlite = new DatabaseSync(join(dataDir, 'ans-workflow.sqlite'));
  cleanup.push(() => { sqlite.close(); ledger.close(); service.close(); });
  const start = async (projectRoot: string, requestId: string) => unwrap(await service.start({ projectRoot, definitionId: 'read-only-example', requestId })).ref;
  const active = await start(project, 'active');
  const other = await start((await fixture(t)).project, 'other');
  const offline = await start((await fixture(t)).project, 'offline');
  const terminal = await start((await fixture(t)).project, 'terminal');
  const offset = 115;
  const seed = (instanceId: string, key: string) => ledger.saveFact(instanceId, storedFact({ key, kind: 'stage-request', source: 'chief',
    stepId: 'inspect', attempt: 1, sourceTaskId: 'original-customer', requestDigest: hash(key), dispatch: { text: 'Read project' } }, { key, state: 'pending' }));
  ledger.transaction(() => {
    const old = ledger.instance(terminal.instanceId)!;
    old.status = 'completed';
    ledger.save(old);
    for (let i = 0; i < offset; i++) {
      seed(active.instanceId, 'known-ack-' + i);
      seed(offline.instanceId, 'offline-' + i);
      seed(terminal.instanceId, 'done-' + i);
      seed(active.instanceId, 'new-' + i);
    }
    seed(other.instanceId, 'next-valid');
  });
  sqlite.prepare("UPDATE outbox SET phase='accepted', attempts=2000 WHERE business_key LIKE 'known-ack-%'").run();
  const page = service.pendingOutbox([active.instanceId, other.instanceId, terminal.instanceId]);
  assert.equal(page.length, 100);
  assert.ok(page.slice(0, 2).some(item => item.instanceId === other.instanceId));
  assert.ok(page.every(item => item.key === 'next-valid' || item.key.startsWith('new-')));
  assert.equal(service.listFacts(active).filter(row => row.fact.key.startsWith('known-ack-') && row.receipt.state === 'pending').length, offset);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const unknown = () => service.pendingOutbox([other.instanceId]).find(item => item.key === 'next-valid');
  for (const delay of [500, 1000, 2000, 30_000]) {
    const claim = service.claimOutbox(unknown()!)!;
    service.postponeOutbox(claim, false);
    t.mock.timers.tick(delay - 1);
    assert.equal(unknown(), undefined);
    t.mock.timers.tick(1);
    assert.equal(unknown()?.phase, 'unknown');
  }
  assert.match(service.lookup(other)?.blockedReason ?? '', /尚未确认业务唤醒/);
  service.postponeOutbox(service.claimOutbox(unknown()!)!, true);
  assert.equal(service.lookup(other)?.blockedReason, undefined);
  assert.equal(service.listFacts(other).find(row => row.fact.key === 'next-valid')?.receipt.state, 'pending');
});
