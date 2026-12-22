# 跨工作项回执、按进展验收与原卡复核

2026-12-22 桌面窗口 V/B/L、S/F、H。依据[已确认方案 P1.1](../../../../docs/planning/2026-12-22-review-receipts.md)、[指派 T1.0](../../../../docs/scheduling/2026-12-22-review-receipts.md)和[验收 B1](../../../../docs/acceptance/2026-12-22-review-receipts-b1.md)。无选装。

V/B/L 核跨项回执、版本、证据印章和原卡原子决定。S/F 核已签收的正文、同次执行、进展、重放和独立组超时。H 按作业选择材料和计时，核原卡历史、授权、旧版时限及冻结实物，原卡合格才能关联新作业，交付仍由原审批和实物读回把关。回退先停派，保存所有历史和未结账，禁用旧版解释新账。

按统筹交接，H 自测该文件的定向项，主机全套留 Q 组合回归。[末轮 14 项](../../../../release-output/review-receipts-1222-check/H/07-final.txt)全部通过。[类型检查](../../../../release-output/review-receipts-1222-check/H/06-types.txt)通过。首次新增测试断言的可空消息类型报错，已补缺省消息并复跑。

临时项目依次重放旧两作业各两次，前三项缺证且收轮，第四包已签未收轮，旧期限过后 47 毫秒停办。核只读预览、授权变化、同卡并发只成一笔、唯一新作业从首项重审、重启后复核审批和两文件回执。无迁移史由 L 和 Q 另核。未接触正式工单或真实服务。

## 写回复核

Q 的 r2 复测发现旧材料校验阻断新版写回。F 增加重放证明参数后，H 将桌面、委托及 MCP 的审批核验和普通、联合写回接到本次报告重放得到的 proofs。保留授权、审批、版本、产物预检、实物读回及缺证处置。[隔离组合](../../../../release-output/review-receipts-1222-check/H/08-replay.txt)中四次历史后重验 27 项和无迁移超时卡均完成写回，三项主机测试与简单规划通过。两项分组断言未过，分别为组完成顺序和返工后会话数，交统筹复核。[旧版产物和审批](../../../../release-output/review-receipts-1222-check/H/10-artifacts.txt)四项通过。类型检查通过。

[单独复跑](../../../../release-output/review-receipts-1222-check/H/11-joint.txt)中联合调用和写回通过。返工后会话数仍为 4，原断言要求 3，待复核本轮跨项回执变化是否使旧证明失效。

Q [分组补证](../../../../release-output/review-receipts-1222-check/Q/team2.txt)九项通过。旧版仍为三次，新版受重测影响的项需重验，静态独立组仍能复用。

## 联合编译回执

F 从已签收引用还原每项上下文。H 在 [checkJointReport](../../../../app/desktop/direct-delivery-joint-flow.ts) 保留来源、时效及送达检查，编译型上下文仅交 replayCompiledJoint 核同次执行和逐模块引用。重放失败即使能命中旧文本也保留缺证。旧链仍按原规则核对。

首次隔离测试七项通过，一项临时目录硬链接被沙箱拦截。获准后[联测九项](../../../../release-output/review-receipts-1222-check/H/14-compiled.txt)全部通过，含旧版来源预览、联合调用和写回、编译链实测证据的正反例。[类型检查](../../../../release-output/review-receipts-1222-check/H/13-types.txt)通过。全 C# 模块真实编译与主机写回另交 Q 隔离验证。
