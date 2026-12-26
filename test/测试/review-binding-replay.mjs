import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { originalCard } from './review-progress-replay.mjs';
import { boundReview } from './review-team-replay.mjs';

const issue = view => view.approval?.kind === 'issue';

async function migrate({ t, read, current, reopen, projectRoot, ports, trace, ledger, waitFor, scope }) {
  const second = await waitFor(view => issue(view) && read().jobs.at(-1).attempt === 2);
  await current().close();
  const stopped = read();
  const old = stopped.jobs.at(-1);
  const first = old.verifierReviewRetry.previous;
  const last = old.exploration;
  assert.equal(first.rule, undefined);
  assert.equal(last.rule, 2);
  for (const state of [first, last]) {
    assert.equal(state.stop, 'budget');
    assert.equal(state.pending.length, 27);
    assert.equal(state.pending[0], 'AC-1');
    assert.equal(state.rows.length, 0);
  }
  assert.deepEqual(last.calls.map(row => row.ok), Array(4).fill(false));
  assert.equal(last.budgets['AC-1'].stalled, 4);
  const decide = () => current().decide(projectRoot, second.id, second.approval.id, 'retry', '', ports);
  reopen();
  const denied = [];
  for (const [field, change] of [
    ['candidate', task => { task.integrated.snapshot.id = '0'.repeat(64); }],
    ['first', task => { task.jobs.at(-1).verifierReviewRetry.previous.calls[0].digest = '1'.repeat(64); }],
    ['second', task => { task.jobs.at(-1).exploration.calls[0].digest = '2'.repeat(64); }],
    ['in flight', task => { task.jobs.at(-1).sent = true; }],
  ]) {
    const changed = structuredClone(stopped);
    change(changed);
    ledger.update(projectRoot, () => changed);
    assert.equal((await decide()).ok, false, field);
    assert.deepEqual(read(), changed);
    denied.push(field);
  }
  ledger.update(projectRoot, () => stopped);
  const preview = await current().read(projectRoot, ports);
  assert.equal(preview.value.approval.recommendedOption, 'retry');
  assert.deepEqual(read(), stopped);
  assert.equal(trace.starts.length, 2);
  const grant = scope.grants.get(scope.target);
  scope.grants.delete(scope.target);
  assert.equal((await decide()).ok, false);
  assert.deepEqual(read(), stopped);
  scope.grants.set(scope.target, grant);
  assert.equal((await current().read(projectRoot, ports)).value.approval.recommendedOption, 'retry');
  const decisions = await Promise.all([decide(), decide()]);
  assert.equal(decisions.filter(row => row.ok).length, 1, JSON.stringify(decisions));
  const ready = await waitFor(view => view.approval?.kind === 'delivery');
  const verified = read();
  const [prior, next] = verified.jobs.slice(-2);
  assert.equal(verified.decisions.filter(row => row.verifierBindingRetry).length, 1);
  assert.equal(prior.id, old.id);
  assert.equal(prior.reviewReplacementId, next.id);
  assert.equal(next.reviewSourceId, prior.id);
  assert.deepEqual(prior.exploration, last);
  assert.deepEqual(prior.verifierReviewRetry, old.verifierReviewRetry);
  assert.equal(next.baseId, old.baseId);
  assert.equal(next.attempt, 1);
  assert.equal(next.reviewRule, 3);
  if (next.receiptRule === 1) {
    assert.match(next.id, next.feedbackRule === 1 ? /^feedback-/ : /^receipt-/);
    assert.equal(next.reviewDeadline, 0);
    assert.ok(next.exploration.teams[0].startedAt > old.reviewDeadline - 600000);
  } else assert.ok(next.reviewDeadline > old.reviewDeadline);
  assert.equal(next.exploration.teams.length, 1);
  assert.equal(next.exploration.teams[0].binding.teamId, 'review-all');
  assert.deepEqual(next.exploration.teams[0].packages.map(pack => pack.id), last.pending);
  assert.deepEqual(verified.verification.rows.map(row => row.id), last.pending);
  assert.ok(verified.verification.rows.every(row => row.status === 'pass'));
  assert.equal((await decide()).ok, false);
  await current().close();
  reopen();
  scope.grants.set(scope.target, 'different-grant');
  const changed = await current().decide(projectRoot, ready.id, ready.approval.id, 'approve', '', ports);
  assert.equal(changed.ok, false);
  assert.ok(!read().receipt);
  await assert.rejects(readFile(join(projectRoot, 'exercise.cjs')), { code: 'ENOENT' });
  scope.grants.set(scope.target, grant);
  const sessions = trace.starts.slice(2);
  assert.equal(sessions.length, 2);
  assert.ok(sessions.every(row => row.team === 'review-all' && row.job === next.id));
  assert.deepEqual(sessions.flatMap(row => row.turns), next.exploration.teams[0].turns.map(row => row.turnId));
  const rotated = trace.items.filter(item => sessions[0].turns.includes(item.turnId));
  const tail = rotated.at(-1);
  const before = rotated.slice(0, -1).reduce((sum, item) => sum + item.budget.bytes, 0);
  assert.ok(before < 96 * 1024 && before + tail.bytes >= 96 * 1024, JSON.stringify({ before, tail }));
  t.diagnostic(JSON.stringify({ candidate: old.baseId, first: first.seal, second: last.seal,
    bytes: last.budgets['AC-1'].bytes, denied, revoked: true, changedGrant: changed.code,
    decisions: decisions.map(row => row.ok), old: prior.id, replacement: next.id,
    planned: 1, actual: 1, peak: 1, count: verified.verification.rows.length }));
  return false;
}

export const binding = () => ({ ...originalCard(false, migrate), migrate: true, review: boundReview });
