import { mainT } from "./i18n.ts";
import type { ProjectConfig } from "../../src/model/role.ts";
import type { OperatorChannelFn, PromptImage, PromptTurnStartedMetadata, RoleSession, RuntimeKind } from "../../src/model/runtime.ts";
import { openDirectDeliveryGovernanceSession, openDirectDeliveryWorkerSession, type DirectDeliveryWorkerScope, type DirectSyntaxCheck,
  type RuntimeAdapterFactoryOptions } from "../../src/pipeline/orchestration/run-role.ts";
import type { DesktopShellArming } from "./operator-channel.ts";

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
  worker?: DirectDeliveryWorkerScope;
  onSelfTest?: (observation: DirectSyntaxCheck) => void | Promise<void>;
  shellOperatorChannel?: OperatorChannelFn;
  shellArming?: DesktopShellArming;
}

export class DirectRoleRunError extends Error {
  readonly code: string;
  readonly started: boolean;

  constructor(code: string, started: boolean, message: string) {
    super(message);
    this.name = "DirectRoleRunError";
    this.code = code;
    this.started = started;
  }
}

/** One role turn with an in-memory conversation and a delivery receipt owned by the caller. */
export async function runDirectRole(input: DirectRoleInput): Promise<string> {
  const { project, runtime, roleId, prompt, images, runtimeOptions, onStart, worker, onSelfTest, shellOperatorChannel, shellArming, signal } = input;
  if (!worker && !roleIds.some(id => id === roleId)) throw new DirectRoleRunError("role-not-available", false, mainT("main.directDelivery.roleUnavailable"));

  let turnId: string | undefined;
  let handle: RoleSession | undefined;
  const abort = () => { void Promise.resolve(handle?.abort?.()).catch(() => undefined); };
  try {
    if (signal?.aborted) throw new DirectRoleRunError("role-turn-aborted", false, mainT("main.directDelivery.roleTurnAborted"));
    handle = worker ? await openDirectDeliveryWorkerSession({ roleId, project, runtime, scope: worker, onSelfTest, shellOperatorChannel, shellArming }, runtimeOptions)
      : await openDirectDeliveryGovernanceSession({ project, runtime, roleId }, runtimeOptions);
    if (signal?.aborted) throw new DirectRoleRunError("role-turn-aborted", false, mainT("main.directDelivery.roleTurnAborted"));
    signal?.addEventListener("abort", abort, { once: true });
    const events = handle.events();
    const report = (async () => {
      let text = "";
      for await (const event of events) {
        if (!turnId || event.turnId !== turnId || event.roleId !== roleId || event.runtime !== runtime) continue;
        const detail = event.detail as { source?: unknown; outcome?: unknown; errorCode?: unknown } | undefined;
        if (event.kind === "message" && detail?.source === undefined && event.summary.trim()) text = event.summary;
        if (event.kind !== "settled") continue;
        if (detail?.outcome !== "completed") {
          const code = typeof detail?.errorCode === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(detail.errorCode) ? detail.errorCode : "role-turn-failed";
          throw new DirectRoleRunError(code, true, event.summary);
        }
        if (text.trim() && Buffer.byteLength(text, "utf8") <= maxReportBytes) return text.trim();
        throw new DirectRoleRunError("invalid-role-report", true, mainT("main.directDelivery.roleReportInvalid"));
      }
      throw new DirectRoleRunError("role-turn-unsettled", turnId !== undefined, mainT("main.directDelivery.roleTurnUnsettled"));
    })();
    const sent = handle.prompt(prompt, {
      ...(images?.length ? { images: [...images] } : {}),
      onTurnStarted: metadata => { turnId = metadata.turnId; onStart?.(metadata); },
    });
    const [text] = await Promise.all([report, sent]);
    return text;
  } catch (error) {
    if (error instanceof DirectRoleRunError) throw error;
    throw new DirectRoleRunError("role-runtime-error", turnId !== undefined,
      turnId ? mainT("main.directDelivery.roleModelInterrupted") : mainT("main.directDelivery.roleModelUnavailable"));
  } finally {
    signal?.removeEventListener("abort", abort);
    await handle?.dispose();
  }
}
