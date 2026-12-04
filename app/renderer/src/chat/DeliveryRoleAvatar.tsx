import { ClipboardList, ListChecks, ShieldCheck } from "lucide-react";
import "./delivery-role-avatar.css";

const roleIcons = {
  planning: ClipboardList,
  execution: ListChecks,
  verification: ShieldCheck,
};

export function DeliveryRoleAvatar({ role }: { role: keyof typeof roleIcons }) {
  const Icon = roleIcons[role];
  return (
    <span className="delivery-role-avatar" data-delivery-avatar={role} aria-hidden="true">
      <Icon size={14} strokeWidth={1.8} />
    </span>
  );
}
