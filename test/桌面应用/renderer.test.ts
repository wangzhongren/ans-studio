import assert from "node:assert/strict";
import { test } from "node:test";
import { latestDecisionSource } from "../../app/renderer/src/chat/direct-delivery-labels.ts";
import { createTranslator } from "../../src/common/shared/i18n/index.ts";

for (const [locale, customer, delegated] of [
  ["zh-CN", "客户决定", "规划代决策"],
  ["en-US", "Customer decision", "Delegated to Planning"],
] as const) {
  const t = createTranslator(locale);
  test(`latest decision distinguishes MCP, customer and Planning in ${locale}`, () => {
    for (const [actor, expected] of [["mcp", "MCP"], ["customer", customer], ["delegated", delegated]] as const) {
      assert.equal(latestDecisionSource({
        lastDecision: { id: "current", actor, label: "Approve" },
        activity: [{ id: "previous:decision", kind: actor === "mcp" ? "decision-customer" : "decision-mcp" }],
      }, t), expected);
    }
  });

  test(`restored activity uses only the most recent decision source in ${locale}`, () => {
    assert.equal(latestDecisionSource({ activity: [{ id: "approval", kind: "delivery-approval" }] }, t), undefined);
    const activity = [
      { id: "contract:decision", kind: "decision-delegated" },
      { id: "delivery:decision", kind: "decision-mcp" },
      { id: "receipt", kind: "delivered" },
    ] as const;
    assert.equal(latestDecisionSource({ activity }, t), "MCP");
    assert.equal(latestDecisionSource({ activity: [...activity, { id: "next:decision", kind: "decision-customer" }] }, t), customer);
    assert.equal(latestDecisionSource({ activity: [...activity, { id: "next:decision", kind: "decision-delegated" }] }, t), delegated);
  });
}
