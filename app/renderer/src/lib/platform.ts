/**
 * 桌面桥（window.desktop）的安全访问层。
 *
 * 渲染进程只通过 preload 白名单方法访问窗口能力；窗口按钮在桥或方法缺席时
 * 必须禁用并如实标注，绝不假装可用、绝不抛错。
 *
 * 本阶段只消费自绘标题栏的窗口控制方法（通道名与语义见 app/preload.cjs，
 * 属「桌面窗口」角色的 api-spec）。其余通道按 Phase 3/4 逐步接入。
 */

import { PROJECT_STATE_SCHEMA } from "../../../../src/model/project-state.ts";
import type {
  ProjectStateBlockerKind,
  ProjectStateBlockerSource,
  ProjectStateDocKind,
  ProjectStateEvidenceKind,
  ProjectStateEvidenceStatus,
  ProjectStateFocusSelectedBy,
  ProjectStateNextStepSource,
  ProjectStateRunState,
  ProjectStateTaskRunState,
  ProjectStateView,
} from "../../../../src/model/project-state.ts";
import type { MessageKey, Translator } from "../i18n/index.ts";
import type { RuntimeId } from "../stores/ui-store.ts";

export type { ProjectStateView } from "../../../../src/model/project-state.ts";

export interface DesktopWindowControls {
  minimizeWindow: () => Promise<unknown>;
  toggleMaximize: () => Promise<unknown>;
  closeWindow: () => Promise<unknown>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChanged: (callback: (maximized: boolean) => void) => () => void;
}

export type ExternalAiAccessAction = "status" | "enable" | "disable" | "copy";

export interface ExternalAiAccessState {
  enabled: boolean;
  projectAvailable?: boolean;
  serverEnabled?: boolean;
}

type ExternalAiAccessReply =
  | { ok: true; value: ExternalAiAccessState }
  | { ok: false; code: string; message: string };

export interface ExternalAiLaunchAccessState {
  available: boolean;
  enabled: boolean;
}

type ExternalAiLaunchAccessReply =
  | { ok: true; value: ExternalAiLaunchAccessState }
  | { ok: false; code: string };

/** 「替我审批」shell 开关状态载荷（`shell:judge-get` / `shell:judge-state`；2026-10-31 加法 `paused`）。 */
export interface ShellJudgeState {
  version: 1;
  ok?: boolean;
  enabled?: boolean;
  available?: boolean;
  /**
   * 「本次运行暂停自动审批」（2026-10-31 判拒升级方案 §4.6/§7.2）：shell-only、应用运行期、
   * 不写偏好、不影响治理 approval 组。旧主进程缺省该字段 ⇒ 渲染侧视为能力/状态未报告，不假造。
   */
  paused?: boolean;
  error?: string;
}

/** 暂停/恢复回执（`shell:judge-pause`）；`ok:false` 时 `paused` 仍为当前真实状态。 */
export interface ShellJudgePauseReply {
  version: 1;
  ok: boolean;
  paused: boolean;
  error?: string;
}

/** 升级卡三选一动作（C1 冻结；渲染侧不能增删或伪造）。 */
export type ShellEscalationAction = "allow-once" | "allow-session" | "deny";

/**
 * 渲→主 `session:operator-response` 的决定载荷（D3 冻结形状；2026-11-05 U2/D4 加法）。
 * - confirm：`confirmed:false`（拒绝）**不要求/不带** `acknowledged`；正向确认在请求声明
 *   `acknowledgments[].required` 时必须携带**恰覆盖** required id 的字符串数组（缺失/多余/非数组
 *   由主进程拒收，pending 保留）。未声明 required ⇒ 旧 payload 零变化。
 * - choice：`acknowledged` 沿用 C1/F1 语义（required 恰覆盖）；`cancelled:true` 不带。
 * - reply：应用允许回复的卡提交正文，不携带快捷选项。
 * 渲染进程输入不可信：主进程按请求快照校验后才结算。
 */
export type OperatorDecisionPayload =
  | {
      kind: "confirm";
      confirmed: boolean;
      acknowledged?: string[];
    }
  | {
      kind: "choice";
      selected?: string[];
      cancelled?: boolean;
      acknowledged?: string[];
    }
  | {
      kind: "reply";
      text: string;
    };

export interface DirectDeliveryApproval {
  id: string;
  kind: "contract" | "delivery" | "issue" | "change";
  delegation?: {
    reason: "manual" | "not-allowed" | "invalid-format" | "model-error" | "write-failed";
    retryable?: boolean;
    field?: "json" | "shape" | "id" | "detail" | "handoff" | "handoff.reason" | "handoff.evidence" | "handoff.authority";
    handoff?: { reason: string; evidence: string; authority: string };
  };
  jobId?: string;
  summary: string;
  details?: string;
  options: readonly { id: string; label: string; requiresDetail?: boolean }[];
}

export interface DirectDeliveryChangeMessage {
  id: string;
  kind: "input" | "answer" | "clarification" | "proposal" | "notice";
  text: string;
  inputId?: string;
  approvalId?: string;
}

export type DirectDeliveryDecisionActor = "customer" | "delegated" | "mcp";

export interface DirectDeliveryActivity {
  id: string;
  kind: "planning-started" | "planning-completed" | "worker-assigned" | "worker-reported"
    | "verification-started" | "verification-passed" | "verification-attention"
    | "contract-approval" | "delivery-approval" | "issue" | `decision-${DirectDeliveryDecisionActor}`
    | "delivered" | "closed";
  role?: string;
}

export type ReviewMode = "execution" | "independent";
export type ReviewJudge = "convener" | "verifier";
export interface ReviewRisk {
  payment: boolean;
  access: boolean;
  migration: boolean;
  requested: boolean;
  basis: string;
}

export interface DirectDeliveryPlanningView {
  jobId?: string;
  status: "queued" | "drafting" | "correcting" | "awaiting-approval" | "complete" | "attention";
  correctionCount: number;
  issue?: { kind: "format" | "interrupted" | "failed"; fields?: readonly string[] };
  contract?: {
    digest: string;
    objectives: readonly string[];
    workItems: readonly { id: string; roleId: string; dependsOn: readonly string[] }[];
    acceptance: readonly { id: string; behavior: string }[];
    reviewTeams?: readonly { id: string; duty: string; criterionIds: readonly string[] }[];
    reviewRisk?: ReviewRisk;
    reviewMode?: ReviewMode;
  };
}

interface DirectDeliveryVerificationView {
  judge?: ReviewJudge;
  candidate: string;
  summary: string;
  rows: readonly { id: string; behavior: string; status: "pass" | "defect" | "missing"; detail: string; acceptedMissing?: true }[];
}

export interface DirectDeliveryView {
  id: string;
  flowVersion?: "two-roles";
  joint?: boolean;
  review?: {
    mode: ReviewMode;
    risk: ReviewRisk;
    judge: ReviewJudge;
    judged: number;
    total: number;
    active: boolean;
    blocked?: string;
  };
  // Mirror the IPC projection only. The host model transitively depends on Node.
  modelFailure?: {
    version: 1;
    runtime: RuntimeId | "demo";
    role: "chief" | "convener" | "worker" | "verifier";
    stage: "planning" | "assignment" | "worker" | "verification" | "delegation";
    category: "offline" | "connection" | "first-byte" | "idle" | "rate-limit" | "busy"
      | "auth" | "configuration" | "quota" | "permanent" | "unknown";
    status?: number;
    attempts: number;
    replaySafe: boolean;
    at: number;
    stopReason: "retrying" | "recovered" | "unsafe" | "permanent" | "unknown" | "deadline"
      | "cancelled" | "authorization" | "storage";
    next: "waiting" | "recovered" | "decision" | "manual" | "storage" | "inspect";
    callId: string;
  };
  requirement: string;
  inputs?: readonly { id: string; text: string }[];
  runtime: RuntimeId;
  summary?: string;
  canStart?: boolean;
  activeWorkers?: readonly { id: string; role: string }[];
  rolesActivity?: { planning: boolean; execution?: boolean; verification: boolean };
  activity?: readonly DirectDeliveryActivity[];
  planning?: DirectDeliveryPlanningView;
  chatInitialPlanning?: DirectDeliveryPlanningView | null;
  changeMessages?: readonly DirectDeliveryChangeMessage[];
  change?: {
    id: string;
    status: "reviewing" | "clarifying" | "awaiting-approval" | "applying";
    summary?: string;
    affectedItemIds?: readonly string[];
    retainedItemIds?: readonly string[];
    publicationHeld?: boolean;
    reviewRisk?: ReviewRisk;
    reviewMode?: ReviewMode;
  };
  jobs: readonly {
    id: string;
    kind?: "planning" | "baseline" | "assignment" | "worker" | "integration" | "verification" | "delivery";
    role: string;
    title: string;
    status: "queued" | "active" | "done" | "attention";
    detail?: string;
    result?: string;
    revisionInputId?: string | null;
    paths?: readonly string[];
    retryable?: boolean;
  }[];
  verification?: DirectDeliveryVerificationView;
  chatVerification?: readonly (DirectDeliveryVerificationView & { revisionInputId?: string | null })[];
  approval?: DirectDeliveryApproval;
  lastDecision?: { id: string; actor: DirectDeliveryDecisionActor; label: string; detail?: string };
  receipt?: { digest: string; summary: string; files?: readonly string[] };
  receiptRevisionInputId?: string | null;
}

export type DirectDeliveryResult = { ok: true; value: DirectDeliveryView | null }
  | { ok: false; code: string; message: string };
export type DirectDeliveryHistoryResult = { ok: true; value: {
  deliveries: readonly DirectDeliveryView[]; nextCursor?: number;
} } | { ok: false; code: string; message: string };

export interface McpWorkbenchToken {
  projectId: string;
  viewGeneration: number;
}

interface McpWorkbenchScope {
  mcpWorkbench?: McpWorkbenchToken;
}

export type McpWorkbenchProjectStatus = "idle" | "planning" | "execution" | "verification" | "attention" | "delivered";

export interface McpWorkbenchProject {
  projectId: string;
  name: string;
  status: McpWorkbenchProjectStatus;
  runtime: RuntimeId;
}

export interface McpWorkbenchSelection extends McpWorkbenchToken {
  runtime: RuntimeId;
  snapshot?: {
    projectRoot: string;
    runtime: RuntimeId;
    listing: unknown;
    delivery: DirectDeliveryView | null;
  };
}

export interface McpWorkbenchView {
  projects: readonly McpWorkbenchProject[];
  selection: McpWorkbenchSelection | null;
}

export type StartupMode = "ask" | "standalone" | "background";

export function hasStartupPreferences(): boolean {
  const bridge = getDesktopBridge();
  return typeof bridge?.getStartupMode === "function" && typeof bridge.setStartupMode === "function";
}

/** preload 暴露面的本阶段子集；方法逐个探测，不假定整体存在。 */
export interface DesktopBridge {
  isSettingsWindow?: boolean;
  openSettings?: (runtime?: RuntimeId) => Promise<boolean>;
  onSettingsRuntime?: (callback: (runtime: RuntimeId) => void) => () => void;
  onRuntimeConfigChanged?: (callback: (runtime: RuntimeId) => void) => () => void;
  getStartupMode?: () => Promise<StartupMode>;
  setStartupMode?: (mode: StartupMode) => Promise<boolean>;
  onTrayAction?: (callback: (action: "settings" | "import") => void) => () => void;
  minimizeWindow?: DesktopWindowControls["minimizeWindow"];
  toggleMaximize?: DesktopWindowControls["toggleMaximize"];
  closeWindow?: DesktopWindowControls["closeWindow"];
  isMaximized?: DesktopWindowControls["isMaximized"];
  onMaximizedChanged?: DesktopWindowControls["onMaximizedChanged"];

  // —— Phase 3A 聊天流消费的受限通道（定义/实现属桌面窗口；这里只按名消费）——
  pickProject?: () => Promise<string | null>;
  pickProjectInNewWindow?: (runtime: RuntimeId) => Promise<boolean>;
  listProject?: (projectRoot: string, options?: { refresh: true }) => Promise<unknown>;
  mcpWorkbenchRead?: () => Promise<McpWorkbenchView>;
  mcpWorkbenchSelect?: (projectId: string | null) => Promise<McpWorkbenchView>;
  mcpWorkbenchReady?: (selection: McpWorkbenchToken | null) => Promise<boolean>;
  onMcpWorkbenchChanged?: (callback: (view: McpWorkbenchView) => void) => () => void;
  /**
   * 2026-10-31（run-change 触发）：显式 run-change 入口——主进程呈现三模式卡并回
   * `{ok, status, runId, flowId, mode?}` 或 `{ok:false,error}`；旧主进程缺省 ⇒ 按钮禁用并给原因。
   */
  requestRunChange?: (input: { projectRoot: string; flowId?: string; reason?: string }) => Promise<unknown>;
  openSession?: (input: unknown) => Promise<unknown>;
  sendSession?: (...args: unknown[]) => Promise<unknown>;
  stopSession?: (...args: unknown[]) => Promise<unknown>;
  abortSession?: (...args: unknown[]) => Promise<unknown>;
  getSessionHistory?: (input: unknown) => Promise<unknown>;
  listLiveSessionViews?: () => Promise<unknown>;
  // —— 会话级后台任务（2026-10-25；定义/实现属桌面窗口，此处只按名消费）——
  listBackgroundTasks?: (
    projectRoot: string,
    runtime: string,
  ) => Promise<unknown>;
  readBackgroundTask?: (input: unknown) => Promise<unknown>;
  stopBackgroundTask?: (input: unknown) => Promise<unknown>;
  // —— E 批：任务/运行日志/收口/终止重派（定义/实现属桌面窗口；此处只按名消费）——
  listTasks?: (input: { projectRoot: string }) => Promise<unknown>;
  directDeliveryStart?: (input: McpWorkbenchScope & { projectRoot: string; requestId: string; requirement: string;
    runtime: RuntimeId; images?: readonly { type: "image"; data: string; mimeType: string }[] }) => Promise<DirectDeliveryResult>;
  directDeliveryRead?: (input: McpWorkbenchScope & { projectRoot: string }) => Promise<DirectDeliveryResult>;
  directDeliveryHistory?: (input: McpWorkbenchScope & { projectRoot: string; runtime: RuntimeId; beforeId?: number }) => Promise<DirectDeliveryHistoryResult>;
  directDeliveryRetry?: (input: McpWorkbenchScope & { projectRoot: string; jobId: string }) => Promise<DirectDeliveryResult>;
  directDeliveryDecide?: (input: McpWorkbenchScope & { projectRoot: string; deliveryId: string; approvalId: string;
    option: string; detail?: string }) => Promise<DirectDeliveryResult>;
  restoreTasks?: (input: { projectRoot: string }) => Promise<unknown>;
  readRoleActivityLog?: (input: { projectRoot: string; roleId: string; since?: string; limit?: number }) => Promise<unknown>;
  terminateRoleRun?: (input: unknown) => Promise<unknown>;
  redispatchTask?: (input: unknown) => Promise<unknown>;
  closeTask?: (input: unknown) => Promise<unknown>;

  // —— 流程状态只读（2026-10-25；定义/实现属桌面窗口，此处只按名消费）——
  getFlowStatus?: (projectRoot: string) => Promise<unknown>;
  /**
   * 全局任务状态只读（2026-11-02，project-state/v1）：preload `getProjectState({projectRoot})`
   * → IPC `project-state:get` → 始终返回 `ProjectStateView`（非法/空 root 返回空视图 + errors，不抛）。
   * 面板只消费此入口；不在渲染层扫描文件或重新派生。
   */
  getProjectState?: (input: { projectRoot: string }) => Promise<unknown>;
  onSessionEvent?: (callback: (payload: unknown) => void) => () => void;
  onRoleState?: (callback: (payload: unknown) => void) => () => void;
  requestRoleStates?: () => Promise<{ ok: boolean }>;
  // —— P2（2026-10-30）：网络状态（定义/实现属桌面窗口；这里只按名消费）——
  getNetworkState?: () => Promise<unknown>;
  reportNetworkHint?: (online: boolean) => Promise<unknown>;
  onNetworkState?: (callback: (payload: unknown) => void) => () => void;
  onSessionHistory?: (callback: (payload: unknown) => void) => () => void;
  onProjectChanged?: (callback: () => void) => () => void;
  onExternalAiProjectChanged?: (callback: (snapshot: unknown) => void) => () => void;
  onOperatorRequest?: (callback: (payload: unknown) => void) => () => void;
  onOperatorExpired?: (callback: (payload: unknown) => void) => () => void;
  onOperatorQueued?: (callback: (payload: unknown) => void) => () => void;
  /**
   * 回传客户决定（`session:operator-response`）。载荷形状见 `OperatorDecisionPayload`
   * （D3 冻结；2026-11-05 U2/D4 为 confirm 变体加法 `acknowledged?: string[]`）。
   */
  operatorRespond?: (input: unknown) => Promise<unknown>;
  pickImage?: () => Promise<unknown>;
  attachImage?: (input: unknown) => Promise<unknown>;
  withdrawQueued?: (target: unknown, id: string) => Promise<unknown>;
  getRecoveryState?: () => Promise<unknown>;
  recoveryReady?: () => Promise<unknown>;

  // —— Phase 4A 引擎设置 / 文档只读（定义/实现属桌面窗口；这里只按名消费）——
  getRuntimeConfig?: (runtime: string) => Promise<unknown>;
  externalAiAccess?: (input: {
    action: ExternalAiAccessAction;
    projectRoot?: string;
    runtime?: RuntimeId;
  }) => Promise<ExternalAiAccessReply>;
  externalAiLaunchAccess?: (input: {
    action: ExternalAiAccessAction;
    projectRoot?: string;
    runtime?: RuntimeId;
  }) => Promise<ExternalAiLaunchAccessReply>;
  saveRuntimeConfig?: (input: unknown) => Promise<unknown>;
  /** 旧 Pi 面板兼容桥（只在 getRuntimeConfig 缺席时回退）。 */
  getPiConfig?: () => Promise<unknown>;
  savePiConfig?: (updates: unknown) => Promise<unknown>;
  readProjectDocument?: (input: unknown) => Promise<unknown>;
  openExternal?: (url: string) => Promise<unknown>;
  /** 渲染侧诊断事件（白名单 event/fields 由桌面窗口 diagnostics 校验；只读消费）。 */
  reportDiagnostic?: (input: unknown) => Promise<unknown>;

  // —— Phase 3B 确认卡与双开关（定义/实现属桌面窗口；这里只按名消费）——
  onShellConfirm?: (callback: (payload: unknown) => void) => () => void;
  shellConfirmRespond?: (input: unknown) => Promise<unknown>;
  /**
   * 升级卡回包（`{kind:"escalation", id, action}`；2026-10-31 判拒升级方案 §7.2）。
   * 旧主进程/preload 缺省该方法 ⇒ 升级能力禁用并给出说明，绝不假造回执。
   */
  shellEscalationRespond?: (input: {
    kind?: "escalation";
    id: string;
    action: ShellEscalationAction | string;
  }) => Promise<unknown>;
  onRecoveryConfirm?: (callback: (payload: unknown) => void) => () => void;
  recoveryConfirmRespond?: (input: unknown) => Promise<unknown>;
  getShellJudgeState?: () => Promise<ShellJudgeState>;
  setShellJudgeEnabled?: (enabled: boolean) => Promise<unknown>;
  /**
   * 「本次运行暂停自动审批」（`{paused:boolean}` → `{version:1, ok, paused, error?}`）。
   * 旧主进程/preload 缺省该方法 ⇒ 能力禁用并给出说明（不显示假暂停态）。
   */
  setShellJudgePaused?: (paused: boolean) => Promise<unknown>;
  onShellJudgeState?: (callback: (payload: ShellJudgeState) => void) => () => void;
  onShellJudgeResult?: (callback: (payload: unknown) => void) => () => void;
  getDecisionJudgeState?: () => Promise<unknown>;
  setDecisionJudgeEnabled?: (enabled: boolean) => Promise<unknown>;
  onDecisionJudgeState?: (callback: (payload: unknown) => void) => () => void;
  onOperatorJudgeResult?: (callback: (payload: unknown) => void) => () => void;

  // —— Phase 4B 治理记录 / 报告持久化 / 交付回执（定义/实现属桌面窗口；只按名消费）——
  previewGovernanceRecord?: (projectRoot: string, options?: unknown) => Promise<unknown>;
  establishGovernanceRecord?: (projectRoot: string, options?: unknown) => Promise<unknown>;
  previewGovernanceReacceptance?: (projectRoot: string) => Promise<unknown>;
  reacceptGovernancePins?: (projectRoot: string, previewDigest: string) => Promise<unknown>;
  previewGovernanceMigration?: (projectRoot: string) => Promise<unknown>;
  migrateGovernanceModel?: (projectRoot: string, previewDigest: string) => Promise<unknown>;
  onGovernanceNextStep?: (callback: (payload: unknown) => void) => () => void;
  getSessionPersistence?: (input: unknown) => Promise<unknown>;
  getReportSaveState?: (input: unknown) => Promise<unknown>;
  retryReportSave?: (input: unknown) => Promise<unknown>;
  getDeliveryReceipt?: (input: unknown) => Promise<unknown>;
  retryDeliveryHistorySave?: (input: unknown) => Promise<unknown>;
  onReportPersistenceUpdated?: (callback: (payload: unknown) => void) => () => void;
  onDeliveryHistoryUpdated?: (callback: (payload: unknown) => void) => () => void;

  // —— 2026-11-04 trunk-amendment-model D1：版本变更/冻结/stable/重构/trunk（只读 + 受控确认）——
  // 按 D1 冻结 IPC 表声明（app/preload.cjs）；**无** `version-change:submit` / `refactor:request` /
  // `stable-write:request` 渲→主通道（F10/F17：提交只经发起角色能力工具；客户批准/拒绝只经
  // `operatorRespond`）。渲染侧逐方法探测，缺失即禁用并给原因。
  listVersionChanges?: (input: { projectRoot: string }) => Promise<unknown>;
  /** 对 submitted VCA 重发批准卡（幂等；无客户卡通道 ⇒ pending，不伪造批准）。 */
  presentVersionChange?: (input: {
    projectRoot: string;
    applicationId: string;
  }) => Promise<unknown>;
  /** stable 确认/续接记录（无 drift 字段；只读）。 */
  listStableWrites?: (input: { projectRoot: string; limit?: number }) => Promise<unknown>;
  /** 重构审计（客户只读；提交只经 convener 能力工具）。 */
  listRefactorRequests?: (input: { projectRoot: string }) => Promise<unknown>;
  /** 冻结清单只读 + 派生缓存健康（权威在应用；渲染不重建/不解冻）。 */
  listDocFreezes?: (input: { projectRoot: string; limit?: number }) => Promise<unknown>;
  /** 当前 trunk manifest 摘要（历史未由 S2 暴露，不虚构）。 */
  listTrunks?: (input: { projectRoot: string }) => Promise<unknown>;
  /** 主干升级预览（**仅 emergency / recovery**；常规内容变更由主进程拒绝）。 */
  requestTrunkUpgrade?: (input: {
    projectRoot: string;
    reason: "emergency" | "recovery";
    scope?: string[];
  }) => Promise<unknown>;
  /** 主干升级**客户 UI 二次确认**：同一 previewId、一次性/过期拒绝；非 VCA/stable 批准捷径。 */
  confirmTrunkUpgrade?: (input: {
    projectRoot: string;
    previewId: string;
    acknowledged: boolean;
  }) => Promise<unknown>;
  /** 重新冻结（S2 无 API ⇒ 结构化不可用；U1 不虚构动作）。 */
  requestTrunkRefreeze?: (input: { projectRoot: string }) => Promise<unknown>;
  /** 放弃进行中的主干升级（S2 无 API ⇒ 结构化不可用；U1 不虚构清理）。 */
  abandonTrunkUpgrade?: (input: { projectRoot: string }) => Promise<unknown>;
  /** 客户确认的受控恢复（reason 必填；`acknowledged:true` 才执行）。 */
  requestTrunkRecover?: (input: {
    projectRoot: string;
    reason: string;
    acknowledged: boolean;
  }) => Promise<unknown>;
  /**
   * 订阅 `trunk:state`（主→渲；**单一状态源**，不设 `version-change:state` 等第二源）：
   * preload 注册时同步回放缓存最后一条；返回取消订阅函数。
   */
  onTrunkState?: (callback: (payload: unknown) => void) => () => void;

  // —— i18n 应用级语言偏好（定义/实现属桌面窗口；这里只按名消费）——
  // 权威文件为 <userData>/ans/preferences.json；本地镜像仅用于首屏快速读取。
  getPreferences?: () => Promise<{
    version: 1;
    locale: "zh-CN" | "en-US";
    supported: string[];
  }>;
  setLocale?: (locale: string) => Promise<{
    ok: boolean;
    locale: "zh-CN" | "en-US";
    error?: string;
  }>;
  onLocaleChanged?: (
    callback: (payload: { locale: "zh-CN" | "en-US" }) => void,
  ) => () => void;
}

declare global {
  interface Window {
    desktop?: DesktopBridge;
  }
}

export type WindowControlName = keyof DesktopWindowControls;

export interface WindowControlAvailability {
  bridge: boolean;
  minimize: boolean;
  maximize: boolean;
  close: boolean;
  isMaximized: boolean;
}

/** 读取桥对象；不存在或形状不对都返回 null（不抛错）。 */
export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = window.desktop;
  if (!bridge || typeof bridge !== "object") return null;
  return bridge;
}

function hasMethod<K extends WindowControlName>(
  bridge: DesktopBridge | null,
  name: K,
): bridge is DesktopBridge & Required<Pick<DesktopBridge, K>> {
  return !!bridge && typeof bridge[name] === "function";
}

/** 逐个方法的可用性（标题栏按钮据此禁用/标注）。 */
export function getWindowControlAvailability(): WindowControlAvailability {
  const bridge = getDesktopBridge();
  return {
    bridge: bridge !== null,
    minimize: hasMethod(bridge, "minimizeWindow"),
    maximize: hasMethod(bridge, "toggleMaximize"),
    close: hasMethod(bridge, "closeWindow"),
    isMaximized: hasMethod(bridge, "isMaximized"),
  };
}

/** 安全调用窗口方法：失败静默（按钮状态由可用性决定，不制造假成功）。 */
export function callWindowControl(
  name: "minimizeWindow" | "toggleMaximize" | "closeWindow",
): void {
  const bridge = getDesktopBridge();
  if (!hasMethod(bridge, name)) return;
  try {
    const result = bridge[name]();
    if (result && typeof (result as Promise<unknown>).catch === "function") {
      (result as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    /* 桥异常不影响渲染；窗口状态以主进程为准。 */
  }
}

/** 读取最大化状态；不可用时返回 false（不猜测）。 */
export async function queryMaximized(): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!hasMethod(bridge, "isMaximized")) return false;
  try {
    return (await bridge.isMaximized()) === true;
  } catch {
    return false;
  }
}

/** 订阅最大化状态；不可用时返回空退订函数。 */
export function subscribeMaximized(
  callback: (maximized: boolean) => void,
): () => void {
  const bridge = getDesktopBridge();
  if (!hasMethod(bridge, "onMaximizedChanged")) return () => undefined;
  try {
    const off = bridge.onMaximizedChanged(callback);
    return typeof off === "function" ? off : () => undefined;
  } catch {
    return () => undefined;
  }
}

// —————————————— 全局任务状态：纯解析/视图（project-state/v1，A4） ——————————————
// 这些函数只读入参，不访问 window/document/fs，不聚合、不重算、不排序；渲染层不实现
// 第二套 `taskStatusOf`。桥访问只发生在 getDesktopBridge()/panel 的调用点（函数内）。

export interface ProjectStateBadgeView {
  key: "unclosed" | "blocked" | "failed" | "pendingRequests";
  text: string;
}

export interface ProjectStateSummaryView {
  focusLine: string;
  selectedBy: ProjectStateFocusSelectedBy;
  stale: boolean;
  pinned: boolean;
  readOnlyLabel: string;
  badges: ProjectStateBadgeView[];
}

export interface ProjectStateRunRow {
  runId: string;
  label: string;
  active: boolean;
}

export interface ProjectStateFlowRow {
  flowId: string;
  runsText: string;
  superseded: boolean;
  runs: ProjectStateRunRow[];
}

export interface ProjectStateRow {
  id: string;
  primary: string;
  secondary?: string;
}

export interface ProjectStateDetailsView {
  flows: ProjectStateFlowRow[];
  tasks: ProjectStateRow[];
  blockers: ProjectStateRow[];
  versions: ProjectStateRow[];
  evidence: ProjectStateRow[];
  nextStep: { text: string; source: string } | null;
  errors: string[];
  truncated: boolean;
}

const RUN_STATE_KEYS: Record<ProjectStateRunState, MessageKey> = {
  draft: "ui.run.state.draft",
  pinned: "ui.run.state.pinned",
  closed: "ui.run.state.closed",
  cancelled: "ui.run.state.cancelled",
};

const FOCUS_RUN_STATE_KEYS: Record<ProjectStateTaskRunState, MessageKey> = {
  draft: "ui.run.state.draft",
  pinned: "ui.run.state.pinned",
  legacy: "ui.run.state.legacy",
};

const BLOCKER_KIND_KEYS: Record<ProjectStateBlockerKind, MessageKey> = {
  "task-blocked": "ui.projectState.blocker.kind.taskBlocked",
  "task-failed": "ui.projectState.blocker.kind.taskFailed",
  "request-pending": "ui.projectState.blocker.kind.requestPending",
  "rework-pending": "ui.projectState.blocker.kind.acceptanceRework",
  "redispatch-exhausted": "ui.projectState.blocker.kind.redispatchExhausted",
  "version-drift": "ui.projectState.blocker.kind.versionDrift",
  "reference-invalid": "ui.projectState.blocker.kind.referenceInvalid",
  "run-ambiguous": "ui.projectState.blocker.kind.runAmbiguous",
  "focus-stale": "ui.projectState.blocker.kind.focusStale",
  "chief-note": "ui.projectState.blocker.kind.chiefNote",
};

const BLOCKER_SOURCE_KEYS: Record<ProjectStateBlockerSource, MessageKey> = {
  app: "ui.projectState.blocker.source.app",
  chief: "ui.projectState.blocker.source.chief",
};

const DOC_KIND_KEYS: Record<ProjectStateDocKind, MessageKey> = {
  intent: "ui.projectState.version.docKind.intent",
  proposal: "ui.projectState.version.docKind.proposal",
  modules: "ui.projectState.version.docKind.modules",
  roster: "ui.projectState.version.docKind.roster",
  topology: "ui.projectState.version.docKind.topology",
  architecture: "ui.projectState.version.docKind.architecture",
  assets: "ui.projectState.version.docKind.assets",
};

const EVIDENCE_KIND_KEYS: Record<ProjectStateEvidenceKind, MessageKey> = {
  "acceptance-card": "ui.projectState.evidence.kind.acceptanceCard",
  "verifier-report": "ui.projectState.evidence.kind.verifierReport",
  "task-evidence": "ui.projectState.evidence.kind.taskEvidence",
};

const EVIDENCE_STATUS_KEYS: Record<ProjectStateEvidenceStatus, MessageKey> = {
  present: "ui.projectState.evidence.status.present",
  missing: "ui.projectState.evidence.status.missing",
};

const NEXT_STEP_SOURCE_KEYS: Record<ProjectStateNextStepSource, MessageKey> = {
  chief: "ui.projectState.nextStep.source.chief",
  derived: "ui.projectState.nextStep.source.derived",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function labelOf<K extends string>(
  map: Record<K, MessageKey>,
  value: K,
  t: Translator,
): string {
  const key: MessageKey | undefined = map[value];
  return t(key ?? "shared.common.unknown");
}

/**
 * 仅校验 `project-state/v1` 的 schema 与顶层形状；非法返回 null（不补默认值、不算计数）。
 * 元素内部字段由 A1/A2 的 builder 保证；渲染层不做二次派生。
 */
export function asProjectStateView(value: unknown): ProjectStateView | null {
  if (!isRecord(value)) return null;
  if (value.schema !== PROJECT_STATE_SCHEMA) return null;
  if (typeof value.generatedAt !== "string" || typeof value.projectRoot !== "string") return null;
  if (typeof value.truncated !== "boolean") return null;
  const focus = value.focus;
  if (!isRecord(focus)) return null;
  const selectedBy = focus.selectedBy;
  if (
    selectedBy !== "chief" &&
    selectedBy !== "application" &&
    selectedBy !== "derived" &&
    selectedBy !== "none"
  ) {
    return null;
  }
  const counts = value.counts;
  if (!isRecord(counts)) return null;
  for (const key of [
    "unclosed",
    "supersededUnclosed",
    "activeUnclosed",
    "blocked",
    "failed",
    "pendingRequests",
    "flows",
    "tasks",
  ] as const) {
    if (!isFiniteNumber(counts[key])) return null;
  }
  for (const key of ["flows", "tasks", "blockers", "versions", "evidence", "notes", "errors"] as const) {
    if (!Array.isArray(value[key])) return null;
  }
  return value as unknown as ProjectStateView;
}

function focusLineOf(focus: ProjectStateView["focus"], t: Translator): string {
  if (focus.selectedBy === "none" || !focus.flowId) {
    return t("ui.projectState.focus.none");
  }
  const runStateKey: MessageKey | undefined = focus.runState
    ? FOCUS_RUN_STATE_KEYS[focus.runState]
    : undefined;
  const parts: string[] = [
    t("ui.projectState.focus.label"),
    `${focus.flowId} / ${focus.runId ?? t("shared.common.none")} / ${t(runStateKey ?? "shared.common.unknown")}`,
    focus.stage ?? t("ui.projectState.focus.stageUndefined"),
    t("ui.projectState.focus.updatedAt", {
      time: focus.updatedAt ?? t("shared.common.unknown"),
    }),
  ];
  if (focus.selectedBy === "derived") parts.push(t("ui.projectState.focus.derived"));
  if (focus.selectedBy === "application") parts.push(t("ui.projectState.focus.application"));
  if (focus.stale === true) parts.push(t("ui.projectState.focus.stale"));
  return parts.join(" · ");
}

/** 顶部常显区：focus 一行 + 徽标。计数只读 `state.counts.*`，不本地派生。 */
export function projectStateSummaryView(
  state: ProjectStateView,
  t: Translator,
): ProjectStateSummaryView {
  return {
    focusLine: focusLineOf(state.focus, t),
    selectedBy: state.focus.selectedBy,
    stale: state.focus.stale === true,
    pinned: state.focus.runState === "pinned",
    readOnlyLabel: t("ui.projectState.readOnly"),
    badges: [
      {
        key: "unclosed",
        text: t("ui.taskCenter.unclosed", { count: state.counts.unclosed }),
      },
      {
        key: "blocked",
        text: t("ui.projectState.badge.blocked", { count: state.counts.blocked }),
      },
      {
        key: "failed",
        text: t("ui.projectState.badge.failed", { count: state.counts.failed }),
      },
      {
        key: "pendingRequests",
        text: t("ui.projectState.badge.pendingRequests", {
          count: state.counts.pendingRequests,
        }),
      },
    ],
  };
}

/** 展开区：按 payload 顺序映射为已翻译行；只做格式化，不做过滤/聚合/排序。 */
export function projectStateDetailsView(
  state: ProjectStateView,
  t: Translator,
): ProjectStateDetailsView {
  const flows: ProjectStateFlowRow[] = state.flows.map((flow) => {
    const runs: ProjectStateRunRow[] = flow.runs.map((run) => ({
      runId: run.runId,
      label: labelOf(RUN_STATE_KEYS, run.state, t),
      active: run.active === true,
    }));
    const parts = [t("ui.projectState.flow.runs", { count: runs.length })];
    if (flow.supersededBy) {
      parts.push(`${t("ui.projectState.flow.superseded")} ${flow.supersededBy}`);
    }
    return {
      flowId: flow.flowId,
      runsText: parts.join(" · "),
      superseded: Boolean(flow.supersededBy),
      runs,
    };
  });

  const tasks: ProjectStateRow[] = state.flows.map((flow) => ({
    id: flow.flowId,
    primary: flow.flowId,
    secondary: t("ui.projectState.flow.taskCounts", {
      unclosed: flow.taskCounts.unclosed,
      blocked: flow.taskCounts.blocked,
      failed: flow.taskCounts.failed,
    }),
  }));

  const blockers: ProjectStateRow[] = state.blockers.map((blocker) => ({
    id: blocker.id,
    primary: labelOf(BLOCKER_KIND_KEYS, blocker.kind, t),
    secondary: [blocker.summary, labelOf(BLOCKER_SOURCE_KEYS, blocker.source, t)]
      .filter((part) => part.length > 0)
      .join(" · "),
  }));

  const versions: ProjectStateRow[] = state.versions.map((version) => {
    const latest = version.latest
      ? t("ui.projectState.version.latest", { version: version.latest.version })
      : t("ui.projectState.version.missing");
    const pinned = version.pinned
      ? t("ui.projectState.version.pinned", {
          version: version.pinned.version ?? t("shared.common.unknown"),
        })
      : t("shared.common.none");
    const parts = [latest, pinned];
    if (version.newerThanPinned) parts.push(t("ui.projectState.version.newerThanPinned"));
    if (version.referenceIssue) parts.push(version.referenceIssue);
    return {
      id: `${version.flowId}:${version.docKind}`,
      primary: `${version.flowId} · ${labelOf(DOC_KIND_KEYS, version.docKind, t)}`,
      secondary: parts.join(" · "),
    };
  });

  const evidence: ProjectStateRow[] = state.evidence.map((item) => ({
    id: `${item.flowId}:${item.kind}:${item.ref}`,
    primary: `${labelOf(EVIDENCE_KIND_KEYS, item.kind, t)} · ${item.ref}`,
    secondary: [labelOf(EVIDENCE_STATUS_KEYS, item.status, t), item.summary ?? ""]
      .filter((part) => part.length > 0)
      .join(" · "),
  }));

  const nextStep = state.nextStep
    ? {
        text: state.nextStep.text,
        source: labelOf(NEXT_STEP_SOURCE_KEYS, state.nextStep.source, t),
      }
    : null;

  const errors = state.errors.map((error) => {
    const location = error.file
      ? ` (${error.file}${typeof error.line === "number" ? `:${error.line}` : ""})`
      : "";
    return `${error.source}: ${error.message}${location}`;
  });

  return {
    flows,
    tasks,
    blockers,
    versions,
    evidence,
    nextStep,
    errors,
    truncated: state.truncated === true,
  };
}
