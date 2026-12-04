import { ChatRowView } from "@/chat/ChatRow";
import { DeliveryOutcomeMessages, deliveryOutcomeReplies } from "@/chat/DeliveryOutcomeMessages";
import { PlanningDeliveryChanges } from "@/chat/PlanningDeliveryChanges";
import { PlanningDeliveryReply } from "@/chat/PlanningDeliveryReply";
import { PlanningDeliveryStatus } from "@/chat/PlanningDeliveryActivity";
import type { ChatRow } from "@/chat/types";
import type { DirectDeliveryView } from "@/lib/platform";

export function PlanningDeliveryTurn({ delivery, history = false, stale = false, animateReceipt = false, replies }: {
  delivery: DirectDeliveryView;
  history?: boolean;
  stale?: boolean;
  animateReceipt?: boolean;
  replies?: ReturnType<typeof deliveryOutcomeReplies>;
}) {
  const changes = delivery.changeMessages?.filter((message) => message.kind !== "notice") ?? [];
  // Both projections can contain the same follow-up. The change log owns its position in the round.
  const shownAsChange = new Set(changes.filter((message) => message.kind === "input")
    .flatMap((message) => message.inputId ? [message.id, message.inputId] : [message.id]));
  const inputs = delivery.inputs?.length ? delivery.inputs : [{ id: `${delivery.id}:requirement`, text: delivery.requirement }];
  const seen = new Set(shownAsChange);
  const userMessages = inputs.filter((input) => {
    if (seen.has(input.id)) return false;
    seen.add(input.id);
    return true;
  });
  const outcomes = <DeliveryOutcomeMessages replies={replies ?? deliveryOutcomeReplies(delivery, history || stale)} />;

  return (
    <div className="planning-delivery-turn" data-delivery-turn={delivery.id} data-historical-delivery={history || undefined}>
      {userMessages.map((input) => {
        const row: ChatRow = { kind: "user", id: input.id, height: 0, data: { text: input.text }, replay: history };
        return <div className="chat-row" data-row-kind="user" data-delivery-input={input.id} key={input.id}>
          <ChatRowView row={row} roleId="chief" dataVersion={row.data} />
        </div>;
      })}
      {delivery.planning ? <PlanningDeliveryReply deliveryId={delivery.id} planning={delivery.planning}
        planningActive={!history && delivery.rolesActivity?.planning === true} historical={history}
        stale={stale} animateReceipt={animateReceipt} /> : null}
      {history ? null : outcomes}
      {changes.length ? <PlanningDeliveryChanges messages={changes} historical={history} /> : null}
      {history ? outcomes : <PlanningDeliveryStatus delivery={delivery} stale={stale} animateReceipt={animateReceipt} />}
    </div>
  );
}
