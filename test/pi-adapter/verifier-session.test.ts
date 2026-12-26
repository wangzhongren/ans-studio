import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_REJECTION_MESSAGE, VERIFIER_REVIEW_WAIT_MESSAGE,
  type RuntimeProviderOptions, type SessionEvent, type VerifierReviewEvent } from "../../src/model/runtime.ts";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { createPiRuntimeAdapter } from "../../src/provider/pi/session.ts";
import { reviewSession, reviewFailure, type Review } from "../../app/desktop/direct-delivery-session-review.ts";
import type { SessionEvidence } from "../../app/desktop/direct-delivery-session-evidence.ts";
import { rejectSubmission, type FeedbackReason } from "../../app/desktop/direct-delivery-feedback.ts";
import { stable } from "../../app/desktop/direct-delivery-file-store.ts";
import { createMainI18n, mainLocale } from "../../app/desktop/i18n.ts";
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
  tools?: { name: string; type?: string; input_schema?: { properties: Record<string, unknown>; additionalProperties: boolean } }[];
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
const teamBinding = { ...reviewBinding, rule: 3 as const, teamId: "integration", contractDigest: "fixture" };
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

async function reviewRun(t: TestContext, mode: Scenario, bound = false) {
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
    if (index === 0 && bound) return batch(["save1", "verify_submit", { status: "missing", detail: "No receipt", refs: [] }]);
    if (index === 0) return batch(mode === "fresh" ? secondSubmit : firstSubmit);
    if (index === 1 && (mode === "tampered-result" || mode === "lost-result")) return batch(secondSubmit);
    return sse();
  });
  const session = await createRuntimeAdapter({
    projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
    directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: bound ? teamBinding : reviewBinding,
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
      return { phase: event.phase, requestId: event.requestId, callId: event.callId, tool: event.tool,
        id: "id" in event.args ? event.args.id : undefined };
    }) }));
  assert.equal(session.nativeSessionId, id);
  assert.doesNotMatch(JSON.stringify(events), /private-input|verifierReplyId/);
  for (const event of events) {
    assert.equal(event.verifier, undefined);
    if (event.verifierReview) {
      assert.deepEqual(event.verifierReview.binding, bound ? teamBinding : reviewBinding);
      if (bound) assert.equal(event.verifierReview.sourceTurnId, event.turnId);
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

test("Pi rule 3 binds five tools to signed requests and never moves a delayed submission into the next turn",
  { timeout: 30000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), "pi-bound-"));
    const old = process.env.ANTHROPIC_AUTH_TOKEN;
    process.env.ANTHROPIC_AUTH_TOKEN = "offline-fixture";
    t.after(() => {
      if (old === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
      else process.env.ANTHROPIC_AUTH_TOKEN = old;
      rmSync(root, { recursive: true, force: true });
    });
    const missing = { status: "missing", detail: "No receipt", refs: [] };
    const decisions = [
      { status: "pass", detail: "Checked", refs: [{ id: "ref1", use: "result" }] },
      { status: "blocked", detail: "Resolve conflicting requirements", refs: [] },
      missing,
      { status: "defect", detail: "Wrong result", refs: [{ id: "ref4", use: "assertion" }], repairPaths: ["src/a.ts"] },
    ];
    const queries: ToolUse[] = [
      ["index", "verify_list", { id: "index", offset: 0 }],
      ["search", "verify_search", { id: "file", query: "needle" }],
      ["read", "verify_read", { id: "file", line: 1 }],
      ["receipt", "verify_receipt", { id: "log", channel: "stdout" }],
    ];
    const wire: Wire[] = [], turns: string[] = [], reviews: VerifierReviewEvent[] = [];
    const sources: [string | undefined, string | undefined, string | undefined][] = [];
    t.mock.method(globalThis, "fetch", async (request: Request) => {
      const n = wire.push(await request.json() as Wire) - 1;
      if (n === 0) return batch(["old-query", "verify_list", { id: "index", items: [] }],
        ["old-submit", "verify_submit", { ...missing, id: "AC1" }],
        ["spoof", "verify_submit", { ...missing, verifierSourceTurnId: turns[0] }], queries[0]);
      if (n < 4) return batch(queries[n]);
      if (n === 4) return batch(["save0", "verify_submit", decisions[0]],
        ["early", "verify_submit", missing], ["late", "verify_submit", missing]);
      if (n === 6) return batch(["save1", "verify_submit", decisions[1]]);
      if (n === 8) return batch(["early", "verify_submit", missing], ["save2", "verify_submit", decisions[2]]);
      if (n === 10) return batch(["save3", "verify_submit", decisions[3]]);
      return sse();
    });
    const pi = await import("@earendil-works/pi-coding-agent");
    const { createRealPiRuntimeAdapter } = await import("../../src/common/pi-adapter/real-adapter.ts");
    const session = await createRuntimeAdapter({
      projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
      directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: teamBinding,
      modelId: "local", baseUrl: "http://127.0.0.1:1/", providerId: "ans-gateway",
      providerFactories: { pi(options) {
        const tools = options.tools.map(tool => ({ ...tool,
          handler(call: Parameters<typeof tool.handler>[0]) {
            sources.push([call.toolCallId, call.verifierSourceTurnId, options.currentTurnId()]);
            return tool.handler(call);
          },
        }));
        return createRealPiRuntimeAdapter({ ...options, tools }, { loadPi: async () => ({
          ...pi,
          async createAgentSession(input) {
            const submit = input?.customTools?.find(tool => tool.name === "verify_submit");
            assert.ok(submit);
            const execute = submit.execute.bind(submit);
            let delayed: Parameters<typeof execute> | undefined;
            submit.execute = async (...params) => {
              if (params[0] === "late") {
                delayed = params;
                return { content: [{ type: "text", text: "held" }], details: {} };
              }
              if (params[0] === "save1") {
                assert.ok(delayed);
                // Use the live signal so cancellation cannot mask an incorrect source.
                for (const id of [delayed[0], "unannounced", "read"]) {
                  const result = await execute(id, delayed[1], params[2], params[3], params[4]);
                  assert.deepEqual(result.content, [{ type: "text", text: VERIFIER_REVIEW_REJECTION_MESSAGE }]);
                }
              }
              return execute(...params);
            };
            return pi.createAgentSession(input);
          },
        }) });
      } },
    }).bindRole(verifier);
    t.after(() => session.dispose());
    const prompts = [promptOne, promptTwo, "packet-3", "packet-4"];
    const consume = (async () => {
      let settled = 0;
      for await (const event of session.events()) {
        const review = event.verifierReview;
        if (review) {
          reviews.push(review);
          assert.equal(review.sourceTurnId, turns[settled]);
          assert.equal(event.turnId, review.sourceTurnId);
          assert.deepEqual(review.binding, teamBinding);
          if (review.phase === "request") assert.ok(session.respondVerifier!({
            requestId: review.requestId, ok: true, message: "reply-" + review.callId,
          }));
        }
        if (event.kind === "settled" && ++settled === prompts.length) break;
      }
    })();
    for (const prompt of prompts) await session.prompt(prompt, { onTurnStarted: event => { turns.push(event.turnId); } });
    await consume;
    const trace = reviews.map(r => [r.phase, r.phase === "prompt" ? r.promptDigest : r.callId, r.sourceTurnId]);
    t.diagnostic(JSON.stringify({ turns, trace, sources, requests: wire.length }));
    assert.equal(new Set(turns).size, 4);
    assert.equal(wire.length, 12);
    assert.deepEqual(wire[0].tools?.map(tool => tool.name).sort(), [...VERIFIER_REVIEW_TOOL_NAMES].sort());
    for (const tool of wire[0].tools!) {
      assert.equal(tool.input_schema?.additionalProperties, false);
      assert.ok(!Object.hasOwn(tool.input_schema!.properties, tool.name === "verify_submit" ? "id" : "items"));
    }
    assert.deepEqual(reviews.filter(r => r.phase === "prompt").map(r => r.promptDigest), prompts.map(digest));
    assert.deepEqual(reviews.filter(r => r.phase === "rejected").map(r => [r.callId, r.code]), [
      ["old-query", "invalid-arguments"], ["old-submit", "invalid-arguments"], ["spoof", "invalid-arguments"],
      ["early", "unconfirmed-delivery"],
    ]);
    const requests = reviews.filter((r): r is Extract<VerifierReviewEvent, { tool: string }> => r.phase === "request");
    assert.deepEqual(requests.map(r => [r.callId, r.tool, r.args]),
      [...queries, ...decisions.map((args, i) => ["save" + i, "verify_submit", args])]);
    assert.deepEqual(reviews.filter(r => r.phase === "delivered"), requests.map(r => ({ ...r, phase: "delivered" })));
    assert.deepEqual(sources.filter(([id]) => id === "late" || id === "unannounced" || id === "read"), [
      ["read", turns[0], turns[0]], ["late", turns[0], turns[1]],
      ["unannounced", undefined, turns[1]], ["read", undefined, turns[1]],
    ]);
    assert.deepEqual(sources.filter(([id]) => id === "early"),
      [["early", turns[0], turns[0]], ["early", undefined, turns[2]]]);
    assert.doesNotMatch(JSON.stringify(wire), /verifierReplyId/);
  });

const ackBinding = { ...teamBinding, ackRule: 1 as const };
const receiptBinding = { ...ackBinding, receiptRule: 1 as const };
const search: ToolUse = ["lookup", "verify_search", { id: "doc", query: "needle" }];
const extra: ToolUse = ["extra", "verify_list", { id: "index" }];
const early: ToolUse = ["early", "verify_submit", { status: "missing", detail: "No receipt", refs: [] }];
const fresh: ToolUse = ["fresh", "verify_submit", early[2]];
const ackCases = ["batch", "changed", "edited", "wrong-id", "wrong-token", "drop", "disconnect",
  "submit", "submit-drop", "unsettled", "unsigned", "invalid"] as const;
type AckCase = typeof ackCases[number] | "resume";

// The real desktop host drives package issuance, turn checks, charging and
// settlement. Only material contents and the durable store are local fixtures.
function desktopHost(receipts = false) {
  const state: Review = { version: 3, rule: 3, ackRule: 1, binding: receipts ? receiptBinding : ackBinding, locale: "zh-CN",
    fingerprint: "fixture", deadline: Date.now() + 600000, seal: "", attempt: 1, pending: ["A"],
    ...(receipts && { receiptRule: 1, deadline: 0, startedAt: Date.now(), progressAt: Date.now() }),
    turns: [], calls: [], packages: [], submissions: [], delivered: [], rows: [],
    budgets: { A: { bytes: 0, calls: 0, stalled: 0, lookups: 0 } } };
  const evidence = {
    items: [{ id: "A" }],
    packageFor: (id: string, _binding: unknown, _saved: number, ref: string) => ({ packet: { id, ref }, pages: [] }),
    prepare: ({ tool, args }: { tool: string; args: { line?: number } }, _pages: unknown, ref: string) => ({
      page: { request: { op: tool.slice(7), ...args }, ref },
      message: JSON.stringify(tool === "verify_list" ? { entries: [{ id: "doc" }] }
        : { text: "match", hits: [{ line: args.line ?? 1, offset: 0 }] }),
    }),
    replay() {}, submit: (args: object) => args,
    report: (submissions: object[]) => ({ rows: submissions, session: { submissions }, summary: "fixture" }),
  } as unknown as SessionEvidence;
  return { state, evidence, open: () => reviewSession(state, evidence, async () => evidence, () => {}) };
}

const feedbackBinding = { ...receiptBinding, feedbackRule: 1 as const };
const feedbackCases: [FeedbackReason | "schema" | "correct", string, object, string?][] = [
  ["schema", "refs[1].end", { end: 0 }],
  ["end", "refs[1].end", { end: 173 }, "86–172"],
  ["unknown", "refs[1].id", { id: "private-expired" }],
  ["search", "refs[1].id", { id: "private-hit" }],
  ["directory", "refs[1].id", { id: "private-index" }],
  ["use", "refs[1].use", { use: "result" }],
  ["line", "refs[1].line", { line: 80 }, "81–172"],
  ["offset", "refs[1].offset", { line: 81, offset: 1 }, "4–12"],
  ["length", "refs[1].length", { length: 200 }, "1–96"],
  ["pair", "refs[1].length", { length: 1 }],
  ["result", "refs[1].id", { id: "private-stderr" }],
  ["run", "refs[0],refs[1]", { id: "private-other-run" }],
  ["joint", "refs", { id: "private-joint" }],
  ["correct", "", { end: 172 }],
];

for (const locale of ["zh-CN", "en-US"] as const) {
  test("Pi feedback reaches the next SDK request unchanged, including replay and correction " + locale,
    { timeout: 30000 }, async t => {
      const root = mkdtempSync(join(tmpdir(), "pi-feedback-"));
      const prior = mainLocale(), old = process.env.ANTHROPIC_AUTH_TOKEN;
      process.env.ANTHROPIC_AUTH_TOKEN = "offline-fixture";
      createMainI18n(locale);
      t.after(() => {
        createMainI18n(prior);
        if (old === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
        else process.env.ANTHROPIC_AUTH_TOKEN = old;
        rmSync(root, { recursive: true, force: true });
      });
      const { state, evidence, open } = desktopHost(true);
      state.locale = locale;
      state.feedbackRule = 1;
      state.binding = feedbackBinding;
      const calls = feedbackCases.map(([kind, field, patch, range], i) => ({
        i, kind, field, range, patch, id: "submit-" + i,
        args: { status: "pass", detail: "private-original", refs: [
          { id: "private-first", use: "result" }, { id: "private-page", use: "call", line: 86, end: 172, ...patch },
        ] },
      }));
      // Simulate signed-page facts only. Use the real localized error, exchange,
      // mailbox and SDK serialization, including SDK preflight on invalid end.
      const submit = evidence.submit;
      evidence.submit = (args, pages) => {
        const sample = calls.find(row => stable(row.args.refs) === stable(args.refs));
        assert.ok(sample && sample.kind !== "schema");
        if (sample.kind !== "correct") rejectSubmission(sample.field, sample.kind, sample.range);
        return submit(args, pages);
      };
      const host = open();
      const steps = calls.flatMap(call => call.i < 2 ? [call, call] : [call]);
      const received: { results: Wire["messages"][number]["content"]; journal: Review }[] = [];
      const preflight: string[] = [];
      let cursor = 0;
      t.mock.method(globalThis, "fetch", async (request: Request) => {
        const wire = await request.json() as Wire;
        if (cursor) {
          // Allow the private event pump to journal a local SDK rejection.
          await new Promise<void>(resolve => setImmediate(resolve));
          received.push({ results: wire.messages.at(-1)!.content, journal: structuredClone(state) });
        }
        const next = steps[cursor++];
        return next ? batch([next.id, "verify_submit", next.args]) : sse();
      });
      const live = await createRuntimeAdapter({
        projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
        directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: feedbackBinding,
        modelId: "local", baseUrl: "http://127.0.0.1:1/", providerId: "ans-gateway",
        providerFactories: { pi(options) {
          const transport = options.verifierReview!;
          return createPiRuntimeAdapter({ ...options, verifierReview: { ...transport,
            reject(turn, id, tool, code, args) {
              preflight.push(id);
              return transport.reject(turn, id, tool, code, args);
            },
          } });
        } },
      }).bindRole(verifier);
      const messages = new Map<string, string>();
      const delivered: string[] = [];
      let outcome: unknown;
      const consume = (async () => {
        for await (const event of live.events()) {
          if (event.kind === "settled") outcome = (event.detail as { outcome: string }).outcome;
          const entry = event.verifierReview;
          if (!entry) continue;
          assert.ok(event.turnId);
          assert.equal(entry.sourceTurnId, event.turnId);
          assert.deepEqual(entry.binding, feedbackBinding);
          const reply = await host.verifierReview.exchange(entry, event.turnId);
          if (entry.phase === "rejected") {
            assert.equal(entry.code, "invalid-arguments");
            assert.equal(entry.feedbackBytes, Buffer.byteLength(entry.feedback!));
            assert.equal(entry.feedbackDigest, digest(entry.feedback!));
            messages.set(entry.callId, entry.feedback!);
          } else if (entry.phase === "request") {
            assert.ok(reply);
            assert.equal(reply.ok, entry.callId === calls.at(-1)!.id);
            messages.set(entry.callId, reply.message);
            assert.ok(live.respondVerifier!(reply));
          } else if (entry.phase === "delivered") delivered.push(entry.callId);
        }
      })();
      void consume.catch(() => live.abort!());
      try { await live.prompt(host.prompt, { onTurnStarted: event => host.started(event.turnId) }); }
      finally { await live.dispose(); await consume; }
      assert.equal(received.length, steps.length);
      for (const [index, { kind, field, range, args, i, id, patch }] of steps.entries()) {
        const { results, journal } = received[index];
        assert.equal(results.length, 1);
        assert.equal(results[0].type, "tool_result");
        assert.equal(results[0].tool_use_id, id);
        const actual = results[0].content!;
        assert.equal(actual, messages.get(id));
        const row = journal.calls[i];
        assert.equal(row.callId, id);
        assert.equal(row.bytes, Buffer.byteLength(actual));
        assert.equal(row.delivered, undefined);
        assert.equal(journal.submissions.length, kind === "correct" ? 1 : 0);
        assert.equal(journal.summary, undefined);
        assert.equal(journal.budgets.A.stalled, kind === "correct" ? 0 : i + 1);
        if (kind === "correct") continue;
        assert.deepEqual(journal.pending, ["A"]);
        assert.equal(journal.progressAt, journal.startedAt);
        assert.equal(actual, row.feedback ?? row.message);
        assert.equal(digest(actual), row.feedbackDigest);
        if (kind === "schema") assert.equal(row.argumentDigest, digest(stable(["verify_submit", args])));
        else assert.equal(row.digest, digest(JSON.stringify(stable([feedbackBinding, row.turnId, "verify_submit", { ...args, id: "A" }]))));
        const issue = JSON.parse(actual);
        assert.equal(issue.field, field);
        assert.equal(issue.kind, kind === "schema" ? "arguments" : kind === "run" || kind === "joint" ? "combination" : "reference");
        assert.match(issue.reason, locale === "zh-CN" ? /[一-龥]/ : /[a-z]+ [a-z]+/);
        assert.match(issue.action, locale === "zh-CN" ? /新调用号/ : /new call ID/);
        if (range) assert.ok(issue.action.includes(range));
        if (["offset", "length", "pair"].includes(kind)) assert.match(issue.action, /UTF-16/);
        if (kind === "search") assert.match(issue.action, /verify_read/);
        if (kind === "joint") assert.match(issue.action, /implementation.*call.*assertion.*result/);
        assert.doesNotMatch(actual, /private-|ZodError|stack|verifierReplyId|Validation failed/);
        if (steps[index - 1]?.id === id) {
          assert.deepEqual(received[index], received[index - 1]);
          t.diagnostic(JSON.stringify({ locale, replay: id, calls: journal.budgets.A.calls, bytes: journal.budgets.A.bytes }));
        } else t.diagnostic(JSON.stringify({ locale, kind, id, input: patch, issue,
          callDigest: row.argumentDigest ?? row.digest, bytes: row.bytes, digest: row.feedbackDigest }));
      }
      assert.equal(outcome, "completed");
      assert.deepEqual(preflight, ["submit-0", "submit-0"]);
      assert.deepEqual(delivered, [calls.at(-1)!.id]);
      assert.equal(state.calls.length, calls.length);
      assert.equal(state.calls.at(-1)?.delivered, true);
      assert.equal(state.summary, undefined);
      assert.equal(await host.verifierReview.settled(), undefined);
      assert.equal(state.summary, "fixture");
      t.diagnostic(JSON.stringify({ locale, outcome, preflight, delivered, corrections: state.submissions.length, closed: state.turns[0].closed }));
    });
}

async function piAck(t: TestContext, mode: AckCase, host: ReturnType<typeof reviewSession>) {
  const root = mkdtempSync(join(tmpdir(), "pi-ack-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pi = await import("@earendil-works/pi-coding-agent");
  const { createRealPiRuntimeAdapter } = await import("../../src/common/pi-adapter/real-adapter.ts");
  const wire: Wire[] = [], phases: string[] = [];
  const hiddenSettlement = mode === "disconnect" || mode === "unsettled";
  let sawSettlement = false;
  const fetch = t.mock.method(globalThis, "fetch", async (request: Request) => {
    const index = wire.push(await request.json() as Wire) - 1;
    if (mode === "unsigned" || index === 1 && (mode === "submit" || mode === "disconnect")) return sse(undefined, true);
    if (mode === "batch") return [batch(search, extra, early), batch(extra, early), batch(fresh)][index] ?? sse();
    if (mode === "changed") return [batch(search, early),
      batch(["early", "verify_submit", { ...early[2], status: "blocked" }])][index] ?? sse();
    if (mode === "invalid") return index < 2 ? batch(["bad", "verify_search", { id: "private-input" }])
      : index === 2 ? batch(fresh) : sse();
    if (mode === "resume") return [batch(["lookup", "verify_list", { id: "index" }]), batch(fresh)][index] ?? sse();
    if (!index) return batch(mode === "submit" || mode === "submit-drop" || mode === "unsettled" ? fresh : search);
    return sse();
  });
  const live = await createRuntimeAdapter({
    projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
    directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: host.verifierReview.binding,
    modelId: "local", baseUrl: "http://127.0.0.1:1/", providerId: "ans-gateway", turnLastResortMs: 8000,
    providerFactories: { pi(options) {
      const tools = mode !== "wrong-token" ? options.tools : options.tools.map(tool => ({ ...tool,
        confirmVerifierDelivery: (_token: string, id: string, text: string) => tool.confirmVerifierDelivery!("wrong", id, text),
      }));
      return createRealPiRuntimeAdapter({ ...options, tools }, { loadPi: async () => ({
        ...pi,
        async createAgentSession(input) {
          const result = await pi.createAgentSession(input);
          const { session } = result;
          const subscribe = session.subscribe.bind(session);
          session.subscribe = listener => subscribe(event => {
            if (event.type === "agent_settled") {
              if (hiddenSettlement) return;
              sawSettlement = true;
            }
            return listener(event);
          });
          // Corrupt a single outbound block after the real SDK serialized it.
          const original = session.agent.onPayload;
          session.agent.onPayload = async (payload, model) => {
            const body = (await original?.(payload, model) ?? payload) as Wire;
            const reply = body.messages.at(-1)?.content.find(block => block.tool_use_id === (mode === "submit-drop" ? "fresh" : "lookup"));
            if (reply) {
              if (mode === "edited") reply.content = "different";
              if (mode === "wrong-id") reply.tool_use_id = "other";
              if (mode === "drop" || mode === "submit-drop") reply.content = "";
            }
            return body;
          };
          return result;
        },
      }) });
    } },
  }).bindRole(verifier);
  let outcome: unknown;
  let lookupId: string | undefined;
  const consume = (async () => {
    for await (const event of live.events()) {
      if (event.kind === "settled") outcome = (event.detail as { outcome: string }).outcome;
      const entry = event.verifierReview;
      if (!entry) continue;
      assert.ok(event.turnId);
      assert.equal(entry.sourceTurnId, event.turnId);
      assert.deepEqual(entry.binding, host.verifierReview.binding);
      phases.push(entry.phase === "rejected" ? entry.code : entry.phase);
      const reply = host.verifierReview.exchange(entry, event.turnId);
      if (entry.phase === "rejected" && entry.code === "delivery-conflict") {
        await assert.rejects(reply);
        continue;
      }
      const response = await reply;
      if (entry.phase === "request") {
        if (entry.callId === "lookup") lookupId = entry.requestId;
        assert.ok(response?.ok);
        assert.equal(response.requestId, entry.requestId);
        assert.ok(live.respondVerifier!(response));
      } else if (entry.phase === "rejected" && entry.waitingFor) {
        assert.deepEqual(entry.waitingFor, { callId: "lookup", requestId: lookupId });
        if (entry.code === "waiting-delivery") assert.match(entry.argumentDigest!, /^[a-f0-9]{64}$/);
      }
    }
  })();
  void consume.catch(() => live.abort!());
  try {
    await live.prompt(host.prompt, { onTurnStarted: event => host.started(event.turnId) });
  } finally {
    await live.dispose();
    fetch.mock.restore();
    await consume;
  }
  t.diagnostic(JSON.stringify({ mode, outcome, sawSettlement, phases, requests: wire.length }));
  assert.equal(sawSettlement, !hiddenSettlement);
  if (hiddenSettlement || mode === "drop" || mode === "submit-drop") assert.equal(outcome, "failed");
  if (mode === "batch" || mode === "resume" || mode === "invalid") {
    assert.equal(outcome, "completed");
    assert.equal(await host.verifierReview.settled(), undefined);
  }
  if (mode === "batch") {
    assert.deepEqual(phases, ["prompt", "request", "waiting-delivery", "waiting-delivery", "delivered", "request", "delivered"]);
    const feedback = wire.flatMap(body => body.messages.at(-1)!.content)
      .filter(block => ["early", "extra"].includes(block.tool_use_id ?? "")).map(block => block.content);
    assert.deepEqual(feedback, Array(4).fill(VERIFIER_REVIEW_WAIT_MESSAGE));
  } else if (mode === "drop" || mode === "disconnect") {
    assert.deepEqual(phases, ["prompt", "request", "missing-delivery"]);
    if (mode === "drop") assert.equal(wire[1].messages.at(-1)!.content[0].content, "");
  } else if (mode === "invalid") {
    assert.deepEqual(phases, ["prompt", "invalid-arguments", "request", "delivered"]);
    for (const body of wire.slice(1, 3)) assert.equal(body.messages.at(-1)!.content[0].content, VERIFIER_REVIEW_REJECTION_MESSAGE);
  } else if (mode === "unsigned") assert.deepEqual(phases, []);
  else if (mode === "submit" || mode === "submit-drop") assert.deepEqual(phases, ["prompt", "request"]);
  else if (mode === "unsettled") assert.deepEqual(phases, ["prompt", "request", "delivered"]);
  else if (mode !== "resume") {
    assert.ok(phases.includes("delivery-conflict"));
    assert.ok(!phases.includes("missing-delivery"));
  }
  return live.nativeSessionId;
}

test("Pi feedback preserves waiting, conflicts, interruption and settlement guards", { timeout: 30000 }, async t => {
  const old = process.env.ANTHROPIC_AUTH_TOKEN;
  process.env.ANTHROPIC_AUTH_TOKEN = "offline-fixture";
  t.after(() => { if (old === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN; else process.env.ANTHROPIC_AUTH_TOKEN = old; });
  for (const mode of ["batch", "changed", "wrong-id", "disconnect", "submit", "unsettled"] as const) {
    await t.test(mode, async sub => {
      const { state, open } = desktopHost(true);
      state.feedbackRule = 1;
      state.binding = feedbackBinding;
      const host = open();
      await piAck(sub, mode, host);
      assert.equal(host.discardMissing(), false);
      host.verifierReview.isolated!();
      assert.equal(host.discardMissing(), mode === "disconnect");
      assert.equal(state.submissions.length, ["batch", "submit", "unsettled"].includes(mode) ? 1 : 0);
      assert.equal(state.summary, mode === "batch" ? "fixture" : undefined);
    });
  }
});

for (const receipts of [false, true]) test(receipts ? "Pi receipt desktop" : "Pi ack desktop", { timeout: 90000 }, async t => {
  const old = process.env.ANTHROPIC_AUTH_TOKEN;
  process.env.ANTHROPIC_AUTH_TOKEN = "offline-fixture";
  t.after(() => { if (old === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN; else process.env.ANTHROPIC_AUTH_TOKEN = old; });
  for (const mode of ackCases) await t.test(mode, async sub => {
    const { open, state } = desktopHost(receipts);
    const host = open();
    const nativeId = await piAck(sub, mode, host);
    assert.equal(host.discardMissing(), false);
    host.verifierReview.isolated!();
    if (mode === "drop" || mode === "disconnect") {
      assert.equal(host.discardMissing(), true);
      assert.ok(state.turns[0].isolated && state.calls[0].voided);
      assert.equal(state.budgets.A.stalled, 1);
      assert.equal(state.delivered.length, 0);
      const next = open();
      assert.notEqual(next.prompt, host.prompt);
      const oldTurn = state.turns[0].turnId;
      await assert.rejects(host.verifierReview.exchange({ binding: receipts ? receiptBinding : ackBinding, phase: "delivered",
        callId: "lookup", requestId: state.calls[0].requestId!, sourceTurnId: oldTurn,
        tool: "verify_search", args: { id: "doc", query: "needle" } }, oldTurn));
      assert.notEqual(await piAck(sub, "resume", next), nativeId);
      assert.notEqual(state.turns[0].sessionId, state.turns[1].sessionId);
      assert.deepEqual(state.packages.map(p => p.delivered), [true, true]);
      assert.equal(state.calls[1].page?.request.op, "list");
      assert.equal(state.calls[1].delivered, true);
      assert.equal(state.summary, "fixture");
    } else if (mode === "batch" || mode === "invalid") {
      if (mode === "batch") assert.equal(state.calls[0].deliveredAfter, 3);
      const ids = mode === "batch" ? ["lookup", "extra", "early", "fresh"] : ["bad", "fresh"];
      assert.deepEqual(state.calls.map(c => c.callId), ids);
      assert.equal(state.budgets.A.calls, ids.length);
      assert.equal(state.budgets.A.bytes, state.packages[0].bytes + state.calls.reduce((sum, c) => sum + c.bytes!, 0));
      assert.equal(state.submissions.length, 1);
      assert.equal(state.summary, "fixture");
    } else {
      assert.equal(host.discardMissing(), false);
      reviewFailure(state, new Error("incomplete turn"));
      assert.equal(state.stop, "delivery");
      assert.equal(state.submissions.length, ["submit", "submit-drop", "unsettled"].includes(mode) ? 1 : 0);
      assert.equal(state.summary, undefined);
    }
    sub.diagnostic(JSON.stringify({ mode, result: state.stop ?? state.summary, budget: state.budgets.A }));
  });
});

for (const mode of ["progress", "legacy", "abort"] as const) {
  test("Pi receipt clock " + mode, { timeout: 30000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), "pi-clock-"));
    const old = process.env.ANTHROPIC_AUTH_TOKEN;
    process.env.ANTHROPIC_AUTH_TOKEN = "offline-fixture";
    t.after(() => {
      if (old === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
      else process.env.ANTHROPIC_AUTH_TOKEN = old;
      rmSync(root, { recursive: true, force: true });
    });
    const selected = mode === "legacy" ? ackBinding : receiptBinding;
    let requests = 0;
    t.mock.method(globalThis, "fetch", async () => {
      const i = requests++;
      if (i < 7) return batch(["page" + i, "verify_search", { id: "doc", query: "match", line: i + 1 }]);
      return i === 7 ? batch(fresh) : sse();
    });
    const live = await createRuntimeAdapter({
      projectRoot: root, skillRoot: root, runtime: "pi", gate: makeGate({ skill: [], project: [] }),
      directDeliveryReadOnly: "snapshot", persistSession: false, verifierSession: selected,
      modelId: "local", baseUrl: "http://127.0.0.1:1/", providerId: "ans-gateway",
      // Give Core a longer legacy timeout to isolate Pi's own one-hour limit.
      ...(mode === "legacy" && { turnLastResortMs: 7_200_000 }),
      providerFactories: { pi(options) {
        assert.equal(options.verifierReview?.receiptRule, mode === "legacy" ? undefined : 1);
        return createPiRuntimeAdapter({ ...options, turnLastResortMs: undefined });
      } },
    }).bindRole(verifier);
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
    const { state, open } = desktopHost(mode !== "legacy");
    const host = open();
    const ready = Promise.withResolvers<void>();
    let outcome: unknown;
    const consume = (async () => {
      for await (const event of live.events()) {
        if (event.kind === "settled") outcome = (event.detail as { outcome: string }).outcome;
        const entry = event.verifierReview;
        if (!entry) continue;
        assert.ok(event.turnId);
        assert.equal(entry.sourceTurnId, event.turnId);
        assert.deepEqual(entry.binding, selected);
        const reply = await host.verifierReview.exchange(entry, event.turnId);
        if (entry.phase !== "request") continue;
        assert.ok(reply?.ok);
        if (mode !== "progress") { ready.resolve(); continue; }
        if (entry.tool === "verify_search") {
          // Advance while the host holds the reply, outside any HTTP request.
          assert.equal(state.progressAt, Date.now());
          t.mock.timers.tick(599_000);
          assert.equal(Date.now() - state.progressAt!, 599_000);
        }
        assert.ok(live.respondVerifier!(reply));
      }
    })();
    void consume.catch(error => { ready.reject(error); return live.abort!(); });
    try {
      const sent = live.prompt(host.prompt, { onTurnStarted: event => host.started(event.turnId) });
      if (mode === "progress") await sent;
      else {
        const stopped = assert.rejects(sent, mode === "legacy" ? /最后兜底.*3600000/ : /中止|abort/i);
        await ready.promise;
        if (mode === "legacy") {
          t.mock.timers.tick(3_599_999);
          await new Promise<void>(resolve => setImmediate(resolve));
          assert.equal(outcome, undefined);
          t.mock.timers.tick(1);
        } else await live.abort!();
        await stopped;
      }
    } finally {
      await live.dispose();
      await consume;
    }
    assert.equal(state.turns.length, 1);
    if (mode === "progress") {
      assert.equal(outcome, "completed");
      assert.equal(await host.verifierReview.settled(), undefined);
      assert.ok(state.turns[0].closed);
      assert.equal(state.summary, "fixture");
      assert.equal(requests, 9);
      assert.equal(state.submissions.length, 1);
      assert.ok(state.calls.every(call => call.delivered));
      assert.deepEqual(state.calls.map(call => call.progressAt! - start), [1, 2, 3, 4, 5, 6, 7, 7].map(i => i * 599_000));
    } else {
      assert.equal(outcome, mode === "legacy" ? "timed_out" : "aborted");
      assert.equal(requests, 1);
      assert.equal(state.delivered.length, 0);
      assert.equal(state.summary, undefined);
    }
    t.diagnostic(JSON.stringify({ mode, outcome, requests, elapsed: Date.now() - start,
      progress: state.calls.map(c => c.progressAt && c.progressAt - start), submissions: state.submissions.length }));
  });
}

for (const mode of ["altered", "tampered-result", "broken-stream"] as const) {
  test("Pi rule 3 only signs verified messages and complete responses: " + mode, { timeout: 30000 }, async t => {
    const { reviews, wire } = await reviewRun(t, mode, true);
    assert.equal(wire.length, mode === "altered" ? 1 : 2);
    assert.deepEqual(reviews.map(r => r.phase), mode === "altered" ? [] : ["prompt", "request"]);
  });
}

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
