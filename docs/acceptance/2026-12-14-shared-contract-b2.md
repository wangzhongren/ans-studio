# 共享契约与《潮汐港》复测 B2

**通过原定范围。** 本次三组从空目录开发，首写组合与最终交付均未发现约定接口丢失。协调员没有退回原工单纠正接口。三组都经历了自测失败，B 另有一次回交格式退回。C 后续的车名重叠优化尚未送达，未计入本结论。

依据[客户要求](../communication/2026-12-14-shared-contract.md)、[方案 v1.1](../planning/2026-12-14-shared-contract.md)、[B1](2026-12-14-shared-contract-b1.md) 与 [SC1 调度记录](../scheduling/2026-12-14-shared-contract.md)。独立验收主上下文直接核对，风险 T3。原始记录位于本机 `release-output/mcp-shared-contract-check/`，下表哈希为 SHA-256 前 12 位。

- 桌面候选 S 基于 `6bdd8a7`。清单 `studio-packaged.json` 的 SHA-256 为 `8aca1418a3ba5977bfc35ebd72f5f18c6c3edc1166625ca8db6460f82773770a`。复核前后源码、Windows 实测包中 7 个生产文件及 EXE 均与清单一致。
- 三组共用 `tideport-shared-demo-20261214` 版本 `1.0.0`。按接口规范复算 `shared.json` 的内容摘要为 `495a5a24a862ebb74dacd047d8c2381869d89c0da00270361c35cfe9d1c0add7`。A、B、C 和 A 集成工单的绑定、候选、验收与自测回执逐单对应。

| ID | 标准 | 需核实 | 实际证据及哈希 | 候选 | 产出角色 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 四工具与不可变发布 | 发现、调用、幂等与冲突 | `studio-sc1-target-role3.log` e7d093abca56、`tide-A-publish.json` afdd77e51787、`tide-B-request.json` a7d81a7b5676 | S | 桌面窗口、协调员 | 四工具实调成功。重复发布与绑定幂等，异文、非原发布方升级和错误摘要均拒绝。 | pass |
| A2 | 授权和持久化 | 双端、重启、异常 | 同一专项日志 e7d093abca56、`tide-A-contract.json` 689993e75c96 | S | 桌面窗口、协调员 | 两端授权、窗口切换与重启恢复有覆盖。撤权、换目录、跨客户端和额外路径均拒绝，项目未写契约副本。 | pass |
| A3 | 申请、换版与锁版 | 旧单与新绑定并存 | 专项日志 e7d093abca56、`tide-B-contract.json` 34681ba0fe10、`tide-C-contract.json` 8f54ebd93919 | S | 桌面窗口、协调员 | 申请去重且不切版，显式换版只影响新单。旧单重放、修订、恢复仍用旧版，区分执行摘要及验收归属。 | pass |
| A4 | 原文与回执 | 角色入口、补测、损坏、未绑定 | 专项日志 e7d093abca56、`studio-sc1-regression.log` ff6b323159b6、`studio-sc1-regression-direct.log` 96637ba94b40 | S | 桌面窗口 | 专项 5/5。各次直交角色入口收到只读原文、结构与摘要。缺证退原单补测，超限、损坏和缺关联报错。未绑定老单不补绑。 | pass |
| A5 | 三项目首次实现 | 空基线、首写、退回与干预 | `A/B/C-base.json` 分别 6424e87fdcd9、f5a8553d4917、1ac2e9b97a92，`first-manifest.json` 2e82f5bbe5ae | S 与首写 | 协调员、三组属主 | 三份基线均为空，一份客户端配置、三个授权、一次发布、三次绑定。各首单只述分工和本组测试要求。逐组结果见下。 | pass |
| A6 | 真实模块离线联调 | 原样接入、交互与对账 | `tideport-transfer.json` d95c8d738788、`first-edge.json` 与 `tideport-edge.json` 均 0bd15e9cf2a5、`tideport-all-tests.log` b979f5185c66 | 首写、三组首单和 A 集成 | 三组属主、协调员 | Edge 两轮对账一致，正式四份测试 35/35 通过。 | pass |

## 首写与最终交付

对照 `tide-*-v1.txt`、`observed/{A,B,C}.jsonl`、按哈希保存的原始写入、`first-writes/` 和 `*-initial-history.json`。三组首单各 1 次输入、0 次修订，均由代决策批准。各组 `node --test` 均先退出 1，调整测试后退出 0。历史未保存每次失败的完整报错，以下列出可核对的差异。

| 组别 | 首写与工单内调整 | 自动退回与修复 | 首单候选及验收 |
| --- | --- | --- | --- |
| A 控制台 | 首写直接调用真实接口。`app.js` 后续写入 3 次，最终差异为新增单识别和提示、回车操作与 BOM 写法。测试调整了搜索子串预期。另有一次内联命令退出 1、一次被审批拒绝。 | 0 次退回，0 次工单返修 | `d70bc2369d69`，12/12 |
| B 引擎 | `engine.js` 首写后未改。测试将送达事件匹配词收窄为“已送达”。 | 最后一条回交无法解析为 JSON，退回 1 次，第 2 次完成，无接口返修 | `bccecad0d741`，15/15 |
| C 地图报表 | `atlas.js` 首写后未改。测试将一条在途单的 CSV 预计到达值由空改为 60。 | 0 次退回，0 次工单返修 | `c9713ee46c60`，12/12 |

协调员将 B、C 首版原样接入 A，另开集成工单只新增测试。三份 `tide-*-v1-result.json` 与 `tide-A-integrate-result.json` 均为已送达，集成候选 `06ed57b2a462` 通过 8/8。复核首写六文件、移交清单和交付目录，B、C 模块哈希从首写至交付保持一致。交付目录 `tideport-shared-20261214/` 下的 `Tideport-shared-offline.zip`（`5f96ec8ea14296f3a7e5e4525c3a70cf435033f534bad6e72dfd90b21867e9cc`）中六文件均与 `A-tide-console/` 一致。

核对 `tide-first.mjs`、`tide-check.mjs`、`tide-ui.mjs`、`tide-batch.js` 和两轮输出。Edge 159 离线读取真实入口，`orders`、`trucks`、`pending/transit/delivered`、`start/eta`、`dispatch/advance/add` 与地图、统计、CSV 相容。O1 超载拒绝后改派 T2，第 60 分钟送达。刷新恢复、新增和 13 单导出通过。批量从 12 单新增 120 单，推进 180 轮，拒绝 4 次无效操作，送达 132 单共 1048 吨，其中逾期 122 单。两轮均无脚本异常、外部请求或资源错误。

## 证据限制

- 类型检查记录 `studio-sc1-typecheck.log`，差异检查通过。两组桌面回归有重叠，分别通过 236、124，跳过 7、2，各失败 1。Chief 换行断言、任务抽屉夹具缺少 `mcp:workbench-read` 均在原基线复现，见 `studio-sc1-baseline2.log` 与 `studio-sc1-baseline-ui4.log`。未发现本次新增回归。
- 直交专项测试以夹具提供角色回复和命令审批，捕获实际角色调用输入并运行 Node 断言。三组实测能验证工单绑定与产出相容，无法据此保证所有模型始终遵守契约。
- C 的车名重叠优化为首单之后的独立工单。协调员报告首次代决策回执无效。`tide-C-labels-status.json`（23122c712368）仍为 `awaiting_approval`，该单 `accepted:false`。项目级 `accepted:true` 来自首单，交付包仍使用首版地图，车名可能重叠。
