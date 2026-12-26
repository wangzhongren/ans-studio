import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import path from "node:path";
import { setImmediate as nextFrame } from "node:timers/promises";
import test from "node:test";
import { VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_REJECTION_MESSAGE, type VerifierReviewEvent, type VerifierSessionEvent } from "../../src/model/runtime.ts";
import { createCodexRuntimeAdapter, type CodexMcpModules, type CodexEngineFactory } from "../../src/provider/codex/session.ts";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { VERIFIER_REVIEW_WAIT_MESSAGE } from "../../src/model/runtime.ts";
import { reviewSession, reviewFailure, type Review } from "../../app/desktop/direct-delivery-session-review.ts";
import type { SessionEvidence } from "../../app/desktop/direct-delivery-session-evidence.ts";
import { rejectSubmission, type FeedbackReason } from "../../app/desktop/direct-delivery-feedback.ts";
import { stable } from "../../app/desktop/direct-delivery-file-store.ts";
import { createMainI18n, mainLocale } from "../../app/desktop/i18n.ts";
import { createVerifierTransport } from "../../src/provider/runtime/tools.ts";
import { harness, options, role, start, tick, until } from "./fixtures.ts";

const verifier = { ...role, id: "verifier", kind: "built-in-governance" as const };
const catalog = VERIFIER_TOOL_NAMES.map(name => "ans_" + name);
const binding = { version: 2 as const, projectId: "project", taskId: "task", candidateId: "candidate", revisionId: null, jobId: "job", attempt: 1 };
const packetA = 'review\n{"packet":{"id":"A","excerpt":"证据 A","refs":["rA"]}}';
const packetB = JSON.stringify({ accepted: "A", packet: { id: "B", excerpt: "证据 B", refs: ["rB"] } });
const submit = (id: string) => ({ id, status: "pass", detail: "checked", refs: [{ id: "r" + id, use: "evidence" }] });
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

const steps = [
  { name: "ans_verify_submit", args: submit("A"), reply: packetB },
  { name: "ans_verify_read", args: { id: "file", items: ["B"] }, reply: "read B" },
  { name: "ans_verify_submit", args: submit("B"), reply: "complete" },
];

function replyReview(response: ServerResponse, round: number, chat: boolean) {
  const step = steps[round];
  const id = "review-" + round;
  if (!step) return answer(response, 4, chat, false);
  const fn = { name: step.name, arguments: JSON.stringify(step.args) };
  if (chat) {
    const message = { role: "assistant", tool_calls: [{ type: "function", id, function: fn }] };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message }] }));
    return;
  }
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (type: string, data: object) => response.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
  const initial = { id, object: "response", created_at: 1, status: "in_progress", model: "fixture-model", output: [] };
  send("response.created", { response: initial });
  const item = { type: "function_call", id: "fc_" + round, call_id: id, ...fn };
  send("response.output_item.added", { output_index: 0, item: { ...item, arguments: "" } });
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", { response: { ...initial, status: "completed", output: [item],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
  response.end();
}

for (const wireApi of ["chat", "responses"] as const) {
  for (const [failAt, failure] of [[-1, ""], [0, "400"], [1, "400"], [1, "503"], [1, "truncated"]] as const)
    test("v3 localhost " + wireApi + " " + (failAt < 0 ? "submit/read/submit and fresh session" :
      failure + " at POST " + failAt + " without retries"), { timeout: 60_000 }, async () => {
    const { input, turn, review, expect, close } = await fixture(3);
    const posts: { raw: string; phases: string[] }[] = [];
    const server = createServer(async (request, response) => {
      let raw = "";
      for await (const part of request) raw += part;
      const index = posts.length;
      posts.push({ raw, phases: review.map(entry => entry.phase) });
      if (index === failAt && failure === "truncated") {
        response.writeHead(200, { "Content-Type": wireApi === "chat" ? "application/json" : "text/event-stream" });
        response.end(wireApi === "chat" ? "{" : "event: response.created\ndata: {\"type\":\"response.created\"}\n\n");
      }
      else if (index === failAt) { response.writeHead(Number(failure)); response.end("fixture rejected POST"); }
      else replyReview(response, index, wireApi === "chat");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const adapter = createCodexRuntimeAdapter({ ...input, wireApi, engineFactory: undefined,
      baseUrl: "http://127.0.0.1:" + address.port + "/v1" });
    try {
      const session = await adapter.bindRole(verifier);
      expect("turn-1", packetA);
      try {
        if (failAt < 0) await session.prompt(packetA);
        else await assert.rejects(session.prompt(packetA), /400|503|POST|failed|stream|JSON|retry|disconnected/i);
      } finally { await session.dispose(); }
      if (failAt < 0) {
        turn("turn-2");
        expect("turn-2", "new session");
        const next = await adapter.bindRole(verifier);
        try {
          assert.notEqual(next.nativeLifecycle!.instanceId, session.nativeLifecycle!.instanceId);
          await next.prompt("new session");
        } finally { await next.dispose(); }
      }
      await tick();
      const trace = review.map(entry => entry.phase === "prompt" ? [entry.phase, entry.promptDigest] : [entry.phase, entry.callId]);
      console.log(JSON.stringify({ wireApi, failAt, externalModels: 0, trace, posts: posts.map(post => post.phases),
        bytes: [packetA, packetB].map(text => Buffer.byteLength(text)), packetB: digest(packetB) }));
      assert.equal(posts.length, failAt < 0 ? 5 : failAt + 1);
      for (const [index, post] of posts.entries()) {
        const body = JSON.parse(post.raw);
        assert.deepEqual(body.tools.map((tool: { name?: string; function?: { name: string } }) => tool.name ?? tool.function?.name),
          VERIFIER_REVIEW_TOOL_NAMES.map(name => "ans_" + name));
        const rows = body.messages ?? body.input;
        const last = rows.at(-1);
        const output = last.content ?? last.output;
        const actual = Array.isArray(output) ? output[0]?.text : output;
        if (index === 0 || index === 4) {
          assert.equal(last.role, "user");
          assert.equal(actual, index === 0 ? packetA : "new session");
          if (index === 4) assert.ok(!post.raw.includes("证据 A") && !post.raw.includes("证据 B"));
          assert.equal(post.phases.filter(phase => phase === "prompt").length, index === 0 ? 0 : 1);
        } else {
          assert.equal(last.tool_call_id ?? last.call_id, "review-" + (index - 1));
          assert.equal(actual, steps[index - 1]!.reply);
          assert.equal(post.phases.filter(phase => phase === "delivered").length, index - 1);
        }
        for (const entry of review) if ("requestId" in entry) assert.ok(!post.raw.includes(entry.requestId));
      }
      const expected = [["prompt", digest(packetA)], ...steps.flatMap((_, index) =>
        ["request", "delivered"].map(phase => [phase, "review-" + index])), ["prompt", digest("new session")]];
      assert.deepEqual(trace, failAt < 0 ? expected : expected.slice(0, failAt * 2));
      for (const entry of review) if (entry.phase === "delivered")
        assert.deepEqual({ ...entry, phase: "request" }, review.find(e => e.phase === "request" && e.callId === entry.callId));
    } finally {
      server.closeAllConnections();
      server.close();
      await close();
    }
  });
}
const sequence = [
  { name: "ans_verify_read", args: { id: "file", items: ["AC-1"] }, result: "issued ref1" + "x".repeat(49141) },
  { name: "ans_verify_submit", args: { id: "AC-1", status: "pass", detail: "verified", refs: [{ id: "ref1", use: "evidence" }] }, result: "accepted AC-1" },
  { name: "ans_verify_finish", args: { summary: "all checked" }, result: "finished" },
];

function verifierEngine(engines: ReturnType<typeof harness>): CodexEngineFactory {
  return async params => {
    const engine = await engines.factory(params);
    const request = engine.request.bind(engine);
    engine.request = async (method, args) => {
      const response = await request(method, args);
      if (method === "config/read") {
        const { config } = response as { config: { features: Record<string, boolean> } };
        for (const flag of params.configOverrides) {
          const match = /^features\.(\w+)=false$/.exec(flag);
          if (match) config.features[match[1]!] = false;
        }
      }
      return response;
    };
    return engine;
  };
}

async function fixture(version: 2 | 3 = 2, rule?: 3) {
  const engines = harness();
  // The test replaces the app host only. Use the real Provider mailbox and SDK MCP transport.
  const identity = rule === 3
    ? { ...binding, version: 3 as const, rule, teamId: "integration", contractDigest: "contract" }
    : { ...binding, version };
  const core = await createVerifierTransport(identity, "codex");
  const events: VerifierSessionEvent[] = [];
  const review: VerifierReviewEvent[] = [];
  const pump = (async () => {
    for await (const event of core.queue.stream) {
      if (event.verifierReview) {
        const entry = event.verifierReview;
        assert.equal(event.turnId, core.currentTurnId());
        assert.deepEqual(entry.binding, identity);
        assert.equal(entry.sourceTurnId, rule === 3 ? event.turnId : undefined);
        review.push(entry);
        if (entry.phase === "request") {
          const message = entry.tool === "verify_read" ? "read B" : "id" in entry.args && entry.args.id === "A" ? packetB : "complete";
          assert.ok(core.respond({ requestId: entry.requestId, ok: true, message }));
        }
        continue;
      }
      const entry = event.verifier!;
      events.push(entry);
      if (entry.phase === "request") {
        const result = sequence.find(item => item.name === "ans_" + entry.tool)?.result ?? "progress";
        assert.ok(core.respond({ requestId: entry.requestId, ok: true, message: result }));
      }
    }
  })();
  const turn = (id: string) => core.setTurn(id, new AbortController().signal);
  turn("turn-1");
  const input = options(".", engines, {
    verifierSession: true, verifierReview: core.review, tools: core.tools, currentTurnId: core.currentTurnId, webSearch: true,
    installedMcpServers: [{ name: "foreign", command: "never-run", args: [] }],
    turnLastResortMs: 30_000,
    engineFactory: verifierEngine(engines),
  });
  return { input, engines, turn, events, review, expect: core.expectPrompt, async close() { core.setTurn(); core.queue.close(); await pump; } };
}

test("verifier denies foreign roles, unbound, partial, extra or non-confirmable tools before starting", async () => {
  const { input, close, engines } = await fixture();
  try {
    const tools = input.tools;
    for (const patch of [{ verifierSession: undefined }, { tools: tools.slice(1) },
      { tools: [...tools, { ...tools[0]!, name: "run_shell" }] },
      { tools: tools.map(tool => ({ ...tool, confirmVerifierDelivery: undefined })) }])
      assert.throws(() => createCodexRuntimeAdapter({ ...input, ...patch }), /verifier/);
    await assert.rejects(createCodexRuntimeAdapter(input).bindRole(role), /verifier/);
    assert.equal(engines.engines.length, 0);
  } finally { await close(); }
});

test("unverified native features reject construction and remove the isolated catalog", async () => {
  const { input, engines, close } = await fixture();
  try {
    await assert.rejects(createCodexRuntimeAdapter({ ...input, engineFactory: engines.factory }).bindRole(verifier), /isolation/);
    const { cwd, configOverrides } = engines.engine.input;
    assert.ok(configOverrides.some(value => value.startsWith("model_catalog_json=")));
    assert.equal(existsSync(path.dirname(cwd)), false);
  } finally { await close(); }
});

function answer(response: ServerResponse, round: number, chat: boolean, broken: boolean) {
  const call = sequence[round];
  const callId = "call-" + round;
  if (broken && round === 1) {
    response.writeHead(400);
    response.end("fixture rejected POST");
    return;
  }
  if (chat) {
    const message: Record<string, unknown> = { role: "assistant", content: null };
    let reason = "stop";
    if (round === -1) message.content = "question";
    if (call) {
      reason = "tool_calls";
      message.tool_calls = [{ id: callId, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }];
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ choices: [{ finish_reason: reason, message }] }));
    return;
  }
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (type: string, data: object) => response.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
  const initial = { id: "resp_" + round, object: "response", created_at: 1, status: "in_progress", model: "fixture-model", output: [] };
  send("response.created", { response: initial });
  let item: Record<string, unknown>;
  if (call) item = { type: "function_call", id: "fc_" + round, call_id: callId, name: call.name, arguments: JSON.stringify(call.args) };
  else item = { type: "message", id: "msg_" + round, status: "completed", role: "assistant",
    content: [{ type: "output_text", text: round === -1 ? "question" : "", annotations: [] }] };
  send("response.output_item.added", { output_index: 0, item: { ...item, ...(call ? { arguments: "" } : { content: [] }) } });
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", { response: { ...initial, status: "completed", output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
  response.end();
}

for (const [wireApi, modelId, broken] of [
  ["chat", "fixture-model", false], ["chat", "fixture-model", true],
  ["responses", "fixture-model", false], ["responses", "fixture-model", true],
  ["responses", "gpt-5.5", false], ["responses", "gpt-6-astra", false],
] as const) {
  test("verifier localhost " + wireApi + " " + modelId + (broken ? " rejects result POST, no delivery" : " continuous read / submit / finish with no final text"),
    { timeout: 60_000 }, async () => {
      const { input, events, turn, close } = await fixture();
      const posts: Array<{ tools: string[]; raw: string; delivered: number }> = [];
      const server = createServer(async (request, response) => {
        let raw = "";
        for await (const part of request) raw += part;
        const body = JSON.parse(raw);
        const tools = (body.tools ?? []).map((spec: { name?: string; function?: { name: string } }) => spec.name ?? spec.function?.name);
        posts.push({ tools, raw, delivered: events.filter(event => event.phase === "delivered").length });
        answer(response, posts.length - 2, wireApi === "chat", broken);
      });
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const adapter = createCodexRuntimeAdapter({ ...input, wireApi, modelId, engineFactory: undefined,
        baseUrl: "http://127.0.0.1:" + address.port + "/v1" });
      try {
        const session = await adapter.bindRole(verifier);
        try {
          const identity = session.nativeLifecycle!.instanceId;
          const thread = session.nativeSessionId;
          await session.prompt("begin");
          turn("turn-2");
          if (broken) await assert.rejects(session.prompt("continue"), /400|POST|failed/i);
          else await session.prompt("continue");
          assert.equal(session.nativeLifecycle!.instanceId, identity);
          assert.equal(session.nativeSessionId, thread);
          await tick();
          const trace = events.map(entry => [entry.phase, entry.tool, entry.callId]);
          console.log(JSON.stringify({ wireApi, modelId, broken, identity, thread: session.nativeSessionId, trace,
            readBytes: Buffer.byteLength(sequence[0]!.result), resultPosts: posts.slice(2).map((post, index) => ({
              callId: "call-" + index, complete: post.raw.includes(sequence[index]?.result ?? "invalid"),
            })),
            posts: posts.map(({ tools, delivered }) => ({ tools, delivered })), externalModels: 0 }));
          assert.equal(posts.length, broken ? 3 : 5);
          for (const post of posts) {
            assert.deepEqual(post.tools, catalog);
            for (const event of events) assert.ok(!post.raw.includes(event.requestId));
          }
          assert.match(posts[1]!.raw, /question/);
          for (const [index, post] of posts.slice(2).entries()) {
            assert.equal(post.delivered, index);
            const body = JSON.parse(post.raw);
            const result = (body.messages ?? body.input).findLast((item: Record<string, unknown>) =>
              item.role === "tool" || item.type === "function_call_output");
            assert.equal(result.tool_call_id ?? result.call_id, "call-" + index);
            const output = result.content ?? result.output;
            assert.equal((Array.isArray(output) ? output[0]?.text : output) === sequence[index]!.result, true, "full tool output missing");
          }
          if (broken) assert.deepEqual(trace, [["request", "verify_read", "call-0"]]);
          else assert.deepEqual(trace, sequence.flatMap((step, index) =>
            ["request", "delivered"].map(phase => [phase, step.name.slice(4), "call-" + index])));
        } finally { await session.dispose(); }
      } finally {
        server.closeAllConnections();
        server.close();
        await close();
      }
    });
}

for (const mode of ["missing", "wrong-id", "changed-text", "abort", "native-file", "foreign-mcp", "web"]) {
  test("native verifier rejects " + mode + " without activating evidence", async () => {
    const { input, engines, events, close } = await fixture();
    const session = await createCodexRuntimeAdapter(input).bindRole(verifier);
    try {
      const engine = engines.engine;
      const { completion } = await start(session, engine);
      const call = await engine.call("verify_read", sequence[0]!.args, { callId: "read" });
      assert.deepEqual(call, { success: true, contentItems: [{ type: "inputText", text: sequence[0]!.result }] });
      await tick();
      assert.deepEqual(events.map(event => event.phase), ["request"]);
      const item = { type: "dynamicToolCall", id: "read", tool: "ans_verify_read", status: "completed", ...call };
      if (mode === "wrong-id") engine.event("item/completed", { ...item, id: "other" });
      if (mode === "changed-text") engine.event("item/completed", { ...item, contentItems: [{ type: "inputText", text: "other" }] });
      if (mode === "native-file") engine.event("item/started", { type: "imageView" });
      if (mode === "foreign-mcp") engine.mcpToolCall();
      if (mode === "web") engine.webSearch();
      if (mode === "abort") {
        engine.event("item/completed", item);
        engine.event("thread/tokenUsage/updated", {});
        await tick();
        await session.abort!();
        engine.event("item/started", { type: "agentMessage" });
        await completion;
      } else {
        engine.finish();
        await assert.rejects(completion, /verifier/);
      }
      await tick();
      assert.deepEqual(events.map(event => event.phase), ["request"]);
    } finally { await session.dispose(); await close(); }
  });
}

for (const mode of ["missing-id", "empty-response", "abort"]) {
  test("Chat verifier rejects " + mode + " without activating evidence", async () => {
    const { input, events, close } = await fixture();
    let requests = 0;
    const session = await createCodexRuntimeAdapter({ ...input, wireApi: "chat",
      async chatFetch(_url, init) {
        requests++;
        if (requests === 1) {
          const tool = { type: "function", id: mode === "missing-id" ? "" : "first",
            function: { name: "ans_verify_read", arguments: JSON.stringify(sequence[0]!.args) } };
          return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [tool] } }] });
        }
        if (mode === "abort") await new Promise<void>(resolve => init!.signal!.addEventListener("abort", () => resolve(), { once: true }));
        return Response.json({ choices: [{ finish_reason: "stop", message: mode === "abort" ? { role: "assistant", content: null } : {} }] });
      },
    }).bindRole(verifier);
    try {
      const completion = session.prompt("begin");
      if (mode === "abort") {
        await until(() => requests === 2);
        await session.abort!();
        await completion;
      } else await assert.rejects(completion, /verifier/);
      assert.deepEqual(events.map(event => event.phase), mode === "missing-id" ? [] : ["request"]);
    } finally { await session.dispose(); await close(); }
  });
}

test("v3 rejects mixed tool versions and absent private binding", async () => {
  const { input, close } = await fixture(3);
  try {
    for (const patch of [{ verifierSession: undefined }, { verifierReview: undefined }, { tools: input.tools.slice(1) },
      { tools: input.tools.map((tool, index) => index ? tool : { ...tool, name: "verify_finish" }) }])
      assert.throws(() => createCodexRuntimeAdapter({ ...input, ...patch }), /verifier/);
  } finally { await close(); }
});

const echo = (text: string) => ({ type: "userMessage", content: [{ type: "text", text }] });

// Dispatch the adapter's private handlers directly. No client process or external server.
async function localBridge(): Promise<CodexMcpModules> {
  type Client = InstanceType<CodexMcpModules["Client"]>;
  const handlers = new Map<unknown, (request: { params?: Record<string, unknown> }) => unknown>();
  class Peer { async connect() {} async close() {} }
  return {
    ListToolsRequestSchema: "list", CallToolRequestSchema: "call",
    InMemoryTransport: { createLinkedPair: () => [{}, {}] },
    Server: class extends Peer {
      setRequestHandler(key: unknown, handler: (request: { params?: Record<string, unknown> }) => unknown) {
        handlers.set(key, handler);
      }
    },
    Client: class extends Peer {
      listTools() { return handlers.get("list")!({}) as ReturnType<Client["listTools"]>; }
      callTool(params: Record<string, unknown>) { return handlers.get("call")!({ params }) as ReturnType<Client["callTool"]>; }
    },
  };
}

const ackBinding = { ...binding, version: 3 as const, rule: 3 as const, ackRule: 1 as const,
  teamId: "integration", contractDigest: "contract" };
const receiptBinding = { ...ackBinding, receiptRule: 1 as const };
function desktopHost(receipts = false) {
  const startedAt = Date.now();
  const state: Review = { version: 3, rule: 3, ackRule: 1, binding: receipts ? receiptBinding : ackBinding, locale: "zh-CN",
    fingerprint: "fixture", deadline: startedAt + 600000, seal: "", attempt: 1, pending: ["A"],
    ...(receipts && { receiptRule: 1, deadline: 0, startedAt, progressAt: startedAt }),
    turns: [], calls: [], packages: [], submissions: [], delivered: [], rows: [],
    budgets: { A: { bytes: 0, calls: 0, stalled: 0, lookups: 0 } } };
  // Frozen materials and storage are local fixtures. The host owns identity, accounting and recovery.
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
  ["unknown", "refs[1].id", { id: "private-old" }],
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

for (const wireApi of ["chat", "responses"] as const) for (const locale of ["zh-CN", "en-US"] as const) {
  test("Codex feedback " + wireApi + " " + locale + " corrects a submission after replay", { timeout: 15000 }, async t => {
    const prior = mainLocale();
    t.after(() => { createMainI18n(prior); });
    createMainI18n(locale);
    const { state, evidence, open } = desktopHost(true);
    state.locale = locale;
    state.feedbackRule = 1;
    state.binding = feedbackBinding;
    const calls = feedbackCases.map(([kind, field, patch, range], i) => ({
      kind, field, range, id: "submit-" + i, i,
      args: { status: "pass", detail: "private-original", refs: [
        { id: "private-result", use: "result" }, { id: "private-page", use: "call", line: 86, end: 172, ...patch },
      ] },
    }));
    // Only the signed-page facts are simulated. Use the desktop's actual issue renderer and journal.
    const submit = evidence.submit;
    evidence.submit = (args, pages) => {
      const sample = calls.find(row => stable(row.args.refs) === stable(args.refs));
      assert.ok(sample && sample.kind !== "schema");
      if (sample.kind !== "correct") rejectSubmission(sample.field, sample.kind, sample.range);
      return submit(args, pages);
    };
    const steps = calls.flatMap(call => call.i < 2 ? [call, call] : [call]);
    const host = open();
    const engines = harness();
    const core = await createVerifierTransport(feedbackBinding, "codex");
    const turn = "native-source";
    core.setTurn(turn, new AbortController().signal);
    core.expectPrompt(turn, host.prompt);
    host.started(turn);
    const messages = new Map<string, string>();
    const delivered: string[] = [];
    const pump = (async () => {
      for await (const event of core.queue.stream) {
        const entry = event.verifierReview!;
        assert.equal(entry.sourceTurnId, turn);
        const reply = await host.verifierReview.exchange(entry, turn);
        if (entry.phase === "rejected") {
          assert.equal(entry.code, "invalid-arguments");
          assert.equal(entry.feedbackBytes, Buffer.byteLength(entry.feedback!));
          messages.set(entry.callId, entry.feedback!);
        } else if (entry.phase === "request") {
          assert.ok(reply);
          assert.equal(reply.ok, entry.callId === calls.at(-1)!.id);
          messages.set(entry.callId, reply.message);
          assert.ok(core.respond(reply));
        } else if (entry.phase === "delivered") delivered.push(entry.callId);
      }
    })();
    let cursor = 0, beforeReplay: Review | undefined;
    const inspect = async (call: typeof calls[number], actual: string) => {
      await nextFrame();
      const { id, kind, field, range, i, args } = call;
      const row = state.calls[i];
      assert.equal(actual, messages.get(id));
      assert.equal(row.callId, id);
      assert.equal(row.bytes, Buffer.byteLength(actual));
      assert.equal(row.delivered, undefined);
      assert.equal(state.submissions.length, kind === "correct" ? 1 : 0);
      assert.equal(state.summary, undefined);
      assert.equal(state.budgets.A.stalled, kind === "correct" ? 0 : i + 1);
      if (kind === "correct") return;
      assert.equal(state.progressAt, state.startedAt);
      assert.equal(actual, row.feedback ?? row.message);
      assert.equal(digest(actual), row.feedbackDigest);
      if (kind === "schema") assert.equal(row.argumentDigest, digest(stable(["verify_submit", args])));
      else assert.equal(row.digest, digest(JSON.stringify(stable([state.binding, turn, "verify_submit", { ...args, id: "A" }]))));
      const issue = JSON.parse(actual);
      assert.equal(issue.field, field);
      assert.equal(issue.kind, kind === "schema" ? "arguments" : kind === "run" || kind === "joint" ? "combination" : "reference");
      assert.match(issue.reason, locale === "zh-CN" ? /[\u4e00-\u9fff]/ : /[a-z]+ [a-z]+/);
      assert.match(issue.action, locale === "zh-CN" ? /新调用号/ : /new call ID/);
      if (range) assert.ok(issue.action.includes(range));
      if (["offset", "length", "pair"].includes(kind)) assert.match(issue.action, /UTF-16/);
      if (kind === "search") assert.match(issue.action, /verify_read/);
      if (kind === "joint") assert.match(issue.action, /implementation.*call.*assertion.*result/);
      assert.doesNotMatch(actual, /private-|ansCallToken|ZodError|stack|verifierReplyId/);
      if (beforeReplay) {
        assert.deepEqual(state, beforeReplay);
        beforeReplay = undefined;
        t.diagnostic(JSON.stringify({ wireApi, locale, replay: id, calls: state.budgets.A.calls, bytes: state.budgets.A.bytes }));
      } else {
        if (i < 2) beforeReplay = structuredClone(state);
        t.diagnostic(JSON.stringify({ wireApi, locale, kind, id, input: feedbackCases[i][2],
          callDigest: row.argumentDigest ?? row.digest, bytes: row.bytes, digest: row.feedbackDigest, issue }));
      }
    };
    const session = await createCodexRuntimeAdapter(options(".", engines, {
      wireApi, verifierSession: true, verifierReview: core.review, tools: core.tools, currentTurnId: core.currentTurnId,
      engineFactory: verifierEngine(engines), mcpLoader: localBridge,
      async chatFetch(_url, init) {
        const row = JSON.parse(String(init!.body)).messages.at(-1);
        if (cursor) {
          const prior = steps[cursor - 1];
          assert.equal(row.role, "tool");
          assert.equal(row.tool_call_id, prior.id);
          await inspect(prior, row.content);
        }
        const call = steps[cursor++];
        if (!call) return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: null } }] });
        const tool_calls = [{ id: call.id, type: "function", function: { name: "ans_verify_submit", arguments: JSON.stringify(call.args) } }];
        return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls } }] });
      },
    })).bindRole(verifier);
    void pump.catch(() => session.abort!());
    try {
      if (wireApi === "chat") await session.prompt(host.prompt);
      else {
        const engine = engines.engine;
        const { completion } = await start(session, engine, host.prompt);
        engine.event("item/completed", echo(host.prompt));
        for (const call of steps) {
          const output = await engine.call("verify_submit", call.args, { callId: call.id });
          assert.equal(output.success, call.kind === "correct");
          const content = output.contentItems as { text: string }[];
          assert.equal(content.length, 1);
          await inspect(call, content[0].text);
          engine.event("item/completed", { id: call.id, type: "dynamicToolCall", tool: "ans_verify_submit",
            status: output.success ? "completed" : "failed", ...output });
          engine.event("thread/tokenUsage/updated", {});
        }
        engine.message("done");
        engine.finish();
        await completion;
      }
      await nextFrame();
      assert.deepEqual(delivered, [calls.at(-1)!.id]);
      assert.equal(state.budgets.A.calls, calls.length);
      assert.equal(state.summary, undefined);
      await host.verifierReview.settled();
      assert.equal(state.summary, "fixture");
      t.diagnostic(JSON.stringify({ wireApi, locale, delivered, calls: state.calls.length, summary: state.summary }));
    } finally { await session.dispose(); core.setTurn(); core.queue.close(); await pump; }
  });
}

for (const wireApi of ["chat", "responses"] as const) for (const fault of ["exception", "redaction"] as const) {
  test("Codex feedback " + wireApi + " stops on " + fault + " without exposing diagnostics", async () => {
    const engines = harness();
    const core = await createVerifierTransport(feedbackBinding, "codex");
    core.setTurn("origin", new AbortController().signal);
    core.expectPrompt("origin", packetA);
    const args = { status: "pass", detail: "private-original", refs: [{ id: "private-id", use: "call", end: 0 }] };
    let posts = 0;
    const session = await createCodexRuntimeAdapter(options(".", engines, {
      wireApi, verifierSession: true, verifierReview: core.review, currentTurnId: core.currentTurnId,
      tools: fault === "redaction" ? core.tools : core.tools.map(tool => ({ ...tool,
        async handler() { throw new Error("private-sdk-error"); },
      })),
      // Force the ordinary credential scrubber to match a field in the controlled schema feedback.
      env: { CODEX_API_KEY: fault === "redaction" ? "arguments" : "fixture-only" },
      engineFactory: verifierEngine(engines), mcpLoader: localBridge,
      async chatFetch() {
        assert.equal(++posts, 1);
        const tool_calls = [{ id: "bad", type: "function", function: { name: "ans_verify_submit", arguments: JSON.stringify(args) } }];
        return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls } }] });
      },
    })).bindRole(verifier);
    try {
      if (wireApi === "chat") {
        await assert.rejects(session.prompt(packetA), /Codex chat verifier (handler failed|feedback unavailable)/);
        assert.equal(posts, 1);
      } else {
        const engine = engines.engine;
        const { completion } = await start(session, engine, packetA);
        engine.event("item/completed", echo(packetA));
        const result = await engine.call("verify_submit", args, { callId: "bad" });
        assert.equal(result.success, false);
        assert.doesNotMatch(JSON.stringify(result), /private-|REDACTED|ZodError|stack/);
        await assert.rejects(completion, /verifier feedback unavailable/);
      }
    } finally { await session.dispose(); core.setTurn(); core.queue.close(); }
  });
}

const search = { id: "a", name: "verify_search", args: { id: "doc", query: "fixture" } };
const list = { id: "extra", name: "verify_list", args: { id: "index" } };
const early = { id: "early", name: "verify_submit", args: { status: "missing", detail: "No evidence", refs: [] } };
const fresh = { ...early, id: "fresh" };
const scenarios = ["batch", "changed", "edited", "wrong-id", "wrong-token", "drop", "disconnect", "submit", "unsettled", "unsigned"] as const;
type AckScenario = typeof scenarios[number] | "resume" | "progress";
async function runAck(wireApi: "chat" | "responses", scenario: AckScenario, host: ReturnType<typeof reviewSession>,
  advancePage?: () => void) {
  const engines = harness();
  const submitOnly = scenario === "submit" || scenario === "unsettled";
  const conflict = ["changed", "edited", "wrong-id", "wrong-token"].includes(scenario);
  const batches = scenario === "batch" ? [[search, list, early], [early], [fresh]]
    : scenario === "progress" ? [...Array.from({ length: 7 }, (_, i) =>
      [{ ...search, id: "page-" + i, args: { ...search.args, line: i + 1 } }]), [fresh]]
    : scenario === "resume" ? [[{ ...list, id: search.id }], [fresh]]
    : scenario === "changed" ? [[search, early], [{ ...early, args: { ...early.args, status: "blocked" } }]]
    : scenario === "unsettled" ? [[fresh], [list]] : [[submitOnly ? fresh : search]];
  const feedback: string[] = [];
  const phases: string[] = [];
  let round = 0;
  const chatFetch: typeof fetch = async (_url, init) => {
    const sent = JSON.parse(String(init!.body)).messages;
    if (round && sent.at(-1).tool_call_id.startsWith("page-")) advancePage?.();
    if (scenario === "unsigned" || round && (scenario === "disconnect" || scenario === "submit")
      || round === 2 && scenario === "unsettled") throw new Error("fixture disconnected");
    if (round && scenario === "drop")
      return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant" } }] });
    if (round) for (const row of sent.slice(-batches[round - 1]!.length)) {
      if (row.role === "tool" && ["early", "extra"].includes(row.tool_call_id)) feedback.push(row.content);
    }
    const batch = batches[round++];
    if (!batch) return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: null } }] });
    const tool_calls = batch.map(call => ({ type: "function", id: call.id,
      function: { name: "ans_" + call.name, arguments: JSON.stringify(call.args) } }));
    return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls } }] });
  };
  const adapter = createRuntimeAdapter({
    runtime: "codex", projectRoot: ".", skillRoot: ".", persistSession: false, modelId: "fixture-model",
    gate: () => ({ allowed: false, reason: "fixture", allowedByRoot: { project: [], skill: [] } }),
    verifierSession: host.verifierReview.binding, directDeliveryReadOnly: "snapshot",
    ...(scenario !== "progress" && { turnLastResortMs: 7000 }),
    providerFactories: { codex: config => createCodexRuntimeAdapter({
      ...config, wireApi, chatFetch, engineFactory: verifierEngine(engines), mcpLoader: localBridge,
      env: { CODEX_API_KEY: "fixture-only" },
      // Chat has no separate echo frame. Corrupt the receipt before it reaches the real mailbox.
      tools: scenario !== "wrong-token" && wireApi === "responses" ? config.tools : config.tools.map(tool => ({ ...tool,
        confirmVerifierDelivery: (token, id, text) => tool.confirmVerifierDelivery!(scenario === "wrong-token" ? "unknown" : token,
          scenario === "wrong-id" ? "other" : id, scenario === "edited" ? text + "!" : text),
      })),
    }) },
  });
  const live = await adapter.bindRole(verifier);
  let outcome: unknown;
  const consume = (async () => {
    for await (const event of live.events()) {
      if (event.kind === "settled") outcome = (event.detail as { outcome: string }).outcome;
      const entry = event.verifierReview;
      if (!entry) continue;
      assert.ok(event.turnId);
      assert.equal(entry.sourceTurnId, event.turnId);
      const reply = host.verifierReview.exchange(entry, event.turnId);
      phases.push(entry.phase === "rejected" ? entry.code : entry.phase);
      if (entry.phase === "rejected" && entry.code === "delivery-conflict") {
        await assert.rejects(reply);
        continue;
      }
      const result = await reply;
      if (entry.phase === "request") {
        assert.ok(result?.ok);
        assert.equal(result.requestId, entry.requestId);
        assert.ok(live.respondVerifier!(result));
      }
    }
  })();
  void consume.catch(() => live.abort!());
  try {
    const completion = live.prompt(host.prompt, { onTurnStarted: ({ turnId }) => host.started(turnId) });
    if (wireApi === "responses") {
      const engine = engines.engine;
      void completion.catch(() => {});
      if (advancePage) {
        await nextFrame();
        assert.equal(engine.turns, 1);
      } else await until(() => engine.turns > 0);
      const disconnect = () => engine.event("ans/transportClosed", {});
      if (scenario === "unsigned") disconnect();
      else {
        engine.event("item/completed", echo(host.prompt));
        for (const batch of batches) {
          for (const call of batch) {
            const reply = await engine.call(call.name, call.args, { callId: call.id });
            if (["early", "extra"].includes(call.id)) feedback.push((reply.contentItems as { text: string }[])[0]!.text);
            if (scenario === "drop") continue;
            engine.event("item/completed", { type: "dynamicToolCall", id: scenario === "wrong-id" ? "other" : call.id,
              tool: "ans_" + call.name, status: reply.success ? "completed" : "failed", ...reply,
              ...(scenario === "edited" && { contentItems: [{ type: "inputText", text: "changed" }] }) });
          }
          engine.event("thread/tokenUsage/updated", {});
          if (batch[0]!.id.startsWith("page-")) advancePage?.();
        }
        await nextFrame();
        if (["disconnect", "submit", "unsettled"].includes(scenario)) disconnect();
        else { engine.message("done"); engine.finish(); }
      }
    }
    if (scenario === "batch" || scenario === "resume" || scenario === "changed" || scenario === "progress") await completion;
    else await assert.rejects(completion, error => error instanceof Error && error.name !== "TimeoutError");
  } finally { await live.dispose(); await consume; }
  if (scenario === "batch" || scenario === "resume" || scenario === "progress") {
    assert.equal(outcome, "completed");
    await host.verifierReview.settled();
  } else if (scenario !== "changed") assert.notEqual(outcome, "completed");
  if (scenario === "batch") {
    assert.deepEqual(phases, ["prompt", "request", "waiting-delivery", "waiting-delivery", "delivered", "request", "delivered"]);
    assert.deepEqual(feedback, Array(3).fill(VERIFIER_REVIEW_WAIT_MESSAGE));
  } else if (conflict) {
    assert.ok(phases.includes("delivery-conflict"));
    assert.ok(!phases.includes("missing-delivery"));
  } else if (scenario === "drop" || scenario === "disconnect") assert.deepEqual(phases, ["prompt", "request", "missing-delivery"]);
  else if (scenario === "unsigned") assert.deepEqual(phases, []);
  else if (submitOnly) assert.deepEqual(phases, scenario === "submit" ? ["prompt", "request"] : ["prompt", "request", "delivered"]);
  console.log(JSON.stringify({ wireApi, scenario, outcome, phases }));
}

for (const wireApi of ["chat", "responses"] as const) {
  test("Codex feedback " + wireApi + " preserves waiting, receipt mismatch and interruption guards", async t => {
    for (const scenario of ["batch", "wrong-id", "disconnect", "submit"] as const) await t.test(scenario, async () => {
      const { state, open } = desktopHost(true);
      state.feedbackRule = 1;
      state.binding = feedbackBinding;
      const host = open();
      await runAck(wireApi, scenario, host);
      assert.equal(host.discardMissing(), false);
      host.verifierReview.isolated!();
      assert.equal(host.discardMissing(), scenario === "disconnect");
      assert.equal(state.submissions.length, scenario === "submit" || scenario === "batch" ? 1 : 0);
      assert.equal(state.summary, scenario === "batch" ? "fixture" : undefined);
    });
  });

  test("Codex receipt clock " + wireApi + " progresses for 4193 seconds in one turn", async t => {
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
    const { state, open } = desktopHost(true);
    await runAck(wireApi, "progress", open(), () => {
      assert.equal(state.progressAt, Date.now());
      t.mock.timers.tick(599_000);
      assert.equal(Date.now() - state.progressAt!, 599_000);
    });
    assert.equal(state.turns.length, 1);
    assert.ok(state.turns[0].closed);
    assert.equal(state.summary, "fixture");
    assert.equal(state.calls.length, 8);
    assert.ok(state.calls.every(call => call.delivered));
    const elapsed = state.calls.map(call => call.progressAt! - start);
    assert.deepEqual(elapsed, [1, 2, 3, 4, 5, 6, 7, 7].map(i => i * 599_000));
    t.diagnostic(JSON.stringify({ wireApi, elapsed, pages: 7, submissions: state.submissions.length }));
  });

  for (const mode of ["legacy", "abort"] as const) test("Codex receipt clock " + wireApi + " " + mode, async t => {
    const engines = harness();
    const core = await createVerifierTransport(mode === "legacy" ? ackBinding : receiptBinding, "codex");
    core.setTurn("clock", new AbortController().signal);
    core.expectPrompt("clock", packetA);
    const ready = Promise.withResolvers<void>();
    const session = await createCodexRuntimeAdapter(options(".", engines, {
      wireApi, verifierSession: true, verifierReview: core.review, tools: core.tools, currentTurnId: core.currentTurnId,
      engineFactory: verifierEngine(engines), mcpLoader: localBridge,
      async chatFetch(_url, init) {
        ready.resolve();
        await new Promise<void>(resolve => init!.signal!.addEventListener("abort", () => resolve(), { once: true }));
        throw new Error("fixture aborted");
      },
    })).bindRole(verifier);
    try {
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
      const sent = session.prompt(packetA);
      const checked = mode === "legacy" ? assert.rejects(sent, /最后兜底/) : sent;
      if (wireApi === "chat") await ready.promise;
      else { await nextFrame(); assert.equal(engines.engine.turns, 1); }
      t.mock.timers.tick(3_600_000);
      if (mode === "abort") await session.abort!();
      await checked;
      const settled = [];
      for await (const event of session.events()) {
        if (event.kind === "settled") { settled.push((event.detail as { outcome: string }).outcome); break; }
      }
      assert.deepEqual(settled, [mode === "legacy" ? "timed_out" : "aborted"]);
    } finally { await session.dispose(); core.setTurn(); core.queue.close(); }
  });

  for (const receipts of [false, true]) test("Codex " + (receipts ? "receipt" : "ack") + " desktop " + wireApi, { timeout: 60000 }, async t => {
    for (const scenario of scenarios) await t.test(scenario, async () => {
      const { state, open } = desktopHost(receipts);
      const host = open();
      await runAck(wireApi, scenario, host);
      assert.equal(host.discardMissing(), false);
      host.verifierReview.isolated!();
      if (scenario === "drop" || scenario === "disconnect") {
        assert.ok(host.discardMissing());
        assert.ok(state.calls[0].voided && state.turns[0].isolated);
        assert.equal(state.budgets.A.stalled, 1);
        assert.equal(state.delivered.length, 0);
        const next = open();
        assert.notEqual(next.prompt, host.prompt);
        const old = state.turns[0].turnId;
        await assert.rejects(host.verifierReview.exchange({ binding: receipts ? receiptBinding : ackBinding, phase: "delivered",
          callId: search.id, requestId: state.calls[0].requestId!, sourceTurnId: old, tool: "verify_search", args: search.args }, old));
        await runAck(wireApi, "resume", next);
        assert.notEqual(state.turns[0].sessionId, state.turns[1].sessionId);
        assert.deepEqual(state.packages.map(pack => pack.delivered), [true, true]);
        assert.equal(state.calls[1].page?.request.op, "list");
        assert.equal(state.calls[1].delivered, true);
        assert.equal(state.summary, "fixture");
      } else if (scenario === "batch") {
        assert.equal(state.calls[0].deliveredAfter, 3);
        assert.deepEqual(state.calls.map(call => call.callId), ["a", "extra", "early", "fresh"]);
        assert.equal(state.budgets.A.calls, 4);
        assert.equal(state.budgets.A.bytes, state.packages[0].bytes + state.calls.reduce((sum, c) => sum + c.bytes!, 0));
        assert.equal(state.submissions.length, 1);
        assert.equal(state.summary, "fixture");
      } else {
        assert.equal(host.discardMissing(), false);
        reviewFailure(state, new Error("incomplete turn"));
        assert.equal(state.stop, "delivery");
        assert.equal(state.submissions.length, ["submit", "unsettled"].includes(scenario) ? 1 : 0);
        assert.equal(state.summary, undefined);
      }
    });
  });
}
const lookups = [
  { name: "verify_list", args: { id: "index", offset: 0 } },
  { name: "verify_search", args: { id: "doc", query: "assert", line: 1 } },
  { name: "verify_read", args: { id: "doc", line: 1, end: 2, offset: 3 } },
  { name: "verify_receipt", args: { id: "receipt", channel: "stderr", offset: 0 } },
];

for (const wireApi of ["chat", "responses"] as const) {
  test("rule 3 " + wireApi + " binds five tools and receipts to the original request across turns", { timeout: 15_000 }, async t => {
    const { input, engines, turn, expect, review, close } = await fixture(3, 3);
    const submitTool = input.tools.find(tool => tool.name === "verify_submit")!;
    const late = { name: submitTool.name, id: "late", args: { status: "missing", detail: "old", refs: [] } };
    let delayed: Parameters<typeof submitTool.handler>[0] | undefined;
    const tools = input.tools.map(tool => tool !== submitTool ? tool : {
      ...tool, async handler(call: Parameters<typeof tool.handler>[0]) {
        // Hold this invocation outside the real mailbox until the next prompt was acknowledged.
        if (call.toolCallId === late.id) {
          delayed = call;
          return { ok: false, message: VERIFIER_REVIEW_REJECTION_MESSAGE };
        }
        if (call.toolCallId === "blocked") {
          await tick();
          assert.equal(review.at(-1)?.phase, "prompt");
          assert.equal(review.at(-1)?.sourceTurnId, "origin-blocked");
          assert.ok(delayed);
          assert.equal(delayed.verifierSourceTurnId, "origin-pass");
          // Keep cancellation from masking a provenance failure.
          for (const verifierSourceTurnId of [delayed.verifierSourceTurnId, undefined]) {
            assert.equal((await tool.handler({ ...delayed, signal: undefined, verifierSourceTurnId })).ok, false);
          }
        }
        return tool.handler(call);
      },
    });
    type Call = { name: string; id: string; args: Record<string, unknown> };
    let batches: Call[][] = [];
    let source: string | undefined;
    let sourceReads = 0;
    const checkTools = (entries: { name: string; inputSchema: object }[]) => {
      assert.deepEqual(entries, tools.map(tool => ({ name: "ans_" + tool.name, inputSchema: tool.inputSchema })));
      assert.deepEqual(tools.map(tool => tool.name), VERIFIER_REVIEW_TOOL_NAMES);
      for (const tool of tools) {
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.ok(!Object.hasOwn(tool.inputSchema.properties as object, tool === tools.at(-1) ? "id" : "items"));
      }
    };
    const session = await createCodexRuntimeAdapter({ ...input, wireApi, tools,
      currentTurnId() { sourceReads++; return source; },
      async chatFetch(_url, init) {
        const body = JSON.parse(String(init!.body));
        checkTools(body.tools.map(({ function: fn }: { function: { name: string; parameters: object } }) =>
          ({ name: fn.name, inputSchema: fn.parameters })));
        assert.doesNotMatch(String(init!.body), /verifierReplyId|ansCallToken/);
        const batch = batches.shift();
        if (!batch) return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: null } }] });
        const tool_calls = batch.map(call => ({ type: "function", id: call.id,
          function: { name: "ans_" + call.name, arguments: JSON.stringify(call.args) } }));
        return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls } }] });
      },
    }).bindRole(verifier);
    try {
      await assert.rejects(session.prompt(packetA), /requires a source turn/);
      assert.equal(review.length, 0);
      let oldNative: string | undefined;
      for (const status of ["pass", "blocked", "missing", "defect"]) {
        source = "origin-" + status;
        const prompt = "packet " + status;
        turn(source);
        expect(source, prompt);
        const answer = { name: submitTool.name, id: status, args: { status, detail: "checked",
          refs: ["missing", "blocked"].includes(status) ? [] : [{ id: "rA", use: "evidence" }] } };
        const queries = lookups.map(item => ({ ...item, id: item.name }));
        const accepted = status === "pass" ? [...queries, answer] : [answer];
        batches = status === "pass" ? [
          [{ ...queries[0]!, id: "items", args: { id: "index", items: [] } },
            { ...answer, id: "number", args: { ...answer.args, id: "A" } },
            { ...answer, id: "spoof", args: { ...answer.args, verifierSourceTurnId: "other" } }],
          ...queries.map(item => [item]),
          [answer, { ...late, id: "early" }, late],
        ] : [[answer]];
        sourceReads = 0;
        if (wireApi === "chat") await session.prompt(prompt);
        else {
          const engine = engines.engine;
          const { completion, nativeTurnId } = await start(session, engine, prompt);
          const declared = engine.requests.find(row => row.method === "thread/start")!.params.dynamicTools as { name: string; inputSchema: object }[];
          checkTools(declared.map(({ name, inputSchema }) => ({ name, inputSchema })));
          engine.event("item/completed", echo(prompt));
          for (const batch of batches) {
            for (const call of batch) {
              const reply = await engine.call(call.name, call.args, { callId: call.id });
              assert.equal(reply.success, accepted.some(item => item.id === call.id));
              engine.event("item/completed", { type: "dynamicToolCall", id: call.id, tool: "ans_" + call.name,
                status: reply.success ? "completed" : "failed", ...reply });
            }
            engine.event("thread/tokenUsage/updated", {});
          }
          engine.message("done");
          if (oldNative) assert.equal((await engine.call(late.name, late.args, { turnId: oldNative, callId: "old" })).success, false);
          oldNative = nativeTurnId;
          engine.finish();
          await completion;
        }
        await tick();
        assert.equal(sourceReads, 1);
        const trace = review.filter(event => event.sourceTurnId === source);
        assert.equal(trace[0]?.phase, "prompt");
        assert.deepEqual(trace.flatMap(event => event.phase === "rejected" ? [[event.callId, event.code]] : []),
          status === "pass" ? [["items", "invalid-arguments"], ["number", "invalid-arguments"],
            ["spoof", "invalid-arguments"], ["early", "unconfirmed-delivery"]] : []);
        assert.deepEqual(trace.flatMap(event => "tool" in event ? [[event.phase, event.callId, event.tool, event.args]] : []),
          accepted.flatMap(call => ["request", "delivered"].map(phase => [phase, call.id, call.name, call.args])));
        for (const event of trace) if (event.phase === "delivered")
          assert.deepEqual({ ...event, phase: "request" }, trace.find(e => e.phase === "request" && e.callId === event.callId));
        t.diagnostic(JSON.stringify({ wireApi, source, status, accepted: accepted.map(call => call.name), externalModels: 0 }));
      }
    } finally { await session.dispose(); await close(); }
  });
}

const batch = [
  { id: "unknown", name: "shell", args: { value: "hidden-input" } },
  { id: "bad", name: "verify_read", args: ["hidden-input"] },
  { id: "ok", name: "verify_submit", args: submit("A") },
  { id: "early", name: "verify_submit", args: submit("B") },
  { id: "last", name: "verify_finish", args: { summary: "hidden-input" } },
];

for (const wireApi of ["chat", "responses"] as const) {
  test("v3 " + wireApi + " accounts for mixed denials in order, including same-batch pre-submission", async () => {
    const { input, engines, expect, review, close } = await fixture(3);
    expect("turn-1", packetA);
    const results: string[] = [];
    let rounds = 0;
    const session = await createCodexRuntimeAdapter({ ...input, wireApi, async chatFetch(_url, init) {
      if (!rounds++) {
        const tool_calls = batch.map(call => ({ id: call.id, type: "function",
          function: { name: "ans_" + call.name, arguments: JSON.stringify(call.args) } }));
        return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls } }] });
      }
      for (const row of JSON.parse(String(init!.body)).messages) if (row.role === "tool") results.push(row.content);
      return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "done" } }] });
    } }).bindRole(verifier);
    try {
      if (wireApi === "chat") await session.prompt(packetA);
      else {
        const engine = engines.engine;
        const { completion } = await start(session, engine, packetA);
        engine.event("item/completed", echo(packetA));
        const replies = await Promise.all(batch.map(call => engine.call(call.name, {}, { arguments: call.args, callId: call.id })));
        for (const [i, reply] of replies.entries()) {
          results.push((reply.contentItems as { text: string }[])[0]!.text);
          engine.event("item/completed", { type: "dynamicToolCall", id: batch[i]!.id, tool: "ans_" + batch[i]!.name,
            status: reply.success ? "completed" : "failed", ...reply });
        }
        engine.event("thread/tokenUsage/updated", {});
        await tick();
        assert.ok(!review.some(entry => entry.phase === "delivered"));
        engine.message("done");
        engine.finish();
        await completion;
      }
      await tick();
      assert.deepEqual(results, batch.map(call => call.id === "ok" ? packetB : VERIFIER_REVIEW_REJECTION_MESSAGE));
      const trace = review.map(entry => entry.phase === "prompt" ? ["prompt"] :
        entry.phase === "rejected" ? ["rejected", entry.callId, entry.category, entry.code] : [entry.phase, entry.callId]);
      console.log(JSON.stringify({ wireApi, trace, externalModels: 0 }));
      assert.deepEqual(trace, [["prompt"], ["rejected", "unknown", "other", "unavailable-tool"],
        ["rejected", "bad", "lookup", "invalid-arguments"], ["request", "ok"],
        ["rejected", "early", "submit", "unconfirmed-delivery"], ["rejected", "last", "other", "unavailable-tool"], ["delivered", "ok"]]);
      assert.ok(!JSON.stringify(review).includes("hidden-input"));
    } finally { await session.dispose(); await close(); }
  });

  for (const mode of ["echo-only", "changed", "deleted", "cancel", "cancel-result"]) {
    test("v3 " + wireApi + " " + mode + " cannot activate evidence", async () => {
      const { input, engines, expect, review, close } = await fixture(3);
      const actual = mode === "changed" ? packetA + "!" : mode === "deleted" ? "" : packetA;
      expect("turn-1", packetA);
      let rounds = 0;
      const session = await createCodexRuntimeAdapter({ ...input, wireApi, async chatFetch(_url, init) {
        rounds++;
        if (mode === "cancel-result" && rounds === 1) {
          const tool = { type: "function", id: "first", function: { name: "ans_verify_submit", arguments: JSON.stringify(submit("A")) } };
          return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [tool] } }] });
        }
        if (mode.startsWith("cancel")) await new Promise<void>(resolve => init!.signal!.addEventListener("abort", () => resolve(), { once: true }));
        return Response.json({ choices: [{ finish_reason: "stop", message: { role: mode === "echo-only" ? "user" : "assistant", content: packetA } }] });
      } }).bindRole(verifier);
      try {
        if (wireApi === "chat") {
          const completion = session.prompt(actual);
          if (mode.startsWith("cancel")) {
            await until(() => rounds === (mode === "cancel" ? 1 : 2));
            await session.abort!();
            await completion;
          } else await assert.rejects(completion, /verifier/);
        } else {
          const engine = engines.engine;
          const { completion } = await start(session, engine, packetA);
          engine.event("item/completed", echo(actual));
          await tick();
          assert.deepEqual(review, []);
          if (mode === "cancel-result") {
            const result = await engine.call("verify_submit", submit("A"), { callId: "first" });
            engine.event("item/completed", { type: "dynamicToolCall", id: "first", tool: "ans_verify_submit", status: "completed", ...result });
            engine.event("thread/tokenUsage/updated", {});
            await tick();
          }
          if (mode.startsWith("cancel")) {
            await session.abort!();
            engine.message("late");
            await completion;
          } else {
            if (mode !== "echo-only") engine.message(packetA);
            engine.finish();
            await assert.rejects(completion, /verifier/);
          }
        }
        await tick();
        assert.deepEqual(review.map(event => event.phase), mode === "cancel-result" ? ["prompt", "request"] : []);
      } finally { await session.dispose(); await close(); }
    });
  }
}
