import type { DirectDelivery, DirectDeliveryView, DirectJob } from '../../src/model/direct-delivery.ts';
import { isAddress, isDigest, portableFilePath } from './direct-delivery-file-store.ts';

const done = (job: DirectJob) => job.status === 'done';
const inProgress = (job: DirectJob) => job.status === 'queued' || job.status === 'active';
const currentJobs = (value: DirectDelivery) => value.jobs.filter(job => job.changeId
  ? job.changeId === value.change?.id : job.revisionId === value.revisionId);

export function externalAiTaskReceipt(value: DirectDelivery, requestId: string) {
  return { taskId: value.id, requestId, status: externalAiStatus(value) };
}

function externalAiPhase(value: DirectDelivery): 'planning' | 'executing' | 'verifying' {
  if (!value.contract || value.change?.status === 'reviewing' || value.change?.status === 'clarifying') return 'planning';
  if (currentJobs(value).some(job => job.kind === 'verification' && inProgress(job)) || value.approval?.kind === 'delivery') return 'verifying';
  return 'executing';
}

function externalAiStatus(value: DirectDelivery): ReturnType<typeof externalAiPhase> | 'awaiting_approval' | 'attention' | 'delivered' | 'canceled' {
  if (value.closed) return value.closed;
  if (value.approval && value.approval.kind !== 'issue') return 'awaiting_approval';
  if (value.approval?.kind === 'issue' || value.change?.status === 'clarifying'
    || currentJobs(value).some(job => job.status === 'attention')) return 'attention';
  return externalAiPhase(value);
}

export function externalAiTaskStatus(value: DirectDelivery, requestId: string, view: DirectDeliveryView) {
  const info = externalAiTaskReceipt(value, requestId);
  const jobs = currentJobs(value);
  const counts = { queued: 0, active: 0, done: 0, attention: 0 };
  for (const job of jobs) counts[job.status]++;
  const blocked = jobs.find(job => job.id === value.approval?.jobId) ?? jobs.find(job => job.status === 'attention');
  const reason = blocked?.kind === 'planning' ? view.planning?.issue?.kind : undefined;
  const needsClarification = value.change?.status === 'clarifying';
  return {
    ...info,
    originalRequestId: value.requestId,
    workOrder: { runtime: value.runtime, phase: value.closed ?? externalAiPhase(value), jobs: counts },
    ...(info.status === 'attention' ? { blocker: {
      code: needsClarification ? 'clarification-required' : reason ?? 'work-order-attention',
      summary: needsClarification ? 'The planner requested clarification in ANS Studio.'
        : view.approval?.summary ?? 'A work order requires attention in ANS Studio.',
      ...(blocked ? { jobId: blocked.id, jobKind: blocked.kind } : {}),
    } } : {}),
    ...(view.approval ? { decision: { source: 'desktop' as const, kind: view.approval.kind,
      summary: view.approval.summary, options: view.approval.options.map(({ label, requiresDetail }) => ({ label, requiresDetail: !!requiresDetail })) } } : {}),
  };
}

function projectFile(file: string): boolean {
  if (file.endsWith('/')) return false;
  const publishedArtifact = /^\.ans\/deliverables\/[a-f0-9]{20}\/[a-f0-9]{20}\/(.+)$/.exec(file);
  return portableFilePath(publishedArtifact?.[1] ?? file);
}

function testReceipts(value: DirectDelivery, candidate: NonNullable<DirectDelivery['integrated']>['snapshot'], scope: 'candidate' | 'delivered') {
  const hashes = new Map(candidate.files.map(({ path, sha256 }) => [path, sha256]));
  const receipts = [];
  for (const job of value.jobs) {
    const binding = job.workerReceipt?.binding;
    if (job.kind !== 'worker' || !done(job) || !binding || !isAddress(job.id)
      || binding.taskId !== job.id || binding.deliveryId !== value.id || binding.projectRoot !== value.projectRoot
      || !(job.revisionId === value.revisionId && job.contractDigest === value.contract?.digest || value.retainedWorkerJobIds?.includes(job.id))) continue;
    for (const test of job.tests ?? []) {
      if (!isAddress(test.toolCallId) || test.roleId !== job.role || test.cwd !== binding.workspaceRoot || !test.process?.started
        || !Number.isInteger(test.outcome.exitCode) || test.outcome.timedOut || test.outcome.error) continue;
      const inputs = test.commandEvidence?.entries ?? [{ path: test.inputPath, sha256: test.inputSha256 }];
      const matches = ({ path, sha256 }: { path: string; sha256: string }) => projectFile(path) && isDigest(sha256) && hashes.get(path) === sha256;
      if (!inputs.length || !inputs.every(matches) || test.inputs && !test.inputs.every(matches)) continue;
      const auditDigest = test.strictAudit?.status === 'passed' && isDigest(test.strictAudit.digest) ? test.strictAudit.digest : undefined;
      receipts.push({ scope, candidateId: candidate.id, jobId: job.id, toolCallId: test.toolCallId, exitCode: test.outcome.exitCode,
        writeAuditPassed: test.writeAuditPassed, ...(auditDigest ? { auditDigest } : {}), inputs: inputs.map(({ path, sha256 }) => ({ path, sha256 })) });
    }
  }
  return receipts;
}

export function externalAiTaskResult(value: DirectDelivery, requestId: string, view: DirectDeliveryView) {
  const task = externalAiTaskReceipt(value, requestId);
  const snapshot = value.integrated?.snapshot;
  const publication = value.publication?.snapshot;
  const verification = view.verification ?? (value.verification && value.verification.candidate === snapshot?.id
    && (!value.verificationEvidence || value.verificationEvidence.contractDigest === value.contract?.digest) ? value.verification : undefined);
  const receipt = value.closed === 'delivered' ? value.receipt : undefined;
  const rows = verification?.rows.map(row => ({ id: row.id, status: row.status,
    ...('acceptedMissing' in row && row.acceptedMissing ? { acceptedMissing: true } : {}) }));
  return {
    ...task,
    originalRequestId: value.requestId,
    ...(snapshot ? { candidate: { id: snapshot.id, ...(publication?.candidateId === snapshot.id
      ? { files: publication.changes.map(change => change.path).filter(projectFile) } : {}) } } : {}),
    ...(verification && rows ? { verification: { candidateId: verification.candidate,
      summary: `${rows.filter(row => row.status === 'pass').length} of ${rows.length} acceptance criteria passed.`, rows } } : {}),
    ...(receipt ? { receipt: { digest: receipt.digest, summary: receipt.summary, files: receipt.files.filter(projectFile) } } : {}),
    selfTests: snapshot ? testReceipts(value, snapshot, receipt ? 'delivered' : 'candidate') : [],
  };
}
