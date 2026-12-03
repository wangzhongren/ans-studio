# 撤回待签 V6 并从原 A11 继续调度

2026-11-30 · `fix/blocked-scope-free-reply` · 工作树基线 `0f40fceed6bc1c387baffd65ceb951c56cf11e70`，产品基线 `8a238a94f2ac46b2c0527484287b348e7b01f2ed` · T3。客户明确授权撤回原肉鸽尚未签发的 V6，保留草案和审计，从原 A11 按已签 V5 和原四条测试回执继续。沟通记录 SHA-256 `f611046e9872b3d5ba9243ae6b10341cbba91cdd86cb035ada9b2ae690791650`，独立 B1 SHA-256 `e4c68a7ec6f59d4d9ec61e142fb36e7cab5fbeebe78e32ef7e117ea2e8ccbd10`。[客户确认](../communication/2026-11-30_withdraw-v6-continue-v5.md) [前轮回执复用 B2](../acceptance/2026-11-30_receipt-reuse-v5-b2.md) [独立 B1](../acceptance/2026-11-30_withdraw-v6-continue-v5-b1.md)

## 原岗位和精确写集

沿用原编排、原桌面窗口、原测试及独立验收。优先复用正式修订卡的普通选择及现有主窗口、审计和现行回执复核入口。原修订案的适用性和权限由原属主控制，无新增角色。花括号只列明确文件。[原修订卡正式写域](2026-11-29_document-revision-return-correction-task-plan.md) [原回执复核工作单](2026-11-30_receipt-reuse-v5-task-plan.md)

| 工单与现任属主 | 精确写集 | 交付 |
| --- | --- | --- |
| WV6-O 编排 | `src/model/durable-workflow.ts`、`src/service/durable-workflow/{document-revision,public,path-a}.ts`、`src/pipeline/orchestration/durable-workflow.ts`。仅原妥协路线准入及终态作用门确需时 `src/service/durable-workflow/{blocked-routing,effects}.ts`。既有 `test/编排/durable-workflow/{document-revision,workflow-owned-dispatch}.test.ts`。 | 冻结本人撤回、证据绑定与同一执行的两次结算。第一阶段事务登记并停用旧卡，待持久事实由原 Dapr 执行消费后只解除该修订的暂停。仅退役已核对应的旧修订路线，保留原证据阻塞和原节点地址。旧拒绝仍按原语义暂停。 |
| WV6-D 桌面窗口 | `app/desktop/{durable-document-revision,customer-input,durable-blocked-routing}.ts`、`app/desktop/session/fixed-workflow/stage-dispatch.ts`，文案确需时 `app/desktop/durable-workflow-role-text.json`。既有 `test/桌面应用/{decision-service,durable-path-a}.test.ts`。 | 仅现有正式修订卡、当前有权限主窗口明确提交，普通选项显示区别于拒绝的「撤回草案并继续」。自动代决策、模型与普通指令入口不提供撤回。取消旧待批卡，待消费后接通原回执复核。只退休对应旧作者和妥协触发。 |
| WV6-T 测试 | 仅既有 `test/测试/durable-workflow/desktop-path-a.test.ts`。 | 复用 Windows 原生受控夹具。核真实本人撤回、持久化、拒绝对照、重启、同 A11、旧草案保真、V5 复核、剩余缺项及原游戏测试零增量。 |

## 撤回与继续边界

核真实当前项目、实例、同 A11 节点与轮次、原工作流父任务、未签发修订 ID、当前正式卡请求和摘要、草案证据摘要、原签发标准及其实际批准。原对象当前为 `rev-b97bf0bbf36ee2d8704955e37e7ca4097ae43feb`，草案 SHA-256 `368403ac6cdfd13f669aadd1e3b6988f944dbfff3c4fa6461eb37e6bb68ecaf0`，沿同候选 `6cdb926e0a89031901d747c7db58dd067d0731c0`、A11 entry 14、attempt 2 和已签 V5 `074fa2f7a9baefb6ac20e53a5a8c8a04482b2247420e95504e7a135d0a512833`。生产实现从受信工作流取这些身份，计划标识仅供实盘与测试取证。

只受理当期待批且无签发批准的精确草案。第一阶段在同事务写入待归约持久撤回事实和待撤状态，封存旧卡并继续停车。原 Dapr 执行消费时按原地址、旧路线和实际作用结算复验后原子登记 `withdrawn`。只有匹配的撤回结算可释放本案阻塞，原节点的其他暂停条件按原契约判断。批准、纠正和撤回竞争由同一当前证据与事务状态收口。迟提交不得重新激活，既有拒绝和签发证据语义沿用。草案、事实与历史批准均可读，重开与重复动作复验同一结算。已签标准原件保持相同。原 A11 通过既有复核入口按事实 126–129 继续，只接纳真实可证覆盖。剩余缺项送原幕僚并核实际收件。达到既有正式门槛后才进入独立 A12b，之后依实际记录核合并与送达。原业务数据仅可通过已授权的应用入口操作，实施者以隔离测试取证。

## 放行与证据

已核已保存 P1 SHA-256 `b029084af3759c175fa27792902de5106b259bbba2f73a03d80854b73e6890b1`、独立 B1 及客户明确批准的撤回行为。按表放行 WV6-O、WV6-D、WV6-T，授权沟通作为可信启动端代启原属主。O 固定持久合同，D 复用原卡及状态接线，T 可并行准备已有夹具，在 O/D 同一候选冻结后执行原生。独立策划复核若发现实际范围变化，回到原调度边界核对。独立 B2 核实际撤回、旧草案摘要及历史、同一 A11、V5、四条原命令证据和正式收件，按实际状态登记后续。[已保存 P1](../planning/2026-11-30_withdraw-v6-continue-v5.md)

## S1 原接线补充放行

- WV6-D 精确增列 `app/desktop/durable-workflow-a.ts`，限既有零缺项唤起守卫接纳已正式消费的 `withdrawn` 状态。已批的原桌面单位测试覆盖原任务、原证据与待撤状态仍停车。沿既有原运营一次性送达键及只读守卫。[桌面窗口 Section 1](../../角色卡/桌面窗口/boundary.yaml)
- WV6-U 由原桌面 UI 属主负责，精确 `app/renderer/src/chat/decision-dialog.ts` 和 `test/桌面UI/decision-card-view.test.ts`。仅适配受信正式修订卡上的批准、拒绝、纠正文字及条件撤回四种唯一确切选项同时出现，保持现有纠正入口可用，拒绝重复、陌生或来源不合格的选项集合。撤回的实际权限及结算仍由桌面和编排受信入口核验。[桌面 UI Section 1](../../角色卡/桌面UI/boundary.yaml) [原修订卡适配](2026-11-29_document-revision-return-correction-task-plan.md)

两项属主和既有角色权限均已核，现正式放行并授权沟通代启原 D/U。原生验证可从同一冻结候选重建 renderer bundle，增补不含原业务实盘操作。
