import type { InteractionGate, SessionEvent, RuntimeNativeLifecycleFacts, VerifierReviewTransport, RuntimeModelFailureEvidence } from "../../model/runtime.ts";

export type CodexTransportFailure = Pick<RuntimeModelFailureEvidence, "category" | "status" | "retryAfterMs">;

/** No message matching. In particular, an arbitrary body that mentions 503 is not an HTTP status. */
export function transportFailure(error: unknown, httpStatus?: number, retryAfter?: string | null): CodexTransportFailure {
  const fields = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const raw = fields(error);
  const info = fields(raw.codexErrorInfo);
  const detail = fields(info.httpConnectionFailed ?? info.responseStreamDisconnected ?? info.responseTooManyFailedAttempts);
  const status = httpStatus ?? detail.httpStatusCode ?? raw.status;
  const fact: CodexTransportFailure = { category: "unknown" };
  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) fact.status = status;
  const ms = raw.retryAfterMs ?? detail.retryAfterMs;
  if (typeof ms === "number" && Number.isSafeInteger(ms) && ms >= 0) fact.retryAfterMs = ms;
  if (retryAfter) {
    const value = retryAfter.trim();
    const wait = /^\d+$/.test(value) ? Math.min(Number.MAX_SAFE_INTEGER, Number(value) * 1000)
      : value.endsWith(" GMT") ? Date.parse(value) - Date.now() : NaN;
    if (Number.isSafeInteger(wait)) fact.retryAfterMs = Math.max(fact.retryAfterMs ?? 0, wait);
  }
  const code = raw.code ?? fields(raw.cause).code;
  const tokens = [code, raw.type, raw.codexErrorInfo, fields(raw.error).code, fields(raw.error).type];
  const has = (...values: string[]) => tokens.some(token => typeof token === "string" && values.includes(token));
  if (has("insufficient_quota", "quota_exceeded", "billing_hard_limit_reached", "usageLimitExceeded", "creditsExhausted") || status === 402) fact.category = "quota";
  else if (has("unauthorized", "authentication_error", "invalid_api_key") || status === 401 || status === 403) fact.category = "auth";
  else if (has("badRequest", "contextWindowExceeded", "invalid_request_error", "model_not_found") || status === 400 || status === 404 || status === 422) fact.category = "configuration";
  else if (has("content_filter", "policyViolation", "refusal", "sandboxError")) fact.category = "permanent";
  else if (status === 429) fact.category = "rate-limit";
  else if (status === 408) fact.category = "connection";
  else if (fact.status && [425, 500, 502, 503, 504, 529].includes(fact.status)) fact.category = "busy";
  else if (fact.status && fact.status >= 400 && fact.status < 500) fact.category = "permanent";
  else if (has("serverOverloaded", "overloaded_error")) fact.category = "busy";
  else if (has("ENETDOWN", "ENETUNREACH", "EHOSTUNREACH")) fact.category = "offline";
  else if (has("ECONNRESET", "EPIPE", "EAI_AGAIN", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT")
      || info.responseStreamDisconnected || info.httpConnectionFailed) fact.category = "connection";
  else if (has("UND_ERR_HEADERS_TIMEOUT")) fact.category = "first-byte";
  else if (has("UND_ERR_BODY_TIMEOUT")) fact.category = "idle";
  return fact;
}

/** Infrastructure is constructed in Provider; these are adapter-private wire shapes. */
export interface CodexRpcConnection {
  /** Observation only; close() resolving or a rejected RPC does not supply this evidence. */
  inspectLifecycle?(): Pick<RuntimeNativeLifecycleFacts, "transport" | "processes" | "processCoverage" | "reasons">;
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  notify(method: string, params: Record<string, unknown>): void;
  onNotification(listener: (method: string, params: unknown) => void): () => void;
  onServerRequest(handler: (method: string, params: unknown, request?: { signal: AbortSignal }) => Promise<Record<string, unknown>>): void;
  close(): Promise<void>;
}

/** Bound observation without pretending that the losing work has settled. */
export async function observeNativeStop(work: Promise<unknown>, timeoutMs: number, signal?: AbortSignal): Promise<string | undefined> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return "native-stop-invalid-timeout";
  if (signal?.aborted) return "native-stop-observation-aborted";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      work.then(() => undefined, () => "native-stop-cleanup-failed"),
      new Promise<string>(resolve => {
        timer = setTimeout(() => resolve("native-stop-timeout"), timeoutMs);
        onAbort = () => resolve("native-stop-observation-aborted");
        signal?.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally { clearTimeout(timer); if (onAbort) signal?.removeEventListener("abort", onAbort); }
}
export interface CodexEngineInput {
  cwd: string;
  nativeHome: string;
  env: Record<string, string>;
  configOverrides: readonly string[];
  timeoutMs: number;
}
export type CodexEngineFactory = (input: CodexEngineInput) => Promise<CodexRpcConnection>;

export function object(value: unknown, label = "response"): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Codex invalid ${label}`);
  return value as Record<string, unknown>;
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function eventQueue() {
  const entries: SessionEvent[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  return {
    push(event: SessionEvent) { if (!ended) { entries.push(event); wake?.(); wake = undefined; } },
    end() { ended = true; wake?.(); wake = undefined; },
    async *events(): AsyncGenerator<SessionEvent> {
      while (true) {
        if (entries.length) { yield entries.shift()!; continue; }
        if (ended) return;
        await new Promise<void>(resolve => { wake = resolve; });
      }
    },
  };
}

/** Counts active work only; customer and shell review waits pause the deadline. */
export function pausedDeadline(gate: InteractionGate, milliseconds: number, expired: () => void,
  verifierSession?: boolean, review?: VerifierReviewTransport): () => void {
  // The desktop host times this protocol by confirmed group progress, independently of request failure or abort.
  if (verifierSession === true && review?.rule === 3 && review.ackRule === 1 && review.receiptRule === 1) return () => {};
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return () => {};
  let remaining = milliseconds;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const pause = () => {
    if (timer) { clearTimeout(timer); timer = undefined; remaining -= Date.now() - started; }
  };
  const resume = () => {
    if (stopped || timer) return;
    started = Date.now();
    timer = setTimeout(() => { timer = undefined; stopped = true; expired(); }, Math.max(0, remaining));
  };
  const unsubscribe = gate.onChange(waiting => { if (waiting) pause(); else resume(); });
  if (!gate.isWaiting()) resume();
  return () => { stopped = true; pause(); unsubscribe(); };
}

export async function bounded<T>(promise: Promise<T>, milliseconds: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Codex ${label} timed out`)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

/** Bounded projection of the opaque native `results` list into the row detail; longer lists are marked, never silently cut. */
const WEB_SEARCH_RESULTS_CAP = 20;

/**
 * Projects one native `webSearch` thread item (item/completed) into a single ANS message row.
 * Detail v1 (2026-10-16 web-search implementation): only fields the app-server actually reported
 * are carried; missing fields stay missing; nothing is invented. Tolerant by contract — a
 * malformed item still yields the fallback row and never throws.
 */
export function webSearchRow(item: Record<string, unknown>): { summary: string; detail: Record<string, unknown> } {
  const query = typeof item.query === "string" && item.query ? item.query : undefined;
  const detail: Record<string, unknown> = { version: 1, source: "web-search" };
  if (typeof item.id === "string" && item.id) detail.itemId = item.id;
  if (query !== undefined) detail.query = query;
  const action = item.action && typeof item.action === "object" && !Array.isArray(item.action) ? item.action as Record<string, unknown> : undefined;
  if (action && typeof action.type === "string" && action.type) {
    const projected: Record<string, unknown> = { type: action.type };
    if (typeof action.url === "string") projected.url = action.url;
    if (typeof action.pattern === "string") projected.pattern = action.pattern;
    if (Array.isArray(action.queries) && action.queries.every(value => typeof value === "string")) projected.queries = [...action.queries];
    detail.action = projected;
  }
  if (Array.isArray(item.results)) {
    detail.results = item.results.slice(0, WEB_SEARCH_RESULTS_CAP).map(entry => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return {};
      const record = entry as Record<string, unknown>;
      const row: Record<string, unknown> = {};
      if (typeof record.title === "string") row.title = record.title;
      if (typeof record.url === "string") row.url = record.url;
      return row;
    });
    if (item.results.length > WEB_SEARCH_RESULTS_CAP) detail.resultsTruncated = true;
  }
  return { summary: query === undefined ? "联网搜索" : `联网搜索：${query}`, detail };
}

/**
 * G-4 V2（P2）模型面工具名：P0 探针实证 0.162.1 把 MCP 工具经 `type:"namespace"` 桥
 * `mcp__<server>`（`-`→`_`）下发、回传须 `name`＋`namespace` 双字段；行名沿三平台
 * `mcp__<server>__<tool>` 家族形态（§5.4 行内容面统一）。
 */
export function mcpToolName(server: string, tool: string): string {
  return `mcp__${server.replace(/[^A-Za-z0-9_]/g, "_")}__${tool}`;
}

/**
 * G-4 V2（P2）：`mcpToolCall` item（item/completed）→ native-result 事实块（探针字段全集：
 * server/tool/status/arguments/result.content/error/durationMs）。文本块保真、其余块如实
 * 标 `unsupported`（沿核心 `RuntimeNativeToolResultFactsV1` 纪律）；`status:"failed"` 或
 * 带 error 即 `isError`。纯函数、容错不抛（坏形状 ⇒ 空 content＋按字段可得性取）。
 */
export function mcpToolCallNative(item: Record<string, unknown>): { isError: boolean; content: Array<{ type: "text"; text: string } | { type: "unsupported" }>; errorText?: string } {
  const result = item.result && typeof item.result === "object" && !Array.isArray(item.result) ? item.result as Record<string, unknown> : undefined;
  const content: Array<{ type: "text"; text: string } | { type: "unsupported" }> = [];
  if (Array.isArray(result?.content)) {
    for (const block of result.content) {
      const record = block && typeof block === "object" && !Array.isArray(block) ? block as Record<string, unknown> : undefined;
      if (record?.type === "text" && typeof record.text === "string") content.push({ type: "text", text: record.text });
      else content.push({ type: "unsupported" });
    }
  }
  const error = item.error && typeof item.error === "object" && !Array.isArray(item.error) ? item.error as Record<string, unknown> : undefined;
  const errorText = typeof error?.message === "string" && error.message !== "" ? error.message : undefined;
  return { isError: item.status === "failed" || errorText !== undefined, content, ...(errorText !== undefined ? { errorText } : {}) };
}

/** Internal compatibility decision; an entire reasoning-object rejection is not an effort rejection. */
export function reasoningRejection(error: unknown): "field" | "value" | undefined {
  const records: Record<string, unknown>[] = [];
  const texts: string[] = [];
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 5) return;
    if (typeof value === "string") {
      texts.push(value);
      try { visit(JSON.parse(value), depth + 1); } catch { /* Only exact JSON envelopes are decoded. */ }
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      records.push(record);
      for (const [key, child] of Object.entries(record)) {
        if (key === "message" || key === "error" || key === "codexErrorInfo" || (child && typeof child === "object")) visit(child, depth + 1);
      }
    }
  };
  visit(error);
  // Preserve native HTTP/error metadata: a parameter-looking body must not disguise a transport failure.
  for (const record of records) {
    for (const key of ["status", "statusCode", "httpStatusCode", "http_status", "status_code"]) {
      const status = Number(record[key]);
      if (Number.isFinite(status) && status >= 400 && status !== 400 && status !== 422) return undefined;
    }
    const kind = `${String(record.type ?? "")} ${String(record.code ?? "")}`;
    if (/auth|rate_limit|server_error|timeout|connection|model_not_found/i.test(kind)) return undefined;
  }
  if (texts.some(text => /\b(?:HTTP|status(?: code)?)\s*[:=]?\s*(?:401|403|408|429|5\d\d)\b/i.test(text)
      || /unknown model|model[^\n]*not found/i.test(text))) return undefined;
  const effortFields = new Set(["effort", "reasoning.effort", "reasoning_effort", "model_reasoning_effort"]);
  const parameter = records.find(record => typeof record.param === "string");
  if (parameter) {
    if (!effortFields.has(String(parameter.param))) return undefined;
    const message = String(parameter.message ?? "");
    const code = String(parameter.code ?? "");
    const type = String(parameter.type ?? "");
    if (type && !["invalid_request_error", "invalid_parameter", "validation_error"].includes(type)) return undefined;
    if (/^(unsupported_parameter|unknown_parameter|unrecognized_parameter)$/.test(code)
        || /\b(?:unsupported|unknown|unrecognized)\s+(?:parameter|field)\b/i.test(message)) return "field";
    if (/^(unsupported_value|invalid_value|value_not_supported)$/.test(code)
        || /\b(?:unsupported|invalid)\s+value\b|\bsupported values\b|\b(?:effort|value)\b[^\n]*\bnot supported\b/i.test(message)) return "value";
    return undefined;
  }
  // Narrow, previously observed plain-text form. Do not match a model name or a whole reasoning object.
  if (texts.some(text => /^(?:Unsupported parameter|Unknown field):\s*["']?(?:reasoning\.effort|model_reasoning_effort|reasoning_effort|effort)["']?\.?$/i.test(text.trim()))) return "field";
  return undefined;
}

export function isReasoningParamRejection(error: unknown): boolean { return reasoningRejection(error) !== undefined; }
