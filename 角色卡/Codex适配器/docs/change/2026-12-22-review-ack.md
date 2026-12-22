# Codex 查询未签收时分开处理等待、失联与冲突

2026-12-22 · A2 · [功能](../feature/direct-role-capabilities.md) · [P1.2](../../../../docs/planning/2026-12-22-review-ack.md) · [B1 A1–A3](../../../../docs/acceptance/2026-12-22-review-ack-b1.md)

## 同版变更提案

原来同批追加调用与首笔查询回显不明都可能停掉当前验收。仅在自动绑定的 `ackRule: 1` 下，[动态工具](../../../../src/provider/codex/session.ts)和 [Chat](../../../../src/common/codex-adapter/chat-transport.ts)将本地拒绝的原参交核心判重，返回对应调用的原反馈。编号或正文明确不符时报告冲突，缺回显与断流保留未确认状态，不能推断提交已收轮。是否隔离后补查由宿主决定。旧版路径和工具权限不变。

## 实施与验证

两端已接入。[会话测试](../../../../test/codex-adapter/verifier-session.test.ts)使用受控 RPC、本地函数桥和模拟 Chat 应答，接入真实运行时工具与桌面 `reviewSession`。冻结材料、存储用夹具。动态端分别省略回显及中断原生事件流。Chat 没有单独的工具回显帧，分别返回缺少正文的结束答复和中断请求，并在回执交给核心时注入错号或正文不符。两端均验证私有回执号错配。

[首轮](../../../../release-output/review-ack-1222-check/A2/01-ack.txt)漏接发包前的登记回调，未签首包被记为运行时故障。补接 `onTurnStarted` 后[原断言通过](../../../../release-output/review-ack-1222-check/A2/03-ack.txt)。[最终定向测试](../../../../release-output/review-ack-1222-check/A2/04-ack.txt) 34/34，[主工程类型检查](../../../../release-output/review-ack-1222-check/A2/05-typecheck.txt)通过。

同批后两笔收到等待提示，首笔正常签收。重放预交保留原拒绝，新号提交后共记四笔。异参同号即使传输正常结束，宿主仍因冲突停组。查询失联在隔离后才作废，换会话重取目录并提交。提交回执不明或已签但未收轮均保留判断、停止结算。未接真实客户端、服务、外部工具、原单或凭据，未独立验收、未部署。
