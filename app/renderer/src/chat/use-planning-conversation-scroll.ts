import { useLayoutEffect, useRef, type RefObject } from "react";
import type { DirectDeliveryView } from "@/lib/platform";

function maxScrollTop(chat: HTMLElement) {
  return chat.scrollHeight - chat.clientHeight;
}

export function usePlanningConversationScroll(
  chatRef: RefObject<HTMLDivElement | null>, enabled: boolean, scope: string, history: readonly DirectDeliveryView[] | undefined,
) {
  const following = useRef(true);
  const historyAnchor = useRef<{ turn: HTMLElement; top: number; scrollTop: number } | null>(null);

  useLayoutEffect(() => {
    const chat = chatRef.current;
    if (!enabled || !chat) return;
    following.current = true;
    let lastScrollTop = chat.scrollTop;
    let lastLayoutBottom = maxScrollTop(chat);

    const onScroll = () => {
      const top = chat.scrollTop;
      if (top === lastScrollTop) return;
      const bottom = maxScrollTop(chat);
      const clamped = lastScrollTop > bottom;
      // A scroll delivered just after a resize still belongs to the viewport the user scrolled.
      following.current = Math.min(bottom, lastLayoutBottom) - top <= 2 && (top > lastScrollTop || clamped);
      lastScrollTop = top;
    };
    const followLatest = () => {
      onScroll();
      lastLayoutBottom = maxScrollTop(chat);
      if (!following.current) return;
      chat.scrollTop = chat.scrollHeight;
      lastScrollTop = chat.scrollTop;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey) return;
      if (event.deltaY < 0 && chat.scrollTop > 0) following.current = false;
      if (event.deltaY > 0 && maxScrollTop(chat) - chat.scrollTop <= 2) following.current = true;
    };

    // The delivered messages and their disclosure cards are siblings of the virtual pane.
    // Observe the viewport and its content so resizing the input or expanding a card can both move the bottom.
    const resize = new ResizeObserver(followLatest);
    resize.observe(chat);
    const observed = new Set<Element>();
    const observeContent = () => {
      for (const node of observed) {
        if (node.parentElement === chat) continue;
        resize.unobserve(node);
        observed.delete(node);
      }
      for (const node of chat.children) {
        if (observed.has(node)) continue;
        resize.observe(node);
        observed.add(node);
      }
      followLatest();
    };
    const content = new MutationObserver(observeContent);
    content.observe(chat, { childList: true });
    chat.addEventListener("scroll", onScroll, { passive: true });
    chat.addEventListener("wheel", onWheel, { passive: true, capture: true });
    observeContent();
    return () => {
      content.disconnect();
      resize.disconnect();
      chat.removeEventListener("scroll", onScroll);
      chat.removeEventListener("wheel", onWheel, true);
      historyAnchor.current = null;
    };
  }, [chatRef, enabled, scope]);

  useLayoutEffect(() => {
    const anchor = historyAnchor.current;
    historyAnchor.current = null;
    const chat = chatRef.current;
    if (!anchor || !chat?.contains(anchor.turn)) return;
    const layoutShift = anchor.turn.getBoundingClientRect().top - anchor.top + chat.scrollTop - anchor.scrollTop;
    chat.scrollTop += layoutShift;
  }, [chatRef, history]);

  return () => {
    const chat = chatRef.current;
    if (!enabled || !chat || following.current) return;
    const viewportTop = chat.getBoundingClientRect().top;
    const turn = Array.from(chat.querySelectorAll<HTMLElement>("[data-delivery-turn]"))
      .find((element) => element.getBoundingClientRect().bottom > viewportTop);
    if (turn) historyAnchor.current = { turn, top: turn.getBoundingClientRect().top, scrollTop: chat.scrollTop };
  };
}
