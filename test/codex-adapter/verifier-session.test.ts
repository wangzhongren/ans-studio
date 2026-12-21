import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_REJECTION_MESSAGE, type VerifierReviewEvent, type VerifierSessionEvent } from "../../src/model/runtime.ts";
import { createCodexRuntimeAdapter } from "../../src/provider/codex/session.ts";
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

async function fixture(version: 2 | 3 = 2) {
  const engines = harness();
  // The test replaces the app host only. Use the real Provider mailbox and SDK MCP transport.
  const core = await createVerifierTransport({ ...binding, version }, "codex");
  const events: VerifierSessionEvent[] = [];
  const review: VerifierReviewEvent[] = [];
  const pump = (async () => {
    for await (const event of core.queue.stream) {
      if (event.verifierReview) {
        const entry = event.verifierReview;
        assert.equal(event.turnId, core.currentTurnId());
        assert.deepEqual(entry.binding, { ...binding, version: 3 });
        review.push(entry);
        if (entry.phase === "request") {
          const message = entry.tool === "verify_read" ? "read B" : entry.args.id === "A" ? packetB : "complete";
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
