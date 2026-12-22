# 逐项验收进展 B2 · T3 · 隔离候选及装配通过

共享契约与旧卡续验资格改变，且要重新打包。核写集、结构、类型、隔离联测、适用全量回归和实包。复用同候选 S、V 原始自测，前轮仅对照历史失败。**软件及独立实包具备指定原单实测条件。** 真实工单结果另列，不能从隔离送达推断。

[客户确认](../communication/2026-12-21-review-progress.md) · [P1.1](../planning/2026-12-21-review-progress.md) `A331E40D7DFB` · [B1](2026-12-21-review-progress-b1.md) `BBC69A05CD7A` · [J1.0](../scheduling/2026-12-21-review-progress.md) `1FB738C4B55F` · [节点交接](../scheduling/2026-12-21-review-progress-nodes.md) · [测试映射](../../角色卡/测试/docs/change/2026-12-21-review-progress.md) `796C336CDD2F`。下文短码均为 SHA-256 前 12 位。独立验收主上下文顺序复核，无并行取证。未启动正式实例、操作原单或代签决定。

## 版本与证据

- K 为 Windows x64、Node v24.22.1 上 `94a552ab5867786fe89cfe538b08e3e89cfcaaf2` 加 [14 件候选](../../release-output/review-progress-1221-check/Q/final-candidate.sha256) `DC09D93F6DA883158DD0B4810CAEFA66743D9CD9B05910BA941AC07BFD7478D4`。独立核对 app、src、test 变更及未跟踪文件，8 件产品、6 件测试均在指派内，摘要 14/14 相符。核源码的桌面入口、编排、服务、共享模型和原账本。主工程及渲染类型、差异检查、[相对导入增量](../../release-output/review-progress-1221-check/Q/layers.txt) `0E5AB72314D7` 退出 0。增量脚本只覆盖静态范围。
- [S 清单](../../release-output/review-progress-1221-check/S/manifest.json) `7861F97598FD` 的 12 件候选与依赖、7 份日志，[V 清单](../../release-output/review-progress-1221-check/V/manifest.txt) `57B953FD1E1C` 的 23 项均复算一致。S、V 为桌面窗口，Q 为测试，W 为装配。Q [逐件清单](../../release-output/review-progress-1221-check/Q/manifest.sha256) `CBD90FD05E0F` 核 36/36，[统计](../../release-output/review-progress-1221-check/Q/summary.json) `6F50F8C105B8` 与原始日志对照，命令及退出码见同名 `.cmd.txt` 和 `.exit`。
- 表内 Q2 指 [15 项组合联测](../../release-output/review-progress-1221-check/Q/q2.txt) `B83288C9B695`，T 指 [桌面及直交回归](../../release-output/review-progress-1221-check/Q/t3.txt) `4B95EBEBB6F1`。Q2 用临时项目和账本、实际工具及文件写回，模型、授权、委托、审批均为隔离模拟输入。15/15 通过。S 的 [82 项复测](../../release-output/review-progress-1221-check/S/06-host.txt) `53FE8BC862B5` 和 V 的 [9 项复测](../../release-output/review-progress-1221-check/V/06-v3.log) `A7A0433F9738` 均通过。

## 隔离候选判断

| ID | 标准 | 需核证据 | 实际证据 | 候选 | 产出 | 观察 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | 有进展可继续 | 四步、长序列和重放 | Q2 旧卡、T 1153–1159 | K | Q、S | 拒绝、目录、两搜索得到 1、0、0、0。旧计数 4 重算为 0。续验首项累计 15 次调用含 13 次补查，提交成功。 | pass |
| P2 | 材料增量与证明分离 | 命中位置、覆盖、引用 | T 33–39、1158–1159，Q2 重查 | K | S、Q | 重叠只认新增，同位置换词不清零，区分通道。搜索不能证明行为，联合项核实现、调用、断言及同次结果。 | pass |
| P3 | 连续四次无进展停项 | 混合拒绝、空轮、幂等 | T 1146–1152，Q2 budget、duplicate、four repeats | K | S、Q | 重放不重计，异参、跨项及交付不明确受阻。错误、空轮和重复查证按序累计，第四次停项，无写回。 | pass |
| P4 | 时间、输入、容量 | 序列化字节、轮换与停因 | T 1149、1160–1162、669，Q2 rotation、interrupted | K | S、V、Q | 40/48/96 KiB 边界保留，下一包归下一项。超额按输入停，保留历史。项间换会话不改期限，失败时刻到达期限拒续。按期限断言与边界样本核对，未实等两次 600 秒。 | pass |
| R1 | 旧版先重放再重算 | 旧提示、签收、原卡 | Q2 旧卡，T 1152–1157、1162 | K | S、Q | 无 retry 的合成 0/27 卡先核旧提示和事件，保留 5352 字节与 4 次调用。首次普通请求拒绝不作在途。S 的 32027→35497 字节为模拟填充。真实空转及余量不足禁续。 | pass |
| R2 | 核资格及一次入队 | 篡改、冲突、撤权 | Q2 旧卡、revoked，T 669–671 | K | V、Q | 查询后账本未变，无新增启动。并发仅一笔成功。候选改动、重封后结果摘要不符、超期、在途和其他活动作业被拒。联合撤权阻止交付。 | pass |
| R3 | 同作业仅第二次 | 旧项、预算、引用、重启 | T 33–34、665–671，Q2 两条旧卡路径 | K | S、V、Q | 已判项保留。新期限、新首包保留原用量及重算连续数，旧授权与引用不继承。跨次重复计 1、2、3、4，拒绝第三次认领。 | pass |
| C1 | 兼容、提示、审批 | 双语、桌面及 MCP、报告与实物 | T 665–671、1152–1157，Q2 joint、retry、旧卡 | K | S、V、Q | 新旧提示分开，保留运行时重试限制及旧版本。模拟 27 项交齐，核 exercise.cjs、rate.cjs 和回执 `A96E2CAF480E`。旧包保留，未执行正式回退。 | pass |
| C2 | 委托开关两种结果 | 同一缺陷和缺证、输出路径 | Q2 delegated=false、true | K | Q | 关时留卡、有原因、无目标写入。开时仅按允许的 repair 交原属主返工补证，命令退出从 1 变 0，复验后另走模拟交付审批。 | pass |

## 回归保留项

T 共 1393 项，1387 通过、4 失败、2 跳过。核[前轮日志](../../release-output/evidence-review-1221-check/Q/t3c.txt) `235CC813D05F`，创世授权、操作员通道 ShellGate、demo 停止和 preload 白名单四项与前轮同位置、同错误和断言值，涉及路径未改。[UI 与会话](../../release-output/review-progress-1221-check/Q/ui-session.txt) `F4594F39D706` 共 578 项，566 通过、1 失败、11 跳过。Codex 临时 SQLite 文件清理 EBUSY，[整文件复跑](../../release-output/review-progress-1221-check/Q/codex-repeat.txt) `A2416539DDEB` 为 41/41。S、V 首轮临时硬链接受限，Q 首轮夹具变量冲突，均留日志并复测。未见新增可复现回归。失败和跳过均不计通过。

## W 装配判断

**通过。** [新包](../../release-output/review-progress-1221-win/win-unpacked/) 的[完整清单](../../release-output/review-progress-1221-check/W/candidate.json) 为 `AC61C81592CEE45575AA0A84B4C1919B32235FE157D67B1D0835F92EDB1A66BD`。独立复算 [W 证据](../../release-output/review-progress-1221-check/W/evidence-sha256.csv) `DC0DAE120973` 共 47/47 项，按[冒烟后清单](../../release-output/review-progress-1221-check/W/post-smoke.json) 复算新包 17,409/17,409 件文件，目录与文件合计 19,994 项。新包启动前后清单相同。旧包前后均为 `1035358E8E34`。两包仅差 K 的 8 件产品文件，逐件与工作树一致。

[装配报告](../../release-output/review-progress-1221-check/W/report.md) `7721279D403B`、[依赖比对](../../release-output/review-progress-1221-check/W/compare1.log) `CCF2483B8A8E`、[界面实启](../../release-output/review-progress-1221-check/W/smoke1-gui.json) `4A682EC4CF6C`、[模块加载](../../release-output/review-progress-1221-check/W/loaded1.log) `7791F16CD354`。沿用基包依赖与渲染产物，357 份依赖清单、16,701 件依赖一致。临时空配置下界面 19/19，同包 Node 模式导入桌面接口核 8/8 变更模块。三端为离线合成请求。Codex 临时目录未建 PATH 别名，版本命令成功。新旧均为 2.4.0，EXE 相同。实机应核完整清单、实际加载路径及直交主机 `E7009A8F9E55`。

## 《霜灯夜航》原单实绩

**原单自动续验成功，仍停在 AC-1，已存 0/27，未自动送达。** 原候选没有任何逐项判断，不能判定游戏通过、存在缺陷或缺证。未触发返工、补证、后续候选复验或交付审批。隔离及装配结论限于上表，实机发现的工具说明冲突单列如下。

2026-12-21 19:18:33（北京时间），独立验收以 SQLite 只读连接仅查询原单 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c` 的 `delivery.data`，单行原文摘要 `AA6813329645`。与[沟通的切换记录及脱敏采样](../communication/2026-12-21-review-progress.md#本机实测)（文档 `39A26391A345`，采样 JSON `F87A10EDC53D`）逐字段一致。作业 `b8028a46-29a3-43bd-8a53-994dc14396d2`，修订 `change-f9833618-794e-4f14-b443-11e83595ed11`，原候选与作业基线均为 `a87ce3442fb0d461a264a0fc9166385db64006a34f32eac411c94d7595481357`。

| 核对项 | 证据与实测结果 | 判断 |
| --- | --- | --- |
| 版本与原单 | 沟通核切换副本 17,409 件、原候选 17/17 和两自动开关均开启。独立复核原路径包内主机 `E7009A8F9E55`、会话主机 `82ABDDCF6C32`、提示 `15762838650C` 与 W 一致。 | pass |
| R1–R3 续验 | 19:16:07.573 仅一笔 delegated retry。两次印章及旧记录绑定复算相符。旧计数 4 重算为 0，保留 35,497 字节、4 次补查。同作业第二次在 AC-1 签收 32,093 字节新首包。 | pass |
| P3、P4 停项 | 19:16:35.120 四个不同调用全部被拒，反馈摘要均吻合。累计 8 次补查、68,410 字节，距到期还有 572.513 秒。连续无进展 4 次停办，状态 attention，仅余 revise、cancel，无在途作业。 | pass |
| 报告及送达 | 提交 0、待验 27。账本无验收报告、发布记录或写回回执。沟通核 Game 内仅有 .ans。 | not applicable，未达到全过及审批前提。未送达。 |

**工具说明存在冲突。** 实包[工具注册](../../src/provider/runtime/tools.ts#L6694) `C162708A656F` 按版本读取[工具说明](../../src/provider/runtime/schema.ts#L70) `A90FEE8E7878`。其中 verify_list 明示允许 `items=[]`，参数定义也接受空数组。[V3 提示](../../app/desktop/direct-delivery-session.json#L6)要求只填当前项，[主机校验](../../app/desktop/direct-delivery-session-review.ts#L482)仅接受 `items=["AC-1"]`。按[请求摘要规则](../../app/desktop/direct-delivery-session-review.ts#L33)用第二次绑定复算，首笔恰与 `verify_list({id:"index",items:[]})` 相符。第二笔反馈指向不可读编号，第三、四笔只可定位到当前项参数校验失败，不能推断三笔原始参数或将四次拒绝全归于空数组。此差异交沟通和统筹处理。第二次尝试已用完，未重新派发或签发决定。
