# 共享契约与 MCP 调度计划

依据[客户要求](../communication/2026-12-14-shared-contract.md)和[复核后的方案 v1.1](../planning/2026-12-14-shared-contract.md)，在 `codex/mcp-tray-background` 分支的 `6bdd8a7` 上新增跨项目契约能力。跨项目公开协议按 T3 验证。角色指派沿用上轮授权，由沟通核对复用范围并转交开工信号。

## 团队不变

桌面窗口组的既有属主独立维护 MCP 入口、项目授权及直交会话，负责本轮四个工具、契约与工单的持久关联、各次角色输入及相关回归。对照[第 1 节](../../角色卡/桌面窗口/boundary.md)和同步清单，以下文件均为该角色独占，基线无待提交改动。

| 工作 | 本轮写入范围 |
| --- | --- |
| MCP 工具、授权及主进程路由 | `app/desktop/external-ai-mcp.mjs`、`app/desktop/external-ai-access.ts`、`app/main.ts` |
| 契约与工单 | `app/desktop/` 内的 `shared-contract.ts`、`shared-contract-store.ts`、`external-ai-launch-access.ts`、`direct-delivery.ts` |
| 集成测试、接口说明 | `test/桌面应用/interface.test.ts`、`角色卡/桌面窗口/api-spec.md` |

协议跨项目，写入集中在同一桌面调用链。拆分会重复处理授权、版本及重放，增加交接成本。单人顺序实施并自测，独立验收另行核对。无角色或边界变动，无需修改渲染层、preload、权限配置、角色定义或其他项目。

## 顺序与交付

1. 沟通已核定授权子集并转交实施指令。[复核意见](../planning/2026-12-14_review_shared-contract.md)已处置，[验收基线](../acceptance/2026-12-14-shared-contract-b1.md)已就绪。调度将上述范围仅预留给桌面窗口，任务 SC1 对应 A1–A4，遇到范围缺口退回调度。
2. 属主提交候选文件哈希、接口说明、类型检查、MCP 和直交全套相关回归证据。覆盖授权撤销、跨窗口重启、重放、损坏、更新及真实角色输入，保留未绑定项目行为。
3. 沟通协调三个新目录从空项目重做《潮汐港》，分别记录首次偏差、自动退回、人工介入及实际模块联调。由独立验收对照同一候选与基线判定。

## SC1 送验记录

桌面窗口提交以上 7 个生产文件、[接口规范](../../角色卡/桌面窗口/api-spec.md)及[集成测试](../../test/桌面应用/interface.test.ts)。调度核对 7 个生产文件与 Windows 实测包清单一致。原始输出在 `release-output/mcp-shared-contract-check/`。候选清单 `studio-packaged.json` 的 SHA-256 为 `8aca1418a3ba5977bfc35ebd72f5f18c6c3edc1166625ca8db6460f82773770a`。

- `npm run typecheck` 和 `git diff --check` 通过。工具发现、双侧授权、恢复、碰撞和原文传递 5 项通过，见 `studio-sc1-target-role3.log`。其中角色与审批通道由测试提供，实际执行 Node 断言。缺证首次返回原单，补测后通过，旧版结果不计入新版。
- 直交与 MCP 核心套件串行与双并发各 116 通过、2 项联网安装跳过、0 失败，见 `studio-sc1-active-serial.log`、`studio-sc1-active-concurrent.log`。最初未设超时时直交测试子进程未退出，原因未定，保留 `studio-sc1-active.log`。后续在 Node 24.22.1 下用以下命令复测，串行用 `--test-concurrency=1`。

```powershell
node --test --test-timeout=35000 --test-concurrency=2 test/桌面应用/interface.test.ts "test/桌面应用/direct-delivery*.test.ts" "test/编排/direct-delivery*.test.ts" test/runtime-core/direct-delivery-roles.test.ts test/runtime-core/direct-project-dependencies.test.ts test/桌面UI/mcp-workbench-view.test.ts
```

- 两组额外检查有重叠。`studio-sc1-regression.log` 中 236 通过、7 跳过、1 失败。旧 Chief 文本前缀断言只接受 LF，基线 6bdd8a7 的 CRLF 副本复现，LF 副本通过，见 `studio-sc1-baseline2.log`。
- `studio-sc1-regression-direct.log` 中 124 通过、2 项联网依赖安装跳过、1 失败。启用的 MCP 与直交渲染场景均通过。旧任务抽屉夹具缺少 `mcp:workbench-read` 处理器，基线复现，见 `studio-sc1-baseline-ui4.log`。保留两项失败记录，未更改原断言或相关资源。

## 放行

[独立验收 B2](../acceptance/2026-12-14-shared-contract-b2.md) 判定 A1–A6 全部通过。复核 7 个生产文件仍与实测包清单一致，放行 SC1 与《潮汐港》原定三组实测。本次首写与最终联调均未发现约定接口丢失，协调员未因接口问题退单。三组均经历自测失败，B 另有一次回交格式退回。正式测试 35/35 通过，以上两项基线回归保留记录。

C 组另开的车名重叠优化卡仍待确认，未纳入放行。交付包使用首版地图，车名可能重叠。
