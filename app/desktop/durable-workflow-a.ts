import { lstat, readFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { parse } from "yaml";
import { loadEffectiveConfig } from "../../src/common/shared/config-loader.ts";
import { createTranslator } from "../../src/common/shared/i18n/index.ts";
import { renderWorkReportPrompt } from "../../src/common/编排/handback.ts";
import { parseIntentDecisionRequirements, parseProposalDecisionFields, proposalDecisionAnswers, proposalDecisionChoiceId,
  proposalDecisionChoices, proposalDecisionQuestions, teamBaselineCorrectionKey } from "../../src/common/编排/workflow-preconditions.ts";
import { preflightDurableEnvironmentOwner, preflightDurableImplementationOwner, preflightDurableReviewWrite } from "../../src/pipeline/orchestration/run-role.ts";
import { implementationWorkOrderText, implementationTestRulesText } from "../../src/pipeline/orchestration/durable-workflow.ts";
import {
  activateRoleDocumentsFixed, appendTaskEvent, archiveAcceptance, completeTeamPlanFixed,
  loadLatestRoster, parseTeamPlan, prepareIntent, readBasisLedger, readTaskState, taskBranchName, taskEvent,
  type CompleteTeamPlanFixedInput, type CompleteTeamPlanFixedResult, type FixedActivateRoleDocumentsDep, type TaskHandback,
} from "./workflow.ts";
import type { DurableCapability, DurableCapabilityEvent, DurableDomainOperation, DurableEffectIntent, DurableEffectRecord, DurableEvidenceAuditBasis, DurableEvidenceRef, DurableFactReceipt, DurableGraphCard, DurablePendingTask, DurableProjection, DurableResult, DurableReviewPreflight, DurableTaskBinding, DurableVerificationCapabilitySnapshot } from "../../src/model/durable-workflow.ts";
import { DOCUMENT_REVISION_CORRECTION_MODEL_PREFIX, documentRevisionCorrectionModelKey, evidenceFormalRecoveryModelKey, evidenceHandbackModelKey, type DurableEvidenceCollectionHandback, type DurableEvidenceFormalRecovery, type DurableProposalDecisionValue } from "../../src/model/durable-workflow.ts";
import { EXECUTION_CONTRACT_GOVERNANCE_PROFILE } from "../../src/model/role.ts";
import type { CustomerInputMetadata, CustomerInputOutcome, CustomerInputRequest, DispatchReceipt, DispatchTaskPayload, GovernedPackageLockGenerator, ImplementationSelfTestObservation, ReportHandbackMetadata, ReportHandbackPayload, RuntimeReportSnapshotV1, SubmitExecutionContractFn, TaskClosedOutcome, WorkflowDocumentRef, WorkflowStage } from "../../src/model/runtime.ts";
import type { ExecutionContractValidationContext } from "../../src/service/durable-workflow/execution-contract.ts";
import { normalizeProposalQuestionSelection } from "../../src/model/runtime.ts";
import { customerAcceptedMissingEvidenceText, durableDecisionProvenance, EXECUTION_CONTRACT_CARD_KIND, EXECUTION_CONTRACT_OPTIONS, type ChiefDecisionExecutor, type ChiefDecisionHost, type DesktopCustomerInputFn, type PersistDurableCustomerAnswer } from "./customer-input.ts";
import { BLOCKED_SCOPE_REPLY_MODEL_PREFIX, durableHash, type DesktopDurableWorkflow } from "./durable-workflow.ts";
import type { RuntimeKind } from "../../src/common/shared/runtime-shared.ts";
import { isRuntimeKind } from "./runtime-config.ts";
import { latestVersionedDoc } from "./session/shared/text.ts";
import type { SessionManagerDeps } from "./session/contracts/deps.ts";
import type { ActualDispatchSource, LiveSession } from "./session/contracts/session-types.ts";
import { buildEffectiveProjectConfig } from "./project.ts";
import { refreshListingNow } from "./session/shared/roles.ts";
import { acquireProjectGitCriticalSection, createDurableGraphBaselineGitPort, durableBaselineOrigin, integrateExecutionTaskCommits, observeA11Git, prepareExecutionTaskWorktree, previewDurableMerge,
  verifyDurableGraphBaseline, verifyDurableTaskCommit, verifyExecutionTaskCommit, type DurableBaselineOrigin } from "./workflow-git.ts";
import { mainLocale, mainT, type MainTranslate } from "./i18n.ts";
import roleText from "./durable-workflow-role-text.json" with { type: "json" };

export interface DesktopGraphTaskProfile {
  stage: WorkflowStage;
  target?: "product" | "rapporteur" | "nominator" | "module-owner" | "independent-reviewer";
  prompt: string;
}

const graphTasks: Partial<Record<DurableCapability, DesktopGraphTaskProfile>> = {
  "product-prepare": { stage: "A1", target: "product", prompt: "Assign product to prepare the intent." },
  "author-intent": { stage: "A2", target: "product", prompt: "Assign product to author the intent and verify its actual document before closing." },
  "planning-prepare": { stage: "A4", target: "rapporteur", prompt: "Assign planning to prepare the proposal." },
  "author-proposal": { stage: "A5", target: "rapporteur", prompt: "Assign planning to produce the proposal, modules, roster and architecture. Verify the real documents before closing." },
  "personnel-prepare": { stage: "A7", target: "nominator", prompt: "Assign personnel to prepare the roles listed in the approved roster." },
  "activate-roles": { stage: "A8", target: "nominator", prompt: "Assign personnel to activate and verify each approved roster role using the existing role-document tool." },
  "team-baseline": { stage: "A9", prompt: "Use complete_team_plan to submit the actual team plan and verify the application Git baseline and task branch." },
  "independent-standard": { stage: "A12a", target: "independent-reviewer", prompt: "Dispatch the acceptance standard directly to the independent reviewer named by the roster." },
  "governed-implementation": { stage: "A11", target: "module-owner", prompt: "Dispatch implementation using the current appointment, baseline and module scope. Verify the actual commit before closing." },
  "independent-assessment": { stage: "A12b", target: "independent-reviewer", prompt: "Dispatch assessment of the current candidate directly to the independent reviewer named by the roster." },
};

export function graphTaskProfile(view: DurableProjection): DesktopGraphTaskProfile | undefined {
  return view.schema === 2 && view.action ? graphTasks[view.action as DurableCapability] : undefined;
}

export function workflowRoleDuty(stage: WorkflowStage, flowId: string, proposalRequestId?: string, evidenceCollectorRoleId?: string): string {
  const proposal = `docs/proposals/${flowId}`;
  const quality = `docs/quality/${flowId}`;
  const collector = evidenceCollectorRoleId ? `${roleText.pathA.approvedEvidenceCollectorInstruction[0]}${evidenceCollectorRoleId}${roleText.pathA.approvedEvidenceCollectorInstruction[1]}${flowId}${roleText.pathA.approvedEvidenceCollectorInstruction[2]}` : "";
  switch (stage) {
    case "A1": return roleText.pathA.prepareProduct;
    case "A2": return `${roleText.pathA.authorProductIntent[0]}${flowId}${roleText.pathA.authorProductIntent[1]}`;
    case "A4": return roleText.pathA.preparePlan;
    case "A5": return `${roleText.pathA.authorProposal[0]}${proposal}${roleText.pathA.authorProposal[1]}${proposal}${roleText.pathA.authorProposal[2]}${proposal}${roleText.pathA.authorProposal[3]}${flowId}${roleText.pathA.authorProposal[4]}${collector}`;
    case "A7": return `${roleText.pathA.preparePersonnel[0]}${proposal}${roleText.pathA.preparePersonnel[1]}`;
    case "A8": return `${roleText.pathA.authorPersonnelCards[0]}${proposal}${roleText.pathA.authorPersonnelCards[1]}${proposalRequestId ? `${roleText.pathA.roleActivationProposalDecision[0]}${proposalRequestId}` : ""}${roleText.pathA.authorPersonnelCards[2]}${collector}`;
    case "A9": return `${roleText.pathA.registerTeamBaseline[0]}${flowId}${roleText.pathA.registerTeamBaseline[1]}`;
    case "A11":
    case "B3": return roleText.pathA.governedImplementation;
    case "A12a": return `${roleText.pathA.authorIndependentCriteria[0]}${quality}${roleText.pathA.authorIndependentCriteria[1]}`;
    case "A12b": return `${roleText.pathA.assessIndependentCandidate[0]}${quality}${roleText.pathA.assessIndependentCandidate[1]}${quality}${roleText.pathA.assessIndependentCandidate[2]}`;
    case "B1": return roleText.pathA.observeExistingImplementation;
    default: return roleText.pathA.defaultWorkInstruction;
  }
}

export function graphImplementationTip(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection): string | undefined {
  const task = view.implementation?.task;
  if (view.executionContract) {
    if (!task || !view.baseline) return;
    const contract = view.executionContract.review?.contractSha256;
    const integrated = store.listCapabilityEvents(view.ref).findLast(({ event, receipt }) => receipt.state === "consumed"
      && event.input.kind === "execution-contract-integrated" && event.input.contractSha256 === contract
      && event.input.parentTask.taskId === task.parentTaskId && event.input.proof.branch === view.baseline?.branch)?.event.input;
    if (integrated?.kind !== "execution-contract-integrated") return;
    return store.listEffects(view.ref, "execution-contract-integration").some(effect => effect.intent.key === integrated.operationKey
      && effect.state === "succeeded" && effect.result?.result?.candidateOid === integrated.proof.candidateOid) ? integrated.proof.candidateOid : undefined;
  }
  const recorded = task && store.listEffects(view.ref, "task-commit").findLast(row =>
    row.state === "succeeded" && row.intent.task?.taskId === task.taskId && row.intent.task.stageAttempt === task.stageAttempt)?.result?.result?.oid;
  return typeof recorded === "string" ? recorded : undefined;
}

export function operationsTasks(view: DurableProjection) {
  const tasks = view.action === "operations-implementation" ? view.pendingTasks?.filter(task =>
    (task.capability === "operations-implementation" || task.evidenceWorkOrder) && task.stepId === view.stepId && task.attempt === view.attempt) ?? [] : [];
  const parent = tasks.find(task => !task.workItemId && task.roleId === "convener" && task.task.parentTaskId === view.ref.instanceId);
  return { parent, children: parent ? tasks.filter(task => (task.workItemId || task.evidenceWorkOrder) && task.task.parentTaskId === parent.taskId) : [] };
}

export async function parkDesktopA11Disposition(durable: DesktopDurableWorkflow, view: DurableProjection,
  child: DurablePendingTask, isCurrent: () => boolean, close?: DurableCapabilityEvent) {
  if (!view.blockedRoutingEnabled || !child.workOrder || child.state !== "reported" || !isCurrent()) return false;
  const store = await durable.store();
  const live = store.lookup(view.ref);
  if (live?.a11Disposition?.state === "parked" && live.a11Disposition.childTask.taskId === child.taskId) return live.a11Disposition;
  const originalCommit = store.listEffects(view.ref, "task-commit").find(effect => effect.state === "succeeded" && workflowTaskEffectMatches(effect, child));
  const candidate = originalCommit?.result?.result?.oid;
  if (typeof candidate !== "string") return false;
  const observation = await observeA11Git(view.projectRoot);
  if (!isCurrent()) return false;
  const clean = !observation.stagedPaths.length && !observation.trackedDirty && !observation.lock
    && observation.branch === view.baseline?.branch && observation.head === candidate;
  const priorRetest = live?.a11Disposition?.state === "resumed" && live.a11Disposition.retest && live.a11Disposition.childTask.taskId === child.taskId;
  const receiptCheck = (priorRetest || clean && !observation.untrackedPaths?.length) && close?.input.kind === "task-closed" && close.input.outcome === "accepted"
    ? { reportKey: close.input.reportKey, event: close } : undefined;
  if (clean && !receiptCheck) return false;
  const parked = await store.parkA11Disposition(view.ref, { childTask: child.task, observation, receiptCheck }, isCurrent);
  if (!parked.ok) return false;
  durable.activate();
  return parked.value;
}

export const a11ResumeKey = (key: string): string => `a11-resume:${key}`;

export const operationsWakeKey = (taskId: string, reportKey: string, reviewGeneration?: number): string =>
  `a11-wake:${taskId}:${reportKey}${reviewGeneration === undefined ? "" : `:review:${reviewGeneration}`}`;

const evidenceReverifiedWakeSuffix = ":reverified:";

function matchingReverifiedEvidenceBasis(actual: DurableEvidenceAuditBasis, recorded: DurableEvidenceAuditBasis): boolean {
  return actual.candidateOid === recorded.candidateOid && actual.branch === recorded.branch && actual.approvalDigest === recorded.approvalDigest
    && actual.standard.path === recorded.standard.path && actual.standard.sha256 === recorded.standard.sha256;
}

export function consumedEvidenceReverification(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection) {
  const proof = view.evidenceCollectionReverification;
  if (proof?.state !== "recorded") return;
  return store.listCapabilityEvents(view.ref).find(({ event, receipt }) => receipt.state === "consumed"
    && event.key === proof.key && event.stepId === view.stepId && event.attempt === view.attempt && event.flowId === view.flowId
    && event.source.roleId === "host" && event.source.originId === view.ref.instanceId && event.source.parentTaskId === view.ref.instanceId
    && event.input.kind === "evidence-collection-revalidated" && event.input.reportKey === proof.reportKey
    && event.input.basis.generation === proof.basis.generation && matchingReverifiedEvidenceBasis(event.input.basis, proof.basis)
    && workflowTaskBindingMatches(event.input.task, proof.task));
}

export function evidenceReverifiedOperationsWake(view: DurableProjection | undefined, state: "reported" | "accepted" = "reported") {
  const proof = view?.evidenceCollectionReverification;
  const audit = view?.evidenceAudit;
  if (view?.status !== "waiting" || view.engine !== "healthy" || view.action !== "operations-implementation"
    || !view.workflowOwnedDispatch || !view.flowId || view.blockedRouting || view.a11Disposition?.state === "parked"
    || view.documentRevision && view.documentRevision.status !== "resumed"
      && view.documentRevision.status !== "withdrawn"
    || proof?.state !== "recorded" || !audit?.reuseOnly || audit.missing.length || !workflowTaskBindingMatches(audit.collector, proof.task)
    || !isRuntimeKind(view.metadata.runtime)
    || state === "accepted" && (audit.state !== "ready" || !audit.records.some(row => row.reusedCollection && row.commandReceipt?.exitCode === 0))) return;
  const { basis } = proof;
  if (audit.basis.generation < basis.generation || !matchingReverifiedEvidenceBasis(audit.basis, basis)) return;
  const { parent, children } = operationsTasks(view);
  const collector = children.find(row => row.state === state && row.report?.key === proof.reportKey
    && row.flowId === view.flowId && workflowTaskBindingMatches(row.task, proof.task));
  if (!parent || parent.state !== "pending" || parent.task.stage !== "A11" || parent.task.stageAttempt !== view.attempt
    || parent.flowId !== view.flowId || !collector?.evidenceWorkOrder
    || collector.evidenceWorkOrder.basis.generation + 1 !== basis.generation || !matchingReverifiedEvidenceBasis(collector.evidenceWorkOrder.basis, basis)
    || !workflowTaskBindingMatches(collector.evidenceWorkOrder.parentTask, parent.task)) return;
  const closeKey = "evidence-collection-closed:" + collector.taskId + ":" + proof.reportKey;
  const key = state === "accepted" ? "a11-progress:" + collector.taskId + ":" + closeKey
    : operationsWakeKey(collector.taskId, proof.reportKey) + evidenceReverifiedWakeSuffix + proof.key;
  return { key, closeKey, runtime: view.metadata.runtime, parent, collector, proof };
}

export function acceptedMissingEvidenceOperationsWake(view: DurableProjection | undefined) {
  const audit = view?.evidenceAudit;
  const close = audit?.missingEvidenceClose;
  const accepted = audit?.acceptedMissingEvidence;
  if (view?.status !== "waiting" || view.engine !== "healthy" || view.action !== "operations-implementation"
    || view.blockedRouting || !view.workflowOwnedDispatch || !view.flowId || !isRuntimeKind(view.metadata.runtime)
    || !audit || !close || !accepted?.length || audit.missing.length || !close.key.startsWith("a11-wake:")
    || !close.key.includes(":accepted-missing:")) return;
  const { parent, children } = operationsTasks(view);
  const collector = children.find(task => (task.state === "reported" || task.state === "accepted") && task.report?.key === close.reportKey
    && task.flowId === view.flowId && workflowTaskBindingMatches(audit.collector, task.task)
    && task.evidenceWorkOrder && workflowTaskBindingMatches(task.evidenceWorkOrder.parentTask, close.parentTask));
  if (!parent || parent.state !== "pending" || parent.flowId !== view.flowId || !workflowTaskBindingMatches(parent.task, close.parentTask)
    || !collector) return;
  const closeKey = "evidence-collection-closed:" + collector.taskId + ":" + close.reportKey;
  const progress = collector.state === "accepted";
  const key = progress ? "a11-progress:" + collector.taskId + ":" + closeKey : close.key;
  return { key, closeKey, progress, runtime: view.metadata.runtime, parent, collector, accepted, basis: audit.basis };
}

export function a11RetestReviewWakeKey(view: DurableProjection | undefined): string | undefined {
  const disposition = view?.a11Disposition;
  if (view?.status !== "waiting" || view.engine !== "healthy" || !disposition?.retest || disposition.state !== "resumed") return undefined;
  const child = view.pendingTasks?.find(task => task.taskId === disposition.childTask.taskId && task.state === "reported");
  return child?.report && operationsWakeKey(child.taskId, child.report.key, disposition.retest.reportReviewGeneration);
}

export const evidenceRevisionFormatRetryPrefix = "revision-format-retry:";
export const evidenceRevisionBehaviorLengthRetryPrefix = "revision-behavior-length-retry:";

export function isEvidenceRevisionRetry(key: string): boolean {
  return key.startsWith(evidenceRevisionFormatRetryPrefix) || key.startsWith(evidenceRevisionBehaviorLengthRetryPrefix)
    || ("model:" + key).startsWith(DOCUMENT_REVISION_CORRECTION_MODEL_PREFIX);
}

export function evidenceRevisionRetryExpected(view: DurableProjection, effects: readonly DurableEffectRecord[], key: string, runtime: string,
  task: DurableTaskBinding): { revisionFormatRetryOf: string } | { revisionBehaviorLengthRepairKey: string } | { revisionCorrectionKey: string } | undefined {
  if (!evidenceRevisionDispositionKey(view, key, task)) return;
  const revision = view.documentRevision!;
  if (("model:" + key).startsWith(DOCUMENT_REVISION_CORRECTION_MODEL_PREFIX)) {
    const correction = documentRevisionCorrectionForDelivery(view, "model:" + key, task, runtime);
    const prior = correction && effects.find(row => row.intent.key === correction.originalEffectKey);
    if (correction && prior && evidenceRevisionAuthorTurn(view, prior, prior.intent.key.slice("model:".length), runtime) === correction.originalTurnId)
      return { revisionCorrectionKey: correction.key };
    return;
  }
  if (key.startsWith(evidenceRevisionBehaviorLengthRetryPrefix)) {
    const proof = revision.behaviorLengthRepair;
    const originalKey = evidenceRevisionFormatRetryPrefix + revision.id;
    const effect = effects.find(effect => effect.intent.key === "model:" + originalKey);
    if (proof?.runtime === runtime && proof.turnId === evidenceRevisionAuthorTurn(view, effect, originalKey, runtime)) {
      return { revisionBehaviorLengthRepairKey: proof.key };
    }
    return;
  }
  const original = effects.find(effect => effect.intent.key === "model:" + task.taskId);
  const turnId = evidenceRevisionAuthorTurn(view, original, task.taskId, runtime);
  if (turnId) return { revisionFormatRetryOf: turnId };
}

export function evidenceRevisionAuthorTurn(view: DurableProjection, effect: DurableEffectRecord | undefined, operation: string, runtime: string): string | undefined {
  const task = view.documentRevision?.task;
  const turnId = effect?.result?.result?.turnId;
  if (task && effect?.state === "succeeded" && effect.result?.outcome === "succeeded" && typeof turnId === "string" && turnId
    && effect.intent.kind === "model-send" && effect.intent.key === "model:" + operation
    && effect.intent.stepId === view.stepId && effect.intent.attempt === view.attempt
    && effect.intent.expected?.roleId === task.roleId && effect.intent.expected.runtime === runtime
    && workflowTaskBindingMatches(effect.intent.task, task)) return turnId;
}

export function documentRevisionCorrectionForDelivery(view: DurableProjection | undefined, modelKey: string,
  task?: DurableTaskBinding, runtime?: string) {
  const revision = view?.documentRevision;
  const correction = revision?.correction;
  if (view?.status === "waiting" && view.engine === "healthy" && view.action === "operations-implementation"
    && revision?.status === "pending" && !revision.candidate && !revision.approval && correction && revision.roleId === "verifier"
    && revision.task.roleId === revision.roleId && revision.task.stage === "A12a"
    && revision.origin.stepId === view.stepId && revision.origin.attempt === view.attempt
    && revision.task.parentTaskId === revision.origin.taskId && revision.original?.path === correction.original.path
    && revision.original.sha256 === correction.original.sha256 && modelKey === documentRevisionCorrectionModelKey(correction.key)
    && (!task || workflowTaskBindingMatches(task, revision.task)) && (!runtime || runtime === correction.runtime)) return correction;
}

export function evidenceRevisionDispositionKey(view: DurableProjection | undefined, key: string, task?: DurableTaskBinding): string | undefined {
  const acceptedMissing = acceptedMissingEvidenceOperationsWake(view);
  if (acceptedMissing?.key === key && (!task || workflowTaskBindingMatches(task, acceptedMissing.parent.task))) return key;
  const progress = key.startsWith("a11-progress:");
  const reverified = evidenceReverifiedOperationsWake(view, progress ? "accepted" : "reported");
  if (reverified?.key === key && (!task || workflowTaskBindingMatches(task, reverified.parent.task))) return progress ? key : reverified.proof.key;
  const correction = documentRevisionCorrectionForDelivery(view, "model:" + key, task);
  if (correction) return correction.key;
  const scope = view?.blockedRouting;
  if (view?.status !== "waiting" || view.engine !== "healthy" || view.action !== "operations-implementation"
    || !scope?.evidenceAuditKey || !scope.evidenceCompromise?.reviewOnly || scope.decision?.option !== "compromise"
    || scope.origin.stepId !== view.stepId || scope.origin.attempt !== view.attempt) return;
  const parent = operationsTasks(view).parent?.task;
  if (!parent || parent.roleId !== "convener" || parent.stage !== "A11" || !workflowTaskBindingMatches(parent, scope.origin.task)) return;
  if (key === "a11-scope-revise:" + scope.binding.requestId && (!task || workflowTaskBindingMatches(task, parent))) return scope.binding.requestId;
  const revision = view.documentRevision;
  if (!revision) return;
  const retry = !revision.candidate && !revision.approval && (key === evidenceRevisionFormatRetryPrefix + revision.id
    || key === evidenceRevisionBehaviorLengthRetryPrefix + revision.id && revision.behaviorLengthRepair?.scopeDigest === scope.binding.digest);
  const unsentDraft = revision.status === "blocked"
    && roleText.dispatch.evidenceRevisionNoSubmittedCandidate.some(reason => reason === revision.blockedReason);
  if ((revision.status === "pending" || retry && unsentDraft) && revision.roleId === "verifier"
    && revision.task.roleId === revision.roleId && revision.task.stage === "A12a"
    && revision.path === scope.document.path && revision.original?.sha256 === scope.document.sha256
    && revision.origin.taskId === parent.taskId && revision.task.parentTaskId === parent.taskId
    && revision.origin.stepId === view.stepId && revision.origin.attempt === view.attempt && revision.origin.entry === scope.origin.entry
    && (key === revision.task.taskId || retry)
    && (!task || workflowTaskBindingMatches(task, revision.task))) return scope.binding.requestId;
}

export function pendingDeliveryBlocksQueue(view: DurableProjection, key: string, pending?: { queued: boolean }): boolean {
  const disposition = view.a11Disposition;
  const isRetest = disposition?.retest && (key === a11ResumeKey(disposition.key) || key === a11RetestReviewWakeKey(view));
  const handback = view.evidenceCollectionHandback;
  const isCorrection = handback?.state === "pending" && "model:" + key === evidenceHandbackModelKey(handback.task.taskId, handback.basis.generation, handback.recoveryKey);
  const formal = view.evidenceFormalRecovery;
  const isFormal = formal?.state === "granted" && "model:" + key === evidenceFormalRecoveryModelKey(formal.key);
  return !!pending && (!pending.queued || !isRetest && !isCorrection && !isFormal && !evidenceRevisionDispositionKey(view, key));
}

export function isOperationsParentEffect(effect: DurableEffectRecord, parent: DurablePendingTask): boolean {
  return effect.intent.kind === "model-send" && workflowTaskEffectMatches(effect, parent)
    && (effect.intent.key === `model:${parent.taskId}` || effect.intent.key.startsWith("model:a11-wake:")
      || effect.intent.key.startsWith("model:a11-progress:") || effect.intent.key.startsWith("model:a11-revision-resume:")
      || effect.intent.key.startsWith("model:a11-scope-revise:"));
}

export async function preflightDesktopReviewer(input: DurableReviewPreflight, deps: SessionManagerDeps): Promise<DurableResult<true>> {
  if (deps.refreshListing && !await refreshListingNow(input.projectRoot, deps)) {
    return graphFailure("workflow-reviewer-listing-unavailable", mainT("main.durableWorkflow.pathA.refreshAcceptanceRoleFailed"));
  }
  const listing = deps.getListing(input.projectRoot);
  if (!listing?.roles.some(role => role.roleId === input.roleId)) {
    return graphFailure("workflow-reviewer-unavailable", mainT("main.durableWorkflow.pathA.acceptanceRoleMissing", { roleId: input.roleId }));
  }
  const { project } = await buildEffectiveProjectConfig(listing, {
    buildProjectConfig: deps.buildProjectConfig, loadEffectiveConfig: deps.loadEffectiveConfig ?? loadEffectiveConfig,
  });
  return preflightDurableReviewWrite({ project, roleId: input.roleId, path: input.path,
    ...(input.executionContractAuthority ? { executionContractAuthority: input.executionContractAuthority } : {}) });
}

export async function executionContractReviewerSession(durable: DesktopDurableWorkflow, view: DurableProjection, roleId: string,
  taskId: string | undefined, isRegistered: () => boolean) {
  const assigned = view.executionContract && roleId === "verifier" && taskId ? view.pendingTasks?.find(task =>
    task.taskId === taskId && task.roleId === roleId && task.state === "pending" && task.reviewWritePath
    && (task.capability === "independent-standard" || task.capability === "independent-assessment")) : undefined;
  if (!assigned) return;
  const store = await durable.store();
  const current = () => {
    const live = store.lookup(view.ref);
    return isRegistered() && live?.status === "waiting" && live.engine === "healthy" && live.stepId === view.stepId && live.attempt === view.attempt
      && live.executionContract?.review?.digest === view.executionContract?.review?.digest
      && live.pendingTasks?.some(row => row.state === "pending" && row.reviewWritePath === assigned.reviewWritePath
        && workflowTaskBindingMatches(row.task, assigned.task)) === true;
  };
  const proof = await store.executionContractReviewWritePermit(view.ref, assigned.task, current);
  if (!proof.ok) return proof;
  const isCurrent = async () => {
    if (!current()) return false;
    const checked = await store.executionContractReviewWritePermit(view.ref, assigned.task, current);
    return checked.ok && JSON.stringify(checked.value) === JSON.stringify(proof.value) && current();
  };
  return { ok: true as const, value: { permit: proof.value, isCurrent } };
}

export async function preflightDesktopEnvironmentOwner(projectRoot: string, roleId: string, deps: SessionManagerDeps): Promise<DurableResult<true>> {
  if (deps.refreshListing && !await refreshListingNow(projectRoot, deps)) {
    return graphFailure("workflow-environment-owner-listing-unavailable", roleText.pathA.refreshDependencyRoleFailed);
  }
  const listing = deps.getListing(projectRoot);
  if (!listing?.roles.some(role => role.roleId === roleId)) {
    return graphFailure("workflow-environment-owner-unavailable", roleText.pathA.approvedDependencyOwnerMissing);
  }
  const { project } = await buildEffectiveProjectConfig(listing, {
    buildProjectConfig: deps.buildProjectConfig, loadEffectiveConfig: deps.loadEffectiveConfig ?? loadEffectiveConfig,
  });
  return preflightDurableEnvironmentOwner({ project, roleId });
}

export async function preflightDesktopImplementationOwner(projectRoot: string, roleId: string, paths: readonly string[], deps: SessionManagerDeps): Promise<DurableResult<true>> {
  if (deps.refreshListing && !await refreshListingNow(projectRoot, deps)) {
    return graphFailure("workflow-implementation-owner-listing-unavailable", roleText.pathA.refreshImplementationOwnerFailed);
  }
  const listing = deps.getListing(projectRoot);
  if (!listing || listing.roles.filter(role => role.roleId === roleId).length !== 1) {
    return graphFailure("workflow-implementation-owner-unavailable", roleText.pathA.approvedImplementationOwnerNotUnique);
  }
  const { project } = await buildEffectiveProjectConfig(listing, {
    buildProjectConfig: deps.buildProjectConfig, loadEffectiveConfig: deps.loadEffectiveConfig ?? loadEffectiveConfig,
  });
  return preflightDurableImplementationOwner({ project, roleId, paths });
}

export function evidenceOperatorBinding(view: DurableProjection): DurableTaskBinding | undefined {
  if (view.action === "operations-implementation") return operationsTasks(view).parent?.task;
  const production = view.task;
  const origin = view.scope?.sourceTaskId;
  if (view.action !== "b3-implement-and-accept" || production?.stage !== "B3" || !origin) return;
  return { ...production, taskId: production.parentTaskId, parentTaskId: origin, roleId: "convener", executionAttempt: 1 };
}

export async function requestEvidenceCollectionFromTurn(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection, actorRoleId: string,
  request: DispatchTaskPayload, targetRoleId: string, source: ActualDispatchSource, isCurrent: () => boolean,
): Promise<DispatchReceipt> {
  const parent = evidenceOperatorBinding(view);
  const audit = view.evidenceAudit;
  const originId = source.origin.turnId;
  const reject = (message: string): DispatchReceipt => ({ ok: false, message: `workflow-evidence-dispatch-invalid: ${message}` });
  if (!parent || !originId || actorRoleId !== parent.roleId || source.entry.assignedTaskId !== parent.taskId
    || (source.origin.taskId ?? source.entry.assignedTaskId) !== parent.taskId || !isCurrent()) return reject(roleText.pathA.collectEvidenceNeedsOperationsParent);
  if (request.moduleId !== "acceptance-evidence" || request.taskKind || request.workflowAction || request.workflowPath || request.reviewTarget
    || request.resumeController || request.stage && request.stage !== parent.stage || request.workflowId && request.workflowId !== view.ref.instanceId
    || request.flowId && request.flowId !== view.flowId || request.reworkOf || request.modulePaths?.length
    || request.sideEffect && request.sideEffect !== "read-only") return reject(roleText.pathA.evidenceUsesApprovedScope);
  if (!audit || audit.collectorRoleId !== targetRoleId) return reject(roleText.pathA.approvedEvidenceOrderMissing);
  const requestId = request.idempotencyKey ?? durableHash(JSON.stringify([parent.taskId, audit.basis.generation, targetRoleId]));
  const saved = await store.dispatchEvidenceCollection(view.ref, { parentTask: parent, roleId: targetRoleId, originId, requestId }, isCurrent);
  if (!saved.ok) return { ok: false, message: `${saved.code}: ${saved.message}` };
  if (saved.value.state === "ignored") return reject(saved.value.reason ?? roleText.pathA.evidenceDispatchRetired);
  return { ok: true, message: roleText.pathA.evidenceDispatchRecorded };
}

export function evidenceOperatorInstructions(view: DurableProjection): string {
  const audit = view.evidenceAudit;
  const parent = evidenceOperatorBinding(view);
  if (!audit || !parent) return "";
  const missing = audit.missing.map(item => `${item.requirementId} ${item.reason}`).join("；");
  const verify = `${roleText.pathA.evidenceOperatorState[0]}${audit.basis.generation}${roleText.pathA.evidenceOperatorState[1]}${audit.basis.candidateOid}${roleText.pathA.evidenceOperatorState[2]}${audit.state}${roleText.pathA.evidenceOperatorState[3]}${missing ? `${roleText.pathA.operatorEvidenceMissing[0]}${missing}${roleText.pathA.operatorEvidenceMissing[1]}` : ""}`;
  if (audit.state === "ready") return `${verify}${roleText.pathA.evidenceCollectionClosed[1]}`;
  const current = view.pendingTasks?.find(task => task.taskId === audit.collector?.taskId);
  if (current?.state === "pending") return `${verify}${roleText.pathA.awaitFormalEvidenceHandback[1]}${current.taskId}${roleText.pathA.awaitFormalEvidenceHandback[2]}`;
  if (current?.state === "reported") return audit.missing.length
    ? `${verify}${roleText.pathA.evidenceTaskReportedMissingItems[1]}${current.taskId}${roleText.pathA.evidenceTaskReportedMissingItems[2]}`
    : `${verify}${roleText.pathA.closeReportedEvidenceTask[1]}${current.taskId}${roleText.pathA.closeReportedEvidenceTask[2]}`;
  return audit.collectorRoleId ? `${verify}${roleText.pathA.dispatchApprovedEvidenceCollector[1]}${audit.collectorRoleId}${roleText.pathA.dispatchApprovedEvidenceCollector[2]}${parent.stage}${roleText.pathA.dispatchApprovedEvidenceCollector[3]}`
    : `${verify}${roleText.pathA.noApprovedEvidenceCollector[1]}`;
}

export function evidenceRouteDelivery(view: DurableProjection) {
  const route = view.evidenceAudit?.route;
  if (!route || view.evidenceAudit?.state !== "collecting") return;
  return { task: route.parentTask, key: `evidence-route:${route.requestId}`,
    text: `${roleText.pathA.dispatchEquivalentEvidenceRoute[0]}${route.parentTask.taskId}${roleText.pathA.dispatchEquivalentEvidenceRoute[1]}${evidenceOperatorInstructions(view)}` };
}

export function evidenceCollectionPrompt(task: DurablePendingTask, reuseOnly?: true): string {
  const evidence = task.evidenceWorkOrder;
  if (!evidence) return "";
  const availableExecutions = evidence.sourceReceipts?.flatMap(({ receiptId, requirementId, case: testCase, behavior }) => {
    if (!requirementId || !testCase) return [];
    return [{ requirementId, source: "task-command", path: "", receiptId, case: testCase, ...(behavior ? { behavior } : {}) }];
  });
  return [
    task.dispatch.text,
    `${roleText.pathA.evidenceOrderCandidate[0]}${task.taskId}${roleText.pathA.evidenceOrderCandidate[1]}${evidence.basis.candidateOid}${roleText.pathA.evidenceOrderCandidate[2]}${evidence.basis.branch}${roleText.pathA.evidenceOrderCandidate[3]}${evidence.basis.generation}${roleText.pathA.evidenceOrderCandidate[4]}`,
    `${roleText.pathA.evidenceOrderCriteria[0]}${evidence.basis.standard.path}${roleText.pathA.evidenceOrderCriteria[1]}${evidence.basis.standard.sha256}${roleText.pathA.evidenceOrderCriteria[2]}${evidence.requirementIds.join("、")}${roleText.pathA.evidenceOrderCriteria[3]}`,
    ...(evidence.approvedArtifacts?.length ? [`${roleText.pathA.referenceApprovedEvidenceSource[0]}${JSON.stringify(evidence.approvedArtifacts)}${roleText.pathA.referenceApprovedEvidenceSource[1]}`] : []),
    ...(availableExecutions?.length ? [roleText.pathA.referenceImplementationExecution,
      ...availableExecutions.map(receipt => JSON.stringify(receipt))] : []),
    `${roleText.pathA.evidenceOrderWriteScope[0]}${evidence.writePaths.join("、") || roleText.pathA.evidenceOrderNoWriteScope}${roleText.pathA.evidenceOrderWriteScope[1]}`,
    ...(reuseOnly ? [roleText.pathA.reuseSavedEvidenceCollection] : []),
    roleText.pathA.reportEvidenceCollection,
  ].join("\n");
}

export function evidenceFormalRecoveryForDelivery(view: DurableProjection | undefined, key: string,
  task: DurableTaskBinding | undefined, runtime: string): DurableEvidenceFormalRecovery | undefined {
  const recovery = view?.evidenceFormalRecovery;
  if (view?.engine === "healthy" && view.status === "waiting" && view.action === "operations-implementation"
    && recovery?.state === "granted" && runtime === recovery.runtime && key === evidenceFormalRecoveryModelKey(recovery.key)
    && workflowTaskBindingMatches(task, recovery.task)) return recovery;
}

function readBoundEvidenceExecutions(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection,
  facts: ReadonlyMap<string, DurableCapabilityEvent["input"]>, executionKeys: readonly string[],
  matches: (execution: Extract<DurableCapabilityEvent["input"], { kind: "evidence-execution-recorded" }>) => boolean,
): DurableResult<Record<string, unknown>[]> {
  const executions: Record<string, unknown>[] = [];
  for (const receiptId of executionKeys) {
    const execution = facts.get(receiptId);
    if (execution?.kind !== "evidence-execution-recorded" || !matches(execution)) {
      return graphFailure("evidence-handback-receipt-unavailable", roleText.pathA.evidenceHandbackReceiptUnavailable + " " + receiptId);
    }
    const observation = store.getEvidence(view.ref, execution.receipt) as ImplementationSelfTestObservation | undefined;
    if (!observation || observation.turnId !== execution.turnId || observation.toolCallId !== execution.toolCallId
      || observation.roleId !== execution.task.roleId || observation.outcome?.exitCode !== execution.exitCode
      || JSON.stringify(observation.argv) !== JSON.stringify(execution.argv)) {
      return graphFailure("evidence-handback-receipt-unavailable", roleText.pathA.evidenceHandbackReceiptUnavailable + " " + receiptId);
    }
    executions.push({ receiptId, sha256: execution.receipt.sha256, argv: execution.argv, exitCode: execution.exitCode,
      strictAudit: observation.strictAudit, output: observation.output });
  }
  return { ok: true, value: executions };
}

export function evidenceFormalRecoveryDelivery(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>,
  view: DurableProjection, recovery: DurableEvidenceFormalRecovery): DurableResult<{ text: string; runtime: RuntimeKind }> {
  const audit = view.evidenceAudit;
  const order = view.pendingTasks?.find(row => workflowTaskBindingMatches(row.task, recovery.task) && row.state === "pending")?.evidenceWorkOrder;
  if (!audit || !order || audit.basis.generation !== recovery.basis.generation || order.basis.generation !== recovery.basis.generation
    || !workflowTaskBindingMatches(order.parentTask, recovery.parentTask) || !isRuntimeKind(recovery.runtime))
    return graphFailure("evidence-formal-recovery-work-order", roleText.pathA.evidenceHandbackWorkOrderUnavailable);
  const facts = new Map(store.listCapabilityEvents(view.ref).filter(row => row.receipt.state !== "ignored")
    .map(row => [row.event.key, row.event.input]));
  const executions = readBoundEvidenceExecutions(store, view, facts, recovery.priorExecutionKeys, execution =>
    execution.basis.candidateOid === recovery.basis.candidateOid && execution.basis.branch === recovery.basis.branch);
  if (!executions.ok) return executions;
  const sources = order.sourceReceipts?.flatMap(({ receiptId, requirementId, case: testCase, behavior }) => requirementId && testCase
    ? [{ requirementId, source: "task-command", path: "", receiptId, case: testCase, ...(behavior ? { behavior } : {}) }] : []) ?? [];
  const requirements = audit.requirements.filter(rule => order.requirementIds.includes(rule.id));
  return { ok: true, value: { runtime: recovery.runtime, text: [
    roleText.pathA.evidenceFormalRecoveryTitle + " #" + recovery.task.taskId,
    roleText.pathA.evidenceFormalRecoveryReadOnly,
    JSON.stringify({ task: order.task, parentTask: order.parentTask, basis: recovery.basis, originalTurnId: recovery.originalTurnId }),
    roleText.pathA.evidenceHandbackRequirements, ...requirements.map(rule => JSON.stringify(rule)),
    roleText.pathA.evidenceFormalRecoveryCurrentReceipts, ...sources.map(source => JSON.stringify(source)),
    ...(executions.value.length ? [roleText.pathA.evidenceFormalRecoveryHistoricalReceipts,
      ...executions.value.map(item => JSON.stringify(item))] : []),
    ...audit.missing.filter(item => order.requirementIds.includes(item.requirementId)).map(item => JSON.stringify(item)),
    roleText.pathA.reportEvidenceCollection,
  ].join("\n") } };
}

export function evidenceCollectionHandbackDelivery(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection, handback: DurableEvidenceCollectionHandback,
): DurableResult<{ key: string; text: string; runtime: RuntimeKind }> {
  const audit = view.evidenceAudit;
  const task = view.pendingTasks?.find(task => workflowTaskBindingMatches(task.task, handback.task) && task.state === "pending");
  const order = task?.evidenceWorkOrder;
  const { ref } = view;
  if (!audit || !task || !order || !workflowTaskBindingMatches(order.parentTask, handback.parentTask) || !isRuntimeKind(handback.runtime)) {
    return graphFailure("evidence-handback-work-order-unavailable", roleText.pathA.evidenceHandbackWorkOrderUnavailable);
  }
  const prior = (store.getEvidence(ref, handback.originalReport) as { report?: RuntimeReportSnapshotV1 } | undefined)?.report;
  if (!prior || prior.taskId !== task.taskId || prior.source.turnId !== handback.originalTurnId || prior.source.roleId !== task.roleId
    || prior.source.runtime !== handback.runtime || "report:" + prior.reportId !== handback.originalReportKey) {
    return graphFailure("evidence-handback-report-unavailable", roleText.pathA.evidenceHandbackReportUnavailable);
  }
  const facts = new Map(store.listCapabilityEvents(ref)
    .filter(row => row.receipt.state !== "ignored").map(row => [row.event.key, row.event.input]));
  let sourceReport = prior;
  let sourceRef = handback.originalReport;
  if (handback.recoveryKey) {
    const failureKey = view.blockedWorkflowRecovery?.failureFactKey;
    const failure = failureKey ? facts.get(failureKey) : undefined;
    const failedReport = failure?.kind === "evidence-collection-handback-failed" && workflowTaskBindingMatches(failure.task, handback.task)
      ? failure.failure.report : undefined;
    const report = failedReport && (store.getEvidence(ref, failedReport.evidence) as { report?: RuntimeReportSnapshotV1 } | undefined)?.report;
    if (!failedReport || !report || report.reportId !== failedReport.reportId || report.taskId !== task.taskId
      || report.source.turnId !== failedReport.turnId || report.source.roleId !== task.roleId || report.source.runtime !== handback.runtime) {
      return graphFailure("evidence-handback-report-unavailable", roleText.pathA.evidenceHandbackReportUnavailable);
    }
    sourceReport = report;
    sourceRef = failedReport.evidence;
  }
  const executions = readBoundEvidenceExecutions(store, view, facts, handback.executionKeys, execution =>
    execution.turnId === handback.originalTurnId && workflowTaskBindingMatches(execution.task, handback.task));
  if (!executions.ok) return executions;
  const requirements = audit.requirements.filter(rule => order.requirementIds.includes(rule.id));
  const text = [
    roleText.pathA.evidenceHandbackTitle + " #" + task.taskId,
    roleText.pathA.evidenceHandbackReadOnly,
    JSON.stringify({ task: order.task, parentTask: order.parentTask, basis: handback.basis, originalReportKey: handback.originalReportKey,
      originalTurnId: handback.originalTurnId, originalReport: handback.originalReport }),
    ...handback.diagnostics.map(item => "第 " + item.index + " 条：" + item.reason),
    handback.recoveryKey ? roleText.pathA.evidenceHandbackPreviousCorrection : roleText.pathA.evidenceHandbackOriginal,
    JSON.stringify({ reportId: sourceReport.reportId, report: sourceRef, summary: sourceReport.summary.text, status: sourceReport.status,
      evidence: sourceReport.evidence.map(item => item.text) }),
    roleText.pathA.evidenceHandbackRequirements,
    ...requirements.map(rule => JSON.stringify(rule)),
    roleText.pathA.evidenceHandbackExecutions,
    ...executions.value.map(execution => JSON.stringify(execution)),
    roleText.pathA.reportEvidenceCollection,
  ].join("\n");
  return { ok: true, value: { text, runtime: handback.runtime, key: evidenceHandbackModelKey(task.taskId, handback.basis.generation, handback.recoveryKey).slice("model:".length) } };
}

export function b3EvidenceDelivery(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection,
): { child: DurablePendingTask; text: string; parent?: DurableTaskBinding; key?: string } | undefined {
  const parent = evidenceOperatorBinding(view);
  const child = view.pendingTasks?.find(task => task.taskId === view.evidenceAudit?.collector?.taskId && task.evidenceWorkOrder);
  if (!parent || !child || parent.stage !== "B3") return;
  if (child.state === "pending") return { child, text: evidenceCollectionPrompt(child, view.evidenceAudit?.reuseOnly) };
  if (!child.report || child.state !== "reported" && child.state !== "accepted" && child.state !== "rework") return;
  const fact = store.listCapabilityEvents(view.ref).findLast(row => {
    const input = row.event.input;
    if (row.receipt.state === "ignored" || input.kind !== "evidence-collection-recorded" && input.kind !== "evidence-collection-closed") return false;
    return (child.state === "reported") === (input.kind === "evidence-collection-recorded")
      && input.task.taskId === child.taskId && input.reportKey === child.report?.key;
  });
  if (!fact) return;
  const report = store.getEvidence(view.ref, child.report.evidence) as { handback?: TaskHandback } | undefined;
  const text = child.state === "reported" && report?.handback ? `${renderWorkReportPrompt(report.handback)}${roleText.pathA.reviewEvidenceTaskReport[1]}${child.taskId}${roleText.pathA.reviewEvidenceTaskReport[2]}`
    : `${roleText.pathA.reportedEvidenceTaskState[0]}${child.taskId}${roleText.pathA.reportedEvidenceTaskState[1]}${child.state}${roleText.pathA.reportedEvidenceTaskState[2]}`;
  return { child, parent, key: `evidence-b3:${child.taskId}:${fact.event.key}`, text: text + evidenceOperatorInstructions(view) };
}

export async function requestOperationsChild(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection, actorRoleId: string,
  request: DispatchTaskPayload, targetRoleId: string, text: string, source: ActualDispatchSource, isCurrent: () => boolean,
  verifyOwner?: (roleId: string, paths: readonly string[]) => Promise<DurableResult<true>>,
): Promise<DispatchReceipt> {
  const { parent } = operationsTasks(view);
  const reject = (message: string): DispatchReceipt => ({ ok: false, message: `workflow-a11-dispatch-invalid: ${message}` });
  if (view.a11Disposition?.retest && (view.a11Disposition.state === "parked"
    || operationsTasks(view).children.some(task => task.taskId === view.a11Disposition?.childTask.taskId && !task.outcome))) {
    return reject(roleText.pathA.implementationRetestUnfinished);
  }
  const turnId = source.origin.turnId;
  if (!parent || parent.state !== "pending" || actorRoleId !== parent.roleId || source.entry.assignedTaskId !== parent.taskId
    || source.origin.taskId !== parent.taskId || !turnId || !isCurrent()) return reject(roleText.pathA.dispatchNeedsCurrentOperationsTurn);
  const reverifiedProgress = evidenceReverifiedOperationsWake(view, "accepted");
  if (store.listEffects(view.ref, "model-send").some(row => row.state === "succeeded" && workflowTaskEffectMatches(row, parent)
    && (row.intent.key.startsWith("model:a11-wake:") && row.intent.key.includes(evidenceReverifiedWakeSuffix)
      || reverifiedProgress && row.intent.key === "model:" + reverifiedProgress.key)
    && row.result?.result?.turnId === turnId)) return reject(mainT("main.durableWorkflow.evidenceReviewCloseOnly"));
  if (request.moduleId === "acceptance-evidence" && view.evidenceAuditEnabled) {
    return requestEvidenceCollectionFromTurn(store, view, actorRoleId, request, targetRoleId, source, isCurrent);
  }
  if (request.taskKind || request.workflowAction || request.workflowPath || request.reviewTarget || request.resumeController
    || request.stage !== undefined && request.stage !== "A11" || request.workflowId !== undefined && request.workflowId !== view.ref.instanceId
    || request.flowId !== undefined && request.flowId !== parent.flowId || request.reworkOf !== undefined && request.reworkOf !== "A11"
    || request.sideEffect !== undefined && request.sideEffect !== "code") return reject(roleText.pathA.dispatchOnlyApprovedA11);
  if (view.executionContract) return requestExecutionContractWorker(store, view, parent, request, targetRoleId, text, turnId, isCurrent);
  const requestedPaths = request.modulePaths;
  const matchesPaths = (paths: readonly string[]) => !!requestedPaths?.length && new Set(requestedPaths).size === requestedPaths.length
    && JSON.stringify([...requestedPaths].sort()) === JSON.stringify([...paths].sort());
  const candidates = (view.implementationItems ?? []).filter(item => request.moduleId !== undefined ? item.id === request.moduleId
    : view.blockedRoutingEnabled && requestedPaths?.length ? matchesPaths(item.paths) : item.id === targetRoleId);
  if (candidates.length !== 1) return reject(roleText.pathA.implementationOrderNotUnique);
  const item = candidates[0]!;
  const corrected = item.roleId !== targetRoleId;
  if (corrected && (!view.blockedRoutingEnabled || requestedPaths !== undefined && !matchesPaths(item.paths))) {
    return reject(`${roleText.pathA.implementationOrderMismatch[0]}${item.id}${roleText.pathA.implementationOrderMismatch[1]}${item.roleId}${roleText.pathA.implementationOrderMismatch[2]}${item.paths.join("、")}${roleText.pathA.implementationOrderMismatch[3]}`);
  }
  const requestId = request.idempotencyKey ?? durableHash(JSON.stringify([item.id, text, request.reworkOf ?? null]));
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/.test(requestId)) return reject(roleText.pathA.invalidDispatchKey);
  const key = `a11-dispatch:${parent.taskId}:${requestId}`;
  const input = { kind: "implementation-dispatch" as const, roleId: item.roleId, workItemId: item.id,
    ...(corrected ? { requestedRoleId: targetRoleId } : {}),
    requestId, text, rework: request.reworkOf === "A11", ...(request.modulePaths ? { modulePaths: request.modulePaths } : {}) };
  const previous = store.listCapabilityEvents(view.ref).find(row => row.event.key === key);
  if (previous && JSON.stringify(previous.event.input) !== JSON.stringify(input)) return reject(roleText.pathA.dispatchKeyPayloadConflict);
  if (previous && !isCurrent()) return reject(roleText.pathA.operationsTurnChanged);
  if (!previous && view.blockedRoutingEnabled) {
    if (!verifyOwner) return reject(roleText.pathA.approvedWriteScopeUnverified);
    const owner = await verifyOwner(item.roleId, item.paths);
    if (!owner.ok) return { ok: false, message: `${owner.code}: ${owner.message}` };
    if (!isCurrent()) return reject(roleText.pathA.operationsTurnChangedDuringPreflight);
  }
  const saved = previous ? { ok: true as const, value: previous.receipt } : await store.submitCapability(view.ref,
    { ...graphEventAddress(view), flowId: parent.flowId, key,
      source: { roleId: actorRoleId, originId: turnId, parentTaskId: parent.taskId }, input }, isCurrent);
  if (!saved.ok) return { ok: false, message: `${saved.code}: ${saved.message}` };
  if (saved.value.state === "ignored") return reject(saved.value.reason ?? roleText.pathA.actualDispatchRetired);
  const child = store.lookup(view.ref)?.pendingTasks?.find(task => task.bindingKey === key && task.roleId === item.roleId);
  const assigned = corrected ? `${roleText.pathA.assignedImplementationToOwner[0]}${item.id}${roleText.pathA.assignedImplementationToOwner[1]}${item.roleId}` : `${roleText.pathA.assignedImplementationItem[0]}${item.id}`;
  return { ok: true, message: child ? `${assigned}${roleText.pathA.assignmentChildReceipt[1]}${child.taskId}${roleText.pathA.assignmentChildReceipt[2]}`
    : `${assigned}${roleText.pathA.assignmentKeyReceipt[1]}${saved.value.key}${roleText.pathA.assignmentKeyReceipt[2]}` };
}

const executionWorktreeDispatches = new Map<string, Promise<void>>();
const executingContractIntegrations = new Map<string, Promise<DurableResult<DurableFactReceipt | undefined>>>();

export async function integrateExecutionContractWork(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection,
  parentTask: DurableTaskBinding, originId: string, isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt | undefined>> {
  const key = JSON.stringify([view.ref.projectId, view.ref.instanceId, view.stepId, view.attempt]);
  const preceding = executingContractIntegrations.get(key);
  if (preceding) return preceding;
  const pending = applyExecutionContractIntegration(store, view, parentTask, originId, isCurrent);
  executingContractIntegrations.set(key, pending);
  try { return await pending; }
  finally { if (executingContractIntegrations.get(key) === pending) executingContractIntegrations.delete(key); }
}

async function applyExecutionContractIntegration(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection,
  parentTask: DurableTaskBinding, originId: string, isCurrent: () => boolean): Promise<DurableResult<DurableFactReceipt | undefined>> {
  const request = { parentTask, originId };
  const reserved = await store.reserveExecutionContractIntegration(view.ref, request, isCurrent);
  if (!reserved.ok) return reserved;
  if (!reserved.value) return { ok: true, value: undefined };
  const reservation = reserved.value;
  let applied = await integrateExecutionTaskCommits(reservation.plan, isCurrent);
  if (!applied.ok && applied.code === "execution-integration-not-applied" && reservation.plan.reconcileOnly && isCurrent()) {
    applied = await integrateExecutionTaskCommits({ ...reservation.plan, reconcileOnly: false }, isCurrent);
  }
  if (!applied.ok) {
    if (reservation.claim.execute && isCurrent()) await store.failExecutionContractIntegration(view.ref, reservation, applied.message, isCurrent);
    return applied;
  }
  const recorded = await store.settleExecutionContractIntegration(view.ref, { request, reservation, proof: applied.value }, isCurrent);
  if (recorded.ok && recorded.value.state === "pending" && isCurrent()) await store.reconcile();
  return recorded.ok && recorded.value.state === "ignored"
    ? graphFailure("execution-contract-integration-stale", recorded.value.reason ?? mainT("main.durableWorkflow.currentIntegrationNotHandled")) : recorded;
}

export async function integrateClosedContractWork(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection,
  isSelected: () => boolean): Promise<DurableResult<"continue" | "wait" | "settled">> {
  const review = view.executionContract?.review;
  const { parent, children } = operationsTasks(view);
  const { ref, flowId, stepId, attempt } = view;
  const runtime = view.metadata.runtime;
  const continueDispatch = { ok: true as const, value: "continue" as const };
  const wait = { ok: true as const, value: "wait" as const };
  if (!review || view.executionContract?.state !== "ready" || !view.baseline || !parent || parent.state !== "pending" || parent.report
    || !flowId || !isRuntimeKind(runtime) || !isSelected()) return continueDispatch;
  const consumed = () => store.listCapabilityEvents(ref).flatMap(({ event, receipt }) => receipt.state === "consumed"
    && event.stepId === stepId && event.attempt === attempt && event.flowId === flowId ? [event] : []);
  const events = consumed();
  const integrated = new Set(events.flatMap(({ input }) => input.kind === "execution-contract-integrated" && input.contractSha256 === review.contractSha256
    && workflowTaskBindingMatches(input.parentTask, parent.task) ? input.proof.commits.map(commit => `${commit.taskId}:${commit.commitOid}`) : []));
  const workers = children.filter(child => child.contractWorktree?.contractSha256 === review.contractSha256
    && !integrated.has(`${child.taskId}:${child.commitOid}`));
  const waiting = workers.filter(child => child.state === "accepted" && child.outcome === "accepted");
  if (!waiting.length || workers.some(child => child.state === "pending" || child.state === "reported")) return continueDispatch;
  const closes = (events: readonly DurableCapabilityEvent[], tasks: readonly DurablePendingTask[]) => events.filter(({ source, input }) =>
    input.kind === "task-closed" && input.outcome === "accepted" && source.roleId === parent.roleId && source.parentTaskId === parent.taskId
    && tasks.some(task => task.state === "accepted" && task.outcome === "accepted" && task.commitOid && task.report
      && workflowTaskBindingMatches(input.task, task.task) && input.tipOid === task.commitOid && input.reportKey === task.report.key));
  const accepted = closes(events, waiting);
  if (!waiting.every(task => accepted.some(({ input }) => input.kind === "task-closed" && workflowTaskBindingMatches(input.task, task.task)))) return wait;
  const acknowledged = (turnId: string) => store.listEffects(ref, "model-send").some(effect => effect.state === "succeeded"
    && isOperationsParentEffect(effect, parent) && effect.intent.expected?.roleId === parent.roleId
    && effect.intent.expected.runtime === runtime && effect.result?.result?.turnId === turnId);
  const source = accepted.findLast(event => acknowledged(event.source.originId));
  if (!source) return graphFailure("execution-contract-integration-source-unverified", mainT("main.durableWorkflow.integrationDispatchEvidenceMissing"));
  const current = () => {
    if (!isSelected()) return false;
    const live = store.lookup(ref);
    const graph = live && operationsTasks(live);
    return live?.status === "waiting" && live.engine === "healthy" && live.projectRoot === view.projectRoot
      && live.stepId === stepId && live.attempt === attempt && live.flowId === flowId && live.metadata.runtime === runtime
      && live.executionContract?.state === "ready" && live.executionContract.review?.digest === review.digest
      && graph?.parent?.state === "pending" && !graph.parent.report && workflowTaskBindingMatches(graph.parent.task, parent.task)
      && closes(consumed(), graph.children).some(event => event.key === source.key && event.source.originId === source.source.originId)
      && acknowledged(source.source.originId);
  };
  if (!current()) return wait;
  const saved = await integrateExecutionContractWork(store, view, parent.task, source.source.originId, current);
  if (!saved.ok) return saved;
  return saved.value && consumed().some(event => event.key === saved.value?.key) ? { ok: true, value: "settled" } : wait;
}

async function requestExecutionContractWorker(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection,
  parent: DurablePendingTask, request: DispatchTaskPayload, roleId: string, text: string, originId: string,
  isCurrent: () => boolean): Promise<DispatchReceipt> {
  const reject = (code: string, message: string): DispatchReceipt => ({ ok: false, message: `${code}: ${message}` });
  const item = view.implementationItems?.find(item => item.id === request.moduleId && item.roleId === roleId);
  const paths = request.modulePaths;
  if (!item || !paths || paths.length !== item.paths.length || new Set(paths).size !== paths.length
    || !item.paths.every(file => paths.includes(file))) return reject("execution-contract-worker-invalid", mainT("main.durableWorkflow.workerSignedScopeRequired"));
  const input = { parentTask: parent.task, originId, workItemId: item.id, roleId, paths, text, rework: request.reworkOf === "A11" };
  const project = view.projectRoot;
  const perform = (executionWorktreeDispatches.get(project) ?? Promise.resolve()).then(async () => {
    if (!isCurrent()) return reject("execution-contract-worker-stale", mainT("main.durableWorkflow.coordinatorTurnChanged"));
    const dependency = view.executionContract?.review?.generated.workItems.find(row => row.id === item.id);
    if (dependency?.dependsOn.length) {
      const integrated = await integrateExecutionContractWork(store, view, parent.task, originId, isCurrent);
      if (!integrated.ok) return reject(integrated.code, integrated.message);
    }
    const reserved = await store.reserveExecutionContractWorker(view.ref, input, isCurrent);
    if (!reserved.ok) return reject(reserved.code, reserved.message);
    const reservation = reserved.value;
    const prepared = await prepareExecutionTaskWorktree(reservation.worktree, isCurrent);
    if (!prepared.ok) {
      if (reservation.claim.execute && isCurrent()) await store.failExecutionContractWorker(view.ref, reservation, prepared.message, isCurrent);
      return reject(prepared.code, prepared.message);
    }
    const confirmed = await store.confirmExecutionContractWorker(view.ref, { request: input, reservation, binding: prepared.value }, isCurrent);
    if (!confirmed.ok) return reject(confirmed.code, confirmed.message);
    if (confirmed.value.state === "ignored") return reject("execution-contract-worker-stale", confirmed.value.reason ?? mainT("main.durableWorkflow.retiredOrderCannotDispatch"));
    return { ok: true, message: mainT("main.durableWorkflow.reserveIsolatedWorker", { itemId: item.id, taskId: reservation.task.taskId }) };
  });
  const tail = perform.then(() => undefined, () => undefined);
  executionWorktreeDispatches.set(project, tail);
  try { return await perform; }
  finally { if (executionWorktreeDispatches.get(project) === tail) executionWorktreeDispatches.delete(project); }
}

function implementationWorkOrderPrompt(task: DurablePendingTask): string | undefined {
  const order = task.workOrder;
  if (!order || order.task.taskId !== task.taskId || order.task.roleId !== task.roleId || order.workItemId !== task.workItemId
    || order.task.stage !== "A11" || order.task.stageAttempt !== task.attempt || order.task.executionAttempt !== task.task.executionAttempt
    || order.task.parentTaskId !== task.task.parentTaskId || JSON.stringify([...order.paths].sort()) !== JSON.stringify([...(task.modulePaths ?? [])].sort())) return;
  const deferred = order.deferredChecks.map(item => item.id).join("、");
  return [`${roleText.pathA.activeImplementationOrder[0]}${order.workItemId}${roleText.pathA.activeImplementationOrder[1]}${order.digest}${roleText.pathA.activeImplementationOrder[2]}`, implementationWorkOrderText(order),
    order.requirements.some(requirement => requirement.evidence.includes("command-receipt")) ? roleText.pathA.implementationTestCoverageEvidence : "",
    deferred ? `${roleText.pathA.coordinateEvidenceCollection[0]}${deferred}${roleText.pathA.coordinateEvidenceCollection[1]}` : ""].filter(Boolean).join("\n");
}

function implementationRepairPrompt(view: DurableProjection, task: DurablePendingTask): string {
  const repair = view.implementationRepair;
  const order = task.workOrder;
  if (view.status !== "waiting" || view.engine !== "healthy" || !view.workflowOwnedDispatch || !view.blockedRoutingEnabled || !repair || !order
    || task.roleId !== repair.ownerTask.roleId || task.workItemId !== repair.workItemId
    || task.baseOid !== repair.sourceCandidateOid || task.task.stageAttempt !== view.attempt
    || task.task.executionAttempt !== 1 || repair.ownerTask.stage !== "A11"
    || repair.ownerTask.stageAttempt >= view.attempt || !repair.paths.length
    || JSON.stringify([...order.paths].sort()) !== JSON.stringify([...repair.paths].sort())) return "";
  const original = view.pendingTasks?.find(item => item.taskId === repair.ownerTask.taskId && item.roleId === repair.ownerTask.roleId
    && item.workItemId === repair.workItemId && item.stepId === task.stepId && item.attempt === repair.ownerTask.stageAttempt
    && item.task.parentTaskId === repair.ownerTask.parentTaskId && item.task.executionAttempt === repair.ownerTask.executionAttempt
    && item.state === "accepted" && item.workOrder?.digest === repair.workOrderDigest);
  if (!original) return "";
  return [
    "",
    `${roleText.pathA.acceptanceReworkCandidate[0]}${repair.sourceCandidateOid}${roleText.pathA.acceptanceReworkCandidate[1]}${repair.paths.join("、")}${roleText.pathA.acceptanceReworkCandidate[2]}`,
    repair.reason,
    roleText.pathA.repairImplementationWithinScope,
  ].join("\n");
}

export function nextOperationsDelivery(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection, parentBusy: boolean, isolatedTaskId?: string,
): { task: DurablePendingTask; text: string; wake?: { key: string; sourceRoleId: string } } | undefined {
  const { parent, children } = operationsTasks(view);
  if (!parent || parent.state !== "pending") return undefined;
  const assessment = view.assessmentDisposition;
  const evidenceRefresh = assessment?.notified && view.attempt === assessment.task.stageAttempt + 1
    && (assessment.kind === "evidence" || assessment.kind === "scope" && assessment.scopeRevision) ? assessment : undefined;
  const refreshItems = evidenceRefresh ? `\n${roleText.pathA.rerunAssessmentEvidence}${evidenceRefresh.requirements?.join("、") ?? ""}。` : "";
  const active = children.find(child => child.state === "pending" && (view.executionContract
    ? isolatedTaskId ? child.contractWorktree && child.taskId === isolatedTaskId : !child.contractWorktree : true));
  if (isolatedTaskId && !active) return;
  if (active) {
    if (active.evidenceWorkOrder) return { task: active, text: evidenceCollectionPrompt(active, view.evidenceAudit?.reuseOnly) + refreshItems };
    const work = view.blockedRoutingEnabled ? implementationWorkOrderPrompt(active) : active.dispatch.text;
    if (work === undefined) return undefined;
    const resumed = view.a11Disposition;
    if (resumed?.state === "resumed" && resumed.childTask.taskId === active.taskId && active.workOrder?.digest === resumed.workOrderDigest) {
      const original = resumed.retest ? store.getEvidence(view.ref, resumed.childReport.evidence) as { handback?: TaskHandback } | undefined : undefined;
      const receipts = store.listCapabilityEvents(view.ref).flatMap(row => {
        const input = row.event.input;
        if (row.receipt.state === "ignored" || input.kind !== "implementation-self-test" || input.receipt.task.taskId !== active.taskId
          || input.receipt.candidateOid !== resumed.candidateOid || input.receipt.workOrderDigest !== resumed.workOrderDigest
          || resumed.retest && input.receipt.turnId !== original?.handback?.turnId) return [];
        return [`${roleText.pathA.passingRetestReceipt[0]}${row.receipt.key}${roleText.pathA.passingRetestReceipt[1]}${input.receipt.toolCallId}${roleText.pathA.passingRetestReceipt[2]}`];
      });
      if (resumed.retest) return { task: active, wake: { key: a11ResumeKey(resumed.key), sourceRoleId: "application" }, text: [
        `${roleText.pathA.resumeSameCandidateRetest[0]}${active.roleId}${roleText.pathA.resumeSameCandidateRetest[1]}${active.workItemId}${roleText.pathA.resumeSameCandidateRetest[2]}${active.taskId}${roleText.pathA.resumeSameCandidateRetest[3]}${resumed.candidateOid}${roleText.pathA.resumeSameCandidateRetest[4]}`,
        `${roleText.pathA.retestOrderAndCriteria[0]}${resumed.workOrderDigest}${roleText.pathA.retestOrderAndCriteria[1]}${resumed.standard.path}${roleText.pathA.retestOrderAndCriteria[2]}${resumed.standard.sha256}${roleText.pathA.retestOrderAndCriteria[3]}`,
        ...(resumed.isolatedRecovery ? [roleText.pathA.a11IsolatedRetestAuthorized] : []),
        roleText.pathA.a11OriginalRetestOrder,
        ...active.workOrder.requirements.filter(requirement => requirement.capability === "module-shell")
          .map(({ id, behavior }) => JSON.stringify({ id, ...(behavior ? { behavior } : {}) })),
        receipts.length ? `${roleText.pathA.previousSameCandidateRetestReceipts[0]}${receipts.join("\n")}` : roleText.pathA.noPreviousSameCandidateRetestReceipts,
        `${roleText.pathA.missingRetestRequirements[0]}${implementationTestRulesText(resumed.retest.missingRequirements)}`,
        roleText.pathA.executeRetestsReadOnly,
        roleText.pathA.implementationTestCoverageEvidence,
        roleText.pathA.reportActualRetests,
      ].join("\n") };
      const observed = resumed.observation.untrackedPaths?.filter(file => resumed.recovery?.paths.includes(file)) ?? [];
      return { task: active, wake: { key: a11ResumeKey(resumed.key), sourceRoleId: "application" },
        text: [
          `${roleText.pathA.a11IndexReconciled[0]}${active.workItemId}${roleText.pathA.a11IndexReconciled[1]}${active.taskId}${roleText.pathA.a11IndexReconciled[2]}${resumed.candidateOid}${roleText.pathA.a11IndexReconciled[3]}`,
          ...(observed.length ? [`${roleText.pathA.filesNotStaged[0]}${observed.join("、")}${roleText.pathA.filesNotStaged[1]}`] : []),
          receipts.length ? `${roleText.pathA.savedSameCandidateRetestReceipts[0]}${receipts.join("\n")}` : roleText.pathA.retestReceiptUnavailable,
          work,
          roleText.pathA.resubmitImplementationReport,
        ].join("\n") };
    }
    const git = store.taskGitScope(view.ref, active.taskId, active.roleId);
    const duty = git ? view.blockedRoutingEnabled
      ? roleText.pathA.authorizedGitCommit
      : workflowRoleDuty("A11", active.flowId)
      : roleText.pathA.implementationWorkWithoutGitPermission;
    const submit = git ? roleText.pathA.governedGitEnabled : "";
    const approved = view.blockedRoutingEnabled && view.proposalDecision;
    const values = approved ? `${roleText.pathA.approvedProposalDecisions[0]}${JSON.stringify(approved.values)}${roleText.pathA.approvedProposalDecisions[1]}${approved.selectionDigest}${roleText.pathA.approvedProposalDecisions[2]}` : "";
    const isolated = active.contractWorktree ? `\nWorker 任务使用应用核验的独立工作树与分支 ${active.contractWorktree.branch}，基点 ${active.contractWorktree.baseOid}。命令只在本工单工作树执行，按实际工单写域提交。` : "";
    return { task: active, text: `${work}${values}${roleText.pathA.implementationBoundPrompt[2]}${duty}${roleText.pathA.implementationBoundPrompt[3]}${active.modulePaths?.join("、") ?? ""}${roleText.pathA.implementationBoundPrompt[4]}${active.baseOid ?? ""}${roleText.pathA.implementationBoundPrompt[5]}${submit}${implementationRepairPrompt(view, active)}${isolated}` };
  }
  const plan = view.implementationItems?.map(item => {
    const child = children.findLast(child => child.workItemId === item.id);
    const recordedTip = child && store.listEffects(view.ref, "task-commit").findLast(row =>
      row.state === "succeeded" && workflowTaskEffectMatches(row, child))?.result?.result?.oid;
    return `${roleText.pathA.operationsWorkItemRow[0]}${item.id}${roleText.pathA.operationsWorkItemRow[1]}${item.roleId}${roleText.pathA.operationsWorkItemRow[2]}${item.paths.join("、")}${roleText.pathA.operationsWorkItemRow[3]}${child?.state ?? roleText.pathA.awaitingDispatch}${child ? `${roleText.pathA.operationsWorkItemBinding[0]}${child.taskId}${roleText.pathA.operationsWorkItemBinding[1]}${child.commitOid ?? recordedTip ?? roleText.pathA.awaitingCommitVerification}` : ""}`;
  }).join("\n");
  const repair = view.implementationRepair;
  const contractEvents = view.executionContract ? store.listCapabilityEvents(view.ref).filter(row => row.receipt.state === "consumed") : [];
  const candidate = contractEvents.findLast(({ event }) => event.input.kind === "execution-contract-integrated" && event.input.parentTask.taskId === parent.taskId)?.event.input;
  const contractInstructions = view.executionContract ? [
    "按签发的依赖次序派出已就绪的工作项。不同属主且互不冲突的全部就绪项可在同一轮派出。",
    "每次 dispatch_task 指定工作项 ID（moduleId）、原属主和完整字面 modulePaths。",
    JSON.stringify(view.executionContract.review?.generated.workItems.map(({ id, roleId, paths, dependsOn }) => ({ id, roleId, paths, dependsOn }))),
    "收到每份真实回交后用 close_created_task 核对原工单。应用串行整合已核验的提交。提交正式汇总时列工单号、实际提交与已签取证结果。",
    ...(candidate?.kind === "execution-contract-integrated" ? [`已核验整合候选 ${candidate.proof.candidateOid}，整合回执 ${candidate.operationKey}。`] : []),
  ].join("\n") : undefined;
  const instructions = evidenceRefresh ? [roleText.pathA.refreshAssessmentEvidence, refreshItems,
    ...(evidenceRefresh.inherited ?? []).map(entry => `${roleText.pathA.retainAcceptedImplementation[0]}${entry.workItemId}${roleText.pathA.retainAcceptedImplementation[1]}${entry.taskId}${roleText.pathA.retainAcceptedImplementation[2]}${entry.commitOid}${roleText.pathA.retainAcceptedImplementation[3]}`)].join("\n")
    : contractInstructions ?? roleText.pathA.dispatchEachApprovedWorkItem +
    roleText.pathA.closeReportedImplementation +
    (repair ? "" : roleText.pathA.reworkAttemptRequirement) +
    roleText.pathA.completeAllImplementationItems +
    roleText.pathA.implementationGitAndIntegration +
    (view.blockedRoutingEnabled ? roleText.pathA.coordinateModuleSelfTests : "") +
    (view.documentRevisionEnabled
      ? roleText.pathA.requestRevisionForGovernanceBlock
      : roleText.pathA.reportImplementationBlock);
  const repairText = repair ? [`${roleText.pathA.coordinateAcceptancePreparationRework[0]}${repair.sourceCandidateOid}${roleText.pathA.coordinateAcceptancePreparationRework[1]}${repair.reason}`,
    `${roleText.pathA.assignOriginalReworkOwner[0]}${repair.ownerTask.roleId}${roleText.pathA.assignOriginalReworkOwner[1]}${repair.workItemId}${roleText.pathA.assignOriginalReworkOwner[2]}${repair.ownerTask.taskId}${roleText.pathA.assignOriginalReworkOwner[3]}${repair.paths.join("、")}${roleText.pathA.assignOriginalReworkOwner[4]}`,
    ...repair.inherited.map(entry => `${roleText.pathA.retainAcceptedImplementation[0]}${entry.workItemId}${roleText.pathA.retainAcceptedImplementation[1]}${entry.taskId}${roleText.pathA.retainAcceptedImplementation[2]}${entry.commitOid}${roleText.pathA.retainAcceptedImplementation[3]}`),
    roleText.pathA.reviewSingleReworkResult].join("\n") : "";
  const evidenceInstructions = view.evidenceAudit ? evidenceOperatorInstructions(view)
    : view.evidenceAuditEnabled ? roleText.pathA.verifyEvidenceAfterImplementation : "";
  const text = `${parent.dispatch.text}${roleText.pathA.operationsParentPrompt[1]}${view.ref.instanceId}${roleText.pathA.operationsParentPrompt[2]}${parent.flowId}${roleText.pathA.operationsParentPrompt[3]}${plan ?? ""}${roleText.pathA.operationsParentPrompt[4]}${instructions}${repairText}${evidenceInstructions}`;
  const latestClose = contractEvents.findLast(({ event: { input } }) => (input.kind === "task-closed" || input.kind === "evidence-collection-closed")
    && children.some(child => child.taskId === input.task.taskId && child.state === input.outcome))?.event.input;
  const latestClosedTask = latestClose?.kind === "task-closed" || latestClose?.kind === "evidence-collection-closed"
    ? children.find(child => child.taskId === latestClose.task.taskId) : undefined;
  const last = view.executionContract ? children.find(child => child.state === "reported" && child.report &&
    !store.listEffects(view.ref, "model-send").some(effect => effect.intent.key === "model:" + operationsWakeKey(child.taskId, child.report!.key)
      && effect.state !== "not-started")) ?? latestClosedTask ?? children.at(-1)
    : children.at(-1);
  if (!last) return { task: parent, text };
  if (!last.report) return undefined;
  if (last.state === "accepted" || last.state === "rework") {
    if (parentBusy) return undefined;
    const close = store.listCapabilityEvents(view.ref).findLast(row => row.receipt.state !== "ignored" && (row.event.input.kind === "task-closed" || row.event.input.kind === "evidence-collection-closed")
      && row.event.input.task.taskId === last.taskId && row.event.input.outcome === last.state);
    if (!close) return undefined;
    return { task: parent, text: `${roleText.pathA.resumeAfterPriorWorkItem[0]}${last.taskId}${roleText.pathA.resumeAfterPriorWorkItem[1]}${last.state}${roleText.pathA.resumeAfterPriorWorkItem[2]}${text}`,
      wake: { key: `a11-progress:${last.taskId}:${close.event.key}`, sourceRoleId: "application" } };
  }
  if (last.state !== "reported" || last.evidenceWorkOrder && !store.listCapabilityEvents(view.ref).some(row =>
    row.receipt.state !== "ignored" && row.event.input.kind === "evidence-collection-recorded"
      && row.event.input.task.taskId === last.taskId && row.event.input.reportKey === last.report?.key)) return undefined;
  const snapshot = store.getEvidence(view.ref, last.report.evidence) as { handback?: TaskHandback } | undefined;
  if (!snapshot?.handback) return undefined;
  const retest = view.a11Disposition?.childTask.taskId === last.taskId ? view.a11Disposition.retest : undefined;
  const key = operationsWakeKey(last.taskId, last.report.key, retest?.reportReviewGeneration);
  const failure = retest?.failure?.assertionFailure ? `${roleText.pathA.retestFailureEvidence[0]}${retest.failure.toolCallId}${roleText.pathA.retestFailureEvidence[1]}${retest.failure.evidence.sha256}${roleText.pathA.retestFailureEvidence[2]}` : "";
  return { task: parent, text: `${renderWorkReportPrompt(snapshot.handback)}${roleText.pathA.reviewImplementationReport[1]}${last.taskId}${roleText.pathA.reviewImplementationReport[2]}${failure}${roleText.pathA.reviewImplementationReport[3]}${text}`,
    wake: { key, sourceRoleId: last.roleId } };
}

export function workflowTaskEffectMatches(effect: Pick<DurableEffectRecord, "intent">, pending: DurablePendingTask): boolean {
  const { stepId, attempt, task } = effect.intent;
  return stepId === pending.stepId && attempt === pending.attempt && task?.taskId === pending.taskId
    && task.roleId === pending.roleId && workflowTaskBindingMatches(task, pending.task);
}

export async function verifyDesktopWorkerCommit(view: DurableProjection, pending: DurablePendingTask, effect: DurableEffectRecord) {
  const expected = effect.intent.expected;
  if (!expected || !workflowTaskEffectMatches(effect, pending) || expected.head !== pending.baseOid) return;
  const isolated = pending.contractWorktree;
  if (!view.executionContract) return isolated ? undefined : verifyDurableTaskCommit(view.projectRoot, expected);
  if (!isolated || isolated.projectRoot !== view.projectRoot || isolated.taskId !== pending.taskId || isolated.workflowId !== view.ref.instanceId
    || expected.branch !== isolated.branch || expected.worktreeRoot !== isolated.worktreeRoot || expected.indexPath !== isolated.indexPath) return;
  const native = await verifyDurableTaskCommit(isolated.worktreeRoot, expected);
  return native && (await verifyExecutionTaskCommit(isolated, native.oid)).ok ? native : undefined;
}

export function workflowTaskBindingMatches(task: DurableTaskBinding | undefined, expected: DurableTaskBinding): boolean {
  return !!task && task.taskId === expected.taskId && task.roleId === expected.roleId && task.stage === expected.stage
    && task.stageAttempt === expected.stageAttempt && task.executionAttempt === expected.executionAttempt
    && task.parentTaskId === expected.parentTaskId;
}

export function blockedScopeReplyDeliveryCurrent(view: DurableProjection | undefined, intent: DurableEffectIntent): boolean {
  const scope = view?.blockedRouting;
  const reply = scope?.reply;
  const task = reply?.target;
  const decision = scope?.decision;
  if (!view || view.engine !== "healthy" || view.status !== "waiting" || !scope || scope.resumePending || !task || !reply
    || intent.kind !== "model-send" || intent.key !== reply.effectKey || intent.requestId !== reply.requestId
    || intent.snapshotDigest !== reply.digest || intent.stepId !== view.stepId || intent.attempt !== view.attempt
    || scope.binding.requestId !== reply.card.requestId || scope.binding.digest !== reply.card.digest || scope.binding.generation !== reply.card.generation
    || view.flowId !== reply.flowId || view.a11Disposition?.confirmation || view.acceptanceWorkspace?.preparation?.confirmation
    || !workflowTaskBindingMatches(intent.task, task) || intent.expected?.roleId !== task.roleId
    || intent.expected.inputDigest !== durableHash(reply.deliveryText)) return false;
  if (decision && (decision.option !== "wait" || decision.afterReply !== reply.requestId &&
    (decision.requestId !== reply.wait?.requestId || decision.digest !== reply.wait.digest || decision.generation !== reply.wait.generation))) return false;
  if (view.action === "b3-implement-and-accept" && scope.evidenceAuditKey && task.stage === "B3" && task.roleId === "convener"
    && view.task?.parentTaskId === task.taskId && task.parentTaskId === view.ref.instanceId && task.stageAttempt === view.attempt) return true;
  return view.pendingTasks?.some(pending => !pending.outcome && (pending.state === "pending" || pending.state === "reported")
    && pending.flowId === reply.flowId && pending.taskId === task.taskId && pending.roleId === task.roleId
    && workflowTaskEffectMatches({ intent }, pending)) === true;
}

export async function workflowWrittenReviewEvidence(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection, pending: DurablePendingTask,
): Promise<DurableEvidenceRef[]> {
  const kind = pending.capability === "independent-standard" && pending.task.stage === "A12a" ? "criteria"
    : pending.capability === "independent-assessment" && pending.task.stage === "A12b" && pending.reviewWritePath ? "report" : undefined;
  if (!view.workflowOwnedDispatch || !kind
    || pending.flowId !== view.flowId || pending.dispatch.actor !== "application" || pending.dispatch.flowId !== pending.flowId
    || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(pending.flowId)) return [];
  const prefix = `docs/quality/${pending.flowId}-${kind}-v`;
  const writes = new Map<string, Set<string>>();
  for (const effect of store.listEffects(view.ref, "task-write")) {
    if (effect.intent.kind !== "task-write" || effect.state !== "succeeded" || effect.result?.outcome !== "succeeded"
      || effect.result.key !== effect.intent.key || effect.result.token !== effect.token || !workflowTaskEffectMatches(effect, pending)) continue;
    const { paths, contentSha256 } = effect.intent.expected ?? {};
    if (!Array.isArray(paths) || paths.length !== 1 || typeof contentSha256 !== "string" || !/^[a-f0-9]{64}$/.test(contentSha256)) continue;
    const file = paths[0];
    if (!file.startsWith(prefix) || !/^[1-9]\d*\.md$/.test(file.slice(prefix.length)) || pending.reviewWritePath && file !== pending.reviewWritePath) continue;
    const hashes = writes.get(file) ?? new Set<string>();
    hashes.add(contentSha256);
    writes.set(file, hashes);
  }
  if (writes.size !== 1) return [];
  const [file, hashes] = writes.entries().next().value!;
  const fresh = await store.readEvidence(view.projectRoot, file);
  return fresh.ok && fresh.value.path === file && hashes.has(fresh.value.sha256) ? [fresh.value] : [];
}

export async function workflowReviewProof(
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection, stage: "A12a" | "A12b",
  flowId: string, report: TaskHandback, artifacts?: readonly DurableEvidenceRef[], candidateOid?: string,
): Promise<DurableResult<{ outcome: TaskClosedOutcome; documents: DurableEvidenceRef[]; tipOid?: string }>> {
  const prefix = `docs/quality/${flowId}-${stage === "A12a" ? "criteria" : "report"}-v`;
  const artifact = artifacts?.find(item => item.path.startsWith(prefix) && /^[1-9]\d*\.md$/.test(item.path.slice(prefix.length)));
  const fresh = artifact ? await store.readEvidence(view.projectRoot, artifact.path) : undefined;
  if (!artifact || !fresh?.ok || fresh.value.sha256 !== artifact.sha256) {
    return graphFailure("workflow-review-evidence-missing", roleText.pathA.acceptanceFileMissingOrChanged);
  }
  const documents = [artifact];
  if (stage === "A12a") return { ok: true, value: { documents, outcome: report.status === "completed" ? "accepted" : "rejected" } };
  const content = await readFile(path.join(view.projectRoot, artifact.path), "utf8").catch(() => undefined);
  const header = content && durableHash(content) === artifact.sha256 ? /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1] : undefined;
  let verdict: { candidateOid?: unknown; outcome?: unknown } | undefined;
  try { if (header) verdict = parse(header); } catch { /* malformed evidence is a blocked review */ }
  if (candidateOid && verdict?.candidateOid === candidateOid) {
    if (verdict.outcome === "accepted" && report.status === "completed") return { ok: true, value: { documents, outcome: "accepted", tipOid: candidateOid } };
    if (verdict.outcome === "rework" && report.status === "blocked") return { ok: true, value: { documents, outcome: "rework", tipOid: candidateOid } };
    if (report.status !== "completed") return { ok: true, value: { documents, outcome: "rejected" } };
  }
  return graphFailure("workflow-review-candidate-unverified", roleText.pathA.acceptanceHandbackMismatch);
}

const standardClosureMirrors = new Map<string, Promise<void>>();

export async function mirrorStandardWorkflowClosure(view: DurableProjection, task: DurableTaskBinding, outcome: TaskClosedOutcome): Promise<void> {
  const { taskId } = task;
  const key = JSON.stringify([view.projectRoot, view.ref.instanceId, taskId]);
  const pending = standardClosureMirrors.get(key);
  if (pending) return pending;
  const mirror = (async () => {
    const current = (await readTaskState(view.projectRoot)).records.get(taskId);
    const created = current?.created;
    if (!created || current.closed || created.workflowId !== view.ref.instanceId || created.flowId !== view.flowId
      || created.to !== task.roleId || created.stage !== "A12a") return;
    await appendTaskEvent(view.projectRoot, taskEvent("task.closed", {
      taskId, by: created.from === "chief" ? "chief" : "convener", outcome, note: roleText.pathA.closeFromTrustedHandback,
    }));
  })();
  standardClosureMirrors.set(key, mirror);
  try { await mirror; } finally { standardClosureMirrors.delete(key); }
}

export async function closeWorkflowTask(durable: DesktopDurableWorkflow, view: DurableProjection, pending: DurablePendingTask,
  outcome: TaskClosedOutcome, documents?: readonly DurableEvidenceRef[], tipOid?: string) {
  if (!pending.report) return graphFailure("close-report-missing", roleText.pathA.actualRoleReportMissing);
  const store = await durable.store();
  const key = `workflow-close:${pending.taskId}:${pending.report.key}`;
  const saved = await store.submitCapability(view.ref, {
    key, stepId: pending.stepId, attempt: pending.attempt, flowId: pending.flowId,
    source: { roleId: "host", originId: pending.taskId, parentTaskId: view.ref.instanceId },
    input: { kind: "task-closed", task: pending.task, reportKey: pending.report.key, outcome,
      ...(documents?.length ? { documents: [...documents] } : {}), ...(tipOid ? { tipOid } : {}) },
  });
  if (!saved.ok || saved.value.state === "ignored") return saved;
  if (view.standardReworkEnabled && pending.task.stage === "A12a" && outcome === "accepted") {
    let rework = store.lookup(view.ref)?.standardRework;
    if (rework?.task.taskId !== pending.taskId || rework.reportKey !== pending.report.key) {
      const recorded = store.listCapabilityEvents(view.ref).find(row => row.event.key === key)?.event.input;
      rework = recorded?.kind === "standard-rework-recorded" ? recorded.rework : undefined;
    }
    const settledOutcome = rework?.exhausted ? "rejected" : rework ? "rework" : outcome;
    await mirrorStandardWorkflowClosure(view, pending.task, settledOutcome);
  } else if (!(await readTaskState(view.projectRoot)).records.get(pending.taskId)?.closed) {
    await appendTaskEvent(view.projectRoot, taskEvent("task.closed", {
      taskId: pending.taskId, by: "convener", outcome, eventId: key, note: roleText.pathA.closeFromTrustedHandback,
    }));
  }
  return saved;
}

export function graphEventAddress(view: DurableProjection): Pick<DurableCapabilityEvent, "stepId" | "attempt"> {
  return { stepId: view.stepId, attempt: view.attempt };
}

export function graphTaskAddress(view: DurableProjection, taskId?: string): Pick<DurableCapabilityEvent, "stepId" | "attempt"> {
  const pending = view.pendingTasks?.find(task => task.taskId === taskId && task.capability === "independent-standard");
  return pending ? { stepId: pending.stepId, attempt: pending.attempt } : graphEventAddress(view);
}

const cards = {
  "confirm-intent": { kind: "intent-confirm", stage: "A3", operation: "intent-card" },
  "confirm-proposal": { kind: "proposal", stage: "A6", operation: "proposal-card" },
  "confirm-appointment": { kind: "appointment", stage: "A10", operation: "appointment-card" },
} as const;

export function graphCardProfile(view: DurableProjection) {
  return view.schema === 2 && view.action !== undefined && Object.hasOwn(cards, view.action)
    ? cards[view.action as keyof typeof cards] : undefined;
}

export async function runGraphDomain<T>(
  durable: DesktopDurableWorkflow, view: DurableProjection, operation: DurableDomainOperation,
  run: () => Promise<T>, taskId?: string, reconcileEffectKey?: string,
): Promise<DurableResult<T>> {
  if (!view.flowId) return { ok: false, code: "workflow-flow-unavailable", message: "The original workflow flow is unavailable." };
  return (await durable.store()).withDomainOperation(view.ref, {
    ...graphTaskAddress(view, taskId), flowId: view.flowId, operation, ...(taskId ? { taskId } : {}),
    ...(reconcileEffectKey ? { reconcileEffectKey } : {}),
  }, run);
}

export function recoveryDispositionShellDenial(durable: DesktopDurableWorkflow, entry: LiveSession | undefined) {
  const origin = entry?.origins.running;
  if (!entry || !origin || origin.settled) return;
  const delivery = durable.delivery(entry.projectRoot, origin.clientMessageId);
  const task = delivery?.intent.task;
  const key = delivery?.intent.key;
  const evidenceClose = task?.roleId === "convener" && task.stage === "A11" && delivery?.assignmentTaskId === task.taskId
    && delivery.recoveryDispositionKey && (key?.startsWith("model:a11-wake:")
      && (key.endsWith(evidenceReverifiedWakeSuffix + delivery.recoveryDispositionKey)
        || key.includes(":accepted-missing:") && key === "model:" + delivery.recoveryDispositionKey)
      || delivery.recoveryDispositionKey.startsWith("a11-progress:") && key === "model:" + delivery.recoveryDispositionKey);
  if (!delivery?.recoveryDispositionKey || !delivery.selectionId && !evidenceClose || !key || !task || delivery.roleId !== entry.roleId
    || delivery.runtime !== entry.runtime || task.roleId !== entry.roleId
    || task.taskId !== origin.taskId || task.taskId !== entry.assignedTaskId || task.stageAttempt !== delivery.intent.attempt
    || delivery.assignmentTaskId !== undefined && delivery.assignmentTaskId !== task.taskId) return;
  const dispositionReply = task.roleId === "convener" && task.stage === "A11"
    && key.startsWith(BLOCKED_SCOPE_REPLY_MODEL_PREFIX) && delivery.assignmentTaskId === task.taskId;
  const revisionRequest = task.roleId === "convener" && task.stage === "A11"
    && key === "model:a11-scope-revise:" + delivery.recoveryDispositionKey;
  const revisionAuthor = task.roleId === "verifier" && task.stage === "A12a"
    && (key === "model:" + task.taskId || key.startsWith("model:" + evidenceRevisionFormatRetryPrefix)
      && typeof delivery.intent.expected?.revisionFormatRetryOf === "string" || key.startsWith("model:" + evidenceRevisionBehaviorLengthRetryPrefix)
      && typeof delivery.intent.expected?.revisionBehaviorLengthRepairKey === "string"
      || key === documentRevisionCorrectionModelKey(delivery.recoveryDispositionKey)
      && delivery.intent.expected?.revisionCorrectionKey === delivery.recoveryDispositionKey);
  if (!dispositionReply && !revisionRequest && !revisionAuthor && !evidenceClose) return;
  return { kind: "deny" as const, reason: roleText.pathA.recoveredEvidenceDispositionShellDenied, targets: [] };
}

export function graphTurn(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined) {
  return async () => {
    const entry = session();
    const origin = entry?.origins.running;
    if (!entry || !origin?.turnId) return undefined;
    const delivery = durable.delivery(entry.projectRoot, origin.clientMessageId);
    if (!delivery || delivery.roleId !== entry.roleId || delivery.runtime !== entry.runtime
      || delivery.intent.key.startsWith(BLOCKED_SCOPE_REPLY_MODEL_PREFIX)) return undefined;
    const current = () => session() === entry && entry.busy && entry.origins.running === origin && !origin.settled
      && !entry.interactionState.turn.signal.aborted && !entry.interactionState.lifetime.signal.aborted;
    const view = await durable.lookup(delivery.ref);
    if (!view || view.schema !== 2 || view.status !== "waiting" || view.engine !== "healthy" || !current()) return undefined;
    const { stepId, attempt } = delivery.intent;
    const assigned = view.pendingTasks?.some(task => task.stepId === stepId && task.attempt === attempt
      && task.taskId === delivery.intent.task?.taskId && task.capability === "independent-standard");
    if (!assigned && (stepId !== view.stepId || attempt !== view.attempt)) return undefined;
    const source = { roleId: entry.roleId, originId: origin.turnId, ...(origin.taskId ? { parentTaskId: origin.taskId } : {}) };
    return { view, source, current, delivery, entry };
  };
}

export function isA11PackageLockWorker(view: DurableProjection, roleId: string, taskId: string): boolean {
  if (!view.workflowOwnedDispatch || view.status !== "waiting" || view.engine !== "healthy") return false;
  const { parent, children } = operationsTasks(view);
  return parent?.state === "pending" && children.some(task => task.roleId === roleId && task.taskId === taskId
    && task.state === "pending" && task.modulePaths?.includes("package-lock.json"));
}

export function authorizeA11PackageLock(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined): GovernedPackageLockGenerator["authorize"] {
  const liveTurn = graphTurn(durable, session);
  return async signal => {
    const live = await liveTurn();
    const binding = live?.delivery.intent.task;
    if (!live || binding?.stage !== "A11" || binding.roleId !== live.entry.roleId
      || binding.taskId !== live.entry.assignedTaskId || binding.taskId !== live.source.parentTaskId) return undefined;
    const { ref } = live.view;
    const store = await durable.store();
    const isCurrent = () => {
      if (signal?.aborted || !live.current()) return false;
      const now = store.lookup(ref);
      return !!now && now.stepId === live.view.stepId && now.attempt === binding.stageAttempt
        && !(now.a11Disposition?.retest && now.a11Disposition.childTask.taskId === binding.taskId)
        && isA11PackageLockWorker(now, binding.roleId, binding.taskId)
        && store.taskWriteScope(ref, binding.taskId, binding.roleId)?.includes("package-lock.json") === true;
    };
    return isCurrent() ? { isCurrent } : undefined;
  };
}

export function executionContractPlannerTask(view: DurableProjection | undefined, roleId: string, taskId: string | undefined) {
  const plan = view?.executionContract;
  const assigned = plan?.plannerTask;
  if (view?.status !== "waiting" || view.engine !== "healthy" || view.action !== "author-execution-contract"
    || plan?.profile !== EXECUTION_CONTRACT_GOVERNANCE_PROFILE || plan.state !== "planning" || !assigned
    || roleId !== "chief" || assigned.roleId !== roleId || assigned.taskId !== taskId || assigned.stage !== "A5"
    || assigned.parentTaskId !== view.ref.instanceId || assigned.stageAttempt !== view.attempt) return;
  return view.pendingTasks?.find(pending => pending.state === "pending" && pending.capability === "author-execution-contract" && pending.dispatch.actor === "application"
    && pending.stepId === view.stepId && pending.attempt === view.attempt && pending.flowId === view.flowId
    && workflowTaskBindingMatches(pending.task, assigned));
}

export function executionContractCapabilitySnapshot(deps: SessionManagerDeps, projectRoot: string, runtime: RuntimeKind): DurableVerificationCapabilitySnapshot | undefined {
  const listing = deps.getListing(projectRoot);
  if (listing?.governanceRoleProfile !== EXECUTION_CONTRACT_GOVERNANCE_PROFILE
    || !listing.roles.some(role => role.roleId === "verifier" && role.builtIn)) return;
  const shell = runtime !== "demo" && (!!deps.shellGate || !!deps.shellArming && !!deps.shellOperatorChannel);
  return { stage: "A12a", status: [
    { capability: "module-inspection", status: "available", reason: roleText.blocker.moduleInspectionCapability },
    { capability: "module-shell", status: shell ? "available" : "unavailable", reason: shell
      ? roleText.blocker.moduleShellCapability : roleText.blocker.governedShellApprovalUnavailable },
    { capability: "governed-commit", status: shell ? "available" : "unavailable", reason: shell
      ? roleText.blocker.governedCommitCapability : roleText.blocker.governedShellDeliveryUnavailable },
    { capability: "external-execution", status: "unavailable", reason: roleText.blocker.externalExecutionUnverified },
    { capability: "approved-build", status: "unavailable", reason: roleText.blocker.approvedBuildUnverified },
  ] };
}

async function observeContractPaths(projectRoot: string, contract: unknown): Promise<ReadonlySet<string>> {
  const observed = new Set<string>();
  const root = await realpath(projectRoot);
  if (path.relative(projectRoot, root) !== "" || contract === null || typeof contract !== "object") return observed;
  const proposal = contract as Record<string, unknown>;
  const paths = new Set<string>();
  for (const [collection, property] of [["roles", "writePaths"], ["workItems", "paths"], ["acceptance", "paths"]] as const) {
    const rows = proposal[collection];
    if (!Array.isArray(rows)) continue;
    for (const row of rows.slice(0, 128)) {
      const values = row && typeof row === "object" ? (row as Record<string, unknown>)[property] : undefined;
      if (!Array.isArray(values)) continue;
      for (const value of values.slice(0, 24)) {
        if (typeof value === "string" && value.length <= 4096 && value.replace(/\/$/, "").split("/")
          .every(segment => segment !== "." && segment !== ".." && /^[\p{L}\p{M}\p{N}._@+ -]+$/u.test(segment)
            && !/[. ]$/.test(segment) && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment))) paths.add(value);
      }
    }
  }
  const entries = new Map<string, "file" | "directory" | "missing" | "blocked">();
  for (const relative of paths) {
    const segments = relative.replace(/\/$/, "").split("/");
    let target = root;
    for (const [index, name] of segments.entries()) {
      target = path.join(target, name);
      let kind = entries.get(target);
      if (!kind) {
        kind = await lstat(target).then(async stat => {
          if (stat.isSymbolicLink() || path.relative(target, await realpath(target)) !== "") return "blocked";
          return stat.isDirectory() ? "directory" : stat.isFile() && stat.nlink === 1 ? "file" : "blocked";
        }).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? "missing" : "blocked");
        entries.set(target, kind);
      }
      if (kind === "missing" || index === segments.length - 1 && kind === (relative.endsWith("/") ? "directory" : "file")) {
        observed.add(relative);
        break;
      }
      if (kind !== "directory") break;
    }
  }
  return observed;
}

export function graphRolePorts(input: {
  durable: DesktopDurableWorkflow;
  session: () => LiveSession | undefined;
  customer?: DesktopCustomerInputFn;
  isRegistered: () => boolean;
  executeDecision?: ChiefDecisionExecutor;
  executionContractCapabilities?: () => DurableVerificationCapabilitySnapshot | undefined;
}) {
  const get = graphTurn(input.durable, input.session);
  const submitExecutionContract: SubmitExecutionContractFn = async ({ contract }, signal) => {
    const live = await get();
    const stale = () => graphFailure("execution-contract-source-unverified", mainT("main.durableWorkflow.contractPlannerTurnRequired"));
    if (!live || signal?.aborted || !input.isRegistered()) return stale();
    const { view, source, delivery, entry } = live;
    const planner = executionContractPlannerTask(view, entry.roleId, entry.assignedTaskId);
    if (!planner || !view.flowId || source.parentTaskId !== planner.taskId || !workflowTaskBindingMatches(delivery.intent.task, planner.task)) return stale();
    const store = await input.durable.store();
    const current = () => !signal?.aborted && input.isRegistered() && live.current()
      && !!executionContractPlannerTask(store.lookup(view.ref), entry.roleId, entry.assignedTaskId);
    const capabilities = input.executionContractCapabilities?.();
    if (!current() || !capabilities) return stale();
    let submission: unknown, observed: ReadonlySet<string>;
    try {
      submission = structuredClone(contract);
      observed = await observeContractPaths(view.projectRoot, submission);
    } catch { return stale(); }
    if (!current()) return stale();
    const context: ExecutionContractValidationContext = { capabilities, evidenceWriteRoot: `docs/verification/${view.flowId}/`,
      pathAllowed: candidate => observed.has(candidate) };
    const result = await store.submitExecutionContract(view.ref, { task: planner.task, originId: source.originId, contract: submission }, context, current);
    if (result.ok && result.value.state !== "ignored") input.durable.activate();
    return result;
  };
  return {
    submitExecutionContract,
    async validateExecutionContractOperationsReport(report: ReportHandbackPayload, metadata: ReportHandbackMetadata | undefined) {
      if (report.status !== "completed") return;
      const live = await get();
      const parent = live && operationsTasks(live.view).parent;
      const current = () => !!live && input.isRegistered() && live.current();
      if (!live?.view.executionContract || !parent || !current() || parent.taskId !== live.entry.assignedTaskId || parent.taskId !== live.source.parentTaskId
        || parent.roleId !== live.entry.roleId || metadata?.turnId !== live.source.originId)
        return mainT("main.durableWorkflow.implementationSummaryTurnRequired");
      const store = await input.durable.store();
      const integrated = await integrateExecutionContractWork(store, live.view, parent.task, live.source.originId, current);
      if (!integrated.ok) return integrated.message;
      const latest = store.lookup(live.view.ref);
      const tasks = latest && operationsTasks(latest).children;
      const work = latest?.implementationItems;
      const integratedTasks = new Set(store.listCapabilityEvents(live.view.ref).flatMap(({ event, receipt }) =>
        receipt.state === "consumed" && event.input.kind === "execution-contract-integrated" && event.input.parentTask.taskId === parent.taskId
          ? event.input.proof.commits.map(commit => `${commit.taskId}:${commit.commitOid}`) : []));
      if (!current() || !work?.length || !work.every(item => tasks?.some(task => task.workItemId === item.id && task.state === "accepted"
        && task.commitOid && integratedTasks.has(`${task.taskId}:${task.commitOid}`))))
        return mainT("main.durableWorkflow.implementationClosureRequired");
    },
    async workflowDomain<T>(operation: DurableDomainOperation, run: () => Promise<T>): Promise<T> {
      const live = await get();
      if (!live) throw new Error("The current role turn does not own this workflow operation.");
      const result = await runGraphDomain(input.durable, live.view, operation, run, live.source.parentTaskId);
      if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
      return result.value;
    },
    async customerInput(request: CustomerInputRequest, metadata?: CustomerInputMetadata) {
      if (request.cardKind !== "intent-confirm" && request.cardKind !== "proposal" && request.cardKind !== "appointment") return undefined;
      const live = await get();
      if (!live || !input.customer || metadata?.signal?.aborted || metadata?.turnId && metadata.turnId !== live.source.originId) {
        return notPresented("The current role turn does not own this workflow card.");
      }
      return prepareDesktopGraphCard({ durable: input.durable, view: live.view, source: live.source,
        isCurrent: live.current, request, metadata, window: { customer: input.customer, isRegistered: input.isRegistered, executeDecision: input.executeDecision } });
    },
    async activateRoleDocumentsFixed(request: Parameters<FixedActivateRoleDocumentsDep>[0], signal?: AbortSignal) {
      const live = await get();
      if (!live || signal?.aborted || !live.source.parentTaskId || live.source.roleId !== "nominator"
        || live.view.action !== "activate-roles" || request.flowId !== live.view.flowId || request.workflowId !== live.view.ref.instanceId) {
        return graphFailure("workflow-role-activation-forbidden", "Role activation needs the actual assigned personnel task.");
      }
      const { view, source, current } = live;
      const store = await input.durable.store();
      const proposalRequestId = request.proposalDecisionId.startsWith("decision-")
        ? request.proposalDecisionId.slice("decision-".length) : undefined;
      const proposal = store.listCapabilityEvents(view.ref).find(row => row.receipt.state === "consumed"
        && row.event.input.kind === "card-decided" && row.event.input.requestId === proposalRequestId && row.event.input.decision === "approve");
      if (!proposal || !proposalRequestId) return graphFailure("workflow-activation-approval-missing", "Role activation requires the approved proposal.");
      const documents = [request.documents.card, request.documents.boundaryMd, request.documents.boundaryYaml];
      const verified = [];
      for (const document of documents) {
        const evidence = await store.readEvidence(view.projectRoot, document.path);
        if (!evidence.ok || evidence.value.sha256 !== document.sha256) {
          return graphFailure("workflow-activation-document-drift", "An activation document changed.");
        }
        verified.push(evidence.value);
      }
      const key = `role-activation:${view.stepId}:${view.attempt}:${request.targetRoleId}`;
      const claim = await store.claimEffect(view.ref, { ...graphEventAddress(view), key, kind: "role-activation",
        task: live.delivery.intent.task, expected: { roleId: request.targetRoleId, proposalRequestId,
          paths: verified.map(evidence => evidence.path), hashes: verified.map(evidence => evidence.sha256) } });
      if (!claim.ok) return claim;
      const existing = store.listCapabilityEvents(view.ref).find(row => row.event.key === key)?.event.input;
      if (!claim.value.execute && claim.value.state !== "succeeded") {
        return graphFailure("workflow-activation-unverified", "The original activation effect requires verification.");
      }
      if (!current() || signal?.aborted) {
        if (claim.value.execute) await store.settleEffect(view.ref, { key, token: claim.value.token, outcome: "not-started", evidence: "Activation turn stopped before execution." });
        return graphFailure("workflow-role-activation-forbidden", "The actual personnel task stopped before activation.");
      }
      let actual;
      if (claim.value.execute) {
        const { card, boundaryMd, boundaryYaml } = request.documents;
        const run = await runGraphDomain(input.durable, view, "activate-roles", () => activateRoleDocumentsFixed({
          ...request, projectRoot: view.projectRoot, evidenceCollectorRoleId: view.evidenceCollectorRoleId, roster: { ...request.roster, sha256: request.roster.sha256! },
          documents: { card: { ...card, sha256: card.sha256! }, boundaryMd: { ...boundaryMd, sha256: boundaryMd.sha256! },
            boundaryYaml: { ...boundaryYaml, sha256: boundaryYaml.sha256! } },
        }), live.source.parentTaskId);
        actual = run.ok ? run.value : run;
        const settled = await store.settleEffect(view.ref, { key, token: claim.value.token,
          outcome: actual.ok ? "succeeded" : "unknown",
          evidence: actual.ok ? "The original role activation and document receipts were recorded." : actual.message,
          ...(actual.ok ? { result: { activationKey: actual.activationKey, roleId: actual.roleId, rosterSha256: actual.rosterSha256 } } : {}) });
        if (!settled.ok) return settled;
        if (!actual.ok) return actual;
      }
      const saved = await store.submitCapability(view.ref, { ...graphEventAddress(view), key, flowId: request.flowId, source,
        input: { kind: "role-activated", roleId: request.targetRoleId, documents: verified, proposalRequestId } }, current);
      if (!saved.ok) return saved;
      if (saved.value.state === "ignored") return graphFailure("workflow-role-activation-ignored", saved.value.reason ?? "The role activation belongs to a retired step.");
      const activationKey = actual?.activationKey ?? claim.value.result?.result?.activationKey;
      if (typeof activationKey !== "string") return graphFailure("workflow-role-activation-unverified", "The original activation key is unavailable.");
      return { ok: true as const, workflowId: view.ref.instanceId, roleId: request.targetRoleId, activationKey,
        rosterSha256: request.roster.sha256!, replay: !claim.value.execute || !!existing, stageCompleted: saved.value.state === "consumed" };
    },
  };
}

function graphFailure(code: string, message: string) {
  return { ok: false as const, code, message };
}

export async function completeGraphBaseline(
  durable: DesktopDurableWorkflow, live: NonNullable<Awaited<ReturnType<ReturnType<typeof graphTurn>>>>,
  request: CompleteTeamPlanFixedInput, sourceIsCurrent: () => boolean = live.current,
): Promise<CompleteTeamPlanFixedResult> {
  const { view, source, delivery } = live;
  const { ref, projectRoot, flowId } = view;
  const task = delivery.intent.task;
  const forbidden = () => graphFailure("workflow-baseline-forbidden", mainT("main.durableWorkflow.baselineOperationsTurnRequired"));
  if (view.action !== "team-baseline" || projectRoot !== request.projectRoot || !flowId || flowId !== request.flowId || request.workflowId !== ref.instanceId
    || !task || task.stage !== "A9" || task.stageAttempt !== view.attempt || task.roleId !== "convener" || source.roleId !== task.roleId
    || source.parentTaskId !== task.taskId || !sourceIsCurrent() || !request.plan) return forbidden();
  if (request.runId !== undefined || request.baseDigest !== undefined) {
    return graphFailure("baseline-legacy-field-forbidden", mainT("main.durableWorkflow.baselineUnsupportedFields"));
  }
  const store = await durable.store();
  const current = () => {
    const now = store.lookup(ref);
    const assigned = now?.pendingTasks?.filter(row => row.stepId === view.stepId && row.attempt === view.attempt && row.capability === "team-baseline");
    return sourceIsCurrent() && live.current() && now?.status === "waiting" && now.engine === "healthy" && now.action === "team-baseline"
      && now.projectRoot === projectRoot && now.flowId === flowId && now.stepId === view.stepId && now.attempt === view.attempt
      && (assigned?.length ? assigned.some(row => row.state === "pending" && workflowTaskBindingMatches(row.task, task))
        : now.task ? workflowTaskBindingMatches(now.task, task) : !now.workflowOwnedDispatch);
  };
  const initialKey = graphBaselineKey(view);
  const release = acquireProjectGitCriticalSection(projectRoot, initialKey);
  if (!release) return graphFailure("workflow-baseline-busy", mainT("main.durableWorkflow.baselineOperationBusy"));
  try {
    if (!current()) return forbidden();
    const effects = graphBaselineEffects(store, view);
    const started = effects.filter(effect => effect.state !== "not-started");
    if (started.length) {
      const prior = started.length === 1 ? started[0] : undefined;
      const expected = prior?.intent.expected;
      const plan = await store.readEvidence(projectRoot, request.plan.path);
      if (!prior || !expected || !workflowTaskBindingMatches(prior.intent.task, task) || !plan.ok
        || expected.operationId !== request.operationId || expected.planPath !== plan.value.path || expected.planSha256 !== plan.value.sha256
        || request.plan.sha256 !== undefined && request.plan.sha256 !== plan.value.sha256
        || request.plan.version !== undefined && String(request.plan.version) !== expected.planVersion) {
        return graphFailure("workflow-baseline-conflict", mainT("main.durableWorkflow.baselineOperationConflict"));
      }
      return current() ? await executeGraphBaseline(durable, view, prior.intent, prior.token) : forbidden();
    }
    const checked = await store.preflightTeamBaseline(ref, { ...graphEventAddress(view), flowId, task, originId: source.originId,
      operationId: request.operationId, plan: request.plan }, current);
    if (!current()) return forbidden();
    if (!checked.ok) {
      store.block(ref, checked.code, checked.message);
      return checked;
    }
    const { plan } = checked;
    const original = await durableBaselineOrigin(projectRoot, ref.instanceId);
    if (!original.ok) return original;
    const basis = await readBasisLedger(projectRoot);
    if (basis.badLines || basis.errors.length || basis.events.some(event => "workflowId" in event && event.workflowId === ref.instanceId)) return baselineReconciliationRequired();
    const previous = effects.at(-1);
    if (previous && (!graphBaselineNeverStarted(previous, view, task, original.value)
      || previous.intent.expected?.planPath !== plan.path || previous.intent.expected.planVersion !== String(plan.version))) {
      return graphFailure("workflow-baseline-correction-conflict", mainT("main.durableWorkflow.baselineCorrectionConflict"));
    }
    if (!current()) return forbidden();
    const key = previous ? teamBaselineCorrectionKey(previous.intent.key, previous.token, plan) : initialKey;
    const intent: DurableEffectIntent = { ...graphEventAddress(view), key, kind: "baseline", task,
      expected: { ...original.value, workflowId: ref.instanceId, planPath: plan.path, planSha256: plan.sha256,
        planVersion: String(plan.version), operationId: request.operationId, baselineEntry: String(checked.entry),
        originId: source.originId, parentTaskId: task.taskId, branch: taskBranchName(ref.instanceId),
        ...(previous ? { previousBaselineKey: previous.intent.key, previousBaselineToken: previous.token } : {}) } };
    const claim = await store.claimEffect(ref, intent);
    if (!claim.ok) return claim;
    return await executeGraphBaseline(durable, view, intent, claim.value.token, claim.value.execute ? {
      current, documents: [...checked.documents, plan],
    } : undefined);
  } finally {
    release();
  }
}

function graphBaselineKey(view: DurableProjection) {
  return `git:baseline:${view.stepId}:${view.attempt}`;
}

function graphBaselineEffects(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, view: DurableProjection) {
  return store.listEffects(view.ref, "baseline").filter(effect => effect.intent.stepId === view.stepId && effect.intent.attempt === view.attempt);
}

function graphBaselineNeverStarted(effect: DurableEffectRecord, view: DurableProjection, task: DurableTaskBinding, origin: DurableBaselineOrigin): boolean {
  const expected = effect.intent.expected;
  return effect.state === "not-started" && effect.result?.outcome === "not-started" && effect.result.key === effect.intent.key
    && effect.result.token === effect.token && !!expected && expected.workflowId === view.ref.instanceId
    && expected.parentTaskId === task.taskId && expected.branch === taskBranchName(view.ref.instanceId)
    && expected.repositoryBefore === origin.repositoryBefore && expected.mainBefore === origin.mainBefore
    && workflowTaskBindingMatches(effect.intent.task, task);
}

function baselineReconciliationRequired() {
  return graphFailure("workflow-baseline-reconciliation-required", mainT("main.durableWorkflow.baselineReconciliationRequired"));
}

async function recordGraphBaseline(
  durable: DesktopDurableWorkflow, view: DurableProjection, key: string, token: string,
  source: DurableCapabilityEvent["source"], original: DurableBaselineOrigin, result: Extract<CompleteTeamPlanFixedResult, { ok: true }>,
): Promise<DurableResult<DurableFactReceipt>> {
  const store = await durable.store();
  const { ref, projectRoot } = view;
  const actualBasis = (await readBasisLedger(projectRoot)).events.find(event => event.kind === "basis.recorded"
    && event.workflowId === ref.instanceId && event.basisId === result.basisId && event.operationId === result.operationId);
  const repo = actualBasis?.kind === "basis.recorded" ? actualBasis.repo : undefined;
  const actual = await verifyDurableGraphBaseline(projectRoot, ref.instanceId, token, original);
  if (!repo?.baseOid || !actual.ok || actual.value.branch !== repo.branch || actual.value.oid !== repo.baseOid) {
    const message = "The original Git baseline has no matching branch and basis receipt.";
    store.block(ref, "workflow-baseline-reconciliation-required", message);
    return graphFailure("workflow-baseline-reconciliation-required", message);
  }
  const plan = await store.readEvidence(projectRoot, result.plan.path);
  const roster = await loadLatestRoster({ projectRoot, flowId: result.flowId, evidenceCollectorRoleId: view.evidenceCollectorRoleId });
  const docs = result.documents.map(({ path, sha256 }) => ({ path, sha256 }));
  const modules = result.documents.find(document => document.kind === "modules");
  const planText = await readFile(path.join(projectRoot, result.plan.path), "utf8").catch(() => undefined);
  if (!plan.ok || plan.value.sha256 !== result.plan.sha256 || typeof planText !== "string" || durableHash(planText) !== result.plan.sha256 || !roster.ok || !modules) {
    return graphFailure("workflow-baseline-documents-unavailable", "The team plan documents could not be verified.");
  }
  const settings = parseTeamPlan(planText, { flowId: result.flowId, version: result.plan.version,
    modules: { path: modules.path, sha256: modules.sha256 }, roster, rosterFacts: roster.roster });
  if (!settings.ok) return graphFailure("workflow-baseline-plan-invalid", settings.reason);
  const baselineOid = repo.baseOid, branch = repo.branch;
  const settled = await store.settleEffect(ref, { key, token, outcome: "succeeded", evidence: "Verified the actual branch, tip and recorded team-plan basis.",
    result: { branch, oid: baselineOid } });
  if (!settled.ok) return settled;
  const bound = await store.bindRepository(ref, { effectKey: key, baselineOid, branch });
  if (!bound.ok) return bound;
  return store.submitCapability(ref, { ...graphEventAddress(view), key: `baseline-verified:${key}`, flowId: result.flowId, source,
    input: { kind: "baseline-verified", effectKey: key, baselineOid, branch, documents: [...docs, plan.value],
      writeSets: settings.plan.roleRows.map(row => ({ roleId: row.roleId, paths: row.writesets })) } });
}

async function executeGraphBaseline(
  durable: DesktopDurableWorkflow, view: DurableProjection,
  intent: DurableEffectIntent, token: string, fresh?: { current: () => boolean; documents: readonly DurableEvidenceRef[] },
): Promise<CompleteTeamPlanFixedResult> {
  const { projectRoot, flowId, ref } = view;
  const key = intent.key;
  const expected = intent.expected;
  const invalid = baselineReconciliationRequired;
  if (!flowId || !expected) return invalid();
  const { operationId, originId, parentTaskId, repositoryBefore, mainBefore, planPath, planSha256, planVersion } = expected;
  if (typeof operationId !== "string" || typeof originId !== "string" || typeof parentTaskId !== "string"
    || (repositoryBefore !== "existing" && repositoryBefore !== "absent") || typeof mainBefore !== "string"
    || typeof planPath !== "string" || typeof planSha256 !== "string" || typeof planVersion !== "string") return invalid();
  const original = { repositoryBefore, mainBefore } satisfies DurableBaselineOrigin;
  const source = { roleId: "convener", originId, parentTaskId };
  const store = await durable.store();
  let gitStarted = false;
  const fail = async (failure: ReturnType<typeof graphFailure>) => {
    if (fresh) await store.settleEffect(ref, { key, token, outcome: gitStarted ? "unknown" : "not-started", evidence: failure.message });
    store.block(ref, failure.code, failure.message);
    return failure;
  };
  const ledger = await readBasisLedger(projectRoot);
  const previous = graphBaselineEffects(store, view).find(effect => effect.intent.key === key && effect.token === token);
  if (ledger.badLines || ledger.errors.length || !previous || previous.state === "not-started") return fail(invalid());
  const basis = ledger.events.find(event => "workflowId" in event && event.workflowId === ref.instanceId);
  let result: CompleteTeamPlanFixedResult;
  if (basis) {
    if (fresh || basis.kind !== "basis.recorded" || basis.operationId !== operationId || basis.flowId !== flowId
      || basis.teamPlan?.path !== planPath || basis.teamPlan.sha256 !== planSha256 || String(basis.teamPlan.version) !== planVersion) return fail(invalid());
    result = { ok: true, operationId, flowId, workflowId: ref.instanceId, basisId: basis.basisId,
      plan: basis.teamPlan, documents: basis.documents, replay: true, stageCompleted: false };
  } else {
    const matchesOriginal = async () => {
      const actual = await durableBaselineOrigin(projectRoot, ref.instanceId).catch(() => undefined);
      return actual?.ok && actual.value.repositoryBefore === repositoryBefore && actual.value.mainBefore === mainBefore;
    };
    if (!fresh && previous.state === "succeeded") return fail(invalid());
    const proven = await createDurableGraphBaselineGitPort({ projectRoot, workflowId: ref.instanceId, token,
      origin: original, definitionFile: view.definitionSource === "project" ? view.definitionFile : undefined });
    if (!proven.ok) return fail(proven);
    const { ensureRepository } = proven.value;
    const appResult = await runGraphDomain(durable, view, "team-baseline", () => completeTeamPlanFixed({
      projectRoot, flowId, workflowId: ref.instanceId, operationId, actorRoleId: "convener", evidenceCollectorRoleId: view.evidenceCollectorRoleId,
      plan: { path: planPath, sha256: planSha256, version: Number(planVersion) },
      port: { ...proven.value, ensureRepository: async input => {
        if (fresh) {
          const [unchangedGit, currentBasis, ...materials] = await Promise.all([matchesOriginal(), readBasisLedger(projectRoot),
            ...fresh.documents.map(document => store.readEvidence(projectRoot, document.path))] as const);
          if (!fresh.current() || !unchangedGit || currentBasis.badLines || currentBasis.errors.length
            || currentBasis.events.some(event => "workflowId" in event && event.workflowId === ref.instanceId)
            || materials.some((actual, index) => !actual.ok || actual.value.sha256 !== fresh.documents[index]?.sha256)) {
            return graphFailure("workflow-baseline-plan-drift", mainT("main.durableWorkflow.baselinePlanDrift"));
          }
        }
        gitStarted = true;
        return ensureRepository(input);
      } },
    }), parentTaskId, fresh ? undefined : key);
    result = appResult.ok ? appResult.value : appResult;
    if (!result.ok) return fail(result);
  }
  const saved = await recordGraphBaseline(durable, view, key, token, source, original, result);
  return !saved.ok ? saved : saved.value.state === "ignored" ? invalid() : result;
}

export async function resumeGraphBaseline(durable: DesktopDurableWorkflow, view: DurableProjection): Promise<void> {
  if (view.action !== "team-baseline" || view.status !== "waiting" || view.engine !== "healthy") return;
  const store = await durable.store();
  const release = acquireProjectGitCriticalSection(view.projectRoot, graphBaselineKey(view));
  if (!release) return;
  try {
    const current = store.lookup(view.ref);
    if (current?.action !== "team-baseline" || current.status !== "waiting" || current.engine !== "healthy"
      || current.stepId !== view.stepId || current.attempt !== view.attempt) return;
    const started = graphBaselineEffects(store, current).filter(effect => effect.state !== "not-started");
    const previous = started.length === 1 ? started[0] : undefined;
    if (previous) await executeGraphBaseline(durable, current, previous.intent, previous.token);
  } finally {
    release();
  }
}

export async function syncExecutionContractBaseline(durable: DesktopDurableWorkflow, view: DurableProjection,
  isCurrent: () => boolean): Promise<DurableResult<DurableProjection | undefined>> {
  const { ref, projectRoot } = view;
  const store = await durable.store();
  const initial = await store.executionContractBaselinePermit(ref, isCurrent);
  if (!initial.ok) return initial;
  const permit = initial.value;
  const unlock = acquireProjectGitCriticalSection(projectRoot, permit.key);
  if (!unlock) return { ok: true, value: undefined };
  try {
    const prior = store.listEffects(ref, "baseline").find(effect => effect.intent.key === permit.key);
    const priorOrigin = prior?.intent.expected;
    const savedOrigin: DurableBaselineOrigin | undefined = priorOrigin?.repositoryBefore === "absent" || priorOrigin?.repositoryBefore === "existing"
      ? typeof priorOrigin.mainBefore === "string" ? { repositoryBefore: priorOrigin.repositoryBefore, mainBefore: priorOrigin.mainBefore } : undefined
      : undefined;
    const before = prior ? savedOrigin && { ok: true as const, value: savedOrigin } : await durableBaselineOrigin(projectRoot, ref.instanceId);
    if (!before) return baselineReconciliationRequired();
    if (!before.ok) return before;
    const origin = before.value;
    const claim = await store.claimExecutionContractBaseline(ref, { permit, ...origin }, isCurrent);
    if (!claim.ok) return claim;
    const { key, token } = claim.value;
    const verify = () => verifyDurableGraphBaseline(projectRoot, ref.instanceId, token, origin);
    let actual = await verify();
    let gitStarted = false;
    const reject = async (failure: ReturnType<typeof graphFailure>) => {
      if (claim.value.execute && isCurrent()) await store.settleExecutionContractBaseline(ref, { key, token,
        outcome: gitStarted ? "unknown" : "not-started", evidence: failure.message }, isCurrent);
      return failure;
    };
    const fresh = async () => {
      const verified = await store.executionContractBaselinePermit(ref, isCurrent);
      return verified.ok && JSON.stringify(verified.value) === JSON.stringify(permit) && isCurrent();
    };
    if (!actual.ok && claim.value.execute) {
      const port = await createDurableGraphBaselineGitPort({ projectRoot, workflowId: ref.instanceId, token, origin,
        definitionFile: view.definitionSource === "project" ? view.definitionFile : undefined });
      if (!port.ok) return reject(port);
      if (!await fresh()) return reject(graphFailure("execution-contract-baseline-stale", mainT("main.durableWorkflow.baselineBeforeWriteDrift")));
      gitStarted = true;
      const repository = await port.value.ensureRepository({ projectRoot, allowInit: origin.repositoryBefore === "absent" });
      if (!repository.ok) return reject(repository);
      if (!await fresh()) return reject(graphFailure("execution-contract-baseline-stale", mainT("main.durableWorkflow.baselinePreparingDrift")));
      const ignores = await port.value.ensureGitignore({ projectRoot });
      if (!ignores.ok) return reject(ignores);
      const worktree = await port.value.inspectWorktree({ projectRoot });
      if (!worktree.ok) return reject(worktree);
      if (worktree.trackedChanges || worktree.untracked.length) return reject(graphFailure("baseline-repository-dirty",
        mainT("main.durableWorkflow.baselineUncommittedChanges", { tracked: worktree.trackedChanges, untracked: worktree.untracked.length })));
      if (!await fresh()) return reject(graphFailure("execution-contract-baseline-stale", mainT("main.durableWorkflow.baselineBeforeBranchDrift")));
      const branch = await port.value.prepareTaskBranch({ projectRoot, workflowId: ref.instanceId, base: "main", allowReuse: false });
      if (!branch.ok) return reject(branch);
      actual = await verify();
    }
    if (!actual.ok) return reject(actual);
    if (actual.value.branch !== permit.branch) return reject(baselineReconciliationRequired());
    return store.settleExecutionContractBaseline(ref, { key, token, outcome: "succeeded", result: actual.value,
      evidence: "原 Git 端口核对了原操作标记、main 与任务分支的实际提交。" }, isCurrent);
  } finally { unlock(); }
}

export async function syncGraphArchive(durable: DesktopDurableWorkflow, view: DurableProjection): Promise<void> {
  if (view.action !== "archive-acceptance" || !view.flowId || !view.baseline) return;
  const { ref, projectRoot, flowId, baseline } = view;
  const store = await durable.store();
  const rows = store.listCapabilityEvents(ref).filter(row => row.receipt.state === "consumed").map(row => row.event);
  const closes = rows.flatMap(row => row.input.kind === "task-closed" && row.input.outcome === "accepted" ? [row.input] : []);
  const standard = closes.findLast(item => item.task.stage === "A12a");
  const assessment = closes.findLast(item => item.task.stage === "A12b");
  const implementation = view.implementation;
  const candidate = graphImplementationTip(store, view);
  const exactName = (kind: "criteria" | "report", file: string) =>
    file.startsWith(`docs/quality/${flowId}-${kind}-v`) && /-v[1-9]\d*\.md$/.test(file);
  const current = view.evidenceAudit;
  const signed = current?.basis.standard;
  const matchesSigned = (doc: DurableEvidenceRef | undefined) => !!signed && doc?.path === signed.path && doc.sha256 === signed.sha256;
  const originalStandard = view.pendingTasks?.find(task => task.taskId === standard?.task.taskId
    && task.capability === "independent-standard" && task.outcome === "accepted"
    && task.roleId === standard.task.roleId && task.baselineOid === baseline.oid);
  const currentCriteria = current?.state === "audited" && current.basis.candidateOid === candidate && current.basis.branch === baseline.branch
    && current.auditTask?.taskId === assessment?.task.taskId && signed && exactName("criteria", signed.path)
    && matchesSigned(view.verificationPlan?.standard) && originalStandard?.documents?.some(matchesSigned) ? signed : undefined;
  const criteria = view.evidenceAuditEnabled ? currentCriteria : standard?.documents?.find(doc => exactName("criteria", doc.path));
  const report = assessment?.documents?.find(doc => exactName("report", doc.path));
  if (!standard || !criteria || !report || !assessment || typeof candidate !== "string") {
    store.block(ref, "workflow-acceptance-incomplete", "The bound independent standard, accepted implementation and assessment are required.");
    return;
  }
  const reportEvent = rows.find(row => row.key === assessment.reportKey)?.input;
  const snapshot = reportEvent?.kind === "task-report" ? store.getEvidence(ref, reportEvent.evidence) as { handback?: TaskHandback } | undefined : undefined;
  const domainState = await readTaskState(projectRoot);
  const staffDecision = domainState.records.get(assessment.task.taskId)?.closed?.note;
  if (!snapshot?.handback || snapshot.handback.status === "blocked" && !staffDecision?.trim()) {
    store.block(ref, "workflow-acceptance-incomplete", "An explicit assessment report or the recorded light-verification disposition is required.");
    return;
  }
  for (const doc of [criteria, report]) {
    const current = await store.readEvidence(projectRoot, doc.path);
    if (!current.ok || current.value.sha256 !== doc.sha256) {
      store.block(ref, "workflow-acceptance-drift", "A document in the accepted evidence pair changed.");
      return;
    }
  }
  const preview = await previewDurableMerge({ projectRoot, branch: baseline.branch, baselineOid: baseline.oid,
    definitionFile: view.definitionSource === "project" ? view.definitionFile : undefined });
  if (!preview.ok || preview.value.tipOid !== candidate) {
    store.block(ref, "workflow-acceptance-drift", "The working candidate no longer matches the accepted implementation.");
    return;
  }
  const version = /-v([1-9]\d*)\.md$/.exec(report.path)?.[1];
  const archivePath = `docs/acceptance/${flowId}-acceptance-v${version}.md`;
  const acceptedMissingEvidence = current?.acceptedMissingEvidence?.length ? current.acceptedMissingEvidence : undefined;
  const acceptedMissingText = acceptedMissingEvidence ? customerAcceptedMissingEvidenceText(acceptedMissingEvidence) : "";
  const key = `acceptance-archive:${view.stepId}:${view.attempt}`;
  const claim = await store.claimEffect(ref, { ...graphEventAddress(view), key, kind: "acceptance-archive",
    expected: { criteriaPath: criteria.path, criteriaSha256: criteria.sha256, reportPath: report.path, reportSha256: report.sha256,
      archivePath, tipOid: candidate } });
  if (!claim.ok) {
    store.block(ref, claim.code, claim.message);
    return;
  }
  if (claim.value.execute) {
    const result = await runGraphDomain(durable, view, "archive-acceptance", () => archiveAcceptance({
      projectRoot, flowId, workflowId: ref.instanceId, criteriaPath: criteria.path, reportPath: report.path,
      conclusion: acceptedMissingText ? snapshot.handback!.summary + "\n\n" + acceptedMissingText : snapshot.handback!.summary,
      ...(staffDecision ? { staffDecision } : {}),
    }));
    if (!result.ok || !result.value.ok) {
      const failure = result.ok ? result.value : result;
      await store.settleEffect(ref, { key, token: claim.value.token, outcome: "unknown", evidence: failure.ok ? "Unverified archive." : failure.message });
      store.block(ref, "workflow-acceptance-archive-failed", failure.ok ? "Unverified archive." : failure.message);
      return;
    }
  }
  const archive = await store.readEvidence(projectRoot, archivePath);
  const archivedText = archive.ok ? await readFile(path.join(projectRoot, archivePath), "utf8").catch(() => "") : "";
  const metadata = archivedText.split(/^---\s*$/m)[1]?.trim().split(/\r?\n/) ?? [];
  if (!archive.ok || ![`workflowId: ${ref.instanceId}`, `criteria: ${criteria.path}`, `criteriaSha256: ${criteria.sha256}`,
    `report: ${report.path}`, `reportSha256: ${report.sha256}`, `idempotencyKey: acceptance:${ref.instanceId}:${report.sha256}`].every(value => metadata.includes(value))
    || acceptedMissingText && !archivedText.replaceAll("\r\n", "\n").includes(acceptedMissingText.replaceAll("\r\n", "\n"))) {
    store.block(ref, "workflow-acceptance-archive-unverified", "The archive does not match the original verification evidence.");
    return;
  }
  const settled = await store.settleEffect(ref, { key, token: claim.value.token, outcome: "succeeded",
    evidence: "Verified the bound criteria, report and actual archive bytes against the candidate tip.",
    result: { archivePath, archiveSha256: archive.value.sha256, tipOid: candidate } });
  if (!settled.ok) {
    store.block(ref, settled.code, settled.message);
    return;
  }
  const recorded = await store.submitCapability(ref, { ...graphEventAddress(view), key: `archive-verified:${key}`, flowId,
    source: { roleId: "host", originId: key },
    input: { kind: "archive-verified", effectKey: key, criteria, report, archive: archive.value, tipOid: candidate,
      runtimeVerified: false, ...(acceptedMissingEvidence ? { acceptedMissingEvidence } : {}) } });
  if (!recorded.ok) store.block(ref, recorded.code, recorded.message);
}


type CardPayload = {
  request: CustomerInputRequest;
  sourceRequest?: CustomerInputRequest;
  documentRefs: WorkflowDocumentRef[];
  intentId?: string;
  decisionOptions?: Readonly<Record<string, Readonly<Record<string, DurableProposalDecisionValue>>>>;
  decisionQuestions?: ReturnType<typeof proposalDecisionQuestions>;
};

const workflowDecisionT = createTranslator("zh-CN");

function revisionOptions(request: Extract<CustomerInputRequest, { kind: "choice" }>, material: string, t: MainTranslate = mainT) {
  return ["revise", "reject"].map(id => request.options.find(option => option.id === id)
    ?? { id, label: t(id === "revise" ? "main.durableWorkflow.pathA.reviseMaterial" : "main.durableWorkflow.pathA.rejectMaterial", { material }) });
}

function intentRevisionCard(request: Extract<CustomerInputRequest, { kind: "choice" }>, problem: string, t: MainTranslate = mainT) {
  return {
    ...request, multiple: false,
    options: revisionOptions(request, t("main.durableWorkflow.pathA.intentMaterial"), t),
    question: t("main.durableWorkflow.pathA.intentRevisionRequired", { problem }),
  };
}

async function readCardMaterial(projectRoot: string, refs: readonly WorkflowDocumentRef[], kind: "intent" | "proposal"): Promise<string> {
  const doc = refs.find(item => item.kind === kind);
  if (!doc) throw new Error(mainT("main.durableWorkflow.pathA.currentCardMaterialMissing"));
  const bytes = await readFile(path.join(projectRoot, doc.path));
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new Error(mainT("main.durableWorkflow.pathA.cardMaterialChanged"));
  return bytes.toString("utf8");
}

function concreteProposalCard(request: Extract<CustomerInputRequest, { kind: "choice" }>,
  fields: NonNullable<DurableGraphCard["decisionFields"]>, questionGroups: boolean,
  decisionProblem?: string, t: MainTranslate = mainT): {
    request: Extract<CustomerInputRequest, { kind: "choice" }>;
    decisionOptions?: CardPayload["decisionOptions"];
    decisionQuestions?: CardPayload["decisionQuestions"];
  } {
  const revisions = revisionOptions(request, t("main.durableWorkflow.pathA.proposalMaterial"), t);
  if (questionGroups && !decisionProblem && fields.length) {
    const decisionQuestions = proposalDecisionQuestions(fields);
    const approve = request.options.find(option => option.id === "accept")
      ?? { id: "accept", label: t("main.durableWorkflow.pathA.approveDecisionSet") };
    return { request: { ...request, application: true, multiple: true,
      options: [approve, ...revisions, ...decisionQuestions.flatMap(question => question.options)],
      proposalQuestions: decisionQuestions.map(({ id, label, required, options }) => ({
        id, label, required, optionIds: options.map(option => option.id),
      })),
    }, decisionQuestions };
  }
  const decisionOptions = decisionProblem ? {} : proposalDecisionChoices(fields);
  const approvalOptions = Object.entries(decisionOptions).map(([id, values]) => {
    const chosen = fields.flatMap(field => {
      if (!Object.hasOwn(values, field.id)) return [];
      const value = values[field.id];
      const option = field.options.find(item => item.value === value);
      return [`${field.label} ${option?.label ?? value} (${JSON.stringify(value)})${field.defaultValue === value ? t("main.durableWorkflow.pathA.usesProposalDefault") : ""}`];
    });
    const recommended = fields.every(field => !Object.hasOwn(values, field.id) ? !field.required && field.defaultValue === undefined
      : field.defaultValue === values[field.id]);
    const label = fields.flatMap(field => Object.hasOwn(values, field.id)
      ? [field.options.find(option => option.value === values[field.id])!.label] : []).join(" · ");
    return { id, label: label || t("main.durableWorkflow.pathA.approveDecisionSet"), description: chosen.join("。"), ...(recommended ? { recommended: true } : {}) };
  });
  const revisionNotice = decisionProblem ? t("main.durableWorkflow.pathA.proposalRevisionRequired", { problem: decisionProblem }) : undefined;
  const problemDisplay = revisionNotice === undefined ? {} : questionGroups
    ? { question: [request.question, revisionNotice].filter(Boolean).join("\n\n") }
    : { description: revisionNotice };
  return {
    request: { ...request, multiple: false, options: [...approvalOptions, ...revisions], ...problemDisplay },
    decisionOptions,
  };
}

interface GraphCardWindow {
  customer: DesktopCustomerInputFn;
  isRegistered(): boolean;
  executeDecision?: ChiefDecisionExecutor;
}

interface GraphCardPresentation {
  requestId: string;
  controller: AbortController;
  outcome: Promise<CustomerInputOutcome | null | undefined>;
}

const presentations = new WeakMap<DesktopDurableWorkflow, Map<string, GraphCardPresentation>>();

export function closeDesktopGraphCard(durable: DesktopDurableWorkflow, projectRoot: string): void {
  const byProject = presentations.get(durable);
  const presentation = byProject?.get(projectRoot);
  if (presentation) {
    byProject?.delete(projectRoot);
    presentation.controller.abort();
  }
}

export async function presentExecutionContractReview(durable: DesktopDurableWorkflow, view: DurableProjection, window: GraphCardWindow): Promise<boolean> {
  const state = view.executionContract;
  const review = state?.review;
  if (view.action !== "confirm-execution-contract" || state?.profile !== EXECUTION_CONTRACT_GOVERNANCE_PROFILE
    || state.state !== "awaiting-approval" || !review || !window.isRegistered()) return false;
  const { ref, projectRoot } = view;
  const store = await durable.store();
  let projectCards = presentations.get(durable);
  if (!projectCards) { projectCards = new Map(); presentations.set(durable, projectCards); }
  const existing = projectCards.get(projectRoot);
  if (existing?.requestId === review.requestId) return true;
  closeDesktopGraphCard(durable, projectRoot);
  const controller = new AbortController();
  const current = () => {
    if (!window.isRegistered() || controller.signal.aborted) return false;
    const live = store.lookup(ref);
    const actual = live?.executionContract;
    return live?.projectRoot === projectRoot && live.action === view.action && live.status === "waiting" && live.engine === "healthy"
      && live.stepId === view.stepId && live.attempt === view.attempt && actual?.profile === state.profile && actual.state === "awaiting-approval"
      && actual.requirement.inputId === state.requirement.inputId && actual.requirement.digest === state.requirement.digest
      && actual.review?.requestId === review.requestId && actual.review.digest === review.digest && actual.review.generation === review.generation
      && actual.review.contractSha256 === review.contractSha256 && actual.review.artifact.path === review.artifact.path
      && actual.review.artifact.sha256 === review.artifact.sha256;
  };
  if (!current()) return false;
  const { contract, generated } = review;
  const request: CustomerInputRequest = {
    kind: "choice", application: true, cardKind: EXECUTION_CONTRACT_CARD_KIND, sourceRoleId: "application", flowId: view.flowId,
    title: mainT("main.durableWorkflow.signExecutionContract"), question: mainT("main.durableWorkflow.approveExecutionContractQuestion"),
    options: EXECUTION_CONTRACT_OPTIONS.map((id, index) => ({ id, label: [mainT("main.durableWorkflow.approveExecutionContract"), mainT("main.durableWorkflow.reviseExecutionContract"), mainT("main.durableWorkflow.rejectExecutionContract")][index]! })),
    preview: [
      mainT("main.durableWorkflow.executionContractProject", { project: projectRoot }), mainT("main.durableWorkflow.executionContractOriginalInput", { inputId: state.requirement.inputId, digest: state.requirement.digest }), state.requirement.text,
      mainT("main.durableWorkflow.executionContractSignedVersion", { generation: review.generation, digest: review.contractSha256 }), JSON.stringify(contract, null, 2),
      mainT("main.durableWorkflow.executionContractRoleFiles"), JSON.stringify(generated.roles.map(role => ({ roleId: role.roleId,
        documents: role.documents.map(({ path, sha256 }) => ({ path, sha256 })) })), null, 2),
      mainT("main.durableWorkflow.executionContractEvidenceCapabilities"), JSON.stringify(state.capabilities?.status ?? [], null, 2),
    ].join("\n\n"),
  };
  const isRuntime = isRuntimeKind(state.requirement.runtime);
  let accepted: { decision: string; feedback?: string; key: string } | undefined;
  const outcome = Promise.resolve(window.customer(request, {
    roleId: "chief", projectRoot, ...(isRuntime ? { runtime: state.requirement.runtime as RuntimeKind } : {}),
    requestId: review.requestId, sessionSignal: controller.signal, governanceModel: "trio",
    durableDecision: { cardKind: EXECUTION_CONTRACT_CARD_KIND, generation: review.generation, ...(window.executeDecision ? { host: {
      execute: window.executeDecision,
      prepare: async () => {
        if (!current()) throw new Error(mainT("main.durableWorkflow.executionContractReviewStale"));
        return { baseDigest: review.digest, isCurrent: async () => current(), context: request.preview!,
          evidenceRefs: [{ ...review.artifact, snapshotId: review.digest }] };
      },
    } } : {}) },
    persistWorkflowDecision: async (answer, delegated, isMainFrameCurrent) => {
      const sourceCurrent = () => window.isRegistered() && (delegated ? delegated.isCurrent() : isMainFrameCurrent?.() === true);
      const selected = answer.kind === "choice" && answer.selected.length === 1 ? answer.selected[0] : undefined;
      const decision = selected === EXECUTION_CONTRACT_OPTIONS[0] ? "approve" : selected === EXECUTION_CONTRACT_OPTIONS[1] ? "revise"
        : selected === EXECUTION_CONTRACT_OPTIONS[2] ? "reject" : undefined;
      const feedback = answer.kind === "choice" ? answer.replyText : undefined;
      if (!sourceCurrent() || !decision || feedback !== undefined && (decision !== "revise" || delegated)) return staleCard(mainT("main.durableWorkflow.executionContractReviewCurrentProject"));
      if (accepted && !delegated && accepted.decision === decision && accepted.feedback === feedback) return { ok: true, decisionId: accepted.key };
      const allowed = () => current() && sourceCurrent();
      if (!allowed()) return staleCard(mainT("main.durableWorkflow.executionContractReviewStale"));
      const provenance = durableDecisionProvenance(review.generation, delegated);
      const saved = await store.decideExecutionContract(ref, { requestId: review.requestId, digest: review.digest, generation: review.generation,
        decision, authority: provenance.source, provenance, ...(feedback === undefined ? {} : { feedback }) }, allowed);
      if (!saved.ok) return { ok: false, stale: !allowed(), message: saved.message };
      if (saved.value.state === "ignored") return staleCard(saved.value.reason ?? mainT("main.durableWorkflow.executionContractDecisionNotAccepted"));
      accepted = { decision, feedback, key: saved.value.key };
      durable.activate();
      return { ok: true, decisionId: accepted.key };
    },
  }));
  const presentation = { requestId: review.requestId, controller, outcome };
  projectCards.set(projectRoot, presentation);
  void outcome.catch(() => undefined).finally(() => { if (projectCards.get(projectRoot) === presentation) projectCards.delete(projectRoot); });
  return true;
}

function staleCard(message: string) {
  return { ok: false as const, stale: true, message };
}

function notPresented(reason: string): CustomerInputOutcome {
  return { outcome: "declined", notPresented: true, reason };
}

export async function prepareDesktopGraphCard(input: {
  durable: DesktopDurableWorkflow;
  view: DurableProjection;
  request: CustomerInputRequest;
  metadata?: CustomerInputMetadata;
  source: DurableCapabilityEvent["source"];
  window: GraphCardWindow;
  isCurrent: () => boolean;
}): Promise<CustomerInputOutcome | null | undefined> {
  const { durable, view, source, window } = input;
  const profile = graphCardProfile(view);
  const flowId = view.flowId;
  const store = await durable.store();
  if (!profile || source.roleId !== "chief" || profile.kind !== input.request.cardKind || !flowId
    || (input.request.flowId ?? input.metadata?.flowId) !== flowId || !input.isCurrent() || !window.isRegistered()
    || input.request.kind === "choice" && input.request.proposalQuestions !== undefined) {
    return notPresented("The current role turn does not own this customer card.");
  }
  const previous = graphCardRows(store, view).at(-1)?.event.input;
  if (previous?.kind === "card-prepared" && graphCardDecision(store, view, previous.card)) {
    return notPresented("The workflow already recorded the decision for this request.");
  }
  let request = input.request;
  let intentId: string | undefined;
  let refs: WorkflowDocumentRef[] = [];
  if (profile.kind === "intent-confirm") {
    const run = await runGraphDomain(durable, view, profile.operation,
      () => prepareIntent({ projectRoot: view.projectRoot, flowId, workflowId: view.ref.instanceId }));
    if (!run.ok) return notPresented(run.message);
    if (!run.value.ok) return notPresented(run.value.message);
    const prepared = run.value;
    refs = prepared.documentRefs;
    intentId = prepared.intentId;
    if (!intentId || (input.metadata?.intentId !== undefined && input.metadata.intentId !== intentId)) {
      return notPresented("The bound intent entry must exist before the card is presented.");
    }
    const entry = await store.readEvidence(view.projectRoot, `docs/intents/${intentId}.md`);
    if (!entry.ok) return notPresented(entry.message);
    refs = [...refs, { kind: "intent-entry", ...entry.value }];
  } else {
    const roster = await loadLatestRoster({ projectRoot: view.projectRoot, flowId, evidenceCollectorRoleId: view.evidenceCollectorRoleId });
    if (!roster.ok) return notPresented(roster.reason);
    const rosterRef = { kind: "roster", path: roster.path, sha256: roster.sha256, version: roster.version };
    if (profile.kind === "appointment") {
      const offered = request.kind === "choice" ? request.options : [];
      if (request.kind !== "choice" || request.multiple !== true
        || offered.length !== roster.roster.roles.length
        || roster.roster.roles.some(role => !offered.some(option => option.id === role.id))) {
        return notPresented("Appointment choices must match the current approved roster.");
      }
      request = { ...request, options: roster.roster.roles.map(role => ({ id: role.id, label: role.displayName, recommended: true })) };
      refs = [rosterRef];
      const events = store.listCapabilityEvents(view.ref).filter(row => row.receipt.state === "consumed");
      const approved = events.findLast(row => row.event.input.kind === "card-prepared" && row.event.input.card.cardKind === "proposal"
        && row.event.input.card.documents.some(doc => doc.path === rosterRef.path && doc.sha256 === rosterRef.sha256)
        && graphCardDecision(store, view, row.event.input.card)?.input.decision === "approve")?.event.input;
      if (approved?.kind !== "card-prepared") return notPresented("Appointment requires the current approved roster.");
      for (const role of roster.roster.roles) {
        const activation = events.findLast(row => row.event.input.kind === "role-activated"
          && row.event.input.roleId === role.id && row.event.input.proposalRequestId === approved.card.requestId)?.event.input;
        if (activation?.kind !== "role-activated") return notPresented(`Role ${role.id} has no matching activation.`);
        for (const evidence of activation.documents) {
          const actual = await store.readEvidence(view.projectRoot, evidence.path);
          if (!actual.ok || actual.value.sha256 !== evidence.sha256) return notPresented(`Role ${role.id} changed after activation.`);
          refs.push({ kind: "role-activation", ...evidence });
        }
      }
    } else {
      const approved = store.listCapabilityEvents(view.ref).find(row => row.receipt.state === "consumed"
        && row.event.input.kind === "card-prepared" && row.event.input.card.cardKind === "intent-confirm"
        && row.event.input.card.documents.some(doc => doc.path === roster.roster.intent)
        && graphCardDecision(store, view, row.event.input.card)?.input.decision === "approve");
      const approvedIntent = approved?.event.input.kind === "card-prepared"
        ? approved.event.input.card.documents.find(doc => doc.path === roster.roster.intent) : undefined;
      if (!approvedIntent) return notPresented("The proposal requires the approved version of the intent.");
      const latestModules = await latestVersionedDoc(view.projectRoot, "docs/proposals", flowId, "modules");
      const modules = roster.roster.modulesDoc ?? (latestModules && `docs/proposals/${latestModules.name}`);
      if (!modules) return notPresented("The approved roster has no matching module document.");
      for (const [kind, file] of [["intent", roster.roster.intent], ["proposal", roster.roster.proposal],
        ["modules", modules], ["roster", roster.path], ["architecture", roster.roster.architecture]] as const) {
        const evidence = await store.readEvidence(view.projectRoot, file);
        if (!evidence.ok) return notPresented(evidence.message);
        if (kind === "intent" && evidence.value.sha256 !== approvedIntent.sha256) return notPresented("The approved intent changed after confirmation.");
        refs.push({ kind, ...evidence.value, version: Number(/-v(\d+)\.md$/.exec(file)?.[1]) });
      }
    }
  }
  const provided = request.kind === "choice" ? request.options.map(option => option.id) : [];
  const allowed = profile.kind === "intent-confirm" ? ["confirm", "revise", "reject"]
    : profile.kind === "proposal" ? ["accept", "revise", "reject"] : provided;
  if (request.kind !== "choice" || provided.length === 0 || new Set(provided).size !== provided.length
    || profile.kind !== "appointment" && (request.multiple === true || provided.some(id => !allowed.includes(id)))) {
    return notPresented("The choices do not match the current workflow card.");
  }
  let decisionFields: DurableGraphCard["decisionFields"];
  let proposalDecisionMode: DurableGraphCard["proposalDecisionMode"];
  let decisionProblem: string | undefined;
  let decisionOptions: CardPayload["decisionOptions"];
  let decisionQuestions: CardPayload["decisionQuestions"];
  const questionGroups = view.proposalQuestionGroupsEnabled === true;
  const sourceRequest = request;
  let cardRequest = sourceRequest;
  if (profile.kind === "intent-confirm") {
    try {
      const parsed = parseIntentDecisionRequirements(await readCardMaterial(view.projectRoot, refs, "intent"));
      if (!parsed.ok) {
        decisionProblem = parsed.message;
        cardRequest = intentRevisionCard(sourceRequest, decisionProblem);
      }
    } catch (error) {
      return notPresented(error instanceof Error ? error.message : mainT("main.durableWorkflow.pathA.intentDecisionRequirementsUnreadable"));
    }
  } else if (profile.kind === "proposal") {
    try {
      const [proposalText, intentText] = await Promise.all([
        readCardMaterial(view.projectRoot, refs, "proposal"), readCardMaterial(view.projectRoot, refs, "intent"),
      ]);
      const parsed = parseProposalDecisionFields(proposalText, intentText, { questionGroups });
      if (!parsed.ok) {
        decisionProblem = parsed.message;
        decisionFields = [];
      } else if (parsed.value.length) {
        if (questionGroups && !provided.includes("accept")) return notPresented("The proposal request is missing its approval action.");
        decisionFields = parsed.value;
        if (questionGroups) proposalDecisionMode = "question-groups";
      }
    } catch (error) {
      return notPresented(error instanceof Error ? error.message : "Cannot read the current proposal decisions.");
    }
    if (decisionFields) ({ request: cardRequest, decisionOptions, decisionQuestions } =
      concreteProposalCard(sourceRequest, decisionFields, questionGroups, decisionProblem));
  }
  const options = cardRequest.options.map(option => option.id);
  const address = graphEventAddress(view);
  const documents = refs.map(({ path, sha256 }) => ({ path, sha256 }));
  const payload: CardPayload = { request: cardRequest, documentRefs: refs, ...(intentId ? { intentId } : {}),
    ...(decisionOptions ? { decisionOptions } : {}), ...(decisionQuestions ? { decisionQuestions } : {}),
    ...(decisionOptions || decisionQuestions || decisionProblem ? { sourceRequest } : {}) };
  const decisionBinding = { ...(decisionFields ? { decisionFields } : {}), ...(decisionProblem ? { decisionProblem } : {}),
    ...(proposalDecisionMode ? { proposalDecisionMode } : {}) };
  const digestFor = (body: CardPayload) => store.graphCardDigest(view.ref, {
    ...address, cardKind: profile.kind, documents, options, payload: body, ...decisionBinding,
  });
  const digest = digestFor(payload);
  const last = graphCardRows(store, view).at(-1)?.event.input;
  if (last?.kind === "card-prepared") {
    if (graphCardDecision(store, view, last.card)) return notPresented("This workflow card is already decided.");
    if (last.card.digest === digest) return presentDesktopGraphCard(durable, view, last.card, source, window);
    if (decisionFields || decisionProblem) {
      // An unchanged request can be retried after a locale switch. Match the original full digest
      // before reusing its pending card, including the original visible text and generation.
      const alternateT = mainLocale() === "en-US" ? workflowDecisionT : createTranslator("en-US");
      const alternateRequest = profile.kind === "proposal" && decisionFields
        ? concreteProposalCard(sourceRequest, decisionFields, questionGroups, decisionProblem, alternateT).request
        : profile.kind === "intent-confirm" && decisionProblem
          ? intentRevisionCard(sourceRequest, decisionProblem, alternateT) : undefined;
      if (alternateRequest && last.card.digest === digestFor({ ...payload, request: alternateRequest })) {
        return presentDesktopGraphCard(durable, view, last.card, source, window);
      }
    }
  }
  if (!input.isCurrent() || !window.isRegistered()) return notPresented("The originating role turn changed while the card was prepared.");
  const generation = last?.kind === "card-prepared" ? last.card.generation + 1 : 1;
  const card: DurableGraphCard = { requestId: `dw-card:${digest}:${generation}`, digest, generation,
    cardKind: profile.kind, documents, options, payload, ...decisionBinding };
  const saved = await store.submitCapability(view.ref, { ...address, key: `card-prepared:${card.requestId}`, flowId, source,
    input: { kind: "card-prepared", card } }, () => input.isCurrent() && window.isRegistered());
  if (!saved.ok || saved.value.state === "ignored") return notPresented(saved.ok ? saved.value.reason ?? "The card was retired." : saved.message);
  return presentDesktopGraphCard(durable, view, card, source, window);
}

type DesktopStore = Awaited<ReturnType<DesktopDurableWorkflow["store"]>>;

function graphCardRows(store: DesktopStore, view: DurableProjection) {
  return store.listCapabilityEvents(view.ref).filter(row => row.event.stepId === view.stepId && row.event.attempt === view.attempt
    && row.event.input.kind === "card-prepared" && row.receipt.state !== "ignored");
}

function graphCardDecision(store: DesktopStore, view: DurableProjection, card: DurableGraphCard) {
  const event = store.listCapabilityEvents(view.ref).find(row => row.event.input.kind === "card-decided"
    && row.event.input.requestId === card.requestId && row.event.input.digest === card.digest && row.receipt.state !== "ignored")?.event;
  return event?.input.kind === "card-decided" ? { ...event, input: event.input } : undefined;
}

function sameCardSelection(recorded: readonly string[] | undefined, selected: readonly string[]): boolean {
  return recorded?.length === selected.length && recorded.every((id, index) => id === selected[index]);
}

export async function resumeDesktopGraphCard(
  durable: DesktopDurableWorkflow, view: DurableProjection, window: GraphCardWindow,
): Promise<boolean> {
  const store = await durable.store();
  if (!window.isRegistered()) return true;
  const last = graphCardRows(store, view).at(-1);
  if (last?.event.input.kind !== "card-prepared") return false;
  const card = last.event.input.card;
  const decision = graphCardDecision(store, view, card);
  if (card.cardKind === "intent-confirm" && decision?.input.decision === "approve" && decision.input.provenance) {
    const { requestId, digest, generation } = card;
    const result = await store.completeIntentDecision(view.ref, { requestId, digest, generation }, window.isRegistered);
    if (!result.ok && window.isRegistered()) store.block(view.ref, result.code, result.message);
  }
  if (!decision) {
    const payload = card.payload as CardPayload | undefined;
    let refresh = false;
    for (const document of card.documents) {
      const current = await store.readEvidence(view.projectRoot, document.path);
      if (!current.ok || current.value.sha256 !== document.sha256) {
        refresh = true;
        break;
      }
    }
    if (!refresh && card.cardKind === "intent-confirm" && !card.decisionProblem && payload) {
      try {
        refresh = !parseIntentDecisionRequirements(await readCardMaterial(view.projectRoot, payload.documentRefs, "intent")).ok;
      } catch {
        refresh = true;
      }
    }
    if (refresh) {
      closeDesktopGraphCard(durable, view.projectRoot);
      if (payload) {
        void prepareDesktopGraphCard({ durable, view, request: payload.sourceRequest ?? payload.request,
          source: last.event.source, window, isCurrent: window.isRegistered }).then(result => {
          if (result?.outcome === "declined" && result.notPresented) store.block(view.ref, "workflow-card-evidence-drift", result.reason ?? "The customer card is waiting for valid current documents.");
        }).catch(() => undefined);
      }
    } else void presentDesktopGraphCard(durable, view, card, last.event.source, window).catch(() => undefined);
  }
  return true;
}

function presentDesktopGraphCard(
  durable: DesktopDurableWorkflow, view: DurableProjection, card: DurableGraphCard,
  source: DurableCapabilityEvent["source"], window: GraphCardWindow,
): Promise<CustomerInputOutcome | null | undefined> {
  const { projectRoot } = view;
  let byProject = presentations.get(durable);
  if (!byProject) {
    byProject = new Map();
    presentations.set(durable, byProject);
  }
  const previous = byProject.get(projectRoot);
  if (previous?.requestId === card.requestId) return previous.outcome;
  previous?.controller.abort();
  const controller = new AbortController();
  const outcome = openDesktopGraphCard(durable, view, card, source, window, controller.signal).finally(() => {
    if (byProject.get(projectRoot)?.controller === controller) byProject.delete(projectRoot);
  });
  byProject.set(projectRoot, { requestId: card.requestId, controller, outcome });
  return outcome;
}

async function openDesktopGraphCard(
  durable: DesktopDurableWorkflow, view: DurableProjection, card: DurableGraphCard,
  source: DurableCapabilityEvent["source"], window: GraphCardWindow, signal: AbortSignal,
): Promise<CustomerInputOutcome | null | undefined> {
  const profile = graphCardProfile(view);
  const payload = card.payload as CardPayload | undefined;
  const flowId = view.flowId;
  if (!profile || !payload || !flowId || card.cardKind !== profile.kind) return notPresented("The stored workflow card is incomplete.");
  const { request } = payload;
  const grouped = card.proposalDecisionMode === "question-groups";
  const questions = grouped && request.kind === "choice" ? request.proposalQuestions : undefined;
  if (grouped && (!questions?.length || !card.decisionFields?.length || !payload.decisionQuestions?.length)) {
    return notPresented("The stored proposal questions are incomplete.");
  }
  const store = await durable.store();
  const decisionId = `decision-${card.requestId}`;
  const { projectRoot, ref } = view;
  const identity = { requestId: card.requestId, cardKind: card.cardKind, workflowId: ref.instanceId,
    stage: profile.stage, documentRefs: payload.documentRefs, ...(payload.intentId ? { intentId: payload.intentId } : {}) };
  const present = () => !signal.aborted && window.isRegistered();
  const persist: PersistDurableCustomerAnswer = async (answer, delegated, isMainFrameCurrent) => {
    const currentAuthority = () => present() && (delegated ? delegated.isCurrent() : isMainFrameCurrent?.() === true);
    if (!currentAuthority()) return staleCard("The workflow card's project or delegation is no longer current in this window.");
    const rawSelection = answer.kind === "choice" ? answer.selected : [];
    const selected = questions ? normalizeProposalQuestionSelection(questions, rawSelection) : [...rawSelection].sort();
    if (!selected || questions && delegated
      && (delegated.source.disposition !== "select" || !sameCardSelection(delegated.source.selected, selected))) {
      return { ok: false as const, message: roleText.pathA.proposalDecisionReceiptUnverified };
    }
    const choice = delegated?.source.disposition === "revise" || delegated?.source.disposition === "reject" ? delegated.source.disposition
      : answer.kind === "confirm" ? answer.confirmed ? "confirm" : "reject" : selected[0];
    let decisionValues = choice && Object.hasOwn(payload.decisionOptions ?? {}, choice) ? payload.decisionOptions?.[choice] : undefined;
    if (questions && choice === "accept" && card.decisionFields) {
      const answers = proposalDecisionAnswers(card.decisionFields, selected);
      if (!answers.ok) return { ok: false as const, message: answers.message };
      decisionValues = answers.value;
    }
    const decision = choice === "revise" ? "revise" : choice === "reject" ? "reject"
      : decisionValues || profile.kind === "appointment" || choice === "confirm" || choice === "accept" ? "approve" : "reject";
    if (choice !== "revise" && choice !== "reject") {
      if (card.decisionProblem) return staleCard(card.decisionProblem);
      if (card.decisionFields && !decisionValues) return staleCard(mainT("main.durableWorkflow.pathA.confirmedDecisionSetRequired"));
    }
    const address = graphEventAddress(view);
    const key = `card-decided:${card.requestId}`;
    const recorded = store.listCapabilityEvents(ref).find(row => row.event.key === key);
    if (!recorded) {
      const current = await durable.lookup(ref);
      if (!current || current.status !== "waiting" || current.stepId !== view.stepId || current.attempt !== view.attempt) {
        return staleCard("The workflow advanced before this decision was recorded.");
      }
      const latest = graphCardRows(store, current).at(-1)?.event.input;
      if (latest?.kind !== "card-prepared" || latest.card.requestId !== card.requestId) return staleCard("This card has been superseded.");
      for (const doc of card.documents) {
        const actual = await store.readEvidence(projectRoot, doc.path);
        if (!actual.ok || actual.value.sha256 !== doc.sha256) return staleCard("A document changed after this card was prepared.");
      }
    }
    const resolved = taskEvent("request.resolved", {
      ...identity, decisionId, by: delegated ? "chief-delegated" : "customer", choice: decisionValues ? "accept" : choice ?? "reject",
      ...(delegated ? { actionSource: delegated.source } : {}),
      ...(profile.kind === "appointment" ? { source: "stage-a10" as const, targetRoleIds: selected }
        : { selectedOptionIds: selected }),
    });
    if (!currentAuthority()) return staleCard("The workflow card's project or delegation changed during validation.");
    const saved = await store.submitCapability(ref, { ...address, key, flowId,
      source: { roleId: delegated ? "chief" : "customer", originId: card.requestId },
      input: { kind: "card-decided", requestId: card.requestId, digest: card.digest, generation: card.generation,
        decision, authority: delegated ? "delegated-chief" : "customer", selected,
        ...(decisionValues ? { decisionValues } : {}),
        provenance: durableDecisionProvenance(card.generation, delegated),
        ...(delegated ? { delegationRevision: delegated.source.delegationRevision } : {}) } }, currentAuthority);
    if (!saved.ok || saved.value.state === "ignored") return { ok: false as const, message: saved.ok ? saved.value.reason ?? "Stale card." : saved.message };
    if (profile.kind === "intent-confirm" && decision === "approve") {
      durable.activate();
      return { ok: true as const, decisionId };
    }
    const state = await readTaskState(projectRoot);
    if (!state.events.some(event => event.kind === "request.resolved" && event.requestId === card.requestId)) {
      const mirror = await appendTaskEvent(projectRoot, resolved);
      if (!mirror.ok) return { ok: false as const, message: "The decision was saved. Retry to finish recording its document receipt." };
    }
    return { ok: true as const, decisionId };
  };
  const state = await readTaskState(projectRoot);
  if (!state.events.some(event => event.kind === "request.created" && event.requestId === card.requestId)) {
    await appendTaskEvent(projectRoot, taskEvent("request.created", {
      ...identity, flowId, sourceRoleId: source.roleId, title: request.title,
      options: request.kind === "choice" ? request.options : [],
    }));
  }
  if (signal.aborted || !window.isRegistered()) return notPresented("The workflow card's project is not open.");
  const runtime = isRuntimeKind(view.metadata.runtime) ? view.metadata.runtime : "pi";
  const executeDecision = window.executeDecision;
  const host: ChiefDecisionHost | undefined = executeDecision ? {
    execute: (context, ...args) => {
      const source = payload.sourceRequest;
      let options = context.request.options;
      // Recreate only app-generated captions for the model; the saved customer card is presented verbatim.
      if (source?.kind === "choice" && card.cardKind === "proposal" && card.decisionFields) {
        options = concreteProposalCard(source, card.decisionFields, view.proposalQuestionGroupsEnabled === true,
          card.decisionProblem, workflowDecisionT).request.options;
      } else if (source?.kind === "choice" && card.cardKind === "intent-confirm" && card.decisionProblem) {
        options = intentRevisionCard(source, card.decisionProblem, workflowDecisionT).options;
      }
      return executeDecision({ ...context, request: { ...context.request, options } }, ...args);
    },
    prepare: async () => {
      const current = async () => {
        if (!present()) return false;
        const live = await durable.lookup(ref);
        const cardRow = live && graphCardRows(store, live).at(-1)?.event.input;
        if (cardRow?.kind !== "card-prepared" || cardRow.card.requestId !== card.requestId) return false;
        for (const doc of card.documents) {
          const file = await store.readEvidence(projectRoot, doc.path);
          if (!file.ok || file.value.sha256 !== doc.sha256) return false;
        }
        return present();
      };
      if (!await current() || card.cardKind === "appointment" && (!card.options?.length || card.documents.length < 1 + card.options.length * 3)) {
        throw new Error("The current workflow documents or role-activation evidence could not be verified.");
      }
      const context = await Promise.all(card.documents.map(async doc => {
        const bytes = await readFile(path.join(projectRoot, doc.path));
        if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new Error("A workflow decision document changed.");
        return `${doc.path}\n${bytes.toString("utf8").slice(0, 4_000)}`;
      }));
      if (!present()) throw new Error("The project or workflow card changed.");
      return { baseDigest: card.digest, context: context.join("\n\n").slice(0, 64_000), isCurrent: current,
        evidenceRefs: card.documents.map(doc => ({ ...doc, snapshotId: card.digest })) };
    },
  } : undefined;
  const outcome = await window.customer(request, { roleId: source.roleId, runtime, projectRoot, requestId: card.requestId, sessionSignal: signal,
    governanceModel: "trio", durableDecision: { cardKind: card.cardKind, generation: card.generation, host }, persistWorkflowDecision: persist });
  if (card.cardKind !== "proposal" || payload.sourceRequest?.kind !== "choice" || outcome?.outcome !== "answered") return outcome;
  const selected = outcome.value.selected ?? [];
  const actionId = selected[0];
  if (grouped ? selected.length === 1 && (actionId === "revise" || actionId === "reject")
    : selected.length !== 1 || !actionId || !Object.hasOwn(payload.decisionOptions ?? {}, actionId)) return outcome;

  const invalidReceipt: CustomerInputOutcome = { outcome: "unavailable", reason: roleText.pathA.proposalDecisionReceiptUnverified };
  const submitted = grouped && card.decisionFields ? proposalDecisionAnswers(card.decisionFields, selected) : undefined;
  if (grouped && !submitted?.ok) return invalidReceipt;
  const selectedOptionId = submitted?.ok ? proposalDecisionChoiceId(submitted.value) : actionId!;
  const recorded = graphCardDecision(store, view, card);
  const approval = recorded?.input;
  if (recorded?.stepId !== view.stepId || recorded.attempt !== view.attempt
    || approval?.decision !== "approve" || approval.generation !== card.generation || outcome.decisionId !== decisionId
    || !sameCardSelection(approval.selected, selected) || !approval.decisionValues
    || proposalDecisionChoiceId(approval.decisionValues) !== selectedOptionId
    || !payload.sourceRequest.options.some(option => option.id === "accept")) return invalidReceipt;
  const provenance = approval.provenance;
  const action = outcome.actionSource;
  if (approval.authority === "delegated-chief") {
    if (action?.kind !== "chief-delegated" || provenance?.source !== "delegated-chief" || action.disposition !== "select"
      || action.originRoleId !== source.roleId || action.requestId !== card.requestId || action.baseDigest !== card.digest
      || !sameCardSelection(action.selected, selected)
      || action.delegationRevision !== provenance.delegationRevision || action.reason !== provenance.reason) return invalidReceipt;
  } else if (provenance?.source !== "customer" || action !== undefined) return invalidReceipt;
  return { ...outcome, value: { ...outcome.value, selected: ["accept"] }, durableProposalSelection: {
    requestId: card.requestId, baseDigest: card.digest, selectedOptionId, decisionValues: approval.decisionValues,
    ...(grouped ? { selectedOptionIds: selected } : {}),
  } };
}
