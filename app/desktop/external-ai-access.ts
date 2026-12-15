import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { RuntimeKind } from '../../src/common/shared/runtime-shared.ts';
import { isAddress } from './direct-delivery-file-store.ts';
import type { LaunchEndpoint } from './external-ai-launch-protocol.ts';
import { parseContractCall, type ContractCall, type ContractScope } from './shared-contract.ts';

export type ExternalAiRuntime = Exclude<RuntimeKind, 'demo'>;
export type ExternalAiDecisionCall = {
  name: 'ans_decide_task';
  arguments: { taskId: string; approvalId: string; decisionDigest: string; optionId: string; detail?: string };
};
type TaskLookup = { id: string; idType: 'taskId' | 'requestId' };
export type ExternalAiTaskCall =
  | ContractCall
  | { name: 'ans_submit_task'; arguments: { requestId: string; requirement: string } }
  | { name: 'ans_revise_task'; arguments: { taskId: string; requestId: string; revision: string } }
  | { name: 'ans_get_task_status' | 'ans_get_task_result'; arguments: TaskLookup };

export const externalAiFailure = (code: string, message: string) => ({ ok: false as const, code, message });
type ExternalAiReply<T> = { ok: true; value: T } | ReturnType<typeof externalAiFailure>;

export interface ExternalAiSelection {
  decisionAccess?: { id: string; active: () => boolean };
  contractScope?: ContractScope;
  projectRoot: string;
  canonicalRoot: string;
  selectionId: string;
  selectedAt: string;
  identity: string;
}

export type ExternalAiSwitchResult = { ok: true } | ReturnType<typeof externalAiFailure>;

interface AccessOptions {
  currentRoot: () => string | undefined;
  projectVersion: () => number;
  selection: (projectRoot?: string) => ExternalAiSelection | undefined;
  identityMatches: (selection: ExternalAiSelection) => boolean;
  switchProject: (selection: ExternalAiSelection, isGranted: () => boolean) => Promise<ExternalAiSwitchResult>;
  dispatch: (call: ExternalAiTaskCall, selection: ExternalAiSelection, runtime: ExternalAiRuntime) => ExternalAiReply<unknown>;
  decisions?: {
    id: () => string | undefined;
    request: (controller: AbortController, active: () => boolean) => Promise<ExternalAiReply<{ approved: true; projectId: string }>>;
    decide: (call: ExternalAiDecisionCall, selection: ExternalAiSelection, runtime: ExternalAiRuntime) => Promise<ExternalAiReply<unknown>>;
  };
  copyText: (text: string) => void;
  executable: string;
  reportError?: (reason: 'listen' | 'server' | 'clipboard' | 'dispatch') => void;
  launchScope?: { projectId: string; isCurrent: () => boolean; requiresProjectId?: () => boolean };
}

type AccessGrant = {
  selection: ExternalAiSelection;
  runtime: ExternalAiRuntime;
  projectId: string;
  name: string;
};

type Connection = {
  pending: Set<AbortController>;
  token: string;
  server: ReturnType<typeof createServer>;
  ready: Promise<number | undefined>;
  port?: number;
  requiresProjectId: boolean;
};

type AccessState = { enabled: boolean; projectAvailable: boolean; serverEnabled: boolean; authorizedProjectCount: number };

const loopback = '127.0.0.1';
const maxRequestBytes = 256 * 1024;
const launcher = fileURLToPath(new URL('./external-ai-mcp.mjs', import.meta.url));
const unavailable = () => externalAiFailure('access-unavailable', 'External AI access is unavailable.');
const unselected = () => externalAiFailure('project-unselected', 'Open the project using the desktop directory picker.');
const revoked = () => externalAiFailure('access-revoked', 'ANS Studio revoked access before accepting this call.');
export const externalAiProjectChanged = () => externalAiFailure('project-changed', 'The current project or its authorization changed. Refresh the project list before trying again.');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const fields = (value: Record<string, unknown>, ...allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const id = (value: unknown): value is string => typeof value === 'string' && isAddress(value);
const textInput = (value: unknown): value is string => typeof value === 'string' && value.length <= 32_000 && !!value.trim();
const isRuntime = (value: unknown): value is ExternalAiRuntime => value === 'pi' || value === 'claude' || value === 'codex';

function parseDecision(name: unknown, args: Record<string, unknown>): ExternalAiDecisionCall | undefined {
  if (name !== 'ans_decide_task' || !fields(args, 'projectId', 'taskId', 'approvalId', 'decisionDigest', 'optionId', 'detail')) return;
  const { taskId, approvalId, decisionDigest, optionId, detail } = args;
  if (!id(args.projectId) || !id(taskId) || !id(approvalId) || !id(optionId)
    || typeof decisionDigest !== 'string' || !/^[a-f0-9]{64}$/.test(decisionDigest)
    || detail !== undefined && (!textInput(detail) || detail.length > 6_000)) return;
  return { name, arguments: { taskId, approvalId, decisionDigest, optionId, ...(detail !== undefined && { detail }) } };
}

function parseTaskCall(value: unknown): ExternalAiTaskCall | undefined {
  if (!isRecord(value) || !fields(value, 'name', 'arguments') || !isRecord(value.arguments)) return;
  const args = value.arguments;
  if (args.projectId !== undefined && !id(args.projectId)) return;
  const name = value.name;
  switch (name) {
    case 'ans_submit_task':
      if (fields(args, 'requestId', 'requirement', 'projectId') && id(args.requestId) && textInput(args.requirement)) {
        return { name, arguments: { requestId: args.requestId, requirement: args.requirement } };
      }
      return;
    case 'ans_revise_task':
      if (fields(args, 'taskId', 'requestId', 'revision', 'projectId') && id(args.taskId) && id(args.requestId) && textInput(args.revision)) {
        return { name, arguments: { taskId: args.taskId, requestId: args.requestId, revision: args.revision } };
      }
      return;
    case 'ans_get_task_status':
    case 'ans_get_task_result':
      if (fields(args, 'id', 'idType', 'projectId') && id(args.id) && (args.idType === 'taskId' || args.idType === 'requestId')) {
        return { name, arguments: { id: args.id, idType: args.idType } };
      }
      return;
    default: return parseContractCall(name, args);
  }
}

function authorized(request: IncomingMessage, port: number, token: string): boolean {
  const auth = request.headersDistinct.authorization;
  const hosts = request.headersDistinct.host;
  if (request.headersDistinct.origin !== undefined || hosts?.length !== 1 || hosts[0] !== `${loopback}:${port}`
    || auth?.length !== 1 || !/^Bearer [A-Za-z0-9_-]{43}$/.test(auth[0])) return false;
  return timingSafeEqual(Buffer.from(auth[0].slice(7)), Buffer.from(token));
}

function reply(response: ServerResponse, status: number, value: ExternalAiReply<unknown>): void {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
  response.end(JSON.stringify(value));
}

async function requestObject(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Leave the connection open long enough for a rejection response on an over-limit body.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxRequestBytes) return;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return undefined; }
}

export function createExternalAiAccess(options: AccessOptions) {
  const grants = new Map<string, AccessGrant>();
  let connection: Connection | undefined;
  let revision = 0;
  let closed = false;
  const scopeCurrent = () => !options.launchScope || options.launchScope.isCurrent();

  function stopConnection(): void {
    const previous = connection;
    connection = undefined;
    previous?.pending.forEach(controller => controller.abort());
    previous?.server.close();
  }

  function disconnect(): void {
    grants.clear();
    revision++;
    stopConnection();
  }

  function checkScope(incoming: Connection, response: ServerResponse): boolean {
    if (scopeCurrent()) return true;
    if (connection === incoming) disconnect();
    reply(response, 403, revoked());
    return false;
  }

  function prune(): void {
    for (const [projectId, grant] of grants) {
      if (options.identityMatches(grant.selection)) continue;
      grants.delete(projectId);
      revision++;
    }
    if (!grants.size && connection?.port !== undefined) stopConnection();
  }

  function forSelection(selection: ExternalAiSelection | undefined): AccessGrant | undefined {
    return selection && [...grants.values()].find(grant => grant.selection.identity === selection.identity);
  }

  function state(): ExternalAiReply<AccessState> {
    const current = options.selection();
    return { ok: true, value: { enabled: !!forSelection(current), projectAvailable: !!current,
      serverEnabled: !!connection?.port && grants.size > 0, authorizedProjectCount: grants.size } };
  }

  async function handle(request: IncomingMessage, response: ServerResponse, incoming: Connection): Promise<void> {
    if (incoming.port === undefined || !authorized(request, incoming.port, incoming.token)) {
      reply(response, 403, externalAiFailure('access-revoked', 'ANS Studio did not authorize this connection.'));
      return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/task') {
      reply(response, 404, externalAiFailure('route-not-found', 'Unknown ANS Studio endpoint.'));
      return;
    }

    try {
      if (!checkScope(incoming, response)) return;
      prune();
      if (connection !== incoming) {
        reply(response, 403, revoked());
        return;
      }
      // Bind requests before awaiting the body. A slow POST cannot pick up a different project or grant.
      const requestRevision = revision;
      const projectVersion = options.projectVersion();
      const call = await requestObject(request);
      if (!checkScope(incoming, response)) return;
      if (!isRecord(call) || !fields(call, 'name', 'arguments') || !isRecord(call.arguments)) {
        reply(response, 400, externalAiFailure('invalid-arguments', 'The requested tool or its arguments are invalid.'));
        return;
      }
      prune();
      if (connection !== incoming) {
        reply(response, 403, revoked());
        return;
      }
      const args = call.arguments;
      const invalid = () => reply(response, 400, externalAiFailure('invalid-arguments', 'The requested tool or its arguments are invalid.'));
      const current = () => !response.destroyed && connection === incoming && revision === requestRevision
        && options.projectVersion() === projectVersion && scopeCurrent();
      if (call.name === 'ans_list_projects') {
        if (!fields(args)) return invalid();
        const projects = [...grants.values()].map(({ projectId, name }) => ({ projectId, name }));
        reply(response, 200, { ok: true, value: { projects, currentProjectId: forSelection(options.selection())?.projectId ?? null } });
        return;
      }
      if (call.name === 'ans_switch_project') {
        if (!fields(args, 'projectId') || !id(args.projectId)) return invalid();
        const grant = grants.get(args.projectId);
        if (!grant) {
          reply(response, 200, externalAiFailure('project-not-authorized', 'Choose an authorized project ID from ans_list_projects.'));
          return;
        }
        if (!current()) {
          reply(response, 200, externalAiProjectChanged());
          return;
        }
        const result = options.launchScope ? { ok: true as const } : await options.switchProject(grant.selection, () => {
          prune();
          return current() && grants.get(grant.projectId) === grant;
        });
        reply(response, 200, result.ok ? { ok: true, value: { projectId: grant.projectId, name: grant.name } } : result);
        return;
      }

      const requestAccess = call.name === 'ans_request_decision_access';
      const decision = parseDecision(call.name, args);
      const task = parseTaskCall(call);
      if (requestAccess ? !fields(args, 'projectId') || !id(args.projectId) : !task && !decision) return invalid();
      const decisions = options.launchScope && options.decisions;
      if ((requestAccess || decision) && (!decisions || args.projectId !== options.launchScope?.projectId || !current())) {
        reply(response, 403, revoked());
        return;
      }
      if (task && args.projectId === undefined && (options.launchScope?.requiresProjectId?.()
        || incoming.requiresProjectId && (task.name === 'ans_submit_task' || task.name === 'ans_revise_task'))) {
        reply(response, 200, externalAiFailure('project-id-required', 'Pass the current project ID from ans_list_projects.'));
        return;
      }
      if (!current()) {
        reply(response, 200, externalAiProjectChanged());
        return;
      }
      const selection = options.selection();
      const grant = forSelection(selection);
      if (args.projectId !== undefined && args.projectId !== grant?.projectId) {
        reply(response, 200, externalAiProjectChanged());
        return;
      }
      if (!selection || !grant) {
        reply(response, 200, unselected());
        return;
      }
      // A grant belongs to the service, but each invocation is also fenced by its own live socket and selection.
      const active = () => current() && !request.socket.destroyed && !response.writableEnded
        && grants.get(grant.projectId) === grant && options.selection()?.selectionId === selection.selectionId
        && options.identityMatches(selection);
      if (requestAccess && decisions) {
        const controller = new AbortController();
        const abort = () => controller.abort();
        incoming.pending.add(controller);
        response.once('close', abort);
        try {
          const result = await decisions.request(controller, active);
          if (!response.destroyed) reply(response, 200, result);
        } finally {
          response.off('close', abort);
          incoming.pending.delete(controller);
        }
        return;
      }
      const accessId = decisions && args.projectId === grant.projectId && (decision || task?.name === 'ans_get_task_status') && decisions.id();
      const decisionAccess = accessId ? { id: accessId, active: () => decisions?.id() === accessId && active() } : undefined;
      if (decision && decisions) {
        if (!decisionAccess) {
          reply(response, 200, externalAiFailure('decision-access-required', 'Request decision access for this project and refresh task status.'));
          return;
        }
        const result = decisionAccess.active()
          ? await decisions.decide(decision, { ...selection, decisionAccess }, grant.runtime) : revoked();
        if (!response.destroyed) reply(response, 200, result);
        return;
      }
      if (!task) return invalid();
      reply(response, 200, options.dispatch(task, { ...selection, decisionAccess }, grant.runtime));
    } catch {
      options.reportError?.('dispatch');
      if (!response.headersSent && !response.destroyed) reply(response, 500, unavailable());
    }
  }

  function startConnection(): Connection {
    const server = createServer({ maxHeaderSize: 8 * 1024, headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 1_000 });
    const ready = new Promise<number | undefined>(resolve => {
      server.on('error', () => {
        options.reportError?.(incoming.port === undefined ? 'listen' : 'server');
        if (connection === incoming) {
          grants.clear();
          revision++;
          stopConnection();
        }
        resolve(undefined);
      });
      server.once('close', () => resolve(undefined));
      server.listen(0, loopback, () => {
        const bound = server.address();
        if (connection !== incoming || !bound || typeof bound === 'string') {
          server.close();
          resolve(undefined);
        } else resolve(bound.port);
      });
    });
    const incoming: Connection = { server, ready, pending: new Set(), token: randomBytes(32).toString('base64url'), requiresProjectId: false };
    connection = incoming;
    server.on('request', (request, response) => { void handle(request, response, incoming); });
    return incoming;
  }

  async function enable(selection: ExternalAiSelection, runtime: ExternalAiRuntime, isCurrent: () => boolean): Promise<ExternalAiReply<AccessState>> {
    if (forSelection(selection)) return state();
    const incoming = connection ?? startConnection();
    const requestRevision = revision;
    const projectVersion = options.projectVersion();
    const port = incoming.port ?? await incoming.ready;
    if (closed || connection !== incoming || port === undefined) return unavailable();
    const current = options.selection();
    if (!isCurrent() || options.projectVersion() !== projectVersion || current?.selectionId !== selection.selectionId
      || current.identity !== selection.identity) {
      if (!grants.size) stopConnection();
      return unselected();
    }
    if (requestRevision !== revision) return forSelection(current) ? state() : externalAiProjectChanged();
    incoming.port = port;
    if (grants.size > 0) incoming.requiresProjectId = true;
    const projectId = options.launchScope?.projectId ?? randomUUID();
    grants.set(projectId, { selection, runtime, projectId, name: path.basename(selection.canonicalRoot) || 'Project' });
    revision++;
    return state();
  }

  return {
    async openLaunch(selection: ExternalAiSelection, runtime: ExternalAiRuntime): Promise<LaunchEndpoint | undefined> {
      if (!options.launchScope || closed || !scopeCurrent()) return;
      const result = await enable(selection, runtime, scopeCurrent);
      if (result.ok && connection?.port && scopeCurrent()) return { port: connection.port, token: connection.token };
    },
    syncSelection() { prune(); },
    disconnect,
    close() { closed = true; disconnect(); },
    async request(input: unknown, runtimeFallback: ExternalAiRuntime, isCurrent: () => boolean): Promise<ExternalAiReply<AccessState>> {
      if (closed || !isCurrent()) return unavailable();
      if (!isRecord(input) || !fields(input, 'action', 'projectRoot', 'runtime')
        || input.projectRoot !== undefined && (typeof input.projectRoot !== 'string' || !input.projectRoot)
        || input.runtime !== undefined && !isRuntime(input.runtime)) {
        return externalAiFailure('invalid-request', 'Invalid external AI access request.');
      }
      prune();
      if (input.projectRoot !== undefined && input.projectRoot !== options.currentRoot()) return unselected();
      switch (input.action) {
        case 'status': return state();
        case 'disable': {
          const selection = options.selection();
          if (!selection || input.projectRoot === undefined) return unselected();
          const grant = forSelection(selection);
          if (grant) grants.delete(grant.projectId);
          revision++;
          if (!grants.size) stopConnection();
          return state();
        }
        case 'enable': {
          const selection = options.selection();
          return selection && input.projectRoot !== undefined ? enable(selection, input.runtime ?? runtimeFallback, isCurrent) : unselected();
        }
        case 'copy':
          if (!connection?.port || !grants.size) return externalAiFailure('access-disabled', 'Enable external AI access before copying the configuration.');
          try {
            options.copyText(JSON.stringify({ mcpServers: { 'ans-studio': { command: options.executable, args: [launcher],
              env: { ELECTRON_RUN_AS_NODE: '1', ANS_MCP_PORT: String(connection.port), ANS_MCP_TOKEN: connection.token } } } }, null, 2));
          } catch {
            options.reportError?.('clipboard');
            return externalAiFailure('clipboard-unavailable', 'Could not copy the external AI configuration.');
          }
          return state();
        default: return externalAiFailure('invalid-request', 'Invalid external AI access action.');
      }
    },
  };
}

export function createExternalAiLaunchEndpoint(options: AccessOptions, selection: ExternalAiSelection, runtime: ExternalAiRuntime,
  projectId: string, isCurrent: () => boolean, requiresProjectId?: () => boolean) {
  const access = createExternalAiAccess({ ...options, launchScope: { projectId, isCurrent, requiresProjectId } });
  return { open: () => access.openLaunch(selection, runtime), close: access.close };
}
