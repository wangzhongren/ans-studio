import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { projectNavigation, selectedWorkspaceRole } from "../../app/renderer/src/chat/role-view.ts";
import { translate } from "../../app/renderer/src/i18n/index.ts";
import messages from "../../app/renderer/src/i18n/two-roles.json" with { type: "json" };
import type { DirectDeliveryView } from "../../app/renderer/src/lib/platform.ts";

const roles = ["chief", "convener", "verifier", "module"].map((roleId) => ({ roleId, builtIn: roleId !== "module" }));
const risk = { payment: false, access: false, migration: false, requested: false, basis: "local <demo>" };
const contract = { digest: "rev0", objectives: ["demo"], workItems: [{ id: "W", roleId: "module", dependsOn: [] }],
  acceptance: [{ id: "AC1", behavior: "demo" }], reviewRisk: risk, reviewMode: "execution" } as const;
const initial: DirectDeliveryView = {
  flowVersion: "two-roles", joint: false, id: "sample", requirement: "sample", runtime: "pi",
  planning: { contract, status: "complete", correctionCount: 0 },
  jobs: [{ kind: "worker", role: "module", title: "W", id: "w1", status: "done", result: "tests returned" },
    { kind: "verification", role: "执行", title: "check", id: "verify", status: "done" }],
  review: { mode: "execution", risk, judge: "convener", active: false, judged: 1, total: 1 },
  verification: { candidate: "build", judge: "convener", summary: "report",
    rows: [{ id: "AC1", behavior: "demo", status: "pass", detail: "proof" }] },
};

test("hidden selections fall back to Planning only on new ordinary orders", () => {
  const nav = projectNavigation(roles, "sample", true, true);
  assert.deepEqual(nav.conversationRoles, []);
  for (const selected of ["verifier", "module", "old-role", null]) assert.equal(selectedWorkspaceRole(nav, selected), "chief");
  assert.equal(selectedWorkspaceRole(nav, "convener"), "convener");
  assert.equal(selectedWorkspaceRole(projectNavigation(roles, "sample", true), "verifier"), "verifier");
  assert.deepEqual(projectNavigation(roles, "sample", false).conversationRoles, roles);
});

test("two-role views keep each judgment with its own revision in both locales", async (context) => {
  const root = fileURLToPath(new URL("../../app/renderer/", import.meta.url));
  const server = await createServer({ root, configFile: false, envDir: false, resolve: { alias: { "@": root + "src" } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  context.after(() => server.close());
  const { useLocaleStore } = await server.ssrLoadModule("/src/i18n/index.ts");
  const { useChatStore } = await server.ssrLoadModule("/src/chat/chat-store.ts");
  const { WorkspaceRail } = await server.ssrLoadModule("/src/shell/WorkspaceRail.tsx");
  const { PlanningDeliveryWorkspaceActions } = await server.ssrLoadModule("/src/chat/PlanningDeliveryWorkspace.tsx");
  const { PlanningDeliveryStatus } = await server.ssrLoadModule("/src/chat/PlanningDeliveryActivity.tsx");
  const { DirectRoleWorkspace } = await server.ssrLoadModule("/src/chat/DirectRoleWorkspace.tsx");
  const { DirectDeliveryPanel } = await server.ssrLoadModule("/src/chat/DirectDeliveryPanel.tsx");
  const { ModelFailureNotice } = await server.ssrLoadModule("/src/chat/DelegationNotice.tsx");
  const { DeliveryOutcomeMessages, deliveryOutcomeReplies } = await server.ssrLoadModule("/src/chat/DeliveryOutcomeMessages.tsx");
  const { McpWorkbenchProjects } = await server.ssrLoadModule("/src/shell/McpWorkbenchProjects.tsx");
  const { hasTwoRoles } = await server.ssrLoadModule("/src/chat/direct-job-view.ts");
  const workspace = (delivery: DirectDeliveryView) => renderToStaticMarkup(
    createElement(DirectRoleWorkspace, { role: "execution", delivery, stale: false }));
  const actions = (delivery: DirectDeliveryView) => renderToStaticMarkup(createElement(PlanningDeliveryWorkspaceActions, { delivery }));
  const outcomes = (delivery: DirectDeliveryView) => renderToStaticMarkup(
    createElement(DeliveryOutcomeMessages, { replies: deliveryOutcomeReplies(delivery, false) }));
  const visibleText = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  for (const locale of ["zh-CN", "en-US"] as const) {
    context.mock.method(useLocaleStore, "getInitialState", () => ({ ...useLocaleStore.getState(), locale }));
    const copy = messages[locale];
    const rail = renderToStaticMarkup(createElement(WorkspaceRail, {
      navigation: projectNavigation(roles, "sample", true, hasTwoRoles(initial)) }));
    assert.deepEqual(Array.from(rail.matchAll(/data-role-id="([^"]+)"/g), (match) => match[1]), ["chief", "convener"]);
    assert.ok(rail.includes(translate(locale, "ui.directDelivery.execution")));
    assert.doesNotMatch(actions(initial), /planning-verification/);
    assert.match(actions({ ...initial, joint: true }), /planning-verification/);
    assert.match(actions({ ...initial, flowVersion: undefined }), /planning-verification/);
    const ordinary = workspace(initial);
    for (const label of ["data-criterion=\"AC1\"", "local &lt;demo&gt;", "module", "1/1", copy.tests, copy.team,
      copy.executionReport, copy.scope, copy.passed, copy.pendingReceipt]) assert.ok(ordinary.includes(label), label);
    assert.ok(outcomes(initial).includes(copy.executionReport));
    assert.ok(!(ordinary + outcomes(initial)).includes(translate(locale, "ui.directDelivery.workspace.report")));
    console.log(locale, visibleText(ordinary));
    const report = initial.verification!;
    for (const [status, acceptedMissing, expected] of [["defect", undefined, copy.rework],
      ["missing", undefined, copy.evidence], ["missing", true, copy.approvedMissing]] as const) {
      const problem = workspace({ ...initial, verification: { ...report, rows: [{ ...report.rows[0], status, acceptedMissing }] } });
      assert.ok(problem.includes(expected) && !problem.includes(copy.passed));
    }
    const sensitive = { ...initial, verification: undefined,
      review: { ...initial.review!, risk: { ...risk, payment: true }, mode: "independent", judge: "verifier", active: true, judged: 0 },
      jobs: [{ ...initial.jobs[1], role: "验收", status: "active" }] } as const;
    const live = workspace(sensitive);
    assert.ok(live.includes(copy.reviewing) && live.includes(copy.payment + " · " + copy.yes) && live.includes("0/1"));
    assert.doesNotMatch(actions(sensitive), /planning-verification/);
    console.log(locale, visibleText(live));
    const change = renderToStaticMarkup(createElement(PlanningDeliveryStatus, { delivery: {
      ...initial, change: { id: "change", status: "awaiting-approval", publicationHeld: true,
        reviewMode: "independent", reviewRisk: { ...risk, requested: true } } }, stale: false, animateReceipt: false }));
    assert.ok(change.includes(copy.proposed) && change.includes(copy.requested + " · " + copy.yes));
    const history = outcomes({ ...sensitive, joint: true, chatVerification: [report,
      { ...report, revisionInputId: "change", judge: "verifier" }] });
    assert.ok(history.indexOf(copy.executionReport) >= 0 && history.indexOf(copy.independentReport) > history.indexOf(copy.executionReport));
    const mcp = { projects: [{ projectId: "id", status: "verification", name: "demo" }],
      selection: { projectId: "id", snapshot: { projectRoot: "sample", delivery: initial } } };
    useChatStore.setState({ mcpWorkbench: mcp.selection });
    assert.ok(renderToStaticMarkup(createElement(McpWorkbenchProjects, { view: mcp })).includes(copy.execution));
    const panel = renderToStaticMarkup(createElement(DirectDeliveryPanel, { projectRoot: "sample" }));
    assert.match(panel, /data-planning-contract="rev0"/);
    assert.doesNotMatch(panel, /data-planning-review-teams/);
    const failure = renderToStaticMarkup(createElement(ModelFailureNotice, { delivery: { ...initial,
      modelFailure: { version: 1, runtime: "pi", category: "busy", role: "convener", stage: "verification",
        attempts: 1, replaySafe: false, stopReason: "unsafe", next: "inspect", at: 1798200000000 } } }));
    assert.ok(failure.includes(translate(locale, "ui.directDelivery.execution")));
  }
});
