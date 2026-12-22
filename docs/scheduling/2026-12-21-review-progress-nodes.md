# 逐项验收进展 · 节点交接

[沟通](../communication/2026-12-21-review-progress.md)已记录三道闸门和实施指令。核验 [P1.1](../planning/2026-12-21-review-progress.md) A331E40D7DFB、[J1.0](2026-12-21-review-progress.md) 1FB738C4B55F、[B1](../acceptance/2026-12-21-review-progress-b1.md) BBC69A05CD7A。基线 94a552ab，实施前业务源和测试无本地改动。只读 preflight-role 缺少已固定的 .ans/project.json，沿用[工程法案](../../角色卡/项目管理/docs/project-rules.md)第 4 条独立上下文与人工核对办法，未创建配置或机器日志。

按 J1.0 各行逐项排他，独写各节点对应证据目录。以各节点收到的启动指令为单独授权，严禁接触正式实例、原单、旧包写入或发布。M 只读技术复核。S 与 V 同属桌面窗口，分文件并行，V 独占桌面文档。Q 仅在有空槽后准备隔离样本，待 S、V 接线与自测后核组合候选。W 仅在隔离验证通过后装配独立新包。变更后重跑受影响检查，旧结果仅作对照。独立验收由沟通另启。

实卡及边界摘要（SHA-256 前 12 位）M 094ADDEB9CF4／A826205B587B，Q 452CEE435B7F／9A2EBA3FC842，W DA6B1365F533／9FDD595795A1。桌面窗口同步前 35654C5C14FA／F17174E122E9。

人事交接后复算桌面窗口角色卡、边界、YAML 和变更记录依次为 73FCC5C3FF72、D82DEC2C7722、BB2E5F913F6F、97F860F4D872。人事核 94 项路径和类型不变，三文件唯一属主。M 对 P1.1、J1.0 同版建议实施。旧版提示、事件、签收和用量先重建，再重算连续数。S 交 V 主机核算结果，服务核绑定与入队，不反调桌面。第二次尝试在调用数未变时须与重算基线对比，旧运行时故障重试限制保留。S、V 已按表交接。

## 开发与隔离自测

[属主提案](../../角色卡/桌面窗口/docs/change/2026-12-21-review-progress.md) V1.0 初稿 DAD113F754B1。S、V 沿用缺省旧规则，新规则 rule=2，主机 recountReview(value,job,evidence,fingerprint) 交回旧印章、当前项、指纹和重算预算。下列为阶段记录，按最终候选复核。

- [S 主机](../../release-output/review-progress-1221-check/S/03-host.txt) 11/11，双语旧夹具模拟 32027→35497 字节，旧计数 1、2、3、4，新计数 1、0、0、0。另测 13 次补查、第 14 次提交、输入边界。[取证接口](../../release-output/review-progress-1221-check/S/04-real.txt) 5/5，已存 1 项续至 2 项，重查和引用隔离。
- [V 桌面与 MCP](../../release-output/review-progress-1221-check/V/06-v3.log) 9/9，覆盖原运行时故障、拒绝二次续验、旧卡并发、委托及 MCP。首次临时硬链接受限，保留失败，隔离复跑。

开发交证时统筹复算 [S 清单](../../release-output/review-progress-1221-check/S/manifest.json) 7861F97598FD 的 12 个候选文件及 [V 清单](../../release-output/review-progress-1221-check/V/manifest.txt) 57B953FD1E1C 的 23 个文件均相符。Windows x64、Node v24.22.1。S [两套隔离重测](../../release-output/review-progress-1221-check/S/06-host.txt) 82/82，首轮沙箱硬链接受限，旧字节数用合成回复填充，不代表实单。两组主工程类型检查通过。

## 组合候选

Q 接收 J1.0 独立测试写集及[测试简案](../../角色卡/测试/docs/change/2026-12-21-review-progress.md)，接续核查以上候选。回归对照取[前轮记录](2026-12-21-evidence-review-nodes.md)。仅在命令、输入、依赖未变时复用原有证据。

冻结[文件清单](../../release-output/review-progress-1221-check/Q/final-candidate.sha256) `DC09D93F6DA883158DD0B4810CAEFA66743D9CD9B05910BA941AC07BFD7478D4`。以 94a552ab 为基线，统筹独立枚举 app、src、test 改动和未跟踪文件，核 14/14 摘要相符。S 两产品、两测试，V 六产品、一测试，Q 三测试。Q 日志脱敏后摘要如下。

- [组合场景](../../release-output/review-progress-1221-check/Q/q2.txt) B83288C9B695，15/15。首轮 Q 夹具局部变量冲突，修正后重跑。旧 0/27 预算卡使用合成输入、临时账本、实际文件。核四步计数、首次待验项累计 15 次调用含 13 次补查、最终 27 项写回，另核跨次重复停单、旧引用、候选变化、并发、撤权、委托开关、联合与轮换。以上均为隔离结果。
- [桌面等回归](../../release-output/review-progress-1221-check/Q/t3.txt) 4B95EBEBB6F1，1393 项，1387 过、4 败、2 跳。创世授权、ShellGate、demo 停止和 preload 与上轮同名、同位置、同错误和断言值。[UI 和会话](../../release-output/review-progress-1221-check/Q/ui-session.txt) F4594F39D706，578 项，566 过、1 败、11 跳。Codex 临时库清理 EBUSY，[整文件复测](../../release-output/review-progress-1221-check/Q/codex-repeat.txt) A2416539DDEB 为 41/41。失败和跳过不计通过。
- 主工程和渲染类型、[分层增量](../../release-output/review-progress-1221-check/Q/layers.txt) 0E5AB72314D7 及差异检查通过。未发现新增可复现回归。W 按 J1.0 接收同一候选，仅把八件产品变更合入独立副本。原包清单 1035358E8E34 只读。正式运行与独立验收另行交接。

Q [B1 对照报告](../../角色卡/测试/docs/change/2026-12-21-review-progress.md) 796C336CDD2F、[汇总](../../release-output/review-progress-1221-check/Q/summary.json) 6F50F8C105B8、[证据索引](../../release-output/review-progress-1221-check/Q/manifest.sha256) CBD90FD05E0F。模拟旧卡 5352 字节，临时写回回执 a96e2caf480e。未对真实项目签发决定。

## W 独立包

[运行副本](../../release-output/review-progress-1221-win/win-unpacked/) 为 ANS Studio 2.4.0 Windows x64，Electron 44.7.0。版本号未变，以[全包清单](../../release-output/review-progress-1221-check/W/candidate.json) `AC61C81592CEE45575AA0A84B4C1919B32235FE157D67B1D0835F92EDB1A66BD` 识别。17,409 件中仅更新 8 件，统筹逐件核对包内实物和 Q 冻结文件一致。主机 E7009A8F9E55。W 查 357 份依赖清单、16,701 份依赖和 634 件入包源码。

W [隔离界面](../../release-output/review-progress-1221-check/W/smoke1-gui.json) 19/19、[包内模块](../../release-output/review-progress-1221-check/W/loaded1.log) 8/8。三端 v2、v3 离线合成及 npm 离线检查通过，Codex CLI 提示临时目录不建 PATH 别名，版本返回成功。[冒烟后新包](../../release-output/review-progress-1221-check/W/post-smoke.json) 和[复核旧包](../../release-output/review-progress-1221-check/W/old-after.json) 仍分别为 AC61C81592CE 和 1035358E8E34。此阶段未切换正式实例、修改原包或启动原工单。

W [报告](../../release-output/review-progress-1221-check/W/report.md) 7721279D403B 和[证据清单](../../release-output/review-progress-1221-check/W/evidence-sha256.csv) DC0DAE120973 已交接。S、V、Q、W 节点释放，按同一 P1.1、B1、源候选和隔离包交沟通转独立验收。
