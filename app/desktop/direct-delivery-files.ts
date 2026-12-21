import { mainT } from "./i18n.ts";
import path from "node:path";
import type { DirectCandidateEvidence, DirectDelivery, DirectFileBinding, DirectFileChange, DirectFileDeliverySnapshot, DirectFileSnapshot, DirectFileWorkerReceipt } from "../../src/model/direct-delivery.ts";
import type { DurableResult } from "../../src/model/durable-workflow.ts";
import type { ExecutionContractPathUse } from "../../src/service/durable-workflow/execution-contract.ts";
import {
  checkedDirectory, checkedFile, checkedRoot, checkInventory, coversFile, fileDigest, FileDeliveryError, includesPath,
  isAddress, isDigest, localFilePathAllowed, maxFiles, portableFilePath, readJson, readRegular, requireFileCondition,
  same, scanFiles, stable, writeJson, writePrivate, type FileEntry,
} from "./direct-delivery-file-store.ts";
import { publishDirectFiles } from "./direct-delivery-file-publish.ts";
import type { revisionSource } from "./direct-delivery-change.ts";
import { prepareWorkerWorkspace, readWorkerWorkspace, verifyWorkerWorkspace } from "./direct-delivery-worker-workspace.ts";
import { checkJointInputs, recoverJointInputs, requireCleanJoint, stageJointInputs, type JointBundle } from "./direct-delivery-joint-source-workspace.ts";
import { createDirectCommandArtifactOutput, preflightDirectCommandArtifacts, publishDirectCommandArtifacts, readDirectCommandArtifacts,
  type ArtifactEvidence } from "./direct-delivery-artifacts.ts";

type Project = { projectRoot: string; deliveryId: string };
type Operation = Project & { operationId: string };
type Current = () => boolean;
type Context = Project & { profileRoot: string; blobs: string; snapshots: string; workers: string; publications: string };
type WorkerSettlement = { receipt: DirectFileWorkerReceipt; files: readonly FileEntry[] };
type ReplayItem = { id: string; dependsOn: readonly string[]; paths: readonly string[]; receipts: readonly DirectFileWorkerReceipt[] };
type Revision = ReturnType<typeof revisionSource>;
type RebasedCandidate = { snapshot: DirectFileSnapshot; completedSnapshot?: DirectFileSnapshot;
  excludedPaths?: readonly string[]; itemIds: readonly string[]; taskIds: readonly string[] };
type ExpectedWrite = { path: string; digest: string };
type Preview = Project & { baseline: DirectFileSnapshot; candidate: DirectFileSnapshot; writePaths: readonly string[] };
type Publication = Preview & { snapshot: DirectFileDeliverySnapshot; contractSha256: string; reportSha256: string; approval: { id: string; digest: string } };

function active(current: Current): void {
  requireFileCondition(current(), "delivery-file-authorization-changed", mainT("main.directDelivery.fileAuthorizationChanged"));
}

async function attempt<T>(fn: () => Promise<T>): Promise<DurableResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    return { ok: false, code: error instanceof FileDeliveryError ? error.code : "delivery-file-operation-failed",
      message: error instanceof Error ? error.message : mainT("main.directDelivery.fileVerificationFailed") };
  }
}

function snapshotFor(operationId: string, files: readonly FileEntry[]): DirectFileSnapshot {
  checkInventory(files);
  return { id: fileDigest(stable({ operationId, files })), operationId, files };
}

function operationFile(directory: string, operationId: string): string {
  requireFileCondition(isAddress(operationId), "delivery-operation-invalid", mainT("main.directDelivery.fileOperationInvalid"));
  return path.join(directory, fileDigest(operationId) + ".json");
}

function fileChanges(base: readonly FileEntry[], tip: readonly FileEntry[]): DirectFileChange[] {
  const previous = new Map(base.map(file => [file.path, file.sha256]));
  const next = new Map(tip.map(file => [file.path, file.sha256]));
  const files = new Set([...previous.keys(), ...next.keys()]);
  return [...files].sort().flatMap(path => {
    const before = previous.get(path) ?? null;
    const after = next.get(path) ?? null;
    return before === after ? [] : [{ path, before, after }];
  });
}

function verifyWorkerChanges(binding: DirectFileBinding, files: readonly FileEntry[], changes: readonly DirectFileChange[],
  allowUnchanged: boolean | undefined, expectedWrites: readonly ExpectedWrite[] | undefined): void {
  requireFileCondition(allowUnchanged || changes.length > 0, "delivery-worker-no-change", mainT("main.directDelivery.workerNoChange"));
  requireFileCondition(changes.every(change => coversFile(change.path, binding.paths)),
    "delivery-worker-out-of-scope", mainT("main.directDelivery.workerOutsideScope"));
  if (expectedWrites === undefined) return;
  const expected = new Map<string, string>();
  for (const write of expectedWrites) {
    requireFileCondition(portableFilePath(write.path) && !write.path.endsWith("/") && coversFile(write.path, binding.paths) && isDigest(write.digest),
      "delivery-worker-write-receipt-drift", mainT("main.directDelivery.workerWriteReceiptInvalid"));
    expected.set(write.path, write.digest);
  }
  const actual = new Map(files.map(file => [file.path, file.sha256]));
  const unmatchedWrite = [...expected].find(([path, digest]) => actual.get(path) !== digest)?.[0];
  const unrecordedChange = changes.find(change => expected.get(change.path) !== change.after)?.path;
  const unmatched = unmatchedWrite ?? unrecordedChange;
  requireFileCondition(!unmatched, "delivery-worker-write-receipt-drift", mainT("main.directDelivery.workerWriteReceiptMismatch", { path: unmatched ?? "" }));
}

async function capture(context: Context, root: string, current: Current): Promise<FileEntry[]> {
  return scanFiles(root, async (file, bytes) => {
    active(current);
    await writePrivate(path.join(context.blobs, file.sha256), bytes);
  });
}

async function readBlob(ctx: Context, file: FileEntry): Promise<Buffer> {
  requireFileCondition(isDigest(file.sha256), "delivery-blob-invalid", mainT("main.directDelivery.fileDigestInvalid"));
  const blob = await readRegular(path.join(ctx.blobs, file.sha256), true);
  requireFileCondition(blob && blob.hash === file.sha256 && blob.bytes.length === file.size,
    "delivery-blob-drift", mainT("main.directDelivery.fileReadbackMismatch", { path: file.path }));
  return blob.bytes;
}

/** Return bounded UTF-8 head and tail slices, with exact byte locations in the already verified blob. */
function candidateTextExcerpts(bytes: Buffer, budget: number): NonNullable<DirectCandidateEvidence['textExcerpts']> {
  const span = Math.min(8 * 1024, Math.floor(budget / 2));
  if (span < 512 || bytes.length <= 2 * span || bytes.includes(0)) return [];
  const continuation = (offset: number) => (bytes[offset]! & 0xc0) === 0x80;
  let headEnd = span;
  let tailStart = bytes.length - span;
  while (headEnd > 0 && continuation(headEnd)) headEnd -= 1;
  while (tailStart < bytes.length && continuation(tailStart)) tailStart += 1;
  try {
    const decode = (fromByte: number, toByte: number) => ({ fromByte, toByte,
      text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(fromByte, toByte)) });
    return [decode(0, headEnd), decode(tailStart, bytes.length)];
  } catch { return []; }
}

async function loadSnapshot(ctx: Context, snapshot: DirectFileSnapshot): Promise<DirectFileSnapshot> {
  const record = await readJson<DirectFileSnapshot>(operationFile(ctx.snapshots, snapshot.operationId));
  requireFileCondition(record && stable(record) === stable(snapshot) && snapshotFor(record.operationId, record.files).id === record.id,
    "delivery-snapshot-drift", mainT("main.directDelivery.fileSnapshotMismatch"));
  return record;
}

async function persistSnapshot(ctx: Context, operationId: string, files: readonly FileEntry[]): Promise<DirectFileSnapshot> {
  const snapshot = snapshotFor(operationId, files);
  await writeJson(operationFile(ctx.snapshots, operationId), snapshot);
  return snapshot;
}

async function workerDir(ctx: Context, operationId: string): Promise<string> {
  requireFileCondition(isAddress(operationId), "delivery-operation-invalid", mainT("main.directDelivery.workerOperationInvalid"));
  return (await checkedDirectory(ctx.workers, [fileDigest(operationId).slice(0, 24)], true))!;
}

async function readWorkerBinding(ctx: Context, dir: string, binding: DirectFileBinding): Promise<void> {
  await readRecordedBinding(dir, binding);
  await readWorkerWorkspace({ ...binding, profileRoot: ctx.profileRoot }, dir, binding.workspaceRoot);
}

async function readRecordedBinding(dir: string, binding: DirectFileBinding): Promise<void> {
  const saved = await readJson<DirectFileBinding>(path.join(dir, "binding.json"));
  requireFileCondition(saved && stable(saved) === stable(binding),
    "delivery-worker-binding-drift", mainT("main.directDelivery.workerBindingDrift"));
}

async function readSettlement(dir: string, receipt: DirectFileWorkerReceipt): Promise<WorkerSettlement> {
  const saved = await readJson<WorkerSettlement>(path.join(dir, "settled.json"));
  const payload = { binding: receipt.binding, changes: receipt.changes };
  requireFileCondition(saved && stable(saved.receipt) === stable(receipt)
    && fileDigest(stable({ payload, files: saved.files })) === receipt.id,
  "delivery-integration-receipt-drift", mainT("main.directDelivery.workerHandbackInvalid"));
  checkInventory(saved.files);
  return saved;
}

function inventory(files: ReadonlyMap<string, FileEntry>): FileEntry[] {
  return [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Each item is admitted in full, with its actual changed files still at the recorded before hash. */
async function replayItem(ctx: Context, item: ReplayItem, files: ReadonlyMap<string, FileEntry>,
  previousTasks: ReadonlySet<string>, current: Current, frozen?: ReadonlySet<string>): Promise<{ files: Map<string, FileEntry>; taskIds: string[] }> {
  const candidate = new Map(files);
  const taskIds = new Set<string>();
  for (const receipt of item.receipts) {
    active(current);
    const { binding } = receipt;
    const integrated = frozen?.has(receipt.id);
    requireFileCondition(same(binding.projectRoot, ctx.projectRoot) && binding.deliveryId === ctx.deliveryId
      && !previousTasks.has(binding.taskId) && !taskIds.has(binding.taskId) && (integrated || receipt.changes.length > 0),
    "delivery-rebase-address-drift", mainT("main.directDelivery.archivedHandbackMismatch"));
    taskIds.add(binding.taskId);
    const dir = await workerDir(ctx, binding.operationId);
    await readRecordedBinding(dir, binding);
    const saved = await readSettlement(dir, receipt);
    const after = new Map(saved.files.map(file => [file.path, file]));
    for (const change of receipt.changes) {
      const entry = after.get(change.path);
      requireFileCondition(coversFile(change.path, binding.paths) && coversFile(change.path, item.paths)
        && (integrated || (candidate.get(change.path)?.sha256 ?? null) === change.before) && (entry?.sha256 ?? null) === change.after,
      "delivery-rebase-scope-drift", mainT("main.directDelivery.archivedHandbackDrift", { path: change.path }));
      // Its final state, including any subsequent deletion, was checked against the frozen inventory.
      if (integrated) continue;
      if (entry) {
        await readBlob(ctx, entry);
        candidate.set(change.path, entry);
      } else candidate.delete(change.path);
    }
  }
  checkInventory(inventory(candidate));
  return { files: candidate, taskIds: [...taskIds] };
}

async function makePreview(ctx: Context, input: Preview): Promise<DirectFileDeliverySnapshot> {
  const [baseline, candidate] = await Promise.all([loadSnapshot(ctx, input.baseline), loadSnapshot(ctx, input.candidate)]);
  for (const file of candidate.files) await readBlob(ctx, file);
  const changes = fileChanges(baseline.files, candidate.files);
  requireFileCondition(changes.length > 0 && changes.every(change => coversFile(change.path, input.writePaths)),
    "delivery-snapshot-out-of-scope", mainT("main.directDelivery.candidateOutsideScope"));
  const view = { baselineId: baseline.id, candidateId: candidate.id, changes };
  return { ...view, digest: fileDigest(stable(view)) };
}

/** Overlapping scopes are legal only for one role's dependency-ordered items. */
function revisionOwners(contract: Revision["previous"], file: string) {
  const items = contract.workItems.filter(item => coversFile(file, item.paths));
  const role = contract.roles.find(role => role.id === items[0]?.roleId);
  const ancestors = items.map(item => {
    const seen = new Set<string>();
    const pending = [...item.dependsOn];
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      pending.push(...(contract.workItems.find(parent => parent.id === id)?.dependsOn ?? []));
    }
    return seen;
  });
  requireFileCondition(!items.length || role && coversFile(file, role.writePaths) && items.every((item, i) =>
    item.roleId === role.id && !ancestors[i]!.has(item.id) && items.slice(0, i).every((other, j) =>
      ancestors[i]!.has(other.id) || ancestors[j]!.has(item.id))),
  "delivery-rebase-owner-conflict", mainT("main.directDelivery.workerIntegrationConflict", { path: file }));
  return items.map((item, i) => ({ ...item, ancestors: ancestors[i]! }));
}

/** Restore only the approved delta. A frozen deletion has no payload and must stay a deletion. */
async function revisionFiles(ctx: Context, base: DirectFileSnapshot, revision: Revision, current: Current) {
  const files = new Map(base.files.map(file => [file.path, file]));
  const excludedPaths: string[] = [];
  const frozen = revision.snapshot ? await loadSnapshot(ctx, revision.snapshot) : base;
  const tip = new Map(frozen.files.map(file => [file.path, file]));
  const history = new Map<string, { source: Revision["sources"][number]; change: DirectFileChange }[]>();
  for (const source of revision.sources) for (const change of source.receipt.changes) {
    const chain = history.get(change.path) ?? [];
    chain.push({ source, change });
    history.set(change.path, chain);
  }
  const checked = new Map<string, WorkerSettlement>();
  for (const delta of fileChanges(base.files, frozen.files)) {
    active(current);
    const file = delta.path;
    const scopes = [...revision.archived, revision.previous].map(contract => revisionOwners(contract, file));
    const previous = scopes.at(-1)!;
    const next = revisionOwners(revision.next, file);
    const chain = history.get(file) ?? [];
    const conflict = mainT("main.directDelivery.workerIntegrationConflict", { path: file });
    let prior: Revision["sources"][number] | undefined;
    let digest = delta.before;
    for (const { source, change } of chain) {
      const { receipt } = source;
      const { binding } = receipt;
      const item = scopes[source.version]?.find(item => item.id === source.itemId);
      const follows = !prior || source.version > prior.version || source.version === prior.version
        && (item?.id === prior.itemId || item?.ancestors.has(prior.itemId));
      // An interrupted, superseded generation still has to prove every
      // handback above. It cannot supply the baseline for its replacement.
      const restart = prior && prior.version + 1 === source.version && prior.integrationId && source.integrationId
        && source.restart && binding.baseId === base.id && change.before === delta.before;
      requireFileCondition(item && item.roleId === source.role && follows
        && scopes.slice(source.version).every(scope => scope[0]?.roleId === source.role)
        && (change.before === digest || restart) && coversFile(file, binding.paths) && same(binding.projectRoot, ctx.projectRoot)
        && binding.deliveryId === ctx.deliveryId && binding.taskId === binding.operationId,
      "delivery-rebase-owner-conflict", conflict);
      let saved = checked.get(binding.taskId);
      if (!saved) {
        const dir = await workerDir(ctx, binding.operationId);
        await readRecordedBinding(dir, binding);
        saved = await readSettlement(dir, receipt);
        checked.set(binding.taskId, saved);
      }
      const written = saved.files.find(row => row.path === file);
      requireFileCondition(saved.receipt.id === receipt.id && (written?.sha256 ?? null) === change.after,
        "delivery-rebase-owner-conflict", conflict);
      if (written && (chain.length > 1 || !next.length)) await readBlob(ctx, written);
      prior = source;
      digest = change.after;
    }
    requireFileCondition(prior && digest === delta.after && (!next.length || next[0]!.roleId === previous[0]!.roleId),
      "delivery-rebase-owner-conflict", conflict);
    const entry = tip.get(file);
    if (!next.length) {
      requireFileCondition(entry, "delivery-rebase-revoked-deletion", mainT("main.directDelivery.archivedHandbackDrift", { path: file }));
      excludedPaths.push(file);
    } else if (entry) files.set(file, entry);
    else files.delete(file);
  }
  for (const entry of files.values()) {
    active(current);
    await readBlob(ctx, entry);
  }
  return { files, excludedPaths };
}

export function directContractPathAllowed(projectRoot: string, file: string, use: ExecutionContractPathUse): boolean {
  return use !== "evidence-write" && use !== "build-artifact" && localFilePathAllowed(projectRoot, file);
}

export function directFileDeliveryDigest(deliveryId: string, contractSha256: string, reportSha256: string, snapshot: DirectFileDeliverySnapshot): string {
  return fileDigest(stable({ deliveryId, contractSha256, reportSha256, snapshot }));
}

/** The local filesystem port consumes trusted approvals and job bindings from the application ledger. */
export function createDirectFilePort(workRoot: string, options: { windowsLocalAppData?: string } = {}) {
  const inUse = new Set<string>();
  const staged = new Set<string>();
  const exclusive = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    requireFileCondition(!inUse.has(key), "delivery-file-busy", mainT("main.directDelivery.fileOperationBusy"));
    inUse.add(key);
    try { return await run(); } finally { inUse.delete(key); }
  };
  const context = async (input: Project): Promise<Context> => {
    const [projectRoot, privateRoot] = await Promise.all([checkedRoot(input.projectRoot), checkedRoot(workRoot)]);
    requireFileCondition(isAddress(input.deliveryId) && !includesPath(projectRoot, privateRoot) && !includesPath(privateRoot, projectRoot),
      "delivery-root-overlap", mainT("main.directDelivery.privateWorkspaceOverlap"));
    const box = (await checkedDirectory(privateRoot, ["direct-files", fileDigest(stable([projectRoot, input.deliveryId])).slice(0, 24)], true))!;
    const [blobs, snapshots, workers, publications] = await Promise.all(["blobs", "snapshots", "workers", "publications"].map(name => checkedDirectory(box, [name], true)));
    return { projectRoot, deliveryId: input.deliveryId, profileRoot: privateRoot, blobs: blobs!, snapshots: snapshots!, workers: workers!, publications: publications! };
  };

  const jointWorkspace = (binding: DirectFileBinding, action: "stage" | "check" | "clear" | "recover",
    bundle?: JointBundle, current?: Current): Promise<DurableResult<true>> => attempt(async () => {
    const ctx = await context(binding);
    const dir = await workerDir(ctx, binding.operationId);
    return exclusive(dir, async () => {
      await readRecordedBinding(dir, binding);
      await verifyWorkerWorkspace({ ...binding, profileRoot: ctx.profileRoot }, dir, binding.workspaceRoot);
      if (action === "stage") {
        requireFileCondition(!await readJson(path.join(dir, "settled.json")), "joint-worker-settled", mainT("main.directDelivery.workerSettlementMismatch"));
        await stageJointInputs(dir, binding, bundle!, current!);
        staged.add(dir);
      } else if (action === "recover") {
        requireFileCondition(!staged.has(dir), "joint-worker-busy", mainT("main.directDelivery.fileOperationBusy"));
        await recoverJointInputs(dir, binding);
      } else {
        try { await checkJointInputs(dir, binding, bundle!, current!); }
        finally {
          if (action === "clear") {
            staged.delete(dir);
            await recoverJointInputs(dir, binding);
          }
        }
        active(() => current!() && bundle!.current());
      }
      return true as const;
    });
  });

  return {
    stageJoint: (binding: DirectFileBinding, bundle: JointBundle, current: Current) => jointWorkspace(binding, "stage", bundle, current),
    checkJoint: (binding: DirectFileBinding, bundle: JointBundle, current: Current) => jointWorkspace(binding, "check", bundle, current),
    clearJoint: (binding: DirectFileBinding, bundle: JointBundle, current: Current) => jointWorkspace(binding, "clear", bundle, current),
    recoverJoint: (binding: DirectFileBinding) => jointWorkspace(binding, "recover"),

    readJointModule: (task: DirectDelivery, file: FileEntry, author: DirectFileWorkerReceipt, current: Current) =>
      attempt<DirectCandidateEvidence>(async () => {
        active(current);
        const ctx = await context({ projectRoot: task.projectRoot, deliveryId: task.id });
        const snapshot = await loadSnapshot(ctx, task.integrated!.snapshot);
        const dir = await workerDir(ctx, author.binding.operationId);
        await readRecordedBinding(dir, author.binding);
        const settled = await readSettlement(dir, author);
        requireFileCondition([snapshot.files, settled.files].every(files => files.some(row => stable(row) === stable(file))),
          "joint-source-unavailable", mainT("main.directDelivery.candidateEvidencePathInvalid"));
        if (task.closed === "delivered") {
          const publication = task.publication!;
          const id = fileDigest(stable([ctx.publications, publication.decisionId, publication.digest]));
          const receipt = await readJson(path.join(ctx.publications, id + ".receipt.json"));
          const files = publication.snapshot.changes.map(row => row.path);
          requireFileCondition(task.receipt?.digest === id && stable(receipt) === stable({ id, files })
            && stable(task.receipt.files.slice(0, files.length)) === stable(files),
            "joint-source-receipt", mainT("main.directDelivery.publishReceiptMismatch"));
        }
        active(current);
        const bytes = await readBlob(ctx, file);
        active(current);
        requireFileCondition(!bytes.includes(0), "joint-source-content", mainT("main.directDelivery.fileVerificationFailed"));
        return { ...file, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
      }),
    commandOutputs: (binding: DirectFileBinding & { roleId: string }, current: Current, expectedOutputs?: readonly string[]) =>
      createDirectCommandArtifactOutput(workRoot, binding, current, expectedOutputs),
    readCommandArtifacts: (input: ArtifactEvidence, current: Current) => attempt(() => readDirectCommandArtifacts(workRoot, input, current)),
    preflightCommandArtifacts: (input: ArtifactEvidence, current: Current) => attempt(() => preflightDirectCommandArtifacts(workRoot, input, current)),
    publishCommandArtifacts: (input: ArtifactEvidence, current: Current) => attempt(() => publishDirectCommandArtifacts(workRoot, input, current)),

    prepareBaseline: (input: Operation, current: Current): Promise<DurableResult<DirectFileSnapshot>> => attempt(async () => {
      active(current);
      const ctx = await context(input);
      const record = operationFile(ctx.snapshots, input.operationId);
      return exclusive(record, async () => {
        const previous = await readJson<DirectFileSnapshot>(record);
        if (previous) return loadSnapshot(ctx, previous);
        const files = await capture(ctx, ctx.projectRoot, current);
        active(current);
        return persistSnapshot(ctx, input.operationId, files);
      });
    }),

    prepareWorker: (input: Operation & { taskId: string; base: DirectFileSnapshot; paths: readonly string[] },
      current: Current): Promise<DurableResult<DirectFileBinding>> => attempt(async () => {
      active(current);
      const ctx = await context(input);
      const base = await loadSnapshot(ctx, input.base);
      requireFileCondition(isAddress(input.taskId) && input.paths.length > 0 && input.paths.length <= 128 && input.paths.every(portableFilePath),
        "delivery-worker-path-invalid", mainT("main.directDelivery.workerWriteScopeInvalid"));
      const dir = await workerDir(ctx, input.operationId);
      const address = { projectRoot: ctx.projectRoot, deliveryId: ctx.deliveryId, profileRoot: ctx.profileRoot, operationId: input.operationId };
      const bindingFor = (workspaceRoot: string): DirectFileBinding => ({ projectRoot: address.projectRoot,
        deliveryId: address.deliveryId, operationId: address.operationId, taskId: input.taskId, workspaceRoot,
        baseId: base.id, paths: [...input.paths].sort() });
      return exclusive(dir, async () => {
        const previous = await readJson<DirectFileBinding>(path.join(dir, "binding.json"));
        if (previous) {
          const binding = bindingFor(previous.workspaceRoot);
          await readWorkerBinding(ctx, dir, binding);
          await verifyWorkerWorkspace(address, dir, binding.workspaceRoot);
          requireFileCondition(!staged.has(dir), "joint-worker-busy", mainT("main.directDelivery.fileOperationBusy"));
          await recoverJointInputs(dir, binding);
          active(current);
          return binding;
        }
        const { root: workspaceRoot, staging } = await prepareWorkerWorkspace(address, dir, options.windowsLocalAppData ?? process.env.LOCALAPPDATA);
        const binding = bindingFor(workspaceRoot);
        for (const file of base.files) {
          active(current);
          const target = await checkedFile(workspaceRoot, file.path, true);
          await writePrivate(target!, await readBlob(ctx, file), 0o600, staging);
        }
        const readback = await scanFiles(workspaceRoot, async () => {});
        requireFileCondition(stable(readback) === stable(base.files), "delivery-worker-copy-conflict", mainT("main.directDelivery.workerCopyConflict"));
        active(current);
        await writeJson(path.join(dir, "binding.json"), binding);
        return binding;
      });
    }),

    settleWorker: (input: { binding: DirectFileBinding; base: DirectFileSnapshot; allowUnchanged?: boolean;
      /** Successful write receipts in observed order. The final receipt for each path is authoritative. */
      expectedWrites?: readonly ExpectedWrite[] },
      current: Current): Promise<DurableResult<DirectFileWorkerReceipt>> => attempt(async () => {
      active(current);
      const { binding } = input;
      const ctx = await context(binding);
      const base = await loadSnapshot(ctx, input.base);
      const dir = await workerDir(ctx, binding.operationId);
      await readWorkerBinding(ctx, dir, binding);
      requireFileCondition(base.id === binding.baseId, "delivery-worker-baseline-drift", mainT("main.directDelivery.workerBaselineMismatch"));
      return exclusive(dir, async () => {
        await requireCleanJoint(dir);
        const saved = await readJson<WorkerSettlement>(path.join(dir, "settled.json"));
        if (saved) {
          checkInventory(saved.files);
          const changes = fileChanges(base.files, saved.files);
          const payload = { binding, changes };
          requireFileCondition(stable(saved.receipt) === stable({ ...payload, id: fileDigest(stable({ payload, files: saved.files })) }),
            "delivery-worker-settlement-drift", mainT("main.directDelivery.workerSettlementMismatch"));
          verifyWorkerChanges(binding, saved.files, changes, input.allowUnchanged, input.expectedWrites);
          active(current);
          return saved.receipt;
        }
        await verifyWorkerWorkspace({ ...binding, profileRoot: ctx.profileRoot }, dir, binding.workspaceRoot);
        const files = await capture(ctx, binding.workspaceRoot, current);
        const changes = fileChanges(base.files, files);
        verifyWorkerChanges(binding, files, changes, input.allowUnchanged, input.expectedWrites);
        const payload = { binding, changes };
        const receipt = { ...payload, id: fileDigest(stable({ payload, files })) };
        active(current);
        await writeJson(path.join(dir, "settled.json"), { receipt, files });
        return receipt;
      });
    }),

    integrate: (input: Operation & { base: DirectFileSnapshot; workers: readonly DirectFileWorkerReceipt[] },
      current: Current): Promise<DurableResult<DirectFileSnapshot>> => attempt(async () => {
      active(current);
      const ctx = await context(input);
      const base = await loadSnapshot(ctx, input.base);
      requireFileCondition(input.workers.length > 0 && input.workers.length <= 64, "delivery-integration-empty", mainT("main.directDelivery.workerIntegrationEmpty"));
      return exclusive(operationFile(ctx.snapshots, input.operationId), async () => {
        const files = new Map(base.files.map(file => [file.path, file]));
        const claimed = new Set<string>();
        const taskIds = new Set<string>();
        for (const receipt of input.workers) {
          active(current);
          const { binding } = receipt;
          requireFileCondition(binding.baseId === base.id && same(binding.projectRoot, ctx.projectRoot) && binding.deliveryId === ctx.deliveryId
            && !taskIds.has(binding.taskId), "delivery-integration-baseline-drift", mainT("main.directDelivery.workerIntegrationBaseline"));
          taskIds.add(binding.taskId);
          const dir = await workerDir(ctx, binding.operationId);
          await readWorkerBinding(ctx, dir, binding);
          const saved = await readSettlement(dir, receipt);
          const after = new Map(saved.files.map(file => [file.path, file]));
          for (const change of receipt.changes) {
            const key = change.path.toLowerCase();
            const tip = after.get(change.path);
            requireFileCondition(!claimed.has(key) && (files.get(change.path)?.sha256 ?? null) === change.before
              && (tip?.sha256 ?? null) === change.after && coversFile(change.path, binding.paths),
            "delivery-integration-conflict", mainT("main.directDelivery.workerIntegrationConflict", { path: change.path }));
            claimed.add(key);
            if (tip) {
              await readBlob(ctx, tip);
              files.set(change.path, tip);
            } else files.delete(change.path);
          }
        }
        active(current);
        return persistSnapshot(ctx, input.operationId, inventory(files));
      });
    }),

    rebase: (input: Operation & { base: DirectFileSnapshot; items: readonly ReplayItem[]; revision?: Revision },
      current: Current): Promise<DurableResult<RebasedCandidate>> => attempt(async () => {
      active(current);
      const ctx = await context(input);
      const base = await loadSnapshot(ctx, input.base);
      return exclusive(operationFile(ctx.snapshots, input.operationId), async () => {
        let files = new Map(base.files.map(file => [file.path, file]));
        const revision = input.revision;
        const inherited = revision && await revisionFiles(ctx, base, revision, current);
        const integrated = new Set(revision?.sources.map(source => source.receipt.id));
        const itemIds = new Set<string>();
        const taskIds = new Set<string>();
        for (const item of input.items) {
          if (!item.receipts.length || itemIds.has(item.id) || item.dependsOn.some(id => !itemIds.has(id))) continue;
          active(current);
          try {
            if (inherited && item.receipts.some(receipt => integrated.has(receipt.id))) {
              for (const name of files.keys()) if (coversFile(name, item.paths)) files.delete(name);
              for (const [name, entry] of inherited.files) if (coversFile(name, item.paths)) files.set(name, entry);
            }
            const carried = await replayItem(ctx, item, files, taskIds, current, integrated);
            files = carried.files;
            itemIds.add(item.id);
            for (const id of carried.taskIds) taskIds.add(id);
          } catch (error) {
            if (revision) throw error;
            // A changed, absent or inconsistent archived receipt leaves the item and its dependants to rerun.
            active(current);
          }
        }
        active(current);
        const completed = itemIds.size ? await persistSnapshot(ctx, input.operationId, inventory(files)) : base;
        const retained = { itemIds: [...itemIds], taskIds: [...taskIds] };
        if (!inherited) return { snapshot: completed, ...retained };
        for (const item of input.items.filter(item => itemIds.has(item.id))) {
          for (const receipt of item.receipts.filter(receipt => !integrated.has(receipt.id))) {
            for (const change of receipt.changes) {
              const entry = files.get(change.path);
              requireFileCondition((inherited.files.get(change.path)?.sha256 ?? null) === change.before,
                "delivery-rebase-conflict", mainT("main.directDelivery.workerIntegrationConflict", { path: change.path }));
              if (entry) inherited.files.set(change.path, entry);
              else inherited.files.delete(change.path);
            }
          }
        }
        active(current);
        const working = inventory(inherited.files);
        const snapshot = stable(working) === stable(completed.files) ? completed
          : await persistSnapshot(ctx, input.operationId + "-working", working);
        return { snapshot, completedSnapshot: completed, excludedPaths: inherited.excludedPaths, ...retained };
      });
    }),

    readCandidate: (input: Project & { snapshot: DirectFileSnapshot; paths: readonly string[];
      evidence?: 'verification' | 'complete-verification'; prioritizePaths?: readonly string[] }): Promise<DurableResult<DirectCandidateEvidence[]>> => attempt(async () => {
      const ctx = await context(input);
      const snapshot = await loadSnapshot(ctx, input.snapshot);
      requireFileCondition(input.paths.length <= maxFiles && input.paths.every(file => portableFilePath(file) && !file.endsWith("/")),
        "delivery-candidate-selection-invalid", mainT("main.directDelivery.candidateEvidencePathInvalid"));
      const selected = new Set(input.paths);
      const priorities = input.prioritizePaths ?? [];
      requireFileCondition(priorities.length <= maxFiles && priorities.every(file => selected.has(file)),
        "delivery-candidate-selection-invalid", mainT("main.directDelivery.candidateEvidencePathInvalid"));
      const files = snapshot.files.filter(file => selected.has(file.path));
      const prioritized = new Set(priorities);
      const ordered = [...files.filter(file => prioritized.has(file.path)), ...files.filter(file => !prioritized.has(file.path))];
      // Only the private proof rebuild may opt out of prompt limits. loadSnapshot
      // still enforces the frozen project's file and aggregate size limits.
      const complete = input.evidence === 'complete-verification';
      const verifyText = complete || input.evidence === 'verification';
      const perFileBudget = complete ? Infinity : (verifyText ? 64 : 24) * 1024;
      let budget = complete ? Infinity : (verifyText ? 256 : 96) * 1024;
      const result = new Map<string, DirectCandidateEvidence>();
      for (const file of ordered) {
        const bytes = await readBlob(ctx, file);
        let textOmission: DirectCandidateEvidence['textOmission'];
        if (bytes.includes(0)) textOmission = 'not-utf8';
        else if (bytes.length > perFileBudget) textOmission = 'file-limit';
        else if (bytes.length > budget) textOmission = 'request-limit';
        else {
          try {
            const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: verifyText }).decode(bytes);
            budget -= bytes.length;
            result.set(file.path, { ...file, text });
            continue;
          } catch { textOmission = 'not-utf8'; }
        }
        result.set(file.path, { ...file, ...(verifyText ? { textOmission } : {}) });
      }
      // Give full evidence precedence. Use the remaining budget for explicit partial excerpts only in verification.
      if (verifyText) {
        const excerptFiles = ordered.filter(file => {
          const reason = result.get(file.path)?.textOmission;
          return reason === 'file-limit' || reason === 'request-limit';
        }).slice(0, 8);
        for (const file of excerptFiles) {
          if (budget < 1024) break;
          const entry = result.get(file.path)!;
          const textExcerpts = candidateTextExcerpts(await readBlob(ctx, file), budget);
          if (!textExcerpts.length) continue;
          budget -= textExcerpts.reduce((used, excerpt) => used + excerpt.toByte - excerpt.fromByte, 0);
          result.set(file.path, { ...entry, textExcerpts });
        }
      }
      return files.map(file => result.get(file.path)!);
    }),

    preview: (input: Preview): Promise<DurableResult<DirectFileDeliverySnapshot>> => attempt(async () => makePreview(await context(input), input)),

    publish: (input: Publication, current: Current): Promise<DurableResult<{ id: string; files: readonly string[] }>> => attempt(async () => {
      active(current);
      const ctx = await context(input);
      const preview = await makePreview(ctx, input);
      requireFileCondition(isAddress(input.approval.id) && isDigest(input.contractSha256) && isDigest(input.reportSha256)
        && stable(preview) === stable(input.snapshot) && directFileDeliveryDigest(ctx.deliveryId, input.contractSha256, input.reportSha256, preview) === input.approval.digest,
      "delivery-publish-approval-drift", mainT("main.directDelivery.publishApprovalMismatch"));
      const files = new Map(input.candidate.files.map(file => [file.path, file]));
      return exclusive(ctx.projectRoot, () => publishDirectFiles({ projectRoot: ctx.projectRoot, journalRoot: ctx.publications,
        approvalId: input.approval.id, approvalDigest: input.approval.digest, changes: preview.changes,
        readAfter: async (file: string) => {
          const entry = files.get(file);
          requireFileCondition(entry, "delivery-candidate-file-missing", mainT("main.directDelivery.candidateFileMissing", { path: file }));
          return readBlob(ctx, entry);
        }, current }));
    }),
  };
}
