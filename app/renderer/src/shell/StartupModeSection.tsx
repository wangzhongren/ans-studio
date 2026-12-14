import { useEffect, useRef, useState } from "react";
import { useLocaleState, useT } from "@/i18n";
import messages from "@/i18n/startup-mode.json";
import { getDesktopBridge, type StartupMode } from "@/lib/platform";

const modes: readonly StartupMode[] = ["ask", "standalone", "background"];

export function StartupModeSection({ active }: { active: boolean }) {
  const copy = messages[useLocaleState((state) => state.locale)];
  const t = useT();
  const [mode, setMode] = useState<StartupMode>("ask");
  const [status, setStatus] = useState<"reading" | "saving" | "hint" | "saved" | "saveFailed" | "readFailed">("reading");
  const [refresh, setRefresh] = useState(0);
  const saving = useRef(false);

  useEffect(() => {
    const read = getDesktopBridge()?.getStartupMode;
    if (!active || !read || saving.current) return;
    let current = true;
    setStatus("reading");
    void read().then((value) => {
      if (!current) return;
      setMode(modes.includes(value) ? value : "ask");
      setStatus("hint");
    }).catch(() => {
      if (!current) return;
      setMode("ask");
      setStatus("readFailed");
    });
    return () => { current = false; };
  }, [active, refresh]);

  const save = async (value: string) => {
    const next = modes.find((item) => item === value);
    if (!next || next === mode || saving.current || status === "reading" || status === "readFailed") return;
    saving.current = true;
    setStatus("saving");
    try {
      if (await getDesktopBridge()?.setStartupMode?.(next) === true) {
        setMode(next);
        setStatus("saved");
      } else setStatus("saveFailed");
    } catch {
      setStatus("saveFailed");
    } finally {
      saving.current = false;
    }
  };
  const failed = status === "saveFailed" || status === "readFailed";
  const busy = status === "reading" || status === "saving";
  return (
    <section id="startup-mode-section" className="pi-panel-note" aria-labelledby="startup-mode-title">
      <div className="pi-field">
        <label className="pi-field-label" id="startup-mode-title" htmlFor="startup-mode-select">{copy.title}</label>
        <select id="startup-mode-select" className="pi-input pi-select" aria-describedby="startup-mode-status"
          value={mode} disabled={busy || status === "readFailed"} onChange={(event) => void save(event.target.value)}>
          {modes.map((id) => <option key={id} value={id}>{copy[id]}</option>)}
        </select>
        <div id="startup-mode-status" className={failed ? "pi-alert is-err" : "runtime-field-help"}
          role={failed ? "alert" : "status"}>
          {busy ? t(status === "saving" ? "ui.runtimeConfig.saving" : "ui.settings.statusChecking") : copy[status]}
          {status === "readFailed" ? <button type="button" onClick={() => setRefresh((value) => value + 1)}>
            {t("shared.common.retryRead")}
          </button> : null}
        </div>
      </div>
    </section>
  );
}
