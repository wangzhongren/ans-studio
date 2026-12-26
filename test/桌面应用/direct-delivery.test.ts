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
import { checkJointReport, jointText } from '../../app/desktop/direct-delivery-joint-flow.ts';
import { repairChoices } from '../../app/desktop/direct-delivery-repair.ts';
import { DirectRoleRunError, runDirectRole, type DirectRoleInput } from '../../app/desktop/direct-delivery-roles.ts';
import { createMainI18n, mainLocale } from '../../app/desktop/i18n.ts';
import { progressOf, storeProgress } from '../../app/desktop/direct-delivery-session-recovery.ts';
import { reviewOf, storeReview } from '../../app/desktop/direct-delivery-session-review.ts';
import sessionCopy from '../../app/desktop/direct-delivery-session.json' with { type: 'json' };
import { recoveryText } from '../../app/desktop/direct-delivery-recovery.ts';
import { externalAiTaskStatus } from '../../app/desktop/external-ai-task-view.ts';
import { createEventQueue } from '../../src/common/pi-adapter/event-queue.ts';
import { registerControlledDisplayProfile } from '../runtime-core/fixtures.ts';
import type { RuntimeProviderFactory, SessionEvent, VerifierToolName, VerifierSessionEvent } from '../../src/model/runtime.ts';
import { pathToFileURL } from 'node:url';
import { baselineReverificationScope } from '../../app/desktop/direct-delivery-verification.ts';
import type { DirectDelivery, DirectDeliveryResult, DirectDeliveryView, DirectVerification } from '../../src/model/direct-delivery.ts';
import { candidateProofs, deliveryView, deriveExecutionContract, DirectDeliveryService, enqueue, readPlan, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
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

async function observe(host: DesktopDirectDelivery, root: string, check: (current: DirectDeliveryView) => boolean, attempts = 300): Promise<DirectDeliveryView> {
  for (let count = 0; count < attempts; count++) {
    const current = value(await host.read(root));
    if (check(current)) return current;
    await setTimeout(20);
  }
  assert.fail(JSON.stringify(await host.read(root)));
}

async function fixture(t: TestContext, historical: boolean | 'v2' | 'v3' | 'v8' = true) {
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
        const prior = ledger.latest<DirectDelivery>(projectRoot);
        if (!prior || historical === 'v8' && prior.closed) {
          const stat = await lstat(projectRoot);
          const identity = receiptDigest([projectRoot, stat.dev, stat.ino, stat.birthtimeMs]);
          const uuid = randomUUID();
          const value: DirectDelivery = { id: 'direct-' + (historical === 'v8' ? uuid.slice(0, 14) + '8' + uuid.slice(15) : uuid),
            requestId: input.requestId, projectRoot, identity,
            runtime: input.runtime, inputs: [{ id: input.requestId, text: input.requirement, ...(input.images?.length ? { images: input.images } : {}) }],
            jobs: [], activity: [], decisions: [], ...(historical === 'v3' && { verificationVersion: 3 }),
            ...(historical === 'v8' && { verificationVersion: 3, reviewRule: 3 }),
            ...(typeof historical === 'string' && { selfTestProfile: 'worker-test/v1' }) };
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
    wrapFiles?: (files: ReturnType<typeof createDirectFilePort>) => ReturnType<typeof createDirectFilePort>,
    contractScope?: ConstructorParameters<typeof DesktopDirectDelivery>[0]['contractScope']) {
    const files = createDirectFilePort(root, { windowsLocalAppData: temporary });
    const Host = historical ? HistoricalDirectDelivery : DesktopDirectDelivery;
    const host = new Host({ root, runRole, files: wrapFiles?.(files) ?? files, contractScope });
    hosts.add(host);
    return host;
  } };
}

for (const stage of ['planning', 'delegation'] as const) for (const stop of ['cancelled', 'deadline', 'runtime-deadline'] as const)
test('cleanup checkpoint survives SQLite restart / ' + stage + ' / ' + stop, async t => {
  const fx = await fixture(t);
  const { projectRoot, ports } = fx;
  let selected = true;
  ports.isCurrent = () => selected;
  const reason = stop === 'cancelled' ? 'cancelled' : 'deadline';
  const deadline = new AbortController();
  const runtimeStop = Promise.withResolvers<void>();
  const timeout = AbortSignal.timeout;
  if (reason === 'deadline') t.mock.method(AbortSignal, 'timeout', (duration: number) => {
    if (duration === 600_000) return deadline.signal;
    return timeout(duration);
  });
  const read = () => {
    const ledger = createDirectDeliveryLedger(fx.root);
    try { return ledger.latest<DirectDelivery>(projectRoot)!; }
    finally { ledger.close(); }
  };
  let calls = 0;
  const checkpoint = { version: 1, category: 'busy', status: 500, attempts: 1, replaySafe: false,
    at: Date.now(), stopReason: 'unsafe' } as const;
  const duringCleanup = async (control: NonNullable<DirectRoleInput['modelRecovery']>) => {
    calls++;
    selected = false;
    control.onObservation!({ ...checkpoint, status: 401 });
    assert.equal(read().modelFailures, undefined);
    selected = true;
    const malformed = { ...checkpoint, detail: 'PRIVATE-MODEL https://example.invalid' };
    assert.throws(() => control.onObservation!(malformed));
    assert.equal(read().modelFailures, undefined);
    control.onObservation!(checkpoint);
    if (stop === 'runtime-deadline') await runtimeStop.promise;
    else await new Promise<void>(resolve => control.signal!.addEventListener('abort', () => resolve(), { once: true }));
    await control.onFailure!({ ...checkpoint, stopReason: reason });
    control.onObservation!({ ...checkpoint, status: 503 });
    await control.onFailure!({ ...checkpoint, status: 503, stopReason: 'recovered' });
  };
  const host = fx.open(async input => {
    if (stage === 'delegation') return JSON.stringify(plan);
    await duringCleanup(input.modelRecovery!);
    throw new DirectRoleRunError('role-turn-aborted', true, 'Interrupted');
  });
  if (stage === 'delegation') {
    ports.decisionMode = () => ({ enabled: true, revision: 1 });
    ports.decide = async request => {
      await duringCleanup(request.modelRecovery!());
      request.onPending!({ reason: 'model-error' }, true);
      return;
    };
  }
  const start = value(await host.start({ projectRoot, requestId: 'cleanup', requirement: 'isolated fixture', runtime: 'claude' }, ports));
  const view = await observe(host, projectRoot, task => !!task.modelFailure);
  const before = read().modelFailures!.at(-1)!;
  assert.deepEqual(before.fact, view.modelFailure);
  assert.equal(before.fact.stopReason, 'unsafe');
  assert.equal(before.fact.stage, stage);
  if (reason === 'deadline') {
    if (stop === 'runtime-deadline') runtimeStop.resolve();
    else deadline.abort(new DOMException('PRIVATE-MODEL https://example.invalid', 'TimeoutError'));
    await observe(host, projectRoot, task => task.modelFailure?.stopReason === reason && !!task.approval);
  }
  await host.close();
  const original = read();
  const saved = original.modelFailures!.at(-1)!;
  assert.equal(saved.target, before.target);
  assert.equal(original.modelFailures!.length, 1);
  assert.deepEqual(saved.fact, { ...before.fact, ...checkpoint, stopReason: reason, next: stage === 'delegation' ? 'manual' : 'inspect' });
  assert.equal(original.decisions.length, 0);
  if (stage === 'delegation') assert.equal(DirectDeliveryService.delegationState(original), 'blocked');
  const reopened = fx.open(async () => { calls++; throw new Error('Unexpected dispatch'); });
  const desktop = value(await reopened.read(projectRoot));
  assert.deepEqual(desktop.modelFailure, saved.fact);
  const { identity } = original;
  const scope = { target: identity, client: 'fixture', projects: new Map([[identity, 'project']]),
    roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'fixture-grant']]) };
  const status = reopened.externalAiTask({ name: 'ans_get_task_status', arguments: { id: start.id, idType: 'taskId' } },
    { identity, projectRoot, canonicalRoot: projectRoot, selectionId: 'fixture', selectedAt: 'now',
      contractScope: scope, decisionAccess: { id: 'client', active: () => true, currentScope: () => scope } }, 'claude', ports);
  assert.ok(status.ok);
  const result = status.value as { modelFailure?: typeof saved.fact; explanation?: string };
  assert.deepEqual(result.modelFailure, saved.fact);
  assert.match(result.explanation!, /HTTP 500/);
  assert.doesNotMatch(JSON.stringify([desktop, original, status]), /PRIVATE-MODEL|example\.invalid/);
  assert.deepEqual(read(), original);
  assert.equal(calls, 1);
  t.diagnostic(JSON.stringify({ calls, stage, before: before.fact.stopReason, saved: saved.fact, decisions: original.decisions.length }));
});

type Turn = {
  candidate: string; pending: string[]; saved: { id: string; status: string }[];
  criteria: { id: string; paths?: string[]; missing: string[]; receipts: number; behavior?: boolean; workItemId?: string }[];
};

function readTurn(input: DirectRoleInput): Turn {
  return JSON.parse(input.prompt.split('\n').at(-1)!);
}

type Entry = { id: string; path?: string; entry?: string; kind: string; size: number; items?: string[]; source: string };
type Page = { ref: string; text: string; entries?: Entry[]; next?: Record<string, unknown>; pending?: string[] };

function channel(input: DirectRoleInput) {
  const { binding, exchange } = input.verifier!;
  return async (tool: VerifierToolName, args: Record<string, unknown>, options: {
    ok?: boolean; deliver?: boolean; callId?: string; candidateId?: string;
  } = {}) => {
    const event = { phase: 'request', binding: { ...binding, candidateId: options.candidateId ?? binding.candidateId },
      requestId: randomUUID(), callId: options.callId ?? randomUUID(), tool, args } as VerifierSessionEvent;
    const reply = await exchange(event);
    assert.ok(reply);
    assert.equal(reply.ok, options.ok ?? true, reply.ok ? tool : reply.message);
    assert.ok(Buffer.byteLength(reply.message) <= 48 * 1024);
    if (reply.ok && options.deliver !== false) await exchange({ ...event, phase: 'delivered' });
    return JSON.parse(reply.message) as Page;
  };
}

async function inspect(input: DirectRoleInput) {
  const use = channel(input);
  const packet = readTurn(input);
  const entries: Entry[] = [];
  let next: Record<string, unknown> | undefined = { id: 'index', items: [] };
  let pages = 0;
  while (next) {
    const page = await use('verify_list', next);
    entries.push(...page.entries!);
    next = page.next;
    pages++;
  }
  const data = new Map<Entry, Page>();
  for (const entry of entries) {
    const items = entry.items?.filter(id => packet.pending.includes(id)) ?? packet.pending;
    if (!entry.id || !items.length || !['file', 'receipt'].includes(entry.kind)) continue;
    const page = entry.kind === 'file' ? await use('verify_read', { id: entry.id, items })
      : await use('verify_receipt', { id: entry.id, items, channel: 'stdout' });
    data.set(entry, page);
  }
  const refs = (id: string) => {
    const check = packet.criteria.find(row => row.id === id)!;
    const receipt = entries.find(row => row.source === 'execution' && row.items?.includes(id));
    return [...data].filter(([entry, page]) => page.text?.trim() && (entry.path
      ? check.paths?.includes(entry.path) ?? !entry.path.startsWith('metadata-')
      : entry.items?.includes(id) && (!receipt || receipt === entry)))
      .map(([entry, page]) => ({ id: page.ref, use: !receipt ? 'evidence' : entry === receipt ? 'result'
        : entry.path === receipt.entry ? 'assertion' : 'implementation' }));
  };
  const submit = async (id: string, status: string, detail: string, extra?: Record<string, unknown>) =>
    use('verify_submit', { id, status, detail, refs: status === 'missing' ? [] : refs(id), ...extra });
  return { use, packet, entries, pages, data, refs, submit, async finish(summary: string) {
    await use('verify_finish', { summary });
    return '';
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
          const packet = readTurn(input);
          const combined = packet.criteria.find(row => row.id === 'AC-1');
          assert.match(input.prompt, /The arithmetic module doubles the sum/);
          assert.deepEqual(combined?.paths, ['alpha.js', 'beta.js']);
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
  alphaCode, beforeReply }: { failFirstPlanning?: boolean; badHash?: boolean; oldCandidate?: boolean; partialEvidence?: boolean; alphaCode?: string;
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
        const { use, packet, entries, submit, finish } = await inspect(input);
        if (oldCandidate) {
          verifying++;
          await assert.rejects(channel(input)('verify_progress', {}, { candidateId: 'earlier-candidate' }));
          assert.deepEqual((await use('verify_progress', {})).pending, packet.pending);
          const file = entries.find(row => row.path === 'alpha.js')!;
          const args = { id: file.id, items: ['AC-1'], line: 1, offset: 1 };
          const unconfirmed = await use('verify_read', args, { callId: 'pending', deliver: false });
          await use('verify_submit', { id: 'AC-1', status: 'pass', detail: 'Too early.',
            refs: [{ id: unconfirmed.ref, use: 'evidence' }] }, { ok: false });
          assert.deepEqual(await use('verify_read', args, { callId: 'pending' }), unconfirmed);
        }
        verifying++;
        for (const check of packet.criteria) await submit(check.id, check.missing.length ? 'missing' : 'pass', check.missing.join(' ') || 'Checked actual bytes and matching claims.');
        return finish('Verified direct delivery.');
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
        const content = relative === 'alpha.js' ? alphaCode ?? 'function sum(a, b) { return a + b; }\n' : relative === 'alpha-extra.js'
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

  const reopened = fx.open(runner.run, files => ({ ...files, publish: async (input, current) => {
    await writeFile(path.join(fx.projectRoot, 'alpha.js'), 'actual external edit');
    return files.publish(input, current);
  } }));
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
  await writeFile(conflict, 'edit before approval');
  assert.equal((await reopened.decide(fx.projectRoot, report.id, report.approval!.id, 'approve', '', fx.ports)).ok, false);
  assert.equal(await readFile(conflict, 'utf8'), 'edit before approval');
  await unlink(conflict);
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

async function passReview(input: DirectRoleInput, stop?: 'blocked' | 'runtime' | 'delivery' | 'lookups' | 'duplicates') {
  let turnId = randomUUID();
  input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
  const { binding, exchange, settled } = input.verifierReview!;
  assert.equal(binding.version, 3);
  const failure = new DirectRoleRunError('MODEL_REQUEST_FAILED', true, 'controlled failure',
    { errorCode: 'MODEL_REQUEST_FAILED', replaySafe: true, outcome: 'failed' });
  if (stop === 'delivery') throw failure;
  if (binding.rule === 3) {
    let prompt: string | undefined = input.prompt;
    while (prompt) {
      const source = { binding, sourceTurnId: turnId };
      await exchange({ ...source, phase: 'prompt', promptDigest: createHash('sha256').update(prompt).digest('hex') }, turnId);
      const { packet } = JSON.parse(prompt.split('\n').at(-1)!);
      if (stop === 'runtime' && packet.id === 'AC-2') throw failure;
      const blocked = stop === 'blocked' && packet.id === 'AC-2';
      const request = { ...source, tool: 'verify_submit' as const, callId: 'submit', requestId: randomUUID(),
        args: { status: blocked ? 'blocked' as const : 'pass' as const, refs: packet.refs,
          detail: blocked ? 'Conflicting requirements. PRIVATE_BODY' : 'Verified export in the frozen file.' } };
      const reply = await exchange({ ...request, phase: 'request' }, turnId);
      assert.ok(reply?.ok, reply?.message ?? 'missing response');
      await exchange({ ...request, phase: 'delivered' }, turnId);
      prompt = await settled();
      if (prompt) input.onStart?.({ turnId: turnId = randomUUID(), roleId: input.roleId, runtime: input.runtime });
    }
    return '';
  }
  await exchange({ phase: 'prompt', binding, promptDigest: createHash('sha256').update(input.prompt).digest('hex') }, turnId);
  let { packet } = JSON.parse(input.prompt.split('\n').at(-1)!);
  while (packet) {
    if (stop && packet.id === 'AC-2') {
      if (stop === 'runtime') throw failure;
      if (stop === 'lookups' || stop === 'duplicates') {
        for (let i = 0; i < (stop === 'lookups' ? 4 : 2); i++) {
          const rejected: boolean = i === 0 && stop === 'lookups';
          const request = { binding, tool: 'verify_list' as const, callId: randomUUID(), requestId: randomUUID(),
            args: { id: 'index', items: [rejected ? 'AC-1' : packet.id] } };
          const reply = await exchange({ ...request, phase: 'request' }, turnId);
          assert.equal(reply?.ok, !rejected);
          if (reply.ok) await exchange({ ...request, phase: 'delivered' }, turnId);
        }
        throw failure;
      }
      await exchange({ binding, phase: 'request', tool: 'verify_submit', callId: randomUUID(), requestId: randomUUID(),
        args: { id: packet.id, status: 'blocked', refs: packet.refs, detail: 'Conflicting requirements. Pick one export. PRIVATE_BODY' } }, turnId);
      assert.fail('blocked must end the session');
    }
    const request = { binding, tool: 'verify_submit' as const, callId: randomUUID(), requestId: randomUUID(),
      args: { id: packet.id, status: 'pass' as const, refs: packet.refs, detail: 'Verified the actual module export in the frozen file.' } };
    const reply = await exchange({ ...request, phase: 'request' }, turnId);
    assert.ok(reply?.ok, reply?.message ?? 'missing response');
    await exchange({ ...request, phase: 'delivered' }, turnId);
    packet = JSON.parse(reply.message).packet;
  }
  assert.equal(await settled(), undefined);
  return '';
}

const moduleReview = {
  ...plan, acceptance: roles.map((role, index) => ({ ...plan.acceptance[0]!, id: 'AC-' + (index + 1),
    paths: role.writePaths, behavior: 'Check the function exported in ' + role.writePaths[0] })),
  reviewTeams: roles.map((role, index) => ({ id: 'check-' + index, duty: 'Inspect ' + role.writePaths[0], criterionIds: ['AC-' + (index + 1)] })),
};
const specialists = [{ id: 'alpha', question: 'Which interface exports arithmetic?' },
  { id: 'beta', question: 'What depends on the formatter?' }];

for (const route of ['desktop', 'mcp', 'upgrade', 'joint', 'mcp-joint'] as const)
test('two roles / approved delivery with frozen execution evidence / ' + route, async t => {
  const fx = await fixture(t, false);
  const { ports, projectRoot } = fx;
  const read = () => {
    const db = createDirectDeliveryLedger(fx.root);
    try { return db.latest<DirectDelivery>(projectRoot)!; } finally { db.close(); }
  };
  const stat = await lstat(projectRoot);
  const identity = receiptDigest([projectRoot, stat.dev, stat.ino, stat.birthtimeMs]);
  const scope = { target: identity, client: 'fixture', projects: new Map([[identity, 'project']]),
    roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'grant']]) };
  const selection = { identity, projectRoot, canonicalRoot: projectRoot, selectionId: 'fixture', selectedAt: 'now',
    contractScope: scope, decisionAccess: { id: 'client', active: () => true, currentScope: () => scope } };
  const risk = { payment: false, access: false, migration: false, requested: false, basis: 'Local formatting. token PRIVATE-RISK' };
  const { reviewTeams, ...ordinary } = moduleReview;
  const independent = { ...moduleReview, reviewMode: 'independent', reviewRisk: { ...risk, requested: true, basis: 'Requested.' } };
  const mcp = route.startsWith('mcp');
  const joint = route.endsWith('joint');
  const declaration = 'joint/v1 ' + JSON.stringify({ criterionId: 'AC-3', workItemId: 'item-alpha',
    entry: 'alpha.js', modules: [{ path: 'beta.js' }] });
  const combined = { ...independent, objectives: [...ordinary.objectives, declaration],
    reviewRisk: { ...risk, basis: 'Joint testing.' },
    acceptance: [...ordinary.acceptance, { ...plan.acceptance[1], id: 'AC-3', behavior: 'Check both modules together.' }],
    reviewTeams: [...reviewTeams, { id: 'review-joint', duty: 'Check the integrated test.', criterionIds: ['AC-3'] }] };
  const role = roleFixture();
  const revised = roleFixture({ alphaCode: 'function sum(a, b) { return b + a; }\n' });
  let upgraded = false, drafts = 0, verifier = 0;
  const turns: string[] = [];
  const run = async (input: DirectRoleInput) => {
    if (input.roleId === 'chief') {
      assert.match(input.prompt, /reviewRisk/);
      if (upgraded && joint) return JSON.stringify({ kind: 'change', summary: 'Joint review',
        contract: combined, affectedItemIds: ['item-alpha'] });
      if (upgraded && route === 'upgrade') return JSON.stringify({ kind: 'change', summary: 'Independent review',
        contract: independent, affectedItemIds: [] });
      if (upgraded) return JSON.stringify(independent);
      if (++drafts === 1) return JSON.stringify(ordinary);
      return JSON.stringify({ ...ordinary, reviewRisk: risk, reviewMode: 'execution' });
    }
    if (input.roleId === 'verifier') {
      verifier++;
      assert.equal(upgraded, true);
      return passReview(input);
    }
    if (upgraded && joint && input.roleId === 'convener' && !input.executionReview)
      return JSON.stringify({ assignments: [{ itemId: 'item-alpha', instructions: 'Check the integration.' }] });
    if (!input.executionReview) return (upgraded && joint ? revised : role).run({ ...input, onSelfTest: undefined });
    assert.equal(input.roleId, 'convener');
    assert.ok(!input.worker && !input.verifier && !input.verifierReview && !input.shellOperatorChannel);
    const turnId = randomUUID();
    turns.push(turnId);
    input.onStart!({ runtime: input.runtime, roleId: input.roleId, turnId });
    const { candidate, items, ranges } = JSON.parse(input.prompt.split('\n').at(-1)!);
    if (turns.length === 1) return JSON.stringify({ candidate: 'wrong', rows: [] });
    assert.match(input.prompt, /^Correct the rejected batch/);
    return JSON.stringify({ candidate, rows: items.map(({ id }: { id: string }) => ({ id, status: 'pass',
      detail: 'Checked the function in the frozen implementation.', refs: ranges.filter((part: { criterionId: string }) =>
        part.criterionId === id).map((part: { id: string }) => part.id) })) });
  };
  let host = fx.open(run, undefined, () => scope);
  const request = { requestId: 'ordinary', requirement: 'original request' };
  if (mcp) {
    const submit = host.externalAiTask({ name: 'ans_submit_task', arguments: request }, selection, 'claude', ports);
    assert.ok(submit.ok, JSON.stringify(submit));
  } else value(await host.start({ ...request, projectRoot, runtime: 'claude' }, ports));
  const taskId = read().id;
  const query = (name: 'ans_get_task_status' | 'ans_get_task_result') => {
    const result = host.externalAiTask({ name, arguments: { id: taskId, idType: 'taskId' } }, selection, 'claude', ports);
    assert.ok(result.ok, JSON.stringify(result));
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE-RISK/);
    return result.value as { flowVersion: string; review: { judge: string; judged: number }; verification?: { judge: string };
      decision: { decisionDigest: string; options: { optionId: string }[] } };
  };
  const approve = async (card: NonNullable<DirectDeliveryView['approval']>, optionId = 'approve') => {
    if (!mcp) return value(await host.decide(projectRoot, taskId, card.id, optionId, '', ports));
    const { decision } = query('ans_get_task_status');
    assert.ok(decision.options.some(row => row.optionId === optionId));
    const result = await host.externalAiDecide({ name: 'ans_decide_task', arguments: { taskId, approvalId: card.id, optionId,
      decisionDigest: decision.decisionDigest } }, selection, 'claude', ports);
    assert.ok(result.ok, JSON.stringify(result));
  };
  const wait = () => observe(host, projectRoot, view => !!view.approval || !!view.receipt);
  const first = await wait();
  assert.equal(first.approval?.kind, 'contract', first.approval?.details ?? 'missing approval');
  assert.equal(first.review?.mode, 'execution');
  assert.equal(drafts, 2);
  assert.equal(read().draft?.contract.reviewTeams, undefined);
  await approve(first.approval!);
  let ready = await wait();
  assert.equal(ready.approval?.kind, 'delivery', ready.approval?.details ?? 'missing approval');
  assert.equal(verifier, 0);
  assert.equal(turns.length, 2);
  assert.equal(ready.verification?.judge, 'convener');
  const audit = read().jobs.find(row => row.kind === 'verification')!;
  assert.equal(audit.executionProgress?.batches[0]?.turnId, turns[1]);
  assert.doesNotMatch(audit.title, /独立|independent/i);
  assert.equal(read().verification?.session, undefined);
  assert.equal('exploration' in audit, false);
  assert.equal(audit.receiptRule, undefined);
  const status = query('ans_get_task_status');
  assert.equal(status.flowVersion, 'two-roles');
  assert.equal(status.review.judge, 'convener');
  assert.equal(status.review.judged, 2);
  await assert.rejects(lstat(path.join(projectRoot, 'alpha.js')), { code: 'ENOENT' });
  if (route === 'upgrade' || joint) {
    upgraded = true;
    const prior = ready.approval!.id;
    const requirement = joint ? declaration : 'Please independently review all items.';
    if (mcp) {
      const result = host.externalAiTask({ name: 'ans_revise_task',
        arguments: { taskId, requestId: 'upgrade', revision: requirement } }, selection, 'claude', ports);
      assert.ok(result.ok, JSON.stringify(result));
    } else value(await host.start({ projectRoot, requestId: 'upgrade', requirement, runtime: 'claude' }, ports));
    assert.equal((await host.decide(projectRoot, taskId, prior, 'approve', '', ports)).ok, false);
    const change = await wait();
    assert.equal(change.approval?.kind, 'change', change.approval?.details ?? 'missing approval');
    assert.equal(change.change?.reviewMode, 'independent', JSON.stringify(change.approval));
    assert.equal(read().contract?.value.reviewMode, 'execution');
    assert.equal(verifier, 0);
    if (joint) {
      await host.close();
      host = fx.open(run, undefined, () => scope);
      value(await host.resume(ports));
      assert.equal((await wait()).approval?.id, change.approval!.id);
      assert.equal((await host.decide(projectRoot, taskId, prior, 'approve', '', ports)).ok, false);
      await assert.rejects(lstat(path.join(projectRoot, 'alpha.js')), { code: 'ENOENT' });
    }
    if (mcp) {
      const { decision } = query('ans_get_task_status');
      scope.grants.delete(identity);
      const revoked = host.externalAiTask({ name: 'ans_get_task_status', arguments: { id: taskId, idType: 'taskId' } }, selection, 'claude', ports);
      assert.equal(revoked.ok, false);
      scope.grants.set(identity, 'replacement');
      const stale = await host.externalAiDecide({ name: 'ans_decide_task', arguments: {
        taskId, approvalId: change.approval!.id, optionId: 'approve-change', decisionDigest: decision.decisionDigest } }, selection, 'claude', ports);
      assert.equal(stale.ok, false);
      assert.equal(read().contract?.value.reviewMode, 'execution');
    }
    await approve(change.approval!, 'approve-change');
    ready = await wait();
    if (joint) {
      assert.equal(ready.joint, true);
      assert.equal(ready.review?.mode, 'independent');
      assert.equal(ready.approval?.kind, 'issue');
      assert.ok(verifier > 0, JSON.stringify(ready.approval));
      assert.equal(turns.length, 2);
      assert.equal(read().superseded?.at(-1)?.verification?.execution?.judge, 'convener');
      assert.equal(read().verification?.execution, undefined);
      assert.ok(!ready.approval?.options.some(row => row.id === 'accept-missing'));
      await assert.rejects(lstat(path.join(projectRoot, 'alpha.js')), { code: 'ENOENT' });
      return;
    }
    assert.equal(ready.approval?.kind, 'delivery', ready.approval?.details ?? 'missing approval');
    assert.equal(ready.verification?.judge, 'verifier');
    assert.equal(verifier, reviewTeams.length);
  }
  await approve(ready.approval!);
  const done = await wait();
  assert.deepEqual(done.receipt?.files, ['alpha.js', 'beta.js'], done.approval?.details ?? 'missing approval');
  assert.equal(query('ans_get_task_result').verification?.judge, upgraded ? 'verifier' : 'convener');
  assert.match(await readFile(path.join(projectRoot, 'alpha.js'), 'utf8'), /function sum/);
  assert.match(await readFile(path.join(projectRoot, 'beta.js'), 'utf8'), /function format/);
  if (route === 'desktop') {
    upgraded = true;
    for (const file of ['alpha.js', 'beta.js']) await writeFile(path.join(projectRoot, file), '// prior version\n');
    value(await host.start({ projectRoot, requestId: 'reuse', requirement: 'Inspect independently.', runtime: 'claude' }, ports));
    const reused = await wait();
    assert.equal(reused.approval?.kind, 'delivery', reused.approval?.details ?? 'missing approval');
    assert.equal(reused.review?.mode, 'independent');
    assert.ok(read().contract!.roleReuse);
    assert.equal(verifier, reviewTeams.length);
  }
});
const requestAdvice = JSON.stringify({ specialists });
const advice = (id: string) => JSON.stringify({ advice: 'Inspect ' + id, basis: 'Customer request', openQuestions: 'None' });

test('specialists and independent review teams overlap, integrate in order and replay one report before publication', async t => {
  const fx = await fixture(t, 'v8');
  const { projectRoot, ports } = fx;
  const db = createDirectDeliveryLedger(fx.root);
  const read = () => db.latest<DirectDelivery>(projectRoot)!;
  const role = roleFixture();
  const times: { id: string; turnId?: string; start: number; end?: number }[] = [];
  const images = [{ type: 'image' as const, data: 'YWJj', mimeType: 'image/png' }];
  let lead = 0, integrations = 0;
  const deadlines: (number | undefined)[] = [];
  const host = fx.open(async input => {
    if (input.roleId === 'chief') {
      deadlines.push(input.modelRecovery?.deadlineAt);
      input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
      assert.match(input.prompt, /original request/);
      assert.deepEqual(input.images, images);
      assert.ok(!input.worker && !input.shellOperatorChannel && !input.installProjectDependencies);
      if (input.prompt.includes('[planning:lead]')) { lead++; return requestAdvice; }
      const data = JSON.parse(input.prompt.split('\n').at(-1)!);
      assert.equal(read().jobs[0]?.response, undefined);
      if (input.prompt.includes('[planning:specialist]')) {
        const item = specialists.find(row => row.id === data.id);
        assert.ok(item);
        assert.deepEqual(data, item);
        await setTimeout(data.id === 'alpha' ? 110 : 20);
        return advice(data.id);
      }
      integrations++;
      assert.match(input.prompt, /\[planning:integrate\]/);
      assert.deepEqual(data.map((row: { report: unknown }) => row.report), specialists.map(({ id }) => JSON.parse(advice(id))));
      return JSON.stringify(moduleReview);
    }
    if (input.roleId !== 'verifier') return role.run({ ...input, onSelfTest: undefined });
    const { teamId } = input.verifierReview!.binding;
    assert.ok(teamId);
    const row: typeof times[number] = { id: teamId, start: Date.now() };
    const result = await passReview({ ...input, onStart: turn => {
      row.turnId = turn.turnId;
      row.start = Date.now();
      times.push(row);
      input.onStart?.(turn);
    } });
    row.end = Date.now();
    return result;
  });
  try {
    const started = value(await host.start({ projectRoot, requestId: 'teams', requirement: 'original request', runtime: 'claude', images }, ports));
    const draft = await observe(host, projectRoot, view => !!view.approval);
    assert.equal(draft.approval?.kind, 'contract', JSON.stringify(read().jobs));
    const planning = read().jobs[0]!;
    const branches = planning.planningRound!.branches;
    const limit = planning.planningRound!.deadline;
    assert.deepEqual(deadlines, [limit, limit - 200_000, limit - 200_000, limit]);
    assert.deepEqual([lead, integrations, planning.response], [1, 1, JSON.stringify(moduleReview)]);
    assert.equal(new Set(branches.map(row => row.turnId)).size, 2);
    assert.ok(branches[0]!.startedAt! < branches[1]!.endedAt! && branches[1]!.startedAt! < branches[0]!.endedAt!);
    assert.ok(branches[1]!.endedAt! < branches[0]!.endedAt!);
    value(await host.decide(projectRoot, started.id, draft.approval!.id, 'approve', '', ports));
    const ready = await observe(host, projectRoot, view => !!view.approval);
    assert.equal(ready.approval?.kind, 'delivery', JSON.stringify(ready));
    assert.equal(new Set(times.map(row => row.turnId)).size, 2);
    assert.ok(times[1]!.start < times[0]!.end! && times[0]!.start < times[1]!.end!);
    const report = read().verification!;
    assert.deepEqual(report.rows.map(row => row.id), ['AC-1', 'AC-2']);
    assert.deepEqual(report.session?.teams?.map(team => team.id), ['check-0', 'check-1']);
    await assert.rejects(lstat(path.join(projectRoot, 'alpha.js')), { code: 'ENOENT' });
    value(await host.decide(projectRoot, started.id, ready.approval!.id, 'approve', '', ports));
    const delivered = await observe(host, projectRoot, view => !!view.receipt);
    assert.deepEqual(delivered.receipt?.files, ['alpha.js', 'beta.js']);
    t.diagnostic(JSON.stringify({ branches, times, receipt: delivered.receipt?.files }));
  } finally { db.close(); }
});

test('specialist restart marks unknown work as a gap, rejects late completion and requires explicit teams at integration', async t => {
  const fx = await fixture(t, 'v8');
  const { projectRoot, ports } = fx;
  const late = Promise.withResolvers<string>();
  const db = createDirectDeliveryLedger(fx.root);
  const job = () => db.latest<DirectDelivery>(projectRoot)!.jobs[0]!;
  const first = fx.open(async input => {
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    if (input.prompt.includes('[planning:lead]')) return requestAdvice;
    return JSON.parse(input.prompt.split('\n').at(-1)!).id === 'alpha' ? late.promise : advice('beta');
  });
  try {
    value(await first.start({ projectRoot, requestId: 'restart', requirement: 'original request', runtime: 'claude' }, ports));
    await observe(first, projectRoot, () => job().planningRound?.branches[1]?.status === 'done');
    await first.close();
    const prior = job().planningRound!.branches[1];
    let integrations = 0;
    const restarted = fx.open(async input => {
      assert.match(input.prompt, /\[planning:integrate\]/);
      assert.match(input.prompt, /"gap":"interrupted"/);
      assert.match(input.prompt, /Inspect beta/);
      input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
      return JSON.stringify(++integrations === 1 ? { ...moduleReview, reviewTeams: undefined } : moduleReview);
    });
    value(await restarted.resume(ports));
    const ready = await observe(restarted, projectRoot, view => !!view.approval);
    late.resolve(advice('alpha'));
    await setTimeout(25);
    assert.equal(ready.approval?.kind, 'contract', JSON.stringify(job()));
    assert.equal(integrations, 2);
    assert.equal(job().planningRound!.branches[0]?.detail, 'interrupted');
    assert.deepEqual(job().planningRound!.branches[1], prior);
    assert.equal(job().response, JSON.stringify(moduleReview));
  } finally { late.resolve('late'); db.close(); }
});

test('compiled joint replay cannot fall back to matching legacy text or bypass a stale source', () => {
  const rule = { criterionId: 'AC-1', workItemId: 'inspect', entry: 'check.py', modules: [{ path: 'Scale.cs' }] };
  const quote = { path: 'Scale.cs', implementation: 'return n * 3;', call: 'Scale(4)', assertion: 'assert result == 12',
    output: 'Scale.cs 4 12' };
  const files = [{ path: rule.entry, text: 'result = Scale(4)\nassert result == 12' },
    { path: quote.path, text: 'int Scale(int n) { return n * 3; }' }].map(file => ({
    ...file, sha256: createHash('sha256').update(file.text).digest('hex'), size: Buffer.byteLength(file.text),
  }));
  const context = new Map([[rule.criterionId, { proofId: 'other', argv: ['python', rule.entry], cites: [] }]]);
  const run = (compiled: boolean, current = true) => {
    const report: DirectVerification = { candidate: 'frozen', summary: 'Reviewed',
      rows: [{ id: rule.criterionId, status: 'pass', detail: JSON.stringify([quote]) }] };
    checkJointReport(report, [rule], files, [{ criterionId: rule.criterionId, receiptRule: compiled ? 1 : undefined,
      proofs: [{ id: 'run', output: { stdout: quote.output } }] }], [], current, compiled ? context : undefined);
    return report;
  };
  assert.equal(run(false).rows[0]!.status, 'pass');
  assert.equal(run(true).rows[0]!.status, 'missing');
  assert.equal(run(true).summary, jointText().missing);
  assert.equal(run(true, false).summary, jointText().stale);
});

for (const pathToDecision of ['customer', 'automatic', 'explicit', 'mcp', 'stopped', 'unproven'] as const)
test('feedback continuation keeps the original receipt job, reopens signed evidence and replays the accepted correction / ' + pathToDecision, async t => {
  const fx = await fixture(t, 'v8');
  const { projectRoot, ports } = fx;
  const db = createDirectDeliveryLedger(fx.root);
  const read = () => db.latest<DirectDelivery>(projectRoot)!;
  const role = roleFixture();
  const attempts: number[] = [];
  let oldRef = '';
  const scope = (identity: string) => ({ target: identity, client: 'fixture', projects: new Map([[identity, 'project']]),
    roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'grant-1']]) });
  const host = fx.open(async input => {
    if (input.roleId === 'chief') return JSON.stringify({ ...plan, acceptance: [plan.acceptance[0]] });
    if (input.roleId !== 'verifier') return role.run({ ...input, onSelfTest: undefined });
    const { binding, exchange, settled } = input.verifierReview!;
    assert.ok(binding.rule === 3);
    attempts.push(binding.attempt);
    const turnId = randomUUID();
    input.onStart?.({ roleId: input.roleId, runtime: input.runtime, turnId });
    const source = { binding, sourceTurnId: turnId };
    await exchange({ ...source, phase: 'prompt', promptDigest: createHash('sha256').update(input.prompt).digest('hex') }, turnId);
    const { packet } = JSON.parse(input.prompt.split('\n').at(-1)!);
    const ref = packet.refs[0];
    const submission = (refs: typeof packet.refs) => ({ ...source, tool: 'verify_submit' as const,
      callId: randomUUID(), requestId: randomUUID(), args: { status: 'pass' as const, detail: 'Verified exports.', refs } });
    if (binding.attempt === 1) {
      assert.equal(binding.feedbackRule, undefined);
      oldRef = ref.id;
      for (let i = 0; i < 4; i++) {
        if (i === 3) t.mock.timers.tick(134999);
        await exchange({ ...submission([ref, { ...ref, end: 99999 }]), phase: 'request' }, turnId);
      }
      assert.fail('Legacy limit expected');
    }
    assert.equal(binding.feedbackRule, 1);
    assert.notEqual(ref.id, oldRef);
    const invalid = submission([ref, { ...ref, end: 99999 }]);
    const rejected = await exchange({ ...invalid, phase: 'request' }, turnId);
    assert.equal(rejected?.ok, false);
    assert.equal(JSON.parse(rejected!.message).field, 'refs[1].end');
    assert.deepEqual(await exchange({ ...invalid, phase: 'request' }, turnId), rejected);
    const old = await exchange({ ...submission([{ ...ref, id: oldRef }]), phase: 'request' }, turnId);
    assert.equal(JSON.parse(old!.message).field, 'refs[0].id');
    const state = reviewOf(read().jobs.at(-1)!)!.teams![0]!;
    assert.equal(state.budgets['AC-1']!.stalled, 6);
    assert.equal(state.progressAt, state.startedAt);
    assert.equal(state.rows.length, 0);
    const fixed = submission(packet.refs);
    assert.ok((await exchange({ ...fixed, phase: 'request' }, turnId))?.ok);
    await exchange({ ...fixed, phase: 'delivered' }, turnId);
    assert.equal(await settled(), undefined);
    return '';
  }, undefined, scope);
  try {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const start = value(await host.start({ projectRoot, requestId: 'feedback', requirement: 'original request', runtime: 'claude' }, ports));
    const draft = await observe(host, projectRoot, row => !!row.approval);
    // Recreate only the old queued identity before any attempt or seal exists.
    const proto: typeof db = Object.getPrototypeOf(db), update = proto.update;
    const hook = t.mock.method(proto, 'update', function (this: typeof db, key: string, apply: (task: DirectDelivery) => DirectDelivery, id?: string) {
      return update.call(this, key, raw => {
        const task = apply(raw as DirectDelivery);
        const target = task.jobs.at(-1)!;
        if (key === projectRoot && target.feedbackRule && !target.attempt) {
          delete target.feedbackRule;
          target.id = target.id.replace(/^feedback-/, 'receipt-');
        }
        return task;
      }, id);
    });
    value(await host.decide(projectRoot, start.id, draft.approval!.id, 'approve', '', ports));
    await observe(host, projectRoot, row => !!row.approval);
    hook.mock.restore();
    const frozen = read(), job = frozen.jobs.at(-1)!;
    const state = reviewOf(job)!;
    assert.ok(DirectDeliveryService.verifierFeedbackCandidate(frozen, job), JSON.stringify(frozen.approval));
    assert.equal(Date.parse(job.failures![0]!.at) - state.teams![0]!.progressAt!, 134999);
    t.mock.timers.tick(600001);
    const preview = value(await host.read(projectRoot, ports));
    assert.equal(preview.approval?.recommendedOption, 'retry');
    assert.deepEqual(read(), frozen);
    const retry = () => host.decide(projectRoot, start.id, frozen.approval!.id, 'retry', '', ports);
    if (pathToDecision === 'customer') {
      assert.equal((await Promise.all([retry(), retry()])).filter(row => row.ok).length, 1);
    } else {
      const approvalId = frozen.approval!.id;
      assert.deepEqual(frozen.approval!.options.map(option => option.id), ['revise', 'cancel']);
      db.update<DirectDelivery>(projectRoot, original => {
        Object.assign(original.approval!, { delegation: { reason: 'model-error' } });
        return original;
      });
      const legacy = read();
      assert.equal(DirectDeliveryService.delegationState(legacy), 'legacy');
      for (const drift of [
        { approval: { ...legacy.approval, delegationAttempt: 'unknown' } },
        { approval: { ...legacy.approval, delegation: { reason: 'model-error', detail: 'PRIVATE-MODEL' } } },
        { approval: { ...legacy.approval, delegation: { reason: 'manual' } } },
        { approval: { ...legacy.approval, delegation: { reason: 'not-allowed' } } },
        { approval: { ...legacy.approval, delegation: { reason: 'write-failed' } } },
        { delegationAudit: [{ version: 2 }] },
        { jobs: legacy.jobs.map((row, index) => index ? row : { ...row, status: 'active' }) },
      ]) assert.equal(DirectDeliveryService.delegationState({ ...legacy, ...drift } as DirectDelivery), 'blocked');
      let calls = 0;
      let revision = 1;
      ports.decisionMode = () => ({ enabled: true, revision });
      ports.decide = async request => {
        if (request.approval.id !== approvalId) return;
        calls++;
        const record = read().delegationAudit?.at(-1);
        assert.equal(record?.state, 'started');
        assert.equal(record.origin, calls === 1 ? 'legacy' : 'explicit');
        assert.deepEqual(request.allowedOptions.map(option => option.id), ['retry']);
        if (pathToDecision === 'automatic' || calls > 1) return { id: 'retry' };
        if (pathToDecision === 'stopped' || pathToDecision === 'unproven') {
          const partial = { version: 1, category: 'connection', status: 429, attempts: 7, replaySafe: false,
            stopReason: 'unsafe', at: Date.now() } as const;
          await request.modelRecovery!().onFailure!(partial);
          if (pathToDecision === 'stopped') request.onPending!({ reason: 'model-error' }, false, partial);
          else request.onPending!({ reason: 'model-error' });
          return;
        }
        await request.modelRecovery!().onFailure!({ version: 1, category: 'rate-limit', status: 429, attempts: 7, replaySafe: true,
          stopReason: 'deadline', at: Date.now() });
        request.onPending!({ reason: 'model-error' });
      };
      await host.resume(ports);
      if (pathToDecision === 'unproven') {
        await observe(host, projectRoot, view => view.modelFailure?.next === 'manual');
        assert.equal(DirectDeliveryService.delegationState(read()), 'blocked');
        assert.equal((await host.decide(projectRoot, start.id, approvalId, 'retry-delegation', '', ports)).ok, false);
        assert.equal(calls, 1);
        assert.deepEqual(attempts, [1]);
        return;
      }
      if (pathToDecision !== 'automatic') {
        const held = await observe(host, projectRoot, view => view.modelFailure?.next === 'decision');
        assert.equal(held.modelFailure?.status, 429);
        assert.equal(held.modelFailure?.attempts, 7);
        const damaged = read();
        if (pathToDecision === 'stopped') {
          const audit = damaged.delegationAudit!.at(-1)!;
          assert.equal(audit.stoppedCallId, held.modelFailure?.callId);
          assert.equal(held.modelFailure?.replaySafe, false);
          delete audit.stoppedCallId;
          assert.equal(DirectDeliveryService.delegationState(damaged), 'blocked');
          audit.stoppedCallId = randomUUID();
          assert.equal(DirectDeliveryService.delegationState(damaged), 'blocked');
        }
        Object.assign(damaged.modelFailures!.at(-1)!.fact, { message: 'PRIVATE-MODEL' });
        assert.equal(DirectDeliveryService.delegationState(damaged), 'blocked');
        const hidden = externalAiTaskStatus(damaged, damaged.requestId, { ...held, modelFailure: damaged.modelFailures!.at(-1)!.fact });
        assert.doesNotMatch(JSON.stringify(hidden), /PRIVATE-MODEL/);
        revision++;
        await host.resume(ports);
        assert.equal(calls, 1);
        const { identity } = frozen;
        const selection = { identity, projectRoot, canonicalRoot: projectRoot, selectionId: 'fixture', selectedAt: 'now',
          contractScope: scope(identity), decisionAccess: { id: 'client', active: () => true, currentScope: () => scope(identity) } };
        const query = () => host.externalAiTask({ name: 'ans_get_task_status',
          arguments: { id: frozen.id, idType: 'taskId' } }, selection, 'claude', ports);
        const getDigest = async () => {
          for (let poll = 0; poll < 100; poll++) {
            const result = query();
            assert.ok(result.ok);
            const status = result.value as { modelFailure?: typeof held.modelFailure; decision: { decisionDigest: string; options: {optionId: string}[] } };
            assert.deepEqual(status.modelFailure, held.modelFailure);
            if (status.decision.options.some(row => row.optionId === 'retry')) return status.decision.decisionDigest;
            await setTimeout(25);
          }
          assert.fail('Missing MCP retry');
        };
        const decide = (decisionDigest: string) => host.externalAiDecide({ name: 'ans_decide_task',
          arguments: { taskId: start.id, approvalId, optionId: 'retry', decisionDigest } }, selection, 'claude', ports);
        const old = await getDigest();
        revision++;
        assert.equal((await decide(old)).ok, false);
        const fresh = await getDigest();
        assert.notEqual(old, fresh);
        if (pathToDecision === 'explicit') {
          const ask = () => host.decide(projectRoot, start.id, approvalId, 'retry-delegation', '', ports);
          assert.equal((await Promise.all([ask(), ask()])).filter(result => result.ok).length, 1);
          assert.equal((await decide(fresh)).ok, false);
        } else {
          const choices = await Promise.all([decide(fresh), decide(fresh)]);
          assert.equal(choices.filter(result => result.ok).length, 1, JSON.stringify(choices));
        }
      }
      await observe(host, projectRoot, () => read().decisions.some(row => row.id === approvalId));
      assert.equal(calls, pathToDecision === 'explicit' ? 2 : 1);
      const byMcp = pathToDecision === 'mcp' || pathToDecision === 'stopped';
      assert.equal(read().decisions.find(row => row.id === approvalId)?.actor, byMcp ? 'mcp' : 'delegated');
      delete ports.decide;
    }
    const ready = await observe(host, projectRoot, row => !!row.approval);
    assert.equal(ready.approval?.kind, 'delivery', JSON.stringify(ready.approval));
    const latest = read(), current = latest.jobs.at(-1)!;
    assert.equal(current.id, job.id);
    assert.deepEqual(current.verifierReviewRetry?.previous, state);
    assert.equal(current.verifierReviewRetry?.feedback?.seal, state.seal);
    assert.equal(latest.decisions.filter(row => row.verifierReviewRetry?.feedbackDigest).length, 1);
    assert.equal((await retry()).ok, false);
    assert.deepEqual(attempts, [1, 2]);
    await host.close();
    const reopened = fx.open(role.run, undefined, scope);
    if (pathToDecision === 'explicit' || pathToDecision === 'mcp')
      assert.equal(value(await reopened.read(projectRoot)).modelFailure?.status, 429);
    value(await reopened.decide(projectRoot, start.id, ready.approval!.id, 'approve', '', ports));
    const delivered = await observe(reopened, projectRoot, row => !!row.receipt);
    assert.deepEqual(delivered.receipt?.files, ['alpha.js', 'beta.js']);
    t.diagnostic(JSON.stringify({ attempts, id: job.id, original: state.budgets, resumed: reviewOf(current)!.budgets,
      seal: state.seal, files: delivered.receipt.files }));
  } finally { db.close(); }
});

for (const [lost, expired] of [[false, false], [true, false], [true, true]] as const) test(expired
  ? 'receipt review replays four attempts and replaces an expired read-only turn exactly once'
  : lost
  ? 'ack retry on the linked job replays three histories, isolates the lost lookup and publishes after approval'
  : 'binding conflict on first criterion seals both attempts, retries once and replays the fresh report on delivery', async t => {
  const fx = await fixture(t, 'v3');
  const { projectRoot, ports } = fx;
  const role = roleFixture();
  const db = createDirectDeliveryLedger(fx.root);
  const read = () => db.latest<DirectDelivery>(projectRoot)!;
  const authorized: DesktopDirectDelivery[] = [];
  if (expired) t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const acceptance = expired ? [...moduleReview.acceptance, ...moduleReview.acceptance.map((row, i) =>
    ({ ...row, id: 'AC-' + (i + 3), behavior: 'Inspect published interface of ' + row.paths[0] }))] : moduleReview.acceptance;
  let prompt = '';
  const attempts: number[] = [];
  const run = async (input: DirectRoleInput) => {
    if (input.roleId === 'chief') return JSON.stringify({ ...moduleReview, acceptance, reviewTeams: undefined });
    if (input.roleId !== 'verifier') return role.run({ ...input, onSelfTest: undefined });
    const { binding, exchange } = input.verifierReview!;
    attempts.push(binding.attempt);
    if (binding.rule === 3) {
      assert.equal(binding.teamId, 'review-all');
      assert.equal(JSON.parse(input.prompt.split('\n').at(-1)!).packet.id, 'AC-1');
      if (expired && binding.attempt === 2) {
        assert.equal(binding.receiptRule, undefined);
        let packet: string | undefined = input.prompt;
        for (const item of acceptance) {
          const turnId = randomUUID();
          input.onStart?.({ roleId: input.roleId, runtime: input.runtime, turnId });
          assert.equal(JSON.parse(packet!.split('\n').at(-1)!).packet.id, item.id);
          const source = { binding, sourceTurnId: turnId };
          await exchange({ ...source, phase: 'prompt', promptDigest: createHash('sha256').update(packet!).digest('hex') }, turnId);
          if (item.id === 'AC-4') {
            t.mock.timers.tick(600_047);
            throw new DirectRoleRunError('interrupted', true, 'Controlled historical deadline');
          }
          const request = { ...source, tool: 'verify_submit' as const, callId: 'submit', requestId: randomUUID(),
            args: { status: 'missing' as const, refs: [], detail: 'Missing evidence of the exported function.' } };
          const reply = await exchange({ ...request, phase: 'request' }, turnId);
          assert.ok(reply?.ok, reply?.message ?? 'missing response');
          await exchange({ ...request, phase: 'delivered' }, turnId);
          packet = await input.verifierReview!.settled();
        }
        assert.fail('Expected the old deadline');
      }
      if (lost && attempts.length <= 4) {
        const turnId = randomUUID();
        input.onStart?.({ roleId: input.roleId, runtime: input.runtime, turnId });
        const source = { binding, sourceTurnId: turnId };
        await exchange({ ...source, phase: 'prompt', promptDigest: createHash('sha256').update(input.prompt).digest('hex') }, turnId);
        const callId = 'list';
        const requestId = randomUUID();
        const query = { ...source, callId, requestId, tool: 'verify_list' as const, args: { id: 'index' as const } };
        const reply = await exchange({ ...query, phase: 'request' }, turnId);
        assert.ok(reply?.ok);
        if (binding.attempt === 1) {
          assert.equal(binding.ackRule, undefined);
          await exchange({ ...query, phase: 'delivered' }, turnId);
          const file = JSON.parse(input.prompt.split('\n').at(-1)!).packet.excerpts[0].id;
          const result = await exchange({ ...source, phase: 'request', requestId: randomUUID(), callId: 'search',
            tool: 'verify_search', args: { id: file, query: 'sum' } }, turnId);
          assert.ok(result?.ok);
        } else {
          assert.equal(binding.ackRule, 1);
          await exchange({ ...source, phase: 'rejected', category: 'lookup', code: 'missing-delivery',
            callId, waitingFor: { callId, requestId } }, turnId);
          input.verifierReview!.isolated!();
        }
        throw new DirectRoleRunError('interrupted', true, 'Controlled disconnect');
      }
      assert.equal(binding.ackRule, 1);
      if (expired) assert.equal(binding.receiptRule, 1);
      return passReview(input);
    }
    const turnId = randomUUID();
    input.onStart?.({ roleId: input.roleId, runtime: input.runtime, turnId });
    prompt = input.prompt;
    await exchange({ phase: 'prompt', binding, promptDigest: createHash('sha256').update(prompt).digest('hex') }, turnId);
    for (let index = 0; index < 4; index++) {
      const valid: boolean = index === 3 && binding.attempt === 1;
      const event = { binding, tool: 'verify_list' as const, requestId: randomUUID(), callId: randomUUID(),
        args: { id: 'index', items: valid ? ['AC-1'] : [] } };
      const reply = await exchange({ ...event, phase: 'request' }, turnId);
      assert.equal(reply?.ok, valid);
      if (valid) await exchange({ ...event, phase: 'delivered' }, turnId);
    }
    throw new DirectRoleRunError('MODEL_REQUEST_FAILED', true, 'Controlled stop');
  };
  try {
    const old = fx.open(run);
    const start = value(await old.start({ projectRoot, requestId: 'conflict', requirement: 'original request', runtime: 'claude' }, ports));
    const draft = await observe(old, projectRoot, view => !!view.approval);
    value(await old.decide(projectRoot, start.id, draft.approval!.id, 'approve', '', ports));
    await observe(old, projectRoot, view => !!view.approval);
    await old.close();
    const first = read();
    const job = first.jobs.at(-1)!;
    const trace = reviewOf(job)!;
    assert.equal(trace.budgets['AC-1']!.stalled, 0);
    const legacy = [...sessionCopy[trace.locale].legacyReview, prompt.split('\n').at(-1)!].join('\n');
    const pack = trace.packages[0]!;
    trace.budgets['AC-1']!.bytes += Buffer.byteLength(legacy) - pack.bytes;
    pack.bytes = Buffer.byteLength(legacy);
    trace.turns[0]!.digest = pack.digest = createHash('sha256').update(legacy).digest('hex');
    delete trace.rule;
    delete trace.safeToRetry;
    trace.stop = 'budget';
    trace.budgets['AC-1']!.stalled = 4;
    storeReview(job, trace);
    const card = first.approval!;
    delete card.recommendedOption;
    card.options = card.options.filter(row => row.id !== 'retry');
    card.summary = job.detail = job.failures![0]!.detail = recoveryText().reviewStop.budget;
    db.update(projectRoot, () => first);
    const second = fx.open(run);
    value(await second.decide(projectRoot, start.id, card.id, 'retry', '', ports));
    await observe(second, projectRoot, view => !!view.approval);
    await second.close();
    const stopped = read();
    const prior = stopped.jobs.at(-1)!;
    assert.ok(DirectDeliveryService.verifierBindingCandidate(stopped, prior), JSON.stringify(prior));
    const { identity } = stopped;
    const scope = { client: 'isolated', target: identity, projects: new Map([[identity, 'project']]),
      roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'original']]) };
    const openAuthorized = () => new DesktopDirectDelivery({ root: fx.root, runRole: run, contractScope: () => scope,
      files: createDirectFilePort(fx.root, { windowsLocalAppData: path.dirname(fx.root) }) });
    const host = openAuthorized();
    authorized.push(host);
    const preview = value(await host.read(projectRoot, ports));
    assert.equal(preview.approval?.recommendedOption, 'retry', JSON.stringify(preview));
    assert.deepEqual(read(), stopped);
    assert.deepEqual(attempts, [1, 2]);
    const retry = () => host.decide(projectRoot, start.id, stopped.approval!.id, 'retry', '', ports);
    scope.grants.set(identity, 'changed');
    assert.equal((await retry()).ok, false);
    assert.deepEqual(read(), stopped);
    scope.grants.set(identity, 'original');
    if (lost) {
      // Recreate the previous release's UUIDv8 migration in the temporary
      // ledger, before any target claim. The host generates all three journals.
      const proto: typeof db = Object.getPrototypeOf(db);
      const update = proto.update;
      t.mock.method(proto, 'update', function (this: typeof db, key: string, apply: (task: DirectDelivery) => DirectDelivery, id?: string) {
        return update.call(this, key, raw => {
          const task = apply(raw as DirectDelivery);
          const target = task.jobs.at(-1)!;
          if (key !== projectRoot || target.reviewSourceId !== prior.id || target.attempt || !target.ackRule) return task;
          const source = task.jobs.at(-2)!;
          const { verifierBindingRetry: migration, ...decision } = task.decisions.at(-1)!;
          const { historyDigest: _, ...link } = migration!;
          delete target.ackRule;
          delete target.receiptRule;
          delete target.feedbackRule;
          const uuid = target.id.replace(/^(feedback|receipt)-/, '');
          target.id = source.reviewReplacementId = migration!.replacementId = link.replacementId =
            uuid.slice(0, 14) + '8' + uuid.slice(15);
          migration!.historyDigest = receiptDigest(['direct-binding/v3', task.projectRoot, task.identity, task.runtime,
            task.id, source, task.decisions.slice(0, -1), decision, link]);
          return task;
        }, id);
      });
    }
    const replies = await Promise.all([retry(), retry()]);
    assert.equal(replies.filter(reply => reply.ok).length, 1, JSON.stringify(replies));
    let ready = await observe(host, projectRoot, view => !!view.approval);
    if (lost) {
      const frozen = read();
      const target = frozen.jobs.at(-1)!;
      const trace = reviewOf(target)!;
      assert.equal(trace.stop, 'delivery', JSON.stringify(ready));
      assert.equal(trace.rows.length, 0);
      assert.ok(DirectDeliveryService.verifierAckCandidate(frozen, target), JSON.stringify(target));
      assert.deepEqual(ready.approval!.options.map(row => row.id), ['revise', 'cancel']);
      const twice = () => host.decide(projectRoot, start.id, frozen.approval!.id, 'retry', '', ports);
      const projected = value(await host.read(projectRoot, ports));
      assert.equal(projected.approval?.recommendedOption, 'retry', JSON.stringify(projected));
      assert.deepEqual(read(), frozen);
      scope.grants.set(identity, 'changed');
      assert.equal((await twice()).ok, false);
      assert.deepEqual(read(), frozen);
      scope.grants.set(identity, 'original');
      const repeat = await Promise.all([twice(), twice()]);
      assert.equal(repeat.filter(row => row.ok).length, 1, JSON.stringify(repeat));
      ready = await observe(host, projectRoot, view => !!view.approval);
      const task = read();
      const current = task.jobs.at(-1)!;
      assert.equal(current.id, target.id);
      assert.equal(current.attempt, 2);
      assert.deepEqual(current.verifierReviewRetry?.previous, trace);
      assert.equal(current.verifierReviewRetry?.ack?.seal, trace.seal);
      assert.equal(task.decisions.filter(row => row.verifierReviewRetry?.ackDigest).length, 1);
      const final = reviewOf(current)!;
      assert.equal(final.ackRule, 1, JSON.stringify(ready));
      assert.ok(final.budgets['AC-1']!.bytes > trace.budgets['AC-1']!.bytes);
      assert.ok(final.budgets['AC-1']!.calls > trace.budgets['AC-1']!.calls);
      assert.equal((await twice()).ok, false);
      t.diagnostic(JSON.stringify({ id: target.id, first: trace.budgets['AC-1'], after: final.budgets['AC-1'],
        attempts: final.packages.map(row => row.attempt), deadline: current.reviewDeadline }));
      if (expired) {
        assert.deepEqual(final.rows.map(row => row.status), ['missing', 'missing', 'missing'], JSON.stringify(ready));
        assert.equal(final.stop, 'timeout');
        assert.deepEqual(final.pending, ['AC-4']);
        assert.equal(Date.parse(current.failures!.at(-1)!.at), current.reviewDeadline! + 47);
        assert.ok(DirectDeliveryService.verifierReceiptCandidate(task, current));
        const projected = value(await host.read(projectRoot, ports));
        assert.equal(projected.approval?.recommendedOption, 'retry', JSON.stringify(projected));
        assert.deepEqual(read(), task);
        const replace = () => host.decide(projectRoot, start.id, task.approval!.id, 'retry', '', ports);
        scope.grants.set(identity, 'changed');
        assert.equal((await replace()).ok, false);
        assert.deepEqual(read(), task);
        scope.grants.set(identity, 'original');
        assert.equal((await Promise.all([replace(), replace()])).filter(row => row.ok).length, 1);
        ready = await observe(host, projectRoot, view => !!view.approval);
        const renewed = read();
        const next = renewed.jobs.at(-1)!;
        assert.equal(next.receiptSourceId, current.id);
        assert.equal(next.reviewDeadline, 0);
        assert.equal(next.attempt, 1);
        assert.equal(renewed.decisions.filter(row => row.verifierReceiptRetry).length, 1);
        assert.deepEqual(renewed.jobs.at(-2), { ...current, status: 'done', receiptReplacementId: next.id });
        assert.deepEqual(reviewOf(next)?.rows.map(row => row.status), Array(4).fill('pass'), JSON.stringify(ready));
        assert.equal((await replace()).ok, false);
      }
    }
    const latest = read();
    assert.equal(ready.approval?.kind, 'delivery', JSON.stringify(ready));
    assert.deepEqual(attempts, expired ? [1, 2, 1, 2, 1] : lost ? [1, 2, 1, 2, 2] : [1, 2, 1]);
    const sourceIndex = expired ? -3 : -2;
    assert.equal(latest.jobs.at(sourceIndex + 1)?.reviewSourceId, prior.id);
    assert.equal(latest.jobs.at(sourceIndex)?.reviewReplacementId, latest.jobs.at(sourceIndex + 1)?.id);
    assert.deepEqual(reviewOf(latest.jobs.at(sourceIndex)!), reviewOf(prior));
    assert.deepEqual(latest.jobs.at(sourceIndex)?.verifierReviewRetry, prior.verifierReviewRetry);
    assert.equal((await retry()).ok, false);
    await host.close();
    const reopen = openAuthorized();
    authorized.push(reopen);
    scope.grants.set(identity, 'changed');
    assert.equal((await reopen.decide(projectRoot, start.id, ready.approval!.id, 'approve', '', ports)).ok, false);
    assert.deepEqual(read(), latest);
    scope.grants.set(identity, 'original');
    value(await reopen.decide(projectRoot, start.id, ready.approval!.id, 'approve', '', ports));
    const delivered = await observe(reopen, projectRoot, view => !!view.receipt);
    assert.deepEqual(delivered.receipt?.files, ['alpha.js', 'beta.js']);
    t.diagnostic(JSON.stringify({ attempts, prior: prior.id, replacement: latest.jobs.at(-1)?.id,
      links: latest.decisions.filter(row => row.verifierBindingRetry).length, files: delivered.receipt.files }));
  } finally {
    for (const instance of authorized) await instance.close();
    db.close();
  }
});

test('specialist gaps remain internal and a new input invalidates the earlier round', async t => {
  const fx = await fixture(t, 'v8');
  const { projectRoot, ports } = fx;
  const db = createDirectDeliveryLedger(fx.root);
  const jobs = () => db.latest<DirectDelivery>(projectRoot)!.jobs;
  const late = Promise.withResolvers<string>();
  const invoked: string[] = [];
  const stale: AbortSignal[] = [];
  const host = fx.open(async input => {
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    const changed = input.prompt.includes('Keep both exports');
    if (input.prompt.includes('[planning:lead]')) return requestAdvice;
    if (input.prompt.includes('[planning:specialist]')) {
      if (!changed) {
        stale.push(input.signal!);
        return stale.length === 1 ? late.promise : new Promise(resolve => input.signal!.addEventListener('abort', () => resolve('late')));
      }
      const { id } = JSON.parse(input.prompt.split('\n').at(-1)!);
      if (id === 'alpha') throw new Error('No capacity');
      return requestAdvice;
    }
    assert.ok(changed);
    invoked.push(input.prompt);
    return JSON.stringify(moduleReview);
  });
  try {
    const base = { projectRoot, runtime: 'claude' as const };
    value(await host.start({ ...base, requestId: 'before', requirement: 'Implement both modules' }, ports));
    await observe(host, projectRoot, () => jobs()[0]?.planningRound?.branches.every(row => !!row.turnId) === true);
    value(await host.start({ ...base, requestId: 'after', requirement: 'Keep both exports' }, ports));
    late.resolve(advice('old'));
    const current = await observe(host, projectRoot, view => !!view.approval);
    assert.equal(current.approval?.kind, 'contract');
    assert.equal(invoked.length, 1);
    assert.equal(stale.length, 2);
    assert.ok(stale.every(signal => signal.aborted));
    assert.match(invoked[0]!, /"gap":"runtime"/);
    assert.match(invoked[0]!, /"gap":"invalid"/);
    assert.equal(jobs()[0]?.response, undefined);
    assert.ok(jobs()[0]?.planningRound?.branches.every(row => !row.response));
    assert.equal(jobs().filter(job => job.response).length, 1);
  } finally { late.resolve('late'); db.close(); }
});

for (const scenario of ['runtime', 'blocked', 'delivery', 'twice'] as const)
test('v3 keeps item counts and limits explicit retry / ' + scenario, async t => {
  const fx = await fixture(t, 'v8');
  const attempts: number[] = [];
  const role = roleFixture();
  const host = fx.open(async input => {
    if (input.roleId === 'chief') {
      input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
      return JSON.stringify({ ...plan, acceptance: roles.map((row, index) => ({ ...plan.acceptance[0]!,
        id: 'AC-' + (index + 1), paths: row.writePaths, behavior: 'Check the function exported in ' + row.writePaths[0] })) });
    }
    if (input.roleId === 'verifier') {
      attempts.push(input.verifierReview!.binding.attempt);
      if (attempts.length === 2) assert.equal(JSON.parse(input.prompt.split('\n').at(-1)!).packet.id, 'AC-2');
      return passReview(input, scenario === 'twice' ? 'runtime' : attempts.length === 1 ? scenario : undefined);
    }
    if (input.roleId === 'worker-alpha') {
      assert.match(input.prompt, /AC-1/);
      assert.doesNotMatch(input.prompt, /AC-2/);
      return role.run({ ...input, onSelfTest: undefined });
    }
    return role.run(input);
  });
  const { projectRoot, ports } = fx;
  const started = value(await host.start({ projectRoot, requestId: 'review-' + scenario, requirement: 'original request', runtime: 'claude' }, ports));
  const planCard = await observe(host, projectRoot, view => !!view.approval);
  value(await host.decide(projectRoot, started.id, planCard.approval!.id, 'approve', '', ports));
  const issue = await observe(host, projectRoot, view => !!view.approval);
  const db = createDirectDeliveryLedger(fx.root);
  try {
    const current = db.latest<DirectDelivery>(projectRoot)!;
    const state = reviewOf(current.jobs.at(-1)!)!;
    assert.ok(state, current.jobs.at(-1)?.detail ?? 'missing state');
    assert.equal(state.stop, scenario === 'twice' ? 'runtime' : scenario);
    assert.equal(state.rows.length, scenario === 'delivery' ? 0 : 1);
    assert.equal(current.verification, undefined);
    const status = externalAiTaskStatus(current, current.requestId, issue);
    const group = state.teams![0]!;
    assert.equal(state.receiptRule, 1);
    assert.equal(state.deadline, 0);
    assert.ok(group.progressAt! >= group.startedAt!);
    assert.ok(issue.approval?.details?.includes(new Date(group.progressAt!).toISOString()));
    assert.deepEqual(status.review, { saved: state.rows.length, remaining: state.pending.length, current: state.pending[0], stop: state.stop,
      teams: [{ id: 'review-all', saved: state.rows.length, remaining: state.pending.length, current: state.pending[0],
        stop: state.stop, progressAt: group.progressAt }] });
    assert.ok(issue.approval?.details?.includes(state.pending[0]!));
    assert.doesNotMatch(JSON.stringify([status, issue]), /PRIVATE_BODY/);
    const decide = (option: string) => host.decide(projectRoot, started.id, issue.approval!.id, option, '', ports);
    assert.equal((await decide('reply')).ok, false);
    assert.equal((await decide('accept-missing')).ok, false);
    if (scenario === 'blocked' || scenario === 'delivery') {
      assert.equal((await decide('retry')).ok, false);
      assert.deepEqual(issue.approval?.options.map(row => row.id), ['revise', 'cancel']);
      return;
    }
    assert.equal(issue.approval?.recommendedOption, 'retry');
    const decisions = await Promise.all([decide('retry'), decide('retry')]);
    assert.equal(decisions.filter(row => row.ok).length, 1, JSON.stringify(decisions));
    const next = await observe(host, projectRoot, view => !!view.approval);
    const latest = db.latest<DirectDelivery>(projectRoot)!;
    const resumed = reviewOf(latest.jobs.at(-1)!)!;
    assert.deepEqual(attempts, [1, 2]);
    assert.deepEqual(resumed.rows[0], state.rows[0]);
    assert.ok(resumed.budgets['AC-2']!.bytes > state.budgets['AC-2']!.bytes);
    assert.equal(latest.decisions.filter(row => row.option === 'retry').length, 1);
    if (scenario === 'twice') {
      assert.equal(resumed.stop, 'runtime');
      assert.deepEqual(next.approval?.options.map(row => row.id), ['revise', 'cancel']);
      assert.equal((await host.decide(projectRoot, started.id, next.approval!.id, 'retry', '', ports)).ok, false);
    } else {
      assert.equal(next.approval?.kind, 'delivery');
      await t.test('v3 desktop and MCP keep the active repair visible across candidate replacement', async () => {
        // Freeze the interval between a repair integration and the read-only retest.
        // The real verification journal still names the previous candidate.
        const repair = structuredClone(latest);
        const decisionId = repair.approval!.id;
        delete repair.approval;
        delete repair.verification;
        delete repair.publication;
        repair.decisions.push({ id: decisionId, actor: 'customer', option: 'repair', at: new Date().toISOString() });
        const baseId = receiptDigest('newly integrated candidate');
        repair.integrated!.snapshot = { ...repair.integrated!.snapshot, id: baseId };
        const assignment = enqueue(repair, 'assignment', '执行', 'Retest', { baseId });
        assignment.status = 'done';
        const worker = enqueue(repair, 'worker', 'worker-alpha', 'Retest', { baseId, itemId: 'item-alpha', evidenceOnly: true });
        worker.status = 'active';
        worker.lease = randomUUID();
        repair.repairPlan = { contractDigest: repair.contract!.digest, revisionId: repair.revisionId, decisionId,
          waves: [[{ itemId: 'item-alpha', mode: 'write', paths: ['alpha.js'], criteria: [{ id: 'AC-1', detail: 'repair' }] }],
            [{ itemId: 'item-alpha', mode: 'self-test', paths: ['alpha.js'], criteria: [{ id: 'AC-1', detail: 'retest' }] }]],
          waveIndex: 1, active: { assignmentId: assignment.id, workerIds: [worker.id] } };
        try {
          db.update(projectRoot, () => repair);
          const working = value(await host.read(projectRoot));
          assert.equal(working.approval, undefined);
          assert.equal(working.verification, undefined);
          const mcp = externalAiTaskStatus(repair, repair.requestId, working);
          assert.equal(mcp.status, 'executing');
          assert.equal(mcp.review, undefined);
          assert.equal(mcp.decision, undefined);
          assert.equal((await host.decide(projectRoot, repair.id, decisionId, 'approve', '', ports)).ok, false);
          worker.status = 'attention';
          delete worker.lease;
          repair.approval = { id: randomUUID(), jobId: worker.id, kind: 'issue', summary: 'Retest interrupted',
            options: [{ id: 'cancel', label: 'Cancel' }] };
          db.update(projectRoot, () => repair);
          const stopped = value(await host.read(projectRoot));
          assert.deepEqual(stopped.approval, repair.approval);
          assert.equal(externalAiTaskStatus(repair, repair.requestId, stopped).decision?.options.length, 1);
          delete repair.repairPlan;
          db.update(projectRoot, () => repair);
          assert.deepEqual(value(await host.read(projectRoot)).approval?.options, [], 'Unexplained candidate changes still block actions');
        } finally { db.update(projectRoot, () => latest); }
      });
      value(await host.decide(projectRoot, started.id, next.approval!.id, 'approve', '', ports));
      await observe(host, projectRoot, view => !!view.receipt);
    }
  } finally { db.close(); }
});

for (const actor of ['customer', 'delegated', 'mcp'] as const)
test('v3 legacy budget card replays a saved item and resumes once / ' + actor, async t => {
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(async () => { for (const close of cleanups) await close(); });
  const fx = await fixture(t, 'v3');
  const { root, projectRoot } = fx;
  const role = roleFixture();
  let prompt = '';
  const prior = fx.open(async input => {
    if (input.roleId === 'chief') {
      input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
      return JSON.stringify({ ...plan, acceptance: roles.map((row, index) => ({ ...plan.acceptance[0]!,
        id: 'AC-' + (index + 1), paths: row.writePaths, behavior: 'Check the function exported in ' + row.writePaths[0] })) });
    }
    if (input.roleId !== 'verifier') return role.run({ ...input, onSelfTest: undefined });
    prompt = input.prompt;
    return passReview(input, 'lookups');
  });
  const started = value(await prior.start({ projectRoot, requestId: 'budget-' + actor, requirement: 'original request', runtime: 'claude' }, fx.ports));
  const planCard = await observe(prior, projectRoot, view => !!view.approval);
  value(await prior.decide(projectRoot, started.id, planCard.approval!.id, 'approve', '', fx.ports));
  await observe(prior, projectRoot, view => !!view.approval);
  await prior.close();
  const db = createDirectDeliveryLedger(root);
  cleanups.push(() => db.close());
  const read = () => db.latest<DirectDelivery>(projectRoot)!;
  // Use the actual accepted packet, calls and receipts. Rebuild only the historical
  // envelope and accounting so this regression is independent of installed packages.
  const original = read();
  const job = original.jobs.at(-1)!;
  const state = reviewOf(job)!;
  assert.deepEqual(state.calls.map(call => call.ok), [true, false, true, true, true]);
  assert.equal(state.budgets['AC-2']!.stalled, 2);
  const legacy = [...sessionCopy[state.locale].legacyReview, prompt.split('\n').at(-1)!].join('\n');
  const pack = state.packages[0]!;
  state.budgets['AC-1']!.bytes += Buffer.byteLength(legacy) - pack.bytes;
  pack.bytes = Buffer.byteLength(legacy);
  state.turns[0]!.digest = pack.digest = createHash('sha256').update(legacy).digest('hex');
  delete state.rule;
  delete state.safeToRetry;
  state.stop = 'budget';
  state.budgets['AC-2']!.stalled = 4;
  storeReview(job, state);
  const card = original.approval!;
  delete card.recommendedOption;
  card.options = card.options.filter(row => row.id !== 'retry');
  card.summary = job.detail = job.failures![0]!.detail = recoveryText().reviewStop.budget;
  const restore = (value: DirectDelivery) => db.update(projectRoot, () => structuredClone(value));
  restore(original);
  const { identity } = original;
  const scope = { target: identity, client: 'fixture', projects: new Map([[identity, 'project']]),
    roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'scope']]) };
  const selection = { identity, projectRoot, canonicalRoot: projectRoot, selectionId: 'fixture', selectedAt: 'now',
    contractScope: scope, decisionAccess: { id: 'grant', active: () => true, currentScope: () => scope } };
  const attempts: number[] = [];
  const host = new DesktopDirectDelivery({ root, files: createDirectFilePort(root, { windowsLocalAppData: path.dirname(root) }),
    contractScope: () => scope, runRole: async input => {
      attempts.push(input.verifierReview!.binding.attempt);
      assert.equal(JSON.parse(input.prompt.split('\n').at(-1)!).packet.id, 'AC-2');
      return passReview(input, actor === 'mcp' ? 'duplicates' : undefined);
    } });
  cleanups.unshift(() => host.close());
  const ports: DirectDeliveryProjectPorts = { ...fx.ports, decisionMode: () => ({ enabled: actor !== 'customer' }),
    ...(actor === 'delegated' && { decide: async ({ recommendedOption }) => recommendedOption === 'retry' ? { id: 'retry' } : undefined }) };
  const retry = () => host.decide(projectRoot, started.id, card.id, 'retry', '', ports);
  if (actor === 'customer') {
    for (const fault of ['late', 'in-flight', 'changed', 'other-job'] as const) {
      const invalid = structuredClone(original);
      const work = invalid.jobs.at(-1)!;
      if (fault === 'late') work.failures![0]!.at = new Date(state.deadline).toISOString();
      if (fault === 'in-flight') work.sent = true;
      if (fault === 'other-job') invalid.jobs[0]!.status = 'active';
      if (fault === 'changed') {
        const changed = reviewOf(work)!;
        changed.calls.at(-1)!.result = receiptDigest('other result');
        storeReview(work, changed);
      }
      restore(invalid);
      assert.equal((await retry()).ok, false, fault);
      assert.deepEqual(read(), invalid);
    }
    restore(original);
  }
  const preview = value(await host.read(projectRoot, ports));
  assert.equal(preview.approval?.recommendedOption, 'retry');
  assert.deepEqual(read(), original);
  assert.deepEqual(attempts, []);
  if (actor === 'mcp') {
    let decisionDigest: string | undefined;
    for (let i = 0; !decisionDigest && i < 60; i++) {
      const status = host.externalAiTask({ name: 'ans_get_task_status', arguments: { id: started.id, idType: 'taskId' } }, selection, 'claude', ports);
      assert.ok(status.ok);
      const { decision } = status.value as { decision: { decisionDigest: string; options: { optionId: string }[] } };
      if (decision.options.some(row => row.optionId === 'retry')) decisionDigest = decision.decisionDigest;
      else await setTimeout(25);
    }
    assert.ok(decisionDigest);
    assert.deepEqual(read(), original);
    const result = await host.externalAiDecide({ name: 'ans_decide_task',
      arguments: { taskId: started.id, approvalId: card.id, optionId: 'retry', decisionDigest } }, selection, 'claude', ports);
    assert.ok(result.ok, JSON.stringify(result));
  } else if (actor === 'customer') {
    const results = await Promise.all([retry(), retry()]);
    assert.equal(results.filter(row => row.ok).length, 1, JSON.stringify(results));
  } else await host.resume(ports);
  const after = await observe(host, projectRoot, view => !!view.approval && view.approval.id !== card.id);
  const latest = read();
  const work = latest.jobs.at(-1)!;
  const next = reviewOf(work)!;
  assert.deepEqual(attempts, [2]);
  assert.equal(work.id, job.id);
  assert.deepEqual(work.verifierReviewRetry?.previous, state);
  assert.equal(work.verifierReviewRetry?.recount?.budgets['AC-2']?.stalled, 2);
  assert.equal(next.rule, 2);
  assert.deepEqual(next.rows[0], state.rows[0]);
  assert.ok(next.budgets['AC-2']!.bytes > state.budgets['AC-2']!.bytes);
  assert.deepEqual(latest.decisions.filter(row => row.id === card.id).map(row => row.actor), [actor]);
  if (actor === 'mcp') {
    assert.equal(next.stop, 'budget');
    assert.equal(next.budgets['AC-2']!.stalled, 4);
    assert.equal(next.budgets['AC-2']!.calls, 6);
    assert.deepEqual(after.approval?.options.map(row => row.id), ['revise', 'cancel']);
    assert.equal((await host.decide(projectRoot, started.id, after.approval!.id, 'retry', '', ports)).ok, false);
  } else assert.equal(after.approval?.kind, 'delivery');
});

test('a new delivery adopts legacy approved project roles and keeps the Worker within the current work item', async t => {
  const fx = await fixture(t, 'v8');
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
  let publishedVersion: string | undefined;
  const documents = path.join(fx.projectRoot, '.ans', 'roles');
  const host = fx.open(async input => {
    if (input.roleId === 'verifier') return passReview(input);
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
    assert.match(input.prompt, /"evidence"/);
    return JSON.stringify({ summary: 'Applied narrow change.', evidence: [{ id: 'AC-1', detail: 'Export added.',
      files: [{ use: 'evidence', path: 'alpha.js', line: 1, end: 1 }], runs: [] }] });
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
    assert.equal(final.verificationVersion, 3);
    assert.equal(final.jobs.find(job => job.kind === 'worker')?.evidence?.[0]?.files[0]?.path, 'alpha.js');
    assert.equal(reviewOf(final.jobs.find(job => job.kind === 'verification')!)?.packages[0]?.delivered, true);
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

for (const runtime of ['pi', 'codex', 'claude'] as const)
test('v2 delivery sends missing behavioral evidence to the original owner and binds the approved script to the candidate / ' + runtime, async t => {
  const fx = await fixture(t, 'v2');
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
      const provider: RuntimeProviderFactory = options => {
        registerControlledDisplayProfile(options);
        assert.equal(options.runtime, runtime);
        const tools = options.tools.map(tool => tool.name);
        assert.deepEqual(tools, ['verify_list','verify_search','verify_read','verify_receipt','verify_progress','verify_submit','verify_finish']);
        const queue = createEventQueue<SessionEvent>();
        let prompts = 0;
        const use = async (name: string, args: Record<string, unknown>, ok = true) => {
          const tool = options.tools.find(item => item.name === name)!;
          const toolCallId = randomUUID();
          const result = await tool.handler({ name, args, toolCallId });
          assert.equal(result.ok, ok, result.ok ? name : result.message);
          if (ok) assert.ok(tool.confirmVerifierDelivery!(result.verifierReplyId!, toolCallId, result.message));
          return JSON.parse(result.message);
        };
        return { async composeContext(role) { return { systemPrompt: role.cardText }; }, async bindRole(role) {
          assert.equal(role.id, 'verifier');
          return { async prompt(prompt) {
            prompts++;
            assert.ok(Buffer.byteLength(prompt) <= 48 * 1024);
            const packet = readTurn(input);
            const items = packet.pending;
            if (prompts === 1) {
              assert.equal(prompt, input.prompt);
              assert.ok(!prompt.includes(source.trim()) && !prompt.includes('assert.equal(discount'));
              queue.push({ kind: 'message', summary: JSON.stringify({ summary: 'spoofed finish', rows: [] }) });
            } else {
              assert.equal(prompts, 2);
              const { entries } = await use('verify_list', { id: 'index', items: [] });
              const file = (name: string) => entries.find((row: Entry) => row.path === name).id;
              const check = packet.criteria.find(row => row.id === 'AC-1')!;
              observedProofs.push({ ...check, criterionId: check.id, proofs: entries.filter((row: Entry) => row.kind === 'receipt') });
              const query = await use('verify_search', { id: file(sourcePath), query: 'discount', items });
              assert.equal(query.text, 'discount');
              const body = await use('verify_read', { id: file(sourcePath), items });
              assert.equal(body.text, source);
              const submit = (id: string, refs: unknown[], ok = true, status = 'pass') =>
                use('verify_submit', { id, status, refs, detail: 'Reviewed candidate and available assertions.' }, ok);
              if (items.includes('AC-2')) await submit('AC-2', [{ id: body.ref, use: 'evidence' }]);
              if (workerTurns === 1) {
                assert.ok(check.missing.length);
                await submit('AC-1', [], true, 'missing');
              } else {
                const hit = await use('verify_search', { id: file(scriptPath), items, query: 'assert.equal' });
                assert.equal(hit.text, 'assert.equal');
                const entry = await use('verify_read', { id: file(scriptPath), items });
                assert.match(entry.text, /assert\.equal\(discount/);
                const refs = [{ id: body.ref, use: 'implementation' }, { id: entry.ref, use: 'assertion', line: 4 }];
                const rejected = await submit('AC-1', refs, false);
                assert.deepEqual(rejected.pending, ['AC-1']);
                const receipt = entries.find((row: Entry) => row.entry === scriptPath);
                const output = await use('verify_receipt', { id: receipt.id, items, channel: 'stdout' });
                assert.match(output.text, /^[#ℹ] pass 1\r?$/m);
                await submit('AC-1', [...refs, { id: output.ref, use: 'result' }]);
              }
              assert.deepEqual((await use('verify_progress', {})).pending, []);
              await use('verify_finish', { summary: workerTurns === 1 ? 'Missing execution.' : 'Checked behavior evidence.' });
              t.diagnostic(JSON.stringify({ runtime, provider: 'fixture', tools, prompts }));
            }
            queue.push({ kind: 'settled', summary: 'completed', detail: { outcome: 'completed' } });
          }, events: () => queue.stream, async abort() { queue.close(); }, async dispose() { queue.close(); } };
        } };
      };
      return runDirectRole({ ...input, runtimeOptions: { providerFactories: { [runtime]: provider } } });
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
      output: { stdout: output, stderr: '', stdoutTruncated: false, stderrTruncated: false },
      inputs: [{ path: sourcePath, sha256: sha256(source) }, ...(!first ? [{ path: scriptPath, sha256: sha256(script) }] : [])],
      commandEvidence: { entries: first ? [] : [{ path: scriptPath, sha256: sha256(script) }] } });
    return '{"summary":"Reported work and actual test evidence."}';
  });
  const started = value(await host.start({ projectRoot: fx.projectRoot, requestId: 'pricing-test', requirement: 'Implement pricing', runtime }, ports));
  const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, started.id, contract.approval!.id, 'approve', '', ports));
  const missing = await observe(host, fx.projectRoot, view => view.approval?.kind === 'issue');
  assert.equal(missing.verification?.rows[0]?.status, 'missing');
  assert.ok(missing.approval?.options.some(option => option.id === 'repair'));
  assert.equal(missing.approval?.recommendedOption, undefined, 'Writing a new test requires manual rework');
  assert.equal(observedProofs[0]?.proofs.length, 0);
  value(await host.decide(fx.projectRoot, started.id, missing.approval!.id, 'repair', '', ports));
  const ready = await observe(host, fx.projectRoot, view => view.approval?.kind === 'delivery');
  assert.equal(workerTurns, 2);
  assert.equal(ready.verification?.rows[0]?.status, 'pass');
  assert.deepEqual(reviewed, [`node ${scriptPath}`]);
  const ledger = createDirectDeliveryLedger(fx.root);
  try {
    const stored = ledger.get<DirectDelivery>(fx.projectRoot);
    const progress = progressOf(stored!.jobs.at(-1)!)!;
    assert.equal(progress.version, 2);
    assert.equal(progress.calls.filter(row => row.tool === 'verify_submit' && !row.ok).length, 1);
    assert.deepEqual(progress.pending, []);
    assert.ok(progress.calls.filter(row => row.ok).every(row => row.delivered && row.result));
    assert.ok(progress.delivered.some(page => page.channel === 'stdout'));
    assert.equal(progress.summary, 'Checked behavior evidence.');
    assert.equal(stored?.selfTestProfile, 'worker-test/v1');
    assert.deepEqual(stored?.jobs.flatMap(job => job.tests?.map(test => test.inputPath) ?? []), ['', scriptPath]);
  } finally { ledger.close(); }
  await host.close();
  const reopened = fx.open(async () => assert.fail('A signed publication may not issue another model turn.'));
  value(await reopened.resume(ports));
  value(await reopened.decide(fx.projectRoot, started.id, ready.approval!.id, 'approve', '', ports));
  const delivered = await observe(reopened, fx.projectRoot, view => !!view.receipt || view.approval?.kind === 'issue');
  assert.ok(delivered.receipt, delivered.approval?.details ?? '');
  assert.deepEqual(delivered.verification, ready.verification);
  assert.equal(await readFile(path.join(fx.projectRoot, sourcePath), 'utf8'), source);
  assert.equal(await readFile(path.join(fx.projectRoot, scriptPath), 'utf8'), script);
  assert.deepEqual(reviewed, [`node ${scriptPath}`]);
});

test('missing command artifacts return to the original owner with read-only source, and preflight protects source publication', async t => {
  const fx = await fixture(t, 'v2');
  const roleId = 'package-owner';
  const itemId = 'item-package';
  const source = 'app.mjs';
  const script = 'package-test.mjs';
  const artifact = 'portable.zip';
  const artifactContent = 'portable-package-fixture';
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  const files = {
    [source]: 'export function calculate() { return 42; }\n',
    [script]: `import assert from 'node:assert/strict';\nimport { writeFile } from 'node:fs/promises';\nimport path from 'node:path';\nimport { calculate } from './${source}';\nconst result = calculate();\nassert.equal(result, 42);\nconsole.log('asserted result',result);\nawait writeFile(path.join(process.env.ANS_COMMAND_OUTPUT_DIR, '${artifact}'), '${artifactContent}');\n`,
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
      const { packet, submit, finish } = await inspect(input);
      for (const check of packet.criteria) {
        if (workerTurns === 1) assert.ok(check.missing.some(reason => reason.includes(artifact)));
        else assert.equal(check.missing.length, 0);
        await submit(check.id, workerTurns === 1 ? 'missing' : 'pass', 'Verified the evidence.');
      }
      return finish('Verified candidate');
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
    if (workerTurns === 2) {
      for (const target of [script, source]) {
        const second: { outcome: string } | null | undefined = await input.shellOperatorChannel?.({ command: 'node ' + target, argv: ['node', target],
          cwd: worker.root, toolCallId: randomUUID() });
        assert.equal(second?.outcome, 'unavailable');
      }
    }
    const outputRoot = await worker.commandOutputs.prepare();
    const inputFacts = { turnId, roleId, toolCallId, argv, reviewedBy: 'test fixture' };
    const auditDigest = digest(script);
    let artifacts, stdout;
    try {
      const env = { ...process.env, ANS_COMMAND_OUTPUT_DIR: outputRoot };
      stdout = execFileSync(process.execPath, [script], { cwd: worker.root, windowsHide: true, env, encoding: 'utf8' });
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
      output: { stdout, stderr: '', stdoutTruncated: false, stderrTruncated: false },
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
  const rejected = await host.decide(fx.projectRoot, started.id, ready.approval!.id, 'approve', '', fx.ports);
  assert.equal(rejected.ok, false);
  assert.equal(value(await host.read(fx.projectRoot)).approval?.id, ready.approval!.id);
  await assert.rejects(readFile(path.join(fx.projectRoot, source)), { code: 'ENOENT' });
  await writeFile(savedPayload, artifactContent);
  value(await host.decide(fx.projectRoot, started.id, ready.approval!.id, 'approve', '', fx.ports));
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
      const { packet, submit, finish } = await inspect(input);
      const initial = ++audits === 1;
      events.push('verify');
      for (const row of packet.criteria) {
        if (!initial) assert.ok(!row.missing.length);
        if (initial && row.id !== 'AC-4') await submit(row.id, 'defect', 'Incorrect behavior in ' + row.paths![0], { repairPaths: row.paths });
        else await submit(row.id, initial ? 'missing' : 'pass', initial ? 'Missing syntax receipt.' : 'Checked original behavior.');
      }
      return finish('Verified current candidate.');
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
  const fx = await fixture(t, 'v8');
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
  const fx = await fixture(t, 'v2');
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
  let originalVerifications = 0;
  const host = fx.open(async input => {
    input.onStart?.({ turnId: randomUUID(), roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === 'chief') return JSON.stringify(dependencyPlan);
    if (input.roleId === 'convener') return JSON.stringify({ assignments: [{ itemId, instructions: 'Build the candidate fixture.' }] });
    if (input.roleId === 'verifier') {
      const { packet, submit, finish } = await inspect(input);
      originalVerifications++;
      for (const id of packet.pending) await submit(id, id === 'AC-3' ? 'pass' : 'missing', `Original review of ${id}.`);
      return finish('Independent check.');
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
    const packet = readTurn(input);
    const { pending } = packet;
    assert.deepEqual(pending, ['AC-1', 'AC-2']);
    assert.equal(packet.candidate, candidate.id);
    const { entries, data, submit, finish } = await inspect(input);
    assert.ok(entries.some(row => row.path === vendor && row.size === 128 * 1024));
    assert.ok([...data.values()].some(row => row.text === 'new Library.Scene();'));
    assert.ok([...data.values()].some(row => row.text?.startsWith('x'.repeat(20)) && row.text.length < files[vendor].length));
    assert.ok([...data.values()].some(row => row.text?.includes('Verified npm export library@1.0.0')));
    for (const id of pending) await submit(id, 'pass', `Verified ${id} with the attached candidate and app receipt.`);
    return finish('Independently reviewed the dependency and scene.');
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

test('verification snapshots replay once across restarts and remain invisible to an isolated R3 host', async t => {
  t.after(() => ledger.close());
  const fx = await fixture(t);
  const fixtureRoles = roleFixture();
  const ledger = createDirectDeliveryLedger(fx.root);
  const snapshots = new Map<string, DirectDelivery>();
  const proto: typeof ledger = Object.getPrototypeOf(ledger);
  const update = proto.update;
  t.mock.method(proto, 'update', function (this: typeof ledger, key: string, fn: (row: DirectDelivery) => DirectDelivery, id?: string) {
    const value = update.call(this, key, fn as (row: unknown) => unknown, id) as DirectDelivery;
    const audit = value.jobs.at(-1)!;
    const state = progressOf(audit);
    if (audit.status === 'active' && state) {
      assert.equal(audit.response, undefined);
      assert.equal(audit.verificationDraft, undefined);
      const call = state.calls.at(-1);
      if (audit.sent) snapshots.set('inflight' + state.rows.length, structuredClone(value));
      if (call && !state.summary) {
        if (!call.delivered && call.ok && !snapshots.has('received' + state.rows.length)) snapshots.set('received' + state.rows.length, structuredClone(value));
        if (call.delivered && call.tool === 'verify_submit') snapshots.set('saved' + state.rows.length, structuredClone(value));
      }
    }
    return value;
  });
  for (let i = 0; i < 235; i++) await writeFile(path.join(fx.projectRoot, 'metadata-' + 'x'.repeat(96) + i + '.txt'), 'metadata only');
  const start = { projectRoot: fx.projectRoot, requestId: 'recover-verifier', requirement: 'original request', runtime: 'claude' as const };
  const turns: string[][] = [];
  let pages = 0;
  async function respond(input: DirectRoleInput) {
    if (input.roleId !== 'verifier') return fixtureRoles.run(input);
    input.onStart?.({ roleId: 'verifier', turnId: randomUUID(), runtime: input.runtime });
    const { pending, saved } = readTurn(input);
    turns.push(pending);
    const use = channel(input);
    if (!pending.length) {
      assert.deepEqual(saved.map(row => row.id), ['AC-1', 'AC-2']);
      await use('verify_finish', { summary: 'All verified.' });
      return '';
    }
    const entries: Entry[] = [];
    let next: Record<string, unknown> | undefined = { id: 'index', items: [] };
    while (next) {
      const page = await use('verify_list', next, { callId: 'page-' + entries.length });
      pages++;
      entries.push(...page.entries!);
      next = page.next;
    }
    assert.ok(entries.filter(row => row.path?.startsWith('metadata-')).every(row => !row.id));
    const read = async (name: string) => use('verify_read', { id: entries.find(row => row.path === name)!.id,
      items: ['AC-1','AC-2'] }, { callId: name });
    const alpha = await read('alpha.js');
    if (pending.includes('AC-1')) {
      const item = { id: 'AC-1', status: 'pass', detail: 'Confirmed by both functions.', refs: [
        { id: alpha.ref, use: 'evidence' }, { id: (await read('beta.js')).ref, use: 'evidence' }] };
      const result = await use('verify_submit', item, { callId: 'first' });
      assert.deepEqual(result.pending, ['AC-2']);
      await use('verify_submit', { ...item, id: 'AC-2' }, { ok: false });
      const prior = await use('verify_submit', item, { callId: 'first' });
      assert.deepEqual(prior.pending, ['AC-2']);
      await use('verify_submit', { ...item, detail: 'Conflict' }, { callId: 'first', ok: false });
    }
    const receipt = entries.find(row => row.kind === 'receipt' && row.items?.includes('AC-2'))!;
    const result = await use('verify_receipt', { id: receipt.id, items: ['AC-2'], channel: 'stdout' }, { callId: 'syntax' });
    await use('verify_submit', { id: 'AC-2', status: 'pass', detail: 'Observed check.', refs: [
      { id: alpha.ref, use: 'evidence' }, { id: result.ref, use: 'result' }] });
    await use('verify_finish', { summary: 'All verified.' });
    return '';
  }
  const host = fx.open(respond);
  const order = value(await host.start(start, fx.ports));
  const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
  value(await host.decide(fx.projectRoot, order.id, contract.approval!.id, 'approve', '', fx.ports));
  const original = await observe(host, fx.projectRoot, view => view.approval?.kind === 'delivery' || view.approval?.kind === 'issue', 1500);
  assert.equal(original.verification?.summary, 'All verified.', original.approval?.details ?? '');
  assert.ok(pages >= 2);
  await host.close();
  const copies = new Map(snapshots);
  const deadline = progressOf(copies.get('received0')!.jobs.at(-1)!)!.deadline;
  for (const phase of ['received0', 'saved1', 'received1', 'saved2', 'inflight1', 'expired', 'version']) {
    const expired = phase === 'expired', version = phase === 'version';
    const prior = structuredClone(copies.get(expired || version || phase === 'inflight1' ? 'saved1' : phase)!);
    const state = progressOf(prior.jobs.at(-1)!)!;
    if (expired) state.deadline = Date.now() - 1000;
    if (version) Object.assign(state, { version: 3 });
    if (phase === 'inflight1') {
      prior.jobs.at(-1)!.sent = true;
      assert.ok(!state.delivered.some(row => row.request.op === 'receipt'));
    }
    ledger.update(fx.projectRoot, () => prior);
    turns.length = 0;
    const reopened = fx.open(respond);
    const resumed = value(await reopened.resume(fx.ports));
    if (version) {
      assert.equal(resumed.approval?.kind, 'issue');
      assert.deepEqual(resumed.approval.options, []);
      assert.equal((await reopened.decide(fx.projectRoot, prior.id, resumed.approval.id, 'retry', '', fx.ports)).ok, false);
      const status = externalAiTaskStatus(prior, prior.requestId, resumed);
      assert.equal(status.status, 'attention');
      assert.deepEqual(status.decision?.options, []);
      assert.deepEqual(ledger.get<DirectDelivery>(fx.projectRoot), prior);
    }
    value(await reopened.resume(fx.ports));
    const result = await observe(reopened, fx.projectRoot, view => !!view.approval, 1500);
    await reopened.close();
    const current = ledger.get<DirectDelivery>(fx.projectRoot)!;
    const job = current.jobs.at(-1)!;
    assert.equal(job.attempt, 1);
    assert.equal(progressOf(job)!.deadline, expired ? state.deadline : deadline);
    if (expired || version || phase === 'inflight1') {
      assert.equal(result.verification, undefined);
      assert.equal(result.approval?.kind, 'issue');
      assert.deepEqual(turns, []);
    } else {
      assert.deepEqual(result.verification, original.verification);
      assert.deepEqual(turns, phase === 'received0' ? [['AC-1', 'AC-2']] : phase === 'saved2' ? [[]] : [['AC-2']]);
    }
    t.diagnostic(JSON.stringify({ phase, deadline, turns, attempt: job.attempt, outcome: result.approval?.kind }));
  }
  const app = path.resolve('release-output/city-joint-1216-r3-final-win/win-unpacked/resources/app/app/desktop');
  const entry = path.join(app, 'direct-delivery.ts');
  const available = await lstat(entry).then(() => true, () => false);
  await t.test('R3 loads received and partially saved ledgers', { skip: available ? false : 'R3 comparison package unavailable' }, async () => {
    const legacy = await import(pathToFileURL(entry).href) as typeof import('../../app/desktop/direct-delivery.ts');
    const port = await import(pathToFileURL(path.join(app, 'direct-delivery-files.ts')).href) as typeof import('../../app/desktop/direct-delivery-files.ts');
    for (const phase of ['received0', 'saved1']) {
      ledger.update(fx.projectRoot, () => structuredClone(copies.get(phase)!));
      const prompts: string[] = [];
      const old = new legacy.DesktopDirectDelivery({ root: fx.root, files: port.createDirectFilePort(fx.root,
        { windowsLocalAppData: path.dirname(fx.root) }), runRole: async input => {
        prompts.push(input.prompt);
        throw new Error('R3 comparison only');
      } });
      try {
        value(await old.resume(fx.ports));
        const result = await observe(old, fx.projectRoot, row => !!row.approval);
        assert.equal(result.verification, undefined);
        assert.equal(result.approval?.kind, 'issue');
        assert.equal(prompts.length, 1);
        assert.match(prompts[0]!, /本轮待补交的验收项：\["AC-1","AC-2"\]/);
        assert.doesNotMatch(prompts[0]!, /Confirmed by both functions|Too early/);
        t.diagnostic(JSON.stringify({ phase, entry, pending: ['AC-1', 'AC-2'], outcome: result.approval?.kind }));
      } finally { await old.close(); }
    }
  });
});

const originalApp = path.resolve('release-output/verifier-explore-1216-r2-win/win-unpacked/resources/app/app/desktop');
const originalHost = path.join(originalApp, 'direct-delivery.ts');
test('original desktop migration through project MCP and reverse loading of v2 states', async t => {
  if (!await lstat(originalHost).then(() => true, () => false)) return t.skip('Original desktop package unavailable');
  assert.equal(createHash('sha256').update(await readFile(originalHost)).digest('hex'),
    '0d3410597533f051d7e90194c9199ab61ce2a2ee8bde7cbd30c67a0b9c3be41a');
  const legacy = await import(pathToFileURL(originalHost).href) as typeof import('../../app/desktop/direct-delivery.ts');
  const port = await import(pathToFileURL(path.join(originalApp, 'direct-delivery-files.ts')).href) as typeof import('../../app/desktop/direct-delivery-files.ts');
  t.after(() => ledger.close());
  const fx = await fixture(t);
  const { root, projectRoot } = fx;
  const ledger = createDirectDeliveryLedger(root);
  const { identity } = legacy.directDeliveryWorkspace(projectRoot);
  const initial: DirectDelivery = { id: 'direct-' + randomUUID(), requestId: 'legacy', projectRoot, identity,
    runtime: 'claude', inputs: [{ id: 'legacy', text: 'original request' }], jobs: [], activity: [], decisions: [] };
  enqueue(initial, 'planning', 'chief', 'draft');
  ledger.create(projectRoot, initial.requestId, initial);
  const roles = roleFixture();
  const oldHost = (runRole: typeof runDirectRole) => new legacy.DesktopDirectDelivery({ root, runRole,
    files: port.createDirectFilePort(root, { windowsLocalAppData: path.dirname(root) }) });
  const old = oldHost(async input => input.roleId === 'verifier' ? '{}' : roles.run(input));
  t.after(() => old.close());
  value(await old.resume(fx.ports));
  const contract = await observe(old, projectRoot, row => row.approval?.kind === 'contract');
  value(await old.decide(projectRoot, initial.id, contract.approval!.id, 'approve', '', fx.ports));
  const firstIssue = await observe(old, projectRoot, row => row.approval?.kind === 'issue');
  assert.equal(firstIssue.approval!.recommendedOption, 'retry');
  value(await old.retry(projectRoot, firstIssue.approval!.jobId!, fx.ports));
  const issue = await observe(old, projectRoot, row => row.approval?.kind === 'issue' && row.approval.id !== firstIssue.approval!.id);
  assert.equal(issue.approval!.recommendedOption, undefined);
  await old.close();
  const legacyJob = ledger.get<DirectDelivery>(projectRoot)!.jobs.at(-1)!;
  assert.equal(legacyJob.kind, 'verification');
  const scope = { target: identity, client: 'fixture', projects: new Map([[identity, 'project']]),
    roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'scope']]) };
  let active = true;
  const selection = { identity, projectRoot, canonicalRoot: projectRoot, selectionId: 'fixture', selectedAt: 'now',
    contractScope: scope, decisionAccess: { id: 'grant', active: () => active, currentScope: () => scope } };
  const ports = { ...fx.ports, decisionMode: () => ({ enabled: false }) };
  for (const savedRow of [false, true]) await t.test('H M1-M3 restart an archived read failure through the same MCP card / saved=' + savedRow, async t => {
    const oldApp = path.resolve('release-output/verifier-session-1216-win/win-unpacked/resources/app/app/desktop');
    const entry = path.join(oldApp, 'direct-delivery.ts');
    if (!await lstat(entry).then(() => true, () => false)) return t.skip('v2 comparison package unavailable');
    assert.equal(createHash('sha256').update(await readFile(entry)).digest('hex'),
      '1b8d122a7b620650f9224c75d2ba6d1f56d0d955bd15a5a7891ecda33c7a6176');
    const previous = await import(pathToFileURL(entry).href) as typeof import('../../app/desktop/direct-delivery.ts');
    const oldFiles = await import(pathToFileURL(path.join(oldApp, 'direct-delivery-files.ts')).href) as typeof import('../../app/desktop/direct-delivery-files.ts');
    const read = () => ledger.get<DirectDelivery>(projectRoot)!;
    const legacy = read();
    const restore = (state: DirectDelivery) => ledger.update(projectRoot, () => structuredClone(state));
    t.after(() => { restore(legacy); });
    const status = (host: DesktopDirectDelivery) => {
      const result = host.externalAiTask({ name: 'ans_get_task_status', arguments: { id: initial.id, idType: 'taskId' } },
        selection, 'claude', ports);
      assert.ok(result.ok);
      return (result.value as unknown as { decision?: { decisionDigest: string; options: { optionId: string }[] } }).decision;
    };
    const card = async (host: DesktopDirectDelivery) => {
      for (let i = 0; i < 60; i++) {
        const result = status(host);
        if (result?.options.some(row => row.optionId === 'retry')) return result.decisionDigest;
        await setTimeout(30);
      }
      assert.fail('Expected a verified MCP retry choice');
    };
    const decide = (host: DesktopDirectDelivery, approvalId: string, decisionDigest: string) =>
      host.externalAiDecide({ name: 'ans_decide_task', arguments: { taskId: initial.id, approvalId, optionId: 'retry', decisionDigest } },
        selection, 'claude', ports);
    const prior = new previous.DesktopDirectDelivery({ root, files: oldFiles.createDirectFilePort(root,
      { windowsLocalAppData: path.dirname(root) }), contractScope: () => scope, runRole: async input => {
        input.onStart?.({ turnId: randomUUID(), runtime: input.runtime, roleId: input.roleId });
        const use = channel(input);
        const list = await use('verify_list', { id: 'index', items: [] });
        const id = list.entries!.find(row => row.path === 'alpha.js')!.id;
        const args = { id, items: ['AC-1','AC-2'] };
        if (savedRow) {
          const alpha = await use('verify_read', args);
          const beta = await use('verify_read', { ...args, id: list.entries!.find(row => row.path === 'beta.js')!.id });
          await use('verify_submit', { id: 'AC-1', status: 'pass', detail: 'Checked both files before the stop.',
            refs: [alpha, beta].map(page => ({ id: page.ref, use: 'evidence' })) });
        }
        for (let i = 0; i < 4; i++) {
          await use('verify_read', { ...args, end: 98 + i }, { ok: false });
          if (i < 3) await use('verify_read', { ...args, offset: i + 1 });
        }
        await input.verifier!.settled();
        assert.fail('The historical host must exhaust cumulative corrections');
      } });
    t.after(() => prior.close());
    const oldDigest = await card(prior);
    assert.ok((await decide(prior, issue.approval!.id, oldDigest)).ok);
    const stopped = await observe(prior, projectRoot, view => view.approval?.kind === 'issue');
    await prior.close();
    const frozen = read();
    const original = frozen.jobs.at(-1)!;
    const archived = progressOf(original)!;
    const approval = stopped.approval!.id;
    assert.deepEqual([archived.corrections, archived.stalled], [4, 1]);
    assert.equal(archived.calls.filter(row => !row.ok && row.tool === 'verify_read' && !row.page).length, 4);
    assert.equal(stopped.approval!.recommendedOption, undefined);
    const captured = new Map<string, DirectDelivery>();
    const proto: typeof ledger = Object.getPrototypeOf(ledger);
    const update = proto.update;
    const patch = t.mock.method(proto, 'update', function (this: typeof ledger, key: string, fn: (row: DirectDelivery) => DirectDelivery, id?: string) {
      const state = update.call(this, key, fn as (row: unknown) => unknown, id) as DirectDelivery;
      const job = state.jobs.at(-1)!;
      if (job.verifierReadRetry && progressOf(job)?.seal === archived.seal && !captured.has(job.status))
        captured.set(job.status, structuredClone(state));
      return state;
    });
    let launches = 0;
    const open = (exhaust = false) => {
      const host = new DesktopDirectDelivery({ root, files: createDirectFilePort(root, { windowsLocalAppData: path.dirname(root) }),
        contractScope: () => scope, runRole: async input => {
          launches++;
          assert.deepEqual(readTurn(input).pending, savedRow ? ['AC-2'] : ['AC-1', 'AC-2']);
          const progress = progressOf(read().jobs.at(-1)!)!;
          assert.deepEqual([progress.calls.length, progress.delivered.length, progress.stalled, progress.corrections, progress.feedback],
            [0, savedRow ? 2 : 0, 0, 0, undefined]);
          assert.ok(progress.delivered.every(page => page.carried));
          assert.deepEqual(progress.rows, archived.rows);
          if (exhaust) {
            for (let i = 0; i < 4; i++) await channel(input)('verify_progress', {});
            await input.verifier!.settled();
            assert.fail('Expected a fourth idle request to stop');
          }
          return roles.run(input);
        } });
      t.after(() => host.close());
      return host;
    };
    const renewed = open();
    assert.equal((await renewed.retry(projectRoot, original.id, ports)).ok, false);
    assert.equal((await renewed.decide(projectRoot, initial.id, approval, 'reply', 'untrusted', ports)).ok, false);
    assert.ok(!status(renewed)?.options.some(row => row.optionId === 'retry'));
    const digest = await card(renewed);
    assert.equal((await decide(renewed, approval, oldDigest)).ok, false);
    assert.equal((await decide(renewed, issue.approval!.id, digest)).ok, false);
    active = false;
    assert.equal((await decide(renewed, approval, digest)).ok, false);
    active = true;
    const drift = path.join(projectRoot, 'changed-after-recheck');
    await writeFile(drift, 'drift');
    assert.equal((await decide(renewed, approval, digest)).ok, false);
    await unlink(drift);
    for (const changed of ['digest', 'result'] as const) {
      const copy = structuredClone(frozen);
      const job = copy.jobs.at(-1)!;
      const state = progressOf(job)!;
      state.calls.find(row => row.page)![changed] = '0'.repeat(64);
      storeProgress(job, state);
      restore(copy);
      assert.ok(!status(renewed)?.options.some(row => row.optionId === 'retry'));
      await setTimeout(100);
      assert.ok(!status(renewed)?.options.some(row => row.optionId === 'retry'));
    }
    restore(frozen);
    const latest = await card(renewed);
    const results = await Promise.all([decide(renewed, approval, latest), decide(renewed, approval, latest)]);
    assert.equal(results.filter(row => row.ok).length, 1);
    assert.equal((await decide(renewed, approval, latest)).ok, false);
    const check = async (host: DesktopDirectDelivery, phase: string, exhausted = false) => {
      const result = await observe(host, projectRoot, view => !!view.approval);
      const now = read();
      const job = now.jobs.at(-1)!;
      const renewal = job.verifierReadRetry!;
      const progress = progressOf(job)!;
      assert.equal(result.approval!.kind, exhausted ? 'issue' : 'delivery', result.approval!.details ?? '');
      assert.equal(now.decisions.filter(row => row.id === approval && row.actor === 'mcp').length, 1);
      assert.equal(job.id, original.id);
      assert.equal(job.attempt, original.attempt + 1);
      assert.equal(launches, 1);
      assert.deepEqual(job.failures!.slice(0, original.failures!.length), original.failures);
      assert.deepEqual(job.verifierMigration, original.verifierMigration);
      assert.deepEqual(renewal.previous, archived);
      assert.equal(renewal.turnId, original.turnId);
      assert.equal(renewal.seal, archived.seal);
      assert.equal(progress.deadline, renewal.deadline);
      if (phase === 'active') assert.equal(progress.deadline, captured.get(phase)!.jobs.at(-1)!.verifierReadRetry!.deadline);
      assert.equal((await decide(host, approval, latest)).ok, false);
      if (exhausted) {
        assert.ok(!status(host)?.options.some(row => row.optionId === 'retry'));
        assert.equal((await host.retry(projectRoot, original.id, ports)).ok, false);
      }
      assert.equal(result.receipt, undefined);
      t.diagnostic(JSON.stringify({ phase, savedRow, old: original.attempt, attempt: job.attempt, launches, deadline: progress.deadline,
        oldCorrections: archived.corrections, oldStalled: archived.stalled, oldSeal: renewal.seal, outcome: result.approval!.kind }));
      await host.close();
    };
    await check(renewed, 'concurrent');
    patch.mock.restore();
    for (const damage of ['seal','record','deadline','decision']) {
      const bad = structuredClone(captured.get('active')!);
      const work = bad.jobs.at(-1)!;
      if (damage === 'seal') work.verifierReadRetry!.seal = '0'.repeat(64);
      if (damage === 'record') delete work.verifierReadRetry;
      if (damage === 'deadline') delete work.verifierReadRetry!.deadline;
      if (damage === 'decision') delete bad.decisions.at(-1)!.verifierReadRetry;
      restore(bad);
      launches = 0;
      const restarted = open();
      value(await restarted.resume(ports));
      const result = await observe(restarted, projectRoot, view => !!view.approval);
      assert.equal(result.approval!.kind, 'issue', damage);
      assert.equal(launches, 0, damage);
      await restarted.close();
    }
    for (const phase of ['queued', 'active', 'exhausted']) {
      const checkpoint = captured.get(phase === 'exhausted' ? 'active' : phase)!;
      const job = checkpoint.jobs.at(-1)!;
      assert.equal(job.attempt, original.attempt + (phase === 'queued' ? 0 : 1));
      assert.equal(job.verifierReadRetry!.deadline === undefined, phase === 'queued');
      restore(checkpoint);
      launches = 0;
      const restarted = open(phase === 'exhausted');
      value(await restarted.resume(ports));
      value(await restarted.resume(ports));
      await check(restarted, phase === 'exhausted' ? 'active' : phase, phase === 'exhausted');
    }
    if (savedRow) return;
    await t.test('H ID M1-M3 replay migration, read and search archives through a single explicit decision', async t => {
      const app = path.resolve('release-output/verifier-read-1217-win/win-unpacked/resources/app/app/desktop');
      const entry = path.join(app, 'direct-delivery.ts');
      if (!await lstat(entry).then(() => true, () => false)) return t.skip('Read retry comparison package unavailable');
      assert.equal(createHash('sha256').update(await readFile(entry)).digest('hex'),
        'e140ab3f3f9edc37d7d59b6f1b43d9f1cd533de88ad4fdef590860a6682ebc15');
      const last = await import(pathToFileURL(entry).href) as typeof import('../../app/desktop/direct-delivery.ts');
      const files = await import(pathToFileURL(path.join(app, 'direct-delivery-files.ts')).href) as typeof import('../../app/desktop/direct-delivery-files.ts');
      restore(frozen);
      const previousHost = new last.DesktopDirectDelivery({ root, files: files.createDirectFilePort(root,
        { windowsLocalAppData: path.dirname(root) }), contractScope: () => scope, runRole: async input => {
          input.onStart?.({ turnId: randomUUID(), runtime: input.runtime, roleId: input.roleId });
          const use = channel(input);
          const list = await use('verify_list', { id: 'index', items: [] });
          const id = list.entries!.find(row => row.path === 'alpha.js')!.id;
          const receipt = list.entries!.find(row => row.kind === 'receipt' && row.items?.includes('AC-2'))!.id;
          for (const offset of [0, 1, 2]) await use('verify_read', { id, offset, items: ['AC-1'] });
          await use('verify_receipt', { id: receipt, items: ['AC-2'], channel: 'stdout', end: 98 }, { ok: false });
          await use('verify_search', { id, items: ['AC-1'], query: 'sum' });
          for (let i = 0; i < 4; i++)
            await use('verify_search', { id: 'unissued', items: ['AC-1'], query: 'sum' }, { ok: false });
          await input.verifier!.settled();
          assert.fail('Expected the fourth ID rejection to stop');
        } });
      t.after(() => previousHost.close());
      const previousDigest = await card(previousHost);
      assert.ok((await decide(previousHost, approval, previousDigest)).ok);
      const issue = await observe(previousHost, projectRoot, view => view.approval?.kind === 'issue');
      await previousHost.close();
      const id = issue.approval!.id;
      const before = read();
      const job = before.jobs.at(-1)!;
      const state = progressOf(job)!;
      assert.deepEqual([job.attempt, job.corrections, state.stalled, state.corrections], [4, 3, 4, 4], job.detail ?? '');
      assert.equal(JSON.parse(state.calls[4]!.message!).field, 'end');
      assert.equal(state.exchanges![5]!.content, true);
      assert.ok(DirectDeliveryService.verifierIdRetry(before, job), job.detail ?? '');
      const saved = new Map<string, DirectDelivery>();
      const capture = t.mock.method(proto, 'update', function (this: typeof ledger, key: string,
        fn: (row: DirectDelivery) => DirectDelivery, requestId?: string) {
        const next = update.call(this, key, fn as (row: unknown) => unknown, requestId) as DirectDelivery;
        const work = next.jobs.at(-1)!;
        const progress = progressOf(work);
        if (work.verifierIdRetry && progress) {
          const phase = progress.seal === state.seal ? work.status : progress.delivered.length ? 'started' : 'saved';
          if (!saved.has(phase)) saved.set(phase, structuredClone(next));
        }
        return next;
      });
      const host = open();
      assert.equal((await host.retry(projectRoot, job.id, ports)).ok, false);
      assert.equal((await host.decide(projectRoot, before.id, id, 'reply', 'again', ports)).ok, false);
      assert.ok(!status(host)?.options.some(row => row.optionId === 'retry'));
      const digest = await card(host);
      assert.equal((await decide(host, approval, digest)).ok, false);
      assert.equal((await decide(host, id, previousDigest)).ok, false);
      active = false;
      assert.equal((await decide(host, id, digest)).ok, false);
      active = true;
      await writeFile(drift, 'change baseline');
      assert.equal((await decide(host, id, digest)).ok, false);
      await unlink(drift);
      for (const change of ['content', 'result', 'prior']) {
        const copy = structuredClone(before);
        const work = copy.jobs.at(-1)!;
        const attempt = progressOf(work)!;
        if (change === 'content') attempt.exchanges![1]!.content = false;
        if (change === 'result') attempt.calls[0]!.result = '0'.repeat(64);
        if (change === 'prior') {
          const previous = work.verifierReadRetry!.previous as typeof state;
          previous.calls[0]!.result = '0'.repeat(64);
          previous.seal = receiptDigest({ ...previous, seal: undefined });
          work.verifierReadRetry!.seal = copy.decisions.at(-1)!.verifierReadRetry!.seal = previous.seal;
        }
        storeProgress(work, attempt);
        assert.ok(DirectDeliveryService.verifierIdRetry(copy, work), change);
        restore(copy);
        assert.ok(!status(host)?.options.some(row => row.optionId === 'retry'));
        await setTimeout(100);
        assert.ok(!status(host)?.options.some(row => row.optionId === 'retry'), change);
      }
      restore(before);
      const verified = await card(host);
      launches = 0;
      const decisions = await Promise.all([decide(host, id, verified), decide(host, id, verified)]);
      assert.equal(decisions.filter(row => row.ok).length, 1);
      const finished = async (current: DesktopDirectDelivery, phase: string) => {
        const result = await observe(current, projectRoot, view => !!view.approval);
        const after = read();
        const work = after.jobs.at(-1)!;
        const retry = work.verifierIdRetry!;
        const failed = phase === 'exhausted' || phase === 'drift' || phase === 'damaged' || phase === 'revoked';
        assert.equal(result.approval!.kind, failed ? 'issue' : 'delivery', result.approval!.details ?? '');
        assert.deepEqual(after.decisions.slice(0, -1), before.decisions);
        assert.equal(after.decisions.at(-1)!.id, id);
        assert.equal(work.id, job.id);
        assert.equal(work.attempt, 5);
        assert.deepEqual(work.failures!.slice(0, 4), job.failures);
        assert.deepEqual(work.verifierMigration, job.verifierMigration);
        assert.deepEqual(work.verifierReadRetry, job.verifierReadRetry);
        assert.deepEqual(retry.previous, state);
        assert.equal(retry.turnId, job.turnId);
        assert.equal(retry.seal, state.seal);
        if (phase !== 'queued') assert.equal(retry.deadline, saved.get('active')!.jobs.at(-1)!.verifierIdRetry!.deadline);
        assert.equal(launches, !failed || phase === 'exhausted' ? 1 : 0);
        assert.equal((await decide(current, id, verified)).ok, false);
        if (failed) assert.ok(!status(current)?.options.some(row => row.optionId === 'retry'));
        else {
          assert.equal(progressOf(work)!.deadline, retry.deadline);
          assert.deepEqual(result.verification?.rows.map(row => row.status), ['pass', 'pass']);
          assert.ok(DirectDeliveryService.verifierIdHistory(after, work));
        }
        assert.equal(result.receipt, undefined);
        t.diagnostic(JSON.stringify({ phase, attempt: work.attempt, launches, approval: result.approval!.kind }));
        await current.close();
      };
      await finished(host, 'concurrent');
      capture.mock.restore();
      const passed = read();
      const publish = createDirectFilePort(root, { windowsLocalAppData: path.dirname(root) });
      // Exercise both the approval and final replay without publishing into the
      // fixture shared by the remaining compatibility tests.
      let writes = 0;
      const approvalHost = new DesktopDirectDelivery({ root, files: { ...publish, publish: async () => {
        writes++;
        throw new Error('Isolated publication boundary');
      } }, contractScope: () => scope, runRole: async () => assert.fail('No new verification') });
      t.after(() => approvalHost.close());
      const damaged = structuredClone(passed);
      damaged.jobs.at(-1)!.verifierIdRetry!.historyDigest = '0'.repeat(64);
      restore(damaged);
      const sign = () => approvalHost.decide(projectRoot, before.id, passed.approval!.id, 'approve', '', ports);
      assert.equal((await sign()).ok, false);
      assert.equal(writes, 0);
      restore(passed);
      value(await sign());
      await observe(approvalHost, projectRoot, row => row.approval?.kind === 'issue');
      assert.equal(writes, 1);
      assert.equal(read().receipt, undefined);
      await approvalHost.close();
      for (const phase of ['queued', 'active', 'saved', 'exhausted', 'damaged', 'drift', 'revoked']) {
        const checkpoint = structuredClone(saved.get(['queued', 'saved'].includes(phase) ? phase : 'active')!);
        const work = checkpoint.jobs.at(-1)!;
        assert.equal(work.attempt, phase === 'queued' ? 4 : 5);
        if (phase === 'damaged') work.verifierIdRetry!.historyDigest = '0'.repeat(64);
        if (phase === 'drift') await writeFile(drift, 'changed before launch');
        if (phase === 'revoked') scope.grants.clear();
        restore(checkpoint);
        launches = 0;
        const restarted = open(phase === 'exhausted');
        value(await restarted.resume(ports));
        value(await restarted.resume(ports));
        if (phase === 'revoked') {
          await observe(restarted, projectRoot, view => !!view.approval);
          scope.grants.set(identity, 'scope');
        }
        await finished(restarted, phase);
        if (phase === 'drift') await unlink(drift);
      }
    });
  });
  let partial: DirectDelivery | undefined;
  let late: ReturnType<typeof channel> | undefined;
  const host = new DesktopDirectDelivery({ root, files: createDirectFilePort(root, { windowsLocalAppData: path.dirname(root) }),
    contractScope: () => scope, runRole: async input => {
      assert.equal(input.roleId, 'verifier');
      late = channel(input);
      const { submit, finish } = await inspect(input);
      await submit('AC-1', 'pass', 'Verified files.');
      partial = ledger.get<DirectDelivery>(projectRoot);
      await submit('AC-2', 'pass', 'Verified syntax.');
      return finish('Both items verified.');
    } });
  t.after(() => host.close());
  const status = () => {
    const result = host.externalAiTask({ name: 'ans_get_task_status', arguments: { id: initial.id, idType: 'taskId' } },
      selection, 'claude', ports);
    assert.ok(result.ok);
    return (result.value as unknown as { decision: { decisionDigest: string; options: { optionId: string }[] } }).decision;
  };
  const card = async () => {
    for (let i = 0; i < 50; i++) {
      const decision = status();
      if (decision.options.some(row => row.optionId === 'retry')) return decision;
      await setTimeout(30);
    }
    assert.fail('Migration not offered on rechecked legacy card');
  };
  assert.ok(!status().options.some(row => row.optionId === 'retry'));
  const { decisionDigest } = await card();
  const drift = path.join(projectRoot, 'changed-after-preview');
  await writeFile(drift, 'drift');
  const decide = (digest: string) => host.externalAiDecide({ name: 'ans_decide_task', arguments: {
    taskId: initial.id, approvalId: issue.approval!.id, optionId: 'retry', decisionDigest: digest } }, selection, 'claude', ports);
  assert.equal((await decide(decisionDigest)).ok, false);
  await unlink(drift);
  active = false;
  assert.equal((await decide(decisionDigest)).ok, false);
  active = true;
  assert.equal((await decide('0'.repeat(64))).ok, false);
  const choices = await Promise.all([decide(decisionDigest), decide(decisionDigest)]);
  assert.equal(choices.filter(row => row.ok).length, 1, JSON.stringify(choices));
  assert.equal((await decide(decisionDigest)).ok, false);
  const ready = await observe(host, projectRoot, row => !!row.approval);
  assert.equal(ready.approval!.kind, 'delivery', ready.approval!.details ?? '');
  await assert.rejects(late!('verify_progress', {}));
  const awaiting = ledger.get<DirectDelivery>(projectRoot)!;
  const job = awaiting.jobs.at(-1)!;
  assert.equal(job.id, legacyJob.id);
  assert.equal(job.attempt, legacyJob.attempt + 1);
  assert.deepEqual(job.failures, legacyJob.failures);
  assert.deepEqual(job.verifierMigration?.legacy, progressOf(legacyJob));
  assert.equal(awaiting.decisions.filter(row => row.id === issue.approval!.id).length, 1);
  for (const damage of ['exploration','session','verificationVersion','seal','digest']) {
    const bad = structuredClone(awaiting);
    const audit = bad.jobs.at(-1)!;
    if (damage === 'exploration') Reflect.deleteProperty(audit, 'exploration');
    if (damage === 'session') delete bad.verification!.session;
    if (damage === 'verificationVersion') delete audit.verificationVersion;
    if (damage === 'seal') progressOf(audit)!.seal = '';
    if (damage === 'digest') bad.publication!.reportDigest = '0'.repeat(64);
    ledger.update(projectRoot, () => bad);
    assert.equal((await host.decide(projectRoot, initial.id, ready.approval!.id, 'approve', '', ports)).ok, false, damage);
  }
  await host.close();
  const approved = structuredClone(awaiting);
  approved.decisions.push({ id: ready.approval!.id, actor: 'customer', option: 'approve', label: 'isolated fixture', at: new Date().toISOString() });
  approved.publication!.decisionId = ready.approval!.id;
  delete approved.approval;
  enqueue(approved, 'delivery', 'convener', 'isolated test');
  for (const [phase, snapshot] of [['partial', partial!], ['approval', awaiting], ['writeback', approved]] as const) {
    ledger.update(projectRoot, () => structuredClone(snapshot));
    let launched = 0;
    const previous = oldHost(async () => { launched++; return '{}'; });
    try {
      if (phase === 'approval') {
        assert.equal(value(await previous.read(projectRoot)).verification, undefined);
        await previous.decide(projectRoot, initial.id, ready.approval!.id, 'approve', '', ports);
      } else value(await previous.resume(ports));
      const blocked = await observe(previous, projectRoot, row => row.approval?.kind === 'issue');
      assert.equal(launched, 0);
      assert.equal(blocked.receipt, undefined);
      assert.equal(blocked.verification, undefined);
      await assert.rejects(readFile(path.join(projectRoot, 'alpha.js')), { code: 'ENOENT' });
      t.diagnostic(JSON.stringify({ phase, originalHost, lastDecision: blocked.lastDecision?.label, blocked: blocked.approval?.kind }));
    } finally { await previous.close(); }
  }
});

// Real governance + transport + SQLite. Only the provider and non-verifier
// roles are controlled. Never replay a customer request in this suite.
for (const [scenario, locale] of [
  ['idle', 'zh-CN'], ['mixed-stop', 'zh-CN'], ['no-hits', 'zh-CN'], ['empty-file', 'zh-CN'],
  ['long', 'zh-CN'], ['alternating', 'zh-CN'], ['no-progress', 'zh-CN'], ['both', 'zh-CN'], ['corrected', 'zh-CN'],
  ['items', 'zh-CN'], ['query', 'zh-CN'], ['receipt', 'zh-CN'], ['index', 'zh-CN'],
  ['alternating', 'en-US'], ['no-progress', 'en-US'], ['unicode', 'en-US'],
] as const) {
  test('H R1-R6 verifier feedback through governed tools / ' + scenario + ' / ' + locale, async t => {
    const previous = mainLocale();
    createMainI18n(locale);
    t.after(() => { createMainI18n(previous); });
    t.after(() => ledger.close());
    const fx = await fixture(t);
    const ledger = createDirectDeliveryLedger(fx.root);
    const snapshot = () => ledger.get<DirectDelivery>(fx.projectRoot)!;
    const state = () => progressOf(snapshot().jobs.at(-1)!)!;
    const six = ['function sum(a, b) { return a + b; }', '//2', '//3', '//4', '//5', '//6'].join('\n');
    const long = six + '\n//' + '汉😀'.repeat(16000);
    const alphaCode = scenario === 'unicode' ? 'function sum(a, b) { return a + b; }\n//😀'
      : scenario === 'alternating' ? six : scenario === 'mixed-stop' ? six + '\n'
      : scenario === 'empty-file' ? '' : scenario === 'long' ? long : undefined;
    const historical = roleFixture({ alphaCode });
    const trace: { name: string; stalled: number; corrections: number; feedback: boolean }[] = [];
    const marker = 'UNTRUSTED_REJECTED_VALUE';
    const observed: { field: string; reason: string; action: string; range?: { min: number; max: number } }[] = [];
    let stopped: DirectDelivery | undefined;
    let error: unknown;
    let turns = 0;
    const provider: RuntimeProviderFactory = options => {
      registerControlledDisplayProfile(options);
      const queue = createEventQueue<SessionEvent>();
      const call = async (name: VerifierToolName, args: Record<string, unknown>, expected: 'ok' | 'bad' | 'schema' | 'unconfirmed' = 'ok') => {
        const tool = options.tools.find(row => row.name === name)!;
        const toolCallId = randomUUID();
        const before = state().calls.length;
        const result = await tool.handler({ name, args, toolCallId });
        assert.equal(result.ok, expected === 'ok' || expected === 'unconfirmed', name + ' ' + expected);
        assert.ok(Buffer.byteLength(result.message) <= 48 * 1024);
        if (expected === 'schema') {
          assert.match(result.message, /invalid (line|items|channel)/);
          assert.equal(state().calls.length, before);
          t.diagnostic(JSON.stringify({ scenario, locale, layer: 'provider', reason: result.message }));
          return;
        }
        const saved = state();
        assert.equal(saved.calls.length, before + 1);
        const last = saved.calls.at(-1)!;
        assert.equal(last.callId, toolCallId);
        assert.equal(last.result, receiptDigest(result.message));
        assert.equal(last.ok, result.ok);
        if (result.ok) {
          if (expected !== 'unconfirmed') {
            assert.ok(tool.confirmVerifierDelivery!(result.verifierReplyId!, toolCallId, result.message));
            assert.equal(tool.confirmVerifierDelivery!(result.verifierReplyId!, toolCallId, result.message), false);
            for (let i = 0; i < 200 && !state().calls.at(-1)!.delivered; i++) await setTimeout(10);
            assert.ok(state().calls.at(-1)!.delivered);
          }
        } else {
          assert.equal(last.page, undefined);
          assert.equal(result.verifierReplyId, undefined);
          assert.equal(last.message, result.message);
          const { field, reason, action, range, pending } = JSON.parse(result.message);
          assert.deepEqual(pending, ['AC-1', 'AC-2']);
          assert.ok(field && reason && action);
          assert.ok(reason.includes(field));
          assert.equal(saved.feedback, reason + '\n' + action);
          assert.doesNotMatch(JSON.stringify([last, saved.feedback]), /UNTRUSTED_REJECTED_VALUE|function sum|function format/);
          observed.push({ field, reason, action, range });
          if (saved.corrections === 4) stopped = snapshot();
        }
        const after = state();
        trace.push({ name, stalled: after.stalled, corrections: after.corrections, feedback: !!after.feedback });
        return JSON.parse(result.message) as Page & { line?: number; end?: number; offset?: number };
      };
      const exercise = async () => {
        if (scenario === 'idle') {
          for (let i = 0; i < 2; i++) await call('verify_read', { id: marker, items: [] }, 'schema');
          assert.equal(state().stalled, turns - 1);
          return;
        }
        const index = { id: 'index', items: [] };
        const entries = (await call('verify_list', index))!.entries!;
        const id = entries.find(row => row.path === 'alpha.js')!.id;
        const read = { id, items: ['AC-1'] };
        const receipt = { id: entries.find(row => row.source === 'syntax')!.id, items: ['AC-2'], channel: 'stdout' };
        const bad = async (name: VerifierToolName, args: Record<string, unknown>, key: string, range?: [number, number]) => {
          await call(name, args, 'bad');
          const last = observed.at(-1)!;
          assert.equal(last.field, key);
          assert.deepEqual(last.range, range && { min: range[0], max: range[1] });
        };
        if (scenario === 'mixed-stop') {
          const page = await call('verify_read', { ...read, line: 7 });
          assert.deepEqual([page!.line, page!.end, page!.text], [7, 7, '']);
          await call('verify_list', { ...index, items: ['AC-2'] });
          await call('verify_progress', {});
          await call('verify_read', { ...read, line: 1 }, 'unconfirmed');
          assert.deepEqual(trace.map(row => row.stalled), [0, 1, 2, 3, 3]);
          return;
        }
        if (scenario === 'no-hits') {
          for (const line of [1, 2]) await call('verify_search', { ...read, line, query: 'absent' });
          for (const location of [{ line: 2 }, { line: 1, end: 1, offset: 36 }])
            assert.equal((await call('verify_read', { ...read, ...location }))!.text, '');
          assert.deepEqual(trace.map(row => row.stalled), [0, 1, 2, 3, 4]);
          return;
        }
        if (scenario === 'empty-file') {
          const empty = await call('verify_read', { ...read, line: 1, offset: 0 });
          assert.deepEqual([empty!.line, empty!.end, empty!.text], [1, 1, '']);
          await bad('verify_read', { ...read, line: 2 }, 'line', [1, 1]);
          await bad('verify_read', { ...read, offset: 1 }, 'offset', [0, 0]);
          const submit = options.tools.find(row => row.name === 'verify_submit')!;
          const result = await submit.handler({ name: 'verify_submit', toolCallId: randomUUID(),
            args: { id: 'AC-1', status: 'pass', detail: 'Unsupported', refs: [{ id: empty!.ref, use: 'evidence' }] } });
          assert.equal(result.ok, false);
          assert.equal(state().rows.length, 0);
          return;
        }
        if (scenario === 'alternating') {
          await bad('verify_read', { ...read, line: 7 }, 'line', [1, 6]);
          const first = (await call('verify_read', { ...read, line: 4, end: 99 }))!;
          assert.deepEqual([first.line, first.end, first.text, first.next], [4, 6, '//4\n//5\n//6', undefined]);
          await bad('verify_read', { ...read, line: 2, end: 1 }, 'end', [2, Number.MAX_SAFE_INTEGER]);
          await call('verify_read', { ...read, offset: 2 });
          await bad('verify_read', { ...read, offset: 999 }, 'offset', [0, 36]);
          await call('verify_read', { ...read, offset: 3 });
          await bad('verify_read', { ...read, line: 99, end: 999 }, 'line', [1, 6]);
          assert.deepEqual(trace.slice(1).map(row => [row.stalled, row.corrections, row.feedback]),
            [1, 0, 1, 0, 1, 0, 1].map(n => [n, n, !!n]));
          stopped = snapshot();
        }
        if (scenario === 'no-progress' || scenario === 'both') {
          for (let i = 0; i < 4; i++) {
            if (scenario === 'both') await bad('verify_read', { ...read, id: marker, line: 999 }, 'id');
            else await call('verify_progress', {});
          }
          return;
        }
        if (scenario === 'long') {
          let next: Record<string, unknown> | undefined = { ...read, line: 7, end: 99 };
          let content = '';
          let count = 0;
          while (next) {
            const page: Page & { offset?: number } = (await call('verify_read', next))!;
            assert.equal(page.offset, content.length);
            if (page.next) assert.equal(page.next.end, 7);
            content += page.text;
            next = page.next;
            assert.ok(++count < 10);
          }
          assert.equal(content, long.split('\n').at(-1));
          assert.ok(count > 1);
        } else if (scenario === 'corrected') {
          await call('verify_read', { ...read, line: 0 }, 'schema');
          await call('verify_read', { ...read, items: [] }, 'schema');
          await call('verify_receipt', { id: receipt.id, items: receipt.items }, 'schema');
          assert.equal(state().corrections, 0);
          await bad('verify_read', { ...read, line: 3 }, 'line', [1, 2]);
        } else if (scenario === 'items') {
          await bad('verify_read', { ...read, items: [marker] }, 'items');
          await bad('verify_read', { ...read, items: ['AC-1', 'AC-1'] }, 'items');
          await bad('verify_read', { ...read, id: marker }, 'id');
        } else if (scenario === 'query') {
          await bad('verify_search', { ...read, query: marker + '\nsecret' }, 'query', [1, 256]);
          await bad('verify_search', { ...read, query: marker.repeat(15) }, 'query', [1, 256]);
          assert.equal((await call('verify_search', { ...read, query: 'sum' }))?.text, 'sum');
        } else if (scenario === 'unicode') {
          await bad('verify_read', { ...read, line: 2, offset: 3 }, 'offset', [0, 4]);
          assert.match(observed.at(-1)!.reason, /surrogate/);
          assert.equal((await call('verify_read', { ...read, line: 2, offset: 2 }))?.text, '😀');
        } else if (scenario === 'index') {
          await bad('verify_list', { ...index, id: marker }, 'id');
          await bad('verify_list', { ...index, offset: 999 }, 'offset', [0, entries.length - 1]);
        } else if (scenario === 'receipt') {
          await bad('verify_receipt', { ...receipt, channel: 'stderr' }, 'channel');
          await bad('verify_receipt', { ...receipt, items: read.items }, 'items');
          await bad('verify_read', { ...read, id: receipt.id }, 'id');
        }
        const alpha = (await call('verify_read', read))!;
        assert.match(alpha.text, /^function sum/);
        const beta = (await call('verify_read', { ...read, id: entries.find(row => row.path === 'beta.js')!.id }))!;
        const evidence = (page: Page) => ({ id: page.ref, use: 'evidence' });
        await call('verify_submit', { id: 'AC-1', status: 'pass', detail: 'Checked both files.', refs: [evidence(alpha), evidence(beta)] });
        assert.equal(state().feedback, undefined);
        assert.deepEqual(state().pending, ['AC-2']);
        const proof = (await call('verify_receipt', receipt))!;
        await call('verify_submit', { id: 'AC-2', status: 'pass', detail: 'Checked syntax.', refs: [evidence(alpha), { id: proof.ref, use: 'result' }] });
        await call('verify_finish', { summary: 'Verified after corrections.' });
      };
      return { async composeContext(role) { return { systemPrompt: role.cardText }; }, async bindRole() {
        return { async prompt() {
          turns++;
          try { await exercise(); }
          catch (cause) { error = cause; throw cause; }
          queue.push({ kind: 'settled', summary: 'completed', detail: { outcome: 'completed' } });
        }, events: () => queue.stream, async abort() { queue.close(); }, async dispose() { queue.close(); } };
      } };
    };
    const host = fx.open(input => input.roleId === 'verifier'
      ? runDirectRole({ ...input, runtimeOptions: { providerFactories: { claude: provider } } }) : historical.run(input));
    const order = value(await host.start({ projectRoot: fx.projectRoot, requestId: scenario,
      requirement: 'original request', runtime: 'claude' }, fx.ports));
    const contract = await observe(host, fx.projectRoot, view => view.approval?.kind === 'contract');
    value(await host.decide(fx.projectRoot, order.id, contract.approval!.id, 'approve', '', fx.ports));
    const result = await observe(host, fx.projectRoot, view => !!view.approval);
    await host.close();
    if (error) throw error;
    assert.equal(turns, scenario === 'idle' ? 4 : 1);
    const { corrections, stalled, deadline, pending } = state();
    const detail = result.approval!.details ?? '';
    if (scenario !== 'empty-file') assert.equal(state().calls.filter(row => !row.ok).length, observed.length);
    assert.doesNotMatch(detail, /UNTRUSTED_REJECTED_VALUE|function sum|function format/);
    t.diagnostic(JSON.stringify({ scenario, locale, layer: 'governed desktop', observed, trace, corrections, stalled, pending,
      outcome: result.approval!.kind, stop: result.approval!.kind === 'issue' ? detail : undefined }));
    if (['no-progress', 'both', 'mixed-stop', 'idle', 'no-hits', 'empty-file'].includes(scenario)) {
      assert.equal(result.approval!.kind, 'issue');
      assert.equal(result.verification, undefined);
      assert.equal(result.receipt, undefined);
      assert.equal(stalled, 4);
      assert.ok(detail.includes(locale === 'zh-CN' ? '连续 4 次未推进' : '4 consecutive actions'));
      assert.doesNotMatch(detail, /十分钟|ten-minute|累计纠错|corrections in total/);
      assert.ok(detail.includes(state().feedback!));
      if (scenario === 'both') assert.equal(corrections, 4);
      if (scenario === 'mixed-stop') {
        assert.equal(state().calls.at(-1)!.delivered, undefined);
        assert.ok(!state().delivered.some(row => row.callId === state().calls.at(-1)!.callId));
      }
      if (scenario === 'idle') assert.equal(state().calls.length, 0);
      return;
    }
    if (scenario === 'alternating') {
      assert.equal(deadline, progressOf(stopped!.jobs.at(-1)!)!.deadline);
      for (const expire of [false, true]) {
        const copy = structuredClone(stopped!);
        const audit = copy.jobs.at(-1)!;
        const progress = progressOf(audit)!;
        if (expire) {
          progress.deadline = Date.now() - 1000;
          storeProgress(audit, progress);
        }
        ledger.update(fx.projectRoot, () => copy);
        const restarted = fx.open(async input => {
          turns++;
          assert.deepEqual([state().corrections, state().stalled, state().feedback], [1, 1, progress.feedback]);
          return historical.run(input);
        });
        value(await restarted.resume(fx.ports));
        const issue = await observe(restarted, fx.projectRoot, view => !!view.approval);
        await restarted.close();
        const after = state();
        assert.equal(turns, 2);
        assert.equal(after.deadline, expire ? progress.deadline : deadline);
        assert.equal(after.attempt, 1);
        if (expire) {
          assert.equal(issue.approval!.kind, 'issue');
          assert.match(issue.approval!.details!, locale === 'zh-CN' ? /十分钟/ : /ten-minute/);
        } else assert.equal(issue.approval!.kind, 'delivery', issue.approval?.details ?? '');
        t.diagnostic(JSON.stringify({ scenario, locale, restart: true, expired: expire, deadline: after.deadline,
          attempt: after.attempt, turns, corrections: after.corrections, stalled: after.stalled, outcome: issue.approval?.kind }));
      }
    }
    assert.equal(result.approval!.kind, 'delivery');
    assert.equal(result.verification?.summary, 'Verified after corrections.');
    assert.deepEqual(result.verification?.rows.map(row => row.status), ['pass', 'pass']);
    assert.deepEqual(pending, []);
    assert.equal(stalled, 0);
  });
}

for (const mode of ['replay','late','revoked','changed','cancel'] as const) {
  test('H R5-R6 single settlement and stopped callbacks / ' + mode, async t => {
    t.after(() => ledger.close());
    const fx = await fixture(t);
    const { projectRoot, root, ports } = fx;
    const ledger = createDirectDeliveryLedger(root);
    const state = () => progressOf(ledger.get<DirectDelivery>(projectRoot)!.jobs.at(-1)!)!;
    const roles = roleFixture();
    const planner = fx.open(roles.run);
    const order = value(await planner.start({ projectRoot, requestId: mode, requirement: 'original request', runtime: 'claude' }, ports));
    const contract = await observe(planner, projectRoot, row => row.approval?.kind === 'contract');
    await planner.close();
    const { identity } = ledger.get<DirectDelivery>(projectRoot)!;
    const scope = { target: identity, client: 'fixture', projects: new Map([[identity, 'project']]),
      roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, 'scope']]) };
    let late: (() => Promise<unknown>) | undefined;
    let reached = false;
    const host = new DesktopDirectDelivery({ root, files: createDirectFilePort(root, { windowsLocalAppData: path.dirname(root) }),
      contractScope: () => scope, runRole: async input => {
        if (input.roleId !== 'verifier') return roles.run(input);
        const { binding, exchange, settled } = input.verifier!;
        const page = (tool: VerifierToolName, args: Record<string, unknown>) => ({
          requestId: randomUUID(), callId: randomUUID(), binding, phase: 'request', tool, args } as VerifierSessionEvent);
        const index = page('verify_list', { id: 'index', items: [] });
        const answer = await exchange(index);
        assert.ok(answer?.ok);
        const entries = (JSON.parse(answer.message) as Page).entries!;
        const id = entries.find(row => row.path === 'alpha.js')!.id;
        const confirm = (event: VerifierSessionEvent) => exchange({ ...event, phase: 'delivered' });
        assert.deepEqual(await exchange(index), answer);
        assert.equal(state().calls.length, 1);
        await confirm(index);
        await confirm(index);
        assert.deepEqual([state().delivered.length, state().stalled], [1, 0]);
        const read = page('verify_read', { id, items: ['AC-1'] });
        const body = await exchange(read);
        assert.ok(body?.ok);
        const ref = (JSON.parse(body.message) as Page).ref;
        late = () => confirm(read);
        if (mode === 'revoked') {
          scope.grants.set(identity, 'different');
          reached = true;
          await confirm(read);
        } else if (mode === 'changed') {
          await writeFile(path.join(projectRoot, 'changed-during-verification'), 'external drift');
          reached = true;
          await confirm(read);
        } else if (mode === 'cancel') {
          reached = true;
          throw new DirectRoleRunError('role-turn-aborted', true, 'Synthetic abort', { outcome: 'aborted' });
        } else if (mode === 'late') {
          const use = channel(input);
          for (let i = 0; i < 3; i++) await use('verify_progress', {});
          assert.equal(state().stalled, 3);
          reached = true;
          await settled();
        } else {
          await settled();
          assert.deepEqual([state().stalled, state().delivered.length], [1, 1]);
          await confirm(read);
          await confirm(read);
          assert.deepEqual([state().stalled, state().delivered.length], [1, 1]);
          const bad = page('verify_submit', { id: 'AC-1', status: 'pass', detail: 'Unconfirmed.',
            refs: [{ id: ref, use: 'evidence' }] });
          const refusal = await exchange(bad);
          assert.equal(refusal?.ok, false);
          assert.deepEqual(await exchange(bad), refusal);
          assert.equal(state().stalled, 2);
          // Fresh transport request can re-obtain the unconfirmed tool reply.
          const again = { ...read, requestId: randomUUID() };
          assert.deepEqual((await exchange(again))?.message, body.message);
          assert.equal(state().stalled, 2);
          await confirm(again);
          assert.deepEqual([state().stalled, state().corrections, state().feedback], [0, 0, undefined]);
          await confirm(again);
          const next = { ...again, requestId: randomUUID() };
          await exchange(next);
          assert.equal(state().stalled, 0);
          await confirm(next);
          await confirm(next);
          assert.deepEqual([state().stalled, state().delivered.length], [1, 2]);
          // A new ID with different associated items still delivers the same content.
          const same = page('verify_read', { id, items: ['AC-2'] });
          await exchange(same);
          await confirm(same);
          assert.equal(state().stalled, 2);
          const other = page('verify_read', { id: entries.find(row => row.path === 'beta.js')!.id, items: ['AC-1'] });
          const b = await exchange(other);
          await confirm(other);
          assert.equal(state().stalled, 0);
          const submit = page('verify_submit', { id: 'AC-1', status: 'pass', detail: 'Both implementations.',
            refs: [ref, (JSON.parse(b!.message) as Page).ref].map(id => ({ id, use: 'evidence' })) });
          const saved = await exchange(submit);
          assert.equal(saved?.ok, true);
          assert.deepEqual(await exchange(submit), saved);
          await confirm(submit);
          await confirm(submit);
          assert.deepEqual([state().rows.length, state().stalled], [1, 0]);
          reached = true;
          const remaining = await inspect(input);
          await remaining.submit('AC-2', 'pass', 'Checked syntax.');
          return remaining.finish('Both items saved once.');
        }
        assert.fail('Unsafe callback was accepted');
      } });
    t.after(() => host.close());
    value(await host.decide(projectRoot, order.id, contract.approval!.id, 'approve', '', ports));
    const result = await observe(host, projectRoot, row => !!row.approval);
    const detail = result.approval!.details ?? '';
    assert.ok(reached, detail);
    assert.equal(result.approval!.kind, mode === 'replay' ? 'delivery' : 'issue', detail);
    if (mode === 'revoked') assert.match(detail, /授权已变化/);
    if (mode === 'changed') assert.match(detail, /验收实物/);
    if (mode === 'cancel') assert.match(detail, /取消/);
    if (mode === 'late') assert.match(detail, /未确认交付/);
    if (mode !== 'replay') assert.equal(state().delivered.length, 1);
    const before = state();
    await assert.rejects(late!());
    assert.deepEqual(state(), before);
    t.diagnostic(JSON.stringify({ mode, calls: before.calls.length, exchanges: before.exchanges?.length,
      delivered: before.delivered.length, stalled: before.stalled, saved: before.rows.length,
      outcome: result.approval!.kind, stop: mode === 'replay' ? undefined : detail }));
    await host.close();
  });
}
