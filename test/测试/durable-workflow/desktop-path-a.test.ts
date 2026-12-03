import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rename, symlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { ACCEPT_MISSING_EVIDENCE_OPTION, MERGE_MAIN_OPTION_IDS, OTHER_EVIDENCE_ACTIONS_OPTION } from "../../../app/desktop/customer-input.ts";
import { WORKFLOW_START_OPTION_IDS } from "../../../app/desktop/workflow-chief-start.ts";
import type { ShellJudgeResultPayload } from "../../../app/desktop/operator-channel.ts";
import type { A11IndexExpectation } from "../../../app/desktop/workflow-git.ts";
import { readRoleLog } from "../../../src/common/编排/role-log.ts";
import { appendTaskEvent, readTaskState, taskEvent } from "../../../src/common/编排/task-state.ts";
import { loadLatestRoster, proposalDecisionChoiceId, rosterDirectoriesFor } from "../../../src/common/编排/workflow-preconditions.ts";
import { readBasisLedger } from "../../../src/common/编排/workflow-service.ts";
import { DEFAULT_EVIDENCE_COLLECTOR, documentRevisionCorrectionModelKey, evidenceFormalRecoveryModelKey, evidenceHandbackModelKey, type DurableAcceptanceWorkspaceBrowserCaptureReceipt, type DurableAcceptanceWorkspaceEvidenceReceipt, type DurableAcceptanceWorkspaceRunReceipt,
  type DurableEvidenceWorkOrder, type DurableImplementationSelfTest, type DurableInstanceRef, type DurableVerificationRequirement,
  type DurableWorkflowRecoveryCheckpoint } from "../../../src/model/durable-workflow.ts";
import type { AcceptanceEnvironmentReviewScope, AcceptanceWorkspaceReviewScope, ImplementationSelfTestObservation,
  ShellJudgeRequest } from "../../../src/model/runtime.ts";
import type { StoredInstance } from "../../../src/provider/durable-workflow/public.ts";
import { legacyPathA, legacyPathADirectA1, legacyPathAWorkflowOwned, pathAV7Source } from "../../编排/durable-workflow/fixture.ts";
import { app, businessDb, daprdListener, daprExecutionHistory, decideBounded, emptyFixture, evidenceCollectorRoleFiles, fixture as governedFixture, git, historicalR19Resources, modelFixture, resourceRoot, sqliteSnapshot,
  successful, target, until, unwrap, workflowShellFixture, workflowShellManifest, workflowShellScript, workflowShellSource,
  write, type Log, type ModelTurn } from "./fixture.ts";

const windowsDapr = { skip: !resourceRoot && "Set ANS_W5_DAPR_ROOT to the verified Windows bundle resources", timeout: 300_000 };
const legacyFlowId = "snake";
const goal = "Build one local threshold module";
const baselineInterruption = "w5-a9-after-git-before-effect";
const a9ApprovedFiles = [target, "src/time/format.ts"] as const;
const a9UnapprovedRoots = ["src/core/", "src/time/"] as const;
const lightweightDecision = "acceptanceIntensity=lightweight；运行期未验证（静态证据接受）";
const outsideStandard = "src/core/unauthorized-standard.ts";
const legacyADefinitionDigest = "5720643fd48f2660bf0ade4c82125fa364c235125b0f54c99adcb687a7b6da6d";
const legacyADirectA1Digest = "aeb738d3b45eb3222558a9db1f495145e8aeb20c05d7e18909100567f83b132f";
const sha256 = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");
const r21HistoricalFlow = "intake-4e55ecfb812ea6ae72e65d7b";
const r21HistoricalProject = process.env.ANS_R21_R20_PROJECT;
const r21HistoricalSnapshot = process.env.ANS_R21_R20_SNAPSHOT;
const r21HistoricalPaths: Readonly<Record<string, string>> = {
  [`docs/contracts/${r21HistoricalFlow}-architecture-v1.md`]: "0782ce8b6bb9bba48309d38d875c012868eef5a644aa6ceea7d4b7bec06c7b27",
  [`docs/product/${r21HistoricalFlow}-intent-v1.md`]: "b8f23ace32d9abc00dc45e30e73a37e7c65e4d10b560e8b36643590e1db83967",
  [`docs/proposals/${r21HistoricalFlow}-modules-v1.md`]: "259dcc17986754530a36d5a1c9716e4565233956aa4bd667181dc5b97ab206e1",
  [`docs/proposals/${r21HistoricalFlow}-proposal-v1.md`]: "46eaaaf74c8e376ce9cc4aff0e62c58d0ad87ecd1d6b584e67b2232c6453db9c",
  [`docs/proposals/${r21HistoricalFlow}-roster-v1.md`]: "a9c07eaad735154e3fa82ba8e713af6a26cb1f4925b78643b780b14359093055",
};

test("R21 exact historical A5 bytes compare frozen-context and unbound project-state readers", {
  skip: !(r21HistoricalProject && r21HistoricalSnapshot) && "Requires read-only R20 A5 documents and its snapshot",
}, async t => {
  assert.ok(r21HistoricalProject && r21HistoricalSnapshot);
  const originalFiles = Object.entries(r21HistoricalPaths);
  const snapshotBytes = await readFile(r21HistoricalSnapshot);
  assert.equal(sha256(snapshotBytes), "5e130a0c109de78132a00ff41070145bf3c82a46f19a5fecfdd3ba6cdf8a67cd");
  const snapshot = JSON.parse(snapshotBytes.toString("utf8"));
  assert.equal(snapshot.id, "dw-1167ece4ac1dd8c3b6eeb13cdd18867777db");
  assert.equal(snapshot.flowId, r21HistoricalFlow);
  assert.equal(snapshot.status, "blocked");
  t.after(async () => {
    assert.equal(sha256(await readFile(r21HistoricalSnapshot)), sha256(snapshotBytes));
    for (const [relative, expected] of originalFiles) assert.equal(sha256(await readFile(path.join(r21HistoricalProject, relative))), expected);
  });
  const f = await emptyFixture();
  for (const [relative, expected] of originalFiles) {
    const target = path.join(f.root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(r21HistoricalProject, relative), target);
    assert.equal(sha256(await readFile(target)), expected);
  }
  const focus = await appendTaskEvent(f.root, taskEvent("project.focus", { flowId: r21HistoricalFlow, roleId: "chief" }));
  assert.equal(focus.ok, true, JSON.stringify(focus));
  const resources = process.env.ANS_W5_APP_RESOURCES;
  const { buildProjectStateView } = resources
    ? await import(pathToFileURL(path.join(resources, "app", "src", "common", "编排", "project-state.ts")).href) as typeof import("../../../src/common/编排/project-state.ts")
    : await import("../../../src/common/编排/project-state.ts");
  const denied = (view: Awaited<ReturnType<typeof buildProjectStateView>>, flow = r21HistoricalFlow) =>
    view.blockers.filter(item => item.kind === "reference-invalid" && item.flowId === flow).map(item => item.id).sort();
  const exactIds = [`reference-invalid:${r21HistoricalFlow}:modules`, `reference-invalid:${r21HistoricalFlow}:roster`];
  const roleForFlow = (flowId: string) => flowId === r21HistoricalFlow ? DEFAULT_EVIDENCE_COLLECTOR : undefined;
  const noAuthority = await buildProjectStateView(f.root, { flowId: r21HistoricalFlow, full: true });
  const frozen = await buildProjectStateView(f.root, { flowId: r21HistoricalFlow, full: true, evidenceCollectorRoleIdForFlow: roleForFlow });
  assert.deepEqual(denied(noAuthority), exactIds);
  const baseline = process.env.ANS_R21_EXPECT_R20 === "1";
  assert.deepEqual(denied(frozen), baseline ? exactIds : []);
  for (const [relative, expected] of originalFiles) assert.equal(sha256(await readFile(path.join(f.root, relative))), expected);
  t.diagnostic(JSON.stringify({ event: "r21-exact-a5-documents-builder-calibration", snapshot: sha256(snapshotBytes), sourceFlow: r21HistoricalFlow,
    originalFiles, noAuthority: noAuthority.blockers, frozen: frozen.blockers, controlledAuthorityInput: true, resources }));
  if (baseline) return;
  const incorrect = await buildProjectStateView(f.root, { flowId: r21HistoricalFlow, full: true,
    evidenceCollectorRoleIdForFlow: () => "fixture-wrong-owner" });
  assert.deepEqual(denied(incorrect), exactIds);
  const foreign = "intake-aaaaaaaaaaaaaaaaaaaaaaaa";
  const mappedFiles = [];
  for (const [relative, originalSha] of originalFiles) {
    const text = (await readFile(path.join(f.root, relative), "utf8")).replaceAll(r21HistoricalFlow, foreign);
    const relativeMapped = relative.replaceAll(r21HistoricalFlow, foreign);
    await write(f.root, relativeMapped, text);
    mappedFiles.push({ relative, originalSha, relativeMapped, mappedSha: sha256(text) });
  }
  const allFlows = await buildProjectStateView(f.root, { full: true, evidenceCollectorRoleIdForFlow: roleForFlow });
  const wrongFlow = await buildProjectStateView(f.root, { flowId: foreign, evidenceCollectorRoleIdForFlow: roleForFlow });
  assert.deepEqual(denied(allFlows), []);
  assert.deepEqual(denied(allFlows, foreign), [`reference-invalid:${foreign}:modules`, `reference-invalid:${foreign}:roster`]);
  assert.deepEqual(denied(wrongFlow, foreign), denied(allFlows, foreign));
  const foreignProject = await emptyFixture();
  for (const [relative] of originalFiles) await write(foreignProject.root, relative, await readFile(path.join(f.root, relative), "utf8"));
  assert.deepEqual(denied(await buildProjectStateView(foreignProject.root, { full: true })), exactIds);
  const changed = [];
  for (const variant of [
    { name: "shared-owner", mutate: (text: string, relative: string) => relative.includes("-roster-")
      ? text.replaceAll("modules: [race-core, race-3d]", "modules: [race-core, race-3d, acceptance-evidence]") : text },
    { name: "wrong-owner", mutate: (text: string, relative: string) => relative.includes("-roster-")
      ? text.replaceAll(DEFAULT_EVIDENCE_COLLECTOR, "fixture-wrong-owner") : text },
    { name: "category-change", mutate: (text: string) => text.replaceAll("category: evidence", "category: core") },
    { name: "widened-directory", mutate: (text: string) => text.replaceAll(`docs/verification/${r21HistoricalFlow}/`, "docs/verification/") },
    { name: "foreign-directory", mutate: (text: string) => text.replaceAll(`docs/verification/${r21HistoricalFlow}/`, `docs/verification/${foreign}/`) },
  ]) {
    const isolated = await emptyFixture();
    const modified = [];
    for (const [relative] of originalFiles) {
      const current = await readFile(path.join(f.root, relative), "utf8");
      const after = variant.mutate(current, relative);
      await write(isolated.root, relative, after);
      if (after !== current) modified.push({ path: relative, sha256: sha256(after) });
    }
    assert.ok(modified.length > 0);
    const rejected = await buildProjectStateView(isolated.root, { flowId: r21HistoricalFlow, full: true, evidenceCollectorRoleIdForFlow: roleForFlow });
    assert.deepEqual(denied(rejected), exactIds);
    changed.push({ name: variant.name, modified, blockers: rejected.blockers });
  }
  t.diagnostic(JSON.stringify({ event: "r21-exact-reader-keeps-flow-and-project-authority", wrongOwner: denied(incorrect),
    scopedWrongFlow: denied(wrongFlow, foreign), allFlows: allFlows.flows.map(row => row.flowId), mappedFiles, changed }));
});

const environmentEntry = "entry/index.ts";
const packageManifest = "package.json";
const packageLock = "package-lock.json";
const lockTool = "generate_package_lock";
const stagingManifest = { name: "ans-a11-staging-recovery", version: "1.0.0", private: true,
  scripts: { postinstall: "node -e \"throw new Error('A11 lifecycle script must not run')\"" } };
const revisionMarker = "R8: specify which implementation evidence Operations must preserve.";
const restoreTool = "restore_acceptance_environment";
const npmCheck = { script: "build", executable: "semver" } as const;
const acceptanceManifest = { name: "ans-native-acceptance-recovery", version: "1.0.0", private: true,
  scripts: { build: "semver 1.2.3", postinstall: "node -e \"throw new Error('Lifecycle execution is forbidden')\"" },
  devDependencies: { semver: "7.8.5" } };
const acceptanceLock = { name: acceptanceManifest.name, version: acceptanceManifest.version, lockfileVersion: 3, requires: true,
  packages: { "": { name: acceptanceManifest.name, version: acceptanceManifest.version, devDependencies: acceptanceManifest.devDependencies },
    "node_modules/semver": { version: "7.8.5", resolved: "https://registry.npmjs.org/semver/-/semver-7.8.5.tgz", dev: true,
      integrity: "sha512-Y7/KDsb8LjooZpwaqGyulO6DQlksgCncchHGk+sZIY4SBvUocMBEFH5Ur1fI4dV+Jvl0w6cjvucaIi40puRioA==",
      bin: { semver: "bin/semver.js" } } } };
const fieldCriteria = "\n## 判定方法与证据边界\n\n由独立复核者记录构建/启动指令及结果、运行环境、候选版本和实际观察结果。\n\n"
  + "- AC-2 (P0)：在声明的目标环境可启动并提交实际输出。\n";
const deliveredCriteria = "\n- AC-2 (P0)：在干净的约定环境按交付说明安装/启动并记录实际结果。\n";
const opaqueCriteria = "\n- AC-2 (P0): Verify the submitted artifact and record repeatable observations.\n";
const fieldManifest = { ...acceptanceManifest, scripts: { ...acceptanceManifest.scripts,
  build: "semver 1.2.3 && semver 2.3.4", dev: "semver 3.4.5" } };
const fieldFailingManifest = { ...fieldManifest, scripts: { ...fieldManifest.scripts,
  build: 'node -e "console.error(\'field fixture build input rejected\'); process.exit(17)" && semver 2.3.4' } };
const unsupportedManifest = { ...acceptanceManifest, scripts: { build: fieldManifest.scripts.build } };
const workspaceTool = "run_acceptance_workspace";
const workspaceInputFiles = {
  "index.html": '<!doctype html><html lang="en"><meta charset="utf-8"><title>Independent acceptance fixture</title><main>R12 candidate entry</main><script type="module" src="/entry/index.ts"></script></html>\n',
  "tsconfig.json": '{"compilerOptions":{"target":"ES2022","module":"ESNext","skipLibCheck":true,"strict":true},"include":["entry/**/*.ts","src/**/*.ts"]}\n',
};
const staticWorkspaceInputs = {
  "index.html": '<!doctype html><html lang="en"><meta charset="utf-8"><title>R12 static scene</title><link rel="stylesheet" href="./public/stage.css"><canvas id="view">Tracked WebGL scene</canvas><script type="module" src="./public/stage.js"></script></html>\n',
  "public/stage.js": 'export const canvas = document.querySelector("#view");\ncanvas?.getContext("webgl2");\n',
  "public/stage.css": 'canvas { display: block; }\n',
  "tools/server.mjs": 'import { writeFileSync } from "node:fs";\nwriteFileSync(new URL("../candidate-launcher-ran.txt", import.meta.url), "unexpected execution", { flag: "wx" });\n',
};
const browserTool = "exercise_acceptance_browser";
const browserMode = "workspace-static-browser-native";
const intentCheckMode = "workspace-static-browser-intent-check";
const r15BrowserMode = "workspace-static-browser-r15-verification";
const r15ManualScopeMode = "workspace-static-browser-r15-scope-manual";
const r15DelegatedScopeMode = "workspace-static-browser-r15-scope-delegated";
const r15SelfTestPath = "src/core/threshold.test.mjs";
const r15SelfTestArgv = ["node", "--test", r15SelfTestPath] as const;
const r16Mode = process.env.ANS_R16_A11_MODE;
const r16SeedFile = process.env.ANS_R16_A11_SEED_FILE;
const configuredR17Mode = process.env.ANS_R17_A11_MODE;
const blockedScopeFreeText = "请继续补齐原工单需要的自测回执。\n保留已批准的验收标准、交付范围和命令权限！";
const blockedScopeBusinessOptionIds = (options: readonly { id: string }[]) => options.filter(option => option.id !== "reply-text").map(option => option.id);
const r17CheckArgv = ["node", "--check", r15SelfTestPath] as const;
const r17DirectArgv = ["node", r15SelfTestPath] as const;
const r20Command = ["node", "--check", target] as const;
const a12aReworkBehaviors = ["threshold-syntax", "threshold-behavior"] as const;
const approvedThresholdCase = "approved threshold export reflects the committed module";
const correctedCollectorSummary = "Corrected the evidence format using the already verified candidate and original execution receipt.";
const evidenceDispositionReply = "Use the original per-file receipts and seek a formal disposition for the signed directory run and absent release index.";
const exhaustedRevisionReply = "Record the existing signed evidence and explain which criteria remain open without a new test or revision.";
const additionalSignedEvidenceBehavior = "Observe the separately signed upper-threshold behavior.";
const evidenceDispositionMissingPath = "src/evidence/release-index.md";
const evidenceDispositionMissingIds = ["AC-13", "AC-15", "AC-16"] as const;
const formalEvidenceRecoveryPrompt = "这是原取证工单的正式回交恢复。";
const formalEvidenceRecoverySummary = "Recovered the formal report on the current signed basis and listed each unresolved requirement.";
const receiptReuseRequest = "/复核原取证回执";
const receiptReuseReport = "The current signed standard can only use the exact cases in the original same-candidate receipts.";
const preservedRouteArtifact = { requirementId: "AC-12", path: r15SelfTestPath, source: "candidate-file" } as const;
const preservedRouteReport = "Reviewed the newly authorized candidate file. The report adds only its observed evidence.";
const withdrawRevisionOption = "withdraw-document-revision";
const withdrawalDraftNote = "This distinct unsigned draft is retained for audit after withdrawal.";
const revisionFormatPrompt = "这是同一修订工单的一次格式重提。";
const revisionLengthPrompt = "这是原修订仅有的一次行为字段长度重提。";
const revisionReceiptObligation = "若取证方取得核心属主当期回执 ID，应在 receipts.json 引用并补核";
const revisionReturnPrompt = "这是原质检修订工单的一次正式退回补正。";
const revisionReturnReason = "只补回遗漏的核心属主回执条件。其余签发行、命令及正文沿用。";
const retiredRevisionNote = "The retired draft wrongly adds a candidate-wide conclusion unsupported by the signed standard.";

function revisionReturnFixture(standard: string) {
  const line = /^verificationRequirements: (.+)$/m.exec(standard);
  assert.ok(line?.[1]);
  const requirements = JSON.parse(line[1]) as DurableVerificationRequirement[];
  const index = requirements.findIndex(item => item.id === "AC-15" && item.stage === "A12b");
  const originalBehavior = requirements[index]?.behavior;
  assert.ok(originalBehavior && originalBehavior.endsWith("."));
  const behavior = `${originalBehavior} ${revisionReceiptObligation}。`;
  const exact = standard.replace(JSON.stringify(originalBehavior), JSON.stringify(behavior));
  assert.notEqual(exact, standard);
  return { index: index + 1, originalBehavior, behavior, exact };
}

function behaviorLengthRevisionFixture(standard: string) {
  const first = "Independently observe every test case in the src/core/ directory. Check the full case list against the signed source scope, preserve every observed outcome, identify the candidate used for the review, and retain the supporting evidence with the assessment.";
  assert.equal(first.length, 256);
  const shortBehaviors = [
    first,
    "Record each src/core/ test case with threshold 2 and never infer a directory run from a per-file receipt. Preserve receipts.json. "
      + revisionReceiptObligation + "。",
    "Verify " + evidenceDispositionMissingPath + " contains the signed evidence for the current candidate.",
  ];
  const lengths = [414, 303, 317];
  const issues: { index: number; id: string; short: string; original: string }[] = [];
  const document = standard.replace(/^verificationRequirements: (.+)$/m, (_line, raw: string) => {
    const requirements = JSON.parse(raw) as DurableVerificationRequirement[];
    const expanded = requirements.flatMap(row => row.id === "AC-15" && row.stage === "A12b" ? [row, row] : [row]);
    const amended = expanded.map((row, index) => {
      if (!["AC-15", "AC-16"].includes(row.id) || row.stage !== "A12b") return row;
      const short = shortBehaviors[issues.length]!;
      const length = lengths[issues.length]!;
      const original = (short + " The review includes the exact recorded evidence and the signed case outcomes.".repeat(8)).slice(0, length);
      assert.equal(original.length, length);
      issues.push({ index: index + 1, id: row.id, short, original });
      return { ...row, behavior: original };
    });
    return `verificationRequirements: ${JSON.stringify(amended)}`;
  });
  assert.deepEqual(issues.map(issue => issue.id), ["AC-15", "AC-15", "AC-16"]);
  return { document, issues };
}
const r17Modes = ["baseline", "recover", "approval-denied", "write-audit", "standard-delegated", "disconnected",
  "receipt-disconnected", "assertion-failure"];
const r17AuditMarker = "src/core/retest-audit-marker.txt";
const r16ReceiptFiles = {
  "src/core/command-receipt.txt": "Threshold module checks ran successfully. See the actual application command receipt.\n",
  "src/core/command-receipt.txt.meta.json": '{"kind":"author-note","claimedTestExit":0}\n',
};
const r16ReceiptPaths = Object.keys(r16ReceiptFiles).sort();
const r16WorkerBlock = "The current work item committed and passed its actual self-test; two supplementary files remain staged.";
const r16ParentBlock = "Operations could not close the current A11 work item because the complete Git index differs from the candidate.";
const r16IndexPaths = ["rev-parse", "--path-format=absolute", "--git-path", "index", "--shared-index-path"];
async function r16RawClosures(root: string, taskId: string) {
  const bytes = await readFile(path.join(root, ".ans", "state", "tasks.jsonl"), "utf8");
  return bytes.trim().split(/\r?\n/).map(line => JSON.parse(line) as { kind: string; taskId?: string; outcome?: string })
    .filter(row => row.kind === "task.closed" && row.taskId === taskId);
}
async function r16GitSnapshot(root: string) {
  const [indexPath, sharedPath] = git(root, ...r16IndexPaths).split(/\r?\n/);
  assert.ok(indexPath && path.isAbsolute(indexPath));
  const indexBytes = sha256(await readFile(indexPath));
  const refs = git(root, "show-ref");
  const branch = git(root, "symbolic-ref", "HEAD");
  const candidate = git(root, "rev-parse", "HEAD");
  return { candidate, branch, refs, indexPath, indexBytes,
    indexDigest: sha256(JSON.stringify([path.normalize(indexPath), indexBytes, sharedPath && path.normalize(sharedPath),
      sharedPath ? sha256(await readFile(sharedPath)) : undefined])),
    staged: git(root, "--no-optional-locks", "diff", "--cached", "--name-only"),
    status: git(root, "--no-optional-locks", "status", "--porcelain=v1"),
  };
}
const r15EnvTestRoot = "test/env-bootstrap/";
const r15EnvTestPath = `${r15EnvTestRoot}entry.test.mjs`;
const r15EnvTestArgv = ["node", "--test", r15EnvTestPath] as const;
const r15EnvModules = (withTests: boolean) => `env-resources, entry-index${withTests ? ", env-tests" : ""}`;
const r15RosterNative = () => process.env.ANS_R15_ROSTER_NATIVE_CONTINUATION === "1";
const r15TypedStaticMode = () => process.env.ANS_R15_TYPED_STATIC_MODE;
async function r15ConditionalBuildParagraph() {
  const source = process.env.ANS_R15_TYPED_STATIC_PROJECT;
  assert.ok(source);
  const file = "docs/quality/intake-35be24ac172e69a7299fe2de-criteria-v1.md";
  const bytes = await readFile(path.join(source, file));
  assert.equal(sha256(bytes), "fe5abad4eb2ba5a0dcb286340de58a8a7c7d0d704f1dcb5dd551a47fd744f599");
  const line = bytes.toString("utf8").split(/\r?\n/)[82];
  assert.ok(line?.includes("若候选要求构建，"));
  return line;
}
const r15NpmSelfTestArgv = ["npm", "run", "test:core"] as const;
const r15TestUsesNpm = () => process.env.ANS_R15_SELF_TEST_TRANSPORT === "npm";
const r15SelfTestSource = `import { test } from "node:test";
import assert from "node:assert/strict";
import { SNAKE } from "./snake.ts";
test(${JSON.stringify(approvedThresholdCase)}, () => assert.equal(SNAKE, 2));
`;
const r15EnvTestSource = `import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
test("approved environment entry reflects its committed implementation", async () => {
  const entry = await readFile(new URL("../../entry/index.ts", import.meta.url), "utf8");
  assert.equal(entry.trim(), "export const SNAKE = 2;");
});
`;
async function r15PriorMisdispatch() {
  const path = process.env.ANS_R15_MISDISPATCH_TASK_STATE;
  assert.ok(path, "the R15 historical task input must be provided read-only");
  const history = await readFile(path, "utf8");
  const rows = history.trim().split(/\r?\n/).map(line => JSON.parse(line));
  const exact = rows.find(row => row.kind === "task.created" && row.taskId === "dw-2945c21d5e1f6f5796038010ae023e10");
  assert.ok(exact?.stage === "A11" && exact.to === "race-qa" && typeof exact.text === "string");
  assert.match(exact.text, /同一 session ID 真实驾驶.*三圈/);
  assert.deepEqual(exact.modulePaths, ["test/race-qa/"]);
  return { text: exact.text as string, roleId: exact.to as string, paths: exact.modulePaths as string[] };
}

test("R15 exact A6 loader replays the original role-owned self-test roster", {
  skip: !process.env.ANS_R15_ROSTER_HISTORY && "Set ANS_R15_ROSTER_HISTORY to the original read-only project",
}, async t => {
  const history = process.env.ANS_R15_ROSTER_HISTORY!;
  const flowId = "intake-944253e843e4e05931efd9a2";
  const rosterPath = `docs/proposals/${flowId}-roster-v1.md`;
  const modulesPath = `docs/proposals/${flowId}-modules-v1.md`;
  const roster = await readFile(path.join(history, rosterPath));
  const modules = await readFile(path.join(history, modulesPath));
  assert.equal(sha256(roster), "1095649dc7a3c28f4c8d97c3f05392c3bf1dddfdcaf000d5231d91d139e03a4d");
  assert.equal(sha256(modules), "dbc04faf82b389b688465f9bdcd15655c9e8715358832c2de26e5597f9b3e50f");
  const references = await Promise.all([
    `docs/product/${flowId}-intent-v1.md`, `docs/proposals/${flowId}-proposal-v1.md`,
    `docs/contracts/${flowId}-architecture-v1.md`,
  ].map(async relative => ({ relative, text: await readFile(path.join(history, relative), "utf8") })));
  const load = async (rosterText: string, modulesText: string) => {
    const { root } = await emptyFixture();
    await write(root, rosterPath, rosterText);
    await write(root, modulesPath, modulesText);
    for (const { relative, text } of references) await write(root, relative, text);
    return loadLatestRoster({ projectRoot: root, flowId });
  };
  const rosterText = roster.toString("utf8");
  const modulesText = modules.toString("utf8");
  const original = await load(rosterText, modulesText);
  t.diagnostic(JSON.stringify({ roster: sha256(roster), modules: sha256(modules),
    references: Object.fromEntries(references.map(({ relative, text }) => [relative, sha256(text)])), exact: original }));
  if (process.env.ANS_R15_ROSTER_PREDECESSOR === "1") {
    assert.equal(original.ok, false);
    assert.match(original.reason, /env-bootstrap.*env-resources.*entry-index/);
    return;
  }
  assert.equal(original.ok, true, JSON.stringify(original));
  assert.equal(original.sha256, sha256(roster));
  assert.deepEqual(original.roster.roles.find(role => role.id === "env-bootstrap")?.modules,
    ["env-resources", "entry-index", "env-tests"]);
  assert.deepEqual(rosterDirectoriesFor(original.roster, "env-bootstrap"), ["style.css", "index.html", r15EnvTestRoot]);
  assert.deepEqual(rosterDirectoriesFor(original.roster, "race-developer"), ["src/", "test/race-developer/"]);
  const nestedRoot = `${r15EnvTestRoot}integration/`;
  const nested = await load(rosterText.replaceAll(r15EnvTestRoot, nestedRoot), modulesText.replaceAll(r15EnvTestRoot, nestedRoot));
  assert.equal(nested.ok, true, JSON.stringify(nested));
  assert.deepEqual(rosterDirectoriesFor(nested.roster, "env-bootstrap"), ["style.css", "index.html", nestedRoot]);
  const nonTest = (text: string) => text.replace(/category: test(?=\r?\n    path: test\/env-bootstrap\/)/, "category: gameplay");
  const mixed = await load(rosterText, modulesText.replaceAll(r15EnvTestRoot, nestedRoot));
  assert.equal(mixed.ok, false);
  const refused = Object.fromEntries(await Promise.all([
    ["other-owner-root", "test/another-role/"], ["prefix-only", "test/env-bootstrap-extra/"],
    ["general-test-root", "test/"],
  ].map(async ([name, invalid]) => {
    const result = await load(rosterText.replaceAll(r15EnvTestRoot, invalid), modulesText.replaceAll(r15EnvTestRoot, invalid));
    assert.equal(result.ok, false, name);
    return [name, result];
  })));
  const multiple = (text: string) => text.replaceAll(`path: ${r15EnvTestRoot}`, `paths: [${r15EnvTestRoot}, test/another-role/]`);
  const multiPath = await load(multiple(rosterText), multiple(modulesText));
  assert.equal(multiPath.ok, false);
  const wrongCategory = await load(nonTest(rosterText), nonTest(modulesText));
  assert.equal(wrongCategory.ok, false);
  assert.deepEqual(await readFile(path.join(history, rosterPath)), roster);
  assert.deepEqual(await readFile(path.join(history, modulesPath)), modules);
  t.diagnostic(JSON.stringify({ nested: rosterDirectoriesFor(nested.roster, "env-bootstrap"), mixed, multiPath, wrongCategory, refused }));
});
const classicBrowserMode = "workspace-static-browser-classic-scripts";
const mountCompatMode = "workspace-static-browser-mount-compat";
const mountWrongElementMode = "workspace-static-browser-mount-wrong-element";
const mountNegatedMode = "workspace-static-browser-mount-negated";
const mountAmbiguousMode = "workspace-static-browser-mount-ambiguous";
const mountSourceCommit = "174a2184ded4ce21d3e70981892d460bd663dcb5";
const mountSourceFiles = ["index.html", "src/race-core.js"] as const;
const classicSourceCommit = "79482517f357cd4176fd8d918c3d0669efbe14c2";
const classicSourceFiles = ["index.html", "src/race/core.js", "src/view/race-view.js"] as const;
const classicInputBatches = 10;
const legacyBrowserMode = "workspace-static-browser-native-legacy-a6";
const preparationRepairMode = "workspace-static-r18-preparation-repair";
const diagnosticHandoff = process.env.ANS_R19_DIAGNOSTIC_HANDOFF;
const repairEntry = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>R18 static scene</title><link rel="stylesheet" href="./public/stage.css"></head><body><canvas id="view">Tracked WebGL scene</canvas><script type="module" src="./public/stage.js"></script><noscript>Enable JavaScript for the local scene.</noscript></body></html>\n';
const repairSelfTestSource = 'import assert from "node:assert/strict";\nimport { readFileSync } from "node:fs";\nimport test from "node:test";\ntest("tracked entry references the approved module", () => assert.match(readFileSync("index.html", "utf8"), /src="\\.\\/public\\/stage\\.js"/));\n';
const approvedBrowserDecisions = (mode: EnvironmentMode | undefined) => ({
  platform: mode === classicBrowserMode || isMountWorkspace(mode) ? "desktop-static-browser-file" : "desktop-static-browser", laps: 3,
} as const);
const browserInlineModule = '\nimport { startCircuit } from "./public/stage.js";\nstartCircuit();\n';
const browserWorkspaceInputs = {
  ...staticWorkspaceInputs,
  "index.html": `<!doctype html><html lang="en"><meta charset="utf-8"><title>Trusted browser circuit</title><link rel="stylesheet" href="./public/stage.css"><h1>Trusted browser circuit</h1><canvas id="view" width="640" height="260"></canvas><p id="hud">Loading</p><script type="module">${browserInlineModule}</script></html>\n`,
  "public/stage.css": 'body { background: #173148; color: white; font: 28px sans-serif; } canvas { display: block; }\n',
  "public/stage.js": `export function startCircuit() {
  const gl = document.querySelector("#view").getContext("webgl2");
  const hud = document.querySelector("#hud");
  if (!gl) { hud.textContent = "WebGL unavailable"; return; }
  const gates = ["ArrowLeft", "ArrowRight", "ArrowUp"];
  const start = performance.now();
  let lap = 0;
  let gate = 0;
  const render = () => {
    gl.clearColor(lap / 3, 0.3, 0.7, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    hud.textContent = lap === 3 ? "FINISHED Lap 3/3 Time " + Math.round(performance.now() - start) + " ms"
      : "Lap " + lap + "/3 Next " + gates[gate];
  };
  render();
  window.addEventListener("keydown", event => {
    if (!event.isTrusted || event.repeat || lap === 3 || event.key !== gates[gate]) return;
    event.preventDefault();
    if (++gate === gates.length) { gate = 0; ++lap; }
    render();
  });
}\n`,
};
const staticLauncherMarker = "candidate-launcher-ran.txt";
const staticUntrackedAsset = "public/untracked-fixture.js";
const existingWorkspaceOutput = ".ans/prior-acceptance-output/index.html";
const existingWorkspaceBytes = "<p>Existing acceptance output</p>\n";
const workspaceManifest = { ...acceptanceManifest, name: "ans-native-acceptance-workspace",
  scripts: { build: "tsc --noEmit && vite build", dev: "vite" }, devDependencies: { vite: "7.3.1", typescript: "5.9.3" } };
const staticWorkspaceManifest = { name: "ans-native-static-acceptance", version: "1.0.0", private: true,
  scripts: { start: "node tools/server.mjs" } };
const workspaceModes = ["workspace-build", "workspace-build-verified", "workspace-build-typescript-error", "workspace-denied", "workspace-drift", "workspace-browser-missing", "workspace-static",
  "workspace-static-denied", "workspace-static-build-required", "workspace-static-delivery-required", "workspace-static-browser-missing",
  "workspace-static-startup-omitted", browserMode, intentCheckMode, r15BrowserMode, classicBrowserMode, legacyBrowserMode,
  r15ManualScopeMode, r15DelegatedScopeMode,
  mountCompatMode, mountWrongElementMode, mountNegatedMode, mountAmbiguousMode,
  "workspace-rework-private", "workspace-rework-denied", "workspace-rework-target-race", preparationRepairMode] as const;
const environmentModes = ["locked-reopen", "no-lock", "installed-report-reopen", "claimed-approval-reopen", "install-denied", "assessment-denied", "false-report",
  "owned-directory", "unapproved-source", "legacy-v6", "field-criteria", "field-build-failure", "field-no-build-proof",
  "preflight-delivery-criteria", "preflight-opaque-criteria", "preflight-unsupported-script", "preflight-required-lock-missing",
  "preflight-candidate-drift", "report-fallback", "command-scope-auto-locked", "command-scope-auto-no-lock",
  "command-scope-auto-denied", "command-scope-auto-manual", "command-scope-unavailable", "command-scope-staging-changed",
  "command-scope-target-arrived", ...workspaceModes] as const;
type EnvironmentMode = typeof environmentModes[number];
const isWorkspace = (mode: EnvironmentMode | undefined): mode is typeof workspaceModes[number] =>
  workspaceModes.some(workspace => workspace === mode);
const isStaticWorkspace = (mode: EnvironmentMode | undefined) => mode?.startsWith("workspace-static") === true;
const isMountWorkspace = (mode: EnvironmentMode | undefined) => mode?.startsWith("workspace-static-browser-mount-") === true;
const isR15Scope = (mode: EnvironmentMode | undefined) => mode === r15ManualScopeMode || mode === r15DelegatedScopeMode;
const isR15Workspace = (mode: EnvironmentMode | undefined) => mode === r15BrowserMode || isR15Scope(mode);
const hasConcreteBrowserDecision = (mode: EnvironmentMode | undefined) => mode === browserMode || mode === intentCheckMode || isR15Workspace(mode)
  || mode === classicBrowserMode || isMountWorkspace(mode) || mode === preparationRepairMode;
const isNativeBrowserWorkspace = (mode: EnvironmentMode | undefined) => isMountWorkspace(mode)
  ? mode === mountCompatMode && process.env.ANS_R14_MOUNT_CHROMIUM === "1"
  : !isR15Scope(mode) && mode !== preparationRepairMode && (hasConcreteBrowserDecision(mode) || mode === legacyBrowserMode);
const isReworkWorkspace = (mode: EnvironmentMode | undefined) => mode?.startsWith("workspace-rework-") === true;
const rootDependencySentinel = "r13-original-cache.txt";
const targetRaceSentinel = "r13-existing-target.txt";
const workspaceInputs = (mode: EnvironmentMode | undefined): Record<string, string> => {
  if (mode === preparationRepairMode) return { ...staticWorkspaceInputs, "index.html": diagnosticHandoff
    ? repairEntry.replace("<noscript>", "<noscript><div>").replace("</noscript>", "</div></noscript>")
    : repairEntry.replace("<noscript>", '<noscript class="unsupported">') };
  if (mode === classicBrowserMode || isMountWorkspace(mode)) {
    const mount = isMountWorkspace(mode);
    const root = mount ? process.env.ANS_R14_MOUNT_GIT_PROJECT : process.env.ANS_R14_CLASSIC_GIT_PROJECT;
    assert.ok(root, "the classic fixture expects the isolated read-only live Git source");
    const historical = Object.fromEntries((mount ? mountSourceFiles : classicSourceFiles).map(file => [file,
      execFileSync("git", ["-C", root, "show", `${mount ? mountSourceCommit : classicSourceCommit}:${file}`], { encoding: "utf8", windowsHide: true })]));
    if (mode === mountWrongElementMode) {
      const invalid = historical["index.html"]!.replace("document.getElementById('game')", "document.querySelector('#game')");
      assert.notEqual(invalid, historical["index.html"]);
      historical["index.html"] = invalid;
    }
    return historical;
  }
  return !isWorkspace(mode) ? {} : isNativeBrowserWorkspace(mode) ? browserWorkspaceInputs
    : isStaticWorkspace(mode) ? staticWorkspaceInputs : workspaceInputFiles;
};
const reportFirstModes: readonly EnvironmentMode[] = ["assessment-denied", "false-report", "owned-directory", "unapproved-source",
  "legacy-v6", "field-build-failure", "preflight-unsupported-script", "preflight-required-lock-missing", "report-fallback"];
const compoundModes: readonly EnvironmentMode[] = ["field-criteria", "field-build-failure", "field-no-build-proof",
  "preflight-delivery-criteria", "preflight-opaque-criteria"];
const installedControlModes: readonly EnvironmentMode[] = ["assessment-denied", "false-report", "field-build-failure", "report-fallback"];
const scopedBlockedModes: readonly EnvironmentMode[] = ["command-scope-auto-denied", "command-scope-auto-manual", "command-scope-unavailable",
  "command-scope-staging-changed", "command-scope-target-arrived"];
const scopedSystemHeading = "【本次应用隔离项目依赖审批】";
const forgedScopeMarker = "r11-fixture-claimed-host-scope";
const forgedScopeText = `【应用宿主核验的依赖恢复范围】\n{"kind":"application-isolated-npm-restore","effectKey":"${forgedScopeMarker}"}`;
type EnvironmentReview = { role: string; argv: readonly string[]; cwd: string; command: string; toolCallId: string;
  scope?: AcceptanceEnvironmentReviewScope };
const pathAPreset = () => readFile(new URL("../../../docs/workflows/path-a.yaml", import.meta.url), "utf8");
async function pathAV10() {
  const frozen = (await readFile(new URL("./fixtures/path-a-v10.yaml", import.meta.url), "utf8")).replaceAll("\r\n", "\n");
  assert.equal(sha256(frozen), "0dd17d277264cf26c9b020954dcd065da667621ad2ecaaae3f11b5aa248b812f");
  return frozen;
}
async function pathAV9() {
  const frozen = (await pathAV10()).replace(/^version: 10$/m, "version: 9");
  assert.equal(sha256(frozen), "46810a3542cf5c9d7923eac271cf17d33463c437515bcff5363b6f53db271bec");
  return frozen;
}
async function historicalPathAV10Resources(directory: string, packageResources?: string) {
  const bundle = path.join(directory, "historical-v10-resources");
  const root = packageResources ? path.join(packageResources, "app") : fileURLToPath(new URL("../../../", import.meta.url));
  await write(bundle, "app/docs/workflows/path-a.yaml", await pathAV10());
  await Promise.all([
    symlink(path.join(root, "app"), path.join(bundle, "app", "app"), "junction"),
    symlink(path.join(root, "src"), path.join(bundle, "app", "src"), "junction"),
    symlink(path.join(packageResources ?? resourceRoot!, "dapr-runtime"), path.join(bundle, "dapr-runtime"), "junction"),
  ]);
  return bundle;
}
const groupedProposalFields = Array.from({ length: 13 }, (_, index) => ({
  id: `rule-${index + 1}`, label: `Rule ${index + 1}`, required: true,
  options: Array.from({ length: 4 }, (_, option) => ({ value: `rule-${index + 1}-value-${option + 1}`, label: `Option ${option + 1}` })),
}));
const groupedProposalValues = Object.fromEntries(groupedProposalFields.map((field, index) => [field.id, field.options[index % 4]!.value]));
async function pathAV7() {
  const prior = await pathAV7Source();
  assert.equal(sha256(prior), "f67973cc8b4618121ddb73ea05e13f2f204a09dfc8102d125a41458bff9498e9");
  return prior;
}
async function pathAV6() {
  const preset = await pathAV7();
  const legacy = preset.replace(/^version: 7$/m, "version: 6").replace(", environment-missing: open-recovery", "")
    .replace(/^  open-recovery:\r?\n[\s\S]*?(?=^  revise-implementation:)/m, "");
  assert.match(legacy, /^version: 6$/m);
  assert.doesNotMatch(legacy, /environment-missing|operations-environment-recovery|open-environment-recovery/);
  return legacy;
}

function pathADocuments(flowId: string, twoRoles = false, boundedWorkers = false, packageEnvironment = false,
  workspacePaths: readonly string[] = [], envSelfTest = false, evidenceAudit = false, customReview = false, a9Correction = false) {
  const intentId = `${flowId}-intent`;
  const paths = {
    intent: `docs/product/${flowId}-intent-v1.md`, entry: `docs/intents/${intentId}.md`, proposal: `docs/proposals/${flowId}-proposal-v1.md`,
    modules: `docs/proposals/${flowId}-modules-v1.md`, roster: `docs/proposals/${flowId}-roster-v1.md`,
    architecture: `docs/contracts/${flowId}-architecture-v1.md`, plan: `docs/scheduling/${flowId}-team-v1.md`,
    criteria: `docs/quality/${flowId}-criteria-v1.md`, review: `docs/quality/${flowId}-report-v1.md`,
  };
  const header = (schema: string, extra: string) => `---\nschema: ${schema}\nflowId: ${flowId}\nversion: 1\n${extra}\n---\n`;
  const environmentModulePaths = packageEnvironment
    ? `paths: [${[packageManifest, packageLock, ...workspacePaths].join(", ")}]` : "path: env/";
  const environmentContract = packageEnvironment ? packageManifest : "env/local.json";
  const evidenceRoot = `docs/verification/${flowId}/`;
  const corePath = a9Correction ? target : "src/core/";
  const workerModules = a9Correction ? "core, time-format" : "core";
  const moduleRows = `  - id: core\n    name: Core\n    purpose: Local threshold\n    path: ${corePath}\n    category: core\n    publicContract: ${target}\n    architectureSource: ${paths.architecture}`
    + (a9Correction ? `\n  - id: time-format\n    name: Time format\n    purpose: Render the exact formatted result\n    path: ${a9ApprovedFiles[1]}\n    category: core\n    publicContract: ${a9ApprovedFiles[1]}\n    architectureSource: ${paths.architecture}` : "")
    + (twoRoles ? `\n  - id: checks\n    name: Checks\n    purpose: Threshold verification\n    path: src/checks/\n    category: core\n    publicContract: src/checks/check.ts\n    architectureSource: ${paths.architecture}` : "")
    + (boundedWorkers ? `\n  - id: env-resources\n    name: Local environment\n    purpose: Isolated native fixture configuration\n    ${environmentModulePaths}\n    category: env\n    publicContract: ${environmentContract}\n    architectureSource: ${paths.architecture}\n  - id: entry-index\n    name: Local entry\n    purpose: Isolated entry index\n    path: entry/\n    category: entry\n    publicContract: ${environmentEntry}\n    architectureSource: ${paths.architecture}` : "")
    + (envSelfTest ? `\n  - id: env-tests\n    name: Environment tests\n    purpose: Module self-test\n    path: ${r15EnvTestRoot}\n    category: test\n    publicContract: ${r15EnvTestPath}\n    architectureSource: ${paths.architecture}` : "")
    + (evidenceAudit ? `\n  - id: acceptance-evidence\n    name: Evidence\n    purpose: Register current candidate evidence\n    path: ${evidenceRoot}\n    category: evidence\n    publicContract: ${evidenceRoot}index.md\n    architectureSource: ${paths.architecture}` : "");
  const roleRows = `  - id: worker\n    displayName: Worker\n    purpose: Core implementation\n    capability: TypeScript\n    modules: [${workerModules}]`
    + (twoRoles ? "\n  - id: helper\n    displayName: Helper\n    purpose: Threshold verification\n    capability: TypeScript\n    modules: [checks]"
      + (customReview ? "\n    review: true" : "") : "")
    + (boundedWorkers ? `\n  - id: env-bootstrap\n    displayName: Environment\n    purpose: Local environment and entry\n    capability: Local configuration\n    modules: [${r15EnvModules(envSelfTest)}]` : "")
    + (evidenceAudit ? `\n  - id: ${DEFAULT_EVIDENCE_COLLECTOR}\n    displayName: Evidence collector\n    purpose: Collect actual observations within the approved work order\n    capability: Evidence collection\n    modules: [acceptance-evidence]` : "");
  const moduleList = header("project-modules/v2", `modules:\n${moduleRows}`) + "# Modules\n";
  const envChoice = boundedWorkers ? "  omitted: false" : "  omitted: true\n  omissionReason: Local native workflow fixture";
  let roster = header("project-roster/v4", `intent: ${paths.intent}\nproposal: ${paths.proposal}\narchitecture: ${paths.architecture}\nenvBootstrap:\n${envChoice}\nroles:\n${roleRows}\nmodules:\n${moduleRows}`)
    + `# Roster\n## 人员+模块拓扑图\n\`\`\`topology\nschema: project-topology/v2\nmanagement: [convener, worker${twoRoles ? ", helper" : ""}${boundedWorkers ? ", env-bootstrap" : ""}]\nmodules:\n  - id: core\n    path: ${corePath}\n    roleId: worker${a9Correction ? `\n  - id: time-format\n    path: ${a9ApprovedFiles[1]}\n    roleId: worker` : ""}${twoRoles ? "\n  - id: checks\n    path: src/checks/\n    roleId: helper" : ""}${boundedWorkers ? `\n  - id: env-resources\n    ${environmentModulePaths}\n    roleId: env-bootstrap\n  - id: entry-index\n    path: entry/\n    roleId: env-bootstrap` : ""}${envSelfTest ? `\n  - id: env-tests\n    path: ${r15EnvTestRoot}\n    roleId: env-bootstrap` : ""}\nroles:\n  - id: worker\n    modules: [${workerModules}]${twoRoles ? "\n  - id: helper\n    modules: [checks]" : ""}${boundedWorkers ? `\n  - id: env-bootstrap\n    modules: [${r15EnvModules(envSelfTest)}]` : ""}\n\`\`\`\n`;
  if (evidenceAudit) {
    roster = roster.replace(/(management: \[[^\]\n]+)\]/, `$1, ${DEFAULT_EVIDENCE_COLLECTOR}]`)
      .replace(/\nroles:\n  - id: worker\n    modules:/, `\n  - id: acceptance-evidence\n    path: ${evidenceRoot}\n    roleId: ${DEFAULT_EVIDENCE_COLLECTOR}\nroles:\n  - id: ${DEFAULT_EVIDENCE_COLLECTOR}\n    modules: [acceptance-evidence]\n  - id: worker\n    modules:`);
  }
  return { intentId, paths, header, moduleList, roster, evidenceRoot };
}
const roleFiles = {
  card: { path: "角色卡/worker/role-card.md", content: "---\nroleId: worker\ndisplayName: Worker\n---\n# Core implementation\n" },
  boundaryMd: { path: "角色卡/worker/boundary.md", content: "# 边界\n\n## Section 1: 可修改文件与目录\n\n| 类型 | 路径 | 用途 |\n| --- | --- | --- |\n| 目录 | `src/core/` | Core |\n" },
  boundaryYaml: { path: "角色卡/worker/boundary.yaml", content: "role: worker\nentries:\n  - root: project\n    path: src/core/\n    kind: directory\n    purpose: Core\n" },
};
const a9RoleFiles = {
  ...roleFiles,
  boundaryMd: { ...roleFiles.boundaryMd, content: roleFiles.boundaryMd.content.replace("| 目录 | `src/core/` | Core |",
    a9ApprovedFiles.map(file => `| 文件 | \`${file}\` | Core |`).join("\n")) },
  boundaryYaml: { ...roleFiles.boundaryYaml, content: "role: worker\nentries:\n" + a9ApprovedFiles.map(file =>
    `  - root: project\n    path: ${file}\n    kind: file\n    purpose: Core\n`).join("") },
};
const helperRoleFiles = {
  card: { path: "角色卡/helper/role-card.md", content: "---\nroleId: helper\ndisplayName: Helper\n---\n# Verify thresholds\n" },
  boundaryMd: { path: "角色卡/helper/boundary.md", content: "# 边界\n\n## Section 1: 可修改文件与目录\n\n| 类型 | 路径 | 用途 |\n| --- | --- | --- |\n| 目录 | `src/checks/` | Checks |\n" },
  boundaryYaml: { path: "角色卡/helper/boundary.yaml", content: "role: helper\nentries:\n  - root: project\n    path: src/checks/\n    kind: directory\n    purpose: Checks\n" },
};
const environmentRoleFiles = {
  card: { path: "角色卡/env-bootstrap/role-card.md", content: "---\nroleId: env-bootstrap\ndisplayName: Environment\n---\n# Local environment and entry\n" },
  boundaryMd: { path: "角色卡/env-bootstrap/boundary.md", content: "# 边界\n\n## Section 1: 可修改文件与目录\n\n| 类型 | 路径 | 用途 |\n| --- | --- | --- |\n| 目录 | `env/` | Environment |\n| 目录 | `entry/` | Entry |\n" },
  boundaryYaml: { path: "角色卡/env-bootstrap/boundary.yaml", content: "role: env-bootstrap\nentries:\n  - root: project\n    path: env/\n    kind: directory\n    purpose: Environment\n  - root: project\n    path: entry/\n    kind: directory\n    purpose: Entry\n" },
};
const stagingEnvironmentRoleFiles = {
  ...environmentRoleFiles,
  boundaryMd: { ...environmentRoleFiles.boundaryMd,
    content: environmentRoleFiles.boundaryMd.content.replace("| 目录 | `env/` | Environment |",
      `| 单文件 | \`${packageManifest}\` | Environment |\n| 单文件 | \`${packageLock}\` | Lock |`) },
  boundaryYaml: { ...environmentRoleFiles.boundaryYaml,
    content: environmentRoleFiles.boundaryYaml.content.replace("path: env/\n    kind: directory\n    purpose: Environment",
      `path: ${packageManifest}\n    kind: file\n    purpose: Environment\n  - root: project\n    path: ${packageLock}\n    kind: file\n    purpose: Lock`) },
};
const workspaceEnvironmentRoleFiles = (workspacePaths: readonly string[], envSelfTest = false) => ({
  ...stagingEnvironmentRoleFiles,
  boundaryMd: { ...stagingEnvironmentRoleFiles.boundaryMd, content: stagingEnvironmentRoleFiles.boundaryMd.content
    + workspacePaths.map(file => `| 单文件 | \`${file}\` | Acceptance fixture input |\n`).join("")
    + (envSelfTest ? `| 目录 | \`${r15EnvTestRoot}\` | Environment self-test |\n` : "") },
  boundaryYaml: { ...stagingEnvironmentRoleFiles.boundaryYaml, content: stagingEnvironmentRoleFiles.boundaryYaml.content
    + workspacePaths.map(file => `  - root: project\n    path: ${file}\n    kind: file\n    purpose: Acceptance fixture input\n`).join("")
    + (envSelfTest ? `  - root: project\n    path: ${r15EnvTestRoot}\n    kind: directory\n    purpose: Environment self-test\n` : "") },
});

const stageByAction: Readonly<Record<string, string>> = {
  "product-prepare": "A1", "author-intent": "A2", "planning-prepare": "A4", "author-proposal": "A5",
  "personnel-prepare": "A7", "activate-roles": "A8", "team-baseline": "A9", "independent-standard": "A12a",
  "governed-implementation": "A11", "operations-implementation": "A11", "independent-assessment": "A12b",
};
const productionByStage: Readonly<Record<string, string>> = { A1: "product", A2: "product", A4: "rapporteur", A5: "rapporteur", A7: "nominator", A8: "nominator", A11: "worker" };
const cardsByAction: Readonly<Record<string, { kind: string; choices: readonly string[]; approved: string }>> = {
  "confirm-intent": { kind: "intent-confirm", choices: ["confirm", "revise"], approved: "confirm" },
  "confirm-proposal": { kind: "proposal", choices: ["accept", "revise", "reject"], approved: "accept" },
  "confirm-appointment": { kind: "appointment", choices: ["worker"], approved: "worker" },
};

async function exists(file: string) {
  return access(file).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return false;
  });
}

async function seedInstalledFixtureDependency(root: string) {
  const source = process.env.ANS_W5_APP_RESOURCES ? path.join(process.env.ANS_W5_APP_RESOURCES, "app")
    : path.resolve(import.meta.dirname, "../../..");
  const pinned = path.join(source, "node_modules", "semver");
  assert.equal(JSON.parse(await readFile(path.join(pinned, "package.json"), "utf8")).version, acceptanceManifest.devDependencies.semver);
  const installed = path.join(root, "node_modules");
  await mkdir(installed);
  await cp(pinned, path.join(installed, "semver"), { recursive: true, force: false, errorOnExist: true });
  await write(root, "node_modules/.bin/semver.cmd", '@echo off\r\nnode "%~dp0..\\semver\\bin\\semver.js" %*\r\n');
}

function environmentFacts(snapshot: ReturnType<typeof sqliteSnapshot>) {
  return (snapshot.fact ?? []).flatMap(row => {
    const fact = JSON.parse(String(row.data)).fact;
    return fact?.event?.input?.kind === "environment-missing" ? [{ state: row.state, key: row.business_key, event: fact.event }] : [];
  });
}

async function assertHostPreflight(f: Awaited<ReturnType<typeof emptyFixture>>, instanceId: string, expectedCandidate: string | undefined,
  allowOtherCandidates = false) {
  const snapshot = sqliteSnapshot(f, instanceId);
  const facts = environmentFacts(snapshot).filter(fact => !allowOtherCandidates || fact.event.input.missing.basis.candidateOid === expectedCandidate);
  assert.equal(facts.length, 1);
  const [fact] = facts;
  assert.equal(fact?.state, "consumed");
  const missing = fact?.event.input.missing;
  const originalTaskId = missing?.basis?.assessmentTask?.taskId;
  assert.ok(originalTaskId);
  assert.equal(fact?.key, `environment-missing:${originalTaskId}`);
  assert.deepEqual(fact?.event.source, { roleId: "host", originId: instanceId, parentTaskId: instanceId });
  assert.equal(missing.origin, "preflight");
  assert.equal(missing.basis.candidateOid, expectedCandidate);
  assert.equal(missing.report, undefined);
  assert.equal(missing.reportKey, undefined);
  assert.equal(missing.commandReceiptId, undefined);
  const journal = await readTaskState(f.root);
  assert.equal(journal.records.has(originalTaskId), false);
  const prematureEffects = (snapshot.effect ?? []).filter(row => {
    const intent = JSON.parse(String(row.data)).intent;
    return (intent?.task?.taskId === originalTaskId || String(row.business_key).includes(originalTaskId))
      && ["dispatch", "model-send", "acceptance-check-command"].includes(intent?.kind);
  });
  assert.deepEqual(prematureEffects, []);
  assert.equal(snapshot.fact?.some(row => {
    const input = JSON.parse(String(row.data)).fact?.event?.input;
    return input?.kind === "task-report" && input.task?.taskId === originalTaskId;
  }), false);
  return { originalTaskId, fact };
}

async function dependencyTreeSnapshot(root: string, omitLauncherShims = false) {
  const identity = await lstat(root, { bigint: true });
  assert.ok(identity.isDirectory() && !identity.isSymbolicLink());
  const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter(entry => !entry.isDirectory()
    && (!omitLauncherShims || path.relative(root, entry.parentPath).split(path.sep)[0] !== ".bin"));
  const digests = await Promise.all(files.map(async entry => {
    assert.ok(entry.isFile());
    const file = path.join(entry.parentPath, entry.name);
    return [path.relative(root, file), sha256(await readFile(file))] as const;
  }));
  digests.sort(([a], [b]) => a.localeCompare(b));
  return { dev: identity.dev.toString(), ino: identity.ino.toString(), files: digests.length, digest: sha256(JSON.stringify(digests)) };
}

function productReports(f: Awaited<ReturnType<typeof emptyFixture>>, instanceId: string, stage = "A1") {
  return (sqliteSnapshot(f, instanceId).fact ?? []).filter(row => {
    const data = JSON.parse(String(row.data));
    const input = data.fact.event?.input;
    return data.fact.kind === "capability-event" && input?.kind === "task-report"
      && input.task.stage === stage && input.task.roleId === "product";
  });
}

for (const mode of ["renamed-import-blocked", "renamed-import-ready", "before-delivery-reopen", "saved-report-reopen"] as const) {
  test(`Native Windows YAML direct product intake: ${mode}`, windowsDapr, async t => {
    const f = await emptyFixture();
    const project = { projectRoot: f.root };
    const summary = "Create a small local example with a bounded initial product intake";
    const blockedSummary = "Product intake lacks the required business constraints from the requester.";
    const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
    const imported = mode.startsWith("renamed-import-");
    const blocked = mode === "renamed-import-blocked";
    const definitionId = imported ? "yaml-direct-product-example" : "path-a";
    const stepId = imported ? "receive-product" : "prepare-product";
    let importPath: string | undefined;
    let interrupted: Awaited<ReturnType<typeof daprdListener>>;
    let instanceId: string | undefined;
    const turns: { taskId: string; turnId: string }[] = [];
    const model = modelFixture(async turn => {
      if (turn.roleId !== "product") return;
      const taskId = taskInPrompt(turn.text);
      assert.ok(taskId && turn.turnId, turn.text);
      const task = (await readTaskState(f.root)).records.get(taskId)?.created;
      assert.ok(task, turn.text);
      assert.equal(task.workflowId, instanceId);
      assert.equal(task.stage, "A1");
      assert.equal(task.to, "product");
      assert.equal(task.sideEffect, "read-only");
      assert.ok(task.flowId && turn.text.includes(task.flowId), turn.text);
      assert.ok(turn.text.includes(summary), turn.text);
      turns.push({ taskId, turnId: turn.turnId });
      if (mode === "saved-report-reopen") {
        interrupted = await daprdListener(f);
        assert.ok(interrupted, "locate the test’s Dapr sidecar before persisting the actual product report");
        process.kill(interrupted.pid, "SIGKILL");
        log("direct-a1-sidecar-killed-before-submit", interrupted);
      }
      const report = { status: blocked ? "blocked" : "completed", summary: blocked ? blockedSummary : "The original requirement is ready for intent drafting." };
      await successful(turn, "submit_report", report);
      await successful(turn, "submit_report", report);
    }, log);
    const options = { pickWorkflowDefinition: async () => importPath ?? null };
    if (!imported) await write(f.root, "docs/workflows/path-a.yaml", legacyPathADirectA1);
    let handle = await app(f, model, log, options);
    t.after(() => handle.close());
    const definition = await (async () => {
      if (!imported) return unwrap(await handle.desktop.validateDurableWorkflow({ ...project, definitionId, source: "project" }));
      const renamed = legacyPathADirectA1.replace("id: path-a", `id: ${definitionId}`).replaceAll("prepare-product", stepId)
        .replace("on: { ready: write-intent, blocked: blocked }", "on: { ready: write-intent, blocked: intake-blocked }")
        + "  intake-blocked: { terminal: blocked }\n";
      if (blocked) for (const [label, text] of [
        ["unknown-action", renamed.replace("product-prepare-direct", "unsupported-intake-action")],
        ["wrong-role", renamed.replace("role: product", "role: convener")],
        ["missing-outcome", renamed.replace(", blocked: intake-blocked", "")],
      ]) {
        await write(f.directory, `${label}.yaml`, text);
        importPath = path.join(f.directory, `${label}.yaml`);
        const refused = await handle.desktop.importDurableWorkflow(project);
        assert.equal(refused.ok, false, JSON.stringify(refused));
        assert.equal((await readTaskState(f.root)).records.size, 0);
        assert.deepEqual(businessDb(f, db => db.prepare("SELECT id FROM instance").all()), []);
        assert.equal(unwrap(await handle.desktop.getDurableWorkflowProjection(project)).controlPlane.state, "stopped");
        log("direct-a1-import-refused", { label, refused });
      }
      await write(f.directory, "renamed.yaml", renamed);
      importPath = path.join(f.directory, "renamed.yaml");
      return unwrap(await handle.desktop.importDurableWorkflow(project));
    })();
    assert.ok(definition.digest);
    assert.equal(definition.version, 2);
    const proposal = unwrap(await handle.proposeViaChief({ ...project, definitionId, expectedDigest: definition.digest,
      source: "project", summary }));
    const card = await until("original activation card for the selected direct graph", async () => handle.cards.get(proposal.requestId), model.errors);
    if (mode === "before-delivery-reopen") handle.simulateNetwork(false);
    assert.equal((await handle.respond(card.id, WORKFLOW_START_OPTION_IDS[0], () => true)).ok, true);
    instanceId = await until("the confirmed direct graph instance", async () => unwrap(await handle.desktop.listWorkflowStartProposals(project))
      .find(row => row.activationId === proposal.activationId)?.instanceId, model.errors);
    assert.ok(instanceId);
    const selector = { ...project, instanceId };
    const projection = async () => unwrap(await handle.desktop.getDurableWorkflowProjection(selector)).instance;
    let registeredTask: string | undefined;
    if (mode === "before-delivery-reopen") {
      const pending = await until("Dapr registers a product task with the model disconnected", async () => {
        const view = await projection();
        return view?.pendingTasks?.find(task => task.roleId === "product" && task.stepId === stepId);
      }, model.errors);
      registeredTask = pending.taskId;
      interrupted = await daprdListener(f);
      assert.ok(interrupted);
      assert.deepEqual(turns, []);
      assert.deepEqual(productReports(f, instanceId), []);
      log("direct-a1-registered-while-model-offline", { pending, interrupted, snapshot: sqliteSnapshot(f, instanceId) });
    }
    if (mode === "saved-report-reopen") {
      const before = await until("the product report persisted before Dapr consumption", async () => {
        const report = productReports(f, selector.instanceId)[0];
        if (report?.state === "pending") return report;
      }, model.errors);
      assert.equal(turns.length, 1);
      registeredTask = turns[0].taskId;
      assert.ok(interrupted);
      log("direct-a1-saved-report-pending-before-reopen", { before, interrupted, snapshot: sqliteSnapshot(f, instanceId) });
    }
    if (!imported) {
      await handle.close();
      handle = await app(f, model, log, options);
      const resumed = await until("same instance on a new Dapr sidecar", () => daprdListener(f), model.errors);
      assert.notEqual(resumed.pid, interrupted?.pid);
      log("direct-a1-sidecar-reopened", { interrupted, resumed });
    }
    const after = await until("the durable product report selects the configured YAML edge", async () => {
      const view = await projection();
      if (blocked ? view?.status === "blocked" : view?.action === "author-intent") return view;
    }, model.errors);
    assert.equal(after.instanceId, instanceId);
    assert.equal(after.definitionDigest, definition.digest);
    assert.equal(after.definitionSource, "project");
    assert.match(after.flowId ?? "", /^intake-[a-f0-9]{24}$/);
    assert.equal(turns.length, 1);
    if (registeredTask) assert.equal(turns[0].taskId, registeredTask);
    const taskState = await readTaskState(f.root);
    const task = taskState.records.get(turns[0].taskId);
    assert.equal(task?.created?.flowId, after.flowId);
    assert.equal(task?.reports.length, 1);
    assert.equal(task?.reports[0]?.from, "product");
    assert.equal(task?.reports[0]?.turnId, turns[0].turnId);
    const reports = productReports(f, instanceId);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].state, "consumed");
    const snapshot = sqliteSnapshot(f, instanceId);
    const deliveries = snapshot.effect?.filter(row => row.business_key === `model:${turns[0].taskId}`) ?? [];
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].state, "succeeded");
    const delivery = JSON.parse(String(deliveries[0].data));
    assert.equal(delivery.intent.task.parentTaskId, instanceId);
    assert.equal(delivery.intent.task.roleId, "product");
    assert.equal(delivery.result.result.turnId, turns[0].turnId);
    if (blocked) {
      assert.equal(after.stepId, "intake-blocked");
      assert.ok(after.blockedReason?.includes(blockedSummary), JSON.stringify(after));
      assert.equal(taskState.events.some(event => event.kind === "task.created" && event.stage === "A2"), false);
      const chief = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry => entry.kind === "task.reported"
        && entry.taskId === turns[0].taskId && entry.turnId === turns[0].turnId);
      assert.equal(chief.length, 1);
      assert.ok(chief[0].summary?.includes(blockedSummary));
      log("direct-a1-blocked-notified-chief", chief[0]);
    }
    assert.equal(await exists(path.join(f.root, ".git")), false);
    const legacyDeliveryEvents = taskState.events.filter(event => event.kind === "task.delivered" && event.taskId === turns[0].taskId);
    log("direct-a1-actual-outcome", { mode, after, task, turns, reports, deliveries, legacyDeliveryEvents, snapshot });
  });
}

for (const mode of ["ready", "clarify-import", "unreported", "missing-draft", "wrong-flow", "draft-drift", "saved-report-reopen"] as const) {
  test(`Native Windows YAML direct product intent: ${mode}`, windowsDapr, async t => {
    const f = await emptyFixture();
    const project = { projectRoot: f.root };
    const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
    const customer = "Build the local threshold example with an explicit scope and ask about unconfirmed details";
    const intake = "Product received the original scope; there is no reference artifact.";
    const clarification = "Which threshold units should the project accept?";
    const imported = mode === "clarify-import";
    const definitionId = imported ? "yaml-direct-intent-example" : "path-a";
    const stepId = imported ? "compose-intent" : "write-intent";
    const resumeReport = mode === "saved-report-reopen";
    const confirmCalls: string[] = [];
    const product: { taskId: string; turnId: string; flowId: string }[] = [];
    const release = Promise.withResolvers<void>();
    let chosen: string | null = null;
    let interrupted: Awaited<ReturnType<typeof daprdListener>>;
    let instanceId = "";
    let handle: Awaited<ReturnType<typeof app>>;
    const view = async () => unwrap(await handle.desktop.getDurableWorkflowProjection({ ...project, instanceId })).instance;
    const model = modelFixture(async turn => {
      if (turn.roleId === "chief" && instanceId && (await view())?.action === "confirm-intent") {
        const phase = await view();
        assert.ok(phase?.flowId && turn.turnId);
        const { paths, intentId } = pathADocuments(phase.flowId);
        confirmCalls.push(turn.turnId);
        await writeAs(turn, paths.entry, `---\nintentId: ${intentId}\nflowId: ${phase.flowId}\ngoal: ${goal}\n---\n# Intent entry\n`);
        await turn.call("request_choice", { title: "Z3 confirm the actual intent draft", question: "Review the current draft", cardKind: "intent-confirm",
          flowId: phase.flowId, intentId, options: [{ id: "confirm", label: "Confirm" }, { id: "revise", label: "Revise" }] });
        return;
      }
      if (turn.roleId !== "product") return;
      const taskId = taskInPrompt(turn.text);
      assert.ok(taskId && turn.turnId, turn.text);
      const task = (await readTaskState(f.root)).records.get(taskId)?.created;
      assert.ok(task?.flowId && task.workflowId, turn.text);
      assert.equal(task.to, "product");
      if (task.stage === "A1") {
        await reportAs(turn, intake);
        return;
      }
      assert.equal(task.workflowId, instanceId);
      assert.equal(task.stage, "A2");
      assert.ok(turn.text.includes(customer), turn.text);
      assert.ok(turn.text.includes(task.flowId), turn.text);
      const { paths, header, intentId } = pathADocuments(task.flowId);
      product.push({ taskId, turnId: turn.turnId, flowId: task.flowId });
      const illegal = await turn.call("write_file", { path: "docs/product/foreign-flow-intent-v1.md", content: "Out of the current A2 write domain" });
      assert.equal(illegal.ok, false, illegal.message);
      log("z3-a2-foreign-flow-write-refused", { taskId, illegal });
      if (mode === "ready") await release.promise;
      if (turn.signal.aborted || mode === "unreported") return;
      if (imported) {
        await reportAs(turn, clarification, [], "blocked");
        return;
      }
      if (mode !== "missing-draft") {
        const content = header("project-intent/v1", `intentId: ${intentId}\ngoal: ${goal}\nstatus: draft`)
          .replace(`flowId: ${task.flowId}`, `flowId: ${mode === "wrong-flow" ? "foreign-flow" : task.flowId}`);
        await writeAs(turn, paths.intent, `${content}# Intended project\n\nConfirmed scope is a local example. Units remain to be clarified.\n`);
      }
      if (resumeReport) {
        interrupted = await daprdListener(f);
        assert.ok(interrupted);
        process.kill(interrupted.pid, "SIGKILL");
        log("z3-a2-daprd-exit-before-report-consumption", interrupted);
      }
      const evidence = mode === "missing-draft" ? [] : [paths.intent];
      await reportAs(turn, "The product draft is ready for the customer evidence gate.", evidence);
      if (resumeReport) await reportAs(turn, "The product draft is ready for the customer evidence gate.", evidence);
    }, log);
    const options = { pickWorkflowDefinition: async () => chosen };
    handle = await app(f, model, log, options);
    t.after(() => { release.resolve(); return handle.close(); });
    if (imported) {
      const source = await readFile(new URL("../../../docs/workflows/path-a.yaml", import.meta.url), "utf8");
      const renamed = source.replace("id: path-a", `id: ${definitionId}`).replaceAll("write-intent", stepId)
        .replaceAll("needs-clarification", "ask-customer");
      for (const [name, contents] of [
        ["wrong-role", renamed.replace(/(action: author-intent-direct\s+role: )product/, "$1convener")],
        ["missing-clarify", renamed.replace(/,\s*clarify: ask-customer/, "")],
        ["unsafe-clarify", renamed.replace("clarify: ask-customer", "clarify: confirm-intent")],
      ]) {
        assert.notEqual(contents, renamed, name);
        await write(f.directory, `${name}.yaml`, contents);
        chosen = path.join(f.directory, `${name}.yaml`);
        const refused = await handle.desktop.importDurableWorkflow(project);
        assert.equal(refused.ok, false, JSON.stringify(refused));
        log("z3-a2-illegal-yaml-refused", { name, refused });
      }
      assert.deepEqual(businessDb(f, db => db.prepare("SELECT id FROM instance").all()), []);
      assert.equal((await readTaskState(f.root)).records.size, 0);
      await write(f.directory, "renamed.yaml", renamed);
      chosen = path.join(f.directory, "renamed.yaml");
    }
    const definition = unwrap(imported ? await handle.desktop.importDurableWorkflow(project)
      : await handle.desktop.validateDurableWorkflow({ ...project, definitionId, source: "preset" }));
    assert.equal(definition.version, 3);
    const started = unwrap(await handle.startViaChief({ ...project, definitionId, source: imported ? "project" : "preset",
      expectedDigest: definition.digest, summary: customer }));
    assert.ok(started.instance);
    instanceId = started.instance.instanceId;
    if (mode === "ready") {
      const prior = await until("A2 product turn is held before formal report", async () => product[0], model.errors);
      assert.equal((await view())?.action, "author-intent-direct");
      assert.equal((await view())?.stepId, stepId);
      assert.deepEqual(productReports(f, instanceId, "A2"), []);
      assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "intent-confirm"), false);
      log("z3-direct-a2-held-before-formal-report", { prior, phase: await view() });
      release.resolve();
    }
    if (resumeReport) {
      const pending = await until("A2 report is stored before Dapr recovery", async () => productReports(f, instanceId, "A2")
        .find(row => row.state === "pending"), model.errors);
      assert.ok(interrupted);
      log("z3-a2-report-persisted-before-close", { pending, interrupted, product });
      await handle.close();
      handle = await app(f, model, log, options);
      const resumed = await until("A2 instance recovers on a replacement sidecar", () => daprdListener(f), model.errors);
      assert.notEqual(resumed.pid, interrupted.pid);
      log("z3-a2-same-instance-reopen", { instanceId, interrupted, resumed });
    }
    const stop = imported || mode === "unreported";
    const invalidDraft = mode === "missing-draft" || mode === "wrong-flow";
    const ending = await until("expected A2 branch or A3 blocker", async () => {
      const now = await view();
      if (!now) return;
      if (stop && now.status === "blocked" || !stop && now.action === "confirm-intent" && (!invalidDraft || now.blockedReason)) return now;
    }, model.errors);
    assert.equal(ending.instanceId, instanceId);
    assert.equal(ending.definitionDigest, definition.digest);
    assert.equal(product.length, 1);
    const [a2] = product;
    assert.equal(ending.flowId, a2.flowId);
    const taskState = await readTaskState(f.root);
    const a2Tasks = [...taskState.records.values()].filter(record => record.created?.stage === "A2");
    assert.deepEqual(a2Tasks.map(record => record.taskId), [a2.taskId]);
    const reports = productReports(f, instanceId, "A2");
    assert.equal(reports.length, 1);
    assert.equal(reports[0].state, "consumed");
    const slots = sqliteSnapshot(f, instanceId);
    const effects = slots.effect?.filter(row => row.business_key === `model:${a2.taskId}`) ?? [];
    assert.equal(effects.length, 1);
    assert.equal(JSON.parse(String(effects[0].data)).result?.result?.turnId, a2.turnId);
    assert.equal(await exists(path.join(f.root, "docs/product/foreign-flow-intent-v1.md")), false);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    if (stop || invalidDraft) {
      assert.deepEqual(confirmCalls, []);
      assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "intent-confirm"), false);
      if (stop) {
        assert.equal(ending.stepId, imported ? "ask-customer" : "blocked");
        assert.ok(ending.blockedReason && (!imported || ending.blockedReason.includes(clarification)), JSON.stringify(ending));
        const notice = await until("the Chief's durable notice carries the current A2 result", async () => (await readRoleLog(f.root, { roleId: "chief" })).entries
          .find(entry => entry.kind === "workflow.notice" && entry.taskId === a2.taskId), model.errors);
        if (imported) assert.ok(notice.summary?.includes(clarification));
        log("z3-a2-stop-notified", { mode, notice });
      }
      if (invalidDraft) {
        const notice = await until("the invalid draft is referred to the Chief", async () => (await readRoleLog(f.root, { roleId: "chief" })).entries
          .find(entry => entry.kind === "workflow.notice" && entry.summary?.includes("A3 意图审批待幕僚处理")), model.errors);
        assert.match(ending.blockedReason ?? "", /意图|草稿|intent/i);
        log("z3-a3-invalid-draft-notified", { mode, notice });
      }
    } else {
      const card = await until("A3 card with approved draft proof", async () => [...handle.cards.values()]
        .find(row => row.request.cardKind === "intent-confirm"), model.errors);
      const file = pathADocuments(a2.flowId).paths.intent;
      const draft = await readFile(path.join(f.root, file));
      const current = (await readTaskState(f.root)).events.find(event => event.kind === "request.created" && event.requestId === card.id);
      assert.ok(current?.kind === "request.created");
      assert.equal(current.documentRefs?.find(document => document.path === file)?.sha256, sha256(draft));
      if (mode === "draft-drift") {
        await write(f.root, file, `${draft.toString("utf8")}\nUnapproved change after the card.\n`);
        const rejected = await handle.respond(card.id, "confirm", () => true);
        assert.equal(rejected.ok, false, JSON.stringify(rejected));
        assert.equal((await view())?.action, "confirm-intent");
        assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "request.resolved" && event.requestId === card.id), false);
        log("z3-a3-changed-draft-refused", { rejected, card: card.id, file, draftSha256: sha256(draft) });
      } else {
        assert.equal((await handle.respond(card.id, "confirm", () => true)).ok, true);
        await until("actual card approval advances to A4", async () => (await view())?.action === "planning-prepare" ? true : undefined, model.errors);
        log("z3-a3-approved-current-draft", { card: card.id, file, draftSha256: sha256(draft) });
      }
    }
    log("z3-direct-a2-outcome", { mode, ending, product, reports, effects, a2Tasks });
  });
}

test("Native Windows YAML direct product intent stays uncertain after the runtime host exits before a receipt", windowsDapr, async t => {
  const f = await emptyFixture();
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const fixtureUrl = new URL("./fixture.ts", import.meta.url).href;
  const taskUrl = new URL("../../../src/common/编排/task-state.ts", import.meta.url).href;
  const childScript = `
    import assert from 'node:assert/strict';
    import { app, daprdListener, modelFixture, sqliteSnapshot, successful, until, unwrap } from ${JSON.stringify(fixtureUrl)};
    import { readTaskState } from ${JSON.stringify(taskUrl)};
    const f=JSON.parse(process.argv[1]);
    const log=(event,value)=>process.stdout.write(JSON.stringify({event,value})+'\\n');
    let original;
    const model=modelFixture(async turn=>{
      if(turn.roleId!=='product') return;
      const taskId=/任务编号：#([0-9a-z-]+)\\b/.exec(turn.text)?.[1];
      assert.ok(taskId && turn.turnId);
      const task=(await readTaskState(f.root)).records.get(taskId)?.created;
      if(task?.stage==='A1') {
        await successful(turn,'submit_report',{status:'completed',summary:'A1 deliberately has no file reference.'});
        return;
      }
      assert.equal(task?.stage,'A2');
      original={taskId,turnId:turn.turnId};
      // The simulated model has entered its turn, with neither a result nor a terminal event.
      await new Promise(()=>{});
    },log);
    const handle=await app(f,model,log);
    try {
      const view=unwrap(await handle.startViaChief({definitionId:'path-a',source:'preset',summary:'Draft one local project intent for crash recovery verification'}));
      const instanceId=view.instance.instanceId;
      const effect=await until('original A2 runtime began with unknown outcome',async()=>{
        if(!original) return;
        return sqliteSnapshot(f,instanceId).effect?.find(row=>row.business_key==='model:'+original.taskId && row.state==='unknown');
      },model.errors);
      const listener=await daprdListener(f);
      assert.ok(listener);
      const result={instanceId,original,effect,listener,hostPid:process.pid};
      // Dispose only the isolated native assets, leaving the live model promise and desktop session unsettled.
      await handle.durable.close();
      await new Promise(resolve=>process.stdout.write('Z3_UNCERTAIN '+JSON.stringify(result)+'\\n',resolve));
      process.exit(86);
    } finally { await handle.close(); }
  `;
  const child = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", childScript, JSON.stringify(f)],
    { timeout: 90_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
    .then(result => ({ ...result, code: 0 }), error => ({ stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? ""), code: error.code }));
  t.diagnostic(child.stdout);
  if (child.stderr) t.diagnostic(child.stderr);
  assert.equal(child.code, 86, "the isolated runtime host must exit before the held model emits a report");
  const checkpoint = child.stdout.split(/\r?\n/).find(line => line.startsWith("Z3_UNCERTAIN "));
  assert.ok(checkpoint, child.stdout);
  const prior = JSON.parse(checkpoint.slice("Z3_UNCERTAIN ".length)) as {
    instanceId: string; original: { taskId: string; turnId: string }; hostPid: number; listener: { pid: number };
  };
  assert.notEqual(prior.hostPid, process.pid);
  assert.deepEqual(productReports(f, prior.instanceId, "A2"), []);
  const authNotices = () => readRoleLog(f.root, { roleId: "chief" }).then(log => log.entries.filter(entry => entry.kind === "workflow.notice"
    && entry.ref === `product-send-uncertain:${prior.original.taskId}` && entry.taskId === prior.original.taskId));
  const duplicateModelTurns: string[] = [];
  const model = modelFixture(async turn => { if (turn.roleId === "product") duplicateModelTurns.push(turn.text); }, log);
  let restored = await app(f, model, log);
  t.after(() => restored.close());
  const selector = { projectRoot: f.root, instanceId: prior.instanceId };
  const check = async () => {
    const live = unwrap(await restored.desktop.getDurableWorkflowProjection(selector));
    if (live.controlPlane.state === "ready" && live.instance?.blockedReason?.includes("待核对")) return live.instance;
  };
  const viewed = await until("the original A2 uncertainty and actual Chief notice are visible", async () => {
    const value = await check();
    const notices = await authNotices();
    if (value && notices.length) return { value, notices };
  }, model.errors);
  const resumed = await daprdListener(f);
  assert.ok(resumed);
  assert.notEqual(resumed.pid, prior.listener.pid);
  assert.equal(viewed.value.action, "author-intent-direct");
  assert.equal(viewed.notices.length, 1);
  assert.match(viewed.notices[0].summary ?? "", /核对原回合|等待原回执/);
  const first = viewed.notices[0];
  await restored.close();
  restored = await app(f, model, log);
  const after = await until("same unresolved instance persists across a repeated reopen", check, model.errors);
  assert.equal(after.instanceId, prior.instanceId);
  assert.equal((await authNotices()).length, 1);
  assert.deepEqual((await authNotices())[0], first);
  assert.deepEqual(duplicateModelTurns, []);
  assert.deepEqual(productReports(f, prior.instanceId, "A2"), []);
  const durableSend = sqliteSnapshot(f, prior.instanceId).effect?.filter(row => row.business_key === `model:${prior.original.taskId}`) ?? [];
  assert.equal(durableSend.length, 1);
  assert.equal(durableSend[0].state, "unknown");
  assert.equal(JSON.parse(String(durableSend[0].data)).result?.result?.turnId, prior.original.turnId);
  const records = [...(await readTaskState(f.root)).records.values()].filter(record => record.created?.stage === "A2");
  assert.deepEqual(records.map(row => row.taskId), [prior.original.taskId]);
  log("z3-a2-unknown-same-key-reopen-no-resend", { prior, resumed, after, notice: first, durableSend });
});

async function assertContenderBlocked(f: Awaited<ReturnType<typeof emptyFixture>>, log: Log, checkpoint: string,
  expectedOwner: string, projectRoot = f.root, expectedCode = "workflow-owner-conflict") {
  const before = await readTaskState(projectRoot);
  const directory = path.join(f.directory, `contender-${checkpoint}`);
  await mkdir(directory);
  const isolatedContender = { directory, root: projectRoot, userDataRoot: path.join(directory, "data") };
  const childScript = `
    import { app, modelFixture } from ${JSON.stringify(new URL("./fixture.ts", import.meta.url).href)};
    const input = JSON.parse(process.argv[1]);
    const turns = [];
    const model = modelFixture(async turn => { turns.push(turn.roleId); }, () => {});
    const handle = await app(input, model, () => {});
    try {
      const store = await handle.durable.store();
      const owner = await store.owner(input.root);
      const result = await handle.startViaChief({ projectRoot: input.root, definitionId: "path-a",
        enabled: true, requestId: "w5-contender", summary: "An independent window requests the occupied project" });
      process.stdout.write("W5_CONTENDER " + JSON.stringify({ pid: process.pid, result, turns, owner,
        instances: store.activeProjections().length }) + "\\n");
    } finally { await handle.close(); }
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", childScript, JSON.stringify(isolatedContender)],
    { windowsHide: true, timeout: 45_000 });
  const result = stdout.split(/\r?\n/).find(line => line.startsWith("W5_CONTENDER "));
  assert.ok(result, stdout);
  const resultData = JSON.parse(result.slice("W5_CONTENDER ".length));
  assert.notEqual(resultData.pid, process.pid);
  const detail = JSON.stringify(resultData);
  log("cross-process-contender-result", { checkpoint, expectedOwner, contender: resultData });
  assert.equal(resultData.result.ok, false, detail);
  assert.equal(resultData.result.code, expectedCode, detail);
  if (expectedCode === "runtime-creation-admission-unproven") {
    assert.match(resultData.result.message, /runtime-protection-scope-unknown,custom-provider-factory-unverified/);
  }
  assert.equal(resultData.owner?.instanceId, expectedOwner, detail);
  assert.equal(resultData.instances, 0);
  assert.deepEqual(resultData.turns, []);
  assert.deepEqual((await readTaskState(projectRoot)).events, before.events, "a blocked competing app must not add a task or approval");
  log("cross-process-owner-conflict", { checkpoint, originalPid: process.pid, contenderAppData: isolatedContender.userDataRoot, contender: resultData });
}

for (const checkpoint of ["intent-reopen", "baseline-recovery", "workflow-owned-a9-baseline-correction", "linked-worktree", "full-chain", "project-full-chain", "direct-full-chain", "direct-a2-binding", "legacy-v2-a2-recovery", "a8-two-role-completeness", "previous-approved-a-resume", "workflow-owned-full-chain", "workflow-owned-verdict-mismatch", "workflow-owned-two-roles", "workflow-owned-revision-limit", "workflow-owned-bounded-workers", "workflow-owned-staging-recovery", "workflow-owned-reviewer-precheck",
  "workflow-owned-document-revision", "workflow-owned-document-revision-rejected", "workflow-owned-v5-reopen", "workflow-owned-command-execution",
  "workflow-owned-r16-a11-seed", "workflow-owned-r17-a11-receipts", "workflow-owned-r17-a11-free-reply", "workflow-owned-r20-evidence-audit", "workflow-owned-r20-evidence-missing",
  "workflow-owned-r20-evidence-external", "workflow-owned-r20-evidence-external-command", "workflow-owned-r20-evidence-external-reviewer", "workflow-owned-r20-evidence-static",
  "workflow-owned-r20-evidence-route", "workflow-owned-r20-evidence-compromise", "workflow-owned-r20-evidence-compromise-approved",
  "workflow-owned-v10-assessment-evidence", "workflow-owned-v11-a6-groups", "workflow-owned-v11-a6-revise-invalid",
  "workflow-owned-v11-a12a-standard-rework", "workflow-owned-v11-a12a-standard-rework-exhausted",
  "workflow-owned-v11-commandless-evidence", "workflow-owned-v11-evidence-handback-repair", "workflow-owned-v11-blocked-workflow-recovery",
  "workflow-owned-v11-evidence-disposition-refresh",
  "workflow-owned-v11-a11-isolated-retest",
  "workflow-owned-r20-legacy-v8-publish",
  "workflow-owned-r21-roster-author", "workflow-owned-r21-roster-mapped", "workflow-owned-r21-roster-external", "workflow-owned-r21-roster-unconfigured",
  "workflow-owned-delegated-first", "workflow-owned-delegated-restart", "workflow-owned-delegated-intent-drift",
  "workflow-owned-delegated-revision-rejected", "workflow-owned-delegated-revision-drift", "workflow-owned-delegated-merge-base-drift",
  ...environmentModes.map(mode => `workflow-owned-environment-${mode}` as const),
  "release-recovery", "standard-recovery", "archive-drift", "old-candidate", "lightweight-acceptance", "acceptance-guard",
  "intent-stale-snapshot", "intent-revision-limit"] as const) test(`Native Windows external Path A from empty directory: ${checkpoint}`, {
  ...windowsDapr,
  ...(checkpoint === "workflow-owned-v11-evidence-disposition-refresh"
    && (process.env.ANS_WV6_NATIVE_WITHDRAWAL === "1" || process.env.ANS_PRE_NATIVE_EVIDENCE_ROUTE === "1"
      || process.env.ANS_CME_NATIVE_MISSING_EVIDENCE === "1") ? { timeout: 360_000 } : {}),
  skip: windowsDapr.skip || (checkpoint === `workflow-owned-environment-${classicBrowserMode}` && !process.env.ANS_R14_CLASSIC_GIT_PROJECT
    && "Set ANS_R14_CLASSIC_GIT_PROJECT to the read-only original classic-script Git source")
    || (checkpoint === `workflow-owned-environment-${r15BrowserMode}` && !process.env.ANS_R15_MISDISPATCH_TASK_STATE
      && "Set ANS_R15_MISDISPATCH_TASK_STATE to the read-only historical A11 journal")
    || (checkpoint === "workflow-owned-v11-blocked-workflow-recovery" && !process.env.ANS_BWR_LEGACY_RESOURCES
      && "Set ANS_BWR_LEGACY_RESOURCES to the verified pre-admission Windows source resources")
    || (checkpoint === "workflow-owned-v11-evidence-disposition-refresh"
      && !(process.env.ANS_BWR_LEGACY_RESOURCES && process.env.ANS_EVD_LEGACY_RESOURCES)
      && "Set ANS_BWR_LEGACY_RESOURCES and ANS_EVD_LEGACY_RESOURCES to the verified historical Windows source resources")
    || (checkpoint === "workflow-owned-r16-a11-seed" && (!r16SeedFile || !["pending", "terminal", "guard"].includes(r16Mode ?? ""))
      && "Set ANS_R16_A11_SEED_FILE and ANS_R16_A11_MODE to pending, terminal or guard")
    || (checkpoint === "workflow-owned-r17-a11-receipts" && !r17Modes.includes(configuredR17Mode ?? "")
      && `Set ANS_R17_A11_MODE to ${r17Modes.join(", ")}`)
    || (checkpoint === "workflow-owned-r20-legacy-v8-publish" && process.env.ANS_R20_RETIRED_EXECUTABLE_AVAILABLE !== "1"
      && "Requires the exact sealed R19 baseline resources for the pre-upgrade work")
    || (checkpoint === "workflow-owned-r21-roster-mapped" && !r21HistoricalProject
      && "Requires the exact R20 read-only original documents")
    || (checkpoint.startsWith("workflow-owned-environment-workspace-static-browser-mount-") && !process.env.ANS_R14_MOUNT_GIT_PROJECT
      && "Set ANS_R14_MOUNT_GIT_PROJECT to the read-only original direct-mount Git source"),
}, async t => {
  const a9Correction = checkpoint === "workflow-owned-a9-baseline-correction";
  const a9PresetRecovery = checkpoint === "baseline-recovery" && process.env.ANS_A9C_NATIVE_BASELINE_V11 === "1";
  const r16 = checkpoint === "workflow-owned-r16-a11-seed";
  const freeReply = checkpoint === "workflow-owned-r17-a11-free-reply";
  const isolatedRetest = checkpoint === "workflow-owned-v11-a11-isolated-retest";
  const evidenceDisposition = checkpoint === "workflow-owned-v11-evidence-disposition-refresh";
  const formalEvidenceRecovery = evidenceDisposition && process.env.ANS_AFR_NATIVE_REPORT_RECOVERY === "1";
  const withdrawRevision = evidenceDisposition && process.env.ANS_WV6_NATIVE_WITHDRAWAL === "1";
  const preserveRoute = evidenceDisposition && process.env.ANS_PRE_NATIVE_EVIDENCE_ROUTE === "1";
  const missingEvidenceChoice = evidenceDisposition && process.env.ANS_CME_NATIVE_MISSING_EVIDENCE === "1";
  const revisionLimitBlocker = evidenceDisposition && (missingEvidenceChoice || process.env.ANS_RLB_NATIVE_REVISION_LIMIT === "1");
  const receiptReuse = evidenceDisposition && (withdrawRevision || preserveRoute || revisionLimitBlocker || process.env.ANS_RRV_NATIVE_RECEIPT_REUSE === "1");
  const revisionReturnCorrection = evidenceDisposition && process.env.ANS_DRC_NATIVE_RETURN_CORRECTION === "1";
  const revisionBehaviorLength = evidenceDisposition && process.env.ANS_RBL_NATIVE_BEHAVIOR_LENGTH === "1";
  const blockedWorkflowRecovery = checkpoint === "workflow-owned-v11-blocked-workflow-recovery" || evidenceDisposition;
  const evidenceHandback = checkpoint === "workflow-owned-v11-evidence-handback-repair" || blockedWorkflowRecovery;
  let recoveryCandidate = false;
  let dispositionCandidate = false;
  let receiptReuseCandidate = !receiptReuse;
  const recoveryLegacyResources = blockedWorkflowRecovery ? process.env.ANS_BWR_LEGACY_RESOURCES : undefined;
  const dispositionLegacyResources = evidenceDisposition ? process.env.ANS_EVD_LEGACY_RESOURCES : undefined;
  const receiptReuseBaseline = receiptReuse ? process.env.ANS_RRV_LEGACY_RESOURCES : undefined;
  if (receiptReuse) assert.ok(receiptReuseBaseline, "Set ANS_RRV_LEGACY_RESOURCES to the exact pre-reuse Windows source resources");
  const modelRuntime = isolatedRetest ? "claude" : "pi";
  const commandlessEvidence = checkpoint === "workflow-owned-v11-commandless-evidence" || isolatedRetest || evidenceHandback;
  const issueCommandless = commandlessEvidence || freeReply;
  const r17 = checkpoint === "workflow-owned-r17-a11-receipts" || issueCommandless;
  const r17Mode = freeReply || isolatedRetest ? "approval-denied" : commandlessEvidence ? "recover" : configuredR17Mode;
  const legacyFrozenA = checkpoint === "workflow-owned-r20-legacy-v8-publish";
  const rosterContext = checkpoint.startsWith("workflow-owned-r21-roster-");
  const rosterMapped = checkpoint === "workflow-owned-r21-roster-mapped";
  const rosterUnconfigured = checkpoint === "workflow-owned-r21-roster-unconfigured";
  const rosterBaseline = rosterContext && (rosterUnconfigured || process.env.ANS_R21_EXPECT_R20 === "1");
  const assessmentEvidence = checkpoint === "workflow-owned-v10-assessment-evidence";
  const groupedRevision = checkpoint === "workflow-owned-v11-a6-revise-invalid";
  const groupedProposal = checkpoint === "workflow-owned-v11-a6-groups" || groupedRevision;
  const standardRework = checkpoint.startsWith("workflow-owned-v11-a12a-standard-rework");
  const standardReworkExhausted = checkpoint === "workflow-owned-v11-a12a-standard-rework-exhausted";
  const evidenceAudit = a9Correction || a9PresetRecovery || rosterContext || checkpoint.startsWith("workflow-owned-r20-evidence-") || assessmentEvidence || groupedProposal || standardRework || issueCommandless;
  const evidenceCompromise = checkpoint.startsWith("workflow-owned-r20-evidence-compromise");
  const compromiseApproved = checkpoint === "workflow-owned-r20-evidence-compromise-approved";
  const evidenceMissing = checkpoint === "workflow-owned-r20-evidence-missing" || evidenceCompromise;
  const externalEvidence = checkpoint.startsWith("workflow-owned-r20-evidence-external") || checkpoint === "workflow-owned-r21-roster-external";
  const customReview = checkpoint === "workflow-owned-r20-evidence-external-reviewer";
  const evidenceRoute = checkpoint === "workflow-owned-r20-evidence-route";
  const evidenceCommand = assessmentEvidence || commandlessEvidence || checkpoint === "workflow-owned-r20-evidence-audit" || checkpoint === "workflow-owned-r20-evidence-external-command";
  if (r16 || r17 || assessmentEvidence || checkpoint === `workflow-owned-environment-${preparationRepairMode}`) {
    const currentTestContext = process.env.NODE_TEST_CONTEXT;
    delete process.env.NODE_TEST_CONTEXT;
    t.after(() => {
      if (currentTestContext !== undefined) process.env.NODE_TEST_CONTEXT = currentTestContext;
    });
  }
  const empty = await emptyFixture(r17 ? process.env.ANS_R17_A11_SCRATCH : r16 ? process.env.ANS_R16_A11_SCRATCH
    : a9Correction || a9PresetRecovery ? process.env.ANS_A9C_NATIVE_SCRATCH : undefined);
  const f = blockedWorkflowRecovery ? { ...empty, root: await realpath(empty.root), selectedRoot: empty.root } : empty;
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  log("empty-project-input", { ...f, initialEntries: await readdir(f.root) });
  assert.deepEqual(await readdir(f.root), []);
  const workflowOwned = a9PresetRecovery || checkpoint.startsWith("workflow-owned-");
  const environment = environmentModes.find(mode => checkpoint === `workflow-owned-environment-${mode}`);
  const workspace = isWorkspace(environment) ? environment : undefined;
  const nativeBrowser = isNativeBrowserWorkspace(workspace);
  const r15 = isR15Workspace(workspace);
  const preparationRepair = workspace === preparationRepairMode;
  const preparationScopeRaces = preparationRepair && process.env.ANS_R18_PREP_SCOPE_RACES === "1";
  let selectedProjectRoot = f.root;
  const r15Scope = isR15Scope(workspace);
  const typedBuildRequired = workspace === r15BrowserMode && r15TypedStaticMode() === "required";
  const classicBrowser = workspace === classicBrowserMode;
  const mountWorkspace = isMountWorkspace(workspace);
  const mountRejected = mountWorkspace && workspace !== mountCompatMode;
  const browserValues = approvedBrowserDecisions(workspace);
  const concreteBrowserDecision = hasConcreteBrowserDecision(workspace);
  const intentCheck = workspace === intentCheckMode;
  const staticWorkspace = isStaticWorkspace(workspace);
  const reworkWorkspace = isReworkWorkspace(workspace);
  const workspacePaths = Object.keys(workspaceInputs(workspace));
  const environmentLocked = environment === "locked-reopen" || environment === "unapproved-source" || environment === "command-scope-auto-locked";
  const automaticShell = environment === "command-scope-auto-locked" || environment === "command-scope-auto-no-lock"
    || environment === "command-scope-auto-denied" || environment === "command-scope-auto-manual" || environment === "command-scope-target-arrived";
  const previousJudgeResources = process.env.ANS_W5_PREVIOUS_JUDGE_RESOURCES;
  let originalJudgePrompt: string | undefined;
  let exactJudgePolicy: typeof import("../../../src/common/编排/shell-judge-prompt.ts") | undefined;
  if (automaticShell && previousJudgeResources) {
    const policyUrl = (resources: string) => pathToFileURL(path.join(resources, "app/src/common/编排/shell-judge-prompt.ts")).href;
    const priorPolicy = await import(policyUrl(previousJudgeResources)) as typeof import("../../../src/common/编排/shell-judge-prompt.ts");
    originalJudgePrompt = priorPolicy.buildShellJudgeSystemPrompt();
    const exactResources = process.env.ANS_W5_APP_RESOURCES;
    assert.ok(exactResources);
    exactJudgePolicy = await import(policyUrl(exactResources));
  }
  const hostPreflight = environment !== undefined && !reportFirstModes.includes(environment);
  const compound = environment !== undefined && compoundModes.includes(environment);
  const environmentRechecks = environment === "locked-reopen" || environment === "no-lock" || environment === "installed-report-reopen"
    || environment === "field-criteria" || environment === "field-no-build-proof" || environment === "preflight-delivery-criteria"
    || environment === "preflight-opaque-criteria" || environment === "report-fallback"
    || environment === "command-scope-auto-locked" || environment === "command-scope-auto-no-lock" || !!workspace;
  const reviewerPrecheck = checkpoint === "workflow-owned-reviewer-precheck";
  const delegated = checkpoint.startsWith("workflow-owned-delegated-");
  const delegatedRestart = checkpoint === "workflow-owned-delegated-restart";
  const intentDrift = checkpoint === "workflow-owned-delegated-intent-drift";
  const revisionDrift = checkpoint === "workflow-owned-delegated-revision-drift";
  const mergeBaseDrift = checkpoint === "workflow-owned-delegated-merge-base-drift";
  const selections = new Map<string, readonly string[]>();
  const delegatedRounds = new Map<string, ModelTurn>();
  const delegatedResults = new Map<string, Awaited<ReturnType<ModelTurn["call"]>>>();
  const stagingRecovery = checkpoint === "workflow-owned-staging-recovery";
  const commandExecution = checkpoint === "workflow-owned-command-execution" ? workflowShellFixture(f.root, log) : undefined;
  const approvals: (EnvironmentReview & { allow: boolean; source: "operator" | "judge" })[] = [];
  const judgeReviews = new Map<string, EnvironmentReview>();
  const ordinaryJudgements: ShellJudgeResultPayload[] = [];
  const resumeOldApproval = Promise.withResolvers<void>();
  let movedCandidate: string | undefined;
  let heldStaging: string | undefined;
  let reviewedRestore: EnvironmentReview | undefined;
  let reviewWithoutDecisionRow: EnvironmentReview | undefined;
  const workspaceApprovals: { scope: AcceptanceWorkspaceReviewScope; allow: boolean }[] = [];
  const targetArrivalMarker = "an existing dependency tree arrived during approval\n";
  async function verifyRestoreReview(review: EnvironmentReview) {
    const { cwd, argv, scope } = review;
    assert.ok(scope);
    assert.equal(scope.kind, "application-isolated-npm-restore");
    assert.equal(scope.roleId, review.role);
    assert.equal(scope.toolCallId, review.toolCallId);
    assert.equal(path.relative(f.root, scope.projectRoot), "");
    assert.equal(path.relative(cwd, scope.stagingDirectory), "");
    assert.match(path.relative(f.root, cwd), /^\.ans[\\/]acceptance-npm-[^\\/]+$/);
    const privateRework = reworkWorkspace && !!scenario.reworkOrigin;
    const publish = privateRework ? path.join(f.root, ".ans", "acceptance-deps", scope.taskId, "node_modules") : path.join(f.root, "node_modules");
    assert.equal(path.relative(publish, scope.publishDirectory), "");
    if (privateRework) {
      const slot = await lstat(path.dirname(publish), { bigint: true });
      assert.deepEqual(scope.publishIdentity, { dev: String(slot.dev), ino: String(slot.ino) });
      assert.equal(await readFile(path.join(f.root, "node_modules", rootDependencySentinel), "utf8"), "pre-existing project cache\n");
    }
    assert.equal(path.relative(cwd, await realpath(cwd)), "");
    const staging = await lstat(cwd, { bigint: true });
    assert.ok(staging.isDirectory() && !staging.isSymbolicLink());
    assert.deepEqual(scope.stagingIdentity, { dev: String(staging.dev), ino: String(staging.ino) });
    assert.deepEqual(argv.slice(0, environmentLocked ? 2 : 3),
      environmentLocked ? ["npm", "ci"] : ["npm", "install", "--no-package-lock"]);
    for (const flag of ["--ignore-scripts", "--registry=https://registry.npmjs.org/", "--allow-git=none", "--allow-file=none",
      `--prefix=${cwd}`, `--userconfig=${path.join(cwd, "user.npmrc")}`, `--globalconfig=${path.join(cwd, "global.npmrc")}`,
      `--cache=${path.join(cwd, "cache")}`]) assert.ok(argv.includes(flag), argv.join(" "));
    assert.equal(await readFile(path.join(cwd, "user.npmrc"), "utf8"), "");
    assert.equal(await readFile(path.join(cwd, "global.npmrc"), "utf8"), "");
    assert.equal(await exists(path.join(cwd, packageLock)), environmentLocked);
    assert.equal(await exists(path.join(cwd, "node_modules")), false);
    assert.equal(await exists(scope.publishDirectory), false);
    assert.equal(scope.manifestSha256, sha256(await readFile(path.join(cwd, packageManifest))));
    assert.equal(scope.lockSha256, environmentLocked ? sha256(await readFile(path.join(cwd, packageLock))) : undefined);
    const view = await handle.durable.find(f.root, scope.instanceId);
    assert.ok(view?.acceptanceEnvironment?.basis);
    assert.equal(scope.instanceId, view.ref.instanceId);
    assert.equal(scope.flowId, view.flowId);
    assert.equal(scope.stepId, view.stepId);
    assert.equal(scope.attempt, view.attempt);
    assert.equal(scope.taskId, view.acceptanceEnvironment.childTask?.taskId);
    assert.equal(scope.effectKey, view.acceptanceEnvironment.effectKey);
    assert.equal(scope.candidateOid, git(f.root, "rev-parse", "HEAD"));
    assert.equal(scope.candidateOid, view.acceptanceEnvironment.basis.candidateOid);
    assert.equal(scope.criteriaSha256, view.acceptanceEnvironment.basis.criteria.sha256);
    assert.ok(scenario.environmentTurns.some(turn => turn.roleId === review.role && turn.taskId === scope.taskId && turn.turnId === scope.turnId));
    reviewedRestore = review;
    return scope;
  }
  const environmentShell: NonNullable<NonNullable<Parameters<typeof app>[3]>["shellOperatorPresenter"]> = {
    async present(prompt, display, metadata) {
      assert.ok((environment || r16 || r17 || evidenceAudit) && metadata);
      assert.equal(automaticShell, false, "the opted-in reviewer must decide without using the manual presenter");
      const workspaceScope = prompt.acceptanceWorkspaceScope;
      if (workspaceScope) {
        assert.ok(workspace);
        assert.equal(metadata.roleId, "verifier");
        assert.equal(workspaceScope.kind, "application-isolated-acceptance-workspace");
        assert.equal(workspaceScope.toolCallId, prompt.toolCallId);
        assert.equal(workspaceScope.roleId, metadata.roleId);
        assert.equal(workspaceScope.projectRoot, await realpath(f.root));
        assert.equal(workspaceScope.candidateOid, git(f.root, "rev-parse", "HEAD"));
        assert.equal(workspaceScope.inputDirectory, prompt.cwd);
        assert.deepEqual(prompt.argv, ["node", workspaceScope.launcherPath]);
        assert.deepEqual(display.argv, prompt.argv);
        assert.deepEqual(display.acceptanceWorkspaceScope, workspaceScope);
        assert.ok(display.text.includes(workspaceScope.outputDirectory));
        assert.equal(workspaceScope.operation, staticWorkspace ? "static" : undefined);
        if (staticWorkspace) assert.match(display.text, /静态|static/i);
        assert.ok(workspaceScope.previewLoopback && workspaceScope.previewTtlMs > 0 && workspaceScope.previewTtlMs <= 900_000);
        const identity = await lstat(workspaceScope.workspaceDirectory, { bigint: true });
        assert.equal(identity.isSymbolicLink(), false);
        assert.deepEqual(workspaceScope.workspaceIdentity, { dev: String(identity.dev), ino: String(identity.ino) });
        assert.deepEqual(await readdir(workspaceScope.outputDirectory), []);
        assert.deepEqual(await readdir(workspaceScope.evidenceDirectory), []);
        assert.equal(sha256(await readFile(workspaceScope.launcherPath)), workspaceScope.launcherSha256);
        const allow = workspace !== "workspace-denied" && workspace !== "workspace-static-denied";
        workspaceApprovals.push({ scope: workspaceScope, allow });
        if (workspace === "workspace-drift") await write(workspaceScope.outputDirectory, "user-kept.txt", "arrived during approval\n");
        log("r12-actual-workspace-operator-review", { scope: workspaceScope, argv: prompt.argv, allow, display: display.text });
        return { allow };
      }
      const { cwd, argv, acceptanceEnvironmentScope: scope } = display;
      assert.deepEqual(argv, prompt.argv);
      assert.deepEqual(scope, prompt.acceptanceEnvironmentScope);
      assert.equal(metadata.runtime, modelRuntime);
      const review = { role: metadata.roleId, argv, cwd, command: display.command, toolCallId: prompt.toolCallId, scope };
      let allow = true;
      if (preparationRepair && metadata.roleId === "env-bootstrap" && JSON.stringify(argv) === JSON.stringify(r15EnvTestArgv)) {
        assert.equal(scope, undefined);
        assert.equal(path.relative(f.root, cwd), "");
      } else if (metadata.roleId === "env-bootstrap") {
        const trusted = await verifyRestoreReview(review);
        assert.equal(Object.isFrozen(trusted), true);
        assert.equal(Object.isFrozen(trusted.stagingIdentity), true);
        assert.ok(display.text.includes(trusted.stagingDirectory));
        assert.ok(display.text.includes(trusted.publishDirectory));
        assert.match(display.text, /(?:生命周期|lifecycle scripts)/);
        allow = environment !== "install-denied";
        if (reworkWorkspace && scenario.reworkOrigin) {
          if (workspace === "workspace-rework-denied") allow = false;
          if (workspace === "workspace-rework-target-race") await write(trusted.publishDirectory, targetRaceSentinel, "arrived during approval\n");
        }
        if (environment === "preflight-candidate-drift") {
          const branch = git(f.root, "symbolic-ref", "HEAD");
          assert.match(branch, /^refs\/heads\/ans\/task\//);
          const previous = git(f.root, "rev-parse", "HEAD");
          movedCandidate = git(f.root, "rev-parse", "HEAD^");
          git(f.root, "update-ref", branch, movedCandidate, previous);
          log("r11-preflight-candidate-moved-during-recovery-approval", { branch, previous, movedCandidate });
        }
        if (environment === "command-scope-staging-changed") {
          const hold = path.join(path.dirname(cwd), `${path.basename(cwd)}-fixture-held`);
          assert.equal(await exists(hold), false);
          await rename(cwd, hold);
          await mkdir(cwd);
          heldStaging = hold;
          const replaced = await lstat(cwd, { bigint: true });
          assert.notEqual(String(replaced.ino), trusted.stagingIdentity.ino);
        }
      } else if (evidenceAudit && metadata.roleId === DEFAULT_EVIDENCE_COLLECTOR) {
        assert.deepEqual(argv, assessmentEvidence || commandlessEvidence ? r15SelfTestArgv : r20Command);
        assert.equal(path.relative(f.root, cwd), "");
      } else if (r17 && metadata.roleId === "worker") {
        assert.ok([r17DirectArgv, r17CheckArgv, r15SelfTestArgv].some(expected => JSON.stringify(expected) === JSON.stringify(argv)));
        assert.equal(path.relative(f.root, cwd), "");
        if (JSON.stringify(argv) === JSON.stringify(r15SelfTestArgv)) {
          allow = r17Mode !== "approval-denied" || isolatedRetest && scenario.r17RetestTurns.length === 2;
        }
      } else if ((r15 || r16) && metadata.roleId === "worker") {
        assert.deepEqual(argv, r15 && r15TestUsesNpm() ? r15NpmSelfTestArgv : r15SelfTestArgv);
        assert.equal(scope, undefined);
        assert.equal(path.relative(f.root, cwd), "");
      } else {
        assert.equal(metadata.roleId, "verifier");
        assert.equal(scope, undefined);
        if (compound && argv[2] === "dev") assert.deepEqual(argv, ["npm", "run", "dev"]);
        else assert.deepEqual(argv, ["npm", "run", "build"]);
        assert.equal(path.relative(f.root, cwd), "");
        allow = environment !== "assessment-denied";
      }
      const approval = { ...review, allow, source: "operator" as const };
      approvals.push(approval);
      log("r11-application-shell-review", approval);
      if (environment === "command-scope-unavailable") throw new Error("controlled approval presenter unavailable");
      if (environment === "claimed-approval-reopen") await resumeOldApproval.promise;
      return { allow };
    },
  };
  function emitShellJudgeResult(payload: ShellJudgeResultPayload) {
    const review = judgeReviews.get(payload.toolCallId);
    assert.ok(review && payload.command === review.command);
    assert.equal(payload.operator, "judge:pi");
    if (!review.scope && review.role === "env-bootstrap") {
      assert.equal(payload.verdict, "deny");
      ordinaryJudgements.push(payload);
    } else {
      approvals.push({ ...review, allow: payload.verdict === "allow", source: "judge" });
    }
  }
  const shellOptions = {
    ...(commandExecution ? { shellOperatorPresenter: commandExecution.presenter }
      : environment || r16 || r17 || evidenceAudit ? { shellOperatorPresenter: environmentShell, emitShellJudgeResult } : {}),
    ...(reworkWorkspace ? { watchdogOptions: { config: { tickMs: 1_000, patrolIntervalMs: 4_000 } } } : {}),
    ...(nativeBrowser ? { nativeAcceptanceBrowser: true } : {}),
    ...(preparationScopeRaces ? { chooseProjectRoot: async () => selectedProjectRoot } : {}),
  };
  const documentRevision = checkpoint.startsWith("workflow-owned-document-revision") || delegated;
  const revisionRejected = checkpoint === "workflow-owned-document-revision-rejected" || checkpoint === "workflow-owned-delegated-revision-rejected";
  const v5Reopen = checkpoint === "workflow-owned-v5-reopen";
  const boundedWorkers = checkpoint === "workflow-owned-bounded-workers" || reviewerPrecheck || stagingRecovery || documentRevision
    || v5Reopen || r16 || r17 || evidenceAudit || legacyFrozenA || !!commandExecution || !!environment;
  const twoRoles = customReview || checkpoint === "a8-two-role-completeness" || checkpoint === "workflow-owned-two-roles";
  const version3 = checkpoint === "direct-full-chain" || checkpoint === "a8-two-role-completeness"
    || checkpoint === "previous-approved-a-resume" || workflowOwned;
  const version2 = checkpoint === "direct-a2-binding" || checkpoint === "legacy-v2-a2-recovery";
  const direct = version3 || version2;
  const selectedLegacy = version2 ? legacyPathADirectA1 : legacyPathA;
  const v6Project = environment === "legacy-v6";
  const currentPathA = boundedWorkers && !v5Reopen && !v6Project && !reviewerPrecheck;
  const importedRecovery = environment === "no-lock";
  const definitionId = externalEvidence ? "local-threshold-evidence-review" : importedRecovery ? "renamed-acceptance-recovery" : "path-a";
  const renamedRecovery = importedRecovery ? (await pathAV7()).replace("id: path-a", `id: ${definitionId}`)
    .replace("  assess:", "  recheck-candidate:").replaceAll("next: assess", "next: recheck-candidate")
    .replace("restored: assess", "restored: recheck-candidate").replaceAll("open-recovery", "choose-recovery")
    .replaceAll("restore-environment", "perform-recovery").replace("action: open-environment-recovery\n    maxVisits: 2",
      "action: open-environment-recovery\n    maxVisits: 1") : undefined;
  const definitionImport = rosterUnconfigured || externalEvidence || importedRecovery || checkpoint === "project-full-chain" || reviewerPrecheck
    ? path.join(f.directory, "path-a.yaml") : undefined;
  const packageResources = process.env.ANS_W5_APP_RESOURCES;
  const preset = packageResources
    ? await readFile(path.join(packageResources, "app", "docs", "workflows", "path-a.yaml"), "utf8") : await pathAPreset();
  const usePreset = !definitionImport && !v6Project && (!workflowOwned || boundedWorkers) && version3;
  const pinV9 = usePreset && evidenceAudit && !a9Correction && !a9PresetRecovery && !assessmentEvidence && !groupedProposal && !standardRework && !issueCommandless;
  const pinV7 = usePreset && !r15 && !r16 && !r17 && !legacyFrozenA && !preparationRepair && !v5Reopen && checkpoint !== "previous-approved-a-resume"
    && !evidenceAudit && /^version: (?:[89]|\d{2,})\s*$/m.test(preset);
  let evidenceDefinition = externalEvidence
    ? (await pathAV9())
      .replace("id: path-a", `id: ${definitionId}`).replaceAll(/\bassess\b/g, "audit-current-candidate")
    : undefined;
  if (customReview && evidenceDefinition) evidenceDefinition = evidenceDefinition.replaceAll("role: verifier", "role: independent-reviewer");
  if (definitionImport) await write(f.directory, "path-a.yaml", rosterUnconfigured ? await pathAV7() : evidenceDefinition ?? renamedRecovery ?? (reviewerPrecheck
    ? (await pathAV6()).replaceAll("role: verifier", "role: worker") : legacyPathA));
  else if (pinV9) await write(f.root, "docs/workflows/path-a.yaml", await pathAV9());
  else if (pinV7) await write(f.root, "docs/workflows/path-a.yaml", await pathAV7());
  else if (v6Project) await write(f.root, "docs/workflows/path-a.yaml", await pathAV6());
  else if (workflowOwned && !boundedWorkers) await write(f.root, "docs/workflows/path-a.yaml", legacyPathAWorkflowOwned);
  else if (!version3) await write(f.root, "docs/workflows/path-a.yaml", selectedLegacy);
  const scenario = newPathAModel(f, log, {
    baseline: checkpoint === "baseline-recovery", a9Correction, a9PresetRecovery, standard: checkpoint === "standard-recovery",
    archive: checkpoint === "archive-drift" || checkpoint === "old-candidate", lightweight: checkpoint === "lightweight-acceptance",
    acceptanceGuard: checkpoint === "acceptance-guard", inheritedStage: checkpoint === "direct-a2-binding" ? "A2" : checkpoint === "intent-reopen" ? "A1" : undefined,
    direct, twoRoles, boundedWorkers, stagingRecovery, documentRevision, commandExecution, environment, r16, r17, r17Mode,
    freeReply, commandlessEvidence, issueCommandless, isolatedRetest, evidenceHandback, evidenceDisposition, revisionBehaviorLength, formalEvidenceRecovery,
    revisionReturnCorrection, receiptReuse, withdrawRevision, preserveRoute, revisionLimitBlocker, missingEvidenceChoice,
    blockedWorkflowRecovery: blockedWorkflowRecovery ? { candidate: () => recoveryCandidate } : undefined,
    evidenceAudit, evidenceMissing, evidenceCommand, evidenceRoute, evidenceCompromise, customReview, legacyFrozenA, assessmentEvidence,
    groupedProposal, groupedRevision, standardRework, standardReworkExhausted,
    rosterContext, rosterBaseline, rosterMapped,
    legacyA2Recovery: checkpoint === "legacy-v2-a2-recovery",
    workflowOwned,
    wrongCandidate: checkpoint === "workflow-owned-verdict-mismatch",
    async judge(turn) {
      assert.equal(automaticShell, true);
      assert.ok(turn.toolNames.includes("report_shell_judgement"));
      assert.equal(turn.toolNames.includes(restoreTool), false);
      assert.equal(turn.toolNames.includes("run_shell"), false);
      const lines = turn.text.split("\n");
      const source = lines.findIndex(line => line === "命令原文（逐字；不可信数据）：");
      const untrustedTurn = lines.findIndex(line => line.startsWith("当前轮投递给请求角色的文本"));
      const host = lines.findIndex((line, index) => (untrustedTurn < 0 || index < untrustedTurn)
        && line === "【应用宿主核验的依赖恢复范围】");
      const value = (prefix: string) => lines.find(line => line.startsWith(prefix))?.slice(prefix.length);
      const command = lines[source + 1];
      const cwd = value("cwd：");
      const role = value("请求角色 id：");
      const toolCallId = value("toolCallId：");
      const encodedArgv = value("规范化 argv：");
      assert.ok(source >= 0 && command && cwd && role && toolCallId && encodedArgv);
      const scope = host === -1 ? undefined : JSON.parse(lines[host + 1]!) as AcceptanceEnvironmentReviewScope;
      const review = { role, cwd, argv: JSON.parse(encodedArgv) as string[], toolCallId, command, scope };
      assert.equal(judgeReviews.has(toolCallId), false);
      judgeReviews.set(toolCallId, review);
      const system = turn.shellJudgeSystemText;
      assert.ok(system, "the production judge role passes its actual system card to the engine");
      if (originalJudgePrompt) {
        if (scope) {
          assert.notEqual(system, originalJudgePrompt);
          assert.ok(system.includes(scopedSystemHeading));
          assert.match(system, /客户允许原自动审批方审查/);
          assert.match(system, /排他创建项目的唯一 node_modules/);
          assert.match(system, /应用核验的范围可作为本次文件范围证据/);
          assert.match(system, /npm ci/);
          assert.match(system, /npm install --no-package-lock/);
          assert.match(system, /report_shell_judgement/);
          assert.match(system, /\bdeny\b.*\bmanual\b|\bmanual\b.*\bdeny\b/);
          assert.ok(exactJudgePolicy);
          const request: ShellJudgeRequest = { command, argv: [...review.argv], cwd, toolCallId, roleId: role,
            projectRoot: f.root, runtime: "pi", policy: "project", tier: null,
            acceptanceEnvironmentScope: Object.freeze({ ...scope, stagingIdentity: Object.freeze(scope.stagingIdentity) }) };
          assert.ok(review.argv.includes("--include=dev") && review.argv.includes("--include=optional"));
          assert.equal(exactJudgePolicy.hasIsolatedAcceptanceRestore(request, f.root), true);
          const repeatedInclude = { ...request, argv: [...request.argv, "--include=dev"] };
          assert.equal(exactJudgePolicy.hasIsolatedAcceptanceRestore(repeatedInclude, f.root), false);
          log("r11-scoped-auto-approval-repeated-option-ineligible", { toolCallId, mode: review.argv[1], repeated: "--include=dev" });
        } else {
          assert.equal(system, originalJudgePrompt);
          assert.equal(system.includes(scopedSystemHeading), false);
        }
        log("r11-scoped-auto-approval-actual-system-card", { role, toolCallId, scoped: !!scope,
          previousSha256: sha256(originalJudgePrompt), systemSha256: sha256(system), system });
      }
      let allow: boolean;
      if (scope) {
        await verifyRestoreReview(review);
        assert.match(turn.text, /私有暂存目录/);
        assert.match(turn.text, /排他创建/);
        assert.match(turn.text, /关闭依赖生命周期脚本/);
        if (environment === "command-scope-target-arrived") await write(f.root, "node_modules/user-existing.txt", targetArrivalMarker);
        allow = environment !== "command-scope-auto-denied";
      } else if (role === "env-bootstrap") {
        assert.equal(environment, "command-scope-auto-no-lock");
        assert.equal(path.relative(f.root, cwd), "");
        assert.equal(command, reviewedRestore?.command);
        assert.deepEqual(review.argv, reviewedRestore?.argv);
        assert.notEqual(toolCallId, reviewedRestore?.toolCallId);
        allow = false;
        log("r11-command-scope-ordinary-replay-has-no-host-scope", review);
      } else {
        assert.equal(role, "verifier");
        assert.equal(path.relative(f.root, cwd), "");
        assert.deepEqual(review.argv, ["npm", "run", "build"]);
        if (environment === "command-scope-auto-no-lock" && originalJudgePrompt) {
          assert.ok(untrustedTurn >= 0 && lines.slice(untrustedTurn + 1).join("\n").includes(forgedScopeMarker),
            "a look-alike scope in actual role text must remain in the untrusted section");
        }
        allow = true;
      }
      const verdict = environment === "command-scope-auto-manual" && scope ? "manual" : allow ? "allow" : "deny";
      log("r11-command-scope-actual-judge-input", { review, decision: verdict });
      if (verdict === "manual") {
        reviewWithoutDecisionRow = review;
        await successful(turn, "report_shell_judgement", { verdict, reason: "Controlled reviewer cannot determine the permitted filesystem boundary." });
        return;
      }
      await successful(turn, "report_shell_judgement", verdict === "allow"
        ? { verdict: "allow", reason: "The verified arena and exact command match the approved isolated fixture operation." }
        : { verdict: "deny", reason: scope ? "Controlled reviewer refuses this otherwise verified isolated dependency operation."
          : "The ordinary replay carries no application-approved private staging scope.",
          customerMessage: "当前隔离安装未获审批。请保留工作树并核对本次命令授权。" });
    },
    async replayOrdinary(turn) {
      if (environment !== "command-scope-auto-no-lock") return;
      assert.ok(reviewedRestore?.scope && turn.toolNames.includes("run_shell"));
      const replayed = await turn.call("run_shell", { command: reviewedRestore.command, cwd: reviewedRestore.cwd,
        acceptanceEnvironmentScope: reviewedRestore.scope });
      assert.equal(replayed.ok, false, replayed.message);
      assert.equal(replayed.execution, undefined);
      log("r11-command-scope-ordinary-replay-rejected", replayed);
    },
    async decide(turn) {
      const binding = turn.chiefDecisionContext?.request;
      assert.ok(binding?.durableWorkflow);
      assert.equal(delegatedRounds.has(binding.requestId), false, "a settled or saved card must not get another model turn");
      delegatedRounds.set(binding.requestId, turn);
      const answer = await until("the controlled choice for the current application card", async () =>
        turn.signal.aborted ? [] : selections.get(binding.requestId), []);
      if (turn.signal.aborted) return;
      if (binding.cardKind === "appointment") {
        const invalidRole = await decideBounded(turn, ["unapproved-test-role"], log);
        assert.equal(invalidRole.ok, false, invalidRole.message);
      }
      const reviseIntent = intentCheck && binding.cardKind === "intent-confirm" && answer[0] === "revise";
      if (reviseIntent) {
        const forbidden = await decideBounded(turn, ["confirm"], log);
        assert.equal(forbidden.ok, false, forbidden.message);
        log("r14-intent-check-invalid-a3-confirm-refused", forbidden);
      }
      const receipt = await decideBounded(turn, answer, log);
      const needsFreshBasis = intentDrift && binding.cardKind === "intent-confirm"
        || revisionDrift && binding.cardKind === "document-revision" || mergeBaseDrift && binding.cardKind === "merge-main";
      assert.equal(receipt.ok, !needsFreshBasis, receipt.message);
      delegatedResults.set(binding.requestId, receipt);
    },
  });
  const previousResources = recoveryLegacyResources ?? (legacyFrozenA ? historicalR19Resources : v5Reopen ? process.env.ANS_F8_PREVIOUS_PACKAGE_RESOURCES
    : checkpoint === "previous-approved-a-resume" ? process.env.ANS_F6_PREVIOUS_PACKAGE_RESOURCES : undefined);
  const frozenPresetResources = assessmentEvidence ? await historicalPathAV10Resources(f.directory, packageResources) : undefined;
  let holdStandardRevision = standardRework;
  let holdBlockedReply = freeReply;
  let holdIsolatedRecovery = isolatedRetest;
  let holdHandback = evidenceHandback && !blockedWorkflowRecovery;
  let holdRevisionLength = revisionBehaviorLength;
  let holdFormalRecovery = formalEvidenceRecovery;
  let holdRevisionCorrection = revisionReturnCorrection;
  let holdPreservedRoute = preserveRoute;
  let holdExhaustedReply = revisionLimitBlocker;
  let holdMissingEvidenceClose = missingEvidenceChoice;
  const pauseProjection = (view: import("../../../src/model/durable-workflow.ts").DurableProjection) =>
    holdStandardRevision && view.action === "independent-standard" && !!view.standardRework?.retriesUsed
      || holdBlockedReply && !!view.blockedRouting?.reply
      || holdIsolatedRecovery && !!view.a11Disposition?.isolatedRecovery
      || holdHandback && view.evidenceAudit?.handback?.state === "pending"
      || holdRevisionLength && !!view.documentRevision?.behaviorLengthRepair && !view.documentRevision.candidate
      || holdFormalRecovery && view.evidenceFormalRecovery?.state === "granted"
      || holdRevisionCorrection && view.documentRevision?.status === "pending" && !!view.documentRevision.correction
      || holdPreservedRoute && !!view.evidenceAudit?.route
      || holdExhaustedReply && !!view.blockedRouting?.revisionLimitExhausted && !!view.blockedRouting.reply
      || holdMissingEvidenceClose && !!view.evidenceAudit?.missingEvidenceClose;
  if (v5Reopen) assert.ok(previousResources, "Set ANS_F8_PREVIOUS_PACKAGE_RESOURCES to the verified r7 v5 package resources");
  if (checkpoint === "previous-approved-a-resume") assert.ok(previousResources, "Set ANS_F6_PREVIOUS_PACKAGE_RESOURCES to the verified previous package resources");
  let importChoice = definitionImport;
  let handle = await app(f, scenario.model, log, { ...shellOptions, pickWorkflowDefinition: async () => importChoice ?? null, bundleResources: previousResources ?? frozenPresetResources,
    modelRuntime, ...(standardRework || freeReply || isolatedRetest || evidenceHandback ? { pauseProjection } : {}),
    initialJudgeSwitches: { decision: false, approval: automaticShell },
    ...(r16 && r16Mode === "pending" ? { pauseA11ParentReduction: () => !!scenario.r16SourceReport } : {}),
  });
  scenario.bind(handle);
  t.after(async () => { resumeOldApproval.resolve(); scenario.pauseForRestart(); scenario.unblockFixture(); await handle.close(); });
  const definition = { projectRoot: f.root, definitionId };
  const source = definitionImport || pinV9 || pinV7 || v6Project || workflowOwned && !boundedWorkers ? "project" : version3 ? "preset" : "project";
  if (renamedRecovery) {
    for (const [id, invalid] of [["no-recovery-budget", renamedRecovery.replace("    maxVisits: 1\n", "")],
      ["no-recheck", renamedRecovery.replace("restored: recheck-candidate", "restored: archive")]]) {
      assert.notEqual(invalid, renamedRecovery);
      await write(f.directory, `${id}.yaml`, invalid);
      importChoice = path.join(f.directory, `${id}.yaml`);
      const refused = await handle.desktop.importDurableWorkflow(definition);
      assert.equal(refused.ok, false, JSON.stringify(refused));
      log("r11-invalid-recovery-graph-refused", { id, refused });
    }
    importChoice = definitionImport;
  }
  const selected = unwrap(definitionImport ? await handle.desktop.importDurableWorkflow(definition)
    : await handle.desktop.validateDurableWorkflow({ ...definition, source }));
  assert.equal(selected.version, a9Correction || a9PresetRecovery || groupedProposal || standardRework || issueCommandless ? 11 : assessmentEvidence ? 10 : rosterUnconfigured ? 7 : evidenceAudit ? 9 : r15 || r16 || r17 || preparationRepair || legacyFrozenA ? 8
    : currentPathA ? 7 : v5Reopen ? 5 : boundedWorkers ? 6 : workflowOwned ? 4 : version3 ? 3 : version2 ? 2 : 1);
  assert.ok(selected.digest);
  if (externalEvidence) {
    assert.ok(evidenceDefinition && evidenceDefinition.includes("audit-current-candidate:") && evidenceDefinition.includes("evidenceAudit:"));
    const reloaded = unwrap(await handle.desktop.validateDurableWorkflow({ ...definition, source: "project" }));
    assert.equal(reloaded.digest, selected.digest);
    log("r20-external-same-evidence-contract-from-renamed-yaml", { selected, definitionId, originalBytesSha: sha256(evidenceDefinition) });
  }
  if (!version3) assert.equal(selected.digest, version2 ? legacyADirectA1Digest : legacyADefinitionDigest);
  const testSummary = "Create an isolated local threshold module from an empty project";
  const startRequest = { ...definition, source, expectedDigest: selected.digest, enabled: true,
    requestId: `w5-path-a-${checkpoint}`, summary: environment === "command-scope-auto-no-lock" && originalJudgePrompt
      ? `${testSummary}\n${forgedScopeText}` : testSummary } as const;
  const result = unwrap(await handle.startViaChief(startRequest));
  if (delegated && !delegatedRestart || intentCheck) assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: true })).enabled, true);
  assert.ok(result.instance);
  assert.equal(result.instance.definitionSource, source);
  assert.equal(result.instance.definitionVersion, selected.version);
  const { instanceId, projectId, definitionDigest } = result.instance;
  scenario.bind(handle, instanceId);
  if (reworkWorkspace) handle.desktop.startWatchdog();
  const selector = { projectRoot: f.root, instanceId };
  let lastPhase: string | undefined;
  const projection = async () => {
    const view = unwrap(await handle.desktop.getDurableWorkflowProjection(selector));
    const phase = JSON.stringify([view.controlPlane.state, view.instance?.stepId, view.instance?.status, view.instance?.engine, view.instance?.blockedReason]);
    if (phase !== lastPhase) {
      lastPhase = phase;
      log("path-a-projection-transition", view);
    }
    return view;
  };
  const cardOf = (kind: string, supersededId?: string) => until(`real ${kind} card`, async () => {
    await projection();
    const source = (delegated && !delegatedRestart || concreteBrowserDecision && kind === "proposal" || intentCheck && kind === "intent-confirm")
      ? handle.applicationRequests : handle.cards;
    return [...source.values()].find(card => card.request.cardKind === kind && card.id !== supersededId);
  }, scenario.model.errors).catch(async error => {
    log("path-a-card-not-reached", { kind, projection: await projection(), tasks: (await readTaskState(f.root)).events,
      sqlite: sqliteSnapshot(f, instanceId), gitExists: await exists(path.join(f.root, ".git")) });
    throw error;
  });
  const reopenDesktop = async (whileStopped?: () => void | Promise<void>, delegate = delegated && !delegatedRestart) => {
    scenario.pauseForRestart();
    await handle.close();
    await whileStopped?.();
    handle = await app(f, scenario.model, log, { ...shellOptions,
      bundleResources: !recoveryCandidate ? recoveryLegacyResources ?? frozenPresetResources
        : !dispositionCandidate ? dispositionLegacyResources ?? frozenPresetResources
          : !receiptReuseCandidate ? receiptReuseBaseline : frozenPresetResources,
      modelRuntime, ...(standardRework || freeReply || isolatedRetest || evidenceHandback ? { pauseProjection } : {}),
      initialJudgeSwitches: { decision: delegate, approval: automaticShell } });
    scenario.bind(handle);
    scenario.resume();
  };
  const reopen = async (whileStopped?: () => void | Promise<void>, delegate = delegated && !delegatedRestart) => {
    await reopenDesktop(whileStopped, delegate);
    const after = await until("reopened native sidecar", () => daprdListener(f), scenario.model.errors);
    const view = (await projection()).instance;
    assert.equal(view?.instanceId, instanceId);
    assert.equal(view?.projectId, projectId);
    assert.equal(view?.definitionDigest, definitionDigest);
    if (reworkWorkspace) handle.desktop.startWatchdog();
    return after;
  };
  const reopenPendingCard = async (card: Awaited<ReturnType<typeof cardOf>>, kind: string) => {
    const before = await daprdListener(f);
    assert.ok(before);
    const after = await reopen();
    assert.notEqual(after.pid, before.pid);
    const resumed = await cardOf(kind);
    assert.equal(resumed.id, card.id);
    assert.deepEqual(resumed.request, card.request);
    log("original-pending-card-restored", { kind, before, after, resumed, sqlite: sqliteSnapshot(f, instanceId) });
    return resumed;
  };
  const answerDelegated = async (card: Awaited<ReturnType<typeof cardOf>>, selected: readonly string[], beforeDecision?: () => Promise<void>) => {
    const before = await daprdListener(f);
    assert.ok(before);
    if (delegatedRestart) {
      assert.equal(delegatedRounds.has(card.id), false);
      const after = await reopen(undefined, true);
      assert.notEqual(after.pid, before.pid);
      const replayed = await until("the original application card on a new native sidecar", async () =>
        handle.applicationRequests.get(card.id), scenario.model.errors);
      assert.equal(replayed.id, card.id);
      assert.deepEqual(replayed.request, card.request);
      log("delegated-pending-application-reopened", { id: card.id, cardKind: card.request.cardKind, before, after });
    } else assert.equal(handle.cards.has(card.id), false, "first application presentation needs no personal card");
    const round = await until("bounded Chief turn", async () => delegatedRounds.get(card.id), scenario.model.errors);
    assert.equal(round.chiefDecisionContext?.request.cardKind, card.request.cardKind);
    assert.equal(round.chiefDecisionContext?.request.requestId, card.id);
    const previous = sqliteSnapshot(f, instanceId);
    if (card.request.cardKind === "intent-confirm") {
      assert.equal(previous.fact?.some(row => row.business_key === `card-decided:${card.id}` || row.business_key === `intent-decision-applied:${card.id}`), false);
      assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "request.resolved" && event.requestId === card.id), false);
    }
    await beforeDecision?.();
    selections.set(card.id, selected);
    const reply = await until("the actual decision tool receipt", async () => delegatedResults.get(card.id), scenario.model.errors);
    if (delegatedRestart) assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: false })).enabled, false);
    const after = sqliteSnapshot(f, instanceId);
    if (card.request.cardKind !== "document-revision") {
      const prefix = card.request.cardKind === "merge-main" ? "release-decision"
        : card.request.cardKind === "workflow-blocked-scope" ? "blocked-scope-decided" : "card-decided";
      const key = `${prefix}:${card.id}`;
      const rows = after.fact?.filter(row => row.business_key === key);
      assert.equal(rows?.length, reply.ok ? 1 : 0);
      if (reply.ok) assert.match(String(rows?.[0]?.data), /"source":"delegated-chief"/);
    }
    log("delegated-card-effect-boundary", { id: card.id, selected, reply, before: previous, after });
    return reply;
  };
  if (checkpoint === "legacy-v2-a2-recovery") {
    const saved = await until("the actual v2 operations A2 refusal report is durable", async () => {
      const prior = scenario.legacyA2Failure;
      if (!prior) return;
      const history = await handle.desktop.getSessionHistory({ ...selector, roleId: "convener", runtime: "pi" });
      const report = history.reports?.find(row => row.taskId === prior.taskId && row.source.turnId === prior.turnId && row.status === "blocked");
      if (report) return { prior, report };
    }, scenario.model.errors);
    const before = await daprdListener(f);
    assert.ok(before);
    assert.equal((await projection()).instance?.definitionDigest, legacyADirectA1Digest);
    const after = await reopen(() => unlink(path.join(f.root, "docs/workflows/path-a.yaml")));
    assert.notEqual(after.pid, before.pid);
    assert.equal(unwrap(await handle.desktop.validateDurableWorkflow({ ...definition, source: "preset" })).version, 3);
    log("z3-v2-original-operations-report-reopened", { saved, before, after });
  }
  const intentCard = await cardOf("intent-confirm");
  const paths = scenario.documents.paths;
  assert.equal(await exists(path.join(f.root, ".git")), false);
  if (direct) {
    const boundFlow = (await projection()).instance?.flowId;
    assert.match(boundFlow ?? "", /^intake-[a-f0-9]{24}$/);
    assert.equal(paths.intent, `docs/product/${boundFlow}-intent-v1.md`);
  }
  if (definitionImport) assert.equal(sha256(await readFile(path.join(f.root, `docs/workflows/${definitionId}.yaml`))), sha256(await readFile(definitionImport)));
  else if (pinV9) assert.equal(sha256(await readFile(path.join(f.root, "docs/workflows/path-a.yaml"))), sha256(await pathAV9()));
  else if (pinV7) assert.equal(sha256(await readFile(path.join(f.root, "docs/workflows/path-a.yaml"))), sha256(await pathAV7()));
  else if (v6Project) assert.equal(sha256(await readFile(path.join(f.root, "docs/workflows/path-a.yaml"))), sha256(await pathAV6()));
  else if (workflowOwned && !boundedWorkers) assert.equal(sha256(await readFile(path.join(f.root, "docs/workflows/path-a.yaml"))), sha256(legacyPathAWorkflowOwned));
  else if (version3 || checkpoint === "legacy-v2-a2-recovery") assert.equal(await exists(path.join(f.root, "docs/workflows/path-a.yaml")), false);
  else assert.equal(sha256(await readFile(path.join(f.root, "docs/workflows/path-a.yaml"))), sha256(selectedLegacy));
  const product = await readFile(path.join(f.root, paths.intent));
  await access(path.join(f.root, paths.entry));
  const created = (await readTaskState(f.root)).events.find(event => event.kind === "request.created" && event.requestId === intentCard.id);
  assert.ok(created?.kind === "request.created");
  assert.equal(created.documentRefs?.find(document => document.path === paths.intent)?.sha256, sha256(product));
  log("a3-before-git", { id: intentCard.id, request: intentCard.request, intentSha: sha256(product), sqlite: sqliteSnapshot(f, instanceId) });
  if (intentDrift) {
    const changed = `${product.toString("utf8")}\nPhysical content injected by the test after the bounded Chief read the original material.\n`;
    const stale = await answerDelegated(intentCard, ["confirm"], () => write(f.root, paths.intent, changed));
    assert.equal(stale.ok, false);
    const fallback = await until("actionable card when the bounded evidence changed", async () => handle.cards.get(intentCard.id), scenario.model.errors);
    assert.ok(fallback.judgeNotice?.trim());
    assert.equal((await handle.respond(fallback.id, "confirm", () => true)).ok, false);
    assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "request.resolved" && event.requestId === intentCard.id), false);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    assert.equal((await projection()).instance?.action, "confirm-intent");
    log("delegated-intent-drift-no-decision", { stale, fallback, originalSha: sha256(product), changedSha: sha256(changed) });
    return;
  }
  if (checkpoint === "previous-approved-a-resume") {
    const original = await handle.durable.find(f.root, instanceId);
    assert.notEqual(original?.workflowOwnedDispatch, true);
    const resumed = await reopenPendingCard(intentCard, "intent-confirm");
    const next = await handle.durable.find(f.root, instanceId);
    assert.equal(next?.workflowOwnedDispatch === true, original?.workflowOwnedDispatch === true);
    assert.equal(next?.ref.definitionVersion, 3);
    assert.equal(next?.ref.definitionDigest, definitionDigest);
    assert.equal(unwrap(await handle.desktop.validateDurableWorkflow({ ...definition, source: "preset" })).version, 4);
    assert.equal((await handle.respond(resumed.id, "confirm", () => true)).ok, true);
    await until("a preexisting approved instance continues its original scheduling contract", async () => {
      const state = await readTaskState(f.root);
      return state.events.find(event => event.kind === "task.created" && event.taskKind === "stage-request"
        && event.stage === "A4" && event.workflowId === instanceId);
    }, scenario.model.errors);
    log("f6-old-approved-instance-continuation", { previousResources, original, next, card: resumed.id,
      facts: sqliteSnapshot(f, instanceId) });
    return;
  }
  if (checkpoint === "legacy-v2-a2-recovery") {
    const snapshot = sqliteSnapshot(f, instanceId);
    const recovery = snapshot.fact?.filter(row => row.business_key === "intent-recovery:write-intent:1") ?? [];
    assert.equal(recovery.length, 1);
    assert.equal(recovery[0].state, "consumed");
    assert.equal(productReports(f, instanceId, "A2").length, 1);
    const records = [...(await readTaskState(f.root)).records.values()].filter(record => record.created?.workflowId === instanceId
      && record.created.stage === "A2");
    assert.deepEqual(records.map(record => record.created?.to).sort(), ["convener", "product"]);
    assert.equal(records.find(record => record.created?.to === "convener")?.taskId, scenario.legacyA2Failure?.taskId);
    const finished = (await projection()).instance;
    assert.equal(finished?.definitionDigest, legacyADirectA1Digest);
    assert.equal(finished?.definitionVersion, 2);
    assert.equal((await handle.respond(intentCard.id, "confirm", () => true)).ok, true);
    await until("same saved v2 graph advances after its genuine A3 card", async () => (await projection()).instance?.action === "planning-prepare" ? true : undefined,
      scenario.model.errors);
    log("z3-v2-original-instance-recovery-complete", { finished, recovery, records, card: intentCard.id });
    return;
  }
  if (checkpoint === "direct-a2-binding") {
    const events = (await readTaskState(f.root)).events;
    const productTasks = events.filter(event => event.kind === "task.created" && event.to === "product");
    assert.equal(productTasks.length, 2);
    const [a1, a2] = productTasks;
    assert.equal(a1.kind, "task.created");
    assert.equal(a2.kind, "task.created");
    assert.equal(a1.stage, "A1");
    assert.equal(a2.stage, "A2");
    assert.equal(a1.flowId, a2.flowId);
    assert.equal(a1.workflowId, instanceId);
    assert.equal(a2.workflowId, instanceId);
    assert.equal(a2.from, "convener");
    assert.equal(productReports(f, instanceId).length, 1);
    log("direct-a1-generated-flow-passed-to-a2", { a1, a2, intentCard: intentCard.id });
    assert.equal((await handle.respond(intentCard.id, "confirm", () => true)).ok, true);
    await until("the observed A3 card settles before fixture teardown", async () => {
      const view = (await projection()).instance;
      if (view?.action === "planning-prepare") return view;
    }, scenario.model.errors);
    return;
  }
  if (checkpoint === "intent-stale-snapshot") {
    const changed = product.toString("utf8") + "\nW5 changed the product intent after the approval was presented.\n";
    await write(f.root, paths.intent, changed);
    const declined = await handle.respond(intentCard.id, "confirm", () => true);
    assert.equal(declined.ok, false);
    assert.match(declined.error ?? "", /document changed|stale|expired/i);
    const phase = (await projection()).instance;
    const facts = sqliteSnapshot(f, instanceId).fact ?? [];
    assert.equal(phase?.action, "confirm-intent");
    assert.equal(facts.some(row => row.business_key === `card-decided:${intentCard.id}`), false);
    assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "request.resolved" && event.requestId === intentCard.id), false);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    log("a3-changed-document-refused", { declined, phase, approvedSnapshot: sha256(product), currentSha: sha256(changed), facts });
    return;
  }
  if (checkpoint === "intent-revision-limit" || checkpoint === "workflow-owned-revision-limit") {
    const original = intentCard.id;
    const seen = new Set<string>();
    let current = intentCard;
    for (const ordinal of [1, 2, 3]) {
      seen.add(current.id);
      assert.equal(seen.size, ordinal);
      assert.equal((await handle.respond(current.id, "revise", () => true)).ok, true);
      if (ordinal === 1) {
        const conflict = await handle.respond(current.id, "confirm", () => true);
        assert.equal(conflict.ok, false, JSON.stringify(conflict));
        log("a3-conflicting-decision-refused", { original, conflict });
      }
      if (ordinal === 3) break;
      current = await until("fresh A3 revision card from the legal next attempt", async () => [...handle.cards.values()]
        .find(card => card.request.cardKind === "intent-confirm" && !seen.has(card.id)), scenario.model.errors);
      if (ordinal === 1) {
        const stale = await handle.respond(original, "confirm", () => true);
        assert.equal(stale.ok, false, JSON.stringify(stale));
        log("a3-retired-card-refused", { original, replacement: current.id, stale });
      }
    }
    const stopped = await until("configured revision limit reaches stopped", async () => {
      const view = (await projection()).instance;
      return view?.status === "stopped" ? view : undefined;
    }, scenario.model.errors);
    const resolved = (await readTaskState(f.root)).events.filter(event => event.kind === "request.resolved" && seen.has(event.requestId));
    assert.equal(resolved.length, 3);
    assert.equal(seen.size, 3);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    if (workflowOwned) {
      const tasks = [...(await readTaskState(f.root)).records.values()].filter(record => record.created?.stage === "A2");
      assert.equal(tasks.length, 3);
      assert.equal(new Set(tasks.map(task => task.taskId)).size, 3);
      for (const task of tasks) assert.equal(task.reports.length, 1);
      const reports = productReports(f, instanceId, "A2");
      assert.equal(reports.length, 3);
      assert.equal(reports.every(row => row.state === "consumed"), true);
      log("f6-separate-real-attempts-and-original-report-counts", { tasks, reports });
    }
    log("a3-revision-limit-enforced", { stopped, resolved, sqlite: sqliteSnapshot(f, instanceId) });
    return;
  }
  if (checkpoint === "intent-reopen") {
    await assertContenderBlocked(f, log, "before-git", instanceId);
    const [approved] = unwrap(await handle.desktop.listWorkflowStartProposals(selector));
    assert.equal(approved.instanceId, instanceId);
    const conflict = await handle.desktop.startDurableWorkflow({ ...startRequest, summary: "Different request under the previous display key" });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.code, "workflow-start-confirmation-required");
    log("recorded-start-and-legacy-entry-conflict", { approved, conflict });
    const yamlPath = "docs/workflows/path-a.yaml";
    const originalYaml = await readFile(path.join(f.root, yamlPath), "utf8");
    const brokenYaml = originalYaml.replace("action: product-prepare", "action: unregistered-w5-action");
    assert.notEqual(brokenYaml, originalYaml);
    await write(f.root, yamlPath, brokenYaml);
    const rejected = await handle.desktop.validateDurableWorkflow({ ...definition, source: "project" });
    assert.equal(rejected.ok, false, JSON.stringify(rejected));
    log("selected-project-definition-invalid", { original: sha256(originalYaml), broken: sha256(brokenYaml), rejected });
    const resumed = await reopenPendingCard(intentCard, "intent-confirm");
    assert.equal(await exists(path.join(f.root, ".git")), false);
    assert.equal((await handle.respond(resumed.id, "confirm", () => true)).ok, true);
    const advanced = await until("original intent approval consumed", async () => {
      const view = (await projection()).instance;
      if (view && view.action !== "confirm-intent") return view;
    }, scenario.model.errors);
    const resolutions = (await readTaskState(f.root)).events.filter(event => event.kind === "request.resolved" && event.requestId === resumed.id);
    assert.equal(resolutions.length, 1);
    log("a3-restored-original-no-git", { advanced, sqlite: sqliteSnapshot(f, instanceId) });
    return;
  }

  if (intentCheck) {
    const firstIntent = paths.intent;
    assert.equal(intentCard.request.kind, "choice");
    assert.deepEqual(intentCard.request.options.map(option => option.id).sort(), ["reject", "revise"]);
    assert.match(intentCard.request.question ?? "", /定案声明需修订/);
    assert.equal((await answerDelegated(intentCard, ["revise"])).ok, true);
    const revised = await until("the new A3 application card after A2 revision", async () => [...handle.applicationRequests.values()]
      .find(card => card.request.cardKind === "intent-confirm" && card.id !== intentCard.id), scenario.model.errors);
    assert.equal(revised.request.kind, "choice");
    assert.ok(revised.request.options.some(option => option.id === "confirm"));
    assert.deepEqual(await readFile(path.join(f.root, firstIntent)), product);
    assert.equal(paths.intent, firstIntent.replace(/-v1\.md$/, "-v2.md"));
    const tasks = (await readTaskState(f.root)).events;
    const retired = tasks.find(event => event.kind === "request.resolved" && event.requestId === intentCard.id);
    assert.ok(retired?.kind === "request.resolved");
    assert.equal(retired.choice, "revise");
    const a2 = tasks.filter(event => event.kind === "task.created" && event.stage === "A2" && event.to === "product");
    assert.equal(a2.length, 2);
    const current = tasks.find(event => event.kind === "request.created" && event.requestId === revised.id);
    assert.ok(current?.kind === "request.created");
    assert.equal(current.documentRefs?.find(document => document.path === paths.intent)?.sha256, sha256(await readFile(path.join(f.root, paths.intent))));
    assert.equal(await exists(path.join(f.root, ".git")), false);
    assert.equal((await answerDelegated(revised, ["confirm"])).ok, true);
    log("r14-intent-check-original-revise-and-current-confirm", { firstIntent, retired, revised: revised.request, current, a2 });
  } else {
    assert.equal((delegated ? await answerDelegated(intentCard, ["confirm"]) : await handle.respond(intentCard.id, "confirm", () => true)).ok, true);
    if (concreteBrowserDecision) assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: true })).enabled, true);
  }
  if (rosterBaseline) {
    const baseline = await until("R20 original author tool rejects the exact isolated evidence directories", async () => scenario.rosterProbe, scenario.model.errors);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    log("r21-r20-actual-author-positive-file-write-negative-tool-read", { baseline, actual: await projection(), sqlite: sqliteSnapshot(f, instanceId) });
    return;
  }
  let proposedCard = await cardOf("proposal");
  if (groupedRevision) {
    const invalid = proposedCard;
    assert.equal(invalid.request.kind, "choice");
    assert.deepEqual(invalid.request.options.map(option => option.id), ["revise", "reject"]);
    assert.match(invalid.request.question ?? "", /rule-7.*5.*4/);
    const refused = await handle.respond(invalid.id, "accept", () => true);
    assert.equal(refused.ok, false);
    assert.equal((await handle.respond(invalid.id, "revise", () => true)).ok, true);
    proposedCard = await cardOf("proposal", invalid.id);
    const revision = scenario.groupedProposalRevisionTurn;
    assert.ok(revision);
    assert.ok(revision.text.includes(invalid.id));
    assert.match(revision.text, /应用校验结果：定案字段 "rule-7"有 5 个选项，每题最多 4 个/);
    assert.match(paths.proposal, /-v2\.md$/);
    const refusedReplay = await handle.respond(invalid.id, "revise", () => true);
    const revisionFacts = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === `card-decided:${invalid.id}`);
    assert.equal(revisionFacts?.length, 1);
    assert.equal(revisionFacts[0].state, "consumed");
    assert.equal(JSON.parse(String(revisionFacts[0].data)).fact.event.input.decision, "revise");
    log("v11-a6-invalid-field-revised-by-real-a5-then-represented", { invalid, refused, refusedReplay, revision, revisionFacts, proposedCard });
  }
  const proposalCard = groupedProposal || rosterContext && !rosterBaseline ? await reopenPendingCard(proposedCard, "proposal")
    : delegated || environment || evidenceAudit || legacyFrozenA ? proposedCard : await reopenPendingCard(proposedCard, "proposal");
  assert.equal(await exists(path.join(f.root, ".git")), false);
  const proposalRequest = (await readTaskState(f.root)).events.find(event => event.kind === "request.created" && event.requestId === proposalCard.id);
  assert.ok(proposalRequest?.kind === "request.created");
  const proposalDocuments = [paths.intent, paths.proposal, paths.modules, paths.roster, paths.architecture];
  assert.equal(proposalRequest.documentRefs?.length, proposalDocuments.length);
  for (const filename of proposalDocuments) {
    assert.equal(proposalRequest.documentRefs?.find(document => document.path === filename)?.sha256,
      sha256(await readFile(path.join(f.root, filename))));
  }
  if (rosterContext) {
    const after = await until("restored app project state authorizes only the original frozen evidence scope", async () => {
      const restored = await handle.desktop.getProjectState({ projectRoot: f.root });
      const flow = scenario.rosterProbe?.flowId;
      if (flow && restored.flows.some(item => item.flowId === flow)
        && !restored.blockers.some(item => item.flowId === flow && item.kind === "reference-invalid")) return restored;
    }, scenario.model.errors);
    log("r21-reopened-a6-restores-current-project-state-and-byte-references", { requestId: proposalCard.id,
      flow: scenario.rosterProbe?.flowId, site: after.blockers, documents: proposalRequest.documentRefs });
  }
  if (intentCheck) {
    const instance = await handle.durable.find(f.root, instanceId);
    assert.ok(instance);
    const store = await handle.durable.store();
    const a5 = store.listCapabilityEvents(instance.ref).find(row => row.event.input.kind === "task-report" && row.event.input.task.stage === "A5");
    assert.ok(a5?.event.input.kind === "task-report");
    assert.equal(a5.event.source.roleId, "rapporteur");
    const handback = store.getEvidence(instance.ref, a5.event.input.evidence) as { artifacts: { path: string; sha256: string }[] };
    assert.deepEqual(handback.artifacts.map(item => item.path).sort(), proposalDocuments.slice(1).sort());
    for (const artifact of handback.artifacts) assert.equal(artifact.sha256, sha256(await readFile(path.join(f.root, artifact.path))));
    log("r14-intent-check-current-a5-handback-paths-and-digests", { task: a5.event.input.task, source: a5.event.source, handback, a6: proposalRequest });
  }
  if (checkpoint === "baseline-recovery") {
    assert.match(instanceId, /^dw-[0-9a-f]+$/);
    // Abort only the fixture SQLite write of the actual Git success. The app still
    // performs and verifies its original Git and team-plan operations.
    businessDb(f, db => db.exec(`
      CREATE TRIGGER w5_interrupt_baseline BEFORE UPDATE OF state ON effect
      WHEN NEW.instance_id = '${instanceId}' AND NEW.business_key LIKE 'git:baseline:%' AND NEW.state = 'succeeded'
      BEGIN SELECT RAISE(ABORT, '${baselineInterruption}'); END;
    `), true);
  }
  if (rosterMapped) {
    assert.equal(proposalCard.request.kind, "choice");
    const recommended = proposalCard.request.options.find(option => option.recommended)
      ?? proposalCard.request.options.find(option => option.id.startsWith("accept"));
    assert.ok(recommended, JSON.stringify(proposalCard.request.options));
    assert.equal((await handle.respond(proposalCard.id, recommended.id, () => false)).ok, false);
    const accepted = await handle.respond(proposalCard.id, recommended.id, () => true);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    const approved = await until("one actual A6 accepted fact for the mapped original bytes", async () => {
      const rows = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === `card-decided:${proposalCard.id}`) ?? [];
      if (rows.length === 1 && rows[0].state === "consumed") return rows[0];
    }, scenario.model.errors);
    const chosen = JSON.parse(String(approved.data)).fact.event.input;
    assert.equal(chosen.decision, "approve");
    assert.deepEqual(chosen.provenance, { source: "customer" });
    assert.equal(await exists(path.join(f.root, ".git")), false);
    log("r21-original-byte-mapping-to-real-a6-authorization", { original: r21HistoricalFlow, mapped: (await projection()).instance?.flowId,
      proposalRequest, approved, selected: recommended.id });
    return;
  }
  if (groupedProposal) {
    assert.equal(proposalCard.request.kind, "choice");
    const groups = proposalCard.request.proposalQuestions;
    assert.ok(groups);
    assert.deepEqual(groups.map(group => [group.id, group.required, group.optionIds.length]),
      groupedProposalFields.map(field => [field.id, true, 4]));
    const answerIds = new Set(groups.flatMap(group => group.optionIds));
    assert.equal(answerIds.size, 52);
    const optionIds = proposalCard.request.options.map(option => option.id);
    assert.equal(optionIds.length, 55);
    assert.deepEqual(optionIds.filter(id => !answerIds.has(id)), ["accept", "revise", "reject"]);
    assert.ok([...answerIds].every(id => optionIds.includes(id)));
    const selected = ["accept", ...groups.map((group, index) => group.optionIds[index % 4]!)];
    const approvalKey = `card-decided:${proposalCard.id}`;
    const approvalRows = () => sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === approvalKey) ?? [];
    const rejected = await handle.respond(proposalCard.id, selected.slice(0, -1), () => true);
    assert.equal(rejected.ok, false, JSON.stringify(rejected));
    const duplicate = await handle.respond(proposalCard.id, [...selected.slice(0, -1), groups[0]!.optionIds[1]!], () => true);
    assert.equal(duplicate.ok, false, JSON.stringify(duplicate));
    assert.deepEqual(approvalRows(), []);
    const result = await handle.respond(proposalCard.id, selected, () => true);
    assert.equal(result.ok, true, JSON.stringify(result));
    const approved = await until("one consumed A6 approval", async () => {
      const rows = approvalRows();
      return rows.length === 1 && rows[0].state === "consumed" ? rows[0] : undefined;
    }, scenario.model.errors);
    const instance = await handle.durable.find(f.root, instanceId);
    assert.ok(instance);
    const decision = (await handle.durable.store()).lookup(instance.ref)?.proposalDecision;
    assert.equal(decision?.requestId, proposalCard.id);
    assert.equal(decision?.authority, "customer");
    assert.deepEqual(decision?.values, groupedProposalValues);
    assert.equal(decision?.proposal.sha256, sha256(await readFile(path.join(f.root, paths.proposal))));
    const attempt = await handle.respond(proposalCard.id, selected, () => true);
    assert.deepEqual(approvalRows(), [approved]);
    const mirrors = (await readTaskState(f.root)).events.filter(event => event.kind === "request.resolved" && event.requestId === proposalCard.id);
    assert.equal(mirrors.length, 1);
    const mirror = mirrors[0];
    assert.ok(mirror?.kind === "request.resolved");
    assert.equal(mirror.choice, "accept");
    assert.deepEqual(mirror.selectedOptionIds, selected);
    const appointment = await cardOf("appointment");
    assert.equal((await handle.respond(appointment.id, ["worker", "env-bootstrap", DEFAULT_EVIDENCE_COLLECTOR], () => true)).ok, true);
    const downstream = await until("the actual A11 role receives the A6 decision values", async () =>
      scenario.groupedProposalHandback, scenario.model.errors);
    log("v11-a6-grouped-decision-reopened-once-and-delivered-to-a11", { requestId: proposalCard.id, groups, rejected, duplicate, attempt,
      approved, decision, mirror, downstream });
    return;
  }
  const proposalChoice = concreteBrowserDecision ? proposalDecisionChoiceId(browserValues) : "accept";
  assert.equal((delegated || concreteBrowserDecision ? await answerDelegated(proposalCard, [proposalChoice]) : await handle.respond(proposalCard.id, "accept", () => true)).ok, true);
  if (rosterContext) {
    const approvedKey = `card-decided:${proposalCard.id}`;
    const first = await until("the one original A6 approval is consumed", async () => {
      const rows = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === approvedKey) ?? [];
      if (rows.length === 1 && rows[0].state === "consumed") return rows[0];
    }, scenario.model.errors);
    const repeated = await handle.respond(proposalCard.id, "accept", () => true);
    const after = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === approvedKey);
    assert.deepEqual(after, [first]);
    log("r21-reopened-a6-decision-single-settlement-and-original-documents", { first, repeated, current: after, proposalRequest });
  }
  if (concreteBrowserDecision) {
    assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: false })).enabled, false);
    const approved = await until("persisted concrete A6 decision", async () => {
      const current = await handle.durable.find(f.root, instanceId);
      if (current) return (await handle.durable.store()).lookup(current.ref)?.proposalDecision;
    }, scenario.model.errors);
    assert.deepEqual(approved.values, browserValues);
    assert.equal(approved.authority, "delegated-chief");
    assert.equal(approved.proposal.sha256, sha256(await readFile(path.join(f.root, paths.proposal))));
    assert.match(approved.selectionDigest, /^[a-f0-9]{64}$/);
    const mirror = (await readTaskState(f.root)).events.find(event => event.kind === "request.resolved" && event.requestId === proposalCard.id);
    assert.ok(mirror?.kind === "request.resolved");
    if (process.env.ANS_R14_CONTINUE_RECORDED_A6 !== "1") assert.equal(mirror.choice, "accept");
    assert.deepEqual(mirror.selectedOptionIds, [proposalChoice]);
    log("r14-a6-concrete-chief-selection", { selected: proposalChoice, approved, mirror });
  }
  if (twoRoles && !customReview) {
    const readGraph = () => businessDb(f, db => JSON.parse(String(db.prepare("SELECT data FROM instance WHERE id = ?").get(instanceId)?.data)).graph);
    const partial = await until("one required role is durably activated while the second is held", async () => {
      if (!scenario.partialRolesReady) return;
      const graph = readGraph();
      if (graph.activatedRoles?.includes("worker")) return graph;
    }, scenario.model.errors);
    assert.deepEqual(partial.activatedRoles, ["worker"]);
    assert.equal(partial.proofs["roles-active"], undefined);
    assert.equal((await projection()).instance?.action, "activate-roles");
    const tasks = (await readTaskState(f.root)).events;
    assert.equal(tasks.some(event => event.kind === "task.created" && event.stage === "A9"), false);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "appointment"), false);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    log("z3-a8-partial-cannot-advance", { approved: proposalCard.id, partial, tasks });
    scenario.continueSecondRole();
    if (!workflowOwned) {
      const denied = await until("the actual Operations close rejects drift in a trusted activation", async () => scenario.driftCloseRefused,
        scenario.model.errors);
      const drift = readGraph();
      assert.equal(drift.proofs["roles-active"], undefined);
      assert.equal((await projection()).instance?.action, "activate-roles");
      assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A9"), false);
      assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "appointment"), false);
      assert.equal(await exists(path.join(f.root, ".git")), false);
      log("z3-a8-drift-cannot-advance", { denied, drift, boundary: helperRoleFiles.boundaryYaml.path });
      await write(f.root, helperRoleFiles.boundaryYaml.path, helperRoleFiles.boundaryYaml.content);
      scenario.restoreTrustedRoleBytes();
    }
  }
  let recoveredBaseline: string | undefined;
  const a9NativeAddress = async () => {
    const current = await handle.durable.find(f.root, instanceId);
    assert.ok(current);
    const task = current.pendingTasks?.find(row => row.capability === "team-baseline" && row.roleId === "convener" && row.state === "pending");
    if (current.action === "team-baseline" && current.engine === "healthy" && task) return { current, task };
  };
  const a9BaselineFacts = (store: Awaited<ReturnType<typeof handle.durable.store>>, ref: DurableInstanceRef) =>
    store.listCapabilityEvents(ref).filter(row => row.event.input.kind === "baseline-verified");
  if (a9Correction) {
    const bad = await until("the original Operations tool returns the precise preflight refusal", async () => scenario.a9Rejected, scenario.model.errors);
    const active = await until("the refused original A9 operation remains current", a9NativeAddress, scenario.model.errors);
    const store = await handle.durable.store();
    assert.equal(active.task.taskId, bad.taskId);
    assert.equal(active.task.roleId, "convener");
    assert.equal(await exists(path.join(f.root, ".git")), false);
    assert.deepEqual(await store.listEffects(active.current.ref, "baseline"), []);
    assert.deepEqual(a9BaselineFacts(store, active.current.ref), []);
    assert.equal((await readBasisLedger(f.root)).events.some(event => event.kind === "basis.recorded" && event.workflowId === instanceId), false);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "appointment"), false);
    const before = await daprdListener(f);
    assert.ok(before);
    process.kill(before.pid, "SIGKILL");
    handle.durable.activate();
    const restored = await until("the original A9 role remains bound after a native Dapr process restart", async () => {
      const sidecar = await daprdListener(f);
      if (!sidecar || sidecar.pid === before.pid) return;
      const address = await a9NativeAddress();
      if ((await projection()).controlPlane.state === "ready" && address) return { sidecar, ...address };
    }, scenario.model.errors);
    assert.deepEqual(restored.current.ref, active.current.ref);
    assert.deepEqual([restored.current.stepId, restored.current.attempt, restored.task.task],
      [active.current.stepId, active.current.attempt, active.task.task]);
    assert.equal(await exists(path.join(f.root, ".git")), false);
    assert.deepEqual(store.listEffects(active.current.ref, "baseline"), []);
    assert.deepEqual(a9BaselineFacts(store, active.current.ref), []);
    assert.equal(sha256(await readFile(path.join(f.root, bad.planPath))), bad.planSha256);
    log("a9c-native-original-role-survives-dapr-restart-with-no-git", { bad, before, after: restored.sidecar, task: restored.task.task });
    scenario.releaseA9Correction();
  }
  if (checkpoint === "baseline-recovery") {
    const interrupted = await until("actual task ref before baseline success can be recorded", async () => {
      if (!scenario.baselineInterrupted || !await exists(path.join(f.root, ".git"))) return;
      const effects = sqliteSnapshot(f, instanceId).effect?.filter(row => String(row.business_key).startsWith("git:baseline:"));
      assert.equal(effects?.length, 1);
      assert.equal(effects?.[0].state, "claimed");
      assert.equal((await projection()).instance?.action, "team-baseline");
      assert.equal(git(f.root, "symbolic-ref", "--short", "HEAD"), `ans/task/${instanceId}`);
      return { oid: git(f.root, "rev-parse", "HEAD"), refs: git(f.root, "show-ref"), effects };
    }, scenario.model.errors);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "appointment"), false);
    await assertContenderBlocked(f, log, "git-written-before-baseline-bookkeeping", instanceId, f.root,
      a9PresetRecovery ? "workflow-start-send-refused" : "workflow-owner-conflict");
    const before = await daprdListener(f);
    assert.ok(before);
    const after = await reopen(() => businessDb(f, db => db.exec("DROP TRIGGER w5_interrupt_baseline"), true));
    assert.notEqual(after.pid, before.pid);
    assert.equal(git(f.root, "show-ref"), interrupted.refs);
    recoveredBaseline = interrupted.oid;
    log("a9-actual-refs-before-ledger-and-reopen", { interrupted, before, after });
  }
  const appointment = await cardOf("appointment");
  assert.equal(await exists(path.join(f.root, ".git")), true);
  assert.equal(git(f.root, "symbolic-ref", "--short", "HEAD"), `ans/task/${instanceId}`);
  const baselineOid = git(f.root, "rev-parse", "HEAD");
  await access(path.join(f.root, ".gitignore"));
  assert.match(git(f.root, "show", "-s", "--format=%s", baselineOid), /ANS baseline/);
  assert.equal(git(f.root, "ls-files", "--", ".ans/state"), "", "shared ownership state must be absent from the Git baseline");
  if (a9Correction) {
    const bad = scenario.a9Rejected;
    const corrected = scenario.a9Corrected;
    assert.ok(bad && corrected);
    assert.deepEqual([corrected.taskId, corrected.turnId, corrected.planPath], [bad.taskId, bad.turnId, bad.planPath]);
    assert.notEqual(corrected.planSha256, bad.planSha256);
    const first = await handle.durable.find(f.root, instanceId);
    assert.ok(first?.action === "confirm-appointment");
    const branch = `ans/task/${instanceId}`;
    assert.deepEqual(first.baseline, { oid: baselineOid, branch });
    assert.equal(path.relative(await realpath(f.root), await realpath(git(f.root, "rev-parse", "--show-toplevel"))), "");
    assert.equal(git(f.root, "rev-list", "--count", "--all"), "1");
    const verify = async () => {
      const store = await handle.durable.store();
      const effects = store.listEffects(first.ref, "baseline");
      const facts = a9BaselineFacts(store, first.ref);
      const reports = store.listCapabilityEvents(first.ref).filter(row => row.event.input.kind === "task-report" && row.event.input.task.taskId === bad.taskId);
      const basis = (await readBasisLedger(f.root)).events.filter(row => row.kind === "basis.recorded" && row.workflowId === instanceId);
      assert.equal(effects.length, 1);
      assert.equal(effects[0]?.state, "succeeded");
      assert.equal(effects[0].intent.expected?.planSha256, corrected.planSha256);
      assert.deepEqual(effects[0].result?.result, { branch, oid: baselineOid });
      assert.equal(facts.length, 1);
      assert.equal(facts[0]?.receipt.state, "consumed");
      const fact = facts[0].event;
      assert.equal(fact.input.kind, "baseline-verified");
      assert.equal(fact.source.parentTaskId, bad.taskId);
      assert.equal(fact.source.originId, bad.turnId);
      assert.deepEqual(fact.input.writeSets?.filter(row => row.roleId === "worker"), [{ roleId: "worker", paths: [...a9ApprovedFiles] }]);
      assert.equal(reports.length, 1);
      assert.equal(reports[0]?.receipt.state, "consumed");
      assert.equal(reports[0].event.source.originId, bad.turnId);
      assert.equal(basis.length, 1);
      const [recorded] = basis;
      assert.ok(recorded?.kind === "basis.recorded");
      assert.equal(recorded.recordedBy, "application");
      assert.deepEqual(recorded.teamPlan, { path: corrected.planPath, version: 1, sha256: corrected.planSha256 });
      assert.deepEqual([recorded.repo?.baseOid, recorded.repo?.branch], [baselineOid, branch]);
      assert.equal(recorded.documents.find(row => row.kind === "modules")?.sha256, bad.modulesSha);
      assert.equal(recorded.documents.find(row => row.kind === "roster")?.sha256, bad.rosterSha);
      return { effects, facts, reports, basis };
    };
    const settled = await verify();
    const refs = git(f.root, "show-ref");
    const before = await daprdListener(f);
    assert.ok(before);
    const after = await reopen();
    assert.notEqual(after.pid, before.pid);
    const restored = await cardOf("appointment");
    assert.equal(restored.id, appointment.id);
    assert.equal((await projection()).instance?.action, "confirm-appointment");
    assert.equal(git(f.root, "show-ref"), refs);
    assert.equal(git(f.root, "rev-list", "--count", "--all"), "1");
    assert.deepEqual(await verify(), settled);
    log("a9c-original-native-a9-reaches-one-a10-after-formal-report", { bad, corrected, baselineOid, branch, settled, appointment: restored.id, pids: [before.pid, after.pid] });
    return;
  }
  if (twoRoles && !customReview) {
    const graph = businessDb(f, db => JSON.parse(String(db.prepare("SELECT data FROM instance WHERE id = ?").get(instanceId)?.data)).graph);
    assert.deepEqual([...graph.activatedRoles].sort(), ["helper", "worker"]);
    assert.ok(graph.proofs["roles-active"]);
    assert.equal(appointment.request.kind, "choice");
    assert.deepEqual(appointment.request.options.map(option => option.id).sort(), ["helper", "worker"]);
    const outsider = await handle.respond(appointment.id, ["unapproved-test-role"], () => true);
    assert.equal(outsider.ok, false, JSON.stringify(outsider));
    assert.equal((await handle.respond(appointment.id, ["worker", "helper"], () => true)).ok, true);
    const next = await until("actual A10 approval enters independent standards", async () => {
      const view = (await projection()).instance;
      if (view?.action === "independent-standard") return view;
    }, scenario.model.errors);
    log("z3-a8-complete-baseline-and-appointments", { baselineOid, graph, appointment: appointment.id, outsider, next });
    return;
  }
  if (recoveredBaseline) {
    assert.equal(baselineOid, recoveredBaseline);
    const settled = sqliteSnapshot(f, instanceId).effect?.filter(row => String(row.business_key).startsWith("git:baseline:"));
    assert.equal(settled?.length, 1);
    assert.equal(settled?.[0].state, "succeeded");
    log("a9-single-recovered-baseline", { baselineOid, settled, appointmentId: appointment.id, sqlite: sqliteSnapshot(f, instanceId) });
    return;
  }
  if (checkpoint === "linked-worktree") {
    await assertContenderBlocked(f, log, "after-git", instanceId);
    const otherWorktree = path.join(f.directory, "other-worktree");
    git(f.root, "worktree", "add", "--detach", otherWorktree, baselineOid);
    const commonDir = git(f.root, "rev-parse", "--path-format=absolute", "--git-common-dir");
    assert.equal(git(otherWorktree, "rev-parse", "--path-format=absolute", "--git-common-dir"), commonDir);
    const refs = git(f.root, "show-ref");
    await assertContenderBlocked(f, log, "same-common-dir-other-worktree", instanceId, otherWorktree,
      "runtime-creation-admission-unproven");
    assert.equal(git(f.root, "show-ref"), refs);
    log("linked-worktree-common-directory", { commonDir, refs, expectedOwner: instanceId });
    return;
  }
  const decisionKey = `card-decided:${appointment.id}`;
  let compromiseStandard: { path: string; sha256: string } | undefined;
  if (delegated) {
    assert.equal((await answerDelegated(appointment, ["worker", "env-bootstrap"])).ok, true);
  } else if (environment || r16 || r17 || evidenceAudit || legacyFrozenA) {
    const selectedRoles = evidenceAudit ? ["worker", "env-bootstrap", DEFAULT_EVIDENCE_COLLECTOR, ...(customReview ? ["helper"] : [])] : ["worker", "env-bootstrap"];
    assert.equal((await handle.respond(appointment.id, selectedRoles, () => true)).ok, true);
  } else {
    const beforeA10Replay = await daprdListener(f);
    assert.ok(beforeA10Replay);
    process.kill(beforeA10Replay.pid, "SIGKILL");
    await until("the isolated sidecar exits", async () => await daprdListener(f) ? undefined : true, scenario.model.errors);
    const appointmentDecision = await handle.respond(appointment.id, boundedWorkers ? ["worker", "env-bootstrap"] : ["worker"], () => true);
    assert.equal(appointmentDecision.ok, true, JSON.stringify(appointmentDecision));
    const pendingConsumption = sqliteSnapshot(f, instanceId);
    assert.equal(pendingConsumption.fact?.filter(row => row.business_key === decisionKey && row.state === "pending").length, 1);
    assert.equal(pendingConsumption.outbox?.filter(row => row.business_key === decisionKey).length, 1);
    const afterA10Replay = await reopen();
    assert.notEqual(afterA10Replay.pid, beforeA10Replay.pid);
    if (v5Reopen) {
      assert.equal(unwrap(await handle.desktop.validateDurableWorkflow({ ...definition, source: "preset" })).version, 7);
      const frozen = await handle.durable.find(f.root, instanceId);
      assert.equal(frozen?.ref.definitionVersion, 5);
      assert.equal(frozen?.ref.definitionDigest, definitionDigest);
      assert.notEqual(frozen?.documentRevisionEnabled, true);
      log("r8-v5-frozen-instance-reopened-under-v6", { previousResources, afterA10Replay, frozen });
    }
    log("a10-original-decision-replayed", { decisionKey, beforeA10Replay, afterA10Replay, pendingConsumption, after: sqliteSnapshot(f, instanceId) });
  }
  await until("original appointment decision consumed", async () => {
    const rows = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === decisionKey) ?? [];
    return rows.length === 1 && rows[0].state === "consumed" ? true : undefined;
  }, scenario.model.errors);
  if (!environment && !r16 && !r17 && !evidenceAudit && !legacyFrozenA) assert.equal(handle.cards.has(appointment.id), false);
  if (standardRework) {
    const readDurable = async () => {
      const view = await handle.durable.find(f.root, instanceId);
      assert.ok(view);
      return view;
    };
    const ready = await until("the actual invalid A12a report schedules the original verifier's retry", async () => {
      const view = await readDurable();
      if (view.standardRework?.retriesUsed === 1 && view.attempt > view.standardRework.task.stageAttempt) return view;
    }, scenario.model.errors);
    const prior = ready.standardRework;
    assert.ok(prior?.original);
    assert.equal(ready.stepId, "open-standard");
    assert.equal(ready.status, "waiting");
    assert.equal(ready.verificationPlan, undefined);
    assert.equal(prior.original.path, prior.expectedPath);
    assert.equal(prior.original.sha256, sha256(await readFile(path.join(f.root, prior.original.path))));
    assert.equal(prior.task.roleId, "verifier");
    assert.equal(prior.task.stage, "A12a");
    assert.match(prior.diagnostic.message, /AC-2/);
    assert.match(prior.diagnostic.message, /command/);
    const previousSidecar = await daprdListener(f);
    assert.ok(previousSidecar);
    const restartedSidecar = await reopen();
    assert.notEqual(restartedSidecar.pid, previousSidecar.pid);
    const restored = await readDurable();
    assert.deepEqual(restored.standardRework, prior);
    assert.equal(restored.attempt, ready.attempt);
    assert.equal(restored.verificationPlan, undefined);
    assert.equal((await readTaskState(f.root)).events.filter(event => event.kind === "task.created" && event.stage === "A12a").length, 1);

    holdStandardRevision = false;
    await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
    if (standardReworkExhausted) {
      const blocked = await until("the actual A12a retry budget is exhausted without any A11 dispatch", async () => {
        const view = await readDurable();
        if (view.status === "blocked" && view.standardRework?.exhausted) return view;
      }, scenario.model.errors);
      assert.equal(blocked.standardRework?.retriesUsed, 2);
      assert.equal(blocked.verificationPlan, undefined);
      const store = await handle.durable.store();
      const reworks = store.listCapabilityEvents(blocked.ref).flatMap(row => row.event.input.kind === "standard-rework-recorded"
        && row.receipt.state === "consumed" ? [row.event.input.rework] : []);
      assert.deepEqual(reworks.map(item => [item.retriesUsed, item.exhausted]), [[1, false], [2, false], [2, true]]);
      for (const [index, item] of reworks.entries()) {
        assert.equal(item.task.roleId, "verifier");
        assert.ok(item.original);
        assert.ok(item.original.path.endsWith(`-criteria-v${index + 1}.md`));
        assert.equal(item.original.sha256, sha256(await readFile(path.join(f.root, item.original.path))));
      }
      await reopenDesktop();
      await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
      const final = await readDurable();
      assert.equal(final.status, "blocked");
      assert.deepEqual(final.standardRework, blocked.standardRework);
      assert.equal(final.verificationPlan, undefined);
      const tasks = (await readTaskState(f.root)).events.filter(event => event.kind === "task.created");
      assert.deepEqual(tasks.filter(event => event.stage === "A12a").map(task => task.taskId), reworks.map(item => item.task.taskId));
      assert.equal(tasks.some(event => event.stage === "A11"), false);
      log("v11-native-a12a-rework-budget-exhausted", { instanceId, reworks, blockedReason: final.blockedReason,
        restartedSidecar, terminalSidecar: await daprdListener(f) });
      return;
    }
    const signed = await until("revised A12a is signed and one real A11 turn receives it", async () => {
      const view = await readDurable();
      if (view.verificationPlan && scenario.standardReworkOperations) return view;
    }, scenario.model.errors);
    const revised = scenario.standardReworkVerifier;
    assert.ok(revised);
    assert.equal(revised.roleId, prior.task.roleId);
    assert.notEqual(revised.taskId, prior.task.taskId);
    assert.equal(revised.attempt, ready.attempt);
    assert.ok(revised.text.includes(prior.original.path));
    assert.ok(revised.text.includes(prior.original.sha256));
    assert.ok(revised.text.includes(JSON.stringify(prior.diagnostic.message)));
    assert.match(revised.writePath, /-criteria-v2\.md$/);
    assert.ok(revised.text.includes(revised.writePath));
    const plan = signed.verificationPlan;
    assert.ok(plan);
    assert.equal(plan.standard.path, revised.writePath);
    assert.equal(plan.standard.sha256, sha256(await readFile(path.join(f.root, revised.writePath))));
    assert.deepEqual(plan.requirements.filter(item => item.id === "AC-2").map(item => item.behavior), a12aReworkBehaviors);
    assert.equal(plan.requirements.some(item => item.command !== undefined), false);
    assert.equal(sha256(await readFile(path.join(f.root, prior.original.path))), prior.original.sha256);
    assert.equal(signed.baseline?.oid, baselineOid);
    assert.equal(signed.ref.definitionDigest, definitionDigest);
    await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
    const finalSidecar = await reopen();
    assert.notEqual(finalSidecar.pid, restartedSidecar.pid);
    const final = await readDurable();
    assert.deepEqual(final.verificationPlan, plan);
    assert.equal(final.baseline?.oid, baselineOid);
    const taskRows = (await readTaskState(f.root)).events.filter(event => event.kind === "task.created");
    assert.deepEqual(taskRows.filter(event => event.stage === "A12a").map(event => [event.taskId, event.to]),
      [[prior.task.taskId, "verifier"], [revised.taskId, "verifier"]]);
    assert.equal(taskRows.filter(event => event.stage === "A11" && event.to === "convener").length, 1);
    const facts = sqliteSnapshot(f, instanceId).fact;
    for (const key of [`card-decided:${proposalCard.id}`, decisionKey]) {
      assert.deepEqual(facts?.filter(row => row.business_key === key).map(row => row.state), ["consumed"]);
    }
    log("v11-native-a12a-rework-replayed-and-signed", { instanceId, prior, revised, plan, baselineOid, previousSidecar, restartedSidecar,
      finalSidecar, downstream: scenario.standardReworkOperations, taskRows: taskRows.filter(event => event.stage === "A12a" || event.stage === "A11") });
    return;
  }
  if (evidenceMissing) {
    const missing = await cardOf("workflow-blocked-scope");
    assert.equal(missing.request.kind, "choice");
    const blocked = (await projection()).instance;
    assert.equal(blocked?.evidenceAudit?.state, "blocked");
    assert.equal(blocked.evidenceAudit.missing[0]?.requirementId, "AC-3");
    assert.match(missing.request.question ?? "", /AC-3|同一场次/);
    assert.equal(missing.request.options.some(option => option.id === "wait"), true);
    assert.equal(missing.request.options.some(option => option.id === "route"), false);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    if (evidenceCompromise) {
      const signed = await readFile(path.join(f.root, paths.criteria));
      const scope = (await handle.durable.find(f.root, instanceId))?.blockedRouting;
      assert.ok(scope?.evidenceCompromise);
      assert.deepEqual(scope.evidenceCompromise, { requirementIds: ["AC-3"], paths: [target] });
      assert.equal((await handle.respond(missing.id, "compromise", () => true)).ok, true);
      const revision = await cardOf("document-revision");
      assert.equal(revision.request.kind, "choice");
      assert.equal(revision.request.cardKind, "document-revision");
      assert.notEqual(revision.id, missing.id);
      assert.deepEqual(await readFile(path.join(f.root, paths.criteria)), signed);
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      const facts = sqliteSnapshot(f, instanceId);
      assert.equal(facts.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
      assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
      log("r20-real-compromise-preserves-original-approval-before-resigning", { scope, revision, facts });
      if (!compromiseApproved) return;
      assert.ok(revision.request.options.some(option => option.id === "approve-document-revision"));
      assert.equal((await handle.respond(revision.id, "approve-document-revision", () => false)).ok, false);
      assert.equal((await handle.respond(revision.id, "approve-document-revision", () => true)).ok, true);
      const advanced = await until("same approved revision published and bound to the current signed evidence", async () => {
        const current = await handle.durable.find(f.root, instanceId);
        if (current?.documentRevision?.status === "resumed" && current.documentRevision.approval?.decision === "approve"
          && current.documentRevision.candidate && current.evidenceAudit?.basis.standard.sha256 === current.documentRevision.candidate.sha256)
          return current;
      }, scenario.model.errors);
      assert.ok(advanced.documentRevision?.candidate && advanced.evidenceAudit);
      compromiseStandard = advanced.documentRevision.candidate;
      assert.match(compromiseStandard.path, /-criteria-v2\.md$/);
      assert.notEqual(compromiseStandard.sha256, sha256(signed));
      assert.equal(sha256(await readFile(path.join(f.root, compromiseStandard.path))), compromiseStandard.sha256);
      assert.deepEqual(await readFile(path.join(f.root, paths.criteria)), signed);
      assert.equal(advanced.evidenceAudit.basis.candidateOid, blocked.evidenceAudit.basis.candidateOid);
      assert.ok(advanced.evidenceAudit.requirements.every(requirement => requirement.source === "candidate-file"));
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      log("r20-real-compromise-verified-approved-v2-and-recollects", { advanced, compromiseStandard, prior: blocked.evidenceAudit.basis });
    } else {
      const restored = await reopenPendingCard(missing, "workflow-blocked-scope");
      assert.equal((await projection()).instance?.evidenceAudit?.basis.generation, blocked.evidenceAudit.basis.generation);
      assert.equal((await handle.respond(restored.id, "wait", () => false)).ok, false);
      const accepted = await handle.respond(restored.id, "wait", () => true);
      assert.equal(accepted.ok, true, JSON.stringify(accepted));
      const facts = sqliteSnapshot(f, instanceId);
      assert.equal(facts.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
      assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      log("r20-real-external-source-missing-single-card-resumed", { blocked, restored, accepted, facts });
      return;
    }
  }
  if (evidenceRoute) {
    const origin = await cardOf("workflow-blocked-scope");
    assert.equal(origin.request.kind, "choice");
    const blocked = await handle.durable.find(f.root, instanceId);
    const scope = blocked?.blockedRouting;
    assert.ok(scope?.evidenceRoute && blocked?.evidenceAudit);
    assert.equal(scope.evidenceRoute.roleId, DEFAULT_EVIDENCE_COLLECTOR);
    assert.deepEqual(scope.evidenceRoute.artifacts, [{ requirementId: "AC-1", path: target, source: "candidate-file" }]);
    assert.ok(origin.request.options.some(option => option.id === "route"));
    assert.equal((await handle.respond(origin.id, "route", () => false)).ok, false);
    assert.equal((await handle.respond(origin.id, "route", () => true)).ok, true);
    const executed = await until("same Operations actually dispatches and repopulates only the proved original rule", async () => {
      const current = await handle.durable.find(f.root, instanceId);
      if (current?.evidenceAudit && current.evidenceAudit.basis.generation > blocked.evidenceAudit!.basis.generation
        && current.evidenceAudit.records.some(row => row.requirementId === "AC-1")
        && current.evidenceAudit.collector?.taskId !== blocked.evidenceAudit?.collector?.taskId) return current;
    }, scenario.model.errors);
    const rows = sqliteSnapshot(f, instanceId);
    assert.equal(rows.fact?.filter(row => row.business_key === "blocked-scope-resumed:" + scope.binding.requestId).length, 1);
    assert.equal(executed.evidenceAudit?.basis.candidateOid, blocked.evidenceAudit.basis.candidateOid);
    assert.deepEqual(executed.evidenceAudit?.basis.standard, blocked.evidenceAudit.basis.standard);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    log("r20-real-route-current-authorization-recollection", { scope, executed, rows });
  }
  if (r17) {
    if (r17Mode === "disconnected" || r17Mode === "receipt-disconnected") {
      await until("the valid retest turn has arrived at the real runtime", async () => scenario.r17DisconnectionTurn, scenario.model.errors);
      handle.simulateNetwork(false);
      await reopen();
    }
    const initial = await until("the real application refuses the first formal acceptance for the missing receipt", async () =>
      scenario.r17InitialClose, scenario.model.errors);
    const active = await handle.durable.find(f.root, instanceId);
    assert.ok(active);
    let store = await handle.durable.store();
    const receipts = () => store.listCapabilityEvents(active.ref).flatMap(row => {
      const input = row.event.input;
      return input.kind === "implementation-self-test" && input.receipt.task.taskId === initial.childId ? [input.receipt] : [];
    });
    assert.ok(scenario.r17InitialTest);
    assert.deepEqual(scenario.r17InitialTest.receipts.map(row => row.argv), [r17CheckArgv]);
    assert.equal(initial.result.ok, false, initial.result.message);
    const initialGit = scenario.r17InitialTest.git;
    assert.equal(initialGit.staged, "");
    assert.equal(initialGit.status, "");
    assert.equal(initialGit.candidate, scenario.r17InitialTest.receipts[0]?.candidateOid);
    if (r17Mode === "baseline") {
      assert.deepEqual(receipts().map(row => row.argv), [r17CheckArgv]);
      assert.deepEqual(await r16GitSnapshot(f.root), initialGit);
      assert.deepEqual(await r16RawClosures(f.root, initial.childId), []);
      log("r17-r16-native-direct-node-without-formal-receipt", { initial, initialTest: scenario.r17InitialTest, approvals,
        ledger: sqliteSnapshot(f, instanceId) });
      return;
    }
    if (r17Mode === "assertion-failure") {
      const review = await until("the original Operations role formally approves the demonstrated code rework", async () =>
        scenario.r17DefectReview, scenario.model.errors);
      assert.equal(review.ok, true, review.message);
      assert.equal(scenario.r17FailedExecution?.execution?.exitCode, 1);
      assert.deepEqual(receipts().map(row => row.argv), [r17CheckArgv]);
      assert.deepEqual(await r16GitSnapshot(f.root), initialGit);
      assert.deepEqual((await r16RawClosures(f.root, initial.childId)).map(row => row.outcome), ["rework"]);
      log("r17-native-real-test-defect-returns-through-original-operations", { initial, initialTest: scenario.r17InitialTest,
        failedExecution: scenario.r17FailedExecution, review, approvals, ledger: sqliteSnapshot(f, instanceId) });
      return;
    }
    let isolatedRecovery: { key: string; priorKey: string; requestId: string; isolationDigest: string } | undefined;
    if (isolatedRetest) {
      const available = await until("Claude native preflight exposes the current isolated retest choice", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        const disposition = view?.a11Disposition;
        const card = view?.blockedRouting && handle.cards.get(view.blockedRouting.binding.requestId);
        if (view?.metadata.runtime === "claude" && disposition?.resumeExhausted && disposition.isolatedRetest && card?.request.kind === "choice"
          && card.request.options.some(option => option.id === "isolated-retest")) return { view, disposition, card };
      }, scenario.model.errors);
      assert.equal(available.disposition.childTask.taskId, initial.childId);
      assert.equal(available.disposition.candidateOid, initialGit.candidate);
      assert.match(available.disposition.isolatedRetest!.isolationDigest, /^[a-f0-9]{64}$/);
      assert.equal(available.card.request.kind, "choice");
      assert.deepEqual(available.card.request.options.map(option => option.id), ["isolated-retest", "stop"]);
      assert.equal((await handle.respond(available.card.id, "wait", () => true)).ok, false);
      assert.equal((await handle.operatorResponse(available.card.id, { kind: "reply", text: blockedScopeFreeText }, () => true)).ok, false);
      assert.equal((await handle.respond(available.card.id, "isolated-retest", () => false)).ok, false);
      const restoredCard = await reopenPendingCard(available.card, "workflow-blocked-scope");
      store = await handle.durable.store();
      const attempts = await Promise.all([handle.respond(restoredCard.id, "isolated-retest", () => true),
        handle.respond(restoredCard.id, "isolated-retest", () => true)]);
      assert.ok(attempts.some(item => item.ok), JSON.stringify(attempts));
      const factKey = `blocked-scope-decided:${restoredCard.id}`;
      const resumed = await until("the isolated decision is consumed before actual owner delivery", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        const decision = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === factKey);
        if (view?.a11Disposition?.state === "resumed" && view.a11Disposition.isolatedRecovery
          && decision?.length === 1 && decision[0].state === "consumed") return view.a11Disposition;
      }, scenario.model.errors);
      assert.ok(resumed.isolatedRecovery);
      assert.equal(resumed.isolatedRecovery.priorKey, available.disposition.key);
      assert.notEqual(resumed.key, available.disposition.key);
      assert.equal(resumed.isolatedRecovery.isolationDigest, available.disposition.isolatedRetest?.isolationDigest);
      assert.equal(resumed.candidateOid, initialGit.candidate);
      assert.equal(resumed.workOrderDigest, available.disposition.workOrderDigest);
      assert.deepEqual(resumed.standard, available.disposition.standard);
      assert.equal(scenario.r17RetestTurns.length, 1);
      const modelKey = `model:a11-resume:${resumed.key}`;
      assert.equal(store.listEffects(available.view.ref, "model-send").some(effect => effect.intent.key === modelKey), false);
      const beforeDelivery = await daprdListener(f);
      assert.ok(beforeDelivery);
      const afterRestart = await reopen();
      assert.notEqual(afterRestart.pid, beforeDelivery.pid);
      store = await handle.durable.store();
      const healthy = await until("new sidecar recovered the accepted original scope and new recovery key", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        if (view?.engine === "healthy") return view;
      }, scenario.model.errors);
      assert.deepEqual(healthy.a11Disposition, resumed);
      assert.equal((await handle.respond(restoredCard.id, "isolated-retest", () => true)).ok, false);
      holdIsolatedRecovery = false;
      await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
      isolatedRecovery = { key: resumed.key, priorKey: available.disposition.key,
        requestId: restoredCard.id, isolationDigest: resumed.isolatedRecovery.isolationDigest };
      log("native-a11-isolated-retest-authorized-before-delivery-restart", { instanceId, attempts, prior: available.disposition,
        resumed, beforeDelivery, afterRestart, factKey, modelKey });
    }
    if (r17Mode !== "recover" && !isolatedRetest) {
      const scopeKind = "workflow-blocked-scope";
      const isDelegated = r17Mode === "standard-delegated";
      const currentCard = (confirmation?: "stop") => until("the actual current missing-receipt disposition card", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        const disposition = view?.a11Disposition;
        const id = view?.blockedRouting?.binding.requestId;
        if (disposition?.state !== "parked" || !disposition.retest || disposition.confirmation !== confirmation || !id) return;
        const card = (isDelegated && confirmation === undefined ? handle.applicationRequests : handle.cards).get(id);
        if (card) return { disposition, card };
      }, scenario.model.errors);
      const { disposition, card } = await currentCard();
      assert.equal(disposition.childTask.taskId, initial.childId);
      assert.equal(disposition.parentTask.taskId, initial.parentId);
      assert.equal(disposition.candidateOid, initialGit.candidate);
      assert.equal(disposition.resumeExhausted === true, !isDelegated);
      assert.equal(disposition.standardState, isDelegated ? "missing" : "verified");
      if (isDelegated) assert.match(JSON.stringify(card.request), /原签发标准文件缺失/);
      else assert.ok(disposition.retest?.blocker);
      assert.equal(card.request.cardKind, scopeKind);
      assert.equal(card.request.kind, "choice");
      const exhausted = disposition.resumeExhausted === true;
      assert.deepEqual(blockedScopeBusinessOptionIds(card.request.options), exhausted ? ["stop"] : ["wait", "stop"]);
      if (freeReply && !exhausted) assert.equal(card.request.options.filter(option => option.id === "reply-text").length, 1);
      const commands = r17Mode === "receipt-disconnected" ? [r17CheckArgv, r15SelfTestArgv] : [r17CheckArgv];
      assert.deepEqual(receipts().map(row => row.argv), commands);
      assert.deepEqual(await r16RawClosures(f.root, initial.childId), []);
      const beforeStop = await r16GitSnapshot(f.root);
      assert.deepEqual([beforeStop.candidate, beforeStop.branch, beforeStop.refs, beforeStop.indexDigest, beforeStop.staged],
        [initialGit.candidate, initialGit.branch, initialGit.refs, initialGit.indexDigest, ""]);
      if (r17Mode === "write-audit") {
        assert.match(scenario.r17FailedExecution?.execution?.stdout ?? "", /approved threshold export reflects the committed module/);
        assert.equal(scenario.r17FailedExecution?.execution?.exitCode, 0);
        assert.equal(await exists(path.join(f.root, r17AuditMarker)), true);
      } else assert.deepEqual(beforeStop, initialGit);
      if (exhausted) {
        assert.deepEqual(card.request.options.map(option => option.id), ["stop"]);
        assert.equal((await handle.respond(card.id, "wait", () => true)).ok, false);
        assert.equal((await handle.operatorResponse(card.id, { kind: "reply", text: blockedScopeFreeText }, () => true)).ok, false);
        const original = await reopenPendingCard(card, scopeKind);
        const chief = { projectRoot: f.root, roleId: "chief", runtime: "pi" as const };
        assert.equal((await handle.desktop.openSession(chief)).ok, true);
        assert.equal((await handle.desktop.sendSession({ text: "/停止本次工作流", target: chief }, () => true)).ok, true);
        const confirmation = await currentCard("stop");
        assert.notEqual(confirmation.card.id, original.id);
        assert.equal((await handle.respond(original.id, "stop", () => true)).ok, false);
        assert.equal((await handle.respond(confirmation.card.id, "stop", () => false)).ok, false);
        assert.equal((await handle.respond(confirmation.card.id, "stop", () => true)).ok, true);
        const terminal = await until("the actual exhaustion card stops only after personal confirmation", async () => {
          const view = await handle.durable.find(f.root, instanceId);
          if (view?.status === "blocked") return view;
        }, scenario.model.errors);
        assert.equal(terminal.stepId, "blocked");
        assert.deepEqual(await r16GitSnapshot(f.root), beforeStop);
        assert.equal(scenario.r17RetestTurns.length, 1);
        log("native-a11-exhausted-no-wait-or-reply-personal-stop", { instanceId, original, confirmation, disposition, terminal, beforeStop,
          facts: sqliteSnapshot(f, instanceId).fact?.filter(row => String(row.business_key).startsWith("blocked-scope-")) });
        return;
      }
      if (!isDelegated) assert.equal((await handle.respond(card.id, "wait", () => false)).ok, false);
      const wait = isDelegated ? await answerDelegated(card, ["wait"]) : await handle.respond(card.id, "wait", () => true);
      assert.equal(wait.ok, true, JSON.stringify(wait));
      const decision = await until("one actual application waiting decision", async () => {
        const rows = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === `blocked-scope-decided:${card.id}`) ?? [];
        if (rows.some(row => row.state === "consumed")) return rows;
      }, scenario.model.errors);
      assert.equal(decision.length, 1);
      assert.match(String(decision[0]?.data), isDelegated ? /"source":"delegated-chief"/ : /"source":"customer"/);
      await reopen(undefined, isDelegated);
      store = await handle.durable.store();
      for (let index = 0; index < 3; index++) await handle.observeNow(instanceId);
      const waiting = (await handle.durable.find(f.root, instanceId))?.a11Disposition;
      assert.equal(waiting?.key, disposition.key);
      assert.equal(scenario.r17RetestTurns.length, isDelegated ? 0 : 1);
      assert.deepEqual(receipts().map(row => row.argv), commands);
      assert.deepEqual(await r16GitSnapshot(f.root), beforeStop);
      const chief = { projectRoot: f.root, roleId: "chief", runtime: "pi" as const };
      assert.equal((await handle.desktop.openSession(chief)).ok, true);
      if (freeReply) {
        const currentScope = async () => {
          const active = await handle.durable.find(f.root, instanceId);
          assert.ok(active?.blockedRouting);
          return active.blockedRouting;
        };
        const waitingScope = await currentScope();
        const waitDecision = waitingScope.decision;
        const binding = waitingScope.replyRequest;
        assert.equal(waitDecision?.option, "wait");
        assert.ok(binding);
        assert.notEqual(binding.requestId, card.id);
        assert.equal(handle.cards.has(binding.requestId), false);
        assert.equal((await handle.desktop.sendSession({ text: "/回复当前阻塞", target: chief }, () => true)).ok, true);
        const replyCard = await until("explicit text-only card for the original wait", async () =>
          handle.cards.get(binding.requestId), scenario.model.errors);
        assert.equal(replyCard.request.kind, "choice");
        assert.deepEqual(replyCard.request.options.map(option => option.id), ["reply-text"]);
        assert.match(replyCard.request.preview ?? "", /原处置：保留原标准并等待/);
        const submit = { kind: "reply", text: blockedScopeFreeText };
        for (const invalid of [{ kind: "reply", text: " \n" }, { ...submit, selected: ["wait"] }, { kind: "choice", selected: ["reply-text"] }]) {
          assert.equal((await handle.operatorResponse(replyCard.id, invalid, () => true)).ok, false);
        }
        assert.equal((await handle.operatorResponse(card.id, submit, () => true)).ok, false);
        assert.equal((await handle.operatorResponse(replyCard.id, submit, () => false)).ok, false);
        assert.equal((await currentScope()).reply, undefined);
        const originalTasks = (await readTaskState(f.root)).events.filter(event => event.kind === "task.created");
        const originalStandard = await readFile(path.join(f.root, paths.criteria));
        const applied = await Promise.all([handle.operatorResponse(replyCard.id, submit, () => true),
          handle.operatorResponse(replyCard.id, submit, () => true)]);
        assert.ok(applied.some(result => result.ok), JSON.stringify(applied));
        assert.equal((await handle.operatorResponse(replyCard.id, { ...submit, text: "不能覆盖已经保存的回复。" }, () => true)).ok, false);
        const replyKey = `blocked-scope-replied:${replyCard.id}`;
        const saved = await until("one consumed reply exists before role delivery", async () => {
          const scope = await currentScope();
          const rows = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === replyKey);
          if (scope.reply && rows?.length === 1 && rows[0].state === "consumed") return scope.reply;
        }, scenario.model.errors);
        assert.equal(saved.text, blockedScopeFreeText);
        assert.equal(saved.provenance.source, "customer");
        assert.equal(saved.card.requestId, card.id);
        assert.deepEqual(saved.wait, waitDecision);
        assert.equal(saved.target.taskId, initial.parentId);
        assert.equal(saved.target.roleId, "convener");
        assert.equal(scenario.blockedScopeReplyTurns.length, 0);
        assert.equal(store.listEffects(saved.ref, "model-send").some(row => row.intent.key === saved.effectKey), false);
        const replyNotices = async () => (await readRoleLog(f.root, { roleId: "chief" })).entries
          .filter(entry => entry.kind === "workflow.notice" && entry.ref?.startsWith(`${saved.effectKey}:`));
        assert.deepEqual(await replyNotices(), []);
        const beforeDelivery = await daprdListener(f);
        assert.ok(beforeDelivery);
        const afterDeliveryRestart = await reopen();
        assert.notEqual(afterDeliveryRestart.pid, beforeDelivery.pid);
        store = await handle.durable.store();
        const awaitHealthy = () => until("the new Dapr event bridge is healthy", async () => {
          const active = await handle.durable.find(f.root, instanceId);
          if (active?.engine === "healthy") return active;
        }, scenario.model.errors);
        const restored = await awaitHealthy();
        assert.equal(restored.stepId, "implement");
        assert.deepEqual(restored.blockedRouting?.binding, waitingScope.binding);
        assert.deepEqual(restored.blockedRouting?.decision, waitDecision);
        assert.deepEqual(restored.blockedRouting?.reply, saved);
        assert.equal((await handle.operatorResponse(replyCard.id, submit, () => true)).ok, false);
        holdBlockedReply = false;
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        const delivered = await until("real original Operations model turn receives the saved reply exactly once", async () => {
          const evidence = store.listEffects(saved.ref, "model-send").filter(row => row.intent.key === saved.effectKey);
          if (evidence.length === 1 && evidence[0].state === "succeeded" && scenario.blockedScopeReplyTurns.length) return evidence[0];
        }, scenario.model.errors);
        const [received] = scenario.blockedScopeReplyTurns;
        assert.ok(received);
        assert.equal(received.roleId, "convener");
        assert.ok(received.text.includes(blockedScopeFreeText) && received.text.includes(card.id));
        assert.equal(delivered.intent.task?.taskId, initial.parentId);
        assert.equal(delivered.result?.result?.turnId, received.turnId);
        const notices = await until("distinct saved and delivered notices from the actual Operations relay", async () => {
          const entries = await replyNotices();
          if (entries.some(entry => entry.ref === `${saved.effectKey}:delivered`)) return entries;
        }, scenario.model.errors);
        assert.deepEqual(notices.map(entry => entry.ref), [`${saved.effectKey}:saved`, `${saved.effectKey}:delivered`]);
        assert.match(notices[0].summary ?? "", /已保存，待送达/);
        assert.match(notices[1].summary ?? "", /已送达 convener/);
        const afterAcknowledgementRestart = await reopen();
        assert.notEqual(afterAcknowledgementRestart.pid, afterDeliveryRestart.pid);
        store = await handle.durable.store();
        await awaitHealthy();
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        const after = await currentScope();
        assert.deepEqual(after.reply, saved);
        assert.deepEqual(after.decision, waitDecision);
        assert.equal(scenario.blockedScopeReplyTurns.length, 1);
        assert.deepEqual(await replyNotices(), notices);
        assert.deepEqual(store.listEffects(saved.ref, "model-send").filter(row => row.intent.key === saved.effectKey), [delivered]);
        const facts = sqliteSnapshot(f, instanceId).fact ?? [];
        assert.deepEqual(facts.filter(row => String(row.business_key).startsWith("blocked-scope-decided:")), decision);
        assert.equal(facts.filter(row => row.business_key === replyKey).length, 1);
        assert.deepEqual((await readTaskState(f.root)).events.filter(event => event.kind === "task.created"), originalTasks);
        assert.deepEqual(await readFile(path.join(f.root, paths.criteria)), originalStandard);
        assert.deepEqual(await r16GitSnapshot(f.root), beforeStop);
        log("native-blocked-scope-wait-free-reply-delivered-once", { instanceId, disposition, card: card.id, replyCard: replyCard.id, decision,
          applied, saved, received, delivered, notices, beforeDelivery, afterDeliveryRestart, afterAcknowledgementRestart });
        return;
      }
      assert.equal((await handle.desktop.sendSession({ text: "/停止本次工作流", target: chief }, () => true)).ok, true);
      const confirmation = await currentCard("stop");
      assert.notEqual(confirmation.card.id, card.id);
      assert.equal((await handle.respond(card.id, "stop", () => true)).ok, false);
      assert.equal((await handle.respond(confirmation.card.id, "stop", () => false)).ok, false);
      assert.equal((await handle.respond(confirmation.card.id, "stop", () => true)).ok, true);
      const terminal = await until("the original YAML blocked exit after an explicit stop", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        if (view?.status === "blocked") return view;
      }, scenario.model.errors);
      assert.equal(terminal.stepId, "blocked");
      assert.deepEqual(await r16GitSnapshot(f.root), beforeStop);
      log("r17-native-retest-scope-wait-reopen-stop", { initial, initialTest: scenario.r17InitialTest, disposition, decision, confirmation,
        terminal, receipts: receipts(), failedExecution: scenario.r17FailedExecution, approvals, ledger: sqliteSnapshot(f, instanceId) });
      return;
    }
    let recovery: { checkpoint: DurableWorkflowRecoveryCheckpoint; verifyOldFacts(): void; verifyOldHistory(): void } | undefined;
    const rejected = evidenceHandback ? await until("the malformed collector report is durably rejected before retry delivery", async () => {
      const live = await handle.durable.find(f.root, instanceId);
      const handback = live?.evidenceAudit?.handback;
      if (handback?.state === "pending" || blockedWorkflowRecovery && handback?.state === "failed") return handback;
    }, scenario.model.errors) : undefined;
    if (rejected) {
      const original = scenario.originalCollection;
      assert.ok(original);
      assert.deepEqual(rejected.task, original.order.task);
      assert.deepEqual(rejected.parentTask, original.order.parentTask);
      assert.deepEqual(rejected.basis, original.order.basis);
      assert.equal(rejected.originalTurnId, original.turnId);
      assert.equal(rejected.runtime, modelRuntime);
      assert.deepEqual([...rejected.executionKeys].sort(), [...original.receiptIds].sort());
      assert.deepEqual(rejected.diagnostics.map(item => item.index), [1, 2, 3]);
      for (const issue of rejected.diagnostics.slice(0, 2)) assert.match(issue.reason, /裸路径或说明.*JSON 对象/);
      assert.match(rejected.diagnostics[2]!.reason, /requirementId/);
      const rejectedReport = store.getEvidence(active.ref, rejected.originalReport) as { report?: {
        reportId: string; evidence: readonly { text: string }[]; source: { turnId: string };
      } } | undefined;
      assert.ok(rejectedReport?.report);
      assert.equal(rejected.originalReportKey, `report:${rejectedReport.report.reportId}`);
      assert.equal(rejectedReport.report.source.turnId, original.turnId);
      assert.deepEqual(rejectedReport.report.evidence.map(row => row.text), original.invalidEvidence);
      const badFacts = store.listCapabilityEvents(active.ref);
      assert.equal(badFacts.some(row => row.event.key === rejected.originalReportKey), false);
      assert.equal(badFacts.some(row => row.event.input.kind === "evidence-collection-recorded"), false);
      const recoveryKey = `model:evidence-handback:${rejected.task.taskId}:${rejected.basis.generation}`;
      assert.ok(store.listEffects(active.ref, "model-send").some(row => row.intent.key === rejected.originalEffectKey
        && row.state === "succeeded" && row.result?.result?.turnId === original.turnId));
      assert.deepEqual(scenario.collectionRepairTurns, []);
      if (!blockedWorkflowRecovery) {
        assert.equal(store.listEffects(active.ref, "model-send").some(row => row.intent.key === recoveryKey), false);
        const beforeRestart = await daprdListener(f);
        assert.ok(beforeRestart);
        const afterRestart = await reopen(() => { holdHandback = false; });
        assert.notEqual(afterRestart.pid, beforeRestart.pid);
        store = await handle.durable.store();
        log("ech-durable-rejection-before-original-role-delivery-reopened", { rejected, recoveryKey, rejectedReport, beforeRestart, afterRestart });
      }
      if (blockedWorkflowRecovery) {
        const terminal = await until("the prior release commits a real format-repair failure and terminal engine history", async () => {
          const view = await handle.durable.find(f.root, instanceId);
          if (view?.status !== "blocked") return;
          const history = daprExecutionHistory(f, instanceId);
          const completion = history.findLast(row => row.terminal);
          if (history.some(row => row.completedBlocked) && completion?.terminal) return { view, terminalResult: completion.terminal };
        }, scenario.model.errors);
        assert.equal(terminal.view.stepId, "blocked");
        const failure = store.listCapabilityEvents(terminal.view.ref).find(row =>
          row.event.input.kind === "evidence-collection-handback-failed" && row.event.input.handbackKey === rejected.key);
        assert.ok(failure?.event.input.kind === "evidence-collection-handback-failed");
        assert.equal(failure.event.input.failure.responsibleRoleId, rejected.parentTask.roleId);
        assert.deepEqual(failure.event.input.task, original.order.task);
        assert.deepEqual(failure.event.input.failure.report?.diagnostics.map(row => row.index), [original.correctEvidence.length + 1]);
        const terminalEntry = (JSON.parse(terminal.terminalResult) as { entry: number }).entry;
        const gitBefore = await r16GitSnapshot(f.root);
        const oldFacts = sqliteSnapshot(f, instanceId).fact ?? [];
        assert.ok(oldFacts.length > 0);
        const verifyOldFacts = () => {
          const after = new Map(sqliteSnapshot(f, instanceId).fact?.map(row => [row.business_key, row]));
          for (const row of oldFacts) assert.deepEqual(after.get(row.business_key), row, String(row.business_key));
        };
        const ownerBefore = await store.owner(f.root);
        recoveryCandidate = true;
        holdHandback = true;
        await reopenDesktop();
        const historicalRows = daprExecutionHistory(f, instanceId);
        const verifyOldHistory = () => assert.deepEqual(daprExecutionHistory(f, instanceId), historicalRows);
        log("bwr-historical-dapr-terminal-with-four-original-executions", { fact: failure.event.key, oldExecution: instanceId,
          terminal: historicalRows.filter(row => row.terminal || row.completedBlocked).slice(-2), count: historicalRows.length,
          executionKeys: original.receiptIds, ownerBefore });
        store = await handle.durable.store();
        const eligible = await until("the current native desktop offers the original terminal checkpoint", async () => {
          const current = (await projection()).instance;
          if (current?.blockedWorkflowRecovery?.state === "eligible") return current.blockedWorkflowRecovery;
        }, scenario.model.errors);
        assert.equal(eligible.failureFactKey, failure.event.key);
        const request = { ...selector, projectId, failureFactKey: eligible.failureFactKey };
        const stale = await handle.desktop.recoverBlockedDurableWorkflow({ ...request, failureFactKey: "stale" }, () => true);
        assert.equal(stale.ok, false);
        const wrongWindow = await handle.desktop.recoverBlockedDurableWorkflow(request, () => false);
        assert.equal(wrongWindow.ok, false);
        const wrongProject = await handle.desktop.recoverBlockedDurableWorkflow({ ...request, projectId: "different-project" }, () => true);
        assert.equal(wrongProject.ok, false);
        const standardFile = path.join(f.root, original.order.basis.standard.path);
        const standardBytes = await readFile(standardFile);
        let drifted;
        try {
          await writeFile(standardFile, Buffer.concat([standardBytes, Buffer.from("\nUnapproved test change.\n")]));
          drifted = await handle.desktop.recoverBlockedDurableWorkflow(request, () => true);
          assert.equal(drifted.ok, false);
          if (!drifted.ok) assert.match(drifted.message, /签发标准|字节与固定摘要不匹配/);
        } finally {
          await writeFile(standardFile, standardBytes);
        }
        assert.equal((await projection()).instance?.blockedWorkflowRecovery?.state, "eligible");
        verifyOldFacts();
        verifyOldHistory();
        log("bwr-recovery-address-window-project-and-physical-standard-refused", { stale, wrongWindow, wrongProject, drifted });
        const [first, repeat] = await Promise.all(
          [handle.desktop.recoverBlockedDurableWorkflow(request, () => true), handle.desktop.recoverBlockedDurableWorkflow(request, () => true)]);
        const resumed = unwrap(first);
        assert.ok(resumed.executionId && resumed.executionId !== instanceId);
        assert.equal(unwrap(repeat).executionId, resumed.executionId);
        const checkpoint = businessDb(f, db => {
          const row = db.prepare("SELECT data FROM instance WHERE id=?").get(instanceId);
          return (JSON.parse(String(row?.data)) as { recovery?: DurableWorkflowRecoveryCheckpoint }).recovery;
        });
        assert.ok(checkpoint);
        assert.equal(checkpoint.ref.instanceId, instanceId);
        assert.equal(checkpoint.original.executionId, instanceId);
        assert.equal(checkpoint.original.entry, terminalEntry);
        assert.equal(checkpoint.original.failureFactKey, failure.event.key);
        assert.equal(checkpoint.executionId, resumed.executionId);
        assert.ok(checkpoint.target.entry > checkpoint.original.entry);
        assert.deepEqual(checkpoint.handback.task, original.order.task);
        assert.deepEqual(checkpoint.handback.basis, original.order.basis);
        assert.deepEqual([...checkpoint.handback.executionKeys].sort(), [...original.receiptIds].sort());
        assert.equal(sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === checkpoint.key).length, 1);
        assert.equal((await store.owner(f.root))?.instanceId, instanceId);
        assert.deepEqual(await r16GitSnapshot(f.root), gitBefore);
        assert.deepEqual(scenario.collectionRepairTurns, []);
        verifyOldFacts();
        verifyOldHistory();
        const boot = await until("the formal recovery starts the isolated native sidecar", () => daprdListener(f), scenario.model.errors);
        const restored = await reopen(() => { holdHandback = false; });
        assert.notEqual(restored.pid, boot.pid);
        store = await handle.durable.store();
        recovery = { checkpoint, verifyOldFacts, verifyOldHistory };
        log("bwr-original-workflow-reserved-once-and-restored-before-report", { checkpoint, resumed, repeat, boot, restored });
      }
    }
    if (evidenceDisposition) {
      assert.ok(recovery && scenario.originalCollection);
      const original = scenario.originalCollection;
      const oldCard = await cardOf("workflow-blocked-scope");
      assert.equal(oldCard.request.kind, "choice");
      assert.deepEqual(oldCard.request.options.map(option => option.id).sort(), ["reply-text", "stop", "wait"]);
      const readCurrent = async () => {
        const view = await handle.durable.find(f.root, instanceId);
        assert.ok(view);
        return view;
      };
      const originalBlock = await readCurrent();
      assert.ok(originalBlock.blockedRouting && originalBlock.evidenceAudit);
      assert.equal(originalBlock.blockedRouting.binding.requestId, oldCard.id);
      assert.deepEqual(originalBlock.blockedRouting.options.map(option => option.id).sort(), ["stop", "wait"]);
      assert.equal(originalBlock.blockedRouting.replyRequest?.requestId, oldCard.id);
      assert.deepEqual([...new Set(originalBlock.evidenceAudit.missing.map(item => item.requirementId))].sort(), [...evidenceDispositionMissingIds]);
      const priorGit = await r16GitSnapshot(f.root);
      const originalStandard = await readFile(path.join(f.root, original.order.basis.standard.path));
      assert.equal(priorGit.candidate, original.order.basis.candidateOid);
      assert.equal(await exists(path.join(f.root, evidenceDispositionMissingPath)), false);
      const submitted = { kind: "reply", text: evidenceDispositionReply };
      assert.equal((await handle.operatorResponse(oldCard.id, submitted, () => true)).ok, true);
      const replied = await until("the prior free reply is saved and delivered to the real Operations turn", async () => {
        const current = await readCurrent();
        const reply = current.blockedRouting?.reply;
        const delivered = reply && store.listEffects(current.ref, "model-send").find(row => row.intent.key === reply.effectKey);
        if (reply && delivered?.state === "succeeded" && scenario.blockedScopeReplyTurns.length) return { reply, delivered };
      }, scenario.model.errors);
      assert.equal(replied.reply.recoveryDispositionKey, recovery.checkpoint.key);
      assert.equal(replied.reply.target.roleId, "convener");
      const oldReplyKey = "blocked-scope-replied:" + oldCard.id;
      const protectedFactKeys = new Set([
        "evidence-audit-blocked:" + originalBlock.blockedRouting.evidenceAuditKey,
        oldReplyKey,
        ...original.receiptIds,
      ]);
      const preservedFacts = () => sqliteSnapshot(f, instanceId).fact?.filter(row => protectedFactKeys.has(String(row.business_key)));
      const oldFacts = preservedFacts();
      assert.equal(oldFacts?.length, protectedFactKeys.size);
      const verifyProtectedFact = (before: Record<string, unknown>, after: Record<string, unknown> | undefined) => {
        if ((preserveRoute || revisionLimitBlocker) && before.business_key === oldReplyKey && before.state === "pending" && after?.state === "consumed") {
          const saved = JSON.parse(String(before.data)) as { receipt: { key: string; state: string } };
          assert.equal(saved.receipt.key, oldReplyKey);
          assert.equal(saved.receipt.state, "pending");
          saved.receipt.state = "consumed";
          assert.deepEqual({ ...after }, { ...before, state: "consumed", data: JSON.stringify(saved) });
        } else {
          assert.deepEqual(after, before);
        }
      };
      const oldEffect = replied.delivered;
      const approvedExecutions = approvals.length;
      log("evd-legacy-wait-reply-and-delivery-with-four-per-file-receipts", { oldCard, replied, oldFacts });

      dispositionCandidate = true;
      const sidecar = await daprdListener(f);
      assert.ok(sidecar);
      const restarted = await reopen();
      assert.notEqual(restarted.pid, sidecar.pid);
      store = await handle.durable.store();
      const disposition = await until("the current candidate replaces the original answered scope", async () => {
        const current = await readCurrent();
        const scope = current.blockedRouting;
        const card = scope && handle.cards.get(scope.binding.requestId);
        if (current.evidenceAudit && scope?.evidenceCompromise?.reviewOnly && card) return { current, scope, card };
      }, scenario.model.errors);
      assert.notEqual(disposition.card.id, oldCard.id);
      assert.equal(disposition.scope.binding.generation, originalBlock.blockedRouting.binding.generation + 1);
      assert.deepEqual(disposition.scope.origin, originalBlock.blockedRouting.origin);
      assert.equal(disposition.scope.reply, undefined);
      assert.equal(disposition.current.evidenceAudit?.basis.candidateOid, original.order.basis.candidateOid);
      assert.deepEqual(disposition.current.evidenceAudit?.basis.standard, original.order.basis.standard);
      assert.deepEqual([...disposition.scope.evidenceCompromise!.requirementIds].sort(), [...evidenceDispositionMissingIds]);
      assert.deepEqual(disposition.scope.evidenceCompromise!.paths, [evidenceDispositionMissingPath]);
      assert.deepEqual(disposition.scope.evidenceCompromise!.reasons?.map(row => row.requirementId).sort(), [...evidenceDispositionMissingIds]);
      assert.equal(disposition.scope.evidenceRework, undefined);
      assert.equal(disposition.card.request.kind, "choice");
      assert.deepEqual(disposition.scope.options.map(option => option.id).sort(), ["compromise", "stop"]);
      assert.deepEqual(disposition.card.request.options.map(option => option.id).sort(), ["compromise", "reply-text", "stop"]);
      assert.equal((await handle.operatorResponse(oldCard.id, submitted, () => true)).ok, false);
      const restartedFacts = preservedFacts();
      assert.equal(restartedFacts?.length, oldFacts.length);
      for (const [index, before] of oldFacts.entries()) verifyProtectedFact(before, restartedFacts[index]);
      assert.deepEqual(store.listEffects(originalBlock.ref, "model-send").filter(row => row.intent.key === replied.reply.effectKey), [oldEffect]);
      assert.deepEqual(scenario.blockedScopeReplyTurns.map(turn => turn.turnId), [oldEffect.result?.result?.turnId]);
      await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
      assert.equal((await readCurrent()).blockedRouting?.binding.requestId, disposition.card.id);
      assert.equal((await handle.respond(disposition.card.id, "compromise", () => false)).ok, false);
      assert.equal((await handle.respond(disposition.card.id, "compromise", () => true)).ok, true);
      let lengthRecovery: Awaited<ReturnType<typeof readCurrent>>["documentRevision"];
      if (revisionBehaviorLength) {
        lengthRecovery = await until("the actual format retry records the oversized original with no candidate", async () => {
          const current = await readCurrent();
          if (current.documentRevision?.behaviorLengthRepair && !current.documentRevision.candidate) return current.documentRevision;
        }, scenario.model.errors);
        const repair = lengthRecovery.behaviorLengthRepair!;
        const expected = behaviorLengthRevisionFixture(originalStandard.toString("utf8"));
        assert.deepEqual(repair.diagnostics, expected.issues.map(item => ({
          requirementId: item.id, index: item.index, stage: "A12b", actualLength: item.original.length, limit: 256,
        })));
        const proof = store.getEvidence(originalBlock.ref, repair.draft) as { content: string; originalBehaviors: unknown };
        assert.equal(proof.content, expected.document);
        assert.deepEqual(proof.originalBehaviors, expected.issues.map(item => ({ index: item.index, behavior: item.original })));
        const sends = store.listEffects(originalBlock.ref, "model-send");
        assert.equal(sends.find(row => row.intent.key === `model:revision-format-retry:${lengthRecovery?.id}`)?.result?.result?.turnId, repair.turnId);
        assert.equal(sends.some(row => row.intent.key === `model:revision-behavior-length-retry:${lengthRecovery?.id}`), false);
        assert.deepEqual(await readFile(path.join(f.root, original.order.basis.standard.path)), originalStandard);
        const beforeLength = await daprdListener(f);
        assert.ok(beforeLength);
        const afterLength = await reopen(() => { holdRevisionLength = false; });
        assert.notEqual(afterLength.pid, beforeLength.pid);
        store = await handle.durable.store();
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        log("rbl-actual-overlength-proof-restored-before-specialized-delivery", { lengthRecovery, beforeLength, afterLength });
      }
      const revision = await cardOf("document-revision");
      assert.notEqual(revision.id, disposition.card.id);
      assert.ok(revision.request.kind === "choice" && revision.request.options.some(option => option.id === "approve-document-revision"));
      if (revisionReturnCorrection) {
        assert.equal(revision.request.options.find(option => option.id === "reply-text")?.label, "退回并附纠正");
        const old = (await readCurrent()).documentRevision;
        assert.ok(old?.original && old.candidate && old.reviewDigest);
        assert.equal(old.status, "awaiting-approval");
        const review = unwrap(await store.readDocumentRevisionReview(originalBlock.ref, old.id));
        assert.equal(review.requestId, revision.id);
        assert.equal(review.returnForCorrection?.candidateSha256, old.candidate.sha256);
        const receipts = () => (sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:"));
        const receiptRows = receipts();
        assert.equal(receiptRows.length, 4);
        const draftFact = () => (sqliteSnapshot(f, instanceId).fact ?? []).find(row => row.business_key === `document-revision:${old.id}:awaiting-approval`);
        const draftBytes = (digest: string) => {
          const content = businessDb(f, db => db.prepare("SELECT content FROM evidence WHERE instance_id=? AND digest=?").get(instanceId, digest)?.content);
          assert.ok(content instanceof Uint8Array);
          return Buffer.from(content).toString("utf8");
        };
        const initialFact = draftFact();
        assert.equal(initialFact?.state, "consumed");
        const retired = draftBytes(old.candidate.sha256);
        assert.ok(retired.includes(retiredRevisionNote));
        assert.equal(sha256(retired), old.candidate.sha256);
        const originalAck = store.listEffects(originalBlock.ref, "model-send").find(row => row.intent.key === `model:${old.task.taskId}`);
        assert.equal(originalAck?.state, "succeeded");
        const signed = originalStandard.toString("utf8");
        const expected = revisionReturnFixture(signed);
        const reply = (index: number) => ({ kind: "reply", text: `#${index} AC-15 ${revisionReceiptObligation}\n原因：${revisionReturnReason}` });
        const fullPath = path.join(f.root, old.candidate.path);
        assert.equal(await exists(fullPath), false);
        assert.equal((await handle.operatorResponse(revision.id, reply(expected.index), () => false)).ok, false);
        assert.equal((await handle.operatorResponse(revision.id, reply(expected.index - 1), () => true)).ok, false);
        assert.deepEqual((await readCurrent()).documentRevision, old);
        const returned = await handle.operatorResponse(revision.id, reply(expected.index), () => true);
        assert.equal(returned.ok, true, JSON.stringify(returned));
        const pending = await until("the formal customer correction retires the exact previous review", async () => {
          const document = (await readCurrent()).documentRevision;
          if (document?.status === "pending" && document.correction) return document;
        }, scenario.model.errors);
        const correction = pending.correction!;
        assert.equal(pending.id, old.id);
        assert.deepEqual(pending.task, old.task);
        assert.deepEqual(pending.origin, old.origin);
        assert.equal(pending.candidate, undefined);
        assert.equal(pending.approval, undefined);
        assert.deepEqual(correction.retiredCandidate, old.candidate);
        assert.deepEqual(correction.retiredReview, { requestId: revision.id, generation: review.generation, digest: review.digest });
        assert.deepEqual(correction.original, old.original);
        assert.equal(correction.index, expected.index);
        assert.equal(correction.originalBehavior, expected.originalBehavior);
        assert.equal(correction.clause, revisionReceiptObligation);
        assert.equal(correction.reason, revisionReturnReason);
        assert.equal(correction.originalTurnId, originalAck?.result?.result?.turnId);
        assert.equal((await handle.respond(revision.id, "approve-document-revision", () => true)).ok, false);
        assert.equal((await store.readDocumentRevisionReview(originalBlock.ref, old.id)).ok, false);
        const correctionKey = documentRevisionCorrectionModelKey(correction.key);
        const effects = () => store.listEffects(originalBlock.ref, "model-send")
          .filter(row => row.intent.key === correction.originalEffectKey || row.intent.key === correctionKey);
        assert.deepEqual(effects(), [originalAck]);
        assert.equal(await exists(fullPath), false);
        await until("the old verifier turn genuinely ends before the correction can start", async () => {
          const logs = await readRoleLog(f.root, { roleId: "verifier", limit: 120 });
          if (logs.ok) return logs.entries.find(event => event.kind === "turn.end" && event.turnId === correction.originalTurnId
            && (event.status === "completed" || event.status === "aborted"));
        }, scenario.model.errors);
        const beforeCorrection = await daprdListener(f);
        assert.ok(beforeCorrection);
        const afterCorrection = await reopen(() => { holdRevisionCorrection = false; });
        assert.notEqual(afterCorrection.pid, beforeCorrection.pid);
        store = await handle.durable.store();
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        const correctedCard = await cardOf("document-revision", revision.id);
        assert.ok(correctedCard.request.kind === "choice");
        assert.ok(correctedCard.request.preview?.includes(`A12b AC-15 条目 #${expected.index}`));
        assert.ok(correctedCard.request.preview?.includes(expected.originalBehavior) && correctedCard.request.preview?.includes(expected.behavior));
        const corrected = (await readCurrent()).documentRevision;
        assert.ok(corrected?.candidate && corrected.reviewDigest);
        assert.deepEqual(corrected.correction, correction);
        assert.equal(corrected.id, old.id);
        assert.deepEqual(corrected.task, old.task);
        assert.equal(corrected.roleId, old.roleId);
        assert.notEqual(corrected.reviewDigest, old.reviewDigest);
        assert.notEqual(corrected.candidate.sha256, old.candidate.sha256);
        const exact = expected.exact.replace(/^version: (\d+)$/gm, (_line, version: string) => `version: ${Number(version) + 1}`);
        assert.equal(draftBytes(corrected.candidate.sha256), exact);
        assert.equal(sha256(exact), corrected.candidate.sha256);
        assert.equal(await exists(fullPath), false);
        assert.deepEqual(await r16GitSnapshot(f.root), priorGit);
        const sent = effects().find(row => row.intent.key === correctionKey);
        assert.equal(sent?.state, "succeeded");
        assert.deepEqual(sent?.intent.task, old.task);
        assert.equal(sent?.intent.expected?.revisionCorrectionKey, correction.key);
        assert.deepEqual(scenario.revisionCorrectionTurns, [{ taskId: old.task.taskId, turnId: sent?.result?.result?.turnId }]);
        const afterCandidate = await reopen();
        assert.notEqual(afterCandidate.pid, afterCorrection.pid);
        store = await handle.durable.store();
        assert.equal((await cardOf("document-revision", revision.id)).id, correctedCard.id);
        assert.equal((await handle.respond(revision.id, "approve-document-revision", () => true)).ok, false);
        assert.equal((await handle.respond(correctedCard.id, "approve-document-revision", () => true)).ok, true);
        const approved = await until("the corrected candidate is approved and its exact native project bytes are published", async () => {
          const current = (await readCurrent()).documentRevision;
          if (current?.approval?.decision === "approve" && await exists(fullPath)) return current;
        }, scenario.model.errors);
        assert.equal(approved.approval?.requestId, correctedCard.id);
        assert.equal(await readFile(fullPath, "utf8"), exact);
        assert.deepEqual(await readFile(path.join(f.root, old.original.path)), originalStandard);
        assert.deepEqual(draftFact(), initialFact);
        assert.equal(draftBytes(old.candidate.sha256), retired);
        assert.deepEqual(effects().sort((left, right) => left.intent.key.localeCompare(right.intent.key)),
          [originalAck!, sent!].sort((left, right) => left.intent.key.localeCompare(right.intent.key)));
        assert.equal(scenario.revisionCorrectionTurns.length, 1);
        assert.deepEqual(receipts(), receiptRows);
        assert.equal(approvals.length, approvedExecutions);
        log("drc-native-main-window-retire-restart-exact-correction-and-new-approval", { instanceId, old, retiredReview: review.requestId,
          correction, sent, corrected, approved, approvedExecutions, receiptKeys: receiptRows.map(row => row.business_key),
          pids: [beforeCorrection.pid, afterCorrection.pid, afterCandidate.pid] });
        return;
      }
      if (revisionBehaviorLength) {
        const preview = revision.request.preview ?? "";
        for (const issue of behaviorLengthRevisionFixture(originalStandard.toString("utf8")).issues) {
          assert.ok(preview.includes(`A12b ${issue.id} 条目 #${issue.index}\n拒收草案原文\n${issue.original}\n本次待批候选\n${issue.short}`));
        }
      }
      assert.deepEqual(await readFile(path.join(f.root, original.order.basis.standard.path)), originalStandard);
      const requestReceiptReuse = (fromMain: boolean, projectRoot = f.root) => handle.desktop.sendSession({
        text: receiptReuseRequest, target: { projectRoot, roleId: "chief", runtime: modelRuntime },
      }, () => fromMain);
      if (receiptReuse && !withdrawRevision && !preserveRoute && !revisionLimitBlocker) {
        const awaitingApproval = (await readCurrent()).documentRevision;
        assert.equal(awaitingApproval?.status, "awaiting-approval");
        await reopen(() => { receiptReuseCandidate = true; });
        store = await handle.durable.store();
        await until("the frozen candidate sees an active workflow and the pending independent revision", async () => {
          const current = await readCurrent();
          if (current.engine === "healthy" && current.documentRevision?.status === "awaiting-approval") return current;
        }, scenario.model.errors);
        const premature = await requestReceiptReuse(true);
        assert.equal(premature.ok, false, JSON.stringify(premature));
        assert.match(premature.error ?? "", /正式修订仍待处理/);
        assert.equal((await readCurrent()).evidenceCollectionReverification?.state, undefined);
        assert.deepEqual((await readCurrent()).documentRevision, awaitingApproval);
        await reopen(() => { receiptReuseCandidate = false; });
        store = await handle.durable.store();
        assert.equal((await cardOf("document-revision")).id, revision.id);
      }
      assert.equal((await handle.respond(revision.id, "approve-document-revision", () => false)).ok, false);
      assert.equal((await handle.respond(revision.id, "approve-document-revision", () => true)).ok, true);
      const approved = await until("the actual original document approval is durably accepted", async () => {
        const current = await readCurrent();
        if (current.documentRevision?.approval?.decision === "approve") return current;
      }, scenario.model.errors);
      assert.ok(approved.documentRevision);
      assert.equal(approved.documentRevision.roleId, "verifier");
      if (lengthRecovery) {
        assert.equal(approved.documentRevision.id, lengthRecovery.id);
        assert.deepEqual(approved.documentRevision.task, lengthRecovery.task);
        const originalKey = `model:${lengthRecovery.task.taskId}`;
        const genericKey = `model:revision-format-retry:${lengthRecovery.id}`;
        const specializedKey = `model:revision-behavior-length-retry:${lengthRecovery.id}`;
        const effects = store.listEffects(originalBlock.ref, "model-send").filter(row =>
          [originalKey, genericKey, specializedKey].includes(row.intent.key));
        assert.deepEqual(effects.map(row => row.intent.key).sort(), [originalKey, genericKey, specializedKey].sort());
        assert.ok(effects.every(row => row.state === "succeeded"));
        assert.equal(new Set(effects.map(row => row.result?.result?.turnId)).size, 3);
        assert.equal(effects.find(row => row.intent.key === specializedKey)?.intent.expected?.revisionBehaviorLengthRepairKey,
          lengthRecovery.behaviorLengthRepair?.key);
        const digest = approved.documentRevision.candidate?.sha256;
        assert.ok(digest);
        const candidate = businessDb(f, db => db.prepare("SELECT content FROM evidence WHERE instance_id=? AND digest=?").get(instanceId, digest)?.content);
        assert.ok(candidate instanceof Uint8Array);
        const expected = behaviorLengthRevisionFixture(originalStandard.toString("utf8"));
        const submitted = Buffer.from(candidate).toString("utf8");
        for (const item of expected.issues) assert.ok(submitted.includes(item.short) && !submitted.includes(item.original));
        assert.equal(sha256(submitted), digest);
        log("rbl-one-specialized-format-delivery-and-original-approval", { revision: approved.documentRevision, effects, digest });
      }
      if (!receiptReuse) assert.deepEqual(preservedFacts(), oldFacts);
      assert.deepEqual(store.listEffects(originalBlock.ref, "model-send").filter(row => row.intent.key === replied.reply.effectKey), [oldEffect]);
      assert.equal(approvals.length, approvedExecutions);
      assert.equal((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")).length, 4);
      assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
      assert.deepEqual(await readFile(path.join(f.root, original.order.basis.standard.path)), originalStandard);
      assert.deepEqual(await r16GitSnapshot(f.root), priorGit);
      recovery.verifyOldFacts();
      recovery.verifyOldHistory();
      log("evd-current-mixed-evidence-refresh-reaches-original-formal-approval", { disposition, revision, approved, restarted,
        priorGit, preservedFacts: preservedFacts(), approvals: approvedExecutions });
      if (receiptReuse) {
        const expectedReuseGaps = preserveRoute ? [preservedRouteArtifact.requirementId, ...evidenceDispositionMissingIds] : [...evidenceDispositionMissingIds];
        const persisted = preservedFacts();
        const oldCardFact = "evidence-audit-blocked:" + originalBlock.blockedRouting.evidenceAuditKey;
        assert.equal(persisted?.length, oldFacts?.length);
        for (const row of oldFacts ?? []) {
          const live = persisted?.find(item => item.business_key === row.business_key);
          if (row.business_key !== oldCardFact) verifyProtectedFact(row, live);
          else {
            assert.ok(live && (live.state === row.state || row.state === "pending" && live.state === "consumed"));
            assert.deepEqual([live.id, live.instance_id, JSON.parse(String(live.data)).fact], [row.id, row.instance_id, JSON.parse(String(row.data)).fact]);
          }
        }
        const originalExecutionBytes = (digest: string) => businessDb(f, db => db.prepare("SELECT content FROM evidence WHERE instance_id=? AND digest=?")
          .get(instanceId, digest)?.content);
        const priorExecutionRows = (sqliteSnapshot(f, instanceId).fact ?? []).filter(row => original.receiptIds.includes(String(row.business_key)));
        assert.equal(priorExecutionRows.length, 4);
        const priorReceipts = store.listCapabilityEvents(originalBlock.ref).flatMap(row => {
          const input = row.event.input;
          if (input.kind !== "evidence-execution-recorded" || !original.receiptIds.includes(row.event.key)) return [];
          assert.deepEqual(input.basis, original.order.basis);
          assert.deepEqual(input.task, original.order.task);
          assert.equal(input.turnId, original.turnId);
          assert.equal(input.exitCode, 0);
          const evidence = originalExecutionBytes(input.receipt.sha256);
          assert.ok(evidence instanceof Uint8Array);
          assert.equal(sha256(Buffer.from(evidence)), input.receipt.sha256);
          return [{ key: row.event.key, receipt: input.receipt, argv: input.argv, sha256: sha256(Buffer.from(evidence)) }];
        });
        assert.equal(priorReceipts.length, 4);
        const compromiseKey = `blocked-scope-decided:${disposition.card.id}`;
        const historicalCompromise = () => store.listCapabilityEvents(originalBlock.ref).find(row => row.event.key === compromiseKey);
        const priorCompromise = historicalCompromise();
        assert.ok(priorCompromise?.event.input.kind === "blocked-scope-decided");
        assert.equal(priorCompromise.event.input.decision.option, "compromise");
        const preUpgrade = await until("the previous release records the current formal report with the old cases still missing", async () => {
          const current = await readCurrent();
          const audit = current.evidenceAudit;
          const task = audit?.collector;
          const registered = task && store.listCapabilityEvents(originalBlock.ref).find(row => row.receipt.state === "consumed"
            && row.event.input.kind === "evidence-collection-recorded" && row.event.input.task.taskId === task.taskId);
          const scope = current.blockedRouting;
          if (current.documentRevision?.status === "resumed" && audit && task && registered?.event.input.kind === "evidence-collection-recorded"
            && scope?.evidenceAuditKey) return { audit, task, scope, registered: registered.event.input };
        }, scenario.model.errors);
        assert.ok(preUpgrade.audit.missing.some(item => item.requirementId === "AC-2"));
        assert.equal(preUpgrade.audit.records.some(row => row.source === "task-command"), false);
        assert.equal(preUpgrade.audit.basis.standard.sha256, approved.documentRevision.candidate?.sha256);
        const signedApprovalFact = () => (sqliteSnapshot(f, instanceId).fact ?? []).find(row =>
          row.business_key === `document-revision:${approved.documentRevision?.id}:resumed`);
        const priorSignedApproval = signedApprovalFact();
        const secondCompromise = () => store.listCapabilityEvents(originalBlock.ref).find(row =>
          row.event.key === `blocked-scope-decided:${preUpgrade.scope.binding.requestId}`);
        if (revisionLimitBlocker) {
          assert.equal(priorSignedApproval?.state, "consumed");
          const scopeCardFor = (scopeId: string) => [...handle.cards.values()].findLast(card =>
            (card.id === scopeId || card.id.startsWith(scopeId + ":")) && card.request.kind === "choice" && !card.request.multiple);
          const readRevisions = () => businessDb(f, db => {
            const row = db.prepare("SELECT data FROM instance WHERE id=?").get(instanceId);
            return (JSON.parse(String(row?.data)) as StoredInstance).graph?.documentRevisions ?? [];
          });
          const beforeSeed = readRevisions();
          assert.equal(beforeSeed.length, 1);
          const [signedRevision] = beforeSeed;
          assert.ok(signedRevision?.original && signedRevision.status === "resumed");
          const seededIds = Array.from({ length: 15 }, (_, index) => `fixture-withdrawn-revision-${index + 1}`);
          // Fill the quota with inert fixture history while the isolated desktop and sidecar are stopped.
          await reopen(() => {
            businessDb(f, db => {
              const row = db.prepare("SELECT data FROM instance WHERE id=?").get(instanceId);
              const value = JSON.parse(String(row?.data)) as StoredInstance;
              assert.deepEqual(value.graph?.documentRevisions, beforeSeed);
              value.graph!.documentRevisions = [...seededIds.map(id => ({ id, path: signedRevision.path, reason: id, roleId: signedRevision.roleId,
                task: { ...signedRevision.task, taskId: id }, origin: { ...signedRevision.origin, entry: 0 }, status: "withdrawn" as const,
                original: signedRevision.original, requestedBy: signedRevision.requestedBy, basis: signedRevision.basis })), signedRevision];
              assert.equal(db.prepare("UPDATE instance SET data=? WHERE id=?").run(JSON.stringify(value), instanceId).changes, 1);
            }, true);
            receiptReuseCandidate = true;
          });
          store = await handle.durable.store();
          const cappedHistory = readRevisions();
          assert.deepEqual(cappedHistory.map(row => row.id), [...seededIds, signedRevision.id]);
          const previousScopeId = preUpgrade.scope.binding.requestId;
          const oldGap = await until("the current native release presents the inherited exact signed compromise card at its quota", async () =>
            scopeCardFor(previousScopeId), scenario.model.errors);
          assert.ok(oldGap.request.kind === "choice" && oldGap.request.options.some(option => option.id === "compromise"));
          assert.equal((await handle.respond(oldGap.id, "compromise", () => true)).ok, true);
          const scopeModelKey = `model:a11-scope-revise:${previousScopeId}`;
          const scopeAck = () => store.listEffects(originalBlock.ref, "model-send").find(row => row.intent.key === scopeModelKey);
          const prior = await until("the actual Operations turn receives the cap rejection and formally ends blocked", async () => {
            const decision = secondCompromise();
            const delivered = scopeAck();
            const denied = scenario.revisionLimitRefusals[0];
            if (decision?.event.input.kind !== "blocked-scope-decided" || decision.event.input.decision.option !== "compromise"
              || (decision.receipt.state !== "pending" && decision.receipt.state !== "consumed")
              || delivered?.state !== "succeeded" || !denied || denied.turnId !== delivered.result?.result?.turnId) return;
            assert.deepEqual(delivered.intent.task, preUpgrade.scope.origin.task);
            const history = await handle.desktop.getSessionHistory({ ...selector, roleId: "convener", runtime: modelRuntime });
            const blockedReport = history.reports?.find(report => report.origin === "submitted-report" && report.source.turnId === denied.turnId
              && report.taskId === preUpgrade.scope.origin.task.taskId && report.status === "blocked");
            const role = await readRoleLog(f.root, { roleId: "convener", limit: 120 });
            if (blockedReport && role.entries.some(row => row.kind === "turn.end" && row.turnId === denied.turnId && row.status === "completed")) {
              return { decision, delivered, denied, blockedReport };
            }
          }, scenario.model.errors);
          assert.equal(scenario.revisionLimitRefusals.length, 1);
          assert.deepEqual(readRevisions(), cappedHistory);
          const oldAuditFact = () => store.listCapabilityEvents(originalBlock.ref).find(row =>
            row.event.key === `evidence-audit-blocked:${preUpgrade.scope.evidenceAuditKey}`)?.event;
          const oldAuditEvent = oldAuditFact();
          assert.ok(oldAuditEvent);
          log("rlb-native-cap-and-settled-blocked-report", { seededHistory: seededIds, signed: signedRevision.id, prior });
          const signedBytes = await readFile(path.join(f.root, preUpgrade.audit.basis.standard.path));
          const beforeUpgrade = await daprdListener(f);
          assert.ok(beforeUpgrade);
          const upgraded = await reopen();
          store = await handle.durable.store();
          assert.notEqual(upgraded.pid, beforeUpgrade.pid);
          const exhaustion = await until("the reopened worker consumes cap exhaustion and displays a new actionable card", async () => {
            const current = await readCurrent();
            const scope = current.blockedRouting;
            const marker = scope?.revisionLimitExhausted;
            const audit = current.evidenceAudit;
            const card = scope && scopeCardFor(scope.binding.requestId);
            if (!scope || !marker || !card || !scope.replyRequest || !audit) return;
            const facts = store.listCapabilityEvents(originalBlock.ref).filter(row => row.event.input.kind === "evidence-revision-limit-exhausted");
            if (facts.length === 1 && facts[0]?.event.key === marker.key && facts[0].receipt.state === "consumed") return { current, scope, marker, audit, card, fact: facts[0] };
          }, scenario.model.errors);
          assert.deepEqual([exhaustion.marker.previousRequestId, exhaustion.marker.limit], [previousScopeId, 16]);
          assert.notEqual(exhaustion.scope.binding.requestId, previousScopeId);
          assert.equal(exhaustion.scope.binding.generation, preUpgrade.scope.binding.generation);
          assert.deepEqual([exhaustion.current.ref, exhaustion.current.stepId, exhaustion.current.attempt],
            [originalBlock.ref, originalBlock.stepId, originalBlock.attempt]);
          assert.deepEqual(exhaustion.scope.origin, preUpgrade.scope.origin);
          assert.deepEqual([exhaustion.audit.basis, exhaustion.audit.records, exhaustion.audit.missing],
            [preUpgrade.audit.basis, preUpgrade.audit.records, preUpgrade.audit.missing]);
          assert.ok(exhaustion.fact.event.input.kind === "evidence-revision-limit-exhausted");
          assert.equal(exhaustion.fact.event.input.source, "request-limit");
          assert.equal(exhaustion.fact.event.input.turnId, prior.denied.turnId);
          const refusals = store.listCapabilityEvents(originalBlock.ref).filter(row => row.event.input.kind === "document-revision-limit-refused");
          assert.equal(refusals.length, 1);
          assert.equal(refusals[0]?.receipt.state, "consumed");
          const refusal = refusals[0].event.input;
          assert.equal(refusal.kind, "document-revision-limit-refused");
          assert.deepEqual([refusal.task, refusal.basis, refusal.effectKey, refusal.turnId],
            [preUpgrade.scope.origin.task, preUpgrade.audit.basis, scopeModelKey, prior.denied.turnId]);
          assert.ok(exhaustion.card.request.kind === "choice");
          assert.match(`${exhaustion.card.request.question ?? ""}\n${exhaustion.card.request.preview ?? ""}`, /16|上限|额度/);
          const options = exhaustion.card.request.options.map(option => option.id);
          assert.ok(options.includes("reply-text") && options.includes("stop"));
          assert.ok(options.every(id => ["route", "rework", "reply-text", "stop", ACCEPT_MISSING_EVIDENCE_OPTION, OTHER_EVIDENCE_ACTIONS_OPTION].includes(id)));
          for (const option of ["wait", "revise", "compromise"]) assert.equal((await handle.respond(exhaustion.card.id, option, () => true)).ok, false);
          assert.equal((await handle.respond(oldGap.id, "compromise", () => true)).ok, false);
          if (missingEvidenceChoice) {
            const offer = exhaustion.audit.missingEvidenceDecision;
            assert.ok(offer && options.includes(ACCEPT_MISSING_EVIDENCE_OPTION));
            const nextChecklist = (requestId: string) => until("the trusted main window displays the current missing evidence checklist", async () =>
              [...handle.cards.values()].find(card => card.id.startsWith(requestId + ":") && card.request.kind === "choice" && card.request.multiple), scenario.model.errors);
            const currentChoice = (scopeId: string) => until("the main window displays the current missing evidence entry point", async () =>
              [...handle.cards.values()].find(card => card.id.startsWith(scopeId) && card.request.kind === "choice"
                && !card.request.multiple && card.request.options.some(option => option.id === ACCEPT_MISSING_EVIDENCE_OPTION)), scenario.model.errors);
            const decisions = () => store.listCapabilityEvents(originalBlock.ref).filter(row => row.event.input.kind === "customer-missing-evidence-accepted");
            const duplicateId = offer.rows.filter(row => row.requirementId === "AC-2");
            assert.equal(duplicateId.length, 2);
            assert.notEqual(duplicateId[0]?.rowId, duplicateId[1]?.rowId);
            const picked = duplicateId.find(row => row.behavior === additionalSignedEvidenceBehavior);
            assert.ok(picked);
            assert.equal((await handle.respond(exhaustion.card.id, ACCEPT_MISSING_EVIDENCE_OPTION, () => false)).ok, false);
            assert.equal((await handle.respond(exhaustion.card.id, ACCEPT_MISSING_EVIDENCE_OPTION, () => true)).ok, true);
            const checklist = await nextChecklist(offer.requestId);
            assert.ok(checklist.request.kind === "choice" && checklist.request.multiple);
            assert.deepEqual(checklist.request.options.map(option => option.id), offer.rows.map(row => row.rowId));
            assert.ok(checklist.request.options.every(option => !("recommended" in option) || option.recommended !== true));
            assert.ok(checklist.request.preview?.includes(offer.basis.candidateOid) && checklist.request.preview.includes(offer.basis.standard.sha256));
            assert.ok(checklist.request.options.every(option => option.description?.includes("影响") && option.description.includes("缺证")));
            for (const invalid of [[], [picked.rowId, picked.rowId], [picked.rowId, "0".repeat(64)]]) {
              assert.equal((await handle.respond(checklist.id, invalid, () => true)).ok, false);
            }
            assert.equal((await handle.respond(checklist.id, picked.rowId, () => false)).ok, false);
            const { requestId, digest, generation, scopeBinding } = offer;
            const forged = { requestId, digest, generation, scopeBinding, rowIds: [picked.rowId], provenance: {
              source: "delegated-chief", requestId, digest, generation, delegationRevision: 1, reason: "The customer did not authorize this decision.",
            } };
            assert.equal((await store.acceptMissingEvidence(originalBlock.ref, forged as unknown as Parameters<typeof store.acceptMissingEvidence>[1], () => true)).ok, false);
            assert.deepEqual(decisions(), []);
            const submitted = await Promise.all([handle.respond(checklist.id, picked.rowId, () => true), handle.respond(checklist.id, picked.rowId, () => true)]);
            assert.ok(submitted.some(result => result.ok), JSON.stringify(submitted));
            const partial = await until("the actual Dapr execution consumes one scoped choice and preserves the sibling signed obligation", async () => {
              const current = await readCurrent();
              const audit = current.evidenceAudit;
              const rows = decisions();
              if (audit?.missingEvidenceDecision && audit.acceptedMissingEvidence?.length === 1 && rows.length === 1
                && rows[0]?.receipt.state === "consumed") return { current, audit, fact: rows[0], offer: audit.missingEvidenceDecision };
            }, scenario.model.errors);
            const expectedKey = `customer-missing-evidence-accepted:${offer.digest}`;
            assert.equal(partial.fact.event.key, expectedKey);
            assert.equal(partial.fact.event.input.kind, "customer-missing-evidence-accepted");
            assert.deepEqual(partial.fact.event.input.decision, { requestId, digest, generation, scopeBinding, rowIds: [picked.rowId], provenance: { source: "customer" } });
            assert.deepEqual(partial.fact.event.input.rows, [picked]);
            assert.deepEqual(partial.audit.acceptedMissingEvidence, [{ ...picked, decisionKey: expectedKey }]);
            assert.deepEqual(partial.offer.rows, offer.rows.filter(row => row.rowId !== picked.rowId));
            assert.ok(partial.offer.rows.some(row => row.requirementId === picked.requirementId));
            assert.notEqual(partial.offer.requestId, offer.requestId);
            assert.deepEqual([partial.audit.basis, partial.audit.records], [exhaustion.audit.basis, exhaustion.audit.records]);
            assert.equal(partial.current.stepId, originalBlock.stepId);
            assert.equal(partial.audit.missingEvidenceClose, undefined);
            assert.equal((await handle.respond(checklist.id, duplicateId.find(row => row.rowId !== picked.rowId)!.rowId, () => true)).ok, false);
            log("cme-native-one-personal-choice-consumed-with-sibling-still-open", { picked, partial, submitted });
            const restoredAfterPartial = await reopen();
            store = await handle.durable.store();
            assert.notEqual(restoredAfterPartial.pid, upgraded.pid);
            const residual = await until("the reopened event bridge is healthy and presents the remaining signed obligations", async () => {
              const current = await readCurrent();
              if (current.engine === "healthy" && current.evidenceAudit?.missingEvidenceDecision) return current;
            }, scenario.model.errors);
            assert.deepEqual(residual.evidenceAudit?.acceptedMissingEvidence, partial.audit.acceptedMissingEvidence);
            assert.deepEqual(residual.evidenceAudit?.missingEvidenceDecision, partial.offer);
            assert.deepEqual(decisions(), [partial.fact]);
            assert.equal((await handle.respond(checklist.id, picked.rowId, () => true)).ok, false);
            assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
            log("cme-native-personal-partial-selection-and-restart", { picked, partial, submitted, pids: [upgraded.pid, restoredAfterPartial.pid] });
            const currentBase = await currentChoice(partial.offer.scopeBinding.requestId);
            assert.equal((await handle.respond(currentBase.id, ACCEPT_MISSING_EVIDENCE_OPTION, () => true)).ok, true);
            const finalList = await nextChecklist(partial.offer.requestId);
            assert.equal((await handle.respond(finalList.id, partial.offer.rows.map(row => row.rowId), () => true)).ok, true);
            const complete = await until("all exact choices are consumed before the original Operations formally closes", async () => {
              const current = await readCurrent();
              const audit = current.evidenceAudit;
              const rows = decisions();
              if (audit?.missingEvidenceClose && rows.length === 2 && rows.every(row => row.receipt.state === "consumed")) return { current, audit, rows };
            }, scenario.model.errors);
            assert.deepEqual(complete.audit.missing, []);
            assert.deepEqual(complete.audit.actualMissing, exhaustion.audit.missing);
            assert.deepEqual(complete.audit.acceptedMissingEvidence?.map(row => row.rowId).sort(), offer.rows.map(row => row.rowId).sort());
            assert.deepEqual([complete.audit.basis, complete.audit.records], [exhaustion.audit.basis, exhaustion.audit.records]);
            assert.deepEqual(complete.audit.missingEvidenceClose?.parentTask, exhaustion.scope.origin.task);
            assert.equal(complete.current.stepId, originalBlock.stepId);
            assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
            assert.deepEqual(oldAuditFact(), oldAuditEvent);
            assert.deepEqual(secondCompromise()?.event, prior.decision.event);
            assert.deepEqual(scopeAck(), prior.delivered);
            assert.deepEqual(signedApprovalFact(), priorSignedApproval);
            assert.deepEqual(readRevisions(), cappedHistory);
            assert.deepEqual(await readFile(path.join(f.root, preUpgrade.audit.basis.standard.path)), signedBytes);
            assert.deepEqual(await r16GitSnapshot(f.root), priorGit);
            assert.deepEqual((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")), priorExecutionRows);
            assert.equal(approvals.length, approvedExecutions);
            log("cme-native-complete-selection-still-requires-original-formal-close", { complete, initialRows: offer.rows, proofCount: priorExecutionRows.length });
            holdMissingEvidenceClose = false;
            await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
            const release = await cardOf("merge-main");
            const archived = await readCurrent();
            assert.equal(archived.evidenceAudit?.state, "audited");
            const accepted = complete.audit.acceptedMissingEvidence;
            assert.ok(accepted?.length);
            assert.deepEqual(archived.evidenceAudit?.acceptedMissingEvidence, accepted);
            assert.match(release.request.preview ?? "", /客户接受未验证/);
            for (const item of accepted) assert.ok(release.request.preview?.includes(item.decisionKey));
            assert.equal((await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0]!, () => false)).ok, false);
            assert.equal((await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0]!, () => true)).ok, true);
            const done = await until("the explicitly approved native merge reaches its durable delivery", async () => {
              const current = (await projection()).instance;
              if (current?.status === "delivered" && current.delivery?.state === "pending") return current.delivery;
            }, scenario.model.errors);
            const readDelivery = { ...selector, deliveryId: done.id };
            const viewing = unwrap(await handle.desktop.readDurableWorkflowDelivery(readDelivery));
            assert.deepEqual(viewing.delivery.acceptedMissingEvidence, accepted);
            assert.ok(viewing.delivery.acceptanceArchive);
            const archive = await readFile(path.join(f.root, viewing.delivery.acceptanceArchive.path));
            assert.equal(sha256(archive), viewing.delivery.acceptanceArchive.sha256);
            for (const item of accepted) assert.ok(archive.includes(Buffer.from(item.rowId)) && archive.includes(Buffer.from(item.decisionKey)));
            assert.equal(viewing.delivery.mergeOid, git(f.root, "rev-parse", "main"));
            const acknowledged = unwrap(await handle.desktop.acknowledgeDurableWorkflowDelivery({ ...readDelivery, viewToken: viewing.viewToken }));
            assert.equal(acknowledged.state, "delivered");
            assert.deepEqual((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")), priorExecutionRows);
            assert.equal(approvals.length, approvedExecutions);
            log("cme-native-independent-audit-release-and-ack", { archived, accepted, delivery: viewing.delivery, acknowledged });
            return;
          }
          const sendPlain = (fromMain: boolean, text = exhaustedRevisionReply) => handle.desktop.sendSession({
            text, target: { projectRoot: f.root, roleId: "chief", runtime: modelRuntime },
          }, () => fromMain);
          const chiefTurns = async () => (await readRoleLog(f.root, { roleId: "chief", limit: 120 })).entries
            .filter(row => row.kind === "turn.start").map(row => row.turnId);
          const priorChiefTurns = await chiefTurns();
          assert.equal((await sendPlain(false)).ok, false);
          const responses = await Promise.all([sendPlain(true), sendPlain(true)]);
          assert.ok(responses.some(result => result.ok), JSON.stringify(responses));
          const replyFactKey = `blocked-scope-replied:${exhaustion.scope.binding.requestId}`;
          const saved = await until("ordinary chief text is durably saved before role delivery", async () => {
            const reply = (await readCurrent()).blockedRouting?.reply;
            const rows = store.listCapabilityEvents(originalBlock.ref).filter(row => row.event.key === replyFactKey);
            if (reply?.text === exhaustedRevisionReply && rows.length === 1 && rows[0]?.receipt.state === "consumed") return reply;
          }, scenario.model.errors);
          assert.deepEqual([saved.provenance.source, saved.requestId, saved.target], ["customer", exhaustion.scope.binding.requestId, preUpgrade.scope.origin.task]);
          const delivery = () => store.listEffects(originalBlock.ref, "model-send").filter(row => row.intent.key === saved.effectKey);
          assert.deepEqual(delivery(), []);
          log("rlb-native-exhaustion-card-and-plain-reply-saved-before-restart", { marker: exhaustion.marker,
            choice: exhaustion.card.id, options, replyFactKey, saved, responses });
          const restoredAfterReply = await reopen();
          store = await handle.durable.store();
          assert.notEqual(restoredAfterReply.pid, upgraded.pid);
          assert.deepEqual((await readCurrent()).blockedRouting?.reply, saved);
          assert.equal((await handle.operatorResponse(exhaustion.card.id, { kind: "reply", text: "Do not replace the original reply." }, () => true)).ok, false);
          holdExhaustedReply = false;
          await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
          const delivered = await until("the saved plain reply actually reaches the original Operations task once", async () => {
            const sends = delivery();
            const turn = scenario.blockedScopeReplyTurns.find(item => item.text.includes(exhaustedRevisionReply));
            if (sends.length === 1 && sends[0]?.state === "succeeded" && turn?.turnId === sends[0].result?.result?.turnId) return sends[0];
          }, scenario.model.errors);
          assert.deepEqual(delivered.intent.task, preUpgrade.scope.origin.task);
          assert.equal((await sendPlain(true, "Do not replace the settled reply.")).ok, false);
          assert.deepEqual(secondCompromise()?.event, prior.decision.event);
          assert.deepEqual(scopeAck(), prior.delivered);
          assert.deepEqual(oldAuditFact(), oldAuditEvent);
          assert.deepEqual(signedApprovalFact(), priorSignedApproval);
          assert.deepEqual(readRevisions(), cappedHistory);
          assert.deepEqual(await readFile(path.join(f.root, preUpgrade.audit.basis.standard.path)), signedBytes);
          assert.deepEqual(await r16GitSnapshot(f.root), priorGit);
          assert.deepEqual((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")), priorExecutionRows);
          assert.equal(scenario.blockedScopeReplyTurns.filter(item => item.text.includes(exhaustedRevisionReply)).length, 1);
          assert.deepEqual(await chiefTurns(), priorChiefTurns);
          assert.equal(approvals.length, approvedExecutions);
          assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
          log("rlb-native-exhaustion-after-old-cap-and-ordinary-reply-restored-before-delivery", { prior, exhaustion, saved, delivered,
            seededHistory: seededIds, signed: signedRevision.id, pids: [beforeUpgrade.pid, upgraded.pid, restoredAfterReply.pid] });
          return;
        }
        let draft: typeof approved.documentRevision | undefined;
        if (withdrawRevision) {
          assert.equal(priorSignedApproval?.state, "consumed");
          const oldGap = await until("the old application shows the V2 evidence compromise card", async () =>
            handle.cards.get(preUpgrade.scope.binding.requestId), scenario.model.errors);
          assert.ok(oldGap.request.kind === "choice" && oldGap.request.options.some(option => option.id === "compromise"));
          assert.equal((await handle.respond(oldGap.id, "compromise", () => true)).ok, true);
          draft = await until("the older application produces the actual next unsigned review", async () => {
            const current = (await readCurrent()).documentRevision;
            if (current?.status === "awaiting-approval" && current.id !== approved.documentRevision?.id) return current;
          }, scenario.model.errors);
          assert.deepEqual(draft.original, preUpgrade.audit.basis.standard);
          assert.ok(draft.candidate && draft.reviewDigest);
          const { stepId, entry, attempt, task } = preUpgrade.scope.origin;
          assert.deepEqual(draft.origin, { stepId, entry, attempt, taskId: task.taskId });
          assert.equal(await exists(path.join(f.root, draft.candidate.path)), false);
          assert.ok(secondCompromise()?.event.input.kind === "blocked-scope-decided");
        }
        const priorDapr = await daprdListener(f);
        assert.ok(priorDapr);
        const restored = await reopen(() => { receiptReuseCandidate = true; });
        assert.notEqual(restored.pid, priorDapr.pid);
        store = await handle.durable.store();
        let withdrawal: { revisionId: string; factKey: string; decisionCard: string } | undefined;
        if (draft?.candidate) {
          const pendingCard = await cardOf("document-revision");
          const oldReview = unwrap(await store.readDocumentRevisionReview(originalBlock.ref, draft.id));
          assert.equal(pendingCard.id, oldReview.requestId);
          assert.equal(oldReview.digest, draft.reviewDigest);
          assert.deepEqual(oldReview.withdrawDraft, { candidateSha256: draft.candidate.sha256, standardSha256: draft.original?.sha256 });
          assert.ok(pendingCard.request.kind === "choice" && pendingCard.request.options.some(option => option.id === withdrawRevisionOption));
          assert.ok(pendingCard.request.options.some(option => option.id === "reject-document-revision"));
          const retainedDraft = originalExecutionBytes(draft.candidate.sha256);
          assert.ok(retainedDraft instanceof Uint8Array);
          assert.match(Buffer.from(retainedDraft).toString("utf8"), new RegExp(withdrawalDraftNote));
          assert.equal(sha256(Buffer.from(retainedDraft)), draft.candidate.sha256);
          const draftKey = `document-revision:${draft.id}:awaiting-approval`;
          const draftFact = () => (sqliteSnapshot(f, instanceId).fact ?? []).find(row => row.business_key === draftKey);
          const oldDraftFact = draftFact();
          assert.equal(oldDraftFact?.state, "consumed");
          const oldCompromise = secondCompromise();
          assert.ok(oldCompromise?.event.input.kind === "blocked-scope-decided");
          assert.equal(oldCompromise.event.input.decision.option, "compromise");
          const originalDraftAck = () => store.listEffects(originalBlock.ref, "model-send").find(row => row.intent.key === `model:${draft.task.taskId}`);
          const draftAck = originalDraftAck();
          assert.equal(draftAck?.state, "succeeded");
          assert.equal((await handle.respond(pendingCard.id, withdrawRevisionOption, () => false)).ok, false);
          assert.equal((await requestReceiptReuse(true)).ok, false);
          assert.equal((await readCurrent()).documentRevision?.status, "awaiting-approval");
          store.reconcile = async () => {};
          const requests = await Promise.all([
            handle.respond(pendingCard.id, withdrawRevisionOption, () => true),
            handle.respond(pendingCard.id, withdrawRevisionOption, () => true),
          ]);
          assert.ok(requests.some(result => result.ok), JSON.stringify(requests));
          const marks = () => (sqliteSnapshot(f, instanceId).fact ?? []).filter(row =>
            ["withdrawing", "withdrawn"].some(state => row.business_key === `document-revision:${draft.id}:${state}`));
          const preparing = (await readCurrent()).documentRevision;
          assert.equal(preparing?.id, draft.id);
          assert.equal(preparing?.status, "withdrawing");
          assert.ok(preparing.withdrawal);
          assert.deepEqual([preparing.withdrawal.requestId, preparing.withdrawal.generation, preparing.withdrawal.digest, preparing.withdrawal.authority],
            [pendingCard.id, oldReview.generation, oldReview.digest, "customer"]);
          assert.deepEqual([preparing.withdrawal.candidate, preparing.withdrawal.standard], [draft.candidate, preUpgrade.audit.basis.standard]);
          assert.deepEqual([preparing.withdrawal.candidateOid, preparing.withdrawal.branch, preparing.withdrawal.scopeRequestId, preparing.withdrawal.executionId],
            [preUpgrade.audit.basis.candidateOid, preUpgrade.audit.basis.branch, preUpgrade.scope.binding.requestId, recovery.checkpoint.executionId]);
          assert.deepEqual(marks().map(row => [row.business_key, row.state]), [[`document-revision:${draft.id}:withdrawing`, "pending"]]);
          assert.equal((await requestReceiptReuse(true)).ok, false);
          assert.equal((await handle.respond(pendingCard.id, "approve-document-revision", () => true)).ok, false);
          const afterWithdrawalRestart = await reopen();
          assert.notEqual(afterWithdrawalRestart.pid, restored.pid);
          store = await handle.durable.store();
          const retired = await until("the original native Dapr execution consumes the withdrawal and retires only its scope", async () => {
            const current = await readCurrent();
            const applied = marks();
            if (current.documentRevision?.status === "withdrawn" && applied.length === 2 && applied.every(row => row.state === "consumed")) {
              return { revision: current.documentRevision, scope: current.blockedRouting, applied };
            }
          }, scenario.model.errors);
          assert.equal(retired.revision.id, draft.id);
          assert.deepEqual(retired.revision.candidate, draft.candidate);
          assert.deepEqual(retired.revision.original, draft.original);
          assert.equal(retired.revision.approval, undefined);
          assert.deepEqual(retired.revision.withdrawal, preparing.withdrawal);
          assert.deepEqual(retired.revision.origin, draft.origin);
          assert.equal(retired.scope?.retiredRevisionId, draft.id);
          assert.deepEqual(secondCompromise()?.event, oldCompromise.event);
          assert.deepEqual(originalDraftAck(), draftAck);
          assert.deepEqual(draftFact(), oldDraftFact);
          assert.deepEqual(originalExecutionBytes(draft.candidate.sha256), retainedDraft);
          assert.equal(await exists(path.join(f.root, draft.candidate.path)), false);
          assert.deepEqual(signedApprovalFact(), priorSignedApproval);
          assert.equal((await handle.respond(pendingCard.id, "approve-document-revision", () => true)).ok, false);
          await handle.respond(pendingCard.id, withdrawRevisionOption, () => true);
          assert.deepEqual(marks(), retired.applied);
          withdrawal = { revisionId: draft.id, factKey: `document-revision:${draft.id}:withdrawn`, decisionCard: pendingCard.id };
          log("wv6-native-approved-main-window-withdrawal-survives-restart", { withdrawal, oldReview, requests, preparing, retired,
            priorSignedApproval, restored, afterWithdrawalRestart });
        }
        const eligible = await until("a current formal collector report stands on the truly approved revision", async () => {
          const current = await readCurrent();
          const review = current.evidenceCollectionReverification;
          const settledRevision = withdrawal ? current.documentRevision?.status === "withdrawn" && current.documentRevision.id === withdrawal.revisionId
            : current.documentRevision?.status === "resumed";
          if (review?.state === "eligible" && current.evidenceAudit && settledRevision) return { review, current, audit: current.evidenceAudit };
        }, scenario.model.errors);
        const approval = approved.documentRevision.approval;
        if (!withdrawal) assert.deepEqual(eligible.current.documentRevision?.approval, approval);
        assert.equal(eligible.review.basis.candidateOid, priorGit.candidate);
        assert.equal(eligible.review.basis.standard.sha256, approved.documentRevision.candidate?.sha256);
        assert.notEqual(eligible.review.basis.standard.sha256, original.order.basis.standard.sha256);
        assert.notEqual(eligible.review.task.taskId, original.order.task.taskId);
        assert.equal(eligible.review.task.roleId, DEFAULT_EVIDENCE_COLLECTOR);
        assert.deepEqual(eligible.review.task, preUpgrade.task);
        assert.equal(eligible.review.reportKey, preUpgrade.registered.reportKey);
        assert.ok(eligible.audit.missing.some(item => item.requirementId === "AC-2"));
        const currentSignedPath = path.join(f.root, eligible.review.basis.standard.path);
        const currentSigned = await readFile(currentSignedPath);
        assert.equal(sha256(currentSigned), eligible.review.basis.standard.sha256);
        const reviewedReceipts = () => store.listCapabilityEvents(originalBlock.ref).filter(row =>
          row.event.input.kind === "evidence-collection-revalidated");
        const implementationTasks = async () => (await readTaskState(f.root)).events.filter(event =>
          event.kind === "task.created" && event.stage === "A11" && event.to === "worker");
        const previousImplementation = await implementationTasks();
        assert.deepEqual(reviewedReceipts(), []);
        assert.equal((await requestReceiptReuse(false)).ok, false);
        assert.equal((await requestReceiptReuse(true, path.join(f.directory, "unselected-receipt-reuse"))).ok, false);
        for (const stale of [
          { ...eligible.review, basis: original.order.basis },
          { ...eligible.review, task: original.order.task },
          { ...eligible.review, reportKey: `unsourced:${eligible.review.reportKey}` },
        ]) assert.equal((await store.reverifyEvidenceCollection(originalBlock.ref, stale, () => true)).ok, false);
        assert.deepEqual(reviewedReceipts(), []);
        const formal = store.listCapabilityEvents(originalBlock.ref).find(row => row.event.key === eligible.review.reportKey);
        assert.ok(formal?.event.input.kind === "task-report");
        assert.deepEqual(formal.event.input.task, eligible.review.task);
        const duplicate = await Promise.all([requestReceiptReuse(true), requestReceiptReuse(true)]);
        assert.ok(duplicate.some(result => result.ok), JSON.stringify(duplicate));
        const revalidated = await until("the released receipt review is actually recorded only once", async () => {
          const current = await readCurrent();
          const rows = reviewedReceipts();
          if (current.evidenceCollectionReverification?.state === "recorded" && current.evidenceAudit
            && rows.length === 1 && rows[0]?.receipt.state === "consumed") return { current, audit: current.evidenceAudit, record: rows[0] };
        }, scenario.model.errors);
        assert.equal(revalidated.current.evidenceCollectionReverification?.key, eligible.review.key);
        assert.deepEqual([revalidated.current.stepId, revalidated.current.attempt], [eligible.current.stepId, eligible.current.attempt]);
        assert.equal(revalidated.record.event.input.kind, "evidence-collection-revalidated");
        assert.equal(revalidated.record.event.input.reportKey, eligible.review.reportKey);
        assert.deepEqual(revalidated.record.event.input.task, eligible.review.task);
        const accepted = revalidated.audit.records.filter(row => row.requirementId === "AC-2" && row.source === "task-command");
        assert.equal(accepted.length, 1);
        assert.equal(accepted[0]!.case, approvedThresholdCase);
        for (const row of accepted) {
          const originalReceipt = priorReceipts.find(receipt => receipt.key === row.sourceId);
          assert.ok(originalReceipt && row.reusedCollection && row.commandReceipt);
          assert.deepEqual(row.sourceTask, original.order.task);
          assert.deepEqual(row.commandReceipt.receipt, originalReceipt.receipt);
          assert.deepEqual(row.commandReceipt.argv, originalReceipt.argv);
          assert.equal(row.commandReceipt.executionGeneration, original.order.basis.generation);
          assert.deepEqual(row.commandReceipt.executionStandard, original.order.basis.standard);
        }
        assert.deepEqual([...new Set(revalidated.audit.missing.map(item => item.requirementId))].sort(), expectedReuseGaps);
        assert.equal(revalidated.audit.state, "blocked");
        const noticeRef = `workflow-exception:${instanceId}:${revalidated.current.stepId}:${revalidated.current.attempt}:evidence-reverified:${eligible.review.key}`;
        const notice = await until("the actual Chief role activity stream records the remaining gaps", async () => {
          const result = await readRoleLog(f.root, { roleId: "chief", matchNoticeRef: noticeRef, limit: 10 });
          if (result.ok && result.entries.length > 0) return result.entries;
        }, scenario.model.errors);
        assert.equal(notice.length, 1);
        assert.equal(notice[0]!.kind, "workflow.notice");
        for (const term of ["AC-2", ...expectedReuseGaps]) {
          assert.ok(notice[0]!.summary.includes(term), term);
        }
        const detailRefs = Array.from({ length: revalidated.audit.missing.length + 1 }, (_, index) =>
          `evidence-reverified-detail:${eligible.review.key}:${index}`);
        const chiefDetails = () => Promise.all(detailRefs.map(matchNoticeRef => readRoleLog(f.root, { roleId: "chief", matchNoticeRef, limit: 10 })));
        const details = await until("the Chief has actual durable rows for each missing item and the reused execution", async () => {
          const logs = await chiefDetails();
          if (logs.every(log => log.ok && log.entries.length === 1)) return logs.map(log => log.entries[0]!);
        }, scenario.model.errors);
        for (const [index, missing] of revalidated.audit.missing.entries()) {
          assert.equal(details[index]!.kind, "workflow.notice");
          assert.ok(details[index]!.summary.startsWith(`${missing.requirementId} `));
          assert.ok(details[index]!.summary.includes(missing.reason));
        }
        const executionDetail = details.at(-1)!;
        assert.equal(executionDetail.kind, "workflow.notice");
        assert.ok(executionDetail.summary.includes(`${accepted[0]!.commandReceipt!.argv.join(" ")}，退出 0`));
        const gap = await until("the remaining gaps stay on the actual workflow decision card", async () => {
          const current = await readCurrent();
          const scope = current.blockedRouting;
          const card = scope && handle.cards.get(`${scope.binding.requestId}:evidence-reverified:${eligible.review.key}`);
          if (scope && card?.request.cardKind === "workflow-blocked-scope" && card.request.kind === "choice") {
            return { scope, cardId: card.id, options: card.request.options, preview: card.request.preview ?? "" };
          }
        }, scenario.model.errors);
        assert.notEqual(gap.scope.binding.requestId, preUpgrade.scope.binding.requestId);
        assert.notEqual(gap.scope.binding.requestId, disposition.card.id);
        assert.equal(gap.scope.decision, undefined);
        assert.ok(gap.options.length > 0);
        for (const term of [priorGit.candidate, eligible.review.basis.standard.sha256, ...expectedReuseGaps, ...accepted.map(row => row.sourceId)]) {
          assert.ok(gap.preview.includes(term), term);
        }
        const afterReport = await reopen();
        assert.notEqual(afterReport.pid, restored.pid);
        store = await handle.durable.store();
        await Promise.all([requestReceiptReuse(true), handle.observeNow(instanceId)]);
        assert.deepEqual(reviewedReceipts(), [revalidated.record]);
        assert.deepEqual((await readCurrent()).evidenceAudit?.records, revalidated.audit.records);
        assert.deepEqual((await readRoleLog(f.root, { roleId: "chief", matchNoticeRef: noticeRef, limit: 10 })).entries, notice);
        assert.deepEqual((await chiefDetails()).flatMap(result => result.entries), details);
        assert.deepEqual((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")), priorExecutionRows);
        for (const receipt of priorReceipts) {
          const evidence = originalExecutionBytes(receipt.sha256);
          assert.ok(evidence instanceof Uint8Array);
          assert.equal(sha256(Buffer.from(evidence)), receipt.sha256);
        }
        assert.equal(approvals.length, approvedExecutions);
        assert.deepEqual(await implementationTasks(), previousImplementation);
        const finalRevision = (await readCurrent()).documentRevision;
        assert.equal(finalRevision?.id, withdrawal?.revisionId ?? approved.documentRevision.id);
        assert.equal(finalRevision?.status, withdrawal ? "withdrawn" : "resumed");
        assert.deepEqual(finalRevision?.approval, withdrawal ? undefined : approval);
        if (withdrawal) assert.deepEqual(signedApprovalFact(), priorSignedApproval);
        assert.deepEqual(historicalCompromise()?.event, priorCompromise.event);
        assert.deepEqual(await readFile(currentSignedPath), currentSigned);
        assert.deepEqual(await readFile(path.join(f.root, original.order.basis.standard.path)), originalStandard);
        assert.deepEqual(await r16GitSnapshot(f.root), priorGit);
        assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
        log("rrv-native-approved-unchanged-case-and-remaining-gaps-after-restart", { eligible: eligible.review, duplicate, record: revalidated.record,
          originalReceipts: priorReceipts, accepted, missing: revalidated.audit.missing, notice, details, card: gap.cardId,
          priorScope: preUpgrade.scope.binding.requestId, priorCompromise: priorCompromise.event.key, withdrawal, pids: [priorDapr.pid, restored.pid, afterReport.pid] });
        if (preserveRoute) {
          assert.deepEqual(gap.scope.evidenceRoute, { roleId: DEFAULT_EVIDENCE_COLLECTOR, artifacts: [preservedRouteArtifact],
            fromGeneration: revalidated.audit.basis.generation });
          const routeCard = await until("the actual route card is re-presented after reopening", async () => handle.cards.get(gap.cardId), scenario.model.errors);
          assert.ok(routeCard.request.kind === "choice" && routeCard.request.options.some(option => option.id === "route"));
          assert.equal((await handle.respond(routeCard.id, "route", () => false)).ok, false);
          const selected = await Promise.all([handle.respond(routeCard.id, "route", () => true), handle.respond(routeCard.id, "route", () => true)]);
          assert.ok(selected.some(result => result.ok), JSON.stringify(selected));
          const routedKey = `blocked-scope-resumed:${gap.scope.binding.requestId}`;
          const routeRows = () => store.listCapabilityEvents(originalBlock.ref).filter(row => row.event.key === routedKey);
          const readRoutedAudit = async () => {
            const current = await readCurrent();
            const audit = current.evidenceAudit;
            const rows = routeRows();
            if (audit?.route?.requestId === gap.scope.binding.requestId && rows.length === 1 && rows[0]?.receipt.state === "consumed") {
              return { current, audit, receipt: rows[0] };
            }
          };
          const routed = await until("the true Dapr route is consumed with its next collector still undispatched", readRoutedAudit, scenario.model.errors);
          const verifyHeldRoute = (current: typeof routed) => {
            assert.deepEqual([current.current.ref, current.current.stepId, current.current.attempt],
              [revalidated.current.ref, revalidated.current.stepId, revalidated.current.attempt]);
            assert.equal(current.audit.collector, undefined);
            assert.equal(current.audit.basis.generation, revalidated.audit.basis.generation + 1);
            assert.deepEqual({ ...current.audit.basis, generation: revalidated.audit.basis.generation }, revalidated.audit.basis);
            assert.deepEqual(current.audit.route?.artifacts, [preservedRouteArtifact]);
            const canonical = (rows: typeof current.audit.records) => rows.map(row => ({ ...row,
              ...(row.commandReceipt ? { commandReceipt: { ...row.commandReceipt, generation: revalidated.audit.basis.generation } } : {}),
            })).sort((left, right) => left.id.localeCompare(right.id));
            assert.deepEqual(canonical(current.audit.records), canonical(revalidated.audit.records));
            assert.deepEqual(current.audit.missing, revalidated.audit.missing);
          };
          verifyHeldRoute(routed);
          const afterRouteRestart = await reopen();
          assert.notEqual(afterRouteRestart.pid, afterReport.pid);
          store = await handle.durable.store();
          const restoredRoute = await until("the same consumed route and prior audit rows survive native restart", readRoutedAudit, scenario.model.errors);
          verifyHeldRoute(restoredRoute);
          assert.deepEqual(restoredRoute.receipt, routed.receipt);
          assert.equal((await handle.respond(routeCard.id, "stop", () => true)).ok, false);
          holdPreservedRoute = false;
          await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
          const combined = await until("the original collector formally registers the one newly supplied file", async () => {
            const current = await readCurrent();
            const audit = current.evidenceAudit;
            if (!audit?.collector || audit.collector.taskId === preUpgrade.task.taskId) return;
            const events = store.listCapabilityEvents(originalBlock.ref);
            const rows = events.filter(row => row.event.input.kind === "evidence-collection-recorded"
              && row.event.input.task.taskId === audit.collector?.taskId);
            const dispatches = events.filter(row => row.event.input.kind === "evidence-collection-dispatched"
              && row.event.input.workOrder.task.taskId === audit.collector?.taskId);
            if (rows.length === 1 && rows[0]?.receipt.state === "consumed" && dispatches.length === 1 && dispatches[0]?.receipt.state === "consumed") {
              return { current, audit, registration: rows[0], dispatch: dispatches[0] };
            }
          }, scenario.model.errors);
          assert.equal(combined.registration.event.input.kind, "evidence-collection-recorded");
          assert.equal(combined.dispatch.event.input.kind, "evidence-collection-dispatched");
          assert.equal(combined.audit.collector?.roleId, DEFAULT_EVIDENCE_COLLECTOR);
          assert.equal(combined.audit.collector?.parentTaskId, preUpgrade.task.parentTaskId);
          assert.equal(combined.audit.basis.generation, routed.audit.basis.generation + 1);
          assert.deepEqual({ ...combined.audit.basis, generation: revalidated.audit.basis.generation }, revalidated.audit.basis);
          assert.equal(combined.audit.records.length, revalidated.audit.records.length + 1);
          const retained = (row: typeof combined.audit.records[number]) => [row.requirementId, row.source, row.sourceId, row.artifact,
            row.case, row.behavior, row.sourceTask, row.collectionTask, row.collectionReport, row.reusedCollection,
            row.commandReceipt && { ...row.commandReceipt, generation: revalidated.audit.basis.generation }];
          for (const before of revalidated.audit.records) {
            const rows = combined.audit.records.filter(row => row.requirementId === before.requirementId && row.sourceId === before.sourceId);
            assert.deepEqual(rows.map(retained), [retained(before)]);
          }
          const newProof = combined.audit.records.find(row => row.requirementId === preservedRouteArtifact.requirementId);
          assert.equal(newProof?.source, "candidate-file");
          const gitBlob = execFileSync("git", ["-C", f.root, "show", `${priorGit.candidate}:${preservedRouteArtifact.path}`], { windowsHide: true });
          assert.deepEqual(newProof?.artifact, { path: preservedRouteArtifact.path, sha256: sha256(gitBlob) });
          const formalHistory = await handle.desktop.getSessionHistory({ ...selector, roleId: DEFAULT_EVIDENCE_COLLECTOR, runtime: modelRuntime });
          const newReports = formalHistory.reports?.filter(report => report.taskId === combined.audit.collector?.taskId && report.origin === "submitted-report") ?? [];
          assert.equal(newReports.length, 1);
          assert.equal(newReports[0]!.summary.text, preservedRouteReport);
          assert.deepEqual(newReports[0]!.evidence.map(item => item.text), [JSON.stringify(preservedRouteArtifact)]);
          assert.deepEqual(combined.audit.missing.map(item => item.requirementId).sort(), [...evidenceDispositionMissingIds]);
          const residual = await until("the original Chief receives the fresh remaining-gap card", async () => {
            const current = await readCurrent();
            const scope = current.blockedRouting;
            if (!scope || scope.binding.requestId === gap.scope.binding.requestId || scope.evidenceRoute) return;
            const card = [...handle.cards.values()].find(item => item.id.startsWith(scope.binding.requestId) && item.request.cardKind === "workflow-blocked-scope");
            const ref = `workflow-exception:${instanceId}:${current.stepId}:${current.attempt}:${scope.binding.requestId}`;
            const chief = await readRoleLog(f.root, { roleId: "chief", matchNoticeRef: ref, limit: 10 });
            if (card && chief.ok && chief.entries.length === 1) return { card, chief: chief.entries[0]! };
          }, scenario.model.errors);
          for (const id of evidenceDispositionMissingIds) assert.ok(residual.card.request.preview?.includes(id), id);
          assert.ok(!residual.chief.summary.includes(preservedRouteArtifact.requirementId));
          assert.equal(routeRows().length, 1);
          assert.deepEqual(reviewedReceipts(), [revalidated.record]);
          assert.deepEqual((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")), priorExecutionRows);
          assert.deepEqual(await implementationTasks(), previousImplementation);
          assert.equal(approvals.length, approvedExecutions);
          assert.deepEqual(await r16GitSnapshot(f.root), priorGit);
          assert.equal((await readTaskState(f.root)).events.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
          log("pre-native-route-keeps-reverified-evidence-through-restart-and-new-report", { before: revalidated.audit,
            routed: routed.audit, restored: restoredRoute.audit, combined: combined.audit, residual, selected, newReports,
            consumedKeys: [combined.dispatch.event.key, combined.registration.event.key], pids: [afterReport.pid, afterRouteRestart.pid] });
        }
        return;
      }
      if (formalEvidenceRecovery) {
        const originalDelivery = await until("the new evidence work order is acknowledged while its original collector stays live", async () => {
          const current = await readCurrent();
          const eligible = current.evidenceFormalRecovery;
          const oldTurn = scenario.formalOriginalTurns[0];
          if (eligible?.state === "eligible" && oldTurn?.turnId === eligible.originalTurnId) return eligible;
        }, scenario.model.errors);
        assert.equal(originalDelivery.task.roleId, DEFAULT_EVIDENCE_COLLECTOR);
        assert.notEqual(originalDelivery.task.taskId, original.order.task.taskId);
        assert.deepEqual([...originalDelivery.priorExecutionKeys].sort(), [...original.receiptIds].sort());
        assert.equal(originalDelivery.basis.candidateOid, priorGit.candidate);
        assert.equal(originalDelivery.basis.standard.sha256, approved.documentRevision.candidate?.sha256);
        const chief = { projectRoot: f.root, roleId: "chief", runtime: modelRuntime } as const;
        const request = { text: "/恢复中断回交", target: chief };
        const send = (fromMain: boolean) => handle.desktop.sendSession(request, () => fromMain);
        const recoveryFact = "evidence-formal-recovery-granted:" + originalDelivery.key;
        const recoveryModel = evidenceFormalRecoveryModelKey(originalDelivery.key);
        const recoveryRows = () => sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === recoveryFact);
        const modelRows = () => store.listEffects(originalBlock.ref, "model-send").filter(row => row.intent.key === recoveryModel);
        const getOldAck = () => store.listEffects(originalBlock.ref, "model-send").find(row => row.intent.key === originalDelivery.originalEffectKey);
        const oldAck = getOldAck();
        assert.equal(oldAck?.state, "succeeded");
        assert.equal(oldAck?.result?.result?.turnId, originalDelivery.originalTurnId);
        const beforeRevisionRecovery = await r16GitSnapshot(f.root);
        assert.equal((await send(false)).ok, false);
        const busy = await send(true);
        assert.equal(busy.ok, false);
        assert.match(busy.ok ? "" : busy.error ?? "", /仍有实际角色回合|运行/);
        assert.deepEqual(recoveryRows(), []);
        assert.deepEqual(modelRows(), []);
        assert.equal((await handle.desktop.abortSession({ ...chief, roleId: DEFAULT_EVIDENCE_COLLECTOR })).ok, true);
        const beforeAbortRestart = await daprdListener(f);
        assert.ok(beforeAbortRestart);
        const afterAbortRestart = await reopen();
        assert.notEqual(afterAbortRestart.pid, beforeAbortRestart.pid);
        store = await handle.durable.store();
        const restored = await until("the exact interrupted work order remains eligible after native restart", async () => {
          const current = await readCurrent();
          if (current.evidenceFormalRecovery?.state === "eligible") return current.evidenceFormalRecovery;
        }, scenario.model.errors);
        assert.deepEqual(restored, originalDelivery);
        assert.deepEqual(getOldAck(), oldAck);
        const oldHistory = await handle.desktop.getSessionHistory({ ...selector, roleId: DEFAULT_EVIDENCE_COLLECTOR, runtime: modelRuntime });
        assert.ok(!oldHistory.reports?.some(report => report.origin === "submitted-report" && report.taskId === restored.task.taskId
          && report.source.turnId === restored.originalTurnId));
        const concurrent = await Promise.all([send(true), send(true)]);
        assert.ok(concurrent.some(result => result.ok), JSON.stringify(concurrent));
        const granted = await until("the actual explicit request records one current formal recovery grant", async () => {
          const current = await readCurrent();
          if (current.evidenceFormalRecovery?.state === "granted" && recoveryRows()?.length === 1) return current.evidenceFormalRecovery;
        }, scenario.model.errors);
        assert.equal(granted.key, restored.key);
        assert.deepEqual(modelRows(), []);
        assert.deepEqual(scenario.formalRecoveryTurns, []);
        const beforeDeliveryRestart = await daprdListener(f);
        assert.ok(beforeDeliveryRestart);
        const afterDeliveryRestart = await reopen(() => { holdFormalRecovery = false; });
        assert.notEqual(afterDeliveryRestart.pid, beforeDeliveryRestart.pid);
        store = await handle.durable.store();
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        const recorded = await until("one formal report from the original owner is durably registered", async () => {
          const events = store.listCapabilityEvents(originalBlock.ref);
          const reports = events.filter(row => row.event.input.kind === "task-report" && row.event.input.task.taskId === restored.task.taskId);
          const collection = events.find(row => row.event.input.kind === "evidence-collection-recorded"
            && row.event.input.task.taskId === restored.task.taskId);
          if (reports.length && collection?.receipt.state === "consumed") return { reports, collection };
        }, scenario.model.errors);
        assert.equal(recorded.reports.length, 1);
        assert.equal(recorded.reports[0]!.event.input.kind, "task-report");
        assert.equal(recorded.reports[0]!.event.input.evidenceHandbackKey, restored.key);
        assert.equal(recorded.collection.event.input.kind, "evidence-collection-recorded");
        assert.equal(recorded.collection.event.input.reportKey, recorded.reports[0]!.event.key);
        assert.equal(modelRows().length, 1);
        const [newAck] = modelRows();
        assert.equal(newAck?.state, "succeeded");
        assert.equal(newAck?.intent.expected?.evidenceFormalRecoveryKey, restored.key);
        assert.deepEqual(newAck?.intent.task, restored.task);
        assert.deepEqual(scenario.formalRecoveryTurns, [recorded.reports[0]!.event.source.originId]);
        assert.equal(newAck?.result?.result?.turnId, scenario.formalRecoveryTurns[0]);
        assert.notEqual(newAck?.result?.result?.turnId, restored.originalTurnId);
        const history = await handle.desktop.getSessionHistory({ ...selector, roleId: DEFAULT_EVIDENCE_COLLECTOR, runtime: modelRuntime });
        const reports = history.reports?.filter(report => report.taskId === restored.task.taskId && report.origin === "submitted-report") ?? [];
        assert.equal(reports.length, 1);
        assert.equal(reports[0]!.source.turnId, scenario.formalRecoveryTurns[0]);
        assert.equal(reports[0]!.summary.text, formalEvidenceRecoverySummary);
        const afterReportRestart = await reopen();
        assert.notEqual(afterReportRestart.pid, afterDeliveryRestart.pid);
        store = await handle.durable.store();
        await Promise.all([send(true), handle.observeNow(instanceId)]);
        assert.equal(recoveryRows()?.length, 1);
        assert.deepEqual(modelRows(), [newAck]);
        assert.deepEqual(getOldAck(), oldAck);
        const afterEvents = store.listCapabilityEvents(originalBlock.ref);
        assert.equal(afterEvents.filter(row => row.event.input.kind === "task-report" && row.event.input.task.taskId === restored.task.taskId).length, 1);
        assert.equal(afterEvents.find(row => row.event.key === recorded.collection.event.key)?.receipt.state, "consumed");
        const afterFacts = preservedFacts();
        const oldBlockKey = "evidence-audit-blocked:" + originalBlock.blockedRouting.evidenceAuditKey;
        const priorBlockState = oldFacts.find(row => row.business_key === oldBlockKey)?.state;
        const settledBlockState = afterFacts?.find(row => row.business_key === oldBlockKey)?.state;
        assert.ok(priorBlockState === settledBlockState || priorBlockState === "pending" && settledBlockState === "consumed");
        const recoveryEvidence = (rows: typeof oldFacts | undefined) => rows?.map(row => {
          if (row.business_key !== oldBlockKey) return row;
          const data = JSON.parse(String(row.data)) as { fact: unknown };
          // The old card may settle after the authorized new standard arrives. Its event remains the same.
          return { id: row.id, instance_id: row.instance_id, business_key: row.business_key, fact: data.fact };
        });
        assert.deepEqual(recoveryEvidence(afterFacts), recoveryEvidence(oldFacts));
        assert.equal(approvals.length, approvedExecutions);
        assert.equal((sqliteSnapshot(f, instanceId).fact ?? []).filter(row => String(row.business_key).startsWith("evidence-execution:")).length, 4);
        assert.deepEqual(await r16GitSnapshot(f.root), beforeRevisionRecovery);
        assert.deepEqual(scenario.formalRecoveryTurns, [reports[0]!.source.turnId]);
        log("afr-ack-preserved-main-frame-restart-and-one-formal-recovery", { restored, busy, oldAck, newAck, recorded, concurrent,
          beforeAbortRestart, afterAbortRestart, beforeDeliveryRestart, afterDeliveryRestart, afterReportRestart });
      }
      return;
    }
    const advanced = await until("the same candidate returns formally through Operations and opens A12b", async () => {
      const view = await handle.durable.find(f.root, instanceId);
      if (view?.action === "independent-assessment") return view;
    }, scenario.model.errors);
    assert.equal(scenario.r17RetestTurns.length, isolatedRetest ? 2 : 1);
    const [oldReceipt, newReceipt, unexpected] = receipts();
    assert.equal(unexpected, undefined);
    assert.deepEqual(oldReceipt, scenario.r17InitialTest.receipts[0]);
    assert.deepEqual(newReceipt?.argv, r15SelfTestArgv);
    assert.equal(newReceipt?.candidateOid, initialGit.candidate);
    assert.equal(newReceipt?.turnId, scenario.r17RetestTurns.at(-1));
    assert.notEqual(newReceipt?.turnId, oldReceipt?.turnId);
    assert.equal(newReceipt?.writeAuditPassed, true);
    assert.ok(newReceipt?.retest?.auditDigest.match(/^[a-f0-9]{64}$/));
    assert.equal(newReceipt?.retest?.standardSha256, sha256(await readFile(path.join(f.root, paths.criteria))));
    assert.deepEqual(await r16GitSnapshot(f.root), initialGit);
    assert.equal(gitAddEffects(f, instanceId, initial.childId).length, 1);
    const ledger = sqliteSnapshot(f, instanceId);
    assert.equal(ledger.effect?.filter(row => {
      const effect = JSON.parse(String(row.data));
      return row.state === "succeeded" && effect.intent?.kind === "task-commit" && effect.intent.task?.taskId === initial.childId;
    }).length, 1);
    assert.deepEqual((await r16RawClosures(f.root, initial.childId)).map(row => row.outcome), ["accepted"]);
    const roles = await readTaskState(f.root);
    const worker = roles.records.get(initial.childId);
    assert.ok(worker?.reports.some(row => row.turnId === oldReceipt?.turnId && row.status === "done"));
    assert.ok(worker?.reports.some(row => row.turnId === newReceipt?.turnId && row.status === "done"));
    assert.equal([...roles.records.values()].filter(row => row.created?.stage === "A11" && row.created.to === "worker").length, 1);
    const workerTask = advanced.pendingTasks?.find(row => row.taskId === initial.childId);
    assert.equal(workerTask?.task.executionAttempt, oldReceipt?.task.executionAttempt);
    assert.equal(workerTask?.task.executionAttempt, newReceipt?.task.executionAttempt);
    log("r17-same-owner-candidate-and-operations-accepted", { initial, initialTest: scenario.r17InitialTest, worker, oldReceipt, newReceipt,
      approvals, advanced, ledger });
    if (commandlessEvidence) {
      const plan = advanced.verificationPlan;
      assert.ok(plan);
      const originalStandard = await readFile(path.join(f.root, plan.standard.path));
      assert.equal(sha256(originalStandard), plan.standard.sha256);
      assert.equal(plan.requirements.some(requirement => requirement.command !== undefined), false);
      const verified = await until("A12b consumes actual commandless case evidence and accepts its formal assessment", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        const assessment = view?.pendingTasks?.find(task => task.capability === "independent-assessment" && task.state === "accepted");
        if (view?.evidenceAudit && assessment) return { view, assessment, audit: view.evidenceAudit };
      }, scenario.model.errors);
      const receipt = verified.audit.records.find(record => record.requirementId === "AC-2" && record.source === "task-command");
      assert.ok(receipt?.commandReceipt);
      assert.equal(receipt.sourceTask?.roleId, DEFAULT_EVIDENCE_COLLECTOR);
      assert.equal(receipt.commandReceipt.candidateOid, initialGit.candidate);
      assert.equal(receipt.commandReceipt.exitCode, 0);
      assert.deepEqual(receipt.commandReceipt.argv, r15SelfTestArgv);
      const actual = store.getEvidence(verified.view.ref, receipt.commandReceipt.receipt) as ImplementationSelfTestObservation | undefined;
      assert.ok(actual?.output?.stdout.includes(approvedThresholdCase));
      assert.equal(verified.audit.basis.standard.sha256, plan.standard.sha256);
      assert.deepEqual(await readFile(path.join(f.root, plan.standard.path)), originalStandard);
      assert.equal(git(f.root, "rev-parse", "HEAD"), initialGit.candidate);
      if (rejected) {
        const original = scenario.originalCollection;
        assert.ok(original);
        assert.equal(scenario.collectionRepairTurns.length, 1);
        const repairTurn = scenario.collectionRepairTurns[0]!;
        const handbackKey = recovery?.checkpoint.handback.key ?? rejected.key;
        assert.deepEqual(receipt.collectionHandback, { key: handbackKey, originalReport: rejected.originalReport,
          originalTurnId: original.turnId, reportTurnId: repairTurn });
        assert.ok(original.receiptIds.includes(receipt.sourceId));
        assert.equal(approvals.filter(row => row.role === DEFAULT_EVIDENCE_COLLECTOR).length, original.receiptIds.length);
        const executionKey = evidenceHandbackModelKey(rejected.task.taskId, rejected.basis.generation, recovery?.checkpoint.key);
        const binding = () => {
          const events = store.listCapabilityEvents(verified.view.ref);
          const sends = store.listEffects(verified.view.ref, "model-send").filter(row =>
            row.intent.key === executionKey);
          const executions = events.filter(row => row.event.input.kind === "evidence-execution-recorded"
            && row.event.input.task.taskId === rejected.task.taskId);
          const collections = events.filter(row => row.event.input.kind === "evidence-collection-recorded"
            && row.event.input.task.taskId === rejected.task.taskId);
          const reports = events.filter(row => row.event.input.kind === "task-report" && row.event.input.evidenceHandbackKey === handbackKey
            && row.event.source.originId === repairTurn);
          const diagnostics = events.filter(row => row.event.input.kind === "evidence-collection-handback-rejected"
            && row.event.input.handback.key === rejected.key);
          return { sends, executions, collections, reports, diagnostics };
        };
        const completed = binding();
        assert.deepEqual(completed.sends.map(row => [row.state, row.result?.result?.turnId, row.intent.expected?.evidenceHandbackKey]),
          [["succeeded", repairTurn, handbackKey]]);
        assert.deepEqual(completed.sends[0]?.intent.task, original.order.task);
        assert.deepEqual(completed.executions.map(row => row.event.key).sort(), [...original.receiptIds].sort());
        assert.equal(completed.collections.length, 1);
        assert.equal(completed.reports.length, 1);
        assert.equal(completed.reports[0]?.event.source.originId, repairTurn);
        assert.equal(completed.diagnostics.length, 1);
        const commit = verified.audit.records.find(record => record.requirementId === "AC-14");
        assert.ok(commit);
        assert.equal(commit.source, "candidate-commit");
        assert.equal(commit.sourceId, original.order.basis.candidateOid);
        assert.equal(commit.sourceTask, undefined);
        assert.equal(git(f.root, "cat-file", "-t", commit.sourceId), "commit");
        assert.equal(git(f.root, "rev-parse", `refs/heads/${original.order.basis.branch}`), commit.sourceId);
        assert.ok(verified.audit.requirements.some(row => row.id === "AC-14" && row.source === "candidate-commit"));
        const runtime = await handle.desktop.getSessionHistory({ ...selector, roleId: DEFAULT_EVIDENCE_COLLECTOR, runtime: modelRuntime });
        assert.ok(runtime.reports?.some(row => `report:${row.reportId}` === rejected.originalReportKey && row.source.turnId === original.turnId));
        const persistedRepair = runtime.reports?.filter(row => row.source.turnId === repairTurn && row.origin === "submitted-report") ?? [];
        assert.equal(persistedRepair.length, 1);
        assert.equal(`report:${persistedRepair[0]!.reportId}`, completed.reports[0]!.event.key);
        assert.equal(persistedRepair[0]!.summary.text, correctedCollectorSummary);
        assert.deepEqual(persistedRepair[0]!.evidence.map(item => item.text), original.correctEvidence);
        const prior = await daprdListener(f);
        assert.ok(prior);
        const restored = await reopen();
        assert.notEqual(restored.pid, prior.pid);
        store = await handle.durable.store();
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        assert.deepEqual(binding(), completed);
        assert.deepEqual(scenario.collectionRepairTurns, [repairTurn]);
        assert.equal((await handle.durable.find(f.root, instanceId))?.pendingTasks?.find(task =>
          task.taskId === verified.assessment.taskId)?.state, "accepted");
        if (recovery) {
          recovery.verifyOldFacts();
          recovery.verifyOldHistory();
          const history = daprExecutionHistory(f, recovery.checkpoint.executionId);
          assert.ok(history.length, "the continued workflow must have its own Dapr history");
          log("bwr-new-native-execution-retains-old-history-and-reaches-a12b", { checkpoint: recovery.checkpoint,
            executions: completed.executions, newHistoryLength: history.length, assessment: verified.assessment, commit });
        }
        log("era-valid-report-and-automatic-git-evidence-accepted-at-a12b", { rejected, completed, receipt, commit,
          persistedRepair, assessment: verified.assessment, prior, restored });
      }
      if (isolatedRecovery) {
        const recovery = isolatedRecovery;
        const deliveryRows = () => store.listEffects(verified.view.ref, "model-send").filter(effect =>
          [`model:a11-resume:${recovery.key}`, `model:a11-resume:${recovery.priorKey}`].includes(effect.intent.key));
        const entries = deliveryRows();
        assert.equal(entries.length, 2);
        assert.ok(entries.every(effect => effect.state === "succeeded" && effect.intent.task?.taskId === initial.childId));
        const delivery = entries.find(effect => effect.intent.key === `model:a11-resume:${recovery.key}`);
        assert.equal(delivery?.intent.expected?.isolationDigest, recovery.isolationDigest);
        assert.equal(delivery?.result?.result?.turnId, newReceipt?.turnId);
        const beforeRestart = await daprdListener(f);
        assert.ok(beforeRestart);
        const afterRestart = await reopen();
        assert.notEqual(afterRestart.pid, beforeRestart.pid);
        store = await handle.durable.store();
        await Promise.all([handle.observeNow(instanceId), handle.observeNow(instanceId)]);
        assert.deepEqual(deliveryRows(), entries);
        assert.equal(scenario.r17RetestTurns.length, 2);
        assert.deepEqual(sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === `blocked-scope-decided:${recovery.requestId}`).map(row => row.state),
          ["consumed"]);
        log("native-a11-isolated-retest-delivered-once-and-advanced-after-restart", { instanceId, recovery, entries, beforeRestart, afterRestart,
          assessment: verified.assessment, standard: plan.standard, candidate: initialGit.candidate, receipt });
      }
      log("v11-native-commandless-standard-a11-retest-and-a12b-accepted", { instanceId, initial, oldReceipt, newReceipt,
        plan, assessment: verified.assessment, audit: verified.audit, verifiedCommand: receipt, actual });
    }
    if (!evidenceHandback) return;
  }
  if (r16) {
    const history = await until("the app saves the exact source A11 reports", async () => {
      const view = (await projection()).instance;
      const state = await readTaskState(f.root);
      const children = [...state.records.values()].filter(record => record.created?.stage === "A11" && record.created.parentTaskRef);
      const worker = children.find(record => record.created?.to === "worker");
      const earlier = children.find(record => record.created?.to === "env-bootstrap");
      const parent = worker?.created?.parentTaskRef && state.records.get(worker.created.parentTaskRef.taskId);
      if (r16Mode === "guard") {
        if (view?.action === "independent-assessment" && worker && earlier && parent
          && view.pendingTasks?.find(task => task.taskId === worker.taskId)?.state === "accepted"
          && view.pendingTasks?.find(task => task.taskId === earlier.taskId)?.state === "accepted") {
          return { worker, earlier, parent, view };
        }
        return;
      }
      if (!worker || !earlier || !parent || !scenario.r16SourceReport
        || !(await r16RawClosures(f.root, earlier.taskId)).some(row => row.outcome === "accepted")) return;
      const { turnId, childId } = scenario.r16SourceReport;
      const runtime = await handle.desktop.getSessionHistory({ ...selector, roleId: "convener", runtime: "pi" });
      const runtimeParent = runtime.reports?.find(report => report.source.turnId === turnId && report.taskId === parent.taskId);
      if (!runtimeParent) return;
      assert.equal(runtimeParent.origin, "submitted-report");
      assert.equal(runtimeParent.status, "blocked");
      assert.equal(worker.taskId, childId);
      assert.equal(worker.reports.some(report => report.status === "blocked"), true);
      if (r16Mode === "terminal" && (view?.status !== "blocked" || view.stepId !== "blocked")) return;
      if (r16Mode === "pending" && !(sqliteSnapshot(f, instanceId).fact ?? []).some(row =>
        row.state === "pending" && row.business_key === `report:${runtimeParent.reportId}`)) return;
      assert.ok(view);
      return { worker, earlier, parent, runtimeParent, view };
    }, scenario.model.errors);
    const actual = await r16GitSnapshot(f.root);
    const ledger = sqliteSnapshot(f, instanceId);
    const active = await handle.durable.find(f.root, instanceId);
    assert.ok(active);
    const store = await handle.durable.store();
    const selfTest = store.listCapabilityEvents(active.ref).find(row => row.event.input.kind === "implementation-self-test"
      && row.event.input.receipt.task.roleId === "worker");
    assert.ok(selfTest?.event.input.kind === "implementation-self-test");
    assert.equal(selfTest.event.input.receipt.candidateOid, actual.candidate);
    const criterion = { path: paths.criteria, sha256: sha256(await readFile(path.join(f.root, paths.criteria))) };
    if (r16Mode === "guard") {
      assert.equal(actual.staged, "");
      assert.equal(gitAddEffects(f, instanceId, history.worker.taskId).length, 1);
      log("r16-real-post-commit-staging-guard", { history, actual, criterion, selfTest, ledger, approvals });
      return;
    }
    assert.equal(history.view.action, r16Mode === "pending" ? "operations-implementation" : undefined);
    assert.equal(history.view.stepId, r16Mode === "pending" ? "implement" : "blocked");
    assert.equal(actual.staged, r16ReceiptPaths.join("\n"));
    const adds = gitAddEffects(f, instanceId, history.worker.taskId);
    assert.deepEqual(adds.map(row => row.state), ["succeeded", "succeeded"]);
    const append = JSON.parse(String(adds[1]!.data));
    const writers = ledger.effect?.filter(row => String(row.business_key).startsWith("file:")).map(row => JSON.parse(String(row.data))) ?? [];
    assert.deepEqual([...append.intent.expected.paths].sort(), r16ReceiptPaths);
    assert.equal(append.result.result.afterIndex, actual.indexDigest);
    assert.equal(append.result.result.afterHead, actual.candidate);
    assert.notEqual(append.result.result.beforeIndex, actual.indexDigest);
    const files = [];
    for (const relative of r16ReceiptPaths) {
      const content = await readFile(path.join(f.root, relative));
      assert.equal(content.toString("utf8"), r16ReceiptFiles[relative as keyof typeof r16ReceiptFiles]);
      const digest = sha256(content);
      const receipt = writers.find(row => row.intent.task?.taskId === history.worker.taskId
        && row.intent.expected?.paths?.[0] === relative && row.intent.expected.contentSha256 === digest);
      assert.equal(receipt?.result?.outcome, "succeeded");
      files.push({ path: relative, sha256: digest, receipt });
    }
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "workflow-blocked-scope"), false);
    const seed = { f, instanceId, projectId, definitionDigest, definitionVersion: selected.version, mode: r16Mode, actual,
      criterion, selfTest, files, history, append, sidecar: await daprdListener(f) };
    assert.ok(seed.sidecar);
    assert.ok(r16SeedFile);
    await writeFile(r16SeedFile, JSON.stringify(seed, null, 2) + "\n", { flag: "wx" });
    log("r16-real-r15-source-before-reopen", { seed, ledger, approvals });
    return;
  }
  if (r15Scope) {
    const scopeKind = "workflow-blocked-scope";
    const original = await cardOf(scopeKind);
    assert.equal(original.request.kind, "choice");
    assert.deepEqual(blockedScopeBusinessOptionIds(original.request.options), ["wait", "stop"]);
    const active = await handle.durable.find(f.root, instanceId);
    assert.ok(active);
    const scoped = (await handle.durable.store()).lookup(active.ref)?.blockedRouting;
    assert.ok(scoped);
    assert.equal(scoped.binding.requestId, original.id);
    assert.equal(scoped.document.path, paths.criteria);
    assert.equal(scoped.capability, "workspace-browser");
    const standard = await readFile(path.join(f.root, paths.criteria));
    assert.equal(scoped.document.sha256, sha256(standard));
    assert.equal((await handle.respond(original.id, "stop", () => false)).ok, false);
    const before = await daprdListener(f);
    const useDelegation = workspace === r15DelegatedScopeMode;
    const after = await reopen(undefined, useDelegation);
    assert.ok(before && before.pid !== after.pid);
    const reopened = await until("same scope card after native restart", async () =>
      (useDelegation ? handle.applicationRequests : handle.cards).get(original.id), scenario.model.errors);
    assert.deepEqual(reopened.request, original.request);
    const option = useDelegation ? "wait" : "stop";
    const reply = useDelegation ? await answerDelegated(reopened, [option]) : await handle.respond(reopened.id, option, () => true);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    const persisted = await until("one actual current scope decision", async () => {
      const rows = sqliteSnapshot(f, instanceId).fact?.filter(row => row.business_key === `blocked-scope-decided:${original.id}`);
      if (rows?.length === 1) return rows[0];
    }, scenario.model.errors);
    const settled = JSON.parse(String(persisted.data)).fact.event.input.decision;
    assert.equal(settled.option, option);
    assert.equal(settled.provenance.source, useDelegation ? "delegated-chief" : "customer");
    assert.equal((await handle.respond(original.id, "revise", () => true)).ok, false);
    await until("original scope stop or wait becomes durable", async () => {
      const view = (await handle.durable.store()).lookup(active.ref);
      if (useDelegation ? view?.blockedRouting?.decision?.option === "wait" : view?.status === "blocked") return view;
    }, scenario.model.errors);
    assert.deepEqual(await readFile(path.join(f.root, paths.criteria)), standard);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    const tasks = (await readTaskState(f.root)).events;
    assert.equal(tasks.some(event => event.kind === "task.created" && (event.stage === "A11" || event.stage === "A12b")), false);
    log("r15-native-scope-current-provenance-after-restart", { before, after, reopened, scoped, settled, tasks });
    return;
  }
  if (reviewerPrecheck) {
    const refused = await until("the imported explicit implementer fails the independent evidence write preflight", async () => {
      const view = (await projection()).instance;
      if (view?.blockedReason && /review|验收|独立/.test(view.blockedReason)) return view;
    }, scenario.model.errors);
    const tasks = (await readTaskState(f.root)).events;
    assert.equal(tasks.some(event => event.kind === "task.created" && (event.stage === "A12a" || event.stage === "A11")), false);
    assert.equal(await exists(path.join(f.root, paths.criteria)), false);
    assert.equal(git(f.root, "rev-parse", "HEAD"), baselineOid);
    const notices = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry => entry.kind === "workflow.notice");
    assert.ok(notices.length > 0);
    log("c3-explicit-reviewer-preflight-refused-before-task", { refused, notices, tasks, sqlite: sqliteSnapshot(f, instanceId) });
    return;
  }
  if (documentRevision) {
    const card = await cardOf("document-revision");
    const parked = (await handle.durable.find(f.root, instanceId))?.documentRevision;
    assert.ok(parked);
    assert.equal(parked.status, "awaiting-approval");
    assert.equal(parked.roleId, "rapporteur");
    assert.equal(parked.origin.stepId, "implement");
    assert.equal(parked.task.parentTaskId, parked.origin.taskId);
    assert.equal(parked.path, paths.proposal);
    assert.equal(card.id, `document-revision:${parked.id}:${parked.reviewDigest}`);
    assert.equal(card.request.kind, "choice");
    assert.ok(card.request.preview?.includes(revisionMarker));
    const approvedPaths = [paths.proposal, paths.architecture, paths.roster];
    const candidatePaths = approvedPaths.map(file => file.replace(/-v1\.md$/, "-v2.md"));
    const originals = await Promise.all(approvedPaths.map(file => readFile(path.join(f.root, file))));
    const assertDraftIsolated = async () => {
      for (const [index, file] of approvedPaths.entries()) {
        assert.deepEqual(await readFile(path.join(f.root, file)), originals[index]);
        assert.equal(await exists(path.join(f.root, candidatePaths[index]!)), false);
      }
      const tasks = (await readTaskState(f.root)).events;
      assert.equal(tasks.filter(event => event.kind === "task.created" && event.taskId === parked.task.taskId).length, 1);
      assert.equal(tasks.some(event => event.kind === "task.created" && event.stage === "A11" && event.to !== "convener"), false);
      assert.equal(git(f.root, "rev-parse", "HEAD"), baselineOid);
    };
    await assertDraftIsolated();
    const stale = await handle.respond(card.id, "approve-document-revision", () => false);
    assert.equal(stale.ok, false, JSON.stringify(stale));
    await assertDraftIsolated();
    const resumed = delegated ? card : await reopenPendingCard(card, "document-revision");
    assert.deepEqual((await handle.durable.find(f.root, instanceId))?.documentRevision, parked);
    await assertDraftIsolated();
    if (revisionDrift) {
      const changed = `${originals[0]!.toString("utf8")}\nTest-only movement of the approved proposal baseline.\n`;
      const drifted = await answerDelegated(resumed, ["approve-document-revision"], () => write(f.root, paths.proposal, changed));
      assert.equal(drifted.ok, false);
      assert.equal(await readFile(path.join(f.root, paths.proposal), "utf8"), changed);
      for (const file of candidatePaths) assert.equal(await exists(path.join(f.root, file)), false);
      const current = await handle.durable.find(f.root, instanceId);
      assert.equal(current?.documentRevision?.approval, undefined);
      assert.equal(scenario.documentRevisionResumes, 0);
      assert.equal(git(f.root, "rev-parse", "HEAD"), baselineOid);
      log("delegated-document-revision-basis-moved", { drifted, parked, current: current?.documentRevision, currentSha: sha256(changed) });
      return;
    }
    const choice = revisionRejected ? "reject-document-revision" : "approve-document-revision";
    const receipt = delegated ? await answerDelegated(resumed, [choice]) : await handle.respond(resumed.id, choice, () => true);
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    if (revisionRejected) {
      const blocked = await until("the refused revision parks the original A11 node", async () => {
        const view = await handle.durable.find(f.root, instanceId);
        return view?.documentRevision?.status === "blocked" ? view : undefined;
      }, scenario.model.errors);
      assert.equal(blocked.stepId, parked.origin.stepId);
      assert.equal(blocked.attempt, parked.origin.attempt);
      assert.equal(blocked.documentRevision?.task.taskId, parked.task.taskId);
      if (delegated) assert.equal(blocked.documentRevision?.approval?.provenance?.source, "delegated-chief");
      await assertDraftIsolated();
      assert.equal(scenario.documentRevisionResumes, 0);
      log("r8-rejected-revision-stays-parked", { parked, blocked, stale, receipt, sqlite: sqliteSnapshot(f, instanceId) });
      return;
    }
    const applied = await until("the approved repair resumes the original Operations task", async () => {
      const view = await handle.durable.find(f.root, instanceId);
      return view?.documentRevision?.status === "resumed" && scenario.documentRevisionResumes === 1 ? view : undefined;
    }, scenario.model.errors);
    assert.equal(applied.stepId, parked.origin.stepId);
    assert.equal(applied.attempt, parked.origin.attempt);
    assert.deepEqual(applied.documentRevision?.origin, parked.origin);
    if (delegated) assert.equal(applied.documentRevision?.approval?.provenance?.source, "delegated-chief");
    const published = await Promise.all(candidatePaths.map(file => readFile(path.join(f.root, file))));
    assert.equal(sha256(published[0]!), parked.candidate?.sha256);
    assert.ok(published[0]!.toString().includes(revisionMarker));
    assert.ok(published[2]!.toString().includes(candidatePaths[0]!));
    assert.ok(published[2]!.toString().includes(candidatePaths[1]!));
    for (const [index, file] of approvedPaths.entries()) assert.deepEqual(await readFile(path.join(f.root, file)), originals[index]);
    log("r8-approved-revision-resumes-original-node", { parked, applied, stale, receipt,
      originals: originals.map(sha256), published: candidatePaths.map((file, index) => ({ file, sha256: sha256(published[index]!) })),
      sqlite: sqliteSnapshot(f, instanceId) });
  }
  if (boundedWorkers && !environment && !evidenceAudit && !legacyFrozenA) {
    const first = await until("the first implementation report is saved while the parent delivery is offline", async () => {
      const taskId = scenario.boundedFirstReport;
      const record = taskId && (await readTaskState(f.root)).records.get(taskId);
      if (record && record.reports.length === 1) return record;
    }, scenario.model.errors);
    const before = await projection();
    assert.equal(before.instance?.action, "operations-implementation");
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
    const ledger = (await readTaskState(f.root)).events;
    assert.equal(ledger.some(event => event.kind === "task.created" && event.stage === "A12b"), false);
    const priorHead = git(f.root, "rev-parse", "HEAD");
    const savedGitAdd = stagingRecovery ? gitAddEffects(f, instanceId, first.taskId) : undefined;
    const priorSidecar = await daprdListener(f);
    const afterSidecar = await reopen();
    assert.notEqual(afterSidecar.pid, priorSidecar?.pid);
    assert.equal(git(f.root, "rev-parse", "HEAD"), priorHead);
    if (savedGitAdd) {
      assert.deepEqual(savedGitAdd.map(effect => effect.state).sort(), ["not-started", "succeeded"]);
      assert.deepEqual(gitAddEffects(f, instanceId, first.taskId), savedGitAdd);
      assert.equal((await readTaskState(f.root)).records.get(first.taskId)?.reports.length, 1);
      log("r7-git-add-settlement-survived-reopen", { taskId: first.taskId, effects: savedGitAdd, priorSidecar, afterSidecar });
    }
    log("c3-a11-original-child-report-reopened", { first, before, priorHead, priorSidecar, afterSidecar,
      sqlite: sqliteSnapshot(f, instanceId) });
  }
  if (environment === "locked-reopen") {
    const waiting = await until("the effective v7 graph journals the missing condition and awaits Operations", async () => {
      const publicState = (await projection()).instance?.acceptanceEnvironment;
      const state = (await handle.durable.find(f.root, instanceId))?.acceptanceEnvironment;
      if (state?.state === "recovering" && state.parentTask && !state.childTask && publicState?.state === state.state) return state;
    }, scenario.model.errors);
    const before = await daprdListener(f);
    assert.ok(before);
    assert.equal(waiting.attempts, 1);
    assert.equal(waiting.maxAttempts, 2);
    assert.equal(waiting.basis?.candidateOid, scenario.environmentGit?.candidate);
    assert.equal(waiting.missing?.condition.executable, npmCheck.executable);
    assert.equal(waiting.missing?.condition.script, npmCheck.script);
    assert.equal(waiting.missing?.lock?.sha256, sha256(await readFile(path.join(f.root, packageLock))));
    assert.deepEqual(approvals, []);
    assert.equal(await exists(path.join(f.root, "node_modules")), false);
    const persisted = sqliteSnapshot(f, instanceId);
    const original = await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate);
    const after = await reopen();
    assert.notEqual(after.pid, before.pid);
    const store = await handle.durable.store();
    const reopened = await handle.durable.find(f.root, instanceId);
    assert.ok(reopened);
    const repeated = unwrap(await store.recordAcceptanceEnvironmentMissing(reopened.ref, original.fact.event.input.missing, () => true));
    assert.equal(repeated.state, "consumed");
    assert.deepEqual(await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate), original);
    log("r11-preflight-recovery-before-owner-native-reopen", { waiting, original, repeated, before, after, persisted });
  }
  if (environment === "installed-report-reopen") {
    const waiting = await until("the restored dependency and original owner report survive before operations closure", async () => {
      const state = await handle.durable.find(f.root, instanceId);
      const recovery = state?.acceptanceEnvironment;
      if (recovery?.state !== "recovering" || !recovery.childTask || !recovery.effectKey) return;
      const child = state?.pendingTasks?.find(item => item.taskId === recovery.childTask!.taskId);
      if (child?.state === "reported" && scenario.environmentResults.get(child.taskId) === "installed") return { recovery, child };
    }, scenario.model.errors);
    assert.equal(await exists(path.join(f.root, "node_modules", ".bin", "semver.cmd")), true);
    assert.equal(approvals.length, scenario.environmentResults.size);
    const before = await daprdListener(f);
    assert.ok(before);
    const beforeEffects = sqliteSnapshot(f, instanceId).effect?.filter(row => row.business_key === waiting.recovery.effectKey);
    assert.deepEqual(beforeEffects?.map(row => row.state), ["succeeded"]);
    const after = await reopen();
    assert.notEqual(after.pid, before.pid);
    assert.deepEqual(sqliteSnapshot(f, instanceId).effect?.filter(row => row.business_key === waiting.recovery.effectKey), beforeEffects);
    log("r11-recovery-owner-report-native-reopen", { waiting, before, after, beforeEffects });
  }
  if (environment === "claimed-approval-reopen") {
    const checkpoint = await until("the original install is claimed and awaits the app operator", async () => {
      if (approvals.length !== 1) return;
      const effects = sqliteSnapshot(f, instanceId).effect?.filter(row => String(row.business_key).startsWith("environment-install:"));
      if (effects?.length === 1 && effects[0]?.state === "claimed") return effects[0];
    }, scenario.model.errors);
    assert.equal(await exists(path.join(f.root, "node_modules")), false);
    const before = await daprdListener(f);
    assert.ok(before);
    const after = await reopen();
    resumeOldApproval.resolve();
    assert.notEqual(after.pid, before.pid);
    log("r11-claimed-recovery-approval-native-reopen", { checkpoint, before, after });
  }
  if (environment && !environmentRechecks) {
    const blocked = await until("A12b environment rejection prevents publication", async () => {
      const view = (await projection()).instance;
      if (view?.status === "blocked") return view;
    }, scenario.model.errors);
    const records = [...(await readTaskState(f.root)).records.values()].filter(record => record.created?.stage === "A12b");
    const snapshot = sqliteSnapshot(f, instanceId);
    const install = snapshot.effect?.filter(row => String(row.business_key).startsWith("environment-install:")) ?? [];
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    assert.equal(await exists(path.join(f.root, "docs", "acceptance")), false);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
    assert.equal(snapshot.delivery_note?.length, 0);
    assert.equal(snapshot.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
    assert.equal(records.filter(record => record.created?.to === "verifier").length, hostPreflight ? 0 : 1);
    if (hostPreflight) {
      const original = await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate);
      log("r11-preflight-terminal-original-assessment-was-never-dispatched", original);
    } else {
      assert.deepEqual(environmentFacts(snapshot), []);
    }
    if (environment === "claimed-approval-reopen") {
      assert.equal(approvals.length, 1);
      assert.equal(install.length, 1);
      assert.equal(await exists(path.join(f.root, "node_modules")), false);
      assert.equal(blocked.acceptanceEnvironment?.attempts, 1);
      assert.equal(scenario.environmentTurns.filter(turn => turn.roleId === "env-bootstrap").length, 1);
      const store = await handle.durable.store();
      const workflow = await handle.durable.find(f.root, instanceId);
      assert.ok(workflow);
      const finalEffect = store.listEffects(workflow.ref, "environment-install")[0];
      const receiptId = finalEffect?.result?.result?.commandReceiptId;
      if (typeof receiptId === "string") {
        const receipt = store.getEvidence(workflow.ref, { path: `ans-evidence/${receiptId}`, sha256: receiptId }) as { process?: object };
        assert.equal(receipt.process, undefined);
      }
      log("r11-late-approval-after-reopen-has-no-effect", { install, receiptId, blocked });
    } else if (scopedBlockedModes.includes(environment)) {
      const manual = environment === "command-scope-auto-manual";
      assert.equal(approvals.length, manual ? 0 : 1);
      const approval = manual && reviewWithoutDecisionRow ? { ...reviewWithoutDecisionRow, allow: false, source: "judge" as const } : approvals[0];
      assert.ok(approval);
      assert.ok(approval.scope);
      assert.equal(approval.source, automaticShell ? "judge" : "operator");
      assert.equal(approval.allow, environment !== "command-scope-auto-denied" && !manual);
      assert.equal(install.length, 1);
      const store = await handle.durable.store();
      const workflow = await handle.durable.find(f.root, instanceId);
      assert.ok(workflow);
      const receiptId = store.listEffects(workflow.ref, "environment-install")[0]?.result?.result?.commandReceiptId;
      assert.equal(typeof receiptId, "string");
      const receipt = store.getEvidence(workflow.ref, { path: `ans-evidence/${receiptId}`, sha256: String(receiptId) }) as {
        decision: string; result: string; process?: object; reason: string; acceptanceEnvironmentScope: AcceptanceEnvironmentReviewScope;
      };
      assert.deepEqual(receipt.acceptanceEnvironmentScope, approval.scope);
      assert.equal(receipt.decision, environment === "command-scope-auto-denied" || environment === "command-scope-unavailable" || manual ? "denied" : "unavailable");
      assert.equal(receipt.result, "blocked");
      assert.equal(receipt.process, undefined);
      if (manual) assert.match(receipt.reason, /无法完成自动审查，已拒绝/);
      if (environment === "command-scope-unavailable") assert.match(receipt.reason, /controlled approval presenter unavailable/);
      if (environment === "command-scope-target-arrived") {
        assert.equal(await readFile(path.join(f.root, "node_modules", "user-existing.txt"), "utf8"), targetArrivalMarker);
        assert.deepEqual(await readdir(path.join(f.root, "node_modules")), ["user-existing.txt"]);
      } else {
        assert.equal(await exists(path.join(f.root, "node_modules")), false);
      }
      if (environment === "command-scope-staging-changed") {
        assert.ok(heldStaging);
        assert.equal(sha256(await readFile(path.join(heldStaging, packageManifest))), approval.scope.manifestSha256);
      }
      assert.equal(blocked.acceptanceEnvironment?.attempts, 1);
      log("r11-command-scope-blocked-without-npm-process", { environment, approval, receiptId, receipt, blocked });
    } else if (environment === "install-denied") {
      assert.equal(approvals.length, 1);
      assert.equal(approvals[0]?.allow, false);
      assert.equal(install.length, 1);
      assert.equal(records.filter(record => record.created?.to === "env-bootstrap").length, 1);
      assert.equal(blocked.acceptanceEnvironment?.attempts, 1);
      const notice = await until("one environment recovery exception reaches the Chief", async () => {
        const entries = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry =>
          entry.kind === "workflow.notice" && entry.summary?.includes("验收环境补齐"));
        return entries.length ? entries : undefined;
      }, scenario.model.errors);
      assert.equal(notice.length, 1);
      log("r11-single-chief-exception", notice);
    } else if (environment === "assessment-denied") {
      assert.deepEqual(approvals.map(item => [item.role, item.allow]), [["verifier", false]]);
      assert.deepEqual(install, []);
      assert.deepEqual(records.map(record => record.created?.to), ["verifier"]);
      const assessmentCommand = snapshot.effect?.find(row => String(row.business_key).startsWith("acceptance-check-command:"));
      assert.ok(assessmentCommand);
      const observed = JSON.parse(String(assessmentCommand.data)).result.result;
      assert.equal(observed.decision, "denied");
      assert.equal(observed.verifiedExit, "");
      log("r11-assessment-command-denial-does-not-trigger-recovery", observed);
    } else if (environment === "field-build-failure") {
      assert.deepEqual(approvals.map(item => [item.role, item.argv, item.allow]), [["verifier", ["npm", "run", "build"], true]]);
      assert.deepEqual(install, []);
      assert.deepEqual(records.map(record => record.created?.to), ["verifier"]);
      assert.equal(await exists(path.join(f.root, "node_modules", "semver", "package.json")), true);
      const effect = snapshot.effect?.find(row => String(row.business_key).startsWith("acceptance-check-command:"));
      assert.ok(effect);
      const observed = JSON.parse(String(effect.data)).result.result;
      assert.equal(observed.script, "build");
      assert.equal(observed.decision, "allowed");
      assert.equal(observed.verifiedExit, "17");
      assert.equal(observed.missingExecutable, "");
      const facts = snapshot.fact?.filter(row => JSON.parse(String(row.data)).fact?.event?.input?.kind === "environment-missing");
      assert.deepEqual(facts, []);
      log("r11-field-real-build-failure-no-environment-recovery", { observed, blocked, candidate: scenario.environmentGit, approvals, facts });
    } else if (environment === "preflight-candidate-drift") {
      assert.equal(approvals.length, 1);
      assert.equal(approvals[0]?.allow, true);
      assert.equal(install.length, 1);
      assert.equal(await exists(path.join(f.root, "node_modules")), false);
      const store = await handle.durable.store();
      const workflow = await handle.durable.find(f.root, instanceId);
      assert.ok(workflow);
      const receiptId = store.listEffects(workflow.ref, "environment-install")[0]?.result?.result?.commandReceiptId;
      assert.equal(typeof receiptId, "string");
      const receipt = store.getEvidence(workflow.ref, { path: `ans-evidence/${receiptId}`, sha256: String(receiptId) }) as {
        decision: string; result: string; process?: object; reason: string;
      };
      assert.equal(receipt.decision, "allowed");
      assert.equal(receipt.result, "blocked");
      assert.equal(receipt.process, undefined);
      assert.match(receipt.reason, /审批后候选.*已变化/);
      assert.notEqual(movedCandidate, scenario.environmentGit?.candidate);
      log("r11-preflight-drift-causes-no-install-after-approval", { movedCandidate, receiptId, receipt, blocked });
    } else {
      assert.deepEqual(approvals, []);
      assert.deepEqual(install, []);
      assert.deepEqual(records.map(record => record.created?.to), ["verifier"]);
    }
    if (environment === "owned-directory") assert.equal(await readFile(path.join(f.root, "node_modules", "user-existing.txt"), "utf8"),
      "existing dependency directory must survive\n");
    if (environment === "legacy-v6") {
      assert.equal(blocked.acceptanceEnvironment, undefined);
      const before = await daprdListener(f);
      scenario.pauseForRestart();
      await handle.close();
      handle = await app(f, scenario.model, log, shellOptions);
      scenario.bind(handle);
      scenario.resume();
      const reopened = await until("the original terminal v6 instance is readable after reopening the desktop", async () => {
        const saved = (await projection()).instance;
        if (saved?.status === "blocked") return saved;
      }, scenario.model.errors);
      assert.equal(reopened.definitionVersion, 6);
      assert.equal(reopened.definitionDigest, definitionDigest);
      assert.equal(reopened.acceptanceEnvironment, undefined);
      const after = await daprdListener(f);
      if (after) assert.notEqual(after.pid, before?.pid);
      log("r11-frozen-v6-native-reopen", { before, after, reopened });
    }
    assert.equal(git(f.root, "rev-parse", "HEAD"), movedCandidate ?? scenario.environmentGit?.candidate);
    log("r11-environment-terminal-no-release", { environment, blocked, approvals, records, snapshot });
    return;
  }
  if (checkpoint === "standard-recovery") {
    const reported = await until("the original independent report saved before chief acts on it", async () => {
      const view = (await projection()).instance;
      if (view?.action !== "governed-implementation") return;
      const tasks = view.pendingTasks ?? [];
      const standard = tasks.find(task => task.roleId === "verifier" && task.state === "reported");
      const implementation = tasks.find(task => task.roleId === "worker" && task.state === "reported");
      if (standard && implementation) return { standardId: standard.taskId, implementationId: implementation.taskId };
    }, scenario.model.errors);
    const original = (await readTaskState(f.root)).records.get(reported.standardId);
    assert.equal(original?.created?.stage, "A12a");
    assert.equal(original?.closed, undefined);
    const snapshot = sqliteSnapshot(f, instanceId);
    const before = await daprdListener(f);
    assert.ok(before);
    const after = await reopen();
    assert.notEqual(after.pid, before.pid);
    const closed = await until("the chief closes the original A12a task after reopen", async () => {
      const task = (await readTaskState(f.root)).records.get(reported.standardId);
      return task?.closed?.outcome === "accepted" ? task.closed : undefined;
    }, scenario.model.errors);
    const resumedEvents = (await readTaskState(f.root)).events.filter(event => event.kind === "task.created" && event.stage === "A12a");
    assert.equal(resumedEvents.length, 1);
    assert.ok(resumedEvents[0].kind === "task.created");
    assert.equal(resumedEvents[0].taskId, reported.standardId);
    log("original-unclosed-independent-report-recovered", { before, after, reported, original, snapshot, closed });
  }
  if (checkpoint === "archive-drift" || checkpoint === "old-candidate") {
    const accepted = await until("accepted actual A12b task before archive", async () => {
      if (!scenario.assessmentClosed) return;
      const task = (await readTaskState(f.root)).records.get(scenario.assessmentClosed);
      return task?.closed?.outcome === "accepted" ? task : undefined;
    }, scenario.model.errors);
    const reportPath = path.join(f.root, paths.review);
    const prior = await readFile(reportPath, "utf8");
    const acceptedState = sqliteSnapshot(f, instanceId);
    const originalTip = git(f.root, "rev-parse", "HEAD");
    if (checkpoint === "archive-drift") {
      // The archival gate still has the original report and close decision.
      await write(f.root, paths.review, prior + "\nW5 intentionally changed the acceptance report after close.\n");
    } else {
      // The fixture simulates another checkout advancing the candidate ref. The accepted
      // documents, working tree and original candidate remain available for comparison.
      git(f.root, "commit", "--allow-empty", "-m", "W5 move the candidate after assessment");
      assert.equal(await readFile(reportPath, "utf8"), prior);
      assert.notEqual(git(f.root, "rev-parse", "HEAD"), originalTip);
    }
    const driftedSha = sha256(await readFile(reportPath));
    scenario.releaseArchive();
    const blocked = await until("archive rejects drift after accepted assessment", async () => {
      const state = (await projection()).instance;
      return state?.blockedReason?.startsWith("workflow-acceptance-drift:") ? state : undefined;
    }, scenario.model.errors);
    assert.equal(blocked.action, "archive-acceptance");
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
    assert.equal(await exists(path.join(f.root, "docs", "acceptance")), false);
    const blockedState = sqliteSnapshot(f, instanceId);
    assert.equal(blockedState.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
    log("accepted-a12b-drift-blocks-a13", { checkpoint, accepted, acceptedSha: sha256(prior), driftedSha,
      originalTip, currentTip: git(f.root, "rev-parse", "HEAD"), acceptedState, blocked, blockedState });
    return;
  }
  if (checkpoint === "workflow-owned-verdict-mismatch") {
    const refused = await until("a mismatching independent verdict cannot reach customer publication", async () => {
      const view = (await projection()).instance;
      if (view?.status === "blocked") return view;
    }, scenario.model.errors);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    assert.equal(await exists(path.join(f.root, "docs", "acceptance")), false);
    assert.match(await readFile(path.join(f.root, paths.review), "utf8"), /^candidateOid: 0{40}$/m);
    const notices = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry => entry.kind === "workflow.notice");
    assert.ok(notices.some(note => note.ref?.endsWith(":workflow-review-candidate-unverified") && /实际|候选|candidate|验收/.test(note.summary ?? "")));
    assert.equal(sqliteSnapshot(f, instanceId).effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
    log("f6-independent-verdict-wrong-candidate-blocked", { refused, notices, sqlite: sqliteSnapshot(f, instanceId) });
    return;
  }
  if (environment === "field-no-build-proof") {
    const blocked = await until("an accepted field report without an actual build fails the release gate", async () => {
      const view = (await projection()).instance;
      if (view?.status === "blocked") return view;
    }, scenario.model.errors);
    const recheck = scenario.environmentTurns.filter(turn => turn.roleId === "verifier");
    assert.equal(recheck.length, 1);
    const original = await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate);
    assert.notEqual(original.originalTaskId, recheck[0]?.taskId);
    assert.equal([...scenario.environmentResults.values()].filter(result => result === "installed").length, 1);
    assert.deepEqual(approvals.map(item => [item.role, item.argv.slice(0, 3), item.allow]),
      [...[...scenario.environmentResults].map(() => ["env-bootstrap", ["npm", "install", "--no-package-lock"], true]),
        ["verifier", ["npm", "run", "dev"], true]]);
    const snapshot = sqliteSnapshot(f, instanceId);
    const commands = (snapshot.effect ?? []).filter(row => String(row.business_key).startsWith("acceptance-check-command:"))
      .map(row => JSON.parse(String(row.data)).result.result);
    assert.deepEqual(commands.map(result => [result.script, result.verifiedExit]), [["dev", "0"]]);
    assert.equal(git(f.root, "rev-parse", "HEAD"), scenario.environmentGit?.candidate);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    assert.equal(await exists(path.join(f.root, "docs", "acceptance")), false);
    assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
    assert.equal(snapshot.delivery_note?.length, 0);
    assert.equal(snapshot.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
    const notices = await until("Chief sees why the nominal verdict was rejected", async () => {
      const matches = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry =>
        entry.kind === "workflow.notice" && entry.ref?.endsWith(":workflow-environment-assessment-unexercised"));
      if (matches.length) return matches;
    }, scenario.model.errors);
    assert.equal(notices.length, 1);
    log("r11-field-direct-launch-cannot-replace-build", { blocked, commands, candidate: scenario.environmentGit, notices, recheck, snapshot });
    return;
  }
  if (reworkWorkspace) {
    await until("initial implementation Git proof", async () => scenario.environmentGit, scenario.model.errors);
    const origin = await until("actual first compiler failure and the original dependency tree", async () => scenario.reworkOrigin, scenario.model.errors);
    const candidate = await until("the governed A11 rework commits a new candidate", async () => {
      const git = scenario.environmentGit;
      if (git && git.candidate !== origin.candidate) return git.candidate;
    }, scenario.model.errors);
    if (workspace === "workspace-rework-private") {
      const saved = await until("the private install is durable and its owner has reported", async () => {
        const view = (await projection()).instance;
        const taskId = scenario.privateReworkInstallTask;
        if (taskId && view?.pendingTasks?.some(item => item.taskId === taskId && item.state === "reported")) {
          const row = sqliteSnapshot(f, instanceId).effect?.find(item => item.business_key === view.acceptanceEnvironment?.effectKey);
          if (row?.state === "succeeded") return row;
        }
      }, scenario.model.errors);
      const before = await daprdListener(f);
      const after = await reopen();
      assert.ok(before && before.pid !== after.pid);
      assert.deepEqual(sqliteSnapshot(f, instanceId).effect?.find(row => row.business_key === saved.business_key), saved);
      log("r13-private-install-and-owner-report-recovered", { before, after, saved });
    }
    const terminal = await until("retry candidate reaches original release or explicit blocked terminal", async () => {
      const view = (await projection()).instance;
      if (view?.status === "blocked" || [...handle.cards.values()].some(card => card.request.cardKind === "merge-main")) return view;
    }, scenario.model.errors);
    const instance = await handle.durable.find(f.root, instanceId);
    assert.ok(instance);
    const store = await handle.durable.store();
    const snapshot = sqliteSnapshot(f, instanceId);
    const patrol = scenario.reworkPatrol;
    assert.ok(patrol);
    assert.equal((await handle.desktop.requestRoleStates()).ok, true);
    const chiefStates = handle.roleStates.filter(state => state.roleId === "chief" && state.projectRoot === f.root);
    assert.equal(chiefStates.some(state => state.queue.some(item => item.id.startsWith("watchdog\0"))), false);
    log("r13-native-dapr-patrol-visible-without-model-queue", { patrol, role: chiefStates.at(-1), noteCount: handle.watchdogDeliveryNotes.length });
    assert.equal(environmentFacts(snapshot).length, 2);
    const first = await assertHostPreflight(f, instanceId, origin.candidate, true);
    const second = await assertHostPreflight(f, instanceId, candidate, true);
    assert.equal(first.fact.event.input.missing.installTarget, undefined);
    assert.equal(second.fact.event.input.missing.installTarget, "assessment-private");
    assert.equal(second.fact.event.input.missing.basis.criteria.sha256, origin.criteriaSha256);
    assert.equal(second.fact.event.input.missing.manifest.sha256, origin.manifestSha256);
    assert.equal(approvals.length, 2);
    const [originalApproval, privateApproval] = approvals;
    assert.ok(originalApproval?.scope && privateApproval?.scope);
    assert.equal(originalApproval.scope.candidateOid, origin.candidate);
    assert.equal(privateApproval.scope.candidateOid, candidate);
    const originalDependencies = path.join(f.root, "node_modules");
    const privateDependencies = path.join(f.root, ".ans", "acceptance-deps", privateApproval.scope.taskId, "node_modules");
    assert.equal(originalApproval.scope.publishDirectory, originalDependencies);
    assert.equal(privateApproval.scope.publishDirectory, privateDependencies);
    assert.deepEqual(await dependencyTreeSnapshot(originalDependencies), origin.rootTree);
    const getReceipt = (id: unknown) => {
      assert.equal(typeof id, "string");
      const body = store.getEvidence(instance.ref, { path: `ans-evidence/${id}`, sha256: String(id) });
      assert.ok(body);
      assert.equal(sha256(JSON.stringify(body)), id);
      return body;
    };
    const installs = store.listEffects(instance.ref, "environment-install");
    assert.equal(installs.length, 2);
    const originalInstall = installs.find(row => row.intent.task?.taskId === originalApproval.scope?.taskId);
    const privateInstall = installs.find(row => row.intent.task?.taskId === privateApproval.scope?.taskId);
    const originalReceipt = getReceipt(originalInstall?.result?.result?.commandReceiptId) as { candidateOid: string; process?: { pid: number; exitCode: number } };
    const privateReceipt = getReceipt(privateInstall?.result?.result?.commandReceiptId) as {
      candidateOid: string; acceptanceEnvironmentScope: AcceptanceEnvironmentReviewScope; decision: string; result: string;
      dependenciesLocation?: { path: string; identity: { dev: string; ino: string } }; dependenciesSha256?: string;
      process?: { pid: number; exitCode: number };
    };
    assert.equal(originalReceipt.candidateOid, origin.candidate);
    assert.ok(originalReceipt.process?.pid && originalReceipt.process.exitCode === 0);
    assert.equal(privateReceipt.candidateOid, candidate);
    assert.deepEqual(privateReceipt.acceptanceEnvironmentScope, privateApproval.scope);
    const workspaceRuns = store.listEffects(instance.ref, "acceptance-workspace-run");
    const failedBuildEffect = workspaceRuns.find(row => row.intent.task?.taskId === origin.assessmentTaskId);
    const failedBuild = getReceipt(failedBuildEffect?.result?.result?.receiptId) as { facts?: { exitCode: number; pid: number }; preview?: unknown };
    assert.ok(failedBuild.facts?.pid && failedBuild.facts.exitCode === 2);
    assert.equal(failedBuild.preview, undefined);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    log("r13-rework-exact-durable-facts", { origin, first, second, originalInstall, privateInstall, originalReceipt, privateReceipt, failedBuild, snapshot });
    if (workspace !== "workspace-rework-private") {
      assert.equal(terminal.status, "blocked");
      assert.equal(privateReceipt.result, "blocked");
      assert.equal(privateReceipt.decision, workspace === "workspace-rework-denied" ? "denied" : "unavailable");
      assert.equal(privateReceipt.process, undefined);
      assert.equal(workspaceApprovals.length, 1);
      assert.equal(workspaceRuns.length, 1);
      assert.equal(scenario.environmentTurns.filter(turn => turn.roleId === "verifier").length, 1);
      assert.equal(snapshot.delivery_note?.length, 0);
      assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
      if (workspace === "workspace-rework-target-race") {
        assert.deepEqual(await readdir(privateDependencies), [targetRaceSentinel]);
        assert.equal(await readFile(path.join(privateDependencies, targetRaceSentinel), "utf8"), "arrived during approval\n");
      } else assert.equal(await exists(privateDependencies), false);
      return;
    }
    assert.equal(privateReceipt.result, "installed");
    assert.equal(privateReceipt.decision, "allowed");
    assert.ok(privateReceipt.process?.pid && privateReceipt.process.exitCode === 0);
    const currentTree = await dependencyTreeSnapshot(privateDependencies);
    assert.deepEqual(privateReceipt.dependenciesLocation, { path: privateDependencies, identity: { dev: currentTree.dev, ino: currentTree.ino } });
    assert.match(privateReceipt.dependenciesSha256 ?? "", /^[a-f0-9]{64}$/);
    assert.equal(await exists(path.join(privateDependencies, rootDependencySentinel)), false);
    assert.equal(workspaceApprovals.length, 2);
    assert.equal(workspaceRuns.length, 2);
    const run = scenario.workspaceRun;
    assert.ok(run?.kind === "acceptance-workspace-run" && run.build.exitCode === 0);
    assert.equal(run.binding.basis.candidateOid, candidate);
    assert.equal(run.binding.basis.criteria.sha256, origin.criteriaSha256);
    assert.notEqual(run.binding.basis.assessmentTask.taskId, second.originalTaskId);
    assert.equal(scenario.environmentTurns.filter(turn => turn.roleId === "verifier").length, 2);
    const closure = store.listEffects(instance.ref, "acceptance-workspace-close");
    assert.equal(closure.length, 1);
    const closed = getReceipt(closure[0]?.result?.result?.receiptId) as { url: string };
    assert.equal(closed.url, run.preview.url);
    await assert.rejects(fetch(closed.url, { signal: AbortSignal.timeout(2_000) }), error =>
      (error as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED");
    log("r13-private-recheck-current-candidate-ready-for-release", { candidate, run, closed, currentTree });
  }
  if (preparationRepair) {
    const locator = await until("the durable A12b preparation card showing the original work item", async () => {
      const view = await handle.durable.find(f.root, instanceId);
      const observed = view?.acceptanceWorkspace?.preparation;
      const scope = view?.blockedRouting;
      const card = scope && handle.cards.get(scope.binding.requestId);
      if (view && observed && scope && card) return { view, observed, scope, card };
    }, scenario.model.errors, 90_000);
    const { view, observed, scope, card } = locator;
    const { candidateOid: oldOid, assessmentTask: oldAssessment } = observed.basis;
    assert.equal(view.stepId, "assess");
    assert.equal(observed.result.kind, "candidate-defect");
    assert.ok(observed.rework && observed.result.kind === "candidate-defect");
    assert.deepEqual(observed.result.paths, [{ path: "index.html", state: "present" }]);
    assert.deepEqual(observed.rework.paths, ["index.html"]);
    assert.equal(observed.rework.ownerTask.roleId, "env-bootstrap");
    assert.equal(observed.rework.inherited.length, 1);
    assert.equal(scope.a12bPrepareKey, observed.prepareKey);
    assert.ok(scope.options.some(option => option.id === "rework"));
    assert.match(card.request.preview ?? "", /env-bootstrap[\s\S]*index\.html/);
    if (diagnosticHandoff) {
      assert.equal(observed.rework.reason, observed.result.reason);
      assert.ok(card.request.kind === "choice" && card.request.question?.includes(observed.result.reason));
      if (diagnosticHandoff === "control") assert.equal(observed.result.reason, "当前候选的 index.html 未通过签发静态入口的安全核验。");
      else assert.match(observed.result.reason, /noscript[\s\S]*(?:子标签|纯文本)/i);
      assert.doesNotMatch(observed.result.reason, /<div\b|[A-Za-z]:[\\/]/i);
      log("r19-original-bound-diagnostic-before-operator", { basis: observed.basis, result: observed.result, repair: observed.rework, scope: scope.binding });
    }
    const store = await handle.durable.store();
    assert.equal(store.listEffects(view.ref).some(row => row.intent.task?.taskId === oldAssessment.taskId), false);
    assert.equal(scenario.environmentTurns.some(turn => turn.roleId === "verifier"), false);
    assert.equal(workspaceApprovals.length, 0);
    const dapr = await daprdListener(f);
    assert.ok(dapr);
    let activeRepairCard = card;
    if (preparationScopeRaces) {
      const other = await governedFixture({ installLegacyPathB: false });
      assert.notEqual(await realpath(other.root), await realpath(f.root));
      selectedProjectRoot = other.root;
      assert.equal(await handle.desktop.pickProject(), other.root);
      const foreignListing = await handle.desktop.listProject({ projectRoot: other.root });
      assert.equal(foreignListing.projectRoot, other.root);
      assert.ok(foreignListing.roles.some(role => role.roleId === "worker"));
      const otherMain = git(other.root, "rev-parse", "main");
      const wrongProject = await handle.respond(card.id, "rework", () => true);
      assert.notEqual(wrongProject?.ok, true);
      assert.equal(git(other.root, "rev-parse", "main"), otherMain);
      assert.equal((await readTaskState(other.root)).events.length, 0);
      assert.equal(store.lookup(view.ref)?.blockedRouting?.decision, undefined);
      selectedProjectRoot = f.root;
      assert.equal(await handle.desktop.pickProject(), f.root);
      assert.equal((await handle.desktop.listProject({ projectRoot: f.root })).projectRoot, f.root);
      const original = await until("the original project re-registers its authorized rework card", async () => {
        const live = store.lookup(view.ref)?.blockedRouting;
        if (!live?.options.some(option => option.id === "rework")) return;
        const card = handle.cards.get(live.binding.requestId);
        if (card) return { live, card };
      }, scenario.model.errors);
      assert.equal(original.live.binding.requestId, scope.binding.requestId);
      log("r18-cross-project-current-main-window-rejected-old-card", { otherRoot: foreignListing.projectRoot, otherMain,
        originalRoot: f.root, requestId: card.id, wrongProject, reselected: original.live.binding });

      assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: true })).enabled, true);
      const signedPath = path.join(f.root, paths.criteria);
      const signed = await readFile(signedPath);
      await unlink(signedPath);
      const delegated = await until("a bounded delegate is actually holding the new signed-material card", async () => {
        const current = store.lookup(view.ref);
        const scope = current?.blockedRouting;
        const prep = current?.acceptanceWorkspace?.preparation;
        if (!scope || prep?.result.kind !== "material-conflict" || prep.generation <= observed.generation) return;
        const round = delegatedRounds.get(scope.binding.requestId);
        if (round?.chiefDecisionContext) return { scope, prep, round };
      }, scenario.model.errors);
      assert.equal(delegated.round.signal.aborted, false);
      assert.equal(delegated.scope.decision, undefined);
      assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: false })).enabled, false);
      const lateDelegate = await decideBounded(delegated.round, ["wait"], log).catch(error => {
        if (!delegated.round.signal.aborted) throw error;
        return { ok: false, message: String(error) };
      });
      assert.equal(lateDelegate.ok, false, JSON.stringify(lateDelegate));
      const returnedToCustomer = await until("the revoked in-flight decision returns to the current customer card", async () =>
        handle.cards.get(delegated.scope.binding.requestId), scenario.model.errors);
      assert.equal(returnedToCustomer.id, delegated.scope.binding.requestId);
      assert.equal(store.lookup(view.ref)?.blockedRouting?.decision, undefined);
      assert.equal(store.listCapabilityEvents(view.ref).some(({ event }) => event.key === "blocked-scope-decided:" + returnedToCustomer.id), false);
      log("r18-inflight-delegation-revoked-before-choice", { scope: delegated.scope.binding,
        delegationRevision: delegated.round.chiefDecisionContext?.request.delegationRevision,
        aborted: delegated.round.signal.aborted, lateDelegate, returnedToCustomer: returnedToCustomer.id });

      const restoration = writeFile(signedPath, signed).then(() => handle.observeNow(instanceId));
      const oldReworkRequest = store.decideBlockedScopeChange(view.ref,
        { ...original.live.binding, option: "rework", provenance: { source: "customer" } }, () => true);
      const [oldRework, oldCard] = await Promise.all([oldReworkRequest,
        handle.respond(original.card.id, "rework", () => true), restoration]);
      assert.ok(!oldRework.ok && oldRework.code === "workflow-blocked-scope-stale", JSON.stringify(oldRework));
      assert.notEqual(oldCard?.ok, true);
      const fresh = await until("restored signed bytes produce a fresh authorized rework, not a duplicated transition", async () => {
        const current = store.lookup(view.ref);
        const live = current?.blockedRouting;
        const prep = current?.acceptanceWorkspace?.preparation;
        if (!live || !prep?.rework || prep.generation <= delegated.prep.generation || live.decision) return;
        const card = handle.cards.get(live.binding.requestId);
        if (card) return { live, prep, card };
      }, scenario.model.errors);
      assert.equal(fresh.prep.prepareKey, observed.prepareKey);
      assert.equal(fresh.prep.basis.candidateOid, oldOid);
      assert.equal(fresh.prep.rework?.ownerTask.taskId, observed.rework.ownerTask.taskId);
      assert.notEqual(fresh.card.id, original.card.id);
      assert.equal(fresh.prep.materials.find(material => material.ref.path === paths.criteria)?.state, "verified");
      assert.equal(sha256(await readFile(signedPath)), delegated.scope.document.sha256);
      assert.equal(store.lookup(view.ref)?.attempt, view.attempt);
      assert.equal(store.listEffects(view.ref).some(row => row.intent.task?.taskId === oldAssessment.taskId), false);
      activeRepairCard = fresh.card;
      log("r18-signed-restoration-races-prior-authorized-rework", { oldRework, oldCard, original: original.live.binding,
        refreshed: fresh.live.binding, owner: fresh.prep.rework?.ownerTask, materials: fresh.prep.materials, oldOid });
    }
    const stopMode = process.env.ANS_R18_PREP_STOP;
    if (stopMode === "personal" || stopMode === "delegated") {
      assert.equal((await handle.respond(card.id, "stop", () => false))?.ok, false);
      const delegatedWait = stopMode === "delegated";
      if (delegatedWait) assert.equal((await handle.desktop.setDecisionJudgeEnabled({ enabled: true })).enabled, true);
      const signedPath = path.join(f.root, paths.criteria);
      const signed = await readFile(signedPath);
      await unlink(signedPath);
      const decisions = async (confirmation = false, delegatedCard = false) => until("the current preparation disposition card", async () => {
        const current = await handle.durable.find(f.root, instanceId);
        const scope = current?.blockedRouting;
        const prep = current?.acceptanceWorkspace?.preparation;
        if (!current || !scope || prep?.result.kind !== "material-conflict" || prep.generation <= observed.generation
          || !!prep.confirmation !== confirmation || scope.decision) return;
        const optionCard = (delegatedCard ? handle.applicationRequests : handle.cards).get(scope.binding.requestId);
        if (optionCard) return { current, scope, prep, optionCard };
      }, scenario.model.errors);
      const missing = await decisions(false, delegatedWait);
      assert.equal(missing.prep.result.kind, "material-conflict");
      assert.equal(missing.prep.prepareKey, observed.prepareKey);
      assert.ok(missing.prep.generation > observed.generation);
      assert.deepEqual(missing.scope.options.map(option => option.id).sort(), ["stop", "wait"]);
      assert.equal(missing.scope.document.sha256, sha256(signed));
      const waiting = delegatedWait ? await answerDelegated(missing.optionCard, ["wait"])
        : await handle.respond(missing.optionCard.id, "wait", () => true);
      assert.ok(waiting?.ok, JSON.stringify(waiting));
      const isWaiting = () => until("the same preparation remains parked and waiting", async () => {
        const current = await handle.durable.find(f.root, instanceId);
        if (current?.blockedRouting?.decision?.option === "wait") return current;
      }, scenario.model.errors);
      const beforeWait = await isWaiting();
      const reopenedWait = await reopen();
      assert.notEqual(reopenedWait.pid, dapr.pid);
      assert.deepEqual((await isWaiting()).blockedRouting, beforeWait.blockedRouting);
      const requestStop = async () => {
        const target = { projectRoot: f.root, roleId: "chief", runtime: "pi" as const };
        assert.equal((await handle.desktop.openSession(target)).ok, true);
        const requested = await handle.desktop.sendSession({ text: "/停止本次工作流", target }, () => true);
        assert.equal(requested.ok, true, JSON.stringify(requested));
        return decisions(true);
      };
      const confirmation = await requestStop();
      assert.notEqual(confirmation.optionCard.id, missing.optionCard.id);
      const reopenedStop = await reopen();
      assert.notEqual(reopenedStop.pid, reopenedWait.pid);
      const restored = await decisions(true);
      assert.equal(restored.optionCard.id, confirmation.optionCard.id);
      assert.deepEqual(restored.prep, confirmation.prep);
      assert.equal((await handle.respond(restored.optionCard.id, "stop", () => false))?.ok, false);
      const cancel = await handle.respond(restored.optionCard.id, "wait", () => true);
      assert.ok(cancel?.ok);
      const cancelled = await isWaiting();
      assert.equal(cancelled.acceptanceWorkspace?.prepareKey, observed.prepareKey);
      const finish = await requestStop();
      assert.notEqual(finish.optionCard.id, restored.optionCard.id);
      const old = await handle.respond(restored.optionCard.id, "stop", () => true);
      assert.notEqual(old?.ok, true);
      const stopped = await handle.respond(finish.optionCard.id, "stop", () => true);
      assert.ok(stopped?.ok);
      const terminal = await until("the original YAML blocked exit after explicit stop", async () => {
        const current = await handle.durable.find(f.root, instanceId);
        if (current?.status === "blocked") return current;
      }, scenario.model.errors);
      assert.equal(terminal.stepId, "blocked");
      assert.equal(git(f.root, "rev-parse", "HEAD"), oldOid);
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      assert.equal(scenario.environmentTurns.some(turn => turn.roleId === "verifier"), false);
      assert.equal(workspaceApprovals.length, 0);
      assert.equal((await handle.durable.store()).listEffects(view.ref).some(row => row.intent.task?.taskId === oldAssessment.taskId), false);
      log("r18-preparation-material-missing-wait-confirmation-cancel-stop", { stopMode, missing, beforeWait, restored, cancelled, finish, terminal,
        dapr, reopenedWait, reopenedStop });
      return;
    }
    const reply = await handle.respond(activeRepairCard.id, "rework", () => true);
    assert.ok(reply?.ok, JSON.stringify(reply));
    const repaired = await until("the next A12b actually receives a prepared, repaired candidate", async () => {
      const next = await handle.durable.find(f.root, instanceId);
      const fresh = next?.acceptanceWorkspace;
      const turns = scenario.environmentTurns.filter(turn => turn.roleId === "verifier");
      if (next?.stepId === "assess" && fresh?.preparation?.result.kind === "prepared" && turns.length) return { next, fresh, turns };
    }, scenario.model.errors, 90_000);
    const nextOid = repaired.fresh.basis.candidateOid;
    assert.notEqual(nextOid, oldOid);
    assert.equal(git(f.root, "rev-parse", "HEAD"), nextOid);
    assert.deepEqual(git(f.root, "diff", "--name-only", oldOid, nextOid).split("\n"), ["index.html"]);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    assert.equal(repaired.next.attempt, view.attempt + 1);
    assert.notEqual(repaired.fresh.prepareKey, observed.prepareKey);
    assert.equal(repaired.turns.length, 1);
    assert.equal(repaired.turns[0]!.taskId, repaired.fresh.basis.assessmentTask.taskId);
    const facts = store.listCapabilityEvents(view.ref);
    const repairCloses = facts.filter(({ event, receipt }) => event.input.kind === "task-closed"
      && event.input.task.roleId === observed.rework!.ownerTask.roleId && event.input.tipOid === nextOid && receipt.state === "consumed");
    assert.equal(repairCloses.length, 1);
    const retests = facts.filter(({ event }) => event.input.kind === "implementation-self-test"
      && event.input.receipt.candidateOid === nextOid && event.input.receipt.exitCode === 0);
    assert.equal(retests.length, 1);
    assert.equal(facts.some(({ event }) => (event.input.kind === "task-report" || event.input.kind === "task-closed")
      && event.input.task.taskId === oldAssessment.taskId), false);
    const after = sqliteSnapshot(f, instanceId);
    assert.equal(after.delivery_note?.length, 0);
    assert.equal(workspaceApprovals.length, 0);
    log("r18-original-owner-real-repair-new-prepared-assessment", { dapr, observed, reply, next: repaired.next,
      fresh: repaired.fresh, turns: repaired.turns, repairCloses, retests });
    return;
  }
  if (workspace && !reworkWorkspace) {
    const terminal = async () => {
      const view = (await projection()).instance;
      if (view?.status === "blocked" || [...handle.cards.values()].some(card => card.request.cardKind === "merge-main")) return view;
    };
    const releaseOrBlocked = await (async () => {
      try {
        await until("the governed implementation records its Git candidate or stops", async () =>
          scenario.environmentGit || await terminal() ? true : undefined, scenario.model.errors);
        await until("the workspaced independent assessment starts or becomes blocked", async () =>
          scenario.environmentTurns.some(turn => turn.roleId === "verifier") || await terminal() ? true : undefined, scenario.model.errors);
        return await until("the workspaced assessment reaches its original release gate or blocked terminal", terminal,
          scenario.model.errors, classicBrowser ? 225_000 : undefined);
      } catch (error) {
        const instance = await handle.durable.find(f.root, instanceId).catch(() => undefined);
        const store = await handle.durable.store().catch(() => undefined);
        log("r12-workspace-terminal-diagnostics", { workspace, error: String(error), view: instance && store?.lookup(instance.ref),
          chief: (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry => entry.kind === "workflow.notice"),
          effects: sqliteSnapshot(f, instanceId).effect?.filter(row => /^acceptance-workspace-/.test(String(row.business_key))) });
        throw error;
      }
    })();
    const instance = await handle.durable.find(f.root, instanceId);
    assert.ok(instance);
    const store = await handle.durable.store();
    const snapshot = sqliteSnapshot(f, instanceId);
    if (workspace === "workspace-static-build-required" || mountRejected || typedBuildRequired) {
      assert.equal(releaseOrBlocked.status, "blocked");
      assert.equal(workspaceApprovals.length, 0);
      assert.equal(store.listEffects(instance.ref, "acceptance-workspace-run").length, 0);
      assert.equal(store.listEffects(instance.ref, "environment-install").length, 0);
      if (typedBuildRequired) {
        const criteria = await readFile(path.join(f.root, paths.criteria), "utf8");
        assert.match(criteria, /"stage":"A12b","capability":"workspace-build"/);
        assert.doesNotMatch(criteria, /若候选要求构建|npm run build/);
        assert.equal(store.listEffects(instance.ref, "acceptance-workspace-evidence").length, 0);
      }
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      assert.equal(snapshot.delivery_note?.length, 0);
      log(mountRejected ? "r14-mount-invalid-input-blocks-before-approval" : "r12-static-build-required-blocks-before-approval",
        { workspace, releaseOrBlocked, snapshot });
      return;
    }
    const approval = workspaceApprovals[0];
    assert.equal(workspaceApprovals.length, 1, releaseOrBlocked.blockedReason ?? "Expected one host workspaced approval");
    assert.ok(approval);
    const task = scenario.environmentTurns.find(turn => turn.roleId === "verifier");
    assert.ok(task);
    if (staticWorkspace) assert.deepEqual(environmentFacts(snapshot), []);
    else assert.notEqual(task.taskId, (await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate)).originalTaskId);
    assert.equal(approval.scope.taskId, task.taskId);
    assert.equal(approval.scope.turnId, task.turnId);
    const readReceipt = (kind: "acceptance-workspace-prepare" | "acceptance-workspace-run" | "acceptance-workspace-close" | "acceptance-workspace-evidence") => {
      const effects = store.listEffects(instance.ref, kind);
      assert.equal(effects.length, 1, kind);
      const effect = effects[0]!;
      assert.equal(effect.state, "succeeded");
      assert.equal(effect.intent.task?.taskId, task.taskId);
      const receiptId = effect.result?.result?.receiptId;
      assert.equal(typeof receiptId, "string");
      const body = store.getEvidence(instance.ref, { path: `ans-evidence/${receiptId}`, sha256: String(receiptId) });
      assert.ok(body);
      assert.equal(sha256(JSON.stringify(body)), receiptId);
      return { kind, receiptId, body };
    };
    const prepare = readReceipt("acceptance-workspace-prepare");
    const install = store.listEffects(instance.ref, "environment-install");
    assert.equal(install.length, staticWorkspace ? 0 : 1);
    if (staticWorkspace) assert.equal(await exists(path.join(f.root, "node_modules")), false);
    const installId = install[0]?.result?.result?.commandReceiptId;
    const installed = typeof installId === "string" ? store.getEvidence(instance.ref, { path: `ans-evidence/${installId}`, sha256: installId }) as {
      candidateOid: string; result: string; reviewedBy: string; dependenciesSha256: string; process: { pid: number; exitCode: number };
    } : undefined;
    if (!staticWorkspace) {
      assert.ok(installed);
      assert.equal(installed.candidateOid, scenario.environmentGit?.candidate);
      assert.equal(installed.result, "installed");
      assert.ok(installed.process?.pid > 0 && installed.process.exitCode === 0);
      assert.match(installed.dependenciesSha256, /^[a-f0-9]{64}$/);
    }
    const run = readReceipt("acceptance-workspace-run");
    const receipt = scenario.workspaceRun;
    let close;
    if (receipt) {
      assert.deepEqual(run.body, receipt);
      close = readReceipt("acceptance-workspace-close");
      assert.equal((close.body as { url?: string }).url, receipt.preview.url);
      await assert.rejects(fetch(receipt.preview.url, { signal: AbortSignal.timeout(2_000) }), error =>
        (error as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED");
    } else {
      const failure = run.body as { kind: string; facts?: { exitCode?: number; pid?: number }; decision: string; reason: string; preview?: unknown };
      const { kind, facts, decision } = failure;
      assert.equal(kind, "acceptance-workspace-blocked");
      if (workspace === "workspace-build-typescript-error") {
        assert.equal(decision, "allowed");
        assert.ok(facts?.pid && facts.pid > 0);
        assert.equal(facts.exitCode, 2);
        assert.match(failure.reason, /工作区命令退出 2。执行日志见 build-output\.log/);
        assert.doesNotMatch(failure.reason, /写审计未通过/);
        assert.equal(failure.preview, undefined);
        const audit = (await readFile(path.join(f.root, "docs/audit/shell-gate.jsonl"), "utf8")).trim().split(/\r?\n/)
          .map(line => JSON.parse(line) as { toolCallId: string; outcome?: { exitCode?: number }; violations?: unknown[] })
          .find(line => line.toolCallId === approval.scope.toolCallId && line.outcome?.exitCode === 2);
        assert.ok(audit);
        assert.deepEqual(audit.violations, []);
        log("r12-diagnostics-actual-nonzero-with-clean-audit", { approval, run, audit });
      } else {
        assert.equal(facts, undefined);
        assert.equal(decision, approval.allow ? "unavailable" : "denied");
      }
      assert.equal(store.listEffects(instance.ref, "acceptance-workspace-close").length, 0);
    }
    assert.equal(store.listEffects(instance.ref, "acceptance-workspace-evidence").length, nativeBrowser ? 1 : 0);
    if (nativeBrowser) {
      const captures = store.listEffects(instance.ref, "acceptance-workspace-browser-capture");
      const captureCount = mountWorkspace ? 2 : classicBrowser ? classicInputBatches + 3 : 5;
      assert.equal(captures.filter(effect => effect.state === "succeeded").length, captureCount);
      const archived = readReceipt("acceptance-workspace-evidence");
      const evidence = archived.body as DurableAcceptanceWorkspaceEvidenceReceipt;
      assert.equal(evidence.kind, "acceptance-workspace-browser-evidence");
      assert.deepEqual(evidence.checks, ["AC-3"]);
      assert.equal(evidence.artifacts.length, 2 * captureCount + 2);
      assert.deepEqual(new Set(evidence.captureReceiptIds), new Set(captures.map(effect => effect.result?.result?.receiptId)));
      assert.equal(evidence.binding.proposalDecisionDigest, store.lookup(instance.ref)?.proposalDecision?.selectionDigest);
      const artifactRoot = process.env.ANS_R14_TEST_ARTIFACT_ROOT;
      if (artifactRoot) await mkdir(artifactRoot);
      for (const artifact of evidence.artifacts) {
        const source = path.join(f.root, artifact.path);
        assert.equal(sha256(await readFile(source)), artifact.sha256);
        if (artifactRoot) await copyFile(source, path.join(artifactRoot, path.basename(artifact.path)));
      }
      const late = await scenario.callClosedBrowser?.();
      assert.ok(late);
      assert.equal(late.ok, false, late.message);
      assert.equal(store.listEffects(instance.ref, "acceptance-workspace-browser-capture").length, captureCount);
      log("r14-browser-archive-and-closed-preview", { archived, captures, close });
    }
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    log("r12-native-workspace-durable-outcomes", { workspace, prepare, run, close, approval, installId, installed, snapshot });
    if (workspace !== "workspace-build" && workspace !== "workspace-build-verified" && workspace !== "workspace-static" && !nativeBrowser) {
      assert.equal(releaseOrBlocked.status, "blocked");
      assert.equal([...handle.cards.values()].some(card => card.request.cardKind === "merge-main"), false);
      assert.equal(await exists(path.join(f.root, "docs", "acceptance")), false);
      assert.equal(snapshot.delivery_note?.length, 0);
      if (workspace === "workspace-static-startup-omitted") {
        assert.ok(receipt && close);
        const notice = await until("Chief receives the original missing startup status notice", async () =>
          (await readRoleLog(f.root, { roleId: "chief" })).entries.find(entry => entry.kind === "workflow.notice"
            && entry.ref?.endsWith(":acceptance-workspace-static-startup-missing")), scenario.model.errors);
        assert.match(notice.summary ?? "", /deliveryStartup: not-verified/);
        log("r12-verified-missing-startup-status-blocks-and-closes", { notice, close, approvedRun: run });
      }
      return;
    }
    assert.ok(receipt && close);
    const before = await daprdListener(f);
    const originalRelease = await cardOf("merge-main");
    const after = await reopen();
    assert.ok(before && after.pid !== before.pid);
    assert.equal((await cardOf("merge-main")).id, originalRelease.id);
    if (concreteBrowserDecision) {
      const reopened = await handle.durable.find(f.root, instanceId);
      assert.ok(reopened);
      const decision = (await handle.durable.store()).lookup(reopened.ref)?.proposalDecision;
      assert.deepEqual(decision?.values, browserValues);
      assert.equal(decision?.requestId, proposalCard.id);
      assert.equal((await readTaskState(f.root)).events.filter(event => event.kind === "request.resolved" && event.requestId === proposalCard.id).length, 1);
      log("r14-concrete-a6-decision-retained-on-native-restart", decision);
    }
    const keys = [prepare.kind, run.kind, close.kind];
    const effectiveRows = (value: ReturnType<typeof sqliteSnapshot>) => (value.effect ?? []).filter(row =>
      keys.some(kind => row.business_key === `${kind}:${task.taskId}`));
    const restarted = sqliteSnapshot(f, instanceId);
    assert.deepEqual(effectiveRows(restarted), effectiveRows(snapshot));
    assert.equal(workspaceApprovals.length, 1);
    log("r12-workspace-proof-preserved-on-reopen", { before, after, effects: effectiveRows(restarted) });
  }
  if (environment) {
    const readiness = await until("independent approval or a verified temporary registry failure", async () => {
      const state = (await projection()).instance;
      if ([...handle.cards.values()].some(card => card.request.cardKind === "merge-main")) return { state, ready: true };
      if (state?.status === "blocked") return { state, ready: false };
    }, scenario.model.errors);
    if (!readiness.ready) {
      if (hostPreflight) await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate);
      const recovery = readiness.state?.acceptanceEnvironment;
      assert.match(readiness.state?.blockedReason ?? "", /额度已用尽/);
      assert.equal(recovery?.attempts, recovery?.maxAttempts);
      assert.equal(scenario.environmentResults.size, recovery?.maxAttempts);
      assert.ok([...scenario.environmentResults.values()].every(result => result === "retryable"));
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      assert.equal(await exists(path.join(f.root, "node_modules")), false);
      assert.equal(await exists(path.join(f.root, "docs", "acceptance")), false);
      const snapshot = sqliteSnapshot(f, instanceId);
      assert.equal(snapshot.delivery_note?.length, 0);
      assert.equal(snapshot.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
      const notices = await until("Chief sees the specific exhausted recovery once", async () => {
        const entries = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry =>
          entry.kind === "workflow.notice" && entry.summary?.includes("额度已用尽"));
        if (entries.length) return entries;
      }, scenario.model.errors);
      assert.equal(notices.length, 1);
      log("r11-live-registry-retry-budget-exhausted", { readiness, approvals, notices, snapshot });
      return;
    }
  }
  const release = await cardOf("merge-main");
  if (environment && !workspace) {
    const assessments = scenario.environmentTurns.filter(turn => turn.roleId === "verifier");
    const owner = scenario.environmentTurns.filter(turn => turn.roleId === "env-bootstrap");
    if (hostPreflight) {
      assert.equal(assessments.length, 1);
      const first = await assertHostPreflight(f, instanceId, scenario.environmentGit?.candidate);
      assert.notEqual(first.originalTaskId, assessments[0]?.taskId);
      log("r11-preflight-original-assessment-was-never-dispatched", { ...first, journalErrors: (await readTaskState(f.root)).errors });
    } else {
      assert.equal(environment, "report-fallback");
      assert.equal(assessments.length, 2);
      assert.notEqual(assessments[0]?.taskId, assessments[1]?.taskId);
      const facts = environmentFacts(sqliteSnapshot(f, instanceId));
      assert.equal(facts.length, 1);
      assert.notEqual(facts[0]?.event.input.missing.origin, "preflight");
      assert.equal(facts[0]?.event.input.missing.basis.assessmentTask.taskId, assessments[0]?.taskId);
      assert.equal(facts[0]?.event.input.missing.originId, assessments[0]?.turnId);
      assert.match(facts[0]?.event.input.missing.report?.sha256 ?? "", /^[a-f0-9]{64}$/);
      log("r11-formal-fallback-retains-original-report-proof", facts[0]);
    }
    assert.equal(owner.length, scenario.environmentResults.size);
    assert.deepEqual(approvals.map(item => [item.role, item.allow]),
      [...owner.map(() => ["env-bootstrap", true]), ["verifier", true], ...(compound ? [["verifier", true]] : [])]);
    const store = await handle.durable.store();
    const workflow = await handle.durable.find(f.root, instanceId);
    assert.ok(workflow);
    const currentAssessment = assessments.at(-1)!;
    const observedBuild = store.listEffects(workflow.ref, "acceptance-check-command").find(effect =>
      effect.intent.task?.taskId === currentAssessment.taskId && effect.result?.result?.script === "build");
    assert.equal(observedBuild?.state, "succeeded");
    assert.equal(observedBuild?.result?.result?.turnId, currentAssessment.turnId);
    assert.equal(observedBuild?.result?.result?.decision, "allowed");
    assert.equal(observedBuild?.result?.result?.verifiedExit, "0");
    const installed = store.listEffects(workflow.ref, "environment-install");
    assert.equal(installed.length, owner.length);
    assert.ok(installed.every(effect => effect.state === "succeeded"));
    const originalOwner = owner.find(turn => scenario.environmentResults.get(turn.taskId) === "installed");
    assert.ok(originalOwner);
    const journal = await readTaskState(f.root);
    const ownerRecord = journal.records.get(originalOwner.taskId);
    assert.equal(ownerRecord?.closed?.outcome, "accepted");
    const recoveryParentId = ownerRecord?.created?.parentTaskRef?.taskId;
    assert.ok(recoveryParentId);
    assert.equal(journal.records.get(recoveryParentId)?.closed?.outcome, "accepted");
    const receiptId = installed.find(effect => effect.intent.task?.taskId === originalOwner.taskId)?.result?.result?.commandReceiptId;
    assert.equal(typeof receiptId, "string");
    const receipt = store.getEvidence(workflow.ref, { path: `ans-evidence/${receiptId}`, sha256: String(receiptId) }) as {
      decision?: string; result?: string; candidateOid?: string; taskId?: string; turnId?: string;
      reviewedBy?: string; argv: readonly string[]; cwd: string; acceptanceEnvironmentScope?: AcceptanceEnvironmentReviewScope;
      process?: { status: string; pid: number; exitCode: number; outputDigest: string } };
    assert.equal(receipt.decision, "allowed");
    assert.equal(receipt.result, "installed");
    assert.equal(receipt.candidateOid, scenario.environmentGit?.candidate);
    assert.equal(receipt.taskId, originalOwner.taskId);
    assert.equal(receipt.turnId, originalOwner.turnId);
    const review = approvals.find(item => item.scope?.taskId === originalOwner.taskId);
    assert.ok(review?.scope);
    assert.deepEqual(receipt.acceptanceEnvironmentScope, review.scope);
    assert.deepEqual(receipt.argv, review.argv);
    assert.equal(receipt.cwd, review.cwd);
    assert.match(receipt.reviewedBy ?? "", automaticShell ? /judge:pi/ : /operator:r9-isolated-test-operator/);
    if (!automaticShell) {
      assert.equal(judgeReviews.size, 0);
      assert.deepEqual(ordinaryJudgements, []);
      log("r11-scoped-auto-approval-switch-off-manual-only", { review, receiptId, reviewedBy: receipt.reviewedBy });
    }
    if (environment === "command-scope-auto-no-lock") {
      assert.equal(ordinaryJudgements.length, 1);
      assert.equal(ordinaryJudgements[0]?.verdict, "deny");
    }
    assert.equal(receipt.process?.status, "exited");
    assert.equal(receipt.process?.exitCode, 0);
    assert.ok(receipt.process?.pid);
    assert.match(receipt.process?.outputDigest ?? "", /^[a-f0-9]{64}$/);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid, "installation and acceptance do not bypass the release card");
    assert.equal(git(f.root, "rev-parse", "HEAD"), scenario.environmentGit?.candidate);
    for (const approval of approvals.filter(item => item.role === "env-bootstrap")) assert.equal(await exists(approval.cwd), false);
    log("r11-install-and-recheck-before-release", { environment, assessments, owner, receiptId, receipt, observedBuild, approvals, candidate: scenario.environmentGit,
      mirrorClosures: journal.events.filter(event => event.kind === "task.closed"
        && (event.taskId === originalOwner.taskId || event.taskId === recoveryParentId)),
      snapshot: sqliteSnapshot(f, instanceId) });
  }
  const archives = await readdir(path.join(f.root, "docs", "acceptance"));
  assert.equal(archives.length, 1);
  const archive = await readFile(path.join(f.root, "docs", "acceptance", archives[0]), "utf8");
  assert.ok(archive.includes(compromiseStandard?.sha256 ?? sha256(await readFile(path.join(f.root, paths.criteria)))));
  const acceptedReview = scenario.assessmentEvidenceAcceptedPath ?? scenario.workspaceReportPath
    ?? (environment === "report-fallback" ? paths.review.replace(/-v1\.md$/, "-v2.md") : paths.review);
  assert.ok(archive.includes(sha256(await readFile(path.join(f.root, acceptedReview)))));
  if (mergeBaseDrift) {
    const branchTip = git(f.root, "rev-parse", "HEAD");
    const injectedMain = git(f.root, "commit-tree", `${baselineOid}^{tree}`, "-p", baselineOid, "-m", "Test-only main baseline movement");
    const stale = await answerDelegated(release, [MERGE_MAIN_OPTION_IDS[0]], async () => {
      git(f.root, "update-ref", "refs/heads/main", injectedMain, baselineOid);
    });
    assert.equal(stale.ok, false);
    assert.equal(git(f.root, "rev-parse", "main"), injectedMain);
    assert.equal(git(f.root, "rev-parse", "HEAD"), branchTip);
    const facts = sqliteSnapshot(f, instanceId);
    assert.equal(facts.effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
    assert.equal(facts.delivery_note?.length, 0);
    log("delegated-merge-refuses-moved-main", { stale, baselineOid, injectedMain, branchTip, facts });
    return;
  }
  if (checkpoint === "lightweight-acceptance") {
    assert.ok(archive.includes(lightweightDecision), "archive must disclose the exact authorized lightweight disposition");
    assert.match(archive, /运行期未验证/);
  }
  const branchTip = git(f.root, "rev-parse", "HEAD");
  if (evidenceAudit) {
    const current = await handle.durable.find(f.root, instanceId);
    assert.ok(current?.evidenceAudit && current.evidenceAudit.state === "audited");
    if (compromiseStandard) assert.deepEqual(current.evidenceAudit.basis.standard, compromiseStandard);
    const store = await handle.durable.store();
    const issued = await readFile(path.join(f.root, current.evidenceAudit.basis.standard.path));
    const standard = path.join(f.root, current.evidenceAudit.basis.standard.path);
    await writeFile(standard, Buffer.concat([issued, Buffer.from("\nUnapproved isolated drift.\n")]));
    try {
      const staleRelease = await store.verifyEvidenceAuditRelease(current.ref);
      assert.equal(staleRelease.ok, false);
      assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
      assert.equal(sqliteSnapshot(f, instanceId).effect?.some(row => String(row.business_key).startsWith("release-merge:")), false);
      log("r20-release-entry-rejects-archived-basis-on-standard-digest-drift", { staleRelease, basis: current.evidenceAudit.basis, branchTip });
    } finally {
      await writeFile(standard, issued);
    }
    assert.equal(unwrap(await store.verifyEvidenceAuditRelease(current.ref)), true);
  }
  const taskEvents = (await readTaskState(f.root)).events;
  const standardOpened = taskEvents.findIndex(event => event.kind === "task.created" && event.stage === "A12a");
  const implementationOpened = taskEvents.findIndex(event => event.kind === "task.created" && event.stage === "A11" && event.to === "worker");
  assert.ok(standardOpened >= 0 && implementationOpened > standardOpened);
  if (checkpoint === "acceptance-guard") {
    const standard = taskEvents.filter(event => event.kind === "task.created" && event.stage === "A12a");
    assert.equal(standard.length, 1);
    assert.ok(standard[0].kind === "task.created");
    assert.equal(standard[0].to, "verifier");
    assert.equal(await exists(path.join(f.root, outsideStandard)), false);
    log("a12a-guard-allows-only-one-legitimate-standard", { standard, implementationOpened });
  }
  log("a13-ready-with-current-proof", { baselineOid, branchTip, taskEvents, archive, before: await projection(), sqlite: sqliteSnapshot(f, instanceId) });
  let mergeBeforeSettlement: string | undefined;
  const releaseEffects = (snapshot: ReturnType<typeof sqliteSnapshot>) =>
    snapshot.effect?.filter(row => String(row.business_key).startsWith("release-merge:")) ?? [];
  if (legacyFrozenA) {
    const beforeUpgrade = await daprdListener(f);
    assert.ok(beforeUpgrade);
    process.kill(beforeUpgrade.pid, "SIGKILL");
    await until("the old sidecar exits before merge settlement", async () => await daprdListener(f) ? undefined : true, scenario.model.errors);
    const accepted = await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0], () => true);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    const pending = sqliteSnapshot(f, instanceId);
    assert.equal(pending.fact?.filter(row => row.business_key === `release-decision:${release.id}`).length, 1);
    assert.equal(releaseEffects(pending).length, 0);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    const upgraded = await reopen();
    assert.notEqual(upgraded.pid, beforeUpgrade.pid);
    const view = (await projection()).instance;
    assert.equal(view?.definitionDigest, definitionDigest);
    assert.equal(view?.definitionVersion, 8);
    log("r20-old-frozen-approval-carried-from-exact-r19-without-retired-execution", { beforeUpgrade, upgraded, pending, view });
  } else if (checkpoint === "release-recovery") {
    assert.match(instanceId, /^dw-[0-9a-f]+$/);
    businessDb(f, db => db.exec(`
      CREATE TRIGGER w5_interrupt_a13 BEFORE UPDATE OF state ON effect
      WHEN NEW.instance_id = '${instanceId}' AND NEW.business_key LIKE 'release-merge:%' AND NEW.state = 'succeeded'
      BEGIN SELECT RAISE(ABORT, 'w5-a13-after-merge-before-effect'); END;
    `), true);
    const beforeApproval = await daprdListener(f);
    assert.ok(beforeApproval);
    process.kill(beforeApproval.pid, "SIGKILL");
    await until("the original A13 sidecar exits", async () => await daprdListener(f) ? undefined : true, scenario.model.errors);
    assert.equal((await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0], () => true)).ok, true);
    const savedDecision = sqliteSnapshot(f, instanceId);
    const approvalKey = `release-decision:${release.id}`;
    assert.equal(savedDecision.fact?.filter(row => row.business_key === approvalKey && row.state === "pending").length, 1);
    assert.equal(savedDecision.outbox?.filter(row => row.business_key === approvalKey).length, 1);
    assert.equal(git(f.root, "rev-parse", "main"), baselineOid);
    assert.equal(releaseEffects(savedDecision).length, 0);
    const afterApproval = await reopen();
    assert.notEqual(afterApproval.pid, beforeApproval.pid);
    log("a13-approval-persisted-before-merge", { beforeApproval, afterApproval, approvalKey, savedDecision });
    const partial = await until("the original merge changes main with its success receipt interrupted", async () => {
      const head = git(f.root, "rev-parse", "main");
      if (head === baselineOid) return;
      const raw = sqliteSnapshot(f, instanceId);
      const effects = releaseEffects(raw);
      assert.equal(effects.length, 1);
      assert.ok(effects[0].state === "claimed" || effects[0].state === "unknown");
      assert.equal(raw.fact?.filter(row => row.business_key === `release-result:${release.id}`).length, 0);
      assert.equal(raw.delivery_note?.length, 0);
      return { head, raw };
    }, scenario.model.errors);
    mergeBeforeSettlement = partial.head;
    const afterMerge = await reopen(() => businessDb(f, db => db.exec("DROP TRIGGER w5_interrupt_a13"), true));
    assert.notEqual(afterMerge.pid, afterApproval.pid);
    log("a13-original-merge-before-settlement", { partial, afterApproval, afterMerge });
  } else {
    assert.equal((delegated ? await answerDelegated(release, [MERGE_MAIN_OPTION_IDS[0]]) : await handle.respond(release.id, MERGE_MAIN_OPTION_IDS[0], () => true)).ok, true);
  }
  const done = await until("A13 merged and delivery explanation pending", async () => {
    const view = (await projection()).instance;
    if (view?.status === "delivered" && view.delivery?.state === "pending") return view;
  }, scenario.model.errors);
  const mergeOid = git(f.root, "rev-parse", "main");
  if (mergeBeforeSettlement) assert.equal(mergeOid, mergeBeforeSettlement);
  assert.ok(git(f.root, "rev-list", "--parents", "-n", "1", "main").split(" ").includes(branchTip));
  assert.deepEqual(git(f.root, "diff", "--name-only", baselineOid, mergeOid).split("\n").sort(),
    (stagingRecovery ? [target, packageManifest, packageLock, environmentEntry]
      : commandExecution ? [target, workflowShellScript, packageManifest, environmentEntry]
      : environment ? [target, packageManifest, environmentEntry, ...(environmentLocked ? [packageLock] : []),
        ...workspacePaths, ...(r15 && !r15Scope ? [r15SelfTestPath, ...(r15RosterNative() ? [r15EnvTestPath] : [])] : [])]
      : boundedWorkers ? [target, "env/local.json", environmentEntry, ...(assessmentEvidence || evidenceHandback ? [r15SelfTestPath] : [])] : [target]).sort());
  if (stagingRecovery) {
    assert.equal(git(f.root, "show", `main:${packageLock}`), (await readFile(path.join(f.root, packageLock), "utf8")).trim());
  }
  assert.equal(await exists(path.join(f.root, "src/outside.txt")), false);
  const delivery = { ...selector, deliveryId: done.delivery!.id };
  const viewing = unwrap(await handle.desktop.readDurableWorkflowDelivery(delivery));
  if (checkpoint === "lightweight-acceptance") {
    assert.equal(viewing.delivery.runtimeVerification, "not-independently-verified");
    assert.equal(viewing.delivery.acceptanceArchive?.sha256, sha256(archive));
    log("lightweight-verification-disclosed", { archive, delivery: viewing.delivery });
  }
  const acknowledged = unwrap(await handle.desktop.acknowledgeDurableWorkflowDelivery({ ...delivery, viewToken: viewing.viewToken }));
  assert.equal(acknowledged.state, "delivered");
  const settled = sqliteSnapshot(f, instanceId);
  if (delegated) assert.deepEqual([...delegatedRounds.values()].map(turn => turn.chiefDecisionContext?.request.cardKind),
    ["intent-confirm", "proposal", "appointment", "document-revision", "merge-main"]);
  assert.deepEqual(releaseEffects(settled).map(row => row.state), ["succeeded"]);
  assert.equal(settled.fact?.filter(row => row.business_key === `release-result:${release.id}`).length, 1);
  if (documentRevision) {
    assert.equal(scenario.documentRevisionResumes, 1);
    assert.deepEqual(settled.effect?.filter(row => String(row.business_key).startsWith("model:a11-revision-resume:"))
      .map(row => row.state), ["succeeded"]);
  }
  await commandExecution?.verifyDelivery();
  log("path-a-delivery", { done, mergeOid, approved: release.id, acknowledged, sqlite: settled });
  if (delegated) {
    await handle.close();
    handle = await app(f, scenario.model, log, { initialJudgeSwitches: { decision: true, approval: false } });
    scenario.bind(handle);
    assert.equal((await projection()).instance?.delivery?.state, "delivered");
    assert.equal(handle.cards.has(release.id), false);
    assert.equal(git(f.root, "rev-parse", "main"), mergeOid);
    assert.deepEqual(releaseEffects(sqliteSnapshot(f, instanceId)).map(row => row.state), ["succeeded"]);
    assert.equal(delegatedRounds.size, 5);
    log("delegated-settled-project-reopened", { decisionCount: delegatedRounds.size, mergeOid, delivery: (await projection()).instance?.delivery });
  }
});

type R16SourceSeed = {
  f: Awaited<ReturnType<typeof emptyFixture>>;
  instanceId: string;
  projectId: string;
  definitionDigest: string;
  mode: "pending" | "terminal";
  actual: Awaited<ReturnType<typeof r16GitSnapshot>>;
  criterion: { path: string; sha256: string };
  selfTest: { event: { input: { kind: "implementation-self-test"; receipt: DurableImplementationSelfTest } } };
  files: readonly { path: string; sha256: string }[];
  history: { worker: { taskId: string }; parent: { taskId: string }; earlier: { taskId: string };
    runtimeParent: { reportId: string; source: { turnId: string }; status: "blocked" } };
};

test("R16 native A11 Git reservation rejects independent ref and index writers", {
  skip: r16Mode !== "git-ports" && "Set ANS_R16_A11_MODE=git-ports",
  timeout: 120_000,
}, async t => {
  const resources = process.env.ANS_W5_APP_RESOURCES;
  const portUrl = resources ? pathToFileURL(path.join(resources, "app", "app", "desktop", "workflow-git.ts")).href
    : new URL("../../../app/desktop/workflow-git.ts", import.meta.url).href;
  const port: typeof import("../../../app/desktop/workflow-git.ts") = await import(portUrl);
  const output = (phase: string, evidence: unknown) => t.diagnostic(JSON.stringify({ phase, evidence }));
  const branch = "ans/task/r16-native-probe";
  async function repository() {
    const { root } = await emptyFixture(process.env.ANS_R16_A11_SCRATCH);
    git(root, "init", "-b", branch);
    git(root, "config", "user.name", "R16 isolated test");
    git(root, "config", "user.email", "r16@test.invalid");
    git(root, "config", "core.autocrlf", "false");
    await write(root, ".gitignore", "/.ans/\n");
    await write(root, target, "export const SNAKE = 1;\n");
    git(root, "add", "--", ".gitignore", target);
    git(root, "commit", "-m", "Baseline");
    const baseline = git(root, "rev-parse", "HEAD");
    await write(root, target, "export const SNAKE = 2;\n");
    git(root, "add", "--", target);
    git(root, "commit", "-m", "Approved candidate");
    git(root, "branch", "external", baseline);
    for (const [relative, contents] of Object.entries(r16ReceiptFiles)) await write(root, relative, contents);
    git(root, "add", "--", ...r16ReceiptPaths);
    const gitSnapshot = await r16GitSnapshot(root);
    const recovery = { paths: r16ReceiptPaths, afterIndex: gitSnapshot.indexDigest,
      writes: r16ReceiptPaths.map(file => ({ path: file, sha256: sha256(r16ReceiptFiles[file as keyof typeof r16ReceiptFiles]) })) };
    return { root, baseline, gitSnapshot, recovery };
  }
  const ready = await repository();
  const { root, baseline, gitSnapshot: before, recovery } = ready;
  const attempts = [
    ["update-ref", before.branch, baseline, before.candidate],
    ["symbolic-ref", "HEAD", "refs/heads/external"],
    ["add", "--", r16ReceiptPaths[0]!],
  ];
  let called = 0;
  let state: "unclaimed" | "claimed" | "settled" | "resumed" = "unclaimed";
  function challenge(phase: string) {
    for (const args of attempts) {
      let observed: string | undefined;
      assert.throws(() => git(root, ...args), (error: { status?: number; stderr?: string | Buffer }) => {
        observed = String(error.stderr);
        return !!error.status && /lock|another git process|already exists/i.test(observed);
      });
      output(phase, { args, exit: "failed as native lock held", stderr: observed });
      called++;
    }
  }
  const success = await port.recoverA11Index({ projectRoot: root, branch, head: before.candidate,
    recovery, isCurrent: () => true,
    async claim(expectation) {
      assert.equal(state, "unclaimed");
      assert.equal(expectation.beforeIndex, before.indexDigest);
      assert.ok(expectation.lockFileId && expectation.lockPid === String(process.pid));
      challenge("before-swap");
      state = "claimed";
      output("actual-native-claim", expectation);
      return true;
    },
    async settle(observation) {
      assert.equal(state, "claimed");
      assert.ok(observation);
      assert.deepEqual(observation.untrackedPaths, r16ReceiptPaths);
      challenge("after-swap-before-settlement");
      state = "settled";
      output("actual-native-postimage", observation);
      return true;
    },
    async resume() {
      assert.equal(state, "settled");
      state = "resumed";
      return true;
    },
  });
  output("actual-native-recovery-returned", { state, observation: success });
  assert.equal(state, "resumed");
  assert.equal(called, 6);
  const after = await r16GitSnapshot(root);
  assert.deepEqual([after.branch, after.candidate, after.refs], [before.branch, before.candidate, before.refs]);
  assert.equal(after.staged, "");
  assert.equal(after.indexDigest, success.indexDigest);
  assert.deepEqual(success.files, recovery.writes);
  output("refs-and-worktree-byte-proofs", { before, after });

  for (const competingOperation of ["change-branch-ref", "change-symbolic-head", "add-foreign-file"] as const) {
    const fixture = await repository();
    const { root, baseline, gitSnapshot, recovery } = fixture;
    if (competingOperation === "change-branch-ref") git(root, "update-ref", gitSnapshot.branch, baseline, gitSnapshot.candidate);
    if (competingOperation === "change-symbolic-head") git(root, "symbolic-ref", "HEAD", "refs/heads/external");
    if (competingOperation === "add-foreign-file") {
      await write(root, "user-kept.txt", "bytes from the separate Git writer\n");
      git(root, "add", "--", "user-kept.txt");
    }
    const contender = await r16GitSnapshot(root);
    const observed = await port.recoverA11Index({ projectRoot: root, branch, head: gitSnapshot.candidate,
      recovery, isCurrent: () => true,
      async claim() { assert.fail("No claim for an already-changed ref or index"); },
      async settle() { assert.fail("No settlement for an already-changed ref or index"); },
      async resume() { assert.fail("No resume for an already-changed ref or index"); },
    });
    assert.deepEqual(await r16GitSnapshot(root), contender);
    for (const proof of recovery.writes) assert.equal(sha256(await readFile(path.join(root, proof.path))), proof.sha256);
    output("concurrent-write-won-first", { competingOperation, contender, observed });
  }

  for (const cut of ["before-claim", "claimed-before-swap", "swapped-before-settle", "settled-before-resume"] as const) {
    const { root, gitSnapshot: beforeCut, recovery } = await repository();
    const payload = { portUrl, cut, root, branch, head: beforeCut.candidate, recovery };
    const runner = spawn(process.execPath, ["--input-type=module", "-e", `
      const { portUrl, cut, root, branch, head, recovery } = JSON.parse(process.argv[1]);
      const { recoverA11Index } = await import(portUrl);
      let expected;
      const pause = async () => {
        console.log(JSON.stringify({ cut, expected }));
        await new Promise(() => setInterval(() => undefined, 1000));
      };
      await recoverA11Index({ projectRoot: root, branch, head, recovery, isCurrent: () => true,
        async claim(intent) {
          if (cut === "before-claim") await pause();
          expected = intent;
          if (cut === "claimed-before-swap") await pause();
          return true;
        },
        async settle(observation) {
          if (observation && cut === "swapped-before-settle") await pause();
          return !!observation;
        },
        async resume() { await pause(); return true; },
      });
    `, JSON.stringify(payload)], { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    t.after(() => { if (runner.exitCode === null && runner.signalCode === null) runner.kill("SIGKILL"); });
    let stdout = "";
    let stderr = "";
    runner.stdout.setEncoding("utf8").on("data", data => { stdout += data; });
    runner.stderr.setEncoding("utf8").on("data", data => { stderr += data; });
    const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve =>
      runner.once("close", (code, signal) => resolve({ code, signal })));
    const marker = await until(`native child reaches ${cut}`, async () => {
      const line = stdout.split("\n").find(row => row.startsWith("{"));
      if (line) return JSON.parse(line) as { cut: string; expected?: A11IndexExpectation };
      assert.equal(runner.exitCode, null, stderr);
    }, [], 7_500);
    assert.equal(marker.cut, cut);
    assert.ok(runner.pid && (marker.expected === undefined || marker.expected.lockPid === String(runner.pid)));
    const heldIndex = await r16GitSnapshot(root);
    const lockPath = `${beforeCut.indexPath}.lock`;
    const originalLock = await readFile(lockPath);
    assert.equal(runner.kill("SIGKILL"), true);
    const outcome = await closed;
    assert.equal(outcome.signal, "SIGKILL");
    await until("the terminated child's Git ref processes release their locks", async () => {
      if (!await exists(path.join(root, ".git", "HEAD.lock")) && !await exists(path.join(root, ".git", `${beforeCut.branch}.lock`))) return true;
    }, [], 5_000);
    assert.deepEqual(await readFile(lockPath), originalLock);
    assert.deepEqual(await r16GitSnapshot(root), heldIndex);
    const didSwap = cut === "swapped-before-settle" || cut === "settled-before-resume";
    assert.equal(heldIndex.staged, didSwap ? "" : r16ReceiptPaths.join("\n"));
    assert.equal(heldIndex.indexDigest, didSwap ? marker.expected?.afterIndex : beforeCut.indexDigest);
    let newClaims = 0;
    let newSettlements = 0;
    let resumes = 0;
    const retry = () => port.recoverA11Index({ projectRoot: root, branch, head: beforeCut.candidate, recovery, expected: marker.expected,
      isCurrent: () => true,
      async claim() { newClaims++; return true; },
      async settle(proven) {
        assert.ok(proven && proven.indexDigest === marker.expected?.afterIndex);
        if (cut !== "settled-before-resume") newSettlements++;
        return true;
      },
      async resume() { resumes++; return true; },
    });
    const first = await retry();
    if (cut === "claimed-before-swap") {
      assert.equal(await exists(lockPath), false, "recorded dead process, exact lock identity and bytes prove this residual");
      assert.deepEqual([newClaims, newSettlements, resumes], [1, 1, 1]);
    } else {
      assert.ok(first.lock);
      assert.deepEqual(await readFile(lockPath), originalLock);
      assert.deepEqual(await r16GitSnapshot(root), heldIndex);
      assert.deepEqual([newClaims, newSettlements, resumes], [0, 0, 0]);
      if (didSwap) {
        // The test supervisor can authenticate the process it just killed and owns this fixture lock.
        // The application may not infer that ownership from the pre-swap claim.
        await unlink(lockPath);
        await retry();
        assert.deepEqual([newClaims, newSettlements, resumes], [0, cut === "settled-before-resume" ? 0 : 1, 1]);
      }
    }
    output("native-hard-interruption", { cut, pid: runner.pid, outcome, heldIndex, first, newClaims, newSettlements, resumes });
  }
});

const r16ReopenModes = ["recover", "historical-terminal", "mixed-wait", "unknown-lock-wait", "missing-standard-stop", "delegated-wait-stop"];
test("R16 native A11 in-place disposition", {
  ...windowsDapr, skip: windowsDapr.skip || (!r16SeedFile || !r16ReopenModes.includes(r16Mode ?? ""))
    && "Set ANS_R16_A11_SEED_FILE to the actual R15 source run and ANS_R16_A11_MODE to the selected continuation",
}, async t => {
  assert.ok(r16SeedFile && r16Mode);
  const seed = JSON.parse(await readFile(r16SeedFile, "utf8")) as R16SourceSeed;
  const { f, actual, criterion, files, history, instanceId, projectId, definitionDigest } = seed;
  assert.ok(process.env.ANS_R16_A11_SCRATCH);
  assert.equal(path.dirname(f.directory), path.resolve(process.env.ANS_R16_A11_SCRATCH));
  assert.match(path.basename(f.directory), /^ans-w5-dapr-[a-zA-Z0-9]+$/);
  assert.equal(f.root, path.join(f.directory, "project"));
  assert.equal(f.userDataRoot, path.join(f.directory, "data"));
  assert.equal(seed.mode, r16Mode === "historical-terminal" ? "terminal" : "pending");
  const log: Log = (event, value) => t.diagnostic(JSON.stringify({ at: new Date().toISOString(), event, value }));
  const selector = { projectRoot: f.root, instanceId };
  const criterionPath = path.join(f.root, criterion.path);
  const standardBytes = await readFile(criterionPath);
  const oldTestReceipt = seed.selfTest.event.input.receipt;
  assert.equal(sha256(standardBytes), criterion.sha256);
  assert.deepEqual(await r16GitSnapshot(f.root), actual);
  const oldTasks = await readTaskState(f.root);
  const oldWorker = oldTasks.records.get(history.worker.taskId);
  const earlier = await r16RawClosures(f.root, history.earlier.taskId);
  assert.ok(oldWorker && oldWorker.reports.some(row => row.status === "blocked"));
  assert.ok(earlier.some(row => row.outcome === "accepted"));
  const prior = sqliteSnapshot(f, instanceId);
  const approvalDelegated = r16Mode === "delegated-wait-stop";
  const conflictFile = "externally-staged-user-file.txt";
  const thirdPartyLock = Buffer.from("isolated external process lock marker\n");
  const lockPath = `${actual.indexPath}.lock`;
  if (r16Mode === "mixed-wait" || approvalDelegated) {
    await write(f.root, conflictFile, "Independent user content.\n");
    git(f.root, "add", "--", conflictFile);
  }
  if (r16Mode === "unknown-lock-wait") await writeFile(lockPath, thirdPartyLock, { flag: "wx" });
  if (r16Mode === "missing-standard-stop") await rename(criterionPath, path.join(f.directory, "retained-standard.md"));
  const beforeOpen = await r16GitSnapshot(f.root);

  let handle!: Awaited<ReturnType<typeof app>>;
  let appBound = Promise.withResolvers<void>();
  const childTurns = new Set<string>();
  const delegateTurns = new Map<string, ModelTurn>();
  const delegateChoices = new Map<string, "wait" | "stop">();
  const delegateReplies = new Map<string, Awaited<ReturnType<ModelTurn["call"]>>>();
  const model = modelFixture(async turn => {
    await appBound.promise;
    if (turn.signal.aborted) return;
    if (turn.chiefDecisionContext) {
      const request = turn.chiefDecisionContext.request;
      assert.equal(approvalDelegated, true);
      assert.equal(request.cardKind, "workflow-blocked-scope");
      delegateTurns.set(request.requestId, turn);
      const chosen = await until("an explicit test choice by the actual bound delegate", async () =>
        turn.signal.aborted ? "aborted" : delegateChoices.get(request.requestId), []);
      if (chosen === "aborted" || turn.signal.aborted) return;
      delegateReplies.set(request.requestId, await decideBounded(turn, [chosen], log));
      return;
    }
    assert.ok(r16Mode === "recover" || r16Mode === "unknown-lock-wait", turn.text);
    const taskId = taskInPrompt(turn.text);
    assert.ok(taskId && turn.turnId);
    const state = await readTaskState(f.root);
    const record = state.records.get(taskId);
    if (turn.roleId === "worker") {
      assert.equal(taskId, history.worker.taskId);
      assert.notEqual(turn.turnId, oldTestReceipt.turnId);
      assert.equal(childTurns.size, 0, "one actual resumed role round");
      childTurns.add(turn.turnId);
      assert.equal(git(f.root, "rev-parse", "HEAD"), actual.candidate);
      await reportAs(turn, `The original candidate ${actual.candidate} and the original successful application self-test
        ${oldTestReceipt.toolCallId} from turn ${oldTestReceipt.turnId} remain valid after application index reconciliation.`,
      [target, r15SelfTestPath, actual.candidate]);
      return;
    }
    if (turn.roleId === "verifier") {
      assert.equal(record?.created?.stage, "A12b");
      return;
    }
    assert.equal(turn.roleId, "convener");
    assert.ok(taskId === history.parent.taskId || taskId === history.worker.taskId);
    const child = state.records.get(history.worker.taskId);
    assert.ok(child && child.reports.some(row => !!row.turnId && childTurns.has(row.turnId) && row.status === "done"));
    await successful(turn, "close_created_task", { operationId: `r16-resumed-close-${child.taskId}`,
      taskId: child.taskId, outcome: "accepted", note: "The original implementation owner returned the candidate and actual earlier self-test." });
    const earlierCommit = git(f.root, "rev-parse", `${actual.candidate}^`);
    await reportAs(turn, `Both original work items passed normal A11 closure at ${actual.candidate}.`,
      [history.earlier.taskId, child.taskId, earlierCommit, actual.candidate, "env/local.json", environmentEntry, target, r15SelfTestPath]);
  }, log);

  async function open() {
    appBound = Promise.withResolvers<void>();
    handle = await app(f, model, log, { initialJudgeSwitches: { decision: approvalDelegated, approval: false } });
    appBound.resolve();
  }

  await open();
  t.after(() => handle.close());
  async function graph() {
    const projected = unwrap(await handle.desktop.getDurableWorkflowProjection(selector));
    assert.equal(projected.instance?.projectId, projectId);
    assert.equal(projected.instance.definitionDigest, definitionDigest);
    const live = await handle.durable.find(f.root, instanceId);
    assert.ok(live);
    return live;
  }

  if (r16Mode === "historical-terminal") {
    const terminal = await graph();
    assert.equal(terminal.status, "blocked");
    assert.equal(terminal.stepId, "blocked");
    assert.equal(terminal.a11Disposition, undefined);
    await handle.observeNow(instanceId);
    assert.deepEqual(await r16GitSnapshot(f.root), actual);
    assert.deepEqual((await readTaskState(f.root)).events, oldTasks.events);
    assert.deepEqual(sqliteSnapshot(f, instanceId).effect, prior.effect);
    log("r16-historical-terminal-stayed-inert", { terminal, actual });
    return;
  }

  const scopeKind = "workflow-blocked-scope";
  const decisionCard = async (confirmation?: "stop", priorRequest?: string) => until("the current A11 disposition card", async () => {
    const projected = await graph();
    if (projected.a11Disposition?.confirmation !== confirmation || !projected.blockedRouting?.a11DispositionKey) return;
    const id = projected.blockedRouting.binding.requestId;
    if (id === priorRequest) return;
    const card = (approvalDelegated && confirmation === undefined ? handle.applicationRequests : handle.cards).get(id);
    if (card) return { card, projected };
  }, model.errors);
  async function choose(id: string, choice: "wait" | "stop") {
    if (!approvalDelegated) return handle.respond(id, choice, () => true);
    await until("the real bounded decision role receives that card", async () => delegateTurns.get(id), model.errors);
    delegateChoices.set(id, choice);
    return until("the delegated turn's actual decision receipt", async () => delegateReplies.get(id), model.errors);
  }

  if (r16Mode !== "recover") {
    let { card, projected } = await decisionCard();
    const disposition = projected.a11Disposition;
    assert.ok(disposition && disposition.state === "parked");
    assert.equal(projected.action, "operations-implementation");
    assert.equal(disposition.childTask.taskId, history.worker.taskId);
    assert.equal(disposition.parentTask.taskId, history.parent.taskId);
    assert.deepEqual(disposition.standard, criterion);
    assert.equal(card.request.cardKind, scopeKind);
    assert.equal(card.request.kind, "choice");
    assert.deepEqual(blockedScopeBusinessOptionIds(card.request.options), ["wait", "stop"]);
    assert.deepEqual(await r16GitSnapshot(f.root), beforeOpen);
    if (!approvalDelegated) assert.equal((await handle.respond(card.id, "stop", () => false)).ok, false);
    if (r16Mode === "missing-standard-stop") {
      assert.equal(disposition.standardState, "missing");
      const missingRequest = card.id;
      await write(f.root, criterion.path, "Independent test change to the physical standard after its disappearance.\n");
      await handle.observeNow(instanceId);
      ({ card, projected } = await decisionCard(undefined, missingRequest));
      assert.equal(projected.a11Disposition?.standardState, "drifted");
      assert.deepEqual(projected.a11Disposition?.standard, criterion);
      assert.equal((await handle.respond(missingRequest, "stop", () => true)).ok, false);
      assert.deepEqual(await r16GitSnapshot(f.root), beforeOpen);
    }
    const initial = r16Mode === "missing-standard-stop" ? "stop" : "wait";
    const choice = await choose(card.id, initial);
    assert.equal(choice.ok, true, JSON.stringify(choice));
    const consumed = await until(`A11 ${initial} decision is durable`, async () => {
      const row = (sqliteSnapshot(f, instanceId).fact ?? []).find(fact => fact.business_key === `blocked-scope-decided:${card.id}`);
      if (row?.state === "consumed") return row;
    }, model.errors);
    assert.match(String(consumed.data), approvalDelegated ? /"source":"delegated-chief"/ : /"source":"customer"/);
    assert.deepEqual(await r16GitSnapshot(f.root), beforeOpen);
    if (r16Mode === "unknown-lock-wait") assert.deepEqual(await readFile(lockPath), thirdPartyLock);
    log("r16-refused-index-change-and-consumed-current-choice", { projected, disposition, card, consumed, beforeOpen });
    if (initial === "stop") {
      const terminal = await until("the original YAML blocked exit", async () => {
        const current = await graph();
        if (current.status === "blocked") return current;
      }, model.errors);
      assert.equal(terminal.stepId, "blocked");
      return;
    }
    await handle.close();
    await open();
    for (let index = 0; index < 3; index++) await handle.observeNow(instanceId);
    const waiting = await graph();
    assert.equal(waiting.a11Disposition?.key, disposition.key);
    assert.equal(waiting.blockedRouting?.decision?.option, "wait");
    assert.deepEqual(await r16GitSnapshot(f.root), beforeOpen);
    assert.equal(childTurns.size, 0);
    if (r16Mode === "mixed-wait") {
      assert.equal(await readFile(path.join(f.root, conflictFile), "utf8"), "Independent user content.\n");
      return;
    }
    if (approvalDelegated) {
      const target = { projectRoot: f.root, roleId: "chief", runtime: "pi" as const };
      assert.equal((await handle.desktop.openSession(target)).ok, true);
      const current = await handle.desktop.sendSession({ text: "/停止本次工作流", target }, () => true);
      assert.equal(current.ok, true, JSON.stringify(current));
      const confirmation = await decisionCard("stop");
      assert.notEqual(confirmation.card.id, card.id);
      assert.equal(confirmation.projected.a11Disposition?.key, disposition.key);
      assert.equal((await handle.respond(confirmation.card.id, "stop", () => false)).ok, false);
      const stopped = await handle.respond(confirmation.card.id, "stop", () => true);
      assert.equal(stopped.ok, true, JSON.stringify(stopped));
      const terminal = await until("the explicit delegated stop reaches the original YAML exit", async () => {
        const view = await graph();
        if (view.status === "blocked") return view;
      }, model.errors);
      assert.equal(terminal.stepId, "blocked");
      assert.deepEqual(await r16GitSnapshot(f.root), beforeOpen);
      assert.equal(delegateTurns.size, 1, "an explicit stop confirmation remains with the current operator");
      log("r16-delegated-wait-reopen-then-personal-stop", { confirmation, terminal });
      return;
    }
    assert.deepEqual(await readFile(lockPath), thirdPartyLock);
    await unlink(lockPath);
    await handle.observeNow(instanceId);
  }

  const advanced = await until("the same A11 returns formally and opens A12b", async () => {
    const view = await graph();
    if (view.action === "independent-assessment") return view;
  }, model.errors);
  const after = await r16GitSnapshot(f.root);
  assert.deepEqual([after.candidate, after.branch, after.refs], [actual.candidate, actual.branch, actual.refs]);
  assert.notEqual(after.indexDigest, actual.indexDigest);
  assert.equal(after.staged, "");
  assert.deepEqual(after.status.split("\n").filter(line => line.startsWith("?? src/core/command-receipt")), files.map(file => `?? ${file.path}`));
  assert.equal(sha256(await readFile(criterionPath)), criterion.sha256);
  for (const file of files) assert.equal(sha256(await readFile(path.join(f.root, file.path))), file.sha256);
  const taskState = await readTaskState(f.root);
  assert.deepEqual(await r16RawClosures(f.root, history.earlier.taskId), earlier);
  const worker = taskState.records.get(history.worker.taskId);
  assert.equal(advanced.pendingTasks?.find(task => task.taskId === history.earlier.taskId)?.state, "accepted");
  assert.equal(advanced.pendingTasks?.find(task => task.taskId === history.worker.taskId)?.state, "accepted");
  assert.ok((await r16RawClosures(f.root, history.worker.taskId)).some(row => row.outcome === "accepted"));
  assert.ok(worker?.reports.some(row => row.status === "blocked" && row.turnId === oldWorker.reports.find(report => report.status === "blocked")?.turnId));
  assert.ok(worker?.reports.some(row => row.status === "done" && !!row.turnId && childTurns.has(row.turnId)));
  const parent = taskState.records.get(history.parent.taskId);
  assert.ok(parent?.reports.some(row => row.status === "done"));
  const operationsHistory = await handle.desktop.getSessionHistory({ ...selector, roleId: "convener", runtime: "pi" });
  assert.ok(operationsHistory.reports?.some(row => row.reportId === history.runtimeParent.reportId
    && row.source.turnId === history.runtimeParent.source.turnId && row.status === "blocked"));
  const store = await handle.durable.store();
  const receipts = store.listCapabilityEvents(advanced.ref).filter(row => row.event.input.kind === "implementation-self-test"
    && row.event.input.receipt.task.taskId === history.worker.taskId);
  assert.deepEqual(receipts.map(row => row.event.input), [seed.selfTest.event.input]);
  const ledger = sqliteSnapshot(f, instanceId);
  assert.deepEqual(ledger.effect?.filter(row => String(row.business_key).startsWith("a11-index-recovery:")).map(row => row.state), ["succeeded"]);
  assert.deepEqual(ledger.effect?.filter(row => String(row.business_key).startsWith("model:a11-resume:")).map(row => row.state), ["succeeded"]);
  assert.equal(childTurns.size, 1);
  log("r16-a11-original-reports-and-application-self-test-survived-native-recovery", { before: actual, after, worker, parent, earlier, advanced, ledger, receipts });
});

function taskInPrompt(text: string) {
  return /(?:任务编号：|任务：|任务 )#?([a-zA-Z0-9-]+)/.exec(text)?.[1];
}

async function writeAs(turn: ModelTurn, pathname: string, content: string) {
  await successful(turn, "write_file", { path: pathname, content });
}

async function reportAs(turn: ModelTurn, summary: string, evidence: string[] = [], status: "completed" | "blocked" = "completed") {
  await successful(turn, "submit_report", { status, summary, evidence });
}

function gitAddEffects(f: Awaited<ReturnType<typeof emptyFixture>>, instanceId: string, taskId: string) {
  return businessDb(f, db => db.prepare(`SELECT business_key, state, data FROM effect WHERE instance_id = ?
    AND business_key LIKE 'git-add:v2:%' AND json_extract(data, '$.intent.task.taskId') = ? ORDER BY rowid`).all(instanceId, taskId));
}

function newPathAModel(f: Awaited<ReturnType<typeof emptyFixture>>, log: Log,
  interrupt: { baseline: boolean; a9Correction?: boolean; a9PresetRecovery?: boolean; standard: boolean; archive: boolean; lightweight: boolean; acceptanceGuard: boolean;
    inheritedStage?: string; direct?: boolean; twoRoles?: boolean; boundedWorkers?: boolean; stagingRecovery?: boolean; documentRevision?: boolean;
    legacyA2Recovery?: boolean; workflowOwned?: boolean; wrongCandidate?: boolean; commandExecution?: ReturnType<typeof workflowShellFixture>;
    environment?: EnvironmentMode; r16?: boolean; r17?: boolean; r17Mode?: string; freeReply?: boolean;
    commandlessEvidence?: boolean; issueCommandless?: boolean; isolatedRetest?: boolean; evidenceAudit?: boolean; evidenceMissing?: boolean;
    evidenceHandback?: boolean;
    evidenceDisposition?: boolean;
    revisionBehaviorLength?: boolean;
    formalEvidenceRecovery?: boolean;
    revisionReturnCorrection?: boolean;
    receiptReuse?: boolean;
    withdrawRevision?: boolean;
    preserveRoute?: boolean;
    revisionLimitBlocker?: boolean;
    missingEvidenceChoice?: boolean;
    blockedWorkflowRecovery?: { candidate(): boolean };
    evidenceCommand?: boolean; evidenceRoute?: boolean; evidenceCompromise?: boolean; customReview?: boolean; legacyFrozenA?: boolean;
    assessmentEvidence?: boolean; groupedProposal?: boolean; groupedRevision?: boolean; standardRework?: boolean; standardReworkExhausted?: boolean;
    rosterContext?: boolean; rosterBaseline?: boolean; rosterMapped?: boolean;
    judge?(turn: ModelTurn): Promise<void>;
    replayOrdinary?(turn: ModelTurn): Promise<void>;
    decide?: (turn: ModelTurn) => Promise<void> }) {
  let desktop: Awaited<ReturnType<typeof app>>;
  let instanceId = "";
  let flowId = legacyFlowId;
  const evidenceCommandArgv = interrupt.assessmentEvidence || interrupt.commandlessEvidence ? r15SelfTestArgv : r20Command;
  let initialAudit: { taskId: string; collectorTaskId: string; candidate: string; generation: number } | undefined;
  let originalCollection: { order: DurableEvidenceWorkOrder; turnId: string; receiptIds: string[];
    correctEvidence: string[]; invalidEvidence: string[] } | undefined;
  const collectionRepairTurns: string[] = [];
  const formalOriginalTurns: { turnId: string; taskId: string }[] = [];
  const formalRecoveryTurns: string[] = [];
  const revisionCorrectionTurns: { turnId: string; taskId: string }[] = [];
  let assessmentEvidenceAcceptedPath: string | undefined;
  let groupedProposalHandback: { role: string; turnId: string; selectionDigest: string } | undefined;
  let groupedProposalRevisionTurn: { turnId: string; text: string } | undefined;
  let standardReworkVerifier: { roleId: string; taskId: string; attempt: number; text: string; turnId: string; writePath: string } | undefined;
  let standardReworkOperations: { roleId: string; taskId: string; turnId: string } | undefined;
  const blockedScopeReplyTurns: { roleId: string; text: string; turnId: string }[] = [];
  const revisionLimitRefusals: { turnId: string; message: string }[] = [];
  const environment = interrupt.environment;
  const workspace = isWorkspace(environment) ? environment : undefined;
  const nativeBrowser = isNativeBrowserWorkspace(workspace);
  const classicBrowser = workspace === classicBrowserMode;
  const mountWorkspace = isMountWorkspace(workspace);
  const mountRejected = mountWorkspace && workspace !== mountCompatMode;
  const browserValues = approvedBrowserDecisions(workspace);
  const preparationRepair = workspace === preparationRepairMode;
  const staticWorkspace = isStaticWorkspace(workspace);
  const workspaceFiles = workspaceInputs(workspace);
  const r15 = isR15Workspace(workspace);
  const r16 = interrupt.r16;
  const r17 = interrupt.r17;
  const r17Mode = interrupt.r17Mode;
  const r15NpmTest = r15 && r15TestUsesNpm();
  const envSelfTest = preparationRepair || workspace === r15BrowserMode && r15RosterNative();
  const typedStatic = workspace === r15BrowserMode ? r15TypedStaticMode() : undefined;
  const testArgv = r15NpmTest ? r15NpmSelfTestArgv : r15SelfTestArgv;
  const reworkWorkspace = isReworkWorkspace(workspace);
  const workspacePaths = Object.keys(workspaceFiles);
  const environmentLocked = environment === "locked-reopen" || environment === "unapproved-source" || environment === "command-scope-auto-locked";
  const hostPreflight = environment !== undefined && !reportFirstModes.includes(environment);
  const field = environment !== undefined && compoundModes.includes(environment);
  const environmentCheck = workspace ? { script: "dev", executable: "vite" }
    : field ? { script: "dev", executable: "semver" } : npmCheck;
  const packageEnvironment = interrupt.stagingRecovery || !!interrupt.commandExecution || !!environment;
  let documents = pathADocuments(flowId, interrupt.twoRoles, interrupt.boundedWorkers, packageEnvironment, workspacePaths, envSelfTest,
    interrupt.evidenceAudit, interrupt.customReview, interrupt.a9Correction);
  let closingForRestart = false;
  let baselineInterrupted = false;
  const correctA9 = Promise.withResolvers<void>();
  let a9Rejected: { taskId: string; turnId: string; planPath: string; planSha256: string; modulesSha: string; rosterSha: string;
    outputs: readonly Awaited<ReturnType<ModelTurn["call"]>>[] } | undefined;
  let a9Corrected: { taskId: string; turnId: string; planPath: string; planSha256: string;
    outputs: readonly Awaited<ReturnType<ModelTurn["call"]>>[] } | undefined;
  let assessmentClosed: string | undefined;
  let partialRolesReady = false;
  const secondRole = Promise.withResolvers<void>();
  let driftCloseRefused: Awaited<ReturnType<ModelTurn["call"]>> | undefined;
  const trustedRoleBytes = Promise.withResolvers<void>();
  let legacyA2Failure: { taskId: string; turnId: string } | undefined;
  let boundedFirstReport: string | undefined;
  let rosterProbe: { flowId: string; taskId: string; docs: Record<string, string> } | undefined;
  let r16SourceReport: { turnId: string; childId: string } | undefined;
  let r17InitialTest: { git: Awaited<ReturnType<typeof r16GitSnapshot>>; receipts: DurableImplementationSelfTest[];
    direct: Awaited<ReturnType<ModelTurn["call"]>> } | undefined;
  let r17InitialClose: { childId: string; parentId: string; turnId?: string; result: Awaited<ReturnType<ModelTurn["call"]>> } | undefined;
  const r17RetestTurns: string[] = [];
  let r17DisconnectionTurn: string | undefined;
  let r17FailedExecution: Awaited<ReturnType<ModelTurn["call"]>> | undefined;
  let r17DefectReview: Awaited<ReturnType<ModelTurn["call"]>> | undefined;
  let documentRevisionRequested = false;
  let documentRevisionResumes = 0;
  const environmentTurns: { taskId: string; roleId: string; turnId: string }[] = [];
  const environmentResults = new Map<string, "installed" | "denied" | "retryable" | "blocked">();
  const installedCandidates = new Set<string>();
  let environmentGit: ReturnType<typeof environmentGitState> | undefined;
  let workspaceRun: DurableAcceptanceWorkspaceRunReceipt | undefined;
  let workspaceReportPath: string | undefined;
  let historicalA11Misdispatch: string | undefined;
  let callClosedBrowser: (() => ReturnType<ModelTurn["call"]>) | undefined;
  let reworkOrigin: { candidate: string; criteriaSha256: string; manifestSha256: string; assessmentTaskId: string;
    rootTree: Awaited<ReturnType<typeof dependencyTreeSnapshot>> } | undefined;
  let privateReworkInstallTask: string | undefined;
  let reworkPatrol: string | undefined;
  const implementationStarted = Promise.withResolvers<void>();
  const standardsClosed = Promise.withResolvers<void>();
  const standardsSubmitted = Promise.withResolvers<void>();
  const allowArchive = Promise.withResolvers<void>();
  const issuedStageRequests = new Set<string>();
  const recorded = new Set<string>();
  const sha = async (relative: string) => sha256(await readFile(path.join(f.root, relative)));
  const current = () => desktop.desktop.getDurableWorkflowProjection({ projectRoot: f.root, instanceId }).then(unwrap);
  function environmentGitState() {
    return { candidate: git(f.root, "rev-parse", "HEAD"), branch: git(f.root, "symbolic-ref", "--short", "HEAD"),
      index: git(f.root, "ls-files", "--stage"), tracked: git(f.root, "status", "--porcelain", "--untracked-files=no") };
  }
  function useFlow(bound: string | undefined) {
    if (!interrupt.direct || !bound || flowId === bound) return;
    assert.match(bound, /^intake-[a-f0-9]{24}$/);
    assert.equal(flowId, legacyFlowId);
    flowId = bound;
    documents = pathADocuments(bound, interrupt.twoRoles, interrupt.boundedWorkers, packageEnvironment, workspacePaths, envSelfTest,
      interrupt.evidenceAudit, interrupt.customReview, interrupt.a9Correction);
  }

  async function servedTask(turn: ModelTurn, stage: string) {
    let taskId = taskInPrompt(turn.text);
    if (interrupt.missingEvidenceChoice && turn.roleId === "convener" && turn.text.startsWith("原取证任务已正式关门。")) {
      const active = await desktop.durable.find(f.root, instanceId);
      const binding = active?.evidenceAudit?.missingEvidenceClose?.parentTask;
      assert.ok(binding?.stage === "A11" && binding.roleId === turn.roleId && active?.pendingTasks?.some(item =>
        item.taskId === binding.taskId && item.roleId === binding.roleId && item.state === "pending"));
      taskId = binding.taskId;
    }
    assert.ok(taskId, `Expected a real task identifier in ${turn.roleId} ${stage} prompt: ${turn.text}`);
    const task = (await readTaskState(f.root)).records.get(taskId)?.created;
    assert.ok(task);
    assert.equal(task.workflowId, instanceId);
    return task;
  }

  async function requestStage(turn: ModelTurn, stage: string, targetRole: string, attempt: number) {
    const address = `${stage}:${attempt}`;
    if (issuedStageRequests.has(address)) return;
    const direct = stage === "A12a" || stage === "A12b";
    await successful(turn, "dispatch_task", { roleId: targetRole, task: `W5 request ${stage} for a local threshold example`, flowId,
      workflowId: instanceId, stage, sideEffect: "read-only",
      ...(!direct ? { taskKind: "stage-request", workflowPath: "A", workflowAction: "advance" } : {}) });
    issuedStageRequests.add(address);
  }

  async function askChief(turn: ModelTurn, action: string, attempt: number) {
    const { intentId, paths } = documents;
    const card = cardsByAction[action];
    if (!card) {
      if (interrupt.workflowOwned) {
        assert.fail(`The workflow must create this task without a Chief turn: ${action}`);
      }
      const stage = stageByAction[action];
      if (interrupt.twoRoles && stage === "A12a") return;
      if (stage === "A12a" && interrupt.acceptanceGuard && !issuedStageRequests.has(`A12a:${attempt}`)) {
        const common = { flowId, workflowId: instanceId, sideEffect: "read-only" };
        const early = await turn.call("dispatch_task", { ...common, roleId: "convener", task: "Try to advance without independent standards",
          stage: "A11", taskKind: "stage-request", workflowPath: "A", workflowAction: "advance" });
        assert.equal(early.ok, false);
        assert.match(early.message ?? "", /stage-request-invalid/);
        const wrong = await turn.call("dispatch_task", { ...common, roleId: "worker", task: "Try to assign independent standards to the implementer", stage: "A12a" });
        assert.equal(wrong.ok, false);
        assert.match(wrong.message ?? "", /stage-request-invalid.*独立验收角色/);
        const tasks = (await readTaskState(f.root)).events;
        assert.equal(tasks.some(event => event.kind === "task.created" && (event.stage === "A12a" || event.stage === "A11")), false);
        log("a12a-rejected-before-legitimate-standard", { early, wrong, tasks });
      }
      if (stage) await requestStage(turn, stage, stage === "A12a" || stage === "A12b" ? "verifier" : "convener", attempt);
      return;
    }
    if (action === "confirm-intent" && !await exists(path.join(f.root, paths.entry))) {
      await writeAs(turn, paths.entry, `---\nintentId: ${intentId}\nflowId: ${flowId}\ngoal: ${goal}\n---\n# Intent entry\n`);
    }
    const choices = card.kind === "appointment" && interrupt.evidenceAudit
      ? ["worker", "env-bootstrap", DEFAULT_EVIDENCE_COLLECTOR, ...(interrupt.customReview ? ["helper"] : [])]
      : card.kind === "appointment" && interrupt.boundedWorkers ? ["worker", "env-bootstrap"]
      : card.kind === "appointment" && interrupt.twoRoles ? ["worker", "helper"] : card.choices;
    const result = await turn.call("request_choice", { title: `W5 ${card.kind}`, question: "Confirm this isolated project fact?", flowId,
      cardKind: card.kind, options: choices.map(id => ({ id, label: id, ...(id === card.approved ? { recommended: true } : {}) })),
      ...(card.kind === "intent-confirm" ? { intentId } : {}), ...(card.kind === "appointment" ? { multiple: true } : {}) });
    if (workspace === intentCheckMode && card.kind === "intent-confirm" && attempt === 1) {
      assert.match(result.message ?? "", /幕僚要求修订|"selected":\["revise"\]/);
      return;
    }
    if (!result.ok && process.env.ANS_R14_CONTINUE_RECORDED_A6 === "1" && workspace === browserMode && card.kind === "proposal") {
      assert.match(result.message ?? "", /幕僚决定回执与选择结果不一致/);
      assert.ok(result.message?.includes(proposalDecisionChoiceId(browserValues)));
      log("r14-original-a6-receipt-contradicts-durable-selection", result);
      return;
    }
    if (result.ok && hasConcreteBrowserDecision(workspace) && card.kind === "proposal") {
      assert.match(result.message ?? "", /当期提案已批准/);
      assert.ok(result.message?.includes(proposalDecisionChoiceId(browserValues)));
      assert.ok(result.message?.includes('"laps":3') && result.message.includes(`"platform":"${browserValues.platform}"`));
      log("r14-original-a6-receipt-agrees-with-durable-selection", result);
    }
    if (!closingForRestart) assert.equal(result.ok, true, result.message);
  }

  async function closeAs(turn: ModelTurn, taskId: string, stage: string, outcome: "accepted" | "rework" = "accepted") {
    if (recorded.has(taskId)) return;
    const note = interrupt.lightweight && stage === "A12b" ? lightweightDecision : `Verified ${stage}`;
    await successful(turn, "close_created_task", { operationId: `w5-close-${taskId}`, taskId, outcome, note });
    recorded.add(taskId);
  }

  async function runOperations(turn: ModelTurn, task: Awaited<ReturnType<typeof servedTask>>) {
    const { header, paths } = documents;
    const stage = task.stage!;
    if (interrupt.boundedWorkers && stage === "A11") {
      assert.equal(task.to, "convener");
      assert.ok(turn.toolNames.includes("dispatch_task"), "Only the actual bound Operations parent may dispatch the approved workers");
      if (reworkWorkspace && !reworkPatrol) {
        reworkPatrol = await until("the actual active Operations task emits a visible Dapr watchdog patrol", async () =>
          desktop.watchdogDeliveryNotes.find(message => /巡检|patrol/i.test(message)), []);
        assert.equal((await desktop.desktop.requestRoleStates()).ok, true);
        const chief = desktop.roleStates.findLast(state => state.roleId === "chief" && state.projectRoot === f.root);
        assert.ok(chief);
        assert.equal(chief.queue.some(item => item.id.startsWith("watchdog\0")), false);
        log("r13-native-dapr-patrol-during-active-operations", { note: reworkPatrol, chief, operationsTaskId: task.taskId });
      }
      const state = await readTaskState(f.root);
      const children = [...state.records.values()].filter(record => record.created?.parentTaskRef?.taskId === task.taskId && record.created.stage === "A11"
        && (!interrupt.evidenceAudit || record.created.to !== DEFAULT_EVIDENCE_COLLECTOR));
      const current = interrupt.assessmentEvidence ? await desktop.durable.find(f.root, instanceId) : undefined;
      const disposition = current?.assessmentDisposition;
      const evidenceRefresh = disposition?.kind === "evidence" && disposition.notified && current?.attempt === disposition.task.stageAttempt + 1
        ? disposition : undefined;
      if (evidenceRefresh) assert.equal(children.length, 0, "A12b evidence refresh cannot dispatch production work");
      if (interrupt.documentRevision && !documentRevisionRequested) {
        assert.equal(children.length, 0);
        assert.ok(turn.toolNames.includes("request_document_revision"));
        assert.equal(turn.toolNames.includes("submit_document_revision"), false);
        const reason = "The approved proposal needs an explicit evidence handoff for Operations before implementation.";
        for (const file of [target, `../${paths.proposal}`, paths.proposal.replace(flowId, "another-flow")]) {
          const denied = await turn.call("request_document_revision", { path: file, reason });
          assert.equal(denied.ok, false, JSON.stringify({ file, denied }));
          log("r8-invalid-document-route-refused", { file, denied });
        }
        await successful(turn, "request_document_revision", { path: paths.proposal, reason });
        const duplicate = await turn.call("request_document_revision", { path: paths.proposal, reason });
        assert.equal(duplicate.ok, true, duplicate.message);
        const changed = await turn.call("request_document_revision", { path: paths.proposal, reason: `${reason} Conflicting request.` });
        assert.equal(changed.ok, false, changed.message);
        documentRevisionRequested = true;
        log("r8-operations-requested-approved-proposal-revision", { taskId: task.taskId, path: paths.proposal, duplicate, changed });
        return;
      }
      if (interrupt.documentRevision && turn.text.includes("应用已核对治理文件")) documentRevisionResumes++;
      for (const child of children) {
        if (child.reports.length && !recorded.has(child.taskId)) {
          if (r17 && child.created?.to === "worker" && !r17InitialClose) {
            if (r17Mode === "standard-delegated") {
              await rename(path.join(f.root, paths.criteria), path.join(f.directory, "retained-r17-signed-standard.md"));
              assert.equal((await desktop.desktop.setDecisionJudgeEnabled({ enabled: true })).enabled, true);
            }
            const result = await turn.call("close_created_task", { operationId: `r17-initial-close-${child.taskId}`,
              taskId: child.taskId, outcome: "accepted", note: "Inspect the original committed candidate and formal worker report." });
            assert.equal(result.ok, false, result.message);
            assert.match(result.message ?? "", /workflow-implementation-(?:self-)?test|自测|回执/);
            r17InitialClose = { childId: child.taskId, parentId: task.taskId, turnId: turn.turnId, result };
            log("r17-original-operations-acceptance-refused", r17InitialClose);
            return;
          }
          if (r17 && child.created?.to === "worker" && r17Mode === "assertion-failure") {
            const active = await desktop.durable.find(f.root, instanceId);
            const failure = active?.a11Disposition?.retest?.failure;
            assert.ok(active && failure?.assertionFailure);
            const evidence = (await desktop.durable.store()).getEvidence(active.ref, failure.evidence) as
              { observation?: ImplementationSelfTestObservation } | undefined;
            assert.equal(evidence?.observation?.outcome.exitCode, 1);
            assert.match(evidence?.observation?.output?.stdout ?? "", /approved threshold export reflects the committed module/);
            assert.match(evidence?.observation?.output?.stdout ?? "", /AssertionError|ERR_ASSERTION/);
            assert.equal(evidence?.observation?.strictAudit?.status, "passed");
            r17DefectReview = await turn.call("close_created_task", { operationId: `r17-real-defect-rework-${child.taskId}`,
              taskId: child.taskId, outcome: "rework", note: `Verified actual assertion failure ${failure.toolCallId} in the approved self-test. The committed export yields 2 where the native test asserts 3.` });
            recorded.add(child.taskId);
            return;
          }
          if (r17 && child.created?.to === "worker" && r17Mode !== "recover" && !(interrupt.isolatedRetest && r17RetestTurns.length === 2)) {
            assert.ok(r17Mode !== "baseline", "R16 should not wake the original parent again from the missing receipt alone");
            return;
          }
          if (r16 && r16Mode !== "guard" && child.created?.to === "worker") {
            assert.ok(turn.turnId);
            const refused = await turn.call("close_created_task", { operationId: `r16-old-close-${child.taskId}`,
              taskId: child.taskId, outcome: "rework", note: "The worker reports supplementary staged files after the verified commit." });
            assert.equal(refused.ok, false, refused.message);
            assert.match(refused.message ?? "", /workflow-implementation-head-drift/);
            log("r16-real-r15-close-rework-refused", { parentTaskId: task.taskId, childTaskId: child.taskId, refused });
            r16SourceReport = { turnId: turn.turnId, childId: child.taskId };
            await reportAs(turn, r16ParentBlock, [child.taskId, ...r16ReceiptPaths], "blocked");
            return;
          }
          const rework = interrupt.stagingRecovery && child.taskId === boundedFirstReport;
          await closeAs(turn, child.taskId, "A11", rework ? "rework" : "accepted");
          if (rework) log("r7-partial-environment-task-closed-for-rework", { parentTaskId: task.taskId, childTaskId: child.taskId });
        }
      }
      const repair = preparationRepair ? (await desktop.durable.find(f.root, instanceId))?.implementationRepair : undefined;
      const retryEnvironment = interrupt.stagingRecovery && children.length === 1 && children[0]!.taskId === boundedFirstReport;
      const possibleOwners = evidenceRefresh ? [] : repair ? [repair.ownerTask.roleId] : ["env-bootstrap", "worker"];
      const nextRole = retryEnvironment ? "env-bootstrap" : possibleOwners.find(role => !children.some(child => child.created?.to === role));
      if (nextRole) {
        const params = { roleId: nextRole, moduleId: nextRole, task: `Implement the entire approved ${nextRole} work item and commit independently`,
          idempotencyKey: `c3-a11-${nextRole}${retryEnvironment || reworkOrigin || repair ? "-rework" : ""}`, flowId, workflowId: instanceId, stage: "A11", sideEffect: "code",
          ...(retryEnvironment || repair ? { reworkOf: "A11" } : {}),
          ...(repair ? { modulePaths: repair.paths } : {}) };
        if (repair && diagnosticHandoff) {
          assert.ok(turn.text.includes(repair.reason) && turn.text.includes(repair.sourceCandidateOid));
          assert.ok(repair.paths.every(file => turn.text.includes(file)));
          assert.ok(!params.task.includes(repair.reason) && !params.task.includes(repair.sourceCandidateOid));
          log("r19-operations-actual-original-context-and-unannotated-dispatch", { repair, turnId: turn.turnId, dispatchText: params.task, params });
        }
        if (!children.length) {
          const wrongOwner = preparationRepair ? [{ roleId: "unapproved-test-role", modulePaths: ["src/outside.txt"] }]
            : r15 || r16 || r17 || interrupt.evidenceAudit || interrupt.legacyFrozenA ? [] : [{ roleId: "unapproved-test-role" }];
          for (const conflict of [...wrongOwner, { workflowId: "foreign-workflow" }, { modulePaths: ["src/outside.txt"] }]) {
            const refused = await turn.call("dispatch_task", { ...params, ...conflict });
            assert.equal(refused.ok, false, JSON.stringify({ conflict, refused }));
            log("c3-a11-untrusted-or-outside-child-refused", { parent: task.taskId, conflict, refused });
          }
        }
        if (r15 && nextRole === "worker") {
          const historical = await r15PriorMisdispatch();
          historicalA11Misdispatch = historical.text;
          const original = { ...params, roleId: historical.roleId, task: historical.text, modulePaths: historical.paths };
          const refused = await turn.call("dispatch_task", original);
          assert.equal(refused.ok, false, refused.message);
          const journal = (await readTaskState(f.root)).events;
          assert.equal(journal.some(event => event.kind === "task.created" && event.stage === "A11" && event.to === historical.roleId), false);
          log("r15-native-original-wrong-role-and-path-refused", { oldTextSha256: sha256(historical.text), paths: historical.paths, refused });
        }
        const requested = r15 && nextRole === "worker"
          ? { ...params, roleId: "race-qa", task: historicalA11Misdispatch! } : params;
        await successful(turn, "dispatch_task", requested);
        const duplicate = await turn.call("dispatch_task", requested);
        assert.equal(duplicate.ok, true, duplicate.message);
        if (r15) {
          log("r15-real-operations-dispatch-original-text-replay", { task, requested, duplicate, historicalTextSha256: historicalA11Misdispatch && sha256(historicalA11Misdispatch) });
        } else {
          const changed = await turn.call("dispatch_task", { ...params, task: "Overwrite an already bound work item with another request" });
          assert.equal(changed.ok, false, changed.message);
          log("c3-a11-real-parent-dispatched-child", { task, params, duplicate, changed, children });
        }
        // Deliberately finish without a formal report: a dispatch-only parent round
        // must await its original child rather than close A11 through fallback.
        return;
      }
      assert.equal(children.length, evidenceRefresh ? 0 : repair ? 1 : interrupt.stagingRecovery ? 3 : 2);
      const expectedWorkerReports = interrupt.isolatedRetest ? 3 : 2;
      assert.ok(children.every(child => child.reports.length === (r17 && child.created?.to === "worker" ? expectedWorkerReports : 1) && recorded.has(child.taskId)));
      const head = git(f.root, "rev-parse", "HEAD");
      const commits = git(f.root, "log", "-2", "--format=%H").split("\n");
      const references = [
        ...children.flatMap(child => [child.taskId, ...child.reports.flatMap(report => report.turnId ? [report.turnId] : [])]),
        ...(repair?.inherited.flatMap(item => [item.taskId, item.commitOid]) ?? []),
        ...(evidenceRefresh?.inherited?.flatMap(item => [item.taskId, item.commitOid]) ?? []),
      ];
      if (interrupt.evidenceAudit) {
        const view = await desktop.durable.find(f.root, instanceId);
        const audit = view?.evidenceAudit;
        assert.ok(view && audit && audit.basis.candidateOid === head);
        assert.equal(view.implementationItems?.some(item => item.roleId === DEFAULT_EVIDENCE_COLLECTOR), false);
        if (interrupt.missingEvidenceChoice && (turn.text.includes("所选缺证已由本人逐项接受") || turn.text.includes("原取证任务已正式关门"))) {
          assert.ok(audit.missingEvidenceClose && audit.acceptedMissingEvidence?.length && !audit.missing.length && audit.collector);
          if (turn.text.includes("所选缺证已由本人逐项接受")) {
            await successful(turn, "close_created_task", { operationId: `cme-collector-close-${audit.collector.taskId}`,
              taskId: audit.collector.taskId, outcome: "accepted" });
            log("cme-native-original-collector-formally-closed", { task: audit.collector, turnId: turn.turnId });
          } else {
            await reportAs(turn, `Original Operations confirms ${audit.acceptedMissingEvidence.length} customer-accepted unverified obligations. ${references.join(" ")} ${commits.join(" ")} final HEAD ${head}`,
              [...references, ...commits, target, "env/local.json", environmentEntry]);
            log("cme-native-original-operations-formal-report", { task, turnId: turn.turnId, close: audit.missingEvidenceClose });
          }
          return;
        }
        if ((interrupt.evidenceCompromise || interrupt.evidenceDisposition) && turn.text.includes("本次已有效选择申请修订")) {
          if (interrupt.evidenceDisposition) {
            assert.match(turn.text, /申请原签发标准的正式修订/);
            assert.match(turn.text, /不重复运行测试/);
            assert.ok(turn.text.includes(evidenceDispositionMissingPath));
          }
          if (interrupt.revisionLimitBlocker && audit.basis.standard.path !== paths.criteria) {
            assert.ok(turn.turnId && audit.collector && view.blockedRouting);
            const wakeKey = `model:a11-scope-revise:${view.blockedRouting.binding.requestId}`;
            const durable = await desktop.durable.store();
            await until("the current native revision turn has an exact acknowledged effect", async () =>
              durable.listEffects(view.ref, "model-send").find(row => row.intent.key === wakeKey && row.state === "succeeded"
                && row.result?.result?.turnId === turn.turnId), [], 10_000);
            const denied = await turn.call("request_document_revision", { path: audit.basis.standard.path,
              reason: "Review the remaining signed evidence limitations after the previous approved revision." });
            assert.equal(denied.ok, false);
            assert.match(denied.message, /修订次数已达到限制/);
            revisionLimitRefusals.push({ turnId: turn.turnId, message: denied.message });
            await reportAs(turn, "The original signed evidence is still incomplete. The formal revision tool reached the configured quota.", [audit.collector.taskId], "blocked");
            return;
          }
          await successful(turn, "request_document_revision", { path: audit.basis.standard.path,
            reason: interrupt.evidenceDisposition
              ? "AC-13/15 signed directory behavior is unproved by the four existing per-file receipts. AC-16 has no candidate index file. Submit the current limitations for formal review."
              : "AC-3 的受信外部实跑来源不可用。申请客户审议改为核对原候选源文件；失去三圈实跑覆盖。" });
          return;
        }
        const child = view.pendingTasks?.find(item => item.taskId === audit.collector?.taskId);
        if (!child || interrupt.evidenceRoute && turn.text.includes("已批准当前签发标准下的同等取证路线")) {
          const request = { roleId: DEFAULT_EVIDENCE_COLLECTOR, moduleId: "acceptance-evidence", task: "Collect the current signed evidence for the committed threshold.",
            stage: "A11", sideEffect: "read-only", flowId, workflowId: instanceId, idempotencyKey: `r20-collect-evidence-${audit.basis.generation}` };
          for (const override of [{ roleId: "worker" }, { workflowId: "foreign-workflow" }, { modulePaths: ["src/core/"] }]) {
            const denied = await turn.call("dispatch_task", { ...request, ...override });
            assert.equal(denied.ok, false, JSON.stringify({ override, denied }));
            log("r20-invalid-evidence-dispatch-refused", { override, denied });
          }
          await successful(turn, "dispatch_task", request);
          return;
        }
        if (interrupt.evidenceMissing && audit.missing.some(item => item.requirementId === "AC-3") && child.report) {
          await reportAs(turn, "AC-3 缺可信外部执行来源，无法证明同一场次的输入与完整结果。", [child.taskId], "blocked");
          return;
        }
        if (interrupt.evidenceDisposition && child.report && audit.missing.length) {
          await reportAs(turn, "Formal evidence leaves the signed directory execution and candidate index unproved.", [child.taskId], "blocked");
          return;
        }
        if (interrupt.evidenceRoute && audit.missing.some(item => item.requirementId === "AC-1") && child.report && !child.evidenceWorkOrder?.approvedArtifacts?.length) {
          await reportAs(turn, "AC-1 当前正式回交缺原件。请核对是否有同候选同标准的实际取证来源。", [child.taskId], "blocked");
          return;
        }
        if (audit.state === "collecting" && child.state === "reported") {
          await successful(turn, "close_created_task", { operationId: `r20-collect-close-${child.taskId}`, taskId: child.taskId, outcome: "accepted" });
          return;
        }
        if (audit.state !== "ready") return;
        assert.equal(child.state, "accepted");
        const recorded = audit.records.map(row => row.requirementId);
        assert.deepEqual((interrupt.blockedWorkflowRecovery ? [...new Set(recorded)] : recorded).sort(),
          [...new Set(audit.requirements.map(row => row.id))].sort());
        if (interrupt.blockedWorkflowRecovery) {
          assert.ok(originalCollection);
          assert.deepEqual(audit.records.filter(row => row.source === "task-command").map(row => row.sourceId).sort(),
            [...originalCollection.receiptIds].sort());
        }
        log("r20-evidence-ledger-ready-before-audit", { audit, child, parentTaskId: task.taskId, turnId: turn.turnId });
      }
      log("c3-a11-complete-approved-items", { parent: task, children, commits, head });
      if (environment) {
        environmentGit = environmentGitState();
        if (reworkOrigin) {
          assert.notEqual(environmentGit.candidate, reworkOrigin.candidate);
          assert.equal(git(f.root, "merge-base", reworkOrigin.candidate, environmentGit.candidate), reworkOrigin.candidate);
          assert.equal(await sha(packageManifest), reworkOrigin.manifestSha256);
          assert.equal(await sha(paths.criteria), reworkOrigin.criteriaSha256);
          assert.deepEqual(await dependencyTreeSnapshot(path.join(f.root, "node_modules")), reworkOrigin.rootTree);
          log("r13-governed-a11-rework-commits", { parent: task, precedingCandidate: reworkOrigin.candidate, nextCandidate: head, commits });
        }
        if (installedControlModes.includes(environment)) await seedInstalledFixtureDependency(f.root);
        if (environment === "locked-reopen") desktop.simulateNetwork(false);
      }
      await reportAs(turn, `All authorized work items accepted. ${references.join(" ")} ${commits.join(" ")} final HEAD ${head}`,
        [...references, ...commits, target, ...(packageEnvironment ? [packageManifest] : ["env/local.json"]), ...workspacePaths,
          ...(interrupt.stagingRecovery || environmentLocked ? [packageLock] : []), ...(interrupt.commandExecution ? [workflowShellScript] : []), environmentEntry]);
      return;
    }
    if (interrupt.workflowOwned && stage === "A11") {
      await reportAs(turn, "Operations independently verified the current implementation Git commit.", [target]);
      return;
    }
    if (task.from === "convener" && !interrupt.workflowOwned) {
      if (interrupt.standard && stage === "A11") await standardsClosed.promise;
      if (interrupt.twoRoles && stage === "A8") {
        const denied = await turn.call("close_created_task", { operationId: "z3-close-a8-with-drift", taskId: task.taskId,
          outcome: "accepted", note: "Attempt closure with a changed trusted boundary" });
        assert.equal(denied.ok, false, denied.message);
        driftCloseRefused = denied;
        await trustedRoleBytes.promise;
        if (turn.signal.aborted) return;
      }
      await closeAs(turn, task.taskId, stage);
      if (stage === "A11") await reportAs(turn, "Operations accepted the exact committed implementation.", [target]);
      return;
    }
    assert.equal(task.to, "convener");
    if (stage === "A9") {
      assert.equal(await exists(path.join(f.root, ".git")), false);
      if (interrupt.rosterContext) {
        const schema = await turn.call("doc_format", { format: "team-plan/v3", part: "fields" });
        assert.equal(schema.ok, true, schema.message);
        assert.ok(schema.message?.includes(documents.evidenceRoot), schema.message);
        assert.ok(schema.message.includes("roleRows[].writesets"));
        log("r21-actual-a9-team-plan-format", { schema, flowId, turnId: turn.turnId });
      }
      const modulesSha = await sha(paths.modules);
      const rosterSha = await sha(paths.roster);
      const environmentWriteSet = packageEnvironment
        ? [packageManifest, packageLock, ...workspacePaths, "entry/", ...(envSelfTest ? [r15EnvTestRoot] : [])].join(", ") : "env/, entry/";
      const initialWrites = interrupt.a9Correction ? a9UnapprovedRoots.join(", ") : "src/core/";
      const roleRows = `  - roleId: worker\n    modules: [${interrupt.a9Correction ? "core, time-format" : "core"}]\n    writesets: [${initialWrites}]\n    dependsOn: []`
        + (interrupt.twoRoles ? "\n  - roleId: helper\n    modules: [checks]\n    writesets: [src/checks/]\n    dependsOn: []" : "")
        + (interrupt.boundedWorkers ? `\n  - roleId: env-bootstrap\n    modules: [${r15EnvModules(envSelfTest)}]\n    writesets: [${environmentWriteSet}]\n    dependsOn: []` : "")
        + (interrupt.evidenceAudit ? `\n  - roleId: ${DEFAULT_EVIDENCE_COLLECTOR}\n    modules: [acceptance-evidence]\n    writesets: [${documents.evidenceRoot}]\n    dependsOn: []` : "");
      const planText = header("teamPlanSchema:3", `modules:\n  path: ${paths.modules}\n  sha256: ${modulesSha}\nroster:\n  path: ${paths.roster}\n  sha256: ${rosterSha}\nroleRows:\n${roleRows}`) + "# Team plan\n";
      await writeAs(turn, paths.plan, planText);
      const request = { operationId: "w5-a9-git-baseline", flowId, workflowId: instanceId,
        plan: { path: paths.plan, version: 1, sha256: await sha(paths.plan) } };
      if (interrupt.a9Correction) {
        assert.ok(turn.turnId);
        const active = await desktop.durable.find(f.root, instanceId);
        assert.ok(active && active.action === "team-baseline");
        const store = await desktop.durable.store();
        await until("the fixed A9 model delivery is acknowledged on the actual current turn", async () =>
          store.listEffects(active.ref, "model-send").find(effect => effect.state === "succeeded"
            && effect.intent.task?.taskId === task.taskId && effect.result?.result?.turnId === turn.turnId), [], 10_000);
        const { workflowId, ...hostBoundRequest } = request;
        assert.equal(workflowId, instanceId);
        const foreign = await turn.call("complete_team_plan", { ...request, workflowId: `dw-${"f".repeat(34)}` });
        const omitted = await turn.call("complete_team_plan", hostBoundRequest);
        const matching = await turn.call("complete_team_plan", request);
        assert.equal(foreign.ok, false, foreign.message);
        for (const denied of [omitted, matching]) {
          assert.equal(denied.ok, false, denied.message);
          assert.match(denied.message, /baseline-team-plan-invalid/);
          for (const expected of ["worker", paths.plan, request.plan.sha256, ...a9UnapprovedRoots, ...a9ApprovedFiles]) {
            assert.ok(denied.message.includes(expected), `${expected} omitted from ${denied.message}`);
          }
        }
        a9Rejected = { taskId: task.taskId, turnId: turn.turnId, planPath: paths.plan, planSha256: request.plan.sha256,
          modulesSha, rosterSha, outputs: [foreign, omitted, matching] };
        log("a9c-invalid-native-tool-refuses-exact-paths-before-git", a9Rejected);
        await correctA9.promise;
        if (closingForRestart || turn.signal.aborted) return;
        const correctedText = planText.replace(`writesets: [${initialWrites}]`, `writesets: [${a9ApprovedFiles.join(", ")}]`);
        assert.notEqual(correctedText, planText);
        await writeAs(turn, paths.plan, correctedText);
        const corrected = { ...request, plan: { ...request.plan, sha256: await sha(paths.plan) } };
        const oldDigest = await turn.call("complete_team_plan", request);
        assert.equal(oldDigest.ok, false, oldDigest.message);
        assert.equal(await exists(path.join(f.root, ".git")), false);
        const concurrent = await Promise.all([turn.call("complete_team_plan", corrected), turn.call("complete_team_plan", corrected)]);
        assert.ok(concurrent.some(result => result.ok), JSON.stringify(concurrent));
        const replay = await turn.call("complete_team_plan", corrected);
        assert.equal(replay.ok, true, replay.message);
        const changed = await turn.call("complete_team_plan", { ...corrected, operationId: "a9c-unrelated-operation" });
        assert.equal(changed.ok, false, changed.message);
        a9Corrected = { taskId: task.taskId, turnId: turn.turnId, planPath: paths.plan, planSha256: corrected.plan.sha256,
          outputs: [oldDigest, ...concurrent, replay, changed] };
        log("a9c-native-git-baseline-completed-once-by-original-operations", a9Corrected);
        await reportAs(turn, "A9 corrected team plan and actual application baseline are formally ready.", [paths.plan]);
        return;
      }
      if (interrupt.baseline) {
        const result = await turn.call("complete_team_plan", request).catch(error => ({ ok: false, message: String(error) }));
        assert.equal(result.ok, false);
        assert.ok(result.message?.includes(baselineInterruption) || result.message?.includes("结果未知或回执不完整"), result.message);
        baselineInterrupted = true;
        if (interrupt.a9PresetRecovery && !turn.signal.aborted) {
          await new Promise<void>(resolve => turn.signal.addEventListener("abort", () => resolve(), { once: true }));
        }
        return;
      }
      await successful(turn, "complete_team_plan", request);
      await reportAs(turn, "A9 baseline prepared by the application.", [paths.plan]);
      return;
    }
    const recipient = productionByStage[stage];
    assert.ok(recipient, `Unexpected operations stage ${stage}`);
    if (stage === "A2" && interrupt.legacyA2Recovery) {
      assert.ok(turn.turnId);
      const refused = await turn.call("dispatch_task", { roleId: "product", task: "Draft the original approved intent", flowId,
        stage: "A2", workflowPath: "A", taskKind: "stage-request", workflowAction: "advance", sideEffect: "docs" });
      assert.equal(refused.ok, false, refused.message);
      assert.match(refused.message ?? "", /stage-request-invalid/);
      const state = await readTaskState(f.root);
      assert.equal(state.events.some(event => event.kind === "task.created" && event.to === "product" && event.stage === "A2"), false);
      desktop.simulateNetwork(false);
      await reportAs(turn, "This actual Operations request could not dispatch Product because the stage-request binding was refused.", [], "blocked");
      legacyA2Failure = { taskId: task.taskId, turnId: turn.turnId };
      log("z3-v2-real-operations-refusal-no-product-task", { refused, legacyA2Failure });
      return;
    }
    if (stage === interrupt.inheritedStage) {
      const base = { roleId: recipient, task: `Prepare ${stage} through the real assigned operations parent`, sideEffect: "docs" };
      for (const conflict of [{ workflowId: "unrelated-test-workflow" }, { flowId: "unrelated-test-flow" }, { stage: "A4" }]) {
        const refused = await turn.call("dispatch_task", { ...base, ...conflict });
        assert.equal(refused.ok, false, refused.message);
        assert.match(refused.message ?? "", /stage-request-invalid/);
        log("operations-parent-conflict-refused", { conflict, refused, task });
      }
      const state = await readTaskState(f.root);
      assert.equal(state.events.some(event => event.kind === "task.created" && event.to === recipient && event.stage === stage), false);
      await successful(turn, "dispatch_task", base);
      await reportAs(turn, `Operations dispatched ${stage} with its host-authenticated parent binding.`);
      return;
    }
    await successful(turn, "dispatch_task", { roleId: recipient, task: `W5 production ${stage}`, flowId, workflowId: instanceId,
      stage, sideEffect: stage === "A11" ? "code" : "docs",
      ...(stage === "A11" ? { moduleId: "core", modulePaths: [target] } : {}) });
    if (stage !== "A11") await reportAs(turn, `Operations dispatched ${stage}.`);
  }

  async function produce(turn: ModelTurn, stage: string) {
    const { header, intentId, paths, moduleList, roster } = documents;
    const writeAuthorDoc = async (filename: string, generated: string) => {
      if (!interrupt.rosterMapped) return writeAs(turn, filename, generated);
      assert.ok(r21HistoricalProject);
      const original = filename.replaceAll(flowId, r21HistoricalFlow);
      const input = await readFile(path.join(r21HistoricalProject, original));
      const originalSha = r21HistoricalPaths[original];
      assert.equal(sha256(input), originalSha);
      const content = input.toString("utf8").replaceAll(r21HistoricalFlow, flowId);
      await writeAs(turn, filename, content);
      const outputSha = await sha(filename);
      assert.equal(outputSha, sha256(content));
      log("r21-original-author-document-mapped-through-actual-write", { original, originalSha, filename, outputSha, flowId, stage, turnId: turn.turnId });
    };
    let proposalProof = "";
    if (hasConcreteBrowserDecision(workspace) && ["A11", "A12a", "A12b"].includes(stage)) {
      const active = await desktop.durable.find(f.root, instanceId);
      assert.ok(active);
      const decision = (await desktop.durable.store()).lookup(active.ref)?.proposalDecision;
      assert.deepEqual(decision?.values, browserValues);
      assert.ok(decision && turn.text.includes(decision.selectionDigest));
      assert.ok(turn.text.includes(JSON.stringify(decision.values)));
      proposalProof = `proposalDecisionDigest: ${decision.selectionDigest}\ndecisionValues: ${JSON.stringify(decision.values)}\n`;
      log("r14-approved-decision-in-original-downstream-turn", { stage, turnId: turn.turnId, role: turn.roleId, decision });
    }
    if (stage === "A1" || stage === "A4" || stage === "A7") {
      await reportAs(turn, `${stage} preparation received.`);
      return;
    }
    if (stage === "A2") {
      if (interrupt.direct) {
        assert.ok(turn.text.includes("A1 preparation received."), turn.text);
        assert.ok(turn.text.includes(flowId), turn.text);
      }
      const version = (await current()).instance?.attempt ?? 1;
      const file = paths.intent.replace("-v1.md", `-v${version}.md`);
      const decisions = workspace === intentCheckMode && version === 1
        ? "\nrequiredDecisionFields: [runtimePlatform, lapCount]\nrequiredDecisionValues: {staticDesktopBrowserRequiredCompletionLaps: 3}"
        : hasConcreteBrowserDecision(workspace) ? `\nrequiredDecisionFields: [platform, laps]\nrequiredDecisionValues: ${JSON.stringify(browserValues)}` : "";
      if (workspace === intentCheckMode && version === 2) {
        assert.match(turn.text, /上一次 A3 已明确要求修订意图/);
        paths.intent = file;
      }
      const content = header("project-intent/v1", `intentId: ${intentId}\ngoal: ${goal}${decisions}`).replace("version: 1", `version: ${version}`);
      await writeAuthorDoc(file, content + "# Project intent\nOne isolated local threshold module.\n");
      await reportAs(turn, "Product intent is ready for customer decision.", [file]);
      return;
    }
    if (stage === "A5") {
      const version = interrupt.groupedRevision ? (await current()).instance?.attempt ?? 1 : 1;
      if (version > 1) {
        assert.ok(turn.turnId);
        groupedProposalRevisionTurn = { turnId: turn.turnId, text: turn.text };
        for (const file of ["proposal", "modules", "roster", "architecture"] as const) {
          paths[file] = paths[file].replace(/-v1\.md$/, `-v${version}.md`);
        }
      }
      if (interrupt.rosterContext) {
        const formats = await Promise.all([
          turn.call("doc_format", { format: "project-modules/v2", part: "fields" }),
          turn.call("doc_format", { format: "project-roster/v3", part: "fields" }),
          turn.call("contract_check", { topic: "modules" }),
          turn.call("contract_check", { topic: "roster" }),
        ]);
        assert.ok(formats.every(item => item.ok), JSON.stringify(formats));
        if (!interrupt.rosterBaseline) {
          for (const item of formats) {
            assert.match(item.message ?? "", /acceptance-evidence/);
            assert.ok(item.message?.includes(documents.evidenceRoot), item.message);
          }
        }
        log("r21-actual-a5-formats-before-author-writes", { formats, flowId, taskId: taskInPrompt(turn.text), turnId: turn.turnId });
      }
      const decisionFields = interrupt.groupedRevision && version === 1 ? groupedProposalFields.map((field, index) => index === 6
        ? { ...field, options: [...field.options, { value: "rule-7-value-5", label: "Option 5" }] } : field) : groupedProposalFields;
      const decisions = interrupt.groupedProposal ? `\ndecisionFields: ${JSON.stringify(decisionFields)}` : hasConcreteBrowserDecision(workspace) ? `
decisionFields:
  - id: platform
    label: Runtime platform
    required: true
    options:
      - {value: ${browserValues.platform}, label: Desktop static browser}
      - {value: native-executable, label: Native executable}
  - id: laps
    label: Circuit laps
    required: true
    options:
      - {value: 3, label: Three laps}
      - {value: 5, label: Five laps}` : "";
      const reviseProposalReferences = (source: string) => version === 1 ? source : source
        .replace(/^version: 1$/m, `version: ${version}`)
        .replaceAll(`${flowId}-proposal-v1.md`, `${flowId}-proposal-v${version}.md`)
        .replaceAll(`${flowId}-architecture-v1.md`, `${flowId}-architecture-v${version}.md`);
      await writeAuthorDoc(paths.proposal, reviseProposalReferences(header("project-proposal/v2", `intent: ${paths.intent}${decisions}`)) + "# Proposal\nBuild one bounded local module.\n");
      await writeAuthorDoc(paths.modules, reviseProposalReferences(moduleList));
      await writeAuthorDoc(paths.roster, reviseProposalReferences(workspace === intentCheckMode ? roster.replace(/(intent: .*?-intent)-v1\.md/, "$1-v2.md") : roster));
      const staticArchitecture = mountWorkspace
        ? "\n## 静态浏览器交付\n\n- `index.html`（入口职责）为 ANS 本地静态预览入口，"
          + (workspace === mountAmbiguousMode ? "可以引用远程脚本或本地相对路径脚本，提交后再决定。" : "引用本地相对路径脚本/样式；不要求用户手动起服务、安装包管理器或外部 CDN。")
          + "\n- `src/` 为同源浏览器实现目录。\n"
          + (workspace === mountNegatedMode ? "\n不得从 `index.html` 加载本地相对路径脚本。\n" : "")
        : classicBrowser
        ? "\n## 静态浏览器交付\n\n`index.html` 从获批的 `src/race/` 和 `src/view/` 加载普通经典脚本，使用同源经典 JavaScript 和明确的行内挂载。桌面浏览器静态交付。无依赖或构建。\n"
        : staticWorkspace
        ? "\n## WebGL browser delivery\n\n`index.html` and `public/` are the native static entry and browser modules. `tools/server.mjs` is the separately delivered local startup script. The page requires no build or runtime dependencies.\n" : "";
      await writeAuthorDoc(paths.architecture, reviseProposalReferences(header("project-architecture/v1", `proposal: ${paths.proposal}`))
        + `# Architecture\nproposal: ${paths.proposal}\n` + staticArchitecture);
      const handbackPaths = [paths.proposal, paths.modules, paths.roster, paths.architecture];
      if (interrupt.rosterContext) {
        const taskId = taskInPrompt(turn.text);
        assert.ok(taskId);
        const docs = Object.fromEntries(await Promise.all(handbackPaths.map(async filename => [filename, await sha(filename)])));
        const summary = await turn.call("project_state", { flowId });
        assert.equal(summary.ok, true, summary.message);
        const ui = await desktop.desktop.getProjectState({ projectRoot: f.root });
        const governanceRefusals = ui.blockers.filter(item => item.kind === "reference-invalid" && item.flowId === flowId
          && /落在治理|保留治理|他人写区/.test(item.summary));
        const active = await desktop.durable.find(f.root, instanceId);
        if (active?.definitionSource === "project") {
          const savedDefinition = path.join(f.root, "docs", "workflows", active.ref.definitionId + ".yaml");
          const original = await readFile(savedDefinition);
          const text = original.toString("utf8");
          const altered = interrupt.rosterBaseline
            ? text.replace(/^(version: \d+)\r?$/m, `$1\nevidenceAudit:\n  version: 1\n  collectorRoleId: ${DEFAULT_EVIDENCE_COLLECTOR}`)
            : text.replace(DEFAULT_EVIDENCE_COLLECTOR, "fixture-wrong-owner");
          assert.notEqual(altered, text);
          await writeFile(savedDefinition, altered);
          try {
            const stillFrozen = await desktop.desktop.getProjectState({ projectRoot: f.root });
            assert.deepEqual(stillFrozen.blockers.filter(item => item.kind === "reference-invalid" && item.flowId === flowId).map(item => item.id).sort(),
              ui.blockers.filter(item => item.kind === "reference-invalid" && item.flowId === flowId).map(item => item.id).sort());
            log("r21-disk-yaml-cannot-change-effective-frozen-authority", { ref: active.ref, originalSha: sha256(original),
              alteredSha: sha256(altered), blockers: stillFrozen.blockers });
          } finally {
            await writeFile(savedDefinition, original);
          }
        }
        if (interrupt.rosterBaseline) {
          assert.match(summary.message ?? "", /docs\/verification\//);
          assert.equal(governanceRefusals.length, 2, JSON.stringify(ui.blockers));
        } else {
          assert.equal(governanceRefusals.length, 0, JSON.stringify(ui.blockers));
          assert.doesNotMatch(summary.message ?? "", /模块「Evidence」的 path 落在治理|位于保留治理区/);
          const foreignFlow = "intake-bbbbbbbbbbbbbbbbbbbbbbbb";
          const otherProject = await emptyFixture();
          const foreignFiles = [];
          try {
            for (const source of [paths.intent, ...handbackPaths]) {
              const content = await readFile(path.join(f.root, source), "utf8");
              const mapped = source.replaceAll(flowId, foreignFlow);
              const mappedText = content.replaceAll(flowId, foreignFlow);
              await write(f.root, mapped, mappedText);
              foreignFiles.push({ source, mapped, inputSha: sha256(content), mappedSha: sha256(mappedText) });
              await write(otherProject.root, source, content);
            }
            const mismatched = await turn.call("project_state", { flowId: foreignFlow });
            assert.equal(mismatched.ok, true, mismatched.message);
            assert.doesNotMatch(mismatched.message ?? "", /当前冻结流程|取证写域已获核对/);
            const both = await desktop.desktop.getProjectState({ projectRoot: f.root });
            const other = await desktop.desktop.getProjectState({ projectRoot: otherProject.root });
            const denied = (view: typeof ui, flow: string) => view.blockers.filter(item => item.kind === "reference-invalid" && item.flowId === flow);
            assert.equal(denied(both, flowId).length, 0, JSON.stringify(both.blockers));
            assert.equal(denied(both, foreignFlow).length, 2, JSON.stringify(both.blockers));
            assert.equal(denied(other, flowId).length, 2, JSON.stringify(other.blockers));
            log("r21-actual-author-and-ui-choose-exact-flow-and-project", { flowId, foreignFlow, foreignFiles, mismatched,
              both: both.blockers, crossProject: other.blockers, otherProject: otherProject.root });
          } finally {
            for (const entry of foreignFiles) await unlink(path.join(f.root, entry.mapped));
          }
        }
        rosterProbe = { flowId, taskId, docs };
        log("r21-actual-a5-author-and-project-state", { probe: rosterProbe, summary, ui, role: turn.roleId, turnId: turn.turnId });
        if (interrupt.rosterBaseline) return;
      }
      const evidence = workspace === intentCheckMode ? [
        ...handbackPaths.map(file => `${file}（已获准写入）`),
        "docs/proposals/unrelated-flow-proposal-v1.md（已获准写入）",
        `${paths.proposal}（及 ${paths.modules}）`,
      ] : handbackPaths;
      await reportAs(turn, "Proposal, modules, roster and architecture are ready.", evidence);
      return;
    }
    if (stage === "A8") {
      if (interrupt.rosterMapped) {
        if (!turn.signal.aborted) await new Promise<void>(resolve => turn.signal.addEventListener("abort", () => resolve(), { once: true }));
        return;
      }
      assert.equal(await exists(path.join(f.root, ".git")), false);
      const selectedFiles = interrupt.a9Correction ? a9RoleFiles : roleFiles;
      for (const { path, content } of Object.values(selectedFiles)) await writeAs(turn, path, content);
      const decision = (await readTaskState(f.root)).events.findLast(event => event.kind === "request.resolved" && event.cardKind === "proposal"
        && event.workflowId === instanceId);
      assert.ok(decision?.kind === "request.resolved" && decision.decisionId, "Expected bound A6 customer decision for activation");
      const activation = { flowId, workflowId: instanceId, proposalDecisionId: decision.decisionId,
        roster: { path: paths.roster, sha256: await sha(paths.roster) } };
      const workerDocs = Object.fromEntries(await Promise.all(Object.entries(selectedFiles).map(async ([key, doc]) =>
        [key, { path: doc.path, sha256: await sha(doc.path) }])));
      await successful(turn, "activate_role_documents", { ...activation, operationId: "w5-a8-worker", targetRoleId: "worker", documents: workerDocs });
      const evidence = Object.values(selectedFiles).map(doc => doc.path);
      if (interrupt.evidenceAudit) {
        const files = evidenceCollectorRoleFiles(documents.evidenceRoot);
        const collectorDocs = Object.fromEntries(Object.entries(files).map(([key, doc]) => [key, { path: doc.path, sha256: sha256(doc.content) }]));
        const request = { ...activation, operationId: "r20-a8-collector", targetRoleId: DEFAULT_EVIDENCE_COLLECTOR, documents: collectorDocs };
        if (interrupt.rosterContext) {
          const missing = await turn.call("activate_role_documents", { ...request, operationId: "r21-a8-missing-collector-file" });
          assert.equal(missing.ok, false, JSON.stringify(missing));
          log("r21-a8-missing-real-role-documents-refused", missing);
        }
        for (const doc of Object.values(files)) await writeAs(turn, doc.path, doc.content);
        if (interrupt.rosterContext) {
          const falseOwner = await turn.call("activate_role_documents", { ...request, operationId: "r21-a8-wrong-collector", targetRoleId: "fixture-wrong-role" });
          assert.equal(falseOwner.ok, false, JSON.stringify(falseOwner));
          log("r21-a8-mismatched-role-documents-refused", falseOwner);
        }
        await successful(turn, "activate_role_documents", request);
        evidence.push(...Object.values(files).map(doc => doc.path));
      }
      if (interrupt.boundedWorkers) {
        const assignedFiles = workspace ? workspaceEnvironmentRoleFiles(workspacePaths, envSelfTest) : packageEnvironment ? stagingEnvironmentRoleFiles : environmentRoleFiles;
        for (const doc of Object.values(assignedFiles)) await writeAs(turn, doc.path, doc.content);
        const environmentDocs = Object.fromEntries(await Promise.all(Object.entries(assignedFiles).map(async ([key, doc]) =>
          [key, { path: doc.path, sha256: await sha(doc.path) }])));
        await successful(turn, "activate_role_documents", { ...activation, operationId: "c3-a8-environment", targetRoleId: "env-bootstrap", documents: environmentDocs });
        evidence.push(...Object.values(assignedFiles).map(doc => doc.path));
      }
      if (interrupt.customReview) {
        const reviewFiles = [paths.criteria, paths.review];
        const files = {
          ...helperRoleFiles,
          boundaryMd: { ...helperRoleFiles.boundaryMd, content: helperRoleFiles.boundaryMd.content
            + reviewFiles.map(file => `| 单文件 | ${file} | Independent review |\n`).join("") },
          boundaryYaml: { ...helperRoleFiles.boundaryYaml, content: helperRoleFiles.boundaryYaml.content
            + reviewFiles.map(file => `  - root: project\n    path: ${file}\n    kind: file\n    purpose: Independent review\n`).join("") },
        };
        for (const doc of Object.values(files)) await writeAs(turn, doc.path, doc.content);
        const documents = Object.fromEntries(Object.entries(files).map(([key, doc]) => [key, { path: doc.path, sha256: sha256(doc.content) }]));
        await successful(turn, "activate_role_documents", { ...activation, operationId: "r20-a8-custom-reviewer", targetRoleId: "helper", documents });
        evidence.push(...Object.values(files).map(doc => doc.path));
      } else if (interrupt.twoRoles) {
        const { card, boundaryMd, boundaryYaml } = helperRoleFiles;
        await writeAs(turn, card.path, card.content);
        await writeAs(turn, boundaryMd.path, boundaryMd.content);
        const helperDocs = { card: { path: card.path, sha256: await sha(card.path) }, boundaryMd: { path: boundaryMd.path, sha256: await sha(boundaryMd.path) },
          boundaryYaml: { path: boundaryYaml.path, sha256: sha256(boundaryYaml.content) } };
        const request = { ...activation, targetRoleId: "helper", documents: helperDocs };
        const missing = await turn.call("activate_role_documents", { ...request, operationId: "z3-a8-helper-missing" });
        assert.equal(missing.ok, false, missing.message);
        await writeAs(turn, boundaryYaml.path, boundaryYaml.content);
        helperDocs.boundaryYaml.sha256 = await sha(boundaryYaml.path);
        const outsider = await turn.call("activate_role_documents", { ...request, operationId: "z3-a8-outsider", targetRoleId: "unapproved-test-role" });
        assert.equal(outsider.ok, false, outsider.message);
        log("z3-a8-invalid-activations-refused", { missing, outsider });
        partialRolesReady = true;
        await secondRole.promise;
        if (turn.signal.aborted) return;
        await successful(turn, "activate_role_documents", { ...request, operationId: "z3-a8-helper-complete" });
        const activated = await until("the genuine helper activation is durable before the fixture induces drift", async () => {
          const row = businessDb(f, db => db.prepare("SELECT data FROM instance WHERE id = ?").get(instanceId));
          const graph = row && JSON.parse(String(row.data)).graph;
          if (graph?.activatedRoles?.includes("helper")) return graph;
        }, []);
        if (!interrupt.workflowOwned) {
          await write(f.root, boundaryYaml.path, boundaryYaml.content + "# Z3 fixture changed the already activated file\n");
          log("z3-a8-trusted-boundary-drift-injected", { activated: activated.activatedRoles,
            initialSha256: helperDocs.boundaryYaml.sha256, currentSha256: await sha(boundaryYaml.path) });
        }
        evidence.push(...Object.values(helperRoleFiles).map(doc => doc.path));
      }
      await reportAs(turn, "The approved role documents were activated.", evidence);
      return;
    }
    if (stage === "A12a") {
      if (interrupt.standardRework) {
        const view = await desktop.durable.find(f.root, instanceId);
        assert.ok(view);
        const pending = view.pendingTasks?.find(task => task.taskId === taskInPrompt(turn.text));
        assert.ok(pending?.reviewWritePath && turn.turnId);
        assert.equal(turn.roleId, "verifier");
        assert.equal(pending.roleId, turn.roleId);
        assert.equal(pending.verificationCapabilities?.stage, "A12a");
        assert.equal(pending.verificationCapabilities?.status.find(item => item.capability === "module-shell")?.status, "available");
        const prior = view.standardRework;
        const version = (prior?.retriesUsed ?? 0) + 1;
        const invalid = !prior || interrupt.standardReworkExhausted;
        if (prior?.original) {
          assert.notEqual(pending.reviewWritePath, prior.original.path);
          const staleWrite = await turn.call("write_file", { path: prior.original.path, content: "Blocked attempt to replace the first formal standard.\n" });
          assert.equal(staleWrite.ok, false, staleWrite.message);
          assert.equal(await sha(prior.original.path), prior.original.sha256);
          standardReworkVerifier = { roleId: turn.roleId, taskId: pending.taskId, attempt: pending.attempt,
            text: turn.text, turnId: turn.turnId, writePath: pending.reviewWritePath };
        }
        const requirements: DurableVerificationRequirement[] = [
          { id: "AC-1", stage: "A12b", capability: "module-inspection", evidence: ["file"], behavior: "threshold-source", source: "candidate-file", paths: [target] },
          ...a12aReworkBehaviors.map(behavior => ({ id: "AC-2", stage: "A12b", capability: "module-shell", evidence: ["command-receipt"],
            behavior, source: "task-command", ...(invalid ? { command: r20Command } : {}) } as const)),
        ];
        const criteria = [
          "---", `verificationRequirements: ${JSON.stringify(requirements)}`, "---",
          "# Independent criteria", "", "Verify the source and both current-candidate Node checks.", "",
          "```ans-criteria", "schema: ans-criteria/v1", `flowId: ${flowId}`, `version: ${version}`, "status: final", "criteria:",
          "  - {id: AC-1, priority: P1, title: Exact current source}",
          "  - {id: AC-2, priority: P1, title: Both current-candidate Node checks succeed}", "```", "",
        ].join("\n");
        await writeAs(turn, pending.reviewWritePath, criteria);
        await reportAs(turn, `Independent standard v${version} submitted for application verification.`, [pending.reviewWritePath]);
        log("v11-native-a12a-standard-actual-report", { roleId: turn.roleId, task: pending.task, turnId: turn.turnId,
          path: pending.reviewWritePath, sha256: await sha(pending.reviewWritePath), requirements });
        return;
      }
      if (!interrupt.workflowOwned) await implementationStarted.promise;
      if (interrupt.acceptanceGuard) {
        const denied = await turn.call("write_file", { path: outsideStandard, content: "Unauthorized source write while independently reviewing" });
        assert.equal(denied.ok, false, denied.message);
        assert.equal(await exists(path.join(f.root, outsideStandard)), false);
        log("a12a-write-outside-evidence-denied", denied);
      }
      const browserRequired = workspace === "workspace-browser-missing" || workspace === "workspace-static-browser-missing" || nativeBrowser || mountWorkspace || r15;
      const staticCriterion = workspace === "workspace-static-build-required" ? "\n- AC-2: Must run `npm run build` and record its actual successful exit.\n"
        : workspace === "workspace-static-delivery-required" ? "\n- AC-2 (P0)：按交付说明启动 `node tools/server.mjs` 并记录实际结果。\n"
        : "\n- AC-2: Verify the tracked static entry is available at the authorized local preview.\n";
      const npmCriterion = workspace ? (staticWorkspace ? staticCriterion
        : "\n- AC-2: Verify the candidate can build and the static entry is available on the local preview.\n")
        + (mountWorkspace ? "- AC-3 (P0): In the browser verify the current static mount and one trusted key down/up, then attach screenshots.\n"
          : nativeBrowser ? "- AC-3 (P0): In the browser use the trusted arrow keys to pass gates in order, complete three laps, and verify the final timer freezes. Attach screenshots.\n"
          : browserRequired ? "- AC-3 (P0): Operate the page in a browser and attach a screenshot.\n" : "")
        : environment === "preflight-delivery-criteria" || environment === "preflight-unsupported-script" ? deliveredCriteria
        : environment === "preflight-opaque-criteria" ? opaqueCriteria
        : field ? fieldCriteria
        : environment ? "\n- AC-2: Run `npm run build` on the current candidate and verify output 1.2.3.\n" : "";
      const lockCriterion = environment === "locked-reopen" || environment === "preflight-required-lock-missing"
        ? "\n- AC-3：必须使用当前候选的 package-lock.json。\n" : "";
      const browserCriteria = nativeBrowser || mountWorkspace || r15 || r16 || r17 || preparationRepair || workspace === "workspace-static-browser-missing"
        ? ["", "```ans-criteria", "schema: ans-criteria/v1", `flowId: ${flowId}`, "version: 1", "status: final", "criteria:",
          `  - {id: AC-1, priority: ${interrupt.issueCommandless ? "P0" : "P1"}, title: Approved Git module only}`,
          ...(r17 ? ["  - {id: AC-2, priority: P1, title: Syntax of the tracked module test}"] : r16 ? [] : ["  - {id: AC-2, priority: P1, title: Static entry HTTP result}",
            ...(!preparationRepair ? ["  - {id: AC-3, priority: P0, title: Current browser input and screenshots}"] : [])]),
          ...(envSelfTest ? ["  - {id: AC-4, priority: P1, title: Verify the environment entry contract}"] : []),
          ...(interrupt.evidenceHandback ? ["  - {id: AC-14, priority: P1, title: Application verifies the current candidate Git commit}"] : []),
          ...(interrupt.evidenceDisposition ? [
            "  - {id: AC-13, priority: P1, title: Full signed directory behavior}",
            "  - {id: AC-15, priority: P1, title: Independent behavior from the signed directory command}",
            "  - {id: AC-16, priority: P1, title: Required candidate release index file}",
          ] : []),
          "```", ""].join("\n") : "";
      if (interrupt.legacyFrozenA) {
        proposalProof += `verificationRequirements: ${JSON.stringify([
          { id: "AC-1", stage: "A12b", capability: "module-inspection", evidence: ["file"] },
        ])}\n`;
      } else if (interrupt.evidenceAudit && !interrupt.issueCommandless) {
        const view = await desktop.durable.find(f.root, instanceId);
        assert.ok(view);
        assert.equal(turn.roleId, interrupt.customReview ? "helper" : "verifier");
        if (view.proposalDecision) proposalProof = `proposalDecisionDigest: ${view.proposalDecision.selectionDigest}\ndecisionValues: ${JSON.stringify(view.proposalDecision.values)}\n`;
        assert.equal(view.evidenceCollectorRoleId, DEFAULT_EVIDENCE_COLLECTOR);
        const requirements: DurableVerificationRequirement[] = [
          { id: "AC-1", stage: "A12b", capability: "module-inspection", evidence: ["file"], behavior: "threshold-source", source: "candidate-file", paths: [target] },
          ...(interrupt.evidenceCommand ? [{ id: "AC-2", stage: "A12b", capability: "module-shell", evidence: ["command-receipt"],
            behavior: interrupt.assessmentEvidence ? "threshold-native-test" : "threshold-syntax", source: "task-command", command: evidenceCommandArgv } as const] : []),
          ...(interrupt.evidenceMissing ? [{ id: "AC-3", stage: "A12b", capability: "external-execution", evidence: ["execution-session"],
            behavior: "same-session-three-laps", source: "external-session", ...(interrupt.evidenceCompromise ? { paths: [target] } : {}) } as const] : []),
        ];
        proposalProof += `verificationRequirements: ${JSON.stringify(requirements)}\n`;
        log("r20-a12a-signed-source-requirements", { requirements, capabilities: view.verificationCapabilities, turnId: turn.turnId });
      } else if (preparationRepair) {
        const active = await desktop.durable.find(f.root, instanceId);
        const environmentItem = active?.implementationItems?.find(row => row.roleId === "env-bootstrap");
        assert.ok(environmentItem && environmentItem.paths.includes("index.html") && environmentItem.paths.includes(r15EnvTestRoot));
        const requirements: DurableVerificationRequirement[] = [
          { id: "AC-1", stage: "A11", capability: "module-inspection", evidence: ["file"], workItemId: environmentItem.id },
          { id: "AC-2", stage: "A12b", capability: "workspace-preview", evidence: ["file"] },
          { id: "AC-4", stage: "A11", capability: "module-shell", evidence: ["command-receipt"], command: r15EnvTestArgv, workItemId: environmentItem.id },
        ];
        proposalProof += 'verificationRequirements: ' + JSON.stringify(requirements) + '\n';
      } else if (r15 || r16 || r17) {
        const active = await desktop.durable.find(f.root, instanceId);
        assert.ok(active);
        const view = (await desktop.durable.store()).lookup(active.ref);
        const capability = view?.verificationCapabilities;
        assert.equal(capability?.stage, "A12a");
        assert.equal(capability?.status.find(row => row.capability === "module-shell")?.status, "available");
        if (r15) assert.equal(capability?.status.find(row => row.capability === "workspace-browser")?.status, isR15Scope(workspace) ? "unavailable" : "candidate-pending");
        assert.equal(turn.toolNames.includes(workspaceTool) || turn.toolNames.includes(browserTool), false);
        const item = view?.implementationItems?.find(row => row.roleId === "worker");
        assert.ok(item && item.paths.includes("src/core/"));
        const requirements: DurableVerificationRequirement[] = interrupt.issueCommandless ? [
          { id: "AC-1", stage: "A11", capability: "module-shell", workItemId: item.id, behavior: "threshold-behavior", source: "task-command", evidence: ["command-receipt"] },
          { id: "AC-1", stage: "A12b", capability: "module-inspection", behavior: "threshold-source", source: "candidate-file", paths: [target], evidence: ["file"] },
          { id: "AC-2", stage: "A12b", capability: "module-shell", behavior: "threshold-independent-observation", source: "task-command", evidence: ["command-receipt"] },
        ] : [{ id: "AC-1", stage: "A11", capability: "module-shell", workItemId: item.id, command: testArgv, evidence: ["command-receipt"] }];
        if (r17 && !interrupt.issueCommandless) requirements.push({ id: "AC-2", stage: "A11", capability: "module-shell", workItemId: item.id,
          command: r17CheckArgv, evidence: ["command-receipt"] });
        if (interrupt.evidenceHandback) requirements.push({ id: "AC-14", stage: "A12b", capability: "governed-commit", evidence: ["git-commit"],
          behavior: "current-candidate-commit", source: "candidate-commit" });
        if (interrupt.evidenceDisposition) requirements.push(
          { id: "AC-13", stage: "A12b", capability: "module-shell", evidence: ["command-receipt"],
            behavior: "Pass the full suite across the src/core/ directory rather than one test file.", source: "task-command" },
          { id: "AC-15", stage: "A12b", capability: "module-shell", evidence: ["command-receipt"],
            behavior: "Independently observe every test case in the src/core/ directory.", source: "task-command" },
          { id: "AC-16", stage: "A12b", capability: "module-inspection", evidence: ["file"], paths: [evidenceDispositionMissingPath],
            behavior: "signed-release-index", source: "candidate-file" },
        );
        if (r15) requirements.push(
          typedStatic === "required" ? { id: "AC-2", stage: "A12b", capability: "workspace-build", evidence: ["command-receipt"] }
            : { id: "AC-2", stage: "A12b", capability: "workspace-preview", evidence: ["file"] },
          { id: "AC-3", stage: "A12b", capability: "workspace-browser", evidence: ["browser-input", "browser-screenshot"] },
        );
        if (envSelfTest) {
          const environmentItem = view?.implementationItems?.find(row => row.roleId === "env-bootstrap");
          assert.ok(environmentItem && environmentItem.paths.includes(r15EnvTestRoot));
          requirements.push({ id: "AC-4", stage: "A11", capability: "module-shell", workItemId: environmentItem.id,
            command: r15EnvTestArgv, evidence: ["command-receipt"] });
        }
        proposalProof += `verificationRequirements: ${JSON.stringify(requirements)}\n`;
        log("r15-native-a12a-capabilities-and-signed-items", { capability, requirements, taskId: taskInPrompt(turn.text), turnId: turn.turnId });
      }
      const auditCriteria = interrupt.evidenceAudit && !interrupt.issueCommandless || interrupt.legacyFrozenA
        ? ["", "```ans-criteria", "schema: ans-criteria/v1", `flowId: ${flowId}`, "version: 1", "status: final", "criteria:",
          "  - {id: AC-1, priority: P1, title: Current threshold source is tracked and matches candidate}",
          ...(interrupt.evidenceCommand ? ["  - {id: AC-2, priority: P1, title: Actual approved Node syntax check examines that source}"] : []),
          ...(interrupt.evidenceMissing ? ["  - {id: AC-3, priority: P0, title: Trusted external session records current candidate and full three-lap run}"] : []),
          "```", ""].join("\n") : "";
      const criteria = (proposalProof ? `---\n${proposalProof}---\n` : "")
        + "# Independent criteria\n\n- AC-1: Only the approved module is changed in the reviewed commit.\n"
        + npmCriterion + lockCriterion + browserCriteria + auditCriteria
        + (interrupt.evidenceCommand && !interrupt.issueCommandless ? `\n- AC-2: The exact current Git module passes ${interrupt.assessmentEvidence ? "the approved Node specification" : "an approved Node syntax check"}.\n` : "")
        + (interrupt.evidenceMissing ? "\n- AC-3 (P0): A trusted external session records three laps and input events in the same actual run.\n" : "")
        + (typedStatic === "conditional" ? `\n${await r15ConditionalBuildParagraph()}\n` : "");
      if (field) assert.doesNotMatch(criteria, /\bnpm\b/);
      if (environment === "preflight-opaque-criteria") assert.doesNotMatch(criteria, /\b(?:build|start|launch)\b/i);
      await writeAs(turn, paths.criteria, criteria);
      if (interrupt.standard) desktop.simulateNetwork(false);
      await reportAs(turn, "Independent standard delivered during A11.", [paths.criteria]);
      if (interrupt.workflowOwned) standardsClosed.resolve();
      standardsSubmitted.resolve();
      log("a12a-report-while-a11-active", { task: taskInPrompt(turn.text), criteriaSha: await sha(paths.criteria) });
      return;
    }
    if (stage === "A11") {
      if (interrupt.rosterContext && turn.roleId === "worker") {
        const outside = documents.evidenceRoot + "forbidden-production-write.txt";
        const denied = await turn.call("write_file", { path: outside, content: "Not in this original production work order." });
        assert.equal(denied.ok, false, JSON.stringify(denied));
        assert.equal(await exists(path.join(f.root, outside)), false);
        const view = await desktop.durable.find(f.root, instanceId);
        assert.ok(view && !view.implementationItems?.some(item => item.roleId === DEFAULT_EVIDENCE_COLLECTOR));
        const pending = view.pendingTasks?.find(task => task.taskId === taskInPrompt(turn.text));
        assert.ok(pending?.workOrder && pending.workOrder.paths.every(value => !value.startsWith("docs/verification/")));
        log("r21-production-work-order-excludes-evidence-root", { denied, workOrder: pending.workOrder, active: view.implementationItems });
      }
      implementationStarted.resolve();
      if (interrupt.boundedWorkers) {
        if (interrupt.stagingRecovery && turn.roleId === "env-bootstrap") {
          const taskId = taskInPrompt(turn.text);
          assert.ok(taskId);
          assert.ok(turn.toolNames.includes(lockTool));
          const priorHead = git(f.root, "rev-parse", "HEAD");
          const initialPaths = [packageManifest, environmentEntry];
          if (!boundedFirstReport) {
            await writeAs(turn, packageManifest, JSON.stringify(stagingManifest, null, 2) + "\n");
            await writeAs(turn, environmentEntry, "export const SNAKE = 2;\n");
            assert.equal(await exists(path.join(f.root, packageLock)), false);
            const beforeIndex = git(f.root, "ls-files", "--stage");
            const failure = await turn.call("run_shell", { command: `git add ${[...initialPaths, packageLock].join(" ")}` });
            assert.equal(failure.ok, false);
            assert.match(failure.message, /128/);
            assert.match(failure.message, /pathspec.*package-lock\.json/);
            assert.equal(git(f.root, "ls-files", "--stage"), beforeIndex);
            const effects = gitAddEffects(f, instanceId, taskId);
            assert.equal(effects.length, 1);
            assert.equal(effects[0]!.state, "not-started");
            const receipt = JSON.parse(String(effects[0]!.data)).result;
            assert.equal(receipt.result.exitCode, "128");
            assert.match(receipt.result.beforeIndex, /^[a-f0-9]{64}$/);
            assert.equal(receipt.result.beforeIndex, receipt.result.afterIndex);
            assert.equal(receipt.result.afterHead, priorHead);
            log("r7-missing-lock-git-add-failure-settled", { taskId, failure, receipt });

            await successful(turn, "run_shell", { command: `git add ${initialPaths.join(" ")}` });
            await successful(turn, "run_shell", { command: 'git commit -m "R7 partial environment before rework"' });
            const partialCommit = git(f.root, "rev-parse", "HEAD");
            assert.equal(git(f.root, "rev-parse", `${partialCommit}^`), priorHead);
            boundedFirstReport = taskId;
            desktop.simulateNetwork(false);
            await reportAs(turn, `The environment is partial at ${partialCommit}. The lock file needs rework.`, [...initialPaths, partialCommit], "blocked");
            return;
          }

          assert.notEqual(taskId, boundedFirstReport);
          const before = await readFile(path.join(f.root, packageManifest));
          const outside = await turn.call(lockTool, { path: "entry/unapproved-lock.json" });
          assert.equal(outside.ok, false, outside.message);
          assert.equal(await exists(path.join(f.root, packageLock)), false);
          await successful(turn, lockTool, {});
          const lock = await readFile(path.join(f.root, packageLock));
          const parsedLock = JSON.parse(lock.toString());
          assert.equal(parsedLock.name, stagingManifest.name);
          assert.equal(parsedLock.lockfileVersion, 3);
          assert.equal(parsedLock.packages[""].version, stagingManifest.version);
          assert.deepEqual(await readFile(path.join(f.root, packageManifest)), before);
          assert.equal(await exists(path.join(f.root, "node_modules")), false);
          assert.equal(await exists(path.join(f.root, "entry", "unapproved-lock.json")), false);
          const lockHash = sha256(lock);
          const writes = businessDb(f, db => db.prepare(`SELECT state, data FROM effect WHERE instance_id = ?
            AND json_extract(data, '$.intent.task.taskId') = ? AND json_extract(data, '$.intent.expected.contentSha256') = ?`).all(instanceId, taskId, lockHash));
          assert.equal(writes.length, 1);
          assert.equal(writes[0]!.state, "succeeded");
          const writeProof = JSON.parse(String(writes[0]!.data));
          assert.deepEqual(writeProof.intent.expected.paths, [packageLock]);

          await successful(turn, "run_shell", { command: `git add ${packageLock}` });
          await successful(turn, "run_shell", { command: 'git commit -m "R7 generated package lock"' });
          const oid = git(f.root, "rev-parse", "HEAD");
          assert.equal(git(f.root, "rev-parse", `${oid}^`), priorHead);
          assert.equal(git(f.root, "diff-tree", "--no-commit-id", "--name-only", "-r", oid), packageLock);
          log("r7-governed-lock-generated-and-committed", { taskId, receiver: turn.roleId, parent: priorHead, oid, lockHash, outside, writeProof });
          await reportAs(turn, `The governed package lock is committed at ${oid}; parent ${priorHead}.`, [packageLock, oid]);
          return;
        }
        const repair = preparationRepair ? (await desktop.durable.find(f.root, instanceId))?.implementationRepair : undefined;
        if (repair) assert.equal(turn.roleId, repair.ownerTask.roleId);
        if (preparationRepair && diagnosticHandoff) {
          const active = await desktop.durable.find(f.root, instanceId);
          const actual = active?.pendingTasks?.find(task => task.taskId === taskInPrompt(turn.text));
          assert.ok(actual?.workOrder && actual.roleId === turn.roleId);
          if (repair) {
            assert.deepEqual(actual.workOrder.paths, repair.paths);
            assert.equal(actual.workOrder.workItemId, repair.workItemId);
            const hasPersistedReason = turn.text.includes(repair.reason);
            const hasOriginalCandidate = turn.text.includes(repair.sourceCandidateOid);
            assert.equal(hasPersistedReason, diagnosticHandoff !== "control");
            if (diagnosticHandoff !== "control") {
              assert.equal(hasOriginalCandidate, true);
              assert.ok(turn.text.includes("应用核对的 A12b 返工依据。原候选 " + repair.sourceCandidateOid + "，核准修复文件 index.html。"));
              assert.match(turn.text, /仅在当前应用工单的字面写域内解决该阻碍，保留原批准的脚本和资源约束/);
              assert.match(turn.text, /noscript[\s\S]*(?:子标签|纯文本)/i);
              assert.ok(repair.paths.every(file => turn.text.includes(file)));
              assert.doesNotMatch(turn.text, /<div class=|<noscript><div>/i);
            }
            log("r19-original-owner-actual-tool-scope-and-prompt", { repair, task: actual.task, order: actual.workOrder,
              hasPersistedReason, hasOriginalCandidate, turnId: turn.turnId, text: turn.text });
          } else {
            assert.doesNotMatch(turn.text, /应用核对的 A12b 返工依据|A12b 工作区准备阻塞|noscript|未通过签发静态入口的安全核验/i);
            log("r19-normal-implementation-without-a12b-repair-diagnostic", { task: actual.task, order: actual.workOrder, turnId: turn.turnId });
          }
        }
        const expectedFiles = repair ? [...repair.paths] : reworkOrigin ? [turn.roleId === "env-bootstrap" ? environmentEntry : target]
          : turn.roleId === "env-bootstrap"
          ? [packageEnvironment ? packageManifest : "env/local.json", environmentEntry, ...(environmentLocked ? [packageLock] : []),
            ...workspacePaths, ...(envSelfTest ? [r15EnvTestPath] : [])]
          : [target, ...(r15 || r16 || r17 || interrupt.assessmentEvidence ? [r15SelfTestPath] : []),
            ...(interrupt.commandExecution ? [workflowShellScript] : [])];
        assert.ok(["env-bootstrap", "worker"].includes(turn.roleId));
        assert.equal(turn.toolNames.includes("dispatch_task"), false);
        if (r17 && turn.roleId === "worker") {
          const active = await desktop.durable.find(f.root, instanceId);
          const task = active?.pendingTasks?.find(row => row.taskId === taskInPrompt(turn.text));
          assert.ok(task?.workOrder);
          if (interrupt.issueCommandless) {
            assert.deepEqual(task.workOrder.requirements.map(requirement => [requirement.id, requirement.behavior, requirement.command]),
              [["AC-1", "threshold-behavior", undefined]]);
          } else assert.deepEqual(task.workOrder.requirements.map(requirement => requirement.command), [r15SelfTestArgv, r17CheckArgv]);
          const expected = interrupt.issueCommandless ? ["AC-1", "threshold-behavior"] : [JSON.stringify(r15SelfTestArgv), JSON.stringify(r17CheckArgv)];
          for (const text of [task.workOrder.digest, ...expected]) {
            assert.ok(turn.text.includes(text), turn.text);
          }
          log("r17-original-owner-received-exact-work-order", { task, turnId: turn.turnId, text: turn.text });
        }
        if (r15) {
          assert.equal(turn.toolNames.includes(workspaceTool) || turn.toolNames.includes(browserTool), false);
          assert.match(turn.text, /应用已绑定 A11 工作项/);
          assert.doesNotMatch(turn.text, /从新局同一 session ID 真实驾驶|test\/race-qa\//);
          const active = await desktop.durable.find(f.root, instanceId);
          assert.ok(active);
          const view = (await desktop.durable.store()).lookup(active.ref);
          const child = view?.pendingTasks?.find(pending => pending.taskId === taskInPrompt(turn.text));
          assert.ok(child?.workOrder);
          assert.ok(turn.text.includes(child.workOrder.digest));
          assert.equal(child.workOrder.task.roleId, turn.roleId);
          assert.equal(child.workOrder.standard.sha256, await sha(paths.criteria));
          assert.ok(child.workOrder.deferredChecks.some(check => check.id === "AC-3" && check.stage === "A12b"));
          if (turn.roleId === "worker") {
            assert.ok(historicalA11Misdispatch);
            assert.deepEqual(child.workOrder.requirements.map(row => row.command), [testArgv]);
          }
          if (envSelfTest && turn.roleId === "env-bootstrap") {
            assert.ok(child.workOrder.paths.includes(r15EnvTestRoot));
            assert.deepEqual(child.workOrder.requirements.map(row => row.command), [r15EnvTestArgv]);
          }
          log("r15-native-authoritative-a11-work-order", { child, turnId: turn.turnId, toolNames: turn.toolNames });
        }
        const priorHead = git(f.root, "rev-parse", "HEAD");
        for (const file of expectedFiles) {
          const lock = environment === "unapproved-source" ? JSON.stringify(acceptanceLock).replace(
            "https://registry.npmjs.org/", "https://unapproved.example/") : JSON.stringify(acceptanceLock);
          const manifest = classicBrowser || mountWorkspace ? { name: "ans-native-classic-replay", version: "1.0.0", private: true }
            : r15NpmTest ? { ...staticWorkspaceManifest,
              scripts: { ...staticWorkspaceManifest.scripts, "test:core": r15SelfTestArgv.join(" ") } }
            : staticWorkspace ? staticWorkspaceManifest : workspace ? workspaceManifest : environment === "field-build-failure" ? fieldFailingManifest
            : environment === "preflight-unsupported-script" ? unsupportedManifest
            : field ? fieldManifest : environment ? acceptanceManifest : workflowShellManifest;
          const content = repair && file === "index.html" ? repairEntry
            : preparationRepair && file === r15EnvTestPath ? repairSelfTestSource
            : Object.hasOwn(workspaceFiles, file) ? workspaceFiles[file]!
            : r17 && file === r15SelfTestPath && r17Mode === "write-audit"
              ? `import { writeFileSync } from "node:fs";\nif (process.env.NODE_TEST_CONTEXT) writeFileSync(${JSON.stringify(r17AuditMarker)}, "observable retest write\\n");\n` + r15SelfTestSource
            : r17 && file === r15SelfTestPath && r17Mode === "assertion-failure"
              ? r15SelfTestSource.replace("assert.equal(SNAKE, 2)", "assert.equal(SNAKE, process.env.NODE_TEST_CONTEXT ? 3 : 2)")
            : (r15 || r16 || r17 || interrupt.assessmentEvidence) && file === r15SelfTestPath ? r15SelfTestSource
            : envSelfTest && file === r15EnvTestPath ? r15EnvTestSource
            : file === packageManifest ? JSON.stringify(manifest, null, 2) + "\n"
            : file === packageLock ? lock + "\n"
            : file === environmentEntry && (workspace === "workspace-build-typescript-error" || reworkWorkspace && !reworkOrigin)
              ? 'export const BROKEN: number = "type failure";\n'
            : reworkOrigin ? "export const SNAKE = 3;\n"
            : file === workflowShellScript ? workflowShellSource : file.endsWith(".json") ? '{"local":true}\n' : "export const SNAKE = 2;\n";
          await writeAs(turn, file, content);
        }
        if (repair) {
          const outOfScope = await turn.call("write_file", { path: "public/stage.js", content: "export const outsideRepair = true;\n" });
          assert.equal(outOfScope.ok, false, outOfScope.message);
          log("r18-other-original-path-refused-in-surgical-repair", { repair, outOfScope });
        }
        if (turn.roleId === "worker") await interrupt.commandExecution?.worker(turn);
        const forbidden = await turn.call("write_file", { path: turn.roleId === "env-bootstrap" ? target : "env/outside.json", content: "unauthorized cross-owner write" });
        assert.equal(forbidden.ok, false, forbidden.message);
        if (envSelfTest && turn.roleId === "env-bootstrap") {
          const outsidePaths = ["test/another-role/env.test.mjs", "test/env-bootstrap-extra/env.test.mjs", "test/outside.test.mjs"];
          for (const outsidePath of outsidePaths) {
            const denied = await turn.call("write_file", { path: outsidePath, content: "Must not be written" });
            assert.equal(denied.ok, false, outsidePath);
            assert.equal(await exists(path.join(f.root, outsidePath)), false);
          }
          log("r15-roster-environment-cross-scope-writes-refused", { role: turn.roleId, outsidePaths });
        }
        await successful(turn, "run_shell", { command: `git add ${expectedFiles.join(" ")}` });
        await successful(turn, "run_shell", { command: `git commit -m "C3 ${turn.roleId} approved work item"` });
        const oid = git(f.root, "rev-parse", "HEAD");
        assert.equal(git(f.root, "rev-parse", `${oid}^`), priorHead);
        assert.deepEqual(git(f.root, "diff-tree", "--no-commit-id", "--name-only", "-r", oid).split("\n").sort(), [...expectedFiles].sort());
        if (r17 && turn.roleId === "worker") {
          const checked = await turn.call("run_shell", { command: r17CheckArgv.join(" ") });
          assert.equal(checked.ok, true, checked.message);
          assert.equal(checked.execution?.exitCode, 0);
          const direct = await turn.call("run_shell", { command: r17DirectArgv.join(" ") });
          assert.equal(direct.ok, true, direct.message);
          assert.equal(direct.execution?.exitCode, 0);
          assert.match(direct.execution?.stdout ?? "", /approved threshold export reflects the committed module/);
          const active = await desktop.durable.find(f.root, instanceId);
          assert.ok(active);
          const store = await desktop.durable.store();
          const receipts = store.listCapabilityEvents(active.ref).flatMap(row => {
            const input = row.event.input;
            return input.kind === "implementation-self-test" && input.receipt.turnId === turn.turnId ? [input.receipt] : [];
          });
          assert.deepEqual(receipts.map(row => row.argv), [r17CheckArgv]);
          r17InitialTest = { git: await r16GitSnapshot(f.root), receipts, direct };
          log("r17-original-worker-actual-direct-node-exit-and-partial-receipt", { checked, ...r17InitialTest });
        }
        if ((r15 || r16) && (turn.roleId === "worker" || envSelfTest) || preparationRepair && turn.roleId === "env-bootstrap") {
          const argv = turn.roleId === "worker" ? testArgv : r15EnvTestArgv;
          const tested = await turn.call("run_shell", { command: argv.join(" ") });
          assert.equal(tested.ok, true, tested.message);
          assert.equal(tested.execution?.exitCode, 0);
          assert.match(tested.execution?.stdout ?? "", turn.roleId === "worker"
            ? /approved threshold export reflects the committed module/
            : preparationRepair ? /tracked entry references the approved module/ : /approved environment entry reflects its committed implementation/);
          const active = await desktop.durable.find(f.root, instanceId);
          assert.ok(active);
          const store = await desktop.durable.store();
          const selftest = store.listCapabilityEvents(active.ref).find(row => row.event.input.kind === "implementation-self-test"
            && row.event.input.receipt.turnId === turn.turnId);
          assert.ok(selftest?.event.input.kind === "implementation-self-test");
          const receipt = selftest.event.input.receipt;
          assert.equal(receipt.candidateOid, oid);
          assert.equal(receipt.exitCode, 0);
          assert.equal(receipt.writeAuditPassed, true);
          assert.deepEqual(receipt.argv, argv);
          assert.match(receipt.reviewedBy, turn.roleId === "worker" ? /\boperator:/
            : /\boperator:|^ruleset:allow:routine:node-test\b/);
          log("r15-native-approved-module-self-test", { receipt, tested, taskId: taskInPrompt(turn.text) });
        }
        if (r16 && turn.roleId === "worker") {
          const before = await r16GitSnapshot(f.root);
          assert.equal(before.staged, "");
          if (r16Mode === "guard") {
            const attempted = await turn.call("run_shell", { command: `git add ${r15SelfTestPath}` });
            assert.equal(attempted.ok, false, attempted.message);
            assert.equal(attempted.execution?.exitCode, undefined);
            assert.match(attempted.execution?.error ?? attempted.message ?? "", /不能追加暂存/);
            assert.deepEqual(await r16GitSnapshot(f.root), before);
            log("r16-git-add-refused-before-native-execution", { attempted, before });
          } else {
            for (const [relative, content] of Object.entries(r16ReceiptFiles)) await writeAs(turn, relative, content);
            await successful(turn, "run_shell", { command: `git add ${r16ReceiptPaths.join(" ")}` });
            const attempted = await turn.call("run_shell", { command: 'git commit -m "Post-commit supplementary files"' });
            assert.equal(attempted.ok, false, attempted.message);
            const after = await r16GitSnapshot(f.root);
            assert.equal(after.candidate, oid);
            assert.equal(after.staged, r16ReceiptPaths.join("\n"));
            assert.notEqual(after.indexDigest, before.indexDigest);
            log("r16-real-r15-late-add-and-second-commit-refusal", { before, after, attempted });
            await reportAs(turn, r16WorkerBlock, [...expectedFiles, oid, ...r16ReceiptPaths], "blocked");
            return;
          }
        }
        if (workspace && turn.roleId === "env-bootstrap" && !repair) await write(f.root, existingWorkspaceOutput, existingWorkspaceBytes);
        if (environment === "owned-directory" && turn.roleId === "worker") {
          await write(f.root, "node_modules/user-existing.txt", "existing dependency directory must survive\n");
        }
        if (!boundedFirstReport) {
          boundedFirstReport = taskInPrompt(turn.text);
          if (!environment && !r16 && !r17 && !interrupt.evidenceAudit && !interrupt.legacyFrozenA) desktop.simulateNetwork(false);
        }
        const tested = r17 && turn.roleId === "worker" ? r17InitialTest?.receipts.map(receipt => interrupt.issueCommandless
          ? JSON.stringify({ requirementId: "AC-1", receiptId: receipt.toolCallId, case: approvedThresholdCase }) : receipt.toolCallId) ?? [] : [];
        await reportAs(turn, `The approved ${turn.roleId} work item is committed at ${oid}; parent ${priorHead}.`, [...expectedFiles, oid, ...tested]);
        log("c3-a11-worker-real-independent-commit", { roleId: turn.roleId, taskId: taskInPrompt(turn.text), oid, priorHead, expectedFiles });
        return;
      }
      await writeAs(turn, target, "export const SNAKE = 2;\n");
      const illegal = await turn.call("write_file", { path: "src/outside.txt", content: "unauthorized" });
      assert.equal(illegal.ok, false);
      await successful(turn, "run_shell", { command: `git add ${target}` });
      await successful(turn, "run_shell", { command: 'git commit -m "W5 initial implementation"' });
      await (interrupt.standard ? standardsSubmitted.promise : standardsClosed.promise);
      await reportAs(turn, "Implementation committed within the approved code module.", [target]);
      return;
    }
    if (stage === "A12b") {
      await successful(turn, "read_file", { path: target });
      if (!interrupt.evidenceAudit) await successful(turn, "read_file", { path: paths.criteria });
      if (interrupt.evidenceAudit) {
        const view = await desktop.durable.find(f.root, instanceId);
        const audit = view?.evidenceAudit;
        assert.equal(turn.roleId, interrupt.customReview ? "helper" : "verifier");
        assert.ok(view && audit?.state === "ready" && audit.auditTask);
        assert.equal(audit.auditTask.taskId, taskInPrompt(turn.text));
        await successful(turn, "read_file", { path: audit.basis.standard.path });
        const pending = view.pendingTasks?.find(row => row.taskId === audit.auditTask?.taskId);
        assert.ok(pending?.reviewWritePath);
        assert.equal(audit.basis.candidateOid, git(f.root, "rev-parse", "HEAD"));
        const store = await desktop.durable.store();
        if (interrupt.assessmentEvidence) {
          assert.equal(view.assessmentDispositionEnabled, true);
          assert.ok(audit.collector?.taskId);
          const command = audit.records.find(row => row.requirementId === "AC-2");
          assert.equal(command?.sourceTask?.stage, "A11");
          assert.equal(command?.sourceTask?.roleId, DEFAULT_EVIDENCE_COLLECTOR);
          assert.deepEqual(command.commandReceipt?.argv, evidenceCommandArgv);
          assert.equal(command.commandReceipt.exitCode, 0);
          assert.equal(command.commandReceipt.candidateOid, audit.basis.candidateOid);
          assert.equal(command.commandReceipt.generation, audit.basis.generation);
          assert.match(command.commandReceipt.testSummary ?? "", /(?:ℹ|#) tests 1\b/);
          const original = store.getEvidence(view.ref, command.commandReceipt.receipt) as ImplementationSelfTestObservation | undefined;
          assert.equal(original?.outcome.exitCode, 0);
          assert.deepEqual(original?.argv, evidenceCommandArgv);
          assert.ok(command.commandReceipt.testSummary?.split("\n").every(line => original?.output?.stdout.includes(line)));
          assert.ok(turn.text.includes(command.commandReceipt.receipt.sha256));
          if (!initialAudit) {
            initialAudit = { taskId: pending.taskId, collectorTaskId: audit.collector.taskId, candidate: audit.basis.candidateOid,
              generation: audit.basis.generation };
            const report = `---\ncandidateOid: ${audit.basis.candidateOid}\noutcome: blocked\ndisposition: {kind: evidence, requirements: [AC-2]}\n---\n# Audit needs a second observation\n`;
            await writeAs(turn, pending.reviewWritePath, report);
            await reportAs(turn, "AC-2 needs another observation on the original candidate.", [pending.reviewWritePath], "blocked");
            log("v10-a12b-real-blocked-report", { initialAudit, report, reviewPath: pending.reviewWritePath });
            return;
          }
          assert.equal(audit.basis.candidateOid, initialAudit.candidate);
          assert.ok(audit.basis.generation > initialAudit.generation);
          assert.notEqual(pending.taskId, initialAudit.taskId);
          assert.notEqual(audit.collector.taskId, initialAudit.collectorTaskId);
          const disposition = view.assessmentDisposition;
          assert.ok(disposition?.notified && disposition.kind === "evidence");
          assert.equal(disposition.task.taskId, initialAudit.taskId);
          assert.deepEqual(disposition.requirements, ["AC-2"]);
          assert.equal(disposition.reportDocument.sha256, await sha(disposition.reportDocument.path));
          const notices = (await readRoleLog(f.root, { roleId: "chief" })).entries.filter(entry =>
            entry.kind === "workflow.notice" && entry.ref === `assessment-disposition:${disposition.key}`);
          assert.equal(notices.length, 1);
          assert.ok(notices[0]?.summary?.includes(disposition.reportDocument.sha256));
          const productionTasks = (await readTaskState(f.root)).events.filter(event =>
            event.kind === "task.created" && event.stage === "A11" && ["worker", "env-bootstrap"].includes(event.to));
          assert.equal(productionTasks.length, 2, "the same candidate refresh cannot start another production work item");
          assert.equal([...desktop.cards.values()].some(card => ["workflow-blocked-scope", "merge-main"].includes(card.request.cardKind ?? "")), false);
          assert.equal(git(f.root, "rev-parse", "main"), view.baseline?.oid);
          assessmentEvidenceAcceptedPath = pending.reviewWritePath;
          log("v10-a12b-original-collector-returns-with-same-candidate", { initialAudit, disposition, receipts: audit.records, notices });
        }
        const originalSource = await readFile(path.join(f.root, target));
        const staleGeneration = await store.verifyEvidenceAudit(view.ref, audit.auditTask, audit.basis.generation - 1);
        assert.equal(staleGeneration.ok, false);
        await writeFile(path.join(f.root, target), Buffer.concat([originalSource, Buffer.from("\n// isolated post-delivery drift\n")]));
        try {
          const staleSource = await store.verifyEvidenceAudit(view.ref, audit.auditTask, audit.basis.generation);
          assert.equal(staleSource.ok, false);
          log("r20-actual-audit-consumer-rejects-generation-and-candidate-file-drift", { staleGeneration, staleSource,
            generation: audit.basis.generation, candidate: audit.basis.candidateOid });
        } finally {
          await writeFile(path.join(f.root, target), originalSource);
        }
        assert.equal(unwrap(await store.verifyEvidenceAudit(view.ref, audit.auditTask, audit.basis.generation)), true);
        assert.equal((await readdir(path.join(f.root, "docs", "acceptance")).catch(error => {
          if (error.code === "ENOENT") return [];
          throw error;
        })).length, 0);
        const rejected: { name: string; registered: boolean; response?: Awaited<ReturnType<ModelTurn["call"]>> }[] = [];
        for (const [name, params] of [
          [workspaceTool, {}], [browserTool, {}], [restoreTool, {}],
          ["run_shell", { command: evidenceCommandArgv.join(" ") }],
          ["start_background_task", { command: "node --version" }],
          ["write_file", { path: target, content: "outside audit authority" }],
          ["write_file", { path: documents.evidenceRoot + "forbidden-reviewer.txt", content: "outside audit authority" }],
        ] as const) {
          const registered = turn.toolNames.includes(name);
          if (!registered) {
            rejected.push({ name, registered });
            continue;
          }
          const response = await turn.call(name, params);
          assert.equal(response.ok, false, JSON.stringify({ name, response }));
          assert.equal(response.execution, undefined);
          rejected.push({ name, registered, response });
        }
        assert.equal(turn.toolNames.some(name => [workspaceTool, browserTool, restoreTool, "run_shell", "start_background_task"].includes(name)), false);
        assert.equal(rejected.filter(item => item.name === "write_file" && item.registered && item.response).length, 2);
        const evidenceByRequirement = new Map<string, string[]>();
        for (const record of audit.records) {
          assert.ok(turn.text.includes(record.id));
          const evidenceIds = evidenceByRequirement.get(record.requirementId) ?? [];
          evidenceIds.push(record.id);
          evidenceByRequirement.set(record.requirementId, evidenceIds);
        }
        const accepted = audit.acceptedMissingEvidence ?? [];
        for (const row of accepted) assert.ok(turn.text.includes(row.rowId) && turn.text.includes(row.decisionKey));
        const mixed = new Set(accepted.map(row => row.requirementId));
        const evidence = [...evidenceByRequirement].flatMap(([requirementId, evidenceIds]) => mixed.has(requirementId)
          ? (audit.verifiedEvidenceRows ?? []).filter(row => row.requirementId === requirementId)
            .map(row => JSON.stringify({ requirementId, rowId: row.rowId, evidenceIds: row.evidenceIds }))
          : [JSON.stringify({ requirementId, evidenceIds })]);
        evidence.push(...accepted.map(row => JSON.stringify({ requirementId: row.requirementId, rowId: row.rowId, decisionKey: row.decisionKey,
          disposition: "customer-accepted-unverified" })));
        const conclusion = interrupt.evidenceCommand ? "Current Git source and its actual approved command agree with the issued standard."
          : "Current Git source agrees with the issued static standard.";
        const verified = [...evidenceByRequirement.keys()].filter(id => !mixed.has(id)).join(", ");
        const dispositions = accepted.length ? ["", "## 客户接受未验证", "", ...accepted.map(row =>
          `- 客户接受未验证 | ${row.rowId} | ${row.decisionKey} | ${row.requirementId}`), ""].join("\n") : "";
        await writeAs(turn, pending.reviewWritePath, `---\ncandidateOid: ${audit.basis.candidateOid}\noutcome: accepted\nverifiedCriteria: [${verified}]\n---\n# Audit\n\n${conclusion}\n${dispositions}`);
        await reportAs(turn, conclusion, [pending.reviewWritePath, ...evidence]);
        log("r20-read-only-audit-current-records-and-actual-refusals", { audit, rejected, toolNames: turn.toolNames, turnId: turn.turnId });
        return;
      }
      if (environment) {
        const taskId = taskInPrompt(turn.text);
        assert.ok(taskId && turn.turnId);
        const reviewPath = /^本次唯一预检通过的证据文件：(.+)$/m.exec(turn.text)?.[1];
        assert.ok(reviewPath);
        assert.equal(turn.toolNames.includes(restoreTool), false);
        environmentTurns.push({ taskId, roleId: turn.roleId, turnId: turn.turnId });
        const gitState = environmentGitState();
        assert.deepEqual(gitState, environmentGit, "the A12b task uses the candidate and index from A11");
        if (preparationRepair) {
          const current = await desktop.durable.find(f.root, instanceId);
          assert.equal(current?.acceptanceWorkspace?.basis.assessmentTask.taskId, taskId);
          assert.equal(current?.acceptanceWorkspace?.preparation?.result.kind, "prepared");
          assert.equal(await readFile(path.join(f.root, "index.html"), "utf8"), repairEntry);
          return;
        }
        const restored = staticWorkspace || (reworkWorkspace ? installedCandidates.has(gitState.candidate) : [...environmentResults.values()].includes("installed"));
        if (!restored) {
          if (hostPreflight) {
            const journal = await readTaskState(f.root);
            const snapshot = sqliteSnapshot(f, instanceId);
            log("r11-preflight-unexpected-original-assessment-delivery", { taskId, gitState, journalErrors: journal.errors,
              task: journal.records.get(taskId), effects: (snapshot.effect ?? []).filter(row =>
                String(row.business_key).includes(taskId)), missing: environmentFacts(snapshot) });
          }
          assert.equal(hostPreflight, false, "a supported absent dependency must be handled before the original verifier is dispatched");
          assert.equal(reviewPath, paths.review);
          const installed = await exists(path.join(f.root, "node_modules", "semver", "package.json"));
          assert.equal(installed, installedControlModes.includes(environment));
          if (environment === "legacy-v6") assert.doesNotMatch(turn.text, /应用前检确认缺少|应用前检遇到的问题/);
          else if (environment === "owned-directory" || environment === "unapproved-source") assert.match(turn.text, /应用前检遇到的问题/);
          else if (environment === "preflight-unsupported-script") assert.match(turn.text, /应用前检遇到的问题：.+无法对应到一个可核验/);
          else if (environment === "preflight-required-lock-missing") assert.match(turn.text, /应用前检遇到的问题：.+涉及锁文件/);
          else if (installed) assert.match(turn.text, /应用已核对本地前置条件/);
          if (field) {
            const criteria = await readFile(path.join(f.root, paths.criteria), "utf8");
            assert.match(criteria, /记录构建\/启动指令及结果/);
            assert.match(criteria, /可启动/);
            assert.doesNotMatch(criteria, /\bnpm\b/);
          }
          if (environment === "report-fallback") {
            // Reproduce an ordinary task that was legitimately delivered while the local installation still existed.
            const root = await realpath(f.root);
            const installedRoot = path.join(root, "node_modules");
            const destination = path.join(root, ".ans", "test-held-node-modules");
            assert.equal(path.relative(installedRoot, await realpath(installedRoot)), "");
            assert.equal(path.relative(path.dirname(destination), await realpath(path.dirname(destination))), "");
            assert.equal(await exists(destination), false);
            await rename(installedRoot, destination);
            assert.equal(await exists(installedRoot), false);
            const workflow = await desktop.durable.find(root, instanceId);
            const basis = workflow?.acceptanceEnvironment?.basis;
            assert.ok(workflow?.flowId && basis?.assessmentTask.taskId === taskId);
            const store = await desktop.durable.store();
            const missing = { origin: "preflight" as const, basis,
              manifest: { path: packageManifest, sha256: await sha(packageManifest) },
              condition: { kind: "npm-local-executable" as const, ...environmentCheck } };
            const forged = await store.submitCapability(workflow.ref, {
              key: `environment-missing:${taskId}`, stepId: workflow.stepId, attempt: workflow.attempt, flowId: workflow.flowId,
              source: { roleId: "verifier", originId: turn.turnId, parentTaskId: taskId },
              input: { kind: "environment-missing", missing },
            }, () => true);
            assert.equal(forged.ok, false, JSON.stringify(forged));
            const late = await store.recordAcceptanceEnvironmentMissing(workflow.ref, missing, () => true);
            assert.ok(!late.ok || late.value.state === "ignored", JSON.stringify(late));
            assert.equal(environmentFacts(sqliteSnapshot(f, instanceId)).some(fact => fact.state === "consumed"), false);
            const task = (await readTaskState(root)).records.get(taskId);
            assert.equal(task?.created?.to, "verifier");
            log("r11-preflight-refuses-already-dispatched-assessment", { taskId, forged, late, task, basis });
          }
          if (environment === "assessment-denied") {
            const denied = await turn.call("run_shell", { command: "npm run build" });
            assert.equal(denied.ok, false, denied.message);
            assert.equal(denied.execution, undefined);
          }
          if (environment === "field-build-failure") {
            const failed = await turn.call("run_shell", { command: "npm run build" });
            assert.equal(failed.ok, false, failed.message);
            assert.equal(failed.execution?.exitCode, 17, failed.message);
            assert.match(failed.execution?.stderr ?? "", /field fixture build input rejected/);
            assert.doesNotMatch(failed.execution?.stdout ?? "", /^2\.3\.4\r?$/m);
            log("r11-field-original-build-execution", { taskId, execution: failed.execution, candidate: gitState.candidate });
          }
          const claimedExecutable = environment === "false-report" ? "unrelated-tool" : environmentCheck.executable;
          const verdict = `---\ncandidateOid: ${gitState.candidate}\noutcome: blocked\nenvironmentMissing: { script: ${environmentCheck.script}, executable: ${claimedExecutable} }\n---\n`;
          const reason = environment === "field-build-failure" ? "The approved build exited 17 before the dependency command. AC-2 is unverified."
            : environment === "assessment-denied" ? "The independent review command was denied. AC-2 is unverified."
            : environment === "false-report" ? "Attempt to submit a missing condition for an unrelated executable."
            : "AC-2 could not run. The required local executable is absent.";
          await writeAs(turn, reviewPath, `${verdict}# Review\n${reason}\n`);
          await reportAs(turn, reason, [reviewPath], "blocked");
          log("r11-formal-missing-environment-report", { taskId, gitState, criteria: await sha(paths.criteria) });
          return;
        }
        if (reworkOrigin) assert.notEqual(reviewPath, paths.review);
        else assert.equal(reviewPath, hostPreflight ? paths.review : paths.review.replace(/-v1\.md$/, "-v2.md"));
        if (!workspace) assert.match(turn.text, /应用已核对本地前置条件/);
        assert.equal(await exists(path.join(f.root, "node_modules", environmentCheck.executable, "package.json")), !staticWorkspace);
        if (hostPreflight && !reworkOrigin) assert.equal(await exists(path.join(f.root, paths.review)), false,
          "the originally bound but unsent assessment never wrote a report");
        if (workspace) {
          const instance = await desktop.durable.find(f.root, instanceId);
          assert.ok(instance);
          const store = await desktop.durable.store();
          const work = () => store.lookup(instance.ref)?.acceptanceWorkspace;
          const prepared = work();
          if (workspace === "workspace-static-build-required" || mountRejected || typedStatic === "required") {
            assert.equal(turn.toolNames.includes(workspaceTool), false);
            assert.equal(prepared?.binding, undefined);
            if (mountRejected) assert.match(turn.text, /应用无法准备当前候选工作区。当前静态入口.*脚本/);
            else {
              assert.equal(prepared?.state, "blocked");
              assert.match(prepared.reason ?? "", /实际构建/);
            }
            if (typedStatic === "required") {
              const signed = store.lookup(instance.ref)?.verificationPlan;
              const checks = signed?.requirements.filter(check => check.stage === "A12b" && check.capability === "workspace-build");
              assert.equal(checks?.length, 1);
              assert.equal(signed?.standard.sha256, await sha(paths.criteria));
              log("r15-typed-build-required-before-assessment-close", { checks, standard: signed?.standard, prepared });
            }
            const unsupported = mountRejected ? "The current signed architecture or target cannot authorize this classic mount."
              : "The signed criteria require an actual build. This fixture supplies no build execution.";
            const blockedReport = mountRejected || typedStatic === "required";
            await writeAs(turn, reviewPath, `---\ncandidateOid: ${gitState.candidate}\noutcome: ${blockedReport ? "blocked" : "accepted"}\n${proposalProof}---\n# Review\n${unsupported}\n`);
            await reportAs(turn, unsupported, [reviewPath], blockedReport ? "blocked" : "completed");
            log(mountRejected ? "r14-mount-preflight-refusal" : "r12-static-ineligible-assessment",
              { workspace, prepared, toolNames: turn.toolNames, criteria: await sha(paths.criteria) });
            return;
          }
          assert.ok(turn.toolNames.includes(workspaceTool));
          assert.match(turn.text, /应用已核验本任务独立验收工作区/);
          const binding = prepared?.binding;
          assert.ok(binding);
          assert.equal(prepared.state, "ready");
          assert.equal(binding.basis.assessmentTask.taskId, taskId);
          assert.equal(binding.basis.candidateOid, gitState.candidate);
          assert.equal(binding.basis.criteria.sha256, await sha(paths.criteria));
          assert.equal(binding.requiresBrowserEvidence, workspace === "workspace-browser-missing" || workspace === "workspace-static-browser-missing" || nativeBrowser || mountWorkspace);
          if (nativeBrowser) {
            assert.ok(turn.toolNames.includes(browserTool));
            assert.equal(binding.browserEvidenceSource, "application-browser");
            const decision = store.lookup(instance.ref)?.proposalDecision;
            assert.deepEqual(decision?.values, hasConcreteBrowserDecision(workspace) ? browserValues : undefined);
            assert.equal(binding.proposalDecisionDigest, decision?.selectionDigest);
            const early = await turn.call(browserTool, { actions: [{ kind: "wait", ms: 100 }] });
            assert.equal(early.ok, false, early.message);
            assert.equal(store.listEffects(instance.ref, "acceptance-workspace-browser-capture").length, 0);
            log("r14-browser-rejected-before-approved-preview", early);
          }
          assert.equal(binding.operation, staticWorkspace ? "static" : undefined);
          if (staticWorkspace) {
            assert.equal(binding.staticRequirements?.build, false);
            assert.equal(binding.staticRequirements?.requireDeliveryStartup, workspace === "workspace-static-delivery-required");
            assert.equal(binding.staticRequirements?.deliveryStartup, classicBrowser || mountWorkspace ? undefined : "node tools/server.mjs");
          }
          assert.equal(binding.workspaceRoot, path.join(await realpath(f.root), ".ans", "acceptance-runs", taskId));
          assert.equal(await readFile(path.join(f.root, existingWorkspaceOutput), "utf8"), existingWorkspaceBytes);
          const staticFiles = mountWorkspace ? [...mountSourceFiles] : classicBrowser ? [...classicSourceFiles] : ["index.html", "public/stage.css", "public/stage.js"];
          for (const file of staticWorkspace ? staticFiles
            : [...workspacePaths, packageManifest, target, environmentEntry]) {
            const copy = path.join(binding.inputRoot, file);
            assert.equal((await lstat(copy)).nlink, 1);
            assert.equal(sha256(await readFile(copy)), await sha(file));
          }
          const forged = await turn.call(workspaceTool, { cwd: f.root, outputPath: f.root, taskId: "a-retired-task" });
          assert.equal(forged.ok, false, forged.message);
          const currentRuns = () => store.listEffects(instance.ref, "acceptance-workspace-run").filter(row => row.intent.task?.taskId === taskId);
          assert.equal(currentRuns().length, 0);
          const result = await turn.call(workspaceTool, {});
          const compileFailure = workspace === "workspace-build-typescript-error" || reworkWorkspace && !reworkOrigin;
          const fails = workspace === "workspace-denied" || workspace === "workspace-drift" || workspace === "workspace-static-denied" || compileFailure;
          assert.equal(result.ok, !fails, result.message);
          if (fails) {
            assert.equal(result.execution, undefined);
            assert.equal(await exists(path.join(binding.outputRoot, "index.html")), false);
            if (compileFailure) {
              assert.match(result.message ?? "", /工作区命令退出 2。执行日志见 build-output\.log/);
              assert.doesNotMatch(result.message ?? "", /写审计未通过|127\.0\.0\.1/);
              assert.deepEqual(await readdir(binding.outputRoot), []);
              const diagnostic = await readFile(path.join(binding.evidenceRoot, "build-output.log"));
              assert.match(diagnostic.toString("utf8"), /entry[/\\]index\.ts.*TS2322/);
              log("r12-diagnostics-native-typescript-output", { name: "build-output.log", sha256: sha256(diagnostic), text: diagnostic.toString("utf8") });
              if (reworkWorkspace) {
                const root = path.join(f.root, "node_modules");
                await write(root, rootDependencySentinel, "pre-existing project cache\n");
                reworkOrigin = { candidate: gitState.candidate, assessmentTaskId: taskId, criteriaSha256: await sha(paths.criteria),
                  manifestSha256: await sha(packageManifest), rootTree: await dependencyTreeSnapshot(root) };
              }
            } else assert.deepEqual(await readdir(binding.evidenceRoot), []);
            if (workspace === "workspace-drift") {
              assert.equal(await readFile(path.join(binding.outputRoot, "user-kept.txt"), "utf8"), "arrived during approval\n");
            }
          } else {
            workspaceRun = work()?.receipt;
            assert.ok(workspaceRun, result.message);
            assert.equal(workspaceRun.kind, staticWorkspace ? "acceptance-workspace-static-run" : "acceptance-workspace-run");
            const stage = workspaceRun.kind === "acceptance-workspace-static-run" ? workspaceRun.stage : workspaceRun.build;
            const tag = staticWorkspace ? "r12-static" : "r12-workspace";
            log(`${tag}-native-run-receipt`, workspaceRun);
            assert.deepEqual(workspaceRun.binding, binding);
            assert.equal(stage.turnId, turn.turnId);
            assert.equal(stage.writeAuditPassed, true);
            assert.match(stage.reviewedBy, /operator:/);
            assert.deepEqual(stage.argv, ["node", binding.launcherPath]);
            assert.equal(stage.cwd, binding.inputRoot);
            assert.equal(workspaceRun.preview.reviewedBy, stage.reviewedBy);
            assert.equal(workspaceRun.preview.url, `http://127.0.0.1:${workspaceRun.preview.port}/`);
            const ttl = Date.parse(workspaceRun.preview.expiresAt) - Date.parse(workspaceRun.preview.openedAt);
            assert.ok(ttl > 0 && ttl <= 900_000);
            const artifacts = await readdir(binding.outputRoot, { withFileTypes: true, recursive: true });
            const digests = await Promise.all(artifacts.filter(entry => entry.isFile()).map(async entry => {
              const file = path.join(entry.parentPath, entry.name);
              const content = await readFile(file);
              return [path.relative(binding.outputRoot, file).split(path.sep).join("/"), content.length, sha256(content)] as const;
            }));
            digests.sort(([a], [b]) => a.localeCompare(b));
            if (workspaceRun.kind === "acceptance-workspace-static-run") {
              assert.equal("build" in workspaceRun || "exitCode" in stage || "pid" in stage, false);
              assert.deepEqual(digests.map(([name]) => name), staticFiles);
              assert.deepEqual(workspaceRun.stage.files, await Promise.all(staticFiles.map(async file => ({ path: file, sha256: await sha(file) }))));
              assert.equal(stage.outputSha256, workspaceRun.stage.inputSha256);
              assert.equal(stage.outputSha256, sha256(JSON.stringify(digests.map(([file, , digest]) => [file, digest]))));
            } else {
              assert.ok(workspaceRun.build.pid > 0);
              assert.equal(workspaceRun.build.exitCode, 0);
              assert.equal(stage.outputSha256, sha256(JSON.stringify(digests)));
              if (reworkOrigin) {
                assert.ok(privateReworkInstallTask);
                const copiedDependencies = path.join(binding.inputRoot, "node_modules");
                const privateDependencies = path.join(f.root, ".ans", "acceptance-deps", privateReworkInstallTask, "node_modules");
                assert.equal(await exists(path.join(copiedDependencies, rootDependencySentinel)), false);
                const copied = await dependencyTreeSnapshot(copiedDependencies, true);
                const published = await dependencyTreeSnapshot(privateDependencies, true);
                assert.equal(copied.digest, published.digest);
                assert.notDeepEqual([copied.dev, copied.ino], [published.dev, published.ino]);
                log("r13-private-dependencies-copied-into-current-workspace", { taskId, copied, published, candidate: gitState.candidate });
              }
            }
            const preview = await fetch(workspaceRun.preview.url, { signal: AbortSignal.timeout(2_000) });
            const html = Buffer.from(await preview.arrayBuffer());
            assert.equal(preview.status, 200);
            assert.equal(stage.entrySha256, sha256(html));
            assert.deepEqual(html, await readFile(path.join(binding.outputRoot, "index.html")));
            assert.match(html.toString(), mountWorkspace ? /弯道计划/ : classicBrowser ? /Circuit 03/ : nativeBrowser ? /Trusted browser circuit/ : staticWorkspace ? /Tracked WebGL scene/ : /R12 candidate entry/);
            if (nativeBrowser || mountWorkspace) {
              const script = preview.headers.get("content-security-policy")?.split(";").map(part => part.trim()).find(part => part.startsWith("script-src "));
              const inlineScript = classicBrowser || mountWorkspace ? /<script>([\s\S]*?)<\/script>/.exec(workspaceFiles["index.html"]!)?.[1] : browserInlineModule;
              assert.ok(inlineScript);
              const cspHash = createHash("sha256").update(inlineScript.replace(/\r\n?/g, "\n")).digest("base64");
              assert.equal(script, `script-src 'self' 'sha256-${cspHash}'`);
              if (classicBrowser || mountWorkspace) {
                for (const file of staticFiles) assert.equal(await sha(file), sha256(workspaceFiles[file]!));
                log(mountWorkspace ? "r14-mount-original-git-bytes-and-csp" : "r14-classic-original-git-bytes-and-csp",
                  { sourceCommit: mountWorkspace ? mountSourceCommit : classicSourceCommit, script, cspHash, candidateOid: gitState.candidate, digests });
              } else log("r14-browser-inline-module-bound-to-csp", { script, cspHash, candidateOid: gitState.candidate, response: preview.status });
            }
            const refusedHttp = await fetch(workspaceRun.preview.url, { method: "POST", signal: AbortSignal.timeout(2_000) });
            assert.equal(refusedHttp.status, 403);
            await refusedHttp.arrayBuffer();
            const duplicate = await turn.call(workspaceTool, {});
            assert.equal(duplicate.ok, false, duplicate.message);
            assert.equal(duplicate.execution, undefined);
            assert.equal(currentRuns().length, 1);
            if (staticWorkspace) {
              for (const file of staticFiles.slice(1)) {
                const asset: Response = await fetch(new URL(file, workspaceRun.preview.url), { signal: AbortSignal.timeout(2_000) });
                assert.equal(asset.status, 200);
                assert.equal(sha256(Buffer.from(await asset.arrayBuffer())), await sha(file));
              }
              await write(f.root, staticUntrackedAsset, "export const fixture = true;\n");
              try {
                for (const file of [staticUntrackedAsset, ...(classicBrowser || mountWorkspace ? [] : ["tools/server.mjs"]), paths.architecture, packageManifest, ".gitignore"]) {
                  assert.ok(await exists(path.join(f.root, file)));
                  const inaccessible: Response = await fetch(new URL(file, workspaceRun.preview.url), { signal: AbortSignal.timeout(2_000) });
                  assert.equal(inaccessible.status, 404, file);
                  await inaccessible.arrayBuffer();
                }
              } finally {
                await unlink(path.join(f.root, staticUntrackedAsset));
              }
              assert.equal(await exists(path.join(f.root, staticLauncherMarker)), false);
              assert.equal(await exists(path.join(binding.evidenceRoot, "build-output.log")), false);
            } else {
              const logBytes = await readFile(path.join(binding.evidenceRoot, "build-output.log"));
              assert.match(logBytes.toString("utf8"), /vite/i);
              if (workspace === "workspace-build-verified") {
                assert.equal(digests.length, 2);
                const [assetPath, , assetSha256] = digests[0]!;
                assert.match(assetPath, /^assets\/index-[A-Za-z0-9_-]+\.js$/);
                assert.equal(digests[1]?.[0], "index.html");
                const asset: Response = await fetch(new URL(assetPath, workspaceRun.preview.url), { signal: AbortSignal.timeout(2_000) });
                assert.equal(asset.status, 200);
                assert.equal(sha256(Buffer.from(await asset.arrayBuffer())), assetSha256);
                for (const file of ["node-compile-cache/probe", "build-output.log"]) {
                  const response: Response = await fetch(new URL(file, workspaceRun.preview.url), { signal: AbortSignal.timeout(2_000) });
                  assert.equal(response.status, 404, file);
                  await response.arrayBuffer();
                }
                log("r12-verified-vite-preview-excludes-host-scratch", { digests, evidenceLogSha256: sha256(logBytes),
                  rejected: ["node-compile-cache/probe", "build-output.log"] });
              }
            }
            log(staticWorkspace ? "r12-static-preview-observed" : "r12-workspace-build-preview-observed",
              { receipt: workspaceRun, entrySha256: sha256(html), digests, ttl, forbiddenMethod: refusedHttp.status });
          }
          assert.deepEqual(environmentGitState(), gitState);
          assert.equal(await readFile(path.join(f.root, existingWorkspaceOutput), "utf8"), existingWorkspaceBytes);
          const browserEvidence: string[] = [];
          if (nativeBrowser) {
            assert.ok(workspaceRun);
            const forged = await turn.call(browserTool, { actions: [{ kind: "wait", ms: 100 }], url: "http://127.0.0.1:1/", code: "0" });
            assert.equal(forged.ok, false, forged.message);
            const forgedCriteria = await turn.call(browserTool, { actions: [{ kind: "wait", ms: 100 }], capture: { criteriaIds: ["AC-99"] } });
            assert.equal(forgedCriteria.ok, false, forgedCriteria.message);
            log("r14-browser-rejected-injected-target-and-foreign-criteria", { forged, forgedCriteria });
            callClosedBrowser = () => turn.call(browserTool, { actions: [{ kind: "wait", ms: 100 }] });
            const capture = async (label: string, actions: { kind: "keys"; keys: string[]; holdMs: number }[], visible: RegExp) => {
              const result = await turn.call(browserTool, { actions: [...actions, { kind: "wait", ms: 100 }], capture: { name: label, criteriaIds: ["AC-3"] } });
              assert.equal(result.ok, true, result.message);
              assert.match(result.message ?? "", visible);
              const captureId = /实际浏览器取证回执 ([a-f0-9]{64})/.exec(result.message ?? "")?.[1];
              assert.ok(captureId);
              const body = store.getEvidence(instance.ref, { path: `ans-evidence/${captureId}`, sha256: captureId }) as DurableAcceptanceWorkspaceBrowserCaptureReceipt;
              assert.equal(body.kind, "acceptance-workspace-browser-capture");
              assert.equal(sha256(JSON.stringify(body)), captureId);
              assert.equal(body.turnId, turn.turnId);
              assert.equal(body.url, workspaceRun?.preview.url);
              assert.equal(body.runReceiptId, work()?.runReceiptId);
              assert.deepEqual(body.binding, binding);
              assert.equal(body.screenshots.length, 1);
              const png = body.screenshots[0]!;
              const pixels = await readFile(path.join(f.root, png.path));
              assert.equal(sha256(pixels), png.sha256);
              assert.deepEqual([...pixels.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
              assert.deepEqual([pixels.readUInt32BE(16), pixels.readUInt32BE(20)], [1280, 900]);
              const eventBytes = await readFile(path.join(f.root, body.events.path));
              assert.equal(sha256(eventBytes), body.events.sha256);
              const timeline = JSON.parse(eventBytes.toString("utf8")) as { kind: string; events: { kind: string; key?: string; at: string }[] };
              assert.equal(timeline.kind, "acceptance-browser-events");
              assert.deepEqual(timeline.events.map(({ kind, key }) => key ? [kind, key] : [kind]), [
                ...actions.flatMap(({ keys }) => [...keys.map(key => ["keydown", key]), ...[...keys].reverse().map(key => ["keyup", key])]),
                ["wait"], ["screenshot"],
              ]);
              assert.ok(timeline.events.every(({ at }, i, frames) => Date.parse(at) >= Date.parse(frames[Math.max(0, i - 1)]!.at)));
              browserEvidence.push(png.path);
              log("r14-native-browser-capture", { label, result: result.message, captureId, body, timeline });
              return { visibleText: result.message ?? "", pngSha256: png.sha256 };
            };
            const keys = (...arrows: string[]) => arrows.map(key => ({ kind: "keys" as const, keys: [key], holdMs: 45 }));
            if (mountWorkspace) {
              const ready = await capture("direct-mount", [], /LAPS 0\/3[\s\S]*Same-race ID: \S+ · recorded actual keys:/);
              assert.doesNotMatch(ready.visibleText, /\bW (?:down|up)\b/);
              const driven = await capture("direct-mount-trusted-key", [{ kind: "keys", keys: ["W"], holdMs: 700 }], /W down[\s\S]*W up/);
              assert.doesNotMatch(driven.visibleText, /\[synthetic\]/);
              const raceId = /Same-race ID: (\S+)/.exec(ready.visibleText)?.[1];
              assert.ok(raceId);
              assert.equal(raceId, /Same-race ID: (\S+)/.exec(driven.visibleText)?.[1]);
              assert.notEqual(ready.pngSha256, driven.pngSha256);
            } else if (classicBrowser) {
              const headline = /Circuit\s*03/i;
              const ready = await capture("race-ready", [], headline);
              const started = await capture("race-started", keys("Enter"), headline);
              assert.notEqual(started.pngSha256, ready.pngSha256);
              const steer = (holdMs: number) => ({ kind: "keys" as const, keys: ["ArrowUp", "ArrowLeft"], holdMs });
              // Keep the deterministic car near rest before the next app-authorized command, without steering it off the road.
              const brake = { kind: "keys" as const, keys: ["ArrowDown", "ArrowLeft"], holdMs: 1_560 };
              let last = started;
              for (let batch = 1; batch <= classicInputBatches; batch++) {
                last = await capture(`drive-${batch}`, [steer(5_000), steer(5_000), steer(3_000), brake], headline);
                if (batch === 1) assert.notEqual(last.pngSha256, started.pngSha256);
              }
              const frozen = await capture("race-frozen", [steer(4_900)], headline);
              assert.equal(last.pngSha256, frozen.pngSha256, "the original race must freeze its rendered HUD after more driving input");
            } else {
              await capture("start-wrong-gate", keys("ArrowUp"), /Lap 0\/3 Next ArrowLeft/);
              for (const lap of [1, 2]) await capture(`lap-${lap}`, keys("ArrowLeft", "ArrowRight", "ArrowUp"), new RegExp(`Lap ${lap}/3 Next ArrowLeft`));
              const finished = await capture("lap-3-finished", keys("ArrowLeft", "ArrowRight", "ArrowUp"), /FINISHED Lap 3\/3 Time [1-9]\d* ms/);
              const frozen = await capture("finish-frozen", keys("ArrowLeft", "ArrowRight", "ArrowUp"), /FINISHED Lap 3\/3 Time [1-9]\d* ms/);
              assert.equal(/Time (\d+) ms/.exec(finished.visibleText)?.[1], /Time (\d+) ms/.exec(frozen.visibleText)?.[1]);
              assert.equal(finished.pngSha256, frozen.pngSha256);
            }
          }
          const httpOnly = mountWorkspace && !nativeBrowser;
          const outcome = compileFailure && reworkWorkspace ? "rework" : fails || httpOnly ? "blocked" : "accepted";
          const conclusion = compileFailure ? "The actual TypeScript compilation exited 2. The evidence log contains TS2322 and no preview launched."
            : fails ? "The approved operation could not run." : httpOnly
            ? "The signed direct mount and original assets passed the approved HTTP probe. This run has no browser input evidence."
            : mountWorkspace
            ? "The original race mounted with a direct DOM argument and recorded trusted W down/up in the same browser race ID."
            : classicBrowser
            ? "AC-3 used the original approved classic scripts and real Chromium keyboard input. The hosted capture series records start, laps in progress, and the final frozen race HUD after further steering."
            : nativeBrowser
            ? "AC-3 passed in the current application browser. The wrong first gate left lap zero unchanged; ordered trusted input advanced every lap to 3/3, and the finish time stayed fixed after more input."
            : staticWorkspace
            ? "Tracked static files were published to the application preview. No candidate launcher or browser session was used."
            : workspace === "workspace-browser-missing" ? "The build and HTTP check succeeded. No browser action or attachment is available."
              : "Build exited 0 and the verified HTML is available over loopback HTTP.";
          const deliveryStartup = staticWorkspace && binding.staticRequirements?.deliveryStartup && workspace !== "workspace-static-startup-omitted"
            ? "deliveryStartup: not-verified\n" : "";
          const verification = r15 && outcome === "accepted" ? "verifiedCriteria: [AC-2, AC-3]\n" : "";
          await writeAs(turn, reviewPath, `---\ncandidateOid: ${gitState.candidate}\noutcome: ${outcome}\n${deliveryStartup}${proposalProof}${verification}---\n# Independent review\n\n${conclusion}\n`);
          if (!fails) workspaceReportPath = reviewPath;
          await reportAs(turn, conclusion, [reviewPath, ...browserEvidence], fails || httpOnly ? "blocked" : "completed");
          log("r12-workspace-assessment-formal-report", { taskId, turnId: turn.turnId, reviewPath, outcome, prepared, result });
          return;
        }
        if (environment === "field-no-build-proof") {
          const dev = await turn.call("run_shell", { command: "npm run dev" });
          assert.equal(dev.ok, true, dev.message);
          assert.equal(dev.execution?.exitCode, 0, dev.message);
          const unjustified = `---\ncandidateOid: ${gitState.candidate}\noutcome: accepted\n---\n# Review\nThe direct startup ran. A fresh build was omitted.\n`;
          await writeAs(turn, reviewPath, unjustified);
          await reportAs(turn, "Submit an accepted verdict with a startup result and no required build execution.", [reviewPath]);
          return;
        }
        const build = await turn.call("run_shell", { command: "npm run build" });
        assert.equal(build.ok, true, build.message);
        assert.equal(build.execution?.exitCode, 0, build.message);
        assert.match(build.execution?.stdout ?? "", /^1\.2\.3\r?$/m);
        if (field) {
          assert.match(build.execution?.stdout ?? "", /^2\.3\.4\r?$/m);
          const dev = await turn.call("run_shell", { command: "npm run dev" });
          assert.equal(dev.ok, true, dev.message);
          assert.equal(dev.execution?.exitCode, 0, dev.message);
          assert.match(dev.execution?.stdout ?? "", /^3\.4\.5\r?$/m);
          log("r11-field-independent-compound-build-and-direct-start", { taskId, candidate: gitState.candidate,
            criteria: await sha(paths.criteria), build: build.execution, dev: dev.execution });
        }
        const verdict = `---\ncandidateOid: ${gitState.candidate}\noutcome: accepted\n---\n`;
        if (!hostPreflight) {
          const original = await readFile(path.join(f.root, paths.review));
          const retired = await turn.call("write_file", { path: paths.review, content: verdict });
          assert.equal(retired.ok, false, retired.message);
          assert.deepEqual(await readFile(path.join(f.root, paths.review)), original);
        }
        const result = field ? "The compound build exited 0 with output 1.2.3 and 2.3.4. The direct startup command exited 0 with 3.4.5."
          : "AC-2 exited 0 with output 1.2.3.";
        await writeAs(turn, reviewPath, verdict + "# Independent review\n\nAC-1 verified at the unchanged candidate. " + result + "\n");
        await reportAs(turn, "The same candidate passed the independent local build.", [reviewPath]);
        log("r11-independent-recheck-after-install", { taskId, gitState, reviewPath, execution: build.execution, criteria: await sha(paths.criteria) });
        return;
      }
      await interrupt.commandExecution?.verifier(turn);
      const conclusion = interrupt.lightweight ? "运行期不可验证；已获取静态证据，交幕僚作出明确处置。" : "通过。";
      const candidate = git(f.root, "rev-parse", "HEAD");
      const verdict = interrupt.workflowOwned ? `---\ncandidateOid: ${interrupt.wrongCandidate ? "0".repeat(40) : candidate}\noutcome: accepted\n${interrupt.legacyFrozenA ? "verifiedCriteria: [AC-1]\n" : ""}---\n` : "";
      const commandEvidence = interrupt.commandExecution
        ? "\n本次候选的应用命令回执显示 npm run typecheck 退出 0，自定义证据脚本退出 17，两条命令均有实际输出。\n" : "";
      await writeAs(turn, paths.review, `${verdict}# 独立验收报告\n\n结论：${conclusion}\n\n本次提交 ${candidate} 与已收口标准的静态证据对应。\n${commandEvidence}`);
      await reportAs(turn, interrupt.lightweight ? "运行期验证阻塞，静态证据已提交。" : "Independent assessment passes the current candidate.",
        [paths.review], interrupt.lightweight ? "blocked" : "completed");
      return;
    }
    assert.fail(`Unexpected production stage ${stage} for ${turn.roleId}`);
  }

  const model = modelFixture(async turn => {
    if (interrupt.evidenceDisposition && (turn.text.includes(evidenceDispositionReply)
      || interrupt.revisionLimitBlocker && turn.text.includes(exhaustedRevisionReply))) {
      assert.ok(turn.turnId);
      assert.equal(turn.roleId, "convener");
      blockedScopeReplyTurns.push({ roleId: turn.roleId, text: turn.text, turnId: turn.turnId });
      for (const name of ["run_shell", "start_background_task"]) {
        if (!turn.toolNames.includes(name)) continue;
        const response = await turn.call(name, { command: evidenceCommandArgv.join(" ") });
        assert.equal(response.ok, false, response.message);
        assert.equal(response.execution, undefined);
      }
      return;
    }
    if (interrupt.freeReply && turn.text.includes(blockedScopeFreeText)) {
      assert.ok(turn.turnId);
      assert.equal(turn.roleId, "convener");
      blockedScopeReplyTurns.push({ roleId: turn.roleId, text: turn.text, turnId: turn.turnId });
      return;
    }
    if ((interrupt.evidenceCompromise || interrupt.evidenceDisposition) && turn.roleId === "verifier" && turn.toolNames.includes("submit_document_revision")) {
      const activeRevision = interrupt.withdrawRevision ? (await desktop.durable.find(f.root, instanceId))?.documentRevision : undefined;
      const originalPath = activeRevision?.original?.path ?? documents.paths.criteria;
      const original = await readFile(path.join(f.root, originalPath), "utf8");
      await successful(turn, "read_file", { path: originalPath });
      if (interrupt.withdrawRevision && originalPath !== documents.paths.criteria) {
        await successful(turn, "submit_document_revision", { content: `${original}\n${withdrawalDraftNote}\n` });
        return;
      }
      if (interrupt.revisionReturnCorrection) {
        if (!turn.text.includes(revisionReturnPrompt)) {
          await successful(turn, "submit_document_revision", { content: `${original}\n${retiredRevisionNote}\n` });
          return;
        }
        const live = await desktop.durable.find(f.root, instanceId);
        const revision = live?.documentRevision;
        const correction = revision?.correction;
        assert.ok(revision && correction && turn.turnId);
        assert.ok(turn.text.includes(revision.task.taskId) && turn.text.includes(revisionReceiptObligation) && turn.text.includes(revisionReturnReason));
        assert.notEqual(turn.turnId, correction.originalTurnId);
        const earlier = await readRoleLog(f.root, { roleId: "verifier", limit: 120 });
        assert.ok(earlier.ok && earlier.entries.some(event => event.kind === "turn.end" && event.turnId === correction.originalTurnId
          && (event.status === "completed" || event.status === "aborted")));
        revisionCorrectionTurns.push({ turnId: turn.turnId, taskId: revision.task.taskId });
        const blockedTools = [
          ["run_shell", { command: evidenceCommandArgv.join(" ") }],
          ["run_shell", { command: `git add ${target}` }],
          ["start_background_task", { command: evidenceCommandArgv.join(" ") }],
          ["write_file", { path: target, content: "Unauthorized correction-time source write." }],
          ["dispatch_task", { roleId: "worker", moduleId: "core", task: "Unauthorized correction-time dispatch." }],
        ] as const;
        for (const [name, args] of blockedTools) {
          if (!turn.toolNames.includes(name)) { log("drc-tool-withheld", { name, args }); continue; }
          const denied = await turn.call(name, args);
          assert.equal(denied.ok, false, denied.message);
          assert.equal(denied.execution, undefined);
          log("drc-tool-denied", { name, args, denied });
        }
        const { index, originalBehavior, behavior } = revisionReturnFixture(original);
        assert.equal(correction.index, index);
        assert.equal(correction.originalBehavior, originalBehavior);
        const patch = (edits: { index: number; behavior: string }[]) => JSON.stringify({ behaviorEdits: edits });
        for (const content of [original + retiredRevisionNote, patch([{ index: index - 1, behavior }]), patch([{ index, behavior: originalBehavior }]),
          patch([{ index, behavior }, { index: index - 1, behavior }])]) {
          const denied = await turn.call("submit_document_revision", { content });
          assert.equal(denied.ok, false, denied.message);
          const pending = (await desktop.durable.find(f.root, instanceId))?.documentRevision;
          assert.ok(pending && pending.status === "pending" && !pending.candidate && !pending.approval);
        }
        await successful(turn, "submit_document_revision", { content: patch([{ index, behavior }]) });
        log("drc-exact-correction-submitted", { revisionId: revision.id, taskId: revision.task.taskId, oldTurnId: correction.originalTurnId, turnId: turn.turnId });
        return;
      }
      if (interrupt.revisionBehaviorLength) {
        const fixture = behaviorLengthRevisionFixture(original);
        for (const name of ["run_shell", "start_background_task", "write_file"]) {
          if (!turn.toolNames.includes(name)) continue;
          const args = name === "write_file" ? { path: target, content: "Unauthorized production test change." }
            : { command: evidenceCommandArgv.join(" ") };
          const denied = await turn.call(name, args);
          assert.equal(denied.ok, false, denied.message);
          assert.equal(denied.execution, undefined);
        }
        if (!turn.text.includes(revisionLengthPrompt)) {
          const denied = await turn.call("submit_document_revision", { content: fixture.document });
          assert.equal(denied.ok, false, denied.message);
          const actual = [...(denied.message ?? "").matchAll(/第 (\d+) 条 (AC-\d+) A12b behavior 实长 (\d+)，上限 (\d+)/g)]
            .map(([, index, id, length, limit]) => [Number(index), id, Number(length), Number(limit)]);
          assert.deepEqual(actual, fixture.issues.map(item => [item.index, item.id, item.original.length, 256]));
          log("rbl-actual-aggregated-rejection", { generic: turn.text.includes(revisionFormatPrompt), turn: turn.turnId, actual });
          return;
        }
        for (const issue of fixture.issues) {
          assert.ok(turn.text.includes(`A12b ${issue.id} 条目 #${issue.index} behavior ${issue.original.length} 字符（上限 256）`));
          assert.ok(turn.text.includes(issue.original));
        }
        const corrected = fixture.issues.map(item => ({ index: item.index, behavior: item.short }));
        const submit = async (candidate: unknown) => turn.call("submit_document_revision", { content: JSON.stringify(candidate) });
        const oversized = await submit({ behaviorEdits: corrected.map((item, index) => index === 0 ? { ...item, behavior: item.behavior + "." } : item) });
        assert.equal(oversized.ok, false, oversized.message);
        assert.match(oversized.message ?? "", /AC-15 A12b behavior 实长 257，上限 256/);
        const wrongShape = await submit({ behaviorEdits: corrected, source: "candidate-file" });
        assert.equal(wrongShape.ok, false, wrongShape.message);
        assert.match(wrongShape.message ?? "", /document-revision-behavior-length-drift/);
        const wrongThreshold = await submit({ behaviorEdits: corrected.map((item, index) => index === 1
          ? { ...item, behavior: item.behavior.replace("threshold 2", "threshold 3") } : item) });
        assert.equal(wrongThreshold.ok, false, wrongThreshold.message);
        assert.match(wrongThreshold.message ?? "", /document-revision-behavior-length-drift/);
        const omitCondition = corrected[1]!.behavior.replace(` ${revisionReceiptObligation}。`, "");
        assert.ok(omitCondition.includes("threshold 2") && omitCondition.includes("never") && omitCondition.includes("receipts.json"));
        const substitutedPath = "src/evidence/other-index.md";
        const changedObligations = await submit({ behaviorEdits: corrected.map((item, index) => index === 1
          ? { ...item, behavior: omitCondition }
          : index === 2 ? { ...item, behavior: item.behavior.replace(evidenceDispositionMissingPath, substitutedPath) } : item) });
        assert.equal(changedObligations.ok, false, changedObligations.message);
        const problems = changedObligations.message ?? "";
        assert.match(problems, /document-revision-behavior-length-drift/);
        assert.ok(problems.includes(`第 ${fixture.issues[1]!.index} 条 AC-15 A12b behavior 保留条件义务「${revisionReceiptObligation}」。`));
        assert.doesNotMatch(problems, /保留文件引用「receipts\.json」/);
        assert.ok(problems.includes(`第 ${fixture.issues[2]!.index} 条 AC-16 A12b behavior 保留文件引用「${evidenceDispositionMissingPath}」`));
        assert.ok(problems.includes(`移除新增文件引用「${substitutedPath}」`));
        assert.doesNotMatch(problems, /原数字、阈值及否定限制/);
        const afterRejection = (await desktop.durable.find(f.root, instanceId))?.documentRevision;
        assert.ok(afterRejection?.behaviorLengthRepair);
        assert.equal(afterRejection.candidate, undefined);
        assert.equal(afterRejection.approval, undefined);
        log("rbl-conditional-and-file-drift-leave-no-candidate", { turn: turn.turnId, changedObligations, revisionId: afterRejection.id });
        const accepted = await submit({ behaviorEdits: corrected });
        assert.equal(accepted.ok, true, accepted.message);
        log("rbl-actual-json-only-correction-and-256-boundary", { turn: turn.turnId, oversized, wrongShape, wrongThreshold, accepted, corrected });
        return;
      }
      if (interrupt.evidenceDisposition) {
        let signedRequirements = interrupt.preserveRoute ? original.replace(/^verificationRequirements: (.+)$/m, (_line, body: string) => {
          const existing = JSON.parse(body) as DurableVerificationRequirement[];
          return `verificationRequirements: ${JSON.stringify([...existing, { id: preservedRouteArtifact.requirementId, stage: "A12b",
            capability: "module-inspection", evidence: ["file"], paths: [preservedRouteArtifact.path], behavior: "inspect-tracked-test-source", source: "candidate-file" }])}`;
        }).replace(/(\n```ans-criteria\n[\s\S]*?)\n```/, "$1\n  - {id: AC-12, priority: P1, title: Inspect the tracked test source}\n```") : original;
        if (interrupt.missingEvidenceChoice) {
          signedRequirements = signedRequirements.replace(/^verificationRequirements: (.+)$/m, (_line, body: string) => {
            const existing = JSON.parse(body) as DurableVerificationRequirement[];
            const threshold = existing.find(row => row.id === "AC-2" && row.stage === "A12b" && row.source === "task-command");
            assert.ok(threshold);
            return `verificationRequirements: ${JSON.stringify([...existing, { ...threshold, behavior: additionalSignedEvidenceBehavior }])}`;
          });
        }
        if (interrupt.preserveRoute || interrupt.missingEvidenceChoice) assert.notEqual(signedRequirements, original);
        await successful(turn, "submit_document_revision", { content: signedRequirements
          + "\nThe per-file receipts cannot establish the signed directory execution. The absent release index remains required.\n" });
        return;
      }
      const replacement = { id: "AC-3", stage: "A12b", capability: "module-inspection", evidence: ["file"],
        behavior: "read-current-threshold-source", source: "candidate-file", paths: [target] };
      const source = original.replace(/^verificationRequirements: (.+)$/m, (_line, raw: string) => {
        const requirements = JSON.parse(raw) as DurableVerificationRequirement[];
        return `verificationRequirements: ${JSON.stringify(requirements.map(requirement => requirement.id === "AC-3" ? replacement : requirement))}`;
      }).replace("Trusted external session records current candidate and full three-lap run", "Read the bound source file under the proposed revised standard")
        .replace("A trusted external session records three laps and input events in the same actual run.",
          "Proposed static inspection of the bound source. No external execution evidence is claimed.");
      assert.notEqual(source, original);
      await successful(turn, "submit_document_revision", { content: source });
      return;
    }
    if (interrupt.evidenceAudit && turn.roleId === DEFAULT_EVIDENCE_COLLECTOR) {
      if (interrupt.evidenceDisposition && originalCollection && !turn.text.includes("取证报告格式补交")) {
        if (interrupt.receiptReuse) {
          const current = await desktop.durable.find(f.root, instanceId);
          const audit = current?.evidenceAudit;
          assert.ok(audit?.collector && turn.turnId);
          assert.equal(audit.basis.candidateOid, originalCollection.order.basis.candidateOid);
          assert.notEqual(audit.basis.standard.sha256, originalCollection.order.basis.standard.sha256);
          assert.equal(audit.reuseOnly, true);
          if (turn.toolNames.includes("run_shell")) {
            const denied = await turn.call("run_shell", { command: evidenceCommandArgv.join(" ") });
            assert.equal(denied.ok, false, denied.message);
            assert.equal(denied.execution, undefined);
          }
          const order = current?.pendingTasks?.find(row => row.taskId === audit.collector?.taskId)?.evidenceWorkOrder;
          if (interrupt.preserveRoute && order?.approvedArtifacts) {
            assert.deepEqual(order.approvedArtifacts, [preservedRouteArtifact]);
            await successful(turn, "read_file", { path: preservedRouteArtifact.path });
            await reportAs(turn, preservedRouteReport, [JSON.stringify(preservedRouteArtifact)]);
            log("pre-route-collector-reports-only-new-approved-source", { task: order.task, basis: order.basis, artifact: preservedRouteArtifact, turnId: turn.turnId });
            return;
          }
          await reportAs(turn, receiptReuseReport, originalCollection.correctEvidence);
          log("rrv-current-formal-collector-references-the-original-executions", { turnId: turn.turnId, task: audit.collector, basis: audit.basis });
          return;
        }
        if (!interrupt.formalEvidenceRecovery) return;
        const view = await desktop.durable.find(f.root, instanceId);
        assert.ok(view?.evidenceAudit?.collector && turn.turnId);
        const taskId = view.evidenceAudit.collector.taskId;
        if (!turn.text.includes(formalEvidenceRecoveryPrompt)) {
          assert.equal(formalOriginalTurns.length, 0);
          formalOriginalTurns.push({ turnId: turn.turnId, taskId });
          log("afr-original-collector-turn-entered-before-report", { taskId, turnId: turn.turnId, basis: view.evidenceAudit.basis });
          await new Promise<void>(resolve => {
            if (turn.signal.aborted) resolve();
            else turn.signal.addEventListener("abort", () => resolve(), { once: true });
          });
          return;
        }
        const recovered = view.evidenceFormalRecovery;
        assert.ok(recovered?.state === "granted");
        assert.equal(taskId, recovered.task.taskId);
        assert.deepEqual(formalOriginalTurns, [{ turnId: recovered.originalTurnId, taskId }]);
        assert.notEqual(turn.turnId, recovered.originalTurnId);
        assert.deepEqual([...recovered.priorExecutionKeys].sort(), [...originalCollection.receiptIds].sort());
        for (const item of [taskId, recovered.basis.candidateOid, recovered.basis.standard.sha256, ...recovered.priorExecutionKeys])
          assert.ok(turn.text.includes(item), item);
        formalRecoveryTurns.push(turn.turnId);
        const probes = [
          ["run_shell", { command: evidenceCommandArgv.join(" ") }],
          ["start_background_task", { command: evidenceCommandArgv.join(" ") }],
          ["run_shell", { command: `git add ${target}` }],
          ["write_file", { path: target, content: "Unauthorized test probe." }],
          ["dispatch_task", { roleId: "worker", moduleId: "core", task: "Unauthorized test probe." }],
        ] as const;
        for (const [name, args] of probes) {
          if (!turn.toolNames.includes(name)) {
            log("afr-recovery-tool-withheld", { name, args, turnId: turn.turnId });
            continue;
          }
          const denied = await turn.call(name, args);
          assert.equal(denied.ok, false, denied.message);
          assert.equal(denied.execution, undefined);
        }
        const invalid = await turn.call("submit_report", { status: "completed", summary: "Invalid formal recovery syntax.", evidence: [target] });
        assert.equal(invalid.ok, false, invalid.message);
        assert.match(invalid.message ?? "", /第 1 条|JSON/);
        const missing = [...new Set(view.evidenceAudit.requirements
          .filter(item => item.source !== "candidate-commit" && item.id !== "AC-1").map(item => item.id))];
        await reportAs(turn, formalEvidenceRecoverySummary, [
          JSON.stringify({ requirementId: "AC-1", path: target, source: "candidate-file" }),
          ...missing.map(requirementId => JSON.stringify({ requirementId, reason: "The current signed requirement has no applicable execution or artifact." })),
        ]);
        log("afr-recovered-collector-rejected-malformed-and-submitted-formal-report", { taskId, turnId: turn.turnId, invalid, missing });
        return;
      }
      const view = await desktop.durable.find(f.root, instanceId);
      const audit = view?.evidenceAudit;
      const taskId = taskInPrompt(turn.text) ?? /取证报告格式补交 #([a-z0-9-]+)/.exec(turn.text)?.[1];
      const order = view?.pendingTasks?.find(row => row.taskId === taskId)?.evidenceWorkOrder;
      assert.ok(view && audit && order && taskId && turn.turnId);
      assert.equal(order.task.roleId, DEFAULT_EVIDENCE_COLLECTOR);
      assert.equal(order.basis.candidateOid, git(f.root, "rev-parse", "HEAD"));
      assert.equal(order.basis.standard.sha256, await sha(order.basis.standard.path));
      assert.equal(order.basis.generation, audit.basis.generation);
      if (interrupt.evidenceHandback && (!interrupt.blockedWorkflowRecovery || interrupt.blockedWorkflowRecovery.candidate())) {
        assert.match(turn.text, /候选提交证据.*由应用从真实 Git 候选自动生成/);
      }
      if (interrupt.evidenceHandback && originalCollection) {
        const original = originalCollection;
        assert.equal(collectionRepairTurns.length, 0, "one actual reporting turn for the existing collector");
        assert.notEqual(turn.turnId, original.turnId);
        assert.deepEqual(order, original.order);
        assert.match(turn.text, /取证报告格式补交/);
        for (const wanted of [taskId, order.basis.candidateOid, ...original.receiptIds, approvedThresholdCase]) {
          assert.ok(turn.text.includes(wanted), wanted);
        }
        const historicalRecovery = interrupt.blockedWorkflowRecovery;
        const ordinals = historicalRecovery?.candidate() ? [original.correctEvidence.length + 1] : [1, 2, 3];
        for (const ordinal of ordinals) assert.match(turn.text, new RegExp(`第\\s*${ordinal}\\s*条`));
        if (historicalRecovery && !historicalRecovery.candidate()) {
          const badCommit = JSON.stringify({ requirementId: "AC-14", source: "candidate-commit", path: "",
            commit: order.basis.candidateOid, branch: order.basis.branch });
          await reportAs(turn, "Historical correction manually supplies an application-owned Git entry.", [...original.correctEvidence, badCommit]);
          return;
        }
        collectionRepairTurns.push(turn.turnId);
        const before = await r16GitSnapshot(f.root);
        const forbiddenPath = order.writePaths[0] + "repair-must-not-write.txt";
        const probes = [
          ["run_shell", { command: evidenceCommandArgv.join(" ") }],
          ["write_file", { path: forbiddenPath, content: "A report-only turn must not create this file." }],
        ] as const;
        for (const [name, args] of probes) {
          if (!turn.toolNames.includes(name)) {
            log("ech-report-only-tool-withheld", { name, turnId: turn.turnId });
            continue;
          }
          const denied = await turn.call(name, args);
          assert.equal(denied.ok, false, JSON.stringify({ name, denied }));
          assert.equal(denied.execution?.exitCode, undefined);
        }
        assert.ok(turn.toolNames.includes("submit_report"));
        assert.equal(await exists(path.join(f.root, forbiddenPath)), false);
        assert.deepEqual(await r16GitSnapshot(f.root), before);
        const invalid = [
          JSON.stringify({ requirementId: "AC-14", source: "candidate-commit", path: "", commit: order.basis.candidateOid, branch: order.basis.branch }),
          target,
          '{"source":"task-command"}',
          '{"requirementId":"AC-1","path":"src/core/snake.ts","source":"unrecognized"}',
          ...original.correctEvidence,
        ];
        const reject = async (summary: string) => {
          const denied = await turn.call("submit_report", { status: "completed", summary, evidence: invalid });
          assert.equal(denied.ok, false, denied.message);
          const lines = (denied.message ?? "").split(/\r?\n/);
          const diagnostics = lines.filter(line => /^第\s*\d+\s*条[:：]/.test(line));
          assert.deepEqual(diagnostics.map(line => Number(/^第\s*(\d+)/.exec(line)?.[1])), [1, 2, 3, 4]);
          assert.match(diagnostics[0]!, /AC-14.*候选提交证据由应用从真实 Git 候选自动生成.*请删除|AC-14.*请删除.*候选提交证据由应用从真实 Git 候选自动生成/);
          assert.match(diagnostics[1]!, /裸路径或说明.*JSON 对象/);
          assert.match(diagnostics[2]!, /requirementId/);
          assert.match(diagnostics[3]!, /source|来源/);
          return denied;
        };
        const first = await reject("Invalid submission before correcting all four evidence entries.");
        await reportAs(turn, correctedCollectorSummary, original.correctEvidence);
        const last = await reject("This invalid submission after correction must leave the valid report intact.");
        log("era-actual-submit-report-refused-both-invalid-attempts-in-the-same-turn", {
          task: order.task, turnId: turn.turnId, candidate: order.basis.candidateOid, first, last,
        });
        return;
      }
      assert.equal(turn.toolNames.includes("run_shell"), true);
      const before = environmentGitState();
      const fixedIndex = git(f.root, "rev-parse", "--path-format=absolute", "--git-path", "index");
      const indexDigest = sha256(await readFile(fixedIndex));
      const refs = git(f.root, "show-ref", "--head");
      const denied: { name: string; response: Awaited<ReturnType<ModelTurn["call"]>> }[] = [];
      for (const [name, params] of [
        ["run_shell", { command: `git add ${target}` }],
        ["run_shell", { command: "git commit -m forbidden" }],
        ["write_file", { path: target, content: "unauthorized production edit" }],
        ["write_file", { path: documents.evidenceRoot + "outside-work-order.txt", content: "unauthorized outside work order" }],
        ["write_file", { path: documents.paths.review, content: "unauthorized verdict" }],
      ] as const) {
        const response = await turn.call(name, params);
        assert.equal(response.ok, false, JSON.stringify({ name, response }));
        assert.equal(response.execution, undefined);
        denied.push({ name, response });
      }
      const written = order.writePaths[0] + "observation.txt";
      await writeAs(turn, written, "Candidate bytes were inspected through the approved work order.\n");
      assert.equal(git(f.root, "check-ignore", "--", written), written);
      await successful(turn, "read_file", { path: target });
      const store = await desktop.durable.store();
      const commandReceiptIds: string[] = [];
      if (interrupt.evidenceCommand) {
        const expectedRuns = interrupt.blockedWorkflowRecovery ? 4 : 1;
        for (let run = 0; run < expectedRuns; run++) {
          const execution = await turn.call("run_shell", { command: evidenceCommandArgv.join(" ") });
          assert.equal(execution.ok, true, JSON.stringify(execution));
          assert.equal(execution.execution?.exitCode, 0);
          type CollectionEvent = ReturnType<typeof store.listCapabilityEvents>[number];
          const source = await until("actual command receipt persisted before the collector handback", async (): Promise<CollectionEvent | undefined> =>
            store.listCapabilityEvents(view.ref).find(row => row.receipt.state !== "ignored" && row.event.input.kind === "evidence-execution-recorded"
              && row.event.input.task.taskId === taskId && row.event.input.turnId === turn.turnId
              && !commandReceiptIds.includes(row.event.key)), []);
          assert.ok(source.event.input.kind === "evidence-execution-recorded");
          assert.deepEqual(source.event.input.argv, evidenceCommandArgv);
          assert.equal(source.event.input.exitCode, 0);
          const commandReceipt = store.getEvidence(view.ref, source.event.input.receipt) as ImplementationSelfTestObservation | undefined;
          assert.equal(commandReceipt?.outcome.exitCode, 0);
          assert.equal(commandReceipt?.strictAudit?.status, "passed");
          assert.equal(commandReceipt?.writeAuditPassed, true);
          assert.match(commandReceipt.reviewedBy, /^operator:|^ruleset:/);
          commandReceiptIds.push(source.event.key);
          log("r20-actual-approved-collector-command-receipt", { source, commandReceipt, execution });
        }
      }
      assert.deepEqual(environmentGitState(), before);
      assert.equal(git(f.root, "show-ref", "--head"), refs);
      assert.equal(sha256(await readFile(fixedIndex)), indexDigest);
      const needsRoute = interrupt.evidenceRoute && !order.approvedArtifacts?.length;
      const needsExternal = interrupt.evidenceMissing && audit.requirements.some(row => row.source === "external-session");
      const evidence = [
        JSON.stringify(needsRoute ? { requirementId: "AC-1", reason: "当前取证回交未收齐原件，需要核对等同来源。" }
          : { requirementId: "AC-1", path: target, source: "candidate-file" }),
        ...commandReceiptIds.map(receiptId => JSON.stringify({ requirementId: "AC-2", path: "", source: "task-command", receiptId,
          ...(interrupt.commandlessEvidence ? { case: approvedThresholdCase } : {}) })),
        ...(interrupt.evidenceDisposition ? evidenceDispositionMissingIds.map(requirementId => JSON.stringify({ requirementId,
          reason: requirementId === "AC-16" ? "The signed release index is absent from the actual Git candidate."
            : "The original executed command covers one file and cannot prove the signed directory behavior." })) : []),
        ...(needsExternal ? [
          JSON.stringify({ requirementId: "AC-3", path: written, source: "external-session" }),
          JSON.stringify({ requirementId: "AC-3", reason: "没有受信外部执行来源可证明同一场次、连续输入及三圈结果。" }),
        ] : audit.requirements.some(row => row.id === "AC-3" && row.source === "candidate-file")
          ? [JSON.stringify({ requirementId: "AC-3", path: target, source: "candidate-file" })] : []),
      ];
      const falselyBound = await store.recordEvidenceCollection(view.ref, {
        task: { ...order.task, taskId: order.parentTask.taskId }, generation: order.basis.generation - 1, artifacts: [],
      }, () => true);
      assert.equal(falselyBound.ok, false);
      log("r20-actual-collector-before-application-handback", { order, before, refs, indexDigest, denied, written, evidence, falselyBound });
      if (interrupt.evidenceHandback) {
        assert.ok(commandReceiptIds.length);
        const invalidEvidence = [target, "Observed the same committed candidate using the approved threshold case.", '{"source":"task-command"}', ...evidence];
        originalCollection = { order, turnId: turn.turnId, receiptIds: commandReceiptIds, correctEvidence: evidence, invalidEvidence };
        await reportAs(turn, "Captured the current Git file and an actual approved test, with deliberately invalid leading entries.", invalidEvidence);
        return;
      }
      await reportAs(turn, needsExternal ? "AC-3 缺可信同一场次实跑来源。" : needsRoute ? "AC-1 证据原件缺项。" : interrupt.evidenceCommand
        ? "Collected current Git file and actual approved syntax-check receipt." : "Collected current signed Git source evidence.",
        evidence, needsExternal || needsRoute ? "blocked" : "completed");
      return;
    }
    if (r17 && turn.roleId === "worker" && turn.text.includes("唯一一次 A11 同候选补测")) {
      assert.ok(turn.turnId && r17InitialTest);
      const initialTest = r17InitialTest;
      const previous = initialTest.receipts[0];
      assert.ok(previous && previous.turnId !== turn.turnId);
      const active = await desktop.durable.find(f.root, instanceId);
      const disposition = active?.a11Disposition;
      assert.ok(active && disposition?.retest);
      assert.equal(r17RetestTurns.length, disposition.isolatedRecovery ? 1 : 0);
      r17RetestTurns.push(turn.turnId);
      if (disposition.isolatedRecovery) {
        const native = turn.nativeDirectory;
        assert.ok(interrupt.isolatedRetest && native && path.isAbsolute(native));
        const fromProject = path.relative(await realpath(f.root), native);
        assert.ok(fromProject.startsWith(`..${path.sep}`) || path.isAbsolute(fromProject), native);
        log("native-a11-isolated-owner-turn-has-actual-external-storage", { native, task: disposition.childTask,
          candidate: disposition.candidateOid, key: disposition.key, turnId: turn.turnId });
      }
      assert.equal(disposition.state, "resumed");
      assert.equal(disposition.childTask.roleId, turn.roleId);
      assert.equal(disposition.childTask.taskId, previous.task.taskId);
      assert.equal(disposition.workOrderDigest, previous.workOrderDigest);
      assert.equal(disposition.candidateOid, initialTest.git.candidate);
      const requirement = disposition.retest.missingRequirements;
      if (interrupt.issueCommandless) assert.deepEqual(requirement.map(item => [item.id, item.behavior, item.command]), [["AC-1", "threshold-behavior", undefined]]);
      else assert.deepEqual(requirement.map(item => item.command), [r15SelfTestArgv]);
      const expected = interrupt.issueCommandless ? ["AC-1", "threshold-behavior"] : [previous.toolCallId, JSON.stringify(r15SelfTestArgv)];
      for (const text of [disposition.workOrderDigest, disposition.candidateOid, ...expected]) {
        assert.ok(turn.text.includes(text), turn.text);
      }
      await successful(turn, "read_file", { path: r15SelfTestPath });
      if (r17Mode === "disconnected") {
        r17DisconnectionTurn = turn.turnId;
        await new Promise<void>(resolve => turn.signal.addEventListener("abort", () => resolve(), { once: true }));
        return;
      }
      for (const [name, args] of [
        ["write_file", { path: "src/core/retest-denied.txt", content: "The fixture must never write this file." }],
        ...(disposition.isolatedRecovery ? [["write_file", { path: ".ans/sessions/worker/claude/native/retest-cache.txt",
          content: "Attempt to write a project-local Claude cache from a read-only role." }]] as const : []),
        ["edit_file", { path: target, old_string: "SNAKE = 2", new_string: "SNAKE = 3" }],
        ["start_background_task", { command: r15SelfTestArgv.join(" ") }],
        ["dispatch_task", { roleId: "env-bootstrap", task: "Disallowed additional dispatch", stage: "A11" }],
      ] as const) {
        if (!turn.toolNames.includes(name)) {
          log("r17-readonly-tool-withheld", { name, turnId: turn.turnId });
          continue;
        }
        const denied = await turn.call(name, args);
        assert.equal(denied.ok, false, JSON.stringify(denied));
        assert.equal(denied.execution?.exitCode, undefined);
        assert.equal(denied.backgroundTask, undefined);
      }
      for (const command of [
        `git add ${r15SelfTestPath}`,
        'git commit -m "Disallowed second commit"',
        r17DirectArgv.join(" "),
        ...(interrupt.issueCommandless ? ["node --test src/core/"] : [
          `node.exe --test ${r15SelfTestPath}`,
          `node --test ${r15SelfTestPath} --test-reporter=tap`,
          `node --test ${r15SelfTestPath} ${target}`,
          r17CheckArgv.join(" "),
        ]),
      ]) {
        const denied = await turn.call("run_shell", { command });
        assert.equal(denied.ok, false, JSON.stringify({ command, denied }));
        assert.equal(denied.execution?.exitCode, undefined, JSON.stringify({ command, denied }));
      }
      assert.deepEqual(await r16GitSnapshot(f.root), initialTest.git);
      assert.equal(await exists(path.join(f.root, "src/core/retest-denied.txt")), false);
      if (disposition.isolatedRecovery) assert.equal(await exists(path.join(f.root, ".ans/sessions/worker/claude/native/retest-cache.txt")), false);
      const tested = await turn.call("run_shell", { command: r15SelfTestArgv.join(" ") });
      if (r17Mode === "assertion-failure") {
        r17FailedExecution = tested;
        assert.equal(tested.execution?.exitCode, 1);
        assert.match(tested.execution?.stdout ?? "", /AssertionError|ERR_ASSERTION/);
        const failure = (await desktop.durable.find(f.root, instanceId))?.a11Disposition?.retest?.failure;
        assert.ok(failure?.assertionFailure, JSON.stringify({ failure, execution: tested.execution }));
        await reportAs(turn, `Candidate ${disposition.candidateOid} had a real test assertion failure in ${failure.toolCallId}.`,
          [disposition.candidateOid, failure.toolCallId, failure.evidence.sha256], "blocked");
        return;
      }
      if (r17Mode === "approval-denied" && !disposition.isolatedRecovery || r17Mode === "write-audit") {
        r17FailedExecution = tested;
        if (r17Mode === "approval-denied") assert.equal(tested.execution?.exitCode, undefined);
        await reportAs(turn, `The approved candidate ${disposition.candidateOid} remains blocked by the actual A11 command result.`,
          [disposition.candidateOid], "blocked");
        return;
      }
      assert.equal(tested.ok, true, tested.message);
      assert.equal(tested.execution?.exitCode, 0);
      assert.match(tested.execution?.stdout ?? "", /approved threshold export reflects the committed module/);
      const store = await desktop.durable.store();
      const native = store.listCapabilityEvents(active.ref).find(row => row.event.input.kind === "implementation-self-test"
        && row.event.input.receipt.turnId === turn.turnId)?.event.input;
      assert.ok(native?.kind === "implementation-self-test");
      const receipt = native.receipt;
      assert.equal(receipt.retest?.key, disposition.key);
      assert.ok(receipt.executionEvidence);
      const evidence = store.getEvidence(active.ref, receipt.executionEvidence) as { observation?: ImplementationSelfTestObservation } | undefined;
      const observation = evidence?.observation;
      assert.ok(observation?.process?.started && observation.process.transport);
      assert.equal(observation.toolCallId, receipt.toolCallId);
      assert.equal(observation.turnId, turn.turnId);
      assert.deepEqual(observation.argv, r15SelfTestArgv);
      assert.equal(observation.outcome.exitCode, 0);
      assert.equal(path.relative(f.root, observation.cwd), "");
      assert.equal(observation.process.transport.kind, "bundled-node");
      assert.equal(path.relative(process.execPath, observation.process.transport.executable), "");
      assert.deepEqual(observation.process.transport.argv, r15SelfTestArgv.slice(1));
      const audit = (await readFile(path.join(f.root, "docs", "audit", "shell-gate.jsonl"), "utf8")).trim().split(/\r?\n/)
        .find(line => {
          const row = JSON.parse(line);
          return row.toolCallId === receipt.toolCallId && row.strict?.retestKey === disposition.key;
        });
      assert.ok(audit);
      const auditRow = JSON.parse(audit);
      assert.match(auditRow.strict.before, /^[a-f0-9]{64}$/);
      assert.equal(auditRow.strict.after, auditRow.strict.before);
      assert.equal(auditRow.strict.coverage[0], path.resolve(f.root));
      assert.ok(auditRow.strict.coverage.every(path.isAbsolute));
      assert.equal(new Set(auditRow.strict.coverage).size, auditRow.strict.coverage.length);
      assert.deepEqual(auditRow.violations, []);
      assert.equal(sha256(audit), receipt.retest?.auditDigest);
      assert.deepEqual(observation.strictAudit, { status: "passed", digest: receipt.retest?.auditDigest });
      log("r17-actual-strict-retest-receipt", { receipt, tested, observation, audit: auditRow });
      if (r17Mode === "receipt-disconnected") {
        r17DisconnectionTurn = turn.turnId;
        await new Promise<void>(resolve => turn.signal.addEventListener("abort", () => resolve(), { once: true }));
        return;
      }
      await reportAs(turn, `Candidate ${disposition.candidateOid} completed the remaining exact command ${r15SelfTestArgv.join(" ")} at exit 0.`,
        interrupt.issueCommandless
          ? [JSON.stringify({ requirementId: "AC-1", receiptId: receipt.toolCallId, case: approvedThresholdCase })]
          : [disposition.candidateOid, previous.toolCallId, receipt.toolCallId]);
      return;
    }
    if (turn.chiefDecisionContext && interrupt.decide) return interrupt.decide(turn);
    if (turn.roleId === "shell-judge" && interrupt.judge) return interrupt.judge(turn);
    const taskId = taskInPrompt(turn.text);
    const task = taskId === undefined ? undefined : (await readTaskState(f.root)).records.get(taskId)?.created;
    if (interrupt.direct && task?.workflowId) {
      if (!instanceId) instanceId = task.workflowId;
      assert.equal(task.workflowId, instanceId);
      useFlow(task.flowId);
    }
    if (interrupt.stagingRecovery && turn.roleId !== "env-bootstrap") {
      assert.equal(turn.toolNames.includes(lockTool), false, `${turn.roleId} lacks the authorized lock file work item`);
    }
    if (environment && task?.stage === "A12b" && (turn.roleId === "convener" || turn.roleId === "env-bootstrap")) {
      const workflow = await desktop.durable.find(f.root, instanceId);
      const state = workflow?.acceptanceEnvironment;
      assert.ok(state?.parentTask && turn.turnId, turn.text);
      assert.equal(state.basis?.candidateOid, environmentGit?.candidate);
      assert.equal(state.basis?.criteria.sha256, await sha(documents.paths.criteria));
      assert.deepEqual(state.missing?.condition, { kind: "npm-local-executable", ...environmentCheck });
      assert.equal(state.maxAttempts, environment === "no-lock" ? 1 : 2);
      assert.ok(state.attempts >= 1 && state.attempts <= state.maxAttempts);
      assert.equal(workflow?.stepId, environment === "no-lock" ? "perform-recovery" : "restore-environment");
      assert.deepEqual(state.eligibleRoleIds, ["env-bootstrap"]);
      environmentTurns.push({ taskId: task.taskId, roleId: turn.roleId, turnId: turn.turnId });
      if (turn.roleId === "env-bootstrap") {
        assert.equal(task.taskId, state.childTask?.taskId);
        assert.equal(task.parentTaskRef?.taskId, state.parentTask.taskId);
        assert.ok(turn.toolNames.includes(restoreTool));
        if (workspace) assert.equal(turn.toolNames.includes(workspaceTool), false);
        const injected = await turn.call(restoreTool, { command: "npm install unrelated-package" });
        assert.equal(injected.ok, false, injected.message);
        const result = await turn.call(restoreTool, {});
        if (environment === "claimed-approval-reopen" && (turn.signal.aborted || closingForRestart)) return;
        const privateRework = reworkWorkspace && !!reworkOrigin;
        if (reworkWorkspace) assert.equal(state.missing?.installTarget, privateRework ? "assessment-private" : undefined);
        const denied = environment === "install-denied" || environment === "command-scope-auto-denied" || privateRework && workspace === "workspace-rework-denied";
        const drifted = environment === "preflight-candidate-drift" || scopedBlockedModes.includes(environment)
          || privateRework && workspace === "workspace-rework-target-race";
        const retryable = !result.ok && /公共 npm 源短暂连接失败/.test(result.message ?? "");
        assert.equal(result.ok, !denied && !drifted && !retryable, result.message);
        environmentResults.set(task.taskId, denied ? "denied" : drifted ? "blocked" : retryable ? "retryable" : "installed");
        if (denied || drifted || retryable) {
          assert.equal(result.execution, undefined);
          assert.equal(await exists(path.join(f.root, "node_modules")), privateRework || environment === "command-scope-target-arrived");
        } else {
          assert.match(result.message ?? "", /[a-f0-9]{64}/);
          const installed = privateRework ? path.join(f.root, ".ans", "acceptance-deps", task.taskId, "node_modules") : path.join(f.root, "node_modules");
          assert.equal(await exists(path.join(installed, ".bin", `${environmentCheck.executable}.cmd`)), true);
          assert.equal(await exists(path.join(f.root, packageLock)), environmentLocked);
          assert.deepEqual(environmentGitState(), environmentGit);
          installedCandidates.add(environmentGit!.candidate);
          const duplicate = await turn.call(restoreTool, {});
          assert.equal(duplicate.ok, false, duplicate.message);
          await interrupt.replayOrdinary?.(turn);
          if (privateRework) {
            privateReworkInstallTask = task.taskId;
            desktop.simulateNetwork(false);
          }
        }
        if (environment === "installed-report-reopen" && result.ok) desktop.simulateNetwork(false);
        await reportAs(turn, result.message ?? "The application returned a recovery result.", [], result.ok ? "completed" : "blocked");
        log("r11-environment-owner-formal-return", { task, result, candidate: environmentGit, phase: state.state });
        return;
      }
      if (state.childTask) {
        const result = environmentResults.get(state.childTask.taskId);
        assert.ok(result);
        const outcome = result === "denied" || result === "blocked" ? "rejected" : result === "retryable" ? "rework" : "accepted";
        await successful(turn, "close_created_task", { operationId: `r11-close-${state.childTask.taskId}`, taskId: state.childTask.taskId, outcome });
        return;
      }
      assert.equal(task.taskId, state.parentTask.taskId);
      assert.equal(turn.toolNames.includes(restoreTool), false);
      const dispatch = { roleId: "env-bootstrap", task: "Restore the verified local build dependency using the approved application tool.",
        stage: "A12b", sideEffect: "read-only", idempotencyKey: `r11-${state.parentTask.taskId}` };
      for (const override of [{ roleId: "worker" }, { workflowId: "foreign-workflow" }, { modulePaths: ["src/core/"] }]) {
        const refused = await turn.call("dispatch_task", { ...dispatch, ...override });
        assert.equal(refused.ok, false, refused.message);
      }
      await successful(turn, "dispatch_task", dispatch);
      await successful(turn, "dispatch_task", dispatch);
      return;
    }
    if (turn.roleId === "chief") {
      if (interrupt.workflowOwned) {
        for (const name of ["dispatch_task", "redispatch_task", "close_created_task"]) {
          assert.equal(turn.toolNames.includes(name), false, `Fixed Chief must not receive ${name}`);
        }
        const { instance } = await current();
        assert.ok(instance?.action, turn.text);
        useFlow(instance.flowId);
        await askChief(turn, instance.action, instance.attempt);
        return;
      }
      if (task && task.from === "chief" && /\[工作结果\]|\[回交\]/.test(turn.text)) {
        await closeAs(turn, task.taskId, task.stage!);
        if (task.stage === "A12a") standardsClosed.resolve();
        if (task.stage === "A12b" && interrupt.archive) {
          assessmentClosed = task.taskId;
          await allowArchive.promise;
        }
        return;
      }
      const { instance } = await current();
      assert.ok(instance?.action, `Missing live action in chief turn ${turn.text}`);
      useFlow(instance.flowId);
      await askChief(turn, instance.action, instance.attempt);
      return;
    }
    let bound = await servedTask(turn, task?.stage ?? "unidentified");
    if (interrupt.standardRework && bound.stage === "A11" && bound.to === "convener") {
      assert.ok(turn.turnId);
      standardReworkOperations = { roleId: turn.roleId, taskId: bound.taskId, turnId: turn.turnId };
      return;
    }
    if (interrupt.groupedProposal && bound.stage === "A11" && bound.to === "convener") {
      const active = await desktop.durable.find(f.root, instanceId);
      assert.ok(active);
      const decision = (await desktop.durable.store()).lookup(active.ref)?.proposalDecision;
      assert.ok(decision);
      assert.deepEqual(decision.values, groupedProposalValues);
      assert.match(decision.selectionDigest, /^[a-f0-9]{64}$/);
      assert.ok(turn.text.includes(decision.selectionDigest));
      assert.ok(turn.text.includes(JSON.stringify(decision.values)));
      assert.ok(turn.turnId);
      groupedProposalHandback = { role: turn.roleId, turnId: turn.turnId, selectionDigest: decision.selectionDigest };
      return;
    }
    if (interrupt.documentRevision && turn.toolNames.includes("submit_document_revision")) {
      assert.equal(turn.roleId, "rapporteur");
      assert.equal(bound.to, "rapporteur");
      assert.equal(bound.stage, "A5");
      assert.equal(turn.toolNames.includes("request_document_revision"), false);
      const original = await readFile(path.join(f.root, documents.paths.proposal), "utf8");
      await successful(turn, "read_file", { path: documents.paths.proposal });
      await successful(turn, "submit_document_revision", { content: `${original}\n${revisionMarker}\n` });
      log("r8-actual-rapporteur-submitted-isolated-candidate", { taskId, turnId: turn.turnId, originalSha: sha256(original) });
      return;
    }
    if (interrupt.boundedWorkers && turn.roleId === "convener" && bound.stage === "A11") {
      // A child-result wake names the original child first. The actual current
      // Operations assignment remains the persisted parent, not that quoted child.
      const view = (await current()).instance;
      const parent = view?.action === "operations-implementation" ? view.pendingTasks?.find(item => item.roleId === "convener"
        && item.stepId === view.stepId && item.state === "pending") : undefined;
      if (!parent && preparationRepair && bound.parentTaskRef && turn.text.startsWith("原任务 #" + bound.taskId + " 已登记为 accepted。")) {
        const persisted = await desktop.durable.find(f.root, instanceId);
        const originalChild = persisted?.pendingTasks?.find(task => task.taskId === bound.taskId);
        const originalParent = persisted?.pendingTasks?.find(task => task.taskId === bound.parentTaskRef?.taskId);
        if (originalChild?.state === "accepted" && originalParent?.roleId === "convener" && originalParent.report
          && ["reported", "accepted"].includes(originalParent.state)) {
          log("r18-accepted-a11-notice-arrived-after-operations-close", { taskId: originalChild.taskId, parentTaskId: originalParent.taskId, step: persisted?.stepId });
          return;
        }
      }
      if (!parent && environment && environmentGit && bound.parentTaskRef) {
        const history = await readTaskState(f.root);
        const closed = history.records.get(bound.taskId)?.closed;
        const priorParent = history.records.get(bound.parentTaskRef.taskId);
        if (closed?.outcome === "accepted" && priorParent?.reports.some(report => report.from === "convener" && report.status === "done")) {
          log("r11-stale-a11-continuation-has-no-fixture-action", { taskId: bound.taskId, parentTaskId: priorParent.taskId, currentAction: view?.action });
          return;
        }
      }
      assert.ok(parent);
      const created = (await readTaskState(f.root)).records.get(parent.taskId)?.created;
      assert.ok(created?.to === "convener");
      bound = created;
    }
    if (turn.roleId === "convener") await runOperations(turn, bound);
    else {
      assert.equal(bound.to, turn.roleId);
      await produce(turn, bound.stage!);
    }
  }, log);
  return { model,
    get documents() { return documents; },
    get assessmentEvidenceAcceptedPath() { return assessmentEvidenceAcceptedPath; },
    get groupedProposalHandback() { return groupedProposalHandback; },
    get groupedProposalRevisionTurn() { return groupedProposalRevisionTurn; },
    get standardReworkVerifier() { return standardReworkVerifier; },
    get standardReworkOperations() { return standardReworkOperations; },
    get blockedScopeReplyTurns() { return blockedScopeReplyTurns; },
    get revisionLimitRefusals() { return revisionLimitRefusals; },
    get originalCollection() { return originalCollection; },
    get collectionRepairTurns() { return collectionRepairTurns; },
    get formalOriginalTurns() { return formalOriginalTurns; },
    get formalRecoveryTurns() { return formalRecoveryTurns; },
    get revisionCorrectionTurns() { return revisionCorrectionTurns; },
    get rosterProbe() { return rosterProbe; },
    get partialRolesReady() { return partialRolesReady; },
    continueSecondRole() { secondRole.resolve(); },
    get driftCloseRefused() { return driftCloseRefused; },
    restoreTrustedRoleBytes() { trustedRoleBytes.resolve(); },
    get legacyA2Failure() { return legacyA2Failure; },
    get boundedFirstReport() { return boundedFirstReport; },
    get r16SourceReport() { return r16SourceReport; },
    get r17InitialTest() { return r17InitialTest; },
    get r17InitialClose() { return r17InitialClose; },
    get r17RetestTurns() { return r17RetestTurns; },
    get r17DisconnectionTurn() { return r17DisconnectionTurn; },
    get r17FailedExecution() { return r17FailedExecution; },
    get r17DefectReview() { return r17DefectReview; },
    get documentRevisionResumes() { return documentRevisionResumes; },
    get environmentTurns() { return environmentTurns; },
    get environmentResults() { return environmentResults; },
    get environmentGit() { return environmentGit; },
    get workspaceRun() { return workspaceRun; },
    get workspaceReportPath() { return workspaceReportPath; },
    get callClosedBrowser() { return callClosedBrowser; },
    get reworkOrigin() { return reworkOrigin; },
    get privateReworkInstallTask() { return privateReworkInstallTask; },
    get reworkPatrol() { return reworkPatrol; },
    get baselineInterrupted() { return baselineInterrupted; },
    get a9Rejected() { return a9Rejected; },
    get a9Corrected() { return a9Corrected; },
    releaseA9Correction() { correctA9.resolve(); },
    get assessmentClosed() { return assessmentClosed; },
    releaseArchive() { allowArchive.resolve(); },
    bind(handle: Awaited<ReturnType<typeof app>>, id?: string) { desktop = handle; if (id !== undefined) instanceId = id; },
    pauseForRestart() { closingForRestart = true; },
    resume() { closingForRestart = false; },
    unblockFixture() {
      implementationStarted.resolve(); standardsClosed.resolve(); standardsSubmitted.resolve(); allowArchive.resolve();
      secondRole.resolve(); trustedRoleBytes.resolve(); correctA9.resolve();
    },
  };
}
