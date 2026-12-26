import { DeliveryRoleAvatar } from "@/chat/DeliveryRoleAvatar";
import { hasTwoRoles } from "@/chat/direct-job-view";
import type { DirectDeliveryView } from "@/lib/platform";
import type { DirectWorkspaceRole } from "@/chat/DirectRoleWorkspace";
import { Button } from "@/components/ui/button";
import { useT, type MessageKey } from "@/i18n";
import { openDrawerTab, useDrawerStore } from "@/stores/drawer-store";
import { useUiStore } from "@/stores/ui-store";

const workspaceLabels = {
  execution: "ui.directDelivery.workspace.executionOrders",
  verification: "ui.reportCard.independentAcceptance",
} as const satisfies Record<DirectWorkspaceRole, MessageKey>;

const workspaceRoles = ["execution", "verification"] as const;
export function PlanningDeliveryWorkspaceActions({ delivery }: { delivery?: DirectDeliveryView | null }) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const tab = useDrawerStore((state) => state.tab);

  return workspaceRoles.filter((role) => role === "execution" || !hasTwoRoles(delivery)).map((role) => {
    const target = `delivery-${role}` as const;
    const expanded = drawerOpen && tab === target;
    return (
      <Button key={role} id={`planning-${role}`} type="button" size="sm" variant={expanded ? "secondary" : "ghost"}
        aria-expanded={expanded} aria-haspopup="dialog" aria-controls="right-drawer"
        onClick={(event) => openDrawerTab(target, event.currentTarget)}>
        <DeliveryRoleAvatar role={role} />
        {t(workspaceLabels[role])}
      </Button>
    );
  });
}
