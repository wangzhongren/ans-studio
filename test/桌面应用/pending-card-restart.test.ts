// test/桌面应用/pending-card-restart.test.ts
// C 批（2026-10-28）：重启重放——未决申请标 request.orphaned（不自动执行原动作），
// 未决审批标 approval.expired（命令/写盘不重放）；已结算不重复（requestId/approvalId 幂等）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { DesktopDirectDelivery, directDeliveryWorkspace, type DirectDeliveryProjectPorts } from '../../app/desktop/direct-delivery.ts';
import { createDirectFilePort } from '../../app/desktop/direct-delivery-files.ts';
import { fileDigest } from '../../app/desktop/direct-delivery-file-store.ts';
import { SharedContracts, type ContractScope } from '../../app/desktop/shared-contract.ts';
import { openDirectDeliveryWorkerSession } from '../../src/pipeline/orchestration/run-role.ts';
import { createDemoRuntimeAdapter } from '../../src/provider/runtime/tools.ts';
import type { VerifierSessionEvent, VerifierToolName } from '../../src/model/runtime.ts';
import type { DirectDelivery, DirectDeliveryView, DirectJointSource, DirectVerification } from '../../src/model/direct-delivery.ts';
import { checkJointReport, jointPlan } from '../../app/desktop/direct-delivery-joint-flow.ts';
import { enqueue, readPlan } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { createDirectDeliveryLedger } from '../../src/provider/direct-delivery/public.ts';
import path from "node:path";

import { SessionManager } from "../../app/desktop/session.ts";
import { buildProjectConfig } from "../../app/desktop/project.ts";
import { appendTaskEvent, readTaskState, taskEvent } from "../../src/common/编排/task-state.ts";
import type { ProjectListing } from "../../src/service/role/resolve-role.ts";

function listing(root: string): ProjectListing {
  return {
    projectRoot: root,
    roles: [
      { roleId: "chief", cardPath: "", boundaryPath: "", cardText: "chief", boundary: { entries: [], boundarySource: "<built-in:chief>", acceptance: { accepted: false, source: "" } }, builtIn: true, governanceFunction: "chief" },
      { roleId: "rapporteur", cardPath: "", boundaryPath: "", cardText: "rapporteur", boundary: { entries: [], boundarySource: "<built-in:rapporteur>", acceptance: { accepted: false, source: "" } }, builtIn: true, governanceFunction: "proposal" },
    ],
    warnings: [],
    hasRoles: true,
    primaryRoleId: "chief",
    governanceModel: "trio",
  };
}

test("重启：未决申请 orphaned、未决审批 expired；已结算不重复，二次恢复幂等", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-pending-restart-"));
  const mgr = new SessionManager({
    openRoleSession: async () => ({ async send() {}, events() { return { [Symbol.asyncIterator]() { return { async next() { return { value: undefined as never, done: true }; } }; } }; }, async dispose() {} }),
    createPiAdapterFactory: () => { throw new Error("no pi"); },
    createDemoAdapter: () => { throw new Error("no demo"); },
    buildProjectConfig,
    getListing: (r) => (r === root ? listing(root) : undefined),
    emitEvent: () => {},
  });
  try {
    await appendTaskEvent(root, taskEvent("request.created", {
      requestId: "req-open",
      sourceRoleId: "rapporteur",
      title: "未决申请",
      flowId: "flow-a",
      options: [{ id: "accept", label: "接受" }],
    }));
    await appendTaskEvent(root, taskEvent("request.presented", { requestId: "req-open", to: "customer" }));
    await appendTaskEvent(root, taskEvent("request.created", {
      requestId: "req-done",
      sourceRoleId: "rapporteur",
      title: "已裁决",
      flowId: "flow-b",
      options: [{ id: "accept", label: "接受" }],
    }));
    await appendTaskEvent(root, taskEvent("request.resolved", { requestId: "req-done", by: "customer", choice: "accept" }));
    await appendTaskEvent(root, taskEvent("approval.created", {
      approvalId: "appr-open",
      sourceRoleId: "rapporteur",
      approvalKind: "shell",
      summary: "待审批命令",
    }));
    await appendTaskEvent(root, taskEvent("approval.created", {
      approvalId: "appr-done",
      sourceRoleId: "rapporteur",
      approvalKind: "appointment-write",
      summary: "已审批写卡",
    }));
    await appendTaskEvent(root, taskEvent("approval.resolved", { approvalId: "appr-done", by: "customer", decision: "accepted" }));

    const first = await mgr.restoreTasks(root);
    assert.equal(first.orphanedRequests, 1);
    assert.equal(first.expiredApprovals, 1);
    const state = await readTaskState(root);
    assert.ok(state.events.some((event) => event.kind === "request.orphaned" && event.requestId === "req-open" && event.reason === "restart"));
    assert.ok(!state.events.some((event) => event.kind === "request.orphaned" && event.requestId === "req-done"));
    assert.ok(state.events.some((event) => event.kind === "approval.expired" && event.approvalId === "appr-open" && event.reason === "restart"));
    assert.ok(!state.events.some((event) => event.kind === "approval.expired" && event.approvalId === "appr-done"));

    const second = await mgr.restoreTasks(root);
    assert.equal(second.orphanedRequests, 0, "同一 requestId 幂等");
    assert.equal(second.expiredApprovals, 0, "同一 approvalId 幂等");
    const after = await readTaskState(root);
    assert.equal(after.events.filter((event) => event.kind === "request.orphaned").length, 1);
    assert.equal(after.events.filter((event) => event.kind === "approval.expired").length, 1);
  } finally {
    await mgr.stop(null);
    // Windows 清理竞态：mgr.stop(null) 后仍有 `.ans/state` 异步落盘，裸 rm 可能 ENOTEMPTY。
    // 有界重试（Node 仅对 EBUSY/EMFILE/ENFILE/ENOTEMPTY/EPERM 重试；耗尽仍如实抛错）。
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('joint planning checks the explicit request on initial submission and first amendment', () => {
  const rule = { criterionId: 'AC-1', workItemId: 'exercise', entry: 'exercise.py', modules: [{ path: 'rate.py' }] };
  const line = 'joint/v1 ' + JSON.stringify(rule);
  const paths = [rule.entry, 'rate.py'];
  const draft = (objectives: string[]) => readPlan(JSON.stringify({ schemaVersion: 1, objectives, outOfScope: [],
    roles: [{ id: 'maker', duty: 'Implement and test', writePaths: paths }],
    workItems: [{ id: rule.workItemId, roleId: 'maker', paths, dependsOn: [] }],
    acceptance: [{ id: 'AC-1', behavior: 'Check balance', scope: 'self-test', capability: 'module-shell',
      source: 'task-command', evidence: ['command-receipt'], workItemId: 'exercise' },
      { id: 'AC-2', behavior: 'Inspect source', scope: 'verification', capability: 'module-inspection',
        source: 'candidate-file', evidence: ['file'], paths }] }), () => true, true, 'worker-test/v1');
  const input = { id: 'first', text: 'Run integration\n' + line };
  const value: DirectDelivery = { id: 'plan', projectRoot: 'temporary', identity: 'reader', requestId: 'plan',
    inputs: [input], runtime: 'demo', selfTestProfile: 'worker-test/v1', jobs: [], decisions: [] };
  const original = draft(['Discuss joint/v1 in prose.']);
  const updated = draft([line]);
  assert.throws(() => jointPlan(value, original));
  assert.doesNotThrow(() => jointPlan(value, updated));
  value.inputs = [{ id: 'old', text: 'Discuss joint/v1 in prose.' }];
  assert.doesNotThrow(() => jointPlan(value, original));
  value.contract = { value: original.contract, digest: original.digest, decisionId: 'approved' };
  value.change = { id: 'amend', parentDigest: original.digest, status: 'reviewing', input, jobId: 'planning' };
  assert.throws(() => jointPlan(value, original, ['exercise']));
  assert.throws(() => jointPlan(value, updated, []));
  assert.doesNotThrow(() => jointPlan(value, updated, ['exercise']));
});

test('joint review rejects empty citations, dummy assertions, literal output and wrong source', () => {
  const rule = { criterionId: 'AC-1', workItemId: 'exercise', entry: 'exercise.py', modules: [{ path: 'rate.py' }] };
  const source = 'def rate(x): return 3 * x';
  const evidence = { path: 'rate.py', implementation: source, call: 'rate.rate(4)', assertion: 'assert balance == 18', output: 'rate.py 4 12 18' };
  const check = (changes: Partial<typeof evidence>, print = 'print(rate.__file__, 4, result, balance)') => {
    const citation = { ...evidence, ...changes };
    const report: DirectVerification = { rows: [{ id: 'AC-1', status: 'pass', detail: JSON.stringify([citation]) }], summary: 'Reviewed', candidate: 'id' };
    const script = ['import rate', 'result = rate.rate(4)', 'balance = 30 - result', citation.assertion, print].join('\n');
    const files = [{ path: 'rate.py', text: source }, { path: rule.entry, text: script }].map(file =>
      ({ ...file, sha256: fileDigest(file.text), size: Buffer.byteLength(file.text) }));
    checkJointReport(report, [rule], files, [{ criterionId: rule.criterionId, proofs: [{ id: 'actual', output: { stdout: evidence.output } }] }], [], true);
    return report.rows[0]!.status;
  };
  assert.equal(check({}), 'pass');
  for (const changes of [{ call: 'r' }, { call: 'import rate' }, { assertion: 'assert True' },
    { assertion: 'assert balance == balance' }, { output: 'rate.py' }, { implementation: 'return 4 * x' }])
    assert.equal(check(changes), 'missing');
  assert.equal(check({}, 'print("rate.py 4 12 18")'), 'missing');
});

for (const scenario of ['python', 'node', 'file-limit', 'shell-limit', 'request-limit', 'revoked', 'substitute', 'preview', 'inflight', 'ordinary', 'revision',
  'pending', 'pending-auto', 'pending-revoked', 'promote', 'promote-written', 'promote-tested', 'promote-revoke', 'promote-manual',
  'promote-interrupted'] as const)
test(scenario === 'file-limit' ? 'joint desktop with isolated historical execution receipt: file-limit' : 'joint desktop through audited Shell: ' + scenario, async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'jc-')));
  const root = path.join(dir, 'profile');
  const upstream = path.join(dir, 'source');
  const consumer = path.join(dir, 'consumer');
  await Promise.all([root, upstream, consumer].map(file => fs.mkdir(file)));
  const python = scenario === 'python' || scenario === 'revision';
  const large = scenario === 'file-limit' || scenario === 'request-limit' || scenario === 'shell-limit';
  const cross = !python && !large;
  const name = python ? 'rate.py' : 'rate.cjs';
  const entry = python ? 'exercise.py' : 'exercise.cjs';
  const implementation = python ? 'def rate(x): return x * 3' : 'module.exports = x => x * 3';
  const call = python ? 'rate.rate(4)' : 'rate(4)';
  const assertion = python ? 'assert balance == 18' : 'assert.equal(balance, 18)';
  const additional = scenario === 'request-limit' ? ['a', 'b', 'c', 'd'].map(key => key + '_rate.cjs') : [];
  const body = python ? [
    'import rate', 'result = ' + call, 'balance = 30 - result', assertion,
    'print(rate.__file__, 4, result, balance)',
  ].join('\n') : [
    "const rate = require('./rate.cjs'); const assert = require('node:assert/strict')",
    scenario === 'substitute' ? 'const fake = () => 12; const result = fake()' : 'const result = ' + call,
    'const balance = 30 - result', assertion,
    ...additional.map((path, i) => `const fn${i} = require('./${path}'); const r${i} = fn${i}(4); assert.equal(30 - r${i}, 18); console.log(require.resolve('./${path}'), 4, r${i}, 30 - r${i})`),
    scenario === 'substitute' ? "console.log('rate.cjs 4 12 18')" : "console.log(require.resolve('./rate.cjs'), 4, result, balance)",
  ].join('\n');
  const script = body + (scenario === 'file-limit' || scenario === 'shell-limit' ? '\n//' + 'x'.repeat(68000) : '');
  const projects = new Map<string,string>();
  const roots = new Map<string,string>();
  const scope = (target: string): ContractScope => ({ client: 'jc', projects, roots, target });
  const source = directDeliveryWorkspace(upstream).identity;
  const reader = directDeliveryWorkspace(consumer).identity;
  const projectId = 'launch-' + 'A'.repeat(43);
  if (cross) {
    const store = new SharedContracts(root);
    try {
      roots.set(source, upstream);
      roots.set(reader, consumer);
      projects.set(source, projectId);
      projects.set(reader, 'launch-' + 'D'.repeat(43));
      const pin = store.call({ name: 'ans_publish_contract', arguments: { contractId: 'rate', projectId,
        version: '1', body: 'Multiply by three' } }, scope(source), () => undefined) as DirectJointSource['sharedContract'];
      for (const id of [source, reader]) store.call({ name: 'ans_bind_contract', arguments: { ...pin, projectId: projects.get(id)! } }, scope(id), () => undefined);
    } finally { store.close(); }
  }
  const approvals: string[] = [];
  const promotion = scenario.startsWith('promote');
  let launches = 0;
  let retries = 0;
  let suspended: (() => void) | undefined;
  const ports = (projectRoot: string): DirectDeliveryProjectPorts => ({ project: { projectRoot, skillRoot: projectRoot, roles: {} },
    shellOperatorChannel: async (prompt, metadata) => {
      assert.equal(prompt.cwd, metadata?.directWorkerRoot);
      if (projectRoot === consumer && (scenario !== 'revision' || revised)) {
        assert.match(prompt.approvalContext?.note ?? '', /rate\.(py|cjs)/);
        approvals.push(prompt.cwd);
        if (scenario === 'inflight') projects.delete(source);
      }
      t.diagnostic(JSON.stringify({ approval: prompt, root: metadata?.directWorkerRoot }));
      return { outcome: 'allow', operatorId: 'isolated-demo' };
    }, ...(promotion && projectRoot === consumer ? {
      decisionMode: () => ({ enabled: true, revision: 1 }),
      decide: async ({ approval, recommendedOption, onPending }) => {
        if (approval.kind !== 'issue' || recommendedOption !== 'retry') return;
        t.diagnostic(JSON.stringify({ retryCard: approval }));
        retries++;
        if (scenario === 'promote-manual') { onPending?.({ reason: 'manual' }); return; }
        if (scenario === 'promote-revoke') projects.delete(source);
        return { id: 'retry' };
      },
    } : {}) });
  let taskId: string | undefined;
  let pendingSource: DirectDeliveryView | undefined;
  let revised = false;
  const objective = () => 'joint/v1 ' + JSON.stringify({ criterionId: 'AC-1', workItemId: 'exercise', entry,
    modules: [{ path: name, ...(cross ? { projectId, taskId } : {}) }, ...additional.map(path => ({ path }))] });
  const port = createDirectFilePort(root, { windowsLocalAppData: dir });
  const omissions: string[] = [];
  let fullReads = 0;
  const open = () => new DesktopDirectDelivery({ root, contractScope: scope, files: { ...port, async readCandidate(input) {
      const result = await port.readCandidate(input);
      if (large && result.ok) {
        const item = result.value.find(file => file.path === entry);
        if (item?.textOmission && input.evidence === 'verification') omissions.push(item.textOmission);
        if (item?.text === script && input.evidence === 'complete-verification') fullReads++;
      }
      return result;
    } },
    runRole: async input => {
      const local = input.project.projectRoot === consumer;
      const enabled = local && (scenario !== 'revision' || revised);
      const files = new Map<string,string>();
      if (!local || !cross) files.set(name, implementation);
      files.set(entry, !local && scenario === 'substitute'
        ? script.replace('const fake = () => 12; const result = fake()', 'const result = rate(4)')
          .replace("console.log('rate.cjs 4 12 18')", "console.log(require.resolve('./rate.cjs'), 4, result, balance)") : script);
      for (const path of additional) files.set(path, (implementation + '\n//').padEnd(65536, 'x'));
      const paths = [...files.keys()];
      // Put the last independent item beyond the first four worker slots.
      const extras = local && scenario === 'pending-revoked' ? ['part-a', 'part-b', 'part-c', 'part-d'] : [];
      if (!input.worker) input.onStart?.({ runtime: input.runtime, roleId: input.roleId, turnId: randomUUID() });
      const contract = { schemaVersion: 1, objectives: enabled ? [objective()] : ['Implement rate'],
        outOfScope: [], roles: [{ id: 'maker', duty: 'Implement and test', writePaths: [...paths, ...extras.map(id => id + '.cjs')] }],
        workItems: [{ id: 'exercise', roleId: 'maker', paths, dependsOn: [] },
          ...extras.map(id => ({ id, roleId: 'maker', paths: [id + '.cjs'], dependsOn: [] }))],
        acceptance: [{ id: 'AC-1', behavior: 'Check balance', scope: 'self-test', capability: 'module-shell',
          source: 'task-command', evidence: ['command-receipt'], workItemId: 'exercise' },
          { id: 'AC-2', behavior: 'Inspect source', scope: 'verification', capability: 'module-inspection',
            source: 'candidate-file', evidence: ['file'], paths }] };
      if (input.roleId === 'chief') return JSON.stringify(revised
        ? { kind: 'change', summary: 'Add joint coverage', affectedItemIds: ['exercise'], contract } : contract);
      if (input.roleId === 'convener') return JSON.stringify({ assignments: contract.workItems.map(item =>
        ({ itemId: item.id, instructions: 'Run the approved test.' })) });
      if (input.roleId === 'verifier') {
        const { pending, joint, criteria } = JSON.parse(input.prompt.split('\n').at(-1)!);
        const { binding, exchange } = input.verifier!;
        const use = async (tool: VerifierToolName, args: object, ok = true) => {
          const event = { binding, callId: randomUUID(), requestId: randomUUID(), phase: 'request', tool, args } as VerifierSessionEvent;
          const reply = await exchange(event);
          assert.ok(reply);
          assert.equal(reply.ok, ok, reply.ok ? tool : reply.message);
          assert.ok(Buffer.byteLength(reply.message) <= 48 * 1024);
          if (ok) await exchange({ ...event, phase: 'delivered' });
          return JSON.parse(reply.message);
        };
        assert.ok(!input.prompt.includes(implementation) && !input.prompt.includes(JSON.stringify(script)));
        const { entries } = await use('verify_list', { id: 'index', items: [] });
        const page = async (path: string) => use('verify_read', {
          id: entries.find((row: { path?: string }) => row.path === path).id, items: pending });
        const main = await page(entry);
        assert.ok(main.text.includes(large ? body : files.get(entry)!));
        const locate = ({ ref, text }: { ref: string; text: string }, quote: string, use: string) => {
          const position = text.indexOf(quote);
          assert.ok(position >= 0);
          const lines = text.slice(0, position).split('\n');
          return { id: ref, use, line: lines.length, offset: lines.at(-1)!.length, length: quote.length };
        };
        const missing = criteria.find((row: { id: string }) => row.id === 'AC-1')?.missing.length;
        const preview = joint?.sources.some((row: { status: string }) => row.status === 'candidate');
        const substitute = local && scenario === 'substitute';
        if (!missing) {
          const receipt = entries.find((row: { source: string }) => row.source === 'execution');
          const stdout = await use('verify_receipt', { id: receipt.id, channel: 'stdout', items: ['AC-1'] });
          const refs = [];
          for (const [index, file] of [name, ...additional].entries()) {
            const source = await page(file);
            assert.ok(source.text.includes(implementation));
            refs.push(locate(source, implementation, 'implementation'));
            if (enabled) refs.push(locate(main, index ? `fn${index-1}(4)` : substitute ? 'fake()' : call, 'call'));
            refs.push(locate(main, index ? `assert.equal(30 - r${index-1}, 18)` : assertion, 'assertion'));
            refs.push(locate(stdout, file + ' 4 12 18', 'result'));
          }
          await use('verify_submit', { id: 'AC-1', status: 'pass', refs, detail: 'Checked downstream balance.' },
            !preview && !substitute);
        }
        if (missing || preview || substitute) await use('verify_submit', { id: 'AC-1', status: 'missing', refs: [],
          detail: 'Execution, implementation or delivered source unavailable.' });
        if (pending.includes('AC-2')) await use('verify_submit', { id: 'AC-2',
          status: local && ['substitute','ordinary'].includes(scenario) ? 'missing' : 'pass',
          refs: [{ id: main.ref, use: 'evidence' }], detail: 'Source review' });
        await use('verify_finish', { summary: 'Review' });
        return '';
      }
      const worker = input.worker!;
      const interrupt = promotion && local && ++launches === 1;
      if (interrupt && scenario !== 'promote-tested') input.onStart?.({ runtime: input.runtime, roleId: input.roleId, turnId: randomUUID() });
      if (interrupt && scenario === 'promote-interrupted') {
        await new Promise<void>(resolve => { suspended = resolve; });
        return JSON.stringify({ summary: 'Late result must be discarded' });
      }
      const extra = extras.find(id => worker.paths.includes(id + '.cjs'));
      if (extra) {
        input.onStart?.({ runtime: input.runtime, roleId: input.roleId, turnId: randomUUID() });
        files.clear();
        files.set(extra + '.cjs', implementation);
      }
      for (const [relative, content] of files) {
        if (interrupt && scenario !== 'promote-written' && scenario !== 'promote-tested') break;
        const targetPath = path.join(worker.root, relative);
        if ((pendingSource && local && approvals.length || revised) && await fs.readFile(targetPath, 'utf8') === content) continue;
        const write = await worker.claimFileWrite({ targetPath, operationId: randomUUID(), operation: 'write', contentSha256: fileDigest(content), signal: input.signal });
        assert.ok(write.ok);
        await fs.writeFile(targetPath, content);
        await write.value.finish('succeeded', 'fixture bytes');
      }
      if (extra) return JSON.stringify({ summary: 'Independent implementation' });
      const promote = async () => {
        assert.match(input.prompt, /"status":"candidate"/);
        await approve(upstream, pendingSource!);
        await until(upstream, row => !!row.receipt);
        assert.equal(await worker.isCurrent(), false);
        return JSON.stringify({ summary: 'Late result must be discarded' });
      };
      if (interrupt && scenario !== 'promote-tested') return promote();
      if (promotion && local && !interrupt) assert.match(input.prompt, /"status":"delivered"/);
      if (scenario === 'file-limit') {
        // Isolated receipt fixture with real output. The normal shell approval limit is separately tested below.
        const turnId = randomUUID();
        input.onStart?.({ turnId, runtime: input.runtime, roleId: input.roleId });
        const inputs = [...files].map(([path, text]) => ({ path, sha256: fileDigest(text) }));
        const stdout = execFileSync(process.execPath, [entry], { cwd: worker.root, encoding: 'utf8', windowsHide: true });
        assert.ok(stdout.includes(name + ' 4 12 18'));
        for (const row of inputs) assert.equal(fileDigest(await fs.readFile(path.join(worker.root, row.path))), row.sha256);
        await input.onSelfTest?.({ roleId: input.roleId, turnId, toolCallId: randomUUID(), cwd: worker.root,
          argv: [process.execPath, entry], reviewedBy: 'isolated-receipt-fixture', outcome: { exitCode: 0 }, writeAuditPassed: true,
          process: { started: true, transport: { kind: 'direct', executable: process.execPath, argv: [entry] } },
          inputPath: entry, inputSha256: fileDigest(script), profile: 'worker-test/v1',
          strictAudit: { status: 'passed', digest: fileDigest(JSON.stringify([inputs, stdout])) }, inputs,
          commandEvidence: { entries: inputs.filter(row => row.path === entry) },
          output: { stdout, stderr: '', stdoutTruncated: false, stderrTruncated: false } });
        return JSON.stringify({ summary: 'Isolated approved receipt fixture' });
      }
      const command = (python ? 'python -B ' : 'node ') + entry;
      const calls = [{ name: 'run_shell', args: { command }, toolCallId: randomUUID() }];
      const session = await openDirectDeliveryWorkerSession({ roleId: input.roleId, project: input.project, runtime: 'demo',
        scope: worker, shellOperatorChannel: input.shellOperatorChannel, onSelfTest: async facts => {
          t.diagnostic(JSON.stringify({ facts }));
          assert.equal(facts.cwd, worker.root);
          if (scenario === 'shell-limit') {
            assert.equal(facts.process?.started, false);
            assert.match(facts.failure ?? '', /65536/);
            await input.onSelfTest?.(facts);
            return;
          }
          assert.match(facts.output?.stdout ?? '', /ans-worker-command-.*project.*rate|^rate.cjs/);
          assert.equal(facts.strictAudit?.status, 'passed');
          await input.onSelfTest?.(facts);
        } }, { providerFactories: { demo: options => createDemoRuntimeAdapter(options, calls) } });
      try { await session.prompt('Exercise behavior', { onTurnStarted: input.onStart }); } finally { await session.dispose(); }
      if (interrupt) return promote();
      return JSON.stringify({ summary: 'Finished' });
    } });
  let host = open();
  t.after(async () => { await host.close(); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const until = async (project: string, match: (row: DirectDeliveryView) => boolean) => {
    for (let i = 0; i < 300; i++) {
      const result = await host.read(project);
      assert.ok(result.ok && result.value, JSON.stringify(result));
      if (match(result.value)) return result.value;
      if (result.value.approval) assert.fail(JSON.stringify(result.value.approval));
      await wait(25);
    }
    assert.fail(JSON.stringify(await host.read(project)));
  };
  const approve = async (project: string, view: DirectDeliveryView) => {
    const result = await host.decide(project, view.id, view.approval!.id, 'approve', '', ports(project));
    assert.ok(result.ok, JSON.stringify(result));
  };
  for (const projectRoot of cross ? [upstream, consumer] : [consumer]) {
    const requestId = randomUUID();
    const requirement = projectRoot === consumer && scenario !== 'revision' ? objective() : 'Implement rate';
    // v2 verifier and promotion fixtures exercise the original protocol on an already admitted order.
    const identity = directDeliveryWorkspace(projectRoot).identity;
    const store = new SharedContracts(root);
    const ledger = createDirectDeliveryLedger(root);
    try {
      store.reserve(identity, requestId, scope(identity));
      const order: DirectDelivery = { id: 'direct-' + randomUUID(), requestId, projectRoot, identity, runtime: 'demo',
        selfTestProfile: 'worker-test/v1', inputs: [{ id: requestId, text: requirement }], jobs: [], activity: [], decisions: [] };
      enqueue(order, 'planning', '规划', '起草执行契约');
      ledger.create(projectRoot, requestId, order);
    } finally { store.close(); ledger.close(); }
    const started = await host.start({ projectRoot, runtime: 'demo', requirement, requestId }, ports(projectRoot));
    assert.ok(started.ok, JSON.stringify(started));
    const draft = await until(projectRoot, row => row.approval?.kind === 'contract');
    if (projectRoot === upstream) taskId = draft.id;
    else if (scenario !== 'revision') assert.ok(draft.approval!.details?.includes(objective()));
    if (scenario.startsWith('pending') && projectRoot === upstream) {
      pendingSource = draft;
      continue;
    }
    await approve(projectRoot, draft);
    if (scenario.startsWith('pending') && projectRoot === consumer) {
      const blocked = await until(consumer, row => row.jobs.some(job => job.kind === 'worker' && job.status === 'queued' && job.detail)
        && (scenario !== 'pending-revoked' || row.jobs.filter(job => job.kind === 'worker' && job.status === 'done').length === 4));
      t.diagnostic(JSON.stringify({ blocked }));
      assert.equal(approvals.length, 0);
      const ledger = createDirectDeliveryLedger(root);
      try {
        const version = () => ledger.snapshot<DirectDelivery>(consumer)!;
        const before = version();
        const revisions = [before.revision];
        for (let n = 0; n < 4; n++) {
          assert.ok((await host.read(consumer, ports(consumer), { wake: true })).ok);
          await wait(40);
          revisions.push(version().revision);
        }
        await host.close();
        host = open();
        assert.ok((await host.resume(ports(consumer))).ok);
        await wait(scenario === 'pending-auto' ? 5250 : 60);
        const after = version();
        revisions.push(after.revision);
        t.diagnostic(JSON.stringify({ revisions, attempts: after.value.jobs.filter(job => job.kind === 'worker').map(job => job.attempt),
          consumerApprovals: approvals.length }));
        assert.deepEqual(after, before);
      } finally { ledger.close(); }
      if (scenario === 'pending-revoked') {
        projects.delete(source);
        assert.ok((await host.resume(ports(consumer))).ok);
        const denied = await until(consumer, row => row.approval?.kind === 'issue');
        assert.ok(denied.jobs.some(job => job.kind === 'worker' && job.status === 'attention'));
        t.diagnostic(JSON.stringify({ denied: denied.approval }));
        assert.equal(approvals.length, 0);
        return;
      }
      await approve(upstream, pendingSource!);
      await approve(upstream, await until(upstream, row => row.approval?.kind === 'delivery'));
      await until(upstream, row => !!row.receipt);
      if (scenario !== 'pending-auto') {
        const kicks = await Promise.all(Array.from({ length: 3 }, () => host.read(consumer, ports(consumer), { wake: true })));
        assert.ok(kicks.every(result => result.ok));
      }
    }
    if (promotion && projectRoot === consumer) {
      const target = scenario === 'promote' ? 'delivery' : 'issue';
      const manual = scenario === 'promote-written' || scenario === 'promote-tested' || scenario === 'promote-interrupted';
      if (scenario === 'promote-interrupted') {
        for (let n = 0; n < 300 && !suspended; n++) await wait(25);
        assert.ok(suspended);
        const stopping = host.close();
        suspended();
        await stopping;
        host = open();
        await approve(upstream, pendingSource!);
        await until(upstream, row => !!row.receipt);
        assert.ok((await host.resume(ports(consumer))).ok);
      }
      for (let i = 0; i < 300; i++) {
        const state = await host.read(consumer);
        if (state.ok && state.value?.approval?.kind === target && (manual || retries)) break;
        await wait(25);
      }
      const state = await until(consumer, row => row.approval?.kind === target);
      const ledger = createDirectDeliveryLedger(root);
      try {
        const task = ledger.get<DirectDelivery>(consumer)!;
        const worker = task.jobs.find(job => job.kind === 'worker')!;
        t.diagnostic(JSON.stringify({ scenario, launches, retries, worker, decisions: task.decisions, card: state.approval }));
        assert.equal(worker.attempt, scenario === 'promote' ? 2 : 1);
        assert.equal(worker.failures?.length, 1);
        const tested = scenario === 'promote' || scenario === 'promote-tested';
        assert.equal(worker.tests?.length ?? 0, tested ? 1 : 0);
        assert.equal(worker.response?.includes('Late result'), scenario === 'promote' ? false : undefined);
        assert.equal(launches, worker.attempt);
        assert.equal(retries, manual ? 0 : 1);
        assert.equal(approvals.length, tested ? 1 : 0);
        if (scenario !== 'promote') {
          if (tested) assert.equal(worker.tests?.[0]?.joint?.sources[0]?.status, 'candidate');
          assert.equal(worker.workerReceipt, undefined);
          assert.equal(task.verification, undefined);
          assert.equal(task.receipt, undefined);
          assert.ok(state.approval!.options.some(option => option.id === 'retry'));
          assert.equal(task.decisions.some(decision => decision.option === 'retry'), false);
          return;
        }
        assert.equal(worker.tests?.[0]?.joint?.sources[0]?.status, 'delivered');
        assert.equal(task.decisions.filter(decision => decision.option === 'retry' && decision.actor === 'delegated').length, 1);
      } finally { ledger.close(); }
    }
    const mixed = projectRoot === consumer && scenario === 'substitute';
    const issue = projectRoot === consumer && ['substitute','preview','inflight','ordinary','shell-limit'].includes(scenario);
    let result = await until(projectRoot, row => row.approval?.kind === (issue ? 'issue' : 'delivery'));
    t.diagnostic(JSON.stringify({ result }));
    if ((scenario === 'preview' || promotion) && projectRoot === upstream) {
      pendingSource = result;
      continue;
    }
    if (projectRoot === consumer) {
      if (scenario === 'revision') {
        const old = result;
        revised = true;
        const amendment = await host.start({ projectRoot, runtime: 'demo', requirement: objective(), requestId: randomUUID() }, ports(consumer));
        assert.ok(amendment.ok);
        const change = await until(projectRoot, row => row.approval?.kind === 'change');
        assert.equal(change.id, old.id);
        assert.ok(change.approval!.details?.includes(objective()));
        assert.equal((await host.decide(consumer, result.id, old.approval!.id, 'approve', '', ports(consumer))).ok, false);
        assert.ok((await host.decide(consumer, result.id, change.approval!.id, 'approve-change', '', ports(consumer))).ok);
        result = await until(projectRoot, row => row.approval?.kind === 'delivery');
        assert.notEqual(result.approval!.id, old.approval!.id);
        t.diagnostic(JSON.stringify({ old, change, result }));
      }
      if (scenario === 'shell-limit') {
        assert.equal(approvals.length, 0);
        assert.equal(result.verification?.rows[0]?.status, 'missing');
        assert.equal(result.approval?.options.some(row => row.id === 'accept-missing'), false);
        return;
      }
      assert.equal(approvals.length, scenario === 'file-limit' ? 0 : 1);
      if (cross) await assert.rejects(fs.stat(path.join(approvals[0]!, name)), { code: 'ENOENT' });
      if (scenario === 'inflight') {
        assert.equal(result.verification, undefined);
        await assert.rejects(fs.stat(path.join(consumer, entry)), { code: 'ENOENT' });
        return;
      }
      if (scenario === 'ordinary') {
        assert.deepEqual(result.verification?.rows.map(row => row.status), ['pass','missing']);
        assert.ok(result.approval!.options.some(option => option.id === 'accept-missing'));
        assert.ok((await host.decide(consumer, result.id, result.approval!.id, 'accept-missing', '', ports(consumer))).ok);
        result = await until(consumer, row => row.approval?.kind === 'delivery');
      }
      if (scenario === 'preview') {
        assert.ok(result.verification?.rows.some(row => row.status === 'missing'));
        assert.ok(!result.approval!.options.some(row => row.id === 'accept-missing'));
        await approve(upstream, pendingSource!);
        await until(upstream, row => !!row.receipt);
        assert.ok((await host.decide(consumer, result.id, result.approval!.id, 'repair', '', ports(consumer))).ok);
        result = await until(consumer, row => row.approval?.kind === 'delivery');
        assert.equal(approvals.length, 2);
      }
      await host.close();
      host = open();
      if (mixed) {
        assert.deepEqual(result.verification?.rows.map(row => row.status), ['missing', 'missing']);
        assert.equal(result.approval!.options.some(option => option.id === 'accept-missing'), false);
        assert.equal((await host.decide(consumer, result.id, result.approval!.id, 'accept-missing', '', ports(consumer))).ok, false);
        return;
      }
      if (scenario === 'revoked') {
        projects.delete(source);
        const stale = await until(consumer, row => row.approval?.kind === 'delivery');
        assert.equal(stale.approval!.options.some(option => option.id === 'approve'), false);
        assert.equal((await host.decide(consumer, result.id, result.approval!.id, 'approve', '', ports(consumer))).ok, false);
        await assert.rejects(fs.stat(path.join(consumer, entry)), { code: 'ENOENT' });
        return;
      }
    }
    await approve(projectRoot, result);
    const delivered = await until(projectRoot, row => !!row.receipt);
    if (large) {
      t.diagnostic(JSON.stringify({ scenario, omissions, fullReads }));
      assert.ok(omissions.length >= 4 && omissions.every(reason => reason === scenario));
      assert.equal(fullReads, omissions.length);
    }
    const expectedScript = projectRoot === upstream && scenario === 'substitute'
      ? script.replace('const fake = () => 12; const result = fake()', 'const result = rate(4)')
        .replace("console.log('rate.cjs 4 12 18')", "console.log(require.resolve('./rate.cjs'), 4, result, balance)") : script;
    assert.equal(await fs.readFile(path.join(projectRoot, entry), 'utf8'), expectedScript);
    if (cross && projectRoot === consumer) assert.deepEqual(delivered.receipt!.files, [entry]);
    t.diagnostic(JSON.stringify({ delivered: delivered.receipt }));
  }
});
