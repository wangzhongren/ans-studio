import type * as SDK from "@anthropic-ai/claude-agent-sdk";
import { isDeepStrictEqual } from "node:util";
import type { InteractionGate, RuntimeModelFailureCategory, VerifierReviewRejectionCode, VerifierReviewTransport } from "../../model/runtime.ts";

type TransportFault = { category: RuntimeModelFailureCategory; status?: number; retryAfterMs?: number };

// Accept only transport metadata or SDK synthetic error frames. Never parse a
// normal assistant message or pass the SDK payload into the event stream.
export function claudeTransportFault(status: unknown, code?: unknown, errorText = ""): TransportFault {
  const http = typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599
    ? status : undefined;
  const fault = (category: RuntimeModelFailureCategory): TransportFault =>
    http === undefined ? { category } : { category, status: http };
  if (code === "billing_error" || code === "insufficient_quota" || http === 402
    || /insufficient[_ ]quota|quota[_ ]exceeded|credit balance is too low|billing_hard_limit_reached|额度已耗尽/i.test(errorText))
    return fault("quota");
  if (code === "authentication_failed" || code === "cloud_credential_error" || code === "oauth_org_not_allowed"
    || http === 401 || http === 403) return fault("auth");
  if (code === "invalid_request" || code === "model_not_found" || http === 400 || http === 404 || http === 422)
    return fault("configuration");
  if (code === "verification_required" || code === "account_on_hold" || code === "max_output_tokens"
    || code === "refusal" || code === "model_refusal") return fault("permanent");
  if (http === 429 || code === "rate_limit") return fault("rate-limit");
  if (http === 408 || http === 504 || code === "ECONNRESET" || code === "ETIMEDOUT" || code === "EPIPE"
    || code === "EAI_AGAIN" || code === "UND_ERR_SOCKET") return fault("connection");
  if (code === "ENETUNREACH" || code === "ENETDOWN" || code === "EHOSTUNREACH") return fault("offline");
  if (http === 425 || http === 500 || http === 502 || http === 503 || http === 529 || code === "overloaded")
    return fault("busy");
  return fault(http !== undefined && http >= 400 && http < 500 ? "permanent" : "unknown");
}

export function claudeTransportException(error: unknown): TransportFault {
  const e = error as { code?: unknown; status?: unknown; cause?: { code?: unknown }; retryAfterMs?: number };
  const fault = claudeTransportFault(e?.status, e?.code ?? e?.cause?.code);
  if (Number.isSafeInteger(e?.retryAfterMs) && e.retryAfterMs! >= 0) fault.retryAfterMs = e.retryAfterMs;
  return fault;
}

// A CLI can issue PreToolUse as soon as one block arrives, before the response
// has even finished streaming. Wait for the *whole* response, including its
// stop reason, before admitting any call. A tool_result is only a local echo
// until a subsequent, distinct response has completed on this same turn.
export function createClaudeReviewTurn(transport: VerifierReviewTransport, turnId: string, uuid: string,
  signal: AbortSignal, validators: Map<string, (args: unknown) => boolean>) {
  type Call = { id: string; name: string; input: unknown };
  let prompt: string | undefined, session: string | undefined;
  let stream: { id: string; success?: boolean; calls: Call[] } | undefined;
  let ready = Promise.withResolvers<void>();
  const seen = new Set<string>();
  let confirmed = false, claimed = false;
  let allowed: Call | undefined;
  let following: Call[] = [];
  let pending: { id: string; text: string; confirm(): boolean; echoed?: boolean } | undefined;
  const fail = (): never => { throw new Error("Claude verifier delivery unconfirmed"); };
  function conflict(id = pending?.id): never {
    transport.conflict?.(turnId, id);
    return fail();
  }
  const reject = (call: Call, code: VerifierReviewRejectionCode) => {
    if (!transport.reject(turnId, call.id, call.name.replace(/^mcp__ans__/, ""), code, call.input)) fail();
  };
  function finishCall() {
    allowed = undefined;
    claimed = false;
    for (const call of following) reject(call, "unconfirmed-delivery");
    following = [];
  }
  function complete(calls: Call[]) {
    if (!confirmed) {
      if (!prompt) return fail();
      if (!transport.confirmPrompt(turnId, prompt)) conflict();
      confirmed = true;
      prompt = undefined;
    } else if (pending) {
      if (!pending.echoed || !pending.confirm()) fail();
      pending = undefined;
    }
    // Classify from assistant blocks, including names and invalid arguments
    // the CLI may drop before PreToolUse or MCP validation. Preserve order.
    for (const call of calls) {
      const valid = validators.get(call.name);
      // Recheck the original argument digest even if the CLI suppresses duplicate
      // tool IDs before PreToolUse. The core reuses the original refusal.
      if (transport.rejectionMessage?.(turnId, call.id)) reject(call, "unconfirmed-delivery");
      else if (allowed) following.push(call);
      else if (!call.id?.trim()) reject(call, "invalid-call");
      else if (!valid) reject(call, "unavailable-tool");
      else if (!valid(call.input)) reject(call, "invalid-arguments");
      else allowed = call;
    }
    ready.resolve();
  }
  signal.addEventListener("abort", () => ready.resolve(), { once: true });
  return {
    submit(nativeId: string, actual: string) { session = nativeId; prompt = actual; },
    async claim(id: string, name: string, input: unknown, live: boolean) {
      await ready.promise;
      if (signal.aborted || !allowed || claimed || id !== allowed.id) return false;
      if (live && name === allowed.name && isDeepStrictEqual(input, allowed.input)) {
        claimed = true;
        return true;
      }
      if (transport.ackRule === 1) {
        transport.conflict?.(turnId, id);
        return false;
      }
      reject(allowed, "invalid-call");
      finishCall();
      return false;
    },
    matchesClaim(id: string, input: unknown) {
      return claimed && allowed?.id === id && isDeepStrictEqual(input, allowed.input);
    },
    finishCall,
    reply(id: string, text: string, confirm: () => boolean) { pending = { id, text, confirm }; },
    observe(frame: SDK.SDKMessage) {
      if (signal.aborted) return;
      if (frame.type === "stream_event" || frame.type === "assistant") {
        if (!session || frame.session_id !== session || frame.parent_tool_use_id !== null
          || frame.user_message_uuid && frame.user_message_uuid !== uuid
          || frame.user_message_uuids && (frame.user_message_uuids.length !== 1 || frame.user_message_uuids[0] !== uuid)) conflict();
      }
      if (frame.type === "stream_event") {
        const event = frame.event;
        if (event.type === "message_start") {
          const id = event.message.id;
          if (seen.has(id)) conflict();
          if (stream || !id || allowed || pending && !pending.echoed
            || !confirmed && frame.user_message_uuid !== uuid) fail();
          if (confirmed) ready = Promise.withResolvers<void>();
          seen.add(id);
          stream = { id, calls: [] };
        } else if (!stream) return fail();
        else if (event.type === "message_delta") {
          const reason = event.delta.stop_reason;
          stream.success = stream.calls.length ? reason === "tool_use" : reason === "end_turn" || reason === "stop_sequence";
        } else if (event.type === "message_stop") {
          if (!stream.success) fail();
          complete(stream.calls);
          stream = undefined;
        }
      } else if (frame.type === "assistant") {
        if (frame.agent_id || stream && frame.message.id !== stream.id) conflict();
        if (frame.error || frame.aborted || frame.resume_reason || frame.supersedes
          || !stream || frame.message.role !== "assistant") return fail();
        for (const block of frame.message.content) if (block.type === "tool_use") stream.calls.push(block);
      } else if (frame.type === "user" && pending && Array.isArray(frame.message.content)) {
        for (const block of frame.message.content) {
          if (block.type !== "tool_result") continue;
          if (block.tool_use_id !== pending.id) {
            // The CLI echoes denials from the same batch alongside the one accepted result.
            if (transport.ackRule === 1 && (!block.is_error || !transport.rejectionMessage?.(turnId, block.tool_use_id))) conflict();
            continue;
          }
          const value = block.content;
          const text = typeof value === "string" ? value : value?.length === 1 && value[0].type === "text" ? value[0].text : undefined;
          if (pending.echoed || block.is_error || pending.text !== text || frame.message.role !== "user"
            || frame.session_id !== session || frame.parent_tool_use_id !== null || frame.isSynthetic
            || "isReplay" in frame && frame.isReplay || "agent_id" in frame && frame.agent_id) conflict();
          pending.echoed = true;
        }
      } else if (frame.type === "result") {
        if (frame.session_id !== session || frame.user_message_uuid && frame.user_message_uuid !== uuid) conflict();
        if (!confirmed || stream || allowed || pending || frame.user_message_uuid !== uuid) fail();
      } else if (frame.type === "system" && frame.subtype === "api_retry") fail();
    },
  };
}

export function createQueue<T>() {
  const values: T[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  return {
    push(value: T) { if (!closed) { values.push(value); wake?.(); wake = undefined; } },
    close() { closed = true; wake?.(); wake = undefined; },
    async *stream(): AsyncGenerator<T> {
      while (true) {
        if (values.length) yield values.shift()!;
        else if (closed) return;
        else await new Promise<void>((resolve) => { wake = resolve; });
      }
    },
  };
}

export function abortError(): Error {
  const error = new Error("Claude 本轮已中止");
  error.name = "AbortError";
  return error;
}

/**
 * The bundled SDK rejects control requests with a plain Error carrying exactly this message once the
 * query is already closed (its `request()` / pending-response cleanup path). For `interrupt()` that
 * means the query is already gone — i.e. the stop already happened — not an interrupt failure.
 * Deliberately exact: any other rejection still propagates.
 */
export function isQueryClosedError(error: unknown): boolean {
  return error instanceof Error && error.message === "Query closed before response received";
}

/** Framework deadline; pauses on the injected gate and listens to this turn's signal. */
export async function waitForTurn<T>(work: Promise<T>, signal: AbortSignal, timeoutMs: number, gate: InteractionGate): Promise<T> {
  let remaining = timeoutMs;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reject!: (error: Error) => void;
  const cancellation = new Promise<never>((_resolve, fail) => { reject = fail; });
  const stop = () => {
    if (timer) { clearTimeout(timer); timer = undefined; remaining = Math.max(0, remaining - (Date.now() - started)); }
  };
  const start = () => {
    if (timer || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return;
    started = Date.now();
    timer = setTimeout(() => {
      timer = undefined;
      const error = new Error(`Claude 本轮超时（${timeoutMs}ms）`);
      error.name = "TimeoutError";
      reject(error);
    }, remaining);
  };
  const onAbort = () => reject(abortError());
  const unsubscribe = gate.onChange((waiting) => { if (waiting) stop(); else start(); });
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  else if (!gate.isWaiting()) start();
  try { return await Promise.race([work, cancellation]); }
  finally { stop(); unsubscribe(); signal.removeEventListener("abort", onAbort); }
}
