import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import hostText from "../../app/desktop/direct-delivery-recovery-text.json" with { type: "json" };
import copy from "../../app/renderer/src/i18n/delegation.json" with { type: "json" };
import type { DirectDeliveryApproval, DirectDeliveryView } from "../../app/renderer/src/lib/platform.ts";
import type { DirectModelFailure } from "../../src/model/direct-delivery.ts";

const fact: DirectModelFailure = {
  version: 1, runtime: "codex", stage: "delegation", role: "chief", category: "rate-limit",
  status: 429, attempts: 6, replaySafe: true, at: 1798200000000, stopReason: "deadline", next: "decision",
  callId: "11111111-2222-3333-4444-555555555555",
};
const approval: DirectDeliveryApproval = {
  id: "original", kind: "issue", summary: "fixture", options: [{ id: "revise", label: "Edit" }, { id: "cancel", label: "Cancel" }],
  delegation: { reason: "model-error" },
};
const delivery: DirectDeliveryView = { id: "sample", requirement: "fixture", jobs: [], runtime: "codex", approval, modelFailure: fact };

test("renderer and host use the same failure categories and legacy wording", () => {
  for (const locale of ["zh-CN", "en-US"] as const) {
    assert.deepEqual(copy[locale].cause, hostText[locale].failureCause);
    assert.equal(copy[locale].legacyFailure, hostText[locale].legacyFailure);
    assert.deepEqual(Object.keys(copy[locale].next).sort(), Object.keys(hostText[locale].failureNext).sort());
  }
});

test("render real planning, change and task components in both locales with controlled host data", async (context) => {
  const root = fileURLToPath(new URL("../../app/renderer/", import.meta.url));
  const server = await createServer({
    root, configFile: false, envDir: false, resolve: { alias: { "@": root + "src" } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  context.after(() => server.close());
  const { PlanningDeliveryStatus } = await server.ssrLoadModule("/src/chat/PlanningDeliveryActivity.tsx");
  const { DelegationNotice } = await server.ssrLoadModule("/src/chat/DelegationNotice.tsx");
  const { DirectDeliveryPanel } = await server.ssrLoadModule("/src/chat/DirectDeliveryPanel.tsx");
  const { useLocaleStore } = await server.ssrLoadModule("/src/i18n/index.ts");
  const { useChatStore } = await server.ssrLoadModule("/src/chat/chat-store.ts");
  const { useConfirmStore } = await server.ssrLoadModule("/src/stores/confirm-store.ts");
  const decision = useConfirmStore.getInitialState().judge.decision;
  Object.assign(decision, { enabled: true, revision: 3, available: true, busy: false });
  const decide = context.mock.fn();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const desktop = { directDeliveryRead: async () => ({ ok: true, value: delivery }), directDeliveryDecide: decide };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { desktop } });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const status = (data: DirectDeliveryView, stale = false) => renderToStaticMarkup(
    createElement(PlanningDeliveryStatus, { delivery: data, stale, animateReceipt: false }));
  const card = (data: DirectDeliveryView, disabled = false) => renderToStaticMarkup(
    createElement(DelegationNotice, { approval: data.approval, modelFailure: data.modelFailure, disabled, onRetry: decide }));
  const secret = "PRIVATE_FIXTURE";
  const injected = { ...fact, error: secret, body: secret, path: secret, response: secret, prompt: secret,
    url: "https://invalid.example/" + secret, apiKey: secret };
  for (const locale of ["zh-CN", "en-US"] as const) {
    context.mock.method(useLocaleStore, "getInitialState", () => ({ ...useLocaleStore.getState(), locale }));
    const labels = copy[locale];
    const text = status({ ...delivery, modelFailure: injected });
    assert.ok(!text.includes(secret) && !text.includes(fact.callId));
    for (const part of ["Codex", labels.cause["rate-limit"], "HTTP 429", labels.stop.deadline, labels.next.decision,
      labels.role.chief, labels.stage.delegation, labels.attempts + " 6", labels.safe, new Date(fact.at).toISOString(), labels.retryHint]) {
      assert.ok(text.includes(part), part);
    }
    assert.ok(!text.includes(labels.legacyFailure));
    console.log(locale, text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    const legacy = status({ ...delivery, modelFailure: undefined });
    assert.ok(legacy.includes(labels.legacyFailure) && !legacy.includes("HTTP"));
    console.log(locale, legacy.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    assert.ok(status({ ...delivery, modelFailure: { ...fact, stage: "worker", role: "worker" } }).includes(labels.legacyFailure));
    assert.ok(!status(delivery, true).includes(labels.lastFailure));
    const change = status({ ...delivery, change: { id: "c", status: "reviewing" }, approval: { ...approval, kind: "change" } });
    assert.equal(change.split(labels.lastFailure).length, 2);
    assert.ok(!change.includes(labels.legacyFailure));

    assert.match(card(delivery), /<button[^>]*type="button"/);
    assert.match(card(delivery, true), /<button[^>]*disabled/);
    decision.enabled = false;
    assert.doesNotMatch(card(delivery), /<button/);
    decision.enabled = true;
    const blocked = { ...delivery, approval: { ...approval, delegation: { reason: "model-error", retryable: false } } } as const;
    assert.doesNotMatch(card(blocked), /<button/);
    assert.ok(!status(blocked).includes(labels.retryHint));
    const unsaved = { ...delivery, modelFailure: { ...fact, next: "storage", stopReason: "storage" } } as const;
    assert.ok(status(unsaved).includes(labels.next.storage));
    assert.doesNotMatch(card(unsaved), /<button/);
    const waiting = status({ ...delivery, approval: undefined, planning: { status: "drafting", correctionCount: 0 },
      modelFailure: { ...fact, runtime: "claude", stage: "planning", category: "connection", status: undefined,
        stopReason: "retrying", next: "waiting" } });
    assert.ok(waiting.includes("Claude") && waiting.includes(labels.next.waiting) && !waiting.includes("HTTP"));
    const manual = status({ ...delivery, modelFailure: { ...fact, stopReason: "unsafe", replaySafe: false, next: "manual" },
      approval: blocked.approval });
    assert.ok(manual.includes(labels.unsafe) && manual.includes(labels.next.manual) && !manual.includes(labels.retryHint));
    for (const bad of [{ category: secret }, { role: secret }, { runtime: secret }, { stage: secret }, { next: secret },
      { stopReason: secret }, { version: 2 }, { attempts: -1 }, { status: 600 }, { at: Number.MAX_SAFE_INTEGER },
      { replaySafe: secret }, { category: "__proto__" }]) {
      const data = { ...delivery, modelFailure: { ...fact, ...bad } } as DirectDeliveryView;
      const rendered = status(data);
      assert.ok(!rendered.includes(secret) && !rendered.includes(labels.lastFailure));
      assert.doesNotMatch(card(data), /<button/);
    }

    const recovered = { ...delivery, approval: undefined,
      modelFailure: { ...injected, runtime: "pi", stage: "verification", role: "verifier", stopReason: "recovered", next: "recovered" } };
    useChatStore.setState({ mcpWorkbench: { snapshot: { projectRoot: "sample", delivery: recovered } } });
    const panel = renderToStaticMarkup(createElement(DirectDeliveryPanel, { projectRoot: "sample" }));
    assert.ok(panel.includes(labels.next.recovered) && panel.includes(labels.stage.verification) && panel.includes("Pi"));
    assert.ok(!panel.includes(secret) && !panel.includes(labels.retryHint));
    console.log(locale, panel.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  }
  assert.equal(decide.mock.callCount(), 0);
});
