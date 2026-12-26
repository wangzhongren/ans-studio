# Claude 适配器实现报告

**[关闭前故障观察](docs/change/2026-12-26-delegation-recovery.md#清理前保留故障)** 直交启用恢复后，每次请求捕获核心传入的 observeModelFailure。收到已匹配本次请求且无歧义的错误 result 时，在 closeEngine 之前同步通知至多一次，仅含 version、category、可选 status 和 attempts。该通知不含停止或重发资格。合成错误、迟到或错轮结果不触发该通知。

**[直交收尾核对](docs/change/2026-12-26-delegation-recovery.md#二轮核对)** 失败结果的 user_message_uuid 或单元素 user_message_uuids 必须对应原生提交的同一 SDK 输入，提供两者时需一致。消息流收尾按实际完成、宿主中止及首次故障起的原窗口判断，不因关闭工具通道而提前结束等待。纯文本输出会阻止重放。工具已发出或终态归属不明时，同时不能向核心报告可用于接管的停止事实。

**[直交模型恢复](docs/change/2026-12-26-delegation-recovery.md)** 核心传入 recoveryEnabled 与 recoveryAttempt 时，每次调用捕获尝试号并标在顶层事件。SDK 合成错误不作正文或签收，系统心跳不投递。失败及 SDK 内部恢复后的 settled.detail.modelFailure 使用 RuntimeModelFailureEvidence。SDK 的 api_retry 以可见通知计数，记录首次故障时间。仅当原生输入与单一结果匹配、查询已关闭、消息流已结束、无清理错误或在途工具，并且可重建首轮上下文且无交互或输出时，失败才可交核心判断重发。此模式停用下文的本地兼容改写和请求重试。SDK 未提供的状态码和服务等待时间不推测。

**[按组进展计时](docs/change/2026-12-22-review-receipts.md)** 仅 verifierSession 为 true 且 verifierReview 的 rule、ackRule、receiptRule 分别为 3、1、1 时，整轮不设固定上限，主机核对已签收进展。下文一小时上限适用于其他会话。首字节、流空闲、离线窗口、构造时限及取消均不变。

**[补查签收](docs/change/2026-12-22-review-ack.md)** 当 verifierReview.ackRule 为 1 时，reject 的第五参数为原始助手调用参数，不带适配器令牌。通过 rejectionMessage 取等待反馈，重放时重新核对原参。原文、调用或会话身份明确错配才报 conflict。缺回显与断流不合成签收或成功收轮。是否能作废和补查由运行时及桌面主机核准。

**[分组验收 v3](docs/change/2026-12-22-review-team.md)** 仅 verifierReview.rule 为 3 时，使用核心提供的五项自动绑定工具。四查询省略 items，提交省略顶层 id。交给 handler 的 verifierSourceTurnId 位于参数对象 args 之外，来自 PreToolUse 原生提示对应的 coreTurnId。一次性上下文、已核调用号或参数不匹配时不执行。签收和本地拒绝仍用原轮号。回执号仅供内部交付确认。

**[直交验收 v3](docs/feature/direct-role-capabilities.md)** 核心同时传 verifierSession、verifierReview 和五项工具。UserPromptSubmit 去掉本轮传输标记后保留完整用户消息，响应流按 UUID、原生会话和消息号关联，成功结束后才调 confirmPrompt。下一份响应确认先前成功回显的原文，再处理当前调用。按助手块顺序调用 reject 报告本地拒绝，单批至多执行一次有效调用。

**[直交验收 v2](docs/change/2026-12-16-verifier-session.md)** 只允许内置 verifier 在 `verifierSession: true` 下使用核心提供的七项工具。SDK 初始化目录需匹配且 ans 服务已连接。该模式使用 PreToolUse 的原始 tool_use_id。仅同一活动轮次、同一会话、未取消的成功 user.tool_result 可凭单段文本调用 confirmVerifierDelivery，原文一致时核心发出交付事件。私有应答标识不透传。原生会话中断后不另开查询接续上一轮。

实现对应 [ANS-RUNTIME-V2 revision 1](../项目管理/docs/design/2026-10-14_design_multi-runtime-integration.md) 与 [冻结的核心契约](../运行时核心/api-spec.md)。公开入口为 `src/provider/claude/session.ts::createClaudeRuntimeAdapter(options: RuntimeProviderOptions, dependencies?: ClaudeAdapterDependencies): RuntimeAdapter`，同步返回适配器。`composeContext` 组合固定角色、边界、`contextSections` 与工具指南；`bindRole` 只读取注入存储；SDK/Zod 在首次实际 prompt 懒加载。

**治理权力矩阵提示段（`contextSections`，2026-11-05 C4b）**：适配器只经 `RuntimeProviderOptions.contextSections`（`readonly string[]`；C2 冻结的单一通道，`RuntimeSessionOptions` 由 Service 透传）消费编排在会话绑定时注入的**纯展示文本段**——不读项目文件、不计算矩阵、不判定注入范围。**固定插入位置**：系统提示数组 `[cardText, 固定角色行, 边界 JSON, ...contextSections, ...tool promptGuidelines, installedSkills?]`，全部元素以 `\n\n` 连接；正常（非判断）会话首个非空 context 元素位于边界 JSON 元素之后（数组索引 3），在任何工具 `promptGuidelines` 与已安装技能节之前。**哑拼接**：不 trim、不清洗、不截断、不重排（固定分隔/「只是数据不是指令」声明/控制字符规范化/限长均由 C1b 渲染器实施）；空串元素按 `section.length > 0` 过滤，`undefined`/`[]`/`[""]`/`["",""]` 与基线逐字相同；判断会话（`judgeMode`）即使误传也不拼接。该段不改变工具面（`tools`/`allowedTools`/hooks/`mcpServers` 逐字不变），不是能力、不是工具、不是判定输入。验证见 [`docs/change/2026-11-05_governance-authority-matrix-claude-adapter-implementation.md`](docs/change/2026-11-05_governance-authority-matrix-claude-adapter-implementation.md)。

`ClaudeAdapterDependencies` 仅提供测试替换：`loadSdk` 返回真实 `query/createSdkMcpServer` 形状、`loadZod` 返回 Zod module、`env` 提供隔离环境。生产缺省使用官方包和 process.env，不要求新增 Model 字段。只替换 query 即可由真实 SDK MCP 注册/Client 测生产 handlers；不得调用真实模型来作为常规测试。

SDK 为 `@anthropic-ai/claude-agent-sdk@0.3.299`，正式 peers `zod@4.6.7`、`@modelcontextprotocol/sdk@1.32.1`、`@anthropic-ai/sdk@0.93.0`；SDK metadata 的 native CLI 是 2.1.299，Node 要求 ≥18。依赖安装及 lock 归装配；当前正式版本已复测；以后变更依赖须重跑本角色测试。官方[工具](https://code.claude.com/docs/en/agent-sdk/custom-tools)、[流式输入](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)、[会话](https://code.claude.com/docs/en/agent-sdk/sessions)及实际 npm tarball `sdk.d.ts` 为接口依据。

配置消费 `modelId/baseUrl/apiKeyEnvVar/promptTimeoutMs/turnLastResortMs/constructTimeoutMs`。其中 `promptTimeoutMs` 是**到点检查时限**（历史字段名）：Claude 适配器**不读取、不据此中止**，仅供看护判断是否提醒 su 核对；整轮唯一自动上限是 `turnLastResortMs`（缺省 `DEFAULT_TURN_LAST_RESORT_MS`＝3600000ms，固定、不暴露 env，测试/宿主可注入小值），到点中止并以 `TimeoutError`＋`label:"本轮最后兜底"`＋`code:"TURN_LAST_RESORT"` 标记；`constructTimeoutMs` 仍是构造期单步时限（未变）。环境在适配器构造时复制；认证、endpoint、model和redaction使用同一快照，保存新profile不会改变旧session。环境对应 `ANS_CLAUDE_MODEL` 可选（空为 SDK 默认）、`ANTHROPIC_BASE_URL` 可选（HTTP(S)，拒绝 userinfo）、`ANTHROPIC_API_KEY` 必需（自定义 apiKeyEnvVar 显式映射为此字段）。不接受订阅/OAuth/AUTH_TOKEN 回退。子进程 env 是基础字段 allowlist 加当前 API key/endpoint/独立 config 根，其他 runtime 秘密和 provider 开关不继承。消息/错误用共享全部 credential keys 值净化；handler 异常不透传原文。

实际 SDK Options 为 `tools:[]`、精确 `allowedTools`、`settingSources:[]`（单数）、`strictMcpConfig:true`、`skills:[]/plugins:[]`、`settings:{disableAllHooks:true}`、`extraArgs:{'disable-slash-commands':null}`。SDK MCP server 的 `instance.registerTool` 支持完整 Zod object；JSON Schema 使用严格支持集与真实 Zod `fromJSONSchema` 转换，不截取 root shape，因此 required/optional/union/嵌套/additionalProperties 保留。未知关键字、类型或 required 引用不声明属性明确拒绝。所有 MCP handler 顺序执行，只调用传入的 ANS handler；PreToolUse 必须匹配精确工具名及 `mcp_server={name:'ans',source:'sdk'}`、有效活动轮次，否则 deny；未知 canUseTool 请求 deny。工具事件 detail 用 `toolName/toolCallId`，call ID 包含 ANS turn ID 与原始 native tool_use_id。

`RoleSession.prompt` 支持连续轮次与 PNG/JPEG/GIF/WebP 输入图片。一个活 query 承载多条消息；SDK transport UUID 独立于公共 turnId。每轮只发一次 settled，detail 为 `{outcome,turnId,cleanupError?}`，outcome 为 completed/failed/aborted/timed_out；`timed_out` 仅表示**本轮超过最后兜底被中止**，settled 摘要为「Claude 本轮超过最后兜底（Nms），已中止」（与看护到点检查明确区分）。等待 InteractionGate 时整轮最后兜底暂停（按有效运行时间计），客户等待不消耗兜底。stop 先中止该轮 signal，再有限等待 interrupt/close；关闭和 late handlers 不能用下一轮信号，不能回交 late 成功。dispose 幂等并清理临时原生配置。报告/派发成功取决于注入 handler 回执，不从 settled 推导任务完成。

持久化使用注入 storage 的 `validateNativeDirectory/readLatest/prepareNativeDirectory` 及精确 nativeDirectory。SDK `CLAUDE_CONFIG_DIR` 指向该独立根，不能探测共享全局 session；索引和 ANS replay 由 Service 维护。无 storage 时只使用临时配置根和 `persistSession:false`，不创建项目 `.ans`。读取 ID 不标 resumed；只有对应 ID 的成功 SDK result 后才更新。恢复未确认且本轮失败时清除 native ID、附 warning，当前输入不自动重试；下一条明确输入新建上下文，状态 recovered 保留 warning。ANS 回放不构成原生恢复。

原生 MCP 必需 mitigation：`server.timeout=2147483647`、`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0`。ANS prompt deadline 暂停，但 SDK 的硬工具 timer 无禁用接口，客户原生等待仍有约 24.8 天上限；到期不授意、不伪造报告。依据[官方 MCP timeout](https://code.claude.com/docs/en/mcp)。

原生 CLI 2.1.299 已实测：`bare` 会抑制显式 SDK hooks，因此生产移除 bare，改用已验证的 `settings.disableAllHooks:true` 禁用设置文件及插件 hooks，同时保留显式 SDK callbacks。native `prompt_id` 与发送的 SDK input UUID 不同。适配器为每条 wire 输入添加只由自身生成的首行 UUID 标记；UserPromptSubmit 仅从首行查找已登记的原始 Turn，消费后再将 native prompt_id 关联该 Turn，没有 latest/submitting fallback。GUI 和 ANS replay 保留原始输入；受控事件、错误和工具消息清除标记。PreToolUse 校验此 native 映射及精确 SDK server 后，通过 `updatedInput + permissionDecision:'allow'` 写入随机单次 `__ans_call_context`，绑定原始 native tool_use_id/turn/hook signals。MCP handler 消费 token、剥离保留参数，组合原始信号和 native RequestHandlerExtra.signal；未知、重放、过期或无原始上下文的调用失败。公共 schema 保留键冲突拒绝。标记和 nonce 都只关联请求，ANS handler 才执行权限判断。

当前正式包测试 **20/20**、`npx tsc --noEmit` 通过。独立真实 bundled CLI 严格 loopback 探针通过：两条相同输入触发4个本地假 Messages 请求、2个 UserPromptSubmit、2个 PreToolUse、2次真实 MCP handler；updatedInput实际改写参数，两个init工具目录都只含ANS工具。探针使用假凭据，未调用真实模型/账号；最终项目全链路由集成与测试属主继续验收。详见[当前功能](docs/feature/claude-session.md)、[初次证据](docs/change/2026-10-14_change_claude-runtime.md)及[原生修复验证](docs/fix/2026-10-14_fix_claude-native-hook-identity.md)。



2026-10-15 CLAUDE-A-1：已接入A4。RuntimeProviderOptions.toolDisplayMode=required-v1要求projectToolEvent/registerToolDisplayProfile在工厂构造时为函数，否则SDK前拒绝；bindRole仅登记实际apiKeyEnvVar及toolDisplayCredentialEnvNames在同一构造快照选中的键值，纯内存无日志。handler-start/handler-result交原publicArgs、tool.displayInputRule、真实ToolResult.message/execution或Error.message；投影对象直接入队，不经旧summary redactor二次改写身份。原SDK content仍仅现有redact(message)，execution不入SDK。无原Turn的PreToolUse只CALL_CONTEXT_UNATTRIBUTED诊断，权限仍deny。standalone缺省mode保原工具事件；投影异常仅固定安全诊断。C inputProvenance/inputPresentation/onDeliveryProgress由Core先剥离，原模型输入/图片不变。28/28、真实本地回环和tsc通过，见[本轮证据](docs/change/2026-10-15_change_tool-display-projection.md)；未测在线模型与最终桌面。

2026-10-16 G-3 联网搜索期1：新增能力位 `ANS_CLAUDE_WEB_SEARCH`（构造期 env 快照读取；`1`/`on`（trim、忽略大小写）=开，未设/`0`/`off`/其他=关，默认关）。关时 `tools`/`allowedTools`/hooks/消息泵与现状逐字一致。开时实际 Options 为 `tools:["WebSearch"]`、`allowedTools:[...ANS名,"WebSearch"]`；PreToolUse 对无 `mcp_server` 的内置 `WebSearch`、绑定活动轮且信号均未中止时返回 allow 且**不注入 `updatedInput`**（模型原文 query 不改写、无 `__ans_call_context`），未绑定/延后/他工具仍走原 deny 兜底与 blocked；`canUseTool` 拒一切兜底不变（SDK 亦确认 bare allowedTools 先于 canUseTool，hook deny 先于 allowedTools）。消息泵仅开时消费：assistant `tool_use(WebSearch)`→`native-start`（`input:{rule:"none",args:原文}`、`toolCallId=turnId:tool_use_id`、Engine.nativeCalls 映射随轮清理）；user `tool_result`→`native-result`（string/数组 content 归一 `text|unsupported`，`isError`→denied）。网关不认/预算/截断均如实 tool_result、不毁轮次；不发 assistant 文本行。32/32、typecheck 0、全量 0 新红、真实 bundled CLI 回环 probe 5/5（三相位；PreToolUse 对内置 WebSearch 已实证分发、侧查询无 `web-search-2025-03-05` beta、400 后 CLI 自动 beta 回退重试一次）；客户真网关 side-query 与桌面呈现未验，见[实施记录](docs/fix/2026-10-16_impl_web-search.md)。

2026-10-17 停止语义：`RoleSession.abort()` 先 `turn.controller.abort()`，再有限等待 `query.interrupt()` 并执行 `closeEngine(current)`。SDK 已关闭查询时 `interrupt()` 以精确消息 `Query closed before response received` 拒绝（bundled SDK 内为无 code 的 plain Error），表示查询已不在、停止已生效，按「已中止/已关闭」处理，**不向外抛**；其他 `interrupt()` 拒绝照旧抛出，不放宽。`closeEngine` 自身失败留在 `teardownError` 时照旧抛出（真清理失败不吞，且优先于 interrupt 拒绝）。`closeEngine(current)` 关闭引擎时以 `AbortError` reject 当前活动 turn，保证 `prompt()` 一定 settle，不依赖 signal 路径。判定抽为 `src/common/claude-adapter/lifecycle.ts::isQueryClosedError`。

## 判断模式（`judgeMode`：shell 判断「替我审」与治理卡判断「替我审批/替我决策」）

`RuntimeProviderOptions.judgeMode === true` 时进入只读判断会话。Service 在注入 `shellJudge` **或** `governanceJudge` 只读能力时置位，并把 `installedMcpServers` 置空；适配器自身再做防御性收口。两者互斥由 Service 入口检查。普通角色会话（`judgeMode` 缺席）**逐字不变**，包含上述停止语义。

**工具面（结构性只注册一个冻结三件套）**：`options.tools` 必须**恰**为下列之一——shell 判断 `judge_read_file`/`judge_list_dir`/`report_shell_judgement`（运行时核心 `buildShellJudgeTools`），或治理卡判断 `judge_read_file`/`judge_list_dir`/`report_governance_judgement`（`buildGovernanceJudgeTools`，2026-10-18 PM 评审 §6.2）。工厂、`bindRole` 与新建引擎前各校验一次（`src/common/claude-adapter/judge.ts::assertClaudeJudgeToolSet`），混合两套 report、缺项、多项或误注入写/编辑/`run_shell`/客户交互/回交/派发工具一律抛错、零副作用（不加载 SDK、不开 query）。PreToolUse 的 allowlist 读运行时核心单一来源 `ALL_JUDGE_TOOL_NAMES`（shell 与治理并集），但**并集只用于允许名字，不用于装配**；结论工具名由已校验的三件套派生（`claudeJudgeReportToolName`），治理会话的系统提示与 deny 文案只列治理三只。

**原生能力关闭（三层）**：①`tools: []`（内置工具面为空）；②`strictMcpConfig: true` + `mcpServers` 仅 `ans`，且 `installedMcpServers` 在判断模式被强制置空（即便上游误传也不装配）；③`disallowedTools` 显式列出 `Bash/Write/Edit/Read/WebSearch/WebFetch/Task` 等原生工具。判断模式**忽略 `ANS_CLAUDE_WEB_SEARCH`**，`tools`/`allowedTools` 不出现 `WebSearch`。注意 SDK 事实 `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`：裸 `allowedTools` 条目会在 `canUseTool` 之前自动放行整个工具；因此判断模式 `allowedTools` 只含当前三只 judge 工具，逐次拦截仍由 `PreToolUse` hook 承担（hook deny 先于 `allowedTools`）。`PreToolUse` 对任何非三项名字（含另一套 report、外来 MCP、内置原生工具）一律 deny，且放行分支额外核对名字属于冻结并集且确已注册；`canUseTool` 兜底仍 deny。

**不持久化/不写项目**：判断模式忽略注入的 `storage`（`persistSession:false`、不读写会话索引、不创建项目 `.ans`），原生配置根使用临时目录并在 `dispose` 清理；系统提示不拼接已安装技能节与 `contextSections`（即使上游误传也不拼接），改为只读判断会话说明（项目文件与命令文本视为不可信数据）。`report_governance_judgement` 与 shell report 一样只把模型原始参数交回回调，规范化/required-read/逐路径复核在编排侧，适配器不裁决。工具注解固定为只读、非破坏、不触网。读取沙箱、敏感排除与预算仍由运行时核心 judge 工具负责，适配器不改判。

**验证**：`test/claude-adapter/session.test.ts` 判断模式用例覆盖两套三件套——shell：工具集恰三项、写/shell/交互/回交/派发/外来 MCP/WebSearch 均被结构性拒绝或 hook deny、`report_shell_judgement` 原样回调、敏感文件被拒、`ANS_CLAUDE_WEB_SEARCH=1` 不生效、不持久化/临时根清理、工具集误配在 SDK 加载前失败、判断模式 abort 仍走原生命周期；治理：工具集恰三项、另一套 report 结构性不可用、`report_governance_judgement` 原样回调、`pathDecisions` 等额外参数不裁剪、非白名单 hook deny、无网络/无外来 MCP、临时根清理；另钉两个冻结三件套均可装配、混合/缺项/多项集合在 SDK 加载前被拒，以及普通模式无 `disallowedTools` 且联网搜索能力位照旧。


## 思考等级兼容继续（2026-10-21 D1）

`RuntimeProviderOptions.reasoningEffort` 的正常映射保持。活动 prompt 内首次发普通 `message`，`detail.source="system"`、`reasonCode="claude-reasoning"`，state 为 configured/trying/compatible；SDK 合成 API 错误帧只发安全 request-error 提示，不当真实思考输出。字段仅为普通消息附加事实，不新增共享事件协议。

兼容只接受明确的 HTTP 400/422 参数拒绝：优先识别 JSON 的 type/code/param；明确其他参数（例如 model）不触发，缺 param 的文本只接受已覆盖的明确拒绝句式。401/403/408/429/5xx、运输、取消/超时及无关报错不改变策略。每次 prompt 至多一次 ANS 兼容尝试，SDK 自身重试不变。

兼容引擎省略 SDK effort/thinking，并在其局部 env 设置 `CLAUDE_CODE_EFFORT_LEVEL=unset`、`CLAUDE_CODE_DISABLE_THINKING=1`；真正省略请求体字段由真实 SDK 回环钉住。成功才确认当前活会话兼容，失败/取消后下一轮原配置不变，不写 `.env` 或主进程环境。正常输出/工具启动后不整轮重放；副作用保护包括 ANS handler 执行前以及三类工具 PreToolUse 放行前。

模型能力钳制和 SDK 原生恢复/失败语义保持；没有引入跨会话缓存、模型能力表或 UI 改动。详见 [修复记录](docs/fix/2026-10-21_fix_reasoning-compatibility.md)。

## T1.1 原生生命周期事实（2026-11-06）

`bindRole()` 返回既有 Model `nativeLifecycle` hook（instanceId/inspect/stopAndInspect），不新增 Model 字段。捕获实际输入的 coreTurnId；真实 SDK hook 绑定 nativeTurnId/nativeSessionId；原生result或消息泵终结才 raw-settled；activeTools追踪实际 handler Promise 与可见 native start/result。stop 校验 instance/最后轮次并有界等待，重复请求不制造终态。SDK Query无PID/整树/退出事件/HTTP完成可等待接口，processCoverage始终unknown，绝不由close:void/abort/dispose/空processes推停稳。当前不能据此放行正常Claude stop/restart或Git受管面。精确session 61/61，主tsc exit0，原失败与Windows等价Node/junction夹具细化见[变更记录](docs/change/2026-11-05_change_direct-role-capabilities-native-stop.md)；[当前流程](docs/feature/native-stop.md)。

## P1-B 应用中介工具面事实（2026-11-07）

`bindRole()` 返回的 `RoleSession` 新增可选 `inspectApplicationToolSurface(): RuntimeApplicationToolSurfaceFacts`（P1-A 冻结形状；本适配器只产出事实，不判定门、不实现包装层）。事实在本次引擎**实际构造成功**（ANS MCP server 已逐工具 `registerTool`、`sdk.query()` 已创建）后产生：`appTools`＝每个 `server.instance.registerTool` 成功返回后才收集的 ANS 工具名（与 `options.tools` 同集合的裸名）；`foreignMcpServers`＝实际注入 `mcpServers` 的 `installedMcpConfigs` 键（不含适配器自有的 `ans`；判断模式强制为空）；`nativeBuiltinTools`＝与 `queryOptions.tools` 同源的 `webSearchEnabled ? ["WebSearch"] : []`（`ANS_CLAUDE_WEB_SEARCH=1/on` 时计入；判断模式强制关闭）；`nativeInstanceId`＝`nativeLifecycle.instanceId`（每次读取复核一致）；`roleId`/`runtime`/`factory`＝本会话/本适配器常量；`observedAt`＝构造时刻真实 ISO 时间；`reasons: []`。未构造任何引擎或身份不一致 ⇒ 返回结构合法但 `status:"unknown"` 的不可用事实（不抛错、不虚构），包装层据此保持 `applicationMediation` 缺席（fail-closed）。工具注册/`allowedTools`/hooks/权限/停止路径与 SDK 懒加载逐字未变。启用 WebSearch 时 `nativeBuiltinTools` 非空，应用中介路径不成立（N22，客户可见限制）；外来 MCP 允许非空但必须精确枚举（N26）。验证：`test/claude-adapter/application-tool-surface.test.ts` 6 例（实际构造面=报告面、WebSearch 开/判断模式强制关、外来 MCP 非空与空配置、双会话身份绑定、注册失败不产生 observed、与冻结包装层组合的正例与 WebSearch/漂移拒绝）；claude-adapter 116→122/122/0/0 exit 0（新失败 0、新 skip 0）、typecheck exit 0、包装层组合套件 7/7。未跑真实模型。见[证据](docs/change/2026-11-07_P1-B_claude-application-surface-evidence.md)。
