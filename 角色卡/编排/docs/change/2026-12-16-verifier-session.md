# 直交验收绑定本次尝试，自测审批列出发现的入口

2026-12-16 · 编排 P · T3 · [P1.1](../../../../docs/planning/2026-12-16-verifier-session.md) · [指派](../../../../docs/scheduling/2026-12-16-verifier-session.md) · [B1](../../../../docs/acceptance/2026-12-16-verifier-session-b1.md) · [功能](../feature/direct-role-capabilities.md)

桌面直交单进入验收时，原来只读快照没有工具。[openDirectDeliveryGovernanceSession](../../../../src/pipeline/orchestration/run-role.ts) 将按可信主机传入的本次绑定启动内存会话，沿用事件和答复通道。未绑定的快照保持空工具。其他角色不获验收工具。[直交 Pipeline](../../../../src/pipeline/orchestration/direct-delivery.ts) 供主机调取候选证明、核对报告版本和提交逐项或完整报告。桌面拥有会话、决策和存储，Service 裁定证明。

原来执行 `python -m unittest discover -s test/duel -v` 时，[审批上下文](../../../../src/common/编排/shell-approval-context.ts) 只能提取显式脚本。将按隔离树识别默认发现模式下唯一、已授权的入口，提交路径、原文和摘要。遇多解、路径越界、发现规则不明或自定义入口时停止并提示改用显式入口。执行前后检查副本、授权和程序，核对实际传输、进程与审计记录。保留原输出、产物和失败记录，不改旧卡。

自测用 `node --test test/编排/verifier-session.test.ts test/编排/shell-approval-context.test.ts test/编排/direct-delivery-midrun.test.ts test/编排/direct-role-capabilities.test.ts` 与主工程类型检查。只跑隔离夹具，不连真实实例。无选装，未部署。

## 实现与验证

已接入上述操作。[发现入口](../../../../src/common/编排/direct-test-discovery.ts)支持 `-m unittest discover -s 相对目录` 加可选 `-v`，也支持单个显式测试文件。未经授权或无法唯一确定的发现请求拒绝执行。保留脚本直跑与原有普通命令。

[测试夹具](../../../../test/编排/verifier-session.test.ts)采用 demo 运行时和本机 Python。四文件回归首次沙箱内创建版本锁硬链接失败，[原日志](../../../../release-output/verifier-session-1216-check/P/05-full.txt)已留存。[相同命令隔离复测](../../../../release-output/verifier-session-1216-check/P/07-retry.txt)通过 77 项。新增夹具的 [TS2353](../../../../release-output/verifier-session-1216-check/P/04-types.txt) 已修复，[类型检查](../../../../release-output/verifier-session-1216-check/P/06-types.txt)通过。原有 npm 分支在源码环境没有内置 npm，仍待包内复核。三端真实模型、整链验收和原单不在本节点内。
