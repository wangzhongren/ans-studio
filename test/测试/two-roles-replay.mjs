import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { exercise } from './evidence-review-replay.mjs';
import { publish } from './review-receipts-replay.mjs';
import { boundReview } from './review-team-replay.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const risk = { payment: false, access: false, migration: false, requested: false, basis: 'Local arithmetic' };

export async function ordinary(t, runtime, scenario) {
  const cross = scenario === 'cross';
  const repair = scenario === 'repair';
  const waive = scenario === 'waive';
  const supplement = scenario === 'supplement' || waive;
  let independent = Object.hasOwn(risk, scenario);
  const roles = [], turns = [];
  return exercise(t, scenario, {
    runtime, twoRoles: true, repair, mcp: runtime === 'codex', review: boundReview,
    prepare({ plan, evidence, files }) {
      if (scenario === 'long') files['rate.cjs'] += '\n' + '// frozen rate input\n'.repeat(1550);
      plan.reviewMode = independent ? 'independent' : 'execution';
      plan.reviewRisk = independent ? { ...risk, [scenario]: true, basis: 'Explicit ' + scenario } : risk;
      if (independent) {
        plan.reviewTeams = [{ id: 'all', duty: 'Review debit tests', criterionIds: plan.acceptance.map(row => row.id) }];
        return;
      }
      Object.assign(plan.acceptance.at(-1), { paths: ['rate.cjs'], behavior: 'Verify exported rate multiplier is three.' });
      Object.assign(evidence.at(-1).files[0], { path: 'rate.cjs' });
      if (cross) {
        plan.roles[0].writePaths = ['rate.cjs'];
        plan.roles.push({ id: 'tester', duty: 'Integration test', writePaths: ['exercise.cjs'] });
        Object.assign(plan.workItems[0], { roleId: 'tester', paths: ['exercise.cjs'], dependsOn: ['rate'] });
        plan.workItems.unshift({ id: 'rate', roleId: 'maker', paths: ['rate.cjs'], dependsOn: [] });
        plan.acceptance[0].workItemId = 'rate';
      }
    },
    assign(input) {
      const tasks = JSON.parse(input.prompt.split('\n').find(line => line.startsWith('[{"id":')));
      return JSON.stringify({ assignments: tasks.map(({ id }) => ({ itemId: id, instructions: 'Complete assigned paths.' })) });
    },
    observe(input) {
      assert.equal(input.runtime, runtime);
      roles.push(input.roleId);
      if (!independent) assert.ok(input.roleId !== 'verifier' && !input.verifierReview && !input.verifier);
    },
    execution({ input, read, trace }) {
      assert.equal(input.roleId, 'convener');
      assert.ok(!input.worker && !input.shellOperatorChannel);
      const { candidate, batch, items, ranges, fingerprint } = JSON.parse(input.prompt.split('\n').at(-1));
      assert.equal(read().integrated.snapshot.id, candidate);
      for (const range of ranges) assert.equal(sha(range.text), range.sha256);
      turns.push({ candidate, batch, fingerprint, ids: items.map(i => i.id), sent: ranges.map(r =>
        [r.id, r.use, r.path, r.line, r.end, r.channel, r.issuer?.jobId, r.sha256]) });
      trace.turns = turns;
      const rows = items.map(({ id, final, previous, missing }) => {
        const refs = [...previous.flatMap(n => n.refs), ...ranges.filter(r => r.criterionId === id
          && (scenario !== 'long' || r.path !== 'rate.cjs' || r.line === 1)).map(r =>
            scenario === 'long' && r.path === 'rate.cjs' ? { path: r.path, use: r.use, line: 1, end: 1 } : r.id)];
        if (supplement && trace.workers.length === 1 && id === 'AC-1') {
          assert.ok(missing.length);
          return { id, status: 'missing', detail: 'Need the approved debit test.', refs: [] };
        }
        if (repair && trace.workers.length === 1) {
          if (id === 'AC-3') return { id, status: 'defect', detail: 'Incorrect multiplier of two.', refs, repairPaths: ['rate.cjs'] };
          return { id, status: 'missing', detail: 'No passing receipt after the assertion failed.', refs: [] };
        }
        return { id, status: final ? 'pass' : 'continue', detail: 'Checked imported rate, output and debit test.', refs };
      });
      if (turns.length === 1) {
        if (scenario === 'omit') rows.pop();
        if (scenario === 'duplicate') rows[1] = rows[0];
        if (scenario === 'forged') rows[0].refs = ['never-sent'];
        if (scenario === 'long') rows[0].refs.push('r999');
      }
      return JSON.stringify({ candidate, rows });
    },
    async check(context) {
      const { read, trace, ports, selection, current, waitFor, sample } = context;
      if (repair || supplement) {
        const issue = await waitFor(row => row.approval?.kind === 'issue');
        assert.deepEqual(issue.verification.rows.map(row => row.status), repair ? ['missing', 'missing', 'defect'] : ['missing', 'pass']);
        assert.match(issue.approval.summary, /执行验收|Execution/);
        t.diagnostic(JSON.stringify({ issue: issue.approval }));
        if (scenario === 'supplement') {
          const options = [];
          ports.decisionMode = () => ({ enabled: true, revision: 1 });
          ports.decide = async ({ allowedOptions }) => {
            options.push(...allowedOptions.map(row => row.id));
            return { id: 'accept-missing' };
          };
          assert.ok((await current().resume(ports)).ok);
          for (let i = 0; i < 250 && !read().approval?.delegation; ++i) await new Promise(resolve => setTimeout(resolve, 20));
          assert.equal(read().approval?.delegation?.reason, 'not-allowed');
          assert.deepEqual(options, ['repair']);
          assert.ok(!read().receipt && !read().acceptedMissing);
          ports.decisionMode = () => ({ enabled: false, revision: 2 });
          delete ports.decide;
          t.diagnostic(JSON.stringify({ delegated: options, rejected: read().approval.delegation.reason }));
        }
        if (waive) {
          const before = read();
          const status = current().externalAiTask({ name: 'ans_get_task_status', arguments: { id: issue.id, idType: 'taskId' } }, selection, runtime, ports);
          assert.ok(status.ok);
          assert.ok(!status.value.decision.options.some(row => row.optionId === 'accept-missing'));
          const reject = await current().externalAiDecide({ name: 'ans_decide_task', arguments: { taskId: issue.id,
            approvalId: issue.approval.id, optionId: 'accept-missing', decisionDigest: status.value.decision.decisionDigest } }, selection, runtime, ports);
          assert.equal(reject.ok, false);
          assert.deepEqual(read(), before);
        }
        const next = await current().decide(context.projectRoot, issue.id, issue.approval.id, waive ? 'accept-missing' : 'repair', '', ports);
        assert.ok(next.ok, next.message);
      }
      const ready = await waitFor(row => row.approval?.kind === 'delivery');
      const task = read();
      const audit = task.jobs.filter(row => row.kind === 'verification');
      const judge = independent ? 'verifier' : 'convener';
      assert.equal(task.flowVersion, 'two-roles');
      assert.equal(ready.verification.judge, judge);
      assert.equal(task.verification.rows.length, sample.plan.acceptance.length);
      if (waive) {
        assert.deepEqual(ready.verification.rows.filter(row => row.acceptedMissing).map(row => row.id), ['AC-1']);
        assert.deepEqual(task.verification.rows.map(row => row.status), ['missing', 'pass']);
      } else assert.ok(task.verification.rows.every(row => row.status === 'pass'));
      if (independent) {
        assert.equal(turns.length, 0);
        assert.equal(trace.starts.length, 1);
        assert.equal(trace.items.length, sample.plan.acceptance.length);
      } else {
        assert.equal(task.contract.value.reviewTeams, undefined);
        assert.equal(task.verification.session, undefined);
        assert.equal(trace.starts.length, 0);
        assert.ok(audit.length && audit.every(job => job.executionRule === 1 && !job.exploration && !job.receiptRule));
      }
      if (['omit','duplicate','forged','long'].includes(scenario)) {
        assert.deepEqual(turns[0], turns[1]);
        assert.equal(audit.at(-1).executionProgress.batches.length, turns.length - 1);
        if (scenario === 'long') assert.ok(turns.length > 3);
      }
      if (supplement && !waive) {
        const job = task.jobs.filter(row => row.kind === 'worker').at(-1);
        assert.ok(job.evidenceOnly && !job.writes?.length);
        assert.equal(job.role, 'maker');
      }
      assert.deepEqual(trace.executions.map(row => row.exit), repair || scenario === 'supplement' ? [1, 0] : waive ? [] : [0]);
      assert.equal(trace.approvals.length, trace.executions.length);
      if (cross) {
        assert.deepEqual(trace.workers, [{ role: 'maker', paths: ['rate.cjs'] }, { role: 'tester', paths: ['exercise.cjs'] }]);
        const issuer = task.jobs.find(job => job.role === 'tester');
        assert.equal(issuer.itemId, 'exercise');
        assert.equal(task.contract.value.acceptance[0].workItemId, 'rate');
        const run = issuer.tests[0];
        assert.equal(run.toolCallId, trace.executions[0].toolCallId);
        assert.equal(run.output.stdout.includes('rate.cjs 1 3 97'), true);
        assert.deepEqual(run.inputs.map(row => row.path).sort(), ['exercise.cjs', 'rate.cjs']);
        const sent = audit[0].executionProgress.batches[0];
        const output = sent.ranges.find(r => r.criterionId === 'AC-1' && r.use === 'result');
        assert.equal(output.sha256, sha(run.output.stdout));
        assert.ok(sent.notes[0].refs.includes(output.id));
        t.diagnostic(JSON.stringify({ issuer: issuer.id, tool: run.toolCallId, inputs: run.inputs, sent }));
      }
      const query = name => {
        const result = current().externalAiTask({ name, arguments: { id: task.id, idType: 'taskId' } }, selection, runtime, ports);
        assert.ok(result.ok, JSON.stringify(result));
        assert.equal(result.value.review.judge, judge);
        assert.equal(result.value.review.judged, sample.plan.acceptance.length);
        return result.value.review;
      };
      const status = query('ans_get_task_status');
      assert.deepEqual(task, read());
      if (cross) {
        const { projectRoot, ledger } = context;
        const rejected = [];
        const test = value => value.jobs.find(job => job.role === 'tester').tests[0];
        for (const [name, mutate] of Object.entries({
          version: v => { delete v.flowVersion; },
          mode: v => { delete v.contract.value.reviewMode; },
          issuer: v => { test(v).toolCallId = 'other'; },
          script: v => { test(v).inputSha256 = sha('changed'); },
          dependency: v => { test(v).inputs.find(row => row.path === 'rate.cjs').sha256 = sha('stale'); },
          output: v => { test(v).output.stdout = 'success'; },
          note: v => { v.jobs.at(-1).executionProgress.batches[0].notes[0].refs = []; },
          judge: v => { v.verification.rows[0].detail = 'forged'; },
        })) {
          const modified = structuredClone(task);
          mutate(modified);
          ledger.update(projectRoot, () => modified);
          const attempt = await current().decide(projectRoot, ready.id, ready.approval.id, 'approve', '', ports);
          assert.equal(attempt.ok, false, name);
          assert.deepEqual(read(), modified);
          for (const path of Object.keys(sample.files)) await assert.rejects(readFile(join(projectRoot, path)), { code: 'ENOENT' });
          rejected.push(name);
          ledger.update(projectRoot, () => task);
        }
        t.diagnostic(JSON.stringify({ rejected }));
      }
      if (scenario === 'refuse') {
        const decide = option => current().decide(context.projectRoot, ready.id, ready.approval.id, option, '', ports);
        assert.ok((await decide('cancel')).ok);
        assert.equal((await decide('approve')).ok, false);
        for (const path of Object.keys(sample.files)) await assert.rejects(readFile(join(context.projectRoot, path)), { code: 'ENOENT' });
        assert.ok(!read().receipt);
        t.diagnostic(JSON.stringify({ scenario, roles, status, receipt: false }));
        return true;
      }
      const receipt = await publish(context, ready);
      const result = query('ans_get_task_result');
      t.diagnostic(JSON.stringify({ scenario, runtime, order: task.id, roles, trace, status, result, receipt }));
      if (scenario === 'payment') {
        const { projectRoot } = context;
        const original = structuredClone(sample.plan);
        for (const flag of ['access', 'requested', 'ordinary']) {
          independent = flag !== 'ordinary';
          const plan = structuredClone(original);
          plan.reviewRisk = independent ? { ...risk, [flag]: true, basis: 'Explicit ' + flag } : risk;
          if (!independent) {
            delete plan.reviewTeams;
            plan.reviewMode = 'execution';
            Object.assign(plan.acceptance.at(-1), { paths: ['rate.cjs'], behavior: 'Verify exported rate multiplier is three.' });
          }
          sample.plan = plan;
          for (const file of Object.keys(sample.files)) await writeFile(join(projectRoot, file), '// earlier version\n');
          const begin = roles.length;
          const start = await current().start({ projectRoot, runtime, requestId: randomUUID(), requirement: sample.objective }, ports);
          assert.ok(start.ok, start.message);
          const reused = await waitFor(row => row.approval?.kind === 'delivery');
          const next = read();
          assert.ok(next.contract.roleReuse);
          assert.equal(next.jobs.find(row => row.kind === 'baseline').status, 'done');
          assert.deepEqual(next.contract.value.reviewRisk, plan.reviewRisk);
          assert.equal(reused.review.mode, plan.reviewMode);
          assert.equal(roles.slice(begin).includes('verifier'), independent);
          assert.equal(reused.verification.judge, independent ? 'verifier' : 'convener');
          const mcp = current().externalAiTask({ name: 'ans_get_task_status',
            arguments: { id: next.id, idType: 'taskId' } }, selection, runtime, ports);
          assert.ok(mcp.ok);
          const { scope, teams, saved, remaining, ...summary } = mcp.value.review;
          if (independent) {
            assert.equal(saved, plan.acceptance.length);
            assert.equal(remaining, 0);
            assert.equal(teams.length, 1);
          } else assert.deepEqual([teams, saved, remaining], [undefined, undefined, undefined]);
          assert.equal(scope.digest, next.contract.digest);
          assert.deepEqual(summary, reused.review);
          assert.deepEqual(scope.criteria, plan.acceptance.map(row => row.id));
          assert.deepEqual(scope.items, plan.workItems.map(({ id, roleId }) => ({ id, roleId })));
          assert.deepEqual(read(), next);
          const decide = await current().decide(projectRoot, reused.id, reused.approval.id, 'approve', '', ports);
          assert.ok(decide.ok, decide.message);
          const done = await waitFor(row => !!row.receipt);
          assert.deepEqual([...done.receipt.files].sort(), Object.keys(sample.files).sort());
          for (const [path, content] of Object.entries(sample.files)) assert.equal(await readFile(join(projectRoot, path), 'utf8'), content);
          t.diagnostic(JSON.stringify({ reuse: flag, order: next.id, roles: roles.slice(begin), review: reused.review, scope,
            stages: next.jobs.map(row => row.kind), receipt: sha(JSON.stringify(done.receipt)) }));
        }
      }
      return true;
    },
  });
}

export function jointOrder(t, scenario) {
  return exercise(t, scenario, {
    twoRoles: true, runtime: 'claude', joint: true, review: boundReview,
    prepare({ plan, objective }) {
      plan.reviewMode = 'independent';
      plan.reviewRisk = { ...risk, requested: !objective.startsWith('joint/v1'), basis: 'Source or joint review' };
      plan.reviewTeams = [{ id: 'all', duty: 'Review all linked items', criterionIds: plan.acceptance.map(row => row.id) }];
    },
    async check({ read, trace, waitFor, current, reopen, ports }) {
      const ready = await waitFor(row => row.approval?.kind === 'delivery');
      const task = read();
      assert.equal(task.flowVersion, 'two-roles');
      assert.equal(ready.verification.judge, 'verifier');
      assert.equal(task.verification.execution, undefined);
      assert.equal(trace.starts.length, 1);
      if (!trace.source) {
        assert.equal(ready.joint, true);
        assert.equal(ready.review.mode, 'independent');
        assert.equal(task.contract.roleReuse, undefined);
        assert.equal(task.contract.value.reviewRisk.requested, false);
        await current().close();
        reopen();
        assert.ok((await current().resume(ports)).ok);
        const resumed = await waitFor(row => row.approval?.kind === 'delivery');
        assert.equal(resumed.approval.id, ready.approval.id);
        assert.equal(resumed.joint, true);
        assert.equal(resumed.verification.judge, 'verifier');
      }
      t.diagnostic(JSON.stringify({ scenario, id: task.id, source: trace.source, joint: ready.joint, review: ready.review }));
    },
  });
}
