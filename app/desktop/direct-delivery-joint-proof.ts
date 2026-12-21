import type { DirectDelivery, DirectJointSource } from '../../src/model/direct-delivery.ts';
import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { stable } from './direct-delivery-file-store.ts';
import { candidateProofs } from './direct-delivery-verification.ts';
import { jointDeclarations } from './direct-delivery-joint-proof-data.ts';

export { bindJointTest, jointDeclarations } from './direct-delivery-joint-proof-data.ts';

/** Return only the sources of actual current proofs. The caller still has to
 * compare these to a fresh authorized read before using any result. */
export function jointProofSources(value: DirectDelivery): DirectJointSource[] {
  const snapshot = value.integrated?.snapshot;
  if (!snapshot || !value.contract) return [];
  const rules = jointDeclarations(value.contract.value);
  if (!rules.some(rule => rule.modules.some(mod => mod.projectId))) return [];
  const checks = candidateProofs(value, snapshot, snapshot.files);
  const sources = new Map<string, DirectJointSource>();
  for (const rule of rules) {
    const check = checks.find(row => row.criterionId === rule.criterionId);
    if (!check || check.missing.length) continue;
    for (const job of value.jobs) {
      if (job.itemId !== rule.workItemId) continue;
      for (const test of job.tests ?? []) {
        if (!test.joint?.criterionIds.includes(rule.criterionId)) continue;
        const id = receiptDigest([snapshot.id, rule.criterionId, job.id, test.turnId, test.toolCallId, rule.entry, test.joint.digest]);
        if (check.proofs.some(row => row.id === id))
          for (const source of test.joint.sources) sources.set(stable(source), source);
      }
    }
  }
  return [...sources.values()].sort((a, b) => a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0);
}
