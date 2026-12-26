import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DirectRoleRunError, VerifierHostError } from '../../app/desktop/direct-delivery-roles.ts';
import { receiptDigest, DirectDeliveryService } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { VERIFIER_REVIEW_WAIT_MESSAGE } from '../../src/model/runtime.ts';
import { verifierCallPayload } from '../../src/common/runtime-core/verifier-session.ts';
import { exercise, judge } from './evidence-review-replay.mjs';
import { originalCard } from './review-progress-replay.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');
const issue = view => view.approval?.kind === 'issue';
const first = 'AC-1';
const entry = 'exercise.cjs';
const count = values => values.reduce((sum, n) => sum + n, 0);
const interrupted = () => new DirectRoleRunError('interrupted', true, 'Controlled stream ended', { outcome: 'failed' });

// The previous release created this target without ackRule. Change only the
// version marker and its linkage at insertion, never a claimed job or a result.
export function priorRelease({ t, ledger, projectRoot }, sourceId, receiptOnly = false) {
  const proto = Object.getPrototypeOf(ledger);
  const update = proto.update;
  return t.mock.method(proto, 'update', function (key, apply, id) {
    return update.call(this, key, raw => {
      const task = apply(raw);
      const target = task.jobs.at(-1);
      if (key !== projectRoot || target.reviewSourceId !== sourceId || target.attempt || !target.ackRule) return task;
      assert.equal(target.status, 'queued');
      assert.equal(target.receiptRule, 1);
      assert.equal(target.feedbackRule, 1);
      assert.match(target.id, /^feedback-/);
      delete target.feedbackRule;
      target.id = target.id.replace(/^feedback-/, 'receipt-');
      assert.match(target.id, /^receipt-/);
      if (receiptOnly) {
        if (target.receiptSourceId) {
          const source = task.jobs.at(-2);
          const { verifierReceiptRetry: link, ...choice } = task.decisions.at(-1);
          source.receiptReplacementId = link.replacementId = target.id;
          const { historyDigest, ...binding } = link;
          link.historyDigest = receiptDigest(['direct-receipt-review/v1', task.projectRoot, task.identity,
            task.runtime, task.id, source, task.decisions.slice(0, -1), choice, binding]);
        }
        return task;
      }
      const uuid = target.id.slice('receipt-'.length);
      assert.equal(uuid[14], '4');
      delete target.receiptRule;
      target.id = uuid.slice(0, 14) + '7' + uuid.slice(15);
      assert.equal(target.id[14], '7');
      if (!sourceId) return task;
      const source = task.jobs.at(-2);
      const { verifierBindingRetry: link, ...choice } = task.decisions.at(-1);
      delete target.ackRule;
      source.reviewReplacementId = link.replacementId = target.id = target.id.slice(0, 14) + '8' + target.id.slice(15);
      const { historyDigest, ...binding } = link;
      link.historyDigest = receiptDigest(['direct-binding/v3', task.projectRoot, task.identity, task.runtime,
        task.id, source, task.decisions.slice(0, -1), choice, binding]);
      return task;
    }, id);
  });
}

function replay(mode, t) {
  const migrated = ['linked', 'delegated', 'terminal'].includes(mode);
  const large = migrated || mode === 'new';
  const history = [];
  let late, priorRefs, deadline, retry, previousBudget;
  const charges = new Map();
  const record = (id, bytes) => charges.set(id, (charges.get(id) ?? 0) + bytes);
  const invalid = error => error instanceof VerifierHostError || error instanceof DirectRoleRunError;

  async function review({ input, read, sample }) {
    const { binding, exchange, settled, isolated } = input.verifierReview;
    const job = read().jobs.at(-1);
    const journal = () => read().jobs.at(-1).exploration.teams.find(row => row.binding.teamId === binding.teamId);
    const historical = migrated && binding.attempt === 1;
    assert.equal(binding.ackRule, historical ? undefined : 1);
    assert.equal(binding.jobId, job.id);
    assert.equal(binding.contractDigest, job.contractDigest);
    assert.equal(binding.candidateId, job.baseId);
    if (!historical) {
      deadline ??= job.reviewDeadline;
      assert.equal(job.reviewDeadline, deadline);
      if (migrated) {
        assert.equal(binding.receiptRule, undefined);
        assert.ok(deadline > Date.now() && deadline <= Date.now() + 600000);
      } else {
        assert.equal(binding.receiptRule, 1);
        assert.equal(deadline, 0);
        assert.ok(journal().progressAt >= journal().startedAt);
      }
    }
    const n = history.filter(row => row.attempt === binding.attempt && row.team === binding.teamId).length;
    if (n && journal().pending[0] === first) {
      const prior = journal();
      assert.ok(prior.calls.at(-1).voided && !prior.calls.at(-1).delivered);
      assert.ok(prior.turns.at(-1).isolated);
      await assert.rejects(late());
      assert.equal(journal().seal, prior.seal);
    }
    const run = { team: binding.teamId, attempt: binding.attempt, start: Date.now(), turns: [] };
    history.push(run);
    let prompt = input.prompt;
    while (prompt) {
      const { packet } = JSON.parse(prompt.split('\n').at(-1));
      const id = packet.id;
      const turnId = randomUUID();
      input.onStart({ turnId, runtime: input.runtime, roleId: input.roleId });
      const emit = event => exchange({ ...event, binding, sourceTurnId: turnId }, turnId);
      const ask = async (tool, args, callId, ok = true) => {
        const request = { tool, args, callId, requestId: randomUUID() };
        const reply = await emit({ ...request, phase: 'request' });
        assert.equal(reply.ok, ok, reply.message.slice(0, 250));
        const bytes = Buffer.byteLength(reply.message);
        assert.ok(bytes <= 48 * 1024);
        if (!historical) record(id, bytes);
        return { result: JSON.parse(reply.message), bytes, waitingFor: { callId, requestId: request.requestId },
          ack: () => emit({ ...request, phase: 'delivered' }) };
      };
      run.turns.push(id);
      assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= 40 * 1024);
      assert.ok(Buffer.byteLength(prompt) <= 48 * 1024);
      if (mode === 'unsigned' && id === first) throw interrupted();
      await emit({ phase: 'prompt', promptDigest: sha(prompt) });
      const pack = journal().packages.at(-1);
      assert.ok(pack.delivered && pack.turnId === turnId && pack.bytes === Buffer.byteLength(prompt));
      if (!historical) {
        record(id, pack.bytes);
        assert.ok(pack.sessionId);
        run.session ??= pack.sessionId;
        assert.equal(pack.sessionId, run.session);
      }
      if (historical) {
        assert.equal(id, first);
        const list = await ask('verify_list', { id: 'index' }, 'list');
        await list.ack();
        const file = list.result.entries.find(row => row.path === entry).id;
        const lost = await ask('verify_search', { id: file, query: 'TryStartDash' }, 'lost');
        assert.equal(lost.result.hits.length, 1);
        throw interrupted();
      }
      if (mode === 'terminal') {
        assert.equal(binding.attempt, 2);
        assert.equal(id, first);
        await emit({ phase: 'rejected', code: 'delivery-conflict', category: 'other', callId: 'conflicting-echo' });
        assert.fail('A confirmed conflict cannot be treated as a missing echo');
      }
      const ids = sample.plan.reviewTeams?.find(team => team.id === binding.teamId).criterionIds;
      const { id: judged, ...args } = judge(packet, sample, ids);
      assert.equal(id, judged);
      if (id === first && mode !== 'submission' && mode !== 'unsettled') {
        const script = packet.excerpts.find(row => row.path === entry).id;
        if (large) {
          if (!n && migrated) {
            const budget = journal().budgets[first];
            assert.equal(budget.bytes, previousBudget.bytes + pack.bytes);
            assert.equal(budget.calls, previousBudget.calls);
            assert.equal(budget.lookups, previousBudget.lookups);
          }
          if (n) assert.notDeepEqual(priorRefs, packet.refs);
          if (n === 6) {
            await ask('verify_submit', { ...args, refs: priorRefs }, 'stale', false);
          }
          const list = await ask('verify_list', { id: 'index' }, 'list');
          if (!n) {
            const rejects = [['verify_search', { id: script, query: 'never' }],
              ['verify_submit', { status: 'missing', refs: [], detail: 'No evidence yet' }]].map(([tool, data], index) =>
              ({ phase: 'rejected', category: index ? 'submit' : 'lookup', code: 'waiting-delivery',
                waitingFor: list.waitingFor, callId: 'blocked-' + index, argumentDigest: sha(verifierCallPayload(tool, data)) }));
            for (const event of rejects) {
              await emit(event);
              record(id, Buffer.byteLength(VERIFIER_REVIEW_WAIT_MESSAGE));
            }
            assert.equal(journal().budgets[id].stalled, 2);
            assert.equal(journal().rows.length, 0);
            await list.ack();
            const saved = journal();
            assert.equal(saved.calls[0].deliveredAfter, 3);
            assert.equal(saved.budgets[id].stalled, migrated ? 3 : 0);
            await emit(rejects[1]);
            assert.deepEqual(journal(), saved);
          } else await list.ack();
          const file = list.result.entries.find(row => row.path === entry).id;
          const search = await ask('verify_search', { id: file, query: 'position-' + n + '-' }, 'find');
          assert.equal(search.result.hits.length, 1);
          await search.ack();
          assert.equal(journal().budgets[id].stalled, 0);
          if (n === 0 || n === 6) {
            let cursor = { id: list.result.entries.find(row => row.path === 'rate.cjs').id }, text = '', pages = 0;
            while (cursor) {
              assert.ok(!('items' in cursor));
              const page = await ask('verify_read', cursor, 'page-' + (++pages));
              text += page.result.text;
              cursor = page.result.next;
              await page.ack();
              if (n && cursor) {
                const fresh = await ask('verify_search', { id: file, query: 'page-progress-' + pages + '-' }, 'progress-' + pages);
                assert.equal(fresh.result.hits.length, 1);
                await fresh.ack();
              }
            }
            assert.equal(sha(text), sha(sample.files['rate.cjs']));
            assert.ok(pages >= 3);
            assert.ok(charges.get(id) > 96 * 1024);
            run.pages = pages;
            run.fileSha = sha(text);
          }
        }
        if (n < 6 || !large) {
          const pending = await ask('verify_search', { id: script, query: 'const rate1 =' }, 'lost');
          late = pending.ack;
          priorRefs = packet.refs;
          const signal = { phase: 'rejected', category: 'lookup', callId: 'lost', waitingFor: pending.waitingFor,
            code: mode === 'conflict' ? 'delivery-conflict' : 'missing-delivery' };
          if (mode === 'mismatch') signal.waitingFor.requestId = randomUUID();
          await emit(signal);
          if (!(n % 2)) assert.equal(await settled(), undefined);
          run.end = Date.now();
          if (mode !== 'attached') isolated();
          if (n % 2) throw interrupted();
          return '';
        }
      }
      const submit = await ask('verify_submit', args, 'decision');
      assert.equal(submit.result.accepted, id);
      const saved = journal();
      assert.equal(saved.rows.at(-1).id, id);
      assert.ok(!saved.turns.at(-1).closed);
      if (mode === 'submission' && id === first) throw interrupted();
      await submit.ack();
      if (mode === 'unsettled' && id === first) throw interrupted();
      prompt = await settled();
      assert.ok(journal().turns.at(-1).closed);
      if (id === first && large) {
        assert.ok(submit.result.rotate);
        assert.equal(prompt, undefined);
      }
    }
    run.end = Date.now();
    return '';
  }

  async function migrate(context) {
    const { t, read, current, reopen, ledger, scope, ports, waitFor, projectRoot } = context;
    const old = await waitFor(issue);
    const stopped = read();
    const source = stopped.jobs.at(-1);
    assert.equal(source.attempt, 2);
    assert.ok(DirectDeliveryService.verifierBindingCandidate(stopped, source));
    const hook = priorRelease(context, source.id);
    const migrated = await current().decide(projectRoot, old.id, old.approval.id, 'retry', '', ports);
    hook.mock.restore();
    assert.ok(migrated.ok, migrated.message);
    const card = await waitFor(issue);
    assert.deepEqual(card.approval.options.map(option => option.id), ['revise', 'cancel']);
    await current().close();
    const frozen = read();
    const target = frozen.jobs.at(-1);
    const state = target.exploration;
    assert.equal(target.id[14], '8');
    assert.equal(state.stop, 'delivery');
    assert.equal(state.rows.length, 0);
    assert.equal(state.pending.length, 27);
    assert.deepEqual(state.teams[0].calls.map(row => !!row.delivered), [true, false]);
    assert.deepEqual(state.teams[0].calls.map(row => row.page.request.op), ['list', 'search']);
    assert.ok(DirectDeliveryService.verifierAckCandidate(frozen, target));
    previousBudget = state.budgets[first];
    const decide = () => current().decide(projectRoot, card.id, card.approval.id, 'retry', '', ports);
    retry = decide;
    reopen();
    const negatives = {
      first: task => { task.jobs.at(-2).verifierReviewRetry.previous.calls[0].digest = sha('other'); },
      second: task => { task.jobs.at(-2).exploration.budgets[first].bytes++; },
      lost: task => { task.jobs.at(-1).exploration.teams[0].calls.at(-1).delivered = true; },
      busy: task => { task.jobs.at(-1).sent = true; },
      stop: task => { task.jobs.at(-1).exploration.stop = 'runtime'; },
      candidate: task => { task.integrated.snapshot.id = sha('changed'); },
      submitted: task => { task.jobs.at(-1).exploration.teams[0].submissions.push({ id: first, status: 'pass' }); },
      link: task => { task.jobs.at(-2).reviewReplacementId = randomUUID(); },
      incompatible: task => { task.jobs.at(-1).ackRule = 1; },
      counter: task => { task.jobs.at(-1).exploration.teams[0].budgets[first].bytes++; },
      grant: task => { task.decisions.at(-1).verifierBindingRetry.authorizationDigest = sha('forged'); },
      otherActive: task => { task.jobs[0].status = 'active'; },
    };
    for (const [name, mutate] of Object.entries(negatives)) {
      const fixture = structuredClone(frozen);
      mutate(fixture);
      ledger.update(projectRoot, () => fixture);
      assert.equal((await decide()).ok, false, name);
      assert.deepEqual(read(), fixture);
    }
    ledger.update(projectRoot, () => frozen);
    const preview = async () => {
      const projected = await current().read(projectRoot, ports);
      assert.equal(projected.value.approval.recommendedOption, 'retry');
      assert.deepEqual(read(), frozen);
      assert.equal(history.length, 1);
    };
    await preview();
    scope.grants.set(scope.target, 'replacement');
    assert.equal((await decide()).ok, false);
    assert.deepEqual(read(), frozen);
    scope.grants.set(scope.target, 'scope');
    await preview();
    let attempts = 0;
    ports.decisionMode = () => ({ enabled: false, revision: 1 });
    ports.decide = async () => { attempts++; };
    assert.ok((await current().resume(ports)).ok);
    await current().close();
    assert.equal(attempts, 0);
    assert.deepEqual(read(), frozen);
    reopen();
    await preview();
    if (mode === 'delegated') {
      ports.decisionMode = () => ({ enabled: true, revision: 2 });
      ports.decide = async ({ approval, allowedOptions, recommendedOption }) => {
        if (approval.id !== card.approval.id) return;
        assert.deepEqual(allowedOptions.map(row => row.id), ['retry']);
        assert.equal(recommendedOption, 'retry');
        return { id: 'retry', detail: 'Retry this one isolated query.' };
      };
      assert.ok((await current().resume(ports)).ok);
      for (let i = 0; i < 300 && !read().decisions.some(row => row.verifierReviewRetry?.ackDigest); i++)
        await new Promise(resolve => setTimeout(resolve, 20));
    } else {
      const pair = await Promise.all([decide(), decide()]);
      assert.equal(pair.filter(row => row.ok).length, 1);
      t.diagnostic(JSON.stringify({ concurrent: pair.map(row => row.ok) }));
    }
    const queued = read();
    const resumed = queued.jobs.at(-1);
    assert.equal(resumed.id, target.id);
    assert.deepEqual(resumed.verifierReviewRetry?.previous, state);
    const ack = resumed.verifierReviewRetry.ack;
    assert.equal(ack.authorizationDigest, frozen.decisions.at(-1).verifierBindingRetry.authorizationDigest);
    assert.equal(ack.seal, state.seal);
    const decisions = queued.decisions.filter(row => row.verifierReviewRetry?.ackDigest);
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].actor, mode === 'delegated' ? 'delegated' : 'customer');
    assert.equal(decisions[0].id, card.approval.id);
    assert.deepEqual(queued.jobs.at(-2), frozen.jobs.at(-2));
    t.diagnostic(JSON.stringify({ sourceId: source.id, targetId: target.id, actor: decisions[0].actor,
      decision: decisions[0].verifierReviewRetry, ack, rejected: Object.keys(negatives),
      original: source.verifierReviewRetry.previous.budgets[first], second: source.exploration.budgets[first],
      linked: previousBudget, frozen: target.baseId, oldDeadline: target.reviewDeadline }));
    return check(context);
  }

  async function check({ t, read, waitFor, current, reopen, ports, ledger, scope, sample, projectRoot }) {
    const view = await waitFor(row => !!row.approval);
    const task = read();
    const job = task.jobs.at(-1);
    const state = job.exploration;
    const group = state.teams[0];
    await assert.rejects(readFile(join(projectRoot, entry)), { code: 'ENOENT' });
    if (mode === 'terminal') {
      assert.equal(view.approval.kind, 'issue');
      assert.equal(job.attempt, 2);
      assert.equal(group.stop, 'delivery');
      assert.equal(group.rows.length, 0);
      assert.equal(job.failures.length, 2);
      assert.ok(!task.verification && !task.receipt);
      await current().close();
      reopen();
      const preview = await current().read(projectRoot, ports);
      assert.ok(!preview.value.approval.options.some(row => row.id === 'retry'));
      assert.equal((await retry()).ok, false);
      assert.equal((await current().decide(projectRoot, view.id, view.approval.id, 'retry', '', ports)).ok, false);
      assert.deepEqual(read(), task);
      assert.equal(history.length, 2);
      t.diagnostic(JSON.stringify({ mode, attempts: history.map(row => row.attempt), stop: group.stop, writes: 0 }));
      return true;
    }
    if (!large) {
      assert.equal(view.approval.kind, 'issue');
      assert.equal(task.verification, undefined);
      assert.equal(group.stop, mode === 'stalled' ? 'budget' : 'delivery');
      assert.equal(group.rows.length, ['submission', 'unsettled'].includes(mode) ? 1 : 0);
      assert.equal(group.calls.filter(row => row.voided).length, mode === 'stalled' ? 4 : 0);
      assert.equal(history.filter(row => row.team === 'primary').length, mode === 'stalled' ? 4 : 1);
      assert.ok(state.teams[1].summary);
      assert.equal(state.teams[1].rows[0].id, 'AC-2');
      await current().close();
      reopen();
      assert.ok((await current().resume(ports)).ok);
      assert.deepEqual(read().jobs.at(-1).exploration, state);
      assert.ok(!read().receipt);
      t.diagnostic(JSON.stringify({ mode, stop: group.stop, budget: group.budgets[first],
        retained: state.teams[1].rows.map(row => row.id), saved: group.rows.length, sessions: history.length }));
      return true;
    }
    assert.equal(view.approval.kind, 'delivery', JSON.stringify(view.approval));
    assert.equal(job.attempt, migrated ? 2 : 1);
    assert.equal(job.reviewDeadline, deadline);
    assert.equal(group.ackRule, 1);
    assert.equal(group.calls.filter(row => row.voided).length, 6);
    assert.equal(group.turns.filter(row => row.isolated).length, 6);
    assert.equal(new Set(history.filter(row => row.session).map(row => row.session)).size,
      history.filter(row => row.session).length);
    for (const [id, bytes] of charges) {
      const calls = group.calls.filter(call => call.id === id);
      const packs = group.packages.filter(pack => pack.id === id && pack.attempt === job.attempt);
      const base = id === first && migrated ? previousBudget : { bytes: 0, calls: 0, lookups: 0 };
      assert.equal(count(calls.map(row => row.bytes)) + count(packs.map(row => row.bytes)), bytes);
      assert.deepEqual(group.budgets[id], { bytes: base.bytes + bytes, stalled: 0,
        calls: base.calls + calls.length, lookups: base.lookups + calls.filter(row => row.category === 'lookup').length });
    }
    assert.equal(charges.size, sample.evidence.length);
    assert.deepEqual(task.verification.rows.map(row => row.id), sample.evidence.map(row => row.id));
    assert.ok(task.verification.rows.every(row => row.status === 'pass'));
    assert.equal(task.jobs.filter(row => row.kind === 'verification').length, migrated ? 2 : 1);
    if (migrated) assert.equal((await retry()).ok, false);
    await current().close();
    reopen();
    const approve = () => current().decide(projectRoot, view.id, view.approval.id, 'approve', '', ports);
    const drift = structuredClone(task);
    drift.jobs.at(-1).exploration.teams[0].budgets[first].bytes--;
    ledger.update(projectRoot, () => drift);
    assert.equal((await approve()).ok, false);
    assert.deepEqual(read(), drift);
    ledger.update(projectRoot, () => task);
    if (migrated) {
      scope.grants.delete(scope.target);
      assert.equal((await approve()).ok, false);
      assert.deepEqual(read(), task);
      scope.grants.set(scope.target, 'scope');
    }
    const decision = await approve();
    assert.ok(decision.ok, decision.message);
    const final = await waitFor(row => !!row.receipt);
    assert.deepEqual([...final.receipt.files].sort(), Object.keys(sample.files).sort());
    for (const [path, text] of Object.entries(sample.files))
      assert.equal(sha(await readFile(join(projectRoot, path))), sha(text));
    assert.equal(read().jobs.filter(row => row.kind === 'verification').length, migrated ? 2 : 1);
    t.diagnostic(JSON.stringify({ mode, team: group.binding.teamId, deadline, attempt: job.attempt, id: job.id,
      sessions: history, budget: group.budgets[first], added: charges.get(first), voided: 6,
      saved: group.rows.length, audit: group.seal, receipt: receiptDigest(final.receipt), files: final.receipt.files }));
    return true;
  }

  return {
    ...(migrated ? originalCard(false, migrate) : { newOrder: true, check }),
    configure(_ports, _trace, context) {
      if (mode === 'stalled') priorRelease({ ...context, t }, undefined, true);
    },
    expectedStop: invalid, review,
    prepare(sample) {
      if (large) {
        for (let i = 0; i < 8; i++) sample.files[entry] += '\n// position-' + i + '- page-progress-' + i + '-';
        sample.files['rate.cjs'] += '\n// ' + 'material-取证'.repeat(7200);
      } else {
        sample.plan.reviewTeams = [{ id: 'primary', duty: 'Check the debit', criterionIds: [first] },
          { id: 'secondary', duty: 'Review the import', criterionIds: ['AC-2'] }];
      }
    },
  };
}

export function ackCase(t, mode) {
  return exercise(t, 'ack-' + mode, replay(mode, t));
}
