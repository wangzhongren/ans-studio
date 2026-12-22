---
id: test-review-progress-1221
type: change
title: 原验收卡续验与重复查证回归
created: "2026-12-21"
updated: "2026-12-21"
timezone: Asia/Shanghai
status: verified
related: [review-progress-1221]
events:
  - date: "2026-12-21"
    kind: created
    summary: 按已确认的 P1.1 和 J1.0 准备隔离回归
  - date: "2026-12-21"
    kind: verified
    summary: 15 个隔离场景通过。适用全量回归有四个已知失败和一次清理失败，清理用例整文件复跑通过
---

# 原验收卡续验与重复查证回归

[桌面和 MCP 的验收问题卡](../../../桌面窗口/docs/feature/direct-role-capabilities.md)过去把找到新位置算作空转。依[方案](../../../../docs/planning/2026-12-21-review-progress.md)和[指派](../../../../docs/scheduling/2026-12-21-review-progress.md)，沿用已审提案，保留[原四步](../../../../test/测试/evidence-review-replay.mjs)，检查首次命中清零和随后连续四次无进展停卡。

## 隔离结果

T3，涉及共享模型、续验授权与打包。Windows、Node v24.22.1，基线 `94a552ab` 加 [14 件候选](../../../../release-output/review-progress-1221-check/Q/final-candidate.sha256)，摘要 `DC09D93F6DA8`。S、V 开测时的 11 件改动终版不变，另含 Q 的三件测试。[原场景](../../../../test/测试/evidence-review.test.ts)和[新增场景](../../../../test/测试/review-progress.test.ts)通过模拟角色和临时项目走真实桌面入口、账本、工具、命令和文件写回。模型、命令批准、委托和交付批准均为离线测试输入。未操作正式实例或游戏，未部署。

对照 [B1](../../../../docs/acceptance/2026-12-21-review-progress-b1.md)，[独立回归 q2](../../../../release-output/review-progress-1221-check/Q/q2.txt) 15/15。[全量回归 t3](../../../../release-output/review-progress-1221-check/Q/t3.txt) 同时重跑 S、V 用例。下列结论限于隔离测试。

| 标准 | 证据与观察 |
| --- | --- |
| P1、P2 | [旧卡夹具](../../../../test/测试/review-progress-replay.mjs)从临时项目取签收和搜索位置。AC-1 请求被拒、列目录、搜 DashCooldown、搜 TryStartDash 实测连续数 1、0、0、0。续验后首项累计 15 次调用、13 次补查。搜索引用冒充行为证据被拒。t3 第 33–39、1152–1162 行覆盖重叠、通道、新旧提示、页和 14 次调用后提交。 |
| P3、P4 | q2 保留错项、命中、伪交、重读，连续数 1、0、1、2，再读两次到 4。另测跨次连续四个重复操作。t3 第 1146–1162 行核空轮、重放、冲突、40/48/96 KiB、历史保留、输入不足和同期限换会话。q2 实测 19 项换会话，确认交付耗时未越 600 秒。未用真实模型等满两个期限。 |
| R1、R2 | 0/27 旧卡取真实工具记录和原包内容，重建旧提示头、摘要、用量、预算停因和仅 revise/cancel 的卡。普通拒绝无 code、page、签收。旧账 5352 字节，重算保留用量，连续数 4 回到 0。S 的 32027 到 35497 字节为合成填充。篡改候选文件摘要拒绝，查询前后账本相同，无新增启动，并发请求仅一笔成功。q2 联合项目测审批前撤权。t3 第 665–671 行重跑 V 的已存项、超时、在途、其他作业、记录篡改、桌面及 MCP。 |
| R3 | q2 同作业两次尝试，新期限、新首包，旧引用拒绝。重查旧目录、换词同位置、原词和目录累计至 4，不能三次认领。t3 第 33–34、669–671 行覆盖首项已存、重启、重发后保留非零连续数与引用隔离。 |
| C1 | t3 核双语新旧提示、旧版本和安全运行时重试。q2 核 MCP 进度、正文不外露、报告、逐项提交、批准和写回。模拟旧卡续验后 27 项全过，核对临时项目 exercise.cjs 与 rate.cjs 原文和回执，摘要前缀 `a96e2caf480e`。未操作旧包回退。 |
| C2 | 同样两项缺证、一项缺陷，关闭时留卡，推荐 repair，未新增工人，两目标文件均不存在。开启时模拟委托仅选允许的 repair，原属主修复后补证，命令退出由 1 转 0，复验通过。交付批准单独模拟。 |

## 回归与复现

[统计](../../../../release-output/review-progress-1221-check/Q/summary.json) `6F50F8C105B8` 与[逐件摘要](../../../../release-output/review-progress-1221-check/Q/manifest.sha256) `CBD90FD05E0F` 关联日志、退出码和命令。从工作树根目录按同名前缀的 PowerShell `.cmd.txt` 复现。独立临时 HOME、用户配置与账本，禁用在线安装，按隔离测试硬链接要求运行。redact.cmd.txt 另遮蔽转义路径。用 UTF-8 将 summary.js.txt 传给 node - 可复算终版并核四个历史失败签名。

- q1 和 progress1 首轮夹具局部变量冲突，保留失败日志。改名后 q2 全过。
- 桌面、编排直交、运行时直交及 i18n 共 1393 项，1387 过、4 败、2 项在线安装跳过。创世授权、操作员通道、demo 停止和 preload 的测试位置、名称、错误及断言值与[旧版](../../../../release-output/evidence-review-1221-check/Q/t3c.txt)相同。旧版 W10 本轮通过。
- [UI 与会话](../../../../release-output/review-progress-1221-check/Q/ui-session.txt) 578 项，566 过、1 败、11 跳。Codex 临时 SQLite 清理 EBUSY，[整文件重测](../../../../release-output/review-progress-1221-check/Q/codex-repeat.txt) 41/41。八项内置渲染冒烟与三项私有行跳过。适配器和渲染产物未改，沿用[上轮背景对照](2026-12-21-evidence-review.md)，其中两项链接权限和一项抽屉失败未计通过。新包启动由装配另核。
- 主工程、渲染类型、差异与相对导入增量检查退出 0。分层脚本另查未跟踪测试的行尾和合并标记，不覆盖全部动态依赖。全量回归有上述失败，独立验收另判。
