import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createDirectDeliveryLedger, DirectDeliveryLedgerError } from '../../src/provider/direct-delivery/public.ts';
import type { DirectDeliveryLedger } from '../../src/provider/direct-delivery/public.ts';
import { DirectDeliveryService } from '../../src/service/direct-delivery/public.ts';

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
    project: join(dir, 'workspace'),
    openService() {
      const service = new DirectDeliveryService(dataDir);
      openServices.add(service);
      return service;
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
    current.jobs.push({ id: 'worker-other', kind: 'worker', role: 'unrelated', title: 'Other project', status: 'active', attempt: 1 });
  });
  service.modify(first, current => {
    Object.assign(current.jobs[0]!, { role: 'worker-looks-active', status: 'active' });
    current.jobs.push(
      { id: 'active-a', kind: 'worker', role: 'arithmetic', title: 'First active', status: 'active', attempt: 1 },
      { id: 'active-b', kind: 'worker', role: 'formatting', title: 'Second active', status: 'active', attempt: 1 },
      { id: 'queued', kind: 'worker', role: 'worker-queued', title: 'Queued', status: 'queued', attempt: 0 },
      { id: 'attention', kind: 'worker', role: 'worker-attention', title: 'Attention needed', status: 'attention', attempt: 1 },
      { id: 'done', kind: 'worker', role: 'worker-done', title: 'Completed', status: 'done', attempt: 1 },
    );
  });

  assert.deepEqual(service.view(project)?.activeWorkers, [{ id: 'active-a', role: 'arithmetic' }, { id: 'active-b', role: 'formatting' }]);
  assert.deepEqual(service.view(otherProject)?.activeWorkers, [{ id: 'worker-other', role: 'unrelated' }]);
  service.close(first, 'canceled');
  const closed = service.view(project);
  assert.deepEqual(closed?.activeWorkers, []);
  assert.equal(closed?.jobs.find(job => job.id === 'active-a')?.status, 'active');
  assert.equal(closed?.canStart, true);
  assert.equal(service.view(otherProject)?.activeWorkers.length, 1);
});
