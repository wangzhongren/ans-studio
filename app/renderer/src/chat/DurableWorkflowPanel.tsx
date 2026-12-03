import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useChatStore } from "@/chat/chat-store";
import { isWorkflowStartCard } from "@/chat/decision-card";
import { decisionRequestOf } from "@/chat/decision-dialog";
import {
  getDurableWorkflowBridge,
  type DesktopDurableDefinition,
  type DesktopDurableInstance,
  type DesktopDurableView,
  type DesktopWorkflowStartProposal,
  type DurableDeliverySummary,
  type DurableDeliveryView,
  type DurableProblem,
  type DurableResult,
  type DurableScopeDecision,
  type DurableWorkflowBridge,
  type DurableWorkflowRecovery,
} from "@/chat/ipc";
import { runtimeLabel } from "@/chat/runtime-config";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLocaleState, useT, type MessageKey } from "@/i18n";
import { useDecisionCenterStore } from "@/stores/decision-center-store";
import { useUiStore } from "@/stores/ui-store";

const controlKeys = {
  stopped: "ui.durableWorkflow.control.stopped",
  starting: "ui.durableWorkflow.control.starting",
  ready: "ui.durableWorkflow.control.ready",
  failed: "ui.durableWorkflow.control.failed",
} satisfies Record<DesktopDurableView["controlPlane"]["state"], MessageKey>;

const engineKeys = {
  pending: "ui.durableWorkflow.engine.pending",
  healthy: "ui.durableWorkflow.engine.healthy",
  offline: "ui.durableWorkflow.engine.offline",
  incompatible: "ui.durableWorkflow.engine.incompatible",
  "history-missing": "ui.durableWorkflow.engine.historyMissing",
} satisfies Record<NonNullable<DesktopDurableInstance["engine"]>, MessageKey>;

const statusKeys: Readonly<Record<string, MessageKey>> = {
  waiting: "ui.durableWorkflow.status.waiting",
  blocked: "ui.durableWorkflow.status.blocked",
  stopped: "ui.durableWorkflow.status.stopped",
  delivered: "ui.durableWorkflow.status.delivered",
  completed: "ui.durableWorkflow.status.completed",
};

const actionKeys: Readonly<Record<string, MessageKey>> = {
  "b1-impact-readonly": "ui.durableWorkflow.action.b1",
  "b1-open-followup-attempt": "ui.durableWorkflow.action.b1Followup",
  "accept-b3-advance-with-b2-scope": "ui.durableWorkflow.action.b2",
  "b3-implement-and-accept": "ui.durableWorkflow.action.b3",
  "b4-customer-merge-main": "ui.durableWorkflow.action.b4",
  "readonly-report": "ui.durableWorkflow.action.readonlyReport",
  "wait-for-review": "ui.durableWorkflow.action.readonlyReview",
};

const contractMilestones = {
  "zh-CN": ["执行契约", "开工准备", "实施与返工", "独立验收与交付"],
  "en-US": ["Execution contract", "Team preparation", "Implementation and rework", "Independent review and delivery"],
} as const;

const contractActions: Readonly<Record<string, 0 | 1 | 2 | 3>> = {
  "author-execution-contract": 0,
  "confirm-execution-contract": 0,
  "retry-execution-contract": 0,
  "provision-execution-contract-roles": 1,
  "establish-execution-contract-baseline": 1,
  "independent-standard": 1,
  "operations-implementation": 2,
  "retry-implementation": 2,
  "independent-assessment": 3,
  "open-environment-recovery": 3,
  "operations-environment-recovery": 3,
  "archive-acceptance": 3,
  "customer-publish": 3,
};

const approvalKeys: Readonly<Record<string, MessageKey>> = {
  pending: "ui.durableWorkflow.approval.pending",
  approve: "ui.durableWorkflow.approval.approve",
  reject: "ui.durableWorkflow.approval.reject",
};

const evidenceKeys = {
  analysis: "ui.durableWorkflow.evidence.analysis",
  scope: "ui.durableWorkflow.evidence.scope",
  operator: "ui.durableWorkflow.evidence.operator",
  approval: "ui.durableWorkflow.evidence.approval",
} satisfies Record<NonNullable<DesktopDurableInstance["evidence"]>[number]["kind"], MessageKey>;

const sourceKeys = {
  project: "ui.durableWorkflow.sourceProject",
  preset: "ui.durableWorkflow.sourcePreset",
} satisfies Record<DesktopDurableDefinition["source"], MessageKey>;

const pendingTaskKeys: Readonly<Record<string, MessageKey>> = {
  pending: "ui.work.pendingTitle",
  reported: "ui.durableWorkflow.taskReported",
};

const proposalKeys = {
  pending: "ui.durableWorkflow.approval.pending",
  approved: "ui.durableWorkflow.startApproved",
  rejected: "ui.durableWorkflow.approval.reject",
  revoked: "ui.durableWorkflow.proposalRevoked",
  stale: "ui.durableWorkflow.proposalStale",
  started: "ui.durableWorkflow.startStarted",
} satisfies Record<DesktopWorkflowStartProposal["state"], MessageKey>;

const startupKeys = {
  waiting: "ui.durableWorkflow.startApproved",
  blocked: "ui.durableWorkflow.status.blocked",
  created: "ui.durableWorkflow.startCreated",
  scheduled: "ui.durableWorkflow.startScheduled",
} satisfies Record<NonNullable<DesktopWorkflowStartProposal["startup"]>["state"], MessageKey>;

const proposalDecisionKeys = {
  approve: "ui.durableWorkflow.approval.approve",
  reject: "ui.durableWorkflow.approval.reject",
  revoke: "ui.durableWorkflow.proposalRevoked",
} satisfies Record<NonNullable<DesktopWorkflowStartProposal["decision"]>["action"], MessageKey>;

function detail(problem: Partial<DurableProblem>): string {
  return [problem.code, problem.path, problem.message].filter(Boolean).join(" · ");
}

function Fact({ label, value, wide }: { label: string; value?: string | number; wide?: boolean }) {
  if (value === undefined || value === "") return null;
  return (
    <div className={wide ? "ps-row col-span-full" : "ps-row"}>
      <dt className="ps-secondary">{label}</dt>
      <dd className="ps-primary m-0 whitespace-pre-wrap">{value}</dd>
    </div>
  );
}

function ScopeDecision({ decision }: { decision: DurableScopeDecision }) {
  const t = useT();
  const { b3Request, b1Report, baseline } = decision;
  return (
    <details className="ps-details" data-durable-scope-decision={decision.id}>
      <summary>{t("ui.durableWorkflow.scopeAudit")} · <code>{decision.kind}</code></summary>
      <dl className="ps-list">
        <Fact label={t("ui.durableWorkflow.recordId")} value={decision.id} />
        <Fact label={t("ui.durableWorkflow.b3Request")} value={[b3Request.key, b3Request.sourceTaskId, b3Request.digest].join(" · ")} />
        <Fact label={t("ui.durableWorkflow.evidence.analysis")} value={[b1Report.key, b1Report.path, b1Report.sha256].join(" · ")} />
        <Fact label={t("ui.durableWorkflow.attempt")} value={b1Report.attempt} />
        <Fact label={t("ui.durableWorkflow.baseline")} value={`${baseline.branch} · ${baseline.oid}`} />
        <Fact label={t("ui.durableWorkflow.candidateSource")} value={`${decision.candidateSource} · ${decision.candidates.join(", ")}`} />
        {decision.writeSets.map(({ roleId, paths }) => (
          <Fact key={roleId} label={`${t("ui.durableWorkflow.writeSets")} · ${roleId}`} value={paths.join(", ")} />
        ))}
        <Fact label={t("ui.durableWorkflow.scopeReason")} value={decision.reason} />
        <Fact label={t("ui.durableWorkflow.recordedAt")} value={decision.recordedAt} />
      </dl>
    </details>
  );
}

function AcceptedMissingEvidence({ rows }: {
  rows: NonNullable<DurableDeliveryView["delivery"]["acceptedMissingEvidence"]>;
}) {
  const headingId = useId();
  const locale = useLocaleState((state) => state.locale);
  const copy = locale === "zh-CN" ? {
    heading: "客户接受未验证",
    decision: "客户决定",
    existingEvidence: "已有证据",
  } : {
    heading: "Customer accepted as unverified",
    decision: "Customer decision",
    existingEvidence: "Existing evidence",
  };

  return (
    <section className="ps-section" aria-labelledby={headingId} data-delivery-accepted-missing-evidence>
      <h3 id={headingId} className="ps-heading">{copy.heading}</h3>
      <ul className="ps-list">
        {rows.map((row) => (
          <li className="ps-row" key={row.rowId}>
            <p className="ps-primary m-0">{[row.requirementId, row.behavior].filter(Boolean).join(" · ")}</p>
            <p className="ps-secondary m-0">{[row.source, ...row.paths].filter(Boolean).join(" · ")}</p>
            <p className="ps-primary m-0 whitespace-pre-wrap">{row.reason}</p>
            <p className="ps-primary m-0 whitespace-pre-wrap">{row.impact}</p>
            {row.existingEvidenceIds.length > 0 && (
              <p className="ps-secondary m-0">{copy.existingEvidence} · {row.existingEvidenceIds.join(", ")}</p>
            )}
            <p className="ps-secondary m-0">{copy.decision} · <code>{row.decisionKey}</code></p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DeliveryExplanation({
  bridge, projectRoot, instanceId, summary,
}: {
  bridge: DurableWorkflowBridge;
  projectRoot: string;
  instanceId: string;
  summary: DurableDeliverySummary;
}) {
  const t = useT();
  const deliveryId = summary.id;
  const releaseRequestId = summary.releaseRequestId;
  const generation = useRef(0);
  const section = useRef<HTMLElement>(null);
  const explanation = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState(false);
  const [view, setView] = useState<DurableDeliveryView>();
  const [confirmed, setConfirmed] = useState<DurableDeliverySummary>();
  const [readError, setReadError] = useState<true | DurableProblem>();
  const [ackError, setAckError] = useState<true | DurableProblem>();
  const [ackAttempt, setAckAttempt] = useState(0);
  const receipt = confirmed ?? summary;
  const delivered = receipt.state === "delivered";

  useLayoutEffect(() => () => { generation.current += 1; }, []);

  const open = async () => {
    const current = ++generation.current;
    setReading(true);
    setReadError(undefined);
    setAckError(undefined);
    try {
      const result = await bridge.readDurableWorkflowDelivery({ projectRoot, instanceId, deliveryId });
      if (generation.current !== current || !section.current?.isConnected ||
          !section.current.closest<HTMLDetailsElement>("details[data-durable-workflow]")?.open ||
          !useUiStore.getState().drawerOpen || useChatStore.getState().projectRoot !== projectRoot) return;
      if (!result.ok) {
        setReadError(result);
      } else if (result.value.delivery.id !== deliveryId || result.value.delivery.releaseRequestId !== releaseRequestId) {
        setReadError(true);
      } else {
        setView(result.value);
        if (result.value.delivery.state === "delivered") setConfirmed(result.value.delivery);
      }
    } catch {
      if (generation.current === current) setReadError(true);
    } finally {
      if (generation.current === current) setReading(false);
    }
  };

  useLayoutEffect(() => {
    if (view) explanation.current?.focus();
  }, [view]);

  useEffect(() => {
    if (!view || delivered) return;
    const current = generation.current;
    let active = true;
    let afterPaint = 0;
    const isCurrent = () => active && generation.current === current && explanation.current?.isConnected &&
      section.current?.closest<HTMLDetailsElement>("details[data-durable-workflow]")?.open &&
      useChatStore.getState().projectRoot === projectRoot && useUiStore.getState().drawerOpen;
    // Give the explanation a frame on screen before forwarding the view token.
    const beforePaint = window.requestAnimationFrame(() => {
      afterPaint = window.requestAnimationFrame(() => {
        if (!isCurrent() || !explanation.current?.getClientRects().length) return;
        void bridge.acknowledgeDurableWorkflowDelivery({ projectRoot, instanceId, deliveryId, viewToken: view.viewToken })
          .then((result) => {
            if (!isCurrent()) return;
            if (!result.ok) setAckError(result);
            else if (result.value.id !== deliveryId || result.value.releaseRequestId !== releaseRequestId ||
                     result.value.state !== "delivered") setAckError(true);
            else setConfirmed(result.value);
          })
          .catch(() => { if (isCurrent()) setAckError(true); });
      });
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(beforePaint);
      window.cancelAnimationFrame(afterPaint);
    };
  }, [ackAttempt, bridge, delivered, deliveryId, instanceId, projectRoot, releaseRequestId, view]);

  const issue = readError || (!delivered && ackError);
  return (
    <section
      className="ps-section"
      aria-label={t("ui.durableWorkflow.delivery")}
      data-durable-delivery={deliveryId}
      data-delivery-state={receipt.state}
      ref={section}
    >
      <p className="ps-focus" role="status">
        {t("ui.durableWorkflow.delivery")} · {t(delivered ? "ui.durableWorkflow.deliveryDelivered" : "ui.durableWorkflow.deliveryPending")}
        {receipt.deliveredAt ? ` · ${receipt.deliveredAt}` : ""}
      </p>
      {!view ? (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => void open()} disabled={reading}>
          {t(reading ? "ui.durableWorkflow.loading" : "ui.durableWorkflow.openDelivery")}
        </Button>
      ) : (
        <div className="ps-section" tabIndex={-1} ref={explanation} data-delivery-explanation>
          <dl className="ps-list">
            <Fact label={t("ui.durableWorkflow.recordId")} value={view.delivery.id} />
            <Fact label={t("ui.durableWorkflow.approval")} value={view.delivery.releaseRequestId} />
            <Fact label={t("ui.durableWorkflow.mergeCommit")} value={view.delivery.mergeOid} />
            <Fact label={t("ui.durableWorkflow.deliveryFiles")} value={view.delivery.files.join(", ")} />
            <Fact label={t("ui.durableWorkflow.diffDigest")} value={view.delivery.diffDigest} />
            {[view.delivery.operatorReport, ...(view.delivery.operatorReportArtifacts ?? [])].map(({ path, sha256 }) => (
              <Fact key={`${path}:${sha256}`} label={t("ui.durableWorkflow.evidence.operator")} value={`${path} · ${sha256}`} />
            ))}
            <Fact label={t("ui.durableWorkflow.recordedAt")} value={view.delivery.createdAt} />
          </dl>
          {!!view.delivery.acceptedMissingEvidence?.length && (
            <AcceptedMissingEvidence rows={view.delivery.acceptedMissingEvidence} />
          )}
          {view.delivery.runtimeVerification === "not-independently-verified" ? (
            <p className="ps-note">{t("ui.durableWorkflow.runtimeUnverified")}</p>
          ) : null}
          <div className="ps-tools">
            {ackError && !delivered ? (
              <Button type="button" variant="outline" size="sm" onClick={() => { setAckError(undefined); setAckAttempt((value) => value + 1); }}>
                {t("ui.durableWorkflow.retryDeliveryAck")}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" onClick={() => {
              generation.current += 1;
              setAckError(undefined);
              setView(undefined);
            }}>
              {t("shared.common.close")}
            </Button>
          </div>
        </div>
      )}
      {issue ? <p className="ps-error" role="alert">{issue === true ? t("ui.durableWorkflow.requestError") : detail(issue)}</p> : null}
    </section>
  );
}

function BlockedWorkflowRecovery({
  recovery, projectRoot, projectId, instanceId, bridge, onRefresh,
}: {
  recovery: DurableWorkflowRecovery;
  projectRoot: string;
  projectId: string;
  instanceId: string;
  bridge: DurableWorkflowBridge;
  onRefresh: () => void;
}) {
  const locale = useLocaleState((state) => state.locale);
  const copy = locale === "zh-CN" ? {
    open: "恢复取证报告",
    confirm: "确认恢复",
    cancel: "取消",
    ask: "从原工单续交取证报告，沿用已有测试回执。",
    starting: "正在启动恢复",
    running: "已继续原取证工单",
    failed: "恢复失败",
  } : {
    open: "Resume evidence report",
    confirm: "Confirm recovery",
    cancel: "Cancel",
    ask: "Resume the original evidence report task using the existing test receipts.",
    starting: "Starting recovery",
    running: "Original evidence task resumed",
    failed: "Recovery failed",
  };
  const section = useRef<HTMLElement>(null);
  const inFlight = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<DurableWorkflowRecovery>();
  const [error, setError] = useState<true | DurableProblem>();
  const current = recovery.state === "eligible" ? result ?? recovery : recovery;
  const isCurrent = () => Boolean(section.current?.isConnected &&
    section.current.closest<HTMLDetailsElement>("details[data-durable-workflow]")?.open &&
    useUiStore.getState().drawerOpen && useChatStore.getState().projectRoot === projectRoot);

  const confirm = async () => {
    if (!confirming || inFlight.current || !isCurrent() || current.state !== "eligible") return;
    inFlight.current = true;
    setConfirming(false);
    setSending(true);
    setError(undefined);
    try {
      const response = await bridge.recoverBlockedDurableWorkflow?.({
        projectRoot, projectId, instanceId, failureFactKey: recovery.failureFactKey,
      });
      if (!isCurrent()) return;
      if (response?.ok && response.value.failureFactKey === recovery.failureFactKey) {
        setResult(response.value);
        onRefresh();
      } else {
        setError(response && !response.ok ? response : true);
      }
    } catch {
      if (isCurrent()) setError(true);
    } finally {
      inFlight.current = false;
      if (section.current?.isConnected) setSending(false);
    }
  };

  const state = sending ? "starting" : current.state;
  return (
    <section ref={section} className="ps-section" aria-label={copy.open} data-durable-recovery={state}>
      {state === "eligible" && !confirming ? (
        <Button type="button" variant="outline" size="sm" className="self-start"
          onClick={() => { setError(undefined); setConfirming(true); }}>
          {copy.open}
        </Button>
      ) : null}
      {state === "eligible" && confirming ? (
        <>
          <p className="ps-note">{copy.ask}</p>
          <div className="ps-tools">
            <Button type="button" variant="outline" size="sm" onClick={() => void confirm()}>{copy.confirm}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>{copy.cancel}</Button>
          </div>
        </>
      ) : null}
      {state !== "eligible" ? (
        <p className={state === "failed" ? "ps-error break-all" : "ps-note break-all"} role="status">
          {[copy[state], current.message].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      {error && state === "eligible" ? (
        <p className="ps-error break-all" role="status">{error === true ? copy.failed : detail(error)}</p>
      ) : null}
    </section>
  );
}

function InstanceStatus({ instance, projectRoot, bridge, drawerOpen, projectionCurrent, onRefresh }: {
  instance: DesktopDurableInstance;
  projectRoot: string;
  bridge: DurableWorkflowBridge;
  drawerOpen: boolean;
  projectionCurrent: boolean;
  onRefresh: () => void;
}) {
  const t = useT();
  const locale = useLocaleState((state) => state.locale);
  const runtime = useUiStore((state) => state.runtime);
  const roles = useChatStore((state) => state.roles);
  const approval = instance.approval;
  const canOpenApproval = useChatStore((state) =>
    approval?.status === "pending" && Boolean(state.pendingOperator[approval.requestId]),
  );
  const statusKey = statusKeys[instance.status];
  const phaseKey = instance.action ? actionKeys[instance.action] : undefined;
  const approvalKey = approval ? approvalKeys[approval.status] : undefined;
  const pendingTasks = instance.pendingTasks?.filter(({ state }) => state === "pending" || state === "reported");
  const contractMilestone = instance.action && Object.hasOwn(contractActions, instance.action)
    ? contractActions[instance.action]
    : instance.status === "delivered" ? 3 : undefined;
  return (
    <>
      {instance.executionContractState ? (
        <ol className="m-0 list-decimal space-y-1 pl-6" aria-label={t("ui.durableWorkflow.phase")} data-contract-milestones>
          {contractMilestones[locale].map((label, index) => (
            <li key={label} aria-current={index === contractMilestone ? "step" : undefined}
              className={index === contractMilestone ? "ps-primary font-semibold" : "ps-secondary"}>
              {label}
            </li>
          ))}
        </ol>
      ) : null}
      <dl className="m-0 grid grid-cols-2 gap-1">
        <Fact label={t("ui.durableWorkflow.instance")} value={instance.instanceId} wide />
        <Fact label={t("ui.durableWorkflow.owner")} value={instance.owner === "dapr" ? "Dapr" : instance.owner} />
        <Fact
          label={t("ui.durableWorkflow.definition")}
          value={instance.definitionName && instance.definitionName !== instance.definitionId
            ? `${instance.definitionName} · ${instance.definitionId}`
            : instance.definitionId}
        />
        <Fact label={t("ui.durableWorkflow.version")} value={instance.definitionVersion} />
        <Fact label={t("ui.durableWorkflow.definitionSource")} value={instance.definitionSource ? t(sourceKeys[instance.definitionSource]) : undefined} />
        <Fact label={t("ui.durableWorkflow.schema")} value={instance.schema} />
        <Fact label={t("ui.durableWorkflow.digest")} value={instance.definitionDigest} wide />
        <Fact label={t("ui.durableWorkflow.phase")} value={phaseKey ? t(phaseKey) : instance.action} wide />
        <Fact
          label={t("ui.durableWorkflow.step")}
          value={instance.stepName === instance.stepId ? instance.stepId : `${instance.stepName} · ${instance.stepId}`}
        />
        <Fact label={t("ui.durableWorkflow.attempt")} value={instance.attempt} />
        <Fact label={t("ui.durableWorkflow.status")} value={statusKey ? t(statusKey) : instance.status} />
        <Fact label={t("ui.durableWorkflow.engine")} value={instance.engine ? t(engineKeys[instance.engine]) : undefined} />
        <Fact label={t("ui.durableWorkflow.waiting")} value={instance.waiting} wide />
        <Fact label={t("ui.durableWorkflow.blocked")} value={instance.blockedReason} wide />
        {approval ? (
          <Fact
            label={t("ui.durableWorkflow.approval")}
            value={`${approvalKey ? t(approvalKey) : approval.status} · ${approval.requestId}`}
            wide
          />
        ) : null}
      </dl>
      {instance.flowId ? <p className="ps-focus">{t("ui.versionChange.flow", { flowId: instance.flowId })}</p> : null}
      {drawerOpen && projectionCurrent && bridge.recoverBlockedDurableWorkflow && instance.projectId && instance.blockedWorkflowRecovery ? (
        <BlockedWorkflowRecovery
          key={JSON.stringify([projectRoot, instance.projectId, instance.instanceId, instance.blockedWorkflowRecovery.failureFactKey])}
          recovery={instance.blockedWorkflowRecovery}
          projectRoot={projectRoot}
          projectId={instance.projectId}
          instanceId={instance.instanceId}
          bridge={bridge}
          onRefresh={onRefresh}
        />
      ) : null}
      {pendingTasks?.length ? (
        <section className="ps-section" aria-label={t("ui.durableWorkflow.pendingTasks")} data-durable-pending-tasks>
          <h3 className="ps-heading">{t("ui.durableWorkflow.pendingTasks")}</h3>
          <ul className="ps-list">
            {pendingTasks.map((task) => (
              <li className="ps-row" key={task.taskId}>
                <span className="ps-primary">{t("ui.taskCenter.taskAria", {
                  taskId: task.taskId,
                  status: pendingTaskKeys[task.state] ? t(pendingTaskKeys[task.state]) : task.state,
                })}</span>
                <span className="ps-secondary">{(instance.executionContractState && roles.find((role) =>
                  role.builtIn === true && role.roleId === task.roleId)?.displayName) || task.roleId} · {task.stepId} · {t("ui.durableWorkflow.attempt")} {task.attempt}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {approval && canOpenApproval ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => useDecisionCenterStore.getState().open(approval.requestId)}
        >
          {t("ui.durableWorkflow.openApproval")}
        </Button>
      ) : null}
      {approval?.status === "pending" && !canOpenApproval && instance.runtime && instance.runtime !== runtime ? (
        <p className="ps-note">{t("ui.durableWorkflow.approvalRuntime", { runtime: runtimeLabel(instance.runtime, locale) })}</p>
      ) : null}
      {instance.scopeDecision ? <ScopeDecision decision={instance.scopeDecision} /> : null}
      {instance.delivery && drawerOpen ? (
        <DeliveryExplanation
          key={`${instance.instanceId}:${instance.delivery.id}:${instance.delivery.releaseRequestId}`}
          bridge={bridge}
          projectRoot={projectRoot}
          instanceId={instance.instanceId}
          summary={instance.delivery}
        />
      ) : null}
      {instance.evidence?.length ? (
        <details className="ps-details">
          <summary>{t("ui.durableWorkflow.evidence")}</summary>
          <dl className="ps-list">
            {instance.evidence.map(({ kind, sha256 }) => (
              <Fact key={kind} label={t(evidenceKeys[kind])} value={sha256} />
            ))}
          </dl>
        </details>
      ) : null}
    </>
  );
}

function definitionKey(definition: DesktopDurableDefinition): string {
  return `${definition.source}:${definition.file}`;
}

function projectOverride(definitions: readonly DesktopDurableDefinition[], preset: DesktopDurableDefinition) {
  return definitions.find((definition) => definition.source === "project" &&
    (definition.id === preset.id || definition.file === preset.file));
}

function WorkflowStartProposals({
  bridge, projectRoot, refreshVersion, onFindInstance,
}: {
  bridge: DurableWorkflowBridge;
  projectRoot: string;
  refreshVersion: number;
  onFindInstance: (id: string) => void;
}) {
  const t = useT();
  const pendingOperator = useChatStore((state) => state.pendingOperator);
  const queuedOperator = useChatStore((state) => state.queuedOperator);
  const [proposals, setProposals] = useState<DesktopWorkflowStartProposal[]>();
  const [loadError, setLoadError] = useState<true | DurableProblem>();
  const [revokeError, setRevokeError] = useState<{ id: string; problem: true | DurableProblem }>();
  const [revoking, setRevoking] = useState("");
  const revokeLock = useRef(false);
  const mounted = useRef(false);
  const revision = useRef(0);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const refresh = async () => {
      const version = revision.current;
      try {
        const result = await bridge.listWorkflowStartProposals({ projectRoot });
        if (!current || version !== revision.current) return;
        if (result.ok) {
          setProposals(result.value);
          setLoadError(undefined);
        } else {
          setLoadError(result);
        }
      } catch {
        if (current && version === revision.current) setLoadError(true);
      } finally {
        if (current) timer = window.setTimeout(() => void refresh(), 2_000);
      }
    };
    void refresh();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [bridge, projectRoot, refreshVersion]);

  const revoke = async (proposal: DesktopWorkflowStartProposal) => {
    if (revokeLock.current || proposal.state !== "pending" || useChatStore.getState().projectRoot !== projectRoot) return;
    const { activationId, requestId } = proposal;
    revokeLock.current = true;
    setRevoking(activationId);
    setRevokeError(undefined);
    try {
      const result = await bridge.revokeWorkflowStartProposal({ projectRoot, activationId, requestId });
      if (!mounted.current || useChatStore.getState().projectRoot !== projectRoot) return;
      if (!result.ok) {
        setRevokeError({ id: activationId, problem: result });
        return;
      }
      if (result.value.activationId !== activationId || result.value.requestId !== requestId) {
        setRevokeError({ id: activationId, problem: true });
        return;
      }
      revision.current += 1;
      setProposals((records) => records?.map((record) => record.activationId === activationId ? result.value : record));
    } catch {
      if (mounted.current) setRevokeError({ id: activationId, problem: true });
    } finally {
      revokeLock.current = false;
      if (mounted.current) setRevoking("");
    }
  };

  return (
    <section className="ps-section" aria-label={t("ui.durableWorkflow.startProposals")} data-workflow-start-proposals>
      <h3 className="ps-title">{t("ui.durableWorkflow.startProposals")}</h3>
      <p className="ps-note">{t("ui.durableWorkflow.activationHelp")}</p>
      {loadError ? (
        <p className="ps-error" role="alert">
          {loadError === true ? t("ui.durableWorkflow.statusError") : detail(loadError)}
        </p>
      ) : null}
      {proposals?.length === 0 ? <p className="ps-note">{t("ui.durableWorkflow.noStartProposals")}</p> : null}
      {!proposals && !loadError ? <p className="ps-note" role="status">{t("ui.durableWorkflow.loading")}</p> : null}
      {proposals?.map((proposal) => {
        const { activationId, requestId, decision, definition, instanceId, startup } = proposal;
        const canReview = proposal.state === "pending" && isWorkflowStartCard(decisionRequestOf(pendingOperator[requestId]));
        const queued = proposal.state === "pending" && Boolean(queuedOperator[requestId]);
        const statusKey = startup && (proposal.state === "approved" || proposal.state === "started")
          ? startupKeys[startup.state]
          : proposalKeys[proposal.state];
        const failure = revokeError?.id === activationId ? revokeError.problem : undefined;
        return (
          <details
            className="ps-details ps-row"
            key={activationId}
            data-workflow-start-proposal={activationId}
            data-request-id={requestId}
            data-proposal-state={proposal.state}
            data-startup-state={startup?.state}
          >
            <summary className="ps-primary">{definition.name} · {t(statusKey)}</summary>
            <dl className="ps-list">
              <Fact label={t("ui.durableWorkflow.originalRequest")} value={proposal.requirement.text} />
              <Fact label={t("ui.durableWorkflow.proposalReason")} value={proposal.reason} />
              <Fact label={t("ui.durableWorkflow.definition")} value={definition.id} />
              <Fact label={t("ui.durableWorkflow.definitionSource")} value={t(sourceKeys[definition.source])} />
              <Fact label={t("ui.durableWorkflow.version")} value={definition.version} />
              <Fact label={t("ui.durableWorkflow.digest")} value={definition.digest} />
              <Fact label={t("ui.durableWorkflow.activationId")} value={activationId} />
              <Fact label={t("ui.durableWorkflow.recordId")} value={requestId} />
              <Fact label={t("ui.durableWorkflow.proposalGeneration")} value={proposal.generation} />
              <Fact label={t("ui.durableWorkflow.recordedAt")} value={proposal.createdAt} />
              {decision ? <Fact label={t("ui.decisionDialog.result")} value={`${t(proposalDecisionKeys[decision.action])} · ${decision.at}`} /> : null}
              <Fact label={t("ui.durableWorkflow.instance")} value={instanceId} />
            </dl>
            {startup?.code || startup?.message ? <p className="ps-error" role="status">{detail(startup)}</p> : null}
            {queued ? <p className="ps-note">{t("ui.decisionDialog.statusQueued")}</p> : null}
            {failure ? (
              <p className="ps-error" role="alert">{failure === true ? t("ui.durableWorkflow.requestError") : detail(failure)}</p>
            ) : null}
            <div className="ps-tools">
              {canReview ? (
                <Button type="button" variant="outline" size="sm" disabled={Boolean(revoking)}
                  onClick={() => useDecisionCenterStore.getState().open(requestId)}>
                  {t("ui.decisionDialog.open")}
                </Button>
              ) : null}
              {proposal.state === "pending" ? (
                <Button type="button" variant="outline" size="sm" disabled={Boolean(revoking)} onClick={() => void revoke(proposal)}>
                  {t("ui.durableWorkflow.revokeProposal")}
                </Button>
              ) : null}
              {instanceId ? (
                <Button type="button" variant="outline" size="sm" onClick={() => onFindInstance(instanceId)}>
                  {t("ui.durableWorkflow.find")}
                </Button>
              ) : null}
            </div>
          </details>
        );
      })}
    </section>
  );
}

function WorkflowDefinitions({
  bridge,
  projectRoot,
  refreshVersion,
  canStart,
  onStarted,
}: {
  bridge: DurableWorkflowBridge;
  projectRoot: string;
  refreshVersion: number;
  canStart: boolean;
  onStarted: (view: DesktopDurableView) => void;
}) {
  const t = useT();
  const runtime = useUiStore((state) => state.runtime);
  const definitionLabelId = useId();
  const requirementLabelId = useId();
  const [definitions, setDefinitions] = useState<DesktopDurableDefinition[]>();
  const [listError, setListError] = useState<true | DurableProblem>();
  const [selection, setSelection] = useState<DesktopDurableDefinition>();
  const [validated, setValidated] = useState<DesktopDurableDefinition>();
  const [error, setError] = useState<true | DurableProblem>();
  const [requirement, setRequirement] = useState("");
  const [startUnknown, setStartUnknown] = useState(false);
  const startRequest = useRef<{ key: string; id: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const busyLock = useRef(false);
  const listRevision = useRef(0);
  const selectedKey = selection && definitionKey(selection);
  const selected = definitions?.find((definition) => definitionKey(definition) === selectedKey);
  const missingSelection = Boolean(definitions && selection && !selected);
  const choices = definitions?.filter((definition) => (
    definition.source === "project" || !projectOverride(definitions, definition)
  ));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    const revision = ++listRevision.current;
    setDefinitions(undefined);
    setValidated(undefined);
    setListError(undefined);
    if (!busyLock.current) setError(undefined);
    void bridge.listDurableWorkflows({ projectRoot }).then((result) => {
      if (!current || revision !== listRevision.current) return;
      if (!result.ok) {
        setListError(result);
        return;
      }
      const listed = result.value.definitions;
      setDefinitions(listed);
      setSelection((previous) => {
        if (previous) return previous.source === "preset" ? projectOverride(listed, previous) ?? previous : previous;
        const supported = listed.filter((definition) => definition.executionContract?.version === 1 && definition.digest && !definition.error &&
          (definition.source === "project" || !projectOverride(listed, definition)));
        return supported.length === 1 ? supported[0] : undefined;
      });
    }).catch(() => {
      if (current && revision === listRevision.current) setListError(true);
    });
    return () => { current = false; };
  }, [bridge, projectRoot, refreshVersion]);

  const validate = async () => {
    if (!selected || busyLock.current) return;
    const revision = listRevision.current;
    busyLock.current = true;
    setBusy(true);
    setError(undefined);
    setValidated(undefined);
    try {
      const result = await bridge.validateDurableWorkflow({
        projectRoot, definitionId: selected.id, source: selected.source, expectedDigest: selected.digest,
      });
      if (!mounted.current || revision !== listRevision.current) return;
      if (!result.ok) setError(result);
      else if (result.value.error) setError(result.value.error);
      else setValidated(result.value);
    } catch {
      if (mounted.current && revision === listRevision.current) setError(true);
    } finally {
      busyLock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const installDefinition = async (operation: () => Promise<DurableResult<DesktopDurableDefinition>>) => {
    if (busyLock.current) return;
    busyLock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await operation();
      if (!mounted.current) return;
      if (!result.ok) {
        if (result.code !== "workflow-import-cancelled") setError(result);
        return;
      }
      const installed = result.value;
      const key = definitionKey(installed);
      listRevision.current += 1;
      setDefinitions((previous) => [installed, ...(previous ?? []).filter((definition) => definitionKey(definition) !== key)]);
      setListError(undefined);
      setSelection(installed);
      setValidated(installed);
    } catch {
      if (mounted.current) setError(true);
    } finally {
      busyLock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const issue = error || listError;
  const definition = selected && (validated ?? selected);
  const startable = definition?.executionContract?.version === 1 && !definition.error && definition.digest && definition;
  const start = async () => {
    if (!startable || !bridge.startDurableWorkflow || !canStart || !requirement.trim() || busyLock.current) return;
    const { id, source, digest } = startable;
    if (!digest) return;
    const key = JSON.stringify([projectRoot, id, source, digest, runtime, requirement]);
    if (startRequest.current?.key !== key) startRequest.current = { key, id: crypto.randomUUID() };
    busyLock.current = true;
    setBusy(true);
    setError(undefined);
    setStartUnknown(false);
    try {
      const result = await bridge.startDurableWorkflow({
        projectRoot, definitionId: id, source, expectedDigest: digest, requestId: startRequest.current.id,
        text: requirement, runtime,
      });
      if (!mounted.current) return;
      if (!result.ok) setError(result);
      else if (!result.value.instance) setStartUnknown(true);
      else {
        startRequest.current = undefined;
        setRequirement("");
        onStarted(result.value);
      }
    } catch {
      if (mounted.current) setStartUnknown(true);
    } finally {
      busyLock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <section className="ps-section" aria-label={t("ui.durableWorkflow.definitions")} aria-busy={busy}>
      {issue ? (
        <p className="ps-error break-all" role="alert">
          {issue === true ? t("ui.durableWorkflow.requestError") : detail(issue)}
        </p>
      ) : null}
      {definitions?.length === 0 ? (
        <p className="ps-note">{t("ui.durableWorkflow.none")}</p>
      ) : null}
      {!definitions && !listError ? (
        <p className="ps-note" role="status">{t("ui.durableWorkflow.loading")}</p>
      ) : null}
      {choices?.length || missingSelection ? (
        <>
          <label className="ps-heading" htmlFor={definitionLabelId}>{t("ui.durableWorkflow.definition")}</label>
          <select
            id={definitionLabelId}
            className="role-log-select max-w-full"
            value={selectedKey ?? ""}
            disabled={busy}
            onChange={(event) => {
              setSelection(choices?.find((definition) => definitionKey(definition) === event.target.value));
              setValidated(undefined);
              setError(undefined);
            }}
          >
            <option value="">{t("ui.durableWorkflow.choose")}</option>
            {missingSelection && selection ? (
              <option value={selectedKey} disabled>{selection.name || selection.id} · {t(sourceKeys[selection.source])}</option>
            ) : null}
            {choices?.map((entry) => (
              <option key={definitionKey(entry)} value={definitionKey(entry)}>
                {entry.name && entry.name !== entry.id ? `${entry.name} · ` : ""}{entry.id} · {t(sourceKeys[entry.source])}
              </option>
            ))}
          </select>
          {missingSelection ? <p className="ps-error" role="alert">{t("ui.durableWorkflow.definitionMissing")}</p> : null}
          {definition?.error && !error ? (
            <p className="ps-error break-all" role="alert">{detail(definition.error)}</p>
          ) : null}
          {definition && !definition.error ? (
            <dl className="ps-list">
              <Fact label={t("ui.durableWorkflow.definition")} value={`${definition.id} · ${definition.file}`} />
              <Fact label={t("ui.durableWorkflow.definitionSource")} value={t(sourceKeys[definition.source])} />
              <Fact label={t("ui.durableWorkflow.version")} value={definition.version} />
              <Fact label={t("ui.durableWorkflow.digest")} value={definition.digest} />
            </dl>
          ) : null}
          {validated ? <p className="ps-note" role="status">{t("ui.durableWorkflow.validated")}</p> : null}
          {startable && canStart && bridge.startDurableWorkflow ? (
            <form className="ps-section" data-execution-contract-start onSubmit={(event) => { event.preventDefault(); void start(); }}>
              <label className="ps-heading" htmlFor={requirementLabelId}>{t("ui.durableWorkflow.originalRequest")}</label>
              <Textarea id={requirementLabelId} rows={4} maxLength={12_000} value={requirement} disabled={busy}
                onChange={(event) => { setRequirement(event.target.value); setStartUnknown(false); setError(undefined); }} />
              {startUnknown ? <p className="ps-error" role="status">{t("ui.durableWorkflow.startUnknown")}</p> : null}
              <Button type="submit" size="sm" className="self-start" disabled={busy || !requirement.trim()}>
                {t(startUnknown ? "ui.durableWorkflow.retryStart" : "ui.durableWorkflow.start")}
              </Button>
            </form>
          ) : null}
          <div className="ps-tools">
            <Button type="button" variant="outline" size="sm" disabled={!selected || busy} onClick={() => void validate()}>
              {t("ui.durableWorkflow.validate")}
            </Button>
            {selected?.source === "preset" && !selected.error ? (
              <Button type="button" variant="outline" size="sm" disabled={busy}
                onClick={() => void installDefinition(() => bridge.copyDurableWorkflowPreset({ projectRoot, definitionId: selected.id }))}>
                {t("ui.durableWorkflow.copyPreset")}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      <Button type="button" variant="outline" size="sm" className="self-start"
        disabled={busy || (!definitions && !listError)}
        onClick={() => void installDefinition(() => bridge.importDurableWorkflow({ projectRoot }))}>
        {t("ui.durableWorkflow.importDefinition")}
      </Button>
    </section>
  );
}

export function DurableWorkflowPanel({ projectRoot }: { projectRoot: string }) {
  const t = useT();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const instanceLabelId = useId();
  const bridge = getDurableWorkflowBridge();
  const [expanded, setExpanded] = useState(false);
  const [showDefinitions, setShowDefinitions] = useState(false);
  const [view, setView] = useState<DesktopDurableView>();
  const [projectionError, setProjectionError] = useState<true | DurableProblem>();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [query, setQuery] = useState({ instanceId: "" });
  const [instanceInput, setInstanceInput] = useState("");
  const { instanceId } = query;

  useEffect(() => {
    if (!bridge || !expanded || !drawerOpen) return;
    let timer: number | undefined;
    let current = true;
    const refresh = async () => {
      try {
        const result = await bridge.getDurableWorkflowProjection({ projectRoot, instanceId: query.instanceId || undefined });
        if (!current) return;
        if (result.ok) {
          setView(result.value);
          setProjectionError(undefined);
        } else {
          setProjectionError(result);
        }
      } catch {
        if (current) setProjectionError(true);
      } finally {
        if (current) timer = window.setTimeout(() => void refresh(), 2_000);
      }
    };
    void refresh();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [bridge, expanded, drawerOpen, projectRoot, query, refreshVersion]);

  if (!bridge) return null;

  const changeInstance = (id: string) => {
    if (id !== instanceId) setView(undefined);
    setProjectionError(undefined);
    setQuery({ instanceId: id });
  };
  const control = view?.controlPlane;

  return (
    <details
      className="project-state"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      data-durable-workflow
    >
      <summary className="ps-title cursor-pointer">{t("ui.durableWorkflow.title")}</summary>
      {expanded ? (
        <>
          <div className="ps-tools">
            <p className="ps-readonly">{t("ui.durableWorkflow.readonly")}</p>
            <button type="button" className="ps-refresh" onClick={() => setRefreshVersion((value) => value + 1)}>
              <RefreshCw size={12} strokeWidth={1.5} aria-hidden="true" />
              {t("ui.projectState.refresh")}
            </button>
          </div>
          {drawerOpen ? (
            <WorkflowStartProposals bridge={bridge} projectRoot={projectRoot} refreshVersion={refreshVersion}
              onFindInstance={(id) => { setInstanceInput(id); changeInstance(id); }} />
          ) : null}
          {projectionError ? (
            <p className="ps-error break-all" role="status">
              {projectionError === true ? t("ui.durableWorkflow.statusError") : detail(projectionError)}
            </p>
          ) : null}
          {control ? (
            <dl className="ps-list">
              <Fact label={t("ui.durableWorkflow.control")} value={t(controlKeys[control.state])} />
            </dl>
          ) : null}
          {control?.code || control?.message ? (
            <p className="ps-error break-all" role="status">{detail(control)}</p>
          ) : null}
          {view?.instance ? (
            <InstanceStatus instance={view.instance} projectRoot={projectRoot} bridge={bridge}
              drawerOpen={drawerOpen} projectionCurrent={!projectionError}
              onRefresh={() => setRefreshVersion((value) => value + 1)} />
          ) : null}
          {view && !view.instance ? (
            <p className="ps-note" role="status">{t(instanceId ? "ui.durableWorkflow.notFound" : "ui.durableWorkflow.empty")}</p>
          ) : null}
          {!view && !projectionError ? <p className="ps-note" role="status">{t("ui.durableWorkflow.loading")}</p> : null}

          <form
            className="ps-section"
            aria-label={t("ui.durableWorkflow.find")}
            onSubmit={(event) => { event.preventDefault(); changeInstance(instanceInput.trim()); }}
          >
            <label className="ps-heading" htmlFor={instanceLabelId}>{t("ui.durableWorkflow.instance")}</label>
            <input
              id={instanceLabelId}
              className="role-log-select px-2"
              maxLength={160}
              value={instanceInput}
              onChange={(event) => setInstanceInput(event.target.value)}
            />
            <div className="ps-tools">
              <Button type="submit" variant="outline" size="sm" disabled={!instanceInput.trim()}>
                {t("ui.durableWorkflow.find")}
              </Button>
              {instanceId ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => { setInstanceInput(""); changeInstance(""); }}>
                  {t("ui.durableWorkflow.latest")}
                </Button>
              ) : null}
            </div>
          </form>

          <details className="ps-details" data-workflow-definitions onToggle={(event) => setShowDefinitions(event.currentTarget.open)}>
            <summary>{t("ui.durableWorkflow.definitions")}</summary>
            {showDefinitions && drawerOpen ? (
              <WorkflowDefinitions bridge={bridge} projectRoot={projectRoot} refreshVersion={refreshVersion}
                canStart={Boolean(view && !projectionError && !instanceId && view.instance?.status !== "waiting")}
                onStarted={(started) => {
                  const id = started.instance?.instanceId;
                  if (!id) return;
                  setInstanceInput(id);
                  changeInstance(id);
                  setView(started);
                }} />
            ) : null}
          </details>
        </>
      ) : null}
    </details>
  );
}
