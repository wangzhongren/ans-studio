import { useRef } from "react";
import { Folder, LayoutGrid, MessagesSquare, Settings, ShieldCheck } from "lucide-react";
import ansIcon from "@/assets/ans-studio-ans-icon.png";
import { useChatStore } from "@/chat/chat-store";
import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { roleDisplayName, type ProjectNavigation } from "@/chat/role-view";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocaleState, useT } from "@/i18n";
import { OpenProjectButton } from "@/shell/OpenProjectButton";
import { getDesktopBridge, hasStartupPreferences } from "@/lib/platform";
import { openDrawerTab, openSettings } from "@/stores/drawer-store";
import settingsCopy from "@/i18n/settings-window.json";
import { useUiStore } from "@/stores/ui-store";

export function WorkspaceRail({ navigation }: {
  navigation: ProjectNavigation;
}) {
  const t = useT();
  const locale = useLocaleState((state) => state.locale);
  const selectedRoleId = useUiStore((state) => state.selectedRoleId);
  const selectView = useUiStore((state) => state.selectRole);
  const selectRole = useChatStore((state) => state.selectRole);
  const projectRoot = useChatStore((state) => state.projectRoot);
  const warnings = useChatStore((state) => state.warnings);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const workspace = t("ui.sidebar.workspace");
  const settingsLabel = t("ui.sidebar.settings");
  const settingsAvailable = !!getDesktopBridge()?.openSettings || !!projectRoot || hasStartupPreferences();
  const projectName = projectRoot?.split(/[\\/]/).filter(Boolean).at(-1) || projectRoot || t("ui.sidebar.noProject");
  const restoreMenuFocus = () => {
    const trigger = triggerRef.current;
    if (!trigger || useUiStore.getState().drawerOpen) return false;
    const document = trigger.ownerDocument;
    const active = document.activeElement;
    const popup = document.getElementById("workspace-menu");
    // An exiting menu must not reclaim focus already given to another control.
    if (active && active !== document.body && active !== trigger && !popup?.contains(active)) return false;
    return trigger;
  };

  return (
    <aside className="col-left workspace-rail" data-workspace-rail>
      <img className="workspace-rail-logo" src={ansIcon} alt="ANS" width={27} height={27} />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger ref={triggerRef} id="workspace-menu-trigger" className="workspace-rail-button"
          aria-label={workspace} title={workspace}>
          <LayoutGrid size={21} strokeWidth={1.65} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent id="workspace-menu" className="w-60" side="right" sideOffset={8} aria-label={workspace}
          finalFocus={restoreMenuFocus}>
          <DropdownMenuGroup>
            {navigation.hasProjectHome && !navigation.twoRoles ? (
              <DropdownMenuItem id="project-home" title={projectRoot ?? undefined}
                aria-current={selectedRoleId === "chief" ? "page" : undefined}
                onClick={() => { if (selectedRoleId !== "chief") selectView("chief"); }}>
                <Folder aria-hidden="true" />
                <span className="min-w-0 truncate">{projectName}</span>
              </DropdownMenuItem>
            ) : <DropdownMenuLabel title={projectRoot ?? undefined}>{projectName}</DropdownMenuLabel>}
          </DropdownMenuGroup>
          {navigation.conversationRoles.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup aria-label={t("ui.sidebar.roleListAria")}>
                {navigation.conversationRoles.map((role) => (
                  <DropdownMenuItem key={role.roleId} data-role-id={role.roleId}
                    aria-current={selectedRoleId === role.roleId ? "true" : undefined}
                    onClick={() => void selectRole(role.roleId)}>
                    <MessagesSquare aria-hidden="true" />
                    <span className="min-w-0 truncate">{roleDisplayName(role, locale)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </>
          ) : null}
          {warnings.length ? <div className="warnings" role="status">{warnings.join("\n")}</div> : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {navigation.twoRoles ? (["chief", "convener"] as const).map((id) => {
        const label = t(id === "chief" ? "ui.directDelivery.planning" : "ui.directDelivery.execution");
        return <button key={id} type="button" data-role-id={id} className="workspace-rail-button"
          aria-current={id === selectedRoleId ? "page" : undefined} title={label} aria-label={label}
          onClick={() => selectView(id)}>
          <DeliveryRoleAvatar role={id === "chief" ? "planning" : "execution"} />
        </button>;
      }) : null}
      <OpenProjectButton compact />
      {projectRoot && getDesktopBridge()?.openSettings ? (
        <button id="tab-project-access" className="workspace-rail-button" type="button"
          title={settingsCopy[locale].projectAccess} aria-label={settingsCopy[locale].projectAccess}
          onClick={(event) => openDrawerTab("project-access", event.currentTarget)}>
          <ShieldCheck size={21} strokeWidth={1.65} aria-hidden="true" />
        </button>
      ) : null}
      <button id="tab-pi" className="workspace-rail-button workspace-rail-settings" type="button" aria-label={settingsLabel}
        title={settingsAvailable ? settingsLabel : t("ui.sidebar.settingsDisabled")} disabled={!settingsAvailable}
        onClick={(event) => void openSettings(undefined, event.currentTarget)}>
        <Settings size={21} strokeWidth={1.65} aria-hidden="true" />
      </button>
    </aside>
  );
}
