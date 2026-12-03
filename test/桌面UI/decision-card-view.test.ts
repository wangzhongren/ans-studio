// test/桌面UI/decision-card-view.test.ts
// E 批：decision 卡在独立对话框中的视图（标题/选项/推荐/来源），不再投到聊天流。

import assert from "node:assert/strict";
import { test } from "node:test";

import { decisionView, proposalDecisionPayload, updateProposalAnswer } from "../../app/renderer/src/chat/decision-dialog.ts";

const payload = {
  id: "op-1",
  roleId: "rapporteur",
  request: {
    kind: "choice",
    title: "是否接受提案？",
    cardKind: "proposal",
    options: [
      { id: "accept", label: "接受" },
      { id: "revise", label: "修改" },
    ],
  },
};

test("decision 卡视图：标题/来源/选项逐项可见；无推荐项时不伪造", () => {
  const view = decisionView(payload);
  assert.equal(view.title, "是否接受提案？");
  assert.equal(view.sourceRoleId, "rapporteur");
  assert.equal(view.cardKind, "proposal");
  assert.deepEqual(view.options.map((option) => option.id), ["accept", "revise"]);
  assert.equal(view.recommendedId, null);
  assert.equal(view.answerable, true);
  assert.equal(view.proposalQuestions, undefined);
});

test("唯一推荐项进入 recommendedId，但不自动提交", () => {
  const view = decisionView({
    ...payload,
    request: { ...payload.request, options: [{ id: "a", label: "A" }, { id: "b", label: "B", recommended: true }] },
  });
  assert.equal(view.recommendedId, "b");
});

test("execution contract accepts only the fixed app-owned single decision or revision feedback", () => {
  const request = {
    kind: "choice", cardKind: "execution-contract", application: true, sourceRoleId: "application",
    title: "Sign the execution contract", preview: "The approved source snapshot belongs to the application.",
    options: [
      { id: "approve-execution-contract", label: "Approve", recommended: true },
      { id: "revise-execution-contract", label: "Return for revision" },
      { id: "reject-execution-contract", label: "Reject" },
    ],
  };
  const valid = decisionView({ ...payload, request });
  assert.equal(valid.executionContract, true);
  assert.equal(valid.freeReply, true);
  assert.equal(valid.answerable, true);
  assert.equal(valid.recommendedId, null);
  assert.equal(valid.options.some((option) => option.recommended), false);
  assert.deepEqual(valid.options.map(({ id }) => id), request.options.map(({ id }) => id));
  assert.equal(valid.preview, request.preview);
  for (const difference of [
    { application: false },
    { sourceRoleId: "chief" },
    { multiple: true },
    { kind: "confirm" },
    { options: request.options.slice(0, 2) },
    { options: [request.options[0], request.options[0], request.options[2]] },
  ]) {
    const rejected = decisionView({ ...payload, request: { ...request, ...difference } });
    assert.equal(rejected.executionContract, false);
    assert.equal(rejected.freeReply, false);
    assert.equal(rejected.answerable, false);
    assert.deepEqual(rejected.options, []);
  }
});

test("a reply-enabled blocked scope card hides its transport option and remains answerable without shortcuts", () => {
  const reply = { id: "reply-text", label: "Reply transport", recommended: true };
  const shortcut = { id: "wait", label: "Wait" };
  const request = {
    kind: "choice", cardKind: "workflow-blocked-scope", application: true,
    title: "Resolve a blocked workflow", options: [shortcut, reply],
  };
  const view = decisionView({ ...payload, request });
  assert.equal(view.freeReply, true);
  assert.deepEqual(view.options.map(option => option.id), [shortcut.id]);
  assert.equal(view.recommendedId, null);

  const onlyReply = decisionView({ ...payload, request: { ...request, options: [reply] } });
  assert.equal(onlyReply.freeReply, true);
  assert.equal(onlyReply.answerable, true);
  assert.deepEqual(onlyReply.options, []);

  const malformed = decisionView({ ...payload, request: { ...request, options: [reply, reply] } });
  assert.equal(malformed.freeReply, false);
  assert.equal(malformed.answerable, false);
  assert.deepEqual(malformed.options, []);

  for (const legacy of [
    { ...request, options: [{ id: "stop", label: "Stop" }] },
    { ...request, options: [{ id: "authorize", label: "Authorize B2 evidence" }] },
    { ...request, application: false, options: [reply] },
    { ...request, cardKind: "proposal", options: [reply] },
    { ...request, kind: "confirm", options: [reply] },
  ]) {
    const oldView = decisionView({ ...payload, request: legacy });
    assert.equal(oldView.freeReply, false);
    assert.deepEqual(oldView.options.map(option => option.id), legacy.options.map(option => option.id));
  }
});

test("an application revision card offers a distinct correction while keeping its approval choices", () => {
  const approve = { id: "approve-document-revision", label: "批准" };
  const reject = { id: "reject-document-revision", label: "拒绝" };
  const correction = { id: "reply-text", label: "退回并附纠正", description: "请注明条目与原因" };
  const withdraw = { id: "withdraw-document-revision", label: "撤回草案并继续" };
  const request = {
    kind: "choice", cardKind: "document-revision", application: true, sourceRoleId: "application",
    title: "审批正式修订", options: [approve, reject, correction],
  };
  const view = decisionView({ ...payload, request });
  assert.equal(view.freeReply, true);
  assert.deepEqual(view.correctionReply, { ...correction, recommended: false });
  assert.deepEqual(view.options.map(option => option.id), [approve.id, reject.id]);
  assert.equal(view.answerable, true);
  assert.equal(view.recommendedId, null);

  const withdrawOptions = [approve, reject, correction, withdraw];
  const withdrawView = decisionView({ ...payload, request: { ...request, options: withdrawOptions } });
  assert.equal(withdrawView.freeReply, true);
  assert.deepEqual(withdrawView.correctionReply, view.correctionReply);
  assert.deepEqual(withdrawView.options, [...view.options, { ...withdraw, recommended: false }]);
  assert.equal(withdrawView.answerable, true);
  assert.equal(withdrawView.recommendedId, null);

  for (const overrides of [
    { application: false },
    { sourceRoleId: "rapporteur" },
    { multiple: true },
    { options: [approve, reject] },
    { options: [approve, reject, correction, correction] },
    { options: [approve, approve, correction] },
    { options: [approve, reject, correction, { id: "unknown", label: withdraw.label }] },
    { options: [approve, correction, withdraw, withdraw] },
    { options: [...withdrawOptions, null] },
    { options: withdrawOptions, application: false },
    { options: withdrawOptions, sourceRoleId: "rapporteur" },
    { options: withdrawOptions, multiple: true },
  ]) {
    const other = decisionView({ ...payload, request: { ...request, ...overrides } });
    assert.equal(other.freeReply, false);
    assert.equal(other.correctionReply, undefined);
    assert.ok(other.options.every(option => option.id !== correction.id));
  }
});

const proposalQuestions = Array.from({ length: 13 }, (_, index) => ({
  id: `question-${index}`,
  label: `Question ${index + 1}`,
  required: index < 12,
  optionIds: Array.from({ length: 4 }, (_, choice) =>
    `answer-${(index * 4 + choice).toString(16).padStart(32, "0")}`),
}));
const groupedRequest = {
  ...payload.request,
  application: true,
  multiple: true,
  options: [
    ...payload.request.options,
    { id: "reject", label: "拒绝" },
    ...proposalQuestions.flatMap(question => question.optionIds.map((id, index) => ({ id, label: `Option ${index + 1}` }))),
  ],
  proposalQuestions,
};

test("A6 groups thirteen questions with independent choices and canonical one-time approval", () => {
  const view = decisionView({ ...payload, request: groupedRequest });
  const proposal = view.proposalQuestions;
  assert.ok(proposal);
  assert.deepEqual(proposal.questions.map(question => question.options.length), Array(13).fill(4));
  const [first, second] = proposal.questions;
  const optional = proposal.questions[12]!;
  assert.ok(first && second);
  const secondAnswer = second.options[0]!.id;
  const firstInitial = first.options[0]!.id;
  const firstChanged = first.options[2]!.id;
  const optionalAnswer = optional.options[1]!.id;
  let selection = updateProposalAnswer(second, [], secondAnswer);
  selection = updateProposalAnswer(first, selection, firstInitial);
  selection = updateProposalAnswer(first, selection, firstChanged);
  assert.deepEqual(selection, [secondAnswer, firstChanged]);
  assert.deepEqual(updateProposalAnswer(first, selection, null), selection);
  assert.deepEqual(updateProposalAnswer(first, selection, optionalAnswer), selection);
  selection = updateProposalAnswer(optional, selection, optionalAnswer);
  assert.equal(selection.includes(optionalAnswer), true);
  selection = updateProposalAnswer(optional, selection, null);
  assert.equal(selection.includes(optionalAnswer), false);
  assert.equal(proposalDecisionPayload(proposal, "accept", selection), null);

  const remaining = proposal.questions.slice(2, 12).map(question => question.options[3]!.id);
  assert.equal(proposalDecisionPayload(proposal, "accept", [...selection, ...remaining, firstInitial]), null);
  assert.deepEqual(proposalDecisionPayload(proposal, "accept", [...remaining.toReversed(), ...selection]), {
    kind: "choice", selected: ["accept", firstChanged, secondAnswer, ...remaining],
  });
  for (const action of ["revise", "reject"] as const) {
    assert.deepEqual(proposalDecisionPayload(proposal, action, selection), { kind: "choice", selected: [action] });
  }
});

test("A6 invalid group metadata cannot become an approval via flat options", () => {
  const [first, ...others] = proposalQuestions;
  assert.ok(first);
  for (const overrides of [
    { proposalQuestions: undefined },
    { proposalQuestions: [] },
    { multiple: false },
    { application: false },
    { cardKind: "appointment" },
    { options: [...groupedRequest.options, groupedRequest.options[0]] },
    { proposalQuestions: [{ ...first, optionIds: [...first.optionIds, "accept"] }, ...others] },
    { proposalQuestions: [{ ...first, optionIds: ["revise"] }, ...others] },
    { proposalQuestions: [{ ...first, optionIds: [others[0]!.optionIds[0]] }, ...others] },
    { proposalQuestions: [{ ...first, required: "yes" }, ...others] },
    { proposalQuestions: [{ ...first, id: others[0]!.id }, ...others] },
    { proposalQuestions: [{ ...first, optionIds: first.optionIds.slice(1) }, ...others] },
  ]) {
    const view = decisionView({ ...payload, request: { ...groupedRequest, ...overrides } });
    assert.equal(view.proposalQuestions, null);
    assert.equal(view.answerable, false);
  }
});
