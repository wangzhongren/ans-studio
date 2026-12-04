---
id: delegated-assignment-format-recovery
type: fix
created: 2026-12-03
updated: 2026-12-03
status: implemented-unverified
related: []
---

# 派工回执格式失败后的代决策恢复

《余烬迷城》的契约修订获批后，执行角色连续四次提交了未通过校验的派工回执。任务落入人工待办。已开启的「替我决策」无法处理这张卡，因此三个可派工单没有启动。

应用收到的当前批次只有 core-rules-map、combat-enemies 和 ui-input-render。修订说明还提到了依赖这批工单的 integrate-complete-run。执行提示没有区分当前批次和后续任务。格式纠正次数耗尽后，应用也没有把原工单的重试选项交给「规划」。

修复范围限桌面直交派工。应用会在回执提示末尾列出当前工单 ID 和正确的 JSON 形状，在已有待办中补上当前批次及最近一次格式校验错误。启用「替我决策」后，由「规划」决定是否对原工单重试。达到恢复上限或「规划」未认可时保留人工待办。完整契约、工单顺序依赖、已完成回交、写入范围和回执校验沿用原规则。

修复实现位于 [direct-delivery.ts](../../../../app/desktop/direct-delivery.ts)。派工回执首次用完四次格式尝试时，可以再由「规划」授权一轮原工单纠正。应用保留已有失败记录判断恢复额度。重启后，根据现有工单和批准候选补全原待办，待办 ID 保持原值。

## 回归验证

- node --test test/桌面应用/direct-delivery.test.ts，13 项通过。
- npm run typecheck、node --check app/desktop/direct-delivery.ts 和 git diff --check 通过。
- 持久化旧待办、开启或关闭代决策及恢复后再次失败由独立验收验证。以同一工单 ID、保留的失败记录、派发范围和账本主体为准。风险档位为 T1。
