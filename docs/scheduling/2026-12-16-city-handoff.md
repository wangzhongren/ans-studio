# 《潮湾市》同属主文件交接修复调度

## 依据与范围

[客户明确要求修复](../communication/2026-12-16-city-handoff.md)的第 1 项沿用[工单恢复方案](../planning/2026-12-14-work-order-recovery.md) W2、W3 和[原桌面窗口分工](2026-12-14-work-order-recovery.md)。基线 `e20aa9dcc9209c612fe14618e2fea6ae69e33a06`，方案 SHA-256 前 12 位 `a940655500bd`。既有独立设置窗改动保留，与本次写集不相交。当前仓库无 `.ans/project.json`，本文件仅作调度计划与证据交接，不生成工具状态。

- F1、F2 由原属主实施前复核。按[独立验收 B1](../acceptance/2026-12-16-city-handoff-b1.md) 两段脱敏输入复现，前项重测有效仍缺证，批准同属主合项却报 economy.py 冲突。
- F3 至 F6、F8 已核。唯一属主为[桌面窗口](../../角色卡/桌面窗口/role-card.md)（卡 `3e478ac48d34`，[第 1 节](../../角色卡/桌面窗口/boundary.md) `85e00503a64c`）。风险 T1，限本角色内部判定，保持原审批、写域、数据模型、公共契约、分层、独立验收与写回条件。未增加选装。
- F7、F9 按沟通记录与实施前 B1（含 WO-A 的 H5，`dc1528895777`）执行。原属主先在既有修复记录写明本次根因、修复范围和验证方法，再改代码。缺少依据、需扩大授权或两次修复未通过时停下并交沟通重新判定。

## 单一写入者预留

节点 WO-B-H，桌面窗口独立上下文串行完成。原 WO-B 文件和回执处理与原 WO-A 同属主的一处补测诊断合并复测。初始预留五个已有文件，复现后另核同一 WO-B 内部调用点 `revisionSource`，确认无写入冲突后补预留下表第六项，其他文件只读。

| 路径 | 交接约束 |
| --- | --- |
| `app/desktop/direct-delivery-files.ts` | `revisionFiles` 核实有序交接、修订前后授权和真实冻结来源。 |
| `app/desktop/direct-delivery-verification.ts` | `candidateProofs` 分开核对实际作者与当前工作项的真实执行，禁止改写来源、移用其他工作项或旧工单测试。 |
| `app/desktop/direct-delivery-repair.ts` | 仅原 WO-A 的 `reportedFindings` 同属主补测归属，保留原处置和升级规则。 |
| `test/桌面应用/acceptance-evidence.test.ts` | 隔离复现，核对 H1–H5 正反例与补测对象。 |
| [既有修复记录](../../角色卡/桌面窗口/docs/fix/2026-12-04_fix_verification-evidence-binding-and-partial-retry.md) | 保留历史，追加本轮事实和复测结果。 |
| `app/desktop/direct-delivery-change.ts` | 经沟通核对原 WO-B 范围，按需仅在内部 `revisionSource` 核对合项后再修订时已归档工作项的真实来源。沿用原审批和契约，保留多次修订回归。 |

## 证据交接

1. 原属主先验证缺陷，再在同一隔离条件下运行 `node --test test/桌面应用/acceptance-evidence.test.ts test/桌面应用/direct-delivery-files.test.ts test/桌面应用/direct-delivery.test.ts`、`npm.cmd run typecheck` 和限写集的 `git diff --check`。禁止触碰原游戏、生产账本、外部服务及凭据。
2. 交回修复前后原始输出、环境、命令、退出码、候选逐文件摘要及未覆盖项。统筹核对后由沟通转唯一独立验收，按同一 B1 判 B2。仅匹配当前候选且通过才放行。真实模块联合验收、原单复测及送达单独记录。

## H3、H4 写域缺口

桌面窗口复核 F1、F2 后发现，[服务层](../../src/service/direct-delivery/reports.ts#L453)先将作业按工作项过滤，[脚本作者核验](../../src/service/direct-delivery/reports.ts#L362)随后只能看到执行项。桌面适配层无法在保持原始身份且不复制服务校验的前提下解决这一点。现有第 1 节只覆盖同目录的 `public.ts`，未覆盖 `reports.ts`。

H3、H4 所需的跨项脚本来源修正停止走窄修复，转交沟通、策划核对变更与授权，暂只复现。最小缺口为 `src/service/direct-delivery/reports.ts` 中私有 `collectWorkerTestProof` 的作者核验及其调用点。不得修改未授权文件。H1、H2 与 H5 中可独立验证的部分仍按原范围执行。服务层候选改变后，所有受影响检查须重跑，当前不得据局部结果放行。

## WO-B-H 桌面候选交接

桌面窗口上下文已停止写入，统筹核对六文件 SHA-256 前 12 位与实际交回一致。按上表顺序为 `99bdca816889`、`de87b635ac0a`、`bfc1164c0ece`、`186328b75db6`、`ba164ca623d4`、`717dc6772d3f`。原写域释放给经确认后续接的[联合验收工作](2026-12-16-city-joint.md)。本次没有独立通过结论。

原始输出位于 `C:/Users/51054/AppData/Local/Temp/ans-city-handoff-wo-b-h-1216/`，Windows 10.0.26300.0、PowerShell 7.6.9、Node 24.22.1、npm 11.19.1、Python 3.12.10。沙箱硬链接 EPERM 后经授权改用系统临时目录。真实 Python 进程，测试审批夹具，未执行原工单。

| 检查 | 原始输出与 SHA-256 前 12 位 | 结果 |
| --- | --- | --- |
| 证据文件 `node --test --test-name-pattern=WO-B-H`，合项后追加 `WO-B-H1` | `red.log` 40110ee07bec、`after-merge-red.log` f3883d21c525 | 初始 5 项 4 败，再修订复现失败，均退出 1 |
| 桌面候选同一组与上节三文件回归 | `desktop-h.log` 5348bd3f6d5e、`desktop-suite.log` 4eeb1f1288b2 | 分别 4/6、58/60，均退出 1。H1、H2 含合项再修订通过，H4 拒绝反例待正例后重验。H3 和 H5 有效执行后的判定仍失败。 |
| 类型与差异 | `desktop-type.log` 595e7611f857、`desktop-diff.log` 744dd0fbe5b9 | 均退出 0，仅换行符警告 |

## 单文件补权后的独立交接候选

[客户确认 J1.0 双用途](../communication/2026-12-16-city-handoff.md)且人事同步后，按[联合 B1](../acceptance/2026-12-16-city-joint-b1.md)由桌面窗口 JH 在联合逻辑介入前留存。上述日志根下 `JH-only/` 七文件按第一张表顺序为 `99bdca816889`、`a2e5c562fa58`、`bfc1164c0ece`、`bdd73f633e1f`、`01e3869fcb6e`、`717dc6772d3f`，另加 `src/service/direct-delivery/reports.ts` `cebf92c29189`。统筹核对实物摘要与日志一致。

三套桌面回归 `jh-suite.log`（65e015a79c54）含 H1–H5，60/60 通过。`node --test test/编排/direct-delivery-midrun.test.ts` 输出 `jh-midrun.log`（56dee0415a9e）16/16 通过。类型检查 `jh-type.log`（595e7611f857）及七文件差异检查 `jh-diff.log`（744dd0fbe5b9）通过，均退出 0。限隔离候选开发自测，待最终组合复测和独立验收。

## 原 A 工单实际复测返工 R2

2026-12-16 14:19:29，客户在原卡重试后仍报 economy.py 冲突。沟通提供 `CityBench-1216/Evidence/continuation-1216/A-third.json`（5e95dfc0566c）。初版和新修订均从同一基线新建文件，后项再续写。此前隔离回归未覆盖这一组来源，原 H1 结论不能外推到该工单。三次应用重试不等于三个软件修复候选。

原属主桌面窗口接回 H1、H2，核对原始授权范围，T1 局部返工。JC、JH 已停写，由 JF 独占 `app/desktop/direct-delivery-change.ts` 的 revisionSource、`app/desktop/direct-delivery-files.ts` 的 revisionFiles、`test/桌面应用/acceptance-evidence.test.ts` 及原修复记录。只读核验 `city1216-A-v1` 对应任务与冻结数据，其余真实任务不访问。先按真实来源隔离复现，核对替换、继承、依赖、删除和篡改反例，再复测组合候选。不得代为重试、编造凭据或对项目和生产状态写入。新包使用独立 `release-output/city-joint-1216-r2-win`，严禁覆盖在用包。

### R2 交回

桌面窗口 JF 已停写。2026-12-16 14:26，Windows x64、Node 24.22.1。以下证据相对 `release-output/city-joint-1216-check/package/`，`a-r2-commands.txt`（a12b041d518f）含命令与重放脚本，`a-r2-hashes.csv`（8bf2c7f1af6a）按上述四文件顺序为 `084c2103896b`、`319c5bbd5aea`、`c5ce69d766f4`、`d2b0b6f422c3`，实际文件已核对。原始证据清单 `evidence-r2.csv`（0380d98d49e2）。

- 只读取得 A 单 v124 全对象 `ff19504d5051`，关闭连接后独立重放 18 份冻结数据。原归档候选等于基线，原整合作业虽为 done，其快照在该版未找到。旧写入与批准后从基线新建的文件不能直接串联。修复仅在可核实批准、相邻代、无沿用、原基线和实际归属时允许重新起算，仍逐份核验。修复前 `a-red2.log`（5cd96d7c4935）冲突，源码 `a-green.log` 与包内 `a-r2-replay.log`（均 c171e27b782c）恢复 economy.py `6ec819c54657` 和脚本 `656d9e7c40dd`，完成项与任务列表均空。
- 三代回归含 12 种篡改或缺证反例，修复前 `a-red3.log`（03db661e1b36）失败、修复后 `a-green3.log`（43f244d04014）通过。桌面 `ahsuite.log`（ce6a5b703e81）65/65、重启与编排等 `aext.log`（fa2c6188b5de）47/47。类型与差异均过。未重跑首包全量套件。
- `windows-r2.log`（4b93e74fbcf3）退出 0，`r2-package-sources.csv`（3dd627ee384a）核对 618 文件。`r2-smoke.json`（63f5205a436b）19/19。按 R2 独立目录及源码清单识别版本，Electron 外壳摘要与首包相同。隔离重放结果不得代替真实用户操作、独立验收或正式送达。
