import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createDirectDeliveryLedger, DirectDeliveryLedgerError } from '../../src/provider/direct-delivery/public.ts';
import type { DirectDeliveryLedger } from '../../src/provider/direct-delivery/public.ts';
import type { DirectDelivery } from '../../src/model/direct-delivery.ts';
import { DirectDeliveryService, enqueue, recordDeliveryActivity, settlePlanningContract } from '../../src/service/direct-delivery/public.ts';
import { readPlan } from '../../src/service/direct-delivery/reports.ts';

type Delivery = {
  requirement: string;
  jobs: string[];
  approval?: string;
  commit?: string;
};

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'ans-delivery-ledger-'));
  const dataDir = join(dir, 'data');
  const openLedgers = new Set<DirectDeliveryLedger>();
  const openServices = new Set<DirectDeliveryService>();
  t.after(() => {
    for (const ledger of openLedgers) ledger.close();
    for (const service of openServices) service.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dataDir,
    project: join(dir, 'workspace'),
    openService() {
      const service = new DirectDeliveryService(dataDir);
      openServices.add(service);
      return service;
    },
    closeService(service: DirectDeliveryService) {
      service.dispose();
      openServices.delete(service);
    },
    open() {
      const ledger = createDirectDeliveryLedger(dataDir);
      openLedgers.add(ledger);
      return ledger;
    },
    close(ledger: DirectDeliveryLedger) {
      ledger.close();
      openLedgers.delete(ledger);
    },
  };
}

test('stable request IDs keep original requirements and archived receipts while reserving only one active delivery per project', t => {
  const { project, open } = fixture(t);
  const ledger = open();
  const secondConnection = open();
  const first: Delivery = { requirement: 'original', jobs: ['plan'] };
  const alias = `${project}${sep}.${sep}`;
  assert.deepEqual(ledger.create(project, 'request-one', first), { created: true, value: first });
  assert.deepEqual(secondConnection.create(alias, 'request-one', { requirement: 'retry text', jobs: [] }), { created: false, value: first });
  assert.throws(() => secondConnection.create(project, 'request-two', first),
    (error: unknown) => error instanceof DirectDeliveryLedgerError && error.code === 'active-delivery');

  const completed = ledger.finish<Delivery>(project, 'request-one', state => ({ ...state, jobs: [], commit: 'merged-oid' }));
  assert.equal(ledger.get(project), undefined);
  assert.deepEqual(ledger.latest(project), completed);
  assert.equal(secondConnection.create(project, 'request-two', first).created, true);
  assert.deepEqual(ledger.finish<Delivery>(project, 'request-one', () => assert.fail('Replay mutated a closed delivery.')), completed);
  assert.deepEqual(ledger.request(project, 'request-one'), completed);
  assert.deepEqual(ledger.create(project, 'request-one', first), { created: false, value: completed });
  assert.throws(() => ledger.update<Delivery>(project, () => assert.fail('Stale side effect updated the new delivery.'), 'request-one'),
    { code: 'stale-delivery' });
  assert.deepEqual(secondConnection.get(project), first);
});

test('direct delivery creation runs its validation under the SQLite writer lock and rolls back a rejection', t => {
  const { project, dataDir, open } = fixture(t);
  const ledger = open();
  const competing = new DatabaseSync(join(dataDir, 'direct-delivery.sqlite'));
  const draft = { requirement: 'original', jobs: ['plan'] };
  try {
    assert.throws(() => ledger.create(project, 'rejected', draft, () => {
      assert.throws(() => competing.exec('BEGIN IMMEDIATE'), /database is locked/);
      throw new Error('request conflict');
    }), /request conflict/);
    assert.equal(ledger.request(project, 'rejected'), undefined);
    assert.equal(ledger.create(project, 'accepted', draft).created, true);
  } finally {
    competing.close();
  }
});

test('external submission creates one task, keeps its runtime on replay and can find it after restart', t => {
  const { project, openService, closeService, open } = fixture(t);
  const first = openService();
  const second = openService();
  const ledger = open();
  const request = { id: 'submitted', text: 'First external requirement' };
  const started = first.startExternal(project, 'workspace', 'claude', request);
  assert.ok(started.ok);
  assert.deepEqual(started.value.inputs, [request]);
  assert.equal(started.value.jobs.length, 1);
  const original = ledger.snapshot(project);
  assert.deepEqual(second.startExternal(project, 'workspace', 'codex', request), started);
  assert.deepEqual(second.startExternal(project, 'workspace', 'claude', { ...request, text: 'Changed requirement' }),
    { ok: false, code: 'request-conflict' });
  assert.deepEqual(second.startExternal(project, 'workspace', 'claude', { ...request, id: 'new' }),
    { ok: false, code: 'active-task' });
  assert.throws(() => second.start(project, 'workspace', 'claude', request), /请求标识/);
  assert.deepEqual(ledger.snapshot(project), original);
  assert.deepEqual(second.findExternal(project, 'other-workspace', request.id, 'requestId'), { ok: false, code: 'task-not-found' });
  assert.deepEqual(second.findExternal(project + '-other', 'workspace', started.value.id, 'taskId'), { ok: false, code: 'task-not-found' });

  const closed = first.close(started.value, 'canceled');
  closeService(first);
  closeService(second);
  const restarted = openService();
  const next = restarted.startExternal(project, 'workspace', 'codex', { id: 'second-task', text: 'Second requirement' });
  assert.ok(next.ok);
  assert.notEqual(next.value.id, started.value.id);
  assert.deepEqual(restarted.startExternal(project, 'workspace', 'codex', request), { ok: true, value: closed });
  assert.deepEqual(restarted.findExternal(project, 'workspace', request.id, 'requestId'), { ok: true, value: closed });
  assert.deepEqual(restarted.findExternal(project, 'workspace', started.value.id, 'taskId'), { ok: true, value: closed });
  assert.deepEqual(restarted.current(project), next.value);
});

test('external revisions retain their original target and never feed a closed task request into the next task', t => {
  const { project, openService, open } = fixture(t);
  const service = openService();
  const second = openService();
  const ledger = open();
  const original = service.start(project, 'workspace', 'claude', { id: 'desktop-original', text: 'Initial requirement' });
  const addition = { id: 'revised', text: 'An updated requirement' };
  assert.deepEqual(second.reviseExternal(project, 'other-workspace', original.id, addition),
    { ok: false, code: 'task-not-found' });
  assert.deepEqual(second.reviseExternal(project, 'workspace', original.id, original.inputs[0]!),
    { ok: false, code: 'request-conflict' });
  const revised = second.reviseExternal(project, 'workspace', original.id, addition);
  assert.ok(revised.ok);
  assert.deepEqual(revised.value.inputs, [...original.inputs, addition]);
  assert.deepEqual(revised.value.jobs.map(({ status }) => status), ['done', 'queued']);
  const snapshot = ledger.snapshot(project);
  assert.deepEqual(service.reviseExternal(project, 'workspace', original.id, addition), revised);
  assert.deepEqual(service.startExternal(project, 'workspace', 'claude', addition), { ok: false, code: 'request-conflict' });
  assert.throws(() => service.start(project, 'workspace', 'claude', addition), /请求标识/);
  assert.deepEqual(ledger.snapshot(project), snapshot);

  const closed = service.close(original, 'canceled');
  assert.throws(() => service.start(project, 'workspace', 'claude', addition), /请求标识/);
  const next = second.start(project, 'workspace', 'claude', { id: 'desktop-next', text: 'New task' });
  assert.deepEqual(second.reviseExternal(project, 'workspace', original.id, addition), { ok: true, value: closed });
  assert.deepEqual(second.findExternal(project, 'workspace', addition.id, 'requestId'), { ok: true, value: closed });
  assert.deepEqual(second.reviseExternal(project, 'workspace', original.id, { ...addition, text: 'Changed' }),
    { ok: false, code: 'request-conflict' });
  assert.deepEqual(second.reviseExternal(project, 'workspace', next.id, addition), { ok: false, code: 'request-conflict' });
  assert.deepEqual(second.reviseExternal(project, 'workspace', original.id, { ...addition, id: 'never-used' }),
    { ok: false, code: 'task-closed' });
  assert.deepEqual(service.current(project), next);
});

test('external request lookup respects desktop history and reports IDs reused across legacy tasks as ambiguous', t => {
  const { project, openService } = fixture(t);
  const service = openService();
  const first = service.start(project, 'workspace', 'claude', { id: 'first-desktop', text: 'First requirement' });
  const duplicate = { id: 'desktop-supplement', text: 'Supplement' };
  service.start(project, 'workspace', 'claude', duplicate);
  const closed = service.close(first, 'canceled');
  assert.deepEqual(service.findExternal(project, 'workspace', duplicate.id, 'requestId'), { ok: true, value: closed });
  assert.deepEqual(service.startExternal(project, 'workspace', 'claude', duplicate), { ok: false, code: 'request-conflict' });
  const second = service.start(project, 'workspace', 'claude', { id: 'second-desktop', text: 'Second requirement' });
  const supplemented = service.start(project, 'workspace', 'claude', { ...duplicate, text: 'Second supplement' });
  assert.deepEqual(service.findExternal(project, 'workspace', duplicate.id, 'requestId'), { ok: false, code: 'request-conflict' });
  assert.deepEqual(service.reviseExternal(project, 'workspace', second.id, duplicate), { ok: false, code: 'request-conflict' });
  assert.deepEqual(service.findExternal(project, 'workspace', first.id, 'taskId'), { ok: true, value: closed });
  assert.deepEqual(service.current(project), supplemented);
});

test('approval and next jobs commit together, failed mutations roll back, and restored delivery resumes the latest revision', t => {
  const { project, open, close } = fixture(t);
  const ledger = open();
  const concurrent = open();
  const first: Delivery = { requirement: 'original', jobs: ['plan'] };
  ledger.create(project, 'request-one', first);
  const before = ledger.snapshot<Delivery>(project);
  assert.ok(before);

  assert.throws(() => ledger.update<Delivery>(project, state => {
    state.jobs.push('incomplete');
    throw new Error('decision failed');
  }), /decision failed/);
  assert.deepEqual(concurrent.snapshot(project), before);

  const approved = concurrent.compareAndSwap<Delivery>(project, before, state => ({ ...state, approval: 'accepted', jobs: ['worker-a', 'worker-b'] }));
  assert.equal(approved.revision, before.revision + 1);
  assert.throws(() => ledger.compareAndSwap<Delivery>(project, before, () => assert.fail('Stale revision callback ran.')), { code: 'stale-delivery' });
  close(concurrent);
  close(ledger);

  const restarted = open();
  assert.deepEqual(restarted.active(), [approved]);
  assert.deepEqual(restarted.get(project), { ...first, approval: 'accepted', jobs: ['worker-a', 'worker-b'] });
});

test('the selected project view exposes only active Worker jobs and clears activity on closing the delivery', t => {
  const { project, openService } = fixture(t);
  const service = openService();
  const first = service.start(project, 'project-one', 'claude', { id: 'request', text: 'First project' });
  const otherProject = `${project}-other`;
  const other = service.start(otherProject, 'project-two', 'claude', { id: 'request', text: 'Second project' });
  service.modify(other, current => {
    current.jobs.push({ id: 'worker-other', kind: 'worker', verificationVersion: 3, role: 'unrelated', title: 'Other project', status: 'active', attempt: 1 });
  });
  service.modify(first, current => {
    Object.assign(current.jobs[0]!, { role: 'worker-looks-active', status: 'active' });
    current.jobs.push(
      { id: 'active-a', kind: 'worker', verificationVersion: 3, role: 'arithmetic', title: 'First active', status: 'active', attempt: 1 },
      { id: 'active-b', kind: 'worker', verificationVersion: 3, role: 'formatting', title: 'Second active', status: 'active', attempt: 1 },
      { id: 'queued', kind: 'worker', verificationVersion: 3, role: 'worker-queued', title: 'Queued', status: 'queued', attempt: 0 },
      { id: 'attention', kind: 'worker', verificationVersion: 3, role: 'worker-attention', title: 'Attention needed', status: 'attention', attempt: 1 },
      { id: 'done', kind: 'worker', verificationVersion: 3, role: 'worker-done', title: 'Completed', status: 'done', attempt: 1 },
    );
    recordDeliveryActivity(current, 'worker-assigned', 'active-a', 'arithmetic');
    recordDeliveryActivity(current, 'worker-assigned', 'active-a', 'arithmetic');
  });

  assert.deepEqual(service.view(project)?.activeWorkers, [{ id: 'active-a', role: 'arithmetic' }, { id: 'active-b', role: 'formatting' }]);
  assert.deepEqual(service.view(otherProject)?.activeWorkers, [{ id: 'worker-other', role: 'unrelated' }]);
  assert.equal(service.view(project)?.activity?.length, 1);
  assert.deepEqual(service.view(otherProject)?.activity, []);
  service.close(first, 'canceled');
  const closed = service.view(project);
  assert.deepEqual(closed?.activeWorkers, []);
  assert.equal(closed?.jobs.find(job => job.id === 'active-a')?.status, 'active');
  assert.equal(closed?.canStart, true);
  assert.deepEqual(closed?.activity?.map(row => row.kind), ['worker-assigned', 'closed']);
  assert.equal(service.view(otherProject)?.activeWorkers.length, 1);
});

test('pre-timeline ledgers remain readable without treating superseded jobs or stale leases as activity', t => {
  const { project, open, openService } = fixture(t);
  const ledger = open();
  const old: DirectDelivery = { id: 'prior-delivery', requestId: 'prior-request', projectRoot: project, identity: 'root', runtime: 'claude',
    inputs: [{ id: 'prior-request', text: 'Old client request' }], decisions: [], jobs: [
      { id: 'superseded', kind: 'planning', role: '规划', title: 'Old plan', status: 'done', attempt: 0 },
      { id: 'stale-verifier', kind: 'verification', role: '验收', title: 'Old run', status: 'active', attempt: 1, lease: 'stale', turnId: 'previous' },
      { id: 'stale-executor', kind: 'assignment', role: '执行', title: 'Old dispatch', status: 'active', attempt: 1, lease: 'stale-execution' },
    ], approval: { id: 'prior-issue', kind: 'issue', summary: 'Old issue', options: [{ id: 'cancel', label: 'End' }] } };
  ledger.create(project, old.requestId, old);
  const service = openService();
  const before = service.view(project);
  assert.deepEqual(before?.activity, [{ id: 'prior-issue', kind: 'issue' }]);
  assert.deepEqual(before?.rolesActivity, { planning: false, execution: false, verification: false });
  assert.equal(before?.jobs[0]?.kind, 'planning');
  const transitioned = service.decide(old, 'prior-issue', 'cancel', '', 'customer', () => {});
  const after = service.view(project);
  assert.equal(transitioned.closed, 'canceled');
  assert.deepEqual(after?.activity?.map(row => row.kind), ['issue', 'decision-customer', 'closed']);
  assert.equal(after?.activity?.[1]?.id, 'prior-issue:decision');
});

test('adding, expanding, and transferring project roles require a new approval, while a canceled draft preserves existing roles', t => {
  const { project, openService, open } = fixture(t);
  const service = openService();
  const ledger = open();
  const submit = (id: string, roles: { id: string; duty: string; writePaths: string[] }[], identity = 'project-one') => {
    // Replay the original grouped planning protocol with the real persisted roster.
    const uuid = randomUUID();
    const old: DirectDelivery = { id: 'direct-' + uuid.slice(0, 14) + '8' + uuid.slice(15), requestId: id,
      projectRoot: project, identity, runtime: 'claude', verificationVersion: 3, reviewRule: 3, selfTestProfile: 'worker-test/v1',
      inputs: [{ id, text: id }], jobs: [], decisions: [], activity: [], approvedRoleRoster: service.approvedRoles(project, identity) };
    enqueue(old, 'planning', '规划', '起草执行契约');
    assert.equal(ledger.create(project, id, old).created, true);
    const value = service.start(project, identity, 'claude', { id, text: id });
    const draft = readPlan(JSON.stringify({
      schemaVersion: 1, objectives: ['One scoped request'], outOfScope: [], roles,
      workItems: roles.map((role, index) => ({ id: 'item-' + index, roleId: role.id, dependsOn: [], paths: role.writePaths })),
      acceptance: [{ id: 'AC-1', behavior: 'Check the changed candidate.', scope: 'verification',
        capability: 'module-inspection', source: 'candidate-file', evidence: ['file'], paths: [roles[0]!.writePaths[0]] }],
      reviewTeams: [{ id: 'review-candidate', duty: 'Inspect the changed file', criterionIds: ['AC-1'] }],
    }), () => true, false, value.selfTestProfile, 'initial');
    return service.modify(value, current => settlePlanningContract(current, draft, current.jobs[0]!.id));
  };
  const firstRoles = [{ id: 'worker-alpha', duty: 'Implement alpha', writePaths: ['a.js', 'helper.js'] },
    { id: 'worker-beta', duty: 'Implement beta', writePaths: ['b.js'] }];
  const first = submit('first', firstRoles);
  assert.equal(first.approval?.kind, 'contract');
  assert.equal(first.approvedRoleRoster, undefined);
  const approved = service.decide(first, first.approval!.id, 'approve', '', 'customer', () => assert.fail());
  assert.deepEqual(approved.approvedRoleRoster?.roles, firstRoles);
  assert.throws(() => service.close(approved, 'delivered'), /Missing current verification report/);
  service.close(approved, 'canceled');

  const expansion = submit('expansion', [{ ...firstRoles[0]!, writePaths: ['new.js'] }]);
  assert.equal(expansion.approval?.kind, 'contract');
  assert.match(expansion.approval?.details ?? '', /worker-alpha 新增写域 · new\.js/);
  service.decide(expansion, expansion.approval!.id, 'cancel', '', 'customer', () => assert.fail());

  const transfer = submit('transfer', [{ id: 'worker-gamma', duty: 'Maintain helper', writePaths: ['helper.js'] }]);
  assert.equal(transfer.approval?.kind, 'contract');
  assert.deepEqual(transfer.approvedRoleRoster?.roles, firstRoles);
  assert.match(transfer.approval?.details ?? '', /新增 worker-gamma · helper\.js/);
  assert.match(transfer.approval?.details ?? '', /worker-alpha 移除写域 · helper\.js/);
  const transferred = service.decide(transfer, transfer.approval!.id, 'approve', '', 'delegated', () => assert.fail());
  assert.deepEqual(transferred.approvedRoleRoster?.roles.map(role => [role.id, role.writePaths]),
    [['worker-alpha', ['a.js']], ['worker-beta', ['b.js']], ['worker-gamma', ['helper.js']]]);
  assert.throws(() => service.close(transferred, 'delivered'), /Missing current verification report/);
  service.close(transferred, 'canceled');

  const other = submit('replacement', [firstRoles[0]!], 'replacement-identity');
  assert.equal(other.approvedRoleRoster, undefined);
  assert.equal(other.approval?.kind, 'contract');
  assert.equal(other.contract, undefined);
});
