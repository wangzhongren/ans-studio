import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { mcpWorkbenchScope, useChatStore } from "@/chat/chat-store";
import { getDesktopBridge, type DirectDeliveryView } from "@/lib/platform";
import { useUiStore, type RuntimeId } from "@/stores/ui-store";

type Scope = { projectRoot: string; runtime: RuntimeId; projectViewRevision: number };
type History = {
  scope: Scope;
  deliveries: readonly DirectDeliveryView[];
  nextCursor?: number;
  paged?: true;
  busy?: true;
  failed?: { beforeId?: number };
};

function uniqueDeliveries(deliveries: readonly DirectDeliveryView[]) {
  const unique = new Map<string, DirectDeliveryView>();
  for (const delivery of deliveries) {
    if (!unique.has(delivery.id)) unique.set(delivery.id, delivery);
  }
  return [...unique.values()];
}

export function useDirectDeliveryHistory(projectRoot: string | null, runtime: RuntimeId, current?: DirectDeliveryView) {
  const projectViewRevision = useChatStore((state) => state.projectViewRevision);
  const scope = useMemo(() => projectRoot ? { projectRoot, runtime, projectViewRevision } : null,
    [projectRoot, runtime, projectViewRevision]);
  const activeScope = useRef(scope);
  const request = useRef<{ scope: Scope; beforeId?: number } | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<History>();
  const history = snapshot?.scope === scope ? snapshot : undefined;
  const currentId = current?.id;

  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => { activeScope.current = null; };
  }, [scope]);

  // Keep a completed current round visible during a rollover, even if the head page is still loading.
  useEffect(() => {
    if (!scope || !current || (!current.receipt && !current.canStart)) return;
    setSnapshot((previous) => {
      const prior = previous?.scope === scope ? previous : undefined;
      if (prior?.deliveries[0]?.id === current.id) return prior;
      return { ...prior, scope, deliveries: uniqueDeliveries([current, ...(prior?.deliveries ?? [])]) };
    });
  }, [scope, current]);

  const readPage = useCallback(async (beforeId?: number, beforePageCommit?: () => void) => {
    const read = getDesktopBridge()?.directDeliveryHistory;
    if (!scope || !read || activeScope.current !== scope || useChatStore.getState().projectViewRevision !== scope.projectViewRevision) return;
    if (beforeId !== undefined && request.current?.scope === scope) return;
    const operation = { scope, beforeId };
    request.current = operation;
    const stillCurrent = () => activeScope.current === scope && request.current === operation
      && useChatStore.getState().projectViewRevision === scope.projectViewRevision
      && useUiStore.getState().runtime === scope.runtime;
    setSnapshot((previous) => ({
      ...(previous?.scope === scope ? previous : { scope, deliveries: [] }), busy: true, failed: undefined,
    }));
    try {
      const result = await read({ projectRoot: scope.projectRoot, runtime: scope.runtime,
        ...mcpWorkbenchScope(scope.projectRoot),
        ...(beforeId !== undefined ? { beforeId } : {}) });
      if (!stillCurrent()) return;
      if (!result.ok) throw new Error(result.message);
      const deliveries = result.value.deliveries.filter((record) => record.runtime === scope.runtime);
      const cursor = result.value.nextCursor;
      const nextCursor = typeof cursor === "number" && Number.isSafeInteger(cursor) && cursor > 0
        && (beforeId === undefined || cursor < beforeId) ? cursor : undefined;
      if (beforeId !== undefined) beforePageCommit?.();
      setSnapshot((previous) => {
        const prior = previous?.scope === scope ? previous : undefined;
        const previousDeliveries = prior?.deliveries ?? [];
        return { scope, deliveries: uniqueDeliveries(beforeId === undefined
          ? [...deliveries, ...previousDeliveries] : [...previousDeliveries, ...deliveries]),
          nextCursor: beforeId === undefined && prior?.paged ? prior.nextCursor : nextCursor,
          paged: beforeId !== undefined ? true : prior?.paged };
      });
    } catch {
      if (!stillCurrent()) return;
      setSnapshot((previous) => ({
        ...(previous?.scope === scope ? previous : { scope, deliveries: [] }), busy: undefined, failed: { beforeId },
      }));
    } finally {
      if (request.current === operation) request.current = undefined;
    }
  }, [scope]);

  useEffect(() => { void readPage(); }, [readPage, currentId]);

  return { history, readPage };
}
