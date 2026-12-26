// Claude Provider public entry. Infrastructure stays here; common contains pure/framework helpers.
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type * as SDK from "@anthropic-ai/claude-agent-sdk";
import type * as Zod from "zod";
import type { ResolvedRole } from "../../model/role.ts";
import type { RuntimeModelFailureEvidence } from "../../model/runtime.ts";
import type { RuntimeAdapter, RuntimeProviderOptions, RoleSession, SessionEvent, RuntimeTurnOutcome, PromptOptions, RuntimeToolEventFactsV1, RuntimeReasoningFactsV1, RuntimeNativeLifecycleFacts, RuntimeActiveToolFact, RuntimeApplicationToolSurfaceFacts, JsonSchema } from "../../model/runtime.ts";
import { isChiefDecisionExecutionContext, MODEL_REQUEST_FAILED, MODEL_REQUEST_RETRY_EXHAUSTED, VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_REJECTION_MESSAGE } from "../../model/runtime.ts";
import { RUNTIME_CREDENTIAL_ENV_VARS } from "../../common/shared/runtime-shared.ts";
import { createDiagnosticLogger } from "../../common/shared/diagnostics.ts";
import { REASONING_EVENT_SUMMARY } from "../../common/runtime-core/reasoning.ts";
import {
  DEFAULT_REQUEST_FIRST_BYTE_TIMEOUT_MS,
  DEFAULT_REQUEST_IDLE_TIMEOUT_MS,
  createRequestDeadline,
  createRequestTimeoutFailure,
  isRequestTimeoutFailure,
  type RequestDeadline,
} from "../../common/runtime-core/request-timeout.ts";
import {
  DEFAULT_NETWORK_RETRY_WINDOW_MS,
  createNetworkOfflineFailure,
  isNetworkOfflineFailure,
} from "../../common/runtime-core/network-gate.ts";
import { NETWORK_OFFLINE_TIMEOUT } from "../../model/runtime.ts";
import { toClaudeSchema } from "../../common/claude-adapter/schema.ts";
import { CLAUDE_JUDGE_DISALLOWED_TOOLS, CLAUDE_JUDGE_TOOL_NAMES, assertClaudeJudgeToolSet, claudeJudgeReportToolName, claudeJudgeSystemPromptLine } from "../../common/claude-adapter/judge.ts";
import { isClaudeImageMimeType, mapClaudeToolResultImages, type ClaudeImageMimeType } from "../../common/claude-adapter/tool-result-images.ts";
import { abortError, claudeTransportException, claudeTransportFault, createClaudeReviewTurn, createQueue, isQueryClosedError, waitForTurn } from "../../common/claude-adapter/lifecycle.ts";
import { DEFAULT_TURN_LAST_RESORT_MS } from "../../common/runtime-core/timeout.ts";
import { renderInstalledSkillsSection } from "../../common/编排/installed-skills.ts";

/** Tests replace only transport; MCP server/schema/handlers can remain the actual SDK implementation. */
export interface ClaudeAdapterDependencies {
  loadSdk?: () => Promise<Pick<typeof SDK, "query" | "createSdkMcpServer">>;
  loadZod?: () => Promise<typeof Zod>;
  env?: Record<string, string | undefined>;
}
type Turn = {
  id: string;
  coreTurnId?: string;
  sdkUuid: ReturnType<typeof randomUUID>;
  controller: AbortController;
  done: Promise<void>;
  resolve(): void;
  reject(error: Error): void;
  /** Normal output or a tool allowed to start makes whole-input replay unsafe. */
  replayUnsafe: boolean;
  /** 客户交互/确认一旦出现（等待或已回答），本回合即不可安全重放——运行时状态，非模型自报。 */
  interactionSeen: boolean;
  recoveryAttempt?: number;
  observeModelFailure?: PromptOptions["observeModelFailure"];
  fault?: ReturnType<typeof claudeTransportFault>;
  sdkError?: SDK.SDKAssistantMessageError;
  firstFailureAt?: number;
  sdkRetries: number;
  terminalReceived?: boolean;
  submittedSession?: string;
  /** Unlike controller (which also seals local tools on failure), only an external stop sets this. */
  hostStop: AbortController;
  ambiguous?: boolean;
  interrupting?: PromiseWithResolvers<void>;
  verifierReplies?: Map<string, (content: string) => boolean>;
  review?: ReturnType<typeof createClaudeReviewTurn>;
};
type Engine = {
  query: SDK.Query;
  input: ReturnType<typeof createQueue<SDK.SDKUserMessage>>;
  controller: AbortController;
  closed: boolean;
  resumeId?: string;
  /** One honest installed-MCP status pass per engine (G-4 V2 P1). */
  statusReported: boolean;
  toolTail: Promise<void>;
  pumpEnded: boolean;
  pump?: Promise<void>;
  recovery: boolean;
  pumpFailed: boolean;
  stopRequested: boolean;
  observedTools: Map<string, RuntimeActiveToolFact>;
  promptFact?: { coreTurnId?: string; wireUuid: string; nativeTurnId?: string; state: "running" | "settled"; settledAt?: string };
  contexts: Map<string, { turn: Turn; toolName: string; toolUseId: string; signal: AbortSignal }>;
  nativeTurns: Map<string, { turn: Turn; signal: AbortSignal }>;
  pendingInputs: Map<string, Turn>;
  /** Native tool calls observed on the message pump (built-in WebSearch + installed foreign MCP), keyed by the model's tool_use id. */
  nativeCalls: Map<string, { turn: Turn; toolCallId: string; toolName: string }>;
};
// MCP has a hard upstream ceiling; max Node timer buys ~24.8 days, never infinity.
const MCP_TOOL_TIMEOUT_MS = 2_147_483_647;
// Installed foreign servers get a finite per-call timeout: one hung third-party call must not ride the
// whole turn (ANS's own server keeps the upstream ceiling — its handlers enforce their own deadlines).
const INSTALLED_MCP_TOOL_TIMEOUT_MS = 60_000;
// Env-scrubbing launcher that wraps every installed server command (see mcp-launcher.mjs; the P0 probe
// proved the CLI otherwise hands its full env, including the gateway key, to the process server).
const MCP_ENV_LAUNCHER = fileURLToPath(new URL("../../common/claude-adapter/mcp-launcher.mjs", import.meta.url));
const CALL_CONTEXT_ARG = "__ans_call_context";
const CHIEF_DECISION_TOOL_NAME = "decide_pending_request";
/** `not(anyOf(required(key)))` forbids each named property, exactly as property:false does.
 * Only lower this narrow root shape; the strict converter must still reject every other not.
 */
function claudeAbsentPropertiesSchema(schema: JsonSchema): JsonSchema {
  const constraint = schema.not;
  if (schema.type !== "object" || !constraint || typeof constraint !== "object" || Array.isArray(constraint)
    || Object.keys(constraint).length !== 1 || !Object.hasOwn(constraint, "anyOf")) return schema;
  const branches = (constraint as Record<string, unknown>).anyOf;
  if (!Array.isArray(branches) || branches.length === 0) return schema;
  const forbidden: string[] = [];
  for (const branch of branches) {
    if (!branch || typeof branch !== "object" || Array.isArray(branch) || Object.keys(branch).length !== 1
      || !Object.hasOwn(branch, "required") || !Array.isArray(branch.required) || branch.required.length !== 1
      || typeof branch.required[0] !== "string" || branch.required[0].length === 0) return schema;
    forbidden.push(branch.required[0]);
  }
  if (schema.properties !== undefined && (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties))) return schema;
  const { not: _constraint, ...rest } = schema;
  // fromEntries also preserves literal names such as __proto__, without invoking a setter.
  return { ...rest, properties: Object.fromEntries([
    ...Object.entries(schema.properties ?? {}), ...forbidden.map(key => [key, false] as const),
  ]) };
}
function claudeSchemaObject(value: unknown): JsonSchema | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonSchema : undefined;
}
/** The host-owned request-context field is declared next to a tool's own properties so that
 * `additionalProperties:false` accepts it. A top-level `oneOf`/`anyOf` keeps that strictness
 * inside each object branch, where a root-only declaration is invisible (branch strictness only
 * exempts the branch's own `properties`); the same optional field is therefore added to every
 * `additionalProperties:false` object branch of a top-level `oneOf`/`anyOf`. `required`,
 * `pattern` and `additionalProperties` stay verbatim, nothing outside those top-level branches
 * is touched, and the reserved name is never silently overwritten: an existing declaration at
 * the root or in any target branch throws. Returns a deep copy; the input (and the public tool
 * schema it came from) is never modified. Exported for the adapter's unit tests.
 */
export function claudeToolInputWithCallContext(schema: JsonSchema): JsonSchema {
  const contextProperty = () => ({ type: "string", description: "Internal ANS context assigned by the host; omit this field." });
  const reserved = (properties: unknown): boolean => {
    const declared = claudeSchemaObject(properties);
    return declared !== undefined && Object.hasOwn(declared, CALL_CONTEXT_ARG);
  };
  const strictBranches = (branches: unknown): JsonSchema[] => Array.isArray(branches)
    ? branches.filter((branch): branch is JsonSchema => claudeSchemaObject(branch) !== undefined && (branch as JsonSchema).additionalProperties === false)
    : [];
  if (reserved(schema.properties)) throw new Error("Claude ANS 工具 schema 包含保留的请求上下文字段");
  if ([...strictBranches(schema.oneOf), ...strictBranches(schema.anyOf)].some((branch) => reserved(branch.properties))) {
    throw new Error("Claude ANS 工具 schema 包含保留的请求上下文字段");
  }
  const copy = structuredClone(schema);
  const root = claudeSchemaObject(copy);
  // Malformed root properties stay untouched so toClaudeSchema still rejects them.
  if (!root || (root.properties !== undefined && !claudeSchemaObject(root.properties))) return copy;
  root.properties = { ...(claudeSchemaObject(root.properties) ?? {}), [CALL_CONTEXT_ARG]: contextProperty() };
  for (const branch of [...strictBranches(root.oneOf), ...strictBranches(root.anyOf)]) {
    if (branch.properties !== undefined && !claudeSchemaObject(branch.properties)) continue;
    branch.properties = { ...(claudeSchemaObject(branch.properties) ?? {}), [CALL_CONTEXT_ARG]: contextProperty() };
  }
  return copy;
}
/** Two exact dispatch schemas, not a general conditional-schema evaluator. Unknown conditions
 * remain intact and are rejected by toClaudeSchema. Complete-object branches retain all fields.
 */
function claudeMcpInputSchema(schema: JsonSchema, toolName: string): JsonSchema {
  const input = claudeAbsentPropertiesSchema(schema);
  if (toolName !== "dispatch_task" || input.type !== "object") return input;
  const properties = claudeSchemaObject(input.properties);
  if (!properties) return input;
  let normalized = input;
  const review = claudeSchemaObject(properties.reviewTarget);
  const reviewProperties = claudeSchemaObject(review?.properties);
  const oid = claudeSchemaObject(reviewProperties?.candidate);
  const oidProperties = claudeSchemaObject(oid?.properties);
  const sha1 = { minLength: 40, maxLength: 40, pattern: "^[a-fA-F0-9]{40}$" };
  const sha256 = { minLength: 64, maxLength: 64, pattern: "^[a-fA-F0-9]{64}$" };
  const oidCondition = [{ if: { properties: { objectFormat: { const: "sha1" } } },
    then: { properties: { hex: sha1 } }, else: { properties: { hex: sha256 } } }];
  if (review && reviewProperties && oid && oidProperties && oid.type === "object"
    && isDeepStrictEqual(oid.required, ["objectFormat", "hex"])
    && isDeepStrictEqual(oidProperties.objectFormat, { type: "string", enum: ["sha1", "sha256"] })
    && isDeepStrictEqual(oidProperties.hex, { type: "string", pattern: "^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$" })
    && oid.anyOf === undefined && isDeepStrictEqual(oid.allOf, oidCondition)) {
    const { allOf: _oidCondition, ...base } = oid;
    const candidate = { ...base, anyOf: (["sha1", "sha256"] as const).map(format => ({
      ...base, properties: { ...oidProperties, objectFormat: { type: "string", enum: [format] },
        hex: { type: "string", ...(format === "sha1" ? sha1 : sha256) } },
    })) };
    normalized = { ...input, properties: { ...properties, reviewTarget: { ...review, properties: { ...reviewProperties, candidate } } } };
  }
  const resumeCondition = [{ if: { required: ["resumeController"] }, then: {
    properties: { roleId: { const: "convener" } },
    not: { anyOf: [{ required: ["reviewTarget"] }, { required: ["sourceTaskId"] }] },
  } }];
  if (normalized.anyOf !== undefined || !isDeepStrictEqual(normalized.allOf, resumeCondition)) return normalized;
  const { allOf: _resumeCondition, ...base } = normalized;
  const baseProperties = claudeSchemaObject(base.properties)!;
  const roleId = claudeSchemaObject(baseProperties.roleId);
  if (!roleId || roleId.type !== "string" || (roleId.const !== undefined && roleId.const !== "convener") || !Array.isArray(base.required)
    || !base.required.every(key => typeof key === "string")) return normalized;
  return { ...base, anyOf: [
    { ...base, properties: { ...baseProperties, resumeController: false } },
    { ...base, required: [...new Set([...base.required, "resumeController"])],
      properties: { ...baseProperties, roleId: { ...roleId, const: "convener" }, reviewTarget: false, sourceTaskId: false } },
  ] };
}
const INPUT_CONTEXT_PREFIX = /^\[ANS_INPUT_CONTEXT:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\]\n/;
// Whole-turn last resort (客户裁定 2026-10-17): `promptTimeoutMs` is the watchdog's inspect
// deadline and never aborts a Claude turn. Only this fixed (option-injectable) deadline ends it;
// the tag lets the terminal row distinguish it from the non-aborting inspect deadline.
const TURN_LAST_RESORT_LABEL = "本轮最后兜底";
const TURN_LAST_RESORT_CODE = "TURN_LAST_RESORT";
type TaggedTimeout = Error & { label?: string; code?: string; timeoutMs?: number };
const turnLastResortError = (timeoutMs: number): Error => {
  const error = new Error(`本轮运行超过最后兜底（${timeoutMs}ms），已中止以免无限挂起。`) as TaggedTimeout;
  error.name = "TimeoutError";
  error.label = TURN_LAST_RESORT_LABEL;
  error.code = TURN_LAST_RESORT_CODE;
  error.timeoutMs = timeoutMs;
  return error;
};
const isTurnLastResortError = (error: unknown): boolean =>
  error instanceof Error && error.name === "TimeoutError" && (error as TaggedTimeout).code === TURN_LAST_RESORT_CODE;
// The CLI serializes API errors into result/error frames. Incidental reasoning words in
// auth/model/server failures must not change the request strategy.
const isReasoningRejection = (text: string | undefined): boolean => {
  const match = typeof text === "string" ? /API Error:\s*(400|422)\s+([\s\S]+)$/.exec(text) : null;
  if (!match) return false;
  let message = match[2]!.trim();
  const parameter = /^(?:thinking(?:\.(?:type|budget_tokens))?|effort|output_config(?:\.effort)?)$/i;
  if (message.startsWith("{")) {
    try {
      const body = JSON.parse(message);
      const error = body?.error ?? body;
      if (!error || typeof error !== "object") return false;
      const codes = [error.type, error.code].filter((value): value is string => typeof value === "string");
      if (codes.some((code) => !/^(?:invalid_request(?:_error)?|unsupported_parameter|unsupported_value|invalid_parameter|invalid_value|unknown_parameter|unrecognized_parameter)$/.test(code))) return false;
      if (error.param !== undefined && error.param !== null) return typeof error.param === "string" && parameter.test(error.param) && codes.length > 0;
      if (typeof error.message !== "string") return false;
      message = error.message;
    } catch { return false; }
  }
  // Narrow text-only fallbacks, including the installed CLI's observed "rejects effort".
  if (/\b(?:unknown|invalid|unsupported|unrecognized)\s+model\b|\bmodel\s+(?:is\s+)?(?:not found|unsupported|not supported)\b/i.test(message)) return false;
  return /\b(?:rejects?|unsupported|unrecognized|unknown)\s+(?:(?:parameter|field|argument)\s*[:=]?\s*)?["']?(?:thinking|effort|output_config(?:\.effort)?)(?![\w.])/i.test(message)
    || /\b(?:thinking|effort|output_config(?:\.effort)?)\b["']?\s*(?:(?:parameter|field|value|level)\s*)?(?:(?:is|are)\s+)?(?:not supported|unsupported|not allowed|unrecognized|unknown|must be one of)\b/i.test(message);
};

// P3（2026-10-30）同回合 replay-safe 重试：缺省 3 attempts（首次 + 2 次重试）、指数退避
// 1s/2s/4s 级别（单次上限 8s）、单回合预算 10min。仅当本回合没有文本/thinking/工具/客户交互
// 时，才在同一 turn 内关闭当前 query 后重开请求；任何副作用后绝不重放（方案 v1.1 §4.3.3 / §10 Q2·Q3·Q11）。
const DEFAULT_REQUEST_ATTEMPT_MAX = 3;
const DEFAULT_REQUEST_RETRY_BASE_MS = 1_000;
const DEFAULT_REQUEST_RETRY_MAX_DELAY_MS = 8_000;
const DEFAULT_REQUEST_RETRY_BUDGET_MS = 600_000;

/** Neither field can excuse a contradictory or batched identity in the other. */
function matchesSingleInput(frame: SDK.SDKAssistantMessage | SDK.SDKResultMessage, uuid: string): boolean {
  const one = frame.user_message_uuid, many = frame.user_message_uuids;
  return (one !== undefined || many !== undefined) && (one === undefined || one === uuid)
    && (many === undefined || Array.isArray(many) && many.length === 1 && many[0] === uuid);
}
/** 结果帧可重试状态：408/425/429 与 5xx；无状态文本按瞬时错误处理（只做分类，正文不入日志）。 */
const isRetryableResultFailureText = (text: string | undefined): boolean => {
  if (typeof text !== "string" || text.trim() === "") return true;
  const status = /API Error:\s*(\d{3})\b/.exec(text)?.[1];
  if (status === undefined) return true;
  const code = Number(status);
  return code === 408 || code === 425 || code === 429 || code >= 500;
};
type RetryableError = Error & { requestRetryable?: boolean };
/** `requestRetryable` 只由运行时失败路径按真实来源打标（结果帧状态/流错误），不靠模型自报。 */
const markRetryable = <T extends Error>(error: T, retryable: boolean): T => {
  if (retryable) (error as RetryableError).requestRetryable = true;
  return error;
};

export function createClaudeRuntimeAdapter(options: RuntimeProviderOptions, dependencies: ClaudeAdapterDependencies = {}): RuntimeAdapter {
  if (options.runtime !== "claude") throw new Error("Claude 适配器只接受 runtime=claude");
  // `judgeMode` 隔离原生能力。只读判断和幕僚决策各自校验注入的完整工具集。
  const judgeMode = options.judgeMode === true;
  const verifier = options.verifierSession === true;
  const review = options.verifierReview;
  const boundReview = review?.rule === 3;
  const progressTimed = verifier && boundReview && review.ackRule === 1 && review.receiptRule === 1;
  const isolated = judgeMode || verifier;
  const verifierNames = new Set<string>(review ? VERIFIER_REVIEW_TOOL_NAMES : VERIFIER_TOOL_NAMES);
  const assertIsolatedToolSet = (role?: ResolvedRole) => {
    if (options.verifierReview !== review || review !== undefined && (!verifier || !review
      || typeof review.confirmPrompt !== "function" || typeof review.reject !== "function")) {
      throw new Error("Claude verifier review transport unavailable");
    }
    if (verifier) {
      const names = new Set(options.tools.map(tool => tool.name));
      if (!options.verifierSession || options.judgeMode || options.chiefDecisionContext !== undefined
        || (role && (role.id !== "verifier" || role.kind !== "built-in-governance"))
        || names.size !== options.tools.length || names.size !== verifierNames.size
        || options.tools.some(tool => !verifierNames.has(tool.name) || typeof tool.confirmVerifierDelivery !== "function")) {
        throw new Error("Claude requires the isolated built-in verifier and matching verification tools");
      }
      return;
    }
    if (options.verifierSession || options.tools.some(tool => verifierNames.has(tool.name))) {
      throw new Error("Claude verification tools require a bound verifier session");
    }
    if (options.chiefDecisionContext !== undefined) {
      if (!judgeMode || options.judgeMode !== true || !isChiefDecisionExecutionContext(options.chiefDecisionContext)
        || options.tools.length !== 1 || options.tools[0]?.name !== CHIEF_DECISION_TOOL_NAME) {
        throw new Error(`Claude 有界幕僚会话需要有效的决策上下文且只接受 ${CHIEF_DECISION_TOOL_NAME}`);
      }
      if (role && (role.id !== "chief" || role.kind !== "built-in-governance" || role.governanceFunction !== "chief")) {
        throw new Error("Claude 有界幕僚会话需要真实内置 Chief 角色");
      }
      return;
    }
    if (judgeMode) assertClaudeJudgeToolSet(options.tools);
  };
  assertIsolatedToolSet();
  const chiefDecision = options.chiefDecisionContext === undefined ? undefined : structuredClone(options.chiefDecisionContext);
  const assertMode = (role: ResolvedRole) => {
    assertIsolatedToolSet(role);
    if (!isDeepStrictEqual(options.chiefDecisionContext, chiefDecision)) throw new Error("Claude 有界幕僚决策上下文已变更");
  };
  const isolatedToolNames = verifier ? verifierNames : chiefDecision ? new Set([CHIEF_DECISION_TOOL_NAME]) : CLAUDE_JUDGE_TOOL_NAMES;
  if (options.toolDisplayMode === "required-v1" && (typeof options.projectToolEvent !== "function" || typeof options.registerToolDisplayProfile !== "function")) {
    throw new Error("Claude required-v1 工具展示缺少 projector/register 能力");
  }
  // Only the host can verify progress. Keep abort and per-request deadlines live
  // even when this adapter has no fixed deadline for the entire prompt.
  const turnLastResortMs = progressTimed ? undefined : options.turnLastResortMs ?? DEFAULT_TURN_LAST_RESORT_MS;
  // P1（2026-10-30）请求级时限：首字节 90s / 流空闲 300s（默认值单一来源 runtime-core/request-timeout.ts；
  // 测试/宿主可注入小值）。与 1h 最后兜底并存：请求超时终态 failed + errorCode，1h 仍是 timed_out。
  const requestFirstByteTimeoutMs = options.requestFirstByteTimeoutMs ?? DEFAULT_REQUEST_FIRST_BYTE_TIMEOUT_MS;
  const requestIdleTimeoutMs = options.requestIdleTimeoutMs ?? DEFAULT_REQUEST_IDLE_TIMEOUT_MS;
  // P2（2026-10-30）网络暂停：离线对同一 deadline `pause()/resume()`（引用计数），超窗失败。
  // 缺省门 ⇒ always-online（旧行为零变化）；窗口缺省 5min，测试/宿主可注入小值。
  const networkGate = options.networkGate;
  const networkRetryWindowMs = options.networkRetryWindowMs ?? DEFAULT_NETWORK_RETRY_WINDOW_MS;
  // P3（2026-10-30）replay-safe 同回合重试策略：clamp 到最多 3 attempts（注入不能放宽上限）；
  // 退避基数/上限/预算可注入小值供测试；1h 最后兜底、5min 看护、默认自动中止 0 均不变。
  const requestAttemptMax = review ? 1 : Math.max(1, Math.min(DEFAULT_REQUEST_ATTEMPT_MAX, Math.floor(options.requestAttemptMax ?? DEFAULT_REQUEST_ATTEMPT_MAX)));
  const requestRetryBaseMs = Math.max(1, Math.floor(options.requestRetryBaseMs ?? DEFAULT_REQUEST_RETRY_BASE_MS));
  const requestRetryMaxDelayMs = Math.max(requestRetryBaseMs, Math.floor(options.requestRetryMaxDelayMs ?? DEFAULT_REQUEST_RETRY_MAX_DELAY_MS));
  const requestRetryBudgetMs = Math.max(0, Math.floor(options.requestRetryBudgetMs ?? DEFAULT_REQUEST_RETRY_BUDGET_MS));
  const retryDelayFor = (attempt: number): number => Math.min(requestRetryMaxDelayMs, requestRetryBaseMs * 2 ** Math.max(0, attempt - 1));
  // Auth, endpoint and redaction must use the same immutable profile snapshot.
  const env = { ...(dependencies.env ?? process.env) };
  const credentialName = options.apiKeyEnvVar ?? "ANTHROPIC_API_KEY";
  const secretValues = [...RUNTIME_CREDENTIAL_ENV_VARS, credentialName].flatMap((key) => env[key] ? [env[key]!] : []);
  const redact = (text: string): string => {
    let safe = text;
    for (const value of secretValues) if (value) safe = safe.split(value).join("[REDACTED]");
    return safe.replace(/\[ANS_INPUT_CONTEXT:[a-f0-9-]{36}\]\n?/gi, "")
      .replace(/(Bearer\s+|(?:api[_-]?key|auth[_-]?token|oauth[_-]?token)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]")
      .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, "$1[REDACTED]@");
  };
  // G-4 installed-skills section: the render is the single orchestration source (hash/matching/bad-file
  // handling all live there). Non-empty splices the whole section verbatim as one prompt segment; empty
  // string renders nothing (zero-skill status quo stays byte-identical).
  // C4b（治理权力矩阵）：纯展示文本段只经 `RuntimeProviderOptions.contextSections` 单一通道注入，
  // 由编排在会话绑定时给定；适配器只在固定位置拼接（边界 JSON 之后、工具 guidelines/技能节之前），
  // 不改写、不重排、不判定。判断会话即使误传也不拼接（与 installedMcpServers/技能节的既有收口同型）；
  // 空数组/缺省以及全空串元素视为无片段（PM 裁决 R-5/R-6/R-7），系统提示逐字不变。
  const systemPrompt = (role: ResolvedRole) => {
    if (chiefDecision) {
      return [
        `你是内置幕僚。此独立会话只处理以下固定待决请求：${JSON.stringify(chiefDecision.request)}。`,
        `只可用 mcp__ans__${CHIEF_DECISION_TOOL_NAME} 提交本卡的合法选项和理由。依据宿主提供的材料作决定，将推荐项作为参考，并明确决定来自委托幕僚。宿主核验请求标识、摘要、委托世代、选项与次数。应如实保留失败或未决状态。`,
        ...options.tools.flatMap((tool) => tool.promptGuidelines ?? []),
      ].join("\n\n");
    }
    // 判断会话不拼接项目技能注入节：判断只按稳定 rubric + 按需 judge_read_file 读证据，
    // 不让角色/技能文本进入系统提示（普通角色会话逐字不变）。
    const installedSkills = isolated || options.projectSkills === false ? "" : renderInstalledSkillsSection(options.projectRoot, role.id);
    let contextSections: readonly string[] = [];
    if (!judgeMode) {
      contextSections = (options.contextSections ?? []).filter((section) => section.length > 0);
    }
    return [
      role.cardText,
      judgeMode
        ? claudeJudgeSystemPromptLine(role.id, claudeJudgeReportToolName(options.tools))
        : `你始终绑定角色 ${role.id}。只能通过 mcp__ans__ 工具操作环境；所有写入、shell 和交互由 ANS 的注入能力判断。`,
      `当前角色边界：${JSON.stringify(role.boundary)}`,
      ...contextSections,
      ...options.tools.flatMap((tool) => tool.promptGuidelines ?? []),
      ...(installedSkills === "" ? [] : [installedSkills]),
    ].join("\n\n");
  };

  // G-4 V2 P1: installed foreign MCP servers ride the same options.mcpServers channel as `ans`. The
  // declaration reader (runtime-core/mcp-declarations) already rejected invalid/reserved names and the
  // command-reference env form, so this adapter consumes the list as-is. Every command is re-wrapped
  // through the env-scrubbing launcher: the only process the CLI spawns is our launcher, which re-spawns
  // the declared command with a minimal environment (base locators + exactly the declared env names).
  // `env:NAME` references expand against the construction-time env snapshot; a missing target is
  // omitted (the server then reports its own failure through mcpServerStatus).
  const resolveInstalledEnv = (declared?: Readonly<Record<string, string>>): Record<string, string> => {
    const resolved: Record<string, string> = {};
    for (const [name, value] of Object.entries(declared ?? {})) {
      const target = value.startsWith("env:") ? env[value.slice(4).trim()] : value;
      if (target !== undefined) resolved[name] = target;
    }
    return resolved;
  };
  // 判断会话强制不装配任何外来 MCP（PM 评审 §6.1/A35）：即便上游误传声明也置空。
  // 普通角色会话保持既有纯消费语义（逐字不变）。
  const installedServers = isolated ? [] : options.installedMcpServers ?? [];
  const installedNames = new Set(installedServers.map((declared) => declared.name));
  const installedToolPrefixes = installedServers.map((declared) => `mcp__${declared.name}__`);
  const installedAllowedTools = installedServers.map((declared) => `mcp__${declared.name}`);
  const installedMcpConfigs: Record<string, SDK.McpServerConfig> = Object.fromEntries(installedServers.map((declared) => {
    const resolvedEnv = resolveInstalledEnv(declared.env);
    return [declared.name, {
      type: "stdio" as const, command: process.execPath, args: [MCP_ENV_LAUNCHER, declared.command, ...declared.args],
      env: { ...resolvedEnv, ANS_MCP_LAUNCHER_PASSTHROUGH: JSON.stringify(Object.keys(resolvedEnv)), ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
      alwaysLoad: true, timeout: INSTALLED_MCP_TOOL_TIMEOUT_MS,
    } satisfies SDK.McpStdioServerConfig];
  }));

  return {
    async composeContext(role) {
      assertMode(role);
      return { systemPrompt: systemPrompt(role) };
    },
    async bindRole(role: ResolvedRole): Promise<RoleSession> {
      // options 在工厂与 bind 之间可能被误改，副作用前重新校验。
      assertMode(role);
      options.registerToolDisplayProfile?.({
        apiKeyEnvVar: credentialName,
        credentials: [...new Set([credentialName, ...(options.toolDisplayCredentialEnvNames ?? [])])]
          .map((name) => ({ name, value: env[name] })),
      });
      // 判断会话不持久化（PM 评审 §6.3）：即便上游误传 storage 也不读/不写会话记录，
      // 原生配置根改用临时目录并在 dispose 清理。普通角色会话逐字不变。
      const storage = isolated ? undefined : options.storage;
      if (storage && (storage.runtime !== "claude" || storage.roleId !== role.id)) throw new Error("Claude 存储 runtime/role 不匹配");
      await storage?.validateNativeDirectory?.();
      const previous = await storage?.readLatest();
      let nativeId = previous?.nativeSessionId;
      const source = storage ? "fresh" as const : "in-memory" as const;
      let contextSource: RoleSession["contextSource"] = previous?.contextSource === "recovered" && !nativeId ? "recovered" : source;
      let warning = previous?.contextWarning;
      let disposed = false;
      let active: Turn | undefined;
      let engine: Engine | undefined;
      // P1.6 §4.6：实际构造的应用中介工具面。只在引擎成功构造（工具已注册、query 已创建）后产生；
      // 未构造时方法返回 status:"unknown" 的不可用事实，包装层据此保持 applicationMediation 缺席
      // （fail-closed）。这里只记录构造事实，不读配置意图，也不改变任何工具注册/权限/hook。
      let applicationToolSurface: RuntimeApplicationToolSurfaceFacts | undefined;
      const instanceId = randomUUID();
      // Keep retired engines observable: rejecting the ANS turn does not drain their callbacks.
      const observedEngines = new Set<Engine>();
      let latestNativeEngine: Engine | undefined;
      let retryTurnId: string | undefined;
      let observedNativeSessionId: string | undefined;
      // P1 请求级超时（每回合/每次尝试一把 deadline）：pump 的每条 SDK 消息喂 activity()；
      // 客户交互（InteractionGate）、工具执行、abort 清理期间 pause()；P2 网络暂停复用同一中性接口。
      let requestDeadline: RequestDeadline | undefined;
      let requestGateUnsubscribe: (() => void) | undefined;
      let requestAbortUnsubscribe: (() => void) | undefined;
      let requestAttempt = 0;
      let retryExhausted = false;
      /** 最近一次请求失败时的可重放性（true = 当时无文本/thinking/工具/客户交互副作用）。 */
      let lastFailureReplaySafe: boolean | undefined;
      let promptStartedAt = 0;
      let temporaryDirectory: string | undefined;
      let teardownError: Error | undefined;
      const removeTemporaryDirectory = async () => {
        if (!temporaryDirectory) return;
        // Query.close requests shutdown while the Windows CLI can still flush its private session metadata.
        // Retry only this owned directory cleanup. A persistent filesystem error still rejects disposal.
        await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 4, retryDelay: 40 });
        temporaryDirectory = undefined;
      };
      // A failed/cancelled compatibility attempt stays local to its prompt.
      let reasoningCompatible = false;
      let reasoningConfigReported = false;
      let lastFailureText: string | undefined;
      const diagnostics = createDiagnosticLogger({ component: "provider.claude", projectRoot: options.projectRoot, roleId: role.id });
      const events = createQueue<SessionEvent>();
      const emit = (turn: Turn, kind: SessionEvent["kind"], summary: string, detail?: unknown) => {
        if (turn.controller.signal.aborted && kind !== "settled") return;
        if (turn.recoveryAttempt && kind !== "settled") {
          if ((detail as { source?: string })?.source === "system") return;
          turn.replayUnsafe = true;
        }
        events.push({ runtime: "claude", roleId: role.id, turnId: turn.id, kind, summary: redact(summary), detail,
          ...(turn.recoveryAttempt && { recoveryAttempt: turn.recoveryAttempt }) });
      };
      const emitReasoningSystem = (turn: Turn, state: "configured" | "trying" | "compatible" | "request-error", summary: string) =>
        emit(turn, "message", summary, { source: "system", reasonCode: "claude-reasoning", state });
      // G-5 reasoning facts: raw only — the Service's single projection point (projectReasoningDetail)
      // does redaction/budgeting; the adapter never pre-redacts and never renders. The bundled CLI
      // 2.1.299 frames carry no real per-segment duration signal (probe A1), so durationMs is never set.
      const emitReasoning = (turn: Turn, facts: RuntimeReasoningFactsV1) => {
        emit(turn, "message", REASONING_EVENT_SUMMARY, { version: 1, source: "reasoning", reasoning: facts });
      };
      // A projection is already protected. Never feed its identities back through redact/emit.
      const projectionDiagnostic = (code: "PROJECTION_FAILED" | "CALL_CONTEXT_UNATTRIBUTED") => {
        events.push({ runtime: "claude", kind: "message", summary: "工具展示诊断",
          detail: { version: 1, source: "tool-display-diagnostic", code } });
      };
      const emitTool = (turn: Turn, facts: RuntimeToolEventFactsV1, legacyKind: SessionEvent["kind"], legacySummary: string) => {
        if (turn.controller.signal.aborted) return;
        if (turn.recoveryAttempt) turn.replayUnsafe = true;
        if (!options.projectToolEvent) {
          emit(turn, legacyKind, legacySummary, { toolCallId: facts.toolCallId, toolName: facts.toolName });
          return;
        }
        try {
          const event = options.projectToolEvent({ ...facts, runtime: "claude", roleId: role.id, turnId: turn.id }, redact);
          events.push(turn.recoveryAttempt ? { ...event, recoveryAttempt: turn.recoveryAttempt } : event);
        } catch { if (!turn.recoveryAttempt) projectionDiagnostic("PROJECTION_FAILED"); }
      };
      const emitUnattributed = () => {
        if (!options.projectToolEvent) { projectionDiagnostic("CALL_CONTEXT_UNATTRIBUTED"); return; }
        try {
          const event = options.projectToolEvent({ origin: "diagnostic", code: "CALL_CONTEXT_UNATTRIBUTED" }, redact);
          // No active-turn fallback: an unknown hook does not identify a business call.
          events.push(event);
        } catch { projectionDiagnostic("PROJECTION_FAILED"); }
      };
      // One honest status pass per engine (G-4 V2 P1, assessment §2.5): failed/needs-auth installed
      // servers surface a category-classified line; the turn proceeds regardless and a status query
      // failure is swallowed. Only the error category (leading CODE token, else a bounded first
      // segment) is reported — never the full error body. Servers still pending at this instant
      // (e.g. a hanging connect) stay silent this round; their tools are simply absent.
      const reportInstalledServerStatus = async (current: Engine, turn: Turn): Promise<void> => {
        if (turn.recoveryAttempt || installedNames.size === 0) return;
        let entries: SDK.McpServerStatus[];
        try { entries = await current.query.mcpServerStatus(); } catch { return; }
        for (const entry of entries) {
          if (!installedNames.has(entry.name) || (entry.status !== "failed" && entry.status !== "needs-auth")) continue;
          const error = typeof entry.error === "string" ? entry.error.trim() : "";
          const category = /^([A-Z][A-Z0-9_]*)\b/.exec(error)?.[1] ?? (error === "" ? entry.status : error.split(/[\n(,]/)[0]!.slice(0, 80));
          emit(turn, "message", `已安装 MCP「${entry.name}」未连接：${category}`);
        }
      };
      // P1 请求级 deadline 生命周期（停止/暂停/恢复）。暂停引用计数：交互闸、工具执行、abort 清理可嵌套，
      // P2 网络暂停接同一 `pause()/resume()`。网络监听绑定到**当前 attempt 的 deadline**：
      // 离线 ⇒ 暂停（计时停走，不触发请求超时）；恢复 ⇒ 继续；离线超过窗口 ⇒ network-offline-timeout。
      let networkUnsubscribe: (() => void) | undefined;
      let networkPaused = false;
      let networkOfflineSince: number | undefined;
      let networkWindow: ReturnType<typeof setTimeout> | undefined;
      const stopNetworkWatch = (): void => {
        networkUnsubscribe?.();
        networkUnsubscribe = undefined;
        if (networkWindow !== undefined) {
          clearTimeout(networkWindow);
          networkWindow = undefined;
        }
        networkPaused = false;
        networkOfflineSince = undefined;
      };
      const pauseRequestForNetwork = (turn: Turn, offlineAt: number): void => {
        if (networkPaused || disposed || turn.controller.signal.aborted) return;
        networkPaused = true;
        networkOfflineSince = offlineAt;
        requestDeadline?.pause();
        diagnostics.record("network.request.pause", { turnId: turn.id, attempt: requestAttempt, state: "offline", mode: "claude" });
        emit(turn, "message", "网络已断开，当前请求的计时已暂停；恢复后继续。", { source: "system", reasonCode: "network-offline", state: "offline" });
        if (Number.isFinite(networkRetryWindowMs) && networkRetryWindowMs > 0) {
          networkWindow = setTimeout(() => {
            networkWindow = undefined;
            if (!networkPaused || disposed || turn.controller.signal.aborted) return;
            const offlineMs = Math.max(0, Date.now() - (networkOfflineSince ?? Date.now()));
            // 只记录元数据（时长/次数）；不记录 prompt/URL/凭据。终态 failed + errorCode，不自动重放。
            diagnostics.record("network.request.timeout", {
              turnId: turn.id, attempt: requestAttempt, errorCode: NETWORK_OFFLINE_TIMEOUT,
              timeoutMs: networkRetryWindowMs, durationMs: Math.round(offlineMs), mode: "offline-window",
            });
            turn.reject(createNetworkOfflineFailure(requestAttempt, !turn.replayUnsafe && !turn.interactionSeen, offlineMs));
          }, networkRetryWindowMs);
        }
      };
      const resumeRequestForNetwork = (turn: Turn): void => {
        if (!networkPaused) return;
        networkPaused = false;
        networkOfflineSince = undefined;
        if (networkWindow !== undefined) {
          clearTimeout(networkWindow);
          networkWindow = undefined;
        }
        requestDeadline?.resume();
        diagnostics.record("network.request.resume", { turnId: turn.id, attempt: requestAttempt, state: "online", mode: "claude" });
        emit(turn, "message", "网络已恢复，暂停的请求继续。", { source: "system", reasonCode: "network-offline", state: "online" });
      };
      /** 绑定本次 attempt 的网络状态订阅；当前已离线则立即暂停（先 pause 再 start 是合法顺序）。 */
      const startNetworkWatch = (turn: Turn): void => {
        stopNetworkWatch();
        if (networkGate === undefined) return;
        networkUnsubscribe = networkGate.onChange((state) => {
          if (state.online) resumeRequestForNetwork(turn);
          else pauseRequestForNetwork(turn, Number.isFinite(state.at) ? state.at : Date.now());
        });
        const current = networkGate.current();
        if (!current.online) pauseRequestForNetwork(turn, current.at);
      };
      const stopRequestDeadline = (): void => {
        requestDeadline?.stop();
        requestDeadline = undefined;
        requestGateUnsubscribe?.();
        requestGateUnsubscribe = undefined;
        requestAbortUnsubscribe?.();
        requestAbortUnsubscribe = undefined;
        stopNetworkWatch();
      };
      const pauseRequestTimer = (turn?: Turn): void => { if (turn === undefined || turn === active) requestDeadline?.pause(); };
      const resumeRequestTimer = (turn?: Turn): void => { if (turn === undefined || turn === active) requestDeadline?.resume(); };
      // P1：请求级超时错误原样上抛（name=RequestTimeoutError，code=request-timeout-*），不得被
      // 「Claude SDK 运行失败」包装吞掉 code；P2 网络离线超窗错误同理原样上抛；AbortError/TimeoutError
      // （最后兜底）语义不变。
      const safeFailure = (error: unknown) => isRequestTimeoutFailure(error) || isNetworkOfflineFailure(error)
        ? error
        : error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)
          ? error : new Error(`Claude SDK 运行失败：${redact(error instanceof Error ? error.message : String(error))}`);
      const closeEngine = (current: Engine) => {
        if (current.closed) return;
        current.closed = true;
        current.stopRequested = true;
        stopRequestDeadline();
        current.contexts.clear();
        current.nativeTurns.clear();
        current.pendingInputs.clear();
        current.nativeCalls.clear();
        current.controller.abort();
        current.input.close();
        if (engine === current) engine = undefined;
        // A closed engine can never deliver the in-flight turn's result; settle its done promise here
        // too so prompt() cannot hang when no other path rejected it (e.g. abort/dispose racing).
        active?.reject(abortError());
        try { current.query.close(); }
        catch (error) { teardownError = current.recovery ? new Error("Claude SDK 清理失败") : safeFailure(error); active?.reject(teardownError); }
      };
      const waitForCleanup = async (turn: Turn, work: () => Promise<void>, timeoutMs: number): Promise<boolean> => {
        const signal = turn.hostStop.signal;
        if (signal.aborted || timeoutMs <= 0) return false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const cancelled = Promise.withResolvers<boolean>();
        const stop = () => cancelled.resolve(false);
        signal.addEventListener("abort", stop, { once: true });
        try {
          timer = setTimeout(stop, timeoutMs);
          return await Promise.race([work().then(() => true), cancelled.promise]);
        } catch { return false; }
        finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
      };
      const inspectNative = (): RuntimeNativeLifecycleFacts => {
        const engines = [...observedEngines];
        const latest = latestNativeEngine?.promptFact;
        const activeTools = engines.flatMap(current => [...current.observedTools.values()]);
        const pendingPumps = engines.filter(current => !current.pumpEnded);
        const stopping = engines.some(current => current.stopRequested && (!current.pumpEnded || current.observedTools.size > 0));
        return {
          instanceId, roleId: role.id, runtime: "claude",
          ...(observedNativeSessionId ? { nativeSessionId: observedNativeSessionId } : {}),
          ...(latest?.coreTurnId ? { coreTurnId: latest.coreTurnId } : {}),
          ...(latest?.nativeTurnId ? { nativeTurnId: latest.nativeTurnId } : {}),
          status: activeTools.length || latest?.state === "running" ? stopping ? "stopping" : "running" : "unknown",
          promptState: latest?.state ?? "not-started", observedAt: new Date().toISOString(),
          ...(latest?.settledAt ? { settledAt: latest.settledAt } : {}),
          // This observes the Query message iterator only, never the CLI process or its HTTP socket.
          transport: { kind: "unknown", state: engines.length === 0 ? "unknown" : pendingPumps.length ? "open" : engines.some(current => current.pumpFailed) ? "unknown" : "closed" },
          activeTools, processes: [], processCoverage: "unknown",
          reasons: [
            "Claude SDK Query exposes no owned PID, descendant-tree inventory, process exit/close event or exit code; process coverage is unknown.",
            "Query.close(): void and interrupt acknowledgement do not verify CLI exit, HTTP completion or descendant shutdown.",
            ...(teardownError ? ["SDK query.close failed; shutdown remains unverified."] : []),
            ...(pendingPumps.length ? ["Query message pump has not finished; local turn rejection/dispose is not native settlement."] : []),
            ...(engines.some(current => current.pumpFailed) ? ["Query message pump failed; underlying transport closure is unverified."] : []),
            ...(activeTools.length ? ["Observed tool callbacks or native calls remain unfinished."] : []),
          ],
        };
      };
      const nativeLifecycle: NonNullable<RoleSession["nativeLifecycle"]> = {
        instanceId, inspect: inspectNative,
        async stopAndInspect(input, signal) {
          if (input.expectedInstanceId !== instanceId) throw new Error("Claude native instance mismatch");
          const target = latestNativeEngine?.promptFact;
          if (input.expectedCoreTurnId !== undefined && input.expectedCoreTurnId !== (active ? active.coreTurnId : target?.coreTurnId)) throw new Error("Claude native core turn mismatch");
          if (!Number.isFinite(input.timeoutMs) || input.timeoutMs < 0) throw new Error("Claude native stop timeout must be finite and non-negative");
          if (signal?.aborted) return inspectNative();
          active?.hostStop.abort();
          active?.controller.abort();
          for (const current of observedEngines) {
            if (current.stopRequested) continue;
            current.stopRequested = true;
            // Request owned SDK shutdown, but never interpret either return as an exit event.
            try { void current.query.interrupt().catch(() => {}); } catch { /* inspect stays conservative */ }
            closeEngine(current);
          }
          diagnostics.record("native.stop.request", { state: "stopping", count: observedEngines.size });
          const until = Date.now() + input.timeoutMs;
          while (!signal?.aborted && latestNativeEngine?.promptFact === target &&
            [...observedEngines].some(current => !current.pumpEnded || current.observedTools.size > 0) && Date.now() < until) {
            await new Promise<void>(resolve => {
              const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); resolve(); };
              const timer = setTimeout(finish, Math.min(10, Math.max(0, until - Date.now())));
              signal?.addEventListener("abort", finish, { once: true });
            });
          }
          if (latestNativeEngine?.promptFact !== target) throw new Error("Claude native core turn changed during stop");
          return inspectNative();
        },
      };
      const resumeFailed = (current: Engine) => {
        if (!current.resumeId) return;
        nativeId = undefined;
        contextSource = "recovered";
        warning = "Claude 原生会话恢复未确认，当前轮失败；当前输入未自动重试，下一条输入将新建上下文。ANS 历史仅为可读回放。";
        current.resumeId = undefined;
      };
      // Empty options alone restore CLI defaults. Compatibility also needs the child env below.
      const reasoningOptions = (compatible: boolean): Pick<SDK.Options, "thinking" | "effort"> => {
        if (compatible) return {};
        const configured = options.reasoningEffort;
        if (configured === "off") return { thinking: { type: "disabled" } };
        if (configured === "low" || configured === "medium" || configured === "high" || configured === "xhigh") return { effort: configured };
        return {};
      };
      const reviewValidators = new Map<string, (args: unknown) => boolean>();
      const startEngine = async (turn: Turn, compatible: boolean): Promise<Engine> => {
        // 工厂或绑定后的配置漂移必须在加载 SDK 前被拒绝。
        assertMode(role);
        if (engine && !engine.closed) {
          if (engine.recovery !== !!turn.recoveryAttempt) throw new Error("Claude recovery mode changed");
          return engine;
        }
        if (verifier && latestNativeEngine && !(turn.recoveryAttempt && turn.recoveryAttempt > 1 && retryTurnId === turn.id)
          && (nativeId || latestNativeEngine.promptFact?.wireUuid !== turn.sdkUuid)) {
          throw new Error("Claude verifier session ended before the next prompt");
        }
        teardownError = undefined;
        if (!storage && nativeId) { nativeId = undefined; warning = "Claude 活会话已中断；下一条输入将新建上下文。"; }
        const sdk = await (dependencies.loadSdk?.() ?? import("@anthropic-ai/claude-agent-sdk"));
        const z = await (dependencies.loadZod?.() ?? import("zod"));
        if (turn.controller.signal.aborted || disposed) {
          await removeTemporaryDirectory();
          throw abortError();
        }
        const apiKey = env[credentialName]?.trim();
        if (!apiKey) throw new Error(`Claude 缺少 API key：${credentialName}`);
        let configDirectory: string;
        if (storage) {
          if (!storage.prepareNativeDirectory) throw new Error("Claude 持久存储缺少 prepareNativeDirectory 安全能力");
          await storage.prepareNativeDirectory();
          configDirectory = storage.nativeDirectory;
        } else {
          temporaryDirectory ??= await mkdtemp(join(tmpdir(), "ans-claude-"));
          configDirectory = temporaryDirectory;
        }
        if (turn.controller.signal.aborted || disposed) {
          await removeTemporaryDirectory();
          throw abortError();
        }
        const childEnv: Record<string, string | undefined> = {};
        for (const key of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "WINDIR", "LANG", "LC_ALL"]) if (env[key] !== undefined) childEnv[key] = env[key];
        childEnv.ANTHROPIC_API_KEY = apiKey;
        childEnv.CLAUDE_CONFIG_DIR = configDirectory;
        childEnv.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS = "0";
        if (review || turn.recoveryAttempt) {
          childEnv.CLAUDE_CODE_MAX_RETRIES = "0";
          childEnv.CLAUDE_CODE_NONSTREAMING_TIMEOUT_RETRIES = "0";
          childEnv.CLAUDE_CODE_DISABLE_REFUSAL_RETRY = "1";
        }
        if (compatible) {
          childEnv.CLAUDE_CODE_EFFORT_LEVEL = "unset";
          childEnv.CLAUDE_CODE_DISABLE_THINKING = "1";
        }
        const baseUrl = options.baseUrl?.trim() || env.ANTHROPIC_BASE_URL?.trim();
        if (baseUrl) {
          let url: URL;
          try { url = new URL(baseUrl); } catch { throw new Error("Claude base URL 格式无效"); }
          if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Claude base URL 必须是 HTTP(S) 且不包含用户名或密码");
          childEnv.ANTHROPIC_BASE_URL = baseUrl;
        }
        // SDK 加载和配置目录准备会让出执行，注册前再核对工具集。
        assertMode(role);
        const names = new Set(options.tools.map((tool) => `mcp__ans__${tool.name}`));
        if (names.size !== options.tools.length || options.tools.some((tool) => !/^[a-zA-Z0-9_-]+$/.test(tool.name))) throw new Error("Claude ANS 工具名无效或重复");
        const controller = new AbortController();
        const input = createQueue<SDK.SDKUserMessage>();
        // Register complete Zod objects through the supported MCP instance API. SDK tool()'s raw shape
        // cannot preserve additionalProperties at the root; MCP registerTool accepts a Zod object.
        const server = sdk.createSdkMcpServer({ name: "ans", version: "1.0.0", tools: [] });
        server.timeout = MCP_TOOL_TIMEOUT_MS;
        const current: Engine = { query: undefined as unknown as SDK.Query, input, controller, closed: false, resumeId: nativeId, statusReported: false, toolTail: Promise.resolve(), pumpEnded: false, pumpFailed: false, stopRequested: false, recovery: !!turn.recoveryAttempt, observedTools: new Map(), contexts: new Map(), nativeTurns: new Map(), pendingInputs: new Map(), nativeCalls: new Map() };
        // Actual registration order/targets of this engine's ANS MCP server (P1.6 §4.6 appTools source);
        // pushed only after registerTool accepts the tool, so a schema failure can never be reported.
        const registeredToolNames: string[] = [];
        for (const tool of options.tools) {
          const protectedSchema = claudeAbsentPropertiesSchema(tool.inputSchema);
          if (review) {
            const schema = toClaudeSchema(protectedSchema, z);
            reviewValidators.set(`mcp__ans__${tool.name}`, args => schema.safeParse(args).success);
          }
          const inputSchema = claudeMcpInputSchema(claudeToolInputWithCallContext(protectedSchema), tool.name);
          server.instance.registerTool(tool.name, {
            description: tool.description,
            inputSchema: toClaudeSchema(inputSchema, z),
            annotations: verifier
              ? { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
              : judgeMode
              ? { readOnlyHint: chiefDecision === undefined, destructiveHint: false, openWorldHint: false }
              : { readOnlyHint: tool.name === "read_file", destructiveHint: tool.name !== "read_file", openWorldHint: tool.name === "run_shell" },
            _meta: { "anthropic/alwaysLoad": true },
          }, async (args, extra) => {
            // PreToolUse recorded the ORIGINAL turn. RequestHandlerExtra has no turn/tool-use ID;
            // never attribute a delayed old callback by whichever turn happens to be active now.
            const inputArgs = args as Record<string, unknown>;
            const token = typeof inputArgs[CALL_CONTEXT_ARG] === "string" ? inputArgs[CALL_CONTEXT_ARG] : undefined;
            const context = token ? current.contexts.get(token) : undefined;
            if (token) current.contexts.delete(token);
            const callTurn = context?.toolName === tool.name ? context.turn : undefined;
            const signal = AbortSignal.any([controller.signal, ...(callTurn && context ? [callTurn.controller.signal, context.signal] : []), extra.signal]);
            const toolCallId = verifier && context ? context.toolUseId : `${callTurn?.id ?? "idle"}:${context?.toolUseId ?? randomUUID()}`;
            const { [CALL_CONTEXT_ARG]: _privateContext, ...publicArgs } = inputArgs;
            // The one-use token points to the original PreToolUse prompt, independent
            // of the core's active turn when this MCP request eventually runs.
            const verifierSourceTurnId = boundReview ? callTurn?.coreTurnId : undefined;
            if (boundReview && (!verifierSourceTurnId || !callTurn?.review?.matchesClaim(toolCallId, publicArgs))) {
              if (context?.turn === active && context?.turn.coreTurnId) review?.conflict?.(context.turn.coreTurnId, toolCallId);
              return { content: [{ type: "text" as const, text: VERIFIER_REVIEW_REJECTION_MESSAGE }], isError: true };
            }
            current.observedTools.set(toolCallId, { id: toolCallId, name: tool.name, ...(callTurn?.coreTurnId ? { turnId: callTurn.coreTurnId } : {}) });
            const run = current.toolTail.then(async () => {
              if (!callTurn || callTurn !== active || signal.aborted || current.closed) return { content: [{ type: "text" as const, text: "原始工具请求上下文无效或已结束，工具未执行" }], isError: true };
              if (callTurn.verifierReplies?.has(toolCallId)) {
                return { content: [{ type: "text" as const, text: "Verifier tool ID still awaiting delivery" }], isError: true };
              }
              callTurn.replayUnsafe = true;
              const facts = { toolCallId, toolName: tool.name, input: { rule: tool.displayInputRule, args: publicArgs } };
              emitTool(callTurn, { ...facts, phase: "start", origin: "handler-start" }, "tool_call", tool.name);
              try {
                // P1：工具执行期间请求空闲计时停走（工具自身的 10min/60s 时限负责它自己的挂起）。
                pauseRequestTimer(callTurn);
                let result: Awaited<ReturnType<typeof tool.handler>>;
                try {
                  result = await tool.handler({ name: tool.name, args: publicArgs, signal, toolCallId,
                    ...(verifierSourceTurnId && { verifierSourceTurnId }) });
                } finally {
                  callTurn.review?.finishCall();
                  resumeRequestTimer(callTurn);
                }
                if (signal.aborted || current.closed) return { content: [{ type: "text" as const, text: "本轮已中止，工具结果已丢弃" }], isError: true };
                // 工具结果附图（同轮设计 §6.4）：仅 ok:true 且载荷合法时映射为 MCP image 块；
                // 图片 data/base64 原引用透传，绝不经过 redact。事件 facts 只带白名单标量：
                // 剔除 images（潜在 base64）后才交给 projector/diagnostics。
                const imageMapping = mapClaudeToolResultImages(result);
                const message = redact(result.message);
                const text = imageMapping.invalid
                  ? `${message}（Claude 适配器：工具结果中的图片数据非法，未向模型提供任何图片；本轮不要假装已看到。）`
                  : message;
                const effectiveOk = result.ok && !imageMapping.invalid;
                const { images: _toolResultImages, verifierReplyId, ...resultFacts } = result;
                const eventResult = imageMapping.invalid
                  ? { ...resultFacts, ok: false, message: `${result.message}（Claude 适配器：工具结果中的图片数据非法，未向模型提供任何图片；本轮不要假装已看到。）` }
                  : resultFacts;
                emitTool(callTurn, { ...facts, phase: "result", origin: "handler-result", result: eventResult }, effectiveOk ? "accepted" : "denied", verifier ? tool.name : text);
                // MCP completion alone says nothing about what the CLI handed back to the conversation.
                if (verifier && effectiveOk && verifierReplyId) {
                  const confirm = (echoed: string) => !signal.aborted &&
                    tool.confirmVerifierDelivery!(verifierReplyId, toolCallId, echoed);
                  if (callTurn.review) callTurn.review.reply(toolCallId, text, () => confirm(text));
                  else {
                    callTurn.verifierReplies ??= new Map();
                    callTurn.verifierReplies.set(toolCallId, confirm);
                  }
                }
                const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [{ type: "text", text }];
                if (effectiveOk) for (const image of imageMapping.images) content.push(image);
                return { content, isError: !effectiveOk };
              } catch (error) {
                const message = `${tool.name} 执行失败；ANS 治理能力未返回成功`;
                if (!signal.aborted && !current.closed) emitTool(callTurn, { ...facts, phase: "result", origin: "handler-result",
                  error: !callTurn.recoveryAttempt && error instanceof Error ? { message: error.message } : {} }, "denied", message);
                return { content: [{ type: "text" as const, text: message }], isError: true };
              }
            });
            current.toolTail = run.then(() => {}, () => {});
            try { return await run; }
            finally { current.observedTools.delete(toolCallId); }
          });
          registeredToolNames.push(tool.name);
        }
        // Web search capability bit (construction-time env snapshot). Default off is fail-closed:
        // unset/0/off/unknown keeps tools/allowedTools/hooks exactly as before. 判断模式强制关闭：
        // 忽略 ANS_CLAUDE_WEB_SEARCH，网络工具不得进入只读判断会话（PM 评审 §6.1/A35）。
        const webSearchEnabled = !isolated && options.webSearch !== false && ["1", "on"].includes((env.ANS_CLAUDE_WEB_SEARCH ?? "").trim().toLowerCase());
        const queryOptions: SDK.Options = {
          cwd: options.projectRoot, systemPrompt: systemPrompt(role),
          tools: webSearchEnabled ? ["WebSearch"] : [],
          // SDK 事实（真机诊断 CLAUDE_SDK_CAN_USE_TOOL_SHADOWED）：裸 allowedTools 条目会在
          // canUseTool 之前自动放行整个工具。本适配器的逐次拦截一直由 PreToolUse hook 承担
          // （hook deny 先于 allowedTools）；隔离会话的 allowedTools 只含经校验的注入集合。
          allowedTools: [...names, ...installedAllowedTools, ...(webSearchEnabled ? ["WebSearch"] : [])],
          // 判断模式第三层结构性禁用：内置原生工具显式钉死（tools:[] 已清空内置面；strictMcpConfig
          // 保证只有注入的 ans server；PreToolUse 复核工具名、SDK 来源和轮次）。
          // 普通角色会话不出现该字段（逐字不变）。
          ...(isolated ? { disallowedTools: [...CLAUDE_JUDGE_DISALLOWED_TOOLS] } : {}),
          settingSources: [], strictMcpConfig: true,
          skills: [], plugins: [], settings: { disableAllHooks: true }, extraArgs: { "disable-slash-commands": null },
          mcpServers: { ans: server, ...installedMcpConfigs }, env: childEnv, abortController: controller,
          persistSession: !!storage, ...(nativeId ? { resume: nativeId } : {}),
          ...(review && { includePartialMessages: true }),
          ...(options.modelId?.trim() || env.ANS_CLAUDE_MODEL?.trim() ? { model: options.modelId?.trim() || env.ANS_CLAUDE_MODEL?.trim() } : {}),
          ...reasoningOptions(compatible),
          canUseTool: async () => ({ behavior: "deny", message: chiefDecision
            ? `有界幕僚会话仅允许已注册的 ${CHIEF_DECISION_TOOL_NAME}` : judgeMode
            ? "判断会话仅允许已注册的只读 judge 工具"
            : "仅允许已注册且预批准的 ANS MCP 工具" }),
          hooks: {
            UserPromptSubmit: [{ hooks: [async (hook, _toolUseID, hookOptions) => {
              if (hook.hook_event_name !== "UserPromptSubmit") return {};
              // Native prompt_id is NOT the supplied SDK UUID (bundled CLI 2.1.299 probe).
              // Only the adapter-owned FIRST wire prefix may associate the native hook.
              const transportUuid = INPUT_CONTEXT_PREFIX.exec(hook.prompt)?.[1];
              const turn = transportUuid ? current.pendingInputs.get(transportUuid) : undefined;
              if (!hook.prompt_id || !turn || turn !== active || turn.controller.signal.aborted || controller.signal.aborted || hookOptions.signal.aborted || current.nativeTurns.has(hook.prompt_id)
                || verifier && (!hook.session_id || nativeId && hook.session_id !== nativeId)) {
                return { decision: "block", reason: "ANS 无法确认原始请求轮次" };
              }
              current.nativeTurns.set(hook.prompt_id, { turn, signal: hookOptions.signal });
              turn.submittedSession = hook.session_id;
              turn.review?.submit(hook.session_id, hook.prompt.replace(INPUT_CONTEXT_PREFIX, ""));
              if (current.promptFact?.wireUuid === turn.sdkUuid) {
                current.promptFact.nativeTurnId = hook.prompt_id;
                if (current === latestNativeEngine && hook.session_id) observedNativeSessionId = hook.session_id;
              }
              current.pendingInputs.delete(transportUuid!);
              return {};
            }] }],
            PreToolUse: [{ hooks: [async (hook, _toolUseID, hookOptions) => {
            if (hook.hook_event_name !== "PreToolUse") return {};
            const original = hook.prompt_id ? current.nativeTurns.get(hook.prompt_id) : undefined;
            const originalTurn = original?.turn;
            if (current.recovery && !current.closed && active) active.ambiguous = active.replayUnsafe = true;
            // 隔离会话按各自的白名单放行已注册且绑定活动轮次的工具。
            const nativeMatch = !verifier || (hook.session_id === observedNativeSessionId && hook.tool_use_id?.trim()
              && (!_toolUseID || _toolUseID === hook.tool_use_id) && !originalTurn?.verifierReplies?.has(hook.tool_use_id));
            const validHook = !!(nativeMatch && names.has(hook.tool_name) && (!isolated || isolatedToolNames.has(hook.tool_name.slice("mcp__ans__".length))) && hook.mcp_server?.name === "ans" && hook.mcp_server.source === "sdk" && originalTurn && originalTurn === active && !originalTurn.controller.signal.aborted && !original!.signal.aborted && !controller.signal.aborted && !hookOptions.signal.aborted && hook.tool_input && typeof hook.tool_input === "object" && !Array.isArray(hook.tool_input));
            if (review && !await originalTurn?.review?.claim(hook.tool_use_id, hook.tool_name, hook.tool_input, validHook)) {
              const reason = originalTurn?.coreTurnId && review.rejectionMessage?.(originalTurn.coreTurnId, hook.tool_use_id);
              return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason ?? VERIFIER_REVIEW_REJECTION_MESSAGE } };
            }
            if (validHook && originalTurn && !originalTurn.controller.signal.aborted && !controller.signal.aborted && !hookOptions.signal.aborted) {
              originalTurn.replayUnsafe = true;
              const token = randomUUID();
              current.contexts.set(token, { turn: originalTurn, toolName: hook.tool_name.slice("mcp__ans__".length), toolUseId: hook.tool_use_id, signal: AbortSignal.any([original!.signal, hookOptions.signal]) });
              return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { ...hook.tool_input as Record<string, unknown>, [CALL_CONTEXT_ARG]: token } } };
            }
            // Installed foreign MCP allow branch (G-4 V2 P1). The P0 probe froze process-server
            // provenance as source "dynamic" (test/claude-adapter/mcp-surface-loopback.probe.ts);
            // strictMcpConfig + empty settings/plugins/agents means a provenance name can only be one
            // we injected. No updatedInput — the model's arguments must reach the third-party server
            // unchanged and the ANS call-context token must never leak outside mcp__ans__ (WebSearch
            // branch precedent). allowedTools only carries the server-level auto-allow fallback.
            if (hook.mcp_server && installedNames.has(hook.mcp_server.name) && hook.mcp_server.source === "dynamic" && hook.tool_name.startsWith(`mcp__${hook.mcp_server.name}__`) && originalTurn && originalTurn === active && !originalTurn.controller.signal.aborted && !original!.signal.aborted && !controller.signal.aborted && !hookOptions.signal.aborted) {
              current.observedTools.set(`native:${hook.tool_use_id}`, { id: `${originalTurn.id}:${hook.tool_use_id}`, name: hook.tool_name, ...(originalTurn.coreTurnId ? { turnId: originalTurn.coreTurnId } : {}) });
              originalTurn.replayUnsafe = true;
              // P1：原生（外来 MCP）工具执行期间请求空闲计时停走，结果帧到达时恢复。
              pauseRequestTimer(originalTurn);
              emitTool(originalTurn, { origin: "native-start", phase: "start", toolName: hook.tool_name,
                toolCallId: `${originalTurn.id}:${hook.tool_use_id}`,
                input: { rule: "none", args: hook.tool_input !== null && typeof hook.tool_input === "object" && !Array.isArray(hook.tool_input) ? hook.tool_input as Record<string, unknown> : {} } }, "tool_call", hook.tool_name);
              return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
            }
            // Built-in WebSearch auto-allow (capability bit on, bound live turn only). This branch is
            // REQUIRED even though allowedTools lists WebSearch: hook deny precedes allowedTools, so
            // without it the fallback below would kill every search. No updatedInput — the model's
            // query must reach the tool unchanged.
            if (webSearchEnabled && hook.tool_name === "WebSearch" && !hook.mcp_server && originalTurn && originalTurn === active && !originalTurn.controller.signal.aborted && !original!.signal.aborted && !controller.signal.aborted && !hookOptions.signal.aborted) {
              current.observedTools.set(`native:${hook.tool_use_id}`, { id: `${originalTurn.id}:${hook.tool_use_id}`, name: "WebSearch", ...(originalTurn.coreTurnId ? { turnId: originalTurn.coreTurnId } : {}) });
              originalTurn.replayUnsafe = true;
              // P1：原生 WebSearch 执行期间请求空闲计时停走，结果帧到达时恢复。
              pauseRequestTimer(originalTurn);
              return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
            }
            if (originalTurn) {
              const tool = options.tools.find((candidate) => `mcp__ans__${candidate.name}` === hook.tool_name);
              const blocked = chiefDecision ? "拒绝幕僚会话中的越权工具或已中止轮次的调用" : judgeMode
                ? "拒绝非判断工具或已中止轮次的调用" : "拒绝非 ANS 工具或已中止轮次的调用";
              emitTool(originalTurn, { origin: "governance-hook", phase: "blocked", toolName: tool?.name ?? hook.tool_name,
                toolCallId: `${originalTurn.id}:${hook.tool_use_id}`,
                result: { ok: false, message: blocked } }, "denied", blocked);
            } else if (!current.recovery) emitUnattributed();
            return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: chiefDecision
              ? `有界幕僚会话仅允许当前轮注册的 ${CHIEF_DECISION_TOOL_NAME}` : judgeMode
              ? `判断会话仅允许 ${options.tools.map((tool) => tool.name).join("/")}`
              : "仅允许当前轮注册的 ANS MCP 工具" } };
          }] }],
          },
        };
        current.query = sdk.query({ prompt: input.stream(), options: queryOptions });
        observedEngines.add(current);
        engine = current;
        // P1.6 §4.6：从本次**实际**构造面记录事实（已注册的 ANS 工具名、实际注入的外来 MCP 配置键、
        // 与 `tools` 同源的 WebSearch 开关）。构造失败（schema/query 抛错）不会到达这里，因此报告中
        // 不会出现从未构造成功的工具或 server；`ans` 由本适配器固定装配，不属于外来 MCP。
        applicationToolSurface = {
          source: "application-mediated-tool-surface",
          nativeInstanceId: instanceId, roleId: role.id, runtime: "claude", factory: "claude-sdk-mcp",
          status: "observed", observedAt: new Date().toISOString(),
          appTools: [...registeredToolNames],
          foreignMcpServers: Object.keys(installedMcpConfigs),
          nativeBuiltinTools: webSearchEnabled ? ["WebSearch"] : [],
          reasons: [],
        };
        current.pump = (async () => {
          try {
            // Keep the real query open on a review protocol error until the
            // interrupt below. IteratorClose can otherwise release PreToolUse.
            const messages = review ? (async function* () {
              while (true) {
                const frame = await current.query.next();
                if (frame.done) return;
                yield frame.value;
              }
            })() : current.query;
            for await (const message of messages) {
              const fact = current.promptFact;
              if (message.type === "result" && fact && (current.recovery ? matchesSingleInput(message, fact.wireUuid)
                : message.user_message_uuid === fact.wireUuid || message.user_message_uuids?.includes(fact.wireUuid))) {
                fact.state = "settled"; fact.settledAt = new Date().toISOString();
                if (!verifier && !current.recovery && current === latestNativeEngine) observedNativeSessionId = message.session_id;
              }
              // Observe native tool completion even after local stop seals normal event delivery.
              if (message.type === "user" && typeof message.message.content !== "string") for (const block of message.message.content) {
                if (block.type === "tool_result") current.observedTools.delete(`native:${block.tool_use_id}`);
              }
              const callTurn = active;
              if (current.closed && current.recovery && callTurn && fact?.wireUuid === callTurn.sdkUuid
                && (message.type === "assistant" || message.type === "user" || message.type === "result"
                  || message.type === "tool_progress" || message.type === "stream_event"))
                callTurn.ambiguous = true;
              if (current.closed || !callTurn || callTurn.controller.signal.aborted && !callTurn.interrupting) continue;
              if (callTurn.recoveryAttempt) {
                // API error frames are synthetic, not a completed verifier response.
                // Never confirm delivery from them. Only an individually correlated
                // SDK result can establish that this model request actually ended.
                if (callTurn.interrupting && message.type !== "result") {
                  if (message.type !== "system") callTurn.replayUnsafe = true;
                  continue;
                }
                if (message.type === "system" && message.subtype === "api_retry") {
                  callTurn.firstFailureAt ??= Date.now();
                  callTurn.fault = message.no_response ? { category: "first-byte" }
                    : claudeTransportFault(message.error_status, message.error);
                  if (Number.isSafeInteger(message.retry_delay_ms) && message.retry_delay_ms >= 0)
                    callTurn.fault.retryAfterMs = message.retry_delay_ms;
                  if (review || callTurn.replayUnsafe || callTurn.interactionSeen) {
                    callTurn.replayUnsafe = true;
                    callTurn.reject(new Error("Claude SDK 意外重试"));
                    continue;
                  }
                  callTurn.sdkRetries++;
                  continue;
                }
                if (message.type === "assistant") {
                  if (message.agent_id || message.parent_tool_use_id || message.resume_reason || message.supersedes
                    || (message.user_message_uuid !== undefined || message.user_message_uuids !== undefined)
                      && !matchesSingleInput(message, callTurn.sdkUuid)
                    || message.session_id !== callTurn.submittedSession
                    || message.message.content.some(block => block.type === "tool_use" || block.type === "server_tool_use"))
                    callTurn.ambiguous = callTurn.replayUnsafe = true;
                }
                if (message.type === "assistant" && message.error) {
                  callTurn.firstFailureAt ??= Date.now();
                  callTurn.sdkError = message.error;
                  callTurn.fault = claudeTransportFault(undefined, message.error,
                    message.message.content.filter(block => block.type === "text").map(block => block.text).join("\n"));
                  continue;
                }
                if (message.type === "result") {
                  const matched = !!message.session_id && message.session_id === callTurn.submittedSession
                    && !!fact?.nativeTurnId && current.nativeTurns.get(fact.nativeTurnId)?.turn === callTurn
                    && matchesSingleInput(message, callTurn.sdkUuid) && !current.pendingInputs.has(callTurn.sdkUuid);
                  callTurn.terminalReceived = matched;
                  if (!matched || message.queued_turn_count || message.permission_denials?.length
                    || message.num_turns > 1 || message.subtype === "success" && message.deferred_tool_use)
                    callTurn.ambiguous = callTurn.replayUnsafe = true;
                  if (callTurn.interrupting) {
                    if (!message.is_error) callTurn.replayUnsafe = true;
                    callTurn.interrupting.resolve();
                    continue;
                  }
                  if (!matched || message.subtype !== "success" || message.is_error || callTurn.sdkError) {
                    callTurn.firstFailureAt ??= Date.now();
                    const status = message.subtype === "success" ? message.api_error_status : undefined;
                    const code = message.subtype === "error_max_budget_usd" || callTurn.fault?.category === "quota"
                      ? "billing_error" : message.stop_reason === "refusal" ? "refusal" : callTurn.sdkError;
                    callTurn.fault = claudeTransportFault(status, code, message.subtype === "success" && message.is_error ? message.result : "");
                    // A matched error can outlive the host deadline during SDK cleanup.
                    // Checkpoint it now. Only the later settlement can attest a stop.
                    if (matched && !callTurn.ambiguous && !callTurn.hostStop.signal.aborted && !disposed
                      && (message.is_error === true || message.subtype !== "success")) {
                      const observe = callTurn.observeModelFailure;
                      callTurn.observeModelFailure = undefined;
                      const { category, status } = callTurn.fault;
                      observe?.({ version: 1, category, ...(status !== undefined && { status }), attempts: 1 + callTurn.sdkRetries });
                    }
                    callTurn.reject(new Error("Claude 模型请求失败"));
                    resumeFailed(current);
                    closeEngine(current);
                    continue;
                  }
                }
                if (message.type === "user" || message.type === "tool_progress")
                  callTurn.ambiguous = callTurn.replayUnsafe = true;
                if (message.type === "stream_event" && message.event.type !== "message_start") callTurn.replayUnsafe = true;
              }
              if (callTurn.review) {
                try { callTurn.review.observe(message); }
                catch (error) {
                  callTurn.replayUnsafe = true;
                  diagnostics.record("verifier.delivery.unconfirmed", { turnId: callTurn.id });
                  throw error;
                }
              }
              if (verifier && message.type === "system" && message.subtype === "init"
                && (message.tools.length !== names.size || new Set(message.tools).size !== names.size
                  || message.tools.some(name => !names.has(name)) || message.mcp_servers.length !== 1
                  || message.mcp_servers[0]?.name !== "ans" || message.mcp_servers[0].status !== "connected")) {
                callTurn.reject(new Error("Claude verifier MCP tool catalog unavailable or unexpected"));
                closeEngine(current);
                continue;
              }
              // P1：流活动计数。首字节只认设计口径的四类消息（assistant/user/result/system api_retry）；
              // 其余系统消息（如 init/status）不关闭首字节，但首字节到达后同样重置空闲计时。
              const isFirstByteMessage = message.type === "assistant" || message.type === "user" || message.type === "result"
                || (message.type === "system" && message.subtype === "api_retry");
              if (requestDeadline !== undefined && (requestDeadline.firstByteSeen || isFirstByteMessage) && requestDeadline.activity()) {
                diagnostics.record("request.first-byte", {
                  turnId: callTurn.id,
                  attempt: requestAttempt,
                  durationMs: Math.max(0, Math.round(requestDeadline.firstByteElapsedMs ?? 0)),
                });
              }
              if (message.type === "system" && message.subtype === "api_retry") {
                // SDK 内部 API 重试可见（方案 v1.1 §4.3.3-5 / §6.3）：只记录计数/延迟/状态元数据，
                // 不记录错误正文；SDK 重试期间 ANS **不并发**发起第二次请求（P1 无 ANS 重试；P3 复用该门槛）。
                const retry = message as SDK.SDKAPIRetryMessage;
                diagnostics.record("request.sdk-retry", {
                  turnId: callTurn.id,
                  attempt: retry.attempt,
                  count: retry.max_retries,
                  durationMs: retry.retry_delay_ms,
                  errorCode: typeof retry.error_status === "number" ? String(retry.error_status) : "no-response",
                  ...(retry.no_response !== undefined ? { state: "no-response", timeoutMs: retry.no_response.waited_ms } : {}),
                });
                // 角色日志一行摘要（客户可见的人话；不含错误正文/URL/凭据）。
                emit(callTurn, "message", `接口请求重试中（第 ${retry.attempt}/${retry.max_retries} 次，等待 ${retry.retry_delay_ms}ms）`, { source: "system", reasonCode: "claude-api-retry", state: "retrying" });
                continue;
              }
              if (message.type === "assistant") {
                if (message.error) {
                  lastFailureText = message.message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
                  emitReasoningSystem(callTurn, "request-error", "Claude 接口请求未成功。");
                  continue;
                }
                for (const block of message.message.content) {
                  if (block.type === "tool_use" || block.type === "redacted_thinking" || block.type === "text" && block.text !== "" || block.type === "thinking" && block.thinking !== "") callTurn.replayUnsafe = true;
                  if (block.type === "text") emit(callTurn, "message", block.text);
                  else if (block.type === "thinking") emitReasoning(callTurn, block.thinking === "" ? { text: "", status: "omitted" } : { text: block.thinking, status: "complete" });
                  else if (block.type === "redacted_thinking") emitReasoning(callTurn, { text: "", status: "omitted" });
                  else if (webSearchEnabled && block.type === "tool_use" && block.name === "WebSearch") {
                    // Native call surface only; the query itself stays inside the tool facts (never a message line).
                    const toolCallId = `${callTurn.id}:${block.id}`;
                    current.nativeCalls.set(block.id, { turn: callTurn, toolCallId, toolName: "WebSearch" });
                    current.observedTools.set(`native:${block.id}`, { id: toolCallId, name: "WebSearch", ...(callTurn.coreTurnId ? { turnId: callTurn.coreTurnId } : {}) });
                    emitTool(callTurn, { origin: "native-start", phase: "start", toolName: "WebSearch", toolCallId,
                      input: { rule: "none", args: block.input !== null && typeof block.input === "object" && !Array.isArray(block.input) ? block.input as Record<string, unknown> : {} } }, "tool_call", "WebSearch");
                  } else if (block.type === "tool_use" && installedToolPrefixes.some((prefix) => block.name.startsWith(prefix))) {
                    // Frame-truth registration only: the PreToolUse allow branch already emitted the start
                    // row; this arms the tool_result pairing through the same nativeCalls mechanism.
                    current.nativeCalls.set(block.id, { turn: callTurn, toolCallId: `${callTurn.id}:${block.id}`, toolName: block.name });
                    current.observedTools.set(`native:${block.id}`, { id: `${callTurn.id}:${block.id}`, name: block.name, ...(callTurn.coreTurnId ? { turnId: callTurn.coreTurnId } : {}) });
                  }
                }
              } else if (message.type === "user") {
                if (callTurn.verifierReplies && message.session_id === observedNativeSessionId
                  && message.parent_tool_use_id === null && !("agent_id" in message && message.agent_id) && !message.isSynthetic
                  && !("isReplay" in message && message.isReplay) && message.message.role === "user"
                  && Array.isArray(message.message.content)) {
                  for (const block of message.message.content) {
                    if (block.type !== "tool_result") continue;
                    const confirm = callTurn.verifierReplies.get(block.tool_use_id);
                    if (!confirm) continue;
                    callTurn.verifierReplies.delete(block.tool_use_id);
                    const content = block.content;
                    const echo = typeof content === "string" ? content
                      : content?.length === 1 && content[0]?.type === "text" ? content[0].text : undefined;
                    if (block.is_error || typeof echo !== "string" || !confirm(echo)) {
                      diagnostics.record("verifier.delivery.unconfirmed", { turnId: callTurn.id });
                    }
                  }
                }
                // Native tool results arrive as user tool_result blocks; only tracked native calls are consumed.
                if ((webSearchEnabled || installedToolPrefixes.length > 0) && typeof message.message.content !== "string") for (const block of message.message.content) {
                  if (block.type !== "tool_result") continue;
                  const call = current.nativeCalls.get(block.tool_use_id);
                  if (!call) continue;
                  current.nativeCalls.delete(block.tool_use_id);
                  // P1：原生工具结果到达 ⇒ 恢复请求空闲计时（与 PreToolUse 放行处成对）。
                  resumeRequestTimer(call.turn);
                  const content: ({ type: "text"; text: string } | { type: "unsupported" })[] = [];
                  if (typeof block.content === "string") content.push({ type: "text", text: block.content });
                  else if (Array.isArray(block.content)) for (const item of block.content) content.push(item.type === "text" && typeof item.text === "string" ? { type: "text", text: item.text } : { type: "unsupported" });
                  const text = content.filter((item): item is { type: "text"; text: string } => item.type === "text").map((item) => item.text).join("\n");
                  emitTool(call.turn, { origin: "native-result", phase: "result", toolName: call.toolName, toolCallId: call.toolCallId,
                    native: { isError: block.is_error === true, content } }, block.is_error === true ? "denied" : "accepted", text || call.toolName);
                }
              } else if (message.type === "result") {
                if (message.user_message_uuid && message.user_message_uuid !== callTurn.sdkUuid && !message.user_message_uuids?.includes(callTurn.sdkUuid)) continue;
                if (message.subtype !== "success" || message.is_error) {
                  // Preserve the synthetic API error if this result omits its text.
                  lastFailureText = typeof (message as { result?: unknown }).result === "string" ? (message as { result: string }).result : lastFailureText;
                  // P3：恢复中的会话出现失败结果 ⇒ 如实失败（不在同一 turn 内换新上下文重放）；
                  // 普通引擎的瞬时结果错误且状态可重试时，才允许 replay-safe 重开。
                  const resumeConflict = current.resumeId !== undefined;
                  resumeFailed(current);
                  callTurn.reject(markRetryable(new Error("Claude SDK 本轮返回失败结果"), !resumeConflict && isRetryableResultFailureText(lastFailureText)));
                  closeEngine(current);
                } else if (current.pendingInputs.has(callTurn.sdkUuid)) {
                  callTurn.reject(new Error("Claude 原生输入轮次关联未确认，未执行工具"));
                  closeEngine(current);
                } else if (verifier && message.session_id !== observedNativeSessionId) {
                  callTurn.reject(new Error("Claude verifier native session changed"));
                  closeEngine(current);
                } else if (current.resumeId && message.session_id !== current.resumeId) {
                  resumeFailed(current);
                  callTurn.reject(new Error("Claude SDK 未确认请求的原生会话 ID，恢复失败"));
                  closeEngine(current);
                } else {
                  nativeId = message.session_id;
                  if (current.resumeId) { contextSource = "resumed"; warning = undefined; current.resumeId = undefined; }
                  callTurn.resolve();
                }
              }
            }
            if (!current.closed && active) active.reject(markRetryable(new Error("Claude SDK 事件流结束，未返回当前轮结果"), current.resumeId === undefined));
          } catch (error) {
            current.pumpFailed = true;
            if (!current.closed) {
              // Closing a query with a pending PreToolUse can release the CLI
              // to continue with an error result. Interrupt that turn first.
              if (review) {
                let timer: ReturnType<typeof setTimeout> | undefined;
                try {
                  await Promise.race([current.query.interrupt(), new Promise<void>(resolve => {
                    timer = setTimeout(resolve, 1000);
                  })]);
                } catch {
                  diagnostics.record("verifier.delivery.unconfirmed", { turnId: active?.id });
                } finally { clearTimeout(timer); }
              }
              if (current.recovery && active) {
                active.fault ??= claudeTransportException(error);
                active.firstFailureAt ??= Date.now();
                active.reject(new Error("Claude SDK 事件流失败"));
                return;
              }
              lastFailureText ??= error instanceof Error ? error.message : String(error);
              const resumeConflict = current.resumeId !== undefined;
              resumeFailed(current);
              const failure = safeFailure(error);
              // P3：普通引擎的流/传输错误可安全重开；恢复中的会话、请求超时/网络窗口/abort/
              // 最后兜底都不在此路径重试（各有自身终态语义）。
              const retryable = !resumeConflict && !isRequestTimeoutFailure(failure) && !isNetworkOfflineFailure(failure)
                && !["AbortError", "TimeoutError"].includes(failure.name);
              active?.reject(markRetryable(failure, retryable));
            }
          } finally {
            current.pumpEnded = true;
            if (current.promptFact?.state === "running") {
              current.promptFact.state = "settled";
              current.promptFact.settledAt = new Date().toISOString();
            }
            diagnostics.record("native.pump.finished", { state: current.pumpFailed ? "failed" : "finished" });
            closeEngine(current);
          }
        })();
        return current;
      };

      return {
        runtime: "claude", roleId: role.id,
        nativeLifecycle,
        inspectApplicationToolSurface(): RuntimeApplicationToolSurfaceFacts {
          // P1.6 §4.6：只报告实际构造的引擎面；身份必须与本会话 live nativeLifecycle 一致。
          // 未构造任何引擎（或身份不一致）⇒ 返回结构合法但 status:"unknown" 的不可用事实，
          // 包装层据此保持 applicationMediation 缺席（fail-closed），不发明 reason 文案。
          const surface = applicationToolSurface;
          if (!surface || surface.nativeInstanceId !== nativeLifecycle.instanceId) return {
            source: "application-mediated-tool-surface", nativeInstanceId: instanceId, roleId: role.id,
            runtime: "claude", factory: "claude-sdk-mcp", status: "unknown", observedAt: new Date().toISOString(),
            appTools: [], foreignMcpServers: [], nativeBuiltinTools: [], reasons: [],
          };
          return {
            ...surface, appTools: [...surface.appTools], foreignMcpServers: [...surface.foreignMcpServers],
            nativeBuiltinTools: [...surface.nativeBuiltinTools], reasons: [...surface.reasons],
          };
        },
        get contextSource() { return contextSource; },
        get nativeSessionId() { return nativeId; },
        get contextWarning() { return warning; },
        async prompt(text: string, promptOptions?: PromptOptions) {
          if (disposed) throw new Error("Claude 会话已关闭");
          if (active) throw new Error("Claude 上一轮仍在运行");
          let resolve!: () => void;
          let reject!: (error: Error) => void;
          const done = new Promise<void>((pass, fail) => { resolve = pass; reject = fail; });
          // Observe rejection even if construction/abort fails before waitForTurn starts.
          void done.catch(() => {});
          const coreTurnId = options.currentTurnId();
          const turn: Turn = { id: coreTurnId ?? randomUUID(), coreTurnId, sdkUuid: randomUUID(), controller: new AbortController(), done, resolve, reject,
            recoveryAttempt: promptOptions?.recoveryEnabled ? promptOptions.recoveryAttempt ?? 1 : undefined,
            observeModelFailure: promptOptions?.recoveryEnabled ? promptOptions.observeModelFailure : undefined,
            hostStop: new AbortController(), sdkRetries: 0, replayUnsafe: false, interactionSeen: false };
          const fresh = !nativeId && !storage && !engine && (!latestNativeEngine || retryTurnId === turn.id);
          let attemptedEngine: Engine | undefined;
          let modelFailure: RuntimeModelFailureEvidence | undefined;
          active = turn;
          lastFailureText = undefined;
          promptStartedAt = Date.now();
          requestAttempt = 0;
          retryExhausted = false;
          lastFailureReplaySafe = undefined;
          let outcome: RuntimeTurnOutcome = "completed";
          let failure: Error | undefined;
          let compatibleAttempt = reasoningCompatible;
          try {
            const images = promptOptions?.images ?? [];
            if (review) {
              if (!coreTurnId || images.length) throw new Error("Claude verifier requires a bound text input");
              turn.review = createClaudeReviewTurn(review, coreTurnId, turn.sdkUuid, turn.controller.signal, reviewValidators);
            }
            if (images.some((image) => !isClaudeImageMimeType(image.mimeType))) throw new Error("Claude 不支持此输入图片类型");
            if (!reasoningConfigReported) {
              emitReasoningSystem(turn, "configured", `本会话向 Claude SDK 请求的思考配置：${options.reasoningEffort ?? "SDK 默认"}；模型可能忽略或限制档位，服务端实际采纳未验证。`);
              reasoningConfigReported = true;
            }
            // One compatibility attempt per prompt, before output/tool work. SDK retries remain
            // its own responsibility. Each attempt has a separate completion promise.
            for (;;) {
              let attemptResolve!: () => void;
              let attemptReject!: (error: Error) => void;
              const attemptDone = new Promise<void>((pass, fail) => { attemptResolve = pass; attemptReject = fail; });
              void attemptDone.catch(() => {});
              turn.done = attemptDone; turn.resolve = attemptResolve; turn.reject = attemptReject;
              lastFailureText = undefined;
              try {
                const start = startEngine(turn, compatibleAttempt);
                const current = await waitForTurn(start, turn.controller.signal, options.constructTimeoutMs ?? 30000, options.interactionGate);
                attemptedEngine = current;
                retryTurnId = undefined;
                if (!current.statusReported) { current.statusReported = true; await reportInstalledServerStatus(current, turn); }
                current.pendingInputs.set(turn.sdkUuid, turn);
                if (current !== latestNativeEngine) observedNativeSessionId = undefined;
                current.promptFact = { coreTurnId: turn.coreTurnId, wireUuid: turn.sdkUuid, state: "running" };
                latestNativeEngine = current;
                const wireText = `[ANS_INPUT_CONTEXT:${turn.sdkUuid}]\n${text}`;
                current.input.push({ type: "user", uuid: turn.sdkUuid, session_id: nativeId ?? "", parent_tool_use_id: null, message: {
                  role: "user", content: images.length ? [{ type: "text", text: wireText }, ...images.map((image) => ({ type: "image" as const, source: { type: "base64" as const, media_type: image.mimeType as ClaudeImageMimeType, data: image.data } }))] : wireText,
                } });
                // P1：输入已交给模型 ⇒ 起请求级 deadline（首字节 90s → 流空闲 300s；测试注入小值）。
                // 交互闸等待、工具执行、abort 清理期间 pause；超时以 RequestTimeoutError 结束本次尝试
                // （终态 failed + errorCode；不是最后兜底 timed_out）。
                requestAttempt += 1;
                stopRequestDeadline();
                const deadline = createRequestDeadline({
                  firstByteTimeoutMs: requestFirstByteTimeoutMs,
                  idleTimeoutMs: requestIdleTimeoutMs,
                  onTimeout: (kind, timeoutMs, elapsedMs) => {
                    if (turn.controller.signal.aborted || disposed) return;
                    const timeoutFailure = createRequestTimeoutFailure(kind, timeoutMs, elapsedMs, requestAttempt, !turn.replayUnsafe && !turn.interactionSeen);
                    diagnostics.record("request.timeout", {
                      turnId: turn.id, attempt: requestAttempt, mode: kind, timeoutMs,
                      durationMs: Math.max(0, Math.round(elapsedMs)), replayPlan: turn.replayUnsafe || turn.interactionSeen ? "unsafe" : "safe",
                    });
                    turn.reject(timeoutFailure);
                  },
                });
                requestDeadline = deadline;
                if (options.interactionGate) {
                  const gate = options.interactionGate;
                  // P3：客户交互一旦出现（等待/已回答）即本回合不可安全重放（运行时状态门槛）。
                  if (gate.isWaiting()) { turn.interactionSeen = true; deadline.pause(); }
                  requestGateUnsubscribe = gate.onChange((waiting) => { if (waiting) { turn.interactionSeen = true; deadline.pause(); } else deadline.resume(); });
                }
                // P2：网络状态订阅绑定到本次 attempt 的 deadline（当前已离线则先 pause 再 start）。
                startNetworkWatch(turn);
                const onTurnAbort = () => stopRequestDeadline();
                turn.controller.signal.addEventListener("abort", onTurnAbort, { once: true });
                requestAbortUnsubscribe = () => turn.controller.signal.removeEventListener("abort", onTurnAbort);
                diagnostics.record("request.attempt.start", {
                  turnId: turn.id, attempt: requestAttempt, timeoutMs: requestFirstByteTimeoutMs,
                  durationMs: requestIdleTimeoutMs, mode: "claude",
                });
                deadline.start();
                try {
                  await waitForTurn(attemptDone.then(() => current.toolTail), turn.controller.signal, turnLastResortMs ?? 0, options.interactionGate);
                } catch (error) {
                  // waitForTurn's own deadline is the only untagged TimeoutError here; tag it so
                  // the error/terminal text names the last resort (inspect deadlines never abort).
                  if (turnLastResortMs !== undefined && error instanceof Error && error.name === "TimeoutError"
                    && !isTurnLastResortError(error)) throw turnLastResortError(turnLastResortMs);
                  throw error;
                }
                stopRequestDeadline();
                if (turn.controller.signal.aborted) throw abortError();
                if (compatibleAttempt && !reasoningCompatible) {
                  reasoningCompatible = true;
                  emitReasoningSystem(turn, "compatible", "本会话已使用兼容请求完成，后续沿用该方式；已保存设置不变，修改设置并重建会话后重新尝试。");
                }
                break;
              } catch (error) {
                stopRequestDeadline();
                // Direct requests have one retry owner. No compatibility rewrite,
                // local backoff or replacement query before the host has persisted.
                if (turn.recoveryAttempt) {
                  turn.firstFailureAt ??= Date.now();
                  if (isRequestTimeoutFailure(error)) turn.fault = { category: error.timeoutKind };
                  else if (isNetworkOfflineFailure(error)) turn.fault = { category: "offline" };
                  else if (!attemptedEngine) turn.fault = { category: "configuration" };
                  throw error;
                }
                // P3：记录本次失败时的真实可重放性（供重试门槛/诊断/终态如实标注；非模型自报）。
                lastFailureReplaySafe = !turn.replayUnsafe && !turn.interactionSeen;
                if (!review && !turn.controller.signal.aborted && !(error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) && !teardownError && !compatibleAttempt && !turn.replayUnsafe && isReasoningRejection(lastFailureText)) {
                  compatibleAttempt = true;
                  if (engine) closeEngine(engine);
                  emitReasoningSystem(turn, "trying", "接口拒绝了本次思考参数，正在按兼容方式继续；已保存设置不变。");
                  continue;
                }
                // P3（2026-10-30，验收 F1 返工）replay-safe 同回合重试：仅当失败属请求/流层、
                // 本回合尚无文本/thinking/工具/客户交互、网络在线、未取消、未发生清理失败，且
                // **剩余总预算与 1h 护栏都足以覆盖本次退避** 时，关闭当前 query 后以同一输入、
                // 同一 turnId 重开请求。退避结束后、真正启动 attempt 前再次复核（含在线/取消）。
                const retryableFailure = isRequestTimeoutFailure(error) || (error as RetryableError).requestRetryable === true;
                const replaySafe = !turn.replayUnsafe && !turn.interactionSeen;
                const online = networkGate === undefined || networkGate.isOnline();
                const retryPolicyActive = requestAttemptMax > 1;
                const delayMs = retryDelayFor(requestAttempt);
                const elapsedAtDecision = Math.max(0, Date.now() - promptStartedAt);
                const budgetCoversDelay = requestRetryBudgetMs - elapsedAtDecision > delayMs;
                const lastResortCoversDelay = turnLastResortMs === undefined || turnLastResortMs - elapsedAtDecision > delayMs;
                const mayRetry = retryableFailure && replaySafe && online && !turn.controller.signal.aborted && !disposed
                  && teardownError === undefined && !isReasoningRejection(lastFailureText)
                  && requestAttempt < requestAttemptMax && budgetCoversDelay && lastResortCoversDelay;
                if (mayRetry) {
                  // 先关闭当前 query（旧请求不残留），再退避；退避可取消（abort/dispose 立即终止）。
                  if (engine) closeEngine(engine);
                  if (teardownError !== undefined) throw teardownError;
                  await waitForTurn(new Promise<void>((resolveDelay) => { setTimeout(resolveDelay, delayMs); }), turn.controller.signal, 0, options.interactionGate);
                  if (turn.controller.signal.aborted || disposed) throw abortError();
                  // 退避期间转为离线 ⇒ 不发起重试（P2 负责暂停/恢复与窗口终态；离线失败如实结束）。
                  // 此刻尚未写 request.retry/角色日志，避免“已宣布重试但未发起”的观测噪音。
                  if (networkGate !== undefined && !networkGate.isOnline()) throw error;
                  // 退避后复核总预算/1h 护栏（防御定时器超时/时钟推进）：不足即按耗尽处理，不启动 attempt。
                  const elapsedAfterDelay = Math.max(0, Date.now() - promptStartedAt);
                  if (requestRetryBudgetMs - elapsedAfterDelay <= 0 || turnLastResortMs !== undefined && turnLastResortMs - elapsedAfterDelay <= 0) {
                    retryExhausted = true;
                    throw error;
                  }
                  // 真正即将启动 attempt 时才记录诊断/角色日志（attempt=即将开始的序号）。
                  // 诊断沿用既有白名单字段：count←max、durationMs←退避 delay、mode←timeoutKind、replayPlan←replaySafe。
                  diagnostics.record("request.retry", {
                    turnId: turn.id,
                    attempt: requestAttempt + 1,
                    count: requestAttemptMax,
                    durationMs: delayMs,
                    errorCode: isRequestTimeoutFailure(error) ? error.code : MODEL_REQUEST_FAILED,
                    ...(isRequestTimeoutFailure(error) ? { mode: error.timeoutKind } : {}),
                    replayPlan: "safe",
                  });
                  // 一行角色日志（客户可见人话；不含错误正文/URL/凭据/技术 code）。
                  emit(turn, "message", `接口请求未成功，正在自动重试（第 ${requestAttempt + 1}/${requestAttemptMax} 次）`, { source: "system", reasonCode: "claude-request-retry", state: "retrying" });
                  continue;
                }
                // 有重试策略、本可安全重放且在线，但 attempts/剩余预算/1h 护栏不允许 ⇒ 如实标记重试耗尽。
                if (retryPolicyActive && retryableFailure && replaySafe && online && !turn.controller.signal.aborted && !disposed
                  && teardownError === undefined && !isReasoningRejection(lastFailureText)) retryExhausted = true;
                throw error;
              }
            }
          } catch (error) {
            failure = turn.recoveryAttempt
              ? turn.controller.signal.aborted ? abortError() : new Error("Claude 模型请求失败")
              : safeFailure(error);
            outcome = failure.name === "TimeoutError" ? "timed_out" : turn.controller.signal.aborted || failure.name === "AbortError" ? "aborted" : "failed";
            if (outcome === "failed" && !turn.recoveryAttempt) {
              // P1：请求失败结构化事实——请求超时保留自身 code；P2 网络离线超窗保留
              // `network-offline-timeout`；其余请求级失败标记 MODEL_REQUEST_FAILED。
              // code/attempts/replaySafe 随错误上抛，由 Service 写入 settled.detail（客户文案仍为人话）。
              const tagged = failure as Error & { code?: string; attempts?: number; replaySafe?: boolean };
              if (retryExhausted) {
                // P3：重试耗尽如实命名；保留 timeoutKind 等底层事实供诊断/短报使用。
                tagged.code = MODEL_REQUEST_RETRY_EXHAUSTED;
              } else if (!isRequestTimeoutFailure(failure) && !isNetworkOfflineFailure(failure)) tagged.code = MODEL_REQUEST_FAILED;
              else if (typeof tagged.code !== "string") tagged.code = MODEL_REQUEST_FAILED;
              tagged.attempts = Math.max(1, requestAttempt);
              // P3：`replaySafe` = 本回合仍可安全重放（未产生文本/thinking/工具/客户交互副作用）；
              // 以最近一次失败时的真实状态为准（成功重试后不再被后续输出翻转）。
              tagged.replaySafe = lastFailureReplaySafe ?? (!turn.replayUnsafe && !turn.interactionSeen);
              diagnostics.record("request.failed", {
                turnId: turn.id,
                errorCode: tagged.code,
                attempt: tagged.attempts,
                durationMs: Math.max(0, Date.now() - promptStartedAt),
                replayPlan: tagged.replaySafe ? "safe" : "unsafe",
              });
            }
            turn.controller.abort();
            if (turn.recoveryAttempt && outcome !== "aborted" && attemptedEngine && !attemptedEngine.closed && !turn.terminalReceived) {
              // Interrupt before closing: a pending PreToolUse must never resume.
              const completion = turn.interrupting = Promise.withResolvers<void>();
              const current = attemptedEngine;
              if (!await waitForCleanup(turn, async () => {
                const receipt = await current.query.interrupt();
                if (receipt?.still_queued.length) turn.replayUnsafe = true;
                // The SDK can acknowledge interrupt before sending the terminal.
                if (receipt) await completion.promise;
              }, 1000)) turn.replayUnsafe = true;
              turn.interrupting = undefined;
            }
            if (engine) closeEngine(engine);
            if (!storage && nativeId) { nativeId = undefined; contextSource = "in-memory"; warning = "Claude 活会话已中断；下一条输入将新建上下文。"; }
          } finally {
            stopRequestDeadline();
            turn.controller.abort();
            turn.observeModelFailure = undefined;
            turn.verifierReplies?.clear();
            if (engine) for (const [token, context] of engine.contexts) if (context.turn === turn) engine.contexts.delete(token);
            if (engine) for (const [id, call] of engine.nativeCalls) if (call.turn === turn) engine.nativeCalls.delete(id);
            engine?.pendingInputs.delete(turn.sdkUuid);
            if (turn.recoveryAttempt && (failure || turn.sdkRetries)) {
              const current = attemptedEngine;
              // Query.close only starts cleanup. The SDK iterator awaits that cleanup in its
              // finally block. Wait for this exact pump, bounded by the original failure
              // window and by abort() from the core's earlier deadline or cancellation.
              const firstFailureAt = turn.firstFailureAt ?? Date.now();
              const remaining = firstFailureAt + DEFAULT_REQUEST_RETRY_BUDGET_MS - Date.now();
              const drained = !failure || !!current?.pump && (current.pumpEnded
                || await waitForCleanup(turn, () => current.pump!, remaining));
              const stopped = drained && !turn.hostStop.signal.aborted && !turn.ambiguous
                && !!turn.terminalReceived && !!current && !current.observedTools.size && !teardownError
                && (!failure || current.closed && current.pumpEnded && !current.pumpFailed);
              const contextReusable = stopped && fresh && !disposed;
              const replaySafe = contextReusable && !turn.replayUnsafe && !turn.interactionSeen && outcome !== "aborted";
              modelFailure = { version: 1, ...(turn.fault ?? { category: "unknown" }), attempts: 1 + turn.sdkRetries,
                firstFailureAt, stopped, contextReusable, replaySafe };
              if (failure && replaySafe) retryTurnId = turn.id;
              diagnostics.record("request.recovery", { attempt: turn.recoveryAttempt, mode: modelFailure.category,
                count: modelFailure.attempts, replayPlan: replaySafe ? "safe" : "unsafe",
                durationMs: Math.max(0, Date.now() - firstFailureAt),
                reasonCode: turn.hostStop.signal.aborted ? "cancelled" : !drained ? "pump-pending"
                  : !turn.terminalReceived ? "unmatched-result" : turn.ambiguous ? "ambiguous"
                  : !stopped ? "cleanup-unconfirmed" : !contextReusable ? "context" : replaySafe ? "safe" : "output" });
              if (failure) Object.assign(failure, { modelFailure, replaySafe, attempts: modelFailure.attempts });
            }
            if (active === turn) active = undefined;
            const settledSummary = outcome === "timed_out" && isTurnLastResortError(failure)
              ? `Claude 本轮超过最后兜底（${turnLastResortMs}ms），已中止`
              : `Claude 本轮${outcome}`;
            const settledAttempts = Math.max(1, requestAttempt);
            emit(turn, "settled", settledSummary, {
              outcome, turnId: turn.id,
              ...(modelFailure && { modelFailure, attempts: modelFailure.attempts, replaySafe: modelFailure.replaySafe }),
              // P3：仅在发生失败/重试时追加事实（普通首轮成功的 settled 逐字保持旧形状）。
              ...(settledAttempts > 1 || lastFailureReplaySafe !== undefined
                ? { attempts: settledAttempts, ...(lastFailureReplaySafe !== undefined ? { replaySafe: lastFailureReplaySafe } : {}) }
                : {}),
              ...(teardownError ? { cleanupError: teardownError.message } : {}),
            });
          }
          if (failure) throw failure;
        },
        events: () => events.stream(),
        async abort() {
          const turn = active;
          if (!turn) return;
          turn.hostStop.abort();
          turn.controller.abort();
          const current = engine;
          if (!current) return;
          let timer: ReturnType<typeof setTimeout> | undefined;
          let interruptFailure: { error: unknown } | undefined;
          try {
            await Promise.race([current.query.interrupt(), new Promise<void>((resolve) => { timer = setTimeout(resolve, 1000); timer.unref(); })]);
          } catch (error) {
            // "Query closed before response received" means the query is already gone, so the stop
            // already took effect; that is not an interrupt/cleanup failure. Every other rejection
            // still surfaces after teardown below.
            interruptFailure = { error };
          } finally { if (timer) clearTimeout(timer); closeEngine(current); }
          // A real teardown failure must never be swallowed — it wins over the interrupt rejection.
          if (teardownError) throw teardownError;
          if (interruptFailure && !isQueryClosedError(interruptFailure.error))
            throw current.recovery ? new Error("Claude SDK 中断失败") : interruptFailure.error;
        },
        async dispose() {
          if (disposed) return;
          disposed = true;
          active?.hostStop.abort();
          active?.controller.abort();
          if (engine) closeEngine(engine);
          events.close();
          await removeTemporaryDirectory();
          if (teardownError) throw teardownError;
        },
      };
    },
  };
}
