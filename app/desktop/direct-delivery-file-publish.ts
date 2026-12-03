import { mainT } from "./i18n.ts";
import { link, rename, unlink } from "node:fs/promises";
import path from "node:path";
import type { DirectFileChange } from "../../src/model/direct-delivery.ts";
import {
  checkedDirectory, checkedFile, exclusiveConflict, fileDigest, missing, readJson, readRegular, requireFileCondition, stable,
  writeJson, writePrivate, type FileBytes,
} from "./direct-delivery-file-store.ts";

type PublishInput = {
  projectRoot: string;
  journalRoot: string;
  approvalId: string;
  approvalDigest: string;
  changes: readonly DirectFileChange[];
  readAfter(path: string): Promise<Buffer>;
  current(): boolean;
};

type PublicationReceipt = { id: string; files: readonly string[] };
type Operation = { id: string; approval: string; changes: readonly DirectFileChange[] };

const sameInode = (a: FileBytes, b: FileBytes): boolean => a.info.dev === b.info.dev && a.info.ino === b.info.ino;

function requireCurrent(input: PublishInput): void {
  requireFileCondition(input.current(), "delivery-publish-approval-drift", mainT("main.directDelivery.publishApprovalChanged"));
}

function noDrift(condition: unknown, file: string): asserts condition {
  requireFileCondition(condition, "delivery-publish-file-conflict", mainT("main.directDelivery.publishConflict", { path: file }));
}

function namesFor(staging: string, change: DirectFileChange): { backup: string; pending: string } {
  const key = fileDigest(change.path);
  return { backup: path.join(staging, key + ".original"), pending: path.join(staging, key + ".candidate") };
}

async function readTarget(projectRoot: string, change: DirectFileChange, allowHardlinks = false) {
  const target = await checkedFile(projectRoot, change.path);
  return target ? readRegular(target, allowHardlinks) : undefined;
}

async function inspectChange(projectRoot: string, staging: string, change: DirectFileChange, recovering: boolean) {
  const { backup, pending } = namesFor(staging, change);
  const original = await readRegular(backup);
  const staged = await readRegular(pending, true);
  const current = await readTarget(projectRoot, change, true);
  if (!recovering) {
    noDrift(!original && !staged && (current?.hash ?? null) === change.before && (!current || current.info.nlink === 1), change.path);
  } else {
    noDrift(!original || original.hash === change.before, change.path);
    noDrift(!staged || staged.hash === change.after, change.path);
    const allowed = original || change.before === null
      ? !current || current.hash === change.after
      : current?.hash === change.before;
    noDrift(allowed && (!current || current.info.nlink === 1 || !!staged && sameInode(current, staged)), change.path);
  }
  return { original, staged, current };
}

async function applyChange(input: PublishInput, staging: string, change: DirectFileChange): Promise<void> {
  requireCurrent(input);
  const { backup, pending } = namesFor(staging, change);
  const state = await inspectChange(input.projectRoot, staging, change, true);
  if (state.current?.hash === change.after) {
    if (state.staged && sameInode(state.current, state.staged)) {
      await writePrivate(pending, state.staged.bytes);
      await unlink(pending);
    }
    return;
  }
  if (change.after !== null) {
    const bytes = await input.readAfter(change.path);
    requireFileCondition(fileDigest(bytes) === change.after, "delivery-publish-candidate-drift", mainT("main.directDelivery.publishCandidateChanged", { path: change.path }));
    const mode = (state.original ?? state.current)?.info.mode;
    await writePrivate(pending, bytes, mode === undefined ? 0o600 : mode & 0o777);
  }
  const target = await checkedFile(input.projectRoot, change.path, change.after !== null);
  if (!state.original && change.before !== null) {
    requireCurrent(input);
    const actual = target ? await readRegular(target) : undefined;
    noDrift(target && actual?.hash === change.before, change.path);
    // Move the exact original into the operation journal before publishing its replacement.
    await rename(target, backup);
    const displaced = await readRegular(backup);
    if (displaced?.hash !== change.before) {
      // Keep a raced external edit. An already recreated target is never overwritten.
      await link(backup, target).then(() => unlink(backup), error => { if (!exclusiveConflict(error)) throw error; });
      noDrift(false, change.path);
    }
  }
  if (change.after === null) return;
  requireCurrent(input);
  noDrift(target && !!await checkedFile(input.projectRoot, change.path), change.path);
  await link(pending, target).catch(error => { if (!exclusiveConflict(error)) throw error; });
  const completed = await inspectChange(input.projectRoot, staging, change, true);
  noDrift(completed.current?.hash === change.after, change.path);
  if (completed.staged && sameInode(completed.current, completed.staged)) await unlink(pending);
}

async function clearActiveClaim(file: string, operation: Operation): Promise<void> {
  if (stable(await readJson<Operation>(file)) === stable(operation)) {
    await unlink(file).catch(error => { if (!missing(error)) throw error; });
  }
}

/** Publish only the exact approved changes. The journal retains original bytes across an interrupted write. */
export async function publishDirectFiles(input: PublishInput): Promise<PublicationReceipt> {
  requireCurrent(input);
  const id = fileDigest(stable([input.journalRoot, input.approvalId, input.approvalDigest]));
  const operation = { id, approval: input.approvalDigest, changes: input.changes };
  const receipt = { id, files: input.changes.map(change => change.path) };
  const journalFile = path.join(input.journalRoot, id + ".intent.json");
  const receiptFile = path.join(input.journalRoot, id + ".receipt.json");
  const journal = (await checkedDirectory(input.projectRoot, [".ans", "direct-file-publication"], true))!;
  const activeFile = path.join(journal, "active.json");
  const saved = await readJson<PublicationReceipt>(receiptFile);
  if (saved) {
    requireFileCondition(stable(saved) === stable(receipt), "delivery-receipt-drift", mainT("main.directDelivery.publishReceiptMismatch"));
    await clearActiveClaim(activeFile, operation);
    return saved;
  }
  const claim = await readJson<Operation>(activeFile);
  requireFileCondition(!claim || stable(claim) === stable(operation), "delivery-publish-other-active", mainT("main.directDelivery.publishOtherActive"));
  const prior = await readJson<Operation>(journalFile);
  requireFileCondition(!prior || stable(prior) === stable(operation), "delivery-publish-intent-drift", mainT("main.directDelivery.publishIntentMismatch"));
  const staging = (await checkedDirectory(journal, [id.slice(0, 24)], true))!;
  for (const change of input.changes) {
    await inspectChange(input.projectRoot, staging, change, !!claim && !!prior);
    if (change.after !== null) {
      requireFileCondition(fileDigest(await input.readAfter(change.path)) === change.after,
        "delivery-publish-candidate-drift", mainT("main.directDelivery.publishCandidateChanged", { path: change.path }));
    }
  }
  requireCurrent(input);
  // A durable intent is installed before the first target move. Both records must match on reuse.
  await writeJson(activeFile, operation);
  await writeJson(journalFile, operation);
  for (const change of input.changes) await applyChange(input, staging, change);
  for (const change of input.changes) {
    noDrift(((await readTarget(input.projectRoot, change))?.hash ?? null) === change.after, change.path);
  }
  requireCurrent(input);
  await writeJson(receiptFile, receipt);
  await clearActiveClaim(activeFile, operation);
  return receipt;
}
