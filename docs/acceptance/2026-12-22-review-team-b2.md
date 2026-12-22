# B2 · T3 · 软件与本地包通过，原单续验停在 AC-1，未送达

共享契约、验收权限和原卡资格变更，核写集、分层、类型、适用全量回归、隔离联调和装配。采用同候选组合复测，旧证据仅对照失败与历史。桌面套件保留四项既有失败。**实机原单已按原授权续验一次，材料签收未确认，已判 0/27。** 未形成游戏验收结论，未正式交付。

[三道确认](../communication/2026-12-22-review-team.md) · [P1.1](../planning/2026-12-22-review-team.md) `4D90F82EFE51` · [绑定 P1.0](../planning/2026-12-21-review-binding.md) `B3780F584676` · [B1](2026-12-22-review-team-b1.md) `35AF7B3E1975` · [T1.0](../scheduling/2026-12-22-review-team.md) `8B7E9A9365F4` · [节点交接](../scheduling/2026-12-22-review-team-nodes.md)。短码为 SHA-256 前 12 位。独立验收主上下文顺序取证，各项共用候选、套件和账本，未另分组。未操作正式客户端或原单。

## 候选与原始输出

- **K** 为 Windows x64、Node v24.22.1，`94a552ab5867786fe89cfe538b08e3e89cfcaaf2` 加[候选清单](../../release-output/review-team-1222-check/Q/candidate.sha256) `D936A45B9920`。核 Git 变更及未跟踪文件，app 15、src 16、test 21 均在指派内，复算 52/52。组合前后清单相同，[全树](../../release-output/review-team-1222-check/Q/tree-final.txt) `44EC442AA374` 复算 1478/1478。核桌面经编排入口取服务、模型共享、现有账本合并。[静态导入增量](../../release-output/review-team-1222-check/Q/layers.txt) `27801DA4FEA5` 未报新增违规，不覆盖全部动态调用。
- **Q** 为测试角色。[测试映射](../../角色卡/测试/docs/change/2026-12-22-review-team.md)对应[组合汇总](../../release-output/review-team-1222-check/Q/summary.txt) `DEBE93D9ACF5`。复算 10 份原始输出、同名 `.cmd.txt` 和 `.exit` 均与汇总相符。两端类型、差异、交接、分层和双语守卫退出 0。以下使用临时项目、临时账本、实际模块命令和文件，模型通过夹具、受控传输或回环接口响应。各套有重叠，不累加。
- **F** [直交四套](../../release-output/review-team-1222-check/Q/four.txt) `DB11E8C4CED3` 23/23。**U** [界面、契约与会话](../../release-output/review-team-1222-check/Q/ui.txt) `4F99950753AE` 590 过，11 项构建界面或私有数据用例跳过。**A** [适配器](../../release-output/review-team-1222-check/Q/adapters.txt) `9C6EF7CBED0B` 312 过，Windows 跳过 POSIX 清理。Claude SDK 提示白名单先于 canUseTool，核[适配器](../../src/provider/claude/session.ts)逐次拦截与来源校验及受控拒绝用例。
- **D** [桌面与编排回归](../../release-output/review-team-1222-check/Q/desk.txt) `4CD61251B377` 1377 过、4 败、2 项在线安装跳过，退出 1。逐项对照[前版](../../release-output/review-progress-1221-check/Q/t3.txt) `4B95EBEBB6F1`，genesis-bootstrap:151 运行时预备接口、operator-channel:299 ShellGate、p0-halt-and-images:144 demo 停止及 shell-escalation:486 preload 桥的名称、位置、错误和断言值均相同。失败路径与本次直交分组、绑定及交付判据分开，关联功能有本轮直接验证，不阻断本阶段。四项仍未通过，跳过均未计入通过数。

## 逐项判断

| ID | 标准 | 所需证据 | 实际证据（摘要见上或下） | 候选 | 产出 | 观察 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | 同源专项、唯一契约 | 输入、时段和最终回交 | F 39–57，D 665–670 | K | Q | 简单及问答无专项。联合消费样本专项计划、到场、峰值均为 2，独立轮次重叠 24 ms。只读分析乱序返回，按清单整合。重订仅一份提案。 | pass |
| P2 | 失败降级和失效隔离 | 缺口、迟到与重启记录 | F planning fence，D specialist restart、gaps | K | Q | 部分超时保留缺口，重启不重开不明工作。变更、撤权、失租和关闭后迟到无写回。专项超时使用加速信号。 | pass |
| C1 | 独立分工、完整覆盖 | 分组校验、名册与展示 | U 601、995–997，D T1.0 B，F joint | K | Q | 1–4 组含自测和集成项，重漏、冲突和额外权限拒绝。开发复用保留分工，验收不获写域。 | pass |
| C2 | 首次归一、旧版兼容 | 摘要与修订反例 | U 同上，D T1.0 B、V 和两版编排 | K | Q | 首次未展开专项且未签的单组省略与显式相同。空值、错分、重订漏组和落账缺组拒绝。历史不补组，非直交保留六字段摘要。 | pass |
| G1 | 冻结后并行、独立签收 | 作业、组、轮次、实物 | F 39–46，D 1161–1165，U Rule 3 | K | Q | 联合消费样本验收计划、到场、峰值均为 2，同作业两组重叠 2366 ms。先存 AC-2 后存 AC-1。同号分离，交换签收和引用拒绝，核调用、断言和回执。 | pass |
| A1 | 自动绑定五工具 | 三端声明与实参 | A Claude native、Codex chat 和 responses、Pi rule 3，U 496–510，F | K | Q | 四查仅传材料定位，提交保留引用内编号。旧项号和多余字段拒绝。核分页、纠错、四种判断与已存编号。 | pass |
| A2 | 先存后答、跨轮防串 | 签收、重放与延迟提交 | D 1154–1165，U Rule 3，A | K | Q | 未签收、异参、同批预交及交付不明不推进。同参仅重放。下一包签收后首次到达的旧轮无引用 missing、blocked 均未转入新项。 | pass |
| G2 | 分组停办和重放 | 预算、停因、保留结果 | D 1154–1177、T1.0 V，F blocked、retry、budget | K | Q | 共用认领起 600 秒，核 40/48/96 KiB 和项间轮换。四次空转停项，组故障保留他组，安全重试沿用累计输入。空转序列和新组停办分别验证。 | pass |
| G3 | 混合返工与复用 | 原组证据、顺序和复验人数 | F mixed findings，D T1.0 V | K | Q | 首验两组重叠 294 ms。两项缺证、一项缺陷回原属主，命令退出 1 后修复为 0。复验只启动 chain 一人，entry 的 AC-4 原证据入报告，零新会话。 | pass |
| D1 | 报告与交付分门核验 | 决定、拒绝和文件读回 | F 29–46，D 1266–1292、T1.0 V | K | Q | 未全过不交付。委托关闭留卡，开启走推荐处置。全过待批时无写回，获批后核回执及两份实际文件。 | pass |
| R1 | 双停卡核真 | 旧版回放、首笔摘要和否决 | D 1166、1301，F 25–28 | K | Q | 两次停在首项无已判，第二次首笔匹配 index 加空 items，四拒。不推断后三笔原参。篡改、在途、换候选或撤权被拒。服务定值 68,410 字节，联调样本为 9,954 字节。 | pass |
| R2 | 单次关联、重核授权 | 双封印、并发、重启和读回 | D 668–669、1301，F 25–28 | K | Q | 两决定只成一笔，原记录封存，关联一个新作业。新预算与签收，拒绝旧引用和授权漂移。模拟 27/27，计划、实际、峰值为 1，25+2 轮换会话。 | pass |
| L1 | 本地装配与加载 | 输入、全包清单、隔离启动 | 下节 W | K 对应包 | 桌面UI、装配 | 运行目录独立，加载预期入口，19 项通过。 | pass |

## 本地包 W

桌面UI [构建](../../release-output/review-team-1222-check/U/build.txt) `4ADB2EBFD9C1` 成功，保留分块和动态导入提示。[渲染清单](../../release-output/review-team-1222-check/U/dist.sha256) `A8976F632891` 核 4/4。装配从前版 Windows 包制作独立副本，更新[35 件输入](../../release-output/review-team-1222-check/W/inputs.json) `D2FF900CB672`，旧包前后清单均为 `AC61C81592CE`，依赖清单均为 `F66911099869`。两版同为 2.4.0。

[首次核对](../../release-output/review-team-1222-check/W/verify.log) 因清单字段序列化顺序不同失败。[复核](../../release-output/review-team-1222-check/W/verify2.log) `46CD21C7269F` 后独立解析预期与[实包清单](../../release-output/review-team-1222-check/W/candidate.json) `969F519E362F`，内容一致。只读逐件复算 `release-output/review-team-1222-win/win-unpacked/` 全部 17,412 件，零差异、零额外文件，主机 `A1EF60BF15FF`。[隔离启动](../../release-output/review-team-1222-check/W/smoke1.log) `1D0B02411630` 退出 0，桌面接口、SQLite 和 SDK 初始化正常。[界面](../../release-output/review-team-1222-check/W/smoke1-gui.json) `D742BD4090BB` 从本包渲染入口加载，无控制台错误和加载失败。回退须先停派，隔离不兼容记录，保留旧账和已交付结果。

[加载取证](../../release-output/review-team-1222-check/W/loaded2.log) `1DCC7B7EA188` 使用包内可执行文件 `91B11EA014DF`，桌面接口入口加载 440 个模块，其中 23 件在改动清单内，另 5 件适配器文件显式导入。逐件核包内实物和装配输入，28/28 相符。显式导入只验证能加载，未连接真实模型。[启动后复核](../../release-output/review-team-1222-check/W/verify-final.log) `54BEBCC6A29A` 退出 0，新旧包最终清单分别仍为 `969F519E362F`、`AC61C81592CE`。

## L2、L3 · 《霜灯夜航》原单实测

2026-12-22 北京时间 11:09:32 和 11:10:07，独立验收以 SQLite 只读连接按 JSON 内工单编号查询 `delivery.data`，限定 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c`。两次行原文 SHA-256 均为 `54c0d99e58c61a1c4ad9e2498c40c2ab3e330067f6d56ca4fb4bd4e62ab818a5`，与[沟通采样](../communication/2026-12-22-review-team.md)（取证时 `E13C30A9BF28`）对照。未操作客户端、提交决定或修改工单。

原修订 `change-f9833618-794e-4f14-b443-11e83595ed11`，冻结候选 **G** 为 `a87ce3442fb0d461a264a0fc9166385db64006a34f32eac411c94d7595481357`。旧作业 `b8028a46-29a3-43bd-8a53-994dc14396d2`，关联新作业 **J** 为 `80a969ff-d4a8-851d-9fe3-0181b4bb28e0`。下表证据均取自上述实机记录及只读实物。

| ID | 标准 | 所需证据 | 实际证据 | 候选 | 产出 | 观察 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L2 | 版本与原身份 | 运行路径、设置、冻结实物 | 沟通采样、原路径包、integrated.snapshot 与 blobs | K、G | 沟通、独立验收 | 沟通核进程路径和两个开关均开。独立复算原路径主机 `A1EF60BF15FF`、会话主机 `AEA655371EF3`，冻结快照和 17/17 件大小、摘要相符。 | pass |
| L2 | 原单单次续验 | 旧账、决定及双向关联 | verifierBindingRetry、旧两次 exploration 与 J | G | 直交账本 | 两次均 0 项，复算双封印与第二次首笔空数组摘要相符，四次拒绝，旧账 68,410 字节保留。11:07:25.650 仅一笔 delegated retry，J 独立期限至 11:17:25.702。 | pass |
| L3 | 核实人数、进度与停因 | 组、轮次、调用和签收 | J 的 review-all 组，组封印复算一致 | G | 直交账本 | 计划 1、实际 1、峰值 1，一轮。首包与目录已签收。两笔均绑定 AC-1，第二笔搜索“冲刺”生成非空结果 `baa73c24c757`，缺少 delivered 签收标记。11:07:46.476 因 delivery 留卡。输入 34,904 字节，连续空转 0，提交 0、已判 0、待验 27。 | pass |
| L3 | 正式送达 | 全过报告、原审批、写回回执与文件 | 原单无 verification、publication、receipt，Game 仅 .ans | G | 直交账本、独立验收 | 未达全过和审批前提，无后续返工或补证候选，无正式交付。 | not applicable，送达前提未成立 |

**原单未验完、未送达。** 证据只能确认搜索结果生成后未确认签收，无法据此判断模型是否读到、网络是否中断或游戏是否合格。无活动作业，原卡仅余退回和结束，未追加尝试。保留原卡和记录，不再次迁移。
