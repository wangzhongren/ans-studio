import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { DesktopDirectDelivery, type DirectDeliveryProjectPorts, type DirectDeliveryStart } from '../../app/desktop/direct-delivery.ts';
import { createDirectFilePort } from '../../app/desktop/direct-delivery-files.ts';
import { repairChoices } from '../../app/desktop/direct-delivery-repair.ts';
import { DirectRoleRunError, type DirectRoleInput } from '../../app/desktop/direct-delivery-roles.ts';
import { baselineReverificationScope } from '../../app/desktop/direct-delivery-verification.ts';
import type { DirectDelivery, DirectDeliveryResult, DirectDeliveryView } from '../../src/model/direct-delivery.ts';
import { candidateProofs, deliveryView, deriveExecutionContract, enqueue, readPlan, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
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

async function fixture(t: TestContext, historical = true) {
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
  class HistoricalDirectDelivery extends DesktopDirectDelivery {
    override async start(input: DirectDeliveryStart, ports: DirectDeliveryProjectPorts): Promise<DirectDeliveryResult> {
      const ledger = createDirectDeliveryLedger(root);
      try {
        if (!ledger.latest(projectRoot)) {
          const stat = await lstat(projectRoot);
          const identity = receiptDigest([projectRoot, stat.dev, stat.ino, stat.birthtimeMs]);
          const value: DirectDelivery = { id: 'direct-' + randomUUID(), requestId: input.requestId, projectRoot, identity,
            runtime: input.runtime, inputs: [{ id: input.requestId, text: input.requirement, ...(input.images?.length ? { images: input.images } : {}) }],
            jobs: [], activity: [], decisions: [] };
          enqueue(value, 'planning', '规划', '起草执行契约');
          ledger.create(projectRoot, input.requestId, value);
        }
      } finally {
        ledger.close();
      }
      return super.start(input, ports);
    }
  }
  return { projectRoot, root, ports, open(runRole: (input: DirectRoleInput) => Promise<string>,
    wrapFiles?: (files: ReturnType<typeof createDirectFilePort>) => ReturnType<typeof createDirectFilePort>) {
    const files = createDirectFilePort(root, { windowsLocalAppData: temporary });
    const Host = historical ? HistoricalDirectDelivery : DesktopDirectDelivery;
    const host = new Host({ root, runRole, files: wrapFiles?.(files) ?? files });
    hosts.add(host);
    return host;
  } };
}

async function waitUntilReleased(gate: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted) throw new Error('Fixture turn aborted.');
  const interrupted = Promise.withResolvers<void>();
  const abort = () => interrupted.reject(new Error('Fixture turn aborted.'));
  signal?.addEventListener('abort', abort, { once: true });
  try { await Promise.race([gate, interrupted.promise]); }
  finally { signal?.removeEventListener('abort', abort); }
}

for (const confirmRevision of [true, false]) {
  test(`active work admits questions and a scoped revision, preserves independent evidence, and runs only the affected item (${confirmRevision ? 'approved criteria' : 'same contract'})`, async t => {
    const fx = await fixture(t);
    const alpha = Promise.withResolvers<void>();
    const beta = Promise.withResolvers<void>();
    const previous = roleFixture();
    const turns = { 'worker-alpha': 0, 'worker-beta': 0 };
    const original = { ...plan, acceptance: [...plan.acceptance,
      { ...plan.acceptance[1]!, id: 'AC-3', behavior: 'The formatting module passes syntax checking.', workItemId: 'item-beta' }] };
    const revisedBehavior = 'The arithmetic module doubles the sum and both JavaScript modules expose their expected functions.';
    const revised = confirmRevision ? { ...original, acceptance: original.acceptance.map(row => row.id === 'AC-1'
      ? { ...row, behavior: revisedBehavior } : row) } : original;
    const host = fx.open(async input => {
      if (input.roleId === 'verifier') {
        if (confirmRevision) {
          const proofs = JSON.parse(input.prompt.split('\n').find(line => line.startsWith('应用核对的逐项证据和缺项：'))!
            .slice('应用核对的逐项证据和缺项：'.length)) as { criterionId: string; proofs: { detail: string }[] }[];
          const combined = proofs.find(row => row.criterionId === 'AC-1');
          assert.match(input.prompt, /The arithmetic module doubles the sum/);
          assert.deepEqual(combined?.proofs.map(proof => proof.detail.split(' · ')[0]), ['alpha.js', 'beta.js']);
        }
        return previous.run(input);
      }
      const turnId = randomUUID();
      input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
      if (input.roleId === 'chief') {
        if (!input.prompt.includes('你负责判断正在执行的同一工单')) return JSON.stringify(original);
        const requests = JSON.parse(input.prompt.split('\n').at(-1)!) as string[];
        const latest = requests.at(-1);
        if (latest === '项目进行到哪一步了？') return JSON.stringify({ kind: 'answer', text: '两个工作项在执行。' });
        if (latest === '加倍也许更合适？') return JSON.stringify({ kind: 'clarify', text: '要把算术模块的计算结果加倍吗？' });
        assert.deepEqual(requests, ['加倍也许更合适？', '确认把算术模块的计算结果加倍，格式化模块照旧。']);
        return JSON.stringify({ kind: 'change', summary: '算术模块翻倍，保留格式化。', contract: revised, affectedItemIds: ['item-alpha'] });
      }
      if (input.roleId === 'convener') {
        const selected = JSON.parse(input.prompt.split('\n').find(line => line.startsWith('[{"id":'))!) as { id: string }[];
        return JSON.stringify({ assignments: selected.map(item => ({ itemId: item.id, instructions: 'Use the approved path.' })) });
      }
      assert.ok(input.worker);
      assert.ok(input.roleId === 'worker-alpha' || input.roleId === 'worker-beta');
      const roleId = input.roleId;
      const count = ++turns[roleId];
      if (count === 1) await waitUntilReleased((roleId === 'worker-alpha' ? alpha : beta).promise, input.signal);
      const relative = roleId === 'worker-alpha' ? 'alpha.js' : 'beta.js';
      assert.deepEqual(input.worker.paths, [relative]);
      if (roleId === 'worker-alpha' && count > 1) assert.match(input.prompt, /确认把算术模块的计算结果加倍/);
      const content = roleId === 'worker-beta' ? 'function format(n) { return String(n); }\n'
        : count === 1 ? 'function sum(a, b) { return a + b; }\n' : 'function sum(a, b) { return (a + b) * 2; }\n';
      const targetPath = path.join(input.worker.root, relative);
      const hash = createHash('sha256').update(content).digest('hex');
      const write = await input.worker.claimFileWrite({ targetPath, operation: 'write', operationId: randomUUID(),
        contentSha256: hash, signal: input.signal });
      assert.ok(write.ok);
      await writeFile(targetPath, content);
      await write.value.finish('succeeded', 'fixture observed');
      execFileSync(process.execPath, ['--check', targetPath], { windowsHide: true });
      await input.onSelfTest?.({ turnId, roleId, toolCallId: randomUUID(), cwd: input.worker.root,
        argv: ['node', '--check', relative], reviewedBy: 'customer', outcome: { exitCode: 0 }, writeAuditPassed: true,
        process: { started: true }, inputPath: relative, inputSha256: hash });
      return '{"summary":"Worker completed the scoped item."}';
    });
    const project = { projectRoot: fx.projectRoot, runtime: 'claude' as const };
    const ports: DirectDeliveryProjectPorts = { ...fx.ports, async decide({ approval, allowedOptions, recommendedOption, scope, isApprovalCurrent }) {
      if (approval.kind === 'delivery') {
        assert.equal(isApprovalCurrent?.(), true);
        assert.ok(scope?.approvedCurrentScope);
        assert.deepEqual(scope.appliedCustomerRevision?.customerMessages,
          ['加倍也许更合适？', '确认把算术模块的计算结果加倍，格式化模块照旧。']);
        assert.equal(scope.pendingCustomerChange, undefined);
        return;
      }
      if (!confirmRevision || approval.kind !== 'change') return;
      assert.equal(recommendedOption, 'approve-change');
      assert.deepEqual(allowedOptions.map(option => option.id), ['approve-change']);
      assert.ok(scope?.pendingCustomerChange);
      assert.equal(scope.appliedCustomerRevision, undefined);
      return { id: 'approve-change', detail: 'The customer explicitly requested this scoped arithmetic criterion.' };
    } };
    const send = (requestId: string, requirement: string) => host.start({ ...project, requestId, requirement }, ports);
    const order = value(await send('revision-inflight-original', 'original request'));
    const opening = await observe(host, fx.projectRoot, current => current.approval?.kind === 'contract');
    value(await host.decide(fx.projectRoot, order.id, opening.approval!.id, 'approve', '', ports));
    const originalWorkers = await observe(host, fx.projectRoot, current => current.activeWorkers.length === 2);
    const betaId = originalWorkers.activeWorkers.find(worker => worker.role === 'worker-beta')!.id;

    const question = value(await send('revision-inflight-question', '项目进行到哪一步了？'));
    assert.equal(question.id, order.id);
    assert.equal(question.change?.publicationHeld, true);
    await observe(host, fx.projectRoot, current => current.changeMessages?.some(row => row.kind === 'answer' && row.text === '两个工作项在执行。') === true);
    value(await send('revision-inflight-question', '项目进行到哪一步了？'));
    assert.equal((await send('revision-inflight-question', '其它内容')).ok, false);
    value(await send('revision-inflight-ambiguous', '加倍也许更合适？'));
    const clarified = await observe(host, fx.projectRoot, current => current.change?.status === 'clarifying');
    assert.equal(clarified.change?.publicationHeld, false);
    assert.equal(clarified.changeMessages?.filter(row => row.kind === 'clarification').length, 1);
    assert.equal(clarified.changeMessages?.filter(row => row.kind === 'answer').length, 1);
    assert.equal(clarified.activeWorkers.length, 2);

    value(await send('revision-inflight-reply', '确认把算术模块的计算结果加倍，格式化模块照旧。'));
    const pending = await observe(host, fx.projectRoot, current =>
      current.change?.status === (confirmRevision ? 'awaiting-approval' : 'applying'));
    assert.equal(pending.change?.publicationHeld, true);
    assert.deepEqual(pending.change?.affectedItemIds, ['item-alpha']);
    assert.equal(pending.approval?.kind, confirmRevision ? 'change' : undefined);
    beta.resolve();
    await observe(host, fx.projectRoot, current => current.jobs.some(job => job.id === betaId && job.status === 'done'));
    alpha.resolve();
    const delivery = await observe(host, fx.projectRoot, current => current.approval?.kind === 'delivery');
    assert.equal(delivery.id, order.id);
    assert.deepEqual(turns, { 'worker-alpha': 2, 'worker-beta': 1 });
    assert.equal(delivery.verification?.rows.find(row => row.id === 'AC-3')?.status, 'pass');
    await assert.rejects(readFile(path.join(fx.projectRoot, 'alpha.js')), { code: 'ENOENT' });
    value(await host.decide(fx.projectRoot, order.id, delivery.approval!.id, 'approve', '', ports));
    const final = await observe(host, fx.projectRoot, current => !!current.receipt);
    assert.equal(final.id, order.id);
    const replayedMessage = value(await send('revision-inflight-reply', '确认把算术模块的计算结果加倍，格式化模块照旧。'));
    assert.equal(replayedMessage.id, final.id);
    assert.deepEqual(replayedMessage.receipt, final.receipt);
    assert.equal(await readFile(path.join(fx.projectRoot, 'alpha.js'), 'utf8'), 'function sum(a, b) { return (a + b) * 2; }\n');
    assert.equal(await readFile(path.join(fx.projectRoot, 'beta.js'), 'utf8'), 'function format(n) { return String(n); }\n');

    const ledger = createDirectDeliveryLedger(fx.root);
    try {
      const stored = ledger.latest<DirectDelivery>(fx.projectRoot)!;
      assert.deepEqual(stored.retainedWorkerJobIds, [betaId]);
      assert.deepEqual(stored.changeHistory?.at(-1)?.retainedItemIds, ['item-beta']);
      assert.equal(stored.decisions.filter(row => row.option === 'approve-change').length, confirmRevision ? 1 : 0);
      if (confirmRevision) assert.equal(stored.decisions.find(row => row.option === 'approve-change')?.actor, 'delegated');
      assert.equal(stored.superseded?.at(-1)?.contract.digest === stored.contract?.digest, !confirmRevision);
      const retained = stored.jobs.find(job => job.id === betaId)!;
      assert.equal(retained.revisionId, undefined);
      assert.equal(retained.tests?.length, 1);
      assert.notEqual(stored.revisionId, undefined);
    } finally { ledger.close(); }
  });
}

test('registered mid-run change fences an already offered writeback, and keep-current restores that exact approval', async t => {
  const fx = await fixture(t);
  const previous = roleFixture();
  const responding = Promise.withResolvers<void>();
  const allowPublication = Promise.withResolvers<void>();
  const enteredPublication = Promise.withResolvers<void>();
  const host = fx.open(async input => {
    if (!input.prompt.includes('你负责判断正在执行的同一工单')) return previous.run(input);
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    await waitUntilReleased(responding.promise, input.signal);
    return JSON.stringify({ kind: 'change', summary: '更改一个已经获批的验收要求。', affectedItemIds: ['item-alpha'],
      contract: { ...plan, acceptance: plan.acceptance.map(row => row.id === 'AC-2'
        ? { ...row, behavior: 'Require the changed arithmetic behavior and successful syntax checking.' } : row) } });
  }, files => ({ ...files, async publish(input, current) {
    enteredPublication.resolve();
    await allowPublication.promise;
    return files.publish(input, current);
  } }));
  const project = { projectRoot: fx.projectRoot, runtime: 'claude' as const };
  try {
    const order = value(await host.start({ ...project, requestId: 'revision-fence-original', requirement: 'original request' }, fx.ports));
    const opening = await observe(host, fx.projectRoot, current => current.approval?.kind === 'contract');
    value(await host.decide(fx.projectRoot, order.id, opening.approval!.id, 'approve', '', fx.ports));
    const old = await observe(host, fx.projectRoot, current => current.approval?.kind === 'delivery');
    const approvalId = old.approval!.id;

    const queued = value(await host.start({ ...project, requestId: 'revision-fence-new', requirement: '改验收' }, fx.ports));
    assert.equal(queued.change?.publicationHeld, true);
    assert.equal((await host.decide(fx.projectRoot, order.id, approvalId, 'approve', '', fx.ports)).ok, false);
    await assert.rejects(readFile(path.join(fx.projectRoot, 'alpha.js')), { code: 'ENOENT' });
    responding.resolve();
    const proposed = await observe(host, fx.projectRoot, current => current.change?.status === 'awaiting-approval');
    const kept = value(await host.decide(fx.projectRoot, order.id, proposed.approval!.id, 'keep-current', '', fx.ports));
    assert.equal(kept.approval?.id, approvalId);

    value(await host.decide(fx.projectRoot, order.id, approvalId, 'approve', '', fx.ports));
    const claimed = await observe(host, fx.projectRoot, current => current.jobs.some(job => job.kind === 'delivery' && job.status === 'active'));
    assert.equal(claimed.rolesActivity?.execution, true);
    await enteredPublication.promise;
    const tooLate = await host.start({ ...project, requestId: 'revision-fence-too-late', requirement: '刚开始写回再加一条' }, fx.ports);
    assert.equal(tooLate.ok, false);
    if (!tooLate.ok) assert.match(tooLate.message, /已开始写回/);
    allowPublication.resolve();
    const finished = await observe(host, fx.projectRoot, current => !!current.receipt);
    assert.equal(finished.id, order.id);
    assert.equal(finished.changeMessages?.some(row => row.kind === 'notice' && row.text.includes('继续原工单')), true);
    assert.equal(finished.changeMessages?.some(input => input.id === 'revision-fence-too-late'), false);
  } finally { allowPublication.resolve(); }
});

test('an interrupted read-only clarification resumes after reopen without a duplicate input or losing the old approval', async t => {
  const fx = await fixture(t);
  const previous = roleFixture();
  const originalTurn = Promise.withResolvers<void>();
  const started = fx.open(async input => {
    if (!input.prompt.includes('你负责判断正在执行的同一工单')) return previous.run(input);
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    await waitUntilReleased(originalTurn.promise, input.signal);
    throw new Error('This interrupted read-only turn must not settle.');
  });
  const project = { projectRoot: fx.projectRoot, runtime: 'claude' as const };
  const order = value(await started.start({ ...project, requestId: 'revision-restart-original', requirement: 'original request' }, fx.ports));
  const opening = await observe(started, fx.projectRoot, current => current.approval?.kind === 'contract');
  value(await started.decide(fx.projectRoot, order.id, opening.approval!.id, 'approve', '', fx.ports));
  const offered = await observe(started, fx.projectRoot, current => current.approval?.kind === 'delivery');
  const approvalId = offered.approval!.id;
  const note = { ...project, requestId: 'revision-restart-input', requirement: '已经验收了吗？' };
  value(await started.start(note, fx.ports));
  await observe(started, fx.projectRoot, current => current.change?.status === 'reviewing' && current.rolesActivity?.planning === true);
  await started.close();

  let reviews = 0;
  const reopened = fx.open(async input => {
    assert.match(input.prompt, /已经验收了吗/);
    reviews++;
    return JSON.stringify({ kind: 'answer', text: '独立验收已完成，项目文件等待正式写回。' });
  });
  value(await reopened.resume(fx.ports));
  value(await reopened.start(note, fx.ports));
  const restored = await observe(reopened, fx.projectRoot, current => current.approval?.id === approvalId);
  assert.equal(restored.id, order.id);
  assert.equal(reviews, 1);
  assert.equal(restored.changeMessages?.filter(input => input.kind === 'input' && input.id === note.requestId).length, 1);
  assert.equal(restored.changeMessages?.filter(row => row.kind === 'answer').length, 1);
  value(await reopened.decide(fx.projectRoot, order.id, approvalId, 'approve', '', fx.ports));
  assert.equal((await observe(reopened, fx.projectRoot, current => !!current.receipt)).id, order.id);
});

test('a real question interrupts an in-flight delegated writeback approval and lets the same card resume after answering', async t => {
  const fx = await fixture(t);
  const review = Promise.withResolvers<void>();
  const decision = Promise.withResolvers<void>();
  const previous = roleFixture();
  const deliveryCards: string[] = [];
  const host = fx.open(async input => {
    if (!input.prompt.includes('你负责判断正在执行的同一工单')) return previous.run(input);
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    await waitUntilReleased(review.promise, input.signal);
    return JSON.stringify({ kind: 'answer', text: '验收已完成，正在等待交付。' });
  });
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, async decide({ approval, signal }) {
    if (approval.kind === 'delivery') {
      deliveryCards.push(approval.id);
      if (deliveryCards.length === 1) await waitUntilReleased(decision.promise, signal);
    }
    return { id: 'approve', detail: 'Fixture verified the current signed scope.' };
  } };
  const project = { projectRoot: fx.projectRoot, runtime: 'claude' as const };
  const order = value(await host.start({ ...project, requestId: 'revision-delegate-original', requirement: 'original request' }, ports));
  await observe(host, fx.projectRoot, current => current.approval?.kind === 'delivery' && deliveryCards.length === 1);
  value(await host.start({ ...project, requestId: 'revision-delegate-question', requirement: '进展如何？' }, ports));
  await observe(host, fx.projectRoot, current => current.change?.status === 'reviewing' && current.rolesActivity?.planning === true);
  decision.resolve();
  await setTimeout(25);
  await assert.rejects(readFile(path.join(fx.projectRoot, 'alpha.js')), { code: 'ENOENT' });
  assert.equal(deliveryCards.length, 1);
  review.resolve();
  const delivered = await observe(host, fx.projectRoot, current => !!current.receipt);
  assert.equal(delivered.id, order.id);
  assert.deepEqual(deliveryCards, [deliveryCards[0], deliveryCards[0]]);
  assert.equal(delivered.changeMessages?.filter(row => row.kind === 'answer').length, 1);
});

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
  const fx = await fixture(t, false);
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

test('new delivery sends missing behavioral evidence to the original owner and binds the approved script to the candidate', async t => {
  const fx = await fixture(t, false);
  const sourcePath = 'pricing.mjs';
  const scriptPath = 'pricing.spec.mjs';
  const roleId = 'pricing-owner';
  const itemId = 'item-pricing';
  const paths = [sourcePath, scriptPath];
  const modernPlan = { ...plan, roles: [{ id: roleId, duty: 'Own pricing and its tests', writePaths: paths }],
    workItems: [{ id: itemId, roleId, dependsOn: [], paths }],
    acceptance: [{ ...plan.acceptance[1]!, id: 'AC-1', workItemId: itemId, behavior: 'A 25 percent discount changes 100 to 75.' },
      { ...plan.acceptance[0]!, id: 'AC-2', paths: [sourcePath], behavior: 'The pricing module exports its discount function.' }] };
  const sha256 = (content: string) => createHash('sha256').update(content).digest('hex');
  const source = 'export const discount = (price, rate) => price * (1 - rate);\n';
  const script = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {discount} from './pricing.mjs';\ntest('discount', () => assert.equal(discount(100, .25), 75));\n";
  let workerTurns = 0;
  const observedProofs: { criterionId: string; missing: string[]; proofs: { detail: string }[] }[] = [];
  const reviewed: string[] = [];
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, shellOperatorChannel: async (prompt, metadata) => {
    assert.equal(metadata?.projectRoot, fx.projectRoot);
    assert.equal(metadata?.directWorkerRoot, prompt.cwd);
    assert.notEqual(prompt.cwd, fx.projectRoot);
    assert.equal(metadata?.roleId, roleId);
    assert.equal(prompt.approvalContext?.scripts?.[0]?.sha256, sha256(script));
    reviewed.push(prompt.command);
    return { outcome: 'allow', operatorId: 'customer' };
  } };
  const host = fx.open(async input => {
    const turnId = randomUUID();
    input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') {
      assert.match(input.prompt, /选择适合项目的实际测试命令/);
      assert.match(input.prompt, /最终集成工单/);
      assert.doesNotMatch(input.prompt, /node --test|python <相对测试脚本>/);
      return JSON.stringify(modernPlan);
    }
    if (input.roleId === 'convener') return JSON.stringify({ assignments: [{ itemId, instructions: 'Confirm the discount with an assertion.' }] });
    if (input.roleId === 'verifier') {
      const candidate = /^实际 candidate：(.+)$/m.exec(input.prompt)![1];
      const observations = JSON.parse(/^应用核对的逐项证据和缺项：(.+)$/m.exec(input.prompt)![1]!) as typeof observedProofs;
      const behavioral = observations.find(observation => observation.criterionId === 'AC-1');
      assert.ok(behavioral);
      observedProofs.push(behavioral);
      if (!behavioral.missing.length) assert.match(input.prompt, /assert\.equal\(discount/);
      return JSON.stringify({ candidate, summary: 'Checked behavior evidence.', rows: observations.map(observation => ({
        id: observation.criterionId, status: observation.missing.length ? 'missing' : 'pass', detail: 'Reviewed candidate and available assertions.' })) });
    }
    const worker = input.worker;
    assert.ok(worker);
    assert.equal(input.roleId, roleId);
    assert.equal(worker.selfTestProfile, 'worker-test/v1');
    assert.equal(input.installProjectDependencies, undefined);
    assert.deepEqual(new Set(worker.paths), new Set(paths));
    assert.match(input.prompt, /断言/);
    const first = ++workerTurns === 1;
    if (!first) assert.match(input.prompt, /缺证项补写或补全行为测试脚本/);
    const [relative, content] = first ? [sourcePath, source] : [scriptPath, script];
    const targetPath = path.join(worker.root, relative);
    const claim = await worker.claimFileWrite({ targetPath, operation: 'write', operationId: randomUUID(), contentSha256: sha256(content), signal: input.signal });
    assert.ok(claim.ok);
    await writeFile(targetPath, content);
    await claim.value.finish('succeeded', 'fixture observed');
    const toolCallId = randomUUID();
    const argv = first ? ['node', '--check', relative] : ['node', relative];
    if (!first) {
      const approval = await input.shellOperatorChannel?.({ command: argv.join(' '), argv, cwd: worker.root, toolCallId,
        approvalContext: { scripts: [{ path: scriptPath, label: scriptPath, content: script, bytes: Buffer.byteLength(script), sha256: sha256(script) }] } });
      assert.equal(approval?.outcome, 'allow');
    }
    const environment = { ...process.env };
    delete environment.NODE_TEST_CONTEXT;
    const output = execFileSync(process.execPath, argv.slice(1), { cwd: worker.root, windowsHide: true, env: environment, encoding: 'utf8' });
    if (!first) assert.match(output, /^[#ℹ] pass 1\r?$/m);
    await input.onSelfTest?.({ turnId, roleId, toolCallId, cwd: worker.root, argv, reviewedBy: 'customer', outcome: { exitCode: 0 },
      writeAuditPassed: true, process: { started: true, transport: { kind: 'direct', executable: process.execPath, argv: argv.slice(1) } },
      inputPath: first ? '' : relative, inputSha256: first ? '' : sha256(content),
      profile: 'worker-test/v1', strictAudit: { status: 'passed', digest: sha256(content) },
      inputs: [{ path: sourcePath, sha256: sha256(source) }, ...(!first ? [{ path: scriptPath, sha256: sha256(script) }] : [])],
      commandEvidence: { entries: first ? [] : [{ path: scriptPath, sha256: sha256(script) }] } });
    return '{"summary":"Reported work and actual test evidence."}';
  });
  const started = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'pricing-test', requirement: 'Implement pricing', runtime: 'claude' }, ports));
  const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, started.id, contract.approval!.id, 'approve', '', ports));
  const missing = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.equal(missing.verification?.rows[0]?.status, 'missing');
  assert.ok(missing.approval?.options.some(option => option.id === 'repair'));
  assert.equal(observedProofs[0]?.proofs.length, 0);
  value(await host.decide(fx.projectRoot, started.id, missing.approval!.id, 'repair', '', ports));
  const ready = await observe(host, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.equal(workerTurns, 2);
  assert.equal(ready.verification?.rows[0]?.status, 'pass');
  assert.deepEqual(reviewed, [`node ${scriptPath}`]);
  const ledger = createDirectDeliveryLedger(fx.root);
  try {
    const stored = ledger.get<DirectDelivery>(fx.projectRoot);
    assert.equal(stored?.selfTestProfile, 'worker-test/v1');
    assert.deepEqual(stored?.jobs.flatMap(job => job.tests?.map(test => test.inputPath) ?? []), ['', scriptPath]);
  } finally { ledger.close(); }
});

test('missing command artifacts return to the original owner with read-only source, and preflight protects source publication', async t => {
  const fx = await fixture(t, false);
  const roleId = 'package-owner';
  const itemId = 'item-package';
  const source = 'app.mjs';
  const script = 'package-test.mjs';
  const artifact = 'portable.zip';
  const artifactContent = 'portable-package-fixture';
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  const files = {
    [source]: 'export const result = 42;\n',
    [script]: `import assert from 'node:assert/strict';\nimport { writeFile } from 'node:fs/promises';\nimport path from 'node:path';\nimport { result } from './${source}';\nassert.equal(result, 42);\nawait writeFile(path.join(process.env.ANS_COMMAND_OUTPUT_DIR, '${artifact}'), '${artifactContent}');\n`,
  };
  const entries = Object.entries(files).map(([path, content]) => ({ path, sha256: digest(content) }));
  const paths = Object.keys(files);
  const packagePlan = { ...plan, roles: [{ id: roleId, duty: 'Implement and test the portable package', writePaths: paths }],
    workItems: [{ id: itemId, roleId, dependsOn: [], paths }],
    acceptance: [{ ...plan.acceptance[0]!, paths: [source], workItemId: itemId, behavior: 'The Windows portable package is available.' },
      { ...plan.acceptance[1]!, workItemId: itemId, behavior: 'The packaged source returns 42.' }] };
  let workerTurns = 0;
  let savedPayload = '';
  const host = fx.open(async input => {
    const turnId = randomUUID();
    input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') return JSON.stringify(packagePlan);
    if (input.roleId === 'convener') return JSON.stringify({ assignments: [{ itemId, instructions: 'Verify the approved package.' }] });
    if (input.roleId === 'verifier') {
      const candidate = /^实际 candidate：(.+)$/m.exec(input.prompt)![1];
      const checks = JSON.parse(/^应用核对的逐项证据和缺项：(.+)$/m.exec(input.prompt)![1]!) as { criterionId: string; missing: string[] }[];
      if (workerTurns === 1) assert.ok(checks.every(check => check.missing.some(reason => reason.includes(artifact))));
      else assert.ok(checks.every(check => check.missing.length === 0));
      return JSON.stringify({ candidate, summary: 'Verified candidate', rows: checks.map(check =>
        ({ id: check.criterionId, status: 'pass', detail: 'Verified the evidence.' })) });
    }
    const worker = input.worker;
    assert.ok(worker?.commandOutputs);
    assert.equal(input.roleId, roleId);
    if (++workerTurns === 1) {
      for (const [name, content] of Object.entries(files)) {
        const targetPath = path.join(worker.root, name);
        const write = await worker.claimFileWrite({ targetPath, operation: 'write', operationId: randomUUID(), contentSha256: digest(content), signal: input.signal });
        assert.ok(write.ok);
        await writeFile(targetPath, content);
        await write.value.finish('succeeded', 'fixture observed');
      }
    } else {
      assert.equal(workerTurns, 2);
      assert.deepEqual(worker.paths, [script]);
      assert.match(input.prompt, /重产缺失交付包/);
      assert.throws(() => worker.commandOutputs!.validateOutputs!(['unexpected.zip']), { code: 'delivery-artifact-retake-outside-scope' });
      const write = await worker.claimFileWrite({ targetPath: path.join(worker.root, script), operation: 'write',
        operationId: randomUUID(), contentSha256: digest(files[script]), signal: input.signal });
      assert.equal(write.ok, false);
    }
    const argv = ['node', script];
    const toolCallId = randomUUID();
    const context = await input.shellOperatorChannel?.({ command: argv.join(' '), argv, cwd: worker.root, toolCallId });
    assert.equal(context?.outcome, 'allow');
    const outputRoot = await worker.commandOutputs.prepare();
    const inputFacts = { turnId, roleId, toolCallId, argv, reviewedBy: 'test fixture' };
    const auditDigest = digest(script);
    let artifacts;
    try {
      const env = { ...process.env, ANS_COMMAND_OUTPUT_DIR: outputRoot };
      execFileSync(process.execPath, [script], { cwd: worker.root, windowsHide: true, env });
      artifacts = await worker.commandOutputs.collect({ ...inputFacts, outputRoot, outputs: [artifact], entries, auditDigest,
        transport: { cwd: worker.root, argv: [script] } });
    } finally { await worker.commandOutputs.dispose(outputRoot); }
    const ledger = createDirectDeliveryLedger(fx.root);
    try {
      const value = ledger.get<DirectDelivery>(fx.projectRoot)!;
      savedPayload = path.join(fx.root, 'direct-artifacts', digest(JSON.stringify([fx.projectRoot, value.id])).slice(0, 24),
        artifacts[0]!.receiptId, 'files', artifact);
    } finally { ledger.close(); }
    if (workerTurns === 1) await unlink(savedPayload);
    await input.onSelfTest?.({ ...inputFacts, cwd: worker.root, outcome: { exitCode: 0 }, writeAuditPassed: true,
      process: { started: true, transport: { kind: 'direct', executable: process.execPath, argv: [script] } },
      inputPath: script, inputSha256: digest(files[script]), profile: 'worker-test/v1', strictAudit: { status: 'passed', digest: auditDigest },
      inputs: entries, commandEvidence: { entries: entries.filter(entry => entry.path === script), artifacts } });
    return '{"summary":"Generated and tested the package."}';
  });
  const started = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'package-repair', requirement: 'Deliver a portable package', runtime: 'claude' }, fx.ports));
  const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, started.id, contract.approval!.id, 'approve', '', fx.ports));
  const missing = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.deepEqual(missing.verification?.rows.map(row => row.status), ['missing', 'missing']);
  value(await host.decide(fx.projectRoot, started.id, missing.approval!.id, 'repair', '', fx.ports));
  const ready = await observe(host, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.equal(workerTurns, 2);
  await unlink(savedPayload);
  value(await host.decide(fx.projectRoot, started.id, ready.approval!.id, 'approve', '', fx.ports));
  const rejected = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.match(rejected.approval?.details ?? '', /Artifact portable\.zip is missing/);
  await assert.rejects(readFile(path.join(fx.projectRoot, source)), { code: 'ENOENT' });
  await writeFile(savedPayload, artifactContent);
  value(await host.decide(fx.projectRoot, started.id, rejected.approval!.id, 'retry', '', fx.ports));
  const delivered = await observe(host, fx.projectRoot, view => !!view.receipt);
  assert.equal(workerTurns, 2);
  assert.equal(await readFile(path.join(fx.projectRoot, source), 'utf8'), files[source]);
  assert.equal(await readFile(path.join(fx.projectRoot, delivered.receipt!.files.find(file => file.endsWith(`/${artifact}`))!), 'utf8'), artifactContent);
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
    assert.match(input.prompt, /copy valid behavior text from the first parseable draft word for word/);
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

test('repair runs all scoped owners in dependency waves and binds missing syntax proof to the final candidate', async t => {
  const fx = await fixture(t);
  const scope = {
    ...plan,
    roles: [{ ...roles[0]!, writePaths: ['alpha.js', 'alpha-extra.js'] }, roles[1]!,
      { id: 'worker-entry', duty: 'Integrate the modules', writePaths: ['entry.js'] }],
    workItems: [{ ...items[0]!, paths: ['alpha.js', 'alpha-extra.js'] }, items[1]!,
      { id: 'item-entry', roleId: 'worker-entry', paths: ['entry.js'], dependsOn: ['item-alpha', 'item-beta'] }],
    acceptance: [
      ...[['AC-1', 'alpha.js'], ['AC-2', 'beta.js'], ['AC-3', 'entry.js']].map(([id, file]) =>
        ({ ...plan.acceptance[0]!, id, paths: [file!] })),
      { ...plan.acceptance[1]!, id: 'AC-4', workItemId: 'item-beta' },
    ],
  };
  let audits = 0;
  const events: string[] = [];
  const turns = new Map<string, number>();
  const host = fx.open(async input => {
    const turnId = randomUUID();
    input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') return JSON.stringify(scope);
    if (input.roleId === 'convener') {
      const tasks = JSON.parse(input.prompt.split('\n').find(line => line.startsWith('[{"id":'))!) as { id: string }[];
      return JSON.stringify({ assignments: tasks.map(({ id }) => ({ itemId: id, instructions: 'Handle the approved check.' })) });
    }
    if (input.roleId === 'verifier') {
      const candidate = /^实际 candidate：([a-f0-9]+)$/m.exec(input.prompt)?.[1];
      const raw = /^应用核对的逐项证据和缺项：(.+)$/m.exec(input.prompt)?.[1];
      assert.ok(candidate && raw);
      const proofs = JSON.parse(raw) as { criterionId: string; paths: string[]; missing: string[] }[];
      const initial = ++audits === 1;
      events.push('verify');
      if (!initial) assert.ok(proofs.every(check => !check.missing.length));
      return JSON.stringify({ candidate, summary: 'Verified current candidate.',
        rows: proofs.map(({ criterionId: id, paths }) => initial && id !== 'AC-4'
          ? { id, status: 'defect', detail: 'Incorrect behavior in ' + paths[0], repairPaths: paths }
          : { id, status: initial ? 'missing' : 'pass', detail: initial ? 'Missing syntax receipt.' : 'Checked original behavior.' }),
      });
    }

    assert.ok(input.worker);
    const worker = input.worker;
    const turn = (turns.get(input.roleId) ?? 0) + 1;
    turns.set(input.roleId, turn);
    const evidenceOnly = input.prompt.includes('不能写任何文件');
    if (turn > 1) {
      const expected = input.roleId === 'worker-alpha' ? 'alpha.js' : input.roleId === 'worker-beta' ? 'beta.js' : 'entry.js';
      assert.deepEqual(worker.paths, [expected]);
      assert.match(input.prompt, /原验收发现/);
      events.push(evidenceOnly ? 'syntax' : input.roleId);
      if (input.roleId === 'worker-entry' || evidenceOnly) {
        assert.equal(await readFile(path.join(worker.root, 'alpha.js'), 'utf8'), 'const repaired = true;\n');
        assert.equal(await readFile(path.join(worker.root, 'beta.js'), 'utf8'), 'const repaired = true;\n');
      }
    }
    for (const relative of worker.paths) {
      const target = path.join(worker.root, relative);
      if (evidenceOnly) {
        const digest = createHash('sha256').update(await readFile(target)).digest('hex');
        assert.equal((await worker.claimFileWrite({ targetPath: target, operation: 'write', operationId: randomUUID(),
          contentSha256: digest, signal: input.signal })).ok, false);
        execFileSync(process.execPath, ['--check', target], { windowsHide: true });
        await input.onSelfTest?.({ turnId, roleId: input.roleId, toolCallId: randomUUID(), cwd: worker.root,
          argv: ['node', '--check', relative], reviewedBy: 'customer', outcome: { exitCode: 0 }, writeAuditPassed: true,
          process: { started: true }, inputPath: relative, inputSha256: digest });
      } else {
        const content = turn === 1 ? 'const repaired = false;\n' : 'const repaired = true;\n';
        const claim = await worker.claimFileWrite({ targetPath: target, operation: 'write', operationId: randomUUID(),
          contentSha256: createHash('sha256').update(content).digest('hex'), signal: input.signal });
        assert.ok(claim.ok);
        await writeFile(target, content);
        await claim.value.finish('succeeded', 'fixture observed');
      }
    }
    return '{"summary":"Finished the approved scoped work."}';
  });
  const decisions: { id: string; title?: string; details?: string }[] = [];
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, decide: async ({ allowedOptions, approval, delivery }) => {
    const id = allowedOptions[0]!.id;
    decisions.push({ id, title: delivery.jobs.find(job => job.id === approval.jobId)?.title, details: approval.details });
    return { id, detail: 'Proceed within the original approved scope.' };
  } };
  value(await host.start({ projectRoot: fx.projectRoot, requestId: 'repair-all-owners', requirement: 'original request', runtime: 'claude' }, ports));
  await observe(host, fx.projectRoot, view => !!view.receipt);
  assert.equal(audits, 2);
  assert.deepEqual(decisions.map(decision => decision.id), ['approve', 'repair', 'approve'], JSON.stringify(decisions));
  assert.deepEqual(events.slice(1, 3).sort(), ['worker-alpha', 'worker-beta']);
  assert.deepEqual(events.slice(3), ['worker-entry', 'syntax', 'verify']);
  assert.equal(await readFile(path.join(fx.projectRoot, 'alpha-extra.js'), 'utf8'), 'const repaired = false;\n');
});

test('legacy cross-owner findings permit only the already approved related work item scopes', () => {
  const { contract, digest } = readPlan(JSON.stringify({
    ...plan,
    roles: [{ ...roles[0]!, writePaths: ['alpha.js', 'alpha-extra.js'] }, roles[1]!,
      { id: 'worker-unrelated', duty: 'Unrelated work', writePaths: ['unrelated.js'] }],
    workItems: [{ ...items[0]!, paths: ['alpha.js', 'alpha-extra.js'] }, items[1]!,
      { id: 'item-unrelated', roleId: 'worker-unrelated', paths: ['unrelated.js'], dependsOn: [] }],
    acceptance: [plan.acceptance[0]!],
  }), () => true, true);
  const files = ['alpha.js', 'alpha-extra.js', 'beta.js', 'unrelated.js'].map(file => ({
    path: file, size: 42, sha256: createHash('sha256').update(file).digest('hex'),
  }));
  const snapshot = { id: 'candidate', operationId: 'capture', files };
  const value: DirectDelivery = { id: 'delivery', requestId: 'request', identity: 'project', projectRoot: '/project',
    runtime: 'claude', inputs: [], jobs: [], decisions: [], contract: { value: contract, digest, decisionId: 'approved' },
    integrated: { snapshot, itemIds: contract.workItems.map(item => item.id) },
    verification: { candidate: snapshot.id, summary: 'Interface defect.',
      rows: [{ id: 'AC-1', status: 'defect', detail: 'The arithmetic output reaches the formatter without the expected metadata.' }] } };
  const findTargets = () => Object.fromEntries(repairChoices(value).fresh[0]!.targets.map(target => [target.itemId, target.paths]));
  assert.deepEqual(findTargets(), { 'item-alpha': ['alpha-extra.js', 'alpha.js'], 'item-beta': ['beta.js'] });
  value.verification!.rows[0]!.repairPaths = ['alpha.js'];
  assert.deepEqual(findTargets(), { 'item-alpha': ['alpha.js'] });
});

test('a saved Worker response cannot settle a denied dependency request after restart', async t => {
  const fx = await fixture(t, false);
  const roleId = 'package-owner';
  const itemId = 'item-packages';
  const paths = ['package.json', 'package-lock.json'];
  const dependencyPlan = { ...plan, roles: [{ id: roleId, duty: 'Prepare test dependencies', writePaths: paths }],
    workItems: [{ id: itemId, roleId, dependsOn: [], paths }],
    acceptance: [{ ...plan.acceptance[0]!, paths, behavior: 'The manifest and lockfile agree on installed package versions.' }] };
  const decline = 'The customer declined installing this package.';
  const completion = JSON.stringify({ summary: 'Completed the work order.' });
  let reviews = 0;
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, shellOperatorChannel: async (_prompt, metadata) => {
    assert.equal(metadata?.projectDependencyInstall, true);
    reviews++;
    return { outcome: 'deny', reason: decline };
  } };
  const host = fx.open(async input => {
    const turnId = randomUUID();
    input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') {
      assert.match(input.prompt, /For dependency acceptance, use scope="verification", capability="module-inspection", source="candidate-file", evidence=\["file"\], and paths/);
      return JSON.stringify(dependencyPlan);
    }
    if (input.roleId === 'convener') return JSON.stringify({ assignments: [{ itemId, instructions: 'Install the approved dependency.' }] });
    assert.equal(input.roleId, roleId);
    assert.ok(input.worker && input.installProjectDependencies);
    const manifest = '{"name":"example","dependencies":{"demo":"1.0.0"}}';
    const contentSha256 = createHash('sha256').update(manifest).digest('hex');
    const targetPath = path.join(input.worker.root, 'package.json');
    const claim = await input.worker.claimFileWrite({ targetPath, operation: 'write', operationId: randomUUID(),
      contentSha256, signal: input.signal });
    assert.ok(claim.ok);
    await writeFile(targetPath, manifest);
    await claim.value.finish('succeeded', contentSha256);
    assert.deepEqual(await input.installProjectDependencies({ manager: 'npm' },
      { roleId, turnId, toolCallId: randomUUID() }), { ok: false, message: decline });
    return completion;
  });
  value(await host.start({ projectRoot: fx.projectRoot, requestId: 'install-restart', requirement: 'Install a project dependency.',
    runtime: 'claude' }, ports));
  const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, contract.id, contract.approval!.id, 'approve', '', ports));
  const issue = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.match(issue.approval!.details ?? '', /customer declined installing this package/);
  assert.equal(reviews, 1);
  await host.close();

  const ledger = createDirectDeliveryLedger(fx.root);
  try {
    ledger.update<DirectDelivery>(fx.projectRoot, state => {
      const job = state.jobs.find(row => row.id === issue.approval!.jobId)!;
      assert.deepEqual(job.dependencyFailures?.map(failure => [failure.manager, failure.message, failure.resolvedBy]), [['npm', decline, undefined]]);
      assert.equal(job.response, undefined);
      // Recreate an interruption after the role response was saved and before work was settled.
      job.status = 'active';
      job.lease = randomUUID();
      job.response = completion;
      job.sent = true;
      delete state.approval;
      return state;
    });
  } finally { ledger.close(); }

  let restartedTurns = 0;
  const reopened = fx.open(async () => {
    restartedTurns++;
    return completion;
  });
  value(await reopened.resume(ports));
  const resumed = await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.equal(resumed.approval!.jobId, issue.approval!.jobId);
  assert.match(resumed.approval!.details ?? '', /customer declined installing this package/);
  assert.equal(restartedTurns, 0);
  value(await reopened.retry(fx.projectRoot, resumed.approval!.jobId!, ports));
  const retried = await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'issue'
    && view.approval.id !== resumed.approval!.id);
  assert.match(retried.approval!.details ?? '', /customer declined installing this package/);
  assert.equal(restartedTurns, 1);
  assert.equal(reviews, 1);
  await assert.rejects(lstat(path.join(fx.projectRoot, 'package-lock.json')), { code: 'ENOENT' });
});

test('an existing candidate can reverify large installed exports once after ordinary baseline recovery', async t => {
  const fx = await fixture(t, false);
  const itemId = 'item-package';
  const roleId = 'package-owner';
  const vendor = 'third-party/library.js';
  const license = 'third-party/LICENSE.md';
  const scene = 'scene.js';
  const files = {
    'package.json': '{"dependencies":{"library":"1.0.0"}}',
    'package-lock.json': '{"lockfileVersion":3}',
    [vendor]: 'x'.repeat(128 * 1024),
    [license]: 'Test package license',
    [scene]: 'new Library.Scene();',
  };
  const paths = Object.keys(files);
  const { scope, capability, source, evidence } = plan.acceptance[0]!;
  const dependencyPlan = { ...plan, roles: [{ id: roleId, duty: 'Deliver a library and scene.', writePaths: paths }],
    workItems: [{ id: itemId, roleId, dependsOn: [], paths }],
    acceptance: [
      { id: 'AC-1', behavior: 'The pinned library artifact is present.', scope, capability, source, evidence, paths: [vendor] },
      { id: 'AC-2', behavior: 'The scene uses the delivered library.', scope, capability, source, evidence, paths: [vendor] },
      { id: 'AC-3', behavior: 'The scene source creates a scene.', scope, capability, source, evidence, paths: [scene] },
    ] };
  const sha256 = (content: string) => createHash('sha256').update(content).digest('hex');
  const candidateFrom = (input: DirectRoleInput) => /^实际 candidate：(.+)$/m.exec(input.prompt)![1]!;
  const pendingFrom = (input: DirectRoleInput) => JSON.parse(/^本轮待补交的验收项：(.+)$/m.exec(input.prompt)![1]!) as string[];
  let originalVerifications = 0;
  const host = fx.open(async input => {
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') return JSON.stringify(dependencyPlan);
    if (input.roleId === 'convener') return JSON.stringify({ assignments: [{ itemId, instructions: 'Build the candidate fixture.' }] });
    if (input.roleId === 'verifier') {
      originalVerifications++;
      return JSON.stringify({ candidate: candidateFrom(input), summary: 'Independent check.',
        rows: pendingFrom(input).map(id => ({ id, status: 'pass', detail: `Original review of ${id}.` })) });
    }
    assert.ok(input.worker);
    for (const [file, content] of Object.entries(files)) {
      const targetPath = path.join(input.worker.root, file);
      const digest = sha256(content);
      const claim = await input.worker.claimFileWrite({ operation: 'write', targetPath, operationId: randomUUID(),
        contentSha256: digest, signal: input.signal });
      assert.ok(claim.ok);
      await mkdir(path.dirname(targetPath), { recursive: true });
      await writeFile(targetPath, content);
      await claim.value.finish('succeeded', digest);
    }
    return JSON.stringify({ summary: 'Candidate fixture written.' });
  });
  value(await host.start({ projectRoot: fx.projectRoot, requestId: 'dependency-reverification',
    requirement: 'Use the verified package with the scene.', runtime: 'claude' }, fx.ports));
  const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, contract.id, contract.approval!.id, 'approve', '', fx.ports));
  const first = await observe(host, fx.projectRoot, view => view.approval?.recommendedOption === 'reverify-baseline');
  value(await host.decide(fx.projectRoot, first.id, first.approval!.id, 'reverify-baseline', '', fx.ports));
  const second = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue' && view.approval.id !== first.approval!.id);
  assert.equal(second.approval?.options.some(option => option.id === 'reverify-baseline'), false);
  assert.equal(originalVerifications, 2);
  await host.close();

  const ledger = createDirectDeliveryLedger(fx.root);
  let previous: DirectDelivery;
  try {
    previous = ledger.update<DirectDelivery>(fx.projectRoot, state => {
      const worker = state.jobs.find(job => job.kind === 'worker')!;
      assert.equal(worker.status, 'done');
      // Reproduce a prior desktop ledger that recorded installation but lacked export-proof support.
      worker.dependencyInstalls = [{ manager: 'npm', approvedBy: 'test fixture', turnId: worker.turnId!, toolCallId: randomUUID(),
        manifestPath: 'package.json', manifestSha256: sha256(files['package.json']),
        lockPath: 'package-lock.json', lockSha256: sha256(files['package-lock.json']),
        files: [
          { path: vendor, sha256: sha256(files[vendor]), package: 'library', version: '1.0.0', source: 'dist/library.js' },
          { path: license, sha256: sha256(files[license]), package: 'library', version: '1.0.0', source: 'LICENSE.md' },
          { path: 'package-lock.json', sha256: sha256(files['package-lock.json']) },
        ] }];
      return state;
    });
  } finally { ledger.close(); }
  const candidate = previous.integrated!.snapshot;
  const readback = candidate.files.map(file => file.path === vendor ? { ...file, textOmission: 'file-limit' as const } : file);
  const check = (state: DirectDelivery, observed = readback) =>
    candidateProofs(state, candidate, observed, 'verified-file-port-readback').find(row => row.criterionId === 'AC-1')!;
  assert.deepEqual(check(previous).missing, []);
  assert.match(check(previous).proofs[0]!.detail, /library@1\.0\.0.*full bytes hashed/);
  assert.equal(check(previous, readback.filter(file => file.path !== license)).missing.length, 1);
  assert.equal(check(previous, readback.map(file => file.path === license ? { ...file, sha256: 'f'.repeat(64) } : file)).missing.length, 1);
  const forged = structuredClone(previous);
  const sourceJob = forged.jobs.find(job => job.kind === 'worker')!;
  delete sourceJob.dependencyInstalls![0]!.files[0]!.source;
  assert.equal(check(forged).missing.length, 1);
  sourceJob.dependencyInstalls = previous.jobs.find(job => job.kind === 'worker')!.dependencyInstalls;
  sourceJob.contractDigest = 'superseded';
  assert.equal(check(forged).missing.length, 1);

  let targetedVerifications = 0;
  const reopened = fx.open(async input => {
    assert.equal(input.roleId, 'verifier');
    targetedVerifications++;
    const pending = pendingFrom(input);
    assert.deepEqual(pending, ['AC-1', 'AC-2']);
    assert.equal(candidateFrom(input), candidate.id);
    assert.match(input.prompt, /"text":"new Library\.Scene\(\);"/);
    assert.match(input.prompt, /"textOmission":"file-limit"/);
    assert.match(input.prompt, /Verified npm export library@1\.0\.0/);
    return JSON.stringify({ candidate: candidate.id, summary: 'Independently reviewed the dependency and scene.',
      rows: pending.map(id => ({ id, status: 'pass', detail: `Verified ${id} with the attached candidate and app receipt.` })) });
  });
  value(await reopened.resume(fx.ports));
  const offered = await observe(reopened, fx.projectRoot, view => view.approval?.recommendedOption === 'reverify-baseline');
  value(await reopened.decide(fx.projectRoot, offered.id, offered.approval!.id, 'reverify-baseline', '', fx.ports));
  await observe(reopened, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.equal(targetedVerifications, 1);
  const completed = createDirectDeliveryLedger(fx.root);
  try {
    const state = completed.get<DirectDelivery>(fx.projectRoot)!;
    const latestAudit = state.jobs.findLast(job => job.kind === 'verification')!;
    assert.equal(latestAudit.verificationRecovery?.dependencyEvidence?.reason, 'dependency-provenance');
    assert.match(latestAudit.verificationRecovery?.dependencyEvidence?.basis ?? '', /^[a-f0-9]{64}$/);
    assert.deepEqual(state.verification?.rows.map(row => row.status), ['pass', 'pass', 'pass']);
    assert.deepEqual(state.verification?.rows[2], previous.verification?.rows[2]);
    assert.equal(state.acceptedMissing, undefined);
    assert.equal(state.integrated?.snapshot.id, candidate.id);
    state.verification = previous.verification;
    state.publication!.reportDigest = receiptDigest([previous.verification, null]);
    assert.equal(baselineReverificationScope(state, latestAudit), undefined);
  } finally { completed.close(); }
});
