import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CircleCheck, RefreshCw } from "lucide-react";
import { approvalLabels, jobLabels, latestDecisionSource } from "@/chat/direct-delivery-labels";
import { DelegationNotice, ModelFailureNotice } from "@/chat/DelegationNotice";
import { PlanningContractDetails, ReviewPlan, ReviewProgress } from "@/chat/PlanningDeliveryReply";
import { mcpWorkbenchScope, useChatStore } from "@/chat/chat-store";
import { useT } from "@/i18n";
import {
  getDesktopBridge,
  type DirectDeliveryApproval,
  type DirectDeliveryResult,
  type DirectDeliveryView,
} from "@/lib/platform";

function ApprovalCard({ approval, modelFailure, enabled, submit }: {
  approval: DirectDeliveryApproval;
  modelFailure?: DirectDeliveryView["modelFailure"];
  enabled: boolean;
  submit: (option: string, detail: string) => void;
}) {
  const t = useT();
  const [choice, setChoice] = useState("");
  const [detail, setDetail] = useState("");
  const reply = approval.options.find((option) => option.id === "reply");
  const selected = approval.options.find((option) => option.id === choice) ?? (detail.trim() ? reply : undefined);

  const decide = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (enabled && selected && (!selected.requiresDetail || detail.trim())) submit(selected.id, detail.trim());
  };

  return (
    <form className="task-card direct-delivery-approval" onSubmit={decide}>
      <h4 className="direct-delivery-heading">{t(approvalLabels[approval.kind])}</h4>
      {approval.delegation ? <DelegationNotice approval={approval} modelFailure={modelFailure} disabled={!enabled}
        onRetry={() => submit("retry-delegation", "")} /> : null}
      <p className="direct-delivery-body">{approval.summary}</p>
      {approval.details ? <pre className="direct-delivery-body direct-delivery-preview">{approval.details}</pre> : null}
      <fieldset className="direct-delivery-options" disabled={!enabled} aria-label={t(approvalLabels[approval.kind])}>
        {approval.options.map((option) => (
          <label className={"direct-delivery-option" + (option.id === choice ? " is-selected" : "")} key={option.id}>
            <input type="radio" name={`delivery-${approval.id}`} value={option.id}
              checked={option.id === choice} onChange={() => setChoice(option.id)} />
            {option.label}
          </label>
        ))}
        <label className="direct-delivery-detail">
          {reply && !choice ? reply.label : t("ui.directDelivery.detail")}
          <textarea rows={2} value={detail} required={selected?.requiresDetail === true}
            onChange={(event) => setDetail(event.target.value)} />
        </label>
        <div className="task-actions">
          <button type="submit" disabled={!selected || (selected.requiresDetail === true && !detail.trim())}>
            {t("ui.directDelivery.confirm")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function DirectDeliveryPanel({ projectRoot }: { projectRoot: string }) {
  const t = useT();
  const bridge = getDesktopBridge();
  const viewRevision = useChatStore((state) => state.projectViewRevision);
  const initialDelivery = useChatStore.getState().mcpWorkbench?.snapshot;
  // A workspace snapshot may still hold an approval that has already been answered.
  const [delivery, setDelivery] = useState<DirectDeliveryView | null | undefined>(() => initialDelivery?.projectRoot === projectRoot && !initialDelivery.delivery?.approval
    ? initialDelivery.delivery : undefined);
  const [readError, setReadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef({ version: 0, reading: false, writing: false });

  const refresh = useCallback(async () => {
    const operation = active.current;
    if (!bridge?.directDeliveryRead || operation.reading || operation.writing
      || useChatStore.getState().projectViewRevision !== viewRevision) return;
    operation.reading = true;
    const version = ++operation.version;
    try {
      const result = await bridge.directDeliveryRead({ projectRoot, ...mcpWorkbenchScope(projectRoot) });
      if (version !== operation.version || useChatStore.getState().projectViewRevision !== viewRevision) return;
      if (result.ok) {
        setDelivery(result.value);
        setReadError("");
      } else setReadError(result.message);
    } catch (error) {
      if (version === operation.version) setReadError(String(error));
    } finally {
      operation.reading = false;
    }
  }, [bridge, projectRoot, viewRevision]);

  useEffect(() => {
    if (!bridge?.directDeliveryRead) return;
    const operation = active.current;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => {
      window.clearInterval(timer);
      operation.version++;
    };
  }, [bridge, refresh]);

  const act = async (run: () => Promise<DirectDeliveryResult>) => {
    const operation = active.current;
    if (operation.writing || useChatStore.getState().projectViewRevision !== viewRevision) return;
    operation.writing = true;
    const version = ++operation.version;
    setBusy(true);
    setActionError("");
    try {
      const result = await run();
      if (version !== operation.version || useChatStore.getState().projectViewRevision !== viewRevision) return;
      if (result.ok) {
        setDelivery(result.value);
        setReadError("");
      } else setActionError(result.message);
    } catch (error) {
      if (version === operation.version) setActionError(String(error));
    } finally {
      operation.writing = false;
      if (version === operation.version) {
        setBusy(false);
        void refresh();
      }
    }
  };

  const approval = delivery?.approval;
  const decisionSource = delivery && latestDecisionSource(delivery, t);
  const decide = (option: string, detail: string) => {
    if (!delivery || !approval || !bridge?.directDeliveryDecide) return;
    const decideDelivery = bridge.directDeliveryDecide;
    void act(() => decideDelivery({ projectRoot, ...mcpWorkbenchScope(projectRoot), deliveryId: delivery.id, approvalId: approval.id,
      option, ...(detail ? { detail } : {}) }));
  };
  const retry = (jobId: string) => {
    const retryDelivery = bridge?.directDeliveryRetry;
    if (retryDelivery) void act(() => retryDelivery({ projectRoot, ...mcpWorkbenchScope(projectRoot), jobId }));
  };
  const roleLabel = (role: string) => {
    if (role === "规划") return t("ui.directDelivery.planning");
    if (role === "执行") return t("ui.directDelivery.execution");
    if (role === "验收") return t("ui.directDelivery.acceptance");
    return role;
  };

  // After a revision the conversation keeps the original contract in its original turn.
  const revisedContract = delivery?.chatInitialPlanning !== undefined && delivery.planning?.status === "complete"
    && approval?.kind !== "change" ? delivery.planning.contract : undefined;

  return (
    <section className="direct-delivery" aria-label={t("ui.directDelivery.title")}>
      <div className="tc-tools">
        <h3 className="tc-title direct-delivery-heading">{t("ui.directDelivery.title")}</h3>
        {bridge?.directDeliveryRead ? (
          <button type="button" className="tc-refresh" onClick={() => void refresh()} disabled={busy}>
            <RefreshCw size={12} strokeWidth={1.5} aria-hidden="true" />
            {t("ui.taskCenter.refresh")}
          </button>
        ) : null}
      </div>
      {!bridge?.directDeliveryRead ? <p className="tc-empty">{t("ui.directDelivery.unavailable")}</p> : null}
      {readError ? <p className="tc-error" role="alert">{readError}</p> : null}
      {actionError ? <p className="tc-error" role="alert">{actionError}</p> : null}
      {delivery === null ? <p className="tc-empty">{t("ui.directDelivery.empty")}</p> : null}
      {delivery ? (
        <>
          <details className="task-card direct-delivery-disclosure">
            <summary>{t("ui.directDelivery.requirement")}</summary>
            <p className="direct-delivery-body">{delivery.requirement}</p>
          </details>
          {delivery.review ? <ReviewProgress delivery={delivery} /> : null}
          {approval?.kind === "change" ? <ReviewPlan mode={delivery.change?.reviewMode} risk={delivery.change?.reviewRisk} proposed /> : null}
          {delivery.flowVersion === "two-roles" && delivery.planning?.contract ? (
            <PlanningContractDetails key={delivery.planning.contract.digest} contract={delivery.planning.contract} />
          ) : revisedContract?.reviewTeams?.length ? (
            <PlanningContractDetails key={revisedContract.digest} contract={revisedContract} />
          ) : null}
          {delivery.summary && !delivery.receipt ? <p className="direct-delivery-body" role="status">{delivery.summary}</p> : null}
          {delivery.change?.publicationHeld ? <p className="direct-delivery-body" data-publication-held>
            {t("ui.directDelivery.change.publicationHeld")}
          </p> : null}
          {delivery.modelFailure ? <ModelFailureNotice delivery={delivery} /> : null}
          {approval ? <ApprovalCard key={approval.id} approval={approval} modelFailure={delivery.modelFailure}
            enabled={!!bridge?.directDeliveryDecide && !busy && !readError} submit={decide} /> : null}
          {delivery.receipt ? (
            <section className="task-card direct-delivery-receipt" aria-label={t("ui.directDelivery.receipt")}>
              <h4 className="direct-delivery-heading"><CircleCheck size={16} strokeWidth={1.7} aria-hidden="true" />{t("ui.directDelivery.receipt")}</h4>
              <p className="direct-delivery-body" role="status">{delivery.receipt.summary}</p>
              <p className="direct-delivery-candidate-label">{t("ui.directDelivery.candidateDigest")}</p>
              <code className="direct-delivery-body direct-delivery-digest">{delivery.receipt.digest}</code>
              {delivery.receipt.files?.length ? (
                <details className="direct-delivery-disclosure">
                  <summary>{t("ui.directDelivery.filesWritten")}</summary>
                  <ul>{delivery.receipt.files.map((file) => <li key={file}><code>{file}</code></li>)}</ul>
                </details>
              ) : null}
            </section>
          ) : null}
          {decisionSource ? (
            <section className="task-card" aria-label={t("ui.directDelivery.latestDecision")}>
              <div className="task-head">
                <h4 className="direct-delivery-heading">{t("ui.directDelivery.latestDecision")}</h4>
                <span className="task-target">{decisionSource}</span>
              </div>
              {delivery.lastDecision ? <p className="task-text">{delivery.lastDecision.label}</p> : null}
              {delivery.lastDecision?.detail ? <p className="direct-delivery-body">{delivery.lastDecision.detail}</p> : null}
            </section>
          ) : null}
          <ul className="task-list">
            {delivery.jobs.map((job) => (
              <li className={`task-card is-${job.status}`} key={job.id} data-delivery-job={job.id}>
                <div className="task-head">
                  <span className="task-status">{t(jobLabels[job.status])}</span>
                  <span className="task-target">{roleLabel(job.role)}</span>
                </div>
                <p className="task-text">{job.title}</p>
                {job.detail ? <p className="direct-delivery-body">{job.detail}</p> : null}
                {!approval && job.status === "attention" && job.retryable && bridge?.directDeliveryRetry ? (
                  <div className="task-actions">
                    <button type="button" disabled={busy} onClick={() => retry(job.id)}>{t("ui.directDelivery.retry")}</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
