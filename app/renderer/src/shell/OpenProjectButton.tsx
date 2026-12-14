import { FolderOpen } from "lucide-react";
import { useChatStore } from "@/chat/chat-store";
import { returnToLocalWorkbench } from "@/chat/use-mcp-workbench";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/i18n";
import { getDesktopBridge } from "@/lib/platform";
import { useUiStore } from "@/stores/ui-store";

export function OpenProjectButton({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const projectRoot = useChatStore((state) => state.projectRoot);
  const bridge = getDesktopBridge();
  const canOpenCurrent = typeof bridge?.pickProject === "function";
  const canOpenNew = typeof bridge?.pickProjectInNewWindow === "function";
  const available = canOpenCurrent || canOpenNew;
  const label = t(projectRoot ? "ui.sidebar.switchProject" : "ui.sidebar.importProject");

  const openProject = async (inNewWindow: boolean) => {
    try {
      const desktop = getDesktopBridge();
      if (inNewWindow) {
        await desktop?.pickProjectInNewWindow?.(useUiStore.getState().runtime);
        return;
      }
      const root = await desktop?.pickProject?.();
      if (typeof root === "string" && root !== "") {
        if (!await returnToLocalWorkbench()) throw new Error("Could not restore the local project view");
        await useChatStore.getState().loadProject(root);
      }
    } catch {
      useChatStore.getState().setHint(t("ui.sidebar.selectProjectFailed"));
    }
  };

  const triggerProps = {
    id: "btn-import",
    type: "button" as const,
    disabled: !available,
    "aria-label": label,
    title: available ? label : t("ui.sidebar.pickUnavailable"),
    onClick: canOpenNew ? undefined : () => { void openProject(false); },
  };
  const trigger = compact ? (
    <button {...triggerProps} className="workspace-rail-button">
      <FolderOpen size={21} strokeWidth={1.65} aria-hidden="true" />
    </button>
  ) : (
    <Button {...triggerProps} variant="ghost" className="w-full justify-start font-normal">
      {label}
    </Button>
  );
  if (!canOpenNew) return trigger;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger id={triggerProps.id} render={trigger} />
      <DropdownMenuContent
        id="open-project-menu"
        aria-label={label}
        className="w-max"
        side={compact ? "right" : "top"}
        sideOffset={8}
      >
        <DropdownMenuItem id="open-project-current-window" disabled={!canOpenCurrent}
          onClick={() => void openProject(false)}>
          {t("ui.sidebar.openProjectInCurrentWindow")}
        </DropdownMenuItem>
        <DropdownMenuItem id="open-project-new-window" onClick={() => void openProject(true)}>
          {t("ui.sidebar.openProjectInNewWindow")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
