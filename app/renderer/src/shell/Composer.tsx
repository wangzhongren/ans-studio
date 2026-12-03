/**
 * 贴底输入区（Phase 3B）：发送/停止/附件（选图、粘贴、拖入、缩略图、移除）/双开关/一次性警告。
 *
 * - 规划需求直接创建或补充交付工单。应用确认收录后才显示客户消息。
 *   已启用的专用约束指令仍走原有的受治理入口。
 * - 停止本轮：`abortSession(target)` 三态如实一行（已请求/不支持/失败），不做乐观「已停止」。
 * - shell审批在输入区；业务决策唯一勾选移至chief会话顶部，状态仍来自主进程。
 * - 客户新任务/澄清仅能发给规划；其他角色保留历史阅读、停止与诊断。
 * - 附件：渲染侧只读 File API 字节并交主进程校验；不触碰 Node/fs。
 * - textarea 保持非受控（DOM value 是唯一文本源，兼容旧 e2e 直接写值）；按角色保存草稿与附件。
 */

import { useEffect, useRef, useState } from "react";
import { ImagePlus, ScrollText, ShieldCheck, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getDesktopBridge, type DirectDeliveryView } from "@/lib/platform";
import { reportRendererDiagnostic } from "@/chat/diagnostics";
import { useChatStore } from "@/chat/chat-store";
import { DirectiveDialog } from "@/chat/directive-dialog";
import { DirectivePanel } from "@/chat/directive-panel";
import { findRole, roleDisplayName } from "@/chat/role-view";
import { parseDirectiveMarker } from "../../../../src/model/directive-marker.ts";
import {
  attachmentTitle,
  clientImageProblem,
  type ImageFileLike,
} from "@/chat/confirm-logic";
import {
  judgeToggleView,
  judgeWarningLines,
  JUDGE_GROUP_APPROVAL,
  JUDGE_GROUP_DECISION,
  type JudgeGroup,
} from "@/chat/judge";
import { useConfirmStore } from "@/stores/confirm-store";
import { useDirectiveStore } from "@/stores/directive-store";
import { RUNTIME_OPTIONS, useUiStore } from "@/stores/ui-store";
import { useLocaleState, useT } from "@/i18n";

interface Attachment {
  id: string;
  key: string;
  name: string;
  mime: string;
  size: number;
  dataBase64: string;
  previewUrl: string;
  revoke: boolean;
}

interface Draft {
  text: string;
  attachments: Attachment[];
  deliveryRequest?: { id: string; text: string; attachmentIds: string };
}

/** 草稿键：runtime×role（内存；成功发送/显式移除/切项目才清）。 */
function draftKey(runtime: string, roleId: string): string {
  return runtime + "\u0000" + roleId;
}

function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "cmid-" + Date.now() + "-" + Math.random().toString(36).slice(2);
}

function resultRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function readFileBase64(file: File, readFailedText: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(readFailedText));
    reader.onload = () => {
      const value = String(reader.result || "");
      const index = value.indexOf("base64,");
      resolve(index >= 0 ? value.slice(index + "base64,".length) : "");
    };
    reader.readAsDataURL(file);
  });
}

function releaseAttachments(list: Attachment[]): void {
  for (const attachment of list) {
    if (attachment.revoke && attachment.previewUrl.indexOf("blob:") === 0) {
      try {
        URL.revokeObjectURL(attachment.previewUrl);
      } catch {
        /* 资源清理失败不影响消息事实。 */
      }
    }
  }
}

let attachSeq = 0;

export function Composer() {
  const t = useT();
  const locale = useLocaleState((s) => s.locale);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [status, setStatus] = useState("");
  const [halting, setHalting] = useState(false);
  const [submittingDelivery, setSubmittingDelivery] = useState(false);
  const [deliverySummary, setDeliverySummary] = useState("");
  const deliveryInFlight = useRef(false);
  const composingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  const draftsRef = useRef(new Map<string, Draft>());
  const currentKeyRef = useRef("");
  const projectRef = useRef<string | null>(null);
  const runtime = useUiStore((s) => s.runtime);
  const selectedRoleId = useUiStore((s) => s.selectedRoleId);
  const roles = useChatStore((s) => s.roles);
  const projectRoot = useChatStore((s) => s.projectRoot);
  const roleBusy = useChatStore((s) => s.roleBusy);
  const appendLocalUser = useChatStore((s) => s.appendLocalUser);
  const appendSystemRow = useChatStore((s) => s.appendSystemRow);
  const setHint = useChatStore((s) => s.setHint);
  const setRoleError = useChatStore((s) => s.setRoleError);
  const directivesEnabled = useDirectiveStore((s) => s.directivesEnabled);
  const directiveCapabilityAvailable = useDirectiveStore(
    (s) => s.capabilityAvailable,
  );
  const openDirectivePanel = useDirectiveStore((s) => s.openPanel);

  const judge = useConfirmStore((s) => s.judge);
  const warning = useConfirmStore((s) => s.warning);
  const setJudgeEnabled = useConfirmStore((s) => s.setJudgeEnabled);
  const acknowledgeWarning = useConfirmStore((s) => s.acknowledgeWarning);

  const role = findRole(roles, selectedRoleId);
  const roleName = role ? roleDisplayName(role, locale) : t("ui.role.noneSelected");
  const runtimeLabel =
    RUNTIME_OPTIONS.find((option) => option.id === runtime)?.label || "Claude";
  const selectedRoleName = role ? roleDisplayName(role, locale) : t("ui.composer.currentRole");
  const busy = !!selectedRoleId && roleBusy[selectedRoleId] === true;
  const bridge = getDesktopBridge();
  const customerEntry = selectedRoleId === "chief";
  const canSend = customerEntry && !!projectRoot && !!bridge?.directDeliveryStart;
  const directivePanelTitle = directiveCapabilityAvailable
    ? t("ui.directive.panel.title")
    : t("ui.directive.error.capabilityUnavailable");

  const approvalView = judgeToggleView(
    JUDGE_GROUP_APPROVAL,
    judge.approval.available,
    judge.approval.enabled,
    judge.approval.busy,
    null,
    locale,
  );
  const warningLines = judgeWarningLines(warning.groups.filter((group) => group !== JUDGE_GROUP_DECISION), locale);
  if (warning.groups.includes(JUDGE_GROUP_DECISION)) {
    warningLines.push({ text: t("ui.directDelivery.decisionOnTitle"), strong: true });
  }

  attachmentsRef.current = attachments;

  const draftFor = (key: string): Draft => {
    let draft = draftsRef.current.get(key);
    if (!draft) {
      draft = { text: "", attachments: [] };
      draftsRef.current.set(key, draft);
    }
    return draft;
  };

  const grow = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(160, Math.max(28, el.scrollHeight))}px`;
  };

  // 切换项目：内存草稿/附件全部清除（不新增持久化；旧项目内容不得带进新项目）。
  useEffect(() => {
    if (projectRef.current === projectRoot) return;
    projectRef.current = projectRoot;
    draftsRef.current.clear();
    currentKeyRef.current = "";
    attachmentsRef.current = [];
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.value = "";
    setStatus("");
    setDeliverySummary("");
  }, [projectRoot]);

  // 角色/引擎切换：保存上一视图（runtime×role）的原文与附件，恢复目标视图的草稿。
  useEffect(() => {
    const nextKey = selectedRoleId ? draftKey(runtime, selectedRoleId) : "";
    const previous = currentKeyRef.current;
    if (previous === nextKey) return;
    const el = textareaRef.current;
    if (previous) {
      const draft = draftFor(previous);
      draft.text = el?.value || "";
      draft.attachments = attachmentsRef.current;
    }
    const draft = nextKey ? draftFor(nextKey) : { text: "", attachments: [] };
    if (el) el.value = draft.text;
    setAttachments(draft.attachments);
    attachmentsRef.current = draft.attachments;
    currentKeyRef.current = nextKey;
    setStatus("");
    grow();
    // textarea 高度按新内容重算
    requestAnimationFrame(grow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRoot, selectedRoleId, runtime]);

  useEffect(() => {
    if (!projectRoot || !customerEntry || !bridge?.directDeliveryRead) return;
    let cancelled = false;
    void bridge.directDeliveryRead({ projectRoot }).then((result) => {
      if (cancelled || !result.ok || !result.value || result.value.runtime !== runtime) return;
      for (const input of result.value.inputs ?? []) appendLocalUser("chief", input.text, input.id);
      setDeliverySummary(result.value.summary ?? "");
    }).catch(() => {
      // The task center owns delivery read errors. Leave the chat draft available.
    });
    return () => {
      cancelled = true;
    };
  }, [appendLocalUser, bridge, customerEntry, projectRoot, runtime]);

  const applyAttachments = (next: Attachment[]) => {
    attachmentsRef.current = next;
    setAttachments(next);
    if (currentKeyRef.current) draftFor(currentKeyRef.current).attachments = next;
  };

  const addAttachmentForRole = (targetKey: string, attachment: Attachment) => {
    if (targetKey && targetKey === currentKeyRef.current) {
      applyAttachments([...attachmentsRef.current, attachment]);
      return;
    }
    if (!targetKey) return;
    const draft = draftFor(targetKey);
    draft.attachments = [...draft.attachments, attachment];
  };

  const send = async () => {
    const el = textareaRef.current;
    const roleId = selectedRoleId;
    if (roleId !== "chief" || useUiStore.getState().selectedRoleId !== "chief" || !el || deliveryInFlight.current) return;
    const rawDraft = el.value;
    if (!rawDraft.trim()) {
      setStatus(t("ui.composer.emptyMessageHint"));
      return;
    }
    if (!projectRoot) {
      setStatus(t("ui.sidebar.noProjectPeriod"));
      return;
    }

    const key = draftKey(runtime, roleId);
    const sameProject = () => useChatStore.getState().projectRoot === projectRoot;
    const sameView = () => sameProject() && currentKeyRef.current === key &&
      useUiStore.getState().runtime === runtime && useUiStore.getState().selectedRoleId === roleId;
    deliveryInFlight.current = true;
    setSubmittingDelivery(true);
    setStatus("");
    setHint("");
    try {
      // Explicit, enabled authorization directives keep their existing trusted entry.
      const marked = parseDirectiveMarker(rawDraft) !== undefined;
      if (marked) await useDirectiveStore.getState().ensureInitialRead(projectRoot);
      if (!sameView() || el.value !== rawDraft) return;
      const directive = marked && useDirectiveStore.getState().directivesEnabled === true;
      if (directive ? !bridge?.sendSession : !bridge?.directDeliveryStart) {
        setStatus(t("ui.composer.sendChannelUnavailable"));
        return;
      }

      const draft = draftFor(key);
      const sent = attachmentsRef.current.slice();
      const attachmentIds = sent.map((attachment) => attachment.id).join(",");
      const prior = draft.deliveryRequest;
      const requestId = !directive && prior?.text === rawDraft && prior.attachmentIds === attachmentIds ? prior.id : uuid();
      const images = sent.map((attachment) => ({
        type: "image" as const,
        data: attachment.dataBase64,
        mimeType: attachment.mime,
      }));
      let delivery: DirectDeliveryView | undefined;
      if (directive && bridge?.sendSession) {
        const res = resultRecord(await bridge.sendSession(rawDraft, images, { projectRoot, roleId, runtime }, {
          clientMessageId: requestId,
        }));
        const receipt = resultRecord(res.directive);
        if (typeof receipt.id !== "string" || !receipt.id) {
          if (sameView()) setStatus(typeof res.error === "string" ? res.error :
            t(res.directiveCancelled === true ? "ui.directive.error.cancelled" : "ui.directive.error.writeFailed"));
          return;
        }
        if (sameProject()) void useDirectiveStore.getState().refresh();
      } else if (bridge?.directDeliveryStart) {
        draft.deliveryRequest = { id: requestId, text: rawDraft, attachmentIds };
        const result = await bridge.directDeliveryStart({
          projectRoot, runtime, requestId, requirement: rawDraft, ...(images.length ? { images } : {}),
        });
        if (!result.ok || !result.value) {
          if (sameView()) setStatus(t("ui.composer.sendFailedPrefix") + (result.ok ? t("ui.composer.sendFailed") : result.message));
          return;
        }
        delivery = result.value;
      }

      releaseAttachments(sent);
      if (!sameProject()) return;
      const sentIds = new Set(sent.map((attachment) => attachment.id));
      const remaining = (sameView() ? attachmentsRef.current : draft.attachments)
        .filter((attachment) => !sentIds.has(attachment.id));
      draft.text = "";
      draft.attachments = remaining;
      delete draft.deliveryRequest;
      if (sameView()) {
        el.value = "";
        applyAttachments(remaining);
        grow();
        if (delivery) setStatus(t("ui.directDelivery.inputAccepted"));
      }
      if (delivery && useUiStore.getState().runtime === delivery.runtime) {
        for (const input of delivery.inputs ?? [{ id: requestId, text: rawDraft }]) {
          appendLocalUser(roleId, input.text, input.id);
        }
        setDeliverySummary(delivery.summary ?? "");
      }
    } catch (error) {
      if (sameView()) setStatus(t("ui.composer.sendExceptionPrefix") + String(error));
      reportRendererDiagnostic("renderer.event-error", { errorType: "send", errorMessage: String(error) });
    } finally {
      deliveryInFlight.current = false;
      setSubmittingDelivery(false);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    const native = event.nativeEvent;
    if (composingRef.current || native.isComposing || native.keyCode === 229) {
      return;
    }
    event.preventDefault();
    if (!(textareaRef.current?.value || "").trim()) return;
    void send();
  };

  const halt = async () => {
    const roleId = selectedRoleId;
    if (!roleId || halting) return;
    const target = { projectRoot, roleId, runtime };
    setHalting(true);
    let res: Record<string, unknown> = {};
    try {
      if (!bridge?.abortSession) {
        appendSystemRow(roleId, "sys-call", t("shared.common.stopUnsupportedPeriod"));
        setHalting(false);
        return;
      }
      res = resultRecord(await bridge.abortSession(target));
    } catch (error) {
      appendSystemRow(roleId, "sys-call", t("ui.composer.stopFailedPrefix") + String(error));
      setHalting(false);
      return;
    }
    if (res.ok === true) {
      appendSystemRow(
        roleId,
        "sys-call",
        t("ui.composer.stopRequested"),
      );
    } else if (res.supported !== true) {
      appendSystemRow(roleId, "sys-call", t("shared.common.stopUnsupportedPeriod"));
    } else {
      appendSystemRow(
        roleId,
        "sys-call",
        t("ui.composer.stopFailedPrefix") +
          (typeof res.error === "string" && res.error
            ? res.error
            : t("shared.common.unknownReason")),
      );
    }
    setHalting(false);
  };

  const makeAttachment = (
    image: Record<string, unknown>,
    dataBase64: string,
    previewUrl: string,
    revoke: boolean,
  ): Attachment | null => {
    if (!dataBase64) return null;
    return {
      id: "att-" + ++attachSeq,
      key: "att-" + attachSeq,
      name: typeof image.name === "string" ? image.name : t("ui.composer.imageFallbackName"),
      mime: typeof image.mime === "string" ? image.mime : "image/png",
      size: typeof image.size === "number" ? image.size : 0,
      dataBase64,
      previewUrl,
      revoke,
    };
  };

  const pickImage = async () => {
    if (!customerEntry || deliveryInFlight.current) return;
    const requestRole = selectedRoleId;
    const requestKey = requestRole ? draftKey(runtime, requestRole) : "";
    if (!bridge?.pickImage) {
      setStatus(t("ui.composer.pickChannelUnavailable"));
      return;
    }
    try {
      const result = resultRecord(await bridge.pickImage());
      if (result.ok === true && result.image && typeof result.image === "object") {
        const image = result.image as Record<string, unknown>;
        const dataBase64 = typeof image.dataBase64 === "string" ? image.dataBase64 : "";
        if (!dataBase64) {
          setStatus(t("ui.composer.pickFailedNoData"));
          return;
        }
        const mime = typeof image.mime === "string" ? image.mime : "image/png";
        const attachment = makeAttachment(
          image,
          dataBase64,
          "data:" + mime + ";base64," + dataBase64,
          false,
        );
        if (attachment && requestKey) addAttachmentForRole(requestKey, attachment);
        if (requestKey && requestKey === currentKeyRef.current) setStatus("");
      } else if (result.cancelled === true) {
        setStatus("");
      } else {
        setStatus(
          t("ui.composer.pickFailedPrefix") +
            (typeof result.error === "string"
              ? result.error
              : t("shared.common.unknownReason")),
        );
      }
    } catch (error) {
      setStatus(t("ui.composer.pickFailedPrefix") + String(error));
    }
  };

  const attachBrowserFile = async (file: File) => {
    if (!customerEntry || deliveryInFlight.current) return;
    const requestRole = selectedRoleId;
    const requestKey = requestRole ? draftKey(runtime, requestRole) : "";
    const problem = clientImageProblem(file as ImageFileLike, locale);
    if (problem) {
      setStatus(problem);
      setHint(problem);
      return;
    }
    let dataBase64 = "";
    try {
      dataBase64 = await readFileBase64(file, t("ui.composer.readFileFailed"));
    } catch (error) {
      setStatus(t("ui.composer.readImageFailedPrefix") + String(error));
      return;
    }
    if (!bridge?.attachImage) {
      setStatus(t("ui.composer.attachValidationUnavailable"));
      return;
    }
    let result: Record<string, unknown> = {};
    try {
      result = resultRecord(
        await bridge.attachImage({
          name: file.name || t("ui.composer.pastedImage"),
          mime: file.type || "",
          dataBase64,
        }),
      );
    } catch (error) {
      setStatus(t("ui.composer.imageValidationFailedPrefix") + String(error));
      return;
    }
    if (result.ok !== true || !result.image || typeof result.image !== "object") {
      setStatus(
        typeof result.error === "string" && result.error
          ? result.error
          : t("ui.composer.imageValidationFailed"),
      );
      return;
    }
    const image = result.image as Record<string, unknown>;
    // 生产 CSP 为 `img-src 'self' data:`：缩略图一律用 data URL（不使用 blob:，避免 CSP 违规）。
    const mime = typeof image.mime === "string" ? image.mime : "image/png";
    const previewUrl = "data:" + mime + ";base64," + dataBase64;
    const attachment = makeAttachment(image, dataBase64, previewUrl, false);
    if (attachment && requestKey) addAttachmentForRole(requestKey, attachment);
    if (requestKey && requestKey === currentKeyRef.current) {
      setStatus("");
      setHint("");
    }
  };

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const data = event.clipboardData;
    if (!data || !data.items) return;
    const files: File[] = [];
    for (let index = 0; index < data.items.length; index += 1) {
      const item = data.items[index];
      if (item.kind === "file" && item.type && item.type.indexOf("image/") === 0) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return; // 无图：走默认粘贴（文字）
    event.preventDefault();
    files.forEach((file) => void attachBrowserFile(file));
  };

  const onDropFiles = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.currentTarget.classList.remove("is-dropping");
    const files = event.dataTransfer?.files;
    if (!files) return;
    Array.from(files).forEach((file) => {
      if (String(file.type || "").indexOf("image/") === 0) {
        void attachBrowserFile(file);
      } else {
        setStatus(t("ui.composer.imageOnly"));
      }
    });
  };

  const removeAttachment = (key: string) => {
    if (deliveryInFlight.current) return;
    const target = attachmentsRef.current.find((item) => item.key === key);
    if (target) releaseAttachments([target]);
    applyAttachments(attachmentsRef.current.filter((item) => item.key !== key));
  };

  const onJudgeToggle = (group: JudgeGroup) => {
    return (event: React.ChangeEvent<HTMLInputElement>) => {
      void setJudgeEnabled(group, event.target.checked === true);
    };
  };

  const approvalStatus = judge.approval.error || approvalView.note || "";
  const approvalStatusIsNote =
    !judge.approval.error && approvalView.note !== "";
  const composerStatus = customerEntry
    ? status || (submittingDelivery ? t("ui.directDelivery.submitting") : deliverySummary ||
      (projectRoot && !canSend ? t("ui.directDelivery.unavailable") : ""))
    : "";

  return (
    <div className="composer workbench-composer" data-readonly={!customerEntry || undefined}>
      <div
        id="attach-row"
        className="attach-row"
        hidden={attachments.length === 0}
      >
        {attachments.map((attachment) => (
          <span
            className="attach-chip"
            key={attachment.id}
            data-key={attachment.key}
            title={attachmentTitle(attachment.name, attachment.size)}
          >
            <img alt="" src={attachment.previewUrl} />
            <button
              className="attach-rm"
              type="button"
              data-key={attachment.key}
            disabled={submittingDelivery}
              title={t("ui.composer.removeImage")}
              aria-label={t("ui.composer.removeImage")}
              onClick={() => removeAttachment(attachment.key)}
            >
              <X size={12} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>

      <div
        id="composer-capsule"
        className="capsule"
        onDragEnter={(event) => {
          event.preventDefault();
          event.currentTarget.classList.add("is-dropping");
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.currentTarget.classList.add("is-dropping");
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          event.currentTarget.classList.remove("is-dropping");
        }}
        onDrop={onDropFiles}
      >
        <Textarea
          id="inp-message"
          disabled={!customerEntry}
          readOnly={submittingDelivery}
          title={!customerEntry ? t("ui.composer.customerEntryChiefOnly") : undefined}
          ref={textareaRef}
          rows={1}
          defaultValue=""
          placeholder={
            !customerEntry ? t("ui.composer.customerEntryChiefOnly") : role
              ? t("ui.composer.placeholderToRole", { role: selectedRoleName })
              : t("ui.composer.placeholderSelectRole")
          }
          aria-label={t("ui.composer.ariaMessage")}
          spellCheck={false}
          className="min-h-7 max-h-40 resize-none rounded-none border-0 bg-transparent p-0 text-sm leading-[22px] shadow-none focus-visible:border-0 focus-visible:outline-none dark:bg-transparent"
          onInput={grow}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />

        <div className="composer-bottom">
          <div className="composer-trust-line">
            <span className="composer-trust-title">
              {t("ui.composer.trustGroupTitle")}
            </span>
            <span
              id="judge-switch-hint"
              className="composer-trust-hint"
              title={t("ui.decisionDialog.switchHint")}
            >
              {t("ui.decisionDialog.switchHint")}
            </span>
          </div>
          <div className="composer-controls">
          <button
            id="btn-attach-image"
            className="cap-icon"
            type="button"
            title={
              bridge?.pickImage
                ? t("ui.composer.addImage")
                : t("ui.composer.addImageUnavailable")
            }
            aria-label={t("ui.composer.ariaAddImage")}
            disabled={!customerEntry || !bridge?.pickImage || submittingDelivery}
            onClick={() => void pickImage()}
          >
            <ImagePlus size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>

          <button
            id="btn-directive-panel"
            className="cap-icon"
            type="button"
            title={directivePanelTitle}
            aria-label={t("ui.directive.panel.title")}
            disabled={!directivesEnabled}
            onClick={() => openDirectivePanel()}
          >
            <ScrollText size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>

          <div
            className="composer-trust"
            role="group"
            aria-label={t("ui.composer.trustGroupTitle")}
          >
            <label
              className={
                "composer-auto-approve" +
                (approvalView.enabled ? " is-on" : "") +
                (!approvalView.available ? " is-unsupported" : "")
              }
              data-trust="approval"
              title={approvalView.title}
            >
              <ShieldCheck
                className="trust-icon"
                size={13}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <input
                type="checkbox"
                id="auto-approve-toggle"
                checked={approvalView.checked}
                disabled={approvalView.disabled}
                aria-label={t("ui.judge.shellOff")}
                onChange={onJudgeToggle(JUDGE_GROUP_APPROVAL)}
              />
              <span id="auto-approve-label">{approvalView.label}</span>
              <span className="composer-label-short" aria-hidden="true">{t("ui.judge.shellShort")}</span>
            </label>
            <span
              id="auto-approve-status"
              className={
                "composer-judge-status" + (approvalStatusIsNote ? " is-note" : "")
              }
              role="status"
              aria-live="polite"
              hidden={approvalStatus === ""}
            >
              {approvalStatus}
            </span>

          </div>

          <span id="composer-scope" className="composer-scope">
            {roleName} / {runtimeLabel}
          </span>
          {canSend ? (
            <span className="composer-keyboard">
              <span className="composer-keyboard-full">{t("ui.composer.enterHint")}</span>
              <span className="composer-keyboard-compact">{t("ui.composer.sendWithEnter")}</span>
            </span>
          ) : null}

          <div className="composer-actions">
            <Button
              id="btn-halt"
              variant="destructive"
              size="icon-sm"
              className="danger-ghost"
              type="button"
              hidden={!busy}
              disabled={halting}
              title={t("shared.common.stopTurn")}
              aria-label={t("shared.common.stopTurn")}
              onClick={() => void halt()}
            >
              <Square size={14} strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </div>
          </div>
        </div>
      </div>

      <div
        id="shell-judge-warning"
        className="judge-warning"
        role="status"
        aria-live="polite"
        hidden={!warning.visible}
      >
        <div id="shell-judge-warning-text" className="judge-warning-text">
          {warningLines.map((line, index) => (
            <p key={index} className={line.strong ? "jw-strong" : undefined}>
              {line.text}
            </p>
          ))}
        </div>
        <button
          id="shell-judge-warning-close"
          className="judge-warning-close"
          type="button"
          title={t("ui.composer.dismissHint")}
          aria-label={t("ui.judge.warningClose")}
          onClick={acknowledgeWarning}
        >
          {t("ui.judge.warningClose")}
        </button>
      </div>

      <div className="compose-note" data-feedback={!!composerStatus || undefined}>
        <span id="composer-demo-status" role="status" aria-live="polite">
          {composerStatus}
        </span>
        <span id="runtime-note" className="runtime-note">
          {t("ui.composer.writeBoundaryNote")}
        </span>
      </div>

      <DirectiveDialog />
      <DirectivePanel roleId={selectedRoleId} runtime={runtime} />
    </div>
  );
}
