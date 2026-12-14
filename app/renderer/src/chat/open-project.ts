import { useChatStore } from "@/chat/chat-store";
import { returnToLocalWorkbench } from "@/chat/use-mcp-workbench";
import { translate, useLocaleStore } from "@/i18n";
import { getDesktopBridge } from "@/lib/platform";
import { useUiStore } from "@/stores/ui-store";

let picking = false;

/** The tray and the folder button use the same native picker and project transition. */
export async function openProject(inNewWindow: boolean) {
  if (picking) return;
  const desktop = getDesktopBridge();
  const { projectViewRevision } = useChatStore.getState();
  picking = true;
  try {
    if (inNewWindow) {
      await desktop?.pickProjectInNewWindow?.(useUiStore.getState().runtime);
      return;
    }
    const root = await desktop?.pickProject?.();
    if (!root || typeof root !== "string" || useChatStore.getState().projectViewRevision !== projectViewRevision) return;
    if (!await returnToLocalWorkbench()) throw new Error("Could not restore the local project view");
    if (!useChatStore.getState().mcpWorkbench) await useChatStore.getState().loadProject(root);
  } catch {
    const chat = useChatStore.getState();
    if (chat.projectViewRevision === projectViewRevision) {
      chat.setHint(translate(useLocaleStore.getState().locale, "ui.sidebar.selectProjectFailed"));
    }
  } finally {
    picking = false;
  }
}
