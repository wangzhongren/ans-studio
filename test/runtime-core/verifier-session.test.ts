import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { isVerifierSessionBinding, verifierCallPayload } from "../../src/common/runtime-core/verifier-session.ts";
import { createRequestDeadline, createRequestTimeoutFailure } from "../../src/common/runtime-core/request-timeout.ts";
import { VERIFIER_TOOL_NAMES, type VerifierSessionBinding, type VerifierSessionEvent } from "../../src/model/runtime.ts";
import { createVerifierTransport } from "../../src/provider/runtime/tools.ts";
import { createRuntimeAdapter, type RuntimeSessionOptions } from "../../src/service/runtime/session.ts";
import { VERIFIER_REVIEW_REJECTION_MESSAGE, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_WAIT_MESSAGE,
  type RuntimeProviderFactory, type SessionEvent, type VerifierReviewEvent, type VerifierBoundSessionBinding,
  type VerifierBoundReviewToolArgs, type ToolExecutionCall } from "../../src/model/runtime.ts";
import { createEventQueue } from "../../src/common/runtime-core/event-queue.ts";
import { deny, neutralProjectRoot, registerControlledDisplayProfile, role } from "./fixtures.ts";

const binding: VerifierSessionBinding = {
  version: 2, projectId: "project", taskId: "task", revisionId: null, candidateId: "candidate", jobId: "job", attempt: 1,
};
const reviewBinding: VerifierSessionBinding = { ...binding, version: 3 };
const teamBinding: VerifierBoundSessionBinding = {
  ...reviewBinding, version: 3, rule: 3, teamId: "integration", contractDigest: "fixture-contract",
};
const ackBinding: VerifierBoundSessionBinding = { ...teamBinding, ackRule: 1 };
const receiptBinding: VerifierBoundSessionBinding = { ...ackBinding, receiptRule: 1 };
const feedbackBinding: VerifierBoundSessionBinding = { ...receiptBinding, feedbackRule: 1 };
const blocked = { id: "AC-1", status: "blocked", detail: "A contradicts B. Decide which applies.", refs: [] };

test("Rule 3 requires all three extra identity fields and leaves the old V3 schema intact", async () => {
  assert.ok(isVerifierSessionBinding(teamBinding));
  for (const patch of [{ version: 2 }, { rule: 2 }, { rule: undefined }, { contractDigest: " " },
    { teamId: "" }, { item: "AC-1" }, { contractDigest: undefined }]) {
    assert.equal(isVerifierSessionBinding({ ...teamBinding, ...patch }), false);
  }
  for (const key of ["rule", "teamId", "contractDigest"])
    assert.equal(isVerifierSessionBinding(Object.fromEntries(Object.entries(teamBinding).filter(([k]) => k !== key))), false);
  const legacy = await createVerifierTransport(reviewBinding, "pi");
  assert.equal(legacy.review?.rule, undefined);
  for (const tool of legacy.tools)
    assert.ok((tool.inputSchema.required as string[]).includes(tool.name === "verify_submit" ? "id" : "items"));
  legacy.queue.close();
});

const boundArgs: VerifierBoundReviewToolArgs = {
  verify_list: { id: "index", offset: 0 },
  verify_search: { id: "doc", query: "assert", line: 1 },
  verify_read: { id: "doc", line: 1, end: 2, offset: 3 },
  verify_receipt: { id: "receipt", channel: "stderr", offset: 0 },
  verify_submit: { status: "defect", detail: "Expected 1 but got 2.", repairPaths: ["src/report.ts"],
    refs: [{ id: "page", use: "result", line: 1, length: 2 }] },
};

async function waitingLookup(selected = ackBinding) {
  const box = await createVerifierTransport(selected, "claude");
  const controller = new AbortController();
  const review = box.review!;
  assert.equal(review.ackRule, 1);
  const events = box.queue.stream[Symbol.asyncIterator]();
  const next = async () => (await events.next()).value.verifierReview;
  box.setTurn("turn", controller.signal);
  box.expectPrompt("turn", "packet");
  assert.ok(review.confirmPrompt("turn", "packet"));
  assert.equal((await next()).phase, "prompt");
  const search = box.tools[1]!, submit = box.tools[4]!;
  const args = boundArgs.verify_search;
  const pending = search.handler({ name: search.name, toolCallId: "first", verifierSourceTurnId: "turn", args });
  const request = await next();
  assert.equal(request.phase, "request");
  const waitingFor = { requestId: request.requestId, callId: request.callId };
  assert.ok(box.respond({ ok: true, requestId: request.requestId, message: "original result" }));
  const reply = await pending;
  assert.equal(reply.verifierReplyId, waitingFor.requestId);
  const confirm = (callId = "first", feedback = reply.message) =>
    search.confirmVerifierDelivery!(reply.verifierReplyId!, callId, feedback);
  const close = async () => {
    box.setTurn();
    box.queue.close();
    assert.equal((await events.next()).done, true);
  };
  return { box, controller, submit, review, next, confirm, close, waitingFor };
}

test("Feedback requires grouped receipt supervision and does not rewrite older refusals", async () => {
  for (const old of [binding, reviewBinding, teamBinding, ackBinding])
    assert.equal(isVerifierSessionBinding({ ...old, feedbackRule: 1 }), false);
  for (const feedbackRule of [undefined, 0, "1", 2])
    assert.equal(isVerifierSessionBinding({ ...receiptBinding, feedbackRule }), false);
  assert.ok(isVerifierSessionBinding({ ...feedbackBinding, attempt: 2 }));
  const { submit, review, next, confirm, close } = await waitingLookup(receiptBinding);
  assert.equal(review.feedbackRule, undefined);
  assert.ok(confirm());
  assert.equal((await next()).phase, "delivered");
  assert.match(submit.promptGuidelines![0], /Submit only once/);
  assert.ok(review.reject("turn", "legacy", submit.name, "invalid-arguments", { refs: null }));
  assert.equal(review.rejectionMessage!("turn", "legacy"), VERIFIER_REVIEW_REJECTION_MESSAGE);
  assert.deepEqual(await next(), { binding: receiptBinding, phase: "rejected", code: "invalid-arguments",
    callId: "legacy", category: "submit", sourceTurnId: "turn" });
  await close();
});

test("Handler and native preflight return identical bilingual corrections with original indices, digest and byte count",
  { timeout: 5000 }, async t => {
    const { submit, review, next, confirm, close } = await waitingLookup(feedbackBinding);
    assert.equal(review.feedbackRule, 1);
    assert.match(submit.description, /new call ID/);
    assert.doesNotMatch(submit.promptGuidelines![0], /Submit only once/);
    assert.ok(confirm());
    assert.equal((await next()).phase, "delivered");
    const first = { id: "PRIVATE-FIRST", use: "result" };
    const second = { id: "PRIVATE-SECOND", use: "assertion" };
    const base = { status: "pass", detail: "PRIVATE-DETAIL" };
    const samples: [string, Record<string, unknown>][] = [
      ["refs", base], ["refs", { ...base, refs: "PRIVATE-ARRAY" }],
      ["refs[1]", { ...base, refs: [first, null] }],
      ["refs[1]", { ...base, refs: [first, { ...second, "PRIVATE-KEY": true }] }],
      ["status", { ...base, status: "PRIVATE-STATUS", refs: [] }],
      ["detail", { ...base, detail: " ", refs: [] }],
      ["repairPaths[1]", { ...base, refs: [], repairPaths: ["PRIVATE-PATH", 11] }],
    ];
    for (const [key, value] of Object.entries({ id: "", use: "PRIVATE-USE", line: 0, end: 0, offset: -1, length: 0 }))
      samples.push(["refs[1]." + key, { ...base, refs: [first, { ...second, [key]: value }] }]);
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    for (const [index, [field, args]] of samples.entries()) {
      const call = { name: submit.name, toolCallId: "handler-" + index, verifierSourceTurnId: "turn", args };
      const result = await submit.handler(call);
      assert.equal(result.ok, false);
      assert.equal(result.verifierReplyId, undefined);
      const feedback = JSON.parse(result.message);
      assert.equal(feedback.kind, "arguments");
      assert.equal(feedback.field, field);
      for (const part of [feedback.reason, feedback.action]) {
        assert.match(part, /\p{Script=Han}/u);
        assert.match(part, /[a-z]+/);
      }
      assert.match(feedback.action, /new call ID/);
      const event = await next();
      assert.deepEqual(event, { binding: feedbackBinding, sourceTurnId: "turn", phase: "rejected", category: "submit",
        code: "invalid-arguments", callId: call.toolCallId, argumentDigest: digest(verifierCallPayload(submit.name, args)!),
        feedback: result.message, feedbackDigest: digest(result.message), feedbackBytes: Buffer.byteLength(result.message) });
      assert.doesNotMatch(JSON.stringify(event), /PRIVATE/);
      const nativeId = "native-" + index;
      assert.ok(review.reject("turn", nativeId, submit.name, "invalid-arguments", args));
      assert.equal(review.rejectionMessage!("turn", nativeId), result.message);
      assert.deepEqual(await next(), { ...event, callId: nativeId });
      assert.deepEqual(await submit.handler({ ...call, toolCallId: nativeId }), result);
      assert.equal(review.rejectionMessage!("expired", nativeId), undefined);
      if (field.startsWith("refs[1].")) t.diagnostic(JSON.stringify({ field, returned: feedback, bytes: event.feedbackBytes }));
    }
    await close();
  });

test("Explicit host refusal replays verbatim once per ID, waiting stays separate, a fresh corrected call needs confirmation",
  { timeout: 5000 }, async t => {
    const { box, submit, review, next, confirm, close } = await waitingLookup(feedbackBinding);
    const args = { status: "pass", detail: "fixture", refs: [
      { id: "first", use: "result" }, { id: "second", use: "assertion", line: 86, end: 173 }] };
    const call = { name: submit.name, toolCallId: "decision", verifierSourceTurnId: "turn", args };
    assert.ok(review.reject("turn", "waiting", call.name, "invalid-arguments", args));
    assert.equal((await next()).code, "waiting-delivery");
    assert.ok(confirm());
    assert.equal((await next()).phase, "delivered");
    assert.equal((await submit.handler({ ...call, toolCallId: "waiting" })).message, VERIFIER_REVIEW_WAIT_MESSAGE);
    const pending = submit.handler(call);
    const request = await next();
    assert.equal(request.callId, "decision");
    const message = JSON.stringify({ kind: "reference", field: "refs[1].end",
      reason: "超过已签收页 81–172。 Outside confirmed lines 81–172.",
      action: "改为 86–172 或续读。 Use 86–172 or read the next page and use its new ref. Retry with a new call ID." });
    assert.ok(box.respond({ requestId: request.requestId, ok: false, message }));
    assert.deepEqual(await pending, { ok: false, message });
    assert.equal(submit.confirmVerifierDelivery!(request.requestId, call.toolCallId, message), false);
    assert.deepEqual(await submit.handler(call), { ok: false, message });
    assert.ok(review.reject("turn", call.toolCallId, call.name, "unconfirmed-delivery", args));
    assert.equal(review.rejectionMessage!("turn", call.toolCallId), message);
    const corrected = structuredClone(call);
    corrected.toolCallId = "corrected";
    corrected.args.refs[1].end = 172;
    const saved = submit.handler(corrected);
    const accepted = await next();
    assert.equal(accepted.callId, "corrected");
    assert.ok(box.respond({ requestId: accepted.requestId, ok: true, message: "stored" }));
    assert.ok(submit.confirmVerifierDelivery!((await saved).verifierReplyId!, corrected.toolCallId, "stored"));
    assert.equal((await next()).phase, "delivered");
    t.diagnostic(JSON.stringify({ hostFixture: message, chargedRefusals: 1, accepted: accepted.callId }));
    await close();
  });

test("Only feedback-rule explicit refusal permits missing-delivery on a later lookup in the same turn",
  { timeout: 5000 }, async t => {
    for (const mode of ["legacy", "pending", "accepted", "confirmed", "refused"]) {
      const selected = mode === "legacy" ? receiptBinding : feedbackBinding;
      const { box, submit, next, confirm } = await waitingLookup(selected);
      assert.ok(confirm());
      assert.equal((await next()).phase, "delivered");
      const call = { name: submit.name, toolCallId: "decision", args: boundArgs.verify_submit, verifierSourceTurnId: "turn" };
      const attempt = submit.handler(call);
      const { requestId } = await next();
      const refused = mode === "refused" || mode === "legacy";
      assert.equal(box.respond({ requestId: "unknown", ok: false, message: "refused" }), false);
      if (mode !== "pending") {
        assert.ok(box.respond({ requestId, ok: !refused, message: refused ? "refused" : "stored" }));
        assert.equal((await attempt).ok, !refused);
        if (mode === "confirmed") {
          assert.ok(submit.confirmVerifierDelivery!(requestId, "decision", "stored"));
          assert.equal((await next()).phase, "delivered");
        }
      }
      const read = box.tools[2]!;
      const lookup = read.handler({ name: read.name, args: boundArgs.verify_read,
        toolCallId: "later", verifierSourceTurnId: "turn" });
      const expected = [];
      if (refused) {
        const request = await next();
        assert.equal(request.callId, "later");
        assert.ok(box.respond({ requestId: request.requestId, ok: true, message: "unconfirmed read" }));
        if (mode === "refused") expected.push({ binding: selected, sourceTurnId: "turn", phase: "rejected",
          code: "missing-delivery", category: "lookup", callId: "later",
          waitingFor: { requestId: request.requestId, callId: "later" } });
      } else if (mode !== "confirmed") assert.equal((await next()).code, "unconfirmed-delivery");
      assert.equal((await lookup).ok, refused);
      box.setTurn();
      box.queue.close();
      assert.equal((await attempt).ok, mode === "accepted" || mode === "confirmed");
      const events = [];
      for await (const event of box.queue.stream) events.push(event.verifierReview);
      assert.deepEqual(events, expected, mode);
      t.diagnostic(JSON.stringify({ mode, events }));
    }
  });

test("Feedback never crosses origins or allows changed arguments under a refused ID", { timeout: 5000 }, async () => {
  const { box, submit, review, next, confirm, close } = await waitingLookup(feedbackBinding);
  assert.ok(confirm());
  assert.equal((await next()).phase, "delivered");
  const call = { name: submit.name, toolCallId: "attempt", verifierSourceTurnId: "turn", args: boundArgs.verify_submit };
  const result = submit.handler(call);
  const request = await next();
  const message = "fixture explanation";
  assert.ok(box.respond({ requestId: request.requestId, ok: false, message }));
  assert.equal((await result).message, message);
  assert.equal((await submit.handler({ ...call, verifierSourceTurnId: "expired" })).message, VERIFIER_REVIEW_REJECTION_MESSAGE);
  assert.equal(review.reject("turn", call.toolCallId, call.name, "invalid-arguments", { ...call.args, refs: [] }), false);
  assert.equal((await next()).code, "delivery-conflict");
  assert.equal(review.rejectionMessage!("turn", call.toolCallId), undefined);
  assert.equal((await submit.handler({ ...call, toolCallId: "fresh" })).ok, false);
  await close();
});

test("Ack rule requires an exact eleven-field identity and preserves prior bindings", async () => {
  for (const old of [binding, reviewBinding, teamBinding]) {
    assert.ok(isVerifierSessionBinding(old));
    const box = await createVerifierTransport(old, "codex");
    assert.equal(box.review?.ackRule, undefined);
    assert.equal(box.review?.conflict, undefined);
    box.queue.close();
  }
  assert.ok(isVerifierSessionBinding(ackBinding));
  for (const invalid of [{ ...binding, ackRule: 1 }, { ...reviewBinding, ackRule: 1 },
    { ...ackBinding, ackRule: undefined }, { ...ackBinding, ackRule: 2 }, { ...ackBinding, sessionId: "injected" },
    { ...ackBinding, teamId: "" }, { ...ackBinding, contractDigest: undefined }])
    assert.equal(isVerifierSessionBinding(invalid), false);
});

test("Ack rule ties handler and adapter rejections to the first result and replays both without new events",
  { timeout: 5000 }, async t => {
    const { box, submit, review, next, confirm, close, waitingFor } = await waitingLookup();
    const args = { detail: "fixture", refs: [], status: "missing" };
    const call = { name: submit.name, args, toolCallId: "pre", verifierSourceTurnId: "turn" };
    assert.ok(review.reject("turn", "pre", submit.name, "unconfirmed-delivery", args));
    assert.equal(review.rejectionMessage!("turn", "pre"), VERIFIER_REVIEW_WAIT_MESSAGE);
    const denied = await next();
    assert.deepEqual(denied, { binding: ackBinding, phase: "rejected", sourceTurnId: "turn", category: "submit",
      code: "waiting-delivery", waitingFor, callId: "pre",
      argumentDigest: createHash("sha256").update(JSON.stringify([submit.name, args])).digest("hex") });
    const lookup = box.tools[2]!;
    const read = { name: lookup.name, toolCallId: "batch", args: boundArgs.verify_read, verifierSourceTurnId: "turn" };
    const wait = { ok: false, message: VERIFIER_REVIEW_WAIT_MESSAGE };
    assert.deepEqual(await lookup.handler(read), wait);
    const another = await next();
    assert.equal(another.category, "lookup");
    assert.equal(another.code, "waiting-delivery");
    assert.deepEqual(another.waitingFor, waitingFor);
    assert.equal("args" in another, false);
    assert.ok(confirm());
    const delivered = await next();
    assert.equal(delivered.phase, "delivered");
    assert.equal(delivered.requestId, waitingFor.requestId);
    assert.deepEqual(await submit.handler({ ...call, args: { status: args.status, detail: args.detail, refs: [] } }), wait);
    assert.deepEqual(await lookup.handler(read), wait);
    assert.ok(review.reject("turn", "batch", read.name, "unconfirmed-delivery", read.args));
    assert.equal(review.rejectionMessage!("turn", "batch"), wait.message);
    assert.equal(review.rejectionMessage!("other", "batch"), undefined);
    const saved = submit.handler({ ...call, toolCallId: "fresh" });
    const request = await next();
    assert.equal(request.callId, "fresh");
    assert.ok(box.respond({ requestId: request.requestId, ok: true, message: "saved" }));
    assert.ok(submit.confirmVerifierDelivery!((await saved).verifierReplyId!, "fresh", "saved"));
    assert.equal((await next()).phase, "delivered");
    await close();
    t.diagnostic(JSON.stringify({ denied, another, delivered: delivered.phase, nextCall: request.callId }));
  });

test("Ack rule marks only the pending read when clearing a turn, even after underlying abort",
  { timeout: 5000 }, async () => {
    for (const abort of [false, true]) {
      const { box, controller, review, next, confirm, close, waitingFor } = await waitingLookup();
      if (abort) controller.abort();
      box.setTurn("next", new AbortController().signal);
      assert.deepEqual(await next(), { binding: ackBinding, sourceTurnId: "turn", phase: "rejected", callId: "first",
        category: "lookup", code: "missing-delivery", waitingFor });
      assert.equal(confirm(), false);
      assert.equal(review.conflict!("turn", "first"), false);
      assert.equal(review.reject("turn", "old", "verify_submit", "unconfirmed-delivery", {}), false);
      await close();
    }
  });

test("Ack rule fails closed on mismatched ID, text, arguments, missing original input or adapter conflict",
  { timeout: 5000 }, async () => {
    for (const mode of ["id", "text", "changed", "old-id", "missing-input", "adapter"]) {
      const { review, next, submit, confirm, close } = await waitingLookup();
      if (mode === "id") assert.equal(confirm("wrong"), false);
      if (mode === "text") assert.equal(confirm("first", "wrong"), false);
      if (mode === "changed") {
        const call = { name: submit.name, toolCallId: "pre", args: boundArgs.verify_submit, verifierSourceTurnId: "turn" };
        assert.equal((await submit.handler(call)).message, VERIFIER_REVIEW_WAIT_MESSAGE);
        assert.equal((await next()).code, "waiting-delivery");
        assert.ok(confirm());
        assert.equal((await next()).phase, "delivered");
        assert.equal((await submit.handler({ ...call, args: { ...call.args, detail: "changed" } })).ok, false);
      }
      if (mode === "old-id") assert.equal(review.reject("turn", "first", submit.name, "unconfirmed-delivery", {}), false);
      if (mode === "missing-input") assert.equal(review.reject("turn", "follow", submit.name, "unconfirmed-delivery"), false);
      if (mode === "adapter") assert.ok(review.conflict!("turn", "first"));
      assert.equal((await next()).code, "delivery-conflict", mode);
      assert.equal(confirm(), false);
      await close();
    }
  });

test("Rule 3 validates all five model schemas and forwards only material and reference IDs", { timeout: 5000 }, async t => {
  const box = await createVerifierTransport(teamBinding, "pi");
  const events = box.queue.stream[Symbol.asyncIterator]();
  const turn = "origin";
  box.setTurn(turn, new AbortController().signal);
  box.expectPrompt(turn, "packet");
  assert.equal(box.review?.rule, 3);
  assert.ok(box.review.confirmPrompt(turn, "packet"));
  assert.equal((await events.next()).value.verifierReview.sourceTurnId, turn);
  assert.deepEqual(box.tools.map(tool => tool.name), VERIFIER_REVIEW_TOOL_NAMES);
  for (const tool of box.tools) {
    const name = tool.name as keyof VerifierBoundReviewToolArgs;
    const args = boundArgs[name];
    const call = { name, args, toolCallId: name, verifierSourceTurnId: turn };
    const schema = tool.inputSchema;
    const denied = name === "verify_submit" ? "id" : "items";
    assert.equal(schema.additionalProperties, false);
    assert.equal(Object.hasOwn(schema.properties as object, denied), false);
    assert.doesNotMatch(tool.description, /items|criterion IDs/);
    const invalid = name === "verify_submit" ? [{ id: "AC-1" }, { refs: [{ id: "r", use: "call", extra: 1 }] }]
      : [{ items: [] }, { items: ["AC-1"] }, ...(name === "verify_list" ? [{ id: "AC-1" }] : [])];
    for (const patch of [...invalid, { verifierSourceTurnId: turn }, { extra: true }]) {
      assert.equal((await tool.handler({ ...call, args: { ...args, ...patch } })).ok, false);
      const rejected = (await events.next()).value.verifierReview;
      assert.equal(rejected.sourceTurnId, turn);
      assert.equal(rejected.code, "invalid-arguments");
      assert.equal("args" in rejected, false);
    }
    const result = tool.handler(call);
    const request = (await events.next()).value.verifierReview;
    assert.deepEqual(request, { sourceTurnId: turn, phase: "request", binding: teamBinding, tool: name,
      args, callId: name, requestId: request.requestId });
    assert.ok(box.respond({ requestId: request.requestId, ok: true, message: "reply" }));
    assert.ok(tool.confirmVerifierDelivery!((await result).verifierReplyId!, name, "reply"));
    assert.deepEqual((await events.next()).value.verifierReview, { ...request, phase: "delivered" });
    t.diagnostic(JSON.stringify({ name, args, required: schema.required, denied }));
  }
  box.queue.close();
});

test("Rule 3 separates concurrent teams, including equal native call IDs and swapped acknowledgements",
  { timeout: 5000 }, async () => {
    const teams = await Promise.all(["docs", "ui"].map(async teamId => {
      const box = await createVerifierTransport({ ...teamBinding, teamId }, "codex");
      const events = box.queue.stream[Symbol.asyncIterator]();
      const turn = teamId + "-turn";
      box.setTurn(turn, new AbortController().signal);
      box.expectPrompt(turn, teamId);
      assert.ok(box.review!.confirmPrompt(turn, teamId));
      assert.equal((await events.next()).value.verifierReview.binding.teamId, teamId);
      const submit = box.tools[4]!;
      const call = { name: submit.name, toolCallId: "same", verifierSourceTurnId: turn, args: boundArgs.verify_submit };
      const result = submit.handler(call);
      const request = (await events.next()).value.verifierReview;
      return { box, events, submit, call, result, request };
    }));
    for (const [index, team] of teams.entries()) {
      const other = teams[1 - index];
      assert.equal((await team.submit.handler(other.call)).ok, false);
      const reply = { ok: true, requestId: team.request.requestId, message: "answer" };
      assert.equal(other.box.respond(reply), false);
      assert.ok(team.box.respond(reply));
      const id = (await team.result).verifierReplyId!;
      assert.equal(other.submit.confirmVerifierDelivery!(id, "same", "answer"), false);
      assert.ok(team.submit.confirmVerifierDelivery!(id, "same", "answer"));
      assert.deepEqual((await team.events.next()).value.verifierReview, { ...team.request, phase: "delivered" });
      team.box.queue.close();
      assert.equal((await team.events.next()).done, true);
    }
  });

test("Rule 3 lets the host validate same-turn replays but never transfers a pending reply to a new turn",
  { timeout: 5000 }, async () => {
    const box = await createVerifierTransport(teamBinding, "pi");
    const events = box.queue.stream[Symbol.asyncIterator]();
    const submit = box.tools[4]!;
    const call = { name: submit.name, toolCallId: "reused", args: boundArgs.verify_submit, verifierSourceTurnId: "A" };
    const start = async (id: string) => {
      box.setTurn(id, new AbortController().signal);
      box.expectPrompt(id, "prompt " + id);
      assert.ok(box.review!.confirmPrompt(id, "prompt " + id));
      assert.equal((await events.next()).value.verifierReview.phase, "prompt");
    };
    const send = async () => {
      const pending = submit.handler(call);
      const request = (await events.next()).value.verifierReview;
      assert.equal(request.callId, call.toolCallId);
      assert.equal(request.sourceTurnId, "A");
      assert.ok(box.respond({ requestId: request.requestId, ok: true, message: "received" }));
      return (await pending).verifierReplyId!;
    };
    await start("A");
    const first = await send();
    assert.ok(submit.confirmVerifierDelivery!(first, call.toolCallId, "received"));
    assert.equal((await events.next()).value.verifierReview.phase, "delivered");
    const replay = await send();
    assert.notEqual(first, replay);
    await start("B");
    assert.equal(submit.confirmVerifierDelivery!(replay, call.toolCallId, "received"), false);
    assert.equal((await submit.handler(call)).ok, false);
    box.queue.close();
    assert.equal((await events.next()).done, true);
  });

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

test("Receipt supervision requires the complete versioned binding; mixed or augmented bindings fail before startup", () => {
  assert.ok(isVerifierSessionBinding(receiptBinding));
  for (const invalid of [
    { ...binding, receiptRule: 1 }, { ...reviewBinding, receiptRule: 1 }, { ...teamBinding, receiptRule: 1 },
    { ...receiptBinding, receiptRule: undefined }, { ...receiptBinding, receiptRule: "1" },
    { ...receiptBinding, receiptRule: 2 }, { ...receiptBinding, ackRule: undefined },
    { ...receiptBinding, rule: 2 }, { ...receiptBinding, extra: true },
  ]) {
    assert.equal(isVerifierSessionBinding(invalid), false);
    assert.throws(() => createRuntimeAdapter({ ...optionsFor("unused"), verifierSession: invalid as VerifierSessionBinding }),
      /isolated snapshot/);
  }
});

test("Receipt supervision keeps one real core turn open past one hour through seven confirmed material pages",
  { timeout: 5000 }, async t => {
    const { root, cleanup } = await neutralProjectRoot();
    t.after(cleanup);
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    for (const runtime of ["pi", "codex", "claude"] as const) {
      const native = createEventQueue<SessionEvent>();
      const started = Date.now();
      const factory: RuntimeProviderFactory = options => {
        registerControlledDisplayProfile(options);
        assert.equal(options.verifierSession, true);
        assert.equal(options.verifierReview?.rule, 3);
        assert.equal(options.verifierReview?.ackRule, 1);
        assert.equal(options.verifierReview?.receiptRule, 1);
        assert.equal(options.turnLastResortMs, 3_600_000);
        const review = options.verifierReview;
        return { composeContext: async () => ({ systemPrompt: "" }), async bindRole() {
          return { events: () => native.stream, async dispose() { native.close(); }, async prompt(text) {
            const turnId = options.currentTurnId()!;
            assert.ok(review.confirmPrompt(turnId, text));
            const read = options.tools[2]!;
            for (let line = 1; line <= 7; line++) {
              t.mock.timers.tick(599_000);
              const toolCallId = "read-" + line;
              const result = await read.handler({ name: read.name, args: { id: "doc", line }, toolCallId,
                verifierSourceTurnId: turnId });
              assert.equal(result.message, toolCallId);
              assert.ok(read.confirmVerifierDelivery!(result.verifierReplyId!, toolCallId, result.message));
            }
            native.push({ kind: "settled", turnId, summary: "done", detail: { outcome: "completed" } });
          } };
        } };
      };
      const session = await createRuntimeAdapter({ ...optionsFor(root), runtime, verifierSession: receiptBinding,
        providerFactories: { [runtime]: factory } }).bindRole(verifier);
      const delivered: string[] = [];
      const sent = session.prompt("packet");
      const consume = (async () => {
        let source: string | undefined;
        for await (const event of session.events()) {
          const value = event.verifierReview;
          if (value) {
            source ??= value.sourceTurnId;
            assert.ok(source);
            assert.equal(source, event.turnId);
            assert.equal(value.sourceTurnId, source);
            assert.deepEqual(value.binding, receiptBinding);
            if (value.phase === "request")
              assert.ok(session.respondVerifier!({ requestId: value.requestId, ok: true, message: value.callId }));
            if (value.phase === "delivered") delivered.push(value.callId);
          }
          if (event.kind === "settled") {
            assert.equal((event.detail as { outcome: string }).outcome, "completed");
            break;
          }
        }
      })();
      try { await Promise.all([sent, consume]); } finally { await session.dispose(); }
      assert.deepEqual(delivered, Array.from({ length: 7 }, (_, index) => "read-" + (index + 1)));
      assert.equal(Date.now() - started, 4_193_000);
      t.diagnostic(JSON.stringify({ controlled: runtime, elapsedMs: Date.now() - started, delivered }));
    }
  });

test("Old V2 and V3 keep the one-hour limit; receipt supervision still responds to host cancellation and request loss",
  { timeout: 5000 }, async t => {
    const { root, cleanup } = await neutralProjectRoot();
    t.after(cleanup);
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const legacy: Record<string, VerifierSessionBinding> = { v2: binding, v3: reviewBinding, bound: teamBinding, ack: ackBinding };
    for (const mode of ["v2", "v3", "bound", "ack", "cancel", "first-byte", "idle"] as const) {
      const selected = legacy[mode] ?? receiptBinding;
      const native = createEventQueue<SessionEvent>();
      const ready = Promise.withResolvers<void>(), hang = Promise.withResolvers<void>();
      const factory: RuntimeProviderFactory = options => {
        registerControlledDisplayProfile(options);
        assert.equal(options.verifierReview?.receiptRule, selected.receiptRule);
        return { composeContext: async () => ({ systemPrompt: "" }), async bindRole() {
          return { events: () => native.stream, async dispose() { native.close(); }, async abort() { hang.resolve(); },
            async prompt() {
              if (mode === "first-byte" || mode === "idle") {
                const deadline = createRequestDeadline({ firstByteTimeoutMs: options.requestFirstByteTimeoutMs!,
                  idleTimeoutMs: options.requestIdleTimeoutMs!, onTimeout(kind, limit, elapsed) {
                    hang.reject(createRequestTimeoutFailure(kind, limit, elapsed, 1, false));
                  } });
                deadline.start();
                if (mode === "idle") deadline.activity();
              }
              ready.resolve();
              return hang.promise;
            } };
        } };
      };
      const session = await createRuntimeAdapter({ ...optionsFor(root), verifierSession: selected,
        requestFirstByteTimeoutMs: 100, requestIdleTimeoutMs: 200, providerFactories: { claude: factory } }).bindRole(verifier);
      const sent = session.prompt("packet");
      const outcome = (async () => {
        for await (const event of session.events()) if (event.kind === "settled")
          return event.detail as { outcome: string; errorCode?: string };
      })();
      await ready.promise;
      if (mode === "cancel") await session.abort!();
      else t.mock.timers.tick(mode === "idle" ? 200 : mode === "first-byte" ? 100 : 3_600_000);
      await assert.rejects(sent, mode === "cancel" ? /中止/ : mode in legacy ? /最后兜底/ : /请求/);
      const result = await outcome;
      assert.equal(result?.outcome, mode === "cancel" ? "aborted" : mode in legacy ? "timed_out" : "failed");
      if (mode === "first-byte" || mode === "idle") assert.equal(result?.errorCode, "request-timeout-" + mode);
      await session.dispose();
      t.diagnostic(JSON.stringify({ mode, result }));
    }
  });

for (const verifierSession of [ackBinding, receiptBinding])
test((verifierSession.receiptRule ? "Receipt" : "Ack") + " service distinguishes read loss on settled or broken stream from submit loss with or without echo",
  { timeout: 5000 }, async t => {
    const { root, cleanup } = await neutralProjectRoot();
    t.after(cleanup);
    for (const mode of ["read-ended", "read-stream", "read-aborted", "submit-stream", "submit-confirmed-stream"]) {
      const native = createEventQueue<SessionEvent>();
      const factory: RuntimeProviderFactory = options => {
        registerControlledDisplayProfile(options);
        return { composeContext: async () => ({ systemPrompt: "" }), async bindRole() {
          return { events: () => native.stream, async dispose() { native.close(); }, async prompt(text) {
            const turnId = options.currentTurnId()!;
            assert.ok(options.verifierReview!.confirmPrompt(turnId, text));
            const query = mode.startsWith("read");
            const tool = options.tools[query ? 0 : 4]!;
            const result = await tool.handler({ name: tool.name, toolCallId: "one", verifierSourceTurnId: turnId,
              args: query ? boundArgs.verify_list : boundArgs.verify_submit });
            if (mode === "submit-confirmed-stream")
              assert.ok(tool.confirmVerifierDelivery!(result.verifierReplyId!, "one", result.message));
            if (mode === "read-ended") native.push({ kind: "settled", turnId, summary: "end", detail: { outcome: "completed" } });
            else if (mode === "read-aborted") throw new Error("fixture disconnect");
            else native.close();
          } };
        } };
      };
      const session = await createRuntimeAdapter({ ...optionsFor(root), verifierSession,
        providerFactories: { claude: factory } }).bindRole(verifier);
      const trace: string[] = [];
      const consume = (async () => {
        for await (const event of session.events()) {
          const value = event.verifierReview;
          if (value) {
            trace.push(value.phase === "rejected" ? value.code : value.phase);
            if (value.phase === "request")
              assert.ok(session.respondVerifier!({ requestId: value.requestId, ok: true, message: "fixture reply" }));
          }
          if (event.kind === "settled") {
            trace.push((event.detail as { outcome: string }).outcome);
            break;
          }
        }
      })();
      const sent = session.prompt("packet");
      if (mode === "read-aborted") await assert.rejects(sent, /fixture disconnect/);
      else await sent;
      await consume;
      await session.dispose();
      assert.deepEqual(trace, ["prompt", "request", ...(mode.startsWith("read") ? ["missing-delivery"]
        : mode === "submit-confirmed-stream" ? ["delivered"] : []), mode === "read-ended" ? "completed" : "failed"]);
      t.diagnostic(JSON.stringify({ mode, trace }));
    }
  });

test("Rule 3 reused Service session refuses unseen old missing/blocked calls after next prompt confirmation",
  { timeout: 5000 }, async t => {
    const { root, cleanup } = await neutralProjectRoot();
    t.after(cleanup);
    const native = createEventQueue<SessionEvent>();
    const delayed: ToolExecutionCall[] = [];
    const turns: string[] = [];
    const statuses = ["pass", "missing", "blocked", "defect"];
    const factory: RuntimeProviderFactory = options => {
      registerControlledDisplayProfile(options);
      assert.equal(options.verifierReview?.rule, 3);
      const review = options.verifierReview;
      const submit = options.tools[4]!;
      return { composeContext: async () => ({ systemPrompt: "" }), async bindRole() {
        return { events: () => native.stream, async dispose() { native.close(); }, async prompt(text) {
          const originalCoreTurnId = options.currentTurnId()!;
          const index = turns.push(originalCoreTurnId) - 1;
          const makeCall = (status: string, toolCallId: string): ToolExecutionCall => ({
            name: submit.name, verifierSourceTurnId: originalCoreTurnId, toolCallId,
            args: { status, detail: "fixture decision", refs: status === "pass" || status === "defect"
              ? [{ id: "page", use: "result" }] : [] },
          });
          const call = makeCall(statuses[index], "call-" + index);
          assert.equal((await submit.handler({ ...call, toolCallId: "before" })).ok, false);
          assert.ok(review.confirmPrompt(originalCoreTurnId, text));
          if (index === 0) delayed.push(makeCall("missing", "late-A"), makeCall("blocked", "late-B"));
          if (index === 1) {
            for (const old of delayed) {
              assert.equal((await submit.handler(old)).ok, false);
              assert.equal(review.reject(old.verifierSourceTurnId!, old.toolCallId!, old.name, "invalid-call"), false);
            }
            assert.equal((await submit.handler({ ...call, verifierSourceTurnId: undefined })).ok, false);
          }
          const result = await submit.handler(call);
          assert.equal((await submit.handler(makeCall("missing", "pre-submit"))).ok, false);
          assert.ok(submit.confirmVerifierDelivery!(result.verifierReplyId!, call.toolCallId!, result.message));
          assert.equal((await submit.handler(makeCall("blocked", "same-batch"))).ok, false);
          native.push({ kind: "settled", turnId: originalCoreTurnId, summary: "done", detail: { outcome: "completed" } });
        } };
      } };
    };
    const session = await createRuntimeAdapter({ ...optionsFor(root), verifierSession: teamBinding,
      providerFactories: { claude: factory } }).bindRole(verifier);
    t.after(() => session.dispose());
    const trace: string[] = [];
    const consume = (async () => {
      for await (const event of session.events()) {
        const value = event.verifierReview;
        if (value) {
          assert.equal(value.sourceTurnId, event.turnId);
          assert.equal(value.sourceTurnId, turns.at(-1));
          assert.deepEqual(value.binding, teamBinding);
          if (value.phase === "request") {
            assert.equal(value.tool, "verify_submit");
            assert.equal("id" in value.args, false);
            assert.equal(value.args.status, statuses[turns.length - 1]);
            assert.ok(session.respondVerifier!({ requestId: value.requestId, ok: true, message: "saved" }));
          }
          trace.push(value.phase === "rejected" ? value.callId : value.phase);
        } else if (event.kind === "settled") {
          trace.push("settled");
          if (turns.length === statuses.length) break;
        }
      }
    })();
    for (const status of statuses) await session.prompt("packet " + status);
    await consume;
    assert.equal(new Set(turns).size, statuses.length);
    assert.deepEqual(trace, statuses.flatMap(() => ["before", "prompt", "request", "pre-submit", "delivered", "settled"]));
    t.diagnostic(JSON.stringify({ statuses, delayedCallsRefused: delayed.map(call => call.toolCallId), trace }));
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
