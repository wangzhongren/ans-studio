import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DirectRoleRunError, VerifierHostError } from '../../app/desktop/direct-delivery-roles.ts';
import { DirectDeliveryService, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { openDirectDeliveryWorkerSession } from '../../src/pipeline/orchestration/run-role.ts';
import { createDemoRuntimeAdapter } from '../../src/provider/runtime/tools.ts';
import { exercise } from './evidence-review-replay.mjs';
import { originalCard } from './review-progress-replay.mjs';
import { priorRelease } from './review-ack-replay.mjs';
import { boundReview } from './review-team-replay.mjs';

const sha = raw => createHash('sha256').update(raw).digest('hex');
const issue = row => row.approval?.kind === 'issue';
const packetOf = prompt => JSON.parse(prompt.split('\n').at(-1)).packet;

async function signed(input, prompt) {
  const { exchange, binding } = input.verifierReview;
  const turn = randomUUID();
  input.onStart({ runtime: input.runtime, roleId: input.roleId, turnId: turn });
  const send = event => exchange({ binding, sourceTurnId: turn, ...event }, turn);
  await send({ phase: 'prompt', promptDigest: sha(prompt) });
  return async (tool, args, deliver = true, expected = true) => {
    const event = { tool, args, requestId: randomUUID(), callId: randomUUID() };
    const reply = await send({ phase: 'request', ...event });
    assert.equal(reply.ok, expected, reply.message.slice(0, 350));
    if (deliver && expected) await send({ phase: 'delivered', ...event });
    if (expected) return JSON.parse(reply.message);
  };
}

export async function publish(context, ready, delegated = false) {
  const { current, reopen, projectRoot, read, ports, waitFor, scope, sample } = context;
  const approve = () => current().decide(projectRoot, ready.id, ready.approval.id, 'approve', '', ports);
  const before = read();
  await current().close();
  reopen();
  if (before.decisions.some(row => row.verifierReceiptRetry)) {
    scope.grants.delete(scope.target);
    assert.equal((await approve()).ok, false);
    scope.grants.set(scope.target, 'scope');
  } else {
    const stale = await current().decide(projectRoot, ready.id, randomUUID(), 'approve', '', ports);
    assert.equal(stale.ok, false);
  }
  assert.deepEqual(read(), before);
  for (const name of Object.keys(sample.files)) await assert.rejects(readFile(join(projectRoot, name)), { code: 'ENOENT' });
  if (delegated) {
    assert.equal(ports.decisionMode().enabled, true);
    ports.decide = async ({ approval, allowedOptions, recommendedOption }) => {
      assert.equal(approval.id, ready.approval.id);
      assert.equal(recommendedOption, 'approve');
      assert.deepEqual(allowedOptions.map(row => row.id), ['approve']);
      return { id: 'approve', detail: 'Validated all independent judgments.' };
    };
    assert.ok((await current().resume(ports)).ok);
    for (let n = 0; n < 400 && !read().decisions.some(d => d.id === ready.approval.id); ++n)
      await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(read().decisions.find(d => d.id === ready.approval.id)?.actor, 'delegated');
  } else {
    const decision = await approve();
    assert.ok(decision.ok, decision.message);
  }
  const { receipt } = await waitFor(row => !!row.receipt);
  assert.deepEqual([...receipt.files].sort(), Object.keys(sample.files).sort());
  for (const [path, data] of Object.entries(sample.files)) assert.equal(sha(await readFile(join(projectRoot, path))), sha(data));
  return receiptDigest(receipt);
}

export function renewal(t, linked, feedback) {
  let hook, frozenRefs;
  const attempts = [];
  async function review(context) {
    const { input, trace, read } = context;
    const { binding, settled } = input.verifierReview;
    attempts.push([binding.jobId, binding.attempt]);
    if (binding.receiptRule === 1) {
      if (feedback) return feedback.review(context);
      assert.equal(binding.attempt, 1);
      trace.previousRefs = [frozenRefs];
      return boundReview(context);
    }
    assert.equal(binding.receiptRule, undefined);
    if (linked && binding.attempt === 1) {
      assert.equal(binding.ackRule, undefined);
      const call = await signed(input, input.prompt);
      const list = await call('verify_list', { id: 'index' });
      const id = list.entries.find(row => row.path === 'exercise.cjs').id;
      const result = await call('verify_search', { id, query: 'TryStartDash' }, false);
      assert.equal(result.hits.length, 1);
      throw new DirectRoleRunError('interrupted', true, 'Closed transport');
    }
    assert.equal(binding.ackRule, 1);
    const deadline = read().jobs.at(-1).reviewDeadline;
    t.mock.timers.enable({ apis: ['Date'], now: deadline - 600000 });
    let prompt = input.prompt;
    frozenRefs = packetOf(prompt).refs;
    for (let i = 1; i <= 4; i++) {
      assert.equal(packetOf(prompt).id, 'AC-' + i);
      const call = await signed(input, prompt);
      if (i === 4) {
        const list = await call('verify_list', { id: 'index' });
        assert.ok(list.entries.length);
        t.mock.timers.tick(600047);
        throw new DirectRoleRunError('interrupted', true, 'Old total deadline reached');
      }
      const answer = await call('verify_submit', { status: 'missing', refs: [], detail: 'Missing independent verification of debit.' });
      assert.equal(answer.accepted, 'AC-' + i);
      prompt = await settled();
    }
  }
  async function check(context) {
    const { waitFor, current, reopen, read, projectRoot, ports, scope, ledger, trace } = context;
    const retry = card => current().decide(projectRoot, card.id, card.approval.id, 'retry', '', ports);
    if (linked) {
      const old = await waitFor(issue);
      hook = priorRelease(context, read().jobs.at(-1).id);
      const initial = await retry(old);
      assert.ok(initial.ok, initial.message);
      hook.mock.restore();
      const interrupted = await waitFor(issue);
      assert.equal(read().jobs.at(-1).exploration.stop, 'delivery');
      assert.ok((await retry(interrupted)).ok);
    }
    const card = await waitFor(issue);
    if (!linked) hook.mock.restore();
    await current().close();
    const frozen = read();
    const old = frozen.jobs.at(-1);
    assert.ok(old.exploration, JSON.stringify(card.approval));
    const group = old.exploration.teams[0];
    assert.equal(old.attempt, linked ? 2 : 1);
    assert.equal(group.stop, 'timeout');
    assert.equal(Date.parse(old.failures.at(-1).at), old.reviewDeadline + 47);
    assert.equal(group.pending[0], 'AC-4');
    assert.deepEqual(group.rows.map(row => row.status), Array(3).fill('missing'));
    assert.deepEqual(group.turns.map(row => !!row.closed), [true, true, true, false]);
    assert.ok(group.packages.slice(-4).every(row => row.delivered));
    assert.ok(group.calls.every(row => row.delivered));
    assert.ok(Object.values(group.budgets).every(row => row.stalled === 0));
    assert.ok(DirectDeliveryService.verifierReceiptCandidate(frozen, old));
    reopen();
    const count = attempts.length;
    const preview = await current().read(projectRoot, ports);
    assert.equal(preview.value.approval.recommendedOption, 'retry');
    assert.equal(attempts.length, count);
    assert.deepEqual(read(), frozen);
    const denied = [];
    for (const [key, mutate] of Object.entries({
      sent: job => { job.sent = true; }, history: job => { job.exploration.teams[0].rows.pop(); },
      seal: job => { job.exploration.seal = sha('tampered'); }, rule: job => { job.receiptRule = 1; },
      pending: job => { job.exploration.teams[0].calls.at(-1).delivered = false; },
      lease: job => { job.lease = 'other'; }, candidate: (_, task) => { task.integrated.snapshot.id = sha('different'); },
      active: (_, task) => { task.jobs[0].status = 'active'; },
      early: job => { job.failures.at(-1).at = new Date(job.reviewDeadline - 1).toISOString(); },
    })) {
      const drift = structuredClone(frozen);
      mutate(drift.jobs.at(-1), drift);
      ledger.update(projectRoot, () => drift);
      assert.equal((await retry(card)).ok, false, key);
      assert.deepEqual(read(), drift);
      denied.push(key);
    }
    ledger.update(projectRoot, () => frozen);
    scope.grants.set(scope.target, 'changed');
    assert.equal((await retry(card)).ok, false);
    assert.deepEqual(read(), frozen);
    scope.grants.set(scope.target, 'scope');
    if (feedback) hook = priorRelease(context, undefined, true);
    const pair = await Promise.all([retry(card), retry(card)]);
    assert.equal(pair.filter(row => row.ok).length, 1, JSON.stringify(pair));
    if (feedback) {
      hook.mock.restore();
      return feedback.check(context);
    }
    const ready = await waitFor(row => row.approval?.kind === 'delivery');
    const latest = read();
    const next = latest.jobs.at(-1);
    const choices = latest.decisions.filter(row => row.verifierReceiptRetry);
    assert.equal(choices.length, 1);
    const link = choices[0].verifierReceiptRetry;
    assert.equal(link.jobId, old.id);
    assert.equal(link.seal, old.exploration.seal);
    assert.equal(link.replacementId, next.id);
    assert.equal(next.receiptSourceId, old.id);
    assert.equal(next.reviewDeadline, 0);
    assert.equal(next.receiptRule, 1);
    assert.deepEqual(latest.jobs.at(-2), { ...old, status: 'done', receiptReplacementId: next.id });
    if (linked) assert.deepEqual(latest.jobs.at(-3), frozen.jobs.at(-2));
    assert.equal(next.exploration.teams.length, 1);
    assert.deepEqual(next.exploration.teams[0].packages.map(p => p.id), context.sample.evidence.map(e => e.id));
    assert.deepEqual(latest.verification.rows.map(row => row.status), Array(27).fill('pass'));
    assert.equal((await retry(card)).ok, false);
    const receipt = await publish(context, ready);
    t.diagnostic(JSON.stringify({ linked, attempts, denied, prior: frozen.jobs.filter(j => j.kind === 'verification')
      .map(j => ({ id: j.id, attempt: j.attempt, seal: j.exploration.seal, bytes: j.exploration.budgets['AC-1'].bytes,
        first: j.verifierReviewRetry?.previous.budgets['AC-1'].bytes })), failures: old.failures, link,
      saved: group.rows.map(r => [r.id, r.status]), pending: group.pending[0], turns: group.turns.map(r => !!r.closed),
      calls: group.calls.map(r => [r.category, r.delivered]), decisions: pair.map(r => r.ok), fresh: trace.items.map(row => [row.id,row.status]),
      files: Object.keys(context.sample.files), receipt }));
    return true;
  }
  return exercise(t, 'receipt-renewal', {
    ...(linked ? originalCard(false, check) : { newOrder: true, check, count: 26,
      configure(_ports, _trace, ctx) { hook = priorRelease({ t, ...ctx }); } }),
    expectedStop: e => e instanceof VerifierHostError || e instanceof DirectRoleRunError, review, prepare: feedback?.prepare,
  });
}

import { candidateProofs } from '../../app/desktop/direct-delivery-verification.ts';
import { sessionEvidence } from '../../app/desktop/direct-delivery-session-evidence.ts';

const driver = 'test/selftest.py';
const harness = 'test/TestHarness.cs';
const suite = 'test/CompassChecks.cs';
const logic = 'core/Compass.cs';
const pythonModules = ['core/scale.py', 'core/offset.py'];
const compiledModules = [logic, 'core/Route.cs', 'core/Factory.cs', 'core/IRoute.cs'];
const checks = [
  ['default', 'none', 'north', 'v.Submit(0); v.Step(1);'],
  ['direction', 'east', 'east', 'v.Submit(1); v.Step(1);'],
  ['release', 'release', 'north', 'v.Submit(1); v.Submit(0); v.Step(1);'],
  ['cooldown', 'east twice', 'east:north', 'v.Submit(1); v.Step(1); v.Submit(0); v.Step(1); string held = v.Read(); v.Step(1); return held + ":" + v.Read();'],
];

function program(allCs) {
  const source = {
    [logic]: [
      'class Compass { int requested, rest; string heading;',
      ' public void Submit(int input) { requested = input; }',
      ' public void Step(int action) { switch (action) { case 1: this.TryMove(); break; } }',
      ' void TryMove() { if (rest > 0) { rest--; return; }',
      '   heading = requested == 0 ? "north" : "east"; rest = 1; }',
      ' public string Read() { return heading; } }',
    ].join('\n'),
    'core/Route.cs': [
      'class Route : IRoute { Compass engine;',
      ' public Route(int seed) : this(seed, false) {}',
      ' public Route(int seed, bool verbose) { this.engine = new Compass(); }',
      ' public void Submit(int arg) { this.engine.Submit(arg); }',
      ' public void Step(int action) { this.engine.Step(action); }',
      ' public string Read() { return this.engine.Read(); } }',
    ].join('\n'),
    'core/Factory.cs': 'class Factory { public static IRoute Open(int seed) { return new Route(seed); } public static IRoute Open() { return new Route(0); } }',
    'core/IRoute.cs': 'interface IRoute { void Step(int action); void Submit(int value); string Read(); }',
    ...Object.fromEntries(['Map', 'Mark', 'Log', 'Panel', ...(allCs ? ['Star', 'Track'] : [])]
      .map(name => ['core/' + name + '.cs', 'class ' + name + ' { public int Size() { return 1; } }'])),
  };
  const cases = {
    [harness]: [
      'using System; using System.IO; using System.Security.Cryptography;',
      'class TestRunner { static int n = 11;',
      ' static bool Probe(string expected, Func<string> actual) {',
      '   string value = actual(); string observed = value == null ? string.Empty : value;',
      '   string wanted = expected == null ? string.Empty : expected;',
      '   return string.Equals(wanted, observed, StringComparison.Ordinal); }',
      ' public static void Case(string id, string source, string input, string expected, Func<string> actual) {',
      '   if (!Probe(expected, actual)) throw new Exception(id);',
      '   string checksum = BitConverter.ToString(SHA256.Create().ComputeHash(File.ReadAllBytes(source.Split((char)58)[0]))).Replace("-", "").ToLowerInvariant();',
      '   Console.WriteLine("[{0}] PASS | id={1} | source={2} | input={3} | expected={4} | actual={5} | testSha={6} | sourceSha={7}", ++n, id, source, input, expected, actual(), Environment.GetEnvironmentVariable("TEST_SHA"), checksum);',
      ' } }',
    ].join('\n'),
    'test/Health.cs': 'class Health { public bool Check() { return true; } }',
    [suite]: [
      'namespace Navigation { class CompassChecks {',
      ' static IRoute NewRoute(int seed) { IRoute route = Factory.Open(seed); return route; }',
      ' public static int Run() { CheckCourse(); return 0; }',
      ' static void CheckCourse() {',
      ...checks.map(([label, input, expected, code], n) =>
        ' TestRunner.Case("course-ac' + (n+1) + '-' + label + '", "' + suite + ':' + (4+n) + '", "' + input + '", "' + expected
        + '", () => { IRoute v = NewRoute(11); ' + code + (code.includes('return') ? '' : ' return v.Read();') + ' });'),
      ' } } }',
    ].join('\n'),
    ...Object.fromEntries(['Map', 'Log', 'Panel'].map(name => ['test/' + name + 'Checks.cs',
      'namespace Navigation { class ' + name + 'Checks { public static int Run() { return new ' + name + '().Size() - 1; } } }'])),
  };
  const py = [
    'import argparse, hashlib, os, pathlib, subprocess, sys, tempfile',
    'sys.dont_write_bytecode = True',
    ...(allCs ? [] : ['sys.path.insert(0, os.path.abspath("core"))',
    'import scale',
    'import offset',
    'scaled = scale.convert(7)',
    'assert scaled == 21',
    'final = offset.change(scaled)',
    'assert final == 23']),
    'from pathlib import Path',
    ...Object.keys(source).map((path,i) => 'SOURCE_' + i + ' = "' + path + '"'),
    'ALL_SRC = [' + Object.keys(source).map((_,i) => 'SOURCE_' + i).join(', ') + ']',
    'HARNESS_FILES = ["test/TestHarness.cs", "test/Health.cs"]',
    'CHECKS = "' + suite + '"',
    'GROUPS = {"full": {"src":list(ALL_SRC), "tests":list(HARNESS_FILES) + [CHECKS, "test/MapChecks.cs", "test/LogChecks.cs", "test/PanelChecks.cs"],',
    ' "entries":[("route", "Navigation.CompassChecks"), ("map", "Navigation.MapChecks"), ("log", "Navigation.LogChecks"), ("panel", "Navigation.PanelChecks")]}}',
    'def generate_entry_source(entries):',
    '    lines = ["class Entry { static int Main() { int rc=0;"]',
    '    for index, (label, type_name) in enumerate(entries):',
    '        lines.append("int run" + str(index) + " = " + type_name + ".Run();")',
    '        lines.append("if (run" + str(index) + " != 0) rc = 1;")',
    '    return "\\r\\n".join(lines + ["return rc; }}"])',
    'def run_process(args, env=None):',
    '    child = subprocess.run(args, env=env, capture_output=True)',
    '    if child.returncode: print(ascii(child.stdout + child.stderr), file=sys.stderr)',
    '    child.check_returncode()',
    '    return child.stdout.decode("utf8").splitlines()',
    'def compile_together(entry_path, source_paths, exe_path):',
    '    csc = r"C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe"',
    '    run_process([csc, "/nologo", "/main:Entry", "/out:" + exe_path, str(entry_path)] + [str(Path(p)) for p in source_paths])',
    'def execute(config):',
    '    src_files = list(config["src"])',
    '    test_files = list(config["tests"])',
    '    entries = config["entries"]',
    '    env = dict(os.environ, TEST_SHA=hashlib.sha256(b"".join(p.encode()+b"\\0"+Path(p).read_bytes()+b"\\0" for p in test_files)).hexdigest())',
    '    with tempfile.TemporaryDirectory() as root:',
    '        entry_path = Path(root) / "SelfTestEntry.cs"',
    '        exe_path = str(Path(root) / "Navigation.exe")',
    '        entry_path.write_text(generate_entry_source(entries), encoding="utf8")',
    '        source_paths = list(src_files)',
    '        source_paths.extend(test_files)',
    '        compile_together(entry_path, source_paths, exe_path)',
    '        results = run_process([exe_path], env=env)',
    '        assert len(results) == 4',
    allCs ? '        lines = results' : '        lines = results + ["core/scale.py scaled=" + str(scaled), "core/offset.py final=" + str(final)]',
    '        report = "\\n".join(lines) + "\\n"',
    '        sys.stdout.buffer.write(report.ljust(66870, ".").encode())',
    'parser = argparse.ArgumentParser()',
    'parser.add_argument("--group", default="full")',
    'args = parser.parse_args()',
    'execute(GROUPS[args.group])',
  ].join('\n');
  const extra = allCs ? {} : { [pythonModules[0]]: 'def convert(x):\n    return x * 3', [pythonModules[1]]: 'def change(x):\n    return x + 2' };
  const files = { ...source, ...cases, ...extra, [driver]: py };
  return { files, paths: Object.keys({ ...source, ...extra }), testSha: sha(Object.entries(cases).map(([path,text]) => path+'\0'+text+'\0').join('')) };
}


export async function compiled(t, allCs = false) {
  const modules = allCs ? compiledModules : pythonModules;
  const { files, paths, testSha } = program(allCs);
  const support = Object.keys(files).filter(p => !paths.includes(p));
  const runs = [];
  const scripts = [files[driver] + '\n# first local run', files[driver]];
  const objective = 'joint/v1 ' + JSON.stringify({ criterionId: 'AC-19', workItemId: 'integration', entry: driver,
    modules: modules.map(path => ({ path })) });
  const acceptance = [...checks.map(([name]) => name), allCs ? 'route dispatch and compass' : 'combined scale and shift'].map((name, i) => ({
    id: i === 4 ? 'AC-19' : 'AC-' + (i+1), behavior: 'Verify ' + name + ' on stdout.', scope: 'self-test',
    capability: 'module-shell', source: 'task-command', evidence: ['command-receipt'], workItemId: i === 4 ? 'integration' : 'motion',
  }));
  acceptance.push({ id: 'AC-20', scope: 'verification', behavior: 'Inspect the compass heading assignment.',
    capability: 'module-inspection', source: 'candidate-file', evidence: ['file'], paths: [logic] });
  const saved = [];
  const versions = [];
  return exercise(t, 'compiled', {
    newOrder: true,
    prepare(sample) {
      Object.assign(sample, { files, objective });
      Object.assign(sample.plan, { objectives: [objective], acceptance,
        roles: [{ id: 'pilot', duty: 'Implement navigation', writePaths: paths },
          { id: 'tester', duty: 'Check integrated motion', writePaths: support }],
        workItems: [{ id: 'motion', roleId: 'pilot', paths, dependsOn: [] },
          { id: 'integration', roleId: 'tester', paths: support, dependsOn: ['motion'] }] });
    },
    assign(input) {
      const tasks = JSON.parse(input.prompt.split('\n').find(line => line.startsWith('[{"id":')));
      return JSON.stringify({ assignments: tasks.map(({ id }) => ({ itemId: id, instructions: 'Complete assigned paths.' })) });
    },
    approveCommand(prompt, metadata, trace) {
      assert.equal(prompt.command, 'python ' + driver);
      assert.equal(prompt.cwd, metadata.directWorkerRoot);
      const script = prompt.approvalContext.scripts.find(row => row.path === driver);
      assert.equal(script.content, scripts[trace.approvals.length]);
      assert.equal(script.sha256, sha(script.content));
      trace.approvals.push({ command: prompt.command, sha256: script.sha256 });
      return { outcome: 'allow', operatorId: 'isolated-test' };
    },
    async worker(input, sample, trace) {
      const calls = [];
      const write = (path, content) => calls.push({ name: 'write_file', args: { path, content }, toolCallId: randomUUID() });
      for (const path of input.worker.paths) if (path !== driver) write(path, files[path]);
      if (input.worker.paths.includes(driver)) for (const script of scripts) {
        write(driver, script);
        calls.push({ name: 'run_shell', args: { command: 'python ' + driver }, toolCallId: randomUUID() });
      }
      trace.workers.push({ role: input.roleId, paths: input.worker.paths });
      const session = await openDirectDeliveryWorkerSession({ roleId: input.roleId, project: input.project,
        runtime: 'demo', scope: input.worker, shellOperatorChannel: input.shellOperatorChannel, onSelfTest: async facts => {
          await input.onSelfTest(facts);
          runs.push(facts);
          t.diagnostic(JSON.stringify({ tool: facts.toolCallId, exit: facts.outcome.exitCode, started: facts.process.started,
            transport: facts.process.transport?.argv, audit: facts.strictAudit, length: facts.output.stdout.length,
            stdout: facts.output.stdout.slice(0, 1500), stderr: facts.output.stderr.slice(0, 3200) }));
        } }, { providerFactories: { demo: options => createDemoRuntimeAdapter(options, calls) } });
      try { await session.prompt(input.prompt, { onTurnStarted: input.onStart }); }
      finally { await session.dispose(); }
      return JSON.stringify({ summary: 'Completed navigation task.', evidence: [] });
    },
    async review({ input, read }) {
      const task = read();
      const jobs = task.jobs.filter(row => row.kind === 'worker');
      assert.equal(jobs.length, 2);
      assert.equal(jobs[0].tests?.length ?? 0, 0);
      const pair = jobs[1].tests;
      assert.equal(pair.length, 2);
      for (const [i, run] of pair.entries()) {
        assert.equal(run.inputs.length, 17);
        assert.equal(run.output.stdout.length, 66870);
        assert.equal(run.output.stdoutTruncated, false);
        assert.equal(run.outcome.exitCode, 0);
        assert.equal(run.strictAudit.status, 'passed');
        assert.deepEqual(run.joint.criterionIds, ['AC-19']);
        assert.deepEqual(run.joint.sources, []);
        const mismatches = run.inputs.filter(row => row.sha256 !== sha(files[row.path])).map(row => row.path);
        assert.deepEqual(mismatches, i ? [] : [driver]);
        assert.equal(run.toolCallId, runs[i].toolCallId);
        if (versions.length < 2) versions.push({ digest: sha(JSON.stringify(run)), inputs: run.inputs, mismatch: mismatches,
          output: sha(run.output.stdout), length: run.output.stdout.length, joint: run.joint, call: run.toolCallId });
      }
      const actual = pair[1];
      let prompt = input.prompt;
      while (prompt) {
        const packet = packetOf(prompt);
        const n = saved.length;
        assert.equal(packet.id, acceptance[n].id);
        assert.deepEqual(packet.conditions.missing, []);
        const ask = await signed(input, prompt);
        const { entries } = await ask('verify_list', { id: 'index' });
        if (n === 5) {
          const body = await ask('verify_read', { id: entries.find(row => row.path === logic).id });
          assert.match(body.text, /heading = requested/);
          const refs = [{ id: body.ref, use: 'evidence', line: 5, end: 5 }];
          const answer = await ask('verify_submit', { status: 'pass', refs, detail: 'Verified heading assignment.' });
          assert.equal(answer.accepted, packet.id);
          saved.push({ id: packet.id, refs });
          prompt = await input.verifierReview.settled();
          continue;
        }
        const matching = entries.filter(row => row.source === 'execution' && row.issuer.status === 'passed');
        assert.equal(matching.length, 1);
        const receipt = matching[0];
        assert.equal(receipt.sha256, receiptDigest(actual));
        assert.equal(receipt.issuer.itemId, 'integration');
        assert.equal(receipt.issuer.roleId, 'tester');
        const pages = new Map();
        const cite = async (name, use, line, end = line) => {
          if (!pages.has(name)) {
            const id = entries.find(row => row.path === name)?.id;
            assert.ok(id, name);
            const page = await ask('verify_read', { id });
            assert.equal(page.text.trim(), files[name].trim());
            pages.set(name, page.ref);
          }
          return { id: pages.get(name), use, line, end };
        };
        const stdout = await ask('verify_receipt', { id: receipt.id, channel: 'stdout' });
        assert.ok(stdout.next);
        assert.equal(stdout.sha256, sha(actual.output.stdout));
        const result = line => ({ id: stdout.ref, use: 'result', line, end: line });
        const refs = [];
        if (n < 4) {
          const [label, value, expected] = checks[n];
          const row = '[' + (12+n) + '] PASS | id=course-ac' + (n+1) + '-' + label + ' | source=' + suite + ':' + (4+n)
            + ' | input=' + value + ' | expected=' + expected + ' | actual=' + expected + ' | testSha=' + testSha + ' | sourceSha=' + sha(files[suite]);
          assert.equal(stdout.text.split('\n')[n], row);
          refs.push(await cite(logic, 'implementation', 5), await cite(suite, 'call', n+5),
            await cite(harness, 'assertion', 6), result(n+1));
          if (!n) {
            await ask('verify_submit', { status: 'pass', refs: [...refs.slice(0,-1),result(2)], detail: 'Other case.' }, true, false);
            const rest = await ask('verify_receipt', stdout.next);
            assert.equal(sha(stdout.text + rest.text), stdout.sha256);
          }
        } else if (allCs) {
          for (const [index, name] of modules.entries()) {
            const hit = await ask('verify_search', { id: entries.find(row => row.path === name).id,
              query: ['heading = requested', 'this.engine.Step(action)', 'new Route(seed)', 'void Step(int action)'][index] });
            assert.equal(hit.hits.length, 1);
            refs.push(await cite(name, 'implementation', index < 2 ? 5 : 1),
              await cite(suite, 'call', 5), await cite(harness, 'assertion', 6), result(1));
          }
          await ask('verify_submit', { status: 'pass', refs: refs.slice(0, -4), detail: 'Incomplete coverage.' }, true, false);
        } else {
          for (const [index, name] of modules.entries()) {
            const call = 6 + 2 * index;
            refs.push(await cite(name, 'implementation', 2), await cite(driver, 'call', call),
              await cite(driver, 'assertion', call+1), result(5+index));
          }
        }
        const answer = await ask('verify_submit', { status: 'pass', refs, detail: 'Verified call, expected value and original stdout.' });
        assert.equal(answer.accepted, packet.id);
        saved.push({ id: packet.id, refs, receipt: receipt.sha256 });
        prompt = await input.verifierReview.settled();
      }
      return '';
    },
    async check(context) {
      const ready = await context.waitFor(row => row.approval?.kind === 'delivery');
      assert.equal(context.trace.approvals.length, 2);
      assert.equal(runs.length, 2);
      assert.equal(saved.length, 6);
      const current = context.read();
      const checked = current.integrated.snapshot.files.map(row => ({ ...row, text: files[row.path] }));
      const proofs = value => candidateProofs(value, value.integrated.snapshot, checked, 'verified-file-port-readback', undefined, 3, 1);
      const verified = proofs(current);
      assert.deepEqual(verified[0].retestPaths, []);
      const reverse = structuredClone(current);
      for (const run of reverse.jobs.find(j => j.itemId === 'integration' && j.kind === 'worker').tests) delete run.joint;
      const plain = proofs(reverse);
      assert.ok(plain[4].missing.length);
      assert.equal(plain[4].proofs.length, 0);
      assert.equal(plain[0].proofs.length, 1);
      const audit = current.jobs.findLast(job => job.kind === 'verification').exploration.teams[0];
      const visible = async (hide) => sessionEvidence(current, {
        project: current.jobs.find(job => job.kind === 'worker').binding,
        candidate: current.integrated.snapshot,
        checked: checked.map(({ text, ...row }) => row.path === suite && hide
          ? { ...row, textOmission: 'not-utf8' } : { ...row, text }),
        dependencyInstalls: [], artifactEvidence: {}, withArtifacts: rows => rows,
      }, { readCandidate: async () => assert.fail('unexpected extra read') },
      { sources: [], evidence: [], current: () => true, accepts: () => false }, () => true, true, 1);
      const complete = await visible(false);
      const hidden = await visible(true);
      assert.notEqual(hidden.fingerprint, complete.fingerprint);
      const meta = hidden.entries.find(row => row.path === suite);
      assert.equal(meta.readable, false);
      assert.equal(meta.id, undefined);
      const { binding } = audit;
      const packet = hidden.packageFor('AC-1', binding, 0, 'limited').packet;
      assert.ok(!packet.excerpts.some(row => row.path === suite));
      assert.equal(packet.conditions.missing.length, 0);
      const id = complete.entries.find(row => row.path === suite).id;
      const limited = (tool, args, pages) => hidden.prepare({ phase: 'request', binding, tool,
        requestId: randomUUID(), callId: randomUUID(), args: { ...args, items: ['AC-1'] } }, pages, 'limited', 'turn');
      const index = limited('verify_list', { id: 'index' }, []);
      assert.ok(JSON.parse(index.message).entries.some(row => row.path === suite && !row.readable));
      assert.throws(() => limited('verify_read', { id }, [index.page]));
      assert.throws(() => limited('verify_search', { id, query: 'NewRoute' }, [index.page]));
      assert.throws(() => hidden.report(audit.submissions, audit.delivered, 'Checked', true));
      t.diagnostic(JSON.stringify({ body: suite, original: complete.fingerprint, restricted: hidden.fingerprint,
        metadataOnly: true, search: 'denied', read: 'denied', replay: 'denied' }));
      const receipt = await publish(context, ready);
      t.diagnostic(JSON.stringify({ versions, modules, saved, approvals: context.trace.approvals,
        fingerprints: verified.map(row => row.fingerprint), unbound: plain[4].missing, receipt }));
      return true;
    },
  });
}
