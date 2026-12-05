import type { DirectDelivery, DirectJob, DirectRepairPlan, DirectRepairTarget } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContractWorkItem } from '../../src/model/durable-workflow.ts';
import { candidateProofs, criterionFingerprints } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { coversFile, portableFilePath } from './direct-delivery-file-store.ts';
import { missingCommandArtifactReceipts } from './direct-delivery-verification.ts';
import { mainT } from './i18n.ts';

type Finding = { id: string; detail: string; fingerprint?: string; targets: DirectRepairTarget[] };
type AttemptMode = 'repair' | 'investigate';

export function currentRepairPlan(value: DirectDelivery): DirectRepairPlan | undefined {
  const plan = value.repairPlan;
  return plan?.contractDigest === value.contract?.digest && plan?.revisionId === value.revisionId ? plan : undefined;
}

export function repairWorkerTarget(value: DirectDelivery, job: DirectJob): DirectRepairTarget | undefined {
  const plan = currentRepairPlan(value);
  if (!plan?.active?.workerIds.includes(job.id)) return undefined;
  return plan.waves[plan.waveIndex]?.find(target => target.itemId === job.itemId);
}

export function repairEvidenceOnly(mode: DirectRepairTarget['mode'] | undefined): boolean {
  return mode === 'syntax' || mode === 'self-test';
}

function concretePaths(scopes: readonly string[], files: readonly string[]): string[] {
  return [...new Set(scopes.flatMap(scope => scope.endsWith('/') ? files.filter(file => coversFile(file, [scope])) : [scope]))]
    .filter(file => portableFilePath(file) && !file.endsWith('/'));
}

export function repairChoices(value: DirectDelivery): { fresh: Finding[]; stalled: Finding[]; investigate: Finding[] } {
  const selection = { fresh: [] as Finding[], stalled: [] as Finding[], investigate: [] as Finding[] };
  const { contract, verification } = value;
  const candidate = value.integrated?.snapshot;
  if (!contract || !verification || !candidate || verification.candidate !== candidate.id) return selection;

  const files = candidate.files.map(file => file.path);
  const orderedOwners = [...contract.value.workItems].reverse();
  const fingerprints = value.verificationEvidence?.contractDigest === contract.digest
    ? value.verificationEvidence.fingerprints : criterionFingerprints(candidateProofs(value, candidate, candidate.files));
  const ownerOf = (file: string) => orderedOwners.find(owner => coversFile(file, owner.paths));
  for (const row of verification.rows) {
    const rule = contract.value.acceptance.find(criterion => criterion.id === row.id);
    if (!rule || row.status === 'pass') continue;
    const approvedOwner = orderedOwners.find(owner => owner.id === rule.workItemId);
    const workerTests = value.selfTestProfile === 'worker-test/v1';
    const declared = concretePaths(rule.paths?.length ? rule.paths : approvedOwner?.paths ?? [], files);
    const linkedOwners = new Set([...declared.map(file => ownerOf(file)?.id), approvedOwner?.id]);
    const permitted = (file: string) => portableFilePath(file) && !file.endsWith('/') && linkedOwners.has(ownerOf(file)?.id) && !!ownerOf(file);
    const mode = row.status === 'defect' ? 'write' : 'syntax';
    const explicit = row.repairPaths?.filter(permitted);
    const mentioned = new Set(row.detail.split(/[\s`"'“”‘’，。；、：,;:()\[\]<>]+/));
    const related = orderedOwners.filter(owner => linkedOwners.has(owner.id));
    const linkedFiles = concretePaths(related.flatMap(owner => owner.paths), files);
    const names = new Map<string, string[]>();
    for (const file of linkedFiles) {
      const name = file.split('/').at(-1)!;
      names.set(name, [...(names.get(name) ?? []), file]);
    }
    const directMention = linkedFiles.filter(file => mentioned.has(file)
      || names.get(file.split('/').at(-1)!)?.length === 1 && mentioned.has(file.split('/').at(-1)!));
    // Legacy reports can name a cross-module interface without naming the source files.
    const legacyPaths = related.length > 1 ? linkedFiles : declared;
    const missingArtifacts = workerTests && approvedOwner ? missingCommandArtifactReceipts(value, approvedOwner.id) : [];
    const artifactRetest = missingArtifacts.some(({ entryPaths }) => entryPaths.some(file => row.retestPaths?.includes(file)));
    const canRetest = approvedOwner && (rule.capability === 'module-shell' && rule.source === 'task-command' || artifactRetest);
    const paths = mode === 'write' ? explicit?.length ? explicit : directMention.length ? directMention : legacyPaths
      : canRetest
        ? (row.retestPaths ?? []).filter(file => files.includes(file) && coversFile(file, approvedOwner.paths)
          && (workerTests ? ownerOf(file)?.id === approvedOwner.id : /\.(?:js|mjs|cjs)$/i.test(file)))
        : [];
    const criterion = { id: row.id, detail: row.detail };
    const targets: DirectRepairTarget[] = workerTests && mode === 'syntax' && canRetest && !paths.length
      ? [{ itemId: approvedOwner.id, mode: 'test-write', paths: [...approvedOwner.paths], criteria: [criterion] }]
      : groupTargets(paths.filter(permitted), ownerOf, workerTests && mode === 'syntax' ? 'self-test' : mode, criterion)
        .map(target => {
          if (target.mode !== 'self-test' || target.itemId !== approvedOwner?.id) return target;
          const artifactPaths = [...new Set(missingArtifacts.filter(receipt => receipt.entryPaths.some(file => target.paths.includes(file)))
            .map(({ artifact }) => artifact.path))].sort();
          return artifactPaths.length ? { ...target, artifactPaths } : target;
        });
    if (!targets.length) continue;
    const fingerprint = fingerprints[row.id];
    const attempts = (value.repairAttempts ?? []).filter(attempt => attempt.contractDigest === contract.digest
      && attempt.revisionId === value.revisionId && attempt.criterionId === row.id && attempt.fingerprint === fingerprint);
    const finding = { id: row.id, detail: row.detail, fingerprint, targets };
    if (!attempts.length) selection.fresh.push(finding);
    else {
      selection.stalled.push(finding);
      if (!attempts.some(attempt => attempt.mode === 'investigate')) selection.investigate.push(finding);
    }
  }
  return selection;
}

function groupTargets(paths: readonly string[], ownerOf: (path: string) => DurableExecutionContractWorkItem | undefined,
  mode: DirectRepairTarget['mode'], criterion: DirectRepairTarget['criteria'][number]): DirectRepairTarget[] {
  const grouped = new Map<string, string[]>();
  for (const file of paths) {
    const owner = ownerOf(file);
    if (owner) grouped.set(owner.id, [...new Set([...(grouped.get(owner.id) ?? []), file])]);
  }
  return [...grouped].map(([itemId, scoped]) => ({ itemId, mode, paths: scoped.sort(), criteria: [criterion] }));
}

export function repairWaves(value: DirectDelivery, findings: readonly Finding[]): DirectRepairTarget[][] {
  const merged = new Map<string, DirectRepairTarget>();
  for (const { targets } of findings) for (const target of targets) {
    const key = (repairEvidenceOnly(target.mode) ? 'read' : 'write') + ':' + target.itemId;
    const previous = merged.get(key);
    merged.set(key, previous ? { ...previous, paths: [...new Set([...previous.paths, ...target.paths])].sort(),
      mode: target.mode === 'write' ? target.mode : previous.mode,
      ...(previous.artifactPaths || target.artifactPaths ? { artifactPaths: [...new Set([...(previous.artifactPaths ?? []), ...(target.artifactPaths ?? [])])].sort() } : {}),
      criteria: [...previous.criteria, ...target.criteria] } : target);
  }
  const items = value.contract?.value.workItems ?? [];
  const dependencies = (itemId: string) => {
    const pending = [...(items.find(item => item.id === itemId)?.dependsOn ?? [])];
    const seen = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      pending.push(...(items.find(item => item.id === id)?.dependsOn ?? []));
    }
    return seen;
  };
  const writes = [...merged.values()].filter(target => !repairEvidenceOnly(target.mode));
  const waits = new Map(writes.map(target => [target.itemId, dependencies(target.itemId)]));
  const waves: DirectRepairTarget[][] = [];
  let pending = writes;
  while (pending.length) {
    const ready = pending.filter(target => !pending.some(other => waits.get(target.itemId)?.has(other.itemId)));
    if (!ready.length) throw new Error(mainT("main.directDelivery.repairDependencyOrder"));
    waves.push(ready);
    const scheduled = new Set(ready.map(target => target.itemId));
    pending = pending.filter(target => !scheduled.has(target.itemId));
  }
  const tests = [...merged.values()].filter(target => repairEvidenceOnly(target.mode));
  if (tests.length) waves.push(tests);
  return waves;
}

export function recordRepairAttempts(value: DirectDelivery, findings: readonly Finding[], mode: AttemptMode): void {
  const attempts = value.repairAttempts ??= [];
  for (const { id, fingerprint } of findings) if (fingerprint) {
    attempts.push({ revisionId: value.revisionId, contractDigest: value.contract!.digest, criterionId: id, fingerprint, mode });
  }
}

export function stalledRepairDetails(value: DirectDelivery, findings: readonly Finding[]): string {
  const files = new Map(value.integrated?.snapshot.files.map(file => [file.path, file.sha256]));
  return findings.map(finding => {
    const proofs = finding.targets.flatMap(target => target.paths.map(file => file + ' ' + (files.get(file)?.slice(0, 12) ?? mainT("main.directDelivery.repairFileMissing"))));
    return [finding.id, mainT("main.directDelivery.repairEvidenceStalled", {
      orders: finding.targets.map(target => target.itemId).join(', '), proofs: proofs.join(', '),
    }), ...(finding.fingerprint ? [mainT("main.directDelivery.repairEvidenceFingerprint", { fingerprint: finding.fingerprint.slice(0, 12) })] : [])].join(' · ');
  }).join('\n');
}
