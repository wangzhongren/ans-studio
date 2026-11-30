# Dapr 历史膨胀与读取失败调度

2026-11-30 · `fix/blocked-scope-free-reply` · 基线 `8d2bff4a0926a80b98c2db285ccfb141358bb2cd` · T3。客户确认修正两处故障。Dapr 已确认接收的业务唤醒仍被重送，32,765 条历史和四个附加键形成 32,769 个 SQLite 绑定参数，导致原审批卡失效。客户记录 SHA-256 `a2129f3010f46ef699fc07ccdb1ba050bda00deb346d22e807b6cf53bf634ab3`，独立 B1 SHA-256 `07157b1befc80c5ebf5c0457d2a02163629deb2c9ae9cf6c65f79d64be1ad4ec`。原业务审批范围仅对已确认 V5 摘要有效。[客户确认](../communication/2026-11-30_dapr-history-growth.md) [独立 B1](../acceptance/2026-11-30_dapr-history-growth-b1.md) [策划记录](../planning/2026-11-30_dapr-history-growth.md)

## 工单和现有属主

沿用原编排、装配、测试与独立验收。编排按原 Path A 通用执行与持久化授权接续，装配覆盖其 Section 1 的私有构建源、接线测试与现有发布构建入口，测试覆盖其 `test/测试/`。花括号只列明确文件。工具链和源码准备在已忽略隔离构建目录进行。[编排原专用写域](2026-11-17_path-a-dapr-team-plan.md) [装配 Section 1](../../角色卡/装配/boundary.yaml) [测试 Section 1](../../角色卡/测试/boundary.yaml)

| 工单和属主 | 精确写集 | 交付 |
| --- | --- | --- |
| DRH-O 编排 | `src/provider/durable-workflow/ledger.ts`、`src/service/durable-workflow/public.ts`、`src/pipeline/orchestration/durable-workflow.ts`，以及既有 `test/编排/durable-workflow/definition-ledger.test.ts`，必要时 `test/编排/durable-workflow/real-worker.test.ts`。 | 由账本持久保留唤醒认领、确认和退避。已由 Dapr 确认接收的同一业务键即使仍待归约也停止重送。存量确认、当前可发送与待查不确定确认分别保留。领取先按当前可用执行过滤，再选有界批次，发送前重核执行，迟到确认和旧执行地址隔离。未知确认做持久的低频退避重试，重开维持退避与可观测状态。持续离线时保留待送事实，恢复后单一有效事实可自动递交，业务归约及受保护作用保持幂等。保留 Wake 形状、冻结定义、执行器版本、Activity 及重放语义。 |
| DRH-Z 装配 | `src/common/装配/dapr-assets.mjs`、同目录必要的 `dapr-native-build.mjs` 和 `dapr-sqlite-bulkget.patch`，既有 `test/装配/{dapr-host,release-packaging}.test.ts`。现有 `.github/workflows/release.yml` 仅锁定相同工具链及产物校验确需时接线。 | 锁定上游 Dapr `v1.19.1` (`cfb5ee090dda7cfc26145c7703605d831350aa2a`)、官方模块校验、Go `1.26.10` 与目标参数。在实际运行的 SQLite `BulkGet` 上以参数化安全批量查询同一只读快照，完整合并，保持缺键、重复、TTL/ETag 元数据及原错误语义。任一批次失败整次失败。用现有桌面装配入口验证原生候选，明确标识 ANS 修订二进制及其来源，Scheduler 保持官方哈希。记录输入、补丁、输出摘要和复构证据。 |
| DRH-T 测试 | 既有 `test/测试/durable-workflow/{desktop-native,desktop-path-a}.test.ts`，仅原生装配需要时同目录 `fixture.ts`。在隔离副本及 `release-output/dapr-history-repair/` 归集原始证据。 | 验证旧 Dapr 实际失败、新包完整读取，覆盖批次边界、缺键、跨批一致性、实际错误和重开。复算原历史每键、原执行、原四回执及唤醒次数，以及应答丢失和多个有效实例的受控重试。 |

独立 B1 已冻结。按确认的两处修复范围正式放行 DRH-O、DRH-Z，授权沟通作为可信启动端代启现任编排与装配。策划正式版本与独立复核补入冻结候选证据，实质反馈若触及范围或兼容性由原属主处理。新构建材料限精确文件，实际额外路径先报调度。装配与测试工单交付本地可复现候选和隔离验证，原实例续接由沟通凭隔离结果、当前授权及正式应用入口执行。[独立 B1](../acceptance/2026-11-30_dapr-history-growth-b1.md)

## 本地侧车参数与测试并行补充放行

补充放行 DRH-Z 仅编辑 `src/provider/dapr-host/supervisor.ts::sidecarArgs`，将现场已验证的 `--max-body-size 16Mi` 接入随桌面应用启动的本地 `daprd`。原快照解码后为 9,582,915 字节，须在隔离副本同时验证分批读取及 sidecar 传输可用性。运行时大小配置保障历史跨进程读取后的传输，原生 SQLite 分批仍承担绑定参数保护。归属沿原 Path B W3 宿主基础设施专用预留，按本任务精确续授一处入口，角色卡及常态 Section 1 无需变更。既有 `test/装配/dapr-host.test.ts` 可验证参数与实际启动。[既有装配宿主授权](2026-11-17_path-b-dapr-team-plan.md)

正式放行 DRH-T 原测试属主先并行准备已有 `test/测试/durable-workflow/desktop-native.test.ts` 的隔离原生用例，授权沟通代启。实际原生候选验收等 O/Z 同版冻结后进行。未知确认验证增加持续离线超过初始重试次数后恢复的场景，要求单一待送事实仍可抵达，且观察窗口内重试保持有界低频。原项目确认、恢复、卡验证和实测结果按现有证据顺序办理。

## 证据顺序与原实例核验

1. 冻结上游来源和隔离基线，复算实际 6,860 Wake 与 42 个业务键，以及 #140 单键的 1,998 条记录与 1,997 次重复。标清统计口径与持久来源。原数据库以一致副本或等形真实 SQLite/Dapr 复现 Bind 上限。原件保留有效快照、摘要、原执行地址及历史尾部。
2. O 确认后保持原事实待消费并验证无续发，覆盖旧确认、旧阶段和换代、认领后重开、确认前后断网、持续未知回执及后续新有效事实。Z 用原生模块定向测试和真实桌面入口验证多个批次同快照、缺项保真、全次报错、二次构建、现有打包来源与原 Scheduler。先测 Windows x64，任何其他发布目标按真实构建和核验登记。
3. 先以冻结候选在原配置隔离副本复读全部历史，核原 A11、执行 ID 与事实 126–129 的键、摘要、退出码和归属。只经客户已确认的正式应用路径续原实例，保留四件原回执且游戏测试新增为零，原 SQLite 与 Dapr 历史原件保持完整。对原 V5 只核摘要 `074fa2f7a9baefb6ac20e53a5a8c8a04482b2247420e95504e7a135d0a512833` 的现有卡和实际审核进展。隔离实物、原实例正式结果和不可核事实分别记入证据，独立 B2 对照产品提交、树、二进制与测试版本判定。
