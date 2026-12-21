# 新单逐项审证 · 本机运行准备

《霜灯夜航》客户确认使用新版 ANS Studio 进行新单实测，依据 `C:/Users/51054/Desktop/work/gptwork2/Frostlight-1221/docs/communication/intent.md`。本次只就现成源码装配本地运行副本。[B2](../acceptance/2026-12-21-evidence-review-b2.md) 4936659B2712 对应[候选](../../release-output/evidence-review-1221-check/Q/final-candidate.sha256) EBFB85C0E958，已核 47 件，保留 D 组。B2 软件结论不扩展到装配或实机。

沿用原装配 W，卡 DA6B1365F533，边界 9FDD595795A1。独占生成物 `release-output/evidence-review-1221-win/win-unpacked/`、证据 `release-output/evidence-review-1221-check/W/`，按需临时构建 `app/renderer/dist/`。现用解包版仅作为本机资源与锁定依赖的只读来源，[原清单](../../release-output/verifier-id-1221-check/W/candidate.json) D3CE8B47BB60。旧包比对 29 个 app/src 文件中 25 件修改、2 件新增、2 件同版。核完整新包清单、源文件、依赖差异和隔离冒烟。禁止改源码、配置、旧证据、正式实例、凭据和真实工单，不发布。正式切换等沟通另行通知。

## W 隔离运行交接

[报告](../../release-output/evidence-review-1221-check/W/report.md) 9142CF0EF607、[证据清单](../../release-output/evidence-review-1221-check/W/evidence-sha256.csv) 1B4141A9617D。[新包清单](../../release-output/evidence-review-1221-check/W/candidate.json) 1035358E8E34，17,409 文件，直交主机 3774895792E5。冒烟前后相同，原包未变。357 份依赖清单、16,701 件依赖和隔离界面 19 项通过。加载首测未自动载入 5 个适配器文件，追加显式导入后 29 件与冻结摘要相符。沿用原渲染产物，复制旧包后仅覆盖 25 件并增加 2 件，未启动正式客户端或实测在线模型。
