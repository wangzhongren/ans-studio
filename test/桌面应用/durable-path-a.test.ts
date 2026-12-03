import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { stringify } from "yaml";
import { A11_ISOLATED_RETEST_OPTION, ACCEPT_MISSING_EVIDENCE_OPTION, BLOCKED_SCOPE_REPLY_OPTION, createCustomerInputChannel, customerAcceptedMissingEvidenceText, DOCUMENT_REVISION_CARD_KIND, DOCUMENT_REVISION_OPTIONS, DOCUMENT_REVISION_WITHDRAW_OPTION, EXECUTION_CONTRACT_CARD_KIND, EXECUTION_CONTRACT_OPTIONS, OTHER_EVIDENCE_ACTIONS_OPTION,
  type DesktopCustomerInputFn, type DurableCustomerAnswer, type OperatorRequestPayload } from "../../app/desktop/customer-input.ts";
import { closeDocumentRevisionCard, isDocumentRevisionTurn, presentDocumentRevisionCard } from "../../app/desktop/durable-document-revision.ts";
import { desktopEvidenceHandbackReportValidator, diagnoseCollectionEvidence, evidenceAuditInstructions, readCollectionEvidence } from "../../app/desktop/durable-acceptance-workspace.ts";
import { closeBlockedScopeCard, desktopEvidenceCollectionCommandGuard, desktopEvidenceFormalReportValidator, desktopImplementationRetestGuard, desktopVerificationPreflight, observeImplementationSelfTest, openWorkflowBlockedScopeReply, preflightDesktopA11RetestDelivery, presentBlockedScopeCard, requestDesktopEvidenceFormalRecovery, reverifyDesktopEvidenceCollection,
  verificationAssessmentPrompt, verificationStandardPrompt } from "../../app/desktop/durable-blocked-routing.ts";
import { BLOCKED_SCOPE_REPLY_MODEL_PREFIX, DesktopDurableWorkflow, durableHash, durableTaskId, recordWorkflowNotice } from "../../app/desktop/durable-workflow.ts";
import { closeDesktopGraphCard, evidenceCollectionHandbackDelivery, evidenceCollectionPrompt, evidenceRevisionDispositionKey, evidenceRouteDelivery, graphImplementationTip, integrateClosedContractWork, nextOperationsDelivery, pendingDeliveryBlocksQueue, prepareDesktopGraphCard, presentExecutionContractReview, requestOperationsChild,
  recoveryDispositionShellDenial, resumeDesktopGraphCard, syncExecutionContractBaseline, workflowReviewProof } from "../../app/desktop/durable-workflow-a.ts";
import type { SessionManagerDeps } from "../../app/desktop/session/contracts/deps.ts";
import type { ActualDispatchSource, LiveSession } from "../../app/desktop/session/contracts/session-types.ts";
import { FixedWorkflowRoute, type FixedWorkflowPorts, type FixedWorkflowRefs } from "../../app/desktop/session/fixed-workflow/route.ts";
import { FixedWorkflowStageDispatch } from "../../app/desktop/session/fixed-workflow/stage-dispatch.ts";
import { sessionKey } from "../../app/desktop/session/shared/keys.ts";
import { Handback, type HandbackPorts, type HandbackRefs } from "../../app/desktop/session/handback.ts";
import { createDesktopTaskGitShellPort, createDurableGraphBaselineGitPort, durableBaselineOrigin, observeA11Git, recoverA11Index,
  verifyDurableGraphBaseline, type A11IndexExpectation, type ClaimDurableTaskGit } from "../../app/desktop/workflow-git.ts";
import { appendRoleLog, readRoleLog, ROLE_ACTIVITY_DEFAULT_LIMIT, roleLogPath } from "../../src/common/编排/role-log.ts";
import { proposalDecisionChoiceId } from "../../src/common/编排/workflow-preconditions.ts";
import { appendTaskEvent, readTaskState, taskEvent } from "../../src/common/编排/task-state.ts";
import { appendWorkflowEvent } from "../../src/common/编排/workflow-service.ts";
import { verifyImplementationRetestInputs } from "../../src/pipeline/orchestration/durable-workflow.ts";
import type { TaskHandback } from "../../src/common/编排/handback.ts";
import { DURABLE_GRAPH_ACTIVITY_CONTRACT, DURABLE_GRAPH_EXECUTOR, documentRevisionCorrectionModelKey, evidenceFormalRecoveryModelKey, evidenceHandbackModelKey, type DurableCapabilityEvent, type DurableEffectRecord,
  type DurableAcceptMissingEvidenceInput, type DurableAssessmentDisposition, type DurableA11IsolatedRetestPreflight, type DurableBlockedScopeDecisionInput, type DurableBlockedScopeReplyInput, type DurableEvidenceRef, type DurableEvidenceWorkOrder, type DurableMissingEvidenceDecisionCard, type DurablePendingTask, type DurableProjection, type DurableStandardRework,
  type DurableResult, type DurableTaskBinding } from "../../src/model/durable-workflow.ts";
import type { CustomerInputRequest, RuntimeReportSnapshotV1, ShellReviewRequest, WorkflowEvent } from "../../src/model/runtime.ts";

function unwrap<T>(result: DurableResult<T>): T {
  if (!result.ok) assert.fail(`${result.code}: ${result.message}`);
  return result.value;
}

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

for (const linked of [false, true]) test(`A11 reserves native refs and atomically reconciles the ${linked ? "linked split" : "complete"} index`, async t => {
  const temporary = path.resolve(os.tmpdir());
  const fixture = await fs.mkdtemp(path.join(temporary, "ans-a11-index-test-"));
  t.after(() => {
    assert.equal(path.dirname(fixture), temporary);
    return fs.rm(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const branch = "ans/task/r16-test";
  git(fixture, "init", "-b", linked ? "main" : branch);
  git(fixture, "config", "core.autocrlf", "false");
  git(fixture, "config", "user.name", "ANS");
  git(fixture, "config", "user.email", "ans@local");
  await fs.writeFile(path.join(fixture, ".gitignore"), ".ans/\n");
  await fs.writeFile(path.join(fixture, "implementation.txt"), "candidate\n");
  git(fixture, "add", "--", ".gitignore", "implementation.txt");
  git(fixture, "commit", "-m", "one implementation commit");
  const root = linked ? path.join(fixture, "linked") : fixture;
  if (linked) {
    git(fixture, "worktree", "add", "-b", branch, root);
    git(root, "update-index", "--split-index");
  }
  const head = git(root, "rev-parse", "HEAD");
  const alternate = git(root, "commit-tree", "HEAD^{tree}", "-p", head, "-m", "external attempt");
  git(root, "branch", "alternate", alternate);
  const index = git(root, "rev-parse", "--path-format=absolute", "--git-path", "index");
  const file = "receipt.bin";
  const original = Buffer.from([3, 127, 128, 255]);
  await fs.writeFile(path.join(root, file), original);
  git(root, "add", "--", file);
  const beforeBytes = await fs.readFile(index);
  const before = await observeA11Git(root);
  assert.deepEqual(before.stagedPaths, [file]);
  assert.equal(before.trackedDirty, false, JSON.stringify({ before,
    status: git(root, "-c", "core.fsmonitor=false", "-c", "core.ignoreStat=false", "status", "--porcelain=v1"),
    entries: git(root, "-c", "core.fsmonitor=false", "-c", "core.ignoreStat=false", "ls-files", "--stage", "-v") }));
  assert.ok(before.indexDigest && before.files?.length === 1);
  const recovery = { afterIndex: before.indexDigest, writes: before.files, paths: [file] };
  const noWrite = { projectRoot: root, branch, head, recovery, isCurrent: () => true,
    async claim(): Promise<boolean> { assert.fail("unsafe index must not claim"); },
    async settle(): Promise<boolean> { assert.fail("unsafe index must not settle"); },
    async resume(): Promise<boolean> { assert.fail("unsafe index must not resume"); },
  };
  const unknownLock = Buffer.from("external index lock");
  await fs.writeFile(`${index}.lock`, unknownLock, { flag: "wx" });
  assert.match((await recoverA11Index(noWrite)).lock ?? "", /索引锁/);
  assert.deepEqual(await fs.readFile(`${index}.lock`), unknownLock);
  assert.deepEqual(await fs.readFile(index), beforeBytes);
  await fs.unlink(`${index}.lock`);

  await fs.writeFile(path.join(root, file), Buffer.from("post-stage edit"));
  assert.equal((await recoverA11Index(noWrite)).trackedDirty, true);
  assert.deepEqual(await fs.readFile(index), beforeBytes);
  await fs.writeFile(path.join(root, file), original);
  await fs.writeFile(path.join(root, "user-file"), "external bytes");
  assert.deepEqual((await recoverA11Index(noWrite)).untrackedPaths, ["user-file"]);
  assert.deepEqual(await fs.readFile(index), beforeBytes);
  await fs.unlink(path.join(root, "user-file"));

  let expectation: A11IndexExpectation | undefined;
  let settled = false;
  let resumed = false;
  const verifyRetention = () => {
    assert.throws(() => git(root, "update-ref", `refs/heads/${branch}`, alternate, head), /lock/i);
    assert.throws(() => git(root, "symbolic-ref", "HEAD", "refs/heads/alternate"), /lock/i);
    assert.throws(() => git(root, "add", "--", file), /lock/i);
  };
  const result = await recoverA11Index({ ...noWrite,
    async claim(intent) {
      expectation = intent;
      verifyRetention();
      assert.deepEqual(await fs.readFile(index), beforeBytes);
      return true;
    },
    async settle(observation) {
      if (!observation) return false;
      assert.ok(expectation);
      verifyRetention();
      assert.equal(observation.indexDigest, expectation.afterIndex);
      assert.deepEqual(observation.untrackedPaths, [file]);
      settled = true;
      return true;
    },
    async resume(observation) {
      assert.equal(settled, true);
      assert.equal(observation.worktreeDigest, before.worktreeDigest);
      resumed = true;
      return true;
    },
  });
  assert.ok(expectation, JSON.stringify(result));
  assert.deepEqual(result.stagedPaths, []);
  assert.equal(resumed, true, JSON.stringify(result));
  assert.equal(git(root, "rev-parse", "HEAD"), head);
  assert.equal(git(root, "symbolic-ref", "--short", "HEAD"), branch);
  assert.equal(git(root, "--no-optional-locks", "status", "--porcelain"), `?? ${file}`);
  assert.deepEqual(await fs.readFile(path.join(root, file)), original);
  assert.deepEqual((await observeA11Git(root, [file])).files, before.files);
  assert.equal(git(root, "update-ref", `refs/heads/${branch}`, head, head), "");

  let replayed = false;
  const replay = await recoverA11Index({ ...noWrite, expected: expectation,
    async settle(observation) {
      assert.equal(observation?.indexDigest, expectation?.afterIndex);
      verifyRetention();
      return true;
    },
    async resume() { replayed = true; return true; },
  });
  assert.equal(replayed, true, JSON.stringify(replay));
});

for (const linked of [false, true]) test(`task Git settles failed add with unchanged ${linked ? "linked split " : ""}index`, async t => {
  const temporary = path.resolve(os.tmpdir());
  const fixture = await fs.mkdtemp(path.join(temporary, "ans-a11-staging-"));
  t.after(() => {
    assert.equal(path.dirname(fixture), temporary);
    return fs.rm(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  git(fixture, "init", "-b", "main");
  await fs.writeFile(path.join(fixture, "source.ts"), "export const source = 1;\n");
  git(fixture, "add", "--", "source.ts");
  git(fixture, "-c", "user.name=ANS", "-c", "user.email=ans@local", "commit", "-m", "baseline");
  const root = linked ? path.join(fixture, "linked") : fixture;
  if (linked) {
    git(fixture, "worktree", "add", "-b", "ans/task/staging", root);
    git(root, "update-index", "--split-index");
    assert.match(git(root, "rev-parse", "--shared-index-path"), /sharedindex\.[a-f0-9]+$/);
  }
  const indexPath = git(root, "rev-parse", "--path-format=absolute", "--git-path", "index");
  const baseline = git(root, "rev-parse", "HEAD");
  const source = path.join(root, "source.ts");
  await fs.writeFile(source, "export const source = 2;\n");
  // Keep the working file outside Git's racy-stat window before recording its staged state.
  const stableTime = new Date("2025-01-01T00:00:00Z");
  await fs.utimes(source, stableTime, stableTime);
  const readIndex = async () => {
    const shared = git(root, "rev-parse", "--path-format=absolute", "--shared-index-path");
    return { primary: await fs.readFile(indexPath), shared, sharedBytes: shared ? await fs.readFile(shared) : undefined };
  };

  type Intent = Parameters<ClaimDurableTaskGit>[0];
  const settled: { intent: Intent; outcome: string; result: Readonly<Record<string, unknown>> | undefined }[] = [];
  const records = new Map<string, string>([["git-add:r6-without-index-proof", "unknown"]]);
  let beforeProcess: (() => Promise<void>) | undefined;
  const claim: ClaimDurableTaskGit = async intent => {
    const prior = records.get(intent.key);
    assert.notEqual(prior, "unknown");
    const start = beforeProcess;
    beforeProcess = undefined;
    if (start) await start();
    return { ok: true, value: { execute: prior !== "succeeded", async finish(outcome, _evidence, result) {
      records.set(intent.key, outcome);
      settled.push({ intent, outcome, result });
    } } };
  };
  const open = () => createDesktopTaskGitShellPort(root, claim);
  const port = open();
  const original = await readIndex();
  const missing = ["source.ts", "package-lock.json"];
  const failed = await port.add(missing);
  assert.equal(failed.exitCode, 128);
  assert.match(failed.stderr, /pathspec.*package-lock\.json/);
  assert.deepEqual(await readIndex(), original);
  assert.equal(settled[0]?.outcome, "not-started");
  assert.match(settled[0]!.intent.key, /^git-add:v2:/);
  assert.equal(settled[0]!.result?.beforeIndex, settled[0]!.result?.afterIndex);
  assert.equal(settled[0]!.result?.exitCode, "128");
  assert.equal(settled[0]!.result?.afterHead, baseline);

  const reopened = open();
  assert.equal((await reopened.add(missing)).exitCode, 128);
  assert.deepEqual(await readIndex(), original);
  assert.equal(settled[1]!.intent.key, settled[0]!.intent.key);
  assert.equal((await reopened.add(["source.ts"])).exitCode, 0);
  assert.equal(settled[2]!.outcome, "succeeded");
  assert.equal(git(root, "diff", "--cached", "--name-only"), "source.ts");
  const staged = await readIndex();
  assert.equal((await reopened.add(missing)).exitCode, 128);
  assert.deepEqual(await readIndex(), staged);
  assert.equal(settled[3]!.outcome, "not-started");
  assert.notEqual(settled[3]!.intent.key, settled[0]!.intent.key);
  assert.equal(settled[3]!.result?.beforeIndex, settled[3]!.result?.afterIndex);
  assert.equal(records.get("git-add:r6-without-index-proof"), "unknown");

  // An external lock before launch prevents the claim. A lock appearing after claim prevents speculative settlement.
  const indexLock = `${indexPath}.lock`;
  await fs.writeFile(indexLock, "locked", { flag: "wx" });
  assert.match((await reopened.add(missing)).error ?? "", /index and task branch/);
  assert.equal(settled.length, 4);
  await fs.unlink(indexLock);
  beforeProcess = () => fs.writeFile(indexLock, "locked", { flag: "wx" });
  assert.notEqual((await reopened.add(missing)).exitCode, 0);
  assert.equal(settled[4]!.outcome, "unknown");
  assert.equal(settled[4]!.result?.afterIndex, undefined);
  await fs.unlink(indexLock);

  const commit = await reopened.commit(["git", "commit", "-m", "staged source"]);
  assert.equal(commit.exitCode, 0);
  assert.equal(settled[5]!.outcome, "succeeded");
  assert.equal(git(root, "rev-parse", "HEAD^"), baseline);

  // Refresh stat records before the no-op. Commit and Git can leave valid cache metadata to refresh.
  git(root, "update-index", "--refresh");
  const recordedHead = git(root, "rev-parse", "HEAD");
  const recordedEntries = git(root, "--no-optional-locks", "ls-files", "--stage", "-z");
  const recordedSource = await fs.readFile(source);
  git(root, "--no-optional-locks", "diff", "--cached", "--quiet");
  git(root, "--no-optional-locks", "diff", "--quiet");
  const recordedIndex = await readIndex();
  assert.equal((await reopened.add(["source.ts"])).exitCode, 0);
  const completed = settled.at(-1)!;
  assert.equal(completed.outcome, "succeeded");
  assert.equal(completed.result?.beforeIndex, completed.result?.afterIndex);
  assert.deepEqual(await readIndex(), recordedIndex);
  assert.equal(git(root, "rev-parse", "HEAD"), recordedHead);
  assert.equal(git(root, "--no-optional-locks", "ls-files", "--stage", "-z"), recordedEntries);
  assert.deepEqual(await fs.readFile(source), recordedSource);
  const beforeReplay = settled.length;
  assert.match((await open().add(["source.ts"])).stdout, /already recorded/);
  assert.equal(settled.length, beforeReplay);
  assert.deepEqual(await readIndex(), recordedIndex);
});

test("the same Git operation resumes after init and branch creation without repeating either effect", async t => {
  const temporary = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(temporary, "ans-v2-baseline-"));
  t.after(() => {
    assert.equal(path.dirname(root), temporary);
    return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const definitionFile = "docs/workflows/a.yaml";
  await fs.mkdir(path.dirname(path.join(root, definitionFile)), { recursive: true });
  await fs.writeFile(path.join(root, definitionFile), "name: Example\n");
  const workflowId = "dw-recover-a9";
  const token = "recorded-effect-token";
  const origin = unwrap(await durableBaselineOrigin(root, workflowId));
  assert.equal(origin.repositoryBefore, "absent");
  const resume = async () => unwrap(await createDurableGraphBaselineGitPort({
    projectRoot: root, workflowId, token, origin, definitionFile,
  }));
  let port = await resume();
  const initialized = await port.ensureRepository({ projectRoot: root, allowInit: true });
  assert.equal(initialized.ok && initialized.repository.state, "initialized");
  const foreign = await createDurableGraphBaselineGitPort({ projectRoot: root, workflowId, token: "foreign", origin, definitionFile });
  assert.equal(foreign.ok, false);
  port = await resume();
  const recovered = await port.ensureRepository({ projectRoot: root, allowInit: true });
  assert.equal(recovered.ok && recovered.repository.state, "existing");
  const ignore = await port.ensureGitignore({ projectRoot: root });
  assert.equal(ignore.ok && ignore.committed, true);
  const main = git(root, "rev-parse", "main");
  assert.equal(git(root, "rev-list", "--count", "main"), "1");
  const worktree = await port.inspectWorktree({ projectRoot: root });
  assert.ok(worktree.ok);
  assert.deepEqual(worktree.untracked, []);
  const secondDefinition = path.join(root, "docs/workflows/unselected.yaml");
  await fs.writeFile(secondDefinition, "name: Unselected\n");
  const other = await port.inspectWorktree({ projectRoot: root });
  assert.ok(other.ok);
  assert.deepEqual(other.untracked, ["docs/workflows/unselected.yaml"]);
  await fs.unlink(secondDefinition);
  const branch = await port.prepareTaskBranch({ projectRoot: root, workflowId, base: "main", allowReuse: false });
  assert.equal(branch.ok && branch.reused, false);
  port = await resume();
  const replay = await port.prepareTaskBranch({ projectRoot: root, workflowId, base: "main", allowReuse: false });
  assert.equal(replay.ok && replay.reused, true);
  assert.equal(git(root, "rev-list", "--count", "main"), "1");
  assert.deepEqual(unwrap(await verifyDurableGraphBaseline(root, workflowId, token, origin)), {
    branch: `ans/task/${workflowId}`, oid: main,
  });
  git(root, "add", "--", definitionFile);
  const tracked = await port.inspectWorktree({ projectRoot: root });
  assert.ok(tracked.ok);
  assert.equal(tracked.trackedChanges, 1);
});

test("workflow cards acknowledge only explicit offered choices after actual durable persistence", async () => {
  const receipts: DurableCustomerAnswer[] = [];
  const ids: string[] = [];
  const open = () => {
    const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: payload => { ids.push(payload.id); } });
    const answer = channel.customerInput({
      kind: "choice", cardKind: "appointment", title: "Appoint the current roles", flowId: "example", multiple: true,
      options: [{ id: "worker", label: "Worker" }, { id: "reviewer", label: "Reviewer" }],
    }, { roleId: "chief", requestId: "dw-card-same", projectRoot: "/fixture", governanceModel: "trio",
      persistWorkflowDecision: async selected => { receipts.push(selected); return { ok: true, decisionId: "saved-appointment" }; } });
    return { channel, answer };
  };
  const prior = open();
  const response = (decision: unknown) => ({ id: "dw-card-same", decision });
  assert.equal((await prior.channel.respondDurable(response({ kind: "choice", cancelled: true })))?.ok, false);
  assert.equal((await prior.channel.respondDurable(response({ kind: "choice", selected: ["foreign"] })))?.ok, false);
  prior.channel.rejectAllPending("window closed");
  await prior.answer;
  assert.equal(receipts.length, 0);
  const current = open();
  assert.deepEqual(ids, ["dw-card-same", "dw-card-same"]);
  assert.equal((await current.channel.respondDurable(response({ kind: "choice", selected: ["worker"] })))?.ok, true);
  assert.deepEqual(receipts, [{ kind: "choice", selected: ["worker"], acknowledged: undefined }]);
  assert.equal((await current.answer)?.outcome, "answered");
});

test("execution-contract host baseline proves the physical branch and reconciles only its original attempt", async t => {
  const temporary = path.resolve(os.tmpdir());
  const projectRoot = await fs.mkdtemp(path.join(temporary, "ans-contract-baseline-"));
  t.after(() => {
    assert.equal(path.dirname(projectRoot), temporary);
    return fs.rm(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const ref = { projectId: "fixture", instanceId: "dw-contract-baseline", definitionId: "path-a", definitionVersion: 12,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const view: DurableProjection = { ref, projectRoot, engine: "healthy", status: "waiting", schema: 2, definitionName: "Contract",
    stepId: "baseline", stepName: "Baseline", action: "establish-execution-contract-baseline", attempt: 1,
    metadata: { runtime: "pi" }, pendingFacts: 0 };
  const permit = { key: "git:execution-contract-baseline:fixture", branch: "ans/task/" + ref.instanceId, stepId: view.stepId,
    attempt: 1, entry: 6, approvalDigest: "c".repeat(64), contractSha256: "d".repeat(64), documents: [] };
  let effect: DurableEffectRecord | undefined;
  let signed = false;
  let acknowledgements = 0;
  const durable = { store: async () => ({
    executionContractBaselinePermit: async (_: typeof ref, current: () => boolean) => signed && current()
      ? { ok: true, value: permit } : { ok: false, code: "unapproved", message: "Not signed" },
    listEffects: () => effect ? [effect] : [],
    claimExecutionContractBaseline: async (_: typeof ref, input: typeof permit & { repositoryBefore: string; mainBefore: string }, current: () => boolean) => {
      assert.ok(current());
      assert.deepEqual([input.repositoryBefore, input.mainBefore], ["absent", ""]);
      const execute = !effect;
      effect ??= { intent: { key: permit.key, kind: "baseline", stepId: view.stepId, attempt: 1,
        expected: { repositoryBefore: input.repositoryBefore, mainBefore: input.mainBefore } }, token: "baseline-original-token", state: "claimed" };
      return { ok: true, value: { key: permit.key, token: effect.token, state: effect.state, execute } };
    },
    settleExecutionContractBaseline: async (_: typeof ref, receipt: NonNullable<DurableEffectRecord["result"]>, current: () => boolean) => {
      assert.ok(current());
      assert.equal(receipt.token, effect!.token);
      assert.equal(receipt.outcome, "succeeded");
      assert.deepEqual(receipt.result, { branch: permit.branch, oid: git(projectRoot, "rev-parse", "refs/heads/main") });
      acknowledgements++;
      effect = { ...effect!, state: "succeeded", result: receipt };
      return { ok: true, value: view };
    },
  }) } as unknown as DesktopDurableWorkflow;
  assert.equal((await syncExecutionContractBaseline(durable, view, () => true)).ok, false);
  await assert.rejects(fs.lstat(path.join(projectRoot, ".git")), { code: "ENOENT" });
  signed = true;
  unwrap(await syncExecutionContractBaseline(durable, view, () => true));
  const main = git(projectRoot, "rev-parse", "refs/heads/main");
  assert.equal(git(projectRoot, "symbolic-ref", "--short", "HEAD"), permit.branch);
  assert.equal(git(projectRoot, "rev-parse", "HEAD"), main);
  effect = { ...effect!, state: "unknown", result: undefined };
  unwrap(await syncExecutionContractBaseline(durable, view, () => true));
  assert.equal(acknowledgements, 2);
  assert.equal(git(projectRoot, "rev-list", "--count", "refs/heads/main"), "1");
});

test("execution-contract card freezes the approved object and returns exact customer feedback", async () => {
  const ref = { projectId: "fixture", instanceId: "dw-contract", definitionId: "path-a", definitionVersion: 12,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const contract = { schemaVersion: 1 as const, objectives: ["添加模块"], outOfScope: [], roles: [], workItems: [], acceptance: [] };
  const generated = { roles: [], roster: [], writeSets: [], workItems: [], acceptance: [], contractSha256: durableHash(JSON.stringify(contract)) };
  const review = { requestId: "contract-review", generation: 1, digest: "b".repeat(64), contract, contractSha256: generated.contractSha256,
    generated, artifact: { path: "artifact/contract.json", sha256: generated.contractSha256 } };
  const requirement = { inputId: "native-customer", text: "  请添加模块。\n保留原文。", digest: "c".repeat(64), runtime: "demo" };
  const view: DurableProjection = { ref, engine: "healthy", status: "waiting", schema: 2, definitionName: "Contract",
    projectRoot: "/fixture", stepId: "sign", stepName: "Sign", action: "confirm-execution-contract", attempt: 1,
    metadata: { runtime: "demo" }, flowId: "fixture", pendingFacts: 0,
    executionContract: { profile: "execution-contract/v1", state: "awaiting-approval", requirement, review } };
  let live = view, activations = 0;
  const saved: unknown[] = [];
  const durable = { store: async () => ({ lookup: () => live,
    decideExecutionContract: async (target: typeof ref, decision: unknown, current: () => boolean) => {
      assert.deepEqual(target, ref); assert.equal(current(), true);
      saved.push(decision);
      return { ok: true, value: { key: "exact-approval-effect", state: "pending" } };
    } }), activate: () => { activations++; } } as unknown as DesktopDurableWorkflow;
  const presented: OperatorRequestPayload[] = [];
  const channel = () => createCustomerInputChannel({ operatorId: "actual-customer", presenter: card => { presented.push(card); } });
  const attach = async (input: ReturnType<typeof channel>) => {
    assert.equal(await presentExecutionContractReview(durable, view, { customer: input.customerInput, isRegistered: () => true }), true);
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    const first = channel();
    await attach(first);
    await attach(first);
    assert.equal(presented.length, 1);
    const card = presented[0]!;
    assert.equal(card.request.cardKind, EXECUTION_CONTRACT_CARD_KIND);
    assert.ok(card.request.preview?.includes(requirement.text));
    const selected = { id: card.id, decision: { kind: "choice", selected: [EXECUTION_CONTRACT_OPTIONS[0]] } };
    assert.equal((await first.respondDurable(selected, () => false))?.ok, false);
    live = { ...view, executionContract: { ...view.executionContract!, review: { ...review, digest: "d".repeat(64) } } };
    assert.equal((await first.respondDurable(selected, () => true))?.expired, true);
    assert.equal(saved.length, 0);
    closeDesktopGraphCard(durable, view.projectRoot);
    live = view;
    const second = channel();
    await attach(second);
    const feedback = "  保留需求范围，补一个回执。\n";
    assert.equal((await second.respondDurable({ id: card.id, decision: { kind: "reply", text: feedback } }, () => true))?.ok, true);
    assert.deepEqual(saved, [{ requestId: review.requestId, digest: review.digest, generation: review.generation, decision: "revise",
      authority: "customer", provenance: { source: "customer" }, feedback }]);
    assert.equal(activations, 1);
  } finally { closeDesktopGraphCard(durable, view.projectRoot); }
});

test("execution-contract queues separate workers, integrates on the consumed close and exposes the exact candidate", async () => {
  const ref = { projectId: "fixture", instanceId: "dw-modern", definitionId: "path-a", definitionVersion: 12,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const baseOid = "b".repeat(40), candidateOid = "c".repeat(40), contractSha256 = "d".repeat(64);
  const projectRoot = path.join(os.tmpdir(), "contract-primary");
  const parentTask: DurableTaskBinding = { taskId: "ops", roleId: "convener", stage: "A11", stageAttempt: 1,
    executionAttempt: 1, parentTaskId: ref.instanceId };
  const parent: DurablePendingTask = { stepId: "work", attempt: 1, flowId: "flow", capability: "operations-implementation",
    taskId: parentTask.taskId, roleId: parentTask.roleId, state: "pending", task: parentTask,
    dispatch: { actor: "application", flowId: "flow", text: "Coordinate" } };
  const child = (owner: string): DurablePendingTask => {
    const taskId = `work-${owner}`;
    const files = [`src/${owner}.ts`];
    return { ...parent, taskId, roleId: owner, task: { ...parentTask, taskId, roleId: owner, parentTaskId: parentTask.taskId },
      workItemId: owner, modulePaths: files, baseOid, contractWorktree: { projectRoot, workflowId: ref.instanceId, parentTaskId: parentTask.taskId,
        taskId, workItemId: owner, contractSha256, baseOid, paths: files, worktreeRoot: path.join(os.tmpdir(), taskId),
        branch: `ans/contract-worker/${owner}`, commonDir: path.join(projectRoot, ".git"), indexPath: path.join(projectRoot, ".git", "worktrees", owner, "index") } };
  };
  const alpha = child("alpha"), beta = child("beta"), baseline = { branch: "ans/task/" + ref.instanceId, oid: baseOid };
  const contract = { schemaVersion: 1 as const, objectives: [], outOfScope: [], roles: [], workItems: [], acceptance: [] };
  const view: DurableProjection = { ref, projectRoot, schema: 2, definitionName: "Contract", stepId: "work", stepName: "Work",
    action: "operations-implementation", status: "waiting", engine: "healthy", attempt: 1, pendingFacts: 0, flowId: "flow",
    metadata: { runtime: "pi" }, baseline, pendingTasks: [parent, alpha, beta],
    executionContract: { profile: "execution-contract/v1", state: "ready", requirement: { inputId: "input", text: "goal", digest: durableHash("goal"), runtime: "pi" },
      review: { requestId: "signed", generation: 1, digest: contractSha256, contractSha256, contract,
        artifact: { path: "contract.json", sha256: contractSha256 }, generated: { ...contract, roster: [], writeSets: [], contractSha256 } } },
  };
  const events: { receipt: { state: string }; event: DurableCapabilityEvent }[] = [];
  const effects: DurableEffectRecord[] = [];
  const modelEffects: DurableEffectRecord[] = [];
  const reserved: { parentTask: DurableTaskBinding; originId: string }[] = [];
  let live = view;
  const store = { taskGitScope: () => undefined, listCapabilityEvents: () => events, lookup: () => live,
    listEffects: (_: unknown, kind: string) => kind === "execution-contract-integration" ? effects : modelEffects,
    reserveExecutionContractIntegration: async (_: unknown, location: (typeof reserved)[number], current: () => boolean) => {
      assert.equal(current(), true); reserved.push(location);
      return { ok: true, value: undefined };
    },
  } as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
  assert.equal(nextOperationsDelivery(store, view, false), undefined);
  assert.equal(nextOperationsDelivery(store, view, true, alpha.taskId)?.task, alpha);
  assert.equal(nextOperationsDelivery(store, view, true, beta.taskId)?.task, beta);
  assert.equal(nextOperationsDelivery(store, view, true, parent.taskId), undefined);

  const acceptedWorkers = [alpha, beta].map((worker, index) => ({ ...worker, state: "accepted" as const, outcome: "accepted" as const,
    commitOid: (index === 0 ? "e" : "f").repeat(40), report: { key: `report:${worker.taskId}`, evidence: { path: `evidence/${worker.taskId}`, sha256: contractSha256 } } }));
  live = { ...view, pendingTasks: [parent, ...acceptedWorkers] };
  for (const worker of acceptedWorkers) events.push({ receipt: { state: worker.taskId === alpha.taskId ? "consumed" : "pending" },
    event: { stepId: view.stepId, attempt: 1, flowId: "flow", key: "close:" + worker.taskId,
      source: { parentTaskId: parentTask.taskId, roleId: "convener", originId: "close-turn:" + worker.taskId },
      input: { kind: "task-closed", task: worker.task, reportKey: worker.report.key, outcome: "accepted", tipOid: worker.commitOid } } });
  assert.equal(unwrap(await integrateClosedContractWork(store, live, () => true)), "wait");
  events[1]!.receipt.state = "consumed";
  assert.equal((await integrateClosedContractWork(store, live, () => true)).ok, false, "No native attempt without the acknowledged original turn");
  assert.deepEqual(reserved, []);
  const modelKey = `model:a11-wake:${beta.taskId}:report:${beta.taskId}`;
  modelEffects.push({ intent: { kind: "model-send", key: modelKey, stepId: view.stepId, attempt: 1, task: parentTask,
    expected: { roleId: "convener", runtime: "pi" } }, token: "ack", state: "succeeded",
    result: { key: modelKey, token: "ack", outcome: "succeeded", evidence: "Runtime ACK", result: { turnId: "close-turn:" + beta.taskId } } });
  assert.equal(unwrap(await integrateClosedContractWork(store, live, () => false)), "continue");
  assert.equal(unwrap(await integrateClosedContractWork(store, live, () => true)), "wait");
  assert.deepEqual(reserved, [{ parentTask, originId: "close-turn:" + beta.taskId }]);

  const accepted: DurableProjection = { ...view, implementation: { key: "accepted", stepId: "work", attempt: 1,
    kind: "implementation-accepted", source: "convener", task: alpha.task, reportKey: "report:alpha",
    operatorReport: { path: "ops.json", sha256: contractSha256 } } };
  const operationKey = "candidate-integration";
  const integration = { receipt: { state: "pending" }, event: { key: "integration-applied", stepId: view.stepId, attempt: 1, flowId: "flow",
    source: { parentTaskId: parentTask.taskId, roleId: "convener", originId: "close-turn:" + beta.taskId },
    input: { kind: "execution-contract-integrated" as const, parentTask, operationKey, contractSha256,
      proof: { candidateOid, baseOid, branch: baseline.branch, commits: [], changedPaths: [] } } } };
  events.push(integration);
  effects.push({ intent: { key: operationKey, kind: "execution-contract-integration", stepId: view.stepId, attempt: 1 }, state: "succeeded", token: "integration",
    result: { key: operationKey, token: "integration", outcome: "succeeded", evidence: "Integrated", result: { candidateOid } } });
  assert.equal(graphImplementationTip(store, accepted), undefined);
  integration.receipt.state = "consumed";
  effects[0]!.state = "unknown";
  assert.equal(graphImplementationTip(store, accepted), undefined);
  effects[0]!.state = "succeeded";
  assert.equal(graphImplementationTip(store, accepted), candidateOid);
});

test("revision approval binds exact durable candidate and the current main frame across reopening", async () => {
  const ref = { projectId: "fixture", instanceId: "dw-revision", definitionId: "path-a", definitionVersion: 6,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const revision: NonNullable<DurableProjection["documentRevision"]> = {
    id: "repair-1", path: "docs/proposals/fixture-proposal-v1.md", reason: "Resolve contradictory build steps", roleId: "rapporteur",
    origin: { stepId: "implement", entry: 9, attempt: 1, taskId: "dw-ops" }, status: "awaiting-approval",
    reviewDigest: "b".repeat(64),
    task: { stage: "A5", taskId: "dw-fix", roleId: "rapporteur", parentTaskId: "dw-ops", executionAttempt: 1, stageAttempt: 1 },
  };
  const view: DurableProjection = { ref, engine: "healthy", status: "waiting", schema: 2, definitionName: "Path A",
    projectRoot: "/fixture", stepId: "implement", stepName: "Implement", action: "operations-implementation", attempt: 1,
    metadata: { runtime: "claude" }, flowId: "fixture", pendingFacts: 0, documentRevisionEnabled: true, documentRevision: revision };
  const old = { path: revision.path, sha256: "c".repeat(64) };
  const next = { path: "docs/proposals/fixture-proposal-v2.md", sha256: "d".repeat(64) };
  const decisions: { revisionId: string; digest: string; decision: string; authority: string }[] = [];
  const answered: OperatorRequestPayload[] = [];
  let activated = 0;
  let live = view;
  const durable = {
    store: async () => ({ lookup: () => live, async readDocumentRevisionReview() {
      const digest = live.documentRevision?.reviewDigest;
      return { ok: true, value: { digest, requestId: `document-revision:${revision.id}:${digest}`, generation: revision.origin.attempt,
        originalContent: "Original", candidateContent: "Corrected", documents: [next],
        previews: [{ original: old, candidate: next, content: "Corrected" }] } };
    }, async decideDocumentRevision(_ref: unknown, decision: (typeof decisions)[number], isCurrent: () => boolean) {
      assert.ok(isCurrent());
      decisions.push(decision);
      live = { ...live, documentRevision: { ...revision, status: "ready" } };
      return { ok: true, value: live.documentRevision };
    } }),
    activate: () => { activated++; },
  } as unknown as DesktopDurableWorkflow;
  const open = () => createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { answered.push(card); },
    delegation: { get: () => ({ enabled: true, revision: 1 }), subscribe: () => () => undefined } });
  const present = (channel: ReturnType<typeof open>) => presentDocumentRevisionCard({ durable, view, revision, chief: "chief",
    customer: channel.customerInput, isRegistered: () => true });
  const first = open();
  await present(first);
  await present(first);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(answered.length, 1);
  const card = answered[0]!;
  assert.equal(card.request.cardKind, DOCUMENT_REVISION_CARD_KIND);
  assert.match(String(card.request.preview), /Original[\s\S]*Corrected/);
  const response = { id: card.id, decision: { kind: "choice", selected: [DOCUMENT_REVISION_OPTIONS[0]] } };
  assert.equal((await first.respondDurable(response))?.ok, false);
  live = { ...view, documentRevision: { ...revision, reviewDigest: "e".repeat(64) } };
  const drifted = await first.respondDurable(response, () => true);
  assert.equal(drifted?.ok, false);
  assert.equal(drifted?.expired, true);
  assert.equal(decisions.length, 0);
  closeDocumentRevisionCard(durable, view.projectRoot);
  live = view;
  const reopened = open();
  await present(reopened);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(answered.map(request => request.id), [card.id, card.id]);
  assert.equal((await first.respondDurable(response, () => true))?.ok, false);
  assert.equal((await reopened.respondDurable(response, () => true))?.ok, true);
  assert.deepEqual(decisions, [{ revisionId: revision.id, digest: revision.reviewDigest, decision: "approve", authority: "customer",
    provenance: { source: "customer" } }]);
  assert.equal(activated, 1);
  assert.equal((await reopened.respondDurable(response, () => true))?.ok, false);
  assert.equal(decisions.length, 1);
  closeDocumentRevisionCard(durable, view.projectRoot);
});

test("document revision correction is exclusive, trusted-window only, and invalidates the retired approval", async () => {
  const ref = { projectId: "fixture", instanceId: "dw-correction-card", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const original = { path: "docs/quality/fixture-criteria-v3.md", sha256: "c".repeat(64) };
  const candidate = { path: "docs/quality/fixture-criteria-v4.md", sha256: "d".repeat(64) };
  const revision: NonNullable<DurableProjection["documentRevision"]> = {
    id: "same-revision", path: original.path, reason: "Earlier broad revision", roleId: "verifier",
    origin: { stepId: "implement", entry: 14, attempt: 2, taskId: "original-ops" }, status: "awaiting-approval",
    reviewDigest: "b".repeat(64), original, candidate,
    task: { stage: "A12a", taskId: "same-verifier", roleId: "verifier", parentTaskId: "original-ops", executionAttempt: 1, stageAttempt: 2 },
  };
  let view: DurableProjection = { ref, engine: "healthy", status: "waiting", schema: 2, definitionName: "Path A",
    projectRoot: "/fixture", stepId: "implement", stepName: "A11", action: "operations-implementation", attempt: 2,
    metadata: {}, pendingFacts: 0, documentRevision: revision };
  const requestId = ["document-revision", revision.id, revision.reviewDigest].join(":");
  const clause = "需要当期回执时，须在 receipts.json 引用并补核。";
  const reason = "退回草案，保留签发范围。";
  const returns: Array<object> = [];
  const durable = { store: async () => ({ lookup: () => view, readDocumentRevisionReview: async () => ({ ok: true, value: {
    digest: revision.reviewDigest, requestId, generation: 2, originalContent: "Sole signed source", candidateContent: "Retiring draft",
    documents: [candidate], previews: [{ original, candidate, content: "Retiring draft" }], returnForCorrection: { candidateSha256: candidate.sha256 },
  } }), async returnDocumentRevisionForCorrection(_ref: typeof ref, input: object, current: () => boolean) {
    assert.equal(current(), true);
    returns.push(input);
    view = { ...view, documentRevision: { ...revision, status: "pending", candidate: undefined, reviewDigest: undefined } };
    return { ok: true, value: view.documentRevision };
  }, decideDocumentRevision() { assert.fail("Old or mixed approval must never reach the store"); } }), activate() {} } as unknown as DesktopDurableWorkflow;
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { cards.push(card); } });
  let persist: Parameters<DesktopCustomerInputFn>[1]["persistWorkflowDecision"];
  await presentDocumentRevisionCard({ durable, view, revision, chief: "chief", isRegistered: () => true,
    customer(request, context) { persist = context.persistWorkflowDecision; return channel.customerInput(request, context); } });
  try {
    const card = cards[0]!;
    assert.deepEqual(card.request.kind === "choice" && card.request.options.map(option => option.id), [...DOCUMENT_REVISION_OPTIONS, BLOCKED_SCOPE_REPLY_OPTION]);
    assert.ok(card.request.kind === "choice" && card.request.options.some(option => option.id === BLOCKED_SCOPE_REPLY_OPTION && option.label === "退回并附纠正"));
    const text = "#36 AC-15 " + clause + "\n原因：" + reason;
    const choose = (decision: unknown, frame: boolean) => channel.respondDurable({ id: card.id, decision }, () => frame);
    assert.equal((await choose({ kind: "reply", text }, false))?.ok, false);
    assert.equal((await choose({ kind: "reply", text: "#36 AC-15 " + clause }, true))?.ok, false);
    assert.equal((await choose({ kind: "reply", text, selected: [DOCUMENT_REVISION_OPTIONS[0]] }, true))?.ok, false);
    assert.equal((await choose({ kind: "choice", selected: [BLOCKED_SCOPE_REPLY_OPTION] }, true))?.ok, false);
    const forged = await persist?.({ kind: "choice", selected: [BLOCKED_SCOPE_REPLY_OPTION], replyText: text },
      { isCurrent: () => true } as Parameters<NonNullable<typeof persist>>[1], () => true);
    assert.equal(forged?.ok, false);
    assert.equal(returns.length, 0);
    assert.equal((await choose({ kind: "reply", text }, true))?.ok, true);
    assert.deepEqual(returns, [{ revisionId: revision.id, requestId, generation: 2, digest: revision.reviewDigest,
      candidateSha256: candidate.sha256, index: 36, requirementId: "AC-15", clause, reason }]);
    assert.equal((await choose({ kind: "choice", selected: [DOCUMENT_REVISION_OPTIONS[0]] }, true))?.ok, false);
    assert.equal((await choose({ kind: "reply", text }, true))?.ok, false);
    assert.equal(returns.length, 1);
  } finally {
    closeDocumentRevisionCard(durable, view.projectRoot);
  }
});

test("only the current customer can withdraw an exact draft and reverify after workflow consumption", async t => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ans-withdraw-criteria-"));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const ref = { projectId: "fixture", instanceId: "dw-withdraw", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const original = { path: "docs/quality/fixture-criteria-v5.md", sha256: "b".repeat(64) };
  const candidate = { path: "docs/quality/fixture-criteria-v6.md", sha256: "c".repeat(64) };
  const parent: DurableTaskBinding = { taskId: "original-ops", roleId: "convener", parentTaskId: ref.instanceId, stage: "A11",
    stageAttempt: 2, executionAttempt: 1 };
  const revision: NonNullable<DurableProjection["documentRevision"]> = {
    id: "waiting-draft", path: original.path, reason: "Proposed further revision", roleId: "verifier",
    origin: { stepId: "implement", entry: 14, attempt: 2, taskId: parent.taskId }, status: "awaiting-approval",
    reviewDigest: "d".repeat(64), original, candidate,
    task: { ...parent, stage: "A12a", taskId: "original-verifier", roleId: "verifier", parentTaskId: parent.taskId },
  };
  const basis = { candidateOid: "e".repeat(40), branch: "ans/task/game", standard: original, approvalDigest: "f".repeat(64), generation: 9 };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change",
    binding: { requestId: "old-compromise", digest: "1".repeat(64), generation: 9 },
    origin: { ...revision.origin, task: parent }, document: original, candidateOid: basis.candidateOid,
    governanceDigest: basis.approvalDigest, evidenceAuditKey: "signed-audit", reason: "Old exact scope", options: [],
    decision: { requestId: "old-compromise", digest: "1".repeat(64), generation: 9, option: "compromise", provenance: { source: "customer" } },
    evidenceCompromise: { requirementIds: ["AC-15"], paths: [], reviewOnly: true } };
  let live: DurableProjection = { ref, engine: "healthy", status: "waiting", schema: 2, definitionName: "Path A",
    projectRoot, stepId: "implement", stepName: "A11", action: "operations-implementation", attempt: 2,
    metadata: { runtime: "claude" }, pendingFacts: 0, flowId: "game", documentRevision: revision, blockedRouting: scope,
    pendingTasks: [{ task: parent, taskId: parent.taskId, roleId: parent.roleId, state: "pending", stepId: "implement", attempt: 2,
      flowId: "game", capability: "operations-implementation", dispatch: { actor: "application", flowId: "game", text: "Original operation" } }],
    evidenceAudit: { basis, state: "blocked", missing: [{ requirementId: "AC-15", reason: "缺原属主回执" }],
      requirements: [], records: [], writePaths: [] } };
  const requestId = ["document-revision", revision.id, revision.reviewDigest].join(":");
  const withdrawal: object[] = [];
  let proofs = 0;
  const store = { lookup: () => live, listProjections: async () => [live], listEffects: () => [],
    readDocumentRevisionReview: async () => ({ ok: true, value: {
      digest: revision.reviewDigest, requestId, generation: 2, originalContent: "Signed V5", candidateContent: "Pending V6",
      documents: [candidate], previews: [{ original, candidate, content: "Pending V6" }],
      returnForCorrection: { candidateSha256: candidate.sha256 },
      withdrawDraft: { candidateSha256: candidate.sha256, standardSha256: original.sha256 },
    } }),
    async withdrawDocumentRevision(_ref: typeof ref, input: object, current: () => boolean) {
      assert.ok(current());
      withdrawal.push(input);
      live = { ...live, documentRevision: { ...revision, status: "withdrawing" } };
      return { ok: true, value: live.documentRevision };
    },
    decideDocumentRevision() { assert.fail("Retired draft cannot be approved or rejected"); },
    returnDocumentRevisionForCorrection() { assert.fail("Retired draft cannot be corrected"); },
    async reverifyEvidenceCollection(_ref: typeof ref, _input: object, current: () => boolean) {
      assert.ok(current());
      proofs++;
      return { ok: true, value: { state: "consumed" } };
    },
  };
  const durable = { store: async () => store, activate() {} } as unknown as DesktopDurableWorkflow;
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { cards.push(card); } });
  let captured: Parameters<DesktopCustomerInputFn>[1] | undefined;
  let delegatedOptions: string[] = [];
  let oldRoleBusy = true;
  await presentDocumentRevisionCard({ durable, view: live, revision, chief: "chief", isRegistered: () => true, isWithdrawalIdle: () => !oldRoleBusy,
    executeDecision: async actual => { delegatedOptions = actual.request.options.map(option => option.id); },
    customer(request, context) { captured = context; return channel.customerInput(request, context); } });
  try {
    const card = cards[0]!;
    assert.ok(card.request.kind === "choice");
    assert.deepEqual(card.request.options.map(option => option.id), [...DOCUMENT_REVISION_OPTIONS, BLOCKED_SCOPE_REPLY_OPTION, DOCUMENT_REVISION_WITHDRAW_OPTION]);
    assert.match(card.request.preview ?? "", /保留待审草案和审计原件.*当前已签发标准.*fixture-criteria-v5/s);
    const host = captured?.durableDecision?.host;
    assert.ok(host);
    await host.execute({ request: { options: card.request.options } } as unknown as Parameters<typeof host.execute>[0], "",
      async () => assert.fail("This only checks delegated options"), new AbortController().signal);
    assert.deepEqual(delegatedOptions, [...DOCUMENT_REVISION_OPTIONS]);
    const choose = (option: string, trusted: boolean) => channel.respondDurable({ id: card.id,
      decision: { kind: "choice", selected: [option] } }, () => trusted);
    assert.equal((await choose(DOCUMENT_REVISION_WITHDRAW_OPTION, false))?.ok, false);
    const persist = captured?.persistWorkflowDecision;
    assert.ok(persist);
    assert.equal((await persist({ kind: "choice", selected: [DOCUMENT_REVISION_WITHDRAW_OPTION] },
      { isCurrent: () => true } as Parameters<typeof persist>[1], () => true)).ok, false);
    assert.equal((await choose(DOCUMENT_REVISION_WITHDRAW_OPTION, true))?.ok, false);
    assert.equal(withdrawal.length, 0);
    oldRoleBusy = false;
    assert.equal((await choose(DOCUMENT_REVISION_WITHDRAW_OPTION, true))?.ok, true);
    assert.deepEqual(withdrawal, [{ revisionId: revision.id, requestId, digest: revision.reviewDigest, generation: 2,
      candidateSha256: candidate.sha256, standardSha256: original.sha256, authority: "customer" }]);
    assert.equal((await choose(DOCUMENT_REVISION_OPTIONS[0], true))?.ok, false);
    const pending = await reverifyDesktopEvidenceCollection(durable, projectRoot, () => true);
    assert.match(!pending.ok ? pending.message : "", /等待工作流核定/);
    const stage = new FixedWorkflowStageDispatch({ sessions: new Map(), evidence: {} as never }, { durableDecisionExecutor: () => undefined },
      { durableWorkflow: durable, getRegisteredProjectLifecycle: () => ({ selectionId: "original" }) } as unknown as SessionManagerDeps, {
        durableRuntime: () => "claude", emitDeliveryNote: () => {},
        queueDurablePrompt: async () => assert.fail("Withdrawn author or compromise must not wake"),
        materializeDurableTask: async () => assert.fail("Withdrawn author cannot receive a new task"),
      });
    assert.equal(await stage.sync.syncDocumentRevision(live, "chief", "convener"), true);
    live = { ...live, documentRevision: { ...revision, status: "withdrawn" }, blockedRouting: { ...scope, retiredRevisionId: revision.id },
      evidenceCollectionReverification: { key: "original-recheck", state: "eligible", basis, reportKey: "existing-report",
        task: { ...parent, roleId: "acceptance-evidence-collector", taskId: "original-collector", parentTaskId: parent.taskId } } };
    assert.equal(await stage.sync.syncDocumentRevision(live, "chief", "convener"), false);
    assert.equal(await stage.sync.syncBlockedScope(live, "chief", "convener"), true);
    assert.equal((await reverifyDesktopEvidenceCollection(durable, projectRoot, () => true)).ok, true);
    assert.equal(proofs, 1);
    assert.equal(live.documentRevision?.candidate?.sha256, candidate.sha256);
  } finally {
    closeDocumentRevisionCard(durable, projectRoot);
  }
});

test("original revision approval foregrounds exact behavior edits for the customer and delegate", async () => {
  const ref = { projectId: "fixture", instanceId: "dw-behavior-preview", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const revision: NonNullable<DurableProjection["documentRevision"]> = {
    id: "length-revision", path: "docs/quality/fixture-criteria-v2.md", reason: "简化已列出的 behavior", roleId: "verifier",
    origin: { stepId: "implement", entry: 14, attempt: 2, taskId: "original-ops" }, status: "awaiting-approval",
    reviewDigest: "b".repeat(64),
    task: { stage: "A12a", taskId: "same-verifier", roleId: "verifier", parentTaskId: "original-ops", executionAttempt: 1, stageAttempt: 2 },
  };
  const view: DurableProjection = { ref, engine: "healthy", status: "waiting", schema: 2, definitionName: "Path A",
    projectRoot: "/fixture", stepId: "implement", stepName: "A11", action: "operations-implementation", attempt: 2,
    metadata: {}, pendingFacts: 0, documentRevision: revision };
  const original = { path: revision.path, sha256: "c".repeat(64) };
  const candidate = { path: "docs/quality/fixture-criteria-v3.md", sha256: "d".repeat(64) };
  const originalContent = "签发原件正文" + "字".repeat(65_000);
  const changes = [
    { stage: "A12b", requirementId: "AC-15", index: 36, before: "若需要新行为，应先获得签发批准。验证原结果。", after: "需要新行为时应先获签发批准。验证原结果。" },
    { stage: "A12b", requirementId: "AC-15", index: 37, before: "条件尚未满足时不得通过。", after: "条件未满足不得通过。" },
    { stage: "A12b", requirementId: "AC-16", index: 39, before: "核验签发列明的指定材料。", after: "核验签发指定材料。" },
  ];
  const durable = { store: async () => ({ lookup: () => view, readDocumentRevisionReview: async () => ({ ok: true, value: {
    digest: revision.reviewDigest, requestId: ["document-revision", revision.id, revision.reviewDigest].join(":"), generation: 2,
    originalContent, candidateContent: "待批候选正文", documents: [candidate], previews: [{ original, candidate, content: "待批候选正文" }],
    behaviorLengthChanges: changes,
  } }) }) } as unknown as DesktopDurableWorkflow;
  let preview: string | undefined;
  let delegated: Promise<{ context: string }> | undefined;
  await presentDocumentRevisionCard({ durable, view, revision, chief: "chief", isRegistered: () => true, executeDecision: async () => {},
    customer(request, context) {
      preview = request.preview;
      delegated = context.durableDecision?.host?.prepare(request);
      return null;
    },
  });
  const delegateContext = JSON.parse((await delegated)?.context ?? "{}") as { review?: string };
  for (const display of [preview, delegateContext.review]) {
    assert.ok(display);
    assert.match(display ?? "", /逐项核对触发条件、应做的动作.*发现义务缺失或变化时退回/);
    for (const change of changes) {
      const row = ["A12b " + change.requirementId + " 条目 #" + change.index, "拒收草案原文", change.before,
        "本次待批候选", change.after].join("\n");
      assert.ok(display?.includes(row));
      assert.ok(display.indexOf(row) < display.indexOf("签发原件正文"));
    }
  }
  closeDocumentRevisionCard(durable, view.projectRoot);
});

test("restored A3 approval only resumes the effect bound to its recorded request", async () => {
  const ref = { projectId: "project", instanceId: "dw-a3", definitionId: "path-a", definitionVersion: 6,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const view: DurableProjection = { ref, schema: 2, projectRoot: "/restored", stepId: "intent", attempt: 1,
    metadata: { runtime: "claude" }, pendingFacts: 1, definitionName: "Path A", stepName: "A3", status: "waiting", engine: "healthy",
    flowId: "fixture", action: "confirm-intent" };
  const binding = { requestId: "saved-a3", digest: "b".repeat(64), generation: 3 };
  const source = { roleId: "chief", originId: binding.requestId };
  const input = { kind: "card-prepared" as const, card: { ...binding, cardKind: "intent-confirm" as const, documents: [], options: ["confirm"] } };
  const address = { stepId: view.stepId, attempt: view.attempt, flowId: view.flowId!, source };
  const prepared = { event: { ...address, key: "prepared", input }, receipt: { state: "consumed" } };
  const decided = { event: { ...address, key: "decided", input: { ...binding, kind: "card-decided", selected: ["confirm"],
    decision: "approve", authority: "delegated-chief", provenance: { ...binding, source: "delegated-chief", delegationRevision: 9, reason: "Verified" } } },
    receipt: { state: "pending" } };
  let completions = 0;
  const durable = { store: async () => ({ listCapabilityEvents: () => [prepared, decided],
    completeIntentDecision: (instance: unknown, effect: unknown, current: () => boolean) => {
      assert.equal(instance, ref);
      assert.deepEqual(effect, binding);
      assert.ok(current());
      completions++;
      return { ok: true };
    },
  }) } as unknown as DesktopDurableWorkflow;
  const unexpected = () => assert.fail("A recorded decision must not prompt the customer or delegate again.");
  assert.equal(await resumeDesktopGraphCard(durable, view, { customer: unexpected, executeDecision: unexpected, isRegistered: () => false }), true);
  assert.equal(completions, 0);
  assert.equal(await resumeDesktopGraphCard(durable, view, { customer: unexpected, executeDecision: unexpected, isRegistered: () => true }), true);
  assert.equal(completions, 1);
});

test("A3 presents only revision or rejection for the invalid field declaration and restores normal approval on a new draft", async t => {
  const temporary = path.resolve(os.tmpdir());
  const projectRoot = await fs.mkdtemp(path.join(temporary, "ans-a3-decision-requirements-"));
  t.after(() => {
    assert.equal(path.dirname(projectRoot), temporary);
    return fs.rm(projectRoot, { recursive: true, force: true });
  });
  const ref = { projectId: "project", instanceId: "dw-intent-check", definitionId: "path-a", definitionVersion: 7,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const flowId = "racing", intentId = "racing-intent";
  const common = { v: 1 as const, at: new Date().toISOString(), schema: "ans-workflow/v1" as const,
    path: "A" as const, workflowId: ref.instanceId, flowId };
  const legacy: WorkflowEvent[] = [{ ...common, kind: "workflow.started", idempotencyKey: "intake", sourceTaskId: "source-task",
    trigger: { by: "chief", reason: "Test existing A3 card entry" } }];
  for (const stage of ["A1", "A2"] as const) legacy.push(
    { ...common, kind: "stage.requested", idempotencyKey: `${stage}-requested`, stage, requestTaskId: `${stage}-request`,
      requestDigest: "b".repeat(64), attempt: 1 },
    { ...common, kind: "stage.completed", idempotencyKey: `${stage}-completed`, stage, cause: { kind: "seed", ref: `${stage}-done` }, artifacts: [] },
  );
  for (const event of legacy) {
    const saved = await appendWorkflowEvent(projectRoot, event);
    assert.equal(saved.ok, true, JSON.stringify(saved));
  }
  const write = async (file: string, header: object) => {
    const full = path.join(projectRoot, file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, `---\n${stringify(header)}---\n# Actual race intent\n`);
  };
  const product = (version: number) => `docs/product/${flowId}-intent-v${version}.md`;
  const draft = (version: number) => ({ schema: "project-intent/v1", flowId, intentId, version });
  await write(`docs/intents/${intentId}.md`, { intentId });
  await write(product(1), { ...draft(1), requiredDecisionFields: ["runtimePlatform", "lapCount"],
    requiredDecisionValues: { staticDesktopBrowserRequiredCompletionLaps: 3 } });
  const original = await fs.readFile(path.join(projectRoot, product(1)), "utf8");
  let view: DurableProjection = { ref, schema: 2, projectRoot, stepId: "intent", attempt: 1, flowId,
    metadata: { runtime: "claude" }, pendingFacts: 0, definitionName: "Path A", stepName: "A3", status: "waiting", engine: "healthy", action: "confirm-intent" };
  const rows: { receipt: { state: "consumed" }; event: DurableCapabilityEvent }[] = [];
  const store = { listCapabilityEvents: () => rows, graphCardDigest: (_ref: unknown, value: unknown) => durableHash(JSON.stringify(value)),
    withDomainOperation: async (_ref: unknown, _intent: unknown, run: () => Promise<unknown>) => ({ ok: true, value: await run() }),
    readEvidence: async (_root: string, file: string) => ({ ok: true, value: { path: file,
      sha256: durableHash(await fs.readFile(path.join(projectRoot, file), "utf8")) } }),
    submitCapability: async (_ref: unknown, event: DurableCapabilityEvent) => {
      rows.push({ receipt: { state: "consumed" }, event });
      return { ok: true, value: { state: "consumed" } };
    } };
  const durable = { store: async () => store, lookup: async () => view } as unknown as DesktopDurableWorkflow;
  async function present(expectRestricted: boolean) {
    return prepareDesktopGraphCard({ durable, view, source: { roleId: "chief", originId: "a3-turn" }, isCurrent: () => true,
      request: { kind: "choice", cardKind: "intent-confirm", flowId, title: "Intent",
        options: ["confirm", "revise", "reject"].map(id => ({ id, label: id })) },
      window: { isRegistered: () => true, customer: async (request, ctx) => {
        assert.equal(request.kind, "choice");
        assert.deepEqual(request.options.map(item => item.id), expectRestricted ? ["revise", "reject"] : ["confirm", "revise", "reject"]);
        if (!expectRestricted) return { outcome: "declined" };
        assert.match(request.question ?? "", /修订[\s\S]*产品提交新版本/);
        const record = rows.at(-1)?.event.input;
        assert.equal(record?.kind, "card-prepared");
        assert.ok(record.card.decisionProblem);
        assert.ok(request.question?.includes(record.card.decisionProblem));
        assert.equal((await ctx.persistWorkflowDecision!({ kind: "choice", selected: ["confirm"] }, undefined, () => true)).ok, false);
        const saved = await ctx.persistWorkflowDecision!({ kind: "choice", selected: ["revise"] }, undefined, () => true);
        assert.ok(saved.ok);
        return { outcome: "answered", value: { selected: ["revise"] }, decisionId: saved.decisionId };
      } } });
  }
  assert.equal((await present(true))?.outcome, "answered");
  const decision = rows.at(-1)?.event.input;
  assert.equal(decision?.kind, "card-decided");
  assert.equal(decision.decision, "revise");
  const journal = await readTaskState(projectRoot);
  assert.deepEqual(journal.events.filter(event => event.kind === "request.resolved").map(event => event.choice), ["revise"]);
  await write(product(2), { ...draft(2), requiredDecisionFields: ["runtime-platform", "lap-count"], requiredDecisionValues: { "lap-count": 3 } });
  view = { ...view, attempt: 2 };
  assert.equal((await present(false))?.outcome, "declined");
  await write(product(3), draft(3));
  view = { ...view, attempt: 3 };
  assert.equal((await present(false))?.outcome, "declined");
  assert.equal(await fs.readFile(path.join(projectRoot, product(1)), "utf8"), original);
});

const a6ProposalCases = [false, true].flatMap(grouped => [false, true].map(delegated => ({ grouped, delegated, invalid: false })));
a6ProposalCases.push(...[false, true].map(grouped => ({ grouped, delegated: false, invalid: true })));
for (const { grouped, delegated, invalid } of a6ProposalCases) test(
  invalid ? grouped ? "Invalid A6 displays the exact per-question validation reason and preserves the original question"
    : "Legacy invalid A6 retains its original envelope, digest and request on resubmission"
    : `${grouped ? "Grouped" : "Legacy"} A6 preserves ${delegated ? "delegated" : "customer"} approval for the tool and A8 mirror`, async t => {
  const temporary = path.resolve(os.tmpdir());
  const projectRoot = await fs.mkdtemp(path.join(temporary, "ans-a6-receipt-"));
  t.after(() => {
    assert.equal(path.dirname(projectRoot), temporary);
    return fs.rm(projectRoot, { recursive: true, force: true });
  });
  const flowId = "racing";
  const intent = `docs/product/${flowId}-intent-v1.md`;
  const proposal = `docs/proposals/${flowId}-proposal-v1.md`;
  const architecture = `docs/contracts/${flowId}-architecture-v1.md`;
  const modules = [{ id: "track", name: "Track", purpose: "Race track", path: "src/track/", category: "core",
    publicContract: "Defines the track", architectureSource: architecture }];
  const questionIds = grouped ? Array.from({ length: 13 }, (_, index) => `question-${index + 1}`) : ["laps"];
  const required = grouped ? questionIds.slice(0, 12) : questionIds;
  const decisionValues = Object.fromEntries(required.map((id, index) => [id, grouped ? index % 4 + 1 : 3]));
  const docs = new Map<string, DurableEvidenceRef>();
  const write = async (file: string, header: object, body = `# ${flowId}\n`) => {
    const bytes = `---\n${stringify(header)}---\n${body}`;
    await fs.mkdir(path.dirname(path.join(projectRoot, file)), { recursive: true });
    await fs.writeFile(path.join(projectRoot, file), bytes);
    docs.set(file, { path: file, sha256: durableHash(bytes) });
  };
  await write(intent, { flowId, version: 1, requiredDecisionFields: required });
  await write(proposal, { schema: "project-proposal/v2", flowId, version: 1, intent,
    decisionFields: questionIds.map(id => ({ id, label: id, required: required.includes(id),
      options: (invalid && id === questionIds[0] ? grouped ? [1, 2, 3, 4, 5] : [3, 3] : grouped ? [1, 2, 3, 4] : [3])
        .map(value => ({ value, label: String(value) })) })) });
  await write(architecture, { schema: "project-architecture/v1", flowId, version: 1, proposal });
  await write(`docs/proposals/${flowId}-modules-v1.md`, { schema: "project-modules/v2", flowId, version: 1, modules });
  await write(`docs/proposals/${flowId}-roster-v1.md`, { schema: "project-roster/v3", flowId, version: 1, intent, proposal, architecture,
    envBootstrap: { omitted: true, omissionReason: "Static browser output" }, modules,
    roles: [{ id: "track-owner", displayName: "Track owner", purpose: "Author track", capability: "Track design", modules: ["track"] }] },
  `# Roster\n## 人员+模块拓扑图\n\`\`\`topology\n${stringify({ schema: "project-topology/v2", management: ["convener", "track-owner"],
    modules: [{ id: "track", path: "src/track/", roleId: "track-owner" }], roles: [{ id: "track-owner", modules: ["track"] }] })}\`\`\`\n`);

  const ref = { projectId: "project", instanceId: "dw-structured-a6", definitionId: "path-a", definitionVersion: grouped ? 11 : invalid ? 10 : 7,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const view: DurableProjection = { ref, schema: 2, projectRoot, stepId: "proposal", attempt: 1, flowId,
    metadata: { runtime: "claude" }, pendingFacts: 0, definitionName: "Path A", stepName: "A6", status: "waiting", engine: "healthy", action: "confirm-proposal",
    ...(grouped ? { proposalQuestionGroupsEnabled: true } : {}) };
  const source = { roleId: "chief", originId: "a6-turn" };
  const prior = { requestId: "intent-request", digest: "b".repeat(64), generation: 1 };
  const rows: { receipt: { state: "consumed" }; event: DurableCapabilityEvent }[] = [];
  const push = (input: DurableCapabilityEvent["input"], stepId: string, key: string) => rows.push({ receipt: { state: "consumed" },
    event: { key, input, source, flowId, stepId, attempt: 1 } });
  push({ kind: "card-prepared", card: { ...prior, cardKind: "intent-confirm", documents: [docs.get(intent)!] } }, "intent", "prior-prepared");
  push({ kind: "card-decided", ...prior, selected: ["confirm"], decision: "approve", authority: "customer" }, "intent", "prior-decided");
  const store = { listCapabilityEvents: () => rows,
    graphCardDigest: (_ref: unknown, content: unknown) => invalid ? durableHash(JSON.stringify(content)) : "d".repeat(64),
    readEvidence: async (_root: string, file: string) => ({ ok: true, value: docs.get(file)! }),
    submitCapability: async (_ref: unknown, event: DurableCapabilityEvent) => {
      rows.push({ receipt: { state: "consumed" }, event });
      return { ok: true, value: { state: "consumed" } };
    } };
  const durable = { store: async () => store, lookup: async () => view } as unknown as DesktopDurableWorkflow;
  const request: CustomerInputRequest = { kind: "choice", cardKind: "proposal", flowId, title: "Proposal", question: "Review this game proposal.",
    options: ["accept", "revise", "reject"].map(id => ({ id, label: id })) };
  if (invalid) {
    const presented: (string | undefined)[] = [];
    const prepare = () => prepareDesktopGraphCard({ durable, view, source, isCurrent: () => true, request,
      window: { isRegistered: () => true, customer: async (visible, context) => {
        assert.equal(visible.kind, "choice");
        presented.push(context.requestId);
        assert.deepEqual(visible.options.map(option => option.id), ["revise", "reject"]);
        const recorded = rows.at(-1)?.event.input;
        assert.equal(recorded?.kind, "card-prepared");
        if (grouped) {
          assert.match(recorded.card.decisionProblem ?? "", /question-1.*5 个选项，每题最多 4 个/);
          assert.ok(visible.question?.startsWith(request.question!));
          assert.ok(visible.question?.includes(recorded.card.decisionProblem!));
        } else {
          assert.equal(visible.question, request.question);
          assert.ok("description" in visible && typeof visible.description === "string");
          assert.ok(visible.description.includes(recorded.card.decisionProblem!));
        }
        return { outcome: "declined" };
      } } });
    await prepare();
    await prepare();
    const recorded = rows.at(-1)?.event.input;
    assert.equal(recorded?.kind, "card-prepared");
    assert.equal(recorded.card.generation, 1);
    assert.deepEqual(presented, [recorded.card.requestId, recorded.card.requestId]);
    assert.equal(rows.filter(row => row.event.stepId === "proposal").length, 1);
    return;
  }
  if (grouped && !delegated) {
    const openWindow = () => {
      const presented = Promise.withResolvers<OperatorRequestPayload>();
      const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: presented.resolve });
      return { presented: presented.promise, window: { isRegistered: () => true, customer: channel.customerInput } };
    };
    const original = openWindow();
    const originalOutcome = prepareDesktopGraphCard({ durable, view, source, isCurrent: () => true, request, window: original.window });
    const originalCard = await original.presented;
    closeDesktopGraphCard(durable, projectRoot);
    assert.equal((await originalOutcome)?.outcome, "unavailable");
    const reopened = openWindow();
    assert.equal(await resumeDesktopGraphCard(durable, view, reopened.window), true);
    const restoredCard = await reopened.presented;
    assert.equal(restoredCard.id, originalCard.id);
    assert.deepEqual(restoredCard.request, originalCard.request);
    closeDesktopGraphCard(durable, projectRoot);
  }
  let selected: string[] = [];
  const result = await prepareDesktopGraphCard({ durable, view, source, isCurrent: () => true, request,
    window: { isRegistered: () => true, customer: async (request, ctx) => {
      assert.equal(request.kind, "choice");
      if (grouped) {
        assert.equal(request.application, true);
        assert.equal(request.multiple, true);
        assert.equal(request.options.length, 55);
        const questions = request.proposalQuestions!;
        assert.deepEqual(questions.map(question => question.id), questionIds);
        assert.ok(questions.every(question => question.optionIds.length === 4));
        assert.equal(questions.at(-1)?.required, false);
        selected = ["accept", ...questions.slice(0, 12).map((question, index) => question.optionIds[index % 4]!)];
        for (const invalid of [
          selected.slice(0, -1), [...selected, questions[0]!.optionIds[1]!],
          [...selected, selected[1]!], [...selected, "unknown"], ["revise", ...selected.slice(1)], ["reject", selected[1]!],
        ]) {
          const denied = await ctx.persistWorkflowDecision!({ kind: "choice", selected: invalid }, undefined, () => true);
          assert.equal(denied.ok, false);
          assert.equal(rows.at(-1)?.event.input.kind, "card-prepared");
        }
      } else {
        assert.equal(request.proposalQuestions, undefined);
        selected = [request.options.find(item => item.id.startsWith("choice-"))!.id];
      }
      const actionSource = delegated ? { kind: "chief-delegated" as const, actorRoleId: "chief" as const, originRoleId: "chief",
        requestId: ctx.requestId!, baseDigest: "d".repeat(64), delegationRevision: 2, disposition: "select" as const,
        selected, reason: "Approved signed answers", at: new Date().toISOString() } : undefined;
      const saved = await ctx.persistWorkflowDecision!({ kind: "choice", selected },
        actionSource ? { source: actionSource, isCurrent: () => true } : undefined, () => true);
      assert.ok(saved.ok);
      return { outcome: "answered", value: { selected }, decisionId: saved.decisionId, actionSource };
    } } });
  assert.equal(result?.outcome, "answered", JSON.stringify(result));
  assert.deepEqual(result.value.selected, ["accept"]);
  assert.deepEqual(result.durableProposalSelection, { requestId: result.decisionId?.slice("decision-".length),
    baseDigest: "d".repeat(64), selectedOptionId: proposalDecisionChoiceId(decisionValues), decisionValues,
    ...(grouped ? { selectedOptionIds: selected } : {}) });
  const actual = rows.at(-1)?.event.input;
  assert.equal(rows.filter(row => row.event.stepId === "proposal" && row.event.input.kind === "card-prepared").length, 1);
  assert.equal(actual?.kind, "card-decided");
  assert.deepEqual(actual.decisionValues, decisionValues);
  assert.deepEqual(actual.selected, selected);
  const mirror = (await readTaskState(projectRoot)).events.find(event => event.kind === "request.resolved");
  assert.equal(mirror?.choice, "accept");
  assert.deepEqual(mirror.selectedOptionIds, selected);
  if (delegated) assert.deepEqual(mirror.actionSource, result.actionSource);
});

for (const stage of ["A1", "A2"] as const) test(`workflow ${stage} queues one product task and reconciles its bound report`, async t => {
  const temporary = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(temporary, `ans-direct-${stage.toLowerCase()}-`));
  t.after(() => {
    assert.equal(path.dirname(root), temporary);
    return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const ref = { projectId: "project", instanceId: "dw-intake", definitionId: "path-a", definitionVersion: 2,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const stepId = stage === "A1" ? "receive-product" : "write-intent";
  const capability = stage === "A1" ? "product-prepare-direct" : "author-intent-direct";
  const flowId = "racing-game";
  const taskId = durableTaskId(ref, "product", stepId, 1);
  const task: DurableTaskBinding = { taskId, roleId: "product", parentTaskId: ref.instanceId,
    stage, stageAttempt: 1, executionAttempt: 1 };
  const view: DurableProjection = {
    ref, schema: 2, definitionName: "Path A", projectRoot: root, stepId, stepName: stepId, action: capability,
    flowId, attempt: 1, status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "claude" },
    pendingTasks: [{ task, taskId, roleId: "product", stepId, attempt: 1, flowId, state: "pending",
      capability, dispatch: { actor: "application", flowId, text: "开发一个 3D 赛车游戏。" } }],
  };
  let effect: DurableEffectRecord | undefined;
  let registeredIntent: DurableEffectRecord["intent"] | undefined;
  const settled: string[] = [];
  const admitted: DurableCapabilityEvent[] = [];
  const blockers: string[] = [];
  const store = {
    lookup: () => view,
    listCapabilityEvents: () => [],
    listEffects: () => effect ? [effect] : [],
    settleEffect: (_ref: typeof ref, result: NonNullable<DurableEffectRecord["result"]>) => {
      assert.equal(result.token, effect?.token);
      assert.equal(result.outcome, "succeeded");
      assert.equal(result.result?.turnId, "bound-turn");
      settled.push(result.key);
      effect = { ...effect!, state: "succeeded", result };
      return { ok: true };
    },
    block: (_ref: typeof ref, code: string, message: string) => { blockers.push(`${code}: ${message}`); },
    storeEvidence: () => ({ ok: true, value: { path: "ans-evidence/" + "b".repeat(64), sha256: "b".repeat(64) } }),
    submitCapability: async (_ref: typeof ref, event: DurableCapabilityEvent) => {
      assert.equal(effect?.state, "succeeded");
      if (!admitted.some(prior => prior.key === event.key)) admitted.push(event);
      return { ok: true, value: { key: event.key, state: "pending" } };
    },
  };
  const notes: string[] = [];
  const report: RuntimeReportSnapshotV1 = {
    version: 1, reportId: `report-${stage}`, taskId, source: { roleId: "product", runtime: "claude", turnId: "bound-turn" },
    status: stage === "A1" ? "failed" : "blocked", origin: stage === "A1" ? "terminal-fallback" : "submitted-report",
    at: new Date().toISOString(), evidence: stage === "A2" ? [{ text: "docs/missing.md", truncated: false, redacted: false }] : [], evidenceOmitted: 0,
    summary: { text: stage === "A1" ? "The role round failed." : "请确认游戏平台。", truncated: false, redacted: false },
  };
  let reports = [{ ...report, source: { ...report.source, turnId: "foreign-turn" } }];
  const deps = {
    durableWorkflow: {
      store: async () => store,
      registerDelivery: (_root: string, _clientId: string, delivery: { intent: DurableEffectRecord["intent"] }) => {
        assert.equal(registeredIntent, undefined);
        registeredIntent = delivery.intent;
      },
    },
    getListing: () => ({ governanceModel: "trio", roles: [
      { roleId: "chief", governanceFunction: "chief" }, { roleId: "convener", governanceFunction: "schedule" },
    ] }),
    readDurableReports: async () => reports,
    emitEvent: ({ roleId, event }: Parameters<SessionManagerDeps["emitEvent"]>[0]) => {
      assert.equal(roleId, "chief");
      notes.push(event.summary);
    },
  } as unknown as SessionManagerDeps;
  const messages: Array<{ roleId: string; source: string; taskId?: string; text: string }> = [];
  const route = new FixedWorkflowRoute({ sessions: new Map(), starTaskIds: new Set() } as unknown as FixedWorkflowRefs, {
    durableDecisionExecutor: () => undefined,
    appDispatchClientMessageId: () => "stable-client-id",
    pendingAppTaskDelivery: () => messages.length ? { queued: true, position: 1 } : undefined,
    enqueueDelivery: (_root, roleId, item) => messages.push({ roleId, source: item.sourceRoleId, taskId: item.taskId, text: item.text }),
    drainQueue: async () => {},
    drainAllQueuesFor: async () => {},
    openInternal: async () => assert.fail("Only the product dispatch should be queued"),
    findLiveRuntime: () => undefined,
  }, deps);
  await Promise.all([route.syncDurableTasks(view), route.syncDurableTasks(view)]);
  await route.syncDurableTasks(view);
  assert.equal(messages.length, 1);
  assert.ok(registeredIntent);
  effect = { intent: registeredIntent, state: "unknown", token: "claim-token",
    result: { key: registeredIntent.key, token: "claim-token", outcome: "unknown", evidence: "turn opened", result: { turnId: "bound-turn" } } };
  assert.deepEqual({ ...messages[0], text: undefined }, { roleId: "product", source: "application", taskId, text: undefined });
  assert.match(messages[0]!.text, /工作流 dw-intake 和 flowId racing-game/);
  let journal = await readTaskState(root);
  assert.equal(journal.records.size, 1);
  assert.equal(journal.events.filter(event => event.kind === "task.created").length, 1);
  assert.equal(journal.records.get(taskId)?.created?.sideEffect, stage === "A1" ? "read-only" : "docs");
  if (stage === "A2") assert.match(messages[0]!.text, /docs\/product\/racing-game-intent-vN\.md/);

  const handback = new Handback({} as HandbackRefs, {} as HandbackPorts, deps);
  await handback.resumeDurableReports(view, () => false);
  assert.equal(settled.length, 0);
  assert.equal(admitted.length, 0);
  if (stage === "A2") assert.match(blockers[0]!, /product-receipt-unverified/);
  else assert.deepEqual(blockers, []);
  reports = [report];
  await handback.resumeDurableReports(view, () => false);
  await new Handback({} as HandbackRefs, {} as HandbackPorts, deps).resumeDurableReports(view, () => false);
  assert.deepEqual(settled, [`model:${taskId}`]);
  assert.equal(admitted.length, 1);
  assert.equal(admitted[0]?.input.kind, "task-report");
  assert.equal(admitted[0]?.source.originId, "bound-turn");
  journal = await readTaskState(root);
  assert.equal(journal.records.get(taskId)?.reports.length, 1);
  assert.equal(notes.length, stage === "A1" ? 1 : 2);
  if (stage === "A2") assert.match(notes[1]!, /幕僚协调.*请确认游戏平台/);
  const persistedNotes = await readRoleLog(root, { roleId: "chief" });
  assert.equal(persistedNotes.entries.filter(row => row.ref === report.reportId).length, 1);
});

test("a durable card prompt reserves its producer before session open and rejects a retired step", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-durable-card-producer-fixture");
  const ref = { projectId: "project", instanceId: "dw-card", definitionId: "path-a", definitionVersion: 3,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const projection: DurableProjection = { ref, schema: 2, definitionName: "Path A", projectRoot, stepId: "confirm-proposal",
    stepName: "Proposal", action: "confirm-proposal", flowId: "race", attempt: 1, status: "waiting", engine: "healthy",
    pendingFacts: 0, metadata: { runtime: "claude" } };
  let live = projection;
  let opened = 0;
  let registered = 0;
  const pending = new Set<string>();
  const beginOpen = Promise.withResolvers<void>();
  const finishOpen = Promise.withResolvers<void>();
  const store = { lookup: () => live, listEffects: () => [], listCapabilityEvents: () => [], listFacts: () => [] };
  const route = new FixedWorkflowRoute({ sessions: new Map(), starTaskIds: new Set() } as unknown as FixedWorkflowRefs, {
    durableDecisionExecutor: () => undefined,
    appDispatchClientMessageId: key => key,
    pendingAppTaskDelivery: (_root, _role, _runtime, clientId) => pending.has(clientId) ? { queued: true } : undefined,
    enqueueDelivery: (_root, _role, item) => pending.add(item.clientMessageId!),
    drainQueue: async () => {},
    drainAllQueuesFor: async () => {},
    openInternal: async () => {
      opened++;
      beginOpen.resolve();
      await finishOpen.promise;
      return { ok: true } as Awaited<ReturnType<import("../../app/desktop/session/fixed-workflow/route.ts").FixedWorkflowPorts["openInternal"]>>;
    },
    findLiveRuntime: () => undefined,
  }, {
    durableWorkflow: { store: async () => store, isSession: () => true, registerDelivery: () => { registered++; } },
    getListing: () => ({ governanceModel: "trio", roles: [
      { roleId: "chief", governanceFunction: "chief" }, { roleId: "convener", governanceFunction: "schedule" },
    ] }),
    getRegisteredProjectLifecycle: () => ({}),
    customerInput: async () => assert.fail("There is no persisted customer card yet"),
  } as unknown as SessionManagerDeps);
  const first = route.syncDurableTasks(projection);
  await beginOpen.promise;
  await route.syncDurableTasks(projection);
  assert.equal(opened, 1);
  live = { ...projection, stepId: "prepare-personnel", attempt: 2 };
  finishOpen.resolve();
  await first;
  assert.equal(registered, 0);
  assert.equal(pending.size, 0);
  live = projection;
  await route.syncDurableTasks(projection);
  await route.syncDurableTasks(projection);
  assert.equal(opened, 2);
  assert.equal(registered, 1);
  assert.equal(pending.size, 1);
});

test("current A5 handback hashes only individually named proposal materials and preserves the original report", async t => {
  for (const variant of ["live-annotations", "bare-and-ascii", "unsafe", "retired", "unknown-send", "foreign-runtime", "foreign-role"] as const) await t.test(variant, async child => {
    const temporary = path.resolve(os.tmpdir());
    const projectRoot = await fs.mkdtemp(path.join(temporary, "ans-a5-evidence-"));
    child.after(() => {
      assert.equal(path.dirname(projectRoot), temporary);
      return fs.rm(projectRoot, { recursive: true, force: true });
    });
    const flowId = "intake-eaedc199e0f412ffa44a4352", stepId = "author-proposal", attempt = 2;
    const ref = { projectId: "project", instanceId: "dw-a5-current", definitionId: "path-a", definitionVersion: 7,
      definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
    const task: DurableTaskBinding = { taskId: "dw-0a63ca092aee70ea96b307bdd83ba8c1", roleId: "rapporteur", stage: "A5",
      parentTaskId: ref.instanceId, stageAttempt: attempt, executionAttempt: 1 };
    const pending: DurablePendingTask = { stepId, attempt, flowId, task, taskId: task.taskId, roleId: task.roleId, capability: "author-proposal",
      state: "pending", dispatch: { flowId, actor: "application", text: "Write the current proposal" } };
    const view: DurableProjection = { ref, schema: 2, projectRoot, stepId, attempt, action: "author-proposal", status: "waiting", engine: "healthy",
      workflowOwnedDispatch: true, flowId, definitionName: "Path A", stepName: "A5", pendingFacts: 0, metadata: { runtime: "claude" }, pendingTasks: [pending] };
    assert.ok((await appendTaskEvent(projectRoot, taskEvent("task.created", { from: "convener", to: task.roleId, taskId: task.taskId,
      workflowId: ref.instanceId, flowId, stage: "A5", text: pending.dispatch.text, idempotencyKey: `durable-task:${task.taskId}`, sideEffect: "docs" }))).ok);
    const files = [`docs/proposals/${flowId}-proposal-v1.md`, `docs/proposals/${flowId}-modules-v1.md`,
      `docs/proposals/${flowId}-roster-v1.md`, `docs/contracts/${flowId}-architecture-v1.md`];
    for (const file of files) {
      await fs.mkdir(path.dirname(path.join(projectRoot, file)), { recursive: true });
      await fs.writeFile(path.join(projectRoot, file), `# Current ${file}\n`);
    }
    const [proposal, modules, roster, architecture] = files as [string, string, string, string];
    const exactEntries = [
      `${proposal}（已获准写入；决策项与三圈条件验收）`, `${modules}（已获准写入；4 模块）`,
      `${roster}（已获准写入；3 角色、4 模块及 topology 块）`, `${architecture}（已获准写入；有向检查点和实驾证据契约）`,
      "只查询 doc_format 与 contract_check 的格式/字段说明；未执行游戏、未测得真实按键秒数或三圈实驾证据；A6 仍须选择定案",
    ];
    const note = (text: string) => ({ text, truncated: false, redacted: false });
    const unsafeEntries = [
      `证据：${proposal}`, `${proposal} + ${modules}`, `${proposal}（含 ${modules}）`, `${proposal}（追加） 拖尾`,
      `${proposal}（错误边界)`, `${proposal}\n（伪造）`, `${proposal}.backup`, `${proposal}（../外部）`,
      `${architecture.replace("/contracts/", "/proposals/")}`, `${proposal.replace(flowId, "another-flow")}`, `C:/${roster}`,
      `${roster.replace("/proposals/", "/proposals/../proposals/")}`, `${modules}\u200b`,
    ].map(note).concat({ text: modules, truncated: true, redacted: false }, { text: roster, truncated: false, redacted: true });
    const evidence = variant === "unsafe" ? unsafeEntries : (variant === "bare-and-ascii"
      ? [proposal, `${modules} (Written and reviewed)`, roster, architecture, proposal] : exactEntries).map(note);
    const report: RuntimeReportSnapshotV1 = { version: 1, reportId: "current-a5", taskId: task.taskId,
      source: { roleId: variant === "foreign-role" ? "product" : task.roleId, runtime: variant === "foreign-runtime" ? "codex" : "claude", turnId: "actual-a5-turn" },
      status: "completed", origin: "submitted-report", at: new Date().toISOString(), summary: note("真实回交原文"), evidence, evidenceOmitted: 0 };
    const key = `model:${task.taskId}`;
    const model: DurableEffectRecord = { intent: { key, kind: "model-send", stepId, attempt: variant === "retired" ? attempt - 1 : attempt,
      task, expected: { roleId: task.roleId, runtime: "claude" } }, token: "actual-send", state: variant === "unknown-send" ? "unknown" : "succeeded",
      result: { key, token: "actual-send", outcome: variant === "unknown-send" ? "unknown" : "succeeded", evidence: "model send fixture",
        result: { turnId: "actual-a5-turn" } } };
    const captured: { report: RuntimeReportSnapshotV1; handback: TaskHandback; artifacts: DurableEvidenceRef[] }[] = [];
    const reads: string[] = [];
    const storedReports: DurableCapabilityEvent[] = [];
    const store = { listCapabilityEvents: () => [], listEffects: () => [model],
      readEvidence: async (_root: string, file: string) => {
        reads.push(file);
        assert.ok(files.includes(file));
        return { ok: true, value: { path: file, sha256: durableHash(await fs.readFile(path.join(projectRoot, file), "utf8")) } };
      },
      storeEvidence: (_ref: typeof ref, value: typeof captured[number]) => {
        captured.push(value);
        return { ok: true, value: { path: "ans-evidence/report", sha256: "c".repeat(64) } };
      },
      submitCapability: async (_ref: typeof ref, event: DurableCapabilityEvent) => {
        storedReports.push(event);
        return { ok: true, value: { state: "pending" } };
      },
    };
    const deps = { durableWorkflow: { store: async () => store }, readDurableReports: async () => [report] } as unknown as SessionManagerDeps;
    await new Handback({} as HandbackRefs, {} as HandbackPorts, deps).resumeDurableReports(view, () => false);
    if (variant !== "live-annotations" && variant !== "bare-and-ascii" && variant !== "unsafe") {
      assert.deepEqual([reads.length, captured.length, storedReports.length], [0, 0, 0]);
      return;
    }
    assert.equal(storedReports[0]?.input.kind, "task-report");
    assert.deepEqual(captured[0]?.report, report);
    assert.deepEqual(captured[0]?.handback.evidence, evidence.map(item => item.text));
    const expected = variant === "unsafe" ? [] : files.sort();
    assert.deepEqual(reads, expected);
    assert.deepEqual(captured[0]?.artifacts, expected.map(file => ({ path: file, sha256: durableHash(`# Current ${file}\n`) })));
    assert.deepEqual((await readTaskState(projectRoot)).records.get(task.taskId)?.reports[0]?.evidence, evidence.map(item => item.text));
  });
});

test("A12a binds the actual settled criteria write independently of report wording", async context => {
  const variants = ["annotated", "plain", "same-path-edit", "missing", "unknown-write", "tampered", "foreign-flow", "foreign-task",
    "foreign-role", "retired-attempt", "foreign-step", "ambiguous-version", "foreign-model-binding"] as const;
  for (const variant of variants) await context.test(variant, async subtest => {
    const temporary = await fs.realpath(os.tmpdir());
    const projectRoot = await fs.mkdtemp(path.join(temporary, "ans-criteria-proof-"));
    subtest.after(() => {
      assert.equal(path.dirname(projectRoot), temporary);
      return fs.rm(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });
    const ref = { projectId: "project", instanceId: "dw-criteria", definitionId: "path-a", definitionVersion: 4,
      definitionDigest: "b".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
    const flowId = "racing-test";
    const stepId = "open-standard";
    const task: DurableTaskBinding = { taskId: "dw-verification", roleId: "verifier", stage: "A12a", parentTaskId: ref.instanceId,
      stageAttempt: 1, executionAttempt: 1 };
    const view: DurableProjection = { ref, schema: 2, definitionName: "Path A", projectRoot,
      stepId: "implement", stepName: "Implementation", action: "governed-implementation", flowId, attempt: 1,
      status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "claude" }, workflowOwnedDispatch: true,
      pendingTasks: [{ task, taskId: task.taskId, roleId: task.roleId, stepId, attempt: 1, flowId,
        state: "pending", capability: "independent-standard", dispatch: { actor: "application", flowId, text: "Write the criteria" } }] };
    assert.ok((await appendTaskEvent(projectRoot, taskEvent("task.created", { from: "convener", to: task.roleId, taskId: task.taskId,
      workflowId: ref.instanceId, flowId, stage: "A12a", text: "Write the criteria", idempotencyKey: `durable-task:${task.taskId}`, sideEffect: "docs" }))).ok);
    const file = `docs/quality/${flowId}-criteria-v1.md`;
    const absolute = path.join(projectRoot, file);
    const content = "# Criteria\n\nVerify the race starts and ends.\n";
    const sha256 = durableHash(content);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, variant === "tampered" ? "Changed outside the original turn" : content);
    const report: RuntimeReportSnapshotV1 = {
      version: 1, reportId: "report-a12a", taskId: task.taskId, source: { roleId: task.roleId, runtime: "claude", turnId: "criteria-turn" },
      status: "completed", origin: "submitted-report", at: new Date().toISOString(), evidenceOmitted: 0,
      evidence: [{ text: variant === "plain" || variant === "missing" ? file : `证据：${file}（已写入并回读）`, truncated: false, redacted: false }],
      summary: { text: "已完成验收标准。", truncated: false, redacted: false },
    };
    const model: DurableEffectRecord = {
      intent: { key: `model:${task.taskId}`, kind: "model-send", stepId, attempt: 1,
        task: variant === "foreign-model-binding" ? { ...task, executionAttempt: 2 } : task,
        expected: { roleId: task.roleId, runtime: "claude" } }, token: "model-token", state: "succeeded",
      result: { key: `model:${task.taskId}`, token: "model-token", outcome: "succeeded", evidence: "original send", result: { turnId: "criteria-turn" } },
    };
    const write = (key: string, filePath: string, hash: string): DurableEffectRecord => ({
      intent: { key, kind: "task-write", stepId: variant === "foreign-step" ? "other-standard" : stepId,
        attempt: variant === "retired-attempt" ? 2 : 1,
        task: { ...task, taskId: variant === "foreign-task" ? "dw-another-task" : task.taskId,
          roleId: variant === "foreign-role" ? "other-verifier" : task.roleId }, expected: { paths: [filePath], contentSha256: hash, operation: "write" } },
      token: "write-token", state: variant === "unknown-write" ? "unknown" : "succeeded",
      result: { key, token: "write-token", outcome: variant === "unknown-write" ? "unknown" : "succeeded", evidence: "actual file write" },
    });
    const writes = variant === "missing" ? [] : [write("file:original", variant === "foreign-flow" ? "docs/quality/alien-criteria-v1.md" : file, sha256)];
    if (variant === "ambiguous-version") writes.push(write("file:another-version", `docs/quality/${flowId}-criteria-v2.md`, sha256));
    if (variant === "same-path-edit") writes.unshift(write("file:before-edit", file, durableHash("Earlier content")));
    const recorded = new Map<string, DurableCapabilityEvent>();
    const captured: Array<{ artifacts: DurableEvidenceRef[]; handback: TaskHandback }> = [];
    const store = {
      listEffects: (_ref: typeof ref, kind: string) => kind === "task-write" ? writes : kind === "model-send" ? [model] : [],
      listCapabilityEvents: () => [],
      readEvidence: async (_root: string, relative: string) => {
        assert.equal(relative, file);
        return { ok: true as const, value: { path: relative, sha256: durableHash(await fs.readFile(absolute, "utf8")) } };
      },
      storeEvidence: (_ref: typeof ref, evidence: (typeof captured)[number]) => {
        captured.push(evidence);
        return { ok: true as const, value: { path: "ans-evidence/" + "c".repeat(64), sha256: "c".repeat(64) } };
      },
      submitCapability: async (_ref: typeof ref, event: DurableCapabilityEvent) => {
        const previous = recorded.get(event.key);
        if (previous) assert.deepEqual(event, previous);
        recorded.set(event.key, event);
        return { ok: true as const, value: { key: event.key, state: "pending" } };
      },
    };
    const deps = { durableWorkflow: { store: async () => store }, readDurableReports: async () => [report] } as unknown as SessionManagerDeps;
    await new Handback({} as HandbackRefs, {} as HandbackPorts, deps).resumeDurableReports(view, () => false);
    if (variant === "foreign-model-binding") {
      assert.equal(captured.length, 0);
      assert.equal(recorded.size, 0);
      return;
    }
    await new Handback({} as HandbackRefs, {} as HandbackPorts, deps).resumeDurableReports(view, () => false);
    assert.equal(recorded.size, 1);
    const event = recorded.get(`report:${report.reportId}`);
    assert.equal(event?.stepId, stepId);
    assert.equal(event?.attempt, 1);
    assert.equal(event?.source.originId, report.source.turnId);
    assert.equal((await readTaskState(projectRoot)).records.get(task.taskId)?.reports.length, 1);
    const accepted = variant === "annotated" || variant === "plain" || variant === "same-path-edit";
    assert.deepEqual(captured.map(item => item.artifacts), accepted ? [[{ path: file, sha256 }], [{ path: file, sha256 }]] : [[], []]);
    assert.deepEqual(captured[0]?.handback.evidence, [report.evidence[0]?.text]);
    const typed = store as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
    const review = await workflowReviewProof(typed, view, "A12a", flowId, captured[0]!.handback, captured[0]!.artifacts);
    assert.equal(review.ok, accepted);
    if (accepted) {
      await fs.appendFile(absolute, "\nUntrusted later edit");
      assert.equal((await workflowReviewProof(typed, view, "A12a", flowId, captured[0]!.handback, captured[0]!.artifacts)).ok, false);
    }
  });
});

test("v11 hands the formal A12a close to Service and mirrors its settled outcome", async context => {
  for (const mode of ["accepted", "rework", "missing", "restarted", "exhausted", "drift", "other-turn", "not-formal"] as const) {
    await context.test(mode, async t => {
      const temporary = await fs.realpath(os.tmpdir());
      const root = await fs.mkdtemp(path.join(temporary, "ans-a12a-rework-"));
      t.after(() => {
        assert.equal(path.dirname(root), temporary);
        return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      });
      const ref = { projectId: "project", instanceId: "dw-standard", definitionId: "path-a", definitionVersion: 11,
        definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
      const task: DurableTaskBinding = { taskId: "dw-review", roleId: "verifier", stage: "A12a", stageAttempt: 1, executionAttempt: 1,
        parentTaskId: ref.instanceId };
      const file = "docs/quality/dungeon-criteria-v1.md";
      const revisionPath = "docs/quality/dungeon-criteria-v2.md";
      const original = { path: file, sha256: "b".repeat(64) };
      const evidence = { path: "ans-evidence/" + "c".repeat(64), sha256: "c".repeat(64) };
      const capabilities = { stage: "A12a", status: [] } as const;
      const pending: DurablePendingTask = { task, taskId: task.taskId, roleId: task.roleId, stepId: "open-standard", attempt: 1,
        flowId: "dungeon", capability: "independent-standard", state: "reported", reviewWritePath: file,
        dispatch: { actor: "application", flowId: "dungeon", text: "Prepare the criteria." }, report: { key: "report:standard", evidence } };
      const view: DurableProjection = { ref, schema: 2, projectRoot: root, stepId: pending.stepId, attempt: 1, flowId: pending.flowId,
        definitionName: "Path A", stepName: "A12a", action: "independent-standard", pendingFacts: 0, metadata: { runtime: "claude" },
        status: "waiting", engine: "healthy", workflowOwnedDispatch: true, standardReworkEnabled: true, pendingTasks: [pending] };
      assert.ok((await appendTaskEvent(root, taskEvent("task.created", { from: "convener", to: task.roleId, taskId: task.taskId,
        workflowId: ref.instanceId, flowId: pending.flowId, stage: "A12a", text: pending.dispatch.text,
        idempotencyKey: "durable-task:" + task.taskId, sideEffect: "docs" }))).ok);
      const handback: TaskHandback = { roleId: task.roleId, taskId: task.taskId, status: "completed", summary: "Formal criteria report.",
        evidence: [], at: new Date().toISOString(), turnId: "actual-turn", runtime: "claude", origin: mode === "not-formal" ? undefined : "submitted-report" };
      const rework: DurableStandardRework = {
        task, reportKey: pending.report!.key, report: evidence, turnId: handback.turnId!, stepId: pending.stepId, entry: 1,
        expectedPath: file, ...(mode === "missing" ? { missingOriginal: true } : { original }),
        diagnostic: { code: "verification-plan-invalid", message: "AC-17 uses a command outside the signed form." },
        basis: { definitionDigest: ref.definitionDigest, governanceDigest: "d".repeat(64), baseline: { branch: "main", oid: "e".repeat(40) },
          teamPlanKey: "confirmed-team", roster: evidence },
        capabilities, capabilitiesDigest: "f".repeat(64), retriesUsed: mode === "exhausted" ? 2 : 1, exhausted: mode === "exhausted",
      };
      const attempted: DurableCapabilityEvent[] = [];
      const sent: string[] = [];
      const notifications: string[] = [];
      const artifacts = mode === "missing" ? [] : [original];
      let activations = 0;
      let live = view;
      let closeHasSettled = false;
      const store = {
        lookup: () => live,
        getEvidence: () => ({ handback, artifacts }),
        readEvidence: () => assert.fail("The v11 A12a adapter must leave file proof and classification to Service"),
        listCapabilityEvents: () => [],
        listEffects: () => [{ state: "succeeded", intent: { key: "model:" + task.taskId },
          result: { result: { turnId: mode === "other-turn" ? "stale-turn" : handback.turnId } } }],
        submitCapability: async (candidate: typeof ref, event: DurableCapabilityEvent) => {
          assert.deepEqual(candidate, ref);
          if (closeHasSettled) return { ok: true, value: { key: event.key, state: "ignored" } };
          attempted.push(event);
          assert.deepEqual(event, { key: "workflow-close:" + task.taskId + ":" + pending.report!.key, stepId: pending.stepId, attempt: 1,
            flowId: pending.flowId, source: { roleId: "host", originId: task.taskId, parentTaskId: ref.instanceId },
            input: { kind: "task-closed", task, reportKey: pending.report!.key, outcome: "accepted",
              ...(artifacts.length ? { documents: artifacts } : {}) } });
          if (mode === "drift") return { ok: false, code: "workflow-standard-authority-drift", message: "The signed materials drifted." };
          closeHasSettled = true;
          if (mode === "rework" || mode === "missing" || mode === "exhausted") {
            live = { ...view, standardRework: rework, ...(mode === "exhausted" ? { status: "blocked" } : {}) };
          }
          return { ok: true, value: { key: event.key, state: "pending" } };
        },
      };
      const createStage = () => new FixedWorkflowStageDispatch(
        { sessions: new Map(), evidence: {} as never }, { durableDecisionExecutor: () => undefined },
        { durableWorkflow: { store: async () => store, activate() { activations++; } } } as unknown as SessionManagerDeps, {
          durableRuntime: () => "claude",
          emitDeliveryNote: (_root, _runtime, roleId, _fallback, summary) => { assert.equal(roleId, "chief"); notifications.push(summary); },
          queueDurablePrompt: async () => assert.fail("A12a uses its original materialized workflow task"),
          materializeDurableTask: async (_view, input) => {
            assert.equal(input.roleId, task.roleId);
            assert.equal(input.stage, "A12a");
            assert.equal(input.taskId, "dw-revision");
            sent.push(input.details.text);
          },
        });
      const retry: DurablePendingTask = { ...pending, task: { ...task, taskId: "dw-revision", stageAttempt: 2 }, taskId: "dw-revision",
        report: undefined, state: "pending", attempt: 2, reviewWritePath: revisionPath,
        dispatch: { ...pending.dispatch, text: rework.diagnostic.message } };
      if (mode === "restarted") {
        live = { ...view, attempt: 2, pendingTasks: [retry], standardRework: rework };
        await createStage().sync.syncGraphTasks(live, "chief", "convener");
        assert.equal((await readTaskState(root)).records.get(task.taskId)?.closed?.outcome, "rework");
        assert.equal(sent.length, 1);
        assert.ok(sent[0]!.includes(revisionPath) && sent[0]!.includes(rework.diagnostic.message));
        assert.equal(attempted.length, 0);
        return;
      }
      const adapter = createStage();
      await Promise.all([adapter.sync.syncGraphTasks(view, "chief", "convener"), adapter.sync.syncGraphTasks(view, "chief", "convener")]);
      const state = await readTaskState(root);
      assert.equal(state.errors.length, 0);
      const outcome = state.records.get(task.taskId)?.closed?.outcome;
      if (mode === "other-turn" || mode === "not-formal") {
        assert.equal(attempted.length, 0);
        assert.equal(activations, 0);
        assert.equal(outcome, undefined);
        return;
      }
      assert.equal(attempted.length, 1);
      if (mode === "drift") {
        assert.equal(outcome, undefined);
        assert.equal(activations, 0);
        assert.equal(notifications.length, 1);
        assert.match(notifications[0]!, /signed materials drifted/);
        return;
      }
      assert.equal(activations, 1);
      assert.equal(outcome, mode === "rework" || mode === "missing" ? "rework" : mode === "exhausted" ? "rejected" : "accepted");
      if (mode === "exhausted") {
        assert.equal(notifications.length, 1);
        assert.ok(notifications[0]!.includes(rework.diagnostic.message) && notifications[0]!.includes(file) && notifications[0]!.includes(original.sha256));
      } else assert.deepEqual(notifications, []);
      await createStage().sync.syncGraphTasks(view, "chief", "convener");
      assert.equal(attempted.length, 1);
      assert.equal(activations, 1);
    });
  }
});

test("A12b routes an exact blocked report before any close and gives the chief one durable handback", async t => {
  const temporary = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(temporary, "ans-assessment-report-"));
  t.after(() => {
    assert.equal(path.dirname(root), temporary);
    return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const ref = { projectId: "project", instanceId: "dw-assessment", definitionId: "path-a", definitionVersion: 10,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "dw-review", roleId: "verifier", stage: "A12b", stageAttempt: 1,
    executionAttempt: 1, parentTaskId: ref.instanceId };
  const producer = { ...task, taskId: "dw-implementation", roleId: "convener", stage: "A11" } as const;
  const candidateOid = "b".repeat(40);
  const standard = { path: "docs/quality/dungeon-criteria-v1.md", sha256: "c".repeat(64) };
  const basis = { candidateOid, standard, generation: 2, branch: "ans/task/dw-assessment", approvalDigest: "d".repeat(64) };
  const file = "docs/quality/dungeon-report-v1.md";
  const text = `---\ncandidateOid: ${candidateOid}\noutcome: blocked\ndisposition: {kind: evidence, requirements: [AC-4]}\n---\nMissing AC-4 evidence.\n`;
  const absolute = path.join(root, file);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, text);
  const reportDocument = { path: file, sha256: durableHash(text) };
  const reportEvidence = { path: `ans-evidence/${"e".repeat(64)}`, sha256: "e".repeat(64) };
  const handback: TaskHandback = { roleId: task.roleId, taskId: task.taskId, status: "blocked", summary: "AC-4 lacks its receipt.",
    evidence: [], at: new Date().toISOString(), turnId: "bound-turn", runtime: "claude", origin: "submitted-report" };
  const pending: DurablePendingTask = { task, taskId: task.taskId, roleId: task.roleId, stepId: "assess", attempt: 1, flowId: "dungeon",
    capability: "independent-assessment", state: "reported", reviewWritePath: file,
    dispatch: { actor: "application", flowId: "dungeon", text: "Audit" }, report: { key: "report:verified", evidence: reportEvidence } };
  const view: DurableProjection = { ref, schema: 2, projectRoot: root, stepId: "assess", attempt: 1, flowId: "dungeon",
    definitionName: "Path A", stepName: "A12b", action: "independent-assessment", pendingFacts: 0, metadata: { runtime: "claude" },
    status: "waiting", engine: "healthy", evidenceAuditEnabled: true, assessmentDispositionEnabled: true, workflowOwnedDispatch: true,
    pendingTasks: [pending], evidenceAudit: { basis, state: "ready", requirements: [], records: [], missing: [], writePaths: [] },
    implementation: { kind: "implementation-accepted", source: "convener", key: "implemented", stepId: "implement", attempt: 1,
      task: producer, reportKey: "report:operations", operatorReport: reportEvidence } };
  const disposition: DurableAssessmentDisposition = { key: "bound-disposition", kind: "evidence", task,
    reportKey: pending.report!.key, reportDocument, basis, reason: handback.summary, requirements: ["AC-4"] };
  let live = view;
  let recorded = 0;
  let acknowledged = 0;
  const UI: string[] = [];
  const store = {
    lookup: () => live, listCapabilityEvents: () => [],
    listEffects: (_ref: typeof ref, kind: string) => kind === "task-commit"
      ? [{ state: "succeeded", intent: { task: producer }, result: { result: { oid: candidateOid } } }]
      : [{ state: "succeeded", intent: { key: `model:${task.taskId}` }, result: { result: { turnId: handback.turnId } } }],
    readEvidence: async (_root: string, filePath: string) => ({ ok: true, value: { path: filePath, sha256: durableHash(await fs.readFile(absolute, "utf8")) } }),
    getEvidence: () => ({ handback, artifacts: [reportDocument] }),
    submitCapability: () => assert.fail("A blocked A12b report cannot close the review"),
    recordAssessmentDisposition: async (refInput: typeof ref, input: unknown, current: () => boolean) => {
      assert.deepEqual(refInput, ref);
      assert.deepEqual(input, { task, reportKey: pending.report!.key, reportDocument });
      assert.equal(current(), true);
      live = { ...view, assessmentDisposition: disposition };
      recorded++;
      return { ok: true };
    },
    acknowledgeAssessmentDisposition: async (refInput: typeof ref, key: string, current: () => boolean) => {
      assert.deepEqual(refInput, ref);
      assert.equal(key, disposition.key);
      assert.equal(current(), true);
      const log = await readRoleLog(root, { roleId: "chief" });
      assert.deepEqual(log.entries.map(entry => entry.ref), ["assessment-disposition:bound-disposition"]);
      live = { ...live, assessmentDisposition: { ...disposition, notified: true } };
      acknowledged++;
      return { ok: true };
    },
  };
  const stage = new FixedWorkflowStageDispatch({ sessions: new Map(), evidence: {} as never }, { durableDecisionExecutor: () => undefined },
    { durableWorkflow: { store: async () => store, activate() {} } } as unknown as SessionManagerDeps, {
      durableRuntime: () => "claude", emitDeliveryNote: (_root, _runtime, roleId, _fallback, summary) => {
        assert.equal(roleId, "chief");
        UI.push(summary);
      },
      queueDurablePrompt: async () => assert.fail("An ordinary model turn cannot carry this report"),
      materializeDurableTask: async () => assert.fail("The auditor should not be redispatched while handling its report"),
    });
  await stage.sync.syncGraphTasks(view, "chief", "convener");
  assert.equal(recorded, 1);
  await stage.sync.syncGraphTasks(live, "chief", "convener");
  assert.equal(recorded, 1);
  const unacknowledged = live;
  assert.deepEqual(await Promise.all([stage.sync.syncBlockedScope(unacknowledged, "chief", "convener"),
    stage.sync.syncBlockedScope(unacknowledged, "chief", "convener")]), [true, true]);
  assert.equal(acknowledged, 1);
  assert.equal(UI.length, 1);
  assert.ok(UI[0]!.includes(reportDocument.sha256) && UI[0]!.includes(file) && UI[0]!.includes(candidateOid));
  assert.equal(await stage.sync.syncBlockedScope(live, "chief", "convener"), false);
  assert.equal(UI.length, 1);
  const parentTask = { ...producer, taskId: "dw-proof-operator", stageAttempt: 2 };
  const operator: DurablePendingTask = { ...pending, task: parentTask, taskId: parentTask.taskId, roleId: parentTask.roleId,
    stepId: "implement", attempt: 2, state: "pending", capability: "operations-implementation", report: undefined };
  const retry: DurableProjection = { ...live, stepId: "implement", action: "operations-implementation", attempt: 2,
    pendingTasks: [operator], implementationItems: [],
    assessmentDisposition: { ...disposition, notified: true, inherited: [
      { workItemId: "terminal-entry", taskId: "dw-terminal", reportKey: "report:terminal", commitOid: candidateOid },
    ] } };
  const operations = nextOperationsDelivery(store as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, retry, false);
  assert.equal(operations?.task.taskId, parentTask.taskId);
  assert.match(operations?.text ?? "", /仅补取 A12b[\s\S]*AC-4[\s\S]*dw-terminal/);
  assert.ok(operations?.text.includes(candidateOid));
  assert.doesNotMatch(operations?.text ?? "", /每次使用 dispatch_task 派一项/);
});

test("v10 same-candidate evidence retries retain the original approved production test scope", async t => {
  const temporary = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(temporary, "ans-evidence-retest-"));
  t.after(() => {
    assert.equal(path.dirname(root), temporary);
    return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const approvedTest = "src/engine.test.mjs";
  const alternateTest = "src/smoke.test.mjs";
  const collectorTest = "docs/verification/dungeon/supplement.test.mjs";
  const reviewerTest = "docs/quality/reviewer.test.mjs";
  for (const file of [approvedTest, alternateTest, collectorTest, reviewerTest]) {
    const full = path.join(root, file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, "import 'node:test';\n");
  }
  git(root, "init", "-b", "main");
  git(root, "add", approvedTest, alternateTest, collectorTest, reviewerTest);
  git(root, "-c", "user.name=ANS Test", "-c", "user.email=ans-test@example.invalid", "commit", "-m", "Evidence retry fixture");
  const candidateOid = git(root, "rev-parse", "HEAD");
  const ref = { projectId: "project", instanceId: "dw-evidence-retest", definitionId: "path-a", definitionVersion: 10,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const parent: DurableTaskBinding = { taskId: "dw-operations", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const worker = { ...parent, taskId: "dw-engine", parentTaskId: "dw-original-operations", roleId: "game-engine", stageAttempt: 1 };
  const collector = { ...parent, taskId: "dw-proof", roleId: "acceptance-evidence-collector", parentTaskId: parent.taskId };
  const standard = { path: "docs/quality/dungeon-criteria-v1.md", sha256: "b".repeat(64) };
  const basis = { candidateOid, standard, generation: 3, branch: "main", approvalDigest: "c".repeat(64) };
  const order: DurableEvidenceWorkOrder = { basis, task: collector, parentTask: parent, requirementIds: ["AC-1"],
    writePaths: ["docs/verification/dungeon/"] };
  const dispatch = { actor: "application" as const, flowId: "dungeon", text: "Collect evidence" };
  const accepted: DurablePendingTask = { task: worker, taskId: worker.taskId, roleId: worker.roleId, stepId: "implement",
    attempt: 1, flowId: dispatch.flowId, capability: "operations-implementation", state: "accepted", dispatch,
    workItemId: worker.roleId, workOrder: { task: worker, workItemId: worker.roleId, paths: ["src/"], standard,
      schema: "implementation-work-order/v1", digest: "d".repeat(64), capabilitiesDigest: "e".repeat(64), requirements: [], deferredChecks: [] } };
  const collecting: DurablePendingTask = { task: collector, taskId: collector.taskId, roleId: collector.roleId, stepId: "implement", attempt: 2,
    flowId: dispatch.flowId, capability: "operations-implementation", state: "pending", dispatch, evidenceWorkOrder: order };
  const caption = evidenceCollectionPrompt({ ...collecting, evidenceWorkOrder: { ...order,
    sourceReceipts: [{ receiptId: "actual-receipt", taskId: worker.taskId, requirementId: "AC-1",
      case: "locks the opened route", behavior: "打开路线后锁定", argv: ["node", "--test", approvedTest] }] } });
  assert.match(caption, /"receiptId":"actual-receipt","case":"locks the opened route","behavior":"打开路线后锁定"/);
  assert.doesNotMatch(caption, /engine\.test\.mjs/);
  assert.match(caption, /候选提交证据.*由应用从真实 Git 候选自动生成/);
  const command = ["node", "--test", "src/"];
  let view: DurableProjection = { ref, schema: 2, projectRoot: root, definitionName: "Path A", stepId: "implement", stepName: "A11", attempt: 2,
    action: "operations-implementation", status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "claude" },
    flowId: dispatch.flowId, assessmentDispositionEnabled: true, implementationItems: [], pendingTasks: [accepted, collecting],
    writeSets: [{ roleId: worker.roleId, paths: ["src/"] }, { roleId: collector.roleId, paths: order.writePaths },
      { roleId: "independent-reviewer", paths: ["docs/quality/"] }],
    evidenceAudit: { basis, collector, state: "collecting", records: [], missing: [], writePaths: order.writePaths,
      requirements: [{ id: "AC-1", stage: "A12b", capability: "module-shell", source: "task-command", evidence: ["command-receipt"],
        paths: [collectorTest, reviewerTest] }] } };
  const turnId = "evidence-turn";
  const intent = { key: `model:${collector.taskId}`, kind: "model-send", stepId: "implement", attempt: 2, task: collector };
  const lifetime = new AbortController();
  const session = { projectRoot: root, roleId: collector.roleId, runtime: "claude", busy: true, assignedTaskId: collector.taskId,
    origins: { running: { turnId, taskId: collector.taskId, clientMessageId: "proof-message" } },
    interactionState: { turn: { signal: lifetime.signal }, lifetime } } as unknown as LiveSession;
  const store = { lookup: () => view, evidenceAuditAccess: () => "collect",
    listEffects: () => [{ intent, state: "succeeded", result: { result: { turnId } } }] };
  const durable = { delivery: () => ({ ref, intent, roleId: collector.roleId, runtime: "claude", selectionId: "selection" }),
    lookup: async () => view, store: async () => store } as unknown as DesktopDurableWorkflow;
  const guard = desktopEvidenceCollectionCommandGuard(durable, () => session, () => "selection");
  const invocation = { turnId, toolCallId: "actual-test" };
  for (const implementationItems of [[], [{ id: worker.roleId, roleId: worker.roleId, paths: ["src/repair.mjs"] }]]) {
    view = { ...view, implementationItems };
    const permit = await guard(invocation);
    if (permit.mode !== "retest") assert.fail("Expected current collector strict retest");
    assert.equal("approvedCommands" in permit, false);
    assert.deepEqual(permit.modulePaths, ["src/"]);
    assert.equal((await verifyImplementationRetestInputs(root, candidateOid, permit.modulePaths, command)).ok, false);
    assert.equal((await verifyImplementationRetestInputs(root, candidateOid, permit.modulePaths, ["node", "--test", approvedTest])).ok, true);
    assert.equal((await verifyImplementationRetestInputs(root, candidateOid, permit.modulePaths, ["node", "--test", alternateTest])).ok, true);
    assert.equal((await verifyImplementationRetestInputs(root, candidateOid, permit.modulePaths, ["node", "--test", collectorTest])).ok, false);
    assert.equal((await verifyImplementationRetestInputs(root, candidateOid, permit.modulePaths, ["node", "--test", reviewerTest])).ok, false);
  }
  const originalModelKey = intent.key;
  intent.key = evidenceHandbackModelKey(collector.taskId, basis.generation);
  assert.deepEqual(await guard(invocation), { mode: "denied" }, "The same task cannot run shell in its correction turn");
  intent.key = evidenceFormalRecoveryModelKey("actual-interruption");
  assert.deepEqual(await guard(invocation), { mode: "denied" }, "Formal recovery cannot launch collection commands");
  intent.key = originalModelKey;
  const activeAudit = view.evidenceAudit!;
  view = { ...view, evidenceAudit: { ...activeAudit, reuseOnly: true } };
  assert.deepEqual(await guard(invocation), { mode: "denied" }, "Existing evidence does not authorize another execution");
  assert.match(evidenceCollectionPrompt(collecting, true), /仅复用已保存.*不重复测试.*逐条明确报告缺项/);
  view = { ...view, evidenceAudit: { ...activeAudit, basis: { ...basis, generation: basis.generation + 1 } } };
  assert.deepEqual(await guard(invocation), { mode: "denied" });
});

test("A12b collection accepts bounded case and behavior only for actual command evidence", () => {
  const execution = { requirementId: "AC-1", source: "task-command", path: "", receiptId: "actual-receipt",
    case: "locks the opened route", behavior: "打开路线后锁定" };
  const file = { requirementId: "AC-2", source: "candidate-file", path: "src/main.mjs" };
  const missing = { requirementId: "AC-3", reason: "现有输出缺少对应结果" };
  const read = (rows: object[]) => readCollectionEvidence(rows.map(row => JSON.stringify(row)));
  assert.deepEqual(read([execution, file, missing]), { artifacts: [execution, file], missing: [missing] });
  const { case: _testCase, behavior: _behavior, ...legacy } = execution;
  assert.deepEqual(read([legacy]), { artifacts: [legacy], missing: [] });
  for (const invalid of [{ ...file, case: "伪证据" }, { ...missing, behavior: "不属于缺项" },
    { ...execution, case: "x".repeat(257) }, { ...execution, case: "测试\n名称" },
    { ...execution, case: undefined }, { ...execution, receiptId: "" }, { ...execution, extra: true }]) {
    assert.equal(read([invalid]), undefined);
  }
});

test("collector handback diagnoses every malformed item and preserves valid rows", () => {
  const evidence = { requirementId: "AC-7", path: "src/main.ts", source: "candidate-file" };
  const input = [
    "src/one.ts", "src/two.ts", "src/three.ts", "src/four.ts", "Test notes", "The report summary is complete",
    JSON.stringify(evidence), "[]", "{invalid", '{"requirementId":"","path":0,"source":"none","extra":true}',
    '{"requirementId":"AC-8","reason":" ","path":"src/main.ts"}',
    '{"requirementId":"AC-9","path":"","source":"task-command","receiptId":[],"behavior":"Action"}',
  ];
  const parsed = diagnoseCollectionEvidence(input);
  assert.deepEqual(parsed.artifacts, [evidence]);
  assert.deepEqual(parsed.missing, []);
  assert.deepEqual(parsed.diagnostics.map(row => row.index), [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12]);
  for (const diagnostic of parsed.diagnostics.slice(0, 6)) assert.match(diagnostic.reason, /裸路径或说明.*JSON 对象/);
  assert.match(parsed.diagnostics[6]!.reason, /JSON 对象.*数组/);
  assert.match(parsed.diagnostics[7]!.reason, /JSON.*语法无效/);
  assert.match(parsed.diagnostics[8]!.reason, /requirementId.*path.*source.*extra/);
  assert.match(parsed.diagnostics[9]!.reason, /reason.*多余字段.*path/);
  assert.match(parsed.diagnostics[10]!.reason, /receiptId.*behavior.*case/);
  assert.equal(readCollectionEvidence(input), undefined);
});

test("collector correction can rebind a persisted queue and denies writes through the normal host claim", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-evidence-handback-guard");
  const ref = { projectId: "project", instanceId: "dw-evidence-handback", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "dw-collector", roleId: "acceptance-evidence-collector", parentTaskId: "dw-convener",
    stage: "A11", stageAttempt: 1, executionAttempt: 1 };
  const parentTask = { ...task, taskId: task.parentTaskId, roleId: "convener", parentTaskId: ref.instanceId };
  const basis = { branch: "task-branch", candidateOid: "b".repeat(40), standard: { path: "docs/quality/game-criteria-v1.md", sha256: "c".repeat(64) },
    generation: 1, approvalDigest: "d".repeat(64) };
  const originalReport = { path: "ans-evidence/" + "e".repeat(64), sha256: "e".repeat(64) };
  const view: DurableProjection = { ref, schema: 2, definitionName: "Path A", projectRoot, stepId: "implement", stepName: "A11", attempt: 1,
    status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "pi" }, flowId: "game",
    evidenceCollectionHandback: { state: "pending", key: "durable-rejection", task, parentTask, basis, originalEffectKey: "model:" + task.taskId,
      originalReportKey: "report:original-report", originalReport, originalTurnId: "original-turn", runtime: "pi",
      diagnostics: [{ index: 1, reason: "Malformed original row." }], executionKeys: [] } };
  const modelKey = evidenceHandbackModelKey(task.taskId, basis.generation);
  const queueKey = modelKey.slice("model:".length);
  assert.equal(pendingDeliveryBlocksQueue(view, queueKey, { queued: true }), false, "Restart rebinds a persisted queued correction");
  assert.equal(pendingDeliveryBlocksQueue(view, queueKey, { queued: false }), true, "The correction already sending stays unique");
  assert.equal(pendingDeliveryBlocksQueue(view, "unrelated", { queued: true }), true);
  const durable = new DesktopDurableWorkflow({ userDataRoot: projectRoot, resourceRoot: projectRoot });
  durable.registerDelivery(projectRoot, "correction", { ref, roleId: task.roleId, runtime: "pi",
    intent: { key: modelKey, kind: "model-send", stepId: view.stepId, attempt: view.attempt, task } });
  const claims = durable.taskEffectClaims({ projectRoot, taskId: task.taskId, roleId: task.roleId }, () => "correction");
  const write = await claims.claimFileWrite({ targetPath: path.join(projectRoot, "docs/verification/game/extra.txt"), operationId: "extra-write",
    operation: "write", contentSha256: "a".repeat(64), signal: undefined });
  const commit = await claims.claimTaskGit({ kind: "task-commit", key: "extra-commit", expected: {} });
  assert.equal(!write.ok && write.code, "workflow-evidence-handback-readonly");
  assert.equal(!commit.ok && commit.code, "workflow-evidence-handback-readonly");
});

test("tool admission describes all malformed rows only in the exact live collector correction", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-evidence-report-admission");
  const ref = { projectId: "project", instanceId: "dw-evidence-report-admission", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "dw-collector", roleId: "acceptance-evidence-collector", parentTaskId: "dw-convener",
    stage: "A11", stageAttempt: 1, executionAttempt: 1 };
  const parentTask = { ...task, taskId: task.parentTaskId, roleId: "convener", parentTaskId: ref.instanceId };
  const basis = { branch: "game-candidate", candidateOid: "b".repeat(40), standard: { path: "docs/quality/game-criteria-v1.md", sha256: "c".repeat(64) },
    generation: 1, approvalDigest: "d".repeat(64) };
  const order: DurableEvidenceWorkOrder = { task, parentTask, basis, requirementIds: ["AC-14"], writePaths: [] };
  const pending: DurablePendingTask = { task, taskId: task.taskId, roleId: task.roleId, stepId: "implement", attempt: 1, flowId: "game",
    capability: "operations-implementation", state: "pending", evidenceWorkOrder: order,
    dispatch: { actor: "application", flowId: "game", text: "Original evidence collection" } };
  const handbackKey = "persisted-correction-binding";
  const originalReport = { path: "ans-evidence/" + "e".repeat(64), sha256: "e".repeat(64) };
  const view: DurableProjection = { ref, schema: 2, definitionName: "Path A", projectRoot, stepId: pending.stepId, stepName: "A11", attempt: 1,
    status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "pi" }, flowId: "game", pendingTasks: [pending],
    evidenceCollectionHandback: { state: "pending", key: handbackKey, task, parentTask, basis, originalEffectKey: "model:" + task.taskId,
      originalReportKey: "report:original", originalReport, originalTurnId: "original-turn", runtime: "pi",
      diagnostics: [{ index: 1, reason: "Original malformed row." }], executionKeys: [] } };
  const turnId = "real-correction-turn";
  const metadata = { roleId: task.roleId, runtime: "pi" as const, turnId };
  const controller = new AbortController();
  const session = { projectRoot, roleId: task.roleId, runtime: metadata.runtime, busy: true, assignedTaskId: task.taskId,
    origins: { running: { taskId: task.taskId, turnId, clientMessageId: "proof-message" } },
    interactionState: { turn: { signal: controller.signal }, lifetime: controller } } as unknown as LiveSession;
  const intent: DurableEffectRecord["intent"] = { key: "model:" + task.taskId, kind: "model-send", stepId: view.stepId, attempt: view.attempt, task,
    expected: { evidenceHandbackKey: handbackKey, runtime: metadata.runtime, roleId: task.roleId } };
  const delivery = { ref, intent, roleId: metadata.roleId, runtime: metadata.runtime, selectionId: "original-project" };
  let selection = delivery.selectionId;
  let recordedTurn = turnId;
  let verified = 0;
  let materialIsCurrent = true;
  let grants = 0;
  let activations = 0;
  const store = {
    lookup: () => view,
    listProjections: async () => [view],
    evidenceAuditAccess: () => "collect",
    requestEvidenceFormalRecovery: async (_ref: typeof ref, input: { task: DurableTaskBinding; key: string }, isCurrent: () => boolean) => {
      const binding = view.evidenceFormalRecovery!;
      assert.deepEqual(input, { task, key: binding.key });
      assert.ok(isCurrent());
      grants++;
      view.evidenceFormalRecovery = { ...binding, state: "granted" };
      return { ok: true, value: view.evidenceFormalRecovery };
    },
    verifyEvidenceFormalRecovery: async () => materialIsCurrent ? { ok: true, value: true } : { ok: false, message: "Candidate changed." },
    listEffects: () => [{ intent, state: "succeeded", token: "trusted",
      result: { outcome: "succeeded", key: intent.key, token: "trusted", result: { turnId: recordedTurn } } }],
    verifyEvidenceCollectionHandback: async (candidateRef: typeof ref, candidateTask: DurableTaskBinding, key: string) => {
      assert.deepEqual([candidateRef, candidateTask, key], [ref, task, handbackKey]);
      verified++;
      return materialIsCurrent ? { ok: true, value: true } : { ok: false, code: "candidate-drift", message: "Candidate changed." };
    },
  };
  const durable = { delivery: () => delivery, lookup: async () => view, store: async () => store,
    activate: () => { activations++; } } as unknown as DesktopDurableWorkflow;
  const validate = desktopEvidenceHandbackReportValidator(durable, () => session, pending, () => selection);
  const report = { status: "completed" as const, summary: "Evidence report", evidence: [
    "src/main.ts",
    '{"requirementId":"AC-10","source":"candidate-file"}',
    '{"requirementId":"AC-12","path":"src/main.ts","source":"unknown"}',
    '{"requirementId":"AC-14","path":"","source":"candidate-commit"}',
  ] };
  assert.equal(await validate(report, metadata), undefined, "An initial report follows the first handback path");
  assert.equal(verified, 0);
  intent.key = evidenceHandbackModelKey(task.taskId, basis.generation);
  const message = await validate(report, metadata);
  assert.match(message ?? "", /当前回合修正并再次调用 submit_report/);
  assert.deepEqual((message ?? "").split("\n").slice(1).map(line => line.match(/^第 (\d+) 条/)?.[1]), ["1", "2", "3", "4"]);
  assert.match(message!.split("\n")[4]!, /AC-14.*请删除该条.*候选提交证据由应用从真实 Git 候选自动生成/);
  assert.equal(await validate({ ...report, evidence: ['{"requirementId":"AC-10","path":"src/main.ts","source":"candidate-file"}'] }, metadata), undefined);
  assert.equal(verified, 2);
  for (const wrong of [undefined, { ...metadata, turnId: "late" }, { ...metadata, roleId: "other" }, { ...metadata, runtime: "codex" as const }]) {
    assert.match(await validate(report, wrong) ?? "", /补交所绑定的工单/);
  }
  recordedTurn = "other-runtime-turn";
  assert.match(await validate(report, metadata) ?? "", /补交所绑定的工单/);
  recordedTurn = turnId;
  selection = "replacement-project";
  assert.match(await validate(report, metadata) ?? "", /补交所绑定的工单/);
  assert.equal(verified, 2);
  selection = delivery.selectionId;
  materialIsCurrent = false;
  assert.equal(await validate(report, metadata), "Candidate changed.");
  view.evidenceCollectionHandback = undefined;
  view.action = "operations-implementation";
  view.evidenceFormalRecovery = { key: "exact-formal-recovery", state: "eligible", task, parentTask, basis,
    originalEffectKey: "model:" + task.taskId, originalTurnId: "settled-old-turn", runtime: "pi", priorExecutionKeys: [] };
  const prior = { origin: "submitted-report", taskId: task.taskId,
    source: { roleId: task.roleId, runtime: "pi", turnId: "settled-old-turn" } } as RuntimeReportSnapshotV1;
  let reports: RuntimeReportSnapshotV1[] | undefined;
  let trustedFrame = false;
  let busy = false;
  let activeRun = false;
  const request = () => requestDesktopEvidenceFormalRecovery({ durable, projectRoot, isCurrent: () => trustedFrame,
    hasActiveTurn: () => busy, hasActiveRun: async () => activeRun, readReports: async () => reports });
  assert.equal((await request()).ok, false);
  trustedFrame = true;
  assert.equal((await request()).ok, false, "Unreadable protected history must not stand in for missing report");
  reports = [prior];
  assert.equal((await request()).ok, true);
  assert.equal(grants, 0, "Existing exact report takes normal recovery path");
  assert.equal(activations, 1);
  reports = [];
  busy = true;
  assert.equal((await request()).ok, false);
  busy = false;
  activeRun = true;
  assert.equal((await request()).ok, false);
  activeRun = false;
  assert.equal((await request()).ok, true);
  assert.equal((await request()).ok, true);
  assert.equal(grants, 1);
  const formalKey = view.evidenceFormalRecovery.key;
  intent.key = evidenceFormalRecoveryModelKey(formalKey);
  intent.expected = { evidenceFormalRecoveryKey: formalKey, runtime: "pi", roleId: task.roleId };
  assert.equal(pendingDeliveryBlocksQueue(view, intent.key.slice("model:".length), { queued: true }), false);
  const validateFormal = desktopEvidenceFormalReportValidator(durable, () => session, pending, () => selection);
  assert.equal(await validateFormal(report, metadata), "Candidate changed.");
  materialIsCurrent = true;
  assert.match(await validateFormal(report, { ...metadata, turnId: "settled-old-turn" }) ?? "", /补交所绑定的工单/);
  assert.match(await validateFormal(report, { ...metadata, runtime: "codex" }) ?? "", /补交所绑定的工单/);
  assert.match(await validateFormal(report, metadata) ?? "", /第 4 条.*候选提交证据/);
  assert.equal(await validateFormal({ ...report, evidence: [JSON.stringify({ requirementId: "AC-1", reason: "缺对应行为原件" })] }, metadata), undefined);
});

test("recovered correction describes the exact failed report while retaining the initial execution source", () => {
  const ref = { projectId: "project", instanceId: "dw-recovery", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "dw-collector", roleId: "acceptance-evidence-collector", parentTaskId: "dw-convener",
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const parentTask = { ...task, taskId: task.parentTaskId, roleId: "convener", parentTaskId: ref.instanceId };
  const basis = { branch: "current-candidate", candidateOid: "b".repeat(40), standard: { path: "docs/quality/game-criteria-v1.md", sha256: "c".repeat(64) },
    generation: 1, approvalDigest: "d".repeat(64) };
  const evidence = (digit: string) => ({ path: "ans-evidence/" + digit.repeat(64), sha256: digit.repeat(64) });
  const initial = evidence("1"), previous = evidence("2"), command = evidence("3");
  const pending: DurablePendingTask = { task, taskId: task.taskId, roleId: task.roleId, stepId: "implement", attempt: 2, flowId: "game",
    capability: "operations-implementation", state: "pending", evidenceWorkOrder: { task, parentTask, basis, requirementIds: ["AC-14"], writePaths: [] },
    dispatch: { actor: "application", flowId: "game", text: "Original evidence collection" } };
  const failureFactKey = "evidence-collection-handback-failed:previous";
  const repair = { state: "pending" as const, key: "checkpoint", recoveryKey: "checkpoint", task, parentTask, basis, originalEffectKey: "model:" + task.taskId,
    originalReportKey: "report:first", originalReport: initial, originalTurnId: "first-turn", runtime: "pi",
    diagnostics: [{ index: 29, reason: "Remove AC-14 candidate-commit." }], executionKeys: ["first-execution"] };
  const view: DurableProjection = { ref, schema: 2, definitionName: "Path A", projectRoot: os.tmpdir(), stepId: pending.stepId, stepName: "A11", attempt: 2,
    status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "pi" }, flowId: pending.flowId, pendingTasks: [pending],
    blockedWorkflowRecovery: { failureFactKey, state: "running", executionId: "dapr-independent" },
    evidenceCollectionHandback: repair, evidenceAudit: { basis, state: "collecting", collector: task, requirements: [], records: [], missing: [], writePaths: [] } };
  const argv = ["node", "--test", "src/test.mjs"];
  const store = {
    listCapabilityEvents: () => [
      { receipt: { state: "consumed" }, event: { key: failureFactKey, input: { kind: "evidence-collection-handback-failed", task,
        failure: { report: { evidence: previous, reportId: "correction", turnId: "correction-turn" } } } } },
      { receipt: { state: "consumed" }, event: { key: "first-execution", input: { kind: "evidence-execution-recorded", task, basis, argv,
        exitCode: 0, turnId: repair.originalTurnId, toolCallId: "first-command", receipt: command } } },
    ],
    getEvidence: (_ref: typeof ref, artifact: DurableEvidenceRef) => {
      if (artifact.sha256 === command.sha256) return { argv, roleId: task.roleId, turnId: repair.originalTurnId, toolCallId: "first-command",
        outcome: { exitCode: 0 }, output: { stdout: "The original test passed." } };
      const isLatest = artifact.sha256 === previous.sha256;
      const summary = isLatest ? "This is the previously refused correction." : "This is the original report.";
      return { report: { reportId: isLatest ? "correction" : "first", taskId: task.taskId, source: {
        roleId: task.roleId, runtime: "pi", turnId: isLatest ? "correction-turn" : repair.originalTurnId,
      }, status: "completed", summary: { text: summary }, evidence: [] } };
    },
  } as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
  const delivery = unwrap(evidenceCollectionHandbackDelivery(store, view, repair));
  assert.equal("model:" + delivery.key, evidenceHandbackModelKey(task.taskId, basis.generation, repair.recoveryKey));
  assert.equal(pendingDeliveryBlocksQueue(view, delivery.key, { queued: true }), false);
  assert.match(delivery.text, /第 29 条：Remove AC-14[\s\S]*上次补交的正式报告[\s\S]*previously refused correction/);
  assert.match(delivery.text, /first-execution[\s\S]*The original test passed/);
  assert.doesNotMatch(delivery.text, /This is the original report/);
  assert.match(delivery.text, /候选提交证据.*由应用从真实 Git 候选自动生成/);
  assert.equal(evidenceCollectionHandbackDelivery(store, { ...view, blockedWorkflowRecovery: undefined }, repair).ok, false);
});

test("A11 keeps one write lane and resumes the same operations parent from child facts", async () => {
  const ref = { projectId: "project", instanceId: "dw-operations", definitionId: "path-a", definitionVersion: 5,
    definitionDigest: "b".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const flowId = "multi-owner";
  const stepId = "implement";
  const task = (taskId: string, roleId: string, parentTaskId: string, workItemId?: string): DurablePendingTask => ({
    capability: "operations-implementation", taskId, roleId, workItemId, stepId, attempt: 1, flowId, state: "pending",
    dispatch: { actor: "application", text: "Develop the candidate", flowId },
    task: { taskId, roleId, parentTaskId, stage: "A11", stageAttempt: 1, executionAttempt: 1 },
    ...(workItemId ? { modulePaths: ["src/core/"], baseOid: "a".repeat(40) } : {}),
  });
  const parent = task("dw-operator", "convener", ref.instanceId);
  const child = task("dw-core", "worker", parent.taskId, "worker");
  const approvalEventKey = `a11-dispatch:${parent.taskId}:core-original`;
  const planned = { id: "worker", roleId: "worker", paths: ["src/core/"] };
  const view: DurableProjection = { ref, projectRoot: path.join(os.tmpdir(), "ans-operations-proof"), schema: 2, definitionName: "A",
    stepId, stepName: "Implementation", action: "operations-implementation", flowId, attempt: 1, status: "waiting", engine: "healthy",
    pendingFacts: 0, metadata: { runtime: "claude" }, workflowOwnedDispatch: true, pendingTasks: [parent], implementationItems: [planned] };
  let live = view;
  const events: Array<{ event: DurableCapabilityEvent; receipt: { key: string; state: "consumed" } }> = [];
  let hasTaskGit = true;
  const store = {
    lookup: () => live,
    listCapabilityEvents: () => events,
    listEffects: () => [],
    taskGitScope: (_ref: typeof ref, taskId: string, roleId: string) => hasTaskGit && taskId === child.taskId && roleId === child.roleId
      ? { taskId, workflowId: ref.instanceId, branch: "ans/task/mock", paths: planned.paths } : undefined,
    getEvidence: () => ({ handback: { roleId: child.roleId, taskId: child.taskId, status: "completed", summary: "Worker report", evidence: [], at: new Date().toISOString() } }),
    submitCapability: async (_ref: typeof ref, event: DurableCapabilityEvent, current: () => boolean) => {
      assert.ok(current());
      assert.equal(event.key, approvalEventKey);
      live = { ...view, pendingTasks: [parent, { ...child, bindingKey: event.key }] };
      const receipt = { key: event.key, state: "consumed" as const };
      events.push({ event, receipt });
      return { ok: true as const, value: receipt };
    },
  } as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
  const source = (turnId: string, taskId = parent.taskId) => ({ entry: { assignedTaskId: taskId }, origin: { turnId, taskId } } as ActualDispatchSource);
  const input = { roleId: "worker", task: "Implement core", moduleId: planned.id, idempotencyKey: "core-original", stage: "A11" as const };
  assert.equal(nextOperationsDelivery(store, live, false)?.task.taskId, parent.taskId);
  assert.equal((await requestOperationsChild(store, live, "chief", input, "worker", input.task, source("chief-turn"), () => true)).ok, false);
  assert.equal((await requestOperationsChild(store, live, "convener", input, "worker", input.task, source("old-turn", "retired-parent"), () => true)).ok, false);
  assert.equal((await requestOperationsChild(store, live, "convener", input, "worker", input.task, source("origin"), () => true)).ok, true);
  assert.equal(nextOperationsDelivery(store, live, true)?.task.taskId, child.taskId);
  assert.match(nextOperationsDelivery(store, live, true)?.text ?? "", /git commit -m[\s\S]*run_shell Git/);
  hasTaskGit = false;
  assert.doesNotMatch(nextOperationsDelivery(store, live, true)?.text ?? "", /git commit -m/);
  assert.equal((await requestOperationsChild(store, live, "convener", input, "worker", input.task, source("resumed"), () => true)).ok, true);
  assert.equal((await requestOperationsChild(store, live, "convener", input, "worker", "Changed work", source("resumed"), () => true)).ok, false);
  assert.equal(events.length, 1);
  const report = { key: "report:original", evidence: { path: `ans-evidence/${"a".repeat(64)}`, sha256: "a".repeat(64) } };
  live = { ...view, pendingTasks: [parent, { ...child, state: "reported", report }] };
  const wake = nextOperationsDelivery(store, live, false);
  assert.equal(wake?.task.taskId, parent.taskId);
  assert.equal(wake?.wake?.key, `a11-wake:${child.taskId}:${report.key}`);
  live = { ...view, pendingTasks: [parent, { ...child, state: "accepted", report, commitOid: "b".repeat(40) }] };
  const closeKey = `a11-close:${child.taskId}:accepted`;
  events.push({ event: { key: closeKey, stepId, attempt: 1, flowId, source: { roleId: "convener", originId: "resumed", parentTaskId: parent.taskId },
    input: { kind: "task-closed", task: child.task, reportKey: report.key, outcome: "accepted" } }, receipt: { key: closeKey, state: "consumed" } });
  assert.equal(nextOperationsDelivery(store, live, true), undefined);
  const progress = nextOperationsDelivery(store, live, false);
  assert.equal(progress?.task.taskId, parent.taskId);
  assert.equal(progress?.wake?.key, `a11-progress:${child.taskId}:${closeKey}`);
  assert.match(progress?.text ?? "", /提交=bbbb/);
});

test("R19 puts the durable A12b diagnosis only in the bound owner's original repair delivery", () => {
  const ref = { projectId: "project", instanceId: "dw-r19", definitionId: "path-a", definitionVersion: 8,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const stepId = "implement", flowId = "race", roleId = "entry-owner", workItemId = "entry", paths = ["index.html"];
  const parentTask: DurableTaskBinding = { taskId: "dw-operator-two", parentTaskId: ref.instanceId,
    roleId: "convener", stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const worker = { ...parentTask, taskId: "dw-entry-two", parentTaskId: parentTask.taskId, roleId };
  const originalWorker = { ...worker, taskId: "dw-entry-one", parentTaskId: "dw-operator-one", stageAttempt: 1 };
  const parent: DurablePendingTask = { taskId: parentTask.taskId, task: parentTask, roleId: parentTask.roleId, stepId,
    capability: "operations-implementation", flowId, attempt: 2, state: "pending", dispatch: { actor: "application", flowId, text: "Coordinate" } };
  const candidate = "b".repeat(40);
  const order: NonNullable<DurablePendingTask["workOrder"]> = { schema: "implementation-work-order/v1", digest: "c".repeat(64),
    task: worker, workItemId, paths, standard: { path: "docs/quality/race-criteria-v1.md", sha256: "e".repeat(64) },
    capabilitiesDigest: "f".repeat(64), requirements: [], deferredChecks: [] };
  const child: DurablePendingTask = { ...parent, task: worker, taskId: worker.taskId, roleId, baseOid: candidate, workItemId,
    modulePaths: paths, workOrder: order, dispatch: { actor: "application", flowId, text: "The operator requested a repair." } };
  const original = { ...child, task: originalWorker, taskId: originalWorker.taskId, attempt: 1, state: "accepted" as const,
    workOrder: { ...order, task: originalWorker, digest: "d".repeat(64) } };
  const reason = "index.html 第 13 行的正文 noscript 含子标签。保留纯文本提示，移除其中的子标签。";
  const repair = { sourceCandidateOid: candidate, ownerTask: originalWorker, workItemId, workOrderDigest: original.workOrder.digest,
    paths, writeEffectKeys: ["file:original-entry-write"], inherited: [], reason };
  const view: DurableProjection = { ref, schema: 2, projectRoot: path.join(os.tmpdir(), "ans-r19-worker-prompt"), stepId, stepName: "A11",
    flowId, attempt: 2, definitionName: "Path A", status: "waiting", engine: "healthy", pendingFacts: 0, metadata: { runtime: "claude" },
    action: "operations-implementation", workflowOwnedDispatch: true, blockedRoutingEnabled: true, implementationRepair: repair,
    pendingTasks: [original, parent, child], implementationItems: [{ id: workItemId, roleId, paths }] };
  const store = { taskGitScope: () => ({ taskId: worker.taskId, paths }) } as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
  const delivery = nextOperationsDelivery(store, view, false);
  assert.equal(delivery?.task.taskId, worker.taskId);
  assert.match(delivery.text, /应用核对的 A12b 返工依据/);
  assert.ok(delivery.text.includes(reason));
  assert.ok(delivery.text.includes(`原候选 ${candidate}，核准修复文件 index.html`));
  assert.doesNotMatch(delivery.text, /The operator requested a repair/);
  const mismatch: DurableProjection[] = [
    { ...view, implementationRepair: undefined },
    { ...view, implementationRepair: { ...repair, sourceCandidateOid: "0".repeat(40) } },
    { ...view, implementationRepair: { ...repair, ownerTask: { ...originalWorker, roleId: "wrong-owner" } } },
    { ...view, implementationRepair: { ...repair, paths: ["README.md"] } },
    { ...view, pendingTasks: [original, parent, { ...child, task: { ...worker, executionAttempt: 2 },
      workOrder: { ...order, task: { ...worker, executionAttempt: 2 } } }] },
    { ...view, pendingTasks: [parent, child] },
  ];
  for (const stale of mismatch) assert.doesNotMatch(nextOperationsDelivery(store, stale, false)?.text ?? "", /正文 noscript 含子标签/);
});

test("A11 delivers the approved work order and admits retest observations only from its acknowledged owner turn", async () => {
  const ref = { projectId: "project", instanceId: "dw-a11-authority", definitionId: "path-a", definitionVersion: 8,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const projectRoot = path.join(os.tmpdir(), "ans-a11-actual-order");
  const stepId = "implement", flowId = "racing", roleId = "race-qa";
  const parentTask = { taskId: "dw-original-operator", parentTaskId: ref.instanceId, roleId: "convener", stage: "A11" as const, stageAttempt: 2, executionAttempt: 1 };
  const childTask = { ...parentTask, taskId: "dw-current-module-check", parentTaskId: parentTask.taskId, roleId };
  const parent: DurablePendingTask = { task: parentTask, taskId: parentTask.taskId, roleId: parentTask.roleId, stepId, attempt: 2, flowId,
    capability: "operations-implementation", state: "pending", dispatch: { actor: "application", flowId, text: "Current parent" } };
  const raw = "优先用可用的真实浏览器预览和公开键盘 W/S/A/D/P，从新局同一 session ID 真实驾驶 CP1→CP2→CP3→FINISH 三圈；分阶段保存 0/3、1/3、2/3、3/3 的截图、实际按下/松开及 P 停/续操作记录，报告可复现的短路线。";
  const paths = ["test/race-qa/"];
  const oldCommand = ["node", "--test", "test/race-qa/original.test.js"];
  const expectedCommand = ["node", "--test", "test/race-qa/alternate.test.js"];
  const child: DurablePendingTask = { ...parent, task: childTask, taskId: childTask.taskId, roleId, baseOid: "b".repeat(40),
    workItemId: roleId, modulePaths: paths, dispatch: { actor: "application", flowId, text: raw },
    workOrder: { schema: "implementation-work-order/v1", digest: "c".repeat(64), task: childTask, workItemId: roleId, paths,
      standard: { path: "docs/quality/racing-criteria-v1.md", sha256: "d".repeat(64) }, capabilitiesDigest: "e".repeat(64),
      requirements: [{ id: "AC-2", stage: "A11", capability: "module-shell", evidence: ["command-receipt"], workItemId: roleId, command: oldCommand, behavior: "接受合法路线" }],
      deferredChecks: [{ id: "AC-4", stage: "A12b", capability: "workspace-browser", evidence: ["browser-input", "browser-screenshot"] }] } };
  let live: DurableProjection = { ref, schema: 2, projectRoot, stepId, attempt: 2, flowId, pendingTasks: [parent, child], status: "waiting", engine: "healthy",
    pendingFacts: 0, definitionName: "Path A", stepName: "A11", metadata: { runtime: "claude" }, action: "operations-implementation",
    blockedRoutingEnabled: true, workflowOwnedDispatch: true, implementationItems: [{ id: roleId, roleId, paths }] };
  let observations = 0;
  let effect: DurableEffectRecord | undefined;
  const routed: DurableCapabilityEvent[] = [];
  const store = { taskGitScope: () => ({ taskId: childTask.taskId, paths }), lookup: () => live, listCapabilityEvents: () => [],
    listEffects: () => effect ? [effect] : [], getEvidence: () => ({ handback: { turnId: "original-worker", summary: "Current A11 result", evidence: [] } }),
    submitCapability: async (_ref: typeof ref, event: DurableCapabilityEvent, current: () => boolean) => {
      assert.equal(current(), true);
      assert.equal(event.input.kind, "implementation-dispatch");
      assert.equal(event.input.roleId, roleId);
      assert.equal(event.input.requestedRoleId, "wrong-owner");
      assert.equal(event.input.workItemId, roleId);
      routed.push(event);
      live = { ...live, pendingTasks: [parent, { ...child, bindingKey: event.key }] };
      return { ok: true, value: { key: event.key, state: "consumed" } };
    }, recordImplementationSelfTest: async (_ref: typeof ref, value: { task: DurableTaskBinding;
    observation: { argv: readonly string[] } }, current: () => boolean) => {
      assert.deepEqual(value.task, childTask);
      assert.deepEqual(value.observation.argv, expectedCommand);
      assert.equal(current(), true);
      observations++;
    } } as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
  const outgoing = nextOperationsDelivery(store, live, false);
  assert.equal(outgoing?.task.taskId, childTask.taskId);
  assert.match(outgoing.text, /工单 SHA-256/);
  assert.match(outgoing.text, /AC-2[\s\S]*接受合法路线[\s\S]*"requirementId"[\s\S]*"receiptId"[\s\S]*"case"/);
  assert.doesNotMatch(outgoing.text, /original\.test\.js/);
  assert.match(outgoing.text, /git commit[\s\S]*模块自测继续经原 run_shell/);
  assert.doesNotMatch(outgoing.text, /只运行前述受限 Git 命令/);
  assert.match(outgoing.text, /运营按签发标准派工取证，A12b 审计 AC-4/);
  assert.doesNotMatch(outgoing.text, /真实驾驶|0\/3、1\/3|CP1|session ID/);
  assert.equal(nextOperationsDelivery(store, { ...live, pendingTasks: [parent, { ...child, workOrder: undefined }] }, false), undefined);
  const origin = { entry: { assignedTaskId: parentTask.taskId }, origin: { turnId: "parent-origin", taskId: parentTask.taskId } } as ActualDispatchSource;
  const routedRequest = { roleId: "wrong-owner", task: raw, moduleId: roleId };
  const tryRoute = (request: typeof routedRequest & { modulePaths?: string[] }) => requestOperationsChild(store,
    { ...live, pendingTasks: [parent] }, "convener", request, "wrong-owner", raw, origin, () => true,
    async (owner, writes) => {
      assert.equal(owner, roleId);
      assert.deepEqual(writes, paths);
      return { ok: true, value: true };
    });
  const invalid = await tryRoute({ ...routedRequest, modulePaths: ["src/elsewhere/"] });
  assert.equal(invalid.ok, false);
  assert.equal(routed.length, 0);
  const corrected = await tryRoute(routedRequest);
  assert.equal(corrected.ok, true);
  assert.match(corrected.message ?? "", /实际属主 race-qa，子任务 #dw-current-module-check/);
  assert.equal(routed.length, 1);

  const lifetime = new AbortController();
  const session = { projectRoot, roleId, runtime: "claude", busy: true, assignedTaskId: childTask.taskId,
    origins: { running: { turnId: "current-turn", taskId: childTask.taskId, clientMessageId: "task-send" } },
    interactionState: { turn: { signal: lifetime.signal }, lifetime } } as unknown as LiveSession;
  let deliveryKey = `model:${childTask.taskId}`;
  let selectionId: string | undefined = "first-window-registration";
  const durable = { delivery: () => ({ roleId, runtime: "claude", ref, assignmentTaskId: childTask.taskId,
    selectionId: "first-window-registration", intent: { stepId, attempt: 2, task: childTask, key: deliveryKey } }),
    lookup: async () => live, store: async () => store } as unknown as DesktopDurableWorkflow;
  const observe = observeImplementationSelfTest(durable, () => session, () => selectionId);
  const facts = { roleId, turnId: "current-turn", toolCallId: "actual-test", cwd: projectRoot, argv: expectedCommand, reviewedBy: "operator",
    outcome: { exitCode: 0, stdout: "pass", stderr: "" }, writeAuditPassed: true };
  await observe({ ...facts, roleId: "wrong-worker" });
  await observe({ ...facts, turnId: "retired-turn" });
  await observe({ ...facts, cwd: path.join(projectRoot, "other") });
  await observe({ ...facts, writeAuditPassed: false });
  await observe({ ...facts, outcome: { ...facts.outcome, exitCode: 1 } });
  assert.equal(observations, 0);
  await observe(facts);
  assert.equal(observations, 1);
  const guard = desktopImplementationRetestGuard(durable, () => session, projectRoot, childTask.taskId, () => selectionId);
  const context = { turnId: "current-turn", toolCallId: "actual-test" };
  assert.deepEqual(await guard(context), { mode: "ordinary" });
  const order = child.workOrder!;
  const retest: NonNullable<DurableProjection["a11Disposition"]> = { state: "resumed", key: "retest", entry: 1, generation: 2,
    childTask, parentTask, workOrderDigest: order.digest, standard: order.standard, standardState: "verified",
    candidateOid: "f".repeat(40), baseOid: child.baseOid!, branch: "ans/task/racing", commitEffectKey: "original-commit",
    childReport: { key: "report:original-worker", evidence: { path: "report", sha256: "a".repeat(64) } },
    governanceDigest: "1".repeat(64), observation: { stagedPaths: [], trackedDirty: false, reason: "clean" },
    retest: { missingRequirements: order.requirements } };
  live = { ...live, a11Disposition: retest };
  assert.deepEqual(await guard(context), { mode: "denied" });
  await observe(facts);
  assert.equal(observations, 1);
  const wake = nextOperationsDelivery(store, live, false);
  assert.equal(wake?.wake?.key, "a11-resume:retest");
  assert.match(wake.text, /AC-2[\s\S]*接受合法路线[\s\S]*"requirementId"[\s\S]*"receiptId"[\s\S]*"case"/);
  assert.doesNotMatch(wake.text, /original\.test\.js/);
  assert.doesNotMatch(wake.text, /git add|git commit|落实实际产物/);
  assert.match(wake.text, /原 A11 工单中的执行要求[\s\S]*历史条目没有 behavior 时省略该字段[\s\S]*同一个测试用例不得跨 AC/);
  assert.equal(pendingDeliveryBlocksQueue(live, wake.wake.key, { queued: true }), false);
  assert.equal(pendingDeliveryBlocksQueue(live, wake.wake.key, { queued: false }), true);
  assert.equal(pendingDeliveryBlocksQueue(live, "a11-resume:other", { queued: true }), true);
  deliveryKey = `model:${wake.wake.key}`;
  assert.deepEqual(await guard(context), { mode: "denied" });
  const acknowledged = { key: deliveryKey, token: "claim", outcome: "succeeded" as const, evidence: "real runtime ACK",
    result: { turnId: context.turnId } };
  effect = { intent: { key: deliveryKey, kind: "model-send", stepId, attempt: 2, task: childTask, expected: { runtime: "claude" } },
    token: acknowledged.token, state: "succeeded", result: acknowledged } as DurableEffectRecord;
  const strict = await guard(context);
  assert.equal(strict.mode, "retest");
  assert.equal("approvedCommands" in strict, false);
  assert.deepEqual(strict.modulePaths, paths);
  await observe({ ...facts, writeAuditPassed: false, reviewedBy: "", outcome: { ...facts.outcome, exitCode: 1 } });
  assert.equal(observations, 2);
  assert.deepEqual(await guard({ ...context, turnId: "original-worker" }), { mode: "denied" });
  selectionId = "new-window-registration";
  assert.equal(strict.isCurrent(), false);
  assert.deepEqual(await guard(context), { mode: "denied" });
  const report = { key: "report:retest-worker", evidence: retest.childReport.evidence };
  live = { ...live, a11Disposition: { ...retest, retest: { ...retest.retest!, reportReviewGeneration: 5 } },
    pendingTasks: [parent, { ...child, state: "reported", report }] };
  await observe(facts);
  assert.equal(observations, 2);
  const review = nextOperationsDelivery(store, live, false);
  assert.equal(review?.task.taskId, parentTask.taskId);
  assert.equal(review?.wake?.key, `a11-wake:${childTask.taskId}:${report.key}:review:5`);
  assert.equal(pendingDeliveryBlocksQueue(live, review.wake.key, { queued: true }), false);
  assert.equal(pendingDeliveryBlocksQueue(live, `a11-wake:${childTask.taskId}:${report.key}`, { queued: true }), true);
  const recovered = { ...retest, key: "isolated-recovery", generation: 3, isolatedRecovery: { priorKey: retest.key,
    isolationDigest: "a".repeat(64), decision: { requestId: "isolated-card", digest: "b".repeat(64), generation: 2 } } };
  const isolated = nextOperationsDelivery(store, { ...live, a11Disposition: recovered, pendingTasks: [parent, child] }, false);
  assert.equal(isolated?.task.taskId, child.taskId);
  assert.equal(isolated?.wake?.key, "a11-resume:isolated-recovery");
  assert.match(isolated?.text ?? "", /一次项目外隔离补测/);
  live = { ...live, a11Disposition: recovered, pendingTasks: [parent, child] };
  selectionId = "first-window-registration";
  assert.deepEqual(await guard(context), { mode: "denied" }, "The former acknowledged send does not authorize this new recovery");
  const reported = nextOperationsDelivery(store, { ...live, pendingTasks: [parent, { ...child, state: "reported", report }] }, false);
  assert.equal(reported?.task.taskId, parentTask.taskId);
  assert.equal(reported?.wake?.key, `a11-wake:${childTask.taskId}:${report.key}`);
  const closed = nextOperationsDelivery(store, { ...live, pendingTasks: [parent, { ...child, state: "accepted", report }] }, false);
  assert.equal(closed, undefined);
});

test("A12a preflight only advertises current allowed capabilities and verified interfaces", async () => {
  const ref = { projectId: "project", instanceId: "verify", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 8,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const input = { ref, projectRoot: os.tmpdir(), roleId: "independent", taskId: "verify-current", stepId: "standard",
    attempt: 1, flowId: "racing", stage: "A12a" as const, path: "docs/quality/racing-criteria-v1.md", baselineOid: "c".repeat(40) };
  const deps = { getListing: () => ({ roles: [{ roleId: "independent" }] }), shellArming: {}, shellOperatorChannel: () => undefined } as unknown as SessionManagerDeps;
  const snapshot = unwrap(await desktopVerificationPreflight(deps, "claude")(input));
  assert.equal(snapshot.status.length, 6);
  assert.equal(snapshot.status.find(item => item.capability === "module-shell")?.status, "available");
  assert.equal(snapshot.status.find(item => item.capability === "workspace-browser")?.status, "unavailable");
  assert.match(verificationStandardPrompt(snapshot), /verificationRequirements[\s\S]*A12b/);
  const active = unwrap(await desktopVerificationPreflight(deps, "claude")({ ...input, ref: { ...ref,
    executor: "ans-durable-evidence-audit-v1", activityContract: 3 } }));
  assert.equal(active.status.length, 5);
  assert.equal(active.status.find(item => item.capability === "external-execution")?.status, "unavailable");
  assert.equal(active.status.find(item => item.capability === "approved-build")?.status, "unavailable");
  assert.ok(active.status.every(item => !item.capability.startsWith("workspace-")));
  const standardPrompt = verificationStandardPrompt(active);
  assert.match(standardPrompt, /省略 command、命令参数和测试文件清单/);
  assert.match(standardPrompt, /module-shell 使用 task-command、\[command-receipt\]/);
  assert.match(standardPrompt, /只读审计/);
  const auditPrompt = verificationAssessmentPrompt({ standard: { path: input.path, sha256: "d".repeat(64) }, capabilities: active,
    capabilitiesDigest: "e".repeat(64), requirements: [
      { id: "AC-1", stage: "A12b", capability: "module-shell", source: "task-command", evidence: ["command-receipt"],
        behavior: "开始合法路线", command: ["node", "--test", "legacy.test.js"] },
      { id: "AC-1", stage: "A12b", capability: "module-shell", source: "task-command", evidence: ["command-receipt"],
        behavior: "拒绝跨路线" },
    ] });
  assert.match(auditPrompt, /开始合法路线[\s\S]*拒绝跨路线[\s\S]*实际通过测试名称/);
  assert.doesNotMatch(auditPrompt, /legacy\.test\.js/);
  const reassessed = unwrap(await desktopVerificationPreflight(deps, "claude")({ ...input, stage: "A12b", path: "docs/quality/racing-report-v1.md" }));
  assert.equal(reassessed.stage, "A12b");
  assert.equal(reassessed.status.find(item => item.capability === "workspace-browser")?.status, "unavailable");
  assert.equal((await desktopVerificationPreflight(deps, "claude")({ ...input, roleId: "other" })).ok, false);
});

test("sending a historical A11 retest preserves candidate and criteria checks without validating its old directory command", async t => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ans-a11-history-preflight-"));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const criteriaPath = "docs/quality/criteria.md";
  const branch = "ans/task/history";
  const historicText = "command: [node, --test, src/]\n";
  await fs.mkdir(path.join(projectRoot, "docs/quality"), { recursive: true });
  await fs.mkdir(path.join(projectRoot, "src"));
  await fs.writeFile(path.join(projectRoot, criteriaPath), historicText);
  await fs.writeFile(path.join(projectRoot, "src/check.test.mjs"), "import 'node:test';\n");
  await fs.writeFile(path.join(projectRoot, ".gitignore"), ".ans/\n");
  git(projectRoot, "init", "-b", branch);
  git(projectRoot, "config", "core.autocrlf", "false");
  git(projectRoot, "add", criteriaPath, "src/check.test.mjs", ".gitignore");
  git(projectRoot, "-c", "user.name=ANS Test", "-c", "user.email=ans-test@example.invalid", "commit", "-m", "Frozen work order");
  const candidateOid = git(projectRoot, "rev-parse", "HEAD");
  const ref = { projectId: "project", instanceId: "history", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const parentTask: DurableTaskBinding = { taskId: "operator", roleId: "convener", parentTaskId: ref.instanceId, stage: "A11",
    stageAttempt: 1, executionAttempt: 1 };
  const childTask = { ...parentTask, taskId: "author", roleId: "engine", parentTaskId: parentTask.taskId };
  const dispatch = { actor: "application" as const, flowId: "racing", text: "Original task" };
  const standard = { path: criteriaPath, sha256: durableHash(historicText) };
  const requirements = [{ id: "AC-1", stage: "A11", capability: "module-shell", evidence: ["command-receipt"],
    command: ["node", "--test", "src/"] }] as const;
  const parent: DurablePendingTask = { task: parentTask, taskId: parentTask.taskId, roleId: parentTask.roleId, stepId: "implementation",
    attempt: 1, flowId: dispatch.flowId, capability: "operations-implementation", state: "pending", dispatch };
  const order = { schema: "implementation-work-order/v1" as const, digest: "b".repeat(64), task: childTask,
    workItemId: "engine", paths: ["src/"], standard, capabilitiesDigest: "c".repeat(64), requirements, deferredChecks: [] };
  const child: DurablePendingTask = { ...parent, task: childTask, taskId: childTask.taskId, roleId: childTask.roleId,
    workItemId: "engine", workOrder: order, modulePaths: order.paths };
  const disposition: NonNullable<DurableProjection["a11Disposition"]> = { state: "resumed", key: "old-retest", entry: 1, generation: 2,
    childTask, parentTask, workOrderDigest: order.digest, standard, standardState: "verified", candidateOid, baseOid: candidateOid,
    branch, commitEffectKey: "original-commit", childReport: { key: "report", evidence: { path: "report", sha256: "a".repeat(64) } },
    governanceDigest: "d".repeat(64), observation: { stagedPaths: [], trackedDirty: false, reason: "clean" }, retest: { missingRequirements: requirements } };
  const view: DurableProjection = { ref, schema: 2, projectRoot, action: "operations-implementation", stepName: "A11", stepId: parent.stepId,
    attempt: 1, status: "waiting", engine: "healthy", definitionName: "Path A", flowId: parent.flowId,
    pendingFacts: 0, metadata: {}, a11Disposition: disposition, pendingTasks: [parent, child] };
  const store = { readEvidence: async (root: string, file: string) => ({ ok: true, value: { path: file,
    sha256: durableHash(await fs.readFile(path.join(root, file), "utf8")) } }) } as unknown as Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;
  assert.equal(await preflightDesktopA11RetestDelivery(store, view, disposition), undefined);
  assert.match(await preflightDesktopA11RetestDelivery(store, { ...view, pendingTasks: [parent] }, disposition) ?? "", /原属主/);
  assert.match(await preflightDesktopA11RetestDelivery(store, view, { ...disposition, candidateOid: "0".repeat(40) }) ?? "", /原候选/);
  const isolation = { isolationDigest: "e".repeat(64) };
  const binding = { requestId: "new-exhausted-card", digest: "f".repeat(64), generation: 3 };
  const exhausted = { ...disposition, state: "parked" as const, resumeExhausted: true as const, generation: 3, isolatedRetest: isolation };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change", binding, document: standard,
    a11DispositionKey: exhausted.key, candidateOid, origin: { stepId: parent.stepId, entry: 1, attempt: 1, task: childTask },
    governanceDigest: exhausted.governanceDigest, reason: "原补测已用尽",
    options: [{ id: A11_ISOLATED_RETEST_OPTION, label: "隔离重测一次", impact: "原属主原候选" },
      { id: "stop", label: "申请结束", impact: "本人确认" }],
    replyRequest: { requestId: "historical-text", digest: "0".repeat(64), generation: 1 } };
  const parked = { ...view, a11Disposition: exhausted, blockedRouting: scope };
  let saved = 0;
  const decisionStore = {
    lookup: () => parked,
    listProjections: async () => [parked],
    observeA11Disposition: async () => ({ ok: true, value: exhausted }),
    decideBlockedScopeChange: async (_ref: typeof ref, decision: DurableBlockedScopeDecisionInput, current: () => boolean,
      preflight: () => Promise<DurableResult<DurableA11IsolatedRetestPreflight>>) => {
      assert.equal(current(), true);
      assert.deepEqual(await preflight(), { ok: true, value: isolation });
      assert.deepEqual(decision, { ...binding, option: A11_ISOLATED_RETEST_OPTION, provenance: { source: "customer" } });
      saved++;
      return { ok: true };
    },
  };
  const durable = { store: async () => decisionStore, activate: () => undefined } as unknown as DesktopDurableWorkflow;
  const presented: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "customer", presenter: card => presented.push(card) });
  assert.equal((await openWorkflowBlockedScopeReply(durable, projectRoot, channel.customerInput, () => undefined, () => true)).ok, false);
  assert.equal(await presentBlockedScopeCard({ durable, view: parked, chief: "chief", customer: channel.customerInput,
    isRegistered: () => true, preflightIsolatedRetest: async (checkedView, checkedDisposition, observation) => {
      assert.equal(checkedView.ref, view.ref);
      assert.equal(checkedDisposition.workOrderDigest, order.digest);
      assert.equal(observation.head, candidateOid);
      return { ok: true, value: isolation };
    } }), true);
  const visible = presented[0]!.request;
  assert.deepEqual(visible.kind === "choice" && visible.options.map(option => option.id), [A11_ISOLATED_RETEST_OPTION, "stop"]);
  assert.equal((await channel.respondDurable({ id: binding.requestId, decision: { kind: "reply", text: "再等等" } }, () => true))?.ok, false);
  assert.equal((await channel.respondDurable({ id: binding.requestId, decision: { kind: "choice", selected: ["wait"] } }, () => true))?.ok, false);
  const answer = { id: binding.requestId, decision: { kind: "choice", selected: [A11_ISOLATED_RETEST_OPTION] } };
  assert.equal((await channel.respondDurable(answer, () => false))?.ok, false);
  assert.equal((await channel.respondDurable(answer, () => true))?.ok, true);
  assert.equal(saved, 1);
  await fs.writeFile(path.join(projectRoot, criteriaPath), historicText + "\n");
  assert.match(await preflightDesktopA11RetestDelivery(store, view, disposition) ?? "", /标准的当前字节/);
});

test("R15 scope card persists its current allowed choice and refuses drifting evidence", async () => {
  const ref = { projectId: "project", instanceId: "scope", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 8,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const projectRoot = path.join(os.tmpdir(), "ans-r15-scope");
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change",
    binding: { requestId: "current-scope", digest: "b".repeat(64), generation: 1 }, origin: { stepId: "standard", entry: 3, attempt: 1,
      task: { taskId: "current-task", roleId: "independent", parentTaskId: ref.instanceId, stage: "A12a", stageAttempt: 1, executionAttempt: 1 } },
    document: { path: "docs/quality/racing-criteria-v1.md", sha256: "c".repeat(64) }, governanceDigest: "d".repeat(64),
    reason: "Browser disabled", capability: "workspace-browser",
    options: [{ id: "wait", label: "Wait", impact: "Keep original signed requirements" }, { id: "stop", label: "Stop", impact: "Close blocked" }] };
  const view: DurableProjection = { ref, schema: 2, projectRoot, stepId: "standard", attempt: 1, flowId: "racing", action: "independent-standard",
    definitionName: "Path A", stepName: "A12a", pendingFacts: 0, metadata: {}, status: "waiting", engine: "healthy", blockedRoutingEnabled: true, blockedRouting: scope };
  let hash = scope.document.sha256;
  let saved = 0;
  let registered = true;
  let activate = 0;
  const store = { lookup: () => view, readEvidence: async (_root: string, file: string) => ({ ok: true, value: { path: file, sha256: hash } }),
    decideBlockedScopeChange: async (_ref: typeof ref, value: NonNullable<typeof scope.decision>, isCurrent: () => boolean) => {
      assert.equal(isCurrent(), true);
      assert.deepEqual(value, { ...scope.binding, option: "wait", provenance: { source: "customer" } });
      saved++;
      return { ok: true };
    } };
  const durable = { store: async () => store, activate: () => { activate++; } } as unknown as DesktopDurableWorkflow;
  const pending: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { pending.push(card); } });
  const open = { durable, view, chief: "chief", customer: channel.customerInput, isRegistered: () => registered };
  await presentBlockedScopeCard(open);
  await presentBlockedScopeCard(open);
  assert.equal(pending.length, 1);
  const request = pending[0]!;
  assert.deepEqual(request.request.kind === "choice" && request.request.options.map(item => item.id), ["wait", "stop"]);
  const respond = (id: string, current = true) => channel.respondDurable({ id: request.id, decision: { kind: "choice", selected: [id] } }, () => current);
  await respond("revise");
  await respond("wait", false);
  hash = "d".repeat(64);
  assert.equal((await respond("wait"))?.ok, false);
  assert.equal(saved, 0);
  hash = scope.document.sha256;
  assert.equal((await respond("wait"))?.ok, true);
  assert.equal(saved, 1);
  assert.equal(activate, 1);
  registered = false;
  closeBlockedScopeCard(durable, projectRoot);
});

test("an already selected wait needs an explicit current-project reply card and keeps the original decision", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-paused-scope-reply");
  const ref = { projectId: "project", instanceId: "scope-wait", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 8,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const binding = { requestId: "current-blocked-card", digest: "b".repeat(64), generation: 2 };
  const replyRequest = { requestId: "independent-reply-card", digest: "c".repeat(64), generation: 2 };
  const decision = { requestId: binding.requestId, digest: "d".repeat(64), generation: 1, option: "wait", provenance: { source: "customer" } } as const;
  const task: DurableTaskBinding = { taskId: "original-owner", roleId: "verifier", parentTaskId: ref.instanceId,
    stage: "A12b", stageAttempt: 1, executionAttempt: 1 };
  const document = { path: "docs/quality/criteria.md", sha256: "e".repeat(64) };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change", binding, decision, replyRequest, document,
    governanceDigest: "f".repeat(64), candidateOid: "0".repeat(40), origin: { stepId: "scope", entry: 2, attempt: 1, task },
    reason: "核对原候选证据", options: [{ id: "wait", label: "等待", impact: "保留原决定" }] };
  const view: DurableProjection = { ref, schema: 2, projectRoot, status: "waiting", engine: "healthy", stepId: "scope",
    stepName: "A12b", action: "independent-assessment", attempt: 1, pendingFacts: 0, metadata: {}, definitionName: "Path A",
    flowId: "test", blockedRouting: scope };
  const text = "保留标准。\n\t请解释原卡点。";
  let writes = 0;
  const store = {
    listProjections: async () => [view],
    lookup: () => view,
    readEvidence: async () => ({ ok: true, value: document }),
    decideBlockedScopeChange: async (_ref: typeof ref, input: DurableBlockedScopeReplyInput, current: () => boolean) => {
      assert.equal(current(), true);
      assert.equal(scope.decision, decision);
      if (scope.reply) return input.text === text ? { ok: true } : { ok: false, message: "已有不同文本" };
      assert.deepEqual(input, { ...replyRequest, kind: "reply", text, provenance: { source: "customer" } });
      scope.reply = { ...input, ref, card: binding, wait: decision, flowId: view.flowId!, origin: scope.origin, document,
        candidateOid: scope.candidateOid!, governanceDigest: scope.governanceDigest, target: task,
        effectKey: BLOCKED_SCOPE_REPLY_MODEL_PREFIX + "independent-reply-card", deliveryText: input.text };
      scope.replyRequest = undefined;
      writes++;
      return { ok: true };
    },
  };
  const durable = { store: async () => store, activate: () => {} } as unknown as DesktopDurableWorkflow;
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { cards.push(card); } });
  let current = true;
  const explicit = () => openWorkflowBlockedScopeReply(durable, projectRoot, channel.customerInput, () => undefined, () => current);
  assert.equal(await presentBlockedScopeCard({ durable, view, chief: "chief", customer: channel.customerInput, isRegistered: () => current }), false);
  assert.equal(cards.length, 0);
  assert.equal((await explicit()).ok, true);
  assert.equal(cards[0]?.id, replyRequest.requestId);
  assert.deepEqual(cards[0]?.request.kind === "choice" && cards[0].request.options.map(option => option.id), ["reply-text"]);
  const submit = (body: string) => channel.respondDurable({ id: replyRequest.requestId, decision: { kind: "reply", text: body } }, () => true);
  assert.equal((await submit(text))?.ok, true);
  assert.equal((await submit(text))?.ok, true);
  assert.equal((await submit("另一个内容"))?.ok, false);
  current = false;
  assert.equal((await submit(text))?.ok, false);
  assert.equal(writes, 1);
  assert.equal(scope.decision, decision);
  assert.equal((await explicit()).ok, false);
});

test("the revision-limit card keeps formal actions available after a reply and reserves stop for the customer", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-revision-limit-card");
  const ref = { projectId: "project", instanceId: "revision-limit", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 11,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "original-operations", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const binding = { requestId: "new-card", digest: "b".repeat(64), generation: 7 };
  const document = { path: "docs/quality/criteria.md", sha256: "c".repeat(64) };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change", binding, replyRequest: binding, document,
    candidateOid: "d".repeat(40), governanceDigest: "e".repeat(64), evidenceAuditKey: "current-audit",
    revisionLimitExhausted: { key: "consumed-limit", previousRequestId: "old-card", limit: 16 },
    origin: { stepId: "implement", entry: 14, attempt: 2, task }, reason: "已达 16 次修订上限，AC-15 仍缺证。", options: [
      { id: "route", label: "换用现有证据", impact: "只核原证据" }, { id: "stop", label: "停止", impact: "由本人确认" },
    ] };
  let live: DurableProjection = { ref, schema: 2, projectRoot, status: "waiting", engine: "healthy", stepId: "implement", stepName: "A11",
    action: "operations-implementation", attempt: 2, pendingFacts: 0, metadata: { runtime: "demo" }, definitionName: "Path A", flowId: "game",
    blockedRouting: scope };
  const persisted: DurableBlockedScopeDecisionInput[] = [];
  const store = { lookup: () => live, decideBlockedScopeChange: async (_ref: typeof ref, input: DurableBlockedScopeDecisionInput, current: () => boolean) => {
    assert.equal(current(), true);
    persisted.push(input);
    return { ok: true };
  } };
  const durable = { store: async () => store, activate: () => {} } as unknown as DesktopDurableWorkflow;
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { cards.push(card); } });
  let captured: Parameters<DesktopCustomerInputFn>[1] | undefined;
  let delegatedOptions: string[] = [];
  const show = () => presentBlockedScopeCard({ durable, view: live, chief: "chief", isRegistered: () => true,
    executeDecision: async context => { delegatedOptions = context.request.options.map(option => option.id); },
    customer(request, context) { captured = context; return channel.customerInput(request, context); } });
  try {
    assert.equal(await show(), true);
    const request = cards[0]!.request;
    assert.ok(request.kind === "choice");
    assert.match(request.question ?? "", /16 次修订上限.*AC-15/);
    assert.deepEqual(request.options.map(option => option.id), ["route", "stop", BLOCKED_SCOPE_REPLY_OPTION]);
    const host = captured?.durableDecision?.host;
    const persist = captured?.persistWorkflowDecision;
    assert.ok(host && persist);
    await host.execute({ request: { options: request.options } } as unknown as Parameters<typeof host.execute>[0], "",
      async () => assert.fail("This only checks delegated options"), new AbortController().signal);
    assert.deepEqual(delegatedOptions, ["route", BLOCKED_SCOPE_REPLY_OPTION]);
    assert.deepEqual(JSON.parse((await host.prepare(request)).context).options.map((option: { id: string }) => option.id), delegatedOptions);
    const stop = { kind: "choice", selected: ["stop"] } as const;
    assert.equal((await persist({ ...stop, selected: [...stop.selected] }, { isCurrent: () => true } as Parameters<typeof persist>[1], () => true)).ok, false);
    const text = "请说明 AC-15 原回执。";
    live = { ...live, blockedRouting: { ...scope, replyRequest: undefined, reply: { ...binding, kind: "reply", text, provenance: { source: "customer" },
      ref, flowId: "game", card: binding, origin: scope.origin, document, candidateOid: scope.candidateOid!, governanceDigest: scope.governanceDigest,
      target: task, effectKey: BLOCKED_SCOPE_REPLY_MODEL_PREFIX + "new-reply", deliveryText: text, recoveryDispositionKey: "consumed-limit" } } };
    assert.equal(await show(), true);
    const after = cards[1]!;
    assert.ok(after.request.kind === "choice");
    assert.deepEqual(after.request.options.map(option => option.id), ["route", "stop"]);
    assert.equal((await channel.respondDurable({ id: after.id, decision: stop }, () => false))?.ok, false);
    assert.equal((await channel.respondDurable({ id: after.id, decision: stop }, () => true))?.ok, true);
    assert.deepEqual(persisted, [{ ...binding, option: "stop", afterReply: binding.requestId, provenance: { source: "customer" } }]);
  } finally {
    closeBlockedScopeCard(durable, projectRoot);
  }
});

test("the customer opens an independent unselected checklist for exact missing evidence rows", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-customer-missing-evidence");
  const ref = { projectId: "project", instanceId: "missing-evidence", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 11,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "original-operations", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const binding = { requestId: "original-blocker", digest: "b".repeat(64), generation: 7 };
  const standard = { path: "docs/quality/signed-v3.md", sha256: "c".repeat(64) };
  const basis = { candidateOid: "d".repeat(40), branch: "ans/candidate", generation: 7, approvalDigest: "e".repeat(64), standard };
  const rows = Array.from({ length: 6 }, (_, index) => ({ rowId: String(index).repeat(64), requirementId: "AC-15", behavior: "行为 " + index,
    source: "candidate-file" as const, paths: ["docs/evidence/example.json"], reason: "缺证 " + index, impact: "影响 " + index,
    existingEvidenceIds: ["existing-evidence-" + index] }));
  const offer: DurableMissingEvidenceDecisionCard = { basis, scopeBinding: binding, rows, requestId: "checklist", digest: "f".repeat(64), generation: 7 };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change", binding, replyRequest: binding, document: standard,
    candidateOid: basis.candidateOid, governanceDigest: basis.approvalDigest, evidenceAuditKey: "current-audit",
    origin: { stepId: "implement", entry: 14, attempt: 2, task }, reason: "AC-15 缺认证据",
    options: (["route", "rework", "compromise", "stop"] as const).map(id => ({ id, label: id, impact: id })) };
  const original: DurableProjection = { ref, schema: 2, projectRoot, status: "waiting", engine: "healthy", stepId: "implement", stepName: "A11",
    action: "operations-implementation", attempt: 2, pendingFacts: 0, metadata: { runtime: "demo" }, definitionName: "Path A", flowId: "game",
    blockedRouting: scope, evidenceAudit: { state: "blocked", basis, requirements: [], records: [], writePaths: [], missing: [rows[0]!], missingEvidenceDecision: offer },
    pendingTasks: [{ task, taskId: task.taskId, roleId: task.roleId, state: "pending", stepId: "implement", attempt: 2, flowId: "game",
      capability: "operations-implementation", dispatch: { actor: "application", flowId: "game", text: "原运营" } }] };
  let live = original;
  let registered = true;
  let signedDigest = standard.sha256;
  let activations = 0;
  const decisionKey = "customer-missing-evidence-accepted:actual";
  const accepted: DurableAcceptMissingEvidenceInput[] = [];
  const store = { lookup: () => live, readEvidence: async () => ({ ok: true, value: { ...standard, sha256: signedDigest } }),
    decideBlockedScopeChange: async () => assert.fail("Opening a checklist must not use the old scope-decision fact"),
    acceptMissingEvidence: async (actual: typeof ref, decision: DurableAcceptMissingEvidenceInput, isCurrent: () => boolean) => {
      assert.deepEqual(actual, ref);
      assert.equal(isCurrent(), true);
      accepted.push(decision);
      const chosen = rows.filter(row => decision.rowIds.includes(row.rowId));
      live = { ...original, evidenceAudit: { ...original.evidenceAudit!, acceptedMissingEvidence: chosen.map(row => ({ ...row, decisionKey })),
        missingEvidenceDecision: { ...offer, digest: "7".repeat(64), requestId: "new-checklist", rows: rows.filter(row => !decision.rowIds.includes(row.rowId)) } } };
      return { ok: true, value: { key: decisionKey, state: "pending" } };
    } };
  const durable = { store: async () => store, activate: () => { activations++; } } as unknown as DesktopDurableWorkflow;
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { cards.push(card); } });
  let captured: Parameters<DesktopCustomerInputFn>[1] | undefined;
  const show = (explicit?: true) => presentBlockedScopeCard({ durable, view: live, chief: "chief", isRegistered: () => registered, explicit,
    customer(request, context) { captured = context; return channel.customerInput(request, context); } });
  const choose = (card: OperatorRequestPayload, selected: string[], current = true) =>
    channel.respondDurable({ id: card.id, decision: { kind: "choice", selected } }, () => current);
  const lastCard = async () => { await new Promise(resolve => setImmediate(resolve)); return cards.at(-1)!; };
  try {
    assert.equal(await show(), true);
    let base = await lastCard();
    assert.deepEqual(base.request.kind === "choice" && base.request.options.map(option => option.id),
      [ACCEPT_MISSING_EVIDENCE_OPTION, OTHER_EVIDENCE_ACTIONS_OPTION, BLOCKED_SCOPE_REPLY_OPTION]);
    const persistBase = captured?.persistWorkflowDecision;
    assert.ok(persistBase);
    assert.equal((await persistBase({ kind: "choice", selected: [ACCEPT_MISSING_EVIDENCE_OPTION] },
      { isCurrent: () => true } as Parameters<typeof persistBase>[1], () => true)).ok, false);
    assert.equal((await choose(base, [ACCEPT_MISSING_EVIDENCE_OPTION], false))?.ok, false);
    signedDigest = "0".repeat(64);
    assert.equal((await choose(base, [ACCEPT_MISSING_EVIDENCE_OPTION]))?.ok, false);
    signedDigest = standard.sha256;
    assert.equal((await choose(base, [OTHER_EVIDENCE_ACTIONS_OPTION]))?.ok, true);
    const originalActions = await lastCard();
    assert.deepEqual(originalActions.request.kind === "choice" && originalActions.request.options.map(option => option.id), [...scope.options.map(row => row.id), BLOCKED_SCOPE_REPLY_OPTION]);
    assert.equal(await show(true), true);
    base = await lastCard();
    assert.equal((await choose(base, [ACCEPT_MISSING_EVIDENCE_OPTION]))?.ok, true);
    let checklist = await lastCard();
    assert.ok(checklist.request.kind === "choice" && checklist.request.multiple);
    assert.equal(captured?.durableDecision?.customerOnly, true);
    assert.equal(captured?.durableDecision?.host, undefined);
    assert.deepEqual(checklist.request.options.map(option => option.id), rows.map(row => row.rowId));
    assert.ok(checklist.request.options.every(option => option.recommended === undefined));
    assert.match(checklist.request.options[1]!.description ?? "", /缺证 1.*已有证据 existing-evidence-1.*影响 1/s);
    assert.match(checklist.request.preview ?? "", /signed-v3\.md.*SHA-256.*证据代次 7/s);
    for (const invalid of [[], [rows[0]!.rowId, rows[0]!.rowId], [rows[0]!.rowId, "9".repeat(64)], ["AC-15"]])
      assert.equal((await choose(checklist, invalid))?.ok, false);
    assert.equal((await channel.respondDurable({ id: checklist.id, decision: { kind: "choice", selected: [rows[0]!.rowId], provenance: "delegated-chief" } }, () => true))?.ok, false);
    assert.equal((await channel.respondDurable({ id: checklist.id, decision: { kind: "choice", cancelled: true } }, () => true))?.ok, true);
    await lastCard();
    assert.equal(accepted.length, 0);
    assert.equal(await show(), true);
    base = await lastCard();
    assert.equal((await choose(base, [ACCEPT_MISSING_EVIDENCE_OPTION]))?.ok, true);
    const currentChecklist = await lastCard();
    assert.notEqual(currentChecklist.id, checklist.id);
    checklist = currentChecklist;
    registered = false;
    assert.equal((await choose(checklist, [rows[1]!.rowId]))?.ok, false);
    registered = true;
    const chosen = [rows[1]!.rowId];
    assert.equal((await choose(checklist, chosen))?.ok, true);
    assert.equal((await choose(checklist, chosen))?.ok, true);
    assert.equal((await choose(checklist, [rows[2]!.rowId]))?.ok, false);
    assert.deepEqual(accepted, [{ requestId: offer.requestId, generation: offer.generation, digest: offer.digest, scopeBinding: binding,
      rowIds: chosen, provenance: { source: "customer" } }]);
    assert.ok(activations >= 2);
    const acceptedRows = live.evidenceAudit!.acceptedMissingEvidence!;
    const marker = `- 客户接受未验证 | ${chosen[0]} | ${decisionKey} | AC-15`;
    assert.match(customerAcceptedMissingEvidenceText(acceptedRows), /行为 1.*影响 1/s);
    const auditPrompt = evidenceAuditInstructions({ ...live, evidenceAudit: { ...live.evidenceAudit!, state: "ready" } });
    assert.ok(auditPrompt.includes(marker));
    assert.ok(auditPrompt.includes(JSON.stringify({ requirementId: "AC-15", rowId: chosen[0], decisionKey, disposition: "customer-accepted-unverified" })));
    assert.ok(!auditPrompt.includes(rows[2]!.rowId));
  } finally { closeBlockedScopeCard(durable, projectRoot); }
});

test("an informational blocker reply cannot claim the assigned task's write or Git authority", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-blocked-reply-write-guard");
  const durable = new DesktopDurableWorkflow({ userDataRoot: projectRoot, resourceRoot: projectRoot });
  const task: DurableTaskBinding = { taskId: "original-assignment", roleId: "verifier", parentTaskId: "scope-instance",
    stage: "A12b", stageAttempt: 1, executionAttempt: 1 };
  const ref = { projectId: "project", instanceId: "scope-instance", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 8,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  durable.registerDelivery(projectRoot, "reply-delivery", { ref, roleId: task.roleId, runtime: "pi",
    intent: { key: BLOCKED_SCOPE_REPLY_MODEL_PREFIX + "readonly", kind: "model-send", stepId: "assessment", attempt: 1, task } });
  const claims = durable.taskEffectClaims({ projectRoot, taskId: task.taskId, roleId: task.roleId }, () => "reply-delivery");
  const denied = await claims.claimTaskGit({ kind: "task-write", key: "write", expected: { paths: ["docs/quality/criteria.md"] } });
  assert.equal(!denied.ok && denied.code, "workflow-blocked-reply-readonly");
});

test("the operator shell hook refuses foreground and background commands only for the bound recovery disposition turn", () => {
  const projectRoot = path.join(os.tmpdir(), "ans-recovery-disposition-shell-guard");
  const durable = new DesktopDurableWorkflow({ userDataRoot: projectRoot, resourceRoot: projectRoot });
  const ref = { projectId: "project", instanceId: "dw-recovery", definitionId: "path-a", definitionDigest: "a".repeat(64), definitionVersion: 11,
    executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task: DurableTaskBinding = { taskId: "dw-original-operations", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const registered = { ref, roleId: task.roleId, runtime: "claude" as const, assignmentTaskId: task.taskId, selectionId: "native-selection",
    intent: { key: BLOCKED_SCOPE_REPLY_MODEL_PREFIX + "old-saved-reply", kind: "model-send" as const, stepId: "implement", attempt: 2, task } };
  durable.registerDelivery(projectRoot, "protected", { ...registered, recoveryDispositionKey: "persisted-recovery" });
  durable.registerDelivery(projectRoot, "ordinary-reply", registered);
  durable.registerDelivery(projectRoot, "ordinary-task", { ...registered, intent: { ...registered.intent, key: "model:" + task.taskId } });
  const origin = { clientMessageId: "protected", taskId: task.taskId, turnId: "current-turn", settled: false };
  let live = { projectRoot, roleId: task.roleId, runtime: "claude", assignedTaskId: task.taskId, origins: { running: origin } } as unknown as LiveSession | undefined;
  const hook = (_req: ShellReviewRequest) => recoveryDispositionShellDenial(durable, live) ?? { kind: "pass" };
  const request = { command: "node --test src/core/", argv: ["node", "--test", "src/core/"], cwd: projectRoot, roleId: task.roleId, toolCallId: "one-attempt" };
  for (const entry of ["run_shell", "start_background_task"] as const) {
    const result = hook({ ...request, entry, ...(entry === "run_shell" ? { turnId: origin.turnId } : {}) });
    assert.equal(result.kind, "deny");
    if ("reason" in result) assert.match(result.reason, /复用已保存的回执.*不能执行命令或启动后台任务/);
  }
  for (const clientMessageId of ["ordinary-reply", "ordinary-task"]) {
    origin.clientMessageId = clientMessageId;
    assert.deepEqual(hook({ ...request, entry: "run_shell" }), { kind: "pass" });
  }
  const verifier = { ...task, roleId: "verifier", stage: "A12a" as const, taskId: "same-revision-author", parentTaskId: task.taskId };
  const formatRetry = { ...registered, roleId: verifier.roleId, assignmentTaskId: verifier.taskId, recoveryDispositionKey: "verified-scope",
    intent: { ...registered.intent, key: "model:revision-format-retry:original-revision", task: verifier,
      expected: { revisionFormatRetryOf: "original-author-turn" } } };
  durable.registerDelivery(projectRoot, "formal-format-retry", formatRetry);
  live = { ...live, roleId: verifier.roleId, assignedTaskId: verifier.taskId,
    origins: { running: { ...origin, clientMessageId: "formal-format-retry", taskId: verifier.taskId } } } as LiveSession;
  for (const entry of ["run_shell", "start_background_task"] as const) {
    assert.equal(hook({ ...request, roleId: verifier.roleId, entry }).kind, "deny");
  }
  const lengthRetry = { ...formatRetry, intent: { ...formatRetry.intent, key: "model:revision-behavior-length-retry:original-revision",
    expected: { revisionBehaviorLengthRepairKey: "verified-proof" } } };
  durable.registerDelivery(projectRoot, "formal-length-retry", lengthRetry);
  live!.origins.running!.clientMessageId = "formal-length-retry";
  for (const entry of ["run_shell", "start_background_task"] as const) {
    assert.equal(hook({ ...request, roleId: verifier.roleId, entry }).kind, "deny");
  }
  const correctionKey = "original-customer-correction";
  const documentCorrection = { ...formatRetry, recoveryDispositionKey: correctionKey,
    intent: { ...formatRetry.intent, key: documentRevisionCorrectionModelKey(correctionKey), expected: { revisionCorrectionKey: correctionKey } } };
  durable.registerDelivery(projectRoot, "document-correction", documentCorrection);
  live!.origins.running!.clientMessageId = "document-correction";
  for (const entry of ["run_shell", "start_background_task"] as const) {
    assert.equal(hook({ ...request, roleId: verifier.roleId, entry }).kind, "deny");
  }
  const reviewKey = "evidence-collection-revalidated:recorded-fact";
  durable.registerDelivery(projectRoot, "reverified-close", { ...registered, recoveryDispositionKey: reviewKey,
    intent: { ...registered.intent, key: "model:a11-wake:original-collector:accepted-report:reverified:" + reviewKey } });
  live = { ...live, roleId: task.roleId, assignedTaskId: task.taskId,
    origins: { running: { ...origin, clientMessageId: "reverified-close", taskId: task.taskId } } } as LiveSession;
  for (const entry of ["run_shell", "start_background_task"] as const) assert.equal(hook({ ...request, entry }).kind, "deny");
  const progress = "a11-progress:original-collector:evidence-collection-closed:original-collector:report:current";
  durable.registerDelivery(projectRoot, "reverified-progress", { ...registered, recoveryDispositionKey: progress,
    intent: { ...registered.intent, key: "model:" + progress } });
  live!.origins.running!.clientMessageId = "reverified-progress";
  for (const entry of ["run_shell", "start_background_task"] as const) assert.equal(hook({ ...request, entry }).kind, "deny");
  live = undefined;
  assert.deepEqual(hook({ ...request, entry: "start_background_task" }), { kind: "pass" });
});

test("concurrent reply observers record one notice and can retry a failed write", async t => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ans-reply-notice-"));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const saved = { ref: BLOCKED_SCOPE_REPLY_MODEL_PREFIX + "current:saved", summary: "回复已保存，待送达" };
  const chiefLog = roleLogPath(projectRoot, "chief")!;
  await fs.mkdir(chiefLog, { recursive: true });
  const unavailable = await Promise.all([recordWorkflowNotice(projectRoot, "chief", saved), recordWorkflowNotice(projectRoot, "chief", saved)]);
  assert.deepEqual(unavailable, ["failed", "failed"]);
  await fs.rmdir(chiefLog);
  const submit = () => recordWorkflowNotice(projectRoot, "chief", saved);
  const outcomes = await Promise.all(Array.from({ length: 8 }, submit));
  assert.deepEqual(outcomes, ["recorded", ...Array(7).fill("existing")]);
  assert.equal(await submit(), "existing");
  const log = await readRoleLog(projectRoot, { roleId: "chief" });
  assert.equal(log.ok, true);
  assert.deepEqual(log.entries.map(entry => entry.ref), [saved.ref]);
  for (let index = 0; index < ROLE_ACTIVITY_DEFAULT_LIMIT; index++) {
    const activity = await appendRoleLog(projectRoot, "chief", { kind: "activity", summary: `活动 ${index}` });
    assert.equal(activity.ok, true);
  }
  const recent = await readRoleLog(projectRoot, { roleId: "chief" });
  assert.equal(recent.entries.some(entry => entry.ref === saved.ref), false);
  assert.equal(await submit(), "existing");
  const retained = await readRoleLog(projectRoot, { roleId: "chief", matchNoticeRef: saved.ref });
  assert.deepEqual(retained.entries.map(entry => entry.ref), [saved.ref]);
});

test("A12b scope choice waits for its report and opens only the approved A11 governance revision", async t => {
  const ref = { projectId: "project", instanceId: "dw-assessment-scope", definitionId: "path-a", definitionVersion: 10,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const temporary = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(temporary, "ans-assessment-scope-"));
  t.after(() => {
    assert.equal(path.dirname(root), temporary);
    return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const task: DurableTaskBinding = { taskId: "review-a12b", roleId: "verifier", stage: "A12b", stageAttempt: 1,
    executionAttempt: 1, parentTaskId: ref.instanceId };
  const parentTask: DurableTaskBinding = { ...task, taskId: "scope-operations", roleId: "convener", stage: "A11", stageAttempt: 2 };
  const parent: DurablePendingTask = { task: parentTask, taskId: parentTask.taskId, roleId: parentTask.roleId, stepId: "implement",
    attempt: 2, flowId: "dungeon", capability: "operations-implementation", state: "pending",
    dispatch: { actor: "application", flowId: "dungeon", text: "Coordinate" } };
  const candidateOid = "b".repeat(40);
  const standard = { path: "docs/quality/dungeon-criteria-v1.md", sha256: "c".repeat(64) };
  const reportDocument = { path: "docs/quality/dungeon-report-v1.md", sha256: "d".repeat(64) };
  const revision = { requirementIds: ["AC-4"], paths: ["src/terminal.ts"] };
  const assessment: DurableAssessmentDisposition = { key: "assessment-report", kind: "scope", task, reportKey: "review-report",
    reportDocument, reason: "The scope must be updated for AC-4.", requirements: ["AC-4"],
    scopeRevision: revision, basis: { candidateOid, standard, branch: "ans/task/dungeon", approvalDigest: "e".repeat(64), generation: 2 } };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change",
    binding: { requestId: "current-scope", digest: "f".repeat(64), generation: 2 },
    origin: { stepId: "implement", entry: 5, attempt: 2, task: parentTask }, document: standard, candidateOid, governanceDigest: "e".repeat(64),
    reason: assessment.reason, evidenceAuditKey: "scope-evidence", evidenceCompromise: revision,
    options: [{ id: "compromise", label: "Revise", impact: "Request a change to the approved scope" }] };
  let live: DurableProjection = { ref, schema: 2, projectRoot: root, stepId: "implement", attempt: 2, flowId: "dungeon", action: "operations-implementation",
    definitionName: "Path A", stepName: "A11", pendingFacts: 0, metadata: {}, status: "waiting", engine: "healthy",
    workflowOwnedDispatch: true, blockedRoutingEnabled: true, blockedRouting: scope, assessmentDispositionEnabled: true, assessmentDisposition: assessment,
    pendingTasks: [parent], implementationItems: [],
    evidenceAudit: { basis: assessment.basis, requirements: [], state: "blocked", records: [], missing: [], writePaths: [] } };
  let reportHash = reportDocument.sha256;
  let saved = 0;
  const durable = { store: async () => ({ lookup: () => live,
    listCapabilityEvents: () => [], listEffects: () => [],
    readEvidence: async (_root: string, file: string) => ({ ok: true, value: file === reportDocument.path ? { ...reportDocument, sha256: reportHash } : standard }),
    decideBlockedScopeChange: async (_ref: typeof ref, decision: NonNullable<typeof scope.decision>) => {
      live = { ...live, blockedRouting: { ...scope, decision } };
      saved++;
      return { ok: true };
    },
  }), activate() {} } as unknown as DesktopDurableWorkflow;
  const pending: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { pending.push(card); } });
  const open = () => presentBlockedScopeCard({ durable, view: live, chief: "chief", customer: channel.customerInput, isRegistered: () => true });
  const dispatched: Array<{ taskId: string; operation?: string }> = [];
  const stage = new FixedWorkflowStageDispatch({ sessions: new Map(), evidence: {} as never }, { durableDecisionExecutor: () => undefined },
    { durableWorkflow: durable, getRegisteredProjectLifecycle: () => ({ selectionId: "dungeon-project" }) } as unknown as SessionManagerDeps, {
      durableRuntime: () => "claude", emitDeliveryNote: () => {},
      queueDurablePrompt: async () => assert.fail("The new operations parent first needs its application task record"),
      materializeDurableTask: async (_view, input) => { dispatched.push({ taskId: input.taskId, operation: input.operationKey }); },
    });
  try {
    await open();
    assert.equal(pending.length, 0);
    live = { ...live, assessmentDisposition: { ...assessment, notified: true } };
    await stage.sync.syncGraphTasks({ ...live, blockedRouting: undefined }, "chief", "convener");
    assert.deepEqual(dispatched, []);
    await open();
    assert.equal(pending.length, 1);
    const request = pending[0]!;
    assert.ok(request.request.preview?.includes(reportDocument.path) && request.request.preview.includes(reportDocument.sha256));
    const choose = () => channel.respondDurable({ id: request.id, decision: { kind: "choice", selected: ["compromise"] } }, () => true);
    reportHash = "0".repeat(64);
    assert.equal((await choose())?.ok, false);
    assert.equal(saved, 0);
    reportHash = reportDocument.sha256;
    assert.equal((await choose())?.ok, true);
    assert.equal(saved, 1);
    live = { ...live, documentRevision: { id: "older-standard-revision", status: "resumed", roleId: "verifier",
      path: "docs/quality/dungeon-criteria-v0.md", original: { path: "docs/quality/dungeon-criteria-v0.md", sha256: "0".repeat(64) },
      reason: "Prior independent authorization", task: { ...task, stage: "A12a", taskId: "older-review" },
      origin: { stepId: "implement", entry: 5, attempt: 2, taskId: parentTask.taskId } } };
    assert.equal(await stage.sync.syncBlockedScope(live, "chief", "convener"), true);
    assert.deepEqual(dispatched, [{ taskId: parentTask.taskId, operation: `a11-scope-revise:${scope.binding.requestId}` }]);
  } finally {
    closeBlockedScopeCard(durable, root);
  }
});

test("reverification preserves an open revision and refreshes only the exact current chief gap card", async t => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ans-current-evidence-reverification-"));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const ref = { projectId: "local-game", instanceId: "dw-a11-reverify", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "d".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const parent: DurableTaskBinding = { taskId: "original-ops", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const task = { ...parent, taskId: "original-collector", roleId: "acceptance-evidence-collector", parentTaskId: parent.taskId };
  const basis = { branch: "ans/task/game", candidateOid: "b".repeat(40), generation: 5, approvalDigest: "e".repeat(64),
    standard: { path: "docs/quality/signed-criteria-v5.md", sha256: "c".repeat(64) } };
  const review = { key: "actual-reverification", reportKey: "formal-current-report", task, basis };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = {
    kind: "scope-change", binding: { requestId: "existing-blocked-card", digest: "f".repeat(64), generation: 5 },
    origin: { stepId: "implement", entry: 14, attempt: 2, task: parent }, document: basis.standard, candidateOid: basis.candidateOid,
    governanceDigest: basis.approvalDigest, evidenceAuditKey: "current-audit", reason: "Old per-row estimate",
    options: [{ id: "wait", label: "等待", impact: "等待核验证据" }],
  };
  const audit: NonNullable<DurableProjection["evidenceAudit"]> = { basis, state: "blocked", collector: task, reuseOnly: true,
    requirements: [], records: [], writePaths: [], missing: [{ requirementId: "AC-4", reason: "Old estimate" }] };
  const pendingParent: DurablePendingTask = { task: parent, taskId: parent.taskId, roleId: parent.roleId, state: "pending",
    stepId: "implement", attempt: 2, flowId: "game", capability: "operations-implementation",
    dispatch: { actor: "application", flowId: "game", text: "Original operations" } };
  const reportedCollector: DurablePendingTask = { ...pendingParent, taskId: task.taskId, task, roleId: task.roleId, state: "reported",
    evidenceWorkOrder: { basis: { ...basis, generation: basis.generation - 1 }, task, parentTask: parent, requirementIds: ["AC-4", "AC-15"], writePaths: [] },
    report: { key: review.reportKey, evidence: { path: "ans-evidence/current-collector", sha256: "1".repeat(64) } } };
  let live: DurableProjection = { ref, schema: 2, definitionName: "Path A", projectRoot, stepId: "implement", stepName: "A11",
    action: "operations-implementation", attempt: 2, status: "waiting", engine: "healthy", pendingFacts: 0, metadata: {}, flowId: "game",
    workflowOwnedDispatch: true, pendingTasks: [pendingParent, reportedCollector], blockedRouting: scope,
    evidenceAudit: audit, evidenceCollectionReverification: { ...review, state: "eligible" } };
  live = { ...live, metadata: { runtime: "claude" } };
  let writes = 0;
  let activations = 0;
  let trustedFrame = true;
  let receiptState: "pending" | "consumed" = "consumed";
  let formalClose: DurableCapabilityEvent | undefined;
  const model: DurableEffectRecord[] = [];
  const store = { lookup: () => live, listProjections: async () => [live],
    listEffects: () => model,
    listCapabilityEvents: () => live.evidenceCollectionReverification?.state === "recorded" ? [{
      receipt: { key: review.key, state: receiptState }, event: { key: review.key, stepId: live.stepId, attempt: live.attempt, flowId: live.flowId,
        source: { roleId: "host", originId: ref.instanceId, parentTaskId: ref.instanceId },
        input: { kind: "evidence-collection-revalidated", task, basis, previousKey: "original-registration", reportKey: review.reportKey,
          records: live.evidenceAudit!.records, missing: live.evidenceAudit!.missing } },
    }, ...(formalClose ? [{ receipt: { key: formalClose.key, state: "consumed" }, event: formalClose }] : [])] : [],
    decideBlockedScopeChange() { assert.fail("The stale card may not decide"); },
    async reverifyEvidenceCollection(receivedRef: typeof ref, input: typeof review, isCurrent: () => boolean) {
      assert.deepEqual([receivedRef, input], [ref, review]);
      assert.equal(isCurrent(), true);
      writes++;
      live = { ...live, evidenceCollectionReverification: { ...review, state: "recorded" }, evidenceAudit: { ...audit,
        records: [{ id: "current-reused-case", requirementId: "AC-4", source: "task-command", sourceId: "original-execution",
          case: "实际敌人用例", reusedCollection: { key: "original-approved-collection", recordId: "prior-case" },
          commandReceipt: { argv: ["node", "--test", "src/enemies.test.js"], exitCode: 0, candidateOid: basis.candidateOid,
            generation: basis.generation, receipt: { path: "ans-evidence/original", sha256: "a".repeat(64) } },
          observedAt: "2026-11-30T00:00:00.000Z", outcome: "executed" }],
        missing: [{ requirementId: "AC-15", reason: "缺核心属主当期回执" }] } };
      return { ok: true, value: { key: review.key, state: "consumed" } };
    },
  };
  const durable = { store: async () => store, activate: () => { activations++; } } as unknown as DesktopDurableWorkflow;
  const request = () => reverifyDesktopEvidenceCollection(durable, projectRoot, () => trustedFrame);
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: payload => { cards.push(payload); } });
  const notices: string[] = [];
  const wakes: Array<{ key: string; text: string }> = [];
  const stage = new FixedWorkflowStageDispatch({ sessions: new Map(), evidence: {} as never }, { durableDecisionExecutor: () => undefined },
    { durableWorkflow: durable, customerInput: channel.customerInput,
      getRegisteredProjectLifecycle: () => ({ selectionId: "current-game" }) } as unknown as SessionManagerDeps, {
      durableRuntime: () => "claude", emitDeliveryNote: (_root, _runtime, preferred, fallback, summary) => {
        assert.deepEqual([preferred, fallback], ["chief", "chief"]);
        if (summary.includes("原回执已复核")) notices.push(summary);
      },
      queueDurablePrompt: async (_view, roleId, source, text, runtime, key, taskId, binding, assigned) => {
        assert.deepEqual([roleId, source, runtime, taskId, binding, assigned], ["convener", "application", "claude", undefined, parent, parent.taskId]);
        wakes.push({ key, text });
        model.push({ state: "claimed", token: "unique", intent: { kind: "model-send", key: "model:" + key, stepId: live.stepId, attempt: live.attempt, task: parent } });
      },
      materializeDurableTask: async () => assert.fail("Reverification must keep the original collection"),
    });
  try {
    const parked = live;
    live = { ...live, evidenceCollectionReverification: undefined, blockedRouting: undefined, documentRevision: { id: "another-revision",
      task: { ...task, stage: "A12a", roleId: "verifier" }, roleId: "verifier", status: "awaiting-approval",
      path: basis.standard.path, reason: "Independent later proposal", candidate: { path: "docs/quality/pending-criteria-v6.md", sha256: "9".repeat(64) },
      origin: { stepId: "implement", entry: 14, attempt: 2, taskId: parent.taskId } } };
    const competingRevision = live.documentRevision!;
    const pending = await request();
    assert.equal(!pending.ok && pending.code, "evidence-collection-reverification-revision-pending");
    assert.match(!pending.ok ? pending.message : "", /pending-criteria-v6/);
    assert.equal(writes, 0);
    live = parked;
    trustedFrame = false;
    assert.equal((await request()).ok, false);
    trustedFrame = true;
    await stage.sync.syncBlockedScope(live, "chief", "convener");
    const before = cards[0]!;
    assert.match(before.request.preview ?? "", /Old estimate.*\/复核原取证回执/s);
    assert.equal((await request()).ok, true);
    const oldDecision = await channel.respondDurable({ id: before.id, decision: { kind: "choice", selected: ["wait"] } }, () => true);
    assert.equal(oldDecision?.ok, false);
    assert.equal((await request()).ok, true);
    assert.equal(writes, 1);
    assert.equal(activations, 2);
    await stage.sync.syncBlockedScope(live, "chief", "convener");
    await stage.sync.syncBlockedScope(live, "chief", "convener");
    assert.equal(cards.length, 2);
    assert.equal(notices.length, 1);
    assert.match(notices[0]!, /尚缺 1 项（AC-15）.*关联 1 条复核证据（AC-4），涉及 1 份原执行回执/);
    const after = cards[1]!;
    assert.notEqual(after.id, before.id);
    assert.match(after.request.preview ?? "", /AC-15（缺核心属主当期回执）/);
    assert.match(after.request.preview ?? "", /AC-4.*实际敌人用例.*src\/enemies.test.js.*退出 0/);
    assert.doesNotMatch(after.request.preview ?? "", /Old estimate|Old per-row estimate/);
    assert.match(notices[0]!, /AC-15 缺核心属主当期回执.*original-execution node --test src\/enemies.test.js，退出 0/s);
    const detail = await readRoleLog(projectRoot, { roleId: "chief", matchNoticeRef: "evidence-reverified-detail:" + review.key + ":0" });
    assert.equal(detail.ok && detail.entries[0]?.summary, "AC-15 缺核心属主当期回执");

    live = { ...live, blockedRouting: undefined, evidenceAudit: { ...live.evidenceAudit!, state: "collecting", missing: [],
      basis: { ...basis, generation: basis.generation + 1 } } };
    receiptState = "pending";
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 0);
    receiptState = "consumed";
    live = { ...live, documentRevision: competingRevision };
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 0);
    live = { ...live, documentRevision: { ...competingRevision, status: "withdrawing" } };
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 0);
    live = { ...live, documentRevision: { ...competingRevision, status: "withdrawn" } };
    live = { ...live, pendingTasks: [pendingParent, { ...reportedCollector, evidenceWorkOrder: { ...reportedCollector.evidenceWorkOrder!, basis } }] };
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 0);
    live = { ...live, pendingTasks: [pendingParent, reportedCollector] };
    const expectedKey = "a11-wake:" + task.taskId + ":" + review.reportKey + ":reverified:" + review.key;
    model.push({ state: "not-started", token: "retry-before-run", intent: { kind: "model-send", key: "model:" + expectedKey,
      stepId: live.stepId, attempt: live.attempt, task: parent } });
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 1);
    assert.equal(wakes[0]?.key, expectedKey);
    assert.equal(evidenceRevisionDispositionKey(live, expectedKey, parent), review.key);
    assert.equal(evidenceRevisionDispositionKey(live, expectedKey, task), undefined);
    assert.match(wakes[0]?.text ?? "", /close_created_task.*accepted.*结束本回合.*不运行命令或后台任务、不重跑测试/s);
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 1);
    const closeKey = "evidence-collection-closed:" + task.taskId + ":" + review.reportKey;
    const progress = "a11-progress:" + task.taskId + ":" + closeKey;
    live = { ...live, pendingTasks: [pendingParent, { ...reportedCollector, state: "accepted", outcome: "accepted" }],
      evidenceAudit: { ...live.evidenceAudit!, state: "ready" } };
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 1, "Accepted projection without a consumed close receipt cannot send");
    formalClose = { key: closeKey, stepId: live.stepId, attempt: live.attempt, flowId: live.flowId!,
      source: { roleId: parent.roleId, originId: "actual-close-turn", parentTaskId: parent.taskId },
      input: { kind: "evidence-collection-closed", task, parentTask: parent, reportKey: review.reportKey,
        outcome: "accepted", basis: live.evidenceAudit!.basis } };
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 1, "Close receipt without a matching original role ACK cannot send");
    const closeSend = model.find(row => row.intent.key === "model:" + expectedKey && row.state === "claimed")!;
    closeSend.state = "succeeded";
    closeSend.result = { key: closeSend.intent.key, token: closeSend.token, outcome: "succeeded",
      evidence: "original operator runtime ACK", result: { turnId: "actual-close-turn" } };
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 2);
    assert.equal(wakes[1]?.key, progress);
    assert.equal(evidenceRevisionDispositionKey(live, progress, parent), progress);
    assert.match(wakes[1]?.text ?? "", /submit_report.*不运行命令或后台任务、不重跑测试/s);
    assert.doesNotMatch(wakes[1]?.text ?? "", /close_created_task/);
    await stage.sync.syncGraphTasks(live, "chief", "convener");
    assert.equal(wakes.length, 2);
  } finally {
    closeBlockedScopeCard(durable, projectRoot);
  }
});

test("evidence disposition renders only the verified continuation and binds its original operating task", async () => {
  const ref = { projectId: "project", instanceId: "evidence-scope", definitionId: "path-a", definitionDigest: "a".repeat(64),
    definitionVersion: 9, executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const parent: DurableTaskBinding = { taskId: "original-operations", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 1, executionAttempt: 1 };
  const standard = { path: "docs/quality/racing-criteria-v1.md", sha256: "b".repeat(64) };
  const candidateOid = "c".repeat(40);
  const equivalent = { roleId: "acceptance-evidence-collector", fromGeneration: 2,
    artifacts: [{ requirementId: "AC-1", path: "src/entry.js", source: "candidate-file" as const }] };
  const scope: NonNullable<DurableProjection["blockedRouting"]> = {
    kind: "scope-change", binding: { requestId: "evidence-recovery", digest: "d".repeat(64), generation: 2 },
    origin: { stepId: "implement", entry: 3, attempt: 1, task: parent }, document: standard,
    governanceDigest: "e".repeat(64), candidateOid, reason: "AC-1 缺实际原件。", evidenceAuditKey: "audit", evidenceRoute: equivalent,
    options: [{ id: "wait", label: "Wait", impact: "Wait on the same task" }, { id: "route", label: "Use alternate source", impact: "Preserve the signed standard" }],
  };
  const view: DurableProjection = { ref, schema: 2, projectRoot: path.join(os.tmpdir(), "ans-r20-evidence-scope"), stepId: "implement", attempt: 1,
    flowId: "racing", action: "operations-implementation", definitionName: "Path A", stepName: "A11", pendingFacts: 0, metadata: {},
    status: "waiting", engine: "healthy", blockedRouting: scope,
    evidenceAudit: { basis: { candidateOid, branch: "ans/task/evidence-scope", standard, approvalDigest: "f".repeat(64), generation: 2 },
      state: "blocked", requirements: [], records: [], missing: [{ requirementId: "AC-1", reason: "缺实际原件" }], writePaths: [] } };
  const pending: OperatorRequestPayload[] = [];
  let approved = 0;
  const durable = { store: async () => ({ lookup: () => view,
    decideBlockedScopeChange: async (_ref: typeof ref, value: NonNullable<typeof scope.decision>, current: () => boolean) => {
      assert.equal(current(), true);
      assert.deepEqual(value, { ...scope.binding, option: "route", provenance: { source: "customer" } });
      approved++;
      return { ok: true };
    } }), activate() {} } as unknown as DesktopDurableWorkflow;
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { pending.push(card); } });
  await presentBlockedScopeCard({ durable, view, chief: "chief", customer: channel.customerInput, isRegistered: () => true });
  const request = pending[0]!;
  assert.deepEqual(request.request.kind === "choice" && request.request.options.map(option => option.id), ["wait", "route"]);
  assert.match(request.request.preview ?? "", /AC-1[\s\S]*src\/entry\.js/);
  const choose = (option: string) => channel.respondDurable({ id: request.id, decision: { kind: "choice", selected: [option] } }, () => true);
  assert.equal((await choose("compromise"))?.ok, false);
  assert.equal((await choose("route"))?.ok, true);
  assert.equal(approved, 1);
  assert.equal(evidenceRouteDelivery(view), undefined);
  view.evidenceAudit = { ...view.evidenceAudit!, state: "collecting", route: { ...equivalent, requestId: scope.binding.requestId, parentTask: parent } };
  assert.equal(evidenceRouteDelivery(view)?.key, "evidence-route:evidence-recovery");
  assert.deepEqual(evidenceRouteDelivery(view)?.task, parent);
  closeBlockedScopeCard(durable, view.projectRoot);
});

test("review-only evidence compromise keeps the human reply and wakes only the original standard roles", async t => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ans-evidence-standard-review-"));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const ref = { projectId: "project", instanceId: "evidence-standard-review", definitionId: "path-a", definitionDigest: "a".repeat(64),
    definitionVersion: 11, executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const owner: DurableTaskBinding = { taskId: "original-operator", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 2, executionAttempt: 1 };
  const parent: DurablePendingTask = { task: owner, taskId: owner.taskId, roleId: owner.roleId, stepId: "implement", attempt: 2,
    flowId: "racing", capability: "operations-implementation", state: "pending",
    dispatch: { actor: "application", flowId: "racing", text: "Original operations" } };
  const binding = { requestId: "real-scope", digest: "b".repeat(64), generation: 3 };
  const standard = { path: "docs/quality/racing-criteria-v1.md", sha256: "c".repeat(64) };
  const missing = [{ requirementId: "AC-15", reason: "原执行没有该行为的观察" }];
  const candidateOid = "d".repeat(40);
  const scope: NonNullable<DurableProjection["blockedRouting"]> = { kind: "scope-change", binding,
    origin: { stepId: "implement", entry: 9, attempt: 2, task: owner }, document: standard, candidateOid,
    governanceDigest: "e".repeat(64), reason: "当前候选缺真实原件。", evidenceAuditKey: "audit-review",
    evidenceCompromise: { requirementIds: ["AC-15"], paths: [], reviewOnly: true, reasons: missing },
    options: [{ id: "compromise", label: "申请调整签发要求", impact: "等待原文件批准" }],
    replyRequest: { ...binding, requestId: "human-reply" } };
  let live: DurableProjection = { ref, schema: 2, projectRoot,
    flowId: "racing", pendingTasks: [parent], stepId: "implement", attempt: 2, action: "operations-implementation",
    definitionName: "Path A", stepName: "A11", pendingFacts: 0, metadata: { runtime: "claude" },
    status: "waiting", engine: "healthy", blockedRouting: scope,
    evidenceAudit: { basis: { candidateOid, branch: "ans/task/racing", standard, approvalDigest: scope.governanceDigest, generation: 3 },
      state: "blocked", requirements: [], records: [], missing, writePaths: [] } };
  let effects: DurableEffectRecord[] = [];
  const originalDraft = "---\nverificationRequirements:\n  - id: AC-15\n    behavior: " + "查".repeat(414) + "\n---\n保持原正文。";
  const imports: string[] = [];
  let importOriginalDraft: (() => void) | undefined;
  const durable = { store: async () => ({ lookup: () => live, listEffects: () => effects,
    verifyDocumentRevisionCorrection: async (_ref: typeof ref, revisionId: string, key: string) => {
      assert.equal(revisionId, live.documentRevision?.id);
      assert.equal(key, live.documentRevision?.correction?.key);
      return { ok: true, value: true };
    },
    getEvidence: () => ({ content: originalDraft, originalBehaviors: [
      { index: 4, behavior: "查".repeat(414) }, { index: 6, behavior: "验".repeat(303) },
      { index: 7, behavior: "核".repeat(317) },
    ] }),
    submitDocumentRevision: async (_ref: typeof ref, input: { content: string; revisionId: string }, isCurrent: () => boolean) => {
      assert.equal(isCurrent(), true);
      imports.push(input.content);
      if (input.content !== originalDraft) return { ok: false, code: "document-revision-candidate-evidence", message: "No verified length rejects" };
      importOriginalDraft?.();
      return { ok: true, value: live.documentRevision };
    },
    decideBlockedScopeChange: async (_ref: typeof ref, decision: NonNullable<typeof scope.decision>) => {
      assert.equal(decision.option, "compromise");
      live = { ...live, blockedRouting: { ...scope, decision } };
      return { ok: true };
    },
  }), activate() {} } as unknown as DesktopDurableWorkflow;
  const cards: OperatorRequestPayload[] = [];
  const channel = createCustomerInputChannel({ operatorId: "local-customer", presenter: card => { cards.push(card); } });
  try {
    await presentBlockedScopeCard({ durable, view: live, chief: "chief", customer: channel.customerInput, isRegistered: () => true });
    const card = cards[0]!;
    assert.deepEqual(card.request.kind === "choice" && card.request.options.map(option => option.id), ["compromise", BLOCKED_SCOPE_REPLY_OPTION]);
    assert.match(card.request.preview ?? "", /AC-15.*原执行没有该行为的观察/s);
    assert.match(card.request.preview ?? "", /当前申请没有已核准的替代证据/);
    assert.match(card.request.preview ?? "", /也可选择直接回复/);
    assert.doesNotMatch(card.request.preview ?? "", /可核对候选原件|等待期间/);
    assert.equal((await channel.respondDurable({ id: card.id, decision: { kind: "choice", selected: ["compromise"] } }, () => true))?.ok, true);
    const wake = "a11-scope-revise:" + binding.requestId;
    assert.equal(evidenceRevisionDispositionKey(live, wake, owner), binding.requestId);
    assert.equal(evidenceRevisionDispositionKey(live, wake, { ...owner, taskId: "wrong-owner" }), undefined);
    const verifier: DurableTaskBinding = { taskId: "revision-verifier", roleId: "verifier", parentTaskId: owner.taskId,
      stage: "A12a", stageAttempt: 2, executionAttempt: 1 };
    const revision: NonNullable<DurableProjection["documentRevision"]> = { id: "new-revision", path: standard.path, reason: scope.reason,
      roleId: "verifier", task: verifier, origin: { stepId: "implement", entry: 9, attempt: 2, taskId: owner.taskId },
      status: "pending", original: standard };
    assert.equal(evidenceRevisionDispositionKey({ ...live, documentRevision: revision }, verifier.taskId, verifier), binding.requestId);
    assert.equal(evidenceRevisionDispositionKey({ ...live, documentRevision: { ...revision, original: { ...standard, sha256: "0".repeat(64) } } },
      verifier.taskId, verifier), undefined);
    live = { ...live, documentRevision: revision };
    const retryKey = "revision-format-retry:" + revision.id;
    assert.equal(evidenceRevisionDispositionKey(live, retryKey, verifier), binding.requestId);
    const turnId = "exact-original-verifier-turn";
    const effectKey = "model:" + verifier.taskId;
    const token = "original-claim";
    const original: DurableEffectRecord = { intent: { key: effectKey, kind: "model-send", stepId: live.stepId, attempt: live.attempt,
      task: verifier, expected: { roleId: verifier.roleId, runtime: "claude" } }, token, state: "succeeded",
      result: { key: effectKey, token, outcome: "succeeded", evidence: "Actual runtime ACK", result: { turnId } } };
    const authors = new Map<string, LiveSession>();
    const pending: Array<{ operationKey?: string; taskId: string; text: string }> = [];
    const historicalDigest = "f".repeat(64);
    let historyReads = 0;
    const corrections: Array<{ roleId: string; runtime: string; key: string; text: string; assignmentTaskId?: string }> = [];
    const originalRejection = "document-revision-candidate-evidence · 独立审计项须明确实际行为、允许的来源及需核对的交付文件。";
    const stage = new FixedWorkflowStageDispatch({ sessions: authors, evidence: {} as never }, { durableDecisionExecutor: () => undefined },
      { durableWorkflow: durable, getRegisteredProjectLifecycle: () => ({ selectionId: "racing" }) } as unknown as SessionManagerDeps, {
        durableRuntime: () => "claude", emitDeliveryNote: () => {},
        queueDurablePrompt: async (_view, roleId, _sourceRoleId, text, runtime, key, taskId, binding, assignmentTaskId) => {
          assert.equal(taskId, undefined, "A correction uses the original task and creates no new assignment");
          assert.deepEqual(binding, verifier);
          corrections.push({ roleId, runtime, key, text, assignmentTaskId });
        },
        readRoleDocumentRevisionRejections: async query => {
          historyReads++;
          assert.equal(query.roleId, verifier.roleId);
          assert.equal(query.projectRoot, projectRoot);
          assert.equal(query.deliveryInputDigest, historicalDigest);
          return ["no match", originalDraft, "unrelated later rewrite"].map((content, index) => ({
            content, nativeSessionId: "same-native-session", toolUseId: "call-" + index, rejectionText: originalRejection,
          }));
        },
        materializeDurableTask: async (_view, input) => { pending.push({ operationKey: input.operationKey, taskId: input.taskId, text: input.details.text }); },
      });
    const sync = () => stage.sync.syncBlockedScope(live, "chief", "convener");
    const ended = (endedTurn: string, status: string) => appendRoleLog(projectRoot, verifier.roleId,
      { kind: "turn.end", turnId: endedTurn, status, summary: "Verifiable runtime turn outcome" });
    effects = [original];
    assert.equal((await ended("another-turn", "completed")).ok, true);
    await sync();
    assert.equal(pending.length, 0);
    assert.equal((await ended(turnId, "aborted")).ok, true);
    const authorKey = sessionKey(projectRoot, verifier.roleId, "claude");
    authors.set(authorKey, { busy: true, origins: {} } as LiveSession);
    await sync();
    assert.equal(pending.length, 0);
    authors.delete(authorKey);
    effects = [{ ...original, state: "unknown", result: undefined }];
    await sync();
    assert.equal(pending.length, 0);
    effects = [original];
    live = { ...live, documentRevision: { ...revision, status: "blocked", blockedReason: "作者审批已真实拒绝" } };
    assert.equal(isDocumentRevisionTurn(live, verifier.roleId, verifier.taskId), false);
    await sync();
    assert.equal(pending.length, 0);
    const abandoned = { ...revision, status: "blocked" as const, blockedReason: "修订回合已经结束，尚未通过专用入口提交候选。" };
    live = { ...live, documentRevision: abandoned };
    assert.equal(isDocumentRevisionTurn(live, verifier.roleId, verifier.taskId), true);
    const coldStart = { ...live, documentRevision: { ...abandoned, blockedReason: "原修订回合已经结束，尚未通过专用入口提交候选。" } };
    assert.equal(isDocumentRevisionTurn(coldStart, verifier.roleId, verifier.taskId), true);
    assert.equal(isDocumentRevisionTurn(live, verifier.roleId, "different-task"), false);
    await sync();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.taskId, verifier.taskId);
    assert.equal(pending[0]?.operationKey, retryKey);
    assert.match(pending[0]?.text ?? "", /一次格式重提.*所有条目都不能含 command.*所有 A11 条目都不得写 paths.*module-inspection.*不重复运行测试/s);
    const retryIntent = { ...original.intent, key: "model:" + retryKey,
      expected: { ...original.intent.expected, inputDigest: historicalDigest, revisionFormatRetryOf: turnId } };
    effects = [original, { intent: retryIntent, token: "known-not-started", state: "not-started" }];
    await sync();
    assert.equal(pending.length, 1);
    effects = [original];
    live = { ...live, documentRevision: { ...revision, candidate: standard } };
    await sync();
    assert.equal(pending.length, 1);
    const genericTurn = "generic-purpose-verifier-turn";
    const generic: DurableEffectRecord = { intent: retryIntent, token: "generic-claim", state: "succeeded",
      result: { key: retryIntent.key, token: "generic-claim", outcome: "succeeded", evidence: "Actual generic runtime ACK", result: { turnId: genericTurn } } };
    effects = [original, generic];
    const lengthKey = "revision-behavior-length-retry:" + revision.id;
    const repair = { key: "bound-proof", scopeDigest: binding.digest, turnId: genericTurn, runtime: "claude",
      draft: { path: "ans-evidence/draft", sha256: "f".repeat(64) }, diagnostics: [
        { stage: "A12b" as const, requirementId: "AC-15", index: 4, actualLength: 414, limit: 256 as const },
        { stage: "A12b" as const, requirementId: "AC-15", index: 6, actualLength: 303, limit: 256 as const },
        { stage: "A12b" as const, requirementId: "AC-16", index: 7, actualLength: 317, limit: 256 as const },
      ] };
    live = { ...live, documentRevision: { ...abandoned, behaviorLengthRepair: repair } };
    await sync();
    assert.equal(pending.length, 1);
    const denied = { kind: "tool.denied", tool: "submit_document_revision", summary: originalRejection };
    assert.equal((await appendRoleLog(projectRoot, verifier.roleId, { ...denied, turnId: "other-turn" })).ok, true);
    assert.equal((await ended(genericTurn, "aborted")).ok, true);
    live = { ...live, documentRevision: abandoned };
    await sync();
    assert.equal(historyReads, 0);
    const at = new Date(Date.now() - 1000).toISOString();
    assert.equal((await appendRoleLog(projectRoot, verifier.roleId, { ...denied, at, turnId: genericTurn })).ok, true);
    importOriginalDraft = () => { live = { ...live, documentRevision: { ...abandoned, behaviorLengthRepair: repair } }; };
    await sync();
    assert.equal(historyReads, 1);
    assert.deepEqual(imports, ["no match", originalDraft]);
    assert.equal(pending.length, 1);
    live = { ...live, documentRevision: { ...abandoned, behaviorLengthRepair: { ...repair, scopeDigest: "stale" } } };
    await sync();
    assert.equal(pending.length, 1);
    live = { ...live, documentRevision: { ...abandoned, behaviorLengthRepair: repair } };
    await sync();
    assert.equal(pending.length, 2);
    assert.equal(pending[1]?.operationKey, lengthKey);
    assert.equal(pending[1]?.taskId, verifier.taskId);
    assert.match(pending[1]?.text ?? "", /AC-15 条目 #4 behavior 414 字符.*AC-15 条目 #6 behavior 303 字符.*AC-16 条目 #7 behavior 317 字符/s);
    assert.match(pending[1]?.text ?? "", /"behaviorEdits":\[\{"index":4,"behavior":".+?\},\{"index":6,.+?\{"index":7,/);
    assert.match(pending[1]?.text ?? "", /作为 submit_document_revision 的唯一参数 content/);
    assert.ok(pending[1]?.text.includes(JSON.stringify("查".repeat(414))));
    assert.ok(pending[1]?.text.includes(JSON.stringify("验".repeat(303))));
    assert.ok(pending[1]?.text.includes(JSON.stringify("核".repeat(317))));
    assert.doesNotMatch(pending[1]?.text ?? "", /保持原正文。/);
    assert.match(pending[1]?.text ?? "", /只缩短下面逐条列出的 behavior.*其. YAML 值及 Markdown 正文原样保留.*不执行任何命令或测试/s);
    effects = [original, generic, { intent: { ...retryIntent, key: "model:" + lengthKey }, token: "length-claim", state: "unknown" }];
    await sync();
    assert.equal(pending.length, 2);
    assert.equal(corrections.length, 0);

    const previousAuthorTurn = "old-formal-revision-awaiting-return";
    const prior = { ...original, result: { ...original.result!, result: { turnId: previousAuthorTurn } } };
    effects = [prior];
    const correction = { key: "actual-customer-return", original: standard, index: 6, requirementId: "AC-15",
      originalBehavior: "当前签发单一行为", clause: "需要取得额外文件时引用原证据。", reason: "只恢复遗漏的行为条件。",
      retiredCandidate: { path: "docs/quality/retired-draft.md", sha256: "a".repeat(64) },
      retiredReview: { requestId: "old-card", digest: "f".repeat(64), generation: 2 },
      originalEffectKey: original.intent.key, originalTurnId: previousAuthorTurn, runtime: "claude",
      requestedAt: "2026-11-29T00:00:00.000Z", authority: "customer" as const };
    live = { ...live, documentRevision: { ...revision, reason: "Old unrelated expanded request", correction } };
    const newModel = documentRevisionCorrectionModelKey(correction.key);
    await sync();
    assert.equal(corrections.length, 0);
    assert.equal((await ended(previousAuthorTurn, "completed")).ok, true);
    const otherRuntime = sessionKey(projectRoot, verifier.roleId, "pi");
    authors.set(otherRuntime, { projectRoot, roleId: verifier.roleId, busy: true, origins: {} } as LiveSession);
    await sync();
    assert.equal(corrections.length, 0);
    authors.delete(otherRuntime);
    await sync();
    assert.equal(corrections.length, 1);
    assert.deepEqual({ ...corrections[0], text: undefined }, { text: undefined, roleId: verifier.roleId, runtime: "claude",
      key: newModel.slice("model:".length), assignmentTaskId: verifier.taskId });
    assert.match(corrections[0]?.text ?? "", /正式退回补正.*当前签发单一行为.*需要取得额外文件时引用原证据.*只恢复遗漏的行为条件/s);
    assert.doesNotMatch(corrections[0]?.text ?? "", /Old unrelated expanded request|retired-draft/);
    effects = [prior, { intent: { ...prior.intent, key: newModel, expected: { revisionCorrectionKey: correction.key } },
      token: "single-delivery", state: "unknown" }];
    await sync();
    assert.equal(corrections.length, 1);
  } finally {
    closeBlockedScopeCard(durable, live.projectRoot);
  }
});

test("isolated A11 delivery reconciliation preserves live and saved reports and retires an orphan", async () => {
  const projectRoot = path.join(os.tmpdir(), "ans-a11-isolated-claim");
  const ref = { projectId: "project", instanceId: "recovery", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const parentTask: DurableTaskBinding = { taskId: "convener", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 1, executionAttempt: 1 };
  const task = { ...parentTask, taskId: "owner", roleId: "module", parentTaskId: parentTask.taskId };
  const child: DurablePendingTask = { task, taskId: task.taskId, roleId: task.roleId, stepId: "implement", attempt: 1,
    flowId: "racing", state: "pending", workItemId: "module", capability: "operations-implementation",
    dispatch: { actor: "application", flowId: "racing", text: "Awaiting isolated report" } };
  const evidence = { path: "report.md", sha256: "b".repeat(64) };
  const recovery: NonNullable<DurableProjection["a11Disposition"]> = { key: "isolated-new", state: "resumed", resumeExhausted: true,
    isolatedRecovery: { priorKey: "old", isolationDigest: "c".repeat(64), decision: { requestId: "card", digest: "d".repeat(64), generation: 6 } },
    generation: 7, entry: 1, childTask: task, parentTask, branch: "ans/task/racing", candidateOid: "e".repeat(40),
    baseOid: "f".repeat(40), commitEffectKey: "commit", workOrderDigest: "0".repeat(64), governanceDigest: "1".repeat(64),
    standard: evidence, standardState: "verified", observation: { stagedPaths: [], trackedDirty: false, reason: "fixture" },
    childReport: { key: "older-report", evidence }, retest: { missingRequirements: [] } };
  const view: DurableProjection = { ref, schema: 2, projectRoot, definitionName: "Path A", stepId: child.stepId, stepName: "A11",
    action: "operations-implementation", attempt: 1, status: "waiting", engine: "healthy", flowId: child.flowId, pendingFacts: 0,
    metadata: { runtime: "claude" }, pendingTasks: [child], a11Disposition: recovery };
  let live = view;
  const effectKey = "model:a11-resume:isolated-new";
  const claim: DurableEffectRecord = { intent: { key: effectKey, kind: "model-send", task, stepId: child.stepId,
    attempt: child.attempt, expected: { runtime: "claude", roleId: task.roleId } }, token: "exact-claim", state: "claimed" };
  const ack = { ...claim, state: "succeeded" as const, result: { key: effectKey, token: claim.token, outcome: "succeeded" as const,
    evidence: "ACK", result: { turnId: "exact-turn" } } };
  let effect = claim;
  let savedRecoveryKey: string | undefined;
  let ownerBusy = false;
  let selectionId = "selected";
  let changeSelectionDuringRead = false;
  const runningReports = new Map<string, Promise<void>>();
  const settled: string[] = [], failures: string[] = [];
  const store = {
    lookup: () => live,
    listEffects: () => [effect],
    listCapabilityEvents: () => savedRecoveryKey ? [{ receipt: { state: "pending" }, event: { stepId: child.stepId, attempt: child.attempt,
      flowId: child.flowId, source: { roleId: task.roleId, originId: "exact-turn" },
      input: { kind: "task-report", recoveryKey: savedRecoveryKey, task } } }] : [],
    settleEffect: (_ref: typeof ref, result: NonNullable<DurableEffectRecord["result"]>) => {
      assert.equal(result.key, effectKey);
      settled.push(result.outcome);
      effect = { ...effect, state: "unknown", result };
      return { ok: true };
    },
    failA11Retest: async (_ref: typeof ref, key: string, reason: string, current: () => boolean) => {
      assert.equal(current(), true);
      assert.equal(key, recovery.key);
      failures.push(reason);
      live = { ...live, a11Disposition: { ...recovery, state: "parked", generation: recovery.generation + 1 } };
      return { ok: true };
    },
  };
  const deps = { durableWorkflow: { store: async () => store, activate() {} },
    getRegisteredProjectLifecycle: () => ({ selectionId }), readDurableReports: async () => {
      if (changeSelectionDuringRead) selectionId = "new-window";
      return [];
    } } as unknown as SessionManagerDeps;
  const handback = new Handback({ taskHandbackCommits: () => runningReports } as HandbackRefs, {} as HandbackPorts, deps);
  const reconcile = () => handback.resumeDurableReports(view, () => ownerBusy);
  ownerBusy = true;
  await reconcile();
  ownerBusy = false;
  runningReports.set(`${projectRoot}\0${task.taskId}`, Promise.resolve());
  await reconcile();
  runningReports.clear();
  assert.deepEqual([settled.length, failures.length], [0, 0]);
  await reconcile();
  await reconcile();
  assert.deepEqual(settled, ["unknown"]);
  assert.equal(failures.length, 1);
  live = view;
  effect = ack;
  savedRecoveryKey = recovery.key;
  await reconcile();
  assert.equal(failures.length, 1, "a saved report remains available for its usual consumption");
  savedRecoveryKey = "old";
  changeSelectionDuringRead = true;
  await reconcile();
  assert.equal(failures.length, 1, "a replaced selection cannot settle the ACK");
  changeSelectionDuringRead = false;
  await reconcile();
  assert.equal(failures.length, 2, "a stale historical report does not prove the acknowledged isolated turn");
  assert.match(failures[1]!, /缺少唯一可核验的正式回交/);

  const origin = { taskId: task.taskId, settled: false };
  const turn = new AbortController();
  const owner = { assignedTaskId: task.taskId, busy: false, origins: { running: origin },
    interactionState: { lifetime: new AbortController(), turn } } as unknown as LiveSession;
  let observe!: (projection: DurableProjection) => Promise<void>;
  const route = new FixedWorkflowRoute({ sessions: new Map([[`${projectRoot}\0${task.roleId}\0claude`, owner]]) } as unknown as FixedWorkflowRefs,
    {} as FixedWorkflowPorts, { durableWorkflow: { observeProject: (_root: string, update: typeof observe) => { observe = update; } } } as unknown as SessionManagerDeps);
  const activity: boolean[] = [];
  route.observeDurableProject(projectRoot, { resumeReports: async (_view, isBusy) => { activity.push(isBusy(task.roleId, "claude")); },
    syncRelease: async () => {}, closeRelease() {} });
  await observe({ ...view, engine: "offline" });
  await observe({ ...view, engine: "offline", a11Disposition: { ...recovery, isolatedRecovery: undefined } });
  turn.abort();
  await observe({ ...view, engine: "offline" });
  assert.deepEqual(activity, [true, false, false]);
});

test("A11 resumes an exact parent report after every approved child is accepted", async context => {
  const temporary = await fs.realpath(os.tmpdir());
  const projectRoot = await fs.mkdtemp(path.join(temporary, "ans-a11-parent-resume-"));
  context.after(() => {
    assert.equal(path.dirname(projectRoot), temporary);
    return fs.rm(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const ref = { projectId: "project", instanceId: "dw-operation", definitionId: "path-a", definitionVersion: 5,
    definitionDigest: "b".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const flowId = "multi-owner";
  const stepId = "implement";
  const parentTask: DurableTaskBinding = { taskId: "dw-operator", roleId: "convener", parentTaskId: ref.instanceId,
    stage: "A11", stageAttempt: 1, executionAttempt: 1 };
  const parent: DurablePendingTask = { task: parentTask, taskId: parentTask.taskId, roleId: parentTask.roleId,
    stepId, attempt: 1, flowId, capability: "operations-implementation", state: "pending", dispatch: { actor: "application", flowId, text: "Coordinate" } };
  const children = ["worker", "environment"].map((roleId, index): DurablePendingTask => {
    const task = { ...parentTask, parentTaskId: parent.taskId, taskId: `dw-${roleId}`, roleId };
    return { ...parent, task, taskId: task.taskId, roleId, workItemId: roleId, state: "accepted", commitOid: String(index + 1).repeat(40) };
  });
  const view: DurableProjection = { ref, projectRoot, schema: 2, definitionName: "Path A", stepId, stepName: "Implement",
    action: "operations-implementation", attempt: 1, flowId, status: "waiting", engine: "healthy", pendingFacts: 0,
    metadata: { runtime: "claude" }, workflowOwnedDispatch: true, pendingTasks: [parent, ...children],
    implementationItems: children.map(child => ({ id: child.roleId, roleId: child.roleId, paths: [`src/${child.roleId}/`] })) };
  assert.ok((await appendTaskEvent(projectRoot, taskEvent("task.created", { from: "convener", to: parent.roleId, taskId: parent.taskId,
    workflowId: ref.instanceId, flowId, stage: "A11", text: "Coordinate", idempotencyKey: `durable-task:${parent.taskId}`, sideEffect: "read-only" }))).ok);
  const key = "model:a11-progress:dw-environment:a11-close:accepted";
  let effect: DurableEffectRecord = { intent: { key, stepId, attempt: 1, kind: "model-send", task: parentTask,
    expected: { runtime: "claude", roleId: parent.roleId } }, token: "exact-receipt", state: "unknown",
    result: { key, token: "exact-receipt", outcome: "unknown", evidence: "Original turn opened", result: { turnId: "parent-wake" } } };
  const actual: RuntimeReportSnapshotV1 = { version: 1, reportId: "a11-parent-result", taskId: parent.taskId,
    source: { roleId: parent.roleId, runtime: "claude", turnId: "parent-wake" }, status: "completed", origin: "submitted-report",
    at: new Date().toISOString(), evidenceOmitted: 0, evidence: [],
    summary: { text: children.map(child => `${child.taskId} at ${child.commitOid}`).join("; "), truncated: false, redacted: false } };
  let report = { ...actual, status: "failed", origin: "terminal-fallback" } as RuntimeReportSnapshotV1;
  let admitted = 0;
  const store = {
    listEffects: (_ref: typeof ref, kind: string) => kind === "model-send" ? [effect] : [], listCapabilityEvents: () => [],
    settleEffect: (_ref: typeof ref, result: NonNullable<DurableEffectRecord["result"]>) => {
      assert.equal(result.result?.turnId, "parent-wake");
      effect = { ...effect, state: "succeeded", result };
      return { ok: true };
    },
    storeEvidence: () => ({ ok: true, value: { path: `ans-evidence/${"e".repeat(64)}`, sha256: "e".repeat(64) } }),
    submitCapability: async (_ref: typeof ref, event: DurableCapabilityEvent) => {
      assert.equal(effect.state, "succeeded");
      assert.equal(event.input.kind, "task-report");
      assert.equal(event.source.originId, "parent-wake");
      assert.equal(event.source.parentTaskId, parent.taskId);
      admitted++;
      return { ok: true, value: { key: event.key, state: "pending" } };
    },
  };
  const deps = { durableWorkflow: { store: async () => store }, readDurableReports: async () => [report] } as unknown as SessionManagerDeps;
  const handback = new Handback({} as HandbackRefs, {} as HandbackPorts, deps);
  await handback.resumeDurableReports(view, () => false);
  assert.equal(admitted, 0);
  assert.equal(effect.state, "unknown");
  report = actual;
  await handback.resumeDurableReports({ ...view, pendingTasks: [parent, children[0]!] }, () => false);
  assert.equal(admitted, 0);
  await handback.resumeDurableReports(view, () => false);
  assert.equal(admitted, 1);
  assert.equal((await readTaskState(projectRoot)).records.get(parent.taskId)?.reports.length, 1);
});
