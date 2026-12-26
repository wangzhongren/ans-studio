# 角色直接能力：完整快照与直接回执

目前已实现存储/Service公开能力，以及独立幕僚会话与来源审计窄桥；桌面提交到完整Pipeline接线仍由O1/W1继续。产品或策划调用直接提交时，应用验证真实身份、旧有效摘要、全部目标字节及引用关系，再一次切换有效manifest。规划版本可以没有workflow；这不代表角色已经可以执行。

```mermaid
flowchart TD
  I[可信应用提交整单] --> V[Service核身份、base、目标与修正案全部items]
  V -->|任一无效| X[拒绝；有效基线保持旧版]
  V --> S[Provider保存不可变完整字节]
  S --> J[每operation独立journal]
  J --> C[同项目锁内CAS唯一manifest]
  C -->|旧base已变| X
  C --> M[冻结及应用元数据]
  M -->|成功| A[applied或no-op]
  M -->|提交后失败| P[committed-pending-recovery]
  P --> R[按指针、完整snapshot、同journal核对后补元数据]
```

未修改的引用继承旧snapshot字节；live草稿变化不会改已生效内容。修正案从同份不可变字节解析，漏项或错base不能部分应用。无变化不升版本，同operation重放不重复升版；直接文档提交不重pin旧run。

首次规划发布使用真实已确认意图记录及其完整字节，CAS从不存在的manifest建立t1；缺依据拒绝。执行校验缺workflow明确失败；旧run缺完整八类历史物证也拒绝，不用live材料补造。角色激活snapshot与文档snapshot有各自依据，文档提交保留既有角色物证指针。

独立幕僚入口只接受可信宿主context，工具仅decide_pending_request，禁止生产写入、持久化与自动repin。历史chief-delegated审计保留真实来源，重放不读取当前开关。

实际接口与阶段证据见[api-spec](../../api-spec.md)；演变记录见[本次变更](../change/2026-11-05_change_direct-role-capabilities.md)。本文件不作跨角色整链或独立验收结论。

## 直交验收分组契约

共享解析器用宿主指定的模式区分新直交与旧版。验收组只分配核查责任，不生成开发名册条目或写域。

```mermaid
flowchart TD
  A[宿主传入契约] --> B{工单创建版}
  B -->|早期单或非直交| C[只收原六字段]
  B -->|旧分组单| D[核对一至四组的身份和职责]
  B -->|两角色| R{四项风险与依据齐全且方式相符}
  R -->|否| X[退回纠正]
  R -->|联合或任一触发| D
  R -->|普通| T[禁止分组，核编号唯一]
  T --> S[方式与依据计入契约摘要]
  D --> E[按全部验收编号核唯一归组，含自测]
  E -->|合规| F[分组及适用的方式和依据计入契约摘要]
  E -->|重漏或未知| G[退回分组错误]
  D -->|越权或冲突| G
  C --> H[沿用历史摘要算法]
```

仅旧分组协议允许宿主在初签前补组。两角色契约初签与修订均按声明校验，免卡不影响方式。见[分组契约变更](../change/2026-12-22-review-team.md)与[两角色变更及接线进度](../change/2026-12-26-two-roles.md)。

## 直交验收与普通自测

验收可在同一尝试内连续核查证据。编排把可信主机的绑定交给只读验收会话，按调用号传递请求和结果。自测入口随审批展示，回执与实际执行对应。

```mermaid
flowchart TD
  A[桌面请求治理会话] --> B{验收快照有本次绑定}
  B -->|无绑定| C[验收工具为空]
  B -->|有绑定| D{角色与尝试有效}
  D -->|否| E[停止]
  D -->|旧版 v2| F[运行时注册七项专用工具]
  D -->|独立复核 v3| V[主机直送首项，运行时注册五项专用工具]
  V --> G
  F --> G[主机收到请求并经 Pipeline 调 Service 核验]
  G --> H[主机保存后按请求号答复]
  H --> I{适配器确认实际交付}
  I -->|是| J[主机可激活待用引用]
  I -->|否| K[保持引用不可用]
  W[Worker 自测] --> X{能确认测试入口}
  X -->|发现歧义| E
  X -->|显式或唯一发现| Y[审批展示脚本和实际参数]
  Y -->|批准且复核通过| Z[在一次性副本执行]
  Z --> T[核启动、传输、输入及写审计并回交结果]
```

[治理入口和 Worker](../../../../src/pipeline/orchestration/run-role.ts)只从主机入参取绑定。普通治理角色无法通过运行时选项注入验收工具。[报告入口](../../../../src/pipeline/orchestration/direct-delivery.ts)按 Service 结果交回证明和报告。主机继续负责逐项保存与续验资格。

执行核对用 convener 的项目只读会话，宿主传 executionReview 后提示仅按实发证据逐项判断。独立复核 v3 专用事件使用 verifierReview，首问须有单独的送达确认。定位本身不能证明通过。见[按项审查变更](../change/2026-12-21-evidence-review.md)。

[自测审批](../../../../src/common/编排/shell-approval-context.ts)在完整隔离树上核对默认发现目录，再检查测试授权和入口摘要。歧义或自定义发现请改用显式入口。未批准、工单已变或启动与审计不符时不给有效证明。非零退出回执保留失败事实。见[2026-12-16 变更](../change/2026-12-16-verifier-session.md)。

### O1 当前已实现子链

```mermaid
flowchart TD
  I[真实意图文件与保留确认] --> D[完整文档 snapshot / CAS]
  D --> P[规划协调与 completeTeamPlan]
  P --> A[真实 D3 / 三件独立草稿]
  A --> V[G 纯三文档校验]
  V --> R[独立 active revision / snapshot]
  D --> W[真实已写且已消费许可的首个 workflow]
  R --> F[同 run 完整八 refs 与 workflow 冻结]
  W --> F
  F --> E[worker 正式派发与写集交集]
  E --> C[真实报告 ref / 原创建者收口]
```

本轮精确 154/154、主 TS 0；实际 API/限制见 api-spec 末节。stop/restart、规划 draft 收口依据、四 Fn 通知、桌面 worker/依赖消费与完整 Interface 验收仍未完成；不以单层正例代替整链结论。
