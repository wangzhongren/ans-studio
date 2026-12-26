import { createHash, randomUUID } from 'node:crypto';
import type { DirectDelivery, DirectExecutionProgress, DirectJob, DirectReviewAckCall, DirectReviewAckTurn, DirectReviewProgress,
  DirectReviewRecount, DirectVerification } from '../../model/direct-delivery.ts';
import { VERIFIER_REVIEW_REJECTION_MESSAGE, VERIFIER_REVIEW_WAIT_MESSAGE, type DirectCommandArtifact } from '../../model/runtime.ts';
import type { DurableExecutionContract, DurableExecutionContractReviewTeam } from '../../model/durable-workflow.ts';
import { parseExecutionContract } from '../durable-workflow/execution-contract.ts';
import { stableJson } from '../../provider/durable-workflow/public.ts';

export const receiptDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function deliveryVerificationDigest(verification: DirectVerification, acceptedMissing: DirectDelivery['acceptedMissing'] | null,
  artifacts?: readonly DirectCommandArtifact[]): string {
  if (verification.execution)
    return receiptDigest(['direct-execution/v1', verification, acceptedMissing ?? null, artifacts ?? []]);
  if (verification.session?.version === 3)
    return receiptDigest(['direct-verification/v3', verification, acceptedMissing ?? null, artifacts ?? []]);
  if (Object.hasOwn(verification, 'session'))
    return receiptDigest(['direct-verification/v2', verification, acceptedMissing ?? null, artifacts ?? []]);
  return receiptDigest([verification, acceptedMissing ?? null, ...(artifacts?.length ? [artifacts] : [])]);
}

export const reviewState = (job: DirectJob) => (job as DirectJob & { exploration?: DirectReviewProgress }).exploration;
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const within = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;

export function reviewSummary(entries: readonly Pick<DirectVerification['rows'][number], 'status'>[]): string {
  return (['pass', 'defect', 'missing'] as const)
    .map(status => status + ' ' + entries.filter(row => row.status === status).length).join(' · ');
}

/** Re-parse saved group assignments without granting any new paths or capabilities. */
export function groupedContract(contract: DurableExecutionContract, digest: string, flow?: DirectDelivery['flowVersion']): boolean {
  const result = parseExecutionContract(contract, { mode: flow === 'two-roles' ? 'direct-two-roles' : 'direct-delivery', pathAllowed: () => true,
    capabilities: { stage: 'A12a', status: [
      { capability: 'module-inspection', status: 'available' }, { capability: 'module-shell', status: 'available' },
    ] } });
  return result.ok && result.sha256 === digest;
}

export function reviewTeams(value: DirectDelivery, job: DirectJob): readonly DurableExecutionContractReviewTeam[] {
  const contract = value.contract;
  if (job.reviewRule !== 3 || !contract || job.contractDigest !== contract.digest) return [];
  if (value.reviewRule === 3) return contract.value.reviewTeams ?? [];
  return value.decisions.some(row => row.verifierBindingRetry)
    ? [{ id: 'review-all', duty: '独立核验全部验收项', criterionIds: contract.value.acceptance.map(row => row.id) }] : [];
}

export function bindingHistoryDigest(value: DirectDelivery, source: DirectJob, index: number) {
  const { verifierBindingRetry, ...decision } = value.decisions[index]!;
  const { historyDigest: _, ...link } = verifierBindingRetry!;
  return receiptDigest(['direct-binding/v3', value.projectRoot, value.identity, value.runtime, value.id, source,
    value.decisions.slice(0, index), decision, link]);
}

export function ackHistoryDigest(value: DirectDelivery, target: DirectJob, index: number) {
  const { verifierReviewRetry: _, ...choice } = value.decisions[index]!;
  return receiptDigest(['direct-ack/v1', value.projectRoot, value.identity, value.runtime, value.id,
    target.id, target.reviewSourceId, target.revisionId, target.contractDigest, target.baseId, target.failures?.[0],
    target.verifierReviewRetry!.ack, value.decisions.slice(0, index), choice]);
}

/** Only the old linked first attempt can opt into the receipt protocol on attempt two. */
function ackHistoryMatches(value: DirectDelivery, target: DirectJob, migrationIndex: number): boolean {
  const migration = value.decisions[migrationIndex]!.verifierBindingRetry!;
  const retry = target.verifierReviewRetry;
  const choices = value.decisions.filter(row => row.verifierReviewRetry?.jobId === target.id);
  if (!retry) return !choices.length && target.attempt <= 1;
  if (retry.feedback) return choices.length === 1 && target.receiptRule === 1
    && migration.authorizationDigest === retry.feedback.authorizationDigest && value.decisions[migrationIndex + 1] === choices[0];
  const decision = choices[0];
  const ack = retry.ack;
  const first = retry.previous;
  return !!ack && ack.ackRule === 1 && !retry.recount && target.ackRule === 1 && !newAckJob(target)
    && !!first && ack.authorizationDigest === migration.authorizationDigest && first.seal === ack.seal
    && first.seal === receiptDigest({ ...first, seal: undefined }) && lostLookup(first)
    && choices.length === 1 && !!decision && value.decisions[migrationIndex + 1] === decision
    && decision.id === retry.approvalId && decision.option === 'retry' && ['customer','delegated','mcp'].includes(decision.actor)
    && retry.approvalId === receiptDigest([value.id, target.id, 'recovery', 1, 1])
    && decision.verifierReviewRetry?.seal === first.seal && decision.verifierReviewRetry.recountDigest === undefined
    && decision.verifierReviewRetry.ackDigest === ackHistoryDigest(value, target, migrationIndex + 1)
    && (target.attempt === 1 || target.attempt === 2);
}

const newAckJob = (job: DirectJob) => /^[\da-f]{8}-[\da-f]{4}-7/i.test(job.id);

function bindingHistoryMatches(value: DirectDelivery): boolean {
  const choices = value.decisions.filter(row => row.verifierBindingRetry);
  const sources = value.jobs.filter(row => row.reviewReplacementId !== undefined);
  const targets = value.jobs.filter(row => row.reviewSourceId !== undefined);
  if (!choices.length) return !sources.length && !targets.length;
  const source = sources[0], target = targets[0], choice = choices[0]!;
  const link = choice.verifierBindingRetry!;
  if (value.reviewRule || choices.length !== 1 || targets.length !== 1 || sources.length !== 1 || !source || !target
    || source.id !== link.jobId || target.id !== link.replacementId || target.reviewSourceId !== source.id
    || source.reviewReplacementId !== target.id || source.status !== 'done' || source.lease || source.sent
    || source.kind !== 'verification' || target.kind !== 'verification' || source.attempt !== 2
    || value.jobs.indexOf(target) <= value.jobs.indexOf(source) || source.reviewRule || target.reviewRule !== 3
    || !ackHistoryMatches(value, target, value.decisions.indexOf(choice))
    || target.baseId !== source.baseId || target.revisionId !== source.revisionId
    || target.contractDigest !== source.contractDigest || choice.option !== 'retry' || !digest(link.authorizationDigest)
    || choice.id !== receiptDigest([value.id, source.id, 'recovery', 2, 2])
    || value.decisions.filter(row => row.id === choice.id).length !== 1
    || source.verifierReviewRetry?.previous.seal !== link.previousSeal || reviewState(source)?.seal !== link.seal
    || bindingHistoryDigest(value, source, value.decisions.indexOf(choice)) !== link.historyDigest) return false;
  return value.jobs.every((row, i) => row.kind !== 'verification' || i < value.jobs.indexOf(target) || row.reviewRule === 3);
}

export function receiptHistoryDigest(value: DirectDelivery, source: DirectJob, index: number) {
  const { verifierReceiptRetry, ...decision } = value.decisions[index]!;
  const { historyDigest: _, ...link } = verifierReceiptRetry!;
  return receiptDigest(['direct-receipt-review/v1', value.projectRoot, value.identity, value.runtime, value.id,
    source, value.decisions.slice(0, index), decision, link]);
}

function receiptHistoryMatches(value: DirectDelivery) {
  const sources = value.jobs.filter(row => row.receiptReplacementId !== undefined);
  const targets = value.jobs.filter(row => row.receiptSourceId !== undefined);
  const choices = value.decisions.filter(row => row.verifierReceiptRetry);
  if (!choices.length) return !sources.length && !targets.length;
  if (choices.length !== sources.length || targets.length !== sources.length) return false;
  return choices.every(decision => {
    const link = decision.verifierReceiptRetry!;
    const source = sources.find(row => row.id === link.jobId);
    const target = targets.find(row => row.id === link.replacementId);
    const state = source && reviewState(source);
    const previous = value.decisions.find(row => row.verifierBindingRetry?.replacementId === source?.id)?.verifierBindingRetry;
    return !!source && !!target && !!state && !source.receiptRule && target.receiptRule === 1
      && source.kind === 'verification' && target.kind === 'verification' && source.status === 'done'
      && !source.lease && !source.sent && source.receiptReplacementId === target.id && target.receiptSourceId === source.id
      && source.revisionId === target.revisionId && source.contractDigest === target.contractDigest && source.baseId === target.baseId
      && state.stop === 'timeout' && state.seal === link.seal && link.receiptRule === 1
      && digest(link.basisDigest) && digest(link.authorizationDigest)
      && (!previous || previous.authorizationDigest === link.authorizationDigest)
      && decision.option === 'retry' && ['customer','delegated','mcp'].includes(decision.actor)
      && decision.id === receiptDigest([value.id, source.id, 'recovery', source.attempt, source.failures?.length])
      && value.decisions.filter(row => row.id === decision.id).length === 1
      && value.jobs.indexOf(source) < value.jobs.indexOf(target)
      && receiptHistoryDigest(value, source, value.decisions.indexOf(decision)) === link.historyDigest;
  });
}

export function feedbackHistoryDigest(value: DirectDelivery, job: DirectJob, index: number) {
  const { verifierReviewRetry: _, ...choice } = value.decisions[index]!;
  return receiptDigest(['direct-feedback/v1', value.projectRoot, value.identity, value.runtime, value.id,
    job.id, job.reviewSourceId, job.receiptSourceId, job.revisionId, job.contractDigest, job.baseId, job.failures?.[0],
    job.verifierReviewRetry, value.decisions.slice(0, index), choice]);
}

function feedbackHistoryMatches(value: DirectDelivery, job: DirectJob) {
  const retry = job.verifierReviewRetry;
  const link = retry?.feedback;
  const native = /^feedback-[\da-f]{8}-[\da-f]{4}-4/i.test(job.id);
  if (job.feedbackRule !== undefined && (job.feedbackRule !== 1 || job.receiptRule !== 1)) return false;
  if (!link) return native === (job.feedbackRule === 1);
  const choice = value.decisions.find(row => row.id === retry.approvalId);
  const source = value.decisions.find(row => row.verifierReceiptRetry?.replacementId === job.id)?.verifierReceiptRetry;
  const marker = choice?.verifierReviewRetry;
  return !native && job.feedbackRule === 1 && link.feedbackRule === 1 && !retry.ack && !retry.recount
    && !!retry.previous && link.seal === retry.previous.seal && link.seal === receiptDigest({ ...retry.previous, seal: undefined })
    && digest(link.basisDigest) && digest(link.authorizationDigest)
    && (!source || source.basisDigest === link.basisDigest && source.authorizationDigest === link.authorizationDigest)
    && !!choice && choice.option === 'retry' && ['customer','delegated','mcp'].includes(choice.actor)
    && choice.id === receiptDigest([value.id, job.id, 'recovery', 1, 1])
    && value.decisions.filter(row => row.id === choice.id || row.verifierReviewRetry?.jobId === job.id).length === 1
    && marker?.jobId === job.id && marker.seal === link.seal && !marker.ackDigest && !marker.recountDigest
    && marker.feedbackDigest === feedbackHistoryDigest(value, job, value.decisions.indexOf(choice));
}

/** Bind even the empty journal so removing all progress is not a restart. */
export function executionSeal(value: DirectDelivery, job: DirectJob, next?: Omit<DirectExecutionProgress, 'seal'>): string {
  return receiptDigest(['direct-execution-progress/v1', value.id, value.identity, value.flowVersion,
    job.id, job.revisionId, job.contractDigest, job.baseId, job.role, job.executionRule,
    next && [next.version, next.fingerprints, next.batches, next.rows]]);
}

function validExecution(value: DirectDelivery, job: DirectJob, contract: DurableExecutionContract): boolean {
  const progress = job.executionProgress;
  if (job.role !== '执行' || job.executionRule !== 1 || !job.baseId || job.reviewDeadline !== undefined || reviewState(job) !== undefined
    || job.ackRule !== undefined || job.receiptRule !== undefined || job.feedbackRule !== undefined || job.verifierReviewRetry
    || job.receiptSourceId || job.receiptReplacementId || job.reviewSourceId || job.reviewReplacementId
    || job.executionSeal !== executionSeal(value, job, progress)) return false;
  if (progress === undefined) return true;
  if (!progress || progress.version !== 1 || progress.seal !== job.executionSeal || !Array.isArray(progress.batches)
    || !progress.batches.length || !Array.isArray(progress.rows) || !progress.fingerprints) return false;
  const criteria = new Set(contract.acceptance.map(rule => rule.id));
  const turns = new Set<string>();
  const ranges = new Map<string, DirectExecutionProgress['batches'][number]['ranges'][number]>();
  const recorded = new Map<string, DirectExecutionProgress['batches'][number]['notes'][number]>();
  for (const batch of progress.batches) {
    if (!batch?.turnId?.trim() || turns.has(batch.turnId) || !digest(batch.promptDigest) || !digest(batch.responseDigest)
      || !Array.isArray(batch.items) || !batch.items.length || new Set(batch.items).size !== batch.items.length
      || batch.items.some(id => !criteria.has(id)) || !Array.isArray(batch.ranges) || !Array.isArray(batch.notes)) return false;
    turns.add(batch.turnId);
    for (const range of batch.ranges) {
      if (!range?.id || ranges.has(range.id) || !batch.items.includes(range.criterionId) || !range.path?.trim()
        || !Number.isSafeInteger(range.line) || range.line < 1 || !Number.isSafeInteger(range.end) || range.end < range.line
        || !digest(range.sha256) || !['implementation','assertion','call','evidence','result'].includes(range.use)
        || (range.use === 'result' ? !range.proofId || !['stdout','stderr'].includes(range.channel ?? '') : range.channel !== undefined))
        return false;
      ranges.set(range.id, range);
    }
    for (const note of batch.notes) {
      if (!note || !batch.items.includes(note.id) || !note.detail?.trim() || !Array.isArray(note.refs)
        || new Set(note.refs).size !== note.refs.length || note.refs.some(id => ranges.get(id)?.criterionId !== note.id)) return false;
      recorded.set(note.id, note);
    }
  }
  const seen = new Set<string>();
  if (Object.entries(progress.fingerprints).some(([id, hash]) => !criteria.has(id) || !digest(hash))) return false;
  for (const row of progress.rows) {
    const note = recorded.get(row?.id);
    if (!note || note.detail !== row.detail || seen.has(row.id) || !digest(progress.fingerprints[row.id])
      || !row.detail?.trim() || !['pass','missing','defect'].includes(row.status)
      || row.status !== 'missing' && !note.refs.length) return false;
    if (row.status === 'pass') {
      const proofs = new Set(note.refs.map(id => ranges.get(id)?.proofId).filter(Boolean));
      if (!Array.isArray(row.evidence) || !row.evidence.length || new Set(row.evidence).size !== row.evidence.length
        || row.evidence.some(id => !digest(id) || !proofs.has(id))) return false;
    }
    seen.add(row.id);
  }
  return true;
}

export function executionReport(value: DirectDelivery, job: DirectJob): DirectVerification {
  const progress = job.executionProgress;
  const contract = value.contract;
  if (!progress || !contract || !value.jobs.includes(job) || !consistentVersions(value)
    || job.revisionId !== value.revisionId || job.contractDigest !== contract.digest || job.baseId !== value.integrated?.snapshot.id
    || !job.baseId || progress.rows.length !== contract.value.acceptance.length)
    throw new Error('Incomplete or stale execution review');
  const byId = new Map(progress.rows.map(row => [row.id, row]));
  const rows = contract.value.acceptance.map(rule => byId.get(rule.id)!);
  return { candidate: job.baseId, summary: reviewSummary(rows), rows: structuredClone(rows),
    execution: { version: 1, judge: 'convener', jobId: job.id, contractDigest: contract.digest,
      revisionId: job.revisionId ?? null, seal: progress.seal } };
}

/** Keep old attempts immutable, including the first journal of an upgraded receipt job. */
export function consistentVersions(value: DirectDelivery): boolean {
  const current = value.verificationVersion === 3;
  const grouped = value.reviewRule === 3;
  const two = value.flowVersion === 'two-roles';
  if (two !== /^direct-[\da-f]{8}-[\da-f]{4}-7/i.test(value.id)
    || (two ? !grouped || !/^direct-[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value.id)
      : Object.hasOwn(value, 'flowVersion'))) return false;
  if (value.decisions.some(row => row.verifierReviewRetry?.feedbackDigest !== undefined &&
    !value.jobs.some(job => job.id === row.verifierReviewRetry?.jobId && job.verifierReviewRetry?.feedback))) return false;
  if (value.decisions.some(row => row.verifierReviewRetry?.ackDigest !== undefined &&
    !value.jobs.some(job => job.reviewSourceId && job.id === row.verifierReviewRetry?.jobId && job.verifierReviewRetry?.ack))) return false;
  if (value.reviewRule !== undefined && !grouped || grouped && !current || !bindingHistoryMatches(value)
    || !receiptHistoryMatches(value)) return false;
  const contracts = [value.draft, value.change?.proposal, ...(value.changeHistory ?? []).map(row => row.proposal),
    ...[value.contract, ...(value.superseded ?? []).map(row => row.contract)].map(row => row && ({ contract: row.value, digest: row.digest }))];
  if (contracts.some(row => row && (grouped ? !groupedContract(row.contract, row.digest, value.flowVersion)
    : ['reviewTeams','reviewRisk','reviewMode'].some(key => Object.hasOwn(row.contract, key)))))
    return false;
  if (!current && (Object.hasOwn(value, 'verificationVersion') || /^direct-[\da-f]{8}-[\da-f]{4}-8/i.test(value.id)
    || value.decisions.some(entry => entry.verifierReviewRetry))) return false;
  if (current && (value.selfTestProfile !== 'worker-test/v1'
    || value.decisions.some(entry => entry.verifierIdRetry || entry.verifierReadRetry))) return false;
  const approved = [value.contract, ...(value.superseded ?? []).map(row => row.contract)];
  const contractFor = (hash?: string) => approved.find(row => row && row.digest === hash)?.value;
  for (const [report, hash] of [[value.verification, value.contract?.digest],
    [value.verificationEvidence, value.verificationEvidence?.contractDigest],
    ...(value.superseded ?? []).map(row => [row.verification, row.contract.digest] as const)] as const) {
    if (!report) continue;
    if (two && contractFor(hash)?.reviewMode === 'execution') {
      const binding = report.execution;
      const source = binding && value.jobs.find(job => job.id === binding.jobId);
      if (report.session !== undefined || !binding || binding.version !== 1 || binding.judge !== 'convener'
        || binding.contractDigest !== hash || source?.executionRule !== 1 || source.contractDigest !== hash
        || (source.revisionId ?? null) !== binding.revisionId || binding.seal !== source.executionProgress?.seal) return false;
    } else if (report.execution !== undefined || (report.session || current && (two || report === value.verification
      || report === value.verificationEvidence)) && report.session?.version !== (current ? 3 : 2)) return false;
  }
  return value.jobs.every(job => {
    const state = reviewState(job);
    const bound = job.reviewRule === 3;
    const audit = two && job.kind === 'verification';
    const plan = audit && contractFor(job.contractDigest);
    if (audit && (!plan || (job.revisionId === value.revisionId && job.contractDigest !== value.contract?.digest))) return false;
    if (plan && plan.reviewMode === 'execution') {
      if (!job.id.startsWith('execution-') || !validExecution(value, job, plan)) return false;
    } else if (job.id.startsWith('execution-') || job.executionRule !== undefined || job.executionProgress !== undefined
      || job.executionSeal !== undefined || audit && (job.role !== '验收' || job.feedbackRule !== 1)) return false;
    if (!feedbackHistoryMatches(value, job) || state && state.feedbackRule !== feedbackRule(job, state.attempt)) return false;
    if (/^receipt-[\da-f]{8}-[\da-f]{4}-4/i.test(job.id) && job.receiptRule !== 1
      || job.receiptRule !== undefined && (job.receiptRule !== 1 || job.ackRule !== 1 || job.kind !== 'verification'
        || /^[\da-f]{8}-[\da-f]{4}-[78]/i.test(job.id) || job.reviewDeadline !== undefined && job.reviewDeadline !== 0)
      || state && state.receiptRule !== job.receiptRule) return false;
    if (job.verifierReviewRetry?.ack && !job.reviewSourceId
      || newAckJob(job) && job.ackRule !== 1
      || job.ackRule !== undefined && (job.ackRule !== 1 || !bound || job.kind !== 'verification'
        || !newAckJob(job) && !job.verifierReviewRetry?.ack && /^[\da-f]{8}-[\da-f]{4}-8/i.test(job.id))
      || state && state.ackRule !== attemptRule(job, state.attempt)) return false;
    if (bound && (!current || !grouped && (job.kind !== 'verification' || !value.decisions.some(row => row.verifierBindingRetry)))
      || !bound && (job.reviewRule !== undefined || /^([\da-f]{8}-[\da-f]{4}-8)/i.test(job.id)
        || grouped && (job.kind === 'verification' || job.kind === 'planning') || job.planningRound)
      || state && (bound !== (state.rule === 3) || bound !== Array.isArray(state.teams)
        || !bound && (state.binding?.rule !== undefined || state.teams !== undefined))) return false;
    if (!current) return (job.verificationVersion === undefined || job.verificationVersion === 2)
      && state?.version !== 3 && !job.verifierReviewRetry && job.reviewDeadline === undefined;
    return job.verificationVersion === 3 && (!state || state.version === 3) && !job.verifierMigration
      && !job.verifierReadRetry && !job.verifierIdRetry && !job.verificationDraft;
  });
}

const attemptRule = (job: DirectJob, attempt: number) => attempt === 1 && job.verifierReviewRetry?.ack ? undefined : job.ackRule;
const feedbackRule = (job: DirectJob, attempt: number) =>
  attempt === 1 && job.verifierReviewRetry?.feedback ? undefined : job.feedbackRule;

type AckJournal = DirectReviewProgress & {
  turns: DirectReviewAckTurn[]; calls: DirectReviewAckCall[]; opening?: true; conflict?: unknown;
};

/** Persisted time is tied to a specific accepted submission or delivered page. The host
 * replays the original page to check that its coverage was genuinely new. */
function validClock(state: DirectReviewProgress, calls: DirectReviewAckCall[]) {
  if (!state.receiptRule) return state.startedAt === undefined && state.progressAt === undefined
    && calls.every(call => call.progressAt === undefined);
  let latest = state.startedAt!;
  if (!within(latest, Number.MAX_SAFE_INTEGER) || state.deadline !== 0) return false;
  for (const call of calls) {
    const submitted = call.category === 'submit' && call.ok === true;
    if (call.progressAt === undefined) {
      if (submitted) return false;
      continue;
    }
    if (!Number.isSafeInteger(call.progressAt) || call.progressAt < latest || call.progressAt - latest >= 600_000
      || !submitted && !(call.page && call.delivered && call.ok && !call.voided)) return false;
    latest = call.progressAt;
  }
  return state.progressAt === latest;
}

export function timelyFailure(state: DirectReviewProgress, at: string) {
  const time = Date.parse(at);
  return state.receiptRule === 1
    ? !!state.teams?.length && state.teams.every(team => time >= team.progressAt!
      && (!!team.summary || time - team.progressAt! < 600_000))
    : time >= state.deadline - 600_000 && time < state.deadline;
}

export function clockUpdateAllowed(prior: DirectReviewProgress | undefined, next: DirectReviewProgress, now: number) {
  if (!next.receiptRule) return true;
  if (!Number.isSafeInteger(next.progressAt) || next.progressAt! > now
    || (next.stop === 'timeout' ? now - next.progressAt! < 600_000 : !next.stop && now - next.progressAt! >= 600_000)) return false;
  if (!prior || prior.attempt !== next.attempt) return true;
  if (prior.startedAt !== next.startedAt || prior.progressAt! > next.progressAt!) return false;
  const calls = (next as AckJournal).calls;
  return (prior as AckJournal).calls.every((call, i) => {
    const updated = calls?.[i];
    return updated && call.turnId === updated.turnId && call.callId === updated.callId && call.digest === updated.digest
      && (call.progressAt === updated.progressAt || call.page && !call.delivered && !call.voided && updated.delivered);
  });
}
const lookup = (call: DirectReviewAckCall, id: string) => call.category === 'lookup' && call.ok === true
  && !!call.requestId?.trim() && digest(call.result) && !call.message && !call.code
  && !!call.page?.request && ['list','search','read','receipt'].includes(call.page.request.op)
  && call.page.request.items?.length === 1 && call.page.request.items[0] === id;

/** Eligibility only. The host separately replays all three journals against frozen files. */
export function lostLookup(state: DirectReviewProgress) {
  const team = state.teams?.[0] as AckJournal | undefined;
  const first = state.pending?.[0];
  if (state.rule !== 3 || state.ackRule !== undefined || state.attempt !== 1 || !first || state.stop !== 'delivery'
    || state.safeToRetry || state.submissions.length || state.rows.length || state.summary || state.teams?.length !== 1
    || !team || team.ackRule !== undefined || team.stop !== 'delivery' || team.opening || team.conflict || team.safeToRetry
    || team.pending[0] !== first || team.packages.length !== 1 || !team.packages[0]?.delivered
    || team.packages[0].id !== first || !Array.isArray(team.turns) || !team.turns.length || !Array.isArray(team.calls)
    || !team.calls.length || team.calls.at(-1)?.delivered || team.turns.at(-1)?.closed
    || team.calls.at(-1)?.turnId !== team.turns.at(-1)?.turnId || !lookup(team.calls.at(-1)!, first)
    || team.turns.some((turn, i) => turn.id !== first || !turn.confirmed || i + 1 < team.turns.length && !turn.closed))
    return false;
  return team.calls.every((call, i) => call.id === first && !!call.callId && digest(call.digest)
    && team.turns.some(turn => turn.turnId === call.turnId) && call.code !== 'unconfirmed-delivery'
    && (call.ok ? lookup(call, first) && (!!call.delivered === (i + 1 < team.calls.length))
      : !call.delivered && !call.page && (!!call.code || call.ok === false && !!call.message)));
}

/** Count only the current attempt's journal on top of the sealed prior counters.
 * The host reopens the original pages and checks semantic progress and input bytes. */
function validFeedback(call: DirectReviewAckCall, enabled: boolean) {
  const local = !!call.code && call.code !== 'waiting-delivery';
  const submit = !call.code && call.category === 'submit' && call.ok === false;
  if (!enabled || !local && !submit) return call.feedback === undefined && call.feedbackDigest === undefined;
  const message = local ? call.feedback : call.message;
  if (typeof message !== 'string' || Buffer.byteLength(message) !== call.bytes
    || createHash('sha256').update(message).digest('hex') !== call.feedbackDigest) return false;
  if (local ? call.message !== undefined || !digest(call.argumentDigest)
    || !['invalid-arguments', 'invalid-call', 'unavailable-tool'].includes(call.code!)
    || call.digest !== receiptDigest([call.category, call.code, call.argumentDigest, call.feedbackDigest])
    : call.feedback !== undefined || call.result !== call.feedbackDigest) return false;
  try {
    const feedback = JSON.parse(message);
    return !!feedback && (local ? feedback.kind === 'arguments' : feedback.id === undefined || feedback.id === call.id)
      && ['kind', 'field', 'reason', 'action'].every(key => typeof feedback[key] === 'string' && feedback[key].trim());
  } catch { return false; }
}

function validAckJournal(state: DirectReviewProgress, criteria: Set<string>, previous?: DirectReviewProgress) {
  const { turns, calls } = state as AckJournal;
  if (!Array.isArray(turns) || !Array.isArray(calls) || !validClock(state, calls)
    || new Set(turns.map(turn => turn.turnId)).size !== turns.length)
    return false;
  const packs = state.packages.filter(row => row.attempt === state.attempt);
  const counts = new Map([...criteria].map(id => [id, { bytes: 0, calls: 0, lookups: 0, stalled: 0, ...previous?.budgets[id] }]));
  let packIndex = 0, callIndex = 0;
  const sessions = new Set<string>();
  const requests = new Set<string>();
  for (const [i, turn] of turns.entries()) {
    const prior = turns[i - 1];
    const usage = counts.get(turn.id);
    if (!usage || !turn.sessionId?.trim() || !turn.turnId?.trim() || !digest(turn.digest)
      || prior && !prior.closed && !prior.isolated || prior?.isolated && (prior.id !== turn.id || prior.sessionId === turn.sessionId)
      || prior?.followup && (prior.followup !== turn.id || prior.sessionId !== turn.sessionId)) return false;
    if (turn.sessionId !== prior?.sessionId) {
      if (sessions.has(turn.sessionId)) return false;
      sessions.add(turn.sessionId);
    }
    if (!prior?.followup) {
      const pack = packs[packIndex++];
      if (!pack || pack.id !== turn.id || pack.sessionId !== turn.sessionId || pack.turnId !== turn.turnId
        || pack.digest !== turn.digest || pack.delivered !== turn.confirmed || pack.requestId || pack.callId
        || prior?.id === turn.id && !prior.isolated) return false;
      usage.bytes += pack.bytes;
    }
    const ids = new Set<string>();
    let pending: DirectReviewAckCall | undefined;
    let submitted: DirectReviewAckCall | undefined;
    while (calls[callIndex]?.turnId === turn.turnId) {
      const call = calls[callIndex++]!;
      if (submitted || !turn.confirmed || call.id !== turn.id || !call.callId?.trim() || ids.has(call.callId)
        || !validFeedback(call, !!state.feedbackRule)
        || !digest(call.digest) || !within(call.bytes, 48 * 1024)) return false;
      ids.add(call.callId);
      usage.calls++;
      usage.bytes += call.bytes;
      if (call.category === 'lookup') usage.lookups++;
      // A waiting rejection precedes the page receipt even when the lookup started first.
      if (pending && pending.delivered && pending.deliveredAfter === callIndex - 1) {
        usage.stalled = pending.progressAt === undefined ? usage.stalled + 1 : 0;
        pending = undefined;
      }
      if (call.code) {
        const wait = call.code === 'waiting-delivery';
        usage.stalled++;
        if (wait !== !!pending || call.ok !== undefined || call.result || call.requestId || call.page || call.delivered
          || call.voided || call.deliveredAfter !== undefined
          || (wait || !state.feedbackRule) && call.bytes !== Buffer.byteLength(wait ? VERIFIER_REVIEW_WAIT_MESSAGE : VERIFIER_REVIEW_REJECTION_MESSAGE)
          || (wait ? !digest(call.argumentDigest) || !call.waitingFor || call.waitingFor.callId !== pending!.callId
            || call.waitingFor.requestId !== pending!.requestId : call.waitingFor || !state.feedbackRule && call.argumentDigest)) return false;
        continue;
      }
      if (pending || call.waitingFor || call.argumentDigest || !call.requestId?.trim()) return false;
      const request = JSON.stringify([turn.sessionId, call.requestId]);
      if (requests.has(request)) return false;
      requests.add(request);
      if (call.page) {
        if (!lookup(call, turn.id) || !call.bytes || call.voided && call.delivered
          || call.deliveredAfter !== undefined && (!call.delivered || !within(call.deliveredAfter, calls.length)
            || call.deliveredAfter < callIndex)) return false;
        if (!call.delivered || (call.deliveredAfter ?? callIndex) > callIndex) pending = call;
        else usage.stalled = call.progressAt === undefined ? usage.stalled + 1 : 0;
      } else {
        if (call.voided || call.deliveredAfter !== undefined || call.delivered && !call.ok
          || call.bytes !== Buffer.byteLength(call.message ?? '') || call.ok && call.category !== 'submit') return false;
        if (call.ok) { submitted = call; usage.stalled = 0; }
        else if (call.ok === false) usage.stalled++;
      }
    }
    if (pending?.delivered && pending.deliveredAfter !== callIndex) return false;
    if (pending?.delivered || pending?.voided) usage.stalled = pending.progressAt === undefined ? usage.stalled + 1 : 0;
    if (pending?.voided !== turn.isolated || turn.isolated && (turn.followup || submitted || !turn.confirmed)
      || pending && !pending.delivered && !pending.voided && (turn.closed || state.summary || state.safeToRetry)
      || submitted && (!state.submissions.some(row => row.id === turn.id) || turn.closed && !submitted.delivered
        || !turn.closed && (state.summary || state.safeToRetry))
      || turn.closed && !turn.isolated && !turn.followup && !submitted) return false;
    if (turn.empty) {
      if (ids.size || !turn.confirmed) return false;
      usage.calls++;
      usage.stalled++;
    }
    if (turn.followup) {
      if (!turn.closed || turn.followup !== turn.id || !turn.followupBytes || !within(turn.followupBytes, 48 * 1024)) return false;
      usage.bytes += turn.followupBytes;
    } else if (turn.followupBytes !== undefined) return false;
  }
  return packIndex === packs.length && callIndex === calls.length && [...counts].every(([id, totals]) => {
    const budget = state.budgets[id];
    return budget && totals.bytes === budget.bytes && totals.calls === budget.calls && totals.lookups === budget.lookups
      && (!state.receiptRule || totals.stalled === budget.stalled);
  });
}

function validProgress(value: DirectDelivery, job: DirectJob, state: DirectReviewProgress, attempt: number,
  team?: DurableExecutionContractReviewTeam): boolean {
  const binding = state.binding;
  const rules = value.contract?.value.acceptance.filter(row => !team || team.criterionIds.includes(row.id));
  if (!team && job.reviewRule === 3) return validAggregate(value, job, state, attempt);
  if (state.feedbackRule !== feedbackRule(job, attempt) || state.feedbackRule !== binding?.feedbackRule
    || state.feedbackRule && state.stop === 'budget'
    || state.receiptRule !== job.receiptRule || state.receiptRule !== binding?.receiptRule
    || state.ackRule !== attemptRule(job, attempt) || state.ackRule !== (binding?.rule === 3 ? binding.ackRule : undefined)
    || state.ackRule && !team) return false;
  if (state.teams !== undefined || (team ? state.rule !== 3 || binding?.rule !== 3 || binding.teamId !== team.id
    || binding.contractDigest !== job.contractDigest : state.rule !== undefined && state.rule !== 2 || binding?.rule !== undefined)) return false;
  if (!rules?.length || state.version !== 3
    || state.attempt !== attempt || binding?.version !== 3
    || binding.attempt !== attempt || binding.projectId !== value.identity || binding.taskId !== value.id
    || binding.jobId !== job.id || binding.candidateId !== job.baseId || binding.revisionId !== (value.revisionId ?? null)
    || !Number.isSafeInteger(state.deadline) || !digest(state.fingerprint)
    || state.seal !== receiptDigest({ ...state, seal: undefined }) || !Array.isArray(state.pending)
    || !Array.isArray(state.submissions) || !Array.isArray(state.rows) || !Array.isArray(state.packages)
    || !state.budgets || typeof state.budgets !== 'object' || Array.isArray(state.budgets)
    || (state.reused !== undefined && !Array.isArray(state.reused))) return false;
  const criteria = new Set(rules.map(rule => rule.id));
  const accepted = new Map(state.submissions.map(row => [row.id, row]));
  const reused = new Set(state.reused);
  if (accepted.size !== state.submissions.length || accepted.size !== state.rows.length
    || state.pending.length + accepted.size !== criteria.size
    || receiptDigest(state.pending) !== receiptDigest([...criteria].filter(id => !accepted.has(id)))
    || receiptDigest(state.rows.map(row => row.id)) !== receiptDigest([...criteria].filter(id => accepted.has(id)))
    || reused.size !== (state.reused?.length ?? 0) || [...reused].some(id => accepted.get(id)?.status !== 'pass')
    || state.summary !== undefined && (state.pending.length || state.summary !== reviewSummary(state.rows))
    || state.stop !== undefined && !['runtime','timeout','budget','input','tools','delivery','canceled','revoked','stale','blocked'].includes(state.stop)
    || !!state.blocked !== (state.stop === 'blocked') || state.blocked && (state.blocked.id !== state.pending[0] || !state.blocked.detail?.trim())
    || state.safeToRetry && state.stop !== 'runtime') return false;
  for (const [id, budget] of Object.entries(state.budgets)) {
    if (!criteria.has(id) || !budget || !within(budget.bytes, state.ackRule ? Number.MAX_SAFE_INTEGER : 96 * 1024)
      || !within(budget.calls, state.rule ? Number.MAX_SAFE_INTEGER : 12)
      || !within(budget.lookups, state.rule ? budget.calls : Math.min(4, budget.calls))
      || !within(budget.stalled, state.feedbackRule ? budget.calls : Math.min(4, budget.calls))) return false;
  }
  const sent = new Map<string, number>();
  const seen = new Set<string>();
  if (state.ackRule && !validAckJournal(state, criteria,
    attempt === 2 ? job.verifierReviewRetry?.previous.teams?.find(entry => entry.binding.teamId === team?.id) : undefined)) return false;
  if (!state.ackRule && team && ((state as AckJournal).turns?.some(turn => turn.sessionId !== undefined
    || turn.isolated !== undefined || turn.followupBytes !== undefined)
    || (state as AckJournal).calls?.some(call => call.waitingFor !== undefined || call.voided !== undefined
      || call.bytes !== undefined || call.deliveredAfter !== undefined || call.argumentDigest !== undefined
      || call.feedback !== undefined || call.feedbackDigest !== undefined))) return false;
  for (const pack of state.packages) {
    if (!state.ackRule && pack.sessionId !== undefined) return false;
    const key = JSON.stringify([pack.attempt, pack.id, pack.sessionId]);
    const bytes = (sent.get(pack.id) ?? 0) + pack.bytes;
    if (seen.has(key) || (!accepted.has(pack.id) && pack.id !== state.pending[0]) || !digest(pack.digest)
      || !within(pack.attempt, attempt) || pack.attempt < 1 || !within(pack.bytes, 48 * 1024) || !pack.bytes
      || bytes > (state.budgets[pack.id]?.bytes ?? 0) || typeof pack.delivered !== 'boolean'
      || pack.delivered && !pack.turnId?.trim() || !!pack.requestId !== !!pack.callId) return false;
    sent.set(pack.id, bytes);
    seen.add(key);
  }
  return state.rows.every(row => {
    const entry = accepted.get(row.id);
    return entry?.status === row.status && ['pass', 'defect', 'missing'].includes(row.status) && !!entry.detail?.trim()
      && digest(entry.basisDigest) && Array.isArray(entry.refs) && (row.status === 'missing' || !!entry.refs.length)
      && (reused.has(row.id) || !!state.budgets[row.id]?.calls
        && state.packages.some(pack => pack.id === row.id && pack.delivered));
  });
}

/** The aggregate is a projection, never a second source of judgments or grants. */
export function aggregateReview(value: DirectDelivery, job: DirectJob, journals: DirectReviewProgress[],
  attempt = job.attempt, deadline = job.reviewDeadline!): DirectReviewProgress {
  const teams = reviewTeams(value, job);
  const ordered = teams.flatMap(team => journals.filter(row => row.binding.teamId === team.id));
  const ids = value.contract!.value.acceptance.map(row => row.id);
  const sort = <T extends { id: string }>(rows: T[]) => rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const submissions = sort(ordered.flatMap(row => row.submissions));
  const rows = sort(ordered.flatMap(row => row.rows));
  const pending = ids.filter(id => !submissions.some(row => row.id === id));
  const stopped = ordered.find(row => row.stop && !row.safeToRetry) ?? ordered.find(row => row.stop);
  const complete = ordered.length === teams.length;
  const safe = stopped && complete && !job.reviewSourceId && ordered.every(row => row.summary && !row.stop || safeReviewStop(row));
  const binding = { ...ordered[0]!.binding, attempt };
  // A completed first group retains its old signed binding. Only the aggregate changes attempt.
  if (binding.rule === 3 && feedbackRule(job, attempt)) binding.feedbackRule = 1;
  const state: DirectReviewProgress = {
    version: 3, rule: 3, ...(attemptRule(job, attempt) && { ackRule: 1 }),
    ...(job.receiptRule && { receiptRule: job.receiptRule }), ...(feedbackRule(job, attempt) && { feedbackRule: 1 }),
    attempt, deadline, seal: '', teams: ordered,
    binding,
    fingerprint: receiptDigest(ordered.map(row => [row.binding.teamId, row.fingerprint])),
    submissions, rows, pending, packages: ordered.flatMap(row => row.packages),
    budgets: Object.fromEntries(ordered.flatMap(row => Object.entries(row.budgets))),
    reused: ids.filter(id => ordered.some(row => row.reused?.includes(id))),
    ...(stopped ? { stop: stopped.stop, ...(stopped.blocked && { blocked: stopped.blocked }), ...(safe && { safeToRetry: true }) }
      : complete && !pending.length && ordered.every(row => row.summary) ? { summary: reviewSummary(rows) } : {}),
  };
  state.seal = receiptDigest({ ...state, seal: undefined });
  return state;
}

function validAggregate(value: DirectDelivery, job: DirectJob, state: DirectReviewProgress, attempt: number): boolean {
  const journals = state.teams;
  const teams = reviewTeams(value, job);
  if (!Array.isArray(journals) || !journals.length || state.rule !== 3 || journals.length > teams.length
    || new Set(journals.map(row => row.binding?.teamId)).size !== journals.length) return false;
  for (const journal of journals) {
    const team = teams.find(row => row.id === journal.binding?.teamId);
    if (!team || !validProgress(value, job, journal, journal.attempt, team)) return false;
    const old = job.verifierReviewRetry?.previous.teams?.find(row => row.binding.teamId === team.id);
    if (attempt === 2 && (!old || old.fingerprint !== journal.fingerprint
      || (!old.pending.length || journal.attempt === 1) && old.seal !== journal.seal)) return false;
    if (attempt === 2 && journal.attempt === 2 && journal.feedbackRule && old
      && (journal.startedAt! < old.progressAt! || journal.startedAt! < Date.parse(job.failures?.[0]?.at ?? ''))) return false;
    if (journal.attempt !== attempt ? attempt !== 2 || journal.attempt !== 1 : journal.deadline !== state.deadline) return false;
  }
  return receiptDigest(state) === receiptDigest(aggregateReview(value, job, journals, attempt, state.deadline));
}

export function teamReceipts(state: DirectReviewProgress) {
  return state.teams?.map(team => ({ id: team.binding.teamId!, seal: team.seal,
    criterionIds: team.rows.map(row => row.id), reused: [...(team.reused ?? [])] }));
}

export function legacyBudgetStop(state: DirectReviewProgress): boolean {
  const id = state.pending[0];
  const budget = id && state.budgets[id];
  return state.attempt === 1 && state.rule === undefined && state.stop === 'budget' && state.safeToRetry === undefined
    && !!budget && (budget.calls === 12 || budget.stalled === 4) && budget.bytes < 96 * 1024
    && state.packages.every(pack => pack.delivered) && state.packages.some(pack => pack.id === id);
}

export function matchingRecount(state: DirectReviewProgress, result: DirectReviewRecount): boolean {
  return legacyBudgetStop(state) && result.rule === 2 && result.seal === state.seal && result.id === state.pending[0]
    && result.fingerprint === state.fingerprint && !!result.budgets && !Array.isArray(result.budgets)
    && Object.keys(result.budgets).length === Object.keys(state.budgets).length
    && Object.entries(state.budgets).every(([id, old]) => {
      const next = result.budgets[id];
      // Old lookups were saturated at four. Only lookups and the streak are reinterpreted.
      return !!next && next.calls === old.calls && next.bytes === old.bytes && within(next.lookups, next.calls)
        && Math.min(4, next.lookups) === old.lookups && within(next.stalled, id === result.id ? Math.min(3, next.calls) : 0);
    });
}

export function recountDigest(value: DirectDelivery, job: DirectJob, index: number): string {
  const { verifierReviewRetry: _, ...choice } = value.decisions[index]!;
  return receiptDigest(['review-progress/v2', value.identity, value.id, value.revisionId, job.id, job.contractDigest,
    job.baseId, job.failures?.[0], job.verifierReviewRetry?.recount, value.decisions.slice(0, index), choice]);
}

/** A refusal is final for that call. A missing reply or a submission awaiting acknowledgement is not. */
export function feedbackStop(value: DirectDelivery, job: DirectJob, state: DirectReviewProgress) {
  const failure = job.failures?.[0];
  if (state.attempt !== 1 || state.feedbackRule || state.receiptRule !== 1 || state.stop !== 'budget'
    || !state.pending.length || !failure || !timelyFailure(state, failure.at)
    || state.teams?.length !== reviewTeams(value, job).length) return false;
  return state.teams.every(group => {
    const { turns, calls, opening, conflict } = group as AckJournal;
    const id = group.pending[0];
    if (opening || conflict || group.blocked || group.safeToRetry || group.attempt !== 1
      || (id ? group.stop !== 'budget' || group.budgets[id]?.stalled !== 4 : group.stop || !group.summary)
      || !group.packages.every(pack => pack.delivered) || !Array.isArray(turns) || !Array.isArray(calls)) return false;
    const submitted = new Set<string>();
    for (const call of calls) {
      const turn = turns.find(row => row.turnId === call.turnId);
      if (!turn || !turn.confirmed || call.id !== turn.id) return false;
      if (call.code) {
        if (!['invalid-arguments','invalid-call','unavailable-tool','waiting-delivery'].includes(call.code)) return false;
      } else if (call.ok === false) {
        if (!call.message || call.result !== createHash('sha256').update(call.message).digest('hex')) return false;
      } else if (!call.ok || !call.delivered && !(call.voided && turn.isolated && call.category === 'lookup')) return false;
      else if (call.category === 'submit') {
        if (!turn.closed || !call.delivered || submitted.has(call.id)) return false;
        submitted.add(call.id);
      }
    }
    return turns.every((turn, i) => turn.confirmed && (turn.closed || turn.isolated || i === turns.length - 1 && turn.id === id))
      && group.submissions.every(row => group.reused?.includes(row.id) || submitted.has(row.id));
  });
}

export function reviewProgressValid(value: DirectDelivery, job: DirectJob): boolean {
  const state = reviewState(job);
  if (!state || value.verificationVersion !== 3 || !consistentVersions(value) || job.kind !== 'verification'
    || job.verificationVersion !== 3 || job.response !== undefined || job.revisionId !== value.revisionId
    || job.contractDigest !== value.contract?.digest || job.baseId !== value.integrated?.snapshot.id
    || !validProgress(value, job, state, state.attempt)) return false;
  const decisions = value.decisions.filter(row => row.verifierReviewRetry?.jobId === job.id);
  const retry = job.verifierReviewRetry;
  if (!retry) return !decisions.length && job.attempt === 1 && state.attempt === 1 && job.reviewDeadline === state.deadline;
  const decision = decisions[0];
  const previous = retry.previous;
  const failed = job.failures?.[0];
  if (decisions.length !== 1 || !decision || decision.option !== 'retry'
    || decision.id !== retry.approvalId || !previous || decision.verifierReviewRetry?.seal !== previous.seal
    || retry.approvalId !== receiptDigest([value.id, job.id, 'recovery', 1, 1])
    || failed?.attempt !== 1 || !timelyFailure(previous, failed.at)
    || !(Date.parse(decision.at) >= Date.parse(failed.at))
    || !validProgress(value, job, previous, 1)
    || value.decisions.filter(row => row.id === retry.approvalId).length !== 1
    || previous.fingerprint !== state.fingerprint || state.deadline < previous.deadline
    || receiptDigest(previous.packages) !== receiptDigest(state.packages.filter(pack => pack.attempt === 1))) return false;
  if (retry.feedback) {
    if (!feedbackStop(value, job, previous) || !feedbackHistoryMatches(value, job)) return false;
  } else if (retry.ack) {
    if (!job.reviewSourceId || !lostLookup(previous)) return false;
  } else if (retry.recount !== undefined) {
    if (!retry.recount || !matchingRecount(previous, retry.recount)
      || !['customer', 'delegated', 'mcp'].includes(decision.actor)
      || decision.verifierReviewRetry.recountDigest !== recountDigest(value, job, value.decisions.indexOf(decision))) return false;
  } else if (!safeReviewStop(previous) || decision.verifierReviewRetry.recountDigest !== undefined) return false;
  // Recheck the exact sealed attempt during the queue/claim window before
  // the host has issued the first prompt under the replacement binding.
  if (state.attempt === 1) return state.seal === previous.seal && (job.status === 'queued' || job.status === 'active'
      || job.status === 'attention' && job.attempt === 2 && job.failures?.[1]?.attempt === 2)
    && (job.attempt === 1 && job.reviewDeadline === previous.deadline
      || job.attempt === 2 && (job.receiptRule ? job.reviewDeadline === 0 : job.reviewDeadline! >= Date.parse(decision.at) + 600_000));
  if (job.attempt !== 2 || state.attempt !== 2 || state.rule !== (retry.recount?.rule ?? previous.rule)
    || state.deadline !== job.reviewDeadline
    || !job.receiptRule && state.deadline < Date.parse(decision.at) + 600_000) return false;
  return previous.submissions.every(row => state.submissions.some(item => item.id === row.id && receiptDigest(row) === receiptDigest(item)))
    && Object.entries(retry.recount?.budgets ?? previous.budgets).every(([id, prior]) => {
      const now = state.budgets[id];
      return now && now.calls >= prior.calls && now.lookups >= prior.lookups && now.bytes >= prior.bytes
        && (now.calls > prior.calls || now.stalled === prior.stalled);
    });
}

export function safeReviewStop(state: DirectReviewProgress): boolean {
  if (state.teams) return !!state.safeToRetry && state.teams.every(team => !team.pending.length || safeReviewStop(team));
  const id = state.pending[0];
  const budget = id && state.budgets[id];
  return !!id && state.stop === 'runtime' && state.safeToRetry === true && !state.summary
    && state.packages.every(pack => pack.delivered)
    && (!budget || (state.rule || budget.calls < 12) && (!!state.feedbackRule || budget.stalled < 4)
      && (!!state.ackRule || budget.bytes < 96 * 1024));
}

// Commit the history at the instant of the MCP decision. The next claim adds
// a deadline and later publication may append other, unrelated decisions.
export function idHistoryDigest(value: DirectDelivery, job: DirectJob, decisionIndex: number) {
  const retry = job.verifierIdRetry!;
  return receiptDigest(['direct-id-retry/v1', value.identity, value.id, value.revisionId, job.contractDigest,
    job.id, job.baseId, job.verifierMigration, job.verifierReadRetry, job.failures,
    value.decisions.slice(0, decisionIndex + 1), retry.attempt, retry.turnId, retry.approvalId, retry.seal]);
}

export function idHistoryMatches(value: DirectDelivery, job: DirectJob) {
  const retry = job.verifierIdRetry;
  const read = job.verifierReadRetry;
  const migration = job.verifierMigration;
  if (!retry || retry.version !== 1 || !read || !migration || job.kind !== 'verification' || job.verificationVersion !== 2
    || retry.taskId !== value.id || retry.revisionId !== (value.revisionId ?? null) || retry.jobId !== job.id
    || job.revisionId !== value.revisionId || job.contractDigest !== value.contract?.digest
    || retry.candidateId !== job.baseId || job.baseId !== value.integrated?.snapshot.id
    || migration.attempt + 1 !== read.attempt || read.attempt + 1 !== retry.attempt
    || job.failures?.length !== retry.attempt
    || retry.approvalId !== receiptDigest([value.id, job.id, 'recovery', retry.attempt, retry.attempt])) return false;
  const index = value.decisions.findIndex(row => row.id === retry.approvalId);
  const decision = value.decisions[index];
  const original = retry.previous as { seal?: string; attempt?: number; deadline?: number; fingerprint?: string } | undefined;
  const previous = read.previous as { fingerprint?: string } | undefined;
  if (index < 2 || !decision || decision.verifierIdRetry?.jobId !== job.id || decision.verifierIdRetry.seal !== retry.seal
    || decision.actor !== 'mcp' || decision.option !== 'retry' || decision.detail !== undefined
    || value.decisions.filter(row => row.id === retry.approvalId || row.verifierIdRetry?.jobId === job.id).length !== 1
    || !original || original.attempt !== retry.attempt || original.deadline !== read.deadline
    || original.fingerprint !== previous?.fingerprint || original.seal !== retry.seal
    || retry.seal !== receiptDigest({ ...original, seal: undefined }) || retry.historyDigest !== idHistoryDigest(value, job, index)) return false;
  const signed = Date.parse(decision.at);
  const failure = job.failures.at(-1);
  if (!failure || !(signed >= Date.parse(failure.at))) return false;
  return job.attempt === retry.attempt ? retry.deadline === undefined && job.status !== 'done'
    : job.attempt === retry.attempt + 1 && Number.isSafeInteger(retry.deadline) && retry.deadline! >= signed + 600_000;
}

/** The publication and its owning audit must agree even if one marker was lost on disk.
 * The host also replays actual frozen inputs before signing or publishing. */
export function verificationFormat(value: DirectDelivery): 'legacy' | 'v2' | 'v3' | 'invalid' {
  const { verification, publication, contract, integrated, verificationEvidence } = value;
  if (!verification || !publication || !contract || !integrated || !consistentVersions(value) || verification.candidate !== integrated.snapshot.id
    || publication.snapshot.candidateId !== verification.candidate
    || publication.reportDigest !== deliveryVerificationDigest(verification, value.acceptedMissing, publication.artifacts)) return 'invalid';
  const audit = value.jobs.findLast(job => job.kind === 'verification' && job.revisionId === value.revisionId
    && job.baseId === verification.candidate && job.contractDigest === contract.digest);
  if (value.flowVersion === 'two-roles') {
    const expected = createHash('sha256').update(stableJson({ deliveryId: value.id, contractSha256: contract.digest,
      reportSha256: publication.reportDigest, snapshot: publication.snapshot })).digest('hex');
    if (publication.digest !== expected || publication.snapshot.baselineId !== value.base?.id) return 'invalid';
    if (audit?.executionRule === 1) {
      const progress = audit.executionProgress;
      if (!progress || audit.status !== 'done' || !audit.attempt || !verificationEvidence
        || verificationEvidence.contractDigest !== contract.digest || progress.rows.length !== contract.value.acceptance.length
        || receiptDigest(verification) !== receiptDigest(executionReport(value, audit))
        || receiptDigest(verificationEvidence.execution) !== receiptDigest(verification.execution)
        || receiptDigest(verificationEvidence.rows) !== receiptDigest(verification.rows)
        || receiptDigest(verificationEvidence.fingerprints) !== receiptDigest(progress.fingerprints)) return 'invalid';
      return 'v3';
    }
  }
  if (value.verificationVersion === 3) {
    if (!audit || !reviewProgressValid(value, audit)) return 'invalid';
    const progress = reviewState(audit)!;
    if (progress.pending.length || progress.stop || !progress.summary
      || receiptDigest(verification.session?.teams ?? null) !== receiptDigest(teamReceipts(progress) ?? null)
      || verification.session?.version !== 3 || receiptDigest(verification.session.submissions ?? null) !== receiptDigest(progress.submissions))
      return 'invalid';
  }
  const state = (audit as (DirectJob & { exploration?: {
    version?: number; fingerprint?: string; summary?: string; rows?: DirectVerification['rows']; attempt?: number; deadline?: number;
  } }) | undefined)?.exploration;
  const retry = audit?.verifierReadRetry;
  const retries = value.decisions.filter(row => row.verifierReadRetry && row.verifierReadRetry.jobId === audit?.id);
  const renewal = audit?.verifierIdRetry;
  const recorded = value.decisions.some(row => row.verifierIdRetry && row.verifierIdRetry.jobId === audit?.id);
  if ((renewal !== undefined || recorded) && (!audit || !idHistoryMatches(value, audit))) return 'invalid';
  if (audit && (retry !== undefined || retries.length)) {
    const original = retry?.previous as { seal?: string; attempt?: number; fingerprint?: string } | undefined;
    if (!retry || retry.version !== 1 || !audit.verifierMigration || audit.verifierMigration.attempt + 1 !== retry.attempt
      || retry.taskId !== value.id || retry.revisionId !== (value.revisionId ?? null) || retry.jobId !== audit.id
      || retry.candidateId !== verification.candidate || (renewal ?? retry).attempt + 1 !== audit.attempt
      || !Number.isSafeInteger(retry.deadline) || state?.deadline !== (renewal ?? retry).deadline
      || !original || original.attempt !== retry.attempt || original.fingerprint !== state?.fingerprint
      || original.seal !== retry.seal || retry.seal !== receiptDigest({ ...original, seal: undefined })
      || retry.approvalId !== receiptDigest([value.id, audit.id, 'recovery', retry.attempt, retry.attempt])
      || retries.length !== 1 || retries[0]!.id !== retry.approvalId || retries[0]!.actor !== 'mcp'
      || retries[0]!.option !== 'retry' || retries[0]!.verifierReadRetry?.seal !== retry.seal) return 'invalid';
  }
  if (!Object.hasOwn(verification, 'session') && !verificationEvidence?.session && !audit?.verifierMigration
    && retry === undefined && audit?.verificationVersion === undefined && (state === undefined || state?.version === 1)) return 'legacy';
  const session = verification.session;
  const version = value.verificationVersion ?? 2;
  if (session?.version !== version || !Array.isArray(session.submissions) || !Array.isArray(verification.rows)
    || !audit || audit.status !== 'done' || audit.verificationVersion !== version || state?.version !== version
    || state.attempt !== audit.attempt || !/^[a-f0-9]{64}$/.test(state.fingerprint ?? '')
    || audit.response !== undefined || audit.verificationDraft || !verification.summary?.trim() || state.summary !== verification.summary
    || !verificationEvidence || verificationEvidence.contractDigest !== contract.digest
    || receiptDigest(verificationEvidence.session ?? null) !== receiptDigest(session)
    || !Array.isArray(state.rows) || receiptDigest(state.rows) !== receiptDigest(verification.rows)
    || receiptDigest(verificationEvidence.rows ?? null) !== receiptDigest(verification.rows)
    || session.submissions.length !== contract.value.acceptance.length || verification.rows.length !== session.submissions.length) return 'invalid';
  for (const [index, rule] of contract.value.acceptance.entries()) {
    const submission = session.submissions[index];
    const row = verification.rows[index];
    if (!row || row.id !== rule.id || submission?.id !== rule.id || submission.status !== row.status
      || !Array.isArray(submission.refs) || !/^[a-f0-9]{64}$/.test(submission.basisDigest)
      || !/^[a-f0-9]{64}$/.test(verificationEvidence.fingerprints?.[rule.id] ?? '')) return 'invalid';
  }
  return version === 3 ? 'v3' : 'v2';
}

export function enqueue(value: DirectDelivery, kind: DirectJob['kind'], role: string, title: string,
  options: Partial<Pick<DirectJob, 'itemId' | 'itemIds' | 'instructions' | 'baseId' | 'workerIds' | 'evidenceOnly' | 'testPaths' | 'changeId'>> = {}): DirectJob {
  const bound = value.reviewRule === 3 || kind === 'verification' && value.decisions.some(row => row.verifierBindingRetry);
  const uuid = randomUUID();
  const execution = kind === 'verification' && value.flowVersion === 'two-roles' && value.contract?.value.reviewMode === 'execution';
  const ack = bound && kind === 'verification' && !execution;
  const id = execution ? 'execution-' + uuid : ack ? 'feedback-' + uuid
    : bound ? uuid.slice(0, 14) + '8' + uuid.slice(15) : uuid;
  const job: DirectJob = { id, ...(ack && { ackRule: 1, receiptRule: 1, feedbackRule: 1 }),
    ...(bound && { reviewRule: 3 }), kind, role, title, status: 'queued', attempt: 0, contractDigest: value.contract?.digest,
    revisionId: value.revisionId, ...options, ...(value.verificationVersion === 3 ? { verificationVersion: 3 } : {}) };
  if (execution) {
    job.role = '执行';
    job.executionRule = 1;
    job.executionSeal = executionSeal(value, job);
  }
  value.jobs.push(job);
  return job;
}

export function sourceWorkerJob(value: DirectDelivery, job: DirectJob): boolean {
  const receipt = job.workerReceipt;
  return job.kind === 'worker' && job.status === 'done' && !!receipt && receipt.binding.deliveryId === value.id
    && receipt.binding.projectRoot === value.projectRoot && receipt.binding.taskId === job.id && receipt.binding.operationId === job.id
    && receipt.binding.baseId === job.baseId
    && (job.revisionId === value.revisionId && job.contractDigest === value.contract?.digest || !!value.retainedWorkerJobIds?.includes(job.id));
}
