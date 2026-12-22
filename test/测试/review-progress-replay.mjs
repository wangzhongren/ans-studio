import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VerifierHostError } from '../../app/desktop/direct-delivery-roles.ts';
import { reviewOf, storeReview } from '../../app/desktop/direct-delivery-session-review.ts';
import { recoveryText } from '../../app/desktop/direct-delivery-recovery.ts';
import copy from '../../app/desktop/direct-delivery-session.json' with { type: 'json' };

const sha = text => createHash('sha256').update(text).digest('hex');
const issue = view => view.approval?.kind === 'issue';

// Keep the actual command, frozen files, tool records, prompt payload and receipts.
// Only reconstruct the old prompt header, accounting and original decision card.
function oldEnvelope(original, prompt) {
  const job = original.jobs.at(-1);
  const state = reviewOf(job);
  assert.equal(state.pending.length, 27);
  assert.equal(state.rows.length, 0);
  assert.deepEqual(state.calls.map(c => c.ok), [false, true, true, true]);
  const [first, ...rest] = state.calls;
  assert.ok(first.requestId && !first.code && !first.page && !first.delivered);
  assert.ok(rest.every(c => c.delivered));
  assert.deepEqual(rest.map(c => c.page.request.op), ['list', 'search', 'search']);
  const legacy = [...copy[state.locale].legacyReview, prompt.split('\n').at(-1)].join('\n');
  const pack = state.packages[0];
  assert.equal(pack.digest, sha(prompt));
  const b = state.budgets['AC-1'];
  assert.deepEqual([b.calls, b.lookups, b.stalled], [4, 4, 0]);
  b.bytes += Buffer.byteLength(legacy) - pack.bytes;
  pack.bytes = Buffer.byteLength(legacy);
  state.turns[0].digest = pack.digest = sha(legacy);
  b.stalled = 4;
  delete state.rule;
  delete state.safeToRetry;
  state.stop = 'budget';
  storeReview(job, state);
  const card = original.approval;
  delete card.recommendedOption;
  card.options = card.options.filter(row => row.id !== 'retry');
  assert.deepEqual(card.options.map(row => row.id), ['revise', 'cancel']);
  card.summary = job.detail = job.failures[0].detail = recoveryText().reviewStop.budget;
  return state;
}

export function originalCard(duplicate, migration) {
  let prompt, previous, oldRefs, firstJob;
  return {
    expectedStop: error => error instanceof VerifierHostError,
    async explore({ input, packet, turnId, read, trace }) {
      const { exchange, binding } = input.verifierReview;
      const id = packet.excerpts.find(e => e.path === 'exercise.cjs').id;
      const items = [packet.id];
      const budget = () => read().jobs.at(-1).exploration.budgets[packet.id];
      const streak = [];
      async function request(tool, args, ok = true) {
        const event = { binding, requestId: randomUUID(), callId: randomUUID(), tool, args };
        const reply = await exchange({ ...event, phase: 'request' }, turnId);
        assert.equal(reply.ok, ok, reply.message);
        if (ok) await exchange({ ...event, phase: 'delivered' }, turnId);
        streak.push(budget().stalled);
        return JSON.parse(reply.message);
      }
      const list = () => request('verify_list', { id: 'index', items });
      const search = query => request('verify_search', { id, items, query });
      if (binding.attempt === 1) {
        prompt = input.prompt;
        oldRefs = packet.refs;
        await request('verify_read', { id: 'unissued', items }, false);
        assert.ok((await list()).entries.length);
        for (const query of ['DashCooldown', 'TryStartDash']) assert.equal((await search(query)).hits.length, 1);
        assert.deepEqual(streak, [1, 0, 0, 0]);
        trace.live = streak;
        throw new VerifierHostError('End synthetic first attempt');
      }
      const work = read().jobs.at(-1);
      assert.equal(binding.attempt, 2);
      assert.equal(work.id, firstJob.id);
      assert.deepEqual(work.verifierReviewRetry.previous, previous);
      const recount = work.verifierReviewRetry.recount.budgets[packet.id];
      assert.deepEqual(recount, { ...previous.budgets[packet.id], stalled: 0 });
      assert.deepEqual(budget(), { ...recount, bytes: recount.bytes + Buffer.byteLength(input.prompt) });
      assert.notDeepEqual(packet.refs, oldRefs);
      assert.ok(work.reviewDeadline > firstJob.reviewDeadline);
      assert.ok(work.reviewDeadline <= Date.now() + 600000);
      trace.recount = recount;
      trace.second = streak;
      if (migration) {
        trace.previousRefs = [oldRefs, packet.refs];
        for (let index = 0; index < 4; index++) await request('verify_list', { id: 'index', items: [] }, false);
        assert.fail('Four conflicting requests must stop the second attempt');
      }
      if (duplicate) {
        await list();
        await search('DashCool');
        await search('TryStartDash');
        assert.deepEqual(streak, [1, 2, 3]);
        await list();
        assert.fail('The fourth duplicate must stop the second attempt');
      }
      await request('verify_submit', { id: packet.id, refs: oldRefs, status: 'pass', detail: 'Obsolete evidence' }, false);
      for (let n = 2; n <= 10; ++n) assert.equal((await search('const rate' + n + ' =')).hits.length, 1);
      assert.deepEqual(streak, [1, ...Array(9).fill(0)]);
    },
    async check(context) {
      const { t, read, ledger, projectRoot, ports, current, reopen, waitFor, trace } = context;
      await waitFor(issue);
      await current().close();
      const original = read();
      previous = oldEnvelope(original, prompt);
      firstJob = original.jobs.at(-1);
      const restore = value => ledger.update(projectRoot, () => structuredClone(value));
      reopen();
      const decide = card => current().decide(projectRoot, original.id, card.id, 'retry', '', ports);
      const damaged = structuredClone(original);
      damaged.integrated.snapshot.files[0].sha256 = sha('modified');
      restore(damaged);
      assert.equal((await decide(original.approval)).ok, false);
      assert.deepEqual(read(), damaged);
      restore(original);
      const preview = await current().read(projectRoot, ports);
      assert.equal(preview.value.approval.recommendedOption, 'retry');
      assert.deepEqual(read(), original);
      assert.equal(trace.starts.length, 1);
      const results = await Promise.all([decide(original.approval), decide(original.approval)]);
      assert.equal(results.filter(r => r.ok).length, 1);
      assert.equal(read().decisions.filter(d => d.option === 'retry').length, 1);
      t.diagnostic(JSON.stringify({ live: trace.live, old: previous.budgets['AC-1'], saved: 0, pending: 27,
        tampered: 'denied', preview: 'unchanged', concurrent: results.map(r => r.ok) }));
      if (migration) return migration(context);
      if (!duplicate) return false;
      const next = await waitFor(view => issue(view) && view.approval.id !== original.approval.id);
      const state = read().jobs.at(-1).exploration;
      const b = state.budgets['AC-1'];
      assert.equal(state.stop, 'budget');
      assert.deepEqual([b.calls, b.lookups, b.stalled], [8, 8, 4]);
      assert.equal((await decide(next.approval)).ok, false);
      assert.deepEqual(trace.starts.map(row => row.attempt), [1, 2]);
      assert.equal(read().receipt, undefined);
      t.diagnostic(JSON.stringify({ recount: trace.recount, repeats: [...trace.second, b.stalled], budget: b }));
      return true;
    },
  };
}

export function delegation(enabled) {
  return {
    repair: true,
    ignore: card => enabled && card.kind === 'issue',
    configure(ports, trace) {
      trace.choices = [];
      ports.decisionMode = () => ({ enabled, revision: 1 });
      ports.decide = async ({ approval, recommendedOption, allowedOptions, delivery }) => {
        if (approval.kind !== 'issue') return undefined;
        trace.choices.push({ recommendedOption, allowed: allowedOptions.map(option => option.id),
          rows: delivery.verification.rows.map(row => row.status) });
        return { id: recommendedOption };
      };
    },
    async check({ t, read, projectRoot, waitFor, trace }) {
      if (enabled) {
        await waitFor(view => view.approval?.kind === 'delivery');
        assert.deepEqual(trace.choices, [{ recommendedOption: 'repair', allowed: ['repair'], rows: ['missing', 'missing', 'defect'] }]);
        assert.deepEqual(read().decisions.filter(d => d.option === 'repair').map(d => d.actor), ['delegated']);
        return false;
      }
      const view = await waitFor(issue);
      const rows = view.verification.rows.map(row => row.status);
      assert.deepEqual(rows, ['missing', 'missing', 'defect']);
      assert.equal(view.approval.recommendedOption, 'repair');
      assert.deepEqual(trace.choices, []);
      assert.equal(trace.workers.length, 1);
      assert.equal(read().receipt, undefined);
      for (const path of ['exercise.cjs', 'rate.cjs']) await assert.rejects(readFile(join(projectRoot, path)), { code: 'ENOENT' });
      t.diagnostic(JSON.stringify({ enabled, rows, options: view.approval.options.map(o => o.id),
        reason: view.approval.summary, recommended: view.approval.recommendedOption, writes: 0 }));
      return true;
    },
  };
}
