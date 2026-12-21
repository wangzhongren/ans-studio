import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERIFIER_TOOL_NAMES, type RuntimeProviderOptions, type SessionEvent } from "../../src/model/runtime.ts";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { createPiRuntimeAdapter } from "../../src/provider/pi/session.ts";
import { makeGate, makeRole } from "./fixtures.ts";

const verifier = { ...makeRole(), kind: "built-in-governance" as const, id: "verifier" };
const binding = { version: 2 as const, projectId: "p", taskId: "t", revisionId: null,
  candidateId: "c", jobId: "j", attempt: 1 };
const page = { id: "source", items: ["AC1"] };
const args = [
  page, { ...page, query: "needle" }, { ...page, line: 2 }, { ...page, channel: "stdout" },
  {}, { id: "AC1", status: "pass", detail: "checked", refs: [{ id: "r2", use: "implementation" }] },
  { summary: "verified" },
];
function sse(index?: number, interrupted = false) {
  const events = [
    { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "local",
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    ...(index === undefined ? [] : [
      { type: "content_block_start", index: 0, content_block: index < 0 ? { type: "text", text: "" }
        : { type: "tool_use", id: "native_" + index, name: VERIFIER_TOOL_NAMES[index], input: {} } },
      { type: "content_block_delta", index: 0, delta: index < 0 ? { type: "text_delta", text: "Ask again" }
        : { type: "input_json_delta", partial_json: JSON.stringify(args[index]) } },
      { type: "content_block_stop", index: 0 },
    ]),
    { type: "message_delta", delta: { stop_reason: index !== undefined && index >= 0 ? "tool_use" : "end_turn",
      stop_sequence: null }, usage: { output_tokens: 4 } },
    ...interrupted ? [] : [{ type: "message_stop" }],
  ];
  return new Response(events.map(e => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

interface Wire {
  tools?: { name: string; type?: string }[];
  messages: { role: string; content: { type: string; tool_use_id?: string; content?: string }[] }[];
}

// Actual Service, Pi adapter, SDK, Anthropic serialization. Replace fetch
// with a local response, never connect to a gateway or expose request headers.
async function run(t: TestContext, mode: "normal" | "interrupt" | "cancel" | "unbound" | "denied" | "missing") {
  const root = mkdtempSync(join(tmpdir(), "pi-verifier-"));
  const env = { ANTHROPIC_AUTH_TOKEN: "offline-fixture", ANS_PI_SERVER_TOOLS: "web_search,web_fetch" };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const trace: string[] = [], wire: Wire[] = [], events: SessionEvent[] = [];
  const bound = mode !== "unbound";
  const complete = mode === "normal";
  t.mock.method(globalThis, "fetch", async (input: Request) => {
    const body = await input.json() as Wire;
    const n = wire.push(body) - 1;
    trace.push("wire/" + n);
    if (!bound) return sse(-1);
    if (complete) return sse(n === 8 ? undefined : n - 1);
    if (n === 0) return sse(2);
    return sse(undefined, mode === "interrupt");
  });
  const session = await createRuntimeAdapter({
    projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
    directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: bound ? binding : undefined,
    modelId: "local", baseUrl: "http://127.0.0.1:1/", providerId: "ans-gateway",
    providerFactories: { pi(options) {
      if (mode === "missing") {
        // Lose the result between handler and serialization in the real SDK.
        return createWithMissingEcho(options);
      }
      return createPiRuntimeAdapter(options);
    } },
  }).bindRole(verifier);
  t.after(async () => { await session.dispose(); rmSync(root, { recursive: true, force: true }); });
  assert.ok(session.nativeSessionId);
  const id = session.nativeSessionId;
  const consume = (async () => {
    let settled = 0;
    for await (const event of session.events()) {
      events.push(event);
      if (event.verifier) {
        const { phase, requestId, callId } = event.verifier;
        trace.push(phase + "/" + callId);
        if (phase === "request") {
          if (mode === "cancel") await session.abort!();
          const sent = session.respondVerifier!({ requestId, ok: mode !== "denied", message: "echo-" + callId });
          assert.equal(sent, mode !== "cancel");
        }
      }
      if (event.kind === "settled" && ++settled === (complete ? 2 : 1)) break;
    }
  })();
  const first = session.prompt("verify");
  if (mode === "cancel" || mode === "interrupt") await first.catch(() => {});
  else await first;
  if (complete) await session.prompt("continue");
  await consume;
  assert.equal(session.nativeSessionId, id);
  assert.equal(session.contextSource, "in-memory");
  const names = (body: Wire) => (body.tools ?? []).map(tool => tool.name);
  t.diagnostic(JSON.stringify({ mode, id, tools: names(wire[0]), trace,
    results: wire.map(body => body.messages.at(-1)?.content).slice(complete ? 2 : 1),
    outcomes: events.filter(event => event.kind === "settled").map(event => event.detail) }));
  for (const body of wire) {
    assert.deepEqual(names(body).sort(), bound ? [...VERIFIER_TOOL_NAMES].sort() : []);
    assert.ok(body.tools?.every(tool => !tool.type) ?? true);
    assert.doesNotMatch(JSON.stringify(body), /verifierReplyId/);
  }
  return { events, wire, trace };
}

async function createWithMissingEcho(options: RuntimeProviderOptions) {
  const pi = await import("@earendil-works/pi-coding-agent");
  const { createRealPiRuntimeAdapter } = await import("../../src/common/pi-adapter/real-adapter.ts");
  return createRealPiRuntimeAdapter(options, { loadPi: async () => ({
    ...pi,
    async createAgentSession(input) {
      const read = input?.customTools?.find(tool => tool.name === "verify_read");
      assert.ok(read);
      const execute = read.execute.bind(read);
      read.execute = async (...params) => ({ ...await execute(...params), content: [] });
      return pi.createAgentSession(input);
    },
  }) });
}

test("real Pi SDK sends all seven tools, retains follow-up context and confirms actual results before the next tool", { timeout: 30000 }, async t => {
  const { events, wire, trace } = await run(t, "normal");
  assert.equal(wire.length, 9);
  assert.match(JSON.stringify(wire[1].messages), /Ask again/);
  const expected = ["wire/0", "wire/1"];
  for (const [index, tool] of VERIFIER_TOOL_NAMES.entries()) {
    const callId = "native_" + index;
    const request = events.find(e => e.verifier?.callId === callId)?.verifier;
    assert.deepEqual(request?.binding, binding);
    assert.equal(request?.tool, tool);
    assert.deepEqual(request?.args, args[index]);
    const result = wire[index + 2].messages.at(-1)!.content[0];
    assert.equal(result.tool_use_id, callId);
    assert.equal(result.content, "echo-" + callId);
    expected.push("request/" + callId, "wire/" + (index + 2), "delivered/" + callId);
  }
  assert.deepEqual(trace, expected);
  assert.equal((events.at(-1)?.detail as { outcome: string }).outcome, "completed");
  assert.doesNotMatch(JSON.stringify(events), /echo-native|verifierReplyId/);
});

for (const mode of ["cancel", "interrupt", "unbound", "denied", "missing"] as const) {
  test("real Pi SDK refuses to confirm delivery: " + mode, { timeout: 30000 }, async t => {
    const { events, wire } = await run(t, mode);
    assert.equal(events.filter(event => event.verifier?.phase === "request").length, mode === "unbound" ? 0 : 1);
    assert.equal(events.filter(event => event.verifier?.phase === "delivered").length, 0);
    if (mode === "interrupt") {
      assert.ok(wire.length >= 2); // the SDK may retry an incomplete stream
      assert.equal((events.at(-1)?.detail as { outcome: string }).outcome, "failed");
    } else {
      assert.equal(wire.length, mode === "unbound" || mode === "cancel" ? 1 : 2);
    }
    if (mode === "missing") assert.equal(wire[1].messages.at(-1)!.content[0].content, "");
  });
}

test("Pi rejects unbound, partial, duplicate, mixed, wrong-role and non-confirmable verifier tools before startup", async t => {
  const { createRealPiRuntimeAdapter } = await import("../../src/common/pi-adapter/real-adapter.ts");
  const { createInteractionGate } = await import("../../src/common/pi-adapter/timeout.ts");
  const tools = VERIFIER_TOOL_NAMES.map(name => ({
    name, description: name, executionMode: "sequential" as const, inputSchema: { type: "object" },
    async handler() { throw new Error("not reachable"); }, confirmVerifierDelivery: () => true,
  }));
  const options: RuntimeProviderOptions = {
    runtime: "pi", projectRoot: tmpdir(), skillRoot: tmpdir(), tools,
    verifierSession: true, interactionGate: createInteractionGate(), currentTurnId: () => "turn",
  };
  const rejects = async (patch: Partial<RuntimeProviderOptions>, role = verifier) => {
    await assert.rejects(createRealPiRuntimeAdapter({ ...options, ...patch }).bindRole(role), /Pi verifier/);
  };
  await rejects({ verifierSession: undefined });
  await rejects({ tools: tools.slice(1) });
  await rejects({ tools: [...tools.slice(1), tools[1]] });
  await rejects({ tools: [...tools.slice(1), { ...tools[0], name: "read_file" }] });
  await rejects({ tools: [...tools.slice(1), { ...tools[0], confirmVerifierDelivery: undefined }] });
  await rejects({ judgeMode: true });
  await rejects({}, { ...verifier, id: "chief" });
  t.diagnostic("seven invalid verifier bindings rejected before SDK loading");
});
