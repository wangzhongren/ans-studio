import type { DaprWorkflowClient, Task, WorkflowContext, WorkflowRuntime, WorkflowRuntimeStatus } from '@dapr/dapr';
import { DURABLE_ACTIVITY, DURABLE_ACTIVITY_CONTRACT, DURABLE_EXECUTOR, DURABLE_WAKE_EVENT, DURABLE_GRAPH_ACTIVITY,
  DURABLE_GRAPH_ACTIVITY_CONTRACT, DURABLE_GRAPH_EXECUTOR, DURABLE_GRAPH_WAKE_EVENT, DURABLE_EVIDENCE_AUDIT_EXECUTOR,
  DURABLE_EVIDENCE_AUDIT_ACTIVITY, DURABLE_EVIDENCE_AUDIT_ACTIVITY_CONTRACT, DURABLE_EVIDENCE_AUDIT_WAKE_EVENT,
  DURABLE_EXECUTION_CONTRACT_ACTIVITY, DURABLE_EXECUTION_CONTRACT_ACTIVITY_CONTRACT, DURABLE_EXECUTION_CONTRACT_EXECUTOR,
  DURABLE_EXECUTION_CONTRACT_WAKE_EVENT } from '../../model/durable-workflow.ts';
import type { DurableConnection, DurableDefinitionSnapshot, DurableInstanceRef, DurableResult, DurableWorkerStatus,
  DurableWorkflowRecovery, DurableWorkflowRecoveryCheckpoint } from '../../model/durable-workflow.ts';
import { DurableWorkflowService } from '../../service/durable-workflow/public.ts';
import type { ActivityInput, ActivityOutcome } from '../../service/durable-workflow/public.ts';
export { implementationTestCommand, implementationTestMatches, implementationTestRulesText, implementationWorkOrderText,
  verifyImplementationRetestInputs } from '../../service/durable-workflow/public.ts';

type Execution = { ref: DurableInstanceRef; definition: DurableDefinitionSnapshot; recovery?: DurableWorkflowRecoveryCheckpoint };
type Wake = { ref: DurableInstanceRef; key: string; executionId?: string };
type Contract = { executor: string; activityContract: number };

export interface OpenDurableWorkflowOptions {
  dataDir: string;
  presetRoot?: string;
  connection?: DurableConnection;
  registeredContracts?: readonly Contract[];
}

const compiledContract: Contract = { executor: DURABLE_EXECUTOR, activityContract: DURABLE_ACTIVITY_CONTRACT };
const graphContract: Contract = { executor: DURABLE_GRAPH_EXECUTOR, activityContract: DURABLE_GRAPH_ACTIVITY_CONTRACT };
const auditContract: Contract = { executor: DURABLE_EVIDENCE_AUDIT_EXECUTOR, activityContract: DURABLE_EVIDENCE_AUDIT_ACTIVITY_CONTRACT };
const executionContract: Contract = { executor: DURABLE_EXECUTION_CONTRACT_EXECUTOR, activityContract: DURABLE_EXECUTION_CONTRACT_ACTIVITY_CONTRACT };
const compiled = [compiledContract, graphContract, auditContract, executionContract];
function channel(contract: number) {
  if (contract === DURABLE_EXECUTION_CONTRACT_ACTIVITY_CONTRACT)
    return { activity: DURABLE_EXECUTION_CONTRACT_ACTIVITY, wakeEvent: DURABLE_EXECUTION_CONTRACT_WAKE_EVENT };
  if (contract === DURABLE_EVIDENCE_AUDIT_ACTIVITY_CONTRACT) return { activity: DURABLE_EVIDENCE_AUDIT_ACTIVITY, wakeEvent: DURABLE_EVIDENCE_AUDIT_WAKE_EVENT };
  if (contract === DURABLE_GRAPH_ACTIVITY_CONTRACT) return { activity: DURABLE_GRAPH_ACTIVITY, wakeEvent: DURABLE_GRAPH_WAKE_EVENT };
  return { activity: DURABLE_ACTIVITY, wakeEvent: DURABLE_WAKE_EVENT };
}

function sameRef(first: DurableInstanceRef, second: DurableInstanceRef | undefined): boolean {
  return second !== undefined && first.projectId === second.projectId && first.instanceId === second.instanceId
    && first.definitionId === second.definitionId && first.definitionVersion === second.definitionVersion
    && first.definitionDigest === second.definitionDigest && first.executor === second.executor
    && first.activityContract === second.activityContract;
}

function sameExecution(expected: Execution, observed?: Execution): boolean {
  return !!observed && sameRef(expected.ref, observed.ref) && JSON.stringify(expected.definition) === JSON.stringify(observed.definition)
    && JSON.stringify(expected.recovery) === JSON.stringify(observed.recovery);
}

function* executeDefinition(ctx: WorkflowContext, input: Execution): Generator<Task<unknown>, string, unknown> {
  const { ref, definition, recovery } = input;
  if ((recovery?.executionId ?? ref.instanceId) !== ctx.getWorkflowInstanceId() || ref.executor !== ctx.getWorkflowName()
    || recovery && (!sameRef(ref, recovery.ref) || recovery.original.executionId !== ref.instanceId
      || recovery.original.entry >= recovery.target.entry || recovery.target.attempt !== recovery.original.attempt)
    || ref.definitionDigest !== definition.digest || ref.definitionId !== definition.id || ref.definitionVersion !== definition.version) {
    throw new Error('固定工作流输入的身份不匹配。');
  }
  const { activity, wakeEvent } = channel(ref.activityContract);
  let stepId = recovery?.target.stepId ?? definition.start;
  let entry = recovery?.target.entry ?? 0;
  while (true) {
    if (!Object.hasOwn(definition.steps, stepId)) throw new Error('固定工作流缺少目标步骤。');
    let markTimer = false;
    const timer = ctx.createTimer(12);
    let timerActive = true;
    for (let turn = 0; ; turn++) {
      const request: ActivityInput = { ref, stepId, entry, turn, ...(recovery ? { executionId: recovery.executionId, recoveryKey: recovery.key } : {}),
        ...(markTimer ? { timer: true } : {}) };
      const result = (yield ctx.callActivity<ActivityOutcome>(activity, request)) as ActivityOutcome;
      markTimer = false;
      if (result.terminal) {
        if (timerActive) timer.cancel();
        return result.terminal;
      }
      if (result.next) {
        if (timerActive) timer.cancel();
        stepId = result.next;
        entry = result.entry;
        break;
      }
      while (true) {
        const wake = ctx.waitForExternalEvent<Wake>(wakeEvent);
        if (timerActive) {
          const winner = yield ctx.whenAny([wake, timer]);
          if (winner === timer) {
            wake.cancel();
            timerActive = false;
            markTimer = true;
            break;
          }
        }
        const incoming = (yield wake) as Wake | undefined;
        if (incoming && sameRef(ref, incoming.ref) && typeof incoming.key === 'string' && incoming.executionId === recovery?.executionId) break;
      }
    }
  }
}

export function openDurableWorkflow(options: OpenDurableWorkflowOptions) {
  const service = new DurableWorkflowService(options.dataDir, options.presetRoot);
  const registered = compiled.filter(item => !(service.modernPathAPreset && item === auditContract)
    && (!options.registeredContracts || options.registeredContracts.some(selected =>
      item.executor === selected.executor && item.activityContract === selected.activityContract)));
  let runtime: WorkflowRuntime | undefined;
  let client: DaprWorkflowClient | undefined;
  let runtimeStatus: typeof WorkflowRuntimeStatus | undefined;
  let reconciliation: Promise<void> | undefined;
  let closed = false;
  let status: DurableWorkerStatus = { state: 'pending', ...compiledContract };

  const setStatus = (state: DurableWorkerStatus['state'], reason?: string): DurableWorkerStatus => {
    status = { state, reason, ...compiledContract };
    return status;
  };

  async function startWorker(connection = options.connection): Promise<DurableWorkerStatus> {
    if (closed) throw new Error('持久工作流已关闭。');
    if (runtime) return status;
    const incompatibility = service.checkCompatibility(registered);
    if (incompatibility || !registered.length) {
      const reason = incompatibility ?? '当前应用缺少工作流注册。';
      service.engineStatus('incompatible', reason);
      return setStatus('incompatible', reason);
    }
    if (!connection || connection.daprHost !== '127.0.0.1' || !/^[0-9]{1,5}$/.test(connection.daprPort)
      || Number(connection.daprPort) < 1 || Number(connection.daprPort) > 65535) {
      const reason = '本地 Dapr gRPC 连接未就绪。';
      service.engineStatus('offline', reason);
      return setStatus('offline', reason);
    }
    const { daprHost, daprPort, daprApiToken } = connection;
    const starting = service.engineInputs();
    let candidate: WorkflowRuntime | undefined;
    let candidateClient: DaprWorkflowClient | undefined;
    try {
      const sdk = await import('@dapr/dapr');
      if (closed) return status;
      candidate = new sdk.WorkflowRuntime({ daprHost, daprPort, daprApiToken });
      candidateClient = new sdk.DaprWorkflowClient({ daprHost, daprPort, daprApiToken });
      for (const contract of registered) {
        const { activity } = channel(contract.activityContract);
        candidate.registerWorkflowByName(contract.executor, executeDefinition);
        candidate.registerActivityWithName<ActivityInput, ActivityOutcome>(activity, async (context, input) => {
          if (context.getWorkflowInstanceId() !== (input.executionId ?? input.ref.instanceId) || input.ref.executor !== contract.executor
            || input.ref.activityContract !== contract.activityContract) throw new Error('活动调用的实例或契约不匹配。');
          if (service.isRetiredLegacyPathA(input.ref)) return { entry: input.entry };
          await service.prepareA11BlockedReduction(input);
          const withdrawal = await service.prepareDocumentRevisionWithdrawal(input);
          const acceptedMissing = await service.prepareCustomerMissingEvidenceReduction(input);
          return service.apply(input, withdrawal, acceptedMissing);
        });
      }
      await candidate.start();
      if (closed) {
        await Promise.allSettled([candidate.stop(), candidateClient.stop()]);
        return status;
      }
      runtime = candidate;
      client = candidateClient;
      runtimeStatus = sdk.WorkflowRuntimeStatus;
      return setStatus('registered');
    } catch (error) {
      await Promise.allSettled([candidate?.stop(), candidateClient?.stop()]);
      if (closed) return status;
      const reason = '无法连接 Dapr Workflow Worker：' + (error instanceof Error ? error.message : String(error));
      for (const input of starting) service.engineStatus('offline', reason, input.ref, input.executionId);
      return setStatus('offline', reason);
    }
  }

  async function reconcileWorker(): Promise<void> {
    const worker = runtime;
    const dapr = client;
    const workerStatus = runtimeStatus;
    if (!worker || !dapr || !workerStatus || closed) return;
    if (!worker.isReady) {
      service.engineStatus('offline', '本地 Workflow Worker 正在重连。');
      setStatus('offline', '本地 Workflow Worker 正在重连。');
      return;
    }
    setStatus('registered');
    const resumable = new Map<string, { ref: DurableInstanceRef; executionId: string; recovery?: DurableWorkflowRecoveryCheckpoint }>();
    for (const input of service.engineInputs()) {
      try {
        const id = input.executionId;
        const execution: Execution = { ref: input.ref, definition: input.definition, ...(input.recovery ? { recovery: input.recovery } : {}) };
        const history = await dapr.getWorkflowState(id, true, AbortSignal.timeout(4000));
        if (!history?.exists) {
          if (input.scheduled) {
            service.engineStatus('history-missing', '已登记实例的持久引擎历史缺失。', input.ref, id);
            continue;
          }
          if (!service.markScheduling(input.ref, false, id)) continue;
          const scheduledId = await dapr.scheduleNewWorkflow(input.ref.executor, execution, id, undefined, AbortSignal.timeout(4000));
          if (scheduledId !== id) throw new Error('Dapr 返回不同的工作流实例 ID。');
          service.markScheduling(input.ref, true, id);
        } else {
          const stored = history.getInput<Execution>();
          if (!sameExecution(execution, stored)
            || history.name !== input.ref.executor || ![
              workerStatus.RUNNING, workerStatus.PENDING,
            ].includes(history.runtimeStatus)) {
            if (service.lookup(input.ref)?.status === 'waiting') {
              service.engineStatus('history-missing', '引擎历史身份或执行状态与 ANS 事实不一致。', input.ref, id);
            }
            continue;
          }
          if (!input.scheduled && !service.markScheduling(input.ref, true, id)) continue;
          service.engineStatus('healthy', undefined, input.ref, id);
          resumable.set(input.ref.instanceId, input);
        }
      } catch (error) {
        service.engineStatus('offline', '无法核对本地工作流历史：' + (error instanceof Error ? error.message : String(error)), input.ref, input.executionId);
      }
    }
    for (const item of service.pendingOutbox([...resumable.keys()])) {
      const execution = resumable.get(item.instanceId);
      if (!execution || item.executionId !== execution.executionId) continue;
      const claim = service.claimOutbox(item);
      if (!claim) continue;
      const { ref, executionId, recovery } = execution;
      try {
        const { wakeEvent } = channel(ref.activityContract);
        await dapr.raiseEvent(executionId, wakeEvent, { ref, key: item.key, ...(recovery ? { executionId } : {}) } satisfies Wake, AbortSignal.timeout(4000));
      } catch {
        service.postponeOutbox(claim, false);
        continue;
      }
      service.postponeOutbox(claim, true);
    }
  }

  function reconcile(): Promise<void> {
    reconciliation ??= reconcileWorker().finally(() => { reconciliation = undefined; });
    return reconciliation;
  }

  async function recoverBlockedWorkflow(ref: DurableInstanceRef, failureFactKey: string,
    isCurrent: () => boolean): Promise<DurableResult<DurableWorkflowRecovery>> {
    const stale = () => ({ ok: false as const, code: 'workflow-recovery-selection-stale', message: '当前主窗口的恢复选择已变化。' });
    if (!isCurrent()) return stale();
    const source = service.recoveryEngineSource(ref, failureFactKey);
    if (!source.ok) return source;
    if (source.value.prepared) return { ok: true, value: source.value.prepared };
    const dapr = client;
    const workerStatus = runtimeStatus;
    const unavailable = () => ({ ok: false as const, code: 'workflow-recovery-engine-unavailable',
      message: '本地 Dapr 工作流未就绪，无法核对原执行真实终态。' });
    if (!dapr || !workerStatus || !runtime?.isReady || closed) return unavailable();
    try {
      const history = await dapr.getWorkflowState(source.value.executionId, true, AbortSignal.timeout(4000));
      if (!isCurrent()) return stale();
      if (client !== dapr) return unavailable();
      if (!history?.exists || history.instanceId !== source.value.executionId || history.name !== ref.executor
        || history.runtimeStatus !== workerStatus.COMPLETED || history.getOutput() !== 'blocked'
        || !sameExecution({ ref, definition: source.value.definition }, history.getInput<Execution>())) {
        return { ok: false, code: 'workflow-recovery-terminal-invalid', message: '原 Dapr 实例的定义、执行地址或真实已阻塞结果无法核对。' };
      }
      const prepared = await service.prepareBlockedWorkflowRecovery(ref, failureFactKey, source.value.executionId,
        () => client === dapr && !closed && isCurrent());
      if (!prepared.ok) return prepared;
      await reconcile();
      return { ok: true, value: service.lookup(ref)?.blockedWorkflowRecovery ?? prepared.value };
    } catch { return unavailable(); }
  }

  async function stopWorker(): Promise<void> {
    const stoppingRuntime = runtime;
    const stoppingClient = client;
    const stopping = stoppingRuntime ? service.engineInputs() : [];
    runtime = undefined;
    client = undefined;
    runtimeStatus = undefined;
    await reconciliation;
    await Promise.allSettled([stoppingRuntime?.stop(), stoppingClient?.stop()]);
    for (const input of stopping) service.engineStatus('offline', '本地工作流 Worker 已停止。', input.ref, input.executionId);
    setStatus('pending');
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    await stopWorker();
    service.close();
  }

  return {
    prepareWorkflowDispatch: service.prepareWorkflowDispatch.bind(service),
    requestDocumentRevision: service.requestDocumentRevision.bind(service),
    submitDocumentRevision: service.submitDocumentRevision.bind(service),
    readDocumentRevisionReview: service.readDocumentRevisionReview.bind(service),
    returnDocumentRevisionForCorrection: service.returnDocumentRevisionForCorrection.bind(service),
    verifyDocumentRevisionCorrection: service.verifyDocumentRevisionCorrection.bind(service),
    decideDocumentRevision: service.decideDocumentRevision.bind(service),
    withdrawDocumentRevision: service.withdrawDocumentRevision.bind(service),
    resumeDocumentRevision: service.resumeDocumentRevision.bind(service),
    failDocumentRevision: service.failDocumentRevision.bind(service),
    prepareDirectIntentGate: service.prepareDirectIntentGate.bind(service),
    listDefinitions: service.listDefinitions.bind(service), validateDefinition: service.validateDefinition.bind(service),
    copyPreset: service.copyPreset.bind(service), importDefinition: service.importDefinition.bind(service),
    start: service.start.bind(service), owner: service.owner.bind(service), projection: service.projection.bind(service),
    startExecutionContractWorkflow: service.startExecutionContractWorkflow.bind(service),
    submitExecutionContract: service.submitExecutionContract.bind(service), decideExecutionContract: service.decideExecutionContract.bind(service),
    settleExecutionContractAuthor: service.settleExecutionContractAuthor.bind(service),
    provisionExecutionContractRoles: service.provisionExecutionContractRoles.bind(service),
    executionContractBaselinePermit: service.executionContractBaselinePermit.bind(service),
    claimExecutionContractBaseline: service.claimExecutionContractBaseline.bind(service),
    settleExecutionContractBaseline: service.settleExecutionContractBaseline.bind(service),
    reserveExecutionContractWorker: service.reserveExecutionContractWorker.bind(service),
    confirmExecutionContractWorker: service.confirmExecutionContractWorker.bind(service),
    failExecutionContractWorker: service.failExecutionContractWorker.bind(service),
    executionContractWorkerBinding: service.executionContractWorkerBinding.bind(service),
    executionContractReviewWritePermit: service.executionContractReviewWritePermit.bind(service),
    reserveExecutionContractIntegration: service.reserveExecutionContractIntegration.bind(service),
    settleExecutionContractIntegration: service.settleExecutionContractIntegration.bind(service),
    failExecutionContractIntegration: service.failExecutionContractIntegration.bind(service),
    proposeWorkflowStart: service.proposeWorkflowStart.bind(service), listWorkflowStartProposals: service.listWorkflowStartProposals.bind(service),
    refreshWorkflowStartProposal: service.refreshWorkflowStartProposal.bind(service),
    decideWorkflowStart: service.decideWorkflowStart.bind(service), startApprovedWorkflow: service.startApprovedWorkflow.bind(service),
    lookup: service.lookup.bind(service), activeProjections: service.activeProjections.bind(service),
    submitCapability: service.submitCapability.bind(service), listCapabilityEvents: service.listCapabilityEvents.bind(service),
    recordAcceptanceEnvironmentMissing: service.recordAcceptanceEnvironmentMissing.bind(service),
    recordAcceptancePreparation: service.recordAcceptancePreparation.bind(service),
    recordAssessmentDisposition: service.recordAssessmentDisposition.bind(service),
    acknowledgeAssessmentDisposition: service.acknowledgeAssessmentDisposition.bind(service),
    evidenceAuditAccess: service.evidenceAuditAccess.bind(service),
    decideB2EvidenceScope: service.decideB2EvidenceScope.bind(service),
    evidenceAuditDispatchPermit: service.evidenceAuditDispatchPermit.bind(service),
    verifyEvidenceAudit: service.verifyEvidenceAudit.bind(service),
    verifyEvidenceAuditRelease: service.verifyEvidenceAuditRelease.bind(service),
    prepareEvidenceAudit: service.prepareEvidenceAudit.bind(service),
    dispatchEvidenceCollection: service.dispatchEvidenceCollection.bind(service),
    recordEvidenceCollection: service.recordEvidenceCollection.bind(service),
    acceptMissingEvidence: service.acceptMissingEvidence.bind(service),
    reverifyEvidenceCollection: service.reverifyEvidenceCollection.bind(service),
    requestEvidenceFormalRecovery: service.requestEvidenceFormalRecovery.bind(service),
    verifyEvidenceFormalRecovery: service.verifyEvidenceFormalRecovery.bind(service),
    rejectEvidenceCollectionReport: service.rejectEvidenceCollectionReport.bind(service),
    verifyEvidenceCollectionHandback: service.verifyEvidenceCollectionHandback.bind(service),
    failEvidenceCollectionHandback: service.failEvidenceCollectionHandback.bind(service),
    recordEvidenceExecution: service.recordEvidenceExecution.bind(service),
    closeEvidenceCollection: service.closeEvidenceCollection.bind(service),
    recordEvidenceBlocker: service.recordEvidenceBlocker.bind(service),
    acceptanceDispatchPermit: service.acceptanceDispatchPermit.bind(service),
    requestAcceptancePreparationStop: service.requestAcceptancePreparationStop.bind(service),
    dispatchAcceptanceEnvironment: service.dispatchAcceptanceEnvironment.bind(service),
    settleAcceptanceEnvironment: service.settleAcceptanceEnvironment.bind(service),
    recordImplementationSelfTest: service.recordImplementationSelfTest.bind(service),
    parkA11Disposition: service.parkA11Disposition.bind(service),
    observeA11Disposition: service.observeA11Disposition.bind(service),
    resumeA11Disposition: service.resumeA11Disposition.bind(service),
    failA11Retest: service.failA11Retest.bind(service),
    requestA11DispositionStop: service.requestA11DispositionStop.bind(service),
    claimA11RecoveryEffect: service.claimA11RecoveryEffect.bind(service),
    retryA11RecoveryEffect: service.retryA11RecoveryEffect.bind(service),
    prepareBlockedScopeChange: service.prepareBlockedScopeChange.bind(service),
    decideBlockedScopeChange: service.decideBlockedScopeChange.bind(service),
    resumeBlockedScopeChange: service.resumeBlockedScopeChange.bind(service),
    completeIntentDecision: service.completeIntentDecision.bind(service), decideRelease: service.decideRelease.bind(service),
    graphCardDigest: service.graphCardDigest, bindRepository: service.bindRepository.bind(service),
    withDomainOperation: service.withDomainOperation.bind(service), checkExistingBaseline: service.checkExistingBaseline.bind(service),
    preflightTeamBaseline: service.preflightTeamBaseline.bind(service),
    listProjections: service.listProjections.bind(service), submit: service.submit.bind(service),
    listFacts: service.listFacts.bind(service), readEvidence: service.readEvidence.bind(service),
    storeEvidence: service.storeEvidence.bind(service), getEvidence: service.getEvidence.bind(service),
    claimEffect: service.claimEffect.bind(service), settleEffect: service.settleEffect.bind(service),
    claimA11IsolatedRetestDelivery: service.claimA11IsolatedRetestDelivery.bind(service),
    settleAcceptanceBrowserCapture: service.settleAcceptanceBrowserCapture.bind(service),
    listEffects: service.listEffects.bind(service), taskGitScope: service.taskGitScope.bind(service), taskWriteScope: service.taskWriteScope.bind(service),
    block: service.block.bind(service),
    acknowledgeDelivery: service.acknowledgeDelivery.bind(service),
    startWorker, stopWorker, reconcile, close, recoverBlockedWorkflow, workerStatus: () => status,
  };
}
