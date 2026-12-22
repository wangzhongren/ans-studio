# Codex 验收调用跟随发起请求的轮次

2026-12-22 · A2 · [功能](../feature/direct-role-capabilities.md) · [方案 P1.1](../../../../docs/planning/2026-12-22-review-team.md) · [自动绑定](../../../../docs/planning/2026-12-21-review-binding.md) · [B1 A1、A2](../../../../docs/acceptance/2026-12-22-review-team-b1.md)

## 同版变更提案

旧五工具由模型指定验收项。分组新规则由应用按轮绑定，上一轮迟到的无引用判断也必须保留原始轮次。仅在 V3 的 `rule: 3` 下，[动态工具](../../../../src/provider/codex/session.ts)将匹配原生轮次和私有调用令牌后保存的 ANS 轮号交给核心，[Chat](../../../../src/common/codex-adapter/chat-transport.ts)使用发出请求时的轮号。没有可信来源时拒绝启动该轮。沿用核心的五工具声明、参数校验和私有回执，保持旧 V3、V2 和宿主判断权限。

## 实施与验证

两端已按提案接入。[会话测试](../../../../test/codex-adapter/verifier-session.test.ts)用受控 RPC、内存 MCP 和模拟 Chat 应答检查五个声明、四种判断、参数及签收。每轮仅读一次来源。旧轮未进入核心的无引用 missing 在下一包签收后才首次交给核心，移除取消信号仍被拒，未计入新轮。同批预交、显传项号、冒填来源也未采纳。

[首次类型检查](../../../../release-output/review-team-1222-check/A2/02-typecheck.txt)发现测试的空数组断言使后续元素类型收窄为 never，改用长度断言后[主工程类型检查](../../../../release-output/review-team-1222-check/A2/03-typecheck.txt)通过。[三份隔离测试](../../../../release-output/review-team-1222-check/A2/04-isolated.txt)通过 65 项，余下一项在 Windows 沙箱创建目录链接时遇到 EPERM，授权后[单独复测](../../../../release-output/review-team-1222-check/A2/05-symlink.txt)通过。未测真实客户端、网络模型、桌面组合或实单，未独立验收、未部署。
