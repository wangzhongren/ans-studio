# 直交恢复派发与交接

[T1.0](2026-12-26-delegation-recovery.md) 0A72CDD318AD、[P1.0](../planning/2026-12-26-delegation-recovery.md) 2E84020D428E、[B1](../acceptance/2026-12-26-delegation-recovery-b1.md) AEE2FF8E9540。实施前按原始字节取 app、src、test 对照，排除 dist、node_modules，既有源码清单另见 [Q](../../release-output/review-feedback-1222-check/Q/sources.sha256)。

## R 交接 A1–3、S、H

M 只读核对通过，提醒要隔离请求，避免中间终态和旧回调混入同轮。R 先行。以下按 R 交接，具体声明核 `src/model/runtime.ts`。

- S/H 逐次直交 prompt 注入 `PromptOptions.modelRecovery?: RuntimeModelRecovery`，含 `signal?:AbortSignal; deadlineAt?:number; isCurrent:()=>boolean|Promise<boolean>; onFailure?:(fact:RuntimeModelFailure)=>void|Promise<void>`。deadlineAt 为原限 epoch ms。onFailure 每次等待前和最终结束时触发，持久化成功 resolve void，失败 throw/reject，未注入不允许重发。成功后同样保留最近失败。
- R 在 Service 剥离宿主回调后给适配器 `PromptOptions.recoveryEnabled?:true` 和 `recoveryAttempt?:number`（1 起）。适配器启用时给本次所有 SessionEvent 顶层带 recoveryAttempt（发送处捕获原值，勿从当前回合读取）。失败 settled.detail.modelFailure 必填，Error.modelFailure 可选。仅在直交启用，有据且前次彻底停、同实例可安全重发同输入、无对外交互或工具等副作用才允许再试。已有恢复须计实际次数和首次故障，避免不安全的内建重试。
- 适配器上报 `RuntimeModelFailureEvidence={version:1,category:'offline'|'connection'|'first-byte'|'idle'|'rate-limit'|'busy'|'auth'|'configuration'|'quota'|'permanent'|'unknown',status?:number,retryAfterMs?:number,attempts:number,stopped:boolean,contextReusable:boolean,replaySafe:boolean,firstFailureAt?:number}`。不得向外部传原错误及正文。
- R 统一判据和退避，按次隔离，旧号丢弃，缺失或错误号不重放。最终 settled.detail.modelFailure 及宿主回调只给 `RuntimeModelFailure={version:1,category,status?,attempts,replaySafe,at:number,stopReason:'retrying'|'recovered'|'unsafe'|'permanent'|'unknown'|'deadline'|'cancelled'|'authorization'|'storage'}`，attempts 总次数。R 提供 `isRuntimeModelFailure`。
- R 已落声明，另有 `isRuntimeModelFailureEvidence`。status 若有值为 100–599，attempts 正安全整数，多次须提供 firstFailureAt。成功上报 settled.detail.outcome='completed'，内部失败后成功也带 modelFailure、attempts。M 提醒 Pi 超时后请求可能继续，agent_settled 可早于 Promise 结束。Codex 分开 Chat 与原生 turn/completed，保留验收禁止 SDK 自行重试。Claude 等 SDK 清理。

## H 交接 S、U、Q

- H 完成准备并启动。H 在 `direct-delivery.ts` 各 #runRole 和 `interface.ts` 代决策注入 `DirectRoleInput.modelRecovery?: RuntimeModelRecovery`。S 向 prompt 传递并核 verifierReview 各组期限，未确认终止或写入不明时 `DirectRoleRunError.facts.delegationUnsafe === true`，仅实际隔离的纯模型失败可接管。
- H 给 U 的投影为 `DirectDeliveryView.modelFailure?: RuntimeModelFailure & {runtime: RuntimeId; role:'chief'|'convener'|'verifier'|'worker'; stage:'planning'|'assignment'|'verification'|'worker'|'delegation'; callId:string; next:'waiting'|'recovered'|'decision'|'manual'|'storage'|'inspect'}`。审批 delegation 可附 retryable?:boolean，明确 false 禁重试。旧 model-error 无对应代决策事实显示旧版未记录具体原因。MCP 接管资格以查询为准。
- H 报 Q 可通过隔离 `ports.decide(input)` 调用 `input.modelRecovery().onFailure(fact)` 后 `input.onPending({reason:'model-error'})` 模拟模型已停。实际记录见 delegationAudit、modelFailures。沟通只读核 BDFD3F4A1824，卡仅 id/kind/jobId/summary/details/options/delegation，前 34 作业 done，末次验收 attention，138 笔写入均 succeeded，旧卡只存 revise 和 cancel。关联夹具见上轮 test/测试/review-feedback-replay.mjs，区别隔离样本与正式实物。

## 节点交证

以下相对 [本轮证据](../../release-output/delegation-recovery-1226-check/)。每节点单项交证不代替同候选 T3 和独立验收。

- R [清单](../../release-output/delegation-recovery-1226-check/R/candidate.sha256) 6CCD474DDD70，06-tests.txt 4AAAF39602E6，80/80 含 29 项恢复。5 次限流后第 6 次成功，授权失效无外部信号时 250ms 轮询，信号可立即打断。08-type-core.txt、09-structure.txt 本角通过。07-type.txt 在 S 接线前有 7 项 TS2353/2339，待总验。
- H [首轮](../../release-output/delegation-recovery-1226-check/H/sources.sha256) 176B39F1B30B，direct2.log 67/67，interface2.log 54/54。本人、自动、显式与 MCP 单组夹具均沿原作业二试。初次长临时路径硬链接 EPERM，改用系统临时隔离夹具。S 接线前类型同 R。
- A3 [首轮](../../release-output/delegation-recovery-1226-check/A3/candidate.sha256) 47B62BDBEFD1，01.txt 22/22，03.txt 签收 14/14。真实 Claude 适配器替换 query，5 次 503 后第六次成功，0/1/3/7/15/31 秒串行。既有回归首轮 4 项默认存储受限，isolated-02.txt 125/126，剩余目录联接 EPERM 在 05-junction.txt 隔离重测 1/1。未核真实 CLI。
- S 接线时发现动态组时限及停稳证明不充分，增派原 R、H。R [二轮](../../release-output/delegation-recovery-1226-check/R/candidate-2.sha256) 82FCC2A8673E，13-tests.txt A3C80D103C28 90/90，12-type.txt 773179975630 类型通过。modelStopped 只供确认纯故障停稳，部分输出不可重发。replayBefore 动态取组剩余时间，不误杀仍有进展的验收。A3 与 H 依赖改动，须 Q 联测。
- H [二轮](../../release-output/delegation-recovery-1226-check/H/sources-2.sha256) 0D2622689C9A，handoff3.log 6B8A69BA0B5E 22/22，type5.log 9AA3AAA70625 类型通过。继承规划原总限和分支截止，部分模型输出后停稳仅在确认和结束审计绑定同一调用时可接管。缺证、删证和错号均阻断。
- S [清单](../../release-output/delegation-recovery-1226-check/S/candidate.sha256) 4BF4037ED97B，[说明](../../release-output/delegation-recovery-1226-check/S/README.md) 31DE4219EED7。06-multi-runtime.txt E8441E58670C 83/83，07-types.txt 2095D5302E46 退出 0。四类角色经真实运行时和受控传输，核原期限、两路取消、分组、净化、工具未停、接管证明和旧版兼容。终态不叠加旧重试。编排现有 run-role.ts 直接提供会话，P 无需改动，联测由 Q 覆盖。
- 统筹核上述 H、S、R、A3 最新清单原字节 11、6、9、8 件匹配。A1、A2 依 R 二轮分别预留并启动。后续 Q 使用临时 HOME 和 USERPROFILE、关闭在线安装、隔离模型及授权。真实原卡形状以沟通和上轮实测记载为准。

## Q 交接

统筹与实施前基准比对，U 和 Q 实施前变更 24 源码和 6 测试。清单按下列路径叠加本轮 U 和 Q 实际改动，含新增测试，排除 dist（由 U 单列），不沿用上轮未变文件。候选按文件原字节 SHA256、两个空格、仓库相对路径正斜杠。滚动核对各端后续改动。

```
app/desktop/direct-delivery-delegation.ts
app/desktop/direct-delivery-failure.ts
app/desktop/direct-delivery-planning.ts
app/desktop/direct-delivery-recovery-text.json
app/desktop/direct-delivery-review-teams.ts
app/desktop/direct-delivery-roles.ts
app/desktop/direct-delivery-session-review.ts
app/desktop/direct-delivery.ts
app/desktop/external-ai-task-view.ts
app/desktop/interface.ts
src/common/claude-adapter/lifecycle.ts
src/common/codex-adapter/chat-transport.ts
src/common/codex-adapter/protocol.ts
src/common/pi-adapter/lifecycle.ts
src/common/pi-adapter/native-session.ts
src/common/pi-adapter/real-adapter.ts
src/common/pi-adapter/timeout.ts
src/common/runtime-core/model-recovery.ts
src/model/direct-delivery.ts
src/model/runtime.ts
src/provider/claude/session.ts
src/provider/codex/session.ts
src/service/direct-delivery/public.ts
src/service/runtime/session.ts
test/claude-adapter/model-recovery.test.ts
test/codex-adapter/model-recovery.test.ts
test/pi-adapter/model-recovery.test.ts
test/runtime-core/model-recovery.test.ts
test/桌面应用/direct-delivery.test.ts
test/桌面应用/multi-runtime.test.ts
```

## T3 变更包

本轮变更 P1.0（2E84020D428E），风险 T3（共享运行时与授权接管），对应 [B1](../acceptance/2026-12-26-delegation-recovery-b1.md)。旧版 19 件 D14E54BA9015 为起点。统筹复核本轮前后工作树原始字节，不含依赖、产物。对照 [源码](../../release-output/delegation-recovery-1226-check/Q/sources.sha256) E0F0B056671E 30/30、[渲染产物](../../release-output/delegation-recovery-1226-check/U/dist.sha256) 1C623FAC82D9 4/4，含新增。未制包，审批、签收和真实送达实绩由沟通另核。

- A1 [清单](../../release-output/delegation-recovery-1226-check/A1/candidate.sha256) B49E5AC01965，核 8/8。05-direct.txt 18/18，04-regression.txt 122/122，06-type.txt 退出 0。真实 Pi SDK 接模拟 HTTP，首五次 503 后第六次成功，挂起、工具、清理和未签收均测。
- A2 [清单](../../release-output/delegation-recovery-1226-check/A2/candidate.sha256) 2BC99D2C722C，核 9/9。07-tests.txt 4366EC52A7A4 62/62 含新增 36，05-type.txt 5E0E60770655 退出 0。原生模拟 RPC 与 Chat 模拟 fetch，503 时序同 A3，核取消、短限、永久失败、交互及未停稳。夹具 TS2352 改用标准 Response 后通过。04-regression.txt 及 06-loopback.txt 等待过长中止，不据此判定真实 CLI 故障字段。
- U [清单](../../release-output/delegation-recovery-1226-check/U/candidate.sha256) 76361E3BB17D 核 7/7。05-check.txt 0ACFE6689E27 30/30，06-types.txt 34FBAAAEEB3B 退出 0，03-build.txt 渲染构建通过。早期引入 Node 依赖已改桥接类型并核契约，双语静态渲染核旧卡、重试、存储、污染注入。未实机点击。
- Q [变更清单](../../release-output/delegation-recovery-1226-check/Q/candidate.sha256) 0ED5AEF26D71，统筹按实施前后全部源码与测试逐件复核 40/40，无多漏。包含 30 件源码、10 件测试，替代 U 自测文件尚未定稿的 E8E166B7972E。分段复跑，关联用例使用最终输入。

### 旧卡与联测证据

以下文件在 [Q 目录](../../release-output/delegation-recovery-1226-check/Q/)，各 .cmd.txt、.txt、.exit 对应命令环境、脱敏输出和退出码。仅隔离模拟工单，未操作正式应用。

1. C1–4、F1 [自动](../../release-output/delegation-recovery-1226-check/Q/automatic2.txt) DBB0771B2CFC、[接管](../../release-output/delegation-recovery-1226-check/Q/mcp2.txt) 4F864D75F387、[桌面重试](../../release-output/delegation-recovery-1226-check/Q/explicit2.txt) B4F60FB08D73 各退出 0。保留两旧作业各两试、三笔 missing，当前 29 查 1 交、总 170522 字节、0 判 27 待，原卡无推荐、仅 revise/cancel 和 model-error。核预留、失败留痕、重启、双交、断连、重授和开关。三条分别由 delegated、mcp、delegated 决定，原作业唯一二试，AC-1 起 27 项通过，模拟批准、回执和两文件核对。首测在 27 项通过后将组内轮换误算为更多作业，改为分别核唯一作业、首试和二试的每次会话及唯一决定。首败保留在无 2 后缀的记录。示例 429 和模拟样本页均不用于判断实单故障。
2. R1–3、F2 见 R、A1–3、S、H、U 各记录，三端与核心扩测 adapters-bounded.txt 1CD9885D7C4A，946 项 942 过 2 跳，Pi 两项链接 EPERM。按前轮范围 adapters-previous.txt 402458F92EA1，461 过 1 跳。沙箱中断明细见 interrupted.txt，Codex 另做不强制退出串行复测。各套有重合，分列不相加。
3. A1 双端类型和渲染构建通过。desktop-iso.txt 270CBBD78ED6，1361 项 1355 过、2 跳，创世授权、ShellGate、demo 停止、preload 与上轮同位四败。ui-final2.txt 457623CAC14F，733 过 11 跳。shared 224 过 5 跳，direct-iso 75、tools-iso 120、guard 24、four1-iso 25、ack1-iso 11、receipts1-iso 4 项均过。
4. 分层扫描 layers3.txt DF2BB82AC1EE 非零，四条均有前版依据。沟通核确认变更前 interface.ts 38A7B0129D1A 第 20、38、49 行已导入 resolve-role 与 resolve-boundary。runtime.ts 两处类型依赖见[上轮 legacy](../../release-output/review-feedback-1222-check/Q/layers.txt)。未新增违规路径，保留扫描结果，不改历史代码。

Q [总核](../../release-output/delegation-recovery-1226-check/Q/summary.txt) 25D4818E5D48 退出 0，旧反馈另测 4/4，详见[测试交接](../../角色卡/测试/docs/change/2026-12-26-delegation-recovery.md) 3EA9C2549BAA。各工位均已释放。按此候选交沟通转独立验收，L1–3 及最终放行以独立结论为准。

## A3 二轮返工

沟通反馈，原卡代决定收到 HTTP 500，首次 busy 后 unsafe，转人工。同一次请求 03:59:26.246 已记录 request.recovery，03:59:26.247 才记录 native.pump.finished finished。Claude 适配器在 1000ms 收尾等待后先给出未停稳结论。令牌单轮关联等其他事实仍未确认。原样本未覆盖 1001ms 才结束的正常收尾。

按原 P1.0、T1.0、B1 R1–3/F1–2/A1 返工，未改目标、权限、写集。原 A3 独占原范围，证据续存 A3 目录，保留旧证据。要求沿原期限核终态、关闭和副作用，不凭 finished 放行，核标识单复数、慢停稳、始终未停、取消、错轮和工具反例。其他生产文件、现有卡片和实单均不触及。变动涉及的旧结论待复测，交增量后再核合并候选。

A3 二轮增量仅生产 `src/provider/claude/session.ts` CA11ECC55173、测试 `test/claude-adapter/model-recovery.test.ts` 5C55AD06ECFE 及本角说明。等实际泵终止，取消、停机和原窗口限制仍生效。单号、单元素数组及双字段一致均核用户输入与同一原生会话，冲突或多值拒绝。A3 [受控证据](../../release-output/delegation-recovery-1226-check/A3/06-slow-cleanup.txt) F9465C8D5430 38/38，HTTP 500 后三种绑定均于 1001ms 才结束，2001ms 第二次成功；未停、取消、工具和错轮不重放。07-feedback.txt 17BE6CEF4FB0 14/14，08-types.txt B83E033D625E 退出 0，09-regression.txt BBDDFCE624EF 135/135，10-junction.txt 4E87180F28A9 1/1。回归有重合，未触实单。Q 首轮清单仅代表返工前组合。

## F1 返工

依据[独立复核](../acceptance/2026-12-26-delegation-recovery-b2.md)和[上层受控复现](../../release-output/two-roles-1226-check/Q/q0.md)，已收到匹配的 HTTP 500 后清理中取消、到期，未重发或放开接管，但上层未留故障原因。按已确认 P1.0、B1 F1/F2/R2/R3 在原 R、A3、S/H 与 Q 范围内返工，独占一路顺序交接。保留取消优先、迟到隔离、权限检查和脱敏，不变更旧卡，不碰另一案待补权十件。复测受影响调用和实际存储视图，旧证据按影响重新核对。

R [本次增量](../../release-output/delegation-recovery-1226-check/R/candidate-3-delta.sha256) 88B1BD23DBBF，模型 F812DA174106、运行时 F11FB9D3BB92，17-tests.txt BFC909207DA6 98/98。A3 [本次增量](../../release-output/delegation-recovery-1226-check/A3/candidate-3.sha256) 2E352C89E9BC，生产 5F58A133B733、测试 E802EDC9A4D1。新增清理前观察，隔离取消后迟到、标识不符与重复回传，清理最终状态仍按原规则判定。11-failure-observation.txt 41/41，12-feedback.txt 14/14，13-types.txt 通过，14-regression.txt 143/143，15-junction.txt 1/1。受控 1100ms 取消和 1250ms 到期均有一笔 busy、500、第 1 次且不可重放，分别 cancelled、deadline。H 接续核宿主落账，另案分开取证。

H 核 S 三路透传无需改动。[H 增量](../../release-output/delegation-recovery-1226-check/H/candidate-3-delta.sha256) 385F8631D6F3，故障登记 E6D3F0528C32、宿主 F126990F37B5、测试 344982DA87BB。F1-observation-2.log 六例，模拟规划与代决策各遇关闭、超时信号、内部到期，临时 SQLite 清理前留 unsafe，重开同一调用分别留 cancelled、deadline、deadline，状态 500、尝试 1、禁止重发。桌面与 MCP 视图对应，零决定。[合并定向](../../release-output/delegation-recovery-1226-check/H/F1-host-3.log) B379FCDFEE16 28/28，F1-type-2.log 620A4E22DC99 退出 0。

Q [F1 联测](../../release-output/two-roles-1226-check/Q/f1.md) 1302A4D26AAA，原上层复现场景按真实结果更新，保留旧记录。f1-integrated2.txt 26B93902055A 127/127，f1-recovery.txt E8067B85E9DA 101/101，类型通过。并行 V 有改动，末次 [f1-last.txt](../../release-output/two-roles-1226-check/Q/f1-last.txt) 575C79CF620B 11/11，52 件前后摘要同为 2E98F842B115。真实运行时配受控 query 与受控宿主重启分开核。

Q [sources-3](../../release-output/delegation-recovery-1226-check/Q/sources-3.sha256) 3E18346796E8 与 [candidate-3](../../release-output/delegation-recovery-1226-check/Q/candidate-3.sha256) 068A7260839A 为本案 C2 合并 R、A3、H 五源三测，另案实测树清单内 38/40 一致，另两件 direct-delivery 模型和 public.ts 由另案 V 更新。其余变化列 Q 快照。T3 合并回归待两角色同候选，未对本案合成清单另行整树测试。增量交沟通转独立验收，未触实单，未扩权。
