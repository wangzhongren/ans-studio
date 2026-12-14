# 启动方式调度

依据[客户确认](../communication/2026-12-14-startup-modes.md)和[验收基线 S1–S5](../acceptance/2026-12-14-startup-modes-b1.md)，沿用原分支、原属主及既有第 1 节边界。保留共享契约、代决策恢复和转交说明的未提交改动。窗口负责进程、托盘和授权，UI 负责工作台操作。两者各有唯一属主与独立写域，只需约定偏好和托盘动作，不新增角色。跨进程和启动授权按 T3 核验。

| 节点 | 独占预留与交付 |
| --- | --- |
| SM1 桌面窗口 | `app/main.ts`、`app/preload.cjs`、`app/desktop/` 内相关启动、授权、托盘与选择窗模块、`test/桌面应用/interface.test.ts`、`角色卡/桌面窗口/api-spec.md`。负责偏好读写、原生独立选择窗、生命周期、原有授权与明确停止、真实项目状态、托盘菜单和动作投递。 |
| SM2 桌面 UI | `app/renderer/` 内相关桥类型、设置、工作台动作、文案与样式，`test/桌面UI/` 对应测试及 `角色卡/桌面UI/api-spec.md`。负责三种下次启动偏好、保存失败反馈、托盘请求进入现有设置和导入流程。 |

## 并行交接

受限桥采用 `StartupMode = 'ask' | 'standalone' | 'background'`。调用 `getStartupMode(): Promise<StartupMode>`，`setStartupMode(mode: StartupMode): Promise<boolean>`。首次或异常回退为 `ask`，保存只影响下次普通启动。托盘通过 `onTrayAction(callback: (action: 'settings' | 'import') => void): () => void` 投递给可见工作台，冷开窗口须保留动作到监听器就绪，每次只执行一次。权限和项目选择沿用原有受控入口。

两属主在隔离样例自测，交回哈希、命令、结果与未覆盖项。由沟通衔接独立实包验收，区分 Windows 实测与 macOS 逻辑覆盖。不触碰在用实例、真实配置、授权和用户项目，不提交、推送或发布。

## SM3 关联测试维护

SM1、SM2 的生产候选已冻结。`packaged-smoke.ts` 模板注释改为英文后，原有国际化豁免失效。按 [shared-code 边界第 1 节](../../角色卡/shared-code/boundary.md) 将 `test/项目管理/shared/i18n-guard-allowlist.ts` 单独预留给既有共享测试属主，仅移除该项、对应说明并按需校正计数。复跑原守卫并交独立验收，保留其余基线、断言和生产文件。

属主移除一项后保留 55 项豁免，清单检查通过。原守卫 10 项中 8 项通过，硬编码及协议文字两项既有失败保留。回执 `release-output/mcp-shared-contract-check/studio-sm3-guard.log` 已交独立验收。

## 启动方式放行

依据[独立验收 B2](../acceptance/2026-12-14-startup-modes-b2.md)，S1–S5 通过，放行 SM1、SM2。Windows 使用实包副本，macOS 仅核验菜单逻辑和路径分支。未改动在用实例、真实授权和项目。
