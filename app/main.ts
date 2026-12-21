// app/main.ts
// 桌面应用主进程入口（Electron）。
//
// 角色与分层（设计稿 §4）：
//  - 本文件是「根入口 + Interface 生命周期」：建窗、注册受限 IPC 通道、把能力委托给
//    Interface 层（app/desktop/interface.ts）；
//  - 主进程只持 Interface 句柄，不直接导入 Service/Provider 的 impl 内部；
//  - 渲染进程不接触 Node/文件系统——一切经 preload 白名单通道。
//
// 运行时：Electron 44 自带 Node 24.21，支持原生 TS 类型擦除，故可直接 import 仓库内的 .ts
// （无需构建步骤）。会话事件实时经 session:event 推给渲染进程。

import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

import { app, BrowserWindow, clipboard, dialog, Menu, net, powerMonitor, safeStorage, shell } from "electron";
import type { IpcMainInvokeEvent, Tray } from "electron";

import { createRuntimeProfiles, type RuntimeProfiles } from "./desktop/runtime-config.ts";
import { trustedSettingsFrame, validSettingsRequest } from "./desktop/settings-window.ts";
import trayLabels from "./desktop/startup-mode/tray.json" with { type: "json" };
import { createLocaleSettings, createDesktopInterface, createShellJudgeSwitch, createDecisionDelegationSwitch, createShellSessionPauseState, isShellJudgeIpcSender, registerPreferencesIpc,
  type DecisionDelegationSwitch, type DesktopInterface } from "./desktop/interface.ts";
import { resolveNativeProjectDirectory } from "./desktop/project.ts";
import { createProjectWindowRegistry } from "./desktop/project-windows.ts";
import { createMcpWorkbench, workbenchDeliveryCalls, type McpWorkbenchOwner, type McpWorkbenchStatus } from "./desktop/mcp-workbench.ts";
// P2（2026-10-30）：网络状态监听——主进程 `net.isOnline` 权威 + powerMonitor 提示；状态经 IPC 推渲染层，
// 同时经 Interface 传入 SessionManager（离线队列保留）与运行时（请求 deadline 暂停/恢复）。
// 纯逻辑在 `desktop/network-monitor.ts`（可注入 probe/clock；本文件只接 Electron 事件与 IPC）。
import { createNetworkMonitor } from "./desktop/network-monitor.ts";
import type { NetworkState } from "../src/model/runtime.ts";
// i18n B0（2026-10-23）：主进程 translator（窗口/对话框/启动错误框）与应用级语言偏好
// （`<userData>/ans/preferences.json`，只写 userData；不写项目 `.ans`/`.env`）。
import { createMainI18n, desktopTexts, mainT } from "./desktop/i18n.ts";
import { createPreferencesService, preferencesFilePath, readPreferences, type PreferencesService } from "./desktop/preferences.ts";
// 运行时配置：开发使用仓库 `.env`，安装包使用 userData/.env，启动载入 `process.env`（补 Electron 缺失的 `--env-file`）；
// 面板经 IPC 读写同一 `.env`。**`.env` 的读写全仓唯一**在共享模块 `src/common/shared/env-file.ts`
// （pm 属主）——此处**只读导入，不复制**；路径由 `./desktop/pi-config.ts` 解析（可注入，测试/e2e 用临时路径）。
import { loadEnvFileInto } from "../src/common/shared/env-file.ts";
import { resolveDesktopEnvPath } from "./desktop/pi-config.ts";
import { parsePackagedSmokeArguments, packagedSmokeScript, packagedSettingsScript, validateSmokeRendererEntry } from "./desktop/packaged-smoke.ts";
// 会话事件外推的类型（B-2）：`SessionEventEnvelope` = `{projectRoot,roleId,runtime,event}` 信封（按三元身份分发）；
// `event` 为编排导出的 `OrchestrationEvent`（既有 `SessionEvent` + `settled` 时的 `handback`，设计 §10.8）。
// **类型从本角色 session.ts 只读导入、不复制形状**——IPC 外推原样透传。
import type { SessionEventEnvelope } from "./desktop/session.ts";
import {
  buildDesktopShellArming,
  createDesktopOperatorChannel,
  createShellConfirmPresenter,
  DESKTOP_SHELL_GATE_ARMED,
  type OperatorPresenter,
  type ShellJudgeResultPayload,
} from "./desktop/operator-channel.ts";
// 客户交互通道（A-5，2026-10-12）：su 的 request_confirmation / request_choice 经它摆到聊天流里的交互卡
// 并取回客户裁决（per-window pending Map + **按请求快照校验回包**——渲染进程输入不可信）。
import { createCustomerInputChannel, type AutoReworkCallbackInfo } from "./desktop/customer-input.ts";
import { DesktopDirectDelivery, directDeliveryWorkspace } from "./desktop/direct-delivery.ts";
import { createExternalAiAccess, createExternalAiLaunchEndpoint, externalAiFailure } from "./desktop/external-ai-access.ts";
import { createExternalAiLaunchAccess, noLaunchAccess, returnLaunchEndpoint } from "./desktop/external-ai-launch-access.ts";
import { externalAiModePath, externalAiWorkspaceIdentity, isExternalAiLaunchPlatform, isProjectApprovalDirectory, launchArgumentPrefix, launchCredential, launchInstallation, launchProjectId,
  launchRequestCurrent, launchRequestLifetime, privateLaunchDirectory, readExternalAiMode, type ExternalAiMode, type LaunchEndpoint,
  type LaunchGrant, type LaunchRequest, type ProjectApprovalRequest } from "./desktop/external-ai-launch-protocol.ts";
import { createExternalAiTray, updateTrayTooltip } from "./desktop/external-ai-tray.ts";
import { createTrayActions, startupPreferences, startupService, writeServiceMode, type TrayAction } from "./desktop/startup-mode.ts";
import { chooseStartupMode } from "./desktop/startup-mode-window.ts";
import startupLabels from "./desktop/startup-mode/labels.json" with { type: "json" };
import { isProjectApprovalWindow, showProjectApproval } from "./desktop/external-ai-approval-window.ts";
// 客户授权平面（C1，2026-11-03）：主进程侧指令控制器——每项目 B1 Pipeline 公共句柄、确认面板、
// 指令 IPC 与 `directivesEnabled` 能力位；系统行复用既有 delivery-note（A3 文案）。
import { createDirectiveInputController } from "./desktop/directive-input.ts";
// 边界内写入预授权（2026-10-25 客户新规则「写自己角色权限内的路径，直接放行」）：判定纯逻辑在
// write-preauthorization.ts（边界唯一来源 = 门禁 resolveWrite）；本文件只接线——通道在呈现卡片/调用
// 判断之前求值，accept/reject 直接结算并落一条可见系统行（既有 delivery-note 事件行）。
import { evaluateWritePreauthorization } from "./desktop/write-preauthorization.ts";
// 治理下一步（2026-10-18 客户修正）：客户决定成功后由应用**后台**把下一步任务派给目标治理角色
// （不打开/切换当前会话）。推导与文案在 governance-advance.ts；派发动作在 Interface（advanceGovernanceFlow）。
import type { GovernanceNextStepContext, GovernanceNextStepPayload } from "./desktop/governance-advance.ts";
// G-2/W5（2026-10-16 客户批准）：恢复确认卡呈现端——su 经 `propose_recovery` 提议恢复动作时，把卡经
// `recovery:confirm-request` 推给渲染侧（桌面UI 已落树消费面）、回包经 `recovery:confirm-response` 受理；
// **恰 allow:true 才是执行请求**；关窗 `rejectAllPending` = 未获执行（fail-closed）。**等待不设限**（裁定 4）。
import { createRecoveryConfirmPresenter } from "./desktop/recovery-channel.ts";
// 2026-10-31（shell 判拒客户升级方案 v1.3 §6.1/§7.2）：升级卡呈现端与共享呈现槽——与 shell 审批卡
// **同一 `shell:confirm-*` 通道**（新卡片类型 `kind:"escalation"`）；升级卡排他、审批卡等待的正常仲裁由
// `confirm-card.ts` 的共享槽实现，本文件只按窗口装配并路由回包。
import { createConfirmCardSlot } from "./desktop/confirm-card.ts";
import { createShellEscalationPresenter, isShellEscalationResponse } from "./desktop/shell-escalation.ts";
// 运行时历史：Pipeline 按 project/role/runtime 读 ANS 回放，转换为界面行。
// 只有 Pi 无 ANS 回放时保留旧 JSONL 展示 fallback；历史不证明模型上下文恢复。
import { RUNTIME_KINDS, type RuntimeKind } from "../src/common/shared/runtime-shared.ts";
// Q-1（2026-10-12 客户「很多操作会阻碍主线程」）：热路径**合并推送**——事件按≈一帧窗口批量、角色状态快照去抖。
import { createEventBatcher, createRoleStateDebouncer } from "./desktop/push-batcher.ts";
import { configureDiagnostics, createDiagnosticLogger, flushDiagnostics, disposeDiagnostics } from "../src/common/shared/diagnostics.ts";
import { observeWindowDiagnostics, recordRendererDiagnostic, createWindowIpcRegistrar, RECOVERY_PAGE } from "./desktop/diagnostics.ts";
// Phase 5A（PM §17.12）：产品侧导航兜底——只允许初始加载/同 URL reload，http(s) 外开，其余协议阻止。
import { installNavigationGuard } from "./desktop/navigation-guard.ts";
// Phase 5A（PM §17.2）：渲染入口的唯一路径事实源——不得在本文件再写死 renderer 入口字符串。
import { resolveRendererEntry } from "./desktop/renderer-entry.ts";

const smokeRequest = parsePackagedSmokeArguments(process.argv);
const supportsLaunchAccess = isExternalAiLaunchPlatform() && app.isPackaged && !smokeRequest;
function launchArgument(argv: readonly string[]): string | null | undefined {
  const switches = argv.filter(value => value === "--ans-mcp-launch" || value.startsWith(launchArgumentPrefix));
  if (!switches.length) return;
  const nonce = switches[0].slice(launchArgumentPrefix.length);
  return switches.length === 1 && launchCredential.test(nonce) ? nonce : null;
}
const initialLaunchNonce = launchArgument(process.argv);
for (const key of Object.keys(process.env)) if (/^ANS_MCP_/i.test(key)) delete process.env[key];
if (smokeRequest) {
  // Only the explicit verification entry overrides userData; normal app startup keeps Electron's default.
  fs.mkdirSync(smokeRequest.userDataPath, { recursive: true, mode: 0o700 });
  app.setPath("userData", smokeRequest.userDataPath);
}
let desktopEnvPath: string | undefined;
let directDelivery: DesktopDirectDelivery | undefined;
// i18n B0（2026-10-23）：启动早期读取偏好后设置；默认 zh-CN（读不到/损坏时保持默认，不阻塞启动）。
// main.ts 与 Interface 共享同一 translator 实例——窗口标题、对话框、启动错误框与 IPC 错误文案同一 locale。
const mainI18n = createMainI18n();
let preferencesService: PreferencesService | undefined;
const appShellJudge = createShellJudgeSwitch();
const appDecisionJudge = createDecisionDelegationSwitch();
// 临时暂停随本次应用运行保留，所有窗口读同一份状态。
const shellSessionPaused = createShellSessionPauseState();
const pushShellJudgeStates = new Set<() => void>();
let nextDecisionRevision = 0;
/**
 * 客户授权平面（C1，P1-CAP-14）：**应用运行级** `sessionId`——模块初始化生成一次（whenReady 前），
 * 同一运行内所有项目/窗口共用；项目切换**不重置**；进程重启生成新值，使 `session` 指令按 B1 状态机失效。
 */
const directiveSessionId = randomUUID();

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 5B：唯一生产入口 = Vite 构建产物 `renderer/dist/index.html`（PM §17.1）。
const PRODUCTION_RENDERER_ENTRY = resolveRendererEntry(HERE);
// 仅 packaged smoke 可显式指定入口（见 packaged-smoke.ts 的校验）；普通启动/渲染进程不可达。
let activeProductionRendererEntry = PRODUCTION_RENDERER_ENTRY;
const APP_ICON_PATH = path.join(HERE, "desktop", "assets", "ans-studio-ans-icon.png");

const projectWindows = createProjectWindowRegistry<BrowserWindow>();
let workbenchWindow: BrowserWindow | undefined;
let startupWindow: BrowserWindow | undefined;
let startupReady = false;
let startupSettings: Awaited<ReturnType<typeof startupPreferences>> | undefined;
const trayActions = createTrayActions(action => sendToWorkbench("tray:action", action));
function sendToWorkbench(channel: string, payload: unknown): void {
  try {
    if (workbenchWindow && !workbenchWindow.isDestroyed() && !workbenchWindow.webContents.isDestroyed())
      workbenchWindow.webContents.send(channel, payload);
  } catch { /* The workbench can close while an owner continues in the background. */ }
}
const mcpWorkbench = createMcpWorkbench({
  changed: () => queueMicrotask(() => {
    try { sendToWorkbench("mcp:workbench-changed", mcpWorkbench.state()); }
    catch { mainDiagnostic.record("mcp.workbench.projection.failed"); }
  }),
  presentCard: sendToWorkbench,
});
const workbenchBindings = new Map<BrowserWindow, (grant: LaunchGrant) => McpWorkbenchOwner | undefined>();
const workbenchStatus = {
  idle: "idle", planning: "planning", executing: "execution", verifying: "verification", attention: "attention",
  awaiting_approval: "attention", delivered: "delivered", canceled: "idle",
} as const satisfies Record<string, McpWorkbenchStatus>;
const closeExternalAiConnections = new Set<() => void>();
const disconnectExternalAiConnections = new Set<() => void>();
const launchWindowConnections = new Map<BrowserWindow, (grant: LaunchGrant) => Promise<LaunchEndpoint | undefined>>();
let externalAiLaunchAccess: ReturnType<typeof createExternalAiLaunchAccess> | undefined;
let externalAiTray: Tray | undefined;
let activeProjectApproval: AbortController | undefined;
let externalAiMode: ExternalAiMode = "windowed";
let externalAiEpoch = 0;
let changingService: Promise<void> | undefined;
const trayAvailable = () => !!externalAiTray && !externalAiTray.isDestroyed();
const mcpIsOnline = () => trayAvailable() && externalAiMode === "background" && !changingService && !closingApplication;
const keepWindowsInTray = () => trayAvailable() && (externalAiMode !== "windowed" || !!changingService) && !closingApplication;
const mainDiagnostic = createDiagnosticLogger({ component: "desktop.main" });

/**
 * 启动时把**已解析的运行时 `.env`**载入 `process.env`——**这正是补上 `package.json` 里缺失的 `--env-file`**
 * 后续所选引擎经 Pipeline/Service 消费有效配置；保存应用由 Interface 安全点控制。
 * **只回报键名、绝不打印任何值**。
 *
 * 失败处理：`.env` 不存在 → 无操作（`loadEnvFileInto` 的 ENOENT 分支）；其它读取失败**不阻断启动**
 * （界面面板仍可用于补救），且**不打印任何值**（如实留空）。
 */
async function loadDesktopEnv(envPath: string): Promise<void> {
  try {
    await loadEnvFileInto(process.env, envPath);
  } catch (error) {
    mainDiagnostic.error("app.environment.failed", error);
    // 读取失败不阻断启动；不打印值（凭据纪律，设计 §11.4）。
  }
}

/**
 * 本地化窗口标题的唯一接线（i18n B0，2026-10-23 真机缺陷）：
 * 渲染页 `<title>` 加载后会触发 `page-title-updated`，默认把窗口标题改成页面标题——en-US 下
 * 页面标题仍是中文，会把 `main.window.title` 的英文覆盖掉（PowerShell `MainWindowTitle` 复现）。
 * 这里 **preventDefault()** 并用**当前 locale** 的 `desktopTexts().windowTitle` 调 `win.setTitle`；
 * `did-finish-load` 后再补一次作为防御。locale 成功切换后的 `win.setTitle` 仍由
 * `registerPreferencesIpc` 的 `onLocaleChanged` 负责（本函数不改变该路径）。
 */
function applyLocalizedWindowTitle(win: BrowserWindow): void {
  win.on("page-title-updated", (event) => {
    event.preventDefault();
    if (!win.isDestroyed()) win.setTitle(desktopTexts(mainI18n).windowTitle);
  });
  win.webContents.on("did-finish-load", () => {
    if (!win.isDestroyed()) win.setTitle(desktopTexts(mainI18n).windowTitle);
  });
}

function createWindow(show = true): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: desktopTexts(mainI18n).windowTitle,
    icon: APP_ICON_PATH,
    backgroundColor: "#0f1115",
    show,
    // 客户要求（2026-10-11）：去掉原生标题栏与默认菜单栏，自绘一个。
    //  - `frame: false` = 无边框：去掉 OS 那条标题栏（图标 + 标题 + 三个系统按钮）。
    //  - **不动 `resizable`（默认 true）**：Windows 上无边框窗口默认仍带缩放边框
    //    （`thickFrame` 默认 true），故拖拽缩放**未弄丢**；同理最小化/最大化仍可用（由自绘按钮经 IPC 驱动）。
    //  - 拖动与「双击最大化」由渲染侧标题栏的 `-webkit-app-region: drag` 提供：
    //    该区域在 Windows 上按 HTCAPTION 处理，双击即按惯例最大化/还原（系统原生，见 renderer 注释）。
    frame: false,
    webPreferences: {
      preload: path.join(HERE, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // 建窗后、任何加载之前挂上：页面标题不得覆盖本地化窗口标题。
  applyLocalizedWindowTitle(win);
  win.on("close", event => {
    if (!keepWindowsInTray()) return;
    event.preventDefault();
    win.hide();
    if (process.platform === "darwin" && !BrowserWindow.getAllWindows().some(window => window.isVisible())) app.dock?.hide();
  });
  return win;
}

type PickedProject = {
  projectRoot: string;
  workspace: ReturnType<typeof directDeliveryWorkspace>;
  runtime: Exclude<RuntimeKind, "demo">;
};

async function pickNativeProject(win: BrowserWindow): Promise<string | null> {
  const result = await dialog.showOpenDialog(win, {
    title: desktopTexts(mainI18n).importProjectDialogTitle,
    properties: ["openDirectory"],
  });
  const selectedRoot = result.filePaths[0];
  return result.canceled || !selectedRoot ? null : resolveNativeProjectDirectory(selectedRoot);
}

function focusProjectWindow(win: BrowserWindow, bringAppForward = false): void {
  if (win.isDestroyed()) return;
  if (process.platform === "darwin") void app.dock?.show();
  if (win.isMinimized()) win.restore();
  win.show();
  if (bringAppForward && process.platform === "darwin") app.focus({ steal: true });
  win.focus();
}

// —————— Phase 5A（PM §17.3）：dev/prod 渲染入口与 dev server 失败回退 ——————
// 生产：app.isPackaged ⇒ loadFile 唯一构建入口 `renderer/dist/index.html`。
// 开发：默认与生产同一文件入口；仅非打包且显式 ANS_DEV_SERVER_URL（回环）时 loadURL。
// 任何 dev 放宽都只属于 Vite dev server（apply:'serve'），主进程不注入 CSP、不改 webPreferences。
const DEV_SERVER_TIMEOUT_MS = 8_000;

/** 仅接受回环 http(s) URL：无凭据、主机限 localhost/127.0.0.1/[::1]；其它一律按文件入口启动。 */
function resolveDevServerUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.username !== "" || url.password !== "") return undefined;
    const host = url.hostname.toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1" && host !== "[::1]") return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

type RendererLoadTarget = { kind: "file"; file: string } | { kind: "dev-url"; url: string };

/** 日志只记相对 app 目录的入口，避免把用户主目录写进诊断。 */
function rendererEntryLabel(appDir: string, file: string): string {
  return path.relative(appDir, file).split(path.sep).join("/");
}

function errorCodeOf(error: unknown): number | string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const value = error as { errno?: unknown; code?: unknown };
  if (typeof value.errno === "number") return value.errno;
  if (typeof value.code === "string" || typeof value.code === "number") return value.code;
  return undefined;
}

/** 8s 限时加载 dev URL；超时主动 stop，避免挂死的 dev server 让窗口无限白屏。 */
async function loadUrlWithTimeout(win: BrowserWindow, url: string, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try { win.webContents.stop(); } catch { /* 窗口可能已销毁 */ }
      reject(new Error(`dev server 加载超时（>${timeoutMs}ms）`));
    }, timeoutMs);
  });
  try {
    await Promise.race([win.loadURL(url), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// —————————————————————— 操作者确认通道 (a)：**已 arm**（I-1；M-1 起为**应用内确认卡**）——————————————————————
//
// 本处把操作者通道 (a) 的**表现层**接到 Electron；它**只**呈现与收选择，**不做任何命令判定**（危险与否由
// (c) 判、语义由 (b) 判；第三闸就是「人」本身）。通道的入参/出参形状以**编排**的 `OperatorChannelFn`
// （`OperatorPrompt`→`OperatorOutcome`）为准，见 `app/desktop/operator-channel.ts`。
//
// **客户已裁定 arm（2026-10-12，I-1）**：「现在开放 shell，然后 shell 需要 su 审核一下。如果 su 觉得危险
// 可以让客户决定」——`DESKTOP_SHELL_GATE_ARMED === true`（理由与已知风险见 operator-channel.ts 顶部）。
// **M-1（2026-10-12 客户裁定「这个太丑了」）**：确认从**原生对话框**改为**应用内卡片**（复用工作台视觉；
// 命令等宽块 + 白话摘要 + 人话版「为什么问你」 + 折叠的技术详情）——数据面由
// `createShellConfirmPresenter` 经 `shell:confirm-request` 推达渲染侧、决定经 `shell:confirm-response` 回传
// （**恰 allow:true 才放行**；Esc/关窗/超时 → 不放行；关窗 ⇒ `rejectAllPending`）。**项目角色**走三层链；
// **全部内置治理角色**（`role.builtIn === true`）走**审批档**（客户 2026-10-17 裁定；2026-10-19 新规则：
// 所有角色都有 shell 权限（含读写与任意命令），一律提交审批）：同一份 (c) 实件 + (a) 通道，只读白名单直放、
// 其余逐条审批；**不接 (b)**（不自审、不弹框），见 session.ts。fail-closed 三条（关窗/取消/超时 →
// 不放行）在 operator-channel.ts。
/** 桌面操作者通道 (a)（**I-1 已 arm**；presenter 由 `registerIpc` 的 `shellConfirm.presenter` 提供——见彼处）。
 *  「替我审」（2026-10-17）：开关读取与结果行推送由**同一窗口作用域**注入——通道自身仍不做命令判定。 */
function buildDesktopOperatorChannel(
  presenter: OperatorPresenter,
  judge?: { isEnabled: () => boolean; emitJudgeResult: (payload: ShellJudgeResultPayload) => void },
) {
  let operatorId = "unknown";
  try {
    operatorId = os.userInfo().username || "unknown";
  } catch {
    operatorId = "unknown";
  }
  return createDesktopOperatorChannel({
    presenter,
    operatorId,
    ...(judge !== undefined ? { judge: { isEnabled: judge.isEnabled }, emitJudgeResult: judge.emitJudgeResult } : {}),
  });
}

// —————————————————————— 客户交互通道（A-5）：确认制交互卡 ——————————————————————
//
// 客户裁定（设计 A-1/A-5，2026-10-12）：「客户确定了才加、才落盘」——su 的 `request_confirmation` /
// `request_choice` 挂起等客户作答时，经本通道把请求渲染为**聊天流里的一张交互卡**（确认 / 单选 / 多选 /
// 带预览的确认），客户作答后回传解挂。**fail-closed 四条**（设计 A-5）：未接线 / 窗口已关 → 未获同意；
// 客户点「不同意/取消」→ declined；超时（Pi适配器工具层的 withTimeout）→ unavailable。**绝不悄悄放行**。
// 通道的关联/校验/归三态全在 `customer-input.ts`（纯逻辑，可单测）；本处只接线窗口与 IPC。

function desktopOperatorId(): string {
  try {
    return os.userInfo().username || "unknown";
  } catch {
    return "unknown";
  }
}

/** D-1：逐角色读取会话历史并推给渲染侧（**只读**；失败如实携带 error；无内容不推——不刷屏）。 */
async function pushSessionHistories(win: BrowserWindow, projectRoot: string, roleIds: string[], reader: DesktopInterface,
  isCurrent: () => boolean): Promise<void> {
  for (const roleId of roleIds) {
    for (const runtime of RUNTIME_KINDS) {
      const payload = await reader.getSessionHistory({ projectRoot, roleId, runtime });
      if (win.isDestroyed() || !isCurrent()) return;
      if (payload.rows.length === 0 && payload.error === null && !payload.reports?.length && !payload.reportErrors?.length) continue;
      win.webContents.send("session:history", payload);
    }
  }
}

const smokeConsoleErrors: string[] = [];
const smokeLoadFailures: Array<{ errorCode: number; url: string }> = [];
function observeSmokeWindow(win: BrowserWindow) {
  win.webContents.on("console-message", (_event, detailsOrLevel: unknown, legacyMessage?: unknown) => {
    let level: unknown = detailsOrLevel;
    let message: unknown = legacyMessage;
    if (detailsOrLevel && typeof detailsOrLevel === "object") {
      const details = detailsOrLevel as { level?: unknown; message?: unknown };
      level = details.level;
      message = details.message;
    }
    const isError = level === "error" || level === 3;
    if (isError) smokeConsoleErrors.push(typeof message === "string" ? message.slice(0, 1024) : String(message));
  });
  win.webContents.on("did-fail-load", (_event, errorCode, _description, url, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) smokeLoadFailures.push({ errorCode, url });
  });
}

let settingsWindow: BrowserWindow | undefined;
let settingsReady: Promise<void> | undefined;
let runtimeProfiles: RuntimeProfiles | undefined;

function navigationAllowedUrls(): string[] {
  const urls = [pathToFileURL(activeProductionRendererEntry).href];
  const devUrl = app.isPackaged ? undefined : resolveDevServerUrl(process.env.ANS_DEV_SERVER_URL);
  if (devUrl !== undefined) urls.push(devUrl);
  return urls;
}

function registerSettingsIpc(win: BrowserWindow, register: ReturnType<typeof createWindowIpcRegistrar>,
  desktop: Pick<DesktopInterface, "getPreferences" | "setLocale">, standalone: boolean): void {
  if (!runtimeProfiles || !startupSettings) throw new Error("Settings unavailable");
  const profiles = runtimeProfiles;
  const startup = startupSettings;
  let epoch = 0;
  const loaded = new Set<RuntimeKind>();
  win.webContents.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument) { epoch++; loaded.clear(); }
  });
  const current = (event: IpcMainInvokeEvent, expected: number) => !closingApplication && epoch === expected
    && (!standalone || settingsWindow === win) && trustedSettingsFrame(win, event, navigationAllowedUrls());
  const registerHandler: typeof register = (channel, listener) => register(channel, async (event, ...args) => {
    const requested = epoch;
    if (!current(event, requested) || !validSettingsRequest(channel, args, standalone)) {
      if (channel === "settings:open" || channel === "preferences:set-startup-mode") return false;
      throw new Error("Invalid settings request");
    }
    const result = await listener(event, ...args);
    if (!current(event, requested)) throw new Error("Expired settings request");
    return result;
  });
  registerHandler("preferences:get-startup-mode", () => startup.get());
  registerHandler("preferences:set-startup-mode", (event, mode) => {
    const requested = epoch;
    return startup.set(mode, () => current(event, requested));
  });
  registerPreferencesIpc(registerHandler, desktop, {
    onLocaleChanged: (locale) => {
      try {
        if (externalAiTray) updateTrayTooltip(externalAiTray, locale, externalAiMode);
      } catch { mainDiagnostic.record("preferences.tray-title.failed"); }
      for (const target of BrowserWindow.getAllWindows()) {
        if (target.isDestroyed() || isProjectApprovalWindow(target)) continue;
        try {
          if (target !== settingsWindow) target.setTitle(desktopTexts(mainI18n).windowTitle);
        } catch (error) {
          mainDiagnostic.error("preferences.window-title.failed", error, { reasonCode: "set-title-failed" });
        }
        try {
          target.webContents.send("preferences:locale-changed", { locale });
        } catch (error) {
          mainDiagnostic.error("preferences.locale-changed.failed", error, { reasonCode: "send-failed" });
        }
      }
    },
  });
  registerHandler("runtime-config:get", async (event, { runtime }) => {
    const requested = epoch;
    loaded.delete(runtime);
    const view = await profiles.get(runtime);
    if (current(event, requested)) loaded.add(runtime);
    return view;
  });
  const save = (event: IpcMainInvokeEvent, input: Parameters<RuntimeProfiles["save"]>[0]) => {
    const requested = epoch;
    return profiles.save(input, () => current(event, requested) && (!standalone || loaded.has(input.runtime)));
  };
  registerHandler("runtime-config:save", save);
  if (standalone) return;
  registerHandler("pi-config:get", () => profiles.get("pi"));
  registerHandler("pi-config:save", (event, input) => save(event, { runtime: "pi", updates: input.updates }));
  registerHandler("settings:open", (_event, runtime) => openSettings(runtime));
}

async function loadSettings(win: BrowserWindow): Promise<void> {
  if (!preferencesService) throw new Error("Settings unavailable");
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", event => event.preventDefault());
  contents.on("will-redirect", event => event.preventDefault());
  registerSettingsIpc(win, createWindowIpcRegistrar(win, contents.ipc, mainDiagnostic),
    createLocaleSettings(preferencesService, mainI18n), true);
  if (smokeRequest) observeSmokeWindow(win);
  const mounted = Promise.withResolvers<void>();
  const timer = setTimeout(() => mounted.reject(new Error("Settings unavailable")), 15000);
  contents.ipc.once("settings:ready", event => {
    if (trustedSettingsFrame(win, event, navigationAllowedUrls())) mounted.resolve();
  });
  win.once("closed", () => mounted.reject(new Error("Settings closed")));
  contents.on("render-process-gone", () => { if (!win.isDestroyed()) win.destroy(); });
  const dev = !app.isPackaged && resolveDevServerUrl(process.env.ANS_DEV_SERVER_URL);
  const load = dev ? loadUrlWithTimeout(win, dev, DEV_SERVER_TIMEOUT_MS).catch(() => win.loadFile(activeProductionRendererEntry))
    : win.loadFile(activeProductionRendererEntry);
  try { await Promise.all([mounted.promise, load]); }
  finally { clearTimeout(timer); }
}

async function openSettings(runtime?: RuntimeKind): Promise<boolean> {
  if (closingApplication) return false;
  let win = settingsWindow;
  try {
    if (!win || win.isDestroyed()) {
      win = new BrowserWindow({
        width: 780, height: 800, minWidth: 480, minHeight: 480, show: false, icon: APP_ICON_PATH,
        autoHideMenuBar: true, backgroundColor: "#0f1115",
        webPreferences: { preload: path.join(HERE, "preload.cjs"), additionalArguments: ["--ans-settings-window"],
          sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      settingsWindow = win;
      win.once("closed", () => {
        if (settingsWindow === win) { settingsWindow = undefined; settingsReady = undefined; }
        if (process.platform === "darwin" && keepWindowsInTray() && !BrowserWindow.getAllWindows().some(w => w.isVisible()))
          app.dock?.hide();
      });
      settingsReady = loadSettings(win);
    }
    await settingsReady;
    if (closingApplication || win !== settingsWindow || win.isDestroyed()) return false;
    if (!navigationAllowedUrls().includes(win.webContents.getURL())) throw new Error("Invalid settings entry");
    if (runtime) win.webContents.send("settings:runtime", runtime);
    focusProjectWindow(win, true);
    return true;
  } catch {
    if (win && !win.isDestroyed()) win.destroy();
    mainDiagnostic.record("settings.open.failed");
    return false;
  }
}

function registerIpc(win: BrowserWindow, startupProject?: PickedProject, launchImport?: { active: () => boolean; expires: number }): Promise<boolean> {
  const registerHandler = createWindowIpcRegistrar(win, win.webContents.ipc, mainDiagnostic);
  const isCurrentMainFrame = (event: IpcMainInvokeEvent) => !win.isDestroyed() && event.sender === win.webContents
    && event.senderFrame !== null && event.senderFrame === win.webContents.mainFrame;
  const isWorkbenchFrame = (event: IpcMainInvokeEvent) => workbenchWindow === win && isCurrentMainFrame(event);
  let workbenchOwner: McpWorkbenchOwner | undefined;
  let workbenchListing: Awaited<ReturnType<DesktopInterface["listProject"]>> | undefined;
  const presentWorkbenchCard = (channel: Parameters<typeof mcpWorkbench.present>[1], payload: unknown): void => {
    if (!win.isDestroyed() && (win !== workbenchWindow || !mcpWorkbench.current())) win.webContents.send(channel, payload);
    if (workbenchOwner) mcpWorkbench.present(workbenchOwner, channel, payload);
  };
  let recoveryProjectRoot: string | null = null;
  let recoveryRoleId: string | null = null;
  let recoveryRuntime: RuntimeKind = startupProject?.runtime ?? "pi";
  let startupSelection = startupProject;
  let startupImportPending = startupProject !== undefined;
  let pendingCanonicalRoot: string | undefined;
  let pendingPickerPath: string | undefined;
  let importRequest = 0;
  let settleLaunchImport: ((committed: boolean) => void) | undefined;
  const clearPendingProject = () => {
    importRequest++;
    projectWindows.releasePending(win);
    if (startupImportPending && recoveryProjectRoot === pendingPickerPath) recoveryProjectRoot = null;
    startupImportPending = false;
    pendingCanonicalRoot = undefined;
    pendingPickerPath = undefined;
  };
  let mainDocumentEpoch = 0;
  win.webContents.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument) {
      mainDocumentEpoch++;
      if (workbenchWindow === win) mcpWorkbench.invalidateReceiver();
      if (!startupImportPending) clearPendingProject();
    }
  });
  let showingFailure = false;
  const showFailure = (): void => {
    if (showingFailure || win.isDestroyed()) return;
    showingFailure = true;
    void win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(RECOVERY_PAGE)).catch((error) => mainDiagnostic.error("window.recovery-page.failed", error));
  };
  // —————————————— P2（2026-10-30）：网络状态监听 ——————————————
  // 权威来源＝主进程 `net.isOnline()` 初始 + 5s 采样；渲染 `online/offline` 上报只是提示（触发重探，
  // 主进程可纠正误报）；powerMonitor suspend/resume/lock/unlock 只提示/重探——**锁屏 ≠ 离线**。
  // 防抖：连续 2 次离线采样或 1s 稳定窗口才判离线；恢复立即。状态变化：推渲染 `network:state` +
  // Interface/SessionManager（离线队列保留、blockedReason:"network"）；请求计时暂停由适配器经同一 gate 完成。
  let desktopRef: DesktopInterface | null = null;
  const networkMonitor = createNetworkMonitor({
    probe: () => net.isOnline(),
    diagnostics: createDiagnosticLogger({ component: "desktop.network" }),
    onState: (state: NetworkState) => {
      if (!win.isDestroyed()) win.webContents.send("network:state", state);
      try { desktopRef?.applyNetworkState(state); } catch (error) { mainDiagnostic.error("network.apply.failed", error); }
    },
  });
  // —————— Phase 5A（PM §17.12）：真实主进程窗口的导航兜底 ——————
  // 渲染侧（桌面UI）应 preventDefault 并只对 http/https 调 openExternal 桥；本处兜住漏网导航：
  // 初始入口/同 URL reload 放行；http(s) 外开；file:/data:/javascript: 等一律阻止、不执行。
  // 不外开重复：渲染侧先经 IPC 外开时 mark，兜底在同一窗口内不再重复开。
  if (workbenchWindow === win) {
    trayActions.loading();
    win.webContents.on("did-start-navigation", event => {
      if (event.isMainFrame && !event.isSameDocument) trayActions.loading();
    });
    win.webContents.on("did-finish-load", () => {
      if (workbenchWindow === win && navigationAllowedUrls().includes(win.webContents.getURL())) trayActions.loaded();
    });
  }
  const navigationGuard = installNavigationGuard(win.webContents, {
    allowedUrls: navigationAllowedUrls,
    openExternal: (url) => {
      void shell.openExternal(url).catch((error) => mainDiagnostic.error("window.navigation.open-external.failed", error));
    },
    onExternal: (url) => mainDiagnostic.record("window.navigation.external", { url }),
    // 不记录原始 file:/data:/javascript: URL（可能含内容）；只记原因。
    onBlocked: (reasonCode) => mainDiagnostic.record("window.navigation.blocked", { reasonCode }),
  });
  // —————— 「替我审批」（approval）与「替我决策」（decision）开关（2026-10-17 / 2026-10-18 评审 §3.3） ——————
  // 两个**独立**状态机：启动初值来自应用偏好（2026-10-29 客户缺陷修复）、跨渲染重载保持、互不影响；
  // 变更由 Interface 经偏好服务持久化到 userData（不写项目文件）。只在主进程内存中**当前值**由两处共享。
  // 同一实例交给通道（调用当刻读 `isEnabled()`）与 Interface（`shell:judge-*` / `decision:judge-*`），
  // 命令审批和业务决策各读自己的开关。
  const shellJudgeSwitch = appShellJudge;
  let decisionRevision = ++nextDecisionRevision;
  const decisionListeners = new Set<() => void>();
  const advanceDecisionRevision = () => {
    decisionRevision = ++nextDecisionRevision;
    for (const listener of decisionListeners) listener();
  };
  const decisionJudgeSwitch: DecisionDelegationSwitch = {
    isEnabled: appDecisionJudge.isEnabled,
    get: () => ({ ...appDecisionJudge.get(), revision: decisionRevision }),
    set: input => ({ ...appDecisionJudge.set(input), revision: decisionRevision }),
    reset: appDecisionJudge.reset,
    subscribe(listener) { decisionListeners.add(listener); return () => { decisionListeners.delete(listener); }; },
  };
  win.webContents.on("did-start-loading", advanceDecisionRevision);
  const shellJudgeLog = createDiagnosticLogger({ component: "desktop.shell-judge" });
  const decisionJudgeLog = createDiagnosticLogger({ component: "desktop.decision-judge" });
  // —————— Phase 5A（PM §17.3）：入口解析 + dev server 一次性回退 ——————
  // 每窗口状态：dev 失败一次后本窗口不再等待 dev server；重启应用重新允许。
  const pushShellJudgeState = (): void => {
    if (!win.isDestroyed())
      win.webContents.send("shell:judge-state", {
        ...shellJudgeSwitch.get(),
        available: true,
        // 2026-10-31（判拒升级方案 §7.2）：可选加法——shell-only 的「本次运行暂停」状态。
        paused: shellSessionPaused.isPaused(),
      });
  };
  const pushDecisionJudgeState = (): void => {
    if (!win.isDestroyed()) win.webContents.send("decision:judge-state", { ...decisionJudgeSwitch.get(), available: true });
  };
  const disconnectDecisionPreference = appDecisionJudge.subscribe(() => {
    advanceDecisionRevision();
    pushDecisionJudgeState();
  });
  pushShellJudgeStates.add(pushShellJudgeState);
  let devServerUnavailable = false;
  let devProbeActive = false;
  let devFallbackPromise: Promise<boolean> | undefined;
  let devUrlRejectedLogged = false;
  let statesPushedForAttempt = false;

  const pushLoadedStates = (): void => {
    if (statesPushedForAttempt) return;
    statesPushedForAttempt = true;
    // 初次加载后推送真实状态，渲染侧据此同步两个复选框（不显示假开启态）。
    pushShellJudgeState();
    pushDecisionJudgeState();
  };

  const resolveRendererTarget = (): RendererLoadTarget => {
    const rawDevUrl = app.isPackaged ? undefined : process.env.ANS_DEV_SERVER_URL;
    const devUrl = resolveDevServerUrl(rawDevUrl);
    // 设置了但非法（非回环/带凭据/坏 URL）：忽略并按文件入口启动；只记一次，避免每次重载刷日志。
    if (!app.isPackaged && rawDevUrl && devUrl === undefined && !devUrlRejectedLogged) {
      devUrlRejectedLogged = true;
      mainDiagnostic.record("window.dev-server.rejected", { state: "invalid-url" });
    }
    if (devUrl !== undefined && !devServerUnavailable) return { kind: "dev-url", url: devUrl };
    // dev server 已失败过一次：本窗口直接加载构建产物（唯一生产入口）。
    if (devUrl !== undefined) return { kind: "file", file: activeProductionRendererEntry };
    return { kind: "file", file: activeProductionRendererEntry };
  };

  /** dev 失败后的一次性回退：共用一个 Promise，`loadURL` rejection 与 did-fail-load 不会双跳。 */
  const runDevFallback = (reason: "load-failed" | "timeout", errorCode?: number | string): Promise<boolean> => {
    if (devFallbackPromise !== undefined) return devFallbackPromise;
    devServerUnavailable = true;
    mainDiagnostic.record("window.dev-server.fallback", {
      reasonCode: reason,
      ...(errorCode !== undefined ? { errorCode } : {}),
    });
    devFallbackPromise = (async () => {
      if (!fs.existsSync(activeProductionRendererEntry)) {
        // 未构建：如实进恢复页（不自动构建、不回退旧入口）。
        mainDiagnostic.record("window.dev-server.fallback.unavailable", {
          state: "missing",
          path: rendererEntryLabel(HERE, activeProductionRendererEntry),
        });
        return false;
      }
      mainDiagnostic.record("window.renderer.target", {
        mode: "file",
        path: rendererEntryLabel(HERE, activeProductionRendererEntry),
      });
      await win.loadFile(activeProductionRendererEntry);
      return true;
    })().catch((error) => {
      mainDiagnostic.error("window.dev-server.fallback.failed", error);
      return false;
    });
    return devFallbackPromise;
  };

  const loadInterface = async (): Promise<void> => {
    showingFailure = false;
    statesPushedForAttempt = false;
    devProbeActive = false;
    devFallbackPromise = undefined;
    // 2026-10-29 客户缺陷修复：渲染重载**不再复位**两个开关——主进程内存中的当前值跨重载保持，
    // 新启动的初值来自应用偏好；重载只刷新本窗口的代批代际。
    const target = resolveRendererTarget();
    try {
      if (target.kind === "dev-url") {
        const url = new URL(target.url);
        devProbeActive = true;
        mainDiagnostic.record("window.renderer.target", { mode: "dev-url", url: url.host + url.pathname });
        try {
          await loadUrlWithTimeout(win, target.url, DEV_SERVER_TIMEOUT_MS);
        } finally {
          devProbeActive = false;
        }
      } else {
        mainDiagnostic.record("window.renderer.target", { mode: "file", path: rendererEntryLabel(HERE, target.file) });
        await win.loadFile(target.file);
      }
      pushLoadedStates();
    } catch (error) {
      devProbeActive = false;
      if (target.kind === "dev-url") {
        const reason = error instanceof Error && /超时/.test(error.message) ? "timeout" : "load-failed";
        const ok = await runDevFallback(reason, errorCodeOf(error));
        if (ok) {
          pushLoadedStates();
          return;
        }
      }
      mainDiagnostic.error("window.interface.failed", error);
      showFailure();
    }
  };
  // 主帧加载失败先交给 dev 回退（仅 dev 探测期间）；其余失败（preload/崩溃）仍走恢复页。
  observeWindowDiagnostics(win, mainDiagnostic, showFailure, {
    onMainFrameLoadFailure: (errorCode) => {
      if (!devProbeActive) return false;
      devProbeActive = false;
      const reason = errorCode === -7 ? "timeout" : "load-failed";
      void runDevFallback(reason, errorCode).then((ok) => {
        if (ok) pushLoadedStates();
        else showFailure();
      });
      return true;
    },
  });
  registerHandler("app:renderer-diagnostic", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false };
    const logger = createDiagnosticLogger({ component: "desktop.renderer", projectRoot: recoveryProjectRoot ?? undefined, roleId: recoveryRoleId ?? undefined });
    return recordRendererDiagnostic(logger, input);
  });
  registerHandler("app:recovery-state", (event) => {
    if (!isCurrentMainFrame(event)) return null;
    return { projectRoot: recoveryProjectRoot, roleId: recoveryRoleId, runtime: recoveryRuntime };
  });
  registerHandler("app:reload-interface", async (event) => {
    if (event.sender !== win.webContents) return { ok: false };
    mainDiagnostic.record("window.reload.requested");
    await loadInterface();
    return { ok: !showingFailure };
  });
  // 事件外推：主进程 → 渲染进程（会话事件流）。入参为**带 `roleId` 信封**的 `SessionEventEnvelope`
  // （B-2：多会话并存，渲染侧按角色分发——不带标识会串消息）；原样透传，主进程不判定、不加工。
  // **Q-1（2026-10-12）合帧推送**：一轮可含几百个事件（tool_call/读文件/结果…），逐事件一次 IPC +
  // 逐事件渲染会把主线程淹掉——16ms（≈一帧）窗口内合成**一次** `session:events`（数组）；
  // preload 同时订阅单发 `session:event`（兼容既有探针/直发路径）。事件顺序在批内保持不变。
  const eventBatcher = createEventBatcher<SessionEventEnvelope>({
    windowMs: 16,
    send: (batch) => {
      if (win.isDestroyed()) return;
      win.webContents.send("session:events", batch);
    },
  });
  const emitEvent = (envelope: SessionEventEnvelope): void => {
    eventBatcher.push(envelope);
  };
  // **Q-1：角色状态快照去抖**（同角色窗口内只留**最新**快照——快照语义）——≥100ms 一次而非每事件一次。
  const roleStateDebouncer = createRoleStateDebouncer<{
    roleId: string;
    projectRoot: string; runtime: RuntimeKind;
    busy: boolean;
    summaries: string[];
    queue: { kind: string; sourceRoleId: string; summary: string; at: string; ageMs?: number }[];
    running: { kind: string; sourceRoleId: string; summary: string; at: string; ageMs?: number } | null;
    /** P0 队列可见性（2026-10-30）：队首类别/阻塞原因/当前回合 id（原样透传，不重组）。 */
    headKind?: string | null;
    blockedReason?: "target-busy" | "origin-missing" | "session-closed" | "network" | null;
    activeTurnId?: string | null;
  }>({
    windowMs: 100,
    key: (info) => `${info.projectRoot}\u0000${info.roleId}\u0000${info.runtime}`,
    send: (info) => {
      if (win.isDestroyed()) return;
      win.webContents.send("session:role-state", info);
    },
  });
  // 关窗：清掉挂起的合并/去抖计时器（窗口已没了，不再推）。
  win.on("closed", () => {
    eventBatcher.dispose();
    roleStateDebouncer.dispose();
  });

  // —————— 客户授权平面（C1，2026-11-03）：指令控制器、IPC 推送与能力位 handshake ——————
  //
  // 会话/账本/高危/once 全部在 B1 Pipeline（`createCustomerDirectiveRuntime`，唯一实现）；本处只接线：
  //   · 每项目一个懒创建运行时（项目切换取消未决面板、不销毁旧运行时；切回同一运行内 session 指令仍有效）；
  //   · `directive:confirm-request` 主→渲推送；`directive:confirm-response`/`list`/`revoke` 渲→主 invoke；
  //   · `directive:state` 主→渲能力位/双视图推送（did-finish-load、list-project 成功、recovery-ready）；
  //   · 回执/生效/冲突说明一律走既有 `emitEvent` 的 `delivery-note` 系统行（A3 key，不含原文、不进模型）。
  const directiveLog = createDiagnosticLogger({ component: "desktop.directive" });
  const emitDirectiveNote = (note: {
    roleId: string;
    projectRoot?: string;
    runtime?: RuntimeKind;
    summary: string;
  }): void => {
    if (win.isDestroyed()) throw new Error("窗口已关闭，无法投递指令系统行");
    const projectRoot = note.projectRoot ?? recoveryProjectRoot ?? "";
    if (projectRoot === "" || note.roleId === "") throw new Error("缺少项目/角色，无法投递指令系统行");
    emitEvent({
      roleId: note.roleId,
      projectRoot,
      runtime: note.runtime ?? recoveryRuntime,
      event: { kind: "message", summary: note.summary, detail: { source: "delivery-note" } },
    });
  };
  const directiveInput = createDirectiveInputController({
    sessionId: directiveSessionId,
    present: (payload) => {
      if (win.isDestroyed()) throw new Error("窗口已关闭，无法呈现指令确认");
      win.webContents.send("directive:confirm-request", payload);
    },
    emitNotice: emitDirectiveNote,
    // 自然语言（2026-11-04 客户直修）：判断 AI 只做纯理解/预填，不落账、不放行；
    // 失败/不可用/低置信一律回退现有行为（面板原文 + 未识别片段、确认禁用）。
    // desktop 在下方创建（desktopRef 句柄）；未就绪 ⇒ 解释不可用（fail-closed 回退）。
    interpret: (request) =>
      desktopRef?.interpretDirective(request) ??
      Promise.resolve({ ok: false as const, reasonCode: "unavailable" as const, reason: "接口尚未就绪" }),
  });
  /** 能力位/双视图推送（`directive:list` 成功视图同形；无当前项目 ⇒ 空视图 + `directivesEnabled:true`）。 */
  const pushDirectiveState = async (isCurrent = () => true): Promise<void> => {
    if (win.isDestroyed()) return;
    let payload;
    try {
      payload = await directiveInput.state();
    } catch (error) {
      directiveLog.error("directive.state.failed", error);
      return;
    }
    if (payload === undefined || win.isDestroyed() || !isCurrent()) return;
    win.webContents.send("directive:state", payload);
  };
  // P1-CAP-07（主进程先行 handshake）：页面加载完成即推 `directive:state`（重载再次触发；preload 缓存
  // 最后一条并在 `onDirectiveState` 注册时同步回放）。注册时若页面已加载完（如重开窗口后立即注册）补推。
  win.webContents.on("did-finish-load", () => { void pushDirectiveState(); });
  if (win.webContents.getURL() !== "") void pushDirectiveState();

  // 客户交互通道（A-5）：请求经 `session:operator-request` 推给渲染侧渲染成交互卡；客户决定经
  // `session:operator-response` 回传、在通道内**按请求快照校验**后解挂。**挂在窗口作用域**（每窗口一套）。
  //
  // 治理下一步（2026-10-18 客户修正）：通道先于 `desktop` 装配（desktop 需要 customerInput），故用可变句柄
  // 在 desktop 建立后接上——在此之前不可能有客户回包，句柄必已就位。
  const customerChannel = createCustomerInputChannel({
    presenter: (payload) => {
      if (win.isDestroyed()) throw new Error("窗口已关闭，无法呈现交互请求");
      presentWorkbenchCard("session:operator-request", payload);
    },
    operatorId: desktopOperatorId(),
    delegation: decisionJudgeSwitch,
    onExpired: (payload) => presentWorkbenchCard("session:operator-expired", payload),
    // 三权（评审 §6.1 硬约束 / §九-10）：同项目已有待决定卡 ⇒ 后续请求排队、不呈现；
    // 推一条状态事件让渲染侧显示「等待前一个决定」（不自动合并、不自动批准）。
    onQueued: (payload, waitingFor) => {
      presentWorkbenchCard("session:operator-queued", { ...payload, waitingFor });
    },
    // 2026-10-25 客户新规则「写自己角色权限内的路径，直接放行」：写盘确认在**呈现卡片/调用判断之前**
    // 做边界预授权判定（边界唯一来源 = 门禁 resolveWrite；会话边界快照由 SessionManager 提供）。
    // accept/reject 直接结算（不弹卡、不调 judge）；治理敏感类别返回 confirm ⇒ 走既有卡片/判断路径。
    writePreauthorization: evaluateWritePreauthorization,
    // 预授权结算的可见系统行（既有事件流的 delivery-note 系统行；渲染侧已有该样式，不新增通道/不改 UI）。
    onWritePreauthorization: (event) => {
      if (win.isDestroyed()) return;
      if (event.runtime === undefined) return;
      emitEvent({
        roleId: event.roleId,
        projectRoot: event.projectRoot,
        runtime: event.runtime,
        event: { kind: "message", summary: event.summary, detail: { source: "delivery-note" } },
      });
    },
    // 通用治理卡只接业务决策开关。命令开关由独立的 shell 操作者通道读取。
    judge: {
      isGroupEnabled: (group) => group === "decision" && decisionJudgeSwitch.isEnabled(),
    },
    // 代批结果行：推达失败**必须抛错**（结果行是 approve 的条件，通道据此回落 manual/row-failed）。
    emitJudgeResult: (payload) => {
      if (win.isDestroyed()) throw new Error("窗口已关闭，无法呈现判断结果");
      win.webContents.send("session:operator-judge", payload);
      // §8.3：结果行同时落主入口 Liaison 进度行（best-effort，失败只诊断，绝不影响已完成的决定）。
      try {
        desktop.emitJudgeProgress(payload);
      } catch (error) {
        mainDiagnostic.error("governance-judge.progress.failed", error, { requestId: payload.requestId, cardKind: payload.cardKind });
      }
    },
    // 客户授权平面（C1）：decision 指令消费者——只经控制器读 B1 target-scoped facts/应用；
    // 可见结果行投达失败必须抛错（B1 据此不消费、回落客户卡）；冲突/不匹配说明失败只记诊断。
    directive: {
      decisionFacts: (projectRoot) => directiveInput.decisionFacts(projectRoot),
      applyDecisionDirective: (projectRoot, card, hooks) =>
        directiveInput.applyDecisionDirective(projectRoot, card, hooks),
      emitResult: (note) => emitDirectiveNote(note),
      emitNotice: (note) => emitDirectiveNote(note),
    },
  });
  // 窗口关掉：所有挂起请求归「未获同意」（fail-closed）——不留悬案、更不放行。
  win.on("closed", () => customerChannel.rejectAllPending("窗口已关闭，未获同意（fail-closed）"));
  // 客户授权平面（C1）：关窗取消未决指令面板（B1 presenter 收到 cancel ⇒ 不落账/不投递）。
  win.on("closed", () => directiveInput.cancelAll("窗口已关闭，未获确认（fail-closed）"));

  // M-1（2026-10-12 客户裁定「这个太丑了」）：shell 确认卡的**呈现端**——不再用原生消息框。
  // 数据面（命令逐字原文 + 人话摘要/原因 + 折叠详情）经 `shell:confirm-request` 推给渲染侧；客户决定经
  // `shell:confirm-response` 回传（**恰 allow:true 才放行**；Esc/关闭/超时 → 不放行）。
  // fail-closed：窗口已关时推达抛错 ⇒ 通道归 unavailable（绝不当「没人问就放行」）；关窗 ⇒ 全部挂起不放行。
  // 2026-10-31（判拒升级方案 v1.3 §7.2）：**每窗口**共享呈现槽——shell 审批卡与升级卡跨类型仲裁：
  // 升级卡排他（待答时新审批卡在主进程等待、不推达渲染），有审批卡待答时升级申请直接拒绝（不排队）。
  // 恢复卡不配置该槽（「等待客户不设限」语义逐字不变）。
  const shellCardSlot = createConfirmCardSlot();
  const shellConfirm = createShellConfirmPresenter({
    onExpired: (payload) => presentWorkbenchCard("session:operator-expired", payload),
    present: (request) => {
      if (win.isDestroyed()) throw new Error("窗口已关闭，无法呈现 shell 确认请求");
      presentWorkbenchCard("shell:confirm-request", request);
    },
    slot: shellCardSlot,
  });
  win.on("closed", () => shellConfirm.rejectAllPending("窗口已关闭，未获放行（fail-closed）"));
  // 2026-10-31（判拒升级方案 v1.3 §6.1/§7.2）：升级卡呈现端——同一 `shell:confirm-request` 通道、
  // `kind:"escalation"`；客户三选一由渲染侧经 `shellEscalationRespond` 回包（main 的
  // `shell:confirm-response` 按 kind/action 路由）。**升级卡不调用 judge、不读「替我决策」**。
  const shellEscalation = createShellEscalationPresenter({
    onExpired: (payload) => presentWorkbenchCard("session:operator-expired", payload),
    present: (request) => {
      if (win.isDestroyed()) throw new Error("窗口已关闭，无法呈现 shell 升级请求");
      presentWorkbenchCard("shell:confirm-request", request);
    },
    slot: shellCardSlot,
    operatorId: desktopOperatorId(),
  });
  win.on("closed", () => shellEscalation.rejectAllPending("窗口已关闭，未获允许（fail-closed）"));
  const respondLocalShell = (input: unknown) => isShellEscalationResponse(input) ? shellEscalation.respond(input) : shellConfirm.respond(input);
  const respondLocalOperator = (input: unknown) => customerChannel.respond(input && typeof input === "object" ? input : {});
  const replayLocalCards = () => {
    customerChannel.replayPending();
    shellConfirm.replayPending();
    shellEscalation.replayPending();
  };
  const respondCard = (event: IpcMainInvokeEvent, channel: Parameters<typeof mcpWorkbench.respond>[0], input: unknown) => {
    const denied = { ok: false, error: "决定卡所属的项目视图已切换。", expired: true };
    if (!isCurrentMainFrame(event)) return denied;
    const scoped = input && typeof input === "object" && "mcpWorkbench" in input;
    if (isWorkbenchFrame(event) && (scoped || mcpWorkbench.current())) return mcpWorkbench.respond(channel, input) ?? denied;
    if (scoped) return denied;
    return channel === "shell:confirm-request" ? respondLocalShell(input) : respondLocalOperator(input);
  };

  // F-4-opt1（2026-10-16 客户批准）：窗口重新获得焦点/重新显示（最小化还原、被遮挡后回到前台）时**幂等重推**
  // 未决确认卡——若某次推达在渲染侧丢失，操作者一回到窗口即可再收到（复用既有幂等重推，与
  // `app:recovery-ready` 同款；只重推**仍挂起**的项——过期/已决项绝无放行语义，重推不改变任何判定）。
  win.on("focus", () => { shellConfirm.replayPending(); shellEscalation.replayPending(); });
  win.on("show", () => { shellConfirm.replayPending(); shellEscalation.replayPending(); });
  // 客户授权平面（C1）：focus/show 幂等重推仍挂起的指令确认面板（同一 requestId；不改变任何判定）。
  win.on("focus", () => directiveInput.replayPending());
  win.on("show", () => directiveInput.replayPending());
  registerHandler("app:recovery-ready", (event) => {
    if (event.sender !== win.webContents) return { ok: false };
    replayLocalCards();
    directiveInput.replayPending();
    void pushDirectiveState();
    return { ok: true };
  });
  // 2026-10-31（判拒升级方案 v1.3 §7.2）：`shell:confirm-response` 同时承载两类回包——
  // `kind:"escalation"` ⇒ 升级卡 `{id, action}`；`kind:"approval"` 或缺省 ⇒ 既有审批卡 `{id, allow}`
  // （**逐字兼容旧渲染**：无 kind 但有 action 字段的回包按升级处理；否则走既有审批）。
  registerHandler("shell:confirm-response", (event, input) => respondCard(event, "shell:confirm-request", input));
  // —————— 「替我审」IPC（2026-10-17；PM 评审 §6.6，通道名钉死） ——————
  // 两个 handler 内**各自**校验 `event.sender === win.webContents`（不依赖通用 registrar）。
  // `shell:judge-state/result` 为**主→渲染**推送，无入站 handler。
  registerHandler("shell:judge-get", (event) => {
    if (!isShellJudgeIpcSender(event.sender, win.webContents)) return { version: 1, ok: false, error: "请求来源无效。" };
    // 2026-10-31（判拒升级方案 §7.2）：读取接口附加 shell-only 的「本次运行暂停」真实状态。
    return { ...desktop.getShellJudgeState(), paused: shellSessionPaused.isPaused() };
  });
  // 2026-10-31（判拒升级方案 v1.3 §4.6/§6.5(e)/§7.2）：**「本次运行暂停自动审批」**——
  // 应用运行级的临时状态只作用于 shell 操作者通道：
  // 暂停应用命令审批，持久开关和 sender 校验沿用 `shell:judge-*` 模式。
  registerHandler("shell:judge-pause", (event, input) => {
    if (!isShellJudgeIpcSender(event.sender, win.webContents)) {
      shellJudgeLog.record("shell-judge.pause.rejected", { reason: "sender-mismatch" });
      return { version: 1, ok: false, paused: shellSessionPaused.isPaused(), error: "请求来源无效。" };
    }
    const result = shellSessionPaused.set(input);
    if (result.ok === true) {
      shellJudgeLog.record("shell-judge.paused", {
        paused: result.paused,
        source: "renderer",
        at: new Date().toISOString(),
      });
      // 只影响之后新到的 shell 请求；推送让渲染侧以主进程状态为准。
      for (const push of pushShellJudgeStates) push();
    } else {
      shellJudgeLog.record("shell-judge.pause.rejected", { reason: result.error ?? "invalid-request" });
    }
    return result;
  });
  registerHandler("shell:judge-set", async (event, input) => {
    if (!isShellJudgeIpcSender(event.sender, win.webContents)) {
      shellJudgeLog.record("shell-judge.set.rejected", { reason: "sender-mismatch" });
      return { version: 1, ok: false, error: "请求来源无效。" };
    }
    const result = await desktop.setShellJudgeEnabled(input);
    if (result.ok === true) {
      shellJudgeLog.record("shell-judge.toggled", { enabled: result.enabled, source: "renderer", at: new Date().toISOString() });
      // 成功后仅影响**之后新到**的 `(a)` 请求；推送让渲染侧以主进程状态为准（不显示假开启态）。
      for (const push of pushShellJudgeStates) push();
    } else {
      shellJudgeLog.record("shell-judge.set.rejected", { reason: result.error ?? "invalid-request" });
    }
    return result;
  });
  // —————— 「替我决策」IPC（2026-10-18 双开关评审 §3.3，通道名钉死） ——————
  // 与 approval 同形、**各自独立**的开关；同样在 handler 内校验 sender。
  // `decision:judge-state` 为主→渲染推送；结果行走 `session:operator-judge`（见 createCustomerInputChannel 接线）。
  registerHandler("decision:judge-get", (event) => {
    if (!isShellJudgeIpcSender(event.sender, win.webContents)) return { version: 1, ok: false, error: "请求来源无效。" };
    return desktop.getDecisionJudgeState();
  });
  registerHandler("decision:judge-set", async (event, input) => {
    if (!isShellJudgeIpcSender(event.sender, win.webContents)) {
      decisionJudgeLog.record("decision-judge.set.rejected", { reason: "sender-mismatch" });
      return { version: 1, ok: false, error: "请求来源无效。" };
    }
    const result = await desktop.setDecisionJudgeEnabled(input);
    if (result.ok === true) {
      decisionJudgeLog.record("decision-judge.toggled", { enabled: result.enabled, source: "renderer", at: new Date().toISOString() });
      // 偏好订阅已把当前状态同步给各窗口。
    } else {
      decisionJudgeLog.record("decision-judge.set.rejected", { reason: result.error ?? "invalid-request" });
    }
    return result;
  });

  // I-1（2026-10-12，客户裁定 arm——「现在开放 shell…如果 su 觉得危险可以让客户决定」）+ I-1 补丁
  // （2026-10-12 客户**重发授权**：接上 (c) 规则集实件）：arm 的**两件**——(c) 实件（`classifyShell` +
  // `defaultShellRules`，经 `buildDesktopShellArming` 只读导入）与 (a) 操作者确认通道——**同处接线**，
  // 经 `createDesktopInterface` → 会话构造路径交给**编排**装配 `ShellGate`。**两种会话、两档闸**：
  // **项目角色**走 (c)/(b)/(a) 三层链；**全部内置治理角色**（客户 2026-10-19 新规则：所有角色都有 shell
  // 权限（含读写与任意命令），一律提交审批）用**同一份 (c) 实件 + (a) 通道**经 `shellOperatorOnly` 装配
  // **审批档**（只读白名单直放、其余逐条审批；不接 (b)：不自审）——单一来源，两档永不漂移
  // （分发在 session.ts 的 `role.builtIn` 判据处）。
  //
  // **两件同备才 arm（fail-closed）**：(c) 实件构造/加载失败 ⇒ **连 (a) 通道也不注入**——`run_shell`
  // 不注册（能力缺席即最强 fail-closed；不取「注册了但全拒」的半装态；内置治理角色审批档同此——缺件即不 arm）。
  // 如实告知到主进程日志（无敏感值）。
  const shellArming = DESKTOP_SHELL_GATE_ARMED ? buildDesktopShellArming() : undefined;
  if (DESKTOP_SHELL_GATE_ARMED && shellArming === undefined) {
    console.warn("shell 闸未 arm：(c) 规则集加载失败——fail-closed（run_shell 不注册）。");
  }
  const shellOperatorChannel =
    shellArming !== undefined
      ? buildDesktopOperatorChannel(shellConfirm.presenter, {
          // 2026-10-31（判拒升级方案 §4.6）：**有效值 = 持久化开关 && !本次运行暂停**。
          // 命令暂停是本次运行的临时覆盖，持久开关按原设置读取。
          isEnabled: () => shellJudgeSwitch.isEnabled() && !shellSessionPaused.isPaused(),
          // 推达失败**必须抛错**：allow 的结果行是放行条件（通道据此降级 manual/row-failed）。
          emitJudgeResult: (payload) => {
            if (win.isDestroyed()) throw new Error("窗口已关闭，无法呈现判断结果");
            win.webContents.send("shell:judge-result", payload);
          },
        })
      : undefined;

  if (!desktopEnvPath) throw new Error("运行时配置路径尚未初始化。");
  if (!preferencesService) throw new Error("语言偏好尚未初始化。");
  const desktop = createDesktopInterface({
    envFilePath: desktopEnvPath,
    runtimeProfiles,
    directDelivery,
    reserveNativeProject: canonicalRoot => {
      const owner = projectWindows.reserve(win, canonicalRoot);
      if (owner) {
        focusProjectWindow(owner);
        return false;
      }
      pendingCanonicalRoot = canonicalRoot;
      return true;
    },
    claimProjectForWindow: (canonicalRoot, external) => {
      const owner = projectWindows.commit(win, canonicalRoot);
      if (owner && !external) focusProjectWindow(owner);
      return !owner;
    },
    // P2（2026-10-30）：网络状态门经运行时选项透传（Service → Provider → 适配器 deadline 暂停/恢复）；
    // 同一实例经 Interface 交给 SessionManager（离线队列保留、恢复继续）。
    runtimeOptions: { networkGate: networkMonitor.gate },
    // 2026-11-04 下载申请（C1）：G8 A epoch 记录所需应用版本（仅元数据，不是授权依据）。
    downloadAppVersion: app.getVersion(),
    // i18n B0（2026-10-23）：应用级语言偏好文件与共享 translator（同一实例贯穿窗口/对话框/错误文案）。
    // 偏好只写 userData；不写项目 `.ans`/`.env`/治理账本。
    preferencesService,
    mainI18n,
    // 自动验收派发/冷启动补齐的 per-project 引擎选择：user-data 下的独立文件（不写项目 `.ans`、
    // 不碰治理账本）——下次冷启动据此选对引擎（2026-10-19 真机缺陷：无活跃会话时曾回退 claude）。
    runtimeStatePath: path.join(app.getPath("userData"), "ans", "runtime-selection.json"),
    pickDirectory: async () => {
      const startup = startupSelection;
      startupSelection = undefined;
      if (!startup) return pickNativeProject(win);
      try {
        return directDeliveryWorkspace(startup.projectRoot).identity === startup.workspace.identity ? startup.projectRoot : null;
      } catch { return null; }
    },
    emitEvent,
    // L-1 + 状态准确性 + 右栏「待办 / 队列」（2026-10-12 追加）：真实状态快照（busy × 队列[结构化] × 进行中，
    // 变化时）原样透传渲染侧——徽标「工作中 · N 待办」、队列行与右栏待办组都只信它（同一通道，不造第二套）。
    // Q-1：**去抖合并**（同角色只推最新快照，≥100ms 一次）——不再是每事件一次 IPC。
    emitPersistenceChange: update => {
      if (!win.isDestroyed()) win.webContents.send(update.change.kind === 'report-save' ? 'report-persistence-updated' : 'delivery-history-updated', update);
    },
    emitRoleState: (info) => {
      roleStateDebouncer.push(info);
    },
    // 「项目内容可能已变」（su 一轮结束）→ 推 `project:changed` 给渲染侧，触发左树重取枚举（§10.3）。
    // 仅转达信号；是否真有角色被建出由渲染侧重取 `listProject` 后如实呈现（判定不在此）。
    emitProjectChanged: () => {
      if (win.isDestroyed()) return;
      win.webContents.send("project:changed");
    },
    // 客户交互通道（A-5）：仅内置治理角色（su）会话消费（见 session.ts 的注入判据）。
    customerInput: customerChannel.customerInput,
    hasPendingProjectCard: projectRoot => customerChannel.hasPendingProjectCard(projectRoot),
    // G-2/W1：三通道（su 交互卡 / shell 卡 / 恢复卡）按角色挂起数**合并视图**——看护静默谓词与
    // 「正确等待不报」排除用（缺省 ⇒ 恒 0「无待确认」；本应用内恒提供）。
    watchdogPendingSnapshot: () => {
      const byRole = new Map<string, number>();
      const merge = (m: Map<string, number>): void => { for (const [rid, n] of m) byRole.set(rid, (byRole.get(rid) ?? 0) + n); };
      merge(customerChannel.pendingRoles());
      merge(shellConfirm.pendingRoles());
      // 2026-10-31（判拒升级）：等待客户答复的升级卡同样计入「正确等待」排除面。
      merge(shellEscalation.pendingRoles());
      return { total: customerChannel.pendingCount() + shellConfirm.pendingCount() + shellEscalation.pendingCount(), byRole };
    },
    // B-1：Markdown 链接外开——**校验在 Interface 层**（仅 http/https），此处只接系统浏览器（表现层）。
    // §17.12：同一窗口内与导航兜底共用去重闸，避免渲染侧与主进程双重外开。
    openExternalFn: (url) => {
      if (!navigationGuard.shouldOpenExternal(url)) return Promise.resolve();
      navigationGuard.markExternalOpen(url);
      return shell.openExternal(url);
    },
    // I-1：arm 的 (a) 层（项目角色经三层链、全部内置治理角色经审批档——见 session.ts）。未 arm 时为 undefined（等同不注入）。
    shellOperatorChannel,
    // 「替我审」（2026-10-17）：**同一实例**的开关状态机——通道读它、Interface 的 get/set 改它。
    shellJudgeSwitch,
    // 「替我决策」（2026-10-18）：**同一实例**的第二套开关——与 approval 互不影响。
    decisionJudgeSwitch,
    // 客户授权平面（C1）：命中 `@审批`/`@决策` 的提交只经该控制器（命中不回退普通聊天）。
    directiveInput,
    // I-1 补丁（2026-10-12 客户重发授权）：(c) 规则集实件（与 (a) 同处接线、同判据——两件同备才 arm）。
    // 同一份对象也供全部内置治理角色审批档（session.ts 对 `role.builtIn === true` 经 `shellOperatorOnly` 复用——单一来源，两档不漂移）。
    shellArming,
    // 2026-10-31（判拒升级方案 v1.3 §6.4）：升级卡呈现端——SessionManager 每会话包装（life/turn 中止）后
    // 交给 `openRoleSession.shellEscalationPresenter`；缺省 ⇒ 升级工具不注册。
    shellEscalationPresenter: shellEscalation.present,
    // K-2：选图（**渲染进程不碰文件**）——系统文件选择器 + 读文件；字节交 Interface **按真实内容**校验
    // （类型嗅探/≤5MB 都在 interface 层；此处只读不判）。取消 → null（如实回 `cancelled`）。
    pickImageFileFn: async () => {
      const result = await dialog.showOpenDialog(win, {
        title: desktopTexts(mainI18n).pickImageDialogTitle,
        properties: ["openFile"],
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      const filePath = result.filePaths[0];
      const buf = await fs.promises.readFile(filePath);
      return { name: path.basename(filePath), dataBase64: buf.toString("base64") };
    },
  });
  const afterProjectListed = (snapshot: Awaited<ReturnType<DesktopInterface["listProject"]>>, external = false): void => {
    const isCurrent = () => desktop.projectViewGeneration() === snapshot.viewGeneration;
    if (!isCurrent() || win.isDestroyed()) return;
    workbenchListing = snapshot;
    if (workbenchWindow === win && (external || !mcpWorkbench.current())) mcpWorkbench.useLocal();
    closeInactiveLaunchConnection();
    if (recoveryProjectRoot !== snapshot.projectRoot) recoveryRoleId = null;
    recoveryProjectRoot = snapshot.projectRoot;
    if (external) win.webContents.send("app:project-changed", snapshot);
    directiveInput.setCurrentProject(snapshot.projectRoot);
    void pushDirectiveState(isCurrent);
    void pushSessionHistories(win, snapshot.projectRoot, snapshot.roles.map(role => role.roleId), desktop, isCurrent);
  };
  const externalAccessOptions: Parameters<typeof createExternalAiAccess>[0] = {
    currentRoot: desktop.externalAiCurrentRoot,
    projectVersion: desktop.externalAiProjectVersion,
    selection: desktop.externalAiNativeSelection,
    identityMatches: desktop.externalAiIdentityMatches,
    switchProject: (selection, isGranted) => {
      const documentEpoch = mainDocumentEpoch;
      return desktop.switchExternalAiProject(selection, () => !win.isDestroyed() && documentEpoch === mainDocumentEpoch && isGranted(),
        snapshot => afterProjectListed(snapshot, true));
    },
    dispatch: desktop.externalAiTask,
    executable: process.execPath,
    copyText: text => clipboard.writeText(text),
    reportError: reason => mainDiagnostic.record("external-ai.access.failed", { reason }),
  };
  const externalAiAccess = createExternalAiAccess(externalAccessOptions);
  let launchConnection: (ReturnType<typeof createExternalAiLaunchEndpoint> & { grantId: string; active: () => boolean }) | undefined;
  const closeLaunchConnection = () => {
    launchConnection?.close();
    launchConnection = undefined;
  };
  const detachWorkbenchOwner = () => {
    closeLaunchConnection();
    if (workbenchOwner) mcpWorkbench.remove(workbenchOwner);
    workbenchOwner = undefined;
  };
  const closeInactiveLaunchConnection = () => {
    if (workbenchOwner && !workbenchOwner.authorized()) detachWorkbenchOwner();
    else if (launchConnection && !launchConnection.active()) closeLaunchConnection();
  };
  win.webContents.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument) detachWorkbenchOwner();
  });
  const bindWorkbenchOwner = (grant: LaunchGrant): McpWorkbenchOwner | undefined => {
    const selected = desktop.externalAiSelection();
    if (selected?.identity !== grant.identity || !workbenchListing) return;
    const ownerFrame = win.webContents.mainFrame;
    const documentEpoch = mainDocumentEpoch;
    const ownerCurrent = () => !win.isDestroyed() && !closingApplication && documentEpoch === mainDocumentEpoch
      && win.webContents.mainFrame === ownerFrame && projectWindows.owner(grant.projectRoot) === win
      && desktop.externalAiSelection()?.selectionId === selected.selectionId;
    const authorized = () => ownerCurrent() && externalAiLaunchAccess?.authorized(grant) === true;
    if (!authorized()) return;
    const projectId = launchProjectId(grant.id);
    if (workbenchOwner?.projectId === projectId && workbenchOwner.authorized()) return workbenchOwner;
    detachWorkbenchOwner();
    const owner: McpWorkbenchOwner = {
      projectId, projectRoot: selected.projectRoot, name: path.basename(grant.projectRoot) || "Project", runtime: grant.runtime, authorized,
      read() {
        const listing = workbenchListing;
        if (!listing || desktop.projectViewGeneration() !== listing.viewGeneration) return;
        try {
          const state = directDelivery?.inspectWorkbench(grant.projectRoot, grant.identity);
          if (!state) return;
          const { delivery } = state;
          const runtime = delivery && delivery.runtime !== "demo" ? delivery.runtime : grant.runtime;
          return { status: workbenchStatus[state.status], snapshot: { projectRoot: selected.projectRoot, runtime, listing, delivery } };
        } catch { return; }
      },
      invoke: (channel, input) => desktop[channel](input, ownerCurrent),
      replay: replayLocalCards,
      respond: (channel, input) => channel === "shell:confirm-request" ? respondLocalShell(input) : respondLocalOperator(input),
    };
    workbenchOwner = owner;
    mcpWorkbench.update(owner);
    return owner;
  };
  workbenchBindings.set(win, bindWorkbenchOwner);
  launchWindowConnections.set(win, async grant => {
    const owner = bindWorkbenchOwner(grant);
    const selected = desktop.externalAiSelection();
    const epoch = externalAiEpoch;
    const active = () => !!owner && epoch === externalAiEpoch && mcpIsOnline() && owner.authorized();
    if (!owner || !selected || !active()) return;
    if (launchConnection && !launchConnection.active()) closeLaunchConnection();
    if (!launchConnection || launchConnection.grantId !== grant.id) {
      const permissions = externalAiLaunchAccess?.decisionScope(grant);
      launchConnection = { ...createExternalAiLaunchEndpoint({ ...externalAccessOptions, selection: desktop.externalAiSelection,
        decisions: permissions && {
          ...permissions,
          currentScope: () => externalAiLaunchAccess?.contractScope(grant.identity, grant),
          async decide(call, selection, runtime) {
            const contractScope = selection.decisionAccess?.currentScope?.();
            if (!contractScope || contractScope.target !== selection.identity) return externalAiFailure("access-revoked", "Project authorization changed.");
            return desktop.externalAiDecide(call, { ...selection, contractScope }, runtime);
          },
        },
        dispatch(call, selection, runtime) {
          const contractScope = externalAiLaunchAccess?.contractScope(selection.identity, grant);
          if (grant.clientId && !contractScope) return externalAiFailure("access-revoked", "Project authorization changed.");
          const result = desktop.externalAiTask(call, { ...selection, contractScope }, runtime);
          if (call.name === "ans_submit_task") {
            try { mcpWorkbench.acceptSubmission(owner, result); }
            catch { mainDiagnostic.record("mcp.workbench.selection.failed"); }
          }
          return result;
        },
      }, selected, grant.runtime, owner.projectId, active, () => externalAiLaunchAccess?.requiresProjectId(grant) === true),
      grantId: grant.id, active };
    }
    return launchConnection.open();
  });
  const disconnectExternalAiAccess = () => {
    closeLaunchConnection();
    externalAiAccess.disconnect();
  };
  const closeExternalAiAccess = () => {
    detachWorkbenchOwner();
    externalAiAccess.close();
  };
  closeExternalAiConnections.add(closeExternalAiAccess);
  disconnectExternalAiConnections.add(disconnectExternalAiAccess);
  // P2：monitor 在 Interface 就绪后启动（首采样定初始状态；离线时经 applyNetworkState 立即生效）。
  desktopRef = desktop;
  const onPowerSuspend = (): void => networkMonitor.notePower("suspend");
  const onPowerResume = (): void => networkMonitor.notePower("resume");
  // 锁屏/解锁**只记录提示并重探**——锁屏期间网络仍可能可用（现场验证），绝不直接判离线。
  const onPowerLock = (): void => networkMonitor.notePower("lock");
  const onPowerUnlock = (): void => networkMonitor.notePower("unlock");
  powerMonitor.on("suspend", onPowerSuspend);
  powerMonitor.on("resume", onPowerResume);
  powerMonitor.on("lock-screen", onPowerLock);
  powerMonitor.on("unlock-screen", onPowerUnlock);
  networkMonitor.start();
  registerSettingsIpc(win, registerHandler, desktop, false);
  desktop.startWatchdog(); // G-2/W1：看护周期 tick（默认 30s，仅 env 可调）——窗口注册后启动
  win.on("closed", () => {
    settleLaunchImport?.(false);
    launchWindowConnections.delete(win);
    workbenchBindings.delete(win);
    if (workbenchWindow === win) {
      trayActions.loading();
      workbenchWindow = undefined;
      mcpWorkbench.invalidateReceiver();
    }
    closeExternalAiAccess();
    closeExternalAiConnections.delete(closeExternalAiAccess);
    disconnectExternalAiConnections.delete(disconnectExternalAiAccess);
    pushShellJudgeStates.delete(pushShellJudgeState);
    disconnectDecisionPreference();
    desktop.stopWatchdog(); // G-2/W1：窗关停 tick（看护绝不跨窗口残留）
    // P2：网络监听随窗口收口（采样定时器、powerMonitor 监听与稳定窗口计时全部释放）。
    networkMonitor.stop();
    powerMonitor.removeListener("suspend", onPowerSuspend);
    powerMonitor.removeListener("resume", onPowerResume);
    powerMonitor.removeListener("lock-screen", onPowerLock);
    powerMonitor.removeListener("unlock-screen", onPowerUnlock);
    desktop.disposeProjectDocuments();
    const closedProject = projectWindows.release(win);
    if (closedProject) directDelivery?.suspendClosedWindowProject(closedProject);
    void desktop.stopSession({ roleId: null }).catch((error) => mainDiagnostic.error("window.sessions.close.failed", error));
  });

  // 交互回包（A-5）：渲染侧提交决定 → 通道按**请求快照**校验（选项 id ⊆ 已发、单选恰一个、类型相符）
  // → 解挂为冻结三态；非法回包不受理（pending 保留，界面可重试失败后修正）。
  registerHandler("session:operator-response", (event, input) => respondCard(event, "session:operator-request", input));

  registerHandler("app:pick-project", async (event) => {
    if (!isCurrentMainFrame(event)) return null;
    clearPendingProject();
    const documentEpoch = mainDocumentEpoch;
    const selected = await desktop.pickProject(() => isCurrentMainFrame(event) && documentEpoch === mainDocumentEpoch);
    if (selected) pendingPickerPath = selected;
    externalAiAccess.syncSelection();
    closeInactiveLaunchConnection();
    return selected;
  });
  registerHandler("app:pick-project-in-new-window", async (event, ...args) => {
    const [runtime] = args;
    if (!isCurrentMainFrame(event) || args.length !== 1 || closingApplication
      || (runtime !== "pi" && runtime !== "codex" && runtime !== "claude")) return false;
    const documentEpoch = mainDocumentEpoch;
    const projectRoot = await pickNativeProject(win);
    if (!projectRoot || !isCurrentMainFrame(event) || documentEpoch !== mainDocumentEpoch || closingApplication) return false;
    let workspace: PickedProject["workspace"];
    try { workspace = directDeliveryWorkspace(projectRoot); }
    catch { return false; }
    const owner = projectWindows.owner(workspace.root);
    if (owner) {
      focusProjectWindow(owner);
      return true;
    }
    const target = createWindow();
    projectWindows.reserve(target, workspace.root);
    try {
      if (await registerIpc(target, { projectRoot, workspace, runtime })) return true;
      if (!target.isDestroyed()) target.destroy();
      return false;
    } catch (error) {
      if (!target.isDestroyed()) target.destroy();
      throw error;
    } finally {
      if (target.isDestroyed()) projectWindows.release(target);
    }
  });
  registerHandler("ans:externalAiAccess", (event, input) => {
    if (supportsLaunchAccess && !mcpIsOnline() && input?.action !== "status" && input?.action !== "disable") {
      return externalAiFailure("service-paused", "MCP service is stopped in the ANS Studio system tray.");
    }
    const documentEpoch = mainDocumentEpoch;
    const serviceEpoch = externalAiEpoch;
    return externalAiAccess.request(input, recoveryRuntime === "demo" ? "pi" : recoveryRuntime,
      () => isCurrentMainFrame(event) && documentEpoch === mainDocumentEpoch && serviceEpoch === externalAiEpoch);
  });
  registerHandler("ans:externalAiLaunchAccess", async (event, input) => {
    if (!mcpIsOnline() && input?.action !== "status" && input?.action !== "disable") {
      return externalAiFailure("service-paused", "Start MCP from the ANS Studio tray first.");
    }
    const documentEpoch = mainDocumentEpoch;
    const serviceEpoch = externalAiEpoch;
    const result = await (externalAiLaunchAccess?.request(input, desktop.externalAiSelection, () => !!desktop.externalAiNativeSelection(),
      recoveryRuntime === "demo" ? "pi" : recoveryRuntime, () => !closingApplication && isCurrentMainFrame(event)
        && documentEpoch === mainDocumentEpoch && serviceEpoch === externalAiEpoch)
      ?? noLaunchAccess);
    closeInactiveLaunchConnection();
    return result;
  });
  registerHandler("project:document-read", (event, input) => desktop.readProjectDocument(isCurrentMainFrame(event) ? input : undefined));
  const emptyWorkbench = { projects: [], selection: null };
  registerHandler("mcp:workbench-read", event => isWorkbenchFrame(event) ? mcpWorkbench.state() : emptyWorkbench);
  registerHandler("mcp:workbench-select", (event, projectId) => isWorkbenchFrame(event) ? mcpWorkbench.select(projectId) : emptyWorkbench);
  registerHandler("mcp:workbench-ready", (event, scope) => {
    if (!isWorkbenchFrame(event)) return false;
    if (scope !== null) return mcpWorkbench.ready(scope);
    if (mcpWorkbench.current()) return false;
    replayLocalCards();
    return true;
  });
  for (const channel of workbenchDeliveryCalls) {
    registerHandler(`ans:${channel}`, async (event, input) => {
      const denied = externalAiFailure("delivery-project-changed", "项目视图已切换，请在当前项目重试。");
      if (!isCurrentMainFrame(event)) return denied;
      const scope = input && typeof input === "object" ? input.mcpWorkbench : undefined;
      if (win !== workbenchWindow || scope === undefined && !mcpWorkbench.current()) {
        if (scope !== undefined) return denied;
        return desktop[channel](input, () => isCurrentMainFrame(event));
      }
      const documentEpoch = mainDocumentEpoch;
      return mcpWorkbench.invoke(channel, input, () => isWorkbenchFrame(event) && documentEpoch === mainDocumentEpoch);
    });
  }
  registerHandler("report:get-save-state", (_e, input) => desktop.getReportSaveState(input));
  registerHandler("delivery:get-receipt", (_e, input) => desktop.getDeliveryReceipt(input));
  registerHandler("session:get-persistence", (_e, input) => desktop.getSessionPersistence(input));
  // 导入/重载后按每个角色及 runtime 读取 ANS 回放，推带三元身份的 session:history。
  // 原生上下文是否恢复另由会话 handle 的实际动态状态报告。
  // 防御式：解析失败/目录缺失**不阻断导入**（失败如实提示，不崩、不静默）。
  registerHandler("app:list-project", async (event, input: { projectRoot: string; refresh?: true }) => {
    if (!isCurrentMainFrame(event)) throw new Error("请求来源无效。");
    if (!input || (input.refresh !== undefined && input.refresh !== true)) throw new Error("项目查看请求无效。");
    const documentEpoch = mainDocumentEpoch;
    const isCurrent = () => isCurrentMainFrame(event) && documentEpoch === mainDocumentEpoch;
    const pendingRoot = !input.refresh && input.projectRoot === pendingPickerPath ? pendingCanonicalRoot : undefined;
    if (win === workbenchWindow && mcpWorkbench.current() && !pendingRoot) {
      const listing = mcpWorkbench.state().selection?.snapshot?.listing;
      if (input.refresh === true && listing?.projectRoot === input.projectRoot) return listing;
      throw new Error("请选择本机目录，或刷新当前 MCP 项目。");
    }
    const pendingImport = pendingRoot ? ++importRequest : undefined;
    try {
      const res = await desktop.listProject(input, isCurrent);
      externalAiAccess.syncSelection();
      if (!isCurrent() || desktop.projectViewGeneration() !== res.viewGeneration) throw new Error("项目窗口已切换。");
      if (win === workbenchWindow && pendingRoot) mcpWorkbench.useLocal();
      afterProjectListed(res);
      if (pendingImport === importRequest) {
        startupImportPending = false;
        if (pendingRoot && launchImport) settleLaunchImport?.(launchImport.active());
      }
      return res;
    } catch (error) {
      if (pendingImport === importRequest && pendingRoot && launchImport) {
        settleLaunchImport?.(false);
        throw new Error("冷启动项目无法导入。");
      }
      throw error;
    } finally {
      if (pendingImport === importRequest && pendingRoot === pendingCanonicalRoot) clearPendingProject();
    }
  });
  // 点角色即开：一次调用直接建立会话（导入项目即授权，无确认框）。
  registerHandler("session:open", async (event, input) => {
    if (!isCurrentMainFrame(event)) return { ok: false, error: "请求来源无效。" };
    const result = await desktop.openSession(input);
    if (result.ok && input.projectRoot === recoveryProjectRoot) { recoveryRoleId = input.roleId; recoveryRuntime = input.runtime; }
    return result;
  });
  registerHandler("session:send", (event, input: Parameters<DesktopInterface["sendSession"]>[0]) => {
    const isMainFrameCurrent = () => isCurrentMainFrame(event);
    return isMainFrameCurrent() ? desktop.sendSession(input, isMainFrameCurrent) : { ok: false, error: "Invalid customer input source." };
  });
  // —————— 客户授权平面（C1，2026-11-03）：渲→主 invoke 三通道（sender 校验同既有模式）——————
  // `directive:confirm-request`/`directive:state` 只做主→渲推送，无入站 handler。
  registerHandler("directive:confirm-response", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。", expired: true };
    return directiveInput.respond(input);
  });
  registerHandler("directive:list", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return directiveInput.list(input);
  });
  registerHandler("directive:revoke", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return directiveInput.revoke(input);
  });
  registerHandler("session:stop", (_e, input) => desktop.stopSession(input));
  // P1-1（2026-10-13 客户裁定）：撤回未投递排队消息——Interface 如实回报（仅在队列中的客户消息可撤），主进程只透传。
  registerHandler("session:withdraw", (_e, input: { roleId: string; id: string }) => desktop.withdrawQueued(input));
  // P0-2（2026-10-13 客户批准）：停当前轮次——Interface 三态如实回传（已请求停止 / 不支持 / 失败），主进程只透传。
  registerHandler("session:abort", (_e, input: { roleId: string }) => desktop.abortSession(input));
  // B-2：保活会话列表（左树「有活动会话」小圆点的数据源）——纯读。
  registerHandler("session:live", () => desktop.listLiveSessions());
  registerHandler("session:live-views", () => desktop.listLiveSessionViews());
  registerHandler("session:role-states", () => desktop.requestRoleStates());
  // P2（2026-10-30）：网络状态（主进程权威）——渲染首屏/重载读取当前快照；渲染 online/offline
  // **只作为提示**上报（主进程据此重探 `net.isOnline()`，可纠正渲染层误报）。
  registerHandler("network:get-state", (event) => {
    if (event.sender !== win.webContents) return null;
    return networkMonitor.current();
  });
  registerHandler("network:renderer-state", (event, input: { online?: unknown } | null) => {
    if (event.sender !== win.webContents) return { ok: false };
    if (!input || typeof input !== "object" || typeof input.online !== "boolean") return { ok: false };
    return { ok: true, state: networkMonitor.noteRendererState(input.online === true) };
  });
  registerHandler("session:history-get", (_event, input) => desktop.getSessionHistory(input));
  // —— 会话级后台任务（2026-10-25，桌面任务面板）：聚合列表 / 读日志 / 停止 ——
  // 渲染进程输入不可信：**来源校验在本 handler**（同 app:recovery-state 等既有模式）；参数校验与失败回执
  // 全在 Interface（返回 `{ok:false,...}` 而不是抛）。任务只存在于各会话内存——不缓存、不持久化、不伪造。
  registerHandler("background-tasks:list", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return desktop.listBackgroundTasks(input);
  });
  registerHandler("background-tasks:read", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return desktop.readBackgroundTask(input);
  });
  registerHandler("background-tasks:stop", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return desktop.stopBackgroundTask(input);
  });
  // E 批：任务/运行日志/收口/终止重派（来源校验同后台任务；参数校验/执行在 Interface）。
  registerHandler("tasks:list", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return desktop.listTasks(input);
  });
  // 2026-11-02（全局任务状态）：只读完整视图；不提供 note/version 写桥（写路径只经幕僚工具能力）。
  registerHandler("project-state:get", (event, input) => {
    if (event.sender !== win.webContents) return desktop.getProjectState({ projectRoot: "" });
    return desktop.getProjectState(input);
  });
  registerHandler("roles:activity-log", (event, input) => {
    if (event.sender !== win.webContents) return { ok: false, error: "请求来源无效。" };
    return desktop.readRoleActivityLog(input);
  });
  // B-1：Markdown 链接外开——渲染进程输入经 Interface 校验（仅 http/https）后交系统浏览器。
  registerHandler("app:open-external", (_e, input) => desktop.openExternal(input));
  // K-2：输入区图片——选图（主进程读文件）与粘贴/拖入字节校验（渲染进程不碰文件）；
  // P0-1（2026-10-13 客户批准）：图片已随消息端到端送进模型（session:send 带载荷，Interface 真实字节重校验）。
  registerHandler("app:pick-image", () => desktop.pickImage());
  registerHandler("app:attach-image", (_e, input) => desktop.attachImage(input));
  // （A-5：随「收口」删除——产物收尾现由编排在 su 会话 settle 后**自动**完成；桌面不再有
  //   「完成 bootstrap」的读状态/显式触发两个 IPC；客户确认已改由交互卡承担。）

  // —— 自绘标题栏的窗口控制（客户要求：去掉原生标题栏，自绘一条）——
  // 渲染侧右侧三个按钮经这些通道驱动窗口本体。**只做窗口操作、不含任何治理判定**（与本角色硬约束无关，
  // 不涉及边界/写权）。最大化/还原状态经 `window:maximized-changed` 反向外推，令按钮图标随之切换。
  registerHandler("window:minimize", () => {
    if (!win.isDestroyed()) win.minimize();
  });
  registerHandler("window:toggle-maximize", () => {
    if (win.isDestroyed()) return false;
    // 返回**目标**态（而非查询），避免 `maximize()` 的异步时序导致读到旧值；真实态由下方事件兜底。
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });
  registerHandler("window:close", () => {
    if (!win.isDestroyed()) win.close();
  });
  registerHandler("window:is-maximized", () => (win.isDestroyed() ? false : win.isMaximized()));
  // 最大化/还原 → 推给渲染侧（按钮图标在「还原态」与「最大化态」间切换）。
  win.on("maximize", () => {
    if (!win.isDestroyed()) win.webContents.send("window:maximized-changed", true);
  });
  win.on("unmaximize", () => {
    if (!win.isDestroyed()) win.webContents.send("window:maximized-changed", false);
  });

  // —— 操作者通道 (a)：**I-1 已 arm** ——
  if (startupProject) {
    return desktop.pickProject(() => !win.isDestroyed() && !closingApplication && (launchImport?.active() ?? true), launchImport ? "launch" : undefined).then(selected => {
      if (!selected || win.isDestroyed()) return false;
      pendingPickerPath = selected;
      recoveryProjectRoot = selected;
      if (launchImport) {
        return new Promise<boolean>(resolve => {
          const timer = setTimeout(() => settleLaunchImport?.(false), Math.max(1, launchImport.expires - Date.now()));
          settleLaunchImport = committed => { clearTimeout(timer); settleLaunchImport = undefined; resolve(committed); };
          void loadInterface();
        });
      }
      void loadInterface();
      return true;
    });
  }
  void loadInterface();
  return Promise.resolve(true);
  // 构造与注入已在上方（`shellOperatorChannel` → `createDesktopInterface`）完成：arm 后 (a) 通道经会话构造
  // 路径交给**编排**——项目角色装配三层链 `ShellGate`；全部内置治理角色（`role.builtIn === true`）装配
  // **审批档**（同一份 (c) 实件经 `shellOperatorOnly`）。Pi 适配器据此注册 `run_shell`。
  // fail-closed 三条（关窗/取消/拒绝/超时/抛错 → 不放行）见 `app/desktop/operator-channel.ts`。
}

async function withGrantedProjectWindow(grant: LaunchGrant, active: () => boolean, expires: number,
  useWindow: (win: BrowserWindow) => boolean | Promise<boolean>): Promise<boolean> {
  if (!active()) return false;
  const existing = projectWindows.owner(grant.projectRoot);
  if (existing) return existing.isDestroyed() ? false : useWindow(existing);
  const win = createWindow(false);
  projectWindows.reserve(win, grant.projectRoot);
  let keep = false;
  try {
    const startup = { projectRoot: grant.projectRoot, workspace: { root: grant.projectRoot, identity: grant.identity }, runtime: grant.runtime };
    if (!await registerIpc(win, startup, { active, expires })) return false;
    if (!active() || win.isDestroyed()) return false;
    keep = await useWindow(win);
    return keep;
  } finally {
    if (!keep) {
      projectWindows.release(win);
      if (!win.isDestroyed()) win.destroy();
    }
  }
}

function requestProjectApproval(access: ReturnType<typeof createExternalAiLaunchAccess>, request: ProjectApprovalRequest & { source: "client" | "invitation" }): void {
  if (!mcpIsOnline() || activeProjectApproval) {
    void returnLaunchEndpoint(request, mcpIsOnline() ? "busy" : "unavailable");
    return;
  }
  const controller = new AbortController();
  activeProjectApproval = controller;
  const timeout = setTimeout(() => controller.abort(), Math.max(0, request.expires - Date.now()));
  const current = () => mcpIsOnline() && !controller.signal.aborted && launchRequestCurrent(request);
  const runtime = request.runtime ?? "claude";
  void (async () => {
    let project;
    try { project = externalAiWorkspaceIdentity(request.directory); }
    catch { /* The requested directory may disappear before the dialog opens. */ }
    if (!project || !isProjectApprovalDirectory(project.root)) {
      await returnLaunchEndpoint(request, "invalid-directory");
      return;
    }
    if (!current()) return;
    if (access.projectAlreadyAuthorized(project.identity)) {
      await returnLaunchEndpoint(request, "already-authorized");
      return;
    }
    const approved = await showProjectApproval(mainI18n.getLocale(), project.root, runtime, controller.signal, request.source);
    if (!current() || !approved) {
      await returnLaunchEndpoint(request, current() ? "denied" : "unavailable");
      return;
    }
    const decision = await access.approveProject(request, project, runtime, current, reply => returnLaunchEndpoint(request, reply));
    if (decision !== "approved") await returnLaunchEndpoint(request, decision);
  })().catch(() => returnLaunchEndpoint(request, "unavailable")).finally(() => {
    clearTimeout(timeout);
    if (activeProjectApproval === controller) activeProjectApproval = undefined;
    if (!externalAiTray && !closingApplication && pendingSecondInstances === 0 && BrowserWindow.getAllWindows().length === 0) app.quit();
  });
}

async function handleLaunch(nonce: string, cold = false, epoch = externalAiEpoch): Promise<boolean> {
  const access = externalAiLaunchAccess;
  if (!access || closingApplication) return false;
  // Only a freshly consumed, authenticated cold request can start a tray here.
  // Forwarded requests can use an online service, never change its mode.
  const accept = async (request: LaunchRequest) => {
    if (closingApplication || !launchRequestCurrent(request) || epoch !== externalAiEpoch) return false;
    if (cold) await startTray("external");
    return mcpIsOnline() && epoch === externalAiEpoch && launchRequestCurrent(request);
  };
  const approval = await access.takeProjectApproval(nonce);
  if (approval) {
    if (!await accept(approval)) { await returnLaunchEndpoint(approval, "unavailable"); return false; }
    requestProjectApproval(access, approval);
    return true;
  }
  const clientIntent = await access.takeClient(nonce);
  if (clientIntent) {
    const { request, projects } = clientIntent;
    const unavailable = async () => {
      await returnLaunchEndpoint(request, "unavailable");
      return false;
    };
    if (request.projectId === null) {
      if (!await accept(request)) return unavailable();
      return returnLaunchEndpoint(request, { projects: projects.map(grant => ({
        projectId: launchProjectId(grant.id), name: path.basename(grant.projectRoot) || "Project",
      })) });
    }
    const grant = projects.find(grant => launchProjectId(grant.id) === request.projectId);
    if (grant && await accept(request) && await connectGrantedProject(access, grant, request)) return true;
    return unavailable();
  }
  const intent = access.take(nonce);
  if (!intent) return false;
  if (!await accept(intent.request)) { await returnLaunchEndpoint(intent.request, "unavailable"); return false; }
  return connectGrantedProject(access, intent.grant, intent.request);
}

function connectGrantedProject(access: ReturnType<typeof createExternalAiLaunchAccess>, grant: LaunchGrant, request: LaunchRequest): Promise<boolean> {
  const epoch = externalAiEpoch;
  const active = () => mcpIsOnline() && externalAiEpoch === epoch && launchRequestCurrent(request) && access.authorized(grant);
  return withGrantedProjectWindow(grant, active, request.expires, async win => {
    const endpoint = await launchWindowConnections.get(win)?.(grant);
    if (!endpoint || !active()) return false;
    const connected = await returnLaunchEndpoint(request, endpoint);
    return connected && active();
  }).catch(() => {
    mainDiagnostic.record("external-ai.launch.failed");
    return false;
  });
}

function openWorkbench(action?: TrayAction): void {
  if (closingApplication) return;
  if (startupWindow) { focusProjectWindow(startupWindow); return; }
  const win = workbenchWindow;
  if (win) focusProjectWindow(win, true);
  else {
    if (process.platform === "darwin") void app.dock?.show();
    workbenchWindow = createWindow();
    void registerIpc(workbenchWindow);
    if (process.platform === "darwin") app.focus({ steal: true });
  }
  if (action) trayActions.push(action);
}

function openTrayProject(grant: LaunchGrant): void {
  processLaunch = processLaunch.then(async () => {
    await desktopReady;
    const active = () => !closingApplication && externalAiLaunchAccess?.authorized(grant) === true;
    await withGrantedProjectWindow(grant, active, Date.now() + launchRequestLifetime, win => {
      workbenchBindings.get(win)?.(grant);
      focusProjectWindow(win, true);
      return true;
    });
  }).catch(() => mainDiagnostic.record("external-ai.tray.project.failed"));
}

async function startTray(source: Parameters<typeof startupService>[0]) {
  if (externalAiTray || !supportsLaunchAccess || !externalAiLaunchAccess || closingApplication) return;
  try {
    const profile = fs.realpathSync(app.getPath("userData"));
    const installation = launchInstallation(process.execPath, profile);
    const file = () => externalAiModePath(privateLaunchDirectory(profile), installation);
    const stored = readExternalAiMode(privateLaunchDirectory(profile), installation);
    const initial = startupService(source, stored, true);
    if (initial === "exit") return;
    externalAiMode = initial;
    externalAiTray = createExternalAiTray({
      icon: APP_ICON_PATH, locale: mainI18n.getLocale, mode: () => externalAiMode,
      setMode: async mode => {
        if (closingApplication || changingService || mode === externalAiMode) return;
        externalAiEpoch++;
        externalAiLaunchAccess?.clearDecisions();
        if (mode !== "background") {
          activeProjectApproval?.abort();
          for (const disconnect of disconnectExternalAiConnections) disconnect();
        }
        changingService = writeServiceMode(file, mode);
        try {
          await changingService;
          externalAiMode = mode;
        } finally {
          changingService = undefined;
          if (externalAiMode === "windowed" && !BrowserWindow.getAllWindows().some(win => win.isVisible())) app.quit();
        }
      },
      projects: () => externalAiLaunchAccess?.projects() ?? [],
      status(grant) {
        try { return directDelivery?.inspectWorkbench(grant.projectRoot, grant.identity)?.status ?? "unavailable"; }
        catch { return "unavailable"; }
      },
      openProject: openTrayProject, openWorkbench,
      openSettings: () => { void openSettings().then(opened => {
        if (!opened && !closingApplication) dialog.showErrorBox("ANS Studio", trayLabels[mainI18n.getLocale()].settingsFailed);
      }); },
      copyConfiguration: () => {
        const epoch = externalAiEpoch;
        return externalAiLaunchAccess?.copyClientConfiguration(() => mcpIsOnline() && epoch === externalAiEpoch) ?? Promise.resolve(false);
      },
      quit: () => app.quit(),
      onSaveError: () => mainDiagnostic.record("external-ai.tray.save.failed"),
    });
    if (source === "chosen" && stored === "paused") {
      changingService = writeServiceMode(file, "background");
      try { await changingService; } finally { changingService = undefined; }
    }
    if (process.platform === "darwin" && initial !== "windowed") app.dock?.hide();
  } catch {
    externalAiTray?.destroy();
    externalAiTray = undefined;
    externalAiMode = "windowed";
    mainDiagnostic.record("external-ai.tray.unavailable");
  }
}

const primaryInstance = !supportsLaunchAccess || app.requestSingleInstanceLock(initialLaunchNonce === undefined ? {} : { ansMcpLaunchNonce: initialLaunchNonce });
if (!primaryInstance) app.exit(0);
else if (initialLaunchNonce !== undefined && (!supportsLaunchAccess || initialLaunchNonce === null)) app.exit(1);

let processLaunch = Promise.resolve();
let pendingSecondInstances = 0;
const desktopReady = app.whenReady().then(async () => {
  if (!primaryInstance) return;
  if (process.platform === "darwin") {
    app.dock?.setIcon(APP_ICON_PATH);
  }
  configureDiagnostics({ directory: path.join(app.getPath("userData"), "ans", "diagnostics") });
  mainDiagnostic.record("app.start", { pid: process.pid });
  // 去掉默认菜单栏（那条「文件 / 编辑 / View / …」）——客户要求自绘标题栏、不要原生 chrome。
  // 这条菜单栏就是 Electron 的默认 application menu；置 null 即整条移除（Windows 上各窗口随之无菜单栏）。
  // **快捷键评估**：文本编辑类快捷键（Ctrl+C/V/X/A、撤销）由 Chromium **原生**处理，不经菜单加速键，故不受影响；
  // 被移除的只是默认菜单提供的加速键（Ctrl+R 重载、Ctrl+Shift+I 开发者工具、Ctrl+Q 退出等）。
  // 本应用是极简聊天工具，这些**并非必要**，故**不补回任何加速键**（更不把菜单栏加回来）。
  Menu.setApplicationMenu(null);
  // Resolve once after Electron initialization; package resources are never the settings write target.
  const userDataPath = app.getPath("userData");
  if (app.isPackaged) await fs.promises.mkdir(userDataPath, { recursive: true, mode: 0o700 });
  if (supportsLaunchAccess) try {
    if (safeStorage.isEncryptionAvailable()) {
      externalAiLaunchAccess = createExternalAiLaunchAccess({ profile: fs.realpathSync(userDataPath), executable: process.execPath,
        seal: text => safeStorage.encryptString(text), unseal: bytes => safeStorage.decryptString(bytes), copyText: text => clipboard.writeText(text) });
    }
  } catch { mainDiagnostic.record("external-ai.launch.unavailable"); }
  directDelivery = new DesktopDirectDelivery({ root: path.join(userDataPath, "ans", "direct-delivery"),
    contractScope: identity => externalAiLaunchAccess?.contractScope(identity) });
  // i18n B0（2026-10-23）：建窗前**尽早**读取应用级语言偏好（`<userData>/ans/preferences.json`）。
  // 缺失 ⇒ zh-CN 且**不写文件**；损坏/不可读/非法 locale/未知 version ⇒ zh-CN + 稳定诊断，不阻塞启动。
  const preferencesPath = preferencesFilePath(userDataPath);
  const preferencesRead = await readPreferences(preferencesPath);
  mainI18n.setLocale(preferencesRead.locale);
  startupSettings = await startupPreferences(userDataPath);
  // 2026-10-29 客户缺陷修复：判断开关按持久值初始化（新启动恢复；缺失/非法回退关闭，不阻塞启动）。
  appShellJudge.set({ enabled: preferencesRead.judgeSwitches.approval });
  appDecisionJudge.set({ enabled: preferencesRead.judgeSwitches.decision });
  const preferencesLog = createDiagnosticLogger({ component: "desktop.preferences" });
  preferencesService = createPreferencesService({ filePath: preferencesPath, initialLocale: preferencesRead.locale,
    initialJudgeSwitches: preferencesRead.judgeSwitches, onDiagnostic: diagnostic => preferencesLog.record(diagnostic.code, {
      reasonCode: diagnostic.reasonCode, ...(diagnostic.errorCode !== undefined ? { errorCode: diagnostic.errorCode } : {}),
    }) });
  for (const diagnostic of preferencesRead.diagnostics) {
    mainDiagnostic.record(diagnostic.code, {
      reasonCode: diagnostic.reasonCode,
      ...(diagnostic.errorCode !== undefined ? { errorCode: diagnostic.errorCode } : {}),
    });
  }
  desktopEnvPath = resolveDesktopEnvPath({ isPackaged: app.isPackaged, userDataPath });
  await loadDesktopEnv(desktopEnvPath);
  runtimeProfiles = createRuntimeProfiles(desktopEnvPath, process.env, runtime => {
    for (const target of workbenchBindings.keys()) {
      try {
        if (!target.isDestroyed() && navigationAllowedUrls().includes(target.webContents.getURL()))
          target.webContents.send("runtime-config:changed", runtime);
      } catch { mainDiagnostic.record("runtime-config.notify.failed"); }
    }
  });
  for (const key of Object.keys(process.env)) if (/^ANS_MCP_/i.test(key)) delete process.env[key];
  // Phase 5A（PM §17.3）：smoke-only 入口覆盖——必须位于包内 app/renderer/dist/ 且为 .html。
  if (smokeRequest?.rendererEntryPath !== undefined) {
    try {
      activeProductionRendererEntry = validateSmokeRendererEntry(smokeRequest.rendererEntryPath, app.getAppPath());
    } catch (error) {
      mainDiagnostic.error("app.smoke.entry.invalid", error);
      app.exit(1);
      return;
    }
  }
  if (initialLaunchNonce) {
    // macOS also emits activate during native launch. The menu bar restores a cold-start workbench explicitly.
    if (!await handleLaunch(initialLaunchNonce, true) && !closingApplication && pendingSecondInstances === 0) app.quit();
    return;
  }
  if (supportsLaunchAccess) {
    let mode = startupSettings.get();
    const asking = mode === "ask";
    if (asking) {
      const chooser = chooseStartupMode(mainI18n.getLocale());
      startupWindow = chooser.win;
      const choice = await chooser.result;
      startupWindow = undefined;
      if (!choice || closingApplication) { app.quit(); return; }
      mode = choice.mode;
      if (choice.remember && !await startupSettings.set(mode))
        dialog.showErrorBox("ANS Studio", startupLabels[mainI18n.getLocale()].saveFailed);
    }
    await startTray(mode === "standalone" ? "standalone" : asking ? "chosen" : "remembered");
    if (closingApplication || keepWindowsInTray()) return;
    if (mode === "background") dialog.showErrorBox("ANS Studio", startupLabels[mainI18n.getLocale()].unavailable);
  }
  const firstWindow = workbenchWindow = createWindow();
  // 冒烟证据：在首屏加载前挂监听，记录 error 级控制台与主帧加载失败（只读，不改变窗口行为）。
  if (smokeRequest) observeSmokeWindow(firstWindow);
  void registerIpc(firstWindow);
  if (smokeRequest) {
    const smokeWindow = firstWindow;
    const expectedEntryUrl = pathToFileURL(activeProductionRendererEntry).href;
    smokeWindow.webContents.once("did-finish-load", () => {
      void (async () => {
        let result: Record<string, unknown> = { ok: false, isPackaged: app.isPackaged, arch: process.arch, platform: process.platform, version: app.getVersion(), envPath: desktopEnvPath, expectedEntry: expectedEntryUrl };
        try {
          const observed = await smokeWindow.webContents.executeJavaScript(packagedSmokeScript(desktopEnvPath!, expectedEntryUrl)) as { checks: Record<string, boolean>; missingKeys: Record<string, string[]>; entryUrl?: string };
          const deadline = Date.now() + 5000;
          while (observed.checks.settingsButton && !settingsWindow && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 25));
          await settingsReady;
          const settings = settingsWindow && !settingsWindow.isDestroyed()
            ? await settingsWindow.webContents.executeJavaScript(packagedSettingsScript(expectedEntryUrl))
            : { settingsBridge: false, settingsPage: false, startupMode: false, projectAccessHidden: false };
          const checks = { ...observed.checks, ...settings, settingsEntryDisabled: observed.checks.settingsEntryDisabled && settings.projectAccessHidden, console: smokeConsoleErrors.length === 0, load: smokeLoadFailures.length === 0 };
          result = { ...result, ...observed, checks, consoleErrors: smokeConsoleErrors, loadFailures: smokeLoadFailures, ok: app.isPackaged && Object.values(checks).every(value => value === true) };
        } catch { result = { ...result, error: "Packaged window/preload/IPC verification failed." }; }
        try { await fs.promises.writeFile(smokeRequest.resultPath, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 }); }
        catch { app.exit(1); return; }
        app.exit(result.ok === true ? 0 : 1);
      })();
    });
  }

  app.on("activate", (_event, hasVisibleWindows) => {
    if (!hasVisibleWindows && !activeProjectApproval && !keepWindowsInTray()) openWorkbench();
  });
}).catch((error) => {
  if (initialLaunchNonce !== undefined) {
    mainDiagnostic.record("external-ai.launch.failed");
    app.exit(1);
    return;
  }
  mainDiagnostic.error("app.start.failed", error);
  // 启动早期错误框：使用已读取的持久化 locale；读不到/尚未读取时 mainI18n 保持 zh-CN。
  const startupText = desktopTexts(mainI18n);
  dialog.showErrorBox(startupText.startupErrorTitle, startupText.startupErrorDetail);
  app.quit();
}).finally(() => { startupReady = true; });

if (primaryInstance && supportsLaunchAccess) {
  app.on("second-instance", (_event, argv, _workingDirectory, data: unknown) => {
    const forwarded = data && typeof data === "object" && "ansMcpLaunchNonce" in data ? data.ansMcpLaunchNonce : undefined;
    const nonce = forwarded === undefined ? launchArgument(argv) : typeof forwarded === "string" && launchCredential.test(forwarded) ? forwarded : null;
    if (nonce === null) return;
    if (!nonce && startupWindow) { focusProjectWindow(startupWindow, true); return; }
    const epoch = externalAiEpoch;
    const alreadyStarting = !startupReady && initialLaunchNonce === undefined;
    pendingSecondInstances++;
    processLaunch = processLaunch.then(async () => {
      await desktopReady;
      if (closingApplication) return;
      if (nonce) await handleLaunch(nonce, false, epoch);
      else if (!alreadyStarting) openWorkbench();
    }).catch(() => mainDiagnostic.record("external-ai.launch.failed")).finally(() => {
      pendingSecondInstances--;
      if (pendingSecondInstances === 0 && !activeProjectApproval && !closingApplication && !keepWindowsInTray() && BrowserWindow.getAllWindows().length === 0) app.quit();
    });
  });
}

process.on("uncaughtExceptionMonitor", (error) => mainDiagnostic.error("app.uncaught-exception", error));
process.on("unhandledRejection", (error) => {
  mainDiagnostic.error("app.unhandled-rejection", error);
});
let diagnosticsFlushed = false;
let closingApplication = false;
app.on("before-quit", (event) => {
  if (diagnosticsFlushed) return;
  event.preventDefault();
  if (closingApplication) return;
  closingApplication = true;
  externalAiLaunchAccess?.clearDecisions();
  activeProjectApproval?.abort();
  externalAiTray?.destroy();
  for (const close of closeExternalAiConnections) close();
  mainDiagnostic.record("app.quit");
  void Promise.all([directDelivery?.close().catch(error => mainDiagnostic.error("delivery.shutdown.failed", error)),
    changingService?.catch(() => mainDiagnostic.record("external-ai.tray.save.failed")), startupSettings?.settled(), runtimeProfiles?.settled()])
    .then(() => flushDiagnostics()).then(() => disposeDiagnostics()).finally(() => {
    diagnosticsFlushed = true;
    app.quit();
  });
});

app.on("window-all-closed", () => {
  if (startupReady && pendingSecondInstances === 0 && !activeProjectApproval && !closingApplication && !keepWindowsInTray()) app.quit();
});
