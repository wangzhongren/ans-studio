# ANS Studio

[English](README.en.md) · [GitHub Releases](https://github.com/wangzhongren/ans-studio/releases)

ANS Studio 是一个面向软件项目的桌面 Agent 工作台。从空目录或现有项目开始，直接向「规划」描述需求。应用将需求整理成执行契约，安排 Worker 实施，并在独立验收和交付决定完成后将结果写回项目。

这里展示仓库 `main` 分支的桌面界面与使用流程。桌面包自带 Electron 和 SQLite，交付使用本地工作副本。

![ANS Studio 的执行页，两个 Worker 分别处理 index.html 和 style.css](docs/screenshots/execution-orders.png)

## 规划、执行、验收

| 角色 | 在工作台上可以看到什么 |
| --- | --- |
| **规划** | 在聊天里接收需求、补充说明和运行中的变更。把目标、工作项、可写文件和验收标准整理成执行契约。聊天里持续显示接单、派工、回交、验收和送达。 |
| **执行** | 按已批准的写入范围派发工单，协调并行 Worker，汇总实际文件与回执。页面直接显示工单、负责人、文件范围和结果。准备基线、派工、整合或写回时，执行自身也会显示「工作中」。 |
| **验收** | 独立核对冻结的候选文件、验收标准和实际凭据。页面逐项显示结论与说明，交付批准后由应用写回项目。 |

Worker 在隔离工作副本内实施，自测后回交。已批准的项目角色卡和写入边界存放在 `.ans/roles/`。同项目后续工单可以沿用有可核验批准记录的原属主，新增角色或变更写入范围时会出确认卡。

## 执行中改变需求

直接在「规划」聊天里说清楚要改什么。规划会回答普通问题，意图不明确时先澄清，明确的改动会登记到当前工单。

变更待确认时，应用暂缓旧候选写回。变更涉及已批准的目标、验收或写入范围时，由你在任务中心确认，也可以开启「替我决策」授权规划处理。修订通过后，执行只重派受影响的工作项，仍适用且通过核对的回执可以继续使用。

![规划聊天显示同一工单的改色需求、受影响工作项和暂缓写回状态](docs/screenshots/planning-change.png)

下图展示同一次改色测试的最终验收。HTML 原回执继续使用，CSS 工单重新执行，验收在新候选上再次核对两个文件。

![验收页显示当前候选的两项验收标准、证据和正式送达结果](docs/screenshots/verification-report.png)

## 下载与快速上手

公开运行包和校验文件见 [v2.2.0 发布页](https://github.com/wangzhongren/ans-studio/releases/tag/v2.2.0)。

| 系统 | 下载 | SHA-256 校验 |
| --- | --- | --- |
| macOS 13+ · Apple Silicon | [mac-arm64.zip](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/ANS-Studio-2.2.0-mac-arm64.zip) | [校验文件](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/SHA256SUMS-darwin-arm64.txt) |
| macOS 13+ · Intel | [mac-x64.zip](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/ANS-Studio-2.2.0-mac-x64.zip) | [校验文件](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/SHA256SUMS-darwin-x64.txt) |
| Windows · x64 | [win-x64.zip](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/ANS-Studio-2.2.0-win-x64.zip) | [校验文件](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/SHA256SUMS-win32-x64.txt) |

1. 核对下载包的 SHA-256，完整解压后打开 `ANS Studio.app` 或 `ANS Studio.exe`。
2. 在左下角导入项目目录，再到「设置」填写所选运行时配置。桌面默认使用 Claude，也可以切换到 Pi 或 Codex。
3. 进入「规划」并提交需求。需要你决定的事项会出现在任务中心。
4. 切到「执行」看派工、写入范围和回交，切到「验收」看逐项结论和送达结果。

**「替我决策」处理交付流程中的适用决定。** **「替我审批」处理执行层的命令审批。** 两个开关分别设置，决定会记录来源。

### 运行时配置

桌面包使用应用用户数据目录中的 `.env`，从源码启动时可使用仓库根目录的 `.env`。各运行时的配置彼此独立。变量完整说明见 [`.env.example`](.env.example)。

| 运行时 | 所需配置 | 可选配置 |
| --- | --- | --- |
| Claude | `ANTHROPIC_API_KEY` | `ANS_CLAUDE_MODEL`、`ANTHROPIC_BASE_URL` |
| Pi | `ANTHROPIC_AUTH_TOKEN`、`ANS_PI_BASE_URL`、`ANS_PI_MODEL` | `ANS_PI_CONTEXT_WINDOW` |
| Codex | `CODEX_API_KEY` 或 `OPENAI_API_KEY`，以及 `ANS_CODEX_MODEL` | `ANS_CODEX_BASE_URL` |

## 从源码运行

需要 Node.js 23.6+ 和 npm。

```bash
git clone https://github.com/wangzhongren/ans-studio.git
cd ans-studio
npm ci
npm run build:renderer
npm run app
```

在仓库根目录可用 `node bin/ans.js --help` 查看 CLI 命令，或用 `npm run demo` 运行本地演示。

```bash
npm run typecheck
npm run typecheck:renderer
node --test "test/**/*.test.ts"
npm run package:local
npm run verify:local
```

本地包生成在 `release-output/local/`。发布流程见 [GitHub Actions 配置](.github/workflows/release.yml)。

## 研究与许可证

ANS Studio 采用 Role-First 的角色权限设计。相关研究见 Zhongren Wang, *Role-First Software Governance: Asymmetric Authority Boundaries for AI-Native Agent Systems*（2026）。[研究论文](https://doi.org/10.5281/zenodo.22824700)

本项目采用 [MIT 许可证](LICENSE)。
