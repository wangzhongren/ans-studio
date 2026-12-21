import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { enUS, zhCN } from "../../src/common/shared/i18n/index.ts";
import { isWorkflowStartCard } from "../../app/renderer/src/chat/decision-card.ts";
import type { DesktopWorkflowStartProposal } from "../../app/desktop/workflow-chief-start.ts";
import type { DurableAcceptedMissingEvidenceRow } from "../../src/model/durable-workflow.ts";
import type { DirectDeliveryHistoryResult, DirectDeliveryView } from "../../app/renderer/src/lib/platform.ts";

const here = fileURLToPath(import.meta.url);
const repo = fileURLToPath(new URL("../../", import.meta.url));
const root = join(tmpdir(), "ans-durable-fixture");
const otherRoot = join(tmpdir(), "ans-project-with-a-display-name-longer-than-the-compact-rail");
const emptyRoot = join(tmpdir(), "ans-unversioned-workflow-fixture");
const contractRoot = join(tmpdir(), "ans-execution-contract-fixture");
const instanceId = "dw-renderer-fixture";
const requestId = "release-renderer-fixture";
const closedInstanceId = "dw-closed-fixture";
const deliveryId = "delivery-renderer-fixture";
const digest = "a".repeat(64);

async function openProjectInCurrentWindow(
  click: (selector: string) => Promise<void>,
  js: (script: string) => Promise<unknown>,
): Promise<void> {
  await click("#btn-import");
  if (await js(`document.getElementById('btn-import')?.getAttribute('aria-haspopup') === 'menu'`)) {
    await click("#open-project-current-window");
  }
}

if (!process.versions.electron) {
  test("normal task drawer opens direct delivery and the preload exposes only the new execution bridge", async () => {
    const read = (path: string) => readFile(join(repo, path), "utf8");
    const [drawer, tasks, direct, composer, panel, ipc, preload] = await Promise.all([
      read("app/renderer/src/shell/Drawer.tsx"),
      read("app/renderer/src/chat/TaskCenterPanel.tsx"),
      read("app/renderer/src/chat/DirectDeliveryPanel.tsx"),
      read("app/renderer/src/shell/Composer.tsx"),
      read("app/renderer/src/chat/DurableWorkflowPanel.tsx"),
      read("app/renderer/src/chat/ipc.ts"),
      read("app/preload.cjs"),
    ]);
    assert.match(drawer, /effective === "tasks" \? <TaskCenterPanel/);
    assert.match(tasks, /<DirectDeliveryPanel key=\{projectRoot\} projectRoot=\{projectRoot\}/);
    assert.doesNotMatch(tasks, /DurableWorkflowPanel|ProjectStatePanel/);
    assert.doesNotMatch(direct, /directDeliveryStart|listDurableWorkflows|startDurableWorkflow/);
    assert.match(direct, /directDeliveryRead\(\{ projectRoot, \.\.\.mcpWorkbenchScope\(projectRoot\) \}\)/);
    assert.match(direct, /deliveryId: delivery\.id, approvalId: approval\.id/);
    assert.match(composer, /bridge.directDeliveryStart\(\{\s*projectRoot, \.\.\.mcpWorkbenchScope\(projectRoot\), runtime, requestId, requirement: rawDraft/);
    for (const [method, channel] of [
      ["listDurableWorkflows", "list"],
      ["validateDurableWorkflow", "validate"],
      ["copyDurableWorkflowPreset", "preset-copy"],
      ["importDurableWorkflow", "import"],
      ["listWorkflowStartProposals", "start-proposals"],
      ["revokeWorkflowStartProposal", "start-proposal-revoke"],
      ["getDurableWorkflowProjection", "projection"],
      ["readDurableWorkflowDelivery", "delivery-read"],
      ["acknowledgeDurableWorkflowDelivery", "delivery-acknowledge"],
    ]) {
      assert.ok(ipc.includes(`"${method}"`));
      assert.ok(!preload.includes(`ipcRenderer.invoke("durable-workflow:${channel}", input)`));
    }
    assert.match(ipc, /recoverBlockedDurableWorkflow\?\(input:/);
    assert.match(ipc, /startDurableWorkflow\?\(input:/);
    assert.doesNotMatch(preload, /durable-workflow:|tasks:restore|tasks:redispatch|run:change-request|trunk:upgrade-request/);
    for (const method of ["directDeliveryStart", "directDeliveryRead", "directDeliveryHistory", "directDeliveryRetry", "directDeliveryDecide"]) {
      assert.ok(preload.includes(`${method}: input => ipcRenderer.invoke("ans:${method}", input)`));
    }
    assert.match(panel, /showDefinitions && drawerOpen \? \(/);
    assert.match(panel, /pendingOperator\[approval\.requestId\]/);
    assert.match(panel, /useDecisionCenterStore\.getState\(\)\.open\(approval\.requestId\)/);
    assert.doesNotMatch(panel, /operatorRespond|\bipcRenderer\b|node:|["']path-[ab]["']/);
    assert.match(panel, /definition\?\.executionContract\?\.version === 1/);
    assert.doesNotMatch(panel + ipc, /submitDurableStart|pendingDurableStart|ui\.durableWorkflow\.enable\b/);
  });

  test("an activation card presents fixed, single-select application options", () => {
    const request = {
      kind: "choice", cardKind: "workflow-start", application: true,
      options: [{ id: "approve-workflow-start" }, { id: "reject-workflow-start" }],
    };
    assert.equal(isWorkflowStartCard(request), true);
    assert.equal(isWorkflowStartCard({ ...request, application: false }), false);
    assert.equal(isWorkflowStartCard({ ...request, multiple: true }), false);
    assert.equal(isWorkflowStartCard({ ...request, options: [request.options[0], request.options[0]] }), false);
  });

  test("workflow controls and status labels resolve in both supported locales", async () => {
    const panel = await readFile(join(repo, "app/renderer/src/chat/DurableWorkflowPanel.tsx"), "utf8");
    const keys = [...new Set(panel.match(/ui\.durableWorkflow\.[a-zA-Z0-9.]+/g))];
    assert.ok(keys.length > 30);
    for (const key of keys) {
      assert.ok(Object.hasOwn(zhCN, key), `Missing zh-CN message ${key}`);
      assert.ok(Object.hasOwn(enUS, key), `Missing en-US message ${key}`);
    }
  });

  test("MCP launch settings have their own strings in both supported locales", async () => {
    const section = await readFile(join(repo, "app/renderer/src/shell/ExternalAiLaunchSection.tsx"), "utf8");
    const keys = [...new Set(section.match(/ui\.settings\.externalAiLaunch\.[a-zA-Z]+/g))];
    assert.equal(keys.length, 9);
    for (const key of keys) {
      assert.ok(Object.hasOwn(zhCN, key), `Missing zh-CN message ${key}`);
      assert.ok(Object.hasOwn(enUS, key), `Missing en-US message ${key}`);
    }
  });

  test("built renderer grants, regenerates and revokes MCP launch access independently", {
    skip: process.env.ANS_MCP_LAUNCH_RENDERER_SMOKE !== "1",
  }, async () => {
    const electron = (await import("electron")).default as unknown as string;
    const profile = await mkdtemp(join(tmpdir(), "ans-mcp-launch-ui-"));
    try {
      const output = await promisify(execFile)(electron, [here, profile, "mcp-launch"], {
        cwd: repo, timeout: 25_000, windowsHide: true,
      });
      assert.match(output.stdout, /MCP launch renderer scenario passed/);
    } catch (error) {
      const failure = error as { stderr?: string; stdout?: string };
      throw new Error([failure.stderr, failure.stdout].filter(Boolean).join("\n") || String(error), { cause: error });
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  });

  for (const scenario of [
    { mode: "direct", title: "built renderer sends planning chat to direct delivery and settles its approvals" },
    { mode: "direct-change", title: "built renderer keeps midrun replies in Planning chat and approval in project activity" },
    { mode: "direct-delegation", title: "built renderer explains pending delegation and opens only the original task card" },
    { mode: "direct-handoff", title: "built renderer shows handoff explanations and reconsiders only a legacy unexplained card" },
    { mode: "direct-history", title: "built renderer keeps completed delivery turns in order and isolates late history" },
  ]) test(scenario.title, { skip: process.env.ANS_DIRECT_RENDERER_SMOKE !== "1" }, async () => {
    const electron = (await import("electron")).default as unknown as string;
    const profile = await mkdtemp(join(tmpdir(), "ans-direct-ui-"));
    try {
      const output = await promisify(execFile)(electron, [here, profile, scenario.mode], {
        cwd: repo,
        // The long delivery scenario crosses more native menu and drawer transitions.
        timeout: scenario.mode === "direct" ? 75_000 : 55_000,
        windowsHide: true,
      });
      assert.match(output.stdout, /Direct delivery renderer scenarios passed/);
      if (scenario.mode === "direct-delegation" || scenario.mode === "direct-handoff") console.log(output.stdout.trim());
    } catch (error) {
      const failure = error as { stderr?: string; stdout?: string };
      throw new Error([failure.stderr, failure.stdout].filter(Boolean).join("\n") || String(error), { cause: error });
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  });

  // The general test suite runs before the renderer build. Opt into this scenario with a built bundle.
  test("task drawer exercises activation and release cards through the built renderer and preload", {
    skip: process.env.ANS_DURABLE_RENDERER_SMOKE !== "1",
  }, async () => {
    const electron = (await import("electron")).default as unknown as string;
    const profile = await mkdtemp(join(tmpdir(), "ans-durable-ui-"));
    try {
      const output = await promisify(execFile)(electron, [here, profile], {
        cwd: repo,
        timeout: 45_000,
        windowsHide: true,
      });
      assert.match(output.stdout, /Durable workflow renderer scenarios passed/);
    } catch (error) {
      const failure = error as { stderr?: string; stdout?: string };
      throw new Error([failure.stderr, failure.stdout].filter(Boolean).join("\n") || String(error), { cause: error });
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  });
} else if (["direct", "direct-change", "direct-history", "direct-delegation", "direct-handoff"].includes(process.argv[3] ?? "")) {
  const { app, BrowserWindow, ipcMain } = await import("electron");
  app.setPath("userData", process.argv[2]!);
  const ok = <T>(value: T) => ({ ok: true as const, value });
  const midrun = process.argv[3] === "direct-change";
  const handoffRun = process.argv[3] === "direct-handoff";
  if (handoffRun) ipcMain.handle("mcp:workbench-read", () => ({ projects: [], selection: null }));
  const delegationRun = handoffRun || process.argv[3] === "direct-delegation";
  const historyRun = process.argv[3] === "direct-history";
  let view: DirectDeliveryView | null = null;
  let fixtureDeliveryId = midrun ? "delivery-change-ui" : "delivery-ui";
  let pickedRoot: string | null = root;
  let pickerOpened: (() => void) | undefined;
  let heldStatusRead: { began: () => void; result: Promise<DirectDeliveryView | null> } | undefined;
  let statusReadFailed = false;
  let legacyCalls = 0;
  const starts: { requirement: string; requestId: string; projectRoot: string; runtime: "claude" }[] = [];
  const sessionOpens: string[] = [];
  const decisions: Record<string, unknown>[] = [];
  const operatorResponses: unknown[] = [];
  const candidateDigest = "e".repeat(64);
  const inputs: { id: string; text: string }[] = [];
  const original = "  做一个本地 CSV 报表工具。\n按月份汇总销售数据，并保留原始文件。  ";
  const supplement = "没有交易记录的月份也要显示，金额记为 0。";
  const planJob = { id: "plan-task", kind: "planning", role: "规划", title: "整理需求和验收标准", status: "queued" } as const;
  const planningContract = { digest: "c".repeat(64), objectives: ["Preserve the original sales records."],
    workItems: [{ id: "monthly-report", roleId: "report-owner", dependsOn: [] }],
    acceptance: [{ id: "AC-1", behavior: "Summarize sales by month." }] } as const;
  const approvedPlanning = { jobId: planJob.id, status: "complete", correctionCount: 1, contract: planningContract } as const;
  const firstRequirement = ["First completed requirement", "```text", "Long code line ".repeat(14),
    ...Array.from({ length: 12 }, (_, index) => `Code line ${index + 1}`), "```"].join("\n");
  const firstCompleted: DirectDeliveryView = { id: "first-completed", requirement: firstRequirement, runtime: "claude",
    inputs: [{ id: "first-request", text: firstRequirement }, { id: "refinement-request", text: "Saved refinement" }],
    changeMessages: [{ id: "refinement-log", inputId: "refinement-request", kind: "input", text: "Saved refinement" }],
    canStart: true, planning: approvedPlanning,
    jobs: [planJob, ...Array.from({ length: 5 }, (_, index) => ({ id: `first-work-${index}`, kind: "worker" as const,
      title: `Historic work order ${index}`, role: "report-owner", status: "done" as const, result: `Saved worker report ${index}` }))],
    verification: { candidate: candidateDigest, summary: "Saved verification report", rows: [] },
    receipt: { digest: candidateDigest, summary: "Saved completion receipt" } };
  const earlierCompleted: DirectDeliveryView = { id: "earlier-completed", requirement: "An earlier requirement", runtime: "claude",
    canStart: true, jobs: [], receipt: { digest: digest, summary: "Earlier receipt" } };
  const codexCompleted: DirectDeliveryView = { ...earlierCompleted, id: "codex-completed", runtime: "codex", requirement: "Codex history only" };
  let historyFailure = false;
  let historyReplaced = false;
  let heldHistory: { began: () => void; result: Promise<DirectDeliveryHistoryResult> } | undefined;
  const historyRequests: { projectRoot: string; runtime: string; beforeId?: number }[] = [];
  const contractApproval = { id: "contract-ui", jobId: planJob.id, kind: "contract", summary: "Approve the current contract", details: "Worker may write src/report.ts",
    options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise", requiresDetail: true }] } as const;
  if (midrun) {
    inputs.push({ id: "original-approved-input", text: original });
    view = { id: fixtureDeliveryId, requirement: original, runtime: "claude", inputs, changeMessages: [],
      planning: approvedPlanning, rolesActivity: { planning: true, execution: true, verification: false },
      jobs: [{ ...planJob, status: "done" }, { id: "original-report-worker", kind: "worker", role: "report-owner",
        title: "实现原 CSV 工单", status: "active" }], activeWorkers: [{ id: "original-report-worker", role: "report-owner" }] };
  }
  if (historyRun) view = firstCompleted;
  ipcMain.handle("app:pick-project", () => {
    pickerOpened?.();
    return pickedRoot;
  });
  ipcMain.handle("app:list-project", (_, { projectRoot }) => ({
    projectRoot, primaryRoleId: "chief", hasRoles: true, governanceModel: "trio",
    roles: [
      { roleId: "chief", displayName: "规划", builtIn: true, governanceFunction: "chief" },
      { roleId: "convener", displayName: "执行", builtIn: true, governanceFunction: "schedule" },
      { roleId: "verifier", displayName: "验收", builtIn: true, governanceFunction: "verification" },
      ...(projectRoot === root ? [{ roleId: "report-owner", displayName: "Report owner", builtIn: false }] : []),
    ],
  }));
  ipcMain.handle("preferences:get", () => ({ version: 1, locale: "en-US", supported: ["zh-CN", "en-US"] }));
  ipcMain.handle("session:open", (_, { projectRoot, runtime, roleId }) => {
    sessionOpens.push(roleId);
    return { ok: true, projectRoot, runtime };
  });
  ipcMain.handle("session:history-get", (_, request) => ({ ...request, rows: [] }));
  ipcMain.handle("runtime-config:get", (_, { runtime }) => ({ runtime, fields: [], missingKeys: [], revision: 0, application: "current" }));
  ipcMain.handle("shell:judge-get", () => ({ version: 1, ok: true, enabled: false, available: true, revision: 0, paused: false }));
  ipcMain.handle("decision:judge-get", () => ({ version: 1, ok: true, enabled: delegationRun, available: true, revision: 0 }));
  ipcMain.handle("tasks:list", () => ({ tasks: [] }));
  ipcMain.handle("session:operator-response", (_, input) => {
    operatorResponses.push(input);
    return { ok: true };
  });
  ipcMain.handle("roles:activity-log", () => ({ ok: true, text: "" }));
  for (const channel of ["app:recovery-state", "app:recovery-ready", "app:renderer-diagnostic", "window:is-maximized",
    "session:role-states", "session:live", "session:live-views", "network:get-state",
    "background-tasks:list"]) ipcMain.handle(channel, () => ({}));
  for (const channel of ["durable-workflow:list", "durable-workflow:start", "session:send"]) {
    ipcMain.handle(channel, () => { legacyCalls += 1; return ok(null); });
  }
  ipcMain.handle("ans:directDeliveryRead", async (_, request) => {
    if (statusReadFailed) return { ok: false, code: "read-failed", message: "Fixture read failed" };
    if (request.projectRoot === otherRoot) return ok(null);
    assert.equal(request.projectRoot, root);
    if (heldStatusRead) {
      const hold = heldStatusRead;
      hold.began();
      return ok(await hold.result);
    }
    return ok(!historyRun && !midrun && starts.length === 1 ? null : view);
  });
  ipcMain.handle("ans:directDeliveryHistory", async (_, request) => {
    historyRequests.push(request);
    if (request.projectRoot === otherRoot || historyReplaced || !historyRun) return ok({ deliveries: [] });
    assert.equal(request.projectRoot, root);
    if (request.runtime === "codex") return ok({ deliveries: [codexCompleted] });
    assert.equal(request.runtime, "claude");
    if (historyFailure) return { ok: false, code: "unavailable", message: "Fixture history unavailable" };
    if (request.beforeId !== undefined) {
      if (heldHistory) {
        const hold = heldHistory;
        hold.began();
        return hold.result;
      }
      assert.equal(request.beforeId, 2);
      return ok({ deliveries: [earlierCompleted, earlierCompleted] });
    }
    return ok({ deliveries: [firstCompleted], nextCursor: 2 });
  });
  ipcMain.handle("ans:directDeliveryStart", (_, request) => {
    assert.equal(request.projectRoot, root);
    starts.push(request);
    if (historyRun) {
      view = { id: "second-active", requirement: request.requirement, runtime: "claude", jobs: [planJob],
        inputs: [{ id: request.requestId, text: request.requirement }] };
      return ok(view);
    }
    if (midrun) {
      assert.ok(view);
      if (!view.changeMessages?.some((message) => message.id === request.requestId)) {
        view.changeMessages = [...(view.changeMessages ?? []), { id: request.requestId, kind: "input", text: request.requirement }];
        view.change = { id: request.requestId, status: "reviewing", publicationHeld: true };
      }
      return ok(view);
    }
    if (!inputs.some((input) => input.id === request.requestId)) inputs.push({ id: request.requestId, text: request.requirement });
    view ??= { id: fixtureDeliveryId, requirement: request.requirement, inputs, runtime: request.runtime, jobs: [planJob] };
    if (starts.length === 1) throw new Error("Response interrupted after recording");
    return ok(view);
  });
  ipcMain.handle("ans:directDeliveryDecide", (_, request) => {
    assert.equal(request.projectRoot, root);
    decisions.push(request);
    assert.ok(view?.approval);
    assert.equal(request.approvalId, view.approval.id);
    if (delegationRun && request.option === "retry-delegation") {
      assert.equal(view.approval.delegation?.reason, handoffRun ? "manual" : "write-failed");
      assert.equal(view.approval.delegation?.handoff, undefined);
      delete view.approval.delegation;
      return ok(view);
    }
    if (midrun) {
      assert.equal(view.approval.kind, "change");
      assert.ok(view.change);
      assert.ok(["keep-current", "approve-change"].includes(request.option));
      const approved = request.option === "approve-change";
      view.changeMessages = [...(view.changeMessages ?? []), { id: request.approvalId + ":decision", kind: "notice", text: approved
        ? "变更已批准，将继续使用原工单。" : "未接受变更，原方案继续执行。" }];
      if (approved) view.change = { ...view.change, status: "applying" };
      else delete view.change;
      delete view.approval;
      return ok(view);
    }
    if (request.approvalId === "contract-ui") {
      view.approval = { id: "format-repair-ui", jobId: planJob.id, kind: "issue", summary: "The contract format needs repair",
        options: [{ id: "repair-plan", label: "Repair the same contract" }, { id: "cancel", label: "End delivery" }] };
    } else if (request.approvalId === "issue-ui") {
      view.approval = { id: "delivery-ui-approval", kind: "delivery", summary: "Acceptance passed", details: "Candidate " + candidateDigest,
        options: [{ id: "approve", label: "Approve delivery" }] };
    } else {
      delete view.approval;
      view.receipt = { digest: candidateDigest, summary: "Written back and delivered", files: ["src/report.ts"] };
      view.jobs = [...view.jobs, { id: "publish", kind: "delivery", role: "执行", title: "写回并确认送达", status: "done", result: view.receipt.summary }];
    }
    return ok(view);
  });

  const run = async () => {
    await app.whenReady();
    const window = new BrowserWindow({ show: false,
      webPreferences: { preload: join(repo, "app/preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    const setMotion = (value: "no-preference" | "reduce") => window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
    const trackReceiptAnimations = `
      window.receiptAnimations = [];
      {
        const recorded = new WeakSet();
        new MutationObserver(() => {
          const row = document.querySelector('#planning-delivery-status [data-event-kind="request-received"]');
          for (const animation of row?.getAnimations() ?? []) {
            if (animation.animationName !== 'delivery-receipt-enter' || recorded.has(animation)) continue;
            recorded.add(animation);
            window.receiptAnimations.push({ id: row.dataset.eventId, duration: animation.effect.getTiming().duration });
          }
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-entering'] });
      }
    `;
    const js = async <T>(script: string): Promise<T> => {
      try {
        return await window.webContents.executeJavaScript(script);
      } catch (error) {
        throw new Error(`Renderer script failed: ${script}`, { cause: error });
      }
    };
    const waitFor = async (expression: string) => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        if (await js<boolean>(`Boolean(${expression})`)) return;
        await delay(35);
      }
      const state = await js(`({
        activeElement: document.activeElement?.id || document.activeElement?.tagName,
        drawerOpen: document.querySelector('#right-drawer')?.dataset.open,
        drawerView: document.querySelector('#right-drawer')?.dataset.drawerView,
        backgroundInert: document.querySelector('.col-left')?.inert,
        confirmationOpen: !!document.querySelector('[data-slot="alert-dialog-content"]'),
        notices: Object.fromEntries(['#chat-role', '#chat .chat-empty h2', '#chat .sys-loading',
          '#runtime-config-notice', '#context-state'].map(selector => [selector, document.querySelector(selector)?.textContent])),
      })`);
      assert.fail(`Renderer condition not met: ${expression}\n${JSON.stringify(state)}`);
    };
    const click = async (selector: string) => {
      const element = `document.querySelector(${JSON.stringify(selector)})`;
      await waitFor(`${element} && !${element}.disabled`);
      await js(`${element}.click()`);
    };
    const send = (requirement?: string) => js(`{
      const input = document.querySelector('#inp-message');
      ${requirement === undefined ? "" : `input.value = ${JSON.stringify(requirement)};`}
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }`);
    const activity = "document.querySelector('#chat #planning-delivery-status')";
    const outcome = (kind: string) => `document.querySelector('#chat [data-delivery-reply][data-kind="${kind}"]')`;
    const rail = `document.querySelector('aside[data-workspace-rail]')`;
    const menu = `document.querySelector('#workspace-menu[role="menu"]')`;
    const menuTrigger = `document.querySelector('#workspace-menu-trigger')`;
    const menuOpen = `${menuTrigger}?.getAttribute('aria-expanded') === 'true'`;
    const projectHome = `document.querySelector('#project-home')`;
    const pressBrowserKey = async (key: "Escape" | "Enter") => {
      const windowsVirtualKeyCode = key === "Escape" ? 27 : 13;
      for (const type of ["keyDown", "keyUp"]) {
        const text = key === "Enter" && type === "keyDown" ? "\r" : undefined;
        await window.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
          type, key, code: key, windowsVirtualKeyCode, text, unmodifiedText: text,
        });
      }
    };
    const openProjectMenu = async () => {
      if (!await js<boolean>(menuOpen)) await click("#workspace-menu-trigger");
      await waitFor(`${menuOpen} && ${menu}`);
    };
    const waitForMenuExit = async () => {
      await waitFor(`!(${menuOpen}) && !document.getElementById('workspace-menu')`);
      await js("new Promise(resolve => requestAnimationFrame(() => resolve()))");
    };
    const escapeMenu = async () => {
      await waitFor(`${menu}?.contains(document.activeElement)`);
      await pressBrowserKey("Escape");
      await waitFor(`!(${menuOpen}) && document.activeElement.id === 'workspace-menu-trigger'`);
    };
    const selectProjectMenuItem = async (selector: string) => {
      await openProjectMenu();
      await click(`#workspace-menu ${selector}`);
      await waitFor(`!(${menuOpen})`);
    };
    const checkProjectInMenu = async (expectedRoot: string) => {
      await openProjectMenu();
      await waitFor(`${projectHome}?.title === ${JSON.stringify(expectedRoot)}`);
    };
    const planningStatus = `${activity}?.querySelector('[data-current-status="planning-active"]')`;
    const planningReply = `document.querySelector('#chat [data-planning-reply]')`;
    const planningContractDetails = `${planningReply}?.querySelector('details[data-planning-contract]')`;
    const phaseBadge = `document.querySelector('.chat-head [data-current-delivery-phase]')`;
    const spinner = (owner: string) => `${owner}?.querySelector('[data-spin-motion]')`;
    const rotation = (owner: string) => `getComputedStyle(${spinner(owner)}.querySelector('.status-spinner-motion')).transform`;
    const assertRotating = async (owner: string) => {
      await waitFor(`${spinner(owner)}?.dataset.reducedMotion === 'false' && ${rotation(owner)} !== 'none'`);
      const firstTransform = await js<string>(rotation(owner));
      await waitFor(`${rotation(owner)} !== ${JSON.stringify(firstTransform)}`);
    };
    const workspacePanel = `document.querySelector('#right-drawer[data-open="true"][data-drawer-view^="delivery-"] #right-body')`;
    const executionWorkspace = `${workspacePanel}?.querySelector('[data-role-workspace="execution"]')`;
    const verificationWorkspace = `${workspacePanel}?.querySelector('[data-role-workspace="verification"]')`;
    const workerCount = `${executionWorkspace}?.querySelector('[data-execution-workers]')`;
    const drawerClosed = `document.querySelector('#right-drawer')?.dataset.open === 'false'`;
    const projectDirectory = `document.querySelector('.chat-head [data-project-directory]')`;
    const planningSurface = `Boolean(${projectDirectory}) && Boolean(document.querySelector('.chat-head #planning-execution'))
      && !document.querySelector('#chat-role, #chat-role-sub, #tab-card')`;
    const checkProjectDirectory = (path: string) => waitFor(`${projectDirectory}?.textContent === ${JSON.stringify(path)}
      && ${projectDirectory}.title === ${JSON.stringify(path)}`);
    const workspaceSelector = (role: "execution" | "verification") => `#planning-${role}`;
    const openWorkspace = async (role: "execution" | "verification") => {
      const selector = workspaceSelector(role);
      const button = `document.querySelector('${selector}')`;
      if (await js(`${button}?.getAttribute('aria-expanded')`) !== "true") {
        if (!await js<boolean>(drawerClosed)) await closeWorkspace();
        await click(selector);
      }
      await waitFor(`${button}?.getAttribute('aria-expanded') === 'true' && ${workspacePanel} && ${planningSurface}`);
    };
    const checkDrawerClosedFocus = async (invokerId: string) => {
      await waitFor(`${drawerClosed} && document.querySelector('#right-drawer').getClientRects().length === 0`);
      await js("new Promise(resolve => requestAnimationFrame(() => resolve()))");
      const focus = await js<{ active: string; triggerExists: boolean; triggerInert: boolean; triggerDisabled: boolean }>(`(() => {
        const trigger = document.getElementById(${JSON.stringify(invokerId)});
        return { active: document.activeElement.id || document.activeElement.tagName, triggerExists: !!trigger,
          triggerInert: !!trigger?.closest('[inert]'), triggerDisabled: !!trigger?.disabled };
      })()`);
      assert.equal(focus.active, invokerId, `Closing the drawer keeps focus on the expected control after it exits: ${JSON.stringify(focus)}`);
    };
    const closeWorkspace = async (invokerId?: string) => {
      await click('#drawer-close');
      if (invokerId) await checkDrawerClosedFocus(invokerId);
      else await waitFor(drawerClosed);
    };
    const drawerHasFocus = `document.querySelector('#right-drawer[data-open="true"]')?.contains(document.activeElement)`;
    const escapeDrawerAndCheckFocus = async (invokerId: string) => {
      await waitFor(drawerHasFocus);
      await pressBrowserKey("Escape");
      await checkDrawerClosedFocus(invokerId);
    };
    const visualDir = process.env.ANS_DIRECT_WORKER_VISUAL_DIR;
    if (visualDir) await mkdir(visualDir, { recursive: true });
    const capture = async (name: string) => {
      if (!visualDir) return;
      await delay(275);
      await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      const screenshot = await window.webContents.capturePage();
      await writeFile(join(visualDir, `${name}.png`), screenshot.toPNG());
    };
    const waitForActivity = (kind: string, text: string, open?: boolean) => {
      const event = `${activity}?.querySelector('[data-event-kind="${kind}"]')`;
      return waitFor(`${event}?.textContent.includes(${JSON.stringify(text)})
        && ${open === undefined ? "true" : `${event}.querySelector('button')?.getAttribute('aria-expanded') === '${open}'`}`);
    };
    const rendererFile = join(repo, "app/renderer/dist/index.html");
    await window.loadFile(rendererFile);
    await js(`localStorage.setItem('ans.sidebar.width', '311'); localStorage.setItem('ans.sidebar.collapsed', '1')`);
    await window.loadFile(rendererFile);
    window.webContents.debugger.attach("1.3");
    await setMotion("no-preference");
    await js(trackReceiptAnimations);
    assert.equal(await js(`Boolean(${activity})`), false, "The activity column is absent before a project is imported");
    if (delegationRun) {
      window.setContentSize(660, 760);
      const privateFields = { rawReply: "DR2_PRIVATE_REPLY", sharedContract: "DR2_PRIVATE_CONTRACT" };
      const sensitive = /DR2_PRIVATE_/;
      let leak = false;
      window.webContents.on("console-message", ({ message }) => { leak ||= sensitive.test(message); });
      const snapshot: DirectDeliveryView = { id: fixtureDeliveryId, requirement: "修正标签", runtime: "claude", jobs: [] };
      view = snapshot;
      const notice = `${activity}?.querySelector('.delegation-notice')`;
      const options = [{ id: "approve", label: "批准交付" }, { id: "revise", label: "退回修改", requiresDetail: true }];
      const changeOptions = [{ id: "keep-current", label: "保留原方案" }, { id: "approve-change", label: "接受变更" }];
      const handoff = { reason: "交付范围包含新增的导出功能。", evidence: "原有六项验收均已通过，缺少导出结果的比对记录。",
        authority: "新增功能超出原先确认的范围，需要你确认是否一并交付。" };
      const checkNotice = async (expected: string, retryable: boolean) => {
        await waitFor(`${notice}?.textContent.includes(${JSON.stringify(expected)})`);
        assert.equal(await js("document.querySelectorAll('#chat .delegation-notice').length"), 1);
        assert.equal(await js(`${activity}.querySelectorAll('button').length`), 1);
        assert.equal(await js(`${activity}.querySelector('input, textarea, form')`), null);
        const text = await js<string>(`${notice}.innerText`);
        assert.equal(text.includes("重试"), retryable);
        assert.deepEqual(await js(`Array.from(${notice}.querySelectorAll('li span'), e => e.textContent)`),
          snapshot.approval!.options.map((item) => item.label));
        assert.doesNotMatch(await js<string>("document.querySelector('#chat').textContent"), sensitive);
        if (!snapshot.approval!.delegation?.handoff) console.log(snapshot.approval!.id, text);
      };
      const openFixture = async () => {
        await openProjectInCurrentWindow(click, js);
        await waitFor("document.querySelector('#judge-decision-toggle')?.checked");
        if (await js("document.querySelector('#shell-judge-warning')?.hidden === false")) {
          await click("#shell-judge-warning-close");
          await waitFor("document.querySelector('#shell-judge-warning').hidden");
        }
        window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
      };
      await openFixture();
      const card = { id: "pending-delivery", kind: "delivery", summary: "验收已通过", options } as const;
      snapshot.approval = card;
      await waitForActivity("delivery-approval", "待确认送达");
      assert.equal(await js(notice), null);
      const checkVisible = async (selector: string) => {
        assert.equal(await js(`(() => {
          const node = document.querySelector('${selector}');
          const rect = node.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return node.contains(hit) && rect.left >= 0 && rect.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1;
        })()`), true, selector);
      };
      const retry = "document.querySelector('.direct-delivery-approval .delegation-notice button')";
      if (handoffRun) {
        const form = "document.querySelector('.direct-delivery-approval')";
        const openCard = async () => {
          await click("#planning-delivery-status button");
          await waitFor(`${form}?.querySelector('.delegation-notice')`);
          assert.deepEqual(await js("Array.from(document.querySelectorAll('.direct-delivery-option'), e => e.textContent)"),
            options.map((item) => item.label));
          assert.doesNotMatch(await js<string>(`${form}.textContent`), sensitive);
        };
        const checkExplanation = async (selector: string, values: typeof handoff) => {
          const list = `document.querySelector('${selector} .delegation-handoff')`;
          await waitFor(`${list}?.querySelectorAll('dd').length === 3`);
          assert.deepEqual(await js(`Array.from(${list}.querySelectorAll('dt'), e => e.textContent)`),
            ["转交原因", "证据情况", "为何需要你决定"]);
          assert.deepEqual(await js(`Array.from(${list}.querySelectorAll('dd'), e => e.textContent)`),
            [values.reason, values.evidence, values.authority]);
          await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
          await checkVisible(selector + " .delegation-handoff");
        };
        for (const [field, expected] of [["handoff", "转交说明不完整"], ["handoff.reason", "未写清具体原因"],
          ["handoff.evidence", "缺少哪项证据"], ["handoff.authority", "为何不能自行决定"]] as const) {
          snapshot.approval = { ...card, delegation: { ...privateFields, reason: "invalid-format", field } };
          await checkNotice(expected, true);
          assert.equal(await js(`${notice}.querySelector('dl')`), null);
        }
        await capture("studio-dh2-incomplete");
        const complete = { reason: "发布版本涉及旧版数据迁移。", evidence: "证据已齐，六项验收全部通过。",
          authority: "迁移授权仅覆盖测试环境，生产迁移须由你确认。" };
        for (const [name, values] of [["missing", handoff], ["complete", complete]] as const) {
          snapshot.approval = { ...card, delegation: { ...privateFields, reason: "manual", handoff: values } };
          if (name === "complete") {
            await checkNotice(values.evidence, false);
            await checkExplanation("#planning-delivery-status", values);
            window.webContents.send("preferences:locale-changed", { locale: "en-US" });
            await waitFor(`${notice}?.innerText.includes("Why you need to decide")`);
            assert.equal(await js(`${notice}.innerText.includes("Ask Planning")`), false);
            await window.loadFile(rendererFile);
            await openFixture();
          }
          await checkNotice(values.evidence, false);
          await checkExplanation("#planning-delivery-status", values);
          await capture("studio-dh2-" + name + "-chat");
          await openCard();
          await checkExplanation(".direct-delivery-approval", values);
          assert.equal(await js(retry), null);
          await capture("studio-dh2-" + name + "-task");
          await closeWorkspace();
          await waitFor("document.querySelector('#right-drawer').getClientRects().length === 0");
          console.log(card.id, name, "three matching fields in chat and task, no retry");
        }
        snapshot.approval = { ...card, delegation: { reason: "not-allowed" } };
        await checkNotice("超出了代决策权限", false);
        await openCard();
        assert.equal(await js(retry), null);
        await closeWorkspace();
        snapshot.approval = { ...card, delegation: { reason: "manual" } };
        await checkNotice("没有记录转交说明", false);
        await window.loadFile(rendererFile);
        await openFixture();
        await checkNotice("没有记录转交说明", false);
        assert.equal(await js(`${notice}.querySelector('dl')`), null);
        await capture("studio-dh2-legacy-chat");
        await openCard();
        await waitFor(`${retry}?.innerText === '请规划重新判断'`);
        assert.equal(await js(`${form}.querySelector('dl')`), null);
        await checkVisible(".direct-delivery-approval .delegation-notice button");
        await capture("studio-dh2-legacy-task");
        window.webContents.send("decision:judge-state", { version: 1, ok: true, enabled: false, available: true, revision: 1 });
        await waitFor(`!${retry} && !${notice}.textContent.includes('重新判断')`);
        window.webContents.send("decision:judge-state", { version: 1, ok: true, enabled: true, available: true, revision: 2 });
        await waitFor(`${retry}?.innerText === '请规划重新判断'`);
        assert.equal(decisions.length, 0);
        await js(`{ const button = ${retry}; button.click(); button.click(); }`);
        await waitFor(`!${notice} && !${retry} && ${form}`);
        assert.deepEqual(decisions, [{ projectRoot: root, deliveryId: fixtureDeliveryId, approvalId: card.id, option: "retry-delegation" }]);
        assert.equal(leak, false);
        console.log(card.id, "legacy reload and toggle: no automatic action, double click: one retry-delegation, original card retained, no private markers in chat, task or console");
        window.destroy();
        console.log("Direct delivery renderer scenarios passed");
        return;
      }
      for (const [field, expected] of [["json", "有效的 JSON"], ["shape", "单个对象"], ["id", "须为非空文本"], ["detail", "1 到 6000 个字符"]] as const) {
        snapshot.approval = { ...card, delegation: { ...privateFields, reason: "invalid-format", field } };
        await checkNotice(expected, true);
        assert.match(await js<string>(`${notice}.textContent`), /需填写说明/);
      }
      await checkVisible("#planning-delivery-status button");
      await checkVisible("#planning-delivery-status .delegation-notice");
      await capture("studio-dr2-format");
      window.webContents.send("preferences:locale-changed", { locale: "en-US" });
      await waitFor(`${notice}?.innerText.includes("explanation (detail)") && ${notice}.innerText.includes("Ask Planning to retry")`);
      window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
      for (const [reason, expected, retryable] of [
        ["manual", "交给你", false], ["not-allowed", "超出了代决策权限", false],
        ["model-error", "调用模型失败", true], ["write-failed", "未能保存", true],
      ] as const) {
        snapshot.approval = { ...card, delegation: { ...privateFields, reason, ...(reason === "manual" ? { handoff } : {}) } };
        await checkNotice(expected, retryable);
      }
      statusReadFailed = true;
      await waitFor(`${activity}?.querySelector('[data-current-status="stale"]') && !${notice}`);
      snapshot.change = { id: "change-input", status: "reviewing", publicationHeld: true };
      snapshot.approval = { id: "retry-change", kind: "change", summary: "补充需求处理遇到问题",
        options: [{ id: "retry-change", label: "重试补充需求处理" }, changeOptions[0]],
        delegation: { ...privateFields, reason: "model-error" } };
      statusReadFailed = false;
      await checkNotice("调用模型失败", true);
      assert.equal(await js(`${activity}.querySelector(".planning-live-label")?.textContent`), "当前工单需要决策。");
      snapshot.change = { id: "change-input", status: "awaiting-approval", publicationHeld: true };
      snapshot.approval = { id: "pending-change", kind: "change", summary: "修改标签", options: changeOptions,
        delegation: { ...privateFields, reason: "manual", handoff } };
      await checkNotice("交给你", false);
      await checkVisible("#planning-delivery-status button");
      await capture("studio-dr2-change");
      await click("#planning-delivery-status button");
      await waitFor("document.querySelector('.direct-delivery-approval input[value=keep-current]')");
      assert.deepEqual(await js("Array.from(document.querySelectorAll('.direct-delivery-option'), e => e.textContent)"),
        changeOptions.map((item) => item.label));
      assert.equal(decisions.length, 0);
      assert.equal(await js(retry), null);
      await closeWorkspace();
      delete snapshot.change;
      snapshot.approval = { ...card, delegation: { ...privateFields, reason: "write-failed" } };
      await checkNotice("未能保存", true);
      await click("#planning-delivery-status button");
      await waitFor("document.querySelector('.direct-delivery-approval input[value=approve]')");
      assert.deepEqual(await js("Array.from(document.querySelectorAll('.direct-delivery-option'), e => e.textContent)"),
        options.map((item) => item.label));
      assert.equal(decisions.length, 0);
      await waitFor(`${retry}?.textContent === '让规划重试'`);
      await checkVisible(".direct-delivery-approval .delegation-notice button");
      await capture("studio-dr2-task");
      window.webContents.send("decision:judge-state", { version: 1, ok: true, enabled: false, available: true, revision: 1 });
      await waitFor(`!${retry} && !${notice}.innerText.includes("重试")`);
      window.webContents.send("decision:judge-state", { version: 1, ok: true, enabled: true, available: true, revision: 2 });
      statusReadFailed = true;
      await waitFor(`document.querySelector('.direct-delivery-approval fieldset')?.disabled && ${retry}?.disabled`);
      statusReadFailed = false;
      await waitFor(`document.querySelector('.direct-delivery-approval fieldset')?.disabled === false && ${retry}?.disabled === false`);
      await click(".direct-delivery-approval input[value=revise]");
      await js(`{ const button = ${retry}; button.click(); button.click(); }`);
      await waitFor(`!${retry} && !${notice}`);
      assert.deepEqual(decisions, [{ projectRoot: root, deliveryId: fixtureDeliveryId, approvalId: card.id, option: "retry-delegation" }]);
      assert.equal(await js("document.querySelector('.direct-delivery-approval input[value=revise]').checked"), true);
      await click(".direct-delivery-approval input[value=approve]");
      await js("{ const submit = document.querySelector('.direct-delivery-approval button[type=submit]'); submit.click(); submit.click(); }");
      await waitFor(`${activity}?.querySelector('[data-current-status="delivered"]') && !${notice} && !document.querySelector('.direct-delivery-approval')`);
      assert.deepEqual(decisions.map(({ deliveryId, approvalId, option }) => ({ deliveryId, approvalId, option })),
        [{ deliveryId: fixtureDeliveryId, approvalId: card.id, option: "retry-delegation" },
          { deliveryId: fixtureDeliveryId, approvalId: card.id, option: "approve" }]);
      assert.equal(leak, false, "Sensitive replies and contracts must stay out of renderer logs");
      console.log("Task card", card.id, "retried once, submitted once, stale and settled notices absent, no private markers in chat or console");
      window.destroy();
      console.log("Direct delivery renderer scenarios passed");
      return;
    }
    if (historyRun) {
      const first = `document.querySelector('[data-delivery-turn="first-completed"]')`;
      const second = `document.querySelector('[data-delivery-turn="second-active"]')`;
      const pageControl = ".planning-delivery-history-control button";
      const hasEarlier = `document.querySelector('[data-delivery-turn="earlier-completed"]')`;
      const bottomGap = `(() => { const chat = document.querySelector('#chat'); return chat.scrollHeight - chat.clientHeight - chat.scrollTop; })()`;
      const scrollTop = `document.querySelector('#chat').scrollTop`;
      const wheelAt = async (target: string, deltaY: number) => {
        const point = await js<{ x: number; y: number; hit: boolean }>(`(() => {
          const element = ${target};
          const rect = element.getBoundingClientRect();
          const chat = document.querySelector('#chat').getBoundingClientRect();
          const top = Math.max(rect.top, chat.top);
          const bottom = Math.min(rect.bottom, chat.bottom);
          const x = Math.round((rect.left + rect.right) / 2);
          const y = Math.round((top + bottom) / 2);
          return { x, y, hit: bottom > top && element.contains(document.elementFromPoint(x, y)) };
        })()`);
        assert.ok(point.hit, `Wheel target must be visible: ${target}`);
        await window.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mouseWheel", x: point.x, y: point.y, deltaX: 0, deltaY,
        });
      };
      const scrollKey = async (key: "PageUp" | "End") => {
        // CDP acknowledges a key before the browser finishes its native scroll animation.
        await js(`{
          const chat = document.querySelector('#chat');
          const start = chat.scrollTop;
          const pageUp = ${key === "PageUp"};
          window.directHistoryKeyboardScroll = null;
          const onScrollEnd = () => {
            const top = chat.scrollTop;
            const gap = chat.scrollHeight - chat.clientHeight - top;
            if (pageUp ? start - top <= 24 : gap > 2) return;
            window.directHistoryKeyboardScroll = top;
            chat.removeEventListener('scrollend', onScrollEnd);
          };
          chat.addEventListener('scrollend', onScrollEnd);
        }`);
        const windowsVirtualKeyCode = key === "PageUp" ? 33 : 35;
        for (const type of ["keyDown", "keyUp"]) {
          await window.webContents.debugger.sendCommand("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
        }
        await waitFor("window.directHistoryKeyboardScroll !== null");
        return js<number>("window.directHistoryKeyboardScroll");
      };
      const loadProject = async (path: string) => {
        pickedRoot = path;
        await openProjectInCurrentWindow(click, js);
        await checkProjectDirectory(path);
      };
      const watchReceiptAndHistory = async () => {
        await waitFor(`${first}?.hasAttribute('data-historical-delivery') && ${second} && !${second}.hasAttribute('data-historical-delivery')`);
        assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-delivery-turn]'), node => node.dataset.deliveryTurn)`),
          ["first-completed", "second-active"]);
        assert.deepEqual(await js(`Array.from(${first}.querySelectorAll('[data-delivery-input], [data-planning-reply], [data-delivery-reply]'),
          node => node.dataset.deliveryInput ? 'request' : node.dataset.planningReply ? 'planning' : node.dataset.kind)`),
          ["request", "planning", "worker", "worker", "worker", "worker", "worker", "verification", "delivery"]);
        assert.equal(await js(`${first}.querySelectorAll('[data-change-message="refinement-log"]').length`), 1);
        assert.equal(await js(`${first}.querySelectorAll('.msg-user').length`), 2);
        assert.equal(await js(`${first}.querySelector('[data-current-status], button[type="submit"]')`), null);
        assert.equal(await js(`${second}.querySelectorAll('.msg-user').length`), 1);
        assert.equal(await js(`document.querySelectorAll('#chat .msg-user').length`), 3);
      };

      await loadProject(root);
      await waitFor(`${first} && document.querySelector(${JSON.stringify(pageControl)})?.textContent === 'Load earlier records'`);
      assert.equal(await js(`document.querySelectorAll('[data-delivery-turn="first-completed"]').length`), 1,
        "The completed latest round is rendered only once even when returned by both reads");
      await click('[data-delivery-turn="first-completed"] [data-planning-contract] > summary');
      historyFailure = true;
      await send("Second request starts after delivery.");
      await watchReceiptAndHistory();
      const secondRequest = starts.at(-1)!;
      window.webContents.send("session:events", [{ projectRoot: root, runtime: "claude", roleId: "chief",
        clientMessageId: secondRequest.requestId, event: { kind: "message", turnId: "new-client-turn",
          detail: { source: "prompt-input", text: secondRequest.requirement } } }]);
      await delay(100);
      assert.equal(await js("document.querySelectorAll('#chat .msg-user').length"), 3,
        "An event with the direct request id does not render a second customer bubble");
      assert.equal(await js(`${first}.querySelector('[data-planning-contract]').open`), true);
      await waitFor("window.receiptAnimations.length === 1");
      assert.deepEqual(await js("window.receiptAnimations"), [{ id: "second-active:received", duration: 210 }]);
      await waitFor(`document.querySelector(${JSON.stringify(pageControl)})?.textContent === 'Retry reading'`);
      historyFailure = false;
      await click(pageControl);
      await waitFor(`document.querySelector(${JSON.stringify(pageControl)})?.textContent === 'Load earlier records'`);
      const secondDetails = `${second}.querySelector('[data-planning-contract]')`;
      assert.ok(view);
      view.planning = { ...approvedPlanning, contract: { ...planningContract,
        objectives: Array.from({ length: 24 }, (_, index) => `Expanded contract line ${index + 1}`) } };
      await waitFor(`${secondDetails}`);
      const chatTarget = `document.querySelector('#chat')`;
      await wheelAt(chatTarget, 1800);
      await waitFor(`${bottomGap} <= 2`);
      await click('[data-delivery-turn="second-active"] [data-planning-contract] > summary');
      await waitFor(`${secondDetails}.open && ${secondDetails}.offsetHeight > 300 && ${bottomGap} <= 2`);
      const expandedGap = await js<number>(bottomGap);
      await wheelAt(secondDetails, 1600);
      await waitFor(`${bottomGap} <= 2`);
      await wheelAt(secondDetails, -12);
      await waitFor(`${bottomGap} >= 8 && ${bottomGap} <= 20`);
      await delay(80);
      const readingTop = await js<number>(scrollTop);
      view.jobs = [...view.jobs, { id: "new-worker", kind: "worker", title: "New worker delivered", role: "report-owner",
        status: "done", result: "New receipt during reading" }];
      await waitFor(`${second}.textContent.includes('New receipt during reading')`);
      await delay(125);
      const afterUpdateGap = await js<number>(bottomGap);
      const afterUpdateTop = await js<number>(scrollTop);
      console.log(`Planning scroll probe: expanded gap ${expandedGap}; reading ${readingTop} → ${afterUpdateTop}; gap after update ${afterUpdateGap}`);
      assert.ok(expandedGap <= 2, `Opening the current contract during follow keeps the bottom gap within 2px; was ${expandedGap}`);
      assert.ok(Math.abs(afterUpdateTop - readingTop) <= 2, `An upward wheel gesture keeps the reading position, got ${readingTop} → ${afterUpdateTop}`);
      await wheelAt(chatTarget, 1600);
      await waitFor(`${bottomGap} <= 2`);
      const chatHeight = `${chatTarget}.clientHeight`;
      const beforeInput = await js<number>(chatHeight);
      await js(`{
        const input = document.querySelector('#inp-message');
        input.value = ${JSON.stringify("Draft line\n".repeat(14))};
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }`);
      await waitFor(`${chatHeight} < ${beforeInput - 20} && ${bottomGap} <= 2`);
      console.log(`Composer resize probe: height ${beforeInput} → ${await js<number>(chatHeight)}; gap ${await js<number>(bottomGap)}`);
      await js(`{
        const input = document.querySelector('#inp-message');
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }`);
      await waitFor(`${chatHeight} >= ${beforeInput} && ${bottomGap} <= 2`);
      await js(`${secondDetails}.querySelector('summary').focus({ preventScroll: true })`);
      const keyReadingTop = await scrollKey("PageUp");
      view.jobs = [...view.jobs, { id: "keyboard-worker", kind: "worker", title: "Another worker delivered", role: "report-owner",
        status: "done", result: "New receipt after keyboard scrolling" }];
      await waitFor(`${second}.textContent.includes('New receipt after keyboard scrolling')`);
      const afterKeyUpdateTop = await js<number>(scrollTop);
      console.log(`Planning keyboard scroll probe: Page Up settled at ${keyReadingTop}; after update ${afterKeyUpdateTop}`);
      assert.ok(Math.abs(afterKeyUpdateTop - keyReadingTop) <= 2,
        `Page Up detaches scrolling from new content, got ${keyReadingTop} → ${afterKeyUpdateTop}`);
      await scrollKey("End");
      await waitFor(`${bottomGap} <= 2`);
      view.jobs = [...view.jobs, { id: "following-worker", kind: "worker", title: "Tail worker delivered", role: "report-owner",
        status: "done", result: "New receipt after returning to bottom" }];
      await waitFor(`${second}.textContent.includes('New receipt after returning to bottom') && ${bottomGap} <= 2`);
      await wheelAt(chatTarget, -4800);
      await waitFor(`${scrollTop} <= 2`);
      const historicalCode = `${first}.querySelector('.md-pre')`;
      await js(`${historicalCode}.scrollIntoView({ block: 'center', inline: 'nearest' })`);
      await wheelAt(historicalCode, 4800);
      await waitFor(`${bottomGap} <= 2`);
      await wheelAt(chatTarget, -4800);
      await waitFor(`${scrollTop} <= 2`);

      const pageBegan = Promise.withResolvers<void>();
      const pageReply = Promise.withResolvers<DirectDeliveryHistoryResult>();
      heldHistory = { began: pageBegan.resolve, result: pageReply.promise };
      await click(pageControl);
      await pageBegan.promise;
      await wheelAt(chatTarget, 140);
      await waitFor(`${scrollTop} >= 100 && ${bottomGap} > 2`);
      const firstOffset = await js<number>(`${first}.getBoundingClientRect().top`);
      pageReply.resolve(ok({ deliveries: [earlierCompleted, earlierCompleted] }));
      heldHistory = undefined;
      await waitFor(`${hasEarlier} && !document.querySelector(${JSON.stringify(pageControl)})`);
      assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-delivery-turn]'), node => node.dataset.deliveryTurn)`),
        ["earlier-completed", "first-completed", "second-active"]);
      assert.ok(Math.abs(await js<number>(`${first}.getBoundingClientRect().top`) - firstOffset) <= 2,
        "Adding an earlier page keeps the visible round anchored");
      assert.ok(historyRequests.some((request) => request.projectRoot === root && request.runtime === "claude" && request.beforeId === 2));

      await window.loadFile(rendererFile);
      await js(trackReceiptAnimations);
      await loadProject(root);
      await watchReceiptAndHistory();
      assert.equal(await js("window.receiptAnimations.length"), 0, "Reload does not animate old requests");
      const bottomPageBegan = Promise.withResolvers<void>();
      const bottomPageReply = Promise.withResolvers<DirectDeliveryHistoryResult>();
      heldHistory = { began: bottomPageBegan.resolve, result: bottomPageReply.promise };
      await wheelAt(chatTarget, -4800);
      await waitFor(`${scrollTop} <= 2`);
      await click(pageControl);
      await bottomPageBegan.promise;
      await wheelAt(chatTarget, 4800);
      await waitFor(`${bottomGap} <= 2`);
      bottomPageReply.resolve(ok({ deliveries: [earlierCompleted] }));
      heldHistory = undefined;
      await waitFor(`${hasEarlier} && ${bottomGap} <= 2`);
      await window.loadFile(rendererFile);
      await js(trackReceiptAnimations);
      await loadProject(root);
      await watchReceiptAndHistory();
      const waited = Promise.withResolvers<void>();
      const reply = Promise.withResolvers<DirectDeliveryHistoryResult>();
      heldHistory = { began: waited.resolve, result: reply.promise };
      await click(pageControl);
      await waited.promise;
      await click("#runtime-select");
      await click("#runtime-option-codex");
      await waitFor(`document.querySelector('[data-delivery-turn="codex-completed"]') && !${first} && !${second}`);
      reply.resolve(ok({ deliveries: [earlierCompleted] }));
      heldHistory = undefined;
      await delay(100);
      assert.equal(await js(`Boolean(${hasEarlier})`), false, "The previous runtime's delayed page is ignored");
      await click("#runtime-select");
      await click("#runtime-option-claude");
      await watchReceiptAndHistory();

      const savedActive = view;
      const firstRevision = "first-applied-input";
      const secondRevision = "second-applied-input";
      const currentReport = { candidate: candidateDigest, summary: "Second revision acceptance", rows: [], revisionInputId: secondRevision };
      const reports = [
        { candidate: candidateDigest, summary: "Original acceptance", rows: [] },
        { candidate: candidateDigest, summary: "First unassigned acceptance", rows: [], revisionInputId: null },
        { candidate: candidateDigest, summary: "First revision acceptance", rows: [], revisionInputId: firstRevision },
        { candidate: candidateDigest, summary: "Second unassigned acceptance", rows: [], revisionInputId: null },
        currentReport,
      ];
      const firstJob = firstCompleted.jobs.find((job) => job.kind === "worker")!;
      Object.assign(firstCompleted, {
        planning: { ...approvedPlanning, contract: { ...planningContract, digest } },
        chatInitialPlanning: approvedPlanning,
        inputs: [...firstCompleted.inputs!, { id: firstRevision, text: "First applied revision" }],
        changeMessages: [...firstCompleted.changeMessages!,
          { id: "refinement-answer", inputId: "refinement-request", kind: "answer", text: "Ordinary Planning answer" },
          { id: firstRevision, kind: "input", text: "First applied revision" },
          { id: secondRevision, kind: "input", text: "Second applied revision" },
          { id: "first-proposal", inputId: firstRevision, kind: "proposal", text: "First revision plan" },
          { id: "second-proposal", inputId: secondRevision, kind: "proposal", text: "Second revision plan" },
        ],
        jobs: [firstJob,
          { ...firstJob, id: "first-revision-worker", result: "First revision execution", revisionInputId: firstRevision },
          { ...firstJob, id: "second-revision-worker", result: "Second revision execution", revisionInputId: secondRevision },
          { ...firstJob, id: "unmatched-revision-worker", result: "Older unassigned execution", revisionInputId: null },
          { id: "second-revision-verification", kind: "verification", status: "done", role: "验收", title: "Second revision review",
            revisionInputId: secondRevision },
        ],
        chatVerification: reports,
        verification: currentReport,
        receiptRevisionInputId: secondRevision,
      } satisfies Partial<DirectDeliveryView>);
      const assertRevisionTimeline = async () => {
        const timeline = await js(`Array.from(${first}.querySelectorAll('[data-delivery-input], [data-planning-contract], [data-change-message], [data-delivery-reply]'),
          node => node.dataset.deliveryInput ?? node.dataset.planningContract ?? node.dataset.changeMessage
            ?? node.querySelector('.delivery-outcome-summary')?.textContent)`);
        assert.deepEqual(timeline, ["first-request", planningContract.digest, "Saved worker report 0", "Original acceptance",
          "refinement-log", "refinement-answer", firstRevision, secondRevision, "first-proposal",
          "First revision execution", "First revision acceptance", "second-proposal", "Second revision execution", "Second revision acceptance", "Saved completion receipt",
          "Older unassigned execution", "First unassigned acceptance", "Second unassigned acceptance"]);
        const reportIds = await js<string[]>(`Array.from(${first}.querySelectorAll('[data-delivery-reply][data-kind="verification"]'),
          node => node.dataset.deliveryReply)`);
        assert.equal(new Set(reportIds).size, 5);
        assert.equal(await js(`${first}.querySelector('[data-revision-input="${firstRevision}"]').children.length`), 2);
        assert.equal(await js(`${first}.querySelector('[data-revision-input="${secondRevision}"]').children.length`), 3);
      };
      view = firstCompleted;
      await waitFor(`${first}.querySelector('[data-revision-input="${secondRevision}"]') && !${first}.dataset.historicalDelivery`);
      await assertRevisionTimeline();
      firstCompleted.approval = { id: "second-revision-issue", kind: "issue", jobId: "second-revision-verification",
        summary: "Only the second revision needs more evidence", options: [{ id: "retry", label: "Retry" }] };
      await waitFor(`${first}.querySelector('[data-revision-input="${secondRevision}"]').textContent.includes('Only the second revision needs more evidence')`);
      assert.equal(await js(`Array.from(${first}.querySelectorAll('[data-delivery-reply]')).filter(node =>
        node.textContent.includes('Only the second revision needs more evidence')).length`), 1);
      delete firstCompleted.approval;
      const latestPlanning = firstCompleted.planning;
      firstCompleted.planning = { status: "drafting", correctionCount: 0 };
      await waitFor(`${first}.querySelector('[data-planning-stage="drafting"]')`);
      assert.deepEqual(await js(`Array.from(${first}.querySelectorAll('[data-planning-stage]'), node => node.dataset.planningStage)`),
        ["complete", "drafting"], "New work in Planning leaves the original contract in the timeline");
      firstCompleted.planning = latestPlanning;

      view = savedActive;
      await window.loadFile(rendererFile);
      await js(trackReceiptAnimations);
      await loadProject(root);
      await waitFor(`${first}?.dataset.historicalDelivery && ${first}.querySelector('[data-revision-input="${secondRevision}"]')`);
      await assertRevisionTimeline();
      assert.equal(await js(`${first}.querySelector('[data-current-status]')`), null);

      const samePathWait = Promise.withResolvers<void>();
      const samePathReply = Promise.withResolvers<DirectDeliveryHistoryResult>();
      heldHistory = { began: samePathWait.resolve, result: samePathReply.promise };
      await click(pageControl);
      await samePathWait.promise;
      historyReplaced = true;
      view = null;
      await loadProject(root);
      await waitFor(`!document.querySelector('[data-delivery-turn]') && document.querySelector('#chat .chat-empty')`);
      samePathReply.resolve(ok({ deliveries: [earlierCompleted] }));
      heldHistory = undefined;
      await loadProject(otherRoot);
      await waitFor(`!document.querySelector('[data-delivery-turn]') && document.querySelector('#chat .chat-empty')`);
      assert.equal(await js("window.receiptAnimations.length"), 0);
      window.destroy();
      console.log("Direct delivery renderer scenarios passed");
      return;
    }
    const directoryPlaceholder = "document.querySelector('.chat-head [data-project-directory-placeholder]')";
    const directoryHint = "document.querySelector('.chat-head [data-project-directory-hint]')";
    await waitFor(`${directoryPlaceholder}?.textContent === 'No working directory selected'
      && ${directoryHint}?.textContent === 'Click the folder icon on the left to choose a project directory.'`);
    assert.equal(await js(`!!document.querySelector('#tab-tasks:not([disabled]) svg.lucide-list-todo')`), true);
    assert.equal(await js(`document.querySelector(${JSON.stringify([
      ".chat-head #chat-role", ".chat-head #chat-role-sub", ".chat-head #context-state", ".chat-head #tab-card",
      ".chat-head [data-project-directory]", ".chat-head #planning-execution", ".chat-head #planning-verification",
    ].join(","))})`), null);
    assert.equal(await js(`Math.abs(${directoryPlaceholder}.getBoundingClientRect().left - ${rail}.getBoundingClientRect().right - 12) <= 1
      && Math.abs(${directoryHint}.getBoundingClientRect().left - ${directoryPlaceholder}.getBoundingClientRect().left) <= 1`), true);
    window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
    await waitFor(`${directoryPlaceholder}?.textContent === '未选择工作目录' && ${directoryHint}?.textContent === '点击左侧文件夹图标，选择项目目录'
      && document.querySelector('#chat .empty-sub')?.textContent === '导入后，即可在这里描述需求。'`);
    window.webContents.send("preferences:locale-changed", { locale: "en-US" });
    await waitFor(`${menuTrigger}?.getAttribute('aria-label') === 'Workspace' && Math.abs(${rail}.getBoundingClientRect().width - 56) < 1`);
    assert.equal(await js(`document.querySelector('#sidebar-collapse, #sidebar-expand, #sidebar-resizer')`), null);
    await waitFor(`${rail}.querySelector('#btn-import[aria-label="Import project"][title="Import project"]')
      && ${rail}.querySelector('#tab-pi[aria-label="Settings"]')`);
    assert.equal(await js(`${rail}.querySelector('#tab-pi').disabled`),
      !await js("typeof window.desktop.openSettings === 'function'"),
      "Without a project, global settings can still open");
    assert.equal(await js("document.querySelector('#tab-project-access')"), null);
    await openProjectMenu();
    assert.equal(await js(`${menu}.querySelector('#btn-import, #tab-pi')`), null);
    await escapeMenu();
    await openProjectInCurrentWindow(click, js);
    await waitFor(`${planningSurface} && !document.querySelector('#inp-message')?.disabled && typeof window.desktop.directDeliveryStart === 'function'`);
    await checkProjectDirectory(root);
    assert.equal(await js(`document.querySelector('[data-project-directory-placeholder], [data-project-directory-hint]')`), null);
    await checkProjectInMenu(root);
    assert.equal(await js(`${projectHome}.getAttribute('aria-current')`), "page");
    assert.equal(await js(`!!${menu}.querySelector('[data-role-id="report-owner"]') && !${menu}.querySelector('[data-role-id="chief"], [data-role-id="convener"], [data-role-id="verifier"]')`), true);
    await escapeMenu();
    assert.equal(await js(`(() => {
      const decision = document.querySelector('.chat-head .header-decision');
      const execution = decision.nextElementSibling;
      const verification = execution.nextElementSibling;
      const tasks = verification.nextElementSibling;
      return execution.id === 'planning-execution' && verification.id === 'planning-verification'
        && tasks.id === 'tab-tasks' && tasks.nextElementSibling.querySelector('#runtime-select')
        && tasks.textContent.trim() === 'Tasks' && tasks.getAttribute('aria-controls') === 'right-drawer'
        && tasks.querySelector('[aria-hidden="true"] > svg.lucide-list-todo')
        && !document.querySelector('.planning-workspace');
    })()`), true);
    assert.equal(await js(drawerClosed), true);
    assert.equal(await js(`document.querySelectorAll('#tab-work, #tab-decisions, #tab-tasks').length === 1
      && !!document.querySelector('#tab-tasks')`), true);
    await click('#tab-tasks');
    await waitFor(`document.querySelector('#tab-tasks')?.getAttribute('aria-expanded') === 'true'
      && document.querySelector('#right-drawer[data-drawer-view="tasks"][data-open="true"]')
      && document.activeElement.id === 'drawer-close'`);
    await closeWorkspace("tab-tasks");
    for (const role of ["execution", "verification"] as const) {
      assert.equal(await js(`!!document.querySelector('#planning-${role}[aria-expanded="false"] [data-delivery-avatar="${role}"]')`), true);
    }
    const draft = "Keep the currently typed draft.";
    await js(`{
      const input = document.querySelector('#inp-message');
      input.value = ${JSON.stringify(draft)};
      input.focus();
    }`);
    await openWorkspace("execution");
    assert.equal(await js(`${workspacePanel} !== null && document.querySelector('#inp-message').value === ${JSON.stringify(draft)}`), true);
    await closeWorkspace("planning-execution");
    await selectProjectMenuItem("#project-home");
    assert.equal(await js(`document.querySelector('#inp-message').value`), draft);
    await js("document.querySelector('#inp-message').value = ''");
    assert.deepEqual(sessionOpens, []);
    await selectProjectMenuItem('[data-role-id="report-owner"]');
    await waitFor(`!${activity} && !${workspacePanel} && !${projectDirectory} && !document.querySelector('#tab-card')
      && document.querySelector('#chat-role')?.textContent.includes('report-owner') && document.querySelector('#tab-tasks')`);
    await checkProjectInMenu(root);
    assert.equal(await js(`${projectHome}.hasAttribute('aria-current')`), false);
    await selectProjectMenuItem("#project-home");
    await waitFor(`${planningSurface} && ${drawerClosed}`);
    assert.deepEqual(sessionOpens, ["report-owner"], "Project navigation opens no session for Planning");
    if (midrun) {
      const snapshot = view;
      assert.ok(snapshot);
      const changeHistory = "document.querySelector('#chat section:has(> .planning-change-messages)')";
      const changeState = `${activity}?.querySelector('[data-change-status]')`;
      const drawer = "document.querySelector('#right-drawer')";
      const sendFollowUp = async (text: string) => {
        await send(text);
        await waitFor(`${changeState}?.dataset.changeStatus === 'reviewing' && ${changeHistory}.textContent.includes(${JSON.stringify(text)})`);
        assert.equal(starts.at(-1)?.requirement, text);
        assert.equal(snapshot.inputs?.length, 1, "A midrun message does not create a second original request");
        await waitFor(`${planningReply}?.dataset.planningStage === 'complete' && ${phaseBadge}?.dataset.currentDeliveryPhase === 'execution'
          && !${planningStatus}`);
        return starts.at(-1)!.requestId;
      };
      const propose = (approvalId: string, inputId: string) => {
        const summary = "只更新 CSV 汇总，保留已经批准的导出范围。";
        snapshot.change = { id: inputId, status: "awaiting-approval", summary, publicationHeld: true,
          affectedItemIds: ["report-summary"], retainedItemIds: ["export-csv"] };
        snapshot.changeMessages = [...(snapshot.changeMessages ?? []), { id: approvalId + ":proposal", kind: "proposal", approvalId, inputId, text: summary }];
        snapshot.activity = [...(snapshot.activity ?? []), { id: approvalId, kind: "issue" }];
        snapshot.approval = { id: approvalId, kind: "change", summary, options: [
          { id: "approve-change", label: "批准变更" }, { id: "keep-current", label: "继续原方案" },
        ] };
      };
      const decideChange = async (option: "approve-change" | "keep-current") => {
        await click("#planning-delivery-status [data-change-status] button");
        await waitFor(`${drawer}?.dataset.open === 'true' && ${drawer}.querySelector('.direct-delivery-approval')`);
        assert.equal(await js(`${drawer}.querySelectorAll('.direct-delivery-approval').length`), 1);
        if (option === "keep-current") {
          statusReadFailed = true;
          await waitFor(`${drawer}.querySelector('.direct-delivery-approval fieldset')?.disabled`);
          statusReadFailed = false;
          await waitFor(`${drawer}.querySelector('.direct-delivery-approval fieldset')?.disabled === false`);
        }
        await click(`.direct-delivery-approval input[value="${option}"]`);
        await click('.direct-delivery-approval button[type="submit"]');
        await waitFor(`!${drawer}.querySelector('.direct-delivery-approval')`);
        await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
        await waitFor(`${drawer}.dataset.open === 'false'`);
      };
      await waitForActivity("execution-active", "Execution · Working");
      const questionId = await sendFollowUp("导出时会修改原 CSV 文件吗？");
      await waitForActivity("execution-active", "Execution · Working");
      await assertRotating(changeState);
      snapshot.rolesActivity = { planning: false, execution: true, verification: false };
      await waitFor(`${changeState}?.dataset.changeStatus === 'reviewing' && !${spinner(changeState)}`);
      const textAnswer = "原文件保留。<mark>说明以普通文本展示。</mark>";
      snapshot.changeMessages = [...(snapshot.changeMessages ?? []), { id: "answer", kind: "answer", inputId: questionId, text: textAnswer }];
      delete snapshot.change;
      await waitFor(`${changeHistory}?.querySelector('[data-kind="answer"] .planning-change-text')?.textContent === ${JSON.stringify(textAnswer)} && !${changeState}`);
      assert.equal(await js(`!!${changeHistory}.querySelector('[data-kind="answer"] [data-delivery-avatar="planning"]')
        && ${changeHistory}.querySelector('[data-kind="answer"] .planning-change-author')?.textContent === 'Planning'
        && !${changeHistory}.querySelector('[data-kind="input"] [data-delivery-avatar]')`), true);
      assert.equal(await js(`${changeHistory}.querySelector('mark, button')`), null, "A direct answer creates no approval and renders as plain text");

      const unclear = await sendFollowUp("报表显示能调整一下吗？");
      snapshot.change = { id: unclear, status: "clarifying", publicationHeld: false };
      snapshot.changeMessages = [...(snapshot.changeMessages ?? []), { id: "clarification", kind: "clarification", inputId: unclear, text: "调整月份顺序，还是调整金额格式？" }];
      await waitFor(`${changeState}?.dataset.changeStatus === 'clarifying' && document.querySelector('#inp-message')?.placeholder.includes('Reply to Planning')`);
      assert.equal(await js(`${changeHistory}.querySelectorAll('[data-kind="clarification"]').length`), 1);
      assert.equal(await js(`${changeHistory}.querySelector('[data-publication-held], input, textarea, button')`), null);

      const clarified = await sendFollowUp("把月份按倒序排列，金额格式不变。");
      propose("change-declined", clarified);
      await waitFor(`${changeState}?.dataset.changeStatus === 'awaiting-approval' && ${changeState}.textContent.includes('delivery-change-ui')
        && ${changeState}.textContent.includes('report-summary') && ${changeState}.textContent.includes('export-csv')`);
      assert.equal(await js(`${activity}.querySelector('[data-event-id="change-declined"]')`), null);
      assert.equal(await js(`${changeState}.querySelectorAll('button').length`), 1);
      assert.equal(await js(`${changeHistory}.querySelector('button')`), null);
      assert.equal(await js(`${changeHistory}.querySelector('form')`), null);
      await openWorkspace("execution");
      await waitFor(`${executionWorkspace}?.querySelector('[data-publication-held]') && ${executionWorkspace}.querySelector('[data-work-order=original-report-worker]')`);
      await closeWorkspace();
      statusReadFailed = true;
      await waitFor(`!${changeState} && ${changeHistory}?.textContent.includes('调整月份顺序')`);
      statusReadFailed = false;
      await waitFor(`${changeState}?.querySelector('button')`);
      if (visualDir) {
        window.setContentSize(1160, 720);
        window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
        await waitFor(`${changeState}?.textContent.includes('变更方案待确认')`);
        await capture("midrun-change-planning-zh");
      }
      await decideChange("keep-current");
      await waitFor(`!${changeState}`);
      await waitForActivity("execution-active", "Working");
      assert.equal(await js(`${activity}.querySelector('[data-event-id="change-declined"]')`), null, "Historic change should not appear again as a generic pending issue");

      const nextChange = await sendFollowUp("允许把汇总列移到最后一列。");
      propose("change-approved", nextChange);
      await waitFor(`${changeState}?.dataset.changeStatus === 'awaiting-approval'`);
      await decideChange("approve-change");
      await waitFor(`${changeState}?.dataset.changeStatus === 'applying'`);
      delete snapshot.change;
      snapshot.changeMessages = [...(snapshot.changeMessages ?? []), { id: "continued", kind: "notice", text: "已从原工单继续。" }];
      await waitFor(`!${changeState}`);
      assert.equal(await js(`${changeHistory}.textContent.includes('已从原工单继续。')`), false, "Application notices stay out of the conversation");
      assert.equal(await js(`document.querySelector('#planning-delivery-activity')`), null);
      assert.deepEqual(decisions, [
        { projectRoot: root, deliveryId: snapshot.id, approvalId: "change-declined", option: "keep-current" },
        { projectRoot: root, deliveryId: snapshot.id, approvalId: "change-approved", option: "approve-change" },
      ]);
      assert.equal(await js("window.receiptAnimations.length"), 0);
      const opened = Promise.withResolvers<void>();
      pickerOpened = opened.resolve;
      pickedRoot = null;
      await openProjectInCurrentWindow(click, js);
      await opened.promise;
      pickerOpened = undefined;
      await checkProjectInMenu(root);
      assert.equal(await js(`${changeHistory}?.textContent.includes('把月份按倒序排列')`), true);
      await escapeMenu();

      pickedRoot = otherRoot;
      await openProjectInCurrentWindow(click, js);
      await waitFor(`!${changeHistory} && ${drawerClosed}`);
      await checkProjectDirectory(otherRoot);
      await checkProjectInMenu(otherRoot);
      assert.equal(await js(`!!${projectHome}["id"] && !${menu}.querySelector('[data-role-id]')`), true);
      await escapeMenu();
      window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
      await waitFor(`${menuTrigger}?.getAttribute('aria-label') === '工作空间'`);
      for (const [width, height] of [[1360, 860], [960, 620]] as const) {
        window.setContentSize(width, height);
        await waitFor(`innerWidth === ${width} && Math.abs(${rail}.getBoundingClientRect().width - 56) < 1`);
        const layout = await js(`(() => {
          const bounds = ${rail}.getBoundingClientRect();
          const origin = document.querySelector('#chat').getBoundingClientRect();
          const button = ${menuTrigger}.getBoundingClientRect();
          const folder = document.querySelector('#btn-import').getBoundingClientRect();
          const permissions = document.querySelector('#tab-project-access').getBoundingClientRect();
          const gear = document.querySelector('#tab-pi').getBoundingClientRect();
          return { children: ${rail}.children.length, icon: !!${rail}.querySelector('img[alt="ANS"]'),
            adjacent: Math.abs(bounds.right - origin.left) <= 1,
            buttonsVisible: [button, folder, permissions, gear].every((item) => item.width >= 32 && item.height >= 32
              && item.left >= bounds.left && item.right <= bounds.right),
            positions: button.bottom < folder.top && folder.bottom < permissions.top && permissions.bottom < gear.top && bounds.bottom - gear.bottom <= 14,
            inputVisible: document.querySelector('#inp-message').getBoundingClientRect().bottom <= innerHeight,
            legacyHandles: !!document.querySelector('#sidebar-resizer, #sidebar-collapse, #sidebar-expand') };
        })()`);
        assert.deepEqual(layout, { children: 5, icon: true, adjacent: true, buttonsVisible: true, positions: true,
          inputVisible: true, legacyHandles: false }, `At ${width}px import sits below Workspace and settings stays at the bottom`);
        assert.equal(await js(`(() => {
          const directory = ${projectDirectory};
          const style = getComputedStyle(directory);
          const actions = document.querySelector('#right-tabs').getBoundingClientRect();
          const header = directory.closest('.chat-head').getBoundingClientRect();
          return style.whiteSpace === 'nowrap' && style.overflowX === 'hidden' && style.textOverflow === 'ellipsis'
            && Math.abs(directory.getBoundingClientRect().left - ${rail}.getBoundingClientRect().right - 12) <= 1
            && actions.width > 0 && actions.right <= header.right + 1
            && (${width} !== 960 || directory.scrollWidth > directory.clientWidth);
        })()`), true, `At ${width}px the project path starts 12 pixels after the left rail`);
      }
      await checkProjectInMenu(otherRoot);
      assert.equal(await js(`${menu}.querySelector('#btn-import, #tab-pi')`), null);
      const focusSettings = async () => {
        await js("document.getElementById('tab-pi').focus({ preventScroll: true })");
        await waitFor("document.activeElement.id === 'tab-pi'");
      };
      const openPermissionsFromKeyboard = async () => {
        await js("document.getElementById('tab-project-access').focus({ preventScroll: true })");
        await waitFor("document.activeElement.id === 'tab-project-access'");
        await pressBrowserKey("Enter");
      };
      await waitFor(`${menu}?.contains(document.activeElement)`);
      // Keep the exiting popup mounted until focus has moved to Settings.
      await js(`(() => {
        const hold = ${menu}.animate([{ opacity: 1 }, { opacity: 0.99 }], 1000);
        hold.pause();
        window.workspaceExitHold = hold;
      })()`);
      await pressBrowserKey("Escape");
      await waitFor(`!(${menuOpen}) && ${menu}`);
      await focusSettings();
      await js("window.workspaceExitHold.cancel(); delete window.workspaceExitHold;");
      await waitForMenuExit();
      assert.equal(await js("document.activeElement.id"), "tab-pi", "An exiting workspace menu does not reclaim Settings focus");
      assert.equal(await js(`!!${rail}.querySelector('#btn-import[title="切换项目"][aria-label="切换项目"]')
        && !!${rail}.querySelector('#tab-pi[title="设置"][aria-label="设置"]')`), true);
      await openPermissionsFromKeyboard();
      await escapeDrawerAndCheckFocus("tab-project-access");
      for (const fault of ["blur-at-exit", "refuse-focus", "move-focus"] as const) {
        await openPermissionsFromKeyboard();
        await waitFor(drawerHasFocus);
        await js(`(() => {
          const settings = document.getElementById('tab-project-access');
          const drawer = document.getElementById('right-drawer');
          const focus = settings.focus;
          const fault = ${JSON.stringify(fault)};
          const trace = { injected: false, attempts: [] };
          window.settingsFocusTrace = trace;
          if (fault === 'refuse-focus') settings.inert = true;
          settings.focus = function(options) {
            trace.attempts.push({ open: drawer.dataset.open, inert: !!this.closest('[inert]'), afterFault: trace.injected });
            focus.call(this, options);
          };
          const observer = new MutationObserver(() => {
            if (drawer.dataset.open !== 'false' || drawer.getClientRects().length !== 0) return;
            observer.disconnect();
            if (fault === 'refuse-focus') {
              trace.injected = settings.inert && document.activeElement !== settings;
              settings.inert = false;
              return;
            }
            if (fault === 'move-focus') {
              const alternate = document.getElementById('workspace-menu-trigger');
              alternate.focus();
              trace.injected = document.activeElement === alternate;
              return;
            }
            // The browser can skip the early settings focus. Blur a temporary control in that case.
            const probe = document.activeElement === settings ? null : document.createElement('button');
            if (probe) {
              probe.tabIndex = -1;
              Object.assign(probe.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
              document.body.append(probe);
              probe.focus({ preventScroll: true });
            }
            const target = probe || settings;
            const beforeBlur = document.activeElement;
            target.blur();
            trace.injected = beforeBlur === target && document.activeElement === document.body;
            probe?.remove();
          });
          observer.observe(drawer, { attributes: true, attributeFilter: ['data-open', 'style'] });
        })()`);
        await escapeDrawerAndCheckFocus(fault === "move-focus" ? "workspace-menu-trigger" : "tab-project-access");
        const trace = await js<{ injected: boolean; attempts: { open: string; inert: boolean; afterFault: boolean }[] }>(
          "window.settingsFocusTrace");
        assert.ok(trace.injected, `${fault}: the focus condition was established at drawer exit`);
        assert.ok(trace.attempts.every(attempt => attempt.open === "false" && !attempt.inert),
          `${fault}: the app only restores focus to an available target after closing`);
        if (fault !== "move-focus") {
          assert.ok(trace.attempts.some(attempt => attempt.afterFault), `${fault}: the app restores focus after the injected loss`);
        }
        await js("delete document.getElementById('tab-project-access').focus; delete window.settingsFocusTrace;");
      }
      assert.deepEqual(await js("[localStorage.getItem('ans.sidebar.width'), localStorage.getItem('ans.sidebar.collapsed')]"), ["311", "1"]);
      pickedRoot = root;
      await openProjectInCurrentWindow(click, js);
      await waitFor(`${changeHistory}?.textContent.includes('把月份按倒序排列')`);
      await checkProjectDirectory(root);
      await checkProjectInMenu(root);
      assert.equal(await js(`!!${menu}.querySelector('[data-role-id="report-owner"]')`), true);
      await escapeMenu();
      assert.equal(await js(`${changeHistory}.querySelectorAll('[data-kind="clarification"]').length`), 1);
      assert.equal(await js("window.receiptAnimations.length"), 0);
      assert.equal(legacyCalls, 0);
      window.destroy();
      console.log("Direct delivery renderer scenarios passed");
      return;
    }
    assert.equal(await js("document.querySelector('#version-change, #trunk-upgrade')"), null);
    await waitFor(`!${activity} && !document.querySelector('#planning-delivery-activity')
      && document.querySelector('#chat .chat-empty h2')?.textContent === 'What would you like to do in this project?'
      && !document.querySelector('#runtime-config-notice:not([hidden]), #chat .sys-loading, #context-state')`);
    assert.equal(await js(`${projectDirectory}.closest('.session-title-row').childElementCount`), 1);
    assert.equal(await js(`(() => {
      const tools = document.querySelector('.chat-head #right-tabs');
      return tools.firstElementChild.querySelector('#judge-decision-toggle') !== null
        && tools.getBoundingClientRect().right <= tools.parentElement.getBoundingClientRect().right + 1;
    })()`), true);
    await click("#btn-start-primary");
    assert.equal(await js("document.activeElement?.id"), "inp-message");
    await send(original);
    await waitFor(`document.querySelector('#composer-demo-status')?.textContent.includes('Response interrupted after recording')`);
    assert.equal(await js("document.querySelector('#inp-message').value"), original);
    assert.equal(await js("document.querySelectorAll('#chat .msg-user').length"), 0);
    assert.equal(await js(`Boolean(${activity}?.querySelector('[data-event-kind="request-received"]'))`), false, "Unconfirmed submissions do not show a receipt");
    const pendingRead = Promise.withResolvers<DirectDeliveryView | null>();
    const startRead = Promise.withResolvers<void>();
    heldStatusRead = { began: startRead.resolve, result: pendingRead.promise };
    await startRead.promise;
    await send();
    await waitFor("document.querySelector('#inp-message')?.value === '' && document.querySelectorAll('#chat .msg-user').length === 1");
    await waitForActivity("request-received", "Request received.");
    await waitFor("window.receiptAnimations.length === 1");
    assert.deepEqual(await js("window.receiptAnimations"), [{ id: "delivery-ui:received", duration: 210 }]);
    assert.equal(await js(planningStatus), null, "A queued planner is not working");
    heldStatusRead = undefined;
    pendingRead.resolve(null);
    await delay(80);
    assert.equal(await js(`${activity}?.querySelectorAll('[data-event-kind="request-received"]').length`), 1,
      "An older read cannot erase or duplicate the immediate receipt");
    await openWorkspace("execution");
    await closeWorkspace();
    await waitForActivity("request-received", "Request received.");
    assert.equal(await js("window.receiptAnimations.length"), 1, "Revisiting Planning must not replay an entrance");
    assert.equal(await js("document.querySelector('#chat .chat-empty')"), null);
    assert.deepEqual(starts[0], starts[1]);
    assert.equal(starts[0]?.requirement, original);
    assert.ok(view);
    view.jobs = [{ ...planJob, status: "active", detail: "Private fixture draft working note" }];
    view.rolesActivity = { planning: true, verification: false };
    view.activity = [{ id: "plan-started", kind: "planning-started" }];
    await waitForActivity("planning-active", "Planning · Working");
    await assertRotating(planningStatus);
    assert.equal(await js("document.querySelector('#chat [role=progressbar], #chat .msg-assistant')"), null);
    await waitFor(`${planningStatus}?.textContent.includes('Working')`);
    assert.equal(await js(`${activity}.textContent.includes('Private fixture draft working note')`), false);
    for (const [width, height] of [[1362, 861], [960, 620]]) {
      window.setContentSize(width, height);
      await waitFor(`window.innerWidth === ${width} && window.innerHeight === ${height}
        && Math.abs(${rail}.getBoundingClientRect().width - 56) < 1`);
      assert.equal(await js(`(() => {
        const sidebar = document.querySelector('.col-left').getBoundingClientRect();
        const chat = document.querySelector('#chat').getBoundingClientRect();
        const toolbar = document.querySelector('.chat-head').getBoundingClientRect();
        const verification = document.querySelector('#planning-verification').getBoundingClientRect();
        const tasks = document.querySelector('#tab-tasks').getBoundingClientRect();
        const engine = document.querySelector('#runtime-select').getBoundingClientRect();
        const input = document.querySelector('#inp-message').getBoundingClientRect();
        return Math.abs(sidebar.right - chat.left) <= 1 && ${activity}.closest('#chat')
          && chat.width >= innerWidth - 60 && toolbar.width > 0 && input.bottom <= innerHeight && input.width > 0
          && tasks.left >= verification.right && engine.left >= tasks.right && Math.abs(tasks.top - verification.top) <= 1;
      })()`), true, `At ${width}px the conversation starts directly after the icon rail`);
    }
    const existingActivity = view.activity;
    view.activity = [...existingActivity, ...Array.from({ length: 48 }, (_, index) => ({
      id: `timeline-${index}`, kind: "worker-reported" as const, role: index === 0 ? "integration-console-report-owner" : "report-owner",
    }))];
    const chatScroll = await js<number>("document.querySelector('#chat').scrollTop");
    await js("document.querySelector('#inp-message').focus()");
    await delay(1100);
    assert.equal(await js(`document.querySelectorAll('#chat [data-current-status]').length`), 1);
    assert.equal(await js(`document.querySelector('#chat [data-event-id^="timeline-"], #chat [data-delivery-reply]')`), null,
      "Activity records alone never create conversation replies");
    assert.equal(await js("document.activeElement?.id"), "inp-message");
    assert.equal(await js("document.querySelector('#chat').scrollTop"), chatScroll);
    view.activity = existingActivity;
    if (visualDir) {
      window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
      await waitForActivity("planning-active", "规划 · 工作中");
      await capture("planning-in-progress-zh-narrow");
      window.webContents.send("preferences:locale-changed", { locale: "en-US" });
    }
    statusReadFailed = true;
    await waitForActivity("stale", "Project activity could not refresh.");
    await waitFor(`!${planningStatus}`);
    statusReadFailed = false;
    await waitFor(`!${activity}?.querySelector('[data-event-kind="stale"]') && ${planningStatus}`);
    await send(supplement);
    await waitFor("document.querySelector('#inp-message')?.value === '' && document.querySelectorAll('#chat .msg-user').length === 2");
    assert.equal(await js("window.receiptAnimations.length"), 1, "Polling and supplementary requests share the existing receipt");
    assert.notEqual(starts[2]?.requestId, starts[1]?.requestId);
    assert.equal(starts[2]?.requirement, supplement);

    view.planning = { jobId: planJob.id, status: "queued", correctionCount: 0 };
    await waitFor(`${planningReply}?.dataset.planningStage === 'queued' && ${planningReply}.textContent.includes('Request received.')`);
    assert.equal(await js(spinner(planningReply)), null);
    await js(`Object.defineProperty(${planningReply}, 'fixtureIdentity', { value: 'same-role-reply' })`);
    view.planning = { ...view.planning, status: "drafting" };
    await waitFor(`${planningReply}?.textContent.includes('Planning started drafting the execution contract.') && !${planningStatus}`);
    await assertRotating(planningReply);
    view.rolesActivity = { planning: false, verification: false };
    view.planning = { ...view.planning, status: "correcting", correctionCount: 1,
      issue: { kind: "format", fields: ["workItems[0].roleId"] } };
    await waitFor(`${planningReply}?.dataset.planningStage === 'correcting'
      && ${planningReply}.textContent.includes('Correction round 1') && ${planningReply}.textContent.includes('workItems[0].roleId')`);
    assert.equal(await js(spinner(planningReply)), null, "A queued format correction is static");
    view.rolesActivity = { planning: true, verification: false };
    await assertRotating(planningReply);
    assert.equal(await js(`${planningReply}.fixtureIdentity`), "same-role-reply");
    assert.equal(await js(`${planningContractDetails} ?? null`), null);
    assert.equal(await js(`${planningReply}.textContent.includes('Private fixture draft working note')`), false);
    view.planning = { ...view.planning, status: "attention" };
    view.approval = { id: "planning-format-fixture", jobId: planJob.id, kind: "issue", summary: "The format failed", options: [] };
    await waitFor(`${planningReply}?.dataset.planningStage === 'attention'
      && ${planningReply}.querySelector('[data-planning-issue="format"]')
      && ${activity}?.querySelector('[data-current-status="issue"] button')`);
    assert.equal(await js(spinner(planningReply)), null);

    assert.equal(await js(drawerClosed), true);
    view.jobs = [{ ...planJob, status: "done" }];
    view.rolesActivity = { planning: false, verification: false };
    view.activity = [...view.activity, { id: "plan-completed", kind: "planning-completed" }, { id: "contract-ui", kind: "contract-approval" }];
    view.approval = contractApproval;
    view.planning = { ...approvedPlanning, status: "awaiting-approval" };
    await waitForActivity("contract-approval", "The execution contract is awaiting approval.", false);
    await waitFor(`${activity}?.querySelector('[data-current-status="contract-approval"]')`);
    await waitFor(`${planningReply}.dataset.planningStage === 'awaiting-approval' && ${planningContractDetails}?.open === false`);
    await click('#chat details[data-planning-contract] summary');
    assert.equal(await js(`${planningContractDetails}.open
      && ${planningReply}.querySelector('[data-planning-objectives]').textContent.includes('Preserve the original sales records.')
      && ${planningReply}.querySelector('[data-planning-work-items]').textContent.includes('report-owner')
      && ${planningReply}.querySelector('[data-planning-criteria]').textContent.includes('Summarize sales by month.')`), true);
    await click("#planning-delivery-status button");
    await waitFor(`document.querySelector('#right-drawer[data-open="true"] .direct-delivery')?.textContent.includes('Worker may write src/report.ts')`);
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await waitForActivity("contract-approval", "The execution contract is awaiting approval.", false);
    delete view.approval;
    view.planning = approvedPlanning;
    const baseline = { id: "prepare-files", kind: "baseline", role: "执行", title: "准备角色权限和项目基线", status: "active" } as const;
    view.jobs = [...view.jobs, baseline];
    view.rolesActivity = { planning: true, execution: true, verification: false };
    const executionStatus = `${activity}?.querySelector('[data-current-status="execution-active"]')`;
    await waitFor(`${executionStatus}?.textContent.includes('Execution · Working')`);
    await waitFor(`${planningReply}.dataset.planningStage === 'complete' && ${phaseBadge}?.textContent.includes('Execution · Working')`);
    assert.equal(await js(`(${planningSurface}) && ${phaseBadge}.closest('.session-title-row') === ${projectDirectory}.closest('.session-title-row')
      && Math.abs(${projectDirectory}.getBoundingClientRect().left - ${rail}.getBoundingClientRect().right - 12) <= 1
      && ${phaseBadge}.getBoundingClientRect().right <= ${phaseBadge}.closest('.head-inner').getBoundingClientRect().right + 1`), true);
    await assertRotating(executionStatus);
    await assertRotating(phaseBadge);
    assert.equal(await js(spinner(planningReply)), null, "A completed Planning reply stays static during Execution");
    await setMotion("reduce");
    await waitFor(`${spinner(executionStatus)}?.dataset.reducedMotion === 'true' && ${spinner(phaseBadge)}?.dataset.reducedMotion === 'true'`);
    const reducedTransforms = `[${rotation(executionStatus)}, ${rotation(phaseBadge)}]`;
    assert.deepEqual(await js(reducedTransforms), ["none", "none"]);
    await delay(160);
    assert.deepEqual(await js(reducedTransforms), ["none", "none"]);
    await setMotion("no-preference");
    await assertRotating(phaseBadge);
    assert.equal(await js(`${planningContractDetails}.open && !${planningStatus} && ${planningReply}.fixtureIdentity === 'same-role-reply'`), true);
    await openWorkspace("execution");
    await waitFor(`!${workerCount} && ${executionWorkspace}?.querySelector('[data-work-order="prepare-files"]')`);
    if (visualDir) {
      window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
      await waitFor(`${executionStatus}?.textContent.includes('工作中') && !${workerCount}`);
      await capture("execution-own-work-zh-narrow");
      window.webContents.send("preferences:locale-changed", { locale: "en-US" });
    }
    statusReadFailed = true;
    await waitFor(`!${executionStatus} && ${executionWorkspace}?.querySelector('[data-status="unknown"]')`);
    await waitFor(`!${phaseBadge} && !${spinner(activity)}`);
    statusReadFailed = false;
    view.approval = { id: "execution-issue", jobId: baseline.id, kind: "issue", summary: "Processing needs review.",
      details: "The baseline could not read source files.", options: [] };
    await waitFor(`${activity}?.querySelector('[data-current-status="issue"]') && ${executionWorkspace}?.querySelector('[data-workspace-approval="issue"]')`);
    assert.equal(await js(`${outcome("issue")}?.querySelector('[data-delivery-avatar="execution"]') !== null
      && ${outcome("issue")}?.textContent.includes('The baseline could not read source files.')`), true);
    await closeWorkspace();
    delete view.approval;
    const firstWorker = { id: "worker-terminal", role: "terminal-owner" };
    const secondWorker = { id: "worker-report", role: "report-owner" };
    const firstWorkOrder = { ...firstWorker, kind: "worker", title: "Implement the report export", status: "active",
      paths: ["src/bin/report.ts"], detail: "Private fixture provider output" } as const;
    const secondWorkOrder = { ...secondWorker, kind: "worker", title: "Aggregate the monthly totals", status: "queued",
      paths: ["src/report.ts"] } as const;
    view.jobs = [...view.jobs.map((job) => job.id === baseline.id ? { ...job, status: "done" as const } : job), firstWorkOrder, secondWorkOrder];
    view.rolesActivity = { planning: false, execution: false, verification: false };
    view.activeWorkers = [firstWorker];
    view.activity = [...view.activity, { id: firstWorker.id + ":assigned", kind: "worker-assigned", role: firstWorker.role }];
    await waitFor(`${executionStatus}?.textContent.includes('Execution · Working')`);
    assert.equal(await js(`${outcome("worker")}`), null);
    assert.equal(await js(`document.querySelectorAll('#role-tree [data-active-workers]').length`), 0);
    await openWorkspace("execution");
    await waitFor(`${workerCount}?.textContent.includes('1 worker running') && ${planningSurface}`);
    await waitFor(`${executionWorkspace}?.querySelector('[data-work-order="worker-terminal"]')?.textContent.includes('terminal-owner')
      && ${executionWorkspace}.textContent.includes('src/bin/report.ts')
      && ${executionWorkspace}.querySelector('[data-work-order="worker-report"] [data-status="queued"]')`);
    assert.equal(await js(`document.querySelector('#chat [data-work-order], #chat [data-role-workspace]')`), null);
    assert.equal(await js(`document.querySelectorAll('#chat .msg-user').length`), 2);
    assert.equal(await js(`${executionWorkspace}.textContent.includes('Private fixture provider output')`), false);
    statusReadFailed = true;
    await waitFor(`${executionWorkspace}.textContent.includes('Showing the last loaded records')
      && ${executionWorkspace}.querySelector('[data-work-order="worker-terminal"] [data-status="unknown"]') && !${workerCount}`);
    statusReadFailed = false;
    await waitFor(`${executionWorkspace}.querySelector('[data-work-order="worker-terminal"] [data-status="active"]')`);
    await openWorkspace("verification");
    await waitFor(`${planningSurface} && ${activity} && !${executionWorkspace} && ${verificationWorkspace}`);
    assert.equal(await js(`${verificationWorkspace}.querySelector('[data-work-order]')`), null);
    assert.match(await js<string>(`${verificationWorkspace}.textContent`), /after Execution submits a candidate/);
    await openWorkspace("execution");
    await waitFor(`!${verificationWorkspace} && ${workerCount}?.dataset.executionWorkers === '1'`);
    view.activeWorkers = [firstWorker, secondWorker];
    view.jobs = [{ ...planJob, status: "done" }, { id: "assign", kind: "assignment", role: "执行", title: "组织已批准的工作项",
      status: "done", result: "已按批准的契约派发两个工单。" }, firstWorkOrder, { ...secondWorkOrder, status: "active" }];
    await waitFor(`${workerCount}?.textContent.includes('2 workers running') && ${executionWorkspace}.textContent.includes('report-owner')`);
    view.activeWorkers = [{ ...firstWorker, role: "CSV 核心" }, { ...secondWorker, role: "命令行" }];
    view.jobs = [view.jobs[0]!, view.jobs[1]!, { ...firstWorkOrder, title: "实现命令行导出", role: "命令行" },
      { ...secondWorkOrder, title: "实现 CSV 按月汇总", role: "CSV 核心", status: "active" }];
    window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
    await waitFor(`${workerCount}?.textContent.includes('2 名 Worker 工作中') && ${executionWorkspace}.textContent.includes('命令行')
      && ${executionWorkspace}?.textContent.includes('实现 CSV 按月汇总')`);
    await waitFor("!document.querySelector('#chat .sys-loading, #runtime-config-notice:not([hidden]), #context-state')");
    for (const [label, width] of [["narrow", 960], ["wide", 1362]] as const) {
      window.setContentSize(width, 660);
      await waitFor(`window.innerWidth === ${width}`);
      const measurements = await js(`(() => {
        const header = document.querySelector('.chat-head').getBoundingClientRect();
        const actions = document.querySelector('#planning-execution').getBoundingClientRect();
        const panel = ${workspacePanel};
        const bounds = panel.getBoundingClientRect();
        const chat = document.querySelector('#chat').getBoundingClientRect();
        const input = document.querySelector('#inp-message').getBoundingClientRect();
        return header.top <= actions.top && header.bottom >= actions.bottom && bounds.width > 300
          && chat.height > 100 && input.bottom <= innerHeight && panel.scrollWidth <= panel.clientWidth
          && document.querySelectorAll('#right-drawer').length === 1;
      })()`);
      assert.equal(measurements, true, label);
      await capture(`execution-workbench-zh-${label}`);
    }
    await click("#right-drawer .direct-workspace-open-logs");
    await waitFor(`document.querySelector('#right-drawer[data-open="true"][data-drawer-view="tasks"] .direct-delivery')
      && document.activeElement.id === 'drawer-close'`);
    if (visualDir) {
      const approval = view.approval;
      view.approval = { id: "contract-ui", kind: "contract", summary: "月度 CSV 报表执行契约",
        details: "按月份汇总销售额，空月份显示 0，保留原始 CSV。\n允许写入 src/report.ts。",
        options: [{ id: "approve", label: "批准契约" }, { id: "revise", label: "退回规划修订", requiresDetail: true }] };
      const jobs = view.jobs;
      view.jobs = [
        { id: "plan-task", role: "规划", title: "整理需求和验收标准", status: "done" },
        { id: firstWorker.id, role: "CSV 核心", title: "实现按月汇总", status: "active" },
        { id: secondWorker.id, role: "命令行", title: "实现报表导出", status: "active" },
      ];
      await waitFor(`document.querySelector('#right-drawer[data-open="true"] #drawer-title')?.textContent === '任务与日志'
        && document.querySelector('.direct-delivery')?.textContent.includes('月度 CSV 报表执行契约')`);
      await capture("delivery-drawer-zh-wide");
      view.approval = approval;
      view.jobs = jobs;
    }
    await escapeDrawerAndCheckFocus("planning-execution");
    if (visualDir) {
      await waitFor(`${planningSurface}
        && document.querySelectorAll('#chat .msg-user').length === 2 && !document.querySelector('#chat .sys-loading')
        && document.querySelector('#right-drawer[data-open="false"][aria-hidden="true"]')`);
      await waitForActivity("execution-active", "执行 · 工作中");
      await capture("planning-workbench-zh-wide");
    }
    await openWorkspace("execution");
    window.webContents.send("preferences:locale-changed", { locale: "en-US" });
    view.activeWorkers = [secondWorker];
    await waitFor(`${workerCount}?.textContent.includes('1 worker running')`);
    view.activeWorkers = [];
    view.jobs = [{ ...planJob, status: "done" }, { ...firstWorkOrder, status: "done", result: "Export files were collected.",
      detail: "Export preserves the original data and sorts the report by month." },
      { ...secondWorkOrder, status: "done", title: "这是一个用于检查中文回执标题换行的正式工单。".repeat(9),
        result: "Monthly totals were collected.", detail: "已核对原始记录并确认每个月的汇总金额准确。".repeat(8) }];
    await waitFor(`${outcome("worker")}?.textContent.includes('Export preserves the original data')
      && document.querySelectorAll('#chat [data-delivery-reply][data-kind="worker"]').length === 2`);
    assert.equal(await js(`!!${outcome("worker")}.querySelector('[data-delivery-avatar="execution"]')`), true);
    await waitFor(`!${workerCount} && !${executionStatus}`);
    await waitFor(`${executionWorkspace}.textContent.includes('Export files were collected.')
      && ${executionWorkspace}.querySelector('[data-work-order="worker-terminal"] details:not([open])')?.textContent.includes('Export preserves the original data')`);
    await click('#right-drawer [data-work-order="worker-terminal"] details summary');
    await waitFor(`${executionWorkspace}.querySelector('[data-work-order="worker-terminal"] details[open]')`);

    await closeWorkspace();
    view.activity = [...view.activity, { id: firstWorker.id + ":reported", kind: "worker-reported", role: firstWorker.role },
      { id: "verify-started", kind: "verification-started" }];
    const verificationJob = { id: "verify", kind: "verification", role: "验收", title: "核对候选及自测凭据", status: "active" } as const;
    view.jobs = [...view.jobs, verificationJob];
    delete view.planning;
    view.rolesActivity = { planning: true, verification: true };
    view.changeMessages = [{ id: "earlier-revision", kind: "answer", text: "Planning's earlier reply." }];
    await waitFor(`${activity}?.querySelector('[data-current-status="verification-active"]')?.textContent.includes('Independent acceptance · Working')
      && document.querySelector('#chat [data-change-message="earlier-revision"]')?.textContent.includes("Planning's earlier reply.")`);
    assert.equal(await js(`!!(document.querySelector('#chat [data-change-message="earlier-revision"]').compareDocumentPosition(${activity})
      & Node.DOCUMENT_POSITION_FOLLOWING) && !document.querySelector('#chat [data-event-kind="verification-started"], #chat [data-change-notice]')`), true,
      "The latest stage follows the real replies, with no system history rows");
    await waitFor(`!${planningStatus}`);
    await waitFor(`${phaseBadge}?.dataset.currentDeliveryPhase === 'verification'`);
    await assertRotating(`${activity}?.querySelector('[data-current-status="verification-active"]')`);
    await assertRotating(phaseBadge);
    view.planning = approvedPlanning;
    await waitFor(`${planningReply}?.dataset.planningStage === 'complete' && document.querySelector('#chat .delivery-outcome-messages')`);
    for (const [width, height] of [[1360, 860], [960, 620]] as const) {
      window.setContentSize(width, height);
      await waitFor(`innerWidth === ${width} && innerHeight === ${height} && Math.abs(${rail}.getBoundingClientRect().width - 56) < 1`);
      assert.equal(await js(`(() => {
        const chat = document.querySelector('#chat');
        const outcomes = chat.querySelector('.delivery-outcome-messages');
        const changes = chat.querySelector('section:has(> .planning-change-messages)');
        const blocks = [${planningReply}, outcomes, changes, ${activity}];
        const gap = (first, second) => second.getBoundingClientRect().top - first.getBoundingClientRect().bottom;
        const [firstOutcome, secondOutcome] = outcomes.children;
        const body = secondOutcome.querySelector('.delivery-outcome-body');
        const title = body.querySelector('.delivery-outcome-title');
        const children = [...body.children];
        return blocks.slice(1).every((block, index) => Math.abs(gap(blocks[index], block) - 16) <= 1)
          && Math.abs(gap(firstOutcome, secondOutcome) - 14) <= 1
          && children.slice(1).every((child, index) => Math.abs(gap(children[index], child) - 5) <= 1)
          && title.getBoundingClientRect().height > Number.parseFloat(getComputedStyle(title).lineHeight) * 1.5
          && outcomes.scrollWidth <= outcomes.clientWidth && ${activity}.querySelector('[data-spin-motion]') !== null
          && getComputedStyle(chat).rowGap !== '16px';
      })()`), true, `At ${width}px each business section, work report, and long title has its own readable spacing`);
    }
    await openWorkspace("verification");
    await waitFor(`${verificationWorkspace}?.querySelector('[data-work-order="verify"] [data-status="active"]')`);
    assert.equal(await js(`${verificationWorkspace}.querySelector('[data-job-kind="worker"], [data-criterion]')`), null);
    view.jobs = view.jobs.map((job) => job.id === verificationJob.id
      ? { ...job, status: "done", result: "验收已提交两项结论。" } : job);
    view.rolesActivity = { planning: false, verification: false };
    view.verification = { candidate: candidateDigest, summary: "按月汇总行为通过。空月份的实测证据尚未提交。", rows: [
      { id: "AC-1", behavior: "按月份汇总销售额。", status: "pass", detail: "候选中的汇总结果已核对。" },
      { id: "AC-2", behavior: "空月份金额为 0。", status: "missing", detail: "缺少空月份的可核对运行记录。" },
    ] };
    view.approval = { id: "verification-issue", jobId: verificationJob.id, kind: "issue", summary: "需要处理空月份证据缺项。",
      options: [{ id: "retry", label: "补证" }] };
    await waitFor(`${outcome("verification")}?.textContent.includes('空月份的实测证据尚未提交')
      && ${outcome("verification")}.textContent.includes('需要处理空月份证据缺项')`);
    assert.equal(await js(`!!${outcome("verification")}.querySelector('[data-delivery-avatar="verification"]')
      && !${outcome("issue")} && !${outcome("verification")}.querySelector('[data-criterion]')`), true);
    await waitFor(`${verificationWorkspace}.querySelector('[data-criterion="AC-1"] [data-status="pass"]')
      && ${verificationWorkspace}.querySelector('[data-criterion="AC-2"] [data-status="missing"]')
      && ${verificationWorkspace}.querySelector('[data-workspace-approval="issue"]')`);
    assert.equal(await js(`!!document.querySelector('#planning-execution[aria-expanded="false"]') && !${executionWorkspace}`), true);
    assert.equal(await js(`${verificationWorkspace}.querySelector('input, textarea, [data-job-kind="worker"]')`), null,
      "The verification workspace is read-only and contains only its own work orders");
    if (visualDir) {
      window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
      await waitFor(`${verificationWorkspace}.textContent.includes('独立验收报告') && ${verificationWorkspace}.textContent.includes('缺少证据')`);
      for (const [label, width] of [["narrow", 960], ["wide", 1362]] as const) {
        window.setContentSize(width, 660);
        await waitFor(`window.innerWidth === ${width}`);
        assert.equal(await js(`(() => {
          const button = ${verificationWorkspace}.querySelector('[data-workspace-approval] button').getBoundingClientRect();
          const panel = ${workspacePanel};
          const bounds = panel.getBoundingClientRect();
          return button.top >= bounds.top && button.bottom <= bounds.bottom && panel.scrollWidth <= panel.clientWidth;
        })()`), true, `The ${label} verification pane keeps the pending decision visible without overflow`);
        await capture(`verification-workbench-zh-${label}`);
      }
      window.webContents.send("preferences:locale-changed", { locale: "en-US" });
    }
    view.verification = { ...view.verification, rows: [...view.verification.rows, ...Array.from({ length: 12 }, (_, index) => ({
      id: `AC-scroll-${index}`, behavior: "Check the details of the approved report.", status: "pass" as const, detail: "Verified from the candidate.",
    }))] };
    await waitFor(`${workspacePanel}.querySelector('[data-criterion="AC-scroll-11"]') && ${workspacePanel}.scrollHeight > ${workspacePanel}.clientHeight`);
    assert.equal(await js(`(() => {
      const chat = document.querySelector('#chat');
      const initial = chat.scrollTop;
      ${workspacePanel}.scrollTop = 70;
      const independent = ${workspacePanel}.scrollTop > 0 && chat.scrollTop === initial;
      ${workspacePanel}.scrollTop = 0;
      return independent;
    })()`), true);
    await click('#right-drawer [data-workspace-approval="issue"] button');
    await waitFor(`document.querySelector('#right-drawer[data-open="true"][data-drawer-view="tasks"] .direct-delivery')?.textContent.includes('需要处理空月份证据缺项')
      && document.activeElement.id === 'drawer-close'`);
    assert.equal(decisions.length, 0, "Opening an inline pending decision leaves the ledger untouched");
    await escapeDrawerAndCheckFocus("planning-verification");
    view.verification = { ...view.verification, rows: view.verification.rows.map((row) => row.status === "missing"
      ? { ...row, acceptedMissing: true } : row) };
    await openWorkspace("verification");
    await waitFor(`${verificationWorkspace}.querySelector('[data-criterion="AC-2"] [data-status="missing"]')
      && ${verificationWorkspace}.querySelector('[data-criterion="AC-2"]').textContent.includes('Accepted as unverified')`);
    await closeWorkspace();
    view.jobs = [{ ...planJob, status: "done" }];
    delete view.verification;
    view.rolesActivity = { planning: false, verification: false };
    view.approval = contractApproval;
    await waitForActivity("contract-approval", "The execution contract is awaiting approval.", false);
    await waitFor(`document.querySelector('#tab-tasks .tab-badge')?.textContent === '1'`);
    const operatorId = "unified-task-approval";
    window.webContents.send("session:operator-request", { id: operatorId, projectRoot: root, runtime: "claude", roleId: "chief",
      request: { kind: "confirm", title: "Confirm verification notes" } });
    await click("#decision-dialog .dd-later");
    await waitFor(`document.querySelector('#tab-tasks .tab-badge')?.textContent === '2'
      && document.querySelector('#tab-tasks')?.getAttribute('aria-label') === 'Tasks and logs · 2 pending'`);
    await click("#tab-tasks");
    await waitFor(`document.querySelector('.task-center .direct-delivery-approval')
      && document.querySelector('.tc-approvals')?.open && document.querySelector('.role-log-view')`);
    await click(`.tc-approvals [data-request-id="${operatorId}"] .dc-open`);
    await waitFor(`document.querySelector('#decision-dialog')?.dataset.requestId === '${operatorId}'`);
    await click("#decision-dialog .dd-confirm");
    await waitFor(`!document.querySelector('#decision-dialog') && document.activeElement.id === 'tab-tasks'
      && document.querySelector('#tab-tasks .tab-badge')?.textContent === '1'`);
    assert.deepEqual(operatorResponses, [{ id: operatorId, decision: { kind: "confirm", confirmed: true } }]);
    await click("#planning-delivery-status button");
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('Worker may write src/report.ts')`);
    assert.equal(await js(`document.querySelector('[data-durable-workflow]')`), null);
    assert.equal(await js(`document.querySelector('.direct-delivery-approval button[type=submit]').disabled`), true);
    await click('.direct-delivery-approval input[value="approve"]');
    await click('.direct-delivery-approval button[type="submit"]');
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('The contract format needs repair')`);
    await waitForActivity("issue", "This work order needs a decision.", true);
    const delegatedReason = "The acceptance ID can be corrected in place without changing the scope.";
    assert.ok(view);
    view.lastDecision = { id: "format-repair-ui", actor: "delegated", label: "Repair the same contract", detail: delegatedReason };
    const longReport = Array.from({length: 26}, (_, index) => `Verification details line ${index + 1}`).join("\n");
    view.activity = [...view.activity,
      { id: "old-customer-issue", kind: "issue" },
      { id: "old-unmatched-issue", kind: "issue" },
      { id: "old-delegated-issue", kind: "issue" },
      { id: "old-customer-issue:decision", kind: "decision-customer" },
      { id: "historical-verification-finding", kind: "verification-attention" },
      { id: "issue-ui", kind: "issue" },
      { id: "issue-ui:decision", kind: "decision-delegated" },
      { id: "old-delegated-issue:decision", kind: "decision-delegated" },
      { id: "old-unmatched-issue-later:decision", kind: "decision-delegated" },
    ];
    view.approval = { id: "issue-ui", kind: "issue", summary: "A clarification is needed " + "Long report summary. ".repeat(12), details: longReport,
      options: [{ id: "retry", label: "Retry" }, { id: "reply", label: "Write a reply", requiresDetail: true }] };
    await waitFor(`document.querySelector('.direct-delivery-approval pre')?.textContent === ${JSON.stringify(longReport)}`);
    const issueStatus = `${activity}?.querySelector('[data-current-status="issue"]')`;
    await waitFor(`${issueStatus}?.dataset.eventId === 'issue-ui'`);
    assert.equal(await js(`document.querySelector('#chat [data-event-id^="old-"], #chat [data-event-id="historical-verification-finding"]')`), null,
      "Old issue and decision milestones are excluded from the conversation");
    assert.equal(await js(`!!${issueStatus}?.querySelector('.lucide-circle-alert') && ${issueStatus}.dataset.tone === 'attention'`), true);
    assert.equal(await js(`${issueStatus}?.querySelectorAll('button').length`), 1);
    assert.equal(await js(`${activity}?.textContent.includes('Verification details line 26') || ${activity}?.textContent.includes('Long report summary')`), false,
      "The Planning status bar stays compact and sends customers to the existing report in Tasks");
    assert.equal(await js("document.querySelector('#chat')?.textContent.includes('Verification details line 26')"), false);
    await waitFor(`document.querySelector('[aria-label="Latest decision"]')?.textContent.includes(${JSON.stringify(delegatedReason)})
      && document.querySelector('[aria-label="Latest decision"]')?.textContent.includes('Delegated to Planning')`);
    assert.equal(decisions.length, 1);
    const detail = "Continue with the evidence already recorded.";
    await js(`{
      const field = document.querySelector('.direct-delivery-approval textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(detail)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
    assert.equal(await js(`document.querySelectorAll('.direct-delivery-approval input:checked').length`), 0);
    await click('.direct-delivery-approval button[type="submit"]');
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('Candidate ${candidateDigest}')`);
    await waitForActivity("delivery-approval", "The result is awaiting delivery approval.", true);
    assert.equal(await js(`Boolean(${workspacePanel})`), false);
    await click('.direct-delivery-approval input[value="approve"]');
    await click('.direct-delivery-approval button[type="submit"]');
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('Written back and delivered')`);
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('${candidateDigest}')`);
    await waitFor(`!document.querySelector('#tab-tasks .tab-badge')`);
    await waitForActivity("delivered", "The result was written back to the project and delivered.");
    await waitFor(`${outcome("delivery")}?.textContent.includes('Written back and delivered')`);
    assert.equal(await js(`document.querySelectorAll('#chat [data-delivery-reply][data-kind="delivery"]').length`), 1);
    const persistedReceiptId = await js<string>(`${outcome("delivery")}.dataset.deliveryReply`);
    assert.equal(await js("document.querySelectorAll('.direct-delivery textarea').length"), 0);
    assert.deepEqual(decisions, [
      { projectRoot: root, deliveryId: "delivery-ui", approvalId: "contract-ui", option: "approve" },
      { projectRoot: root, deliveryId: "delivery-ui", approvalId: "issue-ui", option: "reply", detail },
      { projectRoot: root, deliveryId: "delivery-ui", approvalId: "delivery-ui-approval", option: "approve" },
    ]);
    assert.equal(legacyCalls, 0);

    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await waitFor(drawerClosed);
    await openWorkspace("execution");
    await waitFor(`${executionWorkspace}?.querySelector('[data-work-order="publish"] [data-workspace-receipt]')?.textContent === 'Written back and delivered'`);
    assert.equal(await js(`${executionWorkspace}.textContent.split('Written back and delivered').length - 1`), 1);
    await openWorkspace("verification");
    await waitFor(`${verificationWorkspace}?.querySelector('[data-workspace-receipt]')?.textContent === 'Written back and delivered'`);
    const started = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<DirectDeliveryView | null>();
    heldStatusRead = { began: started.resolve, result: reply.promise };
    await started.promise;
    statusReadFailed = true;
    pickedRoot = otherRoot;
    await closeWorkspace();
    await openProjectInCurrentWindow(click, js);
    await checkProjectInMenu(otherRoot);
    await escapeMenu();
    await waitFor(`${planningSurface} && ${drawerClosed} && !document.querySelector('#role-tree')`);
    await checkProjectDirectory(otherRoot);
    heldStatusRead = undefined;
    reply.resolve({ ...view, receipt: undefined, activeWorkers: [firstWorker],
      rolesActivity: { planning: false, execution: true, verification: false } });
    await delay(150);
    assert.equal(await js(`Boolean(${activity}?.dataset.deliveryStatus
      || ${activity}?.querySelector('[data-current-status]:not([data-current-status="stale"])')
      || document.querySelector('#chat [data-delivery-reply]'))`), false,
      "A previous project's delayed response cannot add its replies or current phase to the new project");
    await openWorkspace("execution");
    await waitFor(`${executionWorkspace}?.textContent.includes('Project work orders could not be read')`);
    statusReadFailed = false;
    await waitFor(`${executionWorkspace}?.textContent.includes('after approval to start')`);
    assert.equal(await js(`${executionWorkspace}.querySelector('[data-work-order], [data-workspace-receipt]')`), null,
      "The new project never shows the previous project's work orders or receipt");
    assert.equal(await js(`Boolean(${workerCount})`), false, "A previous project's delayed response cannot restore its workers");
    pickedRoot = root;
    await closeWorkspace();
    await openProjectInCurrentWindow(click, js);
    await checkProjectInMenu(root);
    await escapeMenu();
    await waitForActivity("delivered", "The result was written back to the project and delivered.");
    assert.equal(await js(`${outcome("delivery")}?.dataset.deliveryReply`), persistedReceiptId);
    assert.equal(await js(`${planningContractDetails}?.dataset.planningContract`), planningContract.digest);
    assert.equal(await js("window.receiptAnimations.length"), 1, "Importing the original project does not replay its receipt");

    await setMotion("reduce");
    view = null;
    inputs.length = 0;
    fixtureDeliveryId = "delivery-reduced-motion";
    await waitFor(`!${activity} && matchMedia('(prefers-reduced-motion: reduce)').matches`);
    await send("Send with reduced motion.");
    await waitForActivity("request-received", "Request received.");
    assert.equal(await js(`${activity}.querySelector('[data-entering="true"]')`), null);
    assert.equal(await js("window.receiptAnimations.length"), 1, "Reduced motion shows the same receipt immediately without animation");

    await setMotion("no-preference");
    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await js(trackReceiptAnimations);
    await openProjectInCurrentWindow(click, js);
    await waitForActivity("request-received", "Request received.");
    assert.equal(await js("window.receiptAnimations.length"), 0, "Reloaded history must not play a receipt entrance");
    window.destroy();
    console.log("Direct delivery renderer scenarios passed");
  };
  void run().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
} else if (process.argv[3] === "mcp-launch") {
  const { app, BrowserWindow, ipcMain } = await import("electron");
  app.setPath("userData", process.argv[2]!);
  const listing = (projectRoot: string) => ({
    projectRoot, primaryRoleId: "chief", hasRoles: true, governanceModel: "trio",
    roles: [{ roleId: "chief", displayName: "Planning", builtIn: true, governanceFunction: "chief" }],
  });
  const legacyCalls: string[] = [];
  const actions: Array<{ action: string; projectRoot?: string; runtime?: string }> = [];
  const ok = (available: boolean, enabled: boolean) => ({ ok: true, value: { available, enabled } });
  let enableReply: Promise<ReturnType<typeof ok>> | null = null;
  let copyReply: Promise<ReturnType<typeof ok>> | null = null;
  let enabled = false;
  let available = true;
  let failCopy = false;
  ipcMain.handle("app:pick-project", () => root);
  ipcMain.handle("app:list-project", (_, { projectRoot }) => listing(projectRoot));
  ipcMain.handle("preferences:get", () => ({ version: 1, locale: "en-US", supported: ["zh-CN", "en-US"] }));
  ipcMain.handle("session:open", (_, { projectRoot, runtime }) => ({ ok: true, projectRoot, runtime }));
  ipcMain.handle("session:history-get", (_, request) => ({ ...request, rows: [] }));
  ipcMain.handle("runtime-config:get", (_, { runtime }) => ({ runtime, fields: [], missingKeys: [] }));
  for (const channel of ["app:recovery-state", "app:recovery-ready", "app:renderer-diagnostic", "window:is-maximized",
    "session:role-states", "session:live", "session:live-views", "network:get-state", "background-tasks:list",
    "ans:directDeliveryRead", "tasks:list", "shell:judge-get", "decision:judge-get"]) ipcMain.handle(channel, () => ({}));
  ipcMain.handle("ans:externalAiAccess", (_, { action }) => {
    legacyCalls.push(action);
    return { ok: true, value: { projectAvailable: true, enabled: true, serverEnabled: true } };
  });
  ipcMain.handle("ans:externalAiLaunchAccess", async (_, request) => {
    actions.push(request);
    switch (request.action) {
      case "status": return request.projectRoot === root ? ok(available, enabled) : ok(true, false);
      case "enable": return enableReply;
      case "copy": return failCopy ? { ok: false, code: "operation-failed", message: `${root} fixture-secret` }
        : copyReply ?? ok(available, enabled);
      case "disable":
        enabled = false;
        return ok(available, enabled);
      default: throw new Error(`Unexpected MCP launch action ${request.action}`);
    }
  });

  const run = async () => {
    await app.whenReady();
    const window = new BrowserWindow({ show: false, width: 960, height: 620,
      webPreferences: { preload: join(repo, "app/preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    const js = <T>(script: string): Promise<T> => window.webContents.executeJavaScript(script);
    const find = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
    const field = (selector: string) => `${find(selector)}?.textContent`;
    const waitFor = async (expression: string) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await js<boolean>(`Boolean(${expression})`)) return;
        await delay(30);
      }
      assert.fail(`Renderer condition not met: ${expression}`);
    };
    const click = async (selector: string) => {
      const button = find(selector);
      await waitFor(`${button} && !${button}.disabled`);
      await js(`${button}.click()`);
    };
    const section = "#external-ai-launch-access";
    const launchStatus = field("#external-ai-launch-status");
    const launchTitle = field("#external-ai-launch-title");
    const enable = "#external-ai-launch-enable";
    const copy = "#external-ai-launch-copy";
    const revoke = "#external-ai-launch-revoke";
    const enabledButton = (selector: string) => `${find(selector)}?.disabled === false`;
    const hasStatus = (message: string) => `${launchStatus}?.includes(${JSON.stringify(message)})`;
    const waitForMutation = async (action: string) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (actions.at(-1)?.action === action) return;
        await delay(30);
      }
      assert.fail(`Renderer did not request ${action}`);
    };
    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await openProjectInCurrentWindow(click, js);
    await click("#tab-project-access");
    await waitFor(enabledButton(enable));
    assert.match(await js<string>(launchTitle), /Allow MCP to launch this project/);
    assert.equal(await js<boolean>(enabledButton("#external-ai-copy")), true);
    assert.equal(await js(`Boolean(${find(`${section} input`)})`), false);
    assert.equal(await js<string>(field(section)).then((value) => value.includes(root)), false);

    const initialEnable = Promise.withResolvers<ReturnType<typeof ok>>();
    enableReply = initialEnable.promise;
    await click(enable);
    await waitForMutation("enable");
    await waitFor(`${find(enable)}?.disabled === true`);
    assert.deepEqual(actions.at(-1), { action: "enable", projectRoot: root, runtime: "claude" });
    enabled = true;
    initialEnable.resolve(ok(available, enabled));
    await waitFor(`${enabledButton(copy)} && ${enabledButton(revoke)} && ${hasStatus(enUS["ui.settings.externalAiLaunch.copied"])}`);
    assert.match(await js<string>(launchStatus), /invalidates the previous one/);

    assert.equal(await js("document.querySelector('#pi-engine-tab-pi')"), null, "Permissions cannot edit models");
    failCopy = true;
    await click(copy);
    const alert = field(`${section} [role=alert]`);
    await waitFor(`${alert}?.includes(${JSON.stringify(enUS["ui.settings.externalAiLaunch.failed"])})`);
    assert.deepEqual(actions.at(-1), { action: "copy", projectRoot: root, runtime: "claude" });
    assert.doesNotMatch(await js<string>(alert), /fixture-secret/);
    assert.equal(await js<boolean>(`${alert}.includes(${JSON.stringify(root)})`), false);
    assert.equal(await js<boolean>(enabledButton(enable)), false);
    failCopy = false;
    await click(`${section} [role=alert] button`);
    await waitFor(enabledButton(copy));
    await click(copy);
    await waitFor(hasStatus(enUS["ui.settings.externalAiLaunch.copied"]));

    const oldRuntimeReply = Promise.withResolvers<ReturnType<typeof ok>>();
    copyReply = oldRuntimeReply.promise;
    await click(copy);
    await waitFor(`${find(copy)}?.disabled === true`);
    await click("#drawer-close");
    await click("#runtime-select");
    await click("#runtime-option-pi");
    await waitFor(`${find("#runtime-option-pi")}?.getAttribute('aria-selected') === 'true'`);
    await click("#tab-project-access");
    await waitFor(enabledButton(copy));
    oldRuntimeReply.resolve(ok(true, true));
    await delay(100);
    assert.equal(await js<boolean>(hasStatus(enUS["ui.settings.externalAiLaunch.copied"])), false);
    copyReply = null;
    await click(copy);
    await waitFor(hasStatus(enUS["ui.settings.externalAiLaunch.copied"]));
    assert.deepEqual(actions.at(-1), { action: "copy", projectRoot: root, runtime: "pi" });

    available = false;
    await click("#drawer-close");
    await click("#tab-project-access");
    await waitFor(enabledButton(revoke));
    assert.equal(await js<boolean>(enabledButton(copy)), false, "A restored project must be picked before regenerating");
    await click(revoke);
    await waitForMutation("disable");
    assert.deepEqual(actions.at(-1), { action: "disable", projectRoot: root });
    await waitFor(`${find(enable)}?.disabled === true`);

    available = true;
    enabled = true;
    await click("#drawer-close");
    await click("#tab-project-access");
    await waitFor(enabledButton(copy));
    const oldReply = Promise.withResolvers<ReturnType<typeof ok>>();
    copyReply = oldReply.promise;
    const copyCount = actions.filter(({ action }) => action === "copy").length;
    await click(copy);
    await waitForMutation("copy");
    assert.equal(actions.filter(({ action }) => action === "copy").length, copyCount + 1);
    window.webContents.send("app:project-changed", { ...listing(otherRoot), viewGeneration: 1 });
    await waitFor(`!${find(section)}`);
    await click("#tab-project-access");
    await waitFor(enabledButton(enable));
    assert.deepEqual(actions.at(-1), { action: "status", projectRoot: otherRoot });
    oldReply.resolve(ok(true, true));
    await delay(100);
    assert.equal(await js<boolean>(enabledButton(enable)), true);
    assert.equal(await js<boolean>(hasStatus(enUS["ui.settings.externalAiLaunch.copied"])), false);
    assert.ok(legacyCalls.length > 0 && legacyCalls.every((action) => action === "status"));
    window.destroy();
    console.log("MCP launch renderer scenario passed");
  };
  void run().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
} else {
  const { app, BrowserWindow, ipcMain } = await import("electron");
  app.setPath("userData", process.argv[2]!);
  const ok = <T>(value: T) => ({ ok: true, value });
  const definition = { id: "path-b", name: "Path B preset", source: "preset", file: "path-b.yaml", version: 2, digest } as const;
  const presetA = { id: "path-a", name: "Path A preset", source: "preset", file: "path-a.yaml", version: 2, digest: "e".repeat(64) } as const;
  const contractDefinition = {
    id: "contract-profile-fixture", name: "Execution contract preset", source: "preset", file: "contract.yaml", version: 1,
    digest: "1".repeat(64), executionContract: { version: 1 },
  } as const;
  const contractInstance = {
    instanceId: "dw-contract-fixture", owner: "dapr", definitionId: contractDefinition.id, definitionName: contractDefinition.name,
    definitionVersion: contractDefinition.version, definitionDigest: contractDefinition.digest, status: "waiting", engine: "healthy",
    action: "author-execution-contract", executionContractState: "planning", stepId: "draft-contract", stepName: "Draft contract", attempt: 1,
    pendingTasks: [{ taskId: "original-planner-turn", roleId: "chief", stepId: "draft-contract", attempt: 1, state: "pending" }],
  };
  let contractStarted = false;
  const imported = {
    id: "third-graph", name: "Local workflow", source: "project", file: "third-graph.yaml", version: 9, digest: "f".repeat(64),
  } as const;
  const proposal = (definition: DesktopWorkflowStartProposal["definition"], key: string): DesktopWorkflowStartProposal => ({
    activationId: `activate-${key}`,
    requestId: `workflow-card-${key}`,
    generation: 1,
    state: "pending",
    definition,
    requirement: { text: `Original customer request for ${key}\nSecond line preserved` },
    reason: `The Chief selected ${definition.name} because it fits this project.`,
    createdAt: "2026-11-17T03:30:00.000Z",
  });
  const activationA = proposal(presetA, "a");
  const activationB = proposal(definition, "b");
  const activationThird = proposal(imported, "third");
  const invalid = { id: "bad", source: "project", file: "bad.yaml", error: {
    code: "definition-invalid", path: "$.steps.impact.on", message: "Missing outcome branch",
  } };
  const decision = {
    kind: "change.scope-decided",
    id: "scope-decision-fixture",
    b3Request: { key: "b3-advance-fixture", sourceTaskId: "chief-b3-task", digest },
    b1Report: { key: "b1-report-fixture", path: "docs/reports/impact.md", sha256: digest, attempt: 2 },
    baseline: { oid: "b".repeat(40), branch: "task-b" },
    candidateSource: "modulePaths",
    candidates: ["src/product.ts"],
    writeSets: [{ roleId: "module-owner", paths: ["src/product.ts"] }],
    reason: "The change affects this module.",
    recordedAt: "2026-11-17T03:00:00.000Z",
  };
  const acceptedMissingEvidence = [
    {
      rowId: "signed-row-terminal-behavior",
      requirementId: "AC-7",
      behavior: "Terminal interaction behavior",
      source: "task-command",
      paths: [],
      reason: "No signed terminal execution receipt was available.",
      impact: "Terminal interaction remains unverified.",
      existingEvidenceIds: ["signed-terminal-source-record"],
      decisionKey: "customer-evidence-decision-first",
    },
    {
      rowId: "signed-row-platform-artifact",
      requirementId: "AC-7",
      behavior: "Platform artifact inspection",
      source: "candidate-file",
      paths: ["docs/platform-evidence.md"],
      reason: "The required platform artifact was missing.",
      impact: "The signed platform artifact remains unverified.",
      existingEvidenceIds: [],
      decisionKey: "customer-evidence-decision-second",
    },
  ] satisfies readonly DurableAcceptedMissingEvidenceRow[];
  const delivery = {
    id: deliveryId,
    state: "pending",
    releaseRequestId: "release-closed-fixture",
    mergeOid: "c".repeat(40),
    files: ["src/product.ts"],
    diffDigest: "d".repeat(64),
    operatorReport: { path: "docs/reports/operator.md", sha256: digest },
    operatorReportArtifacts: [{ path: "docs/reports/tests.md", sha256: digest }],
    acceptedMissingEvidence,
    runtimeVerification: "not-independently-verified",
    createdAt: "2026-11-17T04:00:00.000Z",
    deliveredAt: undefined as string | undefined,
  };
  const deliverySummary = () => {
    const { id, state, releaseRequestId, createdAt, deliveredAt } = delivery;
    return { id, state, releaseRequestId, createdAt, deliveredAt };
  };
  const instance = {
    instanceId, owner: "dapr", definitionId: definition.id, definitionName: "Path B",
    definitionVersion: definition.version, definitionDigest: digest, status: "waiting",
    action: "b4-customer-merge-main", engine: "healthy", stepId: "release",
    stepName: "Release", attempt: 1, waiting: "Waiting for the customer",
    approval: { requestId, status: "pending" }, evidence: [{ kind: "approval", sha256: digest }],
  };
  const blockedInstanceId = "dw-blocked-evidence-fixture";
  const projectId = "project-durable-fixture";
  const failureFactKey = "evidence-handback-failure-fixture";
  const recoveryExecutionId = "recovery-execution-fixture";
  const blockedWorkflowRecovery: { failureFactKey: string; state: "eligible" | "running"; executionId?: string } = {
    failureFactKey, state: "eligible",
  };
  const blockedInstance = { ...instance, instanceId: blockedInstanceId, projectId, status: "blocked",
    stepId: "blocked", stepName: "Blocked", action: undefined, approval: undefined, blockedWorkflowRecovery };
  const calls = {
    list: [] as unknown[],
    validation: [] as unknown[],
    copy: [] as unknown[],
    import: [] as unknown[],
    projection: [] as unknown[],
    recover: [] as unknown[],
    start: [] as unknown[],
    revoke: [] as unknown[],
    operator: [] as unknown[],
    readDelivery: [] as unknown[],
    ackDelivery: [] as unknown[],
  };
  let pickedRoot = root;
  let hasInstance = false;
  let connected = true;
  let pauseRead: Promise<void> | undefined;
  let failRead = false;
  let failAck = true;
  let pauseRecovery: Promise<void> | undefined;
  let failRecovery = true;
  let emptyInstance: Record<string, unknown> | undefined;
  let projectA: "missing" | "valid" | "invalid" = "missing";
  let importMode: "cancel" | "success" | "conflict" = "cancel";
  let importedOnDisk = false;
  const projectVersion = { ...presetA, source: "project" };
  const invalidProjectVersion = { ...projectVersion, name: undefined, version: undefined, digest: undefined, error: {
    code: "definition-invalid", path: "$.steps.start", message: "Invalid project workflow body",
  } };
  const ackGate = Promise.withResolvers<void>();
  const projection = (id?: string) => ({
    controlPlane: connected ? { state: "ready" } : { state: "failed", code: "port-conflict", message: "Port unavailable" },
    ...(hasInstance ? { instance: id === closedInstanceId ? {
      ...instance,
      instanceId: closedInstanceId,
      status: "delivered",
      stepId: "delivered",
      stepName: "Delivered",
      action: undefined,
      waiting: undefined,
      scopeDecision: decision,
      approval: { requestId: delivery.releaseRequestId, status: "approve" },
      delivery: deliverySummary(),
    } : id === blockedInstanceId ? blockedInstance
      : connected ? instance : { ...instance, engine: "offline", blockedReason: "Waiting for the local engine" } } : {}),
  });

  ipcMain.handle("app:pick-project", () => pickedRoot);
  ipcMain.handle("app:list-project", (_, { projectRoot }) => ({
    projectRoot, primaryRoleId: "chief", hasRoles: true, governanceModel: "trio",
    roles: projectRoot === contractRoot ? [
      { roleId: "chief", displayName: "Planner", builtIn: true, governanceFunction: "chief" },
      { roleId: "convener", displayName: "调度官", builtIn: true, governanceFunction: "schedule" },
      { roleId: "verifier", displayName: "独立验收官", builtIn: true, governanceFunction: "verification" },
    ] : [{ roleId: "chief", builtIn: true, cardText: "# Chief", boundary: { entries: [] } }],
  }));
  ipcMain.handle("app:recovery-state", () => ({}));
  ipcMain.handle("preferences:get", () => ({ version: 1, locale: "en-US", supported: ["zh-CN", "en-US"] }));
  ipcMain.handle("session:open", () => ok({}));
  ipcMain.handle("session:history-get", () => ({ rows: [] }));
  ipcMain.handle("runtime-config:get", () => ({ missing: [] }));
  ipcMain.handle("tasks:list", () => ({ tasks: [] }));
  ipcMain.handle("roles:activity-log", () => ({ ok: true, text: "" }));
  ipcMain.handle("project-state:get", () => ({}));
  for (const channel of [
    "app:recovery-ready", "app:renderer-diagnostic", "window:is-maximized", "session:role-states",
    "session:live", "session:live-views", "network:get-state", "shell:judge-get",
    "decision:judge-get", "background-tasks:list",
  ]) ipcMain.handle(channel, () => ({}));

  ipcMain.handle("durable-workflow:projection", (_, input) => {
    calls.projection.push(input);
    if (input.projectRoot === contractRoot) {
      return ok({ controlPlane: { state: "ready" }, ...(contractStarted ? { instance: contractInstance } : {}) });
    }
    if (input.projectRoot === emptyRoot) {
      return ok({ controlPlane: { state: "ready" }, instance: emptyInstance });
    }
    return ok(input.projectRoot === root ? projection(input.instanceId) : { controlPlane: { state: "stopped" } });
  });
  ipcMain.handle("durable-workflow:recover", async (_, input) => {
    calls.recover.push(input);
    assert.deepEqual(input, { projectRoot: root, projectId, instanceId: blockedInstanceId, failureFactKey });
    if (pauseRecovery) {
      await pauseRecovery;
      return { ok: false, code: "stale-recovery", message: "A stale recovery result" };
    }
    if (failRecovery) return { ok: false, code: "recovery-conflict", message: "Workspace is occupied" };
    blockedInstance.status = "waiting";
    blockedWorkflowRecovery.state = "running";
    blockedWorkflowRecovery.executionId = recoveryExecutionId;
    return ok(blockedWorkflowRecovery);
  });
  ipcMain.handle("durable-workflow:list", (_, input) => {
    calls.list.push(input);
    const definitions = input.projectRoot === contractRoot ? [definition, contractDefinition] : input.projectRoot === emptyRoot
      ? [presetA, definition,
        ...(projectA === "valid" ? [projectVersion] : projectA === "invalid" ? [invalidProjectVersion] : []),
        ...(importedOnDisk ? [imported] : []),
      ]
      : [definition, invalid];
    return ok({ definitions, controlPlane: { state: "ready" } });
  });
  ipcMain.handle("durable-workflow:preset-copy", (_, input) => {
    calls.copy.push(input);
    assert.deepEqual(input, { projectRoot: emptyRoot, definitionId: presetA.id });
    projectA = "valid";
    return ok(projectVersion);
  });
  ipcMain.handle("durable-workflow:import", (_, input) => {
    calls.import.push(input);
    assert.deepEqual(input, { projectRoot: emptyRoot });
    if (importMode === "cancel") {
      return { ok: false, code: "workflow-import-cancelled", message: "No workflow file was selected." };
    }
    if (importMode === "conflict") {
      return { ok: false, code: "definition-id-conflict", message: "A project definition already uses this ID." };
    }
    importedOnDisk = true;
    return ok(imported);
  });
  ipcMain.handle("durable-workflow:validate", (_, input) => {
    calls.validation.push(input);
    if (input.definitionId === invalid.id) return { ...invalid.error, ok: false };
    if (input.definitionId === presetA.id) {
      if (input.source === "project") {
        if (projectA === "invalid") return { ...invalidProjectVersion.error, ok: false };
        return ok(projectVersion);
      }
      return ok(presetA);
    }
    if (input.definitionId === imported.id) return ok(imported);
    return ok(definition);
  });
  ipcMain.handle("durable-workflow:start", (_, input) => {
    calls.start.push(input);
    if (input.projectRoot === contractRoot) {
      if (calls.start.length === 1) throw new Error("Test interruption before the start response");
      contractStarted = true;
      return ok({ controlPlane: { state: "ready" }, instance: contractInstance });
    }
    return { ok: false, code: "workflow-start-confirmation-required", message: "Activation requires the customer card." };
  });
  ipcMain.handle("durable-workflow:start-proposals", (_, input) => ok(input.projectRoot === emptyRoot
    ? [activationA, activationB, ...(importedOnDisk ? [activationThird] : [])]
    : []));
  ipcMain.handle("durable-workflow:start-proposal-revoke", (_, input) => {
    calls.revoke.push(input);
    assert.deepEqual(input, { projectRoot: emptyRoot, activationId: activationThird.activationId, requestId: activationThird.requestId });
    activationThird.state = "revoked";
    activationThird.decision = { action: "revoke", source: "customer", at: "2026-11-17T03:36:00.000Z" };
    return ok(activationThird);
  });
  ipcMain.handle("session:operator-response", (_, input) => {
    calls.operator.push(input);
    if (input.id === requestId) {
      instance.approval.status = "reject";
      instance.status = "stopped";
    }
    if (input.id === activationA.requestId) {
      assert.deepEqual(input.decision, { kind: "choice", selected: ["approve-workflow-start"] });
      activationA.state = "approved";
      activationA.decision = { action: "approve", source: "customer", at: "2026-11-17T03:34:00.000Z" };
      activationA.startup = { state: "waiting" };
    }
    if (input.id === activationB.requestId) {
      assert.deepEqual(input.decision, { kind: "choice", selected: ["reject-workflow-start"] });
      activationB.state = "rejected";
      activationB.decision = { action: "reject", source: "customer", at: "2026-11-17T03:35:00.000Z" };
    }
    return { ok: true };
  });
  ipcMain.handle("durable-workflow:delivery-read", async (_, input) => {
    calls.readDelivery.push(input);
    if (failRead) return { ok: false, code: "workflow-delivery-not-found", message: "Test read failure" };
    await pauseRead;
    return ok({ delivery, viewToken: "test-view-token" });
  });
  ipcMain.handle("durable-workflow:delivery-acknowledge", async (event, input) => {
    calls.ackDelivery.push(input);
    assert.equal(await event.sender.executeJavaScript(`Boolean(
      document.querySelector("[data-delivery-explanation]")?.getClientRects().length &&
      document.querySelector("[data-delivery-explanation]").textContent.includes("${delivery.mergeOid}") &&
      document.querySelector("[data-delivery-accepted-missing-evidence]")?.getClientRects().length
    )`), true);
    if (failAck) return { ok: false, code: "workflow-operation-failed", message: "Test acknowledgment failure" };
    await ackGate.promise;
    delivery.state = "delivered";
    delivery.deliveredAt = "2026-11-17T04:05:00.000Z";
    return ok(deliverySummary());
  });

  const run = async () => {
    await app.whenReady();
    const window = new BrowserWindow({
      show: false,
      width: 1100,
      height: 800,
      webPreferences: {
        preload: join(repo, "app/preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false,
      },
    });
    const page = window.webContents;
    const js = <T>(script: string): Promise<T> => page.executeJavaScript(script);
    const waitFor = async (expression: string) => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        if (await js(expression)) return;
        await delay(35);
      }
      assert.fail(`Renderer condition not met: ${expression}`);
    };
    const click = async (selector: string) => {
      const element = `document.querySelector(${JSON.stringify(selector)})`;
      await waitFor(`${element} && !${element}.disabled`);
      await js(`${element}.click()`);
    };
    const panel = 'document.querySelector("[data-durable-workflow]")';
    const includes = (text: string) => waitFor(`${panel}?.textContent.includes(${JSON.stringify(text)})`);
    const buttons = `Array.from(${panel}.querySelectorAll("button"))`;
    const button = (text: string) => `${buttons}.find(button => button.textContent.trim() === ${JSON.stringify(text)})`;
    const clickButton = async (text: string) => {
      const element = button(text);
      await waitFor(`${element} && !${element}.disabled`);
      await js(`${element}.click()`);
    };
    const select = async (file: string) => {
      await waitFor(`Array.from(${panel}.querySelector("select")?.options ?? []).some(option => option.value === ${JSON.stringify(file)})`);
      await js(`{
        const select = ${panel}.querySelector("select");
        select.value = ${JSON.stringify(file)};
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }`);
    };
    const openDefinitions = () => click("[data-workflow-definitions] > summary");
    const proposalElement = (record: DesktopWorkflowStartProposal) =>
      `document.querySelector('[data-workflow-start-proposal="${record.activationId}"]')`;
    const proposalState = (record: DesktopWorkflowStartProposal, state: string) =>
      waitFor(`${proposalElement(record)}?.dataset.proposalState === ${JSON.stringify(state)}`);
    const presentActivation = (record: DesktopWorkflowStartProposal) => page.send("session:operator-request", {
      id: record.requestId, projectRoot: emptyRoot, roleId: "chief",
      request: {
        kind: "choice", cardKind: "workflow-start", application: true,
        title: "Confirm workflow activation",
        preview: [record.requirement.text, record.reason, record.definition.name, record.definition.digest].join("\n"),
        options: [{ id: "approve-workflow-start", label: "Confirm activation" }, { id: "reject-workflow-start", label: "Do not activate" }],
      },
    });
    const pickProject = async () => {
      await openProjectInCurrentWindow(click, js);
      await waitFor(`document.getElementById("project-path").textContent === ${JSON.stringify(pickedRoot)}`);
      await click("#tab-tasks");
      await includes("Durable workflow prototype");
    };
    const findInstance = async (id: string) => {
      await js(`{
        const field = document.querySelector('form[aria-label="Find instance"] input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(id)});
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }`);
      await clickButton("Find instance");
      await includes(id);
    };

    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await pickProject();
    assert.equal(calls.projection.length, 0);
    assert.equal(calls.list.length, 0);
    await click("[data-durable-workflow] > summary");
    await includes("This project has no durable workflow instance.");
    await includes("This project has no activation proposals.");
    assert.equal(calls.list.length, 0);
    assert.equal(await js(`${panel}.querySelectorAll('textarea, input[type="checkbox"]').length`), 0);

    await openDefinitions();
    await select("project:bad.yaml");
    await includes("$.steps.impact.on");
    await clickButton("Validate YAML");
    await includes("Missing outcome branch");
    assert.equal(await js(`Boolean(${button("Start instance")})`), false);
    assert.equal(calls.start.length, 0);

    await select("preset:path-b.yaml");
    await clickButton("Validate YAML");
    await includes("Definition validated");
    await includes(digest);
    hasInstance = true;
    await includes(instanceId);
    assert.equal(calls.start.length, 0);
    assert.deepEqual(calls.validation, [
      { projectRoot: root, definitionId: invalid.id, source: "project", expectedDigest: undefined },
      { projectRoot: root, definitionId: definition.id, source: "preset", expectedDigest: digest },
    ]);
    await includes(requestId);
    await includes("B4 customer approval and local merge");
    await includes("Awaiting customer decision");

    connected = false;
    await includes("Port unavailable");
    await includes("Waiting for the local engine");
    await includes("Waiting to reconnect");
    assert.equal(calls.start.length, 0);
    connected = true;
    await waitFor(`!${panel}.textContent.includes("Port unavailable")`);
    assert.equal(calls.start.length, 0);

    page.send("session:operator-request", {
      id: requestId, projectRoot: root, roleId: "chief",
      request: { kind: "choice", title: "Release to main", cardKind: "merge-main", application: true,
        options: [
          { id: "approve-merge-main", label: "Approve merge" },
          { id: "reject-merge-main", label: "Reject merge" },
        ] },
    });
    await click("#decision-dialog .dd-later");
    assert.equal(calls.operator.length, 0);
    await clickButton("Open release approval card");
    await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(requestId)}`);
    await click("#decision-dialog .dd-reject");
    await includes("Customer rejected");
    assert.deepEqual(calls.operator, [{ id: requestId, decision: { kind: "choice", selected: ["reject-merge-main"] } }]);

    // A fresh renderer still queries the existing instance and release note.
    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await includes(instanceId);
    assert.equal(await js(`${panel}.querySelector('input[type="checkbox"]') === null`), true);
    assert.equal(calls.list.length, 1);
    assert.equal(calls.start.length, 0);

    const recoverySection = 'document.querySelector("[data-durable-recovery]")';
    assert.equal(await js(`Boolean(${recoverySection})`), false);
    await findInstance(blockedInstanceId);
    await clickButton("Resume evidence report");
    await clickButton("Cancel");
    assert.equal(calls.recover.length, 0);
    await clickButton("Resume evidence report");
    await clickButton("Confirm recovery");
    await includes("Workspace is occupied");

    const pendingRecovery = Promise.withResolvers<void>();
    pauseRecovery = pendingRecovery.promise;
    await clickButton("Resume evidence report");
    await waitFor(`Boolean(${button("Confirm recovery")})`);
    await js(`{ const confirm = ${button("Confirm recovery")}; confirm.click(); confirm.click(); }`);
    await includes("Starting recovery");
    await findInstance(instanceId);
    await waitFor(`!${recoverySection}`);
    pendingRecovery.resolve();
    pauseRecovery = undefined;
    await findInstance(blockedInstanceId);
    assert.equal(calls.recover.length, 2);
    assert.equal(await js(`${panel}.textContent.includes("A stale recovery result")`), false);

    failRecovery = false;
    await clickButton("Resume evidence report");
    await clickButton("Confirm recovery");
    await includes("Original evidence task resumed");
    assert.equal(await js(`${recoverySection}.dataset.durableRecovery`), "running");
    assert.equal(await js(`Boolean(${button("Resume evidence report")})`), false);
    assert.equal(calls.recover.length, 3);

    await findInstance(closedInstanceId);
    await click("[data-durable-scope-decision] > summary");
    for (const text of [
      decision.kind, decision.id, decision.b3Request.key, decision.b3Request.sourceTaskId,
      decision.b1Report.path, decision.baseline.oid, decision.candidateSource, decision.reason, "module-owner",
    ]) await includes(text);
    const deliverySection = 'document.querySelector("[data-durable-delivery]")';
    const receiptState = (state: string) => waitFor(`${deliverySection}?.dataset.deliveryState === ${JSON.stringify(state)}`);
    await receiptState("pending");
    assert.equal(await js('Boolean(document.querySelector("[data-delivery-explanation]"))'), false);
    assert.equal(calls.readDelivery.length, 0);
    assert.equal(calls.ackDelivery.length, 0);

    // Collapsing the panel during the read leaves the persisted receipt pending.
    const collapsedRead = Promise.withResolvers<void>();
    pauseRead = collapsedRead.promise;
    await clickButton("View delivery explanation");
    await click("[data-durable-workflow] > summary");
    await waitFor(`!${panel}.open`);
    collapsedRead.resolve();
    pauseRead = undefined;
    await delay(100);
    assert.equal(calls.ackDelivery.length, 0);
    await click("[data-durable-workflow] > summary");
    await receiptState("pending");

    // Changing the projected instance invalidates its outstanding read before rendering.
    const switchedRead = Promise.withResolvers<void>();
    pauseRead = switchedRead.promise;
    await clickButton("View delivery explanation");
    await findInstance(instanceId);
    await waitFor(`!${deliverySection}`);
    switchedRead.resolve();
    pauseRead = undefined;
    await findInstance(closedInstanceId);
    await receiptState("pending");
    assert.equal(calls.ackDelivery.length, 0);

    failRead = true;
    await clickButton("View delivery explanation");
    await includes("Test read failure");
    assert.equal(calls.ackDelivery.length, 0);
    failRead = false;
    await clickButton("View delivery explanation");
    await includes("Test acknowledgment failure");
    await receiptState("pending");
    await includes(delivery.mergeOid);
    await includes("Runtime behavior has not been independently verified.");
    await includes("docs/reports/tests.md");
    const acceptedSection = 'document.querySelector("[data-delivery-accepted-missing-evidence]")';
    assert.equal(await js(`${acceptedSection}.querySelector("h3").textContent`), "Customer accepted as unverified");
    const acceptedRows = await js<string[]>(`Array.from(${acceptedSection}.querySelectorAll("li"), row => row.textContent)`);
    assert.equal(acceptedRows.length, acceptedMissingEvidence.length);
    for (const [index, item] of acceptedMissingEvidence.entries()) {
      for (const detail of [item.requirementId, item.behavior, item.source, item.reason, item.impact,
        item.decisionKey, ...item.paths, ...item.existingEvidenceIds]) assert.ok(acceptedRows[index]?.includes(detail));
    }
    assert.equal(calls.ackDelivery.length, 1);
    failAck = false;
    await clickButton("Retry delivery acknowledgment");
    await receiptState("pending");
    ackGate.resolve();
    await receiptState("delivered");
    assert.deepEqual(calls.ackDelivery, Array.from({ length: 2 }, () => ({
      projectRoot: root, instanceId: closedInstanceId, deliveryId, viewToken: "test-view-token",
    })));
    page.send("preferences:locale-changed", { locale: "zh-CN" });
    await waitFor(`${acceptedSection}?.querySelector("h3").textContent === "客户接受未验证"`);
    assert.equal(calls.ackDelivery.length, 2);
    page.send("preferences:locale-changed", { locale: "en-US" });
    await waitFor(`${acceptedSection}?.querySelector("h3").textContent === "Customer accepted as unverified"`);
    await clickButton("Close");
    await clickButton("View delivery explanation");
    await includes(delivery.mergeOid);
    assert.equal(calls.ackDelivery.length, 2);

    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await findInstance(closedInstanceId);
    await receiptState("delivered");
    assert.equal(await js('Boolean(document.querySelector("[data-delivery-explanation]"))'), false);
    assert.equal(calls.ackDelivery.length, 2);

    const projectRead = Promise.withResolvers<void>();
    pauseRead = projectRead.promise;
    await clickButton("View delivery explanation");
    await click("#drawer-close");
    pickedRoot = otherRoot;
    await pickProject();
    projectRead.resolve();
    pauseRead = undefined;
    await click("[data-durable-workflow] > summary");
    await includes("This project has no durable workflow instance.");
    assert.equal(await js(`${panel}.textContent.includes(${JSON.stringify(instanceId)})`), false);
    assert.equal(await js('Boolean(document.querySelector("[data-delivery-explanation]"))'), false);
    assert.equal(calls.ackDelivery.length, 2);
    assert.equal(calls.list.length, 1);
    assert.equal(calls.start.length, 0);

    await click("#drawer-close");
    pickedRoot = emptyRoot;
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await openDefinitions();
    await select("preset:path-a.yaml");
    await includes(presetA.name);
    await includes(definition.name);
    await includes("Bundled preset");
    await clickButton("Validate YAML");
    await includes("Definition validated");
    assert.equal(calls.copy.length, 0);
    assert.equal(calls.import.length, 0);
    assert.equal(emptyInstance, undefined);
    assert.deepEqual(calls.validation.at(-1), {
      projectRoot: emptyRoot, definitionId: presetA.id, source: "preset", expectedDigest: presetA.digest,
    });
    await proposalState(activationA, "pending");
    await click(`[data-workflow-start-proposal="${activationA.activationId}"] > summary`);
    for (const value of [activationA.requirement.text, activationA.reason, activationA.definition.digest, activationA.requestId]) {
      await includes(value);
    }
    presentActivation(activationA);
    await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(activationA.requestId)}`);
    assert.equal(await js('document.querySelector("#decision-dialog .dd-submit").disabled'), true);
    assert.equal(await js('document.querySelector("#decision-dialog input:checked") === null'), true);
    await click("#decision-dialog .dd-later");
    await proposalState(activationA, "pending");
    assert.equal(calls.operator.length, 1);

    await click("#drawer-close");
    pickedRoot = otherRoot;
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await includes("This project has no activation proposals.");
    assert.equal(await js(`Boolean(${proposalElement(activationA)})`), false);
    await click("#drawer-close");
    pickedRoot = emptyRoot;
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await proposalState(activationA, "pending");
    page.send("session:operator-queued", { id: activationB.requestId, projectRoot: emptyRoot, roleId: "chief" });
    await waitFor(`${proposalElement(activationB)}?.textContent.includes("Queued")`);
    assert.equal(await js(`Array.from(${proposalElement(activationB)}.querySelectorAll("button")).some(button => button.textContent === "Open")`), false);
    presentActivation(activationA);
    await click("#decision-dialog .dd-later");
    await click(`[data-workflow-start-proposal="${activationA.activationId}"] > summary`);
    await clickButton("Open");
    await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(activationA.requestId)}`);
    await click('#decision-dialog input[value="approve-workflow-start"]');
    await click("#decision-dialog .dd-submit");
    await proposalState(activationA, "approved");
    await includes("Approved, awaiting startup");
    assert.equal(emptyInstance, undefined);
    assert.equal(calls.start.length, 0);
    activationA.startup = { state: "blocked", code: "workflow-workspace-busy", message: "Another workflow has the project" };
    await includes("Another workflow has the project");
    emptyInstance = {
      ...instance,
      instanceId: "dw-pre-git-fixture",
      definitionId: presetA.id,
      definitionName: presetA.name,
      definitionVersion: presetA.version,
      definitionDigest: presetA.digest,
      definitionSource: presetA.source,
      schema: 2,
      stepId: "before-baseline",
      stepName: "Before baseline",
      status: "waiting",
      action: "confirm-intent",
      flowId: "flow-pre-git",
      approval: undefined,
      waiting: "Awaiting intent confirmation",
      pendingTasks: [
        { taskId: "task-standards", roleId: "verifier", stepId: "review-work", attempt: 1, state: "reported" },
        { taskId: "task-already-accepted", roleId: "verifier", stepId: "previous", attempt: 1, state: "accepted" },
      ],
    };
    activationA.state = "started";
    activationA.instanceId = "dw-pre-git-fixture";
    activationA.startup = { state: "created" };
    await includes("Instance created, awaiting scheduling");
    await includes("dw-pre-git-fixture");
    await includes("flow-pre-git");
    await includes("Before baseline");
    await includes("Definition schema version");
    await includes("task-standards");
    await includes("Report submitted");
    assert.equal(await js(`${panel}.textContent.includes("task-already-accepted")`), false);
    activationA.startup = { state: "scheduled" };
    await waitFor(`${proposalElement(activationA)}?.dataset.startupState === "scheduled"`);
    presentActivation(activationB);
    await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(activationB.requestId)}`);
    await click("#decision-dialog .dd-reject");
    await proposalState(activationB, "rejected");
    assert.deepEqual(calls.operator.slice(1), [
      { id: activationA.requestId, decision: { kind: "choice", selected: ["approve-workflow-start"] } },
      { id: activationB.requestId, decision: { kind: "choice", selected: ["reject-workflow-start"] } },
    ]);

    // A pre-baseline instance and independent task remain discoverable through the same project entry.
    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await includes("dw-pre-git-fixture");
    await includes("task-standards");
    await proposalState(activationA, "started");
    assert.equal(await js(`${panel}.querySelector('input[type="checkbox"]') === null`), true);
    assert.equal(calls.start.length, 0);

    for (const card of [
      { id: "approval-a3", request: { kind: "confirm", title: "Confirm current intent", cardKind: "intent-confirm" } },
      { id: "approval-a6", request: { kind: "confirm", title: "Confirm current proposal", cardKind: "proposal" } },
      { id: "approval-a10", request: { kind: "choice", title: "Confirm appointments", cardKind: "appointment",
        options: [{ id: "operator", label: "Operations" }], multiple: true } },
    ]) {
      page.send("session:operator-request", { ...card, projectRoot: emptyRoot, roleId: "chief" });
      await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(card.id)}`);
      if (card.request.kind === "choice") {
        await click('#decision-dialog input[value="operator"]');
        await click("#decision-dialog .dd-submit");
      } else {
        await click("#decision-dialog .dd-confirm");
      }
      await waitFor('!document.querySelector("#decision-dialog")');
    }
    assert.deepEqual(calls.operator.slice(3), [
      { id: "approval-a3", decision: { kind: "confirm", confirmed: true } },
      { id: "approval-a6", decision: { kind: "confirm", confirmed: true } },
      { id: "approval-a10", decision: { kind: "choice", selected: ["operator"] } },
    ]);

    const a6Questions = Array.from({ length: 13 }, (_, index) => ({
      id: `question-${index}`, label: `Proposal detail ${index + 1}`, required: index < 12,
      optionIds: Array.from({ length: 4 }, (_, choice) =>
        `answer-${(index * 4 + choice).toString(16).padStart(32, "0")}`),
    }));
    const groupedA6 = {
      kind: "choice", application: true, cardKind: "proposal", multiple: true, title: "Approve proposal details",
      proposalQuestions: a6Questions,
      options: [
        { id: "accept", label: "Approve" }, { id: "revise", label: "Request changes" },
        { id: "reject", label: "Reject proposal" },
        ...a6Questions.flatMap(question => question.optionIds.map((id, index) => ({
          id, label: `Option ${index + 1}`, recommended: index === 0,
        }))),
      ],
    };
    const showGroupedA6 = async (id: string) => {
      page.send("session:operator-request", { id, request: groupedA6, projectRoot: emptyRoot, roleId: "chief" });
      await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(id)}`);
    };
    const answerSelector = (question: number, option: number) =>
      `#decision-dialog input[value="${a6Questions[question]!.optionIds[option]}"]`;
    const a6Submit = 'document.querySelector("#decision-dialog .dd-submit")';
    const a6ResponseIndex = calls.operator.length;
    await showGroupedA6("approval-a6-groups");
    assert.deepEqual(await js(`Array.from(document.querySelectorAll('#decision-dialog fieldset'), group => ({
      radios: group.querySelectorAll('input[type=radio]').length,
      groupNames: Array.from(new Set(Array.from(group.querySelectorAll('input'), input => input.name))),
      checks: group.querySelectorAll('input:checked').length,
    }))`), a6Questions.map(question => ({ radios: 4, groupNames: [`dd-proposal-${question.id}`], checks: 0 })));
    assert.equal(await js(`${a6Submit}.disabled`), true);
    await click(answerSelector(1, 0));
    await click(answerSelector(0, 0));
    await click(answerSelector(0, 2));
    assert.equal(await js(`document.querySelector(${JSON.stringify(answerSelector(0, 0))}).checked`), false);
    assert.equal(await js(`document.querySelector(${JSON.stringify(answerSelector(1, 0))}).checked`), true);
    await click(answerSelector(12, 1));
    await click("#decision-dialog fieldset:last-of-type button");
    assert.equal(await js(`document.querySelector(${JSON.stringify(answerSelector(12, 1))}).checked`), false);
    for (let index = 2; index < 11; index++) await click(answerSelector(index, 3));
    assert.equal(await js(`${a6Submit}.disabled`), true);
    assert.equal(calls.operator.length, a6ResponseIndex);
    await click(answerSelector(11, 3));
    await waitFor(`!${a6Submit}.disabled`);
    await js(`{ const submit = ${a6Submit}; submit.click(); submit.click(); }`);
    await waitFor('!document.querySelector("#decision-dialog")');
    for (const action of ["revise", "reject"]) {
      await showGroupedA6(`approval-a6-groups-${action}`);
      assert.equal(await js(`${a6Submit}.disabled`), true);
      await click(`#decision-dialog button[value="${action}"]`);
      await waitFor('!document.querySelector("#decision-dialog")');
    }
    assert.deepEqual(calls.operator.slice(a6ResponseIndex), [
      { id: "approval-a6-groups", decision: { kind: "choice", selected: ["accept",
        a6Questions[0]!.optionIds[2], a6Questions[1]!.optionIds[0],
        ...a6Questions.slice(2, 12).map(question => question.optionIds[3]),
      ] } },
      { id: "approval-a6-groups-revise", decision: { kind: "choice", selected: ["revise"] } },
      { id: "approval-a6-groups-reject", decision: { kind: "choice", selected: ["reject"] } },
    ]);

    await openDefinitions();
    await select("preset:path-a.yaml");
    await clickButton("Copy preset to project");
    await waitFor(`${panel}.querySelector("select")?.value === "project:path-a.yaml"`);
    await includes("Project YAML");
    assert.equal(calls.copy.length, 1);
    assert.equal(await js(`Array.from(${panel}.querySelector("select").options).some(option => option.value === "preset:path-a.yaml")`), false);
    await clickButton("Validate YAML");
    await includes("Definition validated");
    assert.deepEqual(calls.validation.at(-1), {
      projectRoot: emptyRoot, definitionId: presetA.id, source: "project", expectedDigest: projectVersion.digest,
    });

    projectA = "invalid";
    await click("[data-durable-workflow] .ps-refresh");
    await includes("Invalid project workflow body");
    await includes("$.steps.start");
    assert.equal(await js(`Boolean(${button("Start instance")})`), false);
    assert.equal(await js(`${panel}.querySelector("select").value`), "project:path-a.yaml");
    assert.equal(await js(`Array.from(${panel}.querySelector("select").options).some(option => option.value === "preset:path-a.yaml")`), false);
    projectA = "missing";
    await click("[data-durable-workflow] .ps-refresh");
    await includes("The selected definition is unavailable.");
    assert.equal(await js(`${panel}.querySelector("select").value`), "project:path-a.yaml");
    assert.equal(await js(`Boolean(${button("Start instance")})`), false);

    await clickButton("Import YAML");
    await waitFor(`${button("Import YAML")} && !${button("Import YAML")}.disabled`);
    assert.equal(calls.import.length, 1);
    importMode = "conflict";
    await clickButton("Import YAML");
    await includes("definition-id-conflict");
    assert.equal(calls.start.length, 0);
    importMode = "success";
    await clickButton("Import YAML");
    await includes(imported.name);
    await waitFor(`${panel}.querySelector("select")?.value === "project:third-graph.yaml"`);
    await includes(imported.digest);
    await clickButton("Validate YAML");
    await includes("Definition validated");
    assert.deepEqual(calls.validation.at(-1), {
      projectRoot: emptyRoot, definitionId: imported.id, source: "project", expectedDigest: imported.digest,
    });
    await proposalState(activationThird, "pending");
    await click(`[data-workflow-start-proposal="${activationThird.activationId}"] > summary`);
    await clickButton("Revoke activation proposal");
    await proposalState(activationThird, "revoked");
    assert.equal(calls.revoke.length, 1);
    assert.equal(calls.start.length, 0);
    assert.equal(calls.copy.length, 1);
    assert.equal(calls.import.length, 3);

    pickedRoot = contractRoot;
    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await pickProject();
    await click("[data-durable-workflow] > summary");
    await openDefinitions();
    await waitFor(`${panel}.querySelector("select")?.value === "preset:contract.yaml"`);
    await select("preset:path-b.yaml");
    assert.equal(await js(`Boolean(${button("Start instance")})`), false);
    await select("preset:contract.yaml");
    await waitFor(`${button("Start instance")}?.disabled`);

    const requirement = "  Original request for Planner\nPreserve both lines and spaces.  ";
    const fillTextarea = (selector: string, value: string) => js(`{
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }`);
    await fillTextarea("[data-execution-contract-start] textarea", requirement);
    await clickButton("Start instance");
    await includes("The start result is unknown");
    await clickButton("Retry start");
    await includes(contractInstance.instanceId);
    assert.equal(calls.start.length, 2);
    assert.deepEqual(calls.start[0], calls.start[1]);
    const { requestId: startId, runtime, ...startArgs } = calls.start[0] as Record<string, unknown>;
    assert.ok(typeof startId === "string" && startId.length > 0);
    assert.ok(["pi", "codex", "claude"].includes(String(runtime)));
    assert.deepEqual(startArgs, { projectRoot: contractRoot, definitionId: contractDefinition.id, source: "preset",
      expectedDigest: contractDefinition.digest, text: requirement });
    await includes("Planner · draft-contract");
    assert.equal(await js(`Boolean(${button("Start instance")})`), false);
    const currentMilestone = 'document.querySelector("[data-contract-milestones] [aria-current=step]")?.textContent.trim()';
    await waitFor(`${currentMilestone} === "Execution contract"`);
    assert.equal(await js('document.querySelectorAll("[data-contract-milestones] li").length'), 4);
    for (const [action, milestone] of [
      ["provision-execution-contract-roles", "Team preparation"],
      ["operations-implementation", "Implementation and rework"],
      ["independent-assessment", "Independent review and delivery"],
    ]) {
      contractInstance.action = action!;
      await click("[data-durable-workflow] .ps-refresh");
      await waitFor(`${currentMilestone} === ${JSON.stringify(milestone)}`);
    }
    const contractReview = (id: string) => page.send("session:operator-request", {
      id, projectRoot: contractRoot, roleId: "chief", request: {
        kind: "choice", cardKind: "execution-contract", application: true, sourceRoleId: "application",
        title: "Sign the execution contract", preview: "Application-verified review snapshot",
        options: [
          { id: "approve-execution-contract", label: "Approve contract", recommended: true },
          { id: "revise-execution-contract", label: "Return for revision" },
          { id: "reject-execution-contract", label: "Reject contract" },
        ],
      },
    });
    for (const option of ["approve-execution-contract", "revise-execution-contract", "reject-execution-contract"]) {
      contractReview(option);
      await waitFor(`document.querySelector("#decision-dialog")?.dataset.requestId === ${JSON.stringify(option)}`);
      assert.equal(await js('document.querySelectorAll("#decision-dialog input[type=radio]:checked").length'), 0);
      await click(`#decision-dialog input[value="${option}"]`);
      await click('#decision-dialog .dd-submit:not(.dd-reply-submit)');
      await waitFor('!document.querySelector("#decision-dialog")');
      assert.deepEqual(calls.operator.at(-1), { id: option, decision: { kind: "choice", selected: [option] } });
    }
    contractReview("contract-revision-feedback");
    await waitFor('document.querySelector("#decision-dialog")?.dataset.requestId === "contract-revision-feedback"');
    const feedback = "Use the original target platform.\nKeep the explicit write scope.";
    await fillTextarea("#dd-reply", feedback);
    await click("#decision-dialog .dd-reply-submit");
    await waitFor('!document.querySelector("#decision-dialog")');
    assert.deepEqual(calls.operator.at(-1), { id: "contract-revision-feedback", decision: { kind: "reply", text: feedback } });
    window.destroy();
    console.log("Durable workflow renderer scenarios passed");
  };

  void run().then(() => app.exit(0), (error) => {
    console.error(error);
    app.exit(1);
  });
}
