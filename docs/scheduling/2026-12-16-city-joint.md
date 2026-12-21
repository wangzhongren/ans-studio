# 真实模块联合验收角色指派 J1.0

2026-12-16，客户已确认角色指派 J1.0（原文件 SHA-256 前 12 位 `bcb0b2d19f31`）。依据[客户确认与 O1 选择](../communication/2026-12-16-city-handoff.md)、[P1.1](../planning/2026-12-16-city-joint.md)（SHA-256 前 12 位 `5435e2c972bd`）及[复核记录](../planning/2026-12-16_review_city-joint.md)。本次按变更 T3 执行，基线 `e20aa9dc`。保留设置窗及[工单交接](2026-12-16-city-handoff.md)已完成部分。

## 人员与唯一补权

由[桌面窗口](../../角色卡/桌面窗口/role-card.md)一个开发角色承担，调整[第 1 节](../../角色卡/桌面窗口/boundary.md)一项。**新增精确单文件 `src/service/direct-delivery/reports.ts`**，只用于下列两处相关核验，均由同一上下文独占。

1. `candidateProofs`、`collectWorkerTestProof` 分开核实真实脚本作者与本工作项实际执行，修复 H3、H4 和 H5 后半段。保留来源、审批、输入和审计。
2. 联合取证时经同一调用链的 `workerTestInputsMatch` 核对完整原始输入、本地候选和已核实的外部来源，保持普通项原校验。外部来源不得混入本地交付清单，不能删掉外部条目让校验通过。

无其他新增边界。客户确认上述两种用途和下表后，由人事仅同步 `角色卡/桌面窗口/` 的 `boundary.md`、`boundary.yaml`、`role-card.md` 和 `changelog.md`，调度重核唯一归属。不得扩到服务目录、其他角色或业务项目写域。

## 责任和写集

直交、授权及验收证据是现有职责，模型和服务入口仍由原属主维护。唯一空缺为上列服务内部文件。沿用现有提交、审批和执行契约，补充联合声明、来源和放行约束。不同工作量集中在服务证据、文件隔离、桌面编排三处，按同一角色的独立上下文拆开，避免另设角色带来的交接和权限重叠。独立验收仍由沟通启动，原属主自测不能替代验收结论。

表中桌面文件相对 `app/desktop/`，测试相对 `test/桌面应用/`，其中新增私有模块仅在该桌面目录按下列前缀分开。模型和服务路径相对仓库根。各上下文只写自己一行。

| 节点 | 独占写集 | 责任与交接 |
| --- | --- | --- |
| JH · 服务证据 | `src/service/direct-delivery/reports.ts`、`src/model/direct-delivery.ts`、`direct-delivery-verification.ts`、`direct-delivery-repair.ts`、`direct-delivery-joint-proof*.ts`、`acceptance-evidence.test.ts`、[既有修复记录](../../角色卡/桌面窗口/docs/fix/2026-12-04_fix_verification-evidence-binding-and-partial-retry.md) | 先补齐 H1–H5 和合项再修订复测，再核实联合输入、真实执行、审计与条目绑定。将字段及调用约定交另外两处。 |
| JF · 来源与文件隔离 | `external-ai-launch-access.ts`、`shared-contract.ts`、`direct-delivery-files.ts`、`direct-delivery-file-store.ts`、`direct-delivery-worker-workspace.ts`、`direct-delivery-joint-source*.ts`、`acceptance-dispatch.test.ts` | 核对同客户端逐项目授权、契约绑定和版本，核实候选及正式字节，提供受限取件、只读暂存、撤销清理和结算前核验。交接来源版本、输入清单、失效及清理结果。 |
| JC · 直交主接线 | `src/service/direct-delivery/public.ts`、`direct-delivery.ts`、`direct-delivery-change.ts`、`direct-delivery-recovery.ts`、`external-ai-task-view.ts`、`direct-delivery-joint-flow*.ts` 和同前缀私有文案 JSON、`pending-card-restart.test.ts`、`角色卡/桌面窗口/api-spec.md`、`角色卡/桌面窗口/docs/change/2026-12-16-city-joint.md` | 唯一主接线，负责声明解析及审批展示、绑定和恢复、原命令通道、取证、裁决、状态、缺证与写回保护。负责合并候选联调和变更说明。 |

## 预留顺序和放行

1. 先取得角色指派确认、人事补权和独立 B1。JH、JF、JC 的新范围均须由调度核验实际边界和文件冲突后分别预留。原 WO-B-H 停写并交接文件版本后才可接续重合路径。确认前只延续原已授权的交接修复。禁止覆盖设置窗改动或修改原任务数据。
2. JH 和 JF 可并行。JC 先按约定准备编排，实际接线依赖两者的交付，按上下文容量分批启动。H1–H5 的独立候选在联合逻辑变更前留存，后续相关改动必须复测。出现额外写域需求时停该部分并报告。原命令审批与角色授权入口不变。
3. 核对各节点实际命令、输出、候选摘要和未测项。合并后跑完整适用回归，含类型检查、直交和桌面测试、差异检查及 B1 中的真实双语言执行、替身伪证、撤权、版本切换、并发、混合缺证、重启与写回反例。按 P1.1 和独立 B1 交 B2，不以局部通过放行。
4. 经沟通衔接客户已授权的原单复测及 O1。A 遵守桌面原卡重试条件，S 按原单入口，已关闭 B、C、D 保留历史。D 另开一张关联修复单，独立计数。保留两项委托、原始对照和审批。区分单测、应用联合结果、外测与实际送达。不得手改游戏、账本、凭证、模型时限或代填批准，不提交发布。

## 实施交接

独立[联合 B1](../acceptance/2026-12-16-city-joint-b1.md) `3ec19b95ad82`。人事同步后卡 `f76e54c7d692`，边界 `9184e8c62d22`，已核唯一属主。原 WO-B-H 已交回，桌面窗口三个节点按上表排他预留。JH 先完成交接候选取证，JF 并行准备来源与隔离，JC 在可用上下文接续。三者分别保留测试命令、原始输出和逐文件 SHA-256。

交接时统一 P1.1 的单条目标示例 `joint/v1 {"criterionId":"AC-17","workItemId":"integration-test","entry":"test/integration.py","modules":[{"path":"display.py"},{"projectId":"launch-…","taskId":"direct-…","path":"economy.py"}]}`。替换为实际标识，本地来源仅列路径。外部项目标识取原批准返回的 projectId，任务标识取原提交回执 taskId。JH 维护模型、解析与证明入口，JF 提供取件和工作区生命周期接口，JC 负责唯一应用编排和接线。来源必须按当前授权重核，声明不授予读取权。

### 两处交接给 JC 的接口

- JH 提供模型 `DirectJointDeclaration`、`DirectJointModule`、`DirectJointSource`。在 `direct-delivery-joint-proof.ts` 提供 `jointDeclarations(contract, previous?)`（无声明返回空数组，非法或丢失声明报错）和 `bindJointTest(value, job, test, sources)`（在 onSelfTest 交回时将核实过的来源附于原始测试）。JC 在传给角色、接收结果和批准写回前复核 `test.joint.sources`。核对有效证明涉及的外部来源用 `jointProofSources(value)`。联合声明关联 A11 的 module-shell 项，A12b 独立核验仍保留。
- JF 在 `direct-delivery-joint-source.ts` 提供 `createJointSources({contracts, scope, files, lookup})`。lookup 经 `findExternal(root, identity, taskId, 'taskId')` 取成功值。`read(value, declarations, current)` 异步返回来源、源码证据及即时核验方法，未冻结报 `joint-source-pending`。`current(value, declarations, sources)` 同步核对版本与授权。只在外部依赖存在时对原绑定调用文件端口 `stageJoint`、`checkJoint`、`clearJoint`，参数均为 `(binding, bundle, current)`。审批、执行后和结算前复核，异常也要清理，成功撤下依赖才允许 settle，恢复核对 `recoverJoint(binding)`。
- JC 负责组合联调。JF 完成文件工作后由原桌面窗口上下文独立承担构建和适用大套回归，仅读取软件候选。先准备渲染构建，等 JC 冻结再在 Windows 上本地打包，禁用发布，独立目标 `release-output/city-joint-1216-win/win-unpacked`。交构建日志、实际应用文件与组合候选比对、可执行文件摘要及隔离测试结果。不得改动在用旧包或真实用户配置。

## 分项自测交回

统筹已核对下列 Windows x64、Node 24.22.1、npm 11.19.1 的开发自测候选与输出，哈希均为 SHA-256 前 12 位。完整联合验收以最终候选及独立结论为准。

- JH 的 [H 独立候选](2026-12-16-city-handoff.md) 已先行封存。联合候选在 `C:/Users/51054/AppData/Local/Temp/ans-city-handoff-wo-b-h-1216/JH-joint3/`，按 JH 写集表顺序为 `dd1bcbd011d1`、`fe7e9862d8c3`、`ea8ffe7cd1f5`、`bfc1164c0ece`、proof `45c033125747`、proof-data `cabbfbaf4c55`、`fac0661e4c3f`、`2c524ce81ce5`。同级日志根下 `joint3-suite.log`（51c8e0fc7bf7）原三套 64/64、`joint3-midrun.log`（9e445ff693a9）编排 16/16、类型与差异通过。Python 和 Node 为真实进程，审批和独立审阅为测试夹具。国际化初测 `joint3-i18n.log`（cc5dfac92d48）9/10，JF 一处正则已在下项修复复测。
- JF 的 `release-output/city-joint-1216-check/JF/` 下 `candidate.sha256`（65f8da59fa11）列明 8 文件及完整哈希，`commands.txt`（759a9f09e3ae）列命令及环境。`suite.log`（f0e724ca6bae）含 7 组来源与隔离测试、国际化、桌面及编排回归，264 通过，0 失败，跳过两项真实联网依赖。`type.log`（595e7611f857）和 `diff.log`（687d88f611af）退出 0。来源业务代码单件 64 KiB、合计 256 KiB，非 ASCII 路径要求已批分工和模块检查均明列。
- 原 Shell 在 `src/pipeline/orchestration/run-role.ts` 对提交审批的工作区及执行临时副本逐字节复核。工单和审批绑定原工作区，受审进程在临时副本中运行。JC 应分别核验两处目录、输入、命令及审计，保留此隔离机制。

## 组合候选与独立实测包

以下记录以 `release-output/city-joint-1216-check/` 为根。JC 与 JF 组合复测由桌面窗口交回。仅表示软件检查覆盖范围，原单和 O1 由沟通另行衔接。

- `JC/manifest.sha256`（bcc2284b159e）列 9 文件及原始证据，`JC/checks.txt`（a4ccc9dfe9e9）列命令。首次测试夹具缺少工具调用编号，产生缺证，后按真实编号接线。追加的来源从候选转为正式交付场景复现漏跑，修正 `enqueueRepairWave` 后用 `JC/integration-preview3.log`（ac7eb2d6c838）核对。最终 `JC/joint-final.log`（522b86e1e274）12/12，通过首单和补绑校验、双语言执行、来源等待、重启与撤权、普通与混合缺证、替身及候选转正式重验。审批和角色使用模拟答复，Shell、运行进程、双层工作区、审计与临时项目写回实际执行。引文与输出校验不能单独证明实际程序语义，仍须独立审阅。
- Windows Electron 44.7.0、builder 26.15.3。渲染构建和类型检查通过。首次参数被拆分、沙箱下载受限的记录保留。使用本地 Electron、禁发布，最终 `package/windows-final.log`（539cd231dad8）退出 0。`release-output/city-joint-1216-win/win-unpacked/ANS Studio.exe` SHA-256 为 `91b11ea014dfeff63c460ca772d63cbe2e6d0322c1257fbe422c43e89d7ad1cd`。以 `package/package-sources.csv`（17dbb0623128）核对 app/src 618 个入包文件全部一致，只有类型声明 vite-env.d.ts 未入包。最终直交主机 `c0260d259fe6` 已包含候选转正式修复。以源码清单和主机摘要共同标识软件版本。实包隔离冒烟 `package/smoke.json`（e8ab0e288cce）19/19，`package/smoke-process.log`（8ea2138b1bb9）退出 0。
- 常规渲染 `package/ui-preflight.log`（54c2602ce1a7）457 过，8 项需显式启用。单独运行 `package/ui-electron.log`（e4a881ad8140）12 项含 4 项重复，11 过、1 败。旧任务抽屉夹具仍注册已移除的通道且缺少现行 mcp:workbench-read，单独重跑 `package/ui-legacy-repeat.log`（b519af2c42ab）同样失败，未修改用例。
- 组合首轮 `package/t3-stage-1.log` 有 8 败，含上述 4 项夹具缺工具调用编号。冻结版 `package/t3-final.log`（012ff4065dc9）1261 项，1255 过、4 败、跳过 2 项联网依赖。JC 12 项通过。类型检查 `package/t3-type-final.log`（595e7611f857）通过。genesis-bootstrap、operator-channel、p0-halt-and-images 三项与[原工作树记录](../../角色卡/桌面窗口/docs/change/2026-11-10_B3_two-fixed-workflow-paths-desktop.md)一致，隔离原件对照 `package/host-control.log`（b02d7b6abe74）三项均过。shell-escalation 的 preload 检查仍因设置窗使用 process.argv 失败。对照结果不替代实际工作树结果。
- JH 以 `e20aa9dc` 隔离副本加设置窗清单所列应用与测试文件，复现四项桌面与一项隐藏 UI 的相同失败。原测试文件与重建渲染产物逐字节匹配。见 `baseline/baseline.log`（554f96bf6ba8）、`baseline/app.log`（5d53b58f9bce）、`baseline/ui.log`（5bab967292e1）。
- 首包 A 工单 H1 实测返工后，[R2 调度与四文件复测](2026-12-16-city-handoff.md)更新对应 JH、JF、JC 候选。首包与 R2 的验收依据须分开核实，未改变真实客户工单或实际送达条件。

## 联合来源等待复测 R3

原 D 修复单 `city1216-D-v5` 等待 A 期间，沟通记录 14:40:45 至 14:41:28 同一待办修订号由 2224 增至 2320。静态核对发现 JC 在读取依赖前先领取，缺少冻结来源时退回队列，随后再次唤醒可重复写账。按 P1.1 和 J6 既有去重条件由原桌面窗口 JC 核实，先以隔离日志证明，再仅修可复现的重复写入。预留 `app/desktop/direct-delivery.ts`、`test/桌面应用/pending-card-restart.test.ts` 和原桌面窗口 `docs/change/2026-12-16-city-joint.md`。本轮限原角色内部、T1，不改契约、权限和放行条件。

只读核对指定 D 单，禁写生产或触碰其他真实工单。验证等待期间反复唤醒无额外领取或退回、可执行项不被阻塞、重启后来源就绪只启动一次及撤权可报告。验证通过后独立构建 `release-output/city-joint-1216-r3-win`，不切换或打断在用客户端。

JC 只读核对时 D 已进入 active，旧 detail 尚存，见 `R3/d-active.log`（04b2d2561f9e）。隔离重放四次唤醒和一次重启，`R3/red.log`（c09c2cadf0bf）等待期间账本版本 17→19→21→23→25→27。增加领取前只读检查后，`R3/green.log`（ea44fd146195）六次均为 17。来源就绪恢复、独立项、撤权及关联回归 177/177，清单 `R3/manifest.sha256`（d3ea5e87fa04）。等待修复包仅主机变化至 `6db11cc6e2ba`，618 文件一致，隔离冒烟 19/19，清单 `R3/package/r3-evidence.csv`（e6098fe2d369）。

### 在途候选转为正式来源

14:43:27 A 正式写回，D 的在途执行于 14:43:28 进入问题卡。原 D 卡未产生写入或命令回执，无当时已核来源清单，不能凭时间相邻或错误文字认定可自动重试。原卡只由有权一方按既有机制处置。

沟通确认沿用 J1.0 和 J6、J7。仅在新的在途执行有完整同源、同版本、同字节及授权依据时核对候选转正式。JC 继续独占上述三文件，JF 仅预留原 `app/desktop/direct-delivery-joint-source.ts` 中核对来源的私有方法及 `test/桌面应用/acceptance-dispatch.test.ts` 的对应反例。不接受旧执行结果，不放宽撤权校验，不得重入或突破重试上限。等待修复的首包已单独封存，合并后另建 R3 最终目录，不改 R2。

### R3 最终交接

生产候选已封存。首次在途执行中若发生候选转正式，需用全部来源、原授权和新回执重核，仅当旧回合已结束，既未写入，也未请求命令或取得有效结果时，原问题卡才可按原委托和审批机制推荐重试一次。已撤权、重新授权、手动接管、其他来源有变化或缺少原清单时不自动重放。测试采用隔离项目和模拟模型，未调用在线服务或切换客户在用版本。

| 来源 | 证据（相对 `release-output/city-joint-1216-check/R3/`） | 结果 |
| --- | --- | --- |
| JF | `final-JF/manifest.csv` f0a3e968c275、`final-JF/final2.log` 5bddf674b427 | 两文件摘要 `e8cbad37de3f`、`ba4b01632824`，9 项来源和 10 项国际化通过 |
| JC | `final-JC/manifest.sha256` 23d2f3fe7de1、`final-JC/checks.txt`、`final-JC/red.log` 2d4904a4c2f8、`final-JC/pre3.log` a89826957469、`final-JC/suite.log` 5e247b493063 | 主机 `c42a4f6e0891`、测试 `83f73ce252a4`、变更记录 `69b7e0d77f2a`。修复前复现，6 项定向和 185 项组合回归通过，类型及差异通过。各套存在重叠，未重跑首包大套。 |
| JF 实包 | `final-package/r3-package-sources.csv` 4a5235ba6ab0、`final-package/r3-evidence.csv` a9d40f2ed535 | `release-output/city-joint-1216-r3-final-win/win-unpacked/ANS Studio.exe`，618 项运行源码一致，相较 R2 与 R3 等待修复包均仅上述两份生产文件变动。隔离冒烟 19/19。 |

仅核对软件候选。D 旧卡的实际后续操作、正式送达和独立验收由沟通衔接。
