# 规划转交说明调度

依据[客户确认](../communication/2026-12-14-delegation-handoff.md)及[验收基线 H1–H4](../acceptance/2026-12-14-delegation-handoff-b1.md)，沿用[上轮两位属主](2026-12-14-delegation-recovery.md)及各自第 1 节写域。保留原分支共享契约和代决策恢复。决定解析与持久化归主进程，显示和交互归渲染器，两者写域独立，可并行验证。跨进程投影按 T3 检查。团队、授权与共享模型均不变。

| 节点 | 独占写入预留和交付 |
| --- | --- |
| DH1 桌面窗口 | `app/desktop/` 下既有直交、代决策解析与投影，`test/桌面应用/interface.test.ts`、`角色卡/桌面窗口/api-spec.md`。核验原卡纠正、重启、授权、私密信息和竞态。 |
| DH2 桌面 UI | `app/renderer/` 下对应类型、聊天与任务卡组件、样式和文案，`test/桌面UI/` 对应测试及 `角色卡/桌面UI/api-spec.md`。在隔离 Electron 内核对新旧卡、重试及窄窗截图。 |

## 接口交接

转交回复为 `{handoff:{reason,evidence,authority}}`，三项短文本依次说明具体原因、缺少什么证据或证据已齐、为何不能自行决定。有效转交投影为 `approval.delegation={reason:'manual',handoff:{reason,evidence,authority}}`。无说明的旧版 `manual` 保持无说明。原 `invalid-format.field` 增加 `handoff`、`handoff.reason`、`handoff.evidence`、`handoff.authority`。仅投影经校验的必要说明，诊断和 MCP 不输出说明或原文。

普通格式与转交说明各有一次纠正机会，同轮至多调用三次。非 JSON 后收到空对象仍应指出转交缺项并允许原卡纠正。越权选项立即停止。完整转交和越权均不可重试，旧版无说明转交可用原卡 `retry-delegation` 显式重判，不自动激活。保留其余人工、权限及重试保护。

两属主分别把冻结候选、自测与守卫对照回传沟通，由独立验收核对。只用隔离样例，不操作真实 C 组或重启应用，不提交、推送或发布。

## 放行

[独立验收 B2](../acceptance/2026-12-14-delegation-handoff-b2.md) 判定 H1–H4 通过，放行 DH1、DH2 冻结候选。隔离复测后端 24/24、Electron 交互 1/1 通过。两项既有国际化守卫失败仍在。本次未替换在用桌面版，未操作《潮汐港》C 组真实旧卡。
