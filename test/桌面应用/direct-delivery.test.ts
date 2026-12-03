import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { DesktopDirectDelivery, type DirectDeliveryProjectPorts } from '../../app/desktop/direct-delivery.ts';
import { createDirectFilePort } from '../../app/desktop/direct-delivery-files.ts';
import { DirectRoleRunError, type DirectRoleInput } from '../../app/desktop/direct-delivery-roles.ts';
import type { DirectDelivery, DirectDeliveryResult, DirectDeliveryView } from '../../src/model/direct-delivery.ts';
import { deliveryView, deriveExecutionContract, readPlan, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { createDirectDeliveryLedger } from '../../src/provider/direct-delivery/public.ts';

const roles = [
  { id: 'worker-alpha', duty: 'Implement arithmetic', writePaths: ['alpha.js'] },
  { id: 'worker-beta', duty: 'Implement formatting', writePaths: ['beta.js'] },
];
const items = roles.map((role, index) => ({ id: index ? 'item-beta' : 'item-alpha', roleId: role.id, dependsOn: [], paths: role.writePaths }));
const plan = {
  schemaVersion: 1, objectives: ['Deliver both modules'], outOfScope: [], roles, workItems: items,
  acceptance: [
    { id: 'AC-1', behavior: 'Both JavaScript modules expose their expected functions.', scope: 'verification', capability: 'module-inspection',
      source: 'candidate-file', evidence: ['file'], paths: ['alpha.js', 'beta.js'] },
    { id: 'AC-2', behavior: 'The arithmetic module passes syntax checking.', scope: 'self-test', capability: 'module-shell',
      source: 'task-command', evidence: ['command-receipt'], workItemId: 'item-alpha' },
  ],
};

function value(result: DirectDeliveryResult): DirectDeliveryView {
  if (!result.ok) assert.fail(`${result.code} · ${result.message}`);
  assert.ok(result.value);
  return result.value;
}

async function observe(host: DesktopDirectDelivery, root: string, check: (current: DirectDeliveryView) => boolean): Promise<DirectDeliveryView> {
  for (let count = 0; count < 300; count++) {
    const current = value(await host.read(root));
    if (check(current)) return current;
    await setTimeout(20);
  }
  assert.fail(JSON.stringify(await host.read(root)));
}

async function fixture(t: TestContext) {
  const temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'ans-direct-test-')));
  const root = path.join(temporary, 'profile');
  const projectRoot = path.join(temporary, 'project');
  await mkdir(projectRoot);
  const hosts = new Set<DesktopDirectDelivery>();
  t.after(async () => {
    await Promise.all([...hosts].map(host => host.close()));
    await rm(temporary, { recursive: true, force: true });
  });
  const ports: DirectDeliveryProjectPorts = { project: { projectRoot, skillRoot: projectRoot, roles: {} },
    shellOperatorChannel: async () => ({ outcome: 'allow', operatorId: 'test fixture' }) };
  return { projectRoot, root, ports, open(runRole: (input: DirectRoleInput) => Promise<string>) {
    const host = new DesktopDirectDelivery({ root, runRole, files: createDirectFilePort(root, { windowsLocalAppData: temporary }) });
    hosts.add(host);
    return host;
  } };
}

function roleFixture({ failFirstPlanning = false, badHash = false, oldCandidate = false, partialEvidence = false,
  beforeReply }: { failFirstPlanning?: boolean; badHash?: boolean; oldCandidate?: boolean; partialEvidence?: boolean;
    beforeReply?: (input: DirectRoleInput) => Promise<void> } = {}) {
  let planning = 0;
  let verifying = 0;
  let simultaneous = 0;
  let maxSimultaneous = 0;
  const workerPaths = new Set<string>();
  const workerTurns: string[] = [];
  const testRuns: string[] = [];
  const requestedRoles = [{ ...roles[0]!, writePaths: partialEvidence ? ['alpha.js', 'alpha-extra.js'] : ['alpha.js'] }, roles[1]!];
  const requestedItems = [{ ...items[0]!, paths: requestedRoles[0]!.writePaths }, items[1]!];
  return { check() { return { planning, verifying, maxSimultaneous, workerPaths, workerTurns, testRuns }; },
    async run(input: DirectRoleInput): Promise<string> {
      const turnId = randomUUID();
      input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
      await beforeReply?.(input);
      if (input.roleId === 'chief') {
        assert.match(input.prompt, /original request/);
        planning++;
        if (failFirstPlanning && planning === 1) return 'no JSON';
        if (failFirstPlanning) assert.match(input.prompt, /前次应用反馈/);
        return JSON.stringify({ ...plan, roles: requestedRoles, workItems: requestedItems });
      }
      if (input.roleId === 'convener') {
        const selected = input.prompt.includes('只安排原属主补证') ? requestedItems.slice(0, 1) : requestedItems;
        return JSON.stringify({ assignments: selected.map(item => ({ itemId: item.id, instructions: 'Use the approved path.' })) });
      }
      if (input.roleId === 'verifier') {
        verifying++;
        const candidate = /^实际 candidate：([a-f0-9]+)$/m.exec(input.prompt)?.[1];
        const raw = /^应用核对的逐项证据和缺项：(.+)$/m.exec(input.prompt)?.[1];
        assert.ok(candidate && raw);
        const proofs = JSON.parse(raw) as { criterionId: string; proofs: { id: string }[]; missing: string[] }[];
        return JSON.stringify({ candidate: oldCandidate && verifying === 1 ? 'earlier-candidate' : candidate, summary: 'Verified direct delivery.',
          rows: proofs.map(proof => ({ id: proof.criterionId, status: 'pass', detail: 'Checked actual bytes and matching claims.',
            evidence: proof.proofs.map(item => item.id) })) });
      }
      assert.ok(input.worker);
      const worker = input.worker;
      const evidenceOnly = input.prompt.includes('不能写任何文件');
      workerTurns.push(input.roleId);
      workerPaths.add(worker.root);
      simultaneous++;
      maxSimultaneous = Math.max(maxSimultaneous, simultaneous);
      await setTimeout(35);
      if (partialEvidence && evidenceOnly) assert.deepEqual(worker.paths, ['alpha-extra.js']);
      for (const relative of worker.paths) {
        const file = path.join(worker.root, relative);
        const content = relative === 'alpha.js' ? 'function sum(a, b) { return a + b; }\n' : relative === 'alpha-extra.js'
          ? 'function multiply(a, b) { return a * b; }\n' : 'function format(n) { return String(n); }\n';
        const digest = createHash('sha256').update(content).digest('hex');
        const claim = await worker.claimFileWrite({ targetPath: file, operation: 'write', operationId: randomUUID(), contentSha256: digest, signal: input.signal });
        if (evidenceOnly) assert.equal(claim.ok, false);
        else {
          assert.ok(claim.ok);
          await writeFile(file, content);
          await claim.value.finish('succeeded', 'fixture observed');
        }
        if (relative === 'alpha.js' || (relative === 'alpha-extra.js' && evidenceOnly)) {
          execFileSync(process.execPath, ['--check', file], { windowsHide: true });
          testRuns.push(relative);
          await input.onSelfTest?.({ ...{ turnId, roleId: input.roleId, toolCallId: randomUUID(), cwd: worker.root },
            argv: ['node', '--check', relative], reviewedBy: 'customer', outcome: { exitCode: 0 }, writeAuditPassed: true,
            process: { started: true }, inputPath: relative, inputSha256: badHash ? '0'.repeat(64) : digest });
        }
      }
      simultaneous--;
      return '{"summary":"Worker completed the scoped item."}';
    },
  };
}

test('direct work uses one approval per gate, independent parallel copies, and an idempotent file delivery without Git', async t => {
  const fx = await fixture(t);
  const planning = Promise.withResolvers<void>();
  const assigning = Promise.withResolvers<void>();
  const working = Promise.withResolvers<void>();
  const verifying = Promise.withResolvers<void>();
  const gates = new Map([['chief', planning.promise], ['convener', assigning.promise], ['worker', working.promise], ['verifier', verifying.promise]]);
  let startedWorkers = 0;
  const runner = roleFixture({ failFirstPlanning: true, oldCandidate: true, beforeReply: async input => {
    if (input.worker) startedWorkers++;
    const gate = gates.get(input.worker ? 'worker' : input.roleId);
    if (gate) await Promise.race([gate, new Promise<void>(resolve => {
      if (input.signal?.aborted) resolve();
      else input.signal?.addEventListener('abort', () => resolve(), { once: true });
    })]);
  } });
  const initial = fx.open(runner.run);
  const input = { projectRoot: fx.projectRoot, requestId: 'original-input', requirement: 'original request\r\nexact bytes', runtime: 'claude' as const };
  const started = value(await initial.start(input, fx.ports));
  assert.deepEqual(started.rolesActivity, { planning: false, execution: false, verification: false });
  assert.equal(value(await initial.start(input, fx.ports)).id, started.id);
  assert.equal((await initial.start({ ...input, requirement: 'changed same request' }, fx.ports)).ok, false);
  const planningTurn = await observe(initial, fx.projectRoot, view => view.rolesActivity?.planning === true);
  assert.deepEqual(planningTurn.activity?.map(row => row.kind), ['planning-started']);
  planning.resolve();
  const draft = await observe(initial, fx.projectRoot, view => view.approval?.kind === 'contract');
  assert.deepEqual(draft.rolesActivity, { planning: false, execution: false, verification: false });
  assert.deepEqual(draft.activity?.map(row => row.kind), ['planning-started', 'planning-completed', 'contract-approval']);
  assert.equal(draft.activity?.at(-1)?.id, draft.approval?.id);
  assert.equal(draft.requirement, input.requirement);
  assert.deepEqual(runner.check().workerTurns, []);
  await assert.rejects(lstat(path.join(fx.projectRoot, 'alpha.js')), { code: 'ENOENT' });
  await initial.close();

  const reopened = fx.open(runner.run);
  let selected = true;
  const selectedPorts = { ...fx.ports, isCurrent: () => selected };
  const inherited = value(await reopened.resume(selectedPorts));
  assert.equal(inherited.approval?.id, draft.approval?.id);
  assert.deepEqual(inherited.activity, draft.activity);
  value(await reopened.decide(fx.projectRoot, inherited.id, draft.approval!.id, 'approve', '', selectedPorts));
  value(await reopened.decide(fx.projectRoot, inherited.id, draft.approval!.id, 'approve', '', selectedPorts));
  assert.equal((await reopened.decide(fx.projectRoot, inherited.id, draft.approval!.id, 'cancel', '', selectedPorts)).ok, false);
  const assignment = await observe(reopened, fx.projectRoot, view => view.jobs.some(job => job.kind === 'assignment' && job.status === 'active'));
  assert.deepEqual(assignment.rolesActivity, { planning: false, execution: true, verification: false });
  assert.deepEqual(assignment.activeWorkers, []);
  const withoutLease = fx.open(async () => assert.fail('A read-only snapshot must not open a model session.'));
  assert.equal(value(await withoutLease.read(fx.projectRoot)).rolesActivity?.execution, false);
  await withoutLease.close();
  selected = false;
  assert.equal(value(await reopened.read(fx.projectRoot)).rolesActivity?.execution, false);
  selected = true;
  assigning.resolve();
  const workerTurns = await observe(reopened, fx.projectRoot, view => view.activeWorkers.length === 2 && startedWorkers === 2);
  assert.equal(workerTurns.rolesActivity?.execution, false);
  working.resolve();
  const verificationTurn = await observe(reopened, fx.projectRoot, view => view.rolesActivity?.verification === true);
  assert.equal(verificationTurn.rolesActivity?.planning, false);
  assert.equal(verificationTurn.rolesActivity?.execution, false);
  assert.equal(verificationTurn.verification, undefined);
  assert.deepEqual(verificationTurn.activity?.map(row => row.kind), ['planning-started', 'planning-completed', 'contract-approval',
    'decision-customer', 'worker-assigned', 'worker-assigned', 'worker-reported', 'worker-reported', 'verification-started']);
  assert.deepEqual(verificationTurn.activity?.filter(row => row.kind === 'worker-assigned').map(row => row.role), ['worker-alpha', 'worker-beta']);
  verifying.resolve();
  const report = await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.deepEqual(report.rolesActivity, { planning: false, execution: false, verification: false });
  assert.equal(report.activity?.at(-2)?.kind, 'verification-passed');
  assert.deepEqual(report.activity?.at(-1), { kind: 'delivery-approval', id: report.approval?.id });
  assert.deepEqual(report.jobs.filter(job => job.kind === 'worker').map(({ paths, result }) => ({ paths, result })), [
    { paths: ['alpha.js'], result: '已核对 1 个文件的变更回交。' },
    { paths: ['beta.js'], result: '已核对 1 个文件的变更回交。' },
  ]);
  assert.deepEqual(report.verification?.rows, plan.acceptance.map(({ id, behavior }) =>
    ({ id, behavior, status: 'pass', detail: 'Checked actual bytes and matching claims.' })));
  const evidenceLedger = createDirectDeliveryLedger(fx.root);
  try {
    const current = evidenceLedger.get<DirectDelivery>(fx.projectRoot)!;
    assert.equal(report.verification?.candidate, current.integrated?.snapshot.id);
    assert.equal(report.verification?.summary, current.verification?.summary);
    assert.equal(deliveryView({ ...current, verification: { ...current.verification!, candidate: 'previous' } }).verification, undefined);
    assert.equal(deliveryView({ ...current, verification: { ...current.verification!, summary: 'Unregistered report' } }).verification, undefined);
    const worker = current.jobs.find(job => job.kind === 'worker')!;
    const wrongBinding = { ...worker.binding!, deliveryId: 'different-delivery', paths: ['different-project.js'] };
    const view = deliveryView({ ...current, jobs: [{ ...worker, binding: wrongBinding,
      workerReceipt: { ...worker.workerReceipt!, binding: wrongBinding } }] });
    assert.deepEqual(view.jobs[0]?.paths, ['alpha.js']);
    assert.equal(view.jobs[0]?.result, undefined);
  } finally { evidenceLedger.close(); }
  assert.equal(runner.check().maxSimultaneous, 2);
  assert.equal(runner.check().workerPaths.size, 2);
  assert.equal(runner.check().planning, 2);
  assert.equal(runner.check().verifying, 2);
  await assert.rejects(lstat(path.join(fx.projectRoot, 'alpha.js')), { code: 'ENOENT' });

  const conflict = path.join(fx.projectRoot, 'alpha.js');
  await writeFile(conflict, 'actual external edit');
  value(await reopened.decide(fx.projectRoot, report.id, report.approval!.id, 'approve', '', fx.ports));
  const intervention = await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.deepEqual(intervention.activity?.at(-1), { kind: 'issue', id: intervention.approval?.id });
  assert.equal(await readFile(conflict, 'utf8'), 'actual external edit');
  assert.deepEqual(intervention.approval?.options.map(option => option.id), ['retry']);
  assert.equal((await reopened.decide(fx.projectRoot, intervention.id, intervention.approval!.id, 'cancel', '', fx.ports)).ok, false);
  await reopened.close();

  await unlink(conflict);
  const resumed = fx.open(runner.run);
  const pending = value(await resumed.resume(fx.ports));
  assert.equal(pending.approval?.id, intervention.approval?.id);
  value(await resumed.retry(fx.projectRoot, intervention.approval!.jobId!, fx.ports));
  const finished = await observe(resumed, fx.projectRoot, view => !!view.receipt);
  assert.deepEqual(finished.receipt?.files, ['alpha.js', 'beta.js']);
  assert.deepEqual(finished.rolesActivity, { planning: false, execution: false, verification: false });
  assert.deepEqual(finished.activity?.at(-1), { kind: 'delivered', id: finished.receipt?.digest });
  assert.equal(new Set(finished.activity?.map(row => row.id)).size, finished.activity?.length);
  assert.ok(!JSON.stringify(finished.activity).includes(input.requirement));
  assert.match(await readFile(conflict, 'utf8'), /function sum/);
  assert.deepEqual(runner.check().workerTurns.sort(), ['worker-alpha', 'worker-beta']);
  await assert.rejects(lstat(path.join(fx.projectRoot, '.git')), { code: 'ENOENT' });
  assert.equal(value(await resumed.start(input, fx.ports)).receipt?.digest, finished.receipt?.digest);
});

test('an interrupted model request leaves a decision on the same work order and resumes only on explicit retry', async t => {
  const fx = await fixture(t);
  let started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  const host = fx.open(async input => {
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    started();
    return new Promise((_resolve, reject) => input.signal?.addEventListener('abort', () => reject(new DirectRoleRunError('interrupted', true, 'stopped')), { once: true }));
  });
  const first = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'original-input', requirement: 'original request', runtime: 'claude' }, fx.ports));
  await sent;
  await host.close();
  const runner = roleFixture();
  const reopened = fx.open(runner.run);
  value(await reopened.resume(fx.ports));
  const interrupted = await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.equal(interrupted.approval?.jobId, first.jobs[0]?.id);
  assert.match(interrupted.approval?.details ?? '', /未|没有收到/);
  assert.equal(runner.check().planning, 0);
  value(await reopened.retry(fx.projectRoot, first.jobs[0]!.id, fx.ports));
  const draft = await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'contract');
  assert.equal(draft.id, first.id);
  assert.equal(draft.jobs.length, 1);
  assert.equal(runner.check().planning, 1);
});

test('a new delivery adopts legacy approved project roles and keeps the Worker within the current work item', async t => {
  const fx = await fixture(t);
  const existing = {
    ...plan, roles: [{ ...roles[0]!, writePaths: ['alpha.js', 'alpha-extra.js'] }, roles[1]!],
    workItems: [{ ...items[0]!, paths: ['alpha.js', 'alpha-extra.js'] }, items[1]!],
  };
  const signed = readPlan(JSON.stringify(existing), () => true, true);
  const stat = await lstat(fx.projectRoot);
  const identity = receiptDigest([fx.projectRoot, stat.dev, stat.ino, stat.birthtimeMs]);
  const archive = createDirectDeliveryLedger(fx.root);
  const historical: DirectDelivery = { id: 'previous-delivery', requestId: 'historical-request',
    projectRoot: fx.projectRoot, identity, runtime: 'claude', inputs: [{ id: 'historical-request', text: 'Existing project' }],
    jobs: [], decisions: [{ id: 'historical-approval', option: 'approve', actor: 'customer', at: new Date(0).toISOString() }],
    contract: { value: signed.contract, digest: signed.digest, decisionId: 'historical-approval' }, closed: 'delivered' };
  archive.create(fx.projectRoot, historical.requestId, historical);
  archive.finish(fx.projectRoot, historical.requestId, () => historical);
  archive.close();

  const candidate = { ...plan, objectives: ['Apply a narrow follow-up'], roles: [{ ...roles[0]!, duty: 'A different draft duty' }],
    workItems: [items[0]!], acceptance: [{ ...plan.acceptance[0]!, paths: ['alpha.js'] }] };
  const normal = roleFixture();
  let publishedVersion: string | undefined;
  const documents = path.join(fx.projectRoot, '.ans', 'roles');
  const host = fx.open(async input => {
    if (input.roleId === 'verifier') return normal.run(input);
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') {
      assert.match(input.prompt, /worker-alpha.*alpha\.js.*alpha-extra\.js/);
      assert.match(input.prompt, /worker-beta/);
      const pointer = JSON.parse(await readFile(path.join(documents, 'current.json'), 'utf8'));
      assert.deepEqual(pointer.roles, ['worker-alpha', 'worker-beta']);
      publishedVersion = pointer.version;
      for (const role of deriveExecutionContract(signed.contract).roles) for (const document of role.documents) {
        const file = path.join(documents, pointer.version, role.roleId, path.posix.basename(document.path));
        assert.equal(await readFile(file, 'utf8'), document.content);
      }
      return JSON.stringify(candidate);
    }
    if (input.roleId === 'convener') return '{"assignments":[{"itemId":"item-alpha","instructions":"Change only alpha.js"}]}';
    assert.equal(input.roleId, 'worker-alpha');
    assert.ok(input.worker);
    assert.equal(input.worker.duty, 'Implement arithmetic');
    assert.deepEqual(input.worker.paths, ['alpha.js']);
    const content = 'export const revised = true;\n';
    const contentSha256 = createHash('sha256').update(content).digest('hex');
    const forbidden = await input.worker.claimFileWrite({ targetPath: path.join(input.worker.root, 'alpha-extra.js'),
      operation: 'write', operationId: randomUUID(), contentSha256, signal: input.signal });
    assert.equal(forbidden.ok, false);
    const targetPath = path.join(input.worker.root, 'alpha.js');
    const claim = await input.worker.claimFileWrite({ targetPath, operation: 'write', operationId: randomUUID(), contentSha256, signal: input.signal });
    assert.ok(claim.ok);
    await writeFile(targetPath, content);
    await claim.value.finish('succeeded', 'fixture observed');
    return '{"summary":"Applied narrow change."}';
  });
  const request = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'reuse-request', requirement: 'One-file follow-up', runtime: 'claude' }, fx.ports));
  const ready = await observe(host, fx.projectRoot, view => !!view.approval);
  assert.equal(ready.approval?.kind, 'delivery');
  assert.ok(!ready.activity?.some(row => row.kind === 'contract-approval'));
  value(await host.decide(fx.projectRoot, request.id, ready.approval!.id, 'approve', '', fx.ports));
  const delivered = await observe(host, fx.projectRoot, view => !!view.receipt);
  assert.deepEqual(delivered.receipt?.files, ['alpha.js']);

  const ledger = createDirectDeliveryLedger(fx.root);
  try {
    const final = ledger.latest<DirectDelivery>(fx.projectRoot)!;
    assert.equal(final.contract?.decisionId, undefined);
    assert.deepEqual(final.contract?.roleReuse, { deliveryId: historical.id, contractDigest: signed.digest,
      decisionId: historical.contract!.decisionId, rosterDigest: publishedVersion });
    assert.deepEqual(final.decisions.map(row => row.id), [ready.approval!.id]);
    assert.deepEqual(final.approvedRoleRoster?.roles, signed.contract.roles);
  } finally { ledger.close(); }
});

test('a mismatched self-test hash remains missing and only a recorded customer choice can accept it', async t => {
  const fx = await fixture(t);
  const runner = roleFixture({ badHash: true });
  const host = fx.open(runner.run);
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, decide: async ({ approval }) =>
    ({ id: approval.kind === 'contract' ? 'approve' : 'accept-missing' }) };
  value(await host.start({ projectRoot: fx.projectRoot, requestId: 'proof-input', requirement: 'original request', runtime: 'claude' }, ports));
  const missing = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.match(missing.approval?.details ?? '', /AC-2/);
  assert.equal(missing.receipt, undefined);
  assert.equal(missing.verification?.rows.find(row => row.id === 'AC-2')?.acceptedMissing, undefined);
  value(await host.decide(fx.projectRoot, missing.id, missing.approval!.id, 'accept-missing', '', fx.ports));
  const report = await observe(host, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.match(report.approval?.details ?? '', /已明确接受未验证项 AC-2/);
  assert.equal(report.verification?.rows.find(row => row.id === 'AC-2')?.status, 'missing');
  assert.deepEqual(report.verification?.rows.filter(row => row.acceptedMissing).map(row => row.id), ['AC-2']);
  value(await host.decide(fx.projectRoot, report.id, report.approval!.id, 'approve', '', fx.ports));
  const done = await observe(host, fx.projectRoot, view => !!view.receipt);
  assert.match(done.receipt?.summary ?? '', /未验证项/);
});

test('evidence repair authorizes only the missing file and keeps the earlier valid self-test', async t => {
  const fx = await fixture(t);
  const runner = roleFixture({ partialEvidence: true });
  const host = fx.open(runner.run);
  value(await host.start({ projectRoot: fx.projectRoot, requestId: 'partial-input', requirement: 'original request', runtime: 'claude' }, fx.ports));
  const draft = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, draft.id, draft.approval!.id, 'approve', '', fx.ports));
  const issue = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.match(issue.approval?.details ?? '', /alpha-extra\.js/);
  assert.deepEqual(runner.check().testRuns, ['alpha.js']);
  value(await host.decide(fx.projectRoot, issue.id, issue.approval!.id, 'repair', '', fx.ports));
  const ready = await observe(host, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.deepEqual(runner.check().testRuns, ['alpha.js', 'alpha-extra.js']);
  const evidenceJobs = ready.jobs.filter(job => job.title.startsWith('补交自测'));
  assert.equal(evidenceJobs.length, 1);
  assert.deepEqual(evidenceJobs[0]?.paths, ['alpha-extra.js']);
});

function invalidPlan() {
  const draft = structuredClone(plan);
  draft.roles[0]!.id = 'verifier';
  draft.roles[0]!.writePaths = [];
  draft.workItems[0]!.roleId = 'verifier';
  Object.assign(draft.acceptance[1]!, { id: 'ac-02', scope: 'A11', behavior: '验'.repeat(257), source: 'shell', evidence: ['output'] });
  return JSON.stringify(draft);
}

test('planning corrects independent field errors together and preserves previously valid requirements', async t => {
  const fx = await fixture(t);
  let attempts = 0;
  const badDraft = invalidPlan();
  const host = fx.open(async input => {
    attempts++;
    if (attempts === 1) return badDraft;
    assert.ok(input.prompt.includes(badDraft));
    for (const field of ['roles[0].id', 'roles[0].writePaths', 'workItems[0].roleId', 'acceptance[1].id',
      'acceptance[1].scope', 'acceptance[1].behavior', 'acceptance[1].source', 'acceptance[1].evidence']) assert.ok(input.prompt.includes(field), field);
    assert.match(input.prompt, /当前长度 257，允许 1–256/);
    assert.match(input.prompt, /只允许 self-test 或 verification/);
    assert.match(input.prompt, /roles 仅列实际写文件的实施 Worker/);
    if (attempts === 2) return JSON.stringify({ ...plan, acceptance: [{ ...plan.acceptance[0], behavior: 'Reduced scope.' }] });
    assert.match(input.prompt, /有效验收行为或取证能力被删改/);
    return JSON.stringify(plan);
  });
  const initial = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'field-repair', requirement: 'original request', runtime: 'claude' }, fx.ports));
  const ready = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  assert.equal(ready.jobs.length, 1);
  assert.equal(ready.jobs[0]!.id, initial.jobs[0]!.id);
  assert.equal(attempts, 3);
  const ledger = createDirectDeliveryLedger(fx.root);
  try {
    const record = ledger.get<DirectDelivery>(fx.projectRoot)!;
    assert.equal(record.jobs[0]!.failedPlans?.length, 2);
    assert.equal(record.jobs[0]!.failedPlans?.[0]?.text, badDraft);
    assert.equal(record.jobs[0]!.failedPlans?.[0]?.sha256, createHash('sha256').update(badDraft).digest('hex'));
    assert.equal(record.contract, undefined);
  } finally { ledger.close(); }
});

test('delegated format recovery uses the original work order once and can proceed through both real approval handlers', async t => {
  const fx = await fixture(t);
  const realWork = roleFixture();
  const badDraft = invalidPlan();
  let attempts = 0;
  const options: string[] = [];
  const host = fx.open(async input => {
    if (input.roleId !== 'chief') return realWork.run(input);
    attempts++;
    if (attempts <= 4) return badDraft;
    assert.ok(input.prompt.includes(badDraft));
    assert.match(input.prompt, /按具体字段修复/);
    return realWork.run(input);
  });
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, decide: async ({ approval, allowedOptions }) => {
    assert.equal(allowedOptions.length, 1);
    const id = allowedOptions[0]!.id;
    options.push(id);
    if (approval.kind === 'issue') {
      assert.equal(id, 'repair-plan');
      assert.deepEqual(approval.options.map(option => option.id), ['repair-plan', 'cancel']);
    }
    return { id, detail: id === 'repair-plan' ? '按具体字段修复' : '依据已核对的材料批准。' };
  } };
  const initial = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'authorized-repair', requirement: 'original request', runtime: 'claude' }, ports));
  const delivered = await observe(host, fx.projectRoot, view => !!view.receipt);
  assert.equal(attempts, 5);
  assert.deepEqual(options, ['repair-plan', 'approve', 'approve']);
  assert.equal(delivered.jobs[0]!.id, initial.jobs[0]!.id);
  assert.equal(delivered.lastDecision?.actor, 'delegated');
});

test('a refusal at the one-time repair preserves the original record and can stop without any approval or writes', async t => {
  const fx = await fixture(t);
  let attempts = 0;
  const run = async () => { attempts++; return invalidPlan(); };
  const host = fx.open(run);
  const initial = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'repair-exhaustion', requirement: 'original request', runtime: 'claude' }, fx.ports));
  const manual = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.equal(attempts, 4);
  assert.equal(manual.approval?.jobId, initial.jobs[0]!.id);
  assert.deepEqual(manual.approval?.options.map(option => option.id), ['repair-plan', 'cancel']);
  value(await host.decide(fx.projectRoot, manual.id, manual.approval!.id, 'repair-plan', '', fx.ports));
  const exhausted = await observe(host, fx.projectRoot, view => view.approval?.options.length === 1);
  assert.deepEqual(exhausted.approval?.options.map(option => option.id), ['cancel']);
  assert.equal(attempts, 5);
  await host.close();
  const reopened = fx.open(run);
  value(await reopened.resume({ ...fx.ports, decide: async ({ allowedOptions }) => {
    assert.deepEqual(allowedOptions.map(option => option.id), ['cancel']);
    return { id: 'cancel', detail: '一次额外修订后仍不合格。' };
  } }));
  const stopped = await observe(reopened, fx.projectRoot, view => view.canStart);
  assert.equal(stopped.receipt, undefined);
  assert.equal(stopped.lastDecision?.label, '结束并保留记录');
  assert.match(stopped.lastDecision?.detail ?? '', /仍不合格/);
  assert.equal(attempts, 5);
  assert.deepEqual(stopped.jobs.map(job => job.id), [initial.jobs[0]!.id]);
  await assert.rejects(lstat(path.join(fx.projectRoot, 'alpha.js')), { code: 'ENOENT' });
});
