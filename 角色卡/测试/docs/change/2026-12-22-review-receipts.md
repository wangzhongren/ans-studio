# 跨项回执和超时卡复核

按[方案 P1.1](../../../../docs/planning/2026-12-22-review-receipts.md)、[指派 T1.0](../../../../docs/scheduling/2026-12-22-review-receipts.md)和[B1](../../../../docs/acceptance/2026-12-22-review-receipts-b1.md)提案。涉及[桌面直交](../../../桌面窗口/docs/feature/direct-role-capabilities.md)的原件读取权限、验收计时、历史复核与写回，按 T3 核验。

Q 仅在授权测试中扩展临时桌面项目。以两个角色生成 17 件候选，由 Python 动态生成 C# 入口并合编，按原字节和调用链检查两次等长输出、四项证据及反例。另以临时历史核三笔缺证、未收轮、关联新作业、持续进展及审批。保留旧版对照及断言。实机、旧包、原单与客户授权数据均不接入。

## 隔离联调

Windows、Node v24.22.1，临时用户目录、隔离账本、模拟角色与实际桌面主机，禁用联网安装。每轮命令、脱敏结果和退出码分存[证据目录](../../../../release-output/review-receipts-1222-check/Q/)下的同名 .cmd.txt、.txt、.exit 文件。

- [r3](../../../../release-output/review-receipts-1222-check/Q/r3.txt) 2/2。四次历史和无迁移历史各一例。仅临时库入队前还原旧标识，旧目标无 receiptRule，前三项 missing 已签收轮，第四包和只读目录已签、未收轮，截止后 47 毫秒停办。并发仅一个决定，新作业从 AC-1 重核 27/27，重启后撤权拒绝、恢复授权再批并读回两件。原始费用、旧印、关联、拒绝项及新判断均在原记录中。
- [team2](../../../../release-output/review-receipts-1222-check/Q/team2.txt) 9/9。原联合顺序夹具靠延时，首次偶发 chain 先到。现按首项设置屏障，仍核两组同时在场和 entry 先交。旧 v7 保留三会话的混合返工断言。新规则下检查入口的 AC-4 获得重测回执，重新签收并开第四会话。另测两组独立静态审查，未变的 AC-4 整组复用，零新增轮次。
- 保留 old-before、old-after、r1、r2。旧夹具先按新 ID 前缀和零总限修正版本，旧 v7 和 v8 对照仅在首次认领前重建。此后仍有验收全过而写回冲突，属主修正新执行证据编号的重放检查。old-recheck 的 34 项只余 AC-4 重验次数断言，见 team2 的新旧分测。
- 编译样本首轮 e1 缺独立验收项，补充正文核对。e2、e3 查到系统 csc 解析正斜线相对路径失败，改传本机路径。e4 中普通四项通过，联合模块使用同一行 import 时第二个导入未获识别，e5 改为两行后通过。新建本地任务未绑定历史迁移授权，e5 的历史撤权预期不适用，改核过期卡拒绝。两条旧卡保留撤权断言。混合样本的联合项是 Python 双模块，不能替代全 C# 联合验证。

## T3 终轮

[节点](../../../../docs/scheduling/2026-12-22-review-receipts-nodes.md) · Windows NT 10.0.26300.0、Node v24.22.1、Python 3.12.10、系统 Framework64 v4.0.30319 csc.exe。HEAD 94a552ab5867。[产品清单](../../../../release-output/review-receipts-1222-check/Q/product.sha256) 633 件，584A90212EAE。[源码和测试全量](../../../../release-output/review-receipts-1222-check/Q/tree-final.txt) 1,483 件，C1308624A82C。[含未跟踪的差异](../../../../release-output/review-receipts-1222-check/Q/candidate.sha256) 64 件，295661BAA535，和 final-start 一致。按前轮候选比较，43 件变动、21 件沿用。

[逐件交接](../../../../release-output/review-receipts-1222-check/Q/handoff.txt)检查了各属主清单，V 与 F 早期的 6 项差异均有 B 或 F 增量覆盖，无未匹配项。runs-start 到 combo-start 仅 P 的 midrun 夹具更新，桌面全套已用新版。此后仅 [Q 回放](../../../../test/测试/review-receipts-replay.mjs)为全 C# 增加命中及只读权限反测，四例按[测试入口](../../../../test/测试/review-receipts.test.ts)分为 cs3、e7、history 全部复跑。其余回归不依赖此回放。各套有重叠，分列计数。

| B1 | 受控证据及判断 |
| --- | --- |
| E1–E3 | [cs3](../../../../release-output/review-receipts-1222-check/Q/cs3.txt) 和 [e7](../../../../release-output/review-receipts-1222-check/Q/e7.txt) 各 1/1。真实桌面主机，两位受控实施者，一个验收组。实现项无测试回执。集成项两次经工具审批运行 Python，动态生成 C# Main、合编并启动，退出 0、写审计通过。各对 stdout 均为 66,870 字符，测量行后填充至目标长度。cs3 的 51082E505326 仅入口失配，BCF0348BC86F 匹配 17/17，输出摘要 17742814F902。e7 对应 EC5D4DEA3C3E、5FB0C9B20CA0、2BFFBB7EBF1B。只引用当前执行，已验联合回执可供普通项，去除联合证明后普通项仍有证明，联合项则缺证。冲突、覆盖和替代另核 [B](../../../../release-output/review-receipts-1222-check/B/joint-1.txt) 及桌面回归。通过。 |
| E4、E5 | 四个方向与冷却样本分别核输入、期望、实值和双摘要，引用四次独立判断，错结果行拒绝。全 C# 样本是 10 件源码、6 件测试、1 件入口。AC-19 对实际调用链覆盖的 Compass、Route、Factory、IRoute 四个声明模块逐一引用实现、调用、断言和同次输出，共 16 条。缺一模块拒绝。混合样本联合两 Python 模块共 8 条。两者各 6/6，审批后 17 件逐件读回。只开放断言元数据时即使回执可用，证据包不提供正文，读取、搜索及原判断重放均拒绝。另核 [F](../../../../release-output/review-receipts-1222-check/F/compiled-joint-all.txt) 的断链、错误通道和拼接反例。通过。 |
| P1–P3 | [适配器](../../../../release-output/review-receipts-1222-check/Q/adapters-final.txt) 408 过、1 跳，[工具及计时](../../../../release-output/review-receipts-1222-check/Q/tools.txt) 120/120，[签收](../../../../release-output/review-receipts-1222-check/Q/ack.txt) 11/11。Pi、Codex 双传输、Claude 用受控响应和时钟，核超过一小时仍有进展、旧限和中止。[组计时](../../../../release-output/review-receipts-1222-check/S/final.txt)含独立超时、唤醒复核、重启和四次空转，桌面全套重复执行。Q 保留未决提交、重复拒绝、补查、撤权和大材料分页。通过。 |
| R1–R3 | [history](../../../../release-output/review-receipts-1222-check/Q/history.txt) 2/2。旧源首项累计 5,352→9,954 字节，关联旧目标 4,944→9,208，无迁移旧目标首项 4,264。两例均旧账封存，旧判断未当成新结论。各以同一组从首项重验 27/27，拒绝旧引用、历史串改、活动租约、换候选、撤权及重复决定。重启后批准，核两件实物。[H](../../../../release-output/review-receipts-1222-check/H/03-receipt.txt) 及桌面回归另核受控原卡入口。通过。 |
| D1 | [四套回归](../../../../release-output/review-receipts-1222-check/Q/four.txt) 25/25，保持独立编排、重测权限和实施归属。涉及回执变化的入口重新判断，旧版和新版独立静态组各保留复用。代决策开关、人工审批与授权失效分别验证。通过。 |
| L1–L3 | Q 未进入正式环境。四模块受控样本不能推定客户原件十模块均有有效实测。原件、装配、正式开关及实际送达由独立核验，Q 证据不足。 |

[复核汇总](../../../../release-output/review-receipts-1222-check/Q/summary.txt) BCABD65874B0 汇集关键命令、结果及摘要，退出 0 表示清单和断言对照符合。双端类型、隔离构建、分层新增依赖、差异检查、i18n 24/24 通过。构建有分块大小与动态导入提示，重建 4 件与上轮 U 的渲染清单一致。[界面与契约](../../../../release-output/review-receipts-1222-check/Q/ui-final.txt) 695 过、11 跳。平台项、内建界面及未提供的私有样本跳过均不计通过。

- 首轮 receipts 和单测 cs1 在不完整联合提交时触发连续四次无进展。部分模块正文已获签收，再读没有新增覆盖。cs2、cs3 保留缺模块反例，先搜索具体位置并签收，再检查拒绝及完整引用。未改变停组规则。
- [桌面回归](../../../../release-output/review-receipts-1222-check/Q/desk.txt) 3BDC290ABF2A，退出 1。1,410 项中 1,404 过，联网安装 2 跳，4 项失败。genesis-bootstrap 第 151 行、operator-channel 第 299 行、p0-halt-and-images 第 144 行、shell-escalation 第 486 行与[前轮](../../../../release-output/review-ack-1222-check/Q/desk.txt)位置、错误、实值和预期一致。保留失败，不认定全套无误。
