/**
 * 客户决定/审批模态对话框（E 批，2026-10-28）。
 *
 * 全部 operator 裁决（decision/proposal/appointment/acceptance/intent-confirm/appointment-write
 * 与普通确认）在应用窗口内以独立模态呈现：一次一卡、聊天流不出现可作答卡。
 * - 「稍后处理」/ Esc / 关闭 = 移入待办，不代答、不默认；
 * - 默认焦点不在确认；破坏性/审批卡二次确认；判断代批成功的卡不会到达这里（主进程已结算）；
 * - 内容未就绪不可提交；来源/标题/预览/选项/推荐/风险与「还有 N 张」可见。
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useChatStore } from "@/chat/chat-store";
import { isWorkflowStartCard } from "@/chat/decision-card";
import {
  blockedScopeReplyPayload,
  confirmDecisionPayload,
  decisionRequestOf,
  decisionView,
  documentRevisionCorrectionPayload,
  pendingMoreCount,
  proposalDecisionPayload,
  rejectDecisionPayload,
  sameDisplayText,
  updateProposalAnswer,
  type DecisionOptionView,
  type ProposalQuestionView,
} from "@/chat/decision-dialog";
import { renderMarkdown } from "@/chat/markdown";
import { operatorFinalNote } from "@/chat/operator-view";
import { findRole, roleDisplayName } from "@/chat/role-view";
import { useConfirmStore } from "@/stores/confirm-store";
import { useDecisionCenterStore } from "@/stores/decision-center-store";
import { translate, useLocaleState, useT } from "@/i18n";
import type { OperatorDecisionPayload } from "@/lib/platform";
import "@/shell/workbench-panels.css";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function markdownHtml(text: string): { __html: string } {
  return { __html: renderMarkdown(text) };
}

function optionLabel(option: DecisionOptionView): string {
  return `${option.label}${option.recommended ? " ★" : ""}`;
}

const REPLY_COPY = {
  "zh-CN": { label: "直接回复", submit: "提交回复", clear: "清除选择", invalid: "请输入 1–4000 字的回复。可换行，请移除无效控制字符。" },
  "en-US": { label: "Reply directly", submit: "Submit reply", clear: "Clear selection", invalid: "Enter a reply of 1–4000 characters. Line breaks are allowed. Remove any unsupported control characters." },
};

const CORRECTION_COPY = {
  "zh-CN": { label: "纠正要求", invalid: "请填写条目序号、AC-数字编号、完整纠正条款（最多 256 字）和退回原因（最多 1024 字）。" },
  "en-US": { label: "Correction", invalid: "Enter the row number, AC-number ID, complete correction clause (up to 256 characters) and return reason (up to 1024 characters)." },
};

const CONTRACT_REPLY_COPY = {
  "zh-CN": { label: "修改意见（可选）", submit: "附意见退回", invalid: REPLY_COPY["zh-CN"].invalid, clear: REPLY_COPY["zh-CN"].clear },
  "en-US": { label: "Revision feedback (optional)", submit: "Return with feedback", invalid: REPLY_COPY["en-US"].invalid, clear: REPLY_COPY["en-US"].clear },
};

function ChoiceOption({ option, name, checked, onChange, multiple = false, required = false, disabled = false }: {
  option: DecisionOptionView;
  name: string;
  checked: boolean;
  onChange: () => void;
  multiple?: boolean;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className={"dd-option" + (checked ? " is-checked" : "")}>
      <input type={multiple ? "checkbox" : "radio"} name={name} value={option.id}
        checked={checked} required={required} disabled={disabled} onChange={onChange} />
      <span className="dd-option-label">{optionLabel(option)}</span>
      {option.description ? <span className="dd-option-desc">{option.description}</span> : null}
    </label>
  );
}

export function DecisionDialog() {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const pending = useChatStore((s) => s.pendingOperator);
  const queued = useChatStore((s) => s.queuedOperator);
  const roles = useChatStore((s) => s.roles);
  const activeId = useDecisionCenterStore((s) => s.activeId);
  const defer = useDecisionCenterStore((s) => s.defer);
  const resolve = useDecisionCenterStore((s) => s.resolve);
  const shellBlocking = useConfirmStore((s) => Boolean(s.shellConfirm || s.recoveryConfirm));
  const [selected, setSelected] = useState<string[]>([]);
  const [replyDraft, setReplyDraft] = useState<{ id: string; text: string } | null>(null);
  const [proposalAnswers, setProposalAnswers] = useState<{ id: string; answerIds: string[] } | null>(null);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sendLock = useRef(false);
  const laterRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  const payload = activeId ? pending[activeId] : undefined;
  const view = payload ? decisionView(payload, locale) : null;
  const workflowStart = isWorkflowStartCard(decisionRequestOf(payload));
  const invalidContract = view?.cardKind === "execution-contract" && !view.executionContract;
  const role = view ? findRole(roles, view.sourceRoleId) : null;
  const roleName = role ? roleDisplayName(role, locale) : view?.sourceRoleId || t("ui.role.noneSelected");
  const more = activeId ? pendingMoreCount(pending, activeId) + Object.keys(queued).length : 0;

  useEffect(() => {
    setReplyDraft(null);
    setProposalAnswers(null);
    if (!activeId) {
      setSelected([]);
      setAcknowledged([]);
      setArmed(false);
      setBusy(false);
      sendLock.current = false;
      setError("");
      const previous = restoreRef.current;
      restoreRef.current = null;
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      restoreRef.current = document.activeElement;
    }
    const recommended = workflowStart || view?.freeReply || view?.proposalQuestions !== undefined
      ? []
      : view?.options.filter((option) => option.recommended).map((option) => option.id) ?? [];
    setSelected(recommended);
    // 客户主权（C1/F1）：勾选项一律不预选、不默认全选；换卡即清空。
    setAcknowledged([]);
    setArmed(false);
    setBusy(false);
    sendLock.current = false;
    setError("");
    requestAnimationFrame(() => laterRef.current?.focus({ preventScroll: true }));
  }, [activeId]);

  useEffect(() => {
    if (!activeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        defer(activeId);
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeId, defer]);

  if (shellBlocking || !activeId || !view || !payload) return null;

  const proposal = view.proposalQuestions;
  const freeReply = view.freeReply && proposal === undefined;
  const correctionReply = freeReply ? view.correctionReply : undefined;
  const replyCopy = view.executionContract ? CONTRACT_REPLY_COPY[locale] : REPLY_COPY[locale];
  const correctionCopy = CORRECTION_COPY[locale];
  const replyText = replyDraft?.id === activeId ? replyDraft.text : "";
  const replyDecision = freeReply ? (correctionReply ? documentRevisionCorrectionPayload : blockedScopeReplyPayload)(replyText, selected) : null;
  const replyInvalid = replyText !== "" && replyDecision === null;
  const replyDescription = [correctionReply?.description && "dd-reply-format", replyInvalid && "dd-reply-error"].filter(Boolean).join(" ");
  const proposalSelected = proposalAnswers?.id === activeId ? proposalAnswers.answerIds : [];
  const proposalApproval = proposal ? proposalDecisionPayload(proposal, "accept", proposalSelected) : null;
  const selectProposalAnswer = (question: ProposalQuestionView, answer: string | null) => {
    setProposalAnswers((current) => ({
      id: activeId,
      answerIds: updateProposalAnswer(question, current?.id === activeId ? current.answerIds : [], answer),
    }));
    setError("");
  };
  const acceptanceReport = view.acceptanceReport;
  const previewDuplicate =
    view.acceptance &&
    acceptanceReport !== null &&
    sameDisplayText(view.preview, acceptanceReport.text);
  const showPreview = view.preview !== "" && !previewDuplicate;
  const acceptanceFlags = acceptanceReport
    ? [
        acceptanceReport.truncated ? t("ui.decisionDialog.acceptanceReportTruncated") : "",
        acceptanceReport.redacted ? t("shared.common.redacted") : "",
      ]
        .filter(Boolean)
        .join(locale === "zh-CN" ? "；" : "; ")
    : "";

  const toggle = (id: string) => {
    if (view.multiple) {
      setSelected((current) =>
        current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
      );
    } else {
      setSelected([id]);
    }
    setError("");
  };

  const requiredAcknowledgments =
    view.acknowledgments.filter((item) => item.required).map((item) => item.id) ?? [];
  const acknowledgmentsSatisfied = requiredAcknowledgments.every((id) =>
    acknowledged.includes(id),
  );
  const canSubmit =
    (proposal !== undefined ? proposalApproval !== null : view.kind === "confirm"
      ? view.answerable
      : view.answerable && selected.length > 0 && (view.multiple || selected.length === 1)) &&
    acknowledgmentsSatisfied && (!freeReply || replyText === "");
  const canSubmitReply = replyDecision !== null && acknowledgmentsSatisfied;

  const send = async (decision: OperatorDecisionPayload, options?: { allowCancel?: boolean }) => {
    // 取消/拒绝不要求选项完整性；只有正向提交受 canSubmit 约束。
    const allowed = decision.kind === "reply" ? canSubmitReply : canSubmit || options?.allowCancel === true;
    if (sendLock.current || busy || !allowed) return;
    sendLock.current = true;
    setBusy(true);
    setError("");
    const project = useChatStore.getState().projectRoot;
    await useChatStore.getState().respondOperator(activeId, decision);
    const current = useChatStore.getState();
    if ((workflowStart || view.executionContract) && current.projectRoot !== project) return;
    const remaining = current.pendingOperator[activeId];
    setBusy(false);
    if (remaining) {
      sendLock.current = false;
      setError(translate(locale, "ui.operator.retryFailed", { detail: translate(locale, "ui.chatStore.operatorChannelNotAccepted") }));
      setArmed(false);
      return;
    }
    resolve(activeId, operatorFinalNote(decision, locale), locale);
  };

  const confirm = () => {
    if (view.destructive && !armed) {
      setArmed(true);
      return;
    }
    // D4（2026-11-05）：confirm 卡声明 required acknowledgments 时，正向确认携带
    // `acknowledged`（恰为 required ids）；未勾选齐全 ⇒ null（按钮已禁用，这里防御性早退）。
    const decision = confirmDecisionPayload(view.acknowledgments, acknowledged);
    if (decision === null) return;
    void send(decision);
  };

  const rejectWorkflowStart = workflowStart
    ? view.options.find((option) => option.id === "reject-workflow-start")
    : undefined;

  const reject = () => {
    if (view.kind === "choice") {
      // Application workflow cards and version changes have explicit negative decisions.
      const request = decisionRequestOf(payload);
      const rejectOption = rejectWorkflowStart ?? (request.application === true && request.cardKind === "merge-main"
        ? view.options.find((option) => option.id === "reject-merge-main")
        : view.options.find((option) => option.id === "reject-version-change"));
      if (rejectOption !== undefined) {
        void send({ kind: "choice", selected: [rejectOption.id] }, { allowCancel: true });
        return;
      }
      void send({ kind: "choice", cancelled: true }, { allowCancel: true });
    } else {
      // 拒绝不带 acknowledged（D3：confirmed:false 不要求/不校验 ack）。
      void send(rejectDecisionPayload(), { allowCancel: true });
    }
  };

  const submitChoice = () => {
    if (!canSubmit) return;
    // C1/F1：回传**已勾选的必选项 id**（`required` 恰覆盖；可选勾选项不混入，D1 按 required 结算）。
    void send({
      kind: "choice",
      selected: proposalApproval?.selected ?? selected,
      ...(requiredAcknowledgments.length > 0 ? { acknowledged: requiredAcknowledgments } : {}),
    });
  };

  const submitProposalDisposition = (action: "revise" | "reject") => {
    if (!proposal) return;
    const decision = proposalDecisionPayload(proposal, action);
    if (decision) void send(decision, { allowCancel: true });
  };

  const dialog = (
    <div className="decision-dialog-overlay" data-decision-overlay="true">
      <div
        id="decision-dialog"
        ref={dialogRef}
        className={
          "decision-dialog workbench-decision" +
          (view.acceptance ? " is-acceptance" : "") +
          (view.highRisk ? " is-high-risk" : "") +
          (view.destructive ? " is-destructive" : "")
        }
        role="dialog"
        aria-modal="true"
        aria-labelledby="dd-title"
        aria-describedby={workflowStart ? "dd-source" : "dd-source dd-risk"}
        data-request-id={view.id}
        data-priority={view.priority}
      >
        <div className="dd-head">
          <div className="dd-heading">
            <ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" />
            <span id="dd-title" className="dd-title">
              {view.title}
            </span>
            {view.cardKind ? (
              <Badge
                variant="outline"
                className={"dd-kind" + (view.acceptance ? " is-acceptance" : "")}
              >
                {workflowStart ? t("ui.durableWorkflow.activationCard")
                  : view.acceptance ? t("ui.decisionDialog.acceptanceKind") : view.cardKind}
              </Badge>
            ) : null}
            {view.destructive ? (
              <Badge variant="outline" className="dd-risk-badge">
                {t("ui.decisionDialog.destructive")}
              </Badge>
            ) : null}
          </div>
          <button
            type="button"
            className="dd-close"
            aria-label={t("ui.decisionDialog.closeLater")}
            title={t("ui.decisionDialog.closeLater")}
            onClick={() => defer(activeId)}
          >
            <X size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <p id="dd-source" className="dd-source">
          {t("ui.decisionDialog.sourceRole", { role: roleName })}
        </p>
        {!workflowStart ? <p id="dd-risk" className={"dd-risk" + (view.highRisk ? " is-high" : "")}>
          {view.highRisk ? (
            <>
              <AlertTriangle size={12} strokeWidth={1.75} aria-hidden="true" />{" "}
              {t("ui.decisionDialog.highRisk")}
            </>
          ) : (
            t("ui.decisionDialog.highRisk")
          )}
        </p> : null}
        {view.judgeNotice ? <p className="dd-judge">{view.judgeNotice}</p> : null}

        {showPreview ? (
          view.acceptance ? (
            <div className="dd-acceptance-preview">
              <div className="excerpt-label">{t("ui.decisionDialog.acceptancePreviewLabel")}</div>
              <pre className="dd-preview">{view.preview}</pre>
            </div>
          ) : (
            <pre className="dd-preview">{view.preview}</pre>
          )
        ) : null}
        {view.acceptance ? (
          <section
            className="dd-acceptance-report"
            aria-label={t("ui.decisionDialog.acceptanceReportTitle")}
          >
            <h3 className="dd-acceptance-title">{t("ui.decisionDialog.acceptanceReportTitle")}</h3>
            {acceptanceReport && acceptanceReport.path !== "" ? (
              <p className="dd-report-path">
                {t("ui.decisionDialog.reportPath", { path: acceptanceReport.path })}
              </p>
            ) : null}
            {acceptanceReport ? (
              <>
                <div
                  className="dd-acceptance-body card-md"
                  dangerouslySetInnerHTML={markdownHtml(acceptanceReport.text)}
                />
                {acceptanceFlags ? <p className="projection-flags">{acceptanceFlags}</p> : null}
              </>
            ) : (
              <p className="dd-acceptance-missing">
                {view.preview
                  ? t("ui.decisionDialog.acceptanceReportFallback")
                  : t("ui.decisionDialog.acceptanceReportMissing")}
              </p>
            )}
          </section>
        ) : null}
        {view.detail ? <p className="dd-detail">{view.detail}</p> : null}
        {view.question ? <p className="dd-question">{view.question}</p> : null}

        {view.acknowledgments.length > 0 ? (
          <div className="dd-acks" role="group" aria-label={view.title}>
            {view.acknowledgments.map((item) => {
              const checked = acknowledged.includes(item.id);
              return (
                <label className={"dd-ack" + (checked ? " is-checked" : "")} key={item.id}>
                  <input
                    type="checkbox"
                    value={item.id}
                    checked={checked}
                    aria-required={item.required}
                    onChange={(event) => {
                      setAcknowledged((current) =>
                        event.target.checked
                          ? [...current.filter((id) => id !== item.id), item.id]
                          : current.filter((id) => id !== item.id),
                      );
                      setError("");
                    }}
                  />
                  <span className="dd-ack-label">{item.label}</span>
                </label>
              );
            })}
          </div>
        ) : null}

        {invalidContract || proposal === null ? (
          <p className="dd-empty" role="alert">{t("ui.decisionDialog.noOptions")}</p>
        ) : proposal ? (
          <div className="dd-options">
            {proposal.questions.map((question) => (
              <fieldset className="dd-options min-w-0 py-1" key={question.id}>
                <legend className="dd-option-label font-medium">
                  {t(question.required ? "ui.runtimeConfig.fieldRequired" : "ui.runtimeConfig.fieldOptional", { label: question.label })}
                </legend>
                {question.options.map((option) => (
                  <ChoiceOption key={option.id} option={option} name={`dd-proposal-${question.id}`}
                    checked={proposalSelected.includes(option.id)} required={question.required}
                    onChange={() => selectProposalAnswer(question, option.id)} />
                ))}
                {!question.required ? (
                  <Button type="button" variant="outline" size="xs" className="self-start"
                    disabled={!question.options.some(({ id }) => proposalSelected.includes(id))}
                    onClick={() => selectProposalAnswer(question, null)}>
                    {t("shared.common.none")}
                  </Button>
                ) : null}
              </fieldset>
            ))}
          </div>
        ) : view.kind === "choice" && (!freeReply || view.options.length > 0) ? (
          <div className="dd-options" role="group" aria-label={t("ui.decisionDialog.optionsAria")}>
            {view.options.length === 0 ? (
              <p className="dd-empty" role="alert">
                {t("ui.decisionDialog.noOptions")}
              </p>
            ) : (
              view.options.map((option) => (
                <ChoiceOption key={option.id} option={option} name={"dd-option-" + view.id}
                  checked={selected.includes(option.id)} multiple={view.multiple} disabled={freeReply && replyText !== ""}
                  onChange={() => toggle(option.id)} />
              ))
            )}
            {view.multiple && selected.length === 0 ? (
              <p className="dd-hint">{t("ui.decisionDialog.selectMany")}</p>
            ) : null}
            {!view.multiple && !freeReply && selected.length === 0 ? (
              <p className="dd-hint">{t("ui.decisionDialog.selectOne")}</p>
            ) : null}
            {freeReply && selected.length > 0 ? (
              <Button type="button" variant="outline" size="xs" className="self-start" disabled={busy}
                onClick={() => {
                  setSelected([]);
                  setError("");
                  requestAnimationFrame(() => replyInputRef.current?.focus());
                }}>
                {replyCopy.clear}
              </Button>
            ) : null}
          </div>
        ) : freeReply ? null : (
          <p className="dd-hint">{view.answerable ? "" : t("ui.decisionDialog.loading")}</p>
        )}

        {freeReply ? (
          <div className="dd-options">
            <label className="dd-option-label font-medium" htmlFor="dd-reply">{correctionReply ? correctionCopy.label : replyCopy.label}</label>
            {correctionReply?.description ? <p id="dd-reply-format" className="dd-hint">{correctionReply.description}</p> : null}
            <Textarea id="dd-reply" ref={replyInputRef} rows={4} value={replyText} disabled={busy || selected.length > 0}
              aria-invalid={replyInvalid}
              aria-describedby={replyDescription || undefined}
              onChange={(event) => {
                setReplyDraft({ id: activeId, text: event.target.value });
                setError("");
              }} />
            {replyInvalid ? (
              <p id="dd-reply-error" className="dd-error" role="alert">{correctionReply ? correctionCopy.invalid : replyCopy.invalid}</p>
            ) : null}
          </div>
        ) : null}

        {view.destructive && armed ? (
          <p className="dd-second-confirm" role="alert">
            {t("ui.decisionDialog.secondConfirmHint")}
          </p>
        ) : null}
        {error ? (
          <p className="dd-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="dd-actions">
          <button
            ref={laterRef}
            type="button"
            className="dd-later"
            onClick={() => defer(activeId)}
          >
            {t("ui.decisionDialog.later")}
          </button>
          {invalidContract || proposal === null ? null : proposal ? (
            <>
              <button type="button" value="revise" className="dd-reject" disabled={busy} onClick={() => submitProposalDisposition("revise")}>
                {proposal.actions.revise.label}
              </button>
              <button type="button" value="reject" className="dd-reject" disabled={busy} onClick={() => submitProposalDisposition("reject")}>
                {proposal.actions.reject.label}
              </button>
              <Button type="button" className="dd-submit" disabled={!canSubmit || busy} onClick={submitChoice}>
                {proposal.actions.accept.label}
              </Button>
            </>
          ) : freeReply ? (
            <>
              {correctionReply ? (
                <button type="button" className="dd-reject" disabled={busy || replyText !== ""} onClick={reject}>
                  {t("ui.decisionDialog.reject")}
                </button>
              ) : null}
              {view.options.length > 0 ? (
                <Button type="button" className="dd-submit" disabled={!canSubmit || busy} onClick={submitChoice}>
                  {t("ui.decisionDialog.submit")}
                </Button>
              ) : null}
              <Button type="button" className="dd-submit dd-reply-submit" disabled={!canSubmitReply || busy}
                onClick={() => { if (replyDecision) void send(replyDecision); }}>
                {correctionReply?.label ?? replyCopy.submit}
              </Button>
            </>
          ) : view.kind === "choice" ? (
            <>
              <button type="button" className="dd-reject" disabled={busy} onClick={reject}>
                {rejectWorkflowStart?.label ?? t("ui.decisionDialog.reject")}
              </button>
              <Button
                type="button"
                className="dd-submit"
                disabled={!canSubmit || busy}
                onClick={submitChoice}
              >
                {t("ui.decisionDialog.submit")}
              </Button>
            </>
          ) : (
            <>
              <button type="button" className="dd-reject" disabled={busy} onClick={reject}>
                {t("ui.decisionDialog.reject")}
              </button>
              <Button
                type="button"
                className="dd-confirm"
                disabled={!canSubmit || busy}
                onClick={confirm}
              >
                {armed ? t("ui.decisionDialog.secondConfirm") : t("ui.decisionDialog.confirm")}
              </Button>
            </>
          )}
        </div>
        {more > 0 ? (
          <p className="dd-more" role="status">
            {t("ui.decisionDialog.pendingMore", { count: more })}
          </p>
        ) : null}
      </div>
    </div>
  );

  return typeof document === "undefined" ? null : createPortal(dialog, document.body);
}

export type { DecisionOptionView };
