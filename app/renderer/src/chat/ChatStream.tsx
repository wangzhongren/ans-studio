/**
 * 中栏聊天流容器（Phase 3A / 4B）：空态/加载/队列/tool-current + 选中角色的虚拟 pane。
 *
 * `#chat` 是唯一滚动容器；`data-state` 由真实 role-state 快照派生
 * （run/idle/err），不按事件流自行猜测忙闲。
 *
 * 4B：治理记录空态（pin-mismatch / 无记录 / 不可用 / 治理角色说明）、
 * E 批：客户决定/审批移入独立对话框/待办面板；聊天流只保留沟通与系统通知。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, FolderOpen, MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getRowModel, useChatStore } from "@/chat/chat-store";
import { BusySpinner } from "@/chat/BusySpinner";
import { deliveryOutcomeReplies } from "@/chat/DeliveryOutcomeMessages";
import { DirectRoleWorkspace } from "@/chat/DirectRoleWorkspace";
import { PlanningDeliveryStatus } from "@/chat/PlanningDeliveryActivity";
import { PlanningDeliveryTurn } from "@/chat/PlanningDeliveryTurn";
import { useDirectDeliveryHistory } from "@/chat/use-direct-delivery-history";
import { usePlanningConversationScroll } from "@/chat/use-planning-conversation-scroll";
import { isSeparateConversationRow, VirtualPane } from "@/chat/VirtualPane";
import { ViewImageLightbox } from "@/chat/ViewImageLightbox";
import { useViewImageLightbox } from "@/chat/view-image-lightbox";
import { roleDisplayName } from "@/chat/role-view";
import {
  queueItemViews,
  withdrawExceptionOutcome,
  withdrawOutcome,
  type QueueItemView,
} from "@/chat/confirm-logic";
import { getDesktopBridge, type DirectDeliveryView } from "@/lib/platform";
import { useUiStore } from "@/stores/ui-store";
import { openDrawerTab } from "@/stores/drawer-store";
import { translate, useLocaleState, useT } from "@/i18n";
import "@/chat/workbench-conversation.css";

/** 稳定缺省引用：zustand selector 不得每次返回新数组（getSnapshot 缓存要求）。 */
const EMPTY_QUEUE: Array<Record<string, unknown>> = [];

function QueueRows({ roleId }: { roleId: string }) {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const queue = useChatStore(
    (s) => s.queueByRole[roleId] ?? EMPTY_QUEUE,
  );
  const running = useChatStore((s) => s.runningByRole[roleId] ?? null);
  const projectRoot = useChatStore((s) => s.projectRoot);
  const runtime = useUiStore((s) => s.runtime);
  const appendSystemRow = useChatStore((s) => s.appendSystemRow);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const views = queueItemViews(queue, running, locale);

  const withdraw = async (view: QueueItemView) => {
    if (!view.canWithdraw || pending[view.id]) return;
    const bridge = getDesktopBridge();
    setPending((current) => ({ ...current, [view.id]: true }));
    setFeedback((current) => {
      const next = { ...current };
      delete next[view.id];
      return next;
    });
    let outcome;
    try {
      if (!bridge?.withdrawQueued) {
        outcome = {
          ok: false,
          text: t("ui.chatStream.withdrawUnavailable"),
        };
      } else {
        outcome = withdrawOutcome(
          await bridge.withdrawQueued({ projectRoot, roleId, runtime }, view.id),
          locale,
        );
      }
    } catch (error) {
      outcome = withdrawExceptionOutcome(error, locale);
    }
    setPending((current) => {
      const next = { ...current };
      delete next[view.id];
      return next;
    });
    setFeedback((current) => ({ ...current, [view.id]: outcome.text }));
    // 就地回执已足够；撤回成功后的位次前移由主进程 role-state 快照自然刷新。
    if (!outcome.ok) {
      appendSystemRow(roleId, "sys-call", outcome.text);
    }
  };

  return (
    <>
      {views.map((view) => (
        <div
          className={"queue-row" + (view.running ? " is-running" : "")}
          key={view.id || view.position}
          data-queue-id={view.id || undefined}
        >
          <span className="q-pos">
            {view.running
              ? translate(locale, "ui.confirm.queueRunning")
              : translate(locale, "ui.chatStream.queuePosition", {
                  position: view.position,
                })}
          </span>
          <span className="q-text" title={view.text}>
            {view.text}
          </span>
          <span className="queue-src">{view.sourceLabel}</span>
          {view.canWithdraw ? (
            <button
              className="queue-withdraw"
              type="button"
              data-id={view.id}
              disabled={pending[view.id] === true}
              title={t("ui.queue.withdrawTitle")}
              onClick={() => void withdraw(view)}
            >
              {pending[view.id]
                ? t("ui.queue.withdrawing")
                : t("ui.queue.withdraw")}
            </button>
          ) : null}
          {feedback[view.id] ? (
            <div className="queue-feedback" role="status">
              {feedback[view.id]}
            </div>
          ) : null}
        </div>
      ))}
    </>
  );
}

export function ChatStream({ delivery, deliveryStale, enteringReceiptId }: {
  delivery?: DirectDeliveryView | null;
  deliveryStale?: boolean;
  enteringReceiptId?: string;
}) {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const projectRoot = useChatStore((s) => s.projectRoot);
  const projectViewRevision = useChatStore((s) => s.projectViewRevision);
  const hasRoles = useChatStore((s) => s.hasRoles);
  const roles = useChatStore((s) => s.roles);
  const selectedRoleId = useUiStore((s) => s.selectedRoleId);
  const runtime = useUiStore((s) => s.runtime);
  const sessionOpenRoleId = useChatStore((s) => s.sessionOpenRoleId);
  const roleBusy = useChatStore((s) => s.roleBusy);
  const roleMeta = useChatStore((s) => s.roleMeta);
  const paneMeta = useChatStore((s) => s.paneMeta);
  const paneVersions = useChatStore((s) => s.paneVersions);
  const scrollNonce = useChatStore((s) => s.scrollNonce);
  const queueCount = useChatStore((s) =>
    selectedRoleId ? (s.queueByRole[selectedRoleId] || []).length : 0,
  );
  const selectRole = useChatStore((s) => s.selectRole);
  const chatRef = useRef<HTMLDivElement>(null);

  // 切换角色/项目时关闭 view_image 放大层（缩略图/弹层卸载清理再兜底一次）。
  useEffect(() => {
    useViewImageLightbox.getState().close();
  }, [selectedRoleId, projectRoot]);

  const role = roles.find((item) => item.roleId === selectedRoleId) || null;
  const meta = selectedRoleId ? paneMeta[selectedRoleId] : undefined;
  const version = selectedRoleId ? paneVersions[selectedRoleId] || 0 : 0;
  const busy = selectedRoleId ? roleBusy[selectedRoleId] === true : false;
  const error = selectedRoleId ? roleMeta[selectedRoleId]?.error === true : false;
  const model = selectedRoleId ? getRowModel(selectedRoleId) : null;
  const sessionOpen = sessionOpenRoleId === selectedRoleId;
  const loading = meta?.loading === true;
  const directDelivery = typeof getDesktopBridge()?.directDeliveryStart === "function";
  const planning = selectedRoleId === "chief";
  const planningConversation = directDelivery && planning;
  const currentDelivery = planningConversation && delivery?.runtime === runtime ? delivery : undefined;
  const { history, readPage } = useDirectDeliveryHistory(planningConversation ? projectRoot : null, runtime, currentDelivery);
  const rememberReadingPosition = usePlanningConversationScroll(chatRef, planningConversation,
    `${projectViewRevision}:${runtime}`, history?.deliveries);

  const loadEarlierDeliveries = () => {
    const beforeId = history?.failed ? history.failed.beforeId : history?.nextCursor;
    void readPage(beforeId, rememberReadingPosition);
  };
  const deliveryTurns = useMemo(() => {
    const turns = (history?.deliveries ?? []).filter((record) => record.id !== currentDelivery?.id).reverse();
    if (currentDelivery) turns.push(currentDelivery);
    return turns;
  }, [history?.deliveries, currentDelivery]);
  const deliveryInputIds = useMemo(() => {
    const ids = new Set<string>();
    for (const turn of deliveryTurns) {
      for (const input of turn.inputs ?? []) ids.add(input.id);
      for (const message of turn.changeMessages ?? []) {
        if (message.kind === "input") {
          ids.add(message.id);
          if (message.inputId) ids.add(message.inputId);
        }
      }
    }
    return ids;
  }, [deliveryTurns]);
  const rowCount = planningConversation
    ? (model?.rows.filter((row) => isSeparateConversationRow(row, deliveryInputIds)).length ?? 0)
    : (model?.rows.length ?? 0);
  const outcomeReplies = deliveryOutcomeReplies(currentDelivery, deliveryStale === true);
  const hasDelivery = deliveryTurns.length > 0 || history?.busy;
  if (projectRoot && directDelivery && role?.builtIn && (selectedRoleId === "convener" || selectedRoleId === "verifier")) {
    return (
      <div id="chat" className="chat workbench-conversation" data-state={error ? "err" : "idle"} key={selectedRoleId}>
        <DirectRoleWorkspace role={selectedRoleId === "convener" ? "execution" : "verification"}
          delivery={delivery?.flowVersion === "two-roles" && delivery.runtime !== runtime ? null : delivery} stale={deliveryStale === true} />
      </div>
    );
  }
  let emptyTitle = "";
  let emptySub = "";
  let emptyAction: "message" | "tasks" | "session" | undefined;
  if (!projectRoot) {
    emptyTitle = t("ui.sidebar.noProject");
    emptySub = t(directDelivery ? "ui.chatStream.empty.directNoProject" : "ui.chatStream.empty.noProjectSub");
  } else if (rowCount === 0 && !loading && !hasDelivery && directDelivery && role?.builtIn) {
    emptyTitle = t(planning ? "ui.chatStream.empty.directPlanning" : "ui.taskCenter.title");
    emptySub = t(planning ? "ui.chatStream.empty.directPlanningSub" : "ui.chatStream.empty.directTasksSub");
    emptyAction = planning ? "message" : "tasks";
  } else if (rowCount === 0 && !loading && !directDelivery && hasRoles === false) {
    // S0 真实空项目（hasRoles=false 仍返回内置角色）：与主入口对话，让它把角色建出来。
    emptyTitle = t("ui.chatStream.empty.notBootstrappedTitle");
    emptySub =
      selectedRoleId && role
        ? t("ui.chatStream.empty.notBootstrappedSubWithRole", {
            roleName: roleDisplayName(role, locale),
          })
        : t("ui.chatStream.empty.notBootstrappedSubPrimary");
    if (selectedRoleId) emptyAction = "session";
  } else if (roles.length === 0) {
    emptyTitle = t("ui.chatStream.empty.noRolesTitle");
    emptySub = t("ui.chatStream.empty.noRolesSub");
  } else if (!selectedRoleId) {
    emptyTitle = t("ui.chatStream.empty.selectRoleTitle");
    emptySub = t("ui.chatStream.empty.selectRoleSub");
  } else if (rowCount === 0 && !loading && !hasDelivery) {
    if (!sessionOpen) {
      emptyTitle = t("ui.chatStream.startConversation", {
        roleName: roleDisplayName(role, locale),
      });
      emptySub = t("ui.chatStream.empty.startSub");
      emptyAction = "session";
    } else {
      emptyTitle = t("ui.chatStream.empty.openedTitle");
      emptySub = t("ui.chatStream.empty.openedSub");
    }
  }

  return (
    <div
      id="chat"
      className="chat workbench-conversation"
      data-state={busy ? "run" : error ? "err" : "idle"}
      data-planning-conversation={planningConversation || undefined}
      ref={chatRef}
    >
      {loading && !planningConversation ? (
        <div className="sys sys-loading" role="status" aria-live="polite">
          <BusySpinner />
          <span className="sys-text">
            {rowCount === 0 && !busy && queueCount === 0
              ? t("ui.chatStream.openingSession", {
                  roleName: roleDisplayName(role, locale),
                })
              : t("ui.chatStream.loadingHistory")}
          </span>
        </div>
      ) : null}

      {emptyTitle ? (
        <div className="chat-empty">
          <div className="conversation-empty-icon" aria-hidden="true">
            {!projectRoot ? <FolderOpen size={23} strokeWidth={1.5} />
              : emptyAction === "tasks" ? <ClipboardList size={23} strokeWidth={1.5} />
                : <MessageSquareText size={23} strokeWidth={1.5} />}
          </div>
          <h2 className="empty-title">{emptyTitle}</h2>
          <p className="empty-sub">{emptySub}</p>
          {emptyAction && selectedRoleId ? (
            <Button
              id="btn-start-primary"
              className="chat-cta"
              variant={emptyAction === "tasks" ? "outline" : "default"}
              type="button"
              onClick={(event) => {
                if (emptyAction === "message") {
                  document.getElementById("inp-message")?.focus();
                } else if (emptyAction === "tasks") {
                  openDrawerTab("tasks", event.currentTarget);
                } else {
                  void selectRole(selectedRoleId);
                }
              }}
            >
              {emptyAction === "message" ? t("ui.chatStream.empty.focusInput")
                : emptyAction === "tasks" ? t("ui.chatStream.empty.showTasks")
                  : t("ui.chatStream.startConversation", { roleName: roleDisplayName(role, locale) })}
            </Button>
          ) : null}
        </div>
      ) : null}

      {selectedRoleId ? (
        <VirtualPane
          roleId={selectedRoleId}
          chatRef={chatRef}
          version={version}
          scrollNonce={scrollNonce}
          paneMeta={meta || { loading: false, emptyNote: true, contextText: "" }}
          externalScrollOwner={planningConversation}
          messagesOnly={planningConversation}
          deliveryInputIds={planningConversation ? deliveryInputIds : undefined}
        />
      ) : null}

      {history && (history.failed || history.nextCursor !== undefined) ? (
        <div className="planning-delivery-history-control">
          {history.failed ? <span role="status">{t("ui.chatStore.context.historyFailed")}</span> : null}
          <Button type="button" size="sm" variant="outline" disabled={history.busy} onClick={loadEarlierDeliveries}>
            {history.busy ? t("ui.chatStream.loadingHistory")
              : history.failed ? t("shared.common.retryRead") : t("ui.chatStream.loadOlderDeliveries")}
          </Button>
        </div>
      ) : null}
      {deliveryTurns.map((record) => {
        const active = record.id === currentDelivery?.id;
        return <PlanningDeliveryTurn key={record.id} delivery={record} history={!active}
          stale={active && deliveryStale === true} animateReceipt={active && enteringReceiptId === record.id}
          replies={active ? outcomeReplies : undefined} />;
      })}
      {planningConversation && projectRoot && deliveryStale && !delivery ? (
        <PlanningDeliveryStatus stale animateReceipt={false} />
      ) : null}

      {selectedRoleId && !planningConversation ? <QueueRows roleId={selectedRoleId} /> : null}
      {busy && selectedRoleId && !planningConversation ? (
        <div className="tool-current">
          <BusySpinner />
          <span className="sys-text">{t("ui.chatStream.working")}</span>
        </div>
      ) : null}
      {/* E 批：客户决定/审批只在独立对话框/待办面板处理；聊天流无可作答卡。 */}
      <button id="op-chip" className="op-chip" type="button" hidden aria-hidden="true" />
      {/* view_image 放大层：fixed + portal 到 body，不占聊天流布局。 */}
      <ViewImageLightbox />
    </div>
  );
}
