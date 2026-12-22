import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { brokenFinding, judge } from './evidence-review-replay.mjs';
import { priorRelease } from './review-ack-replay.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const last = message => JSON.parse(message.split('\n').at(-1));
const specialists = [{ id: 'rate', question: 'Which module owns debit arithmetic?' },
  { id: 'entry', question: 'How to prove the call chain?' }];
const suggestion = id => ({ advice: 'Inspect ' + id, basis: 'Customer objective', openQuestions: 'None' });

export async function boundReview({ input, trace, sample, read }) {
  const { binding, exchange, settled } = input.verifierReview;
  const task = read();
  const job = task.jobs.at(-1);
  assert.equal(binding.rule, 3);
  assert.equal(binding.contractDigest, task.contract.digest);
  assert.equal(binding.candidateId, task.integrated.snapshot.id);
  assert.equal(binding.attempt, 1);
  assert.ok(!input.worker && !input.shellOperatorChannel);
  const team = binding.teamId;
  const journal = () => read().jobs.at(-1).exploration.teams.find(row => row.binding.teamId === team);
  const ids = sample.plan.reviewTeams?.find(row => row.id === team).criterionIds ?? sample.evidence.map(row => row.id);
  const start = { team, job: job.id, start: Date.now(), turns: [] };
  trace.starts.push(start);
  let prompt = input.prompt;
  while (prompt) {
    const turnId = randomUUID();
    input.onStart({ turnId, runtime: input.runtime, roleId: input.roleId });
    start.turns.push(turnId);
    const source = { binding, sourceTurnId: turnId };
    const { packet } = last(prompt);
    assert.ok(ids.includes(packet.id));
    assert.equal(journal().deadline, job.reviewDeadline);
    if (job.receiptRule === 1) {
      assert.equal(binding.receiptRule, 1);
      assert.equal(journal().deadline, 0);
      assert.ok(journal().progressAt >= journal().startedAt && journal().progressAt <= Date.now());
      assert.ok(journal().progressAt + 600000 > Date.now());
    } else assert.ok(journal().deadline > Date.now() && journal().deadline <= Date.now() + 600000);
    assert.equal(Buffer.byteLength(prompt) <= 48 * 1024, true);
    await exchange({ ...source, phase: 'prompt', promptDigest: sha(prompt) }, turnId);
    const pack = journal().packages.at(-1);
    assert.ok(pack.delivered && pack.digest === sha(prompt) && pack.turnId === turnId);
    if (team === 'chain' && packet.id === ids[0] && !trace.items.length) {
      for (let i = 0; i < 500 && !trace.items.length; ++i) await delay(10);
      assert.equal(trace.items[0]?.team, 'entry');
    }
    const broken = trace.repair && trace.workers.length === 1 && packet.id !== 'AC-4';
    const { id, ...args } = broken ? brokenFinding(packet) : judge(packet, sample, ids);
    const request = { ...source, tool: 'verify_submit', requestId: randomUUID(), callId: 'shared-call', args };
    if (trace.previousRefs && id === 'AC-1') {
      assert.equal(team, 'review-all');
      assert.equal(journal().budgets[id].calls, 0);
      for (const refs of trace.previousRefs) {
        assert.notDeepEqual(refs, packet.refs);
        const stale = { ...request, requestId: randomUUID(), callId: randomUUID(), args: { ...args, refs } };
        assert.equal((await exchange({ ...stale, phase: 'request' }, turnId)).ok, false);
      }
    }
    const reply = await exchange({ ...request, phase: 'request' }, turnId);
    assert.ok(reply.ok, reply.message);
    assert.deepEqual(await exchange({ ...request, phase: 'request' }, turnId), reply);
    assert.equal(JSON.parse(reply.message).accepted, id);
    assert.equal(JSON.parse(reply.message).packet, undefined);
    const before = journal();
    assert.deepEqual(before.submissions.at(-1).refs, args.refs);
    assert.equal(before.submissions.at(-1).id, id);
    assert.ok(!before.turns.at(-1).closed);
    assert.ok(before.budgets[id].bytes <= 96 * 1024);
    trace.items.push({ team, turnId, id, status: args.status, bytes: pack.bytes, budget: before.budgets[id] });
    await exchange({ ...request, phase: 'delivered' }, turnId);
    prompt = await settled();
    assert.ok(journal().turns.at(-1).closed);
  }
  start.end = Date.now();
  trace.finished = start.end;
  return '';
}

function overlap(times) {
  assert.equal(times.length, 2);
  assert.equal(new Set(times.map(row => row.turnId ?? row.turns[0])).size, 2);
  assert.ok(Math.max(...times.map(row => row.start)) < Math.min(...times.map(row => row.end)));
}

export function grouped(repair, legacy, independent = false) {
  const reuse = repair && !!(legacy || independent);
  return {
    newOrder: true, joint: !repair, repair, expectedReuse: reuse ? 1 : 0, review: boundReview,
    configure(_ports, trace, ctx) {
      if (legacy) priorRelease({ ...ctx, t: legacy });
      if (independent) trace.inspection = true;
    },
    prepare(sample) {
      if (repair) {
        sample.plan.acceptance.push({ ...sample.plan.acceptance[2], id: 'AC-4',
          behavior: 'Inspect the executable entry for the node:assert/strict import.', paths: ['exercise.cjs'] });
        sample.evidence.push({ id: 'AC-4', detail: 'Strict import',
          files: [{ path: 'exercise.cjs', use: 'evidence', line: 1, end: 1 }], runs: [] });
      }
      sample.plan.reviewTeams = [
        { id: 'chain', duty: 'Check modules, calls, assertions and result', criterionIds: repair ? ['AC-1', 'AC-2', 'AC-3'] : ['AC-1'] },
        { id: 'entry', duty: 'Inspect import', criterionIds: [repair ? 'AC-4' : 'AC-2'] },
      ];
      if (independent) {
        sample.plan.acceptance.splice(0, 2);
        sample.evidence.splice(0, 2);
        sample.plan.reviewTeams[0].criterionIds = ['AC-3'];
      }
    },
    async plan(input, sample) {
      assert.ok(input.prompt.includes(sample.objective));
      assert.ok(!input.worker && !input.shellOperatorChannel);
      if (input.prompt.startsWith('[planning:lead]')) return JSON.stringify({ specialists });
      if (input.prompt.startsWith('[planning:specialist]')) {
        const { id } = last(input.prompt);
        await delay(id === 'rate' ? 95 : 10);
        return JSON.stringify(suggestion(id));
      }
      assert.ok(input.prompt.startsWith('[planning:integrate]'));
      assert.deepEqual(last(input.prompt), specialists.map(row => ({ ...row, report: suggestion(row.id) })));
      return JSON.stringify(sample.plan);
    },
    async check({ t, current, read, ports, projectRoot, waitFor, trace, sample }) {
      const planning = read().jobs.filter(row => row.kind === 'planning');
      assert.equal(planning.length, 1);
      assert.equal(planning[0].response, JSON.stringify(sample.plan));
      const times = planning[0].planningRound.branches.map(({ id, turnId, startedAt: start, endedAt: end }) => ({ id, turnId, start, end }));
      overlap(times);
      assert.ok(times[0].end > times[1].end);
      if (repair) {
        const issue = await waitFor(view => view.approval?.kind === 'issue');
        assert.deepEqual(issue.verification.rows.map(row => row.status),
          independent ? ['defect', 'pass'] : ['missing', 'missing', 'defect', 'pass']);
        const result = await current().decide(projectRoot, issue.id, issue.approval.id, 'repair', '', ports);
        assert.ok(result.ok, result.message);
      }
      await waitFor(view => view.approval?.kind === 'delivery');
      const saved = read();
      overlap(trace.starts.slice(0, 2));
      assert.equal(trace.starts[0].job, trace.starts[1].job);
      assert.equal(trace.items[0].team, 'entry');
      assert.deepEqual(saved.verification.rows.map(row => row.id), sample.evidence.map(row => row.id));
      assert.deepEqual(saved.verification.session.teams.map(row => row.id), ['chain', 'entry']);
      assert.equal(trace.starts.length, repair ? reuse ? 3 : 4 : 2);
      if (repair) {
        const [old, next] = saved.jobs.filter(row => row.kind === 'verification');
        const reused = next.exploration.teams[1];
        assert.equal(next.receiptRule, legacy ? undefined : 1);
        if (reuse) {
          assert.deepEqual(saved.verification.session.teams[1].reused, ['AC-4']);
          assert.deepEqual(reused.submissions, old.exploration.teams[1].submissions);
          assert.deepEqual(reused.turns, []);
          assert.equal(trace.starts[2].team, 'chain');
        } else {
          assert.deepEqual(trace.starts.slice(2).map(row => row.team).sort(), ['chain', 'entry']);
          assert.equal(reused.reused.length, 0);
          assert.equal(reused.turns.length, 1);
          assert.notDeepEqual(reused.submissions[0].refs, old.exploration.teams[1].submissions[0].refs);
          assert.equal(trace.executions.length, 2);
        }
        t.diagnostic(JSON.stringify({ legacy: !!legacy, independent, decisions: trace.items.map(row => row.id),
          receipts: trace.executions, reused: reused.reused, secondTurns: reused.turns.length }));
      }
      assert.ok(!saved.receipt);
      await assert.rejects(readFile(join(projectRoot, 'exercise.cjs')), { code: 'ENOENT' });
      t.diagnostic(JSON.stringify({ times, planned: 2, actual: 2, peak: 2, recheck: trace.starts.length - 2,
        teams: saved.verification.session.teams, candidate: saved.integrated.snapshot.id }));
    },
  };
}

export function planningFence(t, mode) {
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  const signals = [];
  let integrations = 0;
  if (mode === 'timeout') {
    // Accelerate only the specialist cutoff. The host and main planning deadline stay unchanged.
    const timer = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', ms => timer(ms > 390000 && ms <= 400000 ? 240 : ms));
  }
  return {
    newOrder: true,
    async plan(input, sample) {
      if (input.prompt.startsWith('[planning:lead]')) return JSON.stringify({ specialists });
      if (input.prompt.startsWith('[planning:integrate]')) {
        integrations++;
        const [first, second] = last(input.prompt);
        assert.equal(first.gap, 'timeout');
        assert.deepEqual(second.report, suggestion('entry'));
        return JSON.stringify({ ...sample.plan, reviewTeams: [{ id: 'audit', duty: 'Review both', criterionIds: ['AC-1', 'AC-2'] }] });
      }
      assert.ok(input.prompt.startsWith('[planning:specialist]'));
      signals.push(input.signal);
      if (signals.length === 2) started.resolve();
      if (mode === 'timeout' && last(input.prompt).id === 'entry') return JSON.stringify(suggestion('entry'));
      return late.promise;
    },
    async beforeContract({ read, scope, host, ports, projectRoot }) {
      await started.promise;
      const first = read().jobs[0];
      assert.ok(first.planningRound.branches.every(row => row.turnId));
      if (mode === 'revoke') scope.grants.delete(scope.target);
      if (mode === 'lease') {
        ports.isCurrent = () => false;
        host.suspendClosedWindowProject(projectRoot);
      }
      if (mode === 'cancel') await host.close();
      for (let i = 0; i < 200 && !signals.every(signal => signal.aborted); i++) await delay(20);
      assert.ok(signals.every(signal => signal.aborted));
      const frozen = read().jobs[0];
      late.resolve(JSON.stringify(suggestion('late')));
      await delay(50);
      const saved = read();
      assert.equal(saved.jobs[0].response, frozen.response);
      assert.deepEqual(saved.jobs[0].planningRound, frozen.planningRound);
      assert.ok(!JSON.stringify(saved).includes('Inspect late'));
      assert.equal(integrations, mode === 'timeout' ? 1 : 0);
      if (mode === 'timeout') {
        assert.equal(saved.approval.kind, 'contract');
        assert.equal(saved.jobs[0].planningRound.branches[0].detail, 'timeout');
        assert.ok(saved.jobs[0].response);
      } else {
        assert.equal(saved.jobs[0].response, undefined);
        assert.ok(!saved.draft && !saved.contract);
      }
      assert.equal(saved.jobs.filter(job => job.kind === 'worker').length, 0);
      t.diagnostic(JSON.stringify({ mode, aborted: signals.length, integrations, branches: frozen.planningRound.branches }));
      return true;
    },
  };
}

export function revision() {
  let changes = 0;
  const prompts = [];
  return {
    newOrder: true, review: boundReview,
    ignore: card => card.kind === 'delivery',
    async plan(input, sample) {
      const { prompt } = input;
      assert.ok(prompt.includes(sample.objective));
      assert.ok(!input.worker && !input.shellOperatorChannel);
      prompts.push(prompt.split('\n')[0]);
      if (prompt.startsWith('[planning:lead]')) {
        if (prompt.includes('Revise the import')) return JSON.stringify({ specialists });
        if (prompt.includes('What is pending?')) return JSON.stringify({ kind: 'answer', text: 'Pending approval.' });
        return JSON.stringify(sample.plan);
      }
      if (prompt.startsWith('[planning:specialist]')) {
        const { id } = last(prompt);
        assert.ok(prompt.includes('Revise the import'));
        await delay(id === 'rate' ? 80 : 15);
        return JSON.stringify(suggestion(id));
      }
      assert.ok(prompt.startsWith('[planning:integrate]'));
      assert.deepEqual(last(prompt), specialists.map(row => ({ ...row, report: suggestion(row.id) })));
      const contract = structuredClone(sample.plan);
      contract.acceptance[1].behavior = 'Inspect the alias used by the strict import.';
      contract.reviewTeams = [{ id: 'new-audit', duty: 'Check both', criterionIds: ['AC-1', 'AC-2'] }];
      changes++;
      return JSON.stringify({ kind: 'change', summary: 'Revise the import check.', contract, affectedItemIds: ['exercise'] });
    },
    async check({ t, read, current, waitFor, projectRoot, ports }) {
      const old = await waitFor(view => view.approval?.kind === 'delivery');
      const initial = read();
      assert.equal(initial.contract.value.reviewTeams[0].id, 'review-all');
      assert.deepEqual(prompts, ['[planning:lead]']);
      const ask = requirement => current().start({ projectRoot, requirement, requestId: randomUUID(), runtime: 'demo' }, ports);
      assert.ok((await ask('What is pending?')).ok);
      await waitFor(view => view.changeMessages?.some(row => row.kind === 'answer'));
      assert.deepEqual(prompts, ['[planning:lead]', '[planning:lead]']);
      assert.ok((await ask('Revise the import check.')).ok);
      assert.equal((await current().decide(projectRoot, old.id, old.approval.id, 'approve', '', ports)).ok, false);
      const pending = await waitFor(view => view.approval?.kind === 'change');
      assert.equal(changes, 1);
      assert.equal(read().change.proposal.contract.reviewTeams[0].id, 'new-audit');
      assert.equal(read().contract.digest, initial.contract.digest);
      assert.equal(read().receipt, undefined);
      const kept = await current().decide(projectRoot, old.id, pending.approval.id, 'keep-current', '', ports);
      assert.ok(kept.ok, kept.message);
      assert.equal(kept.value.approval.id, old.approval.id);
      t.diagnostic(JSON.stringify({ prompts, oldDigest: initial.contract.digest, changes }));
      return false;
    },
  };
}
