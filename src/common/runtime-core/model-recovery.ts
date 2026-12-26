import { isRuntimeModelFailureEvidence, type RuntimeModelFailure, type RuntimeModelFailureEvidence } from "../../model/runtime.ts";

/** Copy only the typed transport fields. No provider error, response or arbitrary diagnostic text survives. */
export function readFailureEvidence(value: unknown): RuntimeModelFailureEvidence | undefined {
  if (!isRuntimeModelFailureEvidence(value)) return undefined;
  const { category, status, attempts, stopped, contextReusable, replaySafe, retryAfterMs, firstFailureAt } = value;
  return { version: 1, category, ...(status !== undefined && { status }), attempts, stopped, contextReusable,
    replaySafe, retryAfterMs, firstFailureAt };
}

export function failureRecord(evidence: RuntimeModelFailureEvidence | undefined, at: number, attempts: number,
  replaySafe: boolean, stopReason: RuntimeModelFailure["stopReason"]): RuntimeModelFailure {
  return { version: 1, category: evidence?.category ?? "unknown", ...(evidence?.status !== undefined && { status: evidence.status }),
    attempts, replaySafe, at, stopReason };
}

export function recoveryDelayMs(attempts: number, retryAfterMs = 0) {
  return Math.max(retryAfterMs, Math.min(30_000, 1_000 * 2 ** (attempts - 1)));
}

/** Abort clears the timer even when the prompt is concurrently disposed. */
export function waitForRecovery(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}
