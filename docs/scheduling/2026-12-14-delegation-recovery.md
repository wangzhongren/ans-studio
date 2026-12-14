# 代决策恢复调度

按[客户确认](../communication/2026-12-14-delegation-recovery.md)与[验收基线 D1–D4](../acceptance/2026-12-14-delegation-recovery-b1.md)，在当前分支保留 SC1，按 T3 验证跨进程状态。团队不变。主进程决定处理和聊天显示各有唯一属主，两份边界第 1 节无重叠。现有接口可承载可选字段，无需新增角色、权限或修改共享模型。

| 节点 | 独占写域及交付 |
| --- | --- |
| DR1 桌面窗口 | `app/desktop/` 下直交、决定解析、接口与投影相关代码，`test/桌面应用/interface.test.ts`，`角色卡/桌面窗口/api-spec.md`。保留原审批与候选，字段级有限纠正，区分失败和转交，落账后才算处理，验证恢复、竞态及保密。 |
| DR2 桌面UI | `app/renderer/` 下平台类型、聊天和任务入口相关组件、样式与文案，`test/桌面UI/` 对应用例，`角色卡/桌面UI/api-spec.md`。按当前卡原因显示安全提示、选项及原任务入口，实际渲染核验。 |

## 并行交接

两个节点已按原授权独占预留。当前直交只读视图采用 `approval.delegation?: { reason: 'manual' | 'not-allowed' | 'invalid-format' | 'model-error' | 'write-failed', field?: 'json' | 'shape' | 'id' | 'detail' }`。选项沿用当前卡的 `options`。界面按枚举展示，不解析文案，不展示原始回复或契约。通过原任务卡由客户处置，主动转交不能因重启被自动决定。

各属主在隔离样例验证并向调度交回候选、命令和证据，沟通衔接独立验收。不改旧项目、不代客户操作、不打包、重启、提交或发布。

## 放行

[独立验收 B2](../acceptance/2026-12-14-delegation-recovery-b2.md) 已核对两属主的接口、候选与测试证据，D1–D4 通过，放行 DR1、DR2。原卡通过 `directDeliveryDecide` 传入 `retry-delegation`，只重试当前项目的当前卡，不写入客户决定、不切换全局开关，其他项目不受影响。

隔离复测后端 19/19、Electron 交互 1/1 通过。两项既有国际化守卫失败保留在 B2。本轮未操作《潮汐港》C 组真实工单。
