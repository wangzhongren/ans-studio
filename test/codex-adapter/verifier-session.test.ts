import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { VERIFIER_TOOL_NAMES, type VerifierSessionEvent } from "../../src/model/runtime.ts";
import { createCodexRuntimeAdapter } from "../../src/provider/codex/session.ts";
import { createVerifierTransport } from "../../src/provider/runtime/tools.ts";
import { harness, options, role, start, tick, until } from "./fixtures.ts";

const verifier = { ...role, id: "verifier", kind: "built-in-governance" as const };
const catalog = VERIFIER_TOOL_NAMES.map(name => "ans_" + name);
const binding = { version: 2 as const, projectId: "project", taskId: "task", candidateId: "candidate", revisionId: null, jobId: "job", attempt: 1 };
const sequence = [
  { name: "ans_verify_read", args: { id: "file", items: ["AC-1"] }, result: "issued ref1" + "x".repeat(49141) },
  { name: "ans_verify_submit", args: { id: "AC-1", status: "pass", detail: "verified", refs: [{ id: "ref1", use: "evidence" }] }, result: "accepted AC-1" },
  { name: "ans_verify_finish", args: { summary: "all checked" }, result: "finished" },
];

async function fixture() {
  const engines = harness();
  // The test replaces the app host only. Use the real Provider mailbox and SDK MCP transport.
  const core = await createVerifierTransport(binding, "codex");
  const events: VerifierSessionEvent[] = [];
  const pump = (async () => {
    for await (const event of core.queue.stream) {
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
    verifierSession: true, tools: core.tools, currentTurnId: core.currentTurnId, webSearch: true,
    installedMcpServers: [{ name: "foreign", command: "never-run", args: [] }],
    turnLastResortMs: 30_000,
    async engineFactory(params) {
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
    },
  });
  return { input, engines, turn, events, async close() { core.setTurn(); core.queue.close(); await pump; } };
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
