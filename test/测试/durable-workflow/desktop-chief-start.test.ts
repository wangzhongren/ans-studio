import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile, realpath, unlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WORKFLOW_START_OPTION_IDS } from "../../../app/desktop/workflow-chief-start.ts";
import { EXECUTION_CONTRACT_CARD_KIND, EXECUTION_CONTRACT_OPTIONS, MERGE_MAIN_OPTION_IDS } from "../../../app/desktop/customer-input.ts";
import { readTaskState } from "../../../src/common/编排/task-state.ts";
import { readWorkflowLedger } from "../../../src/common/编排/workflow-service.ts";
import type { DurableExecutionContract, DurableExecutionTaskWorktreeBinding, DurableProjection } from "../../../src/model/durable-workflow.ts";
import { app, businessDb, daprdListener, emptyFixture, fixture, git, modelFixture, resourceRoot, sqliteSnapshot, successful, target as trackedFile, until, unwrap, write, type Log, type ModelTurn } from "./fixture.ts";

const native = { skip: !resourceRoot && "Set ANS_W5_DAPR_ROOT to verified Windows bundle resources", timeout: 120_000 };
const [approve, reject] = WORKFLOW_START_OPTION_IDS;
const matchWindow = () => true;

const trwNative = process.env.ANS_TRW_NATIVE === "1";
const trwProfile = process.env.ANS_TRW_NATIVE_PROFILE;
const trwFull = process.env.ANS_TRW_NATIVE_FULL === "1";
const trwNodeCheck = trwFull && process.env.ANS_TRW_NATIVE_NODE_CHECK === "1";
const trwFormatRetry = process.env.ANS_TRW_NATIVE_FORMAT_RETRY === "1";
const trwRequirement = "为隔离样例实现两条独立规则。\r\n保留行尾的空格  \n\nAlpha 和 Beta 必须分别验收。";
const trwWorkers = [
  { roleId: "alpha-maker", workItemId: "implement-alpha", file: "src/alpha/value.mjs", behavior: "Alpha supplies its own implementation.", value: 11 },
  { roleId: "beta-maker", workItemId: "implement-beta", file: "src/beta/value.mjs", behavior: "Beta supplies its own implementation.", value: 22 },
] as const;
const trwContract: DurableExecutionContract = {
  schemaVersion: 1,
  objectives: ["Implement two separately owned fixture rules."],
  outOfScope: ["No external services or network capabilities."],
  roles: trwWorkers.map(worker => ({ id: worker.roleId, duty: worker.behavior, writePaths: [worker.file] })),
  workItems: trwWorkers.map(worker => ({ id: worker.workItemId, roleId: worker.roleId, paths: [worker.file], dependsOn: [] })),
  acceptance: trwWorkers.map((worker, index) => ({ id: `AC-${index + 1}`, behavior: worker.behavior, stage: "A12b", capability: "module-inspection",
    evidence: ["file"], source: "candidate-file", workItemId: worker.workItemId, paths: [worker.file] })),
};
const trwSha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const trwSource = (worker: typeof trwWorkers[number]) => `export const value = ${worker.value};\n`;
const trwReport = (turn: ModelTurn, summary: string, evidence: readonly string[]) =>
  successful(turn, "submit_report", { status: "completed", summary, evidence });

test("native three-role contract start, actual customer signature, role files and Git baseline", {
  ...native, skip: native.skip || !trwNative && "Set ANS_TRW_NATIVE=1 for the current three-role profile",
  timeout: trwFull ? 240_000 : native.timeout,
}, async t => {
  const f = await emptyFixture(process.env.ANS_TRW_NATIVE_SCRATCH);
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  let instanceId: string;
  let handle: Awaited<ReturnType<typeof app>>;
  let closing = false;
  const plannerTurns: string[] = [];
  const expectedPlannerTurns = trwFormatRetry ? 2 : 1;
  const verifierTurns: string[] = [];
  const observedRoles: string[] = [];
  const releaseStandard = Promise.withResolvers<void>();
  const releaseWorkers = Promise.withResolvers<void>();
  const workerStarts = new Map<string, { turnId: string; started: number; scope: DurableExecutionTaskWorktreeBinding }>();
  const workerResults = new Map<string, { turnId: string; ended: number; oid: string; nodeCheck?: string }>();
  const shellApprovals: Array<{ roleId: string; command: string; cwd: string }> = [];
  let initialBatch: string | undefined;
  let operationsReported: string | undefined;
  const rolesWithoutFirstDuty = trwContract.roles.map((role, index) => index ? role : { id: role.id, writePaths: role.writePaths });
  const rejectedContract = { ...trwContract, roles: rolesWithoutFirstDuty };
  const rejectedContractSha256 = trwSha256(JSON.stringify(rejectedContract));

  const current = () => handle.durable.find(f.root, instanceId);
  const checkWorkflow = async () => {
    const view = await current();
    if (view?.status === "blocked" || view?.status === "stopped") {
      const store = await handle.durable.store();
      const recent = store.listCapabilityEvents(view.ref).slice(-3);
      assert.fail(`Unexpected ${view.status} at ${view.stepId}: ${JSON.stringify(recent)}`);
    }
    return view;
  };
  const modelView = async () => {
    const view = await current();
    assert.ok(view?.flowId && view.engine === "healthy");
    return view;
  };
  const signedCriteria = (view: DurableProjection) => {
    const criteria = trwContract.acceptance.map(row => `  - {id: ${row.id}, priority: P1, title: ${JSON.stringify(row.behavior)}}`);
    return ["---", `verificationRequirements: ${JSON.stringify(trwContract.acceptance)}`, "---", "# Independent signed criteria", "",
      "```ans-criteria", "schema: ans-criteria/v1", `flowId: ${view.flowId}`, "version: 1", "status: final", "criteria:", ...criteria, "```", ""].join("\n");
  };

  const verify = async (turn: ModelTurn) => {
    const view = await modelView();
    const task = view.pendingTasks?.find(item => item.roleId === "verifier" && item.stepId === view.stepId && item.state === "pending");
    assert.ok(task?.reviewWritePath && turn.turnId);
    assert.ok(turn.toolNames.includes("submit_report"));
    if (view.action === "independent-standard") {
      await releaseStandard.promise;
      if (closing || turn.signal.aborted) return;
      await successful(turn, "write_file", { path: task.reviewWritePath, content: signedCriteria(view) });
      await trwReport(turn, "Issue the exact approved contract acceptance requirements.", [task.reviewWritePath]);
      return;
    }
    const audit = view.evidenceAudit;
    assert.equal(view.action, "independent-assessment");
    assert.ok(audit?.state === "ready" && audit.auditTask?.taskId === task.taskId);
    assert.equal(audit.basis.candidateOid, git(f.root, "rev-parse", "HEAD"));
    await successful(turn, "read_file", { path: audit.basis.standard.path });
    assert.equal(turn.toolNames.includes("dispatch_task"), false);
    const prohibited = await turn.call("write_file", { path: trwWorkers[0].file, content: "outside independent review\n" });
    assert.equal(prohibited.ok, false, prohibited.message);
    for (const worker of trwWorkers) {
      const read = await turn.call("read_file", { path: worker.file });
      assert.equal(read.ok, true, read.message);
      assert.equal(await readFile(path.join(f.root, worker.file), "utf8"), trwSource(worker));
    }
    const evidence = audit.requirements.map(requirement => {
      const ids = audit.records.filter(row => row.requirementId === requirement.id && row.source === "candidate-file").map(row => row.id);
      assert.ok(ids.length && ids.every(id => turn.text.includes(id)));
      return JSON.stringify({ requirementId: requirement.id, evidenceIds: ids });
    });
    await successful(turn, "write_file", { path: task.reviewWritePath, content: ["---", `candidateOid: ${audit.basis.candidateOid}`,
      "outcome: accepted", `verifiedCriteria: [${audit.requirements.map(row => row.id).join(", ")}]`, "---",
      "# Independent review", "Both inspected signed files match the integrated candidate.", ""].join("\n") });
    await trwReport(turn, "Independently verified both signed rules on the integrated candidate.", [task.reviewWritePath, ...evidence]);
    log("trw-native-verifier-reads-two-actual-candidate-files-and-reports", { turnId: turn.turnId, task: task.task, candidate: audit.basis.candidateOid, evidence });
  };

  const implement = async (turn: ModelTurn, worker: typeof trwWorkers[number]) => {
    const view = await modelView();
    const task = view.pendingTasks?.find(item => item.roleId === worker.roleId && item.workItemId === worker.workItemId && item.state === "pending");
    const scope = task?.contractWorktree;
    assert.ok(scope && turn.turnId);
    assert.equal(turn.toolNames.includes("dispatch_task"), false);
    assert.equal(scope.baseOid, view.baseline?.oid);
    assert.deepEqual(scope.paths, [worker.file]);
    assert.equal(scope.projectRoot, f.root);
    assert.equal(path.relative(await realpath(scope.worktreeRoot), await realpath(git(scope.worktreeRoot, "rev-parse", "--show-toplevel"))), "");
    assert.equal(path.relative(scope.indexPath, git(scope.worktreeRoot, "rev-parse", "--path-format=absolute", "--git-path", "index")), "");
    assert.equal(git(scope.worktreeRoot, "symbolic-ref", "--short", "HEAD"), scope.branch);
    assert.ok(!workerStarts.has(worker.roleId));
    workerStarts.set(worker.roleId, { turnId: turn.turnId, started: Date.now(), scope });
    await releaseWorkers.promise;
    if (closing || turn.signal.aborted) return;
    const peer = trwWorkers.find(item => item.roleId !== worker.roleId)!;
    const denied = await turn.call("write_file", { path: peer.file, content: "Unapproved peer write\n" });
    assert.equal(denied.ok, false, denied.message);
    await successful(turn, "write_file", { path: worker.file, content: trwSource(worker) });
    assert.equal(await readFile(path.join(scope.worktreeRoot, worker.file), "utf8"), trwSource(worker));
    await assert.rejects(access(path.join(scope.worktreeRoot, peer.file)), { code: "ENOENT" });
    let nodeCheck: string | undefined;
    if (trwNodeCheck) {
      const checked = await turn.call("run_shell", { command: `node --check ${worker.file}` });
      assert.equal(checked.ok, true, checked.message);
      assert.equal(checked.execution?.exitCode, 0);
      nodeCheck = checked.message;
    }
    await successful(turn, "run_shell", { command: `git add ${worker.file}` });
    await successful(turn, "run_shell", { command: `git commit -m "Implement ${worker.workItemId}"` });
    const oid = git(scope.worktreeRoot, "rev-parse", "HEAD");
    assert.equal(git(scope.worktreeRoot, "rev-parse", `${oid}^`), scope.baseOid);
    assert.deepEqual(git(scope.worktreeRoot, "diff-tree", "--no-commit-id", "--name-only", "-r", oid).split("\n"), [worker.file]);
    workerResults.set(worker.roleId, { turnId: turn.turnId, oid, ended: Date.now(), ...(nodeCheck ? { nodeCheck } : {}) });
    await trwReport(turn, `Implemented signed work item ${worker.workItemId} on commit ${oid}.`, [worker.file, oid]);
    log("trw-native-worker-own-write-and-git-commit", { worker, scope, oid, turnId: turn.turnId, nodeCheck });
  };

  const orchestrate = async (turn: ModelTurn) => {
    const view = await modelView();
    const parent = view.pendingTasks?.find(item => item.stepId === view.stepId && item.roleId === "convener" && item.state === "pending");
    assert.ok(parent && turn.turnId && view.action === "operations-implementation");
    const children = view.pendingTasks?.filter(row => row.task.parentTaskId === parent.taskId) ?? [];
    const implementation = children.filter(row => !!row.contractWorktree);
    if (!initialBatch && !implementation.length) {
      initialBatch = turn.turnId;
      const dispatch = (worker: typeof trwWorkers[number]) => ({ roleId: worker.roleId, moduleId: worker.workItemId,
        task: `Perform signed ${worker.workItemId}`, stage: "A11", sideEffect: "code", flowId: view.flowId, workflowId: instanceId,
        modulePaths: [worker.file], idempotencyKey: `trw-${worker.workItemId}` });
      const forbidden = await turn.call("dispatch_task", { ...dispatch(trwWorkers[0]), modulePaths: [trwWorkers[1].file] });
      assert.equal(forbidden.ok, false, forbidden.message);
      for (const worker of trwWorkers) await successful(turn, "dispatch_task", dispatch(worker));
      log("trw-native-original-orchestrator-requests-two-signed-work-items", { task: parent.task, turnId: turn.turnId, forbidden });
      return;
    }
    const reported = children.find(row => row.state === "reported");
    if (reported) {
      await successful(turn, "close_created_task", { operationId: `trw-close-${reported.taskId}`, taskId: reported.taskId,
        outcome: "accepted", note: "Checked the actual work item, evidence and candidate binding." });
      return;
    }
    if (operationsReported || implementation.length !== trwWorkers.length || implementation.some(row => row.state !== "accepted")) return;
    const store = await handle.durable.store();
    const integrated = await until("both isolated commits and their actual file observations settle", async () => {
      const live = await current();
      const rows = store.listCapabilityEvents(view.ref).filter(row => row.event.input.kind === "execution-contract-integrated" && row.receipt.state === "consumed");
      if (live?.evidenceAudit?.state === "ready" && rows.length === 1) return rows;
    }, [], 15_000);
    operationsReported = turn.turnId;
    const candidate = git(f.root, "rev-parse", "HEAD");
    await trwReport(turn, `Both signed work items and exact read-only evidence are accepted on candidate ${candidate}.`,
      [...implementation.flatMap(row => [row.taskId, row.commitOid!]), candidate, ...trwWorkers.map(worker => worker.file)]);
    log("trw-native-orchestrator-formal-integrated-candidate", { candidate, turnId: turn.turnId, integrated });
  };

  const model = modelFixture(async turn => {
    assert.ok(turn.turnId);
    observedRoles.push(turn.roleId);
    if (turn.roleId === "verifier") {
      verifierTurns.push(turn.turnId);
      if (trwFull) return verify(turn);
      if (!turn.signal.aborted) await new Promise<void>(resolve => turn.signal.addEventListener("abort", () => resolve(), { once: true }));
      return;
    }
    if (trwFull) {
      const worker = trwWorkers.find(item => item.roleId === turn.roleId);
      if (worker) return implement(turn, worker);
      if (turn.roleId === "convener") return orchestrate(turn);
    }
    assert.equal(turn.roleId, "chief", `Unexpected model delivery before the verified baseline: ${turn.roleId}`);
    assert.match(turn.text, /Planner/);
    assert.ok(turn.text.endsWith(trwRequirement), JSON.stringify(turn.text));
    assert.ok(turn.text.includes(trwSha256(trwRequirement)));
    for (const forbidden of ["request_workflow_start", "request_choice", "dispatch_task", "complete_team_plan"]) {
      assert.ok(!turn.toolNames.includes(forbidden), `Planner was given ${forbidden}`);
    }
    plannerTurns.push(turn.turnId);
    if (trwFormatRetry && plannerTurns.length === 1) {
      const rejected = await turn.call("submit_execution_contract", { contract: rejectedContract });
      assert.equal(rejected.ok, false, rejected.message);
      assert.match(rejected.message, /execution-contract-shape/);
      assert.match(rejected.message, /roles\[0\]/);
      log("trw-native-original-planner-contract-format-rejected", { turnId: turn.turnId, rejectedContractSha256, rejected });
      return;
    }
    if (trwFormatRetry) {
      assert.equal(plannerTurns.length, 2);
      const format = (await modelView()).executionContract?.formatRetry;
      assert.ok(format);
      assert.equal(format.field, "roles[0]");
      assert.equal(format.draft.sha256, rejectedContractSha256);
      assert.ok(turn.text.includes(`上一版草案的格式诊断\n${format.field}\n${format.message}`));
      assert.ok(turn.text.includes(`原草案 SHA-256 ${format.draft.sha256}\n${JSON.stringify(rejectedContract, null, 2)}`));
      assert.equal([...handle.cards.values()].some(card => card.request.cardKind === EXECUTION_CONTRACT_CARD_KIND), false);
      await assert.rejects(access(path.join(f.root, ".git")), { code: "ENOENT" });
      log("trw-native-planner-retry-retains-original-input-and-exact-diagnostic", { turnId: turn.turnId, format });
    }
    const submitted = await turn.call("submit_execution_contract", { contract: trwContract });
    assert.equal(submitted.ok, true, submitted.message);
    log("trw-native-planner-receives-original-input-and-submits-contract", { turnId: turn.turnId, tools: turn.toolNames, submitted });
  }, log);
  const open = () => app(f, model, log, {
    ...(trwProfile ? { pickWorkflowDefinition: async () => trwProfile } : {}),
    ...(trwNodeCheck ? { shellOperatorPresenter: { async present(prompt, display, metadata) {
      const worker = trwWorkers.find(item => item.roleId === metadata?.roleId);
      const scope = worker && workerStarts.get(worker.roleId)?.scope;
      assert.ok(worker && scope && metadata);
      assert.deepEqual(prompt.argv, ["node", "--check", worker.file]);
      assert.equal(path.relative(scope.worktreeRoot, display.cwd), "");
      shellApprovals.push({ roleId: metadata.roleId, command: display.command, cwd: display.cwd });
      return { allow: true };
    } } } : {}),
  });
  handle = await open();
  t.after(() => { closing = true; releaseStandard.resolve(); releaseWorkers.resolve(); return handle.close(); });
  const project = { projectRoot: f.root };
  if (!trwProfile) {
    const emptyRoles = await handle.desktop.listProject(project);
    assert.equal(emptyRoles.governanceRoleProfile, "execution-contract/v1");
    assert.deepEqual(emptyRoles.roles.map(role => role.roleId).sort(), ["chief", "convener", "verifier"]);
    for (const roleId of ["product", "rapporteur", "nominator", "liaison", "su"]) {
      assert.equal((await handle.desktop.openSession({ ...project, roleId, runtime: "pi" })).ok, false);
    }
    assert.deepEqual(observedRoles, []);
  }
  const selected = unwrap(trwProfile ? await handle.desktop.importDurableWorkflow(project)
    : await handle.desktop.validateDurableWorkflow({ ...project, definitionId: "path-a", source: "preset" }));
  assert.equal(selected.version, 12);
  assert.ok(selected.digest);
  assert.equal(selected.source, trwProfile ? "project" : "preset");
  const start = { ...project, definitionId: selected.id, source: selected.source, expectedDigest: selected.digest,
    requestId: "trw-native-original-multiline", text: trwRequirement, runtime: "pi" as const };
  assert.equal((await handle.desktop.startDurableWorkflow(start, () => false)).ok, false);
  assert.equal((await handle.desktop.startDurableWorkflow({ ...start, projectRoot: path.join(f.directory, "another-project") }, matchWindow)).ok, false);
  assert.equal((await handle.desktop.startDurableWorkflow({ ...start, text: "\n  " }, matchWindow)).ok, false);
  const attempts = await Promise.all([handle.desktop.startDurableWorkflow(start, matchWindow), handle.desktop.startDurableWorkflow(start, matchWindow)]);
  const refs = attempts.flatMap(row => row.ok && row.value.instance ? [row.value.instance] : []);
  assert.ok(refs.length, JSON.stringify(attempts));
  instanceId = refs[0].instanceId;
  assert.ok(refs.every(row => row.instanceId === instanceId));
  assert.equal(refs[0].definitionDigest, selected.digest);
  const chooseCard = () => until("the actual execution contract review appears in the trusted window", async () =>
    [...handle.cards.values()].find(item => item.request.cardKind === EXECUTION_CONTRACT_CARD_KIND), model.errors);
  const firstCard = await chooseCard();
  const before = await current();
  const projection = before?.executionContract;
  const offer = projection?.review;
  assert.ok(before && projection && offer);
  assert.equal(projection.state, "awaiting-approval");
  assert.equal(projection.profile, "execution-contract/v1");
  assert.equal(projection.requirement.text, trwRequirement);
  assert.equal(projection.requirement.digest, trwSha256(trwRequirement));
  assert.match(projection.requirement.inputId, /^execution-contract-input:[a-f0-9]{64}$/);
  assert.deepEqual(offer.contract, trwContract);
  assert.equal(firstCard.id, offer.requestId);
  assert.ok(firstCard.request.kind === "choice");
  assert.deepEqual(firstCard.request.options.map(option => option.id), [...EXECUTION_CONTRACT_OPTIONS]);
  assert.ok(firstCard.request.preview?.includes(trwRequirement) && firstCard.request.preview.includes(offer.contractSha256));
  assert.equal(plannerTurns.length, expectedPlannerTurns);
  const facts = async () => (await handle.durable.store()).listCapabilityEvents(before.ref);
  const draft = (await facts()).filter(row => row.event.input.kind === "execution-contract-submitted");
  assert.equal(draft.length, 1);
  assert.equal(draft[0]?.receipt.state, "consumed");
  assert.equal(draft[0]?.event.source.originId, plannerTurns.at(-1));
  if (trwFormatRetry) {
    const store = await handle.durable.store();
    const rows = await facts();
    const rejected = rows.filter(row => row.event.input.kind === "execution-contract-author-rejected");
    const ended = rows.filter(row => row.event.input.kind === "execution-contract-author-ended");
    assert.equal(rejected.length, 1);
    assert.equal(ended.length, 1);
    assert.ok(rejected[0]?.receipt.state === "consumed" && rejected[0].event.input.kind === "execution-contract-author-rejected");
    assert.ok(ended[0]?.receipt.state === "consumed" && ended[0].event.input.kind === "execution-contract-author-ended");
    const diagnostic = rejected[0].event.input.diagnostic;
    assert.equal(diagnostic.field, "roles[0]");
    assert.ok(diagnostic.draft);
    assert.equal(diagnostic.draft.sha256, rejectedContractSha256);
    assert.deepEqual(store.getEvidence(before.ref, diagnostic.draft), rejectedContract);
    assert.equal(rejected[0].event.source.originId, plannerTurns[0]);
    assert.equal(ended[0].event.input.turnId, plannerTurns[0]);
    assert.equal(ended[0].event.input.rejectionKey, rejected[0].event.key);
    assert.deepEqual(ended[0].event.input.task, rejected[0].event.input.task);
    const terminal = store.getEvidence(before.ref, ended[0].event.input.report) as { report: { origin: string; status: string; taskId: string; source: { turnId: string } } };
    assert.equal(terminal.report.origin, "terminal-fallback");
    assert.notEqual(terminal.report.status, "completed");
    assert.equal(terminal.report.taskId, ended[0].event.input.task.taskId);
    assert.equal(terminal.report.source.turnId, plannerTurns[0]);
    const sends = store.listEffects(before.ref, "model-send").filter(effect => effect.intent.task?.roleId === "chief");
    assert.equal(sends.length, 2);
    assert.ok(sends.every(effect => effect.state === "succeeded" && effect.intent.expected?.runtime === "pi"));
    assert.deepEqual(sends.map(effect => effect.result?.result?.turnId).sort(), plannerTurns.slice().sort());
    assert.equal(new Set(sends.map(effect => effect.intent.task?.taskId)).size, 2);
    log("trw-native-one-formal-planner-format-retry-consumed", { rejected, ended, sends });
  }
  assert.equal((await facts()).some(row => row.event.input.kind === "execution-contract-decided"), false);
  await assert.rejects(access(path.join(f.root, ".git")), { code: "ENOENT" });
  for (const row of offer.generated.roles.flatMap(role => role.documents)) await assert.rejects(access(path.join(f.root, row.path)), { code: "ENOENT" });
  assert.equal([...handle.cards.values()].some(row => row.request.cardKind === "workflow-start"), false);
  assert.equal(businessDb(f, db => db.prepare("SELECT id FROM instance").all()).length, 1);
  assert.deepEqual(businessDb(f, db => db.prepare("SELECT * FROM workflow_start_proposal").all()), []);
  const roles = await handle.desktop.listProject(project);
  assert.equal(roles.governanceRoleProfile, "execution-contract/v1");
  assert.deepEqual(roles.roles.map(role => role.roleId).sort(), ["chief", "convener", "verifier"]);
  for (const id of ["product", "rapporteur", "nominator", "liaison"]) {
    assert.equal((await handle.desktop.openSession({ ...project, roleId: id, runtime: "pi" })).ok, false);
  }
  assert.equal((await handle.respond(firstCard.id, EXECUTION_CONTRACT_OPTIONS[0], () => false)).ok, false);
  const oldSidecar = await daprdListener(f);
  assert.ok(oldSidecar);
  await handle.close();
  handle = await open();
  const afterRestartCard = await chooseCard();
  const newSidecar = await daprdListener(f);
  assert.ok(newSidecar && newSidecar.pid !== oldSidecar.pid);
  assert.equal(afterRestartCard.id, firstCard.id);
  assert.deepEqual((await current())?.executionContract?.review, offer);
  assert.deepEqual((await facts()).filter(row => row.event.input.kind === "execution-contract-submitted"), draft);
  const approvals = await Promise.all([handle.respond(afterRestartCard.id, EXECUTION_CONTRACT_OPTIONS[0], matchWindow),
    handle.respond(afterRestartCard.id, EXECUTION_CONTRACT_OPTIONS[0], matchWindow)]);
  assert.ok(approvals.some(result => result.ok), JSON.stringify(approvals));
  const baseline = await until("the signed contract makes the role documents and establishes native Git baseline", async () => {
    const view = await checkWorkflow();
    if (view?.executionContract?.state === "ready" && view.baseline && view.action === "independent-standard") return view;
  }, model.errors);
  assert.deepEqual(baseline.executionContract?.review, offer);
  const checks = await facts();
  const decisions = checks.filter(row => row.event.input.kind === "execution-contract-decided");
  assert.equal(decisions.length, 1);
  assert.ok(decisions[0]?.receipt.state === "consumed" && decisions[0]?.event.input.kind === "execution-contract-decided");
  assert.deepEqual(decisions[0].event.input.provenance, { source: "customer" });
  assert.equal(decisions[0].event.input.digest, offer.digest);
  assert.equal(decisions[0].event.input.decision, "approve");
  for (const kind of ["execution-contract-roles-prepared", "execution-contract-baseline-verified"]) {
    const matching = checks.filter(row => row.event.input.kind === kind);
    assert.equal(matching.length, 1);
    assert.equal(matching[0]?.receipt.state, "consumed");
  }
  assert.deepEqual(baseline.executionContract?.preparedRoles?.map(role => role.roleId).sort(), trwContract.roles.map(role => role.id).sort());
  for (const role of offer.generated.roles) {
    assert.deepEqual(role.documents.map(doc => path.basename(doc.path)).sort(), ["boundary.md", "boundary.yaml", "role-card.md"]);
    for (const doc of role.documents) assert.equal(trwSha256(await readFile(path.join(f.root, doc.path))), doc.sha256);
  }
  assert.equal(git(f.root, "rev-parse", "HEAD"), baseline.baseline!.oid);
  assert.equal(git(f.root, "symbolic-ref", "--short", "HEAD"), baseline.baseline!.branch);
  assert.equal(git(f.root, "rev-list", "--count", "--all"), "1");
  assert.equal(plannerTurns.length, expectedPlannerTurns);
  assert.equal((await handle.respond(afterRestartCard.id, EXECUTION_CONTRACT_OPTIONS[2], matchWindow)).ok, false);
  log("trw-native-signed-contract-role-files-and-git-baseline", { selected, instanceId, requirement: projection.requirement, plannerTurns,
    verifierTurns, card: afterRestartCard.id, decisions, generated: offer.generated, facts: checks, baseline: baseline.baseline, pids: [oldSidecar.pid, newSidecar.pid] });
  if (!trwFull) return;

  releaseStandard.resolve();
  const overlapping = await until("both original Worker role turns are concurrently held at the real starting boundary", async () => {
    await checkWorkflow();
    if (workerStarts.size === trwWorkers.length) return [...workerStarts.values()];
  }, model.errors);
  const originalOid = baseline.baseline!.oid;
  assert.deepEqual([...workerStarts.keys()].sort(), trwWorkers.map(worker => worker.roleId).sort());
  assert.equal(new Set(overlapping.map(row => row.turnId)).size, 2);
  assert.equal(new Set(overlapping.map(row => row.scope.worktreeRoot)).size, 2);
  assert.equal(new Set(overlapping.map(row => row.scope.indexPath)).size, 2);
  assert.equal(new Set(overlapping.map(row => row.scope.branch)).size, 2);
  assert.equal(new Set(overlapping.map(row => row.scope.commonDir)).size, 1);
  assert.equal(new Set(overlapping.map(row => row.scope.parentTaskId)).size, 1);
  assert.equal(git(f.root, "rev-parse", "HEAD"), originalOid);
  for (const worker of trwWorkers) await assert.rejects(access(path.join(f.root, worker.file)), { code: "ENOENT" });
  assert.equal(workerResults.size, 0);
  const workerSidecar = await daprdListener(f);
  assert.ok(workerSidecar);
  process.kill(workerSidecar.pid, "SIGKILL");
  handle.durable.activate();
  const resumed = await until("a new actual Dapr sidecar restores both physical bindings during existing Worker turns", async () => {
    const sidecar = await daprdListener(f);
    if (!sidecar || sidecar.pid === workerSidecar.pid) return;
    const view = await current();
    if (view?.engine === "healthy" && view.action === "operations-implementation") return { sidecar, view };
  }, model.errors);
  assert.deepEqual(resumed.view.ref, before.ref);
  for (const { scope } of overlapping) assert.deepEqual(resumed.view.pendingTasks?.find(task => task.taskId === scope.taskId)?.contractWorktree, scope);
  assert.equal(workerResults.size, 0);
  log("trw-native-worker-dispatch-overlap-and-native-sidecar-restart", { overlapping, workerSidecar, resumedSidecar: resumed.sidecar });
  releaseWorkers.resolve();

  const release = await until("the real independent audit and archive reach the customer release card", async () => {
    await checkWorkflow();
    return [...handle.cards.values()].find(item => item.request.cardKind === "merge-main");
  }, model.errors, 120_000);
  const publishing = await current();
  assert.equal(publishing?.action, "customer-publish");
  assert.equal(publishing.evidenceAudit?.state, "audited");
  assert.ok(operationsReported && verifierTurns.length === 2);
  const results = [...workerResults.values()];
  assert.equal(results.length, 2);
  assert.equal(new Set(results.map(row => row.oid)).size, 2);
  assert.ok(Math.max(...overlapping.map(row => row.started)) < Math.min(...results.map(row => row.ended)));
  assert.equal(shellApprovals.length, trwNodeCheck ? 2 : 0);
  const releaseFacts = await facts();
  const integrated = releaseFacts.filter(row => row.event.input.kind === "execution-contract-integrated");
  assert.equal(integrated.length, 1);
  assert.ok(integrated[0]?.receipt.state === "consumed" && integrated[0].event.input.kind === "execution-contract-integrated");
  const proof = integrated[0].event.input.proof;
  const candidate = git(f.root, "rev-parse", "HEAD");
  assert.equal(proof.candidateOid, candidate);
  assert.equal(proof.baseOid, originalOid);
  assert.equal(proof.branch, baseline.baseline!.branch);
  assert.deepEqual(proof.commits.map(row => row.commitOid).sort(), results.map(row => row.oid).sort());
  assert.deepEqual(proof.changedPaths.slice().sort(), trwWorkers.map(worker => worker.file).sort());
  assert.deepEqual(git(f.root, "diff", "--name-only", originalOid, candidate).split("\n").sort(), trwWorkers.map(worker => worker.file).sort());
  const evidence = releaseFacts.filter(row => row.event.input.kind === "execution-contract-evidence-recorded");
  assert.equal(evidence.length, 1);
  assert.ok(evidence[0]?.receipt.state === "consumed" && evidence[0].event.input.kind === "execution-contract-evidence-recorded");
  assert.equal(evidence[0].event.input.basis.candidateOid, candidate);
  assert.deepEqual(evidence[0].event.input.records.map(row => row.artifact?.path).sort(), trwWorkers.map(worker => worker.file).sort());
  for (const row of evidence[0].event.input.records) {
    assert.ok(row.artifact);
    assert.equal(row.artifact.sha256, trwSha256(await readFile(path.join(f.root, row.artifact.path))));
  }
  assert.equal(git(f.root, "rev-parse", "main"), originalOid);
  assert.equal((await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0]!, () => false)).ok, false);
  assert.equal((await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0]!, matchWindow)).ok, true);
  const delivered = await until("the approved actual merge produces an unacknowledged delivery", async () => {
    const view = unwrap(await handle.desktop.getDurableWorkflowProjection({ ...project, instanceId })).instance;
    if (view?.status === "delivered" && view.delivery?.state === "pending") return view.delivery;
  }, model.errors);
  const deliveryInput = { ...project, instanceId, deliveryId: delivered.id };
  const beforeDeliveryRestart = unwrap(await handle.desktop.readDurableWorkflowDelivery(deliveryInput));
  assert.equal(git(f.root, "rev-parse", "main"), beforeDeliveryRestart.delivery.mergeOid);
  assert.equal(git(f.root, "merge-base", beforeDeliveryRestart.delivery.mergeOid, candidate), candidate);
  await handle.close();
  handle = await open();
  const viewing = unwrap(await handle.desktop.readDurableWorkflowDelivery(deliveryInput));
  assert.deepEqual(viewing.delivery, beforeDeliveryRestart.delivery);
  assert.ok(viewing.delivery.acceptanceArchive);
  const archive = await readFile(path.join(f.root, viewing.delivery.acceptanceArchive.path));
  assert.equal(trwSha256(archive), viewing.delivery.acceptanceArchive.sha256);
  const acknowledged = unwrap(await handle.desktop.acknowledgeDurableWorkflowDelivery({ ...deliveryInput, viewToken: viewing.viewToken }));
  assert.equal(acknowledged.state, "delivered");
  assert.equal(businessDb(f, db => db.prepare("SELECT count(*) AS n FROM delivery_receipt WHERE delivery_id = ?").get(delivered.id)?.n), 1);
  assert.equal(plannerTurns.length, expectedPlannerTurns);
  assert.deepEqual([...new Set(observedRoles)].sort(), ["chief", "convener", "verifier", ...trwWorkers.map(worker => worker.roleId)].sort());
  log("trw-native-independent-audit-approved-main-merge-and-durable-reopened-delivery-ack", { results, proof, evidence, candidate,
    shellApprovals, observedRoles, delivery: viewing.delivery, acknowledged });
});

async function assertLegacyFirstStagesDenied(turn: import("./fixture.ts").ModelTurn) {
  if (!turn.toolNames.includes("dispatch_task")) {
    assert.equal(turn.toolNames.includes("redispatch_task"), false);
    return;
  }
  for (const [workflowPath, stage] of [["A", "A1"], ["B", "B1"]]) {
    const legacy = await turn.call("dispatch_task", { roleId: "convener", task: `Attempt the old ${stage} shortcut`,
      flowId: "w5-old-shortcut", workflowId: "forged-workflow-id", workflowPath, stage, taskKind: "stage-request",
      workflowAction: "advance", sideEffect: "read-only" });
    assert.equal(legacy.ok, false);
    assert.match(legacy.message ?? "", /workflow-start-confirmation-required|workflow-dispatch-owned/);
  }
}

test("ordinary Chief proposes preset A, and a trusted customer starts it only after the live turn settles", native, async t => {
  const f = await emptyFixture();
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const requirement = "Create an isolated local example with a new governed implementation";
  const releaseParent = Promise.withResolvers<void>();
  const releaseProduct = Promise.withResolvers<void>();
  const releaseNextProduct = Promise.withResolvers<void>();
  const productTurns: string[] = [];
  let instanceId: string | undefined;
  let chiefAck: string | undefined;
  let choice: { definitionId: string; source: "preset"; expectedDigest: string; reason: string };
  const model = modelFixture(async turn => {
    if (turn.roleId === "chief" && turn.text === requirement) {
      assert.ok(turn.turnId);
      chiefAck = turn.turnId;
      const catalog = await turn.call("project_state", { definitionId: "path-a" });
      assert.equal(catalog.ok, true, catalog.message);
      assert.ok(catalog.message?.includes(`preset | id=path-a | v4 | ${choice.expectedDigest}`), catalog.message);
      const receipt = await turn.call("request_workflow_start", choice);
      assert.equal(receipt.ok, true, receipt.message);
      const duplicate = await turn.call("request_workflow_start", choice);
      assert.deepEqual(duplicate, receipt);
      const conflict = await turn.call("request_workflow_start", { ...choice, reason: "An inconsistent proposal for the same input" });
      assert.equal(conflict.ok, false, conflict.message);
      log("live-chief-input-and-proposal", { ackTurn: turn.turnId, catalog, receipt, conflict });
      await assertLegacyFirstStagesDenied(turn);
      await releaseParent.promise;
      await assertLegacyFirstStagesDenied(turn);
    } else if (turn.roleId === "product") {
      const taskId = /任务编号：#([0-9a-z-]+)\b/.exec(turn.text)?.[1];
      assert.ok(taskId, turn.text);
      const task = (await readTaskState(f.root)).records.get(taskId)?.created;
      assert.ok(task, turn.text);
      if (task.stage === "A2") {
        await releaseNextProduct.promise;
        return;
      }
      assert.equal(task.stage, "A1");
      assert.equal(task.to, "product");
      assert.equal(task.sideEffect, "read-only");
      assert.ok(turn.text.includes(requirement), turn.text);
      assert.ok(task.flowId && turn.text.includes(task.flowId), turn.text);
      const illegal = await turn.call("write_file", { path: `docs/product/${task.flowId}-outside-a1.md`, content: "Not authorized by A1" });
      assert.equal(illegal.ok, false, illegal.message);
      productTurns.push(taskId);
      log("product-direct-a1-write-denied", { taskId, illegal });
      await releaseProduct.promise;
      if (turn.signal.aborted) return;
      await successful(turn, "submit_report", { status: "completed", summary: "The customer requirement is bounded. Product intake is ready for intent drafting." });
    }
  }, log);
  const handle = await app(f, model, log);
  t.after(() => { releaseParent.resolve(); releaseProduct.resolve(); releaseNextProduct.resolve(); return handle.close(); });
  const project = { projectRoot: f.root };
  const target = { ...project, roleId: "chief", runtime: "pi" as const };
  const definition = unwrap(await handle.desktop.validateDurableWorkflow({ ...project, definitionId: "path-a", source: "preset" }));
  assert.ok(definition.digest);
  assert.equal(definition.version, 4);
  choice = { definitionId: "path-a", source: "preset", expectedDigest: definition.digest, reason: "A new project needs full product governance" };
  const blocked = await handle.desktop.startDurableWorkflow({ ...project, ...choice, enabled: true, requestId: "w5-bypass", summary: requirement });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, "workflow-start-confirmation-required");
  const opened = await handle.desktop.openSession(target);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sent = handle.desktop.sendSession({ text: requirement, target, metadata: { clientMessageId: "display-only" } }, matchWindow);
  const card = await until("the exclusive workflow-start card", async () => [...handle.cards.values()]
    .find(item => item.request.cardKind === "workflow-start"), model.errors);
  assert.equal(card.request.application, true);
  assert.equal(card.request.sourceRoleId, "application");
  for (const field of [requirement, choice.reason, definition.name, "preset", "path-a", definition.digest]) {
    assert.ok(field && card.request.preview?.includes(field), JSON.stringify(card.request));
  }
  assert.deepEqual(card.request.kind === "choice" ? card.request.options.map(item => item.id) : [], [approve, reject]);
  const proposals = async () => unwrap(await handle.desktop.listWorkflowStartProposals(project));
  const [pending] = await proposals();
  assert.equal(pending.state, "pending");
  assert.equal(pending.requirement.text, requirement);
  assert.equal(pending.definition.digest, definition.digest);
  assert.equal(pending.requestId, card.id);
  const raw = businessDb(f, db => ({
    proposals: db.prepare("SELECT * FROM workflow_start_proposal").all(),
    jobs: db.prepare("SELECT * FROM workflow_start_job").all(),
    instances: db.prepare("SELECT id FROM instance").all(),
  }));
  assert.equal(raw.proposals.length, 1);
  const stored = JSON.parse(String(raw.proposals[0].data)).proposal;
  assert.equal(stored.requirement.turnId, chiefAck);
  assert.equal(stored.requirement.text, requirement);
  assert.notEqual(stored.requirement.inputId, "display-only");
  assert.deepEqual(raw.jobs, []);
  assert.deepEqual(raw.instances, []);
  assert.equal(unwrap(await handle.desktop.getDurableWorkflowProjection(project)).controlPlane.state, "stopped");
  assert.equal(await (await handle.durable.store()).owner(f.root), undefined);
  assert.equal((await readTaskState(f.root)).records.size, 0);
  await assert.rejects(access(path.join(f.root, ".git")), { code: "ENOENT" });
  assert.equal((await handle.respond(card.id, approve)).ok, false);
  assert.equal((await handle.respond(card.id, approve, () => false)).ok, false);
  assert.equal((await handle.respond(card.id, approve, matchWindow)).ok, true);
  const accepted = await until("approved durable job awaiting the parent role turn", async () => {
    const [row] = await proposals();
    if (row?.state === "approved" && row.startup?.code === "workflow-existing-turn") return row;
  }, model.errors);
  assert.equal(accepted.activationId, pending.activationId);
  assert.deepEqual(businessDb(f, db => db.prepare("SELECT id FROM instance").all()), []);
  assert.equal(businessDb(f, db => db.prepare("SELECT * FROM workflow_start_job").all()).length, 1);
  assert.equal((await handle.respond(card.id, reject, matchWindow)).ok, false);
  log("approved-before-instance", { pending, raw, accepted });
  releaseParent.resolve();
  assert.equal((await sent).ok, true);
  const started = await until("the approved graph instance", async () => {
    const [row] = await proposals();
    if (row?.instanceId) {
      instanceId = row.instanceId;
      return row;
    }
  }, model.errors);
  const taskId = await until("the actual product role receives its direct A1 task", async () => productTurns[0], model.errors);
  const inFlight = (await readTaskState(f.root)).events;
  const a1Tasks = inFlight.filter(event => event.kind === "task.created" && event.workflowId === instanceId && event.stage === "A1");
  assert.equal(a1Tasks.length, 1);
  const [first] = a1Tasks;
  assert.equal(first.kind, "task.created");
  assert.equal(first.taskId, taskId);
  assert.equal(first.to, "product");
  assert.match(first.flowId ?? "", /^intake-[a-f0-9]{24}$/);
  assert.equal(inFlight.some(event => event.kind === "task.created" && event.workflowId === instanceId && event.stage === "A2"), false);
  const projection = unwrap(await handle.desktop.getDurableWorkflowProjection({ ...project, instanceId }));
  assert.equal(projection.instance?.definitionDigest, definition.digest);
  assert.equal(projection.instance?.action, "product-prepare-direct");
  assert.equal(projection.instance?.flowId, first.flowId);
  assert.equal(projection.controlPlane.state, "ready");
  assert.ok(instanceId);
  const beforeReport = sqliteSnapshot(f, instanceId);
  assert.equal(businessDb(f, db => db.prepare("SELECT id FROM instance").all()).length, 1);
  await assert.rejects(access(path.join(f.root, ".git")), { code: "ENOENT" });
  await assert.rejects(access(path.join(f.root, `docs/product/${first.flowId}-outside-a1.md`)), { code: "ENOENT" });
  releaseProduct.resolve();
  const advanced = await until("the saved A1 report advances the same instance to A2", async () => {
    const view = unwrap(await handle.desktop.getDurableWorkflowProjection({ ...project, instanceId })).instance;
    if (view?.action === "author-intent-direct") return view;
  }, model.errors);
  assert.equal(advanced.flowId, first.flowId);
  assert.deepEqual(productTurns, [taskId]);
  log("real-first-action-after-customer-approval", { started, first, projection, beforeReport, advanced, afterReport: sqliteSnapshot(f, instanceId) });
});

for (const scope of ["bundled-b", "imported"] as const) test(`ordinary Chief confirms ${scope} and reaches its real B1 role dispatch`, native, async t => {
  const f = await fixture({ installLegacyPathB: false });
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const project = { projectRoot: f.root };
  let handle: Awaited<ReturnType<typeof app>>;
  const model = modelFixture(async turn => {
    if (turn.roleId !== "chief") return;
    const view = unwrap(await handle.desktop.getDurableWorkflowProjection(project));
    assert.equal(view.instance?.action, "observe-existing");
    await successful(turn, "dispatch_task", { roleId: "convener", task: "Review the existing threshold",
      flowId: "w5-chief-b", workflowId: view.instance.instanceId, taskKind: "stage-request", workflowPath: "B", stage: "B1",
      workflowAction: "advance", sideEffect: "read-only", requestedEvidence: [trackedFile], reason: "Confirm the existing tracked threshold before proposing a scoped correction" });
  }, log);
  const definitionPath = fileURLToPath(new URL("./fixtures/external-existing-change.yaml", import.meta.url));
  handle = await app(f, model, log, { pickWorkflowDefinition: async () => definitionPath });
  t.after(() => handle.close());
  const selected = scope === "bundled-b" ? unwrap(await handle.desktop.validateDurableWorkflow({ ...project, definitionId: "path-b", source: "preset" }))
    : unwrap(await handle.desktop.importDurableWorkflow(project));
  assert.ok(selected.id && selected.digest && selected.source);
  const result = unwrap(await handle.startViaChief({ ...project, definitionId: selected.id, source: selected.source, expectedDigest: selected.digest,
    summary: "Inspect the existing tracked threshold for a possible correction" }));
  assert.equal(result.instance?.definitionId, selected.id);
  assert.equal(result.instance?.definitionSource, selected.source);
  assert.equal(result.instance?.definitionDigest, selected.digest);
  const first = await until("first actual B1 operations task is created", async () => (await readTaskState(f.root)).events.find(event =>
    event.kind === "task.created" && event.workflowId === result.instance?.instanceId && event.stage === "B1"), model.errors);
  assert.equal(git(f.root, "rev-parse", "main"), f.baselineOid);
  log("chosen-definition-first-native-b1", { scope, selected, result, first });
});

test("untrusted ordinary frame and old A1/B1 routes cannot authorize startup", native, async t => {
  const f = await fixture({ installLegacyPathB: false });
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  let digest: string;
  let checked = false;
  const session = { projectRoot: f.root, roleId: "chief", runtime: "pi" as const };
  const model = modelFixture(async turn => {
    assert.equal(turn.roleId, "chief");
    assert.equal((await turn.call("project_state", { definitionId: "path-b" })).ok, true);
    const noGrant = await turn.call("request_workflow_start", { definitionId: "path-b", source: "preset", expectedDigest: digest, reason: "No trusted frame grant" });
    assert.equal(noGrant.ok, false);
    assert.match(noGrant.message ?? "", /workflow-start-input-unverified/);
    await assertLegacyFirstStagesDenied(turn);
    const fakeCard = await turn.call("request_choice", { title: "Fake startup", cardKind: "workflow-start", options: [{ id: approve, label: "Approve" }, { id: reject, label: "Reject" }] });
    assert.equal(fakeCard.ok, false);
    checked = true;
  }, log);
  const handle = await app(f, model, log);
  t.after(() => handle.close());
  const project = { projectRoot: f.root };
  digest = unwrap(await handle.desktop.validateDurableWorkflow({ ...project, definitionId: "path-b", source: "preset" })).digest!;
  assert.equal((await handle.desktop.openSession(session)).ok, true);
  assert.equal((await handle.desktop.sendSession({ text: "Wrong role must be denied", target: { ...session, roleId: "worker" } }, matchWindow)).ok, false);
  assert.equal((await handle.desktop.sendSession({ text: "No trusted callback", target: session,
    metadata: { clientMessageId: "pretend-trusted-customer" } })).ok, true);
  await until("real unauthorized tool calls are denied", async () => checked ? true : undefined, model.errors);
  assert.deepEqual(unwrap(await handle.desktop.listWorkflowStartProposals(project)), []);
  assert.equal(unwrap(await handle.desktop.getDurableWorkflowProjection(project)).instance, undefined);
  assert.equal((await readTaskState(f.root)).records.size, 0);
  assert.equal((await readWorkflowLedger(f.root)).events.some(event => event.kind === "workflow.started"), false);
  assert.equal(git(f.root, "rev-parse", "HEAD"), f.baselineOid);
  assert.equal(handle.cards.size, 0);
});

test("queued ordinary Chief input keeps its frame grant and can read one definition from a long catalog", native, async t => {
  const f = await emptyFixture();
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const project = { projectRoot: f.root };
  const target = { ...project, roleId: "chief", runtime: "pi" as const };
  const first = "Read the available workflow definitions";
  const queued = "Create a governed local example from the selected preset";
  const release = Promise.withResolvers<void>();
  let catalogChecked = false;
  let deferredTurn: string | undefined;
  let digest: string;
  const yaml = await readFile(new URL("../../../docs/workflows/path-a.yaml", import.meta.url), "utf8");
  for (let index = 1; index <= 30; index++) {
    const id = `catalog-example-${String(index).padStart(2, "0")}`;
    await write(f.root, `docs/workflows/${id}.yaml`, yaml.replace("id: path-a", `id: ${id}`));
  }
  const model = modelFixture(async turn => {
    assert.equal(turn.roleId, "chief");
    if (turn.text.endsWith(first)) {
      const result = await turn.call("project_state", {});
      assert.equal(result.ok, true);
      assert.match(result.message ?? "", /More definitions exist/);
      assert.ok(Buffer.byteLength(result.message ?? "", "utf8") < 3000);
      catalogChecked = true;
      await release.promise;
      return;
    }
    assert.ok(turn.text.endsWith(queued), turn.text);
    deferredTurn = turn.turnId;
    const exact = await turn.call("project_state", { definitionId: "path-a" });
    assert.equal(exact.ok, true);
    assert.ok(exact.message?.includes(digest));
    assert.ok(!exact.message?.includes("More definitions exist"));
    await successful(turn, "request_workflow_start", { definitionId: "path-a", source: "preset", expectedDigest: digest, reason: "Full governance for the queued new request" });
  }, log);
  const handle = await app(f, model, log);
  t.after(() => { release.resolve(); return handle.close(); });
  digest = unwrap(await handle.desktop.validateDurableWorkflow({ ...project, definitionId: "path-a", source: "preset" })).digest!;
  assert.equal((await handle.desktop.openSession(target)).ok, true);
  const read = handle.desktop.sendSession({ text: first, target }, matchWindow);
  await until("long catalog read completes without a startup", async () => catalogChecked ? true : undefined, model.errors);
  assert.deepEqual(unwrap(await handle.desktop.listWorkflowStartProposals(project)), []);
  assert.equal(unwrap(await handle.desktop.getDurableWorkflowProjection(project)).controlPlane.state, "stopped");
  const sent = await handle.desktop.sendSession({ text: queued, target, metadata: { clientMessageId: "queued-display-id" } }, matchWindow);
  assert.ok(sent.ok && sent.queued, JSON.stringify(sent));
  assert.equal(deferredTurn, undefined);
  release.resolve();
  assert.equal((await read).ok, true);
  const [proposal] = await until("queued authenticated message produces the exclusive card", async () => {
    const proposals = unwrap(await handle.desktop.listWorkflowStartProposals(project));
    if (proposals.some(row => handle.cards.has(row.requestId))) return proposals;
  }, model.errors);
  assert.equal(proposal.requirement.text, queued);
  const row = businessDb(f, db => db.prepare("SELECT * FROM workflow_start_proposal").get());
  assert.equal(JSON.parse(String(row?.data)).proposal.requirement.turnId, deferredTurn);
  assert.notEqual(row?.input_id, "queued-display-id");
  assert.equal((await readTaskState(f.root)).records.size, 0);
  log("queued-chief-original-input-proven", { sent, deferredTurn, proposal, storedInputId: row?.input_id });
});

for (const drift of ["rewrite", "delete", "same-bytes-override"] as const) test(`pending customer card loses authority on ${drift}`, native, async t => {
  const f = await emptyFixture();
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const model = modelFixture(async turn => assert.fail(`unexpected model turn: ${turn.text}`), log);
  const handle = await app(f, model, log);
  t.after(() => handle.close());
  const project = { projectRoot: f.root };
  const local = "docs/workflows/path-a.yaml";
  const source = drift === "same-bytes-override" ? "preset" : "project";
  if (source === "project") unwrap(await handle.desktop.copyDurableWorkflowPreset({ ...project, definitionId: "path-a" }));
  const pending = unwrap(await handle.proposeViaChief({ ...project, definitionId: "path-a", source, summary: "Create a new example based on this exact definition" }));
  await until("the original pending card", async () => handle.cards.get(pending.requestId), model.errors);
  if (drift === "rewrite") {
    const content = await readFile(path.join(f.root, local), "utf8");
    await write(f.root, local, content.replace(/name: .+/, "name: Changed name, same version"));
  } else if (drift === "delete") {
    await unlink(path.join(f.root, local));
  } else {
    const copied = unwrap(await handle.desktop.copyDurableWorkflowPreset({ ...project, definitionId: "path-a" }));
    assert.equal(copied.digest, pending.definition.digest);
    assert.notEqual(copied.source, pending.definition.source);
  }
  const response = await handle.respond(pending.requestId, approve, matchWindow);
  assert.equal(response.ok, false);
  const stale = await until("saved proposal becomes stale", async () => {
    const [row] = unwrap(await handle.desktop.listWorkflowStartProposals(project));
    if (row?.state === "stale") return row;
  }, model.errors);
  assert.equal(stale.activationId, pending.activationId);
  assert.equal(stale.decision, undefined);
  assert.equal(unwrap(await handle.desktop.getDurableWorkflowProjection(project)).instance, undefined);
  assert.equal(businessDb(f, db => db.prepare("SELECT * FROM workflow_start_job").all()).length, 0);
  assert.equal((await readTaskState(f.root)).records.size, 0);
  await assert.rejects(access(path.join(f.root, ".git")), { code: "ENOENT" });
  log("pending-card-drift-refused", { drift, pending, response, stale });
});

test("a pending card survives controller reopen and simulated next day through one rejection", native, async t => {
  const f = await emptyFixture();
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const afterRejection = "Try the old start shortcut after the customer declined";
  let oldRoutesChecked = false;
  const model = modelFixture(async turn => {
    assert.ok(turn.text.endsWith(afterRejection), `unexpected model turn: ${turn.text}`);
    await assertLegacyFirstStagesDenied(turn);
    oldRoutesChecked = true;
  }, log);
  let handle = await app(f, model, log);
  t.after(() => handle.close());
  const project = { projectRoot: f.root };
  const input = { ...project, definitionId: "path-a", source: "preset" as const, summary: "Build one local example and wait for my decision" };
  const pending = unwrap(await handle.proposeViaChief(input));
  const original = await until("original pending card", async () => handle.cards.get(pending.requestId), model.errors);
  const oldWindow = handle;
  await handle.close();
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(pending.createdAt) + 25 * 60 * 60 * 1000 });
  try {
    handle = await app(f, model, log);
    const reopened = await until("original pending card after simulated next day", async () => handle.cards.get(pending.requestId), model.errors);
    assert.equal(reopened.id, original.id);
    assert.deepEqual(reopened.request, original.request);
    assert.equal((await oldWindow.respond(original.id, approve, matchWindow)).ok, false);
    assert.equal((await handle.respond(reopened.id, reject, matchWindow)).ok, true);
    assert.equal((await handle.respond(reopened.id, approve, matchWindow)).ok, false);
    const target = { ...project, roleId: "chief", runtime: "pi" as const };
    assert.equal((await handle.desktop.openSession(target)).ok, true);
    assert.equal((await handle.desktop.sendSession({ text: afterRejection, target }, matchWindow)).ok, true);
    assert.equal(oldRoutesChecked, true);
    const repeated = unwrap(await handle.proposeViaChief(input));
    assert.notEqual(repeated.activationId, pending.activationId);
    const rows = businessDb(f, db => db.prepare("SELECT input_id, state FROM workflow_start_proposal ORDER BY rowid").all());
    assert.deepEqual(rows.map(row => row.state), ["rejected", "pending"]);
    assert.notEqual(rows[0].input_id, rows[1].input_id);
    assert.equal(unwrap(await handle.desktop.getDurableWorkflowProjection(project)).instance, undefined);
    assert.equal((await readTaskState(f.root)).records.size, 0);
    assert.equal((await readWorkflowLedger(f.root)).events.some(event => event.kind === "workflow.started"), false);
    log("next-day-pending-and-distinct-new-input", { pending, repeated, rows, simulatedTime: new Date().toISOString() });
  } finally {
    t.mock.timers.reset();
  }
});

test("actual project switch expires the old window card and allows only the reselected project's decision", native, async t => {
  const f = await emptyFixture();
  const other = await emptyFixture();
  const project = { projectRoot: f.root };
  const otherProject = { projectRoot: other.root };
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  let root = f.root;
  const model = modelFixture(async turn => assert.fail(`unexpected model turn: ${turn.text}`), log);
  const handle = await app(f, model, log, { chooseProjectRoot: async () => root });
  t.after(() => handle.close());
  const proposal = unwrap(await handle.proposeViaChief({ ...project, definitionId: "path-a", source: "preset", summary: "Keep this new project decision private to its native selection" }));
  const card = await until("original project card", async () => handle.cards.get(proposal.requestId), model.errors);
  root = other.root;
  assert.equal(await handle.desktop.pickProject(), root);
  await handle.desktop.listProject(otherProject);
  assert.deepEqual(unwrap(await handle.desktop.listWorkflowStartProposals(otherProject)), []);
  const old = await handle.respond(card.id, approve, matchWindow);
  assert.equal(old.ok, false);
  root = f.root;
  assert.equal(await handle.desktop.pickProject(), root);
  await handle.desktop.listProject(project);
  const same = await until("same original card reappears in reselected project", async () => handle.cards.get(proposal.requestId), model.errors);
  assert.equal(same.id, card.id);
  assert.deepEqual(same.request, card.request);
  const request = { ...project, activationId: proposal.activationId, requestId: same.id };
  assert.equal((await handle.desktop.revokeWorkflowStartProposal(request, () => false)).ok, false);
  const revoked = unwrap(await handle.desktop.revokeWorkflowStartProposal(request, matchWindow));
  assert.equal(revoked.state, "revoked");
  assert.equal((await handle.respond(card.id, approve, () => false)).ok, false);
  assert.equal(businessDb(f, db => db.prepare("SELECT * FROM workflow_start_job").all()).length, 0);
  assert.equal((await readTaskState(f.root)).records.size, 0);
  log("project-switch-and-verified-revocation", { proposal, old, revoked });
});

test("a persisted approval resumes once after deleting its project YAML and reopening the controller", native, async t => {
  const f = await emptyFixture();
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const releaseParent = Promise.withResolvers<void>();
  const project = { projectRoot: f.root };
  const target = { ...project, roleId: "chief", runtime: "pi" as const };
  const requirement = "Create a governed local example using this exact saved project definition";
  let choice: { definitionId: string; expectedDigest: string; source: "project"; reason: string };
  const model = modelFixture(async turn => {
    if (turn.text !== requirement) return;
    await successful(turn, "project_state", { definitionId: "path-a" });
    await successful(turn, "request_workflow_start", choice);
    await releaseParent.promise;
  }, log);
  let handle = await app(f, model, log);
  t.after(() => { releaseParent.resolve(); return handle.close(); });
  const copied = unwrap(await handle.desktop.copyDurableWorkflowPreset({ ...project, definitionId: "path-a" }));
  assert.ok(copied.digest);
  choice = { definitionId: "path-a", expectedDigest: copied.digest, source: "project", reason: "The project-selected definition is the current new-product flow" };
  assert.equal((await handle.desktop.openSession(target)).ok, true);
  const sent = handle.desktop.sendSession({ text: requirement, target }, matchWindow);
  const original = await until("pending persisted project workflow card", async () => [...handle.cards.values()].find(item => item.request.cardKind === "workflow-start"), model.errors);
  assert.equal((await handle.respond(original.id, approve, matchWindow)).ok, true);
  const before = businessDb(f, db => ({ proposal: db.prepare("SELECT activation_id, state FROM workflow_start_proposal").get(),
    job: db.prepare("SELECT startup_key FROM workflow_start_job").get(), instances: db.prepare("SELECT id FROM instance").all() }));
  assert.equal(before.proposal?.state, "approved");
  assert.ok(before.job?.startup_key);
  assert.deepEqual(before.instances, []);
  await unlink(path.join(f.root, "docs/workflows/path-a.yaml"));
  handle.desktop.disposeProjectDocuments();
  releaseParent.resolve();
  assert.equal((await sent).ok, true);
  await handle.close();
  assert.deepEqual(businessDb(f, db => db.prepare("SELECT id FROM instance").all()), []);
  handle = await app(f, model, log);
  const started = await until("the same approved job starts only after reopen", async () => {
    const [row] = unwrap(await handle.desktop.listWorkflowStartProposals(project));
    if (row?.instanceId && row.startup?.state === "scheduled") return row;
  }, model.errors);
  assert.equal(started.activationId, before.proposal?.activation_id);
  assert.equal(started.definition.source, "project");
  assert.equal(started.definition.digest, copied.digest);
  assert.equal(started.requestId, original.id);
  const view = unwrap(await handle.desktop.getDurableWorkflowProjection({ ...project, instanceId: started.instanceId }));
  assert.equal(view.instance?.definitionDigest, copied.digest);
  assert.equal(view.instance?.definitionSource, "project");
  const after = businessDb(f, db => ({ jobs: db.prepare("SELECT startup_key FROM workflow_start_job").all(),
    instances: db.prepare("SELECT id,request_id FROM instance").all() }));
  assert.equal(after.jobs.length, 1);
  assert.deepEqual(after.instances.map(row => ({ ...row })), [{ id: started.instanceId, request_id: before.job.startup_key }]);
  log("approved-graph-resumed-after-deletion", { before, started, view, after });
});
