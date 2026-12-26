import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { DirectDelivery, DirectFileSnapshot, DirectReviewProgress, DirectSelfTest } from '../../src/model/direct-delivery.ts';
import { createDirectDeliveryLedger } from '../../src/provider/direct-delivery/public.ts';
import { DirectPlanError, readPlan, readChangeReview, receiptDigest, reviewProgressValid, workerEvidence, workerReport }
  from '../../src/pipeline/orchestration/direct-delivery.ts';
import { deliveryVerificationDigest, deliveryView, DirectDeliveryService, enqueue, readyItems, recordDeliveryActivity, reviseApprovedContract, settlePlanningContract }
  from '../../src/service/direct-delivery/public.ts';
import { compareChangeScope, completeChangeApply, directChangeAllowsJob, directChangeFenced, reusableChangeJobIds, settleChangeFailure, settleChangeReview }
  from '../../src/service/direct-delivery/midrun-change.ts';
import { candidateProofs, criterionFingerprints, DirectVerificationReportError, reusableVerificationRows, verificationReport }
  from '../../src/service/direct-delivery/reports.ts';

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

const groupedPlan = { ...plan, reviewTeams: [
  { id: 'review-modules', duty: 'Check module self-tests', criterionIds: ['AC-1', 'AC-2'] },
  { id: 'review-integration', duty: 'Check the integrated behavior', criterionIds: ['AC-3'] },
] };

type PriorProtocol = 'legacy' | 'prior-v3' | 'grouped';

test('Pipeline keeps v7 review policy through planning, restart and proposed upgrade alongside a v8 replay', t => {
  const { root, service, approved } = fixture(t);
  assert.match(approved.id, /^direct-[\da-f]{8}-[\da-f]{4}-8/);
  assert.equal(approved.flowVersion, undefined);
  const project = join(root, 'new-project');
  const initial = service.start(project, 'new-identity', 'claude', { id: 'start', text: 'Deliver' });
  assert.match(initial.id, /^direct-[\da-f]{8}-[\da-f]{4}-7/);
  assert.equal(initial.flowVersion, 'two-roles');
  const args = [() => true, true, initial.selfTestProfile, initial.flowVersion] as const;
  const reviewRisk = { payment: false, access: false, migration: false, requested: false, basis: 'Local report only' };
  const raw = { ...plan, reviewRisk, reviewMode: 'execution' };
  assert.throws(() => readPlan(JSON.stringify(groupedPlan), ...args), DirectPlanError);
  assert.throws(() => readPlan(JSON.stringify(raw), () => true, true, initial.selfTestProfile, 'initial'), DirectPlanError);
  const draft = readPlan(JSON.stringify(raw), ...args);
  assert.equal(Object.hasOwn(draft.contract, 'reviewTeams'), false);
  const pending = service.modify(initial, value => {
    const job = value.jobs[0]!;
    job.status = 'done';
    settlePlanningContract(value, draft, job.id);
  });
  const active = service.decide(pending, pending.approval!.id, 'approve', '', 'customer', () => assert.fail());
  const reopened = new DirectDeliveryService(join(root, 'data'));
  try {
    assert.deepEqual(reopened.current(project)?.contract, active.contract);
    assert.deepEqual(reopened.current(approved.projectRoot)?.contract, approved.contract);
    const revised = { ...groupedPlan, reviewMode: 'independent', reviewRisk: { ...reviewRisk, requested: true, basis: 'Customer request' } };
    const change = (contract: unknown) => readChangeReview(JSON.stringify({
      kind: 'change', summary: 'Independent review', contract, affectedItemIds: [],
    }), ...args);
    assert.throws(() => change({ ...revised, reviewTeams: undefined }), DirectPlanError);
    assert.throws(() => change({ ...revised, reviewMode: 'execution' }), DirectPlanError);
    const revision = reopened.start(project, 'new-identity', 'claude', { id: 'upgrade', text: 'Independent review' });
    const proposed = reopened.modify(revision, value => {
      const job = value.jobs.at(-1)!;
      job.status = 'done';
      settleChangeReview(value, job, change(revised));
    });
    assert.equal(proposed.approval?.kind, 'change');
    assert.equal(proposed.contract?.digest, draft.digest);
    assert.equal(proposed.change?.proposal?.contract.reviewMode, 'independent');
    assert.deepEqual(proposed.change?.proposal?.contract.reviewTeams, groupedPlan.reviewTeams);
    assert.ok(directChangeFenced(proposed));
  } finally { reopened.dispose(); }
});

function seedPriorPlan(root: string, project: string, identity: string, input: { id: string; text: string }, protocol: PriorProtocol) {
  const ledger = createDirectDeliveryLedger(join(root, 'data'));
  try {
    const uuid = randomUUID();
    const grouped = protocol === 'grouped';
    const old: DirectDelivery = { id: grouped ? 'direct-' + uuid.slice(0, 14) + '8' + uuid.slice(15) : 'prior-delivery',
      projectRoot: project, identity, runtime: 'claude',
      ...(protocol !== 'legacy' && { verificationVersion: 3, selfTestProfile: 'worker-test/v1' }),
      ...(grouped && { reviewRule: 3, activity: [] }),
      requestId: input.id, inputs: [input], decisions: [], jobs: [] };
    enqueue(old, 'planning', '规划', '起草执行契约');
    assert.equal(ledger.create(project, old.requestId, old).created, true);
  } finally { ledger.close(); }
}

function fixture(t: TestContext, protocol: PriorProtocol = 'grouped', initialPlan = groupedPlan) {
  const root = mkdtempSync(join(tmpdir(), 'ans-direct-change-'));
  const project = join(root, 'project');
  const service = new DirectDeliveryService(join(root, 'data'));
  t.after(() => { service.dispose(); rmSync(root, { recursive: true, force: true }); });
  seedPriorPlan(root, project, 'project-one', { id: 'request', text: 'Start project' }, protocol);
  const initial = service.start(project, 'project-one', 'claude', { id: 'request', text: 'Start project' });
  assert.equal(initial.verificationVersion, protocol === 'legacy' ? undefined : 3);
  assert.equal(initial.reviewRule, protocol === 'grouped' ? 3 : undefined);
  const draft = protocol === 'grouped'
    ? readPlan(JSON.stringify(initialPlan), () => true, true, initial.selfTestProfile, 'initial')
    : readPlan(JSON.stringify(plan), () => true, true, initial.selfTestProfile);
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
  return { root, project, service, draft, approved, decide, send, answer };
}

for (const protocol of ['prior-v3', 'grouped'] as const)
test(`Pipeline only accepts v3 worker locators and sealed progress for the current revision and candidate (${protocol})`, t => {
  const { approved: value, service } = fixture(t, protocol);
  const worker = enqueue(value, 'worker', 'alpha-worker', 'Build', { itemId: 'alpha-task' });
  const hint = { id: 'AC-1', detail: 'Checked alpha', files: [{ use: 'implementation', path: 'alpha.js', line: 1, end: 2 }],
    runs: [{ entry: 'alpha.js', channel: 'stdout', text: 'alpha ok' }] };
  const text = JSON.stringify({ summary: ' Built ', evidence: [hint, { ...hint, id: 'AC-2' }] });
  assert.equal(workerReport(text), 'Built');
  const hints = workerEvidence(text, value, worker);
  assert.deepEqual(hints[0], hint);
  assert.deepEqual(hints.map(row => row.id), ['AC-1', 'AC-3']);
  assert.deepEqual(workerEvidence(text, { ...value, revisionId: 'changed' }, worker), []);
  assert.deepEqual(workerEvidence(text, value, { ...worker, verificationVersion: 2 }), []);
  assert.throws(() => workerEvidence('{}', value, worker), /summary/);
  const queued = service.modify(value, current => {
    current.integrated = { snapshot: { id: 'candidate', files: [], operationId: 'merge' }, itemIds: [] };
    enqueue(current, 'verification', 'verifier', 'Review', { baseId: 'candidate' });
  });
  const active = service.modify(queued, current => {
    Object.assign(current.jobs.at(-1)!, { status: 'active', attempt: 1, lease: 'lease' });
  });
  const job = active.jobs.at(-1)!;
  if (protocol === 'grouped') {
    assert.match(job.id, /^feedback-/);
    assert.equal(job.feedbackRule, 1);
    assert.equal(job.receiptRule, 1);
    assert.equal(job.reviewDeadline, 0);
  } else {
    assert.equal(job.feedbackRule, undefined);
    assert.equal(job.receiptRule, undefined);
    assert.ok(job.reviewDeadline);
    assert.ok(job.reviewDeadline > Date.now());
  }
  const state: DirectReviewProgress = { version: 3, attempt: 1, deadline: job.reviewDeadline,
    binding: { version: 3, taskId: active.id, projectId: active.identity, candidateId: 'candidate',
      revisionId: active.revisionId ?? null, jobId: job.id, attempt: 1 },
    fingerprint: receiptDigest('inputs'), seal: '', rows: [], submissions: [], pending: ['AC-1', 'AC-2', 'AC-3'],
    packages: [], budgets: {} };
  state.seal = receiptDigest({ ...state, seal: undefined });
  let saved = state;
  if (protocol === 'grouped') {
    assert.equal(job.ackRule, 1);
    for (const team of groupedPlan.reviewTeams) {
      const legacy: DirectReviewProgress = { ...state, rule: 3, pending: [...team.criterionIds],
        binding: { ...state.binding, version: 3, rule: 3, teamId: team.id, contractDigest: job.contractDigest! } };
      legacy.seal = receiptDigest({ ...legacy, seal: undefined });
      assert.throws(() => DirectDeliveryService.mergeReviewTeam(active, job, legacy), /Invalid verification team update/);
      assert.equal(legacy.binding.rule, 3);
      const budgets = Object.fromEntries(team.criterionIds.map(id => [id, { bytes: 0, calls: 0, lookups: 0, stalled: 0 }]));
      const journal = { ...legacy, ackRule: job.ackRule, binding: { ...legacy.binding, ackRule: job.ackRule },
        turns: [], calls: [], budgets };
      journal.seal = receiptDigest({ ...journal, seal: undefined });
      const mixed = { ...journal, binding: legacy.binding };
      mixed.seal = receiptDigest({ ...mixed, seal: undefined });
      assert.throws(() => DirectDeliveryService.mergeReviewTeam(active, job, mixed), /Invalid verification team update/);
      assert.throws(() => DirectDeliveryService.mergeReviewTeam(active, job, journal), /Invalid verification team update/);
      const startedAt = Date.now();
      const prior = { ...journal, receiptRule: job.receiptRule, startedAt, progressAt: startedAt,
        binding: { ...journal.binding, receiptRule: job.receiptRule } };
      const current = { ...prior, feedbackRule: job.feedbackRule, binding: { ...prior.binding, feedbackRule: job.feedbackRule } };
      for (const invalid of [prior, { ...prior, binding: journal.binding }, { ...prior, binding: current.binding },
        { ...current, binding: prior.binding }, { ...current, stop: 'budget' as const }]) {
        const sealed = { ...invalid, seal: receiptDigest({ ...invalid, seal: undefined }) };
        assert.throws(() => DirectDeliveryService.mergeReviewTeam(active, job, sealed), /Invalid verification team update/);
      }
      current.seal = receiptDigest({ ...current, seal: undefined });
      saved = DirectDeliveryService.mergeReviewTeam(active, job, current);
      assert.equal(saved.feedbackRule, 1);
      assert.equal(saved.binding.feedbackRule, 1);
      assert.equal(saved.receiptRule, 1);
      assert.equal(saved.teams?.at(-1)?.progressAt, startedAt);
    }
    assert.deepEqual(saved.teams?.map(row => row.binding.teamId), groupedPlan.reviewTeams.map(row => row.id));
    assert.deepEqual(saved.pending, state.pending);
  } else Object.assign(job, { exploration: state });
  assert.equal(reviewProgressValid(active, job), true);
  assert.equal(reviewProgressValid({ ...active, revisionId: 'changed' }, job), false);
  assert.equal(reviewProgressValid(active, { ...job, baseId: 'wrong' }), false);
  assert.equal(reviewProgressValid(active, { ...job, verificationVersion: 2 }), false);
  saved.pending.shift();
  assert.equal(reviewProgressValid(active, job), false);
});

test('the planning view follows recorded turns and approved contracts without exposing draft or diagnostic contents', t => {
  const { root, service, project, draft } = fixture(t);
  const planningProject = project + '-planning';
  seedPriorPlan(root, planningProject, 'isolated-planning', { id: 'prepare', text: 'Original request' }, 'grouped');
  const initial = service.start(planningProject, 'isolated-planning', 'claude', { id: 'prepare', text: 'Original request' });
  const jobId = initial.jobs[0]!.id;
  assert.deepEqual(service.view(planningProject)?.planning, { jobId, status: 'queued', correctionCount: 0 });
  const starting = service.modify(initial, value => {
    Object.assign(value.jobs[0]!, { status: 'active', attempt: 1, lease: 'live-window', sent: true });
  });
  assert.equal(deliveryView(starting, new Set()).planning?.status, 'queued');
  assert.equal(deliveryView(starting, new Set()).planning?.issue, undefined);
  const working = service.modify(starting, value => { value.jobs[0]!.turnId = 'received-turn'; });
  assert.equal(deliveryView(working, new Set(['live-window'])).planning?.status, 'drafting');
  assert.equal(deliveryView(working, new Set(['other-window'])).planning?.issue?.kind, 'interrupted');
  const failed = structuredClone(working);
  failed.jobs[0]!.status = 'attention';
  assert.equal(deliveryView(failed, new Set()).planning?.issue?.kind, 'failed');
  assert.equal(service.view(planningProject)?.rolesActivity?.planning, false);

  const privateValue = 'PRIVATE-PLANNER-DRAFT-STRING';
  const privateField = 'privatePlannerFieldMarker';
  const correcting = service.modify(working, value => {
    const job = value.jobs[0]!;
    Object.assign(job, { status: 'queued', corrections: 1, detail: privateValue, failedPlans: [{ attempt: 1,
      sha256: 'original-hash', text: privateValue, issues: [
        { field: 'roles[0].id', message: privateValue }, { field: `roles[0].${privateField}`, message: 'Unknown field' },
      ] }] });
    delete job.sent;
    delete job.turnId;
  });
  const retry = service.view(planningProject)!;
  assert.deepEqual(retry.planning, { jobId, status: 'correcting', correctionCount: 1, issue: { kind: 'format', fields: ['roles[0].id'] } });
  assert.equal(retry.rolesActivity?.planning, false);

  const blocked = service.modify(correcting, value => {
    value.jobs[0]!.status = 'attention';
    value.approval = { id: 'format-failure', kind: 'issue', jobId, summary: 'The actual approval remains', details: privateValue + privateField,
      options: [{ id: 'retry', label: 'Retry' }] };
  });
  const attention = service.view(planningProject)!;
  assert.equal(attention.planning?.status, 'attention');
  assert.equal(attention.approval?.id, blocked.approval?.id);
  assert.deepEqual(attention.approval?.options, blocked.approval?.options);
  for (const shown of [retry, attention]) {
    assert.equal(JSON.stringify(shown).includes(privateValue), false);
    assert.equal(JSON.stringify(shown).includes(privateField), false);
  }
  assert.equal(service.current(planningProject)?.jobs[0]?.failedPlans?.[0]?.text, privateValue);
  assert.equal(service.current(planningProject)?.approval?.details, privateValue + privateField);

  const pending = service.modify(blocked, value => {
    value.jobs[0]!.status = 'done';
    settlePlanningContract(value, draft, jobId);
  });
  const projected = service.view(planningProject)?.planning;
  assert.equal(projected?.status, 'awaiting-approval');
  assert.deepEqual(projected?.contract, { digest: draft.digest, objectives: draft.contract.objectives, reviewTeams: groupedPlan.reviewTeams,
    workItems: draft.contract.workItems.map(({ id, roleId, dependsOn }) => ({ id, roleId, dependsOn })),
    acceptance: draft.contract.acceptance.map(({ id, behavior }) => ({ id, behavior })) });
  const approved = service.decide(pending, pending.approval!.id, 'approve', '', 'delegated', () => assert.fail('Unrelated issue handler called.'));
  assert.equal(service.view(planningProject)?.lastDecision?.actor, 'delegated');
  assert.deepEqual(service.view(planningProject)?.planning, { ...projected, status: 'complete' });
  const stale = structuredClone(approved);
  Object.assign(stale.jobs[0]!, { status: 'active', turnId: 'retired-turn', sent: true, lease: 'live-window' });
  assert.equal(deliveryView(stale, new Set(['live-window'])).rolesActivity?.planning, false);
  assert.equal(deliveryView(stale, new Set(['live-window'])).planning?.status, 'complete');

  const supplement = service.start(planningProject, 'isolated-planning', 'claude', { id: 'supplement', text: 'Check one item' });
  const supplementalJob = supplement.jobs.find(job => job.id === supplement.change?.jobId)!;
  Object.assign(supplementalJob, { status: 'active', turnId: 'supplemental-turn', sent: true, lease: 'review-window' });
  assert.equal(deliveryView(supplement, new Set(['review-window'])).rolesActivity?.planning, true);
  assert.deepEqual(deliveryView(supplement, new Set(['review-window'])).planning, { ...projected, status: 'complete' });
});

test('midrun questions hold old publication, preserve signed scope and deduplicate replay after close', t => {
  const fx = fixture(t, 'legacy');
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

test('external revisions use midrun change review and reject new text during publication', t => {
  const fx = fixture(t);
  const awaiting = fx.service.modify(fx.approved, value => {
    value.approval = { id: 'delivery-card', kind: 'delivery', summary: 'Release', options: [{ id: 'approve', label: 'Approve' }] };
    enqueue(value, 'delivery', '执行', 'Write back');
  });
  const input = { id: 'external-midrun', text: 'Change a file' };
  const send = (text: typeof input) => fx.service.reviseExternal(fx.project, 'project-one', awaiting.id, text);
  const revised = send(input);
  assert.ok(revised.ok);
  assert.equal(revised.value.change?.status, 'reviewing');
  assert.equal(revised.value.change?.suspendedApproval?.id, 'delivery-card');
  assert.deepEqual(revised.value.changeInputs, [input]);
  assert.deepEqual(revised.value.inputs, awaiting.inputs);
  assert.deepEqual(send(input), revised);

  const answered = fx.answer(revised.value, { kind: 'answer', text: 'The change needs more detail.' });
  const publishing = fx.service.modify(answered, value => {
    const job = value.jobs.find(row => row.kind === 'delivery')!;
    job.status = 'active';
    job.attempt = 1;
  });
  assert.deepEqual(send({ id: 'another-external', text: 'More changes' }), { ok: false, code: 'revision-unavailable' });
  assert.deepEqual(send(input), { ok: true, value: publishing });
  assert.deepEqual(fx.service.current(fx.project), publishing);
  assert.deepEqual(fx.service.findExternal(fx.project, 'project-one', 'another-external', 'requestId'), { ok: false, code: 'task-not-found' });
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
  const draft = readPlan(JSON.stringify({ ...groupedPlan, objectives: [...plan.objectives, 'Alpha display must be blue'] }),
    () => true, true, fx.approved.selfTestProfile, 'revised');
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
  const fx = fixture(t, 'legacy');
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

test('chat projects each executed round from its ledger and leaves ambiguous archived findings unassigned', t => {
  const fx = fixture(t, 'legacy');
  const snapshot: DirectFileSnapshot = { id: 'unchanged-candidate', operationId: 'capture', files: [] };
  const recordRound = (value: DirectDelivery, summary: string, finding: string) => {
    value.base = snapshot;
    value.integrated = { snapshot, itemIds: [] };
    const worker = enqueue(value, 'worker', 'alpha-worker', 'Alpha work', { itemId: 'alpha-task', baseId: snapshot.id });
    worker.status = 'done';
    worker.workerReceipt = { id: worker.id + '-receipt', changes: [], binding: { projectRoot: fx.project, deliveryId: value.id,
      operationId: worker.id, taskId: worker.id, workspaceRoot: fx.project + '-sandbox', paths: ['alpha.js'], baseId: snapshot.id } };
    const verifier = enqueue(value, 'verification', '验收', 'Independent verification', { baseId: snapshot.id });
    Object.assign(verifier, { status: 'done', attempt: 1, detail: summary });
    value.verification = { candidate: snapshot.id, summary,
      rows: value.contract!.value.acceptance.map(({ id }) => ({ id, status: 'pass', detail: finding })) };
    value.publication = { digest: 'publication', reportDigest: deliveryVerificationDigest(value.verification, null),
      snapshot: { candidateId: snapshot.id, baselineId: snapshot.id, digest: 'snapshot', changes: [] } };
  };
  const apply = (inputId: string, draft: typeof fx.draft, summary: string, finding: string) => {
    const proposed = fx.answer(fx.send(inputId, inputId), { kind: 'change', draft, summary: 'Review ' + inputId, affectedItemIds: ['alpha-task'] });
    const applying = proposed.approval?.kind === 'change' ? fx.decide(proposed, 'approve-change') : proposed;
    return fx.service.modify(applying, value => {
      const task = value.jobs.find(job => job.id === value.change!.jobId)!;
      Object.assign(task, { status: 'done', attempt: 1 });
      completeChangeApply(value, task, { base: snapshot, snapshot, sourceJobIds: [], itemIds: [] });
      recordRound(value, summary, finding);
    });
  };

  fx.service.modify(fx.approved, value => {
    recordRound(value, 'Repeated report', 'Original findings');
    enqueue(value, 'delivery', '执行', 'Old writeback never started');
  });
  const first = apply('first-revision', fx.draft, 'Repeated report', 'First findings');
  const replanned = fx.service.modify(first, value => {
    reviseApprovedContract(value, 'Rebuild contract from an issue');
    const planner = value.jobs.at(-1)!;
    planner.status = 'done';
    assert.equal(settlePlanningContract(value, fx.draft, planner.id), true);
    recordRound(value, 'Repeated report', 'Replanned findings');
  });
  const finalDraft = readPlan(JSON.stringify({ ...plan, objectives: [...plan.objectives, 'Include the final request'] }), () => true, true);
  const final = apply('last-revision', finalDraft, 'Final report', 'Final findings');
  const delivered = fx.service.close(final, 'delivered', value => {
    const job = enqueue(value, 'delivery', '执行', 'Actual writeback');
    Object.assign(job, { status: 'done', attempt: 1 });
    value.receipt = { digest: 'written-files', summary: 'Delivery complete', files: ['alpha.js'] };
  });
  const view = fx.service.view(fx.project)!;
  assert.deepEqual(fx.service.history(fx.project, delivered.identity, delivered.runtime).deliveries, [view]);
  assert.equal(view.chatInitialPlanning?.contract?.digest, fx.draft.digest);
  assert.equal(view.planning?.contract?.digest, finalDraft.digest);
  assert.deepEqual(view.jobs.filter(job => job.kind === 'worker').map(job => [job.revisionInputId, job.result]), [
    [undefined, '已核对 0 个文件的变更回交。'], ['first-revision', '已核对 0 个文件的变更回交。'],
    [null, '已核对 0 个文件的变更回交。'], ['last-revision', '已核对 0 个文件的变更回交。'],
  ]);
  assert.equal(view.jobs.find(job => job.title === 'Old writeback never started')?.result, undefined);
  const reportRounds = (value: ReturnType<typeof deliveryView>) => value.chatVerification?.map(report => [report.revisionInputId, report.rows[0]?.detail]);
  assert.deepEqual(reportRounds(view), [
    [undefined, 'Original findings'], ['first-revision', 'First findings'], [null, 'Replanned findings'], ['last-revision', 'Final findings'],
  ]);
  assert.equal(view.receiptRevisionInputId, 'last-revision');

  const incomplete = structuredClone(delivered);
  incomplete.jobs = incomplete.jobs.filter(job => job.revisionId !== undefined && job.revisionId !== replanned.revisionId);
  assert.deepEqual(reportRounds(deliveryView(incomplete)), [
    [null, 'Original findings'], [null, 'Replanned findings'], ['last-revision', 'Final findings'],
  ]);
  assert.equal(deliveryView(incomplete).receiptRevisionInputId, 'last-revision');

  const survivingVerifier = incomplete.jobs.find(job => job.kind === 'verification' && job.revisionId === first.revisionId)!;
  survivingVerifier.detail = 'Completed verification';
  recordDeliveryActivity(incomplete, 'verification-passed', survivingVerifier.id);
  assert.deepEqual(reportRounds(deliveryView(incomplete)), [
    [null, 'Original findings'], [null, 'Replanned findings'], ['last-revision', 'Final findings'],
  ]);

  // The first revision was archived by a replan without publication. A unique job summary still binds that report.
  survivingVerifier.detail = 'Unique first report';
  incomplete.superseded![1]!.verification!.summary = 'Unique first report';
  assert.deepEqual(reportRounds(deliveryView(incomplete)), [
    [null, 'Original findings'], ['first-revision', 'First findings'], [null, 'Replanned findings'], ['last-revision', 'Final findings'],
  ]);

  const writebackMissing = structuredClone(delivered);
  writebackMissing.jobs = writebackMissing.jobs.filter(job => job.revisionId !== writebackMissing.revisionId);
  assert.equal(deliveryView(writebackMissing).receiptRevisionInputId, null);

  const retired = structuredClone(delivered);
  retired.jobs.findLast(job => job.kind === 'verification' && job.revisionId === undefined)!.detail = 'Archived without completing';
  assert.deepEqual(reportRounds(deliveryView(retired)), [
    [null, 'Original findings'], ['first-revision', 'First findings'], [null, 'Replanned findings'], ['last-revision', 'Final findings'],
  ]);
});

for (const runtime of ['node', 'python'] as const) test(`an approved ${runtime} behavior test stays bound to the current worker and candidate inputs`, t => {
  const { approved, project } = fixture(t);
  const ext = runtime === 'node' ? 'js' : 'py';
  const source = `feature.${ext}`;
  const script = `feature.test.${ext}`;
  const raw = { ...plan, roles: [{ id: 'core-worker', duty: 'Own behavior', writePaths: [source, script] },
    { id: 'base-worker', duty: 'Own dependency', writePaths: ['dep.js'] }],
  workItems: [{ id: 'feature-task', roleId: 'core-worker', paths: [source, script], dependsOn: ['base-task'] },
    { id: 'base-task', roleId: 'base-worker', paths: ['dep.js'], dependsOn: [] }],
  reviewTeams: [{ id: 'review-feature', duty: 'Check feature behavior', criterionIds: ['AC-1', 'AC-3'] }],
  acceptance: [{ ...plan.acceptance[0]!, workItemId: 'feature-task', behavior: 'Reject invalid feature input' },
    { ...plan.acceptance[2]!, paths: [source] }] };
  if (runtime === 'python') assert.throws(() => readPlan(JSON.stringify(raw), () => true, true, undefined, 'initial'), /语法检查/);
  if (runtime === 'node') {
    const otherLanguage = JSON.stringify(raw).replaceAll(source, 'src/core.rs').replaceAll(script, 'tests/feature.rs');
    assert.doesNotThrow(() => readPlan(otherLanguage, () => true, true, 'worker-test/v1', 'initial'));
  }
  const draft = readPlan(JSON.stringify(raw), () => true, true, 'worker-test/v1', 'initial');
  const value: DirectDelivery = { ...approved, jobs: [], contract: { value: draft.contract, digest: draft.digest, decisionId: 'approved-test-contract' } };
  assert.equal(value.selfTestProfile, 'worker-test/v1');
  const files = [source, script, 'dep.js', 'unrelated-existing.txt'].map((path, i) => ({ path, sha256: String(i + 1).repeat(64), size: 20 }));
  const candidate: DirectFileSnapshot = { id: 'current-candidate', operationId: 'integrated', files };
  const job = enqueue(value, 'worker', 'core-worker', 'Build and test', { itemId: 'feature-task', baseId: 'approved-base' });
  job.status = 'done';
  const binding = { projectRoot: project, deliveryId: value.id, taskId: job.id, operationId: job.id, workspaceRoot: project + '-worker',
    paths: [source, script], baseId: job.baseId! };
  job.workerReceipt = { id: 'formal-handback', binding, changes: files.slice(0, 2).map(file => ({ path: file.path, before: null, after: file.sha256 })) };
  const actual: DirectSelfTest = { profile: 'worker-test/v1', inputPath: script, inputSha256: files[1]!.sha256,
    inputs: files, roleId: job.role, cwd: binding.workspaceRoot, turnId: 'worker-ack', toolCallId: 'actual-test', reviewedBy: 'owner-window',
    argv: runtime === 'node' ? ['node', '--test', script] : ['python', script], outcome: { exitCode: 0 }, writeAuditPassed: true,
    process: { started: true, transport: { kind: 'direct', executable: join(project, runtime + '.exe'),
      argv: runtime === 'node' ? ['--test', script] : ['-B', '-S', script] } }, strictAudit: { status: 'passed', digest: 'a'.repeat(64) } };
  const inspect = (snapshot: DirectFileSnapshot, checked = snapshot.files) => candidateProofs(value, snapshot, checked)[0]!;
  job.tests = [actual];
  assert.equal(inspect(candidate).proofs.length, 1);
  assert.deepEqual(inspect(candidate).paths, [files[2]!.path, ...[source, script].sort()]);
  const withParallelAddition = { ...candidate, id: 'parallel', files: [...files, { path: 'independent.js', sha256: 'f'.repeat(64), size: 1 }] };
  assert.equal(inspect(withParallelAddition).proofs.length, 1);
  for (const changed of files) {
    const drift = { ...candidate, files: files.map(file => file === changed ? { ...file, sha256: 'e'.repeat(64) } : file) };
    assert.equal(inspect(drift).proofs.length, 0, changed.path);
    assert.deepEqual(inspect(drift).retestPaths, [script]);
  }
  assert.equal(inspect(candidate, files.filter(file => file.path !== script)).proofs.length, 0);
  for (const altered of [
    { ...actual, inputs: files.filter(file => file.path !== 'dep.js') },
    { ...actual, inputs: [...files, files[0]!] },
    { ...actual, cwd: project },
    { ...actual, roleId: 'base-worker' },
    { ...actual, strictAudit: undefined },
    { ...actual, reviewedBy: '' },
    { ...actual, outcome: { exitCode: 1 } },
    { ...actual, profile: undefined, argv: ['node', '--check', script] },
  ]) {
    job.tests = [altered];
    assert.equal(inspect(candidate).proofs.length, 0);
  }
  const selfChosen: DirectSelfTest = { ...actual, argv: ['npm', 'run', 'verify-project'],
    commandEvidence: { entries: [files[1]!] },
    output: { stdout: 'Import and export assertions observed.', stderr: '', stdoutTruncated: false, stderrTruncated: false },
    process: { started: true, transport: { kind: 'direct', executable: join(project, 'node.exe'),
      argv: [join(project, 'npm-cli.js'), 'run', 'verify-project'] } } };
  job.tests = [selfChosen];
  assert.match(inspect(candidate).proofs[0]!.detail, /verify-project/);
  assert.equal(inspect(candidate).proofs[0]!.output?.stdout, 'Import and export assertions observed.');
  job.tests = [{ ...selfChosen, outcome: { exitCode: 2 }, failure: 'Rejected invalid input unexpectedly' }];
  const failed = inspect(candidate);
  assert.equal(failed.proofs.length, 0);
  assert.deepEqual(failed.retestPaths, [script]);
  assert.match(failed.missing.join('\n'), /Rejected invalid input unexpectedly/);
  const report = verificationReport(JSON.stringify({ candidate: candidate.id, summary: 'Reported findings',
    rows: [{ id: failed.criterionId, status: 'missing', detail: 'The integration test failed.' }] }), candidate.id, [failed]);
  assert.match(report.rows[0]!.detail, /Rejected invalid input unexpectedly/);
  for (const unbound of [
    { ...selfChosen, commandEvidence: { entries: [] }, inputPath: '', inputSha256: '' },
    { ...selfChosen, commandEvidence: { entries: [{ ...files[1]!, sha256: 'f'.repeat(64) }] } },
    { ...selfChosen, argv: ['node', '--check', script] },
  ]) {
    job.tests = [unbound];
    assert.equal(inspect(candidate).proofs.length, 0);
  }
  job.tests = [actual];
  job.workerReceipt.changes = job.workerReceipt.changes.filter(change => change.path !== script);
  assert.equal(inspect(candidate).proofs.length, 0, 'a test script needs a genuine matching write from its original owner');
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
  const draft = readPlan(JSON.stringify({ ...groupedPlan, workItems: plan.workItems.map(row => row.id === 'child-task'
    ? { ...row, dependsOn: ['beta-task'] } : row) }), () => true, true, fx.approved.selfTestProfile, 'revised');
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
  const original = readPlan(JSON.stringify(groupedPlan), () => true, true, 'worker-test/v1', 'initial').contract;
  const behavior = 'Alpha changes while the two files continue to work together';
  const updated = (next: (row: typeof plan.acceptance[number]) => typeof plan.acceptance[number]) =>
    readPlan(JSON.stringify({ ...groupedPlan, acceptance: plan.acceptance.map(next) }), () => true, true, 'worker-test/v1', 'revised').contract;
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

function alphaInspection(t: TestContext, criterionIds: string[]) {
  return fixture(t, 'grouped', { ...plan,
    acceptance: criterionIds.map(id => ({ ...plan.acceptance[2]!, id, paths: ['alpha.js'] })),
    reviewTeams: [{ id: 'review-alpha', duty: 'Inspect alpha', criterionIds }],
  }).approved;
}

test('verification binds evidence to each criterion and retains good rows when cross-references are rejected', t => {
  const value = alphaInspection(t, ['AC-2', 'AC-3', 'AC-15']);
  const candidate = { id: 'frozen-candidate', operationId: 'verify', files: [{ path: 'alpha.js', sha256: 'f'.repeat(64), size: 10 }] };
  const checks = candidateProofs(value, candidate, candidate.files);
  const ids = checks.map(check => check.proofs[0]!.id);
  assert.equal(new Set(ids).size, 3);
  const pass = (id: string) => ({ id, status: 'pass', detail: `Checked ${id}` });
  const report = (rows: unknown[], claimed = candidate.id) => JSON.stringify({ candidate: claimed, summary: 'Checked', rows });
  let retained: DirectVerificationReportError['rows'] = [];
  assert.throws(() => verificationReport(report([
    { ...pass('AC-2'), evidence: [ids[2]] }, pass('AC-3'), { ...pass('AC-15'), evidence: [ids[0]] },
  ]), candidate.id, checks), (error: unknown) => {
    assert.ok(error instanceof DirectVerificationReportError);
    assert.match(error.message, /AC-2.*所引用的 evidence/);
    assert.match(error.message, /AC-15.*所引用的 evidence/);
    assert.deepEqual(error.rows.map(row => row.id), ['AC-3']);
    retained = error.rows;
    return true;
  });
  assert.throws(() => verificationReport(report([pass('AC-2')], 'other-candidate'), candidate.id, checks, retained), (error: unknown) => {
    assert.ok(error instanceof DirectVerificationReportError);
    assert.match(error.message, /candidate.*当前冻结候选/);
    assert.deepEqual(error.rows, retained);
    return true;
  });
  const completed = verificationReport(report([pass('AC-15'), { ...pass('AC-3'), status: 'defect' }, pass('AC-2')]),
    candidate.id, checks, retained);
  assert.deepEqual(completed.rows.map(row => [row.id, row.status, row.evidence]), [
    ['AC-2', 'pass', [ids[0]]], ['AC-3', 'pass', [ids[1]]], ['AC-15', 'pass', [ids[2]]],
  ]);
});

test('automatic binding downgrades unsupported pass and rejects incomplete legacy references', () => {
  const check = { criterionId: 'AC-2', proofs: [{ id: 'present-proof', detail: 'Matched verified file' }],
    missing: ['One file still lacks a current receipt'], retestPaths: ['alpha.js'] };
  const pass = { id: 'AC-2', status: 'pass', detail: 'Checked' };
  const report = (row: unknown) => JSON.stringify({ candidate: 'c', summary: 'Checked', rows: [row] });
  const checked = verificationReport(report(pass), 'c', [check]);
  assert.equal(checked.rows[0]?.status, 'missing');
  assert.deepEqual(checked.rows[0]?.retestPaths, ['alpha.js']);
  assert.throws(() => verificationReport(report({ ...pass, evidence: [] }), 'c', [{ ...check, missing: [] }]), /AC-2.*全部实际证据/);
  assert.deepEqual(verificationReport(report({ ...pass, evidence: ['present-proof'] }), 'c', [{ ...check, missing: [] }]).rows[0]?.evidence,
    ['present-proof']);
});

test('verification invalidates duplicate newly supplied rows without dropping other criteria', () => {
  const checks = ['AC-2', 'AC-3', 'AC-15'].map(criterionId => ({ criterionId, proofs: [], missing: [], retestPaths: [] }));
  const finding = (id: string) => ({ id, status: 'defect', detail: `Observed defect in ${id}` });
  const text = JSON.stringify({ candidate: 'c', summary: 'Findings', rows: [finding('AC-2'), finding('AC-2'), finding('AC-3'), finding('AC-99')] });
  assert.throws(() => verificationReport(text, 'c', checks), (error: unknown) => {
    assert.ok(error instanceof DirectVerificationReportError);
    assert.match(error.message, /AC-2.*一次/);
    assert.match(error.message, /AC-99.*契约/);
    assert.match(error.message, /尚未填写 AC-15/);
    assert.deepEqual(error.rows.map(row => row.id), ['AC-3']);
    return true;
  });
});

test('only unaffected passing findings are rebound when a repair produces a new candidate', t => {
  const { approved } = fixture(t, 'legacy');
  const contract = approved.contract!;
  const rule = contract.value.acceptance.find(row => row.id === 'AC-3')!;
  const value: DirectDelivery = { ...approved, contract: { ...contract, value: { ...contract.value, acceptance: [
    { ...rule, id: 'AC-10', paths: ['alpha.js'] },
    { ...rule, id: 'AC-11', paths: ['beta.js'] },
    { ...rule, id: 'AC-12', paths: ['child.js'] },
  ] } } };
  const seed: DirectFileSnapshot = { id: 'first', operationId: 'one', files: [
    { path: 'alpha.js', sha256: 'a'.repeat(64), size: 1 },
    { path: 'beta.js', sha256: 'b'.repeat(64), size: 1 },
    { path: 'child.js', sha256: 'c'.repeat(64), size: 1 },
  ] };
  const checks = candidateProofs(value, seed, seed.files);
  const rows = verificationReport(JSON.stringify({ candidate: seed.id, summary: 'Initial findings', rows:
    checks.map(check => ({ id: check.criterionId, status: 'pass', detail: 'Content and behavior reviewed' })),
  }), seed.id, checks).rows;
  value.verificationEvidence = { contractDigest: contract.digest, fingerprints: criterionFingerprints(checks), rows };
  const next: DirectFileSnapshot = { ...seed, id: 'second', operationId: 'two', files: seed.files.map(file => file.path === 'alpha.js'
    ? { ...file, sha256: 'd'.repeat(64) } : file) };
  const nextChecks = candidateProofs(value, next, next.files);
  const fingerprints = criterionFingerprints(nextChecks);
  assert.notEqual(fingerprints['AC-10'], value.verificationEvidence.fingerprints['AC-10']);
  assert.equal(fingerprints['AC-11'], value.verificationEvidence.fingerprints['AC-11']);
  assert.notEqual(fingerprints['AC-12'], value.verificationEvidence.fingerprints['AC-12'],
    'moving a dependency invalidates a passing result even when the checked file did not change');
  const retained = reusableVerificationRows(value, nextChecks);
  assert.deepEqual(retained.map(row => row.id), ['AC-11']);
  assert.deepEqual(retained[0]!.evidence, nextChecks[1]!.proofs.map(proof => proof.id));
  assert.notDeepEqual(retained[0]!.evidence, rows[1]!.evidence);
  assert.deepEqual(reusableVerificationRows({ ...value, contract: { ...contract, digest: 'new-contract' } }, nextChecks), []);
});

test('verification rejects unsupported reported repair paths and cannot pass with omitted text', t => {
  const value = alphaInspection(t, ['AC-3']);
  const rule = value.contract!.value.acceptance[0]!;
  const candidate: DirectFileSnapshot = { id: 'with-long-file', operationId: 'verify', files: [
    { path: 'alpha.js', sha256: 'a'.repeat(64), size: 200_000 },
  ] };
  const checks = candidateProofs(value, candidate, [{ ...candidate.files[0]!, textOmission: 'file-limit' }]);
  const report = (status: 'pass' | 'defect', repairPaths?: string[]) => JSON.stringify({ candidate: candidate.id, summary: 'Findings',
    rows: [{ id: rule.id, status, detail: 'Inspection needs the available source', repairPaths }],
  });
  const unavailable = verificationReport(report('pass'), candidate.id, checks).rows[0]!;
  assert.equal(unavailable.status, 'missing');
  assert.match(unavailable.detail, /alpha\.js.*正文读取上限/);
  assert.throws(() => verificationReport(report('defect', ['alpha.js.bak']), candidate.id, checks), /repairPaths/);
  assert.throws(() => verificationReport(report('pass', ['alpha.js']), candidate.id, checks), /repairPaths/);
  assert.deepEqual(verificationReport(report('defect', ['alpha.js']), candidate.id, checks).rows[0]!.repairPaths, ['alpha.js']);
});
