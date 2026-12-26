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
import { DirectDeliveryService, enqueue, readPlan, receiptDigest, reviewProgressValid } from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { DirectReviewProgress, DirectReviewOffer, DirectPlanningRound, DirectReviewAckCall,
  DirectReviewAckTurn } from '../../src/model/direct-delivery.ts';
import { VERIFIER_REVIEW_WAIT_MESSAGE } from '../../src/model/runtime.ts';
import { stable } from '../../app/desktop/direct-delivery-file-store.ts';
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

test('T1.0 L • one planning round, out-of-order progress survives restart, late results fail closed', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teams-plan-'));
  const first = new DirectDeliveryService(root);
  const second = new DirectDeliveryService(root);
  t.after(async () => { first.dispose(); second.dispose(); await fs.rm(root, { recursive: true, force: true }); });
  const value = first.start(root, 'fixture', 'demo', { id: 'plan', text: 'test' });
  const planning = first.modify(value, row => {
    const job = row.jobs[0]!;
    Object.assign(job, { status: 'active', attempt: 1, lease: randomUUID() });
    DirectDeliveryService.savePlanningRound(row, job, { inputDigest: receiptDigest(row.inputs), deadline: Date.now() + 60000,
      branches: ['review','design'].map(id => ({ id, question: id, status: 'active', startedAt: Date.now() })) });
  });
  const write = (round: DirectPlanningRound, i: number) => second.modify(planning, row => {
    const { seal, ...next } = structuredClone(round);
    Object.assign(next.branches[i]!, { status: 'done', response: 'results-' + i, endedAt: Date.now() });
    DirectDeliveryService.savePlanningRound(row, row.jobs[0]!, next, seal);
  });
  const original = planning.jobs[0]!.planningRound!;
  const after = write(original, 1);
  assert.throws(() => write(original, 0));
  const combined = write(after.jobs[0]!.planningRound!, 0);
  assert.deepEqual(combined.jobs[0]!.planningRound!.branches.map(row => row.response), ['results-0','results-1']);
  assert.equal(combined.jobs[0]!.response, undefined);
  assert.throws(() => first.modify(combined, row => { row.jobs[0]!.planningRound!.branches.pop(); }));
});

test('feedback L • sealed refusal at 134999ms renews the original job once and preserves the first budget', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'feedback-renew-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = 'AC-1', progressAt = Date.now() - 900000;
  const plan = readPlan(JSON.stringify({ schemaVersion: 1, objectives: ['Check'], outOfScope: [],
    roles: [{ id: 'maker', duty: 'Implement', writePaths: ['main.js'] }],
    workItems: [{ id: 'build', roleId: 'maker', paths: ['main.js'], dependsOn: [] }],
    acceptance: [{ id, behavior: 'Check', scope: 'verification', capability: 'module-inspection',
      source: 'candidate-file', evidence: ['file'], paths: ['main.js'] }] }), () => true, true, 'worker-test/v1', 'initial');
  const snapshot = { id: receiptDigest('candidate'), operationId: 'fixture', files: [] };
  const value: DirectDelivery = { id: 'standalone', identity: 'project', projectRoot: root, requestId: 'one',
    verificationVersion: 3, reviewRule: 3, runtime: 'demo', selfTestProfile: 'worker-test/v1', inputs: [{ id: 'one', text: 'verify' }],
    base: snapshot, integrated: { snapshot, itemIds: ['build'] }, contract: { value: plan.contract, digest: plan.digest, decisionId: 'signed' },
    jobs: [], decisions: [{ id: 'signed', actor: 'customer', option: 'approve', at: new Date(progressAt - 2000).toISOString() }] };
  const job = enqueue(value, 'verification', 'verifier', 'verify', { baseId: snapshot.id });
  assert.match(job.id, /^feedback-/);
  delete job.feedbackRule;
  Object.assign(job, { id: 'receipt-' + randomUUID(), status: 'active', attempt: 1, lease: 'old', reviewDeadline: 0 });
  const pack = { id, bytes: 32000, sessionId: 'read', turnId: 'first', delivered: true, attempt: 1, digest: receiptDigest('pack') };
  const turn = { id, sessionId: pack.sessionId, turnId: pack.turnId, confirmed: true, digest: pack.digest };
  const message = JSON.stringify({ id, reason: 'invalid reference', action: 'read again' });
  const refusals: DirectReviewAckCall[] = Array.from({ length: 4 }, (_, i) => ({ id, turnId: turn.turnId,
    callId: 'old-' + i, requestId: 'r-' + i, category: i === 3 ? 'submit' : 'lookup', digest: receiptDigest(i),
    ok: false, message, bytes: Buffer.byteLength(message), result: fileDigest(message) }));
  const bytes = pack.bytes + 4 * Buffer.byteLength(message);
  const group = { version: 3 as const, rule: 3 as const, ackRule: 1 as const, receiptRule: 1 as const, attempt: 1,
    fingerprint: receiptDigest('evidence'), startedAt: progressAt, progressAt, deadline: 0, seal: '',
    binding: { version: 3 as const, projectId: value.identity, taskId: value.id, revisionId: null, jobId: job.id,
      attempt: 1, candidateId: snapshot.id, contractDigest: plan.digest, rule: 3 as const, ackRule: 1 as const, receiptRule: 1 as const, teamId: 'review-all' },
    budgets: { [id]: { bytes, calls: 4, lookups: 3, stalled: 4 } }, packages: [pack], turns: [turn],
    calls: refusals, rows: [], submissions: [], pending: [id], stop: 'budget' as const };
  group.seal = receiptDigest({ ...group, seal: undefined });
  const state = DirectDeliveryService.mergeReviewTeam(value, job, group);
  delete job.lease;
  job.status = 'attention';
  job.detail = 'stopped';
  job.failures = [{ attempt: 1, at: new Date(progressAt + 134999).toISOString(), detail: job.detail }];
  const card = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  value.approval = { kind: 'issue', jobId: job.id, id: card, summary: job.detail,
    options: [{ id: 'revise', label: 'revise', requiresDetail: true }, { id: 'cancel', label: 'end' }] };
  const ledger = createDirectDeliveryLedger(root);
  try { ledger.create(root, value.requestId, value); } finally { ledger.close(); }
  const first = new DirectDeliveryService(root), second = new DirectDeliveryService(root);
  try {
    const offer: DirectReviewOffer = { label: 'continue', feedback: { feedbackRule: 1, seal: state.seal,
      authorizationDigest: receiptDigest('authorized'), basisDigest: receiptDigest('current evidence') } };
    assert.ok(DirectDeliveryService.verifierFeedbackCandidate(value, job));
    assert.equal(DirectDeliveryService.reviewApproval(value, offer)?.recommendedOption, 'retry');
    assert.equal(first.current(root)!.jobs.length, 1);
    const stale = structuredClone(value);
    stale.jobs[0]!.failures![0]!.at = new Date(progressAt + 600000).toISOString();
    assert.equal(DirectDeliveryService.verifierFeedbackCandidate(stale, stale.jobs[0]!), false);
    const decide = (service: DirectDeliveryService) => service.decide(value, card, 'retry', '', 'delegated',
      () => assert.fail(), undefined, state.seal, offer);
    const queued = decide(first);
    assert.throws(() => decide(second));
    assert.equal(queued.jobs.length, 1);
    assert.equal(queued.jobs[0]!.id, job.id);
    assert.deepEqual(queued.jobs[0]!.verifierReviewRetry!.previous, state);
    assert.equal(queued.jobs[0]!.feedbackRule, 1);
    assert.throws(() => second.modify(queued, row => { delete row.jobs[0]!.feedbackRule; }));
    assert.throws(() => second.modify(queued, row => { delete row.decisions.at(-1)!.verifierReviewRetry!.feedbackDigest; }));
    assert.throws(() => second.modify(queued, row => { row.jobs[0]!.verifierReviewRetry!.previous.budgets[id]!.stalled--; }));
    const claimed = second.modify(second.current(root)!, row => Object.assign(row.jobs[0]!, { attempt: 2, lease: randomUUID(), status: 'active' }));
    const stamp = Date.now();
    const feedback = JSON.stringify({ kind: 'arguments', field: 'refs[1].end', reason: '结束行错误', action: '使用新调用号修正' });
    const feedbackDigest = fileDigest(feedback), code = 'invalid-arguments';
    const calls: DirectReviewAckCall[] = Array.from({ length: 5 }, (_, i) => {
      const argumentDigest = receiptDigest(['new', i]);
      return { id, turnId: 'second', callId: 'new-' + i, category: 'submit', code, feedback,
        argumentDigest, feedbackDigest, bytes: Buffer.byteLength(feedback), digest: receiptDigest(['submit', code, argumentDigest, feedbackDigest]) };
    });
    const renewed = { ...group, stop: undefined, attempt: 2, feedbackRule: 1 as const, startedAt: stamp, progressAt: stamp,
      binding: { ...group.binding, attempt: 2, feedbackRule: 1 as const },
      budgets: { [id]: { bytes: bytes + pack.bytes + 5 * Buffer.byteLength(feedback), calls: 9, lookups: 3, stalled: 9 } },
      packages: [pack, { ...pack, attempt: 2, sessionId: 'new', turnId: 'second' }],
      turns: [{ ...turn, sessionId: 'new', turnId: 'second' }], calls };
    const save = (team: typeof renewed) => second.modify(claimed, row => {
      team.seal = receiptDigest({ ...team, seal: undefined });
      DirectDeliveryService.mergeReviewTeam(row, row.jobs[0]!, team, group.seal);
    });
    for (const patch of [{ feedback: feedback + ' ' }, { feedbackDigest: receiptDigest('forged') },
      { argumentDigest: receiptDigest('other') }, { bytes: feedback.length }, { callId: calls[1]!.callId }]) {
      const bad = structuredClone(renewed);
      Object.assign(bad.calls[0]!, patch);
      assert.throws(() => save(bad));
    }
    const altered = structuredClone(renewed);
    altered.budgets[id].stalled--;
    assert.throws(() => save(altered));
    const saved = save(renewed);
    assert.ok(reviewProgressValid(saved, saved.jobs[0]!));
    assert.equal(saved.jobs[0]!.attempt, 2);
    assert.deepEqual(saved.jobs[0]!.verifierReviewRetry!.previous, state);
  } finally { first.dispose(); second.dispose(); }
});

test('receipts L • a generic expired review can be archived once and its replacement survives restart', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'receipt-retry-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = 'AC-1';
  const plan = readPlan(JSON.stringify({ schemaVersion: 1, objectives: ['Check'], outOfScope: [],
    roles: [{ id: 'maker', duty: 'Implement', writePaths: ['main.js'] }],
    workItems: [{ id: 'build', roleId: 'maker', paths: ['main.js'], dependsOn: [] }],
    acceptance: [{ id, behavior: 'Check', scope: 'verification', capability: 'module-inspection',
      source: 'candidate-file', evidence: ['file'], paths: ['main.js'] }] }), () => true, true, 'worker-test/v1', 'initial');
  const deadline = Date.now() - 47;
  const snapshot = { id: receiptDigest('candidate'), operationId: 'fixture', files: [] };
  const value: DirectDelivery = { id: 'old-review', identity: 'project', projectRoot: root, requestId: 'one',
    verificationVersion: 3, reviewRule: 3, runtime: 'demo', selfTestProfile: 'worker-test/v1', inputs: [{ id: 'one', text: 'verify' }],
    base: snapshot, integrated: { snapshot, itemIds: ['build'] }, contract: { value: plan.contract, digest: plan.digest, decisionId: 'signed' },
    jobs: [], decisions: [{ id: 'signed', actor: 'customer', option: 'approve', at: new Date(deadline - 700000).toISOString() }] };
  const job = enqueue(value, 'verification', 'verifier', 'verify', { baseId: snapshot.id });
  delete job.receiptRule;
  delete job.feedbackRule;
  Object.assign(job, { id: '00000000-0000-7000-a000-000000000001', status: 'active', attempt: 1, lease: 'old', reviewDeadline: deadline });
  const pack = { id, bytes: 32000, sessionId: 'read', turnId: 'first', delivered: true, attempt: 1, digest: receiptDigest('pack') };
  const group = { version: 3 as const, rule: 3 as const, ackRule: 1 as const, attempt: 1, fingerprint: receiptDigest('evidence'),
    binding: { version: 3 as const, projectId: value.identity, taskId: value.id, revisionId: null, jobId: job.id,
      attempt: 1, candidateId: snapshot.id, contractDigest: plan.digest, rule: 3 as const, ackRule: 1 as const, teamId: 'review-all' },
    turns: [{ id, sessionId: pack.sessionId, turnId: pack.turnId, confirmed: true, digest: pack.digest }], seal: '', deadline,
    budgets: { [id]: { bytes: pack.bytes, calls: 0, lookups: 0, stalled: 0 } }, packages: [pack],
    calls: [], rows: [], submissions: [], pending: [id], stop: 'timeout' as const };
  group.seal = receiptDigest({ ...group, seal: undefined });
  const state = DirectDeliveryService.mergeReviewTeam(value, job, group);
  delete job.lease;
  job.status = 'attention';
  job.detail = 'time elapsed';
  job.failures = [{ attempt: 1, at: new Date().toISOString(), detail: job.detail }];
  const card = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  value.approval = { kind: 'issue', jobId: job.id, id: card, summary: job.detail,
    options: [{ id: 'revise', label: 'revise', requiresDetail: true }, { id: 'cancel', label: 'end' }] };
  const ledger = createDirectDeliveryLedger(root);
  try { ledger.create(root, value.requestId, value); } finally { ledger.close(); }
  const first = new DirectDeliveryService(root), second = new DirectDeliveryService(root);
  try {
    const offer: DirectReviewOffer = { label: 'continue', receipt: { receiptRule: 1, seal: state.seal,
      authorizationDigest: receiptDigest('authorized'), basisDigest: receiptDigest('current evidence') } };
    assert.ok(DirectDeliveryService.verifierReceiptCandidate(value, job));
    assert.equal(DirectDeliveryService.reviewApproval(value, offer)?.recommendedOption, 'retry');
    assert.equal(first.current(root)!.jobs.length, 1);
    const early = structuredClone(value);
    early.jobs[0]!.failures![0]!.at = new Date(deadline - 1).toISOString();
    assert.equal(DirectDeliveryService.verifierReceiptCandidate(early, early.jobs[0]!), false);
    const decide = (service: DirectDeliveryService) => service.decide(value, card, 'retry', '', 'delegated',
      () => assert.fail(), undefined, state.seal, offer);
    const queued = decide(first);
    assert.throws(() => decide(second));
    assert.equal(queued.jobs.length, 2);
    assert.equal(queued.jobs[0]!.status, 'done');
    assert.equal(queued.jobs[1]!.receiptSourceId, job.id);
    assert.equal(queued.jobs[1]!.receiptRule, 1);
    assert.deepEqual(Reflect.get(queued.jobs[0]!, 'exploration'), state);
    assert.throws(() => second.modify(queued, row => { delete row.jobs[0]!.receiptReplacementId; }));
    assert.throws(() => second.modify(queued, row => { delete row.jobs[1]!.receiptSourceId; }));
    assert.throws(() => second.modify(queued, row => {
      delete row.jobs[0]!.receiptReplacementId;
      delete row.jobs[1]!.receiptSourceId;
      delete row.decisions.at(-1)!.verifierReceiptRetry;
    }));
    assert.throws(() => second.modify(queued, row => { row.decisions.at(-1)!.verifierReceiptRetry!.basisDigest = receiptDigest('changed'); }));
    assert.throws(() => second.modify(queued, row => { row.jobs[0]!.failures![0]!.detail = 'changed'; }));
    const claimed = second.modify(second.current(root)!, row => Object.assign(row.jobs[1]!, { attempt: 1, lease: randomUUID(), status: 'active' }));
    assert.equal(claimed.jobs[1]!.reviewDeadline, 0);
    assert.equal(claimed.jobs[0]!.reviewDeadline, deadline);
  } finally { first.dispose(); second.dispose(); }
});

test('T1.0 L • old empty-items conflict requires both journals and one original approval across restart', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teams-binding-'));
  const plan = readPlan(JSON.stringify({ schemaVersion: 1, objectives: ['Check'], outOfScope: [],
    roles: [{ id: 'maker', duty: 'Implement', writePaths: ['main.js'] }],
    workItems: [{ id: 'build', roleId: 'maker', paths: ['main.js'], dependsOn: [] }],
    acceptance: [{ id: 'AC-1', behavior: 'Check', scope: 'verification', capability: 'module-inspection',
      source: 'candidate-file', evidence: ['file'], paths: ['main.js'] }] }), () => true, true, 'worker-test/v1');
  const now = Date.now();
  const at = (n: number) => new Date(now + n).toISOString();
  const snapshot = { id: receiptDigest('candidate'), operationId: 'fixture', files: [] };
  const value: DirectDelivery = { id: 'legacy', identity: 'original', projectRoot: root, requestId: 'one',
    verificationVersion: 3, runtime: 'demo', selfTestProfile: 'worker-test/v1', inputs: [{ id: 'one', text: 'verify' }],
    base: snapshot, integrated: { snapshot, itemIds: ['build'] }, contract: { value: plan.contract, digest: plan.digest, decisionId: 'signed' },
    jobs: [], decisions: [{ id: 'signed', actor: 'customer', option: 'approve', at: at(-6000) }] };
  const job = enqueue(value, 'verification', 'verifier', 'verify', { baseId: snapshot.id });
  const id = 'AC-1';
  const journal = (attempt: number) => {
    const binding = { version: 3 as const, projectId: value.identity, taskId: value.id, revisionId: null, jobId: job.id,
      attempt, candidateId: snapshot.id };
    const state = { version: 3 as const, attempt, deadline: now + (attempt === 1 ? 595000 : 598000), binding,
      ...(attempt === 2 && { rule: 2 as const }), seal: '', fingerprint: receiptDigest('frozen'), pending: [id],
      budgets: { [id]: { calls: attempt * 4, lookups: attempt * 4, bytes: attempt === 1 ? 35497 : 68410, stalled: 4 } },
      packages: Array.from({ length: attempt }, (_, i) => ({ id, attempt: i+1, turnId: 't'+i, delivered: true,
        digest: receiptDigest(i), bytes: i ? 32093 : 32000 })), stop: 'budget' as const, submissions: [], rows: [],
      turns: [{ turnId: 't'+(attempt-1), confirmed: true }],
      calls: Array.from({ length: 4 }, (_, i) => ({ turnId: 't'+(attempt-1), category: 'lookup', id, ok: false,
        callId: 'c'+i, requestId: 'r'+i, message: 'invalid', digest: receiptDigest(stable([binding,'verify_list',{ id: 'index', items: [] }])) })) };
    state.seal = receiptDigest({ ...state, seal: undefined });
    return state satisfies DirectReviewProgress;
  };
  const previous = journal(1), second = journal(2);
  const approvalId = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  const recount = { rule: 2 as const, id, seal: previous.seal, fingerprint: previous.fingerprint,
    budgets: { [id]: { ...previous.budgets[id], stalled: 0 } } };
  const prior = { id: approvalId, option: 'retry', actor: 'delegated' as const, at: at(-3000) };
  job.failures = [1,2].map(attempt => ({ attempt, detail: 'stopped', at: at(attempt === 1 ? -4000 : -1000) }));
  const recountDigest = receiptDigest(['review-progress/v2', value.identity, value.id, value.revisionId, job.id, job.contractDigest,
    job.baseId, job.failures[0], recount, value.decisions, prior]);
  value.decisions.push({ ...prior, verifierReviewRetry: { jobId: job.id, seal: previous.seal, recountDigest } });
  job.verifierReviewRetry = { approvalId, previous, recount };
  Object.assign(job, { exploration: second, status: 'attention', attempt: 2, detail: 'stopped', reviewDeadline: second.deadline });
  const card = receiptDigest([value.id, job.id, 'recovery', 2, 2]);
  value.approval = { kind: 'issue', jobId: job.id, id: card, summary: 'stopped',
    options: [{ id: 'revise', label: 'revise', requiresDetail: true }, { id: 'cancel', label: 'end' }] };
  const ledger = createDirectDeliveryLedger(root);
  try { ledger.create(root, value.requestId, value); } finally { ledger.close(); }
  const service = new DirectDeliveryService(root), restart = new DirectDeliveryService(root);
  t.after(async () => { service.dispose(); restart.dispose(); await fs.rm(root, { recursive: true, force: true }); });
  const authorizationDigest = receiptDigest(['fixture', 'authorized']);
  const offer: DirectReviewOffer = { binding: { rule: 3, seal: second.seal, previousSeal: previous.seal, authorizationDigest }, label: 'retry' };
  const invalid = { ...offer, binding: { ...offer.binding, authorizationDigest: '' } };
  assert.equal(DirectDeliveryService.reviewApproval(value, invalid)?.recommendedOption, undefined);
  assert.throws(() => service.decide(value, card, 'retry', '', 'delegated', () => assert.fail(), undefined, second.seal, invalid));
  assert.equal(DirectDeliveryService.reviewApproval(value, offer)?.recommendedOption, 'retry');
  assert.equal(service.current(root)!.jobs.length, 1);
  const corrupt = structuredClone(value);
  corrupt.decisions[0]!.option = 'cancel';
  assert.equal(DirectDeliveryService.verifierBindingCandidate(corrupt, corrupt.jobs[0]!), false);
  const issue = () => service.decide(value, card, 'retry', '', 'delegated', () => assert.fail(), undefined, second.seal, offer);
  const queued = issue();
  assert.throws(issue);
  assert.equal(queued.jobs.length, 2);
  assert.equal(queued.jobs[0]!.status, 'done');
  const next = queued.jobs[1]!;
  assert.equal(next.reviewRule, 3);
  assert.equal(next.reviewSourceId, job.id);
  assert.equal(next.reviewDeadline, undefined);
  assert.equal(next.attempt, 0);
  assert.equal(DirectDeliveryService.reviewTeams(queued, next)[0]!.id, 'review-all');
  assert.equal(restart.current(root)!.decisions.at(-1)!.verifierBindingRetry!.authorizationDigest, authorizationDigest);
  assert.throws(() => restart.modify(queued, row => {
    Reflect.deleteProperty(row.decisions.at(-1)!.verifierBindingRetry!, 'authorizationDigest');
  }));
  assert.throws(() => restart.modify(queued, row => {
    row.decisions.at(-1)!.verifierBindingRetry!.authorizationDigest = receiptDigest('other');
  }));
  assert.throws(() => restart.modify(queued, row => { delete row.jobs[0]!.reviewReplacementId; }));
  assert.throws(() => restart.modify(queued, row => { row.jobs[0]!.failures![1]!.detail = 'changed'; }));
  const claimed = restart.modify(queued, row => Object.assign(row.jobs[1]!, { attempt: 1, lease: randomUUID(), status: 'active' }));
  assert.equal(claimed.jobs[1]!.reviewDeadline, 0);
  assert.equal(claimed.jobs[1]!.receiptRule, 1);
  assert.throws(() => restart.modify(claimed, row => { delete row.jobs[1]!.receiptRule; }));
  assert.equal(DirectDeliveryService.verifierBindingCandidate(claimed, claimed.jobs[0]!), false);
  assert.equal(claimed.jobs[1]!.ackRule, 1);
  assert.throws(() => restart.modify(claimed, row => { delete row.jobs[1]!.ackRule; }));

  await t.test('T1.1 R1/R2 • sealed legacy delivery loss permits one same-job renewal', async () => {
    // Reconstruct the pre-upgrade UUIDv8 origin in a separate temporary ledger.
    const archiveRoot = path.join(root, 'before-ack');
    await fs.mkdir(archiveRoot);
    const archive = structuredClone(claimed);
    const old = archive.jobs[0]!, target = archive.jobs[1]!;
    const index = archive.decisions.length - 1;
    const { verifierBindingRetry, ...choice } = archive.decisions[index]!;
    const link = verifierBindingRetry!;
    target.id = old.reviewReplacementId = link.replacementId = '00000000-0000-8000-b000-000000000001';
    delete target.ackRule;
    delete target.receiptRule;
    delete target.feedbackRule;
    target.reviewDeadline = Date.now() + 600_000;
    assert.ok(target.reviewDeadline > second.deadline);
    const { historyDigest: _, ...scope } = link;
    link.historyDigest = receiptDigest(['direct-binding/v3', archive.projectRoot, archive.identity, archive.runtime,
      archive.id, old, archive.decisions.slice(0, index), choice, scope]);
    const pack = { id, bytes: 32000, turnId: 'first', delivered: true, attempt: 1, digest: receiptDigest('pack') };
    const legacy = { version: 3 as const, rule: 3 as const, attempt: 1, fingerprint: receiptDigest('evidence'),
      binding: { ...previous.binding, jobId: target.id, contractDigest: plan.digest, rule: 3 as const, teamId: 'review-all' },
      turns: [{ id, turnId: pack.turnId, confirmed: true, digest: pack.digest }], seal: '', deadline: target.reviewDeadline!,
      budgets: { [id]: { bytes: 34904, calls: 2, lookups: 2, stalled: 0 } }, packages: [pack],
      calls: ['list','search'].map((op, i) => ({ id, turnId: pack.turnId, callId: 'c'+i, requestId: 'r'+i,
        category: 'lookup', digest: receiptDigest(op), result: receiptDigest(i), ok: true, ...(i === 0 && { delivered: true }),
        page: { request: { op, items: [id] } } })), rows: [], submissions: [], pending: [id], stop: 'delivery' as const };
    legacy.seal = receiptDigest({ ...legacy, seal: undefined });
    const state = DirectDeliveryService.mergeReviewTeam(archive, target, legacy);
    const recovery = receiptDigest([archive.id, target.id, 'recovery', 1, 1]);
    target.status = 'attention';
    delete target.lease;
    target.detail = 'interrupted';
    target.failures = [{ attempt: 1, detail: target.detail, at: new Date().toISOString() }];
    archive.approval = { ...value.approval!, jobId: target.id, id: recovery, summary: target.detail };
    const priorLedger = createDirectDeliveryLedger(archiveRoot);
    try { priorLedger.create(root, archive.requestId, archive); } finally { priorLedger.close(); }
    const a = new DirectDeliveryService(archiveRoot), b = new DirectDeliveryService(archiveRoot);
    try {
      assert.equal(DirectDeliveryService.verifierAckCandidate(archive, target), true);
      const renew: DirectReviewOffer = { label: 'continue', ack: { ackRule: 1, seal: state.seal, authorizationDigest } };
      assert.equal(DirectDeliveryService.reviewApproval(archive, renew)?.recommendedOption, 'retry');
      assert.equal(a.current(root)!.decisions.length, archive.decisions.length);
      const decide = (service: DirectDeliveryService, offer = renew) =>
        service.decide(archive, recovery, 'retry', '', 'delegated', () => assert.fail(), undefined, state.seal, offer);
      assert.throws(() => decide(a, { ...renew, ack: { ...renew.ack, authorizationDigest: receiptDigest('revoked') } }));
      const renewed = decide(a);
      assert.throws(() => decide(b));
      assert.equal(renewed.jobs.length, 2);
      assert.equal(renewed.jobs[1]!.id, target.id);
      assert.equal(renewed.jobs[1]!.status, 'queued');
      assert.equal(renewed.jobs[1]!.ackRule, 1);
      assert.deepEqual(renewed.jobs[1]!.verifierReviewRetry!.previous, state);
      assert.ok(reviewProgressValid(renewed, renewed.jobs[1]!));
      assert.throws(() => b.modify(renewed, row => { delete row.decisions.at(-1)!.verifierReviewRetry!.ackDigest; }));
      assert.throws(() => b.modify(renewed, row => { delete row.jobs[1]!.verifierReviewRetry!.ack; }));
      assert.throws(() => b.modify(renewed, row => { row.jobs[1]!.verifierReviewRetry!.previous.budgets[id]!.bytes--; }));
      const resumed = b.modify(b.current(root)!, row => Object.assign(row.jobs[1]!, { status: 'active', attempt: 2, lease: randomUUID() }));
      assert.ok(reviewProgressValid(resumed, resumed.jobs[1]!));
      const next = resumed.jobs[1]!;
      assert.equal(next.verifierReviewRetry!.previous.teams![0]!.budgets[id]!.bytes, 34904);
      assert.equal(second.budgets[id].bytes, 68410);
      const session = { ...legacy, attempt: 2, ackRule: 1 as const, deadline: next.reviewDeadline!,
        binding: { ...legacy.binding, attempt: 2, ackRule: 1 as const }, stop: undefined,
        turns: [] as DirectReviewAckTurn[], calls: [] as DirectReviewAckCall[], packages: [...legacy.packages],
        budgets: structuredClone(legacy.budgets) };
      let lastSeal = legacy.seal;
      const write = () => {
        session.seal = receiptDigest({ ...session, seal: undefined });
        const saved = b.modify(resumed, row => {
          DirectDeliveryService.mergeReviewTeam(row, row.jobs[1]!, session, lastSeal);
        });
        lastSeal = session.seal;
        return saved;
      };
      write();
      for (let i = 0; i < 6; i++) {
        const sessionId = 'session-' + i, turnId = 'turn-' + i;
        const turn: DirectReviewAckTurn = { sessionId, turnId, id, digest: pack.digest, confirmed: true };
        session.turns.push(turn);
        const resend = { ...pack, sessionId, turnId, attempt: 2 };
        session.packages.push(resend);
        const count = session.budgets[id];
        count.bytes += resend.bytes;
        const query: DirectReviewAckCall = { id, turnId, callId: 'read', requestId: 'read', digest: receiptDigest(i),
          category: 'lookup', page: { request: { op: 'read', items: [id] } }, result: receiptDigest('fresh'+i), bytes: 2048, ok: true };
        session.calls.push(query);
        count.bytes += query.bytes;
        count.calls++;
        count.lookups++;
        write();
        const wait: DirectReviewAckCall = { id, turnId, callId: 'early', category: 'submit', code: 'waiting-delivery',
          waitingFor: { requestId: 'read', callId: 'read' }, argumentDigest: receiptDigest('early'), digest: receiptDigest('wait'),
          bytes: Buffer.byteLength(VERIFIER_REVIEW_WAIT_MESSAGE) };
        session.calls.push(wait);
        count.bytes += wait.bytes;
        count.calls++;
        count.stalled++;
        write();
        query.delivered = true;
        query.deliveredAfter = session.calls.length;
        count.stalled = 0;
        write();
        const lost: DirectReviewAckCall = { ...query, callId: 'lost', requestId: 'lost', delivered: undefined, deliveredAfter: undefined };
        session.calls.push(lost);
        count.bytes += lost.bytes;
        count.calls++;
        count.lookups++;
        write();
        turn.isolated = true;
        lost.voided = true;
        count.stalled++;
        write();
      }
      assert.ok(session.budgets[id].bytes > 96 * 1024);
      const restored = a.current(root)!;
      assert.ok(reviewProgressValid(restored, restored.jobs[1]!));
      assert.equal(DirectDeliveryService.verifierAckCandidate(restored, restored.jobs[1]!), false);
      session.budgets[id].bytes++;
      assert.throws(write);
      session.budgets[id].bytes--;
      delete session.calls[2]!.voided;
      assert.throws(write);
      session.calls[2]!.voided = true;
      session.calls[1]!.waitingFor!.requestId = 'wrong';
      assert.throws(write);
    } finally { a.dispose(); b.dispose(); }
  });
});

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
