import type { DirectDelivery, DirectExecutionRange, DirectFileDeliverySnapshot, DirectFileSnapshot, DirectJob, DirectSelfTest } from '../../src/model/direct-delivery.ts';
import type { DirectCommandArtifact, ProjectDependencyReceipt } from '../../src/model/runtime.ts';
import { candidateDependencyInstalls, candidateProofs as serviceProofs, deliveryVerificationDigest, deriveExecutionContract, receiptDigest, verificationFormat } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { mainT } from './i18n.ts';
import { recoveryText } from './direct-delivery-recovery.ts';
import { translate } from '../../src/common/shared/i18n/index.ts';
import { coversFile, stable } from './direct-delivery-file-store.ts';
import { jointDeclarations, jointExecutionChecks } from './direct-delivery-joint-proof-data.ts';
import packageTerms from './direct-delivery-package-terms.json' with { type: 'json' };

export const baselineReverificationOption = 'reverify-baseline';

export function dependencyReceiptPaths(receipts: readonly ProjectDependencyReceipt[]): string[] {
  return receipts.flatMap(receipt => [receipt.manifestPath, ...receipt.files.map(file => file.path)]);
}

export function legacyCandidateCommandArtifactReceipts(value: DirectDelivery) {
  return value.jobs.filter(job => job.kind === 'worker' && job.status === 'done' && job.workerReceipt && job.itemId
    && (job.contractDigest === value.contract?.digest || value.retainedWorkerJobIds?.includes(job.id)))
    .flatMap(job => (job.tests ?? []).flatMap(test => test.outcome.exitCode === 0 && test.writeAuditPassed && test.strictAudit?.status === 'passed'
      ? (test.commandEvidence?.artifacts ?? []).map(artifact => ({ itemId: job.itemId!, artifact,
        entryPaths: (test.commandEvidence?.entries ?? []).map(entry => entry.path) })) : []));
}

export function publishedCandidateArtifacts(value: DirectDelivery): readonly DirectCommandArtifact[] {
  return value.publication?.snapshot.candidateId === value.integrated?.snapshot.id ? value.publication?.artifacts ?? [] : [];
}

export function legacyAttachCommandArtifactEvidence(value: DirectDelivery, proofs: ReturnType<typeof candidateProofs>,
  receipts: ReturnType<typeof legacyCandidateCommandArtifactReceipts>, verified: readonly DirectCommandArtifact[]) {
  if (!receipts.length) return proofs;
  return proofs.map(check => {
    const item = value.contract?.value.acceptance.find(row => row.id === check.criterionId)?.workItemId;
    const matching = receipts.filter(receipt => receipt.itemId === item);
    const names = [...new Set(matching.map(({ artifact }) => artifact.path.toLowerCase()))];
    if (!names.length) return check;
    const available = verified.filter(file => matching.some(({ artifact }) => artifact.path === file.path && artifact.receiptId === file.receiptId));
    const missing = names.filter(name => !available.some(file => file.path.toLowerCase() === name));
    const artifactProofs = available.map(file => ({ id: receiptDigest(['command-artifact/v1', file.receiptId, file.path, file.sha256]),
      detail: mainT('main.directDelivery.commandArtifactVerified', { path: file.path, size: file.size, sha256: file.sha256 }) }));
    return { ...check, proofs: [...check.proofs, ...artifactProofs],
      missing: [...check.missing, ...missing.map(name => mainT('main.directDelivery.commandArtifactReceiptMissing', { path: name }))],
      retestPaths: missing.length ? [...new Set([...check.retestPaths, ...matching.flatMap(receipt => receipt.entryPaths)])] : check.retestPaths,
      fingerprint: receiptDigest([check.fingerprint, artifactProofs.map(proof => proof.id), missing]) };
  });
}

export function entryProof(candidate: DirectFileSnapshot, criterion: string, job: DirectJob, test: DirectSelfTest, path: string) {
  return receiptDigest([candidate.id, criterion, job.id, test.turnId, test.toolCallId, ...(test.commandEvidence ? [path] : []),
    ...(test.joint?.criterionIds.includes(criterion) ? [test.joint.digest] : [])]);
}

/** Keep the actual author and execution records on their original work items. */
export function candidateProofs(...[value, candidate, checked, mode, , version, receiptRule, currentJoint = true]:
  [...Parameters<typeof serviceProofs>, boolean?]) {
  const joint = jointExecutionChecks(value);
  // A joint execution is not a current witness for any item once its
  // sources have expired. Keep its declaration for the missing-proof row.
  if (receiptRule && !currentJoint) joint?.verified.clear();
  // Sessions verify provenance and superseded attempts in Service, including old
  // discovery receipts with no explicit inputPath. Do not pre-filter that history.
  if (version === 2 || version === 3) return serviceProofs(value, candidate, checked, mode, joint, version, receiptRule);
  if (value.selfTestProfile !== 'worker-test/v1') return serviceProofs(value, candidate, checked, mode);
  const jobs = value.jobs.map(job => {
    if (!job.tests?.length) return job;
    const item = value.contract?.value.workItems.find(item => item.id === job.itemId && item.roleId === job.role);
    const tests = job.tests.filter(test => {
      if (job.evidenceOnly && job.turnId && !job.corrections && job.turnId !== test.turnId) return false;
      if (test.failure && test.strictAudit?.status === 'passed') return false;
      const entries = test.commandEvidence?.entries;
      if (!entries?.length) return true;
      return !!item && entries[0]?.path === test.inputPath && entries[0].sha256 === test.inputSha256
        && new Set(entries.map(entry => entry.path)).size === entries.length && entries.every(entry => coversFile(entry.path, item.paths)
          && (coversFile(entry.path, job.workerReceipt?.binding.paths ?? []) || job.testPaths?.includes(entry.path)));
    });
    return { ...job, tests };
  });
  const view = { ...value, jobs };
  const checks = serviceProofs(view, candidate, checked, mode, joint);
  // Only a successful run on the same work item can supersede its stale execution.
  const entryKey = (job: DirectJob, path: string) => JSON.stringify([job.itemId, path]);
  const confirmed = new Set<string>();
  const valid = new Set<DirectSelfTest>();
  for (const check of checks) {
    const criterion = value.contract?.value.acceptance.find(row => row.id === check.criterionId);
    if (criterion?.capability !== 'module-shell' || !check.proofs.length) continue;
    const ids = new Set(check.proofs.map(row => row.id));
    for (const job of jobs.filter(job => job.itemId === criterion.workItemId)) for (const test of job.tests ?? []) {
      for (const entry of test.commandEvidence?.entries ?? [{ path: test.inputPath }]) {
        if (!ids.has(entryProof(candidate, criterion.id, job, test, entry.path))) continue;
        confirmed.add(entryKey(job, entry.path));
        valid.add(test);
      }
    }
  }
  if (!confirmed.size || !checks.some(check => check.retestPaths.length)) return checks;
  let changed = false;
  const filtered = jobs.map(job => {
    if (!job.tests?.length) return job;
    const tests = job.tests.filter(test => valid.has(test)
      || !(test.commandEvidence?.entries ?? [{ path: test.inputPath }]).every(entry => confirmed.has(entryKey(job, entry.path))));
    if (tests.length === job.tests.length) return job;
    changed = true;
    return { ...job, tests };
  });
  return changed ? serviceProofs({ ...view, jobs: filtered }, candidate, checked, mode, joint) : checks;
}

export function candidateCommandArtifactReceipts(value: DirectDelivery) {
  const candidate = value.integrated?.snapshot;
  if (!candidate || !value.jobs.some(job => job.tests?.some(test => test.commandEvidence?.artifacts?.length))) return [];
  // This is the issuer's artifact authorization, independent of which
  // verifier can cite the command or how a review encodes its proof ID.
  const checks = candidateProofs(value, candidate, candidate.files);
  const ids = new Set(checks.flatMap(check => check.proofs.map(row => row.id)));
  return value.jobs.flatMap(job => (job.tests ?? []).flatMap(test => {
    const binding = job.workerReceipt?.binding;
    const entries = test.commandEvidence?.entries ?? [];
    const rules = value.contract?.value.acceptance.filter(row => row.workItemId === job.itemId && row.capability === 'module-shell');
    if (!binding || !job.itemId || !entries.length || !test.inputs || !rules?.some(rule =>
      entries.every(entry => ids.has(entryProof(candidate, rule.id, job, test, entry.path))))) return [];
    return (test.commandEvidence?.artifacts ?? []).map(artifact => ({
      itemId: job.itemId!, artifact, entryPaths: entries.map(entry => entry.path), binding, test,
    }));
  })).sort((a, b) => a.artifact.receiptId.localeCompare(b.artifact.receiptId) || a.artifact.path.localeCompare(b.artifact.path));
}

type Receipts = ReturnType<typeof candidateCommandArtifactReceipts>;
const packageExtension = /\.(?:zip|tar(?:\.gz)?|tgz|7z|rar|dmg|pkg|msi|msix|exe|apk|aab|appimage|deb|rpm|jar)$/i;
const namedPackage = /[\w][\w.-]*\.(?:zip|tar(?:\.gz)?|tgz|7z|rar|dmg|pkg|msi|msix|exe|apk|aab|appimage|deb|rpm|jar)\b/gi;

type Rule = NonNullable<DirectDelivery['contract']>['value']['acceptance'][number];
const clauseBoundary = new RegExp(packageTerms.separator + '|' + packageTerms.newAction, 'iu');
const negative = new RegExp(packageTerms.negative, 'iu');
const reference = new RegExp(packageTerms.reference, 'iu');
const optionalSuffix = new RegExp(packageTerms.suffix, 'iu');
const deliveryAction = new RegExp(packageTerms.delivery, 'iu');
const sourceOnly = new RegExp(packageTerms.sourceOnly, 'iu');

function packageRequirement(rule: Rule) {
  const sourceInspection = rule.source === 'candidate-file' && rule.capability === 'module-inspection'
    && rule.evidence.includes('file') && rule.paths?.length && !rule.workItemId;
  // Keep lists intact until a new action changes the meaning. A dependency or an exclusion
  // in a file inspection is not an additional command-output obligation.
  const outputs = rule.behavior.split(clauseBoundary).flatMap(clause => {
    const text = clause.toLowerCase();
    const names = clause.match(namedPackage);
    const mentions = [...packageTerms.required, ...(names ?? [])].map(term => text.indexOf(term.toLowerCase())).filter(i => i >= 0);
    if (!mentions.length) return [];
    const start = Math.min(...mentions);
    const before = text.slice(0, start);
    if (negative.test(before) || reference.test(before) || sourceOnly.test(before) || optionalSuffix.test(text.slice(start))) return [];
    if (sourceInspection && !deliveryAction.test(text) && !names) return [];
    if (names) return names;
    return ['*'];
  });
  return [...new Set(outputs)];
}

function requiredOutputs(value: DirectDelivery, criterionId: string, receipts: Receipts, verified: readonly DirectCommandArtifact[],
  covered = false) {
  const rule = value.contract?.value.acceptance.find(row => row.id === criterionId);
  const required = rule ? packageRequirement(rule) : [];
  const owners = value.contract?.value.workItems.filter(item => rule?.workItemId ? item.id === rule.workItemId
    : rule?.paths?.some(file => coversFile(file, item.paths) || item.paths.some(path => coversFile(path, [file]))));
  const candidates = receipts.filter(receipt => (covered || owners?.some(item => item.id === receipt.itemId))
    && packageExtension.test(receipt.artifact.path));
  const matching = candidates.filter(row => required.some(name => name === '*' || row.artifact.path.toLowerCase() === name.toLowerCase()));
  const available = verified.filter(file => matching.some(row => stable(row.artifact) === stable(file)));
  const missing = required.filter(name => !available.some(file => name === '*' || name.toLowerCase() === file.path.toLowerCase()))
    .map(name => name === '*' ? matching[0]?.artifact.path ?? 'outputs' : name);
  return { matching, available, missing };
}

// Artifact IDs are not evidence of behavior. When a behavior check also
// requires a deliverable, only actual outputs of its cited run qualify.
function citedOutputs(value: DirectDelivery, criterionId: string, receipts: Receipts, evidence: readonly string[]) {
  return receipts.filter(({ test, entryPaths }) => value.jobs.some(job => job.tests?.includes(test)
    && entryPaths.some(path => evidence.includes(receiptDigest([value.integrated!.snapshot.id, criterionId,
      job.id, test.turnId, test.toolCallId, path, receiptDigest(test)])))));
}

export function checkExecutionOutputs(value: DirectDelivery, check: ReturnType<typeof candidateProofs>[number],
  ranges: DirectExecutionRange[]) {
  const rule = value.contract!.value.acceptance.find(row => row.id === check.criterionId)!;
  if (!packageRequirement(rule).length) return;
  const cited = ranges.flatMap(range => range.use === 'result' && range.proofId ? [range.proofId] : []);
  let receipts = candidateCommandArtifactReceipts(value);
  if (cited.length) receipts = citedOutputs(value, rule.id, receipts, cited);
  const verified = receipts.map(row => row.artifact).filter(file => check.proofs.some(proof =>
    proof.id === receiptDigest(['command-artifact/v1', file.receiptId, file.path, file.sha256])));
  const { missing } = requiredOutputs(value, rule.id, receipts, verified, cited.length > 0);
  if (missing.length) throw new Error(mainT('main.directDelivery.commandArtifactReceiptMissing', { path: missing.join(', ') }));
}

export function missingCommandArtifactReceipts(value: DirectDelivery, itemId: string) {
  const verified = publishedCandidateArtifacts(value);
  const receipts = candidateCommandArtifactReceipts(value);
  return (value.contract?.value.acceptance ?? []).flatMap(rule => {
    const { missing, matching } = requiredOutputs(value, rule.id, receipts, verified);
    return missing.length ? matching.filter(row => row.itemId === itemId) : [];
  });
}

export function attachCommandArtifactEvidence(value: DirectDelivery, proofs: ReturnType<typeof candidateProofs>,
  receipts: Receipts, verified: readonly DirectCommandArtifact[]) {
  return proofs.map(check => {
    let considered = receipts;
    let covered = false;
    if (receipts.length && value.contract?.value.reviewMode === 'execution'
      && value.contract.value.acceptance.some(rule => rule.id === check.criterionId && rule.capability === 'module-shell')) {
      const eligible = citedOutputs(value, check.criterionId, receipts, check.proofs.map(proof => proof.id));
      if (eligible.length) {
        considered = eligible;
        covered = true;
      }
    }
    const { matching, available, missing } = requiredOutputs(value, check.criterionId, considered, verified, covered);
    if (!missing.length && !available.length) return check;
    const additions = available.map(file => ({ id: receiptDigest(['command-artifact/v1', file.receiptId, file.path, file.sha256]),
      detail: mainT('main.directDelivery.commandArtifactVerified', { path: file.path, size: file.size, sha256: file.sha256 }) }));
    return { ...check, proofs: [...check.proofs, ...additions],
      missing: [...check.missing, ...missing.map(path => mainT('main.directDelivery.commandArtifactReceiptMissing', { path }))],
      retestPaths: missing.length ? [...new Set([...check.retestPaths, ...matching.flatMap(row => row.entryPaths)])] : check.retestPaths,
      fingerprint: receiptDigest([check.fingerprint, additions.map(row => row.id), missing]) };
  });
}

function missingEvidence(value: DirectDelivery): Error {
  if (value.contract?.value.reviewMode === 'execution') return new Error(recoveryText().executionMissing);
  return new Error(mainT('main.directDelivery.independentVerificationMissingEvidence'));
}

// Approval checks are synchronous. Rebind the sealed execution IDs to
// their issuer here. Publication additionally supplies the fully reopened
// checks, including derived entries, after replaying every citation.
function receiptChecks(value: DirectDelivery, candidate: DirectFileSnapshot, reopened?: ReturnType<typeof candidateProofs>) {
  const report = value.verification!;
  const rules = value.contract!.value.acceptance;
  const joint = jointExecutionChecks(value);
  const invalid = (): never => { throw missingEvidence(value); };
  if (verificationFormat(value) !== 'v3' || reopened && reopened.length !== rules.length) invalid();
  for (const [index, rule] of rules.entries()) {
    const row = report.rows[index]!;
    const check = reopened?.[index];
    if (reopened && (check?.criterionId !== rule.id || check.receiptRule !== 1 || check.version !== 3
      || check.fingerprint !== value.verificationEvidence!.fingerprints[rule.id]
      || row.status === 'pass' && (check.missing.length || !check.proofs.length
        || (report.execution
          ? !row.evidence?.length || row.evidence.some(id => !check.proofs.some(proof => proof.id === id))
          : stable(check.proofs.map(proof => proof.id)) !== stable(row.evidence))))) invalid();
  }
  if (reopened) return reopened;
  return rules.filter(rule => rule.capability === 'module-shell').map(rule => {
    const row = report.rows.find(row => row.id === rule.id)!;
    const declaration = joint?.declarations.find(record => record.criterionId === rule.id);
    const proofs: { id: string; detail: string }[] = [];
    for (const job of value.jobs) {
      if (job.kind !== 'worker' || job.status !== 'done' || !job.workerReceipt || !job.itemId
        || !value.integrated!.itemIds.includes(job.itemId)) continue;
      for (const test of job.tests ?? []) {
        if (test.joint && !joint?.verified.has(test) || declaration && !test.joint?.criterionIds.includes(rule.id)) continue;
        const entries = test.commandEvidence?.entries ?? [{ path: test.inputPath }];
        // An old unittest discovery can lack an explicit entry. Check
        // only the sealed ID of its single target, never grant new access.
        const discovery = !entries.length && !test.inputPath && !test.inputSha256
          && test.argv.slice(1, 4).join(' ') === '-m unittest discover' && test.argv.includes('-v');
        const paths = discovery ? test.inputs?.filter(input => /(?:^|\/)test\w*\.py$/.test(input.path)) ?? [] : entries;
        if (discovery && paths.length !== 1) continue;
        for (const { path } of paths) {
          if (declaration && path !== declaration.entry) continue;
          const id = receiptDigest([candidate.id, rule.id, job.id, test.turnId, test.toolCallId, path, receiptDigest(test)]);
          if (row.evidence?.includes(id)) proofs.push({ id, detail: path });
        }
      }
    }
    return { criterionId: rule.id, proofs, missing: [] as string[] };
  });
}

export function assertRequiredArtifacts(value: DirectDelivery, reopened?: ReturnType<typeof candidateProofs>): void {
  const receipts = candidateCommandArtifactReceipts(value);
  const verified = publishedCandidateArtifacts(value);
  const candidate = value.integrated?.snapshot;
  // The session preflight separately reopens the complete scripts and replays
  // submissions. Legacy proof IDs cannot represent a derived entry.
  if (value.contract?.value.reviewMode === 'execution' || value.verification?.execution) {
    if (!value.verification?.execution || value.verification.session || verificationFormat(value) !== 'v3')
      throw missingEvidence(value);
  } else if (value.verification?.session && verificationFormat(value) !== (value.verificationVersion === 3 ? 'v3' : 'v2'))
    throw missingEvidence(value);
  const audit = value.jobs.findLast(job => job.kind === 'verification' && job.revisionId === value.revisionId
    && job.baseId === candidate?.id && job.contractDigest === value.contract?.digest);
  const checks = value.selfTestProfile === 'worker-test/v1' && candidate
    ? audit?.receiptRule || audit?.executionRule ? receiptChecks(value, candidate, reopened) : candidateProofs(value, candidate, candidate.files) : [];
  for (const joint of value.contract ? jointDeclarations(value.contract.value) : []) {
    const check = checks.find(item => item.criterionId === joint.criterionId);
    const row = value.verification?.rows.find(item => item.id === joint.criterionId);
    if (!candidate || value.verification?.candidate !== candidate.id || !check?.proofs.length || check.missing.length
      || row?.status !== 'pass' || check.proofs.some(proof => !row.evidence?.includes(proof.id)))
      throw missingEvidence(value);
  }
  for (const rule of value.contract?.value.acceptance ?? []) {
    const row = value.verification?.rows.find(row => row.id === rule.id);
    let eligible = receipts;
    const covered = !!audit?.executionRule && rule.capability === 'module-shell' && row?.status === 'pass';
    if (covered) eligible = citedOutputs(value, rule.id, receipts, row.evidence ?? []);
    const { missing } = requiredOutputs(value, rule.id, eligible, verified, covered);
    if (missing.length) throw new Error(mainT('main.directDelivery.commandArtifactReceiptMissing', { path: missing.join(', ') }));
  }
  for (const check of checks) {
    const rule = value.contract!.value.acceptance.find(row => row.id === check.criterionId)!;
    if (rule.capability !== 'module-shell') continue;
    const row = value.verification?.rows.find(row => row.id === rule.id);
    if (!audit?.receiptRule && value.verification?.session && row?.status === 'pass' && !check.proofs.length) {
      const submission = value.verification.session.submissions.find(item => item.id === rule.id);
      if (row.evidence?.length && submission?.refs.some(ref => ref.use === 'result')) continue;
    }
    const unchanged = value.revisionId && value.jobs.some(job => job.revisionId === value.revisionId && job.itemId === rule.workItemId
      && !job.evidenceOnly && job.workerReceipt?.changes.length === 0);
    if ((row?.status === 'pass' || unchanged) && (check.missing.length || !check.proofs.length
      || row?.status === 'pass' && !check.proofs.some(proof => row.evidence?.includes(proof.id))))
      throw missingEvidence(value);
  }
}

/** A prior application-generated missing-output finding can be reconsidered once.
 * Model wording alone, a different failed check or a new package requirement never qualifies. */
function correctedOutputBasis(value: DirectDelivery, checks: ReturnType<typeof candidateProofs>, rules: Rule[]) {
  const { contract, verificationEvidence: saved, verification, publication } = value;
  if (!contract || !verification || !publication || !saved || saved.contractDigest !== contract.digest
    || deriveExecutionContract(contract.value).contractSha256 !== contract.digest
    || stable(saved.rows) !== stable(verification.rows) || rules.length !== checks.length
    || rules.some(rule => !rule.paths?.length || rule.evidence.length !== 1 || rule.evidence[0] !== 'file')) return;
  const oldMessages = (['zh-CN', 'en-US'] as const).map(locale =>
    translate(locale, 'main.directDelivery.commandArtifactReceiptMissing', { path: 'outputs' }));
  for (const check of checks) {
    const row = saved.rows.find(row => row.id === check.criterionId);
    if (!row || !oldMessages.includes(row.detail.split('\n')[0]!)
      || saved.fingerprints[check.criterionId] !== receiptDigest([check.fingerprint, [], ['outputs']])) return;
  }
  return receiptDigest(['corrected-output/v1', value.id, value.revisionId, contract.digest, verification.candidate,
    publication.snapshot.digest, checks.map(check => [check.criterionId, check.fingerprint])]);
}

export function baselineReverificationScope(value: DirectDelivery, job: DirectJob) {
  const { base, contract, publication, verification } = value;
  const candidate = value.integrated?.snapshot;
  if (job.kind !== 'verification' || job.status !== 'done' || job.revisionId !== value.revisionId
    || !base || !contract || !candidate || !publication || publication.decisionId || value.acceptedMissing || !verification
    || job.contractDigest !== contract.digest || job.baseId !== candidate.id || verification.candidate !== candidate.id
    || publication.snapshot.baselineId !== base.id || publication.snapshot.candidateId !== candidate.id
    || publication.reportDigest !== deliveryVerificationDigest(verification, null, publication.artifacts)) return;

  const unresolved = verification.rows.filter(row => row.status !== 'pass');
  if (!unresolved.length || unresolved.some(row => row.status !== 'missing')) return;
  const pendingIds = new Set(unresolved.map(row => row.id));
  const rules = contract.value.acceptance.filter(rule => pendingIds.has(rule.id));
  if (rules.length !== pendingIds.size || rules.some(rule => rule.capability !== 'module-inspection'
    || rule.source !== 'candidate-file' || packageRequirement(rule).length)) return;

  const checks = (job.receiptRule ? candidateProofs(value, candidate, candidate.files, undefined, undefined, 3, job.receiptRule)
    : candidateProofs(value, candidate, candidate.files)).filter(check => pendingIds.has(check.criterionId));
  if (checks.some(check => check.missing.length || !check.proofs.length)) return;
  const paths = [...new Set(checks.flatMap(check => check.paths ?? []))];
  const recoveries = value.jobs.filter(row => row.verificationRecovery && row.baseId === candidate.id
    && row.contractDigest === contract.digest);
  if (recoveries.some(row => row.verificationRecovery && 'correctedOutputBasis' in row.verificationRecovery)) return;
  const correction = correctedOutputBasis(value, checks, rules);
  if (correction) return { base, candidate, paths, report: verification, preview: publication.snapshot,
    correctedOutputBasis: correction, dependencyEvidence: undefined };
  if (recoveries.some(row => row.verificationRecovery?.dependencyEvidence)) return;
  const receipts = recoveries.length ? candidateDependencyInstalls(value, candidate).filter(receipt =>
    receipt.files.some(file => file.path !== receipt.lockPath && file.package && file.version && file.source && paths.includes(file.path))) : [];
  if (recoveries.length && !receipts.length) return;
  const dependencyEvidence = receipts.length ? {
    reason: 'dependency-provenance' as const,
    basis: receiptDigest(['dependency-provenance', candidate.id, contract.digest, receipts]),
  } : undefined;
  return { base, candidate, paths: [...new Set([...paths, ...dependencyReceiptPaths(receipts)])],
    report: verification, preview: publication.snapshot, dependencyEvidence, correctedOutputBasis: undefined };
}

function boundedEntries<T>(rows: readonly T[], bytes: number): T[] {
  const shown: T[] = [];
  for (const row of rows) {
    bytes -= Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes < 0) break;
    shown.push(row);
  }
  return shown;
}

/** Hashes come from the file port's verified snapshot manifests, with explicit coverage for each list. */
export function verificationBaselineComparison(baseline: DirectFileSnapshot, candidate: DirectFileSnapshot,
  preview: DirectFileDeliverySnapshot, paths: ReadonlySet<string>) {
  const before = new Map(baseline.files.map(file => [file.path, file.sha256]));
  const after = new Map(candidate.files.map(file => [file.path, file.sha256]));
  const changedPaths = boundedEntries(preview.changes.map(change => change.path), 16 * 1024);
  const related = [...paths].map(path => ({ path, baselineSha256: before.get(path) ?? null, candidateSha256: after.get(path) ?? null }));
  const relatedFiles = boundedEntries(related, 24 * 1024);
  return { baselineId: preview.baselineId, candidateId: preview.candidateId,
    totalChangedPaths: preview.changes.length, changedPaths, omittedChangedPaths: preview.changes.length - changedPaths.length,
    relatedFiles, omittedRelatedFiles: related.length - relatedFiles.length };
}
