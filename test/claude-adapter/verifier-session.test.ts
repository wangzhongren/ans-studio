import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { reviewSession, reviewFailure, type Review } from "../../app/desktop/direct-delivery-session-review.ts";
import type { SessionEvidence } from "../../app/desktop/direct-delivery-session-evidence.ts";
import { rejectSubmission, type FeedbackReason } from "../../app/desktop/direct-delivery-feedback.ts";
import { stable } from "../../app/desktop/direct-delivery-file-store.ts";
import { createMainI18n, mainLocale } from "../../app/desktop/i18n.ts";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_WAIT_MESSAGE, type VerifierReviewEvent } from "../../src/model/runtime.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as SDK from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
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

const reviewBinding = { ...binding, version: 3 as const };
test("Claude review requires an isolated matching transport and tool version", async () => {
  const { tools, review } = await createVerifierTransport(reviewBinding, "claude");
  const v2 = await createVerifierTransport(binding, "claude");
  const config: RuntimeProviderOptions = { runtime: "claude", projectRoot: ".", skillRoot: ".",
    tools, verifierSession: true, verifierReview: review, currentTurnId: () => "turn",
    interactionGate: { begin() {}, end() {}, isWaiting: () => false, onChange: () => () => {} } };
  for (const patch of [{ verifierSession: undefined }, { verifierReview: undefined }, { tools: v2.tools },
    { judgeMode: true as const }, { tools: tools.slice(1) }, { tools: [...tools.slice(1), tools[1]!] }]) {
    assert.throws(() => createClaudeRuntimeAdapter({ ...config, ...patch }), /verifier/);
  }
  await assert.rejects(createClaudeRuntimeAdapter(config).bindRole({ ...role, id: "worker" }), /verifier/);
});
const reviewNames = VERIFIER_REVIEW_TOOL_NAMES.map(name => "mcp__ans__" + name).sort();
const submit = (id: string) => ({ id, status: "pass", detail: "fixture", refs: [{ id: "q" + id, use: "result" }] });
const first = 'Review one\n{"packet":{"id":"A","ref":"qA","text":"首项"}}';
const next = JSON.stringify({ accepted: "A", packet: { id: "B", ref: "qB", text: "后".repeat(15000) } });
const answers: Record<string, string> = { a: next, b: '{"accepted":"B","rotate":true}', read: '{"ref":"read-ref"}' };
type Call = [string, string, object];
const one: Call = ["a", "verify_submit", submit("A")];
const mixed: Call[] = [["unknown", "verify_finish", {}], ["bad", "verify_read", { invalid: "private-arg" }],
  one, ["early", "verify_submit", submit("B")]];
const teamBinding = { ...reviewBinding, rule: 3 as const, teamId: "integration", contractDigest: "fixture" };
const missing = { status: "missing", detail: "No evidence", refs: [] };
const teamBatches: Call[][] = [
  [["old-list", "verify_list", { id: "index", items: [] }], ["list", "verify_list", { id: "index" }]],
  [["search", "verify_search", { id: "doc", query: "needle" }]],
  [["read", "verify_read", { id: "doc", line: 1 }]],
  [["receipt", "verify_receipt", { id: "log", channel: "stdout" }]],
  [["old-id", "verify_submit", submit("A")], ["spoof", "verify_submit", { ...missing, verifierSourceTurnId: "fake" }],
    ["pass", "verify_submit", { status: "pass", detail: "ok", refs: [{ id: "qA", use: "result" }] }],
    ["early", "verify_submit", missing]],
  [],
  [["missing", "verify_submit", missing]], [],
  [["blocked", "verify_submit", { ...missing, status: "blocked" }]], [],
  [["defect", "verify_submit", { ...missing, status: "defect", repairPaths: ["src/app.ts"] }]], [],
];
const ackBinding = { ...teamBinding, ackRule: 1 as const };
const receiptBinding = { ...ackBinding, receiptRule: 1 as const };
const ackLookup: Call = ["a", "verify_search", { id: "doc", query: "fixture" }];
const ackEarly: Call = ["early", "verify_submit", missing];
const ackBatches: Call[][] = [
  [ackLookup, ["extra", "verify_list", { id: "index" }], ackEarly], [ackEarly],
  [["fresh", "verify_submit", missing]], [],
];
const ackCases = ["ack-batch", "ack-changed", "ack-edited", "ack-wrong-id", "ack-drop", "ack-interrupt",
  "ack-submit", "ack-unsettled"] as const;
const cases = ["review", "rotate", "team", "team-tamper", "prompt-edited", "echo-edited", "echo-dropped", "echo-only",
  "interrupted", "cross-session", "cancel", "503"] as const;

// Exercise the actual desktop exchange and accounting. Only the frozen evidence
// and durable store are fixtures. Issue distinct package and page IDs on reopen.
function desktopFixture(receipts = false) {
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
    replay() {},
    submit: (args: object) => args,
    report: (submissions: object[]) => ({ rows: submissions, session: { submissions }, summary: "fixture" }),
  } as unknown as SessionEvidence;
  return { state, evidence, open: () => reviewSession(state, evidence, async () => evidence, () => {}) };
}

type FeedbackSample = [FeedbackReason | "schema" | "correct", string, object, string?];
const feedbackSamples: FeedbackSample[] = [
  ["schema", "refs[1].end", { end: 0 }],
  ["end", "refs[1].end", { end: 173 }, "86–172"],
  ["unknown", "refs[1].id", { id: "private-stale" }],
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
const digestText = (s: string) => createHash("sha256").update(s).digest("hex");
const clockModes = ["progress", "legacy", "first-byte", "idle", "abort", "interrupted", "altered"] as const;

// The real adapter, SDK tool registration, in-memory client, core and desktop
// exchange run on one logical clock. No subprocess or external service.
test("Claude receipt clock keeps one progressing prompt alive and preserves independent stops", async t => {
  for (const mode of clockModes) await t.test(mode, t => controlledReview(t, mode));
});
test("Claude feedback through PreToolUse and SDK tools, replay and correction", async t => {
  for (const locale of ["zh-CN", "en-US"] as const) await t.test(locale, t => controlledReview(t, locale));
  await t.test("different arguments on a rejected ID", t => controlledReview(t, "en-US", true));
});

async function controlledReview(t: TestContext, mode: typeof clockModes[number] | "zh-CN" | "en-US", conflict = false) {
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
    const { state, evidence, open } = desktopFixture(true);
    const feedback = mode === "zh-CN" || mode === "en-US";
    if (feedback) {
      const prior = mainLocale();
      t.after(() => { createMainI18n(prior); });
      createMainI18n(mode);
      state.locale = mode;
      state.feedbackRule = 1;
      state.binding = { ...receiptBinding, feedbackRule: 1 };
      // Controlled signed-page facts. The actual feedback renderer and desktop
      // exchange must preserve the original second position and safe bounds.
      const submit = evidence.submit;
      evidence.submit = (args, pages) => {
        const sample = feedbackSamples.find(([, , patch]) => stable(args.refs[1]) === stable(secondRef(patch)));
        assert.ok(sample && sample[0] !== "schema");
        if (sample[0] !== "correct") rejectSubmission(sample[1], sample[0], sample[3]);
        return submit(args, pages);
      };
    }
    function secondRef(patch: object) {
      return { id: "private-page", use: "call", line: 86, end: 172, ...patch };
    }
    const host = open();
    const transport = await createVerifierTransport(mode === "legacy" ? ackBinding : state.binding, "claude");
    const turn = "clock-turn", signal = new AbortController().signal;
    transport.setTurn(turn, signal);
    transport.expectPrompt(turn, host.prompt);
    const events = transport.queue.stream[Symbol.asyncIterator]();
    const exchange = async (phase: VerifierReviewEvent["phase"]) => {
      const { value: event } = await events.next();
      assert.equal(event.verifierReview.phase, phase);
      const reply = await host.verifierReview.exchange(event.verifierReview, turn);
      if (reply) assert.ok((feedback || reply.ok) && transport.respond(reply));
      return reply;
    };
    const ready = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>();
    const client = new Client({ name: "clock", version: "1" });
    let queries = 0;
    const query: typeof SDK.query = ({ prompt, options }) => {
      queries++;
      const native = "native", opts = options!;
      const frames = (async function* () {
        assert.equal(opts.env?.CLAUDE_CODE_MAX_RETRIES, "0");
        const server = opts.mcpServers!.ans;
        assert.equal(server.type, "sdk");
        const [a, b] = InMemoryTransport.createLinkedPair();
        await server.instance.connect(b);
        await client.connect(a);
        const user = (await (prompt as AsyncIterable<SDK.SDKUserMessage>)[Symbol.asyncIterator]().next()).value;
        const hook = { prompt_id: "native-prompt", session_id: native, transcript_path: "fixture", cwd: "." };
        await opts.hooks!.UserPromptSubmit![0].hooks[0]({ ...hook, hook_event_name: "UserPromptSubmit",
          prompt: user.message.content }, undefined, { signal });
        const frame = (fields: object) => ({ session_id: native, parent_tool_use_id: null,
          user_message_uuid: user.uuid, ...fields }) as SDK.SDKMessage;
        const stream = (event: object) => frame({ type: "stream_event", event });
        if (feedback) {
          const name = "mcp__ans__verify_submit";
          let serial = 0;
          function* response(call?: object) {
            const id = "response-" + serial++;
            yield stream({ type: "message_start", message: { id } });
            yield frame({ type: "assistant", message: { id, role: "assistant", content: call ? [call] : [] } });
            yield stream({ type: "message_delta", delta: { stop_reason: call ? "tool_use" : "end_turn" } });
            yield stream({ type: "message_stop" });
          }
          for (const [i, [kind, field, patch, range]] of feedbackSamples.entries()) {
            t.mock.timers.tick(100);
            const id = "submit-" + i, accepted = kind === "correct";
            const input = { status: "pass", detail: "private-original", refs: [
              { id: "private-first", use: "result" }, secondRef(patch)] };
            const call = { type: "tool_use", id, name, input };
            const invoke = async () => {
              const result = await opts.hooks!.PreToolUse![0].hooks[0]({ ...hook, hook_event_name: "PreToolUse",
                tool_name: name, tool_input: input, tool_use_id: id, mcp_server: { name: "ans", source: "sdk" } }, id, { signal });
              return (result as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string;
                updatedInput: Record<string, unknown> } }).hookSpecificOutput;
            };
            yield* response(call);
            if (!i) await exchange("prompt");
            const decision = await invoke();
            let actual: string;
            if (kind === "schema") {
              assert.equal(decision.permissionDecision, "deny");
              actual = decision.permissionDecisionReason;
              await exchange("rejected");
            } else {
              assert.equal(decision.permissionDecision, "allow");
              const result = client.callTool({ name: "verify_submit", arguments: decision.updatedInput });
              const reply = await exchange("request");
              const received = await result;
              assert.equal(received.isError, !accepted);
              assert.deepEqual(received.content, [{ type: "text", text: reply?.message }]);
              actual = (received.content as { text: string }[])[0].text;
            }
            const row = state.calls[i];
            assert.equal(row.callId, id);
            assert.equal(row.bytes, Buffer.byteLength(actual));
            assert.equal(state.submissions.length, accepted ? 1 : 0);
            assert.equal(state.budgets.A.stalled, accepted ? 0 : i + 1);
            assert.equal(row.delivered, undefined);
            if (!accepted) {
              assert.equal(state.progressAt, start);
              assert.equal(actual, row.feedback ?? row.message);
              assert.equal(row.feedbackDigest, digestText(actual));
              if (kind === "schema") assert.equal(row.argumentDigest, digestText(stable(["verify_submit", input])));
              else assert.equal(row.digest, digestText(JSON.stringify(stable([state.binding, turn, "verify_submit", { ...input, id: "A" }]))));
              const issue = JSON.parse(actual);
              assert.equal(issue.field, field);
              assert.equal(issue.kind, kind === "schema" ? "arguments" : kind === "run" || kind === "joint" ? "combination" : "reference");
              assert.match(issue.reason, mode === "zh-CN" ? /[\u4e00-\u9fff]/ : /[a-z]+ [a-z]+/);
              assert.match(issue.action, mode === "zh-CN" ? /新调用号/ : /new call ID/);
              if (range) assert.ok(issue.action.includes(range));
              if (["offset", "length", "pair"].includes(kind)) assert.match(issue.action, /UTF-16/);
              if (kind === "search") assert.match(issue.action, /verify_read/);
              if (kind === "joint") assert.match(issue.action, /implementation.*call.*assertion.*result/);
              assert.doesNotMatch(actual, /private-|__ans_call_context|ZodError|stack/);
              t.diagnostic(JSON.stringify({ mode, kind, id, path: kind === "schema" ? "PreToolUse" : "SDK",
                callDigest: row.argumentDigest ?? row.digest, bytes: row.bytes, digest: row.feedbackDigest, issue }));
            }
            yield frame({ type: "user", message: { role: "user", content: [
              { type: "tool_result", tool_use_id: id, is_error: !accepted, content: actual }] } });
            if (kind === "schema" || kind === "end") {
              if (conflict && kind === "end") {
                yield* response({ ...call, input: { ...input, detail: "private-different" } });
                assert.fail("changed arguments must not reuse the prior rejection");
              }
              const before = structuredClone(state);
              yield* response(call);
              const replay = await invoke();
              assert.equal(replay.permissionDecision, "deny");
              assert.equal(replay.permissionDecisionReason, actual);
              assert.deepEqual(state, before);
              t.diagnostic(JSON.stringify({ mode, replay: id, calls: state.budgets.A.calls, bytes: state.budgets.A.bytes }));
              yield frame({ type: "user", message: { role: "user", content: [
                { type: "tool_result", tool_use_id: id, is_error: true, content: replay.permissionDecisionReason }] } });
            }
          }
          yield* response();
          await exchange("delivered");
          assert.equal(state.calls.at(-1)?.delivered, true);
          assert.equal(state.summary, undefined);
          yield frame({ type: "result", subtype: "success", is_error: false });
          await closed.promise;
          return;
        }
        if (mode !== "progress" && mode !== "interrupted" && mode !== "altered") {
          if (mode === "idle") yield frame({ type: "user", message: { role: "user", content: [] } });
          ready.resolve();
          await closed.promise;
          return;
        }
        for (let i = 0; i <= 7; i++) {
          if (i) {
            // Heartbeats keep the connection live, but do not refresh the team clock.
            for (const delta of [200000, 200000, 199000]) {
              t.mock.timers.tick(delta);
              yield frame({ type: "system", subtype: "status" });
            }
            assert.equal(state.progressAt, start + (i - 1) * 599000);
          }
          const id = "page-" + i, name = "mcp__ans__verify_search";
          const input = { id: "doc", query: "match", line: i + 1 };
          yield stream({ type: "message_start", message: { id } });
          yield frame({ type: "assistant", message: { id, role: "assistant",
            content: i === 7 ? [] : [{ type: "tool_use", id, name, input }] } });
          yield stream({ type: "message_delta", delta: { stop_reason: i === 7 ? "end_turn" : "tool_use" } });
          yield stream({ type: "message_stop" });
          await exchange(i ? "delivered" : "prompt");
          assert.equal(state.progressAt, start + i * 599000);
          if (i === 7) break;
          const result = await opts.hooks!.PreToolUse![0].hooks[0]({ ...hook, hook_event_name: "PreToolUse",
            tool_name: name, tool_input: input, tool_use_id: id, mcp_server: { name: "ans", source: "sdk" } }, id, { signal });
          const { updatedInput } = (result as { hookSpecificOutput: { updatedInput: Record<string, unknown> } }).hookSpecificOutput;
          const call = client.callTool({ name: "verify_search", arguments: updatedInput });
          await exchange("request");
          const reply = await call;
          assert.equal(reply.isError, false);
          yield frame({ type: "user", message: { role: "user",
            content: [{ type: "tool_result", tool_use_id: id, content: mode === "altered" ? "changed" : reply.content }] } });
          if (mode === "interrupted") throw new Error("fixture stream lost");
        }
        yield frame({ type: "result", subtype: "success", is_error: false });
        await closed.promise;
      })();
      return Object.assign(frames, { interrupt: async () => closed.resolve(), close: closed.resolve }) as unknown as SDK.Query;
    };
    const session = await createClaudeRuntimeAdapter({ runtime: "claude", projectRoot: ".", skillRoot: ".",
      verifierSession: true, verifierReview: transport.review, tools: transport.tools, currentTurnId: transport.currentTurnId,
      ...(mode === "legacy" && { requestFirstByteTimeoutMs: 4_000_000 }),
      interactionGate: { begin() {}, end() {}, isWaiting: () => false, onChange: () => () => {} } },
    { env: { ANTHROPIC_API_KEY: "fixture-only" }, loadSdk: async () => ({ createSdkMcpServer: SDK.createSdkMcpServer, query }) }).bindRole(role);
    try {
      const sent = session.prompt(host.prompt);
      if (conflict) {
        await assert.rejects(sent, /delivery unconfirmed/);
        const { value: event } = await events.next();
        assert.equal(event.verifierReview.code, "delivery-conflict");
        await assert.rejects(host.verifierReview.exchange(event.verifierReview, turn));
        assert.equal(state.stop, "delivery");
        assert.equal(state.submissions.length, 0);
      } else if (feedback) {
        await sent;
        assert.equal(await host.verifierReview.settled(), undefined);
        assert.equal(state.summary, "fixture");
        assert.equal(state.budgets.A.calls, feedbackSamples.length);
        assert.equal(state.budgets.A.bytes, state.packages[0].bytes + state.calls.reduce((sum, row) => sum + row.bytes!, 0));
        assert.equal(state.progressAt, Date.now());
        t.diagnostic(JSON.stringify({ mode, correctedEnd: 172, accepted: state.calls.at(-1)?.callId,
          delivered: state.calls.at(-1)?.delivered, closed: state.turns[0].closed, budget: state.budgets.A }));
      } else if (mode === "progress") {
        await sent;
        assert.equal(state.calls.length, 7);
        assert.ok(state.calls.every(call => call.delivered && call.progressAt));
        assert.equal(Date.now() - start, 4_193_000);
      } else if (mode === "interrupted" || mode === "altered") {
        await assert.rejects(sent);
        transport.setTurn();
        const { value: event } = await events.next();
        assert.equal(event.verifierReview.code, mode === "interrupted" ? "missing-delivery" : "delivery-conflict");
        const handling = host.verifierReview.exchange(event.verifierReview, turn);
        if (mode === "interrupted") await handling;
        else await assert.rejects(handling);
        assert.equal(host.discardMissing(), false);
        await session.dispose();
        host.verifierReview.isolated!();
        assert.equal(host.discardMissing(), mode === "interrupted");
        assert.equal(state.progressAt, start);
        assert.equal(state.delivered.length, 0);
        assert.equal(state.stop, mode === "interrupted" ? undefined : "delivery");
      } else {
        const expected = mode === "abort" ? { name: "AbortError" }
          : { code: mode === "legacy" ? "TURN_LAST_RESORT" : "request-timeout-" + mode };
        const rejected = assert.rejects(sent, expected);
        await ready.promise;
        if (mode === "abort") await session.abort!();
        else t.mock.timers.tick(mode === "legacy" ? 3_600_000 : mode === "idle" ? 300_000 : 90_000);
        await rejected;
      }
      assert.equal(queries, 1);
      t.diagnostic(JSON.stringify({ mode, elapsed: Date.now() - start, queries, pages: state.delivered.length }));
    } finally {
      await session.dispose();
      await client.close();
      transport.setTurn();
    }
}

test("Claude ack desktop", { timeout: 110000 }, async t => {
  for (const scenario of ackCases) await t.test(scenario, { timeout: 30000 }, async t => {
    const { state, open } = desktopFixture();
    const host = open();
    const native = new Set<string>();
    await nativeReview(t, scenario, native, host);
    assert.equal(host.discardMissing(), false);
    host.verifierReview.isolated!(); // nativeReview awaited dispose
    if (scenario === "ack-drop" || scenario === "ack-interrupt") {
      assert.equal(host.discardMissing(), true);
      assert.equal(state.calls[0].voided, true);
      assert.equal(state.delivered.length, 0);
      assert.equal(state.budgets.A.stalled, 1);
      const nextHost = open(); // includes journal replay
      assert.notEqual(host.prompt, nextHost.prompt);
      const old = state.turns[0];
      await assert.rejects(host.verifierReview.exchange({ binding: ackBinding, phase: "delivered",
        callId: "a", requestId: state.calls[0].requestId!, sourceTurnId: old.turnId, tool: "verify_search",
        args: { id: "doc", query: "fixture" } }, old.turnId));
      assert.equal(state.delivered.length, 0);
      await nativeReview(t, "ack-resume", native, nextHost);
      assert.equal(native.size, 2);
      assert.deepEqual(state.packages.map(p => p.delivered), [true, true]);
      assert.notEqual(state.turns[0].sessionId, state.turns[1].sessionId);
      assert.equal(state.calls[1].page?.request.op, "list");
      assert.equal(state.calls[1].delivered, true);
      assert.equal(state.summary, "fixture");
    } else if (scenario === "ack-batch") {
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
      assert.equal(state.submissions.length, scenario === "ack-submit" || scenario === "ack-unsettled" ? 1 : 0);
      assert.equal(state.summary, undefined);
    }
    console.log(scenario, "desktop", state.stop ?? "complete", state.budgets.A);
  });
});

// Real bundled CLI + SDK + MCP. The model is a local HTTP fixture. Tamper only
// with selected transport frames, never with the host's expected message.
test("Claude v3 native review transport", { timeout: 110000 }, async t => {
  const native = new Set<string>();
  for (const scenario of cases) await t.test(scenario, { timeout: 16000 }, t => nativeReview(t, scenario, native));
});
async function nativeReview(t: TestContext, scenario: typeof cases[number] | typeof ackCases[number] | "ack-resume",
  native: Set<string>, host?: ReturnType<typeof reviewSession>) {
    const root = await mkdtemp(join(tmpdir(), "ans-review-"));
    const key = "sk-ant-api03-local-FAKE-NOT-A-CREDENTIAL";
    const team = scenario === "team";
    const tamper = scenario === "team-tamper";
    const ack = scenario.startsWith("ack-");
    const activeBinding = ack ? ackBinding : team || tamper ? teamBinding : reviewBinding;
    const submitOnly = scenario === "ack-submit" || scenario === "ack-unsettled";
    const prompts = team ? [first, "Review B", "Review C", "Review D"] : [host?.prompt ?? (scenario === "rotate" ? '{"packet":{"id":"C"}}' : first)];
    let prompt = prompts[0], turnReads = 0;
    let lateHook: (() => Promise<void>) | undefined;
    let submitHandler: RuntimeProviderOptions["tools"][number]["handler"] | undefined;
    const phases: string[] = [], delivered = new Map<string, string>();
    const refusedFrames: number[] = [];
    const turns = new Set<string>();
    let requests = 0, complete = 0, queries = 0, echoes = 0, failure: unknown;
    let session: RoleSession | undefined;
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
        const index = requests++;
        assert.deepEqual(body.tools.map((tool: { name: string }) => tool.name).sort(), reviewNames);
        if (team) for (const { name, input_schema: schema } of body.tools) {
          assert.equal("items" in schema.properties, false);
          assert.equal("verifierSourceTurnId" in schema.properties, false);
          assert.equal("id" in schema.properties, name !== "mcp__ans__verify_submit");
          if (name === "mcp__ans__verify_submit") assert.ok(schema.properties.refs.items.properties.id);
        }
        const blocks = body.messages.flatMap((m: { content: unknown }) => m.content);
        if (!index) {
          const input = blocks.find((b: { text?: string }) => b.text?.startsWith("[ANS_INPUT_CONTEXT:"));
          assert.ok(input);
          const actual = input.text.slice(input.text.indexOf("\n") + 1);
          assert.equal(actual, scenario === "prompt-edited" ? prompt.slice(0, -1) : prompt);
          console.log(scenario, "wire first bytes", Buffer.byteLength(actual), "sha256", createHash("sha256").update(actual).digest("hex"));
          assert.deepEqual(phases, []);
        } else if (scenario === "review" && index <= 3) {
          const id = ["a", "read", "b"][index - 1];
          const result = blocks.find((b: { tool_use_id?: string }) => b.tool_use_id === id);
          assert.equal(result?.type, "tool_result");
          const text = typeof result.content === "string" ? result.content : result.content[0].text;
          assert.equal(text.replace(/\n+$/, ""), answers[id]);
          assert.ok(!phases.includes("delivered:" + id));
          console.log("wire reply", id, Buffer.byteLength(answers[id]), "sha256", createHash("sha256").update(answers[id]).digest("hex"));
        }
        if (scenario === "503") { res.writeHead(503, { "content-type": "application/json" }).end('{"error":{"type":"api_error","message":"unavailable"}}'); return; }
        if (scenario === "ack-batch" && index === 1) {
          for (const id of ["extra", "early"]) {
            const denial = blocks.find((b: { tool_use_id?: string }) => b.tool_use_id === id);
            assert.ok(denial?.is_error && JSON.stringify(denial.content).includes(VERIFIER_REVIEW_WAIT_MESSAGE));
          }
        }
        const calls: Call[] = scenario === "ack-resume" ? (index === 0 ? [["a", "verify_list", { id: "index" }]] : index === 1 ? ackBatches[2] : [])
          : scenario === "ack-changed" ? index ? [["early", "verify_submit", { ...missing, status: "blocked" }]] : [ackLookup, ackEarly]
          : scenario === "ack-batch" ? ackBatches[index]
          : ack ? index ? [] : [submitOnly ? ["a", "verify_submit", missing] : ackLookup]
          : team ? teamBatches[index] : tamper ? (index ? [] : [["tamper", "verify_submit", missing]])
          : scenario === "rotate" ? [] : !index ? scenario === "review" ? mixed : [one]
          : scenario === "review" && index === 1 ? [["read", "verify_read", { id: "doc", items: ["B"] }]]
          : scenario === "review" && index === 2 ? [["b", "verify_submit", submit("B")]] : [];
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const send = (type: string, data: object = {}) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
        send("message_start", { message: { id: "msg_review_" + index, model: body.model, type: "message", role: "assistant",
          content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
        for (let j = 0; j < Math.max(calls.length, 1); j++) {
          const call = calls[j];
          send("content_block_start", { index: j, content_block: call
            ? { type: "tool_use", id: call[0], name: "mcp__ans__" + call[1], input: {} } : { type: "text", text: "" } });
          send("content_block_delta", { index: j, delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(call[2]) }
            : { type: "text_delta", text: "done" } });
          send("content_block_stop", { index: j });
        }
        send("message_delta", { delta: { stop_reason: calls.length ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
        send("message_stop");
        res.end();
      } catch (error) { failure ??= error; res.end(); }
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
      verifierSession: activeBinding, directDeliveryReadOnly: "snapshot", modelId: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:" + address.port, turnLastResortMs: 9000, requestAttemptMax: 3,
      providerFactories: { claude: options => createClaudeRuntimeAdapter({ ...options,
        currentTurnId: () => {
          submitHandler = options.tools.find(tool => tool.name === "verify_submit")!.handler;
          turnReads++;
          return options.currentTurnId();
        },
        installedMcpServers: [{ name: "foreign", command: "never-run", args: [] }], webSearch: true },
      { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: root, TMPDIR: root,
        ANTHROPIC_API_KEY: key, ANS_CLAUDE_WEB_SEARCH: "1" }, loadSdk: async () => ({
        createSdkMcpServer: SDK.createSdkMcpServer,
        query: params => {
          queries++;
          const opts = params.options!;
          assert.deepEqual(opts.tools, []);
          assert.deepEqual(opts.allowedTools?.slice().sort(), reviewNames);
          assert.deepEqual(Object.keys(opts.mcpServers!), ["ans"]);
          assert.equal(opts.persistSession, false);
          assert.equal(opts.strictMcpConfig, true);
          if (team || tamper) {
            const hooks = opts.hooks!.PreToolUse![0].hooks;
            const preToolUse = hooks[0];
            hooks[0] = async (hook, id, context) => {
              if (hook.hook_event_name === "PreToolUse" && hook.tool_use_id === "pass") {
                // Keep an original native prompt ID. The delayed call itself has
                // never reached PreToolUse, MCP or the core until B is confirmed.
                lateHook = async () => {
                  const output = await preToolUse({ ...hook, tool_use_id: "late-first", tool_input: missing },
                    "late-first", { signal: new AbortController().signal });
                  assert.equal((output as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision, "deny");
                };
              }
              const result = await preToolUse(hook, id, context);
              if (tamper) {
                const output = (result as { hookSpecificOutput: { updatedInput: Record<string, unknown> } }).hookSpecificOutput;
                output.updatedInput.status = "blocked";
              }
              return result;
            };
          }
          const actual = SDK.query({ ...params, prompt: (async function*() {
            assert.notEqual(typeof params.prompt, "string");
            for await (const item of params.prompt as AsyncIterable<SDK.SDKUserMessage>) {
              if (scenario === "prompt-edited") item.message.content = String(item.message.content).slice(0, -1);
              yield item;
            }
          })(), options: { ...opts, env: { ...opts.env,
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_AUTOUPDATER: "1" } } });
          const observed = (async function* () {
            // Inject a stream failure without closing the underlying query.
            // The real adapter owns interruption and shutdown.
            while (true) {
              const frame = await actual.next();
              if (frame.done) return;
              const message = frame.value;
              // End the query normally without exposing either an echo or a successor response.
              if (scenario === "ack-drop" && echoes && message.type !== "result") continue;
              if (scenario === "ack-unsettled" && message.type === "result") throw new Error("missing result");
              if (message.type === "system" && message.subtype === "init") {
                assert.deepEqual(message.tools.slice().sort(), reviewNames);
                native.add(message.session_id);
              }
              if (message.type === "stream_event" && message.event.type === "message_stop") {
                if (scenario === "interrupted") throw new Error("stream interrupted");
                if (scenario === "cross-session") message.session_id = "other";
                complete++;
              }
              if (message.type === "user" && Array.isArray(message.message.content)) {
                if (scenario === "ack-batch") {
                  for (const block of message.message.content) if (block.type === "tool_result" && block.tool_use_id === "early") {
                    assert.ok(block.is_error && JSON.stringify(block.content).includes(VERIFIER_REVIEW_WAIT_MESSAGE));
                    refusedFrames.push(complete);
                  }
                }
                const block = message.message.content.find(b => b.type === "tool_result" && b.tool_use_id === "a");
                if (block?.type === "tool_result") {
                  assert.ok(!phases.includes("delivered:a"));
                  echoes++;
                  if (scenario === "echo-dropped" || scenario === "ack-drop" || scenario === "ack-submit") continue;
                  if (scenario === "echo-edited" || scenario === "ack-edited") block.content = next.slice(1);
                  if (scenario === "ack-wrong-id") block.tool_use_id = "wrong";
                  yield message;
                  if (scenario === "echo-only" || scenario === "ack-interrupt") throw new Error("after echo");
                  continue;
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
        assert.doesNotMatch(JSON.stringify(event), /private-arg|__ans_call_context|后后后/);
        const item: VerifierReviewEvent | undefined = event.verifierReview;
        if (!item) continue;
        assert.equal(event.verifier, undefined);
        assert.ok(event.turnId);
        turns.add(event.turnId);
        assert.deepEqual(item.binding, activeBinding);
        if (team || tamper || ack) assert.equal(item.sourceTurnId, event.turnId);
        phases.push(item.phase + ("callId" in item ? ":" + item.callId : ""));
        console.log(scenario, event.turnId, phases.at(-1), "requestId" in item ? item.requestId : "", complete);
        const hostReply = item.phase === "rejected" && item.code === "delivery-conflict"
          ? await assert.rejects(host!.verifierReview.exchange(item, event.turnId)) : await host?.verifierReview.exchange(item, event.turnId);
        if (item.phase === "prompt") {
          assert.equal(complete, team ? [1, 7, 9, 11][turns.size - 1] : 1);
          assert.equal(item.promptDigest, createHash("sha256").update(prompt).digest("hex"));
          if (team && turns.size === 2) {
            assert.ok(lateHook);
            await lateHook();
            // Also exercise the actual core boundary in case a queued handler
            // starts late. Neither source may spend a rejection on the new turn.
            assert.ok(submitHandler);
            const stale = { name: "verify_submit", args: missing, toolCallId: "late-first" };
            assert.equal((await submitHandler({ ...stale, verifierSourceTurnId: [...turns][0] })).ok, false);
            assert.equal((await submitHandler({ ...stale, toolCallId: "no-source" })).ok, false);
          }
        } else if (item.phase === "rejected") {
          if (ack) {
            const expected = scenario === "ack-batch" || scenario === "ack-changed" && complete === 1 ? "waiting-delivery"
              : scenario === "ack-drop" || scenario === "ack-interrupt" ? "missing-delivery" : "delivery-conflict";
            console.log(scenario, item.code, item.category);
            assert.equal(item.code, expected);
            if (expected !== "delivery-conflict") assert.deepEqual(item.waitingFor, { callId: "a", requestId: delivered.get("a") });
            if (expected === "waiting-delivery") assert.match(item.argumentDigest!, /^[a-f0-9]{64}$/);
            continue;
          }
          assert.deepEqual([item.category, item.code], item.callId === "bad" || item.callId === "old-list" ? ["lookup", "invalid-arguments"]
            : ["old-id", "spoof"].includes(item.callId) ? ["submit", "invalid-arguments"]
            : item.callId === "early" ? ["submit", "unconfirmed-delivery"] : ["other", "unavailable-tool"]);
        } else if (item.phase === "request") {
          if (team) {
            const expected = teamBatches[complete - 1].find(([id]) => id === item.callId);
            assert.deepEqual([item.callId, item.tool, item.args], expected);
          }
          if (host) assert.ok(hostReply?.ok);
          const reply = hostReply ?? { requestId: item.requestId, message: team ? "saved:" + item.callId : answers[item.callId], ok: true };
          if (scenario === "cancel") {
            await live.abort!();
            assert.equal(live.respondVerifier!(reply), false);
            return;
          }
          delivered.set(item.callId, item.requestId);
          assert.ok(live.respondVerifier!(reply));
        } else {
          assert.equal(delivered.get(item.callId), item.requestId);
          assert.equal(complete, ack ? item.callId === "a" ? 2 : scenario === "ack-resume" ? 3 : 4 : team ? teamBatches.findIndex(batch => batch.some(([id]) => id === item.callId)) + 2
            : item.callId === "a" ? 2 : item.callId === "read" ? 3 : 4);
        }
      }
    })();
    void consume.catch(error => { failure = error; void live.abort!(); });
    try {
      if (team) for (prompt of prompts) await live.prompt(prompt);
      else if (scenario === "ack-batch" || scenario === "ack-resume") {
        await live.prompt(prompt);
        assert.equal(await host!.verifierReview.settled(), undefined);
      } else if (scenario === "review" || scenario === "rotate") await live.prompt(prompt);
      else if (scenario === "cancel") await assert.rejects(live.prompt(prompt), { name: "AbortError" });
      else await assert.rejects(live.prompt(prompt), error => error instanceof Error && error.name !== "TimeoutError");
      await live.dispose();
      await consume;
    } catch (error) { throw failure ?? error; }
    if (failure) throw failure;
    console.log(scenario, { queries, requests, echoes, complete });
    assert.equal(queries, 1);
    if (team) {
      assert.equal(turnReads, 4);
      assert.equal(turns.size, 4);
      assert.equal(requests, teamBatches.length);
      assert.deepEqual(phases, ["prompt", "rejected:old-list", "request:list", "delivered:list",
        "request:search", "delivered:search", "request:read", "delivered:read", "request:receipt", "delivered:receipt",
        "rejected:old-id", "rejected:spoof", "request:pass", "rejected:early", "delivered:pass",
        ...["missing", "blocked", "defect"].flatMap(id => ["prompt", "request:" + id, "delivered:" + id])]);
      return;
    }
    assert.ok(turns.size <= 1);
    if (ack) {
      if (scenario === "ack-batch") {
        assert.deepEqual(refusedFrames, [1, 2]);
        console.log("ack-batch SDK refusal before and after acknowledgement", refusedFrames);
      }
      assert.deepEqual(phases, ["prompt", "request:a", ...(scenario === "ack-batch"
        ? ["rejected:extra", "rejected:early", "delivered:a", "request:fresh", "delivered:fresh"]
        : scenario === "ack-changed" ? ["rejected:early", "delivered:a", "rejected:early"]
        : scenario === "ack-resume" ? ["delivered:a", "request:fresh", "delivered:fresh"]
        : scenario === "ack-unsettled" ? ["delivered:a"] : submitOnly ? [] : ["rejected:a"])]);
    } else if (scenario === "review") {
      assert.equal(requests, 4);
      assert.deepEqual(phases, ["prompt", "rejected:unknown", "rejected:bad", "request:a", "rejected:early",
        "delivered:a", "request:read", "delivered:read", "request:b", "delivered:b"]);
    } else if (tamper) {
      assert.deepEqual(phases, ["prompt"]);
    } else if (scenario === "rotate") {
      assert.equal(native.size, 2);
      assert.deepEqual(phases, ["prompt"]);
    } else if (scenario.startsWith("echo") || scenario === "cancel") {
      assert.equal(echoes, scenario === "cancel" ? 0 : 1);
      assert.deepEqual(phases, ["prompt", "request:a"]);
    } else {
      assert.equal(requests, 1);
      assert.deepEqual(phases, []);
    }
}
