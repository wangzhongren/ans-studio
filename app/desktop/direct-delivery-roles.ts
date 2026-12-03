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
  if (!worker && !roleIds.some(id => id === roleId)) throw new DirectRoleRunError("role-not-available", false, "当前交付角色不可用。");

  let turnId: string | undefined;
  let handle: RoleSession | undefined;
  const abort = () => { void Promise.resolve(handle?.abort?.()).catch(() => undefined); };
  try {
    if (signal?.aborted) throw new DirectRoleRunError("role-turn-aborted", false, "本轮工单已取消。");
    handle = worker ? await openDirectDeliveryWorkerSession({ roleId, project, runtime, scope: worker, onSelfTest, shellOperatorChannel, shellArming }, runtimeOptions)
      : await openDirectDeliveryGovernanceSession({ project, runtime, roleId }, runtimeOptions);
    if (signal?.aborted) throw new DirectRoleRunError("role-turn-aborted", false, "本轮工单已取消。");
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
        throw new DirectRoleRunError("invalid-role-report", true, "本轮未收到可用回交正文，或正文超过长度上限。");
      }
      throw new DirectRoleRunError("role-turn-unsettled", turnId !== undefined, "会话结束前未收到本轮结算。");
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
      turnId ? "本轮模型请求异常，尚未收到可核对回执。" : "无法启动所选模型，请检查运行时设置。");
  } finally {
    signal?.removeEventListener("abort", abort);
    await handle?.dispose();
  }
}
