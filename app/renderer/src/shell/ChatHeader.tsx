/**
 * 会话头：项目与会话状态、引擎选择器和统一的任务入口。
 *
 * - `#runtime-select` 接真实切换（`switchRuntime`：每引擎视图/会话/草稿）；
 * - `#tab-tasks` 角标来自待办、交付批准和运行中的后台任务；
 * - `#tab-card` 角标 = 当前工作 + 排队数；
 * - 会话头下 `#runtime-config-notice`：仅当前引擎缺配/读取失败时显示，
 *   「打开 X 设置」为上下文入口（键盘可聚焦，不遮聊天、不抢焦点）。
 */

import { useEffect, type MouseEvent } from "react";
import { ChevronRight, ListTodo } from "lucide-react";
import { Button } from "@/components/ui/button";
import { findRole, roleDisplayName } from "@/chat/role-view";
import { useChatStore } from "@/chat/chat-store";
import { switchRuntime } from "@/chat/ipc";
import {
  backgroundRunningCount,
  loadBackgroundTasks,
} from "@/chat/background-tasks";
import { getDesktopBridge, type DirectDeliveryView, type McpWorkbenchView } from "@/lib/platform";
import {
  badgeText,
  roleBadgeAria,
  roleBadgeCount,
} from "@/chat/work-view";
import { openEngineSettingsLabel, runtimeLabel } from "@/chat/runtime-config";
import {
  chatWorkingChipView,
  NetworkStatusLine,
  RoleStatusChip,
} from "@/chat/role-status-view";
import { networkStatusView } from "@/chat/status";
import {
  openSettings,
  setDrawerInvoker,
  useDrawerStore,
} from "@/stores/drawer-store";
import { useSettingsStore } from "@/stores/settings-store";
import settingsCopy from "@/i18n/settings-window.json";
import { useBackgroundTasksStore } from "@/stores/background-tasks-store";
import { useUiStore } from "@/stores/ui-store";
import { useConfirmStore } from "@/stores/confirm-store";
import { judgeToggleView, JUDGE_GROUP_DECISION } from "@/chat/judge";
import { EngineSelect } from "@/shell/EngineSelect";
import { McpWorkbenchProjects } from "@/shell/McpWorkbenchProjects";
import { BusySpinner } from "@/chat/BusySpinner";
import { PlanningDeliveryWorkspaceActions } from "@/chat/PlanningDeliveryWorkspace";
import { hasTwoRoles } from "@/chat/direct-job-view";
import { useLocaleState, useT } from "@/i18n";
import "@/shell/phase4b.css";
export interface ChatHeaderProps {
  delivery?: DirectDeliveryView | null;
  activeWorkers: ActiveWorkers;
  executionWorking: boolean;
  planningDeliveryPhase?: "execution" | "verification";
  deliveryDecisionPending: boolean;
  workbench: { view: McpWorkbenchView; select: (projectId: string | null) => Promise<boolean> };
}

type ActiveWorkers = NonNullable<DirectDeliveryView["activeWorkers"]>;

function DirectWorkerStatus({ workers, expanded, openTasks }: {
  workers: ActiveWorkers;
  expanded: boolean;
  openTasks: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const t = useT();
  const locale = useLocaleState((state) => state.locale);
  const names = [...new Set(workers.map(({ role }) => role))];
  return (
    <div className="direct-worker-status-region" role="status" aria-live="polite">
      {workers.length > 0 ? (
        <button id="direct-worker-status" className="direct-worker-status" type="button"
          title={t("ui.taskCenter.title")} aria-haspopup="dialog" aria-expanded={expanded} onClick={openTasks}>
          <span className="direct-worker-status-copy">
            <span className="direct-worker-status-count">
              <span className="role-status-dot" aria-hidden="true" />
              {t("ui.directDelivery.activeWorkers", { count: workers.length })}
            </span>
            <span className="direct-worker-status-names">
              {locale === "zh-CN" ? names.join("、") : new Intl.ListFormat(locale, { style: "short", type: "unit" }).format(names)}
            </span>
          </span>
          <ChevronRight className="direct-worker-status-arrow" size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

export function ChatHeader({ activeWorkers, executionWorking, planningDeliveryPhase, deliveryDecisionPending, workbench, delivery }: ChatHeaderProps) {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const runtime = useUiStore((s) => s.runtime);
  const selectedRoleId = useUiStore((s) => s.selectedRoleId);
  const drawerOpen = useUiStore((s) => s.drawerOpen);
  const drawerTab = useDrawerStore((s) => s.tab);
  const roles = useChatStore((s) => s.roles);
  const projectRoot = useChatStore((s) => s.projectRoot);
  const paneMeta = useChatStore((s) => s.paneMeta);
  const roleMeta = useChatStore((s) => s.roleMeta);
  const roleBusy = useChatStore((s) => s.roleBusy);
  const queueByRole = useChatStore((s) => s.queueByRole);
  const pendingOperator = useChatStore((s) => s.pendingOperator);
  const governanceModel = useChatStore((s) => s.governanceModel);
  const decision = useConfirmStore((s) => s.judge.decision);
  const setJudgeEnabled = useConfirmStore((s) => s.setJudgeEnabled);
  const decisionView = judgeToggleView(JUDGE_GROUP_DECISION,
    decision.available && decision.revision !== null, decision.enabled, decision.busy,
    { singleDisabled: governanceModel === "single" }, locale);
  const decisionTitle = decisionView.available && !decisionView.singleDisabled
    ? t(decisionView.checked ? "ui.directDelivery.decisionOnTitle" : "ui.directDelivery.decisionOffTitle")
    : decisionView.title;
  const decisionNotice = Object.values(pendingOperator).find((payload) => {
    const request = payload.request;
    return request && typeof request === "object" && "cardKind" in request
      && ["appointment", "acceptance", "decision", "proposal"].includes(String(request.cardKind))
      && typeof payload.judgeNotice === "string" && payload.judgeNotice !== "";
  })?.judgeNotice;
  const decisionStatus = decision.error || decisionView.note
    || (!decisionView.available ? decisionView.title : typeof decisionNotice === "string" ? decisionNotice : "");
  const network = useChatStore((s) => s.network);
  const notice = useSettingsStore((s) => s.notice);
  const openError = useSettingsStore((s) => s.openError);
  const backgroundRunning = useBackgroundTasksStore((s) => s.runningCount);
  const anyRoleBusy = Object.values(roleBusy).some((busy) => busy === true);
  // 入口徽标的一次性读取（不是轮询）：面板未打开时也能显示最近运行中任务数。
  useEffect(() => {
    let cancelled = false;
    if (!projectRoot) {
      useBackgroundTasksStore.getState().setRunningCount(0);
      return () => {
        cancelled = true;
      };
    }
    const bridge = getDesktopBridge();
    if (typeof bridge?.listBackgroundTasks !== "function") {
      useBackgroundTasksStore.getState().setRunningCount(0);
      return () => {
        cancelled = true;
      };
    }
    void loadBackgroundTasks(
      bridge,
      projectRoot,
      runtime,
      locale,
    ).then((model) => {
      if (!cancelled) {
        useBackgroundTasksStore
          .getState()
          .setRunningCount(backgroundRunningCount(model));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectRoot, runtime, locale, anyRoleBusy]);

  const role = findRole(roles, selectedRoleId);
  const roleName = hasTwoRoles(delivery) && selectedRoleId === "convener"
    ? t("ui.directDelivery.execution") : roleDisplayName(role, locale);
  const directDelivery = typeof getDesktopBridge()?.directDeliveryStart === "function";
  const directBuiltIn = directDelivery && !!projectRoot && role?.builtIn === true;
  const directPlanning = directBuiltIn && selectedRoleId === "chief";
  const directEmpty = directDelivery && !projectRoot;
  const showDirectory = directPlanning || directEmpty;
  const directExecution = directBuiltIn && selectedRoleId === "convener";
  const phaseLabel = planningDeliveryPhase
    ? `${t(planningDeliveryPhase === "execution" ? "ui.directDelivery.execution" : "ui.reportCard.independentAcceptance")} · ${t("shared.common.working")}`
    : undefined;
  const selectedPane = selectedRoleId ? paneMeta[selectedRoleId] : undefined;
  const selectedMeta = selectedRoleId ? roleMeta[selectedRoleId] : undefined;
  const contextText =
    selectedPane?.contextText ||
    selectedMeta?.contextText ||
    t("ui.chatHeader.noSession");
  // 恢复失败原因如实放在 title（旧 renderer 同义）：文案里不把失败说成「已从本地恢复」。
  const contextWarning = selectedMeta?.contextWarning || "";
  const quietContext = selectedPane && !selectedPane.error && !selectedPane.loading && !contextWarning
    && (!selectedMeta?.hadSession || (selectedMeta.contextSourceUnreported && contextText === selectedMeta.contextText));
  const showContext = !directEmpty && !(directDelivery && quietContext);
  const contextWarningMatch = /恢复失败：(.+)）$/.exec(contextText);
  // P2：网络状态行（人话；在线常态隐藏；恢复行 8s 后收起——由 store 计时清理）。
  const networkStatus = networkStatusView(network, locale);

  const pendingTotal = Object.keys(pendingOperator).length + Number(deliveryDecisionPending);
  const roleCount = roleBadgeCount(
    !!selectedRoleId && roleBusy[selectedRoleId] === true,
    selectedRoleId ? (queueByRole[selectedRoleId] || []).length : 0,
  );
  const workingChip = chatWorkingChipView(
    {
      busy: directExecution ? executionWorking && activeWorkers.length === 0 : !!selectedRoleId && roleBusy[selectedRoleId] === true,
      queueDepth: selectedRoleId && !directExecution ? (queueByRole[selectedRoleId] || []).length : 0,
    },
    locale,
  );
  const noticeVisible = !!projectRoot && notice.visible;
  const taskAriaParts = [t("ui.taskCenter.title")];
  if (pendingTotal > 0) taskAriaParts.push(t("ui.status.pendingCount", { count: pendingTotal }));
  if (backgroundRunning > 0) {
    taskAriaParts.push(
      t("ui.background.runningSummary", { count: backgroundRunning }),
    );
  }
  const openTasks = (event: MouseEvent<HTMLButtonElement>) => {
    setDrawerInvoker(event.currentTarget);
    useDrawerStore.getState().openTab("tasks");
  };

  const toggleCard = (event: MouseEvent<HTMLButtonElement>) => {
    setDrawerInvoker(event.currentTarget);
    // 顶层 tab 切换统一经 drawer-store：任何 tab 命令都先清空 queueView，
    // 再显示目标 tab 的基础视图（PM §14.2；抽屉保持打开、标题/焦点正确）。
    useDrawerStore.getState().openTab("card");
  };

  return (
    <>
      <header className="session-head chat-head">
        <div className="head-inner">
          <div className={`session-identity${showDirectory ? " has-project-directory" : ""}`}>
            <div className="session-title-row">
              {showDirectory ? (
                <span className="chat-project-directory" data-project-directory={directPlanning || undefined}
                  data-project-directory-placeholder={directEmpty || undefined} title={projectRoot ?? undefined}>
                  {directEmpty ? t("ui.chatHeader.noWorkingDirectory") : projectRoot}
                </span>
              ) : <span id="chat-role" className="chat-role">{role ? roleName : t("ui.role.noneSelected")}</span>}
              {directPlanning && phaseLabel ? (
                <span data-current-delivery-phase={planningDeliveryPhase}>
                  <RoleStatusChip className="chat-role-working role-status-chip is-working" label={phaseLabel}
                    title={phaseLabel} icon={<BusySpinner />} status="working" />
                </span>
              ) : null}
              {!showDirectory && workingChip.visible ? (
                <RoleStatusChip
                  className="chat-role-working role-status-chip is-working"
                  label={workingChip.label}
                  title={workingChip.title}
                  dot
                  status="working"
                />
              ) : null}
              {!showDirectory ? <span id="chat-role-sub" className="chat-role-sub" hidden={!!role}>
                {role ? "" : t("ui.chatHeader.selectRoleHint")}
              </span> : null}
            </div>
            {directEmpty ? <span className="chat-role-sub" data-project-directory-hint>
              {t("ui.chatHeader.chooseWorkingDirectory")}
            </span> : null}
            {showContext ? <span
              id="context-state"
              className="context-state"
              role="status"
              aria-live="polite"
              title={contextWarning || (contextWarningMatch ? contextWarningMatch[1] : undefined)}
            >
              {contextText}
            </span> : null}
            <McpWorkbenchProjects view={workbench.view} select={workbench.select} />
            <NetworkStatusLine view={networkStatus} />
          </div>

          <div className="session-actions" id="right-tabs">
            {selectedRoleId === "chief" ? (
              <div className="header-decision" data-revision={decision.revision ?? undefined}>
                <label className={"header-decision-toggle" + (decisionView.checked ? " is-on" : "")}
                  data-trust="decision" title={decisionTitle}>
                  <input type="checkbox" id="judge-decision-toggle"
                    checked={decisionView.checked} disabled={decisionView.disabled}
                    aria-label={t("ui.judge.decisionOff")} aria-describedby="judge-decision-status"
                    onChange={(event) => void setJudgeEnabled(JUDGE_GROUP_DECISION, event.target.checked)} />
                  <span id="judge-decision-label">{t("ui.judge.decisionOff")}</span>
                </label>
                <span id="judge-decision-status" className="header-decision-status"
                  role="status" aria-live="polite" hidden={!decisionStatus} title={decisionStatus}>
                  {decisionStatus}
                </span>
              </div>
            ) : null}
            {directPlanning ? <PlanningDeliveryWorkspaceActions delivery={delivery} /> : null}
            <Button
              id="tab-tasks"
              variant="ghost"
              size="sm"
              className={drawerOpen && drawerTab === "tasks" ? "active" : undefined}
              aria-haspopup="dialog"
              aria-expanded={drawerOpen && drawerTab === "tasks"}
              aria-controls="right-drawer"
              aria-label={taskAriaParts.join(" · ")}
              onClick={openTasks}
            >
              <span className="delivery-role-avatar" aria-hidden="true">
                <ListTodo size={14} strokeWidth={1.8} />
              </span>
              {t("ui.taskCenter.panelEntry")}
              {pendingTotal > 0 ? (
                <span className="tab-badge" aria-hidden="true">
                  {badgeText(pendingTotal)}
                </span>
              ) : null}
              {backgroundRunning > 0 ? (
                <span
                  className="tab-badge is-background"
                  aria-hidden="true"
                  title={t("ui.background.runningSummary", {
                    count: backgroundRunning,
                  })}
                >
                  {badgeText(backgroundRunning)}
                </span>
              ) : null}
            </Button>
            <EngineSelect
              value={runtime}
              disabled={!projectRoot || !!workbench.view.selection}
              onChange={(next) => switchRuntime(next)}
            />
            {!directDelivery ? <Button
              id="tab-card"
              variant="ghost"
              size="sm"
              className={drawerOpen && (drawerTab || "card") === "card" ? "active" : undefined}
              aria-haspopup="dialog"
              aria-expanded={drawerOpen && (drawerTab || "card") === "card"}
              aria-label={roleCount > 0 ? roleBadgeAria(roleCount, locale) : t("ui.chatHeader.tabCard")}
              onClick={toggleCard}
            >
              {t("ui.chatHeader.tabCard")}
              {roleCount > 0 ? (
                <span className="tab-badge is-neutral" aria-hidden="true">
                  {badgeText(roleCount)}
                </span>
              ) : null}
            </Button> : null}
          </div>
          {projectRoot && role?.builtIn === true && selectedRoleId === "convener" ? <DirectWorkerStatus workers={activeWorkers}
            expanded={drawerOpen && drawerTab === "tasks"} openTasks={openTasks} /> : null}
        </div>
      </header>

      {openError ? (
        <div className="runtime-config-notice is-err" role="alert" id="settings-open-error">
          <span>{settingsCopy[locale].openFailed}</span>
          <button type="button" className="runtime-config-settings" onClick={() => void openSettings(openError.engine)}>
            {settingsCopy[locale].retry}
          </button>
        </div>
      ) : null}
      <div
        id="runtime-config-notice"
        className={
          "runtime-config-notice" +
          (notice.kind === "warn" ? " is-warn" : notice.kind === "err" ? " is-err" : "")
        }
        role="status"
        aria-live="polite"
        hidden={!noticeVisible}
      >
        <span id="runtime-config-message">{noticeVisible ? notice.message : ""}</span>
        <button
          id="runtime-config-settings"
          className="runtime-config-settings"
          type="button"
          hidden={!noticeVisible || !notice.actionable}
          onClick={(event) => {
            void openSettings(runtime, event.currentTarget);
          }}
        >
          {openEngineSettingsLabel(runtimeLabel(runtime, locale), locale)}
        </button>
      </div>
    </>
  );
}
