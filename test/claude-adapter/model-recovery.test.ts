import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createSdkMcpServer, type Options, type Query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createClaudeRuntimeAdapter } from "../../src/provider/claude/session.ts";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { configureDiagnostics, disposeDiagnostics, flushDiagnostics } from "../../src/common/shared/diagnostics.ts";
import { isRuntimeModelFailure, type RuntimeModelFailure, type RuntimeModelRecovery, type SessionEvent } from "../../src/model/runtime.ts";
import { deny, neutralProjectRoot, role } from "../runtime-core/fixtures.ts";

const sentinel = "sensitive-fixture.invalid";
const privateError = "Bearer test-only https://" + sentinel + "/private/prompt";
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
async function until(ok: () => boolean) {
  for (let i = 0; i < 5000; i++) {
    if (ok()) return;
    await flush();
  }
  assert.fail("controlled SDK did not reach the expected phase");
}

type Mode = "five" | "busy" | "auth" | "quota" | "unknown" | "output" | "tool" | "sdk" | "unconfirmed"
  | "interrupted" | "cleanup" | "pending" | "first-byte" | "idle" | "history"
  | "confirmed-timeout" | "configuration" | "refusal" | "offline" | "rate-limit"
  | "slow-single" | "slow-array" | "slow-both" | "conflict" | "reverse" | "many" | "wrong" | "other-session"
  | "wrong-assistant" | "tool-output" | "tool-handler" | "late" | "queued" | "missing-hook"
  | "after-stop" | "sdk-failure" | "duplicate-result";

async function fixture(mode: Mode, verifier = false) {
  const root = await neutralProjectRoot();
  const logs = join(root.root, "diagnostics");
  configureDiagnostics({ directory: logs });
  const starts: number[] = [], records: RuntimeModelFailure[] = [], events: SessionEvent[] = [], turns: string[] = [];
  const observations: RuntimeModelFailure[] = [], closesAtObservation: number[] = [];
  const inputs: string[] = [], queries: Options[] = [], drains: number[] = [];
  const release = Promise.withResolvers<void>();
  let active = 0, maxActive = 0, toolCalls = 0, effects = 0;
  const closing: number[] = [];
  const query = ({ prompt, options }: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }): Query => {
    const opts = options!;
    queries.push(opts);
    const id = randomUUID(), signal = opts.abortController!.signal;
    const interrupt = Promise.withResolvers<void>();
    maxActive = Math.max(maxActive, ++active);
    const iterator = (async function* () {
      try {
        for await (const input of prompt as AsyncIterable<SDKUserMessage>) {
          const n = starts.push(Date.now());
          const content = String(input.message.content);
          inputs.push(content.slice(content.indexOf("\n") + 1));
          const hook = { session_id: id, transcript_path: "isolated", cwd: root.root, prompt_id: randomUUID() };
          if (mode !== "missing-hook") await opts.hooks!.UserPromptSubmit![0]!.hooks[0]!({
            ...hook, hook_event_name: "UserPromptSubmit", prompt: content,
          }, undefined, { signal });
          const frame = (fields: object) => ({ uuid: randomUUID(), session_id: id, user_message_uuid: input.uuid,
            parent_tool_use_id: null, ...fields }) as unknown as SDKMessage;
          if (mode === "interrupted" || mode === "offline")
            throw Object.assign(new Error(privateError), { code: mode === "offline" ? "ENETDOWN" : "ECONNRESET" });
          if (mode === "confirmed-timeout" && n === 1) {
            await interrupt.promise;
            yield frame({ type: "result", subtype: "error_during_execution", is_error: true });
            continue;
          }
          if (mode === "first-byte" || mode === "idle") {
            if (mode === "idle") yield frame({ type: "assistant", message: { content: [] } });
            await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
            return;
          }
          if (mode === "sdk" || mode === "sdk-failure") yield frame({ type: "system", subtype: "api_retry", error_status: 503,
            attempt: 1, max_retries: 1, retry_delay_ms: 0, error: "overloaded" });
          if (mode === "output") yield frame({ type: "assistant", message: { content: [{ type: "text", text: "visible" }] } });
          if (mode === "tool-output") yield frame({ type: "assistant", message: { content: [
            { type: "tool_use", id: "unacknowledged", name: "mcp__ans__read_file", input: {} }] } });
          if (mode === "tool" || mode === "tool-handler") {
            toolCalls++;
            const inputArgs = { path: "controlled-file.txt" };
            const result = await opts.hooks!.PreToolUse![0]!.hooks[0]!({ ...hook, hook_event_name: "PreToolUse",
              tool_name: "mcp__ans__read_file", tool_input: inputArgs, tool_use_id: "only",
              mcp_server: { name: "ans", source: "sdk" } }, "only", { signal });
            if (mode === "tool-handler") {
              const server = opts.mcpServers!.ans;
              assert.equal(server.type, "sdk");
              const client = new Client({ name: "side-effect-fixture", version: "1" });
              const [a, b] = InMemoryTransport.createLinkedPair();
              await server.instance.connect(a);
              await client.connect(b);
              const decision = result as { hookSpecificOutput: { updatedInput: Record<string, unknown> } };
              try {
                const reply = await client.callTool({ name: "read_file", arguments: decision.hookSpecificOutput.updatedInput });
                assert.ok(!reply.isError);
              } finally { await client.close(); }
            }
          }
          const slow = mode.startsWith("slow-");
          const ok = mode === "five" && n === 6 || mode === "sdk" || mode === "history" && n === 1 || mode === "confirmed-timeout"
            || slow && n === 2;
          const status = mode === "auth" ? 401 : mode === "quota" || mode === "rate-limit" ? 429
            : mode === "configuration" ? 400 : mode === "unknown" ? null : slow || mode === "pending" ? 500 : 503;
          if (!ok) yield frame({ type: "assistant", error: mode === "quota" ? "billing_error" : "unknown",
            ...(mode === "wrong-assistant" && { user_message_uuids: [randomUUID()] }),
            message: { content: [{ type: "text", text: privateError }] } });
          if (mode === "after-stop") await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
          yield frame({ type: "result", subtype: "success", is_error: !ok, result: ok ? "done" : privateError,
            ...(mode === "refusal" && { stop_reason: "refusal" }),
            ...((mode === "slow-array" || mode === "pending") && { user_message_uuid: undefined, user_message_uuids: [input.uuid] }),
            ...(mode === "slow-both" && { user_message_uuids: [input.uuid] }),
            ...(mode === "conflict" && { user_message_uuids: [randomUUID()] }),
            ...(mode === "reverse" && { user_message_uuid: randomUUID(), user_message_uuids: [input.uuid] }),
            ...(mode === "many" && { user_message_uuids: [input.uuid, randomUUID()] }),
            ...(mode === "wrong" && { user_message_uuid: randomUUID() }),
            ...(mode === "other-session" && { session_id: randomUUID() }),
            ...(mode === "queued" && { queued_turn_count: 1 }),
            api_error_status: ok ? null : status, ...(mode === "unconfirmed" && { user_message_uuid: undefined }) });
          if (mode === "duplicate-result") yield frame({ type: "result", subtype: "success", is_error: true,
            api_error_status: 401, result: privateError });
          if (slow && n === 1) await new Promise<void>(resolve => setTimeout(resolve, 1001));
          if (mode === "late") yield frame({ type: "assistant", message: { content: [{ type: "text", text: privateError }] } });
          if (mode === "pending") await release.promise;
        }
      } finally { active--; drains.push(Date.now()); }
    })();
    return Object.assign(iterator, {
      async interrupt() {
        if (mode !== "confirmed-timeout") return;
        setImmediate(interrupt.resolve);
        return { still_queued: [] };
      },
      close() { closing.push(Date.now()); if (mode === "cleanup") throw new Error(privateError); },
    }) as unknown as Query;
  };
  const adapter = createRuntimeAdapter({
    runtime: "claude", projectRoot: root.root, skillRoot: root.root, gate: deny, requestAttemptMax: 3,
    requestFirstByteTimeoutMs: 100, requestIdleTimeoutMs: 100,
    directDeliveryReadOnly: verifier ? "snapshot" : "project",
    ...(verifier && { verifierSession: { version: 3, projectId: "project", taskId: "task", revisionId: null,
      candidateId: "candidate", jobId: "job", attempt: 1, rule: 3, teamId: "group", contractDigest: "fixture",
      ackRule: 1, receiptRule: 1, feedbackRule: 1 } as const }),
    providerFactories: { claude: options => createClaudeRuntimeAdapter(mode === "tool-handler" ? {
      ...options, tools: options.tools.map(tool => tool.name !== "read_file" ? tool : {
        ...tool, async handler() { effects++; return { ok: true, message: "controlled" }; },
      }),
    } : options, {
      env: { ANTHROPIC_API_KEY: "synthetic-fixture" }, loadSdk: async () => ({ createSdkMcpServer, query }),
    }) },
  });
  const session = await adapter.bindRole({ ...role(verifier ? "verifier" : "chief"), kind: "built-in-governance" });
  const drain = (async () => { for await (const event of session.events()) events.push(event); })();
  const prompt = (patch: Partial<RuntimeModelRecovery> = {}) => session.prompt("same packet", {
    onTurnStarted: ({ turnId }) => turns.push(turnId),
    modelRecovery: { isCurrent: () => true, onFailure: fact => { records.push(fact); },
      onObservation: fact => { observations.push(fact); closesAtObservation.push(closing.length); }, ...patch },
  });
  async function diagnostics() {
    await flushDiagnostics();
    return (await Promise.all((await readdir(logs)).map(name => readFile(join(logs, name), "utf8")))).join("");
  }
  async function finish() {
    release.resolve();
    try { await session.dispose(); }
    catch (error) {
      assert.equal(mode, "cleanup");
      assert.equal(String(error).includes(sentinel), false);
    }
    await drain;
    const diagnosticText = await diagnostics();
    await disposeDiagnostics();
    assert.ok(diagnosticText.includes("request.recovery"));
    assert.ok(!diagnosticText.includes(sentinel));
    await root.cleanup();
    assert.equal(maxActive, 1);
    assert.equal(effects, mode === "tool-handler" ? 1 : 0);
    assert.equal(turns.length, mode === "history" ? 2 : 1);
    assert.deepEqual(inputs, Array(starts.length).fill("same packet"));
    for (const opts of queries) {
      assert.equal(opts.env?.CLAUDE_CODE_MAX_RETRIES, "0");
      assert.equal(opts.env?.CLAUDE_CODE_NONSTREAMING_TIMEOUT_RETRIES, "0");
      assert.equal(opts.env?.CLAUDE_CODE_DISABLE_REFUSAL_RETRY, "1");
    }
    assert.equal(events.filter(event => event.kind === "settled").length, turns.length);
    assert.equal(JSON.stringify({ observations, records, events }).includes(sentinel), false);
    assert.ok(observations.every(fact => isRuntimeModelFailure(fact) && !fact.replaySafe && fact.stopReason === "unsafe"));
    assert.ok(records.every(isRuntimeModelFailure));
    const detail = events.at(-1)!.detail as { outcome: string; modelFailure: RuntimeModelFailure; modelStopped?: true };
    assert.deepEqual(detail.modelFailure, records.at(-1));
    console.log(mode, "requests", starts.length, "tools", toolCalls, "effects", effects, "modelStopped", detail.modelStopped,
      "outcome", detail.outcome, detail.modelFailure);
    return detail;
  }
  return { starts, records, events, prompt, finish, drains, queries, closing, diagnostics, observations, closesAtObservation };
}

test("Claude direct: five API failures then success under one turn, no overlapping SDK pumps", async t => {
  const f = await fixture("five");
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const done = f.prompt();
  for (let i = 0; i < 5; i++) {
    await until(() => f.records.length === i + 1);
    assert.equal(f.drains.length, i + 1);
    assert.equal(f.events.some(event => event.kind === "settled"), false);
    t.mock.timers.tick(1000 * 2 ** i - 1);
    await flush();
    assert.equal(f.starts.length, i + 1);
    t.mock.timers.tick(1);
  }
  await done;
  const result = await f.finish();
  const offsets = f.starts.map(at => at - now);
  assert.deepEqual(offsets, [0, 1000, 3000, 7000, 15000, 31000]);
  assert.deepEqual(f.records.map(x => x.stopReason), [...Array(5).fill("retrying"), "recovered"]);
  assert.deepEqual(f.observations.map(x => x.attempts), [1, 2, 3, 4, 5]);
  assert.deepEqual(f.closesAtObservation, [0, 1, 2, 3, 4]);
  assert.equal(result.outcome, "completed");
  assert.equal(result.modelFailure.attempts, 6);
  assert.equal(result.modelFailure.status, 503);
  console.log("Claude request offsets", offsets);
});

test("Claude direct: cancellation during wait never creates another query", async t => {
  const f = await fixture("busy");
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const controller = new AbortController();
  const done = f.prompt({ signal: controller.signal });
  await until(() => f.records.length > 0);
  controller.abort();
  await assert.rejects(done, { name: "AbortError" });
  assert.equal((await f.finish()).modelFailure.stopReason, "cancelled");
  assert.equal(f.starts.length, 1);
});

for (const [mode, category, stop] of [
  ["busy", "busy", "deadline"], ["auth", "auth", "permanent"], ["quota", "quota", "permanent"],
  ["configuration", "configuration", "permanent"], ["refusal", "permanent", "permanent"],
  ["offline", "offline", "unsafe"], ["rate-limit", "rate-limit", "deadline"],
  ["unknown", "unknown", "unknown"], ["output", "busy", "unsafe"], ["tool", "busy", "unsafe"],
  ["unconfirmed", "busy", "unsafe"], ["interrupted", "connection", "unsafe"], ["cleanup", "busy", "unsafe"],
  ["pending", "busy", "unsafe"], ["first-byte", "first-byte", "unsafe"], ["idle", "idle", "unsafe"],
  ["sdk", "busy", "recovered"], ["history", "busy", "unsafe"],
] as const) test("Claude direct: " + mode, async t => {
  const f = await fixture(mode);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  if (mode === "history") await f.prompt();
  const done = f.prompt({ deadlineAt: Date.now() + (stop === "deadline" ? 1000 : mode === "pending" ? 601000 : 600000) });
  if (mode === "pending" || mode === "first-byte" || mode === "idle") {
    await until(() => !!f.starts.length);
    await flush();
    t.mock.timers.tick(mode === "pending" ? 1000 : 100);
    if (mode === "pending") {
      await flush();
      assert.equal(f.records.length, 0);
      assert.equal(f.starts.length, 1);
      t.mock.timers.tick(599000);
    }
  }
  await done;
  const { modelFailure, modelStopped } = await f.finish();
  if (mode === "output" || mode === "busy") assert.equal(modelStopped, true);
  if (mode === "pending" || mode === "tool" || mode === "cleanup" || mode === "unconfirmed")
    assert.equal(modelStopped, undefined);
  assert.equal(f.queries.length, 1);
  assert.equal(modelFailure.category, category);
  assert.equal(modelFailure.stopReason, stop);
  assert.equal(modelFailure.attempts, mode === "sdk" ? 2 : 1);
  if (stop === "unsafe") assert.equal(modelFailure.replaySafe, false);
});

test("Claude direct: timeout can retry only after the interrupted SDK returns its own matching terminal", async t => {
  const f = await fixture("confirmed-timeout");
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const done = f.prompt();
  await until(() => f.starts.length > 0);
  t.mock.timers.tick(100);
  await until(() => f.records.length > 0);
  assert.equal(f.records[0].stopReason, "retrying");
  t.mock.timers.tick(1000);
  await done;
  const { modelFailure } = await f.finish();
  assert.equal(modelFailure.category, "first-byte");
  assert.equal(modelFailure.stopReason, "recovered");
  assert.equal(f.queries.length, 2);
});

test("Claude verifier: synthetic error does not acknowledge the prompt and allows a fresh first request", async t => {
  const f = await fixture("busy", true);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const done = f.prompt({ deadlineAt: Date.now() + 2000 });
  await until(() => f.records.length > 0);
  t.mock.timers.tick(1000);
  await done;
  assert.equal((await f.finish()).modelFailure.stopReason, "deadline");
  assert.equal(f.queries.length, 2);
});

for (const mode of ["slow-single", "slow-array", "slow-both"] as const)
  test("Claude HTTP 500: wait for the actual 1001ms pump before backoff, " + mode, async t => {
    const f = await fixture(mode);
    const now = Date.now();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
    const done = f.prompt();
    await until(() => f.closing.length === 1);
    await flush();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(f.records.length, 0);
    assert.equal(f.drains.length, 0);
    assert.equal(f.queries.length, 1);
    t.mock.timers.tick(1);
    await until(() => f.records.length === 1);
    assert.deepEqual(f.drains, [now + 1001]);
    assert.equal(f.records[0].stopReason, "retrying");
    assert.equal(f.records[0].status, 500);
    const log = await f.diagnostics();
    assert.ok(log.indexOf("native.pump.finished") >= 0 && log.indexOf("native.pump.finished") < log.indexOf("request.recovery"));
    t.mock.timers.tick(999);
    await flush();
    assert.equal(f.queries.length, 1);
    t.mock.timers.tick(1);
    await done;
    const result = await f.finish();
    assert.equal(result.outcome, "completed");
    assert.equal(result.modelFailure.attempts, 2);
    assert.equal(result.modelFailure.stopReason, "recovered");
    assert.deepEqual(f.starts, [now, now + 2001]);
    assert.deepEqual(f.closesAtObservation, [0]);
    assert.equal(f.observations[0].status, 500);
    console.log(mode, "starts", f.starts.map(n => n - now), "drained", f.drains.map(n => n - now));
  });

for (const mode of ["conflict", "reverse", "many", "wrong", "other-session", "wrong-assistant", "missing-hook",
  "tool-output", "tool-handler", "queued", "late"] as const)
  test("Claude direct: never claim safe terminal for " + mode, async t => {
    const f = await fixture(mode);
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    await f.prompt({ deadlineAt: Date.now() + 1000 });
    const result = await f.finish();
    assert.equal(f.starts.length, 1);
    assert.equal(result.modelFailure.stopReason, "unsafe");
    assert.equal(result.modelFailure.replaySafe, false);
    assert.equal(result.modelStopped, undefined);
    assert.equal(f.observations.length, mode === "late" ? 1 : 0);
  });

for (const boundary of ["cancel", "deadline"] as const)
  test("Claude direct: " + boundary + " interrupts pending pump cleanup", async t => {
    const f = await fixture("pending");
    const now = Date.now(), controller = new AbortController();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
    const done = f.prompt({ signal: controller.signal, deadlineAt: now + 1250 });
    await until(() => f.closing.length === 1);
    await flush();
    t.mock.timers.tick(1100);
    await flush();
    assert.equal(f.records.length, 0);
    if (boundary === "cancel") controller.abort();
    else t.mock.timers.tick(150);
    await assert.rejects(done, { name: "AbortError" });
    await flush();
    assert.equal(f.drains.length, 0);
    assert.equal(f.queries.length, 1);
    const log = await f.diagnostics();
    assert.ok(log.includes("request.recovery") && log.includes("cancelled"));
    assert.ok(!log.includes("native.pump.finished"));
    const detail = await f.finish();
    assert.equal(detail.modelStopped, undefined);
    assert.deepEqual(f.closesAtObservation, [0]);
    const fact = { version: 1, category: "busy", status: 500, attempts: 1, replaySafe: false, at: now };
    assert.deepEqual(f.observations, [{ ...fact, stopReason: "unsafe" }]);
    assert.deepEqual(f.records, [{ ...fact, stopReason: boundary === "cancel" ? "cancelled" : "deadline" }]);
    assert.equal(f.starts.length, 1);
    console.log("HTTP 500 observed before close", boundary, "elapsed", Date.now() - now, "ms", "final records", f.records.length);
  });

test("Claude direct: no checkpoint from a synthetic error alone or a result received after cancellation", async t => {
  const f = await fixture("after-stop");
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const controller = new AbortController();
  const done = f.prompt({ signal: controller.signal });
  await until(() => f.starts.length === 1);
  await flush();
  controller.abort();
  await assert.rejects(done, { name: "AbortError" });
  await until(() => f.drains.length === 1);
  const final = await f.finish();
  assert.equal(final.modelStopped, undefined);
  assert.deepEqual(f.records, []);
  assert.deepEqual(f.observations, []);
});

for (const mode of ["sdk-failure", "duplicate-result"] as const)
  test("Claude direct: one checkpoint per native request " + mode, async t => {
    const f = await fixture(mode);
    const now = Date.now();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
    await f.prompt({ deadlineAt: now + 1000 });
    const final = await f.finish();
    const attempts = mode === "sdk-failure" ? 2 : 1;
    assert.deepEqual(f.observations, [{ version: 1, category: "busy", status: 503, at: now,
      replaySafe: false, stopReason: "unsafe", attempts }]);
    assert.deepEqual(f.closesAtObservation, [0]);
    assert.equal(final.modelFailure.attempts, attempts);
    assert.equal(f.starts.length, 1);
  });
