# ANS Studio

[中文](README.md) · [GitHub Releases](https://github.com/wangzhongren/ans-studio/releases)

ANS Studio is a desktop agent workspace for software projects. Open an existing project or start from an empty folder, then describe the work to Planning. The app turns the request into an execution contract, assigns workers, and writes the result back to the project after independent verification and a delivery decision.

This page describes the desktop experience on the `main` branch. The desktop bundle includes Electron and SQLite and uses local working copies for delivery. Screenshots show the Chinese locale.

![ANS Studio Execution view with two workers implementing index.html and style.css](docs/screenshots/execution-orders.png)

## Planning, Execution, and Verification

| Role | What you see in the workspace |
| --- | --- |
| **Planning** | Submit requirements, add context, and request changes in chat. Planning defines the goal, work items, writable files, and acceptance criteria. The chat shows receipt, assignment, handback, verification, and delivery events. |
| **Execution** | Assign work within the approved write scope, coordinate parallel workers, and collect file changes and handbacks. View the assignee, files, and result of each work order. Execution shows its own working status while preparing a baseline, dispatching, integrating, or writing back. |
| **Verification** | Review the frozen candidate and its evidence against the acceptance criteria. The page shows itemized findings and explanations. The app writes approved changes back to the project. |

Workers implement and test in isolated working copies. Approved project role cards and write boundaries live in `.ans/roles/`. Follow-up work can reuse a previously authorized owner in the same project when the approval can be verified. Adding roles or changing their write scope requires confirmation.

## Changing a request during execution

Tell Planning what you want to change in the same chat. Planning answers ordinary questions, asks for clarification when needed, and registers explicit changes against the current work order.

While a change awaits a decision, the app holds writeback of the earlier candidate. Changes to approved objectives, acceptance criteria, or write scope go to the task center for confirmation. With **Decide for me** enabled, Planning can decide within the authority you grant. After approval, Execution reassigns affected work and reuses verified handbacks that still apply.

![Planning chat showing a theme change on the current work order with writeback on hold](docs/screenshots/planning-change.png)

The final report below is from the same theme change. The HTML handback was reused, the CSS work was reassigned, and Verification checked both files in the new candidate.

![Verification view with two acceptance criteria, evidence, and the delivery result](docs/screenshots/verification-report.png)

## Download and get started

Published bundles and checksums are available from the [v2.2.0 release](https://github.com/wangzhongren/ans-studio/releases/tag/v2.2.0).

| Platform | Download | SHA-256 checksums |
| --- | --- | --- |
| macOS 13+ · Apple Silicon | [mac-arm64.zip](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/ANS-Studio-2.2.0-mac-arm64.zip) | [Checksums](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/SHA256SUMS-darwin-arm64.txt) |
| macOS 13+ · Intel | [mac-x64.zip](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/ANS-Studio-2.2.0-mac-x64.zip) | [Checksums](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/SHA256SUMS-darwin-x64.txt) |
| Windows · x64 | [win-x64.zip](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/ANS-Studio-2.2.0-win-x64.zip) | [Checksums](https://github.com/wangzhongren/ans-studio/releases/download/v2.2.0/SHA256SUMS-win32-x64.txt) |

1. Verify the ZIP checksum, extract the full archive, and open `ANS Studio.app` or `ANS Studio.exe`.
2. Import the project folder using the sidebar. Configure your runtime in Settings. Claude is the desktop default, with Pi and Codex also available.
3. Open Planning and send a request. Review items that require a decision in the task center.
4. Open Execution for assignments, scope, and handbacks, or Verification for findings and delivery.

**Decide for me** applies to eligible delivery decisions. **Approve for me** applies to command approvals in the execution layer. They are configured separately, and the app records who made each decision.

### Runtime configuration

Packaged builds use the `.env` file in the app's user data directory. Source runs can use a repository-root `.env`. Runtime configurations are separate. See [`.env.example`](.env.example) for all variables.

| Runtime | Required | Optional |
| --- | --- | --- |
| Claude | `ANTHROPIC_API_KEY` | `ANS_CLAUDE_MODEL`, `ANTHROPIC_BASE_URL` |
| Pi | `ANTHROPIC_AUTH_TOKEN`, `ANS_PI_BASE_URL`, `ANS_PI_MODEL` | `ANS_PI_CONTEXT_WINDOW` |
| Codex | `CODEX_API_KEY` or `OPENAI_API_KEY`, plus `ANS_CODEX_MODEL` | `ANS_CODEX_BASE_URL` |

## Run from source

Requires Node.js 23.6+ and npm.

```bash
git clone https://github.com/wangzhongren/ans-studio.git
cd ans-studio
npm ci
npm run build:renderer
npm run app
```

From the repository root, run `node bin/ans.js --help` for CLI commands or `npm run demo` for the local demo.

```bash
npm run typecheck
npm run typecheck:renderer
node --test "test/**/*.test.ts"
npm run package:local
npm run verify:local
```

Local packages are written to `release-output/local/`. See the [GitHub Actions workflow](.github/workflows/release.yml) for release builds.

## Research and license

ANS Studio uses a Role-First approach to agent authority. See Zhongren Wang, *Role-First Software Governance: Asymmetric Authority Boundaries for AI-Native Agent Systems* (2026). [Research paper](https://doi.org/10.5281/zenodo.22824700)

Licensed under the [MIT License](LICENSE).
