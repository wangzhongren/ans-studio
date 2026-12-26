import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { flushDiagnostics, getDiagnosticsStatus } from "../../src/common/shared/diagnostics.ts";
import { translate } from "../../src/common/shared/i18n/index.ts";
import type { DirectJob } from "../../src/model/direct-delivery.ts";
import { isRuntimeModelFailure, type RuntimeModelFailure } from "../../src/model/runtime.ts";
import { mainT } from "./i18n.ts";

export type DirectRoleFailureFacts = {
  errorCode?: string;
  outcome?: "failed" | "aborted" | "timed_out";
  attempts?: number;
  replaySafe?: boolean;
  timeoutKind?: "first-byte" | "idle";
  modelFailure?: RuntimeModelFailure;
  delegationUnsafe?: boolean;
};

const requestFailureCodes = new Set([
  "MODEL_REQUEST_FAILED", "MODEL_REQUEST_RETRY_EXHAUSTED", "network-offline-timeout",
  "request-timeout-first-byte", "request-timeout-idle",
]);
const transientHttpStatus = new Set([408, 429, 500, 502, 503, 504, 529]);
const maxDiagnosticBytes = 1024 * 1024;
const diagnosticLookbackMs = 16 * 60 * 1000;
const diagnosticGraceMs = 30 * 1000;
const postRetryFailureGraceMs = 60 * 1000;
const maxExpectedSdkBackoffMs = 5 * 60 * 1000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function roleFailureFacts(value: unknown): DirectRoleFailureFacts {
  const { errorCode, outcome, attempts, replaySafe, timeoutKind, modelFailure, delegationUnsafe } = record(value);
  const failure = isRuntimeModelFailure(modelFailure) ? modelFailure : undefined;
  return {
    ...(typeof errorCode === "string" && requestFailureCodes.has(errorCode) ? { errorCode } : {}),
    ...(outcome === "failed" || outcome === "aborted" || outcome === "timed_out" ? { outcome } : {}),
    ...(failure ? { modelFailure: { ...failure }, attempts: failure.attempts, replaySafe: failure.replaySafe } : {
      ...(typeof attempts === "number" && Number.isSafeInteger(attempts) && attempts > 0 && attempts <= 1000 ? { attempts } : {}),
      ...(typeof replaySafe === "boolean" ? { replaySafe } : {}),
    }),
    ...(delegationUnsafe === true && { delegationUnsafe: true }),
    ...(timeoutKind === "first-byte" || timeoutKind === "idle" ? { timeoutKind } : {}),
  };
}

export function roleFailureDetail(summary: string, facts: DirectRoleFailureFacts): string {
  return [summary,
    facts.errorCode ? mainT("main.directDelivery.failureModelErrorCode", { code: facts.errorCode }) : undefined,
    facts.attempts === undefined ? undefined : mainT("main.directDelivery.failureModelAttempts", { count: facts.attempts }),
    facts.timeoutKind ? mainT("main.directDelivery.failureModelTimeoutStage", { stage: facts.timeoutKind }) : undefined,
    facts.replaySafe === false ? mainT("main.directDelivery.failureNotReplayable") : undefined,
  ].filter(Boolean).join("\n");
}

export type ClaudeWorkerFailure = DirectRoleFailureFacts & {
  errorCode: string;
  sdkRetries: number;
  httpStatus?: number;
  terminalFollowsRetry: boolean;
  matchedTerminal: boolean;
};

export function verifiedRequestFailure(job: DirectJob, facts?: ClaudeWorkerFailure) {
  const failure = job.failures?.[0];
  if (!facts?.matchedTerminal || !facts.attempts || !job.turnId || !job.detail || !failure
    || failure.detail !== job.detail && !failure.detail.startsWith(job.detail + "\n")
    || !["MODEL_REQUEST_FAILED", "MODEL_REQUEST_RETRY_EXHAUSTED"].includes(facts.errorCode)
    || job.tests?.length || job.dependencyInstalls?.length || job.dependencyFailures?.length) return false;
  // A restart may have interrupted settlement after a provider logged a failure.
  // The restart marker still disqualifies the turn, even in another UI locale.
  for (const locale of ["zh-CN", "en-US"] as const) {
    if ([translate(locale, "main.directDelivery.handbackInterrupted"), translate(locale, "main.customerInput.reason.aborted"),
      translate(locale, "main.directDelivery.roleTimedOut"), translate(locale, "main.directDelivery.roleRequestFirstByteTimeout"),
      translate(locale, "main.directDelivery.roleRequestIdleTimeout")].includes(job.detail.split("\n")[0]!)) return false;
  }
  return facts.replaySafe === true || facts.replaySafe === false && !!job.writes?.length;
}

export function isTransientClaudeWorkerFailure(failure: ClaudeWorkerFailure): boolean {
  return failure.terminalFollowsRetry && failure.httpStatus !== undefined && transientHttpStatus.has(failure.httpStatus)
    && (failure.errorCode === "MODEL_REQUEST_FAILED" || failure.errorCode === "MODEL_REQUEST_RETRY_EXHAUSTED");
}

async function diagnosticTail(file: string): Promise<readonly string[]> {
  try {
    const before = await lstat(file);
    if (!before.isFile() || before.isSymbolicLink()) return [];
    const handle = await open(file, "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || before.dev !== info.dev || before.ino !== info.ino) return [];
      const size = Math.min(info.size, maxDiagnosticBytes);
      const position = info.size - size;
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(size), 0, size, position);
      const lines = buffer.toString("utf8", 0, bytesRead).split("\n");
      return position ? lines.slice(1) : lines;
    } finally {
      await handle.close();
    }
  } catch {
    return [];
  }
}

/** Read only the bounded local diagnostics associated with a real worker failure. */
export async function readClaudeWorkerFailure(job: DirectJob): Promise<ClaudeWorkerFailure | undefined> {
  const latest = job.failures?.at(-1);
  const at = latest?.at ? Date.parse(latest.at) : NaN;
  const now = Date.now();
  const { directory, retentionMs } = getDiagnosticsStatus();
  if (!directory || !job.turnId || !job.binding || latest?.attempt !== job.attempt
    || !Number.isFinite(at) || at < now - retentionMs || at > now + diagnosticGraceMs) return undefined;

  const oldest = Math.max(at - diagnosticLookbackMs, now - retentionMs);
  const newest = Math.min(at + diagnosticGraceMs, now + diagnosticGraceMs);
  const days = new Set([new Date(oldest).toISOString().slice(0, 10), new Date(newest).toISOString().slice(0, 10)]);
  await flushDiagnostics();
  const lines = (await Promise.all([...days].map(day => diagnosticTail(path.join(directory, `ans-diagnostics-${day}.jsonl`))))).flat();
  const retries: { at: number; httpStatus?: number; backoffMs: number }[] = [];
  let failures = 0;
  let timedOut = false;
  let terminal: { at: number; facts: DirectRoleFailureFacts & { errorCode: string } } | undefined;
  for (const line of lines) {
    let row: Record<string, unknown>;
    try { row = record(JSON.parse(line)); } catch { continue; }
    if (row.component !== "provider.claude" || row.projectRoot !== job.binding.workspaceRoot
      || row.turnId !== job.turnId || row.roleId !== job.role || typeof row.at !== "string") continue;
    const eventAt = Date.parse(row.at);
    if (!Number.isFinite(eventAt) || eventAt < oldest || eventAt > newest) continue;
    if (row.event === "request.sdk-retry") {
      const httpStatus = typeof row.errorCode === "string" && /^[45]\d{2}$/.test(row.errorCode) ? Number(row.errorCode) : undefined;
      const backoffMs = typeof row.durationMs === "number" && Number.isFinite(row.durationMs)
        ? Math.max(0, Math.min(maxExpectedSdkBackoffMs, row.durationMs)) : 0;
      if (httpStatus !== undefined || row.errorCode === "no-response") retries.push({ at: eventAt, httpStatus, backoffMs });
    }
    if (row.event === "request.timeout") timedOut = true;
    if (row.event !== "request.failed") continue;
    failures++;
    if (terminal && terminal.at >= eventAt) continue;
    const facts = roleFailureFacts({ errorCode: row.errorCode, attempts: row.attempt, outcome: "failed",
      replaySafe: row.replayPlan === "safe" ? true : row.replayPlan === "unsafe" ? false : undefined });
    if (facts.errorCode) terminal = { at: eventAt, facts: { ...facts, errorCode: facts.errorCode } };
  }
  if (!terminal) return undefined;
  const prior = retries.filter(row => row.at <= terminal.at).sort((left, right) => left.at - right.at);
  const lastRetry = prior.at(-1);
  return { ...terminal.facts, sdkRetries: prior.length, httpStatus: lastRetry?.httpStatus,
    matchedTerminal: failures === 1 && !timedOut && terminal.at <= at,
    terminalFollowsRetry: !!lastRetry && terminal.at - lastRetry.at <= lastRetry.backoffMs + postRetryFailureGraceMs };
}
