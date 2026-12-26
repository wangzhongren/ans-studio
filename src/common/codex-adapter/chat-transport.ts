// —————————————————————— 最小 Chat Completions 兼容传输（2026-10-27 客户补充约束） ——————————————————————
//
// 背景：客户 2026-10-27 要求 Codex 支持 **OpenAI Chat Completions** 面（Pi 网关起初作为临时测试
// 环境）。客户同日纠正：**Pi 只能作临时测试配置，产品不得在 Codex 缺配置时自动回退 Pi**。
// 因此本传输只消费显式传入的 endpoint/model/apiKey（产品读 Codex/OpenAI 自己的配置；测试/探针
// 显式注入临时配置）。本机固定 `@openai/codex 0.162.1` 原生二进制明确拒绝
// `wire_api = "chat"`（"no longer supported"），app-server 无法接 Chat 端点；本文件提供一条
// **显式 opt-in**（`ANS_CODEX_WIRE_API=chat`）的最小传输：直接调用 OpenAI Chat Completions，
// 用注入的 ANS 工具做 function calling。
//
// 边界与纪律：
// · **不改变默认路径**：未设 `wireApi:"chat"` 时仍走原 app-server Responses 适配器，逐字不变。
// · **只执行注入的 ANS 工具**：不存在原生 shell/文件工具；工具 handler 仍由运行时核心治理。
// · **同轮工具结果附图**：工具消息 content 用 `[{type:"text"},{type:"image_url",image_url:{url:"data:…"}}]`
//   （Pi 网关真机探针实测接受该形状，且模型实际看到了 1×1 半透明红色像素；OpenAI 官方 Chat
//   Completions 规范不保证 tool 消息支持图片，故这是网关兼容能力，失败必须如实呈现）。
// · **图片字节绝不经过 redact/日志/诊断/事件**；只有文本经过 `redact`。不写临时文件。
// · 不实现原生 MCP、联网搜索、线程恢复与思考等级；这些能力在 chat 模式下结构性缺席，
//   装配时对非空声明 fail-closed（见 session.ts）。
import { randomUUID } from "node:crypto";
import type { DiagnosticLogger } from "../shared/diagnostics.ts";
import type { ResolvedRole } from "../../model/role.ts";
import type {
  InteractionGate, PromptImage, PromptOptions, RoleSession, RuntimeToolErrorFactsV1,
  RuntimeToolEventFactsV1, RuntimeToolEventProjector, RuntimeToolResultFactsV1, RuntimeTurnOutcome,
  SessionEvent, ToolDefinition, ToolResult, VerifierReviewTransport,
  RuntimeApplicationToolSurfaceFacts, RuntimeNativeLifecycleFacts, RuntimeActiveToolFact, RuntimeNativeToolSurfaceFacts,
} from "../../model/runtime.ts";
import { isRuntimeNativeToolSurfaceFacts, VERIFIER_REVIEW_REJECTION_MESSAGE } from "../../model/runtime.ts";
import { eventQueue, object, pausedDeadline, observeNativeStop, transportFailure, type CodexTransportFailure } from "./protocol.ts";
import { CODEX_IMAGE_UNAVAILABLE_NOTE, CODEX_TOOL_RESULT_IMAGE_MIMES, mapCodexToolResultImages } from "./tool-result-images.ts";

export interface CodexChatSessionOptions {
  diagnostics?: DiagnosticLogger;
  /** Private reference from the Provider's actual resolved preparation; absent for legacy direct binds. */
  factoryPlan?: { planId: string; configDigest: string };
  role: ResolvedRole;
  systemPrompt: string;
  tools: readonly ToolDefinition[];
  verifierSession?: boolean;
  verifierReview?: VerifierReviewTransport;
  model: string;
  endpoint: string;
  apiKey: string;
  redact: (input: unknown) => string;
  interactionGate: InteractionGate;
  currentTurnId?: () => string | undefined;
  projectToolEvent?: RuntimeToolEventProjector;
  turnLastResortMs: number;
  requestFirstByteTimeoutMs?: number;
  requestIdleTimeoutMs?: number;
  /** Test/embedding seam; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Per-turn model rounds (one round = one Chat Completions request); guard against runaway loops. */
  maxToolRounds?: number;
}

const TOOL_PREFIX = "ans_";
const DEFAULT_MAX_TOOL_ROUNDS = 64;

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

interface ChatToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface NormalizedToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ChatContentPart[] | null;
  tool_calls?: NormalizedToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
}

/** A JSON object; arrays/null/scalars are not valid tool arguments. */
function parseArguments(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null || raw === "") return {};
  if (typeof raw !== "string") return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

function normalizeToolCalls(raw: unknown, verifier = false): NormalizedToolCall[] {
  if (verifier && raw != null && !Array.isArray(raw)) throw new Error("Codex chat malformed verifier tool calls");
  if (!Array.isArray(raw)) return [];
  const calls: NormalizedToolCall[] = [];
  for (const entry of raw) {
    if (verifier && (entry?.type !== "function" || typeof entry.id !== "string" || !entry.id.trim() ||
        typeof entry.function?.name !== "string" || typeof entry.function.arguments !== "string" ||
        !entry.function.arguments.trim() || calls.some(call => call.id === entry.id)))
      throw new Error("Codex chat invalid verifier tool call or missing native call ID");
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const fn = record.function;
    if (fn === null || typeof fn !== "object" || Array.isArray(fn)) continue;
    const functionRecord = fn as Record<string, unknown>;
    calls.push({
      id: typeof record.id === "string" && record.id !== "" ? record.id : `codex-chat:${randomUUID()}`,
      type: "function",
      function: {
        name: typeof functionRecord.name === "string" ? functionRecord.name : "",
        arguments: typeof functionRecord.arguments === "string" ? functionRecord.arguments : "{}",
      },
    });
  }
  return calls;
}

/**
 * 最小 Chat Completions 会话：system + 累积消息历史，function calling 循环执行注入工具。
 * `nativeSessionId` 不存在（无原生线程）；失败/中止/超时的轮次回滚历史，避免半截 tool_calls
 * 污染下一次请求。所有事件仍按 Codex 适配器既有 SessionEvent 形状发出。
 */
export function createCodexChatSession(options: CodexChatSessionOptions): RoleSession {
  const factoryPlan = options.factoryPlan ? { ...options.factoryPlan } : undefined;
  const role = options.role;
  const redact = options.redact;
  const fetchImpl = options.fetchImpl ?? fetch;
  const review = options.verifierReview;
  const toolMap = new Map(options.tools.map(tool => [tool.name, tool]));
  const boundRoleId = role.id;
  const toolBindings = [...toolMap].map(([name, tool]) => ({ name, tool, handler: tool.handler }));
  const toolSpecs = options.tools.map(tool => ({
    type: "function" as const,
    function: { name: `${TOOL_PREFIX}${tool.name}`, description: tool.description, parameters: tool.inputSchema },
  }));
  const messages: ChatMessage[] = [{ role: "system", content: options.systemPrompt }];
  const queue = eventQueue();
  let active: { controller: AbortController; settled: Promise<void> } | undefined;
  let disposed = false;
  let promptCount = 0;
  let configurationShown = false;
  const instanceId = randomUUID();
  let coreTurnId: string | undefined;
  let promptState: RuntimeNativeLifecycleFacts["promptState"] = "not-started";
  let settledAt: string | undefined;
  let requestsInFlight = 0;
  const activeTools = new Map<string, RuntimeActiveToolFact>();
  const inspectNative = (reasons: readonly string[] = []): RuntimeNativeLifecycleFacts => ({
    instanceId, roleId: role.id, runtime: "codex", ...(coreTurnId ? { coreTurnId } : {}),
    status: reasons.length ? "unknown" : active ? active.controller.signal.aborted ? "stopping" : "running" : "quiescent",
    promptState, observedAt: new Date().toISOString(), ...(settledAt ? { settledAt } : {}),
    transport: { kind: "http", state: requestsInFlight ? "open" : disposed ? "closed" : "idle" },
    activeTools: [...activeTools.values()], processes: [], processCoverage: "complete",
    reasons: [...reasons, ...(activeTools.size ? ["chat-tool-handler-running"] : []), ...(requestsInFlight ? ["chat-http-request-running"] : [])],
  });

  const scrub = (value: unknown): unknown => {
    if (typeof value === "string") return redact(value);
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)]));
    return value;
  };
  type Attempt = { turnId: string; recoveryAttempt?: number; failure?: CodexTransportFailure; interacted: boolean };
  const emit = ({ turnId, recoveryAttempt }: Attempt, kind: SessionEvent["kind"], summary: string, detail?: unknown) => {
    queue.push({ runtime: "codex", roleId: role.id, turnId, ...(recoveryAttempt && { recoveryAttempt }), kind, summary: redact(summary), ...(detail === undefined ? {} : { detail: scrub(detail) }) });
  };
  // 与 app-server 路径同形的工具投影出口；投影失败只发有界诊断，不改模型面。
  const emitTool = (attempt: Attempt, facts: RuntimeToolEventFactsV1, legacyKind: SessionEvent["kind"], legacySummary: string, legacyDetail: unknown) => {
    const { turnId, recoveryAttempt } = attempt;
    if (!options.projectToolEvent) { emit(attempt, legacyKind, legacySummary, legacyDetail); return; }
    try {
      queue.push({ ...options.projectToolEvent({ ...facts, runtime: "codex", roleId: role.id, turnId }, redact), ...(recoveryAttempt && { recoveryAttempt }) });
    } catch {
      if (recoveryAttempt) return;
      queue.push({ runtime: "codex", kind: "message", summary: "Tool display projection failed",
        detail: { version: 1, source: "tool-display-diagnostic", code: "PROJECTION_FAILED" } });
    }
  };

  /** User turn: plain text stays a string (widest compatibility); images become content parts. */
  const userMessage = (text: string, images: PromptImage[] | undefined): ChatMessage => {
    if (!images || images.length === 0) return { role: "user", content: text };
    const parts: ChatContentPart[] = [{ type: "text", text }];
    for (const image of images) {
      if (typeof image.data !== "string" || image.data === "" || !CODEX_TOOL_RESULT_IMAGE_MIMES.has(image.mimeType)) {
        throw new Error("Codex unsupported image MIME type");
      }
      parts.push({ type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.data}` } });
    }
    return { role: "user", content: parts };
  };

  const requestModelBody = async (signal: AbortSignal, attempt: Attempt, activity?: () => void) => {
    const payload = JSON.stringify({
      model: options.model, messages, stream: false,
      ...(toolSpecs.length > 0 ? { tools: toolSpecs, tool_choice: "auto" } : {}),
    });
    let response: Response;
    try {
      response = await fetchImpl(options.endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
        body: payload,
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      if (attempt.recoveryAttempt) {
        attempt.failure = transportFailure(error);
        throw new Error("Codex chat request failed");
      }
      throw new Error(`Codex chat transport request failed: ${redact(error)}`);
    }
    activity?.();
    const retryAfter = response.headers?.get("retry-after");
    if (activity && !response.ok) attempt.failure = transportFailure(undefined, response.status, retryAfter);
    let body = "";
    if (activity && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (chunk.value.length) activity();
          body += decoder.decode(chunk.value, { stream: true });
        }
        body += decoder.decode();
      } finally { reader.releaseLock(); }
    } else body = await response.text();
    if (activity && !response.ok) {
      let error: unknown;
      try { error = JSON.parse(body); } catch { /* Only a structured error can refine the status. */ }
      attempt.failure = transportFailure(error, response.status, retryAfter);
      throw new Error("Codex chat request failed");
    }
    if (!response.ok) throw new Error(`Codex chat transport HTTP ${response.status}: ${redact(body.slice(0, 512))}`);
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { throw new Error("Codex chat transport returned invalid JSON"); }
    const choices = object(parsed, "chat completion").choices;
    if (!Array.isArray(choices) || choices.length === 0) throw new Error("Codex chat transport returned no choices");
    const choice = object(choices[0], "chat choice");
    const message = object(choice.message, "chat message");
    if (options.verifierSession && (message.role !== "assistant" ||
        (choice.finish_reason !== "stop" && choice.finish_reason !== "tool_calls") ||
        (choice.finish_reason === "tool_calls" && (!Array.isArray(message.tool_calls) || !message.tool_calls.length))))
      throw new Error("Codex chat verifier request has no complete response");
    if (review && choice.finish_reason === "stop" &&
        ((message.content !== null && typeof message.content !== "string") ||
         (message.tool_calls != null && (!Array.isArray(message.tool_calls) || message.tool_calls.length))))
      throw new Error("Codex chat verifier response is incomplete");
    return { message, sent: review ? JSON.parse(payload).messages as ChatMessage[] : undefined };
  };
  const requestModel = async (signal: AbortSignal, attempt: Attempt) => {
    const controller = new AbortController();
    let clear = () => {};
    const arm = (category: "first-byte" | "idle", ms?: number) => {
      clear();
      clear = pausedDeadline(options.interactionGate, ms ?? 0, () => {
        attempt.failure ??= { category };
        controller.abort();
      });
    };
    const requestSignal = attempt.recoveryAttempt ? AbortSignal.any([signal, controller.signal]) : signal;
    requestsInFlight++;
    if (attempt.recoveryAttempt) arm("first-byte", options.requestFirstByteTimeoutMs);
    try {
      const result = await requestModelBody(requestSignal, attempt,
        attempt.recoveryAttempt ? () => arm("idle", options.requestIdleTimeoutMs) : undefined);
      requestSignal.throwIfAborted();
      return result;
    } catch (error) {
      if (attempt.recoveryAttempt) attempt.failure ??= transportFailure(error);
      throw error;
    } finally { clear(); requestsInFlight--; }
  };

  /**
   * Execute one model tool call. Returns the `tool` message content: text string for text-only results;
   * text + `image_url` data-URL parts when the tool result carries valid images (same-turn附图).
   * Fail-closed: failed result / invalid payload ⇒ no image part + honest note.
   */
  type PendingReply = { tool: ToolDefinition; replyId: string; callId: string; message: string; index: number };
  const checkedFeedback = (turnId: string, callId: string, text?: string) => {
    const feedback = review?.rejectionMessage?.(turnId, callId);
    if (!feedback || redact(feedback) !== feedback || (text !== undefined && text !== feedback)) {
      review?.conflict?.(turnId, callId);
      throw new Error("Codex chat verifier feedback unavailable");
    }
    return feedback;
  };
  const runToolCall = async (attempt: Attempt, call: NormalizedToolCall, signal: AbortSignal, pending: PendingReply[]): Promise<string | ChatContentPart[]> => {
    const { turnId } = attempt;
    const proxyName = call.function.name;
    const name = proxyName.startsWith(TOOL_PREFIX) ? proxyName.slice(TOOL_PREFIX.length) : "";
    const tool = toolMap.get(name);
    const args = review && !call.function.arguments.trim() ? undefined : parseArguments(call.function.arguments);
    if (!tool || args === undefined) {
      if (review) {
        if (!review.reject(turnId, call.id, name || proxyName, !tool ? "unavailable-tool" : "invalid-arguments",
            args ?? call.function.arguments))
          throw new Error("Codex chat verifier rejection could not be recorded");
        return review.feedbackRule === 1 ? checkedFeedback(turnId, call.id)
          : review.rejectionMessage?.(turnId, call.id) ?? VERIFIER_REVIEW_REJECTION_MESSAGE;
      }
      const message = !tool ? "ANS refused an unregistered tool" : "ANS refused non-object tool arguments";
      emitTool(attempt, { toolName: name || proxyName, toolCallId: call.id, input: { rule: "none", args: {} }, phase: "result", origin: "handler-result" }, "denied", message, { toolName: name, name, toolCallId: call.id, ok: false });
      return message;
    }
    const facts = { toolName: name, toolCallId: call.id, input: { rule: tool.displayInputRule, args } };
    emitTool(attempt, { ...facts, phase: "start", origin: "handler-start" }, "tool_call", name, { toolName: name, name, toolCallId: call.id, args });
    let result: ToolResult;
    let displayError: RuntimeToolErrorFactsV1 | undefined;
    activeTools.set(call.id, { id: call.id, name, turnId });
    try {
      result = await tool.handler({ name, args, toolCallId: call.id, signal,
        ...(review?.rule === 3 && { verifierSourceTurnId: turnId }) });
    } catch (error) {
      if (review?.feedbackRule === 1) throw new Error("Codex chat verifier handler failed");
      displayError = !attempt.recoveryAttempt && error instanceof Error ? { message: error.message } : {};
      result = { ok: false, message: attempt.recoveryAttempt ? "Codex tool failed" : redact(error) };
    }
    finally { activeTools.delete(call.id); }
    if (review?.feedbackRule === 1 && !result.ok && !signal.aborted) checkedFeedback(turnId, call.id, result.message);
    const mapping = mapCodexToolResultImages(result);
    const deliveredOk = result.ok && !mapping.invalid;
    const modelMessage = mapping.invalid ? `${result.message}${CODEX_IMAGE_UNAVAILABLE_NOTE}` : result.message;
    const resultFacts: RuntimeToolResultFactsV1 = { ok: deliveredOk, message: modelMessage, ...(result.execution !== undefined ? { execution: result.execution } : {}) };
    let source: RuntimeToolEventFactsV1 = { ...facts, phase: "result", origin: "handler-result", result: resultFacts };
    if (displayError !== undefined) source = { ...facts, phase: "result", origin: "handler-result", error: displayError };
    emitTool(attempt, source, deliveredOk ? "accepted" : "denied", modelMessage, { toolName: name, name, toolCallId: call.id, ok: deliveredOk });
    const text = redact(modelMessage);
    if (options.verifierSession && result.ok) {
      if (!result.verifierReplyId || !deliveredOk || mapping.images.length || text !== result.message) {
        review?.conflict?.(turnId, call.id);
        throw new Error("Codex chat verifier result cannot be sent unchanged");
      }
      pending.push({ tool, replyId: result.verifierReplyId, callId: call.id, message: text, index: messages.length });
    }
    if (mapping.images.length === 0) return text;
    // 工具消息附图：Pi 网关真机探针接受的形状（text + image_url data URL）；图片字节不过 redact。
    return [
      { type: "text", text },
      ...mapping.images.map(image => ({ type: "image_url" as const, image_url: { url: `data:${image.mimeType};base64,${image.data}` } })),
    ];
  };

  const session: RoleSession = {
    runtime: "codex",
    roleId: role.id,
    contextSource: "in-memory",
    inspectNativeToolSurface(): RuntimeNativeToolSurfaceFacts {
      const reasons: string[] = [];
      if (disposed) reasons.push("chat-session-disposed");
      if (session.nativeLifecycle?.instanceId !== instanceId || session.roleId !== boundRoleId || role.id !== boundRoleId || session.runtime !== "codex") reasons.push("chat-native-identity-mismatch");
      if (toolSpecs.length !== toolMap.size || toolBindings.length !== toolMap.size
          || toolBindings.some(({ name, tool, handler }, index) => !/^[A-Za-z0-9_-]{1,60}$/.test(name)
            || toolMap.get(name) !== tool || tool.name !== name || tool.handler !== handler
            || toolSpecs[index]?.function.name !== `${TOOL_PREFIX}${name}`)) reasons.push("chat-tool-registry-changed");
      // These are the actual function dispatch map and HTTP-only execution path of this closure.
      // There is no MCP connection, native command dispatcher or fallback in runToolCall.
      return { source: "native-provider-tool-registry", nativeInstanceId: instanceId, roleId: boundRoleId, runtime: "codex",
        factory: "codex-chat", status: reasons.length ? "unknown" : "observed", observedAt: new Date().toISOString(),
        appTools: [...toolMap.keys()], foreignMcpServers: [], nativeBuiltinTools: [], reasons,
        ...(factoryPlan ? { factoryPlan: { ...factoryPlan } } : {}) };
    },
    /**
     * P1.6 §4.6 Codex 行：同一闭包内的应用中介事实。`appTools` 是实际 `toolMap` 键（含被注册的
     * 受控 shell `run_shell`/`start_background_task`，那是 app 级工具而不是 native builtin）；
     * chat 传输没有 MCP 连接或 native builtin，故两数组恒为空。Codex 不允许无 native 证据走应用
     * 中介：native 事实缺失/身份不符/自身 unknown 时只回 `status:"unknown"`（fail-closed），
     * 绝不冒充 `observed`。本方法不改动 `inspectNativeToolSurface` 的既有判定。
     */
    inspectApplicationToolSurface(): RuntimeApplicationToolSurfaceFacts {
      const reasons: string[] = [];
      let native: RuntimeNativeToolSurfaceFacts | undefined;
      try { native = session.inspectNativeToolSurface?.(); } catch { native = undefined; }
      let lifecycleInstanceId: string | undefined;
      try { lifecycleInstanceId = session.nativeLifecycle?.instanceId; } catch { lifecycleInstanceId = undefined; }
      if (!isRuntimeNativeToolSurfaceFacts(native)) reasons.push("chat-native-surface-unavailable");
      else if (native.nativeInstanceId !== instanceId || native.nativeInstanceId !== lifecycleInstanceId
        || native.roleId !== boundRoleId || native.runtime !== "codex" || native.factory !== "codex-chat") reasons.push("chat-native-identity-mismatch");
      else if (native.status !== "observed" || native.reasons.length > 0) reasons.push("chat-native-surface-unknown");
      return { source: "application-mediated-tool-surface", nativeInstanceId: instanceId, roleId: boundRoleId,
        runtime: "codex", factory: "codex-chat", status: reasons.length ? "unknown" : "observed",
        observedAt: new Date().toISOString(), appTools: [...toolMap.keys()],
        foreignMcpServers: [], nativeBuiltinTools: [], reasons };
    },
    nativeLifecycle: {
      instanceId, inspect: inspectNative,
      async stopAndInspect(input, signal) {
        if (input.expectedInstanceId !== instanceId) throw new Error("Codex chat native instance mismatch");
        if (input.expectedCoreTurnId !== undefined && input.expectedCoreTurnId !== coreTurnId) throw new Error("Codex chat native Core turn mismatch");
        if (signal?.aborted || !Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) return inspectNative([signal?.aborted ? "native-stop-observation-aborted" : "native-stop-invalid-timeout"]);
        const current = active;
        current?.controller.abort();
        const reason = await observeNativeStop(current?.settled ?? Promise.resolve(), input.timeoutMs, signal);
        return inspectNative(reason ? [reason] : []);
      },
    },
    async prompt(text: string, promptOptions?: PromptOptions) {
      if (disposed) throw new Error("Codex chat session is disposed");
      if (active) throw new Error("Codex chat session already has an active turn");
      const controller = new AbortController();
      let resolveSettled!: () => void;
      const settled = new Promise<void>(resolve => { resolveSettled = resolve; });
      const turnState = { controller, settled };
      coreTurnId = options.currentTurnId?.();
      if (review?.rule === 3 && !coreTurnId?.trim()) throw new Error("Codex chat verifier requires a source turn");
      active = turnState;
      const turnId = coreTurnId ?? randomUUID();
      const recoveryAttempt = promptOptions?.recoveryEnabled ? promptOptions.recoveryAttempt ?? 1 : undefined;
      const attempt: Attempt = { turnId, recoveryAttempt, interacted: false };
      promptState = "running"; settledAt = undefined;
      promptCount += 1;
      if (!configurationShown && !recoveryAttempt) {
        configurationShown = true;
        emit(attempt, "message", "本会话使用 Codex Chat Completions 兼容传输：不启动原生 app-server；思考等级、原生 MCP 与联网搜索不适用。", { source: "system", reasonCode: "chat-transport", state: "configured" });
      }
      const historyMark = messages.length;
      const state: { outcome: RuntimeTurnOutcome; failure?: string } = { outcome: "completed" };
      const stopTimer = pausedDeadline(options.interactionGate, options.turnLastResortMs, () => {
        if (controller.signal.aborted) return;
        state.failure = `Codex chat 本轮运行超过最后兜底（${options.turnLastResortMs}ms），已中止以免无限挂起。`;
        state.outcome = "timed_out";
        controller.abort();
      }, options.verifierSession, review);
      try {
        messages.push(userMessage(text, promptOptions?.images));
        const maxRounds = options.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
        let rounds = 0;
        const pending: PendingReply[] = [];
        while (!controller.signal.aborted) {
          const { message, sent } = await requestModel(controller.signal, attempt);
          if (controller.signal.aborted) break;
          attempt.interacted = true;
          let toolCalls: NormalizedToolCall[];
          try { toolCalls = normalizeToolCalls(message.tool_calls, options.verifierSession); }
          catch (error) {
            // No sound tool-result mapping exists for a malformed or duplicate
            // call ID. Reject every visible call in the unusable batch.
            if (review?.ackRule === 1) review.conflict?.(turnId);
            else if (review && Array.isArray(message.tool_calls)) {
              for (const call of message.tool_calls) {
                const name = typeof call?.function?.name === "string" ? call.function.name : "";
                review.reject(turnId, call?.id, name.replace(/^ans_/, ""), "invalid-call");
              }
            }
            throw error;
          }
          if (review && rounds === 0) {
            const actual = sent?.[historyMark];
            if (actual?.role !== "user" || typeof actual.content !== "string" || !review.confirmPrompt(turnId, actual.content))
              throw new Error("Codex chat verifier prompt delivery could not be confirmed");
          }
          // A handler returning only prepares a result. A valid reply to the POST containing the
          // tool messages is our first transport acknowledgement. Confirm before any next tool.
          for (const reply of pending) {
            if (sent) {
              const actual = sent[reply.index];
              if (actual?.role !== "tool" || actual.tool_call_id !== reply.callId || actual.content !== reply.message) {
                if (actual) review?.conflict?.(turnId, reply.callId);
                throw new Error("Codex chat verifier result changed");
              }
            }
            if (controller.signal.aborted || !reply.tool.confirmVerifierDelivery?.(reply.replyId, reply.callId, reply.message)) {
              if (!controller.signal.aborted) review?.conflict?.(turnId, reply.callId);
              throw new Error("Codex chat verifier delivery could not be confirmed");
            }
          }
          pending.length = 0;
          const contentText = typeof message.content === "string" ? message.content : "";
          if (contentText !== "") emit(attempt, "message", contentText, { text: contentText });
          if (toolCalls.length > 0 && ++rounds > maxRounds) throw new Error(`Codex chat tool loop exceeded ${maxRounds} rounds`);
          // DeepSeek 思考模式要求把 reasoning_content 原样回传；不携带会 400。
          messages.push({
            role: "assistant",
            content: typeof message.content === "string" ? message.content : null,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            ...(typeof message.reasoning_content === "string" ? { reasoning_content: message.reasoning_content } : {}),
          });
          if (toolCalls.length === 0) break;
          for (const call of toolCalls) {
            if (controller.signal.aborted) break;
            const parts = await runToolCall(attempt, call, controller.signal, pending);
            messages.push({ role: "tool", tool_call_id: call.id, content: parts });
          }
        }
        if (controller.signal.aborted && state.outcome !== "timed_out") state.outcome = "aborted";
      } catch (error) {
        if (state.outcome !== "timed_out") state.outcome = controller.signal.aborted ? "aborted" : "failed";
        if (state.outcome === "failed") state.failure = recoveryAttempt ? "Codex chat request failed" : redact(error);
      } finally {
        stopTimer();
        // 失败/中止/超时：回滚本轮历史，绝不让半截 assistant.tool_calls 在下一次请求里悬空。
        if (state.outcome !== "completed") messages.length = historyMark;
        if (active === turnState) active = undefined;
        promptState = "settled"; settledAt = new Date().toISOString();
        const stopped = !requestsInFlight && !activeTools.size && !attempt.interacted && !disposed;
        const modelFailure = recoveryAttempt && state.outcome !== "completed" ? {
          version: 1, attempts: 1, ...(attempt.failure ?? { category: "unknown" }),
          stopped, contextReusable: stopped, replaySafe: stopped && state.outcome === "failed",
        } : undefined;
        if (modelFailure) options.diagnostics?.record("request.recovery", { attempt: recoveryAttempt, mode: modelFailure.category,
          count: modelFailure.attempts, replayPlan: modelFailure.replaySafe ? "safe" : "unsafe" });
        emit(attempt, "settled", `Codex chat turn ${state.outcome}`, { outcome: state.outcome,
          ...(modelFailure ? { modelFailure } : state.failure !== undefined ? { error: state.failure } : {}) });
        resolveSettled();
      }
      if (state.outcome === "failed" || state.outcome === "timed_out") throw new Error(state.failure ?? `Codex chat turn ${state.outcome}`);
    },
    events: queue.events,
    async abort() {
      const current = active;
      if (!current) return;
      current.controller.abort();
      await current.settled;
    },
    async dispose() {
      disposed = true;
      const current = active;
      if (current) {
        current.controller.abort();
        await current.settled;
      }
      queue.end();
    },
  };
  return session;
}
