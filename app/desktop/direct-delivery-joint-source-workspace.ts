import { lstat, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { mainT } from './i18n.ts';
import type { DirectCandidateEvidence, DirectFileBinding, DirectJointSource } from '../../src/model/direct-delivery.ts';
import { checkedFile, checkInventory, coversFile, fileDigest, FileDeliveryError, localFilePathAllowed, missing, readJson,
  readRegular, requireFileCondition, stable, writeJson, type FileEntry } from './direct-delivery-file-store.ts';

export type JointBundle = { sources: DirectJointSource[]; evidence: DirectCandidateEvidence[]; current: () => boolean;
  accepts: (binding: DirectFileBinding) => boolean };
type Stamp = { dev: number; ino: number; ctimeMs: number; mtimeMs: number };
type Journal = { binding: DirectFileBinding; files: FileEntry[]; digest: string };
type Current = () => boolean;
const journalPath = (dir: string) => path.join(dir, 'joint-inputs.json');
const stampPath = (dir: string) => path.join(dir, 'joint-stamps.json');
const stamp = ({ dev, ino, ctimeMs, mtimeMs }: Stamp): Stamp => ({ dev, ino, ctimeMs, mtimeMs });
const drift = () => new FileDeliveryError('joint-copy-drift', mainT('main.directDelivery.workerCopyConflict'));
const absent = async (file: string) => lstat(file).then(() => false, error => {
  if (!missing(error)) throw error;
  return true;
});

function active(bundle: JointBundle, current: Current) {
  requireFileCondition(current() && bundle.current(), 'joint-source-stale', mainT('main.directDelivery.fileAuthorizationChanged'));
}

function checkScope(binding: DirectFileBinding, files: FileEntry[]) {
  checkInventory(files);
  const paths = binding.paths.map(file => file.toLowerCase());
  requireFileCondition(files.length && files.every(file => !coversFile(file.path.toLowerCase(), paths)),
    'joint-copy-conflict', mainT('main.directDelivery.workerBindingDrift'));
}

function manifest(binding: DirectFileBinding, bundle: JointBundle): Journal {
  requireFileCondition(bundle.accepts(binding), 'joint-worker-mismatch', mainT('main.directDelivery.workerBindingDrift'));
  const files = bundle.evidence.map(({ path, sha256, size }) => ({ path, sha256, size }));
  checkScope(binding, files);
  requireFileCondition(files.length === bundle.sources.length && files.every((file, index) => {
    const source = bundle.sources[index]!;
    const text = bundle.evidence[index]!.text;
    return file.path === source.path && source.sha256 === file.sha256 && typeof text === 'string'
      && Buffer.byteLength(text) === file.size && fileDigest(text) === file.sha256;
  }), 'joint-copy-conflict', mainT('main.directDelivery.workerCopyConflict'));
  return { binding, files, digest: fileDigest(stable(bundle.sources)) };
}

async function inspect(binding: DirectFileBinding, file: FileEntry) {
  const target = await checkedFile(binding.workspaceRoot, file.path);
  const record = target && await readRegular(target);
  if (!record || record.hash !== file.sha256 || record.bytes.length !== file.size || (record.info.mode & 0o222)) throw drift();
  return stamp(record.info);
}

export async function requireCleanJoint(dir: string) {
  if (!await absent(journalPath(dir)) || !await absent(stampPath(dir))) throw drift();
}

// The journal lives outside the worker's directory and precedes every copy.
// A raced, linked, replaced or unidentifiable file keeps the binding quarantined.
export async function recoverJointInputs(dir: string, binding: DirectFileBinding) {
  const journal = await readJson<Journal>(journalPath(dir));
  if (!journal) return requireCleanJoint(dir);
  if (stable(binding) !== stable(journal.binding)) throw drift();
  checkScope(binding, journal.files);
  const stamps = await readJson<Stamp[]>(stampPath(dir));
  let unsafe = false;
  for (const [index, file] of journal.files.entries()) {
    try {
      const target = await checkedFile(binding.workspaceRoot, file.path);
      if (!target || await absent(target)) continue;
      const observed = await inspect(binding, file);
      if (!stamps || stable(observed) !== stable(stamps[index])) throw drift();
      await unlink(target);
    } catch { unsafe = true; }
  }
  if (unsafe) throw drift();
  if (stamps) await unlink(stampPath(dir));
  await unlink(journalPath(dir));
}

export async function stageJointInputs(dir: string, binding: DirectFileBinding, bundle: JointBundle, current: Current) {
  active(bundle, current);
  await requireCleanJoint(dir);
  const journal = manifest(binding, bundle);
  for (const file of journal.files) {
    const target = await checkedFile(binding.workspaceRoot, file.path);
    requireFileCondition(localFilePathAllowed(binding.workspaceRoot, file.path) && (!target || await absent(target)),
      'joint-copy-conflict', mainT('main.directDelivery.workerCopyConflict'));
  }
  await writeJson(journalPath(dir), journal);
  try {
    const stamps: Stamp[] = [];
    for (const [index, file] of journal.files.entries()) {
      const target = (await checkedFile(binding.workspaceRoot, file.path, true))!;
      active(bundle, current);
      const handle = await open(target, 'wx', 0o600);
      const created = await handle.stat().catch(async error => { await handle.close(); throw error; });
      try {
        active(bundle, current);
        await handle.writeFile(bundle.evidence[index]!.text!);
        await handle.chmod(0o400);
        await handle.sync();
      } finally { await handle.close(); }
      const observed = await inspect(binding, file);
      if (created.dev !== observed.dev || created.ino !== observed.ino) throw drift();
      stamps.push(observed);
    }
    await writeJson(stampPath(dir), stamps);
    active(bundle, current);
  } catch (error) {
    await recoverJointInputs(dir, binding);
    throw error;
  }
}

export async function checkJointInputs(dir: string, binding: DirectFileBinding, bundle: JointBundle, current: Current) {
  active(bundle, current);
  const expected = manifest(binding, bundle);
  const stamps = await readJson<Stamp[]>(stampPath(dir));
  if (stable(expected) !== stable(await readJson(journalPath(dir))) || stamps?.length !== expected.files.length) throw drift();
  for (const [index, file] of expected.files.entries()) {
    if (stable(await inspect(binding, file)) !== stable(stamps[index])) throw drift();
  }
  active(bundle, current);
}
