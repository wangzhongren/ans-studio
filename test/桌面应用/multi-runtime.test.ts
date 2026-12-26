// D1 independent Window evidence. Only temporary fake credentials and injected engines.
import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDesktopInterface } from "../../app/desktop/interface.ts";
import { SessionManager, type SessionManagerDeps, type SessionEventEnvelope } from "../../app/desktop/session.ts";
import { createRuntimeProfiles, getRuntimeConfig, saveRuntimeConfig } from "../../app/desktop/runtime-config.ts";
import { RUNTIME_SETTINGS, type RuntimeSettingField } from "../../src/common/shared/runtime-settings.ts";
import { RUNTIME_LABELS } from "../../src/common/shared/runtime-shared.ts";
import { createMainI18n } from "../../app/desktop/i18n.ts";
import { getSessionHistory } from "../../app/desktop/runtime-history.ts";
import { createCustomerInputChannel, type OperatorExpiredPayload, type OperatorRequestPayload } from "../../app/desktop/customer-input.ts";
import { createShellConfirmPresenter, createDesktopOperatorChannel } from "../../app/desktop/operator-channel.ts";
import { createRoleStateDebouncer } from "../../app/desktop/push-batcher.ts";
import { buildProjectConfig } from "../../app/desktop/project.ts";
import { listProject, type ProjectListing } from "../../src/service/role/resolve-role.ts";
import { createRuntimeAdapterFactory, openRoleSession, type RoleSessionHandle } from "../../src/pipeline/orchestration/run-role.ts";
import type { RuntimeKind, RuntimeProviderFactory, RuntimeProviderOptions, SessionEvent, RuntimeContextSource, CustomerInputRequest, PromptOptions } from "../../src/model/runtime.ts";
import type { OrchestrationEvent, TaskHandback } from "../../src/common/编排/handback.ts";

// Isolate host transport from file proof validation. Persist through JSON and
// run the real Pipeline review guard on every refresh, including partial rows.
import { beginReview, recountReview, replayBindingConflict, teamEvidence, reviewFailure, reviewOf, reviewSession, storeReview, verifyReview } from '../../app/desktop/direct-delivery-session-review.ts';
import { DirectRoleRunError, runDirectRole, type DirectRoleInput } from '../../app/desktop/direct-delivery-roles.ts';
import type { RuntimeModelFailure } from '../../src/model/runtime.ts';
import { runPlanning } from '../../app/desktop/direct-delivery-planning.ts';
import { fileDigest } from '../../app/desktop/direct-delivery-file-store.ts';
import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { SessionEvidence } from '../../app/desktop/direct-delivery-session-evidence.ts';
import type { DirectDelivery, DirectJob, DirectSessionSubmission } from '../../src/model/direct-delivery.ts';
import type { VerifierLegacyReviewEvent, VerifierReviewEvent, VerifierToolArgs } from '../../src/model/runtime.ts';

function reviewFixture(size = 8, count = 2) {
  const items = Array.from({ length: count }, (_, index) => ({ id: 'check-' + index }));
  const job: DirectJob = { id: 'job', kind: 'verification', role: 'verifier', title: 'review', status: 'active',
    attempt: 1, verificationVersion: 3, reviewDeadline: Date.now() + 600000, baseId: 'candidate', contractDigest: 'contract' };
  const value = { identity: 'project', id: 'task', jobs: [job], decisions: [], verificationVersion: 3,
    selfTestProfile: 'worker-test/v1', integrated: { snapshot: { id: 'candidate' } },
    contract: { digest: 'contract', value: { acceptance: items } } } as unknown as DirectDelivery;
  const fingerprint = fileDigest('proofs');
  const evidence = {
    items,
    packageFor(id: string, _binding: unknown, saved: number) {
      return { packet: { id, saved, data: 'a'.repeat(size) }, pages: [{ ref: id, request: { items: [id] } }] };
    },
    submit(args: VerifierToolArgs['verify_submit']) {
      return { ...args, basisDigest: fingerprint };
    },
    prepare(event: Extract<VerifierReviewEvent, { tool: 'verify_read' }>) {
      return { message: JSON.stringify({ text: 'section' + event.args.line }),
        page: { ref: event.callId, digest: fileDigest(String(event.args.line)), request: { ...event.args, op: 'read' } } };
    },
    report(submissions: DirectSessionSubmission[]) {
      return { session: { version: 3, submissions }, rows: submissions.map(({ id, status, detail }) => ({ id, status, detail })),
        summary: 'pass ' + submissions.length + ' · defect 0 · missing 0' };
    },
    blocked() {}, replay() {},
  } as unknown as SessionEvidence;
  const state = beginReview(value, job, evidence, fingerprint, false);
  const save = () => storeReview(job, state);
  const verify = () => verifyReview(value, JSON.parse(JSON.stringify(job)), evidence, fingerprint);
  const session = () => reviewSession(state, evidence, async () => { verify(); return evidence; }, save);
  save();
  const { binding } = state;
  const submit = (index: number): VerifierLegacyReviewEvent => ({
    binding, phase: 'request', requestId: 'request-' + index, callId: 'submit-' + index, tool: 'verify_submit',
    args: { id: items[index]!.id, detail: 'verified', status: 'pass', refs: [{ id: items[index]!.id, use: 'evidence' }] },
  });
  const start = async (turn: string) => {
    const host = session();
    host.started(turn);
    save();
    const exchange = (event: VerifierReviewEvent) => host.verifierReview.exchange(event, turn);
    await exchange({ binding, phase: 'prompt', promptDigest: fileDigest(host.prompt) });
    return { ...host, exchange };
  };
  return { state, job, value, evidence, fingerprint, save, verify, session, submit, start, binding };
}

test('review binds first prompt and persists acceptance before replying with the next unsigned packet', async () => {
  const { state, job, value, evidence, fingerprint, save, verify, session, submit, binding } = reviewFixture();
  const host = session();
  assert.equal(JSON.parse(host.prompt.split('\n').at(-1)!).packet.id, 'check-0');
  host.started('turn');
  save();
  assert.equal(state.delivered.length, 0);
  const exchange = (event: VerifierReviewEvent) => host.verifierReview.exchange(event, 'turn');
  await exchange({ binding, phase: 'prompt', promptDigest: fileDigest(host.prompt) });
  const event = submit(0);
  const reply = await exchange(event);
  assert.equal(reviewOf(job)!.rows.length, 1);
  assert.equal(JSON.parse(reply!.message).packet.id, 'check-1');
  assert.deepEqual(await exchange(event), reply);
  assert.equal(state.budgets['check-0']!.calls, 1);
  assert.equal(state.delivered.length, 1);
  assert.equal(beginReview(value, job, evidence, fingerprint, false).stop, 'delivery');
  await exchange({ ...event, phase: 'delivered' } as VerifierReviewEvent);
  const replay = { ...event, requestId: 'new-transport-id' } as VerifierReviewEvent;
  assert.equal((await exchange(replay))!.message, reply!.message);
  await exchange({ ...replay, phase: 'delivered' } as VerifierReviewEvent);
  assert.equal(state.delivered.length, 2);
  assert.equal(state.budgets['check-1']!.bytes, Buffer.byteLength(reply!.message));
  await exchange(submit(1));
  assert.equal(await host.verifierReview.settled(), undefined);
  assert.equal(verify()!.summary, 'pass 2 · defect 0 · missing 0');
  await assert.rejects(exchange(event));
  state.packages[1]!.digest = '0'.repeat(64);
  save();
  assert.throws(verify);
});

test('review refuses changed prompts, premature and conflicting calls and unknown transport', async () => {
  const f = reviewFixture();
  const host = f.session();
  await assert.rejects(host.verifierReview.exchange({ binding: f.binding, phase: 'prompt', promptDigest: fileDigest('echo') }, 't'));
  assert.equal(f.state.stop, 'delivery');
  assert.equal(f.state.delivered.length, 0);
  const second = reviewFixture();
  const { exchange } = await second.start('t');
  await exchange(second.submit(0));
  await assert.rejects(exchange(second.submit(1)));
  assert.equal(second.state.rows.length, 1);
  assert.equal(second.state.stop, 'delivery');
  const third = reviewFixture();
  const pending = await third.start('t');
  await pending.exchange(third.submit(0));
  await assert.rejects(pending.exchange({ ...third.submit(1), callId: 'submit-0' } as VerifierReviewEvent));
  assert.equal(third.state.stop, 'delivery');
});

test('review counts each local rejection once, empty turns once and only new delivered text resets stalls', async () => {
  const f = reviewFixture();
  const host = await f.start('turn');
  const rejection: VerifierReviewEvent = { binding: f.binding, phase: 'rejected', category: 'lookup',
    code: 'invalid-arguments', callId: 'invalid' };
  await host.exchange(rejection);
  await host.exchange(rejection);
  const b = f.state.budgets['check-0']!;
  assert.equal(b.calls, 1);
  for (let index = 0; index < 2; index++) {
    const event: VerifierReviewEvent = { phase: 'request', callId: 'read' + index, requestId: 'r' + index,
      binding: f.binding, tool: 'verify_read', args: { id: 'document', items: ['check-0'], line: 3 } };
    await host.exchange(event);
    assert.equal(b.stalled, index ? 0 : 1);
    await host.exchange({ ...event, phase: 'delivered' });
    assert.equal(b.stalled, index);
  }
  assert.equal(b.lookups, 3);
  let prompt = await host.verifierReview.settled();
  assert.equal(b.calls, 3);
  for (let i = 0; i < 3; ++i) {
    await host.verifierReview.exchange({ phase: 'prompt', binding: f.binding, promptDigest: fileDigest(prompt!) }, 'empty' + i);
    if (i === 2) await assert.rejects(host.verifierReview.settled());
    else prompt = await host.verifierReview.settled();
  }
  assert.equal(b.calls, 6);
  assert.equal(f.state.stop, 'budget');
  f.verify();
});

test('review rotates at item boundaries and keeps the same deadline and exact byte counts', async () => {
  const f = reviewFixture(34000, 4);
  const host = await f.start('one');
  for (const index of [0, 1, 2]) {
    const call = f.submit(index);
    const answer = await host.exchange(call);
    assert.equal(JSON.parse(answer!.message).rotate, index === 2 ? true : undefined);
    await host.exchange({ ...call, phase: 'delivered' } as VerifierReviewEvent);
  }
  assert.equal(await host.verifierReview.settled(), undefined);
  assert.ok(host.rotate());
  const next = await f.start('two');
  assert.equal(f.state.deadline, f.job.reviewDeadline);
  assert.equal(f.state.budgets['check-3']!.bytes, Buffer.byteLength(next.prompt));
  await next.exchange(f.submit(3));
  assert.equal(f.verify()!.rows.length, 4);
});

test('review preserves blocked decisions outside the report and limits safe retry to proven runtime faults', async () => {
  const f = reviewFixture();
  const host = await f.start('a');
  const conflict = { id: 'check-0', detail: 'inconsistent inputs require a decision', refs: [], status: 'blocked' as const };
  await assert.rejects(host.exchange({ ...f.submit(0), args: conflict } as VerifierReviewEvent));
  assert.equal(f.state.stop, 'blocked');
  assert.equal(f.verify(), undefined);
  assert.equal(f.state.rows.length, 0);
  const safe = new DirectRoleRunError('MODEL_REQUEST_FAILED', false, 'failed',
    { outcome: 'failed', errorCode: 'MODEL_REQUEST_FAILED', replaySafe: true });
  const startup = reviewFixture();
  startup.session();
  reviewFailure(startup.state, safe);
  assert.equal(startup.state.safeToRetry, true);
  const flight = reviewFixture();
  flight.session().started('pending');
  reviewFailure(flight.state, safe);
  assert.equal(flight.state.stop, 'delivery');
  assert.equal(flight.state.safeToRetry, undefined);
  const expired = reviewFixture();
  expired.state.deadline = Date.now();
  assert.throws(expired.session);
  assert.equal(expired.state.stop, 'timeout');
  assert.throws(reviewFixture(48 * 1024).session);
});

test('review replays the archived attempt and carries counters but discards unjudged grants on explicit retry', async () => {
  const f = reviewFixture();
  const host = await f.start('first');
  const call = f.submit(0);
  await host.exchange(call);
  await host.exchange({ ...call, phase: 'delivered' } as VerifierReviewEvent);
  await host.exchange({ phase: 'rejected', callId: 'x', category: 'lookup', code: 'invalid-call', binding: f.binding });
  const error = new DirectRoleRunError('MODEL_REQUEST_FAILED', true, 'failed',
    { outcome: 'failed', errorCode: 'MODEL_REQUEST_FAILED', replaySafe: true });
  reviewFailure(f.state, error);
  f.save();
  assert.equal(f.state.safeToRetry, true);
  const { job, value, evidence, fingerprint } = f;
  const approvalId = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  const at = new Date().toISOString();
  job.failures = [{ at, attempt: 1, detail: 'failed' }];
  job.verifierReviewRetry = { approvalId, previous: structuredClone(f.state) };
  Object.assign(value, { decisions: [{ id: approvalId, option: 'retry', at,
    verifierReviewRetry: { jobId: job.id, seal: f.state.seal } }] });
  job.attempt = 2;
  job.reviewDeadline = Date.now() + 600000;
  const second = beginReview(value, job, evidence, fingerprint, false);
  assert.deepEqual(second.budgets, f.state.budgets);
  assert.equal(second.budgets['check-1']!.stalled, 1);
  assert.deepEqual(second.delivered.map(page => page.ref), ['check-0']);
  assert.equal(second.stop, undefined);
  const persist = () => storeReview(job, second);
  persist();
  const retry = reviewSession(second, evidence, async () => { f.verify(); return evidence; }, persist, job.verifierReviewRetry.previous);
  const binding = retry.verifierReview.binding;
  assert.equal(binding.attempt, 2);
  await retry.verifierReview.exchange({ phase: 'prompt', promptDigest: fileDigest(retry.prompt), binding }, 'retry');
  await retry.verifierReview.exchange({ ...f.submit(1), binding }, 'retry');
  assert.equal(f.verify()!.rows.length, 2);
  assert.equal(second.budgets['check-1']!.calls, 2);
  second.budgets['check-1']!.bytes++;
  persist();
  assert.throws(f.verify);
});

test('legacy review caps lookups including local rejects and stops on the twelfth call across delivered pages', async () => {
  const f = reviewFixture();
  delete f.state.rule;
  f.save();
  const host = await f.start('calls');
  for (let i = 0; i < 4; ++i) {
    const read: VerifierReviewEvent = { phase: 'request', callId: 'call' + i, requestId: 'lookup' + i,
      binding: f.binding, tool: 'verify_read', args: { id: 'document', items: ['check-0'], line: 1 + i } };
    await host.exchange(read);
    await host.exchange({ ...read, phase: 'delivered' });
    if (i === 3) break;
    for (const n of [1, 2]) await host.exchange({ phase: 'rejected', callId: i + '-' + n, binding: f.binding,
      category: 'submit', code: 'invalid-call' });
  }
  const lookup: VerifierReviewEvent = { phase: 'request', callId: 'over', requestId: 'over',
    binding: f.binding, tool: 'verify_read', args: { id: 'document', items: ['check-0'], line: 5 } };
  assert.equal((await host.exchange(lookup))!.ok, false);
  await assert.rejects(host.exchange({ phase: 'rejected', callId: 'last', category: 'lookup',
    code: 'invalid-call', binding: f.binding }));
  assert.equal(f.state.stop, 'budget');
  assert.equal(f.state.budgets['check-0']!.calls, 12);
  assert.equal(f.state.budgets['check-0']!.lookups, 4);
  f.verify();
  const recounted = recountReview(f.value, f.job, f.evidence, f.fingerprint);
  assert.deepEqual(recounted.budgets['check-0'], { ...f.state.budgets['check-0'], lookups: 6 });
});

import { runReviewTeams } from '../../app/desktop/direct-delivery-review-teams.ts';
import { sessionEvidence } from '../../app/desktop/direct-delivery-session-evidence.ts';
import { deriveExecutionContract, criterionFingerprints, DirectDeliveryService, enqueue, settlePlanningContract } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { executionPrompt, recordExecutionBatch, replayExecution } from '../../app/desktop/direct-delivery-execution.ts';
import { attachCommandArtifactEvidence, candidateCommandArtifactReceipts } from '../../app/desktop/direct-delivery-verification.ts';
import type { DurableExecutionContract } from '../../src/model/durable-workflow.ts';

// Isolated frozen file bytes and command receipt matching the file-port tests.
const drawEntry = [
  'import scene',
  'class Recording:',
  '    def draw(self, x):',
  '        if type(x) != int: raise ValueError()',
  '        self.calls.append(x)',
  'rec = Recording()',
  'scene.draw(rec, 5)',
  'assert rec.calls == [5]',
  'print("pixels:", rec.calls[0])',
].join('\n');

function drawInputs(testBody = drawEntry, stdout = 'pixels: 5\n', behavior = 'Measure pixels on stdout',
  sourceText = 'def draw(canvas, x):\n    canvas.draw(x)\n', root = path.resolve(os.tmpdir(), 'isolated-session')) {
  const checked = [['scene.py', sourceText], ['test_scene.py', testBody]]
    .map(([path, text]) => ({ path, text, size: Buffer.byteLength(text), sha256: fileDigest(text) }));
  const files = checked.map(({ path, sha256, size }) => ({ path, sha256, size }));
  const paths = files.map(row => row.path);
  const contract: DurableExecutionContract = {
    schemaVersion: 1, objectives: ['Measure pixels'], outOfScope: [],
    roles: [{ id: 'artist', duty: 'Draw', writePaths: paths }],
    workItems: [{ id: 'draw', roleId: 'artist', paths, dependsOn: [] }],
    acceptance: [
      { id: 'AC-1', behavior, stage: 'A11', capability: 'module-shell', source: 'task-command',
        evidence: ['command-receipt'], workItemId: 'draw' },
      { id: 'AC-2', behavior: 'Inspect business code', stage: 'A12b', capability: 'module-inspection',
        source: 'candidate-file', evidence: ['file'], paths: ['scene.py'] },
      { id: 'AC-3', behavior: 'Check draw arguments', stage: 'A12b', capability: 'module-inspection',
        source: 'candidate-file', evidence: ['file'], paths: ['scene.py'] },
    ],
    reviewTeams: [
    { id: 'behavior', duty: 'Check the call', criterionIds: ['AC-3', 'AC-1'] },
    { id: 'code', duty: 'Read business code', criterionIds: ['AC-2'] },
    ],
  };
  const candidate = { id: receiptDigest(files), files, operationId: 'merge' };
  const binding = { paths, deliveryId: 'task', baseId: 'base', projectRoot: root, workspaceRoot: path.join(root, 'work'),
    taskId: 'worker', operationId: 'worker' };
  const contractDigest = deriveExecutionContract(contract).contractSha256;
  const common = { title: 'draw', role: 'artist', attempt: 1, status: 'done' as const, contractDigest, baseId: 'base' };
  const inputs = files.map(({ path, sha256 }) => ({ path, sha256 }));
  const value: DirectDelivery = { id: 'task', projectRoot: root, identity: 'project', runtime: 'claude', selfTestProfile: 'worker-test/v1',
    requestId: 'request', inputs: [], decisions: [], contract: { value: contract, digest: contractDigest, decisionId: 'plan' },
    integrated: { snapshot: candidate, itemIds: ['draw'] }, jobs: [
      { ...common, id: 'assign', kind: 'assignment', itemIds: ['draw'] },
      { ...common, id: 'worker', kind: 'worker', itemId: 'draw', binding, turnId: 'turn',
        writes: files.map(file => ({ id: file.path, path: file.path, digest: file.sha256, outcome: 'succeeded' })),
        workerReceipt: { binding, id: 'receipt', changes: files.map(file => ({ path: file.path, before: null, after: file.sha256 })) },
        tests: [{ cwd: binding.workspaceRoot, argv: ['python', paths[1]], roleId: 'artist', turnId: 'turn', toolCallId: 'run',
          profile: 'worker-test/v1', inputs, inputPath: paths[1], inputSha256: inputs[1].sha256, commandEvidence: { entries: [inputs[1]] },
          reviewedBy: 'operator', writeAuditPassed: true, strictAudit: { status: 'passed', digest: fileDigest('audit') },
          process: { started: true, transport: { kind: 'direct', executable: path.join(root, 'python'), argv: [paths[1]] } },
          outcome: { exitCode: 0 }, output: { stdout, stderr: 'pixels: 5\n', stdoutTruncated: false, stderrTruncated: false } }] },
      { ...common, id: 'merge', kind: 'integration', workerIds: ['worker'] },
    ] };
  value.verificationVersion = 3;
  value.reviewRule = 3;
  for (const work of value.jobs) work.verificationVersion = 3;
  return { value, common, candidate, binding, checked, contract };
}

async function groupedSession(testBody?: string, stdout?: string, behavior?: string, sourceText?: string, receiptRule?: 1) {
  const { value, common, candidate, binding, checked } = drawInputs(testBody, stdout, behavior, sourceText);
  const job: DirectJob = { ...common, kind: 'verification', role: 'verifier', title: 'check', id: 'verify',
    verificationVersion: 3, reviewRule: 3, status: 'active', lease: 'local', reviewDeadline: Date.now() + 600000,
    baseId: candidate.id };
  if (receiptRule) Object.assign(job, { id: 'receipt-verify', reviewDeadline: 0, ackRule: 1, receiptRule });
  value.jobs.push(job);
  let current = true;
  const open = () => sessionEvidence(value, { project: binding, candidate, checked, dependencyInstalls: [], artifactEvidence: {},
    withArtifacts: rows => rows }, { readCandidate: async () => assert.fail() }, undefined, () => current, true, receiptRule);
  const evidence = await open();

  const options = {
    value, job, evidence, fingerprint: evidence.fingerprint, sameArtifacts: false,
    guard() { assert.ok(current); },
    save(update: (value: DirectDelivery, job: DirectJob) => void) {
      update(value, job);
      return JSON.parse(JSON.stringify(value)) as DirectDelivery;
    },
    refresh: open,
  };
  const verify = () => verifyReview(value, JSON.parse(JSON.stringify(job)), evidence, evidence.fingerprint);
  return { options, verify, job, value, evidence, revoke() { current = false; } };
}

async function ordinaryExecution(t: import('node:test').TestContext, body?: string, stdout?: string, source?: string, behavior?: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-'));
  const service = new DirectDeliveryService(root);
  t.after(() => { service.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
  const fixture = drawInputs(body, stdout, behavior, source, root);
  const { candidate, checked, binding } = fixture;
  const { reviewTeams: _teams, ...base } = fixture.contract;
  const contract: DurableExecutionContract = { ...base, reviewMode: 'execution',
    reviewRisk: { payment: false, access: false, migration: false, requested: false, basis: 'Local drawing' } };
  const digest = deriveExecutionContract(contract).contractSha256;
  const created = service.start(root, 'isolated', 'demo', { id: 'draw', text: 'Draw on a canvas' });
  const pending = service.modify(created, current => {
    const planner = current.jobs.at(-1)!;
    planner.status = 'done';
    settlePlanningContract(current, { contract, digest }, planner.id);
  });
  const value = service.decide(pending, pending.approval!.id, 'approve', '', 'customer', () => assert.fail());
  value.jobs.at(-1)!.status = 'done';
  binding.deliveryId = value.id;
  for (const worker of fixture.value.jobs) value.jobs.push({ ...worker, contractDigest: digest });
  value.integrated = fixture.value.integrated;
  const job = enqueue(value, 'verification', 'review', 'Review', { baseId: candidate.id });
  Object.assign(job, { status: 'active', lease: 'local', attempt: 1 });
  let current = true;
  const open = (order: DirectDelivery, replaced = false) => sessionEvidence(order, { project: binding, candidate, checked,
    dependencyInstalls: [], artifactEvidence: {}, withArtifacts: rows => {
      const receipts = candidateCommandArtifactReceipts(order);
      const physical = receipts.map(({ artifact }) => replaced ? { ...artifact, sha256: fileDigest('different') } : artifact);
      return attachCommandArtifactEvidence(order, rows, receipts, physical);
    } },
    { readCandidate: async () => assert.fail() }, undefined, () => current, true, 1);
  return { job, value, open, evidence: await open(value), candidate: candidate.id, revoke() { current = false; } };
}

test('N execution binds explicit positions to the only cited proof, rejects wrong candidates, missing and duplicate rows, and rechecks originals', async t => {
  const { value, job, evidence, candidate, revoke } = await ordinaryExecution(t);
  const prompt = executionPrompt(value, job, evidence)!;
  const packet = JSON.parse(prompt.split('\n').at(-1)!);
  assert.equal(packet.items.length, 3);
  const location = { path: 'scene.py', use: 'implementation', line: 1, end: 2 };
  const assertion = { path: 'test_scene.py', use: 'assertion', line: 8, end: 8 };
  const result = { path: 'test_scene.py', use: 'result', channel: 'stdout', line: 1, end: 1 };
  const rows = [
    { id: 'AC-1', status: 'pass', detail: 'Observed five pixels', refs: [location, assertion, result] },
    { id: 'AC-2', status: 'pass', detail: 'Draws using the supplied canvas', refs: [location] },
    { id: 'AC-3', status: 'pass', detail: 'Forwards the actual argument', refs: [location] },
  ];
  const send = (rows: unknown[], identity = candidate, input = prompt) =>
    recordExecutionBatch(value, job, evidence, 'draw-1', input, JSON.stringify({ candidate: identity, rows }));
  assert.throws(() => send(rows, 'other'));
  assert.throws(() => send(rows, candidate, prompt.slice(0, -1)));
  assert.throws(() => send(rows.slice(1)));
  assert.throws(() => send([rows[0], rows[1], rows[1]]));
  assert.throws(() => send([{ ...rows[0], evidence: [fileDigest('other')] }, ...rows.slice(1)]));
  for (const refs of [[location], [location, assertion, { ...result, channel: 'stderr' }],
    [location, assertion, { ...result, end: 80 }], [location, assertion, { ...result, path: 'else.py' }],
    [location, assertion, 'r10000'], [location, { ...assertion, line: 9, end: 9 }, result]])
    assert.throws(() => send([{ ...rows[0], refs }, ...rows.slice(1)]));
  assert.equal(job.executionProgress, undefined);
  const progress = send(rows);
  assert.equal(progress.rows[0]!.evidence!.length, 1);
  assert.equal(progress.rows[0]!.evidence![0], evidence.proofs[0]!.proofs.find(row => row.execution)!.id);
  assert.ok(progress.batches[0]!.ranges.some(row => row.line === 8 && row.end === 8));
  assert.throws(() => send(rows));
  assert.equal(executionPrompt(value, job, evidence), undefined);
  replayExecution(value, job, evidence);
  assert.equal(DirectDeliveryService.executionReport(value, job).session, undefined);
  revoke();
  assert.throws(() => replayExecution(value, job, evidence));
});

test('N execution resumes a long line from the last confirmed turn and rejects unseen, partial and changed originals', async t => {
  const output = 'pixels: 5 ' + '🚀'.repeat(15100);
  const fixture = await ordinaryExecution(t, undefined, output);
  let value = fixture.value;
  let evidence = fixture.evidence;
  const refs: string[] = [];
  let joined = '';
  let turns = 0;
  for (;;) {
    const job = value.jobs.at(-1)!;
    const prompt = executionPrompt(value, job, evidence);
    if (!prompt) break;
    const packet = JSON.parse(prompt.split('\n').at(-1)!);
    assert.equal(packet.batch, ++turns);
    const rows = packet.items.map(({ id, final }: { id: string; final: boolean }) => {
      const current = packet.ranges.filter((row: { criterionId: string; channel?: string }) =>
        row.criterionId === id && row.channel !== 'stderr');
      const locations = current.map((row: { id: string }) => row.id);
      if (id === 'AC-1') {
        refs.push(...locations);
        for (const part of current) if (part.channel === 'stdout') {
          assert.equal(part.offset, joined.length);
          joined += part.text;
        }
      }
      return { id, status: final ? 'pass' : 'continue', detail: 'Checked the candidate', refs: final && id === 'AC-1' ? refs : locations };
    });
    const send = (answers: unknown[]) => recordExecutionBatch(value, job, evidence, 'turn-' + turns, prompt,
      JSON.stringify({ candidate: fixture.candidate, rows: answers }));
    if (turns === 1) {
      assert.equal(rows[0]!.status, 'continue');
      assert.throws(() => send([{ ...rows[0], refs: ['r999'] }]));
      assert.throws(() => send([{ ...rows[0], status: 'pass' }]));
    }
    if (rows[0]!.id === 'AC-1' && rows[0]!.status === 'pass')
      assert.throws(() => send([{ ...rows[0], refs: refs.slice(0, -1) }, ...rows.slice(1)]));
    send(rows);
    value = JSON.parse(JSON.stringify(value));
    evidence = await fixture.open(value);
    assert.ok(turns < 15);
  }
  assert.equal(joined, output);
  assert.ok(turns >= 3);
  const job = value.jobs.at(-1)!;
  replayExecution(value, job, evidence);
  const worker = value.jobs.find(item => item.id === 'worker')!;
  worker.tests = worker.tests!.map(row => ({ ...row, output: { ...row.output!, stdout: 'different' } }));
  const changed = await fixture.open(value);
  assert.throws(() => replayExecution(value, job, changed));
});

test('N execution rejects mere printed success and keeps missing evidence separate from a scoped defect', async t => {
  const { value, job, evidence, candidate } = await ordinaryExecution(t, 'print("passed")', 'passed');
  const prompt = executionPrompt(value, job, evidence)!;
  const packet = JSON.parse(prompt.split('\n').at(-1)!);
  const rows = packet.items.map(({ id }: { id: string }) => ({ id, status: 'pass', detail: 'Result',
    refs: packet.ranges.filter((item: { criterionId: string }) => item.criterionId === id).map((item: { id: string }) => item.id) }));
  const send = () => recordExecutionBatch(value, job, evidence, 'actual', prompt, JSON.stringify({ candidate, rows }));
  assert.throws(send);
  rows[0] = { ...rows[0], status: 'missing', detail: 'No effective assertion', refs: [] };
  rows[1] = { ...rows[1], status: 'defect', detail: 'Wrong draw call', repairPaths: ['other.py'] };
  assert.throws(send);
  rows[1].repairPaths = ['scene.py'];
  assert.deepEqual(send().rows.map(row => row.status), ['missing','defect','pass']);
  replayExecution(value, job, evidence);
});


test('N execution matches delivery artifacts to the cited build and rejects ambiguous positions and changed readback', async t => {
  const { value, job, open, candidate } = await ordinaryExecution(t, undefined, undefined, undefined, 'Measure pixels on stdout and deliver draw.zip');
  const worker = value.jobs.find(item => item.id === 'worker')!;
  const testRun = worker.tests![0]!;
  const artifact = { path: 'draw.zip', size: 4, receiptId: fileDigest('build'), sha256: fileDigest('data') };
  worker.tests!.push({ ...testRun, toolCallId: 'build', commandEvidence: { ...testRun.commandEvidence!, artifacts: [artifact] } });
  const evidence = await open(value);
  const prompt = executionPrompt(value, job, evidence)!;
  const packet = JSON.parse(prompt.split('\n').at(-1)!);
  const output = { path: 'test_scene.py', use: 'result', line: 1, end: 1, channel: 'stdout' };
  const submit = (result: object) => {
    const rows = packet.items.map(({ id }: { id: string }) => {
      const refs = packet.ranges.filter((range: { criterionId: string; channel?: string }) =>
        range.criterionId === id && !range.channel).map((range: { id: string }) => range.id);
      if (id === 'AC-1') refs.push(result);
      return { id, status: 'pass', detail: 'Inspected draw behavior', refs };
    });
    return recordExecutionBatch(value, job, evidence, 'artifact', prompt, JSON.stringify({ candidate, rows }));
  };
  const proof = (call: string) => evidence.proofs[0]!.proofs.find(row => row.execution?.toolCallId === call)!.id;
  assert.throws(() => submit(output));
  assert.throws(() => submit({ ...output, proofId: proof('run') }));
  assert.deepEqual(submit({ ...output, proofId: proof('build') }).rows[0]!.evidence, [proof('build')]);
  replayExecution(value, job, evidence);
  const replaced = await open(value, true);
  assert.throws(() => replayExecution(value, job, replaced));
});

type TeamRun = Parameters<typeof runReviewTeams>[0]['run'];
async function groupTurn([session, started]: Parameters<TeamRun>, prompt = session.prompt, index = 0, previousPacket?: object) {
  const { binding, exchange, settled } = session.verifierReview;
  assert.equal(binding.rule, 3);
  const sourceTurnId = binding.teamId + '-' + index;
  started(sourceTurnId);
  const origin = { binding, sourceTurnId };
  await exchange({ ...origin, phase: 'prompt', promptDigest: fileDigest(prompt) }, sourceTurnId);
  const packet = previousPacket ?? JSON.parse(prompt.split('\n').at(-1)!).packet;
  assert.equal(packet.team.id, binding.teamId);
  const invoke = (tool: string, args: object, callId = 'shared', source = sourceTurnId) => {
    const event = { binding, sourceTurnId: source, tool, args, callId, requestId: index + '-' + callId };
    const send = (phase: string) => exchange({ ...event, phase } as VerifierReviewEvent, sourceTurnId);
    return { ask: () => send('request'), ack: () => send('delivered') };
  };
  const pass = invoke('verify_submit', { status: 'pass', detail: 'Checked the actual draw call.', refs: packet.refs });
  return { packet, invoke, pass, settled, sourceTurnId };
}

type AckJournal = ReturnType<typeof beginReview>;
const firstJournal = (job: DirectJob) => reviewOf(job)!.teams![0] as AckJournal;

function localSignal(session: Parameters<TeamRun>[0], sourceTurnId: string, code: 'waiting-delivery' | 'missing-delivery' | 'delivery-conflict',
  callId: string, requestId: string, extra?: string) {
  const { binding, exchange } = session.verifierReview;
  assert.equal(binding.rule, 3);
  return exchange({ phase: 'rejected', binding, sourceTurnId, category: extra === 'pre' ? 'submit' : 'lookup',
    code, callId: extra ?? callId, waitingFor: { callId, requestId },
    ...(extra && { argumentDigest: fileDigest('controlled-' + extra) }) }, sourceTurnId);
}

async function finishTurn(turn: Awaited<ReturnType<typeof groupTurn>>) {
  const answer = await turn.pass.ask();
  assert.ok(answer?.ok, answer?.message ?? 'missing handoff');
  await turn.pass.ack();
  return turn.settled();
}

const slidingGroups = () => groupedSession(undefined, undefined, undefined,
  'def draw(canvas, x):\n    canvas.draw(x)\n' + Array.from({ length: 8 }, (_, i) => '# keyword' + i).join('\n'), 1);

async function feedbackGroups() {
  const data = await slidingGroups();
  Object.assign(data.job, { id: 'feedback-' + randomUUID(), feedbackRule: 1 });
  return data;
}

// The host here consumes a structured diagnostic from the evidence boundary.
// Evidence resolution and model transports have their own end-to-end suites.
const rangeIssue = { kind: 'range', field: 'refs[1].end', reason: '末行越界', action: 'Use 86–172 or read another page.' };
function rejectRange(options: Awaited<ReturnType<typeof feedbackGroups>>['options']) {
  const refresh = options.refresh;
  options.refresh = async () => {
    const source = await refresh();
    return { ...source, submit(args, pages) {
      if (args.detail === 'out of range') throw Object.assign(new Error('internal text'), { issue: rangeIssue });
      return source.submit(args, pages);
    } };
  };
}

test('feedback-v1 same batch waiting, empty turns, repeated reads and explicit refusals remain repairable', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { options, verify, job } = await feedbackGroups();
  rejectRange(options);
  await runReviewTeams({ ...options, async run(...args) {
    const session = args[0];
    let turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') return finishTurn(turn);
    assert.match(session.prompt, /600/);
    assert.doesNotMatch(session.prompt, /连续四次|Four consecutive/);
    for (let n = 1; n <= 5; ++n) {
      const next = await turn.settled();
      turn = await groupTurn(args, next!, n, turn.packet);
    }
    assert.equal(firstJournal(job).budgets['AC-1'].stalled, 5);
    const list = turn.invoke('verify_list', { id: 'index' }, 'list');
    await list.ask();
    for (let i = 0; i < 5; i++) await localSignal(session, turn.sourceTurnId, 'waiting-delivery', 'list', '5-list', 'wait-' + i);
    assert.equal(firstJournal(job).budgets['AC-1'].stalled, 10);
    await list.ack();
    assert.equal(firstJournal(job).budgets['AC-1'].stalled, 0);
    for (let n = 0; n < 3; ++n) {
      const repeat = turn.invoke('verify_list', { id: 'index' }, 'again-' + n);
      await repeat.ask();
      await repeat.ack();
    }
    t.mock.timers.tick(134999);
    const before = firstJournal(job);
    const rejected = turn.invoke('verify_submit', { status: 'pass', detail: 'out of range', refs: turn.packet.refs }, 'bad');
    const message = JSON.stringify(rangeIssue);
    assert.deepEqual(await rejected.ask(), { requestId: '5-bad', ok: false, message });
    const after = firstJournal(job);
    assert.deepEqual(after.delivered, before.delivered);
    assert.equal(after.rows.length, 0);
    assert.equal(after.progressAt, now);
    assert.equal(after.budgets['AC-1'].stalled, 4);
    assert.equal(after.calls.at(-1)!.feedbackDigest, fileDigest(message));
    assert.equal(after.budgets['AC-1'].bytes - before.budgets['AC-1'].bytes, Buffer.byteLength(message));
    assert.equal((await rejected.ask())!.message, message);
    assert.equal(firstJournal(job).seal, after.seal);
    const feedback = JSON.stringify({ ...rangeIssue, kind: 'arguments' });
    const { binding, exchange } = session.verifierReview;
    assert.equal(binding.rule, 3);
    for (let n = 0; n < 5; ++n) {
      const event = { binding, sourceTurnId: turn.sourceTurnId, phase: 'rejected', category: 'submit', callId: 'early-' + n,
        code: 'invalid-arguments', feedback, feedbackDigest: fileDigest(feedback), feedbackBytes: Buffer.byteLength(feedback),
        argumentDigest: fileDigest('args') } as const;
      await exchange(event, turn.sourceTurnId);
      await exchange(event, turn.sourceTurnId);
    }
    assert.equal(firstJournal(job).budgets['AC-1'].stalled, 9);
    assert.equal(firstJournal(job).progressAt, now);
    assert.ok((await turn.pass.ask())?.ok);
    assert.equal(firstJournal(job).rows.length, 1);
    assert.equal(firstJournal(job).calls.at(-1)?.delivered, undefined);
    await turn.pass.ack();
    assert.equal(firstJournal(job).calls.at(-1)?.delivered, true);
    assert.equal(firstJournal(job).turns.at(-1)?.closed, undefined);
    const prompt = await turn.settled();
    await finishTurn(await groupTurn(args, prompt!, 6));
  } });
  assert.equal(verify()?.rows.length, 3);
  const state = firstJournal(job);
  assert.equal(state.progressAt, now + 134999);
  t.diagnostic(JSON.stringify({ empty: 5, waiting: 5, repeats: 3, refusedAtMs: 134999, rejected: 6, saved: state.rows.length }));
});

test('feedback-v1 five isolated lookups after confirmed rejections retain no grants and do not change the clock', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { options, job, verify } = await feedbackGroups();
  rejectRange(options);
  let sessions = 0;
  await runReviewTeams({ ...options, async run(...args) {
    const session = args[0];
    if (session.verifierReview.binding.teamId === 'code') return finishTurn(await groupTurn(args));
    const n = sessions++;
    const turn = await groupTurn(args, session.prompt, n);
    const state = firstJournal(job);
    assert.equal(state.budgets['AC-1'].stalled, n * 2);
    assert.equal(state.progressAt, now);
    assert.equal(state.delivered.filter(page => page.request.op === 'list').length, 0);
    if (n === 5) {
      t.mock.timers.tick(99999);
      const prompt = await finishTurn(turn);
      return finishTurn(await groupTurn(args, prompt!, n + 1));
    }
    t.mock.timers.tick(100000);
    const bad = turn.invoke('verify_submit', { status: 'pass', detail: 'out of range', refs: turn.packet.refs }, 'bad');
    assert.equal((await bad.ask())?.ok, false);
    await turn.invoke('verify_list', { id: 'index' }, 'lost').ask();
    await localSignal(session, turn.sourceTurnId, 'missing-delivery', 'lost', n + '-lost');
    session.verifierReview.isolated!();
  } });
  assert.equal(firstJournal(job).calls.filter(call => call.voided).length, 5);
  assert.equal(firstJournal(job).progressAt, now + 599999);
  assert.equal(verify()?.rows.length, 3);
});

test('feedback-v1 repeated reads stay live at 599.999s and only that group stops at 600s', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { options, verify, job } = await feedbackGroups();
  let late: (() => Promise<unknown>) | undefined;
  let live = false;
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') return finishTurn(turn);
    late = turn.pass.ask;
    for (let i = 0; i <= 6; ++i) {
      if (i) t.mock.timers.tick(i === 6 ? 99999 : 100000);
      const list = turn.invoke('verify_list', { id: 'index' }, 'list-' + i);
      assert.ok((await list.ask())?.ok);
      await list.ack();
    }
    const state = firstJournal(job);
    assert.equal(state.budgets['AC-1'].stalled, 6);
    assert.equal(state.progressAt, now);
    assert.ok(!state.stop && !args[2].aborted && Date.now() === now + 599999);
    live = true;
    t.mock.timers.tick(1);
  } }));
  assert.ok(live);
  assert.equal(Date.now() - now, 600000);
  assert.equal(firstJournal(job).stop, 'timeout');
  assert.ok(reviewOf(job)!.teams![1]!.summary);
  const before = reviewOf(job)!.seal;
  await assert.rejects(late!());
  assert.equal(reviewOf(job)!.seal, before);
  assert.equal(verify(), undefined);
  t.diagnostic(JSON.stringify({ consecutive: 6, liveMs: 599999, stoppedMs: Date.now() - now, stop: firstJournal(job).stop }));
});

test('feedback-v1 upgrades an explicit old rejection without reissuing grants or resetting coverage', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { value, job, options, verify, evidence } = await slidingGroups();
  job.id = 'receipt-' + randomUUID();
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') return finishTurn(turn);
    assert.match(args[0].prompt, /连续四次|Four consecutive/);
    for (let n = 0; n < 4; n++) {
      const list = turn.invoke('verify_list', { id: 'index' }, 'list-' + n);
      await list.ask();
      await list.ack();
    }
    t.mock.timers.tick(134999);
    await turn.invoke('verify_submit', { status: 'pass', detail: 'No refs', refs: [] }).ask();
  } }));
  const original = firstJournal(job);
  assert.equal(original.stop, 'budget');
  assert.equal(original.calls.at(-1)?.ok, false);
  assert.equal(original.calls.at(-1)?.feedbackDigest, undefined);
  assert.equal(original.turns.at(-1)?.closed, undefined);
  assert.equal(original.budgets['AC-1'].stalled, 4);
  assert.equal(verify(), undefined);
  const previous = structuredClone(reviewOf(job)!);
  job.failures = [{ at: new Date().toISOString(), attempt: 1, detail: 'budget' }];
  t.mock.timers.tick(1000000);
  const start = Date.now();
  const approvalId = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  const feedback = { feedbackRule: 1 as const, seal: previous.seal, authorizationDigest: fileDigest('scope'), basisDigest: evidence.fingerprint };
  job.verifierReviewRetry = { approvalId, previous, feedback };
  const choice = { id: approvalId, option: 'retry', actor: 'customer' as const, at: new Date().toISOString() };
  const feedbackDigest = receiptDigest(['direct-feedback/v1', value.projectRoot, value.identity, value.runtime, value.id,
    job.id, job.reviewSourceId, job.receiptSourceId, job.revisionId, job.contractDigest, job.baseId, job.failures[0],
    job.verifierReviewRetry, value.decisions, choice]);
  value.decisions.push({ ...choice, verifierReviewRetry: { jobId: job.id, seal: previous.seal, feedbackDigest } });
  job.attempt = 2;
  job.feedbackRule = 1;
  assert.equal(verify(), undefined);
  await runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    assert.equal(turn.packet.id, 'AC-1');
    assert.match(args[0].prompt, /600/);
    assert.equal(firstJournal(job).startedAt, start);
    assert.equal(firstJournal(job).progressAt, start);
    assert.equal(firstJournal(job).budgets['AC-1'].stalled, 4);
    assert.equal(firstJournal(job).budgets['AC-1'].bytes, original.budgets['AC-1'].bytes + Buffer.byteLength(args[0].prompt));
    assert.ok(firstJournal(job).delivered.every(p => !original.delivered.some(old => old.ref === p.ref)));
    t.mock.timers.tick(599999);
    const list = turn.invoke('verify_list', { id: 'index' }, 'again');
    await list.ask();
    await list.ack();
    assert.equal(firstJournal(job).progressAt, start);
    assert.equal(firstJournal(job).budgets['AC-1'].stalled, 5);
    assert.equal(firstJournal(job).budgets['AC-1'].lookups, 5);
    const prompt = await finishTurn(turn);
    return finishTurn(await groupTurn(args, prompt!, 1));
  } });
  assert.equal(verify()?.rows.length, 3);
  assert.deepEqual(reviewOf(job)!.teams![1], previous.teams![1]);
  assert.deepEqual(previous.teams![0], original);
  assert.equal(firstJournal(job).progressAt, start + 599999);
  t.diagnostic(JSON.stringify({ firstFailureMs: 134999, recoveryDelayMs: 1000000, oldStalls: 4, inheritedRepeat: 5, acceptedMs: 599999 }));
});

test('feedback-v1 rejected argument conflict, damaged feedback, unknown host error and unacknowledged submit fail closed', async () => {
  for (const mode of ['conflict', 'damage', 'host', 'unacknowledged']) {
    const { options, job, verify } = await feedbackGroups();
    if (mode === 'host') {
      const refresh = options.refresh;
      options.refresh = async () => ({ ...await refresh(), submit() { throw new Error('private host failure'); } });
    }
    await assert.rejects(runReviewTeams({ ...options, async run(...args) {
      const turn = await groupTurn(args);
      if (turn.packet.id === 'AC-2') return mode === 'host' ? undefined : finishTurn(turn);
      const { binding, exchange } = args[0].verifierReview;
      assert.equal(binding.rule, 3);
      if (mode === 'host') return turn.pass.ask();
      if (mode === 'unacknowledged') {
        assert.ok((await turn.pass.ask())?.ok);
        return turn.invoke('verify_submit', { status: 'pass', refs: turn.packet.refs, detail: 'again' }, 'again').ask();
      }
      const feedback = JSON.stringify({ ...rangeIssue, kind: 'arguments' });
      const event = { binding, sourceTurnId: turn.sourceTurnId, phase: 'rejected', category: 'submit', callId: 'early',
        code: 'invalid-arguments', feedback, feedbackDigest: fileDigest(feedback), feedbackBytes: Buffer.byteLength(feedback),
        argumentDigest: fileDigest('args') } as const;
      if (mode === 'damage') return exchange({ ...event, feedbackBytes: 1 }, turn.sourceTurnId);
      await exchange(event, turn.sourceTurnId);
      await exchange({ ...event, argumentDigest: fileDigest('changed') }, turn.sourceTurnId);
    } }));
    const state = firstJournal(job);
    assert.equal(state.stop, mode === 'host' ? 'stale' : 'delivery', mode);
    assert.equal(state.calls.length, mode === 'damage' || mode === 'host' ? 0 : 1);
    assert.equal(state.summary, undefined);
    assert.equal(verify(), undefined);
  }
});

for (const [name, fixture] of [['receipt-v1', slidingGroups], ['feedback-v1', feedbackGroups]] as const)
test(name + ' rechecks each group on wake and accepts progress in one turn beyond an hour', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { options, verify, job } = await fixture();
  let late: (() => Promise<unknown>) | undefined;
  let silent = false;
  const task = runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    const signal = args[2];
    if (turn.packet.id === 'AC-2') {
      late = turn.pass.ask;
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { silent = true; resolve(); }));
      return;
    }
    const list = turn.invoke('verify_list', { id: 'index' }, 'list');
    const entry = JSON.parse((await list.ask())!.message).entries.find((row: { path: string }) => row.path === 'scene.py');
    t.mock.timers.tick(599999);
    assert.equal(firstJournal(job).progressAt, now);
    await list.ack();
    assert.equal(firstJournal(job).progressAt, now + 599999);
    for (let i = 0; i < 7; ++i) {
      t.mock.timers.tick(590000);
      assert.ok(silent && !signal.aborted);
      const search = turn.invoke('verify_search', { id: entry.id, query: 'keyword' + i }, 'search-' + i);
      assert.ok((await search.ask())?.ok);
      await search.ack();
      assert.equal(firstJournal(job).progressAt, Date.now());
    }
    const prompt = await finishTurn(turn);
    await finishTurn(await groupTurn(args, prompt!, 1));
  } });
  await assert.rejects(task);
  const [active, idle] = reviewOf(job)!.teams!;
  assert.ok(active.summary && !active.stop && active.progressAt! - now > 3600000);
  assert.equal(idle.stop, 'timeout');
  assert.equal(idle.progressAt, now);
  const prior = reviewOf(job)!.seal;
  await assert.rejects(late!());
  assert.equal(prior, reviewOf(job)!.seal);
  assert.equal(verify(), undefined);
  t.diagnostic(JSON.stringify({ elapsed: active.progressAt! - now, completed: active.rows.length, stopped: idle.stop }));
});

test('receipt-v1 repeats do not refresh and the fourth consecutive stall stops only that group', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const { options, verify, job } = await slidingGroups();
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') return finishTurn(turn);
    for (let i = 0; i <= 4; ++i) {
      t.mock.timers.tick(10000);
      const list = turn.invoke('verify_list', { id: 'index' }, 'list-' + i);
      assert.ok((await list.ask())!.ok);
      await list.ack();
    }
  } }));
  const state = firstJournal(job);
  assert.equal(state.stop, 'budget');
  assert.equal(state.budgets['AC-1'].stalled, 4);
  assert.equal(state.progressAt, state.startedAt! + 10000);
  assert.equal(verify(), undefined);
});

for (const [name, fixture] of [['receipt-v1', slidingGroups], ['feedback-v1', feedbackGroups]] as const)
test(name + ' restart preserves start time, a silent group expires without a new prompt', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { options, verify, job } = await fixture();
  let initial: DirectJob | undefined;
  await assert.rejects(runReviewTeams({ ...options, save(update) {
    const saved = options.save(update);
    initial ??= structuredClone(job);
    return saved;
  }, async run() { throw new Error('interrupted'); } }));
  Object.assign(job, initial);
  t.mock.timers.tick(600000);
  let dispatches = 0;
  await assert.rejects(runReviewTeams({ ...options, async run() { ++dispatches; } }));
  assert.equal(dispatches, 0);
  assert.ok(reviewOf(job)!.teams!.every(row => row.stop === 'timeout' && row.progressAt === now && row.startedAt === now));
  assert.equal(verify(), undefined);
});

test('ack-v1 retains one pending result across same-batch refusals and replays actual delivery order', async t => {
  const { options, verify, job } = await groupedSession();
  job.ackRule = 1;
  await runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') return finishTurn(turn);
    const list = turn.invoke('verify_list', { id: 'index' }, 'first');
    assert.ok((await list.ask())!.ok);
    for (const extra of ['more', 'pre']) await localSignal(args[0], turn.sourceTurnId, 'waiting-delivery', 'first', '0-first', extra);
    assert.equal(firstJournal(job).budgets['AC-1']!.stalled, 2);
    assert.equal(firstJournal(job).rows.length, 0);
    await list.ack();
    const journal = firstJournal(job);
    assert.equal(journal.calls[0]!.deliveredAfter, 3);
    assert.equal(journal.budgets['AC-1']!.stalled, 0);
    await localSignal(args[0], turn.sourceTurnId, 'waiting-delivery', 'first', '0-first', 'pre');
    assert.equal(journal.seal, firstJournal(job).seal);
    const prompt = await finishTurn(turn);
    await finishTurn(await groupTurn(args, prompt!, 1));
  } });
  assert.equal(verify()?.rows.length, 3);
  const journal = firstJournal(job);
  t.diagnostic(JSON.stringify({ deliveredAfter: journal.calls[0]!.deliveredAfter, usage: journal.budgets['AC-1'] }));
  journal.calls[0]!.deliveredAfter = 2;
  assert.throws(verify);
});

test('ack-v1 isolates missing lookups repeatedly, revokes old references, keeps confirmed coverage and one deadline', async t => {
  const { options, verify, job } = await groupedSession();
  job.ackRule = 1;
  const deadline = job.reviewDeadline;
  let sessions = 0;
  let old: Awaited<ReturnType<typeof groupTurn>> | undefined;
  const stalls: number[] = [];
  await runReviewTeams({ ...options, async run(...args) {
    const session = args[0];
    if (session.verifierReview.binding.teamId === 'code') return finishTurn(await groupTurn(args));
    const n = sessions++;
    if (n) assert.ok(firstJournal(job).calls.at(-1)?.voided);
    const turn = await groupTurn(args, session.prompt, n);
    if (old) {
      assert.notDeepEqual(old.packet.refs, turn.packet.refs);
      await assert.rejects(old.pass.ask());
      const stolen = turn.invoke('verify_submit', { status: 'pass', refs: old.packet.refs, detail: 'Stale source' }, 'stale');
      if (n === 6) assert.equal((await stolen.ask())?.ok, false);
    }
    const list = turn.invoke('verify_list', { id: 'index' }, 'list');
    const result = await list.ask();
    await list.ack();
    stalls.push(firstJournal(job).budgets['AC-1']!.stalled);
    const script = JSON.parse(result!.message).entries.find((row: { path: string }) => row.path === 'test_scene.py');
    const search = turn.invoke('verify_search', { id: script.id, query: drawEntry.split('\n')[n]!.trim() }, 'search');
    assert.ok((await search.ask())?.ok);
    await search.ack();
    if (n === 6) {
      const prompt = await finishTurn(turn);
      await finishTurn(await groupTurn(args, prompt!, n + 1));
      return;
    }
    old = turn;
    const lost = turn.invoke('verify_read', { id: script.id }, 'lost');
    assert.ok((await lost.ask())?.ok);
    await localSignal(session, turn.sourceTurnId, 'missing-delivery', 'lost', n + '-lost');
    if (n % 2 === 0) await turn.settled();
    session.verifierReview.isolated!();
    if (n % 2) throw new DirectRoleRunError('interrupted', true, 'stream ended', { outcome: 'failed' });
  } });
  assert.equal(verify()?.rows.length, 3);
  const state = firstJournal(job);
  assert.equal(state.deadline, deadline);
  assert.equal(state.turns.filter(turn => turn.isolated).length, 6);
  assert.equal(new Set(state.turns.map(turn => turn.sessionId)).size, 7);
  assert.equal(state.calls.filter(call => call.voided).length, 6);
  assert.deepEqual(stalls, [0, 2, 2, 2, 2, 2, 3]);
  t.diagnostic(JSON.stringify({ sessions, stalls, voided: 6, saved: state.rows.length }));
});

test('ack-v1 four voided lookups stop exactly the affected group and no extra session starts', async () => {
  const { options, verify, job } = await groupedSession();
  job.ackRule = 1;
  let count = 0;
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    if (args[0].verifierReview.binding.teamId === 'code') return finishTurn(await groupTurn(args));
    const n = count++;
    const turn = await groupTurn(args, args[0].prompt, n);
    await turn.invoke('verify_list', { id: 'index' }, 'lost').ask();
    await localSignal(args[0], turn.sourceTurnId, 'missing-delivery', 'lost', n + '-lost');
    args[0].verifierReview.isolated!();
  } }));
  assert.equal(count, 4);
  assert.equal(firstJournal(job).stop, 'budget');
  assert.equal(firstJournal(job).budgets['AC-1']!.stalled, 4);
  assert.equal(reviewOf(job)!.teams![1]!.rows.length, 1);
  assert.equal(verify(), undefined);
});

test('ack-v1 waits for positive isolation, rejects conflicts and forbids retrying a submit even after acknowledgement', async () => {
  for (const mode of ['no-isolation', 'conflict', 'unknown-submit', 'unsettled-submit', 'other-id', 'no-signal']) {
    const { options, verify, job } = await groupedSession();
    job.ackRule = 1;
    let opens = 0;
    await assert.rejects(runReviewTeams({ ...options, async run(...args) {
      const turn = await groupTurn(args);
      if (turn.packet.id === 'AC-2') return finishTurn(turn);
      ++opens;
      try {
        if (mode.endsWith('submit')) {
          await turn.pass.ask();
          if (mode === 'unsettled-submit') await turn.pass.ack();
        } else {
          await turn.invoke('verify_list', { id: 'index' }, 'lost').ask();
          if (mode !== 'no-signal') await localSignal(args[0], turn.sourceTurnId,
            mode === 'conflict' ? 'delivery-conflict' : 'missing-delivery', 'lost', mode === 'other-id' ? 'bad' : '0-lost');
        }
      } finally { if (mode !== 'no-isolation') args[0].verifierReview.isolated!(); }
    } }));
    const journal = firstJournal(job);
    assert.equal(opens, 1);
    assert.equal(journal.stop, 'delivery');
    assert.equal(journal.rows.length, mode.endsWith('submit') ? 1 : 0);
    assert.ok(!journal.calls.some(call => call.voided));
    assert.equal(verify(), undefined);
  }
});

// Reconstruct the target under the previous protocol. The two source seals
// here are fixtures. The source journals are replayed in the old conflict test.
async function lostTarget(data: Awaited<ReturnType<typeof groupedSession>>) {
  const { options, job, value } = data;
  const { reviewTeams: _, ...contract } = value.contract!.value;
  delete value.reviewRule;
  value.contract = { ...value.contract!, value: contract, digest: deriveExecutionContract(contract).contractSha256 };
  for (const row of value.jobs) row.contractDigest = value.contract.digest;
  const seal = fileDigest('sealed-source'), previousSeal = fileDigest('source-first');
  const source: DirectJob = { id: 'source', kind: 'verification', title: 'archive', role: 'verifier', status: 'done',
    baseId: job.baseId, contractDigest: job.contractDigest, verificationVersion: 3, attempt: 2, reviewReplacementId: job.id,
    verifierReviewRetry: { previous: { ...reviewFixture().state, seal: previousSeal }, approvalId: 'first' } };
  Object.assign(source, { exploration: { version: 3, seal } });
  value.jobs.splice(value.jobs.indexOf(job), 0, source);
  job.reviewSourceId = source.id;
  const migration = { id: receiptDigest([value.id, source.id, 'recovery', 2, 2]), option: 'retry', actor: 'customer' as const,
    at: new Date().toISOString() };
  const authorizationDigest = fileDigest('scope');
  const link = { jobId: source.id, replacementId: job.id, seal, previousSeal, authorizationDigest };
  const historyDigest = receiptDigest(['direct-binding/v3', value.projectRoot, value.identity, value.runtime,
    value.id, source, [], migration, link]);
  value.decisions.push({ ...migration, verifierBindingRetry: { ...link, historyDigest } });
  options.evidence = await options.refresh();
  options.fingerprint = options.evidence.fingerprint;
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    const list = turn.invoke('verify_list', { id: 'index' }, 'old-list');
    await list.ask();
    await list.ack();
    const search = turn.invoke('verify_search', { id: turn.packet.excerpts[0].id, query: 'draw' }, 'old-search');
    assert.ok((await search.ask())!.ok);
  } }));
  const previous = reviewOf(job)!;
  assert.equal(previous.stop, 'delivery');
  assert.equal(verifyReview(value, job, options.evidence, options.fingerprint), undefined);
  const approvalId = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  const at = new Date().toISOString();
  job.failures = [{ at, attempt: 1, detail: 'delivery' }];
  const ack = { ackRule: 1 as const, seal: previous.seal, authorizationDigest };
  job.verifierReviewRetry = { approvalId, previous: structuredClone(previous), ack };
  const choice = { id: approvalId, option: 'retry', actor: 'customer' as const, at };
  const ackDigest = receiptDigest(['direct-ack/v1', value.projectRoot, value.identity, value.runtime, value.id,
    job.id, job.reviewSourceId, job.revisionId, job.contractDigest, job.baseId, job.failures[0], ack, value.decisions, choice]);
  value.decisions.push({ ...choice, verifierReviewRetry: { jobId: job.id, seal: previous.seal, ackDigest } });
  job.attempt = 2;
  job.reviewDeadline = Date.now() + 600_000;
  job.ackRule = 1;
  return previous;
}

test('ack-v1 fresh and migrated attempts page through UTF-8 beyond 96 KiB, recover on the same item and rotate only at a boundary', async t => {
  for (const migrated of [false, true]) {
    const output = 'pixels: 5\\n' + '😀多'.repeat(17000);
    const data = await groupedSession(drawEntry, output);
    const { options, value, job } = data;
    const original = migrated ? await lostTarget(data) : undefined;
    job.ackRule = 1;
    let runs = 0;
    const { fingerprint, evidence } = options;
    const verify = () => verifyReview(value, job, evidence, fingerprint);
    const initial = original?.budgets['AC-1']!.bytes ?? 0;
    let charged = initial;
    await runReviewTeams({ ...options, async run(...args) {
      const session = args[0];
      if (session.verifierReview.binding.teamId === 'code') return finishTurn(await groupTurn(args));
      const n = runs++;
      const turn = await groupTurn(args, session.prompt, n);
      if (n === 2) {
        assert.equal(turn.packet.id, migrated ? 'AC-2' : 'AC-3');
        const prompt = await finishTurn(turn);
        if (migrated) await finishTurn(await groupTurn(args, prompt!, 3));
        return;
      }
      assert.equal(turn.packet.id, 'AC-1');
      assert.ok(Buffer.byteLength(JSON.stringify(turn.packet)) <= 40 * 1024);
      charged += Buffer.byteLength(session.prompt);
      const excerpt = turn.packet.excerpts.find((row: { use: string }) => row.use === 'result');
      let text = excerpt.text;
      let next = excerpt.next;
      let pages = 0;
      while (next) {
        const page = turn.invoke('verify_receipt', next, 'page-' + (++pages));
        const answer = await page.ask();
        assert.ok(answer?.ok);
        const size = Buffer.byteLength(answer.message);
        assert.ok(size <= 48 * 1024);
        charged += size;
        const part = JSON.parse(answer.message);
        text += part.text;
        next = part.next;
        await page.ack();
      }
      assert.equal(text, output);
      assert.ok(pages >= 2 && charged > 96 * 1024);
      if (n) {
        // The old target already saw the directory. Reading identical pages
        // again cannot clear its streak. Find a new position before re-listing.
        const search = turn.invoke('verify_search', { id: turn.packet.excerpts[0].id, query: 'canvas' }, 'fresh-hit');
        const result = await search.ask();
        assert.ok(result?.ok && JSON.parse(result.message).hits.length);
        charged += Buffer.byteLength(result.message);
        await search.ack();
      }
      const list = turn.invoke('verify_list', { id: 'index' }, 'after');
      charged += Buffer.byteLength((await list.ask())!.message);
      if (!n) {
        await localSignal(session, turn.sourceTurnId, 'missing-delivery', 'after', '0-after');
        session.verifierReview.isolated!();
        return;
      }
      await list.ack();
      const answer = await turn.pass.ask();
      assert.ok(answer?.ok && JSON.parse(answer.message).rotate);
      charged += Buffer.byteLength(answer.message);
      await turn.pass.ack();
      assert.equal(await turn.settled(), undefined);
    } });
    assert.equal(runs, 3);
    assert.equal(verify()?.rows.length, 3);
    const journal = firstJournal(job);
    assert.equal(journal.budgets['AC-1']!.bytes, charged);
    assert.equal(journal.attempt, migrated ? 2 : 1);
    if (original) assert.deepEqual(job.verifierReviewRetry!.previous, original);
    t.diagnostic(JSON.stringify({ migrated, attempt: job.attempt, initial, charged, runs, items: verify()?.rows.length }));
    journal.budgets['AC-1']!.bytes--;
    assert.throws(verify);
  }
});

test('ack-v1 exact 96 KiB still permits the next query, a new turn and an accepted judgment', async () => {
  const { options, verify, job, evidence } = await groupedSession();
  job.ackRule = 1;
  const sizes = new Map<string, number>();
  const prepare = evidence.prepare;
  evidence.prepare = (...args) => {
    const result = prepare(...args);
    const event = args[0];
    const size = 'callId' in event ? sizes.get(event.callId) : undefined;
    if (size) result.message += ' '.repeat(size - Buffer.byteLength(result.message));
    return result;
  };
  let sequence = 0;
  const state = await runReviewTeams({ ...options, refresh: async () => evidence, async run(...args) {
    const turn = await groupTurn(args, args[0].prompt, sequence++);
    if (turn.packet.id !== 'AC-1') return finishTurn(turn);
    sizes.set('first', 48 * 1024);
    sizes.set('second', 48 * 1024 - Buffer.byteLength(args[0].prompt));
    for (const key of ['first', 'second', 'third']) {
      const lookup = turn.invoke('verify_list', { id: 'index' }, key);
      assert.ok((await lookup.ask())!.ok);
      await lookup.ack();
      if (key === 'second') assert.equal(firstJournal(job).budgets['AC-1']!.bytes, 96 * 1024);
    }
    const { binding, exchange, settled } = args[0].verifierReview;
    const prompt = await settled();
    assert.ok(prompt && binding.rule === 3);
    const turnId = 'after-threshold';
    args[1](turnId);
    const origin = { binding, sourceTurnId: turnId };
    await exchange({ ...origin, phase: 'prompt', promptDigest: fileDigest(prompt) }, turnId);
    const event = { ...origin, requestId: 'later', callId: 'accepted', tool: 'verify_submit' as const,
      args: { status: 'pass' as const, detail: 'Verified the call', refs: turn.packet.refs } };
    assert.ok((await exchange({ ...event, phase: 'request' }, turnId))?.ok);
    await exchange({ ...event, phase: 'delivered' }, turnId);
    assert.equal(await settled(), undefined);
  } });
  assert.ok(state.budgets['AC-1']!.bytes > 96 * 1024);
  assert.equal(verify()?.rows.length, 3);
});

test('ack-v1 restart cannot infer receipt or reopen a session with a pending lookup', async () => {
  const { options, value, job, evidence } = await groupedSession();
  job.ackRule = 1;
  let interrupted: DirectJob | undefined;
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id !== 'AC-1') return finishTurn(turn);
    await turn.invoke('verify_list', { id: 'index' }, 'lost').ask();
    interrupted = JSON.parse(JSON.stringify(job));
    throw new Error('interrupted');
  } }));
  assert.ok(interrupted);
  const team = value.contract!.value.reviewTeams![0]!;
  const resumed = beginReview(value, interrupted, evidence, evidence.fingerprint, false, team);
  assert.equal(resumed.stop, 'delivery');
  assert.equal(resumed.calls.length, 1);
  assert.ok(!resumed.calls[0]!.voided && !resumed.calls[0]!.delivered);
  const scoped = teamEvidence(evidence, team);
  const open = () => reviewSession(resumed, scoped, async () => scoped, () => {});
  assert.throws(open);
  resumed.deadline = Date.now() - 1;
  delete resumed.stop;
  assert.throws(open);
  assert.equal(resumed.stop, 'timeout');
});

test('ack-v1 oversized criterion paths stay readable via the signed index without supplying proof', async () => {
  const { options, value, job } = await groupedSession();
  const contract = value.contract!.value;
  const paths = Array.from({ length: 20 }, (_, i) => i + '-' + '证'.repeat(1500) + '.py');
  Object.assign(contract.acceptance[1]!, { paths });
  const digest = deriveExecutionContract(contract).contractSha256;
  value.contract!.digest = digest;
  for (const row of value.jobs) row.contractDigest = digest;
  job.ackRule = 1;
  const evidence = await options.refresh();
  const binding = { version: 3 as const, rule: 3 as const, ackRule: 1 as const, teamId: 'code',
    taskId: value.id, projectId: value.identity, revisionId: null, contractDigest: digest,
    jobId: job.id, candidateId: job.baseId!, attempt: 1 };
  const session = 'fixture';
  const { packet, pages } = evidence.packageFor('AC-2', binding, 0, session);
  assert.ok(packet.details?.id && packet.omitted && Buffer.byteLength(JSON.stringify(packet)) <= 40 * 1024);
  const items = ['AC-2'];
  const event = { phase: 'request' as const, binding, callId: 'list', requestId: 'list' };
  const index = evidence.prepare({ ...event, tool: 'verify_list', args: { id: 'index', items } }, pages, session);
  assert.equal(JSON.parse(index.message).entries[0].id, packet.details.id);
  pages.push(index.page);
  let text = '';
  let next: { id: string; offset?: number; line?: number } | undefined = { id: packet.details.id };
  while (next) {
    const callId = 'part-' + pages.length;
    const result = evidence.prepare({ ...event, callId, requestId: callId, tool: 'verify_read',
      args: { ...next, items } }, pages, session);
    assert.ok(Buffer.byteLength(result.message) <= 48 * 1024);
    const body = JSON.parse(result.message);
    text += body.text;
    next = body.next;
    pages.push(result.page);
  }
  assert.deepEqual(JSON.parse(text).criterion.paths, paths);
  evidence.replay(pages);
  assert.throws(() => evidence.submit({ id: 'AC-2', detail: 'Only metadata', status: 'defect',
    refs: [{ id: pages[1]!.ref, use: 'evidence' }] }, pages));
});

test('bound teams overlap, replay same native call once, check original excerpts and merge in criterion order', async t => {
  const { options, verify, job, value, evidence } = await groupedSession(drawEntry, 'pixels: 5\n' + '😀'.repeat(27000));
  const arrivals: string[] = [];
  const active = new Set<string>();
  const logs: string[] = [];
  let peak = 0;
  const state = await runReviewTeams({ ...options, async run(...args) {
    const team = args[0].verifierReview.binding.teamId!;
    arrivals.push(team);
    logs.push(team + ':start');
    active.add(team);
    peak = Math.max(peak, active.size);
    let prompt: string | undefined = args[0].prompt;
    let index = 0;
    while (prompt) {
      const turn = await groupTurn(args, prompt, index++);
      const { packet, pass, invoke } = turn;
      assert.equal(packet.id, team === 'behavior' ? (index === 1 ? 'AC-1' : 'AC-3') : 'AC-2');
      if (packet.id === 'AC-1') {
        const result = packet.excerpts.find((part: { use: string }) => part.use === 'result');
        assert.ok(result.next && !('items' in result.next) && !('op' in result.next));
        const next = invoke('verify_receipt', result.next, 'more');
        const reply = await next.ask();
        assert.ok(reply?.ok);
        assert.ok(!('items' in (JSON.parse(reply.message).next ?? {})));
        await next.ack();
      }
      const reply = await pass.ask();
      assert.ok(reply?.ok, reply?.message ?? 'no response');
      assert.ok(reviewOf(job)!.rows.some(row => row.id === packet.id));
      assert.equal(JSON.parse(reply.message).packet, undefined);
      await pass.ack();
      const stamp = () => reviewOf(job)!.teams!.find(row => row.binding.teamId === team)!.seal;
      const saved = stamp();
      assert.deepEqual(await pass.ask(), reply);
      await pass.ack();
      assert.equal(stamp(), saved);
      prompt = await turn.settled();
    }
    active.delete(team);
    logs.push(team + ':end');
  } });
  assert.equal(peak, 2);
  assert.deepEqual(arrivals, ['behavior', 'code']);
  assert.deepEqual(state.rows.map(row => row.id), ['AC-1', 'AC-2', 'AC-3']);
  assert.equal(new Set(state.teams!.map(row => row.deadline)).size, 1);
  const report = verify()!;
  assert.equal(report.summary, 'pass 3 · defect 0 · missing 0');
  t.diagnostic(JSON.stringify({ planned: 2, actual: arrivals.length, peak, logs }));
  const nextJob: DirectJob = { id: 'verify-2', kind: 'verification', status: 'active', role: 'verifier', attempt: 1,
    title: 'recheck', baseId: job.baseId, contractDigest: job.contractDigest, reviewRule: 3, verificationVersion: 3,
    reviewDeadline: Date.now() + 600000, lease: 'again' };
  job.status = 'done';
  value.jobs.push(nextJob);
  value.verificationEvidence = { contractDigest: job.contractDigest!, rows: report.rows,
    fingerprints: criterionFingerprints(evidence.proofs), session: report.session };
  const reused = await runReviewTeams({ ...options, job: nextJob, sameArtifacts: true,
    save(update) { update(value, nextJob); return value; }, async run() { assert.fail('unexpected reviewer'); } });
  assert.deepEqual(reused.reused, ['AC-1', 'AC-2', 'AC-3']);
  const reusedReport = verifyReview(value, nextJob, evidence, evidence.fingerprint)!;
  assert.deepEqual(reusedReport.rows, report.rows);
  assert.deepEqual(reusedReport.session?.submissions, report.session?.submissions);
  assert.deepEqual(reusedReport.session?.teams?.map(team => team.reused), [['AC-1', 'AC-3'], ['AC-2']]);
  assert.throws(() => verifyReview(value, nextJob, evidence, 'changed'));
});

test('bound teams prevent same-batch and late unreferenced submissions after the next prompt is signed', async () => {
  for (const mode of ['late', 'batch', 'unknown', 'blocked']) {
    const { options, verify, job } = await groupedSession();
    await assert.rejects(runReviewTeams({ ...options, async run(...args) {
      let turn = await groupTurn(args);
      await turn.pass.ask();
      if (turn.packet.id === 'AC-2') { await turn.pass.ack(); await turn.settled(); return; }
      if (mode === 'unknown') return turn.settled();
      await turn.pass.ack();
      const first = turn.sourceTurnId;
      if (mode !== 'batch') turn = await groupTurn(args, (await turn.settled())!, 1);
      const request = turn.invoke('verify_submit', { status: mode === 'blocked' ? 'blocked' : 'missing',
        detail: 'No authoritative input', refs: [] }, 'unused', mode === 'late' ? first : turn.sourceTurnId);
      await request.ask();
    } }));
    const state = reviewOf(job)!;
    assert.equal(state.stop, mode === 'blocked' ? 'blocked' : 'delivery');
    assert.deepEqual(state.pending, ['AC-3']);
    assert.equal(state.budgets['AC-3']!.calls, mode === 'blocked' ? 1 : 0);
    assert.ok(state.teams![1]!.summary);
    assert.equal(verify(), undefined);
  }
});

test('bound directory and citations stay with their team and criterion even when both inspect the same file', async () => {
  const { options, verify } = await groupedSession();
  let foreign: { script: string; ref: string } | undefined;
  const state = await runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-1') {
      foreign = { script: turn.packet.excerpts.find((row: { use: string }) => row.use === 'assertion').id,
        ref: turn.packet.refs[0].id };
      await turn.pass.ask();
      await turn.pass.ack();
      const next = await groupTurn(args, (await turn.settled())!, 1);
      await next.pass.ask();
      await next.pass.ack();
      await next.settled();
      return;
    }
    assert.ok(foreign);
    const list = turn.invoke('verify_list', { id: 'index' }, 'list');
    const entries = JSON.parse((await list.ask())!.message).entries;
    await list.ack();
    assert.deepEqual(entries.map((item: { path: string }) => item.path), ['scene.py']);
    const denied = turn.invoke('verify_read', { id: foreign.script }, 'other-team-script');
    assert.equal((await denied.ask())!.ok, false);
    const swapped = turn.invoke('verify_submit', { status: 'pass', detail: 'Wrong team',
      refs: [{ id: foreign.ref, use: 'evidence' }] }, 'other-team-ref');
    assert.equal((await swapped.ask())!.ok, false);
    for (const tool of ['verify_read', 'verify_search']) {
      const query = turn.invoke(tool, { id: entries[0].id, ...(tool === 'verify_search' && { query: 'draw' }) }, tool);
      assert.ok((await query.ask())!.ok);
      await query.ack();
    }
    const missing = turn.invoke('verify_submit', { status: 'missing', detail: 'No independent evidence.', refs: [] });
    assert.ok((await missing.ask())!.ok);
    await missing.ack();
    await turn.settled();
  } });
  assert.equal(state.rows[1]!.status, 'missing');
  assert.equal(verify()?.summary, 'pass 2 · defect 0 · missing 1');
});

test('safe group retry carries budgets and leaves the other group sealed and idle', async () => {
  const { options, verify, job, value } = await groupedSession();
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') throw new DirectRoleRunError('MODEL_REQUEST_FAILED', true, 'failed',
      { outcome: 'failed', errorCode: 'MODEL_REQUEST_FAILED', replaySafe: true });
    await turn.pass.ask();
    await turn.pass.ack();
    const next = await groupTurn(args, (await turn.settled())!, 1);
    await next.pass.ask();
    await next.pass.ack();
    await next.settled();
  } }));
  const previous = reviewOf(job)!;
  assert.ok(previous.safeToRetry);
  const approvalId = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  const at = new Date().toISOString();
  job.failures = [{ at, attempt: 1, detail: 'failed' }];
  job.verifierReviewRetry = { approvalId, previous: structuredClone(previous) };
  value.decisions.push({ id: approvalId, option: 'retry', actor: 'customer', at,
    verifierReviewRetry: { jobId: job.id, seal: previous.seal } });
  job.attempt = 2;
  job.reviewDeadline = Date.now() + 600000;
  const state = await runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    assert.equal(turn.packet.id, 'AC-2');
    await turn.pass.ask();
    await turn.pass.ack();
    await turn.settled();
  } });
  assert.equal(JSON.stringify(state.teams![0]), JSON.stringify(previous.teams![0]));
  assert.ok(state.budgets['AC-2']!.bytes > previous.budgets['AC-2']!.bytes);
  assert.equal(verify()?.rows.length, 3);
});

// Supply deterministic, paged host replies. The separate file-port tests
// exercise real document selection and validation of citations.
function pagedFixture(legacy = false, locale: 'zh-CN' | 'en-US' = 'zh-CN', targetBytes = 0) {
  const f = reviewFixture(0, 1);
  if (legacy) delete f.state.rule;
  f.state.locale = locale;
  f.save();
  const id = 'check-0';
  const items = [id];
  const b = f.state.budgets[id]!;
  const base = f.evidence.packageFor;
  let padding = 0;
  f.evidence.packageFor = (...args) => {
    const { packet, pages } = base(...args);
    Object.assign(packet, { data: 'a'.repeat(padding), excerpts: [{ text: 'alpha' }] });
    Object.assign(pages[0]!, { request: { op: 'read', items, id: 'doc' }, line: 1, offset: 0 });
    return { packet, pages };
  };
  if (targetBytes) padding = targetBytes - Buffer.byteLength(f.session().prompt);
  f.evidence.prepare = event => {
    if (event.phase !== 'request') throw new Error();
    const { channel, ...args } = event.args as VerifierToolArgs['verify_receipt'];
    const op = event.tool.slice(7);
    if (args.id === 'unissued') throw new Error();
    const query = 'query' in args && args.query;
    const body = op === 'list' ? { entries: ['one', 'two', 'three'].slice(args.offset ?? 0).map(id => ({ id })) }
      : op === 'search' ? { hits: query === 'empty' ? [] : [{ line: query === 'TryStartDash' ? 7 : 3, offset: 1 }] }
      : { text: 'alpha beta '.slice(args.offset ?? 0) };
    const request = { ...args, op };
    const page = { request, ref: event.callId, callId: event.callId, channel, binding: 'fixture',
      digest: receiptDigest([request, channel]), line: args.line ?? 1, offset: args.offset ?? 0 };
    let message = JSON.stringify(body);
    // Synthetic serialized pages of a specified total UTF-8 size.
    if (args.end) message = JSON.stringify({ ...body, padding: '字' }).replace('字',
      '字' + 'x'.repeat(args.end - Buffer.byteLength(JSON.stringify({ ...body, padding: '字' }))));
    return { page, message } as ReturnType<SessionEvidence['prepare']>;
  };
  function lookup(n: number, tool: 'verify_list' | 'verify_search' | 'verify_read' | 'verify_receipt', args: object) {
    return { binding: f.binding, phase: 'request', callId: 'c' + n, requestId: 'r' + n, tool,
      args: { items, id: 'doc', ...args } } as Extract<VerifierReviewEvent, { phase: 'request' | 'delivered' }>;
  }
  return { ...f, b, lookup };
}

test('old blocking conflict requires replay of both sealed attempts and exact first rejected lookup', async () => {
  const f = pagedFixture(true, 'zh-CN', 32027);
  const { job, value, evidence, fingerprint } = f;
  const first = await f.start('first');
  for (const event of [
    f.lookup(0, 'verify_read', { id: 'unissued' }), f.lookup(1, 'verify_list', { id: 'index' }),
    f.lookup(2, 'verify_search', { query: 'DashCooldown' }), f.lookup(3, 'verify_search', { query: 'TryStartDash' }),
  ]) {
    const reply = await first.exchange(event);
    if (!reply?.ok) continue;
    const receipt = first.exchange({ ...event, phase: 'delivered' });
    if (event.callId === 'c3') await assert.rejects(receipt);
    else await receipt;
  }
  const previous = structuredClone(f.state);
  const recount = recountReview(value, job, evidence, fingerprint);
  const approvalId = receiptDigest([value.id, job.id, 'recovery', 1, 1]);
  const at = new Date().toISOString();
  const choice = { id: approvalId, option: 'retry', actor: 'customer' as const, at };
  job.failures = [{ at, attempt: 1, detail: 'legacy stop' }];
  job.verifierReviewRetry = { approvalId, previous, recount };
  const recountDigest = receiptDigest(['review-progress/v2', value.identity, value.id, value.revisionId, job.id,
    job.contractDigest, job.baseId, job.failures[0], recount, [], choice]);
  value.decisions.push({ ...choice, verifierReviewRetry: { jobId: job.id, seal: previous.seal, recountDigest } });
  job.attempt = 2;
  job.reviewDeadline = Date.now() + 600_000;
  const state = beginReview(value, job, evidence, fingerprint, false);
  const save = () => storeReview(job, state);
  save();
  const second = reviewSession(state, evidence, async () => { f.verify(); return evidence; }, save, previous);
  const { exchange, binding } = second.verifierReview;
  await exchange({ phase: 'prompt', binding, promptDigest: fileDigest(second.prompt) }, 'second');
  for (let i = 0; i < 4; i++) {
    const reply = exchange({ phase: 'request', binding, callId: 'list-' + i, requestId: 'req-' + i,
      tool: 'verify_list', args: { id: 'index', items: [] } }, 'second');
    if (i === 3) await assert.rejects(reply);
    else assert.equal((await reply)?.ok, false);
  }
  const check = () => replayBindingConflict(value, job, evidence, fingerprint);
  assert.deepEqual(check(), { rule: 3, seal: state.seal, previousSeal: previous.seal });
  state.calls[0]!.digest = fileDigest('other');
  save();
  assert.throws(check);
  assert.deepEqual(previous, f.state);
});

test('review replays a completed request refusal, new directory and two distinct hit locations under both rules', async t => {
  for (const legacy of [true, false]) for (const locale of ['zh-CN', 'en-US'] as const) {
    const f = pagedFixture(legacy, locale, legacy ? 32027 : 0);
    const host = await f.start('AC-1');
    const old = /每项最多补查四次|Four lookups per item/;
    assert.equal(old.test(host.prompt), legacy);
    const calls = [
      f.lookup(0, 'verify_read', { id: 'unissued' }),
      f.lookup(1, 'verify_list', { id: 'index' }),
      f.lookup(2, 'verify_search', { query: 'DashCooldown' }),
      f.lookup(3, 'verify_search', { query: 'TryStartDash' }),
    ];
    const streaks = [];
    const bytes = [f.b.bytes];
    for (const [i, event] of calls.entries()) {
      if (legacy && i === 3) {
        // Pad only the synthetic wire reply to reproduce the observed byte boundary.
        const prepare = f.evidence.prepare;
        const remaining = 35497 - f.b.bytes;
        f.evidence.prepare = (...args) => {
          const result = prepare(...args);
          if ('callId' in args[0] && args[0].callId === event.callId) result.message = result.message.padEnd(remaining);
          return result;
        };
      }
      const reply = await host.exchange(event);
      assert.equal(reply!.ok, i > 0);
      if (i) {
        const receipt = host.exchange({ ...event, phase: 'delivered' });
        if (legacy && i === 3) await assert.rejects(receipt);
        else await receipt;
      }
      streaks.push(f.b.stalled);
      bytes.push(f.b.bytes);
      f.verify();
    }
    const first = f.state.calls[0]!;
    assert.deepEqual([first.ok, first.code, first.page, first.delivered], [false, undefined, undefined, undefined]);
    assert.deepEqual(streaks, legacy ? [1, 2, 3, 4] : [1, 0, 0, 0]);
    t.diagnostic(JSON.stringify({ locale, legacy, streaks, bytes }));
    if (legacy) {
      const recount = () => recountReview(f.value, f.job, f.evidence, f.fingerprint);
      assert.equal(f.b.bytes, 35497);
      assert.deepEqual(recount().budgets['check-0'], { ...f.b, stalled: 0 });
      const last = f.state.calls.at(-1)!;
      delete last.delivered;
      f.save();
      assert.throws(recount);
      last.delivered = true;
      f.state.calls.reverse();
      f.save();
      assert.throws(recount);
    }
  }
});

test('review counts overlapping coverage, distinct channels and locations, then accepts after twelve calls', async t => {
  const f = pagedFixture();
  const host = await f.start('more');
  const steps = [
    f.lookup(1, 'verify_read', { offset: 6 }),
    f.lookup(2, 'verify_read', { offset: 0 }), // packet and first read cover all non-space units
    f.lookup(3, 'verify_list', { id: 'index', offset: 1 }),
    f.lookup(4, 'verify_list', { id: 'index' }),
    f.lookup(5, 'verify_list', { id: 'index', offset: 2 }),
    f.lookup(6, 'verify_search', { query: 'DashCooldown' }),
    f.lookup(7, 'verify_search', { query: 'Dash' }),
    f.lookup(8, 'verify_search', { query: 'empty' }),
    f.lookup(9, 'verify_receipt', { id: 'run', channel: 'stdout', offset: 6 }),
    f.lookup(10, 'verify_receipt', { id: 'run', channel: 'stdout' }),
    f.lookup(11, 'verify_receipt', { id: 'run', channel: 'stdout', offset: 2 }),
    f.lookup(12, 'verify_receipt', { id: 'run', channel: 'stderr', offset: 2 }),
    f.lookup(13, 'verify_read', { id: 'other' }),
  ];
  const streaks = [];
  for (const event of steps) {
    const reply = await host.exchange(event);
    assert.deepEqual(reply, await host.exchange(event));
    await host.exchange({ ...event, phase: 'delivered' });
    await host.exchange({ ...event, phase: 'delivered' });
    streaks.push(f.b.stalled);
    f.verify();
  }
  assert.deepEqual(streaks, [0, 1, 0, 0, 1, 0, 1, 2, 0, 0, 1, 0, 0]);
  assert.ok((await host.exchange(f.submit(0)))!.ok);
  assert.equal(f.verify()!.rows.length, 1);
  assert.deepEqual([f.b.calls, f.b.lookups, f.b.stalled], [14, 13, 0]);
  t.diagnostic(JSON.stringify({ streaks, budget: f.b }));
});

test('review accounts for serialized UTF-8 through 48 and 96 KiB, without classifying input as a stall', async () => {
  for (const excess of [0, 1]) {
    const f = pagedFixture();
    const host = await f.start('bytes');
    const first = f.lookup(1, 'verify_read', { end: 48 * 1024 });
    assert.equal(Buffer.byteLength((await host.exchange(first))!.message), 48 * 1024);
    await host.exchange({ ...first, phase: 'delivered' });
    const before = f.b.bytes;
    const last = f.lookup(2, 'verify_read', { line: 2, end: 96 * 1024 - before + excess });
    if (excess) await assert.rejects(host.exchange(last));
    else {
      await host.exchange(last);
      await assert.rejects(host.exchange({ ...last, phase: 'delivered' }));
    }
    assert.equal(f.state.stop, 'input');
    assert.equal(f.b.bytes, excess ? before : 96 * 1024);
    f.verify();
  }
});

test('review preserves prior input and history when a packet or response exceeds capacity', async () => {
  const overhead = Buffer.byteLength(JSON.stringify({ id: 'check-0', saved: 0, data: '' }));
  const fitting = reviewFixture(40 * 1024 - overhead, 1);
  await fitting.start('fits');
  fitting.verify();
  const large = reviewFixture(40 * 1024 - overhead + 1, 1);
  assert.throws(large.session);
  assert.equal(large.state.stop, 'input');
  large.verify();
  const f = pagedFixture();
  const host = await f.start('oversize');
  const bytes = f.b.bytes;
  await assert.rejects(host.exchange(f.lookup(0, 'verify_read', { end: 48 * 1024 + 1 })));
  assert.deepEqual([f.b.bytes, f.state.stop, f.b.stalled, f.b.calls], [bytes, 'input', 0, 1]);
  f.verify();
  const near = pagedFixture();
  const limited = await near.start('near');
  for (const n of [1, 2]) {
    const end = Math.min(48 * 1024, 96 * 1024 - near.b.bytes - 1);
    const read = near.lookup(n, 'verify_read', { line: n, end });
    await limited.exchange(read);
    await limited.exchange({ ...read, phase: 'delivered' });
  }
  await assert.rejects(limited.exchange({ phase: 'rejected', category: 'submit', binding: near.binding,
    code: 'invalid-arguments', callId: 'too-large' }));
  assert.deepEqual([near.state.stop, near.b.bytes, near.state.calls.length], ['input', 96 * 1024 - 1, 3]);
  near.verify();
});

test('review rejects genuine legacy stalls and a new packet that cannot fit the remaining input', async () => {
  for (const full of [false, true]) {
    const f = pagedFixture(true, 'zh-CN', 32027);
    const host = await f.start('spent');
    if (full) {
      const event = f.lookup(0, 'verify_read', { end: 48000 });
      await host.exchange(event);
      await host.exchange({ ...event, phase: 'delivered' });
    }
    for (let i = 0; i < 4; ++i) {
      const event = full && !i ? f.lookup(i + 1, 'verify_list', { id: 'index' })
        : f.lookup(i + 1, 'verify_read', { id: 'unissued' });
      if (i === 3) await assert.rejects(host.exchange(event));
      else if ((await host.exchange(event))!.ok) await host.exchange({ ...event, phase: 'delivered' });
    }
    f.verify();
    assert.throws(() => recountReview(f.value, f.job, f.evidence, f.fingerprint));
  }
});

function queue<T>() {
  const pending: T[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  return {
    push(event: T) { pending.push(event); wake?.(); wake = undefined; },
    close() { closed = true; wake?.(); wake = undefined; },
    async *events() {
      while (true) {
        if (pending.length > 0) { yield pending.shift()!; continue; }
        if (closed) return;
        await new Promise<void>((resolve) => { wake = resolve; });
      }
    },
  };
}
async function until(check: () => boolean) {
  const deadline = Date.now() + 1500;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("D1 test wait expired");
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}
function fixture(options: { trio?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ans-d1-"));
  const dir = path.join(root, "角色卡", "A");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "role-card.md"), "# A\n组别：运行时接入组\n组内职责：维护窗口\n");
  fs.writeFileSync(path.join(dir, "boundary.yaml"), "role: A\nentries:\n  - kind: file\n    path: src/a.ts\n    purpose: D1\n");
  if (options.trio) {
    // B3c（e71501c 后的客户入口契约）：客户消息只投 chief；trio 项目才枚举内置 chief。
    fs.mkdirSync(path.join(root, ".ans"), { recursive: true });
    fs.writeFileSync(path.join(root, ".ans", "project.json"), JSON.stringify({ workflowSchema: "legacy/v1", governanceModel: "trio" }));
  }
  // R6 Windows CI：`fixture()` 临时根清理偶发 `ENOTEMPTY`（防病毒/索引器短暂持有目录项
  // 句柄；路径为 8.3 短名 TEMP 下的 `ans-d1-*`）。与 B0/B7 同类夹具缺口一致，用 `rmSync`
  // 有界重试（仅瞬时码，耗尽仍上抛）收口；不掩盖任何断言/产品失败。
  return { root, envPath: path.join(root, "fake.env"), cleanup() { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}
function listing(root: string): ProjectListing {
  const roles: ProjectListing["roles"] = ["su", "A", "B"].map((roleId) => ({ roleId, builtIn: roleId === "su", cardPath: "", boundaryPath: "", cardText: roleId,
    boundary: { entries: [], boundarySource: "test:D1", acceptance: { accepted: false, source: "test:D1" } } }));
  return { projectRoot: root, roles, warnings: [], hasRoles: true, primaryRoleId: "su" };
}
/** B3c：客户入口目标 chief 的 trio 视图（真实 listProject 由磁盘 `.ans/project.json` 提供；此处为注入式测试）。 */
function trioListing(root: string): ProjectListing {
  const roles: ProjectListing["roles"] = ["chief", "A"].map((roleId) => ({ roleId, builtIn: roleId === "chief", ...(roleId === "A" ? { group: "运行时接入组" } : {}),
    cardPath: "", boundaryPath: "", cardText: roleId,
    boundary: { entries: [], boundarySource: "test:D1", acceptance: { accepted: false, source: "test:D1" } } }));
  return { projectRoot: root, roles, warnings: [], hasRoles: true, primaryRoleId: "chief", governanceModel: "trio" };
}
/** B3c：真实临时项目根。桌面会话库存登记要求项目根真实存在；旧夹具用 hardcoded "/one"/"/two"，
 *  仅在本机恰好存在 C:\\one/C:\\two 时才绿，干净 CI（macOS）上 manager.open 直接失败。 */
function projectRoots() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "ans-d1-roots-"));
  const one = path.join(base, "one"), two = path.join(base, "two");
  fs.mkdirSync(one); fs.mkdirSync(two);
  return { one, two, cleanup() { fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}

// Keep the real desktop → Pipeline → runtime → desktop event path. Only the
// native transport and the durable host callback are controlled.
function recoveryFixture(roleId = 'chief', runtime: RuntimeKind = 'pi') {
  const roots = projectRoots();
  const calls: { text: string; attempt?: number; turn?: string }[] = [];
  const records: RuntimeModelFailure[] = [];
  const turns: string[] = [];
  const transport = {
    legacy: false, partial: false, effect: false, stopped: true, rejectDispose: false,
    respond: (_n: number): object | undefined => undefined,
  };
  const factory: RuntimeProviderFactory = provider => {
    provider.registerToolDisplayProfile?.({ credentials: [] });
    return {
      async composeContext() { return { systemPrompt: '' }; },
      async bindRole() {
        const stream = queue<SessionEvent>();
        return {
          async prompt(text, options) {
            const turnId = provider.currentTurnId();
            const n = calls.push({ text, turn: turnId, attempt: options?.recoveryAttempt });
            const identity = { turnId, ...(!transport.legacy && { recoveryAttempt: options?.recoveryAttempt }) };
            const failure = transport.respond(n);
            if (transport.effect) stream.push({ ...identity, kind: 'denied', summary: 'controlled tool' });
            if (!failure || transport.partial)
              stream.push({ ...identity, kind: 'message', summary: failure ? 'partial' : 'finished' });
            stream.push({ ...identity, kind: 'settled', summary: 'PRIVATE', detail: failure ? {
              outcome: 'failed', modelFailure: { version: 1, attempts: 1, category: 'busy', stopped: transport.stopped,
                contextReusable: true, replaySafe: true, ...failure, body: 'PRIVATE' },
            } : { outcome: 'completed' } });
          },
          events: () => stream.events(),
          async abort() {},
          async dispose() { stream.close(); if (transport.rejectDispose) throw new Error('PRIVATE'); },
        };
      },
    };
  };
  const input: DirectRoleInput = {
    project: buildProjectConfig(listing(roots.one), { accepted: false, source: 'test' }, {}),
    runtime, roleId, prompt: 'controlled input', runtimeOptions: { providerFactories: { [runtime]: factory } },
    onStart: ({ turnId }) => turns.push(turnId),
    modelRecovery: { isCurrent: () => true, onFailure: fact => { records.push(fact); } },
  };
  if (roleId === 'artist') input.worker = {
    root: fs.realpathSync.native(roots.two), duty: 'draw', paths: ['art.txt'], isCurrent: () => true,
    claimFileWrite: async () => { throw new Error('unexpected write'); },
  };
  return { input, calls, records, turns, transport, cleanup: roots.cleanup };
}

test('direct recovery preserves one logical turn across planning, assignment, worker and verification', async t => {
  await Promise.all(['chief', 'convener', 'artist', 'verifier'].map(async (role, index) => {
    const f = recoveryFixture(role, (['pi', 'codex', 'claude', 'pi'] as const)[index]);
    t.after(f.cleanup);
    f.transport.respond = n => n === 1 ? { category: 'rate-limit', status: 429 } : undefined;
    assert.equal(await runDirectRole(f.input), 'finished');
    assert.equal(f.turns.length, 1);
    assert.deepEqual(f.calls, [1, 2].map(attempt => ({ attempt, text: f.input.prompt, turn: f.turns[0] })));
    assert.deepEqual(f.records.map(row => [row.stopReason, row.status, row.attempts]), [['retrying', 429, 1], ['recovered', 429, 2]]);
    assert.doesNotMatch(JSON.stringify(f.records), /PRIVATE/);
    t.diagnostic(JSON.stringify({ role, runtime: f.input.runtime, turns: f.turns.length, records: f.records }));
  }));
});

test('direct recovery accepts an untagged legacy success and blocks an untagged failure', async t => {
  const f = recoveryFixture();
  t.after(f.cleanup);
  f.transport.legacy = true;
  assert.equal(await runDirectRole(f.input), 'finished');
  f.transport.respond = () => ({});
  await assert.rejects(runDirectRole(f.input), (error: DirectRoleRunError) =>
    error.facts.delegationUnsafe === true && error.facts.modelFailure?.replaySafe === false);
  assert.equal(f.calls.length, 2);
});

test('direct recovery distinguishes stopped model failures from unsettled, storage and teardown failures', async t => {
  for (const mode of ['partial', 'effect', 'auth', 'running', 'storage', 'dispose', 'deadline'] as const) {
    const f = recoveryFixture();
    t.after(f.cleanup);
    f.transport.respond = () => mode === 'auth' ? { category: 'auth', status: 401 } : { retryAfterMs: 700000 };
    if (mode === 'partial') f.transport.partial = true;
    if (mode === 'effect') f.transport.effect = true;
    if (mode === 'running') f.transport.stopped = false;
    if (mode === 'dispose') f.transport.rejectDispose = true;
    if (mode === 'storage') f.input.modelRecovery!.onFailure = () => { throw new Error('PRIVATE'); };
    await assert.rejects(runDirectRole(f.input), error => {
      assert.ok(error instanceof DirectRoleRunError);
      assert.doesNotMatch(error.message + JSON.stringify(error.facts), /PRIVATE/);
      assert.equal(error.facts.delegationUnsafe === true, ['effect', 'running', 'storage', 'dispose'].includes(mode), mode);
      if (mode === 'partial') assert.equal(error.facts.replaySafe, false);
      if (mode === 'storage') assert.equal(error.facts.modelFailure?.stopReason, 'storage');
      t.diagnostic(JSON.stringify({ mode, facts: error.facts }));
      return true;
    });
    assert.equal(f.calls.length, 1);
  }
});

test('direct recovery immediately cancels waiting through either host signal', async t => {
  for (const source of ['role', 'recovery']) {
    const f = recoveryFixture();
    t.after(f.cleanup);
    const role = new AbortController();
    const recovery = new AbortController();
    f.input.signal = role.signal;
    f.input.modelRecovery!.signal = recovery.signal;
    f.transport.respond = () => ({ retryAfterMs: 30000 });
    const pending = assert.rejects(runDirectRole(f.input), (error: DirectRoleRunError) =>
      error.facts.delegationUnsafe === true);
    await until(() => f.records.length > 0);
    (source === 'role' ? role : recovery).abort();
    await pending;
    assert.equal(f.calls.length, 1);
    assert.equal(f.records.at(-1)?.stopReason, 'cancelled');
  }
});

test('direct recovery uses the group progress deadline without opening a second job attempt', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { options, job } = await feedbackGroups();
  const results: RuntimeModelFailure[] = [];
  let advanced = false;
  await assert.rejects(runReviewTeams({ ...options, async run(session, started, signal) {
    if (!advanced) t.mock.timers.tick(590000);
    advanced = true;
    const f = recoveryFixture('verifier');
    t.after(f.cleanup);
    const expires = session.verifierReview.expires!();
    assert.equal(expires - Date.now(), 10000);
    f.transport.respond = () => ({ retryAfterMs: expires - Date.now() + 1 });
    await runDirectRole({ ...f.input, prompt: session.prompt, verifierReview: session.verifierReview,
      onStart: ({ turnId }) => started(turnId), signal,
      modelRecovery: { isCurrent: () => true, onFailure: fact => { results.push(fact); } } });
  } }));
  assert.deepEqual(results.map(row => [row.stopReason, row.attempts]), [['deadline', 1], ['deadline', 1]]);
  assert.equal(job.attempt, 1);
  for (const team of reviewOf(job)!.teams!) {
    assert.equal(team.safeToRetry, undefined);
    assert.equal(team.packages.length, 1);
  }
  t.diagnostic(JSON.stringify({ attempt: job.attempt, results }));
});

test('direct recovery respects legacy review deadline and does not stack the earlier retry rule', async t => {
  const f = recoveryFixture('verifier');
  t.after(f.cleanup);
  const review = reviewFixture();
  review.state.deadline = Date.now() + 30000;
  const session = review.session();
  f.transport.respond = () => ({ retryAfterMs: 40000 });
  await assert.rejects(runDirectRole({ ...f.input, verifierReview: session.verifierReview, prompt: session.prompt,
    onStart: ({ turnId }) => { session.started(turnId); review.save(); } }), error => {
    assert.ok(error instanceof DirectRoleRunError);
    assert.equal(error.facts.modelFailure?.stopReason, 'deadline');
    reviewFailure(review.state, new DirectRoleRunError('MODEL_REQUEST_FAILED', true, 'failed',
      { ...error.facts, errorCode: 'MODEL_REQUEST_FAILED' }));
    assert.equal(review.state.safeToRetry, undefined);
    return true;
  });
  assert.equal(f.calls.length, 1);
});

test('direct recovery keeps a terminal model fault even when a missing lookup has been isolated', async () => {
  const { options, verify, job } = await feedbackGroups();
  let opens = 0;
  await assert.rejects(runReviewTeams({ ...options, async run(...args) {
    const turn = await groupTurn(args);
    if (turn.packet.id === 'AC-2') return finishTurn(turn);
    assert.equal(++opens, 1);
    await turn.invoke('verify_list', { id: 'index' }, 'lost').ask();
    await localSignal(args[0], turn.sourceTurnId, 'missing-delivery', 'lost', '0-lost');
    args[0].verifierReview.isolated!();
    throw new DirectRoleRunError('role-turn-failed', true, 'failed', {
      outcome: 'failed', modelFailure: { version: 1, category: 'quota', attempts: 1, replaySafe: false,
        at: Date.now(), stopReason: 'permanent' },
    });
  } }), DirectRoleRunError);
  assert.equal(opens, 1);
  assert.equal(firstJournal(job).stop, 'delivery');
  assert.ok(!firstJournal(job).calls.some(call => call.voided));
  assert.equal(verify(), undefined);
});

test('direct recovery planning hands the original deadline and specialist cutoff to each request', async () => {
  const { job, value } = reviewFixture();
  value.reviewRule = 3;
  Object.assign(job, { reviewRule: 3, kind: 'planning', lease: 'planning' });
  const ends: number[] = [];
  const branches = ['aa', 'bb'].map(id => ({ id, question: 'advice?' }));
  await runPlanning({ job, prompt: 'input', inputDigest: fileDigest('input'),
    timeout: 600000, capacity: 2, guard() {}, signal: new AbortController().signal,
    save(update) { update(value, job); },
    async run(prompt, _signal, start, end) {
      ends.push(end);
      start('turn-' + ends.length);
      if (prompt.startsWith('[planning:lead]')) return JSON.stringify({ specialists: branches });
      return JSON.stringify({ advice: 'ok', basis: 'reviewed', openQuestions: 'none' });
    } });
  assert.deepEqual(ends, [ends[0], ends[0] - 200000, ends[0] - 200000, ends[0]]);
});
function harness(extra: Partial<SessionManagerDeps> = {}) {
  const opened: { root: string; role: string; runtime: RuntimeKind; stream: ReturnType<typeof queue<OrchestrationEvent>>; sent: string[]; input: Parameters<SessionManagerDeps["openRoleSession"]>[0]; handle: RoleSessionHandle }[] = [];
  const envelopes: SessionEventEnvelope[] = [];
  const manager = new SessionManager({
    openRoleSession: async (input) => {
      const stream = queue<OrchestrationEvent>();
      const sent: string[] = [];
      const handle: RoleSessionHandle = { runtime: input.runtime, contextSource: "fresh", async send(text) { sent.push(text); }, events: () => stream.events(), async dispose() { stream.close(); }, async abort() { stream.push({ kind: "settled", summary: "aborted", detail: { outcome: "aborted" } }); return { ok: true, supported: true }; } };
      opened.push({ root: input.project.projectRoot, role: input.roleId, runtime: input.runtime!, stream, sent, input, handle });
      return handle;
    },
    createPiAdapterFactory: () => () => { throw new Error("unused injected adapter"); },
    createDemoAdapter: () => { throw new Error("unused injected adapter"); },
    buildProjectConfig, getListing: listing, emitEvent: (event) => envelopes.push(event), ...extra,
  });
  return { manager, opened, envelopes };
}

test("D1 shared registry: effective env/file/fallback sources, every secret masked, whitespace is unset", async () => {
  const temp = fixture();
  const secret = "D1-SECRET-NEVER-RENDER";
  fs.writeFileSync(temp.envPath, 'CODEX_API_KEY="   "\nANS_CODEX_MODEL="  "\nANTHROPIC_API_KEY=" "\n');
  try {
    const env = { OPENAI_API_KEY: secret, ANTHROPIC_AUTH_TOKEN: secret, ANS_PI_MODEL: "fileless-model", ANS_PI_BASE_URL: "https://example.test", ANTHROPIC_BASE_URL: "https://name:password@example.test/path" };
    const codex = await getRuntimeConfig("codex", { envPath: temp.envPath, env });
    assert.deepEqual(codex.missingKeys, ["ANS_CODEX_MODEL"]);
    assert.equal(codex.fields[0].source, "fallback");
    assert.equal(codex.fields[0].fallbackKey, "OPENAI_API_KEY");
    assert.equal(codex.fields[0].isSet, true);
    assert.equal(codex.fields[0].value, "");
    const claude = await getRuntimeConfig("claude", { envPath: temp.envPath, env });
    assert.deepEqual(claude.missingKeys, ["ANTHROPIC_API_KEY"]);
    assert.ok(!JSON.stringify(claude).includes("password"));
    const pi = await getRuntimeConfig("pi", { envPath: temp.envPath, env });
    assert.deepEqual(pi.missingKeys, []);
    assert.ok(pi.fields.every((field) => field.source === "environment" || field.source === "default"));
    assert.ok(!JSON.stringify([codex, claude, pi]).includes(secret));
    const environmentOnly = await getRuntimeConfig("codex", { envPath: path.join(temp.root, "absent.env"), env: { CODEX_API_KEY: "  ", OPENAI_API_KEY: secret, ANS_CODEX_MODEL: "\t" } });
    assert.equal(environmentOnly.fields[0].source, "fallback");
    assert.equal(environmentOnly.fields[0].value, "");
    assert.deepEqual(environmentOnly.missingKeys, ["ANS_CODEX_MODEL"]);
    const blankClaude = await getRuntimeConfig("claude", { envPath: path.join(temp.root, "absent.env"), env: { ANTHROPIC_API_KEY: " \t " } });
    assert.deepEqual(blankClaude.missingKeys, ["ANTHROPIC_API_KEY"]);
  } finally { temp.cleanup(); }
});

test("D1 configuration writes only selected string keys atomically, masks URL/userinfo failure and retains revision on failure", async () => {
  const temp = fixture();
  const original = "# retain\r\nUNKNOWN=original\r\nANS_PI_MODEL=pi-old\r\n";
  fs.writeFileSync(temp.envPath, original);
  try {
    const result = await saveRuntimeConfig({ runtime: "codex", updates: { CODEX_API_KEY: "sentinel", ANS_CODEX_MODEL: "model", ANS_PI_MODEL: "wrong", UNKNOWN: "wrong" } }, { envPath: temp.envPath });
    assert.equal(result.ok, true);
    assert.deepEqual(result.appliedKeys, ["CODEX_API_KEY", "ANS_CODEX_MODEL"]);
    assert.ok(fs.readFileSync(temp.envPath, "utf8").startsWith(original));
    assert.equal((await saveRuntimeConfig({ runtime: "codex", updates: { CODEX_API_KEY: 123 } }, { envPath: temp.envPath })).ok, false);
    const before = fs.readFileSync(temp.envPath, "utf8");
    const invalid = await saveRuntimeConfig({ runtime: "codex", updates: { ANS_CODEX_BASE_URL: "https://name:secret@example.test" } }, { envPath: temp.envPath, revision: 7 });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.revision, 7);
    assert.ok(!JSON.stringify(invalid).includes("secret"));
    assert.equal(fs.readFileSync(temp.envPath, "utf8"), before);
    const failure = await saveRuntimeConfig({ runtime: "claude", updates: { ANTHROPIC_API_KEY: "sentinel" } }, { envPath: temp.root, revision: 9 });
    assert.equal(failure.ok, false);
    assert.equal(failure.revision, 9);
    assert.deepEqual(fs.readdirSync(temp.root).sort(), ["fake.env", "角色卡"]);
  } finally { temp.cleanup(); }
});

test("G-5 推理强度设置：三键往返（合法值规范形写盘＋读侧 file 来源＋choices 元数据）；非法值如实拒绝、不落盘、不回显；codex 无 off 档（值域按运行时）；空串清除合法", async () => {
  const temp = fixture();
  try {
    // 合法：pi 用值域端点 off（提交带空白 ⇒ 按 trim 规范形写盘）。
    const piSave = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_REASONING_EFFORT: " off " } }, { envPath: temp.envPath });
    assert.equal(piSave.ok, true);
    assert.deepEqual(piSave.appliedKeys, ["ANS_PI_REASONING_EFFORT"]);
    assert.ok(fs.readFileSync(temp.envPath, "utf8").includes("ANS_PI_REASONING_EFFORT=off"), "合法值按规范形写盘");

    // 往返：读侧 file 来源＋choices 元数据透传（渲染侧据它呈现值域；呈现控件属桌面UI）。
    const piView = await getRuntimeConfig("pi", { envPath: temp.envPath, env: {} });
    const piField = piView.fields.find((f) => f.key === "ANS_PI_REASONING_EFFORT")!;
    assert.equal(piField.value, "off");
    assert.equal(piField.source, "file");
    assert.equal(piField.isSet, true);
    assert.equal(piField.required, false, "留空＝平台默认（可选）");
    assert.deepEqual(piField.choices, ["off", "low", "medium", "high", "xhigh"]);
    const claudeDefault = await getRuntimeConfig("claude", { envPath: path.join(temp.root, "absent.env"), env: {} });
    assert.equal(claudeDefault.fields.find((f) => f.key === "ANS_CLAUDE_REASONING_EFFORT")!.source, "default", "未设＝平台默认态");

    // 非法：拒绝＋如实提示（含值域）＋不落盘＋revision 保留＋**不回显提交值原文**。
    const before = fs.readFileSync(temp.envPath, "utf8");
    const bad = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_REASONING_EFFORT: "max" } }, { envPath: temp.envPath, revision: 5 });
    assert.equal(bad.ok, false);
    assert.equal(bad.revision, 5);
    assert.ok(
      (bad.error ?? "").includes("推理强度取值无效") && (bad.error ?? "").includes("关 / 低 / 中 / 高 / 极高"),
      "如实提示值域（滑块档位友好标签）",
    );
    assert.ok(!(bad.error ?? "").includes("max"), "错误不回显提交值原文");
    assert.equal(fs.readFileSync(temp.envPath, "utf8"), before, "拒绝零副作用（文件未动）");
    // 写侧只收规范形：读侧的大小写宽松归一属读取态，不借道写盘。
    const upper = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_REASONING_EFFORT: "HIGH" } }, { envPath: temp.envPath });
    assert.equal(upper.ok, false, "非规范形拒绝");

    // 值域按运行时：codex 无 off 档 ⇒ off 拒绝；high 接受。
    const codexOff = await saveRuntimeConfig({ runtime: "codex", updates: { ANS_CODEX_REASONING_EFFORT: "off" } }, { envPath: temp.envPath });
    assert.equal(codexOff.ok, false);
    assert.ok((codexOff.error ?? "").includes("低 / 中 / 高 / 极高"), "codex 值域按友好标签列出（不含「关」档）");
    const codexHigh = await saveRuntimeConfig({ runtime: "codex", updates: { ANS_CODEX_REASONING_EFFORT: "high" } }, { envPath: temp.envPath });
    assert.equal(codexHigh.ok, true);
    assert.ok(fs.readFileSync(temp.envPath, "utf8").includes("ANS_CODEX_REASONING_EFFORT=high"));

    // 空串/纯空白＝清除该键（合法：留空维持平台默认）。
    const cleared = await saveRuntimeConfig({ runtime: "codex", updates: { ANS_CODEX_REASONING_EFFORT: "   " } }, { envPath: temp.envPath });
    assert.equal(cleared.ok, true);
    const afterClear = await getRuntimeConfig("codex", { envPath: temp.envPath, env: {} });
    assert.equal(afterClear.fields.find((f) => f.key === "ANS_CODEX_REASONING_EFFORT")!.isSet, false, "清除后未设");
  } finally { temp.cleanup(); }
});

test("档位字段（choices＋choiceLabels）：Pi 上下文窗口/看护检查时限非法值按友好标签提示、不落盘、不回显；合法写规范形；空串清除；无标签字段仍用 raw choices", async () => {
  const temp = fixture();
  try {
    const cases = [
      {
        key: "ANS_PI_CONTEXT_WINDOW",
        label: "上下文窗口",
        valid: " 32768 ",
        canonical: "32768",
        labels: ["32k", "64k", "128k", "256k", "500k", "1M"],
        rawChoices: ["32768", "65536", "131072", "262144", "500000", "1048576"],
        defaultLabel: "系统默认（500k）",
      },
      {
        key: "ANS_PI_PROMPT_TIMEOUT_MS",
        label: "看护检查时限",
        valid: "300000",
        canonical: "300000",
        labels: ["1 分钟", "2 分钟", "5 分钟", "10 分钟", "15 分钟", "30 分钟"],
        rawChoices: ["60000", "120000", "300000", "600000", "900000", "1800000"],
        defaultLabel: "系统默认（5 分钟）",
      },
    ] as const;
    for (const c of cases) {
      const before = fs.existsSync(temp.envPath) ? fs.readFileSync(temp.envPath, "utf8") : "";
      for (const badValue of ["abc", "1.5", "-1", "12345"]) {
        const bad = await saveRuntimeConfig({ runtime: "pi", updates: { [c.key]: badValue } }, { envPath: temp.envPath, revision: 3 });
        assert.equal(bad.ok, false, `${c.key}=${badValue} 应拒绝`);
        assert.deepEqual(bad.appliedKeys, [], "拒绝不产生 appliedKeys");
        assert.equal(bad.revision, 3, "拒绝保留 revision");
        assert.ok((bad.error ?? "").startsWith(`${c.label}取值无效：仅接受 ${c.defaultLabel} / `), "错误文案＝值域标签形态");
        for (const label of c.labels) assert.ok((bad.error ?? "").includes(label), `错误应含友好标签「${label}」`);
        for (const raw of c.rawChoices) assert.equal((bad.error ?? "").includes(raw), false, `错误不得暴露 raw 值 ${raw}`);
        assert.equal((bad.error ?? "").includes(badValue), false, "错误不回显提交值原文");
        assert.equal(fs.existsSync(temp.envPath) ? fs.readFileSync(temp.envPath, "utf8") : "", before, "拒绝零副作用（文件未动）");
      }
      // 合法：按 canonical（trim 后）写盘。
      const ok = await saveRuntimeConfig({ runtime: "pi", updates: { [c.key]: c.valid } }, { envPath: temp.envPath });
      assert.equal(ok.ok, true, `${c.key} 合法档位应接受`);
      assert.deepEqual(ok.appliedKeys, [c.key]);
      assert.ok(fs.readFileSync(temp.envPath, "utf8").includes(`${c.key}=${c.canonical}`), "合法档位按规范形写盘");
    }
    // 读侧透传 choices/choiceLabels/control/integer 元数据（呈现控件属桌面UI）。
    const view = await getRuntimeConfig("pi", { envPath: temp.envPath, env: {} });
    const cwMeta = view.fields.find((f) => f.key === "ANS_PI_CONTEXT_WINDOW")!;
    assert.equal(cwMeta.control, "range");
    assert.deepEqual(cwMeta.choiceLabels, ["系统默认（500k）", "32k", "64k", "128k", "256k", "500k", "1M"]);
    assert.deepEqual(cwMeta.integer, { min: 1 });
    // 空串/纯空白＝清除（合法，维持默认）。
    const cleared = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_CONTEXT_WINDOW: "   " } }, { envPath: temp.envPath });
    assert.equal(cleared.ok, true);
    assert.equal((await getRuntimeConfig("pi", { envPath: temp.envPath, env: {} })).fields.find((f) => f.key === "ANS_PI_CONTEXT_WINDOW")!.isSet, false, "清除后未设");
    // 无 choiceLabelKeys 的字段：错误仍用 raw choices（分支保留，用临时合成字段验证）。
    // 2026-10-23 i18n B4：字段展示名只来自目录 key；合成字段复用既有 key（zh 值「推理强度」）。
    const fields = RUNTIME_SETTINGS.pi.fields as RuntimeSettingField[];
    fields.push({
      key: "ANS_PI_TEST_CHOICES_ONLY",
      labelKey: "shared.runtimeSettings.reasoning.label",
      required: false,
      secret: false,
      choices: ["alpha", "beta"],
    });
    try {
      const beforeFallback = fs.readFileSync(temp.envPath, "utf8");
      const fallback = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_TEST_CHOICES_ONLY: "gamma" } }, { envPath: temp.envPath });
      assert.equal(fallback.ok, false);
      assert.ok(
        (fallback.error ?? "").includes("推理强度取值无效：仅接受 alpha / beta"),
        "无标签字段回退 raw choices",
      );
      assert.equal((fallback.error ?? "").includes("gamma"), false, "回退分支同样不回显提交值原文");
      assert.equal(fs.readFileSync(temp.envPath, "utf8"), beforeFallback, "回退分支同样零落盘");
    } finally {
      fields.pop();
    }
    // 同批混入非法档位 ⇒ 整批拒绝、零写入。
    const beforeMixed = fs.readFileSync(temp.envPath, "utf8");
    const rejected = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_MODEL: "should-not-write", ANS_PI_CONTEXT_WINDOW: "abc" } }, { envPath: temp.envPath });
    assert.equal(rejected.ok, false);
    assert.equal(fs.readFileSync(temp.envPath, "utf8"), beforeMixed, "同批非法 ⇒ 整批零写入");
  } finally { temp.cleanup(); }
});

test("i18n B4：设置视图 label/help/choiceLabels 按当前 locale 从共享 key 解析（en-US）；字段集/必填/choices 不变；demo 走共享 key；切回 zh 逐字", async () => {
  const temp = fixture();
  createMainI18n("en-US");
  try {
    // 视图字段：key → 展示文案（en-US 目录）；无 helpKey/choiceLabelKeys 的字段不出现对应属性。
    const piView = await getRuntimeConfig("pi", { envPath: temp.envPath, env: {} });
    const byKey = Object.fromEntries(piView.fields.map((field) => [field.key, field]));
    assert.equal(byKey.ANTHROPIC_AUTH_TOKEN.label, "Access token");
    assert.equal(Object.hasOwn(byKey.ANTHROPIC_AUTH_TOKEN, "help"), false);
    assert.equal(Object.hasOwn(byKey.ANTHROPIC_AUTH_TOKEN, "choiceLabels"), false);
    assert.equal(byKey.ANS_PI_CONTEXT_WINDOW.label, "Context window");
    assert.equal(
      byKey.ANS_PI_CONTEXT_WINDOW.help,
      "Drag to pick a preset; maximum 1M tokens. Leave empty for the system default (500k). Applied when the next session opens.",
    );
    assert.deepEqual(byKey.ANS_PI_CONTEXT_WINDOW.choiceLabels, ["System default (500k)", "32k", "64k", "128k", "256k", "500k", "1M"]);
    assert.equal(byKey.ANS_PI_REASONING_EFFORT.label, "Reasoning effort");
    assert.deepEqual(byKey.ANS_PI_REASONING_EFFORT.choiceLabels, ["Off", "Low", "Medium", "High", "XHigh"]);
    const codexView = await getRuntimeConfig("codex", { envPath: temp.envPath, env: {} });
    const codexKey = codexView.fields.find((field) => field.key === "CODEX_API_KEY")!;
    assert.equal(codexKey.label, "API key");
    assert.equal(codexKey.help, "If OPENAI_API_KEY already exists, it can be used as the credential.");
    assert.equal(codexKey.fallbackKeys?.[0], "OPENAI_API_KEY", "fallbackKeys 原样透传");

    // 契约不变：字段 key 集/必填/choices 与共享注册表逐项一致；key 字段（labelKey/helpKey/choiceLabelKeys）不进 IPC 视图。
    assert.deepEqual(piView.fields.map((field) => field.key), RUNTIME_SETTINGS.pi.fields.map((field) => field.key));
    assert.deepEqual(piView.fields.map((field) => field.required), RUNTIME_SETTINGS.pi.fields.map((field) => field.required));
    assert.deepEqual(byKey.ANS_PI_CONTEXT_WINDOW.choices, RUNTIME_SETTINGS.pi.fields.find((field) => field.key === "ANS_PI_CONTEXT_WINDOW")!.choices);
    for (const field of piView.fields) {
      assert.equal(Object.hasOwn(field, "labelKey"), false, `${field.key} 不暴露 labelKey`);
      assert.equal(Object.hasOwn(field, "helpKey"), false, `${field.key} 不暴露 helpKey`);
      assert.equal(Object.hasOwn(field, "choiceLabelKeys"), false, `${field.key} 不暴露 choiceLabelKeys`);
    }

    // demo 显示名走共享 key（`RUNTIME_LABEL_KEYS.demo`），Pi/Codex/Claude 品牌名不变。
    assert.equal((await getRuntimeConfig("demo", { envPath: temp.envPath, env: {} })).label, "Demo");
    for (const runtime of ["pi", "codex", "claude"] as const) {
      assert.equal((await getRuntimeConfig(runtime, { envPath: temp.envPath, env: {} })).label, RUNTIME_LABELS[runtime]);
    }

    // 保存错误：en-US 目录文案 + 解析后的 choiceLabels；校验仍以 raw choices 为准、不回显提交值。
    const bad = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_REASONING_EFFORT: "max" } }, { envPath: temp.envPath });
    assert.equal(bad.ok, false);
    assert.equal(
      bad.error,
      "Invalid value for Reasoning effort: only Off / Low / Medium / High / XHigh is accepted (or leave empty to keep the platform default).",
    );
    assert.equal((bad.error ?? "").includes("max"), false, "错误不回显提交值原文");
    const badInteger = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_PROMPT_TIMEOUT_MS: "-1" } }, { envPath: temp.envPath });
    assert.equal(badInteger.ok, false);
    assert.ok(
      (badInteger.error ?? "").startsWith("Invalid value for Watchdog check limit: only System default (5 min) / "),
      "档位错误 label 与 choiceLabels 按 en 解析（校验仍以 raw choices 为准）",
    );

    // 切回 zh-CN：同一视图与错误逐字为既有中文（旧断言口径不变）。
    createMainI18n("zh-CN");
    const zhView = await getRuntimeConfig("pi", { envPath: temp.envPath, env: {} });
    const zhField = zhView.fields.find((field) => field.key === "ANS_PI_CONTEXT_WINDOW")!;
    assert.equal(zhField.label, "上下文窗口");
    assert.equal(zhField.help, "拖动选择预设档位，最大 1M tokens；留空＝系统默认（500k）；下一次开启会话时应用。");
    assert.deepEqual(zhField.choiceLabels, ["系统默认（500k）", "32k", "64k", "128k", "256k", "500k", "1M"]);
    assert.equal((await getRuntimeConfig("demo", { envPath: temp.envPath, env: {} })).label, "演示");
    const zhBad = await saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_REASONING_EFFORT: "max" } }, { envPath: temp.envPath });
    assert.equal(
      zhBad.error,
      "推理强度取值无效：仅接受 关 / 低 / 中 / 高 / 极高（或留空维持平台默认）。",
    );
  } finally {
    createMainI18n("zh-CN");
    temp.cleanup();
  }
});

test("D1 same role and project across engines and same role across projects keep distinct handles and exact input targets", async () => {
  const current = harness();
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "pi" });
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "codex" });
    await current.manager.open({ projectRoot: roots.two, roleId: "A", runtime: "claude" });
    assert.equal(current.opened.length, 3);
    assert.equal((await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "pi" })).resumed, true);
    await current.manager.send("pinned", undefined, { projectRoot: roots.one, roleId: "A", runtime: "codex" });
    assert.deepEqual(current.opened[0].sent, []);
    assert.deepEqual(current.opened[1].sent, ["pinned"]);
    assert.deepEqual(current.opened[2].sent, []);
    assert.equal(current.manager.liveSessionViews().length, 3);
    current.opened[1].stream.push({ kind: "message", summary: "codex only" });
    await until(() => current.envelopes.some((event) => event.event.summary === "codex only"));
    const event = current.envelopes.find((item) => item.event.summary === "codex only")!;
    assert.deepEqual({ root: event.projectRoot, runtime: event.runtime, role: event.roleId }, { root: roots.one, runtime: "codex", role: "A" });
  } finally { await current.manager.stop(); roots.cleanup(); }
});

test("D1 background dispatch, queued customer input and handback pin the source engine after selection switches", async () => {
  const current = harness();
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "su", runtime: "codex" });
    const source = current.opened[0];
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "claude" });
    const receipt = await source.input.dispatchTask!({ roleId: "A", task: "codex task" });
    assert.equal(receipt?.ok, true);
    await until(() => current.opened.some((entry) => entry.role === "A" && entry.runtime === "codex" && entry.sent.length > 0));
    const target = current.opened.find((entry) => entry.role === "A" && entry.runtime === "codex")!;
    assert.deepEqual(current.opened.find((entry) => entry.runtime === "claude")!.sent, []);
    const queued = await current.manager.send("queued codex", undefined, { projectRoot: roots.one, roleId: "A", runtime: "codex" });
    assert.equal(queued.queued, true);
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "claude" });
    target.stream.push({ kind: "settled", summary: "done" });
    await until(() => target.sent.length === 2);
    assert.equal(target.sent[1], "queued codex");
    const handback: TaskHandback = { roleId: "A", taskId: "D1", status: "completed", summary: "actual", evidence: [], at: "2026-10-14T00:00:00Z" };
    target.stream.push({ kind: "handback", summary: "report", handback });
    await until(() => source.sent.length > 0);
    assert.ok(source.sent[0].includes("actual"));
    assert.ok(!current.opened.some((entry) => entry.role === "su" && entry.runtime === "claude"));
  } finally { await current.manager.stop(); roots.cleanup(); }
});

for (const runtime of ["demo", "pi", "codex", "claude"] as const) {
  test(`D1 actual Pipeline/Service chooses ${runtime}, writes isolated replay and converts native context honestly`, async () => {
    const temp = fixture({ trio: true });
    const calls: RuntimeProviderOptions[] = [];
    let context: RuntimeContextSource = "fresh";
    const factory: RuntimeProviderFactory = (options) => {
      options.registerToolDisplayProfile?.({ credentials: [] });
      calls.push(options);
      return { async composeContext() { return { systemPrompt: "" }; }, async bindRole() {
        const events = queue<SessionEvent>();
        return { runtime, get contextSource() { return context; }, get contextWarning() { if (context === "recovered") return "native resume failed"; return undefined; }, async prompt(text) {
          context = "resumed";
          if (text === "two") context = "recovered";
          events.push({ kind: "message", summary: `${runtime}:${text}` });
          events.push({ kind: "settled", summary: "done", detail: { outcome: "completed" } });
        }, events: () => events.events(), async dispose() { events.close(); } };
      } };
    };
    const states: Parameters<NonNullable<SessionManagerDeps["emitRoleState"]>>[0][] = [];
    const desktop = createDesktopInterface({ pickDirectory: async () => null, emitEvent: () => {}, envFilePath: temp.envPath, piConfigEnv: {}, emitRoleState: (state) => states.push(state), runtimeOptions: { providerFactories: { [runtime]: factory } } });
    try {
      const roles = await desktop.listProject({ projectRoot: temp.root });
      assert.equal(roles.roles.find((role) => role.roleId === "A")?.group, "运行时接入组");
      // e71501c：客户入口只投 chief（trio 主入口）；旧用例直接向非 chief 角色 sendSession 已不再合法。
      const opened = await desktop.openSession({ projectRoot: temp.root, roleId: "chief", runtime });
      assert.equal(opened.contextSource, "fresh");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].runtime, runtime);
      assert.equal(calls[0].storage?.directory, path.join(temp.root, ".ans", "sessions", "chief", runtime));
      assert.equal(fs.existsSync(path.join(temp.root, ".ans", "sessions")), false, "打开会话不写会话存储（trio 配置本身已在 .ans）");
      assert.equal((await desktop.sendSession({ text: "one", target: { projectRoot: temp.root, roleId: "chief", runtime } })).ok, true);
      await until(() => states.some((state) => state.contextSource === "recovered"));
      const history = await getSessionHistory({ projectRoot: temp.root, roleId: "chief", runtime });
      assert.equal(history.error, null);
      assert.ok(history.rows.some((row) => row.kind === "user" && row.text === "one"));
      assert.ok(history.rows.some((row) => row.text === `${runtime}:one`));
      let otherRuntime: RuntimeKind = "codex";
      if (runtime === "codex") otherRuntime = "claude";
      const other = await getSessionHistory({ projectRoot: temp.root, roleId: "chief", runtime: otherRuntime });
      assert.deepEqual(other.rows, []);
      context = "recovered";
      await desktop.openSession({ projectRoot: temp.root, roleId: "chief", runtime });
      await desktop.sendSession({ text: "two", target: { projectRoot: temp.root, roleId: "chief", runtime } });
      assert.ok(states.some((state) => state.contextSource === "fresh" && state.contextWarning === "native resume failed"));
    } finally { await desktop.stopSession(); temp.cleanup(); }
  });
}

test("SW1 W2 two project windows use the committed model, preserving a busy turn through adapter replacement", async () => {
  const a = fixture({ trio: true }), b = fixture({ trio: true });
  const env = { ANS_CLAUDE_MODEL: "previous" };
  const changes: string[] = [];
  const profiles = createRuntimeProfiles(a.envPath, env, runtime => changes.push(runtime));
  fs.writeFileSync(a.envPath, "ANS_CLAUDE_MODEL=previous\nANTHROPIC_API_KEY=placeholder\nANS_CODEX_MODEL=other\n");
  const release = Promise.withResolvers<void>();
  const prompts: string[] = [];
  const windows: ReturnType<typeof createDesktopInterface>[] = [];
  const open = async (projectRoot: string) => {
    const desktop = createDesktopInterface({ pickDirectory: async () => null, emitEvent: () => {}, envFilePath: a.envPath,
      runtimeProfiles: profiles, piConfigEnv: env, runtimeOptions: { providerFactories: { claude: options => {
        options.registerToolDisplayProfile?.({ credentials: [] });
        const snapshot = options.modelId ?? env.ANS_CLAUDE_MODEL;
        return { async composeContext() { return { systemPrompt: "" }; }, async bindRole() {
          const stream = queue<SessionEvent>();
          return { runtime: options.runtime, async prompt(text) {
            prompts.push(text + ":" + snapshot);
            if (text === "first") await release.promise;
            stream.push({ kind: "settled", summary: "done", detail: { outcome: "completed" } });
          }, events: () => stream.events(), async dispose() { stream.close(); } };
        } };
      } } } });
    windows.push(desktop);
    await desktop.listProject({ projectRoot });
    const target = { projectRoot, roleId: "chief", runtime: "claude" as const };
    assert.equal((await desktop.openSession(target)).ok, true);
    return (text: string) => desktop.sendSession({ text, target });
  };
  try {
    const sendA = await open(a.root);
    const first = sendA("first");
    await until(() => prompts.length === 1);
    const result = await profiles.save({ runtime: "claude", updates: { ANS_CLAUDE_MODEL: "updated" } });
    assert.equal(result.application, "after-active-turn");
    assert.deepEqual(changes, ["claude"]);
    assert.equal((await sendA("queued")).queued, true);
    const sendB = await open(b.root);
    await sendB("second");
    assert.deepEqual(prompts, ["first:previous", "second:updated"]);
    assert.deepEqual(await Promise.all(windows.map(async win => (await win.listLiveSessionViews())[0].profileRevision)), [0, 1]);
    release.resolve();
    await first;
    await until(() => prompts.length === 3);
    assert.equal(prompts[2], "queued:updated");
    assert.equal((await windows[0].listLiveSessionViews())[0].profileRevision, 1);
    assert.equal(fs.readFileSync(a.envPath, "utf8"), "ANS_CLAUDE_MODEL=updated\nANTHROPIC_API_KEY=placeholder\nANS_CODEX_MODEL=other\n");
  } finally {
    release.resolve();
    for (const win of windows) { await win.stopSession(); win.disposeProjectDocuments(); }
    a.cleanup(); b.cleanup();
  }
});

test("D1 profile success rebuilds same engine after busy old Pi finishes; ambient token remains old until safe; failure is unchanged", async () => {
  const temp = fixture();
  const env = { ANTHROPIC_AUTH_TOKEN: "old-token" };
  fs.writeFileSync(temp.envPath, "ANTHROPIC_AUTH_TOKEN=old-token\nANS_PI_MODEL=old-model\n");
  const opened: { stream: ReturnType<typeof queue<OrchestrationEvent>>; sent: string[]; token: string }[] = [];
  const desktop = createDesktopInterface({ pickDirectory: async () => null, emitEvent: () => {}, envFilePath: temp.envPath, piConfigEnv: env, listProjectFn: async (root) => trioListing(root), openRoleSessionFn: async () => {
    const stream = queue<OrchestrationEvent>(); const sent: string[] = [];
    opened.push({ stream, sent, token: env.ANTHROPIC_AUTH_TOKEN });
    return { async send(text) { sent.push(text); }, events: () => stream.events(), async dispose() { stream.close(); } };
  } });
  try {
    await desktop.listProject({ projectRoot: temp.root });
    await desktop.openSession({ projectRoot: temp.root, roleId: "chief", runtime: "pi" });
    await desktop.sendSession({ text: "busy old", target: { projectRoot: temp.root, roleId: "chief", runtime: "pi" } });
    const saved = await desktop.saveRuntimeConfig({ runtime: "pi", updates: { ANTHROPIC_AUTH_TOKEN: "new-token", ANS_PI_MODEL: "new-model" } });
    assert.equal(saved.revision, 1);
    assert.equal(saved.application, "after-active-turn");
    assert.equal(env.ANTHROPIC_AUTH_TOKEN, "old-token");
    assert.equal((await desktop.sendSession({ text: "next profile", target: { projectRoot: temp.root, roleId: "chief", runtime: "pi" } })).queued, true);
    const rejected = await desktop.saveRuntimeConfig({ runtime: "pi", updates: { ANS_PI_BASE_URL: "file:///invalid" } });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.revision, 1);
    opened[0].stream.push({ kind: "settled", summary: "old finished" });
    await until(() => opened.length === 2 && opened[1].sent.length > 0);
    assert.deepEqual(opened[0].sent, ["busy old"]);
    assert.deepEqual(opened[1].sent, ["next profile"]);
    assert.equal(opened[1].token, "new-token");
    assert.equal((await desktop.listLiveSessionViews())[0].profileRevision, 1);
  } finally { await desktop.stopSession(); temp.cleanup(); }
});

test("D1 original customer signal cancels pending confirm/choice and old yes cannot settle a new card", async () => {
  const requests: OperatorRequestPayload[] = [];
  const expired: OperatorExpiredPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "test", presenter: (request) => requests.push(request), onExpired: (payload) => expired.push(payload) });
  const cases: CustomerInputRequest[] = [{ kind: "confirm", title: "old" }, { kind: "choice", title: "old", options: [{ id: "a", label: "A" }] }];
  for (const request of cases) {
    const controller = new AbortController();
    const promise = channel.customerInput(request, { roleId: "su", projectRoot: "/one", runtime: "codex" }, { signal: controller.signal, turnId: "old" });
    const id = requests.at(-1)!.id;
    controller.abort();
    assert.equal((await promise)?.outcome, "unavailable");
    assert.equal(channel.pendingCount(), 0);
    assert.equal(channel.respond({ id, decision: { kind: "confirm", confirmed: true } }).expired, true);
  }
  assert.equal(expired.length, 2);
  assert.ok(expired.every((event) => event.runtime === "codex" && event.projectRoot === "/one"));
  assert.ok(!JSON.stringify(requests).includes("signal"));
});

test("D1 shell terminal failure/timeout and dispose invalidate exact handle card, old allow is expired", async () => {
  const requests: { id: string }[] = [];
  const expired: OperatorExpiredPayload[] = [];
  const shell = createShellConfirmPresenter({ present: (request) => requests.push(request), onExpired: (event) => expired.push(event), cleanupAfterMs: 1000 });
  const channel = createDesktopOperatorChannel({ presenter: shell.presenter, operatorId: "test", timeoutMs: 1000 });
  const current = harness({ shellOperatorChannel: channel });
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "codex" });
    const first = current.opened[0];
    await current.manager.send("start");
    const pending = first.input.shellOperatorChannel!({ command: "example", argv: ["example"], cwd: roots.one, toolCallId: "old" });
    await until(() => requests.length === 1);
    first.stream.push({ kind: "settled", summary: "native timeout", detail: { outcome: "timed_out" } });
    await until(() => shell.pendingCount() === 0);
    assert.notEqual((await pending)?.outcome, "allow");
    assert.equal(shell.respond({ id: requests[0].id, allow: true }).expired, true);
    assert.equal(expired[0].runtime, "codex");
    await current.manager.send("new turn");
    const secondPending = first.input.shellOperatorChannel!({ command: "second", argv: ["second"], cwd: roots.one, toolCallId: "new" });
    await until(() => requests.length === 2);
    await current.manager.stop({ projectRoot: roots.one, roleId: "A", runtime: "codex" });
    assert.notEqual((await secondPending)?.outcome, "allow");
    assert.equal(shell.respond({ id: requests[1].id, allow: true }).expired, true);
  } finally { await current.manager.stop(); shell.rejectAllPending("test cleanup"); roots.cleanup(); }
});

test("D1 state debouncing and constrained bridges preserve project/runtime identity", () => {
  const received: { roleId: string; projectRoot: string; runtime: RuntimeKind }[] = [];
  const debouncer = createRoleStateDebouncer({ key: (item: typeof received[number]) => `${item.projectRoot}:${item.roleId}:${item.runtime}`, send: (item) => received.push(item) });
  debouncer.push({ roleId: "A", projectRoot: "/one", runtime: "pi" });
  debouncer.push({ roleId: "A", projectRoot: "/one", runtime: "codex" });
  debouncer.flush();
  assert.equal(received.length, 2);
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const preload = fs.readFileSync(path.join(repo, "app/preload.cjs"), "utf8");
  const main = fs.readFileSync(path.join(repo, "app/main.ts"), "utf8");
  for (const ipc of ["runtime-config:get", "runtime-config:save", "session:history-get", "session:operator-expired", "session:live-views"]) {
    assert.ok(preload.includes(ipc)); assert.ok(main.includes(ipc));
  }
  for (const source of ["interface.ts", "session.ts", "runtime-history.ts", "runtime-config.ts"]) {
    const code = fs.readFileSync(path.join(repo, "app/desktop", source), "utf8");
    assert.ok(!/from ["'][^"']*src\/provider\//.test(code), `${source} imports no Provider`);
    assert.ok(!code.includes("lastRuntime"), `${source} has no mutable global runtime routing`);
  }
});


test("D1 last busy Pi in another project releases queued profile rebuild without changing ambient mid-turn", async () => {
  let applyCount = 0;
  const current = harness({ prepareRuntimeProfile: async () => {
    if (current.manager.profileRevision("pi") > 0) assert.equal(current.manager.hasBusyRuntime("pi"), false, "ambient application only happens while all Pi turns are idle");
    applyCount += 1;
  } });
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "pi" });
    await current.manager.send("one old");
    await current.manager.open({ projectRoot: roots.two, roleId: "A", runtime: "pi" });
    await current.manager.send("two old");
    current.manager.profileChanged("pi");
    assert.equal((await current.manager.send("one new", undefined, { projectRoot: roots.one, roleId: "A", runtime: "pi" })).queued, true);
    current.opened[0].stream.push({ kind: "settled", summary: "one ended" });
    await until(() => current.envelopes.some((event) => event.projectRoot === roots.one && event.event.summary === "one ended"));
    assert.equal(current.opened.length, 2, "other project Pi still busy, no rebuild/application");
    assert.equal(applyCount, 2, "only initial creations so far");
    current.opened[1].stream.push({ kind: "settled", summary: "two ended" });
    await until(() => current.opened.length === 3 && current.opened[2].sent.length > 0);
    assert.equal(current.opened[2].root, roots.one);
    assert.equal(current.opened[2].runtime, "pi");
    assert.deepEqual(current.opened[2].sent, ["one new"]);
    assert.equal(applyCount, 3);
  } finally { await current.manager.stop(); roots.cleanup(); }
});

test("D1 confirmation bridge keeps original signal identity and an old disposed stream cannot cancel a new handle card", async () => {
  const requests: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ presenter: (request) => requests.push(request), operatorId: "D1" });
  const original = new AbortController();
  const current = harness({ customerInput: (request, context, metadata) => {
    assert.equal(metadata?.signal, original.signal);
    return channel.customerInput(request, context, metadata);
  } });
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "su", runtime: "claude" });
    const first = current.opened[0];
    const pending = first.input.customerInput!({ kind: "confirm", title: "old" }, { signal: original.signal, runtime: "claude", turnId: "original", toolCallId: "actual-call" });
    assert.equal(requests[0].runtime, "claude");
    assert.equal(requests[0].turnId, "original");
    assert.equal(requests[0].toolCallId, "actual-call");
    assert.notEqual(requests[0].id, requests[0].toolCallId);
    original.abort();
    assert.equal((await pending)?.outcome, "unavailable");
    assert.equal(channel.respond({ id: requests[0].id, decision: { kind: "confirm", confirmed: true } }).expired, true);
    await current.manager.stop({ projectRoot: roots.one, roleId: "su", runtime: "claude" });
    await current.manager.open({ projectRoot: roots.one, roleId: "su", runtime: "claude" });
    first.stream.push({ kind: "settled", summary: "late old" });
    await current.manager.send("new active");
    assert.deepEqual(current.opened[1].sent, ["new active"]);
    assert.ok(!current.envelopes.some((event) => event.event.summary === "late old"));
  } finally { await current.manager.stop(); channel.rejectAllPending("cleanup"); roots.cleanup(); }
});


test("D1 old Pi JSONL is a display-only fallback and never becomes Codex/Claude history or native restore proof", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "legacy.jsonl"), JSON.stringify({ type: "session", id: "legacy", version: 3 }) + "\n" + JSON.stringify({ type: "message", message: { role: "user", content: "legacy text" } }) + "\n");
  try {
    assert.ok((await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "pi" })).rows.some((row) => row.text === "legacy text"));
    for (const runtime of ["codex", "claude"] as const) assert.deepEqual((await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime })).rows, []);
  } finally { temp.cleanup(); }
});

test("D1R ANS history preserves authoritative turn/event identity, independent same text and delta order", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A", "claude", "ans");
  fs.mkdirSync(directory, { recursive: true });
  const entries = [
    { kind: "user", text: "same input", at: "2026-10-14T00:00:01Z", turnId: "first" },
    { kind: "event", at: "2026-10-14T00:00:02Z", turnId: "first", event: { kind: "message", summary: "same reply", turnId: "provider-other", detail: { type: "assistant_delta" } } },
    { kind: "event", at: "2026-10-14T00:00:03Z", turnId: "first", event: { kind: "message", summary: " tail", turnId: "first", detail: { type: "assistant_delta" } } },
    { kind: "event", at: "2026-10-14T00:00:04Z", turnId: "first", event: { kind: "tool_call", summary: "write", turnId: "provider-other", detail: { toolName: "write_file", toolCallId: "call", args: { path: "src/a.ts" } } } },
    { kind: "event", at: "2026-10-14T00:00:05Z", turnId: "first", event: { kind: "accepted", summary: "written", turnId: "provider-other", detail: { toolName: "write_file", toolCallId: "call", ok: true } } },
    { kind: "user", text: "same input", at: "2026-10-14T00:00:06Z", turnId: "second" },
    { kind: "event", at: "2026-10-14T00:00:07Z", event: { kind: "message", summary: "same reply", turnId: "second", detail: { type: "assistant_delta" } } },
    { kind: "event", at: "2026-10-14T00:00:08Z", event: { kind: "denied", summary: "blocked", turnId: "second", detail: { toolName: "write_file", toolCallId: "other", ok: false } } },
    { kind: "user", text: "without ID", at: "2026-10-14T00:00:09Z" },
  ];
  fs.writeFileSync(path.join(directory, "replay.jsonl"), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  try {
    const history = await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "claude" });
    assert.equal(history.error, null);
    assert.equal(history.rows.length, entries.length, "mapper preserves every original event, including consecutive delta fragments");
    assert.deepEqual(history.rows.map((row) => row.text), ["same input", "same reply", " tail", "write", "written", "same input", "same reply", "blocked", "without ID"]);
    assert.deepEqual(history.rows.map((row) => row.turnId), ["first", "first", "first", "first", "first", "second", "second", "second", undefined]);
    assert.deepEqual(history.rows.map((row) => row.eventKind), [undefined, "message", "message", "tool_call", "accepted", undefined, "message", "denied", undefined]);
    for (const row of history.rows.filter((row) => row.kind === "user")) assert.equal(Object.hasOwn(row, "eventKind"), false);
    for (const row of history.rows.filter((row) => row.activity)) assert.equal(row.activity!.turnId, row.turnId, "activity and top-level ID have the same authoritative precedence");
    assert.equal(history.rows[4].activity?.target, "src/a.ts", "existing target inheritance remains intact");
    assert.equal(Object.hasOwn(history.rows.at(-1)!, "turnId"), false, "absent authoritative ID remains absent");
  } finally { temp.cleanup(); }
});

test("G-5 wave 2：推理行回放载体——reasoning message 事件的回放行携带投影形 row.reasoning（逐字/幂等）；坏件与旧数据无该字段 ⇒ 原行为逐字", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A", "claude", "ans");
  fs.mkdirSync(directory, { recursive: true });
  // 存量**投影形**（Service 投影单点写盘后的形状；读取侧再投影＝幂等归一，形状不变）。
  const projected = { version: 1, source: "reasoning", reasoning: { text: { text: "先看调用点，再改边界。", truncated: false, redacted: false }, status: "complete", durationMs: 5200 }, turnId: "t1" };
  const entries = [
    { kind: "user", text: "问", at: "2026-10-16T00:00:01Z", turnId: "t1" },
    { kind: "event", at: "2026-10-16T00:00:02Z", turnId: "t1", event: { kind: "message", summary: "已思考", turnId: "t1", detail: projected } },
    // 坏件（source=reasoning 但缺投影载荷）——Service 读取侧归投影为 reasoning-diagnostic ⇒ 不携带新字段。
    { kind: "event", at: "2026-10-16T00:00:03Z", turnId: "t1", event: { kind: "message", summary: "已思考", turnId: "t1", detail: { version: 1, source: "reasoning" } } },
    // 普通 message 行（无 reasoning 身份）⇒ 逐字不变。
    { kind: "event", at: "2026-10-16T00:00:04Z", turnId: "t1", event: { kind: "message", summary: "普通回复", turnId: "t1", detail: { type: "assistant_delta" } } },
  ];
  fs.writeFileSync(path.join(directory, "replay.jsonl"), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  try {
    const history = await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "claude" });
    assert.equal(history.error, null);
    const withReasoning = history.rows.filter((row) => Object.hasOwn(row, "reasoning"));
    assert.equal(withReasoning.length, 1, "恰 reasoning 投影行携带 row.reasoning（幂等透传）");
    assert.deepEqual(withReasoning[0].reasoning, projected.reasoning, "逐字＝RuntimeReasoningDisplayDetailV1.reasoning（text DisplayTextV1/status/durationMs）");
    assert.equal(withReasoning[0].kind, "assistant", "其余行字段逐字不变（kind/text 回落面保留）");
    assert.equal(withReasoning[0].text, "已思考");
    assert.equal(withReasoning[0].turnId, "t1", "turnId 保留（渲染侧行身份用）");
    // 坏件/旧数据（无该字段）：行为逐字——仍是 assistant 文本行，且对象上不新增 reasoning 键。
    const fallbacks = history.rows.filter((row) => row.text === "已思考");
    assert.equal(fallbacks.length, 2, "投影行 + 坏件行都保留「已思考」摘要文本");
    assert.equal(Object.hasOwn(fallbacks[1], "reasoning"), false, "无投影载荷 ⇒ 不携带新字段（原行为逐字）");
    assert.equal(history.rows.at(-1)!.text, "普通回复");
    assert.equal(Object.hasOwn(history.rows.at(-1)!, "reasoning"), false, "普通行不受影响");
  } finally { temp.cleanup(); }
});

test("D1R legacy Pi rows keep optional turn/event metadata absent", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "legacy.jsonl"), [
    { type: "session", id: "legacy", version: 3 },
    { type: "message", message: { role: "user", content: "legacy user" } },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: "legacy assistant" }] } },
  ].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  try {
    const history = await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "pi" });
    assert.equal(history.error, null);
    assert.deepEqual(history.rows.map((row) => row.text), ["legacy user", "legacy assistant"]);
    for (const row of history.rows) {
      assert.equal(Object.hasOwn(row, "turnId"), false);
      assert.equal(Object.hasOwn(row, "eventKind"), false);
    }
  } finally { temp.cleanup(); }
});

test("D1R2 direct and queued identical inputs retain original client ID through delayed old settled", async () => {
  const current = harness();
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "codex" });
    const source = current.opened[0];
    source.handle.send = async (text, opts) => {
      source.sent.push(text);
      const turns = ["first-turn", "second-turn", "third-turn"];
      opts?.onTurnStarted?.({ turnId: turns[source.sent.length - 1], roleId: "A", runtime: "codex" });
    };
    await current.manager.send("same", undefined, undefined, { clientMessageId: "first-client" });
    assert.equal((await current.manager.send("same", undefined, undefined, { clientMessageId: "second-client" })).queued, true);
    source.stream.push({ kind: "message", summary: "first event", roleId: "A", runtime: "codex", turnId: "first-turn" });
    source.stream.push({ kind: "settled", summary: "first settled", roleId: "A", runtime: "codex", turnId: "first-turn" });
    await until(() => source.sent.length === 2);
    source.stream.push({ kind: "message", summary: "second event", roleId: "A", runtime: "codex", turnId: "second-turn" });
    source.stream.push({ kind: "settled", summary: "delayed first settled", roleId: "A", runtime: "codex", turnId: "first-turn" });
    await until(() => current.envelopes.some((event) => event.event.summary === "delayed first settled"));
    const eventBySummary = (summary: string) => current.envelopes.find((event) => event.event.summary === summary)!;
    assert.equal(eventBySummary("first event").clientMessageId, "first-client");
    assert.equal(eventBySummary("first settled").clientMessageId, "first-client");
    assert.equal(eventBySummary("second event").clientMessageId, "second-client");
    assert.equal(eventBySummary("delayed first settled").clientMessageId, "first-client");
    assert.equal((await current.manager.send("third", undefined, undefined, { clientMessageId: "third-client" })).queued, true, "old settled must not clear second turn busy");
    source.stream.push({ kind: "settled", summary: "second settled", roleId: "A", runtime: "codex", turnId: "second-turn" });
    await until(() => source.sent.length === 3);
    source.stream.push({ kind: "message", summary: "third event", roleId: "A", runtime: "codex", turnId: "third-turn" });
    await until(() => current.envelopes.some((event) => event.event.summary === "third event"));
    assert.equal(eventBySummary("third event").clientMessageId, "third-client");
  } finally { await current.manager.stop(); roots.cleanup(); }
});

test("D1R2 anonymous dispatch occupies its own origin and unknown/legacy events cannot borrow the next client", async () => {
  const current = harness({ openRoleSession: async (input) => {
    const stream = queue<OrchestrationEvent>();
    const sent: string[] = [];
    const handle: RoleSessionHandle = {
      runtime: input.runtime,
      async send(text, opts) {
        sent.push(text);
        let turnId = "anonymous-turn";
        if (sent.length === 2) turnId = "client-turn";
        opts?.onTurnStarted?.({ turnId, roleId: input.roleId, runtime: input.runtime! });
      }, events: () => stream.events(), async dispose() { stream.close(); },
    };
    current.opened.push({ root: input.project.projectRoot, role: input.roleId, runtime: input.runtime!, stream, sent, input, handle });
    return handle;
  } });
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "su", runtime: "codex" });
    await current.opened[0].input.dispatchTask!({ roleId: "A", task: "anonymous" });
    await until(() => current.opened.some((item) => item.role === "A" && item.sent.length === 1));
    const source = current.opened.find((item) => item.role === "A")!;
    const target = { projectRoot: roots.one, roleId: "A", runtime: "codex" as const };
    assert.equal((await current.manager.send("client", undefined, target, { clientMessageId: "client" })).queued, true);
    source.stream.push({ kind: "message", summary: "anonymous event", roleId: "A", runtime: "codex", turnId: "anonymous-turn" });
    source.stream.push({ kind: "settled", summary: "anonymous settled", roleId: "A", runtime: "codex", turnId: "anonymous-turn" });
    await until(() => source.sent.length === 2);
    source.stream.push({ kind: "message", summary: "foreign unknown", roleId: "B", runtime: "codex", turnId: "unknown" });
    source.stream.push({ kind: "message", summary: "legacy missing ID" });
    source.stream.push({ kind: "message", summary: "client event", roleId: "A", runtime: "codex", turnId: "client-turn" });
    source.stream.push({ kind: "message", summary: "unclaimed unknown", roleId: "A", runtime: "codex", turnId: "other-unknown" });
    await until(() => current.envelopes.some((event) => event.event.summary === "unclaimed unknown"));
    for (const summary of ["anonymous event", "anonymous settled", "foreign unknown", "legacy missing ID", "unclaimed unknown"]) {
      assert.equal(Object.hasOwn(current.envelopes.find((event) => event.event.summary === summary)!, "clientMessageId"), false, summary);
    }
    assert.equal(current.envelopes.find((event) => event.event.summary === "client event")?.clientMessageId, "client");
  } finally { await current.manager.stop(); roots.cleanup(); }
});

test("D1R2 actual Pipeline/Service returns original client IDs and real distinct turn IDs for same text", async () => {
  const temp = fixture({ trio: true });
  const events: SessionEventEnvelope[] = [];
  const releases: (() => void)[] = [];
  const factory: RuntimeProviderFactory = (options) => (options.registerToolDisplayProfile?.({ credentials: [] }), {
    async composeContext() { return { systemPrompt: "" }; },
    async bindRole(role) {
      let promptCount = 0;
      const stream = queue<SessionEvent>();
      return {
        runtime: options.runtime,
        async prompt() {
          promptCount += 1;
          stream.push({ kind: "message", summary: `${role.id}:start ${promptCount}` });
          if (role.id === "chief") await new Promise<void>((resolve) => releases.push(resolve));
          stream.push({ kind: "settled", summary: "done", detail: { outcome: "completed" } });
        }, events: () => stream.events(), async dispose() { releases.forEach((release) => release()); stream.close(); },
      };
    },
  });
  const desktop = createDesktopInterface({ pickDirectory: async () => null, emitEvent: (event) => events.push(event), envFilePath: temp.envPath, piConfigEnv: {}, runtimeOptions: { providerFactories: { claude: factory } } });
  try {
    await desktop.listProject({ projectRoot: temp.root });
    await desktop.openSession({ projectRoot: temp.root, roleId: "chief", runtime: "claude" });
    const target = { projectRoot: temp.root, roleId: "chief", runtime: "claude" as const };
    const first = desktop.sendSession({ text: "same", target, metadata: { clientMessageId: "actual-first" } });
    await until(() => events.some((event) => event.event.summary === "chief:start 1"));
    assert.equal((await desktop.sendSession({ text: "same", target, metadata: { clientMessageId: "actual-second" } })).queued, true);
    releases[0](); await first;
    await until(() => events.some((event) => event.event.summary === "chief:start 2"));
    const firstEvent = events.find((event) => event.event.summary === "chief:start 1")!;
    const secondEvent = events.find((event) => event.event.summary === "chief:start 2")!;
    assert.equal(firstEvent.clientMessageId, "actual-first");
    assert.equal(secondEvent.clientMessageId, "actual-second");
    assert.ok(firstEvent.event.kind !== "handback" && firstEvent.event.turnId);
    assert.ok(secondEvent.event.kind !== "handback" && secondEvent.event.turnId);
    assert.notEqual(firstEvent.event.turnId, secondEvent.event.turnId);
    releases[1]();
    await until(() => events.filter((event) => event.roleId === "chief" && event.event.kind === "settled").length === 2);
    assert.deepEqual(events.filter((event) => event.roleId === "chief" && event.event.kind === "settled").map((event) => event.clientMessageId), ["actual-first", "actual-second"]);
  } finally { releases.forEach((release) => release()); await desktop.stopSession(); temp.cleanup(); }
});

test("D1R2 actual ack preserves a failed delayed terminal and the next aborted original client", async () => {
  const temp = fixture({ trio: true });
  const envelopes: SessionEventEnvelope[] = [];
  let releaseTerminal!: () => void;
  const terminalGate = new Promise<void>((resolve) => { releaseTerminal = resolve; });
  let terminalPaused = false;
  let releaseNative: (() => void) | undefined;
  const provider: RuntimeProviderFactory = (options) => (options.registerToolDisplayProfile?.({ credentials: [] }), {
    async composeContext() { return { systemPrompt: "" }; },
    async bindRole(role) {
      const stream = queue<SessionEvent>();
      let calls = 0;
      return { runtime: options.runtime,
        async prompt() {
          calls += 1;
          if (role.id === "chief" && calls === 1) throw new Error("fake first native failure");
          stream.push({ kind: "message", summary: `${role.id}:native ${calls}` });
          if (role.id === "chief" && calls === 2) await new Promise<void>((resolve) => { releaseNative = resolve; });
          stream.push({ kind: "settled", summary: "native ended", detail: { outcome: "completed" } });
        }, events: () => stream.events(), async abort() { releaseNative?.(); }, async dispose() { releaseNative?.(); stream.close(); },
      };
    },
  });
  const desktop = createDesktopInterface({ pickDirectory: async () => null, emitEvent: (event) => envelopes.push(event), envFilePath: temp.envPath, piConfigEnv: {}, runtimeOptions: { providerFactories: { codex: provider } },
    openRoleSessionFn: async (input, deps) => {
      const actual = await openRoleSession(input, deps);
      if (input.roleId !== "chief") return actual;
      return { runtime: actual.runtime, send: (text, opts) => actual.send(text, opts), abort: () => actual.abort!(), async dispose() { releaseTerminal(); await actual.dispose(); },
        async *events() {
          for await (const event of actual.events()) {
            if (event.kind === "settled" && !terminalPaused) { terminalPaused = true; await terminalGate; }
            yield event;
          }
        },
      };
    },
  });
  try {
    await desktop.listProject({ projectRoot: temp.root });
    await desktop.openSession({ projectRoot: temp.root, roleId: "chief", runtime: "codex" });
    const target = { projectRoot: temp.root, roleId: "chief", runtime: "codex" as const };
    const failed = await desktop.sendSession({ text: "same", target, metadata: { clientMessageId: "failed-original" } });
    assert.equal(failed.ok, false);
    await until(() => terminalPaused);
    const next = desktop.sendSession({ text: "same", target, metadata: { clientMessageId: "aborted-original" } });
    await until(() => releaseNative !== undefined);
    releaseTerminal();
    await until(() => envelopes.some((event) => event.event.kind === "settled" && event.clientMessageId === "failed-original"));
    assert.equal((await desktop.sendSession({ text: "after abort", target, metadata: { clientMessageId: "after-original" } })).queued, true, "late failed terminal cannot clear a newer turn busy");
    await desktop.abortSession({ projectRoot: temp.root, roleId: "chief", runtime: "codex" });
    assert.equal((await next).ok, false);
    await until(() => envelopes.some((event) => event.event.kind === "settled" && event.clientMessageId === "aborted-original"));
    const failedTerminal = envelopes.find((event) => event.event.kind === "settled" && event.clientMessageId === "failed-original")!;
    const abortedTerminal = envelopes.find((event) => event.event.kind === "settled" && event.clientMessageId === "aborted-original")!;
    assert.equal((failedTerminal.event as SessionEvent).detail && ((failedTerminal.event as SessionEvent).detail as { outcome: string }).outcome, "failed");
    assert.equal(((abortedTerminal.event as SessionEvent).detail as { outcome: string }).outcome, "aborted");
    assert.notEqual((failedTerminal.event as SessionEvent).turnId, (abortedTerminal.event as SessionEvent).turnId);
  } finally { releaseTerminal(); releaseNative?.(); await desktop.stopSession(); temp.cleanup(); }
});

test("D1R2 no-ack failure and legacy/unknown events cannot lend an old client ID to a later acknowledged call", async () => {
  const current = harness();
  const roots = projectRoots();
  try {
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "codex" });
    const source = current.opened[0];
    let calls = 0;
    source.handle.send = async (text, opts) => {
      calls += 1;
      if (calls === 1) throw new Error("rejected before a turn exists");
      source.sent.push(text);
      opts?.onTurnStarted?.({ turnId: "next-real-turn", roleId: "A", runtime: "codex" });
    };
    assert.equal((await current.manager.send("same", undefined, undefined, { clientMessageId: "never-started" })).ok, false);
    await current.manager.send("same", undefined, undefined, { clientMessageId: "next-original" });
    source.stream.push({ kind: "message", summary: "unknown old", roleId: "A", runtime: "codex", turnId: "never-started-turn" });
    source.stream.push({ kind: "message", summary: "no turn" });
    source.stream.push({ kind: "message", summary: "exact next", roleId: "A", runtime: "codex", turnId: "next-real-turn" });
    await until(() => current.envelopes.some((event) => event.event.summary === "exact next"));
    assert.equal(current.envelopes.find((event) => event.event.summary === "exact next")?.clientMessageId, "next-original");
    for (const summary of ["unknown old", "no turn"]) assert.equal(Object.hasOwn(current.envelopes.find((event) => event.event.summary === summary)!, "clientMessageId"), false);
    await current.manager.stop();
    await current.manager.open({ projectRoot: roots.one, roleId: "A", runtime: "codex" });
    const legacy = current.opened.at(-1)!;
    await current.manager.send("legacy", undefined, undefined, { clientMessageId: "unsupported-original" });
    legacy.stream.push({ kind: "message", summary: "legacy with ID but no ack", roleId: "A", runtime: "codex", turnId: "unsupported-turn" });
    legacy.stream.push({ kind: "settled", summary: "legacy without turn" });
    await until(() => current.envelopes.some((event) => event.event.summary === "legacy without turn"));
    for (const summary of ["legacy with ID but no ack", "legacy without turn"]) assert.equal(Object.hasOwn(current.envelopes.find((event) => event.event.summary === summary)!, "clientMessageId"), false);
  } finally { await current.manager.stop(); roots.cleanup(); }
});


test("typed prompt input history joins only actual same-turn input sources and preserves legacy facts", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A", "claude", "ans");
  fs.mkdirSync(directory, { recursive: true });
  const user = (turnId: string, text: string, at = "user-time") => ({ kind: "user", turnId, text, at });
  const echo = (turnId: string | undefined, text: string, roleId = "A") => ({ kind: "event", turnId, at: "echo-time", event: { kind: "message", summary: "readable echo", turnId, roleId, runtime: "claude", detail: { source: "prompt-input", text, imageCount: 2 } } });
  const entries = [user("first", "original input"), echo("first", "original input"), echo("second", "same input"), user("second", "same input"),
    user("third", "same input"), echo("third", "same input"), echo("first", "original input"),
    { kind: "event", at: "legacy", turnId: "first", event: { kind: "message", summary: "用户指令：original input" } },
    echo(undefined, "unknown"), user("", "unknown"), echo("foreign", "foreign input", "B")];
  const replay = path.join(directory, "replay.jsonl");
  const raw = entries.map(entry => JSON.stringify(entry)).join("\n") + "\n";
  fs.writeFileSync(replay, raw);
  try {
    const history = await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "claude" });
    assert.equal(history.error, null);
    assert.equal(history.rows.length, 7);
    assert.deepEqual(history.rows.slice(0, 3).map(row => [row.kind, row.text, row.at, row.turnId, row.input?.imageCount]), [
      ["user", "original input", "user-time", "first", 2], ["user", "same input", "user-time", "second", 2], ["user", "same input", "user-time", "third", 2]]);
    assert.equal(history.rows[3].kind, "assistant", "unknown legacy prefix stays an assistant fact");
    assert.equal(history.rows[4].kind, "user", "typed input without turn remains independently visible");
    assert.equal(history.rows[5].kind, "user", "unknown user is never guessed equal");
    assert.equal(history.rows[6].kind, "assistant", "foreign scope marker is not trusted");
    assert.equal(fs.readFileSync(replay, "utf8"), raw, "display mapping never rewrites audit history");
  } finally { temp.cleanup(); }
});

test("operator payload preserves original call identity and leaves absent legacy IDs absent", async () => {
  const requests: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "test", presenter: payload => requests.push(payload) });
  const pending = channel.customerInput({ kind: "confirm", title: "same title" }, { roleId: "A", projectRoot: "/one", runtime: "claude" });
  assert.equal(Object.hasOwn(requests[0], "turnId"), false);
  assert.equal(Object.hasOwn(requests[0], "toolCallId"), false);
  assert.equal(channel.respond({ id: requests[0].id, decision: { kind: "confirm", confirmed: true } }).ok, true);
  assert.equal((await pending)?.outcome, "answered");
  channel.rejectAllPending("cleanup");
});


test("history preserves canonical start/blocked/result phases for the same failed tool call", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A", "pi", "ans");
  fs.mkdirSync(directory, { recursive: true });
  const entries = [
    { phase: "start", kind: "tool_call", ok: undefined },
    { phase: "blocked", kind: "denied", ok: false },
    { phase: "result", kind: "denied", ok: false },
    { phase: undefined, kind: "denied", ok: false },
    { phase: undefined, kind: "accepted", ok: true },
  ].map(({ phase, kind, ok }) => ({ kind: "event", turnId: "actual-turn", at: "same-time", event: { kind, summary: "same summary", detail: { toolName: "request_confirmation", toolCallId: "actual-call", phase, ok, args: { title: "same" } } } }));
  fs.writeFileSync(path.join(directory, "replay.jsonl"), entries.map(entry => JSON.stringify(entry)).join("\n") + "\n");
  try {
    const history = await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "pi" });
    assert.equal(history.rows.length, 5, "mapper retains blocked and SDK failure facts independently");
    assert.deepEqual(history.rows.map(row => row.activity?.phase), ["start", "blocked", "result", "blocked", "result"]);
    assert.deepEqual(history.rows.map(row => row.activity?.status), ["call", "failed", "failed", "failed", "completed"]);
    assert.ok(history.rows.every(row => row.activity?.turnId === "actual-turn" && row.activity.toolCallId === "actual-call"));
    assert.equal(history.rows[0].anchor, "request", "canonical start preserves request anchor");
  } finally { temp.cleanup(); }
});

test("F-8-b：ANS 历史行分类以 display.process 结构化事实为准——进程跑完+非零退出不归 denied；timedOut 独立一类（事实经读侧再投影保留）", async () => {
  const temp = fixture();
  const directory = path.join(temp.root, ".ans", "sessions", "A", "pi", "ans");
  fs.mkdirSync(directory, { recursive: true });
  const display = (process: Record<string, unknown>) => ({
    version: 1, omissions: [],
    target: { kind: "command", value: { text: 'grep -rn "http" src/public', truncated: false, redacted: false } },
    resultText: { text: 'run_shell 已执行：grep -rn "http" src/public（exit 1）', truncated: false, redacted: false },
    process,
  });
  const entries = [
    { kind: "event", turnId: "t1", at: "2026-10-16T00:00:01Z", event: { kind: "denied", summary: "run_shell 已执行完成（退出码 1）：grep -rn \"http\" src/public", turnId: "t1", detail: { toolName: "run_shell", toolCallId: "c1", phase: "result", ok: false, status: "failed", errorCode: "TOOL_FAILED", display: display({ exitCode: 1 }) } } },
    { kind: "event", turnId: "t1", at: "2026-10-16T00:00:02Z", event: { kind: "denied", summary: "run_shell 超时终止：grep -rn \"http\" src/public", turnId: "t1", detail: { toolName: "run_shell", toolCallId: "c2", phase: "result", ok: false, status: "failed", display: display({ timedOut: true, signal: "SIGTERM" }) } } },
    { kind: "event", turnId: "t1", at: "2026-10-16T00:00:03Z", event: { kind: "denied", summary: "拒绝写入：目标不在角色允许范围", turnId: "t1", detail: { toolName: "write_file", toolCallId: "c3", phase: "blocked", ok: false, status: "failed" } } },
  ];
  fs.writeFileSync(path.join(directory, "replay.jsonl"), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  try {
    const history = await getSessionHistory({ projectRoot: temp.root, roleId: "A", runtime: "pi" });
    assert.equal(history.error, null);
    assert.equal(history.rows.length, 3);
    assert.equal(history.rows[0].kind, "tool", "① 非零退出（结构化事实）⇒ **不归 kind='denied'**（旧实现在此行归 denied）");
    assert.equal(history.rows[0].activity?.status, "returned", "① status **不归 failed**");
    assert.equal(history.rows[0].activity?.ok, false, "① ok 契约面照旧如实");
    assert.equal((history.rows[0].activity?.display as { process?: { exitCode?: number } } | undefined)?.process?.exitCode, 1, "① 结构化事实随行（读侧再投影后 exitCode 保留——桌面UI 按其同判据块改标签/去红）");
    assert.equal(history.rows[1].kind, "tool", "② timedOut 独立一类：不归 denied（不再与「已拒绝」混同）");
    assert.equal(history.rows[1].activity?.status, "failed", "② status 保持 failed（异常终止显著）");
    assert.equal((history.rows[1].activity?.display as { process?: { timedOut?: boolean } } | undefined)?.process?.timedOut, true, "② timedOut 事实经再投影保留");
    assert.equal(history.rows[2].kind, "denied", "③ 治理拒绝（blocked）照旧 denied——分流不误伤");
    assert.equal(history.rows[2].activity?.phase, "blocked", "③ blocked 阶段照旧");
  } finally { temp.cleanup(); }
});

test('A native-only Pi fallback stays readable through pure protected projection without raw anchor or template facts',async()=>{
 const temp=fixture();const key='ANS_WINDOW_LEGACY_FAKE_'+Date.now();const secret='legacy-fixture-secret-unique';process.env[key]=secret;
 const dir=path.join(temp.root,'.ans','sessions','A');fs.mkdirSync(dir,{recursive:true});
 const title='request '+secret;const file=path.join(dir,'legacy.jsonl');
 const raw=[{type:'session',id:'legacy'},
  {type:'message',timestamp:'2026-10-15T01:00:00Z',message:{role:'user',content:'user '+secret}},
  {type:'message',timestamp:'2026-10-15T01:00:01Z',message:{role:'assistant',content:[{type:'text',text:'answer '+secret},{type:'toolCall',id:'native-call',name:'request_confirmation',arguments:{title}}]}},
  {type:'message',timestamp:'2026-10-15T01:00:02Z',message:{role:'toolResult',toolCallId:'native-call',toolName:'request_confirmation',isError:true,content:[{type:'text',text:'failure '+secret}]}},
  {type:'message',timestamp:'2026-10-15T01:00:03Z',message:{role:'toolResult',toolCallId:'template-call',toolName:'run_shell',isError:false,content:[{type:'text',text:'run_shell 已执行：pretend command（exit 9）'}]}}
 ].map(entry=>JSON.stringify(entry)).join('\n')+'\n';fs.writeFileSync(file,raw);
 try{
  const history=await getSessionHistory({projectRoot:temp.root,roleId:'A',runtime:'pi'},{credentialEnvNames:[key]});
  assert.equal(history.error,null);assert.equal(history.rows.length,5);assert.equal(JSON.stringify(history).includes(secret),false);
  assert.ok(history.rows[0].text.includes('[REDACTED]'));
  const call=history.rows.find(r=>r.anchor==='request')!,result=history.rows.find(r=>r.anchor==='conclusion')!;
  assert.match(call.anchorKey!,/^legacy-anchor-v1:[0-9a-f]{64}$/);assert.equal(call.anchorKey,result.anchorKey);assert.equal(call.requestId,'native-call');assert.equal(result.requestId,'native-call');
  assert.equal(Object.hasOwn(call,'turnId'),false);assert.equal(Object.hasOwn(result,'turnId'),false,'native call ID never fabricates a Core turn');
  const template=history.rows.at(-1)!;assert.equal(template.activity?.target,'');assert.equal(template.activity?.display?.process,undefined,'old template text is readable but never becomes execution facts');
  assert.equal(fs.readFileSync(file,'utf8'),raw);
 }finally{delete process.env[key];temp.cleanup();}
});

test('A legacy provenance and authoritative metadata omissions survive the protected Window mapping',async()=>{
 const temp=fixture();const key='ANS_WINDOW_METADATA_FAKE_'+Date.now();const protectedTimestamp='2026-10-15T01:00:00.000Z';process.env[key]=protectedTimestamp;
 const dir=path.join(temp.root,'.ans','sessions','A');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'legacy-provenance.jsonl');
 const raw=[{type:'session',id:'provenance'},
 {type:'message',timestamp:protectedTimestamp,message:{role:'user',content:'ordinary text with protected timestamp metadata'}},
 {type:'message',timestamp:'2026-10-15T01:00:01Z',message:{role:'assistant',content:[{type:'toolCall',id:'read-call',name:'read_file',arguments:{path:'docs/kept.md'}}]}},
 {type:'message',timestamp:'2026-10-15T01:00:02Z',message:{role:'toolResult',toolCallId:'read-call',toolName:'read_file',isError:false,content:[{type:'text',text:'old readable result'}]}},
 {type:'message',timestamp:'2026-10-15T01:00:03Z',message:{role:'toolResult',toolCallId:'template-only',toolName:'run_shell',isError:false,content:[{type:'text',text:'run_shell 已执行：template command（exit 7）'}]}},
 {type:'message',timestamp:'2026-10-15T01:00:04Z',message:{role:'assistant',content:[{type:'toolCall',id:'x'.repeat(70000),name:'read_file',arguments:{path:'docs/oversize.md'}}]}},
 ].map(entry=>JSON.stringify(entry)).join('\n')+'\n';fs.writeFileSync(file,raw);
 try{
  const view=await getSessionHistory({projectRoot:temp.root,roleId:'A',runtime:'pi'},{credentialEnvNames:[key]});assert.equal(view.error,null);
  const result=view.rows.find(row=>row.activity?.toolName==='read_file'&&row.activity.phase==='result')!;
  assert.equal(result.activity?.target,'docs/kept.md');assert.equal(result.legacyTargetSource,'same-call');assert.equal(result.legacyStatusSource,'native-result');
  const shell=view.rows.find(row=>row.activity?.toolName==='run_shell')!;assert.equal(shell.activity?.status,'failed');assert.equal(shell.legacyStatusSource,'legacy-classifier');assert.equal(shell.legacyTargetSource,undefined);assert.equal(shell.activity?.target,'');assert.equal(shell.activity?.display?.process,undefined);
  assert.ok(view.rows.some(row=>row.metadataOmissions?.includes('timestamp')),'the projector—not Window inference—reports omitted protected timestamps');
  assert.ok(view.rows.some(row=>row.metadataOmissions?.includes('oversize-identity')),'oversized native identity diagnostics preserve the public omission flag');
  assert.equal(JSON.stringify(view).includes(protectedTimestamp),false);assert.equal(fs.readFileSync(file,'utf8'),raw);
 }finally{delete process.env[key];temp.cleanup();}
});

test('stop send facts use the original ACK/input/terminal, never the rejection text, and keep the current session',async()=>{
 for(const outcome of ['aborted','failed','timed_out'] as const){const current=harness();const roots=projectRoots();try{await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});const source=current.opened[0];let prompts=0;
 source.handle.send=async(_text,opts)=>{prompts++;const turnId='fact-'+outcome;opts?.onTurnStarted?.({turnId,roleId:'A',runtime:'codex'});source.stream.push({kind:'message',summary:'not used for classification',roleId:'A',runtime:'codex',turnId,detail:{source:'prompt-input',text:'actual accepted input'}});source.stream.push({kind:'settled',summary:'also not used',roleId:'A',runtime:'codex',turnId,detail:{outcome}});await until(()=>current.envelopes.some(e=>e.event.kind==='settled'&&e.event.turnId===turnId));throw new Error('same opaque failure for every outcome');};
 const result=await current.manager.send('input',undefined,undefined,{clientMessageId:'client'});assert.equal(result.ok,false);assert.equal(result.turnId,'fact-'+outcome);assert.equal(result.clientMessageId,'client');assert.equal(result.inputAccepted,true);assert.equal(result.outcome,outcome);assert.equal(result.sessionCurrent,true);assert.equal(prompts,1);
 assert.equal((await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'})).resumed,true,'a rejected turn does not dispose the actual handle');
 }finally{await current.manager.stop();roots.cleanup();}}
});

test('send rejection before public events remains unknown; later same-client different turns do not borrow outcomes',async()=>{
 const current=harness();const roots=projectRoots();try{await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});const source=current.opened[0];let calls=0;
 source.handle.send=async(_text,opts)=>{calls++;opts?.onTurnStarted?.({turnId:'turn-'+calls,roleId:'A',runtime:'codex'});throw new Error('opaque');};
 const first=await current.manager.send('same',undefined,undefined,{clientMessageId:'reused-client'});assert.equal(first.turnId,'turn-1');assert.equal(first.sessionCurrent,true);assert.equal(Object.hasOwn(first,'inputAccepted'),false);assert.equal(Object.hasOwn(first,'outcome'),false,'no waiting or guessing after early rejection');
 const second=await current.manager.send('same',undefined,undefined,{clientMessageId:'reused-client'});assert.equal(second.turnId,'turn-2');
 source.stream.push({kind:'message',summary:'old accepted',roleId:'A',runtime:'codex',turnId:'turn-1',detail:{source:'prompt-input',text:'same'}});source.stream.push({kind:'settled',summary:'late old abort',roleId:'A',runtime:'codex',turnId:'turn-1',detail:{outcome:'aborted'}});
 source.stream.push({kind:'settled',summary:'new timeout',roleId:'A',runtime:'codex',turnId:'turn-2',detail:{outcome:'timed_out'}});
 await until(()=>current.envelopes.some(e=>e.event.summary==='new timeout'));assert.equal(Object.hasOwn(first,'outcome'),false);assert.equal(Object.hasOwn(second,'outcome'),false,'returned snapshots are not mutated by late events');
 const terminals=current.envelopes.filter(e=>e.event.kind==='settled');assert.deepEqual(terminals.map(e=>[e.clientMessageId,e.event.kind!=='handback'&&e.event.turnId,(e.event as SessionEvent).detail]),[['reused-client','turn-1',{outcome:'aborted'}],['reused-client','turn-2',{outcome:'timed_out'}]]);assert.equal(calls,2);
 }finally{await current.manager.stop();roots.cleanup();}
});

test('no ACK and mismatched/unknown terminal metadata cannot manufacture accepted input or a stop outcome',async()=>{
 const current=harness();const roots=projectRoots();try{await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});const source=current.opened[0];
 source.handle.send=async()=>{source.stream.push({kind:'message',summary:'本轮已中止 用户指令：looks accepted',turnId:'unacknowledged',detail:{source:'prompt-input',text:'text'}});source.stream.push({kind:'settled',summary:'本轮已中止',turnId:'unacknowledged',detail:{outcome:'aborted'}});await until(()=>current.envelopes.some(e=>e.event.kind==='settled'));throw new Error('AbortError 本轮已中止');};
 const result=await current.manager.send('text',undefined,undefined,{clientMessageId:'not-started'});assert.equal(result.sessionCurrent,true);for(const field of ['turnId','inputAccepted','outcome'])assert.equal(Object.hasOwn(result,field),false,field);
 }finally{await current.manager.stop();roots.cleanup();}
});

test('send result reports the original handle is no longer current after replacement while its turn rejects',async()=>{
 const current=harness();const roots=projectRoots();try{await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});const source=current.opened[0];let release!:()=>void;
 source.handle.send=async(_text,opts)=>{opts?.onTurnStarted?.({turnId:'old-handle-turn',roleId:'A',runtime:'codex'});await new Promise<void>(r=>{release=r});throw new Error('opaque old failure');};
 const pending=current.manager.send('text',undefined,undefined,{clientMessageId:'old'});await until(()=>!!release);await current.manager.stop({projectRoot:roots.one,roleId:'A',runtime:'codex'});await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});release();const result=await pending;assert.equal(result.turnId,'old-handle-turn');assert.equal(result.sessionCurrent,false);assert.equal(Object.hasOwn(result,'outcome'),false);
 }finally{await current.manager.stop();roots.cleanup();}
});

test('actual Core request_choice abort preserves accepted/current facts, expires the old decision and allows one explicit next prompt',async()=>{
 const temp=fixture();const envelopes:SessionEventEnvelope[]=[];const requests:OperatorRequestPayload[]=[];
 const channel=createCustomerInputChannel({operatorId:'stop-test',presenter:request=>requests.push(request)});let prompts=0,firstFinished=false;
 const provider:RuntimeProviderFactory=options=>{options.registerToolDisplayProfile?.({credentials:[]});return {async composeContext(){return {systemPrompt:''}},async bindRole(role){const stream=queue<SessionEvent>();return {runtime:options.runtime,async prompt(){prompts++;const turnId=options.currentTurnId();try{if(prompts===1){const choice=options.tools.find(tool=>tool.name==='request_choice')!;assert.ok(choice);await choice.handler({name:'request_choice',toolCallId:'actual-stop-choice',args:{title:'controlled stop choice',options:[{id:'one',label:'One'},{id:'two',label:'Two'}]}});}stream.push({kind:'settled',summary:'native done',runtime:options.runtime,roleId:role.id,turnId,detail:{outcome:'completed'}});}finally{if(prompts===1)firstFinished=true;}},events:()=>stream.events(),async abort(){},async dispose(){stream.close();}};}}};
 // B3c：e71501c 后 desktop.sendSession 只收 chief 客户消息；本用例的主体是真实 Pipeline 的
 // request_choice/abort 语义（single 内置 su 才有客户确认制），故直接在 SessionManager 层驱动同一真实链，
 // 不经客户入口（断言不变：accepted/current/turnId/terminal/expiry/next prompt）。
 const current=harness({openRoleSession:(input,deps)=>openRoleSession({...input,autoRepin:false},deps),customerInput:channel.customerInput,runtimeOptions:{providerFactories:{codex:provider}}});
 try{assert.equal((await current.manager.open({projectRoot:temp.root,roleId:'su',runtime:'codex'})).ok,true);
 const pending=current.manager.send('first explicit prompt',undefined,undefined,{clientMessageId:'actual-stop'});await until(()=>requests.length===1);assert.equal((await current.manager.abort({projectRoot:temp.root,roleId:'su',runtime:'codex'})).ok,true);
 const result=await pending;await until(()=>current.envelopes.some(e=>e.event.kind==='settled'&&e.clientMessageId==='actual-stop'));
 const terminal=current.envelopes.find(e=>e.event.kind==='settled'&&e.clientMessageId==='actual-stop')!;assert.equal((terminal.event as SessionEvent).detail && ((terminal.event as SessionEvent).detail as {outcome:string}).outcome,'aborted');assert.equal(result.inputAccepted,true);assert.equal(result.sessionCurrent,true);assert.equal(result.turnId,terminal.event.kind!=='handback'&&terminal.event.turnId);if(result.outcome!==undefined)assert.equal(result.outcome,'aborted');
 assert.equal(channel.respond({id:requests[0].id,decision:{kind:'choice',selected:['one']}}).expired,true);await until(()=>firstFinished);assert.equal(prompts,1,'stop never repeats the model input');
 assert.equal((await current.manager.send('second explicit prompt',undefined,undefined,{clientMessageId:'after-stop'})).ok,true);assert.equal(prompts,2);assert.equal((await current.manager.open({projectRoot:temp.root,roleId:'su',runtime:'codex'})).resumed,true);
 }finally{await current.manager.stop();channel.rejectAllPending('cleanup');temp.cleanup();}
});

test('same client IDs across sequential actual turns retain separate first public outcomes',async()=>{
 const current=harness();const roots=projectRoots();try{await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});const source=current.opened[0];let calls=0;
 source.handle.send=async(_text,opts)=>{const index=++calls;const turnId='sequential-'+index;opts?.onTurnStarted?.({turnId,roleId:'A',runtime:'codex'});source.stream.push({kind:'message',summary:'input',turnId,detail:{source:'prompt-input',text:'same'}});source.stream.push({kind:'settled',summary:'authoritative first '+index,turnId,detail:{outcome:index===1?'aborted':'completed'}});source.stream.push({kind:'settled',summary:'duplicate '+index,turnId,detail:{outcome:'failed'}});await until(()=>current.envelopes.some(e=>e.event.summary==='duplicate '+index));throw new Error('same opaque rejection');};
 const first=await current.manager.send('same',undefined,undefined,{clientMessageId:'same-client'});const second=await current.manager.send('same',undefined,undefined,{clientMessageId:'same-client'});assert.equal(first.outcome,'aborted');assert.equal(second.outcome,'completed');assert.equal(first.inputAccepted,true);assert.equal(second.inputAccepted,true);assert.notEqual(first.turnId,second.turnId);assert.equal(calls,2);
 }finally{await current.manager.stop();roots.cleanup();}
});

test('foreign scope terminal and typed input cannot lend facts to a correctly acknowledged turn',async()=>{
 const current=harness();const roots=projectRoots();try{await current.manager.open({projectRoot:roots.one,roleId:'A',runtime:'codex'});const source=current.opened[0];
 source.handle.send=async(_text,opts)=>{opts?.onTurnStarted?.({turnId:'claimed',roleId:'A',runtime:'codex'});source.stream.push({kind:'message',summary:'foreign accepted',turnId:'claimed',roleId:'B',runtime:'codex',detail:{source:'prompt-input',text:'text'}});source.stream.push({kind:'settled',summary:'foreign terminal',turnId:'claimed',roleId:'A',runtime:'pi',detail:{outcome:'aborted'}});await until(()=>current.envelopes.some(e=>e.event.summary==='foreign terminal'));throw new Error('opaque');};
 const result=await current.manager.send('text',undefined,undefined,{clientMessageId:'client'});assert.equal(result.turnId,'claimed');assert.equal(Object.hasOwn(result,'inputAccepted'),false);assert.equal(Object.hasOwn(result,'outcome'),false);assert.ok(current.envelopes.filter(e=>e.event.summary.startsWith('foreign')).every(e=>e.clientMessageId===undefined));
 }finally{await current.manager.stop();roots.cleanup();}
});
