import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { PROJECT_MODULES_SCHEMA_EXAMPLE, PROJECT_ROSTER_SCHEMA_EXAMPLE, teamBaselineCorrectionKey } from '../../../src/common/编排/workflow-preconditions.ts';
import { ansGitignoreBlock } from '../../../src/common/编排/workflow-service.ts';
import { makeReportSnapshot } from '../../../src/common/runtime-core/report-provenance.ts';
import { DOCUMENT_REVISION_CORRECTION_MODEL_PREFIX, DURABLE_EVIDENCE_AUDIT_CAPABILITIES, DURABLE_VERIFICATION_CAPABILITIES,
  evidenceFormalRecoveryModelKey, evidenceHandbackModelKey } from '../../../src/model/durable-workflow.ts';
import type { DurableA11GitObservation, DurableCapabilityEvent, DurableEffectIntent, DurableEvidenceAuditRecord, DurablePendingTask, DurableResult, DurableTaskBinding, DurableVerificationCapabilitySnapshot } from '../../../src/model/durable-workflow.ts';
import { DurableLedger, digest, releaseOwner, repositoryIdentity, repositoryOwner, reserveOwnerState, stableJson, workspaceOwner } from '../../../src/provider/durable-workflow/public.ts';
import { createRuntimeSessionStore } from '../../../src/provider/runtime/session-store.ts';
import { storedFact } from '../../../src/service/durable-workflow/facts.ts';
import { DurableWorkflowService } from '../../../src/service/durable-workflow/public.ts';
import { auditReportCovers } from '../../../src/service/durable-workflow/path-a.ts';
import { newEvidenceAuditScope, scopeGovernanceDigest } from '../../../src/service/durable-workflow/blocked-routing.ts';
import { blockedReplyEffect, fixture, git, pinPathAV7, pinPathAV8, legacyPathAPresetRoot, pathAV11Source } from './fixture.ts';

const current = () => true;
function unwrap<T>(result: DurableResult<T>): T {
  if (!result.ok) assert.fail(result.code + ': ' + result.message);
  return result.value;
}

async function approve(
  service: DurableWorkflowService, projectRoot: string, definitionId: string, source: 'project' | 'preset', text: string, reason: string,
) {
  const selected = unwrap(await service.validateDefinition(projectRoot, definitionId, { source }));
  const proposal = unwrap(await service.proposeWorkflowStart({ projectRoot, definitionId, source, reason, expectedDigest: selected.digest,
    requirement: { inputId: 'demand', turnId: 'selection', text, digest: digest(text), runtime: 'claude' } }, current));
  unwrap(await service.decideWorkflowStart({ projectRoot, activationId: proposal.activationId, requestId: proposal.requestId, action: 'approve' }, current));
  const started = unwrap(await service.startApprovedWorkflow(projectRoot, proposal.activationId, current));
  assert.equal(started.state, 'started');
  assert.ok(started.instanceRef);
  service.engineStatus('healthy', undefined, started.instanceRef);
  return started.instanceRef;
}

test('A9 correction preserves the proved not-started operation and authorizes only one current baseline claim', async t => {
  const { project, dataDir, cleanup } = await fixture(t);
  let service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  cleanup.push(() => service.close());
  const ref = await approve(service, project, 'path-a', 'preset', 'Ship the CLI.', 'Authorized baseline fixture.');
  const stepId = 'establish-team-baseline', attempt = 1, flowId = 'game', entry = 8;
  const task: DurableTaskBinding = { stage: 'A9', stageAttempt: attempt, executionAttempt: 1,
    roleId: 'convener', taskId: 'original-a9-convener', parentTaskId: 'source-stage-request' };
  const key = `git:baseline:${stepId}:${attempt}`;
  const branch = 'ans/task/' + ref.instanceId;
  const plan = { path: 'docs/scheduling/game-team-v1.md', version: 1, sha256: digest('new approved plan') };
  const expected = { workflowId: ref.instanceId, planPath: plan.path, planVersion: String(plan.version),
    planSha256: digest('invalid old plan'), originId: 'original-a9-turn', parentTaskId: task.taskId, operationId: 'first-plan',
    branch, repositoryBefore: 'existing', mainBefore: git(project, 'rev-parse', 'HEAD') };
  const original: DurableEffectIntent = { key, stepId, attempt, kind: 'baseline', task, expected };
  const evidence = new DurableLedger(dataDir);
  try {
    const value = evidence.instance(ref.instanceId)!;
    Object.assign(value, { stepId, attempt, entry });
    value.graph!.flowId = flowId;
    const request = 'stage-request:a9';
    const event: DurableCapabilityEvent = { key: request, stepId, attempt, flowId, source: { roleId: 'host', originId: task.parentTaskId },
      input: { kind: 'stage-request', workflowPath: 'A', stage: 'A9', requestDigest: digest('approved stage request'),
        dispatch: { actor: 'application', text: 'Actual A9.', flowId } } };
    evidence.saveFact(ref.instanceId, storedFact({ key: request, stepId, attempt, kind: 'capability-event', source: 'host', event },
      { key: request, state: 'consumed' }));
    for (const originId of ['original-a9-turn', 'reopened-live-a9-turn']) {
      const prefix = 'model:' + task.taskId + ':' + originId;
      evidence.saveEffect(ref.instanceId, { intent: { key: prefix, stepId, attempt, kind: 'model-send', task,
        expected: { roleId: task.roleId, runtime: 'claude' } }, token: prefix, state: 'succeeded', result: { key: prefix, token: prefix,
        outcome: 'succeeded', evidence: 'Fixture actual turn ack.', result: { turnId: originId } } });
    }
    evidence.saveEffect(ref.instanceId, { intent: original, token: 'old-token', state: 'not-started', result: { key, token: 'old-token',
      outcome: 'not-started', evidence: 'Original plan writeset rejected before Git.' } });
    evidence.save(value);
  } finally { evidence.close(); }
  service.close();
  service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  const corrected: DurableEffectIntent = { ...original, key: teamBaselineCorrectionKey(key, 'old-token', plan), expected: {
    ...expected, baselineEntry: String(entry), planSha256: plan.sha256, operationId: 'new-plan', originId: 'reopened-live-a9-turn',
    previousBaselineKey: key, previousBaselineToken: 'old-token' } };
  assert.equal(unwrap(service.claimEffect(ref, original)).execute, false);
  assert.equal(service.claimEffect(ref, { ...corrected, key: key + ':correction:' + '0'.repeat(64) }).ok, false);
  assert.equal(service.claimEffect(ref, { ...corrected, expected: { ...corrected.expected, originId: 'unacknowledged' } }).ok, false);
  assert.equal(service.claimEffect(ref, { ...corrected, expected: { ...corrected.expected, baselineEntry: String(entry - 1) } }).ok, false);
  assert.equal(service.claimEffect(ref, { ...corrected, expected: { ...corrected.expected, mainBefore: '1'.repeat(40) } }).ok, false);
  const accepted = unwrap(service.claimEffect(ref, corrected));
  assert.equal(accepted.execute, true);
  assert.equal(unwrap(service.claimEffect(ref, corrected)).execute, false);
  const loser = { ...plan, sha256: digest('different corrected plan') };
  const other: DurableEffectIntent = { ...corrected, key: teamBaselineCorrectionKey(key, 'old-token', loser),
    expected: { ...corrected.expected, planSha256: loser.sha256 } };
  assert.equal(service.claimEffect(ref, other).ok, false);
  unwrap(service.settleEffect(ref, { key: accepted.key, token: accepted.token, outcome: 'unknown', evidence: 'Fixture observer lost after Git began.' }));
  assert.equal(service.settleEffect(ref, { key: accepted.key, token: accepted.token, outcome: 'not-started', evidence: 'Unproven retry.' }).ok, false);
  assert.equal(service.claimEffect(ref, other).ok, false);
  git(project, 'switch', '-c', branch);
  const oid = git(project, 'rev-parse', 'HEAD');
  unwrap(service.settleEffect(ref, { key: accepted.key, token: accepted.token, outcome: 'succeeded',
    evidence: 'Exact isolated Git branch and commit are present.', result: { branch, oid } }));
  assert.deepEqual(service.lookup(ref)?.baseline, { branch, oid });
  assert.equal(unwrap(service.claimEffect(ref, corrected)).execute, false);
  assert.equal(service.claimEffect(ref, other).ok, false);
  const historical = service.listEffects(ref, 'baseline').find(row => row.intent.key === key);
  assert.equal(historical?.state, 'not-started');
  assert.deepEqual(historical?.intent, original);
});

for (const scenario of ['accepted', 'missing-summary', 'wrong-command', 'unclassified', 'evidence', 'rework', 'wrong-owner', 'scope', 'scope-revision',
  'historical-audited', 'historical-pending', 'paired', 'paired-missing', 'paired-failed', 'paired-future', 'paired-candidate', 'paired-refresh',
  'paired-handback', 'paired-handback-invalid', 'paired-handback-unknown', 'paired-handback-disposition',
  'paired-handback-formal-recovery', 'paired-handback-formal-existing',
  'paired-handback-evidence-review', 'paired-handback-evidence-review-closed', 'paired-handback-evidence-review-length',
  'paired-handback-evidence-review-return', 'paired-handback-evidence-review-withdraw',
  'paired-handback-evidence-review-limit-live', 'paired-handback-evidence-review-limit-replay', 'paired-handback-evidence-review-limit-refreshed',
  'paired-handback-evidence-review-limit-customer'] as const) {
  test(`preset A12b keeps a verified ${scenario} report and gates follow-up on the chief notification`, async t => {
    const { project, dataDir, cleanup } = await fixture(t);
    let service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
    cleanup.push(() => service.close());
    const ref = await approve(service, project, 'path-a', 'preset', 'Build the game.', 'New game.');
    const branch = 'ans/task/' + ref.instanceId;
    git(project, 'switch', '-c', branch);
    const baselineOid = git(project, 'rev-parse', 'HEAD');
    const file = 'src/cli.mjs';
    const bytes = 'export const quit = true;\n';
    await mkdir(join(project, 'src'));
    await writeFile(join(project, file), bytes);
    const firstRunCase = 'cli exits';
    const independentCase = 'cli process status';
    const secondRunCase = 'core result';
    const argv = ['node', '--test', 'src/cli.test.mjs'];
    const secondArgv = ['node', '--test', 'src/core.test.mjs'];
    const repairingHandback = scenario.startsWith('paired-handback');
    const formalRecovery = scenario === 'paired-handback-formal-recovery' || scenario === 'paired-handback-formal-existing';
    const lengthRevision = scenario === 'paired-handback-evidence-review-length';
    const correctionReturn = scenario === 'paired-handback-evidence-review-return';
    const withdrawal = scenario === 'paired-handback-evidence-review-withdraw';
    const revisionLimit = scenario.startsWith('paired-handback-evidence-review-limit-');
    const closedRevision = scenario === 'paired-handback-evidence-review-closed' || lengthRevision;
    const evidenceReview = scenario === 'paired-handback-evidence-review' || closedRevision || correctionReturn || withdrawal || revisionLimit;
    const dispositionOnly = scenario === 'paired-handback-disposition' || evidenceReview;
    const refreshPair = scenario === 'paired-refresh' || repairingHandback;
    await writeFile(join(project, argv[2]!), 'import test from "node:test";\n'
      + 'test("cli exits", () => {});\n' + (refreshPair ? 'test("cli process status", () => {});\n' : ''));
    await writeFile(join(project, secondArgv[2]!), 'import test from "node:test"; test("core result", () => {'
      + (scenario === 'paired-failed' ? 'throw new Error("fixture failure");' : '') + '});');
    git(project, 'add', file, argv[2]!, secondArgv[2]!);
    git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Original owned CLI file');
    const candidateOid = git(project, 'rev-parse', 'HEAD');
    const paired = scenario.startsWith('paired');
    const evidenceDisposition = scenario === 'evidence' || refreshPair;
    const historicalAudited = scenario === 'historical-audited';
    const historical = historicalAudited || scenario === 'historical-pending';
    const accepted = scenario === 'accepted' || scenario === 'paired' || historicalAudited;
    const historicalCriteria = '---\nverificationRequirements:\n  - {id: AC-1, stage: A12b, capability: module-shell, evidence: [command-receipt],'
      + ' source: task-command, behavior: Exit with stdin open, command: [node, --test, test/cli.test.mjs]}\n'
      + (scenario.endsWith('-customer') ? '  - {id: AC-1, stage: A12b, capability: module-shell, evidence: [command-receipt], source: task-command, behavior: Preserve output when stdin closes, command: [node, --test, test/isolation.test.mjs]}\n' : '')
      + (refreshPair ? '  - {id: AC-2, stage: A12b, capability: module-shell, evidence: [command-receipt], source: task-command, behavior: Check CLI, command: [node, --test, test/cli.test.mjs]}\n' : '')
      + (paired ? `  - {id: ${refreshPair ? 'AC-2' : 'AC-1'}, stage: A12b, capability: module-shell, evidence: [command-receipt], source: task-command, behavior: Check core, command: [node, --test, test/core.test.mjs]}\n` : '')
      + (scenario === 'scope-revision' ? `  - {id: AC-1, stage: A12b, capability: module-inspection, evidence: [file], source: candidate-file, behavior: Check exact CLI file, paths: [${file}]}\n` : '')
      + '---\n'
      + '```ans-criteria\nschema: ans-criteria/v1\nflowId: game\nversion: 1\nstatus: final\ncriteria:\n'
      + '  - {id: AC-1, priority: P0, title: Real process exits}\n'
      + (refreshPair ? '  - {id: AC-2, priority: P0, title: Both module tests pass}\n' : '') + '```\n';
    const criteriaText = correctionReturn ? historicalCriteria.replace(/, command: \[[^\]\r\n]+\]/g, '') : historicalCriteria;
    const quality = 'docs/quality/';
    const standard = { path: quality + 'game-criteria-v1.md', sha256: digest(criteriaText) };
    const type = accepted ? 'verifiedCriteria: [AC-1]\n' : scenario === 'unclassified' ? '' : scenario === 'rework' || scenario === 'wrong-owner'
      ? `disposition: {kind: rework, paths: [${scenario === 'rework' ? file : 'docs/workflows/path-b.yaml'}]}\n`
      : `disposition: {kind: ${scenario === 'scope-revision' ? 'scope' : evidenceDisposition ? 'evidence' : scenario}, requirements: [AC-1]}\n`;
    const reportText = `---\ncandidateOid: ${candidateOid}\noutcome: ${accepted ? 'accepted' : 'blocked'}\n${type}---\nActual observed result.\n`;
    const reportDocument = { path: quality + 'game-report-v1.md', sha256: digest(reportText) };
    await mkdir(join(project, quality), { recursive: true });
    await writeFile(join(project, standard.path), criteriaText);
    await writeFile(join(project, reportDocument.path), reportText);
    const binding = (stage: DurableTaskBinding['stage'], roleId: string, taskId: string, parentTaskId = ref.instanceId) => ({
      stage, stageAttempt: 1, executionAttempt: 1, roleId, taskId, parentTaskId,
    });
    const reviewer = binding('A12b', 'verifier', 'recorded-reviewer');
    const collector = binding('A11', 'acceptance-evidence-collector', 'evidence-owner', 'operations');
    const ops = binding('A11', 'convener', 'operations');
    const production = binding('A11', 'worker', 'original-worker', 'operations');
    const now = '2026-11-27T00:00:00.000Z';
    const { NODE_TEST_CONTEXT: _testContext, ...subprocessEnv } = process.env;
    const testOptions = { cwd: project, encoding: 'utf8' as const, env: subprocessEnv };
    const second = paired ? spawnSync(process.execPath, secondArgv.slice(1), testOptions) : undefined;
    if (second) assert.equal(second.status, scenario === 'paired-failed' ? 1 : 0);
    const result = spawnSync(process.execPath, argv.slice(1), testOptions);
    assert.equal(result.status, 0);
    const observation = (argv: readonly string[], toolCallId: string, exitCode: number, stdout: string, stderr: string) => ({
      roleId: collector.roleId, cwd: project, argv, outcome: { exitCode }, turnId: 'collect', toolCallId,
      reviewedBy: 'fixture-operator', writeAuditPassed: true, strictAudit: { status: 'passed', digest: digest('fixture collector audit') },
      process: { started: true, transport: { kind: 'bundled-node', executable: process.execPath, argv: argv.slice(1) } },
      output: { stdout, stderr, stdoutTruncated: false, stderrTruncated: false },
    });
    const raw = Buffer.from(stableJson(observation(scenario === 'wrong-command' ? ['node', '--test', 'test/foreign.test.mjs'] : argv,
      'real-tool', 0, scenario === 'missing-summary' ? 'No result counts' : result.stdout, result.stderr)));
    const hash = digest(raw);
    const receipt = { path: 'ans-evidence/' + hash, sha256: hash };
    const sourceId = 'evidence-execution:' + collector.taskId + ':' + digest('real-tool');
    const secondId = 'evidence-execution:' + collector.taskId + ':' + digest('second-tool');
    const collectionClaims = [{ requirementId: 'AC-1', receiptId: sourceId, case: firstRunCase, behavior: 'Exit with stdin open' },
      ...(refreshPair ? [{ requirementId: 'AC-2', receiptId: sourceId, case: independentCase, behavior: 'Check CLI' }] : []),
      ...(second && scenario !== 'paired-missing' ? [{ requirementId: refreshPair ? 'AC-2' : 'AC-1', receiptId: secondId,
        case: secondRunCase, behavior: 'Check core' }] : [])];
    const collectorOriginal = { version: 1, reportId: 'original-collection', status: 'completed', origin: 'submitted-report',
      taskId: collector.taskId, summary: { text: 'Actual collector output' }, at: now,
      source: { roleId: collector.roleId, runtime: 'claude', turnId: 'collect' },
      evidence: collectionClaims.map(claim => ({ text: JSON.stringify({ ...claim, path: '', source: 'task-command' }) })) };
    const collectionBytes = Buffer.from(stableJson({ report: collectorOriginal }));
    const collectionHash = digest(collectionBytes);
    const collectionReport = { path: 'ans-evidence/' + collectionHash, sha256: collectionHash };
    const runtimeReport = { version: 1, reportId: 'real-review-report', status: accepted ? 'completed' : 'blocked', origin: 'submitted-report',
      taskId: reviewer.taskId, summary: { text: 'Needs original evidence or a standards decision.' },
      evidence: [{ text: JSON.stringify({ requirementId: 'AC-1', evidenceIds: paired ? [digest(sourceId), digest(secondId)] : [digest(sourceId)] }) }],
      source: { roleId: 'verifier', runtime: 'claude', turnId: 'review-turn' }, at: now };
    service.close();
    const ledger = new DurableLedger(dataDir);
    ledger.transaction(() => {
      const value = ledger.instance(ref.instanceId)!;
      value.stepId = historicalAudited ? 'publish' : 'assess';
      value.entry = 14;
      value.baseline = { branch, oid: baselineOid };
      value.implementation = { kind: 'implementation-accepted', source: 'convener', stepId: 'implement', attempt: 1,
        task: production, key: 'implementation-done', reportKey: 'worker-done', operatorReport: standard };
      const graph = value.graph!;
      graph.flowId = 'game';
      graph.approvedProposalRequestId = 'approved-proposal';
      graph.expectedRoles = graph.activatedRoles = [production.roleId, collector.roleId];
      graph.writeSets = [{ roleId: production.roleId, paths: ['src/'] }, { roleId: collector.roleId, paths: ['docs/verification/game/'] }];
      Object.assign(graph.proofs, { implementationTip: candidateOid, implementation: 'implementation-done',
        'standard-open': 'approved-standard', 'team-plan': 'approved-team', appointed: 'approved-appointment' });
      const basis = { candidateOid, branch, standard, approvalDigest: scopeGovernanceDigest(value), generation: 1 };
      const assigned = (task: DurableTaskBinding, stepId: string) => ({ task, taskId: task.taskId, roleId: task.roleId, stepId,
        attempt: 1, flowId: 'game', dispatch: { actor: 'application' as const, flowId: 'game', text: 'Fixture input' } });
      graph.tasks.push({ ...assigned(binding('A12a', 'verifier', 'approved-standard'), 'open-standard'),
        capability: 'independent-standard', state: 'accepted', outcome: 'accepted', baselineOid, documents: [standard],
        verificationCapabilities: { stage: 'A12a', status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => ({ capability, status: 'available' })) } },
      { ...assigned(ops, 'implement'), capability: 'operations-implementation', state: 'accepted', outcome: 'accepted',
        aggregate: { tipOid: candidateOid, entries: [{ workItemId: production.roleId, taskId: production.taskId, reportKey: 'worker-done', commitOid: candidateOid }] } },
      { ...assigned(production, 'implement'), capability: 'operations-implementation', state: 'accepted', outcome: 'accepted',
        workItemId: production.roleId, report: { key: 'worker-done', evidence: standard }, commitOid: candidateOid, baseOid: baselineOid,
        workOrder: { schema: 'implementation-work-order/v1', task: production, digest: digest('original work order'), workItemId: production.roleId,
          paths: ['src/'], standard, capabilitiesDigest: digest('original capabilities'), requirements: [], deferredChecks: [] } },
      { ...assigned(collector, 'implement'), capability: 'operations-implementation', state: 'accepted', outcome: 'accepted',
        report: { key: 'original-collection', evidence: collectionReport },
        evidenceWorkOrder: { basis, task: collector, parentTask: ops, requirementIds: ['AC-1'], writePaths: ['docs/verification/game/evidence-owner/'] } },
      { ...assigned(reviewer, 'assess'), capability: 'independent-assessment', state: historicalAudited ? 'accepted' : 'pending',
        ...(historicalAudited ? { outcome: 'accepted' as const } : {}),
        reviewWritePath: reportDocument.path, evidenceAuditGeneration: 2 });
      const addFact = (key: string, input: DurableCapabilityEvent['input']) => {
        const stepId = 'implement';
        const event = { key, stepId, attempt: 1, flowId: 'game', source: { roleId: 'host', originId: ref.instanceId }, input };
        ledger.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key, stepId, attempt: 1, event }, { key, state: 'consumed' }));
      };
      addFact(sourceId, { kind: 'evidence-execution-recorded', task: collector, basis, receipt, turnId: 'collect', toolCallId: 'real-tool',
        argv, observedAt: now, exitCode: 0 });
      const record: DurableEvidenceAuditRecord = { id: digest(sourceId), requirementId: 'AC-1', source: 'task-command', sourceId,
        sourceTask: collector, outcome: 'executed', observedAt: now,
        ...(historical ? {} : { case: firstRunCase, behavior: 'Exit with stdin open', collectionTask: collector, collectionReport }) };
      const records = [record];
      if (second && scenario !== 'paired-missing') {
        const exitCode = second.status!;
        const original = Buffer.from(stableJson(observation(secondArgv, 'second-tool', exitCode, second.stdout, second.stderr)));
        const sha256 = digest(original);
        ledger.saveEvidence(ref.instanceId, sha256, original);
        addFact(secondId, { kind: 'evidence-execution-recorded', task: collector,
          basis: { ...basis, ...(scenario === 'paired-future' ? { generation: 3 } : {}), ...(scenario === 'paired-candidate' ? { candidateOid: baselineOid } : {}) },
          receipt: { path: 'ans-evidence/' + sha256, sha256 }, turnId: 'collect', toolCallId: 'second-tool', argv: secondArgv, observedAt: now, exitCode });
        if (refreshPair) records.push({ ...record, id: digest('AC-2:' + sourceId), requirementId: 'AC-2', case: independentCase, behavior: 'Check CLI' });
        records.push({ ...record, id: digest(secondId), sourceId: secondId, requirementId: refreshPair ? 'AC-2' : 'AC-1',
          case: secondRunCase, behavior: 'Check core', outcome: exitCode === 0 ? 'executed' : 'failed' });
      }
      if (scenario === 'scope-revision') records.push({ id: digest('candidate-file'), requirementId: 'AC-1', source: 'candidate-file',
        sourceId: candidateOid + ':' + file, artifact: { path: file, sha256: digest(bytes) }, observedAt: now, outcome: 'recorded' });
      addFact('registered-evidence', { kind: 'evidence-collection-recorded', task: collector, basis: { ...basis, generation: 2 },
        reportKey: 'original-collection', records, missing: [] });
      addFact('approved-team', { kind: 'baseline-verified', effectKey: 'approved-baseline', baselineOid, branch, writeSets: graph.writeSets,
        documents: [standard] });
      for (const roleId of graph.expectedRoles) addFact('activated-' + roleId, { kind: 'role-activated', roleId, documents: [],
        proposalRequestId: graph.approvedProposalRequestId });
      addFact('owner-closed', { kind: 'task-closed', task: production, reportKey: 'worker-done', outcome: 'accepted', tipOid: candidateOid });
      for (const [kind, key, expected] of [['task-write', 'file:owner', { paths: [file], contentSha256: digest(bytes), operation: 'write' }],
        ['task-commit', 'commit:owner', { branch, head: baselineOid, paths: [file] }]] as const) {
        const token = key + ':token';
        ledger.saveEffect(ref.instanceId, { intent: { kind, key, task: production, stepId: 'implement', attempt: 1, expected }, token,
          state: 'succeeded', result: { token, key, outcome: 'succeeded', evidence: 'Fixture actual owner effect', result: { oid: candidateOid } } });
      }
      for (const [kind, key, expected] of [['model-send', 'model:' + reviewer.taskId,
        { roleId: reviewer.roleId, runtime: 'claude', evidenceAuditGeneration: '2' }],
      ['task-write', 'file:review', { paths: [reportDocument.path], contentSha256: reportDocument.sha256 }]] as const) {
        const token = key + ':token';
        ledger.saveEffect(ref.instanceId, { intent: { kind, key, task: reviewer, stepId: 'assess', attempt: 1, expected }, token,
          state: 'succeeded', result: { token, key, outcome: 'succeeded', evidence: 'Fixture effect', result: { turnId: 'review-turn' } } });
      }
      const collectorKey = 'model:' + collector.taskId;
      ledger.saveEffect(ref.instanceId, {
        intent: { kind: 'model-send', key: collectorKey, task: collector, stepId: 'implement', attempt: 1, expected: { roleId: collector.roleId, runtime: 'claude' } },
        token: 'collection-token', state: 'succeeded',
        result: { key: collectorKey, token: 'collection-token', outcome: 'succeeded', result: { turnId: 'collect' }, evidence: 'Original collector turn' },
      });
      if (historicalAudited) {
        const reportKey = 'report:' + runtimeReport.reportId;
        const reportBytes = Buffer.from(stableJson({ report: runtimeReport }));
        const reportSha = digest(reportBytes);
        const evidence = { path: 'ans-evidence/' + reportSha, sha256: reportSha };
        graph.tasks.find(task => task.taskId === reviewer.taskId)!.report = { key: reportKey, evidence };
        const recordAuditFact = (key: string, source: DurableCapabilityEvent['source'], input: DurableCapabilityEvent['input']) => {
          const event = { key, stepId: 'assess', attempt: 1, flowId: 'game', source, input };
          ledger.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key, stepId: 'assess', attempt: 1, event },
            { key, state: 'consumed' }));
        };
        recordAuditFact(reportKey, { roleId: reviewer.roleId, originId: 'review-turn', parentTaskId: reviewer.taskId },
          { kind: 'task-report', task: reviewer, evidence, evidenceAuditGeneration: 2 });
        recordAuditFact('historical-audit-closed', { roleId: 'host', originId: reviewer.taskId, parentTaskId: ref.instanceId },
          { kind: 'task-closed', task: reviewer, outcome: 'accepted', reportKey, tipOid: candidateOid });
        ledger.saveEvidence(ref.instanceId, reportSha, reportBytes);
      }
      ledger.saveEvidence(ref.instanceId, collectionHash, collectionBytes);
      ledger.saveEvidence(ref.instanceId, hash, raw);
      ledger.saveEvidence(ref.instanceId, standard.sha256, Buffer.from(criteriaText));
      ledger.save(value);
    });
    ledger.close();
    service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
    const initial = service.lookup(ref)!;
    assert.equal(initial.assessmentDispositionEnabled, true);
    const audit = initial.evidenceAudit!;
    if (historical) {
      assert.equal(audit.state, historicalAudited ? 'audited' : 'collecting');
      assert.equal(audit.historicalCompletion, historicalAudited ? true : undefined);
      assert.equal((await service.verifyEvidenceAuditRelease(ref)).ok, historicalAudited);
      return;
    }
    if (scenario === 'wrong-command') {
      assert.equal(audit.records[0]!.commandReceipt, undefined);
      assert.equal(audit.state, 'collecting');
      assert.equal(audit.missing[0]?.requirementId, 'AC-1');
      assert.equal(service.evidenceAuditDispatchPermit(ref, reviewer).ok, false);
      return;
    }
    if (scenario === 'missing-summary') {
      assert.equal(audit.records[0]!.commandReceipt, undefined);
      assert.equal(audit.state, 'collecting');
      assert.equal(audit.missing[0]?.requirementId, 'AC-1');
      assert.equal(service.evidenceAuditDispatchPermit(ref, reviewer).ok, false);
      return;
    }
    const command = audit.records[0]!.commandReceipt!;
    assert.deepEqual({ argv: command.argv, exitCode: command.exitCode, candidateOid: command.candidateOid,
      generation: command.generation, executionGeneration: command.executionGeneration, receipt: command.receipt },
    { argv, exitCode: 0, candidateOid, generation: 2, executionGeneration: 1, receipt });
    if (paired) {
      assert.match(command.testSummary ?? '', refreshPair ? /tests 2/ : /tests 1/);
      if (!accepted && !refreshPair) {
        assert.equal(audit.state, 'collecting');
        assert.deepEqual(audit.missing, [{ requirementId: 'AC-1', reason: '缺少已签发行为「Check core」的实际通过用例及对应回执。' }]);
        assert.equal(service.evidenceAuditDispatchPermit(ref, reviewer).ok, false);
        return;
      }
      assert.deepEqual(audit.records.map(record => record.commandReceipt?.argv), refreshPair ? [argv, argv, secondArgv] : [argv, secondArgv]);
    } else assert.match(command.testSummary ?? '', /tests 1/);
    assert.equal(audit.state, scenario.endsWith('-customer') ? 'collecting' : 'ready');
    const reportKey = 'report:' + runtimeReport.reportId;
    const address = { ref, stepId: 'assess', entry: 14 };
    if (paired && accepted) {
      const evidence = unwrap(service.storeEvidence(ref, { report: { ...runtimeReport,
        evidence: [{ text: JSON.stringify({ requirementId: 'AC-1', evidenceIds: [digest(sourceId)] }) }] } }));
      const partial = await service.submitCapability(ref, { stepId: 'assess', attempt: 1, flowId: 'game', key: reportKey,
        source: { roleId: reviewer.roleId, originId: 'review-turn', parentTaskId: reviewer.taskId },
        input: { kind: 'task-report', task: reviewer, evidence, evidenceAuditGeneration: 2 } }, current);
      assert.equal(partial.ok ? undefined : partial.code, 'evidence-audit-verdict-invalid');
    }
    const evidence = unwrap(service.storeEvidence(ref, { report: runtimeReport }));
    unwrap(await service.submitCapability(ref, { stepId: 'assess', attempt: 1, flowId: 'game', key: reportKey,
      source: { roleId: reviewer.roleId, originId: 'review-turn', parentTaskId: reviewer.taskId },
      input: { kind: 'task-report', task: reviewer, evidence, evidenceAuditGeneration: 2 } }, current));
    if (accepted) {
      unwrap(await service.submitCapability(ref, { stepId: 'assess', attempt: 1, flowId: 'game', key: 'audit-accepted',
        source: { roleId: 'host', originId: reviewer.taskId, parentTaskId: ref.instanceId },
        input: { kind: 'task-closed', task: reviewer, reportKey, outcome: 'accepted', tipOid: candidateOid, documents: [reportDocument] } }));
      assert.equal(service.apply({ ...address, turn: 0 }).next, 'archive');
      assert.equal(service.lookup(ref)?.assessmentDisposition, undefined);
      assert.equal(service.lookup(ref)?.delivery, undefined);
      return;
    }
    const input = { task: reviewer, reportKey, reportDocument };
    assert.equal((await service.recordAssessmentDisposition(ref, { ...input, reportDocument: { ...reportDocument, sha256: '0'.repeat(64) } }, current)).ok, false);
    const disposition = unwrap(await service.recordAssessmentDisposition(ref, input, current));
    assert.equal(disposition.kind, scenario === 'scope-revision' ? 'scope' : scenario === 'wrong-owner' ? 'unclassified' : evidenceDisposition ? 'evidence' : scenario);
    assert.deepEqual(unwrap(await service.recordAssessmentDisposition(ref, input, current)), disposition);
    assert.deepEqual(service.apply({ ...address, turn: 0 }), { entry: 14 });
    assert.equal(service.lookup(ref)?.blockedRouting, undefined);
    service.close();
    service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
    assert.deepEqual(service.lookup(ref)?.assessmentDisposition, disposition);
    const notified = unwrap(await service.acknowledgeAssessmentDisposition(ref, disposition.key, current));
    assert.deepEqual(unwrap(await service.acknowledgeAssessmentDisposition(ref, disposition.key, current)), notified);
    if (evidenceDisposition || scenario === 'rework' || scenario === 'scope-revision') {
      const retry = service.apply({ ...address, turn: 1 });
      assert.equal(retry.next, 'revise-implementation');
      const implementationRetry = service.apply({ ref, stepId: retry.next!, entry: retry.entry, turn: 0 });
      assert.equal(implementationRetry.next, 'implement');
      const recovering = service.lookup(ref)!;
      if (scenario === 'rework') {
        assert.deepEqual(recovering.implementationItems, [{ id: 'worker', roleId: 'worker', paths: [file] }]);
        assert.deepEqual(recovering.implementationRepair?.ownerTask, production);
        assert.equal(recovering.implementationRepair?.sourceCandidateOid, candidateOid);
        assert.deepEqual(recovering.implementationRepair?.writeEffectKeys, ['file:owner']);
        assert.equal(recovering.blockedRouting, undefined);
      } else {
        assert.deepEqual(recovering.implementationItems, []);
        assert.equal(recovering.evidenceAudit?.basis.candidateOid, candidateOid);
        assert.equal(recovering.evidenceAudit?.state, 'collecting');
        assert.equal(recovering.evidenceAudit?.basis.generation, 3);
        assert.equal(recovering.assessmentDisposition?.inherited?.[0]?.taskId, production.taskId);
      }
      if (evidenceDisposition) {
        const prepared = unwrap(await service.prepareWorkflowDispatch(ref));
        const parent = prepared.pendingTasks!.find(task => task.roleId === 'convener' && task.stepId === 'implement'
          && task.attempt === recovering.attempt && task.state === 'pending')!;
        const modelKey = 'model:' + parent.taskId;
        const effect = unwrap(service.claimEffect(ref, { stepId: parent.stepId, attempt: parent.attempt, kind: 'model-send',
          key: modelKey, task: parent.task, expected: { roleId: parent.roleId, runtime: 'claude' } }));
        const originId = 'new-operations-turn';
        unwrap(service.settleEffect(ref, { key: modelKey, token: effect.token, outcome: 'succeeded', result: { turnId: originId },
          evidence: 'Observed current operations turn.' }));
        const dispatch = { parentTask: parent.task, roleId: collector.roleId, originId, requestId: 'retry-evidence' };
        assert.equal((await service.dispatchEvidenceCollection(ref, { ...dispatch, parentTask: ops }, current)).ok, false);
        const sent = unwrap(await service.dispatchEvidenceCollection(ref, dispatch, current));
        const next = service.lookup(ref)!;
        assert.notEqual(next.evidenceAudit?.collector?.taskId, collector.taskId);
        assert.equal(next.evidenceAudit?.collector?.roleId, collector.roleId);
        const order = next.pendingTasks!.find(task => task.taskId === next.evidenceAudit?.collector?.taskId)?.evidenceWorkOrder;
        assert.equal(order?.basis.generation, 3);
        assert.equal(order?.basis.candidateOid, candidateOid);
        assert.deepEqual(order?.parentTask, parent.task);
        assert.deepEqual(unwrap(await service.dispatchEvidenceCollection(ref, dispatch, current)), sent);
        assert.equal((await service.dispatchEvidenceCollection(ref, { ...dispatch, requestId: 'duplicate-different-key' }, current)).ok, false);
        if (scenario === 'evidence') {
          const reverifiedKey = 'model:a11-wake:' + order!.task.taskId + ':unrecorded-report:reverified:evidence-collection-revalidated:' + digest('not-admitted');
          const forgedWake = service.claimEffect(ref, { stepId: parent.stepId, attempt: parent.attempt, task: parent.task,
            kind: 'model-send', key: reverifiedKey, expected: { roleId: parent.roleId, runtime: 'claude', evidenceAuditParentGeneration: '3' } });
          assert.equal(forgedWake.ok, false, 'reverified close wake requires a consumed current proof with no remaining gaps');
          unwrap(await service.recordEvidenceBlocker(ref, { parentTask: parent.task, originId,
            generation: next.evidenceAudit!.basis.generation, reason: 'Current frozen evidence gap.' }, current));
          const scope = service.lookup(ref)!.blockedRouting!;
          assert.deepEqual(scope.options, [], 'the real evidence audit has no eligible shortcut');
          const input = { ...scope.replyRequest!, kind: 'reply' as const, text: '请在相同范围内说明取证缺项。', provenance: { source: 'customer' as const } };
          unwrap(await service.decideBlockedScopeChange(ref, input, current));
          const reply = service.lookup(ref)!.blockedRouting!.reply!;
          assert.deepEqual(reply.target, parent.task);
          assert.equal(reply.recoveryDispositionKey, undefined);
          const intent = blockedReplyEffect(reply);
          const claim = unwrap(service.claimEffect(ref, intent));
          unwrap(service.settleEffect(ref, { key: claim.key, token: claim.token, outcome: 'succeeded',
            evidence: 'Fixture records current operations model turn', result: { turnId: 'zero-options-reply' } }));
          assert.equal(service.lookup(ref)?.blockedRouting?.decision, undefined);
          assert.deepEqual(service.lookup(ref)?.evidenceAudit?.basis, next.evidenceAudit?.basis);
        }
        if (refreshPair) {
          assert.ok(order);
          const address = { stepId: parent.stepId, attempt: parent.attempt };
          const key = 'model:' + order.task.taskId;
          const turnId = 'fresh-evidence-turn';
          const delivery = unwrap(service.claimEffect(ref, { ...address, key, kind: 'model-send', task: order.task,
            expected: { roleId: order.task.roleId, runtime: 'claude' } }));
          unwrap(service.settleEffect(ref, { key, token: delivery.token, outcome: 'succeeded', evidence: 'Actual fixture collector turn', result: { turnId } }));
          const run = spawnSync(process.execPath, argv.slice(1), testOptions);
          assert.equal(run.status, 0);
          const execution = { task: order.task, observation: { roleId: order.task.roleId,
            toolCallId: 'refresh-cli', turnId, cwd: project, argv, reviewedBy: 'fixture-operator', writeAuditPassed: true,
            outcome: { exitCode: run.status }, process: { started: true, transport: { kind: 'bundled-node', executable: process.execPath, argv: argv.slice(1) } },
            strictAudit: { status: 'passed', digest: digest('fixture audit') },
            output: { stdout: run.stdout, stderr: run.stderr, stdoutTruncated: false, stderrTruncated: false } } } as const;
          const fresh = unwrap(await service.recordEvidenceExecution(ref, execution, current));
          const artifact = { requirementId: 'AC-1', path: '', source: 'task-command' as const, receiptId: fresh.key, case: firstRunCase };
          const collectionReport = (id: string, fromTurn: string, rows: readonly string[]) => ({ ...runtimeReport, reportId: id,
            status: 'completed', taskId: order.task.taskId, source: { roleId: order.task.roleId, runtime: 'claude', turnId: fromTurn },
            evidence: rows.map(text => ({ text })) });
          const writeReport = (report: ReturnType<typeof collectionReport>, evidenceHandbackKey?: string) => {
            const evidence = unwrap(service.storeEvidence(ref, { report }));
            return service.submitCapability(ref, { ...address, key: 'report:' + report.reportId, flowId: 'game',
              source: { roleId: order.task.roleId, originId: report.source.turnId, parentTaskId: order.task.taskId },
              input: { kind: 'task-report', task: order.task, evidence, ...(evidenceHandbackKey ? { evidenceHandbackKey } : {}) } }, current);
          };
          let usedTurn = turnId;
          let handbackKey: string | undefined;
          if (repairingHandback) {
            const original = collectionReport('original-collector-report', turnId, [argv[2]!, JSON.stringify(artifact)]);
            const originalEvidence = unwrap(service.storeEvidence(ref, { report: original }));
            const rejection = { task: order.task, generation: order.basis.generation, evidence: originalEvidence, reportId: original.reportId,
              turnId, runtime: 'claude', diagnostics: [{ index: 1, reason: '应为包含证据来源的 JSON 对象。' }] };
            assert.equal((await service.rejectEvidenceCollectionReport(ref, { ...rejection, generation: rejection.generation + 1 }, current)).ok, false);
            assert.equal((await service.rejectEvidenceCollectionReport(ref, { ...rejection, runtime: 'codex' }, current)).ok, false);
            const [rejected, replay] = await Promise.all([
              service.rejectEvidenceCollectionReport(ref, rejection, current), service.rejectEvidenceCollectionReport(ref, rejection, current),
            ]);
            handbackKey = unwrap(rejected).key;
            assert.deepEqual(unwrap(replay), unwrap(rejected));
            service.close();
            service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
            const restored = service.lookup(ref)?.evidenceCollectionHandback;
            assert.deepEqual(restored?.basis, order.basis);
            assert.deepEqual(restored?.parentTask, parent.task);
            assert.equal(restored?.originalTurnId, turnId);
            assert.deepEqual(restored?.executionKeys, [fresh.key]);
            assert.equal(service.taskWriteScope(ref, order.task.taskId, order.task.roleId), undefined);
            assert.equal((await writeReport(original)).ok, false);
            assert.equal((await service.recordEvidenceExecution(ref, execution, current)).ok, false);
            const write = { ...address, key: 'file:correction', task: order.task,
              kind: 'task-write' as const, expected: { paths: [order.writePaths[0]! + 'correction.txt'] } };
            assert.equal(service.claimEffect(ref, write).ok, false);
            if (scenario === 'paired-handback') {
              await writeFile(join(project, standard.path), criteriaText + 'changed after signing');
              assert.equal((await service.verifyEvidenceCollectionHandback(ref, order.task, handbackKey)).ok, false);
              assert.equal(service.lookup(ref)?.evidenceCollectionHandback?.key, handbackKey);
              await writeFile(join(project, standard.path), criteriaText);
              git(project, 'switch', '--detach', baselineOid);
              assert.equal((await service.verifyEvidenceCollectionHandback(ref, order.task, handbackKey)).ok, false);
              git(project, 'switch', branch);
            }
            unwrap(await service.verifyEvidenceCollectionHandback(ref, order.task, handbackKey));
            const send = { ...address, key: evidenceHandbackModelKey(order.task.taskId, order.basis.generation), task: order.task,
              kind: 'model-send' as const, expected: { roleId: order.task.roleId, runtime: 'claude', evidenceHandbackKey: handbackKey } };
            assert.equal(service.claimEffect(ref, { ...send, key: send.key + ':extra' }).ok, false);
            assert.equal(service.claimEffect(ref, { ...send, expected: { ...send.expected, runtime: 'codex' } }).ok, false);
            const fix = unwrap(service.claimEffect(ref, send));
            assert.equal(fix.execute, true);
            assert.equal(unwrap(service.claimEffect(ref, send)).execute, false);
            const result = { key: fix.key, token: fix.token, evidence: 'Scoped actual collector fixture delivery.' };
            assert.equal(service.settleEffect(ref, { ...result, outcome: 'succeeded', result: { turnId } }).ok, false);
            usedTurn = 'collector-handback-turn';
            if (scenario === 'paired-handback-unknown' || scenario === 'paired-handback-invalid' || dispositionOnly || formalRecovery) {
              const unknown = scenario === 'paired-handback-unknown';
              if (unknown) {
                unwrap(service.settleEffect(ref, { ...result, outcome: 'unknown' }));
                unwrap(await service.failEvidenceCollectionHandback(ref, {
                  task: order.task, handbackKey, reason: '原运行时无法确认补交是否送达。',
                }, current));
              } else {
                unwrap(service.settleEffect(ref, { ...result, outcome: 'succeeded', result: { turnId: usedTurn } }));
                const invalid = collectionReport('invalid-correction', usedTurn, ['still not JSON']);
                const evidence = unwrap(service.storeEvidence(ref, { report: invalid }));
                const failed = { ...rejection, reportId: invalid.reportId, turnId: usedTurn, evidence };
                const first = unwrap(await service.rejectEvidenceCollectionReport(ref, failed, current));
                assert.deepEqual(unwrap(await service.rejectEvidenceCollectionReport(ref, failed, current)), first);
              }
              assert.equal(service.apply({ ...address, ref, entry: implementationRetry.entry, turn: 0 }).terminal, 'blocked');
              const ended = service.lookup(ref)?.evidenceCollectionHandback;
              assert.equal(ended?.state, 'failed');
              assert.equal(ended?.failure?.responsibleRoleId, parent.roleId);
              assert.equal(ended?.failure?.report?.turnId, unknown ? undefined : usedTurn);
              assert.equal(service.listFacts(ref).filter(row => row.fact.key === ended?.reportKey).length, 0);
              assert.equal(service.settleEffect(ref, { ...result, outcome: 'succeeded', result: { turnId: 'late-turn' } }).ok, false);
              if (unknown) {
                assert.equal(service.lookup(ref)?.blockedWorkflowRecovery, undefined);
                return;
              }
              const eligible = service.lookup(ref)?.blockedWorkflowRecovery;
              assert.equal(eligible?.state, 'eligible');
              const failureKey = eligible!.failureFactKey;
              assert.equal((await service.prepareBlockedWorkflowRecovery(ref, 'other-failure', ref.instanceId, current)).ok, false);
              assert.equal((await service.prepareBlockedWorkflowRecovery(ref, failureKey, ref.instanceId, () => false)).ok, false);
              await writeFile(join(project, standard.path), criteriaText + 'changed after signing');
              assert.equal((await service.prepareBlockedWorkflowRecovery(ref, failureKey, ref.instanceId, current)).ok, false);
              await writeFile(join(project, standard.path), criteriaText);
              git(project, 'switch', '--detach', baselineOid);
              assert.equal((await service.prepareBlockedWorkflowRecovery(ref, failureKey, ref.instanceId, current)).ok, false);
              git(project, 'switch', branch);
              const repo = await repositoryIdentity(project);
              const otherOwner = { engine: 'dapr' as const, instanceId: 'foreign-owner', dataDir };
              assert.equal(reserveOwnerState(repo, otherOwner), 'acquired');
              try {
                const denied = await service.prepareBlockedWorkflowRecovery(ref, failureKey, ref.instanceId, current);
                assert.ok(!denied.ok && denied.code === 'workflow-recovery-owner-conflict');
                assert.deepEqual({ ...repositoryOwner(repo) }, otherOwner);
                assert.equal(workspaceOwner(project), undefined, 'partial reservation unwinds without releasing the foreign owner');
                assert.equal(service.lookup(ref)?.status, 'blocked');
              } finally { releaseOwner(repo, otherOwner); }
              const [started, duplicate] = await Promise.all([
                service.prepareBlockedWorkflowRecovery(ref, failureKey, ref.instanceId, current),
                service.prepareBlockedWorkflowRecovery(ref, failureKey, ref.instanceId, current),
              ]);
              const recovery = unwrap(started);
              assert.deepEqual(unwrap(duplicate), recovery);
              assert.equal(recovery.state, 'starting');
              assert.notEqual(recovery.executionId, ref.instanceId);
              service.close();
              service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
              const restarted = service.engineInputs().find(row => row.ref.instanceId === ref.instanceId);
              assert.equal(restarted?.executionId, recovery.executionId);
              const checkpoint = restarted?.recovery;
              assert.ok(checkpoint);
              assert.equal(checkpoint.original.entry, implementationRetry.entry + 1);
              assert.equal(checkpoint.target.entry, checkpoint.original.entry + 1);
              assert.equal(checkpoint.target.attempt, order.task.stageAttempt);
              assert.deepEqual(checkpoint.handback.executionKeys, [fresh.key]);
              assert.equal(checkpoint.original.failedTurnId, usedTurn);
              assert.ok(service.listFacts(ref).some(row => row.fact.key === failureKey && row.receipt.state === 'consumed'));
              assert.throws(() => service.apply({ ...address, ref, entry: implementationRetry.entry, turn: 0 }), /执行已退休/);
              const stored = new DurableLedger(dataDir);
              try {
                const checked = stored.fact(ref.instanceId, checkpoint.key)!;
                stored.saveFact(ref.instanceId, { ...checked, receipt: { key: checkpoint.key, state: 'ignored' } });
                assert.equal(service.recoveryEngineSource(ref, failureKey).ok, false);
                assert.ok(!service.engineInputs().some(row => row.ref.instanceId === ref.instanceId));
                assert.equal(service.lookup(ref)?.blockedWorkflowRecovery?.state, 'failed');
                assert.throws(() => service.apply({ ...address, ref, entry: checkpoint.target.entry, turn: 0,
                  executionId: checkpoint.executionId, recoveryKey: checkpoint.key }), /匹配的恢复检查点/);
                stored.saveFact(ref.instanceId, checked);
                service.engineStatus('pending', undefined, ref, checkpoint.executionId);
              } finally { stored.close(); }
              assert.equal(service.markScheduling(ref, true, ref.instanceId), false);
              service.engineStatus('history-missing', 'old async history', ref, ref.instanceId);
              assert.equal(service.lookup(ref)?.engine, 'pending');
              assert.equal(service.markScheduling(ref, true, checkpoint.executionId), true);
              service.engineStatus('healthy', undefined, ref, checkpoint.executionId);
              assert.equal(service.lookup(ref)?.blockedWorkflowRecovery?.state, 'running');
              assert.deepEqual(service.apply({ ...address, ref, entry: checkpoint.target.entry, turn: 0, executionId: checkpoint.executionId,
                recoveryKey: checkpoint.key }), { entry: checkpoint.target.entry });
              if (formalRecovery) {
                const executions = () => service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-execution-recorded');
                const originalExecutions = executions();
                const history = new DurableLedger(dataDir);
                try {
                  const value = history.instance(ref.instanceId)!;
                  const old = value.graph!.tasks.find(item => item.taskId === order.task.taskId)!;
                  old.state = old.outcome = 'rework';
                  history.save(value);
                } finally { history.close(); }
                unwrap(await service.dispatchEvidenceCollection(ref, { parentTask: parent.task, originId,
                  roleId: order.task.roleId, requestId: 'new-current-standard-collection' }, current));
                const collector = service.lookup(ref)!.evidenceAudit!.collector!;
                assert.notEqual(collector.taskId, order.task.taskId);
                assert.equal(service.lookup(ref)?.evidenceFormalRecovery, undefined, 'a work order without a settled old send has no grant');
                const original = { ...address, kind: 'model-send' as const, task: collector, key: 'model:' + collector.taskId,
                  expected: { roleId: collector.roleId, runtime: 'claude' } };
                const sent = unwrap(service.claimEffect(ref, original));
                const originalTurn = 'interrupted-original-collector';
                unwrap(service.settleEffect(ref, { key: sent.key, token: sent.token, outcome: 'succeeded', evidence: 'Original native ACK.',
                  result: { turnId: originalTurn } }));
                const eligible = service.lookup(ref)?.evidenceFormalRecovery;
                assert.equal(eligible?.state, 'eligible');
                assert.equal(eligible.originalTurnId, originalTurn);
                assert.deepEqual(eligible.priorExecutionKeys, [fresh.key]);
                const request = { task: collector, key: eligible.key };
                const followUp = { ...original, key: evidenceFormalRecoveryModelKey(eligible.key),
                  expected: { ...original.expected, evidenceFormalRecoveryKey: eligible.key } };
                assert.equal(service.claimEffect(ref, followUp).ok, false, 'there is no automatic send before the customer action');
                const submit = (reportId: string, turn: string, marker?: string, origin: 'terminal-fallback' | 'submitted-report' = 'submitted-report') => {
                  const report = { ...collectionReport(reportId, turn, []), taskId: collector.taskId, status: 'blocked', origin };
                  const evidence = unwrap(service.storeEvidence(ref, { report }));
                  return service.submitCapability(ref, { ...address, key: 'report:' + report.reportId, flowId: 'game',
                    source: { roleId: collector.roleId, originId: turn, parentTaskId: collector.taskId },
                    input: { kind: 'task-report', task: collector, evidence, evidenceHandbackKey: marker } }, current);
                };
                assert.equal((await submit('inert-terminal-fallback', originalTurn, undefined, 'terminal-fallback')).ok, false);
                if (scenario === 'paired-handback-formal-existing') {
                  unwrap(await submit('existing-original-report', originalTurn));
                  assert.equal((await service.requestEvidenceFormalRecovery(ref, request, current)).ok, false);
                  assert.equal(service.claimEffect(ref, followUp).ok, false);
                  return;
                }
                assert.equal((await service.requestEvidenceFormalRecovery(ref, request, () => false)).ok, false);
                assert.equal((await service.requestEvidenceFormalRecovery(ref, { ...request, task: order.task }, current)).ok, false);
                await writeFile(join(project, standard.path), criteriaText + ' unsigned drift');
                assert.equal((await service.requestEvidenceFormalRecovery(ref, request, current)).ok, false);
                await writeFile(join(project, standard.path), criteriaText);
                git(project, 'switch', '--detach', baselineOid);
                assert.equal((await service.requestEvidenceFormalRecovery(ref, request, current)).ok, false);
                git(project, 'switch', branch);
                const [first, duplicate] = await Promise.all([service.requestEvidenceFormalRecovery(ref, request, current),
                  service.requestEvidenceFormalRecovery(ref, request, current)]);
                assert.deepEqual(unwrap(first), unwrap(duplicate));
                assert.equal(unwrap(first).state, 'granted');
                assert.equal(service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-formal-recovery-granted').length, 1);
                service.close();
                service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
                assert.equal(service.lookup(ref)?.evidenceFormalRecovery?.state, 'granted');
                assert.equal(service.taskWriteScope(ref, collector.taskId, collector.roleId), undefined);
                assert.equal(service.claimEffect(ref, { ...address, key: 'file:formal-recovery', kind: 'task-write', task: collector,
                  expected: { paths: ['docs/verification/game/' + collector.taskId + '/unchecked-write.md'] } }).ok, false);
                assert.equal(service.claimEffect(ref, { ...followUp, expected: { ...followUp.expected, runtime: 'codex' } }).ok, false);
                const recovered = unwrap(service.claimEffect(ref, followUp));
                assert.equal(recovered.execute, true);
                assert.equal(unwrap(service.claimEffect(ref, followUp)).execute, false);
                assert.equal((await submit('late-original-report', originalTurn)).ok, false);
                const outcome = { key: recovered.key, token: recovered.token, outcome: 'succeeded' as const, evidence: 'New native ACK.' };
                assert.equal(service.settleEffect(ref, { ...outcome, result: { turnId: originalTurn } }).ok, false);
                const correctedTurn = 'actual-formal-recovery-turn';
                unwrap(service.settleEffect(ref, { ...outcome, result: { turnId: correctedTurn } }));
                assert.equal((await submit('synthetic-new-report', correctedTurn, eligible.key, 'terminal-fallback')).ok, false);
                const report = unwrap(await submit('actual-new-report', correctedTurn, eligible.key));
                assert.deepEqual(unwrap(await submit('actual-new-report', correctedTurn, eligible.key)), report);
                unwrap(await service.recordEvidenceCollection(ref, { task: collector, generation: eligible.basis.generation, artifacts: [],
                  missing: [{ requirementId: 'AC-1', reason: '原证据保留，当前仍缺可核对的证据。' }] }, current));
                assert.equal(service.lookup(ref)?.evidenceFormalRecovery?.state, 'reported');
                assert.ok(service.lookup(ref)?.evidenceAudit?.missing.length);
                assert.deepEqual(executions(), originalExecutions);
                return;
              }
              const resumed = service.lookup(ref)?.evidenceCollectionHandback;
              assert.equal(resumed?.state, 'pending');
              assert.equal(resumed?.originalTurnId, turnId);
              assert.equal(resumed?.recoveryKey, checkpoint.key);
              const newKey = evidenceHandbackModelKey(order.task.taskId, order.basis.generation, resumed.recoveryKey);
              const resumedDelivery = unwrap(service.claimEffect(ref, { ...send, key: newKey,
                expected: { ...send.expected, evidenceHandbackKey: resumed.key } }));
              assert.equal(resumedDelivery.execute, true);
              const oldTurn = usedTurn;
              usedTurn = 'recovered-collector-handback-turn';
              unwrap(service.settleEffect(ref, { key: newKey, token: resumedDelivery.token, outcome: 'succeeded',
                evidence: 'Recovered collector delivered once.', result: { turnId: usedTurn } }));
              handbackKey = resumed.key;
              assert.equal((await writeReport(collectionReport('late-old-correction', oldTurn, [JSON.stringify(artifact)]), handbackKey)).ok, false);
              assert.equal((await service.recordEvidenceExecution(ref, execution, current)).ok, false);
            } else {
              unwrap(service.settleEffect(ref, { ...result, outcome: 'succeeded', result: { turnId: usedTurn } }));
              service.close();
              service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
              assert.equal(unwrap(service.claimEffect(ref, send)).execute, false);
              const wrongTurn = collectionReport('wrong-collector-turn', 'other-turn', [JSON.stringify(artifact)]);
              assert.equal((await writeReport(wrongTurn, handbackKey)).ok, false);
              assert.equal((await writeReport(collectionReport(original.reportId, usedTurn, [JSON.stringify(artifact)]), handbackKey)).ok, false);
            }
          }
          const missing = [{ requirementId: 'AC-1', reason: '原回执没有签发行为需要的证据。' }];
          const collectorReport = collectionReport('fresh-evidence', usedTurn, (dispositionOnly ? missing : [artifact]).map(item => JSON.stringify(item)));
          unwrap(await writeReport(collectorReport, handbackKey));
          if (scenario === 'paired-handback-invalid') {
            const pending = service.pendingOutbox().find(item => item.key === 'report:' + collectorReport.reportId);
            assert.ok(pending && pending.executionId !== ref.instanceId);
            service.postponeOutbox({ ...pending, executionId: ref.instanceId }, true);
            assert.deepEqual(service.pendingOutbox().find(item => item.key === pending.key), pending);
          }
          if (repairingHandback) {
            service.close();
            service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
            assert.equal(service.lookup(ref)?.evidenceCollectionHandback?.reportKey, 'report:' + collectorReport.reportId);
            unwrap(await writeReport(collectorReport, handbackKey));
          }
          const collection = { task: order.task, generation: order.basis.generation, artifacts: dispositionOnly ? [] : [artifact],
            ...(dispositionOnly ? { missing } : {}) };
          const saved = unwrap(await service.recordEvidenceCollection(ref, collection, current));
          assert.deepEqual(unwrap(await service.recordEvidenceCollection(ref, collection, current)), saved);
          service.close();
          service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
          const after = service.lookup(ref)?.evidenceAudit;
          if (dispositionOnly) {
            assert.ok(after);
            assert.ok(after.missing.some(item => item.requirementId === 'AC-1'));
            unwrap(await service.recordEvidenceBlocker(ref, { parentTask: parent.task, originId, generation: after.basis.generation,
              reason: 'Current frozen evidence gap.' }, current));
            const request = service.lookup(ref)!.blockedRouting!.replyRequest!;
            unwrap(await service.decideBlockedScopeChange(ref, { ...request, kind: 'reply',
              text: '请用原证据核对缺项。', provenance: { source: 'customer' } }, current));
            const reply = service.lookup(ref)!.blockedRouting!.reply!;
            assert.equal(reply.recoveryDispositionKey, handbackKey);
            assert.deepEqual(reply.target, parent.task);
            assert.match(reply.deliveryText, /禁止执行任何命令、重跑测试/);
            assert.ok(reply.deliveryText.includes(fresh.key));
            const historicalText = reply.deliveryText.split("\n").filter(line =>
              !line.startsWith('本回合只核对') && !line.startsWith('原执行回执：')).join("\n");
            const stored = new DurableLedger(dataDir);
            try {
              const savedReply = stored.facts(ref.instanceId).find(row => row.fact.kind === 'capability-event'
                && row.fact.event.input.kind === 'blocked-scope-replied')!;
              assert.ok(savedReply.fact.kind === 'capability-event' && savedReply.fact.event.input.kind === 'blocked-scope-replied');
              const historical = { ...savedReply.fact.event.input.reply, deliveryText: historicalText };
              delete historical.recoveryDispositionKey;
              savedReply.fact.event.input.reply = historical;
              stored.saveFact(ref.instanceId, savedReply);
            } finally { stored.close(); }
            const projected = service.lookup(ref)!.blockedRouting!.reply!;
            assert.equal(projected.recoveryDispositionKey, handbackKey);
            assert.equal(projected.deliveryText, historicalText);
            assert.equal(projected.effectKey, reply.effectKey);
            const intent = blockedReplyEffect(projected);
            const sent = unwrap(service.claimEffect(ref, intent));
            unwrap(service.settleEffect(ref, { key: sent.key, token: sent.token, outcome: 'succeeded',
              evidence: 'Already saved legacy reply turn.', result: { turnId: 'last-scope-reply' } }));
            assert.equal(unwrap(service.claimEffect(ref, intent)).execute, false);
            if (evidenceReview) {
              const stored = new DurableLedger(dataDir);
              try {
                const instance = stored.instance(ref.instanceId)!;
                const author = instance.graph!.tasks.find(task => task.capability === 'independent-standard')!;
                const key = instance.graph!.proofs['standard-open']!;
                const event = { key, stepId: author.stepId, attempt: author.attempt, flowId: author.flowId,
                  source: { roleId: 'host', originId: ref.instanceId }, input: { kind: 'task-closed' as const, task: author.task,
                    outcome: 'accepted' as const, reportKey: 'signed-original', documents: [standard] } };
                stored.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key,
                  stepId: event.stepId, attempt: event.attempt, event }, { key, state: 'consumed' }));
              } finally { stored.close(); }
              const [observed, duplicate] = await Promise.all([service.prepareEvidenceAudit(ref), service.prepareEvidenceAudit(ref)]);
              assert.equal(unwrap(observed)?.basis.generation, after.basis.generation + 1);
              assert.equal(unwrap(duplicate)?.basis.generation, after.basis.generation + 1);
              const action = service.lookup(ref)!.blockedRouting!;
              assert.equal(action.reply, undefined);
              assert.equal(action.binding.generation, after.basis.generation + 1);
              assert.deepEqual(action.options.map(option => option.id), ['compromise', 'stop']);
              assert.equal(action.evidenceCompromise?.reviewOnly, true);
              assert.ok(action.evidenceCompromise?.requirementIds.includes('AC-1'));
              assert.deepEqual(action.evidenceCompromise?.paths, []);
              assert.match(action.evidenceCompromise?.reasons?.find(row => row.requirementId === 'AC-1')?.reason ?? '', /缺少已签发行为/);
              assert.equal(service.listEffects(ref).filter(effect => effect.intent.key === reply.effectKey).length, 1);
              const decision = { ...action.binding, option: 'compromise' as const, provenance: { source: 'customer' as const } };
              assert.equal((await service.decideBlockedScopeChange(ref, { ...decision, ...request }, current)).ok, false);
              unwrap(await service.decideBlockedScopeChange(ref, decision, current));
              assert.equal((await service.resumeBlockedScopeChange(ref, decision.requestId, undefined, current)).ok, false);
              const wakeKey = 'model:a11-scope-revise:' + decision.requestId;
              const wake = unwrap(service.claimEffect(ref, { ...address, key: wakeKey, kind: 'model-send', task: parent.task,
                expected: { roleId: parent.roleId, runtime: 'claude' } }));
              unwrap(service.settleEffect(ref, { key: wake.key, token: wake.token, outcome: 'succeeded', evidence: 'Exact operator revision turn.',
                result: { turnId: 'approved-revision-request-turn' } }));
              if (revisionLimit) {
                const history = new DurableLedger(dataDir);
                try {
                  const value = history.instance(ref.instanceId)!;
                  value.graph!.documentRevisions = Array.from({ length: 16 }, (_, index) => ({ id: 'prior-revision-' + index,
                    path: standard.path, reason: 'Historical draft ' + index, roleId: 'verifier', task: reviewer, status: 'withdrawn',
                    origin: { stepId: value.stepId, attempt: 1, entry: value.entry - 1, taskId: ops.taskId },
                    requestedBy: { roleId: 'convener', originId: 'retired-turn-' + index }, original: standard, basis: [standard] }));
                  history.save(value);
                } finally { history.close(); }
                const originId = 'approved-revision-request-turn';
                const old = service.listFacts(ref).find(row => row.fact.key === 'blocked-scope-decided:' + decision.requestId);
                const branch = scenario.endsWith('-live') ? 'request-limit' : 'historical-limit';
                if (branch === 'request-limit') {
                  const rejected = await service.requestDocumentRevision(ref, { path: standard.path, reason: 'Exact selected route reaches the existing cap.',
                    source: { roleId: parent.roleId, originId, parentTaskId: parent.taskId } }, current);
                  assert.ok(!rejected.ok);
                  assert.equal(rejected.code, 'document-revision-limit');
                }
                const prior = service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'document-revision-limit-refused');
                assert.equal(prior.length, branch === 'request-limit' ? 1 : 0);
                await service.prepareEvidenceAudit(ref);
                assert.equal(service.lookup(ref)?.blockedRouting?.binding.requestId, action.binding.requestId, 'an acknowledged delivery alone cannot retire the route');
                const runtime = 'claude' as const;
                const role = createRuntimeSessionStore({ projectRoot: project, roleId: parent.roleId, runtime });
                const at = '2026-11-28T00:00:00.000Z';
                const source = { runtime, roleId: parent.roleId, turnId: originId };
                const report = makeReportSnapshot({ source, taskId: parent.taskId, origin: 'submitted-report', status: 'blocked',
                  summary: 'The signed evidence still has gaps.', evidence: [], at }, text => ({ text, truncated: false, redacted: false }));
                const denied = { ...source, kind: 'denied' as const, summary: 'A guarded tool rejected the request.',
                  detail: { phase: 'result', toolName: 'request_document_revision', ok: false, display: { resultText: {
                    text: 'request_document_revision：document-revision-limit · 工作流修订次数已达到限制。' } } } };
                if (branch === 'historical-limit') await role.appendReplay([{ at, kind: 'event', event: denied }]);
                await role.saveReport!(report);
                await service.prepareEvidenceAudit(ref);
                assert.equal(service.lookup(ref)?.blockedRouting?.binding.requestId, decision.requestId, 'a blocked report without an ended role turn does not retire the old route');
                await role.appendReplay([{ at, kind: 'event', event: { ...source, kind: 'settled', summary: 'Actual role terminal observation.' } }]);
                const refresh = { parentTask: parent.task, originId, generation: action.binding.generation, reason: 'Same revision turn reported the unchanged evidence gaps.' };
                let refreshed: string | undefined;
                if (scenario.endsWith('-refreshed')) {
                  const history = new DurableLedger(dataDir);
                  try {
                    const value = history.instance(ref.instanceId)!;
                    const audit = service.lookup(ref)!.evidenceAudit!;
                    const scope = newEvidenceAuditScope(value, parent.task, audit.basis, refresh.reason, { evidenceCompromise: action.evidenceCompromise });
                    refreshed = 'evidence-audit-blocked:' + scope.evidenceAuditKey;
                    const event: DurableCapabilityEvent = { ...address, flowId: parent.flowId, key: refreshed,
                      source: { roleId: parent.roleId, originId, parentTaskId: parent.taskId },
                      input: { kind: 'evidence-audit-blocked', basis: audit.basis, task: audit.collector!, scope, missing: audit.missing } };
                    history.saveFact(ref.instanceId, storedFact({ ...address, kind: 'capability-event', source: 'host', key: refreshed, event },
                      { key: refreshed, state: 'pending' }));
                  } finally { history.close(); }
                }
                const display = service.lookup(ref)!.blockedRouting!;
                if (refreshed) {
                  assert.notEqual(display.binding.requestId, action.binding.requestId);
                  assert.equal(display.decision, undefined);
                }
                await Promise.all([service.prepareEvidenceAudit(ref), service.prepareEvidenceAudit(ref)]);
                const saved = service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-revision-limit-exhausted');
                assert.equal(saved.length, 1);
                assert.equal(saved[0]?.event.input.kind === 'evidence-revision-limit-exhausted' && saved[0].event.input.source, branch);
                assert.deepEqual(saved[0]?.event.input.kind === 'evidence-revision-limit-exhausted' && saved[0].event.input.replaces,
                  refreshed ? display.binding : undefined);
                assert.equal(saved[0]?.receipt.state, 'pending');
                assert.equal(service.lookup(ref)?.blockedRouting?.binding.requestId, display.binding.requestId);
                if (!refreshed) assert.equal((await service.recordEvidenceBlocker(ref, refresh, current)).ok, false, 'a late same-turn refresh cannot retire the pending exhaustion fact');
                service.close();
                service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
                const execution = service.engineInputs().find(row => row.ref.instanceId === ref.instanceId)!;
                const activity = { ...address, ref, entry: execution.recovery!.target.entry, turn: 101,
                  executionId: execution.executionId, recoveryKey: execution.recovery?.key };
                assert.deepEqual(service.apply(activity), { entry: activity.entry });
                const fresh = service.lookup(ref)!.blockedRouting!;
                assert.deepEqual(fresh.revisionLimitExhausted, { key: saved[0]!.event.key, previousRequestId: action.binding.requestId, limit: 16 });
                assert.notEqual(fresh.binding.requestId, action.binding.requestId);
                assert.equal(fresh.binding.generation, action.binding.generation);
                assert.deepEqual(fresh.options.map(option => option.id), ['stop']);
                assert.deepEqual(service.listFacts(ref).find(row => row.fact.key === old?.fact.key), old);
                if (refreshed) assert.equal(service.listFacts(ref).find(row => row.fact.key === refreshed)?.receipt.state, 'pending');
                assert.equal(unwrap(service.claimEffect(ref, { ...address, key: wakeKey, kind: 'model-send', task: parent.task,
                  expected: { roleId: parent.roleId, runtime } })).execute, false);
                const delegated = { source: 'delegated-chief' as const, ...fresh.binding, delegationRevision: 1, reason: 'Stop.' };
                assert.equal((await service.decideBlockedScopeChange(ref, { ...fresh.binding, option: 'stop', provenance: delegated }, current)).ok, false);
                assert.equal((await service.decideBlockedScopeChange(ref, { ...fresh.binding, option: 'wait', provenance: { source: 'customer' } }, current)).ok, false);
                if (scenario.endsWith('-customer')) {
                  const activeAudit = () => service.lookup(ref)!.evidenceAudit!;
                  const card = activeAudit().missingEvidenceDecision!;
                  assert.ok(card.rows.length > 1);
                  assert.ok(card.rows.filter(row => row.requirementId === 'AC-1').length > 1);
                  const originalReceipts = service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-execution-recorded');
                  const { requestId, digest: cardDigest, generation, scopeBinding } = card;
                  const input = { requestId, digest: cardDigest, generation, scopeBinding, rowIds: [card.rows[0]!.rowId], provenance: { source: 'customer' as const } };
                  assert.equal((await service.acceptMissingEvidence(ref, { ...input, rowIds: [] }, current)).ok, false);
                  assert.equal((await service.acceptMissingEvidence(ref, { ...input, rowIds: [input.rowIds[0]!, input.rowIds[0]!] }, current)).ok, false);
                  assert.equal((await service.acceptMissingEvidence(ref, { ...input, rowIds: [input.rowIds[0]!, digest('foreign row')] }, current)).ok, false);
                  assert.equal((await service.acceptMissingEvidence(ref, input, () => false)).ok, false);
                  assert.equal((await service.acceptMissingEvidence(ref, { ...input, provenance: { source: 'delegated-chief' as 'customer' } }, current)).ok, false);
                  const [first, repeat] = await Promise.all([service.acceptMissingEvidence(ref, input, current), service.acceptMissingEvidence(ref, input, current)]);
                  assert.deepEqual(unwrap(first), unwrap(repeat));
                  assert.equal(activeAudit().acceptedMissingEvidence, undefined);
                  assert.equal((await service.acceptMissingEvidence(ref, { ...input, rowIds: [card.rows[1]!.rowId] }, current)).ok, false);
                  const drifted = { ...activity, turn: activity.turn + 1 };
                  await writeFile(join(project, standard.path), criteriaText + '\nUnapproved change after the customer admitted the request.');
                  assert.equal(await service.prepareCustomerMissingEvidenceReduction(drifted), undefined);
                  assert.deepEqual(service.apply(drifted), { entry: activity.entry });
                  assert.equal(activeAudit().acceptedMissingEvidence, undefined);
                  await writeFile(join(project, standard.path), criteriaText);
                  const next = { ...drifted, turn: drifted.turn + 1 };
                  assert.deepEqual(service.apply(next, undefined, await service.prepareCustomerMissingEvidenceReduction(next)), { entry: activity.entry });
                  assert.deepEqual(activeAudit().acceptedMissingEvidence?.map(row => row.rowId), input.rowIds);
                  assert.ok(activeAudit().missing.length);
                  assert.equal(activeAudit().missingEvidenceClose, undefined);
                  service.close();
                  service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
                  assert.equal(unwrap(await service.acceptMissingEvidence(ref, input, current)).state, 'consumed');
                  const updated = activeAudit().missingEvidenceDecision!;
                  assert.notEqual(updated.requestId, card.requestId);
                  assert.equal(updated.rows.length, card.rows.length - 1);
                  assert.equal(updated.generation, card.generation);
                  const full = { requestId: updated.requestId, digest: updated.digest, generation: updated.generation, scopeBinding: updated.scopeBinding,
                    rowIds: updated.rows.map(row => row.rowId), provenance: { source: 'customer' as const } };
                  unwrap(await service.acceptMissingEvidence(ref, full, current));
                  const settled = { ...next, turn: next.turn + 1 };
                  assert.deepEqual(service.apply(settled, undefined, await service.prepareCustomerMissingEvidenceReduction(settled)), { entry: activity.entry });
                  const ready = activeAudit();
                  assert.deepEqual(ready.missing, []);
                  assert.equal(ready.acceptedMissingEvidence?.length, card.rows.length);
                  assert.ok(ready.actualMissing?.length);
                  assert.equal(ready.state, 'collecting');
                  assert.ok(ready.missingEvidenceClose);
                  const close = ready.missingEvidenceClose;
                  const intent = { ...address, key: 'model:' + close.key, kind: 'model-send' as const, task: parent.task,
                    expected: { roleId: parent.roleId, runtime, evidenceAuditParentGeneration: String(ready.basis.generation) } };
                  const sender = unwrap(service.claimEffect(ref, intent));
                  const closeTurn = 'formal-trusted-customer-exception-close';
                  unwrap(service.settleEffect(ref, { ...sender, outcome: 'succeeded', result: { turnId: closeTurn }, evidence: 'Actual isolate close wake.' }));
                  unwrap(await service.closeEvidenceCollection(ref, { parentTask: parent.task, task: ready.collector!, reportKey: close.reportKey,
                    outcome: 'accepted', originId: closeTurn }, current));
                  assert.equal(activeAudit().state, 'ready');
                  const verified = new Map<string, { requirementId: string; rowId?: string; evidenceIds: string[] }>();
                  const accepted = activeAudit().acceptedMissingEvidence!;
                  for (const row of activeAudit().verifiedEvidenceRows ?? []) {
                    const mixed = accepted.some(item => item.requirementId === row.requirementId);
                    const key = mixed ? row.rowId : row.requirementId;
                    verified.set(key, { requirementId: row.requirementId, ...(mixed ? { rowId: row.rowId } : {}),
                      evidenceIds: [...new Set([...(verified.get(key)?.evidenceIds ?? []), ...row.evidenceIds])] });
                  }
                  const markers = accepted.map(row => ({ requirementId: row.requirementId, rowId: row.rowId,
                    disposition: 'customer-accepted-unverified', decisionKey: row.decisionKey }));
                  const reportOf = (rows: unknown[]) => makeReportSnapshot({ source: { ...source, roleId: 'verifier' }, taskId: 'independent-verifier',
                    origin: 'submitted-report', status: 'completed', summary: 'Customer-accepted gaps remain unverified.', at,
                    evidence: rows.map(row => JSON.stringify(row)) }, text => ({ text, truncated: false, redacted: false }));
                  assert.equal(auditReportCovers(reportOf([...verified.values(), ...markers]), activeAudit()), true);
                  assert.equal(auditReportCovers(reportOf([...verified.values(), ...markers.slice(1)]), activeAudit()), false);
                  assert.equal(auditReportCovers(reportOf([...verified.values(), ...markers.slice(1), { ...markers[0], evidenceIds: ['forged'] }]), activeAudit()), false);
                  assert.deepEqual(service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-execution-recorded'), originalReceipts);
                  return;
                }
                unwrap(await service.decideBlockedScopeChange(ref, { ...fresh.replyRequest!, kind: 'reply', text: '请核对剩余证据。', provenance: { source: 'customer' } }, current));
                const notice = service.lookup(ref)!.blockedRouting!.reply!;
                assert.equal(notice.recoveryDispositionKey, fresh.revisionLimitExhausted?.key);
                assert.match(notice.deliveryText, /禁止运行命令、重跑测试/);
                assert.equal(unwrap(service.claimEffect(ref, blockedReplyEffect(notice))).execute, true);
                const check = new DurableLedger(dataDir);
                try { assert.equal(check.instance(ref.instanceId)?.graph?.documentRevisions?.length, 16); } finally { check.close(); }
                return;
              }
              const revision = unwrap(await service.requestDocumentRevision(ref, { path: standard.path, reason: '独立核对原验收项的可执行证据来源。',
                source: { roleId: parent.roleId, originId: 'approved-revision-request-turn', parentTaskId: parent.taskId } }, current));
              assert.equal(revision.roleId, 'verifier');
              assert.equal(revision.status, 'pending');
              assert.equal(await readFile(join(project, standard.path), 'utf8'), criteriaText);
              const firstTurn = 'verifier-original-format-turn';
              const firstKey = 'model:' + revision.task.taskId;
              const first = unwrap(service.claimEffect(ref, { ...address, key: firstKey, kind: 'model-send', task: revision.task,
                expected: { roleId: revision.roleId, runtime: 'claude' } }));
              const originalInputDigest = digest('original generic delivery with authenticated context');
              const retry = { ...address, key: 'model:revision-format-retry:' + revision.id, kind: 'model-send' as const, task: revision.task,
                expected: { roleId: revision.roleId, runtime: 'claude', revisionFormatRetryOf: firstTurn, inputDigest: originalInputDigest } };
              assert.equal(service.claimEffect(ref, retry).ok, false, 'an unacknowledged original cannot authorize a second delivery');
              const amended = criteriaText.replace(/, command: \[[^\]\r\n]+\]/g, '').replace('\n---\n', '\n'
                + ['AC-1', 'AC-2'].map(id => '  - {id: ' + id + ', stage: A11, capability: module-inspection, '
                  + 'evidence: [file], workItemId: worker, behavior: Inspect current file, source: candidate-file}\n').join('') + '---\n');
              const sentinel = 'private-candidate-path-must-not-be-echoed';
              const malformed = amended.replaceAll('source: candidate-file}', 'source: candidate-file, paths: [' + sentinel + ']}');
              const submit = (content: string, originId: string, selected = true) => service.submitDocumentRevision(ref, { revisionId: revision.id, content,
                source: { roleId: revision.roleId, originId, parentTaskId: revision.task.taskId } }, () => selected);
              assert.equal((await submit(malformed, firstTurn)).ok, false, 'the original send has no observed turn yet');
              unwrap(service.settleEffect(ref, { key: first.key, token: first.token, outcome: 'succeeded', evidence: 'Original verifier opening ack.',
                result: { turnId: firstTurn } }));
              const wrong = await submit(malformed, firstTurn);
              assert.ok(!wrong.ok);
              assert.equal(wrong.code, 'document-revision-candidate-evidence');
              assert.match(wrong.message, /AC-1 A11 含不适用的 paths/);
              assert.match(wrong.message, /AC-2 A11 含不适用的 paths/);
              assert.match(wrong.message, /workItemId/);
              assert.ok(!wrong.message.includes(sentinel));
              assert.equal(service.lookup(ref)?.documentRevision?.candidate, undefined);
              assert.equal(service.claimEffect(ref, { ...retry, expected: { ...retry.expected, revisionFormatRetryOf: 'stale-turn' } }).ok, false);
              assert.equal(service.claimEffect(ref, { ...retry, expected: { ...retry.expected, runtime: 'codex' } }).ok, false);
              assert.equal((await submit(amended, 'unknown-turn')).ok, false);
              assert.equal(service.failDocumentRevision(ref, { revisionId: revision.id, reason: 'Previous verifier stopped.', turnId: firstTurn }).ok,
                false, 'the completed original remains available for the one correctly bound correction');
              const closedKey = 'document-revision:' + revision.id + ':blocked';
              if (closedRevision) {
                const history = new DurableLedger(dataDir);
                try {
                  const value = history.instance(ref.instanceId)!;
                  const old = value.graph!.documentRevisions!.find(item => item.id === revision.id)!;
                  old.status = 'blocked';
                  old.blockedReason = '本人否决了候选。';
                  history.save(value);
                  const fact = { ...address, key: closedKey, kind: 'document-revision' as const, source: 'host' as const,
                    revisionId: revision.id, state: 'blocked' as const };
                  history.saveFact(ref.instanceId, storedFact(fact, { key: closedKey, state: 'consumed' }));
                  assert.equal(service.claimEffect(ref, retry).ok, false, 'an unrelated blocked revision stays blocked');
                  old.blockedReason = '修订回合已经结束，尚未通过专用入口提交候选。';
                  history.save(value);
                  history.saveFact(ref.instanceId, storedFact(fact, { key: closedKey, state: 'ignored' }));
                  assert.equal(service.claimEffect(ref, retry).ok, false, 'the real old failure requires its consumed host fact');
                  history.saveFact(ref.instanceId, storedFact(fact, { key: closedKey, state: 'consumed' }));
                } finally { history.close(); }
                assert.equal((await submit(amended, firstTurn)).ok, false, 'the stopped source cannot alter the old blocked revision');
              }
              const second = unwrap(service.claimEffect(ref, retry));
              assert.equal(second.execute, true);
              assert.equal(unwrap(service.claimEffect(ref, retry)).execute, false);
              assert.equal(service.settleEffect(ref, { key: second.key, token: second.token, outcome: 'succeeded',
                evidence: 'A duplicate old turn is not an actual new delivery.', result: { turnId: firstTurn } }).ok, false);
              const fixedTurn = 'verifier-format-only-turn';
              unwrap(service.settleEffect(ref, { key: second.key, token: second.token, outcome: 'succeeded',
                evidence: 'Verified new original-verifier format turn.', result: { turnId: fixedTurn } }));
              assert.equal((await submit(amended, firstTurn)).ok, false, 'the new settled delivery retires the old submit route');
              assert.equal((await submit(amended, fixedTurn, false)).ok, false, 'obsolete window/turn cannot change the draft');
              assert.equal((await submit(malformed, fixedTurn)).ok, false);
              if (lengthRevision) {
                const executions = () => service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-execution-recorded');
                const originalExecutions = executions();
                assert.ok(originalExecutions.length > 0);
                const duty = '若取证方取得核心属主当期回执 ID，应在 receipts.json 引用并补核。';
                const behaviors = ['Exit with stdin open, at least 12 and not aborted。' + duty,
                  'Check CLI without stale output; see docs/evidence/collector.yml.', 'Check core at ≥5%'];
                const actualLengths = [414, 303, 317];
                const before = behaviors.map((behavior, index) => behavior.replace(/\.$/, '。').padEnd(actualLengths[index]!, '字'));
                const tooLong = amended.replace('behavior: Exit with stdin open', 'behavior: ' + JSON.stringify(before[0]))
                  .replace('behavior: Check CLI', 'behavior: ' + JSON.stringify(before[1]))
                  .replace(/^  - \{id: AC-2, stage: A12b, capability: module-shell, evidence: \[command-receipt\], source: task-command, behavior: Check core\}$/m,
                    '  - id: AC-2\n    stage: A12b\n    capability: module-shell\n    evidence: [command-receipt]\n'
                    + '    behavior: |-\n      ' + before[2] + '\n    source: task-command');
                const archived = new DurableLedger(dataDir);
                try {
                  const value = archived.instance(ref.instanceId)!;
                  const old = value.graph!.documentRevisions!.find(item => item.id === revision.id)!;
                  old.status = 'blocked';
                  archived.save(value);
                } finally { archived.close(); }
                const saved = { revisionId: revision.id, content: tooLong,
                  source: { roleId: revision.roleId, originId: fixedTurn, parentTaskId: revision.task.taskId } };
                const rejection = { nativeSessionId: 'real-session-id', toolUseId: 'actual-tool-id', runtime: 'claude' as const,
                  rejectionText: 'submit_document_revision：document-revision-candidate-evidence · 独立审计项须明确实际行为、允许的来源及需核对的交付文件。',
                  deliveryInputDigest: originalInputDigest };
                assert.equal((await service.submitDocumentRevision(ref, saved, current, { ...rejection, deliveryInputDigest: digest('wrong') })).ok, false);
                assert.equal((await service.submitDocumentRevision(ref, { ...saved, content: malformed }, current, rejection)).ok, false);
                const remembered = unwrap(await service.submitDocumentRevision(ref, saved, current, rejection));
                const proof = remembered.behaviorLengthRepair!;
                assert.deepEqual(proof.diagnostics.map(row => [row.requirementId, row.index, row.actualLength, row.limit]),
                  [['AC-1', 1, 414, 256], ['AC-2', 2, 303, 256], ['AC-2', 3, 317, 256]]);
                assert.equal(remembered.candidate, undefined);
                assert.equal(unwrap(await service.submitDocumentRevision(ref, saved, current, rejection)).behaviorLengthRepair?.key, proof.key);
                const effect = { ...retry, key: 'model:revision-behavior-length-retry:' + revision.id,
                  expected: { roleId: revision.roleId, runtime: 'claude', revisionBehaviorLengthRepairKey: proof.key } };
                assert.equal(service.claimEffect(ref, { ...effect, expected: { ...effect.expected, revisionBehaviorLengthRepairKey: 'old-proof' } }).ok, false);
                const repair = unwrap(service.claimEffect(ref, effect));
                assert.equal(repair.execute, true);
                assert.equal(unwrap(service.claimEffect(ref, effect)).execute, false);
                assert.equal(service.settleEffect(ref, { ...repair, outcome: 'succeeded', evidence: 'Cannot reuse the first delivery.',
                  result: { turnId: fixedTurn } }).ok, false);
                const lengthTurn = 'same-verifier-length-only-turn';
                unwrap(service.settleEffect(ref, { ...repair, outcome: 'succeeded', evidence: 'Actual distinct verifier length turn.',
                  result: { turnId: lengthTurn } }));
                const edits = (values: readonly string[]) => JSON.stringify({ behaviorEdits: values.map((behavior, index) => ({ index: index + 1, behavior })) });
                assert.equal((await submit(edits(behaviors), fixedTurn)).ok, false);
                assert.equal((await submit(edits(behaviors.slice(1)), lengthTurn)).ok, false);
                assert.equal((await submit(edits([behaviors[0]!.replace('12', '20'), ...behaviors.slice(1)]), lengthTurn)).ok, false);
                const lostDuty = await submit(edits([behaviors[0]!.replace(duty, 'See receipts.json.'), ...behaviors.slice(1)]), lengthTurn);
                assert.ok(!lostDuty.ok);
                assert.equal(lostDuty.code, 'document-revision-behavior-length-drift');
                assert.match(lostDuty.message, /第 1 条 AC-1 A12b behavior .*保留条件义务「若取证方取得核心属主当期回执 ID，应在 receipts\.json 引用并补核」/);
                assert.doesNotMatch(lostDuty.message, /文件引用/);
                const lostFile = await submit(edits([behaviors[0]!, behaviors[1]!.replace('collector.yml', 'collector.yml.bak'), behaviors[2]!]), lengthTurn);
                assert.ok(!lostFile.ok);
                assert.match(lostFile.message, /第 2 条 AC-2 A12b behavior .*保留文件引用「docs\/evidence\/collector\.yml」/);
                assert.match(lostFile.message, /移除新增文件引用「docs\/evidence\/collector\.yml\.bak」/);
                const edited = unwrap(await submit(edits(behaviors), lengthTurn));
                assert.equal(edited.status, 'awaiting-approval');
                assert.equal(edited.blockedReason, undefined);
                const preview = unwrap(await service.readDocumentRevisionReview(ref, revision.id));
                assert.deepEqual(preview.behaviorLengthChanges, behaviors.map((after, index) => ({ stage: 'A12b', requirementId: index === 0 ? 'AC-1' : 'AC-2',
                  index: index + 1, before: before[index], after })));
                assert.equal(preview.candidateContent, tooLong.replaceAll('version: 1', 'version: 2')
                  .replace(JSON.stringify(before[0]), JSON.stringify(behaviors[0])).replace(JSON.stringify(before[1]), JSON.stringify(behaviors[1]))
                  .replace('|-\n      ' + before[2], JSON.stringify(behaviors[2])));
                assert.deepEqual(unwrap(await submit(edits(behaviors), lengthTurn)), edited);
                assert.equal((await service.resumeDocumentRevision(ref)).ok, false);
                assert.equal(await readFile(join(project, standard.path), 'utf8'), criteriaText);
                assert.deepEqual(executions(), originalExecutions, 'revision preserves the original test receipts and runs no new tests');
                const legacy = new DurableLedger(dataDir);
                const installLegacyCandidate = (approved: boolean) => {
                  const value = legacy.instance(ref.instanceId)!;
                  const old = value.graph!.documentRevisions!.find(item => item.id === revision.id)!;
                  const bytes = Buffer.from(preview.candidateContent.replace(duty, '另见 receipts.json。'));
                  const sha256 = digest(bytes);
                  legacy.saveEvidence(ref.instanceId, sha256, bytes);
                  old.candidate = { ...old.candidate!, sha256 };
                  old.updates = [{ original: old.original!, candidate: old.candidate }];
                  old.reviewDigest = digest(stableJson([ref, old.id, old.origin, old.basis, old.updates]));
                  if (approved) {
                    old.status = 'ready';
                    old.approval = { requestId: `document-revision:${old.id}:${old.reviewDigest}`, generation: old.origin.attempt,
                      digest: old.reviewDigest, decision: 'approve', at: new Date().toISOString(), provenance: { source: 'customer' } };
                  }
                  legacy.save(value);
                };
                try {
                  installLegacyCandidate(false);
                  const invalidPreview = await service.readDocumentRevisionReview(ref, revision.id);
                  assert.ok(!invalidPreview.ok);
                  assert.match(invalidPreview.message, /保留条件义务/);
                  installLegacyCandidate(true);
                  const invalidPublication = unwrap(await service.resumeDocumentRevision(ref));
                  assert.equal(invalidPublication.status, 'blocked');
                  assert.match(invalidPublication.blockedReason ?? '', /保留条件义务/);
                  await assert.rejects(readFile(join(project, edited.candidate!.path)), { code: 'ENOENT' });
                  assert.deepEqual(executions(), originalExecutions);
                } finally { legacy.close(); }
                return;
              }
              const submitted = unwrap(await submit(amended, fixedTurn));
              assert.equal(submitted.status, 'awaiting-approval');
              assert.equal(submitted.blockedReason, undefined);
              if (closedRevision) assert.equal(service.listFacts(ref).find(row => row.fact.key === closedKey)?.receipt.state, 'consumed');
              assert.deepEqual(unwrap(await submit(amended, fixedTurn)), submitted);
              assert.equal(unwrap(service.claimEffect(ref, retry)).execute, false);
              assert.equal((await service.resumeDocumentRevision(ref)).ok, false, 'a verified format repair is still pending the original approval');
              assert.equal(await readFile(join(project, standard.path), 'utf8'), criteriaText);
              if (withdrawal) {
                const review = unwrap(await service.readDocumentRevisionReview(ref, revision.id));
                assert.deepEqual(review.withdrawDraft, { candidateSha256: submitted.candidate!.sha256, standardSha256: standard.sha256 });
                const { requestId, digest: reviewDigest, generation } = review;
                const input = { ...review.withdrawDraft!, revisionId: revision.id, requestId, digest: reviewDigest, generation, authority: 'customer' as const };
                const executions = () => service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-execution-recorded');
                const originals = executions();
                const oldDecision = service.listFacts(ref).find(row => row.fact.key === 'blocked-scope-decided:' + decision.requestId);
                const oldDraft = service.getEvidence(ref, submitted.candidate!);
                assert.equal((await service.withdrawDocumentRevision(ref, input, () => false)).ok, false);
                assert.equal((await service.withdrawDocumentRevision(ref, { ...input, candidateSha256: digest('wrong draft') }, current)).ok, false);
                assert.equal((await service.withdrawDocumentRevision(ref, { ...input, generation: generation + 1 }, current)).ok, false);
                assert.equal((await service.withdrawDocumentRevision(ref, { ...input, authority: 'delegated-chief' as 'customer' }, current)).ok, false);
                const [admitted, replay] = await Promise.all([service.withdrawDocumentRevision(ref, input, current), service.withdrawDocumentRevision(ref, input, current)]);
                assert.equal(unwrap(admitted).status, 'withdrawing');
                assert.deepEqual(unwrap(replay), unwrap(admitted));
                const withdrawnKey = 'document-revision:' + revision.id;
                const receipt = (suffix: string) => service.listFacts(ref).find(row => row.fact.key === withdrawnKey + ':' + suffix)?.receipt.state;
                assert.equal(receipt('withdrawing'), 'pending');
                assert.equal(service.lookup(ref)?.evidenceCollectionReverification, undefined);
                assert.equal((await service.decideDocumentRevision(ref, { ...input, decision: 'approve' }, current)).ok, false);
                assert.equal((await submit(amended + '\nUnauthorised change', fixedTurn)).ok, false);
                service.close();
                service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
                const execution = service.engineInputs().find(row => row.ref.instanceId === ref.instanceId)!;
                const activity = { ref, ...address, entry: revision.origin.entry, turn: 101,
                  executionId: execution.executionId, recoveryKey: execution.recovery?.key };
                assert.equal(service.lookup(ref)?.documentRevision?.status, 'withdrawing');
                assert.throws(() => service.apply({ ...activity, executionId: ref.instanceId, recoveryKey: undefined }), /引擎执行已退休/);
                await writeFile(join(project, standard.path), criteriaText + '\nDrift after customer authorization.');
                const wrongBasis = await service.prepareDocumentRevisionWithdrawal(activity);
                assert.deepEqual(service.apply(activity, wrongBasis), { entry: activity.entry });
                assert.equal(receipt('withdrawing'), 'pending');
                assert.match(service.lookup(ref)?.documentRevision?.blockedReason ?? '', /漂移/);
                await writeFile(join(project, standard.path), criteriaText);
                const next = { ...activity, turn: activity.turn + 1 };
                assert.deepEqual(service.apply(next, await service.prepareDocumentRevisionWithdrawal(next)), { entry: activity.entry });
                assert.equal(service.lookup(ref)?.documentRevision?.status, 'withdrawn');
                assert.equal(receipt('withdrawing'), 'consumed');
                assert.equal(receipt('withdrawn'), 'consumed');
                assert.equal(service.lookup(ref)?.blockedRouting?.retiredRevisionId, revision.id);
                assert.equal(unwrap(await service.withdrawDocumentRevision(ref, input, current)).status, 'withdrawn');
                assert.equal(service.lookup(ref)?.evidenceAudit?.basis.standard.sha256, standard.sha256);
                assert.deepEqual(service.listFacts(ref).find(row => row.fact.key === oldDecision?.fact.key), oldDecision);
                assert.deepEqual(service.getEvidence(ref, submitted.candidate!), oldDraft);
                assert.deepEqual(executions(), originals);
                assert.equal(await readFile(join(project, standard.path), 'utf8'), criteriaText);
                await assert.rejects(readFile(join(project, submitted.candidate!.path)), { code: 'ENOENT' });
                assert.equal((await service.resumeBlockedScopeChange(ref, decision.requestId, undefined, current)).ok, false);
                return;
              }
              if (correctionReturn) {
                const executions = () => service.listCapabilityEvents(ref).filter(row => row.event.input.kind === 'evidence-execution-recorded');
                const originalExecutions = executions();
                const oldReview = unwrap(await service.readDocumentRevisionReview(ref, revision.id));
                assert.equal(oldReview.returnForCorrection?.candidateSha256, submitted.candidate?.sha256);
                const clause = 'If the owner provides the original receipt, it must be copied into receipts.json';
                const request = { revisionId: revision.id, requestId: oldReview.requestId, generation: oldReview.generation, digest: oldReview.digest,
                  candidateSha256: submitted.candidate!.sha256, index: 1, requirementId: 'AC-1', clause,
                  reason: 'The draft adds other material.\nPreserve the signed rows and restore the source requirement.' };
                assert.equal((await service.returnDocumentRevisionForCorrection(ref, request, () => false)).ok, false);
                assert.equal((await service.returnDocumentRevisionForCorrection(ref, { ...request, index: 2 }, current)).ok, false);
                assert.equal((await service.returnDocumentRevisionForCorrection(ref, { ...request, candidateSha256: digest('foreign candidate') }, current)).ok, false);
                const [returned, duplicate] = await Promise.all([service.returnDocumentRevisionForCorrection(ref, request, current),
                  service.returnDocumentRevisionForCorrection(ref, request, current)]);
                const pending = unwrap(returned);
                assert.deepEqual(unwrap(duplicate), pending);
                const correction = pending.correction!;
                assert.equal(pending.status, 'pending');
                assert.equal(pending.candidate, undefined);
                assert.equal(correction.originalTurnId, fixedTurn);
                assert.equal(correction.originalBehavior, 'Exit with stdin open');
                assert.equal(service.getEvidence(ref, correction.retiredCandidate), oldReview.candidateContent);
                assert.equal((await service.decideDocumentRevision(ref, { ...request, decision: 'approve', authority: 'customer' }, current)).ok, false);
                assert.equal((await submit(amended, fixedTurn)).ok, false);
                service.close();
                service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
                assert.deepEqual(service.lookup(ref)?.documentRevision?.correction, correction);
                assert.equal((await service.verifyDocumentRevisionCorrection(ref, revision.id, correction.key)).ok, true);
                const delivery = { ...retry, key: DOCUMENT_REVISION_CORRECTION_MODEL_PREFIX + correction.key,
                  expected: { roleId: revision.roleId, runtime: 'claude', revisionCorrectionKey: correction.key } };
                assert.equal(service.claimEffect(ref, { ...delivery, expected: { ...delivery.expected, runtime: 'codex' } }).ok, false);
                const correctionSend = unwrap(service.claimEffect(ref, delivery));
                assert.equal(correctionSend.execute, true);
                assert.equal(unwrap(service.claimEffect(ref, delivery)).execute, false);
                const settlement = { key: correctionSend.key, token: correctionSend.token, outcome: 'succeeded' as const, evidence: 'Actual new verifier delivery.' };
                assert.equal(service.settleEffect(ref, { ...settlement, result: { turnId: fixedTurn } }).ok, false);
                const correctionTurn = 'same-verifier-authorized-correction';
                unwrap(service.settleEffect(ref, { ...settlement, result: { turnId: correctionTurn } }));
                const edit = (behavior: string, index = 1) => JSON.stringify({ behaviorEdits: [{ index, behavior }] });
                assert.equal((await submit(amended, correctionTurn)).ok, false);
                assert.equal((await submit(edit('Exit with stdin open.', 2), correctionTurn)).ok, false);
                assert.equal((await submit(edit('Exit with stdin open. Read receipts.json.'), correctionTurn)).ok, false);
                assert.equal((await submit(edit('Exit with stdin open. ' + clause.replace('receipts.json', 'arbitrary.json')), correctionTurn)).ok, false);
                const candidateBehavior = 'Exit with stdin open. ' + clause + '.';
                const corrected = unwrap(await submit(edit(candidateBehavior), correctionTurn));
                const correctedReview = unwrap(await service.readDocumentRevisionReview(ref, revision.id));
                assert.equal(correctedReview.returnForCorrection, undefined);
                assert.equal(correctedReview.generation, oldReview.generation + 1);
                assert.notEqual(correctedReview.digest, oldReview.digest);
                assert.equal(correctedReview.correction?.candidateBehavior, candidateBehavior);
                assert.equal(correctedReview.candidateContent, criteriaText.replace('version: 1', 'version: 2')
                  .replace('behavior: Exit with stdin open', 'behavior: ' + JSON.stringify(candidateBehavior)));
                assert.equal((await service.resumeDocumentRevision(ref)).ok, false);
                assert.equal((await service.returnDocumentRevisionForCorrection(ref, request, current)).ok, false);
                assert.deepEqual(executions(), originalExecutions);
                assert.equal(corrected.status, 'awaiting-approval');
                const approvals = service.listFacts(ref).flatMap(row => row.fact.kind === 'document-revision' && row.fact.revisionId === revision.id
                  && row.fact.state === 'awaiting-approval' ? [row.fact] : []);
                assert.equal(approvals.length, 2, 'old and new candidate each retain independent facts');
                assert.deepEqual(approvals[1]?.correctionReview?.candidate, corrected.candidate);
                await assert.rejects(readFile(join(project, corrected.candidate!.path)), { code: 'ENOENT' });
                const approved = unwrap(await service.decideDocumentRevision(ref, { revisionId: revision.id, requestId: correctedReview.requestId,
                  digest: correctedReview.digest, generation: correctedReview.generation, decision: 'approve', authority: 'customer' }, current));
                assert.equal(approved.status, 'ready');
                assert.equal(unwrap(await service.resumeDocumentRevision(ref)).status, 'resumed');
                assert.equal(await readFile(join(project, corrected.candidate!.path), 'utf8'), correctedReview.candidateContent);
                assert.equal(await readFile(join(project, standard.path), 'utf8'), criteriaText);
                assert.equal((await service.returnDocumentRevisionForCorrection(ref, request, current)).ok, false);
                assert.deepEqual(executions(), originalExecutions);
              }
            }
            return;
          }
          assert.deepEqual(after?.missing, []);
          assert.deepEqual(after?.records.map(record => [record.requirementId, record.sourceId, record.commandReceipt?.argv]),
            [['AC-1', fresh.key, argv], ['AC-2', sourceId, argv], ['AC-2', secondId, secondArgv]]);
          if (repairingHandback) {
            assert.equal(after?.records[0]?.collectionHandback?.key, handbackKey);
            assert.equal(after?.records[0]?.collectionHandback?.originalTurnId, turnId);
            assert.equal(after?.records[0]?.collectionHandback?.reportTurnId, usedTurn);
            assert.equal(service.listEffects(ref, 'model-send').filter(effect => effect.intent.expected?.evidenceHandbackKey === handbackKey).length, 1);
            assert.equal(service.listFacts(ref).filter(row => row.fact.kind === 'capability-event'
              && row.fact.event.input.kind === 'evidence-execution-recorded' && row.fact.event.input.task.taskId === order.task.taskId).length, 1);
            unwrap(await service.closeEvidenceCollection(ref, { parentTask: parent.task, task: order.task, originId,
              reportKey: 'report:' + collectorReport.reportId, outcome: 'accepted' }, current));
            assert.equal(service.lookup(ref)?.evidenceAudit?.state, 'ready');
          }
        }
      }
      if (scenario === 'scope-revision') {
        assert.deepEqual(recovering.assessmentDisposition?.scopeRevision, { requirementIds: ['AC-1'], paths: [file] });
        assert.equal(recovering.blockedRouting, undefined, 'waits for the actual A11 parent');
        unwrap(await service.prepareWorkflowDispatch(ref));
        const scope = unwrap(await service.prepareWorkflowDispatch(ref)).blockedRouting!;
        assert.deepEqual(scope.evidenceCompromise, recovering.assessmentDisposition?.scopeRevision);
        assert.equal(scope.origin.task.roleId, 'convener');
        assert.equal(scope.origin.task.stage, 'A11');
        assert.ok(scope.options.some(option => option.id === 'compromise'));
        const choice = { ...scope.binding, option: 'compromise' as const, provenance: { source: 'customer' as const } };
        unwrap(await service.decideBlockedScopeChange(ref, choice, current));
        assert.equal(service.lookup(ref)?.blockedRouting?.decision?.provenance.source, 'customer');
        assert.equal((await service.resumeBlockedScopeChange(ref, scope.binding.requestId, undefined, current)).ok, false,
          'the change choice alone does not revise the signed standard');
      }
    } else {
      assert.deepEqual(service.apply({ ...address, turn: 1 }), { entry: 14 });
      assert.equal(service.lookup(ref)?.status, 'waiting');
      const scope = service.lookup(ref)?.blockedRouting;
      if (scenario === 'scope') {
        assert.ok(scope);
        assert.deepEqual(scope.options.map(option => option.id), ['wait', 'stop']);
        const choice = { ...scope.binding, option: 'wait' as const, provenance: { ...scope.binding,
          source: 'delegated-chief' as const, delegationRevision: 1, reason: 'Retain original approved requirements.' } };
        assert.equal((await service.decideBlockedScopeChange(ref, { ...choice, digest: '0'.repeat(64) }, current)).ok, false);
        unwrap(await service.decideBlockedScopeChange(ref, choice, current));
        assert.equal(service.lookup(ref)?.blockedRouting?.decision?.provenance.source, 'delegated-chief');
      } else assert.equal(scope, undefined);
    }
    assert.equal(service.lookup(ref)?.delivery, undefined);
  });
}

for (const routeOnly of [false, true]) test(routeOnly ? 'A11 carries only the exact consumed route predecessor into the successor registration'
  : 'A11 separates the exact approved file repair from reusable and unauthorized candidate paths', async t => {
  const { project, dataDir, cleanup } = await fixture(t);
  let service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  cleanup.push(() => service.close());
  const ref = await approve(service, project, 'path-a', 'preset', 'Deliver the signed files.', 'Use the current proposal.');
  const stepId = 'implement', attempt = 1, entry = 12, flowId = 'game';
  const branch = 'ans/task/' + ref.instanceId;
  git(project, 'switch', '-c', branch);
  const baselineOid = git(project, 'rev-parse', 'HEAD');
  const known = 'src/main.js', missing = 'src/evidence.md', unauthorized = 'docs/verification/game/index.md';
  const preserved = 'src/preserved.js';
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(join(project, known), 'export const ready = true;\n');
  if (routeOnly) await writeFile(join(project, preserved), 'export const existing = true;\n');
  git(project, 'add', known, ...(routeOnly ? [preserved] : []));
  git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Existing accepted work');
  const candidateOid = git(project, 'rev-parse', 'HEAD');
  const criteria = [missing, known, unauthorized, ...(routeOnly ? [preserved] : [])];
  const signedText = '---\nverificationRequirements:\n' + criteria.map((path, i) =>
    `  - {id: AC-${i + 1}, stage: A12b, capability: module-inspection, evidence: [file], source: candidate-file, behavior: 'Read file ${i + 1}', paths: [${path}]}\n`).join('')
    + '---\n```ans-criteria\nschema: ans-criteria/v1\nflowId: game\nversion: 1\nstatus: final\ncriteria:\n'
    + criteria.map((_, i) => `  - {id: AC-${i + 1}, priority: P0, title: Read file ${i + 1}}\n`).join('') + '```\n';
  const standard = { path: 'docs/quality/game-criteria-v1.md', sha256: digest(signedText) };
  await mkdir(join(project, 'docs/quality'), { recursive: true });
  await writeFile(join(project, standard.path), signedText);
  const task = (roleId: string, taskId: string, parentTaskId: string, stage: DurableTaskBinding['stage'] = 'A11'): DurableTaskBinding =>
    ({ stage, stageAttempt: attempt, executionAttempt: 1, roleId, taskId, parentTaskId });
  const parent = task('convener', 'a11-parent', ref.instanceId);
  const owner = task('worker', 'a11-original-owner', parent.taskId);
  const collector = task('acceptance-evidence-collector', 'a11-collector', parent.taskId);
  const verifier = task('verifier', 'standard-author', ref.instanceId, 'A12a');
  const address = { stepId, attempt, flowId };
  const originalArtifact = { requirementId: 'AC-4', path: preserved, source: 'candidate-file' as const };
  const dispatchKey = 'evidence-collection:' + collector.taskId;
  const report = unwrap(service.storeEvidence(ref, { report: { version: 1, reportId: 'collector-missing', status: 'blocked',
    origin: 'submitted-report', summary: { text: 'Some signed files are absent.' },
    evidence: routeOnly ? [{ text: JSON.stringify(originalArtifact) }] : [], at: '2026-11-28T00:00:00Z',
    taskId: collector.taskId, source: { roleId: collector.roleId, runtime: 'claude', turnId: 'collector-original-turn' } } }));
  service.close();
  const ledger = new DurableLedger(dataDir);
  try {
    ledger.transaction(() => {
      const value = ledger.instance(ref.instanceId)!;
      Object.assign(value, { ...address, entry, baseline: { branch, oid: baselineOid } });
      const graph = value.graph!;
      graph.flowId = flowId;
      graph.expectedRoles = graph.activatedRoles = [owner.roleId, collector.roleId];
      graph.approvedProposalRequestId = 'proposal';
      graph.writeSets = [{ roleId: owner.roleId, paths: ['src/'] }, { roleId: collector.roleId, paths: ['docs/verification/game/'] }];
      Object.assign(graph.proofs, { appointed: 'appointed', 'team-plan': 'accepted-team', 'standard-open': 'accepted-standard' });
      const basis = { candidateOid, branch, standard, approvalDigest: scopeGovernanceDigest(value), generation: 1 };
      const assign = (binding: DurableTaskBinding) => ({ ...address, task: binding, taskId: binding.taskId, roleId: binding.roleId,
        dispatch: { actor: 'application' as const, flowId, text: 'Original assignment' } });
      graph.tasks = [
        { ...assign(parent), capability: 'operations-implementation', state: 'pending' },
        { ...assign(owner), capability: 'operations-implementation', state: 'accepted', outcome: 'accepted', workItemId: owner.roleId,
          baseOid: baselineOid, commitOid: candidateOid, report: { key: 'owner-report', evidence: report }, modulePaths: ['src/'],
          workOrder: { schema: 'implementation-work-order/v1', task: owner, digest: digest('original scope'), workItemId: owner.roleId,
            paths: ['src/'], standard, capabilitiesDigest: digest('original capabilities'), requirements: [], deferredChecks: [] } },
        { ...assign(collector), capability: 'operations-implementation', state: 'reported', bindingKey: dispatchKey,
          report: { key: 'report:collector-missing', evidence: report }, evidenceWorkOrder: { basis, task: collector, parentTask: parent,
            writePaths: ['docs/verification/game/a11-collector/'], requirementIds: criteria.map((_, i) => 'AC-' + (i + 1)) } },
        { ...assign(verifier), stepId: 'open-standard', capability: 'independent-standard', state: 'accepted', outcome: 'accepted', baselineOid,
          documents: [standard], verificationCapabilities: { stage: 'A12a', status: DURABLE_EVIDENCE_AUDIT_CAPABILITIES.map(capability => ({ capability, status: 'available' })) } },
      ];
      const fact = (key: string, input: DurableCapabilityEvent['input'], atStep = stepId,
        source: DurableCapabilityEvent['source'] = { roleId: 'host', originId: ref.instanceId }) => {
        const event = { ...address, stepId: atStep, key, source, input };
        ledger.saveFact(ref.instanceId, storedFact({ ...address, stepId: atStep, kind: 'capability-event', source: 'host', key, event }, { key, state: 'consumed' }));
      };
      fact('accepted-team', { kind: 'baseline-verified', effectKey: 'baseline', branch, baselineOid, writeSets: graph.writeSets, documents: [standard] });
      fact('accepted-standard', { kind: 'task-closed', task: verifier, reportKey: 'signed', documents: [standard], outcome: 'accepted' }, 'open-standard');
      if (routeOnly) {
        fact(dispatchKey, { kind: 'evidence-collection-dispatched', workOrder: graph.tasks[2]!.evidenceWorkOrder! }, stepId,
          { roleId: parent.roleId, originId: 'slot-owner-turn', parentTaskId: parent.taskId });
        fact('report:collector-missing', { kind: 'task-report', task: collector, evidence: report }, stepId,
          { roleId: collector.roleId, originId: 'collector-original-turn', parentTaskId: collector.taskId });
        const model = 'model:' + collector.taskId;
        ledger.saveEffect(ref.instanceId, { intent: { ...address, key: model, kind: 'model-send', task: collector,
          expected: { roleId: collector.roleId, runtime: 'claude' } }, token: 'original-collector', state: 'succeeded',
          result: { key: model, token: 'original-collector', outcome: 'succeeded', evidence: 'Current fixture collector turn.', result: { turnId: 'collector-original-turn' } } });
      }
      for (const roleId of graph.expectedRoles) fact('activated:' + roleId, { kind: 'role-activated', roleId, documents: [], proposalRequestId: 'proposal' });
      ledger.saveEvidence(ref.instanceId, standard.sha256, Buffer.from(signedText));
      ledger.saveEffect(ref.instanceId, { intent: { ...address, key: 'owner-commit', kind: 'task-commit', task: owner, expected: { branch, paths: [known] } },
        token: 'proof', state: 'succeeded', result: { key: 'owner-commit', token: 'proof', outcome: 'succeeded', evidence: 'Actual test Git commit.', result: { oid: candidateOid } } });
      ledger.save(value);
    });
  } finally { ledger.close(); }
  service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  const turn = (binding: DurableTaskBinding, stageAttempt: number, turnId: string) => {
    const send = unwrap(service.claimEffect(ref, { stepId, attempt: stageAttempt, kind: 'model-send', key: 'model:' + binding.taskId, task: binding,
      expected: { roleId: binding.roleId, runtime: 'claude' } }));
    unwrap(service.settleEffect(ref, { key: send.key, token: send.token, outcome: 'succeeded', evidence: 'Current operator turn.', result: { turnId } }));
  };
  turn(parent, attempt, 'slot-owner-turn');
  const original = routeOnly ? unwrap(await service.recordEvidenceCollection(ref, { task: collector, generation: 1, artifacts: [originalArtifact] }, current)) : undefined;
  const initial = service.lookup(ref)!.evidenceAudit!;
  unwrap(await service.recordEvidenceBlocker(ref, { parentTask: parent, originId: 'slot-owner-turn', generation: initial.basis.generation, reason: 'Mixed evidence.' }, current));
  const scope = service.lookup(ref)!.blockedRouting!;
  assert.deepEqual(scope.evidenceRework?.ownerTask, owner);
  assert.deepEqual(scope.evidenceRework?.paths, [missing]);
  assert.deepEqual(scope.evidenceRoute?.artifacts, [{ requirementId: 'AC-2', path: known, source: 'candidate-file' }]);
  assert.equal(scope.evidenceCompromise?.reviewOnly, true);
  assert.match(scope.evidenceCompromise?.reasons?.find(row => row.requirementId === 'AC-3')?.reason ?? '', /不在现有获批候选写域/);
  assert.ok(!scope.options.some(option => option.id === 'wait'));
  if (routeOnly) {
    const chosen = { ...scope.binding, option: 'route' as const, provenance: { source: 'customer' as const } };
    assert.equal((await service.decideBlockedScopeChange(ref, { ...chosen, digest: digest('wrong scope') }, current)).ok, false);
    unwrap(await service.decideBlockedScopeChange(ref, chosen, current));
    await writeFile(join(project, known), 'stray direct modification\n');
    assert.equal((await service.resumeBlockedScopeChange(ref, chosen.requestId, undefined, current)).ok, false);
    await writeFile(join(project, known), 'export const ready = true;\n');
    unwrap(await service.resumeBlockedScopeChange(ref, chosen.requestId, undefined, current));
    assert.equal(service.lookup(ref)?.evidenceAudit?.route, undefined, 'a pending route never opens its successor');
    assert.deepEqual(service.apply({ ...address, ref, entry, turn: 3 }), { entry });
    const active = () => service.lookup(ref)!.evidenceAudit!;
    assert.equal(active().route?.requestId, chosen.requestId);
    for (const key of [dispatchKey, original!.key, 'blocked-scope-decided:' + chosen.requestId, 'blocked-scope-resumed:' + chosen.requestId]) {
      assert.equal(service.listFacts(ref).find(row => row.fact.key === key)?.receipt.state, 'consumed', key);
    }
    assert.deepEqual(active().records, initial.records);
    const history = new DurableLedger(dataDir);
    try {
      const prior = history.fact(ref.instanceId, original!.key)!;
      assert.equal(prior.receipt.state, 'consumed');
      assert.ok(prior.fact.kind === 'capability-event' && prior.fact.event.input.kind === 'evidence-collection-recorded');
      const event = prior.fact.event;
      const saved = prior.fact.event.input;
      for (const basis of [{ ...saved.basis, candidateOid: baselineOid }, { ...saved.basis, branch: 'other-branch' },
        { ...saved.basis, approvalDigest: digest('other approval') }, { ...saved.basis, standard: { ...standard, sha256: digest('other standard') } }]) {
        history.saveFact(ref.instanceId, storedFact({ ...prior.fact, event: { ...event, input: { ...saved, basis } } }, prior.receipt));
        assert.deepEqual(active().records, []);
      }
      history.saveFact(ref.instanceId, { ...prior, receipt: { ...prior.receipt, state: 'pending' } });
      assert.deepEqual(active().records, []);
      history.saveFact(ref.instanceId, prior);
    } finally { history.close(); }
    service.close();
    service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
    const routeTurn = 'direct-approved-route-turn';
    const key = 'model:evidence-route:' + chosen.requestId;
    const routeModel = unwrap(service.claimEffect(ref, { ...address, task: parent, kind: 'model-send', key, expected: { roleId: parent.roleId, runtime: 'claude' } }));
    unwrap(service.settleEffect(ref, { ...routeModel, outcome: 'succeeded', result: { turnId: routeTurn }, evidence: 'Observed parent route turn.' }));
    unwrap(await service.dispatchEvidenceCollection(ref, { parentTask: parent, roleId: collector.roleId, originId: routeTurn, requestId: 'follow-route' }, current));
    assert.deepEqual(active().records, initial.records, 'the new pending task retains original identities');
    const successor = active().collector!;
    const successorTurn = 'routed-collector-turn';
    turn(successor, attempt, successorTurn);
    const added = { requirementId: 'AC-2', path: known, source: 'candidate-file' as const };
    const successorReport = unwrap(service.storeEvidence(ref, { report: { version: 1, reportId: 'routed', status: 'blocked', origin: 'submitted-report',
      summary: { text: 'Formal report from the approved replacement collector.' }, taskId: successor.taskId, at: new Date().toISOString(),
      source: { roleId: successor.roleId, runtime: 'claude', turnId: successorTurn }, evidence: [added, originalArtifact].map(row => ({ text: JSON.stringify(row) })) } }));
    unwrap(await service.submitCapability(ref, { ...address, key: 'report:routed', source: { roleId: successor.roleId, parentTaskId: successor.taskId, originId: successorTurn },
      input: { kind: 'task-report', task: successor, evidence: successorReport } }, current));
    const register = { task: successor, generation: active().basis.generation, artifacts: [added, added] };
    assert.equal((await service.recordEvidenceCollection(ref, { ...register, artifacts: [added, originalArtifact] }, current)).ok, false,
      'a formally reported item outside this route cannot be newly admitted');
    const recorded = unwrap(await service.recordEvidenceCollection(ref, register, current));
    assert.deepEqual(unwrap(await service.recordEvidenceCollection(ref, register, current)), recorded);
    assert.deepEqual(active().records.filter(row => row.requirementId === 'AC-4'), initial.records);
    assert.deepEqual(active().records.map(row => row.requirementId).sort(), ['AC-2', 'AC-4']);
    assert.deepEqual(active().missing.map(row => row.requirementId), ['AC-1', 'AC-3']);
    const residual = unwrap(await service.recordEvidenceBlocker(ref, { parentTask: parent, originId: routeTurn,
      generation: active().basis.generation, reason: 'The remaining signed files are still missing.' }, current));
    const nextScope = service.lookup(ref)!.blockedRouting!;
    assert.notEqual(nextScope.binding.requestId, chosen.requestId);
    assert.equal(nextScope.evidenceRoute, undefined);
    const status = (key: string) => service.listFacts(ref).find(row => row.fact.key === key)?.receipt.state;
    const successorDispatch = 'evidence-collection:' + successor.taskId;
    assert.equal(status(successorDispatch), 'pending');
    assert.equal(status(recorded.key), 'pending');
    assert.deepEqual(service.apply({ ...address, ref, entry, turn: 4 }), { entry });
    assert.equal(status(successorDispatch), 'consumed');
    assert.equal(status(recorded.key), 'consumed');
    assert.equal(status(residual.key), 'pending');
    assert.deepEqual(service.lookup(ref)?.blockedRouting?.binding, nextScope.binding);
    return;
  }
  const decision = { ...scope.binding, option: 'rework' as const, provenance: { source: 'customer' as const } };
  assert.equal((await service.resumeBlockedScopeChange(ref, decision.requestId, undefined, current)).ok, false);
  unwrap(await service.decideBlockedScopeChange(ref, decision, current));
  unwrap(await service.resumeBlockedScopeChange(ref, decision.requestId, undefined, current));
  assert.equal(service.apply({ ...address, ref, entry, turn: 0 }).next, stepId);
  const next = unwrap(await service.prepareWorkflowDispatch(ref));
  assert.equal(next.attempt, attempt + 1);
  assert.deepEqual(next.implementationItems, [{ id: owner.roleId, roleId: owner.roleId, paths: [missing] }]);
  const followupParent = next.pendingTasks!.find(row => row.attempt === next.attempt && row.roleId === parent.roleId)!;
  turn(followupParent.task, next.attempt, 'renewed-operator-turn');
  unwrap(await service.submitCapability(ref, { ...address, attempt: next.attempt, key: 'a11-dispatch:' + followupParent.taskId + ':fill-file',
    source: { roleId: parent.roleId, parentTaskId: followupParent.taskId, originId: 'renewed-operator-turn' },
    input: { kind: 'implementation-dispatch', roleId: owner.roleId, workItemId: owner.roleId, requestId: 'fill-file',
      text: 'Fill the authorized signed path only.', rework: true, modulePaths: [missing] } }, current));
  const child = service.lookup(ref)!.pendingTasks!.find(row => row.attempt === next.attempt && row.roleId === owner.roleId)!;
  assert.equal(child.baseOid, candidateOid);
  assert.deepEqual(service.taskGitScope(ref, child.taskId, owner.roleId)?.paths, [missing]);
  assert.equal(git(project, 'rev-parse', 'HEAD'), candidateOid);
  const childTurn = 'repair-owner-turn';
  turn(child.task, next.attempt, childTurn);
  const expected = { branch, head: candidateOid, paths: [missing] };
  const childAddress = { ...address, attempt: next.attempt };
  assert.equal(service.claimEffect(ref, { ...childAddress, task: child.task, kind: 'task-write', key: 'git-add:unrelated',
    expected: { ...expected, paths: [known] } }).ok, false);
  const stage = unwrap(service.claimEffect(ref, { ...childAddress, task: child.task, kind: 'task-write', key: 'git-add:authorized-file', expected }));
  await writeFile(join(project, missing), '# Actual signed evidence file\n');
  git(project, 'add', '--', missing);
  unwrap(service.settleEffect(ref, { key: stage.key, token: stage.token, outcome: 'succeeded', evidence: 'Only the exact repair file was staged.' }));
  const commit = unwrap(service.claimEffect(ref, { ...childAddress, task: child.task, kind: 'task-commit', key: 'commit:authorized-file', expected }));
  git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Fill signed evidence file');
  const fixed = git(project, 'rev-parse', 'HEAD');
  unwrap(service.settleEffect(ref, { key: commit.key, token: commit.token, outcome: 'succeeded', evidence: 'Actual signed file commit.', result: { oid: fixed } }));
  const reportId = 'narrow-repair-done';
  const repaired = unwrap(service.storeEvidence(ref, { report: { version: 1, reportId, taskId: child.taskId, origin: 'submitted-report',
    status: 'completed', summary: { text: 'Patched only the signed file.' }, at: '2026-11-28T00:00:00Z',
    source: { roleId: child.roleId, turnId: childTurn, runtime: 'claude' } } }));
  unwrap(await service.submitCapability(ref, { ...childAddress, key: 'report:' + reportId,
    source: { roleId: child.roleId, originId: childTurn, parentTaskId: child.taskId },
    input: { kind: 'task-report', task: child.task, evidence: repaired } }, current));
  unwrap(await service.submitCapability(ref, { ...childAddress, key: 'close:narrow-repair',
    source: { roleId: parent.roleId, originId: 'renewed-operator-turn', parentTaskId: followupParent.taskId },
    input: { kind: 'task-closed', task: child.task, reportKey: 'report:' + reportId, outcome: 'accepted', tipOid: fixed } }, current));
  const continued = service.lookup(ref)?.evidenceAudit;
  assert.equal(continued?.basis.candidateOid, fixed);
  assert.equal(continued?.state, 'collecting');
  assert.ok(continued.missing.some(item => item.requirementId === 'AC-3'));
  assert.equal(service.listFacts(ref).filter(row => row.fact.kind === 'capability-event'
    && row.fact.event.input.kind === 'evidence-execution-recorded').length, 0);
});

test('an approved imported graph creates one planning task and branches on its actual report', async t => {
  const { directory, dataDir, cleanup } = await fixture(t);
  const project = join(directory, 'planning');
  const definitions = join(project, 'docs', 'workflows');
  await mkdir(definitions, { recursive: true });
  const preset = await pathAV11Source();
  await writeFile(join(definitions, 'new-project.yaml'), preset.replace('id: path-a', 'id: new-project')
    .replaceAll('prepare-planning', 'receive-planning').replaceAll('onFailure: blocked', 'onFailure: parked')
    .replace('  delivered:', '  parked: { terminal: blocked }\n  delivered:'));
  let service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  cleanup.push(() => service.close());
  const ref = await approve(service, project, 'new-project', 'project', '开发 3D 赛车游戏', '新项目。');
  assert.equal(service.lookup(ref)?.workflowOwnedDispatch, true);
  service.close();
  const ledger = new DurableLedger(dataDir);
  ledger.transaction(() => {
    const value = ledger.instance(ref.instanceId)!;
    value.stepId = 'receive-planning';
    value.entry = 4;
    value.graph!.flowId = 'game';
    value.graph!.proofs['intent-approved'] = 'fixture-approval';
    ledger.save(value);
  });
  ledger.close();
  service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  const address = { stepId: 'receive-planning', attempt: 1 };
  assert.equal(service.claimEffect(ref, { ...address, kind: 'model-send', key: 'model:chief-intake:receive-planning:1',
    expected: { roleId: 'chief' } }).ok, false);
  await Promise.all(Array.from({ length: 4 }, () => service.prepareWorkflowDispatch(ref)));
  let view = service.lookup(ref)!;
  assert.equal(view.pendingTasks?.length, 1);
  const task = view.pendingTasks![0]!;
  assert.equal(task.task.roleId, 'rapporteur');
  assert.equal(task.dispatch.actor, 'application');
  assert.equal(task.task.parentTaskId, ref.instanceId);
  assert.deepEqual(service.apply({ ...address, ref, entry: 4, turn: 0 }), { entry: 4 });
  const modelKey = 'model:' + task.taskId;
  const claim = unwrap(service.claimEffect(ref, { ...address, kind: 'model-send', key: modelKey, task: task.task,
    expected: { roleId: task.roleId, runtime: 'claude' } }));
  unwrap(service.settleEffect(ref, { key: modelKey, token: claim.token, outcome: 'succeeded', evidence: 'Observed test delivery.', result: { turnId: 'planning-turn' } }));
  const report = { version: 1, reportId: 'planning-report', taskId: task.taskId, status: 'blocked', origin: 'submitted-report',
    summary: { text: '需要确认目标平台' }, source: { roleId: task.roleId, runtime: 'claude', turnId: 'planning-turn' } };
  const evidence = unwrap(service.storeEvidence(ref, { report }));
  unwrap(await service.submitCapability(ref, { ...address, flowId: task.flowId, key: 'report:' + report.reportId,
    source: { roleId: task.roleId, originId: 'planning-turn', parentTaskId: task.taskId }, input: { kind: 'task-report', task: task.task, evidence } }));
  assert.deepEqual(service.apply({ ...address, ref, entry: 4, turn: 1 }), { terminal: 'blocked', entry: 5 });
  view = service.lookup(ref)!;
  assert.equal(view.stepId, 'parked');
  assert.match(view.blockedReason ?? '', /需要确认目标平台/);
});

for (const gather of ['none', 'approve', 'unavailable', 'handback-failure'] as const) test(`B2 preserves the production scope with evidence authorization ${gather}`, async t => {
  const { project, definitions, dataDir, cleanup } = await fixture(t);
  await mkdir(join(project, 'src'));
  await mkdir(join(project, '角色卡', 'owner'), { recursive: true });
  const modulePath = 'src/settings.ts';
  const ownerBoundaryPath = join(project, '角色卡', 'owner', 'boundary.yaml');
  const ownerBoundary = 'role: owner\nentries:\n  - root: project\n    path: src/\n    kind: directory\n    purpose: Existing module\n';
  await writeFile(join(project, modulePath), 'export const limit = 4;\n');
  await writeFile(ownerBoundaryPath, ownerBoundary);
  const approved = gather === 'approve' || gather === 'handback-failure';
  if (approved) {
    const roleId = 'acceptance-evidence-collector';
    await mkdir(join(project, '角色卡', roleId), { recursive: true });
    await writeFile(join(project, '角色卡', roleId, 'boundary.yaml'),
      `role: ${roleId}\nentries:\n  - root: project\n    path: docs/verification/\n    kind: directory\n    purpose: Acceptance evidence only\n`);
  }
  await writeFile(join(definitions, 'path-b.yaml'), await readFile(new URL('../../../docs/workflows/path-b.yaml', import.meta.url)));
  git(project, 'add', '.');
  git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Existing module');
  const service = new DurableWorkflowService(dataDir, process.cwd());
  cleanup.push(() => service.close());
  const ref = await approve(service, project, 'path-b', 'project', 'Adjust the existing limit.', 'The limit is in src/settings.ts.');
  unwrap(await service.prepareWorkflowDispatch(ref));
  assert.equal(service.apply({ ref, stepId: 'qualify-change', entry: 0, turn: 0 }).next, 'prepare-branch');
  const branch = 'ans/task/' + ref.instanceId;
  const oid = git(project, 'rev-parse', 'HEAD');
  const baseline = unwrap(service.claimEffect(ref, { stepId: 'prepare-branch', attempt: 1, kind: 'baseline', key: 'baseline' }));
  git(project, 'switch', '-c', branch);
  unwrap(service.settleEffect(ref, { key: 'baseline', token: baseline.token, outcome: 'succeeded',
    evidence: 'Verified Git test baseline.', result: { branch, oid } }));
  assert.equal(service.apply({ ref, stepId: 'prepare-branch', entry: 1, turn: 0 }).next, 'impact');
  assert.deepEqual(service.apply({ ref, stepId: 'impact', entry: 2, turn: 0 }), { entry: 2 });
  let view = unwrap(await service.prepareWorkflowDispatch(ref));
  const task = view.task!;
  assert.equal(task.roleId, 'owner');
  const address = { stepId: 'impact', attempt: 1 };
  const reportKey = 'test-report';
  const evidence = unwrap(service.storeEvidence(ref, gather === 'none' ? { status: 'completed' } : {
    report: { origin: 'submitted-report', evidence: [{ text: JSON.stringify({ kind: 'b2-evidence-requirement', requirementId: 'AC-1',
      reason: 'Read the changed value.', source: 'candidate-file', paths: [modulePath] }) }] },
  }));
  unwrap(await service.submit(ref, { ...address, kind: 'task-report', source: 'host', key: reportKey, task, evidence }));
  unwrap(await service.submit(ref, { ...address, kind: 'operator-report', source: 'host', key: 'operator',
    parentTaskId: task.parentTaskId, evidence }));
  unwrap(await service.submit(ref, { ...address, kind: 'analysis-disposition', source: 'convener', key: 'usable',
    task, reportKey, outcome: 'usable' }));
  assert.equal(service.apply({ ...address, ref, entry: 2, turn: 1 }).next, 'scope');
  view = unwrap(await service.prepareWorkflowDispatch(ref));
  if (approved) {
    const card = view.b2EvidenceDecision;
    assert.ok(card);
    assert.equal(view.scope, undefined);
    assert.equal((await service.decideBlockedScopeChange(ref, { ...card.binding, kind: 'reply', text: '请授予取证写域。',
      provenance: { source: 'customer' } }, current)).ok, false);
    const decision = { ...card.binding, action: 'approve' as const, provenance: { source: 'customer' as const } };
    assert.equal((await service.decideB2EvidenceScope(ref, { ...decision, digest: '0'.repeat(64) }, () => true)).ok, false);
    await writeFile(ownerBoundaryPath, ownerBoundary.replace('src/', 'another/'));
    assert.equal((await service.decideB2EvidenceScope(ref, decision, current)).ok, false);
    await writeFile(ownerBoundaryPath, ownerBoundary);
    unwrap(await service.decideB2EvidenceScope(ref, decision, () => true));
    view = unwrap(await service.prepareWorkflowDispatch(ref));
    assert.equal(view.scopeDecision?.evidenceAuthorization?.roleId, card.roleId);
    assert.deepEqual(view.scopeDecision?.evidenceAuthorization?.writePaths, card.writePaths);
  } else {
    assert.equal(view.b2EvidenceDecision, undefined);
    assert.equal(view.scopeDecision?.evidenceAuthorization, undefined);
  }
  assert.equal(view.scopeDecision?.evidenceRequirements?.[0]?.requirementId, gather === 'none' ? undefined : 'AC-1');
  assert.deepEqual(view.scopeDecision?.candidates, [modulePath]);
  assert.equal(view.scope?.source, 'host');
  assert.equal(view.scope?.sourceTaskId, ref.instanceId);
  assert.equal(view.scopeDecision?.b1Report.key, reportKey);
  assert.equal(service.apply({ ref, stepId: 'scope', entry: 3, turn: 0 }).next, 'implement');
  view = unwrap(await service.prepareWorkflowDispatch(ref));
  assert.equal(view.task?.roleId, 'owner');
  assert.deepEqual(service.taskGitScope(ref, view.task!.taskId, 'owner')?.paths, [modulePath]);
  if (gather === 'none') return;
  const implementation = view.task!;
  const b3 = { stepId: view.stepId, attempt: view.attempt };
  const commit = unwrap(service.claimEffect(ref, { ...b3, kind: 'task-commit', key: 'fixture-b3-commit', task: implementation,
    expected: { branch, head: oid, paths: [modulePath] } }));
  await writeFile(join(project, modulePath), 'export const limit = 5;\n');
  git(project, 'add', modulePath);
  git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Change only approved module');
  const candidateOid = git(project, 'rev-parse', 'HEAD');
  unwrap(service.settleEffect(ref, { key: commit.key, token: commit.token, outcome: 'succeeded', evidence: 'Actual fixture Git commit', result: { oid: candidateOid } }));
  const parent: DurableTaskBinding = { ...implementation, roleId: 'convener', taskId: implementation.parentTaskId, parentTaskId: ref.instanceId };
  const model = (task: DurableTaskBinding, turnId: string, key = 'model:' + task.taskId) => {
    const claim = unwrap(service.claimEffect(ref, { ...b3, kind: 'model-send', key, task, expected: { roleId: task.roleId, runtime: 'claude' } }));
    unwrap(service.settleEffect(ref, { key, token: claim.token, outcome: 'succeeded', evidence: 'Observed directed fixture turn', result: { turnId } }));
  };
  const operations = 'b3-operations-turn';
  model(parent, operations);
  const collectorRoleId = 'acceptance-evidence-collector';
  const dispatch = { parentTask: parent, roleId: collectorRoleId, originId: operations, requestId: 'b3-collection' };
  if (approved) {
    unwrap(await service.dispatchEvidenceCollection(ref, dispatch, current));
    const collecting = service.lookup(ref)?.evidenceAudit;
    assert.ok(collecting?.collector);
    const child = collecting.collector;
    assert.equal(service.taskGitScope(ref, child.taskId, child.roleId), undefined);
    const turnId = 'b3-collection-turn';
    model(child, turnId);
    const report = { version: 1, reportId: 'b3-collection-report', taskId: child.taskId, status: 'blocked', origin: 'submitted-report',
      summary: { text: 'The approved module file was omitted from the collected evidence.' }, at: new Date().toISOString(),
      source: { roleId: child.roleId, runtime: 'claude', turnId },
      ...(gather === 'handback-failure' ? { evidence: [{ text: modulePath }] } : {}) };
    const refReport = unwrap(service.storeEvidence(ref, { report }));
    if (gather === 'handback-failure') {
      const rejected = unwrap(await service.rejectEvidenceCollectionReport(ref, { task: child, generation: collecting.basis.generation,
        evidence: refReport, reportId: report.reportId, turnId, runtime: 'claude',
        diagnostics: [{ index: 1, reason: '原路径应在结构化证据对象内引用。' }] }, current));
      assert.equal(service.lookup(ref)?.evidenceCollectionHandback?.key, rejected.key);
      assert.deepEqual(service.apply({ ...b3, ref, entry: 4, turn: 0 }), { entry: 4 });
      assert.equal(service.listFacts(ref).find(row => row.fact.key === rejected.key)?.receipt.state, 'consumed');
      unwrap(await service.failEvidenceCollectionHandback(ref, {
        task: child, handbackKey: rejected.key, reason: '原运行时不可用，不能确认报告补交。',
      }, current));
      assert.equal(service.apply({ ...b3, ref, entry: 4, turn: 1 }).terminal, 'blocked');
      assert.equal(service.lookup(ref)?.evidenceCollectionHandback?.failure?.responsibleRoleId, 'convener');
      assert.equal(service.listEffects(ref, 'model-send').filter(item => item.intent.key.startsWith('model:evidence-handback:')).length, 0);
      return;
    }
    unwrap(await service.submitCapability(ref, { ...b3, key: 'report:' + report.reportId, flowId: view.flowId!,
      source: { roleId: child.roleId, originId: turnId, parentTaskId: child.taskId }, input: { kind: 'task-report', task: child, evidence: refReport } }, current));
    unwrap(await service.recordEvidenceCollection(ref, { task: child, generation: collecting.basis.generation, artifacts: [] }, current));
  } else {
    assert.equal((await service.dispatchEvidenceCollection(ref, dispatch, current)).ok, false);
  }
  const basis = service.lookup(ref)!.evidenceAudit!.basis;
  const blocker = { parentTask: parent, originId: operations, generation: basis.generation,
    reason: 'Required evidence did not reach the formal handback.' };
  const parked = unwrap(await service.recordEvidenceBlocker(ref, blocker, current));
  const scope = service.lookup(ref)?.blockedRouting;
  assert.ok(scope);
  assert.equal(scope.options.some(option => option.id === 'stop'), false);
  assert.equal(scope.options.some(option => option.id === 'route'), gather === 'approve');
  if (gather === 'approve') {
    assert.deepEqual(scope.evidenceRoute?.artifacts, [{ requirementId: 'AC-1', path: modulePath, source: 'candidate-file' }]);
  }
  const decision = { ...scope.binding, option: gather === 'approve' ? 'route' as const : 'wait' as const, provenance: { source: 'customer' as const } };
  if (gather === 'approve') {
    await writeFile(join(project, modulePath), 'outside the committed candidate\n');
    assert.equal((await service.decideBlockedScopeChange(ref, decision, current)).ok, false);
    await writeFile(join(project, modulePath), 'export const limit = 5;\n');
  }
  unwrap(await service.decideBlockedScopeChange(ref, decision, current));
  if (gather === 'unavailable') {
    const waiting = service.lookup(ref)!.blockedRouting!;
    unwrap(await service.decideBlockedScopeChange(ref, { ...waiting.replyRequest!, kind: 'reply',
      text: '请运营报告原取证环节的缺项。', provenance: { source: 'customer' } }, current));
    const reply = service.lookup(ref)!.blockedRouting!.reply!;
    assert.deepEqual(reply.target, parent);
    const claim = unwrap(service.claimEffect(ref, blockedReplyEffect(reply)));
    assert.equal(claim.execute, true);
    assert.deepEqual(service.lookup(ref)?.blockedRouting?.decision, decision);
  }
  if (gather === 'approve') {
    unwrap(await service.resumeBlockedScopeChange(ref, scope.binding.requestId, undefined, current));
    const resumed = service.lookup(ref)?.evidenceAudit;
    assert.equal(resumed?.basis.generation, basis.generation + 1);
    assert.equal(resumed?.route?.requestId, scope.binding.requestId);
    assert.deepEqual(unwrap(await service.recordEvidenceBlocker(ref, { ...blocker, generation: basis.generation + 1 }, current)), parked);
    assert.equal(service.lookup(ref)?.blockedRouting, undefined);
    const resumedTurn = 'b3-resumed-operations-turn';
    model(parent, resumedTurn, 'model:evidence-route:' + scope.binding.requestId);
    unwrap(await service.dispatchEvidenceCollection(ref, { ...dispatch, originId: resumedTurn, requestId: 'b3-recollection' }, current));
    const latest = service.lookup(ref)!;
    const order = latest.pendingTasks?.find(row => row.taskId === latest.evidenceAudit?.collector?.taskId)?.evidenceWorkOrder;
    assert.deepEqual(order?.approvedArtifacts, scope.evidenceRoute?.artifacts);
  }
  assert.equal(service.lookup(ref)?.stepId, 'implement');
});

for (const scenario of ['legacy', 'recovery', 'manual', 'stop', 'retest', 'retest-wait', 'retest-defect', 'retest-exhausted',
  'retest-isolated', 'retest-isolated-unknown', 'prep-rework'] as const)
  test(`operations ${scenario} uses the current authoritative reports`, async t => {
  const optedIn = scenario !== 'legacy';
  const retesting = scenario.startsWith('retest');
  const prepRework = scenario === 'prep-rework';
  const defect = scenario === 'retest-defect' || scenario === 'retest-exhausted';
  const workerFile = 'src/race/game.test.mjs';
  const selfTestOp = '--test';
  const candidateCase = 'candidate timing reads src/race/game.test.mjs';
  const claim = (receiptId: string, name: string) => JSON.stringify({ requirementId: 'AC-1', receiptId, case: name });
  const { NODE_TEST_CONTEXT: _testContext, ...subprocessEnv } = process.env;
  const run = (project: string, argv: readonly string[]) => {
    const result = spawnSync(process.execPath, argv.slice(1), { cwd: project, encoding: 'utf8', env: subprocessEnv });
    return { outcome: { exitCode: result.status! }, process: { started: true,
      transport: { kind: 'bundled-node' as const, executable: process.execPath, argv: argv.slice(1) } },
      output: { stdout: result.stdout, stderr: result.stderr, stdoutTruncated: false, stderrTruncated: false } };
  };
  const { project, definitions, dataDir, cleanup } = await fixture(t);
  if (optedIn) await pinPathAV8(definitions);
  else await pinPathAV7(definitions);
  const write = async (file: string, text: string) => {
    await mkdir(join(project, file, '..'), { recursive: true });
    await writeFile(join(project, file), text);
    return { path: file, sha256: digest(text) };
  };
  const roleIds = ['env-owner', 'worker'];
  const roleDocuments = await Promise.all(roleIds.map(role => Promise.all(['role-card.md', 'boundary.md', 'boundary.yaml']
    .map(name => write('角色卡/' + role + '/' + name, role + ' ' + name)))));
  const plan = await write('docs/scheduling/game-team-v1.md', 'Fixture approval and write sets.');
  const criteriaText = optedIn ? `---\nverificationRequirements:\n  - {id: AC-1, stage: A11, capability: module-shell, workItemId: worker, evidence: [command-receipt]${prepRework ? '' : `, command: [node, ${selfTestOp}, src/race/]`}}\n`
    + (prepRework ? '  - {id: AC-1, stage: A11, capability: module-shell, workItemId: env-owner, evidence: [command-receipt], behavior: "Syntax check: env/entry.mjs"}\n' : '')
    + '  - {id: AC-1, stage: A12b, capability: workspace-browser, evidence: [browser-input, browser-screenshot]}\n---\n'
    + '```ans-criteria\nschema: ans-criteria/v1\nflowId: game\nversion: 1\nstatus: final\ncriteria:\n  - {id: AC-1, priority: P0, title: Drive the candidate}\n```\n'
    : 'Pre-approved independent criteria fixture.';
  const criteria = await write('docs/quality/game-criteria-v1.md', criteriaText);
  if (prepRework) {
    await write('env/entry.mjs', 'export const launch = true;\n');
    await write('docs/product/game-intent-v1.md', 'Fixture intent approval');
    await write('docs/proposals/game-proposal-v1.md', '---\nschema: project-proposal/v2\n---\nCurrent intent docs/product/game-intent-v1.md\n');
    await write('docs/contracts/game-architecture-v1.md', 'Architecture for docs/proposals/game-proposal-v1.md uses `index.html`.');
    await write('docs/proposals/game-modules-v1.md', PROJECT_MODULES_SCHEMA_EXAMPLE.replaceAll('demo', 'game'));
    await write('docs/proposals/game-roster-v1.md', PROJECT_ROSTER_SCHEMA_EXAMPLE.replaceAll('demo', 'game'));
  }
  if (retesting) await write('.gitignore', ansGitignoreBlock() + '\n');
  const verificationCapabilities: DurableVerificationCapabilitySnapshot = { stage: 'A12a', status: DURABLE_VERIFICATION_CAPABILITIES.map(capability => ({ capability, status: 'available' })) };
  git(project, 'add', '.');
  git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Approved basis');
  const oid = git(project, 'rev-parse', 'HEAD');
  let service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  cleanup.push(() => service.close());
  const ref = await approve(service, project, 'path-a', 'project', 'Build a racing game.', 'New project.');
  const branch = 'ans/task/' + ref.instanceId;
  git(project, 'switch', '-c', branch);
  const writeSets = [{ roleId: 'env-owner', paths: prepRework ? ['env/', 'index.html'] : ['env/'] }, { roleId: 'worker', paths: ['src/race/'] }];
  service.close();
  const ledger = new DurableLedger(dataDir);
  ledger.transaction(() => {
    const value = ledger.instance(ref.instanceId)!;
    value.stepId = 'implement';
    value.entry = 12;
    value.baseline = { branch, oid };
    Object.assign(value.graph!, { flowId: 'game', expectedRoles: roleIds, activatedRoles: roleIds,
      approvedProposalRequestId: 'approved-proposal', writeSets,
      proofs: { appointed: 'approved-appointment', 'team-plan': 'verified-team', 'standard-open': 'standard-closure' },
    });
    value.graph!.tasks.push({
      capability: 'independent-standard', stepId: 'open-standard', attempt: 1, flowId: 'game',
      roleId: 'verifier', taskId: 'verifier-standard', state: 'accepted', outcome: 'accepted', baselineOid: oid,
      task: { stage: 'A12a', stageAttempt: 1, executionAttempt: 1, parentTaskId: ref.instanceId, taskId: 'verifier-standard', roleId: 'verifier' },
      dispatch: { text: 'Standard', actor: 'application', flowId: 'game' }, documents: [criteria],
      ...(optedIn ? { verificationCapabilities } : {}),
    });
    const record = (stepId: string, key: string, input: DurableCapabilityEvent['input']) => {
      const event = { key, stepId, attempt: 1, flowId: 'game', source: { roleId: 'host', originId: 'fixture-approved' }, input };
      ledger.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key, stepId, attempt: 1, event }, { key, state: 'consumed' }));
    };
    record('establish-team-baseline', 'verified-team', { kind: 'baseline-verified', effectKey: 'recorded-git-baseline',
      baselineOid: oid, branch, writeSets, documents: [plan] });
    for (const [index, roleId] of roleIds.entries()) record('activate-roles', 'activated:' + roleId,
      { kind: 'role-activated', roleId, documents: roleDocuments[index]!, proposalRequestId: 'approved-proposal' });
    ledger.saveEvidence(ref.instanceId, criteria.sha256, Buffer.from(criteriaText));
    ledger.save(value);
  });
  ledger.close();
  service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
  const view = unwrap(await service.prepareWorkflowDispatch(ref));
  const parent = view.pendingTasks!.find(task => task.capability === 'operations-implementation')!;
  assert.deepEqual(view.implementationItems, writeSets.map(item => ({ id: item.roleId, ...item })));
  const address = { flowId: 'game', stepId: 'implement', attempt: 1 };
  function model(task: DurablePendingTask, operation: string, turnId: string) {
    const key = 'model:' + operation;
    const claim = unwrap(service.claimEffect(ref, { ...address, stepId: task.stepId, attempt: task.attempt, kind: 'model-send', key, task: task.task,
      expected: { roleId: task.roleId, runtime: 'claude' } }));
    assert.equal(claim.execute, true);
    return () => unwrap(service.settleEffect(ref, { key, token: claim.token, outcome: 'succeeded', evidence: 'Observed model turn', result: { turnId } }));
  }
  const begin = model(parent, parent.taskId, 'parent-turn');
  const childRequest: DurableCapabilityEvent = { ...address, key: 'a11-dispatch:' + parent.taskId + ':env',
    source: { roleId: 'convener', originId: 'parent-turn', parentTaskId: parent.taskId },
    input: { kind: 'implementation-dispatch', roleId: optedIn ? 'worker' : 'env-owner', workItemId: 'env-owner', requestId: 'env',
      rework: false, text: optedIn ? '完成三圈比赛，使用应用工作区工具和浏览器截取 P0 证据。' : 'Prepare local assets' } };
  assert.equal((await service.submitCapability(ref, childRequest)).ok, false, 'requires a trusted current turn');
  assert.equal((await service.submitCapability(ref, { ...childRequest, source: { ...childRequest.source, roleId: 'chief' } }, current)).ok, false);
  const one = unwrap(await service.submitCapability(ref, childRequest, current));
  assert.deepEqual(unwrap(await service.submitCapability(ref, childRequest, current)), one);
  const workerRequest: DurableCapabilityEvent = { ...childRequest, key: 'a11-dispatch:' + parent.taskId + ':worker',
    input: { kind: 'implementation-dispatch', roleId: 'worker', workItemId: 'worker', requestId: 'worker', rework: false, text: 'Build the game' } };
  assert.equal((await service.submitCapability(ref, workerRequest, current)).ok, false, 'allows one active writer');
  begin();
  const accepted: { child: DurablePendingTask; childOid: string }[] = [];
  async function childReport(child: DurablePendingTask, turnId: string, key: string, summary: string, evidence: string[] = [],
    status: 'completed' | 'blocked' = 'completed', recoveryKey?: string) {
    const stored = unwrap(service.storeEvidence(ref, { report: { version: 1, reportId: key, taskId: child.taskId, status,
      origin: 'submitted-report', summary: { text: summary }, evidence: evidence.map(text => ({ text })),
      source: { roleId: child.roleId, runtime: 'claude', turnId } } }));
    return service.submitCapability(ref, { ...address, stepId: child.stepId, attempt: child.attempt, key: 'report:' + key,
      source: { roleId: child.roleId, originId: turnId, parentTaskId: child.taskId },
      input: { kind: 'task-report', task: child.task, evidence: stored, ...(recoveryKey ? { recoveryKey } : {}) } }, recoveryKey ? current : undefined);
  }
  assert.equal((await childReport(parent, 'parent-turn', 'premature', 'Done')).ok, false);
  const env = service.lookup(ref)!.pendingTasks!.find(task => task.workItemId === roleIds[0])!;
  assert.equal(env.roleId, 'env-owner');
  if (optedIn) {
    assert.ok(env.workOrder);
    assert.equal(env.workOrder.deferredChecks[0]?.capability, 'workspace-browser');
    assert.doesNotMatch(env.dispatch.text, /完成三圈比赛/);
    assert.equal(env.workOrder.requirements.some(row => row.capability === 'module-shell'), prepRework);
  }
  model(env, env.taskId, 'first-env-turn')();
  unwrap(await childReport(env, 'first-env-turn', 'first-env-report', 'Candidate setup needs correction'));
  const reworkTurn = 'operations-env-rework';
  const finishRework = model(parent, 'a11-wake:' + env.taskId + ':report:first-env-report', reworkTurn);
  const reworkSource = { ...childRequest.source, originId: reworkTurn };
  const retry: DurableCapabilityEvent = { ...childRequest, source: reworkSource, key: childRequest.key + ':retry',
    input: { kind: 'implementation-dispatch', roleId: env.roleId, workItemId: env.workItemId!, requestId: 'env:retry',
      rework: true, text: 'Correct the asset setup' } };
  assert.equal((await service.submitCapability(ref, retry, current)).ok, false, 'rework requires original closure');
  unwrap(await service.submitCapability(ref, { ...address, source: reworkSource, key: 'env-rework',
    input: { kind: 'task-closed', task: env.task, reportKey: 'report:first-env-report', outcome: 'rework' } }, current));
  finishRework();
  const retryTurn = 'operations-env-progress';
  const finishProgress = model(parent, 'a11-progress:' + env.taskId + ':env-rework', retryTurn);
  const retrySource = { ...reworkSource, originId: retryTurn };
  unwrap(await service.submitCapability(ref, { ...retry, source: retrySource }, current));
  assert.deepEqual(unwrap(await service.submitCapability(ref, { ...childRequest, source: retrySource }, current)), one);
  assert.equal(service.lookup(ref)!.pendingTasks!.findLast(task => task.workItemId === env.workItemId)?.task.executionAttempt, 2);
  finishProgress();
  for (const [index, file] of [prepRework ? 'index.html' : 'env/assets.json', workerFile].entries()) {
    const child = service.lookup(ref)!.pendingTasks!.findLast(task => task.workItemId === roleIds[index])!;
    const marker = 'ANS-A11 test: ' + child.taskId;
    const workerTurn = 'worker-turn-' + index;
    const settled = model(child, child.taskId, workerTurn);
    const contents = index === 1 && defect
      ? "import { test } from 'node:test'; import assert from 'node:assert/strict';\ntest('candidate timing', () => assert.equal(1, 2));\n"
      : index === 1 && optedIn ? `import test from 'node:test'; test(${JSON.stringify(candidateCase)}, () => {});\n` : prepRework ? '<body onload="unsafe()">Blocked entry</body>\n' : 'Deliverable ' + index;
    const originalWrite = prepRework && index === 0 ? unwrap(service.claimEffect(ref, {
      ...address, kind: 'task-write', key: 'file:original-entry', task: child.task,
      expected: { paths: [file], operation: 'write', contentSha256: digest(contents) },
    })) : undefined;
    await write(file, contents);
    if (originalWrite) unwrap(service.settleEffect(ref, { key: originalWrite.key, token: originalWrite.token,
      outcome: 'succeeded', evidence: 'Actual entry bytes were saved during the original role turn.' }));
    const preStageKey = 'git-add:v2:' + digest(file);
    const indexBeforeStage = digest(await readFile(join(project, '.git', 'index')));
    const preStage = { ...address, key: preStageKey, kind: 'task-write' as const, task: child.task,
      expected: { paths: [file], head: child.baseOid!, branch, indexDigest: indexBeforeStage } };
    if (optedIn) {
      assert.equal(service.claimEffect(ref, { ...preStage, expected: { ...preStage.expected, branch: 'main' } }).ok, false);
      assert.equal(service.claimEffect(ref, { ...preStage, expected: { ...preStage.expected, head: '1'.repeat(40) } }).ok, false);
    }
    const stageClaim = optedIn ? unwrap(service.claimEffect(ref, preStage)) : undefined;
    git(project, 'add', '--', file);
    const diffDigest = digest(git(project, 'diff', '--cached', '--binary'));
    const expected = { paths: [file], head: child.baseOid!, branch, marker, diffDigest };
    const key = 'task-commit:' + child.taskId;
    if (stageClaim) {
      assert.equal(service.claimEffect(ref, { ...address, key, kind: 'task-commit', task: child.task, expected }).ok, false);
      unwrap(service.settleEffect(ref, { key: preStageKey, token: stageClaim.token, outcome: 'succeeded', evidence: 'Actual initial stage',
        result: { beforeIndex: indexBeforeStage, afterIndex: digest(await readFile(join(project, '.git', 'index'))),
          afterBranch: branch, afterHead: child.baseOid!, exitCode: '0' } }));
    }
    const claimed = unwrap(service.claimEffect(ref, { ...address, key, kind: 'task-commit', task: child.task, expected }));
    git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Scoped delivery ' + index, '-m', marker);
    const childOid = git(project, 'rev-parse', 'HEAD');
    unwrap(service.settleEffect(ref, { key, token: claimed.token, outcome: 'succeeded', evidence: 'Actual scoped Git commit', result: { oid: childOid, diffDigest } }));
    let implementationEvidence: string[] = [];
    if (optedIn && index === 1 && !retesting) {
      const testArgv = ['node', '--test', file];
      const actual = run(project, testArgv);
      assert.equal(actual.outcome.exitCode, 0);
      const observe = (argv: readonly string[], writeAuditPassed = true) => service.recordImplementationSelfTest(ref, { task: child.task,
        observation: { argv, roleId: child.roleId, toolCallId: 'self-check', turnId: workerTurn, cwd: project,
          reviewedBy: 'actual-fixture-operator', ...actual, writeAuditPassed } }, current);
      assert.equal((await observe(testArgv, false)).ok, false);
      assert.equal((await observe(['node', '--test', 'env/assets.json'])).ok, false);
      unwrap(await observe(testArgv));
      implementationEvidence = [claim('self-check', candidateCase)];
    }
    if (prepRework && index === 0) {
      const argv = ['node', '--check', 'env/entry.mjs'];
      const actual = run(project, argv);
      assert.equal(actual.outcome.exitCode, 0);
      unwrap(await service.recordImplementationSelfTest(ref, { task: child.task, observation: {
        argv, roleId: child.roleId, turnId: workerTurn, toolCallId: 'original-entry-test', cwd: project,
        reviewedBy: 'fixture-operator', writeAuditPassed: true, ...actual,
      } }, current));
      implementationEvidence = [claim('original-entry-test', 'syntax:env/entry.mjs')];
    }
    settled();
    let reportKey = 'worker-report-' + index;
    unwrap(await childReport(child, workerTurn, reportKey, 'Implementation ready', implementationEvidence));
    let reviewTurn = 'operations-wake-' + index;
    let settleReview = model(parent, 'a11-wake:' + child.taskId + ':report:' + reportKey, reviewTurn);
    if (retesting && index === 1) {
      settleReview();
      const closeEvent: DurableCapabilityEvent = { ...address, source: { ...childRequest.source, originId: reviewTurn }, key: 'close-before-self-test',
        input: { kind: 'task-closed', task: child.task, reportKey: 'report:' + reportKey, outcome: 'accepted', tipOid: childOid } };
      const check = await service.submitCapability(ref, closeEvent, current);
      assert.equal(check.ok ? undefined : check.code, 'workflow-implementation-self-test-missing');
      assert.deepEqual(check.ok ? undefined : check.missingImplementationTests?.map(row => row.command), [['node', selfTestOp, 'src/race/']]);
      const observation: DurableA11GitObservation = { head: childOid, branch, indexDigest: digest(await readFile(join(project, '.git', 'index'))),
        stagedPaths: [], untrackedPaths: [], trackedDirty: false, reason: '实际候选、工作区和索引干净。', worktreeDigest: digest(childOid) };
      if (scenario === 'retest-wait') await write(criteria.path, 'Current standard drift');
      const park = (event: DurableCapabilityEvent) => service.parkA11Disposition(ref, { childTask: child.task, observation,
        receiptCheck: { event, reportKey: 'report:' + reportKey } }, current);
      assert.equal((await park({ ...closeEvent, source: { ...closeEvent.source, originId: 'untrusted' } })).ok, false);
      const parked = unwrap(await park(closeEvent));
      assert.equal(parked.childReport.key, 'report:' + reportKey);
      assert.equal(parked.candidateOid, childOid);
      assert.ok(parked.retest);
      assert.equal(parked.recovery, undefined);
      assert.equal(unwrap(await park(closeEvent)).key, parked.key);
      assert.equal(service.taskWriteScope(ref, child.taskId, child.roleId), undefined);
      assert.equal((await service.submitCapability(ref, { ...closeEvent, key: 'no-unapproved-rework',
        input: { kind: 'task-closed', task: child.task, reportKey: 'report:' + reportKey, outcome: 'rework', tipOid: childOid } }, current)).ok, false);
      if (scenario === 'retest-wait') {
        assert.equal(parked.standardState, 'drifted');
        assert.equal((await service.resumeA11Disposition(ref, parked.key, observation, current, {})).ok, false);
        const scope = service.lookup(ref)!.blockedRouting!;
        const wait = { ...scope.binding, option: 'wait' as const, provenance: { source: 'customer' as const } };
        const priorWait = unwrap(await service.decideBlockedScopeChange(ref, wait, current));
        const originalReplyBinding = service.lookup(ref)!.blockedRouting!.replyRequest!;
        await write(criteria.path, 'A new observation of the same signed standard drift');
        unwrap(await service.observeA11Disposition(ref, parked.key, observation, current, {}));
        service.close();
        service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
        const parkedScope = service.lookup(ref)!.blockedRouting!;
        const binding = parkedScope.replyRequest!;
        assert.deepEqual(parkedScope.decision, wait);
        assert.notEqual(binding.requestId, scope.binding.requestId);
        assert.equal(binding.requestId, originalReplyBinding.requestId);
        assert.notEqual(binding.digest, originalReplyBinding.digest);
        const text = '请运营解释同一候选为何无法补测。\n如需改签发要求，请走原审批。';
        const input = { ...binding, kind: 'reply' as const, text, provenance: { ...binding,
          source: 'delegated-chief' as const, delegationRevision: 2, reason: text } };
        assert.equal((await service.decideBlockedScopeChange(ref, { ...input, ...originalReplyBinding,
          provenance: { ...input.provenance, ...originalReplyBinding } }, current)).ok, false);
        assert.equal((await service.decideBlockedScopeChange(ref, { ...input, provenance: { ...input.provenance,
          digest: scope.binding.digest } }, current)).ok, false);
        assert.equal((await service.decideBlockedScopeChange(ref, input, () => false)).ok, false);
        const receipt = unwrap(await service.decideBlockedScopeChange(ref, input, current));
        assert.deepEqual(unwrap(await service.decideBlockedScopeChange(ref, input, current)), receipt);
        const reply = service.lookup(ref)!.blockedRouting!.reply!;
        assert.deepEqual(reply.wait, wait);
        assert.deepEqual(reply.card, parkedScope.binding);
        assert.deepEqual(reply.origin.task, child.task);
        assert.deepEqual(reply.target, parent.task);
        assert.deepEqual(reply.workOrder?.paths, child.workOrder?.paths);
        const intent = blockedReplyEffect(reply);
        assert.equal(service.claimEffect(ref, { ...intent, task: child.task }).ok, false);
        const effect = unwrap(service.claimEffect(ref, intent));
        unwrap(service.settleEffect(ref, { key: effect.key, token: effect.token, outcome: 'succeeded',
          evidence: 'Fixture records the original operations model turn', result: { turnId: 'operations-blocked-reply' } }));
        assert.equal(unwrap(service.claimEffect(ref, intent)).execute, false);
        assert.deepEqual(unwrap(await service.decideBlockedScopeChange(ref, wait, current)), priorWait);
        assert.equal(service.taskWriteScope(ref, child.taskId, child.roleId), undefined);
        assert.deepEqual(service.lookup(ref)?.blockedRouting?.decision, wait);
        await write(criteria.path, criteriaText);
        unwrap(await service.observeA11Disposition(ref, parked.key, observation, current, {}));
      } else {
        assert.equal(service.lookup(ref)?.blockedRouting, undefined);
      }
      unwrap(await service.resumeA11Disposition(ref, parked.key, observation, current, {}));
      assert.equal(service.taskGitScope(ref, child.taskId, child.roleId), undefined);
      assert.equal(service.taskWriteScope(ref, child.taskId, child.roleId), undefined);
      let retestTurn = 'worker-current-retest';
      model(child, 'a11-resume:' + parked.key, retestTurn)();
      let activeRetestKey = parked.key;
      if (scenario === 'retest-isolated' || scenario === 'retest-isolated-unknown') {
        const previousTurn = retestTurn;
        unwrap(await childReport(child, previousTurn, 'historical-unqualified-retest', 'Missing A11 evidence',
          ['{"requirementId":"AC-1","behavior":"A12b"}'], 'completed', parked.key));
        const exhausted = service.lookup(ref)!.a11Disposition!;
        const firstCard = service.lookup(ref)!.blockedRouting!;
        assert.equal(exhausted.resumeExhausted, true);
        assert.deepEqual(firstCard.options.map(option => option.id), ['stop']);
        assert.equal(firstCard.replyRequest, undefined);
        const oldOptions = [
          { id: 'wait', label: '保留原标准并等待', impact: '等待原要求的前置条件可核验，保持现有批准材料。' },
          { id: 'stop', label: '停止本次工作流', impact: '保留工作及不满足的证据，按原阻塞出口结束。' },
        ];
        const oldDigest = digest(stableJson([ref, exhausted, oldOptions]));
        const oldWait = { requestId: 'workflow-blocked-scope:' + oldDigest, digest: oldDigest, generation: exhausted.generation,
          option: 'wait' as const, provenance: { source: 'customer' as const } };
        const key = 'blocked-scope-decided:' + oldWait.requestId;
        service.close();
        const legacy = new DurableLedger(dataDir);
        legacy.saveFact(ref.instanceId, storedFact({ kind: 'capability-event', source: 'host', key, ...address,
          event: { ...address, key, source: { roleId: 'host', originId: ref.instanceId, parentTaskId: ref.instanceId },
            input: { kind: 'blocked-scope-decided', decision: oldWait } } }, { key, state: 'consumed' }));
        legacy.close();
        service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
        assert.equal(service.lookup(ref)?.blockedRouting?.decision, undefined);
        assert.notEqual(service.lookup(ref)?.blockedRouting?.binding.requestId, oldWait.requestId);
        assert.equal((await service.decideBlockedScopeChange(ref, oldWait, current)).ok, false);
        assert.equal((await service.decideBlockedScopeChange(ref, { ...firstCard.binding, kind: 'reply', text: '重试',
          provenance: { source: 'customer' } }, current)).ok, false);
        const isolationDigest = digest('fixture physically verified isolated cache');
        const preflight = async () => ({ ok: true as const, value: { isolationDigest } });
        const expose = () => service.observeA11Disposition(ref, parked.key, observation, current, { isolatedRetest: { isolationDigest } });
        unwrap(await expose());
        const actionable = service.lookup(ref)!.blockedRouting!;
        assert.deepEqual(actionable.options.map(choice => choice.id), ['isolated-retest', 'stop']);
        const wrongCandidate = { ...observation, head: 'f'.repeat(40) };
        unwrap(await service.observeA11Disposition(ref, parked.key, wrongCandidate, current, { isolatedRetest: { isolationDigest } }));
        assert.deepEqual(service.lookup(ref)?.blockedRouting?.options.map(choice => choice.id), ['stop']);
        const authorize = (binding: typeof actionable.binding) => ({ ...binding, option: 'isolated-retest' as const,
          provenance: scenario === 'retest-isolated' ? { source: 'customer' as const } : {
            ...binding, source: 'delegated-chief' as const, delegationRevision: 2, reason: '已核对原属主与隔离位置。' } });
        assert.equal((await service.decideBlockedScopeChange(ref, authorize(actionable.binding), current, preflight)).ok, false);
        unwrap(await expose());
        const beforeDrift = service.lookup(ref)!.blockedRouting!.binding;
        assert.equal((await service.decideBlockedScopeChange(ref, authorize(beforeDrift), current, async () => ({
          ok: true, value: { isolationDigest: digest('different location') },
        }))).ok, false);
        assert.deepEqual(service.lookup(ref)?.blockedRouting?.options.map(choice => choice.id), ['stop']);
        unwrap(await expose());
        const decision = authorize(service.lookup(ref)!.blockedRouting!.binding);
        assert.equal((await service.decideBlockedScopeChange(ref, decision, current)).ok, false);
        const decided = await Promise.all([service.decideBlockedScopeChange(ref, decision, current, preflight),
          service.decideBlockedScopeChange(ref, decision, current, preflight)]);
        assert.deepEqual(unwrap(decided[0]!), unwrap(decided[1]!));
        const resumed = service.lookup(ref)!.a11Disposition!;
        assert.equal(resumed.state, 'resumed');
        assert.equal(resumed.isolatedRecovery?.priorKey, parked.key);
        assert.equal(resumed.isolatedRecovery?.decision.requestId, decision.requestId);
        assert.equal(resumed.resumeExhausted, true);
        assert.notEqual(resumed.key, parked.key);
        assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.taskId === child.taskId)?.report, undefined);
        assert.ok(service.listFacts(ref).some(row => row.fact.key === key));
        service.close();
        service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
        assert.equal(service.lookup(ref)?.a11Disposition?.key, resumed.key);
        assert.deepEqual(unwrap(await service.decideBlockedScopeChange(ref, decision, current, preflight)), unwrap(decided[0]!));
        retestTurn = 'worker-isolated-retest';
        activeRetestKey = resumed.key;
        const intent = { ...address, kind: 'model-send' as const, key: 'model:a11-resume:' + resumed.key, task: child.task,
          expected: { roleId: child.roleId, runtime: 'claude', isolationDigest } };
        assert.equal(service.claimEffect(ref, intent).ok, false);
        assert.equal((await service.claimA11IsolatedRetestDelivery(ref, { ...intent, expected: { ...intent.expected,
          isolationDigest: digest('wrong isolation') } }, current, preflight)).ok, false);
        const isolated = unwrap(await service.claimA11IsolatedRetestDelivery(ref, intent, current, preflight));
        assert.equal(isolated.execute, true);
        service.close();
        service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
        assert.equal(unwrap(await service.claimA11IsolatedRetestDelivery(ref, intent, current, preflight)).execute, false);
        const settle = (turnId: string) => service.settleEffect(ref, { key: intent.key, token: isolated.token,
          outcome: 'succeeded', evidence: 'Assigned original task in a freshly observed model turn', result: { turnId } });
        assert.equal(settle(previousTurn).ok, false);
        if (scenario === 'retest-isolated-unknown') {
          unwrap(service.settleEffect(ref, { key: intent.key, token: isolated.token, outcome: 'unknown', evidence: 'Actual delivery cannot be proven' }));
          const failed = unwrap(await service.failA11Retest(ref, resumed.key, '当前隔离送达结果无法核对。', current));
          unwrap(await service.observeA11Disposition(ref, failed.key, observation, current, { isolatedRetest: { isolationDigest } }));
          const stopping = service.lookup(ref)!.blockedRouting!;
          assert.deepEqual(stopping.options.map(choice => choice.id), ['stop']);
          assert.equal(stopping.replyRequest, undefined);
          assert.equal((await service.resumeA11Disposition(ref, resumed.key, observation, current, {})).ok, false);
          assert.equal((await service.claimA11IsolatedRetestDelivery(ref, intent, current, preflight)).ok, false);
          const stop = (binding: typeof stopping.binding) => ({ ...binding, option: 'stop' as const, provenance: {
            ...binding, source: 'delegated-chief' as const, delegationRevision: 2, reason: '送达已不确定，申请本人确认终止。' } });
          unwrap(await service.decideBlockedScopeChange(ref, stop(stopping.binding), current));
          const confirmation = service.lookup(ref)!.blockedRouting!;
          assert.notEqual(confirmation.binding.requestId, stopping.binding.requestId);
          assert.equal(confirmation.decision, undefined);
          assert.deepEqual(confirmation.options.map(choice => choice.id), ['stop']);
          assert.equal((await service.decideBlockedScopeChange(ref, stop(confirmation.binding), current)).ok, false);
          unwrap(await service.decideBlockedScopeChange(ref, { ...confirmation.binding, option: 'stop', provenance: { source: 'customer' } }, current));
          assert.deepEqual(service.apply({ ...address, ref, turn: 2, entry: 12 }), { terminal: 'blocked', entry: 13 });
          return;
        }
        unwrap(settle(retestTurn));
        assert.equal((await childReport(child, previousTurn, 'old-retest-report', 'Old completion', [], 'completed', resumed.key)).ok, false);
      }
      const observe = async (patch: Partial<Parameters<typeof service.recordImplementationSelfTest>[1]['observation']> = {}) =>
        service.recordImplementationSelfTest(ref, { task: child.task, observation: { argv: ['node', selfTestOp, file], roleId: child.roleId,
          cwd: project, turnId: retestTurn, toolCallId: 'new-real-self-check', reviewedBy: 'fixture-operator', outcome: { exitCode: 0 },
          writeAuditPassed: true, process: { started: true, transport: { kind: 'bundled-node', executable: process.execPath, argv: [selfTestOp, file] } },
          ...patch } }, current);
      assert.equal((await observe({ turnId: workerTurn })).ok, false);
      assert.equal((await observe({ toolCallId: 'ordinary-empty-audit' })).ok, false);
      assert.equal(service.lookup(ref)?.a11Disposition?.retest?.failure?.assertionFailure, false);
      assert.equal((await observe({ toolCallId: 'wrong-transport', strictAudit: { status: 'passed', digest: digest('fixture audit') },
        process: { started: true, transport: { kind: 'bundled-node', executable: process.execPath, argv: [file] } } })).ok, false);
      const actual = { strictAudit: { status: 'passed' as const, digest: digest('fixture strict audit') } };
      if (defect) {
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));
        const result = spawnSync(process.execPath, ['--test', file], { cwd: project, encoding: 'utf8', env });
        assert.equal(result.status, 1);
        assert.match(result.stdout, /ERR_ASSERTION/);
        assert.equal((await observe({ ...actual, outcome: { exitCode: 1 },
          output: { stdout: result.stdout, stderr: result.stderr, stdoutTruncated: false, stderrTruncated: false } })).ok, false);
        assert.equal(service.lookup(ref)?.a11Disposition?.retest?.failure?.assertionFailure, true);
        reportKey = 'same-candidate-real-assertion';
        unwrap(await childReport(child, retestTurn, reportKey, 'Candidate timing assertion failed.',
          ['new-real-self-check'], 'blocked', parked.key));
        reviewTurn = 'operator-verifies-real-defect';
        let finish = model(parent, 'a11-wake:' + child.taskId + ':report:' + reportKey, reviewTurn);
        const repair = (defectNote?: string) => service.submitCapability(ref, { ...address, key: 'after-real-assertion',
          source: { ...closeEvent.source, originId: reviewTurn }, input: { kind: 'task-closed', task: child.task,
            reportKey: 'report:' + reportKey, outcome: 'rework', tipOid: childOid, defectNote } }, current);
        assert.equal((await repair('only a nonzero exit')).ok, false);
        const rework = await repair('new-real-self-check Native Node assertion observed actual duration instead of expected timing.');
        finish();
        if (scenario === 'retest-exhausted') {
          assert.equal(rework.ok ? undefined : rework.code, 'workflow-a11-implementation-rework-exhausted');
          const scope = service.lookup(ref)!.blockedRouting!;
          assert.deepEqual(scope.options.map(option => option.id), ['stop']);
          assert.match(scope.reason, /返工额度已用尽/);
          assert.equal((await service.resumeA11Disposition(ref, parked.key, observation, current, {})).ok, false);
          return;
        }
        unwrap(rework);
        assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.taskId === child.taskId)?.outcome, 'rework');
        reviewTurn = 'operate-original-authorized-rework';
        finish = model(parent, 'a11-progress:' + child.taskId + ':after-real-assertion', reviewTurn);
        unwrap(await service.submitCapability(ref, { ...workerRequest, key: 'a11-dispatch:' + parent.taskId + ':defect-code-rework', source: { ...closeEvent.source, originId: reviewTurn },
          input: { kind: 'implementation-dispatch', workItemId: 'worker', roleId: 'worker', requestId: 'defect-code-rework',
            rework: true, text: 'Correct the independently verified candidate defect' } }, current));
        finish();
        assert.equal(service.lookup(ref)?.pendingTasks?.findLast(task => task.workItemId === 'worker')?.task.executionAttempt, 2);
        return;
      }
      const passingRun = run(project, ['node', '--test', file]);
      assert.equal(passingRun.outcome.exitCode, 0);
      const observedRun = { ...actual, ...passingRun };
      const receipt = unwrap(await observe(observedRun));
      assert.deepEqual(unwrap(await observe(observedRun)), receipt);
      assert.equal((await childReport(child, workerTurn, 'late-old-retest', 'Old role replay.', [], 'completed', parked.key)).ok, false);
      reportKey = 'worker-retested';
      unwrap(await childReport(child, retestTurn, reportKey, 'Completed same candidate ' + childOid,
        [claim('new-real-self-check', candidateCase)], 'completed', activeRetestKey));
      reviewTurn = 'operations-retest-review';
      settleReview = model(parent, 'a11-wake:' + child.taskId + ':report:' + reportKey, reviewTurn);
      if (scenario === 'retest-wait') {
        settleReview();
        await write(criteria.path, 'Drift after formal handback');
        const checkAgain: DurableCapabilityEvent = { ...closeEvent, key: 'close-retest-with-drift',
          source: { ...closeEvent.source, originId: reviewTurn }, input: { kind: 'task-closed', task: child.task,
            reportKey: 'report:' + reportKey, outcome: 'accepted', tipOid: childOid } };
        const waiting = unwrap(await park(checkAgain));
        assert.equal(waiting.key, parked.key);
        assert.equal(waiting.standardState, 'drifted');
        assert.equal(waiting.retest?.pendingReportReview, true);
        assert.equal(waiting.resumeExhausted, true);
        const freshScope = service.lookup(ref)!.blockedRouting!;
        assert.equal(freshScope.binding.generation, waiting.generation);
        assert.deepEqual(freshScope.origin.task, child.task);
        assert.deepEqual(freshScope.options.map(option => option.id), ['stop']);
        assert.match(freshScope.reason, /已保存当期正式回交/);
        assert.equal(freshScope.decision, undefined);
        assert.equal(freshScope.reply, undefined);
        assert.equal(freshScope.replyRequest, undefined);
        service.close();
        service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
        assert.deepEqual(service.lookup(ref)?.blockedRouting, freshScope);
        const history = service.listCapabilityEvents(ref).map(row => row.event.input.kind);
        assert.ok(history.lastIndexOf('blocked-scope-decided') < history.lastIndexOf('a11-disposition-resumed'));
        assert.ok(history.includes('blocked-scope-replied'));
        const decision = { ...freshScope.binding, option: 'wait' as const, provenance: { ...freshScope.binding,
          source: 'delegated-chief' as const, delegationRevision: 2, reason: '已核对新卡，等待原签发文件恢复。' } };
        assert.equal((await service.decideBlockedScopeChange(ref, decision, () => false)).ok, false);
        assert.equal((await service.decideBlockedScopeChange(ref, decision, current)).ok, false);
        assert.equal(service.lookup(ref)?.blockedRouting?.decision, undefined);
        await write(criteria.path, 'Another observation after the fresh wait');
        unwrap(await service.observeA11Disposition(ref, parked.key, observation, current, {}));
        const updatedScope = service.lookup(ref)!.blockedRouting!;
        assert.notEqual(updatedScope.binding.requestId, freshScope.binding.requestId);
        assert.equal(updatedScope.decision, undefined);
        assert.equal(updatedScope.reply, undefined);
        await write(criteria.path, criteriaText);
        unwrap(await service.observeA11Disposition(ref, parked.key, observation, current, {}));
        const ready = unwrap(await service.resumeA11Disposition(ref, parked.key, observation, current, {}));
        assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.taskId === child.taskId)?.report?.key, 'report:' + reportKey);
        assert.equal(service.listEffects(ref, 'model-send').filter(effect => effect.intent.key === 'model:a11-resume:' + parked.key).length, 1);
        assert.ok(ready.retest?.reportReviewGeneration);
        reviewTurn = 'operations-retest-review-restored';
        settleReview = model(parent, 'a11-wake:' + child.taskId + ':report:' + reportKey + ':review:' + ready.retest.reportReviewGeneration, reviewTurn);
      }
      assert.equal(git(project, 'rev-parse', 'HEAD'), childOid);
      assert.equal(digest(await readFile(join(project, '.git', 'index'))), observation.indexDigest);
      assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.taskId === child.taskId)?.task.executionAttempt, child.task.executionAttempt);
    } else if (optedIn && index === 1 && !prepRework) {
      const path = 'src/race/extra-receipt.txt';
      const beforeIndex = digest(await readFile(join(project, '.git', 'index')));
      const writeIntent = { ...address, key: 'file:extra-receipt', kind: 'task-write' as const, task: child.task,
        expected: { paths: [path], operation: 'write', contentSha256: digest('historical receipt') } };
      const written = unwrap(service.claimEffect(ref, writeIntent));
      const generated = await write(path, 'historical receipt');
      unwrap(service.settleEffect(ref, { key: written.key, token: written.token, outcome: 'succeeded', evidence: 'Actual test fixture file write' }));
      const staged = { ...address, key: 'git-add:v2:' + digest(path), kind: 'task-write' as const, task: child.task,
        expected: { head: childOid, branch, indexDigest: beforeIndex, paths: [path] } };
      const rejected = service.claimEffect(ref, staged);
      assert.equal(rejected.ok ? undefined : rejected.code, 'workflow-implementation-already-committed');
      assert.equal(digest(await readFile(join(project, '.git', 'index'))), beforeIndex);
      git(project, 'add', '--', path);
      const afterIndex = digest(await readFile(join(project, '.git', 'index')));
      settleReview();
      const originalParent = await childReport(parent, reviewTurn, 'blocked-operator', 'Real Git blocked close', [], 'blocked');
      unwrap(originalParent);
      service.close();
      const reopened = new DurableLedger(dataDir);
      reopened.transaction(() => reopened.saveEffect(ref.instanceId, { intent: staged, state: 'succeeded', token: 'historical-stage',
        result: { key: staged.key, token: 'historical-stage', outcome: 'succeeded', evidence: 'Historical R15 Git stage fixture',
          result: { beforeIndex, afterIndex, afterBranch: branch, afterHead: childOid, exitCode: '0' } } }));
      reopened.close();
      service = new DurableWorkflowService(dataDir, legacyPathAPresetRoot);
      if (scenario === 'stop') {
        git(project, 'switch', '--detach', childOid);
        await service.prepareA11BlockedReduction({ ...address, ref, turn: 1, entry: 12 });
        assert.equal(service.lookup(ref)?.a11Disposition?.parentReport?.key, 'report:blocked-operator');
      }
      const observation: DurableA11GitObservation = { head: childOid, ...(scenario === 'stop' ? {} : { branch }), indexDigest: afterIndex,
        stagedPaths: [path], untrackedPaths: [], trackedDirty: false, reason: '已核实有额外暂存。', files: [generated], worktreeDigest: digest(generated.sha256) };
      const parking = unwrap(await service.parkA11Disposition(ref, { childTask: child.task, observation }, current));
      assert.equal(parking.recovery?.addEffectKey, staged.key);
      assert.equal(parking.parentReport?.key, 'report:blocked-operator');
      assert.deepEqual(service.apply({ ...address, ref, turn: 1, entry: 12 }), { entry: 12 });
      assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.taskId === parent.taskId)?.report?.key, 'report:blocked-operator');
      assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.workItemId === roleIds[0] && task.state === 'accepted')?.state, 'accepted');
      assert.equal((await service.submitCapability(ref, { ...workerRequest, key: 'new-while-parked' }, current)).ok, false);
      if (scenario === 'stop') {
        const old = service.lookup(ref)!.blockedRouting!.binding;
        await write(criteria.path, 'Actual standard drift');
        const changed = await service.decideBlockedScopeChange(ref, { ...old, option: 'stop', provenance: { source: 'customer' } }, current);
        assert.equal(changed.ok, false);
        assert.equal(service.lookup(ref)?.a11Disposition?.standardState, 'drifted');
        const drifted = service.lookup(ref)!.blockedRouting!.binding;
        await write(criteria.path, 'Different actual standard drift');
        assert.equal((await service.decideBlockedScopeChange(ref, { ...drifted, option: 'wait', provenance: { source: 'customer' } }, current)).ok, false);
        const wait = service.lookup(ref)!.blockedRouting!.binding;
        unwrap(await service.decideBlockedScopeChange(ref, { ...wait, option: 'wait', provenance: { source: 'customer' } }, current));
        const stop = unwrap(await service.requestA11DispositionStop(ref, parking.key, current));
        assert.equal(stop.confirmation, 'stop');
        const stopCard = service.lookup(ref)!.blockedRouting!;
        assert.equal(stopCard.replyRequest, undefined);
        const cancelled = stopCard.binding;
        assert.equal((await service.decideBlockedScopeChange(ref, { ...cancelled, kind: 'reply', text: '停止',
          provenance: { source: 'customer' } }, current)).ok, false);
        unwrap(await service.decideBlockedScopeChange(ref, { ...cancelled, option: 'wait', provenance: { source: 'customer' } }, current));
        const requestedAgain = unwrap(await service.requestA11DispositionStop(ref, parking.key, current));
        assert.equal(requestedAgain.generation, stop.generation + 1);
        const confirm = service.lookup(ref)!.blockedRouting!.binding;
        unwrap(await service.decideBlockedScopeChange(ref, { ...confirm, option: 'stop', provenance: { source: 'customer' } }, current));
        assert.deepEqual(service.apply({ ...address, ref, turn: 2, entry: 12 }), { terminal: 'blocked', entry: 13 });
        assert.equal(git(project, 'diff', '--cached', '--name-only'), path);
        assert.equal(await readFile(join(project, path), 'utf8'), 'historical receipt');
        return;
      }
      const intendedIndex = scenario === 'manual' ? '1'.repeat(64) : beforeIndex;
      const recoveryIntent = { ...address, key: 'a11-index-recovery:' + parking.key, kind: 'a11-index-recovery' as const, task: child.task,
        expected: { branch, head: childOid, beforeIndex: afterIndex, afterIndex: intendedIndex, paths: [path], worktreeDigest: observation.worktreeDigest!,
          lockPid: '100', lockFileId: 'fixture-index-lock' } };
      assert.equal(service.claimEffect(ref, recoveryIntent).ok, false, 'must call trusted recovery entry');
      const claim = unwrap(await service.claimA11RecoveryEffect(ref, recoveryIntent, current));
      const decision = service.lookup(ref)!.blockedRouting!.binding;
      assert.equal((await service.decideBlockedScopeChange(ref, { ...decision, option: 'stop', provenance: { source: 'customer' } }, current)).ok, false);
      if (scenario === 'manual') {
        unwrap(service.settleEffect(ref, { key: claim.key, token: claim.token, outcome: 'unknown', evidence: 'Fixture uncertain original index outcome' }));
        unwrap(await service.decideBlockedScopeChange(ref, { ...decision, option: 'wait', provenance: { source: 'customer' } }, current));
      }
      git(project, 'restore', '--staged', '--', path);
      const result = { branch, head: childOid, indexDigest: scenario === 'manual' ? digest(await readFile(join(project, '.git', 'index'))) : beforeIndex,
        worktreeDigest: observation.worktreeDigest! };
      if (scenario === 'recovery') {
        unwrap(service.settleEffect(ref, { key: claim.key, token: claim.token, outcome: 'succeeded', evidence: 'Fixture verified post-state', result }));
        assert.equal((await service.decideBlockedScopeChange(ref, { ...decision, option: 'stop', provenance: { source: 'customer' } }, current)).ok, false);
      }
      const clean: DurableA11GitObservation = { ...observation, ...result, stagedPaths: [], untrackedPaths: [path], reason: '工作区已保留回执。' };
      const restored = unwrap(await service.resumeA11Disposition(ref, parking.key, clean, current));
      assert.equal(restored.recoveryMode, scenario === 'manual' ? 'manual' : 'native');
      assert.equal(service.listEffects(ref, 'a11-index-recovery').at(-1)?.state, scenario === 'manual' ? 'unknown' : 'succeeded');
      assert.equal(service.lookup(ref)?.blockedRouting, undefined);
      assert.equal(service.lookup(ref)?.pendingTasks?.find(task => task.taskId === parent.taskId)?.report, undefined);
      assert.equal(unwrap(await childReport(parent, reviewTurn, 'blocked-operator', 'Real Git blocked close', [], 'blocked')).state, 'ignored');
      const newTurn = 'worker-original-recovery';
      model(child, 'a11-resume:' + parking.key, newTurn)();
      assert.equal(unwrap(service.claimEffect(ref, { ...address, task: child.task, kind: 'model-send', key: 'model:a11-resume:' + parking.key,
        expected: { roleId: child.roleId, runtime: 'claude' } })).execute, false);
      assert.equal((await childReport(child, workerTurn, 'old-child-forged', 'Was not sent', [], 'completed', parking.key)).ok, false);
      assert.equal((await childReport(child, newTurn, 'missing-recovery-binding', 'Was not bound')).ok, false);
      reportKey = 'worker-recovered';
      unwrap(await childReport(child, newTurn, reportKey, 'Real recovered report using application self-check', [], 'completed', parking.key));
      reviewTurn = 'operations-recovery-review';
      settleReview = model(parent, 'a11-wake:' + child.taskId + ':report:' + reportKey, reviewTurn);
      assert.equal(await readFile(join(project, path), 'utf8'), 'historical receipt');
    }
    const source = { ...childRequest.source, originId: reviewTurn };
    const close = await service.submitCapability(ref, { ...address, source, key: 'close-' + index,
      input: { kind: 'task-closed', task: child.task, reportKey: 'report:' + reportKey, outcome: 'accepted', tipOid: childOid } }, current);
    unwrap(close);
    accepted.push({ child, childOid });
    if (index === 0) {
      assert.deepEqual(service.apply({ ...address, ref, turn: 0, entry: 12 }), { entry: 12 });
      unwrap(await service.submitCapability(ref, { ...workerRequest, source }, current));
      if (scenario === 'retest-exhausted') {
        settleReview();
        for (const attempt of [1, 2]) {
          const prior = service.lookup(ref)!.pendingTasks!.findLast(task => task.workItemId === 'worker')!;
          assert.equal(prior.task.executionAttempt, attempt);
          const report = 'budget-original-' + attempt;
          model(prior, prior.taskId, 'original-worker-' + attempt)();
          unwrap(await childReport(prior, 'original-worker-' + attempt, report, 'Earlier code delivery not ready.', [], 'blocked'));
          const earlierReview = 'original-review-' + attempt;
          const finishing = model(parent, 'a11-wake:' + prior.taskId + ':report:' + report, earlierReview);
          const earlierClose = 'earlier-close-' + attempt;
          unwrap(await service.submitCapability(ref, { ...address, source: { ...source, originId: earlierReview }, key: earlierClose,
            input: { kind: 'task-closed', task: prior.task, reportKey: 'report:' + report, outcome: 'rework' } }, current));
          finishing();
          const progress = 'original-progress-' + attempt;
          const next = model(parent, 'a11-progress:' + prior.taskId + ':' + earlierClose, progress);
          unwrap(await service.submitCapability(ref, { ...workerRequest, key: 'a11-dispatch:' + parent.taskId + ':earlier-' + attempt, source: { ...source, originId: progress },
            input: { kind: 'implementation-dispatch', workItemId: 'worker', roleId: 'worker', requestId: 'earlier-' + attempt,
              rework: true, text: 'Original implementation rework' } }, current));
          next();
        }
      }
    }
    settleReview();
    if (index === 1) {
      const receipt = await childReport(parent, reviewTurn, 'aggregate', 'Final ' + childOid,
        accepted.flatMap(row => [row.child.taskId, row.childOid]));
      unwrap(receipt);
    }
  }
  assert.deepEqual(service.apply({ ...address, ref, turn: optedIn ? 2 : 1, entry: 12 }), { next: 'assess', entry: 13 });
  const advanced = service.lookup(ref)!;
  assert.equal(advanced.implementation?.task.taskId, accepted[1]?.child.taskId);
  assert.equal(advanced.pendingTasks?.find(task => task.taskId === parent.taskId)?.aggregate?.entries.length, 2);
  if (prepRework) {
    const ready = async () => ({ ok: true as const, value: true as const });
    const observed = unwrap(await service.prepareWorkflowDispatch(ref, ready));
    const original = observed.acceptanceWorkspace!;
    const record = (path: string) => service.recordAcceptancePreparation(ref, { prepareKey: original.prepareKey, basis: original.basis,
      result: { kind: 'candidate-defect', stage: 'entry', code: 'static-entry-rejected', reason: '实际入口未通过预览安全核验。',
        candidate: { state: 'verified', oid: original.basis.candidateOid, branch }, paths: [{ path, state: 'present' }] } }, current);
    const noWriteProof = unwrap(await record('env/entry.mjs'));
    assert.equal(noWriteProof.rework, undefined);
    assert.deepEqual(service.lookup(ref)?.blockedRouting?.options.map(option => option.id), ['wait', 'stop']);
    const replyRequest = service.lookup(ref)!.blockedRouting!.replyRequest!;
    unwrap(await service.decideBlockedScopeChange(ref, { ...replyRequest, kind: 'reply',
      text: '请说明准备条件中哪项缺少真实证据。', provenance: { source: 'customer' } }, current));
    const prepReply = service.lookup(ref)!.blockedRouting!.reply!;
    assert.deepEqual(prepReply.target, original.basis.assessmentTask);
    const replyIntent = blockedReplyEffect(prepReply);
    assert.equal(service.claimEffect(ref, { ...replyIntent, key: 'model:' + prepReply.target.taskId }).ok, false,
      'the informational delivery does not permit formal A12b dispatch');
    const claimed = unwrap(service.claimEffect(ref, replyIntent));
    unwrap(service.settleEffect(ref, { key: claimed.key, token: claimed.token, outcome: 'unknown',
      evidence: 'Fixture did not receive a model acknowledgement' }));
    const unresolved = unwrap(service.claimEffect(ref, replyIntent));
    assert.equal(unresolved.execute, false);
    assert.equal(unresolved.state, 'unknown');
    const scoped = unwrap(await record('index.html'));
    const oldOwner = accepted[0]!.child;
    assert.equal(scoped.generation, noWriteProof.generation + 1);
    assert.deepEqual(scoped.rework?.ownerTask, oldOwner.task);
    assert.deepEqual(scoped.rework?.writeEffectKeys, ['file:original-entry']);
    assert.deepEqual(scoped.rework?.paths, ['index.html']);
    assert.equal(scoped.rework?.inherited[0]?.taskId, accepted[1]?.child.taskId);
    const card = service.lookup(ref)!.blockedRouting!;
    unwrap(await service.decideBlockedScopeChange(ref, { ...card.binding, option: 'rework', provenance: { source: 'customer' } }, current));
    assert.equal((await record('env/entry.mjs')).ok, false, 'committed rework wins against a later observation');
    assert.deepEqual(service.apply({ ref, stepId: 'assess', turn: 0, entry: 13 }), { next: 'revise-implementation', entry: 14 });
    assert.deepEqual(service.apply({ ref, stepId: 'revise-implementation', turn: 0, entry: 14 }), { next: 'implement', entry: 15 });
    const opened = unwrap(await service.prepareWorkflowDispatch(ref));
    assert.equal(opened.attempt, 2);
    assert.deepEqual(opened.implementationItems, [{ id: 'env-owner', roleId: 'env-owner', paths: ['index.html'] }]);
    assert.equal(opened.implementationRepair?.inherited[0]?.taskId, accepted[1]?.child.taskId);
    const newParent = opened.pendingTasks!.find(task => task.capability === 'operations-implementation' && task.attempt === 2)!;
    const repairAddress = { ...address, attempt: 2 };
    const repairParentTurn = 'actual-a11-repair-parent';
    model(newParent, newParent.taskId, repairParentTurn)();
    const dispatchRepair: DurableCapabilityEvent = { ...repairAddress, key: 'a11-dispatch:' + newParent.taskId + ':entry-fix',
      source: { roleId: newParent.roleId, originId: repairParentTurn, parentTaskId: newParent.taskId },
      input: { kind: 'implementation-dispatch', roleId: 'env-owner', workItemId: 'env-owner', requestId: 'entry-fix',
        text: '修正已定位的入口。', modulePaths: ['index.html'], rework: true } };
    for (const change of [{ rework: false }, { roleId: 'worker' }, { modulePaths: ['env/'] }]) {
      assert.equal((await service.submitCapability(ref, { ...dispatchRepair, input: { ...dispatchRepair.input, ...change } as typeof dispatchRepair.input }, current)).ok, false);
    }
    unwrap(await service.submitCapability(ref, dispatchRepair, current));
    const repairChild = service.lookup(ref)!.pendingTasks!.find(task => task.workItemId === 'env-owner' && task.attempt === 2)!;
    assert.deepEqual(service.taskGitScope(ref, repairChild.taskId, repairChild.roleId)?.paths, ['index.html']);
    const repairTurn = 'actual-a11-repair-owner';
    model(repairChild, repairChild.taskId, repairTurn)();
    await write('index.html', '<body>Fixed entry</body>\n');
    git(project, 'add', '--', 'index.html');
    const markers = { marker: 'ANS fixture repair marker', diffDigest: digest(git(project, 'diff', '--cached', '--binary')) };
    const commit = unwrap(service.claimEffect(ref, { ...repairAddress, kind: 'task-commit', key: 'task-commit:' + repairChild.taskId,
      task: repairChild.task, expected: { paths: ['index.html'], branch, head: original.basis.candidateOid, ...markers } }));
    git(project, '-c', 'user.name=ANS test', '-c', 'user.email=ans-test@example.invalid', 'commit', '-m', 'Fix verified entry', '-m', markers.marker);
    const fixed = git(project, 'rev-parse', 'HEAD');
    unwrap(service.settleEffect(ref, { key: commit.key, token: commit.token, outcome: 'succeeded',
      evidence: 'Fixture repair actual commit.', result: { oid: fixed, diffDigest: markers.diffDigest } }));
    const argv = ['node', '--check', 'env/entry.mjs'];
    const actual = run(project, argv);
    assert.equal(actual.outcome.exitCode, 0);
    unwrap(await service.recordImplementationSelfTest(ref, { task: repairChild.task, observation: {
      argv, roleId: repairChild.roleId, turnId: repairTurn, toolCallId: 'new-entry-self-test', cwd: project,
      reviewedBy: 'fixture-operator', writeAuditPassed: true, ...actual,
    } }, current));
    unwrap(await childReport(repairChild, repairTurn, 'fixed-entry', 'New actual candidate and self-test',
      [claim('new-entry-self-test', 'syntax:env/entry.mjs')]));
    const finalTurn = 'convener-entry-fix-review';
    model(newParent, 'a11-wake:' + repairChild.taskId + ':report:fixed-entry', finalTurn)();
    unwrap(await service.submitCapability(ref, { ...repairAddress, key: 'close-entry-fix',
      source: { roleId: newParent.roleId, originId: finalTurn, parentTaskId: newParent.taskId },
      input: { kind: 'task-closed', task: repairChild.task, reportKey: 'report:fixed-entry', outcome: 'accepted', tipOid: fixed } }, current));
    const inherited = accepted[1]!;
    unwrap(await childReport(newParent, finalTurn, 'accepted-entry-fix', 'Final ' + fixed,
      [repairChild.taskId, fixed, inherited.child.taskId, inherited.childOid]));
    assert.deepEqual(service.apply({ ...repairAddress, ref, entry: 15, turn: 0 }), { next: 'assess', entry: 16 });
    const newAssessment = unwrap(await service.prepareWorkflowDispatch(ref, ready)).acceptanceWorkspace!;
    assert.equal(newAssessment.basis.candidateOid, fixed);
    assert.equal(newAssessment.basis.assessmentTask.stageAttempt, 2);
    assert.notEqual(newAssessment.prepareKey, original.prepareKey);
    assert.equal((await service.recordAcceptancePreparation(ref, { prepareKey: original.prepareKey, basis: original.basis,
      result: { kind: 'not-applicable', authority: 'no-workspace-required' } }, current)).ok, false);
    assert.equal(service.listCapabilityEvents(ref).some(row => row.event.stepId === 'assess'
      && ['task-report', 'task-closed'].includes(row.event.input.kind)), false);
    return;
  }
  const blocked = await service.prepareWorkflowDispatch(ref, async target => {
    assert.equal(target.roleId, 'verifier');
    assert.equal(target.path, 'docs/quality/game-report-v1.md');
    return { ok: false, code: 'fixture-no-write', message: 'Current role does not cover docs/quality.' };
  });
  assert.equal(blocked.ok, false);
  assert.equal(service.lookup(ref)?.pendingTasks?.some(task => task.capability === 'independent-assessment'), false);
  assert.deepEqual(service.apply({ ref, stepId: 'assess', turn: 0, entry: 13 }), { terminal: 'blocked', entry: 14 });
});
