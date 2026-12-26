import type { DirectDelivery, DirectJob, DirectRepairPlan, DirectRepairTarget } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContractWorkItem } from '../../src/model/durable-workflow.ts';
import { criterionFingerprints, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { coversFile, portableFilePath } from './direct-delivery-file-store.ts';
import { contentKey, recoveryText } from './direct-delivery-recovery.ts';
import { candidateProofs, missingCommandArtifactReceipts } from './direct-delivery-verification.ts';
import { mainT } from './i18n.ts';

type Scope = { reason: string; paths: string[] };
type Reported = Scope & { id: string; detail: string; targets: DirectRepairTarget[] };
type Finding = Reported & { fingerprint: string; count: number; previous: string[] };
type AttemptMode = 'repair' | 'investigate';

// Count completed verification results, never model transport attempts or approval refreshes.
type FailureState = { jobId: string; content: string; rows: (Scope & { id: string; count: number; seen: string[]; repeated: boolean })[] };
type ScopedAttempt = NonNullable<DirectDelivery['repairAttempts']>[number] & { paths?: string[]; actions?: string[] };

function overlaps(paths: string[], other: string[]) {
  const approved = new Set(paths);
  return other.some(path => approved.has(path));
}
type WithFailures = DirectDelivery & { verificationFailures?: FailureState };

function reasonFor(value: DirectDelivery, row: NonNullable<DirectDelivery['verification']>['rows'][number]) {
  const rule = value.contract!.value.acceptance.find(item => item.id === row.id);
  const missingOutput = row.status === 'missing' && rule?.workItemId && value.selfTestProfile === 'worker-test/v1'
    && missingCommandArtifactReceipts(value, rule.workItemId).length > 0;
  return missingOutput ? 'required-output' : row.status;
}

export function recordVerificationFailures(value: WithFailures, job: DirectJob) {
  const previous = value.verificationFailures;
  if (previous?.jobId === job.id || !value.verification) return;
  const content = contentKey(value);
  const prior = new Map(previous?.content === content ? previous.rows.map(row => [row.id, row]) : []);
  const rows = reportedFindings(value).map(({ id, reason, paths }) => {
    const last = prior.get(id);
    const same = last?.reason === reason && overlaps(paths, last.paths);
    const keys = paths.map(path => receiptDigest([reason, path]));
    const seen = new Set(last?.seen);
    const repeated = keys.some(key => seen.has(key));
    return { id, reason, paths, count: same ? last.count + 1 : 1, repeated, seen: [...new Set([...seen, ...keys])] };
  });
  value.verificationFailures = { jobId: job.id, content, rows };
}

export function currentRepairPlan(value: DirectDelivery): DirectRepairPlan | undefined {
  const plan = value.repairPlan;
  return plan?.contractDigest === value.contract?.digest && plan?.revisionId === value.revisionId ? plan : undefined;
}

// Between repair waves integration may already have replaced the candidate.
// The completed audit belongs to the retired report until a new audit is queued.
export function supersededByRepair(value: DirectDelivery, audit: DirectJob): boolean {
  if (audit.status !== 'done' || value.verification || value.publication) return false;
  const plan = currentRepairPlan(value);
  return !!plan?.active && value.decisions.some(row => row.id === plan.decisionId
    && (row.option === 'repair' || row.option === 'repair-investigate'));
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

function reportedFindings(value: DirectDelivery) {
  const findings: Reported[] = [];
  const { contract, verification } = value;
  const candidate = value.integrated?.snapshot;
  if (!contract || !verification || !candidate || verification.candidate !== candidate.id) return findings;
  const files = candidate.files.map(file => file.path);
  const orderedOwners = [...contract.value.workItems].reverse();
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
    // The criterion names the execution owner. A later writer of the same script
    // does not acquire this item's obligation to run it.
    const bound = workerTests && mode === 'syntax' && canRetest ? approvedOwner : undefined;
    const role = bound && contract.value.roles.find(role => role.id === bound.roleId);
    const outside = bound && (!role || bound.paths.some(path => !coversFile(path, role.writePaths))
      || row.retestPaths?.some(file => !portableFilePath(file) || file.endsWith('/') || !coversFile(file, bound.paths)
        || orderedOwners.some(item => coversFile(file, item.paths) && item.roleId !== bound.roleId)));
    const targetOwner = bound ? () => bound : ownerOf;
    const paths = mode === 'write' ? explicit?.length ? explicit : directMention.length ? directMention : legacyPaths
      : canRetest
        ? (row.retestPaths ?? []).filter(file => files.includes(file) && coversFile(file, approvedOwner.paths)
          && (workerTests || /\.(?:js|mjs|cjs)$/i.test(file)))
        : [];
    const criterion = { id: row.id, detail: row.detail };
    const onlyRetest = (verification.session || verification.execution) && bound && value.jobs.some(job => job.verifierMigration
      || job.itemId === bound.id && job.tests?.some(test => test.inputPath || test.commandEvidence?.entries.length));
    const targets: DirectRepairTarget[] = outside || onlyRetest && !paths.length ? [] : bound && !paths.length
      ? [{ itemId: bound.id, mode: 'test-write', paths: [...bound.paths], criteria: [criterion] }]
      : groupTargets(paths.filter(permitted), targetOwner, workerTests && mode === 'syntax' ? 'self-test' : mode, criterion)
        .map(target => {
          if (target.mode !== 'self-test' || target.itemId !== approvedOwner?.id) return target;
          const artifactPaths = [...new Set(missingArtifacts.filter(receipt => receipt.entryPaths.some(file => target.paths.includes(file)))
            .map(({ artifact }) => artifact.path))].sort();
          return artifactPaths.length ? { ...target, artifactPaths } : target;
        });
    // Only explicit, approved paths can split a defect. Narrative wording never changes its identity.
    const scope = mode === 'write' ? explicit?.length ? explicit : legacyPaths : paths.length ? paths : declared;
    const keys = [...new Set(scope.filter(permitted).map(path => JSON.stringify([ownerOf(path)!.id, path])))].sort();
    findings.push({ ...criterion, reason: reasonFor(value, row), targets, paths: keys.length ? keys : [rule.workItemId ?? row.id] });
  }
  return findings;
}

export function repairChoices(value: DirectDelivery): { fresh: Finding[]; stalled: Finding[]; investigate: Finding[] } {
  const selection = { fresh: [] as Finding[], stalled: [] as Finding[], investigate: [] as Finding[] };
  const contract = value.contract, candidate = value.integrated?.snapshot;
  if (!contract || !candidate) return selection;
  const content = contentKey(value);
  const history = (value as WithFailures).verificationFailures;
  const fingerprints = history ? {} : value.verificationEvidence?.contractDigest === contract.digest
    ? value.verificationEvidence.fingerprints : criterionFingerprints(candidateProofs(value, candidate, candidate.files));
  for (const row of reportedFindings(value)) {
    const fingerprint = receiptDigest(['verification-failure/v1', content, row.id, row.reason]);
    const state = history?.content === content ? history.rows.find(item => item.id === row.id) : undefined;
    const attempts: ScopedAttempt[] = (value.repairAttempts ?? []).filter((attempt: ScopedAttempt) => attempt.contractDigest === contract.digest
      && attempt.revisionId === value.revisionId && attempt.criterionId === row.id
      && (attempt.fingerprint === fingerprint && (!attempt.paths || overlaps(row.paths, attempt.paths))
        || !history && attempt.fingerprint === fingerprints[row.id]));
    const count = state?.count ?? (attempts.length ? 2 : 1);
    const finding = { ...row, fingerprint, count, previous: attempts.flatMap(attempt => attempt.actions ?? [attempt.mode]) };
    // Alternating report categories or scopes cannot re-enable an already attempted action.
    if (count < 2 && !(attempts.length && state?.repeated)) {
      if (row.targets.length) selection.fresh.push(finding);
    } else {
      selection.stalled.push(finding);
      if (!((value.verification?.session || value.verification?.execution) && finding.previous.includes('self-test'))
        && !attempts.some(attempt => attempt.mode === 'investigate')) selection.investigate.push(finding);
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
  for (const { id, fingerprint, paths, targets } of findings) {
    const actions = [...new Set(targets.map(target => target.mode))];
    const attempt: ScopedAttempt = { revisionId: value.revisionId, contractDigest: value.contract!.digest,
      criterionId: id, fingerprint, mode, paths, actions };
    attempts.push(attempt);
  }
}

export function stalledRepairDetails(value: DirectDelivery, findings: readonly Finding[]): string {
  const files = new Map(value.integrated?.snapshot.files.map(file => [file.path, file.sha256]));
  return findings.map(finding => {
    const proofs = finding.targets.flatMap(target => target.paths.map(file => file + ' ' + (files.get(file)?.slice(0, 12) ?? mainT("main.directDelivery.repairFileMissing"))));
    const labels = [...new Set(finding.previous)];
    const prior = labels.length ? labels.join(', ') : mainT("main.directDelivery.verificationWithBaseline");
    return [finding.id, recoveryText().repeated + ' ' + finding.count, recoveryText().previous + ' ' + prior,
      ...(proofs.length ? [mainT("main.directDelivery.repairEvidenceStalled", {
        orders: finding.targets.map(target => target.itemId).join(', '), proofs: proofs.join(', '),
      })] : []), mainT("main.directDelivery.repairEvidenceFingerprint", { fingerprint: finding.fingerprint.slice(0, 12) })].join(' · ');
  }).join('\n');
}
