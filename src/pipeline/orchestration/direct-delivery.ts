import { candidateProofs as collectProofs, verificationFormat as reportFormat, sessionVerificationReport as assessSession,
  workerReport as parseSummary, workerEvidence as parseEvidence, reviewProgressValid as checkProgress }
  from '../../service/direct-delivery/public.ts';

// Keep the session handoff data-only. The host owns the attempt and the Service owns proof validation.
export type { DirectCriterionProof } from '../../service/direct-delivery/public.ts';
export function workerReport(...args: Parameters<typeof parseSummary>) {
  return parseSummary(...args);
}
export function workerEvidence(...args: Parameters<typeof parseEvidence>) {
  return parseEvidence(...args);
}
export function reviewProgressValid(...args: Parameters<typeof checkProgress>) {
  return checkProgress(...args);
}
export function candidateProofs(...args: Parameters<typeof collectProofs>) {
  return collectProofs(...args);
}
export function verificationFormat(...args: Parameters<typeof reportFormat>) {
  return reportFormat(...args);
}
export function sessionVerificationReport(...args: Parameters<typeof assessSession>) {
  return assessSession(...args);
}

export { DirectDeliveryService, deliveryVerificationDigest, deliveryView, enqueue, readyItems, receiptDigest, recordDeliveryActivity, reviseApprovedContract,
  roleRosterDigest, settlePlanningContract } from '../../service/direct-delivery/public.ts';
export { DirectPlanError, DirectReportError, DirectVerificationReportError, assignmentReport, candidateDependencyInstalls, criterionFingerprints, displayContract,
  preservePlanRequirements, readChangeReview, readPlan, reusableVerificationRows, verificationReport } from '../../service/direct-delivery/reports.ts';
export { completeChangeApply, directChangeAllowsJob, directChangeFenced, reusableChangeJobIds, settleChangeFailure, settleChangeReview }
  from '../../service/direct-delivery/midrun-change.ts';
export { approvedRosterFrom } from '../../service/direct-delivery/role-roster.ts';
export { deriveExecutionContract, deriveRoleDocuments } from '../../service/durable-workflow/execution-contract.ts';
