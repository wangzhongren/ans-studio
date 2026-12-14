import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { mainT } from './i18n.ts';
import type { DirectFileBinding, DirectFileSnapshot, DirectSelfTest } from '../../src/model/direct-delivery.ts';
import type { DirectCommandArtifact, DirectWorkerTestInput } from '../../src/model/runtime.ts';
import { checkedDirectory, checkedRoot, fileDigest, includesPath, isAddress, isDigest, missing, portableFilePath,
  readJson, requireFileCondition, same, stable, writeJson } from './direct-delivery-file-store.ts';

type Project = Pick<DirectFileBinding, 'projectRoot' | 'deliveryId'>;
type Command = {
  roleId: string; turnId: string; toolCallId: string; argv: readonly string[]; reviewedBy: string;
  transport: { argv: readonly string[]; cwd: string }; auditDigest: string;
};
type Collection = Command & { outputRoot: string; outputs: readonly string[]; entries: readonly DirectWorkerTestInput[] };
type ArtifactFile = Omit<DirectCommandArtifact, 'receiptId'>;
type RecordBody = Project & { taskId: string; operationId: string; baseId: string; command: Command;
  entries: readonly DirectWorkerTestInput[]; files: readonly ArtifactFile[] };
type Store = Project & { records: string };
type Current = () => boolean;

const maxFiles = 8;
const maxBytes = 512 * 1024 * 1024;
const publicStore = ['.ans', 'deliverables'];

async function makeStaging(root: string, prefix: string): Promise<string> {
  const child = path.join(await checkedRoot(root), prefix + randomUUID().slice(0, 12));
  await mkdir(child, { mode: 0o700 });
  return child;
}

function requireActive(current: Current): void {
  requireFileCondition(current(), 'delivery-artifact-authorization-changed', 'Artifact authorization is no longer current.');
}

function namesAllowed(names: readonly string[]): boolean {
  return names.length > 0 && names.length <= maxFiles && new Set(names.map(name => name.toLowerCase())).size === names.length
    && names.every(name => name.length <= 120 && !name.includes('/') && portableFilePath(name));
}

function ownsEntry(original: Stats, actual: Stats): boolean {
  return original.dev === actual.dev && original.ino === actual.ino;
}

function unchanged(original: Stats, actual: Stats): boolean {
  return ownsEntry(original, actual) && original.size === actual.size && original.mtimeMs === actual.mtimeMs
    && original.ctimeMs === actual.ctimeMs && actual.isFile() && actual.nlink === 1;
}

async function removeOwnedDirectory(root: string, info: Stats): Promise<void> {
  // Check ownership and location before a recursive removal. A replaced link or directory remains untouched.
  const actual = await lstat(root).catch(error => { if (!missing(error)) throw error; return undefined; });
  if (!actual || !actual.isDirectory() || !ownsEntry(info, actual)) return;
  await checkedRoot(root);
  await rm(root, { recursive: true, force: true });
}

async function artifactBytes(root: string, name: string, limit: number, destination?: string): Promise<ArtifactFile> {
  const source = path.join(await checkedRoot(root), name);
  const original = await lstat(source).catch(error => { if (!missing(error)) throw error; return undefined; });
  requireFileCondition(original, 'delivery-artifact-file-missing', `Artifact ${name} is missing.`);
  requireFileCondition(original.isFile() && original.nlink === 1 && original.size > 0 && original.size <= limit,
    'delivery-artifact-file-unsafe', `Artifact ${name} must be a nonempty regular file within the declared capacity and without links.`);
  const input = await open(source, process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    requireFileCondition(unchanged(original, await input.stat()), 'delivery-artifact-file-changed', `Artifact ${name} changed before reading.`);
    const output = destination ? await open(destination, 'wx', 0o600) : undefined;
    try {
      const digest = createHash('sha256');
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let size = 0;
      while (size < original.size) {
        const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, original.size - size), size);
        if (!bytesRead) break;
        digest.update(buffer.subarray(0, bytesRead));
        if (output) {
          let offset = 0;
          while (offset < bytesRead) {
            const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset, size + offset);
            requireFileCondition(bytesWritten > 0, 'delivery-artifact-write-incomplete', `Artifact ${name} could not be written.`);
            offset += bytesWritten;
          }
        }
        size += bytesRead;
      }
      requireFileCondition(size === original.size && unchanged(original, await input.stat()) && unchanged(original, await lstat(source))
        && same(await checkedRoot(root), root), 'delivery-artifact-file-changed', `Artifact ${name} changed during verification.`);
      await output?.sync();
      return { path: name, size, sha256: digest.digest('hex') };
    } finally { await output?.close(); }
  } finally { await input.close(); }
}

async function artifactStore(workRoot: string, input: Project, create: boolean): Promise<Store | undefined> {
  const [privateRoot, projectRoot] = await Promise.all([checkedRoot(workRoot), checkedRoot(input.projectRoot)]);
  requireFileCondition(isAddress(input.deliveryId) && !includesPath(projectRoot, privateRoot) && !includesPath(privateRoot, projectRoot),
    'delivery-artifact-root-overlap', 'Artifact storage requires distinct project and application directories.');
  const records = await checkedDirectory(privateRoot, ['direct-artifacts', fileDigest(stable([projectRoot, input.deliveryId])).slice(0, 24)], create);
  return records ? { records, projectRoot, deliveryId: input.deliveryId } : undefined;
}

async function readRecord(store: Store, id: string): Promise<{ body: RecordBody; payload: string }> {
  requireFileCondition(isDigest(id), 'delivery-artifact-receipt-invalid', 'The artifact receipt identifier is invalid.');
  const directory = await checkedDirectory(store.records, [id]);
  const payload = directory && await checkedDirectory(directory, ['files']);
  const body = directory && await readJson<RecordBody>(path.join(directory, 'receipt.json'));
  requireFileCondition(body && payload && body.deliveryId === store.deliveryId && same(body.projectRoot, store.projectRoot)
    && fileDigest(stable(body)) === id && namesAllowed(body.files.map(file => file.path)),
  'delivery-artifact-receipt-invalid', 'The artifact receipt is missing or has changed.');
  return { body, payload };
}

function sourceIdentity(entries: readonly DirectWorkerTestInput[]): string {
  return fileDigest(stable(entries.map(({ path, sha256 }) => ({ path, sha256 })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)));
}

async function verifyArtifact(payload: string, expected: ArtifactFile, destination?: string): Promise<void> {
  const actual = await artifactBytes(payload, expected.path, expected.size, destination);
  requireFileCondition(actual.size === expected.size && actual.sha256 === expected.sha256,
    'delivery-artifact-digest-changed', `Artifact ${expected.path} does not match the approved SHA-256 and size.`);
}

/** Attach approved command output to the fixed worker scope. The binary data never enters the source store. */
export function createDirectCommandArtifactOutput(workRoot: string, binding: DirectFileBinding & { roleId: string }, current: Current,
  expectedOutputs?: readonly string[]) {
  const openOutputs = new Map<string, Stats>();
  const validateOutputs = (outputs: readonly string[]): void => {
    requireFileCondition(namesAllowed(outputs), 'delivery-artifact-scope-invalid', 'The approved artifact output names are invalid.');
    requireFileCondition(!expectedOutputs || outputs.every(name => expectedOutputs.includes(name)), 'delivery-artifact-retake-outside-scope',
      `Evidence repair can rebuild only these expected artifacts: ${expectedOutputs?.join(', ') ?? ''}.`);
  };
  return {
    validateOutputs,
    async prepare(): Promise<string> {
      requireActive(current);
      const parent = await checkedRoot(path.dirname(await checkedRoot(binding.workspaceRoot)));
      const output = await makeStaging(parent, 'out-');
      openOutputs.set(output, await lstat(output));
      return output;
    },
    async collect(input: Collection): Promise<readonly DirectCommandArtifact[]> {
      requireActive(current);
      const { outputRoot, outputs, entries, ...command } = input;
      validateOutputs(outputs);
      const original = openOutputs.get(outputRoot);
      requireFileCondition(original && ownsEntry(original, await lstat(await checkedRoot(outputRoot)))
        && command.roleId === binding.roleId && isDigest(command.auditDigest),
      'delivery-artifact-scope-invalid', 'The artifact path or command binding is invalid.');
      const names = [...outputs].sort();
      requireFileCondition(stable((await readdir(outputRoot)).sort()) === stable(names), 'delivery-artifact-output-mismatch',
        `Artifact directory must contain exactly the approved output files: ${names.join(', ')}.`);
      const store = (await artifactStore(workRoot, binding, true))!;
      const staging = await makeStaging(store.records, 'pending-');
      const stagingInfo = await lstat(staging);
      try {
        const payload = (await checkedDirectory(staging, ['files'], true))!;
        let remaining = maxBytes;
        const files: ArtifactFile[] = [];
        for (const name of names) {
          requireActive(current);
          const file = await artifactBytes(outputRoot, name, remaining, path.join(payload, name));
          files.push(file);
          remaining -= file.size;
        }
        requireFileCondition(ownsEntry(original, await lstat(await checkedRoot(outputRoot)))
          && stable((await readdir(outputRoot)).sort()) === stable(names), 'delivery-artifact-output-mismatch',
        'The approved artifact directory changed during collection.');
        const { projectRoot, deliveryId, taskId, operationId, baseId } = binding;
        const body: RecordBody = { projectRoot, deliveryId, taskId, operationId, baseId, command, entries, files };
        const receiptId = fileDigest(stable(body));
        await writeJson(path.join(staging, 'receipt.json'), body);
        requireActive(current);
        try { await rename(staging, path.join(store.records, receiptId)); }
        catch (error) {
          const prior = await readRecord(store, receiptId).catch(() => undefined);
          if (!prior) throw error;
          for (const file of files) await verifyArtifact(prior.payload, file);
        }
        return files.map(file => ({ ...file, receiptId }));
      } finally { await removeOwnedDirectory(staging, stagingInfo); }
    },
    async dispose(output: string): Promise<void> {
      const info = openOutputs.get(output);
      if (!info) return;
      openOutputs.delete(output);
      await removeOwnedDirectory(output, info);
    },
  };
}

type ReceiptSource = { binding: DirectFileBinding; test: DirectSelfTest; artifact: DirectCommandArtifact };
export type ArtifactEvidence = Project & { candidate: DirectFileSnapshot; artifacts: readonly DirectCommandArtifact[];
  receipts?: readonly ReceiptSource[] };

function matchesSource(body: RecordBody, source: ReceiptSource) {
  const { binding, test } = source;
  return body.taskId === binding.taskId && body.operationId === binding.operationId && body.baseId === binding.baseId
    && body.command.turnId === test.turnId && body.command.toolCallId === test.toolCallId && body.command.roleId === test.roleId
    && body.command.reviewedBy === test.reviewedBy && stable(body.command.argv) === stable(test.argv)
    && stable(body.command.transport.argv) === stable(test.process?.transport?.argv)
    && test.strictAudit?.status === 'passed' && test.strictAudit.digest === body.command.auditDigest
    && sourceIdentity(body.entries) === sourceIdentity(test.inputs ?? []);
}

function groups(artifacts: readonly DirectCommandArtifact[]): Map<string, DirectCommandArtifact[]> {
  const byReceipt = new Map<string, DirectCommandArtifact[]>();
  for (const artifact of artifacts) {
    const files = byReceipt.get(artifact.receiptId) ?? [];
    files.push(artifact);
    byReceipt.set(artifact.receiptId, files);
  }
  return byReceipt;
}

async function candidateArtifacts(workRoot: string, input: ArtifactEvidence, use: (
  id: string, files: readonly DirectCommandArtifact[], payload: string) => Promise<void>): Promise<void> {
  if (!input.artifacts.length) return;
  const store = await artifactStore(workRoot, input, false);
  requireFileCondition(store, 'delivery-artifact-store-missing', 'The approved artifact store is unavailable.');
  const source = sourceIdentity(input.candidate.files);
  for (const [id, files] of groups(input.artifacts)) {
    const { body, payload } = await readRecord(store, id);
    requireFileCondition(sourceIdentity(body.entries) === source && namesAllowed(files.map(file => file.path)) && files.every(file =>
      body.files.some(expected => expected.path === file.path && expected.size === file.size && expected.sha256 === file.sha256)
      && (!input.receipts || input.receipts.some(row => stable(row.artifact) === stable(file) && matchesSource(body, row)))),
    'delivery-artifact-candidate-mismatch', 'The artifact receipt does not match the frozen candidate and approved file list.');
    await use(id, files, payload);
  }
}

export async function readDirectCommandArtifacts(workRoot: string, input: ArtifactEvidence, current: Current) {
  const available = new Map<string, DirectCommandArtifact>();
  const conflicts = new Set<string>();
  const unavailable: string[] = [];
  for (const artifacts of groups(input.artifacts).values()) {
    requireActive(current);
    try {
      await candidateArtifacts(workRoot, { ...input, artifacts }, async (_id, files, payload) => {
        for (const file of files) await verifyArtifact(payload, file);
        for (const file of files) {
          const name = file.path.toLowerCase();
          if (conflicts.has(name)) continue;
          const prior = available.get(name);
          // The receipt digest cannot establish recency. Never publish ambiguous bytes.
          if (prior && (prior.sha256 !== file.sha256 || prior.size !== file.size || prior.path !== file.path)) {
            conflicts.add(name);
            available.delete(name);
            unavailable.push(mainT('main.directDelivery.workerIntegrationConflict', { path: file.path }));
          } else available.set(name, file);
        }
      });
    } catch (error) {
      if (unavailable.length < 8) unavailable.push(error instanceof Error ? error.message : String(error));
    }
  }
  requireActive(current);
  return { artifacts: [...available.values()], unavailable };
}

export function directCommandArtifactPath(candidateId: string, artifact: DirectCommandArtifact): string {
  requireFileCondition(isDigest(candidateId) && isDigest(artifact.receiptId) && namesAllowed([artifact.path]),
    'delivery-artifact-path-invalid', 'The publication artifact address is invalid.');
  return [...publicStore, candidateId.slice(0, 20), artifact.receiptId.slice(0, 20), artifact.path].join('/');
}

export async function preflightDirectCommandArtifacts(workRoot: string, input: ArtifactEvidence, current: Current): Promise<void> {
  requireActive(current);
  if (input.receipts && input.artifacts.length) {
    const names = new Set(input.artifacts.map(file => file.path.toLowerCase()));
    const contenders = input.receipts.map(row => row.artifact).filter(file => names.has(file.path.toLowerCase()));
    if (contenders.length > names.size) {
      const checked = await readDirectCommandArtifacts(workRoot, { ...input, artifacts: contenders }, current);
      requireFileCondition(checked.artifacts.length === names.size,
        'delivery-artifact-conflict', checked.unavailable.join('\n') || mainT('main.directDelivery.fileVerificationFailed'));
    }
  }
  await candidateArtifacts(workRoot, input, async (_id, files, payload) => {
    const target = await checkedDirectory(input.projectRoot, directCommandArtifactPath(input.candidate.id, files[0]!).split('/').slice(0, -1));
    for (const file of files) {
      requireActive(current);
      await verifyArtifact(payload, file);
      if (target) await verifyArtifact(target, file);
    }
  });
  requireActive(current);
}

/** Export under a managed directory excluded from source scans, with an immutable destination per receipt. */
export async function publishDirectCommandArtifacts(workRoot: string, input: ArtifactEvidence, current: Current): Promise<string[]> {
  const published: string[] = [];
  await candidateArtifacts(workRoot, input, async (_id, files, payload) => {
    requireActive(current);
    const publishPath = directCommandArtifactPath(input.candidate.id, files[0]!);
    const folders = publishPath.split('/').slice(0, -1);
    const name = folders.pop()!;
    const approveRoot = (await checkedDirectory(input.projectRoot, folders, true))!;
    const existing = await checkedDirectory(approveRoot, [name]);
    if (existing) {
      for (const file of files) await verifyArtifact(existing, file);
    } else {
      const staging = await makeStaging(approveRoot, 'pending-');
      const stagingInfo = await lstat(staging);
      try {
        for (const file of files) await verifyArtifact(payload, file, path.join(staging, file.path));
        requireActive(current);
        try { await rename(staging, path.join(approveRoot, name)); }
        catch (error) {
          const prior = await checkedDirectory(approveRoot, [name]);
          if (!prior) throw error;
          for (const file of files) await verifyArtifact(prior, file);
        }
      } finally { await removeOwnedDirectory(staging, stagingInfo); }
    }
    requireActive(current);
    for (const file of files) published.push(directCommandArtifactPath(input.candidate.id, file));
  });
  return published;
}
