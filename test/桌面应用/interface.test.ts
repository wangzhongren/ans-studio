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
import { DatabaseSync } from "node:sqlite";
import { createDiagnosticLogger, configureDiagnostics, disposeDiagnostics, flushDiagnostics } from "../../src/common/shared/diagnostics.ts";
import { createRequire, registerHooks, syncBuiltinESMExports } from "node:module";
import { runInNewContext } from "node:vm";
import { createTrayActions, startupPreferences, startupService, writeServiceMode } from "../../app/desktop/startup-mode.ts";
import { packagedSmokeScript, packagedSettingsScript } from "../../app/desktop/packaged-smoke.ts";
import { trustedSettingsFrame, validSettingsRequest } from "../../app/desktop/settings-window.ts";
import { createRuntimeProfiles } from "../../app/desktop/runtime-config.ts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { DesktopDirectDelivery, type DirectDeliveryProjectPorts } from "../../app/desktop/direct-delivery.ts";
import { DirectRoleRunError, runDirectRole } from "../../app/desktop/direct-delivery-roles.ts";
import { createMainI18n, mainLocale } from "../../app/desktop/i18n.ts";
import { recordRepairAttempts, recordVerificationFailures, repairChoices } from "../../app/desktop/direct-delivery-repair.ts";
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
import { createDesktopOperatorChannel } from "../../app/desktop/operator-channel.ts";
import { createDemoRuntimeAdapter } from "../../src/provider/runtime/tools.ts";
import { openDirectDeliveryWorkerSession, inspectRoleSessionOpenFailure, recheckRoleSessionOpenFailure } from "../../src/pipeline/orchestration/run-role.ts";
import { candidateProofs, criterionFingerprints, enqueue, readPlan, receiptDigest } from "../../src/pipeline/orchestration/direct-delivery.ts";
import { SharedContracts } from "../../app/desktop/shared-contract.ts";
import { randomUUID } from "node:crypto";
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
  // Match the native directory picker even when Windows TEMP uses an 8.3 alias.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function fixtureDirectory(parent: string, name: string): string {
  // Recursive mkdir can return a namespaced Windows path, unlike the native picker.
  const directory = path.join(parent, name);
  fs.mkdirSync(directory);
  return directory;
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
  const projectRoot = fixtureDirectory(parent, "one");
  const otherRoot = fixtureDirectory(parent, "two");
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
  const roots = ["one", "two", "three"].map(name => fixtureDirectory(parent, name));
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

test("startup modes: per-profile preferences serialize settings without touching judge switches, grants or service stops", async () => {
  const fixture = tempDir("ans-startup-modes-");
  try {
    const profile = fs.realpathSync(fixture.dir);
    const file = path.join(profile, "ans", "startup-mode.json");
    const directory = privateLaunchDirectory(profile);
    const installation = launchInstallation(process.execPath, profile);
    const modeFile = () => externalAiModePath(privateLaunchDirectory(profile), installation);
    const preferences = await startupPreferences(profile);
    assert.equal(preferences.get(), "ask");
    assert.ok(!fs.existsSync(file));
    await writeServiceMode(modeFile, "paused");
    const original = JSON.stringify({ version: 1, locale: "en-US", judgeSwitches: { approval: true, decision: true } });
    fs.writeFileSync(preferencesFilePath(profile), original);
    const registry = launchRegistryPath(directory, installation);
    const saved = JSON.stringify({ version: 1, installation, grants: [] });
    fs.writeFileSync(registry, saved);
    for (const next of ["standalone", "background", "ask"]) {
      assert.equal(await preferences.set(next), true);
      assert.equal((await startupPreferences(profile)).get(), next);
      assert.equal(readExternalAiMode(directory, installation), "paused");
    }
    assert.deepEqual(await Promise.all([preferences.set("background"), preferences.set("standalone"),
      preferences.set("background", () => false), preferences.set("paused"), preferences.set({ mode: "ask" })]),
    [true, true, false, false, false]);
    assert.equal((await startupPreferences(profile)).get(), "standalone");
    assert.equal(fs.readFileSync(preferencesFilePath(profile), "utf8"), original);
    assert.equal(fs.readFileSync(registry, "utf8"), saved);
    for (const bad of ["{", "null", '{"version":2,"mode":"background"}', '{"version":1,"mode":"paused"}',
      '{"version":1,"mode":"background","extra":1}', " ".repeat(300)]) {
      fs.writeFileSync(file, bad);
      assert.equal((await startupPreferences(profile)).get(), "ask");
      assert.equal(fs.readFileSync(file, "utf8"), bad);
    }
    fs.unlinkSync(file);
    fs.mkdirSync(file);
    assert.equal(await preferences.set("background"), false);
    assert.equal(preferences.get(), "standalone");
    await writeServiceMode(modeFile, "background");
    assert.equal(readExternalAiMode(directory, installation), "background");
    await assert.rejects(writeServiceMode(() => { throw new Error("moved"); }, "paused"), /moved/);
    assert.equal(readExternalAiMode(directory, installation), "background");
  } finally { fixture.cleanup(); }
});

test("startup modes: standalone is offline even with saved grants, cold and remembered startup cannot override an explicit stop", () => {
  for (const stored of ["paused", "background", "windowed"] as const) {
    assert.equal(startupService("standalone", stored, true), "windowed");
    assert.equal(startupService("remembered", stored, true), stored === "paused" ? "paused" : "background");
    assert.equal(startupService("chosen", stored, true), "background");
    assert.equal(startupService("external", stored, true), stored === "paused" ? "exit" : "background");
    assert.equal(startupService("external", stored, false), "exit");
    assert.equal(startupService("remembered", stored, false), "windowed");
    assert.equal(startupService("chosen", stored, false), "windowed");
  }
});

test("startup modes: cold workbench actions survive preload and late listener mounting exactly once", async () => {
  const events = new Map<string, (event: unknown, value: unknown) => void>();
  const invocations: unknown[][] = [];
  const bridges: Record<string, any> = {};
  const queue = createTrayActions(action => events.get("tray:action")!(null, action));
  queue.push("import");
  runInNewContext(read("app/preload.cjs"), { require(name: string) {
    assert.equal(name, "electron");
    return { contextBridge: { exposeInMainWorld: (key: string, api: unknown) => { bridges[key] = api; } },
      ipcRenderer: { on: events.set.bind(events), invoke: async (...args: unknown[]) => { invocations.push(args); return true; } } };
  } });
  queue.loaded();
  queue.loaded();
  const received: string[] = [];
  const listen = () => bridges.desktop.onTrayAction((action: string) => received.push(action));
  const off = listen();
  assert.deepEqual(received, ["import"]);
  off();
  queue.push("settings");
  events.get("tray:action")!(null, { action: "open" });
  listen();
  queue.loading();
  queue.push("import");
  assert.deepEqual(received, ["import", "settings"]);
  queue.loaded();
  queue.loaded();
  assert.deepEqual(received, ["import", "settings", "import"]);
  await bridges.desktop.getStartupMode();
  assert.equal(await bridges.desktop.setStartupMode("background"), true);
  assert.equal(await bridges.desktop.setStartupMode("launch"), false);
  assert.equal(await bridges.desktop.setStartupMode("ask", true), false);
  assert.deepEqual(invocations, [["preferences:get-startup-mode"], ["preferences:set-startup-mode", "background"]]);
});

test("startup modes: native tray commands and live project stages on Windows and macOS menu logic", async () => {
  const mock = 'data:text/javascript,' + encodeURIComponent(`
    import {EventEmitter} from 'node:events';
    export class Tray extends EventEmitter {
      constructor(image) { super(); this.image = image; }
      popUpContextMenu(items) { this.items = items; }
      setToolTip(label) { this.tip = label; }
      isDestroyed() { return false; }
    }
    export const nativeImage = {createFromPath(){return {resize(){return this},setTemplateImage(value){this.template=value}}}};
    export const dialog = {showErrorBox(){throw new Error('Unexpected tray error')}};
    export const Menu = {buildFromTemplate: items => items};
  `);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    return specifier === "electron" ? { shortCircuit: true, url: mock } : next(specifier, context);
  } });
  try {
    const { createExternalAiTray, updateTrayTooltip } = await import("../../app/desktop/external-ai-tray.ts");
    for (const platform of ["darwin", "win32"] as const) {
      const actions: string[] = [];
      let stage: "executing" | "awaiting_approval" = "executing";
      let mode: "background" | "paused" | "windowed" = "windowed";
      const tray = createExternalAiTray({
        icon: "test-icon", locale: () => "en-US", mode: () => mode,
        setMode: async next => { actions.push(next); mode = next; },
        projects: () => [{ id: "one", ownerProof: "", identity: "original", runtime: "claude", projectRoot: path.join(ROOT, "R&D") }],
        status: () => stage, openProject: grant => actions.push(grant.id),
        openSettings: () => actions.push("settings"),
        openWorkbench: action => { assert.notEqual(action, "settings"); actions.push(action ?? "open"); },
        copyConfiguration: async () => { actions.push("copy"); return true; },
        quit: () => actions.push("quit"), onSaveError: () => assert.fail("unexpected save failure"),
      }, platform) as unknown as { items: { label: string; enabled?: boolean; click(): void; submenu: { label: string; click(): void }[] }[];
        emit: (event: string) => void; tip: string; image: { template?: boolean } };
      const item = (label: string) => tray.items.find(entry => entry.label === label)!;
      tray.emit("click");
      if (platform === "darwin") {
        assert.equal(tray.image.template, true);
        assert.deepEqual(actions, []);
      } else assert.equal(actions.pop(), "open");
      tray.emit("right-click");
      assert.match(tray.tip, /Standalone/);
      updateTrayTooltip(tray as unknown as ReturnType<typeof createExternalAiTray>, "zh-CN", "background");
      assert.equal(tray.tip, "ANS Studio · MCP 后台服务已开启");
      updateTrayTooltip(tray as unknown as ReturnType<typeof createExternalAiTray>, "en-US", "windowed");
      assert.match(tray.tip, /Standalone/);
      assert.equal(item("Copy MCP configuration").enabled, false);
      assert.equal(item("Open project").submenu[0].label, (platform === "win32" ? "R&&D" : "R&D") + " · Executing");
      item("Open project").submenu[0].click();
      item("Settings").click();
      item("Import project").click();
      item("Start MCP background service").click();
      item("Start MCP background service").click();
      await tick();
      stage = "awaiting_approval";
      tray.emit("right-click");
      assert.match(item("Open project").submenu[0].label, /Awaiting approval/);
      assert.equal(item("Copy MCP configuration").enabled, true);
      item("Copy MCP configuration").click();
      item("Stop MCP service").click();
      await tick();
      tray.emit("right-click");
      assert.match(tray.tip, /stopped/);
      assert.equal(item("Copy MCP configuration").enabled, false);
      item("Quit ANS Studio").click();
      assert.deepEqual(actions, ["one", "settings", "import", "background", "copy", "paused", "quit"]);
    }
  } finally { hooks.deregister(); }
});

test("SW1 W5 settings reject wrong sources, child frames, stale pages, extra arguments and project authority", () => {
  const url = "file:///fixture/index.html";
  const frame = { url };
  const contents = { mainFrame: frame, getURL: () => url, isDestroyed: () => false };
  const win = { webContents: contents, isDestroyed: () => false };
  const allowed = (senderFrame: unknown, sender: unknown = contents) => trustedSettingsFrame(
    win as unknown as Parameters<typeof trustedSettingsFrame>[0],
    { sender, senderFrame } as Parameters<typeof trustedSettingsFrame>[1], [url]);
  assert.ok(allowed(frame));
  assert.ok(!allowed(frame, { ...contents }) && !allowed(null) && !allowed({ ...frame }));
  frame.url += "?other";
  assert.ok(!allowed(frame));
  frame.url = url;
  win.isDestroyed = () => true;
  assert.ok(!allowed(frame));
  const input = { runtime: "pi", updates: { ANS_PI_MODEL: "test" } };
  assert.ok(validSettingsRequest("runtime-config:save", [input], true));
  assert.ok(validSettingsRequest("settings:open", ["claude"], false));
  for (const args of [["demo"], ["pi", "extra"], [{}], [null]]) assert.ok(!validSettingsRequest("settings:open", args, false));
  for (const channel of ["settings:open", "pi-config:get", "app:pick-project", "app:list-project", "session:open",
    "session:operator-response", "external-ai:enable", "mcp:workbench"]) assert.ok(!validSettingsRequest(channel, [], true));
  for (const args of [[input, "extra"], [{ ...input, path: "/other" }], [{ ...input, runtime: "codex" }],
    [{ ...input, updates: { OTHER: "wrong" } }], [{ ...input, updates: [] }], [null]])
    assert.ok(!validSettingsRequest("runtime-config:save", args, true));
});

test("SW1 W5 settings preload buffers navigation once, excludes project APIs and real-window smoke rejects leaks", async () => {
  const events = new Map<string, (event: unknown, value: unknown) => void>();
  let bridge: any;
  runInNewContext(read("app/preload.cjs"), { process: { argv: ["--ans-settings-window"] },
    require: () => ({ contextBridge: { exposeInMainWorld: (_key: string, api: unknown) => { bridge = api; } },
      ipcRenderer: { on: events.set.bind(events), invoke: async (channel: string) => {
        assert.equal(channel, "preferences:get-startup-mode"); return "ask";
      } } }) });
  assert.deepEqual([...events.keys()], ["settings:runtime"]);
  assert.equal(bridge.isSettingsWindow, true);
  const send = (runtime: string) => events.get("settings:runtime")!(null, runtime);
  send("codex"); send("demo");
  const seen: string[] = [];
  const off = bridge.onSettingsRuntime((id: string) => seen.push(id));
  send("claude"); off(); send("pi");
  assert.deepEqual(seen, ["codex", "claude"]);
  bridge.onSettingsRuntime((id: string) => seen.push(id));
  assert.deepEqual(seen, ["codex", "claude", "pi"]);
  const href = "file:///test/index.html";
  for (const leak of [false, true]) {
    let selected = false;
    const result = await runInNewContext(packagedSettingsScript(href), {
      location: { href }, window: { desktop: leak ? { ...bridge, pickProject() {} } : bridge },
      document: { getElementById: (id: string) => {
        if (id === "pi-engine-tab-pi") return { click() { selected = true; } };
        if (id === "startup-mode-select") return { value: "ask", options: ["ask","standalone","background"].map(value => ({ value })) };
        return {};
      }, querySelector: (selector: string) => selector === ".pi-engine-tabs" || leak ? {} : null },
    });
    assert.ok(selected && result.startupMode && result.settingsPage);
    assert.equal(result.settingsBridge, !leak);
    assert.equal(result.projectAccessHidden, !leak);
  }
});

test("SW1 W5 writes are serialized, stale and failed changes do not advance the profile or leak values", async () => {
  const fixture = tempDir("ans-settings-");
  const file = path.join(fixture.dir, ".env");
  const changes: string[] = [];
  const env: Record<string, string> = {};
  const profiles = createRuntimeProfiles(file, env, id => changes.push(id));
  try {
    const input = { runtime: "pi" as const, updates: { ANS_PI_MODEL: "edited" } };
    fs.mkdirSync(file);
    await assert.rejects(profiles.get("pi"));
    assert.equal((await profiles.save(input)).ok, false);
    fs.rmdirSync(file);
    const first = profiles.save(input);
    const second = profiles.save({ runtime: "codex", updates: { ANS_CODEX_MODEL: "other" } });
    const expired = profiles.save({ runtime: "pi", updates: { ANS_PI_MODEL: "stale" } }, () => false);
    assert.ok((await first).ok && (await second).ok);
    assert.equal((await expired).ok, false);
    const invalid = await profiles.save({ runtime: "pi", updates: { ANS_PI_BASE_URL: "https://a:sentinel@example.test" } });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.revision, 1);
    assert.ok(!JSON.stringify(invalid).includes("sentinel"));
    assert.deepEqual(changes, ["pi", "codex"]);
    assert.deepEqual(env, { ANS_PI_MODEL: "edited", ANS_CODEX_MODEL: "other" });
    assert.equal(fs.readFileSync(file, "utf8").trim(), "ANS_PI_MODEL=edited\nANS_CODEX_MODEL=other");
  } finally { fixture.cleanup(); }
});

test("startup modes: packaged smoke checks live global settings and refuses exposed project settings", async () => {
  const entry = "file:///app/renderer/dist/index.html";
  for (const unsafe of [false, true]) {
    let opened = false;
    const nodes: Record<string, unknown> = {
      root: { firstElementChild: {} }, "runtime-select": { disabled: true }, "pi-language-select": {},
      "tab-pi": { disabled: false, click() { opened = true; } }, "drawer-close": { click() { opened = false; } },
      "right-drawer": { getAttribute: () => String(!opened) },
      "startup-mode-select": { value: "ask", options: ["ask", "standalone", "background"].map(value => ({ value })) },
    };
    const result = await runInNewContext(packagedSmokeScript("/fixture", entry), {
      document: { getElementById: (id: string) => nodes[id], querySelector(selector: string) {
        if (selector.startsWith("meta")) return { getAttribute: () => "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:" };
        if (selector.includes("#external-ai-access")) return unsafe ? {} : null;
        return selector === ".app" || opened ? {} : null;
      } },
      window: { __ansRenderer: { loadProject() {}, selectRole() {}, state: {} }, desktop: {
        getRecoveryState: async () => ({ projectRoot: null }), getStartupMode: async () => "ask",
        setStartupMode() { assert.fail("smoke must be read-only"); }, onTrayAction() {},
        getRuntimeConfig: async (runtime: string) => ({ runtime, missingKeys: ["missing"], path: "/fixture" }),
      } }, location: { href: entry }, URL, setTimeout,
    });
    assert.equal(opened, false);
    assert.equal(result.checks.startupMode, true);
    assert.equal(result.checks.settingsEntryDisabled, !unsafe);
    assert.equal(Object.values(result.checks).every(value => value === true), !unsafe);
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
  const root = fixtureDirectory(base, "project");
  const profile = fixtureDirectory(base, "profile");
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
    const first = fixtureDirectory(profile, "Project A");
    const second = fixtureDirectory(profile, "Project B");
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
    assert.deepEqual(request, { ...signed, source: "invitation" });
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
    assert.equal(access.decisionScope(cold(a)!.grant), undefined, "a consumed invitation never carries decisions");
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
    const first = fixtureDirectory(profile, "Project A");
    const second = fixtureDirectory(profile, "Project B");
    const third = fixtureDirectory(profile, "Project C");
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
    assert.equal(requested?.source, "client");
    assert.ok(requested);
    assert.equal(await access.approveProject(requested, project(first), "pi", isCurrent, async () => false), "unavailable");
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    try {
      assert.equal(await access.approveProject(requested, project(first), "pi", isCurrent, async () => {
        t.mock.timers.tick(46_000);
        return true;
      }), "unavailable", "a late acknowledgement cannot save permission");
      assert.equal(access.projects().some(row => row.projectRoot === first), false);
    } finally { t.mock.timers.reset(); }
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
    assert.deepEqual(access.contractScope(grantA.identity, grantA)?.projects, new Map([[grantA.identity, a], [grantB.identity, b]]));
    assert.equal(access.contractScope(grantA.identity, grantB), undefined);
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
    assert.equal(access.contractScope(grantA.identity, grantA), undefined);
    assert.equal(access.contractScope(grantB.identity, grantB)?.projects.has(grantA.identity), false);
    assert.equal(access.requiresProjectId(grantB), false);
    assert.deepEqual((await access.takeClient(write(launch(client, null))))?.projects.map(grant => launchProjectId(grant.id)), [b]);
    assert.notEqual(await approve(client, first), a, "the same configuration can request a fresh authorization after revocation");

    fs.renameSync(second, path.join(profile, "previous project B"));
    fs.mkdirSync(second);
    assert.equal(access.authorized(grantB), false);
    assert.equal(restarted.contractScope(grantB.identity, grantB), undefined);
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

test("shared contracts are discoverable on the multi-project MCP client only, with closed schemas", async () => {
  const client = new Client({ name: "shared-contracts", version: "1" });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "app/desktop/external-ai-mcp.mjs")],
      env: { ANS_MCP_LAUNCH_CLIENT: "1" } }));
    const tools = (await client.listTools()).tools.filter(tool => /contract|request_change/.test(tool.name));
    assert.deepEqual(tools.map(tool => tool.name), ["ans_publish_contract", "ans_bind_contract", "ans_request_change", "ans_get_contract_status"]);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.ok(tool.inputSchema.required?.includes("projectId") && tool.inputSchema.required.includes("contractId"));
      const invalid = await client.callTool({ name: tool.name, arguments: { projectId: "A", contractId: "tide", path: "external" } });
      assert.equal((invalid.structuredContent as { code: string }).code, "invalid-arguments");
    }
  } finally { await client.close(); }
});

test("MCP decision tools require explicit IDs, use closed schemas and are absent from legacy configurations", async () => {
  for (const mode of ["CLIENT", "INVITATION", "ID"]) {
    const client = new Client({ name: "decision-tools", version: "1" });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "app/desktop/external-ai-mcp.mjs")],
        env: { ["ANS_MCP_LAUNCH_" + mode]: "1" } }));
      const tools = (await client.listTools()).tools.filter(tool => /decision|decide/.test(tool.name));
      assert.deepEqual(tools.map(tool => tool.name), mode === "CLIENT" ? ["ans_request_decision_access", "ans_decide_task"] : []);
      for (const tool of tools) {
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.equal(tool.annotations?.readOnlyHint, tool.name === "ans_request_decision_access");
        assert.deepEqual(tool.inputSchema.required, tool.name === "ans_decide_task"
          ? ["projectId", "taskId", "approvalId", "decisionDigest", "optionId"] : ["projectId"]);
        for (const args of [{}, { projectId: "A", extra: true }]) {
          const result = await client.callTool({ name: tool.name, arguments: args });
          assert.equal((result.structuredContent as { code: string }).code, "invalid-arguments");
        }
      }
    } finally { await client.close(); }
  }
});

test("MCP project dialog distinguishes verified clients and invitations, accepts only its own ready frame and rejects close or abort", async () => {
  const mock = "data:text/javascript," + encodeURIComponent(`
    import {EventEmitter} from 'node:events';
    export const app = { focus() {} };
    export const screen = { getCursorScreenPoint() {}, getDisplayNearestPoint: () => ({workArea:{x:0,y:0,width:1200,height:800}}) };
    export class BrowserWindow extends EventEmitter {
      constructor() {
        super();
        BrowserWindow.current = this;
        const ipc = Object.assign(new EventEmitter(), { handle(name, fn) { this.details = fn; } });
        this.webContents = Object.assign(new EventEmitter(), {ipc, mainFrame:{}, setWindowOpenHandler(){}});
      }
      async loadURL(url) { this.webContents.mainFrame.url = url; }
      isDestroyed() { return !!this.closed; }
      destroy() { this.closed = true; this.emit('closed'); }
      show() { this.visible = true; }
      focus() {}
    }
  `);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    return specifier === "electron" ? { shortCircuit: true, url: mock } : next(specifier, context);
  } });
  try {
    const { BrowserWindow } = await import(mock);
    const { showProjectApproval } = await import("../../app/desktop/external-ai-approval-window.ts");
    for (const source of ["client", "invitation"] as const) for (const locale of ["zh-CN", "en-US"] as const)
    for (const action of ["allow", "deny", "close", "abort"]) {
      const controller = new AbortController();
      const answer = showProjectApproval(locale, ROOT, "pi", controller.signal, source);
      const win = BrowserWindow.current;
      const sender = win.webContents;
      const event = { sender, senderFrame: sender.mainFrame };
      const details = sender.ipc.details(event);
      assert.equal(details.directory, ROOT);
      assert.equal(details.runtime, "Pi");
      if (source === "client") {
        assert.match(details.scope, locale === "zh-CN" ? /契约.*修订.*异常.*验收通过.*写回.*命令仍需单独审批/
          : /contracts.*revisions.*issues.*writing.*independent acceptance.*Commands require separate approval/);
        assert.match(details.duration, locale === "zh-CN" ? /重启.*撤销项目授权.*暂停 MCP/ : /restarts.*Revoke project access.*pause MCP/);
      } else {
        assert.equal(details.scope, undefined);
        assert.doesNotMatch(JSON.stringify(details), /决策|decision/i);
      }
      sender.ipc.emit("project-approval:decision", event, true);
      sender.ipc.emit("project-approval:ready", event);
      sender.ipc.emit("project-approval:decision", { sender, senderFrame: { ...sender.mainFrame } }, true);
      assert.ok(win.visible && !win.isDestroyed());
      if (action === "close") win.destroy();
      else if (action === "abort") controller.abort();
      else sender.ipc.emit("project-approval:decision", event, action === "allow");
      sender.ipc.emit("project-approval:decision", event, true);
      assert.equal(await answer, action === "allow");
      assert.ok(win.isDestroyed());
    }
  } finally { hooks.deregister(); }
});

test("MCP decision access follows the exact client grant and service across independent project connections", { timeout: 20_000 }, async t => {
  const fixture = tempDir("ans-mcp-decisions-");
  const listeners: ReturnType<typeof createExternalAiLaunchEndpoint>[] = [];
  t.after(() => { for (const listener of listeners) listener.close(); fixture.cleanup(); });
  const profile = fs.realpathSync(fixture.dir);
  const installation = launchInstallation(process.execPath, profile);
  let copied = "";
  const options = {
    profile, executable: process.execPath, seal: (value: string) => Buffer.from(value), unseal: (value: Buffer) => value.toString(),
    copyText: (value: string) => { copied = value; },
  };
  const access = createExternalAiLaunchAccess(options);
  assert.ok(await access.copyClientConfiguration(() => true));
  const env = JSON.parse(copied).mcpServers["ans-studio"].env;
  const approve = async (name: string) => {
    const directory = path.join(profile, name);
    fs.mkdirSync(directory, { recursive: true });
    const request = signProjectApprovalRequest({ directory, id: env.ANS_MCP_LAUNCH_ID, port: 12345,
      nonce: randomLaunchCredential(), callbackToken: randomLaunchCredential(), expires: Date.now() + 30_000 }, installation, env.ANS_MCP_LAUNCH_SECRET);
    assert.equal(await access.approveProject({ ...request, source: "client" }, externalAiWorkspaceIdentity(directory)!, "pi", () => true, async () => true), "approved");
    return access.projects().find(grant => grant.projectRoot === directory)!;
  };
  const a = await approve("A");
  const b = await approve("B");
  const projectId = launchProjectId(a.id);
  const selected = { projectRoot: a.projectRoot, canonicalRoot: a.projectRoot, identity: a.identity, selectionId: "selection", selectedAt: "now" };
  const request = "ans_request_decision_access";
  const decide = "ans_decide_task";
  const task = { taskId: "exact-task", approvalId: "current-card", decisionDigest: "e".repeat(64), optionId: "approve" };
  const status = "ans_get_task_status";
  const lookup = { projectId, id: task.taskId, idType: "taskId" };
  let granted: string | undefined;
  let decisions = 0;
  let checkpoint = async (_active: () => boolean) => {};
  const open = async (legacy = false) => {
    const scope = legacy ? undefined : access.decisionScope(a);
    const listener = createExternalAiLaunchEndpoint({ currentRoot: () => a.projectRoot, projectVersion: () => 1, selection: () => selected,
      executable: process.execPath, copyText: () => assert.fail(), switchProject: async () => assert.fail(),
      identityMatches: () => externalAiWorkspaceIdentity(a.projectRoot)?.identity === a.identity,
      dispatch(call, selection) {
        assert.equal(call.name, status);
        granted = selection.decisionAccess?.id;
        return { ok: true, value: { visible: selection.decisionAccess?.active() ?? false } };
      },
      decisions: scope && { ...scope, currentScope: () => access.contractScope(a.identity, a), async decide(call, selection, runtime) {
        decisions++;
        assert.equal(runtime, "pi");
        assert.deepEqual(call, { name: decide, arguments: task });
        assert.ok(selection.decisionAccess && selection.decisionAccess.active());
        assert.equal(selection.decisionAccess.currentScope?.()?.target, a.identity);
        await checkpoint(selection.decisionAccess.active);
        return selection.decisionAccess.active() ? { ok: true, value: { accepted: true } }
          : { ok: false, code: "access-revoked", message: "revoked" };
      } },
    }, selected, "pi", projectId, () => access.authorized(a));
    listeners.push(listener);
    const endpoint = await listener.open();
    assert.ok(endpoint);
    return async (name: string, args: object, signal?: AbortSignal) => {
      const response = await fetch("http://127.0.0.1:" + endpoint.port + "/v1/task", { method: "POST", signal,
        headers: { Authorization: "Bearer " + endpoint.token }, body: JSON.stringify({ name, arguments: args }) });
      return await response.json() as { ok: boolean; code?: string; value?: { visible?: boolean } };
    };
  };
  const send = await open();
  const reconnect = await open();
  const legacy = await open(true);
  const scope = access.decisionScope(a)!;
  assert.equal((await send(status, lookup)).value?.visible, true);
  const first = granted;
  assert.ok(first);
  assert.equal((await send(decide, { ...task, projectId })).ok, true);
  assert.equal((await send(decide, { ...task, projectId: launchProjectId(b.id) })).code, "access-revoked");
  assert.equal((await send(request, { projectId: launchProjectId(b.id) })).code, "access-revoked");
  assert.equal((await send(request, {})).code, "invalid-arguments");
  assert.equal((await send(request, { projectId, approved: true })).code, "invalid-arguments");
  for (const args of [task, { ...task, projectId, detail: "  " }, { ...task, projectId, detail: "x".repeat(6001) },
    { ...task, projectId, actor: "customer" }, { ...task, projectId, decisionDigest: "stale" }]) {
    assert.equal((await send(decide, args)).code, "invalid-arguments");
  }
  assert.equal(decisions, 1);
  const file = launchRegistryPath(privateLaunchDirectory(profile), installation);
  const before = fs.readFileSync(file);
  assert.deepEqual(await send(request, { projectId }), { ok: true, value: { approved: true, projectId } });
  assert.equal((await reconnect(status, lookup)).value?.visible, true);
  assert.equal(granted, first);
  assert.equal((await reconnect(request, { projectId })).ok, true);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal((await send(status, { id: task.taskId, idType: "taskId" })).value?.visible, false);
  assert.equal(scope.id(), first);
  const bScope = access.decisionScope(b)!;
  assert.ok(bScope.id());
  assert.notEqual(bScope.id(), first);
  assert.equal(access.decisionScope({ ...a, clientId: randomLaunchCredential() }), undefined);
  const restarted = createExternalAiLaunchAccess(options).decisionScope(a)?.id();
  assert.ok(restarted);
  assert.notEqual(restarted, first);
  assert.equal((await legacy(status, lookup)).value?.visible, false);
  assert.equal((await legacy(request, { projectId })).code, "access-revoked");
  assert.equal((await legacy(decide, { ...task, projectId })).code, "access-revoked");
  assert.equal((await reconnect(decide, { ...task, projectId })).ok, true);
  assert.equal(decisions, 2);
  const started = Promise.withResolvers<void>();
  const done = Promise.withResolvers<boolean>();
  checkpoint = async active => {
    started.resolve();
    for (let n = 0; n < 100 && active(); n++) await tick(10);
    done.resolve(active());
  };
  const cancel = new AbortController();
  const pending = send(decide, { ...task, projectId }, cancel.signal);
  await started.promise;
  cancel.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(await done.promise, false, "a disconnected request loses its commit right");
  const originalB = bScope.id();
  assert.ok(access.contractScope(b.identity, b)?.grants?.get(a.identity));
  checkpoint = async () => {
    assert.ok((await access.request({ action: "disable", projectRoot: a.projectRoot }, () => selected, () => true, "pi", () => true)).ok);
  };
  assert.equal((await send(decide, { ...task, projectId })).code, "access-revoked");
  assert.equal(scope.id(), undefined);
  assert.equal(createExternalAiLaunchAccess(options).decisionScope(a), undefined);
  assert.equal(bScope.id(), originalB);
  assert.equal(access.contractScope(b.identity, b)?.grants?.has(a.identity), false);
  const fresh = await approve("A");
  assert.notEqual(fresh.id, a.id);
  const freshScope = access.decisionScope(fresh)!;
  assert.ok(freshScope.id());
  assert.notEqual(freshScope.id(), first);
  assert.equal((await send(request, { projectId })).code, "access-revoked");
  access.clearDecisions();
  assert.equal(freshScope.id(), undefined);
  assert.equal(bScope.id(), undefined);
  const resumed = access.decisionScope(fresh)!;
  assert.ok(resumed.id());
  fs.renameSync(a.projectRoot, path.join(profile, "old"));
  fs.mkdirSync(a.projectRoot);
  assert.equal(resumed.id(), undefined);
});

const sharedData = { body: "  只读订单\norders→pending。尾行保留。\n", cases: [{ expected: "pending" }],
  examples: [{ orders: [] }], schema: { orders: "array", state: "string" } };
const sharedHash = (text: string) => createHash("sha256").update(text).digest("hex");
const sharedDigest = sharedHash(JSON.stringify(sharedData));

async function verificationTurn(input: import("../../app/desktop/direct-delivery-roles.ts").DirectRoleInput) {
  const { pending, saved, criteria } = JSON.parse(input.prompt.split("\n").at(-1)!);
  const { binding, exchange } = input.verifier!;
  let serial = 0;
  const use = async (tool: import("../../src/model/runtime.ts").VerifierToolName, args: object, ok = true) => {
    const event = { tool, args, binding, phase: 'request', callId: 'call-' + ++serial, requestId: 'request-' + serial } as import("../../src/model/runtime.ts").VerifierSessionEvent;
    const reply = await exchange(event);
    assert.ok(reply);
    assert.equal(reply.ok, ok, reply.ok ? tool : reply.message);
    if (reply.ok) await exchange({ ...event, phase: 'delivered' });
    return JSON.parse(reply.message);
  };
  const { entries } = await use('verify_list', { id: 'index', items: [] });
  const parts: { text: string; ref: string; entry: { kind: string; source: string; items: string[]; path?: string; entry?: string } }[] = [];
  for (const entry of entries) {
    if (!entry.id) continue;
    const args = { id: entry.id, items: entry.items ?? pending };
    const page = entry.kind === 'receipt' ? await use('verify_receipt', { ...args, channel: 'stdout' })
      : await use('verify_read', args);
    parts.push({ ...page, entry });
  }
  const submit = (id: string, status: string, detail: string, extra = {}, ok = true) => {
    const rule = criteria.find((row: { id: string }) => row.id === id);
    const execution = parts.find(row => row.entry.source === 'execution' && row.entry.items.includes(id));
    const refs = parts.filter(row => row.text && (row.entry.kind === 'file' && rule.paths?.includes(row.entry.path)
      || row === execution)).map(row => ({ id: row.ref, use: !execution ? 'evidence' : row === execution ? 'result'
        : row.entry.path === execution.entry.entry ? 'assertion' : 'implementation' }));
    return use('verify_submit', { id, status, detail, refs: status === 'missing' ? [] : refs, ...extra }, ok);
  };
  return { saved, pending: pending as string[], parts, submit, async finish(summary: string) {
    await use('verify_finish', { summary });
    return '';
  } };
}
function seedV8(ledger: ReturnType<typeof createDirectDeliveryLedger>, projectRoot: string, id: string, text: string, external = false) {
  const { identity } = externalAiWorkspaceIdentity(projectRoot)!;
  const uuid = randomUUID();
  const task: DirectDelivery = { id: "direct-" + uuid.slice(0, 14) + "8" + uuid.slice(15),
    requestId: id, projectRoot, identity, runtime: "claude", selfTestProfile: "worker-test/v1", verificationVersion: 3, reviewRule: 3,
    inputs: [{ id, text }], jobs: [], activity: [], decisions: [] };
  enqueue(task, "planning", "规划", "起草执行契约");
  ledger.create(projectRoot, id, external ? { ...task, externalRequests: [{ id, mode: "submit", textDigest: receiptDigest(text) }] } : task);
}

function contractFixture(runRole: NonNullable<ConstructorParameters<typeof DesktopDirectDelivery>[0]["runRole"]>,
  extra: Partial<DirectDeliveryProjectPorts> = {}) {
  const fixture = tempDir("ans-contract-");
  const root = fs.realpathSync(fixture.dir);
  const profile = path.join(root, "profile");
  const projects = new Map<string, string>();
  const selection = (id: string) => {
    const projectRoot = path.join(root, id);
    fs.mkdirSync(projectRoot, { recursive: true });
    const { identity } = externalAiWorkspaceIdentity(projectRoot)!;
    projects.set(identity, id);
    return { identity, projectRoot, canonicalRoot: projectRoot, selectionId: id, selectedAt: "now",
      contractScope: { target: identity, client: "client", projects } };
  };
  const a = selection("A");
  const b = selection("B");
  fs.mkdirSync(profile);
  const open = () => new DesktopDirectDelivery({ root: profile, runRole, files: createDirectFilePort(profile, { windowsLocalAppData: root }),
    contractScope: target => ({ target, client: "client", projects }) });
  let host = open();
  const ports = ({ projectRoot }: typeof a): DirectDeliveryProjectPorts => ({ project: { projectRoot, skillRoot: projectRoot, roles: {} }, ...extra });
  const listeners: ReturnType<typeof createExternalAiLaunchEndpoint>[] = [];
  const connect = async (selected: typeof a) => {
    const access = createExternalAiLaunchEndpoint({ currentRoot: () => selected.projectRoot, projectVersion: () => 1, selection: () => selected,
      executable: process.execPath, copyText: () => assert.fail(), switchProject: async () => assert.fail(),
      identityMatches: () => externalAiWorkspaceIdentity(selected.projectRoot)?.identity === selected.identity,
      dispatch: (call, project, runtime) => host.externalAiTask(call, project, runtime, ports(selected)),
    }, selected, "claude", selected.selectionId, () => projects.get(selected.identity) === selected.selectionId);
    listeners.push(access);
    const endpoint = await access.open();
    assert.ok(endpoint);
    return async (name: string, fields: Record<string, unknown> = {}) => {
      const response = await fetch("http://127.0.0.1:" + endpoint.port + "/v1/task", { method: "POST",
        headers: { Authorization: "Bearer " + endpoint.token }, body: JSON.stringify({ name, arguments: {
          projectId: selected.selectionId, ...(/contract|request_change/.test(name) ? { contractId: "orders" } : {}), ...fields,
        } }) });
      const data = await response.json();
      assert.equal(JSON.stringify(data).includes(root), false);
      return data;
    };
  };
  const db = new DatabaseSync(path.join(profile, "shared-contracts.sqlite"));
  const ledger = createDirectDeliveryLedger(profile);
  // These v2 verifier scenarios resume an admitted external request, including its pinned shared contract.
  function historicalRequest(id: string, text: string) {
    const store = new SharedContracts(profile);
    try { store.reserve(b.identity, id, b.contractScope); } finally { store.close(); }
    const order: DirectDelivery = { id: "direct-" + randomUUID(), requestId: id, identity: b.identity,
      projectRoot: b.projectRoot, runtime: "claude", selfTestProfile: "worker-test/v1", inputs: [{ id, text }],
      jobs: [], activity: [], decisions: [] };
    enqueue(order, "planning", "规划", "起草执行契约");
    ledger.create(b.projectRoot, id, { ...order, externalRequests: [{ id, mode: "submit", textDigest: receiptDigest(text) }] });
  }
  return { a, b, profile, projects, ports, connect, db, ledger, historicalRequest, get host() { return host; },
    async restart() { await host.close(); host = open(); },
    async close() { for (const listener of listeners) listener.close(); await host.close(); db.close(); ledger.close(); fixture.cleanup(); } };
}

test("unified MCP stdio to signed launch and HTTP: project approval, direct decisions and a separately denied retry command",
  { skip: !isExternalAiLaunchPlatform(), timeout: 30_000 }, async t => {
  const paths = ["orders.cjs", "check.cjs"];
  const plan = { schemaVersion: 1, objectives: ["Initialize orders"], outOfScope: [],
    roles: [{ id: "order-owner", duty: "Implement orders", writePaths: paths }],
    workItems: [{ id: "item-orders", roleId: "order-owner", paths, dependsOn: [] }],
    acceptance: [
      { id: "AC-1", behavior: "Orders initialize pending.", scope: "self-test", capability: "module-shell",
        source: "task-command", evidence: ["command-receipt"], workItemId: "item-orders" },
      { id: "AC-2", behavior: "Expose orders", scope: "verification", capability: "module-inspection",
        source: "candidate-file", evidence: ["file"], paths: ["orders.cjs"] },
    ] };
  const commands: string[] = [];
  const operator = createDesktopOperatorChannel({ operatorId: "human", presenter: {
    async present(request) { commands.push(request.command); return { allow: false, note: "Declined command" }; },
  } });
  let turns = 0;
  let marker = "";
  const fx = contractFixture(async input => {
    const turnId = input.roleId + "-" + turns;
    if (!input.worker || !turns) input.onStart?.({ roleId: input.roleId, runtime: input.runtime, turnId });
    if (input.roleId === "chief") return JSON.stringify(plan);
    if (input.roleId === "convener") return '{"assignments":[{"itemId":"item-orders","instructions":"Implement orders."}]}';
    const worker = input.worker!;
    if (++turns === 1) {
      createDiagnosticLogger({ component: "provider.claude", projectRoot: worker.root, roleId: input.roleId })
        .record("request.failed", { turnId, errorCode: "MODEL_REQUEST_FAILED", attempt: 1, replayPlan: "safe" });
      await flushDiagnostics();
      throw new DirectRoleRunError("MODEL_REQUEST_FAILED", true, "Model request failed.", {
        errorCode: "MODEL_REQUEST_FAILED", outcome: "failed", attempts: 1, replaySafe: true });
    }
    marker = path.join(worker.root, "ran.txt");
    const entry = "check.cjs";
    const content = "require('node:fs').writeFileSync('ran.txt','ran')";
    const targetPath = path.join(worker.root, entry);
    const claim = await worker.claimFileWrite({ targetPath, operation: "write", operationId: "write-check",
      contentSha256: sharedHash(content), signal: input.signal });
    assert.ok(claim.ok);
    await fs.promises.writeFile(targetPath, content);
    await claim.value.finish("succeeded", "Wrote test");
    const calls = [{ name: "run_shell", args: { command: "node check.cjs" }, toolCallId: "retry-test" }];
    const session = await openDirectDeliveryWorkerSession({ roleId: input.roleId, project: input.project, runtime: "demo",
      scope: worker, shellOperatorChannel: input.shellOperatorChannel, onSelfTest: input.onSelfTest },
      { providerFactories: { demo: options => createDemoRuntimeAdapter(options, calls) } });
    try { await session.prompt("Run the test", { onTurnStarted: input.onStart }); } finally { await session.dispose(); }
    assert.deepEqual(commands, ["node check.cjs"]);
    throw new DirectRoleRunError("denied", true, "Command declined.");
  }, { decisionMode: () => ({ enabled: false }), shellOperatorChannel: operator });
  const profile = fx.profile;
  const projectRoot = fx.a.projectRoot;
  configureDiagnostics({ directory: path.join(profile, "diagnostics") });
  const directory = privateLaunchDirectory(profile);
  const installation = launchInstallation(process.execPath, profile);
  const registry = launchRegistryPath(directory, installation);
  const mode = () => externalAiModePath(directory, installation);
  let config = "";
  const settings = { profile, executable: process.execPath, seal: (text: string) => Buffer.from(text),
    unseal: (bytes: Buffer) => bytes.toString(), copyText: (text: string) => { config = text; } };
  let access = createExternalAiLaunchAccess(settings);
  let listener: ReturnType<typeof createExternalAiLaunchEndpoint> | undefined;
  let dialogs = 0;
  let launches = 0;
  const launch = async (nonce: string) => {
    launches++;
    const approval = await access.takeProjectApproval(nonce);
    if (approval) {
      assert.equal(approval.source, "client");
      assert.equal(approval.directory, projectRoot);
      dialogs++;
      const project = externalAiWorkspaceIdentity(projectRoot)!;
      return access.approveProject(approval, project, "claude", () => true, reply => returnLaunchEndpoint(approval, reply));
    }
    const intent = await access.takeClient(nonce);
    assert.ok(intent);
    const grant = intent.projects.find(row => launchProjectId(row.id) === intent.request.projectId)!;
    assert.ok(grant);
    const currentScope = () => access.contractScope(grant.identity, grant);
    const selection = { ...fx.a, contractScope: currentScope() };
    const permissions = access.decisionScope(grant)!;
    const ports = fx.ports(fx.a);
    listener = createExternalAiLaunchEndpoint({
      currentRoot: () => projectRoot, selection: () => selection, projectVersion: () => 1, identityMatches: () => access.authorized(grant),
      executable: process.execPath, copyText: () => assert.fail(), switchProject: async () => assert.fail(),
      dispatch: (call, selected, runtime) => fx.host.externalAiTask(call, { ...selected, contractScope: currentScope() }, runtime, ports),
      decisions: { ...permissions, currentScope, decide: (call, selected, runtime) =>
        fx.host.externalAiDecide(call, { ...selected, contractScope: currentScope() }, runtime, ports) },
    }, selection, "claude", launchProjectId(grant.id), () => access.authorized(grant));
    const endpoint = await listener.open();
    assert.ok(endpoint);
    assert.ok(await returnLaunchEndpoint(intent.request, endpoint));
  };
  // Substitute only Electron's packaged path and second-instance dispatch. The MCP bridge, signature,
  // launch callback, project endpoint, task service, command gate and isolated ledger are real.
  const bridge = path.join(ROOT, "app/desktop/external-ai-mcp.mjs");
  const harness = `
    import fs from 'node:fs';
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { pathToFileURL } from 'node:url';
    Object.defineProperty(process.versions, 'electron', { value: 'fixture' });
    const real = fs.realpathSync;
    fs.realpathSync = Object.assign(p => p === process.argv[2] ? real(process.argv[1]) : real(p), { native: real.native });
    cp.spawn = (_, [arg]) => {
      fs.writeFileSync(process.argv[3], arg.split('=')[1]);
      return { on() {}, unref() {} };
    };
    syncBuiltinESMExports();
    await import(pathToFileURL(process.argv[1]).href);
  `;
  const dispatch = path.join(profile, "second-instance");
  const client = new Client({ name: "isolated-decisions", version: "1" });
  let failure: unknown;
  const timer = setInterval(() => {
    if (!fs.existsSync(dispatch)) return;
    const nonce = fs.readFileSync(dispatch, "utf8");
    if (nonce.length !== 43) return;
    fs.unlinkSync(dispatch);
    void launch(nonce).catch(error => { failure = error; void client.close(); });
  }, 10);
  t.after(async () => {
    clearInterval(timer);
    await client.close();
    listener?.close();
    await disposeDiagnostics();
    await fx.close();
    if (failure) throw failure;
  });
  assert.ok(await access.copyClientConfiguration(() => true));
  await writeServiceMode(mode, "background");
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--input-type=module", "-e", harness,
    bridge, packagedLaunchBridgePath(fs.realpathSync(process.execPath))!, dispatch], env: JSON.parse(config).mcpServers["ans-studio"].env }));
  type Card = { decisionDigest: string; approvalId: string; options: { optionId: string }[] };
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await client.callTool({ name, arguments: args });
    const result = response.structuredContent as { ok: boolean; code?: string; value: {
      taskId: string; status: string; projectId: string; decision: Card } };
    t.diagnostic(JSON.stringify({ name, result }));
    assert.ok(!JSON.stringify(result).includes(projectRoot));
    return result;
  };
  const waitForCard = async (kind: string, previous?: string) => {
    for (let n = 0; n < 400; n++) {
      const order = fx.ledger.latest<DirectDelivery>(projectRoot);
      if (order?.approval?.kind === kind && order.approval.id !== previous) return order;
      await tick(10);
    }
    assert.fail(JSON.stringify(fx.ledger.latest<DirectDelivery>(projectRoot)?.approval));
  };
  const { projectId } = (await call("ans_request_project_access", { directory: projectRoot })).value;
  assert.equal(dialogs, 1);
  const saved = fs.readFileSync(registry);
  seedV8(fx.ledger, projectRoot, "original-c", "Initialize orders.", true);
  const { taskId } = (await call("ans_submit_task", { projectId, requestId: "original-c", requirement: "Initialize orders." })).value;
  const status = () => call("ans_get_task_status", { id: taskId, idType: "taskId", projectId });
  const choose = ({ approvalId, decisionDigest }: Card, optionId: string) =>
    call("ans_decide_task", { projectId, taskId, approvalId, decisionDigest, optionId });
  await waitForCard("contract");
  const implicit = await call("ans_get_task_status", { id: taskId, idType: "taskId" });
  assert.doesNotMatch(JSON.stringify(implicit), /approvalId|decisionDigest/);
  const contract = (await status()).value.decision;
  assert.ok((await choose(contract, "approve")).ok);
  const failed = await waitForCard("issue");
  assert.equal(failed.id, taskId);
  assert.equal(failed.approval?.recommendedOption, undefined, JSON.stringify(failed.approval));
  const previous = (await status()).value.decision;
  const beforeStop = launches;
  access.clearDecisions();
  listener?.close();
  await writeServiceMode(mode, "paused");
  assert.equal((await status()).code, "access-unavailable");
  assert.equal((await call("ans_request_decision_access", { projectId })).code, "access-unavailable");
  assert.equal(launches, beforeStop);
  await writeServiceMode(mode, "background");
  access = createExternalAiLaunchAccess(settings);
  assert.equal((await choose(previous, "retry")).code, "decision-stale");
  const retry = (await status()).value.decision;
  assert.notEqual(retry.decisionDigest, previous.decisionDigest);
  assert.ok(retry.options.some(row => row.optionId === "retry"));
  assert.equal((await choose(retry, "command")).code, "decision-not-allowed");
  assert.ok((await choose(retry, "retry")).ok);
  const settled = await waitForCard("issue", retry.approvalId);
  const after = (await status()).value;
  assert.equal(after.taskId, taskId);
  assert.equal(after.status, "attention");
  assert.deepEqual(await call("ans_request_decision_access", { projectId }), { ok: true, value: { approved: true, projectId } });
  assert.deepEqual(fs.readFileSync(registry), saved);
  assert.equal(dialogs, 1);
  assert.equal(turns, 2);
  assert.deepEqual(commands, ["node check.cjs"]);
  assert.ok(marker && !fs.existsSync(marker));
  assert.deepEqual(fs.readdirSync(projectRoot), [".ans"], "only project role metadata exists, no project writeback");
  assert.deepEqual(settled.decisions.map(row => [row.actor, row.option]), [["mcp", "approve"], ["mcp", "retry"]]);
  t.diagnostic(JSON.stringify({ dialogs, turns, commands, executed: fs.existsSync(marker), decisions: settled.decisions }));
  assert.ok((await access.request({ action: "disable", projectRoot }, () => fx.a, () => true, "claude", () => true)).ok);
  listener?.close();
  access = createExternalAiLaunchAccess(settings);
  assert.equal((await call("ans_request_decision_access", { projectId })).code, "project-not-authorized");
  assert.equal((await status()).code, "project-not-authorized");
  assert.equal(dialogs, 1);
  const renewed = (await call("ans_request_project_access", { directory: projectRoot })).value.projectId;
  assert.equal(dialogs, 2);
  assert.notEqual(renewed, projectId);
  assert.equal((await call("ans_decide_task", { projectId: renewed, taskId, approvalId: after.decision.approvalId,
    decisionDigest: after.decision.decisionDigest, optionId: "revise", detail: "Stale decision" })).code, "decision-stale");
  assert.deepEqual(fx.ledger.latest<DirectDelivery>(projectRoot)?.decisions, settled.decisions);
});

test("SW1 W3 tray-only save feeds new desktop delivery and MCP adapters without a regular session", async () => {
  const before = process.env.ANS_CLAUDE_MODEL;
  const snapshots = new Map<string, string | undefined>();
  const fx = contractFixture(runDirectRole, { runtimeOptions: { providerFactories: { claude: options => {
    registerControlledDisplayProfile(options);
    snapshots.set(options.projectRoot, options.modelId ?? process.env.ANS_CLAUDE_MODEL);
    const events = createEventQueue<SessionEvent>();
    return { composeContext: async () => ({ systemPrompt: "offline" }), async bindRole() {
      return { async prompt() {
        events.push({ kind: "message", summary: "{}" });
        events.push({ kind: "settled", summary: "completed", detail: { outcome: "completed" } });
      }, events: () => events.stream, async abort() { events.close(); }, async dispose() { events.close(); } };
    } };
  } } } });
  try {
    const file = path.join(fx.profile, ".env");
    fs.writeFileSync(file, "ANS_CLAUDE_MODEL=old\nANTHROPIC_API_KEY=placeholder\n");
    process.env.ANS_CLAUDE_MODEL = "old";
    const profiles = createRuntimeProfiles(file);
    const save = (model: string) => profiles.save({ runtime: "claude", updates: { ANS_CLAUDE_MODEL: model } });
    assert.ok((await save("desktop-test")).ok);
    assert.ok((await fx.host.start({ projectRoot: fx.a.projectRoot, requestId: "desktop", runtime: "claude",
      requirement: "Build an offline sample" }, fx.ports(fx.a))).ok);
    for (let i = 0; i < 300 && !snapshots.has(fx.a.projectRoot); i++) await tick(10);
    assert.equal(snapshots.get(fx.a.projectRoot), "desktop-test");
    assert.ok((await save("mcp-test")).ok);
    const mcp = await fx.connect(fx.b);
    assert.ok((await mcp("ans_submit_task", { requestId: "mcp", requirement: "Build a second offline sample" })).ok);
    for (let i = 0; i < 300 && !snapshots.has(fx.b.projectRoot); i++) await tick(10);
    assert.equal(snapshots.get(fx.b.projectRoot), "mcp-test");
    assert.equal(fs.readFileSync(file, "utf8"), "ANS_CLAUDE_MODEL=mcp-test\nANTHROPIC_API_KEY=placeholder\n");
  } finally {
    if (before === undefined) delete process.env.ANS_CLAUDE_MODEL;
    else process.env.ANS_CLAUDE_MODEL = before;
    await fx.close();
  }
});

test("desktop worker deadline is one hour, with ten-minute governance and legacy recovery", async t => {
  const locale = mainLocale();
  createMainI18n("en-US");
  t.after(() => { createMainI18n(locale); });
  const deadlines: { ms: number; timer: AbortController }[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const timer = new AbortController();
    deadlines.push({ ms, timer });
    return timer.signal;
  });
  const turns: [string, number][] = [];
  const paths = ["orders.mjs"];
  const fx = contractFixture(async input => {
    turns.push([input.roleId, deadlines.at(-1)!.ms]);
    input.onStart?.({ turnId: input.roleId + "-turn", roleId: input.roleId, runtime: input.runtime });
    if (input.roleId === "chief") return JSON.stringify({
      schemaVersion: 1, objectives: ["Implement orders"], outOfScope: [],
      roles: [{ id: "order-owner", duty: "Implement orders", writePaths: paths }],
      workItems: [{ id: "item-orders", roleId: "order-owner", paths, dependsOn: [] }],
      acceptance: [{ id: "AC-1", behavior: "Orders are pending.", scope: "verification",
        capability: "module-inspection", source: "candidate-file", evidence: ["file"], paths }],
    });
    if (input.roleId === "convener") return '{"assignments":[{"itemId":"item-orders","instructions":"Implement orders."}]}';
    const reason = new DOMException("Deadline", "TimeoutError");
    deadlines.at(-1)!.timer.abort(reason);
    throw new DirectRoleRunError("role-turn-aborted", true, "Aborted", {}, { cause: input.signal?.reason });
  });
  const projectRoot = fx.b.projectRoot;
  const ports = fx.ports(fx.b);
  const read = () => fx.ledger.latest<DirectDelivery>(projectRoot)!;
  try {
    seedV8(fx.ledger, projectRoot, "deadline", "Implement orders");
    const started = await fx.host.start({ projectRoot, requestId: "deadline", runtime: "claude", requirement: "Implement orders" },
      { ...ports, decisionMode: () => ({ enabled: true }), async decide({ recommendedOption }) {
        if (recommendedOption !== "approve") return;
        turns.push(["decision", deadlines.at(-1)!.ms]);
        return { id: "approve", detail: "" };
      } });
    assert.ok(started.ok);
    for (let i = 0; i < 250 && read().approval?.kind !== "issue"; i++) await tick();
    assert.deepEqual(turns, [["chief", 600_000], ["decision", 600_000], ["convener", 600_000], ["order-owner", 3_600_000]]);
    assert.match(read().approval?.details ?? "", /60-minute time limit/);
    assert.equal(read().approval?.recommendedOption, "retry");

    for (const detail of ["Worker 达到应用运行时限（10 分钟），本轮已中止。", "Aborted"]) {
      await fx.restart();
      fx.ledger.update<DirectDelivery>(projectRoot, task => {
        const job = task.jobs.at(-1)!;
        job.detail = job.failures![0]!.detail = detail;
        delete task.approval;
        return task;
      });
      await fx.host.resume(ports);
      for (let i = 0; i < 250 && !read().approval; i++) await tick();
      const card = read().approval!;
      assert.match(card.details!, detail === "Aborted" ? /Aborted/ : /10-minute time limit/);
      assert.equal(card.recommendedOption, detail === "Aborted" ? undefined : "retry");
    }
  } finally { await fx.close(); }
});

test("work order recovery checks the original verification, evidence and permissions across restart", async t => {
  for (const scenario of ["timeout", "old card", "revoked", "customer", "unsafe", "idle", "repeated defect", "damaged", "late revoke", "disabled", "handoff", "revoked in verification"] as const) await t.test(scenario, async () => {
    const paths = ["orders.mjs"];
    const plan = { schemaVersion: 1, objectives: ["Implement orders"], outOfScope: [],
      roles: [{ id: "order-owner", duty: "Implement orders", writePaths: paths }],
      workItems: [{ id: "item-orders", roleId: "order-owner", paths, dependsOn: [] }],
      acceptance: [{ id: "AC-1", behavior: "The order status is pending.", scope: "verification",
        capability: "module-inspection", source: "candidate-file", evidence: ["file"], paths }] };
    const calls: number[] = [], actions: string[] = [];
    let writes = 0;
    const gate = Promise.withResolvers<void>();
    const fx = contractFixture(async input => {
      input.onStart?.({ turnId: input.roleId + calls.length, roleId: input.roleId, runtime: input.runtime });
      if (input.roleId === "chief") return JSON.stringify(plan);
      if (input.roleId === "convener") return '{"assignments":[{"itemId":"item-orders","instructions":"Implement orders."}]}';
      if (input.roleId === "verifier") {
        calls.push(Date.now());
        if (scenario === "revoked in verification" && calls.length === 2) {
          fx.projects.delete(fx.a.identity);
          await assert.rejects(verificationTurn(input));
          return '';
        }
        if (scenario === "repeated defect") {
          const turn = await verificationTurn(input);
          await turn.submit("AC-1", "defect", "Invalid status at " + calls.length, { repairPaths: ["orders.mjs"] });
          return turn.finish("Invalid status.");
        }
        throw new DirectRoleRunError("MODEL_REQUEST_RETRY_EXHAUSTED", true, "本轮请求超时（首字节未返回）", {
          errorCode: "MODEL_REQUEST_RETRY_EXHAUSTED", attempts: 3, replaySafe: scenario !== "unsafe",
          outcome: "failed", timeoutKind: scenario === "idle" ? "idle" : "first-byte" });
      }
      if (writes && scenario === "repeated defect") return '{"summary":"Could not locate the requested correction."}';
      const content = "export const order = {status: 'pending'};\n";
      const targetPath = path.join(input.worker!.root, "orders.mjs");
      const claim = await input.worker!.claimFileWrite({ operationId: "write", operation: "write", targetPath,
        contentSha256: sharedHash(content), signal: input.signal });
      assert.ok(claim.ok);
      await fs.promises.writeFile(targetPath, content);
      ++writes;
      await claim.value.finish("succeeded", "Created order.");
      return '{"summary":"Implemented orders."}';
    });
    const root = fx.b.projectRoot;
    const read = () => fx.ledger.latest<DirectDelivery>(root)!;
    const wait = async (predicate: (value: DirectDelivery) => boolean) => {
      for (let step = 0; step < 500; step++) { const task = read(); if (task && predicate(task)) return task; await tick(10); }
      assert.fail(JSON.stringify(read()?.approval));
    };
    const manual = { ...fx.ports(fx.b), decisionMode: () => ({ enabled: false }) };
    const enabled = scenario !== "disabled";
    const ports: DirectDeliveryProjectPorts = { ...manual, decisionMode: () => ({ enabled }),
      async decide({ recommendedOption, onPending }) {
        actions.push(recommendedOption);
        if (scenario === "customer") await gate.promise;
        if (scenario === "late revoke") fx.projects.delete(fx.b.identity);
        if (scenario === "handoff") { onPending?.({ reason: "manual", handoff: { reason: "The model timed out twice.",
          evidence: "Service status is missing.", authority: "Only the customer can verify provider access." } }); return; }
        return { id: recommendedOption, detail: recommendedOption === "repair-investigate" ? "Check the orders response and service capacity." : "" }; } };
    try {
      const publisher = await fx.connect(fx.a), consumer = await fx.connect(fx.b);
      const pin = (await publisher("ans_publish_contract", { version: "v1", body: sharedData.body })).value;
      assert.ok((await consumer("ans_bind_contract", pin)).ok);
      fx.historicalRequest("test", "Implement orders");
      assert.ok((await consumer("ans_submit_task", { requestId: "test", requirement: "Implement orders" })).ok);
      const first = await wait(row => row.approval?.kind === "contract");
      assert.ok((await fx.host.decide(root, first.id, first.approval!.id, "approve", "", manual)).ok);
      const failed = await wait(row => row.approval?.kind === "issue");
      const audit = failed.jobs.at(-1)!;
      assert.equal(audit.kind, "verification", failed.approval!.details ?? '');
      if (scenario === "repeated defect") {
        assert.equal(failed.approval?.recommendedOption, "repair");
        await fx.restart();
        assert.ok((await fx.host.decide(root, failed.id, failed.approval!.id, "repair", "", manual)).ok);
        const second = await wait(row => row.approval?.kind === "issue" && row.approval.id !== failed.approval!.id);
        assert.equal(second.approval!.recommendedOption, "repair-investigate", JSON.stringify(second.approval));
        assert.equal((await fx.host.decide(root, failed.id, second.approval!.id, "repair", "", manual)).ok, false);
        await fx.restart();
        await fx.host.resume(ports);
        const final = await wait(row => row.approval?.details?.includes("Check the orders response") === true);
        await fx.host.resume(ports);
        await tick(60);
        assert.deepEqual(actions, ["repair-investigate"]);
        assert.equal(calls.length, 2);
        assert.equal(final.jobs.filter(job => job.kind === "worker").length, 2);
        assert.deepEqual(final.approval!.options.map(row => row.id), ["revise", "cancel"]);
        t.diagnostic(JSON.stringify({ actions, decisions: final.decisions.map(d => d.option), options: final.approval!.options }));
        return;
      }
      assert.ok(audit.sent && audit.turnId && audit.verificationVersion === 2 && !audit.verificationDraft && !audit.response);
      t.diagnostic(JSON.stringify({ scenario, detail: audit.detail, recommended: failed.approval?.recommendedOption ?? null }));
      if (scenario === "unsafe" || scenario === "idle") { assert.equal(failed.approval!.recommendedOption, undefined); return; }
      if (scenario === "timeout") {
        assert.equal((await fx.host.retry(root, audit.id, manual)).ok, false);
        assert.equal(failed.approval!.recommendedOption, "retry");
      }
      if (scenario === "old card") fx.ledger.update<DirectDelivery>(root, value => {
        const job = value.jobs.at(-1)!;
        job.failures = job.failures!.map(({ attempt, detail, at }) => ({ attempt, detail, at }));
        delete value.approval!.recommendedOption;
        value.approval!.details = job.detail;
        return value;
      });
      await fx.restart();
      if (scenario === "damaged") fx.ledger.update<DirectDelivery>(root, task => {
        (task.jobs.at(-1)! as unknown as { exploration: { fingerprint: string } }).exploration.fingerprint = "0".repeat(64);
        return task;
      });
      if (scenario === "revoked") fx.projects.delete(fx.a.identity);
      for (let i = 0; i < 3; i++) await fx.host.resume(ports);
      if (scenario === "revoked" || scenario === "damaged" || scenario === "late revoke" || scenario === "disabled" || scenario === "handoff") {
        await tick(1450);
        assert.deepEqual(actions, scenario === "late revoke" || scenario === "handoff" ? ["retry"] : []);
        assert.equal(calls.length, 1);
        if (scenario === "disabled") {
          assert.equal(read().approval!.recommendedOption, "retry");
        } else if (scenario === "handoff") {
          await fx.restart();
          await fx.host.resume(ports);
          await tick(80);
          assert.deepEqual(actions, ["retry"]);
        } else {
          assert.equal(read().approval!.recommendedOption, undefined);
          assert.equal((await fx.host.retry(root, audit.id, manual)).ok, false);
        }
      } else if (scenario === "revoked in verification") {
        const blocked = await wait(row => row.approval?.kind === "issue" && row.jobs.at(-1)?.attempt === 2);
        assert.equal(blocked.verification, undefined);
        assert.equal(blocked.jobs.at(-1)!.response, undefined);
        assert.equal(blocked.approval!.recommendedOption, undefined);
        assert.deepEqual(actions, ["retry"]);
        assert.equal((await fx.host.retry(root, audit.id, manual)).ok, false);
      } else if (scenario === "customer") {
        await wait(() => actions.length === 1);
        assert.ok((await fx.host.decide(root, failed.id, failed.approval!.id, "cancel", "", manual)).ok);
        gate.resolve();
        await tick(50);
        assert.equal(read().decisions.at(-1)?.option, "cancel");
        assert.equal(calls.length, 1);
      } else {
        const stopped = await wait(row => row.approval?.kind === "issue" && row.decisions.at(-1)?.option === "repair-investigate");
        assert.deepEqual(actions, ["retry", "repair-investigate"]);
        assert.ok(calls[1]! - calls[0]! >= 950);
        assert.equal(stopped.jobs.at(-1)?.id, audit.id);
        assert.equal(stopped.approval!.recommendedOption, undefined);
        assert.equal(stopped.approval!.options.find(row => row.id === "retry")?.requiresDetail, true);
        assert.equal((await fx.host.retry(root, audit.id, manual)).ok, false);
        await fx.restart();
        await fx.host.resume(ports);
        await tick(100);
        assert.equal(calls.length, 2);
        assert.deepEqual(actions, ["retry", "repair-investigate"]);
        assert.equal(writes, 1);
        t.diagnostic(JSON.stringify({ actions, delay: calls[1]! - calls[0]!, options: stopped.approval!.options }));
        const retry = () => fx.host.decide(root, stopped.id, stopped.approval!.id, "retry", "Service recovered.", ports);
        fx.projects.delete(fx.a.identity);
        assert.equal((await retry()).ok, false);
        fx.projects.set(fx.a.identity, "A");
        assert.equal((await fx.host.decide(root, failed.id, failed.approval!.id, "retry", "Stale card", ports)).ok, false);
        const resumed = await retry();
        assert.ok(resumed.ok, JSON.stringify(resumed));
        await wait(row => row.approval?.kind === "issue" && row.jobs.at(-1)?.attempt === 3);
        assert.equal(calls.length, 3);
        assert.equal(writes, 1);
        assert.equal(read().approval!.recommendedOption, undefined);
        assert.deepEqual(actions, ["retry", "repair-investigate"]);
      }
    } finally { gate.resolve(); await fx.close(); }
  });
});

test("work order recovery stops repeated actions despite changing proof IDs, but separates changed content", () => {
  const value = { id: "task", revisionId: "rev", contract: { digest: "approved", value: {
    workItems: [{ id: "item", paths: ["orders.mjs"] }], acceptance: [{ id: "AC", paths: ["orders.mjs"], workItemId: "item" }] } },
    integrated: { snapshot: { id: "first", files: [{ path: "orders.mjs", size: 10, sha256: sharedHash("first") }] } },
    verificationEvidence: { contractDigest: "approved", fingerprints: { AC: "proof1" } },
    verification: { candidate: "first", rows: [{ id: "AC", status: "defect", detail: "orders.mjs failed" }] } } as unknown as DirectDelivery;
  const first = repairChoices(value);
  assert.equal(first.fresh.length, 1);
  recordRepairAttempts(value, first.fresh, "repair");
  const second = structuredClone(value);
  second.integrated!.snapshot.id = second.verification!.candidate = "next";
  second.verificationEvidence!.fingerprints.AC = "proof2";
  second.verification!.rows[0]!.detail = "A different wording at 12:51";
  assert.equal(repairChoices(second).fresh.length, 0);
  assert.equal(repairChoices(second).investigate.length, 1);
  second.integrated!.snapshot.files[0]!.sha256 = sharedHash("changed");
  assert.equal(repairChoices(second).fresh.length, 1);

  const paths = ["orders.mjs", "queue.mjs", "status.mjs"];
  const scoped = { ...value, repairAttempts: [], contract: { ...value.contract!, value: {
    workItems: [{ id: "item", paths }], acceptance: [{ id: "AC", paths, workItemId: "item" }] } },
    integrated: { snapshot: { id: "first", files: paths.map(path => ({ path, size: 10, sha256: sharedHash(path) })) } } } as unknown as DirectDelivery;
  const next = (state: DirectDelivery, id: string, repairPaths: string[], status: "defect" | "missing" = "defect") => {
    state.verification!.rows[0] = { id: "AC", status, repairPaths, detail: "Different words " + id };
    const job = { id } as DirectDelivery["jobs"][number];
    recordVerificationFailures(state, job);
    recordVerificationFailures(state, job);
    return repairChoices(state);
  };
  recordRepairAttempts(scoped, next(scoped, "initial", paths.slice(0, 2)).fresh, "repair");
  const reordered = next(structuredClone(scoped), "reordered", paths.slice(0, 2).reverse());
  assert.equal(reordered.stalled[0]!.count, 2);
  assert.equal(next(structuredClone(scoped), "overlap", paths.slice(1)).fresh.length, 0);
  assert.equal(next(structuredClone(scoped), "separate", paths.slice(2)).fresh.length, 1);
  assert.equal(next(scoped, "changed reason", paths, "missing").stalled.length, 0);
  assert.equal(next(scoped, "same action again", paths.slice(0, 1)).fresh.length, 0);
});

test("shared contract endpoints validate immutable versions, dual grants, requests, restart and snapshot damage", async () => {
  const fx = contractFixture(async () => "{}");
  try {
    const publish = await fx.connect(fx.a);
    const consume = await fx.connect(fx.b);
    const args = { ...sharedData, version: "v1" };
    const binding = { version: "v1", digest: sharedDigest };
    const status = () => consume("ans_get_contract_status");
    for (const invalid of [{ path: "test" }, { projectId: undefined }, { body: "" }, { contractId: "../x" }, { cases: "test" }, { schema: [] }])
      assert.equal((await publish("ans_publish_contract", { ...args, ...invalid })).code, "invalid-arguments");
    assert.equal((await publish("ans_publish_contract", { ...args, body: "界".repeat(22000) })).code, "contract-too-large");
    const expected = { ok: true, value: { contractId: "orders", ...binding } };
    assert.deepEqual(await publish("ans_publish_contract", args), expected);
    assert.deepEqual(await publish("ans_publish_contract", { ...args, schema: { state: "string", orders: "array" } }), expected);
    for (const change of [{ body: "other" }, { schema: {} }, { examples: [] }, { cases: [] }])
      assert.equal((await publish("ans_publish_contract", { ...args, ...change })).code, "contract-version-conflict");
    assert.equal((await consume("ans_publish_contract", { ...args, version: "v2" })).code, "contract-unavailable");
    assert.equal((await consume("ans_bind_contract", { ...binding, digest: "a".repeat(64) })).code, "contract-digest-mismatch");
    assert.equal((await status()).value.binding, null);
    for (let i = 0; i < 2; i++) assert.deepEqual(await consume("ans_bind_contract", binding), expected);
    const change = { version: "v1", requestId: "one", reason: "Add due time." };
    for (let i = 0; i < 2; i++) assert.equal((await consume("ans_request_change", change)).ok, true);
    assert.equal((await consume("ans_request_change", { ...change, reason: "Rename." })).code, "request-conflict");
    await fx.restart();
    assert.deepEqual((await publish("ans_get_contract_status")).value.requests, [{ projectId: "B", ...change }]);
    const newer = (await publish("ans_publish_contract", { ...args, version: "v2", body: "new" })).value;
    assert.deepEqual((await status()).value, { contractId: "orders", binding, latest: { version: "v2", digest: newer.digest },
      updateAvailable: true, tasks: [], accepted: false, requests: [{ projectId: "B", ...change }] });
    fx.b.contractScope.client = "other";
    assert.equal((await status()).code, "contract-unavailable");
    fx.b.contractScope.client = "client";
    fx.projects.delete(fx.a.identity);
    assert.equal((await status()).code, "contract-unavailable");
    assert.equal((await consume("ans_bind_contract", newer)).code, "contract-unavailable");
    assert.equal((await consume("ans_submit_task", { requestId: "blocked", requirement: "Build" })).code, "contract-unavailable");
    fx.projects.set(fx.a.identity, "fresh-A");
    assert.deepEqual((await status()).value.binding, binding);
    assert.equal((await consume("ans_bind_contract", newer)).ok, true);
    assert.equal((await consume("ans_request_change", change)).code, "contract-not-current");
    fx.db.exec("UPDATE versions SET data='{}' WHERE version='v2'");
    assert.equal((await status()).code, "contract-corrupt");
    assert.equal((await consume("ans_submit_task", { requestId: "broken", requirement: "Build" })).code, "contract-corrupt");
    fx.projects.delete(fx.b.identity);
    assert.equal((await status()).code, "access-revoked");
    for (const project of [fx.a, fx.b]) assert.deepEqual(fs.readdirSync(project.projectRoot), []);
  } finally { await fx.close(); }
});

test("shared contract admission recovers before and after task creation, never repins previous unbound work", async () => {
  const turns: string[] = [];
  const fx = contractFixture(async input => { turns.push(input.prompt); throw new Error("offline"); });
  try {
    const publish = await fx.connect(fx.a);
    const consume = await fx.connect(fx.b);
    const send = (requestId: string) => consume("ans_submit_task", { requestId, requirement: "Build" });
    const root = fx.b.projectRoot;
    const old = await send("old");
    assert.ok(old.ok);
    await tick();
    fx.ledger.finish<DirectDelivery>(root, "old", value => ({ ...value, closed: "canceled" }));
    const pin = (await publish("ans_publish_contract", { version: "v1", body: "original v1" })).value;
    assert.ok((await consume("ans_bind_contract", pin)).ok);
    assert.equal((await send("old")).value.sharedContract, undefined);
    fx.db.exec("CREATE TRIGGER crash BEFORE UPDATE OF taskId ON pins BEGIN SELECT RAISE(ABORT, 'power loss'); END");
    assert.equal((await send("admitted")).code, "operation-failed");
    assert.equal(fx.ledger.latest<DirectDelivery>(root)?.requestId, "admitted");
    assert.equal((await send("busy")).code, "project-busy");
    assert.equal(fx.db.prepare("SELECT * FROM pins WHERE requestId='busy'").get(), undefined);
    fx.db.exec("DROP TRIGGER crash");
    // Simulate the earlier crash point as well, just after the service creates the row.
    fx.ledger.update<DirectDelivery & { sharedContract?: unknown }>(root, value => { delete value.sharedContract; return value; });
    fx.db.exec("INSERT INTO pins SELECT target,'busy',client,contractId,version,digest,NULL FROM pins WHERE requestId='admitted'");
    const upgraded = (await publish("ans_publish_contract", { version: "v2", body: "replacement v2" })).value;
    assert.ok((await consume("ans_bind_contract", upgraded)).ok);
    await fx.restart();
    const resumed = await fx.host.resume(fx.ports(fx.b));
    assert.ok(resumed.ok);
    await tick();
    assert.ok(turns.at(-1)?.includes("original v1"));
    assert.equal(turns.at(-1)?.includes("replacement v2"), false);
    const prior = (await send("admitted")).value;
    assert.deepEqual(prior.sharedContract, { ...pin, updateAvailable: true });
    assert.equal(fx.db.prepare("SELECT taskId FROM pins WHERE requestId='admitted'").get()?.taskId, prior.taskId);
    fx.ledger.finish<DirectDelivery>(root, "admitted", value => ({ ...value, closed: "canceled" }));
    assert.deepEqual((await send("busy")).value.sharedContract, { ...upgraded, updateAvailable: false });
    const status = (await consume("ans_get_contract_status")).value;
    assert.deepEqual(status.tasks.map((row: { version: string }) => row.version), ["v1", "v2"]);
    fx.db.exec("DELETE FROM pins WHERE requestId='busy'");
    assert.equal((await send("busy")).code, "contract-corrupt");
    assert.equal((await fx.host.resume(fx.ports(fx.b))).ok, false);
  } finally { await fx.close(); }
});

test("shared contract reaches planning retries, revision review, delegation, assignments, workers, real retests and independent verification", async () => {
  const paths = ["orders.mjs", "orders.spec.mjs"];
  const roleId = "orders-owner", itemId = "orders-item";
  const plan = { schemaVersion: 1, objectives: ["Initialize orders."], outOfScope: [],
    roles: [{ id: roleId, duty: "Maintain orders and their behavior tests", writePaths: paths }],
    workItems: [{ id: itemId, roleId, paths, dependsOn: [] }],
    acceptance: [
      { id: "AC-1", behavior: "Orders initialize pending.", scope: "self-test", capability: "module-shell",
        source: "task-command", evidence: ["command-receipt"], workItemId: itemId },
      { id: "AC-2", behavior: "The orders module exports the initializer.", scope: "verification", capability: "module-inspection",
        source: "candidate-file", evidence: ["file"], paths: [paths[0]] },
    ] };
  const prompts: { role: string; text: string }[] = [];
  const approved: string[] = [];
  let workerTurns = 0;
  const source = "export const orders = () => [{status:'pending'}];\n";
  const testScript = "import assert from 'node:assert/strict';\nimport {orders} from './orders.mjs';assert.equal(orders()[0].status,'pending');console.log('checked orders',orders().length);\n";
  const fx = contractFixture(async input => {
    const turnId = "turn-" + prompts.length;
    input.onStart?.({ turnId, roleId: input.roleId, runtime: input.runtime });
    prompts.push({ role: input.roleId, text: input.prompt });
    if (input.roleId === "chief") {
      if (input.prompt.includes("Check progress")) return JSON.stringify({ kind: "answer", text: "Waiting for approval." });
      return JSON.stringify(prompts.length === 1 ? { ...plan, acceptance: [plan.acceptance[1]] } : plan);
    }
    if (input.roleId === "convener") return JSON.stringify({ assignments: [{ itemId, instructions: "Implement orders." }] });
    if (input.roleId === "verifier") {
      const turn = await verificationTurn(input);
      assert.doesNotMatch(input.prompt, /orders→pending/);
      prompts.push({ role: "shared-evidence", text: turn.parts.find(row => row.entry.kind === 'shared')!.text });
      for (const id of turn.pending) {
        const missing = workerTurns === 1 && id === plan.acceptance.find(row => row.capability === "module-shell")!.id;
        if (missing) await turn.submit(id, "pass", "An unsupported claim", {}, false);
        await turn.submit(id, missing ? "missing" : "pass", "Verified on candidate.");
      }
      return turn.finish("Inspected orders.");
    }
    const worker = input.worker!;
    const first = ++workerTurns === 1;
    const file = paths[first ? 0 : 1]!;
    const content = first ? source : testScript;
    const targetPath = path.join(worker.root, file);
    const claim = await worker.claimFileWrite({ targetPath, operation: "write", operationId: turnId,
      contentSha256: sharedHash(content), signal: input.signal });
    assert.ok(claim.ok);
    await fs.promises.writeFile(targetPath, content);
    await claim.value.finish("succeeded", "Wrote owned file.");
    if (!first) {
      const argv = ["node", file], toolCallId = "compatibility-run";
      const approval = await input.shellOperatorChannel?.({ command: argv.join(" "), argv, cwd: worker.root, toolCallId });
      assert.equal(approval?.outcome, "allow");
      const stdout = execFileSync(process.execPath, [file], { cwd: worker.root, windowsHide: true, encoding: "utf8" });
      const entry = { path: file, sha256: sharedHash(content) };
      await input.onSelfTest?.({ turnId, roleId, toolCallId, cwd: worker.root, argv, reviewedBy: "fixture", outcome: { exitCode: 0 },
        writeAuditPassed: true, process: { started: true, transport: { kind: "direct", executable: process.execPath, argv: [file] } },
        inputPath: file, inputSha256: entry.sha256, profile: "worker-test/v1", strictAudit: { status: "passed", digest: sharedHash(content) },
        output: { stdout, stderr: "", stdoutTruncated: false, stderrTruncated: false },
        inputs: [{ path: paths[0]!, sha256: sharedHash(source) }, entry], commandEvidence: { entries: [entry] } });
    }
    return '{"summary":"Reported available evidence."}';
  }, { async shellOperatorChannel(request) { approved.push(request.command); return { outcome: "allow", operatorId: "fixture" }; },
    async decide({ approval }) { prompts.push({ role: "decision", text: approval.details! }); return; } });
  const root = fx.b.projectRoot;
  const waitFor = async (predicate: (task: DirectDelivery) => boolean) => {
    for (let step = 0; step < 200; step++) {
      const task = fx.ledger.latest<DirectDelivery>(root);
      if (task && predicate(task)) return task;
      await tick();
    }
    assert.fail(JSON.stringify(fx.ledger.latest<DirectDelivery>(root)?.approval));
  };
  const decide = async (task: DirectDelivery, option: string) => {
    const result = await fx.host.decide(root, task.id, task.approval!.id, option, "", fx.ports(fx.b));
    assert.ok(result.ok, JSON.stringify(result));
  };
  try {
    const publish = await fx.connect(fx.a), consume = await fx.connect(fx.b);
    const pin = (await publish("ans_publish_contract", { version: "v1", ...sharedData })).value;
    assert.ok((await consume("ans_bind_contract", pin)).ok);
    const start = { requestId: "implement", requirement: "Only implement the order model." };
    fx.historicalRequest(start.requestId, start.requirement);
    const task = (await consume("ans_submit_task", start)).value;
    assert.deepEqual(task.sharedContract, { ...pin, updateAvailable: false });
    const initial = await waitFor(row => row.approval?.kind === "contract");
    assert.equal(initial.inputs[0]!.text, start.requirement);
    await decide(initial, "approve");
    const missing = await waitFor(row => row.approval?.kind === "issue");
    assert.equal(missing.verification?.rows[0]?.status, "missing", JSON.stringify(missing.approval));
    const upgrade = (await publish("ans_publish_contract", { version: "v2", body: "new format" })).value;
    assert.equal((await consume("ans_get_task_status", { idType: "taskId", id: task.taskId })).value.sharedContract.updateAvailable, true);
    assert.ok((await consume("ans_bind_contract", upgrade)).ok);
    const replay = await consume("ans_submit_task", start);
    assert.equal(replay.value.taskId, task.taskId);
    assert.equal(replay.value.sharedContract.digest, sharedDigest);
    const revision = { taskId: task.taskId, requestId: "amend", revision: "Check progress" };
    fx.projects.delete(fx.a.identity);
    assert.equal((await consume("ans_revise_task", revision)).code, "contract-unavailable");
    assert.equal((await consume("ans_get_task_result", { idType: "taskId", id: task.taskId })).code, "contract-unavailable");
    fx.projects.set(fx.a.identity, "A");
    assert.equal((await consume("ans_revise_task", revision)).value.sharedContract.version, "v1");
    const restored = await waitFor(row => row.approval?.kind === "issue" && prompts.some(p => p.text.includes("Check progress")) && !row.change);
    await decide(restored, "repair");
    const ready = await waitFor(row => row.approval?.kind === "delivery");
    assert.notEqual(ready.contract?.digest, sharedDigest);
    assert.equal(ready.verificationEvidence?.contractDigest, ready.contract?.digest);
    await decide(ready, "approve");
    await waitFor(row => row.closed === "delivered");
    assert.deepEqual(approved, ["node orders.spec.mjs"]);
    assert.equal(fs.readFileSync(path.join(root, paths[0]!), "utf8"), source);
    assert.equal(prompts.filter(p => p.role === "chief").length, 3);
    assert.ok(prompts.some(p => p.role === "decision"));
    for (const role of ["convener", roleId]) assert.equal(prompts.filter(p => p.role === role).length, 2);
    assert.equal(prompts.filter(p => p.role === "verifier").length, 2);
    assert.equal(prompts.filter(p => p.role === "shared-evidence").length, 2);
    for (const prompt of prompts) {
      let text = prompt.text;
      if (prompt.role === "verifier") {
        assert.doesNotMatch(text, /orders→pending/);
        continue;
      }
      assert.ok(text.includes("只读业务数据") && text.includes(sharedData.body) && text.includes(sharedDigest));
      assert.ok(text.includes('"expected":"pending"') && text.includes('"examples":[{"orders":[]}]') && text.includes('"orders":"array"'));
      assert.equal(text.includes("new format"), false);
    }
    await fx.restart();
    const status = (await consume("ans_get_contract_status")).value;
    assert.equal(status.accepted, false);
    assert.deepEqual(status.tasks, [{ taskId: task.taskId, version: "v1", digest: sharedDigest, status: "delivered", accepted: true }]);
    const result = (await consume("ans_get_task_result", { id: task.taskId, idType: "taskId" })).value;
    assert.equal(result.sharedContract.version, "v1");
    assert.equal(result.selfTests[0].scope, "delivered");
    assert.equal(result.selfTests[0].candidateId, result.verification.candidateId);
    assert.equal((await consume("ans_bind_contract", pin)).ok, true);
    assert.equal((await consume("ans_get_contract_status")).value.accepted, true);
  } finally { await fx.close(); }
});

test("delegation recovery retains the original verified card, retries only that card, and never records a late decision", async t => {
  for (const scenario of ["correct", "invalid-format", "manual", "not-allowed", "model-error", "write-failed", "store-unavailable",
    "customer", "disable", "non-JSON then empty then handoff", "non-JSON then empty then approve",
    "incomplete handoff", "legacy manual", "malformed stored handoff"] as const)
    await t.test(scenario, { timeout: 12000 }, async () => {
      const paths = ["orders.mjs"];
      const needsBoth = scenario === "non-JSON then empty then handoff" || scenario === "non-JSON then empty then approve";
      const criteria = ["The orders module exports the initial order.", "The order status is pending.",
        "The order identifier is one.", "The initial quantity is one.", "The order label is Orders.", "The order is unpaid."];
      const plan = { schemaVersion: 1, objectives: ["Implement orders"], outOfScope: [],
        roles: [{ id: "order-owner", duty: "Implement orders", writePaths: paths }],
        workItems: [{ id: "item-orders", roleId: "order-owner", paths, dependsOn: [] }],
        acceptance: criteria.slice(0, needsBoth ? 6 : 1).map((behavior, i) => ({ id: "AC-" + (i + 1), behavior, scope: "verification",
          capability: "module-inspection", source: "candidate-file", evidence: ["file"], paths })) };
      const fx = contractFixture(async input => {
        if (input.roleId === "chief") return JSON.stringify(plan);
        if (input.roleId === "convener") return '{"assignments":[{"itemId":"item-orders","instructions":"Implement orders."}]}';
        if (input.roleId === "verifier") {
          const turn = await verificationTurn(input);
          for (const { id, behavior } of plan.acceptance) await turn.submit(id, "pass", behavior);
          return turn.finish("Order status verified.");
        }
        const content = "export const order = {status: 'pending', id: 1, quantity: 1, label: 'Orders', paid: false};\n";
        const targetPath = path.join(input.worker!.root, "orders.mjs");
        const claim = await input.worker!.claimFileWrite({ operationId: "write", operation: "write", targetPath,
          contentSha256: sharedHash(content), signal: input.signal });
        assert.ok(claim.ok);
        await fs.promises.writeFile(targetPath, content);
        await claim.value.finish("succeeded", "Created order.");
        return '{"summary":"Implemented orders."}';
      });
      const root = fx.b.projectRoot;
      const directory = path.join(fx.profile, "diagnostics");
      const secretContract = "PRIVATE-CONTRACT-ORDERS", secretReply = "PRIVATE-MODEL-REPLY";
      const approved = '{"id":"approve","detail":"Checked the verified order."}';
      const handoff = { reason: "The HandoffCheck rollout affects live orders.", evidence: "证据已齐。",
        authority: "Only the customer can accept the rollout window." };
      const manual = JSON.stringify({ handoff });
      const priorManual = scenario === "legacy manual" || scenario === "malformed stored handoff";
      const replies = scenario === "correct" ? [secretReply, approved]
        : scenario === "invalid-format" ? [secretReply, '{"id":"approve","detail":false}', approved]
        : needsBoth ? [secretReply, "{}", scenario === "non-JSON then empty then handoff" ? manual : approved]
        : scenario === "incomplete handoff" ? ["{}", JSON.stringify({ handoff: { ...handoff, evidence: "待补充" } }), approved]
        : scenario === "manual" ? [manual]
        : scenario === "not-allowed" ? [JSON.stringify({ id: "cancel", handoff, detail: secretReply })]
        : scenario === "model-error" ? ["fail", approved] : [approved, approved];
      const prompts: string[] = [];
      const stalled = Promise.withResolvers<void>();
      type Task = DirectDelivery & { approval?: { delegation?: { reason: string; field?: string } } };
      const read = () => fx.ledger.latest<Task>(root)!;
      let other: Task | undefined;
      let otherCalls = 0;
      async function until(check: (task: Task) => boolean) {
        for (let i = 0; i < 200; i++) { if (check(read())) return read(); await tick(10); }
        assert.fail("Did not reach expected " + scenario + " state, current card " + read()?.approval?.kind);
      }
      const open = async (enabled: boolean) => {
        const desktop = createDesktopInterface({ directDelivery: fx.host, pickDirectory: async () => root, emitEvent() {},
          initialJudgeSwitches: { decision: enabled, approval: false }, preferencesPath: preferencesFilePath(fx.profile),
          runtimeOptions: { providerFactories: { claude: options => {
            registerControlledDisplayProfile(options);
            assert.deepEqual(options.tools.map(tool => tool.name), ["read_file", "list_dir"]);
            const events = createEventQueue<SessionEvent>();
            return { composeContext: async role => ({ systemPrompt: role.cardText }), async bindRole() {
              return { async prompt(text) {
                prompts.push(text);
                if (scenario === "store-unavailable" && prompts.length === 1) database.exec("CREATE TRIGGER block_ledger "
                  + "BEFORE UPDATE ON delivery BEGIN SELECT RAISE(ABORT,'PRIVATE-MODEL-REPLY'); END");
                if (scenario === "customer" || scenario === "disable" && prompts.length === 1) await stalled.promise;
                const next = replies.shift();
                if (next === "fail") { events.push({ kind: "settled", summary: secretReply, detail: { outcome: "failed" } }); return; }
                events.push({ kind: "message", summary: next ?? "{}" });
                events.push({ kind: "settled", summary: "completed", detail: { outcome: "completed" } });
              }, events: () => events.stream, async abort() { events.close(); }, async dispose() { events.close(); } };
            } };
          } } } });
        await desktop.pickProject();
        await desktop.listProject({ projectRoot: root });
        return desktop;
      };
      const database = new DatabaseSync(path.join(fx.profile, "direct-delivery.sqlite"));
      let desktop: DesktopInterface | undefined;
      configureDiagnostics({ directory });
      try {
        const publisher = await fx.connect(fx.a), target = await fx.connect(fx.b);
        const pin = (await publisher("ans_publish_contract", { version: "original", body: secretContract })).value;
        assert.ok((await target("ans_bind_contract", pin)).ok);
        fx.historicalRequest("implement", "Implement orders.");
        assert.ok((await target("ans_submit_task", { requestId: "implement", requirement: "Implement orders." })).ok);
        const first = await until(row => row.approval?.kind === "contract");
        assert.ok((await fx.host.decide(root, first.id, first.approval!.id, "approve", "", fx.ports(fx.b))).ok);
        const ready = await until(row => row.approval?.kind === "delivery");
        const approvalId = ready.approval!.id;
        assert.equal(ready.verification?.rows.length, needsBoth ? 6 : 1);
        assert.ok(ready.verification.rows.every(row => row.status === "pass"));
        const upgraded = (await publisher("ans_publish_contract", { version: "new", body: "OTHER-CONTRACT" })).value;
        assert.ok((await target("ans_bind_contract", upgraded)).ok);
        if (scenario === "write-failed") database.exec("CREATE TRIGGER prevent_choice BEFORE UPDATE ON delivery "
          + "WHEN json_array_length(NEW.data,'$.decisions') > json_array_length(OLD.data,'$.decisions') "
          + "BEGIN SELECT RAISE(ABORT,'PRIVATE-MODEL-REPLY'); END");
        if (priorManual) {
          const old = { reason: "manual" as const };
          if (scenario === "malformed stored handoff") Object.assign(old, { handoff: { ...handoff, extra: secretReply } });
          await fx.host.resume({ ...fx.ports(fx.b), decisionMode: () => ({ enabled: true, revision: 0 }),
            async decide(input) { input.onPending?.(old); } });
          await until(row => !!row.approval?.delegation);
        }
        desktop = await open(true);
        const choose = (option = "retry-delegation", cardId = approvalId) => desktop!.directDeliveryDecide({
          projectRoot: root, deliveryId: ready.id, approvalId: cardId, option }, () => true);
        const poll = async () => {
          for (let round = 0; round < 5; round++) await desktop!.directDeliveryRead({ projectRoot: root }, () => true);
          await tick(40);
        };
        if (scenario === "customer" || scenario === "disable") {
          await until(() => prompts.length === 1);
          if (scenario === "customer") assert.ok((await choose("cancel")).ok);
          else await desktop.setDecisionJudgeEnabled({ enabled: false });
          stalled.resolve();
          await poll();
          assert.equal(prompts.length, 1);
          assert.equal(read().decisions.some(row => row.actor === "delegated"), false);
          if (scenario === "customer") {
            assert.equal(read().closed, "canceled");
            assert.equal(read().decisions.filter(row => row.id === approvalId && row.actor === "customer").length, 1);
            return;
          }
          assert.equal(read().approval?.id, approvalId);
          await desktop.setDecisionJudgeEnabled({ enabled: true });
        } else if (scenario !== "correct" && scenario !== "non-JSON then empty then approve") {
          const expected = scenario === "invalid-format" ? { reason: scenario, field: "detail" }
            : scenario === "manual" || scenario === "non-JSON then empty then handoff" ? { reason: "manual", handoff }
            : scenario === "legacy manual" ? { reason: "manual" }
            : scenario === "malformed stored handoff" ? { reason: "not-allowed" }
            : scenario === "incomplete handoff" ? { reason: "invalid-format", field: "handoff.evidence" }
            : { reason: scenario === "store-unavailable" ? "write-failed" : scenario };
          if (scenario === "store-unavailable") {
            await until(() => prompts.length === 1);
            await poll();
            const blocked = await desktop.directDeliveryRead({ projectRoot: root }, () => true);
            assert.ok(blocked.ok && blocked.value?.approval);
            assert.deepEqual((blocked.value.approval as Task["approval"])?.delegation, expected);
            assert.equal("delegationAttempt" in blocked.value.approval, false);
          } else {
            const task = await until(row => !!row.approval?.delegation);
            assert.deepEqual(task.approval?.delegation, expected);
          }
          const held = read();
          assert.equal(held.approval?.id, approvalId);
          assert.deepEqual(held.decisions, ready.decisions);
          assert.deepEqual(held.verification, ready.verification);
          assert.deepEqual(held.publication, ready.publication);
          assert.deepEqual(held.integrated, ready.integrated);
          assert.doesNotMatch(JSON.stringify(held), /PRIVATE-CONTRACT|PRIVATE-MODEL/);
          assert.equal(prompts.length, priorManual ? 0 : needsBoth ? 3 : scenario === "invalid-format" || scenario === "incomplete handoff" ? 2 : 1);
          for (const method of ["ans_get_task_status", "ans_get_task_result"]) {
            const receipt = await target(method, { id: ready.id, idType: "taskId" });
            assert.ok(receipt.ok);
            assert.doesNotMatch(JSON.stringify(receipt), /HandoffCheck|证据已齐|rollout window|PRIVATE-CONTRACT|PRIVATE-MODEL/);
          }
          const attempts = prompts.length;
          if (scenario === "write-failed") database.exec("DROP TRIGGER prevent_choice");
          await poll();
          desktop.disposeProjectDocuments();
          await fx.restart();
          if (scenario === "store-unavailable") database.exec("DROP TRIGGER block_ledger");
          desktop = await open(true);
          await poll();
          const projection = await desktop.directDeliveryRead({ projectRoot: root }, () => true);
          assert.ok(projection.ok && projection.value?.approval);
          assert.deepEqual((projection.value.approval as Task["approval"])?.delegation, expected);
          assert.deepEqual(projection.value.approval.options, ready.approval!.options);
          assert.doesNotMatch(JSON.stringify(projection), /PRIVATE-CONTRACT|PRIVATE-MODEL/);
          await desktop.setDecisionJudgeEnabled({ enabled: false });
          assert.equal((await choose()).ok, false);
          await desktop.setDecisionJudgeEnabled({ enabled: true });
          await poll();
          assert.equal(prompts.length, attempts);
          assert.equal((await choose("retry-delegation", "other-card")).ok, false);
          if (scenario === "invalid-format") {
            const otherRoot = fx.a.projectRoot;
            const ports: DirectDeliveryProjectPorts = { ...fx.ports(fx.a), decisionMode: () => ({ enabled: true, revision: 1 }),
              async decide(input) { otherCalls++; input.onPending?.({ reason: "model-error" }); } };
            seedV8(fx.ledger, otherRoot, "other", "Plan another order.");
            const started = await fx.host.start({ projectRoot: otherRoot, runtime: "claude", requestId: "other",
              requirement: "Plan another order." }, ports);
            assert.ok(started.ok);
            await until(() => !!fx.ledger.latest<Task>(otherRoot)?.approval?.delegation);
            other = fx.ledger.latest<Task>(otherRoot);
            assert.equal(other?.approval?.delegation?.reason, "model-error");
            assert.equal((await choose("retry-delegation", other!.approval!.id)).ok, false);
          }
          if (scenario === "manual" || scenario === "non-JSON then empty then handoff" || scenario === "not-allowed"
            || scenario === "malformed stored handoff") {
            assert.equal((await choose()).ok, false);
            assert.equal(prompts.length, attempts);
            assert.deepEqual(read().decisions, ready.decisions);
            assert.ok((await choose("cancel")).ok);
            assert.equal(read().closed, "canceled");
            return;
          }
          const retry = await choose();
          assert.ok(retry.ok && retry.value?.approval?.id === approvalId && !("delegation" in retry.value.approval));
          assert.equal((await choose()).ok, false);
        }
        const delivered = await until(row => row.closed === "delivered");
        assert.equal(prompts.length, priorManual ? 1 : needsBoth || scenario === "invalid-format" || scenario === "incomplete handoff" ? 3 : 2);
        assert.deepEqual(delivered.verification, ready.verification);
        assert.deepEqual(delivered.integrated, ready.integrated);
        assert.equal(delivered.decisions.filter(row => row.id === approvalId && row.actor === "delegated").length, 1);
        assert.equal(delivered.decisions.length, ready.decisions.length + 1);
        assert.equal(delivered.decisions.some(row => row.option === "retry-delegation"), false);
        if (other) {
          assert.deepEqual(fx.ledger.latest<Task>(fx.a.projectRoot), other);
          assert.equal(otherCalls, 1);
        }
        assert.ok(prompts.every(text => text.includes(secretContract) && text.includes(pin.digest) && !text.includes("OTHER-CONTRACT")
          && !text.includes(secretReply) && !text.includes('"id":"cancel"')));
        if (scenario === "correct" || scenario === "invalid-format") assert.match(prompts[1]!, /"field":"json","expected":"JSON.parse\(reply\)"/);
      } finally {
        stalled.resolve();
        desktop?.disposeProjectDocuments();
        database.close();
        await flushDiagnostics();
        await disposeDiagnostics();
        const log = fs.readdirSync(directory).map(name => fs.readFileSync(path.join(directory, name), "utf8")).join("");
        await fx.close();
        assert.doesNotMatch(log, /PRIVATE-CONTRACT|PRIVATE-MODEL|HandoffCheck|证据已齐|rollout window/);
        if (needsBoth) {
          assert.equal(prompts.length, 3);
          assert.match(prompts[0]!, /本轮仅审当前决定卡.*无需制定或重写契约/);
          assert.match(prompts[1]!, /"field":"json"/);
          assert.match(prompts[2]!, /"field":"handoff".*reason.*evidence.*authority/);
          const cards = prompts.map(prompt => JSON.parse(prompt.split("\n").find(row => row.startsWith('{"originalRequirement":'))!).approval);
          assert.deepEqual(cards, [cards[0], cards[0], cards[0]]);
          assert.deepEqual(cards[0].options.map((row: { id: string }) => row.id), ["approve"]);
          assert.ok(cards[0].details.includes(secretContract));
          assert.match(log, /"delivery.delegation.correction".*"errorCode":"handoff".*"reasonCode":"invalid-format"/);
        }
        if (scenario === "correct" || scenario === "invalid-format")
          assert.match(log, /"delivery.delegation.correction".*"errorCode":"json".*"reasonCode":"invalid-format"/);
        if (scenario === "invalid-format") assert.match(log, /"errorCode":"detail".*"reasonCode":"invalid-format"/);
        if (scenario === "write-failed") assert.match(log, /"reasonCode":"write-failed"/);
      }
    });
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
  const first = fixtureDirectory(parent, "one");
  const second = fixtureDirectory(parent, "two");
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
  for (const scenario of ["enabled", "resume existing card", "recover held revision"] as const) await t.test(scenario, async () => {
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
    const newPlan = { ...oldPlan, acceptance: [{ ...oldPlan.acceptance[0], behavior: newBehavior }],
      reviewTeams: [{ id: "review-all", duty: "Independently check the exported score", criterionIds: ["AC-1"] }] };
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
        if (scenario === "recover held revision" && delegations.length === 1) {
          input.onPending?.({ reason: "model-error" });
          return;
        }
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
      seedV8(ledger, projectRoot, "initial-score", "Implement a score of one.");
      const submitted = await send("initial-score", "Implement a score of one.");
      assert.ok(submitted.ok && submitted.value);
      const id = submitted.value.id;
      const opening = await observe(row => row.approval?.kind === "contract");
      assert.equal((await host.decide(projectRoot, id, opening.approval!.id, "approve", "", ports)).ok, true);
      const started = await observe(() => workerTurns === 1);
      const workerId = started.jobs.find(job => job.kind === "worker" && job.status === "active")!.id;
      const revision = await send("updated-score", note);
      assert.ok(revision.ok && revision.value?.id === id);
      if (scenario !== "enabled") {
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
        if (scenario === "recover held revision") {
          await tick(50);
          const held = readStored()!.approval!;
          assert.equal(delegations.length, 1);
          assert.equal(held.id, pending.approval!.id);
          assert.ok("delegation" in held);
          assert.deepEqual(held.delegation, { reason: "model-error" });
          const retry = await host.decide(projectRoot, id, held.id, "retry-delegation", "", ports);
          assert.ok(retry.ok && retry.value?.approval?.id === held.id && !("delegation" in retry.value.approval));
          assert.ok(!readStored()!.decisions.some(row => row.option === "retry-delegation"));
        }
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
  for (const scenario of ["pass", "repeat-missing", "real-defect", "baseline-unavailable", "no-missing",
    "output correction", "changed diagnosis", "changed fingerprint", "changed evidence", "output correction still missing",
    "output correction late damage", "output correction prompt"] as const) await t.test(scenario, async () => {
    const correction = scenario.startsWith("output correction") || scenario.startsWith("changed ");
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
          { id: "AC-3", behavior: correction ? "交付范围正确：项目根目录只交付 entry.mjs 与 owner.test.mjs 两个源码/测试文件，不含依赖、构建目录或打包产物" : "Only the entry and its test changed", scope: "verification", capability: "module-inspection", evidence: ["file"], source: "candidate-file", paths },
        ] }), () => true, true, "worker-test/v1");
      const stat = fs.lstatSync(projectRoot);
      const auditId = "original-audit";
      const value: DirectDelivery = { id: deliveryId, requestId: "original-request", projectRoot,
        identity: receiptDigest([projectRoot, stat.dev, stat.ino, stat.birthtimeMs]), runtime: "claude", selfTestProfile: "worker-test/v1",
        inputs: [{ id: "original-request", text: "Change entry scoring" }],
        decisions: [{ id: "contract-approval", option: "approve", label: "Approved contract", actor: "customer", at: new Date(0).toISOString() }],
        contract: { value: plan.contract, digest: plan.digest, decisionId: "contract-approval" }, base,
        integrated: { snapshot: candidate, itemIds: ["entry-change"] }, jobs: [
          { id: "source-assignment", kind: "assignment", role: "convener", title: "Assign", status: "done", attempt: 1,
            itemIds: ["entry-change"], baseId: base.id, contractDigest: plan.digest },
          { id: binding.taskId, kind: "worker", role: "entry-owner", title: "Implement entry", status: "done", attempt: 1,
            turnId: "original-turn", writes: expectedWrites.map(write => ({ ...write, outcome: "succeeded", id: write.path })),
            itemId: "entry-change", baseId: base.id, contractDigest: plan.digest, binding, workerReceipt: worker, tests: [{
              profile: "worker-test/v1", turnId: "original-turn", roleId: "entry-owner", toolCallId: "original-test", cwd: binding.workspaceRoot,
              argv: ["node", ...command], reviewedBy: "test fixture", outcome: { exitCode: 0 }, writeAuditPassed: true,
              process: { started: true, transport: { kind: "direct", executable: process.execPath, argv: command } },
              strictAudit: { status: "passed", digest: receiptDigest(worker.changes) }, inputPath: "owner.test.mjs", inputSha256: expectedWrites[1]!.digest,
              output: { stdout: testOutput, stderr: "", stdoutTruncated: false, stderrTruncated: false },
              inputs: candidate.files.map(({ path, sha256 }) => ({ path, sha256 })),
            }] },
          { id: "source-integration", kind: "integration", role: "convener", title: "Integrate", status: "done", attempt: 1,
            workerIds: [binding.taskId], baseId: base.id, contractDigest: plan.digest },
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
      if (correction) {
        report.rows[2]!.detail = "工单产物 outputs 缺少与当前候选匹配的可复核回执。\nOnly declared files are present.";
        const target = proofs.find(check => check.criterionId === "AC-3")!;
        target.fingerprint = receiptDigest([target.fingerprint, [], ["outputs"]]);
      }
      const reportDigest = receiptDigest([report, null]);
      value.verification = report;
      value.verificationEvidence = { contractDigest: plan.digest, fingerprints: criterionFingerprints(proofs), rows: report.rows };
      value.publication = { snapshot: preview, reportDigest, digest: directFileDeliveryDigest(value.id, plan.digest, reportDigest, preview) };
      value.approval = { id: receiptDigest([value.id, auditId, report]), kind: "issue", jobId: auditId, summary: "Old issue",
        options: [{ id: "accept-missing", label: "Accept" }, { id: "revise", label: "Revise", requiresDetail: true }, { id: "cancel", label: "End" }] };
      if (correction) {
        const audit = value.jobs.at(-1)!;
        const original = { ...audit, id: "prior-audit" };
        value.jobs.splice(-1, 0, original);
        audit.verificationRecovery = { sourceJobId: original.id, report };
        audit.response = JSON.stringify({ candidate: candidate.id, summary: "Original report",
          rows: [{ id: "AC-3", status: "pass", detail: "Only declared files are present." }] });
        value.decisions.push({ id: receiptDigest([value.id, original.id, report]), option: "reverify-baseline",
          label: "Check baseline", at: new Date(1).toISOString(), actor: "delegated" },
          { id: value.approval.id, option: "repair-investigate", detail: "Check the output requirement.",
            label: "Investigate", at: new Date(2).toISOString(), actor: "delegated" });
        value.approval.id = receiptDigest([value.approval.id, scenario === "changed diagnosis" ? "stale" : "diagnosis"]);
        value.approval.options.shift();
        if (scenario === "output correction prompt") {
          value.approval.summary = "STALE-SUMMARY";
          value.approval.details = "STALE-DIAGNOSIS 缺少测试回执，补跑旧脚本。";
          value.decisions.at(-1)!.detail = "STALE-INVESTIGATION";
          value.inputs[0]!.text = "STALE-FIRST-INSTRUCTIONS";
          audit.instructions = "STALE-AUDIT-INSTRUCTIONS";
        }
        if (scenario === "changed fingerprint") value.verificationEvidence.fingerprints["AC-3"] = "0".repeat(64);
      }
      ledger.create(projectRoot, value.requestId, value);
      const isRecoverable = scenario === "pass" || scenario === "repeat-missing";
      const delegated: string[] = [];
      let sent = 0;
      const open = () => {
        const host = new DesktopDirectDelivery({ root: profile,
          files: scenario === "baseline-unavailable" || scenario === "changed evidence" || scenario === "output correction late damage"
            ? { ...files, preview: async input => scenario === "output correction late damage" && !sent ? files.preview(input)
              : ({ ok: false, code: "fixture", message: "Baseline unavailable" }) } : files,
          runRole: async input => {
            sent++;
            assert.equal(input.roleId, "verifier");
            const { saved, pending, parts, submit, finish } = await verificationTurn(input);
            // Old formal rows have no v2 delivery evidence. Recheck them against the same immutable candidate.
            assert.deepEqual(saved, []);
            assert.deepEqual(pending, ["AC-1", "AC-2", "AC-3"]);
            const comparison = JSON.parse(parts.find(row => row.text?.includes('"changedPaths"'))!.text);
            assert.deepEqual(comparison.changedPaths, paths);
            assert.equal(comparison.omittedChangedPaths, 0);
            assert.equal(comparison.baselineId, base.id);
            assert.equal(comparison.candidateId, candidate.id);
            assert.deepEqual(comparison.relatedFiles, paths.map((file, index) => ({ path: file,
              baselineSha256: base.files.find(row => row.path === file)?.sha256 ?? null, candidateSha256: expectedWrites[index]!.digest })));
            for (const id of ["AC-1", "AC-2"]) await submit(id, "pass", "Verified original evidence");
            await submit("AC-3", scenario === "repeat-missing" || scenario === "output correction still missing"
              ? "missing" : "pass", "Checked baseline file scope");
            return finish("Reverified");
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
      if (correction) {
        await tick(100);
        const card = ledger.latest<DirectDelivery>(projectRoot)!.approval!;
        assert.equal(card.id, value.approval.id);
        assert.equal(delegated.length, 0);
        assert.equal(card.options.some(row => row.id === "accept-missing"), false);
        assert.equal(card.recommendedOption, scenario.startsWith("changed ") ? undefined : "reverify-baseline");
        mode = { enabled: true, revision: 1 };
        await host.close();
        const reopened = open();
        if (scenario === "output correction prompt") {
          const prompts: string[] = [];
          const handoff = { reason: "The release affects the customer rollout.", evidence: "Rollout signoff is missing.",
            authority: "Only the customer can confirm release timing." };
          const desktop = createDesktopInterface({ directDelivery: reopened, pickDirectory: async () => projectRoot,
            emitEvent() {}, initialJudgeSwitches: { decision: true, approval: false }, preferencesPath: preferencesFilePath(profile),
            runtimeOptions: { providerFactories: { claude: options => {
              registerControlledDisplayProfile(options);
              assert.deepEqual(options.tools.map(tool => tool.name), ["read_file", "list_dir"]);
              const events = createEventQueue<SessionEvent>();
              return { composeContext: async role => ({ systemPrompt: role.cardText }), async bindRole() {
                return { async prompt(text) {
                  prompts.push(text);
                  events.push({ kind: "message", summary: JSON.stringify({ handoff }) });
                  events.push({ kind: "settled", summary: "completed", detail: { outcome: "completed" } });
                }, events: () => events.stream, async abort() { events.close(); }, async dispose() { events.close(); } };
              } };
            } } } });
          try {
            await desktop.pickProject();
            await desktop.listProject({ projectRoot });
            await awaitDelivery(reopened, view => !!view.approval && "delegation" in view.approval);
            assert.equal(prompts.length, 1);
            const current = JSON.parse(prompts[0]!.split("\n").find(line => line.startsWith('{"originalRequirement"'))!);
            t.diagnostic(JSON.stringify(current));
            assert.doesNotMatch(prompts[0]!, /STALE-|缺少测试回执|补跑旧脚本/);
            assert.deepEqual(current.approval.options.map((item: { id: string }) => item.id), ["reverify-baseline"]);
            assert.ok(current.approval.details.includes(candidate.id));
            assert.ok(current.approval.details.includes("AC-3"));
            assert.ok(current.approval.details.includes("candidate-file"));
            assert.ok(current.approval.details.includes("AC-2"));
            assert.ok(current.approval.details.includes(proofs[1]!.proofs[0]!.id));
            assert.ok(current.approval.details.includes(expectedWrites[1]!.digest));
            assert.doesNotMatch(card.details!, /STALE-/);
          } finally { desktop.disposeProjectDocuments(); }
          await reopened.close();
          const manualHost = open();
          required(await manualHost.resume(automated));
          await tick(120);
          const held = ledger.latest<DirectDelivery>(projectRoot)!;
          assert.deepEqual((held.approval as { delegation?: unknown }).delegation, { reason: "manual", handoff });
          assert.equal(held.approval!.id, card.id);
          assert.equal(sent, 0);
          assert.equal(delegated.length, 0);
          assert.deepEqual(held.decisions, value.decisions);
          assert.deepEqual(held.verification, report);
          assert.ok(JSON.stringify(held).includes("STALE-DIAGNOSIS"));
          assert.ok(JSON.stringify(held).includes("STALE-SUMMARY"));
          assert.ok((await manualHost.decide(projectRoot, value.id, card.id, "reverify-baseline", "", ports)).ok);
          await awaitDelivery(manualHost, view => view.approval?.kind === "delivery");
          const saved = ledger.latest<DirectDelivery>(projectRoot)!;
          assert.equal(saved.decisions.at(-1)?.actor, "customer");
          assert.equal(saved.decisions.at(-1)?.option, "reverify-baseline");
          assert.ok(JSON.stringify(saved).includes("STALE-DIAGNOSIS"));
          assert.equal(sent, 1);
          return;
        }
        required(await reopened.resume(automated));
        if (scenario.startsWith("changed ")) {
          await tick(100);
          assert.equal((await reopened.decide(projectRoot, value.id, card.id, "reverify-baseline", "", automated)).ok, false);
          assert.equal(sent, 0);
          assert.deepEqual(delegated, []);
          return;
        }
        await awaitDelivery(reopened, view => !!view.approval && view.approval.id !== card.id);
        const after = ledger.latest<DirectDelivery>(projectRoot)!;
        assert.equal(after.approval?.kind, scenario === "output correction" ? "delivery" : "issue");
        assert.equal(after.approval?.options.some(row => row.id === "reverify-baseline"), false);
        assert.equal(after.jobs.filter(job => job.kind === "worker").length, 1);
        assert.deepEqual(after.jobs[1]!.tests, value.jobs[1]!.tests);
        const recovery = after.jobs.at(-1)!.verificationRecovery as { correctedOutputBasis?: string };
        assert.match(recovery.correctedOutputBasis ?? "", /^[a-f0-9]{64}$/);
        if (scenario === "output correction late damage") {
          assert.equal(after.verification, undefined);
          assert.equal(after.publication, undefined);
          assert.equal(after.approval?.recommendedOption, undefined);
          assert.ok(!delegated.includes("approve"));
        } else assert.deepEqual(after.verification!.rows.slice(0, 2), report.rows.slice(0, 2));
        assert.equal(sent, 1);
        assert.equal(delegated.filter(action => action === "reverify-baseline").length, 1);
        return;
      }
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
      assert.deepEqual(saved.jobs.find(job => job.id === binding.taskId)?.tests, value.jobs[1]!.tests);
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
    assert.equal(prompts.length, 4);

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
    assert.match(prompts[beforeCorrection + 1]!, /"field":"json","expected":"JSON.parse\(reply\)"/);

    for (const [bad, field] of [['[]', 'shape'], ['{"detail":"内容"}', 'id'], ['{"id":"approve","detail":"  "}', 'detail']]) {
      const before: number = prompts.length;
      queuedAnswers.push(bad, '{"id":"approve","detail":"修正格式。"}');
      assert.deepEqual(await decide({ ...revised, approval: { ...revised.approval, kind: "change" } }),
        { id: "approve", detail: "修正格式。" });
      assert.equal(prompts.length, before + 2);
      assert.ok(prompts[before + 1]!.includes('"field":"' + field + '","expected":'));
    }

    const handoff = { reason: "主题色在低亮度下可能影响读数。", evidence: "缺少低亮度设备的对比度报告。",
      authority: "验收授权未允许我豁免设备实测。" };
    const notices: unknown[] = [];
    const probe = { ...revised, contractText: "共享短句示例1234", onPending: (notice: unknown) => notices.push(notice) };
    const reply = JSON.stringify({ handoff });
    const beforeHandoff = prompts.length;
    queuedAnswers.push(reply);
    assert.equal(await decide(probe), undefined);
    assert.equal(prompts.length, beforeHandoff + 1);
    assert.deepEqual(notices.pop(), { reason: "manual", handoff });
    for (const [value, field] of [
      [null, "handoff"], [[], "handoff"], [{ ...handoff, extra: "PRIVATE-MODEL" }, "handoff"],
      [{ ...handoff, reason: " " }, "handoff.reason"], [{ ...handoff, reason: "T.B.D." }, "handoff.reason"],
      [{ ...handoff, reason: "共享短句示例1234" }, "handoff.reason"],
      [{ ...handoff, reason: "Bearer PRIVATE-MODEL" }, "handoff.reason"],
      [{ ...handoff, reason: "检查".repeat(101) }, "handoff.reason"],
      [{ ...handoff, evidence: undefined }, "handoff.evidence"], [{ ...handoff, evidence: "未知" }, "handoff.evidence"],
      [{ ...handoff, evidence: "..." }, "handoff.evidence"], [{ ...handoff, evidence: handoff.reason }, "handoff.evidence"],
      [{ ...handoff, authority: false }, "handoff.authority"], [{ ...handoff, authority: "同上" }, "handoff.authority"],
      [{ ...handoff, reason: "原因待补充" }, "handoff.reason"], [{ ...handoff, reason: "待填写具体原因" }, "handoff.reason"],
      [{ ...handoff, reason: "示例原因" }, "handoff.reason"], [{ ...handoff, reason: "无法判断" }, "handoff.reason"],
      [{ ...handoff, evidence: "缺少相关证据" }, "handoff.evidence"], [{ ...handoff, evidence: "缺少必要证据" }, "handoff.evidence"],
      [{ ...handoff, evidence: "缺少某项证据" }, "handoff.evidence"], [{ ...handoff, evidence: "尚未提供相关证据" }, "handoff.evidence"],
      [{ ...handoff, evidence: "请提供证据" }, "handoff.evidence"], [{ ...handoff, evidence: "Missing evidence" }, "handoff.evidence"],
      [{ ...handoff, authority: "请用户自行决定" }, "handoff.authority"], [{ ...handoff, authority: "待填写权限" }, "handoff.authority"],
      [{ ...handoff, reason: "foo" }, "handoff.reason"], [{ ...handoff, authority: "请人工处理" }, "handoff.authority"],
    ] as const) {
      const before: number = prompts.length;
      queuedAnswers.push(JSON.stringify({ handoff: value }), reply);
      assert.equal(await decide(probe), undefined);
      assert.equal(prompts.length, before + 2);
      assert.ok(prompts[before + 1]!.includes('"field":"' + field + '","expected":'));
      assert.doesNotMatch(prompts[before + 1]!, /共享短句示例1234|PRIVATE-CONTRACT|PRIVATE-MODEL/);
      assert.deepEqual(notices.pop(), { reason: "manual", handoff });
    }
    for (const evidence of ["已齐", "证据齐全", "证据已齐", "缺少订单回执", "缺少低亮度实测", "Missing invoice"]) {
      const complete = { ...handoff, evidence };
      const before: number = prompts.length;
      queuedAnswers.push(JSON.stringify({ handoff: complete }));
      assert.equal(await decide(probe), undefined);
      assert.equal(prompts.length, before + 1);
      assert.deepEqual(notices.pop(), { reason: "manual", handoff: complete });
    }
    const beforeRefusal = prompts.length;
    queuedAnswers.push("{}", JSON.stringify({ id: "cancel", handoff }));
    assert.equal(await decide(probe), undefined);
    assert.deepEqual(notices.pop(), { reason: "not-allowed" });
    assert.equal(prompts.length, beforeRefusal + 2);
    const beforeThird = prompts.length;
    queuedAnswers.push("{}", "invalid", "{}");
    assert.equal(await decide(probe), undefined);
    assert.deepEqual(notices.pop(), { reason: "invalid-format", field: "handoff" });
    assert.equal(prompts.length, beforeThird + 3);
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
