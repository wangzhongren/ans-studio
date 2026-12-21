# 连续会话与原单续验 · 任务交接

[沟通记录](../communication/2026-12-16-verifier-session.md)已记录客户确认 [P1.1](../planning/2026-12-16-verifier-session.md) `CCFEB0AB5A0A`、[指派 V1.0](2026-12-16-verifier-session.md) `5B1957878C97` 和开工指令。[B1](../acceptance/2026-12-16-verifier-session-b1.md) `3E8BD649DECD`。T3，保留全部现有内容。下列各行以原指派节点为唯一写集，表内按卡、边界、YAML 列 SHA-256 前 12 位。

| 节点 | 核过的版本 | 首次交接和后续依赖 |
| --- | --- | --- |
| Q | 452CEE435B7F / 9A2EBA3FC842 / 3C8F7E0E34D4 | Q0 对照 Evidence 的四单及旧包，先只读。Q1 准备隔离复演、正式客户端和跨组检查，Q2 在组合树及新包取证，Q3 正式卡暂缓。 |
| R | 0DE109A0A6A1 / 082BEDE491D5 / 185F225E12DB | R0 核对三端与工具契约，R1 完成中立类型、传输和正反例。 |
| A1 | DEA1347D8E8A / 79AEED3E352A / 421C61731ABF | 先复核 Pi 声明，消费 R 的交付约定。 |
| A2 | E20BB01E02D4 / 5FD7562B3645 / 0EAD04433AC0 | 先复核 Codex 双传输声明，消费 R 的交付约定。 |
| A3 | F2217F0AD1D7 / 1D9B9668D57E / 3A0E6D4AE457 | 先复核 Claude 真实 MCP 声明，消费 R 的交付约定。 |
| G | 33527ED1A230 / E1B2F739EA38 / C5901EA11F38 | 仅在原指派触发条件成立时执行。 |
| W | DA6B1365F533 / 9FDD595795A1 / 932965E88FFB | 代码冻结后独占构建目录，交 Windows 包、清单、独立环境冒烟。 |
| P | E3B9909D0963 / 0FBB81D12FCE / 952E6314A1C0 | R、V 接口对齐后维护两个 Pipeline 入口和测试审批。 |
| V、F、H | 340E138EAC2B / D10DF0444719 / 5D3740CB78F3 | V 先核旧回执与两份 Model 接合处，F 后用 V/P 证明，H 收口。三方不共写，H 独占桌面文档。 |

核实人事两份边界及同步副本，五处用途与指派相符。只读 preflight-role 仍因没有项目级 `.ans/project.json` 返回缺文件，依本项目法案和上轮先例按实卡核对，无机器任务。Q0、R0 先预留只读准备。Q0 仅能查询本次四条记录，使用只读连接和 query_only，保密原始输入不入工作树和日志。

原单旧端为 `release-output/slipstream-local-win/win-unpacked/`，主机 `0D3410597533` 与 verifier-explore-1216-r2-win 相同。对照代码基线为 `release-output/mcp-direct-1216-win/win-unpacked/`，主机 `CCC30045DE31` 与变更前工作树相同，上一轮实测命令和已知失败在[原记录](2026-12-16-mcp-direct-decisions.md)。Evidence 的脱敏对照见 B1。只用隔离目录和副本，不接入任何真实实例，禁止向真实服务发送请求、变动账本、操作原卡或代批。每次交回需实际命令、环境、测试结果、变更清单、SHA-256 和剩余风险。各方报告首次失败并保留复测记录。回传后退出让出并发位置，按原角色续接。

## 接口核对

Q0 对照四单，原卡都处于 issue / attention，无推荐，有无需说明的 retry，尝试为 3、3、2、2。末次 worker.itemId、角色、轮次、工作区和绑定相合，四份回执本身未列 workItemId。Python 批准参数与执行参数对应，严格审计通过，两通道未截断。A 需进一步核默认发现，B、C、D 有显式单入口。V 与 Q 继续核旧依据及能否派生。R1 与 V 首轮按指派表独占预留，R 完成交付契约后各端接续，V 先交 Model 与 Service 签名再实现，未交接前不派相关接线。

R0 对照 P1.1 与 B1 S1，Pi 的原生 toolCallId、Claude 的 SDK 回显、Codex 的动态工具完成及 Chat 后续请求均需在适配器验证。交接以[R 的接口说明](../../角色卡/运行时核心/docs/change/2026-12-16-verifier-session.md)及 `src/model/runtime.ts` 实际签名为准。采用其七工具 `verify_list/search/read/receipt/progress/submit/finish` 方案，核对绑定版本、项目、任务、修订、候选、作业和尝试。P 向运行时传 `verifierSession`，A1–A3 使用原生调用号和本次专属答复标识，确认真实送达。H 消费 `request` 和 `delivered` 两阶段，前者须先保存后应答，后者才可激活引用。工具处理完成不能替代交付。该交接覆盖 P1.1 既定方向，建议实施，未增产品权限。

[Q0 脱敏核对](../../release-output/verifier-session-1216-check/Q/q0-readonly.json) `BDA3F9216D41`。八输入的实际工作区、冻结存储、档案和回执哈希一致，A 唯一脚本的 17 个方法对应同次具名成功。B、C、D 的当前 worker 基线与初始项目不同，按当前 assignment、worker 和 binding 三者匹配，另核各自冻结基线。证明重算、实时许可和真正结算待后续，未消耗原单机会。

R 已交中立签名。按 V1.0 各自独占预留 A1、A2、A3 首轮，优先覆盖四单实际使用的 Claude。各自先对照原生调用链，再核工具声明、结果复核、时间顺序、空正文及拒绝和中断。不能以替代模型的夹具冒充真实模型。对 SDK 不可证的分支须记录且安全拒绝。

### V 交给 P、F、H 的第一版接口

- P 从 Service 公开操作提供 `verificationFormat(value: DirectDelivery): 'legacy' | 'v2' | 'invalid'`、`sessionVerificationReport(value: DirectDelivery, checks: readonly DirectCriterionProof[], submissions: readonly DirectSessionSubmission[], summary: string, partial?: boolean): DirectVerification` 及 `type DirectCriterionProof`。V 维护 public.ts 和 reports.ts，P 维护 Pipeline 公开入口。
- F 调用 candidateProofs 的第六参传 2，checked 必须包含冻结测试的完整 text。旧算法省略此参。proof.execution 可选，含 jobId、turnId、toolCallId、entry、receiptDigest、stdoutDigest、stderrDigest 和可选 derived（channel、line、end、sha256）。按这些定位原始回执。F 核实交付、冻结字节及语义，含普通真断言、外围替身、checkJointReport。还原引用后按项 `sessionVerificationReport(value, checks, [submission], id, true)`，核语义后用全项版结算及重放。DirectSessionSubmission 是 verify_submit 的参数加 basisDigest，F 核交付位置、摘要和用途的整体 receiptDigest，联合 detail 可转原 JSON。V 核回执、用途、必需引用、全部证明、缺证和报告绑定。
- H 保留原保存结算路径，DirectVerification 新增 session（version 2 和 submissions），须有旧端可见的 job.exploration.version 2、fingerprint、summary 和 rows。审批、写回及来源引用前验证 verificationFormat 并重放。私有进度在 H。最终签名以 V、R 的实际 Model 和公开入口为准。
- 旧卡资格用 V 的 `DirectDeliveryService.verifierMigration(value, job)`，H 读卡与提交复核旧 #explore 的 state.fingerprint、verificationDraft.basis 和 checkExploration。V 的 service.decide 末参 jointPublication 对迁移收已核旧 fingerprint，v2 审批、关闭、accept-missing、重试 delivery 收已重放的 publication.digest。V 原子记决策、入队，job.verifierMigration 保留版本 2、approvalId、旧 attempt、fingerprint 和 legacy 的原 exploration，job.exploration 置 version 2 和 migrating true，删旧 draft。H 取作业才递增尝试，见占位初始化，重核后方可用旧项。结算时 H 同写 job.verificationVersion=2，正式报告核 verificationFormat。

R1 的会话事件 kind 为 message，优先取顶层 verifier.phase（request 或 delivered），不能当自然语言。绑定 attempt 为正整数、revisionId 为空时传 null。仅明确注入 providerFactories.demo 的测试才允许使用 demo。R 的工具层和首轮类型自测已交。P 首轮独占预留原写集，按上述 V 和 R 接口交接，先交入口签名再核批准与运行。

V 的实际 Model 补充要求 H 写 `current.verificationEvidence.session = report.session`、`row.verificationVersion=2`，job.exploration 的 version（2）、attempt、fingerprint、summary 和按契约排序同 report.rows 的 rows 均必需。F 的 proof.execution 取原通道 UTF8 直接 SHA-256，receiptDigest 为 receiptDigest(test)。

V 对照四单提示 F，A2、B4、C7、D16 属 module-inspection，明示行为的须按要求核真实调用、实参和实际执行。B4 paths 仅含测试，需核同属主同候选 shell 的实际入口与业务实现。可利用 V 的 execution.entry、jobId 关联。其余普通文件核对仍按契约查正文。不能把开发夹具里的特定单号写成生产逻辑。

P 确认 F、H 从 `src/pipeline/orchestration/direct-delivery.ts` 使用 V 的原签名和 DirectDeliveryService。H 经 `src/pipeline/orchestration/run-role.ts` 的 `openDirectDeliveryGovernanceSession({project,runtime,roleId:'verifier',verifierSession:binding}, runtimeOptions)` 取 RoleSession，events() 先处理顶层 verifier，respondVerifier({requestId,ok,message}) 回布尔值。绑定在首参，不能从 runtimeOptions 注入。

V 和 P 已交签名，F、H 按指派排他预留。F 优先给 H 私有证据和重放接口。H 先核旧卡与一次续验、主机会话，签名对齐后接 F，最后联调全部适配器，私有文案走 JSON。每处只在原写集实施。

P 已落两处公开入口。V 的迁移同时置 job.verificationVersion=2，H 在首次保存 v2 时就设此位，遇删除或冲突即停。F、H、Q 合成作业须复现真实流程的 assignment.status 为 done、同 baseId、itemIds、contractDigest、revisionId、evidenceOnly，缺审批链不得判为合规。

V 核到源 worker.writes 末个成功写入须匹配脚本 SHA-256，同 base/revision/contract 的 done 集成作业 workerIds 要含该作业。补证作业基线须同当前候选且无改动。旧算法不传 version。

F 交 H `sessionEvidence` 及 prepare、replay、submit、report。H 交 Q 隔离复演从 DesktopDirectDelivery({root,files,contractScope}) 走 ports.runtimeOptions.providerFactories.claude 的受控工厂，实际 runDirectRole 必须处理 verifier。参照 `test/runtime-core/verifier-session.test.ts` 实际调用工具和 confirmVerifierDelivery，不解析模型文本。首包末行包含 candidate、pending、saved、criteria、index 和 joint。先 verify_list({id:'index',items:[]}) 取发放标识，读证后以 ref 交项。核 job.exploration.version=2、delivered、calls、submissions、rows、summary。

H 发现现有 MCP 状态接口同步，冻结读回异步。按其预核建议，首次未核或过期时不能给出可选项，核实完成后再只读刷新。Q 须覆盖预核期间失效以及连续刷新，只有核实后才能取当前卡摘要，决定端再次全核。正式续验只允许一次，不能以开发期预核代替实际提交前复核。

## 首轮交证

R 已交 [12 文件清单](../../release-output/verifier-session-1216-check/R/sha256.txt) `654BE6EE65A5`，运行时[定向 40/40](../../release-output/verifier-session-1216-check/R/07-core.txt)，[类型检查](../../release-output/verifier-session-1216-check/R/08-typecheck.txt)和差异检查退出 0，受控工厂，独立于适配器及真实模型证据。

P [清单](../../release-output/verifier-session-1216-check/P/sha256.manifest) `089D4B1BEDCF`。实际 Python 3.12.10 显式和发现模式各运行，审批及传输重核。首轮夹具 TS2353 已修，首次大套件 34/77 含沙箱硬链接拒绝及相关断言，原命令在隔离临时目录[复测 77/77](../../release-output/verifier-session-1216-check/P/07-retry.txt)。包内 npm 由 W 复核。

V [清单](../../release-output/verifier-session-1216-check/V/sha256.log) `5756436D7D3E`，首次沙箱硬链接和补证目标失败保留，[复测 60/60](../../release-output/verifier-session-1216-check/V/v2-combined.log)，含迁移重启和摘要损坏。[静态资格和回执](../../release-output/verifier-session-1216-check/V/sample2.log)显示 A 按唯一 discover 派生 17 份，B、C、D 对应 1、8、18 份。P、V 类型与差异检查通过。已核上述三份清单共 41 个哈希条目（含依赖与日志）。各方已交回，F、H 先联调，不以静态资格替代旧指纹、实物或正式写回。

F [清单](../../release-output/verifier-session-1216-check/F/sha256.txt) `F5FA7C023252`，首次发现误把类型断言当作实参断言，修后[16/16](../../release-output/verifier-session-1216-check/F/dispatch-7.txt)。[实物结构重放](../../release-output/verifier-session-1216-check/F/readonly-7.txt) 57 项，A 换具名测试和 B/C/D 八项错通道均拒绝。按常见 Python、JavaScript 语法检查，业务语义仍须模型逐项判断。Q 可参考 [F 只读复演](../../release-output/verifier-session-1216-check/F/readonly.mjs)的冻结映射。

A3 [清单](../../release-output/verifier-session-1216-check/A3/sha256.txt) `1EA843550AD5`。Claude SDK 0.3.299 和 CLI 接入本机响应夹具，七工具、同一查询、48 KB 中文页、真实调用号及原文回显、取消并拒绝晚答。空正文重问一次后成功，结果正文为零。首轮 136/140，隔离用户目录[复测 140/140](../../release-output/verifier-session-1216-check/A3/15-isolated.log)，类型和差异检查通过。至此检查 R、P、V、F、A3 清单累计 60 个哈希条目一致。

H 在原 [slipstream 旧端反向加载](../../release-output/verifier-session-1216-check/H/15-old.txt)三态均停在 issue，无报告、文件和送达回执。待批点击后旧端可记录批准标签，实际预检不准写回，仍限兼容版本续办。[协议守卫](../../release-output/verifier-session-1216-check/H/17-guard.txt) 10/10，无须启用 G。

Q1 预留跨角色隔离复演、测试客户端和受控夹具。先核真实原单副本在新版的续验重放与 S2，Q2 的组合回归、包内验证等 H 和三端实际候选交回后执行。无真实连接与原卡操作。

H [清单](../../release-output/verifier-session-1216-check/H/sha256.log) `1812DB394EEC`，主机 `1B8D122A7B62`。首次四套合跑联合预览补证受阻。现仅对原已核缺证、授权和关联未变、交付字节一致的预览转正式情形重放原缺证申请，写回仍作正式全核。修后[四套 182/182](../../release-output/verifier-session-1216-check/H/29-all.txt)，守卫 10/10，类型与差异检查通过，含受控三端治理会话、恢复和真实隔离 Shell。累计 127 个清单条目与实物相符。

Q1 在沟通确认后仅按四单同一共享契约 digest 只读查询版本正文，用完清理私有副本。A 的旧 discover 没在 MCP 结果中列脚本，自测实物、原作业、审批及回执须独立核验，MCP 另核状态、结果及决策摘要，任一冲突不得提交。

A2 [清单及命令](../../release-output/verifier-session-1216-check/A2/manifest.json) `9B0D99A588DE`，44 个哈希条目核对相符。初测固定 CLI 默认额外五工具，部分内置模型还会注入 apply_patch 并限制令牌。专用会话调整进程、线程和隔离临时模型目录后，动态工具及 Chat 出站仅七项，49,152 字节原文一致，结果 POST 400 均未激活。无用量批次边界时，原生端确认可延至成功终态，可能须补交。[套件](../../release-output/verifier-session-1216-check/A2/suite2.txt) 140 过、1 项 POSIX 在 Windows 跳过，18 个新增全过。真实 CLI 与本机假服务，不含真实模型。

Q1 [隔离副本实物复演](../../release-output/verifier-session-1216-check/Q/q1-07.log) `39723578C4B1`。先核原四组旧依据，再为隔离身份重建绑定。真实主机和七工具，受控 Claude 工厂、夹具审批，每单一会话。四组尝试 4、4、3、3，分别采纳 19、5、14、19，摘要漂移及重复决定均拒绝。共八个隔离写回文件与四张回执，原单未动。

## 包与切换预案

Q2 与 W 独占各自原写集，仅当三端、主机、证明和接线组生产源码稳定后对同一候选测试和打包。W 保留原 `release-output/slipstream-local-win/win-unpacked/`，拟在切换前对现用包和本轮新包分别生成相对路径、大小和文件摘要清单。不改变原工作台和运行状态。

正式操作待沟通另行通知。先由 Q 验证本机内存会话准备情况并按原流程正常退出，W 核实旧进程停止、原目录为实际目录、预留备份位置为空。保留已过验的新包不动，核对新包暂存副本后在同一父目录将原包完整保留，再将暂存目录切入原路径。逐文件比对目录集合、字节数和 SHA-256，匹配后才能启动。若部分失败且未开始任何新会话，先核实现场再恢复原路径。已产生 v2 状态后须按 P1.1 隔离相关记录，禁止简单回退。Q 仅在核实相同版本和原卡授权后经正式 MCP 办理，异常保留现场。

## T3 软件变更包

[当前候选 R2](2026-12-16-verifier-session-candidate-r2.md) 79 文件聚合 `588E95F52F68B81CDC8DD8E6AD75C4D427EC94AE98F9959ABB3DD284AD90C198`。相对[首轮 R1](2026-12-16-verifier-session-candidate-r1.md)只更新 Q 的复演脚本与说明，增加包内解析限定和源码摘要对照，源码、包内入口均重跑。33 个运行文件聚合 `6858FB0A8E7F` 未变。按上述指派和各组清单核实 285 个哈希条目（含依赖、日志和重复核对）。Windows x64，源码 Node 24.22.1，包内 Node 24.21.0。客户方案和独立验收版本见文首。

- A1 [清单](../../release-output/verifier-session-1216-check/A1/08-manifest.txt) `A31CCFCEE272`。安装版 Pi SDK 与本地 fetch 响应夹具，连续两次提问、九次出站、七工具各核调用号与完整响应，[定向 7/7](../../release-output/verifier-session-1216-check/A1/04-wire.txt)。首轮 375 项，371 通过、1 跳、2 个既有符号链接权限失败，大文件 3 项断言成功后进程超时，另记 1 失败。[按项目 CI 命令复测](../../release-output/verifier-session-1216-check/Q/q2-pi-full.txt) 374 项，371 通过、1 跳、2 项符号链接 EPERM，单独[大文件](../../release-output/verifier-session-1216-check/Q/q2-pi-write.txt) 3/3，未证明自然退出。
- Q2 [45 条清单](../../release-output/verifier-session-1216-check/Q/q2-sha256.txt) `A973EAD6EC83`，[实际命令](../../release-output/verifier-session-1216-check/Q/q2-commands.txt)、[结果](../../release-output/verifier-session-1216-check/Q/q2-summary.json)、[基线比对](../../release-output/verifier-session-1216-check/Q/q2-baseline.json)。双端类型通过，三端及跨组定向 57/57。适用 T3 1,326 项，1,320 过、4 失败、2 跳过。常规 UI 457 过、8 跳过，独立 Electron 11/12。T3 的 genesis-bootstrap、operator-channel、p0-halt-and-images、shell-escalation 与独立 Electron 的旧抽屉缺处理器失败均与上轮位置、源摘要及错误一致。无新确定性失败，不宣称全绿。
- W1 [报告](../../release-output/verifier-session-1216-check/W/report.md)、[命令](../../release-output/verifier-session-1216-check/W/commands.txt)、[65 条证据](../../release-output/verifier-session-1216-check/W/evidence-sha256.csv) `9D2FC139F747`。首次构建网络失败，重试出包。禁用工作树依赖时原构建缺 Codex 原生包及部分 Pi 依赖，已保留原始包。新包保留 2,676 个构建文件，按 lock 补齐 14,731 个本机依赖文件，未改构建配置。632 个实际运行来源与源码相同，禁用包外解析并清空 PATH 后 npm、三端、MCP、七工具探针和隔离 GUI 19 项通过。
- [终包](../../release-output/verifier-session-1216-win/win-unpacked/) 2.4.0，17,407 文件、2,585 目录、1,258,664,653 字节，[逐件清单](../../release-output/verifier-session-1216-check/W/candidate.json) `28CC11D1A09046F53E1F8096E06D879B65B728C13131A01D519EDF7E6D1BB3F7`。原包仍在原路径，前后清单 `EFE7D3D57EC8` 一致。沙箱外核实原包进程仍在运行，不能按沙箱内枚举为空判定停机。切换须支持长路径。
- [Q2 终包四单复演](../../release-output/verifier-session-1216-check/Q/q2-package2.txt) `828C8FAFE823`，终包 EXE `91B11EA014DF`、主机 `1B8D122A7B62`，限定 397 个包内文件。A、B、C、D 均各一次续验、拒绝重复，19、5、14、19 项采纳，夹具审批后 8 份文件与四张回执核对通过。使用受控模型工厂，不能代表真实模型。尚未切换、实测原单或发布。

提交独立验收。切换前须按[客户端提示](../../角色卡/测试/docs/change/2026-12-16-verifier-session.md)区分持有配置和真正连接。`--hold` 仅持有内存配置，不读实时原库。按沟通授权可在旧端关闭后另行只读比对四条原作业与 Q0 固定副本。实际许可、卡摘要、候选和回执由 Q 在新端再次核实。未消耗原卡的四次机会。

### S2e 补证

按独立验收所指出的同链证据缺口，Q 仅在隔离副本补测。使用同一终包与[合成工单探针](../../release-output/verifier-session-1216-check/Q/s2e.mjs) `66CC5B393D5D`，旧 discover 结果齐全时可派生两项，删除一个具名结果后均被拒绝。两项合并为同一原属主与同一脚本的一次受审重测。获准时执行一次 Python，保留原候选、AC-1 及原回执，另存新回执后仅复验 AC-2/3。拒绝时不启动进程，停在 issue。同一决定幂等返回，重放不重复派工，冲突及第二次命令申请拒绝。无目标另有独立反例。首次错误预期幂等重放必被拒，保留原记录，改为核实决定、派发和实际执行次数。[最终执行记录](../../release-output/verifier-session-1216-check/Q/s2e-3.log) `1943A5594534` 退出 0，[清单](../../release-output/verifier-session-1216-check/Q/s2e-sha256.txt) `23B2C1B5EFB4`。R2 79 文件聚合未变。

## S4b 正式实测

2026-12-17 沟通交回 [B2](../acceptance/2026-12-16-verifier-session-b2.md) `E42ACFC1E7ED`，软件 S1–S3、S4a 通过。客户已确认复制配置、退出旧端并令启动新版按原指派实测。预留 Q3 内存持有与只读核对，W2 进程检查及原路径切换（仅上述已核终包），Q4 确认切入后方可正式连接并逐单核实、每卡一次。只读复核不明提交，禁止盲重发、增选决定或代签。

Q3 [四行对照](../../release-output/verifier-session-1216-check/Q/q3-precheck.json) `419EF6A2F16B`，停机后无 WAL、SHM 或 journal，四条唯一命中且摘要与 Q0 一致。W2 [同路径切换](../../release-output/verifier-session-1216-check/W/W2/switch.log)于 09:25:39 完成，宿主进程为零，[现场清单](../../release-output/verifier-session-1216-check/W/W2/installed.json) 17,407 件 `28CC11D1A090`，原目录保留在同父 `v2-old`，5,982 件 `EFE7D3D57EC8`。[证据清单](../../release-output/verifier-session-1216-check/W/W2/evidence-sha256.csv) `5D4FAF91C358`。确认运行主机文件 `1B8D122A7B62` 后交 Q4 正式实测。

### 四单正式结果

[正式 MCP 命令及回读](../../release-output/verifier-session-1216-check/Q/q4-mcp.json) `F4F916AC6C61` 与[四条授权原行脱敏证据](../../release-output/verifier-session-1216-check/Q/q4-live.json) `F7A881863469` 对应。下表为北京时间和原候选前 12 位。四单都只提交一次 MCP retry，决定绑定原审批，未另发任务、未代批。A 的旧发现回执不在 MCP 结果的显式脚本中，已据 Q3 原回执及新版预核核对。B、C、D 均各核一份对应原业务自测。

| 原单 | 候选 | 尝试 | 工具调用 | 成功交付的证据 | 停止 | 待验 |
| --- | --- | --- | ---: | --- | --- | ---: |
| A · direct-2f141c57-f790-4b39-855c-bc992b6e1dd9 | c3e7bb32dbe8 | 3 → 4 | 15 | 差异、共享契约、stdout、stderr、实现分段至 621 行 | 09:26:59 | 19 |
| B · direct-f031c7ef-4e25-4cc2-970c-5bd45ee6c3f0 | 64f87fd7d343 | 3 → 4 | 12 | 实现分段至 1000 行 | 09:27:24 | 5 |
| C · direct-67507210-6cba-4651-8b10-333471b5fff7 | a7f0634a2c5a | 2 → 3 | 7 | 差异、共享契约 | 09:27:32 | 14 |
| D · direct-bc7a974c-d756-4aef-9ef4-d703d22f42fe | fe99b2732eb9 | 2 → 3 | 10 | 实现分段至 900 行、stdout、搜索命中 | 09:28:37 | 19 |

每单 4 次 verify_read 被拒绝，反馈 `Invalid evidence request or unseen citation`。成功和拒绝交错，记录均为 corrections=4、stalled=1、timeout=false，超过原纠错上限 3。每单都未成功读到测试源码，未调用 verify_submit，无逐项提交，无补证、报告、写回审批和送达回执。共 0 单自动送达，4 单停在 attention / issue 待处置。通过、缺证、缺陷均为 0，57 项全部待验，不能判作游戏内容未通过。被拒请求仅存参数摘要，原参数和行范围未保存，不能据此判断具体传入了哪一个错误字段。复核期间仅做只读查询，不再续验，出现 v2 记录后禁止直接切回旧包。

[正式与对照证据清单](../../release-output/verifier-session-1216-check/Q/q4-sha256.txt) `E016124B8428`。D 的决定摘要在终端回显中有重复字符，未保留该字符串。提交前客户端内存核对一致，原行另核有且仅有一次匹配批准号的决定。终端回读重复逗号做了规范化，并与四条原行对照，见[说明](../../release-output/verifier-session-1216-check/Q/q4-notes.txt)。

**独立离线对照。** Q 在同一路径加载终包的[冻结读取与预算代码](../../release-output/verifier-session-1216-check/Q/q4-probe.mjs)，[合成六行输入](../../release-output/verifier-session-1216-check/Q/q4-probe.log) `F3BCB7EDF518`。读取 5 至 6 行或从 5 读至末尾成功。终点或起点为第 7 行、空 items 和行内偏移越界均出现与实单相同的通用提示。错误与成功交替，合法新页清零 stalled，corrections 仍累计至 4，此时 stalled=1 并停止。该对照只能解释错误提示的多义性与预算停止条件。

### 正式复核结论

2026-12-17 收到[正式 B2](../acceptance/2026-12-16-verifier-session-b2.md) `899C758AFD46`，以此版为准。S2a 与 S3d 返工，拒绝反馈缺少可操作的错误定位，累计纠错达到上限时也被显示成重复未推进。保留 R2、已切换的新版、每单当前 issue 和完整轨迹。本轮实测结束，不再操作卡片，不派发返工，不放行整体完成。后续需沟通另行交接。
