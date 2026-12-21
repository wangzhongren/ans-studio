import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { isVerifierSessionBinding } from "../../src/common/runtime-core/verifier-session.ts";
import { VERIFIER_TOOL_NAMES, type VerifierSessionBinding, type VerifierSessionEvent } from "../../src/model/runtime.ts";
import { createVerifierTransport } from "../../src/provider/runtime/tools.ts";
import { createRuntimeAdapter, type RuntimeSessionOptions } from "../../src/service/runtime/session.ts";
import { VERIFIER_REVIEW_REJECTION_MESSAGE, VERIFIER_REVIEW_TOOL_NAMES,
  type RuntimeProviderFactory, type SessionEvent, type VerifierReviewEvent } from "../../src/model/runtime.ts";
import { createEventQueue } from "../../src/common/runtime-core/event-queue.ts";
import { deny, neutralProjectRoot, registerControlledDisplayProfile, role } from "./fixtures.ts";

const binding: VerifierSessionBinding = {
  version: 2, projectId: "project", taskId: "task", revisionId: null, candidateId: "candidate", jobId: "job", attempt: 1,
};
const reviewBinding: VerifierSessionBinding = { ...binding, version: 3 };
const blocked = { id: "AC-1", status: "blocked", detail: "A contradicts B. Decide which applies.", refs: [] };

test("Model and Provider v3 isolate one criterion and reject unknown bindings", async () => {
  assert.deepEqual(VERIFIER_REVIEW_TOOL_NAMES, ["verify_list", "verify_search", "verify_read", "verify_receipt", "verify_submit"]);
  assert.ok(Object.isFrozen(VERIFIER_REVIEW_TOOL_NAMES));
  for (const version of [1, "3", 4, undefined])
    await assert.rejects(createVerifierTransport({ ...binding, version } as VerifierSessionBinding, "pi"), /Invalid verifier/);
  const legacy = await createVerifierTransport(binding, "pi");
  assert.equal(legacy.review, undefined);
  legacy.setTurn("old", new AbortController().signal);
  assert.equal((await legacy.tools[5]!.handler({ name: "verify_submit", args: blocked, toolCallId: "legacy" })).ok, false);
  legacy.queue.close();
});

test("Provider v3 never signs altered, stale or cancelled deliveries", { timeout: 5000 }, async () => {
  const mailbox = await createVerifierTransport(reviewBinding, "pi");
  const events = mailbox.queue.stream[Symbol.asyncIterator]();
  const controller = new AbortController();
  const review = mailbox.review!;
  const submit = mailbox.tools[4]!;
  const call = { name: submit.name, toolCallId: "native", args: blocked };
  mailbox.setTurn("first", controller.signal);
  mailbox.expectPrompt("first", "完整包");
  assert.equal(review.confirmPrompt("first", "完整"), false);
  assert.equal(review.confirmPrompt("first", "完整包"), false);
  assert.equal((await submit.handler(call)).ok, false);
  assert.equal((await events.next()).value.verifierReview.code, "unconfirmed-delivery");
  for (const mode of ["changed", "cancelled", "aborted"]) {
    mailbox.setTurn(mode, controller.signal);
    mailbox.expectPrompt(mode, "package");
    assert.equal(review.confirmPrompt("first", "package"), false);
    assert.equal(review.confirmPrompt(mode, "package"), true);
    assert.equal((await events.next()).value.verifierReview.phase, "prompt");
    const local = new AbortController();
    const result = submit.handler({ ...call, signal: local.signal });
    const request = (await events.next()).value.verifierReview;
    assert.equal(request.phase, "request");
    if (mode === "aborted") controller.abort();
    const reply = { ok: true, requestId: request.requestId, message: "reply" };
    assert.equal(mailbox.respond(reply), mode !== "aborted");
    assert.equal((await result).ok, mode !== "aborted");
    if (mode === "changed") assert.equal(submit.confirmVerifierDelivery!(reply.requestId, call.toolCallId, "repl"), false);
    if (mode === "cancelled") local.abort();
    assert.equal(submit.confirmVerifierDelivery!(reply.requestId, call.toolCallId, "reply"), false);
  }
  assert.equal(review.reject("aborted", "late", "verify_list", "invalid-call"), false);
  mailbox.queue.close();
  assert.equal((await events.next()).done, true);
});

test("Model v2 carries the exact attempt identity and typed JSON only", () => {
  assert.deepEqual(VERIFIER_TOOL_NAMES, ["verify_list", "verify_search", "verify_read", "verify_receipt",
    "verify_progress", "verify_submit", "verify_finish"]);
  assert.ok(Object.isFrozen(VERIFIER_TOOL_NAMES));
  const event: VerifierSessionEvent = { binding, phase: "request", requestId: "exchange", callId: "native",
    tool: "verify_submit", args: { id: "AC-1", status: "missing", detail: "no execution", refs: [] } };
  assert.deepEqual(JSON.parse(JSON.stringify(event)), event);
  assert.ok(isVerifierSessionBinding(binding));
  assert.ok(isVerifierSessionBinding({ ...binding, revisionId: "r2" }));
  for (const patch of [{ version: 1 }, { attempt: 0 }, { attempt: 1.5 }, { attempt: "1" }, { projectId: "" },
    { taskId: " " }, { revisionId: undefined }, { candidateId: "" }, { jobId: null }, { extra: "root" }]) {
    assert.equal(isVerifierSessionBinding({ ...binding, ...patch }), false);
  }
});

test("Provider strictly validates every schema and only an exact native result confirms delivery", { timeout: 5000 }, async () => {
  const transport = await createVerifierTransport(binding, "claude");
  const stream = transport.queue.stream[Symbol.asyncIterator]();
  const controller = new AbortController();
  transport.setTurn("first", controller.signal);
  const page = { id: "issued", items: ["AC-1"] };
  const samples: Record<string, Record<string, unknown>> = {
    verify_list: { id: "index", items: [], offset: 0 },
    verify_search: { ...page, query: "[literal]" },
    verify_read: { ...page, line: 1, end: 2, offset: 3 },
    verify_receipt: { ...page, channel: "stdout" },
    verify_progress: {},
    verify_submit: { id: "AC-1", status: "pass", detail: "asserted", refs: [{ id: "q1", use: "call", line: 1, length: 5 }] },
    verify_finish: { summary: "done" },
  };
  const invalid: Record<string, unknown>[] = [{ offset: -1 }, { query: "" }, { line: 0 }, { channel: "both" },
    { shell: "forbidden" }, { refs: [{ id: "q1", use: "result", text: "invented" }] }, { summary: " " }];
  assert.deepEqual(transport.tools.map(tool => tool.name), VERIFIER_TOOL_NAMES);
  for (const [index, tool] of transport.tools.entries()) {
    const name = tool.name, args = samples[name]!, toolCallId = "native-" + index;
    assert.equal((await tool.handler({ name, args })).ok, false);
    assert.equal((await tool.handler({ name, args: { ...args, taskId: "foreign" }, toolCallId })).ok, false);
    assert.equal((await tool.handler({ name, args: { ...args, ...invalid[index] }, toolCallId })).ok, false);
    const result = tool.handler({ name, args, toolCallId });
    const request = (await stream.next()).value.verifier as VerifierSessionEvent;
    const { requestId } = request;
    assert.deepEqual(request, { binding, phase: "request", requestId, callId: toolCallId, tool: name, args });
    const reply = { requestId, ok: true, message: "delivered " + index };
    assert.equal(tool.confirmVerifierDelivery!(requestId, toolCallId, reply.message), false);
    assert.equal(transport.respond({ ...reply, requestId: "other" }), false);
    assert.equal(transport.respond(reply), true);
    assert.equal(transport.respond(reply), false);
    assert.deepEqual(await result, { ok: true, message: reply.message, verifierReplyId: requestId });
    assert.equal(tool.confirmVerifierDelivery!(requestId, "other", reply.message), false);
    assert.equal(transport.tools[(index + 1) % 7]!.confirmVerifierDelivery!(requestId, toolCallId, reply.message), false);
    assert.equal(tool.confirmVerifierDelivery!(requestId, toolCallId, reply.message), true);
    assert.equal(tool.confirmVerifierDelivery!(requestId, toolCallId, reply.message), false);
    assert.deepEqual((await stream.next()).value.verifier, { ...request, phase: "delivered" });
  }
  transport.setTurn();
  transport.queue.close();
  assert.equal((await stream.next()).done, true);
});

test("Provider never confirms cancelled, altered, denied or old results, even with reused call IDs", { timeout: 5000 }, async () => {
  const transport = await createVerifierTransport(binding, "pi");
  const stream = transport.queue.stream[Symbol.asyncIterator]();
  const controller = new AbortController();
  transport.setTurn("turn", controller.signal);
  const tool = transport.tools[4]!;
  const call = { name: tool.name, args: {}, toolCallId: "repeat" };
  const confirm = (id: string, text = "result") => tool.confirmVerifierDelivery!(id, call.toolCallId, text);
  for (const mode of ["denied", "altered", "cancel", "next", "abort"]) {
    const local = new AbortController();
    const result = tool.handler({ ...call, signal: local.signal });
    const { requestId, phase } = (await stream.next()).value.verifier as VerifierSessionEvent;
    assert.equal(phase, "request");
    if (mode === "abort") controller.abort();
    assert.equal(transport.respond({ requestId, ok: mode !== "denied", message: "result" }), mode !== "abort");
    assert.equal((await result).ok, !["denied", "abort"].includes(mode));
    if (mode === "altered") assert.equal(confirm(requestId, "resul"), false);
    if (mode === "cancel") local.abort();
    if (mode === "next") transport.setTurn("new", controller.signal);
    assert.equal(confirm(requestId), false, mode);
  }
  assert.equal((await tool.handler(call)).ok, false);
  transport.queue.close();
  assert.equal((await stream.next()).done, true);
});

const verifier = { ...role("verifier"), kind: "built-in-governance" as const };
const optionsFor = (root: string): RuntimeSessionOptions => ({
  runtime: "claude", projectRoot: root, skillRoot: root, gate: deny, directDeliveryReadOnly: "snapshot",
  verifierSession: { ...binding }, persistSession: false,
});

test("Service v3 orders prompt, local denials, requests and delivered results without leaking arguments", { timeout: 5000 }, async t => {
  const { root, cleanup } = await neutralProjectRoot();
  t.after(cleanup);
  const prompt = "Complete package 一\nAC-1";
  const promptDigest = createHash("sha256").update(prompt).digest("hex");
  const events = createEventQueue<SessionEvent>();
  const factory: RuntimeProviderFactory = options => {
    registerControlledDisplayProfile(options);
    assert.equal(options.verifierSession, true);
    assert.deepEqual(options.tools.map(tool => tool.name), VERIFIER_REVIEW_TOOL_NAMES);
    assert.equal(options.storage, undefined);
    assert.equal(options.webSearch, false);
    assert.deepEqual(options.installedMcpServers, []);
    return { composeContext: async () => ({ systemPrompt: "" }), async bindRole() {
      return { events: () => events.stream, async dispose() { events.close(); }, async prompt(text) {
        const turnId = options.currentTurnId!()!;
        const review = options.verifierReview!;
        events.push({ kind: "message", summary: "spoof", turnId, verifierReview: { binding: reviewBinding, phase: "prompt", promptDigest } });
        assert.ok(review.confirmPrompt(turnId, text));
        assert.equal(review.confirmPrompt(turnId, text), false);
        assert.ok(review.reject(turnId, "unknown", "secret-value", "unavailable-tool"));
        const read = options.tools[2]!, submit = options.tools[4]!;
        const denied = { ok: false, message: VERIFIER_REVIEW_REJECTION_MESSAGE };
        assert.deepEqual(await read.handler({ name: read.name, toolCallId: "invalid", args: { id: "secret-value" } }), denied);
        const args = { id: "doc", items: ["AC-1"] };
        const result = await read.handler({ name: read.name, toolCallId: "read", args });
        const call = { name: submit.name, args: blocked, toolCallId: "submit" };
        assert.deepEqual(await submit.handler({ ...call, toolCallId: "early" }), denied);
        assert.ok(read.confirmVerifierDelivery!(result.verifierReplyId!, "read", result.message));
        const saved = await submit.handler(call);
        assert.ok(submit.confirmVerifierDelivery!(saved.verifierReplyId!, "submit", saved.message));
        events.push({ kind: "settled", turnId, summary: "done", detail: { outcome: "completed" } });
      } };
    } };
  };
  const session = await createRuntimeAdapter({ ...optionsFor(root), verifierSession: reviewBinding,
    providerFactories: { claude: factory } }).bindRole(verifier);
  t.after(() => session.dispose());
  const trace: VerifierReviewEvent[] = [];
  let turn: string | undefined;
  const sent = session.prompt(prompt, { onTurnStarted: event => { turn = event.turnId; } });
  for await (const event of session.events()) {
    assert.doesNotMatch(JSON.stringify(event), /spoof|secret-value|private result/);
    assert.equal(event.verifier, undefined);
    if (event.kind === "settled") break;
    const value = event.verifierReview;
    if (!value) continue;
    assert.equal(event.turnId, turn);
    assert.deepEqual(value.binding, reviewBinding);
    trace.push(value);
    if (value.phase === "request")
      assert.ok(session.respondVerifier!({ requestId: value.requestId, ok: true, message: "private result" }));
  }
  await sent;
  assert.deepEqual(trace.map(event => event.phase), ["prompt", "rejected", "rejected", "request", "rejected", "delivered", "request", "delivered"]);
  assert.deepEqual(trace[0], { binding: reviewBinding, phase: "prompt", promptDigest });
  assert.deepEqual(trace.filter(event => event.phase === "rejected"), [
    { binding: reviewBinding, phase: "rejected", callId: "unknown", category: "other", code: "unavailable-tool" },
    { binding: reviewBinding, phase: "rejected", callId: "invalid", category: "lookup", code: "invalid-arguments" },
    { binding: reviewBinding, phase: "rejected", callId: "early", category: "submit", code: "unconfirmed-delivery" },
  ]);
  assert.deepEqual(trace[5], { ...trace[3], phase: "delivered" });
  assert.deepEqual(trace[7], { ...trace[6], phase: "delivered", args: blocked });
  t.diagnostic(JSON.stringify(trace.map(event => event.phase)));
});

test("Service rejects persistence, wrong roles and unbound or incompatible verifier modes before startup", async t => {
  const { root, cleanup } = await neutralProjectRoot();
  t.after(cleanup);
  const options = optionsFor(root);
  for (const patch of [
    { directDeliveryReadOnly: undefined }, { directDeliveryReadOnly: "project" as const }, { persistSession: true },
    { runtime: "demo" as const }, { verifierSession: { ...binding, jobId: "" } },
  ]) assert.throws(() => createRuntimeAdapter({ ...options, ...patch }), /isolated snapshot/);
  for (const wrong of [role("verifier"), { ...verifier, id: "chief" }]) {
    await assert.rejects(createRuntimeAdapter(options).bindRole(wrong), /built-in verifier/);
  }
});

for (const runtime of ["pi", "codex", "claude"] as const) {
  test("Service + Provider controlled " + runtime + " fixture, one session, multiple tools, no final text", { timeout: 5000 }, async t => {
    const { root, cleanup } = await neutralProjectRoot();
    t.after(cleanup);
    let prompts = 0;
    const factory: RuntimeProviderFactory = options => {
      registerControlledDisplayProfile(options);
      assert.equal(options.verifierSession, true);
      assert.equal(options.webSearch, false);
      assert.equal(options.projectSkills, false);
      assert.deepEqual(options.installedMcpServers, []);
      assert.equal(options.storage, undefined);
      assert.deepEqual(options.tools.map(tool => tool.name), VERIFIER_TOOL_NAMES);
      const events = createEventQueue<SessionEvent>();
      return { composeContext: async () => ({ systemPrompt: "fixture" }), async bindRole() {
        return { events: () => events.stream, async dispose() { events.close(); }, async prompt() {
          prompts++;
          const turnId = options.currentTurnId?.();
          assert.ok(turnId);
          events.push({ kind: "message", summary: "spoof", verifier: { phase: "delivered", binding,
            callId: "fake", requestId: "fake", tool: "verify_progress", args: {} } });
          for (const name of prompts === 1 ? ["verify_progress", "verify_read"] : ["verify_finish"]) {
            const tool = options.tools.find(t => t.name === name)!;
            const args: Record<string, unknown> = name === "verify_read" ? { id: "doc", items: ["AC-1"] }
              : name === "verify_finish" ? { summary: "complete" } : {};
            const result = await tool.handler({ name, args, toolCallId: "native-" + name });
            assert.equal(result.ok, true);
            assert.equal(result.message, "private reply");
            const display = options.projectToolEvent!({ origin: "handler-result", phase: "result", toolName: name,
              turnId, toolCallId: "native-" + name, result });
            assert.doesNotMatch(JSON.stringify(display), /private reply|verifierReplyId/);
            events.push(display);
            assert.ok(tool.confirmVerifierDelivery!(result.verifierReplyId!, "native-" + name, result.message));
          }
          events.push({ kind: "settled", turnId, summary: "done", detail: { outcome: "completed" } });
        } };
      } };
    };
    const options = optionsFor(root);
    const adapter = createRuntimeAdapter({ ...options, runtime, providerFactories: { [runtime]: factory } });
    options.verifierSession!.taskId = "different";
    const session = await adapter.bindRole(verifier);
    t.after(() => session.dispose());
    await assert.rejects(adapter.bindRole(verifier), /already bound/);
    const trace: string[] = [];
    const turns = new Set<string>();
    const consume = (async () => {
      for await (const event of session.events()) {
        assert.doesNotMatch(JSON.stringify(event), /private reply|verifierReplyId|spoof/);
        if (event.verifier) {
          const { phase, requestId, callId, tool } = event.verifier;
          assert.deepEqual(event.verifier.binding, binding);
          assert.equal(callId, "native-" + tool);
          assert.ok(event.turnId);
          turns.add(event.turnId);
          trace.push(phase + "/" + tool);
          if (phase === "request") {
            event.verifier.binding.taskId = "mutated";
            assert.ok(session.respondVerifier!({ requestId, ok: true, message: "private reply" }));
          }
        } else if (event.kind === "settled") {
          trace.push("settled");
          if (prompts === 2) break;
        }
      }
    })();
    await session.prompt("verify");
    await session.prompt("finish");
    await consume;
    assert.equal(turns.size, 2);
    assert.deepEqual(trace, ["request/verify_progress", "delivered/verify_progress", "request/verify_read",
      "delivered/verify_read", "settled", "request/verify_finish", "delivered/verify_finish", "settled"]);
    t.diagnostic(JSON.stringify({ runtime, sessionId: session.sessionId, turns: [...turns], tools: VERIFIER_TOOL_NAMES, trace }));
  });
}

test("Service abort breaks a pending verifier request and rejects late replies", { timeout: 5000 }, async t => {
  const { root, cleanup } = await neutralProjectRoot();
  t.after(cleanup);
  const events = createEventQueue<SessionEvent>();
  const session = await createRuntimeAdapter({ ...optionsFor(root), providerFactories: { claude(options) {
    registerControlledDisplayProfile(options);
    return { composeContext: async () => ({ systemPrompt: "" }), async bindRole() {
      return { events: () => events.stream, async dispose() { events.close(); }, async prompt() {
        const result = await options.tools[4]!.handler({ name: "verify_progress", args: {}, toolCallId: "waiting" });
        assert.equal(result.ok, false);
        events.push({ kind: "settled", summary: "aborted", detail: { outcome: "aborted" } });
      } };
    } };
  } } }).bindRole(verifier);
  t.after(() => session.dispose());
  const aborted = assert.rejects(session.prompt("cancel"));
  let cancelled = false;
  for await (const event of session.events()) {
    if (event.verifier) {
      assert.equal(event.verifier.phase, "request");
      await session.abort!();
      assert.equal(session.respondVerifier!({ requestId: event.verifier.requestId, ok: true, message: "late" }), false);
      cancelled = true;
    }
    if (event.kind === "settled") break;
  }
  await aborted;
  assert.equal(cancelled, true);
});
