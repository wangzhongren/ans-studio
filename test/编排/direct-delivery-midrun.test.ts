import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { DirectDelivery, DirectFileSnapshot } from '../../src/model/direct-delivery.ts';
import { DirectDeliveryService, enqueue, readyItems, settlePlanningContract } from '../../src/service/direct-delivery/public.ts';
import { compareChangeScope, completeChangeApply, directChangeAllowsJob, directChangeFenced, reusableChangeJobIds, settleChangeFailure, settleChangeReview }
  from '../../src/service/direct-delivery/midrun-change.ts';
import { candidateProofs, readPlan } from '../../src/service/direct-delivery/reports.ts';

const plan = {
  schemaVersion: 1, objectives: ['Deliver written features'], outOfScope: [],
  roles: ['alpha', 'beta', 'child'].map(id => ({ id: `${id}-worker`, duty: 'Own ' + id, writePaths: [`${id}.js`] })),
  workItems: ['alpha', 'beta', 'child'].map(id => ({ id: `${id}-task`, roleId: `${id}-worker`, paths: [`${id}.js`],
    dependsOn: id === 'child' ? ['alpha-task'] : [] })),
  acceptance: [
    ...['alpha', 'beta'].map((id, index) => ({ id: `AC-${index + 1}`, scope: 'self-test', behavior: `${id} is valid JavaScript`,
      capability: 'module-shell', source: 'task-command', evidence: ['command-receipt'], workItemId: `${id}-task` })),
    { id: 'AC-3', scope: 'verification', behavior: 'Files implement the requested behavior', capability: 'module-inspection',
      source: 'candidate-file', evidence: ['file'], paths: ['alpha.js', 'beta.js'] },
  ],
};

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ans-direct-change-'));
  const project = join(root, 'project');
  const service = new DirectDeliveryService(join(root, 'data'));
  t.after(() => { service.dispose(); rmSync(root, { recursive: true, force: true }); });
  const draft = readPlan(JSON.stringify(plan), () => true, true);
  const initial = service.start(project, 'project-one', 'claude', { id: 'request', text: 'Start project' });
  const pending = service.modify(initial, value => {
    const planning = value.jobs[0]!;
    planning.status = 'done';
    settlePlanningContract(value, draft, planning.id);
  });
  const decide = (value: DirectDelivery, option: string) => service.decide(value, value.approval!.id, option, '', 'customer', () => {});
  const approved = decide(pending, 'approve');
  const send = (id: string, text: string) => service.start(project, 'project-one', 'claude', { id, text });
  const answer = (value: DirectDelivery, review: Parameters<typeof settleChangeReview>[2]) => service.modify(value, current => {
    const job = current.jobs.find(row => row.id === value.change!.jobId)!;
    job.status = 'done';
    settleChangeReview(current, job, review);
  });
  return { project, service, draft, approved, decide, send, answer };
}

test('midrun questions hold old publication, preserve signed scope and deduplicate replay after close', t => {
  const fx = fixture(t);
  const awaiting = fx.service.modify(fx.approved, value => {
    value.approval = { id: 'delivery-card', kind: 'delivery', summary: 'Release', options: [{ id: 'approve', label: 'Approve' }] };
    enqueue(value, 'delivery', '执行', 'Write back');
  });
  const pending = fx.send('question', 'How is it going?');
  assert.equal(pending.id, awaiting.id);
  assert.equal(pending.approval, undefined);
  assert.equal(pending.change?.suspendedApproval?.id, 'delivery-card');
  assert.equal(directChangeFenced(pending), true);
  assert.equal(directChangeAllowsJob(pending, pending.jobs.find(job => job.kind === 'delivery')!), false);
  assert.equal(directChangeAllowsJob(pending, pending.jobs.find(job => job.kind === 'baseline')!), true);
  assert.throws(() => fx.decide(awaiting, 'approve'), /决定已经变更/);
  assert.equal(fx.send('question', 'How is it going?').jobs.length, pending.jobs.length);
  assert.throws(() => fx.send('question', 'Other text'), /请求标识/);

  const answered = fx.answer(pending, { kind: 'answer', text: 'The current candidate is being checked.' });
  assert.equal(directChangeFenced(answered), false);
  assert.deepEqual(answered.contract, awaiting.contract);
  assert.deepEqual(answered.inputs, awaiting.inputs);
  assert.equal(answered.approval?.id, 'delivery-card');
  assert.deepEqual(fx.service.view(fx.project)?.changeMessages?.map(({ kind, text }) => ({ kind, text })), [
    { kind: 'input', text: 'How is it going?' }, { kind: 'answer', text: 'The current candidate is being checked.' },
  ]);

  const publishing = fx.service.modify(answered, value => {
    const job = value.jobs.find(row => row.kind === 'delivery')!;
    job.status = 'active';
    job.attempt = 1;
  });
  assert.throws(() => fx.send('late', 'Change a file'), /已开始写回/);
  fx.service.close(publishing, 'delivered');
  assert.equal(fx.send('question', 'How is it going?').id, answered.id);
  assert.equal(fx.service.active().length, 0);
});

test('clarification releases the hold and a targeted objective revision requires approval', t => {
  const fx = fixture(t);
  const pending = fx.send('ambiguous', 'Change the display');
  const clarification = fx.answer(pending, { kind: 'clarify', text: 'Which display do you mean?' });
  assert.equal(clarification.change?.status, 'clarifying');
  assert.equal(fx.service.view(fx.project)?.change?.publicationHeld, false);
  const clarified = fx.send('clarification-answer', 'Only alpha, make it blue');
  assert.equal(clarified.change?.id, clarification.change?.id);
  assert.deepEqual(clarified.change?.context, [{ id: 'ambiguous', text: 'Change the display' }]);
  const draft = readPlan(JSON.stringify({ ...plan, objectives: [...plan.objectives, 'Alpha display must be blue'] }), () => true, true);
  const proposed = fx.answer(clarified, { kind: 'change', draft, summary: 'Change the alpha display', affectedItemIds: ['alpha-task'] });
  assert.equal(proposed.approval?.kind, 'change');
  assert.equal(proposed.changeMessages?.at(-1)?.approvalId, proposed.approval?.id);
  assert.deepEqual(proposed.change?.proposal?.affectedItemIds, ['alpha-task', 'child-task']);
  assert.equal(proposed.contract?.digest, fx.draft.digest);
  const withQueued = fx.service.modify(proposed, current => {
    enqueue(current, 'worker', 'beta-worker', 'Independent beta', { itemId: 'beta-task' });
    enqueue(current, 'worker', 'alpha-worker', 'Affected alpha', { itemId: 'alpha-task' });
  });
  assert.equal(directChangeAllowsJob(withQueued, withQueued.jobs.at(-2)!), true);
  assert.equal(directChangeAllowsJob(withQueued, withQueued.jobs.at(-1)!), false);
  const kept = fx.decide(withQueued, 'keep-current');
  assert.equal(kept.closed, undefined);
  assert.equal(kept.contract?.digest, fx.draft.digest);
  assert.equal(kept.change, undefined);
  assert.equal(kept.changeHistory?.at(-1)?.outcome, 'kept');
});

test('same-digest revision admits only unaffected source receipts and rechecks hashes on the new candidate', t => {
  const fx = fixture(t);
  const base: DirectFileSnapshot = { id: 'base', operationId: 'base-capture', files: [] };
  const file = (id: string) => ({ path: `${id}.js`, sha256: id === 'alpha' ? '1'.repeat(64) : '2'.repeat(64), size: 80 });
  const done = (value: DirectDelivery, id: string, withTest: boolean) => {
    const job = enqueue(value, 'worker', `${id}-worker`, id, { itemId: `${id}-task`, baseId: value.integrated!.snapshot.id });
    const input = file(id);
    job.status = 'done';
    const binding = { projectRoot: fx.project, deliveryId: value.id, operationId: job.id, taskId: job.id,
      workspaceRoot: `${fx.project}-sandbox`, baseId: job.baseId!, paths: [input.path] };
    job.workerReceipt = { binding, id: job.id + '-receipt', changes: [{ path: input.path, before: null, after: input.sha256 }] };
    if (withTest) job.tests = [{ roleId: job.role, turnId: job.id + '-turn', toolCallId: job.id + '-test', cwd: binding.workspaceRoot,
      argv: ['node', '--check', input.path], reviewedBy: 'customer', outcome: { exitCode: 0 }, writeAuditPassed: true,
      process: { started: true }, inputPath: input.path, inputSha256: input.sha256 }];
    return job.id;
  };
  let oldAlpha = '', oldBeta = '';
  fx.service.modify(fx.approved, value => {
    value.base = base;
    value.integrated = { snapshot: base, itemIds: [] };
    oldAlpha = done(value, 'alpha', true);
    oldBeta = done(value, 'beta', true);
  });
  const pending = fx.send('internal', 'Make the approved alpha behavior more reliable');
  const applying = fx.answer(pending, { kind: 'change', draft: fx.draft, summary: 'Improve alpha implementation', affectedItemIds: ['alpha-task'] });
  assert.equal(applying.approval, undefined);
  assert.equal(applying.change?.status, 'applying');
  assert.deepEqual(reusableChangeJobIds(applying), [oldBeta]);
  const claimed = fx.service.modify(applying, value => {
    const job = value.jobs.find(row => row.id === value.change?.jobId)!;
    job.status = 'active';
    job.attempt = 2;
  });
  const applyJob = claimed.jobs.find(job => job.id === claimed.change?.jobId)!;
  const snapshot = { id: 'rebuilt', operationId: `${applyJob.id}-attempt-2`, files: [file('beta')] };
  assert.throws(() => fx.service.modify(claimed, value => completeChangeApply(value, applyJob,
    { base, snapshot: { ...snapshot, operationId: `${applyJob.id}-attempt-1` }, itemIds: ['beta-task'], sourceJobIds: [oldBeta] })), /可沿用的实际回交/);
  assert.throws(() => fx.service.modify(claimed, value => completeChangeApply(value, applyJob,
    { base, snapshot, itemIds: ['alpha-task', 'beta-task'], sourceJobIds: [oldAlpha, oldBeta] })), /可沿用的实际回交/);
  const changed = fx.service.modify(claimed, value => {
    value.jobs.find(job => job.id === applyJob.id)!.status = 'done';
    completeChangeApply(value, applyJob, { base, snapshot, itemIds: ['beta-task'], sourceJobIds: [oldBeta] });
    done(value, 'alpha', false);
  });
  assert.equal(changed.id, fx.approved.id);
  assert.equal(changed.contract?.digest, fx.approved.contract?.digest);
  assert.equal(changed.revisionId, applying.change?.id);
  assert.deepEqual(changed.retainedWorkerJobIds, [oldBeta]);
  assert.equal(changed.jobs.find(job => job.id === oldAlpha)?.tests?.length, 1);
  assert.deepEqual(readyItems(changed).map(item => item.id), ['alpha-task']);
  const candidate = { id: 'new-candidate', operationId: 'final', files: [file('alpha'), file('beta')] };
  const proofs = candidateProofs(changed, candidate, candidate.files);
  assert.deepEqual(proofs.find(row => row.criterionId === 'AC-1')?.missing, ['alpha.js 缺当前内容的语法检查凭据。']);
  assert.equal(proofs.find(row => row.criterionId === 'AC-2')?.proofs.length, 1);
  const changedBytes = { ...candidate, files: [file('alpha'), { ...file('beta'), sha256: '3'.repeat(64) }] };
  assert.equal(candidateProofs(changed, changedBytes, changedBytes.files).find(row => row.criterionId === 'AC-2')?.proofs.length, 0);
});

test('a failed midrun review stays fenced and has a single recommended retry', t => {
  const fx = fixture(t);
  const initial = fx.send('unavailable', 'Please fix alpha');
  const fail = (value: DirectDelivery, attempt: number) => fx.service.modify(value, current => {
    const job = current.jobs.find(row => row.id === current.change?.jobId)!;
    job.attempt = attempt;
    job.status = 'attention';
    settleChangeFailure(current, job, 'Connection unavailable');
  });
  const first = fail(initial, 1);
  assert.equal(first.approval?.recommendedOption, 'retry-change');
  const later = fail(fx.decide(first, 'retry-change'), 2);
  assert.equal(directChangeFenced(later), true);
  assert.equal(later.approval?.recommendedOption, undefined);
  assert.deepEqual(later.approval?.options.map(row => row.id), ['retry-change', 'keep-current']);
  const kept = fx.decide(later, 'keep-current');
  assert.equal(kept.contract?.digest, fx.draft.digest);
  assert.equal(directChangeFenced(kept), false);
});

test('an unchanged-scope dependency revision keeps the old signature attached to its own digest', t => {
  const fx = fixture(t);
  const draft = readPlan(JSON.stringify({ ...plan, workItems: plan.workItems.map(row => row.id === 'child-task'
    ? { ...row, dependsOn: ['beta-task'] } : row) }), () => true, true);
  const pending = fx.send('implementation-change', 'Schedule the child after beta');
  const applying = fx.answer(pending, { kind: 'change', draft, summary: 'Reorder one dependency', affectedItemIds: ['child-task'] });
  const job = applying.jobs.find(row => row.id === applying.change?.jobId)!;
  const base: DirectFileSnapshot = { id: 'base', operationId: 'initial', files: [] };
  const revised = fx.service.modify(applying, current => completeChangeApply(current, job,
    { base, snapshot: base, itemIds: [], sourceJobIds: [] }));
  assert.notEqual(revised.contract?.digest, fx.approved.contract?.digest);
  assert.equal(revised.contract?.decisionId, undefined);
  assert.equal(revised.contract?.roleReuse?.decisionId, fx.approved.contract?.decisionId);
  assert.deepEqual(revised.contract?.reusedScope, { parentDigest: fx.approved.contract?.digest,
    signature: { decisionId: fx.approved.contract?.decisionId, digest: fx.approved.contract?.digest } });
});

test('a revised independent check keeps unchanged proof-only work when an affected item is identified', () => {
  const original = readPlan(JSON.stringify(plan), () => true, true).contract;
  const behavior = 'Alpha changes while the two files continue to work together';
  const updated = (next: (row: typeof plan.acceptance[number]) => typeof plan.acceptance[number]) =>
    readPlan(JSON.stringify({ ...plan, acceptance: plan.acceptance.map(next) }), () => true, true).contract;
  const samePaths = updated(row => row.id === 'AC-3' ? { ...row, behavior } : row);
  assert.deepEqual(compareChangeScope(original, samePaths, ['alpha-task']), {
    requiresApproval: true, affectedItemIds: ['alpha-task', 'child-task'],
  });
  assert.deepEqual(compareChangeScope(original, samePaths, []).affectedItemIds, ['alpha-task', 'beta-task', 'child-task']);
  assert.deepEqual(compareChangeScope(original, samePaths, ['child-task']).affectedItemIds, ['alpha-task', 'beta-task', 'child-task']);
  const changedPaths = updated(row => row.id === 'AC-3' ? { ...row, behavior, paths: ['alpha.js'] } : row);
  assert.deepEqual(compareChangeScope(original, changedPaths, ['alpha-task']).affectedItemIds, ['alpha-task', 'beta-task', 'child-task']);
  const changedSelfTest = updated(row => row.id === 'AC-2' ? { ...row, behavior } : row);
  assert.deepEqual(compareChangeScope(original, changedSelfTest, ['alpha-task']).affectedItemIds, ['alpha-task', 'beta-task', 'child-task']);
  const explicitOwner = updated(row => row.id === 'AC-3' ? { ...row, behavior, paths: ['beta.js'], workItemId: 'beta-task' } : row);
  assert.deepEqual(compareChangeScope(original, explicitOwner, ['alpha-task']).affectedItemIds, ['alpha-task', 'beta-task', 'child-task']);
});
