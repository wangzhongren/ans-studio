import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import type { RuntimeKind } from '../../src/common/shared/runtime-shared.ts';
import { isAddress } from './direct-delivery-file-store.ts';

export type ExternalAiRuntime = Exclude<RuntimeKind, 'demo'>;
type TaskLookup = { id: string; idType: 'taskId' | 'requestId' };
export type ExternalAiTaskCall =
  | { name: 'ans_submit_task'; arguments: { requestId: string; requirement: string } }
  | { name: 'ans_revise_task'; arguments: { taskId: string; requestId: string; revision: string } }
  | { name: 'ans_get_task_status' | 'ans_get_task_result'; arguments: TaskLookup };

export const externalAiFailure = (code: string, message: string) => ({ ok: false as const, code, message });
type ExternalAiReply<T> = { ok: true; value: T } | ReturnType<typeof externalAiFailure>;

export interface ExternalAiSelection {
  projectRoot: string;
  selectionId: string;
  identity: string;
}

interface AccessOptions {
  selection: (projectRoot: string) => ExternalAiSelection | undefined;
  dispatch: (call: ExternalAiTaskCall, selection: ExternalAiSelection, runtime: ExternalAiRuntime) => ExternalAiReply<unknown>;
  copyText: (text: string) => void;
  executable: string;
  reportError?: (reason: 'listen' | 'server' | 'clipboard' | 'dispatch') => void;
}

type AccessGrant = {
  selection: ExternalAiSelection;
  runtime: ExternalAiRuntime;
  token: string;
  server: ReturnType<typeof createServer>;
  port?: number;
};

const loopback = '127.0.0.1';
const maxRequestBytes = 256 * 1024;
const launcher = fileURLToPath(new URL('./external-ai-mcp.mjs', import.meta.url));
const unavailable = () => externalAiFailure('access-unavailable', 'External AI access is unavailable.');
const unselected = () => externalAiFailure('project-unselected', 'Open the project using the desktop directory picker.');
const state = (enabled: boolean) => ({ ok: true as const, value: { enabled } });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const fields = (value: Record<string, unknown>, ...allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const id = (value: unknown): value is string => typeof value === 'string' && isAddress(value);
const textInput = (value: unknown): value is string => typeof value === 'string' && value.length <= 32_000 && !!value.trim();
const isRuntime = (value: unknown): value is ExternalAiRuntime => value === 'pi' || value === 'claude' || value === 'codex';

function parseTaskCall(value: unknown): ExternalAiTaskCall | undefined {
  if (!isRecord(value) || !fields(value, 'name', 'arguments') || !isRecord(value.arguments)) return;
  const args = value.arguments;
  const name = value.name;
  switch (name) {
    case 'ans_submit_task':
      if (fields(args, 'requestId', 'requirement') && id(args.requestId) && textInput(args.requirement)) {
        return { name, arguments: { requestId: args.requestId, requirement: args.requirement } };
      }
      return;
    case 'ans_revise_task':
      if (fields(args, 'taskId', 'requestId', 'revision') && id(args.taskId) && id(args.requestId) && textInput(args.revision)) {
        return { name, arguments: { taskId: args.taskId, requestId: args.requestId, revision: args.revision } };
      }
      return;
    case 'ans_get_task_status':
    case 'ans_get_task_result':
      if (fields(args, 'id', 'idType') && id(args.id) && (args.idType === 'taskId' || args.idType === 'requestId')) {
        return { name, arguments: { id: args.id, idType: args.idType } };
      }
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
  let grant: AccessGrant | undefined;
  let closed = false;

  function revoke(): void {
    const previous = grant;
    grant = undefined;
    previous?.server.close();
  }

  function checkedGrant(): AccessGrant | undefined {
    if (!grant) return;
    const { projectRoot, identity, selectionId } = grant.selection;
    const current = options.selection(projectRoot);
    if (!current || current.identity !== identity || current.selectionId !== selectionId) {
      revoke();
      return;
    }
    return grant;
  }

  async function handle(request: IncomingMessage, response: ServerResponse, incoming: AccessGrant): Promise<void> {
    if (incoming.port === undefined || !authorized(request, incoming.port, incoming.token)) {
      reply(response, 403, externalAiFailure('access-revoked', 'ANS Studio did not authorize this connection.'));
      return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/task') {
      reply(response, 404, externalAiFailure('route-not-found', 'Unknown ANS Studio endpoint.'));
      return;
    }
    try {
      if (checkedGrant() !== incoming) {
        reply(response, 403, externalAiFailure('access-revoked', 'ANS Studio revoked access before accepting this call.'));
        return;
      }
      const call = parseTaskCall(await requestObject(request));
      if (!call) {
        reply(response, 400, externalAiFailure('invalid-arguments', 'The requested task tool or its arguments are invalid.'));
        return;
      }
      if (checkedGrant() !== incoming) {
        reply(response, 403, externalAiFailure('access-revoked', 'ANS Studio revoked access before accepting this call.'));
        return;
      }
      reply(response, 200, options.dispatch(call, incoming.selection, incoming.runtime));
    } catch {
      options.reportError?.('dispatch');
      if (!response.headersSent && !response.destroyed) reply(response, 500, unavailable());
    }
  }

  async function enable(selection: ExternalAiSelection, runtime: ExternalAiRuntime, isCurrent: () => boolean) {
    revoke();
    const server = createServer({ maxHeaderSize: 8 * 1024, headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 1_000 });
    const incoming: AccessGrant = { selection, runtime, server, token: randomBytes(32).toString('base64url') };
    grant = incoming;
    server.on('request', (request, response) => { void handle(request, response, incoming); });
    const port = await new Promise<number | undefined>(resolve => {
      server.on('error', () => {
        options.reportError?.(incoming.port === undefined ? 'listen' : 'server');
        if (grant === incoming) revoke();
        resolve(undefined);
      });
      server.once('close', () => resolve(undefined));
      server.listen(0, loopback, () => {
        const bound = server.address();
        if (grant !== incoming || !bound || typeof bound === 'string') {
          server.close();
          resolve(undefined);
        } else resolve(bound.port);
      });
    });
    if (port === undefined) return unavailable();
    if (!isCurrent() || checkedGrant() !== incoming) {
      if (grant === incoming) revoke();
      return unselected();
    }
    incoming.port = port;
    return state(true);
  }

  return {
    syncSelection() { checkedGrant(); },
    close() { closed = true; revoke(); },
    async request(input: unknown, runtimeFallback: ExternalAiRuntime, isCurrent: () => boolean): Promise<ExternalAiReply<{ enabled: boolean }>> {
      if (closed || !isCurrent()) return unavailable();
      if (!isRecord(input) || !fields(input, 'action', 'projectRoot', 'runtime') || typeof input.projectRoot !== 'string'
        || !input.projectRoot || input.runtime !== undefined && !isRuntime(input.runtime)) {
        return externalAiFailure('invalid-request', 'Invalid external AI access request.');
      }
      const existing = checkedGrant();
      const selection = options.selection(input.projectRoot);
      if (!selection) return unselected();
      const enabled = existing?.port !== undefined;
      switch (input.action) {
        case 'status': return state(enabled);
        case 'disable': revoke(); return state(false);
        case 'enable':
          return enabled ? state(true) : enable(selection, input.runtime ?? runtimeFallback, isCurrent);
        case 'copy':
          if (!existing?.port) return externalAiFailure('access-disabled', 'Enable external AI access before copying the configuration.');
          try {
            options.copyText(JSON.stringify({ mcpServers: { 'ans-studio': { command: options.executable, args: [launcher],
              env: { ELECTRON_RUN_AS_NODE: '1', ANS_MCP_PORT: String(existing.port), ANS_MCP_TOKEN: existing.token } } } }, null, 2));
          } catch {
            options.reportError?.('clipboard');
            return externalAiFailure('clipboard-unavailable', 'Could not copy the external AI configuration.');
          }
          return state(true);
        default: return externalAiFailure('invalid-request', 'Invalid external AI access action.');
      }
    },
  };
}
