**T3**。共享验收规则与授权恢复，适用全量回归及源码清单沿用[同候选 B2](2026-12-22-review-feedback-b2.md)，本页增核原卡决定、原件和真实送达，避免将隔离样本记成实绩。

# 《霜灯夜航》原单续验实测

**截至 2026-12-26 11:12（UTC+8），原卡的代决策失败，尚未进入第二次尝试。仍是 0 项判定、27 项待验，未送达。** 本次故障发生在规划角色决定是否续验时，验收员尚未重新领包，未触发新版引用纠错。

依据[沟通记录](../communication/2026-12-22-review-feedback.md)、[B1](2026-12-22-review-feedback-b1.md) L2、L3 和[上次实测](2026-12-22-review-receipts-live.md)。沟通执行实测，独立验收只读复核。下列短码为 SHA-256 前 12 位。

## L2 · 原件相符，续验尚未启动

- 仅查工单 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c` 的作业 `receipt-b39eb02f-e6ad-472d-95f0-cfa044d9a50d`。生产清单 `D14E54BA9015` 与实测入口见 B2 L1。只读取 preferences.json 的 judgeSwitches，approval 和 decision 均为真。
- Node 24.22.1 以 DatabaseSync readOnly 取 `%APPDATA%/ans-cli/ans/direct-delivery/direct-delivery.sqlite` 的 delivery.data。只按上述工单 id 选行。当前摘要 `BDFD3F4A1824`，在内存副本中去除新增的 approval.delegation 后，JSON.stringify 摘要仍为 `BBC30BF3C843`。三笔 exploration 依次为 `60ECA3CE4C47`、`C125058BBD43`、`F405293E6F86`，与实测前相符。旧两作业各两试，三笔 missing 保留在旧作业。原卡 `01B1B2E9CE8C` 的决定数为 0。
- 同级 direct-files 下按项目与工单定位，snapshots 中以 operationId 摘要命名的文件 `6533C225C20A` 与 integrated.snapshot 深比较一致。候选 `A87CE3442FB0` 的 17 件 blobs 长度和 SHA-256 逐件匹配。原集成测试回执 `4D023017FC53` 有 17 项输入，stdout `3414BD841872`。这是验收所用的测试回执，正式交付回执仍为空。以上只读检查退出 0。

## L3 · 发生了什么

原项目日志 `%APPDATA%/ans-cli/ans/diagnostics/ans-diagnostics-2026-12-26.jsonl` 中的五条相关事件，按原顺序解析后以 JSON.stringify 计摘要 `6498FFD9A17B`。

| 本地时间 | 原始事件 | 结论 |
| --- | --- | --- |
| 11:07:51.967 | provider.claude · request.attempt.start | 规划角色 chief 发起模型调用。 |
| 11:08:08.123 | request.first-byte | 已收到首字节，尚不足以证明取得有效决定。 |
| 11:08:20.226 | delivery.delegation.pending | 同一张卡报 model-error。 |
| 11:08:20.325 | delivery.delegation.held | 原卡保留处置提示，无决定落账。 |
| 11:08:20.342 | native.pump.finished | 此次调用结束。 |

[桌面接口](../../app/desktop/interface.ts#L2604)在项目和代决定授权仍有效时才记录 pending。此处异常统一记为 model-error，未保存底层异常。无法断定是服务、网络、额度或返回格式问题。

原验收仍是首次尝试 attention。上次一组一人，29 查 1 交，27 次成功查询已签，170,522 字节。上次最后进展在 12 月 22 日 14:00:40.637，134.999 秒后首次提交明确被拒，未保存判断。没有本轮新验收员、引用、纠错、返工或补证。当前无排队、活动或持租作业，无 verification、publication 或送达 receipt，项目根目录仍仅一项。

**可用动作。** 原卡由桌面[重放核对后显示](../../app/desktop/direct-delivery.ts#L1011)「沿用本次作业，从待验项继续验收」。客户在原卡选择该项，应用会[再次核对](../../app/desktop/direct-delivery.ts#L1099)授权、材料与卡片状态。处置提示未解除时，[自动代决策](../../app/desktop/direct-delivery.ts#L1732)不会重复提交，[MCP](../../app/desktop/direct-delivery.ts#L918)也不提供 retry。[重试代决策](../../app/desktop/direct-delivery.ts#L1051)检查存储卡的推荐项，旧卡仅存 revise 和 cancel，没有推荐项，按当前代码会被拒绝。以上为只读路径判断，独立验收未发决定或改动原单。

**阶段判断。** L2 的原件和开关核对通过，同作业二试未发生，续验实绩证据不足。L3 的自动送达目标本次未达成。不能据此认定 AC-1 或其他游戏条目不合格。
