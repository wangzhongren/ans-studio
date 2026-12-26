import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { buildShellApprovalContext } from "../../src/common/编排/shell-approval-context.ts";
import { VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_TOOL_NAMES, type RuntimeProviderFactory, type VerifierSessionBinding } from "../../src/model/runtime.ts";
import type { DirectDelivery } from "../../src/model/direct-delivery.ts";
import { DirectReportError, sessionVerificationReport, verificationFormat } from "../../src/pipeline/orchestration/direct-delivery.ts";
import { directTestRuntime, openDirectDeliveryGovernanceSession, openDirectDeliveryWorkerSession,
  type DirectSyntaxCheck } from "../../src/pipeline/orchestration/run-role.ts";
import { createDemoRuntimeAdapter } from "../../src/provider/runtime/tools.ts";

const binding: VerifierSessionBinding = { version: 2, projectId: "fixture", taskId: "order", candidateId: "snapshot",
  revisionId: null, attempt: 1, jobId: "verification" };

async function workspace(t: TestContext) {
  const parent = await realpath(await mkdtemp(path.join(tmpdir(), "ans-p-session-")));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const projectRoot = path.join(parent, "project");
  const root = path.join(parent, "worker");
  await Promise.all([mkdir(projectRoot), mkdir(path.join(root, "test", "duel"), { recursive: true })]);
  return { root, project: { projectRoot, skillRoot: projectRoot, roles: {} } };
}

test("Pipeline binds the host attempt, forwards native requests and requires separate delivery confirmation", { timeout: 8000 }, async t => {
  const { project } = await workspace(t);
  const verifierSession = { ...binding };
  let calls = 0;
  const demo: RuntimeProviderFactory = options => {
    assert.equal(options.verifierSession, true);
    assert.deepEqual(options.tools.map(tool => tool.name), VERIFIER_TOOL_NAMES);
    assert.equal(options.storage, undefined);
    assert.equal(options.webSearch, false);
    assert.deepEqual(options.installedMcpServers, []);
    const tools = options.tools.map(tool => ({ ...tool, async handler(call: Parameters<typeof tool.handler>[0]) {
      const reply = await tool.handler({ ...call, toolCallId: "native-" + ++calls });
      assert.equal(reply.message, "stored");
      // First transmission is uncertain. Only the second has an exact confirmation.
      if (calls === 2) assert.ok(tool.confirmVerifierDelivery!(reply.verifierReplyId!, "native-2", reply.message));
      return reply;
    } }));
    return createDemoRuntimeAdapter({ ...options, tools }, [{ name: "verify_progress", args: {} }]);
  };
  const opening = openDirectDeliveryGovernanceSession({ roleId: "verifier", runtime: "demo", project, verifierSession },
    { providerFactories: { demo } });
  verifierSession.taskId = "foreign";
  const session = await opening;
  t.after(() => session.dispose());
  assert.ok(session.respondVerifier);
  const trace: string[] = [];
  const consume = (async () => {
    let turns = 0;
    for await (const event of session.events()) {
      if (event.verifier) {
        const { phase, requestId, callId, tool } = event.verifier;
        assert.deepEqual(event.verifier.binding, binding);
        assert.equal(tool, "verify_progress");
        trace.push(phase + "/" + callId);
        if (phase === "request") {
          const reply = { requestId, ok: true, message: "stored" };
          assert.equal(session.respondVerifier!({ ...reply, requestId: "wrong" }), false);
          assert.equal(session.respondVerifier!(reply), true);
          assert.equal(session.respondVerifier!(reply), false);
        }
      }
      if (event.kind === "settled" && ++turns === 2) break;
    }
  })();
  await session.prompt("read");
  await session.prompt("retry");
  await consume;
  assert.deepEqual(trace, ["request/native-1", "request/native-2", "delivered/native-2"]);
  t.diagnostic(JSON.stringify({ runtime: "demo", tools: VERIFIER_TOOL_NAMES, trace }));
});

test("Pipeline binds v3 review events to the original host revision and separates the v2 channel", { timeout: 8000 }, async t => {
  const { project } = await workspace(t);
  const expected = { ...binding, version: 3 as const, revisionId: "revision-a" };
  const verifierSession = { ...expected };
  const prompt = "AC-1 review";
  const demo: RuntimeProviderFactory = options => {
    assert.deepEqual(options.tools.map(tool => tool.name), VERIFIER_REVIEW_TOOL_NAMES);
    assert.equal(options.storage, undefined);
    assert.equal(options.webSearch, false);
    assert.deepEqual(options.installedMcpServers, []);
    const tools = options.tools.map(tool => ({ ...tool, async handler(call: Parameters<typeof tool.handler>[0]) {
      assert.ok(options.verifierReview!.confirmPrompt(options.currentTurnId()!, prompt));
      const reply = await tool.handler({ ...call, toolCallId: "submit" });
      assert.ok(tool.confirmVerifierDelivery!(reply.verifierReplyId!, "submit", reply.message));
      return reply;
    } }));
    return createDemoRuntimeAdapter({ ...options, tools }, [{ name: "verify_submit",
      args: { id: "AC-1", status: "missing", detail: "Missing assertion", refs: [] } }]);
  };
  const input = { roleId: "verifier", runtime: "demo" as const, project, verifierSession };
  const opening = openDirectDeliveryGovernanceSession(input, { providerFactories: { demo } });
  verifierSession.revisionId = "revision-b";
  const session = await opening;
  t.after(() => session.dispose());
  const trace: string[] = [];
  const sent = session.prompt(prompt);
  for await (const event of session.events()) {
    assert.equal(event.verifier, undefined);
    if (event.kind === "settled") break;
    const review = event.verifierReview;
    if (!review) continue;
    assert.deepEqual(review.binding, expected);
    trace.push(review.phase);
    if (review.phase === "prompt") assert.equal(review.promptDigest, sha(prompt));
    if (review.phase === "request") {
      assert.equal(review.tool, "verify_submit");
      assert.ok(session.respondVerifier!({ requestId: review.requestId, ok: true, message: "saved" }));
    }
  }
  await sent;
  assert.deepEqual(trace, ["prompt", "request", "delivered"]);
  await assert.rejects(openDirectDeliveryGovernanceSession({ ...input, roleId: "chief" }), /独立验收角色/);
  t.diagnostic(JSON.stringify({ runtime: "demo", tools: VERIFIER_REVIEW_TOOL_NAMES, trace }));
});

test("Pipeline keeps unbound snapshot empty and rejects invalid owners, attempts and unavailable transports", async t => {
  const { project } = await workspace(t);
  const input = { project, roleId: "verifier", runtime: "demo" as const };
  const demo: RuntimeProviderFactory = options => {
    assert.deepEqual(options.tools, []);
    return createDemoRuntimeAdapter(options);
  };
  const options = { providerFactories: { demo }, verifierSession: binding };
  const session = await openDirectDeliveryGovernanceSession(input, options);
  assert.equal(session.respondVerifier, undefined);
  await session.dispose();
  await assert.rejects(openDirectDeliveryGovernanceSession({ ...input, verifierSession: binding }), /isolated snapshot/);
  await assert.rejects(openDirectDeliveryGovernanceSession({ ...input, verifierSession: { ...binding, attempt: 0 } }, options), /isolated snapshot/);
  for (const roleId of ["chief", "convener", "module-owner"])
    await assert.rejects(openDirectDeliveryGovernanceSession({ ...input, roleId, verifierSession: binding }, options), /独立验收角色/);
  const invalid = {} as DirectDelivery;
  assert.equal(verificationFormat(invalid), "invalid");
  assert.throws(() => sessionVerificationReport(invalid, [], [], ""), DirectReportError);
});

test("Execution review stays read-only without a verifier binding or independent tools", async t => {
  const { project } = await workspace(t);
  const input = { project, roleId: "convener", runtime: "demo" as const, executionReview: true as const };
  let opened = 0;
  const demo: RuntimeProviderFactory = options => {
    opened++;
    assert.ok(!options.verifierSession);
    assert.deepEqual(options.tools.map(tool => tool.name).sort(), ["list_dir", "read_file"]);
    assert.deepEqual(options.installedMcpServers, []);
    return createDemoRuntimeAdapter(options);
  };
  const options = { providerFactories: { demo }, verifierSession: binding };
  const session = await openDirectDeliveryGovernanceSession(input, options);
  assert.equal(session.respondVerifier, undefined);
  await session.dispose();
  for (const roleId of ["chief", "verifier", "worker"])
    await assert.rejects(openDirectDeliveryGovernanceSession({ ...input, roleId }, options), /执行核验/);
  await assert.rejects(openDirectDeliveryGovernanceSession({ ...input, verifierSession: binding }, options), /独立验收角色/);
  assert.equal(opened, 1);
});

const filename = "test/duel/test_duel.py";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const python = [
  "import unittest, pathlib",
  "class Duel(unittest.TestCase):",
  "    def test_result(self):",
  "        self.assertEqual(pathlib.Path('dep.txt').read_text(), 'frozen')",
  "        print('x' * 2500)",
  "if __name__ == '__main__':",
  "    unittest.main(verbosity=2)",
].join("\n");
const discover = "python -m unittest discover -s test/duel -v";

test("Approval uses the entire snapshot and rejects ambiguous, custom, unauthorized or stale discovery", async t => {
  const { root } = await workspace(t);
  const review = async (command: string, extra: string[] = [], allowed = true, content = python, hash = sha(content)) => {
    await writeFile(path.join(root, filename), content);
    return buildShellApprovalContext({ projectRoot: root, captureCommandEntries: true,
      request: { command, argv: command.split(" "), cwd: root, toolCallId: "call" },
      directInputs: [filename, ...extra].map(file => ({ path: file, sha256: hash })),
      checkWrite: file => ({ allowed: allowed && file === filename }) });
  };
  for (const command of [discover, "python3 -m unittest discover -v -s ./test/duel/", "python -m unittest -v " + filename]) {
    const result = await review(command);
    assert.ok(result.ok);
    assert.deepEqual(result.context.scriptPaths, [filename]);
    assert.equal(result.context.scripts![0]!.sha256, sha(python));
    assert.equal(result.context.scripts![0]!.content, python);
  }
  for (const command of [discover + " -v", discover + " -p test_duel.py", discover + " -s other",
    "python -m unittest discover", "python -m unittest discover -s ../test/duel",
    "python -m unittest discover -s test", "python -m unittest " + filename + " second.py",
    "python -c print -m unittest " + filename, "python -m unittest discover -s unknown"])
    assert.equal((await review(command)).ok, false, command);
  for (const extra of ["test/duel/test_other.py", "test/duel/sub/test_more.py", "test/duel/__init__.py",
    "unittest.py", "unittest/__main__.py", "sitecustomize.py", "test/duel/test_duel.pyc"])
    assert.equal((await review(discover, [extra])).ok, false, extra);
  assert.equal((await review(discover, [], false)).ok, false);
  assert.equal((await review(discover, [], true, "def load_tests(*args): pass")).ok, false);
  assert.equal((await review(discover, [], true, python, sha("old"))).ok, false);
});

test("Worker approval, isolated Python process and strict receipt bind explicit and discovered entries", async t => {
  const { root, project } = await workspace(t);
  const executable = await directTestRuntime("python", [root, project.projectRoot]);
  if (!executable) return t.skip("Python unavailable");
  await writeFile(path.join(root, filename), python);
  await writeFile(path.join(root, "dep.txt"), "frozen");
  const commands = ["python " + filename, discover, discover + " -p test_duel.py", discover, discover];
  const approved: string[] = [];
  const facts: DirectSyntaxCheck[] = [];
  const session = await openDirectDeliveryWorkerSession({ project, roleId: "owner", runtime: "demo",
    scope: { root, paths: ["dep.txt"], testPaths: [filename], selfTestProfile: "worker-test/v1", duty: "fixture",
      isCurrent: () => true, claimFileWrite: async () => ({ ok: false, code: "read-only", message: "read-only" }) },
    shellOperatorChannel: async prompt => {
      assert.equal(prompt.cwd, root);
      assert.deepEqual(prompt.approvalContext?.scriptPaths, [filename]);
      assert.equal(prompt.approvalContext?.scripts?.[0]?.content, python);
      assert.equal(prompt.approvalContext?.scripts?.[0]?.sha256, sha(python));
      assert.ok(prompt.approvalContext?.note?.includes(JSON.stringify([executable.path, ...prompt.command.split(" ").slice(1)])));
      approved.push(prompt.command);
      if (approved.length === 3) return { outcome: "deny" };
      if (approved.length === 4) await writeFile(path.join(root, "dep.txt"), "changed");
      return { outcome: "allow" };
    }, onSelfTest: receipt => { facts.push(receipt); },
  }, { providerFactories: { demo: options => createDemoRuntimeAdapter(options,
    commands.map((command, i) => ({ name: "run_shell", toolCallId: "run-" + i, args: { command } }))) } });
  t.after(() => session.dispose());
  await session.prompt("check");
  assert.deepEqual(approved, [commands[0], discover, discover, discover]);
  assert.equal(facts.length, commands.length);
  for (const [index, receipt] of facts.entries()) {
    assert.deepEqual(receipt.argv, commands[index]!.split(" "));
    assert.equal(receipt.toolCallId, "run-" + index);
    if (index >= 2) {
      assert.equal(receipt.process?.started, false);
      assert.deepEqual(receipt.commandEvidence?.entries, []);
      assert.ok(receipt.failure);
      continue;
    }
    assert.equal(receipt.inputPath, filename);
    assert.equal(receipt.inputSha256, sha(python));
    assert.deepEqual(receipt.commandEvidence?.entries, [{ path: filename, sha256: sha(python) }]);
    assert.deepEqual(receipt.inputs, [{ path: "dep.txt", sha256: sha("frozen") }, ...receipt.commandEvidence.entries]);
    assert.equal(receipt.roleId, "owner");
    assert.ok(receipt.turnId && receipt.reviewedBy);
    assert.equal(receipt.cwd, root);
    assert.equal(receipt.process?.started, true);
    assert.equal(receipt.process.transport?.executable, executable.path);
    assert.deepEqual(receipt.process.transport?.argv, receipt.argv.slice(1));
    assert.equal(receipt.outcome.exitCode, 0);
    assert.equal(receipt.writeAuditPassed, true);
    assert.equal(receipt.strictAudit?.status, "passed");
    assert.match(receipt.strictAudit.digest, /^[a-f0-9]{64}$/);
    assert.equal(receipt.output?.stdoutTruncated, false);
    assert.equal(receipt.output.stderrTruncated, false);
    assert.equal(receipt.output.stdout.trim(), "x".repeat(2500));
    assert.match(receipt.output.stderr, /test_result.*ok/);
    t.diagnostic(JSON.stringify({ argv: receipt.argv, entry: receipt.inputPath, sha256: receipt.inputSha256,
      audit: receipt.strictAudit.digest, stdout: receipt.output.stdout.length, stderr: receipt.output.stderr.length }));
  }
});
