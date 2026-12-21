# ANS Studio

[中文](README.md) · [Latest release](https://github.com/wangzhongren/ans-studio/releases/latest) · [Desktop quickstart](#desktop-quickstart) · [Coordinate projects over MCP](#coordinate-projects-over-mcp) · [Run from source](#run-from-source)

**ANS Studio is a desktop workspace for software development with AI agents.** Describe a change in chat, or use an external AI client such as Codex to coordinate several projects over the Model Context Protocol (MCP).

**Planning** defines the scope and acceptance criteria. **Execution** assigns workers to write code and run tests. **Acceptance** independently reviews the changes and the test results. You can revise the request in the same conversation, inspect the evidence, and decide when to write the changes back to your project.

![The chat shows the requirements and execution contract for a monthly sales report. Two workers are building the command-line export and monthly totals in parallel.](docs/screenshots/execution-orders.png)

*The screenshots use the Chinese interface. The instructions below use the English labels.*

## Download and launch

| Platform | Download v2.4.0 | Checksum |
| --- | --- | --- |
| Windows x64 | [Windows ZIP](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/ANS-Studio-2.4.0-win-x64.zip) | [SHA-256](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/SHA256SUMS-win32-x64.txt) |
| macOS 13+ · Apple Silicon | [Mac ZIP](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/ANS-Studio-2.4.0-mac-arm64.zip) | [SHA-256](https://github.com/wangzhongren/ans-studio/releases/download/v2.4.0/SHA256SUMS-darwin-arm64.txt) |

Verify the ZIP’s SHA-256 checksum, extract the entire archive, and open `ANS Studio.exe` or `ANS Studio.app`. Starting with v2.4.0, ANS Studio no longer ships an Intel Mac build. The bundles are unsigned and the Mac app is not notarized, so your operating system may warn that it cannot verify the publisher.

ANS Studio includes Electron and SQLite. You can run it without deploying a service, installing a database, or setting up Docker. You’ll need access to a model endpoint, valid credentials, and any tools your project requires, such as a compiler or interpreter.

Choose a startup mode on first launch. If you select **Remember my choice**, you can still change it later in **Settings**.

| Startup mode | Use it to | When you close the last window |
| --- | --- | --- |
| **Standalone** | Chat with the team, review work orders, and inspect files before delivery | ANS Studio quits. |
| **MCP background** | Let an external AI client submit tasks and track results | The service keeps running. Reopen the workspace from the Windows system tray or the macOS menu bar. |

## Desktop quickstart

### 1. Choose a folder and a model

Start in **Standalone** mode. Select **Import project** and choose an empty folder or the root of an existing project. Open **Settings** and configure Claude, Pi, or Codex. See [Model configuration](#model-configuration) for the required fields.

### 2. Describe what you want

Try this request in chat to build a monthly sales report.

> Build a command-line tool that reads a CSV of transaction dates and sales amounts. Write monthly totals to a new CSV and leave the original file unchanged. Test it with two sales in January (120 and 80) and one in March (50). Include every month from January through March, with a total of 0 for February even though it has no sales.

Planning drafts an **execution contract**. Expand it to review who owns each module, which files each worker can change, and how the team will check the result. For this example, look for checks that January totals 200, February appears with a zero, and the input file stays unchanged.

ANS Studio saves approved role cards and file permissions in `.ans/roles/` so the same team can work on later requests in this project. Adding a role or expanding its write permissions requires confirmation.

### 3. Follow the work and revise the request

Once you approve the contract, workers edit files and write tests in separate working copies. Execution coordinates parallel work and integration checks. Open **Execution work orders** to see which files each worker is handling. Open **Tasks** for pending decisions and logs.

To change the report while work is underway, send a follow-up in the same chat.

> Sort the months from newest to oldest. Keep the amount format unchanged.

If the change affects the approved scope, ANS Studio pauses delivery of the earlier result and requests approval for a revision. Execution then updates the affected work orders and can reuse test results that still apply to the revised code and requirements.

<details>
<summary>See how to change the sort order during development</summary>

![The user confirms that the original CSV will be preserved and asks for the months in descending order in the same conversation.](docs/screenshots/planning-change.png)

</details>

### 4. Review the evidence and confirm delivery

Open **Independent acceptance** to see the finding for each criterion. Workers choose test commands for their modules. Once a shell command is approved, ANS Studio records the actual result. Acceptance checks that the evidence matches the files proposed for delivery.

![The acceptance report shows that monthly totals passed. Evidence is still missing for months with no transactions.](docs/screenshots/verification-report.png)

In this report, the team verified the monthly totals but hasn’t shown that February appears with a zero. Open **Tasks** to request the missing test. If you choose to accept an unverified item, the delivery record identifies it separately.

**Passing acceptance and writing files back are separate steps.** Check the output in your project folder once you see this message in chat.

> The result was written back to the project and delivered.

If work stops midway, reopen the same project to review its history. When a recovery action is available in **Tasks**, you can resume the original work order.

## What you can delegate

| Control | Who decides | Scope |
| --- | --- | --- |
| **Decide for me** | Planning | Chooses among the available options for starting work, revising a contract, resolving work order issues, and approving delivery. |
| **Approve for me** | ANS Studio | Evaluates shell commands, including tests and builds, under the project’s permissions and execution rules. |
| **MCP project access** | An external AI using the authorized configuration | Handles contracts, revisions, and work order issues. It can approve writing files back once all independent acceptance checks pass. |

The two desktop switches work independently. To keep control over which files may change while reducing prompts for test commands, turn on **Approve for me** alone. If ANS Studio needs your input, open **Tasks** to see why and review your options.

## Coordinate projects over MCP

An external client such as Codex can break down a goal and coordinate changes across projects. ANS Studio runs the work orders for each project. **One MCP configuration can connect to multiple projects. You authorize each folder separately.**

1. Start ANS Studio in **MCP background** mode. Open **Settings** from the system tray or menu bar and check your model configuration.
2. Select **Copy MCP configuration** from the same menu and import it into an MCP client on this computer. The configuration contains credentials. Keep it out of chat, public repositories, and issue reports.
3. Ask the client to request access to an existing local folder. On the first request, check the resolved path and runtime, then select **Allow access and decisions**. **Approve each folder once. Valid approvals from before an upgrade still apply.** Declining, closing the dialog, timing out, or disconnecting leaves the folder unauthorized.
4. Ask the client to specify the project ID, read the latest decision card, check the evidence, and submit one of the available options. ANS Studio never selects an option for the client. **Commands require separate approval.** The client cannot approve commands, accept missing evidence, or bypass independent acceptance. Open **Tasks** to handle decisions that require your input.

Decisions require **MCP background** mode on Windows or macOS and the configuration copied above. Each client can decide only for its own authorized projects. Standalone mode, temporary window connections, legacy single-project configurations, and legacy invitations do not support delegated decisions. If you move the app during an upgrade, copy the configuration again from the new installation.

- **Pausing the service, leaving background mode, or quitting** invalidates old connections and decision digests. Disconnecting ends requests in progress. External requests cannot wake a paused service. Once you resume or restart, a client with valid project access can read a fresh card and submit its choice.
- **To revoke access**, open the project and select **Project permissions** → **Revoke launch permission**. Reconnecting or restarting cannot restore access. You must approve the folder again and the client must read a fresh card. Revoking or replacing a source project’s authorization also invalidates cards that depend on its shared contracts or joint work orders. Independent projects are unaffected.

### Share an interface between two projects

Suppose Project A generates the monthly report and Project B charts the results. Give your external AI client this request.

> Ask Team A to define the report columns and publish them with a sample as a shared contract. Have Team B bind that version before building the chart. If a field is missing, send the question back to Team A for revision. Show me the acceptance results and delivered files for each project separately.

A shared contract records a versioned interface. Team B binds a specific version and SHA-256 digest. If Team A publishes an update, existing work orders keep their original version. To adopt the update, bind the new version before submitting a new task.

<details>
<summary>MCP tools and retrying requests</summary>

| Operation | Tools |
| --- | --- |
| Request folder access, list projects, or switch projects | `ans_request_project_access`, `ans_list_projects`, `ans_switch_project` |
| Submit a task or revise an existing one | `ans_submit_task`, `ans_revise_task` |
| Check status, evidence, and delivery results | `ans_get_task_status`, `ans_get_task_result` |
| Publish or bind a shared contract, request changes, or check its status | `ans_publish_contract`, `ans_bind_contract`, `ans_request_change`, `ans_get_contract_status` |
| Submit a decision for the current card | `ans_decide_task` |
| Optional compatibility check for existing access. It never prompts or grants access. | `ans_request_decision_access` |

Reuse the same `requestId` when retrying a submission or revision. If a regular worker’s first model request fails, the client can choose to retry the original work order when the card offers that option. This works even if there is no recommendation and **Decide for me** is off. ANS Studio checks the failure evidence from that turn and the file state before retrying.

Pass `projectId` explicitly to `ans_get_task_status` to read the card, then check the evidence with `ans_get_task_result`. Submit `projectId`, `taskId`, `approvalId`, `decisionDigest`, and the selected `optionId`. Include an explanation in `detail` when required. Read the card again if it changes. Only the `delivered` status confirms delivery.

[View the MCP tool definitions](app/desktop/external-ai-mcp.mjs)

</details>

## Model configuration

Enter credentials in **Settings** or use the corresponding environment variables below. See [`.env.example`](.env.example) for the full list.

| Runtime | Required | Optional |
| --- | --- | --- |
| Claude | `ANTHROPIC_API_KEY` | `ANS_CLAUDE_MODEL`, `ANTHROPIC_BASE_URL` |
| Pi | `ANTHROPIC_AUTH_TOKEN`, `ANS_PI_BASE_URL`, `ANS_PI_MODEL` | `ANS_PI_CONTEXT_WINDOW` |
| Codex | `CODEX_API_KEY` or `OPENAI_API_KEY`, plus `ANS_CODEX_MODEL` | `ANS_CODEX_BASE_URL` for a Responses API-compatible endpoint |

The packaged app reads `.env` from its user data directory. When running from source, you can use `.env` in the repository root. Keep your keys local. Even when Codex coordinates projects over MCP, ANS Studio uses its own model settings and credentials to run the work.

## Run from source

Release builds use Node.js 24.14.0. With Node.js and npm installed, run the following commands.

```bash
git clone https://github.com/wangzhongren/ans-studio.git
cd ans-studio
npm ci
npm run build:renderer
npm run app
```

<details>
<summary>Type checks, regression tests, and local packaging</summary>

```bash
npm run typecheck
npm run typecheck:renderer
node --test --test-concurrency=1 "test/**/*.test.ts"
npm run package:local
npm run verify:local
```

Local packages go to `release-output/local/`. Run `node bin/ans.js --help` from the repository root to list CLI commands. See the [GitHub Actions release workflow](.github/workflows/release.yml) for the release build steps.

</details>

## Research and license

ANS Studio assigns separate permissions to Planning, Execution, and Acceptance. For the design rationale, see Zhongren Wang’s [*Role-First Software Governance: Asymmetric Authority Boundaries for AI-Native Agent Systems*](https://doi.org/10.5281/zenodo.22824700) (2026).

Licensed under the [MIT License](LICENSE).
