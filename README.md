# ANS Studio

[English](README.en.md) · [下载最新版](https://github.com/wangzhongren/ans-studio/releases/latest) · [桌面上手](#桌面上手) · [通过 MCP 调度项目](#通过-mcp-调度项目) · [从源码运行](#从源码运行)

**ANS Studio 是一个桌面 AI 开发工作台。你可以直接在聊天里提需求，也可以让 Codex 通过 MCP 协调多个项目。**

你说清楚要做什么，**规划**列出工作范围和验收标准，**执行**安排各模块的 Worker 编写代码、运行测试，**验收**独立核对改动和运行记录。你可以在同一段对话里追加需求、查看证据，再决定是否把结果写回项目目录。

![月报工具开发中，左侧对话显示需求和执行契约，右侧两名 Worker 分别处理命令行导出和按月汇总](docs/screenshots/execution-orders.png)

## 下载与启动

| 系统 | v2.4.0 下载 | 校验 |
| --- | --- | --- |
| Windows x64 | [下载 Windows ZIP](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/ANS-Studio-2.4.0-win-x64.zip) | [SHA-256](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/SHA256SUMS-win32-x64.txt) |
| macOS 13+ · Apple Silicon | [下载 Mac ZIP](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/ANS-Studio-2.4.0-mac-arm64.zip) | [SHA-256](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/SHA256SUMS-darwin-arm64.txt) |

核对校验值后完整解压，打开 `ANS Studio.exe` 或 `ANS Studio.app`。从 v2.4.0 起不再提供 Intel Mac 版本。当前安装包未经签名或公证，系统可能提示来源未验证。

桌面包自带 Electron 和 SQLite，无需另装数据库、部署服务或启动 Docker。使用真实模型需要可用的模型服务和凭据。项目本身用到的编译器、解释器或其他工具仍需在运行环境中可用。

首次启动时，按你的使用方式选择。勾选「记住我的选择」后，仍可在「设置」里更改启动方式。

| 启动方式 | 适合的场景 | 关闭最后一个窗口后 |
| --- | --- | --- |
| **单体** | 自己在桌面聊天、查看工单和交付文件 | 应用退出 |
| **MCP 后台** | 让 Codex 等外部 AI 提交任务、跟进结果 | 服务继续运行，可从 Windows 系统托盘或 macOS 菜单栏重新打开工作台 |

## 桌面上手

### 1. 选目录，配置模型

选择「单体」，点击「导入项目」，选一个空文件夹或现有项目的根目录。打开「设置」，配置 Claude、Pi 或 Codex 中的一种。具体字段见[模型配置](#模型配置)。

### 2. 直接说需求

例如，做一个月度销售报表工具。把下面这段话发到聊天框就能开始。

> 做一个命令行工具，读取包含日期和销售金额的 CSV，按月汇总到新文件，保留原文件。请用样例数据测试。1 月有两笔销售，分别是 120 元和 80 元，3 月有一笔 50 元。导出的报表要包含 1 月到 3 月，2 月没有交易也要显示 0 元。

规划会提交一份**执行契约**。展开它，核对谁负责哪个模块、允许改哪些文件、怎样算完成。这个例子里，除了检查 1 月合计是否为 200 元，还要确认 2 月显示为 0 元，原始 CSV 保持不变。

获批的角色卡和写入范围保存在项目的 `.ans/roles/` 下。同一项目后续可以复用原团队。新增角色或扩大写入范围需要确认。

### 3. 看执行，随时改需求

批准开工后，Worker 在各自的工作副本里改文件、写测试。执行协调并行任务和集成验证。打开「执行工单」可以看每个 Worker 正在处理的文件，打开「任务」可以查看待办和日志。

如果想改报表顺序，直接在原对话里追加一句。

> 把月份改成倒序排列，金额格式不变。

涉及已批准范围的变更会进入修订，旧结果暂缓写回。修订通过后，执行处理受影响的工单，仍适用于当前代码和要求的测试记录可以复用。

<details>
<summary>查看演示 · 在开发过程中调整报表顺序</summary>

![在同一段对话里确认保留原始 CSV，并追加月份倒序的要求](docs/screenshots/planning-change.png)

</details>

### 4. 核对验收报告，确认送达

打开「独立验收」，逐条查看验收结论。Worker 可以为自己的模块选择测试命令，应用经过 Shell 审批后记录实际执行结果。验收会核对这些记录是否对应本轮准备交付的文件。

![独立验收报告显示按月汇总已通过，但空月份金额为零还缺少运行证据](docs/screenshots/verification-report.png)

图中「按月汇总」已经通过，「空月份金额为 0」还缺少实测记录。打开「任务」可以要求补测。如果你决定接受这个未验证项，交付记录会单独标明。

**看到「结果已写回项目并送达」后，再到项目目录查看成品。** 验收通过和写回是两个步骤。中途退出后，重新打开同一项目可回看历史。如果有恢复待办，可以从原工单继续。

## 哪些决定可以交给 AI

| 授权 | 谁来处理 | 能处理什么 |
| --- | --- | --- |
| **替我决策** | 规划 | 在允许的选项中处理开工、修订、工单异常和交付等决定 |
| **替我审批** | 应用的命令审批机制 | 按项目权限和执行规则判断测试、构建等命令能否运行 |
| **MCP 决策授权** | 获授权的外部 AI | 针对指定项目处理契约、修订、异常和验收通过后的写回 |

前两个开关可以分别控制。例如，想亲自决定改哪些文件，又希望减少测试命令的确认次数，可以只开「替我审批」。遇到无法代办的事项，到「任务」查看原因和可选操作。

## 通过 MCP 调度项目

在外部 AI 客户端里，你可以让 Codex 负责拆解目标、协调项目之间的变更，由 ANS Studio 分别执行每个项目的工单。**一份 MCP 配置可以连接多个项目，每个目录单独授权。**

1. 在 ANS Studio 选择「MCP 后台」。从系统托盘或菜单栏打开「设置」，确认已配置要使用的模型。
2. 在托盘或菜单栏选择「复制 MCP 配置」，把配置导入本机支持 MCP 的客户端。配置含连接凭据，请勿贴进聊天、公开仓库或问题报告。
3. 让外部 AI 请求访问已有的本地目录。在 ANS Studio 的授权弹窗中核对路径，逐个允许。接入多个目录后，用项目 ID 指定每条工单的目标。
4. 如果需要外部 AI 代办工单决定，让它另行申请该项目的决策权限。批准后仅在本次服务期间有效。撤销项目授权、停止 MCP 服务或退出应用，都会收回这项权限。

外部 AI 不能通过决策授权批准命令、跳过独立验收或代你接受缺失的证据。升级时如果移动了程序目录，请从新版托盘或菜单栏重新复制配置。

### 让两个项目共用一份接口约定

假设 A 项目负责生成月报，B 项目负责绘制图表。可以把下面的要求交给外部 AI。

> 请先让 A 组确定月报字段和一份样例，发布为共享契约。B 组绑定这个版本后再开始画图。如果字段不够用，先把问题交回 A 组修订。最后分别列出两个项目的验收结果和交付文件。

共享契约保存的是带版本的接口约定。B 组绑定时需要指定版本和 SHA-256。A 组发布新版后，B 组已有工单仍保留原约定。要采用新版，需重新绑定并在新任务中使用。

<details>
<summary>查看 MCP 工具名和调用要点</summary>

| 操作 | 工具 |
| --- | --- |
| 申请目录授权、列出或切换项目 | `ans_request_project_access`、`ans_list_projects`、`ans_switch_project` |
| 提交需求、修订原工单 | `ans_submit_task`、`ans_revise_task` |
| 查询状态、读取证据和交付结果 | `ans_get_task_status`、`ans_get_task_result` |
| 发布、绑定、申请变更、查询共享契约 | `ans_publish_contract`、`ans_bind_contract`、`ans_request_change`、`ans_get_contract_status` |
| 申请决策授权、提交决定 | `ans_request_decision_access`、`ans_decide_task` |

重试同一次提交或修订时，复用原来的 `requestId`。做决定前先读取最新状态和证据，只能选择当前卡片提供的选项。卡片已变更时，重新读取状态。

[查看 MCP 工具定义](app/desktop/external-ai-mcp.mjs)

</details>

## 模型配置

桌面版可以直接在「设置」中填写。下表列出对应的环境变量，完整说明见 [`.env.example`](.env.example)。

| 运行时 | 必填 | 可选 |
| --- | --- | --- |
| Claude | `ANTHROPIC_API_KEY` | `ANS_CLAUDE_MODEL`、`ANTHROPIC_BASE_URL` |
| Pi | `ANTHROPIC_AUTH_TOKEN`、`ANS_PI_BASE_URL`、`ANS_PI_MODEL` | `ANS_PI_CONTEXT_WINDOW` |
| Codex | `CODEX_API_KEY` 或 `OPENAI_API_KEY`，以及 `ANS_CODEX_MODEL` | `ANS_CODEX_BASE_URL`，端点须兼容 Responses API |

桌面包从应用用户数据目录读取 `.env`，源码运行时可使用仓库根目录的 `.env`。请将真实密钥保存在本机。用 Codex 通过 MCP 调度 ANS Studio 时，工作台仍使用自己配置的模型和凭据。

## 从源码运行

发布构建使用 Node.js 24.14.0。安装 Node.js 和 npm 后，在终端执行以下命令。

```bash
git clone https://github.com/wangzhongren/ans-studio.git
cd ans-studio
npm ci
npm run build:renderer
npm run app
```

<details>
<summary>类型检查、回归测试和本地打包</summary>

```bash
npm run typecheck
npm run typecheck:renderer
node --test --test-concurrency=1 "test/**/*.test.ts"
npm run package:local
npm run verify:local
```

本地包输出到 `release-output/local/`。在仓库根目录执行 `node bin/ans.js --help` 可查看 CLI 命令。正式发布步骤见 [GitHub Actions](.github/workflows/release.yml)。

</details>

## 研究与许可证

ANS Studio 按角色划分规划、执行和验收权限。设计背景见 Zhongren Wang 的论文 [*Role-First Software Governance: Asymmetric Authority Boundaries for AI-Native Agent Systems*](https://doi.org/10.5281/zenodo.22824700)（2026）。

本项目采用 [MIT 许可证](LICENSE)。
