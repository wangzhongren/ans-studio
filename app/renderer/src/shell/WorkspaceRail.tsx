import { useRef } from "react";
import { Folder, FolderOpen, LayoutGrid, MessagesSquare, Settings } from "lucide-react";
import ansIcon from "@/assets/ans-studio-ans-icon.png";
import { useChatStore } from "@/chat/chat-store";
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
import { openSettingsDrawer } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";

export function WorkspaceRail({ navigation, pickAvailable, onImportProject }: {
  navigation: ProjectNavigation;
  pickAvailable: boolean;
  onImportProject: () => Promise<void>;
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
  const importLabel = t(projectRoot ? "ui.sidebar.switchProject" : "ui.sidebar.importProject");
  const settingsLabel = t("ui.sidebar.settings");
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
            {navigation.hasProjectHome ? (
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
      <button id="btn-import" className="workspace-rail-button" type="button" aria-label={importLabel}
        title={pickAvailable ? importLabel : t("ui.sidebar.pickUnavailable")} disabled={!pickAvailable}
        onClick={() => void onImportProject()}>
        <FolderOpen size={21} strokeWidth={1.65} aria-hidden="true" />
      </button>
      <button id="tab-pi" className="workspace-rail-button workspace-rail-settings" type="button" aria-label={settingsLabel}
        title={projectRoot ? settingsLabel : t("ui.sidebar.settingsDisabled")} disabled={!projectRoot}
        onClick={(event) => openSettingsDrawer(undefined, event.currentTarget)}>
        <Settings size={21} strokeWidth={1.65} aria-hidden="true" />
      </button>
    </aside>
  );
}
