import { mkdir } from 'node:fs/promises';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import { externalAiFailure, type ExternalAiSelection, type ExternalAiRuntime } from './external-ai-access.ts';
import { consumeLaunchRequest, externalAiWorkspaceIdentity, isLaunchRuntime, launchCallbackAcknowledgement, launchCredential, launchDigest, launchInstallation,
  launchLoopback, launchPublicKey, launchRegistryPath, launchRequestCurrent, privateLaunchDirectory, randomLaunchCredential,
  readLaunchRegistry, safeLaunchEqual, sealLaunchEndpoint, type LaunchEndpoint, type LaunchGrant, type LaunchRequest } from './external-ai-launch-protocol.ts';

type LaunchState = { available: boolean; enabled: boolean };
type LaunchOptions = {
  profile: string;
  executable: string;
  seal: (value: string) => Buffer;
  unseal: (value: Buffer) => string;
  copyText: (value: string) => void;
};

const unavailable = () => externalAiFailure('access-unavailable', 'Startup access is unavailable.');
const operationFailed = () => externalAiFailure('operation-failed', 'Could not change startup access.');
const unselected = () => externalAiFailure('project-unselected', 'Open the project using the desktop directory picker.');
const launcher = fileURLToPath(new URL('./external-ai-mcp.mjs', import.meta.url));
export const noLaunchAccess = { ok: true as const, value: { available: false, enabled: false } };

export function createExternalAiLaunchAccess(options: LaunchOptions) {
  const installation = launchInstallation(options.executable, options.profile);
  const directory = () => privateLaunchDirectory(options.profile);
  const registry = () => readLaunchRegistry(directory(), installation);
  let pending: Promise<unknown> = Promise.resolve();

  function digest({ id, identity, projectRoot, runtime, publicKey, secretHash }: Omit<LaunchGrant, 'ownerProof'>) {
    return launchDigest([installation, id, identity, projectRoot, runtime, publicKey, secretHash]);
  }

  function ownerMatches(grant: LaunchGrant): boolean {
    try { return safeLaunchEqual(options.unseal(Buffer.from(grant.ownerProof, 'base64url')), digest(grant)); }
    catch { return false; }
  }

  const state = (available: boolean, enabled: boolean) => ({ ok: true as const, value: { available, enabled } satisfies LaunchState });

  function authorized(grant: LaunchGrant): boolean {
    try {
      const stored = registry().grants.find(item => item.id === grant.id);
      return !!stored && stored.ownerProof === grant.ownerProof && ownerMatches(stored)
        && externalAiWorkspaceIdentity(stored.projectRoot)?.identity === stored.identity;
    } catch { return false; }
  }

  return {
    authorized,
    take(nonce: string) {
      if (!launchCredential.test(nonce)) return;
      try {
        const result = consumeLaunchRequest(directory(), installation, nonce);
        if (result && authorized(result.grant)) return result;
      } catch { /* Every filesystem, signature, or directory failure rejects startup. */ }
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
        if (action === 'enable' && current) return externalAiFailure('access-already-enabled', 'Startup access is already enabled.');
        if (action === 'disable' && !current) return state(available, false);

        const secret = action === 'disable' ? undefined : randomLaunchCredential();
        const next = action === 'disable' ? undefined : {
          id: randomLaunchCredential(), identity: project.identity, projectRoot: project.canonicalRoot, runtime: runtime ?? runtimeFallback,
          ...(secret ? { secretHash: launchDigest(secret), publicKey: launchPublicKey(secret) } : {}),
        };
        const target = directory();
        // Windows inherits the application's per-user profile ACL. Modes also restrict access on test hosts.
        await mkdir(target, { recursive: true, mode: 0o700 });
        if (directory() !== target || !isCurrent() || selection()?.selectionId !== project.selectionId) return unselected();
        const grants = stored.grants.filter(item => item.identity !== project.identity);
        if (next) grants.push({ ...next, ownerProof: options.seal(digest(next)).toString('base64url') });
        const path = launchRegistryPath(target, installation);
        await atomicWrite(path, JSON.stringify({ ...stored, grants }), { mode: 0o600 });
        if (next && secret) {
          try {
            if (!isCurrent() || selection()?.selectionId !== project.selectionId) throw new Error('Project changed');
            options.copyText(JSON.stringify({ mcpServers: { 'ans-studio': { command: options.executable, args: [launcher], env: {
              ELECTRON_RUN_AS_NODE: '1', ANS_MCP_LAUNCH_PROFILE: options.profile, ANS_MCP_LAUNCH_ID: next.id, ANS_MCP_LAUNCH_SECRET: secret,
            } } } }, null, 2));
          } catch {
            await atomicWrite(path, JSON.stringify(stored), { mode: 0o600 });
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

export function returnLaunchEndpoint(launch: LaunchRequest, endpoint: LaunchEndpoint): Promise<boolean> {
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
