# 测试 · 直交模型恢复与旧卡接管

## 提案与范围

按 [T1.0](../../../../docs/scheduling/2026-12-26-delegation-recovery.md)、[P1.0](../../../../docs/planning/2026-12-26-delegation-recovery.md) 和 [B1](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md)，Q 复用 [上一轮](2026-12-22-review-feedback.md) 关联作业夹具。先还原两次历史迁移和未决验收，再补旧委托记录。真实本机桌面主机、文件、命令、冻结核验、账本、签收、审批和回执逻辑，隔离工程、测试数据、虚拟时钟、替身角色、模拟委托和授权。使用主机 MCP 端口函数。未连真实模型、正式项目和客户凭据，未打包或操作正式运行文件，L1–3 另由沟通实测。

仅改 test/测试/review-feedback-replay.mjs，新增同目录 delegation-recovery-replay.mjs、delegation-recovery.test.ts 和本记录。[Q 证据](../../../../release-output/delegation-recovery-1226-check/Q/) 中同名 .cmd.txt、.txt 和 .exit 分别为命令、脱敏输出和退出码。Windows 10.0.26300.0，Node v24.22.1，独立 HOME、USERPROFILE、TEMP 和应用目录，移除凭据变量，关闭在线安装。上轮旧包可用时桌面既有对照测试只导入其模块，在隔离库运行。

## 受控链路

- [自动](../../../../release-output/delegation-recovery-1226-check/Q/automatic2.txt)、[MCP](../../../../release-output/delegation-recovery-1226-check/Q/mcp2.txt)、[显式](../../../../release-output/delegation-recovery-1226-check/Q/explicit2.txt) 均退出 0。真实夹具两旧验收作业各尝试两次，前一作业末三条 missing。当前验收作业第一试 AC-1 初包 4971 字节，29 查中 27 条成功签收，另两条分别拒绝 58 与 160 字节，末次进展后 134999 ms 提交被拒，共 170522 字节，0 判 27 待。只仿关键账务、读取顺序及旧卡形状，原工单参数和实物未复制。
- 旧卡仅 revise、cancel，无推荐项，补入唯一旧提示 model-error。关闭重开后原件核验恢复推荐 retry，查询只见 revise，无派工。主动驱动后回调时已持久登记 started 和同一调用号，只给 retry。自动路径结算来源 delegated。另两路注入第 7 次请求遇 HTTP 429、余时不足，核持久化和重启后桌面与 MCP 同源记录，仍在第一试。重复驱动、开关变化和查询不再启动旧委托。断连拒 access-revoked，重授、新开关拒旧摘要 decision-stale。MCP 仅新增 retry，双提交一成，来源 mcp。显式双重试一成，规划回调第二次后来源 delegated，旧 MCP 失效。
- 三路均保留原封印和原标识。第二试从 AC-1 重新取证，原 ref 不接受，改正 refs[1].end 至 172 后判定，AC-1 累计 34 次、180424 字节，最后 AC-1 至 AC-27 全过。篡改反馈后批准被拒，恢复夹具后再经委托批准，读取两份文件并核摘要。只证明受控审批与写回。最早三份无 2 后缀的日志均在 27 判通过后止于测试误把每次角色调用当作一次作业尝试。核上轮 linked7 等同样记录序列 1、2、2，组内可轮换会话。改为逐项核唯一作业、唯一续验决定、首试和其后调用全部属于第二试，追加二试首包 AC-1 断言，保留原始失败。
- 另由 desktop-iso 覆盖既有 MCP 客户端、联合来源和授权提交、本人竞争、损坏或孤立审计、未停稳等分支。F 与 R 的适配器净化、终态和时限结合 adapters-bounded、desktop-iso、ui 以及 R、A1–3、S、H、U 各节点证据。无单次长链同时覆盖所有传输、故障、四路竞争与两种渲染语言，不把替身错误字段视作对真实底层异常的取证。

## 候选和适用回归

[产品](../../../../release-output/delegation-recovery-1226-check/Q/sources.sha256) 30 件 E0F0B056671E，[含测试](../../../../release-output/delegation-recovery-1226-check/Q/candidate.sha256) 40 件 0ED5AEF26D71，[渲染](../../../../release-output/delegation-recovery-1226-check/Q/dist.sha256) 4 件 1C623FAC82D9。按交接清单对照原始字节，排除上轮无变化文件。start 先核非渲染源和套件，Q 夹具更新后重新跑关联测试。before-u-final 以后仅 UI 新增测试调整，ui 和 types2 已复跑。保留阶段输入差异。

- types2、renderer 退出 0。direct-iso 75、tools-iso 120、guard 24、four1-iso 25、ack1-iso 11、receipts1-iso 4 全过。shared 224 过 5 跳。ui 733 过 11 跳，内含构建及私有样本条件。desktop-iso 1361 项，过 1355，在线安装跳 2，genesis-bootstrap:151、operator-channel:299、p0-halt-and-images:144、shell-escalation:486 与上轮失败位置相同。
- adapters-previous 按上轮组合，461 过、1 平台跳。扩测 adapters-bounded 共 946，942 过、2 平台跳、Pi injected-runtime:185/193 建目录及文件符号链接 EPERM，两例未验证。该组用 --test-force-exit 在测试完结时退出，不能据此确认资源全部释放。codex-single 和 codex-serial 两次单文件串行不带强退和超时，均 26 过、1 平台跳，前者约 3.2 秒、后者 3.4 秒。无证据归因于新增恢复机制。
- 首轮沙箱临时目录限制硬链接、目录联接和原生子进程，direct、desktop、ack1、four1、receipts1 均有失败，改用隔离系统临时目录复测。tools、adapters-final2、adapters-iso 在原生生命周期等失败后进程持续等待，保留部分输出，按 interrupted.txt 中止，退出 1，未查清唯一原因。以独立重测结果分列。
- 分层初脚本 layers 不兼容本机 TypeScript 入口。layers2 把 Pi import type 计作运行环。layers3 区分类型后未见候选内运行环、哈希不符、冲突标记或尾空格，严格分层仍报四条。runtime.ts 的两处 shared 类型引用上轮 Q/layers.txt 已标记。app/desktop/interface.ts:38、49 直引项目列表和边界核验服务，与本次恢复无关，见桌面既有接口文档。保留此项，不将原有依赖视为本轮授权的例外。检查限字面相对依赖和候选内循环，不能覆盖所有动态调用。

沟通另核同步前 interface.ts 38A7B0129D1A 第 20、38、49 行已有上述导入。Pi 两例已用隔离系统临时目录复测，保留原失败。
旧反馈四条 feedback 4/4。总核 [summary.txt](../../../../release-output/delegation-recovery-1226-check/Q/summary.txt) 25D4818E5D48，退出 0，确认当前清单、三路回执和原有四败位置；不代表整套全绿。
