---
id: pi-review-team-1222
type: change
title: Pi 分组验收按原生请求绑定工具调用
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented-unverified
related: [pi-direct-role-capabilities, review-binding-1221]
events:
  - date: "2026-12-22"
    kind: created
    summary: 确定请求来源及签收交接点
  - date: "2026-12-22"
    kind: implemented
    summary: 五工具、四种判断及迟到调用完成隔离自测
---

# Pi 分组验收按原生请求绑定工具调用

桌面直接交付选择 [Pi 验收](../feature/direct-role-capabilities.md)时，旧 V3 由模型填写验收编号，提交答复可以附下一包。按[已确认方案](../../../../docs/planning/2026-12-22-review-team.md)和[自动绑定](../../../../docs/planning/2026-12-21-review-binding.md)，新 V3 每轮只审本组一项。应用根据已签收的包补编号。即使上一轮未执行的无引用提交在下一包签收后才执行，也不能算到新项。

[A1 范围](../../../../docs/scheduling/2026-12-22-review-team.md)内只改 [Pi 适配器](../../../../src/common/pi-adapter/real-adapter.ts)和[隔离测试](../../../../test/pi-adapter/verifier-session.test.ts)。bindRole 为 rule 3 的每个会话独立记录工具来源。buildReasoningExtension 在核准 HTTP 请求与正常响应、完成签收后，按工具名及调用号记录请求原轮次。toPiTool 与 buildGovernanceExtension 传该来源给核心执行及报告拒绝。无来源或身份冲突不得重绑。私有答复号、旧 V3、V2 和主机权限保持原状。无选装。

按 [B1 A1、A2](../../../../docs/acceptance/2026-12-22-review-team-b1.md)隔离核实际 SDK 序列化、五工具、四种判断、违规字段、同批预交、迟到及签收，回归旧协议。回退前停派并隔离未结新规则记录。

## 实施和属主自测

Pi SDK 1.1.0 在非严格序列化时漏掉顶层 additionalProperties。[首次实测](../../../../release-output/review-team-1222-check/A1/01-bound.txt)已拒绝多余字段，但出站声明不完整。在新五工具的 before_provider_request 补回 false，保持旧协议不变。调用来源仅存工具名、调用号、原始轮次。跨轮重号标为不可归属，其他会话独立使用相同调用号。旧测试的事件摘要先检查 id 是否存在。

Windows、Node v24.22.1，临时项目、占位配置、本地拦截 fetch 和受控主机答复。四轮共十二次实际 SDK 序列化。首轮无引用 missing 在第二包签收后才交处理器，仍带首轮来源，未在第二轮产生请求或拒绝。改写首问、改写工具结果和中途断流均无对应签收。首次套件日志 03 的路径脱敏失败，仅留退出码，已重新采集。最终[六套隔离测试](../../../../release-output/review-team-1222-check/A1/08-suite.txt) 75/75、[定向严格类型](../../../../release-output/review-team-1222-check/A1/09-type.txt)通过。[候选与依赖](../../../../release-output/review-team-1222-check/A1/10-candidate.sha256)。未连接真实模型或服务，未部署。主机合并、跨组回放和独立验收另核。
