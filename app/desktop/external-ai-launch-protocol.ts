import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RENAME_TRANSIENT_CODES } from '../../src/common/shared/atomic-write.ts';

export const launchLoopback = '127.0.0.1';
export const launchRequestLifetime = 45_000;
export const launchArgumentPrefix = '--ans-mcp-launch=';
export const launchCredential = /^[A-Za-z0-9_-]{43}$/;
const hexDigest = /^[0-9a-f]{64}$/;
const launchProjectIdentifier = /^launch-[A-Za-z0-9_-]{43}$/;
export const launchProjectId = (grantId: string) => `launch-${grantId}`;
export const launchRegistryLimit = 128 * 1024;
export const randomLaunchCredential = () => randomBytes(32).toString('base64url');
export const launchDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isLaunchRuntime = (value: unknown): value is LaunchRuntime => value === 'pi' || value === 'codex' || value === 'claude';
export const isExternalAiLaunchPlatform = (platform: NodeJS.Platform = process.platform): platform is 'win32' | 'darwin' =>
  platform === 'win32' || platform === 'darwin';
export const cleanMcpEnvironment = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env)
  .filter(([key]) => !/^(?:ANS_MCP_|ELECTRON_|NODE_OPTIONS$|NODE_PATH$|NODE_V8_COVERAGE$)/i.test(key)));

type LaunchRuntime = 'pi' | 'codex' | 'claude';
export type LaunchGrant = {
  id: string;
  identity: string;
  projectRoot: string;
  runtime: LaunchRuntime;
  ownerProof: string;
  secretHash?: string;
  publicKey?: string;
  popup?: true;
  clientId?: string;
};
export type LaunchClient = {
  id: string;
  secretHash: string;
  publicKey: string;
  ownerProof: string;
  sealedDefaultSecret?: unknown;
};
export type LaunchInvitation = Omit<LaunchClient, 'sealedDefaultSecret'> & { expires: number };
type LaunchRegistry = { version: 1; installation: string; grants: LaunchGrant[]; invitations?: LaunchInvitation[]; clients?: LaunchClient[] };
export type LaunchRequest = { id: string; nonce: string; port: number; callbackToken: string; expires: number; signature: string };
export type ClientLaunchRequest = LaunchRequest & { projectId: string | null };
export type ProjectApprovalRequest = LaunchRequest & { directory: string; runtime?: LaunchRuntime };
export type ProjectApprovalDecision = 'approved' | 'denied' | 'busy' | 'invalid-directory' | 'already-authorized' | 'unavailable';
type ClientProjectApproval = { decision: 'approved'; projectId: string };
type ApprovalCallback = ProjectApprovalDecision | ClientProjectApproval;
export type LaunchProject = { projectId: string; name: string };
export type LaunchProjectList = { projects: LaunchProject[] };
export type LaunchEndpoint = { port: number; token: string };
export type ExternalAiMode = 'windowed' | 'background' | 'paused';

const object = (input: unknown): input is Record<string, unknown> => !!input && typeof input === 'object' && !Array.isArray(input);
const match = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const validPort = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65535;
export const sameLaunchPath = (left: string, right: string, platform: NodeJS.Platform = process.platform): boolean =>
  platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

export function packagedLaunchBridgePath(executable: string, platform: NodeJS.Platform = process.platform): string | undefined {
  const bridge = ['app', 'app', 'desktop', 'external-ai-mcp.mjs'];
  if (platform === 'win32' && path.win32.isAbsolute(executable)) {
    return path.win32.join(path.win32.dirname(executable), 'resources', ...bridge);
  }
  if (platform !== 'darwin' || !path.posix.isAbsolute(executable)) return;
  const binaries = path.posix.dirname(executable);
  const contents = path.posix.dirname(binaries);
  const bundle = path.posix.dirname(contents);
  if (path.posix.basename(binaries) !== 'MacOS' || path.posix.basename(contents) !== 'Contents'
    || !path.posix.basename(bundle).endsWith('.app')) return;
  return path.posix.join(contents, 'Resources', ...bridge);
}

/** Keep the existing work-order identity stable across the desktop and the packaged bridge. */
export function externalAiWorkspaceIdentity(root: string) {
  if (!path.isAbsolute(root) || !lstatSync(root).isDirectory()) return;
  const canonical = realpathSync(root);
  const entry = lstatSync(canonical);
  if (entry.isDirectory()) return { root: canonical, identity: launchDigest([canonical, entry.dev, entry.ino, entry.birthtimeMs]) };
}

export function privateLaunchDirectory(profile: string): string {
  if (!path.isAbsolute(profile) || !sameLaunchPath(realpathSync(profile), path.normalize(profile)) || !lstatSync(profile).isDirectory()) {
    throw new Error('Invalid launch profile');
  }
  const directory = path.join(profile, 'ans', 'external-ai-launch');
  for (const component of [path.dirname(directory), directory]) {
    const entry = lstatSync(component, { throwIfNoEntry: false });
    if (entry && (!entry.isDirectory() || !sameLaunchPath(realpathSync(component), component))) throw new Error('Invalid launch directory');
  }
  return directory;
}

export const launchRegistryPath = (directory: string, installation: string) => path.join(directory, `grants-${installation}.json`);
export const launchRequestPath = (directory: string, nonce: string) => path.join(directory, `request-${nonce}.json`);
export const launchInstallation = (executable: string, profile: string) => launchDigest([realpathSync(executable), realpathSync(profile)]);

/** Collect abandoned records after process termination, after any valid consumer's deadline. */
export function cleanExpiredLaunchRequests(directory: string) {
  const cutoff = Date.now() - 2 * launchRequestLifetime;
  const entries = opendirSync(directory);
  try {
    for (let count = 0; count < 256; count++) {
      const entry = entries.readSync();
      if (!entry) break;
      if (!entry.isFile() || !/^request-[A-Za-z0-9_-]{43}\.json$/.test(entry.name)) continue;
      const filename = path.join(directory, entry.name);
      const stat = lstatSync(filename, { throwIfNoEntry: false });
      if (stat?.isFile() && stat.nlink === 1 && stat.mtimeMs < cutoff) {
        try { unlinkSync(filename); } catch { /* Another live process may be doing the same cleanup. */ }
      }
    }
  } finally { entries.closeSync(); }
}

class LaunchFileReplaced extends Error {}

function readRegularJson(file: string, limit: number): unknown {
  const entry = lstatSync(file, { throwIfNoEntry: false, bigint: true });
  if (!entry) return;
  if (!entry.isFile() || entry.nlink !== 1n || entry.size > limit) throw new Error('Invalid launch file');
  let handle;
  try {
    if (!sameLaunchPath(realpathSync(file), file)) throw new Error('Invalid launch file');
    handle = openSync(file, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new LaunchFileReplaced('Launch file changed before opening');
    throw error;
  }
  try {
    const current = fstatSync(handle, { bigint: true });
    if (!current.isFile() || current.nlink > 1n) throw new Error('Invalid launch file');
    if (current.nlink === 0n || current.dev !== entry.dev || current.ino !== entry.ino) throw new LaunchFileReplaced('Launch file changed while opening');
    const buffer = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < buffer.length) {
      const bytes = readSync(handle, buffer, size, buffer.length - size, null);
      if (!bytes) break;
      size += bytes;
    }
    if (size > limit) throw new Error('Invalid launch file');
    return JSON.parse(buffer.subarray(0, size).toString('utf8'));
  } finally { closeSync(handle); }
}

export const externalAiModePath = (directory: string, installation: string) => path.join(directory, `mode-${installation}.json`);

export function readExternalAiMode(directory: string, installation: string): ExternalAiMode {
  try {
    const value = readRegularJson(externalAiModePath(directory, installation), 128);
    if (value === undefined) return 'windowed';
    if (value === 'background' || value === 'paused') return value;
  } catch { /* An unreadable preference must not restart a deliberately stopped service. */ }
  return 'paused';
}

function isGrant(value: unknown): value is LaunchGrant {
  return object(value) && match(value.id, launchCredential) && match(value.identity, hexDigest)
    && typeof value.projectRoot === 'string' && path.isAbsolute(value.projectRoot) && isLaunchRuntime(value.runtime)
    && match(value.ownerProof, /^[A-Za-z0-9_-]{1,8192}$/)
    && (value.popup === undefined || value.popup === true)
    && (value.clientId === undefined || match(value.clientId, launchCredential) && value.popup === true
      && value.secretHash === undefined && value.publicKey === undefined)
    && (value.secretHash === undefined && value.publicKey === undefined
      || match(value.secretHash, hexDigest) && match(value.publicKey, /^[A-Za-z0-9_-]{59}$/));
}

function isClient(value: unknown): value is LaunchClient {
  return object(value) && match(value.id, launchCredential) && match(value.secretHash, hexDigest)
    && match(value.publicKey, /^[A-Za-z0-9_-]{59}$/) && match(value.ownerProof, /^[A-Za-z0-9_-]{1,8192}$/);
}

function isInvitation(value: unknown): value is LaunchInvitation {
  return isClient(value) && value.sealedDefaultSecret === undefined && Number.isSafeInteger((value as LaunchInvitation).expires);
}

export function readLaunchRegistry(directory: string, installation: string): LaunchRegistry {
  const value = readRegularJson(launchRegistryPath(directory, installation), launchRegistryLimit);
  if (value === undefined) return { version: 1, installation, grants: [] };
  if (!object(value) || value.version !== 1 || value.installation !== installation || !Array.isArray(value.grants)
    || !value.grants.every(isGrant) || new Set(value.grants.map(item => item.identity)).size !== value.grants.length
    || value.invitations !== undefined && (!Array.isArray(value.invitations) || !value.invitations.every(isInvitation))
    || value.clients !== undefined && (!Array.isArray(value.clients) || !value.clients.every(isClient))) throw new Error('Invalid launch registry');
  const invitations = value.invitations as LaunchInvitation[] | undefined;
  const clients = value.clients as LaunchClient[] | undefined;
  const ids = [...value.grants, ...(invitations ?? []), ...(clients ?? [])].map(item => item.id);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate launch identity');
  return { version: 1, installation, grants: value.grants, ...(invitations && { invitations }), ...(clients && { clients }) };
}

/** The reader can land between lstat and open while the owner atomically commits a new registry. */
export async function readLaunchRegistryWithRetry(directory: string, installation: string, signal?: AbortSignal,
  deadline = Date.now() + 250): Promise<LaunchRegistry | undefined> {
  for (let attempt = 0; attempt < 8 && !signal?.aborted && Date.now() < deadline; attempt++) {
    try { return readLaunchRegistry(directory, installation); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!(error instanceof LaunchFileReplaced) && !(process.platform === 'win32' && code && RENAME_TRANSIENT_CODES.has(code))) throw error;
      if (attempt === 7 || Date.now() >= deadline) return;
      try { await delay(Math.min(25, Math.max(0, deadline - Date.now())), undefined, { signal }); }
      catch (error) { if (!signal?.aborted) throw error; }
    }
  }
}

const scalarKeyPrefix = Buffer.from('302e020100300506032b657004220420', 'hex');
function privateKey(secret: string) {
  if (!launchCredential.test(secret)) throw new Error('Invalid launch credential');
  return createPrivateKey({ format: 'der', type: 'pkcs8', key: Buffer.concat([scalarKeyPrefix, Buffer.from(secret, 'base64url')]) });
}

export function launchPublicKey(secret: string): string {
  return createPublicKey(privateKey(secret)).export({ format: 'der', type: 'spki' }).toString('base64url');
}

export function safeLaunchEqual(left: string, right: string): boolean {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function signedRequest({ id, nonce, port, callbackToken, expires }: Omit<LaunchRequest, 'signature'>, installation: string) {
  return Buffer.from(JSON.stringify(['ans-studio-mcp-launch-v1', installation, id, nonce, port, callbackToken, expires]));
}

function signedClientRequest({ id, nonce, port, callbackToken, expires, projectId }: Omit<ClientLaunchRequest, 'signature'>, installation: string) {
  return Buffer.from(JSON.stringify(['ans-studio-mcp-client-launch-v1', installation, id, nonce, port, callbackToken, expires, projectId]));
}

function signedApproval(request: Omit<ProjectApprovalRequest, 'signature'>, installation: string) {
  const { id, nonce, port, callbackToken, expires, directory, runtime } = request;
  return Buffer.from(JSON.stringify(['ans-studio-mcp-project-approval-v1', installation, id, nonce, port, callbackToken, expires, directory, runtime ?? null]));
}

export function signLaunchRequest(request: Omit<LaunchRequest, 'signature'>, installation: string, secret: string): LaunchRequest {
  return { ...request, signature: sign(null, signedRequest(request, installation), privateKey(secret)).toString('base64url') };
}

export function signClientLaunchRequest(request: Omit<ClientLaunchRequest, 'signature'>, installation: string, secret: string): ClientLaunchRequest {
  return { ...request, signature: sign(null, signedClientRequest(request, installation), privateKey(secret)).toString('base64url') };
}

export function signProjectApprovalRequest(request: Omit<ProjectApprovalRequest, 'signature'>, installation: string, secret: string): ProjectApprovalRequest {
  return { ...request, signature: sign(null, signedApproval(request, installation), privateKey(secret)).toString('base64url') };
}

export function launchRequestCurrent(request: LaunchRequest, now = Date.now()): boolean {
  return request.expires > now && request.expires <= now + launchRequestLifetime;
}

function isLaunchPacket(value: unknown, nonce: string): value is LaunchRequest {
  return object(value) && value.nonce === nonce && match(value.id, launchCredential) && validPort(value.port)
    && match(value.callbackToken, launchCredential) && Number.isSafeInteger(value.expires)
    && match(value.signature, /^[A-Za-z0-9_-]{86}$/);
}

function signatureMatches(request: LaunchRequest, packet: Buffer, publicKey: string): boolean {
  return verify(null, packet, createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' }),
    Buffer.from(request.signature, 'base64url'));
}

export function validateLaunchRequest(directory: string, installation: string, nonce: string): { request: LaunchRequest; grant: LaunchGrant } | undefined {
  if (!launchCredential.test(nonce)) return;
  const request = readRegularJson(launchRequestPath(directory, nonce), 8192);
  if (!isLaunchPacket(request, nonce) || Object.keys(request).length !== 6) return;
  if (!launchRequestCurrent(request)) return;
  const grant = readLaunchRegistry(directory, installation).grants.find(item => item.id === request.id);
  if (!grant?.publicKey || !signatureMatches(request, signedRequest(request, installation), grant.publicKey)
    || externalAiWorkspaceIdentity(grant.projectRoot)?.identity !== grant.identity) return;
  return { request, grant };
}

export function consumeLaunchRequest(directory: string, installation: string, nonce: string) {
  const validated = validateLaunchRequest(directory, installation, nonce);
  if (validated) unlinkSync(launchRequestPath(directory, nonce));
  return validated;
}

export async function consumeClientLaunchRequest(directory: string, installation: string, nonce: string) {
  if (!launchCredential.test(nonce)) return;
  const file = launchRequestPath(directory, nonce);
  const value = readRegularJson(file, 8192);
  if (!isLaunchPacket(value, nonce) || !('projectId' in value) || Object.keys(value).length !== 7
    || value.projectId !== null && !match(value.projectId, launchProjectIdentifier) || !launchRequestCurrent(value)) return;
  const request = value as ClientLaunchRequest;
  const registry = await readLaunchRegistryWithRetry(directory, installation, undefined, Math.min(request.expires, Date.now() + 250));
  const client = registry?.clients?.find(item => item.id === request.id);
  if (!registry || !client || !launchRequestCurrent(request) || !signatureMatches(request, signedClientRequest(request, installation), client.publicKey)) return;
  unlinkSync(file);
  return { request, client, registry };
}

export function isProjectApprovalDirectory(value: unknown, platform: NodeJS.Platform = process.platform): value is string {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) return false;
  if (platform === 'darwin') {
    if (!value.startsWith('/') || value.startsWith('//')) return false;
    const local = path.posix.normalize(value);
    return local !== '/dev' && !local.startsWith('/dev/');
  }
  if (platform !== 'win32') return false;
  const local = value.startsWith('\\\\?\\') ? value.slice(4) : value;
  return /^[A-Za-z]:[\\/]/.test(local);
}

export function projectApprovalSignatureMatches(request: ProjectApprovalRequest, installation: string, key: LaunchClient): boolean {
  return request.id === key.id && signatureMatches(request, signedApproval(request, installation), key.publicKey);
}

export async function consumeProjectApprovalRequest(directory: string, installation: string, nonce: string) {
  if (!launchCredential.test(nonce)) return;
  const file = launchRequestPath(directory, nonce);
  const value = readRegularJson(file, 8192);
  if (!isLaunchPacket(value, nonce) || !('directory' in value) || !isProjectApprovalDirectory(value.directory)
    || 'runtime' in value && !isLaunchRuntime(value.runtime)
    || Object.keys(value).length !== ('runtime' in value ? 8 : 7)) return;
  const request = value as ProjectApprovalRequest;
  if (!launchRequestCurrent(request)) return;
  const stored = await readLaunchRegistryWithRetry(directory, installation, undefined, Math.min(request.expires, Date.now() + 250));
  if (!stored || !launchRequestCurrent(request)) return;
  const client = stored.clients?.find(item => item.id === request.id);
  const invitation = stored.invitations?.find(item => item.id === request.id && item.expires > Date.now());
  const credential = client ?? invitation;
  if (!credential || !projectApprovalSignatureMatches(request, installation, credential)) return;
  unlinkSync(file);
  return { request, client, invitation };
}

export function parseLaunchEndpoint(value: unknown): LaunchEndpoint | undefined {
  if (!object(value) || !validPort(value.port) || !match(value.token, launchCredential)) return;
  return { port: value.port, token: value.token };
}

type SealedEndpoint = { iv: string; data: string; tag: string };
type CallbackIntent = Pick<LaunchRequest, 'nonce' | 'callbackToken'>;
const callbackKey = (secret: string, purpose: 'endpoint' | 'acknowledgement') =>
  createHmac('sha256', Buffer.from(secret, 'base64url')).update(`ans-mcp-launch-${purpose}`).digest();

/** A loopback port is not an identity. A listener taking over the port cannot read the endpoint or acknowledge it. */
export type LaunchCallback = LaunchEndpoint | LaunchProjectList | ApprovalCallback;
export const launchProjectListCallbackLimit = 4 * launchRegistryLimit;

export function sealLaunchEndpoint(endpoint: LaunchCallback, { nonce, callbackToken }: CallbackIntent): SealedEndpoint {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', callbackKey(callbackToken, 'endpoint'), iv);
  cipher.setAAD(Buffer.from(nonce));
  const data = Buffer.concat([cipher.update(JSON.stringify(endpoint), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64url'), data: data.toString('base64url'), tag: cipher.getAuthTag().toString('base64url') };
}

export function launchCallbackAcknowledgement({ nonce, callbackToken }: CallbackIntent, sealed: SealedEndpoint): string {
  return createHmac('sha256', callbackKey(callbackToken, 'acknowledgement'))
    .update(JSON.stringify([nonce, sealed.iv, sealed.data, sealed.tag])).digest('base64url');
}

function unsealLaunchCallback(input: unknown, launch: CallbackIntent, dataLimit = 400): { value: unknown; acknowledgement: string } | undefined {
  if (!object(input) || Object.keys(input).length !== 3 || !match(input.iv, /^[A-Za-z0-9_-]{16}$/)
    || typeof input.data !== 'string' || input.data.length > dataLimit || !match(input.data, /^[A-Za-z0-9_-]+$/)
    || !match(input.tag, /^[A-Za-z0-9_-]{22}$/)) return;
  try {
    const sealed = { iv: input.iv, data: input.data, tag: input.tag };
    const decipher = createDecipheriv('aes-256-gcm', callbackKey(launch.callbackToken, 'endpoint'), Buffer.from(sealed.iv, 'base64url'));
    decipher.setAAD(Buffer.from(launch.nonce));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64url'));
    const payload = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64url')), decipher.final()]);
    return { value: JSON.parse(payload.toString('utf8')), acknowledgement: launchCallbackAcknowledgement(launch, sealed) };
  } catch { /* Reject an unauthenticated or malformed endpoint. */ }
}

export function openLaunchEndpoint(input: unknown, launch: CallbackIntent): { endpoint: LaunchEndpoint; acknowledgement: string } | undefined {
  const opened = unsealLaunchCallback(input, launch);
  const endpoint = parseLaunchEndpoint(opened?.value);
  if (endpoint && opened) return { endpoint, acknowledgement: opened.acknowledgement };
}

export function openProjectApprovalDecision(input: unknown, launch: CallbackIntent) {
  const opened = unsealLaunchCallback(input, launch);
  if (!opened) return;
  const { value, acknowledgement } = opened;
  if (['approved', 'denied', 'busy', 'invalid-directory', 'already-authorized', 'unavailable'].includes(value as string)) {
    return { decision: value as ProjectApprovalDecision, acknowledgement };
  }
  if (object(value) && value.decision === 'approved' && match(value.projectId, launchProjectIdentifier)) {
    return { decision: 'approved' as const, projectId: value.projectId, acknowledgement };
  }
}

export function openLaunchProjects(input: unknown, launch: CallbackIntent): (LaunchProjectList & { acknowledgement: string }) | undefined {
  const opened = unsealLaunchCallback(input, launch, launchProjectListCallbackLimit);
  if (!opened || !object(opened.value)) return;
  const projects = opened.value.projects;
  if (Array.isArray(projects) && projects.every(item => object(item) && match(item.projectId, launchProjectIdentifier) && typeof item.name === 'string')) {
    return { projects: projects.map(({ projectId, name }) => ({ projectId, name })), acknowledgement: opened.acknowledgement };
  }
}
