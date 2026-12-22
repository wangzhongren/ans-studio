# 查询未签收时的隔离续验

按[已确认 P1.2](../../../../docs/planning/2026-12-22-review-ack.md)、[测试写集](../../../../docs/scheduling/2026-12-22-review-ack.md)和[B1](../../../../docs/acceptance/2026-12-22-review-ack-b1.md)先提交测试提案。涉及[桌面直交](../../../桌面窗口/docs/feature/direct-role-capabilities.md)原卡的重试、验收判断与交付批准，风险 T3。Q 仅写[入口](../../../../test/测试/review-ack.test.ts)、[回放](../../../../test/测试/review-ack-replay.mjs)及本轮记录。

此前首笔查询缺回显会停组，材料累计过大也会停止。本次从 [DesktopDirectDelivery](../../../../app/desktop/direct-delivery.ts) 验证新作业及旧迁移目标的第二次尝试。核当前项持续分页、同批等待、会话隔离后作废、旧引用拒绝、四次无进展保护、累计输入和项间轮换。提交未收轮及明确冲突仍须停组。

用临时账本、临时项目和受控角色重建 27 项历史，首次认领前仅还原旧版关联作业版本。核资格、授权、并发、重启、封印、重放、批准及临时实物。保留旧测试和原有断言。三端工具、旧版兼容、返工补证与联合项目另核同一候选回归。模拟字节、真实原单和装配实测分列，Q 不接入实际客户环境。

## T1.1 受控结果

[节点](../../../../docs/scheduling/2026-12-22-review-ack-nodes.md) · Windows NT 10.0.26300.0 · Node v24.22.1 · HEAD 94a552ab5867。以[组合前清单](../../../../release-output/review-ack-1222-check/Q/combo-start.sha256)核[交付候选](../../../../release-output/review-ack-1222-check/Q/candidate.sha256)，均为 04175AEB16E7。对 HEAD 含未追踪共 56 件，本轮相对前一候选变动 31 件，沿用 25 件。[全部源码和测试](../../../../release-output/review-ack-1222-check/Q/tree-final.txt) 1,480 件，243AC92E4D3C。[产品](../../../../release-output/review-ack-1222-check/Q/product.sha256) 632 件，CB3A59C0C3B0。[属主逐件核对](../../../../release-output/review-ack-1222-check/Q/handoff.txt)含上一轮 U 的 4 件渲染文件。预检后只有 A1、Q、V、P 的测试变化，runs-start 后仅 P，组合使用更新后的文件。

[证据目录](../../../../release-output/review-ack-1222-check/Q/)按同名 .cmd.txt、.txt 和 .exit 保存命令、脱敏输出与退出码。[复核汇总](../../../../release-output/review-ack-1222-check/Q/summary.txt) 4E02E0E02651，包含命令和输出摘要、组间重叠、回执及失败对比。用临时用户目录、离线设置和隔离项目，禁用真实下载和客户凭据。Q 直接注入受控角色，走实际桌面主机、编排、服务、账本、临时命令和文件。受控 SDK 或传输与五工具、桌面会话的接线另见适配器用例。各套有重叠，计数分列。

| B1 | 证据和判断 |
| --- | --- |
| A1 | [Q 11/11](../../../../release-output/review-ack-1222-check/Q/ack.txt) B07F4D6469E6。未签目录查询后另查及无引用预交分别拒绝，等待号绑定原请求。签收后重放拒绝，完整组账不变。受控端到端工具另核 [Pi](../../../../release-output/review-ack-1222-check/A1/03-suite.txt)、[Codex 双传输](../../../../release-output/review-ack-1222-check/A2/04-ack.txt)、[Claude](../../../../release-output/review-ack-1222-check/A3/08-suite.txt) 和 [R](../../../../release-output/review-ack-1222-check/R/02-tests.txt)。通过。 |
| A2、A3 | Q 交替模拟有、无收轮的只读查询失联。每次先发双号缺回显事件，旧会话隔离后检查已作废，再开独立会话。迟到签收和过期引用无效。未签包、未隔离、明确冲突、错请求号、提交未签和已签未收轮均停 delivery，后两种各保留一笔判断，另一组 AC-2 保留，重启不补签。另核 [S](../../../../release-output/review-ack-1222-check/S/tests.txt) 和 [F](../../../../release-output/review-ack-1222-check/F/tests.txt) 的旧页、读取授权和重放。通过。 |
| A4、A5 | 穿插新命中允许六次作废，连续四次无进展停 budget。600 秒截止未延展。同项旧目录重签未清零，新增命中清零。结合 [H](../../../../release-output/review-ack-1222-check/H/03-full.txt)、[旧套件](../../../../release-output/review-ack-1222-check/Q/four.txt)、[兼容复测](../../../../release-output/review-ack-1222-check/Q/pv.txt)核撤权、失租、取消、逾时、旧账及规则版本。通过。 |
| A6 | 新作业 1 组，8 次会话，2/2。AC-1 累计 257,476 字节、32 次调用。关联作业每条成功路径 1 组，含首次共 10 次会话，27/27。首次 4,951 字节、2 次调用，第二次新增 257,522 字节，累计 262,473 字节、34 次调用。均在补查前后各读三页，比对原文件摘要，逐项累加提示、响应与拒绝反馈，核 40/48 KiB 分片及超 96 KiB 后项内继续、项间轮换。恰好 96 KiB 的边界见 S。通过。 |
| R1 | 临时旧来源两次累计 5,359→9,964 字节。仅在关联作业首次认领前复原 UUIDv8、无 ackRule 的版本及链接。首次已签包和目录，搜索 TryStartDash 命中一条，结果未签，零提交、零判断停 delivery。卡原无 retry，查询只推荐不派工。篡改两次历史、末笔签收、在途、停因、候选、提交、链接、规则版本、计数、授权摘要或活动作业均拒绝。另用 [L 固定样本 3/3](../../../../release-output/review-ack-1222-check/Q/l.txt)核 68,410 和 34,904 字节独立封存。通过。 |
| R2 | 开关关闭零委托，开启时只允许 retry。手动并发只成一笔，另测受控代决策，均核原卡、同作业、旧封印与授权摘要。重启保留旧账，申请及写回前换授权或撤权拒绝。第二次遇明确回显冲突停 delivery，重开后旧卡、新卡均不能发第三次，无写回。通过。 |
| D1 | 旧四套 23/23，含普通、联合、混合返工补证复验及整组复用，三次并行验收重叠分别 420、2,170、314 毫秒。另核桌面委托、自动开关和独立缺陷用例。Q 新版未批前无交付文件，篡改字节拒绝批准。获批后核回执并逐件读回 exercise.cjs 和 rate.cjs。通过。 |
| L1–L3 | Q 未装配或操作正式客户端、原单、实际 MCP 或模型。实包和原单实绩待独立核验，当前 Q 证据不足。 |

## 异常及复测

- ack1 过 7 败 2。将大材料放进命令入口破坏旧摘录条件，改放 rate.cjs，保留入口证据及大文件逐页校验。ack2 新作业通过，旧来源资格首次拒绝。两次 read() 的同一记录是不同内存对象，value.jobs.includes(job) 为假。改用同份快照后 ack3 两项通过。旧目标首次仍无新规则，补挂新规则的混版反例拒绝。最终 ack 包括新增的第二次失败及关开关反测，11 项通过。
- [V 首测](../../../../release-output/review-ack-1222-check/V/compatibility.txt) 2/3 和 [P 首测](../../../../release-output/review-ack-1222-check/P/01-baseline.txt) 1/2 均在新作业合并旧格式组账时被拒。属主保留拒绝反例，按相同规则构造正例的绑定、空账及摘要。V 增量 3/3，P 定向 2/2、三套 32/32。Q 独立双文件 pv 87/87。
- 预检 adapters 的 Claude echo-edited 遇本机回环 ECONNRESET。降低并发后的 adapters-repeat 和终轮 adapters-final 均 356 过、1 跳。pre-four 联合验收首次顺序为 chain 在先，与 80 毫秒延迟夹具的 entry 在先预期不符。文件串行复测 four 23/23，组内并发及顺序断言未改。保留两处首测，尚不能排除时间敏感性。
- 双端类型、渲染构建、分层新增引用、差异检查、i18n 24/24 通过。构建提示动态导入及插件耗时，隔离重建与 U 清单逐件一致。ui-final 639 过、11 跳。跳过的界面、私有样本和平台项均未记通过。
- [桌面回归](../../../../release-output/review-ack-1222-check/Q/desk.txt) A82B63C19E77，1,393 项中 1,387 过、2 个联网安装跳过、4 败，退出 1。genesis-bootstrap 第 151 行、operator-channel 第 299 行、p0-halt-and-images 第 144 行、shell-escalation 第 486 行与[前轮](../../../../release-output/review-team-1222-check/Q/desk.txt)的用例、位置、错误、期望和实值相同。保留失败，组合新增项未见新增失败。
