import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CircleAlert } from "lucide-react";
import { useChatStore } from "@/chat/chat-store";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import {
  getDesktopBridge,
  type ExternalAiAccessAction,
  type ExternalAiLaunchAccessState,
} from "@/lib/platform";
import { useUiStore, type RuntimeId } from "@/stores/ui-store";

export function ExternalAiLaunchSection({ projectRoot, projectViewRevision, runtime }: {
  projectRoot: string | null;
  projectViewRevision: number;
  runtime: RuntimeId;
}) {
  const t = useT();
  const [access, setAccess] = useState<ExternalAiLaunchAccessState | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<"copied" | "failed" | "noProject" | null>(null);
  const activeRequest = useRef<symbol | null>(null);

  const request = useCallback(async (action: ExternalAiAccessAction) => {
    const inCurrentView = () => {
      const chat = useChatStore.getState();
      return chat.projectRoot === projectRoot && chat.projectViewRevision === projectViewRevision &&
        useUiStore.getState().runtime === runtime;
    };
    const bridge = getDesktopBridge();
    if (!bridge?.externalAiLaunchAccess || !inCurrentView() || activeRequest.current !== null) return;
    if (!projectRoot && action !== "status") return;

    const requestId = Symbol();
    activeRequest.current = requestId;
    const isCurrent = () => activeRequest.current === requestId && inCurrentView();
    setPending(true);
    setFeedback(null);
    try {
      const reply = await bridge.externalAiLaunchAccess({
        action,
        ...(projectRoot ? { projectRoot } : {}),
        ...(action === "enable" || action === "copy" ? { runtime } : {}),
      });
      if (!isCurrent()) return;
      if (reply.ok) {
        const { available, enabled } = reply.value;
        setAccess({ available, enabled });
        if (action === "enable" || action === "copy") setFeedback("copied");
      } else {
        setAccess(null);
        setFeedback(reply.code === "project-unselected" ? "noProject" : "failed");
      }
    } catch {
      if (isCurrent()) {
        setAccess(null);
        setFeedback("failed");
      }
    } finally {
      if (activeRequest.current === requestId) {
        activeRequest.current = null;
        if (inCurrentView()) setPending(false);
      }
    }
  }, [projectRoot, projectViewRevision, runtime]);

  useLayoutEffect(() => {
    void request("status");
    return () => { activeRequest.current = null; };
  }, [request]);

  const enabled = access?.enabled === true;
  const canConfigure = projectRoot !== null && !pending && access?.available === true;
  let status = "";
  if (pending) status = t("ui.settings.statusChecking");
  else if (!projectRoot || feedback === "noProject") status = t("ui.settings.externalAi.noProject");
  else if (enabled) status = t("ui.settings.externalAiLaunch.enabled");
  else if (access?.available) status = t("ui.settings.externalAiLaunch.disabled");
  else if (access) status = t("ui.settings.statusUnknown");

  return (
    <section
      id="external-ai-launch-access"
      className="pi-panel-note pi-external-ai"
      aria-labelledby="external-ai-launch-title"
      aria-describedby="external-ai-launch-description"
    >
      <div className="pi-field">
        <h3 className="pi-field-label" id="external-ai-launch-title">{t("ui.settings.externalAiLaunch.title")}</h3>
        <p className="runtime-field-help" id="external-ai-launch-description">{t("ui.settings.externalAiLaunch.description")}</p>
        <div id="external-ai-launch-status" role="status">
          {status}
          {feedback === "copied" ? <div>{t("ui.settings.externalAiLaunch.copied")}</div> : null}
        </div>
        <div className="pi-input-wrap pi-external-ai-actions">
          <Button
            id={enabled ? "external-ai-launch-copy" : "external-ai-launch-enable"}
            variant={enabled ? "outline" : "default"}
            className="h-auto min-h-7 max-w-full whitespace-normal"
            size="sm"
            type="button"
            aria-describedby={enabled ? "external-ai-launch-status" : undefined}
            disabled={!canConfigure}
            onClick={() => void request(enabled ? "copy" : "enable")}
          >
            {t(enabled ? "ui.settings.externalAiLaunch.copy" : "ui.settings.externalAiLaunch.enable")}
          </Button>
          {enabled ? (
            <Button id="external-ai-launch-revoke" variant="destructive" size="sm" type="button"
              disabled={!projectRoot || pending} onClick={() => void request("disable")}>
              {t("ui.settings.externalAiLaunch.revoke")}
            </Button>
          ) : null}
        </div>
        {feedback === "failed" ? (
          <div className="pi-alert is-err" role="alert">
            <CircleAlert size={14} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("ui.settings.externalAiLaunch.failed")}</span>
            <Button variant="ghost" size="sm" type="button" onClick={() => void request("status")}>
              {t("shared.common.retryRead")}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
