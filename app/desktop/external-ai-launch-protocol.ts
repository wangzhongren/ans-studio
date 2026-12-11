import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync, unlinkSync } from 'node:fs';
import path from 'node:path';

export const launchLoopback = '127.0.0.1';
export const launchRequestLifetime = 45_000;
export const launchEndpointLifetime = 15 * 60_000;
export const launchArgumentPrefix = '--ans-mcp-launch=';
export const launchCredential = /^[A-Za-z0-9_-]{43}$/;
const hexDigest = /^[0-9a-f]{64}$/;
export const randomLaunchCredential = () => randomBytes(32).toString('base64url');
export const launchDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isLaunchRuntime = (value: unknown): value is LaunchRuntime => value === 'pi' || value === 'codex' || value === 'claude';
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
};
type LaunchRegistry = { version: 1; installation: string; grants: LaunchGrant[] };
export type LaunchRequest = { id: string; nonce: string; port: number; callbackToken: string; expires: number; signature: string };
export type LaunchEndpoint = { port: number; token: string; expires: number };

const object = (input: unknown): input is Record<string, unknown> => !!input && typeof input === 'object' && !Array.isArray(input);
const match = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const validPort = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65535;
const samePath = (left: string, right: string): boolean => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

/** Keep the existing work-order identity stable across the desktop and the packaged bridge. */
export function externalAiWorkspaceIdentity(root: string) {
  if (!path.isAbsolute(root) || !lstatSync(root).isDirectory()) return;
  const canonical = realpathSync(root);
  const entry = lstatSync(canonical);
  if (entry.isDirectory()) return { root: canonical, identity: launchDigest([canonical, entry.dev, entry.ino, entry.birthtimeMs]) };
}

export function privateLaunchDirectory(profile: string): string {
  if (!path.isAbsolute(profile) || !samePath(realpathSync(profile), path.normalize(profile)) || !lstatSync(profile).isDirectory()) {
    throw new Error('Invalid launch profile');
  }
  const directory = path.join(profile, 'ans', 'external-ai-launch');
  for (const component of [path.dirname(directory), directory]) {
    const entry = lstatSync(component, { throwIfNoEntry: false });
    if (entry && (!entry.isDirectory() || !samePath(realpathSync(component), component))) throw new Error('Invalid launch directory');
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

function readRegularJson(file: string, limit: number): unknown {
  const entry = lstatSync(file, { throwIfNoEntry: false, bigint: true });
  if (!entry) return;
  if (!entry.isFile() || entry.nlink !== 1n || entry.size > limit || !samePath(realpathSync(file), file)) throw new Error('Invalid launch file');
  const handle = openSync(file, 'r');
  try {
    const current = fstatSync(handle, { bigint: true });
    if (!current.isFile() || current.nlink !== 1n || current.dev !== entry.dev || current.ino !== entry.ino) throw new Error('Invalid launch file');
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

function isGrant(value: unknown): value is LaunchGrant {
  return object(value) && match(value.id, launchCredential) && match(value.identity, hexDigest)
    && typeof value.projectRoot === 'string' && path.isAbsolute(value.projectRoot) && isLaunchRuntime(value.runtime)
    && match(value.ownerProof, /^[A-Za-z0-9_-]{1,8192}$/)
    && (value.secretHash === undefined && value.publicKey === undefined
      || match(value.secretHash, hexDigest) && match(value.publicKey, /^[A-Za-z0-9_-]{59}$/));
}

export function readLaunchRegistry(directory: string, installation: string): LaunchRegistry {
  const value = readRegularJson(launchRegistryPath(directory, installation), 128 * 1024);
  if (value === undefined) return { version: 1, installation, grants: [] };
  if (!object(value) || value.version !== 1 || value.installation !== installation || !Array.isArray(value.grants)
    || !value.grants.every(isGrant) || new Set(value.grants.map(item => item.identity)).size !== value.grants.length
    || new Set(value.grants.map(item => item.id)).size !== value.grants.length) throw new Error('Invalid launch registry');
  return { version: 1, installation, grants: value.grants };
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

export function signLaunchRequest(request: Omit<LaunchRequest, 'signature'>, installation: string, secret: string): LaunchRequest {
  return { ...request, signature: sign(null, signedRequest(request, installation), privateKey(secret)).toString('base64url') };
}

export function launchRequestCurrent(request: LaunchRequest, now = Date.now()): boolean {
  return request.expires > now && request.expires <= now + launchRequestLifetime;
}

export function validateLaunchRequest(directory: string, installation: string, nonce: string): { request: LaunchRequest; grant: LaunchGrant } | undefined {
  if (!launchCredential.test(nonce)) return;
  const value = readRegularJson(launchRequestPath(directory, nonce), 2048);
  if (!object(value) || Object.keys(value).length !== 6 || value.nonce !== nonce || !match(value.id, launchCredential) || !validPort(value.port)
    || !match(value.callbackToken, launchCredential) || typeof value.expires !== 'number' || !Number.isSafeInteger(value.expires)
    || !match(value.signature, /^[A-Za-z0-9_-]{86}$/)) return;
  const request = { id: value.id, nonce, port: value.port, callbackToken: value.callbackToken, expires: value.expires, signature: value.signature };
  if (!launchRequestCurrent(request)) return;
  const grant = readLaunchRegistry(directory, installation).grants.find(item => item.id === request.id);
  if (!grant?.publicKey || !verify(null, signedRequest(request, installation),
    createPublicKey({ key: Buffer.from(grant.publicKey, 'base64url'), format: 'der', type: 'spki' }), Buffer.from(request.signature, 'base64url'))
    || externalAiWorkspaceIdentity(grant.projectRoot)?.identity !== grant.identity) return;
  return { request, grant };
}

export function consumeLaunchRequest(directory: string, installation: string, nonce: string) {
  const validated = validateLaunchRequest(directory, installation, nonce);
  if (validated) unlinkSync(launchRequestPath(directory, nonce));
  return validated;
}

export function parseLaunchEndpoint(value: unknown): LaunchEndpoint | undefined {
  if (!object(value) || !validPort(value.port) || !match(value.token, launchCredential) || typeof value.expires !== 'number'
    || !Number.isSafeInteger(value.expires) || value.expires <= Date.now() || value.expires > Date.now() + launchEndpointLifetime) return;
  return { port: value.port, token: value.token, expires: value.expires };
}

type SealedEndpoint = { iv: string; data: string; tag: string };
type CallbackIntent = Pick<LaunchRequest, 'nonce' | 'callbackToken'>;
const callbackKey = (secret: string, purpose: 'endpoint' | 'acknowledgement') =>
  createHmac('sha256', Buffer.from(secret, 'base64url')).update(`ans-mcp-launch-${purpose}`).digest();

/** A loopback port is not an identity. A listener taking over the port cannot read the endpoint or acknowledge it. */
export function sealLaunchEndpoint(endpoint: LaunchEndpoint, { nonce, callbackToken }: CallbackIntent): SealedEndpoint {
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

export function openLaunchEndpoint(input: unknown, launch: CallbackIntent): { endpoint: LaunchEndpoint; acknowledgement: string } | undefined {
  if (!object(input) || Object.keys(input).length !== 3 || !match(input.iv, /^[A-Za-z0-9_-]{16}$/)
    || !match(input.data, /^[A-Za-z0-9_-]{1,400}$/) || !match(input.tag, /^[A-Za-z0-9_-]{22}$/)) return;
  try {
    const sealed = { iv: input.iv, data: input.data, tag: input.tag };
    const decipher = createDecipheriv('aes-256-gcm', callbackKey(launch.callbackToken, 'endpoint'), Buffer.from(sealed.iv, 'base64url'));
    decipher.setAAD(Buffer.from(launch.nonce));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64url'));
    const payload = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64url')), decipher.final()]);
    const endpoint = parseLaunchEndpoint(JSON.parse(payload.toString('utf8')));
    if (endpoint) return { endpoint, acknowledgement: launchCallbackAcknowledgement(launch, sealed) };
  } catch { /* Reject an unauthenticated or malformed endpoint. */ }
}
