# 联合验收 B2 软件首轮核验记录

2026-12-16。依据[交接 B1](2026-12-16-city-handoff-b1.md)、[联合 B1](2026-12-16-city-joint-b1.md)和[组合候选交接](../scheduling/2026-12-16-city-joint.md)。本记录保留首轮证据，未放行，不判断原单送达。以下摘要为 SHA-256 前 12 位。

**H1 有实测反例，交回原属主。** 核对 `CityBench-1216/Evidence/continuation-1216/A-third.json`（`5e95dfc0566c`），同一 A 单 `direct-492daa17-3d71-46b4-aa20-0980fb7c5f00`、修订 `change-88400a60-a43c-4ff1-b5d2-b60ad3ff3adc`，北京时间 14:19:29 第三次仍报“Worker 回交的文件冲突：economy.py”。隔离用例无法证明原单缺陷已解决。补核真实历史来源、修订链及实测包版本，再复测受影响项。

## 首轮证据索引

根目录为 `release-output/city-joint-1216-check/`。独立验收主上下文已复算 JC 和 JF 清单各行及 JH 八文件与工作区的一致性。后续变动须对照新候选重新核验。

| 对应条目 | 角色及证据 | 核到的结果与限制 |
| --- | --- | --- |
| H1–H5、J1、J5 | 桌面窗口 JH，临时目录 `ans-city-handoff-wo-b-h-1216/JH-joint3/`，同级 `jh-suite.log` 65e015a79c54、`joint3-suite.log` 51c8e0fc7bf7，另见 JF 套件 | 隔离回归含合项、无写入复测、凭据反例和补证分流。H1 仍须处理上表外的实测冲突。 |
| J2–J4、J6 | JF `candidate.sha256` 65f8da59fa11、`suite.log` f0e724ca6bae | 来源、撤权、重绑、冲突、只读副本与隔离清理等用例，合计 264 过、2 项联网依赖跳过。 |
| J1、J4–J7 | JC `manifest.sha256` bcc2284b159e、`joint-final.log` 522b86e1e274 | 12/12，模拟角色与审批，实际 Python 和 Node、隔离写回。覆盖替身、混合缺证、恢复、撤权、等待和预检转正式重验。语义仍须独立核对。 |
| T3 | JF `package/smoke.json` e8ab0e288cce、`package/t3-final.log` 012ff4065dc9、`package/ui-legacy-repeat.log` b519af2c42ab | 实包冒烟 19/19。桌面大套 1255 过、4 败、2 跳过。创世授权、Pi 装配、demo 停止、preload 以及另测旧抽屉夹具失败，待同基线对照。 |

JC 日志的请求和审批目录对应原绑定工作区。真实加载路径位于 `ans-worker-command-…/project`。核对 `src/pipeline/orchestration/run-role.ts` 第 1605–1659 行，原命令通道在临时副本执行，前后对照工作区树、执行副本的输入字节、命令及审计。两端目录不同。实际送达、外测与 O1 另核。
