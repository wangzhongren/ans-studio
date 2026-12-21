import { useEffect } from "react";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { useLocaleStore, useT } from "@/i18n";
import { SettingsPanel } from "./SettingsPanel";
import "./settings-window.css";

/** Native window chrome. No workbench effects, project recovery or test driver. */
export function SettingsWindow() {
  const t = useT();
  useEffect(() => {
    void useLocaleStore.getState().init();
  }, []);
  useEffect(() => {
    document.title = t("ui.sidebar.settings") + " · ANS Studio";
  }, [t]);
  return (
    <CSPProvider disableStyleElements>
      <main className="settings-window" aria-label={t("ui.sidebar.settings")}>
        <SettingsPanel hidden={false} standalone />
      </main>
    </CSPProvider>
  );
}
