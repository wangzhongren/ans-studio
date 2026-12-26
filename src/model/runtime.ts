// SDK-free public runtime contracts. Primary owner: 运行时核心.
// Legacy Pi public shapes are preserved. SDK adapters confirm native context; ANS replay does not.
import type { GovernanceRoleProfile, ResolvedRole } from "./role.ts";
import type { WriteDecision } from "./decision.ts";
import type { PinEntry } from "./boundary.ts";
import { isSnapshotArtifactRef, isGitOid, isGitLiteralPath } from "./trunk.ts";
import type {
  ProjectNoteInput,
  ProjectNoteResult,
  ProjectStateQuery,
  ProjectStateToolResult,
  VERSION_DECISION_SCHEMA,
  VersionDecisionAction,
  VersionDecisionDecidedBy,
  VersionDecisionRequest,
  VersionDecisionResult,
  VersionDecisionStatus,
} from "./project-state.ts";
import type { DownloadJudgeFacts, RequestDownloadFn } from "./download.ts";
import type { DurableExecutionContract, DurableExecutionTaskWorktreeBinding, DurableFactReceipt, DurableProposalDecisionValue, DurableRequestWorkflowStartFn, DurableResult } from "./durable-workflow.ts";
import type { GovernanceMatrixFn } from "./governance-matrix.ts";
import type {
  DirectActionReceipt,
  DirectActionSource,
  ActiveRoleEvidence,
  DirectActionStatus,
  FrozenRoleEvidence,
  SnapshotArtifactRef,
  TrunkCommitRef,
  GitOid, GitBasis, GitEvidenceRef, GitQueryTemplate, GitCapabilityResult,
  TrunkAmendmentApplyState,
  TrunkAmendmentItemKind,
  TrunkAmendmentItemResult,
  TrunkAmendmentStatus,
  TrunkSource,
  TrunkStateOp,
} from "./trunk.ts";
import type {
  DocFreezeReason,
  DocFreezeSource,
  RefactorErrorCode,
  RefactorForbiddenKind,
  RefactorRequestScope,
  RefactorRequestStatus,
  StableFileKind,
  StableWriteErrorCode,
  StableWriteStatus,
  VersionChangeErrorCode,
  VersionChangeInitiatorRoleId,
  VersionChangeKind,
  VersionChangeStatus,
  VersionChangeTargetAction,
  VersionChangeTargetKind,
  DOC_FREEZE_SCHEMA,
  REFACTOR_REQUEST_SCHEMA,
  STABLE_WRITE_SCHEMA,
  VERSION_CHANGE_SCHEMA,
} from "./version-change.ts";
import type { RuntimeKind } from "../common/shared/runtime-shared.ts";
import type { createDiagnosticLogger } from "../common/shared/diagnostics.ts";
export type { RuntimeKind } from "../common/shared/runtime-shared.ts";

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

/** Host-bound identity. Never part of model-supplied tool arguments. */
type VerifierAttempt = {
  version: 2 | 3; projectId: string; taskId: string; revisionId: string | null;
  candidateId: string; jobId: string; attempt: number;
};
export type VerifierBoundSessionBinding = VerifierAttempt & {
  version: 3; rule: 3; teamId: string; contractDigest: string; ackRule?: 1;
  /** Requires ackRule 1. The host watches verified progress for this team. */
  receiptRule?: 1;
  /** Requires receiptRule 1. Scoped to one attempt, including resumed legacy jobs. */
  feedbackRule?: 1;
};
export type VerifierSessionBinding = VerifierBoundSessionBinding |
  (VerifierAttempt & { rule?: never; teamId?: never; contractDigest?: never; ackRule?: never; receiptRule?: never; feedbackRule?: never });
export const VERIFIER_TOOL_NAMES = Object.freeze([
  "verify_list", "verify_search", "verify_read", "verify_receipt", "verify_progress", "verify_submit", "verify_finish",
] as const);
export type VerifierToolName = typeof VERIFIER_TOOL_NAMES[number];
type VerifierPage = { id: string; items: string[]; offset?: number };
type VerifierRange = { line?: number; end?: number; offset?: number };
export type VerifierReference = VerifierRange & {
  id: string; use: "implementation" | "assertion" | "result" | "call" | "evidence"; length?: number;
};
export type VerifierToolArgs = {
  verify_list: VerifierPage;
  verify_search: VerifierPage & { query: string; line?: number };
  verify_read: VerifierPage & VerifierRange;
  verify_receipt: VerifierPage & VerifierRange & { channel: "stdout" | "stderr" };
  verify_progress: Record<string, never>;
  verify_submit: {
    id: string; status: "pass" | "missing" | "defect"; detail: string;
    refs: VerifierReference[]; repairPaths?: string[];
  };
  verify_finish: { summary: string };
};
/** requestId identifies one exchange. callId is the native call identity, stable on replay. */
export type VerifierSessionEvent = {
  binding: VerifierSessionBinding; phase: "request" | "delivered"; requestId: string; callId: string;
} & { [K in VerifierToolName]: { tool: K; args: VerifierToolArgs[K] } }[VerifierToolName];
export type VerifierSessionReply = { requestId: string; ok: boolean; message: string };

/** Version 3 receives one criterion directly, without progress and finish calls. */
export const VERIFIER_REVIEW_TOOL_NAMES = Object.freeze([
  "verify_list", "verify_search", "verify_read", "verify_receipt", "verify_submit",
] as const);
export type VerifierReviewToolName = typeof VERIFIER_REVIEW_TOOL_NAMES[number];
export type VerifierReviewToolArgs = Pick<VerifierToolArgs, Exclude<VerifierReviewToolName, "verify_submit">> & {
  verify_submit: Omit<VerifierToolArgs["verify_submit"], "status"> & {
    status: VerifierToolArgs["verify_submit"]["status"] | "blocked";
  };
};
/** Only the host may attach criterion IDs after checking this turn's signed package. */
export type VerifierBoundReviewToolArgs = {
  [K in VerifierReviewToolName]: K extends "verify_submit"
    ? Omit<VerifierReviewToolArgs[K], "id">
    : Omit<VerifierReviewToolArgs[K], "items"> & (K extends "verify_list" ? { id: "index" } : unknown);
};
export const VERIFIER_REVIEW_REJECTION_MESSAGE = "Rejected. Use one declared tool for the current criterion.";
export const VERIFIER_REVIEW_WAIT_MESSAGE = "Wait for the pending lookup to return. Then call one tool at a time with a new call ID.";
export type VerifierReviewRejectionCode = "invalid-arguments" | "invalid-call" | "unavailable-tool" | "unconfirmed-delivery"
  | "waiting-delivery" | "missing-delivery" | "delivery-conflict";
export type VerifierReviewWaitingFor = { requestId: string; callId: string };
/** Safe, model-visible correction. Field paths refer to the original input order. */
export type VerifierReviewFeedback = { kind: string; field: string; reason: string; action: string };
type VerifierReviewPayload<Args extends Record<VerifierReviewToolName, unknown>> =
  | { phase: "prompt"; promptDigest: string }
  | { phase: "rejected"; callId: string; category: "lookup" | "submit" | "other"; code: VerifierReviewRejectionCode;
      waitingFor?: VerifierReviewWaitingFor; argumentDigest?: string;
      feedback?: string; feedbackDigest?: string; feedbackBytes?: number }
  | ({ phase: "request" | "delivered"; requestId: string; callId: string } &
    { [K in VerifierReviewToolName]: { tool: K; args: Args[K] } }[VerifierReviewToolName]);
export type VerifierLegacyReviewEvent = { binding: VerifierSessionBinding; sourceTurnId?: never }
  & VerifierReviewPayload<VerifierReviewToolArgs>;
export type VerifierBoundReviewEvent = { binding: VerifierBoundSessionBinding; sourceTurnId: string }
  & VerifierReviewPayload<VerifierBoundReviewToolArgs>;
export type VerifierReviewEvent = VerifierLegacyReviewEvent | VerifierBoundReviewEvent;
/** Trusted adapter only. Confirm the complete sent user message against a successful model response
 * before dispatching any of its tools. A local echo or turn start is insufficient. */
export interface VerifierReviewTransport {
  /** Rule 3 requires a trusted native origin on every tool invocation, including replays. */
  readonly rule?: 3;
  readonly ackRule?: 1;
  /** Only this review protocol replaces the fixed whole-turn timer with host progress supervision. */
  readonly receiptRule?: 1;
  readonly feedbackRule?: 1;
  confirmPrompt(turnId: string, actualText: string): boolean;
  /** With ackRule 1 pass the original native tool arguments, excluding private correlation metadata. */
  reject(turnId: string, callId: string, toolName: string, code: VerifierReviewRejectionCode, args?: unknown): boolean;
  rejectionMessage?(turnId: string, callId: string): string | undefined;
  /** Positive evidence of mismatched identity or content only. A missing echo is not a conflict. */
  conflict?(turnId: string, callId?: string): boolean;
}

export interface SessionEvent {
  /** Adapter to Core only. Capture with the original request, never from a later active attempt. */
  recoveryAttempt?: number;
  /** Live only. A tool's normal accepted/denied display event is never a delivery acknowledgement. */
  verifier?: VerifierSessionEvent;
  verifierReview?: VerifierReviewEvent;
  runtime?: RuntimeKind;
  roleId?: string;
  turnId?: string;
  kind: "tool_call" | "denied" | "accepted" | "message" | "settled";
  summary: string;
  detail?: unknown;
}

/** Trusted input echo identity; consumers use the event's actual turnId, never its summary text. */
export interface PromptInputEventDetail {
  source: "prompt-input";
  text: string;
  inputTextProjection?:RuntimeInputTextProjectionV1;
  inputProvenance?:RuntimeInputProvenanceV1;
  inputPresentation?:RuntimeLiveHandbackPresentationV1;
  imageCount?: number;
}

export interface PromptImage {
  type: "image";

  data: string;

  mimeType: string;
}

// —————————————— 图片查看：同轮工具结果附图优先 + 下一轮附件回退（2026-10-27 客户要求） ——————————————
//
// `view_image` 工具读取项目内图片后，交付方式由 `RUNTIME_VIEW_IMAGE_POLICY` 单一决定（不在工具层写引擎分支）：
// · `tool-result`：图片随**本次工具结果**进入同一模型工具循环（模型紧接着的下一次调用即可看到），
//   不产生队列/系统行；适配器负责映射为各引擎原生工具结果内容。
// · `next-turn`：图片由注入的 `ViewImageFn` 排队为**同一角色下一轮用户提示的图片附件**，工具本轮只回文本
//   （2026-10-26 两轮附件设计；作为不支持同轮引擎的兼容回退）。
// **初始落地四个运行时全部 `next-turn`**（零行为变化）；各适配器完成映射并经真实探针验证后，才逐引擎翻为
// `tool-result`。**2026-10-27 Gate 3：Pi、Claude、Codex 已翻为 `tool-result`**（真实探针证据：
// `角色卡/Pi适配器/docs/change/2026-10-27_probe_pi-tool-result-images.md`、
// `角色卡/Claude适配器/docs/change/2026-10-27_change_tool-result-images-claude.md`、
// `角色卡/Codex适配器/docs/change/2026-10-27_change_tool-result-images-codex.md`——Codex 以客户确认的
// Chat Completions/Pi 网关为主路径；Responses 真实模型证据仍缺，属同 runtime 单开关的已知限制）；
// demo 仍为 `next-turn`。翻表是唯一开关，也是回滚开关。能力未注入 ⇒ 工具不注册（结构性 fail-closed）。
// 路径/类型/大小校验在工具层；能力侧只负责受理并如实回执。本类型不授予任何写权。

/** `view_image` 的交付方式：工具结果同轮附图 / 下一轮用户提示附件（回退）。 */
export type ViewImageDeliveryMode = "tool-result" | "next-turn";

/** `view_image` 能力回执。`ok:false` 的 `message` 原样转达；契约外回执由工具层 fail-closed。 */
export interface ViewImageReceipt {
  ok: boolean;
  /** 本次实际采用的交付方式；缺省按 `"next-turn"` 处理（旧能力实现零破坏）。非法值按契约外回执处理。 */
  mode?: ViewImageDeliveryMode;
  message?: string;
}

/** `view_image` 的注入能力入参：项目内图片路径（原样回显）+ 已转好的 `PromptImage`（base64 + MIME）。 */
export interface ViewImageInput {
  path: string;
  image: PromptImage;
  /** 当前模型轮次 id（工具从 `options.currentTurnId()` 取；回退批量按轮分组用；可选）。 */
  turnId?: string;
}

/**
 * `view_image` 的注入能力：按回执声明的 `mode` 交付图片并如实回执是否受理。
 * 旧实现可只返回 `{ok:true}`（＝`next-turn`）；能力抛错/契约外回执由工具层按「未提供图片」fail-closed 处理。
 */
export type ViewImageFn = (input: ViewImageInput) => Promise<ViewImageReceipt>;

/**
 * 每个运行时的有效图片策略（单一来源；工具层只消费，不写引擎分支）。
 * `delivery` 是唯一开关：`RUNTIME_VIEW_IMAGE_POLICY[runtime].delivery`。
 */
export interface RuntimeViewImagePolicy {
  delivery: ViewImageDeliveryMode;
  /** 有效单图上限（字节）；`tool-result` 交付时工具取 `min(VIEW_IMAGE_MAX_BYTES, maxImageBytes)`。 */
  maxImageBytes: number;
}

/**
 * 运行时图片策略表（**目标态**见设计 §6.1）。逐引擎启用（Gate 3）由适配器真实探针证据驱动：
 * **Pi、Claude、Codex 已于 2026-10-27 翻为 `tool-result`**（证据见上方注释）；demo 仍为 `next-turn`。
 * Claude 启用时已按设计 §5.2 把 `maxImageBytes` 收紧为 5 MB（更严格的引擎上限提前 fail-closed）。
 * Codex 以客户确认的 Chat Completions/Pi 网关为主路径启用；Responses 真实模型证据仍缺——本表是
 * **runtime 级单开关**（不区分 wire），应用需配置 `ANS_CODEX_WIRE_API=chat` 才走已验证路径。
 * 翻表是唯一开关，也是回滚开关。
 */
export const RUNTIME_VIEW_IMAGE_POLICY: Readonly<Record<RuntimeKind, RuntimeViewImagePolicy>> = Object.freeze({
  demo: Object.freeze({ delivery: "next-turn", maxImageBytes: 10 * 1024 * 1024 }),
  pi: Object.freeze({ delivery: "tool-result", maxImageBytes: 10 * 1024 * 1024 }),
  claude: Object.freeze({ delivery: "tool-result", maxImageBytes: 5 * 1024 * 1024 }),
  codex: Object.freeze({ delivery: "tool-result", maxImageBytes: 10 * 1024 * 1024 }),
});

export interface PromptTurnStartedMetadata {
  readonly turnId: string;
  readonly roleId: string;
  readonly runtime: RuntimeKind;
}

export interface PromptOptions {
  /** Host to Core only, scoped to one direct-delivery prompt. */
  modelRecovery?: RuntimeModelRecovery;
  /** Core to adapter only. A failed attempt must also publish settled.detail.modelFailure. */
  recoveryEnabled?: true;
  recoveryAttempt?: number;
  /** One native request only. Report a correlated transport failure before cleanup, never a stop receipt. */
  observeModelFailure?(fact: RuntimeModelFailureObservation): void;
  inputProvenance?:RuntimeInputProvenanceV1;
  inputPresentation?:RuntimeLiveHandbackPresentationV1;
  onDeliveryProgress?:(progress:RuntimeDeliveryProgressV1)=>void;
  /** Synchronous Core-only acknowledgement of an actual new turn, before persistence/native work. */
  onTurnStarted?: (metadata: PromptTurnStartedMetadata) => void;
  images?: PromptImage[];
}

export interface RoleSession {
  respondVerifier?(reply: VerifierSessionReply): boolean;
  /** Fresh Service-instance identity; never reconstructed from native id, PID or current role. */
  readonly sessionId?: string;
  /** Adapter-owned optional lifecycle hook; Service exposes only copied facts to its callers. */
  readonly nativeLifecycle?: RuntimeNativeLifecycle;
  inspectNativeToolSurface?(): RuntimeNativeToolSurfaceFacts;
  /**
   * 适配器实际构造的**应用中介**工具注册面（Claude/Pi/Codex 应用面）。
   * 缺失/不可读即该路径无证据（fail-closed）；它不证明 native 进程/传输/效果闭包。
   */
  inspectApplicationToolSurface?(): RuntimeApplicationToolSurfaceFacts;
  inspectLifecycle?(): RuntimeSessionLifecycleFacts;
  inspectToolSurface?(): RuntimeSessionToolSurfaceFacts;
  stopAndInspect?(input: RuntimeStopAndInspectInput, signal?: AbortSignal): Promise<RuntimeSessionLifecycleFacts>;
  readonly persistence?:RuntimeSessionPersistence;
  runtime?: RuntimeKind;
  roleId?: string;

  contextSource?: RuntimeContextSource;
  nativeSessionId?: string;
  contextWarning?: string;

  prompt(text: string, opts?: PromptOptions): Promise<void>;
  events(): AsyncIterable<SessionEvent>;

  /**
   * 当前会话保留的后台任务快照（桌面任务面板展示用；2026-10-25）。
   * 服务会话直接转调本会话唯一的管理器；无管理器（未注入 `ShellGate`、判断会话）或会话已关闭
   * （含 `dispose()` 开始后）返回 `[]`。只读：任务表/日志/pid 只在内存，且只存在于本会话生命周期内；
   * 不授予写权、不绕过审核，也不改变四工具与门禁语义。
   */
  listBackgroundTasks?(): BackgroundTaskSnapshot[];
  /**
   * 读取当前会话某个后台任务的状态与 stdout/stderr 尾部（默认 both / 40 行、上限 200，与
   * `read_background_task` 同源）。无管理器、会话已关闭或 taskId 未知/已过期时返回 `undefined`；
   * 不抛异常、不猜测任务状态。
   */
  readBackgroundTask?(taskId: string, options?: BackgroundTaskReadOptions): BackgroundTaskReadResult | undefined;
  /**
   * 按会话管理器的既有终止语义停止任务（`force` 同 `stop_background_task`）。无管理器或会话已关闭时
   * 返回明确失败（`{ok:false, reason:"closed", …}`），**不抛异常、不伪造“已停止”**；未知 taskId 交给
   * 管理器返回 `unknown-task`；`kill-timeout` 必须如实展示为“可能仍在运行”。
   */
  stopBackgroundTask?(taskId: string, options?: BackgroundTaskStopOptions): Promise<BackgroundTaskStopResult>;

  abort?(): Promise<void> | void;
  dispose(): Promise<void>;
}

export interface RuntimeActiveToolFact { id: string; name: string; turnId?: string }
/** Instance-local constructed registry only, never a project-wide isolation/authorization receipt. */
export interface RuntimeSessionToolSurfaceFacts {
  source: "core-provider-assembly";
  sessionId: string;
  roleId: string;
  runtime: RuntimeKind;
  status: "observed" | "unknown";
  appTools: readonly string[];
  configuredForeignMcpServers: readonly string[];
  factoryProvenance: "default-production" | "custom-override" | "demo";
  nativeToolRegistry: "application-mediated" | "unknown";
  filesystemConfinement: "unknown";
  reasons: readonly string[];
  native?: RuntimeNativeToolSurfaceFacts;
  /**
   * 受限**应用中介**证据（P1.6 §4.3/§4.4）：只在严格 `status` 非 `observed` 且包装层
   * 身份/注册表/工厂/白名单检查全部成立时出现（`status:"verified"`），否则缺席。
   * 只供**派发父门与 controller resume**；写/发布/停稳门（initialization protection、
   * stable-write、run-stop）一律不读本字段。它不证明 native 进程已退出或效果闭包。
   */
  applicationMediation?: {
    kind: "application-mediated-unknown-native";
    status: "verified" | "unknown";
    runtime: RuntimeKind;
    factory: "claude-sdk-mcp" | "pi-custom-tools" | "codex-chat";
    observedAt: string;
    /**
     * 与 P1.6 §4.4 字面一致（Amendment-1）：包装层构造时填入已绑定且已核对的
     * `nativeInstanceId`（同一会话绑定期值）；verified 时恒等于
     * `RuntimeApplicationToolSurfaceFacts.nativeInstanceId` 与 `native.nativeInstanceId`。
     */
    nativeInstanceId: string;
    appTools: readonly string[];
    foreignMcpServers: readonly string[];
    nativeBuiltinTools: readonly string[];
    reasons: readonly string[];
  };
  roleCapabilityGuards?: RuntimeBlockedRoleCapabilityFacts;
  fileWriteProtection?: {
    mechanism: "canonical-roots-and-nlink-v1";
    coveredTools: readonly ["write_file", "edit_file"];
    protectedGitRoots: readonly string[];
    rootDiscovery: "host-provided" | "not-provided";
    rootCoverage: "unknown";
    limitations: readonly string[];
  };
}
/** Native producer reports its actual constructed tool map, not configuration intent or a safe flag. */
export interface RuntimeNativeToolSurfaceFacts {
  source: "native-provider-tool-registry";
  nativeInstanceId: string;
  roleId: string;
  runtime: RuntimeKind;
  factory: "codex-chat" | "unknown";
  status: "observed" | "unknown";
  observedAt: string;
  appTools: readonly string[];
  foreignMcpServers: readonly string[];
  nativeBuiltinTools: readonly string[];
  reasons: readonly string[];
  /** Present only when constructed from the actual native precreation preparation. */
  factoryPlan?: { planId: string; configDigest: string };
}
/**
 * 适配器实际构造的应用中介工具注册面；不是 native 进程/传输证明。
 * 应用中介路径只接受 `runtime: "claude" | "pi" | "codex"`，结构 guard 不据此授权。
 */
export interface RuntimeApplicationToolSurfaceFacts {
  source: "application-mediated-tool-surface";
  /** 必须等于同一会话 `nativeLifecycle.instanceId`。 */
  nativeInstanceId: string;
  roleId: string;
  runtime: RuntimeKind;
  factory: "claude-sdk-mcp" | "pi-custom-tools" | "codex-chat";
  status: "observed" | "unknown";
  observedAt: string;
  /** 实际注册给模型的 ANS 工具名（不是配置意图）。 */
  appTools: readonly string[];
  /** 实际配置的外来 MCP server 名；Claude/Pi 允许非空但必须精确枚举。 */
  foreignMcpServers: readonly string[];
  /** 实际启用的 native builtin；应用中介路径必须为空（如 Claude WebSearch 启用即计入）。 */
  nativeBuiltinTools: readonly string[];
  reasons: readonly string[];
}

/** Non-secret native factory intent, produced before SDK/process construction. Not an authorization receipt. */
export interface RuntimeNativeFactoryPlanFacts {
  source: "native-factory-plan";
  planId: string;
  configDigest: string;
  roleId: string;
  runtime: RuntimeKind;
  status: "observed" | "unknown";
  factory: "codex-chat" | "unknown";
  transport: "http" | "owned-process" | "unknown";
  wire: "chat" | "responses" | "unknown";
  appTools: readonly string[];
  foreignMcpServers: readonly string[];
  nativeBuiltinTools: readonly string[];
  plannedProcesses: readonly string[];
  reasons: readonly string[];
}
/** Provider-private effect port. Only the Core consumes this; public plans never expose it. */
export interface RuntimeNativeFactoryPreparation {
  facts: RuntimeNativeFactoryPlanFacts;
  adapter?: RuntimeAdapter;
  /** Checks the captured actual configuration/environment privately, without returning credentials. */
  isCurrent(): boolean;
}
export type RuntimeNativeFactoryPlanner = (options: RuntimeProviderOptions, role: ResolvedRole) => RuntimeNativeFactoryPreparation | Promise<RuntimeNativeFactoryPreparation>;
declare const runtimePreparedRoleTokenBrand: unique symbol;
export interface RuntimePreparedRoleToken { readonly [runtimePreparedRoleTokenBrand]: true }
/**
 * 创建准入的审批链事实（2026-11-08「会话创建准入按操作审批」方案 P1.3 §2.3.3，加法字段）。
 *
 * 受保护范围（`scopeProtection.state==="required"`）且应用工具注册表包含 shell 工具
 * （`run_shell`/`start_background_task`）时，创建准入要求该会话的审批链/审计在装配期**真实存在**：
 * 本投影只登记白名单事实（模式/通道/规则注入/审计 `file+durable+probe ok`/项目根），**无时间戳、
 * 无凭据、无适配器 options/env**；它由 `shell-approval-binding` 的登记事实经稳定投影得出，并计入
 * `RuntimeCreationPlanFacts.configDigest`（token 因此绑定该证据）。
 *
 * 证据边界（如实，与 binding 模块同口径）：本字段只证明「当前进程内该 gate 由应用自己的
 * `createShellGate` 构造且审计探针当时放行」，**不**证明 native 效果闭包、不覆盖其它进程或绕过，
 * 也不得被写/发布/停稳门当作放行票据（§2.8：新证据只进入创建准入）。
 */
export interface RuntimeApprovalChainPlanFacts {
  source: "orchestration-shell-gate";
  /** 可接受集合（§2.3.1）：readonly（更严档，只放行只读）/ operator-approve / rules-advisory / three-layer。 */
  mode: "readonly" | "operator-approve" | "rules-advisory" | "three-layer";
  /** (c) 分类器注入。 */
  classifier: boolean;
  /** (c) 规则集注入。 */
  rules: boolean;
  /** (b) pm 审读通道注入。 */
  pmAsk: boolean;
  /** (a) 操作者审批通道注入。 */
  operatorChannel: boolean;
  /** 客户升级授权消费（「替我审批」/升级卡）。 */
  takeGrant: boolean;
  /** 客户事先指令消费。 */
  takeDirective: boolean;
  /** 例行策略。 */
  routinePolicy: boolean;
  /** 判拒后客户升级通道。 */
  escalation: boolean;
  /** 审计事实：只登记持久 file sink 且写门禁探针 ok 的形态（内存/自定义 sink 不满足受保护准入）。 */
  audit: { sink: "file"; durable: true; probe: "ok"; relPath?: string };
  /** 登记 gate 的项目根（准入时与 Core 项目根做规范化比较）。 */
  projectRoot: string;
}
export interface RuntimeCreationPlanFacts {
  source: "core-factory-plan";
  planId: string;
  configDigest: string;
  roleId: string;
  runtime: RuntimeKind;
  projectRoot: string;
  factoryProvenance: "default-production" | "custom-override" | "demo";
  status: "observed" | "unknown";
  scopeProtection?: { state: "required" | "unmanaged" | "unknown"; revision: number };
  native?: RuntimeNativeFactoryPlanFacts;
  approvalChain?: RuntimeApprovalChainPlanFacts;
  roleCapabilityGuards?: RuntimeBlockedRoleCapabilityFacts;
  reasons: readonly string[];
}
export interface RuntimeRolePreparation { plan: RuntimeCreationPlanFacts; token?: RuntimePreparedRoleToken }
/** Private Core boundaries projected as ordinary observations; status is never caller-supplied authority. */
export interface RuntimeCoreConstructionFacts {
  source: "core-construction-boundaries";
  status: "never-started" | "possibly-started" | "instance-bound";
  factoryEntered: boolean;
  nativeBindEntered: boolean;
  pendingContinuations: number;
  preparedTokensRevoked: boolean;
  /**
   * 可选证据（P1.4 A9/D6）：native 纯准备（Codex observed factory plan + adapter）曾成立。
   * **不产生 reason、不参与 `status` 判定**；`status` 只由真实边界（factoryEntered/nativeBindEntered/
   * pendingContinuations/revoked）决定。`official-pure-preparation-unproven` 已退役（不再产生）。
   */
  trustedPurePreparation?: boolean;
  reasons: readonly string[];
}
export interface RuntimeCoreConstructionFailureRef {
  source: "core-construction-failure";
  processInstanceId: string;
  entryId: string;
  failureId: string;
}
export interface RuntimeCoreRegistryFacts {
  source: "core-session-registry";
  processInstanceId: string;
  revision: number;
  coverage: "current-process-only";
  entries: readonly {
    id: string; projectRoot: string; rootRevision: number; roleId: string; runtime: RuntimeKind;
    state: "preparing" | "prepared" | "creating" | "active" | "disposing" | "disposed" | "failed";
    planId?: string; sessionId?: string;
    lifecycle?: RuntimeSessionLifecycleFacts; toolSurface?: RuntimeSessionToolSurfaceFacts;
    construction?: RuntimeCoreConstructionFacts;
    reasons: readonly string[];
  }[];
  reasons: readonly string[];
}
export function isRuntimeApplicationToolSurfaceFacts(value: unknown): value is RuntimeApplicationToolSurfaceFacts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fact = value as RuntimeApplicationToolSurfaceFacts;
  const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
  const names = (value: unknown): value is string[] => Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
  return fact.source === "application-mediated-tool-surface" && text(fact.nativeInstanceId) && text(fact.roleId)
    && ["demo", "pi", "claude", "codex"].includes(fact.runtime)
    && ["claude-sdk-mcp", "pi-custom-tools", "codex-chat"].includes(fact.factory)
    && ["observed", "unknown"].includes(fact.status) && text(fact.observedAt)
    && names(fact.appTools) && names(fact.foreignMcpServers) && names(fact.nativeBuiltinTools)
    && Array.isArray(fact.reasons) && fact.reasons.every(text);
}
export function isRuntimeNativeToolSurfaceFacts(value: unknown): value is RuntimeNativeToolSurfaceFacts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fact = value as RuntimeNativeToolSurfaceFacts;
  const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
  const names = (value: unknown): value is string[] => Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
  return fact.source === "native-provider-tool-registry" && text(fact.nativeInstanceId) && text(fact.roleId)
    && ["demo", "pi", "claude", "codex"].includes(fact.runtime) && ["codex-chat", "unknown"].includes(fact.factory)
    && ["observed", "unknown"].includes(fact.status) && text(fact.observedAt)
    && names(fact.appTools) && names(fact.foreignMcpServers) && names(fact.nativeBuiltinTools)
    && Array.isArray(fact.reasons) && fact.reasons.every(text)
    && (fact.factoryPlan === undefined || (typeof fact.factoryPlan === "object" && fact.factoryPlan !== null
      && text(fact.factoryPlan.planId) && typeof fact.factoryPlan.configDigest === "string"
      && fact.factoryPlan.configDigest.length === 64 && /^[a-f0-9]{64}$/.test(fact.factoryPlan.configDigest)));
}
export interface RuntimeOwnedProcessFact {
  id: string;
  kind: "shell" | "background" | "native" | "mcp";
  state: "running" | "exited" | "unknown";
  pid?: number;
  exitCode?: number;
  signal?: string;
  /** Primary-child close alone never proves its descendant tree has stopped. */
  treeStatus: "verified" | "unknown";
}
export interface RuntimeStopAndInspectInput { expectedSessionId: string; expectedTurnId?: string; timeoutMs: number }
export interface RuntimeSessionLifecycleFacts {
  sessionId: string;
  roleId: string;
  runtime: RuntimeKind;
  turnId?: string;
  stopRequested: boolean;
  status: "quiescent" | "stopping" | "unknown";
  settledAt?: string;
  settledTurnId?: string;
  providerFinished: boolean;
  activeTools: readonly RuntimeActiveToolFact[];
  processes: readonly RuntimeOwnedProcessFact[];
  processCoverage: "complete" | "unknown";
  reasons: readonly string[];
  native?: RuntimeNativeLifecycleFacts;
}

/**
 * 只作证据、不阻断 drain 的 Core 包装层 reason（P1.4 §3.7 F6/R7，I0-3 冻结；显式白名单）。
 * `DRAIN_NATIVE_EVIDENCE_REASONS` 之外的一切 reason（含 live-work、清理失败、读取失败、未知 reason）
 * 一律阻断（安全方向：未列默认阻断）。
 */
export const DRAIN_EVIDENCE_ONLY_REASONS: ReadonlySet<string> = new Set([
  "native-provider-not-proven-quiescent",
  "native-provider-process-coverage-unavailable",
]);
/**
 * native 覆盖/传输关闭类证据（P1.4 §3.7 R7/S1，I0-3 冻结）：逐字列名，**不得**用 `native:` 前缀通配。
 * 字面量与适配器逐字一致（包装层 `collectLifecycle` 加 `native:` 前缀）：
 * `src/common/pi-adapter/real-adapter.ts` 与 `src/provider/claude/session.ts` 的 coverage/transport-close 声明。
 * 注意：`native:pi-sdk-idle-not-observed`（非 idle Pi）不在白名单 —— 属 live-work 信号，默认阻断。
 */
export const DRAIN_NATIVE_EVIDENCE_REASONS: ReadonlySet<string> = new Set([
  "native:pi-sdk-owned-process-tree-coverage-unavailable",
  "native:pi-sdk-http-transport-close-unobservable",
  "native:Claude SDK Query exposes no owned PID, descendant-tree inventory, process exit/close event or exit code; process coverage is unknown.",
  "native:Query.close(): void and interrupt acknowledgement do not verify CLI exit, HTTP completion or descendant shutdown.",
]);
/**
 * 运行时中立 drain 谓词（P1.4 §3.7 / I0-3）：providerFinished + 无 active tool + tracked processes 全部
 * exited（tree verified；background 以管理器 stop/exited 为准）+ 仅显式白名单 reason 不阻断。
 *
 * 不要求 `status === "quiescent"`（Claude/Pi native 覆盖未知使 status 恒 unknown）、不要求
 * `processCoverage === "complete"`、不要求 `native` 存在；native/processCoverage 仅作可选证据。
 */
export function isRuntimeSessionDrained(facts: RuntimeSessionLifecycleFacts): boolean {
  return facts.providerFinished
    && facts.activeTools.length === 0
    && facts.processes.every(process => process.state === "exited"
      && (process.treeStatus === "verified" || process.kind === "background"))
    && !facts.reasons.some(reason => !(DRAIN_EVIDENCE_ONLY_REASONS.has(reason) || DRAIN_NATIVE_EVIDENCE_REASONS.has(reason)));
}

/** Native transport observation, not a model tool argument or an authorization receipt. */
export interface RuntimeNativeLifecycleFacts {
  instanceId: string;
  roleId: string;
  runtime: RuntimeKind;
  /** Real engine session/thread id when available; never fill one for an unstarted engine. */
  nativeSessionId?: string;
  /** Capture options.currentTurnId() when the native prompt starts, retain it after completion. */
  coreTurnId?: string;
  nativeTurnId?: string;
  status: "quiescent" | "running" | "stopping" | "unknown";
  promptState: "not-started" | "running" | "settled" | "unknown";
  observedAt: string;
  settledAt?: string;
  transport: {
    kind: "in-process" | "http" | "owned-process" | "unknown";
    state: "idle" | "open" | "closed" | "unknown";
  };
  activeTools: readonly RuntimeActiveToolFact[];
  processes: readonly RuntimeOwnedProcessFact[];
  processCoverage: "complete" | "unknown";
  reasons: readonly string[];
}
export interface RuntimeNativeStopInput {
  expectedInstanceId: string;
  expectedCoreTurnId?: string;
  timeoutMs: number;
}
export interface RuntimeNativeLifecycle {
  /** Fresh native-adapter bind identity, stable for this hook; distinct from restored thread id. */
  readonly instanceId: string;
  inspect(): RuntimeNativeLifecycleFacts;
  stopAndInspect(input: RuntimeNativeStopInput, signal?: AbortSignal): Promise<RuntimeNativeLifecycleFacts>;
}
/** Structure only. Observed idle/close/exit and complete coverage must come from the adapter. */
export function isRuntimeNativeLifecycleFacts(value: unknown): value is RuntimeNativeLifecycleFacts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fact = value as RuntimeNativeLifecycleFacts;
  const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
  const optionalText = (value: unknown) => value === undefined || text(value);
  return text(fact.instanceId) && text(fact.roleId) && ["demo", "pi", "claude", "codex"].includes(fact.runtime)
    && optionalText(fact.nativeSessionId) && optionalText(fact.coreTurnId) && optionalText(fact.nativeTurnId)
    && ["quiescent", "running", "stopping", "unknown"].includes(fact.status)
    && ["not-started", "running", "settled", "unknown"].includes(fact.promptState)
    && text(fact.observedAt) && optionalText(fact.settledAt) && !!fact.transport
    && ["in-process", "http", "owned-process", "unknown"].includes(fact.transport.kind)
    && ["idle", "open", "closed", "unknown"].includes(fact.transport.state)
    && ["complete", "unknown"].includes(fact.processCoverage)
    && Array.isArray(fact.activeTools) && fact.activeTools.every(tool => !!tool && text(tool.id) && text(tool.name) && optionalText(tool.turnId))
    && Array.isArray(fact.processes) && fact.processes.every(process => !!process && text(process.id)
      && ["shell", "background", "native", "mcp"].includes(process.kind)
      && ["running", "exited", "unknown"].includes(process.state) && ["verified", "unknown"].includes(process.treeStatus)
      && (process.pid === undefined || (Number.isSafeInteger(process.pid) && process.pid > 0))
      && (process.exitCode === undefined || Number.isSafeInteger(process.exitCode)) && optionalText(process.signal))
    && Array.isArray(fact.reasons) && fact.reasons.every(text);
}

/** 写门禁操作类型（F6）：仅内容上下文的分类，不改变任何判定/审批/预授权语义。 */
export type WriteGateOperation = "write" | "edit";

/** Facts supplied by the live host invocation after read-only write protection. */
export interface FileWriteClaimInput {
  operationId: string;
  targetPath: string;
  operation: WriteGateOperation;
  contentSha256: string;
  signal: AbortSignal | undefined;
}

export type FileWriteClaimOutcome = "not-started" | "succeeded" | "unknown";

export interface FileWriteClaim {
  /** Settle the durable claim after the effect and audit. Reject if the receipt cannot be confirmed. */
  finish(outcome: FileWriteClaimOutcome, evidence: string): Promise<void>;
}

export type ClaimFileWriteFn = (input: FileWriteClaimInput) => Promise<DurableResult<FileWriteClaim>>;

/** Host observations only. These shapes neither grant access nor prove an issued context. */
export type FileGateStage = "lexical-read" | "canonical-read" | "final-write";
export interface FileGateProtectionFacts {
  projectRoot: string;
  protectedGitRoots: readonly string[];
  coverage: "complete" | "unknown";
  basisDigest: string;
  reasons: readonly string[];
}
export interface CanonicalWriteFacts {
  projectRoot: string; skillRoot: string; target: string;
  protectedRoots: readonly string[];
  coverage: "complete" | "unknown"; basisDigest: string; reasons: readonly string[];
}
export type CurrentFileFacts = { state: "missing" } | { state: "present"; sha256: string } | { state: "unknown"; reason: string };
export interface FileGateReadFacts {
  stage: "lexical-read" | "canonical-read";
  invocationId: string; operationId: string; targetPath: string; operation: WriteGateOperation;
  projectRoot: string; skillRoot: string;
  canonicalFacts?: CanonicalWriteFacts;
}
export interface FileGateFinalFacts extends Omit<FileGateReadFacts, "stage"> {
  stage: "final-write"; currentFile: CurrentFileFacts; contentSha256: string;
}
export type FileGateFacts = FileGateReadFacts | FileGateFinalFacts;

/**
 * 写门禁内容上下文（F6；P1 r2 §3.3-8）：**可选第二参数**，缺席 = 旧单参语义。
 * 供 `run-role.gate` 对 stable 路径消费 `contentSha256` 调 `stableWriteDecision`（S3 接线）。
 */
export interface WriteGateContext {
  /** Opt-in staged protocol. Only the live Provider-issued identity is inspectable. */
  stage?: FileGateStage;
  fileFacts?: FileGateFacts;
  /** Host-only edit path/read preflight; phase alone is not authority. Validate Core's bound probe identity. */
  phase?: "edit-read";
  /**
   * 写前最终字节 sha256（hex）：`write_file` = `Buffer.from(content)`；
   * `edit_file` = 编辑应用后、`atomicWriteFile` 前的字节（BOM 原样保留）。
   */
  contentSha256?: string;
  operation?: WriteGateOperation;
}

/** 向后兼容：既有单参数实现/调用不变；可选第二参数缺席 = 旧语义。 */
export type WriteGate = (targetPath: string, context?: WriteGateContext) => WriteDecision;

/** 2026-10-29（客户 Q1/Q2 口径修正）：脚本/不透明执行的审查上下文（应用提供、有界、不可信数据）。 */
export interface ShellApprovalScript {
  /** 项目相对路径（posix）；内联代码为 null（用 label 标识）。 */
  path?: string;
  label: string;
  content: string;
  bytes: number;
  /** 脚本内容 sha256（hex；有界内容摘要，供审计/复核）。 */
  sha256: string;
  /** 脚本路径是否落在请求角色的写区内（false = judge 需重点核对）。 */
  inWriteArea?: boolean;
}

export interface ShellApprovalContext {
  scriptPaths?: string[];
  scripts?: ShellApprovalScript[];
  /** npm/yarn/pnpm 运行的脚本名（内容取自 package.json#scripts）。 */
  npmScriptName?: string;
  /** 无法提供脚本内容时的说明（构建工具/无脚本可读）。 */
  note?: string;
  /** 2026-10-29（复验 F3）：内容无法识别 ⇒ 开关开启时 fail-closed（不交 judge 代批）；关闭时客户卡。 */
  failClosed?: boolean;
  failClosedReason?: string;
}

export interface ShellReviewRequest {
  command: string;
  argv: string[];
  cwd: string;
  toolCallId: string;
  /**
   * 审核入口（2026-10-31 shell 判拒升级方案 v1.3 §4.2/§6.3，加法）。`run_shell`＝前台执行；
   * `start_background_task`＝会话级后台启动。升级授权键包含本字段：v1 **只有 `run_shell` 可申请**
   * 客户升级，后台入口的判拒不写入/不清除前台记录、也不消费前台授权。缺省按 `run_shell` 兼容旧调用。
   */
  entry?: "run_shell" | "start_background_task";
  /**
   * 会话角色 id（2026-11-08 方案 P1.3 §2.5.1，加法）：由适配器 options（`GovernedToolsOptions.roleId`）
   * 注入，**不是模型输入**——模型参数里不存在本字段。仅用于审计/展示关联；角色身份仍以 Core 会话闭包为准。
   */
  roleId?: string;
  /** Actual foreground runtime turn, captured by the tool, for matching a bound retest. */
  readonly turnId?: string;
  /** 应用补充的脚本内容审查上下文（由编排 shell-approval-context 读取；有界）。 */
  approvalContext?: ShellApprovalContext;
  /** Verified host facts for the dedicated acceptance environment recovery tool. */
  readonly acceptanceEnvironmentScope?: AcceptanceEnvironmentReviewScope;
  /** Verified host facts for the dedicated A12b build and static loopback preview. */
  readonly acceptanceWorkspaceScope?: AcceptanceWorkspaceReviewScope;
  /** Optional names of files the approved direct Worker command may hand back. */
  readonly directWorkerOutputs?: readonly string[];
  /**
   * 2026-10-29（方案 v2.1 §6.4，Q1 A）：不透明执行类（`node <脚本>`/解释器脚本/构建包脚本等无法静态
   * 界定写范围）——**「替我审批」不得代批**，必须由客户本人确认。仅由 shell 写目标守卫置位。
   */
  manualOnly?: boolean;
}

/** run_shell 执行结果摘要（供执行后写审计；不含输出正文）。 */
export interface ShellExecutionOutcome {
  exitCode?: number;
  signal?: string;
  timedOut?: boolean;
  error?: string;
}

/** Same-call retest audit, issued by the host after checking coverage and settling its evidence. */
export type ShellStrictAuditObservation =
  | { readonly status: "passed"; readonly digest: string }
  | { readonly status: "failed"; readonly reason: string };

/** 执行后写审计：越界写入清单（空 = 未发现）。 */
export interface ShellPostAuditResult {
  violations: { path: string; change: "added" | "modified" | "deleted" }[];
  /** 应用运行态写入（`.ans/**`、bootstrap 清单等；**仍被审计**、记入审计记录，不按越界处理）。 */
  appStateChanges?: { path: string; change: "added" | "modified" | "deleted" }[];
  /** 经写日志归因的合法工具写入（并发会话/应用工具落盘；记入审计记录，不按越界处理）。 */
  attributed?: { path: string; change: "added" | "modified" | "deleted" }[];
  /** Present only for the bound retest. A legacy empty violations array does not supply coverage. */
  strictAudit?: ShellStrictAuditObservation;
}

/** 执行后写审计钩子（2026-10-29 方案 v2.1 §6.5；由编排 shell-arming 装配、run_shell 执行完调用）。 */
export type ShellPostAuditFn = (
  req: ShellReviewRequest,
  outcome: ShellExecutionOutcome,
) => ShellPostAuditResult | Promise<ShellPostAuditResult>;

export type DirectWorkerTestProfile = "worker-test/v1";
export type DirectWorkerTestInput = { readonly path: string; readonly sha256: string };
export type DirectCommandArtifact = { readonly receiptId: string; readonly path: string; readonly size: number; readonly sha256: string };

/** Prepared by the application after approval, never available as tool input. */
export interface DirectWorkerTestLaunch {
  prepare(): Promise<{ argv: string[]; env: Record<string, string>; cwd: string } | undefined>;
  release(): Promise<void>;
}

/**
 * 单次 shell 审核结果。允许分支的可选 `grant`（2026-10-31 升级方案 v1.3 §6.3 加法）表示**本次放行来自
 * 客户升级授权**（由应用在客户卡回包后创建）；工具结果据此附「客户已允许一次/本会话」说明。
 * 不改变 allow 语义：仍是唯一放行判据；缺省 ⇒ 旧行为逐字不变。
 *
 * 2026-11-03（客户授权平面 A1 加法）：两分支可选 `directive` 表示本次结果来自客户事先记录的审批指令；
 * 与 `grant` 并列、互斥来源（审计写 `directive` 不写 `judge`/`customerGrant`）。`scope` 的值即账本
 * `until`。缺省 ⇒ 旧行为逐字不变。
 */
export type ShellReviewResult =
  | {
      allow: true;
      by: string;
      grant?: ShellGrant;
      directive?: { id: string; scope: "once" | "session" | "forever" };
      /** Host-confirmed pre-execution audit and a final check of the same retest binding. */
      implementationSelfTest?: { readonly strictAuditReady: true; isCurrent(): boolean };
      directWorkerTest?: DirectWorkerTestLaunch;
    }
  | {
      allow: false;
      reason: string;
      by: string;
      directive?: { id: string; scope: "once" | "session" | "forever" };
      implementationSelfTest?: { readonly strictAuditReady: false };
    };

export type ShellGate = (req: ShellReviewRequest) => Promise<ShellReviewResult>;

// —————————————— shell 判拒后的客户升级通道（2026-10-31 方案 v1.3 §6.3；中立契约） ——————————————
//
// 分层：本模块只定义中立形状（模型层不依赖桌面/Node）。判拒台账、资格、状态机、授权存储与审计由编排实现
// （`src/common/编排/shell-escalation.ts`）；卡片呈现与 IPC 由桌面窗口实现（IPC 信封另带 `kind:"escalation"`，
// 不属于本模型契约）。角色只能**申请**；授权只由应用在客户卡回包后创建；judge 不参与升级决定、
// 「替我决策」不接入。v1 只允许 `run_shell` 入口。

/** 客户对升级申请的三选一决定（**没有**「允许所有」「按前缀允许」）。 */
export type ShellEscalationAction = "allow-once" | "allow-session" | "deny";

/**
 * 客户决定（含通道失败/超时的默认拒绝）；`operatorId` 由应用按回包填充。
 *
 * E2 返工 R2（2026-10-31 契约加法）：增第三支 `{ action: "pending"; reason? }`——呈现端在**已有待答
 * shell 卡（审批/升级）**时返回 pending；registry 据此**不消耗申请权/额度、保持 recorded、可稍后再申请**。
 * 它不是默认拒绝、也不是客户做出的决定（不得据此放行或写客户决定审计）。
 */
export type ShellEscalationDecision =
  | { action: ShellEscalationAction; operatorId?: string }
  | { action: "expired" | "unavailable"; reason?: string }
  | { action: "pending"; reason?: string };

/** 升级卡请求（主进程 → 呈现端）。所有事实取自判拒记录，不取模型本次输入。 */
export interface ShellEscalationCardRequest {
  version: 1;
  /** 应用生成；卡与回包按 id 绑定（未知/过期 id 不放行）。 */
  requestId: string;
  roleId: string;
  projectRoot: string;
  runtime: RuntimeKind;
  /** 判拒时的逐字原文（**不是**模型本次输入）。 */
  command: string;
  /** 规范化 argv（`splitCommand` + 既有 normalizeArgv 同源）。 */
  argv: string[];
  cwd: string;
  judgeReason?: string;
  judgeCustomerMessage?: string;
  judgeAlternative?: ShellJudgeAlternative;
  /** 角色提供的一句话必要性（≤1KB / 500 字符；**不可信数据**，不得作为标题/选项来源）。 */
  necessity?: string;
  /** 判拒时 judge 看到的同一份有界脚本上下文（如有；消费授权时据此比对 sha256）。 */
  approvalContext?: ShellApprovalContext;
  expiresAt?: string;
}

/** 卡片呈现函数（主进程注入）。超时/通道不可用/推达失败必须解析为 `expired`/`unavailable`，不得默认放行。 */
export type ShellEscalationPresentFn = (
  request: ShellEscalationCardRequest,
  signal?: AbortSignal,
) => Promise<ShellEscalationDecision>;

/**
 * 升级申请能力（`GovernedToolsOptions.shellEscalation`；**注入才注册**）。
 * `argv` 由工具层既有 `splitCommand` 生成——模型不提供 argv，也不得提供任何授权字段。
 * 回执 `{ok, message, state?}` 由编排 registry 生成、工具原样转达；`ok` 只表示「申请已被处理」，
 * 即使 `allow-once` 也不表示命令已执行（角色须原样重试）。
 */
export type ShellEscalationFn = (
  input: { command: string; argv: string[]; necessity?: string },
  signal?: AbortSignal,
) => Promise<{ ok: boolean; message: string; state?: string }>;

/** 客户升级授权（只由应用在卡片回包后创建；角色不可自报）。 */
export interface ShellGrant {
  scope: "once" | "session";
  requestId: string;
  operatorId?: string;
}

export interface OperatorPrompt {
  command: string;
  argv: string[];
  cwd: string;
  toolCallId: string;

  reason?: string;

  /**
   * 审核入口（2026-11-08 方案 P1.3 §2.5.2，加法；桌面卡面显示「前台命令 / 后台任务」）。
   * 缺省按 `run_shell` 兼容旧调用；判定仍以编排审核链的 `entry` 为准，不信任渲染/模型输入。
   */
  entry?: "run_shell" | "start_background_task";
  /** 会话角色 id（应用注入；审计/展示关联，roleId 仍以会话闭包为准，不信任渲染侧）。 */
  roleId?: string;
  /**
   * 受保护项目标识（仅展示「受保护项目：非只读操作需审批并审计」；**不参与判定**，判定以真实装配为准）。
   */
  protectedScope?: boolean;

  /** 客户本人确认标记（旧口径；2026-10-29 客户口径修正后由守卫不再设置，保留兼容）。 */
  manualOnly?: boolean;
  /** 脚本内容审查上下文（不透明执行类；随判断请求交给 judge）。 */
  approvalContext?: ShellApprovalContext;
  readonly acceptanceEnvironmentScope?: AcceptanceEnvironmentReviewScope;
  readonly acceptanceWorkspaceScope?: AcceptanceWorkspaceReviewScope;
}

export type OperatorOutcome =
  | { outcome: "allow"; operatorId?: string; judge?: ShellJudgeAudit }
  | { outcome: "deny"; operatorId?: string; reason?: string; judge?: ShellJudgeAudit }
  | { outcome: "unavailable"; reason?: string };

export type OperatorChannelFn = (
  prompt: OperatorPrompt,
) => Promise<OperatorOutcome | null | undefined> | OperatorOutcome | null | undefined;

export type FinalizeStatus =
  | "completed"
  | "declined"
  | "unavailable"
  | "not-genesis"
  | "nothing-to-pin"
  | "blocked";

export interface FinalizeResult {
  ok: boolean;
  status?: FinalizeStatus;
  message?: string;
  reason?: string;
  wrote: string[];
  pins: PinEntry[];
  roles: string[];
  projectJsonRel: string;
  manifestRel: string;
}

// —————————————— 治理三权协作（Rapporteur / Nominator / Convener）中立形状 ——————————————
//
// 依据：PM 评审《治理三权分立——项目管理评审与 V1 拆发》（2026-10-17，
// `角色卡/项目管理/docs/design/2026-10-17_design_governance-trio-review.md`）§5.8/§6.3。
// 本模块**只定义中立形状**：归属标识、卡片种类与载荷。D 批已撤除治理 gate/flow 机器与账本；
// 应用只按客户卡与任务/申请上下文裁决，本层不实现任何判定、不读写账本、不改变任何写权。
//
// **缺席＝旧形状**：下列字段全部可选；旧调用不带元数据时零行为变化，且缺席的
// flowId/stepId/cardKind **不能**解锁任何治理动作（只认应用签发的客户决定与申请上下文）。

/**
 * 治理流程/步骤标识的 slug 形状（评审 §5.8；2026-10-22 客户确认收紧，设计
 * `角色卡/项目管理/docs/design/2026-10-22_design_governance-slug-no-trailing-hyphen.md` §2.1）：
 * `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$` —— 2–64 位，首尾均为小写字母/数字，内部可含连字符
 * （连续连字符仍允许），禁止首/尾连字符。工具层按此校验，不猜测、不截断。
 */
export const GOVERNANCE_SLUG_PATTERN = "^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$";

/** 治理流程 id（slug；只作标识，不表达权限）。 */
export type GovernanceFlowId = string;

/** 治理流程内步骤 id（slug；与 flowId 一起构成派发去重键，评审 §6.3-5）。 */
export type GovernanceStepId = string;

/** 流程标识对（stepId 语义上从属于 flow；两者均缺席＝旧调用形状）。 */
export interface GovernanceFlowMetadata {
  flowId?: GovernanceFlowId;
  stepId?: GovernanceStepId;
}

/**
 * `request_choice` 允许的治理卡片种类（评审 §5.8）。
 * `intent-confirm`（2026-10-18 客户拍板）：主理在意图交接前发给客户的
 * **需求确认卡**，选项 id 固定 `confirm`/`revise`。**2026-10-20 客户新要求「勾了替我决策就不用我管」**：
 * 该卡纳入 `decision` 组，判断 agent 可代批 `confirm`；`revise` 仍交回客户/发起角色（不替客户修改）。
 * `decision`（2026-10-26 客户要求）：**材料性选择卡**——主理发现材料性选择（如演示/验收证据方式、
 * 范围、标准/契约偏离、成本或客户可见行为）时**不自行决定**，交统筹（Steward）发本卡；卡内**恰有一个**
 * `recommended: true` 推荐项（校验在应用/角色侧）。**独立于提案/任命/验收**：不触发门禁、不触发验收，
 * 也不等于验收/客户批准；纳入 `decision` 组——客户开启「替我决策」时判断 agent 默认选推荐项。
 */
export type GovernanceChoiceCardKind = "proposal" | "appointment" | "acceptance" | "intent-confirm" | "decision";

/**
 * `request_confirmation` 允许的治理卡片种类（D 批：仅保留 `appointment-write`，用于 `角色卡/**`
 * 写入的审批 + 结构校验；通用写卡已删除）。
 */
export type GovernanceConfirmCardKind = "appointment-write";

/**
 * 应用自有、**不进入通用判断分组**的治理卡种（2026-11-04 trunk-amendment C1b；PM 复审 §4.5 F2）：
 * - `stable-write` = P1.6 §4.5.1 的 stable 文件（workflow）轻量写入确认卡，项目级、无 flowId；
 * - `merge-main`（2026-11-10 T3 两条固定工作流路径；v1.3 §8.4 / B1 AC-14）= A13/B4 高风险
 *   **合并 main** 确认卡：应用构造，preview 必含 workflowId/flowId、main base OID、branch tip OID、
 *   变更文件数、diff stat、合并方式与高风险提示，合并由应用执行。旧线继续要求客户本人确认。
 * - `workflow-start` = 幕僚选用定版定义后，由应用呈现的流程启用选择卡。
 * - `document-revision` = 应用绑定原依据和修订候选后呈现的确认卡。
 * - `workflow-blocked-scope` = 应用绑定当期阻塞和批准依据后呈现的处置选项。
 * - `execution-contract` = 应用核验并锁定 Planner 原件后呈现的执行契约签署卡。
 * 持久流程卡可由应用提供独立的有界幕僚决策上下文。应用自有卡均不可经
 * `request_choice`/`request_confirmation` 构造，且 `governanceCardGroup(...)` 返回 `undefined`。
 */
export type AppOwnedGovernanceCardKind = "stable-write" | "merge-main" | "workflow-start" | "document-revision" | "workflow-blocked-scope" | "execution-contract";

/** 应用自有、非判断分组的卡种清单（与 `GOVERNANCE_CARD_GROUP` 键集互斥；`GOVERNANCE_CARD_KINDS` 派生来源）。 */
export const GOVERNANCE_APP_OWNED_CARD_KINDS: readonly AppOwnedGovernanceCardKind[] = Object.freeze([
  "stable-write", "merge-main", "workflow-start", "document-revision", "workflow-blocked-scope", "execution-contract",
]);

/**
 * 治理决定卡种类（两交互工具的并集；非法/缺席不能解锁任何治理门禁）。
 * `"download"`（2026-11-04 下载申请）是**应用自有 confirm 种**：只由 `request_download`
 * 能力路径构造，**不是** `request_confirmation` 可发卡种——`GovernanceConfirmCardKind`
 * 仍只有 `appointment-write`，`CONFIRM_CARD_KINDS` 字面量不动；工具层拒绝以
 * `cardKind:"download"` 调用 `request_confirmation`（结构测试 AC-23）。
 * `stable-write`（2026-11-04 trunk-amendment C1b）同属应用自有卡：只由 stable-write-runtime
 * 构造，`governanceCardGroup("stable-write") === undefined` ⇒ 永不判断/代选；
 * `merge-main`（2026-11-10 T3 两条固定工作流路径；v1.3 §8.4）同属应用自有非判断卡：只由应用合并
 * 通道构造，`governanceCardGroup("merge-main") === undefined`；
 * 账本 cardKind 白名单见 `GOVERNANCE_CARD_KINDS`。
 */
export type GovernanceCardKind =
  | GovernanceChoiceCardKind
  | GovernanceConfirmCardKind
  | "download"
  | AppOwnedGovernanceCardKind;

// —————————————— 治理卡判断 agent 分组（「替我审批」/「替我决策」）单一来源 ——————————————
//
// 依据：PM 评审《「替我审批」/「替我决策」双开关——项目管理评审与 V1 拆发》§3.1/§六。
// `cardKind → group` **只允许这一份实现**（桌面包、编排、测试、UI 全部读这里；不得再写第二张映射表）。
// 组只表达「哪一类卡由哪个开关代批」，不表达任何权限；approval 组可 `deny`（写卡不合规退回重做），
// decision 组正向代批，`manual` 由桌面作为返工原因回投发起角色（见 `GovernanceJudgeOutcome`）。

/** 治理卡判断开关分组：`approval`＝shell＋写盘族；`decision`＝提案/任命/验收/需求确认/材料性选择。 */
export type GovernanceJudgeGroup = "approval" | "decision";

/**
 * 卡片种类 → 开关分组（冻结；新增**判断**卡种必须回到评审更新本表；
 * app-owned 非判断卡种（如 `stable-write`）不进本表，只进 `GOVERNANCE_CARD_KINDS` 白名单）。
 *
 * **`intent-confirm`**：2026-10-18 客户曾拍板「需求确认卡由客户本人回答、判断 agent 永不介入」；
 * **2026-10-20 客户新要求「勾了替我决策就不用我管」**推翻该口径——需求确认卡纳入 `decision` 组，
 * 判断 agent 可在开关开启时代批 `confirm`（`revise` 仍交回客户/发起角色）。此处是唯一映射来源。
 *
 * **`decision`（材料性选择，2026-10-26 客户要求）**：纳入 `decision` 组，客户开启「替我决策」时
 * 判断 agent 默认选卡内**唯一** `recommended: true` 的推荐项。组只表达开关分组，**不表达权限**——
 * decision 卡独立于提案/任命/验收，不触发门禁/验收，也不构成客户批准。
 */
export const GOVERNANCE_CARD_GROUP: Readonly<Partial<Record<GovernanceCardKind, GovernanceJudgeGroup>>> = Object.freeze({
  "appointment-write": "approval",
  // 2026-11-04 下载申请：应用自有 confirm 种，归 approval 组（「替我审批」开关）；
  // 不是 `request_confirmation` 卡种。账本 cardKind 白名单见 `GOVERNANCE_CARD_KINDS`（含本键）。
  download: "approval",
  proposal: "decision",
  appointment: "decision",
  acceptance: "decision",
  "intent-confirm": "decision",
  decision: "decision",
  // 2026-11-04 trunk-amendment C1b：`stable-write`（应用自有 stable 写入确认卡）**故意不在此表**——
  // app-owned、客户本人，永不判断/代选（`governanceCardGroup("stable-write") === undefined`）。
  // 2026-11-10 T3：`merge-main`（高风险合并 main 确认卡）同样**故意不在此表**——必须客户本人
  // approve/reject，judge 不可代批（协调方决策 #4）。
  // 账本 cardKind 白名单已拆分为 `GOVERNANCE_CARD_KINDS`（本表键集 + app-owned 非判断卡种）。
});

/**
 * 卡片种类所属开关分组。`undefined`/未知 ⇒ `undefined` ⇒ **永不判断**。
 * `intent-confirm` 自 2026-10-20 起纳入 `decision` 组（客户「勾了替我决策就不用我管」）。
 * 运行时入参可能来自不可信调用方，故除类型外再做一次自有键检查。
 */
export function governanceCardGroup(kind: GovernanceCardKind | undefined): GovernanceJudgeGroup | undefined {
  if (kind === undefined || typeof kind !== "string") return undefined;
  return Object.prototype.hasOwnProperty.call(GOVERNANCE_CARD_GROUP, kind) ? GOVERNANCE_CARD_GROUP[kind] : undefined;
}

/**
 * 账本 `cardKind` 白名单单一来源（2026-11-04 trunk-amendment C1b；PM 复审 §4.5 F2）：
 * 判断分组键集 + app-owned 非判断卡种（**派生**，不手抄复制，避免白名单与分组表漂移）。
 * 编排 C2a 的 `isGovernanceCardKind` 改读本白名单（S3 同批）；桌面 D1/U1 只消费冻结 token。
 * 本白名单**不表达权限**：`stable-write`/`merge-main` 虽在白名单内，但不在 `GOVERNANCE_CARD_GROUP`
 * ⇒ `governanceCardGroup(kind) === undefined` ⇒ 永不判断/代选。
 */
export const GOVERNANCE_CARD_KINDS: readonly GovernanceCardKind[] = Object.freeze([
  ...(Object.keys(GOVERNANCE_CARD_GROUP) as GovernanceCardKind[]),
  ...GOVERNANCE_APP_OWNED_CARD_KINDS,
]);

/** 客户交互卡的治理元数据：并入 `CustomerInputRequest`（供桌面卡片显示）与 `CustomerInputMetadata`（供账本分类）。 */
export interface GovernanceCardMetadata extends GovernanceFlowMetadata {
  cardKind?: GovernanceCardKind;
  /**
   * C 批（2026-10-28）：**应用自有申请/决策卡**（不是角色模型发起）。仅应用侧可设置；decision 卡校验
   * 据此放行，不扩大 `DECISION_CARD_ALLOWED_ROLES`。角色工具载荷即使夹带本字段也不得获得额外权限
   * （工具层不读取/不转发；应用侧入口自行构造）。
   */
  application?: true;
  /** 应用自有申请的发起来源（通常为 `"application"`；仅审计/展示，不构成角色身份）。 */
  sourceRoleId?: string;
}

/** 提案卡固定选项 id（评审 §5.8；非标准 id → 账本 `unclassified`，门禁拒绝并提示重发）。 */
export type GovernanceProposalOptionId = "accept" | "accept-quick" | "revise" | "reject";

/** 验收卡固定选项 id（评审 §5.8）。 */
export type GovernanceAcceptanceOptionId = "accept" | "reject";

/** 提案版本（评审 §6.3-3：一个提案最多 v2）。 */
export type GovernanceProposalVersion = 1 | 2;

export interface CustomerInputOption {

  id: string;

  label: string;

  description?: string;

  /**
   * `decision`（材料性选择）卡的推荐项标记（2026-10-26 客户要求）：每张 decision 卡**至多一个**
   * `recommended: true`（decision 卡整体要求**恰有一个**）；客户开启「替我决策」时判断 agent
   * 默认选推荐项。类型层只提供字段——推荐项数量等校验在应用/角色侧完成，本层不代选、不补默认值。
   */
  recommended?: boolean;
}

/** One frozen A6 question with answers pointing at this card's existing choice options. */
export interface ProposalDecisionQuestion {
  id: string;
  label: string;
  required: boolean;
  optionIds: readonly string[];
}

/** Canonical JSON hashed by the workflow and the tool receipt verifier. */
export function proposalDecisionAnswerPayload(id: string, value: DurableProposalDecisionValue): string {
  return JSON.stringify([id, value]);
}

export function proposalDecisionChoicePayload(values: Readonly<Record<string, DurableProposalDecisionValue>>): string {
  const ordered = Object.entries(values).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return JSON.stringify(ordered);
}

/** Validates one choice per question and preserves frozen order for the recorded decision. */
export function normalizeProposalQuestionSelection(
  questions: readonly ProposalDecisionQuestion[], selected: readonly string[],
): string[] | undefined {
  const [action] = selected;
  if (action === "revise" || action === "reject") return selected.length === 1 ? [action] : undefined;
  if (action !== "accept") return undefined;
  const answers = new Set(selected.slice(1));
  if (answers.size !== selected.length - 1) return undefined;
  const ordered: string[] = [action];
  for (const question of questions) {
    const chosen = question.optionIds.filter(id => answers.delete(id));
    if (chosen.length > 1 || (question.required && chosen.length === 0)) return undefined;
    ordered.push(...chosen);
  }
  return answers.size === 0 ? ordered : undefined;
}

/**
 * 客户交互卡的勾选项（2026-11-04 trunk-amendment C1 加法；依据 PM 复审 F1 裁决）：
 * 对象数组 `{id, label, required}`——不是 `string[]`。`id` 词表由桌面/文案层定义，
 * Model 不枚举；D1 透传并在结算时按 `required` 校验，U1 按对象数组渲染。
 * 缺席 = 旧卡（零行为变化）。
 */
export interface CustomerInputAcknowledgement {
  id: string;
  label: string;
  required: boolean;
}

export type CustomerInputRequest = (
  | {
      kind: "confirm";

      title: string;

      preview?: string;

      detail?: string;

      /**
       * 确认后将**实际写入**的精确项目相对文件路径（2026-10-18 真机修复：预览里既引用大量路径又声明写入目标时，
       * 文本提取无法区分 ⇒ 判断回落）。给出时是写入目标的权威清单（逐文件、≤64 项、posix 化、不得含仅引用的文件）；
       * 缺席＝旧卡（沿用预览文本提取），零行为变化。
       */
      paths?: string[];
    }
  | {
      kind: "choice";
      title: string;
      question?: string;
      options: CustomerInputOption[];

      multiple?: boolean;
      /** Issued by the application for a frozen grouped A6 proposal. */
      proposalQuestions?: readonly ProposalDecisionQuestion[];
      preview?: string;
    }
) &
  GovernanceCardMetadata & {
    /**
     * 卡片勾选项（P1.6 AC-18；2026-11-04 C1 加法）：客户必须逐项确认的结构化清单
     * （如修正案逐项确认/边界扩大）。可选；缺席＝旧卡。
     */
    acknowledgments?: CustomerInputAcknowledgement[];
  };

/**
 * 客户输入结算结果。`operatorId` 前缀是工具回执分流依据（2026-10-25）：`judge:<engine>` = 判断
 * agent 代批；`system:<机制>` = 系统裁决（如 `system:write-preauthorization` 边界内写入预授权，
 * **不是客户手批**，也不是判断代批）；其余/缺席 = 客户或旧通道来源（既有语义逐字不变）。
 */
export type CustomerInputOutcome =
  | {
      outcome: "answered";
      actionSource?: DirectActionSource;
      /** The application projects a committed concrete A6 choice onto the initiating card's accept option. */
      durableProposalSelection?: {
        readonly requestId: string;
        readonly baseDigest: string;
        readonly selectedOptionId: string;
        readonly decisionValues: Readonly<Record<string, string | number | boolean>>;
        /** Actual grouped approval action and answer IDs; omitted on frozen combination cards. */
        readonly selectedOptionIds?: readonly string[];
      };
      /** Host-observed domain apply result, independent of the retained choice. Not approval or later write authority. */
      intentConfirmation?: { status: "committed" | "pending-recovery"; code?: string; message?: string };
      value: { confirmed?: boolean; selected?: string[] };
      /**
       * 已勾选的 acknowledgment id（2026-11-04 C1 加法；对应
       * `CustomerInputRequest.acknowledgments`）。仅 answered 分支；缺席＝旧卡/无勾选项。
       * `declined`/`unavailable` 不带本字段。
       */
      acknowledged?: string[];
      operatorId?: string;
      /**
       * 应用生成的裁决 id（`decision-<requestId>`；2026-10-29 方案 v2.1 §5.4/M4）：仅 application 层
       * 在写入 `request.resolved` 后回填；工具回执据此把 decisionId 交给模型（appointment-write 凭据）。
       * 模型不得自报。
       */
      decisionId?: string;
      /**
       * 2026-11-03（客户授权平面 A1 加法）：仅**决策指令**导致的 `answered` 结算出现；`operatorId` 由
       * 应用写 `directive:<id>`。`scope` 不入本字段（W-2 冻结为 `{id, action}`）。
       */
      directive?: { id: string; action: "select-recommended" | "select-option" | "reject" };
      /**
       * 判断 agent 代批的审计归因（2026-10-18 双开关评审 §6.1/§四）：只有 `approve` 结算时才出现；
       * 客户手批不带本字段（仍是 `decisionEvidence.kind:"customer-input"`）。`declined`/`unavailable` 不加。
       */
      judge?: GovernanceJudgeAudit;
    }
  | {
      outcome: "declined";
      actionSource?: DirectActionSource;
      operatorId?: string;
      reason?: string;
      decisionId?: string;
      /**
       * 2026-11-03（客户授权平面 A1 加法）：仅**决策指令**导致的 `declined` 结算出现；
       * `operatorId` 由应用写 `directive:<id>`。`unavailable` 分支不加。
       */
      directive?: { id: string; action: "select-recommended" | "select-option" | "reject" };
      /**
       * 卡片**从未呈现给客户**（2026-10-22 无效治理卡守卫设计 §4.6）：应用在触达客户通道之前
       * 拒绝发卡（如治理角色缺 `flowId`/`cardKind`）时置位。可选、向后兼容——既有 `declined`
       * 生产者（客户拒绝、判断 manual 退回、通道故障等）不设置，下游文案逐字不变。
       * 工具处理器据此区分「系统拒绝发卡」与「客户拒绝」：不得回报「未获客户同意」。
       */
      notPresented?: true;
    }
  | { outcome: "unavailable"; reason?: string };

/** Captured at invocation. Issuers must reject late consent when this original signal is aborted. */
export type EvidenceAcPriority = "P0" | "P1" | "P2" | "P3";

/** 验收事实（3.4）：priority 由应用从 criteria 派生；角色不可自报。 */
export interface AcceptanceFact {
  acId: string;
  priority: EvidenceAcPriority;
  artifact?: string;
  metaPath?: string;
  valid: boolean;
  unverified: boolean;
  legacy: boolean;
  mismatch: string[];
}

/** criteria 显式引用（path+sha256+version；禁止 latest）。 */
export interface CriteriaRef {
  path: string;
  sha256: string;
  version: number;
}

export interface EvidenceCheckInput {
  artifact: string;
  metaPath?: string;
  acId?: string;
  criteriaRef?: CriteriaRef;
}
export type EvidenceCheckFn = (
  input: EvidenceCheckInput,
  metadata?: { roleId?: string; turnId?: string; runtime?: RuntimeKind },
) => string | null | undefined | void | Promise<string | null | undefined | void>;

export interface CustomerInputMetadata {
  signal?: AbortSignal;
  turnId?: string;
  roleId?: string;
  runtime?: RuntimeKind;
  /** Original handler call identity for presentation only; missing legacy IDs stay missing. */
  toolCallId?: string;
  /** 治理流程元数据（评审 §5.8）：仅当工具入参显式给出时透传；缺席＝旧形状，且不能解锁任何治理门禁。 */
  flowId?: GovernanceFlowId;
  stepId?: GovernanceStepId;
  cardKind?: GovernanceCardKind;
  /** C 批：申请归属键（`flowId|intentId|taskId` 至少一个；工具入参显式给出时透传）。 */
  intentId?: string;
  taskId?: string;
  /** 2026-10-29（v2.8/R8）：卡片/验收引用的模块 id（文件夹地址由应用从名单派生）。 */
  moduleId?: string;
  /** v2.20：模块路径数组（普通模块单元素；固定模块多路径）。 */
  modulePaths?: string[];
  /**
   * C 批：`appointment-write` 的目标项目角色与 D3 决定 id（方案 §6.4.1/R2）。
   * 应用只把它们用于**校验**（目标非内置、路径位于 `角色卡/<targetRoleId>/`、D3 `request.resolved`
   * 的 `decisionId/targetRoleIds/intentId|taskId` 一致）；不因字段本身获得任何写权。
   */
  targetRoleId?: string;
  decisionId?: string;
  /**
   * 2026-10-29（方案 v2.1 §5.4，F3）：D3（appointment 招人决定）对应的名单版本与名单文件字节 sha256。
   * 应用在 D3 resolved 时写入 `request.resolved`；appointment-write 校验时要求与**当前最新名单**一致
   * （名单已变 ⇒ 旧 D3 作废）。模型不可自报——仅应用/测试注入。
   */
  rosterVersion?: number;
  rosterSha256?: string;
  /**
   * 确认卡显式给出的**实际写入路径**（2026-10-18 真机修复）：仅当工具入参 `paths` 合法时透传；
   * 项目相对、逐文件、posix 化、≤64 项。缺席＝旧卡（由预览文本提取，零行为变化）。
   */
  paths?: string[];
  /**
   * 治理卡判断上下文（2026-10-18 双开关评审 §5.2）：**唯一计算点**是编排 `run-role.ts::governedInput`
   * （paths/写根/禁写/物证/推荐集/账本事实）；桌面只消费、不重算、不读 `.ans`。
   * 缺席＝旧调用零变化；出现 `unavailableReason` 时判断必须回落 `manual`。
   */
  judgeContext?: GovernanceJudgeContext;
  /** 3.4：验收 criteria 显式引用（应用/任务注入；缺失 ⇒ criteria-version-unresolved）。 */
  criteriaRef?: CriteriaRef;
  /** 3.4：验收事实（priority 由应用派生）。 */
  acceptanceFacts?: AcceptanceFact[];
}

export type CustomerInputFn = (
  req: CustomerInputRequest,
  metadata?: CustomerInputMetadata,
) => Promise<CustomerInputOutcome | null | undefined> | CustomerInputOutcome | null | undefined;

export interface ReportHandbackPayload {

  status: "completed" | "blocked";

  summary: string;

  evidence?: string[];
}

export interface ReportHandbackReceipt {
  state?:"accepted-memory";
  ok: boolean;
  message?: string;
}

export interface ReportHandbackMetadata {
  turnId: string;
  roleId?: string;
  runtime?: RuntimeKind;
}

export type ReportHandbackFn = (
  report: ReportHandbackPayload,
  metadata?: ReportHandbackMetadata,
) =>
  | ReportHandbackReceipt
  | null
  | undefined
  | void
  | Promise<ReportHandbackReceipt | null | undefined | void>;

// —————————————— B 批：任务/汇报主干与最小状态（2026-10-28） ——————————————
//
// 形状单一来源＝本模块：`tasks.jsonl` 事件、每角色运行日志条目、星形派发载荷扩展与
// `role_activity_log` 能力。编排 `task-state.ts`/`role-log.ts` 只按这些形状读写；
// 桌面窗口只接线、运行时核心只声明工具面——任一层不得另立第二份字段名。

/** 任务副作用分类（B-08）：幕僚声明，应用**只升不降**校验。 */
export type TaskSideEffect = "read-only" | "docs" | "code" | "external" | "destructive" | "unknown";

/** `task.reported` 的工作结果状态（B-05；内部 `completed` 落盘为 `done`）。 */
export type TaskReportStatus = "done" | "blocked" | "failed";

/** 任务收口结论（B-03）。 */
export type TaskClosedOutcome = "accepted" | "rework" | "rejected";

/** 重派安全结论（B-08）：仅 `safe` 允许自动重派。 */
export type TaskRedispatchSafety = "safe" | "unsafe" | "needs-review";

/** 所有任务事件的公共字段（`v=1`；时间 ISO 8601；坏行读取侧跳过并记日志）。 */
export interface TaskStateEventBase {
  v: 1;
  at: string;
}

/** Host-authored chief work origin; neither a parent Task nor authorization. The owner verifies the actual turn/report. */
export interface TaskWorkSourceRef {
  kind: "chief-customer-turn" | "chief-creator-report";
  sourceId: string;
  path: string;
  sha256: string;
}

/** Pure persisted shape only. The owner verifies bytes, actual turn or creator-report, flow and current basis. */
export function isTaskWorkSourceRef(value: unknown): value is TaskWorkSourceRef {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  const fields = ["kind", "sourceId", "path", "sha256"];
  return Object.keys(ref).length === fields.length && fields.every(field => Object.hasOwn(ref, field))
    && (ref.kind === "chief-customer-turn" || ref.kind === "chief-creator-report")
    && typeof ref.sourceId === "string" && ref.sourceId.length === 76 && /^init-source-[a-f0-9]{64}$/.test(ref.sourceId)
    && ref.path === `.ans/trunk/initialization-sources/${ref.sourceId}.json`
    && typeof ref.sha256 === "string" && ref.sha256.length === 64 && /^[a-f0-9]{64}$/i.test(ref.sha256);
}

/** Host-derived assigned-parent reference. This is neither a customer source nor a dispatch/permission grant. */
export interface TaskParentRef {
  kind: "assigned-task";
  taskId: string;
  ledgerSha256: string;
}
/** Shape only; the owner must read/CAS the actual parent assignment, flow, run and open state. */
export function isTaskParentRef(value: unknown): value is TaskParentRef {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return Object.keys(ref).length === 3 && ["kind", "taskId", "ledgerSha256"].every(key => Object.hasOwn(ref, key))
    && ref.kind === "assigned-task" && typeof ref.taskId === "string" && ref.taskId.length > 0 && ref.taskId.trim() === ref.taskId
    && !/[\u0000-\u001f\u007f]/.test(ref.taskId)
    && typeof ref.ledgerSha256 === "string" && ref.ledgerSha256.length === 64 && /^[a-f0-9]{64}$/i.test(ref.ledgerSha256);
}

/** Host-bound immutable review material; shape alone proves neither origin nor a review verdict. */
export interface TaskReviewBasisRef {
  kind: "git-candidate-review";
  candidateOperationId: string;
  candidate: GitOid;
  criteria: GitEvidenceRef[];
}
/** Model may name an expected read-only target. The host must resolve and authorize the actual review. */
export interface DispatchTaskReviewTarget { operationId: string; candidate: GitOid }
export const TASK_HUB_ROUTING = "chief-hub-v1" as const;
export type TaskHubRouting = typeof TASK_HUB_ROUTING;
/** Independent business target, never a creation parent or proof of a passed review. Host-issued only. */
export interface TaskReviewControllerRef {
  kind: "convener-controller";
  taskId: string;
  flowId: string;
  runId: string;
  reviewBasisRef: TaskReviewBasisRef;
}
/** Chief's expected existing controller/review-close target. The host still resolves every actual record. */
export interface DispatchTaskResumeController {
  taskId: string;
  flowId: string;
  runId: string;
  reviewTaskId: string;
  reviewCloseOperationId: string;
}
function reviewKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function reviewOperationId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 500 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function reviewOid(value: unknown): value is GitOid {
  return reviewKeys(value, ["objectFormat", "hex"]) && isGitOid(value) && value.hex.length === (value.objectFormat === "sha1" ? 40 : 64);
}
export function isDispatchTaskReviewTarget(value: unknown): value is DispatchTaskReviewTarget {
  return reviewKeys(value, ["operationId", "candidate"]) && reviewOperationId(value.operationId) && reviewOid(value.candidate);
}
/** Exact four fields, 1..16 distinct object/path references, full OIDs and literal paths only. No I/O/authentication. */
export function isTaskReviewBasisRef(value: unknown): value is TaskReviewBasisRef {
  if (!reviewKeys(value, ["kind", "candidateOperationId", "candidate", "criteria"]) || value.kind !== "git-candidate-review"
    || !reviewOperationId(value.candidateOperationId) || !reviewOid(value.candidate)
    || !Array.isArray(value.criteria) || value.criteria.length < 1 || value.criteria.length > 16) return false;
  const refs = new Set<string>();
  return value.criteria.every(ref => {
    if (!reviewKeys(ref, ["oid", "path", "sha256"]) || !reviewOid(ref.oid) || !isGitLiteralPath(ref.path)
      || ref.path.length > 500 || typeof ref.sha256 !== "string" || ref.sha256.length !== 64 || !/^[a-f0-9]{64}$/i.test(ref.sha256)) return false;
    const key = `${ref.oid.objectFormat}:${ref.oid.hex.toLowerCase()}:${ref.path}`;
    if (refs.has(key)) return false;
    refs.add(key); return true;
  });
}
export function isTaskHubRouting(value: unknown): value is TaskHubRouting { return value === TASK_HUB_ROUTING; }
export function isTaskReviewControllerRef(value: unknown): value is TaskReviewControllerRef {
  return reviewKeys(value, ["kind", "taskId", "flowId", "runId", "reviewBasisRef"]) && value.kind === "convener-controller"
    && [value.taskId, value.flowId, value.runId].every(reviewOperationId) && isTaskReviewBasisRef(value.reviewBasisRef);
}
export function isDispatchTaskResumeController(value: unknown): value is DispatchTaskResumeController {
  return reviewKeys(value, ["taskId", "flowId", "runId", "reviewTaskId", "reviewCloseOperationId"])
    && [value.taskId, value.flowId, value.runId, value.reviewTaskId, value.reviewCloseOperationId].every(reviewOperationId);
}

export interface TaskCreatedEvent extends TaskStateEventBase {
  kind: "task.created";
  taskId: string;
  flowId?: string;
  /**
   * 2026-10-29（方案 v2.1 §5.4，F2/F3）：任务创建者——幕僚派发主链 / 运营派发实现任务。
   * 报告按本字段路由回创建者（M9）。
   */
  from: "chief" | "convener";
  to: string;
  text: string;
  expectedOutput?: string;
  requestedEvidence?: string[];
  /** Host-only work origin; absent on historical tasks. Never model-supplied approval or parentTaskId. */
  workSourceRef?: TaskWorkSourceRef;
  /** Host-only reference to the actual assigned ledger parent; absent on legacy/top-level customer tasks. */
  parentTaskRef?: TaskParentRef;
  /** Application-produced exact Git candidate/criteria references; absent on historical tasks. */
  reviewBasisRef?: TaskReviewBasisRef;
  /** New host-created Hub tasks only. Absence preserves the original historical creator/parent semantics. */
  hubRouting?: TaskHubRouting;
  /** Only final review tasks carry this separate actual controller/candidate/criteria association. */
  reviewControllerRef?: TaskReviewControllerRef;
  sideEffect: TaskSideEffect;
  /** 必填：同键视为同一任务（重派沿用原键，任务 id 另给）。 */
  idempotencyKey: string;
  /**
   * 2026-10-29（方案 v2.1 §5.4，F3）：治理步骤 id（小写 slug）。幕僚→运营的交付任务固定
   * `"project-handoff"`（M6/M7 的机械前置依据）。旧记录无此字段（兼容读取）。
   */
  stepId?: string;
  /** 2026-10-29（v2.6/R2）：任务模块归属（模块 id + 名单文件夹地址）；旧记录无此字段（兼容读取）。 */
  moduleId?: string;
  moduleDirectory?: string;
  /** v2.20：模块路径数组（普通模块单元素；固定模块可多路径）。 */
  modulePaths?: string[];
  /** 2026-10-30（方案 v3 §3.1）：run 锚点；run 内项目任务（含 M1/M2/M3）必填，全局/legacy 可空。 */
  runId?: string;
  runState?: "draft" | "pinned" | "legacy";
  runStage?: string;
  /**
   * T3（2026-11-10 两条固定工作流路径，v1.3 §7.1）：fixed 工作流绑定。workflowId 存在即豁免
   * runId/runState（fixed 任务不带 run）；无 workflowId 的旧 run-required 规则逐字保留（判定在编排
   * task-state，不在本模块）。旧事件无这些字段（兼容读取）。
   */
  workflowId?: string;
  /** fixed 阶段（A1–A13 含 A12a/A12b；B1–B4）。 */
  stage?: WorkflowStage;
  /** fixed 任务种类：`"stage-request"`＝幕僚→运营的产线调度请求；普通生产任务缺省。 */
  taskKind?: "stage-request" | string;
  /** fixed 路径（A/B）；首次 stage-request 写入，后续可省略（从账本解析）。 */
  workflowPath?: WorkflowPath;
}

export interface TaskDeliveredEvent extends TaskStateEventBase {
  kind: "task.delivered";
  taskId: string;
  to: string;
  sessionId?: string;
}

export interface TaskReportedEvent extends TaskStateEventBase {
  kind: "task.reported";
  taskId: string;
  from: string;
  status: TaskReportStatus;
  /** 单行摘要，≤200 字（写入侧截断并标注）。 */
  summary: string;
  evidence?: string[];
  turnId?: string;
}

export interface TaskClosedEvent extends TaskStateEventBase {
  kind: "task.closed";
  taskId: string;
  /** 2026-10-29（方案 v2.1 §5.4，F2）：任务创建者收口自己的任务（chief / convener）。 */
  by: "chief" | "convener";
  outcome: TaskClosedOutcome;
  note?: string;
  /** Application-bound direct-close provenance; absent on historical events. */
  actionSource?: DirectActionSource;
  operationId?: string;
  eventId?: string;
}

export interface TaskRedispatchEvent extends TaskStateEventBase {
  kind: "task.redispatch";
  /** 重派产生的新任务 id。 */
  taskId: string;
  retryOf: string;
  to: string;
  reason: "stuck";
  safety: TaskRedispatchSafety;
}

/** 委派变更（可选；B 批只定义形状，不改变任何权限）。 */
export interface DelegationChangedEvent extends TaskStateEventBase {
  kind: "delegation.changed";
  roleId: string;
  from?: string;
  to?: string;
  reason?: string;
}

// —————————————— C 批：申请/决策/审批事件（2026-10-28；全部写 `.ans/state/tasks.jsonl`） ——————————————

/** `request.created`（C-03）：申请提交时立即落盘（应用已受理，不依赖是否呈现）。 */
export interface RequestCreatedEvent extends TaskStateEventBase {
  kind: "request.created";
  requestId: string;
  flowId?: string;
  /**
   * 2026-10-31（D3 卡种收口）：卡片种类。应用从 `request.cardKind` 原样落账（与既有事件字段同口径），
   * 不信任模型/判断 agent 自报。可选、向后兼容——旧事件无此字段。
   */
  cardKind?: GovernanceCardKind;
  intentId?: string;
  taskId?: string;
  /**
   * T3（2026-11-10，v1.3 §7.1）：fixed 卡绑定的文档引用（应用计算 path+字节 SHA-256；裁决事件一次写入，
   * 不由模型自报）。旧事件无此字段（兼容读取）。
   */
  documentRefs?: WorkflowDocumentRef[];
  /** T3：fixed 工作流/阶段绑定；旧事件无此字段（兼容读取）。 */
  workflowId?: string;
  stage?: WorkflowStage;
  sourceRoleId: string;
  title: string;
  context?: string;
  options: { id: string; label: string; recommended?: boolean }[];
  recommended?: string[];
}

/** `request.presented`（C-03）：`to` 如实区分客户卡/判断卡。 */
export interface RequestPresentedEvent extends TaskStateEventBase {
  kind: "request.presented";
  requestId: string;
  to: "customer" | "judge" | "chief";
}

/** `request.resolved`（C-03）：裁决/回落；judge 审计随行（不得写成客户本人）。 */
export interface RequestResolvedEvent extends TaskStateEventBase {
  kind: "request.resolved";
  requestId: string;
  decisionId?: string;
  /**
   * 2026-10-31（D3 卡种收口）：**仅 appointment（D3 招人）卡**的选中角色 id。
   * 其他 choice 卡的选中项写入 `selectedOptionIds`（仅审计，不得当作角色集）。
   * 旧事件可能无 `cardKind` 却写入了任意 choice 卡的选项（历史污染）；D3 读侧只接受
   * appointment 卡或带 `rosterVersion`/`rosterSha256` 戳的 legacy 记录。
   */
  targetRoleIds?: string[];
  /**
   * 2026-10-31：该裁决来自哪种卡。应用从 `request.cardKind` 原样落账，不信任模型/判断 agent 自报。
   * 可选、向后兼容——旧事件无此字段。
   */
  cardKind?: GovernanceCardKind;
  /**
   * 2026-10-31：非 appointment 的 choice 卡选中选项 id（仅供审计；不得被任何角色集消费）。
   */
  selectedOptionIds?: string[];
  intentId?: string;
  taskId?: string;
  /**
   * T3（2026-11-10，v1.3 §7.1）：fixed 卡绑定的文档引用（应用计算 path+字节 SHA-256；裁决时一次写入，
   * finalize 只校验不重写）。旧事件无此字段（兼容读取）。
   */
  documentRefs?: WorkflowDocumentRef[];
  /** T3：fixed 工作流/阶段绑定；旧事件无此字段（兼容读取）。 */
  workflowId?: string;
  stage?: WorkflowStage;
  /**
   * T3 B3.1（2026-11-10，v1.3 §8.3 / B1 AC-13）：fixed 任命卡（A10）裁决的**冻结来源字面戳**。
   * - 只允许冻结字面 `"stage-a10"`（不放宽其它值）；应用在写入 fixed appointment 决议时原样落账，
   *   不信任模型/判断 agent 自报。
   * - 旧事件/legacy 决议**无此字段**（兼容读取；不得把缺省当任何具体来源）。
   * - legacy D3 读取方不接受带此字段的 fixed 决议作为 D3 证据（隔离由桌面/编排的 roster 戳与
   *   workflowId 扫描实现；本字段只承载事实，不改变既有读取路径）。
   */
  source?: "stage-a10";
  /**
   * 2026-10-29（方案 v2.1 §5.4，F3）：仅 appointment（D3 招人）卡——名单 frontmatter `version` 与
   * 名单文件字节 sha256（应用计算，模型不可自报）。M11 用它判断旧 D3 是否仍对应最新名单。
   */
  rosterVersion?: number;
  rosterSha256?: string;
  /**
   * 2026-11-03（客户授权平面 Q9 A）：`"directive"` 表示客户事先记录的决策指令导致的结果
   * （**不是**客户本人点击，也不是 judge 代批）。旧事件无该值仍可读。
   */
  by: "judge" | "customer" | "directive" | "chief-delegated";
  actionSource?: DirectActionSource;
  operatorId?: string;
  /** 仅 `by === "directive"` 时由应用写入 `d-<seq>`；旧事件无该字段仍可读。 */
  directiveId?: string;
  choice: string;
  reason?: string;
  judge?: GovernanceJudgeAudit;
}

/**
 * D3/appointment 决定引用（2026-11-09 judge-delegated 单一实现，F11）：
 * customer/judge 用应用真实回填的 `decisionId`；chief-delegated 用 `requestId`；其他来源 `undefined`。
 * 调用方：apply-journal（prepareRoleActivation/prepareRoleDraftScope）、trunk-runtime、classify-shell
 * ——一律调用本函数，不得各自手写三元式。judge 的 `decisionId` 是应用生成值（`decision-<requestId>`），
 * 不是客户 decisionId，也不写入冻结记录。
 */
export function requestResolvedD3DecisionId(
  event: Extract<TaskStateEvent, { kind: "request.resolved" }>,
): string | undefined {
  const raw: unknown = event;
  if (raw === null || typeof raw !== "object") return undefined;
  if (event.by === "customer" || event.by === "judge") {
    return typeof event.decisionId === "string" && event.decisionId !== "" ? event.decisionId : undefined;
  }
  if (event.by === "chief-delegated") return event.requestId;
  return undefined;
}

/**
 * D3/appointment 的 judge 裁决校验（apply-journal / trunk-runtime / classify-shell 共用，唯一实现；F11/S1）。
 * 账本事件为裸 JSON.parse：任何非法形状（judge 为 null/非对象/缺字段、engine/reasonCode 空、
 * operatorId 与 engine 不符、actionSource/directiveId 混入、decisionId 非 `decision-<requestId>`、
 * group 与 cardKind 不自洽）一律 fail-closed、不抛错。
 * 卡种/名单约束（targetRoleIds/rosterVersion/rosterSha256 等）由各调用点既有校验保留。
 */
export function isJudgeD3Resolution(
  event: Extract<TaskStateEvent, { kind: "request.resolved" }>,
): boolean {
  const raw: unknown = event;
  if (raw === null || typeof raw !== "object") return false;
  if (event.by !== "judge") return false;
  const judge: unknown = event.judge;
  if (typeof judge !== "object" || judge === null) return false;
  const audit = judge as GovernanceJudgeAudit;
  // 账本为裸 JSON.parse：`engine` 的静态类型是 RuntimeKind 字面量联合，但运行时可能是任意值；
  // 经 unknown 局部量后做真实运行时校验（空串/非字符串 fail-closed），不做静态身份假设。
  const engine: unknown = audit.engine;
  if (typeof engine !== "string" || engine === "") return false;
  if (typeof audit.reasonCode !== "string" || audit.reasonCode === "") return false;
  if (typeof audit.cardKind !== "string" || typeof audit.group !== "string") return false;
  if (event.operatorId !== `judge:${engine}`) return false;
  if (event.actionSource !== undefined || event.directiveId !== undefined) return false;
  // requestId 缺失/空串必须 fail-closed（否则 `decision-undefined` 等畸形等值可绕过）。
  if (typeof event.requestId !== "string" || event.requestId === "") return false;
  if (typeof event.decisionId !== "string" || event.decisionId !== `decision-${event.requestId}`) return false;
  const group = governanceCardGroup(audit.cardKind);
  return group !== undefined && group === audit.group;
}

/** `request.notified`（C-03）：系统通知幕僚；按 `requestId+event` 去重。 */
export interface RequestNotifiedEvent extends TaskStateEventBase {
  kind: "request.notified";
  requestId: string;
  to: "chief";
  event: "created" | "presented" | "resolved";
}

/**
 * 未决申请作废原因（2026-11-02 加法扩展；读侧未校验 reason 的历史行为保持兼容）：
 * `restart`＝重启恢复；`superseded`＝新版本开发取代旧 flow；`initiator-aborted`＝发起轮次中止。
 */
export type RequestOrphanedReason = "restart" | "superseded" | "initiator-aborted";

/** `request.orphaned`（C-08）：重启时未决申请；原 tool call 已不存在，不自动执行原动作。 */
export interface RequestOrphanedEvent extends TaskStateEventBase {
  kind: "request.orphaned";
  requestId: string;
  reason: RequestOrphanedReason;
}

export interface ApprovalCreatedEvent extends TaskStateEventBase {
  kind: "approval.created";
  approvalId: string;
  sourceRoleId: string;
  approvalKind: "shell" | "appointment-write";
  summary: string;
  declaredPaths?: string[];
  commandHash?: string;
  toolCallId?: string;
  turnId?: string;
}

export interface ApprovalResolvedEvent extends TaskStateEventBase {
  kind: "approval.resolved";
  approvalId: string;
  by: "judge" | "customer";
  operatorId?: string;
  decision: string;
  reason?: string;
  judge?: GovernanceJudgeAudit;
}

export interface ApprovalExpiredEvent extends TaskStateEventBase {
  kind: "approval.expired";
  approvalId: string;
  reason: "restart" | "timeout" | "unavailable";
}

// —————————————— 全局任务状态/版本决策账本事件（2026-11-02；加法扩展，形状单一来源＝本模块） ——————————————
//
// 只加事件 kind/可选字段，不改既有事件形状；`TaskRecord`/`taskStatusOf` 不消费新事件（A1 重放跳过）。
// 视图/卡/请求/结果类型在 `./project-state.ts`（单向依赖：本模块 type-import 其枚举/常量，反向禁止）。

/** 幕僚/应用设置或清除当前 focus（不是机器事实；不改 run 状态/manifest）。 */
export interface ProjectFocusEvent extends TaskStateEventBase {
  kind: "project.focus";
  flowId?: string;
  runId?: string;
  note?: string;
  roleId: "chief" | "application";
  /** 仅 `roleId:"application"`（新版本开发执行后的自动切换）携带。 */
  sourceDecisionId?: string;
  /** true＝清除 focus（视图 `selectedBy:"none"`，不再自动派生）。 */
  cleared?: boolean;
}

/** 幕僚受控备注（阻塞/下一步）；按 `noteKey` 最新 active 生效。 */
export interface ProjectNoteEvent extends TaskStateEventBase {
  kind: "project.note";
  noteKey: string;
  noteKind: "blocker" | "next-step";
  text: string;
  refs?: string[];
  active: boolean;
  roleId: "chief";
}

/** 版本决策执行审计（append-only；同一 decisionId 取最新；不是内容/验收批准）。 */
export interface VersionDecisionEvent extends TaskStateEventBase {
  kind: "version.decision";
  schema: typeof VERSION_DECISION_SCHEMA;
  decisionId: string;
  requestId: string;
  /** 该 run/flow 的版本决策请求序号（含拒绝/中止；仅展示/审计）。 */
  attempt: number;
  flowId: string;
  runId?: string;
  action: VersionDecisionAction;
  recommendedBy: "chief";
  recommendedAction: VersionDecisionAction;
  decidedBy: VersionDecisionDecidedBy;
  operatorId?: string;
  /**
   * 2026-11-03（客户授权平面 Q9 A）：仅 `decidedBy === "directive"` 时由应用写入 `d-<seq>`；
   * 旧事件无该字段仍可读。
   */
  directiveId?: string;
  reason: string;
  status: VersionDecisionStatus;
  oldFlowId?: string;
  oldRunId?: string;
  newFlowId?: string;
  newRunId?: string;
  targetVersions?: Record<string, number>;
  closedRunIds?: string[];
  orphanedRequestIds?: string[];
  supersededTaskIds?: string[];
  message?: string;
}

// —————————————— 主干/冻结/版本变更申请账本事件（2026-11-04 trunk-amendment-model C1 加法） ——————————————
//
// 形状单一来源＝本模块；消费方（编排 C2a、桌面 D1）从本模块导入事件类型，从
// `./trunk.ts` / `./version-change.ts` 导入记录/枚举常量——不复制字面量、不另造同义枚举。
// 归属纪律（P1.6 §5.5/AC-31 + PM 复审 §4.1）：
// · VCA/修正案/主干**决策**（approved/rejected、逐项 applied/kept/cancelled）⇒ `decidedBy:"customer"`；
// · 提交/应用/冻结/迁移/bootstrap/观测 ⇒ `origin:"application"`、`decidedBy` 缺省（不冒充客户）；
// · `refactor.request` ⇒ `origin:"application"`、无 `decidedBy`（不是客户决定；客户只读）；
// · `stable.write.requested/written/failed` ⇒ `origin:"application"`；
//   `stable.write.approved/rejected` ⇒ `origin:"customer"` + `decisionId`/`confirmationId`；
// · `trunk.state(op:"stable-repinned")` 为客户确认后的应用动作（`origin/decidedBy:"customer"`，
//   绑定 `confirmationId`/`decisionId`，**trunkVersion 不变**）。
// 所有事件均为加法；旧读者把未知 kind 当坏行跳过、不阻塞、不丢数据。

/** `trunk.state`：主干状态/决策审计（op 集合与归属常量见 `./trunk.ts`）。 */
export interface TrunkStateEvent extends TaskStateEventBase {
  kind: "trunk.state";
  op: TrunkStateOp;
  /** 事件前的当前 trunk 版本；`stable-repinned` 必填且与事件前一致（不升版本）。 */
  trunkVersion: number;
  previousTrunkVersion?: number;
  runId?: string | null;
  flowId?: string;
  source?: TrunkSource;
  /** 决策类/客户确认后动作必填；`gap` 等应用观测缺省。 */
  decidedBy?: "customer";
  origin: "customer" | "application" | "role-direct" | "chief-delegated";
  actionSource?: DirectActionSource;
  operationId?: string;
  channel?: "governance-card" | "application-observer" | "low-level-run-change" | "role-direct";
  decisionId?: string;
  /** mini re-pin 必备：客户确认 id（workflow 轻量卡/appointment-write）。 */
  confirmationId?: string;
  amendmentId?: string;
  journalId?: string;
  /** stable-repinned：被续接的 stable 文件路径。 */
  path?: string;
  /** stable-repinned：续接前哈希。 */
  oldSha?: string;
  /** stable-repinned：续接后哈希（= 确认内容哈希）。 */
  newSha?: string;
  reason?: string;
  scope?: string[];
  highRisk?: { acknowledged: true; items?: string[] };
  message?: string;
}

/** `trunk.amendment`：修正案生命周期/逐项确认审计（P1.3 形状保留 + `applicationId`/`applyState`）。 */
export interface TrunkAmendmentEvent extends TaskStateEventBase {
  kind: "trunk.amendment";
  amendmentId: string;
  flowId: string;
  status: TrunkAmendmentStatus;
  applyState?: TrunkAmendmentApplyState;
  /** VCA 关联（P1.6 §5.3；旧事件可缺省）。 */
  applicationId?: string;
  /** 客户批准/拒绝、逐项决策时填；提交/应用动作缺省。 */
  decidedBy?: "customer";
  origin: "customer" | "application" | "role-direct" | "chief-delegated";
  actionSource?: DirectActionSource;
  operationId?: string;
  decisionId?: string;
  journalId?: string;
  itemId?: string;
  itemKind?: TrunkAmendmentItemKind;
  itemResult?: TrunkAmendmentItemResult;
  resultTrunkVersion?: number;
  message?: string;
}

/** `version.change`：VCA 生命周期审计（`vcKind` 为业务 kind，判别字段仍是 `kind`）。 */
export interface VersionChangeEvent extends TaskStateEventBase {
  kind: "version.change";
  schema: typeof VERSION_CHANGE_SCHEMA;
  applicationId: string;
  vcKind: VersionChangeKind;
  initiatorRoleId: VersionChangeInitiatorRoleId;
  flowId: string;
  status: VersionChangeStatus;
  baseTrunkVersion?: number;
  bootstrap?: boolean;
  targets?: {
    kind: VersionChangeTargetKind;
    path: string;
    action: "add" | "modify";
    toSha256?: string;
  }[];
  /** 仅 approved/rejected（客户决定）。 */
  decidedBy?: "customer";
  origin: "customer" | "application" | "role-direct" | "chief-delegated";
  actionSource?: DirectActionSource;
  operationId?: string;
  directReceipt?: DirectActionReceipt;
  /** applied/superseded 也携带（供审计；不记 customer，PM 裁决 Q3）。 */
  decisionId?: string;
  journalId?: string;
  resultTrunkVersion?: number;
  message?: string;
}

/** `doc.freeze`：冻结记录事件（R9 baseline `freeze` 子形状的账本镜像；归属见 reason 常量）。 */
export interface DocFreezeEvent extends TaskStateEventBase {
  kind: "doc.freeze";
  schema: typeof DOC_FREEZE_SCHEMA;
  path: string;
  version: number;
  sha256: string;
  applicationId: string;
  reason: DocFreezeReason;
  /** 2026-11-09：追加 `judge-delegated`（judge 代批来源；无当前 producer，防御/未来路径）。 */
  origin: "customer" | "application" | "role-direct" | "chief-delegated" | "judge-delegated";
  /** 2026-11-09：type-import 放宽为 `DocFreezeSource`（`DirectActionSource | JudgeDelegatedSource`，不复制）。 */
  actionSource?: DocFreezeSource;
  /** 仅客户确认类 reason（`DOC_FREEZE_CUSTOMER_REASONS`）；judge-delegated 不得携带。 */
  decidedBy?: "customer";
  decisionId?: string;
  actorRoleId?: string;
}

/** `refactor.request`：轻量重构申请审计（无客户决定；应用调度层机械管理）。 */
export interface RefactorRequestEvent extends TaskStateEventBase {
  kind: "refactor.request";
  schema: typeof REFACTOR_REQUEST_SCHEMA;
  requestId: string;
  flowId: string;
  initiatedBy: "convener";
  title: string;
  reason: string;
  scope: { modules: string[]; paths: string[]; roles: string[] };
  status: RefactorRequestStatus;
  /** 应用调度层语义（不是新增角色；F31）。 */
  managedBy: "application-scheduler";
  enforcement: { writeSet: string[]; forbiddenKinds: RefactorForbiddenKind[] };
}

/** `stable.write.*` 的事件 kind（approved/rejected = customer；requested/written/failed = application）。 */
export type StableWriteEventKind =
  | "stable.write.requested"
  | "stable.write.approved"
  | "stable.write.rejected"
  | "stable.write.written"
  | "stable.write.failed";
export const STABLE_WRITE_EVENT_KINDS: readonly StableWriteEventKind[] = Object.freeze([
  "stable.write.requested",
  "stable.write.approved",
  "stable.write.rejected",
  "stable.write.written",
  "stable.write.failed",
]);
/** 客户决定事件（必须带 `decisionId` 或 `confirmationId`）。 */
export const STABLE_WRITE_CUSTOMER_EVENT_KINDS: readonly StableWriteEventKind[] = Object.freeze([
  "stable.write.approved",
  "stable.write.rejected",
]);
/** 应用动作/观测事件（`decidedBy` 缺省，不冒充客户）。 */
export const STABLE_WRITE_APPLICATION_EVENT_KINDS: readonly StableWriteEventKind[] = Object.freeze([
  "stable.write.requested",
  "stable.write.written",
  "stable.write.failed",
]);

/** `stable.write.*`：stable 文件确认即写审计（`stableKind` 为业务 kind，判别字段仍是 `kind`）。 */
export interface StableWriteEvent extends TaskStateEventBase {
  kind: StableWriteEventKind;
  schema: typeof STABLE_WRITE_SCHEMA;
  requestId: string;
  roleId: string;
  path: string;
  stableKind: StableFileKind;
  /** "" = 写入前文件不存在（与 permit/record 同约定）。 */
  baseSha256: string;
  targetSha256: string;
  /** 与 kind 后缀同义冗余；C2a 校验以 `kind` 为准。 */
  status: StableWriteStatus;
  /** 仅 approved/rejected（客户决定）。 */
  decidedBy?: "customer";
  origin: "customer" | "application";
  decisionId?: string;
  confirmationId?: string;
  /** F14：与 C2a `stable.write.*` 字段一致的可选审计字段（批准后）。 */
  approvedAt?: string;
  /** F14：批准后必填（记录侧）；事件侧可选。 */
  expiresAt?: string;
  consumedAt?: string;
  reason?: string;
  message?: string;
}

/** `.ans/state/tasks.jsonl` 的单行事件联合（append-only；每行一个事件）。 */
export type TaskStateEvent =
  | TaskCreatedEvent
  | TaskDeliveredEvent
  | TaskReportedEvent
  | TaskClosedEvent
  | TaskRedispatchEvent
  | DelegationChangedEvent
  | RequestCreatedEvent
  | RequestPresentedEvent
  | RequestResolvedEvent
  | RequestNotifiedEvent
  | RequestOrphanedEvent
  | ApprovalCreatedEvent
  | ApprovalResolvedEvent
  | ApprovalExpiredEvent
  | ProjectFocusEvent
  | ProjectNoteEvent
  | VersionDecisionEvent
  | TrunkStateEvent
  | TrunkAmendmentEvent
  | VersionChangeEvent
  | DocFreezeEvent
  | RefactorRequestEvent
  | StableWriteEvent;

// —————————————— T3 B0：两条固定工作流路径（workflow/basis/release 账本类型，2026-11-10） ——————————————
//
// 依据：实现级方案 v1.3 §3.3/§4.1/§5.3/§6.4/§7.1；B1 AC-05/AC-13/AC-14/AC-17/AC-24/AC-25。
// 形状单一来源＝本模块：编排 `workflow-state.ts`/`workflow-service.ts`/`basis-guard.ts` 与桌面路由
// 只 import 本段类型，不得另立第二份字段名。事件为**纯数据、只增不改**：
// - 全部事件带 `v:1`/`at`/`schema`/幂等键；同幂等键不追加（replay，判定在应用/编排）。
// - 读取侧对坏行/未知额外字段容忍（旧行照常读；坏行计数后跳过或 fail-closed，不猜——判定在编排）。
// - 本段只声明类型与最小形状守卫；**不含**状态机/投影/账本 I/O/业务判定（编排 B0/B1 属主）。

export const WORKFLOW_LEDGER_SCHEMA = "ans-workflow/v1";
export const BASIS_LEDGER_SCHEMA = "ans-basis/v1";
export const RELEASE_LEDGER_SCHEMA = "ans-release/v1";

/** 固定路径：A＝新建产品全链（A1–A13）；B＝既有项目修改/修复（B1–B4）。 */
export type WorkflowPath = "A" | "B";

/** 固定路径阶段（v1.3 §4.1 完整集合；A12a/A12b 为 A12 的实施前标准/实施后报告两个子步）。 */
export type WorkflowStage =
  | "A1" | "A2" | "A3" | "A4" | "A5" | "A6" | "A7" | "A8" | "A9" | "A10" | "A11" | "A12" | "A12a" | "A12b" | "A13"
  | "B1" | "B2" | "B3" | "B4";

/** 阶段全集（只读；写入/校验单一来源）。 */
export const WORKFLOW_STAGES: readonly WorkflowStage[] = Object.freeze([
  "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "A11", "A12", "A12a", "A12b", "A13",
  "B1", "B2", "B3", "B4",
]);

/** 阶段投影状态（v1.3 §4.1；投影实现属编排 workflow-state.ts，不在本模块）。 */
export type StageStatus = "pending" | "requested" | "dispatched" | "in-progress" | "completed" | "blocked" | "failed" | "skipped";

/** 工作流推进动作（v1.3 §3.3）：`advance`＝推进；`stop`＝请求暂停/改道（由运营执行停稳）。 */
export type WorkflowAction = "advance" | "stop";

/**
 * 文档引用（应用计算 path+字节 SHA-256；kind 可选）。
 * 用于 `request.created`/`request.resolved` 的 `documentRefs`（裁决事件一次写入，不由模型自报）。
 * T3 B2（MF-IR-5 / v1.3 §4.2 A3）：追加**可选** `version`（意图/提案文档版本号）；旧形状
 * （无 version）仍合法——读取侧不得把缺省当任何具体版本。
 */
export interface WorkflowDocumentRef {
  path: string;
  sha256: string;
  kind?: string;
  /** 文档版本号（可选；A3 intent `documentRefs` 需要）。 */
  version?: number;
}

/** 账本事件公共字段（`ans-workflow/v1`/`ans-basis/v1`/`ans-release/v1` 全部事件）。 */
export interface WorkflowLedgerEventBase {
  v: 1;
  at: string;
  /** 幂等键（v1.3 §7.1 各事件表）；同键重复不追加（replay）。 */
  idempotencyKey: string;
}

/** workflow 账本事件公共字段（v1.3 §4.1：每个事件都带 schema/workflowId/flowId/path/kind）。 */
export interface WorkflowEventBase extends WorkflowLedgerEventBase {
  schema: typeof WORKFLOW_LEDGER_SCHEMA;
  workflowId: string;
  flowId: string;
  path: WorkflowPath;
}

/** `workflow.started`（幂等键 `workflow-start:<flowId>:<path>:<sourceTaskId>`）。 */
export interface WorkflowStartedEvent extends WorkflowEventBase {
  kind: "workflow.started";
  trigger: { by: "chief"; reason: string; customerOverride?: boolean };
  /** chief 当前真实客户轮次 id（host 捕获，不可模型自报）。 */
  sourceTaskId: string;
  /** 旧 trunk/run 历史存在但被忽略时为 true（如实记录，不迁移）。 */
  legacyStateIgnored?: boolean;
}

/** `stage.requested`（幂等键 `stage-request:<workflowId>:<stage>:<attempt>`）。 */
export interface StageRequestedEvent extends WorkflowEventBase {
  kind: "stage.requested";
  stage: WorkflowStage;
  fromStage?: WorkflowStage;
  requestTaskId: string;
  requestDigest: string;
  attempt: number;
}

/** `stage.dispatched`（幂等键 `stage-dispatch:<workflowId>:<stage>:<taskId>`）。 */
export interface StageDispatchedEvent extends WorkflowEventBase {
  kind: "stage.dispatched";
  stage: WorkflowStage;
  taskId: string;
  targetRoleId: string;
  moduleId?: string;
}

/** 阶段完成产物引用（path 必填；sha256/kind 由应用附）。 */
export interface WorkflowArtifactRef {
  path: string;
  sha256?: string;
  kind?: string;
}

/** `stage.completed`（幂等键 `stage-complete:<workflowId>:<stage>:<causeRef>`；同一完成条件重复只追加一次）。 */
export interface StageCompletedEvent extends WorkflowEventBase {
  kind: "stage.completed";
  stage: WorkflowStage;
  cause: { kind: string; ref: string };
  artifacts: WorkflowArtifactRef[];
}

/** `stage.blocked`（幂等键 `stage-block:<workflowId>:<stage>:<attempt>:<code>`）。 */
export interface StageBlockedEvent extends WorkflowEventBase {
  kind: "stage.blocked";
  stage: WorkflowStage;
  code: string;
  summary: string;
  taskId?: string;
  attempt: number;
}

/** `stage.reworked`（幂等键 `stage-rework:<workflowId>:<stage>:<attempt>`）。 */
export interface StageReworkedEvent extends WorkflowEventBase {
  kind: "stage.reworked";
  stage: WorkflowStage;
  /** 被打回的具体阶段（A12b→A11、A6→A5、A3→A2、B2→B1）。 */
  reworkOf: WorkflowStage;
  reason: string;
  attempt: number;
}

/** `change.scope-decided`（B2；幂等键 `scope:<workflowId>:<impactSha>:<scopeDigest>`）。 */
export interface ChangeScopeDecidedEvent extends WorkflowEventBase {
  kind: "change.scope-decided";
  impactReport: { path: string; sha256: string };
  scope: { summary: string; files?: string[]; rationale?: string };
  /** 应用据 scope.files 派生的每角色有效写集（不采信模型自报）。 */
  effectiveWritesets: { roleId: string; paths: string[] }[];
  decidedBy: "chief";
  requestTaskId: string;
}

/** `role.activated`（A8；幂等键 `role-activation:<workflowId>:<role>:<rosterSha>`）。 */
export interface RoleActivatedEvent extends WorkflowEventBase {
  kind: "role.activated";
  roleId: string;
  decisionRef: string;
  roster: { path: string; sha256: string };
  documents: { path: string; sha256: string }[];
}

/** `workflow.stop-requested`（幂等键 `stage-stop:<workflowId>:<stage>:<attempt>`）。 */
export interface WorkflowStopRequestedEvent extends WorkflowEventBase {
  kind: "workflow.stop-requested";
  stage: WorkflowStage;
  requestTaskId: string;
  reason: string;
  requestedBy: "chief";
}

/** `workflow.stop-unconfirmed`（幂等键 `stage-stop-unconfirmed:<workflowId>:<stage>:<attempt>`）；停稳不明不写 stopped。 */
export interface WorkflowStopUnconfirmedEvent extends WorkflowEventBase {
  kind: "workflow.stop-unconfirmed";
  stage: WorkflowStage;
  requestTaskId: string;
  /** 缺失项（open 任务/live 会话/停稳证据）；应用核验后如实列出。 */
  missing: string[];
}

/** 停稳证据（应用核验：请求已 closed + 运营报告 + 无 open 生产任务）。 */
export interface WorkflowStopEvidence {
  requestClosed: boolean;
  operatorReported: boolean;
  openProductionTaskIds?: string[];
}

/** 工作流关闭结论（v1.3 §7.1）。 */
export type WorkflowClosedOutcome = "delivered" | "delivered-unmerged" | "stopped" | "failed" | "no-change" | "reclassified";

/** `workflow.closed`（幂等键 `workflow-close:<workflowId>:<outcome>:<reasonDigest>`）。 */
export interface WorkflowClosedEvent extends WorkflowEventBase {
  kind: "workflow.closed";
  outcome: WorkflowClosedOutcome;
  reason: string;
  releaseId?: string;
  stopEvidence?: WorkflowStopEvidence;
}

/** `ans-workflow/v1`（`.ans/state/workflows.jsonl`）事件联合；只追加、不改旧行。 */
export type WorkflowEvent =
  | WorkflowStartedEvent
  | StageRequestedEvent
  | StageDispatchedEvent
  | StageCompletedEvent
  | StageBlockedEvent
  | StageReworkedEvent
  | ChangeScopeDecidedEvent
  | RoleActivatedEvent
  | WorkflowStopRequestedEvent
  | WorkflowStopUnconfirmedEvent
  | WorkflowClosedEvent;

/** `ans-workflow/v1` 合法事件 kind（读取/测试用；写入侧由应用追加）。 */
export const WORKFLOW_EVENT_KINDS = Object.freeze([
  "workflow.started", "stage.requested", "stage.dispatched", "stage.completed", "stage.blocked",
  "stage.reworked", "change.scope-decided", "role.activated", "workflow.stop-requested",
  "workflow.stop-unconfirmed", "workflow.closed",
] as const);
export type WorkflowEventKind = (typeof WORKFLOW_EVENT_KINDS)[number];

/** basis 文档引用（v1.3 §5.3：kind/path/version/sha256/bytes 由应用实测，8 MiB 读取预算内）。 */
export interface BasisDocumentRef {
  kind: string;
  path: string;
  version: number;
  sha256: string;
  bytes: number;
}

/** 团队计划引用（`docs/scheduling/<flowId>-team-vN.md`）。 */
export interface BasisTeamPlanRef {
  path: string;
  version: number;
  sha256: string;
}

/** 仓库快照（v1.3 §5.2/§5.3；path-b 记 `state:"existing"` 与 baseOid，只读快照不产生写权）。 */
export interface WorkflowRepoSnapshot {
  state: "initialized" | "existing";
  branch: string;
  baseOid?: string | null;
  headOid?: string | null;
  mainUnborn?: boolean;
  initialBranch?: string;
  objectFormat?: "sha1" | "sha256";
  ignorePolicy: "ans-v1";
  gitignoreSha256: string;
  identityDefaultsApplied?: boolean;
}

/** `basis.recorded`（v1.3 §5.3；`recordedBy:"application"`，不信任模型自报）。 */
export interface BasisRecordedEvent extends WorkflowLedgerEventBase {
  schema: typeof BASIS_LEDGER_SCHEMA;
  kind: "basis.recorded";
  basisId: string;
  workflowId: string;
  flowId: string;
  documents: BasisDocumentRef[];
  /** path-b 记录为 null（不写团队计划）；baseline/amendment 给出计划引用。 */
  teamPlan?: BasisTeamPlanRef | null;
  repo?: WorkflowRepoSnapshot;
  /** 验收角色：默认 "verifier"；roster roles[].review=true 的项目角色优先（应用核验）。 */
  reviewRoleId?: string;
  operationId: string;
  reason: "baseline" | "path-b" | "amendment";
  recordedBy: "application";
}

/** `basis.amended`：同 workflow 新 basis（文档修正）；`previousBasisId` 指向旧记录，旧 basis 保留。 */
export interface BasisAmendedEvent extends WorkflowLedgerEventBase {
  schema: typeof BASIS_LEDGER_SCHEMA;
  kind: "basis.amended";
  basisId: string;
  previousBasisId: string;
  workflowId: string;
  flowId: string;
  documents: BasisDocumentRef[];
  teamPlan?: BasisTeamPlanRef | null;
  repo?: WorkflowRepoSnapshot;
  reviewRoleId?: string;
  operationId: string;
  recordedBy: "application";
}

/** `basis.verified`（关键门节流记录；字段按 v1.3 §7.1）。 */
export interface BasisVerifiedEvent extends WorkflowLedgerEventBase {
  schema: typeof BASIS_LEDGER_SCHEMA;
  kind: "basis.verified";
  basisId: string;
  checkedAt: string;
  ok: boolean;
  documents: { path: string; sha256: string; ok: boolean }[];
}

/** `basis.drift`（不一致 ⇒ 消费方 fail-closed `basis-drift`；字段按 v1.3 §7.1）。 */
export interface BasisDriftEvent extends WorkflowLedgerEventBase {
  schema: typeof BASIS_LEDGER_SCHEMA;
  kind: "basis.drift";
  basisId: string;
  path: string;
  expectedSha256: string;
  actualSha256: string | null;
  detectedAt: string;
}

/** `ans-basis/v1`（`.ans/state/basis.jsonl`）事件联合。 */
export type BasisEvent = BasisRecordedEvent | BasisAmendedEvent | BasisVerifiedEvent | BasisDriftEvent;

/** `ans-basis/v1` 合法事件 kind。 */
export const BASIS_EVENT_KINDS = Object.freeze([
  "basis.recorded", "basis.amended", "basis.verified", "basis.drift",
] as const);
export type BasisEventKind = (typeof BASIS_EVENT_KINDS)[number];

/** 合并方式（v1.3 §6.4）：`initial`＝main unborn 时以任务分支 tip 建 main；`merge`＝`git merge --no-ff`。 */
export type ReleaseMergeKind = "merge" | "initial";

/** 合并文件变更（status 沿用 Git 变更字母，如 A/M/D）。 */
export interface ReleaseFileChange {
  path: string;
  status: string;
}

/** release 账本事件公共字段（`ans-release/v1`；字段按 v1.3 §6.4/§7.1）。 */
export interface ReleaseEventBase extends WorkflowLedgerEventBase {
  schema: typeof RELEASE_LEDGER_SCHEMA;
  releaseId: string;
  workflowId: string;
  flowId: string;
}

/** `release.requested`：应用受理发布合并请求（tipOid 由应用从任务分支实际读取；evidence 逐路径重算比对）。 */
export interface ReleaseRequestedEvent extends ReleaseEventBase {
  kind: "release.requested";
  operationId: string;
  summary: string;
  evidence: { path: string; sha256: string }[];
  baseOid: GitOid | null;
  tipOid: GitOid;
  mergeKind: ReleaseMergeKind;
}

/** `release.confirmed`：**仅客户本人** approve（judge 不可代批，无 judge-delegated 来源）。 */
export interface ReleaseConfirmedEvent extends ReleaseEventBase {
  kind: "release.confirmed";
  by: "customer";
  decisionId?: string;
}

/** `release.rejected`：客户本人拒绝，或 judge 转人工/拒绝（judge 不得 approve/冒充客户）。 */
export interface ReleaseRejectedEvent extends ReleaseEventBase {
  kind: "release.rejected";
  by: "customer" | "judge";
  reason?: string;
}

/** `release.merged`：应用本地合并成功回执（不 push/tag；工作区停在 main）。 */
export interface ReleaseMergedEvent extends ReleaseEventBase {
  kind: "release.merged";
  baseOid: GitOid | null;
  tipOid: GitOid;
  mergeOid: GitOid;
  mergeKind: ReleaseMergeKind;
  files: ReleaseFileChange[];
  diffDigest: string;
}

/** `release.failed`：合并/切换失败（如 release-merge-conflict；不 force/reset/clean）。 */
export interface ReleaseFailedEvent extends ReleaseEventBase {
  kind: "release.failed";
  code: string;
  summary: string;
  baseOid?: GitOid | null;
  tipOid?: GitOid;
}

/** `ans-release/v1`（`.ans/state/releases.jsonl`）事件联合。 */
export type ReleaseEvent = ReleaseRequestedEvent | ReleaseConfirmedEvent | ReleaseRejectedEvent | ReleaseMergedEvent | ReleaseFailedEvent;

/** `ans-release/v1` 合法事件 kind。 */
export const RELEASE_EVENT_KINDS = Object.freeze([
  "release.requested", "release.confirmed", "release.rejected", "release.merged", "release.failed",
] as const);
export type ReleaseEventKind = (typeof RELEASE_EVENT_KINDS)[number];

/** 三份固定路径账本事件的并集（通用读取用；具体账本由调用方按 schema 选择）。 */
export type FixedPathLedgerEvent = WorkflowEvent | BasisEvent | ReleaseEvent;

function ledgerRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function ledgerText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function ledgerDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}
function ledgerAttempt(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}
function ledgerKindSet(kinds: readonly string[]): ReadonlySet<string> {
  return new Set(kinds);
}
const WORKFLOW_STAGE_SET = ledgerKindSet(WORKFLOW_STAGES);
const WORKFLOW_EVENT_KIND_SET = ledgerKindSet(WORKFLOW_EVENT_KINDS);
const BASIS_EVENT_KIND_SET = ledgerKindSet(BASIS_EVENT_KINDS);
const RELEASE_EVENT_KIND_SET = ledgerKindSet(RELEASE_EVENT_KINDS);

/** 固定路径标记（`"A"`/`"B"`）。 */
export function isWorkflowPath(value: unknown): value is WorkflowPath {
  return value === "A" || value === "B";
}

/** 阶段 id（A1–A13 含 A12a/A12b；B1–B4）。坏 stage ⇒ false（读取侧计数跳过，不猜）。 */
export function isWorkflowStage(value: unknown): value is WorkflowStage {
  return typeof value === "string" && WORKFLOW_STAGE_SET.has(value);
}

/** 阶段投影状态（枚举白名单）。 */
export function isStageStatus(value: unknown): value is StageStatus {
  return value === "pending" || value === "requested" || value === "dispatched" || value === "in-progress"
    || value === "completed" || value === "blocked" || value === "failed" || value === "skipped";
}

function isWorkflowEventBase(value: Record<string, unknown>): boolean {
  return value["v"] === 1 && ledgerText(value["at"]) && value["schema"] === WORKFLOW_LEDGER_SCHEMA
    && ledgerText(value["workflowId"]) && ledgerText(value["flowId"]) && isWorkflowPath(value["path"])
    && ledgerText(value["idempotencyKey"]);
}

function isWorkflowEventBody(value: Record<string, unknown>): boolean {
  const kind = value["kind"];
  if (typeof kind !== "string") return false;
  switch (kind) {
    case "workflow.started": {
      const trigger = value["trigger"];
      return ledgerRecord(trigger) && trigger["by"] === "chief" && typeof trigger["reason"] === "string"
        && (trigger["customerOverride"] === undefined || typeof trigger["customerOverride"] === "boolean")
        && ledgerText(value["sourceTaskId"])
        && (value["legacyStateIgnored"] === undefined || typeof value["legacyStateIgnored"] === "boolean");
    }
    case "stage.requested":
      return isWorkflowStage(value["stage"])
        && (value["fromStage"] === undefined || isWorkflowStage(value["fromStage"]))
        && ledgerText(value["requestTaskId"]) && ledgerDigest(value["requestDigest"]) && ledgerAttempt(value["attempt"]);
    case "stage.dispatched":
      return isWorkflowStage(value["stage"]) && ledgerText(value["taskId"]) && ledgerText(value["targetRoleId"])
        && (value["moduleId"] === undefined || ledgerText(value["moduleId"]));
    case "stage.completed": {
      const cause = value["cause"], artifacts = value["artifacts"];
      return isWorkflowStage(value["stage"]) && ledgerRecord(cause) && ledgerText(cause["kind"]) && ledgerText(cause["ref"])
        && Array.isArray(artifacts) && artifacts.every((item: unknown) => ledgerRecord(item) && ledgerText(item["path"])
          && (item["sha256"] === undefined || ledgerDigest(item["sha256"])) && (item["kind"] === undefined || typeof item["kind"] === "string"));
    }
    case "stage.blocked":
      return isWorkflowStage(value["stage"]) && ledgerText(value["code"]) && typeof value["summary"] === "string"
        && (value["taskId"] === undefined || ledgerText(value["taskId"])) && ledgerAttempt(value["attempt"]);
    case "stage.reworked":
      return isWorkflowStage(value["stage"]) && isWorkflowStage(value["reworkOf"])
        && typeof value["reason"] === "string" && ledgerAttempt(value["attempt"]);
    case "change.scope-decided": {
      const report = value["impactReport"], scope = value["scope"], writesets = value["effectiveWritesets"];
      return ledgerRecord(report) && ledgerText(report["path"]) && ledgerDigest(report["sha256"])
        && ledgerRecord(scope) && typeof scope["summary"] === "string"
        && (scope["files"] === undefined || (Array.isArray(scope["files"]) && scope["files"].every((item: unknown) => ledgerText(item))))
        && (scope["rationale"] === undefined || typeof scope["rationale"] === "string")
        && Array.isArray(writesets) && writesets.every((item: unknown) => ledgerRecord(item) && ledgerText(item["roleId"])
          && Array.isArray(item["paths"]) && item["paths"].every((path: unknown) => ledgerText(path)))
        && value["decidedBy"] === "chief" && ledgerText(value["requestTaskId"]);
    }
    case "role.activated": {
      const roster = value["roster"], documents = value["documents"];
      return ledgerText(value["roleId"]) && ledgerText(value["decisionRef"])
        && ledgerRecord(roster) && ledgerText(roster["path"]) && ledgerDigest(roster["sha256"])
        && Array.isArray(documents)
        && documents.every((item: unknown) => ledgerRecord(item) && ledgerText(item["path"]) && ledgerDigest(item["sha256"]));
    }
    case "workflow.stop-requested":
      return isWorkflowStage(value["stage"]) && ledgerText(value["requestTaskId"])
        && typeof value["reason"] === "string" && value["requestedBy"] === "chief";
    case "workflow.stop-unconfirmed":
      return isWorkflowStage(value["stage"]) && ledgerText(value["requestTaskId"])
        && Array.isArray(value["missing"]) && value["missing"].every((item: unknown) => typeof item === "string");
    case "workflow.closed": {
      const outcome = value["outcome"], evidence = value["stopEvidence"];
      return (outcome === "delivered" || outcome === "delivered-unmerged" || outcome === "stopped" || outcome === "failed"
        || outcome === "no-change" || outcome === "reclassified")
        && typeof value["reason"] === "string" && (value["releaseId"] === undefined || ledgerText(value["releaseId"]))
        && (evidence === undefined || (ledgerRecord(evidence) && typeof evidence["requestClosed"] === "boolean"
          && typeof evidence["operatorReported"] === "boolean"
          && (evidence["openProductionTaskIds"] === undefined || (Array.isArray(evidence["openProductionTaskIds"])
            && evidence["openProductionTaskIds"].every((item: unknown) => typeof item === "string")))));
    }
    default:
      return false;
  }
}

/**
 * `ans-workflow/v1` 事件的最小形状守卫（纯数据、零 I/O）：schema/v/kind/stage/幂等键等；未知额外字段允许
 * （事件只增不改）。坏行/旧行 ⇒ false（调用方计数后跳过或 fail-closed，不猜）。
 */
export function isWorkflowEvent(value: unknown): value is WorkflowEvent {
  if (!ledgerRecord(value) || typeof value["kind"] !== "string" || !WORKFLOW_EVENT_KIND_SET.has(value["kind"])) return false;
  return isWorkflowEventBase(value) && isWorkflowEventBody(value);
}

function isBasisEventBase(value: Record<string, unknown>): boolean {
  return value["v"] === 1 && ledgerText(value["at"]) && value["schema"] === BASIS_LEDGER_SCHEMA
    && ledgerText(value["idempotencyKey"]);
}

function isBasisDocumentArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((item: unknown) => ledgerRecord(item) && ledgerText(item["kind"]) && ledgerText(item["path"])
    && Number.isSafeInteger(item["version"]) && (item["version"] as number) >= 1
    && ledgerDigest(item["sha256"]) && Number.isSafeInteger(item["bytes"]) && (item["bytes"] as number) >= 0);
}

function isBasisEventBody(value: Record<string, unknown>): boolean {
  const kind = value["kind"];
  if (typeof kind !== "string") return false;
  const teamPlan = value["teamPlan"];
  const teamPlanOk = teamPlan === undefined || teamPlan === null
    || (ledgerRecord(teamPlan) && ledgerText(teamPlan["path"]) && Number.isSafeInteger(teamPlan["version"])
      && ledgerDigest(teamPlan["sha256"]));
  const repo = value["repo"];
  const repoOk = repo === undefined || (ledgerRecord(repo) && (repo["state"] === "initialized" || repo["state"] === "existing")
    && ledgerText(repo["branch"]) && repo["ignorePolicy"] === "ans-v1" && ledgerDigest(repo["gitignoreSha256"]));
  const common = () => ledgerText(value["workflowId"]) && ledgerText(value["flowId"]) && ledgerText(value["basisId"])
    && isBasisDocumentArray(value["documents"]) && teamPlanOk && repoOk
    && (value["reviewRoleId"] === undefined || ledgerText(value["reviewRoleId"]))
    && ledgerText(value["operationId"]) && value["recordedBy"] === "application";
  switch (kind) {
    case "basis.recorded":
      return common() && (value["reason"] === "baseline" || value["reason"] === "path-b" || value["reason"] === "amendment");
    case "basis.amended":
      return common() && ledgerText(value["previousBasisId"]);
    case "basis.verified": {
      const documents = value["documents"];
      return ledgerText(value["basisId"]) && ledgerText(value["checkedAt"]) && typeof value["ok"] === "boolean"
        && Array.isArray(documents) && documents.every((item: unknown) => ledgerRecord(item) && ledgerText(item["path"])
          && ledgerDigest(item["sha256"]) && typeof item["ok"] === "boolean");
    }
    case "basis.drift":
      return ledgerText(value["basisId"]) && ledgerText(value["path"]) && ledgerDigest(value["expectedSha256"])
        && (value["actualSha256"] === null || ledgerDigest(value["actualSha256"])) && ledgerText(value["detectedAt"]);
    default:
      return false;
  }
}

/** `ans-basis/v1` 事件的最小形状守卫（纯数据、零 I/O）。 */
export function isBasisEvent(value: unknown): value is BasisEvent {
  if (!ledgerRecord(value) || typeof value["kind"] !== "string" || !BASIS_EVENT_KIND_SET.has(value["kind"])) return false;
  return isBasisEventBase(value) && isBasisEventBody(value);
}

function isReleaseOid(value: unknown): value is GitOid {
  return ledgerRecord(value) && (value["objectFormat"] === "sha1" || value["objectFormat"] === "sha256")
    && typeof value["hex"] === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value["hex"]);
}

function isReleaseEventBody(value: Record<string, unknown>): boolean {
  const kind = value["kind"];
  if (typeof kind !== "string") return false;
  switch (kind) {
    case "release.requested": {
      const evidence = value["evidence"];
      return ledgerText(value["operationId"]) && typeof value["summary"] === "string" && value["summary"].length <= 4000
        && Array.isArray(evidence) && evidence.every((item: unknown) => ledgerRecord(item) && ledgerText(item["path"]) && ledgerDigest(item["sha256"]))
        && (value["baseOid"] === null || isReleaseOid(value["baseOid"])) && isReleaseOid(value["tipOid"])
        && (value["mergeKind"] === "merge" || value["mergeKind"] === "initial");
    }
    case "release.confirmed":
      return value["by"] === "customer" && (value["decisionId"] === undefined || ledgerText(value["decisionId"]));
    case "release.rejected":
      return (value["by"] === "customer" || value["by"] === "judge") && (value["reason"] === undefined || typeof value["reason"] === "string");
    case "release.merged": {
      const files = value["files"];
      return (value["baseOid"] === null || isReleaseOid(value["baseOid"])) && isReleaseOid(value["tipOid"]) && isReleaseOid(value["mergeOid"])
        && (value["mergeKind"] === "merge" || value["mergeKind"] === "initial")
        && Array.isArray(files) && files.every((item: unknown) => ledgerRecord(item) && ledgerText(item["path"]) && ledgerText(item["status"]))
        && ledgerDigest(value["diffDigest"]);
    }
    case "release.failed":
      return ledgerText(value["code"]) && typeof value["summary"] === "string"
        && (value["baseOid"] === undefined || value["baseOid"] === null || isReleaseOid(value["baseOid"]))
        && (value["tipOid"] === undefined || isReleaseOid(value["tipOid"]));
    default:
      return false;
  }
}

/** `ans-release/v1` 事件的最小形状守卫（纯数据、零 I/O）。 */
export function isReleaseEvent(value: unknown): value is ReleaseEvent {
  if (!ledgerRecord(value) || typeof value["kind"] !== "string" || !RELEASE_EVENT_KIND_SET.has(value["kind"])) return false;
  return value["v"] === 1 && ledgerText(value["at"]) && value["schema"] === RELEASE_LEDGER_SCHEMA
    && ledgerText(value["idempotencyKey"]) && ledgerText(value["releaseId"]) && ledgerText(value["workflowId"]) && ledgerText(value["flowId"])
    && isReleaseEventBody(value);
}

/** 每角色运行日志条目（B-04；字段白名单，写入侧脱敏/截断）。 */
export interface RoleLogEntry {
  v: 1;
  at: string;
  roleId: string;
  taskId?: string;
  turnId?: string;
  /** 事件类别：turn.start/turn.end/tool.call/tool.result/delivery/task/terminate/redispatch/patrol/... */
  kind: string;
  /** 工具名（仅工具事件；名称白名单由写入侧清洗）。 */
  tool?: string;
  /** 单行摘要，≤200 字；不写完整 prompt/完整命令参数/凭据。 */
  summary: string;
  status?: string;
  /** 证据引用（项目相对路径或稳定 id；不写绝对路径）。 */
  ref?: string;
}

/** `role_activity_log` 查询载荷（仅幕僚可用；缺省 limit=50，上限 200）。 */
export interface RoleActivityLogPayload {
  roleId: string;
  /** ISO 时间下界（含）；缺省不限。 */
  since?: string;
  limit?: number;
}

/**
 * `role_activity_log` 的注入数据源（桌面主进程读 `.ans/state/logs/<roleId>.jsonl`）。
 * 纯读、字段白名单、项目相对路径；失败以 `{ok:false,message}` 如实表达，不抛、不编造。
 */
export type RoleActivityLogFn = (
  query: RoleActivityLogPayload,
  metadata?: ReportHandbackMetadata,
) => WatchdogToolResult | null | undefined | void | Promise<WatchdogToolResult | null | undefined | void>;

/** `terminate_role_run` 载荷（B-07；幕僚确认卡死后终止当前轮次 + 子进程树）。 */
export interface TerminateRoleRunPayload {
  roleId: string;
  taskId?: string;
}

/** `terminate_role_run` 回执（B-08）：终止是否确认/子进程数/部分写入如实；未确认 ⇒ 禁止自动重派。 */
export interface TerminateRoleRunReceipt {
  ok: boolean;
  terminationConfirmed: boolean;
  childProcesses: number;
  childProcessesStopped: number;
  partialArtifacts?: string[];
  message?: string;
}

export type TerminateRoleRunFn = (
  payload: TerminateRoleRunPayload,
  metadata?: ReportHandbackMetadata,
) => TerminateRoleRunReceipt | null | undefined | void | Promise<TerminateRoleRunReceipt | null | undefined | void>;

/** `redispatch_task` 载荷（B-07/B-08；按安全分类重派，目标缺省沿用原任务）。 */
export interface RedispatchTaskPayload {
  taskId: string;
  to?: string;
}

/** `redispatch_task` 回执：仅 `safety:"safe"` 且 `ok:true` 产生新任务。 */
export interface RedispatchTaskReceipt {
  ok: boolean;
  taskId?: string;
  retryOf?: string;
  safety: "safe" | "unsafe" | "needs-review";
  autoAllowed: boolean;
  reasons?: string[];
  message: string;
}

export type RedispatchTaskFn = (
  payload: RedispatchTaskPayload,
  metadata?: ReportHandbackMetadata,
) => RedispatchTaskReceipt | null | undefined | void | Promise<RedispatchTaskReceipt | null | undefined | void>;

export interface DispatchTaskPayload {

  /** Expected read-only review target, not a criteria/source/approval receipt. */
  reviewTarget?: DispatchTaskReviewTarget;
  /** Explicit message to an existing live Convener task; cannot be combined with reviewTarget. Not a new task/permission. */
  resumeController?: DispatchTaskResumeController;

  roleId: string;

  task: string;

  reason?: string;

  /** B 批：幕僚声明的副作用分类（缺填/非法由应用按 `unknown` 处理，只升不降）。 */
  sideEffect?: TaskSideEffect;

  /** B 批：期望产出（任务卡固定字段；纯展示/派发文本用）。 */
  expectedOutput?: string;

  /** B 批：建议证据（≤5 条路径的提示；不构成验收结论）。 */
  requestedEvidence?: string[];

  /** B 批：幂等键（缺省由应用按 from/to/正文生成）。 */
  idempotencyKey?: string;

  /**
   * 治理流程元数据（评审 §5.8/§6.3-5）：治理角色（Convener）派发须带 flowId+stepId
   * （去重键在 `roleId\0task\0reason` 之外增 `flowId\0stepId`）；旧 su 调用可缺席＝旧行为。
   * 字段本身不构成授权，派发范围门只认账本中的客户决定（判定在编排）。
   */
  flowId?: GovernanceFlowId;
  stepId?: GovernanceStepId;
  /**
   * 2026-10-29（v2.8 R8）：实现/验收任务的模块 id。目标角色必须拥有该模块（一模块一属主）；
   * 文件夹地址由应用从名单模块派生落盘，模型不得自报。
   */
  moduleId?: string;
  /** v2.20：模块路径数组（普通模块单元素；固定 env/entry 模块可多路径）。 */
  modulePaths?: string[];
  /**
   * T3（2026-11-10 两条固定工作流路径，v1.3 §3.3）：以下为**可选**字段，纯载荷骨架——
   * 字段本身不构成授权；来源/目标/字段/副作用由应用按实际工作流模式校验（handler/编排）。
   * 缺省/未知值不得放宽任何既有派发语义；旧调用不传 = 旧行为。
   */
  /** `"stage-request"`＝产线调度请求（固定 read-only、无 module/写集）；缺省/其它值按普通派发。 */
  taskKind?: "stage-request" | string;
  /** 缺省 `"advance"`；`"stop"`＝请求暂停/改道（由运营执行停稳，不自动回滚 Git）。 */
  workflowAction?: WorkflowAction;
  /** 首次 advance 请求必填；后续可省略（应用从账本解析）。 */
  workflowPath?: WorkflowPath;
  /** 首次可省略（应用确定性生成并回执）；后续必填。 */
  workflowId?: string;
  /** 目标阶段（stop 时为当前阶段）；stage-request 必填。 */
  stage?: WorkflowStage;
  /** 返工时指向被打回的具体阶段（A12b→A11、A6→A5、A3→A2、B2→B1）。 */
  reworkOf?: WorkflowStage;
}

export interface DispatchReceipt {
  ok: boolean;
  message?: string;
}

export type DispatchTaskFn = (
  dispatch: DispatchTaskPayload,
  metadata?: ReportHandbackMetadata,
) => DispatchReceipt | null | undefined | void | Promise<DispatchReceipt | null | undefined | void>;

// —————————————— 看护只读工具与恢复提议（G-2；只给内置治理角色 注入，注入才注册） ——————————————
//
// 依据：客户 2026-10-16 批准 G-2（设计 `角色卡/产品/docs/design/2026-10-16_design_role-watchdog-and-closure.md`
// §四/§六）。三个工具均**只给内置治理角色**——由调用方（编排注入端，判据沿 dispatch_task 的
// suppressHandback 先例）决定「注入才注册」；未注入 ⇒ 工具不存在（最强 fail-closed）。
// 本层纪律：role_status / session_tail **纯读**（无任何副作用）；propose_recovery **只提交载荷、如实
// 转达回执**——提议 ≠ 执行、执行以客户确认为准、不得承诺。
//
// **形状单一来源＝本模块**（编排 `common/编排/watchdog.ts` 转发出同一符号、不另立第二份形状；编排
// `withWatchdogCapabilities` 把桌面实现的能力并入 `GovernedToolsOptions` 的同名能力位——字段名即契约，
// 任一侧改名/改形 = 工具静默零注册或 fail-closed，不放大权限）。

/** `role_status` 查询载荷（G-2 §4.1）：`roleId` 缺省＝全项目角色概览；给出＝单角色详情。 */
export interface RoleStatusPayload {
  roleId?: string;
  /** true ⇒ 附该角色近日志尾部（≤20 条，白名单元数据——写盘时已 scrub，读侧不扩面）。 */
  includeDiagnostics?: boolean;
}

/** `session_tail` 查询载荷（G-2 §4.2）：`lines` 由工具层归一为 1..200（缺省 40）后传入——实现无需再判缺省。 */
export interface SessionTailPayload {
  roleId: string;
  lines?: number;
}

/**
 * `role_status` / `session_tail` 的如实回执（纯读两工具共用）。
 * `ok:true` 时 `text` 为结构化输出（超限由工具层截断并如实标注 `truncated`）；
 * `ok:false` 时 `message` 为如实原因（「无会话历史」「读坏」等——不抛、不猜）。
 */
export interface WatchdogToolResult {
  ok: boolean;
  text?: string;
  message?: string;
}

/**
 * `role_status` 的注入数据源（桌面主进程按**同源快照**渲染结构化文本；G-2 §4.1）。契约（实现方＝桌面窗口 W1）：
 * - **纯读**：调用无任何副作用（不写盘、不入队、不改 busy、不动任何判定链）；
 * - 输出为结构化文本（项目/时间/各角色 busy·队列·最近一轮/待确认数/看护状态），超 **8 KiB** 由
 *   工具层按字节截断并如实标注 `truncated`；
 * - 数据层失败（如诊断写盘故障）以 `{ok:false, message}` 如实表达（「不可用＋lastError」），**不要抛**
 *   ——抛出的异常由工具层按「读取未完成」如实转达，绝不编造状态。
 */
export type RoleStatusFn = (
  query: RoleStatusPayload,
  metadata?: ReportHandbackMetadata,
) => WatchdogToolResult | null | undefined | void | Promise<WatchdogToolResult | null | undefined | void>;

/** `contract_check` 只读 schema 主题（方案 P1.3 §3.1）：枚举与 `ContractCheckInput.topic` 同源；工具层/会话层/描述只读引用。 */
export const CONTRACT_SCHEMA_TOPICS = ["modules", "roster", "topology"] as const;
export type ContractSchemaTopic = (typeof CONTRACT_SCHEMA_TOPICS)[number];

/** `contract_check` 只读查询（2026-10-30 / 方案 v3 §3.2）。 */
export interface ContractCheckInput {
  flowId?: string;
  roleId?: string;
  /** 任务种类（T3 增 `"stage-request"`，与 `contract_check` schema 枚举同步；legacy 五项不变）。 */
  taskKind?: "dispatch" | "appointment" | "write" | "acceptance" | "shell" | "stage-request";
  moduleId?: string;
  /** 只读 schema 主题；给出时只返回该文档的字段表与最小合法 YAML 示例（不混入 run 摘要）。 */
  topic?: ContractSchemaTopic;
}
export type ContractCheckFn = (
  input: ContractCheckInput,
  metadata?: { roleId?: string; turnId?: string; runtime?: RuntimeKind },
) => string | null | undefined | void | Promise<string | null | undefined | void>;

/** `doc_format` 的可选裁剪参数（2026-11-09 文档格式权威说明，方案 P1.2 §4.1；仅详情模式生效）。 */
export type DocFormatPart = "fields" | "example" | "errors";

/** `doc_format` 只读格式查询（2026-11-09 文档格式权威说明，方案 P1.2 §4.1）。 */
export interface DocFormatInput {
  /** 文档格式 id（如 `project-intent/v1`）；缺省/空串 ⇒ 返回全部格式索引（模型无需先验 id）。 */
  format?: string;
  /** 可选缩小范围：仅字段表/加载级、仅最小合法样例、仅常见错误与修复。 */
  part?: DocFormatPart;
}

/**
 * `doc_format` 数据源的纯文本返回（S1）：与 `ContractCheckFn` 同型——数据源返回纯文本，
 * 由工具包装层统一生成 `{ok:true,message}`/`{ok:false,message}` 信封（不抛、不猜）。
 */
export type DocFormatResult = string | null | undefined | void | Promise<string | null | undefined | void>;

/**
 * `doc_format` 注入数据源（契约；实现方＝桌面窗口以静态注册表渲染提供）：
 * - **只读**：调用无任何副作用（不写盘、不入队、不改会话/权限/判定链），零磁盘 I/O；
 *   静态公开文本，不含角色/项目/run 事实；
 * - 缺省/空串 `format` ⇒ 格式索引；给出 `format` ⇒ 该格式详情（`part` 可裁剪）；
 * - 输出超 **8 KiB** 由工具层按 UTF-8 字节防御性截断并如实标注；数据层失败/无结果以
 *   null/空/抛错表达（工具层转 `{ok:false,message}`）。
 */
export type DocFormatFn = (
  input: DocFormatInput,
  metadata?: { roleId?: string; turnId?: string; runtime?: RuntimeKind },
) => DocFormatResult;

/**
 * `session_tail` 的注入数据源（桌面主进程经**受保护投影管线**产出；G-2 §4.2）。契约（实现方＝桌面窗口 W5）：
 * - **纯读**；必须沿既有受保护投影（凭据清洗 / display 保护，`runtime-history.ts::getSessionHistory`
 *   同路径）产出——**不得**直读裸 JSONL、不得输出未脱敏的原文敏感面；
 * - 返回该角色会话文件**尾部规范化行**（`<at> [user|assistant|tool] <一行文本，≤200 字/行、超长截断标注>`），
 *   头部**如实**给「来源文件 / 总行数 / 跳过的坏行数」；
 * - 「无会话历史」「读坏 / header 非法」以 `{ok:false, message}` 如实表达，**不抛、不猜**。
 */
export type SessionTailFn = (
  query: SessionTailPayload,
  metadata?: ReportHandbackMetadata,
) => WatchdogToolResult | null | undefined | void | Promise<WatchdogToolResult | null | undefined | void>;

/** 恢复动作集（G-2 §6.3，客户批准恰三值；不含禁用角色/删会话/改边界类动作）。 */
export interface InstallSkillPayload {
  /** 目标项目角色 id（不能是内置治理角色；校验在能力实现侧）。 */
  roleId: string;
  /** 技能名（稳定短 slug；落盘位置 `docs/skills/<name>/`）。 */
  name: string;
}

/**
 * 技能安装/卸载回执（G-4 §3.2，形状冻结；测试逐条钉住）——三态如实：
 * - `ok:true`＋`action:"installed"|"uninstalled"`＝**已校验（登记/含角色）且已尝试激活**；
 *   `effective:"rebuilt"`＝目标会话已重建、即刻生效；`effective:"next-session"`＝目标正在跑轮次、
 *   不打断——新会话起生效（**如实延迟态，不是错误**）；`path`＝技能文件路径（`docs/skills/<name>/SKILL.md`）、
 *   `digest`＝运行期算的 sha256（展示可截前 12 位）；`note` 为可选如实补充。
 * - `ok:false`＋`reason`＋`message`＝**未执行、零副作用**。`reason` 机读标识（建议枚举：
 *   `not-registered` 落盘/登记不存在、`role-not-listed` 登记未含目标角色、`role-not-found`
 *   角色不存在或为内置治理角色、`not-customer-turn` 非客户消息发起的轮次（护栏）、
 *   `registration-unchanged` 卸载时登记未撤销、`rebuild-failed` 激活失败）；`message` 一句人话，
 *   文案枚举沿产品设计 §3.3。
 */
export type InstallSkillReceipt =
  | {
      ok: true;
      action: "installed" | "uninstalled";
      roleId: string;
      name: string;
      path: string;
      digest: string;
      effective: "rebuilt" | "next-session";
      note?: string;
    }
  | { ok: false; reason: string; message: string };

/**
 * `install_skill` 的注入能力（**只给内置治理角色**；未注入 ⇒ 工具不注册）。
 * 纪律（沿 `dispatch_task` 先例）：**工具不写盘**——本能力只**校验（角色/登记/含角色；护栏①：仅
 * 客户消息发起的轮次可执行，非客户轮次以 `not-customer-turn` 如实拒绝）→ 激活（复用既有重建；
 * 在跑不打断 ⇒ `effective:"next-session"`）→ 回执**；失败一律 fail-closed＝**未执行、零副作用**。
 * **安装不改变任何角色的写边界**（技能是必读资料，不是边界/写权）——能力实现不得据此授予任何写权。
 */
export type InstallSkillFn = (
  payload: InstallSkillPayload,
  metadata?: ReportHandbackMetadata,
) => Promise<InstallSkillReceipt>;

/**
 * `uninstall_skill` 的注入能力（**只给内置治理角色**；未注入 ⇒ 工具不注册）。
 * 纪律同 `InstallSkillFn`；卸载专有两钉：**先改登记再卸载**——能力须校验登记确已撤销，未撤销以
 * `registration-unchanged` 拒绝（防「工具说撤了、登记没变」）；**文件保留**——只撤登记语义、不删
 * `docs/skills/<name>/` 文件本体（「效果已撤」与「字节已清」如实二分陈述）。**卸载不改变任何角色的
 * 写边界**。
 */
export type UninstallSkillFn = (
  payload: InstallSkillPayload,
  metadata?: ReportHandbackMetadata,
) => Promise<InstallSkillReceipt>;

// —————————————— 角色能力安装：MCP 安装/卸载（G-4 V2 wave A；只给内置治理角色 注入，注入才注册） ——————————————
//
// 依据：客户 2026-10-16「按推荐批准，开始实施」＝V2（外来 MCP 按角色安装）分批实施（设计
// `角色卡/产品/docs/design/2026-10-16_design_role-capability-install.md` §五/§九，实施 P1 Claude→P2 Codex→P3 Pi；
// 本波 wave A＝契约层）。符号冻结（单一来源＝本模块）：读取器在 `src/common/runtime-core/mcp-declarations.ts`、
// Service 在 providerFor 按角色读取并注入 `RuntimeProviderOptions.installedMcpServers`（适配器纯消费，
// 三平台装配属各自批次）。两工具均**只给内置治理角色**——未注入 ⇒ 工具不存在（沿技能版「注入才注册」）。
// 本层纪律同技能版：**工具不写盘**（落盘＝su 的 `write_file`，「先落盘再激活」的镜像）；工具只
// **校验＋激活＋回执**（校验/激活在注入能力侧＝桌面 handler；激活复用既有重建，在跑不打断）。
//
// 诚实面（V2 定格，评估＋三平台 P0 探针实证；面向客户文案不得宣称逐调用受审）：外来 MCP 工具在
// server 进程内执行、**不经过 ANS 门禁**（不属于 `write_file`/`run_shell` 任一受治理面）——安装一个
// MCP＝给该角色开一片**门禁之外的新动作面**（动作面边界＝server 自己提供什么）＝**能力级授予**；
// 卸载＝下次会话摘除（进程随会话消亡、零平台残留），但**已发生的副作用不可撤**。安装不改变任何
// 角色的写边界（那是 ANS 门禁面的事，与 MCP 执行面是两个事实——回执与文案如实二分，不混说）。

/**
 * 已安装 MCP server 的中立声明视图（G-4 V2；**stdio 限定**——HTTP/URL 不列入，裁定③）。
 * `env` 值只允许**字面量**或 `env:NAME` **引用**（真值由各平台适配器自持展开自进程环境，
 * **绝不落声明文件**；`!` 开头形态＝坏件，读取器拒）；`name` 仅 `[A-Za-z0-9_-]`（读取器校验）。
 * 消费面：Service 读取后随 `RuntimeProviderOptions.installedMcpServers` 注入（适配器纯消费、
 * **不各自去找文件**——单一来源、三平台同形）。
 */
export interface InstalledMcpServerV1 {
  name: string;
  /** 可执行命令（按 argv 直接 spawn、**不经 shell**——沿 run_shell 先例；参数走 `args`）。 */
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
}

/** `install_mcp` / `uninstall_mcp` 载荷（G-4 V2 §5.1）：目标角色与 MCP 名（稳定短 slug，与 `docs/mcp/<name>.md` 一致）。 */
export interface InstallMcpPayload {
  /** 目标项目角色 id（不能是内置治理角色；校验在能力实现侧）。 */
  roleId: string;
  /** MCP 名（稳定短 slug；声明文件位置 `docs/mcp/<name>.md`）。 */
  name: string;
}

/**
 * MCP 安装/卸载回执（G-4 V2，形状冻结、**沿 `InstallSkillReceipt` 体格**；测试逐条钉住）——三态如实：
 * - `ok:true`＋`action:"installed"|"uninstalled"`＝**已校验（声明/含角色）且已尝试激活**；
 *   `effective:"rebuilt"`＝目标会话已重建、即刻生效；`effective:"next-session"`＝目标正在跑轮次、
 *   不打断——新会话起生效（**如实延迟态，不是错误**）；`path`＝声明文件路径（`docs/mcp/<name>.md`）、
 *   `digest`＝声明文件**当刻字节** sha256（运行期算——「哈希只能由代码算」，展示可截前 12 位）；
 *   `note` 为可选如实补充。
 * - `ok:false`＋`reason`＋`message`＝**未执行、零副作用**。`reason` 机读标识（枚举沿技能版：
 *   `not-registered` 声明文件不存在、`role-not-listed` 声明未含目标角色、`role-not-found`
 *   角色不存在或为内置治理角色、`not-customer-turn` 非客户消息发起的轮次（护栏）、
 *   `registration-unchanged` 卸载时声明未撤销、`rebuild-failed` 激活失败）；`message` 一句人话，
 *   文案枚举沿技能版逐字体格（`MCP 未登记：docs/mcp/<name>.md 不存在——先落盘再安装；未执行。` 等）。
 */
export type InstallMcpReceipt =
  | {
      ok: true;
      action: "installed" | "uninstalled";
      roleId: string;
      name: string;
      path: string;
      digest: string;
      effective: "rebuilt" | "next-session";
      note?: string;
    }
  | { ok: false; reason: string; message: string };

/**
 * `install_mcp` 的注入能力（**只给内置治理角色**；未注入 ⇒ 工具不注册）。纪律同 `InstallSkillFn`：
 * **工具不写盘**——本能力只**校验（角色/声明/含角色；护栏：仅客户消息发起的轮次可执行，非客户
 * 轮次以 `not-customer-turn` 如实拒绝）→ 激活（复用既有重建；在跑不打断 ⇒ `effective:"next-session"`）
 * → 回执**；失败一律 fail-closed＝**未执行、零副作用**。**安装不改变任何角色的写边界**；但安装
 * 改变的是「该角色新会话装配哪些外来 MCP」——外来 MCP 工具本就在 ANS 门禁之外执行＝**能力级授予**
 * （非逐调用受审，§5.3 诚实面）——能力实现与回执文案**不得宣称逐调用受审**。
 */
export type InstallMcpFn = (
  payload: InstallMcpPayload,
  metadata?: ReportHandbackMetadata,
) => Promise<InstallMcpReceipt>;

/**
 * `uninstall_mcp` 的注入能力（**只给内置治理角色**；未注入 ⇒ 工具不注册）。
 * 纪律同 `InstallMcpFn`；卸载专有两钉：**先改声明再卸载**——能力须校验声明确已撤销，未撤销以
 * `registration-unchanged` 拒绝（防「工具说撤了、声明没变」）；**声明文件保留**——只撤装配语义、
 * 不删 `docs/mcp/<name>.md`（「效果已撤」与「文件仍在」如实二分）。**卸载＝下次会话摘除**；已发生的
 * 副作用不可撤（历史事实如实陈述）。**卸载不改变任何角色的写边界**。
 */
export type UninstallMcpFn = (
  payload: InstallMcpPayload,
  metadata?: ReportHandbackMetadata,
) => Promise<InstallMcpReceipt>;

/** Host-only configuration values created by Core; no existing effect callback is accepted. */
export interface RuntimeBlockedRoleCapabilityCallbacks {
  installSkill: InstallSkillFn;
  uninstallSkill: UninstallSkillFn;
  installMcp: InstallMcpFn;
  uninstallMcp: UninstallMcpFn;
}
export type RuntimeRoleCapabilityTool = "install_skill" | "uninstall_skill" | "install_mcp" | "uninstall_mcp";
/** Ordinary identity-bound observations, never a model argument or an authority/effect token. */
export interface RuntimeBlockedRoleCapabilityFacts {
  source: "core-blocked-role-capability-callbacks";
  mechanism: "no-effect-rejection-v1";
  status: "bound" | "unknown";
  roleId: string;
  runtime: RuntimeKind;
  registryDigest: string;
  guardedTools: readonly RuntimeRoleCapabilityTool[];
  unguardedTools: readonly RuntimeRoleCapabilityTool[];
  corePlanId?: string;
  nativePlanId?: string;
  nativeConfigDigest?: string;
  sessionId?: string;
  reasons: readonly string[];
}

export type RequestRequirementChangeKind = "scope" | "authorization" | "constraint" | "cost" | "other";

/**
 * `request_requirement_change` 载荷：`flowId` 与 `intentId` **至少给一个**（归属校验/去重由应用判定）。
 * `summary`/`rationale` 必填非空且有界；`impact`/`proposedIntentPatch` 可选有界（工具层上限见 schema）。
 * `proposedIntentPatch` 只是给主理的**建议**文本——本工具不替客户修改意图文件，也不产生客户确认。
 */
export interface RequestRequirementChangeInput {
  flowId?: string;
  intentId?: string;
  /** C 批新增归属键：无 flow 的需求变更可用 taskId（flowId|intentId|taskId 至少一个）。 */
  taskId?: string;
  changeKind: RequestRequirementChangeKind;
  summary: string;
  rationale: string;
  impact?: string;
  proposedIntentPatch?: string;
}

/**
 * `request_requirement_change` 的如实回执（形状冻结；工具层**原样**转达）。
 * `ok:true`＋`code:"dispatched"`＝应用已登记申请并进入**需求变更审批**（审批卡可由**提案角色
 * Rapporteur 或统筹**发起/持有；「替我决策」开启时由判断 agent 按推荐项决定，未开启时客户手选）——
 * **`dispatched` 只表示已提交、不代表通过**，申请≠批准，也不代表意图已变更；**发起方不得自批**；
 * 主理不审批，只在批准后执行意图变更。其余 code 为如实的未提交/已提交原因（`rejected`＝应用在派发
 * 前退回报告员，不代表客户拒绝）。
 */
export interface RequestRequirementChangeResult {
  ok: boolean;
  code: "dispatched" | "already-dispatched" | "invalid" | "intent-not-found" | "flow-not-found" | "unavailable" | "rejected";
  message: string;
  flowId?: string;
  intentId?: string;
  requestId?: string;
}

/** `request_requirement_change` 注入能力（意图校验/去重/派发/账本/系统行由应用实现；未注入 ⇒ 工具不注册）。 */
export type RequestRequirementChangeFn = (input: RequestRequirementChangeInput) => Promise<RequestRequirementChangeResult>;

// —————————————— 全局任务状态 / 版本决策能力（2026-11-02；注入才注册） ——————————————

/**
 * `project_state` 只读能力（注入才注册）：返回文本摘要投影（A1 生成，≤8 KiB）；
 * 工具层按 `PROJECT_STATE_TOOL_MAX_BYTES` 再做硬截断防御。纯读、零写入——不写账本/manifest/文档，
 * 不改变任务状态/run 状态/验收/写权。未注入 ⇒ 工具不存在（结构性 fail-closed）。
 * 注入面由编排/桌面注入端决定：全部内置治理角色（chief 完整、其余按会话角色裁剪），项目 worker 不注入。
 */
export type ProjectStateFn = (
  query: ProjectStateQuery & { definitionId?: string },
  metadata?: ReportHandbackMetadata,
) => ProjectStateToolResult | Promise<ProjectStateToolResult>;

/**
 * `project_note` 受控备注能力（注入才注册；只给 trio chief）：
 * 应用校验后 append-only 写 `project.focus`/`project.note`。备注**不是机器事实、不是批准/验收证据**；
 * 不改变任务 status/closed、run state/pin、manifest 或文档。未注入 ⇒ 工具不注册。
 */
export type ProjectNoteFn = (
  input: ProjectNoteInput,
  metadata?: ReportHandbackMetadata,
) => ProjectNoteResult | Promise<ProjectNoteResult>;

/**
 * `request_version_decision` 版本决策申请能力（注入才注册；只给 trio chief）。
 * 幕僚只提议；应用发 application-owned decision 卡，由客户或「替我决策」判断 agent 决定；
 * 执行只做机器部分（记录路线/目标版本；新版本开发新建 flow/run、关闭旧 flow 全部活动 run、orphan 旧申请），
 * **不写文档、不派角色、不创建任务**。`signal`（第二位置参数，沿 `ShellEscalationFn` 先例）用于
 * 发起轮次中止 → `request.orphaned(reason:"initiator-aborted")`，不执行。未注入 ⇒ 工具不注册。
 */
export type RequestVersionDecisionFn = (
  input: VersionDecisionRequest,
  signal?: AbortSignal,
) => Promise<VersionDecisionResult>;

// —————————————— Batch 3.5 提交能力（C1d；注入才注册、只提交不批准） ——————————————
//
// 三工具与注入实现（S5 编排 / D1b 桌面）的共同契约：工具只做参数形状校验与角色门控，
// 然后**恰好调用能力一次**并如实转达结构化回执；绝不批准、绝不发客户卡、绝不签发许可、
// 绝不直接写账本/项目文件。能力实现负责接入 C2c Service（VCA/stable-write/refactor）
// 与 at/baseTrunk 等应用侧事实（不由模型自报）。

/** 提交工具参数上界（工具层与 `schema.ts` 单一来源；超限拒绝、不截断）。 */
export const VCA_SUBMISSION_TARGETS_MAX = 64;
export const VCA_SUBMISSION_PATH_MAX_CHARS = 500;
export const REFACTOR_SCOPE_ITEMS_MAX = 64;
export const STABLE_WRITE_CONTENT_MAX_CHARS = 262144;

/** VCA 目标声明（与 C2c `VersionChangeTargetDraft` 同字段；kind 放宽为 string 以便服务给出 `vca-target-invalid`）。 */
export interface VersionChangeTargetSubmission {
  kind: string;
  path: string;
  action: VersionChangeTargetAction;
  from?: string;
  roleId?: string;
  /** Direct submission CAS: null requires absence; application recomputes actual bytes. */
  expectedFromSha256?: string | null;
}

/** `submit_version_change` 能力输入（身份由工具从 `scope.roleId` 填入，不接受模型自报）。 */
export interface SubmitVersionChangeInput {
  kind: VersionChangeKind;
  initiatorRoleId: VersionChangeInitiatorRoleId;
  flowId: string;
  summary: string;
  targets: VersionChangeTargetSubmission[];
  amendmentId?: string;
  amendmentDocPath?: string;
  bootstrap?: boolean;
  /** Required on the direct path; optional only for historical caller compatibility. */
  operationId?: string;
  baseTrunk?: TrunkCommitRef | null;
  /** Explicit linkage only; app validates the old same-flow pending record. Never infer from text. */
  supersedesApplicationId?: string;
}

/** 结构化回执（Batch 3.5 三工具同形；`errorCode` 对齐 C2c 冻结错误码）。 */
export interface SubmitVersionChangeResult {
  ok: boolean;
  applicationId?: string;
  status?: VersionChangeStatus | DirectActionStatus;
  errorCode?: VersionChangeErrorCode;
  message?: string;
  operationId?: string;
  journalId?: string;
  baseDigest?: string | null;
  targetDigest?: string | null;
  receipt?: DirectActionReceipt;
}

export type SubmitVersionChangeFn = (
  input: SubmitVersionChangeInput,
  signal?: AbortSignal,
) => Promise<SubmitVersionChangeResult>;

/** Git requests carry template data only. Host identity/repo/task/run/current authority are closed over. */
export interface GitQueryRequest {
  operationId: string;
  template: GitQueryTemplate;
  target?: GitOid;
  other?: GitOid;
  paths?: string[];
  limit?: number;
}
export type GitCandidateRequest = { operationId: string; base: GitBasis } & (
  | { action: "commit"; paths: string[]; message: string }
  | { action: "integrate"; candidates: GitOid[]; message: string }
  | { action: "revert"; commit: GitOid; mainline?: number; message: string }
  | { action: "init"; message: string });
export interface GitPublishRequest {
  operationId: string;
  target: "documents" | "delivery";
  expected: GitBasis;
  candidate: GitOid;
  criteria: GitEvidenceRef[];
  evidence: GitEvidenceRef[];
  creatorCloseOperationId?: string;
}
export type GitQueryFn = (input: GitQueryRequest, signal?: AbortSignal) => Promise<GitCapabilityResult>;
export type GitCandidateFn = (input: GitCandidateRequest, signal?: AbortSignal) => Promise<GitCapabilityResult>;
export type GitPublishFn = (input: GitPublishRequest, signal?: AbortSignal) => Promise<GitCapabilityResult>;

/** Strong input for the new path; identity is still populated from trusted scope. */
export interface DirectSubmitVersionChangeInput extends SubmitVersionChangeInput {
  operationId: string;
  baseTrunk: TrunkCommitRef | null;
  targets: (VersionChangeTargetSubmission & { expectedFromSha256: string | null })[];
}

export type RunChangeMode = "continue-frozen" | "stop-and-restart" | "stop";
export const RUN_CHANGE_MODES: readonly RunChangeMode[] = Object.freeze([
  "continue-frozen", "stop-and-restart", "stop",
]);
/** Identity is bound by the application when injecting these functions, never in tool args. */
export interface SelectRunChangeInput {
  operationId: string;
  runId: string;
  expectedPinDigest: string;
  targetTrunk: TrunkCommitRef;
  mode: RunChangeMode;
  reason: string;
}
export type SelectRunChangeResult = DirectActionReceipt & { runId?: string; replacementRunId?: string };
export type SelectRunChangeFn = (input: SelectRunChangeInput, signal?: AbortSignal) => Promise<SelectRunChangeResult>;

/**
 * The application derives `baseDigest` from the effective trunk manifest digest and `plan.sha256`
 * from the actual plan bytes; a model-supplied value is only an assertion, and a mismatch is
 * rejected with the existing plan-base-conflict / plan-hash-drift codes. `runId` is bound by the
 * desktop host from the current actually-assigned task; a model self-report is only an assertion.
 */
export interface CompleteTeamPlanInput {
  operationId: string;
  flowId: string;
  /**
   * T3 B3.1（2026-11-10，v1.3 §5.1 `complete_team_plan` v4）：fixed 路径的 workflowId。
   * - fixed 模式**必需**：权威值由应用按当前真实受派任务绑定（宿主可信身份），模型自报仅为断言、
   *   不被采信；legacy 模式不要求、不消费（旧形状逐字合法）。
   * - `runId`/`baseDigest` 是 **legacy 字段**：fixed 路径出现即由应用服务拒绝
   *   （`baseline-legacy-field-forbidden`；由服务/编排校验，本层不代做业务判定）。
   */
  workflowId?: string;
  runId?: string;
  baseDigest?: string;
  plan: { path: string; sha256?: string; version: number };
}
export type CompleteTeamPlanFn = (input: CompleteTeamPlanInput, signal?: AbortSignal) => Promise<DirectActionReceipt>;

export interface SubmitExecutionContractInput {
  contract: DurableExecutionContract;
}
export type SubmitExecutionContractFn = (
  input: SubmitExecutionContractInput, signal?: AbortSignal,
) => Promise<DurableResult<DurableFactReceipt>>;

export interface ActivateRoleDocumentsInput {
  operationId: string;
  flowId: string;
  planRef: SnapshotArtifactRef;
  d3DecisionId: string;
  rosterRef: SnapshotArtifactRef;
  targetRoleId: string;
  documents: {
    card: { path: string; sha256: string };
    boundaryMd: { path: string; sha256: string };
    boundaryYaml: { path: string; sha256: string };
  };
}
/** Successful activation binds the exact validated documents to a new immutable version. */
export type ActivateRoleDocumentsResult = DirectActionReceipt & (
  | { ok: true; activationDigest: string; evidence?: ActiveRoleEvidence }
  | { ok: false; activationDigest?: string; evidence?: ActiveRoleEvidence });
export type ActivateRoleDocumentsFn = (input: ActivateRoleDocumentsInput, signal?: AbortSignal) => Promise<ActivateRoleDocumentsResult>;

export interface CloseCreatedTaskInput {
  operationId: string;
  taskId: string;
  runId: string;
  basisDigest: string;
  reportRef: SnapshotArtifactRef;
  /** Closure verdict reuses task.closed; execution/cancellation stays on its own chain. */
  outcome: TaskClosedOutcome;
  note?: string;
}
export type CloseCreatedTaskResult = DirectActionReceipt & { taskId: string } & (
  | { ok: true; eventId: string; taskStatus: string }
  | { ok: false; eventId?: string; taskStatus?: string });
export type CloseCreatedTaskFn = (input: CloseCreatedTaskInput, signal?: AbortSignal) => Promise<CloseCreatedTaskResult>;

/**
 * T3 B2（MF-IR-2 / AC-18 / v1.3 §3.5）：fixed `close_created_task` v2 的**模型可见入参**。
 * 可信身份（`projectRoot`/`actorRoleId`）由应用注入端绑定，**绝不来自模型参数**；形状不含
 * `runId/basisDigest/reportRef`（legacy 走上方 `CloseCreatedTaskInput`，逐字保留）。真实创建者/
 * 报告/状态/幂等由 fixed 服务核验，不触 trunk/CAS。
 */
export interface FixedCloseCreatedTaskInput {
  operationId: string;
  taskId: string;
  outcome: TaskClosedOutcome;
  note?: string;
}

/** fixed `close_created_task` v2 回执（`workflowService.closeTask` 直出；**不是** legacy `DirectActionReceipt`）。 */
export type FixedCloseCreatedTaskResult =
  | {
    ok: true;
    taskId: string;
    outcome: TaskClosedOutcome;
    workflowId?: string;
    stage?: WorkflowStage;
    eventId: string;
    operationId: string;
    replay: boolean;
    stageCompleted: boolean;
  }
  | { ok: false; code: string; message: string; missing?: string[] };
export type FixedCloseCreatedTaskFn = (
  input: FixedCloseCreatedTaskInput,
  signal?: AbortSignal,
) => Promise<FixedCloseCreatedTaskResult>;

/**
 * T3 B2（MF-IR-3 / AC-24 / v1.3 §4.2 A8）：fixed `activate_role_documents` v2 的**模型可见入参**。
 * 可信 `projectRoot` 由应用注入端绑定；roster/提案决定/三文档 hash 由 fixed 服务重算核验
 * （`activation-hash-drift` 等 fail-closed），写 `role.activated`；不写 trunk、不发 appointment-write 卡。
 * legacy 走上方 `ActivateRoleDocumentsInput`（逐字保留）。
 */
export interface FixedActivateRoleDocumentsInput {
  operationId: string;
  flowId: string;
  workflowId: string;
  proposalDecisionId: string;
  targetRoleId: string;
  /** B17（2026-11-11，RR12）：fixed 模式 hash 可省略——应用在激活前按实际字节重算并回填。 */
  roster: { path: string; sha256?: string };
  documents: {
    card: { path: string; sha256?: string };
    boundaryMd: { path: string; sha256?: string };
    boundaryYaml: { path: string; sha256?: string };
  };
}

/** fixed `activate_role_documents` v2 回执（`workflowService.activateRoleDocumentsFixed` 直出）。 */
export type FixedActivateRoleDocumentsResult =
  | {
    ok: true;
    workflowId: string;
    roleId: string;
    rosterSha256: string;
    activationKey: string;
    replay: boolean;
    stageCompleted: boolean;
  }
  | { ok: false; code: string; message: string; missing?: string[] };
export type FixedActivateRoleDocumentsFn = (
  input: FixedActivateRoleDocumentsInput,
  signal?: AbortSignal,
) => Promise<FixedActivateRoleDocumentsResult>;

interface ChiefPendingDecisionRequestBase {
  requestId: string;
  baseDigest: string;
  delegationRevision: number;
  originRoleId: string;
  flowId?: string;
  runId?: string;
  taskId?: string;
  question: string;
  options: readonly { id: string; label: string; description?: string; recommended?: boolean }[];
  evidenceRefs: readonly SnapshotArtifactRef[];
}

export const DURABLE_CHIEF_DECISION_CARD_KINDS = Object.freeze([
  "intent-confirm", "proposal", "appointment", "workflow-start", "document-revision", "merge-main", "workflow-blocked-scope", "execution-contract",
] as const);
export type DurableChiefDecisionCardKind = typeof DURABLE_CHIEF_DECISION_CARD_KINDS[number];

/** Only the application binds a verified durable card, its generation and its selection mode. */
export interface DurableChiefPendingDecisionRequest extends ChiefPendingDecisionRequestBase {
  cardKind: DurableChiefDecisionCardKind;
  durableWorkflow: { generation: number; multiple: boolean; proposalQuestions?: readonly ProposalDecisionQuestion[] };
}

type LegacyChiefPendingDecisionRequest = ChiefPendingDecisionRequestBase & {
  cardKind: "appointment" | "acceptance" | "decision" | "proposal";
  durableWorkflow?: never;
};

export type ChiefPendingDecisionRequest = LegacyChiefPendingDecisionRequest | DurableChiefPendingDecisionRequest;
export type DecidePendingRequestInput = {
  requestId: string;
  baseDigest: string;
  delegationRevision: number;
  reason: string;
} & ({ disposition: "select"; selected: string[] }
  | { disposition: "reject" | "revise"; selected?: never });
export type DecidePendingRequestResult =
  | { ok: true; requestId: string; status: "settled"; source: Extract<import("./trunk.ts").DirectActionSource, { kind: "chief-delegated" }> }
  | { ok: false; requestId: string; status: "pending" | "stale" | "rejected"; errorCode: string; message: string };
export type DecidePendingRequestFn = (input: DecidePendingRequestInput, signal?: AbortSignal) => Promise<DecidePendingRequestResult>;

/** A real chief identity in a separate bounded decision turn breaks the busy-main-turn wait cycle.
 * This context has no production write/dispatch/shell/MCP authority. Host enforces bounds/tools.
 * Never route it through the former judge or infer a decision from a recommended option. */
export interface ChiefDecisionExecutionContext {
  roleId: "chief";
  executionId: string;
  mode: "bounded-decision";
  request: ChiefPendingDecisionRequest;
  productionWriteAuthority: false;
  tools: readonly ["decide_pending_request"];
  limits: { maxTurns: number; timeoutMs: number; maxAttempts: number };
}

function validProposalQuestions(questions: readonly ProposalDecisionQuestion[], options: ChiefPendingDecisionRequestBase["options"]): boolean {
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > 16) return false;
  const remaining = new Set(options.map(option => option.id));
  if (!["accept", "revise", "reject"].every(id => remaining.delete(id))) return false;
  const questionIds = new Set<string>();
  for (const question of questions) {
    if (!question || typeof question !== "object" || typeof question.id !== "string"
      || !/^[a-z][A-Za-z0-9-]{0,63}$/.test(question.id) || questionIds.has(question.id)
      || typeof question.label !== "string" || question.label !== question.label.trim()
      || question.label.length < 1 || question.label.length > 160 || /[\x00-\x1f\x7f]/.test(question.label)
      || typeof question.required !== "boolean" || !Array.isArray(question.optionIds)
      || question.optionIds.length < 1 || question.optionIds.length > 4
      || !Array.from(question.optionIds).every(id => typeof id === "string"
        && /^answer-[a-f0-9]{32}$/.test(id) && remaining.delete(id))) return false;
    questionIds.add(question.id);
  }
  return remaining.size === 0;
}

function isChiefPendingDecisionCard(request: ChiefPendingDecisionRequest): boolean {
  const binding = request.durableWorkflow;
  if (binding === undefined) return ["appointment", "acceptance", "decision", "proposal"].includes(request.cardKind);
  return !!binding && typeof binding === "object" && !Array.isArray(binding)
    && Number.isSafeInteger(binding.generation) && binding.generation >= 1
    && typeof binding.multiple === "boolean"
    && (DURABLE_CHIEF_DECISION_CARD_KINDS as readonly string[]).includes(request.cardKind)
    && request.evidenceRefs.length > 0 && Array.from(request.evidenceRefs).every(isSnapshotArtifactRef)
    && Array.from(request.options).every(option => !!option && Array.from(option.id).length <= 500
      && !/[\x00-\x1f]/.test(option.id))
    && (request.cardKind !== "execution-contract" || request.options.length === 3
      && ["approve-execution-contract", "revise-execution-contract", "reject-execution-contract"]
        .every(id => request.options.some(option => option.id === id)))
    && (binding.proposalQuestions === undefined
      ? !binding.multiple || request.cardKind === "appointment"
      : binding.multiple && request.cardKind === "proposal" && validProposalQuestions(binding.proposalQuestions, request.options));
}

export function isChiefDecisionExecutionContext(value: unknown): value is ChiefDecisionExecutionContext {
  if (!value || typeof value !== "object") return false;
  const context = value as ChiefDecisionExecutionContext;
  return context.roleId === "chief" && context.mode === "bounded-decision"
    && typeof context.executionId === "string" && context.executionId.trim().length > 0
    && context.productionWriteAuthority === false && Array.isArray(context.tools)
    && context.tools.length === 1 && context.tools[0] === "decide_pending_request"
    && !!context.request && typeof context.request === "object"
    && typeof context.request.requestId === "string" && context.request.requestId.trim().length > 0
    && typeof context.request.baseDigest === "string" && /^[a-f0-9]{64}$/i.test(context.request.baseDigest)
    && Number.isSafeInteger(context.request.delegationRevision) && context.request.delegationRevision >= 0
    && typeof context.request.originRoleId === "string" && context.request.originRoleId.trim().length > 0
    && typeof context.request.question === "string" && context.request.question.trim().length > 0
    && Array.isArray(context.request.options) && context.request.options.length > 0
    && context.request.options.every(option => !!option && typeof option.id === "string"
      && option.id.trim().length > 0 && typeof option.label === "string" && option.label.trim().length > 0)
    && new Set(context.request.options.map(option => option.id)).size === context.request.options.length
    && Array.isArray(context.request.evidenceRefs) && context.request.evidenceRefs.every(isSnapshotArtifactRef)
    && isChiefPendingDecisionCard(context.request)
    && !!context.limits && [context.limits.maxTurns, context.limits.timeoutMs, context.limits.maxAttempts]
      .every(limit => Number.isSafeInteger(limit) && limit > 0);
}

/** `submit_refactor` 能力输入（convener 唯一发起；`roleId` 同样由工具填入）。 */
export interface SubmitRefactorInput {
  roleId: string;
  flowId: string;
  title: string;
  reason: string;
  scope: RefactorRequestScope;
}

export interface SubmitRefactorResult {
  ok: boolean;
  requestId?: string;
  status?: RefactorRequestStatus;
  errorCode?: RefactorErrorCode;
  message?: string;
}

export type SubmitRefactorFn = (
  input: SubmitRefactorInput,
  signal?: AbortSignal,
) => Promise<SubmitRefactorResult>;

// —————————————— 2026-11-05：方案升级报告（plan escalation；convener 唯一发起） ——————————————
//
// 背景（真机）：方案/验收要求不可执行时（如 E0 要求应用无法创建/证明的 OS 级隔离身份），角色只能反复报告
// blocked，缺少「判定方案不对 → 客户裁决（修订方案/提供环境/继续/终止）」的出口。本能力只做一件事：
// convener 向客户提交一张**应用发行的客户主权卡**；卡不进判断器/委托/@决策，申请≠批准；工具不派发、
// 不写文档、不改任何需求或验收标准——客户裁定后由应用按对应治理路径通知/唤醒相应角色。

export type PlanEscalationCategory = "scheme" | "environment" | "authority" | "evidence";
export const PLAN_ESCALATION_CATEGORIES: readonly PlanEscalationCategory[] = Object.freeze([
  "scheme",
  "environment",
  "authority",
  "evidence",
]);
/** 方案升级报告 requestId 形如 `plan-escalation-<flowId>`（同 flow 至多一张在途卡）。 */
export const PLAN_ESCALATION_REQUEST_ID_PATTERN = "^plan-escalation-[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$";
export const PLAN_ESCALATION_SUMMARY_MAX = 2000;
export const PLAN_ESCALATION_ERROR_CODES: readonly PlanEscalationErrorCode[] = Object.freeze([
  "plan-escalation-invalid",
  "plan-escalation-conflict",
  "plan-escalation-channel-unavailable",
  "plan-escalation-role-not-allowed",
]);

/** 客户主权卡的选项词汇（与 customer-input 的反代选排除表同一冻结词汇）。 */
export type PlanEscalationChoice =
  | "escalation-revise"
  | "escalation-environment"
  | "escalation-continue"
  | "escalation-stop";

/** `report_plan_escalation` 能力输入（roleId 由工具从会话身份填入，不接受模型自报）。 */
export interface PlanEscalationInput {
  roleId: string;
  flowId: string;
  category: PlanEscalationCategory;
  summary: string;
}

export type PlanEscalationErrorCode =
  | "plan-escalation-invalid"
  | "plan-escalation-conflict"
  | "plan-escalation-channel-unavailable"
  | "plan-escalation-role-not-allowed";

export interface PlanEscalationResult {
  ok: boolean;
  requestId?: string;
  /** 卡已提交呈现（等待客户本人裁决；申请≠批准）。 */
  status?: "presented";
  errorCode?: PlanEscalationErrorCode;
  message?: string;
}

export type PlanEscalationFn = (
  input: PlanEscalationInput,
  signal?: AbortSignal,
) => Promise<PlanEscalationResult>;

/** `request_stable_write` 能力输入：仅 `docs/workflow.md`（role-card/boundary 走 appointment-write）。 */
export interface RequestStableWriteInput {
  roleId: string;
  kind: "workflow";
  /** 提议写入的完整最终内容（targetSha256/baseSha256 由应用计算）。 */
  content: string;
}

export interface RequestStableWriteResult {
  ok: boolean;
  requestId?: string;
  status?: StableWriteStatus;
  errorCode?: StableWriteErrorCode;
  message?: string;
}

export type RequestStableWriteFn = (
  input: RequestStableWriteInput,
  signal?: AbortSignal,
) => Promise<RequestStableWriteResult>;

// —————————————— 推理与推理强度（G-5 wave 1 契约层；冻结符号，单一来源＝本模块） ——————————————
//
// 依据：客户 2026-10-16「按推荐批准，开始实施」＝ G-5（推理与推理强度）；评估
// `角色卡/运行时核心/docs/fix/2026-10-16_assess_reasoning-and-effort.md`（§五 请求面/§六 呈现面）、
// 产品设计 `角色卡/产品/docs/design/2026-10-16_design_reasoning-and-effort.md`。两层：
//
// ①请求面＝中立档位 `ReasoningEffortV1`（PM 冻结恰五值）＋`RuntimeProviderOptions.reasoningEffort`。
// Service 在 providerFor 按运行时读 env（`ANS_CLAUDE_REASONING_EFFORT`/`ANS_CODEX_REASONING_EFFORT`
// /`ANS_PI_REASONING_EFFORT`）、归一（合法五值，trim＋忽略大小写；未设/空串＝未设；其余＝按未设处理
// ＋诊断，**绝不毁会话**）后注入。**未设（字段缺席）＝交给平台默认策略**，不等于原生请求零参数，
// 也不允许恢复时无意沿用旧显式档位；适配器消费中立配置（各平台默认与兼容落点见
// `RuntimeProviderOptions.reasoningEffort` 注释）。
//
// ②呈现面＝推理事实通道（三段式，沿工具事件"事实→核心投影→呈现"纪律）：
// · 适配器只产事实 `RuntimeReasoningFactsV1`（经 `kind:"message"` 事件的 `detail` 承载，
//   `RuntimeReasoningEventDetailV1`；**绝不直上屏、绝不自行脱敏**）；
// · **核心投影单点**＝`createToolDisplayContext().projectReasoningDetail`（实现于
//   `src/common/runtime-core/tool-display.ts`），Service 在 emit/历史读取对 `detail.source==="reasoning"`
//   恰一次调用——脱敏＋预算在此发生；
// · 消费方（桌面渲染/回放）只渲染投影形 `RuntimeReasoningDisplayDetailV1`（或如实诊断形
//   `RuntimeReasoningDisplayDiagnosticDetailV1`）。折叠行文案「已思考 N 秒 ▸」由消费方从
//   `status`/`durationMs` 合成：**有真实时长信号才显示秒数、平台省略内容时不假装有内容**
//   （无时长文案用「推理内容 ▸」类如实措辞；文案终形归桌面UI，本层只冻数据面）。

/** 中立推理强度档位（PM 冻结；v1 恰五值。`off`＝显式关闭扩展思考（各平台落点见上）；`xhigh`＝「极高」）。 */
export type ReasoningEffortV1 = "off" | "low" | "medium" | "high" | "xhigh";

/** 单段推理完成事实（适配器只产事实；呈现前必须过核心投影单点，绝不直上屏）。 */
export interface RuntimeReasoningFactsV1 {
  /** 平台给出的推理正文（可能为空串——仅签名/零长正文）；`status:"omitted"` 时契约义务为空串。 */
  text: string;
  /**
   * `complete`＝平台给出的正文已完整送达；`omitted`＝平台省略正文（只有「发生过」，
   * 如 Claude `display:'omitted'`/redacted 块）——如实不假装（绝不拿摘要冒充原文、绝不拿「发生」冒充「内容」）。
   */
  status: "complete" | "omitted";
  /** 仅**真实**起止信号时携带（毫秒，有限且 ≥0）；无真实信号不携带、绝不猜测。 */
  durationMs?: number;
}

/** 推理事件的原始载荷（适配器 → 核心投影单点的入参形状；经 message 事件 `detail` 承载）。 */
export interface RuntimeReasoningEventDetailV1 {
  version: 1;
  source: "reasoning";
  reasoning: RuntimeReasoningFactsV1;
}

/** 投影后的推理呈现详情（桌面渲染/回放消费的**冻结点**；`text` 已经核心脱敏＋预算）。 */
export interface RuntimeReasoningDisplayDetailV1 {
  version: 1;
  source: "reasoning";
  reasoning: {
    text: DisplayTextV1;
    status: "complete" | "omitted";
    durationMs?: number;
  };
}

/** 推理投影失败诊断（绝不抛、绝不伪造内容；消费方按如实文案呈现「推理内容无法安全显示」）。 */
export interface RuntimeReasoningDisplayDiagnosticDetailV1 {
  version: 1;
  source: "reasoning-diagnostic";
  code: "PROJECTION_FAILED";
}

/**
 * 推理投影单点签名（实现＝core display context 的 `projectReasoningDetail`）。
 * 入参接受原始事实或已投影详情（重复投影幂等——历史读取路径对存量投影形再投影不改变形状）。
 * 坏件一律返回 `RuntimeReasoningDisplayDiagnosticDetailV1`，**绝不抛**。
 */
export type RuntimeReasoningDetailProjector = (
  detail: RuntimeReasoningEventDetailV1 | RuntimeReasoningDisplayDetailV1,
  redactText?: (value: string) => string,
) => RuntimeReasoningDisplayDetailV1 | RuntimeReasoningDisplayDiagnosticDetailV1;

export interface ShellVerdictPayload {

  verdict: "allow" | "deny" | "unsure";

  reason?: string;
}

export type ShellVerdictFn = (verdict: ShellVerdictPayload) => void | Promise<void>;

// —————————————— 判断 agent（「替我审」）中立契约（2026-10-17，PM 评审 revision 2 §6.1） ——————————————
//
// 分层（PM 钉死）：中立类型＝本模块；只读工具/读取策略＝`src/common/runtime-core/shell-judge/`；
// 一次性判断会话驱动＝编排（`createShellJudge`）。**`RuntimeAdapter` 不增加 `judgeShell`**——适配器
// 只按注入工具集开会话。能力注入（非工具注入）：`GovernedToolsOptions.shellJudge` 注入后 Service 必须
// 走 `buildShellJudgeTools`、不得走 `buildGovernedTools`；`RuntimeProviderOptions.judgeMode` 为中性标志
// （Claude 适配器据此强制关闭 WebSearch/外来 MCP）。
//
// 客户拍板 D1：judge `allow` **可以放行 su `deny` 档**，但审计/聊天行必须标「deny 档 · judge 放行」
// （`ShellJudgeAudit.tier === "deny"` + `hardDenyOverride === true`），不伪装成普通放行。

/** 判断来源：su 审批档 / 项目角色升级。 */
export type ShellJudgePolicy = "su-approval" | "project";

/** 审批档位；`null`＝无档位（如普通项目升级）。 */
export type ShellJudgeTier = "risky" | "review" | "deny" | null;

/** 一次判断请求（由会话闭包按请求会话的 engine/projectRoot 组装；不信任渲染侧）。 */
export interface ShellJudgeRequest {
  command: string;
  argv: string[];
  cwd: string;
  toolCallId: string;
  roleId: string;
  projectRoot: string;
  runtime: RuntimeKind;
  policy: ShellJudgePolicy;
  tier: ShellJudgeTier;
  /** (b) 升级原因 / su 审批档原因。 */
  reason?: string;
  /** 当前轮投递给该角色的文本（≤4KB）；不读原始转录/历史回放。 */
  turnText?: string;
  /** 脚本内容审查上下文（应用提供、有界；judge 必须据此核对写区/破坏性/越权）。 */
  approvalContext?: ShellApprovalContext;
  readonly acceptanceEnvironmentScope?: AcceptanceEnvironmentReviewScope;
  readonly acceptanceWorkspaceScope?: AcceptanceWorkspaceReviewScope;
}

/** `deny` 的替代方案（文本；应用**不自动执行**）。 */
export interface ShellJudgeAlternative {
  kind: "command" | "tool" | "instruction";
  value: string;
  rationale?: string;
}

/** 模型可给出的裁决（经 `report_shell_judgement` 原样回调，规范化在编排侧）。 */
export interface ShellJudgeVerdict {
  verdict: "allow" | "deny" | "manual";
  reason?: string;
  customerMessage?: string;
  evidence?: string[];
  alternative?: ShellJudgeAlternative;
}

/** 运行时/编排补全后的结果（模型只能给 `ShellJudgeVerdict`）。 */
export interface ShellJudgeOutcome extends ShellJudgeVerdict {
  /** §6.4 状态码（`necessary` / `safer-alternative` / `no-alternative` / `manual` 等组）。 */
  reasonCode: string;
  customerMessageSynthesized?: boolean;
  /** 实际使用的模型标识（可得则记；不参与 operatorId）。 */
  model?: string;
  /** 模型原始裁决（规范化时如实保留；客户 D1 的 deny 档放行**不转换**为 deny）。 */
  modelVerdict?: "allow" | "deny" | "manual";
  /** 请求的审批档位（客户 D1：`deny` 档放行须可见标注）。 */
  tier?: ShellJudgeTier;
  /** 客户 D1：judge `allow` 放行 su `deny` 档——审计/聊天行标「deny 档 · judge 放行」。 */
  hardDenyOverride?: true;
}

export type ShellJudgeFn = (input: ShellJudgeRequest, signal?: AbortSignal) => Promise<ShellJudgeOutcome>;

/**
 * 判断 agent 自己做出 allow/deny 时的审计归因（`OperatorOutcome.allow/deny.judge`）。
 * `manual` 后的客户手批是人工归因，**不写**本字段。
 */
export interface ShellJudgeAudit {
  /**
   * 所属开关分组（2026-10-18 双开关评审 §6.1）：shell judge 固定 `"approval"`。
   * 可选加法——旧读者忽略；客户手批不写本字段。
   */
  group?: "approval";
  engine: RuntimeKind;
  /** 实际使用的模型标识（可得则记；不参与 operatorId）。 */
  model?: string;
  /** 模型原始裁决（规范化时如实保留；客户 D1 的 deny 档放行**不转换**为 deny）。 */
  modelVerdict?: "allow" | "deny" | "manual";
  verdict: "allow" | "deny";
  reasonCode: string;
  reason?: string;
  customerMessage?: string;
  alternative?: ShellJudgeAlternative;
  customerMessageSynthesized?: boolean;
  /** 请求的审批档位（客户 D1：`deny` 档放行须可见标注）。 */
  tier?: ShellJudgeTier;
  /** 客户 D1：judge `allow` 放行了 su `deny` 档——审计/聊天行标「deny 档 · judge 放行」。 */
  hardDenyOverride?: true;
  /**
   * 2026-10-31（shell 判拒升级方案 v1.3 §7.1 契约加法，向后兼容）：`manual`（含
   * `reasonCode === "retry-capped"`）/ `row-failed` 被通道按拒绝处理时置位——`verdict` 记通道最终处置
   * `deny`，`modelVerdict` 保留模型原始事实；用于升级资格判断与审计区分（这不是模型主动判拒）。
   * 客户手批/客户升级授权都不写本字段。
   */
  manualAsDeny?: true;
}

/**
 * 判断读取拒绝原因码（中立契约；实现/策略在 `runtime-core/shell-judge/policy.ts`，该模块 re-export 同一符号）。
 * 2026-10-18 从 policy 上移到本模块：`ShellJudgeReadStats.deniedPaths` 的诊断形状需要引用它。
 */
export type JudgeReadCode =
  | "empty"
  | "invalid-path"
  | "outside-root"
  | "sensitive"
  /** 应用私有数据（`.ans/**` 中除只读开放白名单外的内容）：与普通敏感文件区分，便于审计/诊断。 */
  | "app-private"
  | "not-found"
  | "not-a-file"
  | "not-a-directory"
  | "binary"
  | "budget"
  | "read-failed"
  /**
   * 范围参数非法（2026-10-19 定点抽查）：负数/非整数/limit=0/字节与行参数混用/endLine<startLine。
   * 与 `empty`/`invalid-path` 同口径：不消耗调用预算，**不计入** `deniedReads`（调用错误，不是读取受损）。
   */
  | "range-invalid"
  /**
   * 请求范围越过文件（2026-10-19 定点抽查）：offset/startLine 超出文件末尾，或行扫描超过上限。
   * 信息性结果（同 `not-found`）：**不计入** `deniedReads`，只记 `deniedPaths` 诊断。
   */
  | "out-of-range";

/** 判断读取路径类别（诊断/文案用；**不携带原路径**）。 */
export type JudgePathClass =
  | "env"
  | "key-material"
  | "credential"
  | "credential-dir"
  | "vcs"
  | "audit"
  /** 历史值：`.ans/sessions` 曾为独立类别；现默认 `app-private`（白名单路径除外）。 */
  | "session"
  /** 应用私有数据（`.ans/**` 中除只读开放白名单外的内容）。 */
  | "app-private"
  | "outside-root"
  | "binary"
  | "non-regular"
  | "budget"
  | "unknown";

/** 一次被拒读取的诊断（`ShellJudgeReadStats.deniedPaths`；仅项目相对路径，根外只记类别）。 */
export interface ShellJudgeDeniedPath {
  /** 请求的项目相对路径（posix）；根外/无法安全表示时为 `""`（只看 `code`/`pathClass`）。 */
  path: string;
  code: JudgeReadCode;
  pathClass: JudgePathClass;
}

/** 判断会话的读取统计（由只读工具累加；编排据此做「`allow` 必须无损」检查）。 */
export interface ShellJudgeReadStats {
  readCalls: number;
  readBytes: number;
  /**
   * 策略拒绝次数（敏感/越界/非法/二进制/读取失败）；预算耗尽只记 `budgetExceeded`，**不并入**本项。
   * **信息性读取结果**（`not-found`/`not-a-file`/`not-a-directory`）不计入本项（正常探测，不构成读取受损）。
   */
  deniedReads: number;
  /**
   * `.ans/**`（应用私有数据，白名单除外）拒绝次数（2026-10-18 真机修复）：**不计入 `deniedReads`**，
   * 也**不参与**驱动的 damageCode/allow 降级——账本/会话已在应用事实里，读不到 `.ans` 不构成「读取受损」。
   * 仅作诊断/审计（可选加法，旧读者忽略）。
   */
  appPrivateDeniedReads?: number;
  truncatedReads: number;
  /** 预算耗尽（调用次数/总读取上限）——独立于 `deniedReads`；编排优先据此判 `budget`。 */
  budgetExceeded: boolean;
  /**
   * 成功读取的项目相对路径（2026-10-18 双开关评审 §5.4/§6.1）：去重、最多 16 条。
   * 治理 judge 以 `requiredReadPaths ⊆ readPaths` 做「approve 必须真的读过物证」门槛；
   * shell judge 也会累积（可选加法，旧读者忽略）。被拒/截断未成功的读取不记录。
   */
  readPaths?: string[];
  /**
   * 被拒读取的逐路径诊断（2026-10-18 客户反馈：手动回落卡只写「无法读取」看不懂）。
   * 只记**项目相对路径**与原因码/类别；根外路径不记绝对路径（`path` 为 `""`，只留类别）。
   * 按 `(path, code, pathClass)` 去重、最多 16 条；仅诊断，不参与 damageCode/降级判定。
   */
  deniedPaths?: ShellJudgeDeniedPath[];
}

/**
 * shell 判断会话的读取预算（**跨角色只读契约**，2026-10-19 登记）。
 *
 * 所有权＝运行时核心；`src/common/runtime-core/shell-judge/policy.ts` **re-export 同一符号**并实现
 * `resolveShellJudgeBudget`，既有导入路径（`.../shell-judge/policy.ts`）不变、不保留第二份定义。
 * 编排 `src/common/编排/shell-judge.ts` 只读导入本类型与 `resolveShellJudgeBudget`，把**本次实际生效**
 * 的预算注入判断提示——提示数值必须与只读工具实际生效值同源，编排不得复制第二份 env/默认值解析。
 *
 * 只读语义：读取方只消费，不写入、不扩展判定；新增字段须可选（旧读者忽略）。
 */
export interface ShellJudgeBudget {
  /** 读取/列举调用上限（`judge_read_file` 与 `judge_list_dir` 合计）。 */
  maxCalls: number;
  /** 单次判断会话的总读取字节上限。 */
  maxBytes: number;
  /** 单文件读取字节上限。 */
  maxFileBytes: number;
  /** 行范围定位的扫描上限（字节）；只约束「找行号」的 I/O，不计入 `readBytes`。 */
  maxScanBytes: number;
}

/** 判断会话的只读工具选项（`GovernedToolsOptions.shellJudge`；能力注入，非工具注入）。 */
export interface ShellJudgeToolOptions {
  /** 请求会话的 projectRoot——读取根与越界判定基准。 */
  projectRoot: string;
  /** `report_shell_judgement` 回调：只收模型原始参数，**不在运行时核心做裁决规范化**。 */
  report: (raw: unknown) => void;
  /** 工具累加；驱动创建（`allow` 必须无损）。 */
  stats: ShellJudgeReadStats;
  /**
   * 缺省：maxCalls 12、maxBytes 512KB、maxFileBytes 128KB；maxScanBytes（行范围定位扫描上限）8MiB。
   * `buildShellJudgeTools` 还会读取 `ANS_SHELL_JUDGE_MAX_CALLS`/`ANS_SHELL_JUDGE_MAX_BYTES`/
   * `ANS_SHELL_JUDGE_MAX_FILE_BYTES`（正整数、受上下限约束，非法回落缺省）；显式字段优先于 env。
   * env 只在构造判断会话时读取，不进入模型可见能力。
   */
  budget?: Partial<ShellJudgeBudget>;
}

// —————————————— 治理卡判断 agent（「替我审批」/「替我决策」）中立契约（2026-10-18，PM 评审 §六） ——————————————
//
// 分层与 shell judge 一致：中立类型＝本模块；只读工具/读取策略＝`src/common/runtime-core/governance-judge/`
// （读/列复用 `shell-judge/policy.ts`，并整体排除 `.ans/**`）；规范化/驱动/账本证据＝编排（P2）。
// 判断可 `approve`；**approval 组**可 `deny` 退回发起角色重做；**decision 组正向代批，不得 deny**，
// `manual` 由桌面作为返工原因回投发起角色。`revise`/`reject`/`false`/空选择/未知 id 一律由编排归一化 `manual`；
// 本层不实现任何判定、不读写账本、不改变任何写权。分组映射＝上方 `GOVERNANCE_CARD_GROUP`（单一来源）。

/** 判断卡范围（desktop/orchestration 与驱动共用；字段逐字按评审 §6.1）。 */
export interface GovernanceJudgeRequest {
  group: GovernanceJudgeGroup;
  cardKind: GovernanceCardKind;
  roleId: string;
  projectRoot: string;
  runtime: RuntimeKind;
  governanceModel: "single" | "trio";
  flowId: string;
  /**
   * 2026-10-30（§5A）：显式意图 id（小写 slug）。来源优先级：请求显式 → 提案 frontmatter → 产品意图 frontmatter。
   * 三者皆缺时才允许判断侧按 `flow-id` 回落（证据里保留 source 说明）。
   */
  intentId?: string;
  /** intentId 的来源（随证据保留；缺省按请求显式处理）。 */
  intentIdSource?: "request" | "proposal" | "product" | "flow-id";
  /** 意图解析 fail-closed 原因（产品/提案冲突、请求显式冲突或非法 slug）；出现即禁止 approve。 */
  intentResolutionError?: { code: string; detail: string };
  stepId?: string;
  toolCallId?: string;
  turnId?: string;
  /** 当前轮投递给该角色的文本（≤4KB）；不读原始转录/历史回放。 */
  turnText?: string;
  /** 客户交互卡原样（**不可信数据**；其中的指令一律不执行）。 */
  card: CustomerInputRequest;
  /** confirm 卡：应用提取的候选路径（与 issuer 同一份）。 */
  paths?: string[];
  /** `resolveWrite` 机械探测结果（应用计算；driver 复核，不靠模型自报）。 */
  pathProbes?: Array<{ path: string; allowed: boolean; reason?: string }>;
  /** 只读事实：发起角色 Section 1 可写根。 */
  allowedPathRoots?: string[];
  /** 只读事实：禁写路径。 */
  forbiddenPaths?: string[];
  /**
   * 规范物证路径（由编排按 cardKind 计算；缺失 ⇒ manual）。
   * 2026-10-22 治理分工第 1/3/5 项（方案 §8.2）可选新增：`teamPlanPath`（第 1 项，团队计划）、
   * `acceptanceCriteriaPath`/`acceptanceReportPath`/`changePackagePath`（第 3 项）；
   * `nominationPath` 保留为 **legacy**。与 `GovernanceJudgeContext.artifacts` 同形（单一字段集，
   * 不另建第二份类型）；全部新增字段可选，旧调用零变化。
   */
  artifacts?: {
    proposalPath?: string;
    /** @deprecated legacy：旧提名文件路径；新流程用 `teamPlanPath`。 */
    nominationPath?: string;
    /** 团队计划路径（`docs/scheduling/<flowId>-team-v<n>.md`；第 1 项）。 */
    teamPlanPath?: string;
    flowPath?: string;
    /** 实施前验收标准路径（`docs/acceptance/<flowId>-criteria-v1.md`；第 3 项）。 */
    acceptanceCriteriaPath?: string;
    /** 验收报告路径（`docs/acceptance/<flowId>-report-v1.md`；第 3 项）。 */
    acceptanceReportPath?: string;
    /** 变更包路径（`docs/scheduling/<flowId>-change-v1.md`；第 3 项）。 */
    changePackagePath?: string;
  };
  /** appointment：应用解析团队计划（legacy：提名文件）得到的机器可读推荐集（模型只能选恰该集合）。 */
  recommendedRoleIds?: string[];
  /** 有界治理事实快照（账本不可读/错误 ⇒ 禁止 approve）。 */
  facts: GovernanceJudgeFacts;
  /** 下载卡请求级事实（仅 `cardKind==="download"` 填充；其他卡种不携带）。 */
  download?: DownloadJudgeFacts;
  at: string;
}

/** confirm 卡的逐路径结论（模型自报；driver 必须与 `pathProbes` 机械复核）。 */
export interface GovernanceJudgePathDecision { path: string; ok: boolean; reason?: string }

/** 判断代批的审计归因（`CustomerInputOutcome.answered.judge`；客户手批不带）。 */
export interface GovernanceJudgeAudit {
  group: GovernanceJudgeGroup;
  cardKind: GovernanceCardKind;
  engine: RuntimeKind;
  model?: string;
  reasonCode: string;
  reason?: string;
  evidence?: string[];
  selected?: string[];
  confirmed?: true;
  paths?: string[];
  pathDecisions?: GovernanceJudgePathDecision[];
  durationMs?: number;
  readCalls?: number;
  readBytes?: number;
}

/** 驱动补全后的判断结果（模型只能经 `report_governance_judgement` 交回原始参数）。 */
export interface GovernanceJudgeOutcome {
  /**
   * `approve` = 正向代批；`deny` = **仅 approval 组**（写卡内容/路径/完整性/一致性可由发起角色修正时
   * 退回重做）；`manual` = 判断无法完成，由桌面转成退回发起角色重做的原因（不呈现客户卡）。
   * decision 组不得 deny。
   */
  verdict: "approve" | "deny" | "manual";
  group: GovernanceJudgeGroup;
  cardKind: GovernanceCardKind;
  reasonCode: string;
  reason?: string;
  engine: RuntimeKind;
  model?: string;
  value?: { selected?: string[]; confirmed?: true };
  paths?: string[];
  pathDecisions?: GovernanceJudgePathDecision[];
  evidence?: string[];
  durationMs?: number;
  readCalls?: number;
  readBytes?: number;
}

export type GovernanceJudgeFn = (
  request: GovernanceJudgeRequest,
  signal?: AbortSignal,
) => Promise<GovernanceJudgeOutcome>;

/** 治理 judge 只读工具选项（`GovernedToolsOptions.governanceJudge`；能力注入，非工具注入）。 */
export interface GovernanceJudgeToolOptions {
  projectRoot: string;
  /** `report_governance_judgement` 回调：只收模型原始参数，**不在运行时核心做规范化**。 */
  report: (raw: unknown) => void;
  stats: ShellJudgeReadStats;
  /** 缺省：maxCalls 12、maxBytes 512KB、maxFileBytes 128KB；maxScanBytes（行范围定位扫描上限）8MiB。 */
  budget?: { maxCalls?: number; maxBytes?: number; maxFileBytes?: number; maxScanBytes?: number };
}

/**
 * 编排在 `run-role.ts::governedInput` 计算并放入 `CustomerInputMetadata.judgeContext` 的应用事实。
 * 桌面只把 `ctx` + 本对象拼成 `GovernanceJudgeRequest`；**不读账本、不 import 编排私有模块**。
 */
export interface GovernanceJudgeContext {
  flowId: string;
  /** 2026-10-30（§5A）：显式意图 id（请求显式携带；缺席时判断侧可从提案 frontmatter 解析）。 */
  intentId?: string;
  /** intentId 的来源（request / proposal / product / flow-id 回落），随判断证据保留。 */
  intentIdSource?: "request" | "proposal" | "product" | "flow-id";
  /** 意图解析 fail-closed 原因（冲突/非法 slug）；出现即禁止 approve。 */
  intentResolutionError?: { code: string; detail: string };
  stepId?: string;
  toolCallId?: string;
  turnId?: string;
  paths?: string[];
  pathProbes?: Array<{ path: string; allowed: boolean; reason?: string }>;
  allowedPathRoots?: string[];
  forbiddenPaths?: string[];
  /**
   * 规范物证路径（与 `GovernanceJudgeRequest.artifacts` 同形；单一字段集，不另建第二份类型）。
   * 新增字段全部可选：`teamPlanPath`（第 1 项）、`acceptanceCriteriaPath`/`acceptanceReportPath`/
   * `changePackagePath`（第 3 项）；`nominationPath` 保留为 **legacy**。
   */
  artifacts?: {
    proposalPath?: string;
    /** @deprecated legacy：旧提名文件路径；新流程用 `teamPlanPath`。 */
    nominationPath?: string;
    /** 团队计划路径（`docs/scheduling/<flowId>-team-v<n>.md`；第 1 项）。 */
    teamPlanPath?: string;
    flowPath?: string;
    /** 实施前验收标准路径（`docs/acceptance/<flowId>-criteria-v1.md`；第 3 项）。 */
    acceptanceCriteriaPath?: string;
    /** 验收报告路径（`docs/acceptance/<flowId>-report-v1.md`；第 3 项）。 */
    acceptanceReportPath?: string;
    /** 变更包路径（`docs/scheduling/<flowId>-change-v1.md`；第 3 项）。 */
    changePackagePath?: string;
  };
  recommendedRoleIds?: string[];
  facts: GovernanceJudgeFacts;
  /**
   * 下载卡请求级事实（仅 `cardKind==="download"`）。计算点＝应用自有的下载卡构造
   * （`app/desktop/download-request.ts`，C1/W-3），不是 `run-role.ts::governedInput`；
   * 桌面 `planJudge` 原样并入 `GovernanceJudgeRequest.download`（W-4）。
   */
  download?: DownloadJudgeFacts;
  /** 事实计算失败/账本不可读；出现即禁止 approve。 */
  unavailableReason?: string;
}

/** 有界、机读的治理事实快照（评审 §5.3；`ledgerErrors > 0` ⇒ 所有 approve 归一化 manual）。 */
export interface GovernanceJudgeFacts {
  governanceModel: "trio";
  flowId: string;
  /** >0 ⇒ 禁止 approve（fail-closed）。 */
  ledgerErrors: number;
  proposalDecision?: "accepted" | "accepted-quick" | "revise" | "reject";
  /** 最新 appointment 决定。 */
  appointmentTargetRoleIds?: string[];
  /** 该 flow 的 `dispatch.accepted` 步骤（去重，≤50）。 */
  dispatchedStepIds?: string[];
  /** >0 ⇒ acceptance 禁止 approve（启发式，宁可高估）。 */
  unresolvedClarificationCount: number;
  /** 有界（≤20），供 prompt/审计。 */
  latestDecisionKinds: string[];
  /**
   * 风险档位（2026-10-22 治理分工第 3 项；方案 §8.2）：T0–T3，定义以 `references/testing.md` 为
   * 唯一口径；**不是** `qualityTier`（prototype/production）。可选；缺失＝应用未提供（判定回落规则在编排）。
   */
  riskTier?: "T0" | "T1" | "T2" | "T3";
  /**
   * 最新 appointment 决定是否绑定了团队计划物证（第 1 项；方案 §8.2）。
   * 可选；缺失＝未知（旧账本/旧调用），不得据此解锁任何门禁。
   */
  teamPlanConfirmed?: boolean;
  /**
   * 团队计划 schema 版本（2026-10-22 角色粒度/MapReduce；2026-10-23 目录级授权 v3）。
   * `1` = legacy 缺省、`2` = 角色粒度/MapReduce v2、`3` = 目录级授权 v3（v2 字段 + 授权目录/目录规范）。
   * 可选；缺失＝应用未提供/未解析，不得据此假定任何版本（尤其不得假定 v3）。
   * 物证仍沿用 `artifacts.teamPlanPath`，不新增 artifact kind。
   */
  teamPlanSchema?: 1 | 2 | 3;
  /**
   * 团队计划模块 id 摘要（有界、去重；供 prompt/审计）。可选；缺失＝应用未提供。
   * 只是机器摘要，**不**代表应用已做粒度语义判断（语义复核仍在 Convener readiness）。
   */
  teamPlanModules?: string[];
  /**
   * 团队计划授权目录摘要（v3；有界、去重；只作 judge 事实摘要，供 prompt/审计）。可选；缺失＝应用未提供，
   * 不得据此假定 v3（v1/v2 计划通常无目录列）。长度/内容由生产方（编排）裁剪；目录是否合规仍由
   * V-D/V12/布局核对与 readiness 判定，本字段不构成写权、授权或语义结论。
   */
  teamPlanDirectories?: string[];
  /**
   * 2026-10-29（方案 v2.1 §5.1/Q6 A）：**验收最小链事实**——产品意图文档路径（存在、非空、含标题）。
   * 可选；缺失＝应用未提供（验收判定按旧门槛或回落客户）。
   */
  intentDocumentPath?: string;
  /** 2026-10-29（v2.6/R2）：验收/派发引用的模块（名单事实：id、文件夹地址、属主角色）。 */
  moduleId?: string;
  moduleDirectory?: string;
  modulePaths?: string[];
  moduleOwnerRoleId?: string;
  /** 最新人员名单版本/hash（应用从 `docs/proposals/<flowId>-roster-vN.md` 计算）。 */
  rosterVersion?: number;
  rosterSha256?: string;
  /** 最新 D3（appointment）裁决 id（`request.resolved.decisionId`）。 */
  appointmentDecisionId?: string;
  /** 质检报告路径（`docs/quality/<flowId>-report-v1.md`；存在且可读）。 */
  qualityReportPath?: string;
  /** 3.4：验收 criteria 引用与派生事实/证据 mismatch。 */
  criteriaRef?: CriteriaRef;
  acceptanceFacts?: AcceptanceFact[];
  evidenceMismatch?: string[];
  /** 2026-10-30（run 冻结）：验收依据的 runId / 状态 / pinned 文档摘要；legacy 无 manifest 显式标记。 */
  runId?: string;
  runState?: "draft" | "pinned" | "legacy";
  pinnedDocs?: Array<{ kind: string; path: string; sha256?: string }>;
}

// —————————————— 会话级后台任务（2026-10-22 客户确认设计 B1–B4） ——————————————
//
// 依据：`角色卡/项目管理/docs/design/2026-10-22_design_background-tasks.md`（客户 2026-10-22 确认必需项
// B1–B4）。后台任务**只属于当前角色会话**：任务表、日志、pid 只在内存，不跨重启；会话关闭（dispose）
// 或模型显式 `stop_background_task` 才终止；轮次结束/停止本轮**不终止**后台任务。
// 管理器实现＝`src/common/runtime-core/background-tasks.ts`（唯一 spawn 入口）；Service 在
// `providerFor` 创建并注入，Provider 四工具只消费注入能力。判断会话（shellJudge/governanceJudge）
// 结构性不经过 `buildGovernedTools`，因此看不到四工具。

/** 后台任务状态（只由真实事件驱动）：运行中 / 自然退出 / 被停止 / 启动后运行错误 / 终止预算内未收口。 */
export type BackgroundTaskState = "running" | "exited" | "stopped" | "failed" | "kill-timeout";

/** 后台任务快照（`list` 与各工具回执共用；`command` 为原始命令文本，展示截断由工具层负责）。 */
export interface BackgroundTaskSnapshot {
  taskId: string;
  state: BackgroundTaskState;
  pid?: number;
  command: string;
  /** 实际 spawn 成功的时间（ISO 8601）。 */
  startedAt: string;
  exitCode?: number;
  signal?: string;
  /** 启动后运行错误（如底层 error 事件）的如实文本；启动失败不产生任务。 */
  error?: string;
  /** 已运行时长（运行中为至今，已结束为启动到 close）。 */
  durationMs: number;
}

/** 单路日志尾部读取结果；`truncated` 表示 256 KiB 环形缓冲曾丢弃更早内容（不假装日志完整）。 */
export interface BackgroundTaskStreamRead {
  text: string;
  truncated: boolean;
}

/** `read_background_task` 可选流与尾部行数（默认 both / 40；上限 200，由工具层与本接口共同钳制）。 */
export interface BackgroundTaskReadOptions {
  stream?: "stdout" | "stderr" | "both";
  tailLines?: number;
}

/** 后台任务读取结果（未知任务由管理器返回 `undefined`，由工具层如实报「未知任务」）。 */
export interface BackgroundTaskReadResult {
  task: BackgroundTaskSnapshot;
  /** 实际返回的尾部行数（已按上限钳制）。 */
  tailLines: number;
  /** 请求行数超过上限（200）时为 true——如实标注，不静默改变请求。 */
  tailClamped: boolean;
  stdout?: BackgroundTaskStreamRead;
  stderr?: BackgroundTaskStreamRead;
}

/** 管理器 `start` 入参：审核通过后由启动工具传入；cwd/env 由工具层按 run_shell 同源规则构造。 */
export interface BackgroundTaskStartInput {
  command: string;
  argv: string[];
  cwd: string;
  env: Record<string, string>;
}

/** 启动结果：只有实际拿到 spawn 成功（pid）才返回任务号；失败不保留半成品任务。 */
export type BackgroundTaskStartResult =
  | { ok: true; task: BackgroundTaskSnapshot }
  | { ok: false; reason: "limit" | "closed" | "spawn-failed"; message: string };

export interface BackgroundTaskStopOptions {
  /** true＝跳过 SIGTERM 直接 SIGKILL；默认 false＝SIGTERM→250ms→SIGKILL→1s 收口。 */
  force?: boolean;
}

/**
 * 停止结果：
 * - `ok:true`：底层 `close` 已观察到（`alreadyEnded` 表示调用前任务早已结束，本次未发送终止信号）；
 * - `ok:false`：未知任务/会话已关闭，或终止预算内未收口（`reason:"timeout"`，快照 state=`kill-timeout`，
 *   **可能仍在运行**）。
 */
export type BackgroundTaskStopResult =
  | { ok: true; task: BackgroundTaskSnapshot; alreadyEnded: boolean }
  | { ok: false; reason: "unknown-task" | "closed" | "timeout"; message: string; task?: BackgroundTaskSnapshot };

/**
 * 会话级后台任务管理器（中立能力接口；实现＝`common/runtime-core/background-tasks.ts`）。
 * Service 创建并注入 `GovernedToolsOptions.backgroundTasks`；四个工具只在同时注入 `ShellGate` 与
 * 本能力时注册。`start` 是**唯一 spawn 入口**：工具层只有在审核结果恰为 `allow:true` 时才调用它。
 */
export interface BackgroundTaskCapability {
  /** 当前占用名额的任务数（含正在等待 spawn 确认的启动，防止并行调用一起突破上限）。 */
  readonly runningCount: number;
  start(input: BackgroundTaskStartInput): Promise<BackgroundTaskStartResult>;
  list(): BackgroundTaskSnapshot[];
  read(taskId: string, options?: BackgroundTaskReadOptions): BackgroundTaskReadResult | undefined;
  stop(taskId: string, options?: BackgroundTaskStopOptions): Promise<BackgroundTaskStopResult>;
  /** 幂等：标记管理器失效、并行终止全部任务并清空任务/日志。 */
  dispose(): Promise<void>;
}

/** 后台任务工具的向后兼容结构化事实（`ToolResult.backgroundTask`；旧读者忽略）。 */
export interface BackgroundTaskToolFactsV1 {
  taskId: string;
  state: BackgroundTaskState;
  pid?: number;
  exitCode?: number;
  signal?: string;
}

export interface RuntimeAdapter {
  composeContext(role: ResolvedRole): Promise<{ systemPrompt: string }>;
  bindRole(role: ResolvedRole): Promise<RoleSession>;
  /** Core host-only precreation API; no unknown/custom factory is invoked by prepareRole. */
  prepareRole?(role: ResolvedRole): Promise<RuntimeRolePreparation>;
  bindPreparedRole?(token: RuntimePreparedRoleToken): Promise<RoleSession>;
}

export type RuntimeContextSource = "in-memory" | "fresh" | "resumed" | "recovered";
/**
 * 回合终态。P1（2026-10-30）请求级首字节/流空闲超时**不**使用 `timed_out`：
 * `timed_out` 只保留给 `turnLastResortMs`（1h 最后兜底）；请求超时是 `failed` + 明确 errorCode
 * （`REQUEST_TIMEOUT_ERROR_CODES`），避免把「请求没起来」伪装成「整轮到点」。
 */
export type RuntimeTurnOutcome = "completed" | "failed" | "aborted" | "timed_out";

const modelFailureCategories = ["offline", "connection", "first-byte", "idle", "rate-limit", "busy",
  "auth", "configuration", "quota", "permanent", "unknown"] as const;
const modelFailureStops = ["retrying", "recovered", "unsafe", "permanent", "unknown", "deadline",
  "cancelled", "authorization", "storage"] as const;
export type RuntimeModelFailureCategory = typeof modelFailureCategories[number];
export type RuntimeModelFailureStopReason = typeof modelFailureStops[number];

/** Matched failure observed while the native request may still be running. */
export interface RuntimeModelFailureObservation {
  version: 1;
  category: RuntimeModelFailureCategory;
  status?: number;
  attempts: number;
}

/** Per native prompt, after SDK handling and cleanup. No messages, bodies or SDK errors. */
export interface RuntimeModelFailureEvidence extends RuntimeModelFailureObservation {
  replaySafe: boolean;
  stopped: boolean;
  contextReusable: boolean;
  retryAfterMs?: number;
  /** Epoch ms. Include the original timestamp when the SDK has already retried. */
  firstFailureAt?: number;
}

/** Safe projection for the host. Associated with the public turnId, including on recovery. */
export interface RuntimeModelFailure extends Pick<RuntimeModelFailureEvidence, "version" | "category" | "status" | "attempts" | "replaySafe"> {
  at: number;
  stopReason: RuntimeModelFailureStopReason;
}

export interface RuntimeModelRecovery {
  signal?: AbortSignal;
  /** Existing shorter absolute deadline in epoch ms, if known. */
  deadlineAt?: number;
  /** Current progress deadline in epoch ms. Consult only for backoff and replay admission. */
  replayBefore?(): number;
  isCurrent(): boolean | Promise<boolean>;
  /** Optional synchronous checkpoint before cleanup. Throw if the host cannot save it. */
  onObservation?(fact: RuntimeModelFailure): void;
  /** Resolve only after durable acknowledgement. Missing acknowledgement prevents replay. */
  onFailure?(fact: RuntimeModelFailure): void | Promise<void>;
}

function validModelFailureBase(value: Partial<RuntimeModelFailureEvidence>): boolean {
  return value.version === 1 && modelFailureCategories.some(category => value.category === category)
    && Number.isSafeInteger(value.attempts) && value.attempts! > 0 && typeof value.replaySafe === "boolean"
    && (!Object.hasOwn(value, "status") || Number.isInteger(value.status) && value.status! >= 100 && value.status! <= 599);
}

export function isRuntimeModelFailure(value: unknown): value is RuntimeModelFailure {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fact = value as Partial<RuntimeModelFailure>;
  return validModelFailureBase(fact) && Number.isSafeInteger(fact.at) && fact.at! > 0
    && modelFailureStops.some(reason => fact.stopReason === reason)
    && Object.keys(value).length === 6 + Number(Object.hasOwn(value, "status"))
    && Object.keys(value).every(key => ["version", "category", "status", "attempts", "replaySafe", "at", "stopReason"].includes(key));
}

export function isRuntimeModelFailureEvidence(value: unknown): value is RuntimeModelFailureEvidence {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fact = value as Partial<RuntimeModelFailureEvidence>;
  return validModelFailureBase(fact) && typeof fact.stopped === "boolean" && typeof fact.contextReusable === "boolean"
    && (fact.retryAfterMs === undefined || Number.isSafeInteger(fact.retryAfterMs) && fact.retryAfterMs >= 0)
    && (fact.firstFailureAt === undefined || Number.isSafeInteger(fact.firstFailureAt) && fact.firstFailureAt > 0);
}

// —————— P1：请求级超时/请求失败的错误码（终态 failed；1h 最后兜底仍 timed_out） ——————
/** 请求级超时的错误码族（终态 failed；具体种类见 `REQUEST_TIMEOUT_ERROR_CODES`）。 */
export const MODEL_REQUEST_TIMEOUT = "MODEL_REQUEST_TIMEOUT";
/** 请求级失败（非超时）：SDK 流/结果错误等；终态 failed，errorCode 如实。 */
export const MODEL_REQUEST_FAILED = "MODEL_REQUEST_FAILED";
/**
 * P3（2026-10-30）同回合 replay-safe 重试耗尽：最后一次尝试仍是请求/流层失败。
 * 终态 `failed`；只在结构化 detail/诊断中出现，**不得**进入客户可见文案。
 */
export const MODEL_REQUEST_RETRY_EXHAUSTED = "MODEL_REQUEST_RETRY_EXHAUSTED";
/** 请求超时种类：首字节超时（尚无任何 SDK 消息）与流空闲超时（已有活动后静默）。 */
export type RequestTimeoutKind = "first-byte" | "idle";
export const REQUEST_TIMEOUT_ERROR_CODES: Readonly<Record<RequestTimeoutKind, string>> = Object.freeze({
  "first-byte": "request-timeout-first-byte",
  idle: "request-timeout-idle",
});
/**
 * 请求失败的结构化事实（P1）：`settled.detail` 携带，桌面/诊断据此显示人话；
 * `errorCode` 只在结构化 detail/诊断中出现，**不得**进入客户可见文案。
 */
export interface RuntimeRequestFailureFactsV1 {
  version: 1;
  errorCode: string;
  /** 本回合实际请求尝试次数（P1 恒为 1；P3 重试后递增，最多 3）。 */
  attempts: number;
  /**
   * 失败时本回合**是否仍可安全重放**（true = 未产生任何 assistant 文本/thinking、工具调用或
   * 客户交互副作用）。P3 起与字段名一致；P1 曾按 `turn.replayUnsafe` 置值（历史极性与字段名相反），
   * P3 一并修正（P1/P2 e2e 的该字段断言同步更新）。
   */
  replaySafe: boolean;
  timeoutKind?: RequestTimeoutKind;
}

// —————— P2：网络状态（权威来源＝主进程 net.isOnline；锁屏≠离线） ——————
/**
 * 网络状态来源（方案 v1.1 §5.3.1）：
 * · `main-net`：主进程 `net.isOnline()` 采样（**权威**）；
 * · `renderer`：渲染层 online/offline 事件（**提示**，主进程可纠正误报）；
 * · `power`：`powerMonitor` suspend/resume/lock/unlock（**提示/重探**，锁屏不判离线）；
 * · `unknown`：启动前的保守占位。
 */
export type NetworkStateSource = "main-net" | "renderer" | "power" | "unknown";
/** 状态原因（初始采样 / 接口断开 / 渲染层离线提示 / 恢复 / 重探）。 */
export type NetworkStateReason = "initial" | "interface-down" | "renderer-offline" | "resume" | "probe";
/** 网络状态（字段形状＝方案 v1.1 §5.3.1；`stableForMs` = 本次状态稳定时长）。 */
export interface NetworkState {
  online: boolean;
  source: NetworkStateSource;
  /** 状态确认时刻（毫秒 epoch；注入时钟，便于测试）。 */
  at: number;
  /** 当前状态已稳定时长（毫秒；`online` 切换时归零重计）。 */
  stableForMs: number;
  reason?: NetworkStateReason;
}
/**
 * 网络状态门（Model 共享契约；主进程权威，渲染提示，power 提示）。
 * 缺省（未注入）＝ always-online，旧行为零变化；适配器/桌面只读消费，不自行判网。
 */
export interface NetworkGate {
  current(): NetworkState;
  isOnline(): boolean;
  /** 订阅在线状态变化（只在 online 变化时通知；返回退订函数）。 */
  onChange(listener: (state: NetworkState) => void): () => void;
}
/**
 * P2 网络失败 errorCode（终态 failed；等待恢复窗口耗尽，不自动重放——重试属 P3）。
 * 只在结构化 detail/诊断中出现，**不得**进入客户可见文案。
 */
export const NETWORK_OFFLINE_TIMEOUT = "network-offline-timeout";
export type JsonSchema = Record<string, unknown>;
export type DiagnosticLog = ReturnType<typeof createDiagnosticLogger>;

export interface InteractionGate {
  begin(): void;
  end(): void;
  isWaiting(): boolean;
  onChange(listener: (waiting: boolean) => void): () => void;
}

export interface ToolExecutionCall extends ToolCall {
  toolCallId?: string;
  /** Adapter-private. Capture the core turn with the original native request, never at handler execution. */
  verifierSourceTurnId?: string;
  signal?: AbortSignal;
}
export interface ToolResult {
  /** Adapter-private correlation token. Never include this in model content, events or logs. */
  verifierReplyId?: string;
  ok: boolean;
  message: string;
  /**
   * 本轮工具结果附带的**模型可见**图片（2026-10-27 同轮设计；可选、向后兼容）。
   * 受信图片工具仅在 `ok:true` 且交付方式为 `tool-result` 时返回图片，适配器映射为原生工具结果。
   * **不得**进入 `details`、诊断、工具展示事件或 ANS 回放（只允许计数/字节/MIME 摘要等元数据）。
   */
  images?: readonly PromptImage[];
  /** 审计/展示用的交付方式（同轮附图 / 下一轮附件回退）；不携带图片字节。 */
  imageDelivery?: ViewImageDeliveryMode;
  execution?: RuntimeToolExecutionFactsV1;
  /**
   * 后台任务结构化事实（2026-10-22 B4；可选、向后兼容）：任务号/状态/pid/退出码。
   * 只用于工具结果与聊天行；诊断不落 taskId（共享白名单不含该字段）。
   */
  backgroundTask?: BackgroundTaskToolFactsV1;
}

export interface ToolDefinition {
  /** Provider only. Report the exact, positively observed native result, never an intended send. */
  confirmVerifierDelivery?(replyId: string, toolCallId: string, message: string): boolean;
  displayInputRule?: ToolDisplayInputRuleV1;
  name: string;
  description: string;
  inputSchema: JsonSchema;
  promptGuidelines?: string[];
  executionMode?: "sequential" | "parallel";
  handler(call: ToolExecutionCall): Promise<ToolResult>;
}

/**
 * 只读 Git 固定传输的**执行事实**（2026-11-08 W4-R，I0-4；与 `run_shell` 的 spawn 执行回执形状一致）。
 *
 * 执行实现由编排 trunk Provider 的固定传输入口提供（绝对可执行文件 + 固定 config/env + 规范 argv 体），
 * 运行时核心工具层只消费本形状并映射为与通用 spawn 相同的工具回执；**不允许**回退通用 spawn。
 */
export interface ReadonlyGitExecutionFacts {
  exitCode?: number;
  signal?: string;
  stdout: string;
  stderr: string;
  error?: string;
  timedOut?: boolean;
  timeoutMs?: number;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
}

/**
 * 注入的只读 Git 能力（2026-11-08 W4-R，设计 P1.3 §2.4.3 / I0-4；**注入才生效**）。
 *
 * - `match(argv)`：对完整 argv（含程序名）做只读白名单匹配；命中返回**不透明**的受限描述（本模型层
 *   不了解其内部字段，具体形状由门禁引擎定义并经 `src/service/gate/shell-rules.ts` 类型再导出）；
 *   未命中/非 Git 返回 `undefined`。
 * - `execute(match, budgets?)`：只接受 `match` 的返回对象并自行构造规范 argv 体经固定传输执行；
 *   不接受任意 argv 字符串（I0-4：不得出现第二份 matcher/规范体实现）。
 *
 * 安全边界：`run_shell` 在 shellGate 放行后，程序名为 `git` 时**只能**经本能力执行；未注入或未命中
 * ⇒ 工具层 fail-closed（`readonly-git-runner-unavailable`），绝不回退通用 spawn（N12：防 PATH/同名程序劫持）。
 */
export interface ReadonlyGitCapability {
  match(argv: readonly string[]): object | undefined;
  execute(match: object, budgets?: { timeoutMs?: number; outputLimit?: number }): Promise<ReadonlyGitExecutionFacts>;
}

/** Trusted desktop port for the current A11 child. The isolated generator returns bytes only. */
export interface GovernedPackageLockGenerator {
  authorize(signal?: AbortSignal): Promise<{ isCurrent: () => boolean } | undefined>;
  generate(manifest: Buffer, signal?: AbortSignal): Promise<DurableResult<Buffer>>;
}

/** Identity from the running tool handler and its actual session, never from tool parameters. */
export interface AcceptanceEnvironmentToolCall {
  readonly roleId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly cwd: string;
}

/**
 * Host-verified scope for one isolated npm install. The reviewed argv/cwd carries the
 * npm mode, staging prefix, verified registry and private config/cache paths.
 * Publication is create-only at publishDirectory, with lifecycle scripts disabled.
 */
export interface AcceptanceEnvironmentReviewScope {
  readonly kind: "application-isolated-npm-restore";
  readonly projectRoot: string;
  readonly stagingDirectory: string;
  readonly stagingIdentity: Readonly<{ dev: string; ino: string }>;
  readonly publishDirectory: string;
  /** Device and inode of the app-created task slot parent for private publication. */
  readonly publishIdentity?: Readonly<{ dev: string; ino: string }>;
  readonly instanceId: string;
  readonly flowId: string;
  readonly stepId: string;
  readonly attempt: number;
  readonly taskId: string;
  readonly roleId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly effectKey: string;
  readonly candidateOid: string;
  readonly manifestSha256: string;
  readonly lockSha256?: string;
  readonly criteriaSha256: string;
}

/** The facts sent to the active session's ShellGate for this invocation. */
export interface AcceptanceEnvironmentApprovedCommand extends AcceptanceEnvironmentToolCall {
  readonly argv: readonly string[];
  readonly reviewedBy: string;
  readonly acceptanceEnvironmentScope: AcceptanceEnvironmentReviewScope;
  /** The host rechecks this immediately before spawning and before installing the resulting files. */
  isCurrent(): boolean;
}

/** Prepared by the desktop for its exact current recovery child task. */
export interface AcceptanceEnvironmentRestoreCommand {
  readonly cwd: string;
  readonly argv: readonly string[];
  readonly acceptanceEnvironmentScope: AcceptanceEnvironmentReviewScope;
  isCurrent(): boolean;
  executeApproved(input: AcceptanceEnvironmentApprovedCommand, signal?: AbortSignal):
    Promise<DurableResult<{ message: string; execution?: ShellExecutionOutcome }>>;
  reject(input: { readonly decision: "denied" | "unavailable"; readonly message: string }): void | Promise<void>;
}

export type AcceptanceEnvironmentRestoreFn = (
  call: AcceptanceEnvironmentToolCall, signal?: AbortSignal,
) => Promise<DurableResult<AcceptanceEnvironmentRestoreCommand>>;

/** Scope of a previously approved isolated workspace command, kept for historical facts. */
export interface AcceptanceWorkspaceReviewScope {
  readonly kind: "application-isolated-acceptance-workspace";
  /** Static preparation serves verified files without a candidate build. Omission identifies the original build operation. */
  readonly operation?: "static";
  readonly projectRoot: string;
  readonly workspaceDirectory: string;
  readonly workspaceIdentity: Readonly<{ dev: string; ino: string }>;
  readonly inputDirectory: string;
  readonly outputDirectory: string;
  readonly evidenceDirectory: string;
  readonly launcherPath: string;
  readonly launcherSha256: string;
  readonly previewLoopback: true;
  readonly previewTtlMs: number;
  readonly instanceId: string;
  readonly flowId: string;
  readonly stepId: string;
  readonly taskId: string;
  readonly attempt: number;
  readonly roleId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly effectKey: string;
  readonly candidateOid: string;
  readonly criteriaSha256: string;
}

/** Host-only observation of an actual foreground npm script invocation in the eligible acceptance session. */
export interface AcceptanceEnvironmentShellObservation extends AcceptanceEnvironmentToolCall {
  readonly argv: readonly string[];
  readonly decision: "allowed" | "denied" | "unavailable";
  readonly reviewedBy?: string;
  readonly outcome?: Readonly<ShellExecutionOutcome>;
  /** True when the injected write audit returned no violations. Host verifies project facts separately. */
  readonly writeAuditPassed?: boolean;
  readonly stderr?: string;
}

export interface ImplementationSelfTestTransport {
  readonly kind: "direct" | "bundled-node" | "bundled-npm";
  /** Exact executable supplied to spawn. An unresolved command name is insufficient for a strict retest. */
  readonly executable: string;
  /** Exact arguments supplied to spawn, excluding the executable. */
  readonly argv: readonly string[];
}

/** Host-only observation of the actual foreground tool call in the current A11 task. */
export interface ImplementationSelfTestObservation extends AcceptanceEnvironmentToolCall {
  /** Original approved (or attempted, when no approval was given) literal argv. */
  readonly argv: readonly string[];
  /** Empty only when a strict retest attempt stopped before approval. */
  readonly reviewedBy: string;
  readonly outcome: Readonly<ShellExecutionOutcome>;
  /** Legacy result. A strict retest additionally requires a completed strictAudit. */
  readonly writeAuditPassed: boolean;
  /** Started is recorded from the spawn event. Transport is absent if no spawn input was used. */
  readonly process?: { readonly started: boolean; readonly transport?: ImplementationSelfTestTransport };
  readonly strictAudit?: ShellStrictAuditObservation;
  /** Actual reason a bound retest could not execute or could not complete its audit. */
  readonly failure?: string;
  /** Bounded foreground output for reviewing an actual retest result. */
  readonly output?: Readonly<Required<Pick<RuntimeToolExecutionFactsV1, "stdout" | "stderr" | "stdoutTruncated" | "stderrTruncated">>>;
}

/** Collection may return the application receipt of a strict, durably registered command execution. */
export type ImplementationSelfTestObserver = (facts: ImplementationSelfTestObservation) =>
  void | { readonly evidenceExecutionRef: string } | Promise<void | { readonly evidenceExecutionRef: string }>;

export const DOCUMENT_REVISION_PATH_MAX_CHARS = 500;
export const DOCUMENT_REVISION_REASON_MAX_CHARS = 4000;
export const DOCUMENT_REVISION_CONTENT_MAX_BYTES = 128 * 1024;

export type DocumentRevisionToolReceipt = { requestId: string; status: string; message: string };

export type RequestDocumentRevisionFn = (
  input: { path: string; reason: string }, signal?: AbortSignal,
) => Promise<DurableResult<DocumentRevisionToolReceipt>>;

export type SubmitDocumentRevisionFn = (
  input: { content: string }, signal?: AbortSignal,
) => Promise<DurableResult<DocumentRevisionToolReceipt>>;

export interface ExecutionContractWorkerRuntimeScope {
  /** Actual retained worktree, index and write scope for the current leased task. */
  binding: DurableExecutionTaskWorktreeBinding;
  isCurrent: () => boolean | Promise<boolean>;
}

/** The interpreter of a dependency manifest is chosen by the application, never by shell arguments. */
export interface ProjectDependencyRequest {
  manager: string;
  exports?: readonly { package: string; source: string; target: string }[];
}

/** The application binds the approved sources and actual outputs to the originating Worker call. */
export interface ProjectDependencyReceipt {
  manager: string;
  manifestPath: string;
  manifestSha256: string;
  lockPath: string;
  lockSha256: string;
  approvedBy: string;
  turnId: string;
  toolCallId: string;
  files: readonly { path: string; sha256: string; package?: string; version?: string; source?: string }[];
}

export type ProjectDependencyInstallFn = (
  request: ProjectDependencyRequest,
  context: { roleId: string; turnId: string; toolCallId: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; message: string }>;

export interface GovernedToolsOptions {
  durableFixedWorkflow?: boolean;
  /** Trusted direct-delivery sessions either read the project or use an application-provided snapshot. */
  directDeliveryReadOnly?: "project" | "snapshot";
  /** Per-turn application authority for a private file workspace with an approved write set. */
  directDeliveryWorker?: { paths: readonly string[]; isCurrent(): boolean | Promise<boolean>; selfTestProfile?: DirectWorkerTestProfile };
  /** Inject only for a live, authorized direct-delivery dependency owner. */
  installProjectDependencies?: ProjectDependencyInstallFn;
  /** The host supplies the profile of the actual active workflow definition. */
  executionContractProfile?: GovernanceRoleProfile;
  /** The host binds this capability only to the actual assigned Planner turn. */
  submitExecutionContract?: SubmitExecutionContractFn;
  /** The project remains the logical session owner. All Worker filesystem operations use this bound worktree. */
  executionContractWorker?: ExecutionContractWorkerRuntimeScope;
  /** Actual host roots, never inferred from readRoot/writeRoot. */
  projectRoot?: string;
  skillRoot?: string;
  /** Enable only with a consumer that inspects each live stage before its pure policy call. */
  fileGateProtocol?: "host-facts-v1";
  /** Preserve the host's coverage/digest/reasons; an array of roots alone proves no coverage. */
  fileGateProtection?: FileGateProtectionFacts;
  /** Durably claim each write before file effects. Requires live host-facts-v1. */
  claimFileWrite?: ClaimFileWriteFn;
  /** Enable the fixed lockfile tool only with live task authorization and a durable file-write claim. */
  governedPackageLock?: GovernedPackageLockGenerator;
  /** Inject only for the host-bound recovery child task using the actual session ShellGate. */
  restoreAcceptanceEnvironment?: AcceptanceEnvironmentRestoreFn;
  /** Inject only for the host-bound A12b execution task. */
  observeAcceptanceEnvironmentShell?: (facts: AcceptanceEnvironmentShellObservation) => void | Promise<void>;
  /** Inject only for the current A11 implementation task with an authoritative self-test work item. */
  observeImplementationSelfTest?: ImplementationSelfTestObserver;
  /** Actual host-bound task mode. No effect or path authority is inferred from the role's name. */
  evidenceAuditAccess?: "audit" | "collect";
  /** Current task authority, checked before exposing data or executing any scoped capability. */
  evidenceAuditIsCurrent?: () => boolean | Promise<boolean>;
  /** Project-relative literal files, or explicitly authorized directories ending in /. */
  evidenceAuditReadPaths?: readonly string[];
  /** The actual formal report granted to this audit, if the workflow requires one. */
  evidenceAuditReportPath?: string;
  /** Project-relative evidence write scope, intersected with the original WriteGate. */
  evidenceCollectionWritePaths?: readonly string[];
  /** Host ports bound to the actual operations turn or the actual built-in revision task. */
  requestDocumentRevision?: RequestDocumentRevisionFn;
  submitDocumentRevision?: SubmitDocumentRevisionFn;
  /** Host-only canonical repo/gitdir/common/other-worktree roots. Not model tool arguments or a safe flag. */
  protectedGitRoots?: readonly string[];
  extraCredentialEnvVars?: readonly string[];
  currentTurnId?: () => string | undefined;
  roleId?: string;
  runtime?: RuntimeKind;
  diagnostics?: DiagnosticLog;
  readRoot?: string;
  writeRoot?: string;
  shellGate?: ShellGate;
  /**
   * 2026-10-29（方案 v2.1 §6.5）：run_shell 执行后的写审计钩子（编排 shell-arming 装配）。
   * 仅随 `shellGate` 一起注入；缺省 ⇒ 不审计（旧行为逐字不变）。
   */
  shellPostAudit?: ShellPostAuditFn;
  /**
   * 2026-10-31（shell 判拒升级方案 v1.3 §6.3）：`request_shell_escalation` 工具能力。
   * **注入才注册，且只在 shell 已 arm（同时注入 `shellGate`）时注册**；未注入 ⇒ 工具不存在
   * （能力缺席 = 最强 fail-closed）。处理器只发起申请：不执行命令、不写盘、不创建/消费授权；
   * 资格/去重/限流/卡片/授权由编排 registry 实现。`RuntimeSessionOptions` 继承本字段（编排注入）。
   */
  shellEscalation?: ShellEscalationFn;
  /**
   * 只读 Git 固定传输能力（2026-11-08 W4-R，设计 P1.3 §2.4.3 / I0-4）。**注入才生效**：
   * `run_shell` 在 shellGate 放行后，程序名（basename、去 .exe/.cmd/.bat、小写）为 `git` 时——
   * 有能力且 `match(argv)` 命中 ⇒ 走 `execute(match, budgets)`（结果映射为与 spawn 相同的工具回执）；
   * 无能力/未命中 ⇒ `readonly-git-runner-unavailable`，**绝不回退通用 spawn**；非 git 命令维持现状 spawn。
   * `start_background_task` 入口**不做**只读 Git 路由（后台入口的 git 由审核链拒绝）。
   * 构造与注入端（编排 `run-role`/桌面）从 `matchReadonlyGit` + trunk `executeReadonlyGit` 装配；
   * 本层不依赖门禁引擎类型（I0-9：`match` 对 Model 保持不透明）。
   */
  readonlyGit?: ReadonlyGitCapability;
  /** Presentation only. The host sets this after attaching the actual current A11 task Git scope. */
  taskGitAvailable?: boolean;
  /**
   * 2026-10-29（v2.13）：属主 write_file/edit_file 成功后的版本登记入口（guard 锁内追加/回退）。
   * 缺省 ⇒ 不登记（旧行为）；注入端由编排提供。
   */
  versionedDocAfterWrite?: (absPath: string) => boolean | void | Promise<boolean | void>;
  shellCwd?: string;
  shellReviewTimeoutMs?: number;
  /**
   * 命令级执行时限（F-1）：spawn 之后命令自身的最长运行时长（毫秒）。
   * 生效链：本选项 ?? 环境变量 `ANS_PI_SHELL_EXEC_TIMEOUT_MS` ?? 默认 600000（非法/0/负一律回退默认，
   * **不可禁用**）。到期命令被终止、工具如实返回「超时已终止（N ms）」，轮次继续。
   */
  shellExecTimeoutMs?: number;
  customerInput?: CustomerInputFn;
  customerInputTimeoutMs?: number;
  /**
   * 2026-11-04 下载申请（`request_download`）：**注入才注册**——未注入 ⇒ 工具不存在
   * （能力缺席 = 最强 fail-closed）。形状单一来源＝`model/download.ts`（`RequestDownloadFn`）。
   * CLI/判断会话不注入（判断会话只走 judge 工具集，结构性无本工具）；普通角色与内置治理角色
   * 由桌面注入。能力实现负责安全检查/预授权/审批/执行/审计；本层只做参数形状校验并如实转达。
   */
  requestDownload?: RequestDownloadFn;
  interactionGate?: InteractionGate;
  reportHandback?: ReportHandbackFn;
  dispatchTask?: DispatchTaskFn;
  shellVerdict?: ShellVerdictFn;
  /**
   * G-2/R1：`role_status` 数据源（看护只读快照）。**只给内置治理角色 会话注入**（编排注入端判据沿
   * dispatch_task 的 suppressHandback 先例）；未注入 ⇒ 工具不注册（结构性 fail-closed）。
   */
  roleStatus?: RoleStatusFn;
  /** 2026-10-30（3.2）：`contract_check` 只读数据源；未注入 ⇒ 工具不注册。 */
  contractCheck?: ContractCheckFn;
  /**
   * 2026-11-09（文档格式权威说明，方案 P1.2 §4.1）：`doc_format` 只读数据源（格式索引/详情）。
   * **注入才注册**——未注入 ⇒ 工具不存在、既有行为逐字不变。只读：不写盘、不入队、不改权限/状态；
   * 静态公开文本（不含角色/项目事实）；查询结果**不构成放行/授权**。
   */
  docFormat?: DocFormatFn;
  /** 3.4：`evidence_check` 只读数据源；未注入 ⇒ 工具不注册。 */
  evidenceCheck?: EvidenceCheckFn;
  /** G-2/R1：`session_tail` 数据源（受保护投影后的会话尾线）。只给内置治理角色 注入；未注入 ⇒ 工具不注册。 */
  sessionTail?: SessionTailFn;
  /**
   * B 批（2026-10-28）：`role_activity_log` 数据源——每角色运行日志（`.ans/state/logs/<roleId>.jsonl`）。
   * **只给幕僚（trio chief）注入**；其他角色（含 convener、项目角色）未注入 ⇒ 工具不注册。
   * 纯读、字段白名单、脱敏/项目相对路径由数据源保证；不写盘、不入队、不改任何判定链。
   */
  roleActivityLog?: RoleActivityLogFn;
  /** B 批：终止动作（只给幕僚；未注入 ⇒ `terminate_role_run` 不注册）。 */
  terminateRoleRun?: TerminateRoleRunFn;
  /** B 批：安全重派动作（只给幕僚；未注入 ⇒ `redispatch_task` 不注册）。 */
  redispatchTask?: RedispatchTaskFn;
  /**
   * G-4/I2：`install_skill` 能力（校验＋激活＋回执，**不写盘**）。只给内置治理角色 注入（判据沿
   * dispatch_task 的 suppressHandback 先例）；未注入 ⇒ 工具不注册（结构性 fail-closed）。
   */
  installSkill?: InstallSkillFn;
  /** G-4/I2：`uninstall_skill` 能力（校验＋激活＋回执，不写盘）。只给内置治理角色 注入；未注入 ⇒ 工具不注册。 */
  uninstallSkill?: UninstallSkillFn;
  /**
   * G-4 V2：`install_mcp` 能力（校验＋激活＋回执，**不写盘**）。只给内置治理角色 注入（判据沿
   * dispatch_task 的 suppressHandback 先例）；未注入 ⇒ 工具不注册（结构性 fail-closed）。
   */
  installMcp?: InstallMcpFn;
  /** G-4 V2：`uninstall_mcp` 能力（校验＋激活＋回执，不写盘）。只给内置治理角色 注入；未注入 ⇒ 工具不注册。 */
  uninstallMcp?: UninstallMcpFn;
  /**
   * 需求变更申请（2026-10-26 客户要求）：`request_requirement_change` 能力——报告员（Draft/rapporteur）
   * 起草提案时发现需要**新的客户授权/范围**（或约束/成本变化）时，**不把未获授权的诉求塞进提案卡**，
   * 而是提交需求变更审批，进入**独立审批**：申请由**提案角色（Rapporteur）或统筹**发起；审批卡由应用
   * 在申请成功后自动经发起方会话呈现（decision 卡）——「替我决策」开启时由判断 agent 按推荐项决定，
   * 未开启时由客户手选；**发起方不得自批、不得重复发卡**；**主理不审批，只在批准后执行意图变更**。
   * **只给报告员（Draft/rapporteur）与统筹（Convener）会话注入**（判据在编排/桌面注入端，本层不硬编码角色 id）；
   * 未注入 ⇒ 工具不注册（结构性 fail-closed，沿 requestAcceptance/requestClarification 先例）。
   * 意图校验/去重/派发/账本/系统行由能力实现；本层只做参数形状校验并如实转达回执——
   * **申请≠批准，也不代表意图已变更**；`dispatched` 只表示已提交、不代表通过；
   * 不要把新授权写进提案卡；`proposedIntentPatch` 只是建议，不替客户改意图。
   */
  requestRequirementChange?: RequestRequirementChangeFn;
  /**
   * 2026-11-02（全局任务状态，A0）：`project_state` 只读视图能力。**注入才注册**——
   * 未注入 ⇒ 工具不存在（结构性 fail-closed）。注入面由编排/桌面注入端决定：全部内置治理角色
   * （chief 完整、其余按会话角色裁剪），项目 worker 不注入。纯读、零写入；不改变任何写权/判定链。
   */
  projectState?: ProjectStateFn;
  /** `request_workflow_start` 只提交提议。受信宿主绑定普通幕僚会话及实际客户输入，由客户本人决定是否启用。 */
  requestWorkflowStart?: DurableRequestWorkflowStartFn;
  /**
   * 治理权力矩阵只读能力（governance-authority-matrix，C2）：`governance_matrix` 工具。
   * **注入才注册**：未注入 ⇒ 工具不存在（能力缺席 = 最强 fail-closed）。注入面由编排（C3）决定：
   * 仅 trio 六个内置治理角色；worker、`su`、判断会话、single 旧模型不注入。
   * 类型单一来源＝`src/model/governance-matrix.ts`（C1a 冻结）；本文件只读引用，不复制、不重定义。
   * 纯读：不写盘、不写账本、不产生 trunk/VCA/stable-write 事件；工具输出不是批准/验收证据。
   */
  governanceMatrix?: GovernanceMatrixFn;
  /**
   * 2026-11-02（全局任务状态，A0）：`project_note` 受控备注能力。**只给 trio chief 注入**；
   * 未注入 ⇒ 工具不注册。备注 append-only 写账本事件，不是机器事实、不是批准/验收证据；
   * 不改变任务状态/run 状态/manifest/文档。
   */
  projectNote?: ProjectNoteFn;
  /**
   * 2026-11-02（版本决策，A0）：`request_version_decision` 能力。**只给 trio chief 注入**；
   * 未注入 ⇒ 工具不注册。申请≠批准：应用发 application-owned decision 卡，客户/判断 agent 决定；
   * 应用只执行机器部分，不写文档/不派角色/不创建任务。`signal` 为发起轮次中止信号
   * （`request.orphaned(reason:"initiator-aborted")`，不执行）。
   */
  requestVersionDecision?: RequestVersionDecisionFn;
  /**
   * Batch 3.5（C1d）：`submit_version_change` 能力。**注入才注册**；product/rapporteur 会话由
   * S5/D1b 注入。工具只提交 VCA 请求（create+submit）并如实转达；**绝不批准/发卡/写文档**；
   * `version-upgrade` 仅 product、`detail-amendment` 仅 rapporteur（工具按 `roleId` 门控）。
   */
  submitVersionChange?: SubmitVersionChangeFn;
  /** P3.1 narrow capabilities; application binds trusted identity, no model actor/source. */
  selectRunChange?: SelectRunChangeFn;
  completeTeamPlan?: CompleteTeamPlanFn;
  activateRoleDocuments?: ActivateRoleDocumentsFn;
  closeCreatedTask?: CloseCreatedTaskFn;
  /**
   * T3 B2（MF-IR-2/3；仅 fixed 会话注入）：fixed `close_created_task`/`activate_role_documents` v2
   * 依赖（身份/项目根由注入端绑定；形状单一来源＝编排 `workflow-service.ts` 的
   * `FixedCloseCreatedTaskFn`/`FixedActivateRoleDocumentsFn`，此处为结构等价的本层契约）。
   * 两者存在时 handler **以 fixed 字段为准**（纵深防御）；legacy 字段语义/必填/回执逐字不变。
   * 未注入 ⇒ 对应工具不注册（能力缺席 = 最强 fail-closed）。
   */
  closeCreatedTaskFixed?: FixedCloseCreatedTaskFn;
  activateRoleDocumentsFixed?: FixedActivateRoleDocumentsFn;
  decidePendingRequest?: DecidePendingRequestFn;
  /** Host-bound Git capabilities; schema never accepts host authorization or confinement receipts. */
  gitQuery?: GitQueryFn;
  gitCandidate?: GitCandidateFn;
  gitPublish?: GitPublishFn;
  /**
   * Batch 3.5（C1d）：`submit_refactor` 能力。**只给 convener 会话注入**；未注入 ⇒ 工具不注册。
   * 工具只提交重构申请（refactor.request），不派发任务、不写代码、不产生 trunk 版本、无客户卡。
   */
  submitRefactor?: SubmitRefactorFn;
  /**
   * 2026-11-05：`report_plan_escalation` 能力。**只给 convener 会话注入**；未注入 ⇒ 工具不注册。
   * 工具只提交"方案升级报告"并呈现客户主权卡（修订方案/提供环境/继续核查/终止），
   * 不派发、不写文档、不改需求或验收标准；客户裁定后由应用路由（修订 → 通知策划按闸门 1 出方案）。
   */
  reportPlanEscalation?: PlanEscalationFn;
  /**
   * Batch 3.5（C1d）：`request_stable_write` 能力。**只给 convener 会话注入**；未注入 ⇒ 工具不注册。
   * 工具只提交 `docs/workflow.md` 写入请求（等待 stable-write 客户确认卡），**不签发许可、不批准、
   * 不直接写入**；role-card/boundary 仍走 appointment-write。
   */
  requestStableWrite?: RequestStableWriteFn;
  /**
   * 判断 agent（「替我审」）只读能力注入。**这是能力注入，不是工具注入**：注入后 Service 必须走
   * `buildShellJudgeTools`（`src/common/runtime-core/shell-judge/`），**不得**走 `buildGovernedTools`——
   * 判断会话结构性不构造写/编辑/shell/客户交互/回交/派发/MCP 工具。未注入 ⇒ 判断模式不成立。
   * `RuntimeSessionOptions` 经 `Omit<GovernedToolsOptions, …>` 继承本字段，无需另行声明。
   */
  shellJudge?: ShellJudgeToolOptions;
  /**
   * 治理卡判断 agent（「替我审批」/「替我决策」）只读能力注入（2026-10-18 双开关评审 §6.1/§6.2）。
   * 与 `shellJudge` **恰一**：同时给出＝配置错误（Service 抛错，不静默择一）；给出时 Service 只走
   * `buildGovernanceJudgeTools`（恰 `judge_read_file`/`judge_list_dir`/`report_governance_judgement`），
   * 同样 `judgeMode:true` 且 `installedMcpServers:[]`。未注入 ⇒ 判断路径不进入（逐字现状）。
   */
  governanceJudge?: GovernanceJudgeToolOptions;
  /**
   * 会话级后台任务管理器（2026-10-22 客户确认设计 B1/B3）：Service 在 `providerFor` 中、走
   * `buildGovernedTools` 且注入了 `ShellGate` 时创建并注入；`RuntimeSessionOptions` 以 `Omit` 排除本字段，
   * 外部调用方不能自行注入。**只有 `ShellGate` 与本能力同时存在时**，`start_background_task` /
   * `list_background_tasks` / `read_background_task` / `stop_background_task` 才一起注册（注入才注册）。
   * 判断会话不经过 `buildGovernedTools`，天然看不到这四个工具。未注入 ⇒ 工具不存在（fail-closed）。
   */
  backgroundTasks?: BackgroundTaskCapability;
  /**
   * 图片查看能力（2026-10-26 客户要求；2026-10-27 同轮设计修订）：工具 `view_image` 读取项目内图片后，
   * 按 `viewImagePolicy.delivery` 交付——`tool-result` 时图片随本次工具结果同轮附图（不触达本能力，
   * Service 注入内联受理回执）；`next-turn` 时调用本能力把图片排队为**同一角色下一轮用户提示的图片附件**，
   * 工具本轮只返回文本。**未注入 ⇒ 工具不注册**（能力缺席 = 最强 fail-closed，沿 dispatch_task 先例）；
   * 路径/类型/大小校验在工具层，能力侧只负责受理并**如实回执**（`ok:false`/抛错 ⇒ 不谎报已提供）。
   * 本能力不写盘、不联网、不改变任何写权。
   */
  viewImage?: ViewImageFn;
  /**
   * `view_image` 的运行时图片策略（2026-10-27 同轮设计）：由 Service 按 `RUNTIME_VIEW_IMAGE_POLICY`
   * 单一注入（`RuntimeSessionOptions` 以 `Omit` 排除本字段，外部调用方不能自行改策略——与
   * `backgroundTasks` 同款）。缺省＝`next-turn` + 10 MB / 4 张 / 20 MB（工具层 fallback，零行为变化）。
   */
  viewImagePolicy?: RuntimeViewImagePolicy;
}

export interface RuntimeSessionRecord {
  version: 1;
  id: string;
  roleId: string;
  runtime: RuntimeKind;
  contextSource: RuntimeContextSource;
  nativeSessionId?: string;
  contextWarning?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeReplayEntry {
  entryId?:string;
  inputProvenance?:RuntimeInputProvenanceV1;
  inputTextProjection?:RuntimeInputTextProjectionV1;
  at: string;
  kind: "user" | "event";
  text?: string;
  event?: SessionEvent;
  turnId?: string;
}

export interface RuntimeSessionStorage {
  saveReport?(report:RuntimeReportSnapshotV1):Promise<"saved"|"already-saved">;
  readReports?():Promise<{reports:RuntimeReportSnapshotV1[];reportErrors:{reportId?:string;code:string}[]}>;
  checkpointReplay?():Promise<RuntimeReplayCheckpoint>;
  repairReplayTail?(checkpoint:RuntimeReplayCheckpoint,entries:readonly RuntimeReplayEntry[],record?:RuntimeSessionRecord):Promise<void>;
  readonly runtime: RuntimeKind;
  readonly roleId: string;
  readonly directory: string;
  readonly nativeDirectory: string;

  readonly legacyDirectory?: string;
  /** Validate before native read/resume; does not create directories. */
  validateNativeDirectory?(): Promise<void>;
  /** Invoke at actual native persistence, not at store construction/read. */
  prepareNativeDirectory?(): Promise<void>;
  readLatest(): Promise<RuntimeSessionRecord | undefined>;
  saveSession(record: RuntimeSessionRecord): Promise<void>;
  appendReplay(entries: readonly RuntimeReplayEntry[]): Promise<void>;
  readReplay(): Promise<RuntimeReplayEntry[]>;
}

export interface RuntimeProviderOptions {
  /** Isolated snapshot with versioned verifier tools. No native tools or external MCP. */
  verifierSession?: true;
  verifierReview?: VerifierReviewTransport;
  /** Isolated direct-delivery roles use the supplied contract and do not load project skill metadata. */
  projectSkills?: false;
  /** The host can suppress native search, regardless of the user's opt-in environment variable. */
  webSearch?: boolean;
  /** Same host-only protection roots used by Core write/edit final I/O guards. */
  protectedGitRoots?: readonly string[];
  toolDisplayMode?: "required-v1" | "legacy-standalone";
  projectToolEvent?: RuntimeToolEventProjector;
  registerToolDisplayProfile?: RegisterRuntimeToolDisplayProfileV1;
  toolDisplayCredentialEnvNames?: readonly string[];
  runtime: RuntimeKind;
  projectRoot: string;
  skillRoot: string;
  tools: readonly ToolDefinition[];
  /** Host-only bounded Chief decision context, already validated/cloned by Core. Never model tool input. */
  chiefDecisionContext?: ChiefDecisionExecutionContext;
  /**
   * Host非授权上下文：Pipeline注入的治理权力矩阵及Service从应用资源加载的内置Chief流程。
   * 仅宿主在会话绑定时提供；适配器按固定位置拼接，不改写、不重排、不判定。
   * 不是能力、不是工具、不是判定输入；空数组/缺省 ⇒ 系统提示逐字不变。
   */
  contextSections?: readonly string[];
  storage?: RuntimeSessionStorage;
  interactionGate: InteractionGate;
  currentTurnId: () => string | undefined;
  modelId?: string;
  baseUrl?: string;
  providerId?: string;
  apiKeyEnvVar?: string;
  /**
   * **到点检查时限**（历史字段名，客户裁定 2026-10-17 起**不用于 abort**）：看护据此判断该轮
   * 是否「到点」需要检查；到点只通知 su 核对是否卡死，**不中止整轮**。缺省
   * `DEFAULT_PROMPT_TIMEOUT_MS`（Pi 可经 `ANS_PI_PROMPT_TIMEOUT_MS` 调整）。
   */
  promptTimeoutMs?: number;
  /**
   * **整轮最后兜底**（毫秒）：唯一自动整轮上限，到点才中止。缺省 **1 小时**
   * （`DEFAULT_TURN_LAST_RESORT_MS`＝3600000），固定、不暴露 env；本字段供测试/宿主注入小值。
   * 按有效运行时间计（确认卡挂起期间暂停）。新验收 receiptRule 1 由宿主按组进展计时，不启用此整轮上限。
   */
  turnLastResortMs?: number;
  constructTimeoutMs?: number;
  /**
   * P1（2026-10-30）**请求级首字节时限**（毫秒）：从输入交给模型到收到第一条 SDK 消息
   * （assistant/user/result/system `api_retry` 任一）的上限。缺省 90000；测试/宿主可注入小值。
   * 到点 ⇒ 本轮 `failed`（errorCode `request-timeout-first-byte`），**不是** `timed_out`；
   * 与 1h 最后兜底（`turnLastResortMs`）并存，后者仍是唯一整轮自动上限。
   */
  requestFirstByteTimeoutMs?: number;
  /**
   * P1 **请求级流空闲时限**（毫秒）：已有流活动后，距上一条 SDK 消息的空闲上限；缺省 300000。
   * 是「空闲」而非整轮墙钟：任何 SDK 消息都会重置；客户交互等待、工具执行、abort 清理期间
   * 计时停走（中性 pause/resume 接口留给 P2 网络暂停接线）。
   */
  requestIdleTimeoutMs?: number;
  /**
   * P2（2026-10-30）**网络状态门**（主进程 `net.isOnline` 权威 + 渲染/power 提示；形状＝Model `NetworkGate`）。
   * 离线时适配器对请求级 deadline `pause()`（计时停走，不触发超时），恢复后 `resume()`；
   * 离线超过 `networkRetryWindowMs` 以 `network-offline-timeout` 失败（不自动重放——重试属 P3）。
   * **缺省 ⇒ always-online**（旧行为零变化；Pi/Codex 不消费本字段）。
   */
  networkGate?: NetworkGate;
  /**
   * P2 **离线等待恢复窗口**（毫秒；缺省 300000＝5min，测试/宿主可注入小值）。
   * 离线持续超过该窗口 ⇒ 本轮 `failed`（errorCode `network-offline-timeout`），如实终态、不重放。
   */
  networkRetryWindowMs?: number;
  /**
   * P3（2026-10-30）**同回合 replay-safe 重试**：最多请求尝试次数（缺省 3＝首次 + 2 次重试；
   * 实现 clamp 到 1..3，注入不能放宽上限）。仅当本回合尚无文本/thinking/工具/客户交互、网络在线、
   * 失败属请求/流层且未取消时，才在**同一 turn** 内关闭当前 query 后重开请求；任何副作用后绝不重放。
   */
  requestAttemptMax?: number;
  /**
   * P3 指数退避基数（毫秒；缺省 1000，即 1s/2s/4s 级别；单次上限见 `requestRetryMaxDelayMs`）。
   */
  requestRetryBaseMs?: number;
  /** P3 单次退避上限（毫秒；缺省 8000）。 */
  requestRetryMaxDelayMs?: number;
  /**
   * P3 单回合所有 attempt 的总预算（毫秒；缺省 600000＝10min）。超出不再重试，终态 `failed`；
   * 与 1h 整轮最后兜底并存，不改变 `turnLastResortMs`/`promptTimeoutMs`/默认自动中止 0。
   */
  requestRetryBudgetMs?: number;
  /**
   * G-4 V2：该角色会话构造时装配的外来 MCP 声明（Service 在 providerFor 读取 `docs/mcp/**` 后注入；
   * **纯消费面**——适配器不得各自去找文件、不得写盘；缺省＝无声明可装配）。装配/放行/呈现属各平台
   * 批次（P1 Claude→P2 Codex→P3 Pi），消费前本字段对既有行为零影响。
   */
  installedMcpServers?: readonly InstalledMcpServerV1[];
  /**
   * G-5：会话级推理强度（Service 在 providerFor 按运行时读 env 并归一后注入）。
   * ANS-REASONING-LIGHT D1：未设/清空时字段缺席，交给各平台默认策略，不保证原生请求零参数。
   * Pi 新建/恢复均重新选择：显式值 → 模型设置 → 全局设置 → Pi 1.1.0 命名默认 medium；
   * 经 SDK 能力钳位后应用，不继承转录中的旧显式等级、不改保存偏好。默认与显式档都须预算保护。
   * 各适配器只在明确参数拒绝时按获准兼容路径继续；成功兼容状态只属当前活会话，重建后重置。
   * 普通网络/鉴权/限流错误不改变请求策略。配置/兼容提示在活动 prompt 内用普通 message 与
   * detail.source="system"，不得冒充 source="reasoning" 的思考事实或声称服务端实际采纳。
   *
   * 冻结映射（中立值 → 各平台原生落点；依据＝评估 `2026-10-16_assess_reasoning-and-effort.md`
   * §五 与 sdk.d.ts 实据）：
   * · `off`：Claude＝`queryOptions.thinking:{type:'disabled'}`（sdk.d.ts ThinkingDisabled）；
   *   Pi＝`setThinkingLevel("off")`（**前置**把克隆模型 `thinkingLevelMap.off` 由 null 收窄为
   *   undefined，否则被 SDK 钳到 minimal＝假关闭——Pi适配器角色实施注记，评估 §4.3/R6）；
   *   Codex＝平台无「关」档——**不注入 `model_reasoning_effort`（零参数）＋如实说明**（不假装关闭）。
   * · `low`/`medium`/`high`/`xhigh`：Claude＝`queryOptions.effort:'<值>'`（EffortLevel 直通，thinking
   *   缺省＝支持模型的 adaptive）；Codex＝`-c model_reasoning_effort="<值>"`（目录面含此四档）；
   *   Pi＝`setThinkingLevel("<值>")`（预算映射 2048/8192/16384/16384——`xhigh` 预算钳到 high 但档位
   *   语义保留）。
   */
  reasoningEffort?: ReasoningEffortV1;
  /**
   * 判断 agent 会话的中性标志（2026-10-17 PM 评审 §6.1；2026-10-18 双开关评审复用）：
   * Service 在 `shellJudge` **或** `governanceJudge` 注入时置 `true`，同时把 `installedMcpServers` 置 `[]`。
   * Claude 适配器据此**强制**关闭 WebSearch（忽略 `ANS_CLAUDE_WEB_SEARCH`）与外来 MCP，只保留注入的
   * judge 工具；Pi/Codex 可忽略本字段。未设＝字段缺席＝逐字现状。
   */
  judgeMode?: true;
}
export type RuntimeProviderFactory = (options: RuntimeProviderOptions) => RuntimeAdapter | Promise<RuntimeAdapter>;

// A4 public display contracts. No SDK or desktop types.
export type DisplayTextV1 = {
  text: string;
  truncated: boolean; // 展示预算裁去字符，或源已明确截断
  redacted: boolean;  // 这段文本实际发生替换
};
export type ToolDisplayV1 = {
  version: 1;
  target?: { kind: 'path' | 'command'; value: DisplayTextV1 };
  resultText?: DisplayTextV1;
  error?: DisplayTextV1;
  process?: {
    exitCode?: number;
    /** 进程因**命令级执行时限**被终止（F-1；与「停止本轮」的 ABORTED 语义区分）。 */
    timedOut?: boolean;
    signal?: string;
    stdout?: DisplayTextV1;
    stderr?: DisplayTextV1;
  };
  durationMs?: number;
  omissions: ('budget' | 'unsupported-input' | 'unsupported-content')[];
};
export type ToolEventDetailV1 = {
  toolName: string; toolCallId?: string; turnId?: string;
  phase: 'start' | 'blocked' | 'result';
  ok?: boolean; status?: 'completed' | 'failed'; errorCode?: string;
  display?: ToolDisplayV1;
};

export type ToolDisplayInputRuleV1 = 'core-path-v1' | 'core-command-v1' | 'none';
export type RuntimeToolExecutionFactsV1 = {
  exitCode?:number; signal?:string;
  stdout?:string; stderr?:string; error?:string;
  stdoutTruncated?:boolean; stderrTruncated?:boolean;
  /** 命令因**命令级执行时限**被终止（F-1，可选向后兼容字段；与「停止本轮」的 ABORTED 语义区分）。 */
  timedOut?:boolean;
  /** 触发终止的**生效**时限（毫秒；仅 timedOut 时携带）。 */
  timeoutMs?:number;
};
export type RuntimeToolResultFactsV1 = {
  ok:boolean; message:string; execution?:RuntimeToolExecutionFactsV1;
};
export type RuntimeToolErrorFactsV1 = { message?:string; code?:string };
export type RuntimeNativeToolResultFactsV1 = {
  isError:boolean;
  content:readonly ({type:'text';text:string}|{type:'unsupported'})[];
};
export type RuntimeToolEventIdentityV1 = {
  toolName:string; toolCallId?:string; turnId?:string;
  runtime?:RuntimeKind; roleId?:string;
};
export type RuntimeToolInputFactsV1 = {
  rule?:ToolDisplayInputRuleV1;
  args:Readonly<Record<string,unknown>>;
};
export type RuntimeToolEventFactsV1 = RuntimeToolEventIdentityV1 & {
  input?:RuntimeToolInputFactsV1;
  durationMs?:number;
} & (
  | {phase:'start';origin:'native-start'|'handler-start'}
  | {phase:'blocked';origin:'governance-hook';
     result?:{ok:false;message:string};error?:RuntimeToolErrorFactsV1}
  | {phase:'result';origin:'handler-result'|'native-result';
     result?:RuntimeToolResultFactsV1;error?:RuntimeToolErrorFactsV1;
     native?:RuntimeNativeToolResultFactsV1}
);
export type RuntimeToolEventSource = RuntimeToolEventFactsV1
  | {origin:'projected-event';event:SessionEvent}
  | {origin:'legacy-event';event:SessionEvent}
  | {origin:'diagnostic';code:'CALL_CONTEXT_UNATTRIBUTED'};
export type RuntimeToolDisplayDiagnosticDetailV1 = {
  version:1;source:'tool-display-diagnostic';
  code:'IDENTITY_TOO_LARGE'|'PROJECTION_FAILED'|'RESULT_OUTCOME_UNAVAILABLE'
    |'DISPLAY_PROFILE_NOT_READY'|'CALL_CONTEXT_UNATTRIBUTED';
};
export type ProjectedRuntimeToolEventV1 = Omit<SessionEvent,'kind'|'detail'> & (
  | {kind:'tool_call'|'accepted'|'denied';detail:ToolEventDetailV1}
  | {kind:'message';detail:RuntimeToolDisplayDiagnosticDetailV1}
);
export type RuntimeToolEventProjector = (
  source:RuntimeToolEventSource,
  redactText?:(text:string)=>string
) => ProjectedRuntimeToolEventV1;
// ToolResult兼容增加 execution?:RuntimeToolExecutionFactsV1。
// ToolDefinition兼容增加 displayInputRule?:ToolDisplayInputRuleV1。

export type RuntimeToolDisplayProfileV1 = {
  apiKeyEnvVar?:string;
  credentials:readonly {name:string;value?:string}[];
};
export type RegisterRuntimeToolDisplayProfileV1 = (profile:RuntimeToolDisplayProfileV1)=>void;
// RuntimeProviderOptions新增：
// toolDisplayMode?: 'required-v1'|'legacy-standalone';
// projectToolEvent?:RuntimeToolEventProjector;
// registerToolDisplayProfile?:RegisterRuntimeToolDisplayProfileV1;
// toolDisplayCredentialEnvNames?:readonly string[];

export type LegacyAnchorTokenV1 = {
  token:string; position:'request'|'conclusion';
  nativeCallId?:string;
};
export type RuntimeLegacyToolFactsV1 = {
  toolName:string;
  phase:'start'|'result';
  toolCallId?:string;
  turnId?:string; // 只保当时实际details.turnId；不假装新Core ACK
  ok?:boolean;
  reportedStatus?:'completed'|'returned'|'failed'|'unknown';
  statusSource?:'native-result'|'tool-details'|'legacy-classifier';
  target?:{
    kind:'path'|'command';value:string;
    source:'argument'|'tool-detail'|'same-call';
  };
};
export type RuntimeLegacyHistoryEntryV1 = {
  at?:string;
  anchor?:LegacyAnchorTokenV1;
} & (
  | {kind:'user-text'|'assistant-text';text:string}
  | {kind:'tool-record';text:string;tool:RuntimeLegacyToolFactsV1}
);
export type RuntimeLegacyHistoryProjectionInputV1 = {
  scope:{roleId:string;runtime:'pi'};
  readOk:boolean;
  entries:readonly RuntimeLegacyHistoryEntryV1[];
  source?:string; // 原reader选中的文件名，仅显示值，不是读指令
  error?:string;
  skipped:number;
  credentialEnvNames?:readonly string[];
};
export type RuntimeProtectedLegacyToolFactsV1 = Omit<RuntimeLegacyToolFactsV1,'target'> & {
  target?:{
    kind:'path'|'command';value:DisplayTextV1;
    source:'argument'|'tool-detail'|'same-call';
  };
  display?:ToolDisplayV1;
};
export type RuntimeProtectedLegacyHistoryEntryV1 = {
  at?:string;anchor?:LegacyAnchorTokenV1;
  metadataOmissions:readonly ('timestamp'|'anchor-token'|'oversize-identity')[];
} & (
  | {kind:'user-text'|'assistant-text';text:DisplayTextV1}
  | {kind:'tool-record';text:DisplayTextV1;tool:RuntimeProtectedLegacyToolFactsV1}
  | {kind:'projection-diagnostic';text:DisplayTextV1;
     code:'IDENTITY_TOO_LARGE'|'INVALID_ENTRY'}
);
export type RuntimeLegacyHistoryProjectionV1 =
  | {
      ok:true;version:1;scope:{roleId:string;runtime:'pi'};
      origin:'legacy-native';
      entries:readonly RuntimeProtectedLegacyHistoryEntryV1[];
      reader:{ok:boolean;source?:DisplayTextV1;error?:DisplayTextV1;skipped:number};
      projection:{invalidEntries:number;omittedEntries:number;truncated:boolean};
      protection:'current-known-values-and-patterns';
    }
  | {
      ok:false;version:1;code:'INVALID_INPUT'|'PROJECTION_FAILED';
      message:DisplayTextV1;entries:readonly [];
    };

// C2 / text policy 1 public contracts.
export interface RuntimeSessionPersistence {
  readonly mode: 'enabled' | 'disabled';
  readonly scope: { readonly roleId:string; readonly runtime:RuntimeKind };
  recordFinalReport(draft: RuntimeReportDraftV1): Promise<ReportSaveResultV1>;
  retryReportPersistence(reportId:string): Promise<ReportSaveResultV1>;
  getReportPersistence(reportId:string): Promise<ReportSaveStateV1>;
  retryDeliveryHistoryPersistence(attemptId:string): Promise<DeliverySaveResultV1>;
  getDeliveryReceipt(attemptId:string): Promise<DeliveryReceiptQueryV1>;
  onPersistenceChange(listener:(change:RuntimePersistenceChangeV1)=>void):()=>void;
}
// RoleSession.persistence?: RuntimeSessionPersistence

export type RuntimeReportDraftV1 = {
  source: { roleId:string; runtime:RuntimeKind; turnId:string };
  taskId:string|null;
  origin:'submitted-report'|'terminal-fallback';
  status:'completed'|'blocked'|'unreported'|'failed'|'aborted';
  summary:string; evidence:readonly string[]; at:string;
};
export type RuntimeReportSnapshotV1 = Omit<RuntimeReportDraftV1,'summary'|'evidence'> & {
  version:1; reportId:string;
  summary:DisplayTextV1; evidence:readonly DisplayTextV1[]; evidenceOmitted:number;
};
export type RuntimeInputProvenanceV1 = {
  version:1; kind:'handback'; deliveryId:string; attemptId:string;
  target:{roleId:string;runtime:RuntimeKind};
  reports:readonly RuntimeReportSnapshotV1[];
};
export type RuntimeDeliveryReceiptV1 = {
  version:1; deliveryId:string; attemptId:string; turnId?:string;
  inputSaved:boolean;
  providerMayHaveStarted:boolean;
  history:'pending'|'saved'|'failed'|'disabled';
  outcome?:RuntimeTurnOutcome;
  retryHistoryAvailable:boolean;
  retryDeliveryAllowed:boolean;
  code?:RuntimePersistenceErrorCode;
};

export type ReportSaveResultV1 =
  | {ok:true;state:'saved'|'already-saved';report:RuntimeReportSnapshotV1;retryAvailable:false}
  | {ok:false;state:'failed'|'disabled'|'expired'|'unsupported';
     code:'PERSIST_FAILED'|'CONFLICT'|'INVALID'|'PERSISTENCE_DISABLED'|'SNAPSHOT_EXPIRED'|'UNSUPPORTED';
     reportId?:string;report?:RuntimeReportSnapshotV1;retryAvailable:boolean;message:string};
// getReportPersistence: 同样state/reportId/retryAvailable与既有安全snapshot，绝不触发写或prompt。

export type RuntimePersistenceErrorCode = 'INVALID'|'CONFLICT'|'PERSIST_FAILED'|'PERSISTENCE_DISABLED'
  |'SNAPSHOT_EXPIRED'|'UNSUPPORTED'|'UNSUPPORTED_VERSION'|'PROVENANCE_TOO_LARGE'
  |'REPLAY_DAMAGED'|'REPLAY_CHANGED'|'ATTEMPT_ALREADY_STARTED'|'RECEIPT_UNAVAILABLE'|'TEXT_PROJECTION_FAILED';
export type ReportSaveStateV1 = {
  state:'saved'|'failed'|'disabled'|'expired'|'unsupported';
  reportId?:string; report?:RuntimeReportSnapshotV1;
  code?:RuntimePersistenceErrorCode; retryAvailable:boolean;
};
export type DeliveryReceiptQueryV1 =
  | {state:'known';receipt:RuntimeDeliveryReceiptV1}
  | {state:'expired'|'unsupported';code:'SNAPSHOT_EXPIRED'|'UNSUPPORTED'|'UNSUPPORTED_VERSION'|'REPLAY_DAMAGED';retryAvailable:false};
export type DeliverySaveResultV1 =
  | {ok:true;state:'saved'|'already-saved';receipt:RuntimeDeliveryReceiptV1}
  | {ok:false;state:'failed'|'expired'|'unsupported'|'disabled';
     code:RuntimePersistenceErrorCode;receipt?:RuntimeDeliveryReceiptV1;retryAvailable:boolean;message:string};
export type RuntimePersistenceChangeV1 =
  | {kind:'report-save';scope:{roleId:string;runtime:RuntimeKind};reportId:string;state:ReportSaveStateV1}
  | {kind:'delivery-history-save';scope:{roleId:string;runtime:RuntimeKind};attemptId:string;
     state:'saved'|'failed'|'expired'|'disabled';receipt?:RuntimeDeliveryReceiptV1;retryAvailable:boolean;code?:RuntimePersistenceErrorCode};
export type RuntimeDeliveryProgressV1 = {
  stage:'turn-created'|'input-saved'|'provider-may-start'|'settled';
  receipt:RuntimeDeliveryReceiptV1;
};
// PromptOptions.onDeliveryProgress?: (progress:RuntimeDeliveryProgressV1)=>void
// RuntimeDeliveryError extends Error { readonly receipt:RuntimeDeliveryReceiptV1 }

export type RuntimeLiveReportViewV1 = {
  source:{roleId:string;runtime?:RuntimeKind;turnId?:string};
  taskId:string|null;origin?:'submitted-report'|'terminal-fallback';
  status:'completed'|'blocked'|'unreported'|'failed'|'aborted';
  summary:DisplayTextV1;evidence:readonly DisplayTextV1[];evidenceOmitted:number;at:string;
};
export type RuntimeLiveReportDraftV1 = Omit<RuntimeLiveReportViewV1,'summary'|'evidence'|'evidenceOmitted'> & {
  summary:string;evidence:readonly string[];
};
export type RuntimeLiveHandbackPresentationV1 = {
  deliveryId?:string;attemptId?:string;target?:{roleId:string;runtime:RuntimeKind};
  version:1;kind:'handback-live';durability:'memory-only'|'unknown-live';
  reports:readonly RuntimeLiveReportViewV1[];
};

export type RuntimeInputTextProjectionV1 = {
  version:1;
  source:'trusted-handback-display';
  modelInputRecorded:false;
  redacted:boolean;
  truncated:boolean; // detail.text/user.text相对modelPromptText是否截断
  summaryTruncated:boolean;
};
// RuntimeReplayEntry.inputTextProjection?:RuntimeInputTextProjectionV1
// PromptInputEventDetail.inputTextProjection?:RuntimeInputTextProjectionV1

export interface RuntimeReplayCheckpoint {bytes:number;sha256:string}
export class RuntimeDeliveryError extends Error {
  readonly receipt:RuntimeDeliveryReceiptV1;
  constructor(message:string,receipt:RuntimeDeliveryReceiptV1){super(message);this.name="RuntimeDeliveryError";this.receipt=structuredClone(receipt);}
}
