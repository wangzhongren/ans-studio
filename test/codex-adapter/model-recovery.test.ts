import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as flush } from "node:timers/promises";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { createCodexRuntimeAdapter, type CodexEngineFactory } from "../../src/provider/codex/session.ts";
import { isRuntimeModelFailure, type RuntimeModelFailure, type RuntimeModelRecovery, type SessionEvent } from "../../src/model/runtime.ts";
import { configureDiagnostics, disposeDiagnostics, flushDiagnostics } from "../../src/common/shared/diagnostics.ts";
import { deny, neutralProjectRoot, role } from "../runtime-core/fixtures.ts";
import { FakeEngine } from "./fixtures.ts";

const sentinel = "private-fixture.invalid";
const message = "Bearer synthetic https://" + sentinel + "/private/prompt HTTP 503";
const packet = "same input";
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 20000; i++) {
    if (ready()) return;
    await flush();
  }
  assert.fail("expected controlled phase");
};
type Wire = "chat" | "responses";
type Mode = "five" | "cancel" | "busy" | "auth" | "quota" | "refusal" | "configuration" | "unknown"
  | "rate-limit" | "offline" | "connection" | "tool" | "output" | "history" | "sdk" | "missing" | "cleanup" | "first-byte" | "idle";

async function fixture(wireApi: Wire, mode: Mode, verifier = false) {
  const root = await neutralProjectRoot();
  const logs = join(root.root, "diagnostics");
  configureDiagnostics({ directory: logs });
  await writeFile(join(root.root, "data.txt"), "fixture read");
  const records: RuntimeModelFailure[] = [], starts: number[] = [], events: SessionEvent[] = [], turns: string[] = [];
  const engines: FakeEngine[] = [], inputs: string[] = [];
  const status = mode === "auth" ? 401 : mode === "configuration" ? 400 : mode === "refusal" ? 451
    : mode === "rate-limit" || mode === "quota" ? 429 : 503;
  const code = mode === "quota" ? "insufficient_quota" : mode === "connection" ? "ECONNRESET"
    : mode === "offline" ? "ENETDOWN" : undefined;
  const unstructured = ["offline", "connection", "unknown"].includes(mode);
  const success = (n: number) => mode === "five" && n === 6 || mode === "history" && n === 1;
  let calls = 0, active = 0, maximum = 0, ready = false;
  const start = () => { maximum = Math.max(maximum, ++active); return starts.push(Date.now()); };
  const engineFactory: CodexEngineFactory = async input => {
    const engine = new FakeEngine(input, { mcpServers: [] });
    engine.nativeId += "-" + engines.push(engine);
    const request = engine.request.bind(engine);
    if (mode === "cleanup") engine.close = async () => { throw new Error(message); };
    engine.request = async (method, args) => {
      const result = await request(method, args);
      if (method === "config/read") {
        const { config } = result as { config: { features: Record<string, boolean> } };
        for (const flag of input.configOverrides) {
          const match = /^features\.(\w+)=false$/.exec(flag);
          if (match) config.features[match[1]!] = false;
        }
      }
      if (method === "turn/interrupt") active--;
      if (method !== "turn/start") return result;
      const n = start();
      inputs.push(JSON.stringify(args.input));
      setImmediate(async () => {
        engine.event("item/completed", { type: "userMessage", content: [{ type: "text", text: packet }] });
        if (mode === "idle") engine.reasoningDelta("item/agentMessage/delta", { delta: "partial" });
        if (mode === "first-byte" || mode === "idle") { ready = true; return; }
        if (mode === "tool") {
          const response = await engine.call("read_file", { path: "data.txt" });
          if (response.success === true) calls++;
        }
        if (mode === "output" || success(n)) engine.message("visible");
        active--;
        if (success(n)) return engine.finish();
        const error = { message, code, ...(!unstructured && { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: status } } }),
          ...(mode === "rate-limit" && { retryAfterMs: 700000 }) };
        for (const notify of engine.listeners) {
          notify("error", { threadId: engine.nativeId, turnId: engine.turnId, error, willRetry: mode === "sdk" });
          if (mode !== "missing" && mode !== "sdk")
            notify("turn/completed", { threadId: engine.nativeId, turn: { id: engine.turnId, status: "failed", error } });
        }
        ready = true;
      });
      return result;
    };
    return engine;
  };
  const chatFetch: typeof fetch = async (_url, init) => {
    const n = start();
    inputs.push(String(init?.body));
    try {
      if (mode === "first-byte" || mode === "idle") {
        ready = true;
        const stop = new Promise<never>((_, reject) => init!.signal!.addEventListener("abort", () => reject(new Error(message)), { once: true }));
        if (mode === "idle") return new Response(new ReadableStream({
          start(controller) { void stop.catch(error => controller.error(error)); },
        }));
        return await stop;
      }
      if (unstructured) throw Object.assign(new Error(message), { cause: { code } });
      if (success(n)) return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "visible" } }] });
      if ((mode === "tool" || mode === "output") && n === 1)
        return Response.json({ choices: [{ message: { content: mode === "output" ? "visible" : null,
          tool_calls: [{ type: "function", id: "one", function: { name: "ans_read_file", arguments: '{"path":"data.txt"}' } }] } }] });
      if ((mode === "tool" || mode === "output") && inputs.at(-1)!.includes("fixture read")) calls++;
      return Response.json({ error: { code, message } }, { status, headers: mode === "rate-limit" ? { "Retry-After": "700" } : {} });
    } finally { active--; }
  };
  const adapter = createRuntimeAdapter({
    runtime: "codex", projectRoot: root.root, skillRoot: root.root, gate: deny,
    requestFirstByteTimeoutMs: 100, requestIdleTimeoutMs: 100,
    directDeliveryReadOnly: verifier ? "snapshot" : "project",
    ...(verifier && { verifierSession: { version: 3, projectId: "project", taskId: "task", revisionId: null,
      candidateId: "candidate", jobId: "job", attempt: 1, rule: 3, teamId: "group", contractDigest: "fixture",
      ackRule: 1, receiptRule: 1, feedbackRule: 1 } as const }),
    providerFactories: { codex: opts => createCodexRuntimeAdapter({
      ...opts, wireApi, modelId: "fixture", env: { CODEX_API_KEY: "synthetic-fixture" }, engineFactory, chatFetch,
    }) },
  });
  const session = await adapter.bindRole({ ...role(verifier ? "verifier" : "chief"), kind: "built-in-governance" });
  const drain = (async () => { for await (const event of session.events()) events.push(event); })();
  const prompt = (patch: Partial<RuntimeModelRecovery> = {}) => session.prompt(packet, {
    onTurnStarted: ({ turnId }) => turns.push(turnId),
    modelRecovery: { isCurrent: () => true, onFailure: fact => { records.push(fact); }, ...patch },
  });
  const finish = async () => {
    try { await session.dispose(); } catch (error) {
      assert.equal(mode, "cleanup");
      assert.ok(!String(error).includes(sentinel));
    }
    await drain;
    await flushDiagnostics();
    await disposeDiagnostics();
    const diagnostics = (await Promise.all((await readdir(logs)).map(name => readFile(join(logs, name), "utf8")))).join("");
    await root.cleanup();
    assert.ok(diagnostics.includes("request.recovery"));
    assert.ok(!diagnostics.includes(sentinel) && !JSON.stringify({ events, records }).includes(sentinel));
    assert.equal(maximum, 1);
    assert.equal(turns.length, mode === "history" ? 2 : 1);
    assert.equal(events.filter(event => event.kind === "settled").length, turns.length);
    assert.equal(events.filter(event => (event.detail as {source?:string})?.source === "prompt-input").length, turns.length);
    assert.ok(records.length && records.every(isRuntimeModelFailure));
    for (const engine of engines) assert.ok(engine.input.configOverrides.some(x => x.includes("request_max_retries=0,stream_max_retries=0")));
    const detail = events.at(-1)!.detail as { outcome: string; modelFailure: RuntimeModelFailure; modelStopped?: true };
    assert.deepEqual(detail.modelFailure, records.at(-1));
    console.log(wireApi, mode, "requests", starts.length, "tools", calls, detail.outcome, detail.modelFailure);
    if (mode === "tool" || mode === "output" && wireApi === "chat") assert.equal(calls, 1);
    return detail;
  };
  return { starts, prompt, finish, records, events, engines, inputs, ready: () => ready };
}

for (const wire of ["responses", "chat"] as const) {
  test("Codex direct " + wire + " five failures then success, one input and one terminal", async t => {
    const f = await fixture(wire, "five");
    const now = Date.now();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
    const work = f.prompt();
    for (let i = 0; i < 5; i++) {
      await until(() => f.records.length === i + 1);
      assert.equal(f.records[i]!.stopReason, "retrying");
      assert.ok(f.engines.every(e => e.closed));
      assert.ok(!f.events.some(e => e.kind === "settled"));
      t.mock.timers.tick(1000 * 2 ** i - 1);
      await flush();
      assert.equal(f.starts.length, i + 1);
      t.mock.timers.tick(1);
    }
    await work;
    const result = await f.finish();
    const offsets = f.starts.map(at => at - now);
    console.log(wire, offsets);
    assert.deepEqual(offsets, [0, 1000, 3000, 7000, 15000, 31000]);
    assert.equal(new Set(f.inputs).size, 1);
    assert.equal(result.outcome, "completed");
    assert.equal(result.modelFailure.attempts, 6);
    assert.equal(result.modelFailure.stopReason, "recovered");
    assert.equal(result.modelFailure.status, 503);
    assert.equal(f.events.filter(e => e.summary === "visible" && e.recoveryAttempt === 6).length, 1);
  });

  test("Codex direct " + wire + " cancellation interrupts wait", async t => {
    const f = await fixture(wire, "cancel");
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const controller = new AbortController();
    const work = f.prompt({ signal: controller.signal });
    await until(() => f.records.length > 0);
    controller.abort();
    await assert.rejects(work, { name: "AbortError" });
    assert.equal((await f.finish()).modelFailure.stopReason, "cancelled");
    assert.equal(f.starts.length, 1);
  });

  for (const [mode, category, stop] of [
    ["busy", "busy", "deadline"], ["auth", "auth", "permanent"], ["quota", "quota", "permanent"],
    ["refusal", "permanent", "permanent"], ["configuration", "configuration", "permanent"],
    ["offline", "offline", "deadline"], ["connection", "connection", "deadline"], ["unknown", "unknown", "unknown"],
    ["first-byte", "first-byte", "deadline"], ["idle", "idle", wire === "chat" ? "deadline" : "unsafe"],
    ["rate-limit", "rate-limit", "deadline"], ["tool", "busy", "unsafe"], ["output", "busy", "unsafe"],
    ["sdk", "busy", "unsafe"], ["missing", "busy", "unsafe"], ["cleanup", "busy", "unsafe"], ["history", "busy", "unsafe"],
  ] as const) {
    if (wire === "chat" && ["sdk", "missing", "cleanup", "history"].includes(mode)) continue;
    test("Codex direct " + wire + " " + mode, async t => {
      const f = await fixture(wire, mode);
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
      if (mode === "history") await f.prompt();
      const work = f.prompt({ deadlineAt: Date.now() + (mode === "rate-limit" || stop === "unsafe" ? 600000 : 1000) });
      if (mode === "first-byte" || mode === "idle" || mode === "missing") {
        await until(f.ready);
        await flush();
        t.mock.timers.tick(mode === "missing" ? 750 : 100);
      }
      await work;
      const { modelFailure, modelStopped } = await f.finish();
      assert.equal(modelFailure.category, category);
      assert.equal(modelFailure.stopReason, stop);
      assert.equal(modelFailure.attempts, 1);
      assert.equal(f.starts.length, mode === "history" || wire === "chat" && ["tool", "output"].includes(mode) ? 2 : 1);
      if (stop === "unsafe") assert.equal(modelFailure.replaySafe, false);
      if (["missing", "sdk", "cleanup", "tool"].includes(mode)) assert.equal(modelStopped, undefined);
      if (mode === "busy") assert.equal(modelStopped, true);
    });
  }
  test("Codex verifier " + wire + " initial error gives no receipt and can retry once before deadline", async t => {
    const f = await fixture(wire, "busy", true);
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const work = f.prompt({ deadlineAt: Date.now() + 2000 });
    await until(() => f.records.length > 0);
    assert.equal(f.records[0]!.stopReason, "retrying");
    t.mock.timers.tick(1000);
    await work;
    assert.equal((await f.finish()).modelFailure.stopReason, "deadline");
    assert.equal(f.starts.length, 2);
    assert.ok(!f.events.some(event => event.verifierReview));
  });
}
