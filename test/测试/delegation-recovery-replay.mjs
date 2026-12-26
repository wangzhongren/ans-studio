import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { DirectDeliveryService } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { feedbackCase } from './review-feedback-replay.mjs';

// The shared replay produces both older seals and a real 29-lookup failed attempt.
// Only the legacy model notice is injected, while the isolated host is closed.
export function oldCard(t, route) {
  return feedbackCase(t, route, async context => {
    const { read, current, ports, projectRoot, selection, ledger, status, frozen, reopen, denied } = context;
    const approvalId = frozen.approval.id;
    const job = frozen.jobs.at(-1);
    const audit = () => read().delegationAudit?.filter(row => row.approvalId === approvalId) ?? [];
    const decisions = () => read().decisions.filter(row => row.id === approvalId);
    const events = [];
    let revision = 1, enabled = true, failure;
    const until = async (label, check) => {
      for (let i = 0; i < 250; ++i) {
        if (failure) throw failure;
        const outcome = check();
        if (outcome) return outcome;
        await delay(100);
      }
      assert.fail(JSON.stringify({ label, events, audit: audit().map(row => row.state) }));
    };
    await current().close();
    const seed = structuredClone(frozen);
    seed.approval.delegation = { reason: 'model-error' };
    assert.deepEqual(Object.keys(seed.approval).sort(), ['delegation','details','id','jobId','kind','options','summary']);
    assert.deepEqual(seed.approval.options.map(row => row.id), ['revise','cancel']);
    assert.equal(DirectDeliveryService.delegationState(seed), 'legacy');
    ledger.update(projectRoot, () => seed);
    reopen();
    ports.decisionMode = () => ({ enabled, revision });
    const options = () => {
      const result = status();
      assert.ok(result.ok, result.code);
      return result.value.decision.options.map(row => row.optionId);
    };
    ports.decide = async request => {
      try {
        assert.equal(request.approval.id, approvalId);
        const claim = audit().at(-1);
        assert.equal(claim.state, 'started');
        assert.equal(claim.attempt, read().approval.delegationAttempt);
        assert.equal(claim.origin, events.length ? 'explicit' : 'legacy');
        assert.equal(decisions().length, 0);
        assert.equal(request.recommendedOption, 'retry');
        assert.deepEqual(request.allowedOptions.map(row => row.id), ['retry']);
        events.push(claim.origin);
        assert.ok(!options().includes('retry'));
        if (route === 'automatic' || claim.origin === 'explicit') return { id: 'retry' };
        await request.modelRecovery().onFailure({ version: 1, category: 'rate-limit', status: 429,
          attempts: 7, replaySafe: true, stopReason: 'deadline', at: Date.now() });
        request.onPending({ reason: 'model-error' });
      } catch (error) {
        failure = error;
        throw error;
      }
    };
    const desktop = async () => (await current().read(projectRoot, ports)).value;
    assert.equal((await desktop()).approval.recommendedOption, 'retry');
    assert.deepEqual(options(), ['revise']);
    assert.deepEqual(read(), seed);
    assert.ok((await current().resume(ports)).ok);
    let pair = [], reasons = {};
    if (route !== 'automatic') {
      await until('ended', () => audit().at(-1)?.state === 'ended');
      const held = read();
      assert.equal(DirectDeliveryService.delegationState(held), 'ended');
      assert.equal(held.jobs.at(-1).attempt, 1);
      const fact = held.modelFailures.find(row => row.target === approvalId).fact;
      assert.deepEqual(fact, { version: 1, category: 'rate-limit', status: 429, attempts: 7,
        replaySafe: true, stopReason: 'deadline', at: Date.now(), runtime: frozen.runtime,
        role: 'chief', stage: 'delegation', next: 'decision', callId: fact.callId });
      assert.ok(fact.callId);
      await current().close();
      reopen();
      const digest = async () => {
        await until('MCP retry', () => options().includes('retry'));
        const view = status().value;
        assert.deepEqual(view.modelFailure, fact);
        assert.deepEqual(view.decision.options.map(row => row.optionId).sort(), ['retry','revise']);
        assert.ok(view.decision.decisionDigest);
        return view.decision.decisionDigest;
      };
      const decide = decisionDigest => current().externalAiDecide({ name: 'ans_decide_task',
        arguments: { taskId: frozen.id, approvalId, optionId: 'retry', decisionDigest } }, selection, 'claude', ports);
      const reject = async (name, stale) => {
        const result = await decide(stale);
        assert.equal(result.ok, false, name);
        assert.ok(result.code);
        reasons[name] = result.code;
        assert.deepEqual(read(), held);
      };
      assert.deepEqual((await desktop()).modelFailure, fact);
      const old = await digest();
      selection.decisionAccess.active = () => false;
      assert.equal(status().ok, false);
      await reject('disconnected', old);
      selection.decisionAccess.active = () => true;
      selection.decisionAccess.id = 'reissued-grant';
      await reject('reissued', old);
      const next = await digest();
      assert.notEqual(old, next);
      enabled = false;
      ++revision;
      assert.ok((await current().resume(ports)).ok);
      assert.ok(!options().includes('retry'));
      enabled = true;
      ++revision;
      assert.ok((await current().resume(ports)).ok);
      await reject('switched', next);
      const fresh = await digest();
      assert.notEqual(next, fresh);
      assert.deepEqual(read(), held);
      assert.deepEqual(events, ['legacy']);
      if (route === 'explicit') {
        const retry = () => current().decide(projectRoot, frozen.id, approvalId, 'retry-delegation', '', ports);
        pair = await Promise.all([retry(), retry()]);
        assert.equal((await decide(fresh)).ok, false);
      } else {
        pair = await Promise.all([decide(fresh), decide(fresh)]);
      }
      assert.equal(pair.filter(row => row.ok).length, 1);
      t.diagnostic(JSON.stringify({ route, fact, reasons, choices: pair.map(row => row.ok) }));
    }
    await until('settled', () => decisions().length);
    delete ports.decide;
    assert.deepEqual(events, route === 'explicit' ? ['legacy','explicit'] : ['legacy']);
    assert.deepEqual(decisions().map(row => row.actor), [route === 'mcp' ? 'mcp' : 'delegated']);
    const marker = read().jobs.at(-1).verifierReviewRetry;
    assert.equal(marker.feedback.seal, job.exploration.seal);
    assert.deepEqual(marker.previous, job.exploration);
    assert.equal((await current().decide(projectRoot, frozen.id, approvalId, 'retry', '', ports)).ok, false);
    t.diagnostic(JSON.stringify({ route, denied, events, audit: audit().map(row => [row.origin, row.state]),
      actor: decisions()[0].actor, id: job.id, seal: marker.feedback.seal,
      prior: frozen.jobs.filter(row => row.kind === 'verification').slice(0,-1).map(row =>
        [row.id, row.attempt, row.exploration.seal, row.exploration.rows.map(item => item.status)]) }));
  });
}
