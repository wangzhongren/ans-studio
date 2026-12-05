import { Fragment } from "react";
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
  const outcomes = replies ?? deliveryOutcomeReplies(delivery, history || stale);
  const initialOutcomes = outcomes.filter((reply) => reply.revisionInputId === undefined);
  const lastChangeByInput = new Map<string, number>();
  changes.forEach((message, index) => {
    const inputId = message.inputId ?? (message.kind === "input" ? message.id : undefined);
    if (inputId !== undefined) lastChangeByInput.set(inputId, index);
  });
  const outcomesByChange = new Map<number, typeof outcomes>();
  const unassigned: typeof outcomes = [];
  for (const reply of outcomes) {
    if (reply.revisionInputId === undefined) continue;
    const index = reply.revisionInputId === null ? undefined : lastChangeByInput.get(reply.revisionInputId);
    if (index === undefined) {
      unassigned.push(reply);
      continue;
    }
    const group = outcomesByChange.get(index) ?? [];
    group.push(reply);
    outcomesByChange.set(index, group);
  }
  // Leave the recorded Planning messages in sequence, including queued inputs and clarification exchanges.
  let nextChange = 0;
  const changeTurns = changes.flatMap((message, index) => {
    const group = outcomesByChange.get(index);
    if (!group) return [];
    const messages = changes.slice(nextChange, index + 1);
    nextChange = index + 1;
    return <Fragment key={message.id}>
      <PlanningDeliveryChanges messages={messages} historical={history} />
      <DeliveryOutcomeMessages replies={group} revisionInputId={group[0]?.revisionInputId ?? undefined} />
    </Fragment>;
  });
  const hasInitialProjection = delivery.chatInitialPlanning !== undefined;
  const initialPlanning = hasInitialProjection ? delivery.chatInitialPlanning : delivery.planning;
  const replanning = !history && hasInitialProjection && delivery.planning?.status !== "complete" ? delivery.planning : undefined;
  const historicalLayout = history && !hasInitialProjection && outcomesByChange.size === 0;
  const planningActive = !history && delivery.rolesActivity?.planning === true;
  const initialMessages = <DeliveryOutcomeMessages replies={initialOutcomes} />;

  return (
    <div className="planning-delivery-turn" data-delivery-turn={delivery.id} data-historical-delivery={history || undefined}>
      {userMessages.map((input) => {
        const row: ChatRow = { kind: "user", id: input.id, height: 0, data: { text: input.text }, replay: history };
        return <div className="chat-row" data-row-kind="user" data-delivery-input={input.id} key={input.id}>
          <ChatRowView row={row} roleId="chief" dataVersion={row.data} />
        </div>;
      })}
      {initialPlanning ? <PlanningDeliveryReply deliveryId={delivery.id} planning={initialPlanning}
        planningActive={planningActive && !hasInitialProjection} historical={history || hasInitialProjection}
        stale={stale} animateReceipt={animateReceipt && !hasInitialProjection} /> : null}
      {!historicalLayout ? initialMessages : null}
      {changeTurns}
      <PlanningDeliveryChanges messages={changes.slice(nextChange)} historical={history} />
      {historicalLayout ? initialMessages : null}
      <DeliveryOutcomeMessages replies={unassigned} />
      {replanning ? <PlanningDeliveryReply deliveryId={delivery.id} planning={replanning}
        planningActive={planningActive} stale={stale} animateReceipt={false} /> : null}
      {history ? null : <PlanningDeliveryStatus delivery={delivery} stale={stale} animateReceipt={animateReceipt} />}
    </div>
  );
}
