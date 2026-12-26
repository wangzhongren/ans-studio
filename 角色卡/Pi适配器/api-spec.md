# Pi 公开接口（ANS-RUNTIME-V2 revision 1 / P1）

## 2026-12-26 直交模型恢复

开启 `recoveryEnabled` 时按请求捕获 `recoveryAttempt`。失败只在收轮传 `detail.modelFailure` 封闭字段。核心依据停稳、会话复用、外部交互和自身授权及时限判断重发，Pi 不重开任务。见[变更与自测](docs/change/2026-12-26-delegation-recovery.md)。

## 2026-12-22 查询等待与失联

自动绑定且 `verifierReview.ackRule === 1` 时，Pi 将 SDK 拒绝的原参交给核心 `reject` 核同号重放，返回 `rejectionMessage` 对应的反馈。首笔回显核对本轮实际调用、参数、结果和原文，明确错配报 `conflict`。缺回显和断流不补签。核心发出未确认查询的关联号，由桌面在会话隔离后判断能否重查。Pi 缺少 `agent_settled` 不能报成功。见[变更与自测](docs/change/2026-12-22-review-ack.md)。

## 2026-12-22 直交验收会话 V3 自动绑定

`verifierReview.rule === 3` 时，四查询不传 items，提交不传顶层 id。Pi 在收到正常响应并确认本轮消息后记录工具名、调用号及请求原轮次。仅通过 `ToolExecutionCall.verifierSourceTurnId` 传递来源。SDK 提前拒绝也使用该来源。每个原生会话独立记录，跨轮重号、未知来源和工具名不符均不能归为当前调用。保留原有签收接口，旧 V3 和 V2 如下。见[变更及证据](docs/change/2026-12-22-review-team.md)。

## 2026-12-21 直交验收专用会话 v3

已绑定的内置 verifier 由[运行时核心](../运行时核心/api-spec.md)注入 `verifierSession: true`、`verifierReview` 和五个顺序工具。Pi 复核工具集合、角色、内存会话与当前轮次，收到正常模型响应后用实际 HTTP 请求中的完整用户消息调用 `confirmPrompt`。后续包及补查结果继续按原调用号和内容确认。SDK 在进入处理器前拒绝的调用逐次经 `reject` 回交，错误反馈使用 Model 固定文案。交付不明停止，禁用 SDK 自动重试和压缩重放。见[当前流程](docs/feature/direct-role-capabilities.md)及[变更和证据](docs/change/2026-12-21-evidence-review.md)。

## 2026-12-16 直交验收专用会话 v2

运行时核心通过 `RuntimeProviderOptions.verifierSession === true` 标记已绑定的内置 verifier。Pi 只接受 Model 定义的七个顺序工具，检查确认回调与 SDK 活动清单，强制内存会话和原生能力隔离。工具执行时原样传入 Pi 调用号。私有答复号留在内存，后续请求中调用与结果逐字匹配且 SDK 正常收尾才调用 `confirmVerifierDelivery`。同一会话可补问。详见[变更说明与自测](docs/change/2026-12-16-verifier-session.md)。

## 2026-11-05 T1.1 原生停止事实（owner 已实施，未独立验收）

真实 RoleSession.nativeLifecycle 消费 Model 唯一 RuntimeNativeLifecycle/Facts；每 bind 的 instanceId 与实际 nativeSessionId/roleId/runtime=pi 绑定，coreTurnId 在 raw SDK prompt 开始时捕获并保留。inspect 跟踪 raw promise 最终返回、公开 SDK streaming/compacting/pending getters、tool start/end、自持 MCP transport 的公开 PID/真实 child close。legacy wrapper 原样透传同一 hook。

stopAndInspect 校验 instance/Core turn，再共享一次 abort/shutdown/owned transport close 并有界等待。外层 timeout/SDK settled/abort/dispose 或 close promise 不证明退出；晚到事实仍能读取。没有 MCP 或未启动无 PID 也不推全覆盖。SDK 未提供整树、后台覆盖及 HTTP transport close，processCoverage/treeStatus 仍 unknown、不会报告 quiescent；Git 受管 surface 也保持 unknown。接口与原 abort/dispose API 不变，停止后的旧 native instance 不接新 prompt。精确16/16、关联35/35及7/7的实际范围/首红/指纹见[实施记录](docs/change/2026-11-05_change_direct-role-capabilities-native-stop.md)。

中立类型单一入口是 `src/model/runtime.ts`。`src/provider/pi/session.ts` 显式转出原有 ToolCall/SessionEvent/PromptImage/PromptOptions/RoleSession/RuntimeAdapter、WriteGate/ShellGate、客户/操作者、报告、派发、审读及 Finalize 结果类型；新增 CustomerInputMetadata 也转出。没有第二份类型定义；已删除的 FinalizeBootstrapFn 不重建。

`createPiRuntimeAdapter(options: RuntimeProviderOptions): RuntimeAdapter` 是 Service 生产入口。只接受 runtime=pi；输入工具及交互闸、currentTurnId、storage 直接消费。SDK 仍只在 bindRole 时加载；composeContext 仅渲染角色文本。完整工具定义以注入的 inputSchema/description/promptGuidelines/executionMode/handler 为准；SDK execute 原 signal 与调用 ID 原样交给该 handler。客户 metadata 的取消身份由核心 handler 捕获，本适配器不换为后来轮次 signal。

同名 overload `createPiRuntimeAdapter(options: PiRuntimeAdapterOptions)` 保留旧 gate/projectRoot/skillRoot/provider 配置、交互/报告/派发/审读/shell、sessionDir 与时限用法。只在这个 legacy branch 通过 Pi public tools facade 构造核心工具；其实际 apiKeyEnvVar 也加入共享 shell 凭据剥离集合。旧显式 sessionDir 继续精确指定旧存储目录，供直接消费者兼容；Service 生产入口只用 injected storage 的隔离 nativeDirectory。

`src/provider/pi/tools.ts` 是批准迁移的窄兼容 facade：显式转出 `src/provider/runtime/tools.ts` 的 buildGovernedTools/buildShellEnv、工具名、shellKillSwitch、凭据常量，转出 `src/provider/runtime/schema.ts::describeTool`，工具/结果/options 型引用 Model。没有复制生产 gate、shell spawn 或客户 callback 实现。另一个实际窄 edge 为 `common/pi-adapter/tool-compat.ts` 仅显式转出同一 Core public schema operation，供原私有辅助 describeTool alias 与 name+handler 的 toPiTool 旧测试兼容。生产完整定义不走名称 lookup。生产 real-adapter 无 Core Provider/private common/peer adapter import 或重新构造工具；这些 facade 不授权一般 Provider 平级调用。

原 private helper `toPiTool`、`selectSessionManager`、`sessionFileHasForeignToolChangeBlocks`、`buildGovernanceExtension`、makeRolePrompt/makeRoleSession/wireSettledOnce 保留供既有测试。production hook 带精确 injected-name set：所有非注入名称执行前 block，native bash/write/edit/read 亦拒绝；native builtin tools 关闭，其他扩展发现关闭，构造后实际 active tool names 再核对。旧直接 hook fixture 无 set 时保留原写 gate/shell kill-switch 行为。

持久化：先调用 storage.validateNativeDirectory，再读取本角色 Pi native 文件；新建或迁移写前调用 prepareNativeDirectory。只在 native 无 JSONL 时读 Pi legacyDirectory；只扫描该目录直接子级 Pi JSONL，拒绝文件链接。旧文件复制到 native 后才交 SDK open，ID/上下文保留，SDK 之后不 append 旧角色目录。坏历史没有有效上下文则新建并返回 recovered+warning，不从 Codex/Claude 目录读取。目录链守卫由核心 storage callbacks 单一维护。

`RoleSession.runtime/roleId/nativeSessionId/contextSource/contextWarning` 在真实 SDK 构造完成后给出，Service 可保存实际状态。in-memory=没有持久化；fresh=无可用历史新建；resumed=SDK 管理器投影包含模型上下文并成功构造；recovered=恢复失败/无效历史后重建并附 warning。桌面旧词汇不能直接透传：核心 resumed 对应桌面“已恢复”，核心 recovered 对应“上下文已重建”。ANS replay 不表示恢复成功。

production prompt/abort：Service turn ID 注入到 Pi lifecycle，事件顶层及 detail 使用同一 ID。SDK settled 只暂存，prompt promise 结果确定后才发一次终态；首次明确中止/超时/失败不被清理错误改名。同一轮共享一次 native abort，空闲 stop 为 no-op，原生清理最多900ms，失败隔离会话；legacy direct helper 无 strictLifecycle 仍保留原 fixture 透传行为。等待客户或审核用原注入 InteractionGate 暂停整轮最后兜底。

Pi 时限显式值优先，缺省读旧 ANS_PI_PROMPT_TIMEOUT_MS/ANS_PI_CONSTRUCT_TIMEOUT_MS，再缺省 **300000（检查时限 5 分钟）** / 120000（构造）；Core C1T 现将同值一次注入 inner/outer。**整轮两层时限（客户裁定 2026-10-17）**：`promptTimeoutMs`/`ANS_PI_PROMPT_TIMEOUT_MS` 仅作看护到点检查，**不中止**主 prompt；主 prompt 与 G-5 重发用 `turnLastResortMs`（缺省 3600000，固定无 env，测试可注入），到点错误标记 `TURN_LAST_RESORT`、outcome 仍 `timed_out`；F-3-a 截断收尾补发段仍用检查时限有界。Pi配置的 contextWindow 仍接受旧显式字段或 ANS_PI_CONTEXT_WINDOW，缺省 500000（系统默认值；2026-10-17 客户裁定）并提示。

当前：迁移已实现，Pi 全部199/199（原185+新增14）与全仓strict tsc exit0，最终候选指纹见原记录。跨角色合并验收由各原属主完成。SDK固定 `@earendil-works/pi-coding-agent@1.1.0`，没有真实模型调用、真实 .env/持久凭据写入或提交。原始证据最终见 [P1 记录](docs/change/2026-10-14_change_pi-injected-runtime.md)，当前流程见 [Pi 功能](docs/feature/pi-runtime.md)。


## 2026-10-15 工具及输入事件身份修复

Pi唯一tool_call事件源为SDK tool_execution_start，detail带真实turnId/toolCallId/phase=start；治理拒绝phase=blocked，SDK结果phase=result，两者独立保真。生产Core注入路径Pi关闭自身input echo，消费Core唯一typed prompt-input；direct makeRolePrompt默认兼容旧摘要并提供source/text/imageCount。公共RoleSession形状未改，门禁与handler未改。实际验证与候选指纹见[本次修复记录](docs/fix/2026-10-15_fix_canonical-tool-events.md)。


## PI-A-1 统一工具显示接线（2026-10-15）

生产消费Model实际RuntimeToolEventSource/projector、ToolDefinition.displayInputRule与RuntimeProviderOptions的toolDisplayMode/projectToolEvent/registerToolDisplayProfile/toolDisplayCredentialEnvNames。required-v1缺函数SDK前拒绝，cfg实际选中键/值以同次env快照纯内存登记；legacy直接入口兼容。真实start/hook blocked/native result统一投影；execution只经私有callFacts桥到projector，SDK content和原安全details不新增execution或C对象。未知旧hook不借当前turn，原text/images与metadata双层剥离保持。见[实现及候选证据](docs/change/2026-10-15_change_tool-display-projection.md)。

## 2026-10-17 P3b 判断 agent（「替我审」）judge 模式

依据 PM 评审 `2026-10-17_design_shell-auto-approve-review.md` revision 2 §5.1/§6.1/§7/§十一 P3b。判断会话由编排以一次性非持久化会话创建，适配器只按注入的工具集开会话；只读工具与读取策略的唯一实现归运行时核心 `src/common/runtime-core/shell-judge/`。

**输入面（两面等价）**
- Service 生产入口：`RuntimeProviderOptions{ tools, judgeMode?: true, installedMcpServers: [] }`——工具已由装配层用 `buildShellJudgeTools` 定形，本层纯消费。
- legacy 直接入口：`PiRuntimeAdapterOptions.shellJudge?: ShellJudgeToolOptions`（或 `judgeMode?: true`）；本层自己只调 `buildShellJudgeTools`，绝不调 `buildGovernedTools`。

**判断模式的结构性保证（`src/provider/pi/session.ts` + `src/common/pi-adapter/real-adapter.ts`）**
- 工具面恰为 `judge_read_file` / `judge_list_dir` / `report_shell_judgement`；`judgeMode` 下 real-adapter 校验注入工具名必须全在该集合内，否则构造期抛「判断会话只允许 judge 只读工具」。
- 不构造/不注册 `write_file`、`edit_file`、`read_file`、`run_shell`、`request_confirmation`、`request_choice`、`submit_report`、`dispatch_task`、`report_shell_verdict`、MCP/网络/服务端工具；legacy 判断分支的写门禁置为 deny-all（纵深防御）。
- 不注入 ShellGate、客户交互、回交、派发能力（legacy 分支显式置空；生产分支由 Service 不注入表达）。
- 强制关闭原生能力：忽略 `ANS_PI_SERVER_TOOLS`（不注册 web_search/web_fetch）、忽略 `installedMcpServers`（零 MCP 装配、不加载 pi-mcp）、`noTools:"builtin"`。
- 不持久化：忽略 `storage`/`sessionDir`，会话管理器恒为 in-memory；不写 `.ans`、不写项目文件、不产生聊天/角色状态。`report_shell_judgement` 只把模型原始参数交给注入回调（规范化/合成归编排）。
- 未注入 `shellJudge`/未置 `judgeMode` ⇒ 普通角色会话路径逐字不变（受治理工具、ShellGate、交互/回交/派发、持久化与既有行为一致）。

**测试**：`test/pi-adapter/shell-judge.test.ts`（7 例，离线；假适配器 + pi-ai faux 进程内模型 + legacy 注入面）。专项 297 项 294 pass / 2 既有 Windows symlink EPERM / 1 skip；本角色 typecheck 0 错。

## 2026-10-18 P3b 治理卡判断 agent（「替我审批」/「替我决策」）Pi 接入

依据 PM 评审 `2026-10-18_design_judge-governance-cards-review.md` §六/§十二 P3b（P1 已冻结运行时核心的 `buildGovernanceJudgeTools`、`GOVERNANCE_JUDGE_TOOL_NAMES`、`ALL_JUDGE_TOOL_NAMES`、`GovernedToolsOptions.governanceJudge`）。本角色只做 Pi 侧接入；工具实现、读取策略、规范化与裁决全在运行时核心/编排。

**输入面（两面等价）**
- Service 生产入口：`RuntimeProviderOptions{ tools, judgeMode: true, installedMcpServers: [] }`——Service 注入 `governanceJudge` 时已用 `buildGovernanceJudgeTools` 把工具定形为恰三只治理只读工具，本层纯消费。
- legacy 直接入口：`PiRuntimeAdapterOptions.governanceJudge?: GovernanceJudgeToolOptions`（或沿用 `judgeMode?: true`）；本层只调 `buildGovernanceJudgeTools`，绝不调 `buildGovernedTools`。与 `shellJudge` **恰一**：同时给出在构造期抛「shellJudge 与 governanceJudge 互斥」（假适配器在 `bindRole` 抛同款错误），不静默择一。

**结构性保证（`src/provider/pi/session.ts` + `src/common/pi-adapter/real-adapter.ts`）**
- 治理 judge 工具面恰为 `judge_read_file` / `judge_list_dir` / `report_governance_judgement`；`judgeMode` 下 real-adapter 的 allowlist 改为运行时核心并集 `ALL_JUDGE_TOOL_NAMES`（恰四名：两个 report 工具）；并集**只用于 allowlist，不用于装配**——每次会话实际注入的仍恰是某一方三只工具。非并集工具（`write_file` 等）在构造期抛「判断会话只允许 judge 只读工具」。
- shell judge 会话装配不变：仍只走 `buildShellJudgeTools`，恰三只 `SHELL_JUDGE_TOOL_NAMES`；其行为与 allowlist 语义（三只均被放行）不回归。
- 不构造/不注册写、编辑、shell、客户交互、回交、派发、MCP/网络/服务端工具；legacy 判断分支写门禁 deny-all（纵深防御）。
- 强制关闭原生能力：忽略 `ANS_PI_SERVER_TOOLS`、忽略 `installedMcpServers`（零 MCP 装配）、`noTools:"builtin"`；不持久化（忽略 `storage`/`sessionDir`，会话恒 in-memory）。
- `report_governance_judgement` 只把模型原始参数交给注入回调（不规范化/不裁剪）；规范化、required-read、逐路径机械复核在编排侧。
- 未注入任何判断能力 ⇒ 普通角色会话路径逐字不变（受治理工具、ShellGate、交互/回交/派发、持久化与既有行为一致）。

**测试**：`test/pi-adapter/governance-judge.test.ts`（8 例，离线）：工具集常量（治理恰三、shell 恰三、并集恰四）；假适配器治理模式工具面/未知工具/report 原样/文件未变；两能力互斥；普通路径不回归；真实 faux 适配器 judgeMode 工具面 + 服务端/MCP/持久化关闭；非 judge 工具构造期拒绝；legacy `governanceJudge` 直连分支与构造期互斥。专项 305 项 302 pass / 2 既有 Windows symlink EPERM / 1 skip。


## 2026-10-21 D1 思考等级与请求级兼容

公开 RuntimeProviderOptions/RoleSession 形状不变。reasoningEffort 显式值优先；未设按 SDK 公开模型级/全局设置及版本绑定 PI_1_1_0_DEFAULT_THINKING_LEVEL=medium，统一 setThinkingLevel，覆盖恢复转录旧档位但保留原身份/历史，不写全局偏好。

内部 buildExplicitRuntime 的可选 compatibility 状态只为本角色 bindRole 装配使用。原 ReasoningDegradeOptions/REASONING_DEGRADED_SUMMARY 与 makeRolePrompt.reasoningDegrade 已删除；外部生产消费者不依赖这些测试接缝。替换为 SDK 公开 ProviderStreams + fetch 的当前请求兼容，不能再调用两次 native.prompt。同一 provider 调用去参后 SDK transport retry 也沿用去参；正常助手结果才确认当前 model/provider/baseUrl 的活会话兼容。拒绝识别仅 400/422 的明确 thinking 参数/值拒绝，保存设置不变。

system 消息只在活动 prompt 中发出，reasonCode=PI_REASONING，state=configured/compatibility-attempt/compatibility-confirmed/budget-clamped/thinking-disabled。普通消息正文仍为 summary，无公共新字段协议要求。默认预算保护与显式相同，high/xhigh 不增加预算或 maxTokens。实现、真实 SDK 测试与边界见[修复记录](docs/fix/2026-10-21_fix_reasoning-compatibility-and-default.md)。

## 2026-11-05 C4a 治理权力矩阵：`contextSections` 提示段（implemented-unverified）

依据 P1.1 §4.3.1、团队计划 §4.3 C4a 与 PM 裁决 P-1/R-5/R-6/R-7。**状态 `implemented-unverified`（未独立验收；不写 verified）。**

**输入（单一通道，R-5）**
- 生产入口：`RuntimeProviderOptions.contextSections?: readonly string[]`（C2 冻结，运行时核心主属；Service 仅在已定义时透传）。
- legacy 直接入口：`PiRuntimeAdapterOptions.contextSections?: readonly string[]`；假适配器选项同名（仅测试面）。
- 不新增第二字段/第二类型/第二承载通道；`undefined`、`[]`、`[""]`、`["", ""]` ⇒ 系统提示逐字不变（R-7：过滤 `section.length > 0`）。

**固定插入位置（两处 `renderSystemPrompt` 同步，分别断言）**
- `src/provider/pi/session.ts::renderSystemPrompt`（假适配器与公开外壳 `composeContext`）与 `src/common/pi-adapter/real-adapter.ts::renderSystemPrompt`（真实适配器 `composeContext` 与 `bindRole` 的 `ResourceLoader.systemPrompt`）统一为：
  `# 角色 → cardText → ## 边界来源 → boundarySource → contextSections → 已安装技能节`。
- 非空元素按原顺序以 `\n\n` 连接；技能节缺省时提示段为末尾。只做哑拼接：不 trim/不清洗/不截断/不解析；数据化包裹/清洗/限长由矩阵 Service（C1b）渲染、编排（C3）注入。
- `governance_matrix` 工具与 `promptGuidelines` 不进系统提示拼接，仍随注入的 `ToolDefinition` 透传（不变）。

**判断会话防御（P-1/R-6）**
- `shellJudge`/`governanceJudge`（假适配器与 legacy 外壳）或 `judgeMode === true`（公开外壳与真实适配器）成立时，即使误传 `contextSections` 也置空、不拼接。
- 四个调用点：`pi/session.ts` 假适配器 `composeContext`、公开外壳 `composeContext`、`real-adapter.ts` `composeContext`、`real-adapter.ts` `bindRole` 的 `ResourceLoader.systemPrompt`。该守卫只做包含性防御，不改变注入范围/工具面/权限。

**测试与证据**
- `test/pi-adapter/governance-matrix-context.test.ts`（10 例，10/10 pass）：两处实现固定位置、多段保序、缺省/空数组/空串逐字不变、判断会话误传不拼、数据化文本逐字透传。
- pi-adapter 全量 40 文件：346/343/2/1（exit 1；2 项为既有 Windows symlink EPERM，新增失败/skip=0；`write-sequencing.test.ts` 排除）。
- T2：`npm run typecheck` exit 0；T3 全量 4,130/4,103/9/18（9 项既有 EPERM；新增确定性失败 0、新增 skip 0）。
- 候选：HEAD `0418746ae9f2ed20f389c26da34ef55840febfe6` + 工作树快照 `839b922f…`。实施记录见 [`docs/change/2026-11-05_governance-authority-matrix-pi-adapter-implementation.md`](docs/change/2026-11-05_governance-authority-matrix-pi-adapter-implementation.md)。

## 2026-11-07 P1-B 应用中介工具面事实（implemented-unverified）

依据 P1.6 §4.3/§4.6 Pi 行、团队计划 §7.2 与 P1-A 冻结接口（`src/model/runtime.ts`；本角色只读消费，未改形状）。

**接口**：真实 Pi `RoleSession` 新增可选 `inspectApplicationToolSurface(): RuntimeApplicationToolSurfaceFacts`。仅当 `makeRoleSession` 同时收到 **bind 提供的 `nativeObservation`** 与**实际构造面快照**（`RoleSessionDeps.applicationToolSurface`）时才存在；缺一 ⇒ 方法缺席（fail-closed，无 bind/observation 即无事实）。

**字段来源（报告面 = 实际构造面）**
- `source:"application-mediated-tool-surface"`、`runtime:"pi"`、`factory:"pi-custom-tools"`、`status:"observed"`、`reasons:[]`。
- `nativeInstanceId` = 本会话 `nativeLifecycle.instanceId`（同一 `randomUUID`）；`roleId` = bind 的 `role.id`；`observedAt` = 构造期快照时间。
- `appTools` = 实际 `customTools` 名（与注入 `governedTools` 逐项同源；`getActiveToolNames()` 超面即构造失败现状不变）。
- `foreignMcpServers` = 实际解析并注入 MCP 扩展的白名单 server 名（原名、精确枚举；Pi 无 ANS 自有 MCP；judge 会话强制零 MCP）。
- `nativeBuiltinTools` = `[]`（生产固定 `noTools:"builtin"`）；接缝不硬编码——若传入非空则如实上报（供包装层 fail-closed）。
- 同源对照（`customTools ↔ governedTools`、解析白名单 ↔ 注入声明）不一致 ⇒ 不提供事实；返回值与构造快照均为副本，不随调用方改写漂移。

**范围/边界**：只描述应用注册面，不是 native 进程/传输/效果闭包证据；不改变工具注册、`noTools`、门禁/扩展、MCP/服务端工具、权限、hook、持久化、prompt/abort/dispose。生产 Service 路径（`RuntimeProviderOptions` 含 `tools`）直接返回真实会话；gate-based legacy `wrapSession` 未转发本可选方法（该文件不在本节点写集，已记录）。

**验证**：`test/pi-adapter/application-surface.test.ts`（5 例：无 observation/构造面 fail-closed、桩件报告面=构造快照与身份绑定、nativeBuiltin 如实上报、真实 faux bind 的注入工具面、非空外来 MCP 精确枚举）。pi-adapter 40 文件同口径写前/写后 352/349/2/0/1（2 项既有 EPERM、1 源内 skip；`write-sequencing.test.ts` 按 B0 排除）；含新测试 41 文件 357/354/2/0/1；`npm run typecheck` exit 0。证据见 [`docs/change/2026-11-07_P1-B_pi-application-surface-evidence.md`](docs/change/2026-11-07_P1-B_pi-application-surface-evidence.md)。**未独立验收；未运行真实模型。**

## 2026-11-07 E0 delta P-1/P-2/P-3：服务端工具启用即 fail-closed + `wrapSession` 条件转发（implemented-unverified）

依据 E0 契约 `docs/planning/2026-11-07_design_runtime-gate-role-module-contract.md`（`3830fe636849a89e5f604546420cffc0e78f862ab1e345cf4904b91ae1ed04b9`）§9.1/§9.2/§9.3 与 §11 Q7/Q8、P1.6 §4.6/§5.2 Pi 行。**状态 `implemented-unverified`（未独立验收；未运行真实模型）。**

**P-1（`src/common/pi-adapter/real-adapter.ts`）**：`ANS_PI_SERVER_TOOLS` 解析后 `enabled.length > 0` ⇒ `bindRole` **不提供** `applicationToolSurface` ⇒ `inspectApplicationToolSurface` **方法缺席**（首选方案；不伪造 `status:"unknown"` fact、不新增 Model 字段）。理由：server tools 由扩展在 provider 请求 wire 上声明，既不进 `customTools`（不进 `appTools`），也不是 native builtin（`nativeBuiltinTools` 仍 `[]`）——冻结事实无法证明「应用默认注册面 + 无额外 native/服务端工具通道」。方法缺席 ⇒ Service 包装层 `composeRuntimeApplicationMediation` 的 `isRuntimeApplicationToolSurfaceFacts` 判假 ⇒ `applicationMediation` 缺席 ⇒ 派发父门 fail-closed（本节点只验证适配器层，未改 Service）。默认关闭 ⇒ 既有同源判定与 P1-B 事实逐字不变。另记内部诊断码 `pi-provider-server-tools-enabled-unverified`（`state:"unverified"`、`count`；仅诊断，不是 Model 字段/公开事实）。判断会话强制 `enabled:[]` ⇒ 不受影响。

**P-2（`src/provider/pi/session.ts::wrapSession`）**：按 `inner` 实际存在性**条件转发**可选方法并绑定 `inner`（`inner.inspectApplicationToolSurface.bind(inner)`）；`inner` 无该方法 ⇒ 属性保持缺失（不伪造）。生产路径（`RuntimeProviderOptions` 含 `tools`）仍直接返回真实会话、不包 wrapper；legacy CLI/facade 由此与生产在应用面证据上一致。`wrapSession` 自本日起导出**仅供接线测试**（与 `real-adapter.ts::makeRoleSession` 测试接缝同口径），不是公共契约扩展。

**P-3（测试）**：`test/pi-adapter/e0-server-tools-and-wrap-session.test.ts`（4 例，离线、不跑真实模型）：① server tools 启用 ⇒ 真实 `bindRole` 方法缺席（own-property 亦不存在）+ 诊断码恰一条；② 默认关闭 ⇒ 事实与 P1-B 一致（guard 通过、`status:"observed"`、`appTools`=实际注入名、身份绑定）；③ wrapper inner 有方法 ⇒ 绑定转发、结果逐字段一致；④ inner 无方法 ⇒ 属性缺失。既有 Pi 事实测试（`application-surface.test.ts` 5 例）保持通过。

**验证**：Pi 套件（排除 `write-sequencing.test.ts`，B0 既有挂起）写前 41 文件 **357/354/2/0/1**；写后**同一 41 个既有文件**仍 **357/354/2/0/1**（逐项一致），含新测试的 42 文件 **361/358/2/0/1**（新增 4 tests / 4 pass；2 项既有 Windows symlink EPERM 逐条一致；skip 1 不变）；新测试单跑 **4/4**；`npm run typecheck` **exit 0**。证据见 [`docs/change/2026-11-07_E0_pi-server-tools-and-wrap-session-evidence.md`](docs/change/2026-11-07_E0_pi-server-tools-and-wrap-session-evidence.md)。**未改** `src/model/**`、`src/service/**`、其他适配器、`trunk-runtime.ts`、`src/provider/runtime/**`、T1 三文件、角色卡/边界/YAML/changelog、`docs/scheduling|acceptance|communication|planning`。
