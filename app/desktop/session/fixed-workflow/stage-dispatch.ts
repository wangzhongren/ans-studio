// Durable graph synchronization within the fixed-workflow routing component.

import type { ChiefDecisionExecutor } from "../../customer-input.ts";
import { readRoleLog, ROLE_ACTIVITY_MAX_LIMIT, type RoleLogReadResult } from "../../../../src/common/编排/role-log.ts";
import { renderWorkReportPrompt, type TaskHandback } from "../../../../src/common/编排/handback.ts";
import type { WorkflowStage } from "../../../../src/model/runtime.ts";
import type { RuntimeKind } from "../../../../src/common/shared/runtime-shared.ts";
import { documentRevisionCorrectionModelKey, evidenceFormalRecoveryModelKey, evidenceHandbackModelKey, type DurableAssessmentDisposition, type DurableDispatchDetails, type DurableEffectRecord, type DurableEvidenceRef, type DurablePendingTask, type DurableProjection, type DurableTaskBinding } from "../../../../src/model/durable-workflow.ts";
import { durableHash, durableTaskId, isDirectProductCapability, recordWorkflowNotice, workspacePreparationSummary } from "../../durable-workflow.ts";
import { a11ResumeKey, acceptedMissingEvidenceOperationsWake, closeDesktopGraphCard, closeWorkflowTask, consumedEvidenceReverification, documentRevisionCorrectionForDelivery, evidenceCollectionHandbackDelivery, evidenceFormalRecoveryDelivery, evidenceFormalRecoveryForDelivery, evidenceOperatorInstructions, evidenceReverifiedOperationsWake, evidenceRevisionAuthorTurn, evidenceRevisionBehaviorLengthRetryPrefix, evidenceRevisionDispositionKey, evidenceRevisionFormatRetryPrefix, graphCardProfile, graphImplementationTip, graphTaskProfile, isOperationsParentEffect, mirrorStandardWorkflowClosure, nextOperationsDelivery, operationsTasks, preflightDesktopImplementationOwner, resumeDesktopGraphCard, resumeGraphBaseline, syncGraphArchive, workflowReviewProof, workflowRoleDuty, workflowTaskBindingMatches } from "../../durable-workflow-a.ts";
import { closeDocumentRevisionCard, presentDocumentRevisionCard } from "../../durable-document-revision.ts";
import { BLOCKED_SCOPE_REPLY_COMMAND, EVIDENCE_FORMAL_RECOVERY_COMMAND, EVIDENCE_REVERIFICATION_COMMAND, desktopVerificationPreflight, evidenceReviewOnlyExplanation, holdDesktopUnavailableAssessment, preflightDesktopA11IsolatedRecovery, presentB2EvidenceScopeCard, presentBlockedScopeCard, reconcileDesktopA11Disposition, retireStaleBlockedScopeCard, verificationAssessmentPrompt, verificationStandardPrompt } from "../../durable-blocked-routing.ts";
import { acceptanceEnvironmentTask, confirmAcceptanceEnvironmentAssessment, recoveryWakeKey } from "../../durable-acceptance-environment.ts";
import { closeDesktopAcceptanceWorkspace, verifyDesktopAcceptanceWorkspaceEvidence } from "../../durable-acceptance-workspace.ts";
import type { SessionManagerDeps } from "../contracts/deps.ts";
import type { LiveSession } from "../contracts/session-types.ts";
import type { Evidence } from "../evidence.ts";
import { sessionKey } from "../shared/keys.ts";
import { shortenText } from "../shared/text.ts";
import { mainT } from "../../i18n.ts";
import { isRuntimeKind } from "../../runtime-config.ts";
import roleText from "../../durable-workflow-role-text.json" with { type: "json" };
import { executionContractCapabilitySnapshot, executionContractPlannerTask, integrateClosedContractWork, presentExecutionContractReview, syncExecutionContractBaseline } from "../../durable-workflow-a.ts";

export type DurableTaskMaterialization = {
  taskId: string; sourceRoleId: string; roleId: string; stage: WorkflowStage; details: DurableDispatchDetails;
  stageRequest?: true; binding?: DurableTaskBinding; modulePaths?: readonly string[]; parentTaskId?: string;
  creator?: "chief" | "convener"; sideEffect?: "read-only" | "docs" | "code"; operationKey?: string;
};

interface StageDispatchRefs {
  sessions: ReadonlyMap<string, LiveSession>;
  evidence: Evidence;
}

interface StageDispatchDecisionPort {
  durableDecisionExecutor(projectRoot: string, runtime: unknown): ChiefDecisionExecutor | undefined;
  appDispatchClientMessageId?(dedupKey: string): string;
  pendingAppTaskDelivery?(projectRoot: string, roleId: string, runtime: RuntimeKind, clientId: string): { queued: boolean } | undefined;
}

interface StageDispatchRoute {
  durableRuntime(projection: DurableProjection, preferred?: string): RuntimeKind;
  emitDeliveryNote(projectRoot: string, runtime: RuntimeKind, preferredRoleId: string | null, fallbackRoleId: string, summary: string): void;
  queueDurablePrompt(
    projection: DurableProjection, roleId: string, sourceRoleId: string, text: string, runtime: RuntimeKind,
    key: string, taskId?: string, task?: DurableTaskBinding, assignmentTaskId?: string, unassigned?: boolean,
  ): Promise<void>;
  materializeDurableTask(projection: DurableProjection, input: DurableTaskMaterialization): Promise<void>;
  readRoleDocumentRevisionRejections?: typeof import("../../../../src/pipeline/orchestration/run-role.ts").readRoleDocumentRevisionRejections;
}

export class FixedWorkflowStageDispatch {
  private readonly refs: StageDispatchRefs;
  private readonly port: StageDispatchDecisionPort;
  private readonly deps: SessionManagerDeps;
  private readonly durableRuntime: StageDispatchRoute["durableRuntime"];
  private readonly emitDeliveryNote: StageDispatchRoute["emitDeliveryNote"];
  private readonly queueDurablePrompt: StageDispatchRoute["queueDurablePrompt"];
  private readonly materializeDurableTask: StageDispatchRoute["materializeDurableTask"];
  private readonly readRoleDocumentRevisionRejections: StageDispatchRoute["readRoleDocumentRevisionRejections"];
  private readonly reconcilingA11Dispositions = new Set<string>();
  private readonly closingStandards = new Set<string>();
  private readonly syncingEvidenceHandbacks = new Set<string>();
  private readonly assessmentNotices = new Map<string, Promise<void>>();

  readonly sync = {
    syncExecutionContract: this.syncExecutionContract.bind(this),
    syncGraphTasks: this.syncGraphTasks.bind(this),
    noteWorkflowException: this.noteWorkflowException.bind(this),
    syncA11Disposition: this.syncA11Disposition.bind(this),
    syncBlockedScope: this.syncBlockedScope.bind(this),
    syncDocumentRevision: this.syncDocumentRevision.bind(this),
  };

  constructor(refs: StageDispatchRefs, port: StageDispatchDecisionPort, deps: SessionManagerDeps, route: StageDispatchRoute) {
    this.refs = refs;
    this.port = port;
    this.deps = deps;
    this.durableRuntime = route.durableRuntime;
    this.emitDeliveryNote = route.emitDeliveryNote;
    this.queueDurablePrompt = route.queueDurablePrompt;
    this.materializeDurableTask = route.materializeDurableTask;
    this.readRoleDocumentRevisionRejections = route.readRoleDocumentRevisionRejections;
  }

  private get sessions(): ReadonlyMap<string, LiveSession> { return this.refs.sessions; }

  private sessionKey(projectRoot: string, roleId: string, runtime: RuntimeKind): string {
    return sessionKey(projectRoot, roleId, runtime);
  }

  private async syncExecutionContract(view: DurableProjection): Promise<boolean> {
    const contract = view.executionContract;
    const action = view.action;
    if (!contract || (action !== "author-execution-contract" && action !== "confirm-execution-contract"
      && action !== "retry-execution-contract" && action !== "provision-execution-contract-roles"
      && action !== "establish-execution-contract-baseline")) return false;
    const { ref, projectRoot } = view;
    const durable = this.deps.durableWorkflow!;
    const selection = () => this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId;
    const selected = selection();
    if (view.status !== "waiting" || view.engine !== "healthy" || !selected) return true;
    const store = await durable.store();
    const current = () => {
      const live = store.lookup(ref);
      return selection() === selected && live?.status === "waiting" && live.engine === "healthy"
        && live.action === action && live.stepId === view.stepId && live.attempt === view.attempt
        && live.executionContract?.profile === contract.profile && live.executionContract.requirement.digest === contract.requirement.digest;
    };
    if (!current() || !isRuntimeKind(contract.requirement.runtime)) return true;
    const runtime = contract.requirement.runtime;
    if (action === "author-execution-contract") {
      if (!executionContractCapabilitySnapshot(this.deps, projectRoot, runtime)) await this.deps.refreshListing?.(projectRoot);
      const capabilities = executionContractCapabilitySnapshot(this.deps, projectRoot, runtime);
      if (!current() || !capabilities) return true;
      const prepared = await store.prepareWorkflowDispatch(ref);
      if (!current()) return true;
      if (!prepared.ok) {
        await this.noteWorkflowException(view, "chief", prepared.code, prepared.message);
        return true;
      }
      const pending = executionContractPlannerTask(prepared.value, "chief", prepared.value.executionContract?.plannerTask?.taskId);
      if (!pending || pending.dispatch.text !== contract.requirement.text || pending.dispatch.runtime !== runtime
        || durableHash(pending.dispatch.text) !== contract.requirement.digest) return true;
      const format = prepared.value.executionContract?.formatRetry;
      const original = format && store.getEvidence(ref, format.draft);
      if (format && original === undefined) {
        await this.noteWorkflowException(view, "chief", "execution-contract-draft-unavailable", mainT("main.durableWorkflow.plannerOriginalDraftUnavailable"), pending.taskId);
        return true;
      }
      const text = [
        `Planner 工单 ${pending.taskId}，项目 ${projectRoot}，实例 ${ref.instanceId}，flowId ${pending.flowId}。`,
        `请通过 submit_execution_contract({contract}) 交付 schemaVersion 1 结构化契约，列明三角色、精确工作项、写域和验收取证。`,
        `真实取证能力 ${JSON.stringify(capabilities.status)}。当前取证写域为 docs/verification/${pending.flowId}/。`,
        ...(pending.dispatch.summary ? [`客户对上一版的意见\n${pending.dispatch.summary}`] : []),
        ...(format ? [`上一版草案的格式诊断\n${format.field}\n${format.message}`, `原草案 SHA-256 ${format.draft.sha256}\n${JSON.stringify(original, null, 2)}`,
          "请在本次 Planner 工单中修正所列格式，再由 submit_execution_contract 提交。沿用原客户需求与其余有效字段。"] : []),
        `原始客户需求 ${contract.requirement.inputId} · SHA-256 ${contract.requirement.digest}\n${pending.dispatch.text}`,
      ].join("\n\n");
      await this.materializeDurableTask(prepared.value, { taskId: pending.taskId, binding: pending.task, stage: "A5", roleId: "chief",
        sourceRoleId: "application", sideEffect: "read-only", details: { ...pending.dispatch, text } });
    } else if (action === "confirm-execution-contract" && this.deps.customerInput) {
      await presentExecutionContractReview(durable, view, { customer: this.deps.customerInput, isRegistered: current,
        executeDecision: this.port.durableDecisionExecutor(projectRoot, runtime) });
    } else if (action === "provision-execution-contract-roles" && contract.state === "provisioning") {
      const result = await store.provisionExecutionContractRoles(ref, current);
      if (!result.ok && current()) await this.noteWorkflowException(view, "chief", result.code, result.message);
    } else if (action === "establish-execution-contract-baseline" && contract.state === "ready") {
      const result = await syncExecutionContractBaseline(durable, view, current);
      if (!result.ok && current()) await this.noteWorkflowException(view, "chief", result.code, result.message);
    }
    return true;
  }

  private async syncGraphTasks(view: DurableProjection, chief: string, convener: string): Promise<void> {
    if (await this.syncEvidenceFormalRecovery(view, chief) || await this.syncEvidenceCollectionHandback(view)) return;
    const store = await this.deps.durableWorkflow!.store();
    const profile = graphTaskProfile(view);
    const events = store.listCapabilityEvents(view.ref).filter(row => row.receipt.state === "consumed");
    const currentRequest = events.find(({ event }) => event.input.kind === "stage-request" &&
      event.stepId === view.stepId && event.attempt === view.attempt)?.event;
    const runtime = this.durableRuntime(view);
    const direct = view.pendingTasks?.find(item => isDirectProductCapability(item.capability)
      && item.stepId === view.stepId && item.attempt === view.attempt && item.flowId === view.flowId);
    const stage = direct?.capability === "author-intent-direct" ? "A2" : "A1";
    const intake = view.action === "author-intent" || view.action === "author-intent-direct"
      ? view.pendingTasks?.findLast(item => item.capability === "product-prepare-direct" && item.flowId === view.flowId && item.report)
      : undefined;
    const intakeEvidence = intake?.report && store.getEvidence(view.ref, intake.report.evidence) as { handback?: TaskHandback } | undefined;
    const intakeSummary = intakeEvidence?.handback?.status === "completed" && intakeEvidence.handback.taskId === intake?.taskId
      ? `${roleText.dispatch.a1IntakeSummary[0]}${shortenText(intakeEvidence.handback.summary, 1500)}${roleText.dispatch.a1IntakeSummary[1]}` : "";
    if (isDirectProductCapability(view.action) || direct) {
      if (direct?.state === "pending" && direct.dispatch.actor === "application"
        && direct.dispatch.flowId === view.flowId && direct.roleId === "product"
        && direct.task.roleId === direct.roleId && direct.taskId === direct.task.taskId
        && direct.task.stage === stage && direct.task.parentTaskId === view.ref.instanceId
        && direct.task.stageAttempt === view.attempt) {
        const duty = stage === "A1" ? roleText.dispatch.a1ReadOnlyDuty : `${roleText.dispatch.a2IntentDraftDuty[0]}${direct.flowId}${roleText.dispatch.a2IntentDraftDuty[1]}`;
        await this.materializeDurableTask(view, {
          taskId: direct.taskId, sourceRoleId: "application", creator: view.workflowOwnedDispatch ? "convener" : "chief", roleId: direct.roleId,
          stage, binding: direct.task, sideEffect: stage === "A1" ? "read-only" : "docs",
          details: { ...direct.dispatch,
            text: `${direct.dispatch.text}${roleText.dispatch.directProductBinding[1]}${view.ref.instanceId}${roleText.dispatch.directProductBinding[2]}${direct.flowId}${roleText.dispatch.directProductBinding[3]}${duty}${intakeSummary}` },
        });
      }
      return;
    }
    if (view.action === "archive-acceptance") await syncGraphArchive(this.deps.durableWorkflow!, view);
    if (view.action === "team-baseline" && ![...this.sessions.values()].some(entry => entry.projectRoot === view.projectRoot
      && entry.roleId === convener && entry.busy)) await resumeGraphBaseline(this.deps.durableWorkflow!, view);
    const card = graphCardProfile(view);
    if (card && this.deps.customerInput) {
      let draft = "";
      if (card.kind === "intent-confirm") {
        const checked = await store.prepareDirectIntentGate(view.ref);
        if (!checked.ok) {
          closeDesktopGraphCard(this.deps.durableWorkflow!, view.projectRoot);
          const summary = mainT("main.durableWorkflow.dispatch.a3ApprovalBlocked", { instanceId: view.ref.instanceId, reason: checked.message });
          const notice = await recordWorkflowNotice(view.projectRoot, chief, {
            ref: `intent-gate:${view.ref.instanceId}:${view.attempt}:${durableHash(checked.message).slice(0, 16)}`, summary,
          });
          if (notice === "recorded") this.emitDeliveryNote(view.projectRoot, runtime, chief, chief, summary);
          return;
        }
        if (checked.value) {
          const { path: productDraft, intentId } = checked.value;
          draft = `${roleText.dispatch.verifiedDraftInstruction[0]}${productDraft}${roleText.dispatch.verifiedDraftInstruction[1]}${intentId}${roleText.dispatch.verifiedDraftInstruction[2]}${intentId}${roleText.dispatch.verifiedDraftInstruction[3]}${view.flowId}${roleText.dispatch.verifiedDraftInstruction[4]}`;
        }
      }
      const registration = this.deps.getRegisteredProjectLifecycle?.(view.projectRoot);
      if (!await resumeDesktopGraphCard(this.deps.durableWorkflow!, view, {
        customer: this.deps.customerInput,
        executeDecision: this.port.durableDecisionExecutor(view.projectRoot, view.metadata.runtime),
        isRegistered: () => !!registration && this.deps.getRegisteredProjectLifecycle?.(view.projectRoot)?.selectionId === registration.selectionId,
      })) {
        if (view.workflowOwnedDispatch && !this.sessions.get(this.sessionKey(view.projectRoot, chief, runtime))?.busy &&
          store.listEffects(view.ref, "model-send").some(effect => effect.intent.key === `model:chief-intake:${view.stepId}:${view.attempt}` && effect.state === "succeeded")) {
          await this.noteWorkflowException(view, chief, "workflow-card-not-submitted", mainT("main.durableWorkflow.dispatch.missingConfirmationCard", { stage: card.stage }));
          return;
        }
        await this.queueDurablePrompt(view, chief, "application",
          `${roleText.dispatch.submitOriginalCardInstruction[0]}${view.ref.instanceId}${roleText.dispatch.submitOriginalCardInstruction[1]}${view.flowId ?? ""}${roleText.dispatch.submitOriginalCardInstruction[2]}${card.kind}${roleText.dispatch.submitOriginalCardInstruction[3]}${card.stage}${roleText.dispatch.submitOriginalCardInstruction[4]}${draft}`,
          runtime, `chief-intake:${view.stepId}:${view.attempt}`);
      }
    }
    if (view.action === "observe-existing" && !view.workflowOwnedDispatch && !currentRequest) {
      await this.queueDurablePrompt(view, chief, "application",
        `${roleText.dispatch.pathBIntakeInstruction[0]}${view.metadata.summary ?? ""}${roleText.dispatch.pathBIntakeInstruction[1]}${convener}${roleText.dispatch.pathBIntakeInstruction[2]}${view.ref.instanceId}${roleText.dispatch.pathBIntakeInstruction[3]}`,
        runtime, `chief-intake:${view.stepId}:${view.attempt}`);
    }
    if (view.action === "verify-stop" && !view.workflowOwnedDispatch) {
      await this.queueDurablePrompt(view, convener, "application",
        `${roleText.dispatch.verifyStoppedInstruction[0]}${view.ref.instanceId}${roleText.dispatch.verifyStoppedInstruction[1]}`,
        runtime, `stop:${view.stepId}:${view.attempt}`, undefined, undefined, undefined, true);
    }
    if (view.workflowOwnedDispatch) {
      await this.syncWorkflowGraphTasks(view, chief, convener);
      return;
    }
    const independent = profile?.target === "independent-reviewer";
    const active = view.pendingTasks?.some(task => task.stepId === view.stepId && task.attempt === view.attempt);
    if (profile && !currentRequest && !active) {
      const instruction = independent ? profile.prompt
        : `${roleText.dispatch.legacyPathAAdvanceInstruction[0]}${convener}${roleText.dispatch.legacyPathAAdvanceInstruction[1]}${profile.stage}${roleText.dispatch.legacyPathAAdvanceInstruction[2]}`;
      await this.queueDurablePrompt(view, chief, "application",
        `${roleText.dispatch.legacyIntakeInstruction[0]}${view.metadata.summary ?? ""}${intakeSummary}${roleText.dispatch.legacyIntakeInstruction[2]}${view.ref.instanceId}${view.flowId ? `，flowId ${view.flowId}` : ""}${roleText.dispatch.legacyIntakeInstruction[4]}${instruction}`,
        runtime, `chief-intake:${view.stepId}:${view.attempt}`);
    }
    if (profile && currentRequest?.input.kind === "stage-request" && !independent) {
      const taskId = durableTaskId(view.ref, convener, view.stepId, view.attempt);
      await this.materializeDurableTask(view, {
        taskId, sourceRoleId: chief, roleId: convener, stage: profile.stage, stageRequest: true,
        details: { ...currentRequest.input.dispatch, text: `${currentRequest.input.dispatch.text}\n${profile.prompt}` +
          (intakeSummary ? `${roleText.dispatch.legacyOperatorWorkflowBinding[0]}${view.ref.instanceId}${roleText.dispatch.legacyOperatorWorkflowBinding[1]}${view.flowId}${roleText.dispatch.legacyOperatorWorkflowBinding[2]}${intakeSummary}` : "") },
        binding: { stage: profile.stage, stageAttempt: view.attempt, executionAttempt: 1,
          parentTaskId: currentRequest.source.originId, taskId, roleId: convener },
      });
    }
    for (const pending of view.pendingTasks ?? []) {
      if (pending.state !== "pending" && pending.state !== "reported") continue;
      if (pending.task.stage === "readonly" || isDirectProductCapability(pending.capability)) continue;
      const address = { ...view, stepId: pending.stepId, attempt: pending.attempt };
      const binding = events.find(({ event }) => event.input.kind === "task-bound" &&
        event.input.task.taskId === pending.taskId)?.event;
      if (!binding) continue;
      const creator = binding.source.roleId;
      if (creator !== "chief" && creator !== "convener") continue;
      if (pending.state === "pending") {
        await this.materializeDurableTask(address, {
          taskId: pending.taskId, sourceRoleId: creator, creator,
          roleId: pending.roleId, stage: pending.task.stage, binding: pending.task,
          details: pending.capability === "author-intent" && intakeSummary ? {
            ...pending.dispatch, text: `${pending.dispatch.text}${roleText.dispatch.legacyAuthorIntentBinding[1]}${view.ref.instanceId}${roleText.dispatch.legacyAuthorIntentBinding[2]}${pending.flowId}${roleText.dispatch.legacyAuthorIntentBinding[3]}${pending.flowId}${roleText.dispatch.legacyAuthorIntentBinding[4]}${intakeSummary}`,
          } : pending.dispatch,
          modulePaths: pending.modulePaths, sideEffect: pending.task.stage === "A11" ? "code" : "docs",
        });
      }
      const report = pending.report && store.getEvidence(view.ref, pending.report.evidence) as { handback?: TaskHandback } | undefined;
      if (report?.handback && pending.report) {
        if (pending.task.stage === "A1" || pending.task.stage === "A4" || pending.task.stage === "A7") continue;
        const reviewerTask: DurableTaskBinding = {
          stage: pending.task.stage, stageAttempt: pending.attempt, executionAttempt: pending.task.executionAttempt,
          parentTaskId: pending.task.taskId, taskId: pending.task.parentTaskId, roleId: creator,
        };
        await this.queueDurablePrompt(address, creator, pending.roleId,
          `${renderWorkReportPrompt(report.handback)}${roleText.dispatch.legacyOperationsHandbackInstruction[1]}`,
          runtime, `graph-report:${pending.taskId}:${pending.report.key}`, undefined, reviewerTask,
          creator === convener ? pending.task.parentTaskId : undefined);
      }
    }
  }


  private async syncEvidenceFormalRecovery(view: DurableProjection, chief: string): Promise<boolean> {
    const recovery = view.evidenceFormalRecovery;
    if (!recovery || recovery.state === "reported") return false;
    const { ref, projectRoot } = view;
    const { task } = recovery;
    const busy = () => [...this.sessions.values()].some(entry => entry.projectRoot === projectRoot && entry.roleId === task.roleId
      && (entry.busy || entry.origins.running));
    if (recovery.state === "eligible") {
      if (!view.blockedReason?.startsWith("product-receipt-unverified:") || busy()) return false;
      await this.noteWorkflowException(view, chief, "formal-report-recovery:" + recovery.key,
        roleText.pathA.evidenceFormalRecoveryCommandNotice + EVIDENCE_FORMAL_RECOVERY_COMMAND + "。", task.taskId);
      return true;
    }
    const selection = this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId;
    if (!selection) return true;
    const store = await this.deps.durableWorkflow!.store();
    const modelKey = evidenceFormalRecoveryModelKey(recovery.key);
    const current = () => this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === selection
      && !!evidenceFormalRecoveryForDelivery(store.lookup(ref), modelKey, task, recovery.runtime);
    if (!current()) return true;
    const effect = store.listEffects(ref, "model-send").find(row => row.intent.key === modelKey);
    if (effect) {
      if (effect.state === "unknown" || effect.state === "not-started") await this.noteWorkflowException(view, chief,
        "formal-report-recovery-delivery:" + recovery.key, effect.result?.evidence ?? roleText.pathA.evidenceHandbackDeliveryUncertain, task.taskId);
      return true;
    }
    if (busy()) return true;
    const verified = await store.verifyEvidenceFormalRecovery(ref, task, recovery.key);
    if (!current() || busy()) return true;
    const delivery = verified.ok ? evidenceFormalRecoveryDelivery(store, view, recovery) : verified;
    if (!delivery.ok) {
      await this.noteWorkflowException(view, chief, "formal-report-recovery-verify:" + recovery.key, delivery.message, task.taskId);
      return true;
    }
    await this.queueDurablePrompt(view, task.roleId, "application", delivery.value.text, delivery.value.runtime,
      modelKey.slice("model:".length), undefined, task, task.taskId);
    return true;
  }

  private async syncEvidenceCollectionHandback(view: DurableProjection): Promise<boolean> {
    const handback = view.evidenceCollectionHandback;
    if (handback?.state !== "pending") return false;
    const { projectRoot, ref } = view;
    const { task } = handback;
    const selection = this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId;
    if (!selection) return true;
    const durable = this.deps.durableWorkflow!;
    const store = await durable.store();
    const modelKey = evidenceHandbackModelKey(task.taskId, handback.basis.generation, handback.recoveryKey);
    const lockKey = JSON.stringify([projectRoot, ref.instanceId, modelKey]);
    if (this.syncingEvidenceHandbacks.has(lockKey)) return true;
    this.syncingEvidenceHandbacks.add(lockKey);
    try {
      const current = () => {
        const active = store.lookup(ref);
        return this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === selection
          && active?.status === "waiting" && active.engine === "healthy" && active.stepId === view.stepId && active.attempt === view.attempt
          && active.evidenceCollectionHandback?.key === handback.key && active.evidenceCollectionHandback.state === "pending"
          && active.evidenceCollectionHandback.recoveryKey === handback.recoveryKey;
      };
      if (!current()) return true;
      const started = () => store.listEffects(ref, "model-send").some(row => row.intent.key === modelKey && row.state !== "not-started");
      if (started()) return true;
      const fail = async (reason: string) => {
        const failed = await store.failEvidenceCollectionHandback(ref, { task, handbackKey: handback.key, reason }, current);
        if (failed.ok) durable.activate();
      };
      const verified = await store.verifyEvidenceCollectionHandback(ref, task, handback.key);
      if (!verified.ok) {
        await fail(verified.message);
        return true;
      }
      if (!current()) return true;
      const delivery = evidenceCollectionHandbackDelivery(store, view, handback);
      if (!delivery.ok) {
        await fail(delivery.message);
        return true;
      }
      const { text, runtime, key } = delivery.value;
      const busy = () => {
        const entry = this.sessions.get(this.sessionKey(projectRoot, task.roleId, runtime));
        return entry?.busy || entry?.origins.running !== undefined;
      };
      await this.queueDurablePrompt(view, task.roleId, "application", text, runtime, key, undefined, task, task.taskId);
      const dedupKey = [projectRoot, runtime, "durable", ref.instanceId, key].join("\0");
      const clientId = this.port.appDispatchClientMessageId?.(dedupKey);
      if (clientId && this.port.pendingAppTaskDelivery && current() && !busy() && !started()
        && !this.port.pendingAppTaskDelivery(projectRoot, task.roleId, runtime, clientId)) {
        await fail(roleText.pathA.evidenceHandbackDispatchUnavailable);
      }
      return true;
    } finally {
      this.syncingEvidenceHandbacks.delete(lockKey);
    }
  }

  private async noteWorkflowException(view: DurableProjection, chief: string, code: string, reason: string, taskId?: string): Promise<void> {
    const summary = mainT("main.durableWorkflow.dispatch.workflowNeedsChief", { instanceId: view.ref.instanceId, step: view.stepName, reason: shortenText(reason, 500) });
    const notice = await recordWorkflowNotice(view.projectRoot, chief, {
      ref: `workflow-exception:${view.ref.instanceId}:${view.stepId}:${view.attempt}:${code}`, summary, taskId,
    });
    if (notice === "recorded") this.emitDeliveryNote(view.projectRoot, this.durableRuntime(view), chief, chief, summary);
  }

  private async syncA11Disposition(view: DurableProjection, chief: string, convener: string): Promise<boolean> {
    const disposition = view.a11Disposition;
    if (disposition?.state !== "parked") return false;
    const key = `a11-index-recovery:${disposition.key}`;
    if (this.reconcilingA11Dispositions.has(key)) return true;
    this.reconcilingA11Dispositions.add(key);
    try {
      const active = await reconcileDesktopA11Disposition(this.deps.durableWorkflow!, view, this.deps, key);
      if (active) await this.syncBlockedScope(active, chief, convener);
    } finally {
      this.reconcilingA11Dispositions.delete(key);
    }
    return true;
  }

  private async syncBlockedScope(view: DurableProjection, chief: string, convener: string): Promise<boolean> {
    const durable = this.deps.durableWorkflow!;
    const { projectRoot, ref } = view;
    retireStaleBlockedScopeCard(durable, projectRoot);
    if (view.assessmentDisposition && !view.assessmentDisposition.notified) {
      await this.deliverAssessmentDisposition(view, chief, view.assessmentDisposition);
      return true;
    }
    if (view.b2EvidenceDecision && !view.b2EvidenceDecision.decision) {
      const customer = this.deps.customerInput;
      const selection = this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId;
      if (customer) await presentB2EvidenceScopeCard({ durable, view, chief, customer,
        isRegistered: () => !!selection && this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === selection });
      else await this.noteWorkflowException(view, chief, "workflow-b2-evidence-decision-unavailable", mainT("main.durableWorkflow.dispatch.b2ScopeAwaitingMainWindow"));
      return true;
    }
    const scope = view.blockedRouting;
    if (!scope) return false;
    if (scope.retiredRevisionId && scope.decision?.option === "compromise") {
      if (view.documentRevision && view.documentRevision.id !== scope.retiredRevisionId)
        await this.syncDocumentRevision(view, chief, convener);
      else if (view.evidenceCollectionReverification?.state === "eligible") await this.noteWorkflowException(view, chief,
        "withdrawn-revision:" + scope.retiredRevisionId, roleText.documentRevision.withdrawalComplete + EVIDENCE_REVERIFICATION_COMMAND + "。",
        scope.origin.task.taskId);
      return true;
    }
    const store = await durable.store();
    const reverification = scope.evidenceAuditKey ? view.evidenceCollectionReverification : undefined;
    if (reverification?.state === "recorded" && view.evidenceAudit?.missing.length && consumedEvidenceReverification(store, view)) {
      const { basis } = reverification;
      const missing = [...new Set(view.evidenceAudit.missing.map(item => item.requirementId))].join("、");
      const reused = view.evidenceAudit.records.filter(item => item.reusedCollection);
      const covered = [...new Set(reused.map(item => item.requirementId))].join("、");
      const receipts = new Map(reused.flatMap(item => item.commandReceipt ? [[item.sourceId, item.commandReceipt] as const] : []));
      const details = [
        ...view.evidenceAudit.missing.map(item => item.requirementId + " " + shortenText(item.reason, 160)),
        ...[...receipts].map(([id, receipt]) => shortenText(id, 90) + " " + shortenText(receipt.argv.join(" "), 70) + "，退出 " + receipt.exitCode),
      ];
      await this.noteWorkflowException(view, chief, "evidence-reverified:" + reverification.key,
        "原回执已复核。尚缺 " + view.evidenceAudit.missing.length + " 项（" + missing + "）。关联 " + reused.length
        + " 条复核证据" + (covered ? "（" + covered + "）" : "") + "，涉及 " + receipts.size + " 份原执行回执。候选 " + basis.candidateOid
        + "，签发标准 SHA-256 " + basis.standard.sha256 + "。\n" + details.join("\n"), reverification.task.taskId);
      await Promise.all(details.map((summary, index) => recordWorkflowNotice(projectRoot, chief, {
        ref: "evidence-reverified-detail:" + reverification.key + ":" + index, summary, taskId: reverification.task.taskId,
      })));
    } else if (scope.a12bPrepareKey || scope.evidenceAuditKey) {
      await this.noteWorkflowException(view, chief, scope.binding.requestId, workspacePreparationSummary(view) ?? scope.reason, scope.origin.task.taskId);
    }
    const registration = this.deps.getRegisteredProjectLifecycle?.(projectRoot);
    const isRegistered = () => !!registration && this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === registration.selectionId;
    if (!scope.decision) {
      const offer = view.evidenceAudit?.missingEvidenceDecision;
      if (scope.reply && !scope.revisionLimitExhausted && !offer || !scope.options.length && !scope.replyRequest && !offer) return true;
      if (this.deps.customerInput) await presentBlockedScopeCard({ durable, view, chief, customer: this.deps.customerInput, isRegistered,
        preflightIsolatedRetest: (projection, disposition, observation) => preflightDesktopA11IsolatedRecovery(projection, disposition, this.deps, observation),
        executeDecision: this.port.durableDecisionExecutor(projectRoot, view.metadata.runtime) });
      else await this.noteWorkflowException(view, chief, "workflow-blocked-scope-card-unavailable", mainT("main.durableWorkflow.dispatch.scopeCardUnavailable"), scope.origin.task.taskId);
      return true;
    }
    if (scope.decision.option === "wait" && scope.replyRequest && isRegistered()) {
      await this.noteWorkflowException(view, chief, `${scope.replyRequest.requestId}:reply-entry`,
        mainT("main.durableWorkflow.historicalWaitReplyHint", { command: BLOCKED_SCOPE_REPLY_COMMAND }), scope.origin.task.taskId);
    }
    if (scope.decision.option === "wait" && view.evidenceAudit?.missingEvidenceDecision && this.deps.customerInput) {
      await presentBlockedScopeCard({ durable, view, chief, customer: this.deps.customerInput, isRegistered,
        executeDecision: this.port.durableDecisionExecutor(projectRoot, view.metadata.runtime) });
    }
    if (scope.a11DispositionKey || scope.a12bPrepareKey || !isRegistered() || scope.decision.option === "stop") return true;
    const choice = scope.decision.option;
    const evidenceRepair = !!scope.evidenceAuditKey && choice === "rework" && !!scope.evidenceRework;
    if (scope.evidenceAuditKey && choice !== "route" && !evidenceRepair && (choice !== "compromise" || !scope.evidenceCompromise)) return true;
    const runtime = this.durableRuntime(view);
    const isCurrent = () => {
      const latest = store.lookup(ref);
      return isRegistered() && latest?.status === "waiting" && latest.engine === "healthy" && latest.stepId === view.stepId && latest.attempt === view.attempt
        && latest.blockedRouting?.binding.requestId === scope.binding.requestId && latest.blockedRouting.binding.generation === scope.binding.generation
        && latest.blockedRouting.binding.digest === scope.binding.digest && latest.blockedRouting.decision?.option === scope.decision?.option;
    };
    const revision = view.documentRevision;
    const scopeRevision = !scope.evidenceAuditKey || revision?.origin.stepId === scope.origin.stepId && revision.origin.entry === scope.origin.entry
      && revision.origin.attempt === scope.origin.attempt && revision.origin.taskId === scope.origin.task.taskId
      && revision.path === scope.document.path && revision.original?.sha256 === scope.document.sha256 ? revision : undefined;
    if (choice === "wait" || choice === "route" || evidenceRepair || scopeRevision?.status === "resumed") {
      const resumed = await store.resumeBlockedScopeChange(ref, scope.binding.requestId,
        choice === "wait" ? desktopVerificationPreflight(this.deps, runtime) : undefined, isCurrent);
      if (resumed.ok && !store.lookup(ref)?.blockedRouting) durable.activate();
      else if (!resumed.ok && (choice === "route" || evidenceRepair)) await this.noteWorkflowException(view, chief, resumed.code, resumed.message, scope.origin.task.taskId);
      return true;
    }
    if (scopeRevision && await this.syncDocumentRevision(view, chief, convener)) return true;
    const { parent } = operationsTasks(view);
    if (!parent || parent.roleId !== convener || parent.taskId !== scope.origin.task.taskId || !isCurrent()) return true;
    const wake = `a11-scope-revise:${scope.binding.requestId}`;
    const sent = store.listEffects(ref, "model-send").find(effect => effect.intent.key === `model:${wake}`);
    const session = this.sessions.get(this.sessionKey(projectRoot, parent.roleId, runtime));
    if (!session?.busy && !session?.origins.running) {
      if (sent?.state === "succeeded") {
        await this.noteWorkflowException(view, chief, "workflow-scope-revision-request-missing", mainT("main.durableWorkflow.dispatch.documentRevisionRequestMissing"), parent.taskId);
      } else if (!sent || sent.state === "not-started") {
        const proposed = scope.evidenceCompromise;
        const reviewOnly = evidenceReviewOnlyExplanation(scope);
        const text = `${roleText.dispatch.documentRevisionOperatorInstruction[0]}${scope.document.path}${roleText.dispatch.documentRevisionOperatorInstruction[1]}${scope.document.sha256}${roleText.dispatch.documentRevisionOperatorInstruction[2]}${parent.taskId}${roleText.dispatch.documentRevisionOperatorInstruction[3]}${reviewOnly ? "\n" + reviewOnly : proposed
          ? `${roleText.dispatch.evidenceCompromiseReissueInstruction[0]}${proposed.requirementIds.join("、")}${roleText.dispatch.evidenceCompromiseReissueInstruction[1]}${proposed.paths.join("、")}${roleText.dispatch.evidenceCompromiseReissueInstruction[2]}` : ""}`;
        const review = view.assessmentDisposition;
        if (review?.kind === "scope" && review.scopeRevision && view.attempt === review.task.stageAttempt + 1) {
          await this.materializeDurableTask(view, { taskId: parent.taskId, sourceRoleId: "application", roleId: parent.roleId, stage: "A11",
            binding: parent.task, details: { ...parent.dispatch, text }, sideEffect: "read-only", operationKey: wake });
        } else await this.queueDurablePrompt(view, parent.roleId, "application", text, runtime, wake, undefined, parent.task, parent.taskId);
      }
    }
    return true;
  }

  private async deliverAssessmentDisposition(view: DurableProjection, chief: string, disposition: DurableAssessmentDisposition): Promise<void> {
    const { reportDocument, basis, kind, task, reason } = disposition;
    const ref = `assessment-disposition:${disposition.key}`;
    const noticeKey = JSON.stringify([view.projectRoot, chief, ref]);
    const active = this.assessmentNotices.get(noticeKey);
    if (active) return active;
    const summary = `${roleText.dispatch.assessmentDispositionReportLabel} ${reportDocument.path} (${reportDocument.sha256})\n`
      + `${basis.candidateOid} · #${basis.generation} · ${roleText.dispatch.assessmentDispositionActions[kind]} ${shortenText(reason, 300)}`;
    const durable = this.deps.durableWorkflow!;
    const writing = recordWorkflowNotice(view.projectRoot, chief, { ref, summary, taskId: task.taskId }).then(async notice => {
      if (notice === "recorded") this.emitDeliveryNote(view.projectRoot, this.durableRuntime(view), chief, task.roleId, summary);
      if (notice === "failed") return;
      const store = await durable.store();
      const current = () => {
        const live = store.lookup(view.ref);
        return live?.status === "waiting" && live.engine === "healthy" && live.stepId === view.stepId && live.attempt === view.attempt
          && live.assessmentDisposition?.key === disposition.key && !live.assessmentDisposition.notified;
      };
      if (!current()) return;
      const saved = await store.acknowledgeAssessmentDisposition(view.ref, disposition.key, current);
      if (saved.ok) durable.activate();
      else await this.noteWorkflowException(view, chief, saved.code, saved.message, task.taskId);
    }).finally(() => this.assessmentNotices.delete(noticeKey));
    this.assessmentNotices.set(noticeKey, writing);
    return writing;
  }

  private async syncDocumentRevision(view: DurableProjection, chief: string, convener: string): Promise<boolean> {
    const revision = view.documentRevision;
    if (!revision) return false;
    const durable = this.deps.durableWorkflow!;
    const store = await durable.store();
    const runtime = this.durableRuntime(view);
    const { parent } = operationsTasks(view);
    if (!parent || parent.taskId !== revision.origin.taskId) return false;
    if (revision.status !== "awaiting-approval") closeDocumentRevisionCard(durable, view.projectRoot);
    switch (revision.status) {
      case "withdrawing":
        await this.noteWorkflowException(view, chief, "revision-withdrawing:" + revision.id,
          roleText.documentRevision.withdrawalPending, revision.task.taskId);
        return true;
      case "withdrawn":
        return false;
      case "pending":
      case "blocked": {
        if (revision.correction && revision.status === "pending") {
          await this.syncDocumentRevisionCorrection(view, chief);
          break;
        }
        const retryKey = evidenceRevisionFormatRetryPrefix + revision.id;
        const reviewOnly = evidenceRevisionDispositionKey(view, revision.task.taskId, revision.task)
          ?? evidenceRevisionDispositionKey(view, retryKey, revision.task);
        if (revision.status === "blocked" && !reviewOnly) {
          await this.noteWorkflowException(view, chief, "revision-blocked:" + revision.id,
            revision.blockedReason ?? mainT("main.durableWorkflow.dispatch.documentRevisionResumeFailed", { path: revision.path }), revision.task.taskId);
          break;
        }
        const operations = this.sessions.get(this.sessionKey(view.projectRoot, convener, runtime));
        if (operations?.busy || operations?.origins.running) return true;
        if (revision.task.stage === "readonly" || !view.flowId) break;
        const operationKey = reviewOnly ? await this.documentRevisionAuthorOperation(view, chief, runtime) : revision.task.taskId;
        if (!operationKey) break;
        let correction = operationKey !== revision.task.taskId ? roleText.dispatch.evidenceRevisionFormatRetry : "";
        if (operationKey === evidenceRevisionBehaviorLengthRetryPrefix + revision.id) {
          const repair = revision.behaviorLengthRepair;
          const draft = repair && store.getEvidence(view.ref, repair.draft) as { content?: string;
            originalBehaviors?: readonly { index: number; behavior: string }[] } | undefined;
          if (!repair || typeof draft?.content !== "string") {
            await this.noteWorkflowException(view, chief, "revision-behavior-length-draft:" + revision.id,
              roleText.dispatch.evidenceRevisionBehaviorLengthDraftUnavailable, revision.task.taskId);
            break;
          }
          const behaviors = new Map(draft.originalBehaviors?.map(item => [item.index, item.behavior]));
          const rows = repair.diagnostics.map(item => [item.stage, item.requirementId, "条目 #" + item.index,
            "behavior " + item.actualLength + " 字符（上限 " + item.limit + "）", JSON.stringify(behaviors.get(item.index))].join(" ").trimEnd());
          const example = { behaviorEdits: repair.diagnostics.map(({ index }) => ({ index, behavior: roleText.dispatch.evidenceRevisionBehaviorLengthExampleValue })) };
          correction = "\n" + roleText.dispatch.evidenceRevisionBehaviorLength + "\n" + rows.join("\n")
            + "\n" + roleText.dispatch.evidenceRevisionBehaviorLengthPayload + "\n" + JSON.stringify(example);
          if (repair.diagnostics.some(item => !behaviors.has(item.index))) {
            correction += "\n" + roleText.dispatch.evidenceRevisionBehaviorLengthDraft + "\n" + JSON.stringify(draft.content);
          }
        }
        await this.materializeDurableTask(view, {
          ...(operationKey !== revision.task.taskId ? { operationKey } : {}),
          taskId: revision.task.taskId, sourceRoleId: "application", roleId: revision.roleId,
          stage: revision.task.stage, binding: revision.task, sideEffect: "docs", parentTaskId: parent.taskId,
          details: { flowId: view.flowId, actor: "application", text: `${roleText.dispatch.pauseOperationsTaskForRevision[0]}${parent.taskId}${roleText.dispatch.pauseOperationsTaskForRevision[1]}${revision.path}${roleText.dispatch.pauseOperationsTaskForRevision[2]}` +
            `${roleText.dispatch.reviseOriginalGovernanceFileInstruction[0]}${revision.reason}${roleText.dispatch.reviseOriginalGovernanceFileInstruction[1]}` +
            roleText.dispatch.isolatedRevisionCandidateInstruction + correction + (reviewOnly && !operationKey.startsWith(evidenceRevisionBehaviorLengthRetryPrefix)
              ? roleText.dispatch.evidenceReviewOnlyRevisionAuthor : "") },
        });
        break;
      }
      case "awaiting-approval": {
        const registration = this.deps.getRegisteredProjectLifecycle?.(view.projectRoot);
        if (this.deps.customerInput) await presentDocumentRevisionCard({ durable, view, revision, chief,
          customer: this.deps.customerInput, executeDecision: this.port.durableDecisionExecutor(view.projectRoot, view.metadata.runtime),
          isRegistered: () => !!registration && this.deps.getRegisteredProjectLifecycle?.(view.projectRoot)?.selectionId === registration.selectionId,
          isWithdrawalIdle: () => ![...this.sessions.values()].some(session => session.projectRoot === view.projectRoot
            && (session.roleId === revision.roleId || session.roleId === parent.roleId) && (session.busy || session.origins.running)) });
        else await this.noteWorkflowException(view, chief, `revision-card-unavailable:${revision.id}`, mainT("main.durableWorkflow.dispatch.documentRevisionCardUnavailable"), revision.task.taskId);
        break;
      }
      case "ready":
      case "applying": {
        const result = await store.resumeDocumentRevision(view.ref);
        if (!result.ok) await this.noteWorkflowException(view, chief, `revision:${revision.id}:${result.code}`, result.message, revision.task.taskId);
        break;
      }
      case "resumed": {
        const key = `a11-revision-resume:${revision.id}`;
        const sent = store.listEffects(view.ref, "model-send").find(effect => effect.intent.key === `model:${key}`);
        if (sent?.state === "succeeded") return false;
        const review = view.assessmentDisposition;
        const resumed = review?.kind === "scope" && review.scopeRevision ? nextOperationsDelivery(store, view, false) : undefined;
        await this.queueDurablePrompt(view, convener, "application",
          `${roleText.dispatch.documentRevisionOperationsResumed[0]}${revision.path}${roleText.dispatch.documentRevisionOperationsResumed[1]}${parent.taskId}${roleText.dispatch.documentRevisionOperationsResumed[2]}` +
          `${roleText.dispatch.verifyNewGovernanceEvidenceInstruction[0]}${resumed?.task.taskId === parent.taskId ? resumed.text
            : view.evidenceAudit?.state === "collecting" ? evidenceOperatorInstructions(view) : ""}`, runtime, key, undefined, parent.task, parent.taskId);
        break;
      }
    }
    return true;
  }

  private async syncDocumentRevisionCorrection(view: DurableProjection, chief: string): Promise<void> {
    const { ref, projectRoot } = view;
    const revision = view.documentRevision!;
    const correction = revision.correction!;
    const { task } = revision;
    const { runtime } = correction;
    if (!isRuntimeKind(runtime)) return;
    const durable = this.deps.durableWorkflow!;
    const store = await durable.store();
    const selection = this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId;
    const modelKey = documentRevisionCorrectionModelKey(correction.key);
    const current = () => !!selection && this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === selection
      && !!documentRevisionCorrectionForDelivery(store.lookup(ref), modelKey, task, runtime)
      && ![...this.sessions.values()].some(session => session.projectRoot === projectRoot && session.roleId === task.roleId
        && (session.busy || session.origins.running));
    if (!current()) return;
    const effects = store.listEffects(ref, "model-send");
    const note = (code: string, reason: string) => this.noteWorkflowException(view, chief, code + ":" + correction.key, reason, task.taskId);
    const attempt = effects.find(row => row.intent.key === modelKey);
    if (attempt) {
      if (attempt.state === "claimed" && current()) {
        const settled = await store.settleEffect(ref, { key: modelKey, token: attempt.token, outcome: "unknown",
          evidence: roleText.documentRevision.returnCorrectionUncertain });
        if (settled.ok) durable.activate();
      }
      await note("revision-correction-attempted", attempt.state === "succeeded" ? roleText.documentRevision.returnCorrectionMissingCandidate
        : attempt.result?.evidence ?? roleText.documentRevision.returnCorrectionUncertain);
      return;
    }
    const prior = effects.find(row => row.intent.key === correction.originalEffectKey);
    const priorTurn = prior && evidenceRevisionAuthorTurn(view, prior, correction.originalEffectKey.slice("model:".length), runtime);
    if (priorTurn !== correction.originalTurnId) return note("revision-correction-old-delivery", roleText.documentRevision.returnCorrectionOldTurn);
    const previous = this.sessions.get(this.sessionKey(projectRoot, task.roleId, runtime))?.origins.byTurn.get(priorTurn);
    const ended = previous?.taskId === task.taskId && previous.settled ? previous.outcome : undefined;
    const log = ended ? undefined : await readRoleLog(projectRoot, { roleId: task.roleId, limit: ROLE_ACTIVITY_MAX_LIMIT });
    const outcome = ended ?? (log?.ok ? log.entries.findLast(row => row.kind === "turn.end" && row.turnId === priorTurn)?.status : undefined);
    if (!current()) return;
    if (outcome !== "completed" && outcome !== "aborted") return note("revision-correction-old-turn", roleText.documentRevision.returnCorrectionOldTurn);
    const verified = await store.verifyDocumentRevisionCorrection(ref, revision.id, correction.key);
    if (!current()) return;
    if (!verified.ok) return note("revision-correction-basis", verified.message);
    const data = { original: correction.original, requirementId: correction.requirementId, index: correction.index,
      originalBehavior: correction.originalBehavior, requiredFinalClause: correction.clause, customerReason: correction.reason };
    const example = { behaviorEdits: [{ index: correction.index, behavior: roleText.documentRevision.returnCorrectionExampleValue }] };
    const text = [roleText.documentRevision.returnCorrectionTitle + " #" + task.taskId,
      roleText.documentRevision.returnCorrectionInstruction, roleText.documentRevision.returnCorrectionOriginalBehavior,
      JSON.stringify(data), JSON.stringify(example)].join("\n");
    await this.queueDurablePrompt(view, task.roleId, "application", text, runtime, modelKey.slice("model:".length), undefined, task, task.taskId);
  }

  private async documentRevisionAuthorOperation(view: DurableProjection, chief: string, runtime: RuntimeKind): Promise<string | undefined> {
    const revision = view.documentRevision!;
    const { ref, projectRoot } = view;
    const store = await this.deps.durableWorkflow!.store();
    const formatKey = evidenceRevisionFormatRetryPrefix + revision.id;
    const lengthKey = evidenceRevisionBehaviorLengthRetryPrefix + revision.id;
    const registration = this.deps.getRegisteredProjectLifecycle?.(projectRoot);
    const session = () => this.sessions.get(this.sessionKey(projectRoot, revision.roleId, runtime));
    const busy = () => !!(session()?.busy || session()?.origins.running) || [...this.sessions.values()].some(entry =>
      entry.projectRoot === projectRoot && entry.roleId === revision.roleId && (entry.busy || entry.origins.running));
    const current = () => !!registration && this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === registration.selectionId
      && !!evidenceRevisionDispositionKey(store.lookup(ref), formatKey, revision.task) && !busy();
    if (!current()) return;
    const originalKey = revision.task.taskId;
    const effect = (key: string) => store.listEffects(ref, "model-send").find(row => row.intent.key === "model:" + key);
    const original = effect(originalKey);
    if (!original || original.state === "not-started") return revision.status === "pending" ? originalKey : undefined;
    const previous = effect(formatKey);
    const length = effect(lengthKey);
    const observed = length ?? previous ?? original;
    const observedKey = length ? lengthKey : previous ? formatKey : originalKey;
    const turnId = evidenceRevisionAuthorTurn(view, observed, observedKey, runtime);
    const note = (reason: string) => this.noteWorkflowException(view, chief, "revision:" + observedKey, reason, originalKey);
    if (!turnId) {
      await note(observed.result?.evidence || roleText.dispatch.evidenceRevisionFormatUncertain);
      return;
    }
    const origin = session()?.origins.byTurn.get(turnId);
    const settledOutcome = origin?.taskId === originalKey && origin.settled ? origin.outcome : undefined;
    const legacyProofNeeded = !!previous && !length && !revision.behaviorLengthRepair && runtime === "claude";
    const log = !settledOutcome || legacyProofNeeded ? await readRoleLog(projectRoot, { roleId: revision.roleId, limit: ROLE_ACTIVITY_MAX_LIMIT }) : undefined;
    const ended = log?.ok ? log.entries.findLast(row => row.kind === "turn.end" && row.turnId === turnId) : undefined;
    const outcome = settledOutcome ?? ended?.status;
    const unchanged = () => current() && effect(formatKey)?.state === previous?.state && effect(lengthKey)?.state === length?.state;
    if (!unchanged() || !outcome) return;
    if (length) {
      await note(roleText.dispatch.evidenceRevisionBehaviorLengthFinished + outcome);
      return;
    }
    if (outcome !== "completed" && outcome !== "aborted") {
      await note(roleText.dispatch.evidenceRevisionFormatOriginalFailed + outcome);
      return;
    }
    if (!previous) return formatKey;
    const repair = revision.behaviorLengthRepair;
    if (repair?.runtime === runtime && repair.turnId === turnId && repair.diagnostics.length
      && evidenceRevisionDispositionKey(store.lookup(ref), lengthKey, revision.task)) return lengthKey;
    if (legacyProofNeeded && ended && await this.importHistoricalRevisionBehaviorLength(view, previous, turnId, ended.at, log, unchanged)) return;
    if (unchanged()) await note(roleText.dispatch.evidenceRevisionBehaviorLengthProofUnavailable);
  }

  private async importHistoricalRevisionBehaviorLength(view: DurableProjection, previous: DurableEffectRecord, turnId: string,
    endedAt: string, log: RoleLogReadResult | undefined, isCurrent: () => boolean): Promise<boolean> {
    const revision = view.documentRevision!;
    const { ref, projectRoot } = view;
    const deliveryInputDigest = previous.intent.expected?.inputDigest;
    if (!log?.ok || typeof deliveryInputDigest !== "string") return false;
    const denied = log.entries.findLast(row => row.kind === "tool.denied" && row.tool === "submit_document_revision"
      && row.turnId === turnId && Date.parse(row.at) <= Date.parse(endedAt)
      && row.summary.includes(roleText.dispatch.evidenceRevisionLegacyBehaviorLengthRejection));
    if (!denied || !isCurrent()) return false;
    const rejections = await this.readRoleDocumentRevisionRejections?.({ projectRoot, roleId: revision.roleId, runtime: "claude",
      deliveryInputDigest, deniedAt: denied.at, endedAt }).catch(() => undefined);
    if (!rejections?.length || !isCurrent()) return false;
    const durable = this.deps.durableWorkflow!;
    const store = await durable.store();
    for (const historical of rejections) {
      if (!isCurrent()) return false;
      const saved = await store.submitDocumentRevision(ref, { revisionId: revision.id, content: historical.content,
        source: { roleId: revision.roleId, originId: turnId, parentTaskId: revision.task.taskId } }, isCurrent, {
        runtime: "claude", nativeSessionId: historical.nativeSessionId, toolUseId: historical.toolUseId,
        rejectionText: historical.rejectionText, deliveryInputDigest,
      });
      if (saved.ok && saved.value.behaviorLengthRepair) {
        durable.activate();
        return true;
      }
    }
    return false;
  }

  private async closeReportedStandard(view: DurableProjection, chief: string, pending: DurablePendingTask,
    reportKey: string, documents?: readonly DurableEvidenceRef[]): Promise<void> {
    const durable = this.deps.durableWorkflow!;
    const key = JSON.stringify([view.projectRoot, view.ref.instanceId, pending.taskId, reportKey]);
    if (this.closingStandards.has(key)) return;
    this.closingStandards.add(key);
    try {
      const saved = await closeWorkflowTask(durable, view, pending, "accepted", documents);
      if (!saved.ok) return this.noteWorkflowException(view, chief, saved.code, saved.message, pending.taskId);
      if (saved.value.state === "ignored") return;
      durable.activate();
      const rework = (await durable.store()).lookup(view.ref)?.standardRework;
      if (rework?.exhausted && rework.task.taskId === pending.taskId && rework.reportKey === reportKey) {
        const original = rework.original ? rework.original.path + " SHA-256 " + rework.original.sha256 : rework.expectedPath + "（缺失）";
        const summary = "A12a 已用完 " + rework.retriesUsed + " 次自动返工。原回交 " + reportKey + "。标准 " + original + "。" + rework.diagnostic.message;
        await this.noteWorkflowException(view, chief, rework.diagnostic.code, summary, pending.taskId);
      }
    } finally {
      this.closingStandards.delete(key);
    }
  }

  private async syncAcceptedMissingEvidenceClose(view: DurableProjection, convener: string): Promise<boolean> {
    const wake = acceptedMissingEvidenceOperationsWake(view);
    if (!wake) return false;
    const { parent, collector, accepted, basis, key, closeKey, progress, runtime } = wake;
    const { projectRoot, ref } = view;
    const selection = this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId;
    if (!selection || parent.roleId !== convener) return true;
    const store = await this.deps.durableWorkflow!.store();
    const live = acceptedMissingEvidenceOperationsWake(store.lookup(ref));
    const effects = store.listEffects(ref, "model-send");
    const consumed = store.listCapabilityEvents(ref).flatMap(({ event, receipt }) => receipt.state === "consumed" ? [event] : []);
    if (this.deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId !== selection || live?.key !== key || live.runtime !== runtime
      || !workflowTaskBindingMatches(live.parent.task, parent.task) || !workflowTaskBindingMatches(live.collector.task, collector.task)
      || accepted.some(row => !consumed.some(event => event.key === row.decisionKey && event.source.roleId === "host"
        && event.input.kind === "customer-missing-evidence-accepted" && event.input.rows.some(item => item.rowId === row.rowId)))
      || effects.some(row => row.intent.key === "model:" + key && row.state !== "not-started")
      || [...this.sessions.values()].some(row => row.projectRoot === projectRoot && row.roleId === parent.roleId && (row.busy || row.origins.running))) return true;
    if (progress && !consumed.some(event => event.key === closeKey && event.stepId === view.stepId && event.attempt === view.attempt
      && event.flowId === view.flowId && event.source.roleId === parent.roleId && event.source.parentTaskId === parent.taskId
      && event.input.kind === "evidence-collection-closed" && event.input.outcome === "accepted"
      && workflowTaskBindingMatches(event.input.task, collector.task) && workflowTaskBindingMatches(event.input.parentTask, parent.task)
      && effects.some(row => row.state === "succeeded" && isOperationsParentEffect(row, parent)
        && row.result?.result?.turnId === event.source.originId))) return true;
    const text = progress ? [
      "原取证任务已正式关门。只读核对后用 submit_report 完成原 A11 运营汇总，明确保留客户接受未验证项及决定引用。",
      JSON.stringify({ closeKey, basis, accepted, workItems: operationsTasks(view).children.filter(row => row.state === "accepted" && row.workItemId)
        .map(row => ({ workItemId: row.workItemId, taskId: row.taskId, commitOid: row.commitOid, reportKey: row.report?.key })), inherited: view.implementationRepair?.inherited }),
    ] : [
      "所选缺证已由本人逐项接受，当前无未处置缺项。请只读核对同一候选、原取证正式报告、真实证据和客户接受未验证项。",
      JSON.stringify({ taskId: collector.taskId, reportKey: collector.report?.key, basis, accepted }),
      "对原取证任务 #" + collector.taskId + " 调用 close_created_task，outcome 选 accepted。收到正式关门回执后结束本回合。",
    ];
    text.push("不修改项目、不运行命令或后台任务、不重跑测试、不重新派工。A12b 由应用在原 A11 正式收口后按原门派发。");
    await this.queueDurablePrompt(view, parent.roleId, "application", text.join("\n"), runtime, key, undefined, parent.task, parent.taskId);
    return true;
  }

  private async syncWorkflowGraphTasks(view: DurableProjection, chief: string, convener: string): Promise<void> {
    if (view.action === "independent-standard" && view.standardRework) {
      const rework = view.standardRework;
      await mirrorStandardWorkflowClosure(view, rework.task, rework.exhausted ? "rejected" : "rework");
    }
    if (view.action === "operations-environment-recovery") return this.syncEnvironmentRecovery(view);
    if (view.action === "operations-implementation") {
      const review = view.assessmentDisposition;
      const scopeRevision = review?.kind === "scope" && !!review.scopeRevision && view.attempt === review.task.stageAttempt + 1;
      if (scopeRevision && view.documentRevision?.status !== "resumed" && view.documentRevision?.status !== "withdrawn") return;
      const runtime = this.durableRuntime(view);
      const incomplete = view.blockedRoutingEnabled && operationsTasks(view).children.find(task => task.state === "pending" && !task.workOrder && !task.evidenceWorkOrder);
      if (incomplete) {
        await this.noteWorkflowException(view, chief, "workflow-implementation-order-missing", mainT("main.durableWorkflow.dispatch.a11WorkOrderMissing"), incomplete.taskId);
        return;
      }
      const durable = this.deps.durableWorkflow!;
      const store = await durable.store();
      if (view.executionContract) {
        const selection = () => this.deps.getRegisteredProjectLifecycle?.(view.projectRoot)?.selectionId;
        const selected = selection();
        const integrated = await integrateClosedContractWork(store, view, () => !!selected && selection() === selected);
        if (!integrated.ok) {
          if (integrated.code !== "execution-git-busy" && integrated.code !== "execution-contract-integration-busy") {
            await this.noteWorkflowException(view, chief, integrated.code, integrated.message);
          }
          return;
        }
        if (integrated.value !== "continue") {
          if (integrated.value === "settled") durable.activate();
          return;
        }
      }
      if (await this.syncAcceptedMissingEvidenceClose(view, convener)) return;
      const restored = evidenceReverifiedOperationsWake(view) ?? evidenceReverifiedOperationsWake(view, "accepted");
      if (restored) {
        const { parent, collector, proof, key, closeKey } = restored;
        const progress = collector.state === "accepted";
        const selection = this.deps.getRegisteredProjectLifecycle?.(view.projectRoot)?.selectionId;
        const latest = store.lookup(view.ref);
        const live = evidenceReverifiedOperationsWake(latest, progress ? "accepted" : "reported");
        const prior = consumedEvidenceReverification(store, view)?.event.input;
        if (!selection || parent.roleId !== convener || prior?.kind !== "evidence-collection-revalidated" || prior.missing.length
          || live?.key !== key
          || !workflowTaskBindingMatches(live.parent.task, parent.task) || live.runtime !== restored.runtime
          || store.listEffects(view.ref, "model-send").some(row => row.intent.key === "model:" + key && row.state !== "not-started")
          || [...this.sessions.values()].some(row => row.projectRoot === view.projectRoot && row.roleId === parent.roleId
            && (row.busy || row.origins.running))) return;
        const effects = store.listEffects(view.ref, "model-send");
        if (progress && !store.listCapabilityEvents(view.ref).some(({ event, receipt }) => receipt.state === "consumed"
          && event.key === closeKey && event.stepId === view.stepId && event.attempt === view.attempt && event.flowId === view.flowId
          && event.source.roleId === parent.roleId && event.source.parentTaskId === parent.taskId
          && event.input.kind === "evidence-collection-closed" && event.input.outcome === "accepted"
          && event.input.reportKey === proof.reportKey && workflowTaskBindingMatches(event.input.task, collector.task)
          && workflowTaskBindingMatches(event.input.parentTask, parent.task)
          && effects.some(row => row.state === "succeeded" && isOperationsParentEffect(row, parent)
            && row.result?.result?.turnId === event.source.originId))) return;
        const text = progress ? [
          "原取证任务已正式关门，证据复核已收口。只读核对后用 submit_report 完成原 A11 运营汇总。",
          JSON.stringify({ closeKey, basis: proof.basis, workItems: operationsTasks(view).children
            .filter(row => row.state === "accepted" && row.workItemId).map(row => ({
              workItemId: row.workItemId, taskId: row.taskId, commitOid: row.commitOid, reportKey: row.report?.key,
            })), inherited: view.implementationRepair?.inherited }),
          "请引用原已接受的工作项、候选提交和取证关门回执。不修改项目、不运行命令或后台任务、不重跑测试、不重新派工。",
        ].join("\n") : [
          "原取证报告已按当前签发标准正式复核，证据全部覆盖。请只读核对同一候选与原回执，并通过正式入口收口。",
          JSON.stringify({ operation: proof.key, taskId: collector.taskId, reportKey: proof.reportKey, basis: proof.basis }),
          "对原取证任务 #" + collector.taskId + " 调用 close_created_task，outcome 选 accepted。收到正式关门回执后结束本回合，由原流程继续唤起 A11 运营汇总。",
          "不修改项目、不运行命令或后台任务、不重跑测试、不重新派工。A12b 由应用等正式收口后按原门派发。",
        ].join("\n");
        await this.queueDurablePrompt(view, parent.roleId, "application", text, restored.runtime, key, undefined, parent.task, parent.taskId);
        return;
      }
      if (view.executionContract) await Promise.all(operationsTasks(view).children.filter(task => task.state === "pending" && task.contractWorktree).map(async child => {
        const order = nextOperationsDelivery(store, view, false, child.taskId);
        if (!order || order.task.taskId !== child.taskId) return;
        await this.materializeDurableTask(view, { taskId: child.taskId, sourceRoleId: "application", roleId: child.roleId, stage: "A11",
          binding: child.task, modulePaths: child.modulePaths, parentTaskId: child.task.parentTaskId, sideEffect: "code", details: { ...child.dispatch, text: order.text } });
      }));
      const next = nextOperationsDelivery(store, view, this.sessions.get(this.sessionKey(view.projectRoot, convener, runtime))?.busy ?? false);
      if (!next) return;
      const { task, text, wake } = next;
      if (scopeRevision && task.taskId === view.documentRevision?.origin.taskId && !wake) return;
      if (view.blockedRoutingEnabled && task.workOrder) {
        const registration = this.deps.getRegisteredProjectLifecycle?.(view.projectRoot);
        const owner = await preflightDesktopImplementationOwner(view.projectRoot, task.roleId, task.workOrder.paths, this.deps);
        if (!owner.ok) {
          const recovery = view.a11Disposition;
          if (recovery?.isolatedRecovery && recovery.state === "resumed" && wake?.key === a11ResumeKey(recovery.key)
            && workflowTaskBindingMatches(task.task, recovery.childTask)
            && (owner.code === "workflow-implementation-owner-unavailable" || owner.code === "workflow-implementation-owner-denied")) {
            const current = () => {
              const live = store.lookup(view.ref);
              const session = this.sessions.get(this.sessionKey(view.projectRoot, task.roleId, runtime));
              return !!registration && this.deps.getRegisteredProjectLifecycle?.(view.projectRoot)?.selectionId === registration.selectionId
                && !session?.busy && !session?.origins.running && live?.status === "waiting" && live.engine === "healthy"
                && live.stepId === view.stepId && live.attempt === view.attempt && live.a11Disposition?.key === recovery.key
                && live.a11Disposition.generation === recovery.generation && live.a11Disposition.state === "resumed"
                && live.pendingTasks?.some(item => item.state === "pending" && !item.report
                  && workflowTaskBindingMatches(item.task, recovery.childTask)) === true
                && !store.listEffects(view.ref, "model-send").some(effect => effect.intent.key === `model:${wake.key}`
                  && effect.state !== "not-started");
            };
            if (current() && (await store.failA11Retest(view.ref, recovery.key, owner.message, current)).ok) {
              durable.activate();
              return;
            }
          }
          await this.noteWorkflowException(view, chief, owner.code, owner.message, task.taskId);
          return;
        }
      }
      if (wake) return this.queueDurablePrompt(view, task.roleId, wake.sourceRoleId, text, runtime, wake.key, undefined, task.task, task.taskId);
      return this.materializeDurableTask(view, { taskId: task.taskId, sourceRoleId: "application", roleId: task.roleId, stage: "A11",
        binding: task.task, modulePaths: task.modulePaths, details: { ...task.dispatch, text }, sideEffect: task.workItemId ? "code" : "read-only",
        parentTaskId: task.workItemId || task.evidenceWorkOrder ? task.task.parentTaskId : undefined });
    }
    const pending = view.pendingTasks?.find(task => task.stepId === view.stepId && task.attempt === view.attempt &&
      task.dispatch.actor === "application" && task.task.stage !== "readonly" && !task.evidenceWorkOrder);
    if (!pending || pending.task.stage === "readonly") return;
    const stage = pending.task.stage;
    const store = await this.deps.durableWorkflow!.store();
    const candidateOid = graphImplementationTip(store, view);
    if (pending.state === "pending") {
      if (stage === "A12b" && !view.evidenceAuditEnabled && !view.evidenceAudit?.legacy && !view.acceptanceWorkspace?.preparationGate && await holdDesktopUnavailableAssessment(this.deps.durableWorkflow!, view, pending, this.deps, this.durableRuntime(view),
        (code, message) => this.noteWorkflowException(view, chief, code, message, pending.taskId))) return;
      const events = store.listCapabilityEvents(view.ref);
      const proposalCard = events.findLast(row => row.receipt.state === "consumed" && row.event.input.kind === "card-prepared" &&
        row.event.input.card.cardKind === "proposal")?.event.input;
      const proposal = proposalCard?.kind === "card-prepared" ? events.findLast(row => row.receipt.state === "consumed" &&
        row.event.input.kind === "card-decided" && row.event.input.decision === "approve" &&
        row.event.input.requestId === proposalCard.card.requestId)?.event.input : undefined;
      const proposalRequestId = proposal?.kind === "card-decided" ? proposal.requestId : undefined;
      if (stage === "A12b" && typeof candidateOid !== "string") {
        await this.noteWorkflowException(view, chief, "workflow-assessment-candidate-missing", mainT("main.durableWorkflow.dispatch.independentReviewCandidateMissing"), pending.taskId);
        return;
      }
      const candidate = stage === "A12b" ? `${roleText.dispatch.independentReviewReportSchema[0]}${candidateOid}${roleText.dispatch.independentReviewReportSchema[1]}`
        + (view.assessmentDispositionEnabled ? roleText.dispatch.assessmentDispositionReportSchema : "") : "";
      const verified = pending.verificationCapabilities ?? view.verificationCapabilities;
      if (stage === "A12a" && view.blockedRoutingEnabled && !verified) {
        await this.noteWorkflowException(view, chief, "workflow-verification-capabilities-missing", mainT("main.durableWorkflow.dispatch.independentReviewCapabilitiesMissing"), pending.taskId);
        return;
      }
      const capability = stage === "A12a" && view.blockedRoutingEnabled ? verificationStandardPrompt(verified, view.implementationItems)
        : stage === "A12b" && view.blockedRoutingEnabled ? verificationAssessmentPrompt(view.verificationPlan) : "";
      const contract = stage === "A12a" ? view.executionContract?.review : undefined;
      const signedStandard = contract ? `\n签发依据为已批准的契约 ${contract.contractSha256}。请完整保留以下每一项已签验收要求的行为、工单、来源和路径。若技术上无法签发，请通过正式回交说明实际差异。\n${JSON.stringify(contract.contract.acceptance, null, 2)}` : "";
      await this.materializeDurableTask(view, {
        taskId: pending.taskId, sourceRoleId: "application", roleId: pending.roleId, stage,
        binding: pending.task, modulePaths: pending.modulePaths,
        sideEffect: stage === "A11" ? "code" : stage === "A4" || stage === "A7" ? "read-only" : "docs",
        details: { ...pending.dispatch, text: `${pending.dispatch.text}\n${workflowRoleDuty(stage, pending.flowId, proposalRequestId, view.evidenceCollectorRoleId)}${candidate}${capability}${signedStandard}${pending.reviewWritePath ? `${roleText.dispatch.preflightEvidenceWritePath[0]}${pending.reviewWritePath}` : ""}` },
      });
      return;
    }
    if (pending.state !== "reported" || !pending.report || !["A5", "A8", "A11", "A12a", "A12b"].includes(stage)) return;
    if (view.assessmentDisposition?.task.taskId === pending.taskId && view.assessmentDisposition.reportKey === pending.report.key) return;
    const snapshot = store.getEvidence(view.ref, pending.report.evidence) as { handback?: TaskHandback; artifacts?: DurableEvidenceRef[] } | undefined;
    const report = snapshot?.handback;
    if (!report?.turnId || this.sessions.get(this.sessionKey(view.projectRoot, pending.roleId, this.durableRuntime(view)))?.busy) return;
    const effect = store.listEffects(view.ref, "model-send").find(row => row.intent.key === `model:${pending.taskId}`);
    if (effect?.state !== "succeeded" || report.turnId !== effect.result?.result?.turnId) return;
    if (stage === "A12a" && view.standardReworkEnabled && report.status === "completed") {
      if (report.origin === "submitted-report") await this.closeReportedStandard(view, chief, pending, pending.report.key, snapshot?.artifacts);
      return;
    }
    if (stage === "A12b") {
      const frozen = await closeDesktopAcceptanceWorkspace(store, view, pending.taskId);
      if (!frozen.ok) {
        await store.prepareEvidenceAudit(view.ref, { verifiedLegacyFailure: true });
        store.block(view.ref, frozen.code, frozen.message);
        return;
      }
    }
    let outcome: "accepted" | "rework" | "rejected" = report.status === "completed" ? "accepted" : "rejected";
    let documents = snapshot?.artifacts;
    let tipOid: string | undefined;
    if (stage === "A12a" || stage === "A12b") {
      const proof = await workflowReviewProof(store, view, stage, pending.flowId, report, documents, candidateOid);
      if (proof.ok) ({ documents, outcome, tipOid } = proof.value);
      else {
        await this.noteWorkflowException(view, chief, proof.code, proof.message, pending.taskId);
        if (stage === "A12b" && view.assessmentDispositionEnabled) return;
        outcome = "rejected";
        documents = undefined;
      }
    }
    if (stage === "A12b" && view.assessmentDispositionEnabled && outcome !== "accepted" && documents?.[0]) {
      const isCurrent = () => {
        const live = store.lookup(view.ref);
        return live?.status === "waiting" && live.engine === "healthy" && live.stepId === view.stepId && live.attempt === view.attempt
          && live.evidenceAudit?.basis.generation === view.evidenceAudit?.basis.generation
          && live.pendingTasks?.some(task => task.taskId === pending.taskId && task.report?.key === pending.report?.key) === true;
      };
      const saved = await store.recordAssessmentDisposition(view.ref,
        { task: pending.task, reportKey: pending.report.key, reportDocument: documents[0] }, isCurrent);
      if (saved.ok) this.deps.durableWorkflow!.activate();
      else await this.noteWorkflowException(view, chief, saved.code, saved.message, pending.taskId);
      return;
    }
    if (stage === "A12b" && outcome === "accepted" && !view.evidenceAuditEnabled) {
      const verified = await confirmAcceptanceEnvironmentAssessment(store, view, pending, report.turnId);
      const evidence = verified.ok ? await verifyDesktopAcceptanceWorkspaceEvidence(store, view, pending, report.turnId, report.evidence) : verified;
      if (!evidence.ok) {
        await store.prepareEvidenceAudit(view.ref, { verifiedLegacyFailure: true });
        store.block(view.ref, evidence.code, evidence.message);
        await this.noteWorkflowException(view, chief, evidence.code, evidence.message, pending.taskId);
        return;
      } else if (evidence.value.length) documents = [...documents ?? [], ...evidence.value];
    }
    if (stage === "A11" && outcome === "accepted") {
      const evidence = await this.refs.evidence.buildFixedCloseEvidence(view.projectRoot, pending.taskId, undefined);
      if (!evidence.ok || !evidence.evidence?.branchTipOid) {
        await this.noteWorkflowException(view, chief, "workflow-implementation-evidence-missing", evidence.ok ? mainT("main.durableWorkflow.dispatch.implementationCommitMissing") : evidence.message, pending.taskId);
        outcome = "rejected";
      } else {
        tipOid = evidence.evidence.branchTipOid;
        const review = store.listCapabilityEvents(view.ref).find(row => row.receipt.state !== "ignored" && row.event.stepId === view.stepId &&
          row.event.attempt === view.attempt && row.event.input.kind === "operator-report" && row.event.input.parentTaskId === pending.task.parentTaskId)?.event.input;
        if (review?.kind !== "operator-report") {
          const task: DurableTaskBinding = { ...pending.task, roleId: convener, taskId: pending.task.parentTaskId, parentTaskId: pending.taskId };
          const text = `${renderWorkReportPrompt(report)}${roleText.dispatch.operationsReviewCommitInstruction[1]}${tipOid}${roleText.dispatch.operationsReviewCommitInstruction[2]}`;
          await this.materializeDurableTask(view, { taskId: task.taskId, sourceRoleId: "application", roleId: convener, stage,
            details: { ...pending.dispatch, text }, binding: task, sideEffect: "read-only", operationKey: `graph-report:${pending.taskId}:${pending.report.key}` });
          return;
        }
        const reviewReport = store.getEvidence(view.ref, review.evidence) as { handback?: TaskHandback } | undefined;
        if (reviewReport?.handback?.status !== "completed") {
          await this.noteWorkflowException(view, chief, "workflow-implementation-review-blocked", reviewReport?.handback?.summary ?? mainT("main.durableWorkflow.dispatch.operationsReviewFailed"), pending.taskId);
          outcome = "rejected";
        }
      }
    }
    const durable = this.deps.durableWorkflow!;
    const saved = await closeWorkflowTask(durable, view, pending, outcome, documents, tipOid);
    if (!saved.ok) {
      await this.noteWorkflowException(view, chief, saved.code, saved.message, pending.taskId);
      const staticProofRejected = stage === "A12b" && (saved.code === "acceptance-workspace-static-startup-missing"
        || saved.code === "acceptance-workspace-static-check-required");
      const decisionProofRejected = (stage === "A12a" || stage === "A12b") && saved.code === "workflow-review-proposal-decision-mismatch";
      const browserProofRejected = stage === "A12b" && saved.code === "acceptance-workspace-browser-proof-required";
      const verificationProofRejected = stage === "A12b" && saved.code === "verification-assessment-proof-required";
      if (outcome === "accepted" && !(stage === "A12b" && view.assessmentDispositionEnabled)
        && (saved.code === "workflow-required-roles-incomplete" || staticProofRejected || decisionProofRejected || browserProofRejected || verificationProofRejected)) {
        const rejected = await closeWorkflowTask(durable, view, pending, "rejected");
        if (!rejected.ok) await this.noteWorkflowException(view, chief, rejected.code, rejected.message, pending.taskId);
      }
    }
  }

  private async syncEnvironmentRecovery(view: DurableProjection): Promise<void> {
    const recovery = view.acceptanceEnvironment;
    const parent = recovery?.parentTask;
    if (!parent || recovery.state !== "recovering") return;
    const operator = acceptanceEnvironmentTask(view, parent.roleId, parent.taskId, "parent");
    if (!operator || operator.state !== "pending") return;
    const durable = this.deps.durableWorkflow!;
    const store = await durable.store();
    const runtime = this.durableRuntime(view);
    const child = recovery.childTask && acceptanceEnvironmentTask(view, recovery.childTask.roleId, recovery.childTask.taskId, "child");
    const facts = store.listCapabilityEvents(view.ref).filter(row => row.receipt.state !== "ignored");
    if (facts.some(({ event }) => event.input.kind === "environment-recovery-settled"
      && event.input.settlement.parentTask.taskId === parent.taskId)) return;
    if (!child) {
      if (facts.some(({ event }) => event.input.kind === "environment-recovery-dispatch"
        && event.input.dispatch.parentTask.taskId === parent.taskId)) return;
      if (!recovery.eligibleRoleIds?.length) {
        await store.settleAcceptanceEnvironment(view.ref, { parentTask: parent,
          outcome: { kind: "blocked", reason: mainT("main.durableWorkflow.dispatch.packageOwnerUnverified") } }, () =>
          store.lookup(view.ref)?.acceptanceEnvironment?.parentTask?.taskId === parent.taskId);
        durable.activate();
        return;
      }
      const sent = store.listEffects(view.ref, "model-send").find(row => row.intent.key === `model:${parent.taskId}`);
      const session = this.sessions.get(this.sessionKey(view.projectRoot, parent.roleId, runtime));
      if (sent?.state === "succeeded" && !session?.busy && !session?.origins.running) {
        const result = await store.settleAcceptanceEnvironment(view.ref, { parentTask: parent,
          outcome: { kind: "blocked", reason: mainT("main.durableWorkflow.dispatch.packageOwnerDispatchMissing") } }, () =>
          store.lookup(view.ref)?.acceptanceEnvironment?.parentTask?.taskId === parent.taskId
          && !store.lookup(view.ref)?.acceptanceEnvironment?.childTask);
        if (result.ok) durable.activate();
        return;
      }
      const text = `${operator.dispatch.text}${roleText.dispatch.restoreAcceptanceDispatchInstruction[1]}${recovery.eligibleRoleIds.join("、")}${roleText.dispatch.restoreAcceptanceDispatchInstruction[2]}`;
      return this.materializeDurableTask(view, { taskId: parent.taskId, sourceRoleId: "application", roleId: parent.roleId,
        stage: "A12b", binding: parent, details: { ...operator.dispatch, text }, sideEffect: "read-only" });
    }
    if (child.state === "pending") {
      const text = `${child.dispatch.text}${roleText.dispatch.restoreAcceptanceOwnerInstruction[1]}`;
      return this.materializeDurableTask(view, { taskId: child.taskId, sourceRoleId: parent.roleId, roleId: child.roleId,
        stage: "A12b", binding: child.task, parentTaskId: parent.taskId, details: { ...child.dispatch, text }, sideEffect: "read-only" });
    }
    if (child.state !== "reported" || !child.report) return;
    const snapshot = store.getEvidence(view.ref, child.report.evidence) as { handback?: TaskHandback } | undefined;
    if (!snapshot?.handback || this.sessions.get(this.sessionKey(view.projectRoot, parent.roleId, runtime))?.busy) return;
    const key = recoveryWakeKey(child);
    const wake = store.listEffects(view.ref, "model-send").find(row => row.intent.key === `model:${key}`);
    if (wake?.state === "succeeded" || wake?.state === "unknown") {
      const result = await store.settleAcceptanceEnvironment(view.ref, { parentTask: parent, childTask: child.task,
        outcome: { kind: "blocked", reason: mainT("main.durableWorkflow.dispatch.restoreAcceptanceCloseMissing") } }, () =>
        store.lookup(view.ref)?.acceptanceEnvironment?.parentTask?.taskId === parent.taskId &&
        !this.sessions.get(this.sessionKey(view.projectRoot, parent.roleId, runtime))?.busy);
      if (result.ok) durable.activate();
      return;
    }
    await this.queueDurablePrompt(view, parent.roleId, child.roleId,
      `${renderWorkReportPrompt(snapshot.handback)}${roleText.dispatch.restoreAcceptanceOperationsReviewInstruction[1]}${child.taskId}${roleText.dispatch.restoreAcceptanceOperationsReviewInstruction[2]}`,
      runtime, key, undefined, parent, parent.taskId);
  }
}
