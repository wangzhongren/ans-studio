import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_REJECTION_MESSAGE,
  type RuntimeProviderOptions, type SessionEvent, type VerifierReviewEvent } from "../../src/model/runtime.ts";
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
  const transport = { confirmPrompt: () => true, reject: () => true };
  const reviewTools = tools.filter(tool => VERIFIER_REVIEW_TOOL_NAMES.some(name => name === tool.name));
  await rejects({ verifierReview: transport });
  await rejects({ tools: reviewTools });
  await rejects({ tools: reviewTools, verifierReview: transport, verifierSession: undefined });
  await rejects({ tools: reviewTools, verifierReview: { ...transport, reject: undefined } as unknown as typeof transport });
  await rejects({ tools: reviewTools.slice(1), verifierReview: transport });
  t.diagnostic("v3 mixed, absent and incomplete transport/tool sets rejected before startup");
  t.diagnostic("seven invalid verifier bindings rejected before SDK loading");
});

const reviewBinding = { ...binding, version: 3 as const };
const promptOne = '检查第一项。\n{"packet":{"id":"AC1","ref":"ref1"}}';
const nextPacket = '{"accepted":"AC1","packet":{"id":"AC2","ref":"ref2"}}';
const promptTwo = '检查第二项。\n{"packet":{"id":"AC2","ref":"ref2"}}';
const firstDecision = { ...args[5], refs: [{ id: "ref1", use: "implementation" }] };
const secondDecision = { id: "AC2", status: "blocked", detail: "Conflicting requirements. Decide priority.",
  refs: [{ id: "ref2", use: "evidence" }] };
type ToolUse = [string, string, object];
const firstSubmit: ToolUse = ["save1", "verify_submit", firstDecision];
const secondSubmit: ToolUse = ["save2", "verify_submit", secondDecision];
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

function batch(...calls: ToolUse[]) {
  const events = [
    { type: "message_start", message: { id: "review", type: "message", role: "assistant", model: "local",
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, output_tokens: 1 } } },
    ...calls.flatMap(([id, name, input], index) => [
      { type: "content_block_start", index, content_block: { type: "tool_use", id, name, input: {} } },
      { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 100 } },
    { type: "message_stop" },
  ];
  return new Response(events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

type Scenario = "mixed" | "rotate" | "fresh" | "echo" | "altered" | "missing" | "interrupt" | "cancel"
  | "tampered-result" | "lost-result" | "broken-stream" | "empty" | "unavailable";

// Inject failures before serialization. The SDK and the HTTP request observed by
// the adapter remain real. A local display message never reaches the provider.
async function faultedReview(options: RuntimeProviderOptions, mode: Scenario) {
  const pi = await import("@earendil-works/pi-coding-agent");
  const { createRealPiRuntimeAdapter } = await import("../../src/common/pi-adapter/real-adapter.ts");
  return createRealPiRuntimeAdapter(options, { loadPi: async () => ({
    ...pi,
    async createAgentSession(input) {
      if (mode === "tampered-result" || mode === "lost-result") {
        const tool = input?.customTools?.find(tool => tool.name === "verify_submit");
        assert.ok(tool);
        const execute = tool.execute.bind(tool);
        tool.execute = async (...params) => ({ ...await execute(...params),
          content: mode === "lost-result" ? [] : [{ type: "text", text: nextPacket + "!" }] });
      }
      const result = await pi.createAgentSession(input);
      const session = result.session;
      const send = session.prompt.bind(session);
      if (mode === "echo") session.prompt = text =>
        session.sendCustomMessage({ customType: "local-echo", content: text, display: true });
      if (mode === "altered") session.prompt = text => send(text + "!");
      if (mode === "missing") session.prompt = () => send("AC1");
      return result;
    },
  }) });
}

async function reviewRun(t: TestContext, mode: Scenario) {
  const root = mkdtempSync(join(tmpdir(), "pi-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({ ANTHROPIC_AUTH_TOKEN: "offline-fixture", ANS_PI_SERVER_TOOLS: "web_fetch" })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const wire: Wire[] = [], trace: string[] = [], reviews: VerifierReviewEvent[] = [], events: SessionEvent[] = [];
  const prompt = mode === "fresh" ? promptTwo : promptOne;
  t.mock.method(globalThis, "fetch", async (request: Request) => {
    const body = await request.json() as Wire;
    const index = wire.push(body) - 1;
    trace.push("wire/" + index);
    if (mode === "unavailable") return Response.json({ type: "error", error: { type: "overloaded_error", message: "offline" } }, { status: 503 });
    if (mode === "interrupt" || (mode === "broken-stream" && index > 0)) return sse(undefined, true);
    if (mode === "mixed") {
      if (index === 0) return batch(["unknown", "run_shell", { command: "private-input" }],
        ["invalid", "verify_search", { id: "private-input" }], firstSubmit,
        ["early", "verify_submit", secondDecision], ["malformed", "verify_submit", { id: "private-input" }]);
      if (index === 1) return batch(["page", "verify_read", { ...page, items: ["AC2"] }]);
      if (index === 2) return batch(secondSubmit);
      return sse();
    }
    if (mode === "empty") return sse(-1);
    if (index === 0) return batch(mode === "fresh" ? secondSubmit : firstSubmit);
    if (index === 1 && (mode === "tampered-result" || mode === "lost-result")) return batch(secondSubmit);
    return sse();
  });
  const session = await createRuntimeAdapter({
    projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
    directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: reviewBinding,
    modelId: "local", baseUrl: "http://127.0.0.1:1/", providerId: "ans-gateway",
    providerFactories: { pi(options) {
      if (["echo", "altered", "missing", "tampered-result", "lost-result"].includes(mode))
        return faultedReview(options, mode);
      return createPiRuntimeAdapter(options);
    } },
  }).bindRole(verifier);
  t.after(() => session.dispose());
  const id = session.nativeSessionId;
  assert.ok(id);
  assert.equal(session.contextSource, "in-memory");
  const turns: string[] = [];
  const consume = (async () => {
    let settled = 0;
    for await (const event of session.events()) {
      events.push(event);
      const review = event.verifierReview;
      if (review) {
        reviews.push(review);
        trace.push(review.phase === "prompt" ? "prompt" : review.phase + "/" + review.callId);
        if (review.phase === "request") {
          if (mode === "cancel") await session.abort!();
          const message = { save1: nextPacket, page: "page-2", save2: "stop" }[review.callId] ?? "unexpected";
          const answer = session.respondVerifier!({ requestId: review.requestId, ok: true,
            message: mode === "rotate" ? '{"accepted":"AC1","rotate":true}' : message });
          assert.equal(answer, mode !== "cancel");
        }
      }
      if (event.kind === "settled" && ++settled === (mode === "empty" ? 2 : 1)) break;
    }
  })();
  const send = (text: string) => session.prompt(text, { onTurnStarted: event => { turns.push(event.turnId); } });
  const result = await Promise.allSettled([send(prompt)]);
  if (mode === "empty") await send("continue");
  await consume;
  const firstText = (wire[0]?.messages.at(-1)?.content[0] as { text?: string } | undefined)?.text;
  const packet = wire[1]?.messages.at(-1)?.content.find(block => block.tool_use_id === "save1")?.content;
  t.diagnostic(JSON.stringify({ mode, id, turns, trace, result: result[0].status,
    tools: wire[0]?.tools?.map(tool => tool.name), expectedDigest: digest(prompt),
    sentDigest: firstText && digest(firstText), replyDigest: packet && digest(packet),
    events: reviews.map(event => {
      if (event.phase === "prompt" || event.phase === "rejected") return event;
      return { phase: event.phase, requestId: event.requestId, callId: event.callId, tool: event.tool, id: event.args.id };
    }) }));
  assert.equal(session.nativeSessionId, id);
  assert.doesNotMatch(JSON.stringify(events), /private-input|verifierReplyId/);
  for (const event of events) {
    assert.equal(event.verifier, undefined);
    if (event.verifierReview) {
      assert.deepEqual(event.verifierReview.binding, reviewBinding);
      assert.ok(event.turnId && turns.includes(event.turnId));
    }
  }
  for (const request of wire) {
    assert.deepEqual(request.tools?.map(tool => tool.name).sort(), [...VERIFIER_REVIEW_TOOL_NAMES].sort());
    assert.ok(request.tools?.every(tool => !tool.type));
    assert.doesNotMatch(JSON.stringify(request), /verifierReplyId/);
  }
  if (["mixed", "rotate", "fresh", "empty"].includes(mode)) {
    assert.equal(result[0].status, "fulfilled");
    assert.deepEqual(reviews[0], { phase: "prompt", binding: reviewBinding, promptDigest: digest(prompt) });
    assert.equal(wire[0].messages.at(-1)?.role, "user");
    assert.equal(firstText, prompt);
  }
  return { id, wire, trace, reviews, turns };
}

test("Pi v3 signs serialized input and delivered replies and accounts for every mixed rejection in order", { timeout: 30000 }, async t => {
  const { wire, trace, reviews } = await reviewRun(t, "mixed");
  assert.deepEqual(trace, ["wire/0", "prompt", "rejected/unknown", "rejected/invalid", "request/save1",
    "rejected/early", "rejected/malformed", "wire/1", "delivered/save1", "request/page", "wire/2",
    "delivered/page", "request/save2", "wire/3", "delivered/save2"]);
  assert.deepEqual(reviews.filter(event => event.phase === "rejected").map(event => [event.callId, event.category, event.code]), [
    ["unknown", "other", "unavailable-tool"], ["invalid", "lookup", "invalid-arguments"],
    ["early", "submit", "unconfirmed-delivery"], ["malformed", "submit", "invalid-arguments"],
  ]);
  const results = wire[1].messages.at(-1)!.content;
  assert.deepEqual(results.map(block => block.content), [VERIFIER_REVIEW_REJECTION_MESSAGE, VERIFIER_REVIEW_REJECTION_MESSAGE,
    nextPacket, VERIFIER_REVIEW_REJECTION_MESSAGE, VERIFIER_REVIEW_REJECTION_MESSAGE]);
  assert.equal(results[2].tool_use_id, "save1");
  assert.equal(wire[2].messages.at(-1)?.content[0].content, "page-2");
  const requests = reviews.filter((event): event is Extract<VerifierReviewEvent, { tool: string }> => event.phase === "request");
  assert.deepEqual(requests.map(event => event.args), [firstDecision, { ...page, items: ["AC2"] }, secondDecision]);
  assert.deepEqual(reviews.filter(event => event.phase === "delivered"), requests.map(event => ({ ...event, phase: "delivered" })));
});

test("Pi v3 rotates to an empty native session for the same binding", { timeout: 30000 }, async t => {
  let native: string | undefined;
  await t.test("rotate", async sub => {
    const result = await reviewRun(sub, "rotate");
    native = result.id;
    assert.deepEqual(result.trace, ["wire/0", "prompt", "request/save1", "wire/1", "delivered/save1"]);
  });
  await t.test("fresh", async sub => {
    const result = await reviewRun(sub, "fresh");
    assert.notEqual(result.id, native);
    assert.deepEqual(result.trace, ["wire/0", "prompt", "request/save2", "wire/1", "delivered/save2"]);
    assert.doesNotMatch(JSON.stringify(result.wire[0].messages), /AC1|ref1/);
  });
});

test("Pi v3 signs each new user message once, including empty tool rounds", { timeout: 30000 }, async t => {
  const { trace, reviews, turns } = await reviewRun(t, "empty");
  assert.deepEqual(trace, ["wire/0", "prompt", "wire/1", "prompt"]);
  assert.equal(new Set(turns).size, 2);
  assert.deepEqual(reviews[1], { phase: "prompt", binding: reviewBinding, promptDigest: digest("continue") });
});

for (const mode of ["echo", "altered", "missing", "interrupt", "unavailable", "cancel", "tampered-result", "lost-result", "broken-stream"] as const) {
  test("Pi v3 withholds unproven delivery: " + mode, { timeout: 30000 }, async t => {
    const { wire, reviews, turns } = await reviewRun(t, mode);
    assert.equal(turns.length, 1);
    if (mode === "echo") assert.equal(wire.length, 0);
    else if (["tampered-result", "lost-result", "broken-stream"].includes(mode)) assert.equal(wire.length, 2);
    else assert.equal(wire.length, 1);
    if (["echo", "altered", "missing", "interrupt", "unavailable"].includes(mode)) {
      assert.ok(reviews.every(event => event.phase === "rejected"));
    } else {
      assert.deepEqual(reviews.filter(event => event.phase !== "rejected").map(event => event.phase), ["prompt", "request"]);
    }
    if (mode === "tampered-result" || mode === "lost-result") {
      const sent = wire[1].messages.at(-1)!.content[0];
      assert.equal(sent.tool_use_id, "save1");
      assert.equal(sent.content, mode === "lost-result" ? "" : nextPacket + "!");
    }
  });
}
