import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { createPiRuntimeAdapter } from "../../src/provider/pi/session.ts";
import { createRealPiRuntimeAdapter } from "../../src/common/pi-adapter/real-adapter.ts";
import { configureDiagnostics, disposeDiagnostics, flushDiagnostics } from "../../src/common/shared/diagnostics.ts";
import { isRuntimeModelFailure, type RuntimeModelFailure, type RuntimeModelRecovery, type SessionEvent } from "../../src/model/runtime.ts";
import { deny, neutralProjectRoot, role } from "../runtime-core/fixtures.ts";

const sentinel = "private-fixture.invalid";
const secret = "Bearer fixture https://" + sentinel + "/private/prompt";
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
async function until(ok: () => boolean) {
  for (let i = 0; i < 10000; i++) {
    if (ok()) return;
    await flush();
  }
  assert.fail("Pi did not reach expected phase");
}

function sse(tool = false) {
  const frames = [
    { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "local",
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: tool
      ? { type: "tool_use", id: "call_1", name: "read_file", input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: tool
      ? { type: "input_json_delta", partial_json: JSON.stringify({ path: "missing" }) } : { type: "text_delta", text: "done" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  return new Response(frames.map(frame => "event: " + frame.type + "\ndata: " + JSON.stringify(frame) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

async function fixture(t: TestContext, mode: string) {
  const root = await neutralProjectRoot();
  const logs = join(root.root, "diagnostics");
  configureDiagnostics({ directory: logs });
  const starts: number[] = [], events: SessionEvent[] = [], records: RuntimeModelFailure[] = [], turns: string[] = [];
  const inputs: unknown[] = [];
  const release = Promise.withResolvers<void>();
  let running = 0, maxActive = 0, aborted = 0;
  const saved = process.env.ANTHROPIC_AUTH_TOKEN;
  process.env.ANTHROPIC_AUTH_TOKEN = "offline-fixture";
  t.after(async () => {
    if (saved === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
    else process.env.ANTHROPIC_AUTH_TOKEN = saved;
    await disposeDiagnostics();
    await root.cleanup();
  });
  t.mock.method(globalThis, "fetch", async (request: Request) => {
    const body = await request.json() as { messages: unknown[] };
    inputs.push(body.messages);
    const n = starts.push(Date.now());
    if (mode === "five" && n === 6 || mode === "history" && n === 1) return sse();
    if (mode === "tool" && n === 1) return sse(true);
    if (mode === "first-byte" || mode === "hung") return new Promise<Response>((_, reject) => {
      request.signal.addEventListener("abort", () => { aborted++; if (mode !== "hung") reject(new Error(secret)); }, { once: true });
    });
    if (mode === "idle") return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode(": ping\n\n"));
        request.signal.addEventListener("abort", () => { aborted++; stream.error(new Error(secret)); }, { once: true });
      },
    }), { headers: { "content-type": "text/event-stream" } });
    if (["offline", "connection", "unknown"].includes(mode))
      throw Object.assign(new Error(secret), { code: mode === "offline" ? "ENETDOWN" : mode === "connection" ? "ECONNRESET" : secret });
    const status = mode === "auth" ? 401 : mode === "configuration" ? 400 : mode === "permanent" ? 451
      : mode === "quota" || mode === "rate-limit" ? 429 : 503;
    return Response.json({ error: { type: mode === "quota" ? "insufficient_quota" : "api_error", message: secret } },
      { status, headers: mode === "rate-limit" ? { "retry-after": "70" } : {} });
  });
  const sdk = await import("@earendil-works/pi-coding-agent");
  const session = await createRuntimeAdapter({
    projectRoot: root.root, skillRoot: root.root, runtime: "pi", gate: deny, persistSession: false,
    directDeliveryReadOnly: mode === "verifier" ? "snapshot" : "project",
    ...(mode === "verifier" && { verifierSession: { version: 3, projectId: "project", taskId: "task", revisionId: null,
      candidateId: "candidate", jobId: "job", attempt: 1, rule: 3, teamId: "group", contractDigest: "fixture",
      ackRule: 1, receiptRule: 1, feedbackRule: 1 } as const }),
    modelId: "local", providerId: "ans-gateway", baseUrl: "http://127.0.0.1:1/",
    requestFirstByteTimeoutMs: 100, requestIdleTimeoutMs: 100,
    providerFactories: { pi: options => mode === "history" ? createPiRuntimeAdapter(options)
      : createRealPiRuntimeAdapter(options, { loadPi: async () => ({
        ...sdk, async createAgentSession(input) {
          const result = await sdk.createAgentSession(input);
          const raw = result.session.prompt.bind(result.session);
          result.session.prompt = async (...args) => {
            assert.equal(result.session.autoRetryEnabled, false);
            assert.equal(result.session.autoCompactionEnabled, false);
            maxActive = Math.max(maxActive, ++running);
            try {
              await raw(...args);
              if (mode === "pending") await release.promise;
              if (mode === "cleanup") throw Object.assign(new Error(secret), { name: secret });
            } finally { running--; }
          };
          if (mode === "cleanup") result.session.abort = async () => { throw new Error(secret); };
          return result;
        },
      }) }) },
  }).bindRole({ ...role(mode === "verifier" ? "verifier" : "chief"), kind: "built-in-governance" });
  const consume = (async () => { for await (const event of session.events()) events.push(event); })();
  t.after(async () => { release.resolve(); await session.dispose(); await consume; });
  const prompt = (patch: Partial<RuntimeModelRecovery> = {}) => session.prompt("same packet", {
    onTurnStarted: ({ turnId }) => turns.push(turnId),
    modelRecovery: { isCurrent: () => true, onFailure: fact => { records.push(fact); }, ...patch },
  });
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  async function finish() {
    await flushDiagnostics();
    const diagnosticText = (await Promise.all((await readdir(logs)).map(name => readFile(join(logs, name), "utf8")))).join("");
    assert.ok(!diagnosticText.includes(sentinel));
    assert.ok(!JSON.stringify({ records, events, inputs }).includes(sentinel));
    assert.ok(records.every(isRuntimeModelFailure));
    assert.equal(maxActive, mode === "history" ? 0 : 1);
    assert.equal(running, 0);
    assert.equal(turns.length, mode === "history" ? 2 : 1);
    assert.equal(events.filter(event => event.kind === "settled").length, turns.length);
    const detail = events.at(-1)!.detail as { outcome: string; modelFailure: RuntimeModelFailure; modelStopped?: true };
    assert.deepEqual(detail.modelFailure, records.at(-1));
    console.log(mode, "offsets", starts.map(at => at - now), "aborted", aborted, detail.outcome, detail.modelFailure);
    return detail;
  }
  return { inputs, starts, events, records, prompt, finish, now, release, aborted: () => aborted };
}

test("Pi direct: five failures, same messages, one turn, no overlap, one terminal", async t => {
  const f = await fixture(t, "five");
  const done = f.prompt();
  for (let i = 0; i < 5; i++) {
    await until(() => f.records.length >= i + 1);
    assert.equal(f.records[i].stopReason, "retrying");
    assert.equal(f.events.some(event => event.kind === "settled"), false);
    t.mock.timers.tick(1000 * 2 ** i - 1);
    await flush();
    assert.equal(f.starts.length, i + 1);
    t.mock.timers.tick(1);
  }
  await done;
  const result = await f.finish();
  assert.deepEqual(f.starts.map(at => at - f.now), [0, 1000, 3000, 7000, 15000, 31000]);
  assert.deepEqual(f.inputs, Array(6).fill(f.inputs[0]));
  assert.equal(result.outcome, "completed");
  assert.equal(result.modelFailure.stopReason, "recovered");
  assert.equal(result.modelFailure.attempts, 6);
  assert.equal(result.modelFailure.status, 503);
});

test("Pi direct: cancellation interrupts backoff", async t => {
  const f = await fixture(t, "cancel");
  const controller = new AbortController();
  const done = f.prompt({ signal: controller.signal });
  await until(() => f.records.length > 0);
  controller.abort();
  await assert.rejects(done, { name: "AbortError" });
  assert.equal((await f.finish()).modelFailure.stopReason, "cancelled");
  assert.equal(f.starts.length, 1);
});

for (const [mode, category, stop] of [
  ["auth", "auth", "permanent"], ["quota", "quota", "permanent"], ["configuration", "configuration", "permanent"],
  ["permanent", "permanent", "permanent"], ["rate-limit", "rate-limit", "deadline"], ["offline", "offline", "deadline"],
  ["connection", "connection", "deadline"], ["unknown", "unknown", "unknown"], ["history", "busy", "deadline"],
  ["first-byte", "first-byte", "deadline"], ["idle", "idle", "deadline"], ["tool", "busy", "unsafe"],
  ["pending", "busy", "deadline"], ["cleanup", "busy", "unsafe"],
  ["verifier", "busy", "deadline"], ["hung", "first-byte", "unsafe"],
] as const) test("Pi direct: " + mode, async t => {
  const f = await fixture(t, mode);
  if (mode === "history") await f.prompt();
  const done = f.prompt({ deadlineAt: f.now + (mode === "rate-limit" ? 60000 : stop === "deadline" ? 1000 : 600000) });
  if (mode === "first-byte" || mode === "idle" || mode === "pending" || mode === "hung") {
    await until(() => f.starts.length === 1);
    for (let i = 0; i < 12; i++) await flush();
    if (mode === "pending") {
      assert.equal(f.records.length, 0);
      assert.ok(!f.events.some(e => e.kind === "settled"));
      f.release.resolve();
    } else {
      t.mock.timers.tick(100);
      assert.equal(f.aborted(), 1);
      if (mode === "hung") t.mock.timers.tick(900);
    }
  }
  await done;
  const { modelFailure, modelStopped } = await f.finish();
  assert.equal(modelFailure.category, category);
  assert.equal(modelFailure.stopReason, stop);
  assert.equal(f.starts.length, mode === "history" || mode === "tool" ? 2 : 1);
  if (mode === "tool") assert.equal(f.events.filter(e => e.kind === "tool_call").length, 1);
  if (mode === "cleanup" || mode === "hung") assert.equal(modelStopped, undefined);
  if (mode === "verifier") assert.ok(!f.events.some(event => event.verifierReview || event.verifier));
  if (mode === "history") assert.match(JSON.stringify(f.inputs[1]), /done/);
});
