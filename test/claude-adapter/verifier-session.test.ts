import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as SDK from "@anthropic-ai/claude-agent-sdk";
import { VERIFIER_TOOL_NAMES, type RoleSession, type RuntimeProviderOptions, type VerifierSessionBinding } from "../../src/model/runtime.ts";
import type { ResolvedRole } from "../../src/model/role.ts";
import { createVerifierTransport } from "../../src/provider/runtime/tools.ts";
import { createClaudeRuntimeAdapter } from "../../src/provider/claude/session.ts";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";

const binding: VerifierSessionBinding = { version: 2, projectId: "project", taskId: "task", revisionId: null,
  candidateId: "candidate", jobId: "job", attempt: 1 };
const role: ResolvedRole = { id: "verifier", kind: "built-in-governance", cardText: "loopback",
  boundary: { entries: [], boundarySource: "fixture", acceptance: { accepted: true, source: "fixture" } },
  boundarySource: "fixture", location: { card: "fixture", boundary: "fixture" } };

test("Claude rejects partial, mixed, unbound and non-verifier tool sets before SDK startup", async () => {
  const { tools } = await createVerifierTransport(binding, "claude");
  const config: RuntimeProviderOptions = { runtime: "claude", projectRoot: ".", skillRoot: ".",
    tools, verifierSession: true, currentTurnId: () => "turn",
    interactionGate: { begin() {}, end() {}, isWaiting: () => false, onChange: () => () => {} } };
  for (const patch of [{ verifierSession: undefined }, { judgeMode: true as const }, { tools: tools.slice(1) },
    { tools: [...tools, { ...tools[0]!, name: "run_shell" }] }, { tools: [...tools.slice(1), tools[1]!] },
    { tools: tools.map(tool => ({ ...tool, confirmVerifierDelivery: undefined })) }]) {
    assert.throws(() => createClaudeRuntimeAdapter({ ...config, ...patch }), /verifier/);
  }
  await assert.rejects(createClaudeRuntimeAdapter(config).bindRole({ ...role, kind: "project" }), /verifier/);
});

const page = { id: "doc", items: ["A"] };
const script = [
  ["verify_list", { id: "index", items: [] }],
  ["verify_read", { ...page, line: 2 }],
  ["verify_search", { ...page, query: "needle" }],
  ["verify_progress", {}],
  ["verify_receipt", { ...page, channel: "stderr" }],
  ["verify_progress", {}],
  ["verify_progress", {}],
  null,
  ["verify_submit", { id: "A", status: "pass", detail: "fixture", refs: [{ id: "q", use: "result" }] }],
  ["verify_finish", { summary: "done" }],
  null,
  ["verify_read", page],
] as const;
const replyFor = (id: string) => JSON.stringify({ id, reply: "private fixture result " + id,
  ...(id === "toolu_fixture_1" ? { page: "测".repeat(16000) } : {}) });
const expectedNames = VERIFIER_TOOL_NAMES.map(name => "mcp__ans__" + name).sort();

// Real CLI, SDK, MCP server, schemas, handlers, mailbox and hooks. Only the HTTP peer is scripted.
// Observe real SDK frames. Drop one and corrupt another to prove the handler alone cannot confirm.
test("Claude native loopback verifies tool declarations, IDs, delivery, follow-up, empty text and cancellation",
  { timeout: 65000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "ans-claude-verifier-"));
  const key = "sk-ant-api03-loopback-FAKE-NOT-A-CREDENTIAL";
  let index = 0;
  const received: string[] = [], requests: string[] = [], delivered: string[] = [], echoes: string[] = [];
  const sessions = new Set<string>(), turns = new Set<string>();
  const responseLengths: number[] = [];
  let interrupting = false;
  let failure: unknown, session: RoleSession | undefined, queries = 0;
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.socket.remoteAddress, "127.0.0.1");
      assert.equal(req.headers["x-api-key"], key);
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) raw += chunk;
      if (req.url?.includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":100}');
        return;
      }
      if (!req.url?.startsWith("/v1/messages")) { res.writeHead(404).end(); return; }
      const body = JSON.parse(raw);
      // CLI 2.1.299 asks once more on empty text before returning a success result.
      const i = interrupting ? 11 : index++;
      const call = i < 10 || interrupting ? script[i] : null;
      assert.deepEqual(body.tools.map((tool: { name: string }) => tool.name).sort(), expectedNames);
      if (i === 0) console.log("wire tools", expectedNames);
      if (i && i <= 10 && script[i - 1]) {
        const id = "toolu_fixture_" + (i - 1);
        const blocks = body.messages.flatMap((m: { content: unknown }) => m.content);
        const result = blocks.find((b: { tool_use_id?: string }) => b.tool_use_id === id);
        if (!result) console.log("missing wire result", i, blocks.map((b: { type: string; tool_use_id?: string; id?: string }) => [b.type, b.tool_use_id, b.id]));
        assert.equal(result?.type, "tool_result");
        const text = typeof result.content === "string" ? result.content : result.content[0].text;
        // The CLI can append a newline before separate system reminder blocks on the wire.
        if (id !== "toolu_fixture_5") {
          assert.ok(text.startsWith(replyFor(id)), id + " wire length " + text.length);
          assert.match(text.slice(replyFor(id).length), /^\n*$/);
        }
        else assert.equal(result.is_error, true);
        received.push(id);
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const send = (type: string, data: object = {}) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
      send("message_start", { message: { id: "msg_fixture_" + i, model: body.model, type: "message", role: "assistant",
        content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
      send("content_block_start", { index: 0, content_block: call
        ? { type: "tool_use", id: "toolu_fixture_" + i, name: "mcp__ans__" + call[0], input: {} }
        : { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(call[1]) }
        : { type: "text_delta", text: i === 7 ? "continue" : "" } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
      send("message_stop");
      res.end();
    } catch (error) { failure ??= error; res.writeHead(400).end(); }
  });
  t.after(async () => {
    await session?.dispose();
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const adapter = createRuntimeAdapter({
    runtime: "claude", projectRoot: root, skillRoot: root, persistSession: false,
    gate: () => ({ allowed: false, reason: "fixture", allowedByRoot: { project: [], skill: [] } }),
    verifierSession: binding, directDeliveryReadOnly: "snapshot", modelId: "claude-sonnet-4-6",
    baseUrl: "http://127.0.0.1:" + address.port, turnLastResortMs: 25000, requestAttemptMax: 1,
    providerFactories: { claude: options => createClaudeRuntimeAdapter({ ...options,
      installedMcpServers: [{ name: "foreign", command: "never-run", args: [] }], webSearch: true },
    { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: root, TMPDIR: root,
      ANTHROPIC_API_KEY: key, ANS_CLAUDE_WEB_SEARCH: "1" }, loadSdk: async () => ({
      createSdkMcpServer: SDK.createSdkMcpServer,
      query: params => {
        queries++;
        const opts = params.options!;
        assert.deepEqual(opts.tools, []);
        assert.deepEqual(opts.allowedTools?.slice().sort(), expectedNames);
        assert.deepEqual(Object.keys(opts.mcpServers!), ["ans"]);
        assert.equal(opts.persistSession, false);
        assert.equal(opts.strictMcpConfig, true);
        const actual = SDK.query({ ...params, options: { ...opts, env: { ...opts.env,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_AUTOUPDATER: "1" } } });
        const observed = (async function* () {
          for await (const message of actual) {
            if (message.type === "result" && message.subtype === "success") {
              responseLengths.push(message.result.length);
              console.log("native result", message.subtype, message.result.length);
            }
            if (message.type === "system" && message.subtype === "init") {
              sessions.add(message.session_id);
              assert.deepEqual(message.tools.slice().sort(), expectedNames);
              console.log("native catalog", message.session_id, message.tools);
            }
            if (message.type === "user" && Array.isArray(message.message.content)) {
              const block = message.message.content.find(b => b.type === "tool_result");
              if (block?.type === "tool_result") {
                const id = block.tool_use_id;
                echoes.push(id);
                assert.ok(!delivered.includes(id));
                console.log("SDK user.tool_result", id, message.session_id, block.is_error, JSON.stringify(block.content)?.length);
                if (id === "toolu_fixture_2") continue;
                if (id === "toolu_fixture_3") block.content = "truncated";
                if (id === "toolu_fixture_6") block.is_error = true;
              }
            }
            yield message;
          }
        })();
        return Object.assign(observed, { close: () => actual.close(), interrupt: () => actual.interrupt() }) as unknown as SDK.Query;
      },
    }) }) },
  });
  session = await adapter.bindRole(role);
  const live = session;
  const consume = (async () => {
    for await (const event of live.events()) {
      assert.doesNotMatch(JSON.stringify(event), /private fixture result|verifierReplyId|__ans_call_context/);
      if (event.verifier) {
        const { phase, requestId, callId, tool, args } = event.verifier;
        turns.add(event.turnId!);
        assert.deepEqual([tool, args], script[Number(callId.split("_").at(-1))]);
        console.log("mailbox", phase, tool, callId, event.turnId);
        if (phase === "request") {
          requests.push(callId);
          if (callId === "toolu_fixture_11") {
            await live.abort!();
            assert.equal(live.respondVerifier!({ requestId, message: replyFor(callId), ok: true }), false);
            break;
          }
          assert.ok(live.respondVerifier!({ requestId, message: replyFor(callId), ok: callId !== "toolu_fixture_5" }));
        } else delivered.push(callId);
      }
    }
  })();
  void consume.catch(error => { failure = error; void live.abort!(); });
  try {
    await live.prompt("verify");
    await live.prompt("continue");
    assert.deepEqual(responseLengths, [8, 0]);
    interrupting = true;
    await assert.rejects(live.prompt("interrupt"), { name: "AbortError" });
    await consume;
  } catch (error) { throw failure ?? error; }
  if (failure) throw failure;
  console.log("wire tool results", received, "delivered", delivered);
  assert.equal(queries, 1);
  assert.equal(sessions.size, 1);
  assert.equal(turns.size, 3);
  const ids = [0, 1, 2, 3, 4, 5, 6, 8, 9].map(i => "toolu_fixture_" + i);
  assert.deepEqual(received, ids);
  assert.deepEqual(echoes, ids);
  assert.deepEqual(requests, [...ids, "toolu_fixture_11"]);
  assert.deepEqual(delivered, [0, 1, 4, 8, 9].map(i => "toolu_fixture_" + i));
});
