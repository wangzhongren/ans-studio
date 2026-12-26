import type { DirectApproval, DirectDelivery, DirectDeliveryView, DirectJob } from '../../src/model/direct-delivery.ts';
import { isAddress, isDigest, portableFilePath } from './direct-delivery-file-store.ts';
import { jointDeclarations, jointProofSources } from './direct-delivery-joint-proof.ts';
import { hasJoint, sourceView } from './direct-delivery-joint-flow.ts';
import { reviewOf } from './direct-delivery-session-review.ts';
import { supersededByRepair } from './direct-delivery-repair.ts';
import { recoveryText } from './direct-delivery-recovery.ts';
import { checkedFailure, failureExplanation } from './direct-delivery-delegation.ts';

function jointStatus(value: DirectDelivery, view: DirectDeliveryView) {
  if (!hasJoint(value)) return value.flowVersion ? { joint: !!view.joint } : {};
  try {
    const sources = sourceView(jointProofSources(value));
    const rows = jointDeclarations(value.contract!.value).map(rule => ({
      ...rule, status: view.verification?.rows.find(row => row.id === rule.criterionId)?.status ?? 'pending',
    }));
    return { joint: { rows, sources, candidateId: value.integrated?.snapshot.id,
      ...(view.summary ? { summary: publicText(view.summary) } : {}) } };
  } catch { return { joint: { status: 'blocked' } }; }
}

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

// Only project the business fields. Raw card details can contain model output, prompts or diagnostics.
function publicText(text: string, limit = 240): string {
  return text.slice(0, limit + 512)
    .replace(/(?:authorization|bearer|api[_ -]?key|password|token|secret|private[_ -]?key|prompt|internal[_ -]?context|密钥|内部上下文|提示词|\bsk-|\bgh[pousr]_)[\s\S]*/i, '[redacted]')
    .replace(/(?:[a-z]:[\\/]|\\\\|(?:^|[\s"'(=：:])\/)[^\n]*/gim, ' [path]')
    .slice(0, limit);
}

export type ExternalDecision = { decisionDigest: string; choices: DirectApproval['options'] };

function publicRisk({ payment, access, migration, requested, basis }: NonNullable<DirectDeliveryView['review']>['risk']) {
  return { payment, access, migration, requested, basis: publicText(basis, 2048) };
}

function decisionBasis(value: DirectDelivery, approval: DirectApproval) {
  const job = value.jobs.find(row => row.id === approval.jobId);
  const draft = approval.kind === 'contract' ? value.draft : approval.kind === 'change' ? value.change?.proposal : undefined;
  const contract = draft?.contract ?? value.contract?.value;
  const candidate = value.integrated?.snapshot;
  const publication = value.publication;
  const report = value.verification;
  const proposal = value.change?.proposal;
  return {
    ...(contract ? { executionContract: {
      digest: draft?.digest ?? value.contract?.digest,
      ...(value.flowVersion && contract.reviewRisk && { reviewMode: contract.reviewMode, reviewRisk: publicRisk(contract.reviewRisk) }),
      objectives: contract.objectives.slice(0, 10).map(text => publicText(text)),
      ...contract.objectives.some(text => text.startsWith('joint/')) ? { joint: jointDeclarations(contract) } : {},
      outOfScope: contract.outOfScope.slice(0, 10).map(text => publicText(text)),
      roles: contract.roles.slice(0, 20).map(row => ({ id: publicText(row.id),
        writePaths: row.writePaths.filter(portableFilePath).slice(0, 16).map(file => publicText(file, 160)) })),
      acceptance: contract.acceptance.slice(0, 40).map(row => ({ id: publicText(row.id), behavior: publicText(row.behavior) })),
    } } : {}),
    ...(approval.kind === 'change' && proposal ? { change: {
      parentDigest: value.change?.parentDigest, summary: publicText(proposal.summary, 600),
      affectedItemIds: proposal.affectedItemIds.slice(0, 40).map(id => publicText(id)),
    } } : {}),
    ...(job && (approval.kind === 'issue' || job.status === 'attention') ? { issue: { jobKind: job.kind, attempt: job.attempt,
      reason: publicText((job.status === 'attention' ? job.detail : undefined) ?? approval.summary, 500),
    } } : {}),
    ...(candidate && publication ? { candidate: { id: candidate.id, writebackDigest: publication.digest,
      fileCount: publication.snapshot.changes.length,
      files: publication.snapshot.changes.filter(row => projectFile(row.path)).slice(0, 80)
        .map(({ path, after }) => ({ path: publicText(path), sha256: after })) } } : {}),
    ...(report ? { verification: { candidateId: report.candidate,
      ...(value.flowVersion && { judge: report.execution ? 'convener' : 'verifier' }),
      passed: report.rows.filter(row => row.status === 'pass').length,
      total: report.rows.length, rows: report.rows.slice(0, 40).map(row => ({ id: publicText(row.id), status: row.status,
        ...(row.status === 'pass' ? {} : { reason: publicText(row.detail) }) })) } } : {}),
  };
}

function modelStatus(view: DirectDeliveryView) {
  const card = view.approval as (DirectApproval & { delegation?: { reason: string } }) | undefined;
  const result: { modelFailure?: DirectDeliveryView['modelFailure']; delegationReason?: string; explanation?: string } = {};
  const fact = checkedFailure(view.modelFailure);
  if (fact) {
    result.modelFailure = fact;
    result.explanation = failureExplanation(fact);
  }
  if (card?.delegation && ['model-error','manual','not-allowed','invalid-format','write-failed'].includes(card.delegation.reason)) {
    result.delegationReason = card.delegation.reason;
    if (card.delegation.reason === 'model-error' && fact?.stage !== 'delegation')
      result.explanation = recoveryText().legacyFailure;
  }
  return result;
}

export function externalAiTaskStatus(value: DirectDelivery, requestId: string, view: DirectDeliveryView, decision?: ExternalDecision) {
  const info = externalAiTaskReceipt(value, requestId);
  if (view.approval?.kind === 'issue' && !view.approval.options.length)
    return { ...info, ...modelStatus(view), ...(value.flowVersion && { flowVersion: value.flowVersion, joint: !!view.joint }),
      status: 'attention' as const, blocker: { code: 'work-order-attention', summary: publicText(view.approval.summary) },
      review: { stop: 'stale' }, decision: { source: 'desktop' as const, kind: 'issue' as const, options: [] } };
  const jobs = currentJobs(value);
  const counts = { queued: 0, active: 0, done: 0, attention: 0 };
  for (const job of jobs) counts[job.status]++;
  const blocked = jobs.find(job => job.id === value.approval?.jobId) ?? jobs.find(job => job.status === 'attention');
  const reason = blocked?.kind === 'planning' ? view.planning?.issue?.kind : undefined;
  const needsClarification = value.change?.status === 'clarifying';
  return {
    ...info,
    ...modelStatus(view),
    ...jointStatus(value, view),
    originalRequestId: value.requestId,
    workOrder: { runtime: value.runtime, phase: value.closed ?? externalAiPhase(value), jobs: counts },
    ...reviewStatus(value, view),
    ...(info.status === 'attention' ? { blocker: {
      code: needsClarification ? 'clarification-required' : reason ?? 'work-order-attention',
      summary: needsClarification ? 'The planner requested clarification in ANS Studio.'
        : publicText(view.approval?.summary ?? 'A work order requires attention in ANS Studio.'),
      ...(blocked ? { jobId: blocked.id, jobKind: blocked.kind } : {}),
    } } : {}),
    ...(view.approval ? { decision: { source: 'desktop' as const, kind: view.approval.kind,
      summary: publicText(view.approval.summary),
      ...(decision ? { approvalId: view.approval.id, decisionDigest: decision.decisionDigest,
        basis: decisionBasis(value, view.approval),
        options: decision.choices.map(({ id, label, requiresDetail }) => ({ optionId: id, label: publicText(label), requiresDetail: !!requiresDetail })) }
        : { options: view.approval.options.map(({ label, requiresDetail }) => ({ label: publicText(label), requiresDetail: !!requiresDetail })) }),
    } } : {}),
  };
}

function reviewStatus(value: DirectDelivery, view: DirectDeliveryView) {
  const version = value.flowVersion ? { flowVersion: value.flowVersion } : {};
  const info = view.review;
  const contract = value.contract?.value ?? value.draft?.contract;
  const review = info && { mode: info.mode, judge: info.judge, risk: publicRisk(info.risk), judged: info.judged,
    ...(contract && { scope: { digest: value.contract?.digest ?? value.draft?.digest,
      criteria: contract.acceptance.map(row => publicText(row.id)),
      items: contract.workItems.map(row => ({ id: publicText(row.id), roleId: publicText(row.roleId) })) } }),
    total: info.total, active: info.active, ...(info.blocked && { blocked: publicText(info.blocked) }) };
  const audit = currentJobs(value).findLast(job => job.kind === 'verification' && job.verificationVersion === 3 && !job.executionRule);
  if (!audit || supersededByRepair(value, audit)) return { ...version, ...(review && { review }) };
  const state = reviewOf(audit);
  const pending = state?.pending ?? value.contract?.value.acceptance.map(row => row.id) ?? [];
  return { ...version, review: { ...review, saved: state?.rows.length ?? 0, remaining: pending.length,
    ...(state?.teams && (state.teams.length > 1 || state.receiptRule) && { teams: state.teams.map(team => ({
      id: publicText(team.binding.teamId!, 64), saved: team.rows.length, remaining: team.pending.length,
      ...(team.progressAt !== undefined && { progressAt: team.progressAt }),
      ...(team.pending[0] && { current: publicText(team.pending[0], 160) }), ...(team.stop && { stop: team.stop }),
    })) }),
    ...(pending[0] && { current: publicText(pending[0], 160) }),
    ...(audit.status === 'attention' && { stop: state?.stop ?? 'stale' }) } };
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
      const external = test.joint?.sources ?? [];
      if (!inputs.length || !inputs.every(matches) || test.inputs && !test.inputs.every(file => matches(file)
        || external.some(source => source.path === file.path && source.sha256 === file.sha256))) continue;
      const auditDigest = test.strictAudit?.status === 'passed' && isDigest(test.strictAudit.digest) ? test.strictAudit.digest : undefined;
      receipts.push({ scope, candidateId: candidate.id, jobId: job.id, toolCallId: test.toolCallId, exitCode: test.outcome.exitCode,
        writeAuditPassed: test.writeAuditPassed, ...(auditDigest ? { auditDigest } : {}),
        ...(test.joint ? { jointDigest: test.joint.digest, external: sourceView(external) } : {}),
        inputs: (test.joint && test.inputs ? test.inputs : inputs).map(({ path, sha256 }) => ({ path, sha256 })) });
    }
  }
  return receipts;
}

export function externalAiTaskResult(value: DirectDelivery, requestId: string, view: DirectDeliveryView) {
  const task = externalAiTaskReceipt(value, requestId);
  const snapshot = value.integrated?.snapshot;
  const publication = value.publication?.snapshot;
  const verification = view.verification ?? (!value.flowVersion && value.verification && value.verification.candidate === snapshot?.id
    && (!value.verificationEvidence || value.verificationEvidence.contractDigest === value.contract?.digest) ? value.verification : undefined);
  const receipt = value.closed === 'delivered' ? value.receipt : undefined;
  const rows = verification?.rows.map(row => ({ id: row.id, status: row.status,
    ...('acceptedMissing' in row && row.acceptedMissing ? { acceptedMissing: true } : {}) }));
  return {
    ...task,
    ...(value.flowVersion && reviewStatus(value, view)),
    ...modelStatus(view),
    ...jointStatus(value, view),
    originalRequestId: value.requestId,
    ...(snapshot ? { candidate: { id: snapshot.id, ...(publication?.candidateId === snapshot.id
      ? { files: publication.changes.map(change => change.path).filter(projectFile) } : {}) } } : {}),
    ...(verification && rows ? { verification: { candidateId: verification.candidate,
      ...(view.verification?.judge && { judge: view.verification.judge }),
      summary: `${rows.filter(row => row.status === 'pass').length} of ${rows.length} acceptance criteria passed.`, rows } } : {}),
    ...(receipt ? { receipt: { digest: receipt.digest, summary: receipt.summary, files: receipt.files.filter(projectFile) } } : {}),
    selfTests: snapshot ? testReceipts(value, snapshot, receipt ? 'delivered' : 'candidate') : [],
  };
}
