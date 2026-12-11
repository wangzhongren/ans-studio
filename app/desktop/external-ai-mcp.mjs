// This entry point runs as Node with the bundled Electron executable.
import { createServer, request } from 'node:http';
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import { cleanExpiredLaunchRequests, cleanMcpEnvironment, externalAiWorkspaceIdentity, launchArgumentPrefix, launchCredential, launchDigest, launchInstallation, launchPublicKey,
  launchLoopback, launchRequestLifetime, launchRequestPath, openLaunchEndpoint, privateLaunchDirectory, randomLaunchCredential,
  readLaunchRegistry, safeLaunchEqual, signLaunchRequest } from './external-ai-launch-protocol.ts';

const identifier = { type: 'string', pattern: '^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$' };
const taskText = { type: 'string', minLength: 1, maxLength: 32_000 };
const lookup = { id: identifier, idType: { type: 'string', enum: ['taskId', 'requestId'] } };
const tools = [
  tool('ans_list_projects', 'List the projects authorized in the ANS Studio window and identify its current authorized project.', {}, true),
  tool('ans_switch_project', 'Switch the ANS Studio window to a project ID from ans_list_projects. An open work order blocks switching.',
    { projectId: identifier }),
  tool('ans_submit_task', 'Submit a requirement for the project authorized in ANS Studio. Reuse the same requestId for retries.',
    { requestId: identifier, requirement: taskText }),
  tool('ans_get_task_status', 'Get the current status, blocker, or pending desktop decision using an exact identifier.', lookup, true),
  tool('ans_revise_task', 'Submit a requirement revision for an existing task. Reuse the same requestId for retries.',
    { taskId: identifier, requestId: identifier, revision: taskText }),
  tool('ans_get_task_result', 'Get available verification evidence and the formal result after delivery using an exact identifier.', lookup, true),
];

function tool(name, description, properties, readOnlyHint = false) {
  const task = name !== 'ans_list_projects' && name !== 'ans_switch_project';
  if (name === 'ans_submit_task' || name === 'ans_revise_task') {
    description += ' The current project ID is required once this connection has authorized multiple projects.';
  } else if (task) {
    description += ' Pass a project ID to require that project to be current.';
  }
  return { name, description, inputSchema: { type: 'object', properties: task ? { ...properties, projectId: identifier } : properties,
    required: Object.keys(properties), additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false } };
}

const portText = process.env.ANS_MCP_PORT ?? '';
const port = /^[1-9]\d{0,4}$/.test(portText) ? Number(portText) : 0;
const token = process.env.ANS_MCP_TOKEN ?? '';
const validConfiguration = port > 0 && port <= 65535 && /^[A-Za-z0-9_-]{43}$/.test(token);
const launchMode = Object.keys(process.env).some(key => /^ANS_MCP_LAUNCH_/i.test(key));
const launchConfig = { profile: process.env.ANS_MCP_LAUNCH_PROFILE, id: process.env.ANS_MCP_LAUNCH_ID, secret: process.env.ANS_MCP_LAUNCH_SECRET };
for (const key of Object.keys(process.env)) if (/^ANS_MCP_/i.test(key)) delete process.env[key];
const unavailable = { ok: false, code: 'access-unavailable', message: 'Enable external AI access in ANS Studio and copy its current configuration.' };
const maxResponseBytes = 16 * 1024 * 1024;

let currentEndpoint;
let openingEndpoint;
const stdioLifetime = new AbortController();
process.stdin.once('end', () => stdioLifetime.abort());

async function launchDesktop() {
  const { profile, id, secret } = launchConfig;
  if (stdioLifetime.signal.aborted || process.platform !== 'win32' || !process.versions.electron
    || !profile || !launchCredential.test(id ?? '') || !launchCredential.test(secret ?? '')) return;
  const executable = realpathSync(process.execPath);
  const ownBridge = realpathSync(fileURLToPath(import.meta.url));
  const packagedBridge = realpathSync(path.join(path.dirname(executable), 'resources', 'app', 'app', 'desktop', 'external-ai-mcp.mjs'));
  if (ownBridge.toLowerCase() !== packagedBridge.toLowerCase()) return;
  const directory = privateLaunchDirectory(profile);
  const installation = launchInstallation(executable, profile);
  const grant = readLaunchRegistry(directory, installation).grants.find(item => item.id === id);
  if (!grant?.secretHash || !safeLaunchEqual(grant.secretHash, launchDigest(secret)) || grant.publicKey !== launchPublicKey(secret)
    || externalAiWorkspaceIdentity(grant.projectRoot)?.identity !== grant.identity) return;
  cleanExpiredLaunchRequests(directory);

  const callbackToken = randomLaunchCredential();
  const nonce = randomLaunchCredential();
  const launchFile = launchRequestPath(directory, nonce);
  const expires = Date.now() + launchRequestLifetime;
  const launch = { id, nonce, callbackToken, expires };
  const listener = createServer({ maxHeaderSize: 4096, headersTimeout: 3_000, requestTimeout: 3_000, connectionsCheckingInterval: 1_000 });
  let timer;
  let finish;
  let completed = false;
  const cancel = () => finish(undefined);
  try {
    const result = new Promise(resolve => { finish = resolve; });
    stdioLifetime.signal.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => finish(undefined), launchRequestLifetime);
    listener.on('error', () => finish(undefined));
    listener.on('request', async (incoming, response) => {
      try {
        const bound = listener.address();
        const headers = incoming.headersDistinct;
        if (incoming.method !== 'POST' || incoming.url !== '/v1/launch' || headers.origin !== undefined
          || !bound || typeof bound === 'string' || headers.host?.length !== 1 || headers.host[0] !== `${launchLoopback}:${bound.port}`
          || completed || stdioLifetime.signal.aborted || Date.now() >= expires) {
          response.writeHead(403, { Connection: 'close' }).end();
          return;
        }
        let payload = '';
        for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
          payload += chunk.toString('utf8');
          if (Buffer.byteLength(payload) > 1024) break;
        }
        const opened = Buffer.byteLength(payload) <= 1024 && !completed && !stdioLifetime.signal.aborted && Date.now() < expires
          ? openLaunchEndpoint(JSON.parse(payload), launch) : undefined;
        if (!opened) { response.writeHead(400, { Connection: 'close' }).end(); return; }
        completed = true;
        response.writeHead(204, { Connection: 'close', 'Cache-Control': 'no-store', 'X-ANS-Launch-Ack': opened.acknowledgement })
          .end(() => finish(opened.endpoint));
      } catch { if (!response.destroyed) response.writeHead(400, { Connection: 'close' }).end(); }
    });
    const callbackPort = await new Promise(resolve => {
      listener.once('error', () => resolve(undefined));
      listener.listen(0, launchLoopback, () => resolve(listener.address()?.port));
    });
    if (!callbackPort || stdioLifetime.signal.aborted) return;
    const handoff = signLaunchRequest({ ...launch, port: callbackPort }, installation, secret);
    await atomicWrite(launchFile, JSON.stringify(handoff), { mode: 0o600, signal: stdioLifetime.signal });
    if (Date.now() >= expires || stdioLifetime.signal.aborted) return;
    const child = spawn(executable, [`${launchArgumentPrefix}${nonce}`], {
      cwd: path.dirname(executable), detached: true, stdio: 'ignore', windowsHide: false, env: cleanMcpEnvironment(process.env),
    });
    child.on('error', () => finish(undefined));
    child.unref();
    return await result;
  } finally {
    stdioLifetime.signal.removeEventListener('abort', cancel);
    clearTimeout(timer);
    listener.close();
    listener.closeAllConnections();
    await unlink(launchFile).catch(() => {});
  }
}

function endpoint() {
  if (currentEndpoint?.expires > Date.now()) return Promise.resolve(currentEndpoint);
  openingEndpoint ??= launchDesktop().catch(() => undefined).then(value => { currentEndpoint = value; return value; })
    .finally(() => { openingEndpoint = undefined; });
  return openingEndpoint;
}

function callEndpoint({ port, token }, body) {
  return new Promise(resolve => {
    const lost = () => resolve({ value: unavailable, lost: true });
    const call = request({ hostname: launchLoopback, port, method: 'POST', path: '/v1/task', agent: false,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
    response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxResponseBytes) {
          resolve({ value: { ok: false, code: 'result-too-large', message: 'The result exceeds the MCP response limit. View the complete result in ANS Studio.' } });
          response.destroy();
        }
        else chunks.push(chunk);
      });
      response.on('error', lost);
      response.on('aborted', lost);
      response.on('end', () => {
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve({ value: reply && typeof reply.ok === 'boolean' ? reply : unavailable });
        } catch { lost(); }
      });
    });
    call.setTimeout(10_000, () => call.destroy());
    call.on('error', error => resolve({ value: unavailable, lost: true, refused: error.code === 'ECONNREFUSED' }));
    call.end(body);
  });
}

async function callDesktop(name, args) {
  const body = JSON.stringify({ name, arguments: args });
  if (Buffer.byteLength(body) > 256 * 1024) return invalidArguments;
  if (!launchMode) return validConfiguration ? (await callEndpoint({ port, token }, body)).value : unavailable;
  const active = await endpoint();
  if (!active) return unavailable;
  const result = await callEndpoint(active, body);
  if (result.lost && currentEndpoint === active) currentEndpoint = undefined;
  // ECONNREFUSED happens before the tool is sent. An interrupted in-flight call may already have committed.
  if (!result.refused) return result.value;
  const replacement = await endpoint();
  if (!replacement) return unavailable;
  const retried = await callEndpoint(replacement, body);
  if (retried.lost && currentEndpoint === replacement) currentEndpoint = undefined;
  return retried.value;
}

const invalidArguments = { ok: false, code: 'invalid-arguments', message: 'The requested task tool or its arguments are invalid.' };
const server = new Server({ name: 'ans-studio', version: '1.0.0' }, { capabilities: { tools: {} } });
server.onclose = () => stdioLifetime.abort();
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const value = tools.some(tool => tool.name === params.name)
    ? await callDesktop(params.name, params.arguments ?? {}) : invalidArguments;
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok ? {} : { isError: true }) };
});
await server.connect(new StdioServerTransport());
