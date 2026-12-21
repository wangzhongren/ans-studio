# Codex 直交验收按项签收

2026-12-21 · A2 · [功能](../feature/direct-role-capabilities.md) · [方案 P1.1](../../../../docs/planning/2026-12-21-evidence-review.md) · [B1 C1、C2](../../../../docs/acceptance/2026-12-21-evidence-review-b1.md)

桌面新直交单进入 Codex 验收时，第一项随首问送达，后续项随提交结果送达。[Codex 工厂和原生动态工具](../../../../src/provider/codex/session.ts)核五项清单、用户消息及同轮模型响应，[Chat](../../../../src/common/codex-adapter/chat-transport.ts)核请求正文和成功应答。仅用运行时签收及逐次拒绝接口，业务判断归宿主。旧单保留七工具和独立总结，用户无需迁移。

[首轮](../../../../release-output/evidence-review-1221-check/A2/01-v3.txt)发现 Chat 未兼容成功结束且正文为 null 的合法响应，已修正。沙箱内原生 CLI 超时并报告目录占用，已核实并停止本次测试的三个残留回环子进程。获准在沙箱外用临时目录和假凭据[复跑](../../../../release-output/evidence-review-1221-check/A2/03-v3.txt)，固定 CLI 及 Chat 对接 127.0.0.1 受控应答，核首问、提交、补查、换会话、请求与调用号及 HTTP 400。另用受控 RPC 和 fetch 核同批预交、混合拒绝、回显、删改及取消。

新单关闭原生请求和断流重试，禁止自动改推理参数重发。两端收到 HTTP 503 或响应截断都只发出一次携带结果的请求，不激活下一包。[适配器套件](../../../../release-output/evidence-review-1221-check/A2/08-suite.txt) 163 项通过，Windows 跳过既有 POSIX 进程组测试，新增 23 项均通过。[全仓类型复测](../../../../release-output/evidence-review-1221-check/A2/09-typecheck.txt)通过。未测真实模型、桌面组合，未独立验收，未部署。
