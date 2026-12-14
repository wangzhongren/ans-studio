# 代决策恢复 B2

**原定修复范围通过。** 隔离复现中，普通交付与修订后的决定卡在第一次回复格式错误时都能获得一次原卡纠正机会。仍无有效决定时保留待办。单卡重试不代表客户批准，不影响其他项目。本次未操作《潮汐港》C 组真实工单，无法据此认定其已送达或还原当时的具体错误字段。

依据[客户记录](../communication/2026-12-14-delegation-recovery.md)（补充单卡范围后 `e8f62c04a9e6`）、[B1](2026-12-14-delegation-recovery-b1.md)（`7a0590246869`）及[调度 DR1、DR2](../scheduling/2026-12-14-delegation-recovery.md)。T3。原始记录在本机 `release-output/mcp-shared-contract-check/`，下文用 SHA-256 前 12 位标识。

## 冻结候选与验收表

- DR1 桌面窗口。`direct-delivery.ts`、`interface.ts`、`direct-delivery-change.ts` 及 `test/桌面应用/interface.test.ts` 分别为 `b5f1b1fcdc84`、`6fa4241395f9`、`4362ddb70ac3`、`b3412204c605`。共享契约实测包其余六个生产文件未改。 [桌面窗口接口规范](../../角色卡/桌面窗口/api-spec.md) 为 `3479f281eb9f`。
- DR2 桌面 UI。核对 `studio-dr2-candidate.json`（`bce2da22eec6`）及 `studio-dr2-evidence.json`（`253aa608dc1a`）。源码、测试、文档与实际构建文件对应，JS 为 `f00de2ddd7ef`，CSS 为 `d55606206784`。

| ID | 标准 | 所需证据 | 实际记录及哈希 | 候选 | 产出 | 观察结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | 原卡有界纠正 | 同回复对照及候选、验收 | `studio-dr-baseline.txt` 5c695309c413、`studio-dr-final-probe.txt` 53031627d1a6 | DR1 | 协调员、桌面窗口、独立验收 | 原版缺理由、理由类型错误、非法 JSON 均调用一次后无决定。修复版反馈相应字段，第二次有效才成功。对象形状及 id 也有对应反馈。连续两次错误即停，保留原卡、候选和验收。 | pass |
| D2 | 仅落账生效 | 分类、失败、轮询与恢复 | `studio-dr1-target3.log` b9fe2d6cd5e6 | DR1 | 桌面窗口、独立验收 | 有效决定只写一次。主动转交和越权不自动再试。格式、模型和模拟数据库写入失败分别提示。决定与提示都无法写入时，重启后仍能用原卡恢复。重复读取、重启与开关切换不重触挂起卡。 | pass |
| D3 | 聊天和保密 | 可操作选项、现场渲染及日志 | `studio-dr2-smoke.log` 02742e2e576f、`studio-dr2-{format,task,change}.png` 4c8d9009371b、b99e0b792a83、4dc61233604e | DR1、DR2 | 双属主、独立验收 | 普通卡与变更卡展示对应原因、选项及必填说明。原卡按钮连续点击只发一次，未提交预选人工选项。过期与已结束状态不留重试提示。测试标记未出现在投影、聊天和诊断日志。 | pass |
| D4 | 限原卡且不扩权 | 竞态、跨项目、契约与审批 | `studio-dr1-target3.log` b9fe2d6cd5e6、`studio-dr2-smoke.log` 02742e2e576f | DR1、DR2 | 双属主、独立验收 | 人工抢先和中途关闭均挡住迟到决定。错误卡号、另一项目卡号及重复重试被拒。挂起修订能恢复，另一项目调用数和账本不变。`retry-delegation` 不写入决定、不切换全局开关。换版后仍取原版，允许选项和命令审批规则保持不变。 | pass |

## 独立复测与回归

Windows、Node 24.22.1、Electron 44.7.0。独立验收主上下文使用临时目录、模拟模型和真实本地账本，界面使用隔离配置和测试 IPC。未使用真实客户授权或实际模型回复。首轮沙箱拒绝创建角色卡硬链接（`EPERM`），改在获准的沙箱外临时环境重跑。冻结候选复测前后哈希一致。

```powershell
node --test --test-name-pattern="delegation recovery|a revision can be delegated|desktop direct delegation|shared contract" "test/桌面应用/interface.test.ts"
$env:ANS_DIRECT_RENDERER_SMOKE="1"
node --test --test-name-pattern="built renderer explains pending delegation" "test/桌面UI/durable-workflow.test.ts"
```

- 独立复跑后端 19/19，包含挂起修订和双项目隔离。两个项目各有一张挂起卡，拿另一张卡的编号请求重试被拒。正确重试后另一项目仅保留原有一次模型调用，账本逐项未变。Electron 单卡交互 1/1。属主另有 UI 套件 457 通过、6 项可选跳过，其中五项适用场景在独立 Electron 配置中逐项通过。旧工作流激活用例未启用。
- 主进程和渲染器类型检查、渲染构建及 `git diff --check` 通过。`studio-dr1-regression.log`（dc7d4123e5db）158 通过，2 项联网安装跳过，0 失败。与 `studio-dr-core-native.log`（27912b7aea33，127 通过、2 跳过）有重叠，不相加。沙箱受限时的回归失败保留在 `studio-dr-core.log`。
- 国际化守卫仍有两项失败。对照 `studio-dr2-i18n.log`（d8535ad75a76）及 `studio-dr-i18n-compare.txt`（7d345f5cd613），本轮新增硬编码已消除。复核原 SC1 实测包与当前 `direct-delivery-change.ts` 和 `direct-delivery.ts` 的协议字面量均分别为 15、77 条且对应哈希相同。原有五文件的硬编码检查差异仍在。

## 独立测试输出摘录

```text
  ✔ store-unavailable (567.1818ms)
  ✔ recover held revision (461.0431ms)
ℹ tests 19
ℹ pass 19
ℹ fail 0
ℹ duration_ms 6812.0379

Task card pending-delivery retried once, submitted once, stale and settled notices absent, no private markers in chat or console
✔ built renderer explains pending delegation and opens only the original task card (19567.7035ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0
ℹ duration_ms 19683.2805
```
