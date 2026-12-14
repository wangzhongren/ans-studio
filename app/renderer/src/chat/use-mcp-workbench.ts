import { useEffect, useState } from "react";
import { useChatStore } from "@/chat/chat-store";
import { createMcpWorkbenchView } from "@/chat/mcp-workbench-view";
import { getDesktopBridge, type McpWorkbenchView } from "@/lib/platform";
import { openDrawerTab } from "@/stores/drawer-store";

let workbench: ReturnType<typeof createMcpWorkbenchView> | undefined;
let initialRead = Promise.resolve();

export function initialWorkbenchReady() {
  return initialRead;
}

function sameView(previous: McpWorkbenchView, next: McpWorkbenchView): boolean {
  return previous.selection === next.selection && previous.projects.length === next.projects.length
    && previous.projects.every(({ projectId, name, status, runtime }, index) => {
      const project = next.projects[index];
      return project?.projectId === projectId && project.name === name && project.status === status && project.runtime === runtime;
    });
}

export async function returnToLocalWorkbench(): Promise<boolean> {
  if (!useChatStore.getState().mcpWorkbench) return true;
  return await workbench?.select(null) ?? false;
}

export function useMcpWorkbench() {
  const [view, setView] = useState<McpWorkbenchView>({ projects: [], selection: null });
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.mcpWorkbenchRead || !bridge.mcpWorkbenchSelect) return;
    const connection = createMcpWorkbenchView({
      read: bridge.mcpWorkbenchRead,
      select: bridge.mcpWorkbenchSelect,
      subscribe: bridge.onMcpWorkbenchChanged,
      ready: bridge.mcpWorkbenchReady,
      applySelection: (selection) => useChatStore.getState().selectMcpWorkbench(selection),
      show: (next) => setView((previous) => sameView(previous, next) ? previous : next),
      afterSelect: ({ selection }) => {
        if (selection?.snapshot?.delivery?.approval) openDrawerTab("tasks");
      },
    });
    workbench = connection;
    initialRead = connection.refresh();
    const timer = window.setInterval(() => void connection.refresh(), 1500);
    return () => {
      if (workbench === connection) workbench = undefined;
      connection.stop();
      window.clearInterval(timer);
    };
  }, []);
  return { view, select: (projectId: string | null) => workbench?.select(projectId) ?? Promise.resolve(false) };
}
