// English (en-US) message catalog.
//
// Owner: 项目管理. This catalog must cover **every** key of the zh-CN reference
// catalog; the `satisfies Record<MessageKey, MessageTemplate>` annotation makes a
// missing or extra key a TypeScript error.
//
// Terminology (方案 §13 Q9): role / card / boundary / flow / acceptance. Brand names
// (Pi, Codex, Claude, ANS) are not translated. `roleId` values are machine identifiers
// and stay untranslated in the UI.
//
// B1–B4 key contract: `ui.*` renderer chrome, `main.*` main-process user-visible text,
// `shared.*` shared settings metadata and cross-layer short terms. Machine identifiers,
// prompts/task text addressed to agents, model/tool output, log/diagnostic codes and
// CLI output are deliberately absent.

import type { MessageKey } from "../keys.ts";
import type { MessageTemplate } from "../types.ts";

export const enUS = {
  // ---- Renderer settings: language section (B0 skeleton) ----
  "ui.settings.language.title": "Language",
  "ui.settings.language.description":
    "Choose the interface language. Changes take effect immediately; existing records keep their original language.",
  "ui.settings.language.zhCN": "Chinese (Simplified)",
  "ui.settings.language.enUS": "English",
  "ui.settings.language.saveFailed":
    "Could not save the language preference. Please try again.",

  "ui.settings.externalAi.title": "External AI access",
  "ui.settings.externalAi.description":
    "Open each project folder and grant access in ANS Studio. A local MCP client can use the same connection to switch between authorized projects by project ID and submit, revise, and query work orders. Approvals stay in ANS Studio. Closing this window clears all access granted in it. Keep the copied configuration secure.",
  "ui.settings.externalAi.noProject": "Open a project using the folder picker first.",
  "ui.settings.externalAi.enable": "Grant access to current project",
  "ui.settings.externalAi.copy": "Copy MCP configuration",
  "ui.settings.externalAi.revoke": "Revoke access for current project",
  "ui.settings.externalAi.enabled": "Access granted for the current project",
  "ui.settings.externalAi.disabled": "Access disabled for the current project",
  "ui.settings.externalAi.copied": "MCP configuration copied. You can paste it into your MCP client.",
  "ui.settings.externalAi.failed": "Could not complete the external AI access action. Please try again.",

  "ui.settings.externalAiLaunch.title": "Allow MCP to launch this project",
  "ui.settings.externalAiLaunch.description":
    "Open the project using the folder picker first. This configuration connects to this project only. Calling an ANS Studio tool from an MCP client can start the app.",
  "ui.settings.externalAiLaunch.enable": "Allow MCP to launch this project and copy configuration",
  "ui.settings.externalAiLaunch.copy": "Regenerate and copy launch configuration",
  "ui.settings.externalAiLaunch.revoke": "Revoke launch permission",
  "ui.settings.externalAiLaunch.enabled": "MCP can launch this project. Regenerating the configuration invalidates the previous one.",
  "ui.settings.externalAiLaunch.disabled": "MCP launch is disabled for this project.",
  "ui.settings.externalAiLaunch.copied": "MCP launch configuration copied. You can paste it into your MCP client.",
  "ui.settings.externalAiLaunch.failed": "Could not complete the MCP launch access action. Please try again.",

  // ---- Main process: window and dialog titles ----
  "main.window.title": "ANS Desktop (Governed Sessions)",
  "main.dialog.importProject.title": "Import Project (Select Project Root Folder)",
  "main.dialog.pickImage.title": "Choose Image",

  // ---- Main process: startup failure ----
  "main.error.startup.title": "Application Failed to Start",
  "main.error.startup.detail":
    "The interface could not start. Check the diagnostics log and reopen the application.",

  // ---- Application-level language preference errors ----
  "preferences.error.invalidLocale":
    "The language preference was invalid; Simplified Chinese has been restored.",
  "preferences.error.saveFailed":
    "Could not save the language preference. Please try again.",
  "preferences.error.readInvalid":
    "The language preference could not be read; the default language is in use.",

  // =====================================================================
  // shared.* — B4 shared settings metadata + cross-layer short terms
  // =====================================================================

  "shared.common.cancel": "Cancel",
  "shared.common.close": "Close",
  "shared.common.collapse": "Collapse",
  "shared.common.retry": "Retry",
  "shared.common.retryRead": "Retry reading",
  "shared.common.unknown": "Unknown",
  "shared.common.unknownReason": "Unknown reason",
  "shared.common.unknownStatus": "Unknown status",
  "shared.common.none": "None",
  "shared.common.notReported": "Not reported",
  "shared.common.notProvided": "(Not reported)",
  "shared.common.notSet": "Not set",
  "shared.common.system": "System",
  "shared.common.role": "Role",
  "shared.common.tool": "Tool",
  "shared.common.failed": "Failed",
  "shared.common.completed": "Completed",
  "shared.common.aborted": "Aborted",
  "shared.common.redacted": "Redacted",
  "shared.common.truncated": "Truncated",
  "shared.common.safeCopyTitle": "Handover content (safe display copy)",
  "shared.common.working": "Working",

  "shared.common.stopUnsupportedPeriod": "The current runtime does not support stopping.",
  "shared.common.stopTurn": "Stop turn",
  "shared.common.shellConfirmationExpired": "This confirmation has expired (timeout or app restart) and was not approved — ask the role to initiate it again.",
  "shared.common.customerMessage": "Customer message",
  "shared.common.rebuildSession": "Rebuild session",
  "shared.common.invalidSaveRequest": "Invalid save request.",
  "shared.runtimeSettings.runtime.demo": "Demo",
  "shared.runtimeSettings.pi.token.label": "Access token",
  "shared.runtimeSettings.field.apiBaseUrl.label": "API base URL",
  "shared.runtimeSettings.field.apiKey.label": "API key",
  "shared.runtimeSettings.field.model.label": "Model",
  "shared.runtimeSettings.pi.contextWindow.label": "Context window",
  "shared.runtimeSettings.pi.contextWindow.help":
    "Drag to pick a preset; maximum 1M tokens. Leave empty for the system default (500k). Applied when the next session opens.",
  "shared.runtimeSettings.pi.contextWindow.choice.default": "System default (500k)",
  "shared.runtimeSettings.pi.contextWindow.choice.k32": "32k",
  "shared.runtimeSettings.pi.contextWindow.choice.k64": "64k",
  "shared.runtimeSettings.pi.contextWindow.choice.k128": "128k",
  "shared.runtimeSettings.pi.contextWindow.choice.k256": "256k",
  "shared.runtimeSettings.pi.contextWindow.choice.k500": "500k",
  "shared.runtimeSettings.pi.contextWindow.choice.m1": "1M",
  "shared.runtimeSettings.pi.promptTimeout.label": "Watchdog check limit",
  "shared.runtimeSettings.pi.promptTimeout.help":
    "At the limit, the governance role is only asked to check whether the turn is stuck; the turn is not aborted. If it is still progressing, no action is taken; one hour is the last-resort limit. Leave empty for the system default (5 minutes). Unit: ms. Applied when the next session opens.",
  "shared.runtimeSettings.pi.promptTimeout.choice.default": "System default (5 min)",
  "shared.runtimeSettings.pi.promptTimeout.choice.m1": "1 min",
  "shared.runtimeSettings.pi.promptTimeout.choice.m2": "2 min",
  "shared.runtimeSettings.pi.promptTimeout.choice.m5": "5 min",
  "shared.runtimeSettings.pi.promptTimeout.choice.m10": "10 min",
  "shared.runtimeSettings.pi.promptTimeout.choice.m15": "15 min",
  "shared.runtimeSettings.pi.promptTimeout.choice.m30": "30 min",
  "shared.runtimeSettings.reasoning.label": "Reasoning effort",
  "shared.runtimeSettings.reasoning.help":
    "Leave empty to keep the platform default (no change). Levels are off / low / medium / high / xhigh (see the platform for the default level's meaning). Thinking counts toward output tokens.",
  "shared.runtimeSettings.reasoning.choice.off": "Off",
  "shared.runtimeSettings.reasoning.choice.low": "Low",
  "shared.runtimeSettings.reasoning.choice.medium": "Medium",
  "shared.runtimeSettings.reasoning.choice.high": "High",
  "shared.runtimeSettings.reasoning.choice.xhigh": "XHigh",
  "shared.runtimeSettings.codex.apiKey.help":
    "If OPENAI_API_KEY already exists, it can be used as the credential.",
  "shared.runtimeSettings.codex.apiBaseUrl.help":
    "Leave empty to use the OpenAI API; a custom URL must be compatible with the Responses API.",
  "shared.runtimeSettings.claude.model.help": "Leave empty to use the SDK default model.",
  "shared.runtimeSettings.claude.apiBaseUrl.help": "Leave empty to use the SDK default service.",

  // =====================================================================
  // ui.* — B1/B2 renderer
  // =====================================================================

  "ui.titlebar.windowControlsUnavailable": "Window controls unavailable",
  "ui.titlebar.subtitle": "Governed session workbench",
  "ui.titlebar.minimize": "Minimize",
  "ui.titlebar.restore": "Restore",
  "ui.titlebar.maximize": "Maximize",
  "ui.titlebar.controlsUnavailableHint": "Window controls are not available in this environment",

  "ui.app.missingRoot": "Missing #root mount point",
  "ui.app.expandSidebar": "Expand sidebar",
  "ui.app.emptySub": "No project imported or no role selected",

  "ui.chatHeader.noSession": "Session not started",
  "ui.chatHeader.selectRoleHint": "Select a role on the left to start chatting",
  "ui.chatHeader.tabWork": "Work overview",
  "ui.chatHeader.tabCard": "Role profile",

  "ui.role.noneSelected": "No role selected",
  "ui.chatHeader.noWorkingDirectory": "No working directory selected",
  "ui.chatHeader.chooseWorkingDirectory": "Click the folder icon on the left to choose a project directory.",
  "ui.role.builtinGovernance": "Built-in governance role (see SKILL.md)",
  "ui.role.boundaryCount": {
    one: "{count} boundary entry",
    other: "{count} boundary entries",
  },
  "ui.role.group.primary": "Primary",
  "ui.role.group.governance": "Governance functions (built-in)",
  "ui.role.group.default": "Work roles",
  "ui.role.governance.builtinNote": "Built-in role: shipped with the app, no role directory",
  "ui.role.governance.chief.name": "Chief of Staff",
  "ui.role.governance.chief.power":
    "Workflow management · customer communication · no final approval power",
  "ui.role.governance.product.name": "Product",
  "ui.role.governance.product.power": "Product review · no final approval power",
  "ui.role.governance.draft.name": "Planner",
  "ui.role.governance.draft.power": "Proposal power · no final approval power",
  "ui.role.governance.crew.name": "People Ops",
  "ui.role.governance.crew.power":
    "Card-writing power (after customer appointment) · no final approval power",
  "ui.role.governance.steward.name": "Operations",
  "ui.role.governance.steward.power": "Scheduling power · no final approval power",
  "ui.role.governance.verifier.name": "QA",
  "ui.role.governance.verifier.power": "Acceptance power · no final approval power",

  "ui.sidebar.primaryHint": "Primary entry: default entry point and main path",
  "ui.sidebar.builtinRoleNote": "Built-in role: defined in SKILL.md, no role directory",
  "ui.sidebar.busyAria": "Currently working on {busy}, queued {queued}",
  "ui.sidebar.selectProjectFailed": "Could not select the project. Please try again.",
  "ui.sidebar.noProject": "No project imported",
  "ui.sidebar.noProjectPeriod": "No project imported.",
  "ui.sidebar.collapse": "Collapse sidebar",
  "ui.sidebar.workspace": "Workspace",
  "ui.sidebar.roleListAria": "Role list",
  "ui.sidebar.noRolesInProject": "No roles found in this project.",
  "ui.sidebar.resizeAria": "Resize sidebar",
  "ui.sidebar.resizeTitle": "Drag to resize the sidebar; double-click to reset to 248px",
  "ui.sidebar.switchProject": "Switch project",
  "ui.sidebar.importProject": "Import project",
  "ui.sidebar.openProjectInCurrentWindow": "Open in current window",
  "ui.sidebar.openProjectInNewWindow": "Open in new window",
  "ui.sidebar.pickUnavailable": "Project picker is not available in this environment",
  "ui.sidebar.runtimeSettings": "{runtime} settings",
  "ui.sidebar.settingsDisabled": "Import a project to configure the engine",
  "ui.sidebar.settings": "Settings",
  "ui.sidebar.roleCount": { one: "{count} role", other: "{count} roles" },

  "ui.queue.expand": "Expand full text",
  "ui.queue.collapse": "Collapse full text",
  "ui.queue.fullText": "Full text",
  "ui.queue.withdrawTitle": "Withdraw this queued message (only before delivery)",
  "ui.queue.withdrawing": "Withdrawing…",
  "ui.queue.withdraw": "Withdraw",
  // P0 queue visibility (2026-10-30): why the queue is not moving
  "ui.queue.ageMinutes": "waiting {minutes} min",
  "ui.queue.headKind": "Queue head: {kind}",
  "ui.queue.blocked.targetBusy": "The target role is finishing its previous turn; the queue is waiting",
  "ui.queue.blocked.originMissing": "Turn-settlement anomaly detected (busy with no tracked turn); use Stop to unwedge and resume the queue",
  "ui.queue.blocked.sessionClosed": "The target session is not open yet; queued items will be delivered once it opens",
  "ui.queue.blocked.network": "Network unavailable; the queue is safely paused",
  // P2 (2026-10-30): network status line (chat header; main-process net.isOnline is authoritative).
  "ui.network.label.offline": "Network disconnected",
  "ui.network.label.recovered": "Network restored · continuing",
  "ui.network.title.offline": "Network disconnected: the in-flight request timer is paused and the queue is waiting for the network; work continues automatically after recovery.",
  "ui.network.title.recovered": "Network restored: paused requests and the queue have resumed.",

  "ui.queueSubview.backRole": "Back to role profile",
  "ui.queueSubview.backWork": "Back to work overview",
  "ui.queueSubview.emptyTitle": "Select a role to view its queue",
  "ui.queueSubview.emptySub":
    "Select a role on the left, then view that role's current work and queued messages.",
  "ui.queueSubview.queued": "Queued {count}",
  "ui.queueSubview.showAll": "View more queue ({count})",
  "ui.queueSubview.collapse": "Collapse queue",

  "ui.work.title": "{roleName} · Work overview",
  "ui.work.emptyTitle": "Select a role to view its work overview",
  "ui.work.emptySub":
    "Select a role on the left, then open the work overview; content follows the current role.",
  "ui.work.pending": "Pending {count}",
  // Count-free title (A2; desktop UI wiring: use with a separate count badge)
  "ui.work.pendingTitle": "Pending",
  "ui.work.locateTitle": "Jump to the original interaction card (does not answer it)",
  "ui.work.locate": "Locate",
  "ui.work.currentWork": "Current work",
  "ui.work.queued": "Queued",
  "ui.work.viewAllQueueAria": "View the full queue ({count} items)",
  "ui.work.viewAllQueue": "View full queue ({count})",
  "ui.work.recentReports": "Recent deliveries",
  "ui.work.emptyPending": "No pending requests",
  "ui.work.emptyQueue": "No in-progress or queued messages",
  "ui.work.emptyReports": "No delivery reports yet",
  "ui.work.overviewAria": "Work overview, {count} pending",
  "ui.work.kind.choice": "Awaiting choice",
  "ui.work.kind.confirm": "Awaiting confirmation",
  "ui.work.requestFallback": "Interaction request",
  "ui.work.reportStatus.blocked": "Blocked",
  "ui.work.origin.report": "Reported by the report: ",
  "ui.work.origin.system": "Recorded by the system as terminal: ",
  "ui.work.origin.unconfirmed": "Source unconfirmed: ",

  // ---- Background tasks panel (renderer; runtime BackgroundTaskCapability: list/read/stop) ----
  "ui.background.title": "Background tasks",
  "ui.background.count": {
    one: "{count} background task",
    other: "{count} background tasks",
  },
  "ui.background.empty": "No background tasks",
  "ui.background.runningSummary": "{count} running",
  "ui.background.role": "Role",
  "ui.background.command": "Command",
  "ui.background.startedAt": "Started",
  "ui.background.pid": "PID",
  "ui.background.duration": "Running time",
  "ui.background.exitCode": "Exit code {code}",
  "ui.background.state.running": "Running",
  "ui.background.state.exited": "Exited",
  "ui.background.state.stopped": "Stopped",
  "ui.background.state.failed": "Failed",
  "ui.background.state.killTimeout": "Stop timed out",
  "ui.background.viewLog": "View log",
  "ui.background.hideLog": "Hide log",
  "ui.background.logEmpty": "No output yet",
  "ui.background.logTruncated": "Log is long; showing the most recent part",
  "ui.background.stop": "Stop",
  "ui.background.stopConfirm": "Stop this background task?",
  "ui.background.stopFailed": "Failed to stop: {detail}",
  "ui.background.readFailed": "Failed to read log: {detail}",
  "ui.background.loadFailed": "Failed to load background tasks: {detail}",
  "ui.background.refresh": "Refresh",

  // Flow status panel (renderer; step progress from docs/removed/<flowId>.yaml)

  // Acceptance triage card (result/severity/options/advice/source/report text; desktop UI wiring)

  // Decision card (material choice, single recommended option, separate from acceptance; desktop UI wiring).
  // A decision card records a material choice only: it is not a proposal/appointment/acceptance, not
  // customer approval, and triggers no gate or acceptance. The judge result must be attributed to the
  // automatic agent, never presented as the customer in person.
  "ui.decisionCard.title": "Decision card · material choice",
  "ui.decisionCard.notApprovalBadge": "Not customer approval",
  "ui.decisionCard.recommended": "Recommended",

  "ui.drawer.collapseTitle": "Collapse (Esc)",

  "ui.engineSelect.aria": "Session engine",
  "ui.engineSelect.ariaCurrent": "Session engine, currently {title}",

  "ui.composer.readFileFailed": "Could not read the file",
  "ui.composer.currentRole": "current role",
  // Visible group title (B1; desktop UI wiring: title of .composer-trust)
  "ui.composer.trustGroupTitle": "Delegation",
  "ui.composer.emptyMessageHint":
    "Enter a message; images are sent together with the message.",
  "ui.composer.sendChannelUnavailable": "Send channel unavailable (not provided in this version).",
  "ui.composer.imageCount": "(Images ×{count})",
  "ui.composer.sendFailed": "Send failed",
  "ui.composer.sendExceptionPrefix": "Send error: ",
  "ui.composer.sendFailedPrefix": "Send failed: ",
  "ui.composer.sendNotReturned":
    "The send call did not return normally; the actual turn result has not been reported yet.",
  "ui.composer.queuedPosition":
    "Queued: it will run after the current task completes (position {position}).",
  "ui.composer.stopFailedPrefix": "Stop failed: ",
  "ui.composer.stopRequested":
    "Stop requested for the current turn — the turn will still end with a completion event.",
  "ui.composer.imageFallbackName": "Image",
  "ui.composer.pickChannelUnavailable": "Image picker is not provided in this version.",
  "ui.composer.pickFailedNoData": "Image selection failed: no image data received.",
  "ui.composer.pickFailedPrefix": "Image selection failed: ",
  "ui.composer.readImageFailedPrefix": "Could not read image: ",
  "ui.composer.attachValidationUnavailable":
    "Attachment validation is not provided in this version.",
  "ui.composer.pastedImage": "Pasted image",
  "ui.composer.imageValidationFailedPrefix": "Image validation failed: ",
  "ui.composer.imageValidationFailed": "Image validation failed.",
  "ui.composer.imageOnly": "Only image files are supported (png / jpeg / webp / gif).",
  "ui.composer.removeImage": "Remove image",
  "ui.composer.placeholderToRole": "Message {role}…",
  "ui.composer.placeholderSelectRole": "Select a role to send a message…",
  "ui.composer.ariaMessage": "Message to the current role",
  "ui.composer.addImage": "Add image (png / jpeg / webp / gif, ≤5MB)",
  "ui.composer.addImageUnavailable": "Image picker is not provided in this version",
  "ui.composer.ariaAddImage": "Add image",
  "ui.composer.enterHint": "Enter to send, Shift + Enter for a new line",
  "ui.composer.stopTitle": "Stop the current turn",
  "ui.composer.sendWithEnter": "Send (Enter)",
  "ui.composer.sessionNotOpen": "Session not started: select a role and start a session",
  "ui.composer.ariaSend": "Send",
  "ui.composer.send": "Send",
  "ui.composer.dismissHint": "Dismiss hint",
  "ui.composer.footerWorking":
    "Enter to send, Shift+Enter for a new line; failures are reported honestly.",
  "ui.composer.footerIdle": "Select a role and start a session to send.",
  "ui.composer.writeBoundaryNote":
    "Writes go to the imported project; writes outside the role boundary are rejected.",

  // view_image attachment label (project image attachment in the next user prompt; desktop UI optional wiring).
  // Customer requirement: roles can view project image evidence. view_image only confirms the image was read
  // and queued this turn; the image reaches the same role as an image attachment on the next user prompt.
  "ui.viewImage.attachmentLabel": "view_image attachment: {path}",
  // Chat-stream thumbnail (customer request 2026-10-27: show the image the role viewed).
  // Invalid path / missing project root / load failure keeps the tool row and states the reason; no broken image.
  "ui.viewImage.previewNoProject": "No project is loaded; the image cannot be previewed.",
  "ui.viewImage.previewPathUnsafe":
    "The target is not a project image path; the image cannot be previewed.",
  "ui.viewImage.previewLoadFailed": "The image failed to load; it cannot be previewed.",
  // Lightbox (customer follow-up 2026-10-27: enlarge in-app; no file:// navigation, no CSP change).
  "ui.viewImage.openPreview": "Open larger preview: {path}",
  "ui.viewImage.lightboxLabel": "Image preview: {path}",

  "ui.confirm.shellDenyNote":
    "Clicking Reject, pressing Esc, or closing this box = no approval (nothing runs).",
  "ui.confirm.shellApproveNote":
    "Once approved, the command runs with the current OS user's permissions and may bypass the ANS file write boundary; verify the exact command first.",
  "ui.confirm.recoveryNote":
    "Clicking Cancel, pressing Esc, or closing this box = not executed; only Execute runs it.",
  "ui.confirm.unknownRole": "(unidentified)",
  "ui.confirm.matchedReason": "Match reason: {reason}",
  "ui.confirm.reviewOriginal": "Review text (internal wording, for verification only): {reason}",
  "ui.confirm.suApprovalBadge": "Governance approval",
  "ui.confirm.closeNoApprove": "Close (no approval)",
  "ui.confirm.detailsArgv": "Details (argv / cwd)",
  "ui.confirm.cwd": "Working directory (cwd)",
  "ui.confirm.argv": "Normalized argv",
  "ui.confirm.approve": "Approve and run",
  "ui.confirm.reject": "Reject",
  "ui.confirm.actionWithLabel": "Action: {label} ({action})",
  "ui.confirm.action": "Action: {action}",
  "ui.confirm.proposer": "Proposed by: {name}",
  "ui.confirm.proposedAt": "Proposed at: {time}",
  "ui.confirm.targetItem": "Target item: {id}",
  "ui.confirm.recoveryTitle": "Recovery request",
  "ui.confirm.closeNoExecute": "Close (do not execute)",
  "ui.confirm.targetRole": "Target role: {role}",
  "ui.confirm.reasonProvided": "Reason (from proposer): {reason}",
  "ui.confirm.evidenceLabel": "Evidence (from proposer, verbatim):",
  "ui.confirm.detailsRecovery": "Details (proposer / time / item)",
  "ui.confirm.execute": "Execute",
  "ui.confirm.failedShell":
    "Your decision could not be delivered (channel missing or failed) — fail-closed: not approved. Ask the role to initiate it again.",
  "ui.confirm.expiredRecovery":
    "This confirmation has expired (app restart or request ended) and was not executed — ask the proposer to initiate it again.",
  "ui.confirm.expiredShell":
    "This confirmation has expired and was not approved — ask the role to initiate it again.",
  "ui.confirm.failedRecovery":
    "Your decision could not be delivered (channel missing or failed) — fail-closed: not executed. Ask the proposer to initiate it again.",
  "ui.confirm.sourceDispatchWithRole": "Dispatch · from {roleId}",
  "ui.confirm.sourceDispatch": "Dispatch",
  "ui.confirm.sourceHandbackWithRole": "Delivery · from {roleId}",
  "ui.confirm.sourceHandback": "Delivery",
  "ui.confirm.queueRunning": "In progress",
  "ui.confirm.withdrawn": "Queued message withdrawn: {summary}",
  "ui.confirm.withdrawInvalid": "Withdrawal had no effect: {detail}",
  "ui.confirm.withdrawFailed": "Withdrawal failed: {detail}",
  "ui.confirm.imageTypeUnsupported":
    "Unsupported image type: {type} — only png / jpeg / webp / gif are supported.",
  "ui.confirm.imageTooLarge": "Image too large (> {mb}MB) — compress it and try again.",

  // ---- Escalation card: customer confirmation after a judge denial (plan 2026-10-31 §4.6/§7.3; A3 key contract) ----
  "ui.confirm.escalation.title": "Customer confirmation: allow this judge-denied shell command?",
  "ui.confirm.escalation.intro":
    "The automatic agent did not approve this command, and the role asks you to decide personally. Your decision applies only to this exact command (same cwd, same arguments) and does not extend to any other command.",
  "ui.confirm.escalation.judgeHeader": "── Judge denial details ──",
  "ui.confirm.escalation.necessityHeader": "── Role's necessity statement ──",
  "ui.confirm.escalation.necessityNote": "Provided by the role; not verified",
  // Script context summary (E2 R1; the bounded context the judge relied on when denying)
  "ui.confirm.escalation.contextHeader": "Script context (what the judge relied on when denying)",
  "ui.confirm.escalation.contextPath": "Script: {path}",
  "ui.confirm.escalation.contextNpmScript": "npm script: {name}",
  "ui.confirm.escalation.contextSha": "sha256: {sha}",
  "ui.confirm.escalation.contextNote": "Note: {note}",
  "ui.confirm.escalation.allowOnce": "Allow once",
  "ui.confirm.escalation.allowSession": "Allow this exact command for this session",
  "ui.confirm.escalation.reject": "Reject",
  "ui.confirm.escalation.note":
    "No answer, timeout, or closing the window = reject; each command can be requested only once per session. A grant applies only to this exact command (same cwd, same arguments) — not across roles or projects — and ends when the session ends or the app restarts.",
  "ui.confirm.escalation.expired":
    "This escalation request has expired (timeout or window closed); no approval was given and the command was not executed; this session will not accept another request for the same command.",
  "ui.confirm.escalation.customerNotJudge":
    "Customer approval ≠ judge approval: this decision is yours alone; it does not overturn the judge's denial of this command and is never auto-approved by the automatic agent.",
  "ui.confirm.escalation.pauseSession": "Pause auto-approval for this run",

  "ui.settings.placeholderSet": "Already set; leave empty to keep unchanged",
  "ui.settings.hide": "Hide",
  "ui.settings.show": "Show",
  "ui.settings.optionDefault": "Empty (platform default)",
  "ui.settings.rangeOffPreset": "Current value is off-preset; switch to a preset before saving",
  "ui.settings.secretTag": "Secret",
  "ui.settings.statusChecking": "Checking…",
  "ui.settings.statusUnknown": "Configuration unknown",
  "ui.settings.statusMissing": "Missing configuration",
  "ui.settings.statusConfigured": "Configured",
  "ui.settings.engineSettingsAria": "Engine settings",
  "ui.settings.runtimeConfigCurrent": "{runtime} configuration (current session engine)",
  "ui.settings.runtimeConfig": "{runtime} configuration",
  "ui.settings.panelNote":
    "Configuration only affects the selected engine; it does not switch the current session.",
  "ui.settings.pathNotReported": "(save location not reported)",
  "ui.settings.saveNote": "Saved to the repository-root .env; only this engine's fields change.",
  "ui.settings.readFailed": "Could not read the configuration.",
  "ui.settings.incomplete":
    "{label} configuration is incomplete; missing: {missing}. Fill it in before saving.",
  "ui.settings.advanced": "Advanced",
  "ui.settings.advancedHint":
    "All advanced fields may be left empty; empty = use the default value.",
  "ui.settings.saveToEnv": "Save to .env",
  "ui.settings.saveNoteTitle": "Saved to .env (changed keys: {keys}). {tail}{application}",
  "ui.settings.saveNoteShort": "Saved to .env ({count} changed keys). {tail}{application}",
  "ui.settings.saveNoteNoChanges": "Saved to .env (no keys changed). {tail} {application}",
  "ui.settings.stillMissingCount": "Required configuration still missing {count} items (see above).",
  "ui.settings.stillMissingList": "Required configuration still missing: {keys}.",
  "ui.settings.requiredReady": "Required configuration is complete.",
  "ui.settings.applicationCurrent": "The current configuration is applied.",
  "ui.settings.applicationNextSession": "Applied when the next session opens.",
  "ui.settings.applicationAfterActiveTurn":
    "The current turn keeps the old configuration; the next input uses the new one.",
  "ui.settings.applicationAfterActiveTurnShort":
    "The current turn keeps the old configuration; the next input applies it.",
  "ui.settings.applicationUnknown": "Configuration application timing not reported.",
  "ui.runtimeConfig.unknownEngine": "Unknown engine",
  "ui.runtimeConfig.summaryNotReady": "Configuration summary not ready",
  "ui.runtimeConfig.source.file": "File",
  "ui.runtimeConfig.source.environment": "Environment",
  "ui.runtimeConfig.source.fallback": "Fallback",
  "ui.runtimeConfig.source.default": "Default",
  "ui.runtimeConfig.sourceUnknown": "Source not reported",
  "ui.runtimeConfig.fieldRequired": "{label} · Required",
  "ui.runtimeConfig.fieldOptional": "{label} · Optional",
  "ui.runtimeConfig.requiredReady": "{label} required configuration is complete. {application}",
  "ui.runtimeConfig.readFailedWithDetail": "Could not read configuration: {detail}",
  "ui.runtimeConfig.saveFailed": "Save failed: {detail}",
  "ui.runtimeConfig.saveException": "Save error: {detail}",
  "ui.runtimeConfig.unknownError": "Unknown error",
  "ui.runtimeConfig.saving": "Saving…",
  "ui.runtimeConfig.readFailedForLabel":
    "Could not read the {label} configuration; open settings to check or retry.",
  "ui.runtimeConfig.checkingLabel": "Checking the {label} configuration…",
  "ui.runtimeConfig.engineSettingsTitle": "{label} configuration",
  "ui.runtimeConfig.engineSettingsTabTitle": "{label} settings",
  "ui.runtimeConfig.openEngineSettings": "Open {label} settings",

  "ui.governance.checkAndReaccept": "Check and re-accept",
  "ui.governance.establish": "Create governance record",
  "ui.governance.readingPreview": "Reading preview…",
  "ui.governance.reacceptPreview": "Re-accept governance boundary (preview)",
  "ui.governance.upgradePreview": "Upgrade to trio governance (preview)",
  "ui.governance.establishPreview": "Create governance record (preview)",
  "ui.governance.reaccepting": "Re-accepting…",
  "ui.governance.confirmAccept": "Confirm acceptance",
  "ui.governance.modelLabel": "Governance model (written to .ans on creation):",
  "ui.governance.modelAria": "Governance model",
  "ui.governance.modelToWrite": "Governance model to be written: {model}",
  "ui.governance.pinObjects": "Objects to pin: {pinCount}; roles: {roleCount}:",
  "ui.governance.establishing": "Creating governance record…",
  "ui.governance.upgrading": "Upgrading…",
  "ui.governance.confirmUpgrade": "Confirm upgrade",
  "ui.governance.model.single": "Legacy model",
  "ui.governance.model.trio": "Trio · five roles",
  "ui.governance.modelShort.trio": "Trio",
  "ui.governance.status.awaitingCustomer": "Awaiting customer decision",
  "ui.governance.status.inProgress": "In progress",
  "ui.governance.status.blocked": "Blocked",
  "ui.governance.status.escalated": "Escalated to customer",
  "ui.governance.modelLine": "Governance model: {model}",
  "ui.governance.currentFlow": "Current flow: {flowId}",
  "ui.governance.noRecordBody":
    "This project has {roleCount} project roles but no governance record yet (.ans/project.json). Project roles can work within their own boundaries; governance roles cannot write for now.",
  "ui.governance.reasonNotProvided": "Reason not provided",
  "ui.governance.recordUnavailable":
    "Governance record unavailable: {reason}; this version does not overwrite automatically",
  "ui.governance.primaryRole": "Primary role",
  "ui.governance.noRecordTitle": "No governance record yet",
  "ui.governance.recordUnavailableTitle": "Governance record unavailable",
  "ui.governance.establishHint":
    "Before talking to {roleName}, create the governance record; you can also run ans govern <project-dir> in a terminal.",
  "ui.governance.roleIntro.chief":
    "Default customer entry: manages workflow, dispatches tasks and patrols, and receives request notifications; does not decide, forward, or approve. Role requests go directly to the customer and are presented/adjudicated by the app.",
  "ui.governance.roleIntro.product":
    "A product review/advisory worker; tasks come only from the Chief of Staff and results are briefly reported only to it; submits requests directly when a customer decision is needed.",
  "ui.governance.roleIntro.proposal":
    "Usually opened via a handoff from Product; customers may also come to me directly. I only write proposals and do not approve.",
  "ui.governance.roleIntro.nomination":
    "Opened after customer appointment to write cards; writes role cards and boundaries only per the team plan and appointment list; does not select roles or approve.",
  "ui.governance.roleIntro.schedule":
    "Usually opened after a proposal is accepted; only orders steps and dispatches, does not approve plans",
  "ui.governance.roleIntro.verification":
    "Usually opened by the acceptance step after delivery completes; only checks evidence and issues acceptance cards, does not approve.",
  "ui.governance.mismatch.modified": "{count} changed",
  "ui.governance.mismatch.missing": "{count} missing",
  "ui.governance.mismatch.unreadable": "{count} unreadable",
  "ui.governance.mismatch.someInconsistent": "inconsistencies exist",
  "ui.governance.mismatch.summary":
    "Governance record and on-disk boundaries are inconsistent: {pinCount} pins, of which {diffCount} differ from the record ({detail}). Until confirmed, sessions cannot start and writes are rejected.",
  "ui.governance.mismatch.title": "Governance record and on-disk boundaries are inconsistent",
  "ui.governance.mismatch.note":
    "Accepting refreshes SHA-256 and the audit trail only; it does not modify any boundary file content.",
  "ui.governance.mismatch.hint":
    "You can also verify the git history in a terminal before acting.",
  "ui.governance.pin.changed": "{path} — content changed (pin {pinned}… → now {actual}…)",
  "ui.governance.pin.missing": "{path} — file missing (cannot re-pin)",
  "ui.governance.pin.unreadable": "{path} — file unreadable (cannot re-pin)",
  "ui.governance.reacceptPinned":
    "Recalculates {count} pins; adds or removes no pin entries and modifies no boundary file content.",
  "ui.governance.reacceptWriteLine":
    "Will write: .ans/project.json, docs/bootstrap-manifest.md",
  "ui.governance.reacceptWarning":
    "If you do not recognize these changes, verify them via git history or a backup first; do not accept blindly.",
  "ui.governance.reacceptSuccess":
    "Re-accepted: updated {updated} pins ({total} total); wrote .ans/project.json and docs/bootstrap-manifest.md. The project is usable again.",
  "ui.governance.reacceptNotWritten": "No files were written this time.",
  "ui.governance.reacceptNoRecord": "No governance record; create one first.",
  "ui.governance.reacceptInvalidRecord":
    "Governance record unavailable; this version does not provide a repair.",
  "ui.governance.reacceptNotNeeded": "Boundaries match the record; no re-acceptance needed.",
  "ui.governance.reacceptPreviewStale":
    "Boundary files changed again after the preview; this write was cancelled. Check again.",
  "ui.governance.reacceptFixFiles": "Resolve the files above, then retry.",
  "ui.governance.reacceptBusy":
    "A previous operation is still running; no files were written this time.",
  "ui.governance.establishWritePath": "Will write: {path}",
  "ui.governance.establishAdoptExisting":
    "Will adopt the existing governance boundary document (without overwriting its content).",
  "ui.governance.establishWriteBoundary": "Will write governance boundary document: {path}.",
  "ui.governance.establishBoundaryNotReported": "Governance boundary document: (not reported)",
  "ui.governance.establishLegacyBoundary":
    "{path} (legacy Markdown boundary; pinned verbatim, migration is a later version)",
  "ui.governance.establishDeclaration":
    "Does not widen any role's write boundary or modify any role boundary file content.",
  "ui.governance.establishAlreadyExists":
    "A governance record already exists; no files were written this time.",
  "ui.governance.establishBusy":
    "A previous creation is still running; no files were written this time.",
  "ui.governance.establishInvalidRecord":
    "Governance record unavailable; this version does not overwrite automatically; a repair path is planned.",
  "ui.governance.errorCode": "Error code: {code}",
  "ui.governance.noFilesWritten": "No files were written.",
  "ui.governance.modelOption.single": "Single model (single)",
  "ui.governance.modelOption.trio": "Trio (trio)",
  "ui.governance.modelChoiceUnwired":
    "This desktop window has not wired the governance model selector; this version cannot create by the selected model, and the button is disabled.",
  "ui.governance.trioArtifactsHint":
    "Trio artifacts detected (docs/proposals / docs/nominations / docs/flows); trio is recommended. Please choose explicitly.",
  "ui.governance.legacyModelHint":
    "This project uses the legacy governance model. It can be upgraded to trio.",
  "ui.governance.migrationLabel": "View diff / upgrade",
  "ui.governance.migrationPending": "Upgrade entry pending in a later version",
  "ui.governance.migrationOpenTitle":
    "Opens the migration preview (zero writes); confirming only changes .ans governanceModel and appends a manifest record.",
  "ui.governance.migrationUnwired":
    "Migration preview and write are not wired yet; unavailable in this version.",
  "ui.governance.migration.legacyModel": "Legacy model",
  "ui.governance.migration.fieldMissing":
    '(field missing, will add governanceModel: "trio")',
  "ui.governance.migration.modelLine": "Model: {from} → {to}",
  "ui.governance.migration.modelField": "Will write .ans field: {field}",
  "ui.governance.migration.manifestAppend": "Will append manifest record: {id}",
  "ui.governance.migration.pinChange": "Pin change: {item}",
  "ui.governance.migration.pinNoChange": "Pin change: none (pins are not recalculated)",
  "ui.governance.migration.retained": "Retained files: {files}",
  "ui.governance.migration.digest": "Preview digest (first 8): {digest}",
  "ui.governance.migration.zeroWrite":
    "Preview writes nothing. Confirming only changes .ans governanceModel and appends a manifest record; role cards/boundaries/pins/session history are not rewritten.",
  "ui.governance.migration.success":
    'Upgraded to trio governance (.ans governanceModel = "trio"). Legacy role cards/boundaries/pins/session history are retained.',
  "ui.governance.migration.alreadyTrio":
    "Already trio governance; no upgrade needed. No files were written this time.",
  "ui.governance.migration.noRecord":
    "No governance record (.ans/project.json); no files were written this time.",
  "ui.governance.migration.blocked": "Upgrade blocked; no files were written this time.",
  "ui.governance.migration.previewStale":
    ".ans changed again after the preview; this write was cancelled. Check again.",
  "ui.governance.migration.busy":
    "A previous upgrade is still running; no files were written this time.",
  "ui.governance.migration.invalidRequest":
    "Invalid upgrade request; no files were written this time.",
  "ui.governance.migration.status": "Status: {status}",
  "ui.governance.migration.writeFailed":
    "The write phase failed; some files may have been written. Verify the current state.",
  "ui.governance.decisionBadge": "Governance decision · final customer approval",
  "ui.governance.intentBadge": "Intent confirmation · customer",
  "ui.governance.queueNote": "Waiting for the previous decision",
  "ui.governance.mirrorBadge": "Mirror · primary",
  "ui.governance.mirrorSource": "Source: {source}",
  "ui.governance.power.proposal": "Proposal",
  "ui.governance.power.appointment": "Appointment",
  "ui.governance.power.appointmentWrite": "Appointment card-writing",
  "ui.governance.power.scheduleWrite": "Scheduling",
  "ui.governance.power.acceptance": "Acceptance",
  "ui.governance.power.intentConfirm": "Intent confirmation",
  "ui.governance.decisionLine.step": "Step: {stepId}",
  "ui.governance.decisionLine.power": "Power type: {power}",
  "ui.governance.decisionLine.writePath": "Path to write: {path}",
  "ui.governance.decisionLine.summary": "Summary: {summary}",
  "ui.governance.decisionLine.hash": "Hash: {sha256}",
  "ui.governance.decisionSourceFallback": "Originating role",
  "ui.governance.decisionTitle":
    "Governance decision from {name} · final customer approval",
  "ui.governance.moreDecisions":
    "There are {count} more decisions waiting for the previous decision",

  "ui.reportCard.viewSource": "View source role documents",
  "ui.reportCard.unsupportedVersion":
    "This report version is not supported; no outcome summary was generated.",
  "ui.reportCard.sourceLine": "Source {sourceName} · {origin}",
  "ui.reportCard.title": "Task report",
  "ui.reportCard.runtimeUnknown": "Engine unknown",
  "ui.reportCard.task": "Task {taskId}",
  "ui.reportCard.taskUnknown": "Task association unknown",
  "ui.reportCard.turn": "Turn {turnId}",
  "ui.reportCard.turnNotProvided": "Turn not provided",
  "ui.reportCard.excerptLabel": "Report excerpt",
  "ui.reportCard.folded": "Summary folded; the full safe display copy is below",
  "ui.reportCard.storage": "Report storage",
  "ui.reportCard.independentAcceptance": "Independent acceptance",
  "ui.reportCard.notConfirmed": "Not confirmed yet",
  "ui.reportCard.disclaimer":
    "The above is a report or terminal record; it is not an independent acceptance pass.",
  "ui.reportCard.viewFull": "View full report summary and evidence",
  "ui.reportCard.noEvidence": "(no evidence provided)",
  "ui.reportCard.receiptHistory": "Receipt history",
  "ui.reportCard.targetInput": "Target input record",
  "ui.reportCard.targetTurn": "Target turn result",
  "ui.reportCard.acceptanceTitle": "Independent acceptance report",
  "ui.reportCard.acceptanceBadge": "Independent acceptance",
  "ui.reportCard.acceptanceReportLabel": "Acceptance report text",
  "ui.reportCard.evidenceCount": "Evidence ({count})",
  "ui.reportCard.acceptanceDecision": "Acceptance decision (if applicable)",
  "ui.reportCard.acceptanceDecisionPending":
    "If this is an acceptance task, the customer decides on the acceptance card; this report alone is not an approval.",
  "ui.reportCard.acceptanceDisclaimer":
    "This is the verifier's report; if this is an acceptance task, approval is decided on the acceptance card.",
  "ui.reportView.provenance.timestamp": "Original time not saved or displayable",
  "ui.reportView.provenance.anchorToken": "Original anchor token not provided",
  "ui.reportView.provenance.oversize": "Original call identity exceeds the display budget",
  "ui.reportView.originFormal": "Formal delivery",
  "ui.reportView.originTerminal": "Terminal record",
  "ui.reportView.originUnconfirmed": "Source unconfirmed",
  "ui.reportView.evidenceTruncatedSome": "Some evidence is truncated",
  "ui.reportView.evidenceRedactedSome": "Some evidence is redacted",
  "ui.reportView.evidenceOmitted": {
    one: "{count} more evidence item omitted for budget",
    other: "{count} more evidence items omitted for budget",
  },
  "ui.reportView.saveError.conflict":
    "Saved content conflicts; it cannot be overwritten automatically.",
  "ui.reportView.saveError.invalid":
    "Invalid saved material; it cannot be restored automatically.",
  "ui.reportView.saveError.replayDamaged":
    "History record damaged; it cannot be backfilled automatically.",
  "ui.reportView.saveError.replayChanged":
    "History record changed; it cannot be backfilled automatically.",
  "ui.reportView.saveError.snapshotExpired":
    "The session material available for backfill has expired; it cannot be backfilled here.",
  "ui.reportView.saveError.provenanceTooLarge":
    "The delivery record exceeds the display and provenance budget; nothing further has been delivered.",
  "ui.reportView.saveError.textProjectionFailed":
    "Could not generate the delivery display content; it has not been handed to the Provider.",
  "ui.reportView.savedTargetHistory": "Receipt history saved",
  "ui.reportView.savedReport": "Report saved",
  "ui.reportView.save.sessionOnly":
    "Visible only in this session; history saving is disabled.",
  "ui.reportView.save.unsupported":
    "The current session cannot confirm or does not support this save/restore capability.",
  "ui.reportView.save.historyNotSaved":
    "This receipt history was not saved; execution status is subject to the actual results above.",
  "ui.reportView.save.reportNotSaved":
    "The report has not been saved, so the delivery has not continued. You can backfill the original report without rerunning the task.",
  "ui.reportView.savingReport": "Saving report…",
  "ui.reportView.savingHistory": "Saving history…",
  "ui.reportView.save.historyReceiptPending":
    "Final history receipt not obtained yet; processing may have started.",
  "ui.reportView.save.reportUnconfirmed": "Report save status unconfirmed.",
  "ui.reportView.retryHistory": "Retry saving history",
  "ui.reportView.retryReport": "Retry saving report",
  "ui.reportView.retryNote":
    "Backfills the existing record; does not execute or deliver again.",
  "ui.reportView.turnStatus.timedOut": "Timed out",
  "ui.reportView.history.unconfirmed": "Unconfirmed",
  "ui.reportView.history.saved": "Saved",
  "ui.reportView.history.disabled": "History saving disabled",
  "ui.reportView.history.notSaved": "Not saved yet",
  "ui.reportView.history.maybeStarted": "May have started; result unconfirmed",
  "ui.reportView.history.notHandedToProvider": "Not handed to the Provider yet",
  "ui.reportView.batch": "Delivery · {count} in this batch (not all received)",
  "ui.reportView.modelInputMissing": "The full model input is not recorded here",
  "ui.reportView.displayTruncated": "Display copy truncated",
  "ui.reportView.summaryTruncated": "Summary truncated",
  "ui.reportView.replicaMissing":
    "No safe display copy of the handover content was provided; the full model input cannot be shown.",
  "ui.reportView.taskRequestLabel": "Original task request",
  "ui.reportView.replyOriginalLabel": "Original role reply for this turn (expand)",
  "ui.reportView.deliveryReplyLabel":
    "Original delivery-processing reply for this turn (expand)",
  "ui.reportView.projection.reportUnreadable": "Unreadable report records: {count}",
  "ui.reportView.projection.omitted": "History projections before omission: {count}",
  "ui.reportView.projection.invalid": "Invalid projection entries: {count}",
  "ui.reportView.projection.truncated": "History projection truncated",
  "ui.reportView.projection.skipped": "Skipped by the original parse: {count}",

  "ui.documentView.expired": "Document context is no longer valid.",
  "ui.documentView.reading": "Reading listed documents…",
  "ui.documentView.openReadonly": "Open this document read-only",
  "ui.documentView.unreadable": "Not readable in the current project/scope",
  "ui.document.error.invalidRequest": "Invalid document request.",
  "ui.document.error.projectNotGranted":
    "Document read permission for the current project has not been granted; reselect the project folder.",
  "ui.document.error.projectNotActive": "This project is not the current project.",
  "ui.document.error.staleScope":
    "The project document list is stale; return to the current project and select again.",
  "ui.document.error.unknownDocument": "Unknown document reference.",
  "ui.document.error.notListed": "This document is no longer in the readable list.",
  "ui.document.error.outsideProject":
    "This file is outside the readable scope allowed for the current project.",
  "ui.document.error.symlinkNotAllowed": "Symlinked documents cannot be read.",
  "ui.document.error.notFound": "Document not found.",
  "ui.document.error.notFile": "This reference is not a regular file.",
  "ui.document.error.unsupportedFormat": "This document format is not supported yet.",
  "ui.document.error.invalidUtf8": "The document is not valid UTF-8 text.",
  "ui.document.error.binaryContent": "The document contains binary content and cannot be previewed.",
  "ui.document.error.tooLarge": "The document exceeds 256KiB and cannot be previewed here.",
  "ui.document.error.permissionDenied": "No permission to read this document.",
  "ui.document.error.changedDuringRead":
    "The document changed during reading; select it again.",
  "ui.document.error.unsupportedEnvironment":
    "This environment does not support safe reading of project documents yet.",
  "ui.document.error.ioError": "Document read failed.",
  "ui.document.error.fallback": "Could not read this document.",
  "ui.document.readonlyMeta": "Read-only document · {bytes} bytes",
  "ui.document.reading": "Reading document…",
  "ui.document.unlisted": "This link has no reading entry yet.",
  "ui.document.empty": "This role currently has no listed readable documents.",
  "ui.document.pickHint":
    "These are the readable documents listed for this role in the current project; choose one to read.",
  "ui.document.sourceTitle": "{roleName} · Source documents",
  "ui.document.backList": "Back to source documents",
  "ui.document.refresh": "Refresh listed documents",
  "ui.document.read": "Read",
  "ui.profile.title": "{roleName} · Role profile",
  "ui.profile.aria": "Role profile, {count} in progress or queued",
  "ui.profile.noEntries": "(no entries)",
  "ui.profile.noEntriesParseFailed": "(no entries; parse failed: {detail})",
  "ui.profile.emptyTitle": "Select a role to view its profile",
  "ui.profile.emptySub":
    "Select a role on the left, then open the matching panel from the session header's “Role profile” or “Work overview”; content follows the current role.",
  "ui.profile.cardTab": "Role card",
  "ui.profile.emptyCard": "(empty)",
  "ui.profile.boundaryTab": "Boundary entries",
  "ui.profile.changelogTab": "Change log",
  "ui.profile.noChangelog": "(no changelog.md)",
  "ui.profile.docsTab": "Documents",
  "ui.profile.noDocs": "(no docs/ directory or it is empty)",
  "ui.profile.viewListedDocs": "View listed documents",
  // Role-root-docs display (2026-10-23 role-root-docs-display S5; design §5.5.6):
  // 4 required keys (root group, docs group, section empty state, read-only open)
  // + 3 optional sub-labels. File names (feature-map.md etc.), `docs/`, and
  // `not-applicable` are path/content identifiers and stay untranslated.
  "ui.profile.docsGroupRoot": "Role root documents",
  "ui.profile.docsGroupSubdir": "docs/ directory",
  "ui.profile.noRoleDocs": "(no role documents)",
  "ui.profile.openRootDoc": "Open {name} read-only",
  "ui.profile.rootDoc.featureMap": "Feature map",
  "ui.profile.rootDoc.functionalDescription": "Module view and code locations",
  "ui.profile.rootDoc.apiSpec": "API / implementation report",
  "ui.profile.pendingQueue": "Pending / queue",
  "ui.queue.title": "{roleName} · Queue",

  "ui.status.label.stopped": "Stopped",
  "ui.status.label.closed": "Not started",
  "ui.status.label.idle": "Idle",
  "ui.status.label.working": "Working",
  "ui.status.label.waitingConfirm": "Waiting for you",
  "ui.status.label.error": "Error",
  "ui.status.label.idleRecovered": "Idle (restored)",
  "ui.status.title.closed": "Session not started (click to start)",
  "ui.status.title.idle": "Session started; no task is running",
  "ui.status.title.working":
    "A turn is running (turns that keep running in the background after switching count too) or the queue has pending items",
  "ui.status.title.waitingConfirm":
    "An interaction request is pending, waiting for your answer in the conversation",
  "ui.status.title.stopped":
    "Session stopped (history stays on screen; clicking again starts a new session)",
  "ui.status.title.error": "The latest turn or session ended with an error",
  "ui.status.title.idleRecovered":
    "No live handle; the conversation shows history restored for this role",
  "ui.status.title.unknown": "Unknown status (conservative placeholder)",
  "ui.status.pendingCount": {
    one: "{count} pending",
    other: "{count} pending",
  },
  "ui.status.queueNote.enqueued": {
    one: "{count} more item is queued and runs after the current task",
    other: "{count} more items are queued and run after the current task",
  },
  "ui.status.queueNote.pending": {
    one: "{count} more item is pending in the queue (processed in order)",
    other: "{count} more items are pending in the queue (processed in order)",
  },

  "ui.chatRow.noFileTarget": "No file target",
  "ui.chatRow.timeNotRecorded": "Not recorded",
  "ui.chatRow.legacyStatusSource":
    "Status source: legacy text classification, not new machine execution facts",
  "ui.chatRow.legacyClassification":
    "Legacy text classification, not new machine execution facts",
  "ui.chatRow.unsupportedDetail": "This detail version is not supported.",
  "ui.chatRow.noDetails": "This history entry saved no further target or error details.",
  "ui.chatRow.actualCommand": "Actual command",
  "ui.chatRow.targetFile": "Target file",
  "ui.chatRow.noFileTargetDetail": "No file target for this call (interaction/dispatch tools)",
  "ui.chatRow.message": "Message",
  "ui.chatRow.error": "Error",
  "ui.chatRow.result": "Result",
  "ui.chatRow.exitCode": "Exit code: {code}",
  "ui.chatRow.signal": "Signal: {signal}",
  "ui.chatRow.stdout": "stdout",
  "ui.chatRow.stderr": "stderr",
  "ui.chatRow.duration": "Duration: {ms} ms",
  "ui.chatRow.budgetOmitted": "Part of the display content was omitted for budget",
  "ui.chatRow.nonTextResult": "Non-text result not shown",
  "ui.chatRow.unsupportedInput": "Unsupported input not shown",
  "ui.chatRow.timeNotSaved": "Time not saved",
  "ui.chatRow.operationNotApproved": "Operation not approved",
  "ui.chatRow.targetNotRecorded": "Target not recorded",
  "ui.chatRow.choose": "Please choose",
  "ui.chatRow.confirm": "Please confirm",
  "ui.chatRow.preview": "Preview",
  "ui.chatRow.submit": "Submit",
  "ui.chatRow.confirmAction": "Confirm",
  "ui.chatRow.rejectAction": "Reject",
  "ui.chatRow.turnEnded": "Turn ended",
  "ui.chatRow.judgeDetails": "Details (command / reason / evidence)",
  "ui.chatRow.commandOriginal": "Original command",
  "ui.chatRow.customerMessage": "Customer note: {message}",
  "ui.chatRow.customerMessageNote": "The customer note is compiled by the system.",
  "ui.chatRow.evidence": "Evidence",
  "ui.chatRow.hardDenyOverride": "hardDenyOverride: true (deny tier approved by the automatic agent).",
  "ui.chatRow.durationStat": "Duration {ms}ms",
  "ui.chatRow.readCalls": "Reads {count}",
  "ui.chatRow.readBytes": "{bytes} bytes",
  "ui.chatRow.decisionDetails": "Details (judge reason / selected items / evidence)",
  "ui.chatRow.perPath": "Per-path outcome",
  "ui.chatRow.pathResult": "{path}: {result}",
  "ui.chatRow.allowed": "Allowed",
  "ui.chatRow.denied": "Denied",
  // Client projection status (A3: clientProjection.statusCode → text mapping; desktop UI wiring)
  "ui.projection.status.completed": "Completed",
  "ui.projection.status.failed": "Failed",
  "ui.projection.status.aborted": "Aborted",
  "ui.projection.status.timedOut": "Timed out",
  "ui.projection.status.unknown": "Unknown",
  "ui.projection.status.internalFeedback": "Internal feedback",
  "ui.chatStore.context.opened": "Session started",
  "ui.chatStore.context.projectLoadFailed": "Project loading failed",
  "ui.chatStore.context.primaryNoSession": "Primary · session not started",
  "ui.chatStore.context.opening": "Opening or restoring session…",
  "ui.chatStore.context.notConnected": "Not connected to the main process",
  "ui.chatStore.context.channelUnavailable": "Session channel unavailable",
  "ui.chatStore.error.noDesktopBridge": "Desktop bridge is not available in this environment",
  "ui.chatStore.error.noSessionChannel": "Session channel is not provided in this version",
  "ui.chatStore.openFailed": "Session failed to start",
  "ui.chatStore.openFailedWithReason": "Could not start session: {reason}",
  "ui.chatStore.context.continues": "The session continues with the existing context",
  "ui.chatStore.context.recovered": "Model context restored locally",
  "ui.chatStore.context.recoveryFailed": "Restore failed; this is a new session",
  "ui.chatStore.context.newSession": "New session",
  "ui.chatStore.context.sourceUnreported": "Context source not reported",
  "ui.chatStore.context.historyFailed": "History read failed",
  "ui.chatStore.context.engineSwitched": "Engine switched; click the role to reopen the session",
  "ui.chatStore.replayFailed": "Could not read the session record; not replayed: {detail}",
  "ui.chatStore.historyRetainedSuffix": "; readable history retained, model not restored",
  "ui.chatStore.context.historyRecovered": "Session record restored",
  "ui.chatStore.error.operatorChannelMissing": "operatorRespond channel not wired",
  "ui.chatStore.operatorChannelNotAccepted": "Channel did not accept the request",
  "ui.chatStore.context.openingSession": "Opening session…",
  "ui.chatStore.context.openedBackground":
    "Session started; working in the background, no visible messages yet",
  "ui.chatStore.toolNotApproved": "{toolName} not approved",
  "ui.chatStream.withdrawUnavailable":
    "Withdrawal had no effect: withdrawal is not provided in this version.",
  "ui.chatStream.running": "In progress",
  "ui.chatStream.queuePosition": "position {position}",
  "ui.chatStream.empty.directNoProject": "After importing, describe what you need here.",
  "ui.chatStream.empty.directPlanning": "What would you like to do in this project?",
  "ui.chatStream.empty.directPlanningSub": "Tell Planning your goals and requirements. It will prepare a contract for approval.",
  "ui.chatStream.empty.directTasksSub": "Follow work orders, approvals, and delivery results.",
  "ui.chatStream.empty.focusInput": "Describe your request",
  "ui.chatStream.empty.showTasks": "View tasks",
  "ui.chatStream.empty.noProjectSub":
    "Click “Import project” on the left to choose the project root; after importing, click any role to start chatting.",
  "ui.chatStream.empty.notBootstrappedTitle": "Project not bootstrapped yet",
  "ui.chatStream.empty.notBootstrappedSubWithRole":
    "Chat with {roleName} to have it create the roles; the tree will grow accordingly.",
  "ui.chatStream.empty.notBootstrappedSubPrimary":
    "Chat with the primary entry to have it create the roles; the tree will grow accordingly.",
  "ui.chatStream.empty.noRolesTitle": "No roles found in this project",
  "ui.chatStream.empty.noRolesSub":
    "Make sure the project contains role card directories and governance boundaries; re-import the project and retry.",
  "ui.chatStream.empty.selectRoleTitle": "Select a role to start chatting",
  "ui.chatStream.empty.selectRoleSub":
    "Select a role from the tree on the left; each role keeps its own session history.",
  "ui.chatStream.empty.startSub":
    "Click the button below to start the session; after you send a message, the conversation and tool records appear here.",
  "ui.chatStream.empty.openedTitle": "Session started; you can type a message now",
  "ui.chatStream.empty.openedSub":
    "After the first message, the conversation and tool records appear here. Writes are checked by the governance engine; out-of-boundary operations are flagged directly in the conversation.",
  "ui.chatStream.openingSession": "Opening session with {roleName}…",
  "ui.chatStream.loadingHistory": "Loading session history…",
  "ui.chatStream.loadOlderDeliveries": "Load earlier records",
  "ui.chatStream.startConversation": "Start a conversation with {roleName}",
  "ui.chatStream.working": "Working",
  "ui.chatStream.pendingLocate": {
    one: "{count} pending confirmation · locate",
    other: "{count} pending confirmations · locate",
  },

  "ui.tool.status.called": "Call started",
  "ui.tool.status.denied": "Denied",
  "ui.tool.status.failed": "Execution failed",
  "ui.tool.status.timedOut": "Terminated on timeout",
  "ui.tool.status.completed": "Executed",
  "ui.tool.status.completedExit": "Executed (exit code {code})",
  "ui.tool.status.completedShort": "Execution complete",
  "ui.tool.status.returned": "Tool returned",
  "ui.tool.status.unknown": "Status not recorded",
  "ui.tool.status.recorded": "Recorded",
  "ui.tool.status.notApproved": "Not approved",
  "ui.tool.status.running": "Running",
  "ui.tool.status.done": "Done",
  "ui.tool.summary": "This turn: {count} tool calls",
  "ui.tool.summaryWithTools": "This turn: {count} tool calls: {tools}",
  "ui.tool.containsDenied": "{count} not approved",
  "ui.tool.containsFailed": "{count} failed",
  "ui.tool.containsUnknown": "status not recorded for some",
  "ui.events.target": "Target: {target}",
  "ui.events.timedOut": "Timed out",
  "ui.events.systemMessage": "System message · {label}",
  "ui.events.systemNotice": "System notice",
  "ui.events.systemNoticeWithLabel": "System notice · {label}",
  "ui.events.dispatchTask": "Dispatched task",
  "ui.events.dispatchTaskWithRole": "Dispatched task · from {role}",
  "ui.events.handbackDelivery": "Delivery",
  "ui.events.handbackDeliveryWithRole": "Delivery · from {role}",
  "ui.events.handbackLegacy": "Delivery received (legacy source, safe details unavailable)",
  "ui.events.legacyUnknown": "Legacy/unknown system record: {summary}",
  "ui.events.historyRecord": "(history record)",
  "ui.reasoning.fallbackLabel": "Thought",
  "ui.reasoning.unsafe": "Reasoning content cannot be displayed safely",
  "ui.reasoning.omitted": "The platform omitted the thinking text; details cannot be shown.",
  "ui.reasoning.empty": "No thinking text to display.",
  "ui.reasoning.partial": "The platform omitted part of the thinking text.",
  "ui.reasoning.thoughtSeconds": "Thought for {seconds}s",
  "ui.reasoning.omittedSuffix": " (content omitted by the platform)",
  "ui.reasoning.partialSuffix": " (partially omitted by the platform)",
  "ui.markdown.externalUnavailable": "External opening is not available in this environment",
  "ui.markdown.openFailed": "Could not open the link: {detail}",
  "ui.markdown.openFailedChannel": "Could not open the link: channel error",

  "ui.operator.kind.choice": "Awaiting choice",
  "ui.operator.result.confirm": "Confirmed.",
  "ui.operator.result.deny": "Replied “Disagree” (not approved).",
  "ui.operator.result.cancel": "Cancelled (not approved).",
  "ui.operator.result.submit": "Submitted.",
  "ui.operator.submitting": "Submitted; waiting for the main process to accept…",
  "ui.operator.expired": "The request has expired and was not approved.",
  "ui.operator.expiredWithReason":
    "The request has expired and was not approved. Reason: {reason}",
  "ui.operator.expiredRetry":
    "The request has expired and was not approved. Ask the role to initiate it again.",
  "ui.operator.retryFailed": "Delivery failed: {detail} — please retry.",

  "ui.judge.mode.approval": "Approval delegation",
  "ui.judge.mode.decision": "Decision delegation",
  "ui.judge.titleWithRole": "Command approval · {roleName}",
  "ui.judge.roleName.chief": "Chief of Staff",
  "ui.judge.roleName.product": "Product",
  "ui.judge.roleName.verifier": "QA",
  "ui.judge.titleSu": "Governance command approval",
  "ui.judge.titleShell": "shell command request",
  "ui.judge.entryForeground": "Foreground command",
  "ui.judge.tier.risky": "Risky command (risky)",
  "ui.judge.tier.review": "Not auto-classified (review)",
  "ui.judge.tier.deny": "Hard-deny class (deny)",
  "ui.judge.shellOn": "Approving for you · automatic agent",
  "ui.judge.shellOff": "Approve for me",
  "ui.run.state.draft": "Draft (not frozen)",
  "ui.run.state.pinned": "Pinned",
  "ui.run.state.closed": "Closed",
  "ui.run.state.cancelled": "Cancelled",
  "ui.run.state.legacy": "Legacy run (not frozen)",
  "ui.run.change.title": "Run contract change: {flowId}",
  "ui.run.change.question": "This run is frozen. approve=stop and restart with new documents; reject=keep old versions; cancel=stop this run.",
  "ui.run.change.option.continueFrozen": "Keep frozen contract (recommended)",
  "ui.run.change.option.stopAndRestart": "Stop this run, restart and pin new documents",
  "ui.run.change.option.stop": "Stop this run without restart",
  "ui.runChange.entry": "Version changes",
  "ui.runChange.entryHint": "When this run is frozen, the customer chooses: keep the frozen contract / stop and restart / stop.",
  "ui.runChange.disabledNoRun": "This project has no pinned run — no contract change is needed.",
  "ui.runChange.disabledMultipleRuns": "Multiple pinned runs ({runs}); cannot tell which one to change. Close the extra runs first.",
  "ui.runChange.disabledUnavailable": "This desktop bridge does not expose the run-change entry (restart the app and retry).",
  "ui.runChange.disabledUnknown": "Cannot read run status ({detail}); refresh the project and retry.",
  "ui.runChange.presented": "Run-change card presented: choose keep frozen / stop and restart / stop on the card.",
  "ui.runChange.pending": "Run-change card submitted; check pending cards if it is not visible yet.",
  "ui.runChange.answeredContinueFrozen": "Recorded: keep the frozen contract (new versions stay inactive).",
  "ui.runChange.answeredStopAndRestart": "Recorded: old run closed and a new draft run created; re-pin before work resumes.",
  "ui.runChange.answeredStop": "Recorded: the current run was stopped.",
  "ui.runChange.answeredOther": "The customer answered the run-change card.",
  "ui.runChange.declined": "The run-change card got no selection (no contract changed).",
  "ui.runChange.failed": "Cannot start run-change: {detail}",
  "ui.judge.shellShort": "Approve",
  "ui.judge.decisionOn": "Deciding for you · automatic agent",
  "ui.judge.decisionOff": "Decide for me",
  "ui.judge.chiefDelegated": "Chief-delegated decision",
  "ui.judge.chiefDeciding": "Chief is deciding",
  "ui.judge.chiefTakeover": "Awaiting takeover",
  "ui.composer.customerEntryChiefOnly": "Send requests and clarifications to Planning.",
  "ui.judge.decisionShort": "Decide",
  "ui.judge.bridgeMissing": "Automatic judging is not supported in this version; staying manual",
  "ui.judge.decisionSingleNote": "The legacy governance model (single) does not support decision delegation",
  "ui.judge.shellOffTitle":
    "Review each shell command request manually (default)",
  "ui.judge.shellOnTitle":
    "The automatic agent reviews shell command requests. You can turn this off at any time.",
  "ui.judge.decisionOffTitle":
    "Handle workflow activation, intent confirmation, proposal confirmation, role appointment, document revision, and merge cards manually (default)",
  "ui.judge.decisionOnTitle":
    "The chief handles authorized workflow cards. You can turn this off at any time.",
  "ui.judge.warningClose": "Got it",
  "ui.judge.toggleOn.shell":
    "The automatic agent reviews shell command requests for you.",
  "ui.judge.toggleOn.decision":
    "The chief handles six types of authorized workflow cards for you, including workflow activation, intent confirmation, proposal confirmation, role appointment, document revision, and merges.",
  "ui.judge.scopeNote":
    "The automatic agent reviews project code, documents, and role cards with read-only access. A command only runs with valid approval. Turn off the switch to review subsequent command requests manually.",
  "ui.judge.quickPathNote":
    "The app still checks paths, context, and applicable authorization before running commands.",
  "ui.judge.costNote":
    "Model calls use tokens and add waiting time. Results and the audit trail identify the approval source. The agent can make mistakes, and you can turn it off at any time.",
  "ui.judge.toggleFailed":
    "Could not confirm the automatic-judging switch (channel error); keeping the previous state.",
  "ui.judge.summaryFallback": "Cannot summarize the command; expand to view the original",
  "ui.judge.alternative": "Alternative: {value}",
  "ui.judge.alternativeWithRationale": "Alternative: {value} ({rationale})",
  "ui.judge.tierLine": "Tier: {tier}",
  "ui.judge.hardDenyNote":
    "This command belongs to the hard-deny class; the automatic agent approved it as necessary. Please review.",
  "ui.judge.reasonLine": "Judge reason: {reason}",
  "ui.judge.approvedHardDeny":
    "Approved for you (automatic agent · approval delegation · deny tier)",
  "ui.judge.approved": "Approved for you (automatic agent · approval delegation)",
  "ui.judge.notApproved": "Not approved (automatic agent · approval delegation)",
  "ui.judge.hardDenyLabel": "deny tier · judge approved",
  "ui.judge.engineText": "Judge engine: {engine}",
  "ui.judge.closeAndRetry":
    "The role may request customer confirmation (allow once / allow this command for the session / reject), or turn off “Approve for me” and retry (manual confirmation).",
  "ui.judge.headline.acceptProposal": "Accept proposal ({selected})",
  "ui.judge.headline.acceptance": "Acceptance passed ({selected})",
  "ui.judge.headline.appointment": "Appoint {selected}",
  "ui.judge.headline.appointmentNotReported": "Appoint (selected items not reported)",
  "ui.judge.headline.writeConfirm": "Confirm writing {count} paths ({paths}{tail})",
  "ui.judge.headline.writeConfirmOverflow": {
    one: "Confirm writing {count} path ({paths}, etc.)",
    other: "Confirm writing {count} paths ({paths}, etc.)",
  },
  "ui.judge.headline.writeNotReported": "Confirm write (paths not reported)",
  "ui.judge.headline.autoApproved": "Auto-approved",
  "ui.judge.headline.autoApprovedWithKind": "Auto-approved ({cardKind})",
  "ui.judge.flowSuffix": " · flow {flowId}",
  "ui.judge.titlePrefix": "judge delegation · {label}",
  // Delegation source and the “automatic delegation ≠ customer manual approval” note (A0; desktop UI wiring)
  "ui.judge.autoSource": "Automatic agent",
  "ui.judge.autoNotCustomerNote":
    "Automatic delegation ≠ customer manual approval: this result comes from the automatic agent under the governance switches; the customer retains the final decision.",
  "ui.judge.selectedLine": "Selected: {items}",
  "ui.judge.pathsLine": "Paths: {paths}",
  "ui.judge.flowText": "Flow: {flowId}",
  "ui.judge.recovery.stopNote":
    "Stops the role's current turn; does not destroy the session.",
  "ui.judge.recovery.rebuildNote":
    "Rebuilds this role's session (keeps ANS replay); skipped while the target is busy.",
  "ui.judge.recovery.redeliver": "Redeliver",
  "ui.judge.recovery.redeliverNote":
    "Triggers an immediate retry of this role's delivery queue.",
  // Pause auto-approval for this run (shell-only; resets on restart, not persisted; plan 2026-10-31 §4.6)
  "ui.judge.pauseSession": "Pause auto-approval for this run",
  "ui.judge.pauseSessionDone":
    "Shell auto-approval is paused for this run (it does not affect “Decide for me” for proposals/appointments/acceptance): new shell requests will be confirmed by you one by one; this resets on restart to the persisted switch value.",
  "ui.judge.pausedBadge":
    "Auto-approval paused for this run (resets on restart to the persisted switch value)",
  "ui.judge.resume": "Resume auto-approval",

  "ui.drawerStore.noSourceRole":
    "Cannot determine the source role; cannot list source documents right now.",
  "ui.drawerStore.refreshFailed": "Document list refresh failed.",
  "ui.drawerStore.withdrawUnavailable": "Withdrawal is not provided in this version",
  "ui.governanceStore.previewUnavailable":
    "Preview channel unavailable (desktop window not wired yet).",
  "ui.governanceStore.migrationUnavailable":
    "Migration channel unavailable (desktop window not wired yet).",
  "ui.governanceStore.previewFailed": "Preview failed.",
  "ui.governanceStore.reacceptUnavailable":
    "Re-accept channel unavailable (desktop window not wired yet).",
  "ui.governanceStore.establishUnavailable":
    "Creation channel unavailable (desktop window not wired yet).",
  "ui.governanceStore.reacceptFailed":
    "Re-accept failed (the main process returned no message).",
  "ui.governanceStore.reacceptEffect":
    "Governance roles will be rebuilt against the new boundary before their next send (if running, effective after the current turn).",
  "ui.governanceStore.establishFailed":
    "Creation failed (the main process returned no finalize.message).",
  "ui.governanceStore.cancelled": "Cancelled; no files were written.",
  "ui.governanceStore.nextStep": "Next step: {step}",
  "ui.governanceStore.stepFallback": "Governance step",
  "ui.governanceStore.flow": "Flow {flowId}",
  "ui.reportStore.sessionNotAvailable": "No original session is available for save/restore.",
  "ui.reportStore.unsupported":
    "The current session does not support this save/restore capability.",
  "ui.reportStore.projectNotActive": "The project is no longer active.",
  "ui.reportStore.scopeMismatch": "Save status scope mismatch.",
  "ui.reportStore.statusUnavailable": "Could not obtain the save status.",
  "ui.settingsStore.noConfigChannel":
    "Configuration channel is not available in this environment",
  "ui.settingsStore.configChannelUnavailable":
    "Configuration channel is not provided in this version",
  "ui.settingsStore.saveChannelUnavailable":
    "Configuration save channel is not provided in this version",

  // =====================================================================
  // main.* — B3 main process
  // =====================================================================

  "main.common.unknownRuntime": "Unknown runtime.",
  "main.common.unknownRole": "(unknown role)",
  "main.common.reloadInterface": "Reload interface",
  "main.common.recoveryPageTitle": "Interface needs recovery",
  "main.common.recoveryPageHeading": "The interface cannot be displayed right now",
  "main.common.recoveryPageBody":
    "Click reload to recover the interface; existing tasks are not resent automatically.",

  // Background task service
  "main.backgroundTasks.unavailable": "Background task service unavailable",

  // Flow status service (docs/removed/<flowId>.yaml reads)
  "main.flowStatus.unavailable": "Flow status service unavailable",
  "main.flowStatus.invalidProject": "Invalid project directory",

  "main.session.contextRecoveryFailed":
    "Native context restore failed; the context was rebuilt.",
  // P1 request-level timeout/failure system rows (customer-facing plain language; errorCode stays in diagnostics/detail).
  "main.requestStatus.timeoutFirstByte":
    "Request timed out: no response from the model for a long time; this turn has ended and can be retried later.",
  "main.requestStatus.timeoutIdle":
    "Request timed out: the model response stalled; this turn has ended and can be retried later.",
  "main.requestStatus.failed":
    "The request failed; this turn has ended and can be retried later.",
  "main.requestStatus.retryExhausted":
    "Automatic retries did not succeed; this turn has ended and can be retried later.",
  "main.networkStatus.offlineTimeout":
    "The network was disconnected and did not recover within the wait window; this turn has ended and can be retried later.",
  "main.session.rebuiltBoundary":
    "This role's boundary was updated or the runtime configuration was saved ({changed}); the old session was invalidated and reopened against the new boundary. The context restore result is subject to the engine's actual response.",
  "main.session.rebuiltSkills":
    "This role's installed skills changed ({changed}); the old session was invalidated and reopened with the new skill registrations. The context restore result is subject to the engine's actual response.",
  "main.session.rebuildChangedRuntimeConfig": "runtime configuration",
  "main.session.rebuildFailed":
    "Could not reopen the session against the new boundary: {detail} (retry or click the role on the left).",
  "main.session.intentHandoffFailed":
    "The app could not hand the intent to Planner: {detail}; no retry",
  "main.session.openProposalFailed": "Could not open the Planner session ({detail})",
  "main.session.sendProposalFailed": "Could not send the task to Planner ({detail})",
  "main.session.proposalQueued": "Planner is working; the task is queued",
  "main.session.proposalWorking": "Handed to Planner (working)",
  "main.session.intentHandedOff":
    "Intent “{intentId}” handed to Planner (handoffKind={handoffKind}) — handoff ≠ customer approval.",
  "main.session.clarificationEmpty": "The clarification question cannot be empty; not submitted.",
  "main.session.clarificationDisplayFailed":
    "Could not display the clarification request in the primary entry; not submitted.",
  "main.session.clarificationShown":
    "Shown in the primary entry ({roleId}); after the customer answers, Product updates the intent and hands it off.",
  "main.session.clarificationDelivery": "Planner (proposal) needs clarification: {question}",
  "main.session.missingProjectOrRole": "Missing project root or role id.",
  "main.session.readyContinue": "Session ready; continuing the current session.",
  "main.session.closedClickRole": "The session is closed; click the role again.",
  "main.session.continuing": "Already in this role's session; continuing it.",
  "main.session.configAfterTurn":
    "The current turn keeps the old configuration; the new configuration applies after the turn ends.",
  "main.session.boundaryRebuildFailed":
    "This role's boundary was updated, but reopening the session against the new boundary failed: {detail}. Please retry.",
  "main.session.projectNotEnumerated":
    "The project has not been enumerated; import the project first (app:list-project).",
  "main.session.roleNotFound": "Role not found under project {projectRoot}: {roleId}",
  "main.session.eventStreamError": "Session event stream error: {detail}",
  "main.session.rebuildFailedNoSend":
    "This role's boundary was updated, but reopening the session against the new boundary failed: {detail} — this message was not sent; please retry.",
  "main.session.notOpen": "The session is not started (click the role on the left to start it).",
  "main.session.youMessage": "You: {text}",
  "main.session.stopNoSession":
    "Role {roleId} has no open session — there is no turn to stop.",
  "main.session.stopUnsupported": "The current runtime does not support stopping",
  "main.session.stopNoMatch": "No matching session; specify the project and runtime.",
  "main.session.releasedRole":
    "Closed the session with role {roleId} (history stays on screen).",
  "main.session.releaseError": "Error releasing the session: {detail}",
  "main.session.noOpenSessions": "No open sessions.",
  "main.session.releaseNoSession": "Role {roleId} has no open session.",
  "main.session.closed": "Session closed.",
  "main.session.closedAll": "Closed all sessions ({count}).",
  "main.session.recoveryDelivery": "Recovery delivery · from {role}",
  "main.session.withdrawIncomplete": "Incomplete withdrawal parameters.",
  "main.session.withdrawRunning":
    "This item is already “in progress”; withdrawal has no effect (it is being executed).",
  "main.session.withdrawNotCustomer":
    "This item is not a customer message (dispatch/delivery belong to the governance flow) — read-only, cannot be withdrawn.",
  "main.session.withdrawNotQueued":
    "This item is not queued (it may have been delivered or withdrawn).",
  "main.session.safeCopyPending": "Delivery content (safe display copy): pending generation",
  "main.session.saveSnapshotExpired": "The original saved material has expired.",
  "main.session.saveUnsupported": "The current session does not support this save operation.",
  "main.session.handbackMalformed":
    "Received a **malformed** delivery event (missing delivery payload / missing roleId) — **not delivered** (ignored honestly; no crash, no silence).",
  "main.session.handbackRenderFailed":
    "Could not render the delivery payload ({detail}) — **not delivered** (ignored honestly; no crash).",
  "main.session.handbackException":
    "Delivery processing exception intercepted (no unhandled rejection): {detail}",
  "main.session.dispatchRejectedEmpty":
    "Dispatch not accepted: roleId and task must both be non-empty.",
  "main.session.dispatchNoDispatcher":
    "Dispatch not accepted: could not find the dispatch owner for this project's governance model (trio=Operations / single=primary entry) — **not delivered**.",
  "main.session.dispatchNoDispatcherShort":
    "Dispatch not accepted: no dispatch owner found — **not delivered** (not silent).",
  "main.session.dispatchModelNote": " (trio: Operations or Product)",
  "main.session.dispatchWrongSource":
    "Dispatch not accepted: source role {from} is not this project's dispatch owner {dispatcher}{modelNote}.",
  "main.session.dispatchWrongSourceShort":
    "Dispatch not accepted: source role {from} is not the dispatch owner {dispatcher} — **not delivered** (not silent).",
  "main.session.dispatchUnknownTarget":
    "Dispatch not accepted: role {roleId} is not in this project (not enumerated).",
  "main.session.dispatchUnknownTargetShort":
    "Dispatch not accepted: role {roleId} is not in this project — **not delivered** (not silent).",
  "main.session.dispatchBuiltinTarget":
    "Dispatch not accepted: {roleId} is a built-in governance role — dispatch targets must be project roles.",
  "main.session.dispatchBuiltinTargetShort":
    "Dispatch not accepted: {roleId} is a built-in governance role — **not delivered** (not silent).",
  "main.session.dispatchGateDenied": "Dispatch rejected by the governance gate: {message}",
  "main.session.dispatchGateRejected":
    "Dispatch not accepted (governance gate {code}): {message} — **not delivered** (not silent).",
  "main.session.dispatchDuplicateCoordinate":
    "This coordination message (target {roleId}, same content/flow) is already in the delivery queue — deduplicated, not delivered again.",
  "main.session.dispatchDuplicate":
    "This dispatch (target {roleId}, same task text/flow step) is already in the delivery queue — deduplicated, not delivered again.",
  "main.session.dispatchSummaryCoordinate": "Coordination · from {from} → {to}: {text}",
  "main.session.dispatchSummary": "Dispatch · from {from}: {text}",
  "main.session.sessionWillAutoOpen": " (its session is not open — it will open automatically)",
  "main.session.acceptedCoordinate":
    "Accepted: the coordination message will be delivered to {to}{openNote} (source {from} → Operations; coordination ≠ customer approval and does not clear any dispatch/acceptance gate; accepted ≠ completed).",
  "main.session.acceptedTask":
    "Accepted: the task will be delivered to role {to}'s session{openNote}; delivery results/failures are shown honestly in its chat stream and in {from}'s chat stream (accepted ≠ completed).",
  "main.session.recoveryNoMatch": "No matching session found; specify the project and runtime.",
  "main.session.recoveryNoSession":
    "This role has no open session — nothing to rebuild (open the role in the UI first, or use another action).",
  "main.session.recoveryBusy":
    "This role has a running turn — not interrupted (stop the turn with abort-turn first, or retry after it ends).",
  "main.session.recoveryConcurrent":
    "Session state changed (concurrent open/rebuild) — this rebuild was not executed; verify and retry.",
  "main.session.rebuiltByRecovery":
    "Rebuilt role {roleId}'s session as requested (customer-confirmed recovery action; ANS replay retained). The context restore result is subject to the engine's actual response.",
  "main.session.redeliverNoMatch":
    "No matching session/queue found; specify the project and runtime.",
  "main.session.redeliverInFlight":
    "This item is already “in progress” (being delivered/executed) — no redelivery needed (it settles per the existing settled semantics).",
  "main.session.redeliverNotQueued":
    "The item is not queued (it may have been sent, withdrawn, or the id does not match) — no retry triggered.",
  "main.session.redeliverQueued":
    "Queue retry triggered; the item is still at queue position {position} (target busy or not open — kept for retry, which happens automatically at the next opportunity).",
  "main.session.redeliverSent":
    "Queue retry triggered; the item left the queue and was sent (in progress).",
  "main.session.redeliverGone":
    "Queue retry triggered; the item is no longer queued (it was sent during this retry, or was handled/withdrawn).",
  "main.session.redeliverCleared":
    "Queue retry triggered; the queue is empty and this role's delivery is in flight (in progress).",
  "main.session.redeliverEmpty":
    "Queue retry triggered; this role's delivery queue is empty.",
  "main.session.redeliverRemaining":
    "Queue retry triggered; {count} items remain queued (target busy or not open — kept for retry), {inflight}.",
  "main.session.redeliverInFlightOne": "1 in flight",
  "main.session.redeliverNoInflight": "none in flight",
  "main.session.recoveryProposalRejected": "Recovery proposal not accepted: {message}",
  "main.session.recoveryRoleEmpty": "roleId must be non-empty.",
  "main.session.recoveryBadAction":
    "action must be abort-turn / rebuild-session / redeliver (received {type}).",
  "main.session.recoveryMissingEvidence":
    "evidence must be non-empty — recovery actions require factual grounds.",
  "main.session.recoveryTargetMissing":
    "Role {roleId} is not in this project (not enumerated) — no confirmation card was pushed.",
  "main.session.recoveryTargetBuiltin":
    "{roleId} is a built-in governance role — recovery actions target project roles only (no confirmation card was pushed).",
  "main.session.recoveryAbortRequested":
    "Requested stopping role “{roleId}”'s current turn — the turn still settles via the existing settled path (no fake “stopped” state).",
  "main.session.recoveryAbortFailed":
    "Stop failed (unknown reason) — not pretending it was executed.",
  "main.session.recoveryRebuilt":
    "Rebuilt role “{roleId}”'s session (history replay retained; the context restore result is subject to the engine's actual response).",
  "main.session.recoveryRebuildFailed":
    "Rebuild failed (unknown reason) — no action took place.",
  "main.session.recoveryChannelUnwired":
    "Recovery confirmation channel not wired — not executed (fail-closed); no action took place.",
  "main.session.recoveryDeclined":
    "The customer did not confirm (rejected/cancelled, or the confirmation channel expired) — “{action}” was not executed and no action took place.",
  "main.session.recoveryReceipt": "Recovery receipt ({action} · role {roleId}): {message}",
  "main.session.recoveryAutoText":
    "[System·Recovery] The recovery proposal was **executed automatically** by the desktop (“Decide for me” switch on — automatic execution ≠ per-item customer approval): {action} · role {roleId} · {executed}.",
  "main.session.recoveryAutoSummary":
    "System·Recovery · auto-executed · {action} · role {roleId} · {executed}",
  "main.session.executed": "executed",
  "main.session.notExecuted": "not executed",
  "main.session.configNextSession":
    "This role has no open session (no turn is running) — the new configuration takes effect when a new session opens.",
  "main.session.install.notCustomerTurn":
    "This action can only run in a turn initiated by a customer message — not executed.",
  "main.session.install.roleNotFound":
    "Role “{roleId}” is not a project role of this project (or is a built-in governance role) — not executed.",
  "main.session.install.skillNotRegistered":
    "Skill not registered: docs/skills/{name}/install.md does not exist — write it first, then {verb}; not executed.",
  "main.session.install.skillNotRegisteredInstall":
    "Skill not registered: docs/skills/{name}/install.md does not exist — write it first, then install; not executed.",
  "main.session.install.skillNotRegisteredUninstall":
    "Skill not registered: docs/skills/{name}/install.md does not exist or cannot be parsed — nothing to unregister; not executed.",
  "main.session.install.roleNotListed":
    "The registration does not include role “{roleId}” — not executed; update the registration first if installation is intended.",
  "main.session.install.skillStatus":
    "Skill not registered as installed: docs/skills/{name}/install.md status is “{status}” — update the registration before installing; not executed.",
  "main.session.install.registrationUnchanged":
    "The registration still includes role “{roleId}” — update the registration before uninstalling; not executed.",
  "main.session.install.skillMissing":
    "Skill content missing: {path} does not exist or is unreadable — write it first, then install; not executed.",
  "main.session.install.skillMissingUninstall":
    "Skill content missing: {path} does not exist or is unreadable — cannot issue an honest receipt (sha256 and “file retained” statement); not executed.",
  "main.session.install.rebuildFailed":
    "Skill registration was {action}, but rebuilding role “{roleId}”'s session with the new registration failed: {detail} — the registration remains and the session was not rebuilt (not pretending it took effect; it can take effect the next time the role opens a session, or retry).",
  "main.session.install.effectiveRebuilt": "this role's session was rebuilt and takes effect immediately",
  "main.session.install.effectiveNextSession": "this role currently has no open session — effective from the next session",
  "main.session.install.effectiveAfterTurn": "this role has a running turn (not interrupted) — effective from the next session",
  "main.session.install.installedSkill":
    "Installed skill “{name}” → role “{roleId}”; {effective}; content: {path} (sha256 {digest}).",
  "main.session.install.uninstalledSkill":
    "Uninstalled skill “{name}” (role “{roleId}”); the effect was withdrawn, the file remains at {path} (sha256 {digest}); {effective}.",
  "main.session.install.summarySkill":
    "System·Install · {verb} skill “{name}” · role “{roleId}” · {effectiveShort}",
  "main.session.install.verbInstall": "install",
  "main.session.install.verbUninstall": "uninstall",
  "main.session.install.effectiveShortRebuilt": "effective immediately (rebuilt)",
  "main.session.install.effectiveShortNextSession": "effective from the next session",
  "main.session.install.mcpNotRegistered":
    "MCP not registered: docs/mcp/{name}.md does not exist — write it first, then {verb}; not executed.",
  "main.session.install.mcpNotRegisteredInstall":
    "MCP not registered: docs/mcp/{name}.md does not exist — write it first, then install; not executed.",
  "main.session.install.mcpNotRegisteredUninstall":
    "MCP not registered: docs/mcp/{name}.md does not exist or cannot be parsed — nothing to revoke; not executed.",
  "main.session.install.mcpStatus":
    "MCP not registered as installed: docs/mcp/{name}.md status is “{status}” — update the declaration before installing; not executed.",
  "main.session.install.mcpDeclarationMissing":
    "MCP not registered: {path} does not exist — write it first, then install; not executed.",
  "main.session.install.mcpDeclarationMissingUninstall":
    "MCP declaration missing: {path} does not exist or is unreadable — cannot issue an honest receipt (sha256 and “file retained” statement); not executed.",
  "main.session.install.mcpRebuildFailed":
    "MCP declaration was {action}, but rebuilding role “{roleId}”'s session with the new declaration failed: {detail} — the declaration remains and the session was not rebuilt (not pretending it took effect; it can take effect the next time the role opens a session, or retry).",
  "main.session.install.installedMcp":
    "Installed MCP “{name}” → role “{roleId}”; {effective}; declaration: {path} (sha256 {digest}); external MCP tools run outside ANS gates (capability-level grant, not per-call review).",
  "main.session.install.uninstalledMcp":
    "Uninstalled MCP “{name}” (role “{roleId}”); the effect was withdrawn, the declaration file remains at {path} (sha256 {digest}); side effects already caused cannot be undone; {effective}.",
  "main.session.install.summaryMcp":
    "System·Install · {verb} MCP “{name}” · role “{roleId}” · {effectiveShort}",
  "main.session.delivery.malformedItem":
    "Malformed delivery item (missing body/source) — item dropped and recorded honestly (no crash).",
  "main.session.delivery.machineryException":
    "Delivery machinery exception intercepted (no unhandled rejection): {detail}",
  "main.session.delivery.noTarget":
    "A {kind} (from {sourceRoleId}) is waiting for delivery, but the target (primary entry) cannot be found — **not delivered** (kept; retried automatically at the next opportunity).",
  "main.session.delivery.openFailedHandback":
    "A delivery (from {sourceRoleId}) is waiting for delivery, but **opening {target}'s session failed**: {detail} — not delivered (kept; retried automatically at the next opportunity: when you open {target}, or on the next delivery/turn end).",
  "main.session.delivery.openFailedDispatch":
    "A dispatched task (from {sourceRoleId}) is waiting for delivery to role {target}, but **opening its session failed**: {detail} — not delivered (kept; retried automatically at the next opportunity: when you open that role, or on the next dispatch/turn end).",
  "main.session.dispatchTargetOpenFailed":
    "Dispatch not delivered: could not open role {target}'s session ({detail}); not queued, not delivered. Check the runtime configuration and retry.",
  "main.session.delivery.handbackBatch":
    "Delivery batch · {count} reports · from {roles}",
  "main.session.delivery.autoDelivered":
    "Automatically delivered {roles}' submissions to {target} (awaiting acceptance and summary).",
  "main.session.delivery.dispatchedNote":
    "Dispatched the task to {target} (delivered to its session; its result/delivery returns to this session).",
  "main.session.delivery.receivedDispatch":
    "Received a dispatched task from {role} — follow the task text and hand back a report when done.",
  "main.session.delivery.handbackFailed":
    "Delivery failed (from {sourceRoleId}): {detail} — not discarded; kept for retry (retried automatically at the next opportunity).",
  "main.session.delivery.handbackFailedShort":
    "Delivery failed (from {sourceRoleId}): {detail}",
  "main.session.delivery.dispatchFailed":
    "Dispatch delivery failed (target {target}): {detail} — **not discarded**; kept for retry (retried automatically at the next opportunity).",
  "main.session.delivery.systemFailed":
    "System message delivery failed (target {target}): {detail} — **not discarded**; kept for retry (retried automatically at the next opportunity).",
  "main.session.delivery.queuedFailed":
    "Queued message delivery failed (role {target}): {detail} — **not discarded**; kept for retry (retried automatically at the next opportunity).",
  "main.session.delivery.maybeProcessed":
    "It may already have been processed or its save status is unknown; not resent automatically. Check the history save status.",
  "main.session.delivery.retained":
    "The input has not been handed to the model and was not discarded; the same batch is kept for retry.",

  "main.interface.toggleInvalid": "Invalid switch request (requires {enabled:boolean}).",
  "main.interface.toggleNotBoolean": "enabled must be a boolean.",
  "main.interface.toggleUnknownField": "The switch request contains unknown fields.",
  "main.interface.teamPlanMissingTypeColumn":
    "The team plan role table is missing the “Type” column (must be new / changed / existing)",
  "main.interface.teamPlanNoSchemaV2":
    "The team plan does not declare teamPlanSchema: 2: validated for v1 compatibility (v2 fields such as modules/public contracts/test surface are not required; migrating the team plan to v2 is recommended)",
  "main.interface.teamPlanNoFrontmatter":
    "The team plan is missing frontmatter (must include flowId/version/riskTier/recommended)",
  "main.interface.teamPlanNoFlowId": "The team plan frontmatter is missing flowId",
  "main.interface.teamPlanNoRecommended":
    "The team plan lacks a unique machine-readable recommendation set (a recommended inline array or a “Recommended:” line; empty/duplicate/ambiguous sets are not accepted)",
  "main.interface.verifierFinished":
    "QA / acceptance review finished (flowId={flowId}); report at {report} (attachments under docs/verification/) and {governance}; the acceptance card/customer decision continues in the app (this line is not an acceptance conclusion or customer approval).",
  "main.interface.acceptanceCloseFailed":
    "Acceptance passed but flow closing failed (flow {flowId}): {detail}; no QA dispatched, the flow remains pending closure (check the flow YAML).",
  "main.interface.acceptanceClosed":
    "Acceptance passed (judge delegation or manual customer approval, per the ledger's customer.decision); flow {flowId} is closed (the acceptance step remains marked done).",
  "main.interface.deliveredStepsHeader":
    "Flow {flowId}: the following steps are delivered, awaiting Operations verification:",
  "main.interface.deliveredStepLine":
    "- Step {stepId} is delivered (owner={owner}); verify the ledger/artifact evidence, then mark it done with removedFlowStepUpdate or return it for rework; do not write the flow YAML directly.",
  "main.interface.deliveredVerificationNote":
    "Verification requirements: check ledger and artifact evidence before updating step status; return for rework when done conditions are not met; do not write the flow YAML directly with write_file.",
  "main.interface.deliveredWaitNote":
    "Flow {flowId}: steps {steps} are delivered, awaiting Operations verification (verification task dispatched).",
  "main.interface.criteriaMissing":
    "Pre-implementation acceptance criteria missing or empty ({path}); acceptance decision not dispatched",
  "main.interface.changePackageMissing":
    "Change package missing ({path}); acceptance decision not dispatched",
  "main.interface.changePackageNoRisk":
    "Change package is missing riskTier (T0–T3): {path}; acceptance decision not dispatched",
  "main.interface.flowValidationFailed": "Flow state YAML validation failed: {detail}",
  "main.interface.advanceOpenFailed":
    "Closing advance failed: could not open the QA session: {detail}; no automatic retry.",
  "main.interface.advanceSendFailed":
    "Closing advance failed: sending the acceptance task to QA failed: {detail}; no automatic retry.",
  "main.interface.piBusy":
    "Pi's previous turn is still running; the new configuration applies after it ends. Messages can keep queueing.",
  "main.interface.readFileNotFound": "File not found",
  "main.interface.readFileFailed": "Read failed: {detail}",
  "main.interface.teamPlanMissingUnreadable":
    "The team plan is missing or unreadable (the ledger appointment is bound to it); have Operations rewrite the plan before validating again",
  "main.interface.teamPlanMissingLegacy":
    "Team plan missing: only the minimum structural checks are performed for legacy flows (migrating to the removedTeamPlan / role-cards flow is recommended)",
  "main.interface.teamPlanRoleMissing":
    "The team plan is missing a role row for recommended/appointed role {roleId}",
  "main.interface.teamPlanRoleTypeInvalid":
    "The team plan role {roleId} has a missing or unrecognized type (must be new / changed / existing)",
  "main.interface.teamPlanRoleFieldEmpty":
    "The team plan role {roleId} has an empty “{label}” (plan lacks detail)",
  "main.interface.teamPlanFlowMismatch":
    'frontmatter flowId="{planFlowId}" does not match flow {flowId}',
  "main.interface.cardEmpty": "File is empty (role card body required)",
  "main.interface.cardNoHeading":
    "Missing Markdown heading (at least one line starting with #)",
  "main.interface.cardMissingSection":
    "Missing the “{label}” section or equivalent content (item 5 is required)",
  "main.interface.boundaryEmpty": "File is empty (boundary YAML with role + entries required)",
  "main.interface.boundaryParseFailed": "Boundary YAML parse failed: {detail}",
  "main.interface.boundaryNoEntries":
    "entries is empty (Section 1 needs at least one entry)",
  "main.interface.boundaryRoleMismatch":
    "Top-level role does not match the directory id (YAML role={declared}, directory={roleId})",
  "main.interface.boundaryDeclaredMissing": "not provided",
  "main.interface.boundaryMissingRootDocs":
    "entries is missing the role root work-document entry {path} (item 5 is required)",
  "main.interface.boundaryOnlyRootDocs":
    "entries only contains role root work-document entries; no actual writeset entries from the team plan were found (check the plan writeset)",
  "main.interface.directorySpecMissing":
    "The authorized directory “{path}” for team plan role {roleId} has no directory-spec row (plan issue: ask Operations to add the directory spec)",
  "main.interface.moduleImplMissing":
    "Team plan module “{module}” has no implementation directory, so wider boundary parts cannot be checked (plan issue: ask Operations to add implementation directories)",
  "main.interface.authorizedDirNotCoveredExisting":
    "Authorized directory “{path}” is not covered by boundary.yaml entries (existing: warning only, not blocking; migration note: add the directory entry at the next substantive change)",
  "main.interface.authorizedDirNotCovered":
    "Authorized directory “{path}” is not covered by boundary.yaml entries (People Ops: add the directory to Section 1 per the team plan; if the plan directory itself is wrong, report it to Operations for correction)",
  "main.interface.precisePathNotCoveredExisting":
    "Precise write path “{path}” from the plan is not covered by boundary.yaml entries (existing: warning only, not blocking; migration note: add it at the next substantive change)",
  "main.interface.precisePathNotCovered":
    "Precise write path “{path}” from the plan is not covered by boundary.yaml entries (People Ops: add the file to Section 1 per the team plan; if the plan is wrong, report it to Operations for correction)",
  "main.interface.boundaryDirWider":
    "boundary.yaml directory entry “{path}” {wider} (new role boundary directories must match the plan's authorized directories, neither wider nor narrower; People Ops narrows the boundary or reports it to Operations for plan correction)",
  "main.interface.boundaryDirWiderWord": "is wider than the authorized directory",
  "main.interface.boundaryDirNotInPlan": "is not in the authorized directory set",
  "main.interface.boundaryMissingAuthorizedDir":
    "boundary.yaml is missing a directory entry for authorized directory “{path}” (new role boundary directories must match the plan's authorized directories, neither wider nor narrower; People Ops adds the entry)",
  "main.interface.boundaryDirWiderExisting":
    "boundary.yaml directory entry “{path}” is wider than the authorized directory (existing: warning only, not blocking; migration note: narrow/migrate per v3 at the next substantive change{extra})",
  "main.interface.boundaryDirWiderExistingExtra":
    "; and it is not inside the role's module implementation directories, so readiness must review it against existing duties",
  "main.interface.boundaryDirWiderChanged":
    "boundary.yaml directory entry “{path}” is wider than the authorized directory and outside the role's module implementation directories (changed: readiness reviews it against existing duties; not hard-rejected)",
  "main.interface.boundaryWiderMultiModule":
    "A wider boundary.yaml directory covers multiple module implementation directories ({modules}; multi-module expansion — readiness review)",
  "main.interface.writesetNotCoveredExisting":
    "Plan writeset “{path}” is not covered by boundary.yaml entries (existing: warning only, not blocking; add it at the next substantive change)",
  "main.interface.writesetNotCovered":
    "Plan writeset “{path}” is not covered by boundary.yaml entries (People Ops: add the path to Section 1 per the team plan; if the plan writeset itself is wrong, report it to Operations for correction)",
  "main.interface.docEmptyExisting": "File is empty (existing/legacy: warning only)",
  "main.interface.docEmpty": "File is empty (body required)",
  "main.interface.readErrorExistingSuffix": " (existing/legacy: warning only)",
  "main.interface.docNoHeadingExisting":
    "Missing Markdown heading (existing/legacy: warning only)",
  "main.interface.featureMapNoContent":
    "No function table/list rows and no declaration of having no directly responsible system functions",
  "main.interface.functionalDescriptionMissing":
    "Missing responsibilities/handoff/code locations or equivalent content",
  "main.interface.memoNoContinuation":
    "At least one YYYY-MM-DD continuation record is required",
  "main.interface.apiSpecMissing":
    "No interface/export/contract description and no not-applicable + non-empty reason",
  "main.interface.apiSpecNotApplicableNoReason":
    "api-spec.md is marked not-applicable but gives no non-empty reason",
  "main.interface.projectListWarning": "listProject warning: {warning}",
  "main.interface.writeValidationFailed":
    "Flow {flowId}: the role-card/write artifacts failed validation (the appointment step cannot continue; Operations was not dispatched for role-readiness and the step was not marked done).",
  "main.interface.specificProblems": "Specific problems:",
  "main.interface.warningsHeader": "Warnings (non-blocking, existing/legacy roles):",
  "main.interface.fixWriteCard":
    "Fix the files above, then **send a new appointment-write confirmation card** to finish writing (role-card.md must contain the item-5 required sections; boundary.yaml must be valid YAML with top-level role matching the directory id and entries covering the role root work documents and the actual writeset; complete the work documents per feature-map/functional-description/memo/api-spec, and write not-applicable + a non-empty reason when api-spec does not apply).",
  "main.interface.fixTeamPlanV3":
    "Fix/complete the team plan per v3 (frontmatter teamPlanSchema: 3 and non-empty directories; a non-empty implementation directory for every module; authorized directories/precise writesets in the role table; a 12-field directory-spec table; one unique owner per directory / no overlaps / sharing strategy; governance-critical paths authorized by exact files only), bump the version if needed, and resend the appointment card; the app re-validates after the fix.",
  "main.interface.fixTeamPlanLegacy":
    "Fix/complete the team plan (frontmatter flowId/version/riskTier/recommended; per-role type new/changed/existing, responsibility goals, capability requirements, unique writeset, dependencies), bump it to v2 if needed, and resend the appointment card; the app re-validates after the fix.",
  "main.interface.teamPlanValidationFailed":
    "Flow {flowId}: the team plan failed structural validation (the appointment's card-writing step is paused; People Ops does not fix plans on its own, and the app did not dispatch role-readiness or mark the step done).",
  "main.interface.roleCardsStepMissing":
    "The flow is missing the step with id \"{stepId}\" (the team plan exists but the flow does not declare role-cards, so closure cannot complete; ask Operations to add the flow step).",
  "main.interface.crewBlocking": "People Ops fixes {count}",
  "main.interface.planBlocking": "Operations completes plan items {count}",
  "main.interface.writeBlockingSummary":
    "The write artifacts failed validation (flow {flowId}): {count} issues — routed {routed}; Operations was not dispatched for role-readiness and the appointment step was not marked done. First issue: {path}: {issue}",
  "main.interface.queueKind.handback": "Delivery",
  "main.interface.queueKind.dispatch": "Dispatch",
  "main.interface.queueKind.system": "System",
  "main.interface.queueKind.message": "Message",
  "main.interface.queueRecoveredLine":
    "- [{kind}] {summary} (role {roleId} · {runtime})",
  "main.interface.queueRecovered":
    "Recovered and redelivered {count} tasks from the previous run (resuming after app restart/crash; no customer cards, no steps marked done):\n{lines}",
  "main.interface.staleStepFact":
    "- Step {stepId} (owner: {owner}, status: {status})",
  "main.interface.staleSteps":
    "Flow {flowId}: {count} steps may have been lost due to an app restart/crash (the flow YAML marks them dispatched, but the owner has no session/queue/in-flight delivery):\n{facts}\nUse removedFlowGet to check the current revision; if needed, use removedFlowStepSupersede to create new steps and dispatch_task to redispatch; do not reuse dispatched stepIds.",
  "main.interface.saveProjectNotActive": "This project is not the current imported project.",
  "main.interface.missingProjectRoot": "Missing project root path.",
  "main.interface.pinCheckFailed": "Pin evidence check failed: {detail}",
  "main.runChange.noPinnedRun": "This project has no pinned run; run-change cannot start.",
  "main.runChange.multiplePinnedRuns": "Multiple pinned runs ({flows}); cannot tell which one to change. Close the extra runs first.",
  "main.runChange.requestFailed": "Cannot present the run-change card: {detail}",
  "main.interface.projectNotCurrent":
    "The project is not the current imported project; no files were written this time.",
  "main.interface.governanceModelInvalid":
    "governanceModel must be single or trio; no files were written this time.",
  "main.interface.confirmMissing":
    "Missing operator confirmation (confirm:true); no files were written this time.",
  "main.interface.previewDigestInvalid":
    "Missing a valid preview digest (previewDigest must be 64 hex characters); no files were written this time.",
  "main.interface.sessionRequestInvalid":
    "Session requests must specify the project, role, and runtime.",
  "main.interface.imageNotSent":
    "Image not sent ({detail}) — this message was not sent; remove the image and retry.",
  "main.interface.imageNotSentUnsupported":
    "Image not sent (the content is not a supported image — the real format is not among {mimes}; file extensions/declared types do not count). This message was not sent; remove the image and retry.",
  "main.interface.autoAdvanceFailed": "Automatic advance failed: {detail}",
  "main.interface.autoAdvanceStalled": "Automatic advance stalled: {detail}",
  "main.interface.dispatchNoProjectRoot": "Missing project root; cannot dispatch in the background",
  "main.interface.dispatchNoRuntime": "Missing runtime; cannot dispatch in the background",
  "main.interface.openSessionFailed": "Could not open the {label} session: {detail}",
  "main.interface.sendTaskFailed": "Sending the task to {label} failed: {detail}",
  "main.interface.missingFlowIdWrite":
    "Missing flow information (flowId); card-writing task not dispatched",
  "main.interface.appointmentNotApproved":
    "The latest appointment decision in the ledger is {decision} (not approved by the customer); card-writing task not dispatched",
  "main.interface.missingAppointmentList":
    "Missing appointment list; card-writing task not dispatched",
  "main.interface.teamPlanMissingNoRoles":
    "Missing team plan/appointment list; card-writing task not dispatched",
  "main.interface.teamPlanMissingBoundHint": " (appointment ledger bound to {plan})",
  "main.interface.teamPlanMissingBound":
    "Flow {flowId}: team plan missing (docs/scheduling/{flowId}-team-vN.md){bound}; People Ops card-writing not dispatched and the flow did not advance. Have Operations write the team plan first.",
  "main.interface.teamPlanMissingShort":
    "Team plan missing{bound}; People Ops card-writing not dispatched (no guessing plans, no unilateral scope expansion)",
  "main.interface.appointmentVsPlanMismatch":
    "The customer's actual appointment list ({appointed}) differs from the team plan's recommended set ({recommended}); have Operations revise the team plan to {version} to reflect the actual appointment (People Ops writes cards only for the actual list).",
  "main.interface.missingFlowOrList":
    "Missing flow information (flowId/appointment list); automatic dispatch not performed",
  "main.interface.missingFlowIdNomination":
    "Missing flow information (flowId); nomination task not dispatched",
  "main.interface.flowYamlTimeout":
    "Operations did not finish within the time limit; flow state YAML {path} is unconfirmed; nomination task not dispatched",
  "main.interface.flowYamlMissing":
    "Operations did not write flow state YAML {path}; nomination task not dispatched (a same-named human-readable .md does not count as written state)",
  "main.interface.flowYamlInvalid":
    "Flow state YAML validation failed ({path}): {detail}; nomination task not dispatched",
  "main.interface.flowYamlUnreadable":
    "Flow state YAML {path} is unreadable: {detail}; nomination task not dispatched",
  "main.interface.missingFlowInfoNomination":
    "Missing flow information; nomination task not dispatched",
  "main.interface.openCrewFailed": "Could not open the People Ops session: {detail}",
  "main.interface.sendNominationFailed": "Sending the nomination task to People Ops failed: {detail}",
  "main.interface.linkScheme": "Only http/https links can be opened.",
  "main.interface.linkTooLong": "The link is too long and was rejected.",
  "main.interface.externalOpenUnwired": "External opening not wired (fail-closed).",
  "main.interface.pickImageUnwired": "Image picking not wired (fail-closed).",
  "main.interface.readImageFailed": "Could not read the image: {detail}",
  "main.interface.imageUnsupported":
    "The content is not a supported image (the real format is not among {mimes}) — file extension does not count.",
  "main.interface.imageUnsupportedShort":
    "The content is not a supported image (the real format is not among {mimes}).",

  "main.governance.acceptanceAdvance":
    "Flow {flowId}: all steps are complete; acceptance review was dispatched to QA automatically (working)",
  "main.governance.acceptanceBlocked":
    "Automatic acceptance not dispatched: flow {flowId} did not pass the closing gate. Reason: {issue}. {advice}",
  "main.governance.acceptanceBlockedTerminal":
    "No action needed: the flow is already closed; the app will not dispatch acceptance review again.",
  "main.governance.acceptanceBlockedAdvice":
    "Suggestion: if old steps were replaced by a retake, mark the corresponding aborted/failed steps as superseded (or cancelled) in the flow state file {path}; or dispatch a new task with a new stepId and update the status and evidence in the flow state file. The next event re-checks automatically after the fix; the app does not rewrite the flow state file and does not automatically dispatch QA.",
  "main.governance.nominationDispatched":
    "Nomination task dispatched to People Ops (working)",
  "main.governance.roleCardDispatched":
    "Card-writing task dispatched to People Ops (working)",
  "main.governance.flowTaskDispatched":
    "Flow task dispatched to Operations (working)",
  "main.governance.flowYamlAndNomination":
    "Flow state YAML written; nomination task dispatched to People Ops (working)",
  "main.governance.roleReadinessDispatched":
    "Card structure validation passed; role-readiness review dispatched to Operations (working)",
  "main.governance.criteriaDispatched":
    "Flow {flowId}: pre-implementation criteria-writing task dispatched to QA (working)",
  "main.governance.nominationAlreadyDone":
    "Nomination already complete; not dispatched again. Operations has been asked to continue with the next step.",

  "main.governance.acceptanceReworkRoutedCustomer":
    "Flow {flowId}: the customer rejected the acceptance result; the app routed the rework to Operations (Operations) under the routing rules.",
  "main.governance.acceptanceReworkRoutedAutomatic":
    "Flow {flowId}: the automatic decision did not pass or did not complete (judge proxy approval / automatic return); the app routed the rework to Operations (Operations) under the routing rules.",
  "main.governance.acceptanceReworkPending":
    "Flow {flowId}: rework routing is not complete yet (waiting to send or waiting for the next event to retry); the app is not dispatching acceptance review for now and will not notify repeatedly.",
  "main.governance.acceptanceReworkReportIncomplete":
    "Flow {flowId}: the acceptance report has no parseable removedAcceptanceRework/v1 structured rework section ({detail}); the app passed report path {reportPath} and the parse error to Operations (Operations) for manual rework; no rework items were generated and no flow steps were created.",
  "main.governance.acceptanceReworkFailed":
    "Flow {flowId}: rework routing failed ({detail}); the app does not claim delivery and will not dispatch acceptance review; the next event retries automatically after the issue is fixed.",
  "main.governance.acceptanceReworkAuditFailed":
    "Flow {flowId}: the rework task was routed, but writing the audit record failed ({detail}); the sent fact is not reversed, the app does not fabricate ledger entries; check the ledger and diagnostics.",

  // Gate review receipts and system lines (2026-10-26 removedRequestGateReview; design §5–§8/§12).
  // Placeholders: {flowId} flow id; {gateId} gate step id; {reportPath} gate report path;
  // {detail} bounded diagnostic/missing-item note; {severity} failure severity summary (blocker/major).
  // A gate review is not an acceptance pass and not customer approval; gate decisions never write
  // customer.decision or enter acceptance triage. A gate fail must rest on a blocker/major; a fail
  // with only minor/nit items is returned to Proof as structurally invalid and triggers no rework.
  "main.gateReview.dispatched":
    "Flow {flowId}: gate {gateId} review submitted to QA (working); this is not an acceptance pass and not customer approval.",
  "main.gateReview.alreadyDispatched":
    "Flow {flowId}: gate {gateId} review was already submitted (in flight or passed); not dispatched again. Check the gate step status with removedFlowGet.",
  "main.gateReview.gateNotFound":
    "Flow {flowId}: gate {gateId} not found (the step does not exist or is not a gate); check the flow YAML and submit again.",
  "main.gateReview.criteriaMissing":
    "Flow {flowId}: the acceptance criteria have no gate review section for {gateId}; have QA add it to the latest criteria and submit again (Operations does not write docs/acceptance/).",
  "main.gateReview.flowIncomplete":
    "Flow {flowId}: gate {gateId} prerequisites or evidence are incomplete ({detail}); complete them and submit again — do not submit early or use submission to stand in for missing steps.",
  "main.gateReview.flowBusy":
    "The flow still has in-flight deliveries, runs, or handbacks, so the gate is not dispatched yet; this is a retryable state, not a failure or a gate failure — retry after the in-flight work finishes.",
  "main.gateReview.unavailable":
    "Flow {flowId}: the gate {gateId} review channel is unavailable ({detail}); it may already have been dispatched — check with removedFlowGet. The app does not claim dispatch and never decides a pass on its own.",
  "main.gateReview.rejected":
    "Flow {flowId}: the gate {gateId} review request was rejected ({detail}); fix the cause and resubmit instead of retrying unchanged.",
  "main.gateReview.passNote":
    "Flow {flowId}: gate {gateId} passed (report {reportPath}) and was handed off to the convener (delivery results are reported separately); downstream work may continue, and final customer acceptance is still required.",
  "main.gateReview.failNote":
    "Flow {flowId}: gate {gateId} did not pass ({severity}; report {reportPath}); the gate stays pending, and review must be requested again after rework.",
  "main.gateReview.returnedToProof":
    "Flow {flowId}: the gate {gateId} report is missing or structurally invalid ({detail}); returned to QA with a correction request and the convener was informed — delivery results are reported separately; not passed and no rework routed.",
  // 2026-10-27 gate return/pass routing (design v3.2 §3.1/§3.2/§3.6, Q10 A): delivery-result keys.
  // {detail} = bounded recipient/error summary (no report body, credentials, or command text);
  // queued counts as delivered.
  "main.gateReview.returnedRouted":
    "Flow {flowId}: the gate {gateId} return notifications were delivered or queued (queued counts as delivered); the app did not pass the gate and routed no rework — it continues when a new report version appears or the convener requests again.",
  "main.gateReview.returnedRouteFailed":
    "Flow {flowId}: the gate {gateId} return notifications were not fully delivered ({detail}); the app does not claim notification, retries automatically later, and needs manual checking after the retry limit; not passed and no rework routed.",
  "main.gateReview.reportUnreadable":
    "Flow {flowId}: the gate {gateId} report exists but is currently unreadable ({reportPath}); QA was reminded to check readability and the convener was informed; the record stays dispatched (not returned, not passed).",
  "main.gateReview.reportUnreadableDeliveryFailed":
    "Flow {flowId}: the gate {gateId} report exists but is currently unreadable ({reportPath}); the reminder or notification was not fully delivered ({detail}); the record stays dispatched — the app retries later and manual checking is required after the retry limit.",
  "main.gateReview.passHandoffSent":
    "Flow {flowId}: gate {gateId} passed and the handoff was delivered or queued to the convener (queued counts as delivered); downstream dispatch remains with the convener — a gate pass is not final acceptance and not customer approval.",
  "main.gateReview.passHandoffFailed":
    "Flow {flowId}: gate {gateId} passed, but the handoff to the convener was not delivered ({detail}); the app does not claim handoff, retries automatically later, and needs manual checking after the retry limit; the general auto-advance can still fall back.",
  "main.gateReview.routingRecordUnusable":
    "Flow {flowId}: the routing record for gate {gateId} is corrupt and cannot be rebuilt ({detail}); the app stopped automatic notifications (fail-closed), does not claim delivery, and manual checking of the gate record and report is required.",
  "main.gateReview.nitOnly":
    "Flow {flowId}: the gate {gateId} fail contains only minor/nit items; a gate failure must rest on a blocker/major, so it was returned to QA as structurally invalid and no rework was triggered.",
  "main.gateReview.reportMissing":
    "Flow {flowId}: the gate {gateId} report is missing or unreadable ({reportPath}); the gate stays pending while waiting for QA to submit it — a timeout never counts as a pass.",
  "main.gateReview.reworkTask":
    "Gate rework task | {gateId}: fix the {severity} items in gate report {reportPath}; minor/nit items are non-blocking and optional follow-ups.",

  // Decision-card receipts and system lines (2026-10-26 customer rule; request_choice(cardKind="decision")).
  // Placeholders: {option} selected option label; {detail} bounded diagnostic/missing-item note.
  // A decision card is independent of proposal/appointment/acceptance, is not customer approval, and
  // triggers no gate or acceptance. The app audits the choice separately as decisionKind="material-choice"
  // (internal ledger vocabulary is not exposed in user-facing text). Judge delegation must be attributed
  // to the automatic agent, never presented as the customer in person. A missing unique recommended option
  // or an invalid card is fail-closed: no card is sent to the customer.
  "main.decisionCard.selectedRecommended":
    "Decision card: you selected the recommended option “{option}”; this material choice has been recorded as-is.",
  "main.decisionCard.selectedOther":
    "Decision card: you selected “{option}” (not the recommended option); this material choice has been recorded as-is.",
  "main.decisionCard.judgeSelectedRecommended":
    "Judge delegation · decision (automatic agent): recorded the single recommended option “{option}”; this is not a selection by the customer.",
  "main.decisionCard.notApproval":
    "A decision card is not acceptance and not customer approval, and does not constitute an acceptance/proposal/appointment decision: this choice is recorded only as a separate material-choice audit trail and triggers no gate or acceptance; final acceptance and customer approval still follow the existing path.",
  "main.decisionCard.noRecommended":
    "Decision card has no unique recommended option ({detail}); no card was sent to the customer (fail-closed). Fix and retry.",
  "main.decisionCard.invalid":
    "Decision card parameters are invalid ({detail}); no card was sent to the customer (fail-closed). Fix and retry.",

  "main.history.invalidRequest":
    "History requests must specify the project, role, and runtime.",
  "main.history.deliveryState": "Delivery history status",
  "main.history.deliveryMaybeStarted": "Delivery may have started",
  "main.history.legacyReadFailed": "Legacy history read failed.",
  "main.history.readOrProjectionFailed": "History read or safe projection failed.",
  "main.history.callTool": "Called tool {name}",
  "main.history.invalidSessionHeader":
    "The first line is not a valid session header (type!=session)",
  "main.history.emptySession": "The session file is empty or has no valid session header",
  "main.history.sessionReadFailed": "Session file read failed: {detail}",

  "main.composerImages.typeUnsupported":
    "Unsupported image type: {type} — only {mimes} are supported.",
  "main.composerImages.emptyContent": "Image content is empty or cannot be read.",
  "main.composerImages.tooLargeWithLimit":
    "Image too large ({size} > limit {max}) — compress it and try again.",
  "main.composerImages.dataMissing": "Image data is missing (empty).",
  "main.composerImages.notBase64": "Image data is not valid base64.",
  "main.composerImages.tooLarge": "Image too large (> {max}) — compress it and try again.",
  "main.composerImages.decodeFailed": "Image data decoding failed.",

  // view_image project image tool (customer requirement: roles can view project image evidence).
  // Delivery semantics (customer request 2026-10-27 "same-turn image fix"): same-turn tool-result
  // images are preferred — the image travels with this turn's tool result to the same model turn, so
  // the next model call can see and judge it; no queue entry or system line is produced. Engines
  // without same-turn support fall back to a next-user-prompt image attachment for the same role.
  // The per-engine policy is decided by the runtime core. Either way, never pretend to have seen an
  // image that was not delivered. Path/type/size are fail-closed; the tool is not registered when
  // the capability is not injected.
  "main.viewImage.sameTurn":
    "Read project image {path}; the image is attached to this turn's tool result (visible within the same turn), so you can view and judge it now. If your context does not include the image, state clearly that you have not seen it — do not pretend you have.",
  "main.viewImage.queued":
    "Read project image {path} and queued it: it will be provided as an image attachment with the next user prompt; you have not seen the image content this turn — do not pretend you have.",
  "main.viewImage.failed":
    "Failed to read or queue the project image ({detail}); no image was provided.",

  // Requirement change request receipts/tickets/system line/approval results (2026-10-26
  // request_requirement_change; customer requirement). Scenario: when a Draft proposal needs new
  // authorization/scope, it must not be written into the proposal card; the request and the
  // requirement-change approval card may be initiated by the Steward or the proposer role
  // (Rapporteur) — no other role may initiate them, and the initiator must not approve its own
  // request. Approval is completed on the decision card by the independent judge agent (with
  // “decide for me” enabled, defaulting to the unique recommended option) or by the customer when
  // it is not enabled. The Lead does not approve: it only executes the intent change after approval
  // and notifies Draft to revise. Placeholders: {flowId} flow id; {intentId} intent id;
  // {requestId} request ticket id; {detail} bounded diagnostic/missing-item note; {source}
  // approval source (judge delegation “decide for me”, or customer choice). A request is not
  // approval; proposal cards must not carry unconfirmed new authorization; never present a request
  // or approval result as the customer's own approval.
  "main.requirementChange.dispatched":
    "Flow {flowId}: requirement change request {requestId} (intent {intentId}) submitted for independent approval: the request may be initiated by Operations or the proposer role (Planner), and the approval card is presented automatically by the app through the initiator's session after a successful request — no other role may initiate them, and the initiator must not approve its own request; approval is completed on the decision card by the judge agent (with “decide for me” enabled, defaulting to the recommended option) or by the customer when it is not enabled; a request is not approval — Product does not approve and only executes the intent change after approval and notifies Planner to revise; proposal cards must not carry unconfirmed new authorization.",
  "main.requirementChange.alreadyDispatched":
    "Flow {flowId}: a pending requirement change request {requestId} already exists (intent {intentId}); not submitted again — wait for the independent approval result (the request may be initiated by Operations or the proposer role, and the approval card is presented automatically by the app through the initiator's session; the initiator must not self-approve).",
  "main.requirementChange.invalid":
    "Requirement change request parameters are invalid ({detail}); not submitted (fail-closed). Fix and retry.",
  "main.requirementChange.intentNotFound":
    "Flow {flowId}: intent {intentId} not found; the requirement change request was not submitted. Check and retry.",
  "main.requirementChange.flowNotFound":
    "Flow {flowId}: flow not found; the requirement change request was not submitted. Check and retry.",
  "main.requirementChange.unavailable":
    "Flow {flowId}: the requirement change request channel is unavailable ({detail}); it may already have been submitted — check. The app does not claim submission.",
  "main.requirementChange.rejected":
    "Flow {flowId}: the requirement change request submission was rejected ({detail}); it did not enter independent approval — fix the cause and resubmit instead of retrying unchanged.",
  "main.requirementChange.taskLabel":
    "[Requirement change request · independent approval pending]",
  "main.requirementChange.ticket":
    "Requirement change request {requestId} | flow {flowId} | intent {intentId} | pending independent approval (the request may be initiated by Operations or the proposer role, and the approval card is presented automatically by the app through the initiator's session; the initiator must not self-approve; a request is not approval): {detail}",
  "main.requirementChange.systemLine":
    "System·Requirement change · requirement change request {requestId} (flow {flowId} · intent {intentId}) submitted for independent approval: the request may be initiated by Operations or the proposer role (Planner), and the approval card is presented automatically by the app through the initiator's session after a successful request — no other role may initiate them, and the initiator must not self-approve; approval is completed on the decision card by the judge agent (decide-for-me → default recommendation) or by the customer when not enabled; a request is not approval — Product does not approve and only executes the intent change after approval and notifies Planner to revise; proposal cards must not carry unconfirmed new authorization.",
  "main.requirementChange.approved":
    "Flow {flowId}: requirement change request {requestId} (intent {intentId}) passed independent approval ({source}); Product does not approve and will execute the intent change within the approved scope and notify Planner to revise; proposal cards must not carry unapproved new authorization.",
  "main.requirementChange.approvalRejected":
    "Flow {flowId}: requirement change request {requestId} (intent {intentId}) did not pass independent approval ({detail}); Product does not approve and does not execute the intent change; a request is not approval — do not revise the proposal on that request; adjust per the approval feedback and submit again.",
  "main.requirementChange.leadExecuteTask":
    "Requirement change execution task | flow {flowId} | intent {intentId} | request {requestId}: independent approval passed ({source}); Product does not approve and only executes the intent change (docs/intents/**) within the approved scope and notifies Planner to revise; do not expand scope, do not put new authorization into proposal cards, and do not delete requirements to bypass gate 0.",

  "main.confirm.expiredTimeout": "Confirmation timed out; the old confirmation is no longer valid.",
  "main.confirm.expiredStopped":
    "This turn was stopped or the session was rebuilt; the old confirmation is no longer valid.",
  "main.recovery.expired":
    "This recovery confirmation has expired (app closed or session rebuilt) and was **not executed** — the built-in governance role may propose again.",
  "main.operator.channelUnavailable":
    "Operator confirmation channel is not configured (no presenter); execution denied (fail-closed)",
  "main.operator.timeoutRejected":
    "Operator confirmation timed out (>{ms}ms); execution denied (fail-closed)",
  "main.operator.channelErrorRejected":
    "Operator confirmation channel unavailable; execution denied (fail-closed): {detail}",
  "main.operator.rejected": "Operator denied execution",
  "main.operator.judgeTimeoutManual": "Judging timed out (>{ms}ms); switched to manual confirmation.",
  "main.operator.judgeAbortedManual":
    "This turn was aborted; the judge result does not apply (returned to the existing abort path).",
  "main.operator.judgeErrorManual": "Judging error: {detail}. Switched to manual confirmation.",
  "main.operator.manualDenyAdvice.narrowCommand":
    "Use a script written to disk or split the command, then retry.",
  "main.operator.manualDenyAdvice.narrowJudge":
    "Narrow the reviewed scope (use a script written to disk or split the command), then retry.",
  "main.operator.manualDenyAdvice.narrowRead":
    "Narrow the read scope or use a script written to disk, then retry.",
  "main.operator.manualDenyAdvice.aborted":
    "This turn was aborted and the command was not executed; initiate it again if it is still needed.",
  "main.operator.manualDenyAdvice.switchOff":
    "Turn off “Approve for me” and confirm manually.",
  "main.operator.manualDenyAdvice.retry":
    "Retry; if it keeps failing, turn off “Approve for me” and confirm manually.",
  "main.operator.manualDenyAdvice.retryCapped":
    "If truly necessary to proceed, call request_shell_escalation to request customer confirmation for this exact command (once per session); or turn off “Approve for me” and retry.",
  "main.operator.judgeResultDeliveryFailed":
    "Could not deliver the review result, so the judge conclusion cannot be shown in the chat; denied. {detail}.",
  "main.operator.judgeRowFailedManual":
    "The automatic agent finished judging, but the result cannot be shown in the chat; the rule decision is reference only and this card switched to your manual confirmation.",
  "main.operator.judgeIncompleteManual":
    "The automatic agent could not complete judging: {reason}. The rule decision is reference only; you confirm manually only when the automatic agent has not completed. Switched to your manual confirmation.",
  "main.operator.judgeReason.retryCapped":
    "Similar commands were rejected repeatedly; the retry cap was reached",
  "main.operator.judgeReason.contextMissing":
    "Missing the task context for the current turn",
  "main.operator.judgeReason.contextTooLarge": "The command or context is too large",
  "main.operator.judgeReason.modelManual": "The automatic agent reported it cannot judge",
  "main.operator.judgeReason.fallback": "Judging did not complete",
  "main.operator.judgeDeniedHead": "The automatic agent did not approve this command.",
  "main.operator.judgeExplainToCustomer": "Explain to the customer: {message}",
  "main.operator.judgeReasonLine": "Reason: {reason}",
  "main.operator.judgeAlternative": "Alternative ({kind}): {value}",
  "main.operator.judgeWayOut":
    "Way out: if truly necessary to proceed, call request_shell_escalation to request customer confirmation for this exact command (once per session); or turn off “Approve for me” and retry.",
  "main.operator.judgeWillRun": "It will run in the project: {word}",
  "main.operator.shellReview.title": "Governed shell review · operator confirmation (third gate a)",
  "main.operator.shellReview.intro": "This shell command must be **personally confirmed** by you before execution (the pm model review was unsure or unavailable, so it escalated to you).",
  "main.operator.shellReview.verify": "**Verify the exact command text below** before deciding; clicking “Approve” will really start a subprocess in the project to run it.",
  "main.operator.shellReview.escalationHeader": "── Escalation reason (why it came to you) ──",
  "main.operator.shellReview.argvEmpty": "(argv is empty)",
  "main.operator.shellReview.commandHeader": "── Original command (verbatim, unprocessed) ──",
  "main.operator.shellReview.argvHeader": "── Normalized argv (JSON-escaped; quotes are delimiters only) ──",
  "main.operator.shellReview.cwdHeader": "── Working directory (cwd) ──",
  "main.operator.shellReview.denyNote": "Clicking “Reject” or closing the dialog = no approval (nothing runs).",
  "main.operator.approvalTierLine":
    "{role} approval tier: {tier} — each one requires customer approval before execution; once approved it may bypass the ANS file write boundary (the command runs with the current OS user's permissions). Rejection/timeout/channel-unavailable = reject; default is reject, there is no “remember”, and nothing passes automatically.",
  "main.operator.review.risky":
    "Automatic review judged this command risky — per the governance rules, risky commands require your personal confirmation before execution.",
  "main.operator.review.timeout":
    "Automatic review timed out without a conclusion — fail-closed: handed to you for confirmation.",
  "main.operator.review.parse":
    "The automatic review conclusion cannot be parsed, so no clear opinion was formed — fail-closed: handed to you for confirmation.",
  "main.operator.review.error":
    "Automatic review failed without a conclusion — fail-closed: handed to you for confirmation.",
  "main.operator.review.unavailable":
    "Automatic review is currently unavailable (review session not connected) — fail-closed: handed to you for confirmation.",
  "main.operator.review.unsure":
    "Automatic review was unsure — fail-closed: handed to you for confirmation.",
  "main.operator.review.fallback":
    "The review could not produce a clear conclusion; fail-closed: handed to you for confirmation.",
  "main.operator.review.projectDependencyInstall":
    "Approve the application installing this work order's dependencies in isolation. Expand the details to review the versions, commands and output files.",
  "main.operator.expiredTimeout":
    "Operator confirmation timed out (>{ms}ms) and was not approved — the role may initiate it again.",
  "main.operator.expiredTimeoutNoMs":
    "Operator confirmation timed out and was not approved — the role may initiate it again.",
  "main.operator.expiredStopped":
    "This turn ended or was stopped, or the session was rebuilt; the old shell confirmation is no longer valid.",
  "main.operator.judgeTimeoutError":
    "Judging timed out ({ms}ms): no judge conclusion within the time limit.",
  "main.operator.confirmTimeoutError":
    "Operator confirmation timed out ({ms}ms): no operator choice within the time limit.",

  // ---- Customer escalation requests (request_shell_escalation receipts; plan 2026-10-31 §4.3/§7.3) ----
  "main.operator.escalation.appliedOnce":
    "The customer allowed this once: one time only — retry the exact same command (same cwd, same arguments); the grant is consumed after that call.",
  "main.operator.escalation.appliedSession":
    "The customer allowed this exact command for this session: with the same cwd and arguments it may run directly for the rest of this session; the grant ends when the session ends or the app restarts.",
  "main.operator.escalation.denied":
    "The customer rejected this request: no approval, the command was not executed; this session will not accept another request for the same command.",
  "main.operator.escalation.expired":
    "The escalation request timed out or the confirmation channel was unavailable; treated as not allowed (fail-closed) and the command was not executed; this session will not accept another request for the same command.",
  "main.operator.escalation.ineligible":
    "No applicable denial record: only an exact command that the judge actively denied (outside the hard-deny class) or one rejected with retry-capped can request customer confirmation.",
  "main.operator.escalation.pending":
    "An escalation request or shell confirmation card is already awaiting an answer; try again later (requests are not queued).",
  "main.operator.escalation.capped":
    "This role session has reached the escalation request limit; no further requests will be accepted.",
  "main.operator.escalation.invalid":
    "Invalid request: only an exact command with a recorded judge denial can be requested (run_shell entry; arguments must match the recorded denial).",

  "main.customerInput.judgeDecisionHead":
    "judge delegation · decision: accept proposal (accept)",
  "main.customerInput.judgeAcceptanceHead":
    "judge delegation · decision: acceptance passed (accept)",
  "main.customerInput.judgeAppointmentHead":
    "judge delegation · decision: appoint {ids}",
  "main.customerInput.judgeWriteHead":
    "judge delegation · approval: confirm writing {count} paths ({paths})",
  "main.customerInput.judgeWriteHeadZero":
    "judge delegation · approval: confirm writing 0 paths",
  "main.customerInput.judgeWriteHeadOverflow": {
    one: "judge delegation · approval: confirm writing {count} path ({paths}, etc.)",
    other: "judge delegation · approval: confirm writing {count} paths ({paths}, etc.)",
  },
  "main.customerInput.expiredQueued":
    "Queued decision was handled automatically (customer card was not presented)",
  "main.customerInput.deliveryFailed":
    "The customer interaction request could not reach the interface: {detail}",
  "main.customerInput.rowFailedManual":
    "Judging completed, but the result cannot be shown in the chat; switched to your manual confirmation.",
  "main.customerInput.judgeNotDelegated":
    "The automatic agent did not delegate ({label}): {reason}; switched to your manual confirmation.",
  "main.customerInput.rejectNotApproval": "Rejection applies only to the approval group",
  "main.customerInput.switchOff": "You turned off the corresponding switch",
  "main.customerInput.groupMismatch":
    "The judge result group does not match the card",
  "main.customerInput.notRecommended":
    "The judge conclusion does not match the card options",
  "main.customerInput.emitChannelMissing":
    "The judge result row channel is not configured",
  "main.customerInput.rowFailed": "The judge result cannot be shown in the chat",
  "main.customerInput.turnAborted":
    "This turn was aborted; the judge result does not apply.",
  "main.customerInput.judgeException": "Judging error: {detail}",
  "main.customerInput.judgeTimeout": "Judging timed out (>{ms})",
  "main.customerInput.parseFailed": "The judge result has an invalid shape",
  "main.customerInput.ledgerUnavailable":
    "{label} did not pass: {reason}{detail}. This automatic judgment did not pass/did not complete and was rejected; correct the cause above and submit the confirmation again.",
  "main.customerInput.ledgerUnavailableShort":
    "{label} did not pass: {reason}. This automatic judgment did not pass/did not complete and was rejected; correct the cause above and submit the confirmation again.",
  "main.customerInput.presenterMissing":
    "The customer interaction channel is not configured (no presenter); not approved (fail-closed)",
  "main.customerInput.noPendingRequest":
    "No pending interaction request (stopping a turn, rebuilding a session, or closing the app invalidates old requests)",
  "main.customerInput.missingDecision": "Missing decision content",
  "main.customerInput.choiceMismatch":
    "The decision does not match the request type (the request is choice)",
  "main.customerInput.confirmMustBeBoolean": "A confirm decision must be a boolean",
  "main.customerInput.customerDeclined": "Customer disagreed",
  "main.customerInput.confirmMismatch":
    "The decision does not match the request type (the request is confirm)",
  "main.customerInput.customerCancelled": "Customer cancelled",
  "main.customerInput.selectionMustBeArray":
    "The selection must be an array of strings",
  "main.customerInput.emptySelection":
    "No option selected (an empty selection is not accepted; use “Cancel” to reject)",
  "main.customerInput.selectionNotInRequest":
    "The option is not part of this request (rejected against the request snapshot)",
  "main.customerInput.singleChoiceOnly": "Single-choice questions accept only one option",
  "main.customerInput.unknownDecisionType": "Unknown decision type",
  "main.customerInput.reason.timeout": "Judging timed out",
  "main.customerInput.reason.aborted": "This turn was aborted",
  "main.customerInput.reason.unavailable": "Judge service unavailable",
  "main.customerInput.reason.unsupportedEngine":
    "The current engine does not support automatic judging",
  "main.customerInput.reason.parseFailed": "The judge result cannot be parsed",
  "main.customerInput.reason.artifactMissing": "Required artifact evidence is missing",
  "main.customerInput.reason.artifactNotRead":
    "Judging did not read the required project files",
  "main.customerInput.reason.pathOutsideBoundary":
    "A write path is outside the allowed scope",
  "main.customerInput.reason.pathUnverified":
    "Write paths cannot be verified one by one",
  "main.customerInput.reason.notRecommended":
    "The candidate does not match the recommendation/options",
  "main.customerInput.reason.insufficientEvidence": "Insufficient evidence",
  "main.customerInput.reason.ledgerUnavailable": "Governance facts are unreadable",
  "main.customerInput.reason.groupMismatch":
    "The judge result does not match the card group",
  "main.customerInput.reason.budget": "The read budget is exhausted",
  "main.customerInput.reason.readTruncated": "The read content was truncated",
  "main.customerInput.reason.contextMissing":
    "Missing the context required for judging",
  "main.customerInput.reason.fallback":
    "Judging did not produce a delegable conclusion",
  "main.customerInput.rework.head":
    "{label} rejected: {reason}. This automatic judgment did not pass/did not complete and was rejected; correct the cause above and submit the confirmation again.",
  "main.customerInput.autoApprovalLabel": "Auto-approval",
  "main.customerInput.autoDecisionLabel": "Auto-decision",
  "main.customerInput.chief.deciding": "The chief is reviewing the materials and deciding. No result has been submitted yet.",
  "main.customerInput.chief.contextUnavailable": "The context or evidence needed by the chief is unavailable. Turn off “Decide for me” to take over, or have the original requester supply the missing materials and resubmit. No approval was granted.",
  "main.customerInput.chief.noValidDecision": "The chief did not submit a valid decision. No approval was granted. Turn off “Decide for me” to take over, or have the original requester supply the missing materials and resubmit.",
  "main.customerInput.chief.revisionRequested": "The chief requested revisions. The original request was returned without approval. The originating role must supply the missing materials and resubmit. Returning a request does not cancel its task.",
  "main.customerInput.chief.modeChanged": "The decision mode changed. Unsubmitted chief decisions were withdrawn; decisions already applied remain in effect. Cancelling a card does not cancel its task.",
  "main.customerInput.chief.manualTakeoverRequired": "The chief is handling this request. Turn off “Decide for me” before answering it yourself.",
  // Write pre-authorization system lines (write-preauthorization.ts; customer rule of 2026-10-25).
  "main.customerInput.writePreauthorization.accepted":
    "Boundary write pre-authorized; allowed: {paths}",
  "main.customerInput.writePreauthorization.rejected":
    "System pre-authorization rejected: {paths} (outside the role boundary; no customer card, no judge call)",
  "main.customerInput.writePreauthorization.reason.boundary":
    "Target path is outside the role's writable boundary",
  "main.customerInput.writePreauthorization.reason.unresolved":
    "Declared path cannot be resolved",
  "main.customerInput.writePreauthorization.reason.mixed":
    "Request contains out-of-boundary paths; rejected as a whole",
  "main.customerInput.writePreauthorization.noPaths":
    "Write confirmation has no resolvable declared paths",
  "main.judgeReason.readDeniedPrefix": "Judge read denied: ",
  "main.judgeReason.readDeniedDetail": "Read denied: ",
  "main.judgeReason.readDeniedFallback":
    "A required project file could not be read (no specific path recorded)",
  "main.judgeReason.readDeniedTail": "; switched to manual confirmation.",
  // ---- Plan escalation report (customer-approved 2026-11-05; convener submits, customer decides, app only reports truthfully) ----
  "main.planEscalation.notAnswered": "Plan escalation card ({flowId}) received no customer decision ({reason}); everything stays as it was and nothing was changed.",
  "main.planEscalation.blockedPrompt": "Flow {flowId} reported blocked: {summary}. Decide for yourself whether to call report_plan_escalation (category: scheme/environment/authority/evidence) to send a plan-escalation report card to the customer, or to keep investigating / redispatch; the app will not send a card on its own or decide for you or the customer.",
  "main.planEscalation.revisePrompt": "The customer chose \"Revise plan / acceptance requirements\" on the plan-escalation card ({requestId}, flow {flowId}). Rework the plan per that decision and take it through confirmation again; do not change requirements or acceptance criteria on your own.",
  "main.planEscalation.result.revise": "Customer decision ({flowId}): revise plan / acceptance requirements — the planner has been asked to rework the plan.",
  "main.planEscalation.result.environment": "Customer decision ({flowId}): customer provides the environment — waiting for the customer to provide it.",
  "main.planEscalation.result.continue": "Customer decision ({flowId}): keep investigating — continue with the current plan.",
  "main.planEscalation.result.stop": "Customer decision ({flowId}): stop this work — no automatic continuation.",
  "main.planEscalation.result.unknown": "Customer decision ({flowId}): {selected} (unrecognized option; nothing was changed on its basis).",

  "main.runtimeConfig.readFileFailed": "Could not read the runtime configuration file.",
  "main.runtimeConfig.invalidUrl": "Invalid URL format",
  "main.runtimeConfig.demoNoConfig": "The demo runtime needs no configuration.",
  "main.runtimeConfig.settingsMustBeObject": "Settings must be a key-value object.",
  "main.runtimeConfig.valueMustBeString": "Setting values must be strings.",
  "main.runtimeConfig.urlCredentials":
    "The API base URL must be an http/https URL without username or password.",
  "main.runtimeConfig.invalidApiUrl": "Invalid API base URL.",
  "main.runtimeConfig.choiceInvalid":
    "Invalid value for {label}: only {accepted} is accepted (or leave empty to keep the platform default).",
  "main.runtimeConfig.integerInvalid": "{label} must be a{bound} positive integer.",
  "main.runtimeConfig.integerBound": " value ≥ {min}",
  "main.runtimeConfig.notSaved":
    "Runtime configuration was not saved; cannot write the configuration file.",
  "main.project.governanceInvalid":
    "Governance record unavailable (.ans/project.json is unparseable or structurally invalid)",
  "main.project.governanceUnaccepted":
    "Governance record not accepted (accepted is not true)",
  "main.project.governancePathEmpty":
    "Governance record is missing the governance boundary path (governanceBoundary.path is empty)",
  "main.project.pinCheckFailed": "Pin evidence check failed",
  "main.project.pinMissing": "The governance record provides no verifiable pins",
  "main.runtimeResolution.noRuntime":
    "Could not determine the project engine; select an engine first. This automatic acceptance dispatch was skipped (no loop retries).",
  "main.runtimeResolution.invalidParams": "Invalid persistence parameters.",
  "main.runtimeResolution.persistFailed":
    "The engine selection could not be written to the persistence file.",
  "main.watchdog.signal.turnDeadline": "Turn deadline check",
  "main.watchdog.signal.queueStuck": "Delivery queue backlog",
  "main.watchdog.signal.cmdTimeout": "Command timeout",
  "main.watchdog.signal.repeatFail": "Repeated failures",
  "main.watchdog.durationSeconds": "{seconds} s",
  "main.watchdog.durationMinutesSeconds": "{minutes} min {seconds} s",
  "main.watchdog.durationHours": "{hours} h",
  "main.watchdog.kind.handback": "Delivery",
  "main.watchdog.kind.dispatch": "Dispatch",
  "main.watchdog.kind.system": "System",
  "main.watchdog.action.redeliver": "Redeliver task",
  "main.watchdog.recoveryNote": "System·Recovery · {action} · role {roleId} · {executed}",
  "main.watchdog.stormGuard": "System·Watchdog · storm guard · {count} suppressed",
  "main.watchdog.recoverySignal":
    "System·Watchdog · watchdog recovery · {signal} · role {roleId}",
  "main.watchdog.turnAbortedText":
    "{prefix} turn aborted automatically: role “{roleId}” consumed {elapsed} this turn (explicitly configured auto-abort limit {limit}). Auto-abort ≠ customer approval: this is the watchdog stopping the turn according to the “Decide for me / Approve for me” switches; it stops only this turn and does not represent per-item customer approval. After the turn settles, queued deliveries/dispatches continue in the existing order.",
  "main.watchdog.turnAbortedSummary":
    "System·Watchdog · turn auto-aborted · role {roleId}",
  "main.watchdog.signalSummary": "System·Watchdog · {signal} · role {roleId}",
  "main.watchdog.queueStuckSummary":
    "System·Watchdog · {signal} · role {roleId} (depth {depth})",
  "main.watchdog.repeatFailSummary":
    "System·Watchdog · {signal} · role {roleId} ({count} times)",
  "main.watchdog.turnDeadlineElapsedAbort":
    "This turn has consumed about {elapsed} (watchdog check limit {timeoutMs}ms; at the limit it only checks; explicitly configured auto-abort limit {limit}, the watchdog aborts automatically at the limit when the switch is on)",
  "main.watchdog.turnDeadlineElapsedNoAbort":
    "This turn has consumed about {elapsed} (watchdog check limit {timeoutMs}ms; at the limit it only checks and does not abort; no watchdog auto-abort configured)",
  "main.watchdog.turnDeadlineAdvice":
    "Use role_status / session_tail to check whether the role is stuck; if it is still progressing, take no action; if stuck, use propose_recovery (the desktop executes it automatically when the switch is on; when off it still requires customer confirmation before the app executes)",
  "main.watchdog.turnDeadlineLastResort":
    "Whole-turn last resort {text} (runtime hard limit, not watchdog auto-abort)",
  "main.watchdog.turnDeadlineStarted": "This turn started at {time} and is still running",
  "main.watchdog.turnDeadlinePendingCard":
    "This signal is not triggered while the role has a pending confirmation card (correct waiting is not reported)",
  "main.watchdog.queueStuckHead":
    "Queue head has waited {age} (queue depth {depth})",
  "main.watchdog.queueStuckItem": "- [{kind}] from {source}: {summary} (enqueued {time})",
  "main.watchdog.repeatFailWindow":
    "{count} turns ended as failed/timed_out within the last {minutes} min",
  "main.watchdog.repeatFailLast": "Most recent {detail}",
  "main.watchdog.repeatFailUnknown": "(unknown)",
  "main.watchdog.cmdTimeoutTimedOut":
    "{time} (structured fact display.process.timedOut=true — F-1 already terminated the command automatically; the turn continues)",
  "main.watchdog.cmdTimeoutNote":
    "The original command and output are in this role's session stream; this alert contains no command text",
  "main.watchdog.systemSource": "(system)",
  // ---- Batch B (2026-10-28): task cards / work results / role log / patrol ----
  "main.watchdog.signal.logSilence": "role log silence",
  "main.watchdog.patrolSummary": "System·Patrol · {count} role(s) on duty",
  "main.watchdog.patrolSkipped": "System·Patrol · skipped {count} consecutive time(s) (previous round unsettled)",
  "ui.task.title": "Task",
  "ui.decisionDialog.title": "Customer decision",
  "ui.decisionDialog.panelTitle": "Decisions / approvals",
  "ui.decisionDialog.source": "Source",
  "ui.decisionDialog.sourceRole": "Source: {role}",
  "ui.decisionDialog.risk": "Risk",
  "ui.decisionDialog.highRisk": "High-risk item; verify the source and impact before confirming.",
  "ui.decisionDialog.pendingMore": "{count} more pending",
  "ui.decisionDialog.later": "Decide later",
  "ui.decisionDialog.closeLater": "Close (decide later)",
  "ui.decisionDialog.confirm": "Confirm",
  "ui.decisionDialog.reject": "Reject",
  "ui.decisionDialog.submit": "Submit selection",
  "ui.decisionDialog.selectOne": "Select one item.",
  "ui.decisionDialog.selectMany": "Select at least one item.",
  "ui.decisionDialog.secondConfirm": "Confirm execution again",
  "ui.decisionDialog.secondConfirmHint": "This action is irreversible; please confirm again.",
  "ui.decisionDialog.empty": "No pending customer decisions.",
  "ui.decisionDialog.todo": "To do",
  "ui.decisionDialog.history": "History",
  "ui.decisionDialog.all": "All",
  "ui.decisionDialog.search": "Search title or source",
  "ui.decisionDialog.open": "Open",
  "ui.decisionDialog.statusPending": "Pending",
  "ui.decisionDialog.statusDeferred": "Deferred",
  "ui.decisionDialog.statusQueued": "Queued",
  "ui.decisionDialog.switchHint": "Use “Decide for me” for work, delivery, and project decisions. Use “Approve for me” for command approvals.",
  "ui.decisionDialog.statusDecided": "Decided",
  "ui.decisionDialog.statusExpired": "Expired",
  "ui.decisionDialog.judge": "Judge auto-decision",
  "ui.decisionDialog.result": "Result",
  "ui.decisionDialog.titleFallback": "Customer decision",
  "ui.decisionDialog.aria": "Customer decision dialog: {title}, source {role}",
  "ui.decisionDialog.optionsAria": "Options",
  "ui.decisionDialog.queueAria": "Pending decision list",
  "ui.decisionDialog.noOptions": "This card has no selectable options and cannot be answered.",
  "ui.decisionDialog.loading": "Content is loading; submission is disabled.",
  "ui.decisionDialog.panelEntry": "Decisions",
  "ui.decisionDialog.destructive": "Destructive or irreversible action",
  "ui.decisionDialog.acceptanceKind": "Independent acceptance decision",
  "ui.decisionDialog.acceptanceReportTitle": "Acceptance report",
  "ui.decisionDialog.acceptanceReportFallback": "The acceptance report text could not be read; the card preview remains visible.",
  "ui.decisionDialog.acceptanceReportMissing": "No acceptance report text is available.",
  "ui.decisionDialog.acceptanceReportTruncated": "The report text exceeds the display budget and is truncated.",
  "ui.decisionDialog.acceptancePreviewLabel": "Card preview",
  "ui.decisionDialog.reportPath": "Report path: {path}",
  "ui.taskCenter.title": "Tasks and logs",
  "ui.taskCenter.tasks": "Tasks",
  "ui.taskCenter.logs": "Run logs",
  "ui.taskCenter.empty": "No tasks.",
  "ui.taskCenter.refresh": "Refresh",
  "ui.taskCenter.closeTask": "Close task",
  "ui.taskCenter.accept": "Accept",
  "ui.taskCenter.rework": "Rework",
  "ui.taskCenter.reject": "Reject",
  "ui.taskCenter.terminate": "Terminate",
  "ui.taskCenter.redispatch": "Safe redispatch",
  "ui.taskCenter.logEmpty": "No run log yet.",
  "ui.taskCenter.logUnavailable": "Log unavailable: {detail}",
  "ui.taskCenter.lastLog": "Last log: {time}",
  "ui.taskCenter.action": "Latest action: {action}",
  "ui.taskCenter.confirmClose": "Close this task?",
  "ui.taskCenter.confirmTerminate": "Terminate the current turn of this role?",
  "ui.taskCenter.panelEntry": "Tasks",
  "ui.taskCenter.unclosed": "{count} unclosed",
  "ui.taskCenter.taskAria": "Task {taskId}, status {status}",
  "ui.directDelivery.title": "Project delivery",
  "ui.directDelivery.empty": "Send a request to Planning to start a delivery.",
  "ui.directDelivery.unavailable": "Project delivery is unavailable.",
  "ui.directDelivery.activityLabel": "Project activity",
  "ui.directDelivery.activityReceived": "Request received.",
  "ui.directDelivery.activityPlanningStarted": "Planning started drafting the execution contract.",
  "ui.directDelivery.activityPlanningCompleted": "Planning submitted the execution contract.",
  "ui.directDelivery.activityWorkerAssigned": "Execution assigned a work order to {role}.",
  "ui.directDelivery.activityWorkerReported": "{role} submitted a work report.",
  "ui.directDelivery.activityVerificationStarted": "Independent verification started.",
  "ui.directDelivery.activityVerificationPassed": "Independent verification passed.",
  "ui.directDelivery.activityVerificationAttention": "Verification reported an issue that needs action.",
  "ui.directDelivery.activityContractApproval": "The execution contract is awaiting approval.",
  "ui.directDelivery.activityDeliveryApproval": "The result is awaiting delivery approval.",
  "ui.directDelivery.activityIssue": "This work order needs a decision.",
  "ui.directDelivery.activityDecisionCustomer": "The customer submitted a decision.",
  "ui.directDelivery.activityDecisionDelegated": "Planning made a delegated decision.",
  "ui.directDelivery.activityDelivered": "The result was written back to the project and delivered.",
  "ui.directDelivery.activityClosed": "This delivery was closed.",
  "ui.directDelivery.activityUnavailable": "Project activity could not refresh.",
  "ui.directDelivery.change.label": "Follow-up requests during execution",
  "ui.directDelivery.change.reviewing": "Follow-up recorded. Planning will review what to do with it.",
  "ui.directDelivery.change.clarifying": "Reply to Planning’s question below.",
  "ui.directDelivery.change.awaitingApproval": "The proposed change is awaiting approval.",
  "ui.directDelivery.change.applying": "The change was approved and is being linked to the original work order.",
  "ui.directDelivery.change.question": "Planning needs more information",
  "ui.directDelivery.change.reply": "Reply to Planning’s question…",
  "ui.directDelivery.change.publicationHeld": "Writing back the original plan is on hold.",
  "ui.directDelivery.change.originalOrder": "Original work order",
  "ui.directDelivery.change.affected": "Affected work items",
  "ui.directDelivery.change.retained": "Retained work items",
  "ui.directDelivery.change.openApproval": "Review change request",
  "ui.directDelivery.change.approval": "Approve the change during execution",
  "ui.directDelivery.workspace.executionOrders": "Execution work orders",
  "ui.directDelivery.workspace.verificationOrders": "Verification work orders",
  "ui.directDelivery.workspace.executionEmpty": "Work orders will appear here after approval to start.",
  "ui.directDelivery.workspace.verificationEmpty": "Verification work orders will appear here after Execution submits a candidate.",
  "ui.directDelivery.workspace.loading": "Reading project work orders…",
  "ui.directDelivery.workspace.unavailable": "Project work orders could not be read.",
  "ui.directDelivery.workspace.stale": "Could not refresh. Showing the last loaded records.",
  "ui.directDelivery.workspace.statusUnavailable": "Status unavailable",
  "ui.directDelivery.workspace.jobClosed": "Closed",
  "ui.directDelivery.workspace.workerReport": "Work report details",
  "ui.directDelivery.workspace.paths": "Related project files",
  "ui.directDelivery.workspace.report": "Independent verification report",
  "ui.directDelivery.workspace.verifiedCandidate": "Verified candidate",
  "ui.directDelivery.workspace.criterionPass": "Passed",
  "ui.directDelivery.workspace.criterionDefect": "Defect found",
  "ui.directDelivery.workspace.criterionMissing": "Missing evidence",
  "ui.directDelivery.workspace.acceptedMissing": "Accepted as unverified.",
  "ui.directDelivery.workspace.openDecision": "Review pending decision",
  "ui.directDelivery.workspace.openLogs": "View tasks and logs",
  "ui.directDelivery.submitting": "Recording request…",
  "ui.directDelivery.requirement": "Original request",
  "ui.directDelivery.queued": "Pending",
  "ui.directDelivery.active": "In progress",
  "ui.directDelivery.activeWorkers": { one: "{count} worker running", other: "{count} workers running" },
  "ui.directDelivery.done": "Complete",
  "ui.directDelivery.attention": "Needs attention",
  "ui.directDelivery.contract": "Approve work",
  "ui.directDelivery.delivery": "Approve delivery",
  "ui.directDelivery.issue": "Decision needed",
  "ui.directDelivery.detail": "Additional details",
  "ui.directDelivery.confirm": "Submit decision",
  "ui.directDelivery.latestDecision": "Latest decision",
  "ui.directDelivery.decisionSource.delegated": "Delegated to Planning",
  "ui.directDelivery.decisionSource.customer": "Customer decision",
  "ui.directDelivery.retry": "Retry this task",
  "ui.directDelivery.receipt": "Delivery receipt",
  "ui.directDelivery.candidateDigest": "Candidate digest",
  "ui.directDelivery.filesWritten": "Files written back",
  "ui.directDelivery.decisionOnTitle": "Planning handles the delivery decisions you authorize. You can turn this off at any time.",
  "ui.directDelivery.decisionOffTitle": "You approve work and delivery and handle items that need a decision.",
  "ui.directDelivery.planning": "Planning",
  "ui.directDelivery.planning.correcting": "The execution contract format needs revision. Correction round {count} is recorded.",
  "ui.directDelivery.planning.invalidFormat": "The execution contract did not pass format validation.",
  "ui.directDelivery.planning.failed": "Planning could not complete the work order.",
  "ui.directDelivery.planning.objectives": "Objectives",
  "ui.directDelivery.planning.acceptanceCriteria": "Acceptance criteria",
  "ui.directDelivery.execution": "Execution",
  "ui.directDelivery.acceptance": "Acceptance",
  "ui.directDelivery.roleDuty.planning": "Defines the requirements and acceptance criteria for the execution contract.",
  "ui.directDelivery.roleDuty.execution": "Assigns work, coordinates checks, and handles rework within the approved contract.",
  "ui.directDelivery.roleDuty.acceptance": "Independently reviews the candidate and its evidence, then submits an acceptance report.",
  "ui.task.cardTitle": "Task #{taskId}",
  "ui.task.target": "Target role: {role}",
  "ui.task.goal": "Goal: {text}",
  "ui.task.expected": "Expected output: {text}",
  "ui.task.evidence": "Suggested evidence: {list}",
  "ui.task.status": "Status: {status}",
  "ui.task.sideEffect": "Side effect: {sideEffect}",
  "ui.task.time": "Time: {at}",
  "ui.task.retryOf": "Redispatched from #{taskId}",
  "ui.task.restored": "Restored {count} undelivered task(s)",
  "ui.task.duplicate": "The same task already exists (#{taskId}); not dispatched again",
  "ui.task.stateWriteFailed": "Task state write failed — not delivered (not silent)",
  "ui.task.accepted": "Task accepted: #{taskId} (accepted ≠ completed)",
  "ui.workReport.title": "Work result",
  "ui.workReport.status.done": "done",
  "ui.workReport.status.blocked": "blocked",
  "ui.workReport.status.failed": "failed",
  "ui.workReport.summary": "Summary: {text}",
  "ui.workReport.evidence": "Evidence",
  "ui.workReport.unreported": "No formal task report was submitted; completion cannot be confirmed",
  "ui.roleLog.title": "Role log",
  "ui.roleLog.empty": "No log entries",
  "ui.roleLog.lastActivity": "Last log: {at}",
  "ui.roleLog.status.normal": "normal",
  "ui.roleLog.status.slow": "slow",
  "ui.roleLog.status.stuck": "stuck",
  "ui.roleLog.status.waiting": "waiting",
  "ui.roleLog.view": "Read log",
  // ---- Batch C (2026-10-28): direct requests / decision / notifications ----
  "ui.request.title": "Request",
  "ui.request.sourceRole": "Source role: {role}",
  "ui.request.submitted": "Request submitted",
  "ui.request.presented": "Request presented",
  "ui.request.resolved": "Request resolved",
  "ui.request.notified": "Chief notified",
  "ui.request.toCustomer": "customer",
  "ui.request.toJudge": "judge agent",
  "ui.request.byCustomer": "customer decision",
  "ui.request.byJudge": "judge auto-approval",
  "ui.request.orphaned": "Unresolved request marked orphaned after restart (original action not executed)",
  "ui.request.expired": "Approval card expired after restart (command/write is not replayed)",
  "ui.request.application": "Application-originated",
  "ui.request.appointmentWrite": "Role-card / boundary write approval",
  "ui.judge.directRequest": "Direct request",
  "ui.judge.directRequestHint": "Built-in roles request directly; the app presents/adjudicates; the chief is notified, never answers or decides for them",
  "main.demo.toolCall": "Model requested write_file -> {path}",
  "main.demo.unknownToolDenied": "Unknown tool; refusing to execute: write_file",
  "main.demo.message": "(Demo runtime · turn {turn}) received: {text}",
  "main.demo.inBoundsWrite": "Write attempt inside the role boundary",
  "main.demo.outOfBoundsWrite": "Out-of-boundary write attempt",
  "main.demo.turnEndedPrototype":
    "Turn {turn} ended (nothing was actually written during the prototype phase).",
  "main.demo.turnEnded": "Turn {turn} ended (demo runtime).",

  // ---- Durable workflow prototype ----
  "ui.durableWorkflow.title": "Durable workflow prototype",
  "ui.durableWorkflow.enable": "Enable the prototype for new instances",
  "ui.durableWorkflow.definition": "YAML definition",
  "ui.durableWorkflow.choose": "Select a workflow definition",
  "ui.durableWorkflow.none": "Add a YAML file to docs/workflows/ in this project, then refresh.",
  "ui.durableWorkflow.validate": "Validate YAML",
  "ui.durableWorkflow.validated": "Definition validated",
  "ui.durableWorkflow.summary": "Request summary",
  "ui.durableWorkflow.start": "Start instance",
  "ui.durableWorkflow.loading": "Loading workflow status…",
  "ui.durableWorkflow.empty": "This project has no durable workflow instance.",
  "ui.durableWorkflow.statusError": "Couldn’t refresh workflow status.",
  "ui.durableWorkflow.requestError": "The workflow request failed.",
  "ui.durableWorkflow.startUnknown": "The start result is unknown. Refresh status or retry the same request.",
  "ui.durableWorkflow.retryStart": "Retry start",
  "ui.durableWorkflow.readonly": "Last confirmed status",
  "ui.durableWorkflow.instance": "Instance ID",
  "ui.durableWorkflow.find": "Find instance",
  "ui.durableWorkflow.latest": "View current instance",
  "ui.durableWorkflow.notFound": "This instance was not found in this project.",
  "ui.durableWorkflow.owner": "Workflow engine",
  "ui.durableWorkflow.version": "Definition version",
  "ui.durableWorkflow.digest": "Definition digest",
  "ui.durableWorkflow.phase": "Phase",
  "ui.durableWorkflow.step": "Current step",
  "ui.durableWorkflow.attempt": "Attempt",
  "ui.durableWorkflow.status": "Instance status",
  "ui.durableWorkflow.waiting": "Waiting for",
  "ui.durableWorkflow.blocked": "Blocked by",
  "ui.durableWorkflow.control": "Control plane",
  "ui.durableWorkflow.engine": "Instance recovery",
  "ui.durableWorkflow.approval": "Release approval",
  "ui.durableWorkflow.openApproval": "Open release approval card",
  "ui.durableWorkflow.approvalRuntime": "Switch to {runtime} to view the approval card.",
  "ui.durableWorkflow.evidence": "Evidence digests",
  "ui.durableWorkflow.control.stopped": "Stopped",
  "ui.durableWorkflow.control.starting": "Connecting",
  "ui.durableWorkflow.control.ready": "Connected",
  "ui.durableWorkflow.control.failed": "Connection failed",
  "ui.durableWorkflow.engine.pending": "Waiting for the engine",
  "ui.durableWorkflow.engine.healthy": "Engine available",
  "ui.durableWorkflow.engine.offline": "Waiting to reconnect",
  "ui.durableWorkflow.engine.incompatible": "Executor version incompatible",
  "ui.durableWorkflow.engine.historyMissing": "Workflow history missing",
  "ui.durableWorkflow.status.waiting": "Waiting",
  "ui.durableWorkflow.status.blocked": "Blocked",
  "ui.durableWorkflow.status.stopped": "Stopped",
  "ui.durableWorkflow.status.delivered": "Delivered",
  "ui.durableWorkflow.status.completed": "Completed",
  "ui.durableWorkflow.action.b1": "B1 read-only impact analysis",
  "ui.durableWorkflow.action.b1Followup": "B1 follow-up",
  "ui.durableWorkflow.action.b2": "B2 implementation scope check",
  "ui.durableWorkflow.action.b3": "B3 implementation and closure",
  "ui.durableWorkflow.action.b4": "B4 customer approval and local merge",
  "ui.durableWorkflow.action.readonlyReport": "Read-only analysis",
  "ui.durableWorkflow.action.readonlyReview": "Read-only report review",
  "ui.durableWorkflow.approval.pending": "Awaiting customer decision",
  "ui.durableWorkflow.approval.approve": "Customer approved",
  "ui.durableWorkflow.approval.reject": "Customer rejected",
  "ui.durableWorkflow.evidence.analysis": "B1 analysis report",
  "ui.durableWorkflow.evidence.scope": "B3 request digest",
  "ui.durableWorkflow.evidence.operator": "Operator report",
  "ui.durableWorkflow.evidence.approval": "Approval snapshot",
  "ui.durableWorkflow.scopeAudit": "B2 scope decision audit",
  "ui.durableWorkflow.recordId": "Record ID",
  "ui.durableWorkflow.b3Request": "Linked B3 request",
  "ui.durableWorkflow.baseline": "Baseline",
  "ui.durableWorkflow.candidateSource": "Candidate scope source",
  "ui.durableWorkflow.writeSets": "Derived write sets",
  "ui.durableWorkflow.scopeReason": "Scope decision rationale",
  "ui.durableWorkflow.recordedAt": "Recorded at",
  "ui.durableWorkflow.delivery": "Delivery explanation",
  "ui.durableWorkflow.deliveryPending": "Awaiting delivery",
  "ui.durableWorkflow.deliveryDelivered": "Delivered",
  "ui.durableWorkflow.openDelivery": "View delivery explanation",
  "ui.durableWorkflow.retryDeliveryAck": "Retry delivery acknowledgment",
  "ui.durableWorkflow.mergeCommit": "Local merge commit",
  "ui.durableWorkflow.deliveryFiles": "Delivered files",
  "ui.durableWorkflow.diffDigest": "Diff digest",
  "ui.durableWorkflow.runtimeUnverified": "Runtime behavior has not been independently verified.",
  "ui.durableWorkflow.definitionSource": "Definition source",
  "ui.durableWorkflow.sourcePreset": "Bundled preset",
  "ui.durableWorkflow.sourceProject": "Project YAML",
  "ui.durableWorkflow.copyPreset": "Copy preset to project",
  "ui.durableWorkflow.importDefinition": "Import YAML",
  "ui.durableWorkflow.schema": "Definition schema version",
  "ui.durableWorkflow.pendingTasks": "Workflow tasks",
  "ui.durableWorkflow.definitionMissing": "The selected definition is unavailable. Restore the file and refresh, or select another definition.",
  "ui.durableWorkflow.taskReported": "Report submitted",
  "ui.durableWorkflow.definitions": "Workflow definitions",
  "ui.durableWorkflow.activationHelp": "Send your request in the Chief conversation, then review the activation proposal.",
  "ui.durableWorkflow.startProposals": "Workflow activation proposals",
  "ui.durableWorkflow.noStartProposals": "This project has no activation proposals.",
  "ui.durableWorkflow.originalRequest": "Original request",
  "ui.durableWorkflow.proposalReason": "Chief’s reason",
  "ui.durableWorkflow.proposalGeneration": "Proposal generation",
  "ui.durableWorkflow.activationCard": "Workflow activation",
  "ui.durableWorkflow.revokeProposal": "Revoke activation proposal",
  "ui.durableWorkflow.proposalRevoked": "Proposal revoked",
  "ui.durableWorkflow.proposalStale": "Proposal no longer valid",
  "ui.durableWorkflow.startApproved": "Approved, awaiting startup",
  "ui.durableWorkflow.startCreated": "Instance created, awaiting scheduling",
  "ui.durableWorkflow.startScheduled": "Scheduled",
  "ui.durableWorkflow.startStarted": "Instance started",
  "ui.durableWorkflow.activationId": "Activation record ID",

  // ---- Chief workflow activation proposal ----
  "main.workflowStart.title": "Confirm workflow activation",
  "main.workflowStart.question": "Start this request with the workflow version recommended by Chief?",
  "main.workflowStart.approve": "Confirm activation",
  "main.workflowStart.reject": "Do not activate",
  "main.workflowStart.preview": "Original request: {requirement}\nChief’s reason: {reason}\nWorkflow definition: {name}\nDefinition source: {source}\nDefinition ID: {definitionId}\nDefinition version: {version}\nDefinition digest: {digest}",
  "main.workflowStart.waitingForTurn": "Approved. Waiting for the active project role turn to finish.",
  "main.workflowStart.waitingForCard": "Approved. Waiting for the other customer decisions in this project.",
  "main.workflowStart.blockedByRun": "This project has an active run or its state is unavailable. Startup will wait.",
  "main.workflowStart.approvalRequired": "Ask Chief to recommend a workflow from your conversation, then confirm activation yourself.",

  // ---- Durable workflow customer messages ----
  "main.durableWorkflow.documentRevision.companionPreview": "Related revision candidate {candidatePath}\nOriginal evidence {originalPath}  SHA-256 {sha256}\n{content}",
  "main.durableWorkflow.documentRevision.title": "Confirm governance document revision",
  "main.durableWorkflow.documentRevision.approvalQuestion": "Approve {roleId}'s revision of {path}? After approval, the workflow will verify its evidence again and resume from the original step.",
  "main.durableWorkflow.documentRevision.requestReason": "Reason submitted by operations\n{reason}",
  "main.durableWorkflow.documentRevision.evidence": "Current candidate and digest\n{evidence}",
  "main.durableWorkflow.documentRevision.currentFileMissing": "Current file is missing",
  "main.durableWorkflow.documentRevision.currentVersion": "Current version\n{content}",
  "main.durableWorkflow.documentRevision.candidatePreview": "Revision candidate\n{content}",
  "main.durableWorkflow.documentRevision.approve": "Approve revision",
  "main.durableWorkflow.documentRevision.reject": "Reject revision",
  "main.durableWorkflow.documentRevision.currentWindowDecisionRequired": "The revision requires a valid decision in the current window.",
  "main.durableWorkflow.documentRevision.approvalChoiceRequired": "Choose Approve or Reject.",
  "main.durableWorkflow.status.verifyCandidate": "Verify candidate",
  "main.durableWorkflow.status.issuedBasis": "Issued evidence",
  "main.durableWorkflow.status.verifyEntry": "Verify entry point",
  "main.durableWorkflow.status.registerWorkspace": "Register workspace",
  "main.durableWorkflow.status.prepareIsolation": "Prepare isolation",
  "main.durableWorkflow.status.reconcileOriginalEffect": "Reconcile original action",
  "main.durableWorkflow.status.pathPresent": "present",
  "main.durableWorkflow.status.pathMissing": "missing",
  "main.durableWorkflow.status.pathUnverified": "unverified",
  "main.durableWorkflow.status.workspacePreparation": "A12b {stage}. Observation {generation}, candidate {candidate}. {reason}",
  "main.durableWorkflow.status.checkedPaths": " Verified paths: {paths}.",
  "main.durableWorkflow.status.waitingForRecovery": " Waiting for the required conditions to recover.",
  "main.durableWorkflow.status.availableActions": " Available options: {actions}.",
  "main.durableWorkflow.status.missingAuditEvidence": " Missing: {missing}.",
  "main.durableWorkflow.status.awaitingAuditEvidence": "{step} is waiting for collected evidence. Candidate {candidate}, evidence generation {generation}.{missing}",
  "main.durableWorkflow.status.taskDeliveryFailed": "{stage} workflow task could not be delivered ({instanceId}). The chief of staff needs to resolve this. Reason: {reason}",
  "main.durableWorkflow.workspace.criteria": "criteria",
  "main.durableWorkflow.workspace.architecture": "architecture",
  "main.durableWorkflow.workspace.materialMissing": "file is missing",
  "main.durableWorkflow.workspace.materialUnverified": "file could not be verified",
  "main.durableWorkflow.workspace.signedMaterialUnavailable": "The issued {material} {issue}.",
  "main.durableWorkflow.workspace.signedMaterialDigestMismatch": "The current {material} digest differs from the issued digest.",
  "main.durableWorkflow.workspace.nestedNoscript": "The body noscript element at line {line} of index.html contains child tags. Keep the plain-text notice and remove the nested tags.",
  "main.durableWorkflow.workspace.indexLine": "index.html, line {line}",
  "main.durableWorkflow.workspace.scriptRejected": "The script in {location} failed the current approval rules. Use a script form approved for this run and a same-origin path.",
  "main.durableWorkflow.workspace.staticEntryUnverified": "The candidate's index.html could not be safely verified against the issued static entry rules. Check the entry structure, approved scripts, and same-origin resources.",
  "main.durableWorkflow.workspace.staticFlowUnverified": "The static candidate has no verifiable workflow address.",
  "main.durableWorkflow.workspace.staticConfigurationUnsupported": "The approved static candidate contains a build script, dependencies, or configuration. A preview cannot be prepared under the issued static architecture.",
  "main.durableWorkflow.workspace.a6ApprovalUnverified": "This static delivery is missing an A6 approval record that has been applied.",
  "main.durableWorkflow.workspace.staticArchitectureUnverified": "This static delivery lacks the issued architecture bound to the A6 card.",
  "main.durableWorkflow.workspace.browserDeliveryUndeclared": "The issued architecture does not specify browser delivery.",
  "main.durableWorkflow.workspace.staticEntrySizeInvalid": "The issued static entry is empty or exceeds the preview size limit.",
  "main.durableWorkflow.workspace.staticEntryMissing": "The candidate is missing the index.html specified by the issued architecture.",
  "main.durableWorkflow.workspace.staticEntryMissingOrOversize": "The static candidate has no verifiable index.html entry, or it exceeds the size limit.",
  "main.durableWorkflow.workspace.staticEntryUndeclared": "The issued architecture does not specify index.html as an entry point.",
  "main.durableWorkflow.workspace.staticAssetLimit": "The approved static assets exceed the app's acceptance file count or size limit.",
  "main.durableWorkflow.workspace.sameOriginPreviewUnverified": "The static entry contains unapproved script paths, startup code, or execution attributes. The same-origin preview could not be verified.",
  "main.durableWorkflow.workspace.classicEntryUnverified": "The static entry could not be verified against the original module contract. Classic scripts must match the A6 static decision, issued architecture, and formal browser acceptance criteria.",
  "main.durableWorkflow.workspace.trackedManifestMissing": "The tracked dependency manifest is missing.",
  "main.durableWorkflow.workspace.unsupportedBuildCandidate": "The candidate has build scripts or configuration that the app workspace cannot verify, or its entry point is missing.",
  "main.durableWorkflow.workspace.trackedTsconfigMissing": "The tracked TypeScript project configuration is missing.",
  "main.durableWorkflow.workspace.unsupportedTsconfig": "The current TypeScript configuration contains unsupported external inputs, plugins, or outputs.",
  "main.durableWorkflow.workspace.typescriptReadScopeUnverified": "The TypeScript read scope could not be verified.",
  "main.durableWorkflow.workspace.criteriaChanged": "The current independent acceptance criteria have changed.",
  "main.durableWorkflow.workspace.workspaceIdentityChanged": "The identity of the acceptance workspace directory has changed.",
  "main.durableWorkflow.workspace.workspaceBindingChanged": "The acceptance workspace path, configuration, or task binding has changed.",
  "main.durableWorkflow.workspace.workspaceCloseReceiptMissing": "The original acceptance workspace close receipt is missing. The workflow must resolve it before freezing the criteria.",
  "main.durableWorkflow.blocker.stopConfirmationUnavailable": "The current project must have exactly one workflow with an active wait decision before you can open the stop confirmation.",
  "main.durableWorkflow.blocker.approvedEvidenceFileUnverified": "Existing evidence files in the approved scope could not be reliably verified.",
  "main.durableWorkflow.blocker.b2Originals": ", original files: {paths}",
  "main.durableWorkflow.blocker.b2EvidenceScopeTitle": "Confirm the evidence collection scope for B2",
  "main.durableWorkflow.blocker.b2EvidenceScopeQuestion": "Choose whether to assign the listed evidence scope to the verified project evidence collector.",
  "main.durableWorkflow.blocker.b2ImplementationPaths": "Actual implementation paths: {paths}. ",
  "main.durableWorkflow.blocker.b2EvidenceScopePreview": "B2 scope {scopeId}. {candidates}Evidence owner: {roleId}. Evidence write scope: {paths}. Evidence requirements: {details}.",
  "main.durableWorkflow.blocker.approveEvidenceScope": "Approve the listed evidence scope",
  "main.durableWorkflow.blocker.approveEvidenceScopeDescription": "Allow the specified role to collect evidence under this work order. Implementation scope and release approval continue through the current workflow.",
  "main.durableWorkflow.blocker.declineEvidenceScope": "Defer evidence scope approval",
  "main.durableWorkflow.blocker.declineEvidenceScopeDescription": "Keep the original implementation workflow. If required evidence is missing, wait for a decision in B3.",
  "main.durableWorkflow.blocker.b2CurrentWindowScopeRequired": "Select the same B2 scope from the current project's main window.",
  "main.durableWorkflow.blocker.auditEvidenceMissing": "Current evidence generation {generation}. Missing: {requirements}.",
  "main.durableWorkflow.blocker.equivalentEvidenceRoute": "{roleId} will continue on the equivalent evidence route, using verified sources: {sources}.",
  "main.durableWorkflow.blocker.criteriaScopeRevision": "Proposed criteria changes: {requirements}. Verifiable originals from the candidate: {paths}. Approve the revision through the original workflow, then issue and audit the criteria again.",
  "main.durableWorkflow.blocker.confirmStopTitle": "Confirm whether to stop this workflow",
  "main.durableWorkflow.blocker.a11MissingSelfTestReceiptTitle": "Resolve missing A11 work-item self-test receipts",
  "main.durableWorkflow.blocker.a11GitBlockTitle": "Resolve the A11 work-item Git blocker",
  "main.durableWorkflow.blocker.acceptanceBlockTitle": "Decide how to proceed with acceptance blocked",
  "main.durableWorkflow.blocker.decisionRequired": "The current workflow needs a decision. {reason}",
  "main.durableWorkflow.blocker.decisionBasis": "Original step: {step}, attempt {attempt}. Current evidence: {path}, SHA-256 {sha256}.",
  "main.durableWorkflow.blocker.candidateCommit": "\nCandidate commit {candidate}.",
  "main.durableWorkflow.blocker.a11BlockedWorkItem": "\nWork item {workItem}, original owner {roleId}, approved branch {branch}.",
  "main.durableWorkflow.blocker.a11StagedPaths": "\nStaged paths within the original work order: {paths}.",
  "main.durableWorkflow.blocker.a11RemainingRequirements": "\nRemaining requirements:\n{requirements}",
  "main.durableWorkflow.blocker.stopWhileWaiting": "\nWhile waiting, enter {command} in this project's Chief of Staff chat to open the stop confirmation.",
  "main.durableWorkflow.blocker.candidatePreparationRework": "\nOriginal work item {workItem}, original owner {roleId}, verified rework scope: {paths}.",
  "main.durableWorkflow.blocker.preparationObservation": "\nReview preparation observation {generation}.{rework}\nWhile waiting, enter {command} in this project's Chief of Staff chat to open the stop confirmation.",
  "main.durableWorkflow.blocker.requestRevisionNextAction": "\nIf you choose to request a revision, the new version will still follow the original approval workflow.",
  "main.durableWorkflow.blocker.originalRevisionEntryUnavailable": "\nNo applicable way to revise the original file has been verified.",
  "main.durableWorkflow.blocker.validProjectOptionRequired": "Choose an action that is still valid for the current project.",
  "main.durableWorkflow.blocker.independentAcceptanceOwnerUnverified": "The current project could not verify a unique owner for independent acceptance.",
  "main.durableWorkflow.blocker.verificationBaselineOrOwnerUnverified": "Independent acceptance is missing verified role write scope or baseline evidence.",
  "main.durableWorkflow.dispatch.a3ApprovalBlocked": "A3 intent approval requires action by the Chief of Staff. Workflow {instanceId}. {reason} Check the product draft and coordinate any corrections.",
  "main.durableWorkflow.dispatch.missingConfirmationCard": "The confirmation turn ended without registering its {stage} card. Verify the materials and the card receipt for this step.",
  "main.durableWorkflow.dispatch.workflowNeedsChief": "Workflow {instanceId} needs the Chief of Staff's attention at {step}. {reason}",
  "main.durableWorkflow.dispatch.b2ScopeAwaitingMainWindow": "Waiting for B2 evidence scope confirmation in the current main window.",
  "main.durableWorkflow.dispatch.scopeCardUnavailable": "This window cannot display the original project's scope decision card.",
  "main.durableWorkflow.dispatch.documentRevisionRequestMissing": "The operations continuation turn ended without submitting the selected revision request for the original file.",
  "main.durableWorkflow.dispatch.documentRevisionCardUnavailable": "This window cannot show the customer's revision approval card.",
  "main.durableWorkflow.dispatch.documentRevisionResumeFailed": "The revision to governance file {path} could not resume the workflow at its original step.",
  "main.durableWorkflow.dispatch.a11WorkOrderMissing": "This A11 child task lacks a verified app work order. Verify its responsibilities and evidence first.",
  "main.durableWorkflow.dispatch.independentReviewCandidateMissing": "There is no verifiable accepted candidate commit for this independent acceptance.",
  "main.durableWorkflow.dispatch.independentReviewCapabilitiesMissing": "The independent acceptance criteria lack verification of the app's actual capabilities. Verify the current role and runtime first.",
  "main.durableWorkflow.dispatch.implementationCommitMissing": "The actual commit is missing.",
  "main.durableWorkflow.dispatch.operationsReviewFailed": "Operations' verification of the commit did not pass.",
  "main.durableWorkflow.dispatch.packageOwnerUnverified": "The approved team has no verifiable owner for package.json.",
  "main.durableWorkflow.dispatch.packageOwnerDispatchMissing": "The original operations turn ended without identifying and dispatching the approved owner.",
  "main.durableWorkflow.dispatch.restoreAcceptanceCloseMissing": "The original operations review turn ended without a valid formal close. Verify the original app receipt and actual local state.",
  "main.durableWorkflow.pathA.reviseMaterial": "Revise the {material}",
  "main.durableWorkflow.pathA.rejectMaterial": "Reject the {material}",
  "main.durableWorkflow.pathA.currentCardMaterialMissing": "The customer card is missing a reference to the current material.",
  "main.durableWorkflow.pathA.cardMaterialChanged": "The material changed while the customer card was being prepared.",
  "main.durableWorkflow.pathA.usesProposalDefault": ", using the proposal default",
  "main.durableWorkflow.pathA.approveDecisionSet": "Approve these decisions",
  "main.durableWorkflow.pathA.proposalMaterial": "proposal",
  "main.durableWorkflow.pathA.proposalRevisionRequired": "The proposal must be revised before a decision can be made. {problem}",
  "main.durableWorkflow.pathA.intentMaterial": "intent",
  "main.durableWorkflow.pathA.intentRevisionRequired": "The current intent's decision requirements need revision. {problem} Choose Revise to ask Product to submit a new version.",
  "main.durableWorkflow.pathA.intentDecisionRequirementsUnreadable": "The current intent's decision requirements could not be read.",
  "main.durableWorkflow.pathA.confirmedDecisionSetRequired": "Select one of the decision sets from the current proposal.",
  "main.durableWorkflow.pathA.refreshAcceptanceRoleFailed": "Could not refresh the project's acceptance roles and boundaries.",
  "main.durableWorkflow.pathA.acceptanceRoleMissing": "The current project is missing acceptance role {roleId}.",

  // ---- Global task state and version decision (2026-11-02 global-task-state; A3; frozen in P1 review §6) ----
  // ui.projectState.*: project-state panel (62)
  "ui.projectState.title": "Project state",
  "ui.projectState.refresh": "Refresh",
  "ui.projectState.readOnly": "Read-only: derived live by the app from the task ledger, run manifests and versioned documents; nothing is written.",
  "ui.projectState.empty": "No project state to display.",
  "ui.projectState.loadError": "Failed to load project state: {detail}",
  "ui.projectState.unavailable": "Project state is unavailable (desktop bridge not provided).",
  "ui.projectState.schemaUnsupported": "Unsupported project-state schema.",
  "ui.projectState.truncated": "Results truncated; counts are preserved.",
  "ui.projectState.errors": "Read errors: {count}",
  "ui.projectState.pinnedHint": "The current run is pinned; version decisions do not apply. Use Version changes; trunk upgrade is for emergencies and recovery only.",
  "ui.projectState.focus.label": "Current",
  "ui.projectState.focus.none": "No current flow is set (not guessed automatically).",
  "ui.projectState.focus.stale": "The current pointer is stale (pointing to a closed or missing flow/run).",
  "ui.projectState.focus.derived": "Derived from the only active flow",
  "ui.projectState.focus.application": "Set by the app after executing new-version development",
  "ui.projectState.focus.stageUndefined": "Stage undefined",
  "ui.projectState.focus.updatedAt": "Updated at {time}",
  "ui.projectState.badge.unclosed": "{count} unclosed",
  "ui.projectState.badge.blocked": "{count} blocked (active)",
  "ui.projectState.badge.failed": "{count} failed (active)",
  "ui.projectState.badge.pendingRequests": "{count} pending requests",
  "ui.projectState.section.flows": "Flows",
  "ui.projectState.section.tasks": "Tasks",
  "ui.projectState.section.blockers": "Blockers and issues",
  "ui.projectState.section.versions": "Versions",
  "ui.projectState.section.evidence": "Evidence pointers",
  "ui.projectState.section.nextStep": "Next step",
  "ui.projectState.flow.superseded": "Superseded with the old flow",
  "ui.projectState.flow.taskCounts": "Unclosed {unclosed} · blocked {blocked} · failed {failed}",
  "ui.projectState.flow.runs": "{count} runs",
  "ui.projectState.blocker.kind.taskBlocked": "Task blocked",
  "ui.projectState.blocker.kind.taskFailed": "Task failed",
  "ui.projectState.blocker.kind.requestPending": "Pending request",
  "ui.projectState.blocker.kind.acceptanceRework": "Acceptance rework",
  "ui.projectState.blocker.kind.redispatchExhausted": "Redispatch exhausted",
  "ui.projectState.blocker.kind.versionDrift": "Version drift (newer contract documents on disk)",
  "ui.projectState.blocker.kind.referenceInvalid": "Invalid reference chain",
  "ui.projectState.blocker.kind.runAmbiguous": "Ambiguous active runs (runId required)",
  "ui.projectState.blocker.kind.focusStale": "Stale focus pointer",
  "ui.projectState.blocker.kind.chiefNote": "Chief note",
  "ui.projectState.blocker.source.app": "Derived by app",
  "ui.projectState.blocker.source.chief": "Chief note",
  "ui.projectState.evidence.kind.acceptanceCard": "Acceptance card",
  "ui.projectState.evidence.kind.verifierReport": "Verifier report",
  "ui.projectState.evidence.kind.taskEvidence": "Task evidence",
  "ui.projectState.evidence.status.present": "Present (pointer)",
  "ui.projectState.evidence.status.missing": "Missing (pointer)",
  "ui.projectState.version.latest": "Latest v{version}",
  "ui.projectState.version.pinned": "Pinned v{version}",
  "ui.projectState.version.newerThanPinned": "A newer version exists on disk than the pinned one",
  "ui.projectState.version.missing": "No such versioned document",
  "ui.projectState.version.docKind.intent": "Intent",
  "ui.projectState.version.docKind.proposal": "Proposal",
  "ui.projectState.version.docKind.modules": "Modules",
  "ui.projectState.version.docKind.roster": "Roster",
  "ui.projectState.version.docKind.topology": "Topology",
  "ui.projectState.version.docKind.architecture": "Architecture",
  "ui.projectState.version.docKind.assets": "Assets",
  "ui.projectState.nextStep.source.chief": "Chief note",
  "ui.projectState.nextStep.source.derived": "App-derived suggestion",
  "ui.projectState.note.kind.blocker": "Blocker note",
  "ui.projectState.note.kind.nextStep": "Next-step note",
  // ui.versionDecision.*: version-decision card (18)
  "ui.versionDecision.title": "Version decision: {flowId}",
  "ui.versionDecision.question": "The current flow is stuck in a version/reference/acceptance-evidence loop. Choose the process route: version modification or new-version development. This is a route choice, not approval of new-version content, acceptance or customer gates.",
  "ui.versionDecision.option.versionModify": "Version modification: create a new version (-vN+1) in the same flow, fix references/roster/architecture, and continue the current run",
  "ui.versionDecision.option.newVersionDevelopment": "New-version development: the app creates a new flow and draft run, supersedes the entire old flow (closing all of its active runs), and restarts the process",
  "ui.versionDecision.disclaimer": "Route is not content approval: this card only chooses the process route; it is not an acceptance conclusion or a requirement-change approval. The new version still needs customer gates and independent acceptance.",
  "ui.versionDecision.fact.header": "Known facts",
  "ui.versionDecision.fact.unclosed": "Unclosed tasks: {count}",
  "ui.versionDecision.fact.blockedFailed": "Blocked {blocked} · failed {failed}",
  "ui.versionDecision.fact.pendingRequests": "Pending requests: {count}",
  "ui.versionDecision.fact.acceptanceReworks": "Acceptance reworks: {count}",
  "ui.versionDecision.fact.latestVsPinned": "Latest documents vs run pin",
  "ui.versionDecision.fact.previousDecisions": "Previous version decisions: {count}",
  "ui.versionDecision.decidedBy.customer": "Customer decision",
  "ui.versionDecision.decidedBy.judge": "Judge agent auto-decided; not a customer click",
  "ui.versionDecision.status.executing": "Executing",
  "ui.versionDecision.status.executed": "Executed",
  "ui.versionDecision.status.failed": "Failed",
  "ui.versionDecision.status.uncertain": "Uncertain",
  // main.versionDecision.*: system lines / receipts / error codes (17)
  "main.versionDecision.presented": "Version decision card submitted; if it does not appear, check pending cards.",
  "main.versionDecision.notifiedResolved": "[System · version decision] Decided: {result}",
  "main.versionDecision.executed.versionModify": "[System · version decision] Version modification recorded: flow {flowId}, target versions {targets}; dispatch the next steps accordingly.",
  "main.versionDecision.executed.newVersion": "[System · version decision] Created flow {newFlowId} / run {newRunId}; all active runs of old flow {oldFlowId} were closed (superseded); start again from product intent.",
  "main.versionDecision.declined": "No selection; no changes were executed.",
  "main.versionDecision.unavailable": "Channel unavailable; no changes were executed.",
  "main.versionDecision.aborted": "Initiating turn aborted; nothing was executed.",
  "main.versionDecision.partialFailed": "Version decision partially failed: {detail}",
  "main.versionDecision.uncertain": "Version decision state is uncertain: {detail}; verify before continuing.",
  "main.versionDecision.error.versionDecisionInvalid": "Invalid version decision parameters; no card was issued.",
  "main.versionDecision.error.flowNotFound": "Flow not found: {flowId}; no card was issued.",
  "main.versionDecision.error.runAmbiguous": "Multiple active runs ({runs}); specify a runId; no card was issued.",
  "main.versionDecision.error.runChangeRequired": "The current run is pinned; version decisions do not apply. Use Version changes; trunk upgrade is for emergencies and recovery only.",
  "main.versionDecision.error.decisionPending": "A pending version decision already exists for this flow/run ({requestId}); no new card was issued.",
  "main.versionDecision.error.channelUnavailable": "Customer card channel unavailable; no card was issued and nothing was executed.",
  "main.versionDecision.error.executionFailed": "Version decision execution failed: {detail}",
  "main.versionDecision.error.executionUncertain": "Version decision execution state is uncertain: {detail}; verify and do not assume success.",

  // ---- Customer directives (2026-11-03 customer-authorization-plane A3 freeze) ----
  // main.directive.receipt.*: durable success receipts (only {id}; never raw text)
  "main.directive.receipt.approvalCreated": "Approval directive #{id} recorded",
  "main.directive.receipt.decisionCreated": "Decision directive #{id} recorded",
  "main.directive.receipt.approvalRevoked": "Approval directive #{id} revoked",
  "main.directive.receipt.decisionRevoked": "Decision directive #{id} revoked",
  "main.directive.receipt.noConsumerSuffix": "(recorded; the current version has no approval consumer for this resource type; execution is unaffected)",
  // main.directive.applied.*: system lines when a directive is actually applied
  "main.directive.applied.approvalOnce": "Customer directive #{id} allowed this command (once; a directive, not a customer click)",
  "main.directive.applied.decisionRecommended": "Customer directive #{id} selected the recommended option {option} (a directive, not a customer click)",
  "main.directive.applied.decisionDeclined": "Customer directive #{id} declined: {scope} (a directive, not a customer click)",
  // main.directive.decision.*: conflict / no-unique-match notices (delivery-note system lines)
  "main.directive.decision.conflict": "Conflicting decision directives ({ids}): nothing was auto-selected; the customer card is shown instead.",
  "main.directive.decision.notMatched": "Decision directive #{id} did not match a unique option: nothing was auto-selected; the customer card is shown instead.",
  // main.directive.error.*: main-process system-line errors
  "main.directive.error.imageNotSupported": "Directive input does not support image attachments; remove the images and try again.",
  "main.directive.error.writeFailed": "The directive ledger write failed; nothing was recorded.",
  "main.directive.error.ledgerUnavailable": "The directive ledger is unavailable; customer directives are not in effect.",
  "main.directive.error.revokeRejected": "Could not revoke directive #{id}: {reason}",
  "main.directive.error.submitRejected": "Directive not recorded: {reason}",

  // ---- Download requests (2026-11-04 download-requests A2; Revision 2 freeze) ----
  // main.download.card.*: download confirmation card fields/labels (C1 builds title/preview/detail via mainT)
  "main.download.card.title": "Download request",
  "main.download.card.role": "Requesting role: {role}",
  "main.download.card.purpose": "Purpose: {purpose}",
  "main.download.card.url": "URL: {url}",
  "main.download.card.host": "Host: {host}",
  "main.download.card.resolvedIps": "Resolved IPs: {ips}",
  "main.download.card.resolvedIpsTruncated": "(showing the first {shown} of {total})",
  "main.download.card.filename": "Expected filename: {filename} (the server's Content-Disposition may override it)",
  "main.download.card.sizePolicy": "Size policy: ≤ {maxMb} MB (actual size is unknown until the response arrives)",
  "main.download.card.redirectPolicy": "Redirect policy: same-host redirects only; a cross-host redirect stops the download and requires a new request",
  "main.download.card.mechanical.scheme": "Scheme check: passed ({scheme})",
  "main.download.card.mechanical.publicHost": "Host check: public address",
  "main.download.card.mechanical.publicIps": "Resolved IP check: all public addresses",
  // main.download.notice.*: customer receipts / system lines (best-effort)
  "main.download.notice.completed": "Downloaded “{host}” → {path} ({bytes} bytes, sha256 {sha}); approval source: {source}.",
  "main.download.notice.failed": "Not downloaded (technical code: {code}): {reason}",
  "main.download.notice.directiveAllowed": "Approval directive #{id} allowed this download (domain={host}, until={until}).",
  "main.download.notice.directiveSource": "Approval directive #{id}",
  "main.download.notice.gitignoreHint": "To ignore downloaded files, add download/ to .gitignore yourself.",
  // main.download.error.*: customer-visible failure text per stable download-* code
  "main.download.error.invalidArguments": "The download request arguments are invalid; no card was issued and no network request was made.",
  "main.download.error.unsafeUrl": "The target URL is unsafe: {detail}",
  "main.download.error.dnsFailed": "DNS resolution failed: {host}",
  "main.download.error.deniedByDirective": "Approval directive #{id} denied this download.",
  "main.download.error.declined": "The download was not approved (declined by the customer or the judge).",
  "main.download.error.unavailable": "The approval channel is unavailable; no approval was obtained.",
  "main.download.error.factsMissing": "The judge could not verify the request facts; the request was escalated to the customer.",
  "main.download.error.rebindingDetected": "The connection address did not match the verified addresses (possible DNS rebinding); the download was aborted and nothing was written.",
  "main.download.error.redirectCrossHost": "The server redirected to another host ({target}); it was not followed. Request again for the final URL.",
  "main.download.error.httpError": "The server returned an unsupported response: {detail}",
  "main.download.error.tooLarge": "The file exceeds the size limit ({maxMb} MB).",
  "main.download.error.unsupportedEncoding": "The server used an unsupported content encoding: {encoding}",
  "main.download.error.timeout": "The download timed out (connect, idle, or total limit).",
  "main.download.error.networkError": "The network connection failed (connection reset or TLS verification failure).",
  "main.download.error.writeFailed": "Writing to download/ failed; the download did not complete.",
  "main.download.error.busy": "Too many downloads are running at once; try again later.",
  "main.download.error.aborted": "The turn was aborted or the app closed; the download was cancelled.",

  // ui.directive.panel.*: directive panel (approval / decision logical panels)
  "ui.directive.panel.title": "Directive panel",
  "ui.directive.panel.approvalTitle": "Approval directives",
  "ui.directive.panel.decisionTitle": "Decision directives",
  "ui.directive.panel.status.active": "Active",
  "ui.directive.panel.status.revoked": "Revoked",
  "ui.directive.panel.status.consumed": "Consumed",
  "ui.directive.panel.status.expired": "Expired",
  "ui.directive.panel.historyGroup": "History (revoked/consumed/expired)",
  "ui.directive.panel.consumer.shellGate": "Consumer: shell-gate",
  "ui.directive.panel.consumer.decisionCard": "Consumer: decision-card",
  "ui.directive.panel.consumer.none": "No consumer",
  "ui.directive.panel.consumer.download": "Consumer: download",
  "ui.directive.panel.consumer.downloadLegacyOff": "Does not apply to downloads (created before download support was enabled)",
  "ui.directive.panel.until.once": "Once",
  "ui.directive.panel.until.session": "This session",
  "ui.directive.panel.until.forever": "Forever",
  "ui.directive.panel.until.onceUnusedHint": "Unused; expired",
  "ui.directive.panel.until.sessionHint": "Expires when the app restarts",
  "ui.directive.panel.until.foreverHint": "Valid indefinitely (can be revoked)",
  "ui.directive.panel.revoke": "Revoke",
  "ui.directive.panel.empty": "No directives",
  "ui.directive.panel.ledgerErrors": "The directive ledger is unavailable ({count} bad lines); customer directives are not in effect.",
  "ui.directive.panel.itemMeta": "{id} · created {createdAt}",
  "ui.directive.panel.close": "Close",
  // ui.directive.dialog.*: confirmation dialog
  "ui.directive.dialog.titleApproval": "Confirm approval directive",
  "ui.directive.dialog.titleDecision": "Confirm decision directive",
  "ui.directive.dialog.field.rawText": "Original text",
  "ui.directive.dialog.field.action": "Action",
  "ui.directive.dialog.field.scope": "Scope",
  "ui.directive.dialog.field.resource": "Resource",
  "ui.directive.dialog.field.until": "Duration",
  "ui.directive.dialog.field.revokeTarget": "Revoke target",
  "ui.directive.dialog.action.allow": "Allow",
  "ui.directive.dialog.action.reject": "Decline",
  "ui.directive.dialog.action.revoke": "Revoke",
  "ui.directive.dialog.action.selectRecommended": "Select recommended option",
  "ui.directive.dialog.action.selectOption": "Accept only the specified option",
  "ui.directive.dialog.scope.project": "This project (all roles)",
  "ui.directive.dialog.scope.allFlows": "All flows (this project)",
  "ui.directive.dialog.scope.flow": "flow={flowId}",
  "ui.directive.dialog.scope.projectNote": "The scope is all roles and flows in this project, not the entire app.",
  "ui.directive.dialog.resource.shell": "Shell command: {command}",
  "ui.directive.dialog.resource.domain": "Domain: {host}",
  "ui.directive.dialog.resource.path": "Directory: {path}",
  "ui.directive.dialog.highRisk.banner": "High-risk directive: review each risk below.",
  "ui.directive.dialog.highRisk.acknowledge": "I understand the risks and want to record it anyway",
  "ui.directive.dialog.unrecognizedFragments": "Unrecognized fragments: {fragments}",
  "ui.directive.dialog.invalidFields": "These fields are invalid; fix them before confirming: {fields}",
  "ui.directive.dialog.switch.approval": "\"Approve for me\" switch: {state}",
  "ui.directive.dialog.switch.decision": "\"Decide for me\" switch: {state}",
  "ui.directive.dialog.switch.on": "on",
  "ui.directive.dialog.switch.off": "off",
  "ui.directive.dialog.confirm": "Record",
  "ui.directive.dialog.cancel": "Cancel",
  // ui.directive.highRisk.*: decidable high-risk reasons (design §4.3)
  "ui.directive.highRisk.forever": "Forever directive",
  "ui.directive.highRisk.projectReject": "Project-level decline (affects all flows in this project)",
  "ui.directive.highRisk.projectSelect": "Project-level selection preference (affects all flows in this project)",
  "ui.directive.highRisk.wildcardDomain": "Wildcard domain",
  "ui.directive.highRisk.broadPath": "Broad path (root, project root, or wildcard)",
  "ui.directive.highRisk.broadCommand": "Broad command (contains shell metacharacters)",
  "ui.directive.highRisk.switchOffProjectSelect": "Project-level auto-selection while the \"Decide for me\" switch is off",
  "ui.directive.highRisk.unknown": "Unknown high-risk reason: {reason}",
  // ui.directive.error.*: panel / dialog / card-entry errors
  "ui.directive.error.panelUnavailable": "The directive panel is unavailable; nothing was recorded or executed.",
  "ui.directive.error.cancelled": "Cancelled; nothing was recorded.",
  "ui.directive.error.writeFailed": "The directive ledger write failed; nothing was recorded.",
  "ui.directive.error.imageNotSupported": "Directive input does not support image attachments; remove the images and try again.",
  "ui.directive.error.incompleteParse": "The directive could not be fully parsed; complete or fix the fields before confirming.",
  "ui.directive.error.revokeNotFound": "The directive does not exist or does not belong to this project.",
  "ui.directive.error.revokeConsumed": "The directive was consumed and cannot be revoked.",
  "ui.directive.error.revokeRevoked": "The directive was already revoked.",
  "ui.directive.error.revokeExpired": "The directive expired and cannot be revoked.",
  "ui.directive.error.revokeCrossTarget": "#{id} belongs to the other directive type and cannot be revoked from this panel.",
  "ui.directive.error.highRiskUnacknowledged": "The high-risk acknowledgement is missing; nothing was recorded.",
  "ui.directive.error.ledgerUnavailable": "The directive ledger is unavailable; customer directives are not in effect.",
  "ui.directive.error.pendingPanelExists": "A directive panel is already awaiting confirmation.",
  "ui.directive.error.capabilityUnavailable": "Customer directives are unavailable (the main process may be an older version); the entry is disabled.",
  // ui.directive.cardEntry.*: in-card directive entry on the three shell cards (14 keys; P1-CAP-17)
  "ui.directive.cardEntry.entryLabel": "Directive entry",
  "ui.directive.cardEntry.expand": "Expand directive input",
  "ui.directive.cardEntry.collapse": "Collapse directive input",
  "ui.directive.cardEntry.inputPlaceholder": "Enter a {approvalMarker} or {decisionMarker} directive",
  "ui.directive.cardEntry.submit": "Submit",
  "ui.directive.cardEntry.cancel": "Cancel (collapse or clear the input; does not answer the shell card)",
  "ui.directive.cardEntry.openPanel": "Open directive panel",
  "ui.directive.cardEntry.status.submitting": "Submitting…",
  "ui.directive.cardEntry.status.confirmOpened": "Confirmation dialog opened; this card is still awaiting your response",
  "ui.directive.cardEntry.error.notDirective": "Only directives beginning with {approvalMarker} or {decisionMarker} are accepted",
  "ui.directive.cardEntry.error.invalidTarget": "This card has no valid target (missing or invalid), so the directive entry is unavailable; it does not fall back to the current selection",
  "ui.directive.cardEntry.error.submitFailed": "Directive submission failed. Try again.",
  "ui.directive.cardEntry.pendingShell.badge": "Shell card pending",
  "ui.directive.cardEntry.pendingShell.note": "The shell card stays pending while the directive panel is open; close the panel to answer it",
  // Q9 attribution: decided by a customer directive
  "ui.versionDecision.decidedBy.directive": "Decided by a customer directive; not a customer click",

  // ---- Trunk/freeze & version changes (2026-11-04 trunk-amendment-model C3 freeze; 99 keys) ----
  // Source: Desktop UI P1 Rev 1 §6.2 (99 = versionChange 34 / stableWrite 12 / refactor 14 / freeze 17 / trunk 22).
  // `ui.trunk.*` (22) is a C3 in-directory key-family extension (not listed in the team-plan increment §4.1 C3 row); disclosed in E1.
  // Freeze record: `角色卡/项目管理/docs/change/2026-11-04_trunk-amendment-model-C3-freeze.md`.
  // F17: D1 does not provide `refactor:request`; U1 is read-only guidance; this set contains no submit-form keys.
  // ui.versionChange.*: version-change application (VCA) panel and entry (34)
  "ui.versionChange.entry": "Version changes",
  "ui.versionChange.entryHint": "Review pending and past version-change applications; approve or reject them on the decision card.",
  "ui.versionChange.disabledUnavailable": "The desktop bridge does not provide version changes yet (restart the app and retry).",
  "ui.versionChange.disabledUnknown": "Cannot read version-change state ({detail}); refresh and retry.",
  "ui.versionChange.loading": "Loading version changes…",
  "ui.versionChange.empty": "No version-change applications.",
  "ui.versionChange.loadError": "Failed to load version changes: {detail}",
  "ui.versionChange.schemaUnsupported": "Unsupported version-change data schema.",
  "ui.versionChange.tabPending": "Pending",
  "ui.versionChange.tabHistory": "History",
  "ui.versionChange.tabFrozen": "Frozen documents",
  "ui.versionChange.kind.detailAmendment": "Detail amendment",
  "ui.versionChange.kind.versionUpgrade": "Version upgrade",
  "ui.versionChange.initiator": "Initiator: {role}",
  "ui.versionChange.flow": "Flow: {flowId}",
  "ui.versionChange.status.draft": "Draft",
  "ui.versionChange.status.submitted": "Submitted",
  "ui.versionChange.status.approved": "Approved (applying)",
  "ui.versionChange.status.rejected": "Rejected",
  "ui.versionChange.status.applied": "Applied",
  "ui.versionChange.status.superseded": "Superseded",
  "ui.versionChange.targetLine": "{path} · v{version} · {hash}",
  "ui.versionChange.targetMore": "{count} more targets",
  "ui.versionChange.summary": "Summary: {summary}",
  "ui.versionChange.hash": "Submitted hash: {hash}",
  "ui.versionChange.baselineBootstrap":
    "Trunk baseline: none (bootstrap) — approval establishes trunk t1 from the existing pinned frozen documents plus this change.",
  "ui.versionChange.diff": "Diff preview",
  "ui.versionChange.semantics.versionUpgrade": "Approval is the final content confirmation; approved targets are frozen and the trunk switches.",
  "ui.versionChange.semantics.detailAmendment": "Approval is the submission/freeze gate; item confirmations are the content gate.",
  "ui.versionChange.openCard": "Handle in Decisions",
  "ui.versionChange.presentAction": "Resend card",
  "ui.versionChange.noChannel": "The application is recorded; no customer card channel is available. Open a customer session and retry.",
  "ui.versionChange.decision": "Decision: {decisionId} · {time}",
  "ui.versionChange.resultTrunk": "Resulting trunk: t{version}",
  "ui.versionChange.submitGuidance": "Submission happens in the initiator role's session (product/planning) via its capability tool; this panel only shows status and entry guidance.",
  // ui.stableWrite.*: stable confirm-on-write and continuation records (12; `confirm.*` is assembled by D1, shown verbatim by U1)
  "ui.stableWrite.record.section": "Stable-file confirmations",
  "ui.stableWrite.record.line": "{path} · {decisionId} · {oldSha} → {newSha} · {time}",
  "ui.stableWrite.record.empty": "No stable-file confirmations yet.",
  "ui.stableWrite.record.unchangedVersion": "Stable confirmations do not raise the trunk version.",
  "ui.stableWrite.kind.workflow": "Workflow",
  "ui.stableWrite.kind.roleCard": "Role card",
  "ui.stableWrite.kind.boundary": "Boundary",
  "ui.stableWrite.confirm.baseHash": "Base hash: {hash}",
  "ui.stableWrite.confirm.targetHash": "Target hash: {hash}",
  "ui.stableWrite.confirm.diff": "Diff preview",
  "ui.stableWrite.confirm.semantics": "Approval writes immediately and refreshes the trunk snapshot (no trunk-version bump); rejection writes nothing.",
  "ui.stableWrite.confirm.noDrift": "Stable files continue automatically after confirmation; drift is no longer displayed.",
  // ui.refactor.*: lightweight refactor audit and read-only guidance (14)
  "ui.refactor.entry": "Refactors",
  "ui.refactor.panelTitle": "Refactor audit",
  "ui.refactor.auditOnly": "Read-only: refactors are managed mechanically by the application scheduler, create no trunk version, and need no customer approval.",
  "ui.refactor.status.requested": "Requested",
  "ui.refactor.status.accepted": "Accepted",
  "ui.refactor.status.closed": "Closed",
  "ui.refactor.status.rejected": "Rejected",
  "ui.refactor.status.superseded": "Superseded",
  "ui.refactor.empty": "No refactor records.",
  "ui.refactor.summary": "Reason: {reason}",
  "ui.refactor.scope": "Scope: {paths}",
  "ui.refactor.boundaryHint": "Requests touching contracts, boundaries or stable files are rejected and redirected to a version-change application.",
  "ui.refactor.disabledUnavailable": "The desktop bridge does not provide refactor audit (restart the app and retry).",
  "ui.refactor.submitGuidance": "Refactor requests are submitted in the operator session via its capability tool; this panel shows the audit read-only.",
  // ui.freeze.*: freeze status/migration/reasons (17; reasons map 1:1 to C1 DOC_FREEZE_REASONS; migrated-draft is a marker only)
  "ui.freeze.status.frozen": "Frozen",
  "ui.freeze.status.draft": "Draft (not frozen)",
  "ui.freeze.migratedLegacy": "Migrated: treated as frozen",
  "ui.freeze.migratedDraft": "Migrated: proven unconfirmed draft",
  "ui.freeze.failClosed": "Freeze state is unavailable; overwrite protection fails closed.",
  "ui.freeze.unavailable": "Frozen registry unavailable.",
  "ui.freeze.listLine": "{path} · v{version} · {hash} · {reason}",
  "ui.freeze.empty": "No frozen documents.",
  "ui.freeze.reason.roleDirectApplied": "Applied by direct role submission",
  "ui.freeze.reason.vcaApproved": "Approved (version change)",
  "ui.freeze.reason.versionUpgradeApproved": "Approved (version upgrade)",
  "ui.freeze.reason.detailItemApplied": "Item applied",
  "ui.freeze.reason.amendmentSubmitted": "Amendment submitted",
  "ui.freeze.reason.handoffPinBootstrap": "First pin bootstrap",
  "ui.freeze.reason.bootstrapVcaApproved": "Bootstrap VCA approved",
  "ui.freeze.reason.migratedLegacy": "Migrated legacy",
  "ui.freeze.reason.proposalConfirmed": "Proposal confirmed",
  "ui.freeze.reason.intentConfirmed": "Intent confirmed",
  // ui.trunk.*: trunk/version-change panel and narrowed upgrade (22; C3 in-directory extension, disclosed in E1)
  "ui.trunk.entry": "Trunk upgrade",
  "ui.trunk.entryHint": "For emergencies and recovery only (corrupt manifest, emergency re-pin); use stable confirmation or version-change applications for routine changes.",
  "ui.trunk.panelTitle": "Trunk and version changes",
  "ui.trunk.segment.versionChange": "Version changes",
  "ui.trunk.segment.trunk": "Trunk",
  "ui.trunk.segment.refactor": "Refactors",
  "ui.trunk.version": "Trunk version: t{version}",
  "ui.trunk.versionNone": "No trunk yet.",
  "ui.trunk.section.current": "Current trunk",
  "ui.trunk.section.stable": "Stable-file snapshots",
  "ui.trunk.section.history": "Upgrade history",
  "ui.trunk.section.upgrade": "Emergency / recovery",
  "ui.trunk.emergencyOnly": "Trunk upgrade is only for emergencies and recovery; it cannot change versioned documents or routine stable content.",
  "ui.trunk.upgrade.disabledNoTrunk": "No trunk exists to upgrade.",
  "ui.trunk.upgrade.disabledUnavailable": "The desktop bridge does not provide trunk upgrade (restart the app and retry).",
  "ui.trunk.upgrade.disabledUnknown": "Cannot read trunk state ({detail}); refresh the project and retry.",
  "ui.trunk.upgrade.highRisk": "High risk: customer double confirmation and an audit record are required.",
  "ui.trunk.upgrade.reason": "Emergency reason",
  "ui.trunk.upgrade.submit": "Request upgrade",
  "ui.trunk.upgrade.success": "Trunk-upgrade request submitted; confirm it with double confirmation.",
  "ui.trunk.history.empty": "No upgrade history.",
  "ui.trunk.stable.empty": "No stable confirmation records.",
  // ui.planEscalation.*: plan-escalation report card (customer-approved 2026-11-05; convener submits, customer decides)
  "ui.planEscalation.title": "Plan escalation report",
  "ui.planEscalation.initiator": "Raised by: operations ({role})",
  "ui.planEscalation.flow": "Flow: {flowId}",
  "ui.planEscalation.categoryLine": "Category: {category}",
  "ui.planEscalation.category.scheme": "Plan is unsound",
  "ui.planEscalation.category.environment": "Environment unavailable",
  "ui.planEscalation.category.authority": "Insufficient authority",
  "ui.planEscalation.category.evidence": "Insufficient evidence",
  "ui.planEscalation.summary": "Details: {summary}",
  "ui.planEscalation.semantics": "Meaning: this is a request, not an approval — your choice only states the direction; the app never changes plans, requirements or acceptance criteria on its own.",
  "ui.planEscalation.option.revise": "Revise plan / acceptance requirements",
  "ui.planEscalation.option.environment": "Customer provides environment",
  "ui.planEscalation.option.continue": "Keep investigating",
  "ui.planEscalation.option.stop": "Stop this work",
  "main.directDelivery.changeContractMissing": "The message arrived during execution, but the approved contract could not be found.",
  "main.directDelivery.changeDependencyOrder": "The revised work items could not be ordered by dependency.",
  "main.directDelivery.publishApprovalChanged": "Delivery authorization has changed. Continue from the original approval to verify files already recorded.",
  "main.directDelivery.publishConflict": "The original project file has changed or its path conflicts: {path}. Check the project before deciding again.",
  "main.directDelivery.publishCandidateChanged": "The verified candidate file has changed: {path}",
  "main.directDelivery.publishReceiptMismatch": "The delivery receipt does not match the current approval.",
  "main.directDelivery.publishOtherActive": "Another file delivery remains open for this project. Check that delivery first.",
  "main.directDelivery.publishIntentMismatch": "The recorded file write does not match the approval.",
  "main.directDelivery.linkedWorkspace": "The workspace contains a link or redirection.",
  "main.directDelivery.invalidWorkspaceName": "The workspace directory name is invalid.",
  "main.directDelivery.unsafeFile": "The file is linked, redirected, or exceeds the size limit.",
  "main.directDelivery.fileChangedWhileReading": "The file changed while it was being read.",
  "main.directDelivery.recordChanged": "The recorded work order contents have changed.",
  "main.directDelivery.fileContentsMismatch": "The stored file does not match the expected contents.",
  "main.directDelivery.restrictedFilePath": "The path is outside the permitted project files: {path}",
  "main.directDelivery.invalidFileInventory": "The file inventory has an invalid path, conflict, or unsupported size.",
  "main.directDelivery.directoryConflict": "Directory names or file types conflict.",
  "main.directDelivery.projectInventoryLimit": "The project exceeds the local file inventory limit.",
  "main.directDelivery.workspaceChangedWhileScanning": "The project directory changed during the scan.",
  "main.directDelivery.projectInventoryUnsupported": "The project contains unsupported paths or exceeds the file inventory limit.",
  "main.directDelivery.fileChangedWhileScanning": "The file changed during the scan.",
  "main.directDelivery.fileAuthorizationChanged": "Project or work order authorization changed. Reopen the original work order to continue.",
  "main.directDelivery.fileVerificationFailed": "The local work order files could not be verified.",
  "main.directDelivery.fileOperationInvalid": "The work order operation has no verifiable identifier.",
  "main.directDelivery.workerNoChange": "The Worker has no file changes to hand back.",
  "main.directDelivery.workerOutsideScope": "Changes exceed the approved write scope. Ask the original Worker to correct them and hand them back again.",
  "main.directDelivery.workerWriteReceiptInvalid": "The governed write receipt has an invalid path or digest. Ask the original owner to verify it before continuing.",
  "main.directDelivery.workerWriteReceiptMismatch": "The file differs from the last formal write receipt for this work order: {path}. Ask the original owner to verify it before continuing.",
  "main.directDelivery.fileDigestInvalid": "The stored file has an invalid digest.",
  "main.directDelivery.fileReadbackMismatch": "The stored file readback does not match: {path}",
  "main.directDelivery.fileSnapshotMismatch": "The recorded file baseline or candidate could not be verified.",
  "main.directDelivery.workerOperationInvalid": "The Worker operation has no verifiable identifier.",
  "main.directDelivery.workerBindingDrift": "The Worker directory or authorization does not match the original work order.",
  "main.directDelivery.workerHandbackInvalid": "The original Worker handback could not be verified.",
  "main.directDelivery.archivedHandbackMismatch": "The archived handback must come from the original work item in this project delivery.",
  "main.directDelivery.archivedHandbackDrift": "The archived handback’s write scope or original file has changed: {path}",
  "main.directDelivery.candidateOutsideScope": "The candidate contains no deliverable changes, or its changes exceed the approved write scope.",
  "main.directDelivery.fileOperationBusy": "The original work order is still processing a file operation.",
  "main.directDelivery.privateWorkspaceOverlap": "The project and the application’s private workspace must be separate.",
  "main.directDelivery.workerWriteScopeInvalid": "The Worker order has no valid approved write scope.",
  "main.directDelivery.workerCopyConflict": "The Worker copy does not match the approved baseline.",
  "main.directDelivery.workerBaselineMismatch": "The Worker handback refers to a different file baseline.",
  "main.directDelivery.workerSettlementMismatch": "The existing handback could not be verified against the original work copy.",
  "main.directDelivery.workerIntegrationEmpty": "There are no Worker handbacks to integrate for this round.",
  "main.directDelivery.workerIntegrationBaseline": "Worker handbacks must use the current project baseline and come from separate work orders.",
  "main.directDelivery.workerIntegrationConflict": "Worker handbacks conflict on this file: {path}",
  "main.directDelivery.candidateEvidencePathInvalid": "The candidate evidence path is outside the verifiable scope.",
  "main.directDelivery.publishApprovalMismatch": "Delivery approval must bind the same contract, verification report, and candidate files.",
  "main.directDelivery.candidateFileMissing": "The stored candidate file is missing: {path}",
  "main.directDelivery.workOrderChanged": "The project or work order has changed.",
  "main.directDelivery.roleUnavailable": "This role is unavailable for the current delivery.",
  "main.directDelivery.roleTurnAborted": "This turn’s work order was canceled.",
  "main.directDelivery.roleReportInvalid": "No usable handback was received, or the handback exceeded the length limit.",
  "main.directDelivery.roleTurnUnsettled": "The session ended before this turn settled.",
  "main.directDelivery.roleModelInterrupted": "The model request was interrupted before a verifiable handback was received.",
  "main.directDelivery.roleModelUnavailable": "The selected model could not start. Check the runtime settings.",
  "main.directDelivery.workerPathLength": "The application data directory cannot provide a short enough Worker path ({length} characters, limit {limit}).",
  "main.directDelivery.windowsWorkerRootOverlap": "The Windows Worker copy must be separate from the project and the application data directory.",
  "main.directDelivery.windowsWorkerRootUnavailable": "LocalAppData is unavailable for the current Windows user. A secure short Worker directory could not be created.",
  "main.directDelivery.workerWorkspaceMismatch": "The actual Worker directory does not match the original work order.",
  "main.directDelivery.workerWorkspaceRecordInvalid": "The original Worker directory record is invalid.",
  "main.directDelivery.workerWorkspaceMissing": "The original Worker directory could not be found.",
  "main.directDelivery.workerWorkspaceMoved": "The original Worker directory was moved or replaced.",
  "main.directDelivery.workerWorkspaceAccessDenied": "Access unavailable",
  "main.directDelivery.workerWorkspaceCreateFailed": "A secure short Worker directory could not be created in the current user’s LocalAppData ({reason}).",
  "main.directDelivery.workOrderUnsettled": "The application could not settle this work order.",
  "main.directDelivery.failureModelErrorCode": "Model request error code: {code}",
  "main.directDelivery.failureModelAttempts": "ANS request attempts: {count}",
  "main.directDelivery.failureModelTimeoutStage": "Request timeout stage: {stage}",
  "main.directDelivery.failureNotReplayable": "The original model request cannot be replayed directly.",
  "main.directDelivery.roleTimedOut": "This turn timed out",
  "main.directDelivery.roleRequestFirstByteTimeout": "This request timed out waiting for the first byte",
  "main.directDelivery.roleRequestIdleTimeout": "This request timed out while waiting for the response to resume",
  "main.directDelivery.repairDependencyOrder": "Rework dependencies in the original contract could not be ordered.",
  "main.directDelivery.repairFileMissing": "Missing file",
  "main.directDelivery.repairEvidenceStalled": "Original work orders {orders} · Files and receipts provide no new evidence · {proofs}",
  "main.directDelivery.repairEvidenceFingerprint": "Evidence {fingerprint}",
  "main.directDelivery.workerDeadline": "The worker reached the app's {minutes}-minute time limit. This turn was stopped.",
  "main.directDelivery.workerClaudeRequestIncomplete": "The Claude model request did not complete.",
  "main.directDelivery.workerSdkRetries": "Claude SDK retries recorded for this model turn: {count}.",
  "main.directDelivery.workerSdkRetriesWithStatus": "Claude SDK retries recorded for this model turn: {count}. The most recent retry returned HTTP {status}.",
  "main.directDelivery.workerAttempts": "Work order attempts: {attempts}. Retries of the original work order: {retries}.",
  "main.directDelivery.workerRetainedWrites": "Successful write receipts retained: {writes} across {files} files.",
  "main.directDelivery.workerContinueWithReceipts": "Retrying keeps the original isolated workspace and saved files. A new worker session will verify completed work and finish the remaining items.",
  "main.directDelivery.assignmentRetryItems": "Full list of work order IDs assigned in this turn: {items}",
  "main.directDelivery.assignmentRetryProblem": "Most recent validation error: {detail}",
  "main.directDelivery.assignmentRetryExplanation": "Retrying will correct the report format in the original work order and dispatch this batch.",
  "main.directDelivery.verificationRetryExplanation": "Resume the original verification work order. The app checks the candidate, contract, and receipts for retained items, then asks the original verification role to report the remaining items.",
  "main.directDelivery.verificationFormatFailure": "The verification report failed validation: {detail}",
  "main.directDelivery.commandArtifactVerified": "The application verified command artifact {path} · {size} bytes · SHA-256 {sha256}",
  "main.directDelivery.commandArtifactReceiptMissing": "Work item artifact {path} lacks a verifiable receipt matching the current candidate.",
  "main.directDelivery.verificationInvestigateHint": "You can investigate once more within the original approved scope. Specify which check or fix you would change.",
  "main.directDelivery.verificationBaselineHint": "The app checked the original baseline and candidate. Verification can review the file differences once more and reuse passed items and self-test receipts that are still valid.",
  "main.directDelivery.verificationRecoveryUnavailable": "No repair or evidence work order is available for automatic dispatch. Return to Planning for a revision or end the delivery and keep the report.",
  "main.directDelivery.verificationInvestigate": "Submit a new approach and investigate once",
  "main.directDelivery.verificationWithBaseline": "Resume verification with baseline evidence",
  "main.directDelivery.verificationBaselineChanged": "The original verification candidate or baseline has changed, or verification has already resumed for this candidate.",
  "main.directDelivery.verificationInvestigationUnavailable": "There is no applicable work order for the original owner, or the investigation does not specify a different approach.",
  "main.directDelivery.repairDispatchUnavailable": "The current rework plan cannot dispatch additional work.",
  "main.directDelivery.repairBatchChanged": "The original rework batch has changed.",
  "main.directDelivery.repairDispatchBatchChanged": "The original rework dispatch batch has changed.",
  "main.directDelivery.repairDispatchOutsideBatch": "The rework dispatch falls outside the approved batch.",
  "main.directDelivery.workerContinuationWorkspaceChanged": "The original worker workspace has changed. The original work order cannot continue.",
  "main.directDelivery.workerContinuationWriteChanged": "A file written successfully by the original worker has changed. The original work order cannot continue.",
  "main.directDelivery.repairHandbackBatchChanged": "The original rework report batch has changed.",
  "main.directDelivery.repairWorkOrdersMissing": "Work order records are missing from the original rework batch.",
  "main.directDelivery.repairHandbacksMissing": "Report records are missing from the original rework batch.",
  "main.directDelivery.selectProjectDirectory": "Select a project directory.",
  "main.directDelivery.invalidProjectDirectory": "The project must point to a real directory.",
  "main.directDelivery.projectSwitched": "The project has changed. Continue in the original project.",
  "main.directDelivery.noAssignableWork": "No work items are available to assign.",
  "main.directDelivery.assignEvidenceRepair": "Arrange evidence collection with the original owners",
  "main.directDelivery.assignApprovedWork": "Organize the approved work items",
  "main.directDelivery.contractFormatRetry": "The execution contract format is still invalid. Reopen the original work order with its draft and field errors for another revision.",
  "main.directDelivery.contractFormatExhausted": "The extra revision was used and the execution contract still fails format validation. Close and keep the record, or provide more detail and plan again.",
  "main.directDelivery.reviseOriginalDraft": "Continue revising the original draft",
  "main.directDelivery.closeAndKeepRecord": "Close and keep the record",
  "main.directDelivery.writebackNeedsReview": "Resolve the conflicts in the report, then resume writeback from this work order.",
  "main.directDelivery.workOrderAttention": "This work order needs a decision.",
  "main.directDelivery.continueWriteback": "Check and resume writeback",
  "main.directDelivery.retryOriginalWorkOrder": "Retry from the original work order",
  "main.directDelivery.returnToPlanning": "Return to Planning to revise the contract",
  "main.directDelivery.endDelivery": "End delivery",
  "main.directDelivery.independentVerificationDefects": "Independent verification found defects.",
  "main.directDelivery.independentVerificationMissingEvidence": "Independent verification found missing evidence. Choose how to proceed.",
  "main.directDelivery.originalOwnerRework": "Have the original owner rework it",
  "main.directDelivery.originalOwnerEvidence": "Ask the original owner for evidence",
  "main.directDelivery.acceptUnverified": "Accept these unverified items",
  "main.directDelivery.verificationSettled": "Verification is settled. Approval will write the following candidate files back to the project.",
  "main.directDelivery.verificationPassed": "Passed",
  "main.directDelivery.verificationUnverified": "Unverified",
  "main.directDelivery.acceptedUnverifiedPrefix": "Explicitly accepted as unverified: ",
  "main.directDelivery.verificationCandidatePrefix": "Verification candidate: ",
  "main.directDelivery.deliveryDigestPrefix": "Delivery digest: ",
  "main.directDelivery.approveWriteback": "Approve writeback and deliver",
  "main.directDelivery.returnToExecution": "Return to Execution",
  "main.directDelivery.invalidRequirement": "Enter a valid project requirement (at most 32,000 characters).",
  "main.directDelivery.invalidRequirementAttachments": "The requirement attachments are invalid or exceed the size limit.",
  "main.directDelivery.originalProjectRedirected": "The original project path now points to a different directory.",
  "main.directDelivery.originalWorkOrderChanged": "The original work order has changed.",
  "main.directDelivery.deliveryRequestMismatch": "The request does not match the current delivery.",
  "main.directDelivery.noteLengthLimit": "The note must be at most 6,000 characters.",
  "main.directDelivery.formatRevisionAlreadyUsed": "The original work order has already used its one additional format revision.",
  "main.directDelivery.writebackStarted": "Writeback has already started. Continue from the original writeback order.",
  "main.directDelivery.customerNotePrefix": "Customer note: ",
  "main.directDelivery.noMissingEvidence": "There is no outstanding missing evidence to resolve.",
  "main.directDelivery.noApprovedOwner": "There is no approved file owner. Submit a contract revision.",
  "main.directDelivery.decisionInsufficientRecords": "The records are insufficient to apply this decision.",
  "main.directDelivery.handbackInterrupted": "The previous request may have reached the model, but the application has no verifiable handback. Check it and retry from the original work order.",
  "main.directDelivery.workOrderNoLongerCurrent": "The work order is no longer current.",
  "main.directDelivery.contractHandback": "The execution contract was handed back and awaits a decision to begin.",
  "main.directDelivery.contractReusesRoles": "The execution contract was handed back and reuses this project’s approved roles and write scope.",
  "main.directDelivery.pendingWorkMessageChanged": "The work order message awaiting review has changed.",
  "main.directDelivery.workMessageReviewed": "Planning handed back its review of the message received during execution.",
  "main.directDelivery.confirmedWorkChangeChanged": "The confirmed work order revision has changed.",
  "main.directDelivery.recoveredHandback": "The original work order’s verifiable handback was restored.",
  "main.directDelivery.reviewRevisedRolesAndCandidate": "Verify revised role permissions and the candidate",
  "main.directDelivery.approvedContractMissing": "There is no approved execution contract.",
  "main.directDelivery.contractDigestChanged": "The execution contract digest has changed.",
  "main.directDelivery.roleApprovalUnverifiable": "The source of the project's role approvals could not be verified.",
  "main.directDelivery.projectBaselineVerified": "Role cards, boundaries, and the project file baseline were verified.",
  "main.directDelivery.verifyRevisedCandidate": "Independently verify the revised candidate and self-test evidence",
  "main.directDelivery.workOrderNotInContract": "The work order is not recorded in the approved contract.",
  "main.directDelivery.executionCandidateChanged": "The execution work order’s candidate has changed.",
  "main.directDelivery.assignmentHandback": "Execution handed back the work assignments.",
  "main.directDelivery.selfTestRepairPrefix": "Complete self-test evidence for ",
  "main.directDelivery.implementationPrefix": "Implement and self-test ",
  "main.directDelivery.writeNotAuthorized": "This work order does not authorize the file write.",
  "main.directDelivery.writeOperationRejected": "The write operation identifier has already been used, or the write limit was exceeded.",
  "main.directDelivery.writeReceiptChanged": "The write receipt has changed.",
  "main.directDelivery.workerBaselineOrOwnerMismatch": "The Worker order does not match the current baseline or file owner.",
  "main.directDelivery.noSelfTestInputs": "This work order has no missing self-test inputs that can be verified.",
  "main.directDelivery.reportCorrectionOnly": "This turn can only correct the handback format.",
  "main.directDelivery.verifyAdditionalEvidence": "Verify the supplemental evidence",
  "main.directDelivery.integrateHandbacks": "Verify and integrate the file handbacks",
  "main.directDelivery.integrationWorkOrdersMissing": "Candidate integration has no verifiable work orders for this round.",
  "main.directDelivery.candidateLocked": "The candidate files were locked.",
  "main.directDelivery.verifyCandidate": "Independently verify the candidate and self-test evidence",
  "main.directDelivery.verificationCandidateChanged": "The candidate for independent verification has changed.",
  "main.directDelivery.formalDeliveryApprovalMissing": "There is no formal delivery approval bound to this candidate, report, and evidence disposition.",
  "main.directDelivery.writebackReceiptGenerated": "The writeback receipt was generated. Settle it from the original work order.",
  "main.directDelivery.deliveryApprovalChanged": "The delivery approval or original work order has changed.",
  "main.directDelivery.projectWritebackVerified": "The project files and delivery receipt were verified.",
  "main.directDelivery.deliveredWithUnverified": "Delivered. The receipt records the unverified items that were accepted.",
  "main.directDelivery.deliveredVerified": "Delivered. The candidate files and verification evidence were checked.",
  "main.durableWorkflow.retiredPathAArchiveOnly": "Legacy Path A is available for historical review only.",
  "main.durableWorkflow.recoveryReplyOnly": "This turn accepts only a reply to the blocker. Use the original formal entry to request authorization.",
  "main.durableWorkflow.verifiedWorktreeRequired": "The current role has no verified original worktree. Files and Git state remain untouched.",
  "main.durableWorkflow.retiredWorktreeOrder": "This isolated work order has been retired.",
  "main.durableWorkflow.enterOriginalRequirement": "Enter your original request in the current project’s main window to start.",
  "main.durableWorkflow.settleProjectBeforeStart": "Complete the turn, decision, or run still in progress before starting.",
  "main.durableWorkflow.startProjectChanged": "The current project or its starting window has changed.",
  "ui.decisionDialog.directReply": "Reply directly",
  "ui.decisionDialog.directReplySubmit": "Submit reply",
  "ui.decisionDialog.clearSelection": "Clear selection",
  "ui.decisionDialog.directReplyInvalid": "Enter a reply of 1–4000 characters. Line breaks are allowed. Remove any unsupported control characters.",
  "ui.decisionDialog.correction": "Correction",
  "ui.decisionDialog.correctionInvalid": "Enter the row number, AC-number ID, complete correction clause (up to 256 characters) and return reason (up to 1024 characters).",
  "ui.decisionDialog.contractRevisionNote": "Revision feedback (optional)",
  "ui.decisionDialog.contractRevisionSubmit": "Return with feedback",
  "ui.durableWorkflow.milestone.contract": "Execution contract",
  "ui.durableWorkflow.milestone.team": "Team preparation",
  "ui.durableWorkflow.milestone.implementation": "Implementation and rework",
  "ui.durableWorkflow.milestone.verification": "Independent review and delivery",
  "ui.durableWorkflow.acceptedMissingEvidence": "Customer accepted as unverified",
  "ui.durableWorkflow.acceptedMissingDecision": "Customer decision",
  "ui.durableWorkflow.acceptedMissingExistingEvidence": "Existing evidence",
  "ui.durableWorkflow.formalRecovery.open": "Resume evidence report",
  "ui.durableWorkflow.formalRecovery.confirm": "Confirm recovery",
  "ui.durableWorkflow.formalRecovery.ask": "Resume the original evidence report task using the existing test receipts.",
  "ui.durableWorkflow.formalRecovery.starting": "Starting recovery",
  "ui.durableWorkflow.formalRecovery.running": "Original evidence task resumed",
  "ui.durableWorkflow.formalRecovery.failed": "Recovery failed",
  "main.durableWorkflow.evidenceReverificationUnavailable": "There is no single original A11 evidence handback to re-verify in this project.",
  "main.durableWorkflow.blockedReplyUnavailable": "There is no single blocker reply or decision card to open in this project.",
  "main.durableWorkflow.blockedReplyNotCurrent": "Reply in the staff chat of the selected project’s main window.",
  "main.durableWorkflow.blockedReplyInvalid": "Submit nonempty text on its own, up to 4,000 characters. Omit images and other attachments.",
  "main.durableWorkflow.acceptedMissingEvidenceTitle": "Confirm acceptable missing evidence one item at a time",
  "main.durableWorkflow.acceptedMissingEvidenceQuestion": "Select only the items you agree to accept as unverified. The current issued requirements still apply to every unselected item.",
  "main.durableWorkflow.issuedStandardPrefix": "Current issued standard: ",
  "main.durableWorkflow.candidatePrefix": "Candidate: ",
  "main.durableWorkflow.evidenceGenerationSuffix": ") · Evidence generation ",
  "main.durableWorkflow.evidenceSourcePrefix": "Evidence source: ",
  "main.durableWorkflow.issuedPathsPrefix": "Issued paths: ",
  "main.durableWorkflow.missingEvidencePrefix": "Missing evidence: ",
  "main.durableWorkflow.existingEvidencePrefix": "Existing evidence: ",
  "main.durableWorkflow.noExistingEvidence": "None",
  "main.durableWorkflow.missingImpactPrefix": "Impact: ",
  "main.durableWorkflow.acceptedMissingEvidenceStale": "The project’s evidence checklist changed. Reopen the decision card.",
  "main.durableWorkflow.blockedReplyTitle": "Reply to the current blocker",
  "main.durableWorkflow.blockedRevisionBudgetUsed": "A11 evidence decision · Revision limit reached",
  "main.durableWorkflow.blockedReplyStaffHint": "\nYou can also reply in the current project’s staff chat to message the current owner.",
  "main.durableWorkflow.blockedReplyDirectHint": "\nYou can also reply directly to message the current owner.",
  "main.durableWorkflow.blockedReplyWaitingHint": "\nWhile waiting, enter {command} in the current project’s staff chat.",
  "main.durableWorkflow.blockedReplyWaitingSummary": "\nOriginal disposition: Keep the original standard and wait.\n",
  "main.durableWorkflow.blockedReplyWaitingFooter": "\nOriginal disposition: Keep the original standard and wait.",
  "main.durableWorkflow.blockedReverificationCommand": "\nIn the current project’s staff chat, enter {command} by itself.",
  "main.durableWorkflow.blockedDirectReply": "Reply directly",
  "main.durableWorkflow.blockedDirectReplyHelp": "Send a single message to the current owner. The original reply is recorded in reason.",
  "main.durableWorkflow.reverificationRemainingPrefix": "The original evidence receipts were re-verified against the issued standard. There are ",
  "main.durableWorkflow.reverificationRemainingSuffix": " items left to resolve.",
  "main.durableWorkflow.reverificationReady": "The original receipts were re-verified against the issued standard. Follow the original evidence process to close this work.",
  "main.durableWorkflow.chooseAcceptableMissingEvidence": "Select which missing evidence to accept",
  "main.durableWorkflow.openEvidenceChecklist": "Open the item-by-item checklist.",
  "main.durableWorkflow.originalDispositionOptions": "View the original decision options",
  "main.durableWorkflow.openCurrentDisposition": "Open the current decision options in this project’s main window.",
  "main.durableWorkflow.signExecutionContract": "Sign the execution contract",
  "main.durableWorkflow.approveExecutionContractQuestion": "Do you approve this execution contract and the work scope it lists?",
  "main.durableWorkflow.approveExecutionContract": "Approve the contract",
  "main.durableWorkflow.reviseExecutionContract": "Request revisions",
  "main.durableWorkflow.rejectExecutionContract": "Reject the contract",
  "main.durableWorkflow.executionContractProject": "Project: {project}",
  "main.durableWorkflow.executionContractOriginalInput": "Original request {inputId} · SHA-256 {digest}",
  "main.durableWorkflow.executionContractSignedVersion": "Execution contract version {generation} · SHA-256 {digest}",
  "main.durableWorkflow.executionContractRoleFiles": "Role files and digests to generate after approval",
  "main.durableWorkflow.executionContractEvidenceCapabilities": "Available evidence capabilities",
  "main.durableWorkflow.executionContractReviewStale": "The current contract or its approval basis has changed.",
  "main.durableWorkflow.executionContractReviewCurrentProject": "Review this execution contract in the current project’s main window.",
  "main.durableWorkflow.executionContractDecisionNotAccepted": "The current contract decision was not accepted.",
  "main.durableWorkflow.evidenceReviewCloseOnly": "This turn only closes the evidence review. Use the original formal work order closure and handback.",
  "main.durableWorkflow.currentIntegrationNotHandled": "The integration receipt for the current candidate was not processed.",
  "main.durableWorkflow.integrationDispatchEvidenceMissing": "Closed implementation tasks lack proof of delivery from the actual coordinator turn. Integration cannot proceed.",
  "main.durableWorkflow.workerSignedScopeRequired": "Specify the signed work item, its original owner, and its complete literal write scope.",
  "main.durableWorkflow.coordinatorTurnChanged": "The original coordinator turn has changed.",
  "main.durableWorkflow.retiredOrderCannotDispatch": "A retired work order cannot be assigned.",
  "main.durableWorkflow.reserveIsolatedWorker": "Isolated work order {taskId} was reserved for the original owner of work item {itemId}.",
  "main.durableWorkflow.contractPlannerTurnRequired": "The current assigned Planner turn must submit the execution contract.",
  "main.durableWorkflow.implementationSummaryTurnRequired": "The current assigned and approved coordinator turn must submit the formal implementation summary.",
  "main.durableWorkflow.implementationClosureRequired": "Some work items or same-baseline integration receipts remain open. Check the actual work orders and candidate before submitting a summary.",
  "main.durableWorkflow.baselineOperationsTurnRequired": "Preparing the baseline requires the currently assigned A9 Operations turn.",
  "main.durableWorkflow.baselineUnsupportedFields": "Fixed A9 does not accept runId or baseDigest.",
  "main.durableWorkflow.baselineOperationBusy": "The baseline operation is running. Continue from the original operation to verify it.",
  "main.durableWorkflow.baselineOperationConflict": "A baseline operation awaits verification. Only the original operation and team plan can be checked.",
  "main.durableWorkflow.baselineCorrectionConflict": "Only the same team plan version can be corrected. The original baseline needs proof that it never started, and the repository must still match its initial state.",
  "main.durableWorkflow.baselineReconciliationRequired": "Verify the original baseline’s Git state or receipt. Keep the workspace and original operation.",
  "main.durableWorkflow.baselinePlanDrift": "The Operations turn, submitted plan, approval basis, or initial Git state changed. Baseline writing did not start.",
  "main.durableWorkflow.baselineBeforeWriteDrift": "The project, issuance, or role files changed before the baseline operation began.",
  "main.durableWorkflow.baselinePreparingDrift": "The project, issuance, or role files changed during baseline preparation.",
  "main.durableWorkflow.baselineUncommittedChanges": "The workspace has {tracked} tracked changes and {untracked} untracked files. Check the original workspace.",
  "main.durableWorkflow.baselineBeforeBranchDrift": "The project, issuance, or role files changed before the work branch could be created.",
  "main.durableWorkflow.plannerOriginalDraftUnavailable": "The Planner could not verify the draft originally returned for formatting. Dispatch was paused.",
  "main.durableWorkflow.historicalWaitReplyHint": "The historical workflow is still waiting. Enter {command} in the current project’s staff chat to open a separate reply card.",
  "main.durableWorkflow.pendingFormalRevision": "A formal revision is pending ({path}). Complete its original approval, then re-verify against the issued standard.",
  "main.durableWorkflow.blockedReplyCommandHint": "There is no single A11 blocker that can receive this reply. Check the current decision or enter {command} in the staff chat.",
  "main.durableWorkflow.reverifiedHistoryCount": "The review references {count} historical evidence records, each with its source and actual execution.",
} satisfies Record<MessageKey, MessageTemplate>;
