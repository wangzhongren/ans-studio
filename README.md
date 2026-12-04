# ANS Studio

[English](README.en.md) · [下载最新版](https://github.com/wangzhongren/ans-studio/releases/latest)

ANS Studio 是一个面向软件项目的桌面 Agent 工作台。打开一个空目录或现有项目，直接向**规划**描述要做的事。规划拟定执行契约，执行安排 Worker，验收独立核对结果。交付获批后，应用把候选文件写回你的项目。

桌面包自带 Electron 和 SQLite。项目在本地工作副本中交付，无需额外部署服务、数据库或 Docker。

## 下载

在 [最新发布页](https://github.com/wangzhongren/ans-studio/releases/latest) 的 Assets 中选择对应的 ZIP 和 SHA-256 校验文件。文件名中的 `<version>` 是发布版本。

| 系统 | 运行包 | SHA-256 校验 |
| --- | --- | --- |
| Windows · x64 | `ANS-Studio-<version>-win-x64.zip` | [校验文件](https://github.com/wangzhongren/ans-studio/releases/latest/download/SHA256SUMS-win32-x64.txt) |
| macOS 13+ · Apple Silicon | `ANS-Studio-<version>-mac-arm64.zip` | [校验文件](https://github.com/wangzhongren/ans-studio/releases/latest/download/SHA256SUMS-darwin-arm64.txt) |
| macOS 13+ · Intel | `ANS-Studio-<version>-mac-x64.zip` | [校验文件](https://github.com/wangzhongren/ans-studio/releases/latest/download/SHA256SUMS-darwin-x64.txt) |

核对 ZIP 的 SHA-256，完整解压后打开 `ANS Studio.exe` 或 `ANS Studio.app`。运行包暂未签名或公证，Windows SmartScreen 或 macOS Gatekeeper 可能提示来源未验证。

## 从空目录开始

1. 创建一个空目录，在侧栏将它选为项目。到**设置**中配置所用运行时并选择模型。
2. 打开**规划**，直接发一条需求。例如「做一个在浏览器本地运行的 3D 赛车小游戏，能用键盘控制并跑完三圈」。
3. 查看规划提出的执行契约，核对目标、工作项、可写文件和验收标准，然后批准开工。开启**替我决策**后，规划可以在授权范围内代你处理。
4. 从规划页顶部打开**执行工单**或**独立验收**查看详情。**任务**在**独立验收**右侧，统一查看待办和运行日志。
5. 验收后核对结论和待交付文件，由你或获授权的规划确认交付。应用把批准的候选写回选中的项目目录。

![规划页演示，顶部可打开执行工单、独立验收和任务](docs/screenshots/planning-change.png)

*演示界面。规划聊天记录需求、运行中的变更和交付过程。*

## 规划、执行、验收

| 角色 | 负责的工作 |
| --- | --- |
| **规划** | 接收需求、澄清问题并拟定执行契约。聊天显示接单、派工、回交、验收和送达。重新打开同一项目，可以回看原来的对话和交付轮次。 |
| **执行** | 按批准的写入范围派工，协调 Worker 并行工作并汇总回交。执行页显示工单、实际在工作的 Worker、相关文件及回交结果。 |
| **验收** | 对照验收标准独立核对候选文件和实际证据，逐项记录通过、发现缺陷或缺少证据。验收报告会注明客户接受的未验证项。 |

Worker 在各自的工作副本中改文件，并通过受控 Shell 执行获准的模块自测。回交可以附上应用记录的实际命令、执行结果和对应文件；验收据此核对证据是否适用于当前候选。获批的项目角色卡和写入边界保存在 `.ans/roles/`，同一项目后续可以复用可核对的原属主。新增角色或改变写入范围时需要确认。

![执行工单演示，显示 Worker、文件和处理状态](docs/screenshots/execution-orders.png)

*演示界面。两名 Worker 正在并行处理工单。*

## 中途变更和缺证恢复

- **变更需求**。在规划聊天里直接说要改什么。涉及已批准的目标、验收标准或写入范围时，应用暂缓旧候选写回，并请你确认修订。修订通过后，执行处理受影响的工单，并复用仍适用于新候选的回执。
- **缺少证据或发现缺陷**。验收列出具体缺项。能补证或修复时，回到相应工单，保留仍有效的文件和回执。无法按原标准取证时，可以在待办中返回规划调整方案或结束本轮。对于只缺证据的条目，你也可以确认接受未验证项，应用会单独记录。
- **恢复中断的工作**。重新打开项目后，在规划聊天中回看原轮次。若任务给出恢复待办，可从原工单续跑，或继续完成已批准的写回。

![独立验收演示，显示候选、逐项验收结论和证据](docs/screenshots/verification-report.png)

*演示界面。月度汇总已通过，空月份还需要补交运行证据。*

## 两个开关

- **替我决策**。授权规划代办开工、变更、缺证处置和交付等适用决定。应用记录决定来源。
- **替我审批**。授权应用按执行层规则处理命令审批，命令仍受项目和工单权限限制。

两个开关可以单独开启或关闭。你可以关闭对应开关，亲自处理当前待办。

## 配置运行时

在桌面**设置**中填写所选运行时的凭据。桌面默认使用 Claude，也可选择 Pi 或 Codex。桌面包读取应用用户数据目录中的 `.env`，从源码运行可用仓库根目录中的 `.env`。将真实密钥保存在本地。完整变量说明见 [`.env.example`](.env.example)。

| 运行时 | 必填配置 | 可选配置 |
| --- | --- | --- |
| Claude | `ANTHROPIC_API_KEY` | `ANS_CLAUDE_MODEL`、`ANTHROPIC_BASE_URL` |
| Pi | `ANTHROPIC_AUTH_TOKEN`、`ANS_PI_BASE_URL`、`ANS_PI_MODEL` | `ANS_PI_CONTEXT_WINDOW` |
| Codex | `CODEX_API_KEY` 或 `OPENAI_API_KEY`，以及 `ANS_CODEX_MODEL` | `ANS_CODEX_BASE_URL`，默认连接 OpenAI Responses API |

通过桌面包运行真实模型需要相应服务的有效凭据及可用端点。

## 从源码运行

发布构建使用 Node.js 24.14.0。准备 Node.js 和 npm 后，在终端执行：

```bash
git clone https://github.com/wangzhongren/ans-studio.git
cd ans-studio
npm ci
npm run build:renderer
npm run app
```

在仓库根目录运行 `node bin/ans.js --help` 可查看 CLI 命令。

```bash
npm run typecheck
npm run typecheck:renderer
node --test --test-concurrency=1 "test/**/*.test.ts"
npm run package:local
npm run verify:local
```

本地包输出到 `release-output/local/`。发布构建配置见 [GitHub Actions](.github/workflows/release.yml)。

## 研究与许可证

ANS Studio 采用 Role-First 的角色权限设计。相关研究见 Zhongren Wang, *Role-First Software Governance: Asymmetric Authority Boundaries for AI-Native Agent Systems*（2026）。[研究论文](https://doi.org/10.5281/zenodo.22824700)

本项目采用 [MIT 许可证](LICENSE)。
