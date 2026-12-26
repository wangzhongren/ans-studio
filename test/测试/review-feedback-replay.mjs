import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { VerifierHostError } from '../../app/desktop/direct-delivery-roles.ts';
import { DirectDeliveryService } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { verifierCallPayload } from '../../src/common/runtime-core/verifier-session.ts';
import { verifierArgumentFeedback } from '../../src/common/runtime-core/verifier-feedback.ts';
import messages from '../../app/desktop/direct-delivery-session.json' with { type: 'json' };
import { exercise, judge } from './evidence-review-replay.mjs';
import { priorRelease } from './review-ack-replay.mjs';
import { publish, renewal } from './review-receipts-replay.mjs';

const sha = raw => createHash('sha256').update(raw).digest('hex');
const first = 'AC-1';
const expected = { calls: 30, lookups: 29, stalled: 4, bytes: 170522 };

function prepare(sample, linked) {
  sample.files['exercise.cjs'] += '\n' + 'assert.equal(rate(1), 3)\n'.repeat(80)
    + "for(let i=0;i<100;i++) console.log('balance test',i,rate(i))";
  sample.files['rate.cjs'] = [
    ...Array(85).fill('// source'), sample.files['rate.cjs'], ...Array(86).fill('// source'),
    ...Array(20).fill('//' + 'x'.repeat(6100)), '//' + 'y'.repeat(30000),
  ].join('\n');
  if (linked) {
    sample.files['exercise.cjs'] = "for(let i=0;i<85;i++) console.log('initial',i)\n" + sample.files['exercise.cjs'];
    sample.files['rate.cjs'] = [
      ...Array(719).fill('// source'), 'module.exports = x => x * 3', ...Array(110).fill('// source'),
      ...Array(17).fill('//' + 'x'.repeat(6800)), '//' + 'y'.repeat(44000),
    ].join('\n');
  }
  for (const row of sample.evidence) for (const file of row.files) {
    if (file.path === 'rate.cjs') file.line = file.end = linked ? 720 : 86;
    else if (linked) file.line = file.end = file.line + 1;
  }
}

export async function feedbackCase(t, mode, recover) {
  const delegated = mode === 'delegated' || !!recover;
  const linked = delegated || mode === 'linked';
  const native = mode === 'native';
  let hook, firstRefs, original, feedback;
  const attempts = [];
  async function review({ input, read, sample }) {
    const { binding, settled, exchange } = input.verifierReview;
    const current = () => read().jobs.at(-1).exploration.teams[0];
    const budget = () => current().budgets[first];
    const legacy = binding.attempt === 1 && !native;
    assert.equal(binding.feedbackRule, legacy ? undefined : 1);
    assert.equal(binding.receiptRule, 1);
    assert.match(binding.jobId, native ? /^feedback-/ : /^receipt-/);
    attempts.push([binding.jobId, binding.attempt]);
    let prompt = input.prompt;
    while (prompt) {
      const turnId = randomUUID();
      const send = event => exchange({ ...event, sourceTurnId: turnId, binding }, turnId);
      input.onStart({ turnId, roleId: input.roleId, runtime: input.runtime });
      const { packet } = JSON.parse(prompt.split('\n').at(-1));
      await send({ phase: 'prompt', promptDigest: sha(prompt) });
      const { id, ...args } = judge(packet, sample);
      const call = (tool, args) => ({ tool, args, requestId: randomUUID(), callId: randomUUID() });
      async function submit(event) {
        const reply = await send({ ...event, phase: 'request' });
        assert.ok(reply.ok, reply.message.slice(0, 400));
        assert.equal(JSON.parse(reply.message).accepted, id);
        const before = current();
        assert.equal(before.rows.at(-1).id, id);
        assert.ok(!before.turns.at(-1).closed && !before.calls.at(-1).delivered);
        await send({ ...event, phase: 'delivered' });
        prompt = await settled();
        assert.ok(current().turns.at(-1).closed && current().calls.at(-1).delivered);
      }
      if (id !== first) {
        await submit(call('verify_submit', args));
        continue;
      }
      const requests = [];
      async function query(tool, args) {
        const event = call(tool, args);
        const reply = await send({ ...event, phase: 'request' });
        assert.ok(reply.ok, reply.message.slice(0, 380));
        await send({ ...event, phase: 'delivered' });
        requests.push([tool, args.line, args.end, Buffer.byteLength(reply.message)]);
        return JSON.parse(reply.message);
      }
      const file = use => packet.excerpts.find(row => row.use === use).id;
      const body = (line, end, offset) => query('verify_read', { id: file('implementation'), line, end,
        ...(offset && { offset }) });
      async function repeats() {
        await query('verify_read', { id: file('assertion'), line: 43, end: 150 });
        for (const [line, end] of [[85,91],[35,62]])
          await query('verify_receipt', { id: file('result'), channel: 'stdout', line, end });
      }
      let page;
      const receipt = (line,end) => query('verify_receipt', { id: file('result'), channel: 'stdout', line, end });
      if (linked && legacy || native) {
        firstRefs = packet.refs;
        await query('verify_list', { id: 'index' });
        // Controlled malformed invocation and unknown grant. The legacy journal did not retain the arguments.
        const early = JSON.stringify(verifierArgumentFeedback('verify_read', 'invalid-arguments',
          { code: 'invalid_type', path: ['id'] }));
        await send({ phase: 'rejected', category: 'lookup', code: 'invalid-arguments', callId: randomUUID(),
          ...(native && { feedback: early, feedbackDigest: sha(early), feedbackBytes: Buffer.byteLength(early),
            argumentDigest: sha(verifierCallPayload('verify_read', {})) }) });
        requests.push(['invalid-arguments', null, null, current().calls.at(-1).bytes]);
        const unknown = await send({ ...call('verify_read', { id: 'unissued' }), phase: 'request' });
        assert.ok(!unknown.ok);
        const copy = messages[current().locale];
        assert.equal(JSON.parse(unknown.message).reason, copy.readFailed);
        requests.push(['readFailed', null, null, Buffer.byteLength(unknown.message)]);
        page = await receipt(81, 172);
        assert.match(page.text.split('\n')[5], /rate.cjs 1 3 97/);
        await query('verify_read', { id: file('assertion'), line: 43, end: 150 });
        await receipt(35,62);
        for (let n = 831; n <= 847; n++) await body(n, n);
        const pageSize = (line,end,text) => Buffer.byteLength(JSON.stringify({ ...page, line, end, text }));
        const stdout = read().jobs.find(j => j.kind === 'worker').tests[0].output.stdout.split('\n');
        const outputBytes = (line,end) => pageSize(line,end,stdout.slice(line-1,end).join('\n'));
        const fileHeader = requests.at(-1)[3] - 6802;
        const nextPage = fileHeader + Buffer.byteLength(JSON.stringify(
          sample.files['rate.cjs'].split('\n').slice(719,830).join('\n'))) - 2;
        const legacyReply = JSON.stringify({ id, reason: 'Invalid reference or range. Read the authorized page again.',
          action: copy.reviewNext });
        const remaining = expected.bytes - budget().bytes - nextPage - outputBytes(172,210) - requests[4][3]
          - outputBytes(85,91) - requests[5][3] - Buffer.byteLength(legacyReply);
        const offset = 44002 + fileHeader + 4 - remaining;
        assert.ok(offset >= 10000 && offset < 44002, String(offset));
        await body(848, 848, offset);
        assert.equal((await receipt(172,210)).sha256, page.sha256);
        t.mock.timers.tick(278079);
        await body(720,830);
      } else if (binding.attempt === 1) {
        firstRefs = packet.refs;
        await query('verify_list', { id: 'index' });
        await repeats();
        for (let n = 173; n <= 192; n++) await body(n, n);
        // Reserve measured wire overhead for the closing reads and the generic legacy rejection.
        const legacyReply = JSON.stringify({ id, reason: 'Invalid reference or range. Read the authorized page again.',
          action: messages[current().locale].reviewNext });
        const overhead = requests.at(-1)[3] - 6102;
        const lines = sample.files['rate.cjs'].split('\n').slice(80, 172).join('\n');
        const nextPage = overhead - 1 + Buffer.byteLength(JSON.stringify(lines)) - 2;
        const reserve = nextPage + requests.slice(1, 4).reduce((n, r) => n + r[3], 0) + Buffer.byteLength(legacyReply);
        const remaining = expected.bytes - budget().bytes - reserve;
        await body(193, 193, 30002 + overhead + 3 - remaining);
        t.mock.timers.tick(1234);
      } else {
        assert.equal(packet.progress.saved, 0);
        assert.notDeepEqual(firstRefs, packet.refs);
        assert.deepEqual(budget(), { ...expected, bytes: expected.bytes + Buffer.byteLength(prompt) });
        assert.equal(current().startedAt, current().progressAt);
        assert.ok(current().startedAt > original.progressAt + 600000);
        t.mock.timers.tick(1234);
      }
      page ??= linked ? await receipt(81,172) : await body(81, 172);
      assert.deepEqual([page.line, page.end], [81, 172]);
      if (binding.attempt === 1) {
        assert.equal(current().progressAt, Date.now());
        assert.equal(budget().stalled, 0);
        await repeats();
        assert.equal(budget().stalled, 3);
      } else {
        assert.equal(current().progressAt, current().startedAt);
        assert.equal(budget().stalled, 5);
      }
      t.mock.timers.tick(134999);
      const use = linked || native ? 'result' : 'implementation';
      const direct = packet.refs.filter(ref => ref.use !== use);
      const refs = end => [direct[0], { id: page.ref, use, line: 86, end,
        ...((linked || native) && { length: page.text.split('\n')[5].length }) }, ...direct.slice(1)];
      const bad = call('verify_submit', { ...args, refs: refs(173) });
      const before = current();
      if (legacy) t.diagnostic(JSON.stringify({ mode, requests, elapsed: Date.now() - before.progressAt }));
      const reply = await send({ ...bad, phase: 'request' });
      assert.ok(!legacy && !reply.ok);
      assert.equal(JSON.parse(reply.message).field, 'refs[1].end');
      assert.match(reply.message, /86–172/);
      feedback = reply.message;
      const after = current();
      assert.deepEqual(after.rows, []);
      assert.deepEqual(after.delivered, before.delivered);
      assert.equal(after.pending[0], first);
      assert.equal(after.progressAt, before.progressAt);
      assert.equal(after.budgets[first].stalled, before.budgets[first].stalled + 1);
      assert.equal(after.calls.at(-1).feedbackDigest, sha(reply.message));
      assert.equal(after.calls.at(-1).bytes, Buffer.byteLength(reply.message));
      assert.deepEqual(await send({ ...bad, phase: 'request' }), reply);
      assert.deepEqual(current(), after);
      if (!native) {
        const old = call('verify_submit', { ...args, refs: firstRefs });
        const stale = await send({ ...old, phase: 'request' });
        assert.ok(!stale.ok);
        assert.equal(JSON.parse(stale.message).field, 'refs[0].id');
      }
      t.diagnostic(JSON.stringify({ mode, requests, feedback, first: budget() }));
      await submit(call('verify_submit', { ...args, refs: refs(172) }));
    }
    return '';
  }
  async function check(context) {
    const { waitFor, read, ports, current, reopen, projectRoot, scope, ledger } = context;
    if (!native) {
      const issue = await waitFor(view => view.approval?.kind === 'issue');
      hook?.mock.restore();
      await current().close();
      const frozen = read();
      const job = frozen.jobs.at(-1);
      assert.ok(job.exploration, JSON.stringify(issue.approval));
      original = job.exploration.teams[0];
      const last = original.calls.at(-1);
      t.diagnostic(JSON.stringify({ mode, budget: original.budgets[first], reason: last?.message,
        packs: original.packages.map(p => p.bytes), charges: original.calls.map(c => c.bytes), stop: original.stop }));
      assert.deepEqual(original.budgets[first], expected);
      assert.equal(original.stop, 'budget');
      assert.ok(DirectDeliveryService.verifierFeedbackCandidate(frozen, job));
      assert.equal(Date.parse(job.failures[0].at) - original.progressAt, 134999);
      assert.deepEqual([original.rows.length, original.pending.length, original.pending[0]], [0,27,first]);
      assert.ok(!original.turns.at(-1).closed && last.category === 'submit' && last.ok === false);
      assert.equal(sha(last.message), last.result);
      assert.equal(last.feedbackDigest, undefined);
      const queries = original.calls.slice(0,29);
      assert.ok(queries.every(c => c.category === 'lookup'));
      assert.equal(queries.filter(c => c.delivered && c.ok).length, linked ? 27 : 29);
      if (linked) {
        assert.equal(queries[1].code, 'invalid-arguments');
        assert.equal(queries[2].ok, false);
        if (original.locale === 'zh-CN') assert.deepEqual([queries[1].bytes, queries[2].bytes, last.bytes], [58,160,156]);
        assert.equal(queries[3].page.sha256, queries[24].page.sha256);
        assert.equal(original.progressAt - original.startedAt, 278079);
      }
      assert.equal(original.calls.reduce((n,c) => n + c.bytes, original.packages[0].bytes), expected.bytes);
      assert.ok(!frozen.receipt && !frozen.verification);
      const prior = frozen.jobs.filter(j => j.kind === 'verification').slice(0,-1);
      assert.deepEqual(prior.map(j => j.attempt), linked ? [2,2] : []);
      if (linked) assert.deepEqual(prior[1].exploration.rows.map(row => row.status), Array(3).fill('missing'));
      t.mock.timers.tick(600001);
      reopen();
      const retry = () => current().decide(projectRoot, issue.id, issue.approval.id, 'retry', '', ports);
      assert.equal((await current().read(projectRoot, ports)).value.approval.recommendedOption, 'retry');
      assert.deepEqual(read(), frozen);
      scope.grants.set(scope.target, 'changed');
      assert.equal((await retry()).ok, false);
      scope.grants.set(scope.target, 'scope');
      assert.deepEqual(read(), frozen);
      const denied = [];
      for (const [name, change] of Object.entries({
        timeout: (task,j) => { j.failures[0].at = new Date(original.progressAt + 600000).toISOString(); },
        lease: (task,j) => { j.lease = 'occupied'; },
        sent: (task,j) => { j.sent = true; },
        competing: task => { task.jobs[0].status = 'active'; },
        candidate: task => { task.integrated.snapshot.id = sha('other'); },
        downgraded: (task,j) => { delete j.receiptRule; },
        unresolved: (task,j) => { delete j.exploration.teams[0].calls.at(-1).ok; },
        unacknowledged: (task,j) => { delete j.exploration.teams[0].calls[0].delivered; },
        counter: (task,j) => { ++j.exploration.teams[0].budgets[first].stalled; },
        clock: (task,j) => { ++j.exploration.teams[0].progressAt; },
        seal: (task,j) => { j.exploration.seal = sha('tamper'); },
        ...(linked && { history: task => { task.jobs.at(-2).exploration.rows.pop(); } }),
      })) {
        const drift = structuredClone(frozen);
        change(drift, drift.jobs.at(-1));
        ledger.update(projectRoot, () => drift);
        assert.equal((await retry()).ok, false, name);
        assert.deepEqual(read(), drift);
        denied.push(name);
      }
      ledger.update(projectRoot, () => frozen);
      const selection = { identity: frozen.identity, projectRoot, canonicalRoot: projectRoot, selectionId: 'fixture',
        selectedAt: 'now', contractScope: scope, decisionAccess: { id: 'grant', active: () => true, currentScope: () => scope } };
      let available = true;
      selection.decisionAccess.active = () => available;
      const status = () => current().externalAiTask({ name: 'ans_get_task_status',
        arguments: { id: frozen.id, idType: 'taskId' } }, selection, 'claude', ports);
      if (recover) {
        await recover({ ...context, frozen, status, selection, denied });
      } else {
        await choose();
      }
      async function choose() {
        const query = () => {
          const result = status();
          assert.ok(result.ok);
          return result.value.decision.options.map(o => o.optionId);
        };
        let dispatches = 0;
        ports.decisionMode = () => ({ enabled: false, revision: 1 });
        ports.decide = async () => { ++dispatches; };
        const disabled = query();
        assert.ok(!disabled.includes('retry'));
        await current().resume(ports);
        await current().close();
        assert.equal(dispatches, 0);
        assert.deepEqual(read(), frozen);
        reopen();
        ports.decisionMode = () => ({ enabled: true, revision: 2 });
        const desktop = await current().read(projectRoot, ports);
        assert.equal(desktop.value.approval.recommendedOption, 'retry');
        let options = query(), polls = 0;
        for (let n = 0; n < 30 && !options.includes('retry'); n++) {
          polls++;
          await new Promise(resolve => setTimeout(resolve, 500));
          options = query();
        }
        t.diagnostic(JSON.stringify({ mode, disabled, options, polls, desktop: desktop.value.approval.recommendedOption }));
        assert.ok(options.includes('retry'), JSON.stringify(options));
        const decisionDigest = status().value.decision.decisionDigest;
        available = false;
        assert.equal(status().ok, false);
        const deniedCall = await current().externalAiDecide({ name: 'ans_decide_task',
          arguments: { taskId: frozen.id, approvalId: issue.approval.id, optionId: 'retry', decisionDigest } },
          selection, 'claude', ports);
        assert.equal(deniedCall.ok, false);
        available = true;
        assert.deepEqual(read(), frozen);
        assert.equal(dispatches, 0);
        t.diagnostic(JSON.stringify({ mode, denied, options, dispatches, revoked: deniedCall.code }));
        let pair = [];
        if (linked && !delegated) {
          pair = await Promise.all([retry(), retry()]);
          assert.equal(pair.filter(r => r.ok).length, 1, JSON.stringify(pair));
        } else {
          ports.decide = async ({ approval, recommendedOption, allowedOptions }) => {
            if (approval.id !== issue.approval.id) return;
            assert.deepEqual(allowedOptions.map(o => o.id), ['retry']);
            assert.equal(recommendedOption, 'retry');
            ++dispatches;
            return { id: 'retry', detail: 'Resume the failed verification.' };
          };
          assert.ok((await current().resume(ports)).ok);
          for (let i = 0; i < 300 && !read().decisions.some(row => row.verifierReviewRetry?.feedbackDigest); i++)
            await new Promise(resolve => setTimeout(resolve, 25));
          assert.equal(dispatches, 1);
        }
        const decision = read().decisions.find(row => row.verifierReviewRetry?.feedbackDigest);
        assert.equal(decision.id, issue.approval.id);
        assert.equal(decision.actor, linked && !delegated ? 'customer' : 'delegated');
        if (linked && !delegated) ports.decisionMode = () => ({ enabled: false, revision: 3 });
        else delete ports.decide;
        assert.equal((await retry()).ok, false);
        const marker = read().jobs.at(-1).verifierReviewRetry;
        assert.equal(marker.feedback.seal, job.exploration.seal);
        assert.deepEqual(marker.previous, job.exploration);
        t.diagnostic(JSON.stringify({ mode, prior: prior.map(j => [j.id,j.attempt,j.exploration.seal]),
          id: job.id, seal: marker.feedback.seal, decisions: pair.map(r => r.ok), actor: decision.actor, dispatches,
          elapsed: Date.parse(job.failures[0].at) - original.progressAt, rows: original.rows.length,
          pending: original.pending.length, missing: prior.at(-1)?.exploration.rows.map(row => row.status) }));
      }
    }
    const ready = await waitFor(view => view.approval?.kind === 'delivery');
    const task = read(), job = task.jobs.at(-1);
    assert.deepEqual(task.verification.rows.map(r => r.status), Array(27).fill('pass'));
    assert.equal(task.decisions.filter(row => row.verifierReviewRetry?.feedbackDigest).length, native ? 0 : 1);
    assert.ok(attempts.every(([id]) => id === job.id));
    if (!native) {
      const previous = job.verifierReviewRetry.previous;
      assert.deepEqual(previous.teams[0], original);
      // The host may rotate the isolated role session while keeping one job attempt.
      assert.equal(task.jobs.filter(row => row.id === job.id).length, 1);
      assert.equal(attempts[0][1], 1);
      assert.ok(attempts.length > 1 && attempts.slice(1).every(([, attempt]) => attempt === 2));
      assert.equal(job.exploration.teams[0].packages[0].id, first);
      assert.equal(job.attempt, 2);
      assert.equal(job.feedbackRule, 1);
      const changed = structuredClone(task);
      const call = changed.jobs.at(-1).exploration.teams[0].calls.find(c => c.feedbackDigest);
      call.message += ' ';
      ledger.update(projectRoot, () => changed);
      const rejected = await current().decide(projectRoot, ready.id, ready.approval.id, 'approve', '', ports);
      assert.equal(rejected.ok, false);
      assert.deepEqual(read(), changed);
      ledger.update(projectRoot, () => task);
    }
    const receipt = await publish(context, ready, delegated);
    t.diagnostic(JSON.stringify({ mode, attempts, feedback, budget: job.exploration.budgets[first],
      rows: task.verification.rows.map(r => r.id), approval: read().decisions.at(-1).actor, receipt }));
    return true;
  }
  if (linked) return renewal(t, true, { prepare: sample => prepare(sample,true), review, check });
  return exercise(t, 'feedback', { count: 26, newOrder: true, check, review,
    prepare(sample) {
      prepare(sample, native);
      // Keep random temporary directory names outside the measured output and any AC labels.
      if (native) sample.files['exercise.cjs'] = sample.files['exercise.cjs'].replaceAll(
        "require.resolve('./rate.cjs')", "require('node:path').basename(require.resolve('./rate.cjs'))");
    },
    expectedStop: e => e instanceof VerifierHostError,
    configure(_ports, _trace, ctx) {
      t.mock.timers.enable({ apis:['Date'], now: Date.now() });
      if (!native) hook = priorRelease({ t, ...ctx }, undefined, true);
    } });
}
