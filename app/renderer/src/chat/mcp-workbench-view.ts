import type { McpWorkbenchSelection, McpWorkbenchToken, McpWorkbenchView } from "../lib/platform.ts";

export function sameMcpWorkbenchToken(left: unknown, right: McpWorkbenchToken | null): boolean {
  if (left == null || right === null) return left == null && right === null;
  if (typeof left !== "object") return false;
  const token = left as Partial<McpWorkbenchToken>;
  return token.projectId === right.projectId && token.viewGeneration === right.viewGeneration;
}

interface WorkbenchPort {
  read: () => Promise<McpWorkbenchView>;
  select: (projectId: string | null) => Promise<McpWorkbenchView>;
  subscribe?: (receive: (view: McpWorkbenchView) => void) => () => void;
  ready?: (selection: McpWorkbenchToken | null) => Promise<boolean>;
  applySelection: (selection: McpWorkbenchSelection | null) => boolean;
  show: (view: McpWorkbenchView) => void;
  afterSelect?: (view: McpWorkbenchView) => void;
}

/** A native event or a newer click always takes precedence over an earlier read. */
export function createMcpWorkbenchView(port: WorkbenchPort) {
  let current: McpWorkbenchSelection | null = null;
  let highestGeneration = -1;
  let revision = 0;
  let reading = false;
  let stopped = false;
  let pending: { projectId: string | null } | undefined;

  const receive = (view: McpWorkbenchView) => {
    if (stopped || !view || !Array.isArray(view.projects)) return false;
    const { selection } = view;
    if (pending && pending.projectId !== (selection?.projectId ?? null)) return false;
    if (selection && (!selection.projectId || !Number.isSafeInteger(selection.viewGeneration)
      || selection.viewGeneration < highestGeneration
      || (selection.viewGeneration === highestGeneration && !sameMcpWorkbenchToken(selection, current)))) return false;
    if (!sameMcpWorkbenchToken(selection, current)) {
      if (!port.applySelection(selection)) {
        port.show({ projects: view.projects, selection: current });
        return false;
      }
      current = selection;
      if (selection) {
        const { projectId, viewGeneration } = selection;
        highestGeneration = viewGeneration;
        void port.ready?.({ projectId, viewGeneration }).catch(() => {});
      } else void port.ready?.(null).catch(() => {});
    }
    port.show({ projects: view.projects, selection: current });
    return true;
  };

  const unsubscribe = port.subscribe?.((view) => {
    revision++;
    receive(view);
  });

  return {
    async refresh() {
      if (stopped || reading) return;
      reading = true;
      const started = revision;
      try {
        const view = await port.read();
        if (revision === started && !pending) receive(view);
      } catch { /* Keep the current project when a status read fails. */ }
      finally { reading = false; }
    },
    async select(projectId: string | null) {
      if (stopped) return false;
      const operation = { projectId };
      pending = operation;
      revision++;
      try {
        const view = await port.select(projectId);
        if (pending !== operation || !receive(view)) return false;
        port.afterSelect?.(view);
        return true;
      } catch {
        return false;
      } finally {
        if (pending === operation) pending = undefined;
      }
    },
    stop() {
      stopped = true;
      unsubscribe?.();
    },
  };
}
