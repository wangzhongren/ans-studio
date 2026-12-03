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
import type { DirectDeliveryView } from "../../app/renderer/src/lib/platform.ts";

const here = fileURLToPath(import.meta.url);
const repo = fileURLToPath(new URL("../../", import.meta.url));
const root = join(tmpdir(), "ans-durable-fixture");
const otherRoot = join(tmpdir(), "ans-ordinary-fixture");
const emptyRoot = join(tmpdir(), "ans-unversioned-workflow-fixture");
const contractRoot = join(tmpdir(), "ans-execution-contract-fixture");
const instanceId = "dw-renderer-fixture";
const requestId = "release-renderer-fixture";
const closedInstanceId = "dw-closed-fixture";
const deliveryId = "delivery-renderer-fixture";
const digest = "a".repeat(64);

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
    assert.match(direct, /directDeliveryRead\(\{ projectRoot \}\)/);
    assert.match(direct, /deliveryId: delivery\.id, approvalId: approval\.id/);
    assert.match(composer, /bridge.directDeliveryStart\(\{\s*projectRoot, runtime, requestId, requirement: rawDraft/);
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
    for (const method of ["directDeliveryStart", "directDeliveryRead", "directDeliveryRetry", "directDeliveryDecide"]) {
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

  test("built renderer sends planning chat to direct delivery and settles its approvals", {
    skip: process.env.ANS_DIRECT_RENDERER_SMOKE !== "1",
  }, async () => {
    const electron = (await import("electron")).default as unknown as string;
    const profile = await mkdtemp(join(tmpdir(), "ans-direct-ui-"));
    try {
      const output = await promisify(execFile)(electron, [here, profile, "direct"], {
        cwd: repo,
        timeout: 40_000,
        windowsHide: true,
      });
      assert.match(output.stdout, /Direct delivery renderer scenarios passed/);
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
} else if (process.argv[3] === "direct") {
  const { app, BrowserWindow, ipcMain } = await import("electron");
  app.setPath("userData", process.argv[2]!);
  const ok = <T>(value: T) => ({ ok: true, value });
  let view: DirectDeliveryView | null = null;
  let pickedRoot = root;
  let heldStatusRead: { began: () => void; result: Promise<DirectDeliveryView | null> } | undefined;
  let legacyCalls = 0;
  const starts: { requirement: string; requestId: string; projectRoot: string; runtime: "claude" }[] = [];
  const decisions: Record<string, unknown>[] = [];
  const candidateDigest = "e".repeat(64);
  const inputs: { id: string; text: string }[] = [];
  const original = "  做一个本地 CSV 报表工具。\n按月份汇总销售数据，并保留原始文件。  ";
  const supplement = "没有交易记录的月份也要显示，金额记为 0。";
  ipcMain.handle("app:pick-project", () => pickedRoot);
  ipcMain.handle("app:list-project", (_, { projectRoot }) => ({
    projectRoot, primaryRoleId: "chief", hasRoles: true, governanceModel: "trio",
    roles: [
      { roleId: "chief", displayName: "规划", builtIn: true, governanceFunction: "chief" },
      { roleId: "convener", displayName: "执行", builtIn: true, governanceFunction: "schedule" },
      { roleId: "verifier", displayName: "验收", builtIn: true, governanceFunction: "verification" },
    ],
  }));
  ipcMain.handle("preferences:get", () => ({ version: 1, locale: "en-US", supported: ["zh-CN", "en-US"] }));
  ipcMain.handle("session:open", (_, { projectRoot, runtime }) => ({ ok: true, projectRoot, runtime }));
  ipcMain.handle("session:history-get", (_, request) => ({ ...request, rows: [] }));
  ipcMain.handle("runtime-config:get", (_, { runtime }) => ({ runtime, fields: [], missingKeys: [], revision: 0, application: "current" }));
  ipcMain.handle("shell:judge-get", () => ({ version: 1, ok: true, enabled: false, available: true, revision: 0, paused: false }));
  ipcMain.handle("decision:judge-get", () => ({ version: 1, ok: true, enabled: false, available: true, revision: 0 }));
  ipcMain.handle("tasks:list", () => ({ tasks: [] }));
  ipcMain.handle("roles:activity-log", () => ({ ok: true, text: "" }));
  for (const channel of ["app:recovery-state", "app:recovery-ready", "app:renderer-diagnostic", "window:is-maximized",
    "session:role-states", "session:live", "session:live-views", "network:get-state",
    "background-tasks:list"]) ipcMain.handle(channel, () => ({}));
  for (const channel of ["durable-workflow:list", "durable-workflow:start", "session:send"]) {
    ipcMain.handle(channel, () => { legacyCalls += 1; return ok(null); });
  }
  ipcMain.handle("ans:directDeliveryRead", async (_, request) => {
    if (request.projectRoot === otherRoot) return ok(null);
    assert.equal(request.projectRoot, root);
    if (heldStatusRead) {
      const hold = heldStatusRead;
      hold.began();
      return ok(await hold.result);
    }
    return ok(view);
  });
  ipcMain.handle("ans:directDeliveryStart", (_, request) => {
    assert.equal(request.projectRoot, root);
    starts.push(request);
    if (!inputs.some((input) => input.id === request.requestId)) inputs.push({ id: request.requestId, text: request.requirement });
    view = { id: "delivery-ui", requirement: original, inputs, runtime: request.runtime,
      jobs: [{ id: "plan-task", role: "规划", title: "Draft the contract", status: "done" }],
      approval: { id: "contract-ui", kind: "contract", summary: "Approve the current contract", details: "Worker may write src/report.ts",
        options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise", requiresDetail: true }] } };
    if (starts.length === 1) throw new Error("Response interrupted after recording");
    return ok(view);
  });
  ipcMain.handle("ans:directDeliveryDecide", (_, request) => {
    assert.equal(request.projectRoot, root);
    decisions.push(request);
    assert.ok(view?.approval);
    assert.equal(request.approvalId, view.approval.id);
    if (request.approvalId === "contract-ui") {
      view.approval = { id: "format-repair-ui", kind: "issue", summary: "The contract format needs repair",
        options: [{ id: "repair-plan", label: "Repair the same contract" }, { id: "cancel", label: "End delivery" }] };
    } else if (request.approvalId === "issue-ui") {
      view.approval = { id: "delivery-ui-approval", kind: "delivery", summary: "Acceptance passed", details: "Candidate " + candidateDigest,
        options: [{ id: "approve", label: "Approve delivery" }] };
    } else {
      delete view.approval;
      view.receipt = { digest: candidateDigest, summary: "Written back and delivered", files: ["src/report.ts"] };
    }
    return ok(view);
  });

  const run = async () => {
    await app.whenReady();
    const window = new BrowserWindow({ show: false,
      webPreferences: { preload: join(repo, "app/preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    const js = <T>(script: string): Promise<T> => window.webContents.executeJavaScript(script);
    const waitFor = async (expression: string) => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        if (await js(expression)) return;
        await delay(35);
      }
      const state = await js(`Object.fromEntries(['#chat-role', '#chat .chat-empty h2', '#chat .sys-loading',
        '#runtime-config-notice', '#context-state'].map(selector => [selector, document.querySelector(selector)?.textContent]))`);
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
    await window.loadFile(join(repo, "app/renderer/dist/index.html"));
    await click("#btn-import");
    await waitFor(`document.querySelector('#project-path')?.textContent === ${JSON.stringify(root)}
      && !document.querySelector('#inp-message')?.disabled && typeof window.desktop.directDeliveryStart === 'function'`);
    for (const [roleId, label] of [["chief", "规划"], ["convener", "执行"], ["verifier", "验收"]]) {
      await waitFor(`document.querySelector('[data-role-id="${roleId}"]')?.textContent.includes(${JSON.stringify(label)})`);
    }
    assert.equal(await js("document.querySelector('#version-change, #trunk-upgrade')"), null);
    await waitFor(`document.querySelector('#chat .chat-empty h2')?.textContent === 'What would you like to do in this project?'
      && !document.querySelector('#runtime-config-notice:not([hidden]), #chat .sys-loading, #context-state')`);
    await click("#btn-start-primary");
    assert.equal(await js("document.activeElement?.id"), "inp-message");
    await send(original);
    await waitFor(`document.querySelector('#composer-demo-status')?.textContent.includes('Response interrupted after recording')`);
    assert.equal(await js("document.querySelector('#inp-message').value"), original);
    assert.equal(await js("document.querySelectorAll('#chat .msg-user').length"), 0);
    await send();
    await waitFor("document.querySelector('#inp-message')?.value === '' && document.querySelectorAll('#chat .msg-user').length === 1");
    assert.equal(await js("document.querySelector('#chat .chat-empty')"), null);
    assert.deepEqual(starts[0], starts[1]);
    assert.equal(starts[0]?.requirement, original);
    await send(supplement);
    await waitFor("document.querySelector('#inp-message')?.value === '' && document.querySelectorAll('#chat .msg-user').length === 2");
    assert.notEqual(starts[2]?.requestId, starts[1]?.requestId);
    assert.equal(starts[2]?.requirement, supplement);

    const badge = "document.querySelector('#direct-worker-status')";
    const executionRow = `document.querySelector('#role-tree [data-role-id="convener"]')`;
    assert.equal(await js(`Boolean(${badge})`), false);
    assert.equal(await js(`${executionRow}?.hasAttribute('data-active-workers')`), false);
    assert.equal(await js(`${executionRow}?.querySelector('.ti-power, .ti-builtin')`), null);
    assert.match(await js<string>(`${executionRow}.getAttribute('title')`), /Assigns work.*approved contract/);
    assert.ok(view);
    const firstWorker = { id: "worker-terminal", role: "terminal-owner" };
    const secondWorker = { id: "worker-report", role: "report-owner" };
    view.activeWorkers = [firstWorker];
    await waitFor(`${executionRow}?.dataset.activeWorkers === '1' && ${executionRow}.dataset.status === 'working'
      && ${executionRow}.getAttribute('aria-label').includes('1 worker running')
      && !${executionRow}.classList.contains('active') && document.querySelector('#tab-tasks').getAttribute('aria-expanded') === 'false'`);
    assert.equal(await js(`Boolean(${badge})`), false, "Planning does not show worker activity in its header");
    assert.equal(await js(`document.querySelectorAll('#role-tree [data-active-workers]').length`), 1);
    await click('[data-role-id="convener"]');
    await waitFor(`${badge}?.textContent.includes('1 worker running') && ${badge}.textContent.includes('terminal-owner')
      && ${badge}.getAttribute('aria-expanded') === 'false' && document.querySelector('#chat-role')?.textContent === '执行'`);
    await click('[data-role-id="verifier"]');
    await waitFor(`document.querySelector('#chat-role')?.textContent === '验收' && !${badge}
      && ${executionRow}?.getAttribute('data-active-workers') === '1'`);
    await click('[data-role-id="convener"]');
    await waitFor(`document.querySelector('#chat-role')?.textContent === '执行' && Boolean(${badge})`);
    view.activeWorkers = [firstWorker, secondWorker];
    await waitFor(`${badge}?.textContent.includes('2 workers running') && ${badge}.textContent.includes('report-owner')
      && ${executionRow}?.getAttribute('data-active-workers') === '2'`);
    view.activeWorkers = [{ ...firstWorker, role: "CSV 核心" }, { ...secondWorker, role: "命令行" }];
    window.webContents.send("preferences:locale-changed", { locale: "zh-CN" });
    await waitFor(`${badge}?.textContent.includes('2 名 Worker 工作中')
      && ${badge}.querySelector('.direct-worker-status-names')?.textContent === 'CSV 核心、命令行'
      && ${executionRow}?.getAttribute('aria-label').includes('2 名 Worker 工作中')`);
    assert.match(await js<string>(`${executionRow}.getAttribute('title')`), /按获批契约派发工单/);
    const visualDir = process.env.ANS_DIRECT_WORKER_VISUAL_DIR;
    if (visualDir) await mkdir(visualDir, { recursive: true });
    const capture = async (name: string) => {
      if (!visualDir) return;
      await delay(275);
      await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      const screenshot = await window.webContents.capturePage();
      await writeFile(join(visualDir, `${name}.png`), screenshot.toPNG());
    };
    await waitFor("!document.querySelector('#chat .sys-loading, #runtime-config-notice:not([hidden]), #context-state')");
    for (const [label, width] of [["narrow", 650], ["wide", 1160]] as const) {
      window.setContentSize(width, 660);
      await waitFor(`window.innerWidth === ${width}`);
      const measurements = await js<{ engineVisible: boolean; workerFits: boolean; toolsAbove: boolean }>(`(() => {
        const engine = ${executionRow}.querySelector('.ti-runtime');
        const chip = ${executionRow}.querySelector('.ti-status');
        const rail = document.querySelector('.col-mid').getBoundingClientRect();
        const status = ${badge}.getBoundingClientRect();
        const tools = document.querySelector('.session-actions').getBoundingClientRect();
        return { engineVisible: engine.textContent === 'Claude' && engine.scrollWidth <= engine.clientWidth,
          workerFits: status.left >= rail.left && status.right <= rail.right && chip.scrollWidth <= chip.clientWidth,
          toolsAbove: tools.bottom <= status.top };
      })()`);
      assert.deepEqual(measurements, { engineVisible: true, workerFits: true, toolsAbove: true }, label);
      await capture(`execution-workbench-zh-${label}`);
    }
    await click("#direct-worker-status");
    await waitFor(`${badge}?.getAttribute('aria-expanded') === 'true' && !!document.querySelector('.direct-delivery')`);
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
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await waitFor(`${badge}?.getAttribute('aria-expanded') === 'false'`);
    if (visualDir) {
      await click('[data-role-id="chief"]');
      await waitFor(`document.querySelector('#chat-role')?.textContent === '规划'
        && document.querySelectorAll('#chat .msg-user').length === 2 && !document.querySelector('#chat .sys-loading')
        && document.querySelector('#right-drawer[data-open="false"][aria-hidden="true"]')`);
      await capture("planning-workbench-zh-wide");
      await click('[data-role-id="convener"]');
    }
    window.webContents.send("preferences:locale-changed", { locale: "en-US" });
    view.activeWorkers = [secondWorker];
    await waitFor(`${badge}?.textContent.includes('1 worker running') && !${badge}.textContent.includes('terminal-owner')`);
    view.activeWorkers = [];
    await waitFor(`!${badge} && !${executionRow}?.hasAttribute('data-active-workers') && ${executionRow}?.dataset.status !== 'working'`);

    await click("#tab-tasks");
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('Worker may write src/report.ts')`);
    assert.equal(await js(`document.querySelector('[data-durable-workflow]')`), null);
    assert.equal(await js(`document.querySelector('.direct-delivery-approval button[type=submit]').disabled`), true);
    await click('.direct-delivery-approval input[value="approve"]');
    await click('.direct-delivery-approval button[type="submit"]');
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('The contract format needs repair')`);
    const delegatedReason = "The acceptance ID can be corrected in place without changing the scope.";
    assert.ok(view);
    view.lastDecision = { id: "format-repair-ui", actor: "delegated", label: "Repair the same contract", detail: delegatedReason };
    view.approval = { id: "issue-ui", kind: "issue", summary: "A clarification is needed",
      options: [{ id: "retry", label: "Retry" }, { id: "reply", label: "Write a reply", requiresDetail: true }] };
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('A clarification is needed')`);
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
    await click('.direct-delivery-approval input[value="approve"]');
    await click('.direct-delivery-approval button[type="submit"]');
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('Written back and delivered')`);
    await waitFor(`document.querySelector('.direct-delivery')?.textContent.includes('${candidateDigest}')`);
    assert.equal(await js("document.querySelectorAll('.direct-delivery textarea').length"), 0);
    assert.deepEqual(decisions, [
      { projectRoot: root, deliveryId: "delivery-ui", approvalId: "contract-ui", option: "approve" },
      { projectRoot: root, deliveryId: "delivery-ui", approvalId: "issue-ui", option: "reply", detail },
      { projectRoot: root, deliveryId: "delivery-ui", approvalId: "delivery-ui-approval", option: "approve" },
    ]);
    assert.equal(legacyCalls, 0);

    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    const started = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<DirectDeliveryView | null>();
    heldStatusRead = { began: started.resolve, result: reply.promise };
    await started.promise;
    pickedRoot = otherRoot;
    await click("#btn-import");
    await waitFor(`document.querySelector('#project-path')?.textContent === ${JSON.stringify(otherRoot)}`);
    await click('[data-role-id="convener"]');
    await waitFor("document.querySelector('#chat-role')?.textContent === '执行'");
    reply.resolve({ ...view, receipt: undefined, activeWorkers: [firstWorker] });
    await delay(150);
    assert.equal(await js(`Boolean(${badge})`), false, "a previous project's delayed response cannot restore its workers");
    assert.equal(await js(`${executionRow}?.hasAttribute('data-active-workers')`), false, "the new project's execution row stays idle");
    window.destroy();
    console.log("Direct delivery renderer scenarios passed");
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
      await click("#btn-import");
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
