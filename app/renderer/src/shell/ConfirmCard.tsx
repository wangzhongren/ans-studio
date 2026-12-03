/**
 * 确认卡族（Phase 3B）：shell 命令确认 / su 命令审批 / 恢复确认 / 判拒升级卡。
 *
 * fail-closed 纪律（沿旧渲染器与 UIUX 规范 §10.8）：
 * - 命令/证据逐字 `<pre>`（无 HTML 注入口）；默认焦点在「拒绝 / 取消」；
 * - Esc / 关闭（×）/「拒绝 / 取消」= 不放行 / 不执行；仅显式「放行执行 / 执行」才回 allow:true；
 * - 等待不设限、零忙碌动效；本轮 settled 或失效回执后收起旧卡，不保留全禁用「已失效」卡；
 * - 恢复卡失效/通道异常原地定格（动作禁用、如实提示），绝不呈现为已执行。
 *
 * 2026-10-31（判拒升级方案 v1.3 §4.6/§7.1/§7.2）：同一 `shell:confirm-request` 通道新增
 * **升级卡**（`kind:"escalation"`）——命令原文、argv、cwd、judge 判拒说明、角色必要性
 * （不可信文本，独立区块 + 固定标注）与三选一动作（允许一次 / 本会话允许该精确命令 / 拒绝）。
 * 单槽呈现：升级卡排他；审批卡由主进程等待（渲染侧按 kind 路由，互不覆盖）。页脚
 * 「暂停本次运行自动审批」只触发 shell-only 暂停，**不是第四决定项**。
 *
 * 元素常驻 DOM（`hidden` 切换）以保持 `#shell-confirm/#shell-escalation/#recovery-confirm/#rc-details` 契约。
 */

import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { ChevronRight, ShieldAlert, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useChatStore } from "@/chat/chat-store";
import { getDesktopBridge } from "@/lib/platform";
import {
  judgePauseState,
  recoveryActionView,
  recoveryTimeText,
  shellConfirmEntryLabel,
  shellConfirmKind,
  shellConfirmTitle,
  shellEscalationView,
  suApprovalTierLabel,
} from "@/chat/judge";
import { requestJudgePause, useJudgePauseSnapshot } from "@/chat/judge-row-view";
import { governanceView } from "@/chat/role-view";
import type { ConfirmCardRecord } from "@/chat/confirm-logic";
import { useConfirmStore } from "@/stores/confirm-store";
import {
  cardDirectiveTarget,
  cardEntryFor,
  DIRECTIVE_APPROVAL_MARKER,
  DIRECTIVE_DECISION_MARKER,
  isDirectiveOverlayOpen,
  useDirectiveStore,
} from "@/stores/directive-store";
import { useUiStore } from "@/stores/ui-store";
import { translate, useLocaleState, useT } from "@/i18n";
import type { Locale } from "@/i18n";

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

function recoveryRoleName(roleId: string, locale: Locale): string {
  if (!roleId) return translate(locale, "ui.confirm.unknownRole");
  const role = useChatStore
    .getState()
    .roles.find((candidate) => candidate.roleId === roleId);
  if (!role) return roleId;
  const gov = governanceView(role.governanceFunction, locale);
  return gov ? gov.name : role.roleId;
}

function useCardFocus(
  card: ConfirmCardRecord | null,
  denyRef: RefObject<HTMLButtonElement | null>,
  lastId: MutableRefObject<string>,
  restoreRef: MutableRefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (card && card.id !== lastId.current) {
      if (!lastId.current && document.activeElement instanceof HTMLElement) {
        restoreRef.current = document.activeElement;
      }
      lastId.current = card.id;
      denyRef.current?.focus();
    }
    if (!card) {
      lastId.current = "";
      const previous = restoreRef.current;
      restoreRef.current = null;
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    }
  }, [card, denyRef, lastId, restoreRef]);
}

/**
 * AC-22（W-1=A）：三张 shell 卡页脚的折叠指令入口。
 *
 * - target 只取卡载荷 `{projectRoot,roleId,runtime}`；缺失/非法/跨项目/跨引擎 ⇒ 严格 fail-closed
 *   （入口禁用或提交拒绝；不调用 sendSession、不画气泡、不落账、不回退当前选择）；
 * - 输入只接受 A1 共享解析器命中的 `@审批`/`@决策`；未命中/能力位 false ⇒ 行内错误、不发送；
 * - 提交走与 Composer 相同的 `bridge.sendSession`，不回传 shell/recovery 应答；
 * - Esc 只折叠输入区（由 ConfirmCard 的 document 陷阱协调），展开时 `overlayOpen` 让位给指令弹层。
 */
function CardDirectiveEntry({
  prefix,
  card,
  payload,
}: {
  prefix: string;
  card: ConfirmCardRecord;
  payload: Record<string, unknown>;
}) {
  const t = useT();
  const entry = useDirectiveStore((state) => cardEntryFor(state.cardEntries, card.id));
  const directivesEnabled = useDirectiveStore((state) => state.directivesEnabled);
  const capabilityAvailable = useDirectiveStore((state) => state.capabilityAvailable);
  const projectRoot = useChatStore((state) => state.projectRoot);
  const runtime = useUiStore((state) => state.runtime);
  const setExpanded = useDirectiveStore((state) => state.setCardEntryExpanded);
  const setText = useDirectiveStore((state) => state.setCardEntryText);
  const collapse = useDirectiveStore((state) => state.collapseCardEntry);
  const openPanel = useDirectiveStore((state) => state.openPanel);
  const submitFromCardEntry = useDirectiveStore((state) => state.submitFromCardEntry);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const bridge = getDesktopBridge();
  const target = cardDirectiveTarget(payload, { projectRoot, runtime });
  const allowEntry = directivesEnabled && target.ok;
  const disabledReason = !capabilityAvailable
    ? t("ui.directive.error.capabilityUnavailable")
    : !target.ok
      ? t("ui.directive.cardEntry.error.invalidTarget")
      : "";
  const canSubmit =
    allowEntry &&
    entry.expanded &&
    !!bridge?.sendSession &&
    entry.text.trim() !== "" &&
    !entry.submitting;
  const statusText =
    entry.status.text ||
    (entry.status.key
      ? t(entry.status.key, {
          approvalMarker: DIRECTIVE_APPROVAL_MARKER,
          decisionMarker: DIRECTIVE_DECISION_MARKER,
        })
      : "");
  const shownStatus = statusText || (!allowEntry ? disabledReason : "");
  const markerParams = {
    approvalMarker: DIRECTIVE_APPROVAL_MARKER,
    decisionMarker: DIRECTIVE_DECISION_MARKER,
  };

  const submit = () => {
    if (!canSubmit) return;
    void submitFromCardEntry({
      cardId: card.id,
      rawText: entry.text,
      payload,
      view: { projectRoot, runtime },
      sendSession: bridge?.sendSession,
    });
  };

  return (
    <div className="sc-directive-entry-wrap">
      <button
        id={prefix + "-directive-entry"}
        type="button"
        className="sc-directive-entry"
        aria-expanded={entry.expanded}
        title={allowEntry ? t("ui.directive.cardEntry.entryLabel") : disabledReason}
        disabled={!allowEntry}
        onClick={() => {
          if (entry.expanded) {
            collapse(card.id);
            return;
          }
          setExpanded(card.id, true);
          requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
        }}
      >
        {entry.expanded
          ? t("ui.directive.cardEntry.collapse")
          : t("ui.directive.cardEntry.expand")}
      </button>
      {entry.expanded ? (
        <div className="sc-directive-entry-body">
          <textarea
            id={prefix + "-directive-input"}
            ref={inputRef}
            className="sc-directive-input"
            rows={2}
            value={entry.text}
            placeholder={t("ui.directive.cardEntry.inputPlaceholder", markerParams)}
            aria-label={t("ui.directive.cardEntry.inputPlaceholder", markerParams)}
            spellCheck={false}
            onChange={(event) => setText(card.id, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                collapse(card.id);
                return;
              }
              if (event.key !== "Enter" || event.shiftKey) return;
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              submit();
            }}
          />
          <div className="sc-directive-entry-actions">
            <button
              id={prefix + "-directive-submit"}
              type="button"
              className="sc-directive-action is-primary"
              disabled={!canSubmit}
              onClick={submit}
            >
              {t("ui.directive.cardEntry.submit")}
            </button>
            <button
              id={prefix + "-directive-panel-open"}
              type="button"
              className="sc-directive-action"
              disabled={!allowEntry}
              onClick={() => openPanel()}
            >
              {t("ui.directive.cardEntry.openPanel")}
            </button>
            <button
              id={prefix + "-directive-cancel"}
              type="button"
              className="sc-directive-action"
              onClick={() => collapse(card.id)}
            >
              {t("ui.directive.cardEntry.cancel")}
            </button>
          </div>
        </div>
      ) : null}
      {shownStatus ? (
        <p
          id={prefix + "-directive-status"}
          className="sc-directive-status"
          role="status"
          aria-live="polite"
        >
          {shownStatus}
        </p>
      ) : null}
    </div>
  );
}

function ShellConfirmCard({ card }: { card: ConfirmCardRecord | null }) {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const respond = useConfirmStore((s) => s.respondShell);
  const denyRef = useRef<HTMLButtonElement>(null);
  const lastId = useRef<string>("");
  const restoreRef = useRef<HTMLElement | null>(null);
  useCardFocus(card, denyRef, lastId, restoreRef);

  const payload = card ? asRecord(card.payload) : {};
  const suApproval = payload.policy === "su-approval";
  const roleId = asString(payload.roleId);
  const title = shellConfirmTitle(payload.policy, roleId, locale);
  // 入口标签（P1.3 §2.5.2 加法）：主进程给出 `entry` 时如实转写；缺省/run_shell ⇒「前台命令」。
  const entryLabel = shellConfirmEntryLabel(payload.entry, locale);
  const command = asString(payload.command);
  const summary = asString(payload.summary);
  const tierLabel = suApproval ? suApprovalTierLabel(payload.tier, locale) : "";
  const summaryText = suApproval && tierLabel
    ? summary
      ? tierLabel + " · " + summary
      : tierLabel
    : summary;
  const judgeNotice = asString(payload.judgeNotice);
  const reasonRaw = asString(payload.reasonRaw);
  const reasonPlain = asString(payload.reasonPlain);
  const matchedReason = reasonRaw
    ? t("ui.confirm.matchedReason", { reason: reasonRaw })
    : "";
  const reasonText =
    suApproval && reasonRaw
      ? reasonPlain
        ? reasonPlain + "\n" + matchedReason
        : matchedReason
      : reasonPlain;
  const cwd = asString(payload.cwd);
  const argvLines = asStringArray(payload.argvLines);
  const rawNote = reasonRaw
    ? t("ui.confirm.reviewOriginal", { reason: reasonRaw })
    : "";
  const busy = card?.busy === true;

  return (
    <div
      id="shell-confirm"
      className={"sc-overlay workbench-confirm" + (suApproval ? " is-su-approval" : "")}
      hidden={!card}
    >
      {card ? (
        <div
          className="sc-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sc-title"
          data-request-id={card.id}
        >
          <div className="sc-head">
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert
                size={20}
                strokeWidth={1.75}
                className="text-warning"
                aria-hidden="true"
              />
              <span id="sc-title" className="sc-title">
                {title}
              </span>
              {suApproval ? (
                <Badge
                  variant="outline"
                  className="h-[16px] rounded-[4px] border-warning-border bg-warning-bg px-1 text-[10px] text-warning"
                >
                  {t("ui.confirm.suApprovalBadge")}
                </Badge>
              ) : null}
              <Badge
                id="sc-entry"
                variant="outline"
                className="h-[16px] rounded-[4px] border-border bg-muted px-1 text-[10px] text-muted-foreground"
              >
                {entryLabel}
              </Badge>
            </div>
            <button
              id="sc-close"
              type="button"
              className="sc-close"
              title={t("ui.confirm.closeNoApprove")}
              aria-label={t("ui.confirm.closeNoApprove")}
              disabled={busy}
              onClick={() => void respond(false)}
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <pre id="sc-command" className="sc-command">
            {command}
          </pre>

          <p id="sc-summary" className="sc-summary" hidden={summaryText === ""}>
            {summaryText}
          </p>
          <p
            id="sc-judge-notice"
            className="sc-judge-notice"
            hidden={judgeNotice === ""}
          >
            {judgeNotice}
          </p>
          <p id="sc-reason" className="sc-reason">
            {reasonText}
          </p>

          <details id="sc-details" className="sc-details" key={card.id}>
            <summary>
              <span>{t("ui.confirm.detailsArgv")}</span>
              <ChevronRight
                size={12}
                strokeWidth={1.5}
                aria-hidden="true"
                className="disclosure-chevron"
              />
            </summary>
            <div className="sc-details-body">
              <p className="sc-kv">{t("ui.confirm.cwd")}</p>
              <p id="sc-cwd" className="sc-mono sc-wrap">
                {cwd}
              </p>
              <p className="sc-kv">{t("ui.confirm.argv")}</p>
              <pre id="sc-argv" className="sc-mono">
                {argvLines.join("\n")}
              </pre>
              <p id="sc-reason-raw" className="sc-hint" hidden={rawNote === ""}>
                {rawNote}
              </p>
            </div>
          </details>

          <div className="sc-actions">
            <Button
              id="sc-allow"
              variant="outline"
              className="min-w-[88px]"
              disabled={busy}
              onClick={() => void respond(true)}
            >
              {t("ui.confirm.approve")}
            </Button>
            <Button
              id="sc-deny"
              ref={denyRef}
              variant="outline"
              className="confirm-default-focus min-w-[88px]"
              disabled={busy}
              onClick={() => void respond(false)}
            >
              {t("ui.confirm.reject")}
            </Button>
          </div>

          <p id="sc-hint" className="sc-hint">
            {suApproval ? (
              <span className="sc-su-warning">{t("ui.confirm.shellApproveNote")}</span>
            ) : null}
            {suApproval ? " " : ""}
            {t("ui.confirm.shellDenyNote")}
          </p>

          <CardDirectiveEntry prefix="sc" card={card} payload={payload} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * 判拒升级卡（2026-10-31 判拒升级方案 v1.3 §4.6/§7.1/§7.2）。
 *
 * 卡面事实全部取自主进程载荷：命令**逐字原文**（判拒记录，不取模型本次输入）、argv 行、
 * cwd、judge 判拒理由/客户说明/替代方案；角色的 `necessity` 是不可信文本——单独区块
 * 原样展示，并显示应用生成的「由角色提供，未经验证」标注，绝不作为标题/选项来源。
 * 三选一动作固定；关闭（×）/Esc = 拒绝（fail-closed）。页脚暂停只是 shell-only 的
 * 临时覆盖（不是第四决定项）。
 */
function ShellEscalationCard({ card }: { card: ConfirmCardRecord | null }) {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const respond = useConfirmStore((s) => s.respondEscalation);
  const pauseSnapshot = useJudgePauseSnapshot();
  const pause = judgePauseState(pauseSnapshot);
  const denyRef = useRef<HTMLButtonElement>(null);
  const lastId = useRef<string>("");
  const restoreRef = useRef<HTMLElement | null>(null);
  useCardFocus(card, denyRef, lastId, restoreRef);

  const view = card ? shellEscalationView(card.payload, locale) : null;
  const busy = card?.busy === true;
  const judgeReported =
    !!view &&
    (view.judgeReasonLine !== "" ||
      view.judgeAlternative !== "" ||
      view.judgeCustomerMessage !== "");
  const pauseError = pauseSnapshot.error || t("ui.judge.toggleFailed");

  return (
    <div
      id="shell-escalation"
      className="sc-overlay workbench-confirm is-escalation"
      hidden={!card}
    >
      {card && view ? (
        <div
          className="sc-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="se-title"
          data-request-id={card.id}
          data-kind="escalation"
        >
          <div className="sc-head">
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert
                size={20}
                strokeWidth={1.75}
                className="text-warning"
                aria-hidden="true"
              />
              <span id="se-title" className="sc-title">
                {view.title}
              </span>
            </div>
            <button
              id="se-close"
              type="button"
              className="sc-close"
              title={t("ui.confirm.closeNoApprove")}
              aria-label={t("ui.confirm.closeNoApprove")}
              disabled={busy}
              onClick={() => void respond("deny")}
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <p id="se-intro" className="sc-intro">
            {view.intro}
          </p>

          <pre id="se-command" className="sc-command">
            {view.command}
          </pre>

          <div id="se-judge" className="se-section" hidden={!judgeReported}>
            <p className="se-section-title">{view.judgeHeader}</p>
            <p id="se-judge-reason" className="sc-reason" hidden={view.judgeReasonLine === ""}>
              {view.judgeReasonLine}
            </p>
            <p id="se-judge-alternative" className="sc-reason" hidden={view.judgeAlternative === ""}>
              {view.judgeAlternative}
            </p>
            <p id="se-judge-customer" className="sc-reason" hidden={view.judgeCustomerMessage === ""}>
              {view.judgeCustomerMessage}
            </p>
          </div>

          {/* 脚本上下文摘要（E2 R1；judge 判拒时所依据的有界内容）：全部为不可信数据，
              路径/sha256/内容原样转义展示；无 approvalContext 的旧卡不渲染本区块。 */}
          {view.approvalContext ? (
            <section id="se-context" className="se-section se-context">
              <p className="se-section-title">{view.approvalContext.header}</p>
              {view.approvalContext.noteLine ? (
                <p id="se-context-note" className="se-context-note">
                  {view.approvalContext.noteLine}
                </p>
              ) : null}
              {view.approvalContext.npmScriptLine ? (
                <p id="se-context-npm-script" className="se-context-npm-script">
                  {view.approvalContext.npmScriptLine}
                </p>
              ) : null}
              {view.approvalContext.scripts.map((script) => (
                <div
                  className="se-context-script"
                  key={script.key}
                  data-sha256={script.sha256}
                  data-bytes={script.bytes}
                >
                  <p className="se-context-path">{script.pathLine}</p>
                  {script.label && script.label !== script.path ? (
                    <p className="se-context-label">{script.label}</p>
                  ) : null}
                  <p className="se-context-sha">{script.shaLine}</p>
                  {script.outsideWriteWarning ? (
                    <p className="se-context-warning">
                      {script.outsideWriteWarning}
                    </p>
                  ) : null}
                  <pre className="se-context-content" data-bytes={script.bytes}>
                    {script.content}
                  </pre>
                </div>
              ))}
            </section>
          ) : null}

          <div id="se-necessity" className="se-section se-necessity" hidden={view.necessity === ""}>
            <p className="se-section-title">{view.necessityHeader}</p>
            <p id="se-necessity-note" className="se-necessity-note">
              {view.necessityNote}
            </p>
            <pre id="se-necessity-text" className="se-necessity-text">
              {view.necessity}
            </pre>
          </div>

          <details id="se-details" className="sc-details" key={card.id}>
            <summary>
              <span>{t("ui.confirm.detailsArgv")}</span>
              <ChevronRight
                size={12}
                strokeWidth={1.5}
                aria-hidden="true"
                className="disclosure-chevron"
              />
            </summary>
            <div className="sc-details-body">
              <p className="sc-kv">{t("ui.confirm.cwd")}</p>
              <p id="se-cwd" className="sc-mono sc-wrap">
                {view.cwd}
              </p>
              <p className="sc-kv">{t("ui.confirm.argv")}</p>
              <pre id="se-argv" className="sc-mono">
                {view.argvLines.join("\n")}
              </pre>
            </div>
          </details>

          <p id="se-customer-note" className="sc-hint se-customer-note">
            {view.customerNotJudgeNote}
          </p>

          <div className="sc-actions se-actions">
            {view.actions.map((action) =>
              action.action === "deny" ? (
                <Button
                  key={action.action}
                  id="se-reject"
                  ref={denyRef}
                  variant="outline"
                  className="confirm-default-focus min-w-[88px]"
                  disabled={busy}
                  onClick={() => void respond("deny")}
                >
                  {action.label}
                </Button>
              ) : (
                <Button
                  key={action.action}
                  id={"se-" + action.action}
                  variant="outline"
                  className="min-w-[88px]"
                  disabled={busy}
                  onClick={() => void respond(action.action)}
                >
                  {action.label}
                </Button>
              ),
            )}
          </div>

          <p id="se-note" className="sc-hint">
            {view.note}
          </p>

          <CardDirectiveEntry
            prefix="se"
            card={card}
            payload={asRecord(card.payload)}
          />

          <div className="se-footer">
            {pause.action === "pause" ? (
              <button
                id="se-pause"
                type="button"
                className="se-pause"
                title={view.pauseLabel}
                disabled={pause.busy}
                onClick={() => void requestJudgePause(true)}
              >
                {view.pauseLabel}
              </button>
            ) : pause.action === "resume" ? (
              <span className="se-paused-line">
                <span id="se-paused-badge" className="se-paused-badge">
                  {t("ui.judge.pausedBadge")}
                </span>
                <button
                  id="se-resume"
                  type="button"
                  className="se-pause"
                  disabled={pause.busy}
                  onClick={() => void requestJudgePause(false)}
                >
                  {t("ui.judge.resume")}
                </button>
              </span>
            ) : (
              <button
                id="se-pause"
                type="button"
                className="se-pause"
                title={t("ui.judge.bridgeMissing")}
                disabled
              >
                {view.pauseLabel}
              </button>
            )}
            {pause.action === "none" ? (
              <span className="se-pause-note">{t("ui.judge.bridgeMissing")}</span>
            ) : null}
            {pause.justPaused ? (
              <span className="se-pause-note is-done">
                {t("ui.judge.pauseSessionDone")}
              </span>
            ) : null}
            {pause.failed ? (
              <span className="se-pause-note is-error">{pauseError}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RecoveryConfirmCard({ card }: { card: ConfirmCardRecord | null }) {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const respond = useConfirmStore((s) => s.respondRecovery);
  const dismiss = useConfirmStore((s) => s.dismissRecovery);
  const denyRef = useRef<HTMLButtonElement>(null);
  const lastId = useRef<string>("");
  const restoreRef = useRef<HTMLElement | null>(null);
  useCardFocus(card, denyRef, lastId, restoreRef);

  const payload = card ? asRecord(card.payload) : {};
  const action = asString(payload.action);
  const view = recoveryActionView(action, locale);
  const actionText = view
    ? t("ui.confirm.actionWithLabel", { label: view.label, action })
    : t("ui.confirm.action", { action });
  const targetRoleId = asString(payload.roleId);
  const evidence = asString(payload.evidence);
  const reason = asString(payload.reason);
  const requestedBy = asString(payload.requestedBy);
  const requestedAt = recoveryTimeText(payload.requestedAt);
  const itemId = asString(payload.itemId);
  const byText = requestedBy ? t("ui.confirm.proposer", { name: requestedBy }) : "";
  const atText = requestedAt ? t("ui.confirm.proposedAt", { time: requestedAt }) : "";
  const itemText = itemId ? t("ui.confirm.targetItem", { id: itemId }) : "";
  const detailsHidden = !byText && !atText && !itemText;
  const expired = !!card?.expiredReason;
  const inFlight = card?.busy === true && !expired;

  return (
    <div
      id="recovery-confirm"
      className={"sc-overlay workbench-confirm" + (expired ? " is-expired" : "")}
      hidden={!card}
    >
      {card ? (
        <div
          className={"sc-card" + (expired ? " is-expired" : "")}
          role="dialog"
          aria-modal="true"
          aria-labelledby="rc-title"
          data-request-id={card.id}
        >
          <div className="sc-head">
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert
                size={20}
                strokeWidth={1.75}
                className="text-warning"
                aria-hidden="true"
              />
              <span id="rc-title" className="sc-title">
                {t("ui.confirm.recoveryTitle")}
              </span>
            </div>
            <button
              id="rc-close"
              type="button"
              className="sc-close"
              title={t("ui.confirm.closeNoExecute")}
              aria-label={t("ui.confirm.closeNoExecute")}
              disabled={inFlight}
              onClick={() => {
                if (expired) dismiss();
                else void respond(false);
              }}
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <p id="rc-action" className="rc-action">
            {actionText}
          </p>
          <p id="rc-note" className="rc-note" hidden={!view}>
            {view ? view.note : ""}
          </p>
          <p id="rc-role" className="rc-role">
            {t("ui.confirm.targetRole", { role: recoveryRoleName(targetRoleId, locale) })}
          </p>
          <p id="rc-reason" className="sc-reason" hidden={reason === ""}>
            {reason ? t("ui.confirm.reasonProvided", { reason }) : ""}
          </p>
          <p className="rc-evidence-label">{t("ui.confirm.evidenceLabel")}</p>
          <pre id="rc-evidence" className="rc-evidence">
            {evidence}
          </pre>

          <details id="rc-details" className="sc-details" hidden={detailsHidden} key={card.id}>
            <summary>
              <span>{t("ui.confirm.detailsRecovery")}</span>
              <ChevronRight
                size={12}
                strokeWidth={1.5}
                aria-hidden="true"
                className="disclosure-chevron"
              />
            </summary>
            <div className="sc-details-body">
              <p id="rc-by" className="sc-kv" hidden={byText === ""}>
                {byText}
              </p>
              <p id="rc-at" className="sc-kv" hidden={atText === ""}>
                {atText}
              </p>
              <p id="rc-item" className="sc-kv" hidden={itemText === ""}>
                {itemText}
              </p>
            </div>
          </details>

          <div className="sc-actions">
            <Button
              id="rc-allow"
              variant="outline"
              className="min-w-[88px]"
              disabled={inFlight || expired}
              onClick={() => void respond(true)}
            >
              {t("ui.confirm.execute")}
            </Button>
            <Button
              id="rc-deny"
              ref={denyRef}
              className="confirm-default-focus min-w-[88px]"
              disabled={inFlight || expired}
              onClick={() => {
                if (expired) dismiss();
                else void respond(false);
              }}
            >
              {t("shared.common.cancel")}
            </Button>
          </div>

          <p id="rc-hint" className="sc-hint">
            {expired ? card?.expiredReason : t("ui.confirm.recoveryNote")}
          </p>

          <CardDirectiveEntry prefix="rc" card={card} payload={payload} />
        </div>
      ) : null}
    </div>
  );
}

export function ConfirmCard() {
  const shellCard = useConfirmStore((s) => s.shellConfirm);
  const recoveryConfirm = useConfirmStore((s) => s.recoveryConfirm);
  const respondShell = useConfirmStore((s) => s.respondShell);
  const respondEscalation = useConfirmStore((s) => s.respondEscalation);
  const respondRecovery = useConfirmStore((s) => s.respondRecovery);
  const directiveOverlayOpen = useDirectiveStore((s) => isDirectiveOverlayOpen(s));
  const expandedCardEntryId = useDirectiveStore((s) => {
    for (const [id, entry] of Object.entries(s.cardEntries)) {
      if (entry.expanded) return id;
    }
    return "";
  });
  const collapseCardEntry = useDirectiveStore((s) => s.collapseCardEntry);

  // 单槽呈现：升级卡排他；审批卡由主进程等待（store 按 kind 守卫，渲染按 kind 路由）。
  const escalationCard =
    shellCard && shellConfirmKind(shellCard.payload) === "escalation"
      ? shellCard
      : null;
  const approvalCard = escalationCard ? null : shellCard;

  useEffect(() => {
    if (!shellCard && !recoveryConfirm) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // 指令确认对话框（z 90）/面板（z 95）打开时，本卡的 Tab/Esc 陷阱让位。
      if (directiveOverlayOpen) return;
      if (event.key === "Escape") {
        // 卡内指令输入区展开时，Esc 只折叠输入区，不回答 shell 卡（fail-closed 语义保持）。
        const visibleCardIds = [shellCard?.id, recoveryConfirm?.id].filter(
          (id): id is string => typeof id === "string" && id !== "",
        );
        if (expandedCardEntryId && visibleCardIds.includes(expandedCardEntryId)) {
          event.preventDefault();
          collapseCardEntry(expandedCardEntryId);
          return;
        }
        // 两卡同开时 Esc 先答上层（recovery）；两者 Esc 都 = 否决（fail-closed）。
        if (recoveryConfirm) {
          event.preventDefault();
          void respondRecovery(false);
          return;
        }
        if (escalationCard) {
          event.preventDefault();
          void respondEscalation("deny");
          return;
        }
        if (approvalCard) {
          event.preventDefault();
          void respondShell(false);
        }
        return;
      }
      if (event.key !== "Tab") return;
      const overlay = document.getElementById(
        recoveryConfirm
          ? "recovery-confirm"
          : escalationCard
            ? "shell-escalation"
            : "shell-confirm",
      );
      const card = overlay?.querySelector<HTMLElement>(".sc-card") || null;
      if (!card) return;
      const list = focusables(card);
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (active === first || !card.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !card.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    shellCard,
    escalationCard,
    approvalCard,
    recoveryConfirm,
    respondShell,
    respondEscalation,
    respondRecovery,
    directiveOverlayOpen,
    expandedCardEntryId,
    collapseCardEntry,
  ]);

  return (
    <>
      <ShellConfirmCard card={approvalCard} />
      <ShellEscalationCard card={escalationCard} />
      <RecoveryConfirmCard card={recoveryConfirm} />
    </>
  );
}
