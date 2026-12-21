// This entry point runs as Node with the bundled Electron executable.
import { createServer, request } from 'node:http';
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import { cleanExpiredLaunchRequests, cleanMcpEnvironment, externalAiWorkspaceIdentity, isExternalAiLaunchPlatform, isLaunchRuntime, isProjectApprovalDirectory,
  launchArgumentPrefix, launchCredential, launchDigest, launchInstallation, launchProjectId, launchProjectListCallbackLimit, launchPublicKey,
  launchLoopback, launchRequestLifetime, launchRequestPath, openLaunchEndpoint, openLaunchProjects, openProjectApprovalDecision,
  packagedLaunchBridgePath, privateLaunchDirectory, randomLaunchCredential, readExternalAiMode, readLaunchRegistryWithRetry, safeLaunchEqual, sameLaunchPath, signLaunchRequest,
  signClientLaunchRequest, signProjectApprovalRequest } from './external-ai-launch-protocol.ts';

const portText = process.env.ANS_MCP_PORT ?? '';
const port = /^[1-9]\d{0,4}$/.test(portText) ? Number(portText) : 0;
const token = process.env.ANS_MCP_TOKEN ?? '';
const validConfiguration = port > 0 && port <= 65535 && /^[A-Za-z0-9_-]{43}$/.test(token);
const launchMode = Object.keys(process.env).some(key => /^ANS_MCP_LAUNCH_/i.test(key));
const invitationMode = process.env.ANS_MCP_LAUNCH_INVITATION === '1';
const clientMode = !invitationMode && process.env.ANS_MCP_LAUNCH_CLIENT === '1';
const launchConfig = { profile: process.env.ANS_MCP_LAUNCH_PROFILE, id: process.env.ANS_MCP_LAUNCH_ID, secret: process.env.ANS_MCP_LAUNCH_SECRET };
for (const key of Object.keys(process.env)) if (/^ANS_MCP_/i.test(key)) delete process.env[key];

const identifierPattern = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$/;
const identifier = { type: 'string', pattern: identifierPattern.source };
const validIdentifier = value => typeof value === 'string' && identifierPattern.test(value);
const taskText = { type: 'string', minLength: 1, maxLength: 32_000 };
const lookup = { id: identifier, idType: { type: 'string', enum: ['taskId', 'requestId'] } };
const contractKey = { projectId: identifier, contractId: identifier };
const contractVersion = { ...contractKey, version: identifier };
const decisionDigest = /^[a-f0-9]{64}$/;
const requestDecision = tool('ans_request_decision_access',
  'Optional compatibility check for an authorized project. Returns approved and projectId without prompting, granting access or choosing an option.',
  { projectId: identifier }, true);
const decideTask = tool('ans_decide_task',
  'Choose one currently offered option after reading ans_get_task_status and checking evidence with ans_get_task_result. Use the exact projectId, taskId, approvalId and decisionDigest. Refresh status after any conflict. Delivery requires delivered status.',
  { projectId: identifier, taskId: identifier, approvalId: identifier, decisionDigest: { type: 'string', pattern: decisionDigest.source }, optionId: identifier });
decideTask.inputSchema.properties.detail = { type: 'string', minLength: 1, maxLength: 6_000, description: 'Explanation required for some options.' };
decideTask.annotations.destructiveHint = true;
decideTask.annotations.idempotentHint = false;
const publish = tool('ans_publish_contract', 'Publish immutable read-only business data from its original project. Maximum 64 KiB of canonical JSON.',
  { ...contractVersion, body: { type: 'string', minLength: 1, maxLength: 65536 } });
Object.assign(publish.inputSchema.properties, { schema: { type: 'object' }, examples: { type: 'array' }, cases: { type: 'array' } });
const contractTools = [
  publish,
  tool('ans_bind_contract', 'Bind the exact published version and SHA-256 for new tasks only.',
    { ...contractVersion, digest: { type: 'string', pattern: '^[a-f0-9]{64}$' } }),
  tool('ans_request_change', 'Request a change to the bound version without changing any binding.',
    { ...contractVersion, requestId: identifier, reason: taskText }),
  tool('ans_get_contract_status', 'Check the binding, latest version, requests and task acceptance for this project.', contractKey, true),
];
const tools = [
  tool('ans_list_projects', clientMode
    ? 'List projects authorized for this MCP configuration and identify the current project for this connection.'
    : 'List the projects authorized in the ANS Studio window and identify its current authorized project.', {}, true),
  tool('ans_switch_project', clientMode
    ? 'Select a project for this MCP connection using an ID from ans_list_projects. Task tools still require a project ID with multiple projects.'
    : 'Switch the ANS Studio window to a project ID from ans_list_projects. An open work order blocks switching.',
    { projectId: identifier }),
  tool('ans_submit_task', 'Submit a requirement for the project authorized in ANS Studio. Reuse the same requestId for retries.',
    { requestId: identifier, requirement: taskText }),
  tool('ans_get_task_status', 'Get the current status, blocker, or pending desktop decision using an exact identifier.'
    + (clientMode ? ' Include projectId to read delegated options and decisionDigest for an authorized project.' : ''), lookup, true),
  tool('ans_revise_task', 'Submit a requirement revision for an existing task. Reuse the same requestId for retries.',
    { taskId: identifier, requestId: identifier, revision: taskText }),
  tool('ans_get_task_result', 'Get available verification evidence and the formal result after delivery using an exact identifier.', lookup, true),
  ...clientMode ? [...contractTools, requestDecision, decideTask] : [],
];
const projectApprovalTool = {
  name: 'ans_request_project_access',
  description: clientMode
    ? 'Ask once for access to a local folder, including contract, revision, issue and post-acceptance delivery decisions. Commands need separate approval. Use the returned projectId directly with ans_get_task_status.'
    : 'Ask the local user to approve one existing local folder in a native ANS Studio dialog. This configuration binds only to that project after approval.',
  inputSchema: { type: 'object', properties: {
    directory: { type: 'string', description: 'Absolute local directory on the ANS Studio host', maxLength: 1024 },
    runtime: { type: 'string', enum: ['claude', 'pi', 'codex'] },
  }, required: ['directory'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

function tool(name, description, properties, readOnlyHint = false) {
  const task = name !== 'ans_list_projects' && !properties.projectId;
  if (clientMode && task) {
    description += ' Pass its projectId when two or more projects are authorized.';
  } else if (name === 'ans_submit_task' || name === 'ans_revise_task') {
    description += ' The current project ID is required once this connection has authorized multiple projects.';
  } else if (task) {
    description += ' Pass a project ID to require that project to be current.';
  }
  return { name, description, inputSchema: { type: 'object', properties: task ? { ...properties, projectId: identifier } : properties,
    required: Object.keys(properties), additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false } };
}

const unavailable = { ok: false, code: 'access-unavailable', message: 'Enable external AI access in ANS Studio and copy its current configuration.' };
const projectNotAuthorized = { ok: false, code: 'project-not-authorized', message: 'Choose an authorized project ID from ans_list_projects.' };
const maxResponseBytes = 16 * 1024 * 1024;

const endpoints = new Map();
let currentProjectId = null;
const stdioLifetime = new AbortController();
process.stdin.once('end', () => stdioLifetime.abort());
const matchesCredential = item => item?.secretHash && launchCredential.test(launchConfig.secret ?? '')
  && safeLaunchEqual(item.secretHash, launchDigest(launchConfig.secret)) && item.publicKey === launchPublicKey(launchConfig.secret);
const clientMatches = registry => matchesCredential(registry.clients?.find(item => item.id === launchConfig.id));

function clientGrants(registry) {
  return registry.grants.filter(item => {
    if (item.clientId !== launchConfig.id) return false;
    try { return externalAiWorkspaceIdentity(item.projectRoot)?.identity === item.identity; }
    catch { return false; }
  });
}

function launchContext() {
  const { profile, id, secret } = launchConfig;
  if (!isExternalAiLaunchPlatform() || !process.versions.electron || !profile || !launchCredential.test(id ?? '') || !launchCredential.test(secret ?? '')) return;
  const executable = realpathSync(process.execPath);
  const packagedBridge = packagedLaunchBridgePath(executable);
  if (!packagedBridge || !sameLaunchPath(realpathSync(fileURLToPath(import.meta.url)), realpathSync(packagedBridge))) return;
  return { executable, directory: privateLaunchDirectory(profile), installation: launchInstallation(executable, profile) };
}

async function launchDesktop({ approval, projectId, signal } = {}) {
  const { id, secret } = launchConfig;
  const stopped = () => stdioLifetime.signal.aborted || signal?.aborted;
  const context = stopped() ? undefined : launchContext();
  if (!context || readExternalAiMode(context.directory, context.installation) === 'paused') return;
  const { executable, directory, installation } = context;
  const requestSignal = signal ? AbortSignal.any([signal, stdioLifetime.signal]) : stdioLifetime.signal;
  const registry = await readLaunchRegistryWithRetry(directory, installation, requestSignal);
  if (!registry || stopped() || readExternalAiMode(directory, installation) === 'paused') return;
  const listing = clientMode && projectId === null;
  if (clientMode) {
    if (!clientMatches(registry)) return;
    if (!approval && !listing && !clientGrants(registry).some(grant => launchProjectId(grant.id) === projectId)) return;
  } else {
    const grant = registry.grants.find(item => item.id === id);
    if (approval) {
      if (grant) return matchesCredential(grant) ? { decision: 'already-authorized' } : undefined;
      const invite = registry.invitations?.find(item => item.id === id);
      if (!matchesCredential(invite) || invite.expires <= Date.now()) return;
    } else if (!matchesCredential(grant) || externalAiWorkspaceIdentity(grant.projectRoot)?.identity !== grant.identity) return;
  }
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
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => finish(undefined), launchRequestLifetime);
    listener.on('error', () => finish(undefined));
    listener.on('request', async (incoming, response) => {
      try {
        const bound = listener.address();
        const headers = incoming.headersDistinct;
        if (incoming.method !== 'POST' || incoming.url !== '/v1/launch' || headers.origin !== undefined
          || !bound || typeof bound === 'string' || headers.host?.length !== 1 || headers.host[0] !== `${launchLoopback}:${bound.port}`
          || completed || stopped() || Date.now() >= expires) {
          response.writeHead(403, { Connection: 'close' }).end();
          return;
        }
        const limit = listing ? launchProjectListCallbackLimit : 1024;
        const chunks = [];
        let size = 0;
        for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > limit) break;
          chunks.push(chunk);
        }
        const open = listing ? openLaunchProjects : approval ? openProjectApprovalDecision : openLaunchEndpoint;
        if (size > limit || completed || stopped() || Date.now() >= expires) {
          response.writeHead(400, { Connection: 'close' }).end();
          return;
        }
        const sealed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        let opened = open(sealed, launch);
        if (!opened && !approval) {
          const rejected = openProjectApprovalDecision(sealed, launch);
          if (rejected?.decision === 'unavailable') opened = rejected;
        }
        if (!opened) { response.writeHead(400, { Connection: 'close' }).end(); return; }
        completed = true;
        response.writeHead(204, { Connection: 'close', 'Cache-Control': 'no-store', 'X-ANS-Launch-Ack': opened.acknowledgement })
          .end(() => finish(listing ? opened.projects : approval ? { decision: opened.decision, projectId: opened.projectId } : opened.endpoint));
      } catch { if (!response.destroyed) response.writeHead(400, { Connection: 'close' }).end(); }
    });
    const callbackPort = await new Promise(resolve => {
      listener.once('error', () => resolve(undefined));
      listener.listen(0, launchLoopback, () => resolve(listener.address()?.port));
    });
    if (!callbackPort || stopped()) return;
    const packet = { ...launch, port: callbackPort };
    const handoff = approval
      ? signProjectApprovalRequest({ ...packet, ...approval }, installation, secret)
      : clientMode ? signClientLaunchRequest({ ...packet, projectId }, installation, secret) : signLaunchRequest(packet, installation, secret);
    await atomicWrite(launchFile, JSON.stringify(handoff), { mode: 0o600, signal: requestSignal });
    if (Date.now() >= expires || stopped() || readExternalAiMode(directory, installation) === 'paused') return;
    const child = spawn(executable, [`${launchArgumentPrefix}${nonce}`], {
      cwd: path.dirname(executable), detached: true, stdio: 'ignore', windowsHide: false, env: cleanMcpEnvironment(process.env),
    });
    child.on('error', () => finish(undefined));
    child.unref();
    return await result;
  } finally {
    stdioLifetime.signal.removeEventListener('abort', cancel);
    signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
    listener.close();
    listener.closeAllConnections();
    await unlink(launchFile).catch(() => {});
  }
}

function endpoint(projectId) {
  let connection = endpoints.get(projectId);
  if (!connection) {
    connection = {};
    endpoints.set(projectId, connection);
  }
  if (connection.endpoint) return Promise.resolve(connection.endpoint);
  connection.opening ??= launchDesktop({ projectId }).catch(() => undefined).then(value => {
    if (endpoints.get(projectId) !== connection) return;
    connection.endpoint = value;
    if (!value) endpoints.delete(projectId);
    return value;
  }).finally(() => { connection.opening = undefined; });
  return connection.opening;
}

function callEndpoint({ port, token }, body, signal, timeout) {
  return new Promise(resolve => {
    const lost = () => resolve({ value: unavailable, lost: true });
    const call = request({ hostname: launchLoopback, port, method: 'POST', path: '/v1/task', agent: false, signal,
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
    call.setTimeout(timeout, () => call.destroy());
    call.on('error', error => resolve({ value: unavailable, lost: true, refused: error.code === 'ECONNREFUSED' }));
    call.end(body);
  });
}

async function clientProjectIds(signal) {
  try {
    const context = launchContext();
    if (!context || readExternalAiMode(context.directory, context.installation) === 'paused') return;
    const requestSignal = AbortSignal.any([signal, stdioLifetime.signal]);
    const registry = await readLaunchRegistryWithRetry(context.directory, context.installation, requestSignal);
    if (!registry || !clientMatches(registry) || requestSignal.aborted || readExternalAiMode(context.directory, context.installation) === 'paused') return;
    return clientGrants(registry).map(grant => launchProjectId(grant.id));
  } catch { /* An unavailable profile cannot authorize a cached endpoint. */ }
}

async function clientProjectView(name, args, signal) {
  const switching = name === 'ans_switch_project';
  const keys = Object.keys(args);
  if (switching ? keys.length !== 1 || keys[0] !== 'projectId' || !validIdentifier(args.projectId) : keys.length !== 0) return invalidArguments;
  const projects = await launchDesktop({ projectId: null, signal }).catch(() => undefined);
  if (!projects) return unavailable;
  if (switching) {
    const project = projects.find(item => item.projectId === args.projectId);
    if (!project) return projectNotAuthorized;
    currentProjectId = project.projectId;
    return { ok: true, value: project };
  }
  if (!projects.some(item => item.projectId === currentProjectId)) currentProjectId = projects.length === 1 ? projects[0].projectId : null;
  return { ok: true, value: { projects, currentProjectId } };
}

async function callDesktop(name, args, signal) {
  if (clientMode && (name === 'ans_list_projects' || name === 'ans_switch_project')) return clientProjectView(name, args, signal);
  const contract = contractTools.find(tool => tool.name === name);
  const decision = name === requestDecision.name ? requestDecision : name === decideTask.name ? decideTask : undefined;
  if (decision && (!clientMode || Object.keys(args).some(key => !Object.hasOwn(decision.inputSchema.properties, key))
    || decision.inputSchema.required.some(key => key === 'decisionDigest'
      ? typeof args[key] !== 'string' || !decisionDigest.test(args[key]) : !validIdentifier(args[key]))
    || args.detail !== undefined && (typeof args.detail !== 'string' || !args.detail.trim() || args.detail.length > 6_000))) return invalidArguments;
  if (contract && (!validIdentifier(args.projectId) || !validIdentifier(args.contractId)
    || contract.inputSchema.required.some(key => !Object.hasOwn(args, key))
    || Object.keys(args).some(key => !Object.hasOwn(contract.inputSchema.properties, key)))) return invalidArguments;
  const body = JSON.stringify({ name, arguments: args });
  if (Buffer.byteLength(body) > 256 * 1024) return invalidArguments;
  const lifetime = AbortSignal.any([signal, stdioLifetime.signal]);
  const send = endpoint => callEndpoint(endpoint, body, lifetime, decision === decideTask ? launchRequestLifetime + 5_000 : 10_000);
  if (!launchMode) return validConfiguration ? (await send({ port, token })).value : unavailable;
  let projectId;
  if (clientMode) {
    if (args.projectId !== undefined && !validIdentifier(args.projectId)) return invalidArguments;
    const projects = await clientProjectIds(signal);
    if (!projects) {
      endpoints.clear();
      return unavailable;
    }
    for (const id of endpoints.keys()) if (!projects.includes(id)) endpoints.delete(id);
    if (args.projectId === undefined && projects.length > 1) {
      return { ok: false, code: 'project-id-required', message: 'Pass the project ID from ans_list_projects.' };
    }
    projectId = args.projectId === undefined ? projects[0] : args.projectId;
    if (!projects.includes(projectId)) return projectNotAuthorized;
  }
  const active = await endpoint(projectId);
  if (!active || clientMode && signal.aborted) return unavailable;
  const result = await send(active);
  const forgetIfLost = (endpoint, result) => {
    if ((result.lost || result.value.code === 'access-revoked') && endpoints.get(projectId)?.endpoint === endpoint) endpoints.delete(projectId);
  };
  forgetIfLost(active, result);
  // ECONNREFUSED happens before the tool is sent. An interrupted in-flight call may already have committed.
  if (!result.refused || clientMode && signal.aborted) return result.value;
  const replacement = await endpoint(projectId);
  if (!replacement || clientMode && signal.aborted) return unavailable;
  const retried = await send(replacement);
  forgetIfLost(replacement, retried);
  return retried.value;
}

const invalidArguments = { ok: false, code: 'invalid-arguments', message: 'The requested task tool or its arguments are invalid.' };
const approvalErrors = {
  denied: 'The local user declined project access.',
  busy: 'Another project access dialog is already active. Try again after it closes.',
  'invalid-directory': 'Select an existing local folder. The requested directory is unavailable or has changed.',
  'already-authorized': clientMode ? 'This folder already has a project authorization.' : 'This configuration or folder is already tied to a project authorization.',
  unavailable: 'The project approval did not complete. Check the MCP service and use a current project request configuration.',
};

async function waitForProjectBinding(projectDirectory, projectId, deadline, signal) {
  const context = launchContext();
  if (!context) return false;
  const { directory, installation } = context;
  const requestSignal = signal ? AbortSignal.any([signal, stdioLifetime.signal]) : stdioLifetime.signal;
  while (!requestSignal.aborted && Date.now() < deadline) {
    if (readExternalAiMode(directory, installation) === 'paused') return false;
    const registry = await readLaunchRegistryWithRetry(directory, installation, requestSignal, Math.min(deadline, Date.now() + 250));
    if (!registry || requestSignal.aborted || Date.now() >= deadline || readExternalAiMode(directory, installation) === 'paused') return false;
    if (clientMode && !clientMatches(registry)) return false;
    const grant = clientMode
      ? registry.grants.find(item => item.clientId === launchConfig.id && launchProjectId(item.id) === projectId)
      : registry.grants.find(item => item.id === launchConfig.id);
    if (grant) return grant.popup === true && (clientMode || matchesCredential(grant)) && externalAiWorkspaceIdentity(projectDirectory)?.identity === grant.identity;
    await delay(Math.min(75, Math.max(0, deadline - Date.now())), undefined, { signal: requestSignal });
  }
  return false;
}

async function requestProjectAccess(args, signal) {
  if (!(invitationMode || clientMode) || !isProjectApprovalDirectory(args.directory) || Object.keys(args).some(key => key !== 'directory' && key !== 'runtime')
    || ('runtime' in args && !isLaunchRuntime(args.runtime))) return invalidArguments;
  const deadline = Date.now() + launchRequestLifetime;
  const outcome = await launchDesktop({ approval: args, signal }).catch(() => undefined);
  let decision = outcome?.decision ?? 'unavailable';
  if (decision === 'approved') {
    if ((!clientMode || outcome.projectId) && await waitForProjectBinding(args.directory, outcome.projectId, deadline, signal).catch(() => false)) {
      return { ok: true, value: { approved: true, ...(clientMode && { projectId: outcome.projectId }) } };
    }
    decision = 'unavailable';
  }
  return { ok: false, code: decision, message: approvalErrors[decision] };
}

const server = new Server({ name: 'ans-studio', version: '1.0.0' }, { capabilities: { tools: {} } });
server.onclose = () => stdioLifetime.abort();
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: invitationMode || clientMode ? [...tools, projectApprovalTool] : tools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const args = params.arguments ?? {};
  const value = params.name === projectApprovalTool.name ? await requestProjectAccess(args, signal)
    : tools.some(tool => tool.name === params.name) ? await callDesktop(params.name, args, signal) : invalidArguments;
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok ? {} : { isError: true }) };
});
await server.connect(new StdioServerTransport());
