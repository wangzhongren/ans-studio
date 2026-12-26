import { useChatStore } from "@/chat/chat-store";
import { judgeToggleView, JUDGE_GROUP_DECISION } from "@/chat/judge";
import { RUNTIME_LABELS, runtimeLabel } from "@/chat/runtime-config";
import { Button } from "@/components/ui/button";
import { useLocaleState, useT } from "@/i18n";
import messages from "@/i18n/delegation.json";
import { getDesktopBridge, type DirectDeliveryApproval, type DirectDeliveryView } from "@/lib/platform";
import { useConfirmStore } from "@/stores/confirm-store";

type Failure = DirectDeliveryView["modelFailure"];

function displayable(fact: Failure) {
  if (!fact || typeof fact !== "object") return false;
  const { version, category, status, attempts, replaySafe, at, stopReason, runtime, stage, role, next } = fact;
  const labels = messages["zh-CN"];
  return version === 1 && Number.isSafeInteger(attempts) && attempts > 0 && typeof replaySafe === "boolean"
    && (status === undefined || Number.isInteger(status) && status >= 100 && status <= 599)
    && Number.isSafeInteger(at) && at > 0 && Number.isFinite(new Date(at).getTime())
    && typeof category === "string" && Object.hasOwn(labels.cause, category)
    && typeof stopReason === "string" && Object.hasOwn(labels.stop, stopReason)
    && typeof runtime === "string" && Object.hasOwn(RUNTIME_LABELS, runtime)
    && typeof stage === "string" && Object.hasOwn(labels.stage, stage)
    && typeof role === "string" && Object.hasOwn(labels.role, role)
    && typeof next === "string" && Object.hasOwn(labels.next, next);
}

// The last failure can outlive the card. It is a history entry, never a grant to act.
export function ModelFailureNotice({ delivery }: { delivery: DirectDeliveryView }) {
  const t = useT();
  const locale = useLocaleState((state) => state.locale);
  const copy = messages[locale];
  const fact = delivery.modelFailure;
  if (!fact || !displayable(fact)) return null;
  const { category, status, attempts, replaySafe, at, stopReason, runtime, stage, role, next } = fact;
  const time = new Date(at);
  const step = next === "decision" && !delivery.approval?.delegation ? "inspect" : next;
  return (
    <div className="delegation-notice" role="status" data-model-failure>
      <p><strong>{copy.lastFailure}</strong> · {copy.cause[category]}{status ? " · HTTP " + status : null}</p>
      <p>{stopReason === "recovered" && step === "recovered" ? null : copy.stop[stopReason] + " "}{copy.next[step]}</p>
      <p>{delivery.flowVersion === "two-roles" && role === "convener" ? t("ui.directDelivery.execution") : copy.role[role]} · {copy.stage[stage]} · {runtimeLabel(runtime, locale)} · {copy.attempts} {attempts}
        {" · "}{replaySafe ? copy.safe : copy.unsafe} · <time dateTime={time.toISOString()}>{time.toLocaleString(locale)}</time></p>
    </div>
  );
}

export function DelegationNotice({ approval, modelFailure, onRetry, disabled }: {
  approval: DirectDeliveryApproval;
  modelFailure?: Failure;
  onRetry?: () => void;
  disabled?: boolean;
}) {
  const locale = useLocaleState((state) => state.locale);
  const decision = useConfirmStore((state) => state.judge.decision);
  const singleDisabled = useChatStore((state) => state.governanceModel === "single");
  const copy = messages[locale];
  const { delegation, options } = approval;
  if (!delegation || !Object.hasOwn(copy.reasons, delegation.reason)) return null;
  const { reason, field } = delegation;
  const handoff = reason === "manual" ? delegation.handoff : undefined;
  const legacy = reason === "manual" && handoff === undefined;
  const retryable = legacy || reason === "invalid-format" || reason === "model-error" || reason === "write-failed";
  const toggle = judgeToggleView(JUDGE_GROUP_DECISION, decision.available && decision.revision !== null,
    decision.enabled, decision.busy, { singleDisabled }, locale);
  const legacyFailure = reason === "model-error" && (modelFailure?.stage !== "delegation" || !displayable(modelFailure));
  const canRetry = retryable && (delegation.retryable === undefined || delegation.retryable === true)
    && (!modelFailure || displayable(modelFailure) && modelFailure.next !== "storage" && modelFailure.stopReason !== "storage")
    && toggle.checked && !toggle.disabled && !!getDesktopBridge()?.directDeliveryDecide;

  return (
    <div className="delegation-notice" role="status">
      <p>{legacy ? copy.legacy : copy.reasons[reason]}{reason === "invalid-format" && field && Object.hasOwn(copy.fields, field)
        ? " " + copy.fields[field] : null}</p>
      {legacyFailure ? <p>{copy.legacyFailure}</p> : null}
      {handoff && <dl className="delegation-handoff">
        <dt>{copy.handoff.reason}</dt><dd>{handoff.reason}</dd>
        <dt>{copy.handoff.evidence}</dt><dd>{handoff.evidence}</dd>
        <dt>{copy.handoff.authority}</dt><dd>{handoff.authority}</dd>
      </dl>}
      {!onRetry && options.length > 0 ? <div>
        <span>{copy.options}</span>
        <ul>{options.map((option) => (
          <li key={option.id}><span>{option.label}</span>{option.requiresDetail ? copy.required : null}</li>
        ))}</ul>
      </div> : null}
      {canRetry && (onRetry
        ? <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRetry}>
            {legacy ? copy.reconsider : copy.retry}
          </Button>
        : <p>{legacy ? copy.reconsiderHint : copy.retryHint}</p>)}
    </div>
  );
}
