# 按组静默、反馈与同作业续验 · 交接

依据[确认记录](../communication/2026-12-22-review-feedback.md) 14:52，沿用 [T1.0](2026-12-22-review-feedback.md) AC3C49E9D5D3 的原分工和七件用途，[方案](../planning/2026-12-22-review-feedback.md) 2E4ED68DED3B，[B1](../acceptance/2026-12-22-review-feedback-b1.md) 5058059ABE39。**取消 W 及所有制包、换包，按源码交验。** L1 改核实际启动入口、身份及加载内容。基线 1044900b，开发、联测和统筹均不触实单、客户环境、正式进程、真实 MCP、凭据或旧包。沟通另衔接 B2 与实机。

M 只读复核，其他节点按原角色及指派行依次接手。项目未固定 .ans/project.json，按[工程法案](../../角色卡/项目管理/docs/project-rules.md)第一节第 4 条核对边界并以独立上下文逐批预留。证据目录仅 release-output/review-feedback-1222-check/ 下各自节点。固定两路工作槽，人事同步期间一路，桌面文档仅 H 汇总。

## 对接

M 复核建议采纳。新尝试以反馈版本锚定，新作业另有身份约束。旧尝试、已完组保持原提示与封印。人事同步七件用途，核桌面窗口角色卡 0054B4919978／边界 C788B50E19FE，编排 2305058AFE30／6E43831DDFF1；编排历史双来源差异 init.ts、pm-reviewer.ts 不在本轮范围内。R 与 V/B/L 各自接单。Q 需提供相对 1044900b 的 app 与 src 变更路径及 SHA-256，含新增。统筹复算，运行位置的备份与同步仅交沟通。

[实测基准](../acceptance/2026-12-22-review-receipts-live.md)仅用于构造隔离原型。旧两作业各两试，留存三笔 missing，当前 receipt- 作业首次 0 判 27 待，29 查 1 交合计 170,522 字节。第 26 次新增覆盖，随后三次重读。距覆盖 134.999 秒明确拒绝，原轮未关闭，已知反馈仅有通用文本和摘要。按停组时刻核，模拟错填 refs[1].end 时不得推定实单字段。第二次沿用计数和材料覆盖，待验项重领新包。

R → S、F、V、三端。绑定和 transport 增 feedbackRule?:1，须 rule:3、ackRule:1、receiptRule:1。结构拒绝 phase:'rejected' 保留 code/category，附 argumentDigest（原键排序 [toolName,args]）、feedback 字符串原文、feedbackDigest（原文 UTF8 SHA256）、feedbackBytes。等待、冲突、缺签按原协议。VerifierReviewFeedback 为 {kind:string,field:string,reason:string,action:string}，R 用 arguments 和中英对照文本，S/F 用主机语言。业务拒绝回 {requestId,ok:false,message}。提前拒绝必须以真实来源 turnId、原生 callId 和原始工具参数调用 review.reject，再逐字返回 review.rejectionMessage；正常失败原样返回 result.message，不附原参或 SDK 错。仅已接受的提交需要核准交付回执。

V → S、H、P、Q。新 job.id 为 feedback- 加 UUIDv4，旧 receipt- 加 UUIDv4 的首次尝试没有反馈标志。新 job、组、聚合及绑定均有 feedbackRule:1。旧作业续验通过 DirectDeliveryService.verifierFeedbackCandidate(value,job)，DirectReviewOffer 为 {label,feedback:{feedbackRule:1,seal:旧聚合seal,authorizationDigest,basisDigest:evidence.fingerprint}}，jointPublication 仍用旧聚合 seal。决定新增 verifierReviewRetry.feedbackDigest，原 job.verifierReviewRetry.feedback 保存封印等，新旧关联不变。旧 state、尝试一和完成组保持原状，二次聚合及新组使用反馈规则，聚合 binding 沿首组并附 attempt。B → F 的 sessionVerificationReport 增末参 feedbackRule?:1 和 DirectReportError.issue。

V → S 组账。DirectReviewAckCall 非等待提前拒绝写 code、argumentDigest、feedback、feedbackDigest 和 bytes（等于事件 feedbackBytes），不写 message。桌面拒绝无 code 且 ok 为 false、category 为 submit 时，message 仍存原 JSON，另计 feedbackDigest 和真实 bytes。旧版及等待不变。B 的 DirectReportError.issue?: VerifierReviewFeedback 仅限能修正的引用、组合和非引用错误。

R 实现后补充。仅反馈版 invalid-arguments、invalid-call、unavailable-tool 核 feedback、feedbackDigest、feedbackBytes 和 argumentDigest。早拒 digest 建议 receiptDigest([category,code,argumentDigest,feedbackDigest])。waiting-delivery 沿旧关联。V 核资格用 job.failures[0].at 与各未完组 progressAt 的差，须在 [0,600000) 且 group.stop 为 budget，本项 stalled=4。明确业务拒绝保留 ok:false、message、result，原提示轮无需强行 closed。

三端沿前轮工厂和桌面 reviewSession，由 createVerifierTransport({...receiptBinding,feedbackRule:1},runtime) 打通。结构错样本 refs:[{id:'fixture',use:'result'},{id:'fixture',use:'call',end:0}]。第二次用新号 end:173 进入证据层，核实 refs[1].end 及 86–172。原号只回原文。改为 end:172，采纳才带 verifierReplyId。各端还须覆盖 B1 的页、类型、用途、偏移、组合和联合错误。

S → F/H。sessionEvidence(...,receiptRule?:1,feedbackRule?:1) 第八参由 H 按当前 job.feedbackRule 传。F 保持材料 fingerprint、scope、旧版 prompt、packet 和摘要不因反馈标志改变，允许旧组 binding 的 feedbackRule 为空在同一材料上重放。F 可修复业务错误抛带 issue:VerifierReviewFeedback 的 Error，S 只认结构化 issue，message=JSON.stringify(issue)，并核 feedbackDigest 和实际字节。

R 清单 80740D2E28A7，[定向](../../release-output/review-feedback-1222-check/R/02-tests.txt) 29/29。结构错实测，页边界用模拟宿主。类型和差异通过。V/B/L 初测旧链 10/10。S 接手，F 与 H 由另一路桌面属主独占。

V/B/L [清单](../../release-output/review-feedback-1222-check/V/manifest.txt) 6AE9CBBAB0D9。[定向](../../release-output/review-feedback-1222-check/V/tests-5.txt) BFE29F296F71，12/12。含 134,999 毫秒可续与 600,000 毫秒不可续，原组 4 次无进展后新版再记 5 次，累计 9 次可重放。早期夹具比对完整 JSON 后复测，类型留 H 的 offer.feedback 分支。第二次聚合绑定需明确 feedbackRule:1，不改已结组原封印。

2026-12-26 续作。上次派发 H/F 时自动审批因额度无法完成，中断期间未动运行目录。沟通确认继续，原 S 与 H/F 属主重接。R 另查 tools.ts 的 attemptedSubmit，仅当本轮新版本收到明确提交拒绝且无未决提交时，才允许后续查询失联按原安全流程隔离补查。

S [清单](../../release-output/review-feedback-1222-check/S/manifest.txt) 54C7A541BA02，[回归](../../release-output/review-feedback-1222-check/S/tests.txt) 75/75。含 7 个新版测试。三次重读、134.999 秒业务拒绝、五次早拒后改正。同批等待及明确拒绝后补查作废各 5 次，二次尝试沿用覆盖不刷新。6 次重读后 599.999 秒可查，600 秒仅本组静默停办，迟到不写入，另一组正常完成。业务错误使用模拟 F issue。首轮类型发现 F 接口参数尚未接齐，H 补齐后通过。

R [复现](../../release-output/review-feedback-1222-check/R/06-repro.txt)后，仅新版在明确业务拒绝后恢复后续查询丢签检测。新[清单](../../release-output/review-feedback-1222-check/R/09-candidate.sha256) 3168C4566195，30/30，严格类型及差异通过。Q 按 T1.0 预留原测试写集，与桌面并行。交沟通的 Q/sources.sha256 仅列相对 1044900b 的 app 与 src 本轮文件，含新增和原始字节摘要。

H [清单](../../release-output/review-feedback-1222-check/H/candidate.sha256) 05A246C9EF81，[定向](../../release-output/review-feedback-1222-check/H/05-final.txt) 13/13。样本为旧 receipt- 作业首次预算停办，134.999 秒停，600.001 秒后重新预核，查询无派工，并发只一次生效。二次尝试拒绝旧引用，连续数达 6 后改正，重启审批与实际写回。F [清单](../../release-output/review-feedback-1222-check/F/candidate.sha256) 2357C2FEA098，[回归](../../release-output/review-feedback-1222-check/F/02-full.txt) 44/44，含中英、第二条 81–172 已签页、UTF-16、搜索、目录、用途、错通道、联合与修正。H/F [类型检查](../../release-output/review-feedback-1222-check/H/06-types.txt)通过。

## 实际工具回交

A3、A2、A1 依次核各自原生工具入口，按 T1.0 各行预留。使用隔离模型传输，核用户角色可见消息、摘要和字节，真实材料验证另见 F/H/Q。

- A3 [定向](../../release-output/review-feedback-1222-check/A3/03-feedback.txt) 1A41BDD5DB7A，14/14，严格类型和差异通过，清单 ACC68BE4B282。Claude PreToolUse、SDK 内存工具、核心和桌面能交回双语反馈。13 次连续拒绝，2 次同参重放不增账，新号采纳后签收收轮。异参同号停办。只需增加测试，未改生产。传输消息、证明错误输入与持久化为受控夹具。

- A2 [定向](../../release-output/review-feedback-1222-check/A2/03-tests.txt) 34/34，清单 E8AAD4F7F03F，类型和差异通过。Codex 动态工具和 Chat 各按中英文核 13 项。新版 SDK 异常或脱敏改写不得变成可纠正反馈，按真失效停轮。原号重放不增账，新号一次采纳签收。
- Q 预检清单先 17 件，经 A2 增量为 19 件 D14E54BA9015，均经统筹逐件复算。以终轮清单为准。Q 初始关联样本共 29 查 1 交，原型须进一步精确到 27 查签收和 2 次拒绝；初步 27 项全部判断仅为受控样本。

- A1 [定向](../../release-output/review-feedback-1222-check/A1/03-feedback.txt) 385062308ACB，9/9，清单 ADE6DE2903B0。Pi SDK、核心和桌面实际回交，中英文各 13 类、同号重放及签收保护通过。类型和差异通过，沿用原有生产代码。
- P 已复核 run-role.ts 沿用完整绑定，普通角色和 Worker 不获权。公开入口已透传，无需改生产。仅 midrun 新组账夹具和本角记录。

## 历史重放和交接

Q 新作业 [native4](../../release-output/review-feedback-1222-check/Q/native4.txt) 2C0E045B78BC。错误反馈明确 refs[1].end、86–172 范围，原号原参同文不计费，改正以新号一次采纳，签收后收轮。旧版预算样本最初为实测长短不同的受控页，调页后校准总量。无迁移 [standalone5](../../release-output/review-feedback-1222-check/Q/standalone5.txt) E2464178D90E、关联预检 [linked5](../../release-output/review-feedback-1222-check/Q/linked5.txt) AC34B574A0FA 完成审批写回。此前 standalone4 在决定后关闭开关触发授权失效，linked4 密集查询在异步资格可见前只得 revise，保留初证。持续开关、间隔 500 毫秒读取第一轮得到 retry 和 revise。

Q [完整关联史](../../release-output/review-feedback-1222-check/Q/linked6.txt) C1C7BCCD2E82。两旧作业各两试、三笔 missing 留档，当前 receipt- 首试 29 查 1 交、27 次查询已签，未签第 2、3、30 次依次 58、160、156 字节，总 170,522 字节。第 4、25 次同一 stdout，第 26 次实现 720–830，三次指定重读后 134.999 秒首次提交明确被拒，0 判 27 待验。样本按自己原文取证，首包为 4,995 字节，原单为 38,139 字节，不宣称逐页内容相同。受控 MCP 关闭代决定时仅 revise，开启后可见 retry，查询不派工，撤权状态和决定均拒绝。客户并发只一次成功，同作业二次尝试拒绝旧引用，第二条改正后 27 项全通过，审批后核回执与实物。

- [关联史委托](../../release-output/review-feedback-1222-check/Q/delegated7.txt) D33DFEB2F39B。与上例同样的旧作业和 27 次签收，未签三次分别 58、160、156 字节，累计字节与最后进展时间差均相符。代决策仅推荐 retry，自动登记一次。27/27，自动审批、写回回执及交付实物均核对。只代表隔离样本。
- P [清单](../../release-output/review-feedback-1222-check/P/06-manifest.txt) 63F7C73033F9。midrun 夹具 0C8A118509C6，旧账、错配以及旧停因重封反例拒绝。3 套 32/32、Worker 审批 1/1，严格类型通过；按源码布局不覆盖内置 npm 分支。
- Q [三端首次](../../release-output/review-feedback-1222-check/Q/adapters-final.txt) 437 过 1 跳 2 败。A2 的 desktopHost 对开始时间及进展时间分别采样，两次结果差 1 毫秒。仅改测试用同一时刻初始化，保持断言。[补测](../../release-output/review-feedback-1222-check/A2/07-feedback-clock.txt) 18/18，新清单 921ED1630BB2。另有既有 localhost 临时 logs_2.sqlite 清理 EBUSY，保持生产清理逻辑与失败记录。

## T3 源码候选

Q [源码清单](../../release-output/review-feedback-1222-check/Q/sources.sha256) D14E54BA901543E126A643F1E2642F723A7E417D99D89CCC0A3469149F99F88E，19 件含新增 3 件。[候选](../../release-output/review-feedback-1222-check/Q/candidate.sha256) 98214785914CAC6538A02D021DE9FF728745FCCB0F12B3365E237A972633534C，另含 15 件测试。统筹独立按 git diff 1044900b 和未跟踪路径核集合，按原始字节核 19/19 和 34/34。未授权制包、换包。正式环境操作和原单实绩另由沟通衔接。

- [关联客户](../../release-output/review-feedback-1222-check/Q/linked7.txt) E7D0BB15EC50，[关联委托](../../release-output/review-feedback-1222-check/Q/delegated7.txt) D33DFEB2F39B，[无迁移](../../release-output/review-feedback-1222-check/Q/standalone7.txt) A94E8D81084A。三例各通过 27 项。旧版各套对照分别见[旧四套](../../release-output/review-feedback-1222-check/Q/four1.txt) 25/25、[签收](../../release-output/review-feedback-1222-check/Q/ack1.txt) 11/11、[回执](../../release-output/review-feedback-1222-check/Q/receipts1.txt) 4/4。
- [三端复测](../../release-output/review-feedback-1222-check/Q/adapters-final2.txt) DC71E4F93E7C，439 过 1 跳，计时与 sqlite 清理均通过。[界面与共享契约](../../release-output/review-feedback-1222-check/Q/ui-final2.txt) F6BC406421A3，731 过 11 跳。[运行时工具及计时](../../release-output/review-feedback-1222-check/Q/tools.txt) 120/120。各套有重合，分列不相加。
- [桌面与运行时 direct](../../release-output/review-feedback-1222-check/Q/desktop.txt) 2BCB3E1D54FE，共 1,348 项，1,342 过、2 跳、4 败。[编排 direct](../../release-output/review-feedback-1222-check/Q/direct.txt) 另 75/75。[比对](../../release-output/review-feedback-1222-check/Q/compare.txt) 31B6444CBDDF 确认创世授权、ShellGate、demo 停止、preload 四项错误均与[前版](../../release-output/review-receipts-1222-check/Q/desk.txt)同位同错。保留失败和跳过。原桌面用例有只读加载历史 TS 作对照，未启动旧包或改动历史副本。

- [新版本终轮](../../release-output/review-feedback-1222-check/Q/native8.txt) D54B5DA1C4E3，按第 4、25 次同一 stdout 两页核验，第 30 次精确纠错反馈后累计 170,581 字节，第 31 次修正后 170,614 字节，27 项审批与写回通过。[前一例](../../release-output/review-feedback-1222-check/Q/native7.txt) 使用实现页，纠正后仍遇组合拒绝，缺临时输出完整原文，未能确认唯一原因。终轮固定用模块文件名和同次实测页，未改变产品证据门槛。
- [总核](../../release-output/review-feedback-1222-check/Q/summary.txt) 7A86EDAD315C，退出 0。含各轮清单差异、命令、输入、日志摘要和前版失败逐字段对照。分段复用仅在前后无相关变更时采用，A2 改夹具后复跑三端与 UI。详见[测试记录](../../角色卡/测试/docs/change/2026-12-22-review-feedback.md) E4305CD20EC8，含类型、分层、i18n、差异、初始失败与未测项。交沟通转 B2，正式环境加载、原件判断及送达成绩另核。
