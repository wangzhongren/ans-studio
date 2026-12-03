/**
 * 决策对话框/待办/历史的纯逻辑（E 批，2026-10-28）。
 *
 * 只按主进程已推送的 operator 请求事实转写：来源角色、标题、选项、推荐项、风险；
 * 不读文件、不判边界、不代答。优先级只按卡种/显式 risk 字段：
 *   高风险（risk:"high"/destructive） > 审批（appointment-write） > decision > 低风险确认。
 * 同优先级按到达序（pendingOperator 插入序 / 传入 order）FIFO。
 */

import { DEFAULT_LOCALE, translate, type Locale } from "../i18n/index.ts";
import type { OperatorDecisionPayload } from "../lib/platform.ts";
import { isExecutionContractCard } from "./decision-card.ts";

export interface DecisionOptionView {
  id: string;
  label: string;
  description?: string;
  recommended: boolean;
}

const PROPOSAL_ACTIONS = ["accept", "revise", "reject"] as const;
type ProposalAction = typeof PROPOSAL_ACTIONS[number];
const REPLY_TEXT_OPTION = "reply-text";

export function blockedScopeReplyPayload(
  replyText: string, selected: readonly string[],
): Extract<OperatorDecisionPayload, { kind: "reply" }> | null {
  if (selected.length > 0 || replyText.length > 4000 || !replyText.trim()
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(replyText)) return null;
  return { kind: "reply", text: replyText };
}

export function documentRevisionCorrectionPayload(
  replyText: string, selected: readonly string[],
): Extract<OperatorDecisionPayload, { kind: "reply" }> | null {
  const reply = blockedScopeReplyPayload(replyText, selected);
  if (!reply) return null;
  const match = reply.text.replaceAll("\r\n", "\n").trim()
    .match(/^#([1-9]\d*)[ \t]+AC-\d+[ \t]+([^\n]+)\n[ \t]*原因[：:][ \t]*([\s\S]+)$/);
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  const clause = match[2]?.trim();
  const reason = match[3]?.trim();
  return clause && clause.length <= 256 && reason && reason.length <= 1024 ? reply : null;
}

export interface ProposalQuestionView {
  id: string;
  label: string;
  required: boolean;
  options: DecisionOptionView[];
}

interface ProposalQuestionsView {
  questions: ProposalQuestionView[];
  actions: Record<ProposalAction, DecisionOptionView>;
}

export function updateProposalAnswer(
  question: ProposalQuestionView, selected: readonly string[], answer: string | null,
): string[] {
  const options = question.options.map(({ id }) => id);
  if (answer === null ? question.required : !options.includes(answer)) return [...selected];
  const remaining = selected.filter((id) => !options.includes(id));
  if (answer !== null) remaining.push(answer);
  return remaining;
}

export function proposalDecisionPayload(
  card: ProposalQuestionsView, action: ProposalAction, selected: readonly string[] = [],
): Extract<OperatorDecisionPayload, { kind: "choice" }> | null {
  if (action !== "accept") return { kind: "choice", selected: [action] };
  const answers = new Set(selected);
  if (answers.size !== selected.length) return null;
  const ordered: string[] = [action];
  for (const question of card.questions) {
    const chosen = question.options.filter(({ id }) => answers.delete(id));
    if (chosen.length > 1 || (question.required && chosen.length === 0)) return null;
    if (chosen[0]) ordered.push(chosen[0].id);
  }
  return answers.size === 0 ? { kind: "choice", selected: ordered } : null;
}

/**
 * 卡片勾选项视图（C1 `CustomerInputAcknowledgement` 对象数组；2026-11-04 trunk-amendment C1/F1）。
 * 客户必须逐项勾选（`required`）后才能提交正向选项；不预勾选、不默认全选。
 */
export interface DecisionAcknowledgementView {
  id: string;
  label: string;
  required: boolean;
}

/** confirm 回传载荷（D3 冻结形状；D4/U2 加法 `acknowledged`）。 */
export type ConfirmDecisionPayload = Extract<OperatorDecisionPayload, { kind: "confirm" }>;

/**
 * 正向 confirm 回传（D4/2026-11-05）：
 * · 请求声明 `required` 勾选项时，**必须全部已勾选**才能提交（否则返回 null，防御性早退）；
 * · 携带的 `acknowledged` 恰为 required id（按声明顺序；非 required 勾选不混入，D3 按“恰覆盖”校验）；
 * · 未声明 required ⇒ 旧 payload `{kind:"confirm", confirmed:true}`，零变化。
 */
export function confirmDecisionPayload(
  acknowledgments: readonly DecisionAcknowledgementView[],
  acknowledged: readonly string[],
): ConfirmDecisionPayload | null {
  const required = acknowledgments
    .filter((item) => item.required)
    .map((item) => item.id);
  if (required.length === 0) return { kind: "confirm", confirmed: true };
  const checked = new Set(acknowledged);
  const covered = required.filter((id) => checked.has(id));
  if (covered.length !== required.length) return null;
  return { kind: "confirm", confirmed: true, acknowledged: covered };
}

/** 拒绝/否定 confirm（`confirmed:false`）**不带** acknowledged（D3 不要求/不校验 ack）。 */
export function rejectDecisionPayload(): ConfirmDecisionPayload {
  return { kind: "confirm", confirmed: false };
}

export interface DecisionView {
  id: string;
  sourceRoleId: string;
  kind: "confirm" | "choice";
  title: string;
  question: string;
  preview: string;
  detail: string;
  cardKind: string;
  paths: string[];
  options: DecisionOptionView[];
  /** undefined：旧卡；null：题组数据无效，不可作答。 */
  proposalQuestions: ProposalQuestionsView | null | undefined;
  freeReply: boolean;
  executionContract: boolean;
  correctionReply?: DecisionOptionView;
  /** C1 对象数组防御读取结果（缺失/非法 ⇒ 空数组 = 旧卡行为）。 */
  acknowledgments: DecisionAcknowledgementView[];
  multiple: boolean;
  recommendedId: string | null;
  judgeNotice: string;
  priority: 0 | 1 | 2 | 3;
  highRisk: boolean;
  destructive: boolean;
  /** 内容是否足以作答（缺标题/选项/请求体为 false）。 */
  answerable: boolean;
  /** 验收决定卡（`request.cardKind === "acceptance"`）；普通卡 false。 */
  acceptance: boolean;
  /** 验收报告显示视图；仅验收卡且 payload 合法时非 null（本地防御读取结果，不是共享 Model）。 */
  acceptanceReport: AcceptanceReportView | null;
}

/**
 * 渲染侧验收报告视图：`payload.acceptanceReport` 经防御读取后的展示值。
 * 只用于渲染，不进入报告快照/任务账本/持久化，不新增共享类型。
 */
export interface AcceptanceReportView {
  version: 1;
  path: string;
  text: string;
  redacted: boolean;
  truncated: boolean;
}

const ACCEPTANCE_REPORT_MAX_BYTES = 16384;

const DECISION_KINDS = new Set([
  "proposal",
  "execution-contract",
  "appointment",
  "acceptance",
  "intent-confirm",
  "decision",
  // 2026-11-04 trunk-amendment C1/F2：stable workflow 写入确认卡为 app-owned 卡种
  // （不进治理判断分组、永不代选）；此处仅复用对话框优先级/破坏性样式。
  "stable-write",
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * 防御读取验收报告展示载荷：version=1、text 为字符串、redacted/truncated 为布尔、
 * path 为字符串、UTF-8 字节数 <= 16384；任一不合法返回 null（不抛、不猜、不二次截断）。
 */
function readAcceptanceReport(payload: unknown): AcceptanceReportView | null {
  const raw = asRecord(asRecord(payload).acceptanceReport);
  if (raw.version !== 1) return null;
  const body = asRecord(raw.text);
  if (typeof body.text !== "string") return null;
  if (typeof body.redacted !== "boolean") return null;
  if (typeof body.truncated !== "boolean") return null;
  if (typeof raw.path !== "string") return null;
  if (new TextEncoder().encode(body.text).byteLength > ACCEPTANCE_REPORT_MAX_BYTES) return null;
  return {
    version: 1,
    path: raw.path,
    text: body.text,
    redacted: body.redacted,
    truncated: body.truncated,
  };
}

/** preview 去重判据：仅统一换行/去首尾空白后完全相等才视为重复（不做空白压缩）。 */
export function sameDisplayText(left: string, right: string): boolean {
  const normalize = (value: string) => value.replace(/\r\n?/g, "\n").trim();
  return normalize(left) === normalize(right);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : [];
}

/**
 * `request.acknowledgments` 防御读取（C1 对象数组）：丢弃非对象/空 id/重复 id；
 * `label` 缺失时回落 id（不翻译、不猜）；`required` 仅严格 `true` 才算必选。
 */
function readAcknowledgments(value: unknown): DecisionAcknowledgementView[] {
  if (!Array.isArray(value)) return [];
  const out: DecisionAcknowledgementView[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const record = asRecord(item);
    const id = text(record.id).trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: text(record.label) || id, required: record.required === true });
  }
  return out;
}

function readProposalQuestions(
  request: Record<string, unknown>, options: readonly DecisionOptionView[],
): ProposalQuestionsView | null | undefined {
  if (!Object.hasOwn(request, "proposalQuestions")) return undefined;
  const groups = request.proposalQuestions;
  if (request.kind !== "choice" || request.cardKind !== "proposal" || request.application !== true
    || request.multiple !== true || !Array.isArray(request.options)
    || !Array.isArray(groups) || groups.length < 1 || groups.length > 16) return null;

  const remaining = new Map(options.map(option => [option.id, option]));
  const accept = remaining.get("accept");
  const revise = remaining.get("revise");
  const reject = remaining.get("reject");
  if (!accept || !revise || !reject || remaining.size !== request.options.length) return null;
  for (const action of PROPOSAL_ACTIONS) remaining.delete(action);

  const seen = new Set<string>();
  const questions: ProposalQuestionView[] = [];
  for (const group of groups) {
    const { id, label, required, optionIds } = asRecord(group);
    if (typeof id !== "string" || !/^[a-z][A-Za-z0-9-]{0,63}$/.test(id) || seen.has(id)
      || typeof label !== "string" || label !== label.trim() || label.length < 1 || label.length > 160
      || /[\x00-\x1f\x7f]/.test(label) || typeof required !== "boolean"
      || !Array.isArray(optionIds) || optionIds.length < 1 || optionIds.length > 4) return null;

    const answers: DecisionOptionView[] = [];
    for (const optionId of optionIds) {
      if (typeof optionId !== "string" || !/^answer-[a-f0-9]{32}$/.test(optionId)) return null;
      const answer = remaining.get(optionId);
      if (!answer) return null;
      answers.push(answer);
      remaining.delete(optionId);
    }
    seen.add(id);
    questions.push({ id, label, required, options: answers });
  }
  return remaining.size === 0 ? { questions, actions: { accept, revise, reject } } : null;
}

export function decisionRequestOf(payload: unknown): Record<string, unknown> {
  return asRecord(asRecord(payload).request);
}

export function decisionSourceRoleId(payload: unknown): string {
  return text(asRecord(payload).roleId);
}

export function decisionCardKind(payload: unknown): string {
  const request = decisionRequestOf(payload);
  return text(request.cardKind) || text(asRecord(payload).cardKind);
}

export function decisionPriority(payload: unknown): 0 | 1 | 2 | 3 {
  const request = decisionRequestOf(payload);
  const record = asRecord(payload);
  if (record.risk === "high" || request.risk === "high" || request.destructive === true) return 0;
  const cardKind = decisionCardKind(payload);
  if (cardKind === "appointment-write") return 1;
  if (DECISION_KINDS.has(cardKind)) return 2;
  return 3;
}

/** 高风险/不可逆：需要二次确认。 */
export function isDestructiveDecision(payload: unknown): boolean {
  const request = decisionRequestOf(payload);
  return (
    decisionPriority(payload) === 0 ||
    decisionCardKind(payload) === "appointment-write" ||
    request.destructive === true
  );
}

export function decisionView(payload: unknown, locale: Locale = DEFAULT_LOCALE): DecisionView {
  const request = decisionRequestOf(payload);
  const cardKind = decisionCardKind(payload);
  const executionContract = isExecutionContractCard(request);
  const invalidContract = cardKind === "execution-contract" && !executionContract;
  const kindRaw = text(request.kind);
  const kind = kindRaw === "choice" ? "choice" : "confirm";
  const parsedOptions: DecisionOptionView[] = Array.isArray(request.options)
    ? request.options
        .map((item): DecisionOptionView | null => {
          const option = asRecord(item);
          const id = text(option.id);
          const label = text(option.label) || id;
          if (id === "") return null;
          return {
            id,
            label,
            ...(text(option.description) !== "" ? { description: text(option.description) } : {}),
            recommended: !executionContract && option.recommended === true,
          };
        })
        .filter((item): item is DecisionOptionView => item !== null)
    : [];
  const blockedScope = kindRaw === "choice" && request.application === true && request.cardKind === "workflow-blocked-scope";
  const documentRevision = request.cardKind === "document-revision";
  const replyOptions = parsedOptions.filter(option => option.id === REPLY_TEXT_OPTION);
  const correctionReply = documentRevision && kindRaw === "choice" && request.application === true
    && request.sourceRoleId === "application" && request.multiple !== true
    && Array.isArray(request.options) && request.options.length === parsedOptions.length
    && parsedOptions.length === (parsedOptions.some(option => option.id === "withdraw-document-revision") ? 4 : 3)
    && replyOptions.length === 1 && ["approve-document-revision", "reject-document-revision"]
      .every(id => parsedOptions.some(option => option.id === id))
    ? replyOptions[0] : undefined;
  const freeReply = executionContract || !!correctionReply || (blockedScope && replyOptions.length === 1);
  const options = invalidContract ? []
    : blockedScope || documentRevision ? parsedOptions.filter(option => option.id !== REPLY_TEXT_OPTION) : parsedOptions;
  const recommended = options.filter((option) => option.recommended);
  const title = text(request.title) || translate(locale, "ui.decisionDialog.titleFallback");
  const acceptance = cardKind === "acceptance";
  const proposalQuestions = readProposalQuestions(request, options);
  return {
    id: text(asRecord(payload).id),
    sourceRoleId: decisionSourceRoleId(payload),
    kind,
    title,
    question: text(request.question),
    preview: text(request.preview),
    detail: text(request.detail),
    cardKind,
    acceptance,
    acceptanceReport: acceptance ? readAcceptanceReport(payload) : null,
    paths: stringList(request.paths),
    acknowledgments: readAcknowledgments(request.acknowledgments),
    options,
    proposalQuestions,
    freeReply,
    executionContract,
    ...(correctionReply ? { correctionReply } : {}),
    multiple: request.multiple === true,
    recommendedId: recommended.length === 1 ? recommended[0]!.id : null,
    judgeNotice: text(asRecord(payload).judgeNotice),
    priority: decisionPriority(payload),
    highRisk: decisionPriority(payload) === 0,
    destructive: isDestructiveDecision(payload),
    answerable: !invalidContract && proposalQuestions !== null && (kind === "confirm" || options.length > 0 || freeReply),
  };
}

/** 按优先级 + 到达序排序；deferred 中的 id 不参与自动弹出，但保留在待办计数。 */
export function orderedDecisionIds(
  pending: Record<string, Record<string, unknown>>,
  order: readonly string[] = [],
): string[] {
  const index = new Map(order.map((id, position) => [id, position]));
  return Object.entries(pending)
    .map(([id, payload], insertion) => ({
      id,
      priority: decisionPriority(payload),
      position: index.get(id) ?? order.length + insertion,
    }))
    .sort((a, b) => a.priority - b.priority || a.position - b.position)
    .map((item) => item.id);
}

export function nextDecisionId(
  pending: Record<string, Record<string, unknown>>,
  deferred: readonly string[],
  order: readonly string[] = [],
  exclude: string | null = null,
): string | null {
  const deferredSet = new Set(deferred);
  return (
    orderedDecisionIds(pending, order).find(
      (id) => id !== exclude && !deferredSet.has(id) && pending[id] !== undefined,
    ) ?? null
  );
}

export function pendingMoreCount(
  pending: Record<string, Record<string, unknown>>,
  activeId: string | null,
): number {
  return Object.keys(pending).filter((id) => id !== activeId).length;
}

/** E-05：是否打开/替换当前卡（纯判定）。
 *  - 无活动卡：空闲时打开最优；输入中只有高风险可立即打断；
 *  - 已有活动卡：只允许更高优先级的高风险（priority 0）替换，其余排队到当前卡处理完。
 */
export function shouldOpenDecision(input: {
  activePriority: number | null;
  bestPriority: number;
  suppressed: boolean;
}): boolean {
  const highRisk = input.bestPriority === 0;
  if (input.activePriority === null) return !input.suppressed || highRisk;
  return highRisk && input.activePriority > 0;
}
