import path from 'node:path';
import type { DirectDelivery, DirectJob } from '../../src/model/direct-delivery.ts';
import { approvedRosterFrom, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { checkedDirectory, coversFile, deliveredModuleMatches, fileDigest, isAddress, isDigest, portableFilePath,
  readJson, scanFiles, stable } from './direct-delivery-file-store.ts';
import type { createDirectFilePort } from './direct-delivery-files.ts';
import { jointDeclarations } from './direct-delivery-joint-proof.ts';
import { verifyWorkerWorkspace } from './direct-delivery-worker-workspace.ts';
import type { ContractScope } from './shared-contract.ts';

// Only the task's own scope, pinned contract owner and declared external modules
// contribute to the card. Another project belonging to the client may disappear.
export function decisionParticipants(value: DirectDelivery, owner?: string) {
  const contracts = [value.contract?.value, value.approval?.kind === 'contract' ? value.draft?.contract
    : value.approval?.kind === 'change' ? value.change?.proposal?.contract : undefined];
  const sources = new Set(contracts.flatMap(contract => contract ? jointDeclarations(contract)
    .flatMap(rule => rule.modules.flatMap(module => module.projectId ?? [])) : []));
  return (scope?: ContractScope) => {
    if (!scope?.client || scope.target !== value.identity || scope.roots?.get(value.identity) !== value.projectRoot) return;
    const participants = new Set([value.identity]);
    if (owner) participants.add(owner);
    for (const source of sources) {
      const matches = [...scope.projects].filter(([, projectId]) => projectId === source);
      const identity = matches[0]?.[0];
      if (matches.length !== 1 || !identity || identity === value.identity) return;
      participants.add(identity);
    }
    const grants = [];
    for (const identity of [...participants].sort()) {
      const project = scope.projects.get(identity);
      const root = scope.roots?.get(identity);
      const grant = scope.grants?.get(identity);
      if (!project || !root || !grant) return;
      grants.push([identity, project, root, grant]);
    }
    return receiptDigest([scope.client, grants]);
  };
}

// Never prepare or recover the workspace as part of authorization. Those
// operations can create a missing binding or clean up a staged joint source.
export async function verifyRetryFiles(profile: string, files: ReturnType<typeof createDirectFilePort>,
  value: DirectDelivery, job: DirectJob, active: () => boolean) {
  const { binding } = job;
  const base = value.integrated?.snapshot;
  const contract = value.contract;
  const item = contract?.value.workItems.find(row => row.id === job.itemId);
  const role = approvedRosterFrom(value)?.roles.find(row => row.id === job.role);
  if (!value.base || !base || !binding || !contract || !item || !role || item.roleId !== job.role
    || !contract.roleReuse && !value.decisions.some(row => row.id === contract.decisionId && ['approve', 'approve-change'].includes(row.option))
    || base.id === value.base.id && stable(base) !== stable(value.base)
    || base.id !== job.baseId || binding.baseId !== base.id || binding.projectRoot !== value.projectRoot
    || binding.deliveryId !== value.id || binding.operationId !== job.id || binding.taskId !== job.id
    || !item.paths.length || stable([...item.paths].sort()) !== stable(binding.paths)
    || item.paths.some(file => !coversFile(file, role.writePaths)) || !active()) return false;
  const project = { projectRoot: value.projectRoot, deliveryId: value.id };
  const dir = await checkedDirectory(profile, ['direct-files', fileDigest(stable([value.projectRoot, value.id])).slice(0, 24),
    'workers', fileDigest(job.id).slice(0, 24)]);
  if (!dir || stable(await readJson(path.join(dir, 'binding.json'))) !== stable(binding)
    || await readJson(path.join(dir, 'settled.json')) !== undefined) return false;
  await verifyWorkerWorkspace({ ...binding, profileRoot: profile }, dir, binding.workspaceRoot);
  const expected = new Map(base.files.map(file => [file.path, file.sha256]));
  const receipts = new Set<string>();
  const retained = new Set<string>();
  for (const write of job.writes ?? []) {
    if (!write.id || !isAddress(write.id) || receipts.has(write.id) || write.outcome !== 'succeeded'
      || !isDigest(write.digest) || !portableFilePath(write.path) || !coversFile(write.path, binding.paths)) return false;
    receipts.add(write.id);
    retained.add(write.path);
    expected.set(write.path, write.digest);
  }
  for (const snapshot of base.id === value.base.id ? [base] : [value.base, base]) {
    if (!active() || !(await files.readCandidate({ ...project, snapshot, paths: snapshot.files.map(row => row.path) })).ok) return false;
  }
  if (!active() || stable(await scanFiles(value.projectRoot, async () => {})) !== stable(value.base.files)) return false;
  const actual = await scanFiles(binding.workspaceRoot, async () => {});
  if (!active() || actual.length !== expected.size || actual.some(file => expected.get(file.path) !== file.sha256)) return false;
  const written = actual.filter(file => retained.has(file.path));
  return () => written.every(file => deliveredModuleMatches(binding.workspaceRoot, file));
}

// Status dispatch is synchronous. Only expose a recently rechecked migration on
// a later read of this exact grant and card, after matching the frozen bytes.
// This preview never authorizes the decision itself.
export function frozenMigrationMatches(profile: string, value: DirectDelivery) {
  try {
    const root = 'direct-files/' + fileDigest(stable([value.projectRoot, value.id])).slice(0, 24);
    return [value.base, value.integrated?.snapshot].every(snapshot => {
      if (!snapshot) return false;
      const bytes = stable(snapshot);
      return deliveredModuleMatches(profile, { path: root + '/snapshots/' + fileDigest(snapshot.operationId) + '.json',
        size: Buffer.byteLength(bytes), sha256: fileDigest(bytes) })
        && snapshot.files.every(({ size, sha256 }) => isDigest(sha256)
          && deliveredModuleMatches(profile, { path: root + '/blobs/' + sha256, size, sha256 }));
    });
  } catch { return false; }
}
