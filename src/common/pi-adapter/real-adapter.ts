// 真实 Pi 运行时适配器实现（契约 §4 / 附录 A）。
//
// 归属：Pi适配器角色私有辅助（src/common/pi-adapter/）。
//
// 这是本角色**唯一**允许 import Pi 包的地方，且全部经**动态 import** 完成——
// 上层 src/provider/pi/session.ts 只在 createPiRuntimeAdapter 的方法被调用时才懒加载本模块。
//
// 依据（附录 A，来自实际包产物 dist/*.d.ts / *.js，非文档转述）：
// - createAgentSession(options) → { session, extensionsResult, modelFallbackMessage? }（dist/core/sdk.d.ts）
//   - noTools: "builtin" 关掉内置 read/bash/edit/write，保留 extension/custom 工具；
//   - customTools?: ToolDefinition[] 注册自定义工具；
//   - model?: Model、modelRuntime?: ModelRuntime：显式注入模型与运行时（sdk.js:72 起）。
// - 拦截经「扩展（extension）」：pi.on("tool_call", handler) → ToolCallEventResult {block, reason, terminate}
//   （dist/core/extensions/types.d.ts:1200 / :1065）。处理器出错 → 工具在执行前被阻断（fail-closed，
//   dist/core/agent-session.js:327-347）。
// - 内联扩展经 DefaultResourceLoader({ extensionFactories: [...] }) 注入（dist/core/resource-loader.d.ts:79）。
//   注意：传入自定义 resourceLoader 时 SDK 不会替你 reload（sdk.js:78-80），必须显式 reload。
//
// 显式 provider（方案 b）：不再依赖 ~/.pi/agent/ 的全局模型/凭据配置。
//   - 用 pi-ai 的 createProvider 构造 provider：baseUrl / api / auth 由我们显式指定；
//   - model 由 anthropic-messages 模板克隆并改写 id/baseUrl/provider；
//   - ModelRuntime.create({ credentials: InMemoryCredentialStore }) —— 凭据仅在内存，绝不落文件；
//   - registerNativeProvider 后 getModel，并把 model + modelRuntime 交给 createAgentSession。
//   认证沿用 anthropic provider 的 resolve（读 ANTHROPIC_AUTH_TOKEN → Authorization: Bearer）。
//
// ⚠️ 命名陷阱（附录 A）：Pi 自带的 BoundaryState / BoundaryResult 指**会话上下文/压缩边界**，
//    与本项目角色边界无关，本文件**不使用**它们、也不据此改动任何边界类型。

import { accessSync, constants, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ResolvedRole } from "../../model/role.ts";
import {
  isChiefDecisionExecutionContext, VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES,
  VERIFIER_REVIEW_REJECTION_MESSAGE, type VerifierReviewTransport, type VerifierReviewRejectionCode,
} from "../../model/runtime.ts";
import type {
  WriteGate, RoleSession, RuntimeAdapter, SessionEvent, PromptImage, PromptOptions,
  RuntimeProviderOptions, RuntimeSessionStorage, RuntimeContextSource,
  ToolDefinition as GovernedTool, RuntimeToolEventProjector, RuntimeToolResultFactsV1,
  RuntimeToolErrorFactsV1, RuntimeToolInputFactsV1, ToolDisplayInputRuleV1, RuntimeToolEventSource,
  InstalledMcpServerV1,
  RuntimeNativeLifecycleFacts, RuntimeOwnedProcessFact, RuntimeActiveToolFact,
  RuntimeApplicationToolSurfaceFacts,
} from "../../model/runtime.ts";
import { checkpointPiSession, selectNativeSessionManager, sessionFileHasForeignToolChangeBlocks } from "./native-session.ts";
export { sessionFileHasForeignToolChangeBlocks } from "./native-session.ts";
import { ALL_JUDGE_TOOL_NAMES } from "../runtime-core/governance-judge/tools.ts";
import { describeTool } from "./tool-compat.ts";
export { describeTool } from "./tool-compat.ts";
export type { ToolPiDescription } from "./tool-compat.ts";
import { formatDenialMessage } from "./format-denial.ts";
import { createEventQueue, type EventQueue } from "./event-queue.ts";
import { renderInstalledSkillsSection } from "../编排/installed-skills.ts";
import {
  resolvePiProviderConfig,
  renderContextWindowNotice,
  type PiProviderConfig,
  type PiProviderConfigInput,
} from "./provider-config.ts";
import { ANS_SETTINGS_OVERRIDES } from "./settings.ts";
import { createStageLogger, type StageLogger } from "./logger.ts";
import { createDiagnosticLogger } from "../shared/diagnostics.ts";
import { createTurnLifecycle, piAttempt, type PiAttempt, type TurnLifecycle, type DiagnosticLog } from "./lifecycle.ts";
import {
  appendServerToolDeclarations,
  createServerToolObserver,
  parseServerToolConfig,
  renderServerToolDegradedSummary,
  renderServerToolEnableNotice,
  requestRejectionStatus,
  SERVER_TOOL_PAUSED_SUMMARY,
  type ServerToolExtensionOptions,
  type ServerToolObservation,
} from "./server-tools.ts";
import {
  CONSTRUCT_TIMEOUT_ENV,
  DEFAULT_CONSTRUCT_TIMEOUT_MS,
  DEFAULT_PROMPT_TIMEOUT_MS,
  DEFAULT_TURN_LAST_RESORT_MS,
  PROMPT_TIMEOUT_ENV,
  type InteractionGate,
  isTimeoutError,
  observePiRequest,
  readOptionalTimeoutMs,
  readTimeoutMs,
  withPausableTimeout,
  withTimeout,
} from "./timeout.ts";
import type { Api, ImageContent, Model, ProviderStreams } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  McpServerEntry,
  McpTransportFactory,
  ModelRuntime,
  SessionInfo,
  SessionManager,
  SettingsManager,
  ToolCallEvent,
  ToolCallEventResult,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";

// —————————————————————— Pi 包动态加载 ——————————————————————

/** 动态加载 Pi 主包（不缓存也无妨，Node 模块缓存已足够）。 */
async function loadPi(): Promise<typeof import("@earendil-works/pi-coding-agent")> {
  return import("@earendil-works/pi-coding-agent");
}

/**
 * 动态加载 pi-mcp 包（G-4 V2 自持 StdioTransport 用；同 `loadPi`——仅本文件 import Pi 包、全走动态）。
 * 实据：该包是 `pi-coding-agent` 的**传递依赖**（其内置 MCP 扩展同源加载，`extensions/mcp/runtime.js` 有引用），
 * 运行期必然可解析；**依赖声明面归装配角色**——如日后打包裁剪传递依赖，需在 package.json 显式加
 * `@earendil-works/pi-mcp`（本轮已上报，未越界改 package.json）。
 */
async function loadPiMcp(): Promise<typeof import("@earendil-works/pi-mcp")> {
  return import("@earendil-works/pi-mcp");
}

// —————————————————————— 显式 provider 构造（方案 b） ——————————————————————

/**
 * 用显式配置构造 provider 与 model，塞进一个使用**内存凭据存储**的 ModelRuntime。
 * 任一环节都不能回落到默认端点：最终模型的 baseUrl 必须恰为我们配置的值。
 */
export async function buildExplicitRuntime(
  cfg: PiProviderConfig,
  reasoning?: PiReasoningCompatibility,
): Promise<{ runtime: ModelRuntime; model: Model<Api> }> {
  const piAi = await import("@earendil-works/pi-ai");
  const { anthropicProvider } = await import("@earendil-works/pi-ai/providers/anthropic");
  const { anthropicMessagesApi } = await import("@earendil-works/pi-ai/api/anthropic-messages.lazy");
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");

  // 以 anthropic 的内置 provider 为模板：复用其 api 工厂与 auth（读 ANTHROPIC_AUTH_TOKEN）。
  const templateProvider = anthropicProvider();
  const templateModel = templateProvider.getModels()[0];
  if (templateModel === undefined) {
    throw new Error("无法取得 anthropic-messages 模板模型，无法构造显式 provider。");
  }

  // 改写模型的 id / baseUrl / provider / contextWindow，指向客户代理。
  //
  // contextWindow **必须**落到我们解析出的具体值：模板是 claude 的 1,000,000，与网关上的真实模型无关。
  // 沿用模板值则 pi 的自动压缩阈值（contextWindow - reserveTokens）永远够不着，会话会先吃到服务端的
  // 超长报错，而不是优雅压缩。cfg.contextWindow 恒为**具体数**——显式值 / 环境变量 / 系统默认
  // DEFAULT_PI_CONTEXT_WINDOW 三者之一（provider-config.ts 解析；缺失回落到系统默认，不再硬失败），
  // 故此处**无条件**覆盖，没有 "template" 回落。
  const model = {
    ...templateModel,
    id: cfg.modelId,
    name: cfg.modelId,
    baseUrl: cfg.baseUrl,
    provider: cfg.providerId,
    contextWindow: cfg.contextWindow,
    // —— G-5（off 档前置修复；评估 §4.3/R6）：模板 `thinkingLevelMap.off` 为 `null`，SDK 的
    // `getSupportedThinkingLevels` 会把 off 视为「该档不支持」⇒ `setThinkingLevel("off")` 被
    // `clampThinkingLevel` 钳到 minimal（预算 1024）＝**假关闭**（P0 探针 A5 实锤：off ⇒ effective=minimal）。
    // 收窄为 `undefined` 后 off 档可用：agent 侧 off ⇒ 不发思考；渲染侧 `map.off !== null` 成立 ⇒
    // wire 出 `thinking:{type:"disabled"}`。仅影响 off 档（xhigh/max 等原样；模板无 sampling 面，无旁路）。
    thinkingLevelMap: { ...templateModel.thinkingLevelMap, off: undefined },
    // —— compat 显式收窄（2026-10-12 根因修复；客户知情并要求修）——
    // 模板 compat **实测值**（本机 claude-fable-5）：`supportsMidConvoSystemMessages:true`、
    // `supportsMidConvoToolChanges:true`、`forceAdaptiveThinking:true`、`supportsStrictTools:true`、
    // `allowedFallbackModels:[opus…]`。这些是 **Anthropic 官方端点/`inline-tools-2026-09-15` beta** 的能力声明；
    // 我们克隆后 baseUrl 指向**第三方 anthropic-messages 兼容网关**，上述能力**一律未证实** ⇒ 不收窄即等于
    // 撒谎，且已实锤造成生产故障：
    //   · 两 `supportsMidConvo*` 为 true 时，SDK 在**会话中途工具装载变化**后按
    //     `nativeToolChanges = sMCS && sMCT && initialTools.length>0`（anthropic-messages.js:870）生成
    //     `{type:"tool_addition"}/{type:"tool_removal"}` 块（:1027-1041）——网关不认该变体，整段重发
    //     **500 `unknown variant 'tool_removal'`**（真机 su 审读轮 35/37 被拒、助手 content 恒空的根因）。
    //   · `supportsStrictTools:true` ⇒ 工具 schema 附 Anthropic strict 扩展字段（网关未必认）。
    //   · `forceAdaptiveThinking:true` ⇒ 强制 adaptive thinking 格式（网关支持未证）。
    //   · `allowedFallbackModels` 非空 ⇒ 请求可能带服务端 fallback 字段且引用 opus 模型（网关必不支持）。
    // 故**显式置为 SDK 缺省安全值**（false / 清空）；其余未列 compat 字段原样保留（逐项收窄，不整体丢弃）。
    compat: {
      ...templateModel.compat,
      supportsMidConvoSystemMessages: false,
      supportsMidConvoToolChanges: false,
      forceAdaptiveThinking: false,
      supportsStrictTools: false,
      allowedFallbackModels: undefined,
    },
  };

  const provider = piAi.createProvider({
    id: cfg.providerId,
    name: `ANS gateway (${cfg.modelId})`,
    baseUrl: cfg.baseUrl,
    auth: templateProvider.auth,
    models: [model],
    api: reasoning === undefined ? anthropicMessagesApi() : withReasoningCompatibility(anthropicMessagesApi(), reasoning),
  });

  const runtime = await ModelRuntime.create({
    credentials: new piAi.InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  runtime.registerNativeProvider(provider);

  const selected = runtime.getModel(cfg.providerId, cfg.modelId);
  if (selected === undefined) {
    throw new Error(`provider ${cfg.providerId} 下找不到模型 ${cfg.modelId}。`);
  }

  // —— 安全护栏：在任何网络请求之前，确认 baseUrl 就是我们显式配置的那个 ——
  if (selected.baseUrl !== cfg.baseUrl) {
    throw new Error(`安全护栏：解析后的 baseUrl（${selected.baseUrl}）与配置（${cfg.baseUrl}）不一致，已中止。`);
  }
  if (/anthropic\.com/i.test(selected.baseUrl)) {
    throw new Error("安全护栏：baseUrl 指向 api.anthropic.com，已中止以避免把凭据发往默认端点。");
  }

  // —— 安全护栏：解析出的 contextWindow（含系统默认）必须确实落到运行时模型，不得回落到模板的 1,000,000 ——
  if (selected.contextWindow !== cfg.contextWindow) {
    throw new Error(
      `安全护栏：解析出的 contextWindow（${cfg.contextWindow}）未落到运行时模型（${String(selected.contextWindow)}），已中止。`,
    );
  }

  return { runtime, model: selected };
}

/**
 * 构造**环境封闭**的 settings manager：纯内存、不读任何文件
 * （`SettingsManager.inMemory`，settings-manager.d.ts:213；实现 settings-manager.js:251-256），
 * 只含我们显式给出的固定覆盖（见 settings.ts 的 ANS_SETTINGS_OVERRIDES）。
 *
 * 必须**同时**交给 `DefaultResourceLoader`（否则其回落 `SettingsManager.create`，
 * resource-loader.js:243）与 `createAgentSession`（否则其回落 `SettingsManager.create(cwd, agentDir)`，
 * sdk.js:76），从而彻底堵住从 `~/.pi/agent/settings.json`（或 `$PI_CODING_AGENT_DIR`）与
 * `<项目>/.pi/settings.json` 漏进设置的路径。
 */
export async function buildIsolatedSettingsManager(): Promise<SettingsManager> {
  const pi = await loadPi();
  return pi.SettingsManager.inMemory(ANS_SETTINGS_OVERRIDES);
}

// —————————————————————— 会话持久化与恢复（设计 D-1） ——————————————————————

/** `selectSessionManager` 的结果：选中的会话管理器 + 判据（供日志与测试）。 */
export interface SessionManagerSelection {
  manager: SessionManager;
  /** in-memory（缺省旧行为）/ resumed（恢复最近会话）/ created（在该目录新建）。 */
  mode: "in-memory" | "resumed" | "created";
  contextSource?: RuntimeContextSource;
  /** 恢复时 = 打开的会话文件；新建时 = 首次落盘将写到的文件（**惰性**：首条消息前不存在）。 */
  sessionFile?: string;
  /** 被跳过的「含未知块」会话文件数（>0 时调用方应**如实告知**，勿静默）。 */
  skippedContaminated?: number;
  /** 需要如实告知的说明（如「全部候选含未知块，已新建」）；无则缺省。 */
  note?: string;
}

/**
 * 选会话管理器：生产 storage 交给 native-session.ts，用公共回调校验并隔离目录。
 * 下列 sessionDir 分支仅保留 v1 直接调用兼容（设计 D-1）：
 * - **未给 `sessionDir`** → `SessionManager.inMemory(cwd)`——**逐字保留旧行为**（不落盘）；
 * - 给了 → 目录内**有最近会话即恢复**（`list` 取最近 → `open(path)`），否则 `create(cwd, sessionDir)` 新建。
 *   恢复/新建的判据与 SDK `continueRecent` 同源（相同的 cwd 过滤语义；见 session-manager.js:1354-1362
 *   与 :1449-1459；「最近」按 modified 降序，同 `findMostRecentSession` 的 mtime 排序）。
 *
 * **一致性纪律（D-1 已核实的坑，勿静默）**：恢复时的 `SettingsManager`/resourceLoader/工具集必须与首启
 * 一致——本适配器固定 in-memory settings、工具集来源固定，满足；但**能力集变化**（customerInput /
 * reportHandback 增减）会让**转录里声明过、本次未注册**的工具保持 pending（SDK `_restoreToolsFromTranscript`
 * 按转录恢复装载，agent-session.js:1368-1377）。界面应提示而非静默（归桌面；真机端到端属客户跑）。
 *
 * **环境封闭登记**：本函数只 `list/open/create` **给定的 `sessionDir`**（`create` 自建该目录）——适配器
 * 的持久化数据**只写 `<项目>/.ans/sessions/...`**，**绝不读写 `~/.pi`**：`createAgentSession` 的 `~/.pi`
 * 回落分支（sdk.js:71-79）被我们的显式 resourceLoader/settingsManager/sessionManager/modelRuntime 全部
 * 绕过；trust store 只由 CLI 入口构造（main.js:576 等），不在本路径。**sessionDir 应按角色隔离**
 * （多角色共用一目录会互相恢复彼此的会话——cwd 过滤分不出角色）。
 *
 * 导出供**接线实测**使用（test/pi-adapter 的持久化用例；本函数不构造会话、不调模型）。
 */
export async function selectSessionManager(
  SessionManagerClass: typeof SessionManager,
  opts: { cwd: string; sessionDir?: string; storage?: RuntimeSessionStorage },
): Promise<SessionManagerSelection> {
  if (opts.storage) return selectNativeSessionManager(SessionManagerClass, opts.cwd, opts.storage);
  const dir = opts.sessionDir;
  if (dir === undefined || dir.trim() === "") {
    return { mode: "in-memory", manager: SessionManagerClass.inMemory(opts.cwd) };
  }
  // 目录约定（与编排 2026-10-12 协调）：**本层负责建目录**（编排不预建 `.ans`）。SDK 的
  // `SessionManager.create` 自己会 `mkdirSync(dir,{recursive:true})`（session-manager.js:646-648），
  // 此处显式预建 + **可写性校验**，只为把失败变成**一句话明确错误**（不静默退化成不落盘）。
  // 如实标注：`create` 会**立即建出目录**（会话文件仍是惰性——首条 user/assistant 消息才落盘）。
  // 另注：建目录时机 = `bindRole`（绑定会话）时；若编排/桌面对「`.ans` 目录是否已出现」有断言，
  // 须区分**空目录**与**正式态标志 `.ans/project.json`**（创世判定看后者，见 finalize.ts 的 isGenesisState）。
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
  } catch (err) {
    throw new Error(
      `会话持久化目录不可用（无法创建或不可写）：${dir}——${err instanceof Error ? err.message : String(err)}。` +
        `不会静默退化为「不落盘」；请修正该目录后重试，或不配置 sessionDir（回到 in-memory 旧行为）。`,
    );
  }
  const existing: SessionInfo[] = await SessionManagerClass.list(opts.cwd, dir);
  if (existing.length > 0) {
    const ordered = [...existing].sort((a, b) => b.modified.getTime() - a.modified.getTime());
    let skipped = 0;
    for (const info of ordered) {
      // 防御性跳过：含网关不认识的工具变更块（见上文档；当前 SDK 不落字面块，此为防万一）。
      if (sessionFileHasForeignToolChangeBlocks(info.path)) {
        skipped += 1;
        continue;
      }
      return {
        mode: "resumed",
        manager: SessionManagerClass.open(info.path),
        sessionFile: info.path,
        ...(skipped > 0 ? { skippedContaminated: skipped } : {}),
      };
    }
    // 全部候选都含未知块 → **如实拒绝恢复并新建**（fail-closed；绝不静默挂死、不清洗历史）。
    const manager = SessionManagerClass.create(opts.cwd, dir);
    return {
      mode: "created",
      manager,
      sessionFile: manager.getSessionFile(),
      skippedContaminated: skipped,
      note:
        `检测到 ${skipped} 个会话文件含网关不认识的工具变更块（tool_removal/tool_addition），` +
        `已**跳过恢复并新建会话**（不静默、不清洗历史）。`,
    };
  }
  const manager = SessionManagerClass.create(opts.cwd, dir);
  return { mode: "created", manager, sessionFile: manager.getSessionFile() };
}

// —————————————————————— 路径提取 ——————————————————————

/**
 * 从工具调用参数里取出目标路径。内置 write/edit 与我们的自定义 write_file/edit_file
 * 都用 `path`（见 dist/core/tools/write.js:9、edit.js:17）；其它工具（bash/read/grep…）
 * 不含写入路径，返回 undefined 表示"不由本治理层拦截"。
 */
function extractCallPath(input: unknown): string | undefined {
  if (input === null || typeof input !== "object") return undefined;
  const record = input as Record<string, unknown>;
  const candidate = record["path"] ?? record["file_path"] ?? record["filePath"];
  return typeof candidate === "string" ? candidate : undefined;
}

// —————————————————————— 系统提示 ——————————————————————

/**
 * 纯展示文本段（治理权力矩阵，C4a）：过滤空串元素后按原顺序以空行连接；空/缺省 ⇒ 零渲染。
 * **只做哑拼接**：不 trim、不清洗、不截断、不解析、不判定——数据化包裹/清洗/限长由矩阵
 * Service（C1b）渲染、编排（C3）注入；本函数逐字保留接收到的文本。
 */
function renderContextSections(contextSections?: readonly string[]): string {
  if (contextSections === undefined) return "";
  return contextSections.filter((section) => section.length > 0).join("\n\n");
}

/**
 * 由角色卡文本与边界来源拼出系统提示（不做任何判定，只做呈现）。
 *
 * G-4（客户 2026-10-16 批准）：追加「已安装技能」注入节——`renderInstalledSkillsSection`
 * （`src/common/编排/installed-skills.ts`）是这段文本的**渲染单一来源**；本函数只做一件事：
 * **非空 ⇒ 整段拼接**（逐字不改写、不重排、不另写模板）；空串（零技能/从未安装/空 projectRoot）
 * ⇒ 逐字零渲染。判据与坏件处置全在渲染器内，调用侧不预扫 `docs/skills`。
 *
 * C4a（治理权力矩阵）：`contextSections` 在「边界来源」之后、「已安装技能」节之前按序拼接；
 * 判断会话的防御性置空由调用方按既有 judge 状态执行（本函数不感知角色/会话类型）。
 */
function renderSystemPrompt(role: ResolvedRole, projectRoot: string, contextSections?: readonly string[], projectSkills?: false): string {
  const base = [`# 角色：${role.id}`, "", role.cardText.trim(), "", "## 边界来源", role.boundarySource].join("\n");
  const context = renderContextSections(contextSections);
  let withContext = base;
  if (context !== "") withContext = `${base}\n\n${context}`;
  const skills = projectSkills === false ? "" : renderInstalledSkillsSection(projectRoot, role.id);
  if (skills === "") return withContext;
  return `${withContext}\n\n${skills}`;
}

// —————————————————————— 受治理工具 → Pi 自定义工具 ——————————————————————

function projectToolEvent(projector: RuntimeToolEventProjector, source: RuntimeToolEventSource): SessionEvent {
  try { return projector(source); }
  catch { return { kind: "message", summary: "工具显示投影失败", detail: { version: 1, source: "tool-display-diagnostic", code: "PROJECTION_FAILED" } }; }
}

interface PiCallFacts {
  turnId?: string;
  input?: RuntimeToolInputFactsV1;
  result?: RuntimeToolResultFactsV1;
  error?: RuntimeToolErrorFactsV1;
}
interface PiToolEventContext {
  verifierReplies?: PiVerifierReply[];
  verifierReview?: VerifierReviewTransport;
  verifierSources?: PiVerifierSources;
  currentTurnId?: () => string | undefined;
  diagnostics?: DiagnosticLog;
  projectToolEvent?: RuntimeToolEventProjector;
  callFacts?: Map<string, PiCallFacts>;
  inputRules?: ReadonlyMap<string, ToolDisplayInputRuleV1 | undefined>;
  roleId?: string;
  /** F-3-a：成功 submit_report（`!isError`）时回调，附当时的 turnId——「本轮已交报告」记账（防重复催交）。 */
  noteReportSubmitted?: (turnId: string | undefined) => void;
}
// A delayed SDK callback can first run during another prompt. Never reassign
// a native ID across turns of this session, even if the SDK repeats it.
type PiVerifierSources = Map<string, { tool: string; turnId: string } | null>;
function toolTurnId(context: PiToolEventContext | undefined, callId: string, tool: string) {
  if (context?.verifierReview?.rule !== 3) return context?.currentTurnId?.();
  const source = context.verifierSources?.get(callId);
  return source?.tool === tool ? source.turnId : undefined;
}
// Only display-eligible argument keys may be retained across the SDK hook boundary.
function displayInput(rule: ToolDisplayInputRuleV1 | undefined, args: unknown): RuntimeToolInputFactsV1 {
  const raw = args !== null && typeof args === "object" ? args as Record<string, unknown> : {};
  const keys = rule === "core-path-v1" ? ["path", "file_path", "filePath"] : rule === "core-command-v1" ? ["command", "cmd"] : [];
  const selected: Record<string, unknown> = {};
  for (const key of keys) if (key in raw) selected[key] = typeof raw[key] === "string" || raw[key] === null || raw[key] === undefined ? raw[key] : false;
  return { rule, args: selected };
}

// —————————————————————— 工具结果附图（2026-10-27 同轮看图设计 §6.4） ——————————————————————
//
// 运行时核心在 `tool-result` 交付方式下把 `view_image` 读到的图片放进 `ToolResult.images`
// （`PromptImage[]`，仅 `ok:true` 时非空）；本适配器把每条图片映射为 Pi 原生工具结果内容块
// `ImageContent`（`{type:"image",data,mimeType}`，与 `PromptImage` 逐字同形）——Pi 的 agent loop
// 会把工具结果消息 push 进上下文，模型在**同一次调用**的下一次模型请求即看到图片。
//
// fail-closed 纪律（设计 §9.2）：
// - 工具失败（`ok:false`）⇒ **绝不**附图，即使 `images` 意外非空；
// - 图片画像非法（非数组/缺 data/空 data/非白名单 MIME）⇒ **一张都不交付**（不做部分交付），
//   本次结果标 `isError:true` 并追加「图片未提供」的诚实注记，绝不自称「已附上」；
// - `details`/诊断只记 `{count,bytes,mimeTypes}` 与交付方式，**绝不**记录 base64 / `data:` URL；
// - 图片数据**原引用**透传（不重编码、不重新 base64、不缩放——缩放/校验属引擎侧，未实测前不代偿）。

/** Pi 工具结果附图的 MIME 白名单（与工具层 `view_image` 同一集合；白名单外按非法处理）。 */
const PI_TOOL_RESULT_IMAGE_MIMES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** base64 解码后的字节数（按长度推算；不解码、不重编码——只用于 details 元数据）。 */
function base64ByteLength(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

/** 工具结果附图的 details 元数据（无字节；`bytes` 为原始图片字节数）。 */
interface PiToolResultImageFacts {
  count: number;
  bytes: number;
  mimeTypes: string[];
}

interface PiToolResultImageMapping {
  /** 可交付给模型的 Pi 图片内容块（原引用；空数组＝不附图）。 */
  images: ImageContent[];
  /** 图片载荷非法 ⇒ 本次结果必须 fail-closed（无图 + isError + 诚实注记）。 */
  invalid: boolean;
}

/** 单条图片载荷 → Pi `ImageContent`；形态非法/非白名单 MIME 返回 undefined（fail-closed 判据）。 */
function piImageContentOf(value: unknown): ImageContent | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const data = record["data"];
  const mimeType = record["mimeType"];
  if (typeof data !== "string" || data === "") return undefined;
  if (typeof mimeType !== "string" || !PI_TOOL_RESULT_IMAGE_MIMES.has(mimeType)) return undefined;
  return { type: "image", data, mimeType };
}

/**
 * `ToolResult.images` → Pi `ImageContent[]`（纯映射；policy/交付方式仍由运行时核心决定）。
 * 只信任 `ok:true` 的结果；`images` 缺省或空数组＝不附图；任一条非法 ⇒ 整批不交付。
 */
function mapToolResultImages(result: { ok: boolean; images?: unknown }): PiToolResultImageMapping {
  if (!result.ok || result.images === undefined) return { images: [], invalid: false };
  if (!Array.isArray(result.images)) return { images: [], invalid: true };
  if (result.images.length === 0) return { images: [], invalid: false };
  const images: ImageContent[] = [];
  for (const entry of result.images) {
    const image = piImageContentOf(entry);
    if (image === undefined) return { images: [], invalid: true };
    images.push(image);
  }
  return { images, invalid: false };
}

/** Pi 工具结果内容块：文本（`result.message`）与可选图片（Pi `ImageContent`）。 */
type PiToolResultContent = { type: "text"; text: string } | ImageContent;

/**
 * 把受治理工具转成 Pi 的 customTools 条目。
 * - parameters 用普通 JSON-Schema 形状（不引入 TypeBox 依赖）；
 * - execute 内调用我们自己的 handler，受治理语义完全由它决定；**把 Pi 的 toolCallId 与中止信号透传**
 *   给 handler（run_shell 把 toolCallId 交给 ShellGate 供留痕；交互工具用 signal 防悬挂，设计 A-6）；
 * - **promptGuidelines / executionMode** 也逐工具透传（A-2 的模型行为文案、A-6 的顺序执行）。
 *
 * 导出供**接线实测**使用（test/pi-adapter 的 executionMode 用例直接走本函数再进真实会话链路）。
 */
export function toPiTool(tool: Pick<GovernedTool, "name" | "handler"> & Partial<Omit<GovernedTool, "name" | "handler">>, context?: PiToolEventContext): ToolDefinition {
  const { parameters, description, promptGuidelines, executionMode } = tool.inputSchema === undefined
    ? describeTool(tool.name) // v1 name+handler helper compatibility only
    : { parameters: tool.inputSchema, description: tool.description ?? tool.name,
        promptGuidelines: tool.promptGuidelines, executionMode: tool.executionMode };
  return {
    name: tool.name,
    label: tool.name,
    description,
    parameters,
    ...(promptGuidelines !== undefined ? { promptGuidelines } : {}),
    ...(executionMode !== undefined ? { executionMode } : {}),
    async execute(
      toolCallId: string,
      args: unknown,
      signal?: AbortSignal,
    ): Promise<{ content: PiToolResultContent[]; details: unknown; isError: boolean }> {
      const attempt = piAttempt.getStore();
      if (attempt?.closed || attempt?.interrupted) throw new Error("Pi tool request inactive");
      if (attempt) attempt.interaction = true;
      const record = (args !== null && typeof args === "object" ? args : {}) as Record<string, unknown>;
      const turnId = toolTurnId(context, toolCallId, tool.name);
      const path = context?.verifierReview ? undefined : extractCallPath(record);
      const began = Date.now();
      const facts = context?.callFacts?.get(toolCallId);
      context?.diagnostics?.record("tool.start", { turnId, toolCallId, toolName: tool.name, path });
      let result: Awaited<ReturnType<GovernedTool["handler"]>>;
      try {
        result = await tool.handler({ name: tool.name, args: record, toolCallId, signal,
          ...(context?.verifierReview?.rule === 3 && { verifierSourceTurnId: turnId }) });
      } catch (error) {
        if (facts && error instanceof Error) facts.error = { message: error.message };
        context?.diagnostics?.error("tool.result", error, { turnId, toolCallId, toolName: tool.name, path, ok: false, durationMs: Date.now() - began });
        throw error;
      }
      if (facts) facts.result = { ok: result.ok, message: result.message, ...(result.execution ? { execution: { ...result.execution } } : {}) };
      // 工具结果附图（同轮设计 §6.4）：只在运行时核心给出 ok + images 时映射；details 只记元数据。
      const imageMapping = mapToolResultImages(result);
      const imageFacts: PiToolResultImageFacts | undefined = imageMapping.images.length > 0
        ? {
            count: imageMapping.images.length,
            bytes: imageMapping.images.reduce((sum, image) => sum + base64ByteLength(image.data), 0),
            mimeTypes: [...new Set(imageMapping.images.map((image) => image.mimeType))],
          }
        : undefined;
      // 图片映射失败 ⇒ 不交付任何图片、标 isError，并追加「未提供图片」注记（不保留「已附上」的假象）。
      const text = imageMapping.invalid
        ? `${result.message}（Pi 适配器：工具结果中的图片数据非法，未向模型提供任何图片；本轮不要假装已看到。）`
        : result.message;
      const isError = !result.ok || imageMapping.invalid;
      if (!isError && result.verifierReplyId && tool.confirmVerifierDelivery && !signal?.aborted) {
        context?.verifierReplies?.push({
          tool: tool.name, toolCallId, text, signal,
          ...(context?.verifierReview?.ackRule === 1 && { args: structuredClone(record) }),
          replyId: result.verifierReplyId, confirm: tool.confirmVerifierDelivery,
        });
      }
      const details = {
        turnId, toolCallId, toolName: tool.name, path, ok: result.ok,
        status: isError ? "failed" : "completed", durationMs: Date.now() - began,
        ...(!result.ok ? { errorCode: signal?.aborted ? "ABORTED" : "TOOL_FAILED" } : {}),
        ...(result.ok && !imageMapping.invalid && result.imageDelivery !== undefined ? { imageDelivery: result.imageDelivery } : {}),
        ...(imageFacts !== undefined ? { images: imageFacts } : {}),
        ...(imageMapping.invalid ? { errorCode: "IMAGE_MAPPING_FAILED" } : {}),
      };
      context?.diagnostics?.record("tool.result", details);
      return { content: [{ type: "text", text }, ...imageMapping.images], details, isError };
    },
  } as unknown as ToolDefinition;
}

// —————————————————————— settle 事件（X-1：恰发一次） ——————————————————————

/**
 * 订阅 AgentSession 的完成与消息状态，集中到 lifecycle 的唯一终态出口。
 * 真实 prompt 接线先暂存 SDK settled，promise 结果确定后才发布终态，防 finally 提前报成功。
 * 独立夹具没有 prompt 包装时直接发布；同轮重复 settled 仍被抑制。
 *
 * **为何收口到这一个发射点（保留 `session.subscribe`、删扩展层 `on("agent_settled")` 映射）**：
 * - 真机故障：两处同时发射 ⇒ 每轮 settle **两份** ⇒ 编排 `withHandback` 每份都回交 ⇒ 去重键含时间戳
 *   （两次差几毫秒）⇒ 去重失效 ⇒ su 收到 7 次逐字相同的重复投递（X-1 上报）。
 * - `session.subscribe` 是 **AgentSession 的公开事件面**、与事件源同层；**扩展层是可选层**（未加载/加载失败
 *   即整层缺席），而 `settled` 是消费方的**关键信号**（漏发 ⇒ 消费方永久挂起）——关键信号不应挂在可选层上。
 * - 扩展层的独立职责（`tool_call` 拦截等）**全部保留**，只删 `agent_settled` 这一处重复映射。
 * - 中止路径语义保持：`session.abort()` 后 SDK 仍发 `agent_settled`（agent-session.js:689-691），
 *   集中出口仍发一个 settled（实测 abort 路径恰 1）——消费方不会挂起。
 *
 * 导出供夹具驱动测试（stub 会话或真实 faux 会话均可）。
 */
export function wireSettledOnce(
  session: { subscribe(listener: (event: { type: string; message?: unknown; aborted?: boolean }) => void): () => void },
  emit: (event: SessionEvent) => void,
  suppliedLifecycle?: TurnLifecycle,
): () => void {
  const lifecycle = suppliedLifecycle ?? createTurnLifecycle(emit);
  return session.subscribe((event): void => {
    if (piAttempt.getStore()?.closed) return;
    // Prompt wrappers own identities. A late SDK agent_start must not reopen a timed-out turn.
    if (event.type === "agent_start" && suppliedLifecycle === undefined) lifecycle.begin();
    if (event.type === "message_end") lifecycle.observe(event.message);
    if (event.type === "agent_settled") {
      if (suppliedLifecycle !== undefined) lifecycle.noteSdkSettled(event.aborted);
      else lifecycle.finish(event.aborted);
    }
  });
}

// —————————————————————— 执行前工具白名单（兼容旧写闸与 shell kill-switch） ——————————————————————

/**
 * 受写门禁约束的工具名。只有这些"写类"调用会经过 gate 拦截。
 * read_file 等**读类**调用不在其中——读不受写边界约束（见 tools.ts 的说明）。
 */
const GOVERNED_WRITE_TOOLS = new Set(["write", "edit", "write_file", "edit_file"]);

// —————————————————————— G-4 V2：按角色安装的外来 MCP（stdio 限定） ——————————————————————
//
// 来源：客户 2026-10-16 批准 G-4 V2（契约面＝`src/model/runtime.ts` 的 `InstalledMcpServerV1`/
// `RuntimeProviderOptions.installedMcpServers`；实施批次 P3＝Pi）。P0 探针定格（bindExtensions 接通、
// 放行判据、env 收窄、dispose 收口）见 `角色卡/Pi适配器/docs/fix/2026-10-16_probe_mcp-surface.md`。
//
// 纪律（钉死）：
// · **纯消费**——只用注入的 `installedMcpServers`；绝不读盘上来源（不读 mcp.json/~/.pi/项目信任面）、绝不写盘；
// · **环境收窄自持**——自建 `StdioTransport({inheritEnv:false, env:最小集})`；`env:NAME` 真值只在
//   构造期自 `process.env` 展开、只进内存与子进程环境，**绝不落文件/日志/诊断**；
// · **放行判据＝前缀面**（P0 探针草案；1128 硬校验与门禁 499-504 **同一判据**）：
//   精确注入名 ∪ `mcp__<清洗后白名单 server>__*`；白名单＝本次装配的声明名（单一来源＝注入面）；
// · **tools-only**（V2 裁定①）：资源工具三名（`list_mcp_resources` 等）**不在放行面**——SDK 若因 server
//   自报 resources 而把三名登记/声明（SDK 行为，见探针 §六），对它们的调用一律被门禁拒绝（不接＝不放行）。

/**
 * 放行判据（P0 探针草案逐字；**导出供接线测试**）：`mcp__<清洗后白名单名>__*` 前缀匹配。
 * 清洗公式与 SDK 同名（`dist/extensions/mcp/tools.js:46`：`mcp__${server}__${tool}` 后 `[^A-Za-z0-9_]`→`_`；
 * 超长/同名冲突走 `_<hash8>` 缩短路径时前缀仍完整——探针实测）。`__` 分隔防近似串（`mcp__srvx__` 不中 `srv`）。
 */
export function mcpToolAllowedByWhitelistedServer(toolName: string, whitelistedServerNames: readonly string[]): boolean {
  if (!toolName.startsWith("mcp__")) return false;
  return whitelistedServerNames.some((server) => {
    const sanitized = server.replace(/[^A-Za-z0-9_]/g, "_");
    return sanitized !== "" && toolName.startsWith(`mcp__${sanitized}__`);
  });
}

/** 展开后的 server 定义（env 值均为真值；仅存活于内存，绝不落盘）。 */
export interface ResolvedInstalledMcpServer {
  name: string;
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
}

/**
 * `env:NAME` 引用展开（**纯函数，导出供测试**）：
 * · 值以 `env:` 开头 ⇒ 取自 `env` 映射（生产传 `process.env`）；**缺失即抛错**（构造期 fail-closed，
 *   先于任何子进程/网络——绝不静默省略该键：那会让 server 拿不到凭据而失败在更晚、更难归因处）；
 * · 其余值＝字面量原样。
 * name/command/args 原样透传（name 字符集由读取器校验——V2 裁定②：构造侧直接信任）。
 */
export function resolveInstalledMcpServers(
  servers: readonly InstalledMcpServerV1[],
  env: Record<string, string | undefined>,
): ResolvedInstalledMcpServer[] {
  return servers.map((server) => {
    const resolved: Record<string, string> = {};
    for (const [key, value] of Object.entries(server.env ?? {})) {
      if (value.startsWith("env:")) {
        const referenced = value.slice(4);
        const real = referenced === "" ? undefined : env[referenced];
        if (real === undefined) {
          throw new Error(
            `已安装 MCP server「${server.name}」的环境引用 env:${referenced} 在进程环境中不存在——` +
              `不会静默省略（该 server 将拿不到这一步凭据）；请先设置该环境变量再开会话。`,
          );
        }
        resolved[key] = real;
      } else {
        resolved[key] = value;
      }
    }
    return { name: server.name, command: server.command, args: [...server.args], env: resolved };
  });
}

/**
 * 构造执行前扩展：生产带 allowedToolNames 放行面，拒绝面外一切名称（G-4 V2 起放行面＝精确注入名
 * ∪ `mcp__<白名单>__*` 前缀面——与构造期 1128 校验同一判据）；授权交原 injected handler。
 * 不带放行面的旧直接测试保留写 gate 与 shell kill-switch 的兼容行为。
 * **导出供接线测试**（X-1：断言本扩展**不含** agent_settled 映射——settled 的唯一发射点是
 * `wireSettledOnce`，防重复发射点漂移回）。
 * 同时把事件经 emit 推给 RoleSession.events()。
 *
 * **写类**：这是"第二层"——第一层是自定义工具自身在 execute 前调 gate；即便某次自定义工具未拦住
 * （例如被 noTools 关闭的内置 write/edit 若被其它途径启用），扩展层仍会在**执行前**阻断。
 *
 * **run_shell**：扩展层**不再是独立的第二道审**（如实标注，设计 §7.5 第 4 条）——因「唯一 shell 入口 =
 * 我们的自定义工具 run_shell」，扩展层对它只剩**能力级 kill-switch**：未 arm（未注入 ShellGate）时整只
 * `{block:true}`；**arm 了即放行、交 execute 做每调用细审**。它**不做**每调用 token 校验（票据已废，§7.1
 * 第 3 条），**绝不喂 resolveWrite**（run_shell 的 input 无 path；从命令串解析路径是启发式当判据，见 §7.7）。
 *
 * **服务端工具族（web_search/web_fetch；客户已批准 2026-10-16，默认关）**：仅当 `context.serverTools`
 * 给出非空声明时注册三个 handler（声明注入 / 原始流观测 / 4xx 降级判定）——未启用时
 * **零注册、零开销、行为逐字与旧版一致**。注入与观测的通道依据见 server-tools.ts 头部（扩展事件
 * `before_provider_request` / `provider_stream_event`，均为已安装 SDK dist 的只读核实）。V1 路径 C：
 * 网关 4xx 疑似拒声明时**不自动剥离重试**（本轮如实收场 + 停用后续声明），剥离重试后置。
 */
export function buildGovernanceExtension(
  gate: WriteGate,
  emit: (event: SessionEvent) => void,
  shellArmed: boolean,
  context?: PiToolEventContext & {
    /**
     * 放行面（只消费 `.has`——G-4 V2 起可为组合面对象：精确注入名 ∪ `mcp__` 前缀面；`ReadonlySet` 天然满足）。
     * 未给出＝旧直接测试路径（保留写 gate 与 shell kill-switch 的兼容行为）。
     */
    allowedToolNames?: { has(name: string): boolean };
    serverTools?: ServerToolExtensionOptions;
  },
): { name: string; factory: (pi: ExtensionAPI) => void } {
  return {
    name: "ans-governance",
    factory: (pi: ExtensionAPI): void => {
      const calls = new Map<string, { turnId?: string; path?: string }>();
      const facts = context?.callFacts ?? new Map<string, PiCallFacts>();
      const rejected = new Map<string, string>();
      // The SDK skips execute on invalid arguments. Retain its raw inputs only
      // until execution_end for private rejection identity, never in display facts.
      const reviewArgs = context?.verifierReview?.ackRule === 1 ? new Map<string, unknown>() : undefined;
      const blocked = (event: ToolCallEvent, reason: string, legacy: SessionEvent): void => {
        if (!context?.projectToolEvent) { emit(legacy); return; }
        const call = facts.get(event.toolCallId);
        if (!call) { emit(projectToolEvent(context.projectToolEvent, { origin: "diagnostic", code: "CALL_CONTEXT_UNATTRIBUTED" })); return; }
        emit(projectToolEvent(context.projectToolEvent, { origin: "governance-hook", phase: "blocked", runtime: "pi", roleId: context.roleId, turnId: call.turnId, toolCallId: event.toolCallId, toolName: event.toolName, input: call.input, result: { ok: false, message: reason } }));
      };
      // 工具调用前的治理拦截点（唯一经文可注册的 tool_call 钩子）。
      pi.on("tool_call", (event: ToolCallEvent): ToolCallEventResult | undefined => {
        const attempt = piAttempt.getStore();
        if (attempt?.closed || attempt?.interrupted) return { block: true, reason: "Pi tool request inactive" };
        if (attempt) attempt.interaction = true;
        const input = (event as { input?: unknown }).input;
        const path = extractCallPath(input);
        // SDK execution_start is the sole canonical start (also emitted before blocked calls).
        const identity = { turnId: toolTurnId(context, event.toolCallId, event.toolName), toolCallId: event.toolCallId, phase: "blocked" };

        // —— run_shell：**能力级 kill-switch**（设计 §7.5 第 4 条 / §7.7）——
        // 未 arm → {block:true}；已 arm → 放行（undefined），交 execute 做每调用细审。
        // **不做每调用 token 校验、不喂 resolveWrite**（run_shell 的 input 无 path）。
        if (context?.allowedToolNames !== undefined) {
          if (context.allowedToolNames.has(event.toolName)) return undefined;
          const reason = `非注入的 ANS 工具，拒绝执行：${event.toolName}`;
          blocked(event, reason, { kind: "denied", summary: reason, detail: { ...identity, toolName: event.toolName } });
          return { block: true, reason };
        }
        const kill = event.toolName === "run_shell" && !shellArmed
          ? { block: true as const, reason: "run_shell 未注入 ShellGate，拒绝执行" } : undefined;
        if (kill !== undefined) {
          blocked(event, kill.reason, { kind: "denied", summary: kill.reason, detail: { ...identity, toolName: event.toolName } });
          return kill;
        }
        // run_shell 已 arm：直接放行（每调用保证在 execute 的审核链，不在此处）。
        if (event.toolName === "run_shell") return undefined;

        // 仅写类工具受 gate 约束；读类（read_file 等）与非路径类调用一律放行。
        if (!GOVERNED_WRITE_TOOLS.has(event.toolName)) return undefined;
        if (path === undefined) return undefined;

        const decision = gate(path);
        if (decision.allowed) return undefined;

        const reason = formatDenialMessage(decision);
        blocked(event, reason, { kind: "denied", summary: reason, detail: { ...identity, toolName: event.toolName, path } });
        // fail-closed：写之前阻断，绝不执行。
        return { block: true, reason };
      });

      // 事件映射：执行开始/结束、消息、结束。
      pi.on("tool_execution_start", (event): void => {
        reviewArgs?.set(event.toolCallId, structuredClone(event.args));
        const metadata = { turnId: toolTurnId(context, event.toolCallId, event.toolName), path: context?.verifierReview ? undefined : extractCallPath(event.args) };
        calls.set(event.toolCallId, metadata);
        const call = { turnId: metadata.turnId, input: displayInput(context?.inputRules?.get(event.toolName), event.args) };
        facts.set(event.toolCallId, call);
        if (context?.verifierReview) return; // The private mailbox reports review calls without raw SDK inputs.
        context?.diagnostics?.record("tool.execution.start", { ...metadata, toolName: event.toolName, toolCallId: event.toolCallId });
        if (context?.projectToolEvent) {
          emit(projectToolEvent(context.projectToolEvent, { origin: "native-start", phase: "start", runtime: "pi", roleId: context.roleId, toolName: event.toolName, toolCallId: event.toolCallId, ...call }));
          return;
        }
        emit({ kind: "tool_call", summary: `模型请求调用 ${event.toolName}${metadata.path !== undefined ? `（目标：${metadata.path}）` : ""}`, detail: { ...metadata, toolName: event.toolName, toolCallId: event.toolCallId, phase: "start" } });
      });

      pi.on("tool_execution_end", (event, sdk): void => {
        const metadata = calls.get(event.toolCallId);
        calls.delete(event.toolCallId);
        const call = facts.get(event.toolCallId);
        facts.delete(event.toolCallId);
        if (context?.verifierReview) {
          const args = reviewArgs?.get(event.toolCallId);
          reviewArgs?.delete(event.toolCallId);
          // Unknown tools and schema failures skip both tool_call and execute.
          // The runtime reports its own rejections once execute has run.
          if (event.isError && !call?.result && !call?.error && (metadata?.turnId || context.verifierReview.rule === 3)) {
            rejected.set(event.toolCallId, VERIFIER_REVIEW_REJECTION_MESSAGE);
            if (!metadata?.turnId) return;
            let code: VerifierReviewRejectionCode = "invalid-arguments";
            if (sdk.signal?.aborted) code = "unconfirmed-delivery";
            else if (!context.allowedToolNames?.has(event.toolName)) code = "unavailable-tool";
            const review = context.verifierReview;
            review.reject(metadata.turnId, event.toolCallId, event.toolName, code, args);
            const feedback = review.rejectionMessage?.(metadata.turnId, event.toolCallId);
            if (feedback) rejected.set(event.toolCallId, feedback);
          }
          return;
        }
        const result = event.result.details !== null && typeof event.result.details === "object" ? event.result.details as Record<string, unknown> : {};
        // F-3-a：成功 submit_report 记账（「本轮已交报告」判据）——截断补发不再催一份已交的报告。
        if (event.toolName === "submit_report" && !event.isError) {
          context?.noteReportSubmitted?.((typeof result.turnId === "string" ? result.turnId : undefined) ?? metadata?.turnId ?? context?.currentTurnId?.());
        }
        const detail = {
          turnId: typeof result.turnId === "string" ? result.turnId : metadata?.turnId,
          toolName: event.toolName, toolCallId: event.toolCallId, phase: "result",
          path: typeof result.path === "string" ? result.path : metadata?.path,
          ok: !event.isError, status: event.isError ? "failed" : "completed", durationMs: event.durationMs,
          ...(event.isError ? { errorCode: result.errorCode === "ABORTED" ? "ABORTED" : "TOOL_FAILED" } : {}),
        };
        context?.diagnostics?.record("tool.execution.result", detail);
        if (context?.projectToolEvent) {
          const content = Array.isArray(event.result.content) ? event.result.content.map((block: unknown) => { const item = block !== null && typeof block === "object" ? block as Record<string, unknown> : {}; return item.type === "text" && typeof item.text === "string" ? { type: "text" as const, text: item.text } : { type: "unsupported" as const }; }) : [{ type: "unsupported" as const }];
          emit(projectToolEvent(context.projectToolEvent, { origin: "native-result", phase: "result", runtime: "pi", roleId: context.roleId, toolName: event.toolName, toolCallId: event.toolCallId, turnId: call?.turnId ?? (typeof result.turnId === "string" ? result.turnId : undefined), input: call?.input, result: call?.result, error: call?.error ?? (result.errorCode === "ABORTED" || result.errorCode === "TOOL_FAILED" ? { code: result.errorCode } : undefined), durationMs: event.durationMs, native: { isError: event.isError, content } }));
          return;
        }
        emit({
          kind: event.isError ? "denied" : "accepted",
          summary: `${event.toolName} 执行${event.isError ? "失败" : "完成"}`,
          detail,
        });
      });

      // G-5 呈现面：思考事实捕获（**不改既有 text 提取行为**——text 行在下方原样保留）。
      // durationMs 取**真实 part 事件**起止（thinking_start/thinking_end，A6 探针实测可达；无信号不携带）。
      const thinkingStartedAt = new Map<number, number>();
      let thinkingMsTotal = 0;
      let thinkingMeasured = false; // 有真实起止信号（即便测得 0ms——瞬时回环也是真事实，不得当「无信号」丢）
      pi.on("message_start", (): void => { thinkingStartedAt.clear(); thinkingMsTotal = 0; thinkingMeasured = false; });
      pi.on("message_update", (event): void => {
        const part = event.assistantMessageEvent as { type?: unknown; contentIndex?: unknown } | undefined;
        if (part === undefined) return;
        if (part.type === "thinking_start" && typeof part.contentIndex === "number") thinkingStartedAt.set(part.contentIndex, Date.now());
        else if (part.type === "thinking_end" && typeof part.contentIndex === "number") {
          const started = thinkingStartedAt.get(part.contentIndex);
          if (started !== undefined) { thinkingMsTotal += Date.now() - started; thinkingMeasured = true; thinkingStartedAt.delete(part.contentIndex); }
        }
      });
      if (context?.verifierReview) pi.on("turn_end", () => { rejected.clear(); reviewArgs?.clear(); });
      pi.on("message_end", (event) => {
        const message = event.message;
        if (piAttempt.getStore() && message.role === "assistant" && ["error", "aborted"].includes(message.stopReason)) {
          // Do not project partial error text/reasoning or append raw error payloads to Pi history.
          if (message.content.length) piAttempt.getStore()!.output = true;
          return { message: { ...message, content: [], errorMessage: "Pi request failed" } };
        }
        if (message.role === "toolResult" && rejected.has(message.toolCallId)) {
          // Pi validation errors can contain the complete rejected arguments.
          return { message: { ...message, content: [{ type: "text", text: rejected.get(message.toolCallId)! }] } };
        }
        // 思考事实（契约定形：`{version:1, source:"reasoning", reasoning:{text,status,durationMs?}}`；
        // Service 在投影单点脱敏＋预算并**强制覆盖 summary**——此处 summary 只是无投影路径的如实标签）。
        const reasoning = extractReasoningFacts(event.message);
        if (reasoning !== undefined) {
          emit({
            kind: "message",
            summary: REASONING_SUMMARY,
            detail: {
              version: 1,
              source: "reasoning",
              reasoning: { text: reasoning.text, status: reasoning.status, ...(thinkingMeasured ? { durationMs: thinkingMsTotal } : {}) },
            },
          });
          thinkingMsTotal = 0;
          thinkingMeasured = false;
        }
        const text = extractMessageText(event.message);
        if (text !== undefined && text.length > 0) {
          emit({ kind: "message", summary: text });
        }
      });

      // 上下文压缩：pi 会在每轮后按阈值自动触发。原样外推，否则压缩对用户完全不可见
      // （会话看似"忘记"了前文，界面上却没有任何解释）。
      // 说明：契约 §4 的 SessionEvent.kind 是冻结集合，故这里映射为 message，不新增 kind。
      pi.on("session_before_compact", (event): void => {
        emit({
          kind: "message",
          summary: `上下文压缩开始（触发：${event.reason}）…`,
          detail: { reason: event.reason, willRetry: event.willRetry },
        });
      });

      pi.on("session_compact", (event): void => {
        const before = event.compactionEntry?.tokensBefore;
        emit({
          kind: "message",
          summary:
            `上下文压缩完成（触发：${event.reason}）` +
            (typeof before === "number" ? `：压缩前约 ${before} tokens` : ""),
          detail: { reason: event.reason, willRetry: event.willRetry, tokensBefore: before },
        });
      });

      pi.on("session_compact_failed", (event): void => {
        const why = event.aborted ? "已被中止" : event.errorMessage ?? "未知原因";
        emit({
          kind: event.aborted ? "message" : "denied",
          summary: `上下文压缩失败（触发：${event.reason}）：${why}`,
          detail: { reason: event.reason, aborted: event.aborted, errorMessage: event.errorMessage },
        });
      });

      // ———————— 服务端工具族（web_search/web_fetch）扩展 handler（**仅启用时注册**） ————————
      //
      // 依据与白名单纪律见 server-tools.ts 头部；此处只做「观测命令 → 行/诊断」的接线：
      // - 行经既有 projectToolEvent（与客户端工具行同一形状/净化/预算/回放路径，桌面 v1 零改动）
      //   或无 projector 时的 legacy emit（沿本文件既有两条路径先例）；
      // - 诊断字段全部落在共享白名单内（toolName/count/turnId/state/errorCode/reasonCode/ok），
      //   **查询串与结果正文不进诊断**（客户批准口径 ③：usage 只进计数类）。
      const serverTools = context?.serverTools;
      if (serverTools !== undefined && serverTools.declarations.length > 0) {
        const observer = createServerToolObserver();
        // 降级判定状态（每请求重置；suppressed 为**会话级**——一旦疑似拒声明，后续请求不再附带）。
        let requestHadDeclarations = false;
        let suppressed = false;
        const recordObservation = (observation: ServerToolObservation): void => {
          const turnId = context?.currentTurnId?.();
          if (observation.kind === "call-start") {
            context?.diagnostics?.record("server_tool.call", { turnId, toolName: observation.toolName, toolCallId: observation.toolCallId, count: 1 });
            if (context?.projectToolEvent) {
              emit(projectToolEvent(context.projectToolEvent, { origin: "native-start", phase: "start", runtime: "pi", roleId: context.roleId, turnId, toolName: observation.toolName, toolCallId: observation.toolCallId, input: { rule: "none", args: {} } }));
            } else {
              emit({ kind: "tool_call", summary: `模型请求调用 ${observation.toolName}（服务端工具）`, detail: { turnId, toolName: observation.toolName, toolCallId: observation.toolCallId, phase: "start" } });
            }
            return;
          }
          if (observation.kind === "call-result" || observation.kind === "call-denied") {
            const ok = observation.kind === "call-result";
            if (!ok) context?.diagnostics?.record("server_tool.degraded", { turnId, toolName: observation.toolName, toolCallId: observation.toolCallId, ok: false, errorCode: observation.errorCode });
            if (context?.projectToolEvent) {
              emit(projectToolEvent(context.projectToolEvent, { origin: "native-result", phase: "result", runtime: "pi", roleId: context.roleId, turnId, toolName: observation.toolName, toolCallId: observation.toolCallId, result: { ok, message: observation.message } }));
            } else {
              emit({ kind: ok ? "accepted" : "denied", summary: observation.message, detail: { turnId, toolName: observation.toolName, toolCallId: observation.toolCallId, phase: "result", ok } });
            }
            return;
          }
          if (observation.kind === "usage") {
            context?.diagnostics?.record("server_tool.usage", { turnId, toolName: observation.toolName, count: observation.count, state: observation.state });
            return;
          }
          if (observation.kind === "paused") {
            context?.diagnostics?.record("server_tool.paused", { turnId, reasonCode: "pause_turn" });
            emit({ kind: "message", summary: SERVER_TOOL_PAUSED_SUMMARY, detail: { source: "server-tools" } });
            return;
          }
          // unknown-stop-reason：轮次失败由 pi-ai 既有 throw 路径如实呈现（此处不改）；仅补一条诊断归属。
          context?.diagnostics?.record("server_tool.unknown_stop_reason", { turnId, reasonCode: observation.reason.slice(0, 64) });
        };

        pi.on("before_provider_request", (event): unknown => {
          // 每请求重置配对状态（降级判据 = 本请求含声明 ∧ 该请求以 error 收场 ∧ 错误前缀给出拒绝状态）。
          requestHadDeclarations = false;
          if (suppressed || piAttempt.getStore()) return undefined;
          const result = appendServerToolDeclarations(event.payload, serverTools.declarations);
          requestHadDeclarations = result.present;
          return result.changed ? result.payload : undefined;
        });

        pi.on("provider_stream_event", (event): void => {
          // 仅本适配器所用协议路径（其余 api 的原始事件形状不同，O(1) 早退；早退纪律见提案 §2.7）。
          if (event.api !== "anthropic-messages") return;
          for (const observation of observer.observe(event.data)) recordObservation(observation);
        });

        pi.on("message_end", (event): void => {
          // —— V1 路径 C（客户批准口径 ④：如实失败、不毁轮次；不自动剥离重试）——
          // 判据：本请求含声明 ∧ 该请求以 stopReason=error 收场 ∧ 错误消息前缀给出**确定性拒绝**状态
          // （>= 400；排除 408/429 两类与声明无关的瞬时态——见 requestRejectionStatus 文档）。
          // 状态来源（实现轮核实修正提案 §4.2 的探测通道）：扩展事件 `after_provider_response` 只在 2xx 后
          // 回调——非 2xx 时 Anthropic SDK 直接 throw（client.js:583-614），该事件**看不到 4xx/5xx**；
          // 故状态改从错误消息前缀取（只在内存用于判定，**不落诊断**——沿「只存错误类别」纪律）。
          // 轮次失败语义不变（既有 lifecycle 照常收尾）；我们只**停用后续请求的声明** + 如实行 + 诊断。
          if (suppressed || !requestHadDeclarations) return;
          const message = event.message as unknown;
          const record = message !== null && typeof message === "object" ? (message as Record<string, unknown>) : undefined;
          if (record === undefined || record["stopReason"] !== "error") return;
          const errorMessage = typeof record["errorMessage"] === "string" ? record["errorMessage"] : "";
          const status = requestRejectionStatus(errorMessage);
          if (status === undefined) return;
          suppressed = true;
          context?.diagnostics?.record("server_tool.degraded", { turnId: context?.currentTurnId?.(), errorCode: `GATEWAY_REJECTED_HTTP_${String(status)}`, state: "suppressed" });
          emit({ kind: "message", summary: renderServerToolDegradedSummary(status), detail: { source: "server-tools" } });
        });
      }
    },
  };
}

// —————————————————————— G-5：推理强度（请求面）与思考事实（呈现面） ——————————————————————
//
// 来源：客户 2026-10-16 批准 G-5。契约面＝`src/model/runtime.ts` 的 `ReasoningEffortV1`／
// `RuntimeProviderOptions.reasoningEffort`／`RuntimeReasoningFactsV1`／`RuntimeReasoningEventDetailV1`
// （形状一律以契约为准，Service 做投影单点）。P0 探针定格（`docs/fix/2026-10-16_probe_reasoning-wire.md`）：
// · D1：未设按模型设置/全局设置/Pi 1.1.0 默认重置，恢复旧会话不沿用旧档位；显式档直映射。
//   xhigh ⇒ `setThinkingLevel("xhigh")`（预算钳到 high=16384，档位语义保留——探针实测）；
//   off 前置修复＝`buildExplicitRuntime` 把 `thinkingLevelMap.off` 收窄为 undefined（否则钳到 minimal＝假关闭）；
// · R1（**实锤可达**）：预算抬升 × contextWindow 钳到极小 ⇒ wire 出现 `budget_tokens=1024 ≥ max_tokens`（≤1024）
//   或 `budget_tokens < 1024` 两种**非法组合**（API 规则：1024 ≤ budget < max_tokens）⇒ 请求前修复（见下）。
// · D1：明确 thinking 参数拒绝在 HTTP 请求层兼容，绝不重新提交整条用户 prompt。

/** 思考事实行的回退 summary（Service 投影单点以定格文案覆盖；此处只作无投影路径的如实标签）。 */
export const REASONING_SUMMARY = "已思考";

/** 当前固定 SDK 的新会话默认；升级由真实无历史 SDK 对照测试检测，不导入私有常量。 */
export const PI_1_1_0_DEFAULT_THINKING_LEVEL = "medium";
export const REASONING_COMPATIBILITY_ATTEMPT = "接口拒绝了本次思考参数，正在按兼容方式继续；已保存设置不变。";
export const REASONING_COMPATIBILITY_SUCCESS = "本会话已使用兼容请求得到正常结果，后续沿用接口默认方式；已保存设置不变。";

/**
 * 从助手消息抽取思考事实（纯函数；导出供单测）。规则（契约逐字）：
 * · 无 thinking 块 ⇒ undefined；`redacted:true` 块＝平台省略正文 ⇒ `{text:"", status:"omitted"}`（正文义务为空串）；
 * · 有可读块 ⇒ `{text: 各块拼接（"\n\n"）, status:"complete"}`（正文可为空串——仅签名/零长正文亦为 complete）。
 * **不改动**既有 `extractMessageText` 的 text 提取行为（本函数独立）。
 */
export function extractReasoningFacts(message: unknown): { text: string; status: "complete" | "omitted" } | undefined {
  if (message === null || typeof message !== "object") return undefined;
  const record = message as Record<string, unknown>;
  if (record["role"] !== "assistant") return undefined;
  const content = record["content"];
  if (!Array.isArray(content)) return undefined;
  const blocks: { text: string; redacted: boolean }[] = [];
  for (const block of content) {
    if (block === null || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (b["type"] !== "thinking") continue;
    blocks.push({ text: typeof b["thinking"] === "string" ? b["thinking"] : "", redacted: b["redacted"] === true });
  }
  if (blocks.length === 0) return undefined;
  const visible = blocks.filter((b) => !b.redacted);
  if (visible.length === 0) return { text: "", status: "omitted" };
  return { text: visible.map((b) => b.text).join("\n\n"), status: "complete" };
}

interface PiVerifierReply {
  tool: string;
  toolCallId: string;
  args?: Record<string, unknown>;
  text: string;
  signal?: AbortSignal;
  replyId: string;
  confirm: NonNullable<GovernedTool["confirmVerifierDelivery"]>;
}

async function verifierPromptSent(request: Request): Promise<string | undefined> {
  const { messages } = await request.clone().json() as { messages?: { role?: string; content?: unknown }[] };
  if (!Array.isArray(messages)) return;
  const user = messages.at(-1);
  if (user?.role !== "user") return;
  const content = user.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content) && content.length === 1 && content[0]?.type === "text"
    && typeof content[0].text === "string") return content[0].text;
}

// Check the final serialized Anthropic request. History can repeat IDs, so only
// the current assistant/user pair can acknowledge a freshly executed tool.
async function verifierResultsSent(request: Request, replies: PiVerifierReply[], conflict?: (id: string) => void): Promise<PiVerifierReply[]> {
  type Block = { type?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean; content?: unknown };
  type Message = { role?: string; content?: Block[] };
  const { messages } = await request.clone().json() as { messages?: Message[] };
  if (!Array.isArray(messages)) return [];
  const assistant = messages.at(-2), user = messages.at(-1);
  if (assistant?.role !== "assistant" || user?.role !== "user") return [];
  const calls = assistant.content, results = user.content;
  if (!Array.isArray(calls) || !Array.isArray(results)) return [];
  return replies.filter(({ tool, toolCallId, text, args }) => {
    const uses = calls.filter(block => block.type === "tool_use" && block.id === toolCallId);
    const echoes = results.filter(block => block.type === "tool_result" && block.tool_use_id === toolCallId);
    // No echo (including empty SDK content) leaves the lookup unconfirmed.
    // A different ID, tool, input or nonempty result is positive evidence of conflict.
    if (conflict && (uses.length > 1 || echoes.length > 1
      || (!uses.length && calls.some(block => block.type === "tool_use"))
      || (uses.length && (uses[0].name !== tool || !isDeepStrictEqual(uses[0].input, args)))
      || results.some(block => block.type === "tool_result"
        && !calls.some(call => call.type === "tool_use" && call.id === block.tool_use_id)))) {
      conflict(toolCallId);
      return false;
    }
    if (uses.length !== 1 || uses[0].name !== tool || echoes.length !== 1) return false;
    const { content, is_error } = echoes[0];
    const echoed = Array.isArray(content) && content.length === 1 && content[0]?.type === "text" ? content[0].text : content;
    if (is_error === false && echoed === text) return true;
    if (is_error === true || (echoed != null && echoed !== "" && !(Array.isArray(echoed) && !echoed.length)))
      conflict?.(toolCallId);
    return false;
  });
}

/** 请求内状态不持久化；只有正常助手结果才确认当前活会话的兼容策略。 */
interface PiReasoningCompatibility {
  confirmedProfile?: string;
  verifierReplies?: PiVerifierReply[];
  verifierSources?: PiVerifierSources;
  review?: VerifierReviewTransport;
  currentTurnId?: () => string | undefined;
  confirmedTurn?: string;
  request?: {
    profile: string; compatible: boolean; signal?: AbortSignal; sent?: PiVerifierReply[];
    turnId?: string; prompt?: string; expectedReplies?: number;
  };
  notice?: (summary: string, state: string) => void;
  canConfirm?: () => boolean;
  failDelivery?: () => void;
}

/** 只识别实际 thinking 字段的明确拒绝；普通故障和模型错误不推断为能力不足。 */
export function isThinkingParameterRejection(status: number, value: unknown): boolean {
  if (status !== 400 && status !== 422) return false;
  if (value === null || typeof value !== "object") return false;
  const envelope = value as Record<string, unknown>;
  const error = envelope["error"] !== null && typeof envelope["error"] === "object"
    ? envelope["error"] as Record<string, unknown> : envelope;
  const param = error["param"];
  const code = error["code"] ?? error["type"];
  const message = typeof error["message"] === "string" ? error["message"] : "";
  if (/unknown.?model|model.?not.?found|model does not exist/i.test(String(code) + " " + message)) return false;
  if (param !== undefined && param !== null && (typeof param !== "string" || !/^thinking(?:\.[a-z_]+)?$/.test(param))) return false;
  const explicitCode = typeof code === "string" && ["unsupported_parameter", "unsupported_value", "unsupported_enum_value", "unknown_parameter", "unrecognized_parameter"].includes(code);
  if (typeof param === "string" && explicitCode) return true;
  // 已验证的 API 错误格式，锚定拒绝对象；不因正文仅提及 thinking/effort 就触发。
  return /^thinking(?:\.[a-z_]+)?(?::| is)\s+(?:not supported|unsupported)(?:[ .:]|$)/i.test(message)
    || /^(?:unsupported|unknown|unrecognized) (?:parameter|field):?\s+['"]?thinking(?:\.[a-z_]+)?['"]?(?:[ .:]|$)/i.test(message);
}

/** 有界读取错误副本，不消费 SDK 的原响应，不输出原始错误或请求。 */
async function readReasoningError(response: Response): Promise<unknown> {
  const reader = response.clone().body?.getReader();
  if (!reader) return undefined;
  let text = "";
  let bytes = 0;
  const decoder = new TextDecoder();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 32768) return undefined;
      text += decoder.decode(part.value, { stream: true });
    }
    const body = text + decoder.decode();
    try { return JSON.parse(body); }
    catch { return { message: body }; } // 非 JSON 仍只接受下游锚定的明确拒绝格式。
  } catch { return undefined; }
  finally { void reader.cancel().catch(() => {}); }
}

/** SDK 公开请求接缝：同一次 provider 调用中的传输重试始终沿用已切换的请求。 */
function withReasoningCompatibility(api: ProviderStreams, state: PiReasoningCompatibility): ProviderStreams {
  const wrap = (method: "stream" | "streamSimple"): ProviderStreams["streamSimple"] => (model, context, options = {}) => {
    const profile = JSON.stringify([model.provider, model.id, model.baseUrl]);
    if (state.confirmedProfile !== undefined && state.confirmedProfile !== profile) state.confirmedProfile = undefined;
    const requestState: NonNullable<PiReasoningCompatibility["request"]> = {
      profile, compatible: state.confirmedProfile === profile, signal: options.signal,
    };
    const replies = state.verifierReplies?.splice(0);
    if (state.review) {
      requestState.turnId = state.currentTurnId?.();
      requestState.expectedReplies = replies?.length;
    }
    state.request = requestState;
    const attempt = piAttempt.getStore();
    const fetcher = options.fetch ?? globalThis.fetch;
    const nativeFetch = attempt ? (request: Request) => observePiRequest(attempt, fetcher, request) : fetcher;
    const send = async (request: Request): Promise<Response> => {
      const first = state.review && requestState.turnId !== state.confirmedTurn;
      if (!first && !replies?.length) return nativeFetch(request);
      requestState.sent = undefined;
      requestState.prompt = undefined;
      const prompt = first ? await verifierPromptSent(request) : undefined;
      const turnId = requestState.turnId;
      const conflict = state.review?.ackRule === 1 && turnId
        ? (id: string) => state.review?.conflict?.(turnId, id) : undefined;
      const matches = replies?.length ? await verifierResultsSent(request, replies, conflict) : [];
      const response = await nativeFetch(request);
      if (response.ok && !request.signal.aborted) {
        requestState.sent = matches;
        requestState.prompt = prompt;
      }
      return response;
    };
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const original = new Request(input, init);
      // 原 Request 留给本次请求的兼容副本；正文只在需要删参数时解析。
      const withoutThinking = async (): Promise<Request> => {
        const body = await original.clone().json() as Record<string, unknown>;
        delete body["thinking"];
        const headers = new Headers(original.headers);
        headers.delete("content-length"); // 正文变化后交 fetch 重算，其他认证/请求头原样。
        return new Request(original, { headers, body: JSON.stringify(body) });
      };
      const sent = requestState.compatible ? await withoutThinking() : original.clone();
      const response = await send(sent);
      if (requestState.compatible || original.signal.aborted || (response.status !== 400 && response.status !== 422)) return response;
      const body = await original.clone().json() as Record<string, unknown>;
      if (body["thinking"] === undefined || !isThinkingParameterRejection(response.status, await readReasoningError(response))) return response;
      if (original.signal.aborted) return response;
      requestState.compatible = true; // 本 provider 调用只切换一次；失败也不恢复本次已拒字段。
      state.notice?.(REASONING_COMPATIBILITY_ATTEMPT, "compatibility-attempt");
      if (attempt) {
        await response.body?.cancel();
        attempt.interaction = true; // compatibility was already tried within this SDK request
      } else void response.body?.cancel().catch(() => {});
      return send(await withoutThinking());
    };
    return api[method](model, context, { ...options, fetch, ...(attempt && { maxRetries: 0 }) });
  };
  return { ...api, stream: wrap("stream"), streamSimple: wrap("streamSimple") };
}

/** 默认和显式档位共用预算保护；兼容确认与消息均在真实 SDK 事件内完成。 */
export function buildReasoningExtension(opts: {
  state: PiReasoningCompatibility;
  diagnostics?: DiagnosticLog;
  currentTurnId?: () => string | undefined;
}): { name: string; factory: (pi: ExtensionAPI) => void } {
  return {
    name: "ans-reasoning",
    factory: (pi: ExtensionAPI): void => {
      pi.on("before_provider_request", (event): unknown => {
        const payload = event.payload as Record<string, unknown> | undefined;
        if (payload === null || typeof payload !== "object") return undefined;
        let changed = false;
        // Pi's non-strict Anthropic serializer drops top-level schema constraints.
        // Restore the closed input shape without enabling provider strict mode.
        if (opts.state.review?.rule === 3 && Array.isArray(payload.tools)) {
          for (const tool of payload.tools) {
            if (tool?.input_schema && VERIFIER_REVIEW_TOOL_NAMES.includes(tool.name)) {
              tool.input_schema.additionalProperties = false;
              changed = true;
            }
          }
        }
        if (opts.state.confirmedProfile !== undefined && opts.state.confirmedProfile === opts.state.request?.profile && "thinking" in payload) {
          delete payload["thinking"];
          changed = true;
        }
        const thinking = payload["thinking"] as Record<string, unknown> | undefined;
        if (thinking !== undefined && thinking["type"] === "enabled" && typeof payload["max_tokens"] === "number") {
          const maxTokens = payload["max_tokens"];
          const budget = thinking["budget_tokens"];
          const legal = typeof budget === "number" && Number.isFinite(budget) && budget >= 1024 && budget < maxTokens;
          if (!legal) {
            if (maxTokens > 1024) {
              thinking["budget_tokens"] = Math.min(Math.max(typeof budget === "number" && Number.isFinite(budget) ? budget : 1024, 1024), maxTokens - 1);
              opts.diagnostics?.record("reasoning.repaired", { turnId: opts.currentTurnId?.(), state: "budget-clamped" });
              opts.state.notice?.(`本次请求的可用输出空间不足，思考预算已调整为 ${String(thinking["budget_tokens"])} tokens；已保存等级不变。`, "budget-clamped");
            } else {
              payload["thinking"] = { type: "disabled" };
              opts.diagnostics?.record("reasoning.repaired", { turnId: opts.currentTurnId?.(), state: "thinking-disabled" });
              opts.state.notice?.("本次请求的可用输出空间不足，无法容纳合法思考预算，已仅对此请求关闭思考参数；已保存等级不变。", "thinking-disabled");
            }
            changed = true;
          }
        }
        return changed ? payload : undefined;
      });
      pi.on("message_end", (event, context): void => {
        if (piAttempt.getStore()?.closed) return;
        const message = event.message as { role?: string; stopReason?: string };
        if (message.role !== "assistant") return;
        const request = opts.state.request;
        opts.state.request = undefined;
        if (!request || request.signal?.aborted || opts.state.canConfirm?.() === false || !["stop", "length", "toolUse"].includes(message.stopReason ?? "")) return;
        // A successful handler or HTTP status alone is insufficient. The SDK
        // rejects incomplete SSE streams before reporting a normal message_end.
        const review = opts.state.review;
        const stopDelivery = () => {
          // SDK abort is cleanup for an unverified message, not a user cancellation.
          opts.state.failDelivery?.();
          context.abort();
        };
        if (review) {
          const turnId = request.turnId;
          if (!turnId || turnId !== opts.currentTurnId?.()) return context.abort();
          if (request.expectedReplies !== (request.sent?.length ?? 0)) return stopDelivery();
          if (turnId !== opts.state.confirmedTurn) {
            if (!request.prompt || !review.confirmPrompt(turnId, request.prompt)) return stopDelivery();
            opts.state.confirmedTurn = turnId;
          }
        }
        for (const reply of request.sent ?? []) {
          if (reply.signal?.aborted) {
            if (review) return context.abort();
            continue;
          }
          if (!reply.confirm(reply.replyId, reply.toolCallId, reply.text) && review) {
            if (request.turnId) review.conflict?.(request.turnId, reply.toolCallId);
            return stopDelivery();
          }
        }
        const sources = opts.state.verifierSources;
        if (sources && request.turnId && event.message.role === "assistant") {
          for (const block of event.message.content) {
            if (block.type !== "toolCall") continue;
            const prior = sources.get(block.id);
            if (prior === undefined) sources.set(block.id, { tool: block.name, turnId: request.turnId });
            else if (prior?.turnId !== request.turnId || prior.tool !== block.name) {
              sources.set(block.id, null);
              if (prior?.turnId === request.turnId) review?.conflict?.(request.turnId, block.id);
            }
          }
        }
        if (!request.compatible) return;
        if (opts.state.confirmedProfile === request.profile) return;
        opts.state.confirmedProfile = request.profile;
        opts.state.notice?.(REASONING_COMPATIBILITY_SUCCESS, "compatibility-confirmed");
      });
    },
  };
}

/** 从 AgentMessage 中防御性地抽取助手文本。 */
function extractMessageText(message: unknown): string | undefined {
  if (message === null || typeof message !== "object") return undefined;
  const record = message as Record<string, unknown>;
  if (record["role"] !== "assistant") return undefined;
  const content = record["content"];
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const block of content) {
    if (block !== null && typeof block === "object") {
      const b = block as Record<string, unknown>;
      if (b["type"] === "text" && typeof b["text"] === "string") parts.push(b["text"]);
    }
  }
  return parts.join("");
}

// —————————————————————— F-3-a：截断收尾补发（kanban-live F-3 修复，客户已批准） ——————————————————————
//
// 背景（真机已证）：输出预算被钳到 1 token 的轮次以 stopReason=length 收场，模型来不及发出
// submit_report；SDK 自带的「压缩并重试」在刚压完的场景会静默放弃。故适配器在**同一轮次内**、
// **恰好一次**地补发一条简短收尾提示，让模型在正常预算的下一轮里补交报告或直接继续。
// 语义纪律：绝不把截断当成功（outcome 不变）；绝不由系统合成报告（只认模型自己的 submit_report）；
// 补发为 best-effort（失败只如实外推 + 有界清理，不改变本轮既有结果）。

/** 显式关闭收尾补发的环境变量（`"0"/"false"/"no"/"off"` 显式关闭；缺省**开启**、可即时关）。 */
export const LENGTH_FOLLOWUP_ENV = "ANS_PI_LENGTH_FOLLOWUP";
/** 补发段独立时限的环境变量（毫秒；缺省 = 该会话的 promptMs）。 */
export const LENGTH_FOLLOWUP_TIMEOUT_ENV = "ANS_PI_LENGTH_FOLLOWUP_TIMEOUT_MS";
/** 触发补发时的事件行文案（先发本行、再补发）。 */
export const LENGTH_FOLLOWUP_NOTICE_SUMMARY = "已自动补发一轮收尾提示（因上一轮输出被截断；限一次）。";
/** 补发给模型的收尾提示文案（条件句写就：chat 轮最坏成本 = 一次短往返）。 */
export const LENGTH_FOLLOWUP_TEXT = "【系统】上一轮回复因达到输出上限被截断，可能未完整收尾。若本轮任务已完成或你已确认无法完成，请立即调用 submit_report 交回简短报告（一句话结论＋关键证据）；若任务尚未完成，请直接继续（不要重复已完成的工作）。";

/** 环境开关是否显式关闭收尾补发（缺省开启；仅显式关闭值才关，大小写/空白不敏感）。 */
export function isLengthFollowupDisabled(env: Record<string, string | undefined>): boolean {
  const raw = env[LENGTH_FOLLOWUP_ENV];
  if (raw === undefined) return false;
  const value = raw.trim().toLowerCase();
  return value === "0" || value === "false" || value === "no" || value === "off";
}

/**
 * F-3-a 收尾补发配置（内部接缝；**缺省不传 ⇒ 行为与旧版逐字一致**——直接调用方/旧测试无感）。
 * `enabled` 的合成在 `bindRole`：env 开关（缺省开）∧ 注入工具集含 `submit_report`。
 */
export interface LengthFollowupOptions {
  enabled: boolean;
  /** 补发给模型的收尾提示文案（生产传 `LENGTH_FOLLOWUP_TEXT`）。 */
  text: string;
  /** 补发段独立硬超时；缺省 = 该会话 `promptMs`。 */
  timeoutMs?: number;
  /** 本轮是否已有成功 `submit_report`（同轮去重判据，由接线方按 turnId 记账）。 */
  wasReportSubmitted: () => boolean;
}

// —————————————————————— 角色会话的 prompt 包装（设计 K-2 图片透传 / G-1 可暂停时限） ——————————————————————

/** 包装所需的底层会话面（结构上兼容 AgentSession；导出工厂便于**接线测试用桩件替换**）。 */
export interface PromptCapableSession {
  prompt(text: string, options?: { images: PromptImage[] }): Promise<void>;
  abort(): Promise<void>;
  /** 收口整个底层会话（`makeRoleSession` 的 dispose 用；AgentSession 本就提供）。 */
  dispose(): void;
  readonly isStreaming?: boolean;
  readonly isCompacting?: boolean;
  readonly pendingMessageCount?: number;
  subscribe?(listener: (event: { type: string; toolCallId?: string; toolName?: string }) => void): () => void;
}

/** Public transport events only: close() returning is deliberately not an exit observation. */
export function observePiMcpTransport(transport: {
  readonly pid?: number;
  start(): Promise<void>;
  close(): Promise<void>;
  onClose(listener: () => void): () => void;
}, id: string): { inspect(): RuntimeOwnedProcessFact; close(): Promise<void> } {
  let pid: number | undefined;
  let state: RuntimeOwnedProcessFact["state"] = "unknown";
  const start = transport.start.bind(transport);
  transport.start = async () => {
    try { await start(); pid ??= transport.pid; if (state !== "exited") state = "running"; }
    catch (error) { pid ??= transport.pid; throw error; }
  };
  transport.onClose(() => { pid ??= transport.pid; state = pid === undefined ? "unknown" : "exited"; });
  return {
    inspect: () => ({ id, kind: "mcp", state, ...(pid !== undefined ? { pid } : {}), treeStatus: "unknown" }),
    close: () => transport.close(),
  };
}

/**
 * 构造 `RoleSession.prompt`（**导出供接线测试**——桩件即可断言透传，无需真实模型、不发请求）：
 * - **无 `opts` 时逐字保留旧行为**（纯文本：向 SDK 传 `prompt(text)`、**不传 options**）；
 * - 带图（K-2）：`session.prompt(text, { images })` **原样透传**——**不按 `Model.input` 门控**（模型是否
 *   多模态不由本层猜）；SDK 发送时自行转 wire（`source{type:base64,media_type,data}`）；事件流可见
 *   「附 N 张图片」；
 * - 每轮硬超时**可暂停**（G-1）：客户输入挂起期间计时停走，作答后续算剩余时间；
 * - 失败如实外推（两条路径都不吞）：异常 → 事件流「pi 适配器中止：…」+ `abort()` 底层 + 向上抛出；
 *   SDK `stopReason:"error"` 通过公开订阅跟踪，最终失败即使正文为空也发 denied/failed 终态；
 *   中间重试错误不覆盖最终成功；生产清理900ms，旧直接 helper 缺省5秒，失败隔离会话。
 */
export function makeRolePrompt(deps: {
  session: PromptCapableSession;
  /** **到点检查**时限（历史名 `promptMs`）：只用于截断收尾补发段，**不**用于主 prompt 的 abort。 */
  promptMs: number;
  /**
   * **整轮最后兜底**（毫秒；缺省 `DEFAULT_TURN_LAST_RESORT_MS`＝1 小时）：主 prompt 与 G-5 重发
   * 的唯一硬上限。确认卡挂起期间暂停（沿 `InteractionGate`）。测试注入小值。
   */
  turnLastResortMs?: number;
  gate: InteractionGate;
  emit: (event: SessionEvent) => void;
  log: StageLogger;
  lifecycle?: TurnLifecycle;
  diagnostics?: DiagnosticLog;
  abortTimeoutMs?: number;
  requestAbort?: () => Promise<void>;
  finishOnReturn?: boolean;
  requireSdkSettled?: boolean;
  /** Core owns the input echo on injected production sessions. Direct helpers retain compatibility. */
  emitPromptInput?: boolean;
  /** F-3-a：截断收尾补发配置；**缺省不传 ⇒ 行为与旧版逐字一致**（见 LengthFollowupOptions）。 */
  lengthFollowup?: LengthFollowupOptions;
  /** 在 lifecycle.begin 之后发配置事实，不在构造阶段发易丢失的消息。 */
  onPromptStart?: () => void;
}): (text: string, opts?: PromptOptions) => Promise<void> {
  const { session, promptMs, gate, emit, log } = deps;
  const turnLastResortMs = deps.turnLastResortMs ?? DEFAULT_TURN_LAST_RESORT_MS;
  const lifecycle = deps.lifecycle ?? createTurnLifecycle(emit, deps.diagnostics);
  let running = false;
  return async function prompt(text: string, opts?: PromptOptions): Promise<void> {
    if (running) throw new Error("Agent is already processing a prompt. 等待当前轮结束后再发送。");
    lifecycle.begin();
    running = true;
    const attempt = piAttempt.getStore();
    const images = opts?.images !== undefined && opts.images.length > 0 ? opts.images : undefined;
    if (deps.emitPromptInput !== false) emit({
      kind: "message",
      summary: images !== undefined ? `用户指令：${text}（附 ${images.length} 张图片）` : `用户指令：${text}`,
      detail: { turnId: lifecycle.currentTurnId(), source: "prompt-input", text, ...(images ? { imageCount: images.length } : {}) },
    });
    log.stage("prompt 发出");
    try {
      deps.onPromptStart?.();
      // promptMs 仅用于看护检查。新版验收由桌面按组进展计时，其他会话保留整轮兜底。
      const startCall = (): Promise<void> => (images !== undefined ? session.prompt(text, { images }) : session.prompt(text));
      await withPausableTimeout(startCall(), turnLastResortMs, "本轮最后兜底", gate);

      // F-3-a（截断收尾补发）：仅在首个 prompt **正常返回后**考虑——「开关开启 ∧ 末条消息截断 ∧
      // 本轮无成功 submit_report ∧ 生命周期未被强制锁定（abort/超时）」时，用**独立的**
      // withPausableTimeout 段补发**恰一次**收尾提示。限一次是**结构性保证**：本分支每次 prompt()
      // 调用只经过一次；补发直调底层 session.prompt，不递归本包装、不新增 settled/handback 发射点。
      // **时限口径（PM 评审 2026-10-17）**：补发段仍用**到点检查时限**（`promptMs` /
      // `ANS_PI_PROMPT_TIMEOUT_MS`，或 `LengthFollowupOptions.timeoutMs` 显式值），不继承 1 小时兜底——
      // 主轮已完成，不能让补发把它拖住；外层最后兜底仍是总上限。
      // 补发为 best-effort：失败只如实外推 + 有界清理，绝不把已完成的轮次改判（诚实降级由编排照旧处理）。
      const followup = deps.lengthFollowup;
      if (followup !== undefined && followup.enabled && lifecycle.wasTruncated() && !followup.wasReportSubmitted()) {
        emit({ kind: "message", summary: LENGTH_FOLLOWUP_NOTICE_SUMMARY, detail: { turnId: lifecycle.currentTurnId(), source: "length-followup" } });
        try {
          await withPausableTimeout(session.prompt(followup.text), followup.timeoutMs ?? promptMs, "prompt", gate);
        } catch (err) {
          const timedOut = isTimeoutError(err);
          const message = attempt ? "Pi request failed" : err instanceof Error ? err.message : String(err);
          // 先**封存**本轮既有 outcome：随后的 abort 清理会引发迟到的 SDK agent_settled(aborted)/中止消息，
          // 封存后它们不得把已完成的轮次改判为 aborted（「补发失败不改变 settled 的 outcome」）。
          lifecycle.seal();
          log.stage(`收尾补发失败：${message}`);
          emit({ kind: "message", summary: `收尾补发失败：${message}`, detail: { turnId: lifecycle.currentTurnId(), source: "length-followup" } });
          deps.diagnostics?.record(timedOut ? "prompt.length_followup_timeout" : "prompt.length_followup_failed", { turnId: lifecycle.currentTurnId(), errorType: !attempt && err instanceof Error ? err.name : "Error", errorCode: timedOut ? "PROMPT_TIMEOUT" : "PROMPT_FAILED" });
          try {
            await (deps.requestAbort?.() ?? withTimeout(session.abort(), deps.abortTimeoutMs ?? 5000, "abort 清理"));
          } catch (cleanupError) {
            lifecycle.quarantine();
            deps.diagnostics?.error("prompt.length_followup_cleanup_failed", attempt ? new Error("Pi cleanup failed") : cleanupError, { turnId: lifecycle.currentTurnId(), errorCode: isTimeoutError(cleanupError) ? "CLEANUP_TIMEOUT" : "CLEANUP_FAILED" });
          }
        }
      }
      // The SDK emits settled from finally even when prompt rejects afterwards. Publish only
      // after the promise outcome is known, so consumers cannot receive an early false success.
      if ((attempt || deps.requireSdkSettled) && !lifecycle.hasSdkSettled()) lifecycle.fail("failed", "PI_MISSING_SETTLED");
      if (deps.finishOnReturn || lifecycle.hasSdkSettled()) lifecycle.finish();
      log.stage("prompt 返回");
    } catch (err) {
      if (attempt) attempt.interrupted = true;
      const timedOut = isTimeoutError(err);
      // 最后兜底与到点检查区分（客户裁定 2026-10-17）：仅 label「本轮最后兜底」才是整轮上限。
      // outcome 仍用既有 timed_out（契约枚举不变），诊断码用 TURN_LAST_RESORT。
      const lastResort = timedOut && (err as { label?: string }).label === "本轮最后兜底";
      lifecycle.fail(timedOut ? "timed_out" : "failed", lastResort ? "TURN_LAST_RESORT" : timedOut ? "PROMPT_TIMEOUT" : "PROMPT_FAILED");
      // SDK error messages may embed an API response. Diagnostics store the error category only.
      deps.diagnostics?.record(lastResort ? "prompt.turn_last_resort" : timedOut ? "prompt.timeout" : "prompt.failed", { turnId: lifecycle.currentTurnId(), errorType: !attempt && err instanceof Error ? err.name : "Error", errorCode: lastResort ? "TURN_LAST_RESORT" : timedOut ? "PROMPT_TIMEOUT" : "PROMPT_FAILED" });
      const message = attempt ? "Pi request failed" : err instanceof Error ? err.message : String(err);
      log.stage(lastResort ? `本轮超过最后兜底，已中止：${message}` : `prompt 中止：${message}`);
      if (!attempt) emit({ kind: "message", summary: lastResort ? `本轮超过最后兜底，已中止：${message}` : `pi 适配器中止：${message}` });
      // 超时/失败后主动中止底层请求，避免悬挂的流继续占用，然后向上抛出，
      // 以便编排层以非 0 退出（不静默挂起）。
      try {
        await (deps.requestAbort?.() ?? withTimeout(session.abort(), deps.abortTimeoutMs ?? 5000, "abort 清理"));
      } catch (cleanupError) {
        lifecycle.quarantine();
        deps.diagnostics?.error("prompt.cleanup_failed", attempt ? new Error("Pi cleanup failed") : cleanupError, { turnId: lifecycle.currentTurnId(), errorCode: isTimeoutError(cleanupError) ? "CLEANUP_TIMEOUT" : "CLEANUP_FAILED" });
      }
      lifecycle.finish();
      throw !attempt && err instanceof Error ? err : new Error(message);
    } finally {
      running = false;
    }
  };
}

// —————————————————————— 角色会话组装（P0-2 停当前轮次：abort 透传） ——————————————————————

/** `makeRoleSession` 的依赖（bindRole 组装与测试桩件共用；同 `makeRolePrompt` 的接缝先例）。 */
export interface RoleSessionDeps {
  recovery?: {
    prepare(): { restore(): boolean; reset(): void };
    firstByteMs: number;
    idleMs: number;
  };
  session: PromptCapableSession;
  /** **到点检查**时限（历史名）：只用于截断收尾补发段，**不**用于主 prompt 的 abort。 */
  promptMs: number;
  /** **整轮最后兜底**（缺省 `DEFAULT_TURN_LAST_RESORT_MS`）；透传给 `makeRolePrompt`。 */
  turnLastResortMs?: number;
  gate: InteractionGate;
  emit: (event: SessionEvent) => void;
  log: StageLogger;
  /** 事件队列：`events()` 的流来源；dispose 最后 close（迟到事件先排空）。 */
  queue: EventQueue<SessionEvent>;
  /** dispose 内、SDK `session.dispose()` **之前**的收口（退订 settled——dispose 引发的迟到 settled 不再入队）。 */
  unsubscribe: () => void;
  lifecycle?: TurnLifecycle;
  diagnostics?: DiagnosticLog;
  abortTimeoutMs?: number;
  /** Native production sessions deduplicate per-turn abort and ignore idle stop. */
  strictLifecycle?: boolean;
  requireSdkSettled?: boolean;
  emitPromptInput?: boolean;
  /** F-3-a：截断收尾补发配置（缺省不传 ⇒ 逐字旧行为）；形状见 makeRolePrompt deps / LengthFollowupOptions。 */
  lengthFollowup?: LengthFollowupOptions;
  onPromptStart?: () => void;
  /**
   * G-4 V2 dispose 收口（**仅装配 MCP 时提供**；缺省不传 ⇒ dispose 逐字旧行为）：在 SDK
   * `session.dispose()` **之前**执行——补发 `session_shutdown` 让 MCP 扩展关闭全部连接/子进程
   * （P0 探针 §一.4 实据：dispose 本身不收回子进程）。有界（5s）且 best-effort：失败只记诊断、不抛出。
   */
  sessionShutdown?: () => Promise<unknown>;
  /** Real bind metadata. Absence preserves legacy helpers without inventing a native identity. */
  nativeObservation?: {
    roleId: string;
    nativeSessionId: string;
    currentTurnId?: () => string | undefined;
    mcpTransports: ReturnType<typeof observePiMcpTransport>[];
  };
  /**
   * P1-B（P1.6 §4.6 Pi 行）：**实际构造**的应用中介工具面快照——`bindRole` 在
   * `createAgentSession({ noTools: "builtin", customTools })` 成功后、用**同一批**
   * `customTools` / 已解析 MCP 白名单填入；缺省不传 ⇒ 不产 `inspectApplicationToolSurface()`
   * 事实（fail-closed：无 bind/observation 即无证据）。本字段只描述应用注册面，
   * 不证明 native 进程/传输/效果闭包。
   */
  applicationToolSurface?: {
    /** 实际注册给模型的 ANS 工具名（＝实际 `customTools` 名，不读配置意图）。 */
    appTools: readonly string[];
    /** 实际注入的外来 MCP server 名（Pi 无 ANS 自有 MCP；精确枚举）。 */
    foreignMcpServers: readonly string[];
    /** 实际启用的 native builtin；生产恒为 `[]`（`noTools: "builtin"`）。 */
    nativeBuiltinTools: readonly string[];
  };
}

/**
 * 组装 `RoleSession`（**导出供接线测试**——桩件即可断言 abort 透传与 dispose 顺序，无需真实模型）：
 * - `prompt`：`makeRolePrompt`（K-2 图片透传 / G-1 可暂停时限 / 失败外推，见其文档）；
 * - `events`：队列流（既有行为逐字不变）；
 * - `abort`（提案 P0-2「停当前轮次」，契约 `RoleSession.abort?` 的真适配器实现）：
 *   透传 Pi SDK `session.abort()`。**语义**（与契约注释一一对应，SDK 源码已核实）：
 *   · 停当前轮（`agent.abort()` 中止该轮 run 的 AbortController——模型生成与工具执行一并停），
 *     **不销毁会话**：abort 后仍可继续 prompt（历史与上下文保留）；
 *   · **无进行中轮次 = no-op**：`agent.abort()` 是 `activeRun?.abortController.abort()`（可选链），
 *     `waitForIdle()` 在 idle 时立即返回——不抛错、无副作用；
 *   · **abort 后 settled 仍发射**：SDK `_emitAgentSettled` 无论中止与否都发 `agent_settled`
 *     （`wireSettledOnce` 照常映射，X-1 唯一发射点），进行中的 `prompt()` promise 正常返回；
 *   · **等待中的客户确认/交互一并 fail-closed**：run 级 signal 经 agent-loop 传入各工具 `execute`
 *     （第三参），交互工具的 `raceAbort`（设计 A-6）立即以「未获客户同意」返回——SDK 已天然带动，
 *     本层无需另接（端到端用例钉住）；
 *   · 错误如实上抛（不吞错）。
 * - `dispose`：顺序与提取前逐字一致（退订 → SDK dispose → queue.close）。
 */
export function makeRoleSession(deps: RoleSessionDeps): RoleSession {
  const lifecycle = deps.lifecycle ?? createTurnLifecycle(deps.emit, deps.diagnostics);
  const observation = deps.nativeObservation;
  const instanceId = randomUUID();
  // P1-B（P1.6 §4.3/§4.6 Pi 行）：应用中介工具面事实。只有 bind 同时提供
  // `nativeObservation`（身份/实例）与**实际构造面快照**才产事实；缺一 ⇒ 方法缺席（fail-closed）。
  // 快照在构造期复制——调用方之后改写传入数组不会让报告面漂移；每次调用再复一份返回，
  // 调用方改写返回值也不影响下一次读取。`nativeInstanceId` 恒等于本对象 `nativeLifecycle.instanceId`。
  const applicationSurface = observation && deps.applicationToolSurface
    ? {
        roleId: observation.roleId,
        observedAt: new Date().toISOString(),
        appTools: [...deps.applicationToolSurface.appTools],
        foreignMcpServers: [...deps.applicationToolSurface.foreignMcpServers],
        nativeBuiltinTools: [...deps.applicationToolSurface.nativeBuiltinTools],
      }
    : undefined;
  const inspectApplication = applicationSurface === undefined
    ? undefined
    : (): RuntimeApplicationToolSurfaceFacts => ({
        source: "application-mediated-tool-surface",
        nativeInstanceId: instanceId,
        roleId: applicationSurface.roleId,
        runtime: "pi",
        factory: "pi-custom-tools",
        status: "observed",
        observedAt: applicationSurface.observedAt,
        appTools: [...applicationSurface.appTools],
        foreignMcpServers: [...applicationSurface.foreignMcpServers],
        nativeBuiltinTools: [...applicationSurface.nativeBuiltinTools],
        reasons: [],
      });
  let coreTurnId: string | undefined;
  let rawStarted = false;
  let rawPending = 0;
  let settledAt: string | undefined;
  let stopping = false;
  let disposed = false;
  let stopWork: Promise<void> | undefined;
  let stopFailed = false;
  const activeTools = new Map<string, RuntimeActiveToolFact>();
  const unsubscribeNative = observation ? deps.session.subscribe?.(event => {
    const attempt = piAttempt.getStore();
    if (attempt?.closed) return;
    if (attempt && event.type.startsWith("tool_execution_")) attempt.interaction = true;
    if (event.type === "tool_execution_start" && event.toolCallId && event.toolName) {
      activeTools.set(event.toolCallId, { id: event.toolCallId, name: event.toolName, turnId: coreTurnId });
    } else if (event.type === "tool_execution_end" && event.toolCallId) activeTools.delete(event.toolCallId);
    // agent_settled is not the raw prompt's finally and must never clear these facts.
  }) : undefined;
  const inspectNative = (extra: string[] = []): RuntimeNativeLifecycleFacts => {
    const processes = observation!.mcpTransports.map(transport => transport.inspect());
    const sdkIdle = deps.session.isStreaming === false && deps.session.isCompacting === false && deps.session.pendingMessageCount === 0;
    const busy = rawPending > 0 || activeTools.size > 0 || deps.session.isStreaming === true || deps.session.isCompacting === true || (deps.session.pendingMessageCount ?? 0) > 0;
    return {
      instanceId, roleId: observation!.roleId, runtime: "pi", nativeSessionId: observation!.nativeSessionId,
      coreTurnId, status: busy ? (stopping ? "stopping" : "running") : "unknown",
      promptState: rawPending > 0 ? "running" : rawStarted ? "settled" : "not-started",
      observedAt: new Date().toISOString(), ...(settledAt ? { settledAt } : {}),
      transport: { kind: "in-process", state: sdkIdle && !busy ? "idle" : busy ? "open" : "unknown" },
      activeTools: [...activeTools.values()].map(tool => ({ ...tool })), processes,
      processCoverage: "unknown",
      reasons: ["pi-sdk-owned-process-tree-coverage-unavailable", "pi-sdk-http-transport-close-unobservable",
        ...(!sdkIdle ? ["pi-sdk-idle-not-observed"] : []),
        ...(rawPending > 0 ? ["pi-raw-prompt-pending"] : []),
        ...(activeTools.size > 0 ? ["pi-native-tools-active"] : []),
        ...(processes.some(process => process.state !== "exited") ? ["pi-owned-mcp-close-pending"] : []),
        ...(stopFailed ? ["pi-native-stop-operation-failed"] : []), ...extra],
    };
  };
  const observedSession: PromptCapableSession = observation ? {
    async prompt(text, options) {
      if (stopping || disposed) throw new Error("Pi native session is stopping or disposed");
      if (rawPending > 0) throw new Error("Pi native raw prompt is still running");
      coreTurnId = observation.currentTurnId?.();
      rawStarted = true; rawPending++; settledAt = undefined;
      try { await (options === undefined ? deps.session.prompt(text) : deps.session.prompt(text, options)); }
      finally { rawPending--; if (rawPending === 0) settledAt = new Date().toISOString(); }
    },
    abort: () => deps.session.abort(), dispose: () => deps.session.dispose(),
  } : deps.session;
  let abortWork: { id?: string; promise: Promise<void> } | undefined;
  const requestAbort = (): Promise<void> => {
    const id = lifecycle.currentTurnId();
    if (!deps.strictLifecycle) return withTimeout(deps.session.abort(), deps.abortTimeoutMs ?? 5000, "abort 清理");
    if (abortWork && abortWork.id === id) return abortWork.promise;
    const promise = withTimeout(Promise.resolve().then(() => deps.session.abort()), deps.abortTimeoutMs ?? 900, "abort 清理");
    abortWork = { id, promise };
    return promise;
  };
  const prompt = makeRolePrompt({ ...deps, session: observedSession, lifecycle, requestAbort, finishOnReturn: deps.strictLifecycle });
  let activeAttempt: PiAttempt | undefined;
  return {
    ...(inspectApplication ? { inspectApplicationToolSurface: inspectApplication } : {}),
    ...(observation ? { nativeLifecycle: {
      instanceId, inspect: inspectNative,
      async stopAndInspect(input, signal) {
        if (input.expectedInstanceId !== instanceId) throw new Error("Pi native instance mismatch");
        if (input.expectedCoreTurnId !== undefined && input.expectedCoreTurnId !== coreTurnId) throw new Error("Pi native Core turn mismatch");
        if (signal?.aborted || !Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) return inspectNative([signal?.aborted ? "native-stop-observation-aborted" : "native-stop-invalid-timeout"]);
        stopping = true;
        lifecycle.fail("aborted", "ABORTED");
        stopWork ??= Promise.allSettled([
          ...(rawPending > 0 ? [requestAbort()] : []),
          ...(deps.sessionShutdown ? [Promise.resolve().then(deps.sessionShutdown)] : []),
          ...observation.mcpTransports.map(transport => Promise.resolve().then(() => transport.close())),
        ]).then(results => { stopFailed = results.some(result => result.status === "rejected"); });
        const deadline = Date.now() + input.timeoutMs;
        let operationsFinished = false;
        void stopWork.then(() => { operationsFinished = true; });
        for (;;) {
          const facts = inspectNative();
          if (signal?.aborted) return inspectNative(["native-stop-observation-aborted"]);
          if (operationsFinished && rawPending === 0 && activeTools.size === 0 && deps.session.isStreaming === false && deps.session.isCompacting === false && deps.session.pendingMessageCount === 0 && facts.processes.every(process => process.state === "exited")) return facts;
          const remaining = deadline - Date.now();
          if (remaining <= 0) return inspectNative(["native-stop-observation-timeout"]);
          await new Promise<void>(resolve => setTimeout(resolve, Math.min(10, remaining)));
        }
      },
    } } : {}),
    async prompt(text, options) {
      if (!options?.recoveryEnabled || !deps.recovery) return prompt(text, options);
      if (activeAttempt || lifecycle.isActive() || stopping || disposed || rawPending || activeTools.size)
        throw new Error("Pi session unavailable");
      const checkpoint = deps.recovery.prepare();
      abortWork = undefined; // retries share the core turn id but not an abort operation
      const attempt: PiAttempt = {
        number: options.recoveryAttempt!, requests: 0, pending: 0,
        firstByteMs: deps.recovery.firstByteMs, idleMs: deps.recovery.idleMs,
        stopped: () => !rawPending && !activeTools.size && !stopping && !disposed && !stopFailed
          && deps.session.isStreaming === false && deps.session.isCompacting === false && deps.session.pendingMessageCount === 0,
        restore: checkpoint.restore,
      };
      activeAttempt = attempt;
      try { await piAttempt.run(attempt, () => prompt(text, options)); }
      finally {
        attempt.closed = true;
        activeAttempt = undefined;
        if (!attempt.stopped() || attempt.pending) lifecycle.quarantine();
        else checkpoint.reset();
      }
    },
    events(): AsyncIterable<SessionEvent> {
      return deps.queue.stream;
    },
    async abort(): Promise<void> {
      if (deps.strictLifecycle && !lifecycle.isActive()) return;
      if (activeAttempt) activeAttempt.interrupted = true;
      deps.diagnostics?.record("session.abort.start", { turnId: lifecycle.currentTurnId() });
      lifecycle.fail("aborted", "ABORTED");
      try {
        await requestAbort();
        deps.diagnostics?.record("session.abort.end", { turnId: lifecycle.currentTurnId(), ok: true });
      } catch (error) {
        lifecycle.quarantine();
        deps.diagnostics?.error("session.abort.failed", activeAttempt ? new Error("Pi abort failed") : error, { turnId: lifecycle.currentTurnId(), errorCode: isTimeoutError(error) ? "CLEANUP_TIMEOUT" : "CLEANUP_FAILED" });
        if (activeAttempt) {
          piAttempt.run(activeAttempt, () => lifecycle.finish());
          throw new Error("Pi abort failed");
        }
        lifecycle.finish();
        throw error;
      }
    },
    async dispose(): Promise<void> {
      disposed = true;
      deps.diagnostics?.record("session.dispose", { turnId: lifecycle.currentTurnId() });
      deps.unsubscribe();
      if (deps.sessionShutdown !== undefined) {
        // G-4 V2：先补发 session_shutdown（MCP 收口）再 dispose SDK 会话；**有界 + best-effort**——
        // 超时/失败只记诊断不抛出（子进程最终兜底＝宿主退出时 pi-mcp 的 exit-hook 杀进程组）。
        try {
          await withTimeout(Promise.resolve(deps.sessionShutdown()), 5000, "session_shutdown 收口");
          deps.diagnostics?.record("session.shutdown.end", { ok: true });
        } catch (error) {
          deps.diagnostics?.error("session.shutdown.failed", error, {
            errorCode: isTimeoutError(error) ? "SHUTDOWN_TIMEOUT" : "SHUTDOWN_FAILED",
          });
        }
      }
      deps.session.dispose();
      if (rawPending === 0 && activeTools.size === 0) unsubscribeNative?.();
      deps.queue.close();
    },
  };
}

// —————————————————————— 适配器本体 ——————————————————————

export interface RealPiAdapterOptions extends RuntimeProviderOptions, PiProviderConfigInput {
  /** Legacy direct directory mode, only populated by the v1 public adapter branch. */
  sessionDir?: string;
  config?: PiProviderConfig;
  logger?: StageLogger;
  /**
   * （G-4 V2；缺省不传＝SDK 默认 10000）MCP direct server 的**首轮启动等待上限**（毫秒）。
   * 显式给出可调——慢 server 场景与「首轮被钳位」回归用（P0 探针 §三 实测）。
   */
  mcpStartupWaitMs?: number;
}

/** Private offline seam; normal construction uses the pinned real SDK and explicit model runtime. */
export interface PiAdapterDependencies {
  loadPi?: typeof loadPi;
  buildRuntime?: typeof buildExplicitRuntime;
}

const CHIEF_DECISION_TOOL_NAME = "decide_pending_request";

export function createRealPiRuntimeAdapter(input: RealPiAdapterOptions, dependencies: PiAdapterDependencies = {}): RuntimeAdapter {
  const opts = { ...input };
  const judgeMode = opts.judgeMode === true;
  const verifierMode = opts.verifierSession === true;
  const isolated = judgeMode || verifierMode;
  if (verifierMode) opts.projectSkills = false;
  const chiefDecision = isChiefDecisionExecutionContext(opts.chiefDecisionContext)
    ? structuredClone(opts.chiefDecisionContext) : undefined;
  const assertChiefDecisionBinding = (role: ResolvedRole, tools: readonly GovernedTool[]): void => {
    if (!judgeMode || chiefDecision === undefined || tools.length !== 1 || tools[0]?.name !== CHIEF_DECISION_TOOL_NAME) {
      throw new Error(`Pi 有界幕僚会话需要有效的决策上下文且只接受 ${CHIEF_DECISION_TOOL_NAME}`);
    }
    if (role.id !== "chief" || role.kind !== "built-in-governance" || role.governanceFunction !== "chief") {
      throw new Error("Pi 有界幕僚会话需要真实内置 Chief 角色");
    }
    if (!isDeepStrictEqual(opts.chiefDecisionContext, chiefDecision)) {
      throw new Error("Pi 有界幕僚决策上下文已变更");
    }
  };
  return {
    async composeContext(role: ResolvedRole): Promise<{ systemPrompt: string }> {
      let contextSections = opts.contextSections;
      if (opts.judgeMode === true) contextSections = undefined;
      return { systemPrompt: renderSystemPrompt(role, opts.projectRoot, contextSections, opts.projectSkills) };
    },

    async bindRole(requestedRole: ResolvedRole): Promise<RoleSession> {
      const governedTools = opts.tools.map((tool) => ({ ...tool,
        inputSchema: structuredClone(tool.inputSchema),
        ...(tool.promptGuidelines ? { promptGuidelines: [...tool.promptGuidelines] } : {}),
      }));
      if (opts.runtime !== "pi") throw new Error("Pi 适配器只能建立 Pi 会话");
      const expectedTools = opts.verifierReview ? VERIFIER_REVIEW_TOOL_NAMES : VERIFIER_TOOL_NAMES;
      const verifierNames = new Set<string>(expectedTools);
      if (opts.verifierReview !== undefined && (!verifierMode || typeof opts.currentTurnId !== "function"
        || typeof opts.verifierReview?.confirmPrompt !== "function"
        || typeof opts.verifierReview?.reject !== "function")) throw new Error("Pi verifier review requires a bound transport");
      if (verifierMode) {
        if (requestedRole.id !== "verifier" || requestedRole.kind !== "built-in-governance"
          || judgeMode || opts.chiefDecisionContext || opts.storage || opts.sessionDir
          || governedTools.length !== verifierNames.size
          || !governedTools.every(tool => verifierNames.delete(tool.name) && typeof tool.confirmVerifierDelivery === "function"
            && typeof tool.handler === "function" && tool.executionMode === "sequential" && tool.inputSchema)) {
          throw new Error("Pi verifier requires an isolated in-memory session with the complete versioned tool set");
        }
      } else if (governedTools.some(tool => verifierNames.has(tool.name))) {
        throw new Error("Pi verifier tools require a bound verifier session");
      }
      // 只读判断与有界幕僚决策各自核对注入集合，共用 judgeMode 的原生能力、MCP 和会话隔离。
      const boundedChief = opts.chiefDecisionContext !== undefined || governedTools.some(tool => tool.name === CHIEF_DECISION_TOOL_NAME);
      if (boundedChief) {
        assertChiefDecisionBinding(requestedRole, governedTools);
      } else if (judgeMode) {
        const allowedJudgeTools = new Set<string>(ALL_JUDGE_TOOL_NAMES);
        const foreign = governedTools.filter((tool) => !allowedJudgeTools.has(tool.name)).map((tool) => tool.name);
        if (foreign.length > 0) {
          throw new Error(`判断会话只允许 judge 只读工具，拒绝注入：${foreign.join(", ")}`);
        }
      }
      const role = boundedChief ? { ...requestedRole } : requestedRole;
      if (!judgeMode && opts.storage && opts.storage.roleId !== role.id) throw new Error("Pi 存储与当前角色不匹配");
      const log = opts.logger ?? createStageLogger(process.env);
      const diagnostics = createDiagnosticLogger({ component: "pi-adapter", projectRoot: opts.projectRoot, roleId: role.id });
      diagnostics.record("session.construct.start");
      try {
        const constructMs =
          opts.constructTimeoutMs ?? readTimeoutMs(process.env, CONSTRUCT_TIMEOUT_ENV, DEFAULT_CONSTRUCT_TIMEOUT_MS);
        const promptMs =
          opts.promptTimeoutMs ?? readTimeoutMs(process.env, PROMPT_TIMEOUT_ENV, DEFAULT_PROMPT_TIMEOUT_MS);
        // Only a bound receipt review delegates the turn deadline to the host.
        // Zero disables the prompt timer in withPausableTimeout, not SDK request timeouts or abort.
        const progressTimed = verifierMode && opts.verifierReview?.rule === 3
          && opts.verifierReview.ackRule === 1 && opts.verifierReview.receiptRule === 1;
        const turnLastResortMs = progressTimed ? 0 : opts.turnLastResortMs ?? DEFAULT_TURN_LAST_RESORT_MS;
        if (opts.toolDisplayMode === "required-v1" && (typeof opts.projectToolEvent !== "function" || typeof opts.registerToolDisplayProfile !== "function")) throw new Error("Pi required-v1 tool display capabilities are missing");
        const profileEnv = { ...process.env };
        const cfg = opts.config ?? resolvePiProviderConfig(opts, profileEnv);
        // 服务端工具配置（客户已批准 2026-10-16；**默认关**）。未知 id / 非法 max_uses ⇒ 构造期抛错
        // （一句话明确、不静默半开；与「缺 baseUrl 即抛」同口径）——在任何网络请求发生之前失败。
        // 判断会话**强制关闭**：服务端工具（web_search/web_fetch）是网络/提供方能力，judge 只读
        // 工具集之外一律不得出现，也不因宿主 env 被打开（PM 评审 §7.1「不得注册任何网络/抓取工具」）。
        // Core supplies no tools for an unbound snapshot. An environment opt-in
        // must not turn that empty surface into a network-enabled verifier.
        const emptySnapshot = opts.webSearch === false && governedTools.length === 0;
        const serverToolConfig = isolated || emptySnapshot ? { enabled: [] } : parseServerToolConfig(profileEnv);
        opts.registerToolDisplayProfile?.({ apiKeyEnvVar: cfg.apiKeyEnvVar, credentials: [...new Set([cfg.apiKeyEnvVar, ...(opts.toolDisplayCredentialEnvNames ?? [])])].map(name => ({ name, value: profileEnv[name] })) });
        log.trace(`构造单步时限=${constructMs}ms，检查时限=${promptMs}ms，最后兜底=${progressTimed ? "按组进展计时" : turnLastResortMs + "ms"}`);

        // 直接使用 Service 注入的交互闸（设计 G-1）：等待客户期间暂停整轮最后兜底，
        // 使「卡在这等客户同意」的轮次不被兜底掐断。等待本身**缺省不设限**（见 tools.ts）；
        // 1 小时兜底只约束「非等待」的有效运行时间。
        const interactionGate = opts.interactionGate;

        // 上下文窗口缺失时**不再硬失败**：采用系统默认值，并给出**可见**提示（日志 + 事件流，见下）。
        const contextWindowNotice = renderContextWindowNotice(cfg.contextWindowSource, cfg.contextWindow);
        if (contextWindowNotice !== undefined) log.stage(contextWindowNotice);

        // 分段进度：加载 Pi 包。
        diagnostics.record("session.construct.step", { state: "load_pi" });
        log.stage("加载 Pi 包…");
        const { createAgentSession, createMcpExtension, DefaultResourceLoader, SessionManager, SettingsManager } = await withTimeout(
          (dependencies.loadPi ?? loadPi)(),
          constructMs,
          "加载 Pi 包",
        );

        // 分段进度：构造显式 provider（baseUrl/model，内存凭据）。绝不打印凭据。
        diagnostics.record("session.construct.step", { state: "provider" });
        log.stage("构造显式 provider…");
        const verifierReplies: PiVerifierReply[] | undefined = verifierMode ? [] : undefined;
        const verifierSources: PiVerifierSources | undefined = opts.verifierReview?.rule === 3 ? new Map() : undefined;
        const reasoningState: PiReasoningCompatibility = { verifierReplies, verifierSources, review: opts.verifierReview, currentTurnId: opts.currentTurnId };
        const { runtime, model } = await withTimeout(
          (dependencies.buildRuntime ?? buildExplicitRuntime)(cfg, reasoningState),
          constructMs,
          "构造显式 provider",
        );
        log.trace(`provider=${cfg.providerId} model=${cfg.modelId} baseUrl=${cfg.baseUrl}`);
        log.trace(`contextWindow=${String(model.contextWindow)}（来源：${cfg.contextWindowSource}）`);

        // 环境封闭：固定的 in-memory settings manager，绝不读 ~/.pi/agent/ 或 <项目>/.pi/ 的设置文件。
        // 不传则 SDK 会回落 SettingsManager.create（sdk.js:76 / resource-loader.js:243）。见 settings.ts。
        // Only the host can authorize a fresh attempt after a review failure.
        // Do not let SDK transport retries or overflow recovery replay a packet.
        const settingsManager = SettingsManager.inMemory(opts.verifierReview ? {
          ...ANS_SETTINGS_OVERRIDES, retry: { enabled: false, provider: { maxRetries: 0 } },
          compaction: { ...ANS_SETTINGS_OVERRIDES.compaction, enabled: false },
        } : ANS_SETTINGS_OVERRIDES);

        const queue = createEventQueue<SessionEvent>();
        let lifecycle!: TurnLifecycle;
        const emit = (event: SessionEvent): void => {
          const attempt = piAttempt.getStore();
          if (attempt?.closed) return;
          if (attempt && event.kind !== "settled") attempt.output = true;
          const detail = event.detail !== null && typeof event.detail === "object" ? event.detail : {};
          const isToolProjection = opts.projectToolEvent !== undefined && (typeof (detail as { toolName?: string }).toolName === "string" || (detail as { source?: string }).source === "tool-display-diagnostic");
          const turnId = event.turnId ?? (detail as { turnId?: string }).turnId ?? (isToolProjection ? undefined : lifecycle.currentTurnId());
          queue.push({ ...event, ...(attempt && { recoveryAttempt: attempt.number }),
            runtime: "pi", roleId: role.id, turnId, detail: { turnId, ...detail } });
        };
        lifecycle = createTurnLifecycle(emit, diagnostics, opts.currentTurnId);
        reasoningState.canConfirm = () => lifecycle.isActive() && !lifecycle.isInterrupted();
        if (opts.verifierReview?.ackRule === 1)
          reasoningState.failDelivery = () => lifecycle.fail("failed", "PI_UNCONFIRMED_DELIVERY");
        reasoningState.notice = (summary, state) => {
          if (piAttempt.getStore()) return;
          if (!lifecycle.isActive() || lifecycle.isInterrupted()) return;
          emit({ kind: "message", summary, detail: { source: "system", reasonCode: "PI_REASONING", state } });
        };
        const callFacts = new Map<string, PiCallFacts>();
        // F-3-a：成功 submit_report 的 turnId 记账（「本轮已交报告」判据；同轮 = 同一 turnId）。
        let reportTurnId: string | undefined;
        const turnContext: PiToolEventContext = { verifierReplies, verifierSources, verifierReview: opts.verifierReview, currentTurnId: lifecycle.currentTurnId, diagnostics, projectToolEvent: opts.projectToolEvent, callFacts, roleId: role.id, inputRules: new Map(governedTools.map(tool => [tool.name, tool.displayInputRule])), noteReportSubmitted: (submittedTurnId) => { if (submittedTurnId !== undefined) reportTurnId = submittedTurnId; } };
        // 缺失上下文窗口的可见提示也进入事件流，确保界面/用户看得到（不只留在日志里）。
        if (contextWindowNotice !== undefined) emit({ kind: "message", summary: contextWindowNotice });
        // 服务端工具启用行（一次）：日志 + 聊天流各一条 + 诊断（只落计数与状态，不落工具清单外任何内容）。
        if (serverToolConfig.enabled.length > 0) {
          const notice = renderServerToolEnableNotice(serverToolConfig.enabled);
          log.stage(notice);
          emit({ kind: "message", summary: notice, detail: { source: "server-tools" } });
          diagnostics.record("server_tool.declare", { count: serverToolConfig.enabled.length, state: "enabled" });
          // E0 契约 §9.1 / delta P-1：启用服务端工具 ⇒ 本 bind 不提供应用中介工具面事实
          // （见 bind 尾部判定）。这里只记**内部诊断码**——不是 Model 字段、不改公开事实/门语义。
          diagnostics.record("pi-provider-server-tools-enabled-unverified", { count: serverToolConfig.enabled.length, state: "unverified" });
        }

        // Injected definitions and the exact shared waiting gate are the production capability source.
        const allowedToolNames = new Set(governedTools.map((tool) => tool.name));
        const customTools = governedTools.map((tool) => toPiTool(tool, turnContext));

        // —— G-4 V2：按角色安装的外来 MCP（stdio 限定；纯消费注入面——不读任何盘上来源）——
        // 缺省（无声明）⇒ 零装配：MCP 扩展不加载、bindExtensions 不调用、放行面＝原快照集 ⇒ 既有行为逐字不变。
        // 隔离会话强制置空外来 MCP，只开放本轮核验过的注入工具。
        const installedMcp = !isolated && Array.isArray(opts.installedMcpServers) ? [...opts.installedMcpServers] : [];
        const mcpActive = installedMcp.length > 0;
        // env:NAME 展开（只自 process.env；缺失即抛——先于任何子进程/网络）。值只进内存与子进程环境。
        const resolvedMcpServers = mcpActive ? resolveInstalledMcpServers(installedMcp, process.env) : [];
        const mcpWhitelist = resolvedMcpServers.map((server) => server.name);
        let mcpExtension: ReturnType<typeof createMcpExtension> | undefined;
        const mcpTransports: ReturnType<typeof observePiMcpTransport>[] = [];
        if (mcpActive) {
          diagnostics.record("session.construct.step", { state: "mcp_support", count: resolvedMcpServers.length });
          const mcpLib = await withTimeout(loadPiMcp(), constructMs, "加载 pi-mcp 包");
          // 自持 transport（P0 探针实据）：默认 transport 会把**全量宿主 env** 交给第三方 server（凭据泄漏面）；
          // 这里 inheritEnv:false + 最小集（PATH＋声明 env）——命令解析由 cross-spawn 在宿主侧完成，PATH 供
          // server 自身工具链用。`options.env` 为构造期已展开的真值（只存活于内存）。
          const createTransport: McpTransportFactory = (entry, cwd) => {
            const config = entry.config as { command?: unknown; args?: unknown; env?: Record<string, string> };
            const transport = new mcpLib.StdioTransport({
              command: String(config.command),
              args: Array.isArray(config.args) ? (config.args as string[]) : [],
              cwd,
              env: { PATH: process.env.PATH ?? "", ...(config.env ?? {}) },
              inheritEnv: false,
              stderr: "pipe",
            });
            mcpTransports.push(observePiMcpTransport(transport, `pi-mcp:${entry.name}:${mcpTransports.length}`));
            return transport;
          };
          mcpExtension = createMcpExtension({
            // 配置单一来源＝注入声明（绝不回落 mcp.json/~/.pi/项目信任面）；逐一显式 direct（V1 最小接入）。
            loadConfig: () => ({
              servers: resolvedMcpServers.map((server) => ({
                name: server.name,
                config: { type: "stdio", command: server.command, args: [...server.args], env: { ...server.env }, exposure: "direct" },
                source: "ans-installed",
              })),
              errors: [],
            }),
            createTransport,
            ...(opts.mcpStartupWaitMs !== undefined ? { startupWaitMs: opts.mcpStartupWaitMs } : {}),
          });
        }
        // 放行面（P0 探针草案；构造期 1128 与门禁 499-504 **同一判据**）：精确注入名 ∪ mcp__<白名单>__*；
        // 无 MCP 时就是原快照集（同一 Set——零行为变化）。只消费 .has，故以结构面传参。
        const allowedSurface: { has(name: string): boolean } = mcpActive
          ? { has: (name: string): boolean => allowedToolNames.has(name) || mcpToolAllowedByWhitelistedServer(name, mcpWhitelist) }
          : allowedToolNames;

        const extension = buildGovernanceExtension(
          () => { throw new Error("生产工具判定必须由注入 handler 执行"); },
          emit, allowedToolNames.has("run_shell"),
          {
            ...turnContext, allowedToolNames: allowedSurface,
            // 未启用（默认）时不传 serverTools ⇒ 扩展层零注册、零开销、行为逐字与旧版一致。
            ...(serverToolConfig.enabled.length > 0 ? { serverTools: { declarations: serverToolConfig.enabled } } : {}),
          },
        );

        // D1：默认档也必须经过预算保护与明确拒绝兼容。
        const reasoningExtension = buildReasoningExtension({ state: reasoningState, diagnostics, currentTurnId: lifecycle.currentTurnId });

        // C4a：judge 会话防御性置空（即使误传 contextSections 也不进入判断提示）。
        let promptContextSections = opts.contextSections;
        if (judgeMode) promptContextSections = undefined;
        const resourceLoader = new DefaultResourceLoader({
          cwd: opts.projectRoot,
          agentDir: opts.projectRoot,
          extensionFactories: [extension, reasoningExtension, ...(mcpExtension !== undefined ? [mcpExtension] : [])],
          noExtensions: true,
          systemPrompt: renderSystemPrompt(role, opts.projectRoot, promptContextSections, opts.projectSkills),
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          // 显式传入封闭的 settings manager，堵住 resourceLoader 自身的 settings 回落。
          settingsManager,
        });

        // 分段进度：resourceLoader.reload（否则内联扩展不会被加载）。
        diagnostics.record("session.construct.step", { state: "resource_reload" });
        log.stage("resourceLoader.reload…");
        await withTimeout(resourceLoader.reload(), constructMs, "resourceLoader.reload");

        // 分段进度：createAgentSession。关内置工具，注册我们自己的受治理工具（含读）；显式注入 model、modelRuntime 与 settingsManager。
        // 生产由 storage 指定本角色 Pi native 目录；旧 sessionDir 仅直接 API 兼容。
        // 缺省为 in-memory，不读取或写入 ~/.pi。
        // 判断会话**强制 in-memory**：忽略 storage/sessionDir（不持久化、不写项目文件、不产生角色状态；
        // PM 评审 §6.3「persistSession:false；不写 .ans、不写聊天、不写角色状态」）。
        const sessionSelection = await selectSessionManager(SessionManager, {
          cwd: opts.projectRoot,
          sessionDir: judgeMode ? undefined : opts.sessionDir,
          storage: judgeMode ? undefined : opts.storage,
        });
        diagnostics.record("session.restore", { sessionId: sessionSelection.manager.getSessionId(), state: sessionSelection.mode, count: sessionSelection.skippedContaminated ?? 0 });
        if (sessionSelection.note !== undefined) {
          // 跳过污染会话 / 全污染改新建：**如实告知**（日志 + 事件流），不静默。
          log.stage(sessionSelection.note);
          emit({ kind: "message", summary: sessionSelection.note });
        }
        if (sessionSelection.mode === "resumed") {
          // 二次降噪（客户 2026-10-12 二次裁定，推翻此前「聊天流保留」的旧叙述）：恢复是**常规事件**——
          // 终端与**聊天流都不再出现恢复提示**（原 `emit({kind:"message"})` 已删）；仅 `ANS_PI_TRACE`
          // 打开时以 trace 输出，供排障。首轮只降终端、保留聊天流的那条决定已被客户明确推翻。
          log.trace(
            `会话已恢复：${sessionSelection.sessionFile ?? "（未知文件）"}（历史与模型上下文自该会话续起）`,
          );
          // 异常路径（与上面全污染 note 同口径）：跳过过含未知块的会话、仍恢复了干净旧档时，该事实**只在
          // 此分支可见**（此路径 note 为 undefined）——必须如实告知（stage + 事件流），不得静默吞掉；
          // 恢复本身（常规事件）仍不上聊天流。
          if (sessionSelection.skippedContaminated !== undefined) {
            const skipNotice =
              `检测到 ${sessionSelection.skippedContaminated} 个会话文件含网关不认识的工具变更块` +
              `（tool_removal/tool_addition），已跳过这些文件、恢复最新一条干净会话（不静默、不清洗历史）。`;
            log.stage(skipNotice);
            emit({ kind: "message", summary: skipNotice });
          }
        } else if (sessionSelection.mode === "created") {
          log.trace(`新会话（持久化目录：${opts.sessionDir ?? ""}；首条消息后才落盘）`);
        }

        if (boundedChief) assertChiefDecisionBinding(requestedRole, governedTools);
        diagnostics.record("session.construct.step", { state: "agent_session" });
        log.stage("createAgentSession…");
        const { session } = await withTimeout(
          createAgentSession({
            cwd: opts.projectRoot,
            noTools: "builtin",
            customTools,
            resourceLoader,
            model,
            modelRuntime: runtime,
            sessionManager: sessionSelection.manager,
            // 环境封闭：压缩等设置只由 ANS_SETTINGS_OVERRIDES 决定，不读任何项目外文件。
            settingsManager,
          }),
          constructMs,
          "createAgentSession",
        );

        // Pi 1.1.0 新会话选择顺序；显式重施使清空配置能覆盖恢复转录中的旧 high。
        const requestedThinking = opts.reasoningEffort
          ?? settingsManager.getModelThinkingLevel(model.provider, model.id)
          ?? settingsManager.getDefaultThinkingLevel()
          ?? PI_1_1_0_DEFAULT_THINKING_LEVEL;
        session.setThinkingLevel(requestedThinking);
        diagnostics.record("session.thinking_level", { state: session.thinkingLevel });
        let configurationAnnounced = false;
        const onPromptStart = (): void => {
          if (configurationAnnounced) return;
          configurationAnnounced = true;
          const origin = opts.reasoningEffort === undefined ? "默认" : "已配置";
          reasoningState.notice?.(`本会话请求的思考等级：${session.thinkingLevel}（${origin}）；Pi 当前 high 与 xhigh 预算相同，服务端实际采纳未验证。`, "configured");
        };

        // G-4 V2：硬校验按放行面判（前缀面参数化）。置于 bindExtensions **之前**⇒构造期快照只可能看到
        // 注入名（MCP 尚未建连）——确定性安全；前缀面为「未来把 bindExtensions 挪到校验前」留防。
        // 运行期唯一活口闸＝门禁（499-504 同判据，逐调用执行前拦）。
        const activeNames = session.getActiveToolNames();
        if (verifierMode && expectedTools.some(name => !activeNames.includes(name))) {
          session.dispose();
          throw new Error("Pi verifier tool registration incomplete");
        }
        const unexpected = activeNames.filter((name) => !allowedSurface.has(name));
        if (unexpected.length) {
          session.dispose();
          throw new Error(`Pi 注册了非注入工具：${unexpected.join(", ")}`);
        }

        // —— G-4 V2：MCP 扩展靠 `session_start` 建连（全仓此前 0 调用——见 P0 探针 §一.1）——
        // **仅在装配 MCP 时补调**（无声明 ⇒ 不调用 ⇒ 既有链路逐字不变）；失败＝构造期如实抛错
        // （不静默降级），并先 dispose 会话（防悬挂的会话/子进程）。
        if (mcpExtension !== undefined) {
          diagnostics.record("session.construct.step", { state: "bind_extensions" });
          log.stage("session.bindExtensions…");
          try {
            await withTimeout(session.bindExtensions({}), constructMs, "session.bindExtensions");
          } catch (error) {
            session.dispose();
            throw error;
          }
        }

        // settled 的**唯一**发射点（X-1）：见 wireSettledOnce 的理由注释。
        const unsubscribe = wireSettledOnce(session, emit, lifecycle);

        log.stage("bindRole 完成");
        diagnostics.record("session.construct.end", { ok: true });

        // 会话组装抽为 `makeRoleSession`（提案 P0-2「停当前轮次」）：prompt/events/dispose 逐字旧行为，
        // 另透传 abort（SDK session.abort()——语义与核实依据见该函数文档）。
        // F-3-a：收尾补发配置——env 开关（缺省开；`ANS_PI_LENGTH_FOLLOWUP` 显式关闭值可即时停用）
        // ∧ 注入工具集含 submit_report（无报告通道就无谓催交）；补发段时限缺省 = 本会话 promptMs。
        const lengthFollowupTimeoutMs = readOptionalTimeoutMs(process.env, LENGTH_FOLLOWUP_TIMEOUT_ENV);
        const lengthFollowup: LengthFollowupOptions | undefined =
          !isLengthFollowupDisabled(process.env) && allowedToolNames.has("submit_report")
            ? {
                enabled: true,
                text: LENGTH_FOLLOWUP_TEXT,
                ...(lengthFollowupTimeoutMs !== undefined ? { timeoutMs: lengthFollowupTimeoutMs } : {}),
                wasReportSubmitted: () => {
                  const id = lifecycle.currentTurnId();
                  return id !== undefined && reportTurnId === id;
                },
              }
            : undefined;
        // G-4 V2 dispose 收口（P0 探针 §一.4）：SDK 只在走 AgentSessionRuntime（print/rpc/tui 壳）时才发
        // `session_shutdown`；本链直接持有 AgentSession——不补发则 dispose 后 MCP 子进程存活到宿主退出。
        // 仅在装配 MCP 时提供（无 MCP ⇒ undefined ⇒ dispose 逐字旧行为）。
        const sessionShutdown = mcpExtension !== undefined
          ? (): Promise<unknown> => session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" })
          : undefined;
        // P1-B（P1.6 §4.6 Pi 行）：应用中介工具面快照——**报告面 = 实际构造面**：
        // · appTools＝实际 `customTools` 名（与注入 governedTools 同名；`getActiveToolNames()` 超面已在
        //   上面构造期失败，故这里不需要再读活动面——MCP 工具是 bindExtensions 之后异步加入的，读活动面
        //   会把「尚未连上」误判为漂移）；
        // · foreignMcpServers＝实际解析并注入 MCP 扩展的白名单名（Pi 无 ANS 自有 MCP；精确枚举，非配置意图）；
        // · nativeBuiltinTools＝`[]`（本路径固定 `noTools: "builtin"`；若将来真的启用 builtin，必须如实填入）。
        // 同源对照（customTools ↔ 注入定义、解析白名单 ↔ 配置声明）不一致 ⇒ 不提供事实（fail-closed）。
        // E0 契约 §9.1 / delta P-1（服务端工具启用即 fail-closed）：`ANS_PI_SERVER_TOOLS` 解析后非空时，
        // server tools（web_search/web_fetch）由扩展在 provider 请求 wire 上声明——它们既不在 `customTools`
        // 里（不进 `appTools`），也不是 native builtin（`nativeBuiltinTools` 仍为 `[]`）。冻结的应用中介事实
        // 因而无法证明「应用默认注册面 + 无额外 native/服务端工具通道」⇒ **不提供** `applicationToolSurface`
        // （`inspectApplicationToolSurface` 缺席），包装层得到 unknown、派发父门 fail-closed。
        // 默认关闭时本判据不介入，事实与 P1-B 逐字一致；不新增 Model 字段、不伪造 unknown fact。
        const appToolNames = customTools.map(tool => tool.name);
        const configuredMcpNames = installedMcp.map(server => server.name);
        const serverToolsEnabled = serverToolConfig.enabled.length > 0;
        const applicationSurfaceEligible = !serverToolsEnabled
          && appToolNames.length === governedTools.length
          && appToolNames.every((name, index) => name === governedTools[index].name)
          && mcpWhitelist.length === configuredMcpNames.length
          && mcpWhitelist.every((name, index) => name === configuredMcpNames[index]);
        const roleSession = makeRoleSession({ session, promptMs, turnLastResortMs, gate: interactionGate, emit, log, queue, unsubscribe: () => { unsubscribe(); callFacts.clear(); }, lifecycle, diagnostics, abortTimeoutMs: 900, strictLifecycle: true, emitPromptInput: false, lengthFollowup, sessionShutdown, onPromptStart,
          recovery: {
            firstByteMs: opts.requestFirstByteTimeoutMs ?? 90_000,
            idleMs: opts.requestIdleTimeoutMs ?? 300_000,
            prepare() {
              const retry = session.autoRetryEnabled, compact = session.autoCompactionEnabled;
              session.setAutoRetryEnabled(false);
              session.setAutoCompactionEnabled(false);
              const isolated = !mcpWhitelist.length && !verifierReplies?.length && !callFacts.size;
              return {
                restore: isolated ? checkpointPiSession(session, sessionSelection) : () => false,
                reset() { session.setAutoRetryEnabled(retry); session.setAutoCompactionEnabled(compact); },
              };
            },
          },
          requireSdkSettled: opts.verifierReview?.ackRule === 1,
          ...(applicationSurfaceEligible ? { applicationToolSurface: { appTools: appToolNames, foreignMcpServers: [...mcpWhitelist], nativeBuiltinTools: [] } } : {}),
          nativeObservation: { roleId: role.id, nativeSessionId: sessionSelection.manager.getSessionId(), currentTurnId: opts.currentTurnId, mcpTransports } });
        roleSession.runtime = "pi";
        roleSession.roleId = role.id;
        roleSession.contextSource = sessionSelection.contextSource ?? (sessionSelection.mode === "in-memory" ? "in-memory" : sessionSelection.mode === "resumed" ? "resumed" : sessionSelection.note ? "recovered" : "fresh");
        roleSession.nativeSessionId = sessionSelection.manager.getSessionId();
        roleSession.contextWarning = sessionSelection.note;
        return roleSession;
      } catch (error) {
        diagnostics.error("session.construct.failed", error);
        throw error;
      }
    },
  };
}
