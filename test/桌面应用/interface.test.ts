// test/桌面应用/interface.test.ts
// 2026-10-29 客户真机缺陷的桌面 Interface 钉子：
//   ① BUG-2 开关持久化：`setShellJudgeEnabled` / `setDecisionJudgeEnabled` 写应用偏好
//      （`<userData>/ans/preferences.json`），渲染重载（同一主进程开关实例）不再复位，
//      新启动按持久值恢复；非法输入不改状态、`available` 语义不变；写盘不可用时开关仍在本次会话生效。
//   ② 角色状态重放：`requestRoleStates()`（`session:role-states`）把全部在场会话的忙/闲快照经
//      既有 `emitRoleState` 通道重推——晚订阅（界面重载/项目刚导入）的渲染侧不再丢失「工作中」。
//   ③ 接线源码钉：main.ts handler / preload 桥 / 渲染侧主动拉取 / platform 类型（跨层契约）。
// 只跑主进程侧纯逻辑 + 假会话句柄；不启动 Electron、不触网、不写真实 userData。

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, request as httpRequest } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { DesktopDirectDelivery, type DirectDeliveryProjectPorts } from "../../app/desktop/direct-delivery.ts";
import { createExternalAiAccess, createExternalAiLaunchEndpoint } from "../../app/desktop/external-ai-access.ts";
import { createExternalAiLaunchAccess, returnLaunchEndpoint } from "../../app/desktop/external-ai-launch-access.ts";
import { externalAiModePath, externalAiWorkspaceIdentity, isExternalAiLaunchPlatform, isProjectApprovalDirectory, launchDigest, launchInstallation, launchProjectId, launchPublicKey,
  launchRequestPath, openLaunchEndpoint, openLaunchProjects, launchRegistryPath, openProjectApprovalDecision, packagedLaunchBridgePath, privateLaunchDirectory,
  randomLaunchCredential, readExternalAiMode, readLaunchRegistry, readLaunchRegistryWithRetry, sameLaunchPath, signClientLaunchRequest, signLaunchRequest,
  signProjectApprovalRequest } from "../../app/desktop/external-ai-launch-protocol.ts";
import { createDirectFilePort, directFileDeliveryDigest } from "../../app/desktop/direct-delivery-files.ts";
import {
  createDesktopInterface,
  createShellJudgeSwitch,
  desktopProjectExecutionInventory,
  type DesktopInterface,
} from "../../app/desktop/interface.ts";
import { buildProjectConfig } from "../../app/desktop/project.ts";
import { createProjectWindowRegistry } from "../../app/desktop/project-windows.ts";
import { createMcpWorkbench, type McpWorkbenchOwner } from "../../app/desktop/mcp-workbench.ts";
import { persistProjectRuntime } from "../../app/desktop/runtime-resolution.ts";
import { BLOCKED_SCOPE_REPLY_COMMAND } from "../../app/desktop/durable-blocked-routing.ts";
import type { DesktopDurableWorkflow } from "../../app/desktop/durable-workflow.ts";
import {
  createPreferencesService,
  preferencesFilePath,
  readPreferences,
} from "../../app/desktop/preferences.ts";
import type { RoleSessionHandle } from "../../src/pipeline/orchestration/run-role.ts";
import { inspectRoleSessionOpenFailure, recheckRoleSessionOpenFailure } from "../../src/pipeline/orchestration/run-role.ts";
import { candidateProofs, criterionFingerprints, readPlan, receiptDigest } from "../../src/pipeline/orchestration/direct-delivery.ts";
import { createDirectDeliveryLedger } from "../../src/provider/direct-delivery/public.ts";
import { beginGitHostAction, endGitHostAction, inspectGitHostCoordinator } from "../../src/pipeline/orchestration/trunk-runtime.ts";
import { listProject as listFixtureProject, type ProjectListing } from "../../src/service/role/resolve-role.ts";
import type { OrchestrationEvent } from "../../src/common/编排/handback.ts";
import { EXECUTION_CONTRACT_GOVERNANCE_PROFILE } from "../../src/model/role.ts";
import type { DirectDelivery, DirectDeliveryView, DirectVerification } from "../../src/model/direct-delivery.ts";
import { DURABLE_GRAPH_ACTIVITY_CONTRACT, DURABLE_GRAPH_EXECUTOR, type DurableBlockedScopeReplyInput, type DurableProjection } from "../../src/model/durable-workflow.ts";
import { durableHash } from "../../app/desktop/durable-workflow.ts";
import { readSessionSource } from "./session-source.ts";
import { createEventQueue } from "../../src/common/pi-adapter/event-queue.ts";
import type { SessionEvent } from "../../src/model/runtime.ts";
import { registerControlledDisplayProfile } from "../runtime-core/fixtures.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

function externalAiFixture(desktop: DesktopInterface, copyText: (text: string) => void,
  onCommitted?: Parameters<DesktopInterface['switchExternalAiProject']>[2]) {
  return createExternalAiAccess({ currentRoot: desktop.externalAiCurrentRoot, projectVersion: desktop.externalAiProjectVersion,
    selection: desktop.externalAiSelection, identityMatches: desktop.externalAiIdentityMatches,
    switchProject: (selection, isGranted) => desktop.switchExternalAiProject(selection, isGranted, onCommitted),
    dispatch: desktop.externalAiTask, executable: createRequire(import.meta.url)("electron"), copyText });
}

function tempDir(prefix: string): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

// ————————————————— ① BUG-2：偏好文件形状 / 合并 / 归一化 —————————————————

test("偏好文件：判断开关持久化（缺失=关、开时写 judgeSwitches、locale 切换不丢、全关回到旧形状）", async () => {
  const t = tempDir("ans-interface-prefs-");
  try {
    const file = preferencesFilePath(t.dir);
    const missing = await readPreferences(file);
    assert.deepEqual(missing.judgeSwitches, { approval: false, decision: false }, "首次启动默认关闭");
    assert.equal(fs.existsSync(file), false, "只读缺失文件不得创建");

    const service = createPreferencesService({ filePath: file, initialLocale: "zh-CN" });
    assert.deepEqual(service.getJudgeSwitches(), { approval: false, decision: false });
    const on = await service.setJudgeSwitch("approval", true);
    assert.deepEqual(on, { ok: true, judgeSwitches: { approval: true, decision: false } });
    assert.equal(
      fs.readFileSync(file, "utf8"),
      `${JSON.stringify({ version: 1, locale: "zh-CN", judgeSwitches: { approval: true, decision: false } })}\n`,
      "开态写入 judgeSwitches",
    );
    const afterOn = await readPreferences(file);
    assert.equal(afterOn.state, "valid");
    assert.deepEqual(afterOn.judgeSwitches, { approval: true, decision: false });

    // 切换 locale 保留开关持久值（同一文件合并写）。
    await service.setJudgeSwitch("decision", true);
    await service.setLocale("en-US");
    const merged = await readPreferences(file);
    assert.equal(merged.locale, "en-US");
    assert.deepEqual(merged.judgeSwitches, { approval: true, decision: true }, "locale 写入不得丢开关");

    // 全关 ⇒ 省略 judgeSwitches，保持旧文件形状 `{version, locale}`（i18n 契约向后兼容）。
    await service.setJudgeSwitch("approval", false);
    await service.setJudgeSwitch("decision", false);
    assert.equal(fs.readFileSync(file, "utf8"), `${JSON.stringify({ version: 1, locale: "en-US" })}\n`);

    // 非法字段：locale 仍按有效值读取，开关回退全关 + 稳定诊断。
    fs.writeFileSync(file, JSON.stringify({ version: 1, locale: "en-US", judgeSwitches: { approval: "yes" } }));
    const malformed = await readPreferences(file);
    assert.equal(malformed.state, "valid");
    assert.equal(malformed.locale, "en-US");
    assert.deepEqual(malformed.judgeSwitches, { approval: false, decision: false });
    assert.deepEqual(
      malformed.diagnostics.map((d) => [d.code, d.reasonCode]),
      [["preferences.judge.invalid", "invalid-judge-switches"]],
    );

    // 连点（并发写）：两次开关写按序串行落盘，最终文件同时含两个开态（后写不会被先写覆盖）。
    const racedFile = preferencesFilePath(path.join(t.dir, "raced"));
    const raced = createPreferencesService({ filePath: racedFile, initialLocale: "zh-CN" });
    await Promise.all([raced.setJudgeSwitch("approval", true), raced.setJudgeSwitch("decision", true)]);
    assert.deepEqual(
      (await readPreferences(racedFile)).judgeSwitches,
      { approval: true, decision: true },
      "并发开关写不得互相覆盖",
    );
  } finally {
    t.cleanup();
  }
});

test("开关持久化：设置→写盘；渲染重载（同主进程实例）保持；新启动按持久值恢复；非法输入/available 语义不变", async () => {
  const t = tempDir("ans-interface-judge-");
  try {
    const file = preferencesFilePath(t.dir);
    const baseDeps = {
      preferencesPath: file,
      pickDirectory: async () => null,
      emitEvent: () => {},
      runtimeStatePath: path.join(t.dir, "runtime-selection.json"),
      envFilePath: path.join(t.dir, ".env"),
      piConfigEnv: {} as Record<string, string | undefined>,
    };

    // 启动 1：无偏好 ⇒ 两个开关都关（main.ts 的共享实例 + Interface 同一实例）。
    const start1 = await readPreferences(file);
    const shellSwitch = createShellJudgeSwitch(start1.judgeSwitches.approval);
    const decisionSwitch = createShellJudgeSwitch(start1.judgeSwitches.decision);
    const desktop1 = createDesktopInterface({
      ...baseDeps,
      initialJudgeSwitches: start1.judgeSwitches,
      shellJudgeSwitch: shellSwitch,
      decisionJudgeSwitch: decisionSwitch,
    });
    assert.equal(desktop1.getShellJudgeState().enabled, false);
    assert.equal(desktop1.getDecisionJudgeState().enabled, false);

    assert.deepEqual(await desktop1.setShellJudgeEnabled({ enabled: true }), {
      version: 1,
      ok: true,
      enabled: true,
      available: true,
    });
    assert.deepEqual(await desktop1.setDecisionJudgeEnabled({ enabled: true }), {
      version: 1,
      ok: true,
      enabled: true,
      available: true,
    });
    const persisted = await readPreferences(file);
    assert.deepEqual(persisted.judgeSwitches, { approval: true, decision: true }, "开关设置必须落盘到应用偏好");

    // 渲染重载：main.ts `loadInterface()` 不再复位；同一实例重建 Interface 后仍为开。
    const desktopReload = createDesktopInterface({
      ...baseDeps,
      shellJudgeSwitch: shellSwitch,
      decisionJudgeSwitch: decisionSwitch,
    });
    assert.equal(desktopReload.getShellJudgeState().enabled, true, "重载后「替我审批」保持开启");
    assert.equal(desktopReload.getDecisionJudgeState().enabled, true, "重载后「替我决策」保持开启");

    // 新启动从持久值初始化判断开关。
    const start2 = await readPreferences(file);
    const desktopRestart = createDesktopInterface({ ...baseDeps, initialJudgeSwitches: start2.judgeSwitches });
    assert.equal(desktopRestart.getShellJudgeState().enabled, true, "新启动恢复「替我审批」");
    assert.equal(desktopRestart.getDecisionJudgeState().enabled, true, "新启动恢复「替我决策」");
    assert.equal(desktopRestart.getShellJudgeState().available, true, "available 语义不变（本版本恒 true）");

    // 非法输入：不改状态、不改文件；available 仍 true。
    const beforeInvalid = fs.readFileSync(file, "utf8");
    const invalid = await desktopRestart.setShellJudgeEnabled({ enabled: "yes" });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.available, true);
    assert.equal(desktopRestart.getShellJudgeState().enabled, true, "非法输入不得改状态");
    assert.equal(fs.readFileSync(file, "utf8"), beforeInvalid, "非法输入不得改文件");

    // 关闭：写盘为全关（省略字段）。
    await desktopRestart.setShellJudgeEnabled({ enabled: false });
    await desktopRestart.setDecisionJudgeEnabled({ enabled: false });
    assert.deepEqual((await readPreferences(file)).judgeSwitches, { approval: false, decision: false });

    // 持久化不可用（未注入 preferencesPath）：开关仍在本次会话生效，但如实不写盘。
    const memoryOnly = createDesktopInterface({ pickDirectory: async () => null, emitEvent: () => {} });
    const okMemory = await memoryOnly.setShellJudgeEnabled({ enabled: true });
    assert.equal(okMemory.ok, true, "写盘不可用不得阻止本次会话开关");
    assert.equal(memoryOnly.getShellJudgeState().enabled, true);
  } finally {
    t.cleanup();
  }
});

test("接线源码钉：重载不复位开关，启动从共享应用偏好初始化", () => {
  const main = read("app/main.ts");
  const loadStart = main.indexOf("const loadInterface");
  assert.ok(loadStart >= 0, "main.ts 应有 loadInterface");
  const loadBody = main.slice(loadStart, main.indexOf("observeWindowDiagnostics(win, mainDiagnostic", loadStart));
  assert.equal(loadBody.includes("shellJudgeSwitch.reset()"), false, "渲染重载不得复位「替我审批」");
  assert.equal(loadBody.includes("decisionJudgeSwitch.reset()"), false, "渲染重载不得复位「替我决策」");
  assert.ok(main.includes("appShellJudge.set({ enabled: preferencesRead.judgeSwitches.approval })"), "新启动按持久值初始化审批开关");
  assert.ok(main.includes("appDecisionJudge.set({ enabled: preferencesRead.judgeSwitches.decision })"), "新启动按持久值初始化决定开关");
  assert.ok(main.includes("preferencesService = createPreferencesService({ filePath: preferencesPath"), "窗口共享应用偏好写入服务");
});

// ————————————————— ② 角色状态重放（session:role-states） —————————————————

interface FakeHandle extends RoleSessionHandle {
  push(event: OrchestrationEvent): void;
  release(): void;
  sendCalls: string[];
}

function fakeHandle(): FakeHandle {
  const pending: OrchestrationEvent[] = [];
  let closed = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handle: FakeHandle = {
    sendCalls: [],
    async send(text: string): Promise<void> {
      handle.sendCalls.push(text);
      await gate; // 挂起整轮：会话保持 busy，模拟真实长任务
    },
    events(): AsyncIterable<OrchestrationEvent> {
      return {
        [Symbol.asyncIterator]() {
          return {
            async next(): Promise<IteratorResult<OrchestrationEvent>> {
              while (pending.length === 0 && !closed) await tick(5);
              if (pending.length > 0) return { value: pending.shift()!, done: false };
              return { value: undefined as unknown as OrchestrationEvent, done: true };
            },
          };
        },
      };
    },
    async dispose(): Promise<void> {
      closed = true;
    },
    push(event) {
      pending.push(event);
    },
    release() {
      release();
    },
  };
  return handle;
}

function twoRoleListing(projectRoot: string): ProjectListing {
  const role = (roleId: string): ProjectListing["roles"][number] => ({
    roleId,
    cardPath: `角色卡/${roleId}/role-card.md`,
    boundaryPath: `角色卡/${roleId}/boundary.yaml`,
    cardText: roleId,
    boundary: {
      entries: [{ root: "project", path: `src/${roleId}.ts`, kind: "file", purpose: "p" }],
      boundarySource: `角色卡/${roleId}/boundary.yaml`,
      acceptance: { accepted: false, source: "" },
    },
  });
  return {
    projectRoot,
    roles: [role("A"), role("B")],
    warnings: [],
    hasRoles: true,
    primaryRoleId: "A",
    governanceModel: "single",
  };
}

test("three-role desktop registry is active before startup and never opens retired roles", async () => {
  const dir = tempDir("ans-interface-default-roles-");
  const projectRoot = fs.realpathSync(dir.dir);
  const handle = fakeHandle();
  const opened: Parameters<typeof import("../../src/pipeline/orchestration/run-role.ts").openRoleSession>[0][] = [];
  const desktop = createDesktopInterface({ pickDirectory: async () => projectRoot, emitEvent: () => {},
    openRoleSessionFn: async input => { opened.push(input); return handle; } });
  try {
    await desktop.pickProject();
    const empty = await desktop.listProject({ projectRoot });
    assert.equal(empty.governanceRoleProfile, EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    assert.equal(empty.primaryRoleId, "chief");
    assert.equal(empty.hasRoles, false);
    const expected = [["chief", "规划"], ["convener", "执行"], ["verifier", "验收"]];
    assert.deepEqual(empty.roles.map(role => [role.roleId, role.displayName]), expected);
    for (const roleId of ["su", "Product", "rapporteur", "nominator", "liaison"]) {
      const historical = path.join(projectRoot, "角色卡", roleId);
      fs.mkdirSync(historical, { recursive: true });
      fs.writeFileSync(path.join(historical, "role-card.md"), `# ${roleId}\n`);
      fs.writeFileSync(path.join(historical, "boundary.yaml"), `role: ${roleId}\nentries: []\n`);
    }
    const reloaded = await desktop.listProject({ projectRoot });
    assert.deepEqual(reloaded.roles.map(role => [role.roleId, role.displayName]), expected);
    for (const roleId of ["su", "Product", "rapporteur", "nominator", "liaison"]) {
      assert.equal((await desktop.openSession({ projectRoot, roleId, runtime: "demo" })).ok, false);
    }
    assert.equal(opened.length, 0);
    assert.equal((await desktop.openSession({ projectRoot, roleId: "chief", runtime: "demo" })).ok, true);
    const planner = opened[0]!;
    assert.equal(planner.project.governanceRoleProfile, EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    assert.equal(planner.project.genesisBootstrap, undefined);
    assert.equal(planner.durableFixedWorkflow, true);
    assert.equal(planner.executionContractProfile, EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    assert.equal(planner.submitExecutionContract, undefined);
  } finally { await desktop.stopSession(); dir.cleanup(); }
});

test("desktop direct delivery requires the native project and main frame and does not reopen legacy sessions", async () => {
  const first = tempDir("ans-interface-direct-selected-");
  const second = tempDir("ans-interface-direct-other-");
  const projectRoot = fs.realpathSync(first.dir);
  const otherRoot = fs.realpathSync(second.dir);
  let picked = projectRoot;
  const requests: unknown[] = [];
  const resumes: string[] = [];
  type DirectHost = import("../../app/desktop/direct-delivery.ts").DesktopDirectDelivery;
  type Ports = import("../../app/desktop/direct-delivery.ts").DirectDeliveryProjectPorts;
  const reply = { ok: true as const, value: null };
  const host = {
    start: async (input: Parameters<DirectHost["start"]>[0], ports: Ports) => {
      assert.equal(ports.isCurrent?.(), true);
      assert.equal(ports.project.projectRoot, projectRoot);
      requests.push(input);
      return reply;
    },
    read: async () => reply,
    resume: async (ports: Ports) => { resumes.push(ports.project.projectRoot); return reply; },
  } as unknown as DirectHost;
  const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => picked, emitEvent: () => {},
    openRoleSessionFn: async () => { throw new Error("legacy model session must not open"); } });
  const request = { projectRoot, requestId: "req-direct-1", runtime: "claude", requirement: "  保留需求原文\n第二行。  " };
  try {
    assert.equal((await desktop.directDeliveryStart(request, () => true)).ok, false);
    await assert.rejects(desktop.listProject({ projectRoot }), /目录选择器/);
    assert.equal(await desktop.pickProject(), projectRoot);
    await assert.rejects(desktop.listProject({ projectRoot: otherRoot }), /目录选择器/);
    await desktop.listProject({ projectRoot });
    assert.deepEqual(resumes, [projectRoot]);
    assert.equal((await desktop.directDeliveryStart(request, () => false)).ok, false);
    assert.equal((await desktop.directDeliveryStart({ ...request, images: [{}] }, () => true)).ok, false);
    assert.equal((await desktop.directDeliveryRead({ projectRoot: otherRoot }, () => true)).ok, false);
    assert.equal((await desktop.directDeliveryStart(request, () => true)).ok, true);
    assert.deepEqual(requests, [request]);
    const target = { projectRoot, roleId: "chief", runtime: "claude" as const };
    assert.equal((await desktop.openSession(target)).ok, true);
    assert.equal((await desktop.sendSession({ target, text: "old message" }, () => true)).ok, false);
    picked = otherRoot;
    assert.equal(await desktop.pickProject(), otherRoot);
    await desktop.listProject({ projectRoot: otherRoot });
    assert.deepEqual(resumes, [projectRoot, otherRoot]);
    assert.equal((await desktop.directDeliveryRead({ projectRoot }, () => true)).ok, false);
  } finally {
    desktop.disposeProjectDocuments();
    first.cleanup();
    second.cleanup();
  }
});

test("external AI MCP uses native project selection, exact IDs, and a revocable desktop-only grant", { timeout: 25_000 }, async () => {
  const fixture = tempDir("ans-external-ai-");
  const parent = fs.realpathSync(fixture.dir);
  const projectRoot = fs.mkdirSync(path.join(parent, "one"), { recursive: true })!;
  const otherRoot = fs.mkdirSync(path.join(parent, "two"), { recursive: true })!;
  const replacementRoot = path.join(parent, "replaced");
  const profileRoot = path.join(parent, "profile");
  const stat = fs.statSync(projectRoot);
  const identity = receiptDigest([projectRoot, stat.dev, stat.ino, stat.birthtimeMs]);
  const ledger = createDirectDeliveryLedger(profileRoot);
  const canceled: DirectDelivery = { id: "task-canceled", requestId: "request-canceled", projectRoot, identity, runtime: "claude",
    inputs: [{ id: "request-canceled", text: "Canceled request" }], jobs: [], decisions: [] };
  ledger.create(projectRoot, canceled.requestId, canceled);
  ledger.finish<DirectDelivery>(projectRoot, canceled.requestId, value => ({ ...value, closed: "canceled" }));
  const prior: DirectDelivery = { id: "task-historical", requestId: "request-historical", projectRoot, identity, runtime: "claude",
    inputs: [{ id: "request-historical", text: "private request content" }], jobs: [], decisions: [],
    integrated: { snapshot: { id: "candidate-historical", operationId: "integrate-1", files: [] }, itemIds: [] },
    verification: { candidate: "candidate-historical", summary: "private reviewer notes", rows: [{ id: "criterion", status: "pass", detail: "private verifier detail" }] },
  };
  ledger.create(projectRoot, prior.requestId, prior);
  ledger.finish<DirectDelivery>(projectRoot, prior.requestId, value => ({ ...value, closed: "delivered", receipt: {
    digest: "delivery-receipt", summary: "Delivered to the project", files: ["app.js", "../internal", path.join(projectRoot, "internal.txt")],
  } }));
  let planning: AbortSignal | undefined;
  const host = new DesktopDirectDelivery({ root: profileRoot, runRole: async ({ signal }) => {
    assert.ok(signal);
    planning = signal;
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return "{}";
  } });
  let picked: string | null = projectRoot;
  const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => picked, emitEvent: () => {} });
  let clipboard = "";
  const access = externalAiFixture(desktop, text => { clipboard = text; });
  const client = new Client({ name: "ans-test-client", version: "1" });
  let currentSender = true;
  const settings = (action: string, root = projectRoot, runtime?: string) =>
    access.request({ action, projectRoot: root, ...(runtime ? { runtime } : {}) }, "pi", () => currentSender);
  const selectedState = (enabled: boolean) => ({ ok: true, value: { enabled, projectAvailable: true, serverEnabled: enabled,
    authorizedProjectCount: enabled ? 1 : 0 } });
  try {
    assert.equal((await settings("enable")).ok, false);
    await desktop.pickProject();
    await desktop.listProject({ projectRoot });
    assert.deepEqual(await settings("status"), selectedState(false));
    assert.equal((await settings("enable", otherRoot)).ok, false);
    assert.equal((await settings("enable", projectRoot, "demo")).ok, false);
    assert.equal((await access.request({ action: "enable", projectRoot, token: "unexpected" }, "pi", () => true)).ok, false);
    const staleEnable = settings("enable");
    currentSender = false;
    assert.equal((await staleEnable).ok, false);
    assert.equal((await settings("enable")).ok, false);
    currentSender = true;
    assert.deepEqual(await settings("enable", projectRoot, "claude"), selectedState(true));
    assert.deepEqual(await settings("copy"), selectedState(true));
    const configuration = JSON.parse(clipboard).mcpServers["ans-studio"];
    assert.equal(configuration.env.ELECTRON_RUN_AS_NODE, "1");
    assert.match(configuration.env.ANS_MCP_TOKEN, /^[\w-]{43}$/);
    const post = (headers: Record<string, string>, method = "POST", pathname = "/v1/task", args: object = { id: prior.id, idType: "taskId" }) =>
      new Promise<number | undefined>((resolve, reject) => {
        const request = httpRequest({ hostname: "127.0.0.1", port: +configuration.env.ANS_MCP_PORT,
          method, path: pathname, headers, agent: false }, response => {
          response.resume();
          response.on("end", () => resolve(response.statusCode));
        });
        request.on("error", reject);
        request.end(JSON.stringify({ name: "ans_get_task_status", arguments: args }));
      });
    const auth = { Authorization: `Bearer ${configuration.env.ANS_MCP_TOKEN}` };
    assert.equal(await post({}), 403);
    assert.equal(await post({ ...auth, Host: `localhost:${configuration.env.ANS_MCP_PORT}` }), 403);
    assert.equal(await post({ ...auth, Origin: "null" }), 403);
    assert.equal(await post(auth, "GET"), 404);
    assert.equal(await post(auth, "POST", "/v1/task?other=1"), 404);
    assert.equal(await post(auth, "POST", "/v1/task", { id: projectRoot, idType: "taskId" }), 400);
    assert.equal(await post(auth, "POST", "/v1/task", { id: prior.id, idType: "taskId", projectRoot }), 400);
    assert.equal(await post(auth), 200);

    await client.connect(new StdioClientTransport(configuration));
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map(tool => tool.name).sort(), ["ans_get_task_result", "ans_get_task_status", "ans_list_projects",
      "ans_revise_task", "ans_submit_task", "ans_switch_project"]);
    for (const [task, status] of [[prior, "delivered"], [canceled, "canceled"]] as const) {
      const terminal = await client.callTool({ name: "ans_get_task_status", arguments: { id: task.id, idType: "taskId" } });
      assert.deepEqual(terminal.structuredContent, { ok: true, value: {
        taskId: task.id, requestId: task.requestId, originalRequestId: task.requestId, status,
        workOrder: { runtime: task.runtime, phase: status, jobs: { queued: 0, active: 0, done: 0, attention: 0 } },
      } });
    }
    const historical = await client.callTool({ name: "ans_get_task_result", arguments: { id: prior.requestId, idType: "requestId" } });
    assert.deepEqual(historical.structuredContent, { ok: true, value: {
      taskId: prior.id, requestId: prior.requestId, originalRequestId: prior.requestId, status: "delivered",
      candidate: { id: "candidate-historical" }, verification: { candidateId: "candidate-historical",
        summary: "1 of 1 acceptance criteria passed.", rows: [{ id: "criterion", status: "pass" }] },
      receipt: { digest: "delivery-receipt", summary: "Delivered to the project", files: ["app.js"] }, selfTests: [],
    } });
    const wrongType = await client.callTool({ name: "ans_get_task_status", arguments: { id: prior.id, idType: "requestId" } });
    assert.equal(wrongType.isError, true);
    assert.deepEqual(wrongType.structuredContent, { ok: false, code: "task-not-found", message: "No task matched this exact ID in the authorized project." });
    const submission = { name: "ans_submit_task", arguments: { requestId: "request-active", requirement: "Build a sample." } };
    const admitted = await client.callTool(submission);
    assert.ok(admitted.structuredContent && typeof admitted.structuredContent === "object"
      && "ok" in admitted.structuredContent && admitted.structuredContent.ok);
    const duplicate = await client.callTool(submission);
    assert.deepEqual(duplicate.structuredContent, admitted.structuredContent);
    const busy = await client.callTool({ ...submission, arguments: { ...submission.arguments, requestId: "request-other" } });
    assert.deepEqual(busy.structuredContent, { ok: false, code: "project-busy", message: "This project already has an active task. Check its status in ANS Studio." });
    for (let tries = 0; planning === undefined && tries < 25; tries++) await tick();
    assert.ok(planning);
    assert.deepEqual(await settings("disable"), selectedState(false));
    assert.equal(planning.aborted, false, "revoking access keeps accepted desktop work running");
    const rejected = await client.callTool(submission);
    assert.equal(rejected.isError, true);
    assert.equal((await settings("copy")).ok, false);

    await settings("enable", projectRoot, "claude");
    await settings("copy");
    const next = JSON.parse(clipboard).mcpServers["ans-studio"];
    assert.notEqual(next.env.ANS_MCP_TOKEN, configuration.env.ANS_MCP_TOKEN);
    const resumedClient = new Client({ name: "ans-resumed-client", version: "1" });
    try {
      await resumedClient.connect(new StdioClientTransport(next));
      const beforePause = await resumedClient.callTool(submission);
      assert.deepEqual(beforePause.structuredContent, admitted.structuredContent);
      access.disconnect();
      assert.deepEqual(await settings("status"), selectedState(false));
      assert.equal((await resumedClient.callTool(submission)).isError, true, "stopping MCP invalidates existing connections");
      assert.equal(planning.aborted, false, "stopping MCP keeps accepted desktop work running");
      assert.deepEqual(await settings("enable", projectRoot, "claude"), selectedState(true));
    } finally { await resumedClient.close(); }
    const selectionId = desktop.externalAiSelection(projectRoot)?.selectionId;
    picked = null;
    assert.equal(await desktop.pickProject(), null);
    access.syncSelection();
    assert.deepEqual(await settings("status"), selectedState(true));
    picked = otherRoot;
    await desktop.pickProject();
    access.syncSelection();
    await desktop.listProject({ projectRoot: otherRoot });
    picked = projectRoot;
    await desktop.pickProject();
    await desktop.listProject({ projectRoot });
    assert.notEqual(desktop.externalAiSelection(projectRoot)?.selectionId, selectionId);
    assert.deepEqual(await settings("status"), selectedState(true));
    assert.deepEqual(await settings("enable"), selectedState(true));
    fs.renameSync(projectRoot, replacementRoot);
    fs.mkdirSync(projectRoot);
    assert.deepEqual(await settings("status"), { ok: true, value: { enabled: false, projectAvailable: false,
      serverEnabled: false, authorizedProjectCount: 0 } });
    access.close();
    assert.equal((await settings("enable")).ok, false);
  } finally {
    access.close();
    await client.close();
    desktop.disposeProjectDocuments();
    await host.close();
    ledger.close();
    fixture.cleanup();
  }
});

test("external AI project switching shares a window connection and rechecks transport and work-order races", { timeout: 25_000 }, async () => {
  const fixture = tempDir("ans-external-ai-switch-");
  const parent = fs.realpathSync(fixture.dir);
  const roots = ["one", "two", "three"].map(name => fs.mkdirSync(path.join(parent, name), { recursive: true })!);
  const [first, second, third] = roots;
  const host = new DesktopDirectDelivery({ root: path.join(parent, "profile"), runRole: async ({ signal }) => {
    assert.ok(signal);
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return "{}";
  } });
  let picked = first;
  let pickerCalls = 0;
  let beforeListing: ((root: string) => Promise<void>) | undefined;
  const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => { pickerCalls++; return picked; },
    emitEvent: () => {}, listProjectFn: async (root, profile) => {
      await beforeListing?.(root);
      return listFixtureProject(root, profile);
    } });
  const published: Array<Awaited<ReturnType<DesktopInterface["listProject"]>>> = [];
  let clipboard = "";
  const access = externalAiFixture(desktop, text => { clipboard = text; }, snapshot => published.push(snapshot));
  const client = new Client({ name: "ans-multi-project-client", version: "1" });
  const setting = (action: string, projectRoot?: string) =>
    access.request({ action, ...(projectRoot ? { projectRoot } : {}) }, "pi", () => true);
  const open = async (root: string) => {
    picked = root;
    assert.equal(await desktop.pickProject(), root);
    return desktop.listProject({ projectRoot: root });
  };
  const call = async (name: string, args?: Record<string, unknown>) => {
    const response = await client.callTool({ name, ...(args ? { arguments: args } : {}) });
    assert.ok(response.structuredContent && typeof response.structuredContent === "object");
    return response.structuredContent as Record<string, unknown>;
  };
  const projects = async () => {
    const response = await call("ans_list_projects");
    assert.equal(response?.ok, true);
    return response?.value as { currentProjectId: string | null; projects: Array<{ projectId: string; name: string }> };
  };
  const switchTo = (projectId: string) => call("ans_switch_project", { projectId });
  const pauseNextListing = (target: string) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    beforeListing = async root => {
      if (root !== target) return;
      beforeListing = undefined;
      entered.resolve();
      await release.promise;
    };
    return { entered: entered.promise, release: release.resolve };
  };

  try {
    const firstView = await open(first);
    assert.equal((await setting("enable", first)).ok, true);
    assert.equal((await setting("copy")).ok, true);
    const configuration = JSON.parse(clipboard).mcpServers["ans-studio"];
    const copied = clipboard;
    await client.connect(new StdioClientTransport(configuration));
    const [a] = (await projects()).projects;
    assert.deepEqual(await projects(), { projects: [{ projectId: a.projectId, name: "one" }], currentProjectId: a.projectId });
    const secondView = await open(second);
    assert.deepEqual(await setting("status", second), { ok: true,
      value: { enabled: false, projectAvailable: true, serverEnabled: true, authorizedProjectCount: 1 } });
    assert.equal((await projects()).currentProjectId, null);
    assert.equal((await setting("copy")).ok, true);
    assert.equal(clipboard, copied);
    assert.equal((await setting("enable", second)).ok, true);
    const [, b] = (await projects()).projects;
    assert.deepEqual(await projects(), { projects: [a, { projectId: b.projectId, name: "two" }], currentProjectId: b.projectId });
    assert.equal((await call("ans_switch_project", { projectId: a.projectId, path: first }))?.code, "invalid-arguments");
    assert.equal((await call("ans_list_projects", { path: first }))?.code, "invalid-arguments");
    assert.equal((await switchTo("unknown"))?.code, "project-not-authorized");

    assert.deepEqual(await switchTo(a.projectId), { ok: true, value: a });
    assert.equal(pickerCalls, 2);
    assert.equal(published[0]?.projectRoot, first);
    assert.equal(published[0].documentReadUnavailable, firstView.documentReadUnavailable);
    if (firstView.documentScope) {
      assert.ok(published[0].documentScope);
      assert.notEqual(published[0].documentScope.projectViewId, firstView.documentScope.projectViewId);
    }
    assert.ok(published[0].viewGeneration > secondView.viewGeneration);
    const refreshed = await desktop.listProject({ projectRoot: first, refresh: true });
    assert.ok(refreshed.viewGeneration > published[0].viewGeneration);
    await assert.rejects(desktop.listProject({ projectRoot: second, refresh: true }), /另一个项目/);
    const lookup = { id: "request-missing", idType: "requestId" };
    assert.equal((await call("ans_get_task_status", lookup))?.code, "task-not-found");
    assert.equal((await call("ans_get_task_result", { ...lookup, projectId: b.projectId }))?.code, "project-changed");

    const incoming = Promise.withResolvers<void>();
    const slowResult = Promise.withResolvers<Record<string, unknown>>();
    const slow = httpRequest({ hostname: "127.0.0.1", port: Number(configuration.env.ANS_MCP_PORT), method: "POST", path: "/v1/task",
      headers: { Authorization: `Bearer ${configuration.env.ANS_MCP_TOKEN}`, Expect: "100-continue", "Transfer-Encoding": "chunked" },
    }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => slowResult.resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
    });
    slow.on("continue", incoming.resolve);
    slow.on("error", error => { incoming.reject(error); slowResult.reject(error); });
    slow.flushHeaders();
    await incoming.promise;

    const paused = pauseNextListing(second);
    const toSecond = switchTo(b.projectId);
    await paused.entered;
    assert.equal((await setting("disable", first)).ok, true);
    paused.release();
    assert.equal((await toSecond)?.code, "project-changed");
    assert.equal(desktop.externalAiCurrentRoot(), first);
    assert.equal(published.length, 1);
    assert.equal((await projects()).currentProjectId, null);
    assert.equal((await switchTo(a.projectId))?.code, "project-not-authorized");
    assert.deepEqual(await switchTo(b.projectId), { ok: true, value: b });
    slow.end(JSON.stringify({ name: "ans_get_task_status", arguments: lookup }));
    assert.equal((await slowResult.promise).code, "project-changed");

    const submission = { requestId: "request-active", requirement: "Build a sample." };
    assert.equal((await call("ans_submit_task", submission))?.code, "project-id-required");
    assert.equal((await call("ans_revise_task", { taskId: "old", requestId: "rev", revision: "Change it." }))?.code, "project-id-required");
    await open(first);
    assert.equal((await setting("enable", first)).ok, true);
    const renewed = (await projects()).projects.find(project => project.name === "one")!;
    assert.notEqual(renewed.projectId, a.projectId);
    assert.deepEqual(await switchTo(b.projectId), { ok: true, value: b });
    fs.renameSync(first, path.join(parent, "moved"));
    fs.mkdirSync(first);
    assert.equal((await switchTo(renewed.projectId))?.code, "project-not-authorized");

    let currentFrame = true;
    picked = third;
    await desktop.pickProject(() => currentFrame);
    currentFrame = false;
    assert.deepEqual(await switchTo(b.projectId), { ok: true, value: b }, "an abandoned picker result must not block MCP");
    await open(third);
    assert.equal((await setting("enable", third)).ok, true);
    const thirdId = (await projects()).currentProjectId!;
    assert.deepEqual(await switchTo(b.projectId), { ok: true, value: b });
    const beforeBusySwitch = published.length;
    const blocked = pauseNextListing(third);
    const busySwitch = switchTo(thirdId);
    await blocked.entered;
    assert.equal((await call("ans_submit_task", { ...submission, projectId: b.projectId }))?.ok, true);
    blocked.release();
    assert.equal((await busySwitch)?.code, "project-busy");
    assert.equal(published.length, beforeBusySwitch);
    assert.equal(desktop.externalAiCurrentRoot(), second);
    assert.deepEqual(await switchTo(b.projectId), { ok: true, value: b }, "switching to the active ID is idempotent while busy");
    assert.equal((await call("ans_get_task_status", { id: submission.requestId, idType: "requestId", projectId: b.projectId }))?.ok, true);
  } finally {
    access.close();
    await client.close();
    desktop.disposeProjectDocuments();
    await host.close();
    fixture.cleanup();
  }
});

test("external AI background mode is installation-scoped and unreadable mode cannot resume it", () => {
  const fixture = tempDir("ans-external-ai-mode-");
  try {
    const profile = fs.realpathSync(fixture.dir);
    const directory = privateLaunchDirectory(profile);
    const installation = launchInstallation(process.execPath, profile);
    const filename = externalAiModePath(directory, installation);
    assert.equal(readExternalAiMode(directory, installation), "windowed");
    assert.equal(fs.existsSync(directory), false, "reading the default does not mutate the profile");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(filename, JSON.stringify("background"));
    assert.equal(readExternalAiMode(directory, installation), "background");
    assert.equal(readExternalAiMode(directory, launchDigest("another installation")), "windowed");
    fs.writeFileSync(filename, JSON.stringify("paused"));
    assert.equal(readExternalAiMode(directory, installation), "paused");
    fs.writeFileSync(filename, "{");
    assert.equal(readExternalAiMode(directory, installation), "paused");
  } finally { fixture.cleanup(); }
});

test("external AI registry retries an atomically replaced regular file without retrying invalid content", async (t) => {
  const fixture = tempDir("ans-external-ai-read-retry-");
  const profile = fs.realpathSync(fixture.dir);
  const directory = privateLaunchDirectory(profile);
  const installation = launchInstallation(process.execPath, profile);
  const file = launchRegistryPath(directory, installation);
  const replacement = path.join(directory, "replacement");
  const registry = { version: 1, installation, grants: [] };
  const open = fs.openSync;
  let reads = 0;
  let replace = false;
  let failure: (() => never) | undefined;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(registry));
  fs.writeFileSync(replacement, JSON.stringify({ ...registry, invitations: [] }));
  const mocked = t.mock.method(fs, "openSync", (...args: Parameters<typeof fs.openSync>) => {
    if (args[0] === file) {
      reads++;
      if (replace) {
        replace = false;
        fs.renameSync(replacement, file);
      }
      failure?.();
    }
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    replace = true;
    assert.deepEqual(await readLaunchRegistryWithRetry(directory, installation), { ...registry, invitations: [] });
    assert.equal(reads, 2, "the file changed between lstat and open");
    if (process.platform === "win32") {
      reads = 0;
      const stopped = new AbortController();
      failure = () => {
        stopped.abort();
        throw Object.assign(new Error("File is busy"), { code: "EBUSY" });
      };
      assert.equal(await readLaunchRegistryWithRetry(directory, installation, stopped.signal), undefined);
      assert.equal(reads, 1, "cancelling stops the retry");
      failure = undefined;
    }
    reads = 0;
    fs.writeFileSync(file, "{}");
    reads = 0;
    await assert.rejects(readLaunchRegistryWithRetry(directory, installation), /Invalid launch registry/);
    assert.equal(reads, 1, "an invalid registry is rejected without retry");
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
    fixture.cleanup();
  }
});

test("external AI startup access proves a native import, rotates credentials and validates one-time Windows launch intents", async () => {
  const fixture = tempDir("ans-external-ai-launch-");
  const base = fs.realpathSync(fixture.dir);
  const root = fs.mkdirSync(path.join(base, "project"), { recursive: true })!;
  const profile = fs.mkdirSync(path.join(base, "profile"), { recursive: true })!;
  const executable = process.execPath;
  const installation = launchInstallation(executable, profile);
  const host = new DesktopDirectDelivery({ root: path.join(profile, "data") });
  const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => root, emitEvent: () => {} });
  let copied = "";
  const options = {
    profile, executable, seal: (text: string) => Buffer.from("same-account:" + text),
    unseal: (bytes: Buffer) => String(bytes).replace(/^same-account:/, ""), copyText: (text: string) => { copied = text; },
  };
  const launch = createExternalAiLaunchAccess(options);
  const setting = (action: string, runtime = "pi") => launch.request({ action, projectRoot: root, runtime },
    desktop.externalAiSelection, () => !!desktop.externalAiNativeSelection(), "pi", () => true);
  function config() { return JSON.parse(copied).mcpServers["ans-studio"].env as Record<string, string>; }
  function writeRequest(env: Record<string, string>, expires = Date.now() + 30_000, tamper = false) {
    const nonce = randomLaunchCredential();
    const request = signLaunchRequest({ nonce, id: env.ANS_MCP_LAUNCH_ID, port: 12345, callbackToken: randomLaunchCredential(), expires },
      installation, env.ANS_MCP_LAUNCH_SECRET);
    const file = launchRequestPath(privateLaunchDirectory(profile), nonce);
    fs.writeFileSync(file, JSON.stringify(tamper ? { ...request, port: 12346 } : request));
    return nonce;
  }
  try {
    assert.deepEqual(await setting("status"), { ok: true, value: { available: false, enabled: false } });
    await desktop.pickProject();
    assert.equal((await setting("enable")).ok, false, "the picker alone has not committed a project");
    await desktop.listProject({ projectRoot: root });
    assert.deepEqual(await setting("enable"), { ok: true, value: { available: true, enabled: true } });
    const original = config();
    const stored = readLaunchRegistry(privateLaunchDirectory(profile), installation).grants[0];
    assert.deepEqual(launch.projects().map(({ projectRoot, id }) => ({ projectRoot, id })), [{ projectRoot: root, id: stored.id }]);
    assert.equal(stored.secretHash, launchDigest(original.ANS_MCP_LAUNCH_SECRET));
    assert.equal(JSON.stringify(stored).includes(original.ANS_MCP_LAUNCH_SECRET), false);
    assert.equal(launch.take(writeRequest(original, Date.now() - 1)), undefined);
    assert.equal(launch.take(writeRequest(original, Date.now() + 30_000, true)), undefined);
    const wrongAccount = createExternalAiLaunchAccess({ ...options, unseal: () => "another-account" });
    assert.equal(wrongAccount.take(writeRequest(original)), undefined);
    assert.deepEqual(wrongAccount.projects(), [], "the tray cannot reopen another account's grants");
    const once = writeRequest(original);
    assert.equal(launch.take(once)?.grant.runtime, "pi");
    assert.equal(launch.take(once), undefined, "verified requests are single use");
    assert.equal((await setting("copy", "codex")).ok, true);
    const rotated = config();
    assert.notEqual(rotated.ANS_MCP_LAUNCH_SECRET, original.ANS_MCP_LAUNCH_SECRET);
    assert.equal(launch.take(writeRequest(original)), undefined);
    assert.equal(launch.take(writeRequest(rotated))?.grant.runtime, "codex");

    await desktop.pickProject(() => true, "launch");
    await desktop.listProject({ projectRoot: root });
    assert.deepEqual(await setting("status"), { ok: true, value: { available: false, enabled: true } });
    assert.equal((await setting("copy", "claude")).ok, false);
    assert.deepEqual(await setting("disable"), { ok: true, value: { available: false, enabled: false } });
    assert.equal(launch.take(writeRequest(rotated)), undefined);

    await desktop.pickProject();
    await desktop.listProject({ projectRoot: root });
    assert.equal((await setting("enable")).ok, true);
    const replaced = config();
    fs.renameSync(root, path.join(base, "previous-project"));
    fs.mkdirSync(root);
    assert.equal(launch.take(writeRequest(replaced)), undefined, "a reused directory path cannot redeem the original identity");
    assert.deepEqual(launch.projects(), [], "the tray cannot reopen a replaced directory");
  } finally {
    desktop.disposeProjectDocuments();
    await host.close();
    fixture.cleanup();
  }
});

test("external AI MCP launch accepts the packaged Windows and macOS bridge layouts", () => {
  assert.equal(isExternalAiLaunchPlatform("win32"), true);
  assert.equal(isExternalAiLaunchPlatform("darwin"), true);
  assert.equal(isExternalAiLaunchPlatform("linux"), false);
  const winExecutable = "C:\\Program Files\\ANS Studio\\ANS Studio.exe";
  const winBridge = "C:\\Program Files\\ANS Studio\\resources\\app\\app\\desktop\\external-ai-mcp.mjs";
  const macExecutable = "/Applications/ANS Studio.app/Contents/MacOS/ANS Studio";
  const macBridge = "/Applications/ANS Studio.app/Contents/Resources/app/app/desktop/external-ai-mcp.mjs";
  assert.equal(packagedLaunchBridgePath(winExecutable, "win32"), winBridge);
  assert.equal(packagedLaunchBridgePath(macExecutable, "darwin"), macBridge);
  assert.equal(packagedLaunchBridgePath("/Applications/ANS Studio/Contents/MacOS/ANS Studio", "darwin"), undefined);
  assert.equal(packagedLaunchBridgePath("/Applications/ANS Studio.app/Contents/Resources/ANS Studio", "darwin"), undefined);
  assert.equal(packagedLaunchBridgePath("ANS Studio.app/Contents/MacOS/ANS Studio", "darwin"), undefined);
  assert.equal(packagedLaunchBridgePath("/usr/local/bin/electron", "linux"), undefined);
  assert.equal(sameLaunchPath(winBridge, winBridge.toLowerCase(), "win32"), true);
  assert.equal(sameLaunchPath(macBridge, macBridge, "darwin"), true);
  assert.equal(sameLaunchPath(macBridge, macBridge.toLowerCase(), "darwin"), false);
  assert.equal(sameLaunchPath(macBridge, macBridge.replace("ANS Studio.app", "Another Studio.app"), "darwin"), false);
});

test("external AI MCP project approvals accept local directories in each supported platform syntax", () => {
  for (const directory of ["C:\\Projects\\团队 A", "D:/Projects/B", "\\\\?\\C:\\Projects\\long path"]) {
    assert.equal(isProjectApprovalDirectory(directory, "win32"), true, directory);
  }
  for (const directory of ["/Users/alice/Projects/团队 A", "/Volumes/External Drive/Projects/B", "/"]) {
    assert.equal(isProjectApprovalDirectory(directory, "darwin"), true, directory);
  }
  for (const directory of ["\\\\server\\share", "\\\\?\\UNC\\server\\share", "\\\\.\\C:\\Projects", "/Users/alice/Projects"]) {
    assert.equal(isProjectApprovalDirectory(directory, "win32"), false, directory);
  }
  for (const directory of ["//server/share", "smb://server/share", "/dev", "/Users/../dev/disk0", "file:///Users/alice", "Projects/A", "C:\\Projects\\A", "C:/Projects/A"]) {
    assert.equal(isProjectApprovalDirectory(directory, "darwin"), false, directory);
  }
  for (const platform of ["win32", "darwin"] as const) {
    const prefix = platform === "win32" ? "C:\\" : "/";
    for (const invalid of ["control\u0000", "newline\n", "bidi\u202e", "isolate\u2069", "a".repeat(1024)]) {
      assert.equal(isProjectApprovalDirectory(prefix + invalid, platform), false);
    }
  }
  assert.equal(isProjectApprovalDirectory("/home/alice/Projects", "linux"), false);
});

test("external AI popup invitations only bind after acknowledgement and stay with the approved directory", { skip: !isExternalAiLaunchPlatform() }, async () => {
  const fixture = tempDir("ans-external-ai-project-invitation-");
  try {
    const profile = fs.realpathSync(fixture.dir);
    const first = fs.mkdirSync(path.join(profile, "Project A"), { recursive: true })!;
    const second = fs.mkdirSync(path.join(profile, "Project B"), { recursive: true })!;
    const directory = privateLaunchDirectory(profile);
    const installation = launchInstallation(process.execPath, profile);
    let copied = "";
    let online = true;
    const isCurrent = () => online;
    const access = createExternalAiLaunchAccess({
      profile, executable: process.execPath, seal: value => Buffer.from("local:" + value), unseal: bytes => String(bytes).replace(/^local:/, ""),
      copyText: value => { copied = value; },
    });
    const invite = async () => {
      assert.equal(await access.copyProjectInvitation(isCurrent), true);
      const env = JSON.parse(copied).mcpServers["ans-studio"].env as Record<string, string>;
      assert.equal(env.ANS_MCP_LAUNCH_INVITATION, "1");
      return { id: env.ANS_MCP_LAUNCH_ID, secret: env.ANS_MCP_LAUNCH_SECRET };
    };
    const packet = ({ id }: { id: string }, expires = Date.now() + 30_000) => ({
      id, nonce: randomLaunchCredential(), callbackToken: randomLaunchCredential(), port: 12345, expires,
    });
    const write = (request: ReturnType<typeof signLaunchRequest>) => {
      fs.writeFileSync(launchRequestPath(directory, request.nonce), JSON.stringify(request));
      return request.nonce;
    };
    const project = (requested: string) => externalAiWorkspaceIdentity(requested)!;
    const cold = (client: { id: string; secret: string }) => access.take(write(signLaunchRequest(packet(client), installation, client.secret)));
    const ask = (client: { id: string; secret: string }, requested: string) => signProjectApprovalRequest({
      ...packet(client), directory: requested,
    }, installation, client.secret);
    const a = await invite();
    const b = await invite();
    assert.notEqual(a.id, b.id);
    assert.equal(cold(a), undefined, "an invitation never opens a project before approval");
    assert.deepEqual(access.projects(), []);
    assert.equal(JSON.stringify(readLaunchRegistry(directory, installation)).includes(a.secret), false);

    const signed = ask(a, first);
    assert.equal(await access.takeProjectApproval(write({ ...signed, directory: second } as typeof signed)), undefined);
    assert.equal(await access.takeProjectApproval(write(signLaunchRequest({ ...packet(a), directory: first } as typeof signed, installation, a.secret))), undefined,
      "the ordinary launch signature cannot authorize a project");
    const nonce = write(signed);
    assert.equal(access.take(nonce), undefined);
    const request = await access.takeProjectApproval(nonce);
    assert.deepEqual(request, signed);
    assert.equal(await access.takeProjectApproval(nonce), undefined, "approval requests cannot be replayed");
    assert.ok(request);
    assert.equal(await access.approveProject(request, project(first), "claude", isCurrent, async () => false), "unavailable");
    assert.deepEqual(access.projects(), [], "a disconnected caller must not be bound");

    const retry = (await access.takeProjectApproval(write(ask(a, first))))!;
    assert.equal(await access.approveProject(retry, project(first), "claude", isCurrent, async () => {
      online = false;
      return true;
    }), "unavailable", "stopping service invalidates an in-progress approval");
    online = true;
    assert.deepEqual(access.projects(), []);

    const confirmed = (await access.takeProjectApproval(write(ask(a, first))))!;
    const firstIdentity = project(first);
    assert.equal(await access.approveProject(confirmed, firstIdentity, "claude", isCurrent, async () => {
      assert.deepEqual(access.projects(), [], "this invitation cannot access a project while acknowledgement is pending");
      return true;
    }), "approved");
    assert.deepEqual(cold(a)?.grant.projectRoot, firstIdentity.root);
    assert.equal(cold(a)?.grant.popup, true);
    assert.equal(await access.takeProjectApproval(write(ask(a, second))), undefined);
    assert.equal(await access.approveProject((await access.takeProjectApproval(write(ask(b, first))))!, firstIdentity, "pi", isCurrent,
      async () => assert.fail("an existing authorization must not be replaced from an invitation")), "already-authorized");
    const otherRequest = (await access.takeProjectApproval(write(ask(b, second))))!;
    const beforeMove = project(second);
    fs.renameSync(second, path.join(profile, "previous project B"));
    fs.mkdirSync(second);
    assert.equal(await access.approveProject(otherRequest, beforeMove, "pi", isCurrent, async () => true), "invalid-directory");
    assert.equal(await access.approveProject((await access.takeProjectApproval(write(ask(b, second))))!, project(second), "pi", isCurrent, async () => true), "approved");
    assert.deepEqual(cold(b)?.grant.projectRoot, project(second).root);
    assert.equal(cold(b)?.grant.runtime, "pi");
    const { root: projectRoot, identity } = firstIdentity;
    const selection = { projectRoot, canonicalRoot: projectRoot, identity, selectionId: "launch", selectedAt: "now" };
    assert.equal((await access.request({ action: "disable", projectRoot }, () => selection, () => false, "claude", isCurrent)).ok, true);
    assert.equal(cold(a), undefined);
    assert.equal(await access.takeProjectApproval(write(ask(a, first))), undefined, "revocation cannot recreate a consumed invitation");
    assert.equal(cold(b)?.grant.projectRoot, project(second).root, "revoking A does not affect B");
  } finally { fixture.cleanup(); }
});

test("tray copies one sealed MCP client across concurrent requests, clipboard failure and restart", async () => {
  const fixture = tempDir("ans-external-ai-default-client-");
  try {
    const profile = fs.realpathSync(fixture.dir);
    const installation = launchInstallation(process.execPath, profile);
    const directory = privateLaunchDirectory(profile);
    const file = launchRegistryPath(directory, installation);
    const copies: string[] = [];
    let clipboardAvailable = false;
    const options = { profile, executable: process.execPath,
      seal: (text: string) => Buffer.from("sealed:" + text),
      unseal(bytes: Buffer) {
        const sealed = String(bytes);
        if (!sealed.startsWith("sealed:")) throw new Error("Invalid seal");
        return sealed.slice("sealed:".length);
      },
      copyText(config: string) {
        if (!clipboardAvailable) throw new Error("Clipboard unavailable");
        copies.push(config);
      },
    };
    const first = createExternalAiLaunchAccess(options);
    const copy = (access: typeof first) => access.copyClientConfiguration(() => true);
    assert.deepEqual(await Promise.all([copy(first), copy(first), copy(first)]), [false, false, false]);
    const original = fs.readFileSync(file, "utf8");
    const saved = readLaunchRegistry(directory, installation);
    assert.equal(saved.clients?.length, 1);
    assert.deepEqual(saved.grants, []);
    clipboardAvailable = true;
    assert.deepEqual(await Promise.all([copy(first), copy(first), copy(first)]), [true, true, true]);
    const restarted = createExternalAiLaunchAccess(options);
    assert.equal(await copy(restarted), true);
    assert.equal(copies.length, 4);
    assert.equal(new Set(copies).size, 1);
    assert.equal(fs.readFileSync(file, "utf8"), original);
    const env = JSON.parse(copies[0]!).mcpServers["ans-studio"].env;
    const client = saved.clients![0]!;
    assert.equal(env.ANS_MCP_LAUNCH_ID, client.id);
    assert.equal(env.ANS_MCP_LAUNCH_CLIENT, "1");
    assert.equal(env.ANS_MCP_LAUNCH_INVITATION, undefined);
    assert.equal(original.includes(env.ANS_MCP_LAUNCH_SECRET), false);

    const badSecret = { ...client, sealedDefaultSecret: { invalid: true } };
    const mismatchedSecret = { ...client, sealedDefaultSecret: options.seal(randomLaunchCredential()).toString("base64url") };
    const { sealedDefaultSecret: _removed, ...missingDefaultMarker } = client;
    for (const corrupted of [badSecret, mismatchedSecret, missingDefaultMarker]) {
      const data = JSON.stringify({ ...saved, clients: [corrupted] });
      fs.writeFileSync(file, data);
      assert.equal(await copy(restarted), false);
      assert.equal(fs.readFileSync(file, "utf8"), data);
    }
    fs.writeFileSync(file, "{unreadable");
    assert.equal(await copy(restarted), false);
    assert.equal(fs.readFileSync(file, "utf8"), "{unreadable");
    fs.writeFileSync(file, original);
    const keychainUnavailable = createExternalAiLaunchAccess({ ...options, unseal() { throw new Error("Keychain unavailable"); } });
    assert.equal(await copy(keychainUnavailable), false);
    assert.equal(fs.readFileSync(file, "utf8"), original);
    assert.equal(copies.length, 4);
    assert.equal(await copy(restarted), true);
    assert.equal(copies.at(-1), copies[0]);
  } finally { fixture.cleanup(); }
});

test("external AI MCP client can authorize multiple directories with independently sealed and revocable grants", { skip: !isExternalAiLaunchPlatform() }, async t => {
  const fixture = tempDir("ans-external-ai-client-");
  try {
    const profile = fs.realpathSync(fixture.dir);
    const first = fs.mkdirSync(path.join(profile, "Project A"), { recursive: true })!;
    const second = fs.mkdirSync(path.join(profile, "Project B"), { recursive: true })!;
    const third = fs.mkdirSync(path.join(profile, "Project C"), { recursive: true })!;
    const directory = privateLaunchDirectory(profile);
    const installation = launchInstallation(process.execPath, profile);
    const registryFile = launchRegistryPath(directory, installation);
    let copied = "";
    let online = true;
    const isCurrent = () => online;
    const options = {
      profile, executable: process.execPath, seal: (value: string) => Buffer.from("local:" + value),
      unseal: (bytes: Buffer) => String(bytes).replace(/^local:/, ""), copyText: (value: string) => { copied = value; },
    };
    const other = { id: randomLaunchCredential(), secret: randomLaunchCredential() };
    const secretHash = launchDigest(other.secret);
    const publicKey = launchPublicKey(other.secret);
    const ownerProof = options.seal(launchDigest(["project-client-v1", installation, other.id, publicKey, secretHash])).toString("base64url");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(registryFile, JSON.stringify({ version: 1, installation, grants: [],
      clients: [{ id: other.id, secretHash, publicKey, ownerProof }] }));
    const access = createExternalAiLaunchAccess(options);
    const copy = async () => {
      assert.equal(await access.copyClientConfiguration(isCurrent), true);
      const env = JSON.parse(copied).mcpServers["ans-studio"].env as Record<string, string>;
      assert.equal(env.ANS_MCP_LAUNCH_CLIENT, "1");
      assert.equal(env.ANS_MCP_LAUNCH_INVITATION, undefined);
      return { id: env.ANS_MCP_LAUNCH_ID, secret: env.ANS_MCP_LAUNCH_SECRET };
    };
    const packet = ({ id }: typeof other) => ({
      id, nonce: randomLaunchCredential(), port: 12345, callbackToken: randomLaunchCredential(), expires: Date.now() + 30_000,
    });
    const write = (request: ReturnType<typeof signLaunchRequest>) => {
      fs.writeFileSync(launchRequestPath(directory, request.nonce), JSON.stringify(request));
      return request.nonce;
    };
    const launch = (credential: typeof other, projectId: string | null) =>
      signClientLaunchRequest({ ...packet(credential), projectId }, installation, credential.secret);
    const ask = (credential: typeof other, requested: string) =>
      access.takeProjectApproval(write(signProjectApprovalRequest({ ...packet(credential), directory: requested }, installation, credential.secret)));
    const project = (requested: string) => externalAiWorkspaceIdentity(requested)!;
    const approve = async (credential: typeof other, requested: string) => {
      const request = await ask(credential, requested);
      assert.ok(request);
      let projectId = "";
      const approved = await access.approveProject(request, project(requested), "pi", isCurrent, async reply => {
        assert.equal(typeof reply, "object");
        if (typeof reply === "object") projectId = reply.projectId;
        assert.ok(projectId);
        assert.equal(access.projects().some(grant => launchProjectId(grant.id) === projectId), false);
        return true;
      });
      assert.equal(approved, "approved");
      return projectId;
    };

    const c = await approve(other, third);
    const client = await copy();
    assert.notEqual(client.id, other.id);
    assert.deepEqual(await copy(), client);
    assert.deepEqual((await access.takeClient(write(launch(client, null))))?.projects, []);
    assert.equal(access.take(write(signLaunchRequest(packet(client), installation, client.secret))), undefined);
    const wrongAccount = createExternalAiLaunchAccess({ ...options, unseal: () => "another-account" });
    assert.equal(await wrongAccount.takeClient(write(launch(client, null))), undefined);
    const requested = await ask(client, first);
    assert.ok(requested);
    assert.equal(await access.approveProject(requested, project(first), "pi", isCurrent, async () => false), "unavailable");
    const interrupted = await ask(client, first);
    assert.ok(interrupted);
    assert.equal(await access.approveProject(interrupted, project(first), "pi", isCurrent, async () => {
      online = false;
      return true;
    }), "unavailable");
    online = true;
    assert.deepEqual(access.projects().map(grant => launchProjectId(grant.id)), [c]);

    const a = await approve(client, first);
    const b = await approve(client, second);
    assert.equal(new Set([a, b, c]).size, 3);
    const persisted = readLaunchRegistry(directory, installation);
    const grantA = persisted.grants.find(grant => launchProjectId(grant.id) === a)!;
    const grantB = persisted.grants.find(grant => launchProjectId(grant.id) === b)!;
    assert.equal(grantA.clientId, client.id);
    assert.equal(grantB.clientId, client.id);
    assert.equal(grantA.secretHash, undefined);
    assert.equal(grantB.publicKey, undefined);
    assert.equal(JSON.stringify(persisted).includes(client.secret), false);
    assert.equal(persisted.clients?.find(item => item.id === client.id)?.secretHash, launchDigest(client.secret));
    assert.equal(access.requiresProjectId(grantA), true);
    const damagedDefault = JSON.stringify({ ...persisted, clients: persisted.clients?.map(item =>
      item.id === client.id ? { ...item, sealedDefaultSecret: null } : item) });
    fs.writeFileSync(registryFile, damagedDefault);
    assert.equal(await access.copyClientConfiguration(isCurrent), false);
    assert.equal(fs.readFileSync(registryFile, "utf8"), damagedDefault);
    assert.deepEqual((await access.takeClient(write(launch(other, null))))?.projects.map(grant => launchProjectId(grant.id)), [c]);
    assert.equal(access.authorized(grantA), true, "an existing signed client can still use its valid grant");
    fs.writeFileSync(registryFile, JSON.stringify(persisted));
    const restarted = createExternalAiLaunchAccess(options);
    assert.deepEqual((await restarted.takeClient(write(launch(client, null))))?.projects.map(grant => launchProjectId(grant.id)), [a, b]);
    assert.deepEqual((await restarted.takeClient(write(launch(other, a))))?.projects.map(grant => launchProjectId(grant.id)), [c]);
    const signed = launch(client, a);
    assert.equal(await restarted.takeClient(write({ ...signed, projectId: b } as typeof signed)), undefined);
    const once = write(signed);
    assert.equal((await restarted.takeClient(once))?.request.projectId, a);
    assert.equal(await restarted.takeClient(once), undefined);
    const abandoned = write(launch(client, a));
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
    assert.equal(await restarted.takeClient(abandoned), undefined, "an old signed handoff still expires");
    assert.deepEqual((await restarted.takeClient(write(launch(client, a))))?.projects.map(grant => launchProjectId(grant.id)), [a, b],
      "the same copied client configuration can reconnect with a new signed handoff");

    const conflict = await ask(other, first);
    assert.ok(conflict);
    assert.equal(await access.approveProject(conflict, project(first), "pi", isCurrent,
      async () => assert.fail("another client may not overwrite the first grant")), "already-authorized");
    const { root: projectRoot, identity } = project(first);
    const selection = { projectRoot, canonicalRoot: projectRoot, identity, selectionId: "native", selectedAt: "now" };
    const setting = (action: string) => access.request({ action, projectRoot }, () => selection, () => true, "pi", isCurrent);
    assert.equal((await setting("copy")).ok, false, "copying a scoped configuration cannot rotate a client-owned grant");
    assert.equal(access.authorized(grantA), true);
    fs.writeFileSync(registryFile, JSON.stringify({ ...persisted, grants: persisted.grants.map(grant =>
      grant.id === grantA.id ? { ...grant, clientId: other.id } : grant) }));
    assert.equal(access.authorized({ ...grantA, clientId: other.id }), false, "the desktop seal covers grant ownership");
    assert.deepEqual((await access.takeClient(write(launch(other, null))))?.projects.map(grant => launchProjectId(grant.id)), [c]);
    fs.writeFileSync(registryFile, JSON.stringify(persisted));
    assert.equal((await setting("disable")).ok, true);
    assert.equal(access.authorized(grantA), false);
    assert.equal(access.authorized(grantB), true);
    assert.equal(access.requiresProjectId(grantB), false);
    assert.deepEqual((await access.takeClient(write(launch(client, null))))?.projects.map(grant => launchProjectId(grant.id)), [b]);
    assert.notEqual(await approve(client, first), a, "the same configuration can request a fresh authorization after revocation");

    fs.renameSync(second, path.join(profile, "previous project B"));
    fs.mkdirSync(second);
    assert.equal(access.authorized(grantB), false);
    assert.equal((await access.takeClient(write(launch(client, null))))?.projects.some(grant => grant.id === grantB.id), false);
    const current = readLaunchRegistry(directory, installation);
    const freshA = current.grants.find(grant => grant.projectRoot === first)!;
    assert.equal(access.authorized(freshA), true);
    fs.writeFileSync(registryFile, JSON.stringify({ ...current, clients: current.clients?.filter(item => item.id !== client.id) }));
    assert.equal(access.authorized(freshA), false, "orphaned project grants cannot keep a desktop endpoint authorized");
    assert.equal(await access.copyClientConfiguration(isCurrent), false, "an orphaned client grant cannot initialize another default");
    assert.equal(await access.takeClient(write(launch(client, null))), undefined);
    assert.deepEqual((await access.takeClient(write(launch(other, null))))?.projects.map(grant => launchProjectId(grant.id)), [c]);
  } finally { fixture.cleanup(); }
});

test("external AI startup endpoint stays available past the old deadline until the grant changes", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const selection = { projectRoot: "first", canonicalRoot: "first", selectionId: "native", identity: "identity", selectedAt: "now" };
  let isAuthorized = true;
  let requiresProjectId = false;
  const dispatched: string[] = [];
  const access = createExternalAiLaunchEndpoint({ currentRoot: () => selection.projectRoot, projectVersion: () => 1, selection: () => selection,
    identityMatches: () => true, switchProject: async () => { throw new Error("a launch endpoint cannot switch windows"); },
    dispatch: (_call, project, runtime) => { dispatched.push(`${project.identity}/${runtime}`); return { ok: true, value: "accepted" }; },
    executable: process.execPath, copyText: () => assert.fail("no renderer grant"),
  }, selection, "claude", "launch-bound", () => isAuthorized, () => requiresProjectId);
  try {
    const endpoint = await access.open();
    assert.ok(endpoint);
    assert.deepEqual(Object.keys(endpoint).sort(), ["port", "token"]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await fetch(`http://127.0.0.1:${endpoint.port}/v1/task`, { method: "POST", headers: {
        Authorization: `Bearer ${endpoint.token}`,
      }, body: JSON.stringify({ name, arguments: args }) });
      return await result.json();
    };
    assert.deepEqual(await call("ans_list_projects", {}), { ok: true, value: {
      projects: [{ projectId: "launch-bound", name: "first" }], currentProjectId: "launch-bound",
    } });
    assert.equal((await call("ans_switch_project", { projectId: "another-manual-grant" })).code, "project-not-authorized");
    assert.equal((await call("ans_submit_task", { requestId: "start", requirement: "test scope" })).ok, true);
    assert.deepEqual(dispatched, ["identity/claude"]);
    requiresProjectId = true;
    for (const [name, arguments_] of [
      ["ans_submit_task", { requestId: "omit", requirement: "test scope" }],
      ["ans_revise_task", { taskId: "known-task", requestId: "omit", revision: "test scope" }],
      ["ans_get_task_status", { id: "start", idType: "requestId" }],
      ["ans_get_task_result", { id: "start", idType: "requestId" }],
    ] as const) {
      assert.equal((await call(name, arguments_)).code, "project-id-required");
      assert.equal((await call(name, { ...arguments_, projectId: "another-grant" })).ok, false);
    }
    assert.deepEqual(dispatched, ["identity/claude"]);
    assert.equal((await call("ans_get_task_result", { id: "start", idType: "requestId", projectId: "launch-bound" })).ok, true);
    t.mock.timers.tick(16 * 60_000);
    assert.deepEqual(await access.open(), endpoint, "a still-authorized request reuses the same port and token");
    assert.equal((await call("ans_get_task_status", { id: "start", idType: "requestId", projectId: "launch-bound" })).ok, true);
    isAuthorized = false;
    assert.equal((await call("ans_list_projects", {})).code, "access-revoked");
    assert.equal(await access.open(), undefined);
    await assert.rejects(call("ans_list_projects", {}));
    isAuthorized = true;
    const reopened = await access.open();
    assert.ok(reopened);
    assert.notEqual(reopened.token, endpoint.token, "a replacement listener cannot inherit the disconnected token");
  } finally { access.close(); }
});

test("external AI startup callback authenticates the receiver even if its loopback port is reused", async () => {
  const endpoint = { port: 64001, token: randomLaunchCredential() };
  const intent = { id: randomLaunchCredential(), nonce: randomLaunchCredential(), callbackToken: randomLaunchCredential(),
    expires: Date.now() + 30_000, signature: "unused-in-callback", port: 0 };
  let validReceiver = false;
  let approval = false;
  let listing = false;
  const projects = Array.from({ length: 12 }, (_, index) => ({ projectId: launchProjectId(randomLaunchCredential()), name: "项目目录".repeat(15) + index }));
  const callback = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(body.includes(endpoint.token) || body.includes(intent.callbackToken), false);
    const sealed = JSON.parse(body);
    assert.equal(openLaunchEndpoint(sealed, { ...intent, nonce: randomLaunchCredential() }), undefined);
    if (listing) {
      assert.ok(Buffer.byteLength(body) > 1024);
      const opened = openLaunchProjects(sealed, intent);
      assert.deepEqual(opened?.projects, projects);
      response.writeHead(204, { "X-ANS-Launch-Ack": opened!.acknowledgement }).end();
      return;
    }
    if (approval) {
      assert.equal(openLaunchEndpoint(sealed, intent), undefined, "an approval result is not a project endpoint");
      const opened = openProjectApprovalDecision(sealed, intent);
      assert.equal(opened?.decision, "denied");
      response.writeHead(204, { "X-ANS-Launch-Ack": opened!.acknowledgement }).end();
      return;
    }
    const opened = validReceiver ? openLaunchEndpoint(sealed, intent) : undefined;
    if (opened) assert.deepEqual(opened.endpoint, endpoint);
    response.writeHead(204, opened ? { "X-ANS-Launch-Ack": opened.acknowledgement } : {}).end();
  });
  try {
    intent.port = await new Promise<number>((resolve, reject) => {
      callback.once("error", reject);
      callback.listen(0, "127.0.0.1", () => {
        const address = callback.address();
        if (!address || typeof address === "string") reject(new Error("Callback is not listening"));
        else resolve(address.port);
      });
    });
    assert.equal(await returnLaunchEndpoint(intent, endpoint), false, "a bare 204 cannot acknowledge authorization");
    validReceiver = true;
    assert.equal(await returnLaunchEndpoint(intent, endpoint), true);
    const legacyEndpoint = { ...endpoint, expires: Date.now() + 30_000 };
    assert.equal(await returnLaunchEndpoint(intent, legacyEndpoint), true);
    approval = true;
    assert.equal(await returnLaunchEndpoint(intent, "denied"), true);
    listing = true;
    assert.equal(await returnLaunchEndpoint(intent, { projects }), true);
  } finally { callback.close(); }
});

test("two desktop windows own distinct projects, MCP connections and active work orders", { timeout: 25_000 }, async () => {
  const fixture = tempDir("ans-external-ai-windows-");
  const parent = fs.realpathSync(fixture.dir);
  const first = fs.mkdirSync(path.join(parent, "one"), { recursive: true })!;
  const second = fs.mkdirSync(path.join(parent, "two"), { recursive: true })!;
  const owners = createProjectWindowRegistry<object>();
  const signals = new Map<string, AbortSignal>();
  const host = new DesktopDirectDelivery({ root: path.join(parent, "profile"), runRole: async ({ project, signal }) => {
    assert.ok(signal);
    signals.set(project.projectRoot, signal);
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return "{}";
  } });
  const focused: object[] = [];
  function makeWindow(name: string) {
    const window = {};
    let picked = "";
    let copied = "";
    let closed = false;
    const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => picked, emitEvent: () => {},
      reserveNativeProject: root => {
        const owner = owners.reserve(window, root);
        if (owner) focused.push(owner);
        return !owner;
      },
      claimProjectForWindow: (root, external) => {
        const owner = owners.commit(window, root);
        if (owner && !external) focused.push(owner);
        return !owner;
      } });
    const access = externalAiFixture(desktop, text => { copied = text; });
    const client = new Client({ name, version: "1" });
    const settings = (action: string, projectRoot?: string) =>
      access.request({ action, ...(projectRoot ? { projectRoot } : {}) }, "pi", () => true);
    return {
      window, desktop, settings,
      async pick(projectRoot: string) {
        picked = projectRoot;
        owners.releasePending(window);
        return desktop.pickProject();
      },
      configuration: () => JSON.parse(copied).mcpServers["ans-studio"],
      async connect() {
        assert.equal((await settings("copy")).ok, true);
        await client.connect(new StdioClientTransport(this.configuration()));
      },
      async call(tool: string, args?: Record<string, unknown>) {
        const result = await client.callTool({ name: tool, ...(args ? { arguments: args } : {}) });
        assert.ok(result.structuredContent && typeof result.structuredContent === "object");
        return result.structuredContent as Record<string, unknown>;
      },
      async close() {
        if (closed) return;
        closed = true;
        access.close();
        desktop.disposeProjectDocuments();
        const root = owners.release(window);
        if (root) host.suspendClosedWindowProject(root);
      },
      async disconnect() { await client.close(); },
    };
  }
  const a = makeWindow("ans-window-a");
  const b = makeWindow("ans-window-b");
  const currentId = async (window: typeof a) => {
    const list = await window.call("ans_list_projects");
    return (list.value as { currentProjectId: string }).currentProjectId;
  };
  try {
    assert.equal(await a.pick(first), first);
    assert.equal(owners.owner(first), a.window, "a native selection reserves the directory before listing");
    assert.equal(await b.pick(first), null);
    assert.deepEqual(focused, [a.window]);
    assert.equal((await a.desktop.listProject({ projectRoot: first })).projectRoot, first);
    assert.equal((await a.settings("enable", first)).ok, true);
    await a.connect();
    const aId = await currentId(a);
    assert.equal(await a.pick(second), second);
    await a.desktop.listProject({ projectRoot: second });
    assert.equal((await a.settings("enable", second)).ok, true);
    const secondIdInA = await currentId(a);
    assert.equal((await a.call("ans_switch_project", { projectId: aId })).ok, true);

    assert.equal(await b.pick(second), second);
    assert.equal((await a.call("ans_switch_project", { projectId: secondIdInA })).code, "project-open-in-another-window");
    assert.equal(a.desktop.externalAiCurrentRoot(), first);
    const task = { requestId: "same-request-id", requirement: "Build a sample." };
    assert.equal((await a.call("ans_submit_task", { ...task, projectId: aId })).ok, true);
    for (let tries = 0; !signals.has(first) && tries < 25; tries++) await tick();
    assert.equal(signals.get(first)?.aborted, false);
    await b.desktop.listProject({ projectRoot: second });
    assert.equal(signals.get(first)?.aborted, false, "opening a second project leaves the first work order running");
    assert.equal((await b.settings("enable", second)).ok, true);
    await b.connect();
    const bId = await currentId(b);
    assert.notEqual(bId, secondIdInA);
    assert.notEqual(b.configuration().env.ANS_MCP_TOKEN, a.configuration().env.ANS_MCP_TOKEN);
    assert.notEqual(b.configuration().env.ANS_MCP_PORT, a.configuration().env.ANS_MCP_PORT);
    assert.equal((await b.call("ans_switch_project", { projectId: aId })).code, "project-not-authorized");

    assert.equal((await b.call("ans_submit_task", { ...task, projectId: bId })).ok, true);
    for (let tries = 0; signals.size < 2 && tries < 25; tries++) await tick();
    assert.equal(signals.get(first)?.aborted, false);
    assert.equal(signals.get(second)?.aborted, false);
    await b.close();
    assert.equal(owners.owner(second), undefined);
    assert.equal(owners.owner(first), a.window);
    assert.equal(signals.get(second)?.aborted, true);
    assert.equal(signals.get(first)?.aborted, false);
    assert.equal((await b.call("ans_list_projects")).code, "access-unavailable");
    assert.equal((await a.call("ans_get_task_status", { id: task.requestId, idType: "requestId", projectId: aId })).ok, true);
  } finally {
    await Promise.all([a.close(), b.close()]);
    await Promise.all([a.disconnect(), b.disconnect()]);
    await host.close();
    fixture.cleanup();
  }
});

test("MCP workbench follows the first live submission and fences late replies from an unchanged owner", async () => {
  const calls: string[] = [];
  const holdFirst = Promise.withResolvers<void>();
  const workbench = createMcpWorkbench({ changed: () => { throw new Error("Workbench disappeared"); }, presentCard: () => {} });
  const makeOwner = (name: string, runtime: "claude" | "pi"): McpWorkbenchOwner => {
    const projectRoot = path.resolve(name);
    return {
      projectRoot, projectId: name, name, runtime, authorized: () => true,
      read: () => ({ status: name === "A" ? "execution" : "verification", snapshot: { projectRoot, runtime, delivery: null,
        listing: { projectRoot, viewGeneration: 21, roles: [], primaryRoleId: "chief", hasRoles: true, warnings: [],
          governanceModel: "trio", governanceRecord: { state: "present" } } } }),
      replay() {},
      respond: () => ({ ok: false }),
      async invoke(channel, input) {
        calls.push(name + "/" + channel);
        assert.ok(input && typeof input === "object" && !("mcpWorkbench" in input));
        if (name === "A") await holdFirst.promise;
        return { ok: true, value: null };
      },
    };
  };
  const a = makeOwner("A", "claude");
  const b = makeOwner("B", "pi");
  workbench.update(a);
  workbench.update(b);
  assert.equal(workbench.state().selection, null);
  assert.deepEqual(workbench.state().projects.map(({ name, status, runtime }) => [name, status, runtime]),
    [["A", "execution", "claude"], ["B", "verification", "pi"]]);
  workbench.acceptSubmission(a, { ok: false, value: { taskId: "A", status: "planning" } });
  workbench.acceptSubmission(a, { ok: true, value: { taskId: "old-order", status: "delivered" } });
  assert.equal(workbench.state().selection, null);
  workbench.acceptSubmission(a, { ok: true, value: { taskId: "original-A", status: "executing" } });
  const first = workbench.state().selection!;
  assert.equal(first.projectId, "A");
  assert.equal(first.snapshot?.listing.viewGeneration, first.viewGeneration);
  assert.equal(a.read()?.snapshot.listing.viewGeneration, 21);
  const stillRunning = workbench.invoke("directDeliveryStart", { projectRoot: a.projectRoot, mcpWorkbench: first, requestId: "same-A" }, () => true);
  const second = workbench.select("B").selection!;
  assert.ok(second.viewGeneration > first.viewGeneration);
  assert.equal(second.projectId, "B");
  workbench.acceptSubmission(a, { ok: true, value: { taskId: "new-A", status: "planning" } });
  assert.equal(workbench.state().selection?.projectId, "B");
  assert.equal((await workbench.invoke("directDeliveryDecide", { projectRoot: a.projectRoot, mcpWorkbench: second }, () => true)).ok, false);
  assert.equal((await workbench.invoke("directDeliveryRead", { projectRoot: b.projectRoot, mcpWorkbench: second }, () => false)).ok, false);
  assert.equal((await workbench.invoke("directDeliveryHistory", { projectRoot: b.projectRoot, mcpWorkbench: second }, () => true)).ok, true);
  holdFirst.resolve();
  assert.equal((await stillRunning).ok, false);
  assert.deepEqual(calls, ["A/directDeliveryStart", "B/directDeliveryHistory"]);
  workbench.select(null);
  workbench.acceptSubmission(b, { ok: true, value: { taskId: "new-B", status: "planning" } });
  assert.equal(workbench.state().selection, null);
});

test("MCP workbench replays the original owner's cards and rejects responses from old selections", () => {
  const present: { channel: string; payload: unknown }[] = [];
  const decisions: { owner: string; input: unknown }[] = [];
  const workbench = createMcpWorkbench({ changed() {}, presentCard: (channel, payload) => present.push({ channel, payload }) });
  let authorizedA = true;
  const makeOwner = (name: string): McpWorkbenchOwner => {
    const projectRoot = path.resolve(name);
    const owner: McpWorkbenchOwner = { projectRoot, projectId: name, name, runtime: "claude", authorized: () => name === "B" || authorizedA,
      read: () => undefined, invoke: async () => ({ ok: true, value: null }),
      replay: () => workbench.present(owner, "shell:confirm-request", { id: "same-id", projectRoot, command: "node --test" }),
      respond: (_channel, input) => { decisions.push({ owner: name, input }); return { ok: true }; },
    };
    return owner;
  };
  const a = makeOwner("A");
  const b = makeOwner("B");
  workbench.update(a);
  workbench.update(b);
  workbench.useLocal();
  workbench.acceptSubmission(a, { ok: true, value: { status: "planning", taskId: "A-order" } });
  assert.equal(workbench.state().selection, null);
  const first = workbench.select("A").selection!;
  assert.equal(present.length, 0);
  assert.equal(workbench.ready(first), true);
  assert.deepEqual(present[0]?.payload, { id: "same-id", projectRoot: a.projectRoot, command: "node --test",
    mcpWorkbench: { projectId: first.projectId, viewGeneration: first.viewGeneration } });
  workbench.present(a, "session:operator-queued", { id: "queued", projectRoot: a.projectRoot, waitingFor: "same-id" });
  workbench.present(a, "session:operator-expired", { id: "queued", reason: "expired" });
  assert.deepEqual(present.map(event => event.channel), ["shell:confirm-request", "session:operator-queued", "session:operator-expired"]);
  const second = workbench.select("B").selection!;
  assert.equal(workbench.ready(first), false);
  assert.equal(workbench.ready(second), true);
  assert.equal(workbench.respond("shell:confirm-request", { id: "same-id", allow: true, mcpWorkbench: first }), undefined);
  assert.equal(workbench.respond("shell:confirm-request", { id: "same-id", allow: true }), undefined);
  assert.equal(workbench.respond("shell:confirm-request", { id: "same-id", allow: true, mcpWorkbench: second })?.ok, true);
  assert.deepEqual(decisions, [{ owner: "B", input: { id: "same-id", allow: true } }]);
  const third = workbench.select("A").selection!;
  assert.equal(workbench.ready(third), true);
  authorizedA = false;
  assert.equal(workbench.respond("shell:confirm-request", { id: "same-id", allow: true, mcpWorkbench: third }), undefined);
  assert.equal(workbench.state().selection, null);
});

test("windows serialize concurrent runtime selection updates for different projects", async () => {
  const fixture = tempDir("ans-window-runtime-selection-");
  try {
    const filename = path.join(fixture.dir, "runtime-selection.json");
    const first = path.join(fixture.dir, "one");
    const second = path.join(fixture.dir, "two");
    const writes = await Promise.all([persistProjectRuntime(filename, first, "pi"), persistProjectRuntime(filename, second, "codex")]);
    assert.deepEqual(writes, [{ ok: true }, { ok: true }]);
    const { projects } = JSON.parse(fs.readFileSync(filename, "utf8"));
    assert.equal(projects[first].runtime, "pi");
    assert.equal(projects[second].runtime, "codex");
  } finally { fixture.cleanup(); }
});

test("direct delivery history pages the selected project's completed runs by engine and survives restart", async () => {
  const fixture = tempDir("ans-interface-direct-history-");
  const root = fs.realpathSync(fixture.dir);
  const projectRoot = path.join(root, "project");
  const otherRoot = path.join(root, "other");
  const profileRoot = path.join(root, "profile");
  fs.mkdirSync(projectRoot);
  fs.mkdirSync(otherRoot);
  const identity = (dir: string) => {
    const stat = fs.statSync(dir);
    return receiptDigest([dir, stat.dev, stat.ino, stat.birthtimeMs]);
  };
  const ledger = createDirectDeliveryLedger(profileRoot);
  const hosts: DesktopDirectDelivery[] = [];
  const desktops: DesktopInterface[] = [];
  const openDesktop = () => {
    const host = new DesktopDirectDelivery({ root: profileRoot,
      runRole: async () => assert.fail("Reading archived history started a role turn.") });
    hosts.push(host);
    const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => projectRoot, emitEvent: () => {} });
    desktops.push(desktop);
    return desktop;
  };
  const seed = (requestId: string, { runtime = "claude", dir = projectRoot, key = identity(dir),
    closed = "delivered" }: { runtime?: DirectDelivery["runtime"]; dir?: string; key?: string;
      closed?: DirectDelivery["closed"] | false } = {}) => {
    const value: DirectDelivery = { id: `delivery-${requestId}`, requestId, projectRoot: dir, identity: key, runtime,
      inputs: [{ id: requestId, text: `Original request ${requestId}`,
        images: [{ type: "image", mimeType: "image/png", data: "private-attachment" }] }],
      decisions: [], jobs: [{ id: `worker-${requestId}`, kind: "worker", role: "owner", title: "Implementation",
        status: "done", detail: "Completed worker handback", attempt: 1, response: "private-model-response" }] };
    ledger.create(dir, requestId, value);
    if (closed) ledger.finish<DirectDelivery>(dir, requestId, current => ({ ...current, closed,
      ...(closed === "delivered" ? { receipt: { digest: "receipt", summary: "Delivered to the project", files: ["app.js"] } } : {}) }));
  };
  try {
    for (let i = 1; i <= 12; i++) {
      seed(`current-${i}`, { closed: i === 3 ? "canceled" : "delivered" });
      if (i === 5) seed("using-pi", { runtime: "pi" });
    }
    seed("former-directory", { key: "another-identity" });
    seed("different-project", { dir: otherRoot });
    seed("active-work", { closed: false });

    const request = { projectRoot, runtime: "claude" };
    const desktop = openDesktop();
    assert.equal((await desktop.directDeliveryHistory(request, () => true)).ok, false);
    assert.equal(await desktop.pickProject(), projectRoot);
    await desktop.listProject({ projectRoot });
    assert.equal((await desktop.directDeliveryHistory(request, () => false)).ok, false);
    assert.equal((await desktop.directDeliveryHistory({ ...request, projectRoot: otherRoot }, () => true)).ok, false);
    for (const beforeId of [0, -1, 1.5, "3", null]) {
      assert.equal((await desktop.directDeliveryHistory({ ...request, beforeId }, () => true)).ok, false);
    }
    assert.equal((await desktop.directDeliveryHistory({ ...request, runtime: "invalid" }, () => true)).ok, false);

    const active = await desktop.directDeliveryRead({ projectRoot }, () => true);
    assert.equal(active.ok && active.value?.id, "delivery-active-work");
    const first = await desktop.directDeliveryHistory(request, () => true);
    assert.ok(first.ok);
    assert.deepEqual(first.value.deliveries.map(delivery => delivery.id),
      Array.from({ length: 10 }, (_, i) => `delivery-current-${12 - i}`));
    assert.equal(first.value.deliveries[0]?.jobs[0]?.detail, "Completed worker handback");
    assert.deepEqual(first.value.deliveries[0]?.receipt?.files, ["app.js"]);
    assert.equal(first.value.deliveries.at(-1)?.inputs[0]?.text, "Original request current-3");
    assert.ok(first.value.nextCursor);
    assert.doesNotMatch(JSON.stringify(first.value), /private-attachment|private-model-response|workspaceRoot|projectRoot/);
    const pi = await desktop.directDeliveryHistory({ ...request, runtime: "pi" }, () => true);
    assert.ok(pi.ok);
    assert.deepEqual(pi.value.deliveries.map(delivery => delivery.id), ["delivery-using-pi"]);

    ledger.finish<DirectDelivery>(projectRoot, "active-work", current => ({ ...current, closed: "delivered" }));
    await hosts[0]!.close();
    const reopened = openDesktop();
    await reopened.pickProject();
    await reopened.listProject({ projectRoot });
    const older = await reopened.directDeliveryHistory({ ...request, beforeId: first.value.nextCursor }, () => true);
    assert.ok(older.ok);
    assert.deepEqual(older.value.deliveries.map(delivery => delivery.id), ["delivery-current-2", "delivery-current-1"]);
    assert.equal(older.value.nextCursor, undefined);
    const refreshed = await reopened.directDeliveryHistory(request, () => true);
    assert.equal(refreshed.ok && refreshed.value.deliveries[0]?.id, "delivery-active-work");

    fs.renameSync(projectRoot, path.join(root, "replaced"));
    fs.mkdirSync(projectRoot);
    await reopened.pickProject();
    await reopened.listProject({ projectRoot });
    assert.deepEqual(await reopened.directDeliveryHistory(request, () => true), { ok: true, value: { deliveries: [] } });
  } finally {
    for (const desktop of desktops) desktop.disposeProjectDocuments();
    await Promise.all(hosts.map(host => host.close()));
    ledger.close();
    fixture.cleanup();
  }
});

test("a revision can be delegated while its original worker is still active", async t => {
  for (const scenario of ["enabled", "resume existing card"] as const) await t.test(scenario, async () => {
    const fixture = tempDir("ans-interface-inflight-revision-");
    const root = fs.realpathSync(fixture.dir);
    const projectRoot = path.join(root, "project");
    const profile = path.join(root, "profile");
    fs.mkdirSync(projectRoot);
    fs.mkdirSync(profile);
    const ledger = createDirectDeliveryLedger(profile);
    const note = "Change the score from one to two.";
    const oldBehavior = "The entry point exposes score one.";
    const newBehavior = "The entry point exposes score two.";
    const oldPlan = {
      schemaVersion: 1, objectives: ["Deliver the score module."], outOfScope: [],
      roles: [{ id: "score-owner", duty: "Implement the score", writePaths: ["score.js"] }],
      workItems: [{ id: "score-item", roleId: "score-owner", dependsOn: [], paths: ["score.js"] }],
      acceptance: [{ id: "AC-1", behavior: oldBehavior, scope: "verification", capability: "module-inspection",
        source: "candidate-file", evidence: ["file"], paths: ["score.js"] }],
    };
    const newPlan = { ...oldPlan, acceptance: [{ ...oldPlan.acceptance[0], behavior: newBehavior }] };
    const releaseWorker = Promise.withResolvers<void>();
    const releaseVerification = Promise.withResolvers<void>();
    const delegations: Parameters<NonNullable<DirectDeliveryProjectPorts["decide"]>>[0][] = [];
    let mode = { enabled: scenario === "enabled", revision: 0 };
    let workerTurns = 0;
    let rebases = 0;
    const ports: DirectDeliveryProjectPorts = { project: { projectRoot, skillRoot: projectRoot, roles: {} }, decisionMode: () => mode,
      async decide(input) {
        if (input.approval.kind !== "change") return;
        delegations.push(input);
        if (scenario === "resume existing card" && mode.revision === 1) return;
        return { id: "approve-change", detail: "The changed criterion matches the explicit customer request." };
      } };
    const files = createDirectFilePort(profile, { windowsLocalAppData: root });
    const host = new DesktopDirectDelivery({ root: profile, files: { ...files, rebase(...args) { rebases++; return files.rebase(...args); } },
      async runRole(input) {
        if (input.roleId === "chief") {
          if (!input.prompt.includes(note)) return JSON.stringify(oldPlan);
          return JSON.stringify({ kind: "change", summary: "Change the score while retaining the module.", contract: newPlan, affectedItemIds: ["score-item"] });
        }
        if (input.roleId === "convener") return JSON.stringify({ assignments: [{ itemId: "score-item", instructions: "Implement the approved score." }] });
        if (input.roleId === "verifier") {
          await releaseVerification.promise;
          return "{}";
        }
        assert.equal(input.roleId, "score-owner");
        const turn = ++workerTurns;
        if (turn === 1) await releaseWorker.promise;
        else assert.match(input.prompt, /Change the score from one to two/);
        input.onStart?.({ turnId: "worker-turn-" + turn, roleId: input.roleId, runtime: input.runtime });
        assert.ok(input.worker);
        const content = `exports.score = ${turn};\n`;
        const targetPath = path.join(input.worker.root, "score.js");
        const write = await input.worker.claimFileWrite({ targetPath, operation: "write", operationId: "score-write-" + turn,
          contentSha256: createHash("sha256").update(content).digest("hex"), signal: input.signal });
        assert.ok(write.ok);
        await fs.promises.writeFile(targetPath, content);
        await write.value.finish("succeeded", "Observed score write.");
        return '{"summary":"Implemented the requested score."}';
      } });
    const readStored = () => ledger.latest<DirectDelivery>(projectRoot);
    const observe = async (predicate: (stored: DirectDelivery) => boolean) => {
      for (let i = 0; i < 150; i++) {
        const stored = readStored();
        if (stored && predicate(stored)) return stored;
        await tick();
      }
      assert.fail(JSON.stringify(readStored()));
    };
    const send = (requestId: string, requirement: string) => host.start({ projectRoot, runtime: "claude", requestId, requirement }, ports);
    try {
      const submitted = await send("initial-score", "Implement a score of one.");
      assert.ok(submitted.ok && submitted.value);
      const id = submitted.value.id;
      const opening = await observe(row => row.approval?.kind === "contract");
      assert.equal((await host.decide(projectRoot, id, opening.approval!.id, "approve", "", ports)).ok, true);
      const started = await observe(() => workerTurns === 1);
      const workerId = started.jobs.find(job => job.kind === "worker" && job.status === "active")!.id;
      const revision = await send("updated-score", note);
      assert.ok(revision.ok && revision.value?.id === id);
      if (scenario === "resume existing card") {
        const pending = await observe(row => row.approval?.kind === "change");
        assert.equal(delegations.length, 0);
        mode = { enabled: true, revision: 1 };
        assert.equal((await host.resume(ports)).ok, true);
        await observe(() => delegations.length === 1);
        for (let i = 0; i < 3; i++) assert.equal((await host.resume(ports)).ok, true);
        await tick(60);
        assert.equal(delegations.length, 1);
        assert.equal(readStored()?.approval?.id, pending.approval?.id);
        mode = { enabled: true, revision: 2 };
        assert.equal((await host.resume(ports)).ok, true);
      }
      const approved = await observe(row => row.change?.status === "applying");
      const change = approved.change!;
      assert.equal(approved.id, id);
      assert.equal(approved.contract?.value.acceptance[0]?.behavior, oldBehavior);
      assert.equal(approved.revisionId, undefined);
      assert.equal(approved.jobs.find(job => job.id === workerId)?.status, "active");
      assert.equal(approved.jobs.find(job => job.id === change.jobId)?.status, "queued");
      assert.equal(rebases, 0);
      const delegated = delegations.at(-1)!;
      assert.equal(delegated.delivery.runtime, "claude");
      assert.equal(delegated.scope?.pendingCustomerChange?.customerMessages.at(-1), note);
      assert.deepEqual(delegated.allowedOptions.map(option => option.id), ["approve-change"]);
      assert.equal(change.decisionId, delegated.approval.id);
      assert.equal(delegated.isApprovalCurrent?.(), false);
      assert.equal(approved.decisions.filter(decision => decision.option === "approve-change" && decision.actor === "delegated").length, 1);
      releaseWorker.resolve();
      const applied = await observe(row => row.revisionId === change.id && workerTurns === 2);
      assert.equal(applied.id, id);
      assert.equal(applied.contract?.value.acceptance[0]?.behavior, newBehavior);
      assert.equal(applied.changeHistory?.at(-1)?.outcome, "applied");
      assert.equal(applied.jobs.find(job => job.id === workerId)?.status, "done");
      assert.equal(rebases, 1);
    } finally {
      releaseWorker.resolve();
      releaseVerification.resolve();
      await host.close();
      ledger.close();
      fixture.cleanup();
    }
  });
});

test("old static evidence cards can reverify the same candidate once without rerunning the owner", async t => {
  for (const scenario of ["pass", "repeat-missing", "real-defect", "baseline-unavailable", "no-missing"] as const) await t.test(scenario, async () => {
    const fixture = tempDir("ans-interface-baseline-recovery-");
    const root = await fs.promises.realpath(fixture.dir);
    const projectDir = path.join(root, "project");
    const profile = path.join(root, "profile");
    fs.mkdirSync(projectDir);
    fs.mkdirSync(profile);
    const projectRoot = await fs.promises.realpath(projectDir);
    fs.writeFileSync(path.join(projectRoot, "entry.mjs"), "export const score = 1;\n");
    fs.writeFileSync(path.join(projectRoot, "unchanged.txt"), "outside the write scope\n");
    const files = createDirectFilePort(profile, { windowsLocalAppData: root });
    const ledger = createDirectDeliveryLedger(profile);
    const hosts: DesktopDirectDelivery[] = [];
    const required = <T,>(result: { ok: true; value: T } | { ok: false; message: string }): T => {
      if (!result.ok) assert.fail(result.message);
      return result.value;
    };
    try {
      const paths = ["entry.mjs", "owner.test.mjs"];
      const deliveryId = "original-delivery";
      const project = { projectRoot, deliveryId };
      const base = required(await files.prepareBaseline({ ...project, operationId: "original-baseline" }, () => true));
      const binding = required(await files.prepareWorker({ ...project, operationId: "original-worker", taskId: "original-worker", base, paths }, () => true));
      const scripts = ["export const score = 2;\n", "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {score} from './entry.mjs';\ntest('score', () => assert.equal(score, 2));\n"];
      const expectedWrites = paths.map((file, index) => {
        const script = scripts[index]!;
        fs.writeFileSync(path.join(binding.workspaceRoot, file), script);
        return { path: file, digest: createHash("sha256").update(script).digest("hex") };
      });
      const worker = required(await files.settleWorker({ binding, base, expectedWrites }, () => true));
      const command = ["--test", "owner.test.mjs"];
      const testEnvironment = { ...process.env };
      delete testEnvironment.NODE_TEST_CONTEXT;
      const testOutput = execFileSync(process.execPath, command, { cwd: binding.workspaceRoot, windowsHide: true,
        env: testEnvironment, encoding: "utf8" });
      assert.match(testOutput, /^[#ℹ] pass 1\r?$/m);
      const candidate = required(await files.integrate({ ...project, operationId: "original-candidate", base, workers: [worker] }, () => true));
      const preview = required(await files.preview({ ...project, baseline: base, candidate, writePaths: paths }));
      const plan = readPlan(JSON.stringify({ schemaVersion: 1, objectives: ["Change the entry score and test it"], outOfScope: [],
        roles: [{ id: "entry-owner", duty: "Maintain the entry", writePaths: paths }],
        workItems: [{ id: "entry-change", roleId: "entry-owner", paths, dependsOn: [] }], acceptance: [
          { id: "AC-1", behavior: "Entry returns the approved score", scope: "verification", capability: "module-inspection", evidence: ["file"], source: "candidate-file", paths: ["entry.mjs"] },
          { id: "AC-2", behavior: "Owner behavior test covers the entry", scope: "self-test", capability: "module-shell", evidence: ["command-receipt"], source: "task-command", workItemId: "entry-change" },
          { id: "AC-3", behavior: "Only the entry and its test changed", scope: "verification", capability: "module-inspection", evidence: ["file"], source: "candidate-file", paths },
        ] }), () => true, true, "worker-test/v1");
      const stat = fs.lstatSync(projectRoot);
      const auditId = "original-audit";
      const value: DirectDelivery = { id: deliveryId, requestId: "original-request", projectRoot,
        identity: receiptDigest([projectRoot, stat.dev, stat.ino, stat.birthtimeMs]), runtime: "claude", selfTestProfile: "worker-test/v1",
        inputs: [{ id: "original-request", text: "Change entry scoring" }],
        decisions: [{ id: "contract-approval", option: "approve", label: "Approved contract", actor: "customer", at: new Date(0).toISOString() }],
        contract: { value: plan.contract, digest: plan.digest, decisionId: "contract-approval" }, base,
        integrated: { snapshot: candidate, itemIds: ["entry-change"] }, jobs: [
          { id: binding.taskId, kind: "worker", role: "entry-owner", title: "Implement entry", status: "done", attempt: 1,
            itemId: "entry-change", baseId: base.id, contractDigest: plan.digest, binding, workerReceipt: worker, tests: [{
              profile: "worker-test/v1", turnId: "original-turn", roleId: "entry-owner", toolCallId: "original-test", cwd: binding.workspaceRoot,
              argv: ["node", ...command], reviewedBy: "test fixture", outcome: { exitCode: 0 }, writeAuditPassed: true,
              process: { started: true, transport: { kind: "direct", executable: process.execPath, argv: command } },
              strictAudit: { status: "passed", digest: receiptDigest(worker.changes) }, inputPath: "owner.test.mjs", inputSha256: expectedWrites[1]!.digest,
              inputs: candidate.files.map(({ path, sha256 }) => ({ path, sha256 })),
            }] },
          { id: auditId, kind: "verification", role: "验收", title: "Original verification", status: "done", attempt: 1,
            baseId: candidate.id, contractDigest: plan.digest, detail: "Original report", response: "Original verifier submission" },
        ] };
      const proofs = candidateProofs(value, candidate, candidate.files);
      assert.ok(proofs.every(check => check.proofs.length > 0 && check.missing.length === 0), JSON.stringify(proofs));
      const report: DirectVerification = { candidate: candidate.id, summary: "Original report", rows: proofs.map(check => ({
        id: check.criterionId,
        status: check.criterionId !== "AC-3" || scenario === "no-missing" ? "pass" : scenario === "real-defect" ? "defect" : "missing",
        detail: check.criterionId === "AC-3" ? "Original baseline evidence was absent" : "Verified original evidence",
        evidence: check.proofs.map(proof => proof.id),
      })) };
      const reportDigest = receiptDigest([report, null]);
      value.verification = report;
      value.verificationEvidence = { contractDigest: plan.digest, fingerprints: criterionFingerprints(proofs), rows: report.rows };
      value.publication = { snapshot: preview, reportDigest, digest: directFileDeliveryDigest(value.id, plan.digest, reportDigest, preview) };
      value.approval = { id: receiptDigest([value.id, auditId, report]), kind: "issue", jobId: auditId, summary: "Old issue",
        options: [{ id: "accept-missing", label: "Accept" }, { id: "revise", label: "Revise", requiresDetail: true }, { id: "cancel", label: "End" }] };
      ledger.create(projectRoot, value.requestId, value);
      const isRecoverable = scenario === "pass" || scenario === "repeat-missing";
      const delegated: string[] = [];
      let sent = 0;
      const open = () => {
        const host = new DesktopDirectDelivery({ root: profile,
          files: scenario === "baseline-unavailable" ? { ...files, preview: async () => ({ ok: false, code: "fixture", message: "Baseline unavailable" }) } : files,
          runRole: async input => {
            sent++;
            assert.equal(input.roleId, "verifier");
            assert.match(input.prompt, /已通过回交校验的验收项：\["AC-1","AC-2"\]/);
            assert.match(input.prompt, /本轮待补交的验收项：\["AC-3"\]/);
            const comparison = JSON.parse(/^应用核对的冻结基线与候选差异：(.+)$/m.exec(input.prompt)![1]!);
            assert.deepEqual(comparison.changedPaths, paths);
            assert.equal(comparison.omittedChangedPaths, 0);
            assert.equal(comparison.baselineId, base.id);
            assert.equal(comparison.candidateId, candidate.id);
            assert.deepEqual(comparison.relatedFiles, paths.map((file, index) => ({ path: file,
              baselineSha256: base.files.find(row => row.path === file)?.sha256 ?? null, candidateSha256: expectedWrites[index]!.digest })));
            return JSON.stringify({ candidate: candidate.id, summary: "Reverified", rows: [{ id: "AC-3",
              status: scenario === "repeat-missing" ? "missing" : "pass", detail: "Checked baseline file scope" }] });
          } });
        hosts.push(host);
        return host;
      };
      const ports = { project: { projectRoot, skillRoot: projectRoot, roles: {} } };
      let mode = { enabled: false, revision: 0 };
      const automated = { ...ports, decisionMode: () => mode, async decide(input: { recommendedOption: string }) {
        delegated.push(input.recommendedOption);
        return input.recommendedOption === "reverify-baseline" ? { id: "reverify-baseline" } : undefined;
      } };
      const awaitDelivery = async (host: DesktopDirectDelivery, predicate: (view: DirectDeliveryView) => boolean) => {
        for (let i = 0; i < 200; i++) {
          const view = required(await host.read(projectRoot));
          if (view && predicate(view)) return view;
          await tick();
        }
        assert.fail(JSON.stringify(ledger.latest(projectRoot)));
      };
      const host = open();
      required(await host.resume(automated));
      const refreshed = await awaitDelivery(host, view => view.approval?.summary !== "Old issue");
      assert.equal(refreshed.approval?.id, value.approval.id);
      assert.equal(refreshed.approval?.recommendedOption === "reverify-baseline", isRecoverable);
      assert.equal(sent, 0);
      assert.equal(delegated.length, 0);
      if (scenario !== "pass") await host.close();
      const restarted = scenario === "pass" ? host : open();
      mode = { enabled: true, revision: 1 };
      required(await restarted.resume(automated));
      if (!isRecoverable) {
        await restarted.close();
        assert.equal(sent, 0);
        assert.ok(!delegated.includes("reverify-baseline"));
        return;
      }
      const after = await awaitDelivery(restarted, view => !!view.approval && view.approval.id !== value.approval?.id);
      assert.equal(after.approval?.kind, scenario === "pass" ? "delivery" : "issue");
      assert.equal(after.approval?.options.some(option => option.id === "reverify-baseline"), false);
      assert.deepEqual(after.verification?.rows.map(row => row.status), ["pass", "pass", scenario === "pass" ? "pass" : "missing"]);
      const saved = ledger.get<DirectDelivery>(projectRoot)!;
      assert.equal(sent, 1);
      assert.deepEqual(saved.jobs.find(job => job.verificationRecovery)?.verificationRecovery, { sourceJobId: auditId, report });
      assert.deepEqual(saved.jobs.find(job => job.id === binding.taskId)?.tests, value.jobs[0]!.tests);
      assert.equal(saved.decisions.filter(decision => decision.option === "reverify-baseline" && decision.actor === "delegated").length, 1);
      assert.equal(delegated.filter(option => option === "reverify-baseline").length, 1);
    } finally {
      await Promise.all(hosts.map(host => host.close()));
      ledger.close();
      fixture.cleanup();
    }
  });
});

test("desktop direct delegation runs Planning with only the host-authorized repair and preserves manual control on refusal or interruption", async () => {
  const fixture = tempDir("ans-interface-direct-decision-");
  const projectRoot = fs.realpathSync(fixture.dir);
  type DirectHost = import("../../app/desktop/direct-delivery.ts").DesktopDirectDelivery;
  type Ports = import("../../app/desktop/direct-delivery.ts").DirectDeliveryProjectPorts;
  let capture: Ports | undefined;
  const host = {
    resume: async (ports: Ports) => { capture = ports; return { ok: true as const, value: null }; },
  } as unknown as DirectHost;
  let answer = "{}";
  let entered: (() => void) | undefined;
  let finish: Promise<void> | undefined;
  let aborted = 0;
  const queuedAnswers: string[] = [];
  const prompts: string[] = [];
  const desktop = createDesktopInterface({ directDelivery: host, pickDirectory: async () => projectRoot, emitEvent: () => {},
    preferencesPath: preferencesFilePath(fixture.dir), runtimeOptions: { providerFactories: { claude: options => {
      registerControlledDisplayProfile(options);
      assert.deepEqual(options.tools.map(tool => tool.name), ["read_file", "list_dir"]);
      const events = createEventQueue<SessionEvent>();
      return { composeContext: async role => ({ systemPrompt: role.cardText }), async bindRole() {
        return { async prompt(text) {
          prompts.push(text);
          entered?.();
          await finish;
          events.push({ kind: "message", summary: queuedAnswers.shift() ?? answer });
          events.push({ kind: "settled", summary: "completed", detail: { outcome: "completed" } });
        }, events: () => events.stream, async abort() { aborted += 1; events.close(); }, async dispose() { events.close(); } };
      } };
    } } } });
  const request: Parameters<NonNullable<Ports["decide"]>>[0] = {
    delivery: { id: "original-delivery", requirement: "同一个项目原需求", runtime: "claude", inputs: [], jobs: [], activeWorkers: [], canStart: false },
    approval: { id: "repair-document", kind: "issue", summary: "契约字段格式仍欠修正", details: "保留原工单及范围",
      options: [{ id: "repair-plan", label: "保留草案并从原工单修正" }, { id: "accept-missing", label: "接受缺项" },
        { id: "cancel", label: "结束交付" }] },
    allowedOptions: [{ id: "repair-plan", label: "保留草案并从原工单修正" }],
    recommendedOption: "repair-plan", signal: new AbortController().signal,
  };
  const delegate = () => capture?.decide;
  try {
    await desktop.pickProject();
    await desktop.listProject({ projectRoot });
    assert.equal(delegate(), undefined);
    await desktop.setDecisionJudgeEnabled({ enabled: true });
    const decide = delegate();
    assert.ok(decide);
    answer = JSON.stringify({ id: "repair-plan", detail: "只补验收编号，保持原范围。" });
    assert.deepEqual(await decide(request), { id: "repair-plan", detail: "只补验收编号，保持原范围。" });
    assert.ok(prompts[0]?.includes("同一个项目原需求"));
    assert.ok(prompts[0]?.includes('"id":"repair-plan"'));
    assert.doesNotMatch(prompts[0]!, /accept-missing|结束交付/);
    answer = JSON.stringify({ id: "accept-missing", detail: "不核验就批准" });
    assert.equal(await decide(request), undefined);
    answer = "{}";
    assert.equal(await decide(request), undefined);

    const signal = AbortSignal.abort();
    assert.equal(await decide({ ...request, signal }), undefined);
    assert.equal(prompts.length, 3);

    const revised: typeof request = {
      ...request,
      delivery: { ...request.delivery, requirement: "最初要求橙色" },
      approval: { id: "approved-revision-delivery", kind: "delivery", summary: "修订版已通过验收", options: [{ id: "approve", label: "批准写回" }] },
      allowedOptions: [{ id: "approve", label: "批准写回" }], recommendedOption: "approve",
      scope: {
        approvedCurrentScope: { contractDigest: "d".repeat(64), objectives: ["交付蓝绿色界面"], outOfScope: [],
          roles: [{ id: "ui-owner", writePaths: ["index.html"] }], acceptance: [{ id: "AC-1", behavior: "页面主色为蓝绿色" }] },
        appliedCustomerRevision: { id: "change-fixture", customerMessages: ["明确改为蓝绿色"], summary: "改用蓝绿", approvalId: "signed-change" },
      },
    };
    queuedAnswers.push('已核对后给出结论。\n{"id":"approve","detail":"当前修订已通过。"}',
      '```json\n{"id":"approve","detail":"按已批准的蓝绿色修订交付。"}\n```');
    const beforeCorrection = prompts.length;
    assert.deepEqual(await decide(revised), { id: "approve", detail: "按已批准的蓝绿色修订交付。" });
    assert.equal(prompts.length, beforeCorrection + 2);
    assert.match(prompts[beforeCorrection]!, /"originalRequirement":"最初要求橙色"/);
    assert.match(prompts[beforeCorrection]!, /"approvedCurrentScope":\{[^\n]*交付蓝绿色界面/);
    assert.match(prompts[beforeCorrection]!, /"appliedCustomerRevision":\{[^\n]*明确改为蓝绿色/);
    assert.match(prompts[beforeCorrection + 1]!, /同一张决定卡.*只返回规定的一个 JSON 对象/);

    queuedAnswers.push("{}");
    const beforeRefusal = prompts.length;
    assert.equal(await decide(revised), undefined);
    assert.equal(prompts.length, beforeRefusal + 1);
    queuedAnswers.push("格式错误", "仍未返回 JSON");
    const beforeExhausted = prompts.length;
    assert.equal(await decide(revised), undefined);
    assert.equal(prompts.length, beforeExhausted + 2);

    let pendingApproval = true;
    entered = () => { pendingApproval = false; };
    queuedAnswers.push("旧的非结构化回交");
    const beforeOldApproval = prompts.length;
    assert.equal(await decide({ ...revised, isApprovalCurrent: () => pendingApproval }), undefined);
    assert.equal(prompts.length, beforeOldApproval + 1);

    const reachedAbort = Promise.withResolvers<void>();
    const holdUntilAborted = Promise.withResolvers<void>();
    entered = reachedAbort.resolve;
    finish = holdUntilAborted.promise;
    const controller = new AbortController();
    answer = JSON.stringify({ id: "repair-plan", detail: "已撤销的回合不能处置。" });
    const abortedReply = decide({ ...request, signal: controller.signal });
    await reachedAbort.promise;
    controller.abort();
    holdUntilAborted.resolve();
    assert.equal(await abortedReply, undefined);
    assert.equal(aborted, 1);

    const begun = Promise.withResolvers<void>();
    const stalled = Promise.withResolvers<void>();
    entered = begun.resolve;
    finish = stalled.promise;
    answer = JSON.stringify({ id: "repair-plan", detail: "这是迟到的代决策。" });
    const pending = decide(request);
    await begun.promise;
    await desktop.setDecisionJudgeEnabled({ enabled: false });
    stalled.resolve();
    assert.equal(await pending, undefined);
    assert.equal(delegate(), undefined);
  } finally {
    desktop.disposeProjectDocuments();
    fixture.cleanup();
  }
});

test("three-role desktop registry preserves an active Path B session's fixed workflow adapter", async () => {
  const dir = tempDir("ans-interface-default-path-b-");
  const projectRoot = fs.realpathSync(dir.dir);
  const ref = { projectId: "fixture", instanceId: "dw-existing", definitionId: "path-b", definitionVersion: 6,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const view: DurableProjection = { ref, projectRoot, schema: 2, definitionName: "Path B", action: "b1-impact-readonly",
    engine: "healthy", status: "waiting", stepId: "analyse", stepName: "Analyse", attempt: 1, pendingFacts: 0,
    metadata: { runtime: "demo" }, workflowOwnedDispatch: true };
  const durable = { owns: async () => true, find: async () => view, observeProject: () => () => {}, markSession: async () => {},
    taskEffectClaims: () => undefined } as unknown as DesktopDurableWorkflow;
  const opened: Parameters<typeof import("../../src/pipeline/orchestration/run-role.ts").openRoleSession>[0][] = [];
  const desktop = createDesktopInterface({ pickDirectory: async () => projectRoot, emitEvent: () => {}, durableWorkflow: durable,
    openRoleSessionFn: async input => { opened.push(input); return fakeHandle(); } });
  try {
    await desktop.pickProject();
    const listing = await desktop.listProject({ projectRoot });
    assert.equal(listing.governanceRoleProfile, EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    assert.deepEqual(listing.roles.map(role => role.roleId), ["chief", "convener", "verifier"]);
    assert.equal((await desktop.openSession({ projectRoot, roleId: "convener", runtime: "demo" })).ok, true);
    assert.equal(opened[0]?.project.governanceRoleProfile, EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    assert.equal(opened[0]?.durableFixedWorkflow, true);
    assert.equal(opened[0]?.workflowMode, "fixed");
    assert.equal(opened[0]?.executionContractProfile, undefined);
    assert.equal(opened[0]?.submitExecutionContract, undefined);
  } finally { await desktop.stopSession(); dir.cleanup(); }
});

test("execution-contract starts from the selected main frame, freezes the raw requirement and opens no bootstrap turn", async () => {
  const dir = tempDir("ans-interface-execution-contract-");
  const projectRoot = fs.realpathSync(dir.dir);
  const ref = { projectId: "fixture", instanceId: "dw-contract", definitionId: "path-a", definitionVersion: 12,
    definitionDigest: "a".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT } as const;
  const text = "  原始需求\n保留第二行与首尾空白。  ";
  const request = { projectRoot, text, definitionId: ref.definitionId, source: "preset", expectedDigest: ref.definitionDigest,
    requestId: "contract-window-start", runtime: "demo" };
  let frame = true, expire = false, opens = 0;
  let view: DurableProjection | undefined;
  const issued: { inputId: string; text: string; digest: string; runtime: string }[] = [];
  const durable = { hasStoredBusiness: async () => !!view, find: async () => view, observeProject: () => () => {}, activate: () => {},
    view: () => ({ instance: { instanceId: ref.instanceId } }), store: async () => ({
      async startExecutionContractWorkflow(input: { projectRoot: string; definitionId: string; source: string; expectedDigest: string;
        requestId: string; requirement: (typeof issued)[number] }, current: () => boolean) {
        const { requirement, ...address } = input;
        assert.deepEqual(address, { projectRoot, definitionId: ref.definitionId, source: request.source,
          expectedDigest: ref.definitionDigest, requestId: request.requestId });
        if (expire) frame = false;
        if (!current()) return { ok: false, code: "stale", message: "主窗口已变化" };
        issued.push(requirement);
        view = { ref, engine: "healthy", status: "waiting", schema: 2, definitionName: "Contract",
          projectRoot, stepId: "planner", stepName: "Planner", action: "author-execution-contract", attempt: 1,
          metadata: { runtime: "demo" }, pendingFacts: 0,
          executionContract: { profile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, state: "planning", requirement } };
        return { ok: true, value: view };
      },
    }) } as unknown as DesktopDurableWorkflow;
  const profiles: (string | undefined)[] = [];
  const desktop = createDesktopInterface({ pickDirectory: async () => projectRoot, emitEvent: () => {}, durableWorkflow: durable,
    listProjectFn: async (root, profile) => {
      profiles.push(profile);
      return { ...twoRoleListing(root), hasRoles: false, ...(profile ? { governanceRoleProfile: profile } : {}) };
    }, openRoleSessionFn: async () => { opens++; return fakeHandle(); } });
  try {
    await desktop.listProject({ projectRoot });
    assert.equal((await desktop.startDurableWorkflow(request, () => frame)).ok, false);
    await desktop.pickProject();
    await desktop.listProject({ projectRoot });
    assert.equal((await desktop.startDurableWorkflow(request, () => false)).ok, false);
    assert.equal((await desktop.startDurableWorkflow({ ...request, attachments: [] }, () => frame)).ok, false);
    assert.equal((await desktop.startDurableWorkflow({ ...request, projectRoot: path.join(projectRoot, "other") }, () => frame)).ok, false);
    expire = true;
    assert.equal((await desktop.startDurableWorkflow(request, () => frame)).ok, false);
    expire = false;
    frame = true;
    assert.equal((await desktop.startDurableWorkflow(request, () => frame)).ok, true);
    assert.equal((await desktop.startDurableWorkflow(request, () => frame)).ok, true);
    assert.equal(issued.length, 2);
    assert.deepEqual(issued[0], { inputId: issued[1]!.inputId, text, digest: durableHash(text), runtime: "demo" });
    assert.equal(opens, 0);
    await desktop.listProject({ projectRoot });
    assert.equal(profiles.at(-1), EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    const verifiedListing: ProjectListing = { ...twoRoleListing(projectRoot), governanceRoleProfile: EXECUTION_CONTRACT_GOVERNANCE_PROFILE, hasRoles: false };
    const config = buildProjectConfig(verifiedListing, { accepted: true, source: "test" });
    assert.equal(config.governanceRoleProfile, EXECUTION_CONTRACT_GOVERNANCE_PROFILE);
    assert.equal(config.genesisBootstrap, undefined);
  } finally { await desktop.stopSession(); dir.cleanup(); }
});

test("requestRoleStates：客户仅chief可发；其他角色伪内部来源拒绝，停止/诊断与状态重放仍可用", async () => {
  const t = tempDir("ans-interface-replay-");
  // B5（2026-11-16）：真实 mkdtemp 项目根（B7-3 口径）。v2.0.0 的 Git host action 租约按项目根
  // 全局登记；旧夹具固定 "/proj"（CI 三平台均不存在；本机仅因残留 C:\proj 才绿）会与其它用例的
  // 租约/会话互相污染，CI 稳定报「项目正在处理派发或权限变更」。改用本用例独占临时根。
  const projectRoot = path.join(t.dir, "proj");
  fs.mkdirSync(path.join(projectRoot, "角色卡", "chief"), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, "角色卡", "B"), { recursive: true });
  for (const roleId of ["chief", "B"]) {
    fs.writeFileSync(path.join(projectRoot, "角色卡", roleId, "role-card.md"), `# ${roleId}\n`);
    fs.writeFileSync(path.join(projectRoot, "角色卡", roleId, "boundary.yaml"), `role: ${roleId}\nentries: []\n`);
  }
  const states: Parameters<NonNullable<Parameters<typeof createDesktopInterface>[0]["emitRoleState"]>>[0][] = [];
  const handles: Record<string, FakeHandle> = { chief: fakeHandle(), B: fakeHandle() };
  const listing = twoRoleListing(projectRoot);
  listing.roles[0] = { ...listing.roles[0]!, roleId: "chief", builtIn: true, governanceFunction: "chief" };
  listing.primaryRoleId = "chief";
  listing.governanceModel = "trio";
  const desktop: DesktopInterface = createDesktopInterface({
    pickDirectory: async () => null,
    emitEvent: () => {},
    emitRoleState: (state) => states.push(state),
    listProjectFn: async () => listing,
    buildProjectConfigFn: buildProjectConfig,
    openRoleSessionFn: async (input) => handles[input.roleId]!,
    envFilePath: path.join(t.dir, ".env"),
    piConfigEnv: {},
    runtimeStatePath: path.join(t.dir, "runtime-selection.json"),
  });
  try {
    await desktop.listProject({ projectRoot });
    assert.equal((await desktop.openSession({ projectRoot, roleId: "chief", runtime: "demo" })).ok, true);
    assert.equal((await desktop.openSession({ projectRoot, roleId: "B", runtime: "demo" })).ok, true);
    await tick(30);

    // 两个角色都进入「工作中」（send 挂起未返回）。
    const sendA = desktop.sendSession({ text: "A 的活", target: { roleId: "chief", projectRoot, runtime: "demo" } });
    const sendB = await desktop.sendSession({ text: "B 的活", target: { roleId: "B", projectRoot, runtime: "demo" }, metadata: { background: true, kind: "system" } });
    assert.equal(sendB.ok, false);
    assert.equal(handles.B.sendCalls.length, 0, "Renderer cannot impersonate an internal dispatch/report origin");
    await tick(40);
    assert.ok(states.some((s) => s.roleId === "chief" && s.busy === true), "A 开跑即外推 busy");
    assert.ok(states.some((s) => s.roleId === "B" && s.busy === false), "Diagnostic session stays idle after denied customer send");

    // 晚订阅的渲染侧：主动拉快照 → 重放两条。
    states.length = 0;
    assert.deepEqual(await desktop.requestRoleStates(), { ok: true });
    assert.equal(states.length, 2, "重放应恰好两条（每个在场会话一条）");
    assert.deepEqual(states.map((s) => s.roleId).sort(), ["B", "chief"]);
    assert.equal(states.find(s => s.roleId === "chief")?.busy, true);
    assert.equal(states.find(s => s.roleId === "B")?.busy, false);
    assert.ok(states.every((s) => s.runtime === "demo" && s.projectRoot === projectRoot));

    // 两轮结束 → 重放为闲。
    handles.chief.release();
    handles.B.release();
    await sendA;
    await sendB;
    handles.chief.push({ kind: "settled", summary: "A 结束" });
    handles.B.push({ kind: "settled", summary: "B 结束" });
    await tick(60);
    states.length = 0;
    await desktop.requestRoleStates();
    assert.equal(states.length, 2);
    assert.ok(states.every((s) => s.busy === false), "结束后重放为空闲");
  } finally {
    await desktop.stopSession();
    t.cleanup();
  }
});

test("chief composer uses only the current trusted A11 evidence reply address", async () => {
  const t = tempDir("ans-interface-a11-evidence-reply-");
  const projectRoot = fs.realpathSync(t.dir);
  const ref = { projectId: "project", instanceId: "dw-current", definitionId: "path-a", definitionVersion: 11,
    definitionDigest: "1".repeat(64), executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
  const task = { taskId: "original-operations", roleId: "convener", parentTaskId: ref.instanceId, stage: "A11" as const,
    stageAttempt: 2, executionAttempt: 1 };
  const binding = { requestId: "reply-for-the-current-card", digest: "2".repeat(64), generation: 7 };
  const basis = { branch: "ans/task/game", candidateOid: "3".repeat(40), generation: 7, approvalDigest: "4".repeat(64),
    standard: { path: "docs/quality/signed.md", sha256: "5".repeat(64) } };
  const scope = { kind: "scope-change" as const, binding, replyRequest: binding,
    origin: { stepId: "implement", entry: 14, attempt: 2, task }, document: basis.standard, candidateOid: basis.candidateOid,
    governanceDigest: basis.approvalDigest, evidenceAuditKey: "current-audit", reason: "缺实际证据", options: [] };
  const original: DurableProjection = { schema: 2, ref, projectRoot, status: "waiting", engine: "healthy", stepId: "implement",
    stepName: "A11", action: "operations-implementation", attempt: 2, pendingFacts: 0, metadata: { runtime: "demo" },
    definitionName: "Path A", flowId: "game", blockedRouting: scope, evidenceAudit: { basis, state: "blocked",
      requirements: [], records: [], writePaths: [], missing: [{ requirementId: "AC-15", reason: "缺实际证据" }] },
    pendingTasks: [{ task, taskId: task.taskId, roleId: task.roleId, state: "pending", stepId: "implement", attempt: 2,
      flowId: "game", capability: "operations-implementation", dispatch: { actor: "application", flowId: "game", text: "原任务" } }] };
  let live = original;
  let ambiguous = false;
  let expireDuringSave = false;
  let activations = 0;
  const saved: DurableBlockedScopeReplyInput[] = [];
  const store = { listProjections: async () => ambiguous ? [live, { ...original, ref: { ...ref, instanceId: "dw-other" },
      blockedRouting: { ...scope, origin: { ...scope.origin, task: { ...task, parentTaskId: "dw-other" } } },
      pendingTasks: [{ ...original.pendingTasks![0]!, task: { ...task, parentTaskId: "dw-other" } }] }] : [live],
    lookup: () => live,
    decideBlockedScopeChange: async (actual: typeof ref, reply: DurableBlockedScopeReplyInput, current: () => boolean) => {
      assert.deepEqual(actual, ref);
      if (expireDuringSave) live = { ...live, blockedRouting: { ...scope, replyRequest: { ...binding, generation: 8 } } };
      if (!current()) return { ok: false, message: "原卡已失效" };
      saved.push(reply);
      live = { ...live, blockedRouting: { ...scope, replyRequest: undefined } };
      return { ok: true, value: { state: "pending" } };
    } };
  const durable = { owns: async () => true, store: async () => store, observeProject: () => () => {},
    activate: () => { activations++; } } as unknown as DesktopDurableWorkflow;
  const listing = twoRoleListing(projectRoot);
  listing.roles[0] = { ...listing.roles[0]!, roleId: "chief", builtIn: true, governanceFunction: "chief" };
  listing.primaryRoleId = "chief";
  listing.governanceModel = "trio";
  const chief = fakeHandle();
  const desktop = createDesktopInterface({ pickDirectory: async () => projectRoot, emitEvent: () => {},
    listProjectFn: async () => listing, durableWorkflow: durable, openRoleSessionFn: async () => chief });
  const target = { projectRoot, roleId: "chief", runtime: "demo" as const };
  const text = "停止\n\t请说明还缺哪份原回执。";
  try {
    await desktop.listProject({ projectRoot });
    assert.equal((await desktop.sendSession({ text, target }, () => true)).ok, false);
    assert.equal(await desktop.pickProject(), projectRoot);
    await desktop.listProject({ projectRoot });
    assert.equal((await desktop.sendSession({ text, target }, () => false)).ok, false);
    assert.equal((await desktop.sendSession({ text, target: { ...target, projectRoot: path.join(projectRoot, "other") } }, () => true)).ok, false);
    assert.equal((await desktop.sendSession({ text, target: { ...target, roleId: "B" } }, () => true)).ok, false);
    for (const bad of [{ text, images: [{}] }, { text: "  " }, { text: "x".repeat(4001) }, { text: "a\u0000b" }]) {
      assert.match((await desktop.sendSession({ target, ...bad }, () => true)).error ?? "", /单独提交非空正文/);
    }
    const explicit = await desktop.sendSession({ text: BLOCKED_SCOPE_REPLY_COMMAND, target }, () => false);
    assert.match(explicit.error ?? "", /单独输入回复指令/);
    ambiguous = true;
    assert.match((await desktop.sendSession({ text, target }, () => true)).error ?? "", /没有唯一/);
    ambiguous = false;
    expireDuringSave = true;
    assert.equal((await desktop.sendSession({ text, target }, () => true)).error, "原卡已失效");
    expireDuringSave = false;
    live = original;
    assert.deepEqual(saved, []);
    assert.deepEqual(await desktop.sendSession({ text, target, metadata: { background: true, kind: "system" } }, () => true), { ok: true });
    assert.deepEqual(saved, [{ ...binding, kind: "reply", text, provenance: { source: "customer" } }]);
    assert.equal(activations, 1);
    assert.match((await desktop.sendSession({ text, target }, () => true)).error ?? "", /\/回复当前阻塞/);
    assert.deepEqual(chief.sendCalls, []);
  } finally {
    await desktop.stopSession();
    t.cleanup();
  }
});

test("接线源码钉：session:role-states handler / preload 桥 / 渲染侧主动拉取 / platform 类型", () => {
  const main = read("app/main.ts");
  assert.ok(
    main.includes('registerHandler("session:role-states", () => desktop.requestRoleStates())'),
    "main.ts 应注册 session:role-states → Interface.requestRoleStates",
  );
  const preload = read("app/preload.cjs");
  assert.ok(preload.includes('requestRoleStates: () => ipcRenderer.invoke("session:role-states")'), "preload 应暴露 requestRoleStates");
  const rendererIpc = read("app/renderer/src/chat/ipc.ts");
  assert.ok(rendererIpc.includes("bridge.onRoleState?.(handleRoleState)"), "渲染侧仍订阅 session:role-state");
  assert.ok(rendererIpc.includes("void bridge.requestRoleStates?.()"), "界面加载后主动拉一次快照重放");
  const platform = read("app/renderer/src/lib/platform.ts");
  assert.ok(platform.includes("requestRoleStates?: () => Promise<{ ok: boolean }>"), "platform 桥类型声明");
  const iface = readSessionSource();
  assert.ok(iface.includes("broadcastRoleStates(): void"), "SessionManager 提供快照重放");
});


test("decision权威revision只由主进程推进，非法set不变，重开旧revision失效", async () => {
  const { createDecisionDelegationSwitch } = await import("../../app/desktop/interface.ts");
  const state = createDecisionDelegationSwitch();
  const initial = state.get(); let updates = 0;
  const unsubscribe = state.subscribe(() => { updates++; });
  assert.equal(initial.enabled, false);
  state.set({ enabled: true }); const enabled = state.get();
  assert.ok(enabled.revision > initial.revision);
  state.set({ enabled: false }); state.set({ enabled: true });
  assert.ok(state.get().revision > enabled.revision);
  const current = state.get().revision;
  assert.equal(state.set({ enabled: true, revision: 0 }).ok, false);
  assert.equal(state.get().revision, current);
  assert.equal(updates, 3);
  unsubscribe(); state.reset();
  assert.equal(updates, 3); assert.ok(state.get().revision > current);
});


test("W13 官方pureChat真实lease-busy失败保同attempt引用，重开不跨host且历史行保留", async () => {
  const { dir: root, cleanup } = tempDir("ans-w13-official-failure-");
  const priorWire = process.env.ANS_CODEX_WIRE_API, priorKey = process.env.ANS_W13_LOCAL_HTTP_KEY;
  process.env.ANS_CODEX_WIRE_API = "chat"; process.env.ANS_W13_LOCAL_HTTP_KEY = "fixture-only";
  let requests = 0, desktop: DesktopInterface | undefined;
  let held: { leaseId: string } | undefined;
  const server = createServer((_request, response) => { requests++; response.writeHead(500); response.end("unexpected inference"); });
  try {
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const address = server.address(); assert.ok(address && typeof address !== "string");
    desktop = createDesktopInterface({ pickDirectory: async () => root, emitEvent() {},
      runtimeOptions: { baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKeyEnvVar: "ANS_W13_LOCAL_HTTP_KEY",
        modelId: "w13-local-only", requestAttemptMax: 1, requestFirstByteTimeoutMs: 1000, turnLastResortMs: 3000 },
      envFilePath: path.join(root, ".env"), piConfigEnv: {}, runtimeStatePath: path.join(root, ".runtime-selection.json") });
    assert.equal(await desktop.pickProject(), root); await desktop.listProject({ projectRoot: root });
    const beforeRevision = desktopProjectExecutionInventory(root).revision;
    const lease = beginGitHostAction({ projectRoot: root, kind: "git-mutation" }); assert.ok(lease.ok); held = lease;
    const refused = await desktop.openSession({ projectRoot: root, roleId: "chief", runtime: "codex" });
    assert.equal(refused.ok, false); assert.match(refused.error ?? "", /git-host-coordinator-busy/);
    const failedInventory = desktopProjectExecutionInventory(root); assert.equal(failedInventory.sessions.length, 1);
    const failed = failedInventory.sessions[0]!;
    assert.equal(failed.phase, "open-failed"); assert.deepEqual(failed.errors, ["partial-construction-closure-unproven"]);
    assert.equal(failed.coreSessionId, undefined); assert.ok(failed.openFailureRef);
    assert.deepEqual(Object.keys(failed.openFailureRef).sort(), ["failureId", "source"]);
    assert.equal(failed.openFailureRef.source, "pipeline-role-open-failure");
    const fresh = recheckRoleSessionOpenFailure({ ref: failed.openFailureRef, hostHandleId: failed.hostHandleId,
      projectRoot: root, roleId: "chief", runtime: "codex" });
    assert.equal(fresh?.status, "never-started");
    assert.equal(recheckRoleSessionOpenFailure({ ref: failed.openFailureRef, hostHandleId: `${failed.hostHandleId}-other`,
      projectRoot: root, roleId: "chief", runtime: "codex" }), undefined);
    assert.equal(await inspectRoleSessionOpenFailure({ error: new Error("unknown same-text error"), hostHandleId: failed.hostHandleId }), undefined);
    const published = inspectGitHostCoordinator({ projectRoot: root });
    assert.equal(published.activeAction, "git-mutation", "Failed open never releases another owner's lease");
    assert.deepEqual(published.inventory?.sessions.find(row => row.hostHandleId === failed.hostHandleId)?.openFailureRef, failed.openFailureRef);
    assert.ok(failedInventory.revision > beforeRevision); assert.equal(requests, 0);
    assert.ok(endGitHostAction({ projectRoot: root, leaseId: held.leaseId }).ok); held = undefined;
    const retry = await desktop.openSession({ projectRoot: root, roleId: "chief", runtime: "codex" }); assert.ok(retry.ok, retry.error ?? "retry failed");
    const retried = desktopProjectExecutionInventory(root); assert.equal(retried.sessions.length, 2);
    const live = retried.sessions.find(row => row.phase === "live")!; assert.ok(live);
    assert.notEqual(live.hostHandleId, failed.hostHandleId); assert.ok(live.coreSessionId); assert.equal(live.openFailureRef, undefined);
    assert.equal(live.toolSurface?.factoryProvenance, "default-production"); assert.equal(live.toolSurface?.native?.factory, "codex-chat");
    assert.equal(retried.sessions.find(row => row.hostHandleId === failed.hostHandleId)?.phase, "open-failed");
    assert.equal(recheckRoleSessionOpenFailure({ ref: failed.openFailureRef, hostHandleId: live.hostHandleId,
      projectRoot: root, roleId: "chief", runtime: "codex" }), undefined);
    assert.equal(requests, 0, "Pure preparation/retry does not send inference or start a custom provider");
    if (process.env.ANS_W13_EVIDENCE_DIR) fs.writeFileSync(path.join(process.env.ANS_W13_EVIDENCE_DIR, "official-failure-ref.json"),
      JSON.stringify({ root, refused, failedInventory, published, fresh, retry, retried, requests }, null, 2));
  } finally {
    if (held) endGitHostAction({ projectRoot: root, leaseId: held.leaseId });
    await desktop?.stopSession(); desktop?.disposeProjectDocuments(); server.closeAllConnections();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    if (priorWire === undefined) delete process.env.ANS_CODEX_WIRE_API; else process.env.ANS_CODEX_WIRE_API = priorWire;
    if (priorKey === undefined) delete process.env.ANS_W13_LOCAL_HTTP_KEY; else process.env.ANS_W13_LOCAL_HTTP_KEY = priorKey;
    if (!process.env.ANS_W13_EVIDENCE_DIR) cleanup();
  }
});

test("W13 custom SDK构造真副作用后throw无failureRef，原错误/未知失败库存不变", async () => {
  const { dir: root, cleanup } = tempDir("ans-w13-custom-failure-");
  const marker = path.join(root, "actual-sdk-effect.txt"), original = new Error("owned custom SDK effect then throw");
  let constructions = 0;
  const desktop = createDesktopInterface({ pickDirectory: async () => root, emitEvent() {},
    createRuntimeAdapterFactoryFn: () => () => { constructions++; fs.writeFileSync(marker, "actual custom constructor entered\n"); throw original; },
    envFilePath: path.join(root, ".env"), piConfigEnv: {}, runtimeStatePath: path.join(root, ".runtime-selection.json") });
  try {
    assert.equal(await desktop.pickProject(), root); await desktop.listProject({ projectRoot: root });
    const result = await desktop.openSession({ projectRoot: root, roleId: "chief", runtime: "codex" });
    assert.equal(result.ok, false); assert.equal(result.error, original.message); assert.equal(constructions, 1);
    assert.equal(fs.readFileSync(marker, "utf8"), "actual custom constructor entered\n");
    const inventory = desktopProjectExecutionInventory(root); assert.equal(inventory.sessions.length, 1);
    const failed = inventory.sessions[0]!; assert.equal(failed.phase, "open-failed");
    assert.deepEqual(failed.errors, ["partial-construction-closure-unproven"]); assert.equal(failed.openFailureRef, undefined);
    assert.equal(await inspectRoleSessionOpenFailure({ error: original, hostHandleId: failed.hostHandleId }), undefined);
    const published = inspectGitHostCoordinator({ projectRoot: root }).inventory;
    assert.equal(published?.sessions.find(row => row.hostHandleId === failed.hostHandleId)?.openFailureRef, undefined);
    assert.equal(published?.coverage, "unknown");
    if (process.env.ANS_W13_EVIDENCE_DIR) fs.writeFileSync(path.join(process.env.ANS_W13_EVIDENCE_DIR, "custom-effect-no-ref.json"),
      JSON.stringify({ root, result, constructions, markerContent: fs.readFileSync(marker, "utf8"), inventory, published }, null, 2));
  } finally { await desktop.stopSession(); desktop.disposeProjectDocuments(); if (!process.env.ANS_W13_EVIDENCE_DIR) cleanup(); }
});
