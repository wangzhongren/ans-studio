import { useChatStore } from "@/chat/chat-store";
import { judgeToggleView, JUDGE_GROUP_DECISION } from "@/chat/judge";
import { Button } from "@/components/ui/button";
import { useLocaleState } from "@/i18n";
import messages from "@/i18n/delegation.json";
import { getDesktopBridge, type DirectDeliveryApproval } from "@/lib/platform";
import { useConfirmStore } from "@/stores/confirm-store";

export function DelegationNotice({ approval, onRetry, disabled }: {
  approval: DirectDeliveryApproval;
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
  const canRetry = retryable && toggle.checked && !toggle.disabled && !!getDesktopBridge()?.directDeliveryDecide;

  return (
    <div className="delegation-notice" role="status">
      <p>{legacy ? copy.legacy : copy.reasons[reason]}{reason === "invalid-format" && field && Object.hasOwn(copy.fields, field)
        ? " " + copy.fields[field] : null}</p>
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
