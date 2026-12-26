import { mainT } from "./i18n.ts";
import type { ProjectConfig } from "../../src/model/role.ts";
import { isRuntimeSessionDrained, type RuntimeModelRecovery, type VerifierReviewEvent } from "../../src/model/runtime.ts";
import type { OperatorChannelFn, ProjectDependencyInstallFn, PromptImage, PromptTurnStartedMetadata, RoleSession, RuntimeKind, VerifierSessionEvent, VerifierSessionBinding, VerifierSessionReply } from "../../src/model/runtime.ts";
import { openDirectDeliveryGovernanceSession, openDirectDeliveryWorkerSession, type DirectDeliveryWorkerScope, type DirectSyntaxCheck,
  type RuntimeAdapterFactoryOptions } from "../../src/pipeline/orchestration/run-role.ts";
import type { DesktopShellArming } from "./operator-channel.ts";
import { roleFailureDetail, roleFailureFacts, type DirectRoleFailureFacts } from "./direct-delivery-failure.ts";

const roleIds = ["chief", "convener", "verifier"] as const;
const maxReportBytes = 128 * 1024;

export interface DirectRoleInput {
  project: ProjectConfig;
  runtime: RuntimeKind;
  roleId: string;
  prompt: string;
  images?: readonly PromptImage[];
  runtimeOptions?: RuntimeAdapterFactoryOptions;
  onStart?: (metadata: PromptTurnStartedMetadata) => void;
  signal?: AbortSignal;
  modelRecovery?: RuntimeModelRecovery;
  executionReview?: true;
  verifier?: {
    binding: VerifierSessionBinding;
    exchange(event: VerifierSessionEvent): Promise<VerifierSessionReply | undefined>;
    settled(): Promise<string | undefined>;
  };
  verifierReview?: {
    binding: VerifierSessionBinding;
    expires?(): number;
    /** A private teardown receipt, never inferred from a tool reply. */
    isolated?(): void;
    exchange(event: VerifierReviewEvent, turnId: string): Promise<VerifierSessionReply | undefined>;
    settled(): Promise<string | undefined>;
  };
  worker?: DirectDeliveryWorkerScope;
  installProjectDependencies?: ProjectDependencyInstallFn;
  onSelfTest?: (observation: DirectSyntaxCheck) => void | Promise<void>;
  shellOperatorChannel?: OperatorChannelFn;
  shellArming?: DesktopShellArming;
}

function recoveryForTurn(input: DirectRoleInput, signal?: AbortSignal): RuntimeModelRecovery | undefined {
  const recovery = input.modelRecovery;
  if (!recovery) return;
  const review = input.verifierReview;
  if (!review?.expires) return { ...recovery, signal };
  // Acknowledged progress may move this group's silence deadline during a
  // prompt. Its monitor owns cancellation. Only the wait test samples it.
  if (review.binding.receiptRule) return { ...recovery, signal, deadlineAt: undefined, replayBefore: review.expires };
  return { ...recovery, signal, deadlineAt: Math.min(recovery.deadlineAt ?? Infinity, review.expires()) };
}

function drained(session: RoleSession, turnId?: string) {
  try {
    const lifecycle = session.inspectLifecycle?.();
    return !!turnId && lifecycle?.settledTurnId === turnId && lifecycle.turnId === turnId
      && lifecycle.sessionId === session.sessionId && isRuntimeSessionDrained(lifecycle);
  } catch { return false; }
}

export class VerifierHostError extends Error {}

export class DirectRoleRunError extends Error {
  readonly code: string;
  readonly started: boolean;
  readonly facts: DirectRoleFailureFacts;

  constructor(code: string, started: boolean, message: string, facts: DirectRoleFailureFacts = {}, options?: ErrorOptions) {
    const safeFacts = roleFailureFacts(facts);
    super(roleFailureDetail(message, safeFacts), options);
    this.name = "DirectRoleRunError";
    this.code = code;
    this.started = started;
    this.facts = safeFacts;
  }
}

function roleFailureSummary(facts: DirectRoleFailureFacts, started: boolean): string {
  if (!started) return mainT("main.directDelivery.roleModelUnavailable");
  if (facts.outcome === "aborted") return mainT("main.customerInput.reason.aborted");
  if (facts.outcome === "timed_out") return mainT("main.directDelivery.roleTimedOut");
  if (facts.timeoutKind === "first-byte") return mainT("main.directDelivery.roleRequestFirstByteTimeout");
  if (facts.timeoutKind === "idle") return mainT("main.directDelivery.roleRequestIdleTimeout");
  if (facts.errorCode === "network-offline-timeout") return mainT("main.networkStatus.offlineTimeout");
  if (facts.errorCode === "MODEL_REQUEST_RETRY_EXHAUSTED") return mainT("main.requestStatus.retryExhausted");
  return mainT("main.directDelivery.roleModelInterrupted");
}

/** One role turn with an in-memory conversation and a delivery receipt owned by the caller. */
export async function runDirectRole(input: DirectRoleInput): Promise<string> {
  const review = input.verifierReview;
  const { verifier, project, runtime, roleId, prompt, images, runtimeOptions, onStart, worker, onSelfTest, shellOperatorChannel, shellArming } = input;
  const recoverySignal = input.modelRecovery?.signal;
  const signal = recoverySignal && input.signal && recoverySignal !== input.signal
    ? AbortSignal.any([input.signal, recoverySignal]) : input.signal ?? recoverySignal;
  if (!worker && !roleIds.some(id => id === roleId)) throw new DirectRoleRunError("role-not-available", false, mainT("main.directDelivery.roleUnavailable"));

  let turnId: string | undefined;
  let handle: RoleSession | undefined;
  let stoppedFailure: DirectRoleRunError | undefined;
  let confirmedFailure: DirectRoleRunError | undefined;
  let completed = false;
  const abort = () => { void Promise.resolve(handle?.abort?.()).catch(() => undefined); };
  const aborted = () => new DirectRoleRunError("role-turn-aborted", false, mainT("main.directDelivery.roleTurnAborted"),
    { outcome: "aborted" }, { cause: signal?.reason });
  try {
    if (signal?.aborted) throw aborted();
    if (input.executionReview && (worker || verifier || review || roleId !== 'convener')
      || (verifier || review) && (worker || roleId !== 'verifier')
      || verifier && (review || verifier.binding.version !== 2) || review && review.binding.version !== 3) throw aborted();
    handle = worker ? await openDirectDeliveryWorkerSession({ roleId, project, runtime, scope: worker, onSelfTest, shellOperatorChannel, shellArming }, {
      ...runtimeOptions, installProjectDependencies: input.installProjectDependencies,
    })
      : await openDirectDeliveryGovernanceSession({ project, runtime, roleId, executionReview: input.executionReview, verifierSession: (review ?? verifier)?.binding }, runtimeOptions);
    if (signal?.aborted) throw aborted();
    signal?.addEventListener("abort", abort, { once: true });
    if (verifier || review) {
      const session = handle;
      const events = session.events()[Symbol.asyncIterator]();
      let next: string | undefined = prompt;
      while (next !== undefined) {
        if (signal?.aborted) throw aborted();
        turnId = undefined;
        const sent = session.prompt(next, { modelRecovery: recoveryForTurn(input, signal),
          onTurnStarted(metadata) { turnId = metadata.turnId; onStart?.(metadata); } });
        const consume = async () => {
          while (true) {
            const { value: event, done } = await events.next();
            if (done || signal?.aborted) throw new DirectRoleRunError("role-turn-unsettled", !!turnId, mainT("main.directDelivery.roleTurnUnsettled"));
            if (!turnId || event.turnId !== turnId || event.roleId !== roleId || event.runtime !== runtime) continue;
            if (event.verifier || event.verifierReview) {
              if (event.verifier && !verifier || event.verifierReview && !review) throw aborted();
              const reply = event.verifierReview
                ? await review!.exchange(event.verifierReview, turnId)
                : await verifier!.exchange(event.verifier!);
              if (signal?.aborted || reply && !session.respondVerifier?.(reply))
                throw new DirectRoleRunError("verifier-response-unknown", true, mainT("main.directDelivery.handbackInterrupted"));
            } else if (event.kind === "settled") {
              const facts = roleFailureFacts(event.detail as DirectRoleFailureFacts);
              if ((event.detail as {outcome?: string} | undefined)?.outcome !== "completed")
                throw new DirectRoleRunError(facts.errorCode ?? "role-turn-failed", true, roleFailureSummary(facts, true), facts);
              return;
            }
          }
        };
        const received = consume();
        try { await Promise.all([received, sent]); }
        catch (error) {
          // Core queues its final delivery signal before terminating a started
          // turn, even when the prompt promise rejects before our file replay.
          const failure = review?.binding.ackRule && turnId
            ? await received.catch(err => err)
            : await Promise.race([received.catch(err => err), new Promise(resolve => setImmediate(resolve))]);
          abort();
          throw failure instanceof Error ? failure : error;
        }
        next = await (review ?? verifier)!.settled();
      }
      return "";
    }
    const events = handle.events();
    const report = (async () => {
      let text = "";
      for await (const event of events) {
        if (!turnId || event.turnId !== turnId || event.roleId !== roleId || event.runtime !== runtime) continue;
        const detail = event.detail as { source?: unknown; outcome?: unknown; modelStopped?: unknown } | undefined;
        if (event.kind === "message" && detail?.source === undefined && event.summary.trim()) text = event.summary;
        if (event.kind !== "settled") continue;
        if (detail?.outcome !== "completed") {
          const facts = roleFailureFacts(detail);
          const options = facts.outcome === "aborted" && signal?.aborted ? { cause: signal.reason } : undefined;
          const error = new DirectRoleRunError(facts.errorCode ?? "role-turn-failed", true, roleFailureSummary(facts, true), facts, options);
          // A read-only decision may be handed off after a stopped model
          // request even when partial text makes replay unsafe.
          const failure = facts.modelFailure;
          if (roleId === "chief" && !worker && input.modelRecovery?.onFailure && facts.outcome === "failed"
            && failure && ["permanent", "unknown", "unsafe", "deadline"].includes(failure.stopReason)
            && detail?.modelStopped === true) stoppedFailure = error;
          throw error;
        }
        completed = true;
        if (text.trim() && Buffer.byteLength(text, "utf8") <= maxReportBytes) return text.trim();
        throw new DirectRoleRunError("invalid-role-report", true, mainT("main.directDelivery.roleReportInvalid"));
      }
      throw new DirectRoleRunError("role-turn-unsettled", turnId !== undefined, mainT("main.directDelivery.roleTurnUnsettled"));
    })();
    const sent = handle.prompt(prompt, {
      modelRecovery: recoveryForTurn(input, signal),
      ...(images?.length ? { images: [...images] } : {}),
      onTurnStarted: metadata => { turnId = metadata.turnId; onStart?.(metadata); },
    });
    try {
      const [text] = await Promise.all([report, sent]);
      return text;
    } catch (error) {
      if (error instanceof DirectRoleRunError || !turnId) {
        // A terminal event can precede the final persistence acknowledgement.
        if (completed || stoppedFailure && error === stoppedFailure) {
          await sent;
          confirmedFailure = stoppedFailure;
        }
        throw error;
      }
      // A rejected prompt and its settled event can arrive in the opposite order.
      // Drain the already queued event without waiting on an unsettled session.
      const reported = await Promise.race([
        report.catch(failure => failure),
        new Promise<undefined>(resolve => setImmediate(() => resolve(undefined))),
      ]);
      if (reported instanceof DirectRoleRunError && reported.code !== "invalid-role-report") throw reported;
      throw error;
    }
  } catch (error) {
    if (error instanceof DirectRoleRunError) {
      if (error !== confirmedFailure || signal?.aborted) error.facts.delegationUnsafe = true;
      throw error;
    }
    if (error instanceof VerifierHostError) throw error;
    const failure = error instanceof Error ? error as Error & { code?: unknown; attempts?: unknown; replaySafe?: unknown; timeoutKind?: unknown } : undefined;
    const facts = roleFailureFacts({ delegationUnsafe: true, errorCode: failure?.code, attempts: failure?.attempts, replaySafe: failure?.replaySafe,
      timeoutKind: failure?.timeoutKind, outcome: signal?.aborted ? "aborted" : failure?.code ? "failed" : undefined });
    const options = signal?.aborted ? { cause: signal.reason } : undefined;
    throw new DirectRoleRunError(facts.errorCode ?? "role-runtime-error", turnId !== undefined,
      roleFailureSummary(facts, turnId !== undefined), facts, options);
  } finally {
    signal?.removeEventListener("abort", abort);
    if (handle) {
      try {
        // Capture the final turn while the live provider can still account for
        // its activity. Teardown must also succeed before exposing isolation.
        const checkChief = input.modelRecovery && roleId === "chief" && !worker && (confirmedFailure || completed);
        const settled = (review?.isolated || checkChief) && drained(handle, turnId);
        await handle.dispose();
        if (review?.isolated && settled) review.isolated();
        if (checkChief && (signal?.aborted || !settled && !drained(handle, turnId))) throw aborted();
      } catch {
        throw new DirectRoleRunError("role-turn-unsettled", !!turnId, mainT("main.directDelivery.roleTurnUnsettled"),
          { delegationUnsafe: true });
      }
    }
  }
}
