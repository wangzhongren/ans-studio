import type { DirectDeliveryView } from '../../src/model/direct-delivery.ts';
import type { ExternalAiRuntime } from './external-ai-access.ts';
import type { DesktopInterface, ListProjectResult } from './interface.ts';
import { mainLocale } from './i18n.ts';
import text from './mcp-workbench-text.json' with { type: 'json' };

export type McpWorkbenchStatus = 'idle' | 'planning' | 'execution' | 'verification' | 'attention' | 'delivered';
type McpWorkbenchScope = { projectId: string; viewGeneration: number };
export type McpWorkbenchSnapshot = {
  projectRoot: string;
  runtime: ExternalAiRuntime;
  listing: ListProjectResult;
  delivery: DirectDeliveryView | null;
};
type McpWorkbenchState = {
  projects: { projectId: string; name: string; status: McpWorkbenchStatus; runtime: ExternalAiRuntime }[];
  selection: (McpWorkbenchScope & { runtime: ExternalAiRuntime; snapshot?: McpWorkbenchSnapshot }) | null;
};
type DecisionChannel = 'shell:confirm-request' | 'session:operator-request';
type CardChannel = DecisionChannel | 'session:operator-expired' | 'session:operator-queued';
export const workbenchDeliveryCalls = ['directDeliveryStart', 'directDeliveryRead', 'directDeliveryHistory',
  'directDeliveryRetry', 'directDeliveryDecide'] as const satisfies readonly (keyof DesktopInterface)[];

export interface McpWorkbenchOwner {
  projectId: string;
  projectRoot: string;
  name: string;
  runtime: ExternalAiRuntime;
  authorized: () => boolean;
  read: () => { status: McpWorkbenchStatus; snapshot: McpWorkbenchSnapshot } | undefined;
  invoke: (channel: typeof workbenchDeliveryCalls[number], input: unknown) => ReturnType<DesktopInterface[typeof channel]>;
  replay: () => void;
  respond: (channel: DecisionChannel, input: Record<string, unknown>) => { ok: boolean };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function createMcpWorkbench(options: { changed: () => void; presentCard: (channel: CardChannel, payload: unknown) => void }) {
  const owners = new Map<string, McpWorkbenchOwner>();
  const offered = new Map<string, Exclude<CardChannel, 'session:operator-expired'>>();
  let selected: McpWorkbenchOwner | undefined;
  let viewGeneration = 0;
  let acceptsAutoSelection = true;
  let ready = false;

  function scoped(owner: McpWorkbenchOwner): boolean {
    return owners.get(owner.projectId) === owner && owner.authorized();
  }

  function notify(): void {
    try { options.changed(); } catch { /* The shell can disappear independently of its owner. */ }
  }

  function changeSelection(owner: McpWorkbenchOwner | undefined): void {
    selected = owner;
    viewGeneration++;
    ready = false;
    offered.clear();
    notify();
  }

  function current(): McpWorkbenchOwner | undefined {
    if (selected && !scoped(selected)) changeSelection(undefined);
    return selected;
  }

  function match(scope: unknown): McpWorkbenchOwner | undefined {
    const owner = current();
    if (owner && record(scope) && scope.projectId === owner.projectId && scope.viewGeneration === viewGeneration) return owner;
  }

  function useLocal(): void {
    acceptsAutoSelection = false;
    if (selected) changeSelection(undefined);
  }

  function state(): McpWorkbenchState {
    const owner = current();
    const projects: McpWorkbenchState['projects'] = [];
    let selection: McpWorkbenchState['selection'] = owner ? { projectId: owner.projectId, viewGeneration, runtime: owner.runtime } : null;
    for (const project of owners.values()) {
      if (!scoped(project)) continue;
      const projection = project.read();
      if (!projection) continue;
      const { status, snapshot } = projection;
      const { runtime } = snapshot;
      projects.push({ projectId: project.projectId, name: project.name, status, runtime });
      if (project === owner) selection = { projectId: project.projectId, viewGeneration, runtime,
        snapshot: { ...snapshot, listing: { ...snapshot.listing, viewGeneration } } };
    }
    return { projects, selection };
  }

  return {
    current,
    state,
    update(owner: McpWorkbenchOwner) {
      const previous = owners.get(owner.projectId);
      owners.set(owner.projectId, owner);
      if (selected && selected === previous) changeSelection(owner);
      else notify();
    },
    remove(owner: McpWorkbenchOwner) {
      if (owners.get(owner.projectId) !== owner) return;
      owners.delete(owner.projectId);
      if (selected === owner) changeSelection(undefined);
      else notify();
    },
    acceptSubmission(owner: McpWorkbenchOwner, reply: unknown) {
      if (!acceptsAutoSelection || current() || !scoped(owner) || !record(reply) || reply.ok !== true || !record(reply.value)
        || typeof reply.value.taskId !== 'string'
        || !['planning', 'executing', 'verifying', 'awaiting_approval', 'attention'].includes(String(reply.value.status))) return;
      acceptsAutoSelection = false;
      changeSelection(owner);
    },
    useLocal,
    select(projectId: unknown) {
      if (projectId === null) {
        useLocal();
      } else if (typeof projectId === 'string') {
        const owner = owners.get(projectId);
        if (owner && scoped(owner)) {
          acceptsAutoSelection = false;
          if (selected !== owner) changeSelection(owner);
        }
      }
      return state();
    },
    invalidateReceiver() {
      ready = false;
      offered.clear();
      if (selected) viewGeneration++;
    },
    ready(scope: unknown): boolean {
      const owner = match(scope);
      if (!owner) return false;
      ready = true;
      owner.replay();
      return true;
    },
    async invoke(channel: typeof workbenchDeliveryCalls[number], input: unknown, receiverCurrent: () => boolean) {
      const denied = { ok: false as const, code: 'delivery-project-changed', message: text[mainLocale()].projectChanged };
      if (!receiverCurrent() || !record(input)) return denied;
      const { mcpWorkbench: scope, ...request } = input;
      const owner = match(scope);
      if (!owner || request.projectRoot !== owner.projectRoot) return denied;
      const result = await owner.invoke(channel, request);
      return receiverCurrent() && match(scope) === owner ? result : denied;
    },
    present(owner: McpWorkbenchOwner, channel: CardChannel, payload: unknown): void {
      if (!ready || current() !== owner || !record(payload) || typeof payload.id !== 'string') return;
      if (channel === 'session:operator-expired') {
        if (!offered.delete(payload.id)) return;
      } else {
        if (payload.projectRoot !== owner.projectRoot) return;
        offered.set(payload.id, channel);
      }
      options.presentCard(channel, { ...payload, mcpWorkbench: { projectId: owner.projectId, viewGeneration } satisfies McpWorkbenchScope });
    },
    respond(channel: DecisionChannel, input: unknown) {
      if (!ready || !record(input) || typeof input.id !== 'string' || offered.get(input.id) !== channel) return;
      const owner = match(input.mcpWorkbench);
      if (!owner) return;
      const { mcpWorkbench: _scope, ...decision } = input;
      const result = owner.respond(channel, decision);
      if (result.ok) offered.delete(input.id);
      return result;
    },
  };
}
