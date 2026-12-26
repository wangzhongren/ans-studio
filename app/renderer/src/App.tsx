/**
 * 新渲染器骨架（Phase 2）。
 *
 * 结构：自绘标题栏 → 左栏（shadcn resizable Group/Panel）＋中栏（会话头/空态/
 * 输入区）→ 右抽屉（Motion）→ shell 确认卡演示（AlertDialog）。
 * 全部数据为 demo；不接业务、不做边界判定、不接触 Node。
 */

import { useEffect, useLayoutEffect, useRef } from "react";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { PanelLeftOpen } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { ChatStream } from "@/chat/ChatStream";
import { DecisionDialog } from "@/chat/DecisionDialog";
import { installChatRuntime } from "@/chat/ipc";
import { useChatStore } from "@/chat/chat-store";
import { currentDeliveryRoleWork, deliveryExecutionStatus, hasTwoRoles } from "@/chat/direct-job-view";
import { projectNavigation, selectedWorkspaceRole } from "@/chat/role-view";
import { useDirectDelivery } from "@/chat/use-direct-delivery";
import { useMcpWorkbench } from "@/chat/use-mcp-workbench";
import { workingRolesSummary } from "@/chat/role-status-view";
import { ChatHeader } from "@/shell/ChatHeader";
import { Composer } from "@/shell/Composer";
import { ConfirmCard } from "@/shell/ConfirmCard";
import { Drawer } from "@/shell/Drawer";
import { Sidebar } from "@/shell/Sidebar";
import { TitleBar } from "@/shell/TitleBar";
import { installTestDriver } from "@/test-driver";
import { installDecisionCenter } from "@/stores/decision-center-store";
import { useLocaleStore } from "@/i18n";
import { useT } from "@/i18n";
import { SIDEBAR_MAX, useUiStore } from "@/stores/ui-store";
import { getDesktopBridge, type DirectDeliveryView } from "@/lib/platform";
import "@/shell/workbench-chrome.css";

type ActiveWorkers = NonNullable<DirectDeliveryView["activeWorkers"]>;
const noActiveWorkers: ActiveWorkers = [];
const workspaceRailWidth = 56;

export default function App() {
  const t = useT();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const drawerOpen = useUiStore((s) => s.drawerOpen);
  const setSidebarCollapsed = useUiStore((s) => s.setSidebarCollapsed);
  const selectedRoleId = useUiStore((s) => s.selectedRoleId);
  const runtime = useUiStore((s) => s.runtime);
  const projectRoot = useChatStore((s) => s.projectRoot);
  const roles = useChatStore((s) => s.roles);
  const { delivery, stale, enteringReceiptId, recordReceipt } = useDirectDelivery(projectRoot);
  const directDeliveryEnabled = typeof getDesktopBridge()?.directDeliveryStart === "function";
  const navigation = projectNavigation(roles, projectRoot, directDeliveryEnabled, hasTwoRoles(delivery));
  const visibleRole = selectedWorkspaceRole(navigation, selectedRoleId);
  useLayoutEffect(() => {
    if (visibleRole && visibleRole !== selectedRoleId) useUiStore.getState().selectRole(visibleRole);
  }, [visibleRole, selectedRoleId]);
  const showCollapsedSidebar = !navigation.workspaceRail && sidebarCollapsed;
  const visibleSidebarWidth = navigation.workspaceRail ? workspaceRailWidth : showCollapsedSidebar ? 0 : sidebarWidth;
  const showPlanningWorkspace = !!projectRoot && selectedRoleId === "chief" && directDeliveryEnabled;
  const currentDelivery = stale ? undefined : delivery;
  const workspaceDelivery = delivery && delivery.runtime !== runtime ? null : delivery;
  const currentPlanningDelivery = showPlanningWorkspace && !stale ? workspaceDelivery : undefined;
  const planningRoleWork = currentDeliveryRoleWork(currentPlanningDelivery);
  const planningDeliveryPhase = planningRoleWork.verification ? "verification" : planningRoleWork.execution ? "execution" : undefined;
  const activeWorkers = currentDelivery?.activeWorkers ?? noActiveWorkers;
  const executionStatus = deliveryExecutionStatus(currentDelivery);
  const hint = useChatStore((s) => s.hint);
  const paneMeta = useChatStore((s) => s.paneMeta);
  const roleBusy = useChatStore((s) => s.roleBusy);
  const queueByRole = useChatStore((s) => s.queueByRole);
  const working = workingRolesSummary(roleBusy, queueByRole);
  const workingLabel =
    working.count > 0
      ? t("ui.sidebar.busyAria", {
          busy: working.count,
          queued: working.queued,
        })
      : "";
  // A1：历史投影诊断与上下文状态分开；这里只显示投影文本（没有就不显示）。
  const projectionText = selectedRoleId
    ? paneMeta[selectedRoleId]?.projectionText || ""
    : "";
  const groupRef = useRef<GroupImperativeHandle | null>(null);
  const groupHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    installChatRuntime();
    installTestDriver();
    // i18n B0：首屏镜像已在 store 创建时读入；这里补 lang/文件校正/广播订阅。
    void useLocaleStore.getState().init();
  }, []);

  // E 批：决策中心订阅（新请求按优先级弹独立对话框；输入中只显示角标）。
  useEffect(() => {
    installDecisionCenter();
  }, []);

  const workbench = useMcpWorkbench();

  useLayoutEffect(() => {
    const applyLayout = () => {
      const group = groupRef.current;
      const host = groupHostRef.current;
      if (!group || !host) return;
      const total = host.getBoundingClientRect().width;
      if (!(total > 0)) return;
      const percent = Math.min(100, (visibleSidebarWidth / total) * 100);
      group.setLayout({ sidebar: percent, main: 100 - percent });
    };

    applyLayout();
    const raf = requestAnimationFrame(applyLayout);
    window.addEventListener("resize", applyLayout);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", applyLayout);
    };
  }, [visibleSidebarWidth]);

  const expandSidebar = () => {
    setSidebarCollapsed(false);
    requestAnimationFrame(() => {
      document.getElementById("sidebar-collapse")?.focus();
    });
  };

  return (
    <TooltipProvider delay={400}>
      <CSPProvider disableStyleElements>
        <div className="app-shell">
        <TitleBar />
        <div className={`app${showCollapsedSidebar ? " is-sidebar-collapsed" : ""}${drawerOpen ? " drawer-open" : ""}`}>
          <ResizablePanelGroup
            orientation="horizontal"
            groupRef={groupRef}
            elementRef={groupHostRef}
            className="app-body"
          >
            <ResizablePanel
              id="sidebar"
              defaultSize={visibleSidebarWidth}
              minSize={0}
              maxSize={SIDEBAR_MAX}
            >
              <Sidebar activeWorkerCount={activeWorkers.length} directDelivery={currentDelivery}
                navigation={navigation} />
            </ResizablePanel>
            <ResizablePanel id="main" minSize={0}>
              <main className="col-mid">
                {!navigation.workspaceRail ? <button
                  id="sidebar-expand"
                  className={
                    "sidebar-toggle sidebar-expand" +
                    (working.count > 0 ? " has-working" : "")
                  }
                  type="button"
                  aria-label={
                    workingLabel
                      ? t("ui.app.expandSidebar") + " · " + workingLabel
                      : t("ui.app.expandSidebar")
                  }
                  title={workingLabel || t("ui.app.expandSidebar")}
                  aria-expanded={!showCollapsedSidebar}
                  data-working-count={working.count > 0 ? working.count : undefined}
                  hidden={!showCollapsedSidebar}
                  onClick={expandSidebar}
                >
                  {working.count > 0 ? (
                    <span className="sidebar-working-dot" aria-hidden="true" />
                  ) : null}
                  <PanelLeftOpen
                    size={14}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button> : null}

                  <ChatHeader activeWorkers={activeWorkers} executionWorking={executionStatus === "working"}
                    delivery={delivery}
                    planningDeliveryPhase={planningDeliveryPhase} deliveryDecisionPending={!!currentPlanningDelivery?.approval}
                    workbench={workbench} />

                  <div className="session-notice">
                    <span id="composer-hint" className="composer-hint">
                      {hint}
                    </span>
                    <span
                      id="history-projection-note"
                      className="context-state"
                      role={projectionText ? "status" : undefined}
                      aria-live={projectionText ? "polite" : undefined}
                      hidden={!projectionText}
                    >
                      {projectionText}
                    </span>
                  </div>

                  <ChatStream delivery={delivery} deliveryStale={stale} enteringReceiptId={enteringReceiptId} />
                  <Composer key={workbench.view.selection?.viewGeneration ?? "local"} onDeliveryAccepted={recordReceipt}
                    awaitingClarification={currentDelivery?.runtime === runtime && currentDelivery.change?.status === "clarifying"} />
              </main>
            </ResizablePanel>
          </ResizablePanelGroup>
          <Drawer workspaceDelivery={workspaceDelivery} workspaceStale={stale && (!delivery || delivery.runtime === runtime)} />
        </div>
        <ConfirmCard />
        <DecisionDialog />
        </div>
      </CSPProvider>
    </TooltipProvider>
  );
}
