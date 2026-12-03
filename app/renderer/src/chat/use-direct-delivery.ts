import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useChatStore } from "@/chat/chat-store";
import { getDesktopBridge, type DirectDeliveryView } from "@/lib/platform";
import { useUiStore } from "@/stores/ui-store";

type Scope = { projectRoot: string | null; receipts: number };
type Snapshot = { scope: Scope; delivery: DirectDeliveryView | null; stale: boolean; enteringReceiptId?: string };
const receiptEntranceWindowMs = 250;

export function useDirectDelivery(projectRoot: string | null) {
  const scope = useMemo<Scope>(() => ({ projectRoot, receipts: 0 }), [projectRoot]);
  const activeScope = useRef(scope);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const runtime = useUiStore((state) => state.runtime);
  const selectedRoleId = useUiStore((state) => state.selectedRoleId);
  const current = snapshot?.scope === scope ? snapshot : undefined;
  const enteringReceiptId = current?.enteringReceiptId;

  useLayoutEffect(() => {
    activeScope.current = scope;
  }, [scope]);

  useEffect(() => {
    const { projectRoot } = scope;
    const read = getDesktopBridge()?.directDeliveryRead;
    if (!projectRoot || !read) return;
    let stopped = false;
    let timer: number | undefined;
    const markStale = () => setSnapshot((previous) => {
      if (previous?.scope !== scope) return { scope, delivery: null, stale: true };
      return previous.stale ? previous : { ...previous, stale: true };
    });
    const refresh = async () => {
      const receipts = scope.receipts;
      const isCurrent = () => !stopped && activeScope.current === scope && scope.receipts === receipts;
      try {
        const result = await read({ projectRoot });
        if (!isCurrent()) return;
        if (result.ok) setSnapshot((previous) => ({ scope, delivery: result.value, stale: false,
          enteringReceiptId: previous?.scope === scope && previous.enteringReceiptId === result.value?.id
            ? previous.enteringReceiptId : undefined }));
        else markStale();
      } catch {
        if (isCurrent()) markStale();
      } finally {
        if (!stopped) timer = window.setTimeout(() => void refresh(), 1000);
      }
    };
    void refresh();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [scope]);

  useEffect(() => {
    if (!enteringReceiptId) return;
    const clearEntrance = () => setSnapshot((previous) => previous?.scope === scope && previous.enteringReceiptId === enteringReceiptId
      ? { ...previous, enteringReceiptId: undefined } : previous);
    if (selectedRoleId !== "chief") {
      clearEntrance();
      return;
    }
    const timer = window.setTimeout(clearEntrance, receiptEntranceWindowMs);
    return () => window.clearTimeout(timer);
  }, [enteringReceiptId, scope, selectedRoleId]);

  const delivery = current?.delivery;

  useEffect(() => {
    const chat = useChatStore.getState();
    if (chat.projectRoot !== projectRoot || delivery?.runtime !== runtime) return;
    for (const input of delivery.inputs ?? []) chat.appendLocalUser("chief", input.text, input.id);
  }, [delivery, projectRoot, runtime]);

  function recordReceipt(value: DirectDeliveryView, requestId: string, text: string) {
    if (activeScope.current !== scope || useChatStore.getState().projectRoot !== scope.projectRoot) return;
    scope.receipts += 1;
    const ui = useUiStore.getState();
    const firstInput = value.inputs?.[0]?.id === requestId && !value.receipt && !value.canStart;
    const visible = ui.selectedRoleId === "chief" && ui.runtime === value.runtime;
    const animate = firstInput && visible && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setSnapshot((previous) => {
      const sameDelivery = previous?.scope === scope && previous.delivery?.id === value.id;
      // A read may already have observed this input and a later stage while the send was returning.
      if (sameDelivery && !previous.stale && (
        previous.delivery?.inputs?.some((input) => input.id === requestId)
        || previous.delivery?.changeMessages?.some((message) => message.kind === "input" && (message.id === requestId || message.inputId === requestId))
      )) return previous;
      return { scope, delivery: { ...value, inputs: value.inputs ?? [{ id: requestId, text }] }, stale: false,
        enteringReceiptId: sameDelivery ? previous.enteringReceiptId : animate ? value.id : undefined };
    });
  }

  return { delivery, stale: current?.stale === true, enteringReceiptId, recordReceipt };
}
