import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import { externalAiFailure, type ExternalAiSelection, type ExternalAiRuntime } from './external-ai-access.ts';
import type { ContractScope } from './shared-contract.ts';
import { consumeClientLaunchRequest, consumeLaunchRequest, consumeProjectApprovalRequest, externalAiWorkspaceIdentity, isLaunchRuntime,
  launchCallbackAcknowledgement, launchCredential, launchDigest, launchInstallation, launchLoopback, launchProjectId, launchPublicKey,
  launchRegistryLimit, launchRegistryPath, launchRequestCurrent, launchRequestLifetime, privateLaunchDirectory, projectApprovalSignatureMatches, randomLaunchCredential,
  readLaunchRegistry, safeLaunchEqual, sealLaunchEndpoint, type LaunchCallback, type LaunchClient, type LaunchGrant, type LaunchInvitation, type LaunchRequest,
  type ProjectApprovalDecision, type ProjectApprovalRequest } from './external-ai-launch-protocol.ts';

type LaunchState = { available: boolean; enabled: boolean };
type LaunchOptions = {
  profile: string;
  executable: string;
  seal: (value: string) => Buffer;
  unseal: (value: Buffer) => string;
  copyText: (value: string) => void;
  askDecisionAccess?: (project: LaunchGrant, controller: AbortController) => Promise<boolean | 'busy'>;
};

const unavailable = () => externalAiFailure('access-unavailable', 'Startup access is unavailable.');
const operationFailed = () => externalAiFailure('operation-failed', 'Could not change startup access.');
const unselected = () => externalAiFailure('project-unselected', 'Open the project using the desktop directory picker.');
const launcher = fileURLToPath(new URL('./external-ai-mcp.mjs', import.meta.url));
const invitationLifetime = 24 * 60 * 60_000;
const maxInvitations = 32;
export const noLaunchAccess = { ok: true as const, value: { available: false, enabled: false } };

async function writeRegistry(file: string, value: ReturnType<typeof readLaunchRegistry>): Promise<void> {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > launchRegistryLimit) throw new Error('Launch registry capacity exceeded');
  await atomicWrite(file, json, { mode: 0o600 });
}

export function createExternalAiLaunchAccess(options: LaunchOptions) {
  const installation = launchInstallation(options.executable, options.profile);
  const directory = () => privateLaunchDirectory(options.profile);
  const registry = () => readLaunchRegistry(directory(), installation);
  let pending: Promise<unknown> = Promise.resolve();
  // Never persist this map. The signed grant digest includes the client, fresh grant ID and canonical directory identity.
  const decisions = new Map<string, string>();
  let asking: { binding: string; controller: AbortController } | undefined;

  function revokeDecisions(grant?: LaunchGrant) {
    const binding = grant && digest(grant);
    if (binding) decisions.delete(binding);
    else decisions.clear();
    if (asking && (!binding || asking.binding === binding)) asking.controller.abort();
  }

  function digest({ id, identity, projectRoot, runtime, publicKey, secretHash, popup, clientId }: Omit<LaunchGrant, 'ownerProof'>) {
    return launchDigest([installation, id, identity, projectRoot, runtime, publicKey, secretHash,
      ...(popup ? [popup] : []), ...(clientId ? [clientId] : [])]);
  }

  function proofMatches(proof: string, digest: string): boolean {
    try { return safeLaunchEqual(options.unseal(Buffer.from(proof, 'base64url')), digest); }
    catch { return false; }
  }

  const ownerMatches = (grant: LaunchGrant) => proofMatches(grant.ownerProof, digest(grant));
  const state = (available: boolean, enabled: boolean) => ({ ok: true as const, value: { available, enabled } satisfies LaunchState });

  function matchesProject(grant: LaunchGrant): boolean {
    try { return ownerMatches(grant) && externalAiWorkspaceIdentity(grant.projectRoot)?.identity === grant.identity; }
    catch { return false; }
  }

  function authorized(grant: LaunchGrant): boolean {
    try {
      const stored = registry();
      const current = stored.grants.find(item => item.id === grant.id);
      if (current && current.ownerProof === grant.ownerProof && digest(current) === digest(grant) && allowedProject(current, stored)) return true;
    } catch { /* Fail closed on an unreadable project or registry. */ }
    revokeDecisions(grant);
    return false;
  }

  function decisionScope(grant: LaunchGrant) {
    const ask = options.askDecisionAccess;
    if (!ask || !grant.clientId || !authorized(grant)) return;
    const binding = digest(grant);
    const approved = { ok: true as const, value: { approved: true as const, projectId: launchProjectId(grant.id) } };
    const revoked = () => externalAiFailure('access-revoked', 'The connection or project authorization changed. Refresh the project list.');
    const busy = () => externalAiFailure('busy', 'Another access dialog is open. Try again after it closes.');
    return {
      id: () => decisions.get(binding),
      async request(controller: AbortController, active: () => boolean) {
        const current = () => !controller.signal.aborted && active() && authorized(grant);
        if (!current()) return revoked();
        if (decisions.has(binding)) return approved;
        if (asking) return busy();
        asking = { binding, controller };
        const expires = Date.now() + launchRequestLifetime;
        const timeout = setTimeout(() => controller.abort(), launchRequestLifetime);
        try {
          const result = await ask(grant, controller);
          if (!current() || Date.now() >= expires) return revoked();
          if (result === 'busy') return busy();
          if (result !== true) return externalAiFailure('denied', 'The local user declined decision access.');
          decisions.set(binding, randomUUID());
          return approved;
        } finally {
          clearTimeout(timeout);
          if (asking?.controller === controller) asking = undefined;
        }
      },
    };
  }

  function clientDigest({ id, publicKey, secretHash, sealedDefaultSecret }: Omit<LaunchClient, 'ownerProof'>) {
    return launchDigest(['project-client-v1', installation, id, publicKey, secretHash,
      ...(sealedDefaultSecret === undefined ? [] : ['tray-default-v1'])]);
  }

  const clientMatches = (client: LaunchClient) => proofMatches(client.ownerProof, clientDigest(client));

  function readDefaultSecret(client: LaunchClient): string | undefined {
    const sealed = client.sealedDefaultSecret;
    if (typeof sealed !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(sealed) || !clientMatches(client)) return;
    const secret = options.unseal(Buffer.from(sealed, 'base64url'));
    if (launchCredential.test(secret) && safeLaunchEqual(launchDigest(secret), client.secretHash)
      && launchPublicKey(secret) === client.publicKey) return secret;
  }

  function allowedProject(grant: LaunchGrant, stored: ReturnType<typeof registry>): boolean {
    return (!grant.clientId || stored.clients?.some(client => client.id === grant.clientId && clientMatches(client)) === true)
      && matchesProject(grant);
  }

  function invitationDigest({ id, publicKey, secretHash, expires }: Omit<LaunchInvitation, 'ownerProof'>) {
    return launchDigest(['project-invitation-v1', installation, id, publicKey, secretHash, expires]);
  }

  function invitationMatches(invitation: LaunchInvitation): boolean {
    return invitation.expires > Date.now() && proofMatches(invitation.ownerProof, invitationDigest(invitation));
  }

  function copyConfig(id: string, secret: string, mode?: 'client' | 'invitation'): void {
    options.copyText(JSON.stringify({ mcpServers: { 'ans-studio': { command: options.executable, args: [launcher], env: {
      ELECTRON_RUN_AS_NODE: '1', ANS_MCP_LAUNCH_PROFILE: options.profile, ANS_MCP_LAUNCH_ID: id, ANS_MCP_LAUNCH_SECRET: secret,
      ...(mode === 'client' ? { ANS_MCP_LAUNCH_CLIENT: '1' } : mode === 'invitation' ? { ANS_MCP_LAUNCH_INVITATION: '1' } : {}),
    } } } }, null, 2));
  }

  function copyProjectInvitation(isCurrent: () => boolean) {
    const result = pending.then(async () => {
      if (!isCurrent()) return false;
      const stored = registry();
      const secret = randomLaunchCredential();
      const credential = { id: randomLaunchCredential(), secretHash: launchDigest(secret), publicKey: launchPublicKey(secret) };
      const invitation = { ...credential, expires: Date.now() + invitationLifetime };
      const updated = { ...stored, invitations: [
        ...(stored.invitations ?? []).filter(invitationMatches).slice(-(maxInvitations - 1)),
        { ...invitation, ownerProof: options.seal(invitationDigest(invitation)).toString('base64url') },
      ] };
      const target = directory();
      await mkdir(target, { recursive: true, mode: 0o700 });
      if (directory() !== target || !isCurrent()) return false;
      const file = launchRegistryPath(target, installation);
      await writeRegistry(file, updated);
      try {
        if (!isCurrent()) throw new Error('MCP state changed');
        copyConfig(credential.id, secret, 'invitation');
        return true;
      } catch {
        await writeRegistry(file, stored);
        return false;
      }
    }).catch(() => false);
    pending = result;
    return result;
  }

  function copyClientConfiguration(isCurrent: () => boolean) {
    const result = pending.then(async () => {
      if (!isCurrent()) return false;
      const target = directory();
      const stored = readLaunchRegistry(target, installation);
      const clients = stored.clients ?? [];
      const defaults = clients.filter(client => client.sealedDefaultSecret !== undefined);
      if (defaults.length > 1) return false;
      let client = defaults[0];
      let secret: string | undefined;
      if (client) {
        secret = readDefaultSecret(client);
      } else {
        // An owner proof with a missing default marker must not look like a legacy client.
        if (clients.some(item => !clientMatches(item))) return false;
        const clientIds = new Set(clients.map(item => item.id));
        if (stored.grants.some(grant => grant.clientId && !clientIds.has(grant.clientId))) return false;
        secret = randomLaunchCredential();
        const credential = { id: randomLaunchCredential(), secretHash: launchDigest(secret), publicKey: launchPublicKey(secret),
          sealedDefaultSecret: options.seal(secret).toString('base64url') };
        client = { ...credential, ownerProof: options.seal(clientDigest(credential)).toString('base64url') };
        if (readDefaultSecret(client) !== secret) return false;
        await mkdir(target, { recursive: true, mode: 0o700 });
        if (directory() !== target || !isCurrent()) return false;
        await writeRegistry(launchRegistryPath(target, installation), { ...stored, clients: [...clients, client] });
      }
      if (!secret || !isCurrent()) return false;
      copyConfig(client.id, secret, 'client');
      return true;
    }).catch(() => false);
    pending = result;
    return result;
  }

  return {
    authorized,
    decisionScope,
    clearDecisions: () => revokeDecisions(),
    contractScope(identity: string, expected?: LaunchGrant): ContractScope | undefined {
      try {
        const stored = registry();
        const target = stored.grants.find(item => item.identity === identity);
        if (!target?.clientId || expected && (target.id !== expected.id || target.ownerProof !== expected.ownerProof
          || digest(target) !== digest(expected)) || !allowedProject(target, stored)) return;
        const projects = new Map(stored.grants.filter(item => item.clientId === target.clientId && matchesProject(item))
          .map(item => [item.identity, launchProjectId(item.id)]));
        if (projects.get(identity) === launchProjectId(target.id)) return { client: target.clientId, target: identity, projects };
      } catch { /* An unreadable registry cannot authorize sharing. */ }
    },
    requiresProjectId(grant: LaunchGrant): boolean {
      if (!grant.clientId) return false;
      try { return registry().grants.filter(item => item.clientId === grant.clientId && matchesProject(item)).length > 1; }
      catch { return true; }
    },
    projectAlreadyAuthorized(identity: string): boolean {
      try { return registry().grants.some(grant => grant.identity === identity && matchesProject(grant)); }
      catch { return false; }
    },
    projects(): LaunchGrant[] {
      try {
        const stored = registry();
        return stored.grants.filter(grant => allowedProject(grant, stored));
      }
      catch { return []; }
    },
    take(nonce: string) {
      if (!launchCredential.test(nonce)) return;
      try {
        const result = consumeLaunchRequest(directory(), installation, nonce);
        if (result && authorized(result.grant)) return result;
      } catch { /* Every filesystem, signature, or directory failure rejects startup. */ }
    },
    async takeProjectApproval(nonce: string) {
      try {
        const intent = await consumeProjectApprovalRequest(directory(), installation, nonce);
        if (intent && (intent.client && clientMatches(intent.client) || intent.invitation && invitationMatches(intent.invitation))) return intent.request;
      } catch { /* Invalid or inaccessible request files cannot trigger an approval. */ }
    },
    async takeClient(nonce: string) {
      try {
        const intent = await consumeClientLaunchRequest(directory(), installation, nonce);
        if (intent && clientMatches(intent.client)) return {
          request: intent.request, projects: intent.registry.grants.filter(grant => grant.clientId === intent.client.id && matchesProject(grant)),
        };
      } catch { /* Invalid client requests do not receive a callback. */ }
    },
    copyProjectInvitation,
    copyClientConfiguration,
    approveProject(request: ProjectApprovalRequest, project: { root: string; identity: string }, runtime: ExternalAiRuntime,
      isCurrent: () => boolean, acknowledge: (decision: 'approved' | { decision: 'approved'; projectId: string }) => Promise<boolean>) {
      const result = pending.then(async (): Promise<ProjectApprovalDecision> => {
        const current = () => isCurrent() && launchRequestCurrent(request);
        const currentProject = () => {
          try { return externalAiWorkspaceIdentity(request.directory)?.identity === project.identity; }
          catch { return false; }
        };
        if (!current()) return 'unavailable';
        if (!currentProject()) return 'invalid-directory';
        const stored = registry();
        const client = stored.clients?.find(item => item.id === request.id && clientMatches(item));
        const invitation = stored.invitations?.find(item => item.id === request.id && invitationMatches(item));
        const credential = client ?? invitation;
        if (!credential || !projectApprovalSignatureMatches(request, installation, credential)) return 'unavailable';
        if (stored.grants.some(grant => grant.id === request.id || matchesProject(grant) && grant.identity === project.identity)) return 'already-authorized';
        const next = { id: client ? randomLaunchCredential() : request.id, identity: project.identity, projectRoot: project.root, runtime,
          popup: true as const, ...(client ? { clientId: client.id } : { secretHash: invitation?.secretHash, publicKey: invitation?.publicKey }) };
        const grant = { ...next, ownerProof: options.seal(digest(next)).toString('base64url') };
        const file = launchRegistryPath(directory(), installation);
        // The bridge acknowledges the local decision, then waits for this exact grant to appear.
        if (!await acknowledge(client ? { decision: 'approved', projectId: launchProjectId(grant.id) } : 'approved') || !current()
          || invitation && !invitationMatches(invitation)) return 'unavailable';
        if (!currentProject()) return 'invalid-directory';
        for (const old of stored.grants) if (old.identity === project.identity) revokeDecisions(old);
        await writeRegistry(file, { ...stored,
          grants: [...stored.grants.filter(item => item.identity !== project.identity), grant],
          invitations: stored.invitations?.filter(item => item.id !== request.id),
        });
        if (current() && currentProject()) return 'approved';
        await writeRegistry(file, stored);
        return 'unavailable';
      }).catch((): ProjectApprovalDecision => 'unavailable');
      pending = result;
      return result;
    },
    request(input: unknown, selection: () => ExternalAiSelection | undefined, native: () => boolean,
      runtimeFallback: ExternalAiRuntime, isCurrent: () => boolean) {
      const result = pending.then(async () => {
        if (!isCurrent()) return unavailable();
        if (!input || typeof input !== 'object' || Array.isArray(input)) return externalAiFailure('invalid-request', 'Invalid startup access request.');
        const { action, projectRoot, runtime } = input as Record<string, unknown>;
        if (!['status', 'enable', 'disable', 'copy'].some(item => item === action)
          || Object.keys(input).some(key => !['action', 'projectRoot', 'runtime'].includes(key))
          || projectRoot !== undefined && (typeof projectRoot !== 'string' || !projectRoot)
          || runtime !== undefined && !isLaunchRuntime(runtime)) return externalAiFailure('invalid-request', 'Invalid startup access request.');

        const project = selection();
        const available = !!project && native();
        if (!project || projectRoot !== undefined && projectRoot !== project.projectRoot) return action === 'status' ? noLaunchAccess : unselected();
        const stored = registry();
        const current = stored.grants.find(item => item.identity === project.identity && ownerMatches(item));
        if (action === 'status') return state(available, !!current);
        if (!projectRoot || action !== 'disable' && !available) return unselected();
        if (action === 'copy' && !current) return externalAiFailure('access-disabled', 'Enable startup access before copying its configuration.');
        if (action === 'copy' && current?.clientId) return externalAiFailure('access-client-bound', 'Use the MCP configuration from the system tray for this project.');
        if (action === 'enable' && current) return externalAiFailure('access-already-enabled', 'Startup access is already enabled.');
        if (action === 'disable' && !current) return state(available, false);
        if (current) revokeDecisions(current);

        const secret = action === 'disable' ? undefined : randomLaunchCredential();
        const next = action === 'disable' ? undefined : {
          id: randomLaunchCredential(), identity: project.identity, projectRoot: project.canonicalRoot, runtime: runtime ?? runtimeFallback,
          ...(current?.popup ? { popup: true as const } : {}),
          ...(secret ? { secretHash: launchDigest(secret), publicKey: launchPublicKey(secret) } : {}),
        };
        const target = directory();
        // Windows inherits the application's per-user profile ACL. Modes also restrict access on test hosts.
        await mkdir(target, { recursive: true, mode: 0o700 });
        if (directory() !== target || !isCurrent() || selection()?.selectionId !== project.selectionId) return unselected();
        const grants = stored.grants.filter(item => item.identity !== project.identity);
        if (next) grants.push({ ...next, ownerProof: options.seal(digest(next)).toString('base64url') });
        const path = launchRegistryPath(target, installation);
        await writeRegistry(path, { ...stored, grants });
        if (next && secret) {
          try {
            if (!isCurrent() || selection()?.selectionId !== project.selectionId) throw new Error('Project changed');
            copyConfig(next.id, secret);
          } catch {
            await writeRegistry(path, stored);
            return externalAiFailure('clipboard-unavailable', 'Could not copy the startup access configuration.');
          }
        }
        return state(available, !!next);
      }).catch(() => operationFailed());
      pending = result;
      return result;
    },
  };
}

export function returnLaunchEndpoint(launch: LaunchRequest, endpoint: LaunchCallback): Promise<boolean> {
  if (!launchRequestCurrent(launch)) return Promise.resolve(false);
  return new Promise(resolve => {
    const sealed = sealLaunchEndpoint(endpoint, launch);
    const data = JSON.stringify(sealed);
    const expected = launchCallbackAcknowledgement(launch, sealed);
    const callback = request({ hostname: launchLoopback, port: launch.port, path: '/v1/launch', method: 'POST', agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, response => {
      const ack = response.headersDistinct['x-ans-launch-ack'];
      response.resume();
      resolve(response.statusCode === 204 && ack?.length === 1 && safeLaunchEqual(ack[0], expected));
    });
    callback.setTimeout(Math.min(2_000, Math.max(1, launch.expires - Date.now())), () => callback.destroy());
    callback.on('error', () => resolve(false));
    callback.end(data);
  });
}
