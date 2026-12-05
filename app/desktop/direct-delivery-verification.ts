import type { DirectDelivery, DirectFileDeliverySnapshot, DirectFileSnapshot, DirectJob } from '../../src/model/direct-delivery.ts';
import type { ProjectDependencyReceipt } from '../../src/model/runtime.ts';
import { candidateDependencyInstalls, candidateProofs, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';

export const baselineReverificationOption = 'reverify-baseline';

export function dependencyReceiptPaths(receipts: readonly ProjectDependencyReceipt[]): string[] {
  return receipts.flatMap(receipt => [receipt.manifestPath, ...receipt.files.map(file => file.path)]);
}

export function baselineReverificationScope(value: DirectDelivery, job: DirectJob) {
  const { base, contract, publication, verification } = value;
  const candidate = value.integrated?.snapshot;
  if (job.kind !== 'verification' || job.status !== 'done' || job.revisionId !== value.revisionId
    || !base || !contract || !candidate || !publication || publication.decisionId || value.acceptedMissing || !verification
    || job.contractDigest !== contract.digest || job.baseId !== candidate.id || verification.candidate !== candidate.id
    || publication.snapshot.baselineId !== base.id || publication.snapshot.candidateId !== candidate.id
    || publication.reportDigest !== receiptDigest([verification, null])) return;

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
