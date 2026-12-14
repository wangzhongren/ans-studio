# 规划转交客户 B2

**H1–H4 通过。** 在同一张隔离交付卡上，首次非 JSON、随后 `{}` 会分别收到格式和转交缺项反馈。第三次补齐三项说明后保留待办，第三次给出有效授权选项则只落账一次。两条路径均保留原候选与六项验收。本次未操作《潮汐港》真实旧卡，不能据此认定其已重判或写回。

依据[客户记录](../communication/2026-12-14-delegation-handoff.md)、[B1](2026-12-14-delegation-handoff-b1.md)（7e3a39919076）及[调度交接](../scheduling/2026-12-14-delegation-handoff.md)。跨进程改动按 T3 核对。证据在本机 `release-output/mcp-shared-contract-check/`，下列标识取 SHA-256 前 12 位。

## 冻结候选

- DH1 桌面窗口。`studio-dh1-candidate.json` d285c6ad9f72、`studio-dh1-evidence.json` 695c872eee14。`app/desktop/` 下的 `interface.ts` a5f8fa9042b4、`direct-delivery-change.ts` 9e73b6a28328、`direct-delivery.ts` d09f032e7f9f、`direct-delivery-decision-text.json` 420d57beee3c。对应 [接口规范](../../角色卡/桌面窗口/api-spec.md) 8bac8aab74b5 和 [测试](../../test/桌面应用/interface.test.ts) 9cb596f09eaa。
- DH2 桌面 UI。`studio-dh2-candidate.json` 8d45ffa0ee62、`studio-dh2-evidence.json` 41bf24046999。复核源码、测试、构建与证据文件哈希一致。

- 本地预览包。`studio-dh-package.json` 7af834fd35ed 中 12 个文件逐项复算，与源码或构建产物及 `release-output/mcp-dh-preview-win/win-unpacked/resources/app/` 内文件一致。未替换运行中的应用。

## 逐项验收

| ID | 标准 | 所需证据 | 实际证据及哈希 | 候选 | 产出 | 观察结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | 连续异常原卡纠正 | 同组受控回复、调用次数、决定与验收 | `studio-dh-before.log` 1f1a28f319cb、`studio-dh-after-final.log` 6fdabe32adc6 | DH1 | 协调员、独立验收 | 旧版第二次便无说明转交。新版先提示 json，再提示 handoff，第三次能转交或决定。完整说明首轮直接转交，越权首轮停止。 | pass |
| H2 | 三项可读说明及纠正上限 | 正反样例、反馈字段、重试 | `studio-dh1-regression.log` dc2758edd291、`studio-dh2-incomplete.png` d82dde8c326c | DH1、DH2 | 双属主、独立验收 | 首版误收复合占位和泛泛缺证，已退回修正。最终拒绝“原因待补充”“缺少相关证据”“请人工处理”及英文占位。“证据已齐”和“缺少 A 组交付日志”可用。同类连续错误第二次即停，原卡显示缺项并允许显式重试。 | pass |
| H3 | 说明持久化与无说明旧卡 | 重启、聊天、任务卡、重判 | `studio-dh2-handoff.log` 39fb20a00ca1、`studio-dh2-{missing,complete,legacy}-task.png` 3d63d742333e、6f24c7a6051e、c296aaec16d3 | DH1、DH2 | 双属主、独立验收 | 有缺证、证据齐全两种说明在聊天与任务卡逐项一致。合格转交重启后保留，不可重试。旧卡无说明，重读和切换开关均不代答，双击重判仅发一次原卡请求。 | pass |
| H4 | 权限、隔离和保密 | 错卡、人工、关闭、迟到、账本、MCP、日志 | `studio-dh1-regression.log` dc2758edd291、`studio-dh2-handoff.log` 39fb20a00ca1 | DH1、DH2 | 双属主、独立验收 | 错卡和越权被拒，人工先答、关闭后迟到返回不覆盖决定，另一项目账本不变。原契约和回执保持。仅投影必要短说明，MCP 状态和结果、诊断日志未见说明或私密标记。 | pass |

## 复测及限制

独立验收主上下文在 Windows、Node 24.22.1、Electron 44.7.0 下使用临时项目和受控模型回复。调用前后核对候选一致。另直接检查解析器 14 组输入，覆盖上述占位、具体说明、短契约正文照抄、测试密钥及路径。规则检查字面内容，不能保证每段自然语言都真实充分或识别所有敏感表述。

```powershell
node --test --test-name-pattern="delegation recovery|a revision can be delegated|desktop direct delegation|shared contract|handoff explanation" "test/桌面应用/interface.test.ts"
$env:ANS_DIRECT_RENDERER_SMOKE="1"
node --test --test-name-pattern="shows handoff explanations" "test/桌面UI/durable-workflow.test.ts"
```

独立复测输出摘录

```text
  ✔ non-JSON then empty then handoff (426.4567ms)
  ✔ non-JSON then empty then approve (292.0527ms)
  ✔ incomplete handoff (493.8386ms)
  ✔ legacy manual (496.5828ms)
  ✔ malformed stored handoff (430.6762ms)
ℹ tests 24
ℹ pass 24
ℹ fail 0
ℹ duration_ms 8980.1051

pending-delivery legacy reload and toggle: no automatic action, double click: one retry-delegation, original card retained, no private markers in chat, task or console
ℹ tests 1
ℹ pass 1
ℹ fail 0
ℹ duration_ms 20818.2254
```

主进程及渲染器类型检查、渲染构建与差异检查通过。桌面窗口串行回归 163 项通过，2 项可选联网安装跳过，0 失败。渲染器 457 项通过，7 项可选跳过，其中 6 项适用场景在 Electron 中单独通过，未启用旧工作流激活用例。初次抽屉检查受关闭动画影响，夹具等待布局后以相同断言复测通过。两项国际化守卫失败在修改前后相同，见 `studio-dh2-before-guard.log` 218abcef7c6f 和 `studio-dh2-after-guard.log` 0c499de7d4b4。核对 `studio-dh1-guard.log` 308e50eb3666，原有五文件差异仍在。
