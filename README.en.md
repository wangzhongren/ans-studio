# ANS Studio

[中文](README.md) · [Download the latest release](https://github.com/wangzhongren/ans-studio/releases/latest)

ANS Studio is a desktop agent workspace for software projects. Open an empty folder or an existing project and describe the work to **Planning**. Planning drafts the execution contract, Execution assigns workers, and Verification checks the result independently. Once delivery is approved, the app writes the candidate files back to your project.

The desktop bundle includes Electron and SQLite. Projects are delivered through local working copies and require no separate service, database, or Docker installation.

## Download

Choose the ZIP and SHA-256 checksum file for your platform under Assets on the [latest release](https://github.com/wangzhongren/ans-studio/releases/latest). In the filenames below, `<version>` is the release version.

| Platform | Bundle | SHA-256 checksum |
| --- | --- | --- |
| Windows · x64 | `ANS-Studio-<version>-win-x64.zip` | [Checksum](https://github.com/wangzhongren/ans-studio/releases/latest/download/SHA256SUMS-win32-x64.txt) |
| macOS 13+ · Apple Silicon | `ANS-Studio-<version>-mac-arm64.zip` | [Checksum](https://github.com/wangzhongren/ans-studio/releases/latest/download/SHA256SUMS-darwin-arm64.txt) |
| macOS 13+ · Intel | `ANS-Studio-<version>-mac-x64.zip` | [Checksum](https://github.com/wangzhongren/ans-studio/releases/latest/download/SHA256SUMS-darwin-x64.txt) |

Verify the ZIP's SHA-256, extract the entire archive, and open `ANS Studio.exe` or `ANS Studio.app`. The bundles are unsigned and unnotarized, so Windows SmartScreen or macOS Gatekeeper may report that the source is unverified.

## Start with an empty folder

1. Create an empty folder and select it as your project in the sidebar. Open **Settings** to configure your runtime and choose a model.
2. Send a request directly to **Planning**. For example, “Build a local 3D browser racing game with keyboard controls and a three-lap race.”
3. Review Planning’s contract, including the objectives, work items, writable files, and acceptance criteria, then approve the work. Turn on **Decide for me** to delegate eligible decisions to Planning.
4. Use **Execution work orders** or **Independent acceptance** in the Planning header to see details. **Tasks**, to the right of **Independent acceptance**, opens the shared list of pending items and run logs.
5. Review the verification findings and files slated for delivery. You or the authorized Planning role can approve delivery, and the app writes the approved candidate back to the selected project folder.

![Planning demo with header buttons for execution orders, independent acceptance, and tasks](docs/screenshots/planning-change.png)

*Demo shown in the Chinese locale. Planning chat records the request, in-progress changes, and delivery events.*

## Planning, Execution, and Verification

| Role | Responsibility |
| --- | --- |
| **Planning** | Receives your request, asks clarifying questions, and drafts the execution contract. Chat records intake, assignment, handbacks, verification, and delivery. Reopen the same project to read earlier conversations and delivery rounds. |
| **Execution** | Assigns work within the approved write scope, coordinates workers in parallel, and collects handbacks. The Execution view shows work orders, active workers, related files, and handback results. |
| **Verification** | Independently checks the candidate files and actual evidence against the acceptance criteria. Each item records a pass, a defect, or missing evidence. The report identifies any unverified items the customer accepted. |

Workers edit their own working copies and run approved module self-tests through governed Shell. Handbacks can include the actual command, its recorded result, and the relevant files. Verification checks whether the evidence applies to the current candidate. Approved project role cards and write boundaries are saved in `.ans/roles/`, and future work in the same project can reuse owners whose approvals can be verified. Adding a role or changing its write scope requires confirmation.

![Execution demo showing worker assignments, files, and progress](docs/screenshots/execution-orders.png)

*Demo shown in the Chinese locale. Two workers are handling work orders in parallel.*

## Changes and missing evidence

- **Change a request mid-run.** Tell Planning what you want to change in chat. When a change affects approved objectives, criteria, or write scope, the app holds writeback of the earlier candidate and requests approval. After approval, Execution updates the affected work orders and reuses receipts that still apply.
- **Resolve missing evidence or defects.** Verification names the gaps. When a gap can be filled or a defect can be fixed, work resumes on the relevant order and keeps valid files and receipts. If the original criteria cannot be verified, use the pending decision to return to Planning to revise the approach or end the round. You can also confirm acceptance for items that are only missing evidence. The app records these as unverified.
- **Resume interrupted work.** Reopen the project and find the original round in Planning chat. When a recovery decision is available, you can retry the original work order or continue an approved writeback.

![Independent acceptance demo showing the candidate, itemized findings, and evidence](docs/screenshots/verification-report.png)

*Demo shown in the Chinese locale. Monthly totals passed, and months with no transactions still need runtime evidence.*

## Two switches

- **Decide for me** authorizes Planning to handle eligible decisions about starting work, changing the contract, missing evidence, and delivery. The app records the decision source.
- **Approve for me** authorizes the app to handle command approvals under its execution rules. Command execution stays within the project and work order permissions.

The switches are independent. Turn off the relevant one to handle a pending item yourself.

## Configure a runtime

Enter the runtime credentials in desktop **Settings**. The desktop default is Claude, with Pi and Codex also available. Packaged builds read `.env` from the app’s user data directory, and source runs can use the repository-root `.env`. Keep real keys local. See [`.env.example`](.env.example) for the complete list.

| Runtime | Required | Optional |
| --- | --- | --- |
| Claude | `ANTHROPIC_API_KEY` | `ANS_CLAUDE_MODEL`, `ANTHROPIC_BASE_URL` |
| Pi | `ANTHROPIC_AUTH_TOKEN`, `ANS_PI_BASE_URL`, `ANS_PI_MODEL` | `ANS_PI_CONTEXT_WINDOW` |
| Codex | `CODEX_API_KEY` or `OPENAI_API_KEY`, plus `ANS_CODEX_MODEL` | `ANS_CODEX_BASE_URL`, defaults to the OpenAI Responses API |

Using a real model from the desktop app requires valid credentials and a reachable endpoint for the selected service.

## Run from source

Release builds use Node.js 24.14.0. With Node.js and npm installed, run these commands.

```bash
git clone https://github.com/wangzhongren/ans-studio.git
cd ans-studio
npm ci
npm run build:renderer
npm run app
```

From the repository root, run `node bin/ans.js --help` for available CLI commands.

```bash
npm run typecheck
npm run typecheck:renderer
node --test --test-concurrency=1 "test/**/*.test.ts"
npm run package:local
npm run verify:local
```

Local packages are written to `release-output/local/`. See [GitHub Actions](.github/workflows/release.yml) for the release build configuration.

## Research and license

ANS Studio uses a Role-First approach to agent authority. See Zhongren Wang, *Role-First Software Governance: Asymmetric Authority Boundaries for AI-Native Agent Systems* (2026). [Research paper](https://doi.org/10.5281/zenodo.22824700)

Licensed under the [MIT License](LICENSE).
