import { test } from "node:test";
import assert from "node:assert/strict";
import { link, mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CustomerInputOutcome, ExecutionContractWorkerRuntimeScope, GovernedToolsOptions, ImplementationSelfTestObservation, RuntimeProviderFactory, RuntimeProviderOptions, ToolDefinition, WriteGate } from "../../src/model/runtime.ts";
import type { DurableExecutionContract } from "../../src/model/durable-workflow.ts";
import { EXECUTION_CONTRACT_GOVERNANCE_PROFILE } from "../../src/model/role.ts";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { buildGovernedTools, createDemoRuntimeAdapter, inspectFileGateContext } from "../../src/provider/runtime/tools.ts";
import { allow, neutralProjectRoot, registerControlledDisplayProfile, role } from "./fixtures.ts";

function schemaWithoutDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(schemaWithoutDescriptions);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== "description")
    .map(([key, child]) => [key, schemaWithoutDescriptions(child)]));
}

function toolText(tool: ToolDefinition): string {
  return [tool.description, ...(tool.promptGuidelines ?? [])].join("\n");
}

const executionContract: DurableExecutionContract = {
  schemaVersion: 1,
  objectives: ["Add a convert command"],
  outOfScope: [],
  roles: [{ id: "cli-worker", duty: "Implement the CLI entry", writePaths: ["bin/convert.js"] }],
  workItems: [{ id: "cli-entry", roleId: "cli-worker", paths: ["bin/convert.js"], dependsOn: [] }],
  acceptance: [{ id: "AC-01", behavior: "Expose a convert command", stage: "A12b", capability: "module-inspection",
    evidence: ["file"], source: "candidate-file", paths: ["bin/convert.js"] }],
};

test("execution contract registration is confined to an assigned Planner in the active contract profile", () => {
  const submitExecutionContract: GovernedToolsOptions["submitExecutionContract"] = async () => assert.fail("must not submit");
  const options = {
    durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, roleId: "chief",
    currentTurnId: () => "planner", submitExecutionContract,
    customerInput: async () => ({ outcome: "declined" as const }),
    completeTeamPlan: async () => assert.fail("must not submit a team plan"),
    activateRoleDocumentsFixed: async () => assert.fail("must not activate roles"),
    requestWorkflowStart: async () => assert.fail("must not request workflow start"),
    reportHandback: async () => assert.fail("must not submit a generic report"),
  } satisfies GovernedToolsOptions;
  const toolNames = (overrides: Partial<GovernedToolsOptions> = {}) => buildGovernedTools(allow, { ...options, ...overrides }).map(tool => tool.name);
  assert.deepEqual(toolNames(), ["read_file", "list_dir", "submit_execution_contract"]);
  for (const invalid of [
    { executionContractProfile: undefined }, { durableFixedWorkflow: false }, { currentTurnId: undefined },
    { submitExecutionContract: undefined }, { roleId: "convener" }, { roleId: "verifier" }, { roleId: "worker" },
  ]) assert.equal(toolNames(invalid).includes("submit_execution_contract"), false);
  for (const retired of ["product", "rapporteur", "nominator", "su"]) assert.deepEqual(toolNames({ roleId: retired }), []);
  const convener = toolNames({ roleId: "convener" });
  assert.equal(convener.includes("complete_team_plan") || convener.includes("activate_role_documents"), false);
  assert.ok(convener.includes("submit_report"));
  assert.ok(toolNames({ executionContractProfile: undefined, roleId: "convener" }).includes("complete_team_plan"));
});

test("unassigned modern Planner can propose Path B through its bound host capability only", async () => {
  const name = "request_workflow_start";
  const args = { definitionId: "path-b", source: "preset", expectedDigest: "a".repeat(64), reason: "Change the existing project" } as const;
  const received: unknown[] = [];
  const idle = {
    durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, roleId: "chief",
    projectState: async () => ({ ok: true, text: "Current Path B preset" }),
    requestWorkflowStart: async request => {
      received.push(request);
      return { ok: true, value: { state: "pending", activationId: "host-preset-b", definitionDigest: args.expectedDigest } };
    },
    customerInput: async () => ({ outcome: "declined" }),
    dispatchTask: async () => assert.fail("idle Planner cannot dispatch"),
  } satisfies GovernedToolsOptions;
  const tools = (overrides: Partial<GovernedToolsOptions> = {}) =>
    buildGovernedTools(allow, { ...idle, ...overrides });
  const visible = tools();
  assert.deepEqual(new Set(visible.map(tool => tool.name)), new Set(["read_file", "list_dir", "project_state", name]));
  const result = await visible.find(tool => tool.name === name)!.handler({ name, args });
  assert.ok(result.ok);
  assert.match(result.message, /host-preset-b.*等待客户本人确认/);
  assert.deepEqual(received, [args]);
  for (const other of [
    { durableFixedWorkflow: false }, { roleId: "convener" }, { requestWorkflowStart: undefined },
    { currentTurnId: () => "planner-author", submitExecutionContract: async () => assert.fail("not invoked") },
  ]) assert.equal(tools(other).some(tool => tool.name === name), false);
});

test("execution contract submission keeps host validation fields and reports the actual fact state", async () => {
  const name = "submit_execution_contract";
  const problem = { ok: false as const, code: "execution-contract-permission", path: "roles[0].writePaths[0]", message: "Path exceeds the project scope" };
  const calls: unknown[] = [];
  let receipt: unknown = problem;
  let turnId: string | undefined = "planner";
  const tool = buildGovernedTools(allow, {
    durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, roleId: "chief", currentTurnId: () => turnId,
    submitExecutionContract: async input => {
      calls.push(input);
      return receipt as Awaited<ReturnType<NonNullable<GovernedToolsOptions["submitExecutionContract"]>>>;
    },
  }).find(tool => tool.name === name)!;
  const run = (args: Record<string, unknown>, signal?: AbortSignal) => tool.handler({ name, args, signal });
  assert.deepEqual(tool.inputSchema.required, ["contract"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties as object), ["contract"]);
  assert.doesNotMatch(JSON.stringify(tool.inputSchema), /\"(?:command|actorRoleId|generation|approval|projectRoot)\"\s*:/);
  for (const bad of [{}, { contract: [] }, { contract: executionContract, approval: true }, { contract: executionContract, taskId: "fake" }]) {
    assert.equal((await run(bad)).ok, false);
  }
  const args = { contract: executionContract };
  const controller = new AbortController();
  controller.abort();
  assert.equal((await run(args, controller.signal)).ok, false);
  turnId = undefined;
  assert.equal((await run(args)).ok, false);
  assert.equal(calls.length, 0);
  turnId = "planner";

  const failure = await run(args);
  assert.equal(failure.ok, false);
  assert.deepEqual(JSON.parse(failure.message.slice(name.length + 2)), problem);
  for (const state of ["pending", "consumed", "ignored"]) {
    const value = { key: "bound-fact", state, ...(state === "ignored" ? { reason: "stale source" } : {}) };
    receipt = { ok: true, value };
    const result = await run(args);
    assert.equal(result.ok, state !== "ignored");
    assert.deepEqual(JSON.parse(result.message.slice(name.length + 2)), value);
  }
  receipt = { ok: true, value: { key: "fabricated", state: "approved" } };
  assert.match((await run(args)).message, /回执不完整/);
  assert.deepEqual(calls, Array(5).fill(args));
});

test("Claude, Pi and Codex receive the same host-bound Planner submission instead of the old governance tools", async t => {
  const project = await neutralProjectRoot();
  t.after(project.cleanup);
  const name = "submit_execution_contract";
  const contractArgs = { contract: executionContract };
  for (const runtime of ["claude", "pi", "codex"] as const) {
    const captured: RuntimeProviderOptions[] = [];
    const submits: unknown[] = [];
    const factory: RuntimeProviderFactory = options => {
      registerControlledDisplayProfile(options);
      captured.push(options);
      return createDemoRuntimeAdapter(options, [{ name, args: contractArgs }]);
    };
    const session = await createRuntimeAdapter({ runtime, gate: allow, projectRoot: project.root, skillRoot: project.root,
      durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE,
      contextSections: ["bound Planner task"], providerFactories: { [runtime]: factory },
      submitExecutionContract: async (input, signal) => {
        assert.ok(signal && !signal.aborted);
        submits.push(input);
        return { ok: true, value: { key: "submitted-contract", state: "pending" } };
      },
    }).bindRole({ ...role("chief"), kind: "built-in-governance" });
    try {
      assert.deepEqual(captured[0]?.contextSections, ["bound Planner task"], runtime);
      assert.deepEqual(captured[0]?.tools.map(tool => tool.name), ["read_file", "list_dir", name], runtime);
      await session.prompt("Submit the bound contract");
      assert.deepEqual(submits, [contractArgs], runtime);
    } finally { await session.dispose(); }
  }
});

function taskWorktree(projectRoot: string, worktreeRoot: string, isCurrent: ExecutionContractWorkerRuntimeScope["isCurrent"]): ExecutionContractWorkerRuntimeScope {
  return { binding: { projectRoot, worktreeRoot, paths: ["approved/"], workflowId: "worker-flow", parentTaskId: "parent",
    taskId: "worker-task", workItemId: "worker-item", contractSha256: "a".repeat(64), baseOid: "b".repeat(40),
    commonDir: path.join(projectRoot, ".git"), indexPath: path.join(projectRoot, ".git", "worktrees", "worker-task", "index"),
    branch: "ans/worktrees/worker-task" }, isCurrent };
}

test("execution contract Worker reads its own worktree and writes only approved paths through physical file facts", async t => {
  const project = await neutralProjectRoot();
  const worktree = await neutralProjectRoot();
  const peer = await neutralProjectRoot();
  t.after(project.cleanup);
  t.after(worktree.cleanup);
  t.after(peer.cleanup);
  const root = await realpath(worktree.root);
  const projectRoot = await realpath(project.root);
  await mkdir(path.join(root, "approved"));
  await writeFile(path.join(root, "value.txt"), "worker value");
  await writeFile(path.join(projectRoot, "value.txt"), "logical value");
  await writeFile(path.join(peer.root, "value.txt"), "peer value");
  await link(path.join(peer.root, "value.txt"), path.join(root, "hardlink.txt"));
  let current = true;
  let invalidateClaim = false;
  const claims: string[] = [];
  const outcomes: string[] = [];
  const gate: WriteGate = (target, context) => {
    assert.ok(context?.stage && context.operation);
    const facts = inspectFileGateContext(context, target, context.operation, context.stage);
    assert.equal(facts?.projectRoot, root);
    return allow(target);
  };
  const options: GovernedToolsOptions = {
    durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, roleId: "cli-worker",
    executionContractWorker: taskWorktree(projectRoot, root, () => current), currentTurnId: () => "worker-turn",
    projectRoot, readRoot: root, writeRoot: root, shellCwd: root, skillRoot: projectRoot,
    fileGateProtocol: "host-facts-v1", fileGateProtection: { projectRoot: root, coverage: "complete", protectedGitRoots: [peer.root],
      reasons: [], basisDigest: "c".repeat(64) },
    claimFileWrite: async input => {
      claims.push(input.targetPath);
      if (invalidateClaim) current = false;
      return { ok: true, value: { finish: async state => { outcomes.push(state); } } };
    },
    gitCandidate: async () => assert.fail("unscoped Git capability invoked"),
    dispatchTask: async () => assert.fail("worker cannot dispatch"),
  };
  const tools = new Map(buildGovernedTools(gate, options).map(tool => [tool.name, tool]));
  const run = (name: string, args: Record<string, unknown>) => tools.get(name)!.handler({ name, args });
  assert.ok(!(tools.has("git_candidate") || tools.has("dispatch_task")));
  assert.match((await run("read_file", { path: "value.txt" })).message, /worker value/);
  for (const target of ["hardlink.txt", "../value.txt", path.join(projectRoot, "value.txt"), path.join(peer.root, "value.txt")]) {
    assert.equal((await run("read_file", { path: target })).ok, false, target);
  }
  for (const target of ["unapproved.txt", "approved/../../value.txt", path.join(root, "approved", "absolute.txt")]) {
    assert.equal((await run("write_file", { path: target, content: "denied" })).ok, false, target);
  }
  await t.test("rejects linked aliases to a peer worktree", async subtest => {
    try { await symlink(peer.root, path.join(root, "approved", "peer-alias"), "junction"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      return subtest.skip("The runner cannot create directory links");
    }
    assert.equal((await run("read_file", { path: "approved/peer-alias/value.txt" })).ok, false);
    assert.equal((await run("list_dir", { path: "approved/peer-alias" })).ok, false);
    assert.doesNotMatch((await run("list_dir", { path: "approved" })).message, /peer-alias/);
    assert.equal((await run("write_file", { path: "approved/peer-alias/value.txt", content: "denied" })).ok, false);
  });
  const authored = await run("write_file", { path: "approved/result.txt", content: "approved" });
  assert.equal(authored.ok, true, authored.message);
  assert.equal(await readFile(path.join(root, "approved", "result.txt"), "utf8"), "approved");
  assert.equal(await readFile(path.join(peer.root, "value.txt"), "utf8"), "peer value");
  assert.equal(await readFile(path.join(projectRoot, "value.txt"), "utf8"), "logical value");

  invalidateClaim = true;
  assert.equal((await run("edit_file", { path: "approved/result.txt", old_string: "approved", new_string: "unexpected" })).ok, false);
  assert.deepEqual(claims, Array(2).fill(path.join(root, "approved", "result.txt")));
  assert.deepEqual(outcomes, ["succeeded", "not-started"]);
  assert.equal((await run("read_file", { path: "value.txt" })).ok, false);
  assert.equal(await readFile(path.join(root, "approved", "result.txt"), "utf8"), "approved");
});

test("execution contract Worker foreground commands and task Git recheck the lease after review", async t => {
  const project = await neutralProjectRoot();
  const worktree = await neutralProjectRoot();
  t.after(project.cleanup);
  t.after(worktree.cleanup);
  const root = await realpath(worktree.root);
  let current = true;
  let expireAfterApproval = false;
  let gitInvocations = 0;
  const options: GovernedToolsOptions = {
    durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, roleId: "cli-worker", currentTurnId: () => "active-turn",
    projectRoot: project.root, readRoot: root, writeRoot: root, shellCwd: root,
    executionContractWorker: taskWorktree(project.root, root, () => current),
    shellGate: async request => {
      assert.equal(request.cwd, root);
      if (expireAfterApproval) current = false;
      return { allow: true, by: "fixture" };
    },
    shellPostAudit: async request => { assert.equal(request.cwd, root); return { violations: [] }; },
    readonlyGit: { match: () => ({ action: "status" }), execute: async () => {
      gitInvocations++;
      return { exitCode: 0, stdout: "task Git", stderr: "" };
    } },
  };
  const shell = buildGovernedTools(allow, options).find(tool => tool.name === "run_shell")!;
  const run = (command: string) => shell.handler({ name: shell.name, args: { command } });
  const node = `"${process.execPath}" -e "console.log(process.cwd())"`;
  const success = await run(node);
  assert.equal(success.execution?.stdout?.trim(), root, success.message);
  assert.equal((await run("git status")).ok, true);
  assert.equal(gitInvocations, 1);
  expireAfterApproval = true;
  const denied = await run(node);
  assert.equal(denied.ok, false);
  assert.equal(denied.execution, undefined);
  current = true;
  assert.equal((await run("git status")).ok, false);
  assert.equal(gitInvocations, 1);
  assert.ok(!buildGovernedTools(allow, { ...options, shellPostAudit: undefined }).some(tool => tool.name === "run_shell"));
});

test("runtime binds native Worker tools to the physical worktree while retaining logical project session storage", async t => {
  const project = await neutralProjectRoot();
  const worktree = await neutralProjectRoot();
  t.after(project.cleanup);
  t.after(worktree.cleanup);
  const root = await realpath(worktree.root);
  const projectRoot = await realpath(project.root);
  const captured: RuntimeProviderOptions[] = [];
  let current = true;
  const actor = role("cli-worker");
  const options = {
    runtime: "demo", gate: allow, projectRoot, skillRoot: projectRoot, persistSession: true,
    durableFixedWorkflow: true, executionContractProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE,
    providerFactories: { demo: (provider: RuntimeProviderOptions) => {
      registerControlledDisplayProfile(provider);
      captured.push(provider);
      return createDemoRuntimeAdapter(provider);
    } },
  } as const;
  await assert.rejects(createRuntimeAdapter(options).bindRole(actor), /requires its verified task worktree/);
  const withWorktree = { ...options, executionContractWorker: taskWorktree(projectRoot, root, () => current) };
  await assert.rejects(createRuntimeAdapter({ ...withWorktree, readRoot: projectRoot }).bindRole(actor), /root does not match/);
  const session = await createRuntimeAdapter(withWorktree).bindRole(actor);
  try {
    assert.equal(captured[0]?.projectRoot, root);
    assert.deepEqual(captured[0]?.installedMcpServers, []);
    assert.equal(Reflect.get(captured[0]!, "webSearch"), false);
    assert.deepEqual(captured[0]?.tools.map(tool => tool.name), ["read_file", "list_dir"]);
    await session.prompt("Worker prompt");
    assert.match(await readFile(path.join(projectRoot, ".ans", "sessions", actor.id, "demo", "ans", "replay.jsonl"), "utf8"), /Worker prompt/);
    await assert.rejects(readFile(path.join(root, ".ans", "sessions", actor.id, "demo", "ans", "replay.jsonl")), { code: "ENOENT" });
    current = false;
    await assert.rejects(session.prompt("Stale worker prompt"), /no longer current/);
  } finally { await session.dispose(); }
});

test("A11 self-test observer receives actual foreground output and write audit", async t => {
  const project = await neutralProjectRoot();
  t.after(project.cleanup);
  const captured: ImplementationSelfTestObservation[] = [];
  const offered = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const approved: string[][] = [];
  const options = {
    durableFixedWorkflow: true, shellCwd: project.root, roleId: "fixture-developer", currentTurnId: () => "actual-a11-turn",
    shellGate: async request => { approved.push(request.argv); return { allow: true, by: "fixture-operator" }; },
    shellPostAudit: async () => ({ violations: [] }),
    observeImplementationSelfTest: async facts => {
      captured.push(facts);
      offered.resolve();
      await saved.promise;
    },
  } satisfies GovernedToolsOptions;
  const tools = buildGovernedTools(allow, options);
  assert.deepEqual(tools.map(tool => tool.name), buildGovernedTools(allow, { ...options, observeImplementationSelfTest: undefined }).map(tool => tool.name));
  assert.equal(tools.some(tool => tool.name === "exercise_acceptance_browser"), false);
  const run = tools.find(tool => tool.name === "run_shell")!;
  const argv = [process.execPath, "-e", "[console.log('actual test output'),console.error('actual test diagnostic')]"];
  let returned = false;
  const pending = run.handler({ name: run.name, toolCallId: "real-shell-call",
    args: { command: `"${argv[0]}" -e "${argv[2]}"`, roleId: "invented", turnId: "invented",
      reviewedBy: "invented", argv: ["invented"], outcome: { exitCode: 8 }, writeAuditPassed: false },
  }).then(result => { returned = true; return result; });
  await Promise.race([offered.promise, pending.then(result => assert.fail(result.message))]);
  assert.equal(returned, false);
  saved.resolve();
  assert.equal((await pending).ok, true);
  assert.deepEqual(approved, [argv]);
  assert.deepEqual(captured, [{
    roleId: "fixture-developer", turnId: "actual-a11-turn", toolCallId: "real-shell-call", cwd: project.root,
    argv, reviewedBy: "fixture-operator", outcome: { exitCode: 0 }, writeAuditPassed: true,
    process: { started: true, transport: { kind: "direct", executable: argv[0], argv: argv.slice(1) } },
    output: {
      stdout: "actual test output\n", stderr: "actual test diagnostic\n",
      stdoutTruncated: false, stderrTruncated: false,
    },
  }]);
  assert.ok(Object.isFrozen(captured[0]) && Object.isFrozen(captured[0]?.argv) && Object.isFrozen(captured[0]?.outcome));
  assert.ok(Object.isFrozen(captured[0]?.process?.transport?.argv));
  assert.ok(Object.isFrozen(captured[0]?.output));
});

test("a bound A11 retest requires the same approval, successful spawn and explicit settled audit", async t => {
  const project = await neutralProjectRoot();
  t.after(project.cleanup);
  const testContext = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (testContext !== undefined) process.env.NODE_TEST_CONTEXT = testContext; });
  await writeFile(path.join(project.root, "retest.test.mjs"), 'console.log("fixture actually ran");');
  const digest = "a".repeat(64);
  const argv = [process.execPath, "--test", "retest.test.mjs"];
  const command = `"${argv[0]}" --test retest.test.mjs`;
  const review = { allow: true, by: "fixture-operator", implementationSelfTest: { strictAuditReady: true, isCurrent: () => true } } as const;
  const observations: ImplementationSelfTestObservation[] = [];
  const options = {
    durableFixedWorkflow: true, shellCwd: project.root, roleId: "fixture-developer", currentTurnId: () => "retest-turn",
    shellGate: async request => { assert.deepEqual(request.argv, argv); assert.equal(request.turnId, "retest-turn"); return review; },
    shellPostAudit: async (request, outcome) => {
      assert.equal(request.toolCallId, "original-call");
      assert.equal(request.turnId, "retest-turn");
      assert.deepEqual(request.argv, argv);
      assert.equal(outcome.exitCode, 0);
      return { violations: [], strictAudit: { status: "passed", digest } };
    },
    observeImplementationSelfTest: facts => { observations.push(facts); },
  } satisfies GovernedToolsOptions;
  const run = (overrides: Partial<GovernedToolsOptions> = {}, input = command) => {
    const shell = buildGovernedTools(allow, { ...options, ...overrides }).find(tool => tool.name === "run_shell")!;
    return shell.handler({ name: shell.name, toolCallId: "original-call", args: { command: input } });
  };
  const result = await run();
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /本次 Shell 工具调用 ID："original-call"/);
  const success = observations.shift();
  assert.deepEqual(success?.process, { started: true, transport: { kind: "direct", executable: argv[0], argv: argv.slice(1) } });
  assert.deepEqual(success?.strictAudit, { status: "passed", digest });
  assert.equal(success?.writeAuditPassed, true);
  assert.match(success?.output?.stdout ?? "", /fixture actually ran/);

  for (const audit of [() => ({ violations: [] }), () => { throw new Error("write failed"); },
    () => ({ violations: [], strictAudit: { status: "passed", digest: "not-a-digest" } as const }),
    () => ({ violations: [], strictAudit: { status: "failed", reason: "missing coverage" } as const })]) {
    const incomplete = await run({ shellPostAudit: audit });
    assert.equal(incomplete.ok, false, incomplete.message);
    assert.equal(incomplete.execution?.exitCode, 0);
    const failedAudit = observations.shift();
    assert.equal(failedAudit?.process?.started, true);
    assert.equal(failedAudit?.strictAudit?.status, "failed");
    assert.equal(failedAudit?.writeAuditPassed, false);
  }

  const unauditable = await run({ shellPostAudit: undefined });
  assert.match(unauditable.execution?.error ?? "", /implementation-self-test-not-ready/);
  assert.deepEqual(observations.shift()?.process, { started: false });
  const stale = await run({ shellGate: async () => ({ ...review, implementationSelfTest: { strictAuditReady: true, isCurrent: () => false } }),
    shellPostAudit: () => ({ violations: [], strictAudit: { status: "failed", reason: "stale binding" } }) });
  assert.match(stale.execution?.error ?? "", /implementation-self-test-stale/);
  assert.deepEqual(observations.shift()?.process, { started: false });
  const declined = await run({ shellGate: async () => ({ allow: false, by: "fixture-operator", reason: "declined", implementationSelfTest: { strictAuditReady: false } }) });
  assert.match(declined.message, /审核拒绝/);
  assert.match(declined.message, /本次 Shell 工具调用 ID："original-call"/);
  const denial = observations.shift();
  assert.deepEqual(denial?.process, { started: false });
  assert.equal(denial?.output, undefined);
  assert.equal(denial?.reviewedBy, "");
  assert.match(denial?.failure ?? "", /declined/);

  const missing = path.join(project.root, "missing-executable");
  const notStarted = await run({ shellGate: async () => review,
    shellPostAudit: () => ({ violations: [], strictAudit: { status: "passed", digest } }) }, `"${missing}" --test retest.test.mjs`);
  assert.match(notStarted.execution?.error ?? "", /ENOENT/);
  const spawnError = observations.shift();
  assert.equal(spawnError?.process?.started, false);
  assert.equal(spawnError?.process?.transport?.executable, missing);
  assert.equal(spawnError?.writeAuditPassed, false);
  assert.equal(observations.length, 0);
});

test("self-test observation cannot stand in for command approval, audit or a current implementation assignment", async t => {
  const project = await neutralProjectRoot();
  t.after(project.cleanup);
  const capture: ImplementationSelfTestObservation[] = [];
  let turnId = "a11-current";
  const options = {
    durableFixedWorkflow: true, shellCwd: project.root, roleId: "fixture-developer", currentTurnId: () => turnId,
    shellGate: async () => ({ allow: true as const, by: "fixture-operator" }),
    observeImplementationSelfTest: facts => { capture.push(facts); },
  } satisfies GovernedToolsOptions;
  const run = (override: Partial<GovernedToolsOptions>, command: string, signal?: AbortSignal) => {
    const tool = buildGovernedTools(allow, { ...options, ...override }).find(entry => entry.name === "run_shell")!;
    return tool.handler({ name: tool.name, toolCallId: "shell-call", args: { command }, signal });
  };
  const code = (value: number) => `"${process.execPath}" -e "process.exit(${value})"`;
  assert.equal((await run({ durableFixedWorkflow: false }, code(0))).ok, true);
  assert.equal((await run({ shellGate: async () => ({ allow: false, by: "fixture-operator", reason: "declined" }) }, code(0))).ok, false);
  assert.equal((await run({}, `"${path.join(project.root, "missing-program")}"`)).ok, false);
  assert.equal((await run({}, code(0), AbortSignal.abort())).ok, false);
  await run({ shellPostAudit: () => { turnId = "advanced"; return { violations: [] }; } }, code(0));
  assert.equal(capture.length, 0);
  assert.equal((await run({}, code(0))).ok, true);
  assert.equal(capture[0]?.writeAuditPassed, false);
  assert.equal((await run({ shellPostAudit: () => ({ violations: [{ path: "outside", change: "added" }] }) }, code(0))).ok, false);
  assert.equal(capture[1]?.writeAuditPassed, false);
  assert.equal((await run({ shellPostAudit: () => ({ violations: [] }) }, code(7))).ok, false);
  assert.equal(capture[2]?.writeAuditPassed, true);
  assert.deepEqual(capture[2]?.outcome, { exitCode: 7 });
  assert.equal(capture.length, 3);
});

test("each provider receives current-only tool text and no appended legacy Chief resource for YAML workflows", async t => {
  const project = await neutralProjectRoot();
  t.after(project.cleanup);
  for (const runtime of ["claude", "pi", "codex"] as const) {
    const captured: RuntimeProviderOptions[] = [];
    const factory: RuntimeProviderFactory = options => {
      registerControlledDisplayProfile(options);
      captured.push(options);
      return createDemoRuntimeAdapter(options);
    };
    for (const durableFixedWorkflow of [true, undefined]) {
      const session = await createRuntimeAdapter({
        runtime,
        durableFixedWorkflow,
        gate: allow,
        projectRoot: project.root,
        skillRoot: project.root,
        contextSections: ["current host context"],
        customerInput: async () => ({ outcome: "declined" }),
        providerFactories: { [runtime]: factory },
      }).bindRole({ ...role("chief"), kind: "built-in-governance" });
      await session.dispose();
    }

    assert.equal(captured.length, 2, runtime);
    const [current, compatible] = captured;
    assert.deepEqual(current!.contextSections, ["current host context"], runtime);
    assert.equal(compatible!.contextSections?.[0], "current host context", runtime);
    assert.match(compatible!.contextSections?.[1] ?? "", /chief-workflow\/v1/, runtime);
    const choice = current!.tools.find(tool => tool.name === "request_choice")!;
    assert.match(toolText(choice), /A3.*A6.*A10/, runtime);
    assert.doesNotMatch(JSON.stringify(choice), /Convener|D3|Steward|appointment-write/, runtime);
    for (const name of ["write_file", "edit_file"]) {
      const currentWrite = current!.tools.find(tool => tool.name === name)!;
      const compatibleWrite = compatible!.tools.find(tool => tool.name === name)!;
      assert.match(toolText(currentWrite), /当前任务授权.*写入范围/, runtime);
      assert.match(toolText(currentWrite), /A8.*已批准的名单.*直接写角色卡.*activate_role_documents/, runtime);
      assert.doesNotMatch(toolText(currentWrite), /确认|审批|D3|appointment-write/, runtime);
      assert.match(toolText(compatibleWrite), /request_confirmation.*既有确认与审批规则/, runtime);
      assert.deepEqual(currentWrite.inputSchema, compatibleWrite.inputSchema, runtime);
    }
    assert.equal(current!.tools.some(tool => tool.name === "dispatch_task" || tool.name === "redispatch_task"), false, runtime);
  }
});

test("YAML presentation preserves fixed transport validation and passes only verified activation arguments to the host", async () => {
  const inputs: unknown[] = [];
  const capabilities = {
    roleId: "nominator",
    activateRoleDocumentsFixed: async input => {
      inputs.push(input);
      return { ok: false, code: "fixture-denied", message: "Host denied activation" };
    },
    customerInput: async () => ({ outcome: "declined" }),
    completeTeamPlan: async () => assert.fail("The presentation test does not execute team planning"),
    reportHandback: async () => {},
    projectState: async () => ({ ok: true, text: "fixture" }),
  } satisfies GovernedToolsOptions;
  const normal = buildGovernedTools(allow, capabilities);
  const current = buildGovernedTools(allow, { ...capabilities, durableFixedWorkflow: true });
  assert.deepEqual(current.map(tool => tool.name), normal.map(tool => tool.name));
  for (const [index, tool] of current.entries()) {
    assert.deepEqual(schemaWithoutDescriptions(tool.inputSchema), schemaWithoutDescriptions(normal[index]?.inputSchema), tool.name);
    assert.equal(tool.executionMode, normal[index]?.executionMode, tool.name);
  }

  const activate = current.find(tool => tool.name === "activate_role_documents")!;
  assert.match(toolText(activate), /proposalDecisionId.*A6.*三份文档/);
  assert.doesNotMatch(toolText(activate), /D3|appointment-write|planRef|rosterRef/);
  assert.match(toolText(normal.find(tool => tool.name === activate.name)!), /真实D3/);
  const plan = current.find(tool => tool.name === "complete_team_plan")!;
  assert.match(toolText(plan), /workflowId.*path.*version/);
  assert.doesNotMatch(toolText(plan), /D3|baseDigest|runId|legacy/);
  const report = current.find(tool => tool.name === "submit_report")!;
  assert.match(toolText(report), /交回工作流.*status=completed.*status=blocked/);
  const confirmation = current.find(tool => tool.name === "request_confirmation")!;
  assert.doesNotMatch(JSON.stringify(confirmation.inputSchema), /D3|任命后写入/);
  const state = current.find(tool => tool.name === "project_state")!;
  assert.doesNotMatch(toolText(state), /派发\/收口\/巡检前/);

  const coreArgs = {
    operationId: "activate-worker",
    flowId: "race",
    workflowId: "dw-race",
    targetRoleId: "worker",
    roster: { path: "docs/proposals/race-roster-v1.md" },
    documents: {
      card: { path: "角色卡/worker/role-card.md" },
      boundaryMd: { path: "角色卡/worker/boundary.md" },
      boundaryYaml: { path: "角色卡/worker/boundary.yaml" },
    },
  };
  const invoke = (args: Record<string, unknown>) => activate.handler({ name: activate.name, args });
  const missing = await invoke(coreArgs);
  assert.equal(missing.ok, false);
  assert.match(missing.message, /proposalDecisionId: required/);
  assert.equal(inputs.length, 0);

  const valid = { ...coreArgs, proposalDecisionId: "decision-signed-by-host" };
  const denial = await invoke({ ...valid, d3DecisionId: "old-argument" });
  assert.equal(denial.ok, false);
  assert.match(denial.message, /fixture-denied/);
  assert.deepEqual(inputs, [valid]);
});

test("YAML choice receipts preserve the recorded decision and leave progression with the workflow", async () => {
  const invoke = (outcome: CustomerInputOutcome, durableFixedWorkflow: boolean) => {
    const choice = buildGovernedTools(allow, {
      durableFixedWorkflow, roleId: "chief", customerInput: async () => outcome,
    }).find(tool => tool.name === "request_choice")!;
    return choice.handler({
      name: choice.name,
      args: { title: "确认方案", flowId: "race", cardKind: "proposal", options: [{ id: "accept", label: "接受" }] },
    });
  };
  const manual = {
    outcome: "answered", operatorId: "customer", decisionId: "decision-host",
    value: { selected: ["accept"] },
  } satisfies CustomerInputOutcome;
  const accepted = await invoke(manual, true);
  assert.deepEqual(accepted, {
    ok: true,
    message: "request_choice：客户已选择（操作者：customer）：accept（接受）。工作流根据本次选择推进；**未选中的项不得擅自代选**。\n应用记录的决定 id（decisionId）：decision-host。",
  });
  const legacy = await invoke(manual, false);
  assert.deepEqual(legacy, {
    ok: true,
    message: "request_choice：客户已选择（操作者：customer）：accept（接受）。请按客户的选择继续；**未选中的项不得擅自代选**。\nD3 裁决 id（decisionId）：decision-host——appointment-write 必须原样携带。",
  });

  const judged = await invoke({
    ...manual, operatorId: "judge:claude",
    judge: { group: "decision", cardKind: "proposal", engine: "claude", reasonCode: "fixture" },
  }, true);
  assert.equal(judged.ok, true);
  assert.match(judged.message, /代决策；operator:judge:claude/);
  assert.match(judged.message, /decisionId.*decision-host/);
  assert.doesNotMatch(judged.message, /D3|appointment-write|客户已选择/);

  const delegated = await invoke({
    ...manual, operatorId: "chief",
    actionSource: {
      kind: "chief-delegated", actorRoleId: "chief", originRoleId: "chief", requestId: "host",
      baseDigest: "a".repeat(64), delegationRevision: 1, disposition: "select", selected: ["accept"],
      reason: "方案符合目标", at: "2026-11-18T02:00:00Z",
    },
  }, true);
  assert.equal(delegated.ok, true);
  assert.match(delegated.message, /幕僚已选择.*工作流根据本次决定选择下一节点/);
  assert.match(delegated.message, /"decisionId":"decision-host"/);
  assert.doesNotMatch(delegated.message, /D3|appointment-write|客户已选择/);
});

test("A11 tool assembly presents the assigned implementation work item and preserves dispatch transport", async () => {
  const received: unknown[] = [];
  const options = {
    roleId: "convener",
    currentTurnId: () => "current-a11-turn",
    dispatchTask: (payload, metadata) => {
      received.push({ payload, metadata });
      return { ok: true, message: "fixture accepted" };
    },
  } satisfies GovernedToolsOptions;
  const tools = (durableFixedWorkflow: boolean) => buildGovernedTools(allow, { ...options, durableFixedWorkflow });
  const current = tools(true).find(tool => tool.name === "dispatch_task")!;
  const compatible = tools(false).find(tool => tool.name === "dispatch_task")!;
  assert.match(toolText(current), /A11 运营父任务.*roleId.*workItemId.*moduleId.*idempotencyKey.*sideEffect=code/);
  assert.match(toolText(current), /同一工作项使用 reworkOf=A11/);
  assert.doesNotMatch(toolText(current), /Chief|stage-request|星形任务|Steward|D3/);
  assert.match(toolText(compatible), /Chief.*stage-request/s);
  assert.deepEqual(schemaWithoutDescriptions(current.inputSchema), schemaWithoutDescriptions(compatible.inputSchema));
  const parameters = current.inputSchema.properties as Record<string, Record<string, unknown>>;
  const legacyParameters = compatible.inputSchema.properties as Record<string, Record<string, unknown>>;
  assert.match(String(parameters.moduleId?.description), /workItemId/);
  assert.match(String(parameters.idempotencyKey?.description), /same key.*new stable key/);
  assert.match(String(parameters.reworkOf?.description), /A11.*same work item.*closed as rework/);
  assert.match(String(legacyParameters.resumeController?.description), /Chief's explicit request/);
  assert.match(String(legacyParameters.taskKind?.description), /stage-request/);
  const descriptions = Object.values(parameters).flatMap(schema => schema.description ?? []);
  assert.doesNotMatch(descriptions.join("\n"), /Chief|stage-request|Steward|星形任务|legacy/);

  const workItem = {
    roleId: "frontend", moduleId: "renderer", task: "Implement approved track preview and return the real commit.",
    idempotencyKey: "renderer:retry-1", sideEffect: "code", stage: "A11", reworkOf: "A11",
    modulePaths: ["app/renderer/track.ts"], flowId: "race", workflowId: "dw-race",
  };
  const call = { name: current.name };
  assert.equal((await current.handler({ ...call, args: { ...workItem, reworkOf: "task-id" } })).ok, false);
  assert.equal(received.length, 0);
  assert.deepEqual(await current.handler({ ...call, args: workItem }), await compatible.handler({ ...call, args: workItem }));
  assert.equal(received.length, 2);
  assert.deepEqual(received[0], received[1]);
  assert.deepEqual((received[0] as { payload: unknown }).payload, workItem);
  assert.equal(buildGovernedTools(allow, { roleId: "convener", durableFixedWorkflow: true })
    .some(tool => tool.name === "dispatch_task"), false);
});
