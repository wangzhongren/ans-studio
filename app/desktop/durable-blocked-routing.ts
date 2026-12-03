import { EVIDENCE_FORMAL_RECOVERY_MODEL_PREFIX, EVIDENCE_HANDBACK_MODEL_PREFIX } from "../../src/model/durable-workflow.ts";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { loadEffectiveConfig } from "../../src/common/shared/config-loader.ts";
import { createTranslator } from "../../src/common/shared/i18n/index.ts";
import type { RuntimeKind } from "../../src/common/shared/runtime-shared.ts";
import { DURABLE_EVIDENCE_AUDIT_EXECUTOR, DURABLE_EXECUTION_CONTRACT_EXECUTOR } from "../../src/model/durable-workflow.ts";
import type { DurableA11Disposition, DurableA11GitObservation, DurableA11IsolatedRetestPreflight, DurableImplementationItem, DurablePendingTask, DurableProjection, DurableResult, DurableVerificationCapabilitySnapshot, DurableVerificationPlan, DurableVerificationPreflightFn } from "../../src/model/durable-workflow.ts";
import type { CustomerInputRequest, ImplementationSelfTestObservation, ReportHandbackMetadata, ReportHandbackPayload, RuntimeReportSnapshotV1 } from "../../src/model/runtime.ts";
import { verifyClaudeNativeSessionIsolation, type ImplementationRetestGuard } from "../../src/pipeline/orchestration/run-role.ts";
import { implementationTestRulesText } from "../../src/pipeline/orchestration/durable-workflow.ts";
import { A11_ISOLATED_RETEST_OPTION, ACCEPT_MISSING_EVIDENCE_OPTION, BLOCKED_SCOPE_CARD_KIND, BLOCKED_SCOPE_REPLY_OPTION, OTHER_EVIDENCE_ACTIONS_OPTION, customerAcceptedMissingEvidenceText, durableDecisionProvenance, type ChiefDecisionExecutor, type DesktopCustomerInputFn } from "./customer-input.ts";
import { a11ResumeKey, evidenceFormalRecoveryForDelivery, graphTurn, operationsTasks, preflightDesktopImplementationOwner, workflowTaskBindingMatches, workflowTaskEffectMatches } from "./durable-workflow-a.ts";
import { BLOCKED_SCOPE_REPLY_MODEL_PREFIX, durableFailure, durableHash, workspacePreparationSummary, type DesktopDurableWorkflow } from "./durable-workflow.ts";
import type { SessionManagerDeps } from "./session/contracts/deps.ts";
import type { LiveSession } from "./session/contracts/session-types.ts";
import { isRuntimeKind } from "./runtime-config.ts";
import { observeA11Git, recoverA11Index, sameA11GitSnapshot, type A11IndexExpectation } from "./workflow-git.ts";
import { diagnoseCollectionEvidence, prepareDesktopAcceptanceWorkspace } from "./durable-acceptance-workspace.ts";
import { buildEffectiveProjectConfig } from "./project.ts";
import { mainT, type MainTranslate } from "./i18n.ts";
import roleText from "./durable-workflow-role-text.json" with { type: "json" };

export const A11_STOP_COMMAND = roleText.blocker.stopCommand;
export const BLOCKED_SCOPE_REPLY_COMMAND = "/回复当前阻塞";
export const EVIDENCE_FORMAL_RECOVERY_COMMAND = "/恢复中断回交";
export const EVIDENCE_REVERIFICATION_COMMAND = "/复核原取证回执";

export async function reverifyDesktopEvidenceCollection(durable: DesktopDurableWorkflow, projectRoot: string,
  isCurrent: () => boolean): Promise<DurableResult<true>> {
  const unavailable = () => durableFailure("evidence-collection-reverification-unavailable", mainT("main.durableWorkflow.evidenceReverificationUnavailable"));
  if (!isCurrent()) return unavailable();
  const store = await durable.store();
  const available = (await store.listProjections(projectRoot)).filter(view => view.projectRoot === projectRoot
    && view.status === "waiting" && view.engine === "healthy" && view.action === "operations-implementation"
    && (view.evidenceCollectionReverification || view.evidenceAudit?.state === "blocked"
      && (view.blockedRouting?.evidenceAuditKey || view.documentRevision && view.documentRevision.status !== "resumed" && view.documentRevision.status !== "withdrawn")));
  if (available.length !== 1 || !isCurrent()) return unavailable();
  const view = available[0]!;
  const revision = view.documentRevision;
  if (revision && revision.status !== "resumed" && revision.status !== "withdrawn")
    return durableFailure("evidence-collection-reverification-revision-pending", revision.status === "withdrawing"
      ? roleText.documentRevision.withdrawalPending
      : mainT("main.durableWorkflow.pendingFormalRevision", { path: revision.candidate?.path ?? revision.path }));
  const initial = view.evidenceCollectionReverification;
  if (!initial) return unavailable();
  const binding = view.blockedRouting?.binding;
  const current = () => {
    const live = store.lookup(view.ref);
    const proof = live?.evidenceCollectionReverification;
    const scope = live?.blockedRouting?.binding;
    return isCurrent() && live?.projectRoot === projectRoot && live.status === "waiting" && live.engine === "healthy"
      && live.action === view.action && live.stepId === view.stepId && live.attempt === view.attempt
      && (!live.documentRevision || live.documentRevision.status === "resumed" || live.documentRevision.status === "withdrawn")
      && proof?.key === initial.key && proof.reportKey === initial.reportKey && workflowTaskBindingMatches(proof.task, initial.task)
      && (proof.state === "recorded" || !!binding && scope?.requestId === binding.requestId
        && scope.digest === binding.digest && scope.generation === binding.generation);
  };
  if (!current()) return unavailable();
  if (initial.state === "eligible") {
    const { task, basis, reportKey, key } = initial;
    const result = await store.reverifyEvidenceCollection(view.ref, { task, basis, reportKey, key }, current);
    if (!result.ok) return result;
    if (result.value.state === "ignored") return unavailable();
  }
  durable.activate();
  return { ok: true, value: true };
}

export async function requestDesktopEvidenceFormalRecovery(input: {
  durable: DesktopDurableWorkflow;
  projectRoot: string;
  isCurrent: () => boolean;
  hasActiveTurn: () => boolean;
  hasActiveRun: () => Promise<boolean>;
  readReports: (roleId: string, runtime: RuntimeKind) => Promise<RuntimeReportSnapshotV1[] | undefined>;
}): Promise<DurableResult<true>> {
  const { durable, projectRoot, isCurrent, hasActiveTurn, hasActiveRun, readReports } = input;
  const store = await durable.store();
  const views = (await store.listProjections(projectRoot)).filter(view =>
    view.projectRoot === projectRoot && view.status === "waiting" && view.engine === "healthy" && view.evidenceFormalRecovery);
  const view = views.length === 1 ? views[0] : undefined;
  const recovery = view?.evidenceFormalRecovery;
  if (!view || !recovery || !isRuntimeKind(recovery.runtime) || !isCurrent())
    return durableFailure("evidence-formal-recovery-unavailable", roleText.pathA.evidenceFormalRecoveryUnavailable);
  if (recovery.state !== "eligible") {
    durable.activate();
    return { ok: true, value: true };
  }
  const current = () => isCurrent() && !hasActiveTurn();
  if (!current() || await hasActiveRun()) return durableFailure("evidence-formal-recovery-busy", roleText.pathA.evidenceFormalRecoveryBusy);
  const reports = await readReports(recovery.task.roleId, recovery.runtime).catch(() => undefined);
  if (!reports) return durableFailure("evidence-formal-recovery-history", roleText.pathA.evidenceFormalRecoveryHistoryUnavailable);
  if (!current() || await hasActiveRun() || !current())
    return durableFailure("evidence-formal-recovery-busy", roleText.pathA.evidenceFormalRecoveryBusy);
  const originalReports = reports.filter(report => report.origin === "submitted-report" && report.taskId === recovery.task.taskId
    && report.source.roleId === recovery.task.roleId && report.source.runtime === recovery.runtime
    && report.source.turnId === recovery.originalTurnId);
  if (originalReports.length) {
    durable.activate();
    return originalReports.length === 1 ? { ok: true, value: true }
      : durableFailure("evidence-formal-recovery-ambiguous", roleText.pathA.evidenceFormalRecoveryAmbiguous);
  }
  const granted = await store.requestEvidenceFormalRecovery(view.ref, { key: recovery.key, task: recovery.task }, current);
  if (!granted.ok) return granted;
  durable.activate();
  return { ok: true, value: true };
}
const workflowDecisionT = createTranslator("zh-CN");

function cleanA11RetestCandidate(disposition: DurableA11Disposition, observation: DurableA11GitObservation): boolean {
  return observation.branch === disposition.branch && observation.head === disposition.candidateOid && !!observation.indexDigest
    && !!observation.worktreeDigest && !observation.lock && !observation.trackedDirty && !observation.stagedPaths.length
    && observation.untrackedPaths?.length === 0;
}

function exhaustedA11Retest(disposition: DurableA11Disposition | undefined): boolean {
  return !!disposition?.retest && disposition.state === "parked" && disposition.resumeExhausted === true;
}

export async function verifyDesktopA11Isolation(view: DurableProjection, disposition: DurableA11Disposition,
  deps: SessionManagerDeps): Promise<DurableResult<DurableA11IsolatedRetestPreflight>> {
  if (view.metadata.runtime !== "claude" || deps.runtimeOptions?.persistSession === false) {
    return durableFailure("workflow-a11-isolation-unsupported", roleText.blocker.a11IsolationUnsupported);
  }
  const listing = deps.getListing(view.projectRoot);
  if (!listing || listing.roles.filter(role => role.roleId === disposition.childTask.roleId).length !== 1) {
    return durableFailure("workflow-a11-isolation-owner-unavailable", roleText.blocker.ownerAndWriteSetUnverified);
  }
  try {
    const { project } = await buildEffectiveProjectConfig(listing, {
      buildProjectConfig: deps.buildProjectConfig, loadEffectiveConfig: deps.loadEffectiveConfig ?? loadEffectiveConfig,
    });
    const isolationDigest = await verifyClaudeNativeSessionIsolation(view.projectRoot, disposition.childTask.roleId, project.skillRoot);
    if (disposition.isolatedRecovery && isolationDigest !== disposition.isolatedRecovery.isolationDigest) {
      return durableFailure("workflow-a11-isolation-changed", roleText.blocker.a11IsolationChanged);
    }
    return { ok: true, value: { isolationDigest } };
  } catch {
    return durableFailure("workflow-a11-isolation-unverified", roleText.blocker.a11IsolationUnavailable);
  }
}

async function a11RetestHostBlocker(view: DurableProjection, disposition: DurableA11Disposition, deps: SessionManagerDeps): Promise<string | undefined> {
  const child = operationsTasks(view).children.find(task => task.taskId === disposition.childTask.taskId
    && task.roleId === disposition.childTask.roleId && task.workOrder?.digest === disposition.workOrderDigest);
  const paths = child?.workOrder?.paths;
  if (!child || !paths) return roleText.blocker.ownerAndWriteSetUnverified;
  const owner = await preflightDesktopImplementationOwner(view.projectRoot, child.roleId, paths, deps);
  if (!owner.ok) return roleText.blocker.ownerAndWriteSetUnverified;
  if (disposition.retest?.pendingReportReview) return;
  const runtime = view.metadata.runtime;
  if (!isRuntimeKind(runtime) || runtime === "demo" || !deps.shellGate && (!deps.shellArming || !deps.shellOperatorChannel)) {
    return roleText.blocker.governedShellUnassembled;
  }
  if (!deps.readDurableReports) return roleText.blocker.formalHandbackUnassembled;
}

export async function preflightDesktopA11IsolatedRecovery(view: DurableProjection, disposition: DurableA11Disposition,
  deps: SessionManagerDeps, observation: DurableA11GitObservation): Promise<DurableResult<DurableA11IsolatedRetestPreflight>> {
  if (!cleanA11RetestCandidate(disposition, observation)) {
    return durableFailure("workflow-a11-isolation-candidate-changed", roleText.blocker.candidateAndIndexUnverified);
  }
  const blocker = await a11RetestHostBlocker(view, disposition, deps);
  if (blocker) return durableFailure("workflow-a11-isolation-host-unavailable", blocker);
  return verifyDesktopA11Isolation(view, disposition, deps);
}

export async function preflightDesktopA11RetestDelivery(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>,
  view: DurableProjection, disposition: DurableA11Disposition): Promise<string | undefined> {
  const checked = await store.readEvidence(view.projectRoot, disposition.standard.path);
  if (!checked.ok || checked.value.sha256 !== disposition.standard.sha256) return roleText.blocker.signedCriteriaBytesUnverified;
  const observation = await observeA11Git(view.projectRoot);
  if (!cleanA11RetestCandidate(disposition, observation)) return roleText.blocker.candidateAndIndexUnverified;
  const owner = operationsTasks(view).children.find(child => child.taskId === disposition.childTask.taskId
    && child.roleId === disposition.childTask.roleId && child.workOrder?.digest === disposition.workOrderDigest);
  if (!owner?.workOrder || !disposition.retest) return roleText.blocker.ownerAndOrderUnverified;
}

export async function reconcileDesktopA11Disposition(durable: DesktopDurableWorkflow, view: DurableProjection,
  deps: SessionManagerDeps, key: string): Promise<DurableProjection | undefined> {
  const prior = view.a11Disposition!;
  const { projectRoot, ref } = view;
  const store = await durable.store();
  const registration = deps.getRegisteredProjectLifecycle?.(projectRoot);
  const parked = () => {
    const active = store.lookup(ref);
    return registration && deps.getRegisteredProjectLifecycle?.(projectRoot)?.selectionId === registration.selectionId
      && active?.status === "waiting" && active.engine === "healthy" && active.stepId === view.stepId && active.attempt === view.attempt
      && active.a11Disposition?.state === "parked" && active.a11Disposition.key === prior.key ? active : undefined;
  };
  if (!parked()) return;
  if (prior.retest) {
    const fresh = await observeA11Git(projectRoot);
    const isolation = exhaustedA11Retest(prior) && !prior.isolatedRecovery && !prior.confirmation && !prior.retest.pendingReportReview
      ? await preflightDesktopA11IsolatedRecovery(view, prior, deps, fresh) : undefined;
    const unavailable = isolation === undefined ? await a11RetestHostBlocker(view, prior, deps) : isolation.ok ? undefined : isolation.message;
    const observed = await store.observeA11Disposition(ref, prior.key,
      sameA11GitSnapshot(prior.observation, fresh) ? prior.observation : fresh, () => !!parked(),
      { unavailable, ...(isolation?.ok ? { isolatedRetest: isolation.value } : {}) });
    const active = parked();
    if (!observed.ok || !active) return;
    const current = () => {
      const latest = parked();
      return latest?.a11Disposition?.generation === observed.value.generation && latest.blockedRouting?.decision?.option !== "stop";
    };
    if (current() && !unavailable && (!observed.value.resumeExhausted || observed.value.retest?.pendingReportReview) && observed.value.standardState === "verified"
      && (!observed.value.confirmation || active.blockedRouting?.decision?.option === "wait")) {
      const resumed = await store.resumeA11Disposition(ref, prior.key, fresh, current, {});
      if (resumed.ok) { durable.activate(); return; }
    }
    return parked();
  }
  const receipt = () => store.listEffects(ref, "a11-index-recovery").find(effect => effect.intent.key === key);
  const fresh = await observeA11Git(projectRoot, prior.recovery?.paths);
  const observed = receipt()?.state === "claimed" ? { ok: true as const, value: prior }
    : await store.observeA11Disposition(ref, prior.key,
      sameA11GitSnapshot(prior.observation, fresh) ? prior.observation : fresh, () => !!parked());
  const active = parked();
  if (!observed.ok || !active) return;
  const disposition = observed.value;
  const current = () => {
    const latest = parked();
    return latest?.a11Disposition?.generation === disposition.generation && latest.blockedRouting?.decision?.option !== "stop";
  };
  const expected = receipt()?.intent.expected;
  const known = expected && typeof expected.branch === "string" && typeof expected.head === "string"
    && typeof expected.beforeIndex === "string" && typeof expected.afterIndex === "string" && typeof expected.worktreeDigest === "string"
    && Array.isArray(expected.paths) && typeof expected.lockPid === "string" && typeof expected.lockFileId === "string"
    ? expected as A11IndexExpectation : undefined;
  const settle = async (observation: Awaited<ReturnType<typeof observeA11Git>> | undefined) => {
    const effect = receipt();
    if (!effect) return false;
    if (effect.state === "succeeded") return !!observation;
    if (!observation && effect.state !== "claimed") return true;
    const outcome = observation && { branch: observation.branch, head: observation.head, indexDigest: observation.indexDigest,
      worktreeDigest: observation.worktreeDigest };
    if (outcome && (!outcome.branch || !outcome.head || !outcome.indexDigest || !outcome.worktreeDigest)) return false;
    const saved = await store.settleEffect(ref, { key, token: effect.token, outcome: observation ? "succeeded" : "unknown",
      evidence: observation ? "Verified the retained Git refs, candidate, complete index and worktree after-image."
        : "The retained Git refs, candidate or complete index state could not be proven.",
      ...(outcome ? { result: { branch: outcome.branch!, head: outcome.head!, indexDigest: outcome.indexDigest!,
        worktreeDigest: outcome.worktreeDigest! } } : {}) });
    return saved.ok;
  };
  const child = operationsTasks(active).children.find(task => task.taskId === disposition.childTask.taskId);
  let actual = disposition.observation;
  const owner = child?.workOrder && await preflightDesktopImplementationOwner(projectRoot, child.roleId, child.workOrder.paths, deps);
  if (current() && owner?.ok && disposition.standardState === "verified" && !disposition.resumeExhausted
    && (!disposition.confirmation || active.blockedRouting?.decision?.option === "wait")
    && (disposition.recovery || !fresh.stagedPaths.length)) {
    actual = await recoverA11Index({ projectRoot, branch: disposition.branch, head: disposition.candidateOid,
      recovery: disposition.recovery, expected: known, isCurrent: current, settle,
      allowManualWithExisting: active.blockedRouting?.decision?.option === "wait" && receipt()?.state !== "claimed",
      claim: async intent => {
        const operation = { key, kind: "a11-index-recovery" as const, stepId: active.stepId, attempt: active.attempt,
          task: disposition.childTask, expected: intent };
        const result = receipt() ? await store.retryA11RecoveryEffect(ref, operation, current)
          : await store.claimA11RecoveryEffect(ref, operation, current);
        return result.ok && result.value.execute;
      },
      resume: async observation => {
        const resumed = await store.resumeA11Disposition(ref, disposition.key, observation, current);
        if (resumed.ok) durable.activate();
        return resumed.ok;
      },
    });
  } else if (current() && !owner?.ok) {
    actual = { ...actual, reason: roleText.blocker.ownerAndWriteSetUnverified };
  }
  if (!parked()) return;
  await settle(undefined);
  await store.observeA11Disposition(ref, disposition.key, actual, current);
  return parked();
}

export async function openWorkflowStopConfirmation(durable: DesktopDurableWorkflow, projectRoot: string,
  isCurrent: () => boolean): Promise<DurableResult<true>> {
  const store = await durable.store();
  const parked = (await store.listProjections(projectRoot)).filter(view => view.status === "waiting" && view.engine === "healthy"
    && (view.a11Disposition?.state === "parked" || !!view.blockedRouting?.a12bPrepareKey)
    && (view.blockedRouting?.decision?.option === "wait" || view.a11Disposition?.confirmation === "stop"
      || exhaustedA11Retest(view.a11Disposition) && view.blockedRouting?.options.some(option => option.id === "stop")
      || view.acceptanceWorkspace?.preparation?.confirmation === "stop"));
  if (!isCurrent() || parked.length !== 1) return { ok: false, code: "workflow-stop-unavailable",
    message: mainT("main.durableWorkflow.blocker.stopConfirmationUnavailable") };
  const view = parked[0]!;
  const preparation = view.blockedRouting?.a12bPrepareKey;
  if (preparation) {
    const task = view.pendingTasks?.find(item => item.taskId === view.acceptanceWorkspace?.basis.assessmentTask.taskId && item.state === "pending");
    if (task) await prepareDesktopAcceptanceWorkspace(store, view, task);
    const requested = await store.requestAcceptancePreparationStop(view.ref, preparation, isCurrent);
    if (!requested.ok) return requested;
    durable.activate();
    return { ok: true, value: true };
  }
  const disposition = view.a11Disposition!;
  const fresh = await observeA11Git(projectRoot, disposition.recovery?.paths);
  const observed = await store.observeA11Disposition(view.ref, disposition.key,
    sameA11GitSnapshot(fresh, disposition.observation) ? disposition.observation : fresh, isCurrent);
  if (!observed.ok) return observed;
  const requested = await store.requestA11DispositionStop(view.ref, disposition.key, isCurrent);
  if (!requested.ok) return requested;
  durable.activate();
  return { ok: true, value: true };
}

export function desktopVerificationPreflight(deps: SessionManagerDeps, runtime: RuntimeKind): DurableVerificationPreflightFn {
  return async input => {
    const roles = deps.getListing(input.projectRoot)?.roles.filter(role => role.roleId === input.roleId);
    if (roles?.length !== 1) {
      return { ok: false, code: "workflow-verification-role-unavailable", message: mainT("main.durableWorkflow.blocker.independentAcceptanceOwnerUnverified") };
    }
    const realRuntime = runtime !== "demo";
    const shellWired = realRuntime && (!!deps.shellGate || !!deps.shellArming && !!deps.shellOperatorChannel);
    return { ok: true, value: { stage: input.stage, status: [
      { capability: "module-inspection", status: "available", reason: roleText.blocker.moduleInspectionCapability },
      { capability: "module-shell", status: shellWired ? "available" : "unavailable", reason: shellWired
        ? roleText.blocker.moduleShellCapability : roleText.blocker.governedShellApprovalUnavailable },
      { capability: "governed-commit", status: shellWired ? "available" : "unavailable", reason: shellWired
        ? roleText.blocker.governedCommitCapability : roleText.blocker.governedShellDeliveryUnavailable },
      ...(input.ref.executor === DURABLE_EVIDENCE_AUDIT_EXECUTOR || input.ref.executor === DURABLE_EXECUTION_CONTRACT_EXECUTOR ? [
        { capability: "external-execution" as const, status: "unavailable" as const, reason: roleText.blocker.externalExecutionUnverified },
        { capability: "approved-build" as const, status: "unavailable" as const,
          reason: roleText.blocker.approvedBuildUnverified },
      ] : [
        { capability: "workspace-build" as const, status: "unavailable" as const, reason: roleText.blocker.originalBuildReceiptOnly },
        { capability: "workspace-preview" as const, status: "unavailable" as const, reason: roleText.blocker.originalPreviewReceiptOnly },
        { capability: "workspace-browser" as const, status: "unavailable" as const, reason: roleText.blocker.originalBrowserAndCloseReceiptOnly },
      ]),
    ] } };
  };
}

export async function holdDesktopUnavailableAssessment(durable: DesktopDurableWorkflow, view: DurableProjection, pending: DurablePendingTask,
  deps: SessionManagerDeps, runtime: RuntimeKind, notice: (code: string, message: string) => Promise<void>): Promise<boolean> {
  const plan = view.verificationPlan;
  if (!view.blockedRoutingEnabled || !plan || pending.capability !== "independent-assessment") return false;
  const store = await durable.store();
  const registration = deps.getRegisteredProjectLifecycle?.(view.projectRoot);
  const isCurrent = () => {
    const live = store.lookup(view.ref);
    return !!registration && deps.getRegisteredProjectLifecycle?.(view.projectRoot)?.selectionId === registration.selectionId
      && live?.status === "waiting" && live.engine === "healthy" && live.stepId === view.stepId && live.attempt === view.attempt
      && live.pendingTasks?.some(task => task.taskId === pending.taskId && task.roleId === pending.roleId && task.state === "pending") === true;
  };
  if (!isCurrent()) return true;
  if (store.listEffects(view.ref, "model-send").some(effect => !effect.intent.key.startsWith(BLOCKED_SCOPE_REPLY_MODEL_PREFIX)
    && workflowTaskEffectMatches(effect, pending))) return false;
  if (!pending.reviewWritePath || !view.baseline) {
    await notice("workflow-verification-capabilities-missing", mainT("main.durableWorkflow.blocker.verificationBaselineOrOwnerUnverified"));
    return true;
  }
  const preflight = desktopVerificationPreflight(deps, runtime);
  const checked = await preflight({ ref: view.ref, projectRoot: view.projectRoot, roleId: pending.roleId, taskId: pending.taskId,
    stepId: pending.stepId, attempt: pending.attempt, flowId: pending.flowId, stage: "A12b", path: pending.reviewWritePath,
    baselineOid: view.baseline.oid, proposalDecisionDigest: view.proposalDecision?.selectionDigest });
  if (!checked.ok) {
    await notice(checked.code, checked.message);
    return true;
  }
  const unavailable = checked.value.status.find(row => row.status === "unavailable"
    && plan.requirements.some(item => item.stage === "A12b" && item.capability === row.capability));
  if (!unavailable) return !isCurrent();
  const prepared = await store.prepareBlockedScopeChange(view.ref, { task: pending.task, document: plan.standard, capability: unavailable.capability,
    reason: unavailable.reason ?? roleText.blocker.issuedVerificationCapabilityUnavailable }, isCurrent, preflight);
  if (prepared.ok) durable.activate();
  else await notice(prepared.code, prepared.message);
  return true;
}

export function verificationStandardPrompt(snapshot: DurableVerificationCapabilitySnapshot | undefined, workItems?: readonly DurableImplementationItem[]): string {
  if (!snapshot) return "";
  const audit = snapshot.status.some(row => row.capability === "external-execution" || row.capability === "approved-build");
  const status = snapshot.status.map(row => `${row.capability}: ${row.status}${row.reason ? `（${row.reason}）` : ""}`).join("\n");
  const approved = workItems?.map(item => `${item.id}（${item.roleId}，${item.paths.join("、")}）`).join("、");
  return `${roleText.blocker.verificationCapabilityInstruction[0]}${status}${roleText.blocker.verificationCapabilityInstruction[1]}` +
    roleText.blocker.criteriaVerificationSchema +
    roleText.blocker.criteriaPerRequirementRule +
    (approved ? `${roleText.blocker.approvedImplementationItems[0]}${approved}${roleText.blocker.approvedImplementationItems[1]}` : "") +
    (audit
      ? roleText.blocker.evidenceAuditRequirementRule +
        roleText.blocker.criteriaVerificationExample
      : roleText.blocker.frozenCriteriaLegacyEvidenceRule) +
    roleText.blocker.criteriaCompletionInstruction;
}

export function verificationAssessmentPrompt(plan: DurableVerificationPlan | undefined): string {
  if (!plan) return "";
  const checks = plan.requirements.filter(item => item.stage === "A12b")
    .map(item => `${item.id} ${item.capability}（${item.evidence.join("、")}）${item.behavior ? ` ${item.behavior}` : ""}`);
  return `${roleText.blocker.independentAcceptanceCriteriaInstruction[0]}${plan.standard.path}${roleText.blocker.independentAcceptanceCriteriaInstruction[1]}${plan.standard.sha256}${roleText.blocker.independentAcceptanceCriteriaInstruction[2]}${checks.join("；")}${roleText.blocker.independentAcceptanceCriteriaInstruction[3]}` +
    roleText.blocker.independentAcceptanceHandbackInstruction;
}

export function observeImplementationSelfTest(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined,
  selectionId: () => string | undefined = () => undefined,
  worker?: Awaited<ReturnType<DesktopDurableWorkflow["executionContractWorkerSession"]>>) {
  const getTurn = graphTurn(durable, session);
  return async (observation: ImplementationSelfTestObservation) => {
    const live = await getTurn();
    if (!live?.view.blockedRoutingEnabled || !live.current() || live.entry.roleId !== observation.roleId
      || live.source.originId !== observation.turnId || path.relative(worker?.binding.worktreeRoot ?? live.view.projectRoot, observation.cwd)) return;
    const child = operationsTasks(live.view).children.find(task => task.state === "pending" && task.taskId === live.entry.assignedTaskId
      && task.taskId === live.delivery.intent.task?.taskId && task.taskId === live.source.parentTaskId && task.roleId === observation.roleId);
    if (!child?.workOrder) return;
    if (live.view.executionContract && (!worker || worker.binding.taskId !== child.taskId
      || worker.binding.worktreeRoot !== child.contractWorktree?.worktreeRoot || !await worker.isCurrent() || !live.current())) return;
    const store = await durable.store();
    const retest = live.view.a11Disposition;
    if (retest?.retest && retest.childTask.taskId === child.taskId) {
      const current = a11RetestTurnCurrent(store, live, observation.turnId);
      const stillCurrent = () => !!live.delivery.selectionId && selectionId() === live.delivery.selectionId && current?.() === true;
      if (stillCurrent()) await store.recordImplementationSelfTest(live.view.ref, { task: child.task, observation }, stillCurrent);
      return;
    }
    if (observation.reviewedBy && observation.writeAuditPassed === true && observation.outcome.exitCode === 0
      && !observation.outcome.error && !observation.outcome.signal && !observation.outcome.timedOut) {
      await store.recordImplementationSelfTest(live.view.ref, { task: child.task, observation }, live.current);
    }
  };
}

function currentEvidenceCollectionTurn(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined,
  selectionId: () => string | undefined) {
  const getTurn = graphTurn(durable, session);
  return async (turnId: string) => {
    const live = await getTurn();
    if (live && [EVIDENCE_HANDBACK_MODEL_PREFIX, EVIDENCE_FORMAL_RECOVERY_MODEL_PREFIX].some(prefix => live.delivery.intent.key.startsWith(prefix))) return;
    const task = live?.delivery.intent.task;
    const audit = live?.view.evidenceAudit;
    if (!live || !task || !audit || task.taskId !== live.entry.assignedTaskId || task.taskId !== live.source.parentTaskId
      || live.source.originId !== turnId || audit.collector?.taskId !== task.taskId) return;
    const pending = live.view.pendingTasks?.find(row => row.taskId === task.taskId && row.roleId === task.roleId && row.state === "pending");
    const order = pending?.evidenceWorkOrder;
    if (!pending || !order || order.basis.generation !== audit.basis.generation) return;
    const store = await durable.store();
    const current = () => {
      const actual = store.lookup(live.view.ref);
      return !!live.delivery.selectionId && selectionId() === live.delivery.selectionId && live.current()
        && actual?.engine === "healthy" && actual.stepId === pending.stepId && actual.attempt === pending.attempt
        && actual.evidenceAudit?.basis.generation === order.basis.generation && actual.evidenceAudit.collector?.taskId === task.taskId
        && actual.evidenceAudit.basis.candidateOid === order.basis.candidateOid && actual.evidenceAudit.basis.branch === order.basis.branch
        && actual.evidenceAudit.basis.standard.sha256 === order.basis.standard.sha256
        && actual.pendingTasks?.some(row => row.taskId === task.taskId && row.state === "pending") === true
        && store.evidenceAuditAccess(live.view.ref, task) === "collect"
        && store.listEffects(live.view.ref, "model-send").some(row => row.intent.key === live.delivery.intent.key
          && row.state === "succeeded" && row.result?.result?.turnId === turnId && workflowTaskEffectMatches(row, pending));
    };
    if (current()) return { live, task, order, audit, store, current };
  };
}

export function desktopEvidenceFormalReportValidator(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined,
  task: DurablePendingTask, selectionId: () => string | undefined) {
  const readTurn = graphTurn(durable, session);
  return async (report: ReportHandbackPayload, metadata: ReportHandbackMetadata | undefined): Promise<string | undefined> => {
    const entry = session();
    const origin = entry?.origins.running;
    const delivery = entry && durable.delivery(entry.projectRoot, origin?.clientMessageId);
    if (!delivery?.intent.key.startsWith(EVIDENCE_FORMAL_RECOVERY_MODEL_PREFIX)) return;
    const stale = roleText.pathA.evidenceHandbackScopeRetired;
    const selected = selectionId();
    if (!task.evidenceWorkOrder || !selected || delivery.selectionId !== selected || !entry || !origin?.turnId
      || origin.taskId !== task.taskId || entry.assignedTaskId !== task.taskId || task.roleId !== entry.roleId
      || metadata?.turnId !== origin.turnId || metadata.roleId !== entry.roleId || metadata.runtime !== entry.runtime) return stale;
    const live = await readTurn();
    if (!live || live.delivery !== delivery) return stale;
    const store = await durable.store();
    const currentRecovery = () => evidenceFormalRecoveryForDelivery(store.lookup(live.view.ref), delivery.intent.key, task.task, entry.runtime);
    const recovery = currentRecovery();
    if (!recovery || delivery.intent.expected?.evidenceFormalRecoveryKey !== recovery.key
      || !store.listEffects(live.view.ref, "model-send").some(row =>
        row.intent.key === delivery.intent.key && row.intent.expected?.evidenceFormalRecoveryKey === recovery.key
        && row.intent.expected.roleId === entry.roleId && row.intent.expected.runtime === entry.runtime
        && workflowTaskEffectMatches(row, task) && row.state === "succeeded" && row.result?.outcome === "succeeded"
        && row.result.key === row.intent.key && row.result.token === row.token && row.result.result?.turnId === metadata.turnId)) return stale;
    const verified = await store.verifyEvidenceFormalRecovery(live.view.ref, task.task, recovery.key);
    if (!live.current() || selectionId() !== selected || currentRecovery()?.key !== recovery.key) return stale;
    if (!verified.ok) return verified.message;
    const { diagnostics } = diagnoseCollectionEvidence(report.evidence ?? []);
    if (diagnostics.length) return [roleText.pathA.evidenceHandbackReportRefused,
      ...diagnostics.map(({ index, reason }) => "第 " + index + " 条：" + reason)].join("\n");
  };
}

export function observeEvidenceCollectionExecution(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined,
  selectionId: () => string | undefined) {
  const getCurrent = currentEvidenceCollectionTurn(durable, session, selectionId);
  return async (observation: ImplementationSelfTestObservation) => {
    const context = await getCurrent(observation.turnId);
    if (!context || context.audit.reuseOnly || context.task.roleId !== observation.roleId || path.relative(context.live.view.projectRoot, observation.cwd)) return;
    const { live, task, store, current } = context;
    const saved = await store.recordEvidenceExecution(live.view.ref, { task, observation }, current);
    if (saved.ok && saved.value.state !== "ignored") return { evidenceExecutionRef: saved.value.key };
  };
}

async function observeEvidenceCollectionGit(view: DurableProjection, writePaths: readonly string[],
  store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>) {
  const { projectRoot, ref } = view;
  const actual = await observeA11Git(projectRoot);
  const source = view.definitionSource === "project" ? view.definitionFile : undefined;
  let verifiedDefinitionPath: string | undefined;
  if (source && actual.untrackedPaths?.includes(source)) {
    const entries = await store.listDefinitions(projectRoot);
    const matches = entries.filter(entry => entry.source === "project" && entry.file === source && entry.definition?.id === ref.definitionId
      && entry.definition.version === ref.definitionVersion && entry.definition.digest === ref.definitionDigest);
    if (matches.length === 1) verifiedDefinitionPath = source;
  }
  const inEvidenceScope = (file: string) => file === verifiedDefinitionPath
    || writePaths.some(scope => file === scope || scope.endsWith("/") && file.startsWith(scope));
  const approved = actual.untrackedPaths?.filter(inEvidenceScope) ?? [];
  if (!approved.length) return actual;
  // Prove the current bytes of authorized evidence before classifying other untracked changes.
  // The strict whole-tree audit also compares every evidence file across the command.
  const observed = await observeA11Git(projectRoot, approved);
  if (observed.branch !== actual.branch || observed.head !== actual.head || observed.indexDigest !== actual.indexDigest
    || !observed.files || observed.files.length !== approved.length
    || JSON.stringify(observed.untrackedPaths?.filter(inEvidenceScope)) !== JSON.stringify(approved)) {
    return { ...observed, trackedDirty: true, reason: mainT("main.durableWorkflow.blocker.approvedEvidenceFileUnverified") };
  }
  return { ...observed, untrackedPaths: observed.untrackedPaths?.filter(file => !inEvidenceScope(file)) };
}

export function desktopEvidenceCollectionCommandGuard(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined,
  selectionId: () => string | undefined): ImplementationRetestGuard {
  const getCurrent = currentEvidenceCollectionTurn(durable, session, selectionId);
  return async ({ turnId, toolCallId }) => {
    const context = toolCallId ? await getCurrent(turnId) : undefined;
    if (!context || context.audit.reuseOnly) return { mode: "denied" };
    const { live, order, audit, store, current } = context;
    const requirements = audit.requirements.filter(row => order.requirementIds.includes(row.id)
      && row.capability === "module-shell" && row.source === "task-command");
    if (!requirements.length) return { mode: "denied" };
    const view = live.view;
    const modulePaths = view.assessmentDispositionEnabled
      ? (view.writeSets ?? []).filter(set => set.roleId !== order.task.roleId && view.pendingTasks?.some(task =>
        task.capability === "operations-implementation" && task.task.stage === "A11" && task.flowId === view.flowId
        && task.roleId === set.roleId && task.workItemId && task.state === "accepted" && task.workOrder))
        .flatMap(set => set.paths)
      : [...view.implementationItems?.flatMap(item => item.paths) ?? view.scope?.writeSets.flatMap(set => set.paths) ?? [],
        ...requirements.flatMap(row => row.paths ?? [])];
    const workOrderDigest = durableHash(JSON.stringify(order));
    return { mode: "retest", key: `evidence-command:${order.task.taskId}:${order.basis.generation}`,
      workOrderDigest, candidateOid: order.basis.candidateOid, branch: order.basis.branch, standard: order.basis.standard,
      modulePaths: [...new Set(modulePaths)], isCurrent: current,
      observeGit: () => observeEvidenceCollectionGit(view, order.writePaths, store) };
  };
}

type GraphTurn = NonNullable<Awaited<ReturnType<ReturnType<typeof graphTurn>>>>;

function a11RetestTurnCurrent(store: Awaited<ReturnType<DesktopDurableWorkflow["store"]>>, live: GraphTurn, turnId: string) {
  const { ref, stepId, attempt } = live.view;
  const disposition = live.view.a11Disposition;
  const key = disposition && `model:${a11ResumeKey(disposition.key)}`;
  const child = operationsTasks(live.view).children.find(task => task.taskId === disposition?.childTask.taskId
    && task.state === "pending" && task.roleId === live.entry.roleId && task.workOrder?.digest === disposition.workOrderDigest);
  if (!disposition?.retest || disposition.state !== "resumed" || !child || turnId !== live.source.originId
    || live.delivery.intent.key !== key || live.delivery.assignmentTaskId !== child.taskId || live.source.parentTaskId !== child.taskId
    || live.entry.assignedTaskId !== child.taskId || live.delivery.intent.task?.taskId !== child.taskId) return undefined;
  return () => {
    const current = store.lookup(ref);
    const active = current?.a11Disposition;
    return live.current() && current?.engine === "healthy" && current.status === "waiting" && current.stepId === stepId
      && current.attempt === attempt && active?.key === disposition.key && active.state === "resumed" && active.generation === disposition.generation
      && current.pendingTasks?.some(task => task.taskId === child.taskId && task.state === "pending") === true
      && store.listEffects(ref, "model-send").some(effect => effect.intent.key === key && effect.state === "succeeded"
        && effect.result?.result?.turnId === turnId && effect.intent.expected?.runtime === live.entry.runtime && workflowTaskEffectMatches(effect, child));
  };
}

export function desktopImplementationRetestGuard(durable: DesktopDurableWorkflow, session: () => LiveSession | undefined,
  projectRoot: string, taskId: string, selectionId: () => string | undefined): ImplementationRetestGuard {
  const getTurn = graphTurn(durable, session);
  return async ({ turnId, toolCallId }) => {
    const live = await getTurn();
    if (!live || live.source.parentTaskId !== taskId
      || live.entry.assignedTaskId !== taskId || live.delivery.intent.task?.taskId !== taskId
      || !operationsTasks(live.view).children.some(task => task.taskId === taskId && task.state === "pending")) return { mode: "denied" };
    const disposition = live.view.a11Disposition;
    if (!disposition?.retest || disposition.childTask.taskId !== taskId) return { mode: "ordinary" };
    if (!toolCallId || live.source.originId !== turnId) return { mode: "denied" };
    const current = a11RetestTurnCurrent(await durable.store(), live, turnId);
    const isCurrent = () => !!live.delivery.selectionId && selectionId() === live.delivery.selectionId && current?.() === true;
    if (!isCurrent()) return { mode: "denied" };
    const child = operationsTasks(live.view).children.find(task => task.taskId === taskId && task.workOrder?.digest === disposition.workOrderDigest);
    if (!child?.workOrder) return { mode: "denied" };
    return { mode: "retest", key: disposition.key, candidateOid: disposition.candidateOid, branch: disposition.branch,
      workOrderDigest: disposition.workOrderDigest, standard: disposition.standard,
      modulePaths: child.workOrder.paths, isCurrent, observeGit: () => observeA11Git(projectRoot) };
  };
}

type OpenScope = { requestId: string; controller: AbortController; current?: () => boolean; transient?: true };
const cards = new WeakMap<DesktopDurableWorkflow, Map<string, OpenScope>>();

export function closeBlockedScopeCard(durable: DesktopDurableWorkflow, projectRoot: string): void {
  const registered = cards.get(durable);
  const card = registered?.get(projectRoot);
  registered?.delete(projectRoot);
  card?.controller.abort();
}

export function retireStaleBlockedScopeCard(durable: DesktopDurableWorkflow, projectRoot: string): void {
  const card = cards.get(durable)?.get(projectRoot);
  if (card?.current && !card.current()) closeBlockedScopeCard(durable, projectRoot);
}

export async function openWorkflowBlockedScopeReply(
  durable: DesktopDurableWorkflow, projectRoot: string, customer: DesktopCustomerInputFn | undefined,
  executeDecision: (runtime: unknown) => ChiefDecisionExecutor | undefined, isCurrent: () => boolean,
): Promise<DurableResult<true>> {
  const store = await durable.store();
  const blocked = (await store.listProjections(projectRoot)).filter(view => {
    const scope = view.blockedRouting;
    return view.status === "waiting" && view.engine === "healthy" && scope && !scope.resumePending && !exhaustedA11Retest(view.a11Disposition)
      && (scope.decision?.option === "wait" && !!scope.replyRequest
        || !scope.decision && (scope.options.length > 0 || !!scope.replyRequest || !!currentMissingEvidenceOffer(view)));
  });
  if (customer && isCurrent() && blocked.length === 1) {
    const view = blocked[0]!;
    if (await presentBlockedScopeCard({ durable, view, chief: "chief", customer, isRegistered: isCurrent,
      executeDecision: executeDecision(view.metadata.runtime), explicit: true })) return { ok: true, value: true };
  }
  return { ok: false, code: "workflow-blocked-reply-unavailable", message: mainT("main.durableWorkflow.blockedReplyUnavailable") };
}

function pendingA11EvidenceReply(view: DurableProjection | undefined, projectRoot: string) {
  const scope = view?.blockedRouting;
  const audit = view?.evidenceAudit;
  if (view?.projectRoot !== projectRoot || view.status !== "waiting" || view.engine !== "healthy"
    || view.action !== "operations-implementation" || !view.flowId || !scope?.evidenceAuditKey || !scope.replyRequest
    || scope.resumePending || scope.decision || scope.reply || audit?.state !== "blocked" || !audit.missing.length
    || scope.origin.stepId !== view.stepId || scope.origin.attempt !== view.attempt
    || scope.binding.generation !== audit.basis.generation || scope.replyRequest.generation !== scope.binding.generation
    || scope.candidateOid !== audit.basis.candidateOid || scope.governanceDigest !== audit.basis.approvalDigest
    || scope.document.path !== audit.basis.standard.path || scope.document.sha256 !== audit.basis.standard.sha256) return;
  const { parent } = operationsTasks(view);
  if (!parent || parent.outcome || parent.state !== "pending" && parent.state !== "reported" || parent.flowId !== view.flowId
    || !workflowTaskBindingMatches(parent.task, scope.origin.task) || parent.task.stage !== "A11") return;
  return scope;
}

/** Resolve the address from current host projections, never from the composer's message metadata. */
export async function submitDesktopA11BlockedReply(durable: DesktopDurableWorkflow, projectRoot: string,
  text: string, hasAttachments: boolean, isCurrent: () => boolean): Promise<DurableResult<true> | undefined> {
  if (!await durable.owns(projectRoot)) return;
  const unavailable = () => durableFailure("workflow-owner-conflict", mainT("main.durableWorkflow.blockedReplyCommandHint", { command: BLOCKED_SCOPE_REPLY_COMMAND }));
  if (!isCurrent()) return durableFailure("workflow-blocked-reply-untrusted", mainT("main.durableWorkflow.blockedReplyNotCurrent"));
  if (hasAttachments || !text.trim() || text.length > 4000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text))
    return durableFailure("workflow-blocked-scope-reply-invalid", mainT("main.durableWorkflow.blockedReplyInvalid"));
  const store = await durable.store();
  const matching = (await store.listProjections(projectRoot)).flatMap(view => {
    const scope = pendingA11EvidenceReply(view, projectRoot);
    return scope ? [{ view, scope }] : [];
  });
  if (matching.length !== 1) return unavailable();
  const { view, scope } = matching[0]!;
  const { requestId, digest, generation } = scope.replyRequest!;
  const current = () => {
    if (!isCurrent()) return false;
    const live = store.lookup(view.ref);
    const next = pendingA11EvidenceReply(live, projectRoot);
    return !!next && !!live && live.flowId === view.flowId && next.evidenceAuditKey === scope.evidenceAuditKey
      && live.evidenceAudit?.basis.branch === view.evidenceAudit?.basis.branch
      && next.binding.requestId === scope.binding.requestId && next.binding.digest === scope.binding.digest
      && next.binding.generation === scope.binding.generation && next.origin.stepId === scope.origin.stepId
      && next.origin.attempt === scope.origin.attempt && next.origin.entry === scope.origin.entry
      && workflowTaskBindingMatches(next.origin.task, scope.origin.task) && next.candidateOid === scope.candidateOid
      && next.governanceDigest === scope.governanceDigest && next.document.path === scope.document.path
      && next.document.sha256 === scope.document.sha256 && next.replyRequest?.requestId === requestId
      && next.replyRequest.digest === digest && next.replyRequest.generation === generation;
  };
  if (!current()) return unavailable();
  const result = await store.decideBlockedScopeChange(view.ref, {
    requestId, digest, generation, kind: "reply", text, provenance: durableDecisionProvenance(generation),
  }, current);
  if (!result.ok) return result;
  if (result.value.state === "ignored") return unavailable();
  durable.activate();
  return { ok: true, value: true };
}

/** B2 keeps the existing main-window choice surface and binds a separate evidence write range to the original scope. */
export async function presentB2EvidenceScopeCard(input: {
  durable: DesktopDurableWorkflow;
  view: DurableProjection;
  chief: string;
  customer: DesktopCustomerInputFn;
  isRegistered: () => boolean;
}): Promise<void> {
  const { durable, view, chief, customer, isRegistered } = input;
  const choice = view.b2EvidenceDecision;
  const { projectRoot, ref } = view;
  if (!choice || choice.decision || !isRegistered()) return;
  const { binding, scopeId, roleId, writePaths, requirements } = choice;
  let registered = cards.get(durable);
  if (!registered) {
    registered = new Map();
    cards.set(durable, registered);
  }
  if (registered.get(projectRoot)?.requestId === binding.requestId) return;
  closeBlockedScopeCard(durable, projectRoot);
  const controller = new AbortController();
  const card = { requestId: binding.requestId, controller };
  registered.set(projectRoot, card);
  const release = () => { if (registered.get(projectRoot) === card) registered.delete(projectRoot); };
  try {
    const store = await durable.store();
    const current = () => {
      if (controller.signal.aborted || !isRegistered() || registered.get(projectRoot) !== card) return false;
      const live = store.lookup(ref);
      const actual = live?.b2EvidenceDecision;
      return live?.status === "waiting" && live.engine === "healthy" && actual?.scopeId === scopeId && !actual.decision
        && actual.binding.requestId === binding.requestId && actual.binding.generation === binding.generation && actual.binding.digest === binding.digest;
    };
    if (!current()) { release(); return; }
    const running = isRuntimeKind(view.metadata.runtime) ? view.metadata.runtime : undefined;
    const details = requirements.map(item => `${item.requirementId}（${item.reason}${item.paths?.length ? mainT("main.durableWorkflow.blocker.b2Originals", { paths: item.paths.join("、") }) : ""}）`).join("、");
    const candidates = view.scopeDecision?.candidates.join("、");
    void Promise.resolve(customer({
      kind: "choice", cardKind: BLOCKED_SCOPE_CARD_KIND, application: true, sourceRoleId: "application", flowId: view.flowId,
      title: mainT("main.durableWorkflow.blocker.b2EvidenceScopeTitle"),
      question: mainT("main.durableWorkflow.blocker.b2EvidenceScopeQuestion"),
      preview: mainT("main.durableWorkflow.blocker.b2EvidenceScopePreview", { scopeId, candidates: candidates ? mainT("main.durableWorkflow.blocker.b2ImplementationPaths", { paths: candidates }) : "", roleId, paths: writePaths.join("、"), details }),
      options: [
        { id: "route", label: mainT("main.durableWorkflow.blocker.approveEvidenceScope"), description: mainT("main.durableWorkflow.blocker.approveEvidenceScopeDescription") },
        { id: "wait", label: mainT("main.durableWorkflow.blocker.declineEvidenceScope"), description: mainT("main.durableWorkflow.blocker.declineEvidenceScopeDescription") },
      ],
    }, {
      roleId: chief, runtime: running, projectRoot, requestId: binding.requestId, sessionSignal: controller.signal, governanceModel: "trio",
      durableDecision: { cardKind: BLOCKED_SCOPE_CARD_KIND, generation: binding.generation, customerOnly: true },
      persistWorkflowDecision: async (answer, delegated, isMainFrameCurrent) => {
        const authorized = () => !delegated && (isMainFrameCurrent?.() === true) && current();
        const selected = answer.kind === "choice" && answer.selected.length === 1 ? answer.selected[0] : undefined;
        const action = selected === "route" ? "approve" : selected === "wait" ? "decline" : undefined;
        if (!action || !authorized()) return { ok: false, stale: !current(), message: mainT("main.durableWorkflow.blocker.b2CurrentWindowScopeRequired") };
        const result = await store.decideB2EvidenceScope(ref, { ...binding, action, provenance: durableDecisionProvenance(binding.generation) }, authorized);
        if (!result.ok) return { ok: false, stale: !current(), message: result.message };
        durable.activate();
        return { ok: true, decisionId: binding.requestId };
      },
    })).catch(() => undefined).finally(release);
  } catch (error) {
    release();
    throw error;
  }
}

export function evidenceReviewOnlyExplanation(scope: NonNullable<DurableProjection["blockedRouting"]>): string | undefined {
  const proposed = scope.evidenceCompromise;
  if (!proposed?.reviewOnly) return;
  return [
    roleText.dispatch.evidenceReviewOnlyDisposition,
    ...(proposed.reasons?.length ? proposed.reasons.map(({ requirementId, reason }) => requirementId + " " + reason)
      : [proposed.requirementIds.join("、")]),
    ...(proposed.paths.length ? [roleText.dispatch.evidenceReviewOnlyMissingPaths + " " + proposed.paths.join("、"),
      roleText.dispatch.evidenceReviewOnlyCandidateWriteScope] : []),
    roleText.dispatch.evidenceReviewOnlyNoApprovedAlternative,
  ].join("\n");
}

function evidenceReverificationKey(view: DurableProjection): string | undefined {
  const review = view.evidenceCollectionReverification;
  return review?.state === "recorded" ? review.key : undefined;
}

function evidenceScopePreview(view: DurableProjection, scope: NonNullable<DurableProjection["blockedRouting"]>, t: MainTranslate): string {
  const audit = view.evidenceAudit;
  if (!audit) return "";
  const sources = scope.evidenceRoute?.artifacts.map(item => `${item.requirementId}（${item.path || item.receiptId}）`).join("、");
  const proposed = scope.evidenceCompromise;
  const originalOwner = scope.evidenceRework;
  const review = evidenceReviewOnlyExplanation(scope);
  const reverified = evidenceReverificationKey(view) ? audit.records.filter(record => record.reusedCollection) : undefined;
  return [
    "",
    t("main.durableWorkflow.blocker.auditEvidenceMissing", {
      generation: audit.basis.generation,
      requirements: audit.missing.map(item => `${item.requirementId}（${item.reason}）`).join("、"),
    }),
    ...(reverified ? [
      mainT("main.durableWorkflow.reverifiedHistoryCount", { count: reverified.length }),
      ...reverified.map(record => [record.requirementId, record.behavior ?? record.case, record.sourceId,
        record.sourceTask && record.sourceTask.roleId + " #" + record.sourceTask.taskId,
        record.commandReceipt && JSON.stringify(record.commandReceipt.argv) + "，退出 " + record.commandReceipt.exitCode,
        record.commandReceipt?.receipt.sha256].filter(Boolean).join(" · ")),
    ] : []),
    ...(sources ? [t("main.durableWorkflow.blocker.equivalentEvidenceRoute", { roleId: String(scope.evidenceRoute?.roleId), sources })] : []),
    ...(originalOwner ? [roleText.dispatch.evidenceOriginalOwnerRepair + " " + originalOwner.ownerTask.roleId + " #" + originalOwner.ownerTask.taskId,
      originalOwner.paths.join("、"), originalOwner.reason] : []),
    ...(review ? [review] : proposed ? [t("main.durableWorkflow.blocker.criteriaScopeRevision", {
      requirements: proposed.requirementIds.join("、"), paths: proposed.paths.join("、"),
    })] : []),
  ].join("\n");
}

function currentMissingEvidenceOffer(view: DurableProjection | undefined) {
  const audit = view?.evidenceAudit;
  const offer = audit?.missingEvidenceDecision;
  const scope = view?.blockedRouting;
  if (view?.status !== "waiting" || view.engine !== "healthy" || view.action !== "operations-implementation"
    || audit?.state !== "blocked" || !offer?.rows.length || !scope?.evidenceAuditKey
    || scope.decision && scope.decision.option !== "wait" || scope.resumePending
    || scope.origin.stepId !== view.stepId || scope.origin.attempt !== view.attempt
    || scope.binding.requestId !== offer.scopeBinding.requestId || scope.binding.generation !== offer.scopeBinding.generation
    || scope.binding.digest !== offer.scopeBinding.digest || offer.generation !== audit.basis.generation || audit.basis.generation !== offer.basis.generation
    || audit.basis.candidateOid !== offer.basis.candidateOid || audit.basis.branch !== offer.basis.branch
    || scope.document.path !== offer.basis.standard.path || scope.document.sha256 !== offer.basis.standard.sha256
    || scope.governanceDigest !== offer.basis.approvalDigest) return;
  const { parent } = operationsTasks(view);
  if (!parent || parent.outcome || parent.state !== "pending" && parent.state !== "reported" || parent.flowId !== view.flowId
    || parent.task.stage !== "A11" || !workflowTaskBindingMatches(parent.task, scope.origin.task)) return;
  return offer;
}

type BlockedScopeCardInput = {
  durable: DesktopDurableWorkflow;
  view: DurableProjection;
  chief: string;
  customer: DesktopCustomerInputFn;
  executeDecision?: ChiefDecisionExecutor;
  isRegistered: () => boolean;
  preflightIsolatedRetest?: (view: DurableProjection, disposition: DurableA11Disposition,
    observation: DurableA11GitObservation) => Promise<DurableResult<DurableA11IsolatedRetestPreflight>>;
  explicit?: true;
};

async function presentMissingEvidenceChecklist(input: BlockedScopeCardInput, original: OpenScope, isCurrent: () => boolean) {
  const { durable, view, chief, customer, isRegistered } = input;
  const { projectRoot, ref } = view;
  const registered = cards.get(durable);
  const offer = currentMissingEvidenceOffer(view);
  if (!offer || !registered || !isCurrent() || registered.get(projectRoot) !== original) return false;
  const store = await durable.store();
  const sameOffer = () => {
    const latest = store.lookup(ref);
    const actual = currentMissingEvidenceOffer(latest);
    return latest?.projectRoot === projectRoot && latest.stepId === view.stepId && latest.attempt === view.attempt
      && actual?.requestId === offer.requestId && actual.digest === offer.digest && actual.generation === offer.generation;
  };
  const standard = await store.readEvidence(projectRoot, offer.basis.standard.path);
  if (!standard.ok || standard.value.sha256 !== offer.basis.standard.sha256 || !sameOffer() || !isCurrent()
    || registered.get(projectRoot) !== original) return false;

  const controller = new AbortController();
  const card: OpenScope = { requestId: original.requestId, controller, transient: true, current: () => isRegistered() && sameOffer() };
  const active = () => registered.get(projectRoot) === card && !controller.signal.aborted && card.current?.() === true;
  const offeredRows = new Set(offer.rows.map(row => row.rowId));
  const request: CustomerInputRequest = {
    kind: "choice", multiple: true, application: true, sourceRoleId: "application", cardKind: BLOCKED_SCOPE_CARD_KIND, flowId: view.flowId,
    title: mainT("main.durableWorkflow.acceptedMissingEvidenceTitle"), question: mainT("main.durableWorkflow.acceptedMissingEvidenceQuestion"),
    preview: [mainT("main.durableWorkflow.issuedStandardPrefix") + offer.basis.standard.path + " · SHA-256 " + offer.basis.standard.sha256,
      mainT("main.durableWorkflow.candidatePrefix") + offer.basis.candidateOid + "（" + offer.basis.branch + mainT("main.durableWorkflow.evidenceGenerationSuffix") + offer.basis.generation].join("\n"),
    options: offer.rows.map(row => ({ id: row.rowId, label: [row.requirementId, row.behavior].filter(Boolean).join(" · "),
      description: [mainT("main.durableWorkflow.evidenceSourcePrefix") + row.source, row.paths.length ? mainT("main.durableWorkflow.issuedPathsPrefix") + row.paths.join("、") : "",
        mainT("main.durableWorkflow.missingEvidencePrefix") + row.reason, mainT("main.durableWorkflow.existingEvidencePrefix") + (row.existingEvidenceIds.join("、") || mainT("main.durableWorkflow.noExistingEvidence")), mainT("main.durableWorkflow.missingImpactPrefix") + row.impact].filter(Boolean).join("\n") })),
  };
  let accepted: { rowIds: string[]; decisionId: string } | undefined;
  registered.set(projectRoot, card);
  const release = () => {
    if (registered.get(projectRoot) === card) registered.delete(projectRoot);
    if (isRegistered()) durable.activate();
  };
  try {
    void Promise.resolve(customer(request, { roleId: chief, projectRoot,
      runtime: isRuntimeKind(view.metadata.runtime) ? view.metadata.runtime : undefined,
      requestId: offer.requestId + ":" + randomUUID(), sessionSignal: controller.signal, governanceModel: "trio",
      durableDecision: { cardKind: BLOCKED_SCOPE_CARD_KIND, generation: offer.generation, customerOnly: true },
      persistWorkflowDecision: async (answer, delegated, isMainFrameCurrent) => {
        const stale = () => ({ ok: false as const, stale: !active(), message: mainT("main.durableWorkflow.acceptedMissingEvidenceStale") });
        const authorized = () => !delegated && isRegistered() && isMainFrameCurrent?.() === true;
        if (!authorized() || answer.kind !== "choice" || answer.replyText !== undefined || !answer.selected.length
          || new Set(answer.selected).size !== answer.selected.length || answer.selected.some(rowId => !offeredRows.has(rowId))) return stale();
        const rowIds = [...answer.selected].sort();
        if (accepted) return rowIds.length === accepted.rowIds.length && rowIds.every((id, index) => id === accepted?.rowIds[index])
          ? { ok: true, decisionId: accepted.decisionId } : stale();
        const current = () => authorized() && active();
        if (!current()) return stale();
        const { requestId, digest, generation, scopeBinding } = offer;
        const result = await store.acceptMissingEvidence(ref, { requestId, digest, generation, scopeBinding, rowIds,
          provenance: { source: "customer" } }, current);
        if (!result.ok) return { ok: false, message: result.message, stale: !active() };
        if (result.value.state === "ignored") return stale();
        accepted = { rowIds, decisionId: result.value.key };
        return { ok: true, decisionId: accepted.decisionId };
      },
    })).catch(() => undefined).finally(release);
    return true;
  } catch (error) {
    release();
    throw error;
  }
}

export async function presentBlockedScopeCard(input: BlockedScopeCardInput, originalActionsFor?: OpenScope): Promise<boolean> {
  const { durable, view, chief, customer, executeDecision, isRegistered, explicit } = input;
  const scope = view.blockedRouting;
  if (scope?.kind !== "scope-change" || !isRegistered()) return false;
  const review = view.assessmentDisposition;
  const assessment = review?.kind === "scope" && (review.task.taskId === scope.origin.task.taskId
    || view.action === "operations-implementation" && view.attempt === review.task.stageAttempt + 1
      && scope.evidenceCompromise && review.scopeRevision && scope.candidateOid === review.basis.candidateOid
      && scope.document.path === review.basis.standard.path && scope.document.sha256 === review.basis.standard.sha256) ? review : undefined;
  if (assessment && !assessment.notified) return false;
  const disposition = scope.a11DispositionKey && view.a11Disposition?.key === scope.a11DispositionKey ? view.a11Disposition : undefined;
  const preparation = scope.a12bPrepareKey && view.acceptanceWorkspace?.preparation?.prepareKey === scope.a12bPrepareKey
    ? view.acceptanceWorkspace.preparation : undefined;
  const evidence = scope.evidenceAuditKey ? view.evidenceAudit : undefined;
  const evidenceReviewOnly = !!scope.evidenceAuditKey && scope.evidenceCompromise?.reviewOnly === true;
  const revisionLimit = scope.revisionLimitExhausted;
  const confirmation = disposition?.confirmation === "stop" || preparation?.confirmation === "stop";
  const exhausted = exhaustedA11Retest(disposition);
  const missingOffer = !confirmation && !exhausted ? currentMissingEvidenceOffer(view) : undefined;
  const offer = originalActionsFor ? undefined : missingOffer;
  const wait = (explicit || missingOffer) && !exhausted && scope.decision?.option === "wait" ? scope.decision : undefined;
  const afterReply = (explicit || revisionLimit || missingOffer) && !exhausted && (!scope.decision || wait && missingOffer)
    && !confirmation ? scope.reply : undefined;
  const replyBinding = !exhausted && !confirmation && !afterReply ? scope.replyRequest : undefined;
  const options = wait ? [] : exhausted ? scope.options.filter(option => option.id === "stop"
    || !confirmation && option.id === A11_ISOLATED_RETEST_OPTION && !!input.preflightIsolatedRetest) : scope.options;
  if (scope.decision && (!wait || !replyBinding && !offer) || !exhausted && scope.reply && !afterReply
    || !options.length && !replyBinding && !offer) return false;
  const groupedActions = !!offer && options.length >= 4;
  const visibleOptions = groupedActions ? [] : options;
  const customerOnly = confirmation || !!afterReply;
  const delegatedOptions = revisionLimit ? visibleOptions.filter(option => option.id !== "stop") : visibleOptions;
  const item = disposition && view.pendingTasks?.find(task => task.taskId === disposition.childTask.taskId);
  const visiblePaths = disposition?.observation.stagedPaths.filter(file =>
    item?.workOrder?.paths.some(allowed => file === allowed || allowed.endsWith("/") && file.startsWith(allowed))).slice(0, 32) ?? [];
  const { projectRoot, ref } = view;
  const binding = wait && replyBinding ? replyBinding : scope.binding;
  const { requestId, digest, generation } = binding;
  const reverified = scope.evidenceAuditKey ? evidenceReverificationKey(view) : undefined;
  const transportId = (afterReply ? `${requestId}:options-after-reply` : requestId) + (reverified ? ":evidence-reverified:" + reverified : "");
  const presentationId = missingOffer ? transportId + ":" + randomUUID() : transportId;
  let registered = cards.get(durable);
  if (!registered) {
    registered = new Map();
    cards.set(durable, registered);
  }
  if (originalActionsFor) {
    if (registered.get(projectRoot) !== originalActionsFor || originalActionsFor.requestId !== transportId) return false;
  } else {
    const existing = registered.get(projectRoot);
    if (existing?.requestId === transportId && (!explicit || !existing.transient)) return true;
    closeBlockedScopeCard(durable, projectRoot);
  }
  const controller = new AbortController();
  const card: OpenScope = { requestId: transportId, controller, ...(originalActionsFor ? { transient: true } : {}) };
  registered.set(projectRoot, card);
  const release = () => {
    if (registered.get(projectRoot) === card) registered.delete(projectRoot);
  };
  try {
    const store = await durable.store();
    const currentScope = () => {
      const live = store.lookup(ref);
      const liveScope = live?.blockedRouting;
      return live?.status === "waiting" && live.engine === "healthy" && live.stepId === view.stepId && live.attempt === view.attempt
        && (!scope.evidenceAuditKey || evidenceReverificationKey(live) === reverified)
        && liveScope?.kind === "scope-change" && liveScope.binding.requestId === scope.binding.requestId
        && liveScope.binding.digest === scope.binding.digest && liveScope.binding.generation === scope.binding.generation
        && liveScope.governanceDigest === scope.governanceDigest
        && liveScope.revisionLimitExhausted?.key === revisionLimit?.key
        && (!assessment || live.assessmentDisposition?.key === assessment.key && live.assessmentDisposition.notified === true)
        ? liveScope : undefined;
    };
    const current = () => {
      if (controller.signal.aborted || !isRegistered() || registered.get(projectRoot) !== card) return false;
      const live = currentScope();
      return !!live && (wait ? live.decision?.option === "wait" && live.decision.requestId === wait.requestId
        && live.decision.digest === wait.digest && live.decision.generation === wait.generation : !live.decision)
        && (exhausted || (afterReply ? live.reply?.requestId === afterReply.requestId : !live.reply))
        && (!replyBinding || live.replyRequest?.requestId === replyBinding.requestId
          && live.replyRequest.digest === replyBinding.digest && live.replyRequest.generation === replyBinding.generation);
    };
    card.current = () => current() || !!replyBinding && isRegistered()
      && currentScope()?.reply?.requestId === replyBinding.requestId;
    const materialsCurrent = async () => {
      if (!current()) return false;
      if (assessment) {
        const [standard, report] = await Promise.all([
          store.readEvidence(projectRoot, scope.document.path),
          store.readEvidence(projectRoot, assessment.reportDocument.path),
        ]);
        return standard.ok && standard.value.sha256 === scope.document.sha256
          && report.ok && report.value.sha256 === assessment.reportDocument.sha256 && current();
      }
      if (scope.evidenceAuditKey) return current();
      if (disposition) {
        const fresh = await observeA11Git(projectRoot, disposition.recovery?.paths);
        if (!current()) return false;
        const actual = sameA11GitSnapshot(disposition.observation, fresh) ? disposition.observation : fresh;
        const isolated = exhausted && !disposition.isolatedRecovery && !confirmation && !disposition.retest?.pendingReportReview
          ? await input.preflightIsolatedRetest?.(view, disposition, fresh) : undefined;
        const refreshed = await store.observeA11Disposition(ref, disposition.key, actual, current,
          isolated?.ok ? { isolatedRetest: isolated.value } : isolated ? { unavailable: isolated.message } : undefined);
        if (refreshed.ok && !current()) durable.activate();
        return refreshed.ok && current();
      }
      if (preparation) {
        const task = view.pendingTasks?.find(item => item.taskId === preparation.basis.assessmentTask.taskId && item.state === "pending");
        if (!task) return false;
        await prepareDesktopAcceptanceWorkspace(store, view, task);
        if (!current()) durable.activate();
        return current();
      }
      const checked = await store.readEvidence(projectRoot, scope.document.path);
      return checked.ok && checked.value.sha256 === scope.document.sha256 && current();
    };
    if (!await materialsCurrent()) { release(); return false; }
    const titleKey = confirmation ? "main.durableWorkflow.blocker.confirmStopTitle" : disposition
      ? disposition.retest ? "main.durableWorkflow.blocker.a11MissingSelfTestReceiptTitle" : "main.durableWorkflow.blocker.a11GitBlockTitle"
      : "main.durableWorkflow.blocker.acceptanceBlockTitle";
    const title = (t: MainTranslate) => wait ? t("main.durableWorkflow.blockedReplyTitle") : revisionLimit ? t("main.durableWorkflow.blockedRevisionBudgetUsed")
      : exhausted && !confirmation ? roleText.blocker.a11IsolatedDispositionTitle : t(titleKey);
    const preview = (t: MainTranslate) => {
      const basis = t("main.durableWorkflow.blocker.decisionBasis", {
        step: view.stepName, attempt: view.attempt, path: scope.document.path, sha256: scope.document.sha256,
      }) + (scope.candidateOid ? t("main.durableWorkflow.blocker.candidateCommit", { candidate: scope.candidateOid }) : "")
        + (assessment ? `\n${roleText.dispatch.assessmentDispositionReportLabel} ${assessment.reportDocument.path} (${assessment.reportDocument.sha256})\n` : "");
      const replyHint = !replyBinding ? "" : revisionLimit ? t("main.durableWorkflow.blockedReplyStaffHint")
        : evidenceReviewOnly ? t("main.durableWorkflow.blockedReplyDirectHint")
        : t("main.durableWorkflow.blockedReplyWaitingHint", { command: BLOCKED_SCOPE_REPLY_COMMAND });
      if (disposition) return basis + [
        ...(wait ? [t("main.durableWorkflow.blockedReplyWaitingSummary")] : []),
        t("main.durableWorkflow.blocker.a11BlockedWorkItem", {
          workItem: item?.workItemId ?? disposition.childTask.taskId, roleId: disposition.childTask.roleId, branch: disposition.branch,
        }),
        ...(visiblePaths.length ? [t("main.durableWorkflow.blocker.a11StagedPaths", { paths: visiblePaths.join("、") })] : []),
        ...(disposition.retest ? [t("main.durableWorkflow.blocker.a11RemainingRequirements", {
          requirements: implementationTestRulesText(disposition.retest.missingRequirements),
        })] : []),
        exhausted ? "\n" + (disposition.isolatedRecovery ? roleText.blocker.a11IsolatedDispositionConsumed
          : options.some(option => option.id === A11_ISOLATED_RETEST_OPTION) ? roleText.blocker.a11IsolatedDispositionAvailable
            : roleText.blocker.a11IsolatedDispositionUnavailable)
          : t("main.durableWorkflow.blocker.stopWhileWaiting", { command: A11_STOP_COMMAND }),
      ].join("") + replyHint;
      if (preparation) {
        const { rework } = preparation;
        return basis + t("main.durableWorkflow.blocker.preparationObservation", {
          generation: preparation.generation, command: A11_STOP_COMMAND,
          rework: rework ? t("main.durableWorkflow.blocker.candidatePreparationRework", {
            workItem: rework.workItemId, roleId: rework.ownerTask.roleId, paths: rework.paths.join("、"),
          }) : "",
        }) + (wait ? t("main.durableWorkflow.blockedReplyWaitingFooter") : "") + replyHint;
      }
      if (evidence) return basis + evidenceScopePreview(view, scope, t) + replyHint
        + (evidence.acceptedMissingEvidence?.length ? "\n" + customerAcceptedMissingEvidenceText(evidence.acceptedMissingEvidence) : "")
        + (view.evidenceCollectionReverification?.state === "eligible" ? t("main.durableWorkflow.blockedReverificationCommand", { command: EVIDENCE_REVERIFICATION_COMMAND }) : "");
      return basis + t(scope.options.some(option => option.id === "revise")
        ? "main.durableWorkflow.blocker.requestRevisionNextAction" : "main.durableWorkflow.blocker.originalRevisionEntryUnavailable") + replyHint;
    };
    const replyOption = { id: BLOCKED_SCOPE_REPLY_OPTION, label: mainT("main.durableWorkflow.blockedDirectReply"),
      description: mainT("main.durableWorkflow.blockedDirectReplyHelp") };
    const request: CustomerInputRequest = { kind: "choice", cardKind: BLOCKED_SCOPE_CARD_KIND, application: true, sourceRoleId: "application",
      flowId: view.flowId, title: title(mainT),
      question: revisionLimit ? scope.reason : reverified && evidence ? evidence.missing.length
        ? mainT("main.durableWorkflow.reverificationRemainingPrefix") + evidence.missing.length + mainT("main.durableWorkflow.reverificationRemainingSuffix")
        : mainT("main.durableWorkflow.reverificationReady")
        : preparation ? workspacePreparationSummary(view) ?? scope.reason : mainT("main.durableWorkflow.blocker.decisionRequired", { reason: scope.reason }),
      preview: preview(mainT),
      options: [...visibleOptions.map(option => ({ id: option.id, label: option.label, description: option.impact })),
        ...(offer ? [{ id: ACCEPT_MISSING_EVIDENCE_OPTION, label: mainT("main.durableWorkflow.chooseAcceptableMissingEvidence"), description: mainT("main.durableWorkflow.openEvidenceChecklist") }] : []),
        ...(groupedActions ? [{ id: OTHER_EVIDENCE_ACTIONS_OPTION, label: mainT("main.durableWorkflow.originalDispositionOptions") }] : []),
        ...(replyBinding ? [replyOption] : [])] };
    const runtime = isRuntimeKind(view.metadata.runtime) ? view.metadata.runtime : undefined;
    void Promise.resolve(customer(request, { roleId: chief, runtime, projectRoot, requestId: presentationId, sessionSignal: controller.signal,
      governanceModel: "trio", durableDecision: { cardKind: BLOCKED_SCOPE_CARD_KIND, generation,
        ...(customerOnly ? { customerOnly: true } : {}),
        host: !customerOnly && executeDecision ? {
        execute: (context, ...args) => executeDecision({
          ...context, request: { ...context.request, question: title(workflowDecisionT),
            options: context.request.options.filter(option => !(evidenceReviewOnly && option.id === BLOCKED_SCOPE_REPLY_OPTION)
              && !(revisionLimit && option.id === "stop") && option.id !== ACCEPT_MISSING_EVIDENCE_OPTION && option.id !== OTHER_EVIDENCE_ACTIONS_OPTION) },
        }, ...args),
        prepare: async () => {
          if (!await materialsCurrent()) throw new Error(roleText.blocker.decisionEvidenceChanged);
          const documents = assessment ? [scope.document, assessment.reportDocument] : [scope.document];
          return { baseDigest: digest, isCurrent: materialsCurrent, evidenceRefs: documents.map(file => ({ ...file, snapshotId: digest })),
            context: JSON.stringify({ reason: reverified ? request.question : scope.reason, origin: scope.origin, preview: preview(workflowDecisionT),
              options: replyBinding && !evidenceReviewOnly ? [...delegatedOptions, replyOption] : delegatedOptions,
              ...(evidenceReviewOnly ? { guidance: roleText.dispatch.evidenceReviewOnlyDelegatedGuidance } : {}) }) };
        },
      } : undefined },
      persistWorkflowDecision: async (answer, delegated, isMainFrameCurrent) => {
        const sourceCurrent = () => isRegistered() && (delegated ? delegated.isCurrent() : isMainFrameCurrent?.() === true);
        const selected = answer.kind === "choice" && answer.replyText === undefined && answer.selected.length === 1 ? answer.selected[0] : undefined;
        if (selected === ACCEPT_MISSING_EVIDENCE_OPTION || selected === OTHER_EVIDENCE_ACTIONS_OPTION) {
          const canOpen = () => !delegated && sourceCurrent() && current();
          const opened = canOpen() && (selected === ACCEPT_MISSING_EVIDENCE_OPTION && offer
            ? await presentMissingEvidenceChecklist(input, card, canOpen)
            : selected === OTHER_EVIDENCE_ACTIONS_OPTION && groupedActions ? await presentBlockedScopeCard(input, card) : false);
          return opened ? { ok: true, decisionId: presentationId }
            : { ok: false, stale: !current(), message: mainT("main.durableWorkflow.openCurrentDisposition") };
        }
        const replyText = replyBinding && answer.kind === "choice" && answer.selected.length === 1
          && answer.selected[0] === BLOCKED_SCOPE_REPLY_OPTION ? answer.replyText : undefined;
        const option = visibleOptions.find(item => item.id === selected)?.id;
        const replay = () => !delegated && replyText !== undefined && currentScope()?.reply?.requestId === requestId;
        const authorized = () => sourceCurrent() && (current() || replay());
        if ((!option && replyText === undefined)
          || delegated && (customerOnly || evidenceReviewOnly && replyText !== undefined || revisionLimit && option === "stop") || !authorized()
          || !replay() && !await materialsCurrent() || !authorized()) {
          return { ok: false, stale: !current(), message: mainT("main.durableWorkflow.blocker.validProjectOptionRequired") };
        }
        const address = { requestId, digest, generation, provenance: durableDecisionProvenance(generation, delegated) };
        const preflight = option === A11_ISOLATED_RETEST_OPTION && disposition && input.preflightIsolatedRetest;
        const result = await store.decideBlockedScopeChange(ref, replyText !== undefined
          ? { ...address, kind: "reply", text: replyText }
          : { ...address, option: option!, ...(afterReply ? { afterReply: afterReply.requestId } : {}) }, authorized,
        preflight ? async () => preflight(view, disposition, await observeA11Git(projectRoot, disposition.recovery?.paths)) : undefined);
        if (!result.ok) return { ok: false, stale: !current(), message: result.message };
        durable.activate();
        return { ok: true, decisionId: requestId };
      },
    })).catch(() => undefined).finally(release);
    return true;
  } catch (error) {
    release();
    throw error;
  }
}
