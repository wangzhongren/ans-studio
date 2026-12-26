import { useRef, useState } from "react";
import { useLocaleState, useT, type MessageKey } from "@/i18n";
import messages from "@/i18n/two-roles.json";
import type { McpWorkbenchProjectStatus, McpWorkbenchView } from "@/lib/platform";
import { setDrawerInvoker } from "@/stores/drawer-store";

const statusLabels: Record<McpWorkbenchProjectStatus, MessageKey> = {
  idle: "ui.status.label.idle",
  planning: "ui.directDelivery.planning",
  execution: "ui.directDelivery.execution",
  verification: "ui.directDelivery.acceptance",
  attention: "ui.directDelivery.attention",
  delivered: "ui.durableWorkflow.status.delivered",
};

export function McpWorkbenchProjects({ view, select }: {
  view: McpWorkbenchView;
  select: (projectId: string | null) => Promise<boolean>;
}) {
  const t = useT();
  const copy = messages[useLocaleState((state) => state.locale)];
  const latestClick = useRef(0);
  const [pending, setPending] = useState<{ projectId: string | null }>();
  const [failed, setFailed] = useState(false);
  if (view.projects.length === 0 && !view.selection) return null;

  const choose = async (projectId: string | null) => {
    const click = ++latestClick.current;
    setFailed(false);
    setPending({ projectId });
    const selected = await select(projectId);
    if (latestClick.current !== click) return;
    setPending(undefined);
    setFailed(!selected);
  };

  return (
    <div className="mcp-workbench-projects">
      <nav className="mcp-workbench-projects-scroll" aria-label={t("ui.sidebar.switchProject")}>
        {view.selection ? (
          <button type="button" className="mcp-workbench-project mcp-workbench-local"
            aria-busy={pending?.projectId === null || undefined} onClick={() => void choose(null)}>
            {t("ui.sidebar.workspace")}
          </button>
        ) : null}
        {view.projects.map((project) => {
          const selected = view.selection?.projectId === project.projectId;
          const review = selected && project.status === "verification" ? view.selection?.snapshot?.delivery?.review : undefined;
          const status = review ? copy[review.mode] : t(statusLabels[project.status]);
          return (
            <button type="button" className="mcp-workbench-project" key={project.projectId}
              title={`${project.name} · ${status}`} aria-label={`${project.name} · ${status}`}
              aria-current={selected ? "true" : undefined} aria-busy={pending?.projectId === project.projectId || undefined}
              data-project-status={project.status}
              onClick={(event) => {
                setDrawerInvoker(event.currentTarget);
                void choose(project.projectId);
              }}>
              <span className="mcp-workbench-project-name">{project.name}</span>
              <span className="mcp-workbench-project-status">{status}</span>
            </button>
          );
        })}
      </nav>
      {failed ? <span className="mcp-workbench-project-error" role="status">{t("ui.sidebar.selectProjectFailed")}</span> : null}
    </div>
  );
}
