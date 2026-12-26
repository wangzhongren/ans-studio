import test from "node:test";
import assert from "node:assert/strict";
import { createRuntimeAdapter } from "../../src/service/runtime/session.ts";
import { createEventQueue } from "../../src/common/runtime-core/event-queue.ts";
import { isRuntimeModelFailure, isRuntimeModelFailureEvidence, type RuntimeModelFailure,
  type RuntimeModelFailureEvidence, type RuntimeProviderOptions, type SessionEvent, type PromptOptions,
  type RuntimeModelRecovery } from "../../src/model/runtime.ts";
import { deny, neutralProjectRoot, registerControlledDisplayProfile, role } from "./fixtures.ts";

const transient: RuntimeModelFailureEvidence = { version: 1, category: "rate-limit", status: 429, attempts: 1,
  stopped: true, contextReusable: true, replaySafe: true };
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const observed500 = { version: 1, category: "busy", status: 500, attempts: 1 } as const;

test("Model accepts closed host records and rejects unknown versions, raw fields and invalid numeric bounds", () => {
  const valid = { version: 1, category: "connection", attempts: 6, replaySafe: true, at: Date.now(), stopReason: "recovered" };
  assert.ok(isRuntimeModelFailure(valid));
  for (const patch of [{ version: 2 }, { category: "503 busy" }, { status: 600 }, { status: 0 }, { status: 401.1 },
    { attempts: 0 }, { attempts: Infinity }, { at: -1 }, { replaySafe: 1 }, { stopReason: "not-known" }, { raw: "private" }])
    assert.equal(isRuntimeModelFailure({ ...valid, ...patch }), false);
  for (const patch of [{ stopped: undefined }, { contextReusable: 1 }, { retryAfterMs: -1 }, { firstFailureAt: NaN }])
    assert.equal(isRuntimeModelFailureEvidence({ ...transient, ...patch }), false);
});

for (const end of ["cancel", "cancel-first", "deadline", "host-first", "timeout-signal"] as const)
  test("matched HTTP 500 retained during native cleanup / " + end, async t => {
    const start = Date.now(), controller = new AbortController(), gate = Promise.withResolvers<void>();
    const observed: RuntimeModelFailure[] = [];
    const f = await fixture(async ({ options, fail }) => {
      const injected = { ...observed500, body: "SECRET", replaySafe: true, stopped: true };
      options!.observeModelFailure!(injected);
      options!.observeModelFailure!({ ...observed500, status: 502 });
      await gate.promise;
      fail({ status: 503, category: "busy" });
    });
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
    if (end === "host-first") setTimeout(() => controller.abort(), 1250);
    const done = f.prompt({ signal: controller.signal, deadlineAt: start + 1250,
      onObservation(fact) { observed.push(fact); } });
    await flush();
    t.mock.timers.tick(1100);
    assert.deepEqual(observed, [{ ...observed500, at: start, replaySafe: false, stopReason: "unsafe" }]);
    assert.equal(f.records.length, 0);
    if (end === "cancel" || end === "cancel-first") {
      controller.abort();
      if (end === "cancel-first") t.mock.timers.tick(150);
    }
    else if (end === "timeout-signal") controller.abort(new DOMException("SECRET", "TimeoutError"));
    else t.mock.timers.tick(150);
    await assert.rejects(done);
    assert.deepEqual(f.records, [{ ...observed500, at: start, replaySafe: false,
      stopReason: end.startsWith("cancel") ? "cancelled" : "deadline" }]);
    gate.resolve();
    await flush();
    const final = await f.finish();
    assert.equal(final.outcome, "aborted");
    assert.equal(final.modelStopped, undefined);
    assert.deepEqual(final.modelFailure, f.records[0]);
    assert.equal(f.starts.length, 1);
    console.log({ end, starts: f.starts.length, elapsed: Date.now() - start, modelFailure: final.modelFailure });
  });

test("invalid or post-abort observation cannot create a failure", async () => {
  const controller = new AbortController(), gate = Promise.withResolvers<void>();
  const f = await fixture(async ({ options }) => {
    options!.observeModelFailure!({ ...observed500, status: 999 });
    await gate.promise;
    options!.observeModelFailure!(observed500);
  });
  const done = f.prompt({ signal: controller.signal });
  await flush();
  controller.abort();
  gate.resolve();
  await assert.rejects(done);
  assert.equal((await f.finish()).modelFailure, undefined);
  assert.equal(f.records.length, 0);
});

test("pre-cleanup persistence failure never authorizes replay or takeover", async () => {
  const f = await fixture(({ options, fail }) => {
    options!.observeModelFailure!(observed500);
    fail(observed500);
  });
  await f.prompt({ onObservation() { throw Error("SECRET"); } });
  const final = await f.finish();
  assert.equal(final.modelFailure.stopReason, "storage");
  assert.equal(final.modelFailure.replaySafe, false);
  assert.equal(final.modelStopped, undefined);
  assert.equal(f.starts.length, 1);
});

test("only matching cleanup permits replay, a stale observer cannot affect the next request", async t => {
  let previous!: NonNullable<PromptOptions["observeModelFailure"]>;
  const f = await fixture(({ n, options, fail, emit }) => {
    if (n === 1) {
      previous = options!.observeModelFailure!;
      previous(observed500);
      fail(observed500);
    } else {
      previous({ ...observed500, status: 502 });
      emit({ kind: "settled", summary: "done", detail: { outcome: "completed" } });
    }
  });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const done = f.prompt();
  await flush();
  t.mock.timers.tick(1000);
  await done;
  assert.deepEqual(f.records.map(fact => [fact.status, fact.stopReason, fact.attempts]), [[500, "retrying", 1], [500, "recovered", 2]]);
  assert.equal((await f.finish()).outcome, "completed");
});

interface Native {
  n: number;
  provider: RuntimeProviderOptions;
  options?: PromptOptions;
  emit(event: SessionEvent): void;
  fail(details?: Partial<RuntimeModelFailureEvidence>): void;
}

async function fixture(run: (native: Native) => void | Promise<void>, verifier = false) {
  const root = await neutralProjectRoot();
  const starts: number[] = [], records: RuntimeModelFailure[] = [], turns: string[] = [], events: SessionEvent[] = [];
  const images = [{ type: "image" as const, mimeType: "image/png", data: "controlled" }];
  const native = createEventQueue<SessionEvent>();
  const runtime = createRuntimeAdapter({ projectRoot: root.root, skillRoot: root.root, runtime: "pi", gate: deny,
    directDeliveryReadOnly: verifier ? "snapshot" : "project",
    ...(verifier && { verifierSession: { version: 3, projectId: "project", taskId: "task", revisionId: null,
      candidateId: "candidate", jobId: "job", attempt: 1, rule: 3, teamId: "group", contractDigest: "fixture",
      ackRule: 1, receiptRule: 1, feedbackRule: 1 } as const }),
    providerFactories: { pi(provider) {
      registerControlledDisplayProfile(provider);
      return {
        async composeContext() { return { systemPrompt: "controlled" }; },
        async bindRole() {
          return {
            async prompt(text, options) {
              assert.equal(text, "controlled packet");
              assert.equal(options?.modelRecovery, undefined);
              assert.deepEqual(options?.images, images);
              options!.images![0].data = "changed by adapter";
              const n = starts.push(Date.now());
              assert.equal(options?.recoveryEnabled, true);
              assert.equal(options?.recoveryAttempt, n);
              assert.equal(provider.currentTurnId(), turns[0]);
              const emit = (event: SessionEvent) => native.push({ turnId: provider.currentTurnId(), recoveryAttempt: n, ...event });
              await run({ provider, n, options, emit, fail(patch) {
                emit({ kind: "settled", summary: "SECRET", detail: { outcome: "failed", error: "SECRET",
                  modelFailure: { ...transient, ...patch, body: "SECRET" } } });
              } });
            },
            events: () => native.stream,
            async dispose() { native.close(); },
            async abort() {},
          };
        },
      };
    } },
  });
  const session = await runtime.bindRole({ ...role(verifier ? "verifier" : "chief"), kind: "built-in-governance" });
  const drain = (async () => { for await (const event of session.events()) events.push(event); })();
  const prompt = (patch: Partial<RuntimeModelRecovery> = {}) => session.prompt("controlled packet", {
    images, onTurnStarted: ({ turnId }) => turns.push(turnId),
    modelRecovery: { isCurrent: () => true, onFailure: fact => { records.push(fact); }, ...patch },
  });
  async function finish() {
    await session.dispose();
    await drain;
    await root.cleanup();
    assert.equal(turns.length, 1);
    assert.equal(events.filter(event => event.kind === "settled").length, 1);
    assert.equal(events.filter(event => (event.detail as {source?:string})?.source === "prompt-input").length, 1);
    assert.equal(JSON.stringify({ records, events }).includes("SECRET"), false);
    return events.at(-1)!.detail as { outcome: string; modelFailure: RuntimeModelFailure; modelStopped?: true };
  }
  return { starts, prompt, records, finish, events };
}

test("five failures plus one success share input, turn and acknowledgement history. Older terminals and output are discarded", async t => {
  const times = [0, 3200, 5200, 9200, 17200, 33200];
  const start = Date.now();
  const f = await fixture(({ n, emit, fail }) => {
    if (n > 1) {
      emit({ recoveryAttempt: n - 1, kind: "message", summary: "SECRET" });
      emit({ recoveryAttempt: n - 1, kind: "settled", summary: "late" });
    }
    if (n < 6) {
      fail({ retryAfterMs: n === 1 ? 3200 : 0 });
      throw new Error("SECRET");
    }
    emit({ kind: "message", summary: "done" });
    emit({ kind: "settled", summary: "done", detail: { outcome: "completed" } });
  });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
  const done = f.prompt();
  for (let i = 0; i < 5; i++) {
    await flush(); await flush();
    assert.equal(f.records.length, i + 1);
    assert.equal(f.events.some(event => event.kind === "settled"), false);
    t.mock.timers.tick(times[i + 1] - times[i] - 1);
    await flush();
    assert.equal(f.starts.length, i + 1);
    t.mock.timers.tick(1);
  }
  await done;
  const final = await f.finish();
  assert.deepEqual(f.starts.map(at => at - start), times);
  assert.deepEqual(f.records.map(fact => fact.stopReason), [...Array(5).fill("retrying"), "recovered"]);
  assert.equal(final.outcome, "completed");
  assert.deepEqual(final.modelFailure, f.records.at(-1));
  assert.equal(final.modelFailure.attempts, 6);
  assert.ok(isRuntimeModelFailure(final.modelFailure));
  console.log("request offsets (ms)", times, "final", final.modelFailure);
});

test("SDK settlement cannot start waiting until the native promise also ends. Revocation at wake prevents a new call", async t => {
  let release!: () => void, authorized = true;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture(async ({ fail }) => { fail(); await gate; });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const done = f.prompt({ isCurrent: () => authorized });
  await flush();
  t.mock.timers.tick(3000);
  assert.equal(f.records.length, 0);
  release(); await flush();
  assert.equal(f.records.length, 1);
  authorized = false;
  t.mock.timers.tick(1000);
  await done;
  assert.equal((await f.finish()).modelFailure.stopReason, "authorization");
  assert.equal(f.starts.length, 1);
});

test("scope revocation interrupts a long Retry-After even without an abort signal", async t => {
  let valid = true;
  const f = await fixture(({ fail }) => fail({ retryAfterMs: 400000 }));
  const start = Date.now();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
  const done = f.prompt({ isCurrent: () => valid });
  await flush();
  valid = false;
  t.mock.timers.tick(250);
  await done;
  assert.equal(Date.now() - start, 250);
  assert.equal((await f.finish()).modelFailure.stopReason, "authorization");
  assert.equal(f.starts.length, 1);
});

test("cancellation interrupts backoff immediately and discards late success", async () => {
  const controller = new AbortController();
  const f = await fixture(({ fail }) => fail({ retryAfterMs: 500_000 }));
  const done = f.prompt({ signal: controller.signal });
  await flush();
  assert.equal(f.records.length, 1);
  controller.abort();
  await assert.rejects(done, { name: "AbortError" });
  assert.equal((await f.finish()).modelFailure.stopReason, "cancelled");
  assert.equal(f.starts.length, 1);
});

test("deadline is not extended by subsequent failures or by late, still pending native requests", async t => {
  let end!: () => void;
  const hold = new Promise<void>(resolve => { end = resolve; });
  const f = await fixture(async ({ n, fail, emit }) => {
    if (n < 3) return fail();
    await hold;
    emit({ kind: "message", summary: "SECRET" });
    emit({ kind: "settled", summary: "late" });
  });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const done = f.prompt();
  await flush(); t.mock.timers.tick(1000);
  await flush(); t.mock.timers.tick(2000);
  await flush(); t.mock.timers.tick(597000);
  await assert.rejects(done);
  end(); await flush();
  const final = await f.finish();
  assert.equal(final.modelFailure.stopReason, "deadline");
  assert.equal(final.modelFailure.attempts, 3);
  assert.equal(final.modelFailure.replaySafe, false);
});

for (const category of ["auth", "configuration", "quota", "permanent", "unknown"] as const)
  test(category + " must not retry even with a transient HTTP status", async () => {
    const f = await fixture(({ fail }) => fail({ category }));
    await f.prompt();
    const final = await f.finish();
    assert.equal(final.modelFailure.category, category);
    assert.equal(final.modelFailure.stopReason, category === "unknown" ? "unknown" : "permanent");
    assert.equal(f.starts.length, 1);
  });

for (const [name, patch, reason] of [
  ["live transport", { stopped: false }, "unsafe"], ["old context", { contextReusable: false }, "unsafe"],
  ["known write or submission", { replaySafe: false }, "unsafe"], ["excessive Retry-After", { retryAfterMs: 600000 }, "deadline"],
  ["already spent SDK budget", { attempts: 4, firstFailureAt: Date.now() - 599999 }, "deadline"],
  ["unknown version", { version: 2 as 1 }, "unknown"], ["bad retry delay", { retryAfterMs: NaN }, "unknown"],
] as const) test(name + " blocks retry", async () => {
  const f = await fixture(({ fail }) => fail(patch));
  await f.prompt();
  assert.equal((await f.finish()).modelFailure.stopReason, reason);
  assert.equal(f.starts.length, 1);
});

test("a shorter host deadline takes precedence over the recovery window", async () => {
  const f = await fixture(({ fail }) => fail());
  await f.prompt({ deadlineAt: Date.now() + 900 });
  assert.equal((await f.finish()).modelFailure.stopReason, "deadline");
  assert.equal(f.starts.length, 1);
});

test("group progress deadline applies to the wait but not to a running request", async t => {
  const start = Date.now();
  let reads = 0, release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture(async ({ n, fail, emit }) => {
    if (n === 1) return fail();
    await pending;
    emit({ kind: "settled", summary: "completed" });
  }, true);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
  const done = f.prompt({ replayBefore() { reads++; return start + 1200; } });
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(f.starts.length, 2);
  assert.ok(reads >= 2);
  t.mock.timers.tick(3000);
  release();
  await done;
  assert.equal((await f.finish()).outcome, "completed");
});

for (const phase of ["wait", "wake", "invalid"]) test("dynamic deadline blocks replay at " + phase, async t => {
  const start = Date.now();
  const f = await fixture(({ fail }) => fail(), true);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
  const done = f.prompt({ replayBefore() {
    if (phase === "invalid") throw Error("SECRET");
    return phase === "wake" && Date.now() === start ? start + 5000 : start + 1000;
  } });
  await flush();
  if (phase === "wake") t.mock.timers.tick(1000);
  await done;
  assert.equal((await f.finish()).modelFailure.stopReason, "deadline");
  assert.equal(f.starts.length, 1);
});

test("partial model text with a matched stop and confirmed storage permits closure but never replay", async () => {
  const f = await fixture(({ emit, fail }) => {
    emit({ kind: "message", summary: "partial answer" });
    fail({ replaySafe: false, contextReusable: false });
  });
  await f.prompt();
  const final = await f.finish();
  assert.equal(final.modelStopped, true);
  assert.equal(final.modelFailure.replaySafe, false);
  assert.equal(f.starts.length, 1);
});

for (const phase of ["not-stopped", "saving", "unacknowledged", "interaction", "aborted"])
  test("no closure proof when " + phase, async () => {
    const f = await fixture(({ provider, fail }) => {
      if (phase === "interaction") provider.interactionGate!.begin();
      fail({ category: "permanent", stopped: phase !== "not-stopped" });
    });
    const controller = new AbortController();
    await f.prompt({ signal: controller.signal, onFailure: phase === "unacknowledged" ? undefined : () => {
      if (phase === "saving") throw Error("SECRET");
      if (phase === "aborted") controller.abort();
    } });
    assert.equal(Object.hasOwn(await f.finish(), "modelStopped"), false);
  });

test("an exception alone retains its category but cannot attest to cleanup", async () => {
  const f = await fixture(() => { throw Object.assign(new Error("SECRET"), { modelFailure: transient }); });
  await f.prompt();
  const final = await f.finish();
  assert.equal(final.modelFailure.category, "rate-limit");
  assert.equal(final.modelFailure.stopReason, "unsafe");
  assert.equal(final.modelFailure.replaySafe, false);
  assert.equal(f.starts.length, 1);
});

test("cancelling while persistence is pending cannot start a second write or a new request", async () => {
  const controller = new AbortController();
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  const f = await fixture(({ fail }) => fail());
  const done = f.prompt({ signal: controller.signal, onFailure() { writes++; return hold; } });
  await flush();
  controller.abort();
  await assert.rejects(done);
  release();
  await flush();
  const final = await f.finish();
  assert.equal(final.modelFailure.stopReason, "storage");
  assert.equal(writes, 1);
  assert.equal(f.starts.length, 1);
});

test("failure saving the final recovery receipt overrides a successful adapter result", async t => {
  const f = await fixture(({ n, emit, fail }) => {
    if (n === 1) return fail();
    emit({ kind: "settled", summary: "done" });
  });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const done = f.prompt({ onFailure(fact) { if (fact.stopReason === "recovered") throw Error("SECRET"); } });
  await flush();
  t.mock.timers.tick(1000);
  await done;
  const final = await f.finish();
  assert.equal(final.outcome, "failed");
  assert.equal(final.modelFailure.stopReason, "storage");
  assert.equal(f.starts.length, 2);
});

for (const [name, patch, reason] of [
  ["storage failure", { onFailure() { throw Error("SECRET"); } }, "storage"],
  ["missing acknowledgement", { onFailure: undefined }, "storage"],
] as const) test(name + " stops before replay", async () => {
  const f = await fixture(({ fail }) => fail());
  await f.prompt(patch);
  assert.equal((await f.finish()).modelFailure.stopReason, reason);
  assert.equal(f.starts.length, 1);
});

for (const kind of ["tool_call", "message", "signed", "unmatched", "handler"] as const)
  test(kind + " prevents replay even when adapter reports safe", async () => {
    const f = await fixture(async ({ emit, fail, provider }) => {
      if (kind === "signed") assert.equal(provider.verifierReview!.confirmPrompt(provider.currentTurnId()!, "controlled packet"), true);
      else if (kind === "handler") await provider.tools[0].handler({ name: provider.tools[0].name, args: {} });
      else if (kind === "unmatched") return emit({ recoveryAttempt: undefined, kind: "settled", summary: "bad",
        detail: { outcome: "failed", modelFailure: transient } });
      else emit({ kind, summary: "controlled" });
      fail();
    }, kind === "signed" || kind === "handler");
    await f.prompt();
    const final = await f.finish();
    assert.equal(final.modelFailure.stopReason, "unsafe");
    assert.equal(final.modelFailure.replaySafe, false);
    assert.equal(final.modelStopped, kind === "message" ? true : undefined);
    assert.equal(f.starts.length, 1);
  });
