import type { DirectDelivery, DirectFileDeliverySnapshot, DirectFileSnapshot, DirectJob } from '../../src/model/direct-delivery.ts';
import type { DirectCommandArtifact, ProjectDependencyReceipt } from '../../src/model/runtime.ts';
import { candidateDependencyInstalls, candidateProofs, deliveryVerificationDigest, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { mainT } from './i18n.ts';

export const baselineReverificationOption = 'reverify-baseline';

export function dependencyReceiptPaths(receipts: readonly ProjectDependencyReceipt[]): string[] {
  return receipts.flatMap(receipt => [receipt.manifestPath, ...receipt.files.map(file => file.path)]);
}

export function candidateCommandArtifactReceipts(value: DirectDelivery) {
  return value.jobs.filter(job => job.kind === 'worker' && job.status === 'done' && job.workerReceipt && job.itemId
    && (job.contractDigest === value.contract?.digest || value.retainedWorkerJobIds?.includes(job.id)))
    .flatMap(job => (job.tests ?? []).flatMap(test => test.outcome.exitCode === 0 && test.writeAuditPassed && test.strictAudit?.status === 'passed'
      ? (test.commandEvidence?.artifacts ?? []).map(artifact => ({ itemId: job.itemId!, artifact,
        entryPaths: (test.commandEvidence?.entries ?? []).map(entry => entry.path) })) : []));
}

export function publishedCandidateArtifacts(value: DirectDelivery): readonly DirectCommandArtifact[] {
  return value.publication?.snapshot.candidateId === value.integrated?.snapshot.id ? value.publication?.artifacts ?? [] : [];
}

export function missingCommandArtifactReceipts(value: DirectDelivery, itemId: string) {
  const verified = publishedCandidateArtifacts(value);
  const received = candidateCommandArtifactReceipts(value).filter(row => row.itemId === itemId);
  const present = new Set(verified.filter(file => received.some(({ artifact }) => artifact.receiptId === file.receiptId
    && artifact.path === file.path)).map(file => file.path.toLowerCase()));
  return received.filter(({ artifact }) => !present.has(artifact.path.toLowerCase()));
}

export function attachCommandArtifactEvidence(value: DirectDelivery, proofs: ReturnType<typeof candidateProofs>,
  receipts: ReturnType<typeof candidateCommandArtifactReceipts>, verified: readonly DirectCommandArtifact[]) {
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
  if (rules.length !== pendingIds.size || rules.some(rule => rule.capability !== 'module-inspection' || rule.source !== 'candidate-file')) return;

  const checks = candidateProofs(value, candidate, candidate.files).filter(check => pendingIds.has(check.criterionId));
  if (checks.some(check => check.missing.length || !check.proofs.length)) return;
  const paths = [...new Set(checks.flatMap(check => check.paths ?? []))];
  const recoveries = value.jobs.filter(row => row.verificationRecovery && row.baseId === candidate.id
    && row.contractDigest === contract.digest);
  if (recoveries.some(row => row.verificationRecovery?.dependencyEvidence)) return;
  const receipts = recoveries.length ? candidateDependencyInstalls(value, candidate).filter(receipt =>
    receipt.files.some(file => file.path !== receipt.lockPath && file.package && file.version && file.source && paths.includes(file.path))) : [];
  if (recoveries.length && !receipts.length) return;
  const dependencyEvidence = receipts.length ? {
    reason: 'dependency-provenance' as const,
    basis: receiptDigest(['dependency-provenance', candidate.id, contract.digest, receipts]),
  } : undefined;
  return { base, candidate, paths: [...new Set([...paths, ...dependencyReceiptPaths(receipts)])],
    report: verification, preview: publication.snapshot, dependencyEvidence };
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
