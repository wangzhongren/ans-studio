// test/桌面应用/acceptance-evidence.test.ts
// 2026-10-30（3.4/P4.1/P4.5）：验收事实 priority 由 criteria 派生；P0 缺 sidecar/mismatch 不通过；
// sidecar/角色 p0 自报不改变档位；P1 未校验明确标记。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { checkEvidence, deriveAcceptanceFact, loadCriteria, parseCriteriaText, readArtifact } from "../../src/common/编排/evidence-check.ts";
import { SessionManager } from "../../app/desktop/session.ts";
import { buildProjectConfig } from "../../app/desktop/project.ts";
import { parseProjectRoster } from "../../src/common/编排/workflow-preconditions.ts";
import { ensureDraftRun } from "../../src/common/编排/run-manifest.ts";
import { recordVersionedDocBaselines } from "../../src/common/门禁引擎/versioned-doc-guard.ts";
import { buildGovernedTools } from "../../src/provider/runtime/tools.ts";
import type { ProjectListing } from "../../src/service/role/resolve-role.ts";
import type { OrchestrationEvent } from "../../src/common/编排/handback.ts";
import type { RoleSessionHandle } from "../../src/pipeline/orchestration/run-role.ts";
import type { EvidenceCheckFn, EvidenceCheckInput, WriteGate } from "../../src/model/runtime.ts";

const CRITERIA = [
  "```ans-criteria",
  "schema: ans-criteria/v1",
  "flowId: focus",
  "version: 1",
  "status: final",
  "criteria:",
  "  - id: AC-28",
  "    priority: P0",
  "  - id: P4.3",
  "    priority: P1",
  "```",
].join("\n");

test("P4.1/P4.5：AcceptanceFact.priority 来自 criteria；sidecar p0:false 不降级；P0 缺 sidecar 不通过", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-acceptance-evidence-"));
  try {
    const parsed = parseCriteriaText(CRITERIA, { flowId: "focus" });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const fact = deriveAcceptanceFact(parsed.doc, { acId: "AC-28", artifact: "tests/evidence/a.txt" });
    assert.equal("ok" in fact, false);
    if ("ok" in fact) return;
    assert.equal(fact.priority, "P0");
    assert.equal(fact.unverified, true);
    const artifact = "tests/evidence/a.txt";
    await fs.mkdir(path.dirname(path.join(root, artifact)), { recursive: true });
    await fs.writeFile(path.join(root, artifact), "共 3 行\npass: 1\nfail: 0\n", "utf8");
    const p0NoMeta = await checkEvidence({ projectRoot: root, acId: "AC-28", criteria: parsed.doc, artifact });
    assert.equal(p0NoMeta.ok, false);
    assert.equal(p0NoMeta.rejection?.code, "evidence-mismatch");
    const actual = await readArtifact(root, artifact);
    await fs.writeFile(path.join(root, `${artifact}.meta.json`), JSON.stringify({
      schema: "evidence-meta/v1", artifact, sha256: actual.sha256, bytes: actual.bytes, lines: actual.lines,
      generatedAt: new Date(Date.now() + 2000).toISOString(), metrics: { pass: 1, fail: 0 }, acIds: ["AC-28"], p0: false,
    }), "utf8");
    const p0 = await checkEvidence({ projectRoot: root, acId: "AC-28", criteria: parsed.doc, artifact });
    assert.equal(p0.ok, true, p0.rejection?.missing.join("；") ?? "");
    assert.equal(p0.priority, "P0");
    assert.equal(p0.p0Ignored, true);
    const p1Artifact = "tests/evidence/b.txt";
    await fs.writeFile(path.join(root, p1Artifact), "共 1 行\n", "utf8");
    const p1 = await checkEvidence({ projectRoot: root, acId: "P4.3", criteria: parsed.doc, artifact: p1Artifact });
    assert.equal(p1.ok, true);
    assert.equal(p1.priority, "P1");
    assert.equal(p1.unverified, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  }
});

test("P4.4：criteriaRef 显式 path+sha+version；无 ref 不取 latest", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-acceptance-criteria-"));
  try {
    const rel = "docs/acceptance/focus-criteria-v1.md";
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), CRITERIA, "utf8");
    const sha = createHash("sha256").update(await fs.readFile(path.join(root, rel))).digest("hex");
    const unresolved = await loadCriteria(root, "focus", undefined);
    assert.equal(unresolved.ok, false);
    if (!unresolved.ok) assert.equal(unresolved.code, "criteria-version-unresolved");
    const loaded = await loadCriteria(root, "focus", { path: rel, sha256: sha, version: 1 });
    assert.equal(loaded.ok, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  }
});

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

const SESSION_ROSTER_TEXT = [
  "---",
  "schema: project-roster/v3",
  "flowId: focus",
  "version: 1",
  "envBootstrapOmittedReason: 最小夹具省略装配/入口角色",
  "intent: docs/product/focus-intent-v1.md",
  "proposal: docs/proposals/focus-proposal-v1.md",
  "architecture: docs/contracts/focus-architecture-v1.md",
  "roles:",
  "  - id: implementer",
  "    displayName: 实现者",
  "    purpose: 实现",
  "    capability: TS",
  "    modules: [impl-core]",
  "  - id: qa",
  "    displayName: 测试",
  "    purpose: 核对",
  "    capability: 测试",
  "    modules: [qa-suite]",
  "modules:",
  "  - id: impl-core",
  "    name: 实现",
  "    purpose: 实现",
  "    path: src/",
  "    category: core",
  "    publicContract: src/index.ts",
  "    architectureSource: docs/contracts/focus-architecture-v1.md",
  "  - id: qa-suite",
  "    name: 测试",
  "    purpose: 测试",
  "    path: tests/",
  "    category: core",
  "    publicContract: tests/",
  "    architectureSource: docs/contracts/focus-architecture-v1.md",
  "---",
  "# 名单",
  "## 人员+模块拓扑图",
  "```topology",
  "schema: project-topology/v2",
  "modules:",
  "  - id: impl-core",
  "    path: src/",
  "    roleId: implementer",
  "  - id: qa-suite",
  "    path: tests/",
  "    roleId: qa",
  "roles:",
  "  - id: implementer",
  "    modules: [impl-core]",
  "  - id: qa",
  "    modules: [qa-suite]",
  "management: [convener, implementer, qa]",
  "```",
].join("\n");

function sessionListing(root: string): ProjectListing {
  const builtIn = (roleId: string, fn: NonNullable<ProjectListing["roles"][number]["governanceFunction"]>): ProjectListing["roles"][number] => ({
    roleId, cardPath: "", boundaryPath: "", cardText: roleId,
    boundary: { entries: [], boundarySource: `<built-in:${roleId}>`, acceptance: { accepted: false, source: "" } },
    builtIn: true, governanceFunction: fn,
  });
  const worker = (roleId: string, dir: string): ProjectListing["roles"][number] => ({
    roleId, cardPath: `角色卡/${roleId}/role-card.md`, boundaryPath: `角色卡/${roleId}/boundary.yaml`, cardText: roleId,
    boundary: { entries: [{ root: "project", path: dir, kind: "directory", purpose: "p" }], boundarySource: `角色卡/${roleId}/boundary.yaml`, acceptance: { accepted: false, source: "" } },
  });
  return {
    projectRoot: root,
    roles: [builtIn("chief", "chief"), builtIn("verifier", "verification"), worker("implementer", "src/"), worker("qa", "tests/")],
    warnings: [], hasRoles: true, primaryRoleId: "chief", governanceModel: "trio",
  };
}

async function writeSessionProject(root: string): Promise<{ ref: { path: string; sha256: string; version: number }; otherRef: { path: string; sha256: string; version: number } }> {
  const write = async (rel: string, text: string): Promise<void> => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), text, "utf8");
  };
  await write("docs/product/focus-intent-v1.md", "# 产品意图\n\n目标：番茄钟。\n");
  await write("docs/proposals/focus-proposal-v1.md", "---\nschema: project-proposal/v2\nflowId: focus\nversion: 1\nintent: docs/product/focus-intent-v1.md\n---\n# 提案\n");
  await write("docs/proposals/focus-roster-v1.md", SESSION_ROSTER_TEXT);
  const parsed = parseProjectRoster(SESSION_ROSTER_TEXT);
  if (!parsed.ok) throw new Error(parsed.reason);
  await write("docs/proposals/focus-modules-v1.md", ["---", "schema: project-modules/v2", "flowId: focus", "version: 1", `modules: ${JSON.stringify(parsed.roster.modules)}`, "---", "# 模块清单"].join("\n"));
  await write("docs/contracts/focus-architecture-v1.md", "# 架构\n\nproposal: docs/proposals/focus-proposal-v1.md\n");
  await write("角色卡/qa/role-card.md", "# 测试\n");
  await write("角色卡/qa/boundary.yaml", "role: qa\nentries: []\n");
  await write("角色卡/implementer/role-card.md", "# 实现者\n");
  await write("角色卡/implementer/boundary.yaml", "role: implementer\nentries: []\n");
  await write("docs/acceptance/focus-criteria-v1.md", CRITERIA);
  await write("docs/acceptance/other-criteria-v1.md", CRITERIA.replace("flowId: focus", "flowId: other"));
  await recordVersionedDocBaselines({ projectRoot: root, recordedBy: "app:test" });
  await ensureDraftRun(root, "focus");
  const artifact = "tests/evidence/a.txt";
  await write(artifact, "共 3 行\npass: 2\nfail: 0\n");
  const actual = await readArtifact(root, artifact);
  await write(`${artifact}.meta.json`, JSON.stringify({
    schema: "evidence-meta/v1", artifact, sha256: actual.sha256, bytes: actual.bytes, lines: actual.lines,
    generatedAt: new Date(Date.now() + 5000).toISOString(), metrics: { pass: 2, fail: 0 }, acIds: ["AC-28"], p0: false,
  }));
  const second = "tests/evidence/b.txt";
  await write(second, "共 1 行\n");
  const actualSecond = await readArtifact(root, second);
  await write("tests/evidence/collection.meta.json", JSON.stringify({
    schema: "evidence-meta/v1",
    collection: [
      { artifact, sha256: actual.sha256, bytes: actual.bytes, lines: actual.lines, metrics: { pass: 2, fail: 0 }, acIds: ["AC-28"] },
      { artifact: second, sha256: actualSecond.sha256, bytes: actualSecond.bytes, lines: actualSecond.lines, acIds: ["AC-28"] },
    ],
    acIds: ["AC-28"],
    generatedAt: new Date(Date.now() + 5000).toISOString(),
  }));
  await write("other-role/evidence.txt", "共 1 行\n");
  const sha = (rel: string) => fs.readFile(path.join(root, rel)).then((bytes) => createHash("sha256").update(bytes).digest("hex"));
  return {
    ref: { path: "docs/acceptance/focus-criteria-v1.md", sha256: await sha("docs/acceptance/focus-criteria-v1.md"), version: 1 },
    otherRef: { path: "docs/acceptance/other-criteria-v1.md", sha256: await sha("docs/acceptance/other-criteria-v1.md"), version: 1 },
  };
}

function sessionHarness(root: string) {
  const evidenceChecks: Record<string, EvidenceCheckFn | undefined> = {};
  const mgr = new SessionManager({
    openRoleSession: async (input) => {
      evidenceChecks[input.roleId] = (input as { evidenceCheck?: EvidenceCheckFn }).evidenceCheck;
      const handle: RoleSessionHandle = {
        async send() {},
        events() {
          return {
            [Symbol.asyncIterator]() {
              return {
                async next(): Promise<IteratorResult<OrchestrationEvent>> {
                  return { value: undefined as unknown as OrchestrationEvent, done: true };
                },
              };
            },
          };
        },
        async dispose() {},
      };
      return handle;
    },
    createPiAdapterFactory: () => { throw new Error("no pi"); },
    createDemoAdapter: () => { throw new Error("no demo"); },
    buildProjectConfig,
    getListing: (r) => (r === root ? sessionListing(root) : undefined),
    emitEvent: () => {},
    customerInput: async () => ({ outcome: "declined", operatorId: "test" }),
  });
  return { mgr, evidenceChecks };
}

test("P4.4/F1–F3/F5：真实会话 evidence_check——collection 路由、角色范围、路径、flow 绑定", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-session-evidence-"));
  const outside = path.join(os.tmpdir(), `${path.basename(root)}-outside.meta.json`);
  const h = sessionHarness(root);
  try {
    const { ref, otherRef } = await writeSessionProject(root);
    await fs.writeFile(outside, JSON.stringify({ schema: "evidence-meta/v1", artifact: "tests/evidence/a.txt" }), "utf8");
    await h.mgr.open({ projectRoot: root, roleId: "qa", runtime: "demo" });
    await tick(30);
    const check = h.evidenceChecks.qa;
    assert.ok(check, "真实会话必须注入 evidenceCheck");
    if (!check) return;
    const call = async (input: EvidenceCheckInput): Promise<Record<string, unknown>> => {
      const text = await check(input);
      assert.equal(typeof text, "string");
      return JSON.parse(text as string) as Record<string, unknown>;
    };

    // F1：collection sidecar 经会话数据源（checkEvidence→checkEvidenceCollection）真实通过。
    const collection = await call({ artifact: "tests/evidence/a.txt", metaPath: "tests/evidence/collection.meta.json", acId: "AC-28", criteriaRef: ref });
    assert.equal(collection["ok"], true, JSON.stringify(collection));
    assert.equal(collection["valid"], true);
    assert.equal(collection["code"], undefined);
    // 单文件同源通过。
    const single = await call({ artifact: "tests/evidence/a.txt", acId: "AC-28", criteriaRef: ref });
    assert.equal(single["ok"], true, JSON.stringify(single));

    // F2：跨角色 artifact 被真实会话拒绝（qa 的模块范围＝tests/）。
    const foreign = await call({ artifact: "other-role/evidence.txt", acId: "AC-28", criteriaRef: ref });
    assert.equal(foreign["ok"], false);
    assert.equal(foreign["code"], "evidence-scope-denied");
    // F3：metaPath 越界/绝对路径在真实会话被拒。
    for (const metaPath of ["../" + path.basename(outside), outside, ".ans/state.json", ".env"]) {
      const traversal = await call({ artifact: "tests/evidence/a.txt", metaPath, acId: "AC-28", criteriaRef: ref });
      assert.equal(traversal["ok"], false, metaPath);
      assert.equal(traversal["code"], "evidence-path-invalid", metaPath);
    }
    // F5②：跨 flow criteriaRef 被当前 draft run（focus）拒绝。
    const crossFlow = await call({ artifact: "tests/evidence/a.txt", acId: "AC-28", criteriaRef: otherRef });
    assert.equal(crossFlow["ok"], false, JSON.stringify(crossFlow));
    assert.equal(crossFlow["code"], "criteria-ref-mismatch");

    // 工具层复用同一会话数据源：role 参数与路径也在工具层被拒，collection 仍通过。
    const gate = { allowed: true } as unknown as WriteGate;
    const tool = buildGovernedTools(gate, { roleId: "qa", evidenceCheck: check }).find((item) => item.name === "evidence_check");
    assert.ok(tool);
    if (!tool) return;
    const toolForeign = await tool.handler({ args: { artifact: "tests/evidence/a.txt", roleId: "other-role", acId: "AC-28", criteriaRef: ref } } as never);
    assert.equal(toolForeign.ok, false);
    if (!toolForeign.ok) assert.match(toolForeign.message, /evidence-scope-denied/);
    const toolCollection = await tool.handler({ args: { artifact: "tests/evidence/a.txt", metaPath: "tests/evidence/collection.meta.json", acId: "AC-28", criteriaRef: ref } } as never);
    assert.equal(toolCollection.ok, true);
    if (toolCollection.ok) {
      const parsedTool = JSON.parse(toolCollection.message) as Record<string, unknown>;
      assert.equal(parsedTool["ok"], true, toolCollection.message);
      assert.equal(parsedTool["valid"], true);
    }
  } finally {
    await h.mgr.stop(null);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
    await fs.rm(outside, { force: true });
  }
});

import { execFileSync } from "node:child_process";
import { createDirectFilePort, directFileDeliveryDigest } from "../../app/desktop/direct-delivery-files.ts";
import { DesktopDirectDelivery, directDeliveryWorkspace } from "../../app/desktop/direct-delivery.ts";
import { storeTimeout, timeoutRecord } from "../../app/desktop/direct-delivery-recovery.ts";
import type { ExternalAiDecisionCall, ExternalAiSelection } from "../../app/desktop/external-ai-access.ts";
import { createExternalAiLaunchEndpoint } from "../../app/desktop/external-ai-access.ts";
import { SharedContracts } from "../../app/desktop/shared-contract.ts";
import { configureDiagnostics, createDiagnosticLogger, disposeDiagnostics, flushDiagnostics } from "../../src/common/shared/diagnostics.ts";
import type { DirectRoleInput } from "../../app/desktop/direct-delivery-roles.ts";
import { DirectDeliveryService, criterionFingerprints, settlePlanningContract } from "../../src/pipeline/orchestration/direct-delivery.ts";
import { candidateProofs as sessionChecks, sessionVerificationReport, verificationFormat, reusableVerificationRows }
  from "../../src/pipeline/orchestration/direct-delivery.ts";
import type { DirectExecutionProgress, DirectReviewProgress, DirectSessionSubmission } from "../../src/model/direct-delivery.ts";
import { createDirectDeliveryLedger } from "../../src/provider/direct-delivery/public.ts";
import { enqueue, reviewProgressValid, workerEvidence, workerReport } from "../../src/service/direct-delivery/public.ts";
import * as revisions from "../../app/desktop/direct-delivery-change.ts";
import { repairChoices } from "../../app/desktop/direct-delivery-repair.ts";
import { completeChangeApply, verificationReport } from "../../src/pipeline/orchestration/direct-delivery.ts";
import * as verification from "../../app/desktop/direct-delivery-verification.ts";
import { deliveryVerificationDigest, deriveExecutionContract, receiptDigest, reusableChangeJobIds } from "../../src/pipeline/orchestration/direct-delivery.ts";
import type { DirectDelivery, DirectJob, DirectSelfTest } from "../../src/model/direct-delivery.ts";
import type { DurableExecutionContract, DurableResult } from "../../src/model/durable-workflow.ts";

const helm = { id: "work-item-helm", roleId: "helm-owner", dependsOn: [], paths: ["index.html", "helm.css", "helm.js", "test/helm.test.js"] };
const compact = { id: "compact-view", roleId: "compact-owner", dependsOn: [helm.id], paths: ["play.html", "compact.css", "test/compact.test.js"] };
const frozenDigest = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const currentWork = () => true;
function verified<T>(result: DurableResult<T>): T {
  if (!result.ok) assert.fail(result.code + " " + result.message);
  return result.value;
}
function orderPlan(items: (typeof helm | typeof compact)[]): DurableExecutionContract {
  return { schemaVersion: 1, objectives: ["Inspect the source and test both entries."], outOfScope: [],
    roles: items.map(item => ({ id: item.roleId, duty: "Implement " + item.id, writePaths: item.paths })), workItems: items,
    acceptance: Array.from({ length: items.length === 1 ? 10 : 15 }, (_, index) => {
      const n = index + 1;
      const fields = { id: "AC-" + n, behavior: "Verify module behavior " + n };
      return [4, 5, 6, 11, 13].includes(n)
        ? { ...fields, stage: "A12b", capability: "module-inspection", source: "candidate-file", evidence: ["file"], paths: items.flatMap(item => item.paths) }
        : { ...fields, stage: "A11", capability: "module-shell", source: "task-command", evidence: ["command-receipt"], workItemId: n > 10 ? compact.id : helm.id };
    }) };
}

async function orderFixture(t: import("node:test").TestContext, start?: (profile: string, projectRoot: string) => string) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "ans-evidence-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = { projectRoot: path.join(root, "project"), deliveryId: "order-fixture" };
  const profile = path.join(root, "profile");
  await Promise.all([fs.mkdir(project.projectRoot), fs.mkdir(profile)]);
  if (start) project.deliveryId = start(profile, project.projectRoot);
  const port = createDirectFilePort(profile, { windowsLocalAppData: root });
  const base = verified(await port.prepareBaseline({ ...project, operationId: "base" }, currentWork));
  const contract = orderPlan([helm]);
  const order: DirectDelivery = { id: project.deliveryId, projectRoot: project.projectRoot, runtime: "claude",
    requestId: "request", identity: "fixture", inputs: [], decisions: [], jobs: [], selfTestProfile: "worker-test/v1",
    base, integrated: { snapshot: base, itemIds: [] },
    contract: { value: contract, digest: deriveExecutionContract(contract).contractSha256, decisionId: "fixture" } };
  const work = async (item: typeof helm | typeof compact, outputs: string[] = [], repeat = false, conflicting = false) => {
    const start = order.integrated!.snapshot;
    const job: DirectJob = { id: item.id + (repeat ? "-retest" : "-worker"), role: item.roleId, itemId: item.id, kind: "worker", title: item.id,
      status: "done", attempt: 1, contractDigest: order.contract!.digest, baseId: start.id, revisionId: order.revisionId };
    const binding = verified(await port.prepareWorker({ ...project, operationId: job.id, taskId: job.id,
      paths: item.paths, base: start }, currentWork));
    const cwd = binding.workspaceRoot;
    const script = item.paths.at(-1)!;
    if (!repeat) {
      await fs.mkdir(path.join(cwd, "test"), { recursive: true });
      for (const name of item.paths.slice(0, -1)) await fs.writeFile(path.join(cwd, name), JSON.stringify(name));
    }
    const commandOutput = port.commandOutputs({ ...binding, roleId: job.role }, currentWork);
    const tests: DirectSelfTest[] = [];
    for (const version of outputs.length ? [1, 2] : [1]) {
      const body = [
        "import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';",
        "for (const name of " + JSON.stringify(item.paths.slice(0, -1)) + ") assert.equal(JSON.parse(fs.readFileSync(name)), name);",
        "for (const name of " + JSON.stringify(conflicting ? [] : outputs) + ") fs.copyFileSync(name.endsWith('.test.js') ? import.meta.filename : name, path.join(process.env.ANS_COMMAND_OUTPUT_DIR, name));",
        conflicting ? "console.log('verified', process.argv[2]);" : "console.log('verified " + version + "');",
        ...(conflicting ? ["fs.writeFileSync(path.join(process.env.ANS_COMMAND_OUTPUT_DIR, 'result.txt'), process.argv[2]);"] : []),
      ].join("\n");
      if (!repeat) await fs.writeFile(path.join(cwd, script), body);
      else assert.equal(await fs.readFile(path.join(cwd, script), "utf8"), body);
      const inputs = await Promise.all([...new Set([...start.files.map(f => f.path), ...item.paths])].map(async name =>
        ({ path: name, sha256: frozenDigest(await fs.readFile(path.join(cwd, name))) })));
      const command = { roleId: job.role, toolCallId: "run-" + version, turnId: "turn-" + job.id,
        argv: ["node", script, ...(conflicting ? [String(version)] : [])], reviewedBy: "isolated-test" };
      const args = command.argv.slice(1);
      const outputRoot = await commandOutput.prepare();
      try {
        const stdout = execFileSync(process.execPath, args, { cwd, windowsHide: true, encoding: "utf8",
          env: { ANS_COMMAND_OUTPUT_DIR: outputRoot } });
        assert.match(stdout, /verified/);
        for (const input of inputs) assert.equal(frozenDigest(await fs.readFile(path.join(cwd, input.path))), input.sha256);
        const digest = frozenDigest(JSON.stringify([inputs, command, stdout]));
        const artifacts = outputs.length ? await commandOutput.collect({ ...command, entries: inputs, outputRoot, outputs,
          auditDigest: digest, transport: { cwd, argv: args } }) : undefined;
        tests.push({ ...command, cwd, inputPath: script, inputSha256: frozenDigest(body), inputs, profile: "worker-test/v1",
          outcome: { exitCode: 0 }, writeAuditPassed: true, strictAudit: { status: "passed", digest },
          process: { started: true, transport: { kind: "direct", executable: process.execPath, argv: args } },
          commandEvidence: { entries: inputs.filter(entry => entry.path === script), artifacts } });
      } finally { await commandOutput.dispose(outputRoot); }
    }
    job.tests = tests;
    const allowUnchanged = revisions.canRetestInherited(order, job, start);
    assert.equal(allowUnchanged, repeat);
    job.workerReceipt = verified(await port.settleWorker({ base: start, binding, allowUnchanged }, currentWork));
    const integration: DirectJob = { id: "integrate-" + job.id, title: item.id, role: "execution", kind: "integration",
      workerIds: [job.id], baseId: start.id, attempt: 1, status: "done", contractDigest: job.contractDigest, revisionId: order.revisionId };
    order.jobs.push(job, integration);
    order.integrated = { snapshot: verified(await port.integrate({ ...project, operationId: integration.id, base: start,
      workers: [job.workerReceipt] }, currentWork)), itemIds: [...order.integrated!.itemIds, item.id] };
    return job;
  };
  const first = await work(helm);
  const proposal = orderPlan([helm, compact]);
  order.change = { id: "change", input: { id: "note", text: "Add compact view" }, parentDigest: order.contract!.digest,
    status: "applying", jobId: "revision", proposal: { contract: proposal, digest: deriveExecutionContract(proposal).contractSha256,
      affectedItemIds: [helm.id, compact.id], requiresApproval: true, summary: "Add a compact entry" } };
  const rebuild = (operationId: string) => port.rebase({ ...project, base, operationId,
    items: revisions.replayCandidates(order, reusableChangeJobIds(order)), revision: revisions.revisionSource(order) }, currentWork);
  return { project, profile, port, order, first, work, rebuild };
}

const economy = { id: "economy-core-and-selftest", roleId: "module-owner-a", dependsOn: [], paths: ["economy.py", "test/a/test_economy.py"] };
const phase = { ...economy, id: "economy-phase-and-selftest", dependsOn: [economy.id] };

function economyPlan(merged = false): DurableExecutionContract {
  return { schemaVersion: 1, objectives: ["Check economy and phase"], outOfScope: [],
    roles: [{ id: economy.roleId, duty: "Implement economy and phase", writePaths: economy.paths }],
    workItems: merged ? [economy] : [economy, phase],
    acceptance: [3, 4, 5, 6, 7, 8, 9, 11, 12].map(n => ({
      id: "AC-" + n, behavior: "Verify result " + n, stage: "A11", capability: "module-shell", source: "task-command",
      evidence: ["command-receipt"], workItemId: merged || n < 10 ? economy.id : phase.id,
    })) };
}

async function economyFixture(t: import("node:test").TestContext, restarts = 0) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "ans-handoff-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = { projectRoot: path.join(root, "project"), deliveryId: "isolated-economy" };
  const profile = path.join(root, "profile");
  await Promise.all([fs.mkdir(project.projectRoot), fs.mkdir(profile)]);
  const port = createDirectFilePort(profile, { windowsLocalAppData: root });
  const base = verified(await port.prepareBaseline({ ...project, operationId: "base" }, currentWork));
  const contract = economyPlan(), next = economyPlan(true);
  const order: DirectDelivery = { id: project.deliveryId, projectRoot: project.projectRoot, runtime: "claude",
    requestId: "fixture", identity: "fixture", inputs: [], decisions: [], jobs: [], selfTestProfile: "worker-test/v1",
    base, integrated: { snapshot: base, itemIds: [] },
    contract: { value: contract, digest: deriveExecutionContract(contract).contractSha256, decisionId: "fixture" } };
  const [source, script] = economy.paths as [string, string];
  const python = execFileSync(process.platform === "win32" ? "python.exe" : "python3",
    ["-I", "-S", "-c", "import sys; print(sys.executable)"], { encoding: "utf8", windowsHide: true }).trim();
  const run = async (id: string, itemId: string, version?: number) => {
    const start = order.integrated!.snapshot;
    const paths = version ? economy.paths : [script];
    const binding = verified(await port.prepareWorker({ ...project, taskId: id, operationId: id, paths, base: start }, currentWork));
    const cwd = binding.workspaceRoot;
    if (version) {
      await fs.mkdir(path.dirname(path.join(cwd, script)), { recursive: true });
      await fs.writeFile(path.join(cwd, source), "def result(n): return n + " + version + "\n");
      await fs.writeFile(path.join(cwd, script), [
        "from runpy import run_path", "result = run_path('economy.py')['result']",
        "for n in [3,4,5,6,7,8,9,11,12]: assert result(n) == n + " + version, "print('passed')",
      ].join("\n"));
    }
    // Local test harness only. Audit the approved entry and all inputs before and after the real child process.
    const inventory = async () => Promise.all(economy.paths.map(async file =>
      ({ path: file, sha256: frozenDigest(await fs.readFile(path.join(cwd, file))) })));
    const inputs = await inventory();
    const args = ["-I", "-B", "-S", script];
    const argv = [python, ...args];
    const turnId = "turn-" + id, toolCallId = "shell-" + id;
    assert.ok(binding.paths.includes(script));
    const stdout = execFileSync(python, args, { cwd, windowsHide: true, encoding: "utf8" });
    assert.equal(stdout.trim(), "passed");
    assert.deepEqual(await inventory(), inputs);
    const test: DirectSelfTest = { cwd, roleId: economy.roleId, turnId, toolCallId, argv, reviewedBy: "isolated-test",
      inputPath: script, inputSha256: inputs[1]!.sha256, inputs, profile: "worker-test/v1", outcome: { exitCode: 0 },
      writeAuditPassed: true, strictAudit: { status: "passed", digest: receiptDigest([argv, cwd, turnId, toolCallId, inputs, stdout]) },
      process: { started: true, transport: { kind: "direct", executable: python, argv: args } },
      commandEvidence: { entries: [inputs[1]!] } };
    const receipt = verified(await port.settleWorker({ binding, base: start, allowUnchanged: !version,
      expectedWrites: version ? inputs.map(input => ({ path: input.path, digest: input.sha256 })) : [] }, currentWork));
    const job: DirectJob = { id, itemId, kind: "worker", role: economy.roleId, title: itemId, status: "done", attempt: 1,
      contractDigest: order.contract!.digest, baseId: start.id, binding, workerReceipt: receipt, turnId,
      revisionId: order.revisionId, evidenceOnly: !version, tests: [test], ...(!version ? { testPaths: [script] } : {}) };
    order.jobs.push(job);
    if (version) {
      const operationId = "integrate-" + id;
      const snapshot = verified(await port.integrate({ ...project, operationId, base: start, workers: [receipt] }, currentWork));
      order.jobs.push({ id: operationId, kind: "integration", role: "execution", status: "done", attempt: 1, title: itemId,
        baseId: start.id, contractDigest: job.contractDigest, workerIds: [id], revisionId: job.revisionId });
      order.integrated = { snapshot, itemIds: [...order.integrated!.itemIds, itemId] };
    }
    return job;
  };
  for (let n = 0; n < restarts; n++) {
    await run("old-" + n, economy.id, 3 + n);
    // An interrupted integration is closed as done by completeChangeApply,
    // while the only archived candidate remains the initial baseline.
    order.jobs.at(-1)!.status = "queued";
    order.integrated = { snapshot: base, itemIds: [] };
    const proposal = { ...contract, objectives: ["Restart revision " + n] };
    const decisionId = "approval-" + n;
    order.decisions.push({ id: decisionId, actor: "customer", option: "approve-change", at: new Date().toISOString() });
    order.change = { id: "restart-" + n, jobId: "apply-" + n, decisionId, status: "applying",
      parentDigest: order.contract!.digest, input: { id: "request-" + n, text: "Rebuild both items" },
      proposal: { contract: proposal, digest: deriveExecutionContract(proposal).contractSha256, requiresApproval: true,
        affectedItemIds: [economy.id, phase.id], summary: "Rebuild both items" } };
    completeChangeApply(order, { id: order.change.jobId, kind: "baseline", role: "execution", status: "done",
      title: "Rebuild", changeId: order.change.id, attempt: 1 }, { base, snapshot: base, itemIds: [], sourceJobIds: [] });
  }
  const first = await run("core", economy.id, 1);
  const second = await run("phase", phase.id, 2);
  const snapshot = order.integrated!.snapshot;
  const read = (candidate = snapshot) => port.readCandidate({ ...project, snapshot: candidate, paths: economy.paths, evidence: "verification" });
  const checked = verified(await read());
  const proofs = (files = checked) => verification.candidateProofs(order, snapshot, files, "verified-file-port-readback");
  const retest = () => run("core-repeat", economy.id);
  const revise = () => {
    order.change = { id: "merge", parentDigest: order.contract!.digest, jobId: "apply", status: "applying",
      input: { id: "note", text: "Combine economy items" },
      proposal: { contract: next, digest: deriveExecutionContract(next).contractSha256, affectedItemIds: [economy.id, phase.id],
        requiresApproval: true, summary: "Combine economy items" } };
    return revisions.revisionSource(order);
  };
  const rebuild = (operationId: string, revision = revise()) => port.rebase({ ...project, base, operationId, revision,
    items: revisions.replayCandidates(order, reusableChangeJobIds(order)) }, currentWork);
  return { order, first, second, snapshot, read, checked, proofs, retest, revise, rebuild, script, project, port, profile };
}

test("WO-B-H1 three generations restart from the archived baseline, then continue in dependency order", async t => {
  const { order, snapshot, rebuild, revise, read, checked } = await economyFixture(t, 2);
  const revision = revise();
  assert.deepEqual(revision.sources.map(source => source.version), [0, 1, 2, 2]);
  const result = verified(await rebuild("three-generations", revision));
  assert.deepEqual(result.snapshot.files, snapshot.files);
  assert.deepEqual(result.itemIds, []);
  assert.deepEqual(result.taskIds, []);
  for (const fault of ["approval", "retained", "archive", "history", "generation", "binding", "integration", "affected"] as const) {
    const copy = structuredClone(order);
    if (fault === "approval") copy.decisions.shift();
    if (fault === "retained") copy.changeHistory![0]!.retainedItemIds = [economy.id];
    if (fault === "archive") copy.superseded![0]!.candidateId = snapshot.id;
    if (fault === "history") copy.changeHistory!.shift();
    if (fault === "generation") copy.jobs[2]!.revisionId = copy.revisionId;
    if (fault === "binding") copy.jobs[0]!.workerReceipt!.binding.baseId = snapshot.id;
    if (fault === "integration") copy.jobs[1]!.baseId = snapshot.id;
    if (fault === "affected") copy.changeHistory![0]!.proposal!.affectedItemIds = [phase.id];
    await assert.rejects(async () => verified(await rebuild("reject-" + fault, revisions.revisionSource(copy))), fault);
  }
  for (const fault of ["archived-receipt", "same-generation", "digest", "dependency"] as const) {
    const copy = structuredClone(revision);
    if (fault === "archived-receipt") copy.sources[0]!.receipt.id = "invalid";
    if (fault === "same-generation") copy.sources[0]!.version = 1;
    if (fault === "digest") copy.sources[3]!.receipt.changes[0]!.before = null;
    if (fault === "dependency") copy.previous = { ...copy.previous, workItems: [economy, { ...phase, dependsOn: [] }] };
    assert.equal((await rebuild("reject-" + fault, copy)).ok, false, fault);
  }
  assert.deepEqual(verified(await read()), checked);
});

test("WO-B-H1 ordered shared files survive approved merge without inheriting completion", async t => {
  const { order, first, second, snapshot, rebuild, revise, read } = await economyFixture(t);
  const revision = revise();
  const result = await rebuild("merge", revision);
  t.diagnostic(JSON.stringify({ previous: revision.previous.workItems, next: revision.next.workItems, roles: revision.previous.roles,
    before: snapshot, receipts: [first.workerReceipt, second.workerReceipt], result }));
  const carried = verified(result);
  assert.deepEqual(carried.snapshot.files, snapshot.files);
  assert.deepEqual(carried.itemIds, []);
  assert.deepEqual(carried.taskIds, []);
  assert.equal(carried.completedSnapshot?.id, order.base!.id);
  const files = verified(await read(carried.snapshot));
  assert.deepEqual(files.map(({ path, text }) => [path, frozenDigest(text!)]), snapshot.files.map(file => [file.path, file.sha256]));
  const change = order.change!;
  change.decisionId = "local-approval";
  order.decisions.push({ id: change.decisionId, actor: "customer", option: "approve-change", at: new Date().toISOString() });
  completeChangeApply(order, { id: change.jobId, kind: "integration", role: "execution", status: "done",
    title: "Apply merge", changeId: change.id, attempt: 1 }, { base: order.base!, snapshot: carried.completedSnapshot!,
    sourceJobIds: carried.taskIds, itemIds: carried.itemIds });
  order.integrated!.snapshot = carried.snapshot;
  assert.deepEqual(order.integrated!.itemIds, []);
  assert.ok(verification.candidateProofs(order, carried.snapshot, files).every(row => row.missing.length && !row.proofs.length));
  // A further revision must retain the previous phase author's original identity after the merge.
  const history = revise();
  assert.deepEqual(history.sources.map(source => source.itemId), [economy.id, phase.id]);
  const again = await rebuild("subsequent", history);
  t.diagnostic(JSON.stringify({ afterMerge: history.previous.workItems, authors: history.sources.map(x => x.itemId), again }));
  assert.deepEqual(verified(again).snapshot.files, carried.snapshot.files);
  order.superseded![0]!.contract.digest = frozenDigest("archived contract mismatch");
  assert.throws(revise);
});

test("WO-B-H2 unordered, foreign and tampered sources fail without changing the snapshot, revoked files stay excluded", async t => {
  const { snapshot, read, checked, revise, rebuild, project, profile } = await economyFixture(t);
  const original = revise();
  const before = structuredClone(snapshot);
  for (const fault of ["order", "dependency", "owner", "receipt", "invented-item", "scope"] as const) {
    const revision = structuredClone(original);
    const [first, second] = revision.sources;
    if (fault === "order") revision.sources.reverse();
    if (fault === "dependency") revision.previous = { ...revision.previous, workItems: [economy, { ...phase, dependsOn: [] }] };
    if (fault === "owner") revision.next = { ...revision.next, workItems: [{ ...economy, roleId: "other" }],
      roles: [{ ...revision.next.roles[0]!, id: "other" }] };
    if (fault === "receipt") first!.receipt.id = "invalid";
    if (fault === "invented-item") second!.itemId = "unapproved";
    if (fault === "scope") first!.receipt.binding.paths = [economy.paths[1]!];
    const result = await rebuild("reject-" + fault, revision);
    t.diagnostic(JSON.stringify({ fault, result, before: before.id, after: snapshot.id }));
    assert.equal(result.ok, false, fault);
    assert.deepEqual(snapshot, before);
    assert.deepEqual(verified(await read()), checked);
  }
  const reduced = { ...economy, paths: [economy.paths[1]!] };
  const next = { ...original.next, workItems: [reduced], roles: [{ ...original.next.roles[0]!, writePaths: reduced.paths }] };
  const narrow = verified(await rebuild("narrow", { ...original, next }));
  t.diagnostic(JSON.stringify({ narrow }));
  assert.deepEqual(narrow.excludedPaths, ["economy.py"]);
  assert.deepEqual(narrow.snapshot.files, snapshot.files.filter(file => reduced.paths.includes(file.path)));
  const old = original.sources[0]!.receipt.changes.find(change => change.path === "economy.py")!;
  const store = frozenDigest(JSON.stringify([project.projectRoot, project.deliveryId])).slice(0, 24);
  await fs.writeFile(path.join(profile, "direct-files", store, "blobs", old.after!), "unexpected");
  const tampered = await rebuild("tampered-history");
  t.diagnostic(JSON.stringify({ tampered, old, before: before.id, after: snapshot.id }));
  assert.ok(!tampered.ok && tampered.code === "delivery-blob-drift");
  assert.deepEqual(verified(await read()), checked);
});

test("WO-B-H3 only the original item's current execution supplies AC-3 through AC-9 in either order", async t => {
  const { order, second, snapshot, proofs, retest, script } = await economyFixture(t);
  const job = await retest();
  assert.deepEqual(job.workerReceipt!.changes, []);
  const history = structuredClone(order.jobs);
  const checks = proofs();
  t.diagnostic(JSON.stringify({ candidate: snapshot, tests: order.jobs.filter(job => job.tests).map(job =>
    ({ item: job.itemId, binding: job.workerReceipt!.binding, tests: job.tests })), checks }));
  assert.deepEqual(order.jobs, history);
  assert.equal(checks.length, 9);
  for (const check of checks) {
    const source = ["AC-11", "AC-12"].includes(check.criterionId) ? second : job;
    const test = source.tests![0]!;
    assert.deepEqual(check.proofs.map(proof => proof.id), [
      receiptDigest([snapshot.id, check.criterionId, source.id, test.turnId, test.toolCallId, script])]);
    assert.deepEqual(check.missing, []);
    assert.deepEqual(check.retestPaths, []);
  }
  order.jobs.reverse();
  assert.deepEqual(proofs(), checks);
});

test("WO-B-H4 the other item's receipt, stale or unaudited commands and missing readback cannot supply evidence", async t => {
  const { order, first, second, proofs, checked, retest, script } = await economyFixture(t);
  const missing = (reason: string, rows = proofs()) => {
    t.diagnostic(JSON.stringify({ reason, core: rows[0] }));
    assert.ok(rows.slice(0, 7).every(row => !row.proofs.length && row.missing.length), reason);
  };
  missing("no current execution");
  const job = await retest();
  const original = structuredClone(job);
  for (const fault of ["other-order", "entry", "input", "failed", "audit", "script", "turn", "approval", "role", "workspace"] as const) {
    const run = job.tests![0]!;
    if (fault === "other-order") job.workerReceipt!.binding.deliveryId = "foreign";
    if (fault === "entry") run.inputPath = "other.py";
    if (fault === "input") run.inputs = run.inputs!.slice(1);
    if (fault === "failed") job.tests = [{ ...run, outcome: { exitCode: 1 } }];
    if (fault === "audit") job.tests = [{ ...run, strictAudit: undefined }];
    if (fault === "script") run.inputSha256 = first.tests![0]!.inputSha256;
    if (fault === "turn") job.turnId = "different";
    if (fault === "approval") job.tests = [{ ...run, reviewedBy: "" }];
    if (fault === "role") job.tests = [{ ...run, roleId: "other" }];
    if (fault === "workspace") job.tests = [{ ...run, cwd: path.dirname(run.cwd) }];
    missing(fault);
    Object.assign(job, structuredClone(original));
  }
  missing("missing script", proofs(checked.filter(file => file.path !== script)));
  missing("altered readback", proofs(checked.map(file => file.path === script ? { ...file, sha256: frozenDigest("wrong") } : file)));
  const author = structuredClone(second);
  const integration = order.jobs.find(row => row.workerIds?.includes(second.id))!;
  integration.status = "attention";
  missing("author not integrated");
  integration.status = "done";
  for (const fault of ["source-order", "source-project", "source-role", "source-scope", "source-digest"] as const) {
    const receipt = second.workerReceipt!;
    if (fault === "source-order") receipt.binding.deliveryId = "foreign";
    if (fault === "source-project") receipt.binding.projectRoot = path.dirname(order.projectRoot);
    if (fault === "source-role") second.role = "another";
    if (fault === "source-scope") receipt.binding.paths = ["economy.py"];
    if (fault === "source-digest") receipt.changes.find(change => change.path === script)!.after = frozenDigest("wrong");
    missing(fault);
    Object.assign(second, structuredClone(author));
  }
  assert.ok(proofs().every(row => row.proofs.length && !row.missing.length));
});

test("WO-B-H5 missing execution targets a read-only retest on the bound item, missing assertions require writing", async t => {
  const { order, proofs, retest, script, snapshot } = await economyFixture(t);
  const report = (status: "pass" | "missing") => {
    const checks = proofs();
    order.verification = verificationReport(JSON.stringify({ candidate: snapshot.id, summary: "Check script and receipt",
      rows: checks.map(check => ({ id: check.criterionId, status, detail: status === "pass" ? "Reviewed assertions" : "Missing assertions" })) }),
      snapshot.id, checks);
  };
  const targets = (label: string) => {
    const findings = repairChoices(order).fresh;
    t.diagnostic(JSON.stringify({ label, findings: findings.map(row => [row.id, row.targets]) }));
    return findings.flatMap(row => row.targets);
  };
  report("pass");
  const missing = targets("execution");
  assert.equal(missing.length, 7);
  assert.ok(missing.every(target => target.itemId === economy.id && target.mode === "self-test"
    && target.paths.length === 1 && target.paths[0] === script));
  for (const row of order.verification!.rows) if (row.status === "missing") row.retestPaths = ["outside.py"];
  assert.deepEqual(targets("outside scope"), []);
  // A reviewer can still require assertions even though the phase command succeeded.
  report("missing");
  const phaseTargets = targets("phase assertions").filter(target => target.itemId === phase.id);
  assert.equal(phaseTargets.length, 2);
  assert.ok(phaseTargets.every(target => target.mode === "test-write"));
  await retest();
  report("missing");
  const write = targets("assertions");
  report("pass");
  const current = targets("valid execution");
  assert.equal(write.length, 9);
  assert.ok(write.slice(0, 7).every(target => target.itemId === economy.id && target.mode === "test-write"));
  assert.deepEqual(current, []);
});

test("WO-B-H2/H5 a deleted script stays deleted and must be rewritten within the bound item", async t => {
  const { order, snapshot, port, project, script, rebuild, read } = await economyFixture(t);
  const id = "remove-script";
  const binding = verified(await port.prepareWorker({ ...project, base: snapshot, paths: [script], taskId: id, operationId: id }, currentWork));
  await fs.unlink(path.join(binding.workspaceRoot, script));
  const receipt = verified(await port.settleWorker({ binding, base: snapshot }, currentWork));
  const current = verified(await port.integrate({ ...project, operationId: "remove", base: snapshot, workers: [receipt] }, currentWork));
  order.jobs.push({ id, kind: "worker", role: phase.roleId, itemId: phase.id, status: "done", title: id, attempt: 1,
    baseId: snapshot.id, workerReceipt: receipt, contractDigest: order.contract!.digest },
    { id: "remove", kind: "integration", title: id, role: "execution", workerIds: [id], status: "done", attempt: 1 });
  order.integrated!.snapshot = current;
  const carried = verified(await rebuild("after-delete"));
  assert.deepEqual(carried.snapshot.files, current.files);
  assert.ok(!verified(await read(carried.snapshot)).some(file => file.path === script));
  order.verification = { candidate: current.id, summary: "No script", rows: [
    { id: "AC-3", status: "missing", detail: "Missing script" }] };
  const targets = repairChoices(order).fresh.flatMap(row => row.targets);
  t.diagnostic(JSON.stringify({ deleted: receipt.changes, rebuilt: carried.snapshot, targets }));
  assert.equal(targets.length, 1);
  assert.equal(targets[0]!.itemId, economy.id);
  assert.equal(targets[0]!.mode, "test-write");
  assert.deepEqual(targets[0]!.paths, economy.paths);
});

import { bindJointTest, jointDeclarations, jointProofSources } from "../../app/desktop/direct-delivery-joint-proof.ts";
import type { DirectJointSource } from "../../src/model/direct-delivery.ts";

const externalPrice = { path: "price.cjs", projectId: "launch-" + "Q".repeat(43), taskId: "direct-818ceefb-eb47-482f-8b77-a16dd980c032" };
const jointRule = { criterionId: "AC-3", workItemId: economy.id, entry: economy.paths[1]!, modules: [{ path: "economy.py" }] };
const objective = (row: unknown) => "joint/v1 " + JSON.stringify(row);

test("J1 only explicit, complete and approved joint declarations survive planning", () => {
  const old = economyPlan();
  const parse = (...objectives: string[]) => jointDeclarations({ ...old, objectives });
  assert.deepEqual(jointDeclarations(old), []);
  assert.deepEqual(parse("Read data: " + objective(jointRule)), []);
  const bound = { ...old, objectives: [objective(jointRule)] };
  assert.deepEqual(jointDeclarations(bound, old), [jointRule]);
  assert.notEqual(deriveExecutionContract(bound).contractSha256, deriveExecutionContract(old).contractSha256);
  assert.throws(() => jointDeclarations(old, bound), /joint/);
  assert.throws(() => parse(objective(jointRule), objective(jointRule)), /joint/);
  const remote = { ...jointRule, modules: [externalPrice] };
  assert.deepEqual(parse(objective(remote)), [remote]);
  for (const row of [
    { ...jointRule, entry: "../test.py" }, { ...jointRule, entry: "unapproved.py" },
    { ...jointRule, criterionId: "AC-11" }, { ...jointRule, workItemId: phase.id },
    { ...jointRule, command: "node" }, { ...jointRule, modules: [] },
    { ...jointRule, modules: [{ path: "a.py" }, { path: "A.py" }] },
    { ...jointRule, modules: [{ path: jointRule.entry }] },
    { ...jointRule, modules: [{ ...externalPrice, target: "local.py" }] },
    { ...jointRule, modules: [{ ...externalPrice, path: "economy.py" }] },
    { ...jointRule, modules: [{ ...externalPrice, taskId: undefined }] },
    { ...jointRule, modules: [{ path: ".ans/private" }] },
  ]) assert.throws(() => parse(objective(row)), /joint/);
  for (const text of [objective(jointRule).replace("v1", "v2"), "joint/v1 {}", "joint/v1 " + "x".repeat(2048),
    objective(jointRule).replace('{"path"', '{"p\\u0061th":"a.py","path"'),
    objective(jointRule).replace('{"criterionId"', '{"criterionId":"AC-3","criterionId"')])
    assert.throws(() => parse(text), /joint/);
});

async function jointFixture(t: import("node:test").TestContext, language: "python" | "node", substitute = false,
  limit?: "file-limit" | "request-limit" | "ordinary") {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "ans-joint-proof-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = { projectRoot: path.join(root, "project"), deliveryId: "isolated-integration" };
  const profile = path.join(root, "profile");
  await Promise.all([fs.mkdir(project.projectRoot), fs.mkdir(profile)]);
  const port = createDirectFilePort(profile, { windowsLocalAppData: root });
  const base = verified(await port.prepareBaseline({ ...project, operationId: "initial" }, currentWork));
  const js = language === "node";
  const external = js && limit !== "ordinary";
  const entry = js ? "verify.cjs" : "verify.py";
  const name = js ? externalPrice.path : "price.py";
  const module = js ? "exports.price = n => n * 3;\n" : "def price(n): return n * 3\n";
  const script = (limit === "file-limit" ? "//" + "冻结".repeat(12000) + "\n" : "") + (js ? [
    "const assert = require('node:assert/strict');",
    "const {price} = require('./price.cjs');",
    "const args = [4];",
    substitute ? "const result = 12;" : "const result = price(...args);",
    "const state = {balance: 30 - result};",
    ...(limit === "ordinary" ? ["if (state.balance === 18) { /* dispatch */ }", "// assert real()", "const hint = 'assert fiction()';"] : []),
    "assert.equal(state.balance, 18);",
    "console.log(JSON.stringify({file: require.resolve('./price.cjs'), args, result, state}));",
  ].join("\n") : [
    "from runpy import run_path", "from pathlib import Path", "import json",
    "module = run_path('price.py')", "args = [4]", "result = module['price'](*args)",
    "state = {'balance': 30 - result}",
    ...(limit === "ordinary" ? ["if state['balance'] == 18: pass", "# assert real()", "hint = 'assert fiction()'"] : []),
    "assert state['balance'] == 18",
    "print(json.dumps(dict(file=str(Path(module['__file__']).resolve()), args=args, result=result, state=state)))",
  ].join("\n"));
  const fillers = limit === "request-limit" ? ["a.js", "b.js", "c.js", "d.js"] : limit === "ordinary" ? ["other.test.js"] : [];
  const paths = [...(external ? [entry] : [entry, name]), ...fillers];
  const item = { id: "integrate", roleId: "integration-owner", dependsOn: [], paths };
  const declaration = { criterionId: "AC-1", workItemId: item.id, entry, modules: [external ? externalPrice : { path: name }] };
  const plan: DurableExecutionContract = { schemaVersion: 1, objectives: limit === "ordinary" ? ["balance"] : [objective(declaration)], outOfScope: [],
    workItems: [item], roles: [{ id: item.roleId, duty: "Test the real price module", writePaths: paths }],
    acceptance: [{ id: "AC-1", behavior: "Check resulting balance", stage: "A11", workItemId: item.id,
      capability: "module-shell", source: "task-command", evidence: ["command-receipt"] },
    { id: "AC-2", behavior: "Check actual source", stage: "A12b", paths: [entry],
      capability: "module-inspection", source: "candidate-file", evidence: ["file"] }] };
  const sharedContract = { contractId: "prices", version: "v1", digest: frozenDigest("price(n)") };
  const order: DirectDelivery = { id: project.deliveryId, projectRoot: project.projectRoot, runtime: "claude", requestId: "joint",
    selfTestProfile: "worker-test/v1", identity: "consumer", inputs: [], decisions: [], jobs: [], base,
    ...(external ? { sharedContract } : {}), integrated: { snapshot: base, itemIds: [] },
    contract: { value: plan, digest: deriveExecutionContract(plan).contractSha256, decisionId: "isolated" } };
  const taskId = "test-joint";
  const binding = verified(await port.prepareWorker({ ...project, base, paths, taskId, operationId: taskId }, currentWork));
  const cwd = binding.workspaceRoot;
  await fs.writeFile(path.join(cwd, entry), script);
  for (const file of fillers) await fs.writeFile(path.join(cwd, file), limit === "ordinary" ? "const fake = () => 12;" : "//".padEnd(65536, "x"));
  const sha256 = frozenDigest(module);
  const sources: DirectJointSource[] = external ? [{ ...externalPrice, identity: "producer", revisionId: "original",
    authorizationDigest: frozenDigest("test grant"), contractDigest: frozenDigest("test scope"), candidateId: frozenDigest(module),
    status: "delivered", sha256, sharedContract }] : [];
  const bundle = { sources, evidence: [{ path: name, text: module, size: Buffer.byteLength(module), sha256 }], current: currentWork,
    accepts: (actual: typeof binding) => actual.deliveryId === order.id && actual.projectRoot === order.projectRoot
      && actual.taskId === taskId && actual.workspaceRoot === cwd && actual.baseId === base.id && actual.paths.every(file => paths.includes(file)) };
  if (external) verified(await port.stageJoint(binding, bundle, currentWork));
  else await fs.writeFile(path.join(cwd, name), module);
  const read = () => Promise.all([entry, name, ...fillers].map(async file =>
    ({ path: file, sha256: frozenDigest(await fs.readFile(path.join(cwd, file))) })));
  const inputs = await read();
  const executable = js ? process.execPath : execFileSync(process.platform === "win32" ? "python.exe" : "python3",
    ["-I", "-S", "-c", "import sys; print(sys.executable)"], { encoding: "utf8", windowsHide: true }).trim();
  const args = js ? [entry] : ["-I", "-B", "-S", entry];
  if (external) verified(await port.checkJoint(binding, bundle, currentWork));
  const stdout = execFileSync(executable, args, { cwd, encoding: "utf8", windowsHide: true });
  assert.deepEqual(await read(), inputs);
  if (external) verified(await port.checkJoint(binding, bundle, currentWork));
  const observed = JSON.parse(stdout);
  assert.deepEqual(observed, { file: path.join(cwd, name), args: [4], result: 12, state: { balance: 18 } });
  const job: DirectJob = { id: taskId, kind: "worker", itemId: item.id, role: item.roleId, title: "Run integration",
    status: "active", attempt: 1, binding, baseId: base.id, turnId: "joint-turn", contractDigest: order.contract!.digest };
  const raw: DirectSelfTest = { cwd, argv: [executable, ...args], roleId: job.role, turnId: job.turnId!, toolCallId: "joint-shell",
    reviewedBy: "isolated-test", outcome: { exitCode: 0 }, writeAuditPassed: true, profile: "worker-test/v1",
    strictAudit: { status: "passed", digest: receiptDigest([binding, executable, args, inputs, stdout]) },
    process: { started: true, transport: { executable, argv: args, kind: "direct" } },
    inputPath: entry, inputSha256: inputs[0]!.sha256, inputs, commandEvidence: { entries: inputs.slice(0, 1) },
    output: { stdout, stderr: "", stdoutTruncated: false, stderrTruncated: false } };
  const bind = (test: DirectSelfTest, list = sources) => bindJointTest(order, job, test, list);
  const saved = bind(raw);
  assert.deepEqual(saved.inputs, inputs);
  job.tests = [saved];
  if (external) verified(await port.clearJoint(binding, bundle, currentWork));
  job.workerReceipt = verified(await port.settleWorker({ binding, base, expectedWrites: inputs.filter(file => paths.includes(file.path))
    .map(({ path, sha256 }) => ({ path, digest: sha256 })) }, currentWork));
  job.status = "done";
  const snapshot = verified(await port.integrate({ ...project, base, operationId: "combined", workers: [job.workerReceipt] }, currentWork));
  order.jobs.push(job, { id: "combined", kind: "integration", status: "done", role: "execution", title: "Integrate", attempt: 1,
    baseId: base.id, workerIds: [job.id], contractDigest: job.contractDigest });
  order.integrated = { snapshot, itemIds: [item.id] };
  assert.deepEqual(snapshot.files.map(file => file.path), [...paths].sort());
  const checked = verified(await port.readCandidate({ ...project, snapshot, paths, evidence: "verification" }));
  const proofs = (files = checked) => verification.candidateProofs(order, snapshot, files, "verified-file-port-readback");
  if (!limit) t.diagnostic(JSON.stringify({ language, substitute, script, module, declaration, binding, snapshot, saved, checks: proofs() }));
  return { order, job, saved, raw, bind, sources, checked, proofs, script, snapshot, entry, bundle, port, project };
}

for (const language of ["python", "node"] as const) test("J5 the original joint input tree and source list stay bound: " + language, async t => {
  const { order, job, saved, raw, bind, sources, checked, proofs, entry } = await jointFixture(t, language);
  assert.deepEqual(jointProofSources(order), sources);
  const check = proofs()[0]!;
  assert.deepEqual(check.missing, []);
  assert.equal(check.proofs.length, 1);
  assert.equal(check.proofs[0]!.output!.stdout, raw.output!.stdout);
  assert.deepEqual(proofs(checked.filter(file => file.path !== entry))[0]!.proofs, []);
  const oversized = proofs(checked.map(file => file.path === entry
    ? { ...file, text: undefined, textOmission: "file-limit" as const } : file))[0]!;
  assert.deepEqual(oversized.proofs, []);
  assert.match(oversized.missing.join(" "), /上限/);
  const bad = [
    raw, bind({ ...raw, inputs: raw.inputs!.slice(0, 1) }),
    bind({ ...raw, inputs: raw.inputs!.map((file, i) => i ? { ...file, sha256: frozenDigest("drift") } : file) }),
    bind({ ...raw, output: { ...raw.output!, stdoutTruncated: true } }),
    bind({ ...raw, output: { ...raw.output!, stdout: "" } }),
    bind({ ...raw, strictAudit: undefined }), bind({ ...raw, outcome: { exitCode: 1 } }),
    { ...saved, argv: ["different"] }, { ...saved, output: { ...raw.output!, stdout: "fabricated" } },
    { ...saved, cwd: order.projectRoot }, { ...saved, turnId: "stale" },
    ...(sources.length ? [bind(raw, []), bind(raw, [{ ...sources[0]!, identity: order.identity }]),
      bind(raw, [{ ...sources[0]!, sharedContract: { ...sources[0]!.sharedContract, version: "other" } }]),
      { ...saved, joint: { ...saved.joint!, sources: [{ ...sources[0]!, authorizationDigest: frozenDigest("revoked") }] } }] : []),
  ];
  for (const [index, invalid] of bad.entries()) {
    job.tests = [invalid];
    const row = proofs()[0]!;
    t.diagnostic(JSON.stringify({ language, index, reason: row.missing }));
    assert.ok(row.missing.length && !row.proofs.length, "negative " + index);
    assert.deepEqual(jointProofSources(order), []);
  }
  job.tests = [saved];
  assert.deepEqual(proofs()[0], check);
  assert.deepEqual(job.tests[0]!.inputs, raw.inputs);
});

test("J5 a real import and plausible output cannot substitute for independent call-site review", async t => {
  const { order, proofs, script, snapshot } = await jointFixture(t, "node", true);
  const checks = proofs();
  assert.equal(checks[0]!.proofs.length, 1); // Real execution, no automatic verdict.
  assert.match(script, /require\('.\/price.cjs'\)/);
  assert.doesNotMatch(script, /result = price\(\.\.\.args\)/);
  assert.match(script, /result = 12;/);
  order.verification = verificationReport(JSON.stringify({ candidate: snapshot.id, summary: "Call-site review",
    rows: [{ id: "AC-1", status: "missing", detail: "The script prints a plausible result but never invokes price." },
      { id: "AC-2", status: "missing", detail: "No actual result." }] }), snapshot.id, checks);
  t.diagnostic(JSON.stringify(order.verification));
  assert.throws(() => verification.assertRequiredArtifacts(order));
});

test("WO-B affected files survive revision independently of retained completion", async t => {
  const { order, rebuild, port, project } = await orderFixture(t);
  const original = order.integrated!.snapshot;
  const result = verified(await rebuild("revision-1"));
  assert.deepEqual(result.itemIds, []);
  assert.deepEqual(result.taskIds, []);
  assert.deepEqual(result.snapshot.files, original.files);
  const copy = verified(await port.prepareWorker({ ...project, operationId: "after", taskId: "after",
    paths: helm.paths, base: result.snapshot }, currentWork));
  for (const file of original.files) assert.equal(frozenDigest(await fs.readFile(path.join(copy.workspaceRoot, file.path))), file.sha256);
  assert.deepEqual(await fs.readdir(project.projectRoot), []);
});

test("WO-B seven frozen files, fifteen criteria and out-of-order three-file exports", async t => {
  const { order, first, work, port, project, rebuild } = await orderFixture(t);
  const next = order.change!.proposal!;
  next.affectedItemIds = [compact.id];
  const carried = verified(await rebuild("revision-compatible"));
  assert.deepEqual(carried.taskIds, [first.id]);
  assert.deepEqual(carried.itemIds, [helm.id]);
  order.superseded = [{ contract: order.contract!, candidateId: order.integrated!.snapshot.id }];
  order.integrated = { snapshot: carried.snapshot, itemIds: [...carried.itemIds] };
  order.contract = { value: next.contract, digest: next.digest, decisionId: "fixture-2" };
  order.retainedWorkerJobIds = [first.id];
  order.revisionId = "change";
  const worker = await work(compact, ["play.html", "compact.css", "compact.test.js"]);
  const candidate = order.integrated!.snapshot;
  assert.equal(candidate.files.length, 7);
  const checked = verified(await port.readCandidate({ ...project, snapshot: candidate, paths: candidate.files.map(f => f.path), evidence: "verification" }));
  const evaluate = async () => {
    const receipts = verification.candidateCommandArtifactReceipts(order);
    const evidence = verified(await port.readCommandArtifacts({ ...project, candidate, receipts, artifacts: receipts.map(r => r.artifact) }, currentWork));
    const checks = verification.attachCommandArtifactEvidence(order,
      verification.candidateProofs(order, candidate, checked, "verified-file-port-readback"), receipts, evidence.artifacts);
    t.diagnostic(JSON.stringify({ files: candidate.files, criteria: checks.map(c => [c.criterionId, c.proofs.length, c.missing, c.retestPaths]), exports: evidence.artifacts.map(a => a.path) }));
    assert.equal(checks.length, 15);
    assert.ok(checks.every(c => c.proofs.length && !c.missing.length && !c.retestPaths.length));
    return checks;
  };
  const initial = await evaluate();
  worker.tests!.reverse();
  assert.deepEqual(await evaluate(), initial);
  assert.equal(worker.tests!.length, 2);
  const selected = verification.candidateCommandArtifactReceipts(order);
  assert.equal(selected.length, 3);
  assert.deepEqual(verification.attachCommandArtifactEvidence(order,
    verification.candidateProofs(order, candidate, checked), selected, []), initial);
  const previous = worker.tests!.at(-1)!;
  worker.tests = [previous];
  assert.equal(verification.candidateCommandArtifactReceipts(order).length, 0);
  assert.ok(verification.candidateProofs(order, candidate, checked).find(row => row.criterionId === "AC-12")!.missing.length);
});

test("WO-B a revision may retest an inherited script without rewriting it, never on the old command alone", async t => {
  const { order, work, rebuild } = await orderFixture(t);
  const { snapshot, completedSnapshot } = verified(await rebuild("retest"));
  assert.equal(completedSnapshot?.id, order.base!.id);
  const proposal = order.change!.proposal!;
  order.superseded = [{ contract: order.contract!, candidateId: order.integrated!.snapshot.id }];
  order.integrated = { snapshot, itemIds: [] };
  order.contract = { value: proposal.contract, digest: proposal.digest, decisionId: "fixture-2" };
  order.revisionId = "change";
  const check = () => verification.candidateProofs(order, order.integrated!.snapshot, order.integrated!.snapshot.files)[0]!;
  assert.ok(check().missing.length);
  const job = await work(helm, [], true);
  assert.deepEqual(job.workerReceipt!.changes, []);
  assert.deepEqual(order.integrated!.snapshot.files, snapshot.files);
  assert.deepEqual(check().missing, []);
  assert.equal(check().proofs.length, 1);
  const tests = job.tests!;
  job.tests = [];
  assert.ok(check().missing.length);
  assert.throws(() => verification.assertRequiredArtifacts(order));
  job.tests = tests;
  assert.doesNotThrow(() => verification.assertRequiredArtifacts(order));
  proposal.affectedItemIds = [compact.id];
  const second = verified(await rebuild("repeat"));
  assert.deepEqual(second.snapshot.files, snapshot.files);
  assert.deepEqual(second.taskIds, [job.id]);
});

test("WO-B revoked paths are reported, conflicting ownership or altered handback fails without changing the snapshot", async t => {
  const { order, first, rebuild, port, project } = await orderFixture(t);
  const snapshot = order.integrated!.snapshot;
  const proposal = order.change!.proposal!;
  const reduced = { ...helm, paths: helm.paths.slice(1) };
  proposal.contract = orderPlan([reduced, compact]);
  assert.throws(() => revisions.revisionSource(order));
  proposal.digest = deriveExecutionContract(proposal.contract).contractSha256;
  const narrowed = verified(await rebuild("narrow"));
  assert.deepEqual(narrowed.excludedPaths, ["index.html"]);
  assert.deepEqual(narrowed.snapshot.files, snapshot.files.filter(file => file.path !== "index.html"));
  proposal.contract = orderPlan([helm, { ...compact, paths: [...compact.paths, "index.html"] }]);
  proposal.digest = deriveExecutionContract(proposal.contract).contractSha256;
  assert.equal((await rebuild("conflict")).ok, false);
  proposal.contract = orderPlan([helm, compact]);
  proposal.digest = deriveExecutionContract(proposal.contract).contractSha256;
  first.workerReceipt = { ...first.workerReceipt!, id: "invalid" };
  assert.equal((await rebuild("tampered")).ok, false);
  assert.deepEqual(order.integrated!.snapshot, snapshot);
  assert.equal(verified(await port.readCandidate({ ...project, snapshot, paths: helm.paths })).length, 4);
  assert.deepEqual(await fs.readdir(project.projectRoot), []);
});

test("WO-B an integrated deletion is not resurrected on revision", async t => {
  const { order, rebuild, port, project } = await orderFixture(t);
  const start = order.integrated!.snapshot;
  const id = "delete-file";
  const binding = verified(await port.prepareWorker({ ...project, base: start, taskId: id, operationId: id, paths: helm.paths }, currentWork));
  await fs.unlink(path.join(binding.workspaceRoot, "helm.css"));
  const receipt = verified(await port.settleWorker({ binding, base: start }, currentWork));
  const snapshot = verified(await port.integrate({ ...project, operationId: "deletion", base: start, workers: [receipt] }, currentWork));
  order.jobs.push({ id, kind: "worker", role: helm.roleId, itemId: helm.id, status: "done", title: id, attempt: 1,
    baseId: start.id, workerReceipt: receipt, contractDigest: order.contract!.digest },
  { id: "deletion", kind: "integration", title: id, role: "execution", workerIds: [id], status: "done", attempt: 1 });
  order.integrated = { snapshot, itemIds: [helm.id] };
  const result = verified(await rebuild("rebuild-deleted"));
  assert.equal(result.snapshot.files.length, 3);
  assert.equal(result.snapshot.files.some(file => file.path === "helm.css"), false);
});

test("WO-B a changed source blob fails revision and the same full inventory preflight", async t => {
  const { project, profile, port, order, rebuild } = await orderFixture(t);
  const candidate = order.integrated!.snapshot;
  const file = candidate.files.find(entry => entry.path === "index.html")!;
  const request = { ...project, baseline: order.base!, candidate, writePaths: helm.paths };
  const before = verified(await port.preview(request));
  const store = path.join(profile, "direct-files", frozenDigest(JSON.stringify([project.projectRoot, project.deliveryId])).slice(0, 24));
  const blob = path.join(store, "blobs", file.sha256);
  const original = await fs.readFile(blob);
  await fs.writeFile(blob, "x".repeat(file.size));
  assert.equal((await rebuild("changed-blob")).ok, false);
  assert.equal((await port.preview(request)).ok, false);
  assert.deepEqual(await fs.readdir(project.projectRoot), []);
  await fs.writeFile(blob, original);
  assert.deepEqual(verified(await port.preview(request)), before);
});

test("WO-B unbound optional exports cannot satisfy a required package or mask an invalid command audit", async t => {
  const { project, profile, port, order, first, work } = await orderFixture(t);
  const next = order.change!.proposal!;
  const acceptance = next.contract.acceptance.map(rule => rule.id === "AC-12" ? { ...rule, behavior: "可选导出日志，另需交付 app.zip" } : rule);
  const contract = { ...next.contract, acceptance };
  order.contract = { value: contract, digest: deriveExecutionContract(contract).contractSha256, decisionId: "fixture-2" };
  order.retainedWorkerJobIds = [first.id];
  order.revisionId = "change";
  const job = await work(compact, ["play.html", "compact.css", "compact.test.js"]);
  const candidate = order.integrated!.snapshot;
  const receipts = verification.candidateCommandArtifactReceipts(order);
  assert.equal(receipts.length, 3);
  const request = { ...project, candidate, receipts, artifacts: receipts.map(row => row.artifact) };
  const verifiedFiles = verified(await port.readCommandArtifacts(request, currentWork)).artifacts;
  assert.equal(verifiedFiles.length, 3);
  const checks = verification.attachCommandArtifactEvidence(order, verification.candidateProofs(order, candidate, candidate.files), receipts, verifiedFiles);
  assert.match(checks.find(row => row.criterionId === "AC-12")!.missing.join(" "), /app\.zip/);
  assert.deepEqual(checks.find(row => row.criterionId === "AC-14")!.missing, []);
  assert.throws(() => verification.assertRequiredArtifacts(order), /app\.zip/);
  const wrongAudit = receipts.map(row => ({ ...row, test: { ...row.test, strictAudit: { status: "passed" as const, digest: "0".repeat(64) } } }));
  assert.equal((await port.preflightCommandArtifacts({ ...request, receipts: wrongAudit }, currentWork)).ok, false);
  job.tests = job.tests!.map(test => ({ ...test, inputPath: "", inputSha256: "", commandEvidence: { ...test.commandEvidence!, entries: [] } }));
  assert.equal(verification.candidateCommandArtifactReceipts(order).length, 0);
  assert.throws(() => verification.assertRequiredArtifacts(order), /app\.zip/);
  assert.ok(verification.candidateProofs(order, candidate, candidate.files).find(row => row.criterionId === "AC-14")!.missing.length);
  const file = verifiedFiles[0]!;
  const store = path.join(profile, "direct-artifacts", frozenDigest(JSON.stringify([project.projectRoot, project.deliveryId])).slice(0, 24));
  await fs.writeFile(path.join(store, file.receiptId, "files", file.path), "x".repeat(file.size));
  assert.equal((await port.preflightCommandArtifacts(request, currentWork)).ok, false);
  assert.deepEqual(await fs.readdir(project.projectRoot), []);
});

test("WO-B equally current exports with the same name but different bytes require resolution in either order", async t => {
  const { project, port, order, first, work } = await orderFixture(t);
  const next = order.change!.proposal!;
  order.contract = { value: next.contract, digest: next.digest, decisionId: "fixture-2" };
  order.retainedWorkerJobIds = [first.id];
  order.revisionId = "change";
  await work(compact, ["result.txt"], false, true);
  const candidate = order.integrated!.snapshot;
  const receipts = verification.candidateCommandArtifactReceipts(order);
  assert.equal(receipts.length, 2);
  assert.notEqual(receipts[0]!.artifact.sha256, receipts[1]!.artifact.sha256);
  for (const rows of [receipts, [...receipts].reverse()]) {
    const request = { ...project, candidate, receipts: rows, artifacts: rows.map(row => row.artifact) };
    const result = verified(await port.readCommandArtifacts(request, currentWork));
    assert.deepEqual(result.artifacts, []);
    assert.match(result.unavailable.join(" "), /result\.txt/);
    assert.equal((await port.preflightCommandArtifacts({ ...request, artifacts: request.artifacts.slice(0, 1) }, currentWork)).ok, false);
  }
});

const sourceDeliveryOnly = "交付范围正确：项目根目录只交付 meter.cjs 与 meter.test.cjs 两个源码/测试文件，不含依赖、构建目录或打包产物";

function sourceDeliveryOrder(behavior: string, bound = false): DirectDelivery {
  const paths = ["meter.cjs", "meter.test.cjs"];
  const item = { ...helm, paths };
  const contract: DurableExecutionContract = { ...orderPlan([item]), acceptance: [{
    id: "AC-5", behavior, stage: "A12b", capability: "module-inspection", source: "candidate-file", evidence: ["file"], paths,
    ...(bound ? { workItemId: item.id } : {}),
  }] };
  const files = paths.map(name => ({ path: name, sha256: frozenDigest(name), size: name.length }));
  return { id: "order", projectRoot: "fixture", runtime: "claude", inputs: [], jobs: [], decisions: [],
    identity: "fixture", requestId: "fixture", selfTestProfile: "worker-test/v1",
    integrated: { snapshot: { id: frozenDigest(JSON.stringify(files)), files, operationId: "candidate" }, itemIds: [item.id] },
    contract: { value: contract, digest: deriveExecutionContract(contract).contractSha256, decisionId: "fixture" } };
}

test("WO-B-C source inspection excludes negative lists, optional packages and third-party references", () => {
  for (const behavior of [
    sourceDeliveryOnly,
    "仅交付源码，不包含 node_modules、依赖、构建目录和安装包或 app.zip。",
    "候选中不得有任何压缩包、安装包、打包产物。",
    "交付源码。可选导出 portable.zip 和安装包。",
    "说明文档引用第三方安装包 vendor.zip，不作为交付内容。",
    "Use the third-party installer from vendor.zip. Deliver only source files.",
    "Do not include dependencies, build folders, installers or output.zip.",
    "The installer and app.zip are optional.",
    "No package required. The source refers to an installer.",
  ]) for (const bound of [false, true]) {
    const order = sourceDeliveryOrder(behavior, bound);
    const candidate = order.integrated!.snapshot;
    const checks = verification.attachCommandArtifactEvidence(order, verification.candidateProofs(order, candidate, candidate.files), [], []);
    assert.deepEqual(checks[0]!.missing, [], behavior);
    assert.doesNotThrow(() => verification.assertRequiredArtifacts(order), behavior);
  }
});

test("WO-B-C explicit packages still require receipts, including mixed optional and required clauses", () => {
  for (const [behavior, expected] of [
    ["交付可用的打包产物。", /outputs/],
    ["只交付 app.zip，不得包含第三方包。", /app\.zip/],
    ["交付范围不含依赖、构建目录或缓存，另需交付 app.zip。", /app\.zip/],
    ["可选导出日志，另需交付 app.zip。", /app\.zip/],
    ["不需要安装包，但必须交付 portable.zip。", /portable\.zip/],
    ["依赖第三方安装包 vendor.zip，交付 app.zip。", /app\.zip/],
    ["Optional export of logs and provide app.zip.", /app\.zip/],
    ["No dependencies, but the installer must be delivered.", /outputs/],
    ["The package app.zip is required, debug.zip is optional.", /app\.zip/],
    ["Deliver an installer without bundling dependencies.", /outputs/],
  ] as const) for (const bound of [false, true]) {
    const order = sourceDeliveryOrder(behavior, bound);
    const candidate = order.integrated!.snapshot;
    const checks = verification.attachCommandArtifactEvidence(order, verification.candidateProofs(order, candidate, candidate.files), [], []);
    assert.match(checks[0]!.missing.join(" "), expected, behavior);
    assert.doesNotMatch(checks[0]!.missing.join(" "), /vendor\.zip|debug\.zip/i, behavior);
    assert.throws(() => verification.assertRequiredArtifacts(order), expected, behavior);
  }
});

test("WO-B-C only an exact historical application finding permits a single corrected file review", () => {
  const order = sourceDeliveryOrder(sourceDeliveryOnly);
  const candidate = order.integrated!.snapshot;
  const check = verification.candidateProofs(order, candidate, candidate.files)[0]!;
  const oldFingerprint = receiptDigest([check.fingerprint, [], ["outputs"]]);
  order.base = { id: frozenDigest("base"), operationId: "base", files: [] };
  const report = { candidate: candidate.id, summary: "Source reviewed", rows: [{ id: check.criterionId,
    status: "missing" as const, detail: "工单产物 outputs 缺少与当前候选匹配的可复核回执。\nFile inventory confirmed.",
    evidence: check.proofs.map(proof => proof.id) }] };
  order.verification = report;
  order.verificationEvidence = { contractDigest: order.contract!.digest, rows: report.rows, fingerprints: { "AC-5": oldFingerprint } };
  order.publication = { reportDigest: deliveryVerificationDigest(report, null), digest: frozenDigest("publication"),
    snapshot: { baselineId: order.base.id, candidateId: candidate.id, digest: frozenDigest("preview"), changes: [] } };
  const audit: DirectJob = { id: "recheck", kind: "verification", status: "done", title: "Review",
    role: "review", contractDigest: order.contract!.digest, baseId: candidate.id, attempt: 1,
    verificationRecovery: { sourceJobId: "initial", report } };
  order.jobs.push(audit);
  const snapshot = structuredClone(order);
  const scope = () => verification.baselineReverificationScope(order, audit);
  const basis = scope()?.correctedOutputBasis;
  assert.match(basis ?? "", /^[a-f0-9]{64}$/);
  assert.deepEqual(order, snapshot);
  order.verificationEvidence.fingerprints["AC-5"] = check.fingerprint!;
  assert.equal(scope(), undefined);
  order.verificationEvidence.fingerprints["AC-5"] = oldFingerprint;
  const original = report.rows[0]!.detail;
  report.rows[0]!.detail = "Model mentioned outputs";
  order.publication.reportDigest = deliveryVerificationDigest(report, null);
  assert.equal(scope(), undefined);
  report.rows[0]!.detail = original;
  order.publication.reportDigest = deliveryVerificationDigest(report, null);
  assert.equal(scope()?.correctedOutputBasis, basis);
  Object.assign(audit.verificationRecovery!, { correctedOutputBasis: basis });
  assert.equal(scope(), undefined);
});

// Replay an existing UUIDv4 delivery through the real ledger. A fresh start
// always chooses v3 and may no longer be overwritten with a legacy history.
function existingDelivery(root: string, projectRoot: string, identity: string, input: DirectDelivery["inputs"][number], external = false) {
  const ledger = createDirectDeliveryLedger(root);
  try {
    const value: DirectDelivery = { id: "direct-" + randomUUID(), requestId: input.id, projectRoot, identity,
      runtime: "claude", selfTestProfile: "worker-test/v1", inputs: [input], jobs: [], activity: [], decisions: [] };
    enqueue(value, "planning", "规划", "起草执行契约");
    if (external) Object.assign(value, { externalRequests: [{ id: input.id, mode: "submit", textDigest: receiptDigest(input.text) }] });
    return ledger.create(projectRoot, input.id, value).value;
  } finally { ledger.close(); }
}

async function mcpFixture(t: import("node:test").TestContext, onRole?: (input: DirectRoleInput) => Promise<void>) {
  let service!: DirectDeliveryService;
  let host: DesktopDirectDelivery | undefined;
  t.after(async () => { await host?.close(); service?.dispose(); });
  const { order, project, profile, port } = await orderFixture(t, (root, projectRoot) => {
    service = new DirectDeliveryService(root);
    existingDelivery(root, projectRoot, directDeliveryWorkspace(projectRoot).identity,
      { id: "original-request", text: "Check the original work order." }, true);
    const created = service.startExternal(projectRoot, directDeliveryWorkspace(projectRoot).identity, "claude",
      { id: "original-request", text: "Check the original work order." });
    assert.ok(created.ok);
    return created.value.id;
  });
  const { projectRoot, deliveryId: taskId } = project;
  const { identity } = directDeliveryWorkspace(projectRoot);
  const scope = { client: "test-client", target: identity, projects: new Map([[identity, "project"]]),
    roots: new Map([[identity, projectRoot]]), grants: new Map([[identity, "signed-project"]]) };
  const liveScope = () => structuredClone(scope);
  const turns: DirectRoleInput[] = [];
  let live = true;
  const mode = { enabled: true, revision: 1 };
  const ports = { project: { projectRoot, skillRoot: projectRoot, roles: {} }, decisionMode: () => mode };
  const selection: ExternalAiSelection = { projectRoot, identity, canonicalRoot: projectRoot, selectedAt: "now",
    selectionId: "selection", contractScope: scope, decisionAccess: { id: "grant", active: () => live, currentScope: liveScope } };
  let duringRead: (() => void) | undefined;
  const desktop = host = new DesktopDirectDelivery({ root: profile, contractScope: liveScope, runRole: async input => {
    turns.push(input);
    await onRole?.(input);
    throw Error("offline");
  },
    files: { ...port, async preview(input) {
      const result = await port.preview(input);
      duringRead?.();
      duringRead = undefined;
      return result;
    } } });
  const current = () => service.latest(projectRoot)!;
  const edit = (apply: (value: DirectDelivery) => void) => service.modify(current(), apply);
  type Card = { approvalId: string; kind: string; decisionDigest: string; basis: Record<string, unknown>;
    options: { optionId: string; requiresDetail: boolean }[] };
  const card = (selected = selection) => (verified<unknown>(desktop.externalAiTask({ name: "ans_get_task_status",
    arguments: { id: taskId, idType: "taskId" } }, selected, "claude", ports)) as { decision: Card }).decision;
  const choose = (read: Card, optionId: string, detail?: string, override?: Partial<ExternalAiDecisionCall["arguments"]>,
    selected = selection) => desktop.externalAiDecide({ name: "ans_decide_task", arguments: { taskId, approvalId: read.approvalId,
      decisionDigest: read.decisionDigest, optionId, detail, ...override } }, selected, "claude", ports);
  const delivery = async () => {
    const candidate = order.integrated!.snapshot;
    const snapshot = verified(await port.preview({ ...project, baseline: order.base!, candidate, writePaths: helm.paths }));
    const checked = verified(await port.readCandidate({ ...project, snapshot: candidate, paths: helm.paths, evidence: "verification" }));
    edit(value => {
      const contract = order.contract!;
      Object.assign(value, { contract, base: order.base, integrated: order.integrated, jobs: order.jobs });
      value.decisions.push({ actor: "customer", id: "fixture", option: "approve", at: new Date().toISOString() });
      const job: DirectJob = { id: "verified", kind: "verification", role: "verifier", title: "Verify", status: "done",
        attempt: 1, baseId: candidate.id, contractDigest: contract.digest };
      value.jobs.push(job);
      const proofs = verification.attachCommandArtifactEvidence(value,
        verification.candidateProofs(value, candidate, checked, "verified-file-port-readback"), [], []);
      assert.ok(proofs.every(check => check.proofs.length && !check.missing.length));
      const rows = proofs.map(check => ({ id: check.criterionId, status: "pass" as const, detail: "verified",
        evidence: check.proofs.map(proof => proof.id) }));
      value.verification = { candidate: candidate.id, rows, summary: "Complete" };
      value.verificationEvidence = { rows, fingerprints: criterionFingerprints(proofs), contractDigest: contract.digest };
      const reportDigest = deliveryVerificationDigest(value.verification, null);
      const digest = directFileDeliveryDigest(value.id, contract.digest, reportDigest, snapshot);
      value.publication = { snapshot, digest, reportDigest };
      value.approval = { kind: "delivery", id: receiptDigest([value.id, job.id, digest]), jobId: job.id,
        options: ["approve", "repair", "cancel", "reply", "accept-missing"].map(id => ({ id, label: id })),
        summary: "Approve", details: "internal context SECRET" };
      Object.assign(value.approval, { delegation: { reason: "manual" } });
    });
  };
  return { current, edit, card, choose, delivery, host, ports, order, service, selection, profile, projectRoot, mode, scope, liveScope, turns, port,
    revoke: () => { live = false; }, onRead: (fn: () => void) => { duringRead = fn; } };
}

function failedWith(result: DurableResult<unknown>, code: string) {
  assert.equal(result.ok, false);
  assert.equal(result.code, code);
}

async function modelFailureFixture(t: import("node:test").TestContext, write: boolean, onRole?: (input: DirectRoleInput) => Promise<void>) {
  const h = await mcpFixture(t, onRole);
  const id = "worker-c";
  const taskId = h.current().id;
  const base = h.order.base!;
  const binding = verified(await h.port.prepareWorker({ projectRoot: h.projectRoot, deliveryId: taskId,
    taskId: id, operationId: id, paths: helm.paths, base }, currentWork));
  h.mode.enabled = false;
  configureDiagnostics({ directory: path.join(h.profile, "diagnostics") });
  t.after(disposeDiagnostics);
  const detail = "The model request was interrupted before a verifiable handback was received.";
  const turnId = "original-c-turn";
  const file = helm.paths[0]!;
  const body = "<p>original</p>";
  if (write) await fs.writeFile(path.join(binding.workspaceRoot, file), body);
  const log = async (roleId = helm.roleId, projectRoot = binding.workspaceRoot, turn = turnId, replay = write ? "unsafe" : "safe") => {
    createDiagnosticLogger({ component: "provider.claude", projectRoot, roleId }).record("request.failed",
      { turnId: turn, errorCode: "MODEL_REQUEST_FAILED", attempt: 1, replayPlan: replay });
    await flushDiagnostics();
    h.edit(value => { value.jobs[0]!.failures![0]!.at = new Date().toISOString(); });
  };
  h.edit(value => {
    value.contract = h.order.contract;
    value.base = base;
    value.integrated = { snapshot: base, itemIds: [] };
    value.decisions.push({ actor: "customer", id: "fixture", option: "approve", at: new Date().toISOString() });
    value.jobs = [{ id, itemId: helm.id, role: helm.roleId, title: "C", kind: "worker", status: "attention",
      contractDigest: value.contract!.digest, binding, attempt: 1, turnId, sent: true, baseId: base.id, detail,
      failures: [{ detail, attempt: 1, at: new Date().toISOString() }],
      writes: write ? [{ id: "write-c", path: file, outcome: "succeeded", digest: frozenDigest(body) }] : [] }];
    value.approval = { kind: "issue", summary: "C", jobId: id, id: receiptDigest([taskId, id, "recovery", 1, 1]),
      options: [{ id: "retry", label: "Retry" }, { id: "cancel", label: "Cancel" }] };
  });
  return { ...h, id, taskId, log, binding, file };
}

async function openProjectConnection(t: import("node:test").TestContext, h: Awaited<ReturnType<typeof mcpFixture>>) {
  const listener = createExternalAiLaunchEndpoint({
    currentRoot: () => h.projectRoot, projectVersion: () => 1, selection: () => h.selection,
    identityMatches: selected => selected.identity === directDeliveryWorkspace(h.projectRoot).identity,
    copyText: () => assert.fail(), executable: process.execPath, switchProject: async () => assert.fail(),
    dispatch: (call, selected, runtime) => h.host.externalAiTask(call, { ...selected, contractScope: h.liveScope() }, runtime, h.ports),
    decisions: { id: () => "grant", currentScope: h.liveScope, decide: (call, selected, runtime) =>
      h.host.externalAiDecide(call, { ...selected, contractScope: h.liveScope() }, runtime, h.ports) },
  }, h.selection, "claude", "project", currentWork);
  t.after(() => listener.close());
  const endpoint = await listener.open();
  assert.ok(endpoint);
  return async (name: string, args: object) => {
    const response = await fetch("http://127.0.0.1:" + endpoint.port + "/v1/task", { method: "POST",
      headers: { Authorization: "Bearer " + endpoint.token }, body: JSON.stringify({ name, arguments: { projectId: "project", ...args } }) });
    return await response.json() as DurableResult<{ decision?: ReturnType<typeof h.card>; status: string; taskId: string }>;
  };
}

for (const write of [false, true]) test("MCP original sent Worker, no recommendation or planning, retained write=" + write, async t => {
  const h = await modelFailureFixture(t, write);
  await h.log();
  const send = await openProjectConnection(t, h);
  const status = async () => verified(await send("ans_get_task_status", { id: h.taskId, idType: "taskId" }));
  const card = (await status()).decision!;
  assert.equal(h.current().approval?.recommendedOption, undefined);
  assert.equal(h.mode.enabled, false);
  assert.deepEqual(card.options.map(row => [row.optionId, row.requiresDetail]), [["retry", false]]);
  const choose = (optionId: string) => send("ans_decide_task", { taskId: h.taskId, approvalId: card.approvalId,
    decisionDigest: card.decisionDigest, optionId });
  failedWith(await choose("command"), "decision-not-allowed");
  const results = await Promise.all([choose("retry"), choose("retry")]);
  assert.equal(results.filter(row => row.ok).length, 1, JSON.stringify(results));
  for (let n = 0; !h.turns.length && n < 200; n++) await new Promise(resolve => setTimeout(resolve, 10));
  const task = h.current();
  assert.equal((await status()).taskId, h.taskId);
  assert.equal(task.jobs.length, 1);
  assert.equal(task.jobs[0]!.id, h.id);
  assert.equal(task.jobs[0]!.attempt, 2);
  assert.equal(h.turns.length, 1, JSON.stringify(task.jobs));
  assert.equal(h.turns[0]!.worker!.root, h.binding.workspaceRoot);
  assert.equal(h.turns[0]!.roleId, helm.roleId);
  assert.equal(task.decisions.filter(row => row.actor === "mcp").length, 1);
  assert.equal(task.activity!.filter(row => row.kind === "decision-mcp").length, 1);
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
  t.diagnostic(JSON.stringify({ taskId: task.id, job: h.id, attempt: 2, turns: h.turns.length, write, card, results, decision: task.decisions.at(-1) }));
});

test("MCP Worker admission requires a matching terminal and a verifiable first attempt", async t => {
  const h = await modelFailureFixture(t, true);
  const reject = async (reason: string) => {
    const card = h.card();
    const visible = card.options.some(row => row.optionId === "retry");
    const result = await h.choose(card, "retry");
    failedWith(result, visible ? "delivery-decision-rejected" : "decision-not-allowed");
    assert.equal(h.current().decisions.length, 1);
    assert.equal(h.turns.length, 0);
    t.diagnostic(JSON.stringify({ reason, visible, result }));
  };
  await reject("missing diagnostic");
  await h.log("another-role");
  await reject("wrong role");
  await h.log(helm.roleId, h.projectRoot);
  await reject("wrong workspace");
  await h.log(helm.roleId, h.binding.workspaceRoot, "other-turn");
  await reject("wrong turn");
  await h.log();
  const saved = h.current();
  const mutations: Record<string, (job: DirectJob, task: DirectDelivery) => void> = {
    interruption: job => { job.detail = job.failures![0]!.detail = "上次请求可能已发给模型，应用没有收到可核对的回交。核对后可在原工单重试。"; },
    second: job => { job.attempt++; },
    attempt: job => { job.failures![0]!.attempt++; },
    completed: job => { job.response = "complete"; },
    settled: job => { job.workerReceipt = h.order.jobs[0]!.workerReceipt; },
    invalidBinding: job => { job.binding!.taskId = "other"; },
    wrongScope: job => { job.binding!.paths = ["unrelated"]; },
    wrongBase: job => { job.baseId = "changed"; },
    revision: job => { job.revisionId = "old"; },
    invalidContract: job => { job.contractDigest = "wrong"; },
    unsafe: job => { job.writes = []; },
    shell: job => { job.tests = h.order.jobs[0]!.tests; },
    outstanding: job => { delete job.writes![0]!.outcome; },
    badReceipt: job => { job.writes![0]!.digest = frozenDigest("wrong"); },
    wrongPath: job => { job.writes![0]!.path = "outside"; },
    manual: (_, task) => { task.approval!.options[0]!.requiresDetail = true; },
    jointInterrupted: job => { Object.assign(job.failures![0]!, { jointInterrupted: true }); },
    deadline: job => { job.detail = job.failures![0]!.detail = "Worker 达到应用运行时限（60 分钟），本轮已中止。"; },
    special: job => { job.evidenceOnly = true; },
    externalSource: (job, task) => {
      h.scope.projects.set("A", externalPrice.projectId);
      h.scope.roots.set("A", path.join(h.profile, "A"));
      h.scope.grants.set("A", "signed-source");
      const contract = { ...orderPlan([helm]), objectives: [
        objective({ criterionId: "AC-1", workItemId: helm.id, entry: helm.paths.at(-1)!, modules: [externalPrice] })] };
      task.contract = { ...task.contract!, value: contract, digest: deriveExecutionContract(contract).contractSha256 };
      job.contractDigest = task.contract.digest;
    },
  };
  for (const [reason, mutate] of Object.entries(mutations)) {
    h.edit(value => mutate(value.jobs[0]!, value));
    await reject(reason);
    h.edit(value => {
      value.jobs = structuredClone(saved.jobs);
      value.approval = structuredClone(saved.approval);
      value.contract = saved.contract;
    });
  }
  await fs.writeFile(path.join(h.projectRoot, "baseline.txt"), "foreign");
  await reject("changed project");
  await fs.unlink(path.join(h.projectRoot, "baseline.txt"));
  await fs.writeFile(path.join(h.binding.workspaceRoot, "extra.txt"), "untracked");
  await reject("untracked output");
  await fs.unlink(path.join(h.binding.workspaceRoot, "extra.txt"));
  const target = path.join(h.binding.workspaceRoot, h.file);
  const read = h.card();
  let reads = 0;
  h.ports.decisionMode = () => {
    if (++reads === 3) writeFileSync(target, "unexpected");
    return h.mode;
  };
  failedWith(await h.choose(read, "retry"), "delivery-decision-rejected");
  assert.equal(reads, 3);
  assert.equal(h.current().decisions.length, 1);
  assert.equal(h.turns.length, 0);
  await reject("changed output");
});

test("MCP original retry leaves a Worker command to the original operator channel", async t => {
  const prompts: string[] = [];
  const outcomes: string[] = [];
  const h = await modelFailureFixture(t, false, async input => {
    const cwd = input.worker!.root;
    const argv = ["node", "-e", "require('node:fs').writeFileSync('ran.txt','ran')"];
    const answer = await input.shellOperatorChannel!({ argv, command: argv.join(" "), cwd, toolCallId: "worker-command" });
    outcomes.push(answer?.outcome ?? "missing");
    if (answer?.outcome === "allow") execFileSync(process.execPath, argv.slice(1), { cwd, windowsHide: true });
  });
  Object.assign(h.ports, { shellOperatorChannel: async (request: { command: string }) => {
    prompts.push(request.command);
    return { outcome: "deny", operatorId: "isolated-user" };
  } });
  await h.log();
  const send = await openProjectConnection(t, h);
  const card = h.card();
  const args = { taskId: h.taskId, approvalId: card.approvalId, decisionDigest: card.decisionDigest };
  failedWith(await send("ans_decide_task", { ...args, optionId: "allow" }), "decision-not-allowed");
  assert.ok((await send("ans_decide_task", { ...args, optionId: "retry" })).ok);
  for (let n = 0; !outcomes.length && n < 200; n++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(prompts.length, 1);
  assert.deepEqual(outcomes, ["deny"]);
  await assert.rejects(fs.stat(path.join(h.binding.workspaceRoot, "ran.txt")), { code: "ENOENT" });
  t.diagnostic(JSON.stringify({ prompts, outcomes, marker: "absent", turns: h.turns.length }));
});

test("MCP old handoff card binds grant, task and all decision inputs, writes once and recovers attribution", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  const card = h.card();
  assert.deepEqual(card.options.map(row => row.optionId), ["approve", "repair"]);
  assert.match(card.decisionDigest, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(card).includes("SECRET"), false);
  assert.ok(card.basis.candidate && card.basis.verification && card.basis.executionContract);
  const ordinary = { ...h.selection, decisionAccess: undefined };
  assert.doesNotMatch(JSON.stringify(h.card(ordinary)), /approvalId|decisionDigest|optionId|basis/);
  failedWith(await h.choose(card, "approve", undefined, {}, ordinary), "decision-access-required");
  const renewed = { ...h.selection, decisionAccess: { ...h.selection.decisionAccess!, id: "new-grant" } };
  failedWith(await h.choose(card, "approve", undefined, {}, renewed), "decision-stale");
  for (const option of ["accept-missing", "reply", "cancel", "command", "retry-delegation", "other"])
    failedWith(await h.choose(card, option), "decision-not-allowed");
  for (const fields of [{ taskId: "other" }, { approvalId: "other" }, { decisionDigest: "a".repeat(64) }])
    failedWith(await h.choose(card, "approve", undefined, fields), "decision-stale");
  failedWith(await h.choose(card, "repair", "  "), "invalid-arguments");
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
  const calls = await Promise.all([h.choose(card, "approve", "All criteria passed."), h.choose(card, "approve", "All criteria passed.")]);
  assert.equal(calls.filter(row => row.ok).length, 1, JSON.stringify(calls));
  for (let n = 0; !h.current().closed && n < 200; n++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(h.current().closed, "delivered", h.current().jobs.at(-1)?.detail ?? "writeback pending");
  for (const entry of h.order.integrated!.snapshot.files)
    assert.equal(frozenDigest(await fs.readFile(path.join(h.projectRoot, entry.path))), entry.sha256);
  failedWith(await h.choose(card, "approve"), "decision-stale");
  await h.host.close();
  const restored = new DirectDeliveryService(h.profile);
  try {
    const task = restored.latest(h.projectRoot)!;
    const records = task.decisions.filter(row => row.actor === "mcp");
    assert.equal(records.length, 1);
    assert.equal(records[0]!.id, card.approvalId);
    assert.equal(records[0]!.detail, "All criteria passed.");
    assert.equal(records[0]!.option, "approve");
    assert.ok(Number.isFinite(Date.parse(records[0]!.at)));
    assert.equal(task.activity!.filter(row => row.kind === "decision-mcp").length, 1);
    assert.equal(restored.view(h.projectRoot)!.lastDecision?.actor, "mcp");
    t.diagnostic(JSON.stringify({ projectId: "project", taskId: task.id, card, calls, closed: task.closed, receipt: task.receipt,
      files: task.integrated!.snapshot.files, verification: task.verification, history: task.decisions, activity: task.activity }));
  } finally { restored.dispose(); }
});

test("MCP rechecks authorization after file verification and before the atomic ledger update", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  h.onRead(h.revoke);
  failedWith(await h.choose(h.card(), "approve"), "access-revoked");
  assert.equal(h.current().decisions.length, 1);
  assert.equal(h.current().publication?.decisionId, undefined);
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
});

for (const dependency of ["target", "independent", "owner", "joint"]) {
  for (const timing of ["verification", "commit"]) test("MCP project revocation: " + dependency + " during " + timing, async t => {
    const h = await mcpFixture(t);
    const source = "source-A";
    const projectId = externalPrice.projectId;
    const { scope } = h;
    scope.projects.set(source, projectId);
    scope.roots.set(source, path.join(h.profile, "A"));
    scope.grants.set(source, "signed-source");
    const selection = { ...h.selection, contractScope: h.liveScope() };
    if (dependency === "owner") {
      const shared = new SharedContracts(h.profile);
      try {
        const pin = shared.call({ name: "ans_publish_contract", arguments: { projectId, contractId: "prices",
          version: "v1", body: "price(n)" } }, { ...scope, target: source }, () => undefined);
        assert.ok("digest" in pin);
        shared.call({ name: "ans_bind_contract", arguments: { ...pin, projectId: "project" } }, scope, () => undefined);
        shared.reserve(scope.target, h.current().requestId, scope);
        shared.attach(h.current(), ref => h.edit(value => { value.sharedContract = ref; }));
      } finally { shared.close(); }
    }
    if (dependency === "joint") {
      h.edit(value => {
        const job = value.jobs[0]!;
        job.status = "done";
        const contract = { ...orderPlan([helm]), objectives: [
          objective({ criterionId: "AC-1", workItemId: helm.id, entry: helm.paths.at(-1)!, modules: [externalPrice] })] };
        settlePlanningContract(value, { contract, digest: deriveExecutionContract(contract).contractSha256 }, job.id);
      });
    } else await h.delivery();
    const card = h.card(selection);
    assert.doesNotMatch(JSON.stringify(card), /signed-source|signed-project/);
    const target = dependency === "target" ? scope.target : source;
    let changed = false;
    const revoke = () => {
      if (timing === "verification") scope.projects.delete(target);
      else scope.grants.set(target, "new-signature");
      changed = true;
    };
    let reads = 0;
    if (timing === "commit") {
      // The third card calculation runs in the atomic record callback.
      h.ports.decisionMode = () => { if (++reads === 3) revoke(); return h.mode; };
    } else if (dependency !== "joint") h.onRead(revoke);
    const pending = h.choose(card, "approve", undefined, {}, selection);
    if (timing === "verification" && dependency === "joint") revoke();
    const result = await pending;
    assert.ok(changed);
    if (dependency === "independent") {
      assert.ok(result.ok, JSON.stringify(result));
      for (let n = 0; !h.current().closed && n < 200; n++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(h.current().closed, "delivered");
    } else {
      failedWith(result, "access-revoked");
      assert.equal(h.current().approval?.id, card.approvalId);
      assert.equal(h.current().decisions.some(row => row.actor === "mcp"), false);
      assert.deepEqual(await fs.readdir(h.projectRoot), []);
      scope.projects.set(target, selection.contractScope.projects.get(target)!);
      scope.grants.set(target, "replacement");
      assert.notEqual(h.card().decisionDigest, card.decisionDigest);
      failedWith(await h.choose(card, "approve"), "decision-stale");
    }
    t.diagnostic(JSON.stringify({ dependency, timing, changed, result, decisions: h.current().decisions, closed: h.current().closed }));
  });
}

test("MCP stale approvals, invalid reports and missing proof never queue writeback", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  const original = h.current();
  const changes: ((value: DirectDelivery) => void)[] = [
    value => { value.approval!.details = "changed"; },
    value => { value.approval!.options.pop(); },
    value => { value.contract!.digest = frozenDigest("changed"); },
    value => { value.integrated!.snapshot.id = frozenDigest("different candidate"); },
    value => { value.publication!.digest = frozenDigest("different publish"); },
    value => { value.verification!.rows.pop(); },
    value => { value.verification!.rows[0]!.status = "missing"; },
    value => { value.verification!.rows[0]!.status = "defect"; },
    value => { delete value.verificationEvidence; },
    value => { value.verificationEvidence!.fingerprints["AC-1"] = frozenDigest("changed"); },
    value => { value.acceptedMissing = { ids: ["AC-1"], approvalId: "waiver", candidate: value.verification!.candidate }; },
  ];
  for (const [n, change] of changes.entries()) {
    const card = h.card();
    h.edit(change);
    failedWith(await h.choose(card, "approve"), "decision-stale");
    if (n >= 2) assert.equal((await h.choose(h.card(), "approve")).ok, false);
    h.edit(value => { delete value.acceptedMissing; Object.assign(value, original); });
  }
  h.onRead(() => h.edit(value => { value.verification!.summary = "another result"; }));
  failedWith(await h.choose(h.card(), "approve"), "decision-stale");
  assert.equal(h.current().decisions.length, 1);
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
});

test("MCP yields to a desktop decision signed during asynchronous candidate checks", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  const card = h.card();
  h.onRead(() => {
    const current = h.current();
    h.service.decide(current, card.approvalId, "cancel", "manual", "customer", () => assert.fail());
  });
  failedWith(await h.choose(card, "approve"), "decision-stale");
  assert.equal(h.current().closed, "canceled");
  assert.equal(h.current().decisions.at(-1)?.actor, "customer");
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
});

for (const action of ["approve", "revise"]) test("MCP local execution contract " + action, async t => {
  const h = await mcpFixture(t);
  h.edit(value => {
    const job = value.jobs[0]!;
    job.status = "done";
    const contract = { ...orderPlan([helm]), objectives: ["Check C:\\Private\\token.txt", "api_key=HIDDEN", "/home/private/key", "prompt hidden"] };
    settlePlanningContract(value, { contract, digest: deriveExecutionContract(contract).contractSha256 }, job.id);
  });
  const card = h.card();
  assert.doesNotMatch(JSON.stringify(card), /private|hidden|prompt/i);
  assert.deepEqual(card.options.map(row => row.optionId), ["approve", "revise"]);
  failedWith(await h.choose(card, "revise"), "invalid-arguments");
  assert.ok((await h.choose(card, action, "Check all paths")).ok);
  assert.equal(h.current().decisions.at(-1)?.actor, "mcp");
  assert.equal(h.current().decisions.at(-1)?.option, action);
  t.diagnostic(JSON.stringify({ task: h.current().id, card, decision: h.current().decisions.at(-1) }));
});

for (const action of ["approve-change", "retry-change", "keep-current"]) test("MCP change " + action, async t => {
  const h = await mcpFixture(t);
  const retry = action === "retry-change";
  h.edit(value => {
    value.contract = h.order.contract;
    const job = value.jobs[0]!;
    job.status = retry ? "attention" : "done";
    job.changeId = "change";
    job.contractDigest = value.contract!.digest;
    value.change = { ...h.order.change!, jobId: job.id, status: retry ? "reviewing" : "awaiting-approval" };
    const primary = retry ? "retry-change" : "approve-change";
    value.approval = { id: receiptDigest([job.id, "change"]), kind: "change", summary: "Update", jobId: job.id,
      options: [primary, "keep-current", "cancel"].map(id => ({ id, label: id })), recommendedOption: primary };
  });
  const card = h.card();
  assert.match(JSON.stringify(card.basis.change), /compact-view/);
  assert.equal(card.options.length, 2);
  failedWith(await h.choose(card, "cancel"), "decision-not-allowed");
  if (retry) failedWith(await h.choose(card, action), "invalid-arguments");
  assert.ok((await h.choose(card, action, "Check the update")).ok);
  assert.equal(h.current().decisions.at(-1)?.option, action);
  t.diagnostic(JSON.stringify({ task: h.current().id, card, decision: h.current().decisions.at(-1) }));
});

test("MCP issue retry respects delegation mode, recovery limits, and manual-only actions", async t => {
  const h = await mcpFixture(t);
  h.edit(value => {
    const job = value.jobs[0]!;
    job.status = "attention";
    job.attempt = 1;
    job.detail = "Connection failed bearer HIDDEN";
    job.failures = [{ attempt: 1, at: new Date().toISOString(), detail: job.detail }];
    value.approval = { id: receiptDigest([value.id, job.id, "recovery", 1, 1]), kind: "issue", summary: "Check", jobId: job.id,
      options: ["retry", "revise", "cancel", "accept-missing", "reply"].map(id => ({ id, label: id })), recommendedOption: "retry" };
  });
  const card = h.card();
  assert.match(JSON.stringify(card.basis), /Connection failed/);
  assert.doesNotMatch(JSON.stringify(card), /HIDDEN/);
  assert.deepEqual(card.options.map(row => row.optionId), ["retry", "revise"]);
  h.mode.enabled = false;
  failedWith(await h.choose(card, "retry"), "decision-stale");
  failedWith(await h.choose(h.card(), "retry"), "decision-not-allowed");
  h.mode.enabled = true;
  h.edit(value => { delete value.approval!.recommendedOption; });
  failedWith(await h.choose(h.card(), "retry"), "decision-not-allowed");
  h.edit(value => { value.approval!.recommendedOption = "retry"; });
  assert.ok((await h.choose(h.card(), "retry")).ok);
  assert.equal(h.current().decisions.at(-1)?.actor, "mcp");
});

test("MCP handoff return for repair requires instructions and leaves project untouched", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  const card = h.card();
  failedWith(await h.choose(card, "repair"), "invalid-arguments");
  assert.ok((await h.choose(card, "repair", "Repair the test entry")).ok);
  assert.equal(h.current().verification, undefined);
  assert.equal(h.current().decisions.at(-1)?.option, "repair");
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
});

test("MCP worker retry rejects changed write scope or retained bytes before recording a decision", async t => {
  const h = await mcpFixture(t);
  const worker = h.order.jobs[0]!;
  const binding = worker.workerReceipt!.binding;
  const detail = "Worker 达到应用运行时限（60 分钟），本轮已中止。";
  const file = helm.paths[0]!;
  h.edit(value => {
    value.contract = h.order.contract;
    value.decisions.push({ actor: "customer", id: "fixture", option: "approve", at: new Date().toISOString() });
    value.base = h.order.base;
    value.integrated = { snapshot: value.base!, itemIds: [] };
    const job: DirectJob = { ...worker, binding, workerReceipt: undefined, tests: undefined, status: "attention", sent: true,
      failures: [{ detail, attempt: 1, at: new Date().toISOString() }], detail,
      writes: [{ id: "write", path: file, digest: frozenDigest(JSON.stringify(file)), outcome: "succeeded" }] };
    value.jobs = [job];
    value.approval = { kind: "issue", summary: "Worker timeout", jobId: job.id, recommendedOption: "retry",
      id: receiptDigest([value.id, job.id, "recovery", 1, 1]), options: [{ id: "retry", label: "Retry" }] };
  });
  const read = h.card();
  h.edit(value => { value.jobs[0]!.binding!.paths = ["elsewhere"]; });
  failedWith(await h.choose(read, "retry"), "decision-stale");
  failedWith(await h.choose(h.card(), "retry"), "delivery-decision-rejected");
  h.edit(value => { value.jobs[0]!.binding = binding; });
  await fs.writeFile(path.join(binding.workspaceRoot, file), "unexpected");
  failedWith(await h.choose(h.card(), "retry"), "delivery-decision-rejected");
  assert.equal(h.current().decisions.length, 1);
});

test("MCP writeback recovery requires the original signed full pass and still uses the publication port", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  h.edit(value => {
    const id = value.approval!.id;
    value.publication!.decisionId = id;
    value.decisions.push({ id, actor: "customer", at: new Date().toISOString(), option: "approve" });
    const job: DirectJob = { id: "writeback", attempt: 1, kind: "delivery", role: "execution", title: "deliver", status: "attention",
      failures: [{ detail: "busy", attempt: 1, at: new Date().toISOString() }], contractDigest: value.contract!.digest };
    value.jobs.push(job);
    value.approval = { id: receiptDigest([value.id, job.id, "recovery", 1, 1]), kind: "issue", jobId: job.id,
      summary: "Writeback", options: [{ id: "retry", label: "Continue" }] };
  });
  const original = h.current();
  h.edit(value => { value.verification!.rows.pop(); });
  failedWith(await h.choose(h.card(), "retry"), "decision-not-allowed");
  h.edit(value => { value.verification = original.verification; value.publication!.decisionId = "invalid"; });
  failedWith(await h.choose(h.card(), "retry"), "delivery-decision-rejected");
  assert.deepEqual(await fs.readdir(h.projectRoot), []);
  h.edit(value => { value.publication = original.publication; });
  assert.ok((await h.choose(h.card(), "retry")).ok);
  for (let n = 0; !h.current().closed && n < 200; n++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(h.current().closed, "delivered");
  assert.equal(h.current().decisions.at(-1)?.actor, "mcp");
  t.diagnostic(JSON.stringify({ task: h.current().id, decision: h.current().decisions.at(-1), closed: h.current().closed,
    receipt: h.current().receipt, verification: h.current().verification }));
});

test("MCP verification timeout respects the due time, basis, second-attempt diagnosis and customer-only retry", async t => {
  const h = await mcpFixture(t);
  await h.delivery();
  const timeout = (attempt: number, at: string, drift = false) => h.edit(value => {
    const job = value.jobs.at(-1)!;
    const rows = value.verification!.rows;
    const checks = rows.map(row => ({ criterionId: row.id, evidence: [...row.evidence!].sort(), missing: [], retestPaths: [] }))
      .sort((a, b) => a.criterionId.localeCompare(b.criterionId));
    const basis = receiptDigest([value.integrated!.snapshot.id, value.contract!.digest, checks]);
    delete value.verification;
    delete value.verificationEvidence;
    delete value.publication;
    Object.assign(job, { status: "attention", attempt, turnId: "turn-" + attempt, sent: true, detail: "first byte timeout",
      verificationDraft: { basis: drift ? "changed" : basis, rows: [] } });
    job.failures = [];
    for (let n = 1; n <= attempt; n++) {
      job.attempt = n;
      job.failures.push({ detail: job.detail!, at, attempt: n });
      const record = timeoutRecord(value, job, { errorCode: "MODEL_REQUEST_RETRY_EXHAUSTED", outcome: "failed",
        timeoutKind: "first-byte", replaySafe: true, attempts: 3 });
      assert.equal(record?.count, n);
      storeTimeout(job, record);
    }
    value.approval = { kind: "issue", id: receiptDigest([value.id, job.id, "recovery", attempt, attempt]), jobId: job.id,
      summary: "Timeout", recommendedOption: attempt > 1 ? "repair-investigate" : "retry",
      options: [{ id: "retry", label: "Retry", requiresDetail: attempt > 1 },
        ...(attempt === 2 ? [{ id: "repair-investigate", label: "Diagnose", requiresDetail: true }] : [])] };
  });
  const original = h.current();
  timeout(1, new Date(Date.now() + 60000).toISOString());
  failedWith(await h.choose(h.card(), "retry"), "delivery-decision-rejected");
  h.edit(value => Object.assign(value, original));
  timeout(1, new Date(0).toISOString(), true);
  failedWith(await h.choose(h.card(), "retry"), "delivery-decision-rejected");
  h.edit(value => Object.assign(value, original));
  timeout(2, new Date(0).toISOString());
  failedWith(await h.choose(h.card(), "retry", "manual"), "decision-not-allowed");
  failedWith(await h.choose(h.card(), "repair-investigate"), "invalid-arguments");
  assert.ok((await h.choose(h.card(), "repair-investigate", "Check service availability")).ok);
  failedWith(await h.choose(h.card(), "retry", "manual"), "decision-not-allowed");
});

import { exploreEvidence, type ExploreRequest } from "../../app/desktop/direct-delivery-explore-evidence.ts";

for (const limit of ["file-limit", "request-limit"] as const)
test("VF E3 · rebuild proof from a complete frozen script and verify supplied joint citations · " + limit, async t => {
  const { order, saved, job, proofs, entry, checked, bundle, port, project, snapshot, script } = await jointFixture(t, "node", false, limit);
  order.decisions.push({ id: "isolated", option: "approve", actor: "customer", at: new Date().toISOString() });
  const old = checked.find(row => row.path === entry)!;
  assert.equal(old.textOmission, limit);
  assert.ok(proofs()[0]!.missing.length);
  const inputs = { checked, candidate: snapshot, project, dependencyInstalls: [], artifactEvidence: {},
    withArtifacts: (rows: ReturnType<typeof proofs>) => verification.attachCommandArtifactEvidence(order, rows, [], []) };
  const build = () => exploreEvidence(order, inputs, port, bundle, currentWork);
  const partial = await exploreEvidence(order, inputs, { readCandidate: async () => ({
    ok: true, value: [{ ...old, textOmission: undefined, text: script.slice(-180) }],
  }) }, bundle, currentWork);
  assert.ok(partial.proofs[0]!.missing.length);
  const view = await build();
  assert.equal(view.checked.find(file => file.path === entry)!.text, script);
  assert.equal(old.textOmission, limit);
  assert.notEqual(view.proofs[0]!.fingerprint, proofs()[0]!.fingerprint);
  assert.deepEqual(view.proofs[0]!.missing, []);
  const first = view.page(4096);
  assert.doesNotMatch(JSON.stringify(first.data), /assert\.equal|price\(\.\.\.args\)|balance/);
  const items = ["AC-1"];
  const read: ExploreRequest = { op: "read", items, id: view.entries.find(e => e.path === entry)!.id!, line: limit === "file-limit" ? 2 : 1 };
  const mod: ExploreRequest = { op: "read", items, id: view.entries.find(e => e.path === "price.cjs")!.id! };
  const receipt: ExploreRequest = { op: "receipt", items, id: view.entries.find(e => e.entry === entry)!.id! };
  const citations = { path: "price.cjs", implementation: "n => n * 3", call: "price(...args)",
    assertion: "assert.equal(state.balance, 18)", output: 'price.cjs","args":[4],"result":12' };
  const report = () => ({ candidate: snapshot.id, summary: "checked", rows: [
    { id: "AC-1", status: "pass" as const, detail: JSON.stringify([citations]) }] });
  const sent = view.take([read, mod, receipt], first.issued, 4096);
  assert.equal(sent.seen.length, 3);
  const seen = [...first.seen, ...sent.seen];
  const restored = await build();
  assert.equal(restored.fingerprint, view.fingerprint);
  const valid = report();
  restored.validate(valid, JSON.parse(JSON.stringify(seen)), true);
  assert.equal(valid.rows[0]!.status, "pass");
  for (const fragment of sent.seen) assert.throws(() => restored.validate(report(), seen.filter(s => s !== fragment), true));
  const corrupt = structuredClone(seen);
  corrupt.at(-1)!.digest = "forged";
  assert.throws(() => restored.validate(report(), corrupt, true));
  const moved = structuredClone(seen);
  moved.at(-1)!.offset++;
  assert.throws(() => restored.validate(report(), moved, true));
  const stale = report();
  restored.validate(stale, seen, false);
  assert.equal(stale.rows[0]!.status, "missing");
  citations.output += "forged";
  const forged = report();
  restored.validate(forged, seen, true);
  assert.equal(forged.rows[0]!.status, "missing");
  assert.equal(view.take([{ ...receipt, items: ["AC-2"] }], first.issued, 1024).seen.length, 0);
  job.tests = [{ ...saved, output: { ...saved.output!, stdoutTruncated: true } }];
  const changed = await build();
  assert.notEqual(view.fingerprint, changed.fingerprint);
  assert.ok(changed.proofs[0]!.missing.length);
  assert.equal(changed.take([receipt], first.issued, 1024).seen.length, 0);
});

test("VF E2 · local joint pagination, literal search and receipt isolation", async t => {
  const { order, checked, project, snapshot, port, entry } = await jointFixture(t, "python");
  order.decisions.push({ id: "isolated", option: "approve", actor: "customer", at: new Date().toISOString() });
  const inputs = { project, candidate: snapshot, checked, artifactEvidence: {}, dependencyInstalls: [],
    withArtifacts: (rows: ReturnType<typeof verification.candidateProofs>) => rows };
  const view = await exploreEvidence(order, inputs, port, { sources: [], evidence: [], current: currentWork,
    accepts: () => false }, currentWork);
  let page = view.page(500);
  const issued: string[] = [];
  const items = ["AC-1"];
  assert.ok(page.issued.length < view.entries.length);
  for (let n = 0; n < 8; n++) {
    issued.push(...page.issued);
    const next = (page.data[0] as { next?: ExploreRequest }).next;
    if (!next) break;
    page = view.take([next], issued, 500);
  }
  assert.deepEqual(issued, view.entries.map(e => e.id));
  const id = view.entries.find(e => e.path === entry)!.id!;
  const receipt = view.entries.find(e => e.entry === entry)!.id!;
  const result = view.take([{ op: "search", id, query: "module['price']", items },
    { op: "search", id, query: ".*", items }, { op: "receipt", id: receipt, items },
    { op: "read", id: receipt, items }], issued, 4096);
  assert.equal(result.seen.length, 3);
  assert.deepEqual((result.data as { hits?: unknown[] }[]).slice(0, 2).map(r => r.hits!.length), [1, 0]);
  assert.equal((result.data[2] as { stdoutTruncated: boolean }).stdoutTruncated, false);
  assert.throws(() => view.take([{ op: "list", items, id: "index" }], issued, -1));
});

for (const language of ["node", "python"] as const)
test("VF E3b · ordinary pass requires implementation, assertion and execution result · " + language, async t => {
  const { order, checked, project, snapshot, entry, port } = await jointFixture(t, language, false, "ordinary");
  const view = await exploreEvidence(order, { project, candidate: snapshot, checked, dependencyInstalls: [], artifactEvidence: {},
    withArtifacts: rows => rows }, port, undefined, currentWork);
  const page = view.page(4096);
  const sent = view.take(view.entries.map(e => ({ op: e.kind === "receipt" ? "receipt" : "read", id: e.id!, items: ["AC-1"] })),
    page.issued, 16000);
  const seen = [...page.seen, ...sent.seen];
  const find = (name: string) => (sent.data as { id: string; text: string }[]).find(row =>
    row.id === view.entries.find(e => name ? e.path === name : e.entry === entry)!.id)!;
  const source = find(language === "node" ? "price.cjs" : "price.py");
  const script = find(entry);
  const receipt = find("");
  const decoy = find("other.test.js");
  const strong = [{ id: source.id, quote: source.text.trim() }, { id: script.id, quote: script.text.split("\n").find(s => s.startsWith("assert"))! },
    { id: receipt.id, quote: receipt.text.split("\n")[1]! }];
  const weak = [{ id: decoy.id, quote: decoy.text }, { id: script.id, quote: script.text.split("\n").find(s => s.startsWith("if"))! },
    { id: receipt.id, quote: receipt.text.split("\n")[0]! }];
  const report = { candidate: snapshot.id, summary: "checked", rows: [{ id: "AC-1", status: "pass" as const, detail: "balance" }] };
  const validate = (entries: typeof strong) => view.validate(report, seen, true, { "AC-1": entries });
  for (let i = 0; i < weak.length; i++) assert.throws(() => validate(strong.with(i, weak[i]!)));
  for (const quote of ["assert real()", "assert fiction()"])
    assert.throws(() => validate(strong.with(1, { id: script.id, quote })));
  assert.throws(() => validate(weak));
  validate(strong);
  assert.equal(report.rows[0]!.status, "pass");
});

function verificationDiscovery(extra = "", ambiguous = false) {
  const root = path.resolve(os.tmpdir(), "isolated-direct");
  const moduleText = "def double(n): return n * 2\n";
  const script = "import unittest\nfrom number import double\nclass Suite(unittest.TestCase):\n    def test_double(self): self.assertEqual(double(3), 6)\n" + extra;
  const files = [["number.py", moduleText], ["test/test_number.py", script]];
  if (ambiguous) files.push(["test/test_other.py", script]);
  const checked = files.map(([file, text]) => ({ path: file!, text: text!, size: Buffer.byteLength(text!), sha256: frozenDigest(text!) }));
  const paths = checked.map(file => file.path);
  const item = { ...helm, paths };
  const plan = orderPlan([item]);
  const contractDigest = deriveExecutionContract(plan).contractSha256;
  const inputs = checked.map(({ path, sha256 }) => ({ path, sha256 }));
  const binding = { projectRoot: root, deliveryId: "task", operationId: "worker", taskId: "worker", workspaceRoot: path.join(root, "worker"),
    baseId: "worker-base", paths };
  const argv = ["python", "-m", "unittest", "discover", "-s", "test", "-v"];
  const observation: DirectSelfTest = { turnId: "turn", toolCallId: "call", roleId: item.roleId, cwd: binding.workspaceRoot, argv,
    outcome: { exitCode: 0 }, process: { started: true, transport: { kind: "direct", executable: path.resolve(root, "python"), argv: argv.slice(1) } },
    reviewedBy: "fixture", writeAuditPassed: true, strictAudit: { status: "passed", digest: frozenDigest("fixture") }, profile: "worker-test/v1",
    inputs, inputPath: "", inputSha256: "", commandEvidence: { entries: [] },
    output: { stdout: "", stderr: "test_double (test_number.Suite.test_double) ... ok\r\n\r\n------\r\nRan 1 test in 0.01s\r\n\r\nOK\r\n",
      stderrTruncated: false, stdoutTruncated: false } };
  const common = { status: "done" as const, title: "fixture", role: item.roleId, attempt: 1, contractDigest, baseId: binding.baseId };
  const assignment: DirectJob = { ...common, id: "assignment", kind: "assignment", itemIds: [item.id] };
  const worker: DirectJob = { ...common, id: "worker", kind: "worker", itemId: item.id, binding, turnId: observation.turnId, tests: [observation],
    writes: inputs.map(file => ({ id: file.path, path: file.path, outcome: "succeeded", digest: file.sha256 })),
    workerReceipt: { id: "receipt", binding: structuredClone(binding), changes: inputs.map(file => ({ path: file.path, before: null, after: file.sha256 })) } };
  const snapshot = { id: receiptDigest(inputs), operationId: "integrate", files: checked };
  const order: DirectDelivery = { id: "task", runtime: "claude", projectRoot: root, identity: "isolated", requestId: "request",
    jobs: [assignment, worker, { ...common, id: "integrate", kind: "integration", workerIds: [worker.id] }],
    contract: { value: plan, digest: contractDigest, decisionId: "contract" }, inputs: [], decisions: [], selfTestProfile: "worker-test/v1",
    base: { id: "project-base", operationId: "initial", files: [] }, integrated: { snapshot, itemIds: [item.id] } };
  const checks = () => sessionChecks(order, snapshot, checked, "verified-file-port-readback", undefined, 2);
  return { order, worker, assignment, checks, checked, snapshot, observation };
}

test("V2 legacy discovery binds one authorized script, the complete named run and the current assignment without rewriting observations", () => {
  const { order, snapshot, observation, checked, checks } = verificationDiscovery();
  const before = receiptDigest(order);
  assert.equal(sessionChecks(order, snapshot, checked)[0]!.proofs.length, 0);
  const execution = checks()[0]!.proofs[0]!.execution!;
  assert.deepEqual(execution.derived, { channel: "stderr", line: 1, end: 6, sha256: checked[1]!.sha256 });
  assert.equal(execution.stderrDigest, frozenDigest(observation.output!.stderr));
  assert.equal(execution.receiptDigest, receiptDigest(observation));
  assert.equal(receiptDigest(order), before);
  for (const fixture of [verificationDiscovery("", true), verificationDiscovery("def load_tests(loader, tests, pattern): return tests\n")])
    assert.equal(fixture.checks()[0]!.proofs.length, 0);
  for (const change of [
    { output: { ...observation.output!, stderr: "OK" } },
    { output: { ...observation.output!, stderr: observation.output!.stderr.replace("Ran 1", "Ran 2") } },
    { output: { ...observation.output!, stderr: observation.output!.stderr.replace("Suite.", "Other.") } },
    { output: { ...observation.output!, stdoutTruncated: true } }, { output: { ...observation.output!, stderrTruncated: true } },
    { turnId: "wrong" }, { roleId: "wrong" }, { workItemId: "wrong" }, { reviewedBy: "" }, { cwd: order.projectRoot },
    { process: { started: true, transport: { ...observation.process!.transport!, argv: ["-c", "print('OK')"] } } },
    { process: { started: true, transport: { ...observation.process!.transport!, executable: process.execPath } } },
    { inputs: observation.inputs!.slice(1) }, { writeAuditPassed: false }, { strictAudit: undefined }, { outcome: { exitCode: 1 } },
  ]) {
    const fixture = verificationDiscovery();
    Object.assign(fixture.observation, change);
    assert.deepEqual(fixture.checks()[0]!.proofs, []);
    assert.deepEqual(fixture.checks()[0]!.retestPaths, [execution.entry]);
  }
  const stale = verificationDiscovery();
  stale.assignment.baseId = "wrong";
  assert.deepEqual(stale.checks()[0]!.proofs, []);
  const explicit = verificationDiscovery();
  explicit.observation.commandEvidence = { entries: [explicit.observation.inputs![1]!] };
  explicit.observation.inputPath = execution.entry;
  explicit.observation.inputSha256 = checked[1]!.sha256;
  assert.equal(explicit.checks()[0]!.proofs[0]!.execution?.derived, undefined);
});

function sessionItem(id: string): DirectSessionSubmission {
  return { id, status: "pass", detail: "real implementation and test", basisDigest: frozenDigest(id),
    refs: [{ id: "impl", use: "implementation" }, { id: "assert", use: "assertion" }, { id: "result", use: "result" }] };
}

test("V2 rejects partial or mismatched settlement, replays in contract order and separates its digest from legacy publications", () => {
  const { order, checks, snapshot } = verificationDiscovery();
  const proofs = checks();
  const entries = proofs.map(check => sessionItem(check.criterionId));
  const assess = (items: DirectSessionSubmission[], summary = "checked", partial = false) =>
    sessionVerificationReport(order, proofs, items, summary, partial);
  assert.throws(() => assess(entries.slice(1)));
  assert.throws(() => assess(entries, " "));
  assert.throws(() => assess([...entries, entries[0]!]));
  assert.throws(() => assess([{ ...entries[0]!, refs: entries[0]!.refs.slice(1) }], "one", true));
  assert.throws(() => assess([{ ...entries[0]!, status: "defect", repairPaths: ["../unrelated"] }], "one", true));
  const first = assess([entries[0]!], "one", true);
  assert.deepEqual(first.rows[0]!.evidence, proofs[0]!.proofs.map(row => row.id));
  const report = assess([...entries].reverse());
  assert.deepEqual(report.rows.map(row => row.id), entries.map(row => row.id));
  const legacy = { candidate: report.candidate, summary: report.summary, rows: report.rows };
  assert.equal(deliveryVerificationDigest(legacy, null), receiptDigest([legacy, null]));
  const digest = deliveryVerificationDigest(report, null);
  assert.notEqual(digest, receiptDigest([report, null]));
  order.verification = report;
  order.verificationEvidence = { contractDigest: order.contract!.digest, session: report.session, rows: report.rows, fingerprints: criterionFingerprints(proofs) };
  order.publication = { digest: frozenDigest("publication"), reportDigest: digest,
    snapshot: { baselineId: order.base!.id, candidateId: snapshot.id, digest: frozenDigest("preview"), changes: [] } };
  const audit = { id: "audit", role: "verification", kind: "verification" as const, status: "done" as const, attempt: 1, title: "review",
    contractDigest: order.contract!.digest, baseId: snapshot.id, verificationVersion: 2 as const,
    exploration: { version: 2, attempt: 1, rows: report.rows, summary: report.summary, fingerprint: frozenDigest("scope") } };
  order.jobs.push(audit);
  assert.equal(verificationFormat(order), "v2");
  assert.equal(reusableVerificationRows(order, proofs).length, proofs.length);
  assert.deepEqual(reusableVerificationRows(order, [{ ...proofs[0]!, joint: true }]), []);
  for (const property of ["verificationVersion", "exploration"]) {
    const clone = structuredClone(order);
    Reflect.deleteProperty(clone.jobs.at(-1)!, property);
    assert.equal(verificationFormat(clone), "invalid");
  }
  for (const property of ["session", "rows"]) {
    const clone = structuredClone(order);
    Reflect.deleteProperty(clone.verification!, property);
    assert.equal(verificationFormat(clone), "invalid");
  }
  order.verification.session!.submissions[0]!.basisDigest = frozenDigest("substituted");
  assert.equal(verificationFormat(order), "invalid");
});

test("V2 joint verification binds an actual invocation and cannot substitute an ordinary check", async t => {
  const { order, job, saved, checked, snapshot } = await jointFixture(t, "node");
  job.writes = job.workerReceipt!.changes.map(change => ({ id: change.path, path: change.path, digest: change.after!, outcome: "succeeded" }));
  order.jobs.unshift({ id: "assignment", title: "fixture", role: "execution", kind: "assignment", status: "done",
    attempt: 1, contractDigest: job.contractDigest, itemIds: [job.itemId!], baseId: job.baseId });
  const declarations = jointDeclarations(order.contract!.value);
  const check = (verified: Set<DirectSelfTest>) => sessionChecks(order, snapshot, checked, "verified-file-port-readback", { declarations, verified }, 2);
  assert.equal(check(new Set())[0]!.proofs.length, 0);
  const proofs = check(new Set([saved]));
  assert.ok(proofs[0]!.proofs[0]!.execution);
  const item = sessionItem("AC-1");
  const assess = () => sessionVerificationReport(order, proofs, [item], "joint", true);
  assert.throws(assess);
  item.refs.push({ id: "call", use: "call" });
  assert.equal(assess().rows[0]!.status, "pass");
});

test("V2 migration requires an authenticated original card and remains single-use across ledger restart", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-migration-check-"));
  const project = path.join(root, "project");
  await fs.mkdir(project);
  let service = new DirectDeliveryService(root);
  t.after(async () => {
    service.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  const input = { id: "migration", text: "original verification" };
  existingDelivery(root, project, "fixture", input);
  const created = service.start(project, "fixture", "claude", input);
  const fingerprint = frozenDigest("legacy fingerprint");
  const approvalId = receiptDigest([created.id, "audit", "recovery", 2, 2]);
  const detail = "Verification stopped after repeated requests or replies without progress.";
  const trace = Array.from({ length: 8 }, (_, index) => ({
    attempt: Math.floor(index / 4) + 1, round: index + 1, bytes: 450, count: 0, from: 0, accepted: [], elapsed: 100,
    responseBytes: 2, responseDigest: receiptDigest(["{}"]),
  }));
  const old = { version: 1, attempt: 2, deadline: Date.now() - 60_000, corrections: 4, stalled: 4, trace, seen: [], rows: [], fingerprint };
  const original = service.modify(created, value => {
    const fixture = verificationDiscovery();
    value.integrated = fixture.order.integrated;
    value.contract = fixture.order.contract;
    value.base = fixture.order.base;
    value.approval = { id: approvalId, kind: "issue", jobId: "audit", summary: detail, options: [{ id: "retry", label: "retry" }] };
    const audit: DirectJob = { id: "audit", role: "verification", kind: "verification", status: "attention", attempt: 2, title: "review",
      contractDigest: value.contract!.digest, baseId: value.integrated!.snapshot.id, detail, corrections: 3,
      verificationDraft: { basis: frozenDigest("old basis"), rows: [] },
      failures: [1, 2].map(attempt => ({ attempt, at: new Date().toISOString(), detail, timeout: null })) };
    value.jobs = [Object.assign(audit, { exploration: old })];
  });
  const eligible = (value: DirectDelivery) => DirectDeliveryService.verifierMigration(value, value.jobs[0]!);
  assert.equal(eligible(original), true);
  assert.deepEqual(DirectDeliveryService.mcpChoices(original).map(choice => choice.id), ["retry"]);
  for (const corrupt of [
    (value: DirectDelivery) => { value.approval!.options[0]!.requiresDetail = true; },
    (value: DirectDelivery) => { value.jobs[0]!.lease = "in-flight"; },
    (value: DirectDelivery) => { value.approval!.id = "stale"; },
    (value: DirectDelivery) => { Object.assign(value.jobs[0]!.failures![1]!, { recoveryBlocked: true }); },
    (value: DirectDelivery) => { Object.assign(value.jobs[0]!.failures![1]!, { timeout: { count: 2 } }); },
    (value: DirectDelivery) => { Object.assign(value.jobs[0]!, { exploration: { ...old, trace: [] } }); },
    (value: DirectDelivery) => { Object.assign(value.jobs[0]!, { exploration: { ...old, received: "{}" } }); },
  ]) {
    const clone = structuredClone(original);
    corrupt(clone);
    assert.equal(eligible(clone), false);
    assert.deepEqual(DirectDeliveryService.mcpChoices(clone), []);
  }
  const decide = (digest: string, granted = true) => service.decide(original, approvalId, "retry", "", "mcp",
    () => assert.fail("not a repair"), () => granted, digest);
  assert.throws(() => decide("other"));
  assert.throws(() => decide(fingerprint, false));
  assert.throws(() => service.retry(original, "audit"));
  assert.equal(service.current(project)!.decisions.length, 0);
  const queued = decide(fingerprint);
  assert.equal(queued.jobs.length, 1);
  assert.equal(queued.jobs[0]!.status, "queued");
  assert.equal(queued.jobs[0]!.attempt, 2);
  assert.deepEqual(queued.jobs[0]!.verifierMigration?.legacy, old);
  assert.deepEqual(queued.jobs[0]!.failures, original.jobs[0]!.failures);
  assert.deepEqual(queued.integrated, original.integrated);
  assert.throws(() => decide(fingerprint));
  service.dispose();
  service = new DirectDeliveryService(root);
  assert.throws(() => decide(fingerprint));
  const restored = service.current(project)!;
  assert.equal(restored.decisions.length, 1);
  assert.equal(restored.decisions[0]!.actor, "mcp");
  assert.equal(eligible(restored), false);
  assert.deepEqual(restored.jobs, queued.jobs);
});

// Synthetic ledger metadata, never a project or a real authorization. The host
// separately reopens page bytes. The old read failures had no persisted args.
function readRetryFixture(taskId = "task") {
  const { order } = verificationDiscovery();
  order.id = taskId;
  const candidateId = order.integrated!.snapshot.id;
  const priorId = receiptDigest([taskId, "review", "recovery", 2, 2]);
  const cardId = receiptDigest([taskId, "review", "recovery", 3, 3]);
  const stopped = "Verification stopped after repeated requests or replies without progress.";
  const feedback = "Invalid evidence request or unseen citation";
  const detail = stopped + "\n" + feedback;
  const now = Date.now();
  const legacy = { version: 1, attempt: 2, deadline: now - 1000, fingerprint: frozenDigest("old scope"),
    rows: [], seen: [], stalled: 4, corrections: 4, trace: Array.from({ length: 8 }, (_, index) => ({
      attempt: Math.floor(index / 4) + 1, round: index + 1, bytes: 240, from: 0, count: 0, elapsed: 100,
      accepted: [], responseBytes: 2, responseDigest: receiptDigest(["{}"]),
    })) };
  const pending = order.contract!.value.acceptance.map(row => row.id);
  const binding = { version: 2, projectId: order.identity, taskId, revisionId: null, candidateId, jobId: "review", attempt: 3 };
  const rejected = JSON.stringify({ saved: [], pending, next: "inspect", field: "verify_read", reason: feedback, action: "retry" });
  const calls = ["list", "reject", "read", "reject", "reject", "receipt", "reject"].map((operation, index) => {
    const callId = "call-" + index;
    const digest = frozenDigest("request-" + index);
    if (operation === "reject") return { callId, digest, tool: "verify_read", ok: false, message: rejected, result: receiptDigest(rejected) };
    const page = { callId, binding: frozenDigest("binding"), ref: "page-" + index, digest: frozenDigest("page-" + index),
      request: { op: operation } };
    return { callId, digest, tool: "verify_" + operation, ok: true, result: frozenDigest("response-" + index), page, delivered: true };
  });
  const state = { version: 2, binding, attempt: 3, feedback, corrections: 4, stalled: 1, deadline: now + 550_000,
    fingerprint: frozenDigest("current scope"), calls, delivered: calls.flatMap(call => call.page ?? []),
    rows: [], submissions: [], pending, seal: "" };
  state.seal = receiptDigest({ ...state, seal: undefined });
  const job: DirectJob = { id: "review", role: "verification", title: "review", kind: "verification", attempt: 3, status: "attention",
    verificationVersion: 2, corrections: 3, baseId: candidateId, turnId: "completed-turn", detail, contractDigest: order.contract!.digest,
    verifierMigration: { version: 2, approvalId: priorId, attempt: 2, fingerprint: legacy.fingerprint, legacy },
    failures: [1, 2, 3].map(attempt => ({ attempt, at: new Date(now - (3 - attempt) * 1000).toISOString(),
      detail: attempt === 3 ? detail : stopped, timeout: null })) };
  order.jobs = [Object.assign(job, { exploration: state })];
  order.decisions = [{ id: priorId, actor: "mcp", option: "retry", at: new Date(now - 500).toISOString() }];
  order.approval = { id: cardId, kind: "issue", jobId: job.id, summary: "review", details: detail, options: [{ id: "retry", label: "Retry" }] };
  return { order, job, state, cardId, legacy };
}

test("Read retry M1–M2 rejects inconsistent archives even when an unrelated recommendation is injected", () => {
  const fixture = readRetryFixture();
  assert.ok(DirectDeliveryService.verifierReadRetry(fixture.order, fixture.job));
  assert.deepEqual(DirectDeliveryService.mcpChoices(fixture.order).map(row => row.id), ["retry"]);
  type Fixture = ReturnType<typeof readRetryFixture>;
  const damage: ((fixture: Fixture) => void)[] = [
    ({ state }) => { state.calls.reverse(); },
    ({ state }) => { state.delivered.reverse(); },
    ({ state }) => { state.calls[1]!.digest = ""; },
    ({ state }) => { state.calls[1]!.result = frozenDigest("wrong"); },
    ({ state }) => { state.calls[1]!.tool = "verify_submit"; },
    ({ state }) => { state.calls[1]!.callId = state.calls[0]!.callId; },
    ({ state }) => { state.calls[1]!.delivered = true; },
    ({ state }) => { state.calls[0]!.delivered = false; },
    ({ state }) => { state.calls.pop(); },
    ({ state }) => { state.calls[1]!.message = "{"; state.calls[1]!.result = receiptDigest("{"); },
    ({ state }) => { state.pending.pop(); },
    ({ state }) => { state.binding.taskId = "other"; },
    ({ state }) => { state.feedback = "other"; },
    ({ state }) => { state.stalled = 4; },
    ({ state }) => { state.corrections = 2; },
    ({ state }) => { state.deadline = 1; },
    ({ order }) => { order.approval!.id = receiptDigest([order.approval!.id, "diagnosis"]); },
    ({ order }) => { order.approval!.options[0]!.requiresDetail = true; },
    ({ order }) => { order.decisions[0]!.actor = "delegated"; },
    ({ order }) => { order.decisions[0]!.at = new Date(0).toISOString(); },
    ({ order }) => { order.decisions[0]!.option = "revise"; },
    ({ order }) => { order.decisions[0]!.id = "wrong"; },
    ({ order }) => { order.jobs.push({ ...order.jobs[0]!, id: "conflict", status: "queued" }); },
    ({ order }) => { order.verification = { candidate: order.integrated!.snapshot.id, summary: "done", rows: [] }; },
    ({ legacy }) => { legacy.trace.pop(); },
    ({ job }) => { delete job.verifierMigration; },
    ({ job }) => { delete job.verificationVersion; },
    ({ job }) => { job.lease = "active"; },
    ({ job }) => { job.sent = true; },
    ({ job }) => { job.response = "in flight"; },
    ({ job }) => { job.failures!.at(-1)!.detail = "not the same failure"; },
    ({ job }) => { Object.assign(job.failures!.at(-1)!, { timeout: { count: 2 } }); },
    ({ job }) => { Object.assign(job.failures!.at(-1)!, { recoveryBlocked: true }); },
    ({ job }) => { Object.assign(job.failures!.at(-2)!, { recoveryBlocked: true }); },
  ];
  for (const [index, corrupt] of damage.entries()) {
    const copy = structuredClone(fixture);
    copy.order.approval!.recommendedOption = "retry";
    corrupt(copy);
    copy.state.seal = receiptDigest({ ...copy.state, seal: undefined });
    assert.equal(DirectDeliveryService.verifierReadRetry(copy.order, copy.job), false, "corruption " + index);
    assert.deepEqual(DirectDeliveryService.mcpChoices(copy.order), [], "corruption " + index);
  }
  fixture.state.seal = frozenDigest("tampered");
  assert.equal(DirectDeliveryService.verifierReadRetry(fixture.order, fixture.job), false);
});

test("Read retry M3 stores exactly one MCP decision, original evidence and one queued job across competing ledger handles and restart", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-read-retry-"));
  const project = path.join(root, "project");
  await fs.mkdir(project);
  let service = new DirectDeliveryService(root);
  const competitor = new DirectDeliveryService(root);
  t.after(async () => {
    competitor.dispose();
    service.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  const input = { id: "read-retry", text: "original review" };
  existingDelivery(root, project, "isolated", input);
  const created = service.start(project, "isolated", "claude", input);
  const { order, job, state, cardId } = readRetryFixture(created.id);
  const original = service.modify(created, current => {
    Object.assign(current, order, { projectRoot: project, requestId: created.requestId });
  });
  const other = competitor.current(project)!;
  const refuse = () => assert.fail("unexpected issue fallback");
  assert.throws(() => service.retry(original, job.id));
  assert.throws(() => service.decide(original, cardId, "reply", "resume", "customer", refuse), /cannot authorize/);
  assert.throws(() => service.decide(original, cardId, "retry", "", "delegated", refuse, undefined, state.seal));
  assert.throws(() => service.decide(original, cardId, "retry", "", "mcp", refuse, () => false, state.seal));
  assert.throws(() => service.decide(original, cardId, "retry", "", "mcp", refuse, () => true, job.verifierMigration!.fingerprint));
  assert.deepEqual(service.current(project)!.decisions, original.decisions);
  const queued = service.decide(original, cardId, "retry", "", "mcp", refuse, () => true, state.seal);
  assert.throws(() => competitor.decide(other, cardId, "retry", "", "mcp", refuse, () => true, state.seal));
  assert.equal(queued.approval, undefined);
  assert.equal(queued.jobs.length, 1);
  const retry = queued.jobs[0]!;
  assert.equal(retry.status, "queued");
  assert.equal(retry.attempt, 3);
  assert.equal(retry.turnId, undefined);
  assert.deepEqual(retry.verifierMigration, job.verifierMigration);
  assert.deepEqual(retry.failures, job.failures);
  assert.deepEqual(retry.verifierReadRetry?.previous, state);
  assert.equal(retry.verifierReadRetry?.approvalId, cardId);
  assert.deepEqual(queued.decisions.at(-1)!.verifierReadRetry, { jobId: job.id, seal: state.seal });
  assert.equal(retry.verifierReadRetry?.attempt, 3);
  assert.equal(retry.verifierReadRetry?.turnId, job.turnId);
  assert.equal(retry.verifierReadRetry?.deadline, undefined);
  service.dispose();
  service = new DirectDeliveryService(root);
  assert.deepEqual(service.current(project)!.jobs, queued.jobs);
  assert.throws(() => service.decide(original, cardId, "retry", "", "mcp", refuse, () => true, state.seal));

  // Simulate the publication boundary, including a legacy digest recomputed
  // after a marker was lost. Neither copy can stand in for the other.
  const published = structuredClone(queued);
  const review = published.jobs[0]!;
  const deadline = Date.now() + 600_000;
  review.verifierReadRetry!.deadline = deadline;
  review.attempt++;
  review.status = "done";
  const source = verificationDiscovery();
  const proofs = source.checks();
  const report = sessionVerificationReport(published, proofs, proofs.map(check => sessionItem(check.criterionId)), "checked");
  Object.assign(review, { exploration: { version: 2, attempt: review.attempt, deadline,
    fingerprint: state.fingerprint, rows: report.rows, summary: report.summary } });
  published.verification = report;
  published.verificationEvidence = { contractDigest: review.contractDigest!, session: report.session,
    fingerprints: criterionFingerprints(proofs), rows: report.rows };
  published.publication = { reportDigest: deliveryVerificationDigest(report, null), digest: frozenDigest("publication"),
    snapshot: { candidateId: report.candidate, baselineId: published.base!.id, digest: frozenDigest("snapshot"), changes: [] } };
  assert.equal(verificationFormat(published), "v2");
  const noRecord = structuredClone(published);
  delete noRecord.jobs[0]!.verifierReadRetry;
  assert.equal(verificationFormat(noRecord), "invalid");
  const noSeal = structuredClone(published);
  delete noSeal.decisions.at(-1)!.verifierReadRetry;
  assert.equal(verificationFormat(noSeal), "invalid");
  delete review.verifierMigration;
  delete review.verificationVersion;
  Reflect.deleteProperty(review, "exploration");
  delete report.session;
  delete published.verificationEvidence.session;
  published.publication.reportDigest = deliveryVerificationDigest(report, null);
  assert.equal(verificationFormat(published), "invalid");

  const halted = service.modify(queued, current => {
    const attempt = current.jobs[0]!;
    attempt.status = "attention";
    attempt.attempt++;
    attempt.failures!.push({ attempt: attempt.attempt, detail: "another stop", at: new Date().toISOString() });
    current.approval = { ...order.approval!, id: receiptDigest([current.id, job.id, "recovery", 4, 4]), recommendedOption: "retry" };
  });
  assert.deepEqual(DirectDeliveryService.mcpChoices(halted), []);
  const missingArchive = structuredClone(halted);
  delete missingArchive.jobs[0]!.verifierReadRetry;
  assert.deepEqual(DirectDeliveryService.mcpChoices(missingArchive), []);
  assert.throws(() => service.retry(halted, job.id));
  assert.throws(() => service.decide(halted, halted.approval!.id, "retry", "", "mcp", refuse, () => true, state.seal));
  assert.equal(service.current(project)!.decisions.filter(decision => decision.id === cardId).length, 1);
});

// Synthetic metadata only. The host suite separately reopens the real pages.
function idRetryFixture(taskId = "task") {
  const { order, job, state: previous, cardId: readId, legacy } = readRetryFixture(taskId);
  const start = Date.now();
  const deadline = start + 600_000;
  job.verifierReadRetry = { version: 1, taskId, revisionId: null, jobId: job.id, candidateId: job.baseId!,
    attempt: 3, approvalId: readId, seal: previous.seal, previous, deadline, turnId: job.turnId };
  order.decisions.push({ id: readId, actor: "mcp", option: "retry", at: new Date(start).toISOString(),
    verifierReadRetry: { jobId: job.id, seal: previous.seal } });
  const binding = { ...previous.binding, attempt: 4 };
  const status = { saved: [], pending: previous.pending, next: "请用工具取证并提交剩余编号。" };
  const reason = "id 须为本次目录已发给你的可读编号。";
  const action = "用 verify_list 获取编号，正文用 verify_read 或 verify_search，回执用 verify_receipt。";
  const feedback = reason + "\n" + action;
  const detail = "连续 4 次未推进验收，超过上限 3 次，已停止本次验收。请核对待验项，补查新证据或提交已核实的条目，齐项后提交总结。\n最近反馈\n" + feedback;
  const rejected = JSON.stringify({ ...status, field: "id", reason, action });
  const early = JSON.stringify({ ...status, field: "end", reason: "end 须为起始行至末行之间的整数，含首尾。 [1, 2]",
    action: "在范围内选择结束行，或省略 end 并按 next 续读。", range: { min: 1, max: 2 } });
  const calls = ["list", "end", "read", "id", "id", "id", "id"].map((operation, i) => {
    const callId = "id-call-" + i;
    const digest = frozenDigest("id-request-" + i);
    if (operation === "end" || operation === "id") {
      const message = operation === "end" ? early : rejected;
      return { callId, digest, tool: operation === "end" ? "verify_receipt" : "verify_search", ok: false,
        message, result: receiptDigest(message) };
    }
    const page = { callId, binding: receiptDigest(JSON.stringify(binding, Object.keys(binding).sort())),
      request: { op: operation }, ref: "ref-" + i, digest: frozenDigest("id-page-" + i) };
    return { callId, digest, tool: "verify_" + operation, ok: true, page, delivered: true, result: frozenDigest("id-response-" + i) };
  });
  const exchanges = calls.map(({ digest, callId, ok }, i) => ({ id: receiptDigest("exchange-" + i), digest, callId,
    phase: ok ? "confirmed" : "closed", ...(ok ? { content: true } : {}) }));
  const state = { ...previous, binding, attempt: 4, feedback, stalled: 4, deadline, calls, exchanges,
    delivered: calls.flatMap(call => call.page ?? []) };
  state.seal = receiptDigest({ ...state, seal: undefined });
  job.failures!.push({ attempt: 4, detail, at: new Date(start).toISOString() });
  Object.assign(job, { attempt: 4, turnId: "last-turn", detail, exploration: state });
  const cardId = receiptDigest([taskId, job.id, "recovery", 4, 4]);
  Object.assign(order.approval!, { id: cardId, details: detail });
  return { order, job, legacy, previous, state, cardId };
}

test("ID retry M1–M2 checks both earlier grants, the corrected receipt and four consecutive legacy search rejections", () => {
  const original = idRetryFixture();
  assert.ok(DirectDeliveryService.verifierIdRetry(original.order, original.job));
  assert.deepEqual(DirectDeliveryService.mcpChoices(original.order).map(row => row.id), ["retry"]);
  type Fixture = ReturnType<typeof idRetryFixture>;
  const damage: ((fixture: Fixture) => void)[] = [
    ({ legacy }) => { legacy.trace.pop(); },
    ({ previous }) => { previous.calls.reverse(); },
    ({ job }) => { delete job.verifierMigration; },
    ({ job }) => { delete job.verifierReadRetry; },
    ({ job }) => { job.verifierReadRetry!.attempt++; },
    ({ job }) => { job.verifierReadRetry!.deadline = 1; },
    ({ job }) => { job.failures![0]!.at = new Date(Date.now() + 1000).toISOString(); },
    ({ job }) => { job.failures![2]!.detail = "other"; },
    ({ job }) => { Object.assign(job.failures![3]!, { timeout: {} }); },
    ({ job }) => { Object.assign(job.failures![3]!, { recoveryBlocked: true }); },
    ({ job }) => { Object.assign(job.failures![3]!, { diagnostic: "other" }); },
    ({ job }) => { job.attempt++; },
    ({ job }) => { job.corrections = 4; },
    ({ job }) => { job.sent = true; },
    ({ job }) => { job.lease = "busy"; },
    ({ job }) => { job.response = "result"; },
    ({ order }) => { order.jobs.push({ ...order.jobs[0]!, id: "other", status: "queued" }); },
    ({ order }) => { order.approval!.options.push(order.approval!.options[0]!); },
    ({ order }) => { order.approval!.options[0]!.requiresDetail = true; },
    ({ order }) => { order.approval!.id = "other"; },
    ({ order }) => { order.decisions.reverse(); },
    ({ order }) => { order.decisions[0]!.at = new Date(0).toISOString(); },
    ({ order }) => { order.decisions[1]!.actor = "delegated"; },
    ({ order }) => { order.decisions[1]!.at = new Date(0).toISOString(); },
    ({ order }) => { order.decisions[1]!.verifierReadRetry!.seal = "other"; },
    ({ order }) => { order.revisionId = "other"; },
    ({ order }) => { order.queuedChangeInputs = ["change"]; },
    ({ order }) => { order.closed = "canceled"; },
    ({ order }) => { order.integrated!.snapshot.id = "other"; },
    ({ state }) => { state.calls.pop(); },
    ({ state }) => { state.calls.reverse(); },
    ({ state }) => { state.exchanges.reverse(); },
    ({ state }) => { Object.assign(state.calls.at(-1)!, { args: {} }); },
    ({ state }) => {
      const first = state.calls[1]!;
      first.message = JSON.stringify({ ...JSON.parse(first.message!), action: "changed" });
      first.result = receiptDigest(first.message);
    },
    ({ state }) => { state.exchanges[2]!.content = false; },
    ({ state }) => { state.exchanges[2]!.phase = "pending"; },
    ({ state }) => { state.exchanges[2]!.id = state.exchanges[1]!.id; },
    ({ state }) => { state.delivered.reverse(); },
    ({ state }) => { state.calls.at(-1)!.tool = "verify_read"; },
    ({ state }) => { state.calls.at(-1)!.digest = frozenDigest("other"); },
    ({ state }) => { state.calls.at(-1)!.result = frozenDigest("other"); },
    ({ state }) => { state.calls.at(-1)!.delivered = true; },
    ({ state }) => { state.pending = []; },
    ({ state }) => { state.corrections = 3; },
    ({ state }) => { state.stalled = 3; },
    ({ state }) => { state.binding.taskId = "other"; },
    ({ state }) => { state.fingerprint = frozenDigest("other"); },
    ({ state }) => { Object.assign(state, { summary: "complete" }); },
    ({ state }) => { Object.assign(state, { submissions: [{}] }); },
    ...[{ hint: "new" }, { field: "end" }, { action: "other" }, { next: "" }, { accepted: "item" }].map(extra =>
      ({ state }: Fixture) => {
        const call = state.calls.at(-1)!;
        call.message = JSON.stringify({ ...JSON.parse(call.message!), ...extra });
        call.result = receiptDigest(call.message);
      }),
  ];
  for (const [index, corrupt] of damage.entries()) {
    const copy = structuredClone(original);
    copy.order.approval!.recommendedOption = "retry";
    corrupt(copy);
    copy.state.seal = receiptDigest({ ...copy.state, seal: undefined });
    assert.equal(DirectDeliveryService.verifierIdRetry(copy.order, copy.job), false, "damage " + index);
    assert.deepEqual(DirectDeliveryService.mcpChoices(copy.order), [], "damage " + index);
  }
  original.state.seal = frozenDigest("tampered");
  assert.equal(DirectDeliveryService.verifierIdRetry(original.order, original.job), false);
});

test("ID retry M3 issues once across handles and restart, preserving the full history through publication", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-id-retry-"));
  const project = path.join(root, "project");
  await fs.mkdir(project);
  let service = new DirectDeliveryService(root);
  const competitor = new DirectDeliveryService(root);
  t.after(async () => {
    competitor.dispose();
    service.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  const input = { id: "id-retry", text: "original review" };
  existingDelivery(root, project, "isolated", input);
  const created = service.start(project, "isolated", "claude", input);
  const { order, job, state, cardId } = idRetryFixture(created.id);
  const original = service.modify(created, current => {
    Object.assign(current, order, { projectRoot: project, requestId: created.requestId });
  });
  const other = competitor.current(project)!;
  const refuse = () => assert.fail("unexpected issue fallback");
  const decide = (approved = true, seal = state.seal) => service.decide(original, cardId, "retry", "", "mcp", refuse, () => approved, seal);
  assert.throws(() => service.retry(original, job.id));
  assert.throws(() => service.decide(original, cardId, "reply", "resume", "customer", refuse), /cannot authorize/);
  for (const actor of ["customer", "delegated"] as const)
    assert.throws(() => service.decide(original, cardId, "retry", "", actor, refuse, undefined, state.seal));
  assert.throws(() => decide(false));
  assert.throws(() => decide(true, job.verifierReadRetry!.seal));
  assert.throws(() => service.decide(original, cardId, "retry", "extra", "mcp", refuse, () => true, state.seal));
  assert.deepEqual(service.current(project)!.decisions, original.decisions);
  const queued = decide();
  assert.throws(() => competitor.decide(other, cardId, "retry", "", "mcp", refuse, () => true, state.seal));
  assert.equal(queued.approval, undefined);
  assert.equal(queued.jobs.length, 1);
  const work = queued.jobs[0]!;
  assert.equal(work.status, "queued");
  assert.equal(work.attempt, 4);
  assert.equal(work.turnId, undefined);
  assert.deepEqual(work.verifierMigration, job.verifierMigration);
  assert.deepEqual(work.verifierReadRetry, job.verifierReadRetry);
  assert.deepEqual(work.failures, job.failures);
  assert.deepEqual(queued.decisions.slice(0, -1), original.decisions);
  assert.deepEqual(work.verifierIdRetry?.previous, state);
  assert.equal(work.verifierIdRetry?.turnId, job.turnId);
  assert.deepEqual(queued.decisions.at(-1)!.verifierIdRetry, { jobId: job.id, seal: state.seal });
  assert.ok(DirectDeliveryService.verifierIdHistory(queued, work));
  service.dispose();
  service = new DirectDeliveryService(root);
  assert.deepEqual(service.current(project)!.jobs, queued.jobs);
  assert.throws(() => decide());

  const published = structuredClone(queued);
  const review = published.jobs[0]!;
  const deadline = Date.now() + 600_000;
  review.verifierIdRetry!.deadline = deadline;
  review.attempt++;
  review.status = "done";
  const proofs = verificationDiscovery().checks();
  const report = sessionVerificationReport(published, proofs, proofs.map(check => sessionItem(check.criterionId)), "checked");
  Object.assign(review, { exploration: { version: 2, attempt: review.attempt, deadline,
    fingerprint: state.fingerprint, rows: report.rows, summary: report.summary } });
  published.verification = report;
  published.verificationEvidence = { contractDigest: review.contractDigest!, session: report.session,
    fingerprints: criterionFingerprints(proofs), rows: report.rows };
  published.publication = { reportDigest: deliveryVerificationDigest(report, null), digest: frozenDigest("publication"),
    snapshot: { candidateId: report.candidate, baselineId: published.base!.id, digest: frozenDigest("snapshot"), changes: [] } };
  assert.equal(verificationFormat(published), "v2");
  const damage: ((audit: DirectJob, value: DirectDelivery) => void)[] = [
    audit => { delete audit.verifierReadRetry; },
    audit => { delete audit.verifierIdRetry; },
    audit => { audit.verifierReadRetry!.deadline = deadline + 1; },
    audit => { audit.verifierIdRetry!.deadline = deadline + 1; },
    audit => { audit.failures![3]!.detail = "changed"; },
    audit => { audit.attempt++; },
    audit => { Object.assign(audit.verifierIdRetry!.previous as object, { stalled: 2 }); },
    (_, value) => { delete value.decisions.at(-1)!.verifierIdRetry; },
    (_, value) => { value.decisions[0]!.at = new Date(0).toISOString(); },
  ];
  for (const mutate of damage) {
    const copy = structuredClone(published);
    mutate(copy.jobs[0]!, copy);
    assert.equal(verificationFormat(copy), "invalid");
  }
  delete report.session;
  delete published.verificationEvidence.session;
  published.publication.reportDigest = deliveryVerificationDigest(report, null);
  assert.equal(verificationFormat(published), "invalid");
  const again = service.modify(queued, current => {
    const attempt = current.jobs[0]!;
    attempt.status = "attention";
    attempt.attempt++;
    attempt.failures!.push({ attempt: attempt.attempt, detail: job.detail!, at: new Date().toISOString() });
    current.approval = { ...order.approval!, id: receiptDigest([current.id, job.id, "recovery", 5, 5]), recommendedOption: "retry" };
  });
  assert.deepEqual(DirectDeliveryService.mcpChoices(again), []);
  assert.throws(() => service.retry(again, job.id));
  assert.throws(() => service.decide(again, again.approval!.id, "retry", "", "mcp", refuse, () => true, state.seal));
});

function reviewFixture() {
  const fixture = verificationDiscovery();
  const { order, checked, snapshot } = fixture;
  order.verificationVersion = 3;
  for (const job of order.jobs) job.verificationVersion = 3;
  const proofs = () => sessionChecks(order, snapshot, checked, "verified-file-port-readback", undefined, 3);
  return { ...fixture, proofs };
}

test("feedback B • preserve reference indexes and distinguish missing classes from non-reference failures", () => {
  const { order, snapshot, checked } = reviewFixture();
  const proofs = sessionChecks(order, snapshot, checked, "verified-file-port-readback", undefined, 3, 1);
  const submit = (row: DirectSessionSubmission, feedbackRule?: 1) =>
    sessionVerificationReport(order, proofs, [row], "checked", true, feedbackRule);
  const ok = sessionItem("AC-1");
  const wrong = structuredClone(ok);
  wrong.refs[1]!.id = "";
  assert.throws(() => submit(wrong), /invalid references/);
  const issue = (field: string, reason: RegExp) => (error: unknown) => {
    assert.ok(error instanceof Error && "issue" in error);
    const feedback = JSON.parse(error.message);
    assert.deepEqual(error.issue, feedback);
    assert.equal(feedback.field, field);
    assert.match(feedback.reason, reason);
    assert.match(feedback.action, /新调用号.*new call ID/);
    return true;
  };
  assert.throws(() => submit(wrong, 1), issue("refs[1].id", /signed reference/));
  assert.throws(() => submit({ ...ok, refs: ok.refs.slice(0, 2) }, 1), issue("refs", /result/));
  assert.throws(() => submit({ ...ok, detail: "" }, 1), issue("detail", /detail/));
  assert.throws(() => submit({ ...ok, repairPaths: ["outside"] }, 1), issue("repairPaths", /repair scope/));
  assert.deepEqual(submit(ok, 1), submit(ok));
});

test("receipts B • cross-item evidence follows the issuer and required bytes, with no owner hint", () => {
  const { order, worker, checked, snapshot, observation } = reviewFixture();
  const source = "number.py", entry = "test/test_number.py";
  const plan = order.contract!.value;
  const implementation = { id: "implementation", roleId: "author", paths: [source], dependsOn: [] };
  const candidate = { ...plan, roles: [{ id: "author", duty: "implement", writePaths: [source] },
    { ...plan.roles[0]!, writePaths: [entry] }], workItems: [implementation,
      { ...plan.workItems[0]!, paths: [entry], dependsOn: [implementation.id] }],
    acceptance: [{ ...plan.acceptance[0]!, workItemId: implementation.id }, plan.acceptance[1]!, plan.acceptance[3]!] };
  order.contract = { ...order.contract!, value: candidate, digest: deriveExecutionContract(candidate).contractSha256 };
  for (const job of order.jobs) job.contractDigest = order.contract.digest;
  order.integrated!.itemIds.push(implementation.id);
  worker.binding!.paths = [entry];
  worker.workerReceipt!.binding.paths = [entry];
  worker.workerReceipt!.changes = worker.workerReceipt!.changes.filter(change => change.path === entry);
  worker.writes = worker.writes!.filter(write => write.path === entry);
  const current = () => sessionChecks(order, snapshot, checked, "verified-file-port-readback", undefined, 3, 1);
  const stale = { ...observation, toolCallId: "older",
    inputs: observation.inputs!.map(row => row.path === entry ? { ...row, sha256: frozenDigest("stale") } : row) };
  worker.tests = [stale, observation];
  assert.equal(sessionChecks(order, snapshot, checked, "verified-file-port-readback", undefined, 3)[0]!.proofs.length, 0);
  const checks = current();
  const proof = checks[0]!;
  assert.deepEqual(proof.paths, [source]);
  assert.deepEqual(proof.missing, []);
  assert.deepEqual(proof.retestPaths, []);
  assert.equal(proof.proofs.length, 1);
  const run = proof.proofs[0]!.execution!;
  assert.equal(run.itemId, worker.itemId);
  assert.equal(run.roleId, worker.role);
  assert.equal(run.receiptDigest, receiptDigest(observation));
  assert.deepEqual(run.inputPaths, [source, entry]);
  assert.ok(checks.every(check => check.proofs.some(row => row.execution?.receiptDigest === run.receiptDigest)));
  const second = { ...observation, toolCallId: "another" };
  worker.tests.push(second);
  assert.equal(current()[0]!.proofs.length, 2);
  second.outcome = { exitCode: 1 };
  const conflict = current()[0]!;
  assert.equal(conflict.observations?.[0]?.status, "failed");
  assert.ok(conflict.missing.length);
  assert.notEqual(conflict.fingerprint, proof.fingerprint);
  for (const corrupt of [{ roleId: "author" }, { reviewedBy: "" }, { cwd: order.projectRoot },
    { turnId: "other" }, { inputs: observation.inputs!.slice(1) }, { argv: ["python", "forged.py"] }]) {
    worker.tests = [{ ...observation, ...corrupt }];
    assert.equal(current()[0]!.proofs.length, 0);
  }

  const declaration = { criterionId: "AC-2", workItemId: worker.itemId!, entry, modules: [{ path: source }] };
  const jointPlan = { ...candidate, objectives: [objective(declaration)] };
  order.contract = { ...order.contract, value: jointPlan, digest: deriveExecutionContract(jointPlan).contractSha256 };
  for (const job of order.jobs) job.contractDigest = order.contract.digest;
  const script = observation.inputs![1]!;
  const issued = { ...observation, inputPath: entry, inputSha256: script.sha256, commandEvidence: { entries: [script] },
    output: { ...observation.output!, stdout: "double(3) = 6" } };
  const signed = bindJointTest(order, worker, issued, []);
  const collect = (rule?: 1) => verification.candidateProofs(order, snapshot, checked, "verified-file-port-readback", undefined, 3, rule);
  worker.tests = [signed];
  assert.deepEqual(signed.joint?.criterionIds, ["AC-2"]);
  assert.equal(collect()[0]!.proofs.length, 0);
  const jointChecks = collect(1);
  assert.ok(jointChecks.every(check => check.proofs.some(p => p.execution?.receiptDigest === receiptDigest(signed))));
  assert.equal(jointChecks[0]!.joint, undefined);
  assert.equal(jointChecks[1]!.joint, true);
  assert.equal(jointChecks[1]!.proofs[0]!.output?.stdout, issued.output.stdout);
  worker.tests = [{ ...signed, joint: { ...signed.joint!, digest: frozenDigest("invalid") } }];
  assert.ok(collect(1).every(check => !check.proofs.some(p => p.execution)));
  worker.tests = [bindJointTest(order, worker, { ...issued, inputs: [script] }, [])];
  assert.ok(collect(1).every(check => !check.proofs.some(p => p.execution)));
  worker.tests = [issued];
  assert.equal(collect(1)[1]!.proofs.length, 0);
});

test("V3 handback keeps valid siblings, binds named output and never treats hints as proof", () => {
  const { order, worker, observation, proofs } = reviewFixture();
  const run = { entry: "test/test_number.py", channel: "stderr", text: "test_double (test_number.Suite.test_double) ... ok", proofId: "invented" };
  const file = { path: "number.py", use: "implementation", line: 1, end: 1 };
  const one = { id: "AC-1", detail: "double", files: [file, { ...file, line: 0 }, { ...file, end: 80 },
    { ...file, path: "../number.py" }, { ...file, path: "outside.py" }], runs: [run, { ...run, channel: "stdout" }] };
  const text = JSON.stringify({ summary: " complete ", evidence: [one, { ...one, id: "AC-2" }, { ...one, id: "AC-2" },
    { ...one, id: "unknown" }] });
  assert.equal(workerReport(text), "complete");
  assert.throws(() => workerEvidence("{", order, worker));
  assert.throws(() => workerEvidence(JSON.stringify({ summary: "a".repeat(4001) }), order, worker));
  worker.evidence = workerEvidence(text, order, worker);
  assert.ok(!worker.evidence.some(row => row.id === "unknown"));
  assert.equal(worker.evidence[0]!.runs[0]!.proofId, undefined);
  const checks = proofs();
  const hints = checks[0]!.hints![0]!;
  assert.deepEqual(hints.files, [file]);
  assert.deepEqual(hints.runs, [{ ...run, proofId: checks[0]!.proofs[0]!.id }]);
  assert.ok(hints.gaps?.includes("run") && hints.gaps.includes("file"));
  assert.ok(checks[1]!.hints![0]!.gaps!.includes("duplicate"));
  worker.evidence = workerEvidence(JSON.stringify({ summary: "ok" }), order, worker);
  assert.equal(proofs()[0]!.fingerprint, checks[0]!.fingerprint);
  assert.ok(proofs()[0]!.proofs[0]!.execution);
  worker.evidence = workerEvidence(text, order, worker);
  worker.tests!.push({ ...observation, toolCallId: "another" });
  assert.ok(proofs()[0]!.hints![0]!.gaps!.includes("ambiguous"));
  worker.tests![1] = { ...worker.tests![1]!, outcome: { exitCode: 1 } };
  const conflict = proofs()[0]!;
  assert.deepEqual(conflict.proofs, []);
  assert.ok(conflict.missing.length);
  assert.deepEqual(conflict.retestPaths, [run.entry]);
});

function sealReview(state: DirectReviewProgress) {
  state.seal = receiptDigest({ ...state, seal: undefined });
  return state;
}

function startReview(value: DirectDelivery, job: DirectJob): DirectReviewProgress {
  return { version: 3, attempt: job.attempt, deadline: job.reviewDeadline!, fingerprint: frozenDigest("frozen"), seal: "",
    binding: { version: 3, projectId: value.identity, taskId: value.id, revisionId: value.revisionId ?? null,
      candidateId: job.baseId!, jobId: job.id, attempt: job.attempt },
    pending: value.contract!.value.acceptance.map(rule => rule.id), budgets: {}, packages: [], rows: [], submissions: [] };
}

function settledReview(missing = false) {
  const { order, proofs, snapshot, checks } = reviewFixture();
  const source = proofs();
  const items = source.map(row => sessionItem(row.criterionId));
  if (missing) items[0] = { ...items[0]!, status: "missing", detail: "missing result", refs: [] };
  const report = sessionVerificationReport(order, source, items, "untrusted");
  const audit = enqueue(order, "verification", "verifier", "verify", { baseId: snapshot.id });
  Object.assign(audit, { status: "done", attempt: 1, reviewDeadline: Date.now() + 600_000 });
  const state = startReview(order, audit);
  for (const id of state.pending) {
    state.budgets[id] = { calls: 1, bytes: 4096, stalled: 0, lookups: 0 };
    state.packages.push({ id, bytes: 4096, digest: frozenDigest(id), delivered: true, turnId: "turn", attempt: 1 });
  }
  Object.assign(state, { rows: report.rows, summary: report.summary, submissions: items, pending: [] });
  Object.assign(audit, { exploration: sealReview(state) });
  order.verification = report;
  order.verificationEvidence = { contractDigest: order.contract!.digest, fingerprints: criterionFingerprints(source),
    rows: report.rows, session: report.session };
  order.publication = { snapshot: { baselineId: order.base!.id, candidateId: snapshot.id, digest: frozenDigest("preview"), changes: [] },
    digest: frozenDigest("publication"), reportDigest: deliveryVerificationDigest(report, null) };
  assert.equal(verificationFormat(order), "v3");
  return { order, checks, source, items, state, audit, report };
}

test("V3 settlement binds every delivery, budget, submission, report version and publication digest", () => {
  const { order, checks, source, items, state, audit, report } = settledReview();
  assert.throws(checks);
  assert.equal(report.session!.version, 3);
  assert.ok(!report.summary.includes("untrusted"));
  assert.throws(() => sessionVerificationReport(order, source, [{ ...items[0]!, status: "defect", refs: [] }], "", true));
  assert.throws(() => sessionVerificationReport(order, source, [{ ...items[0]!, status: "blocked" as never }], "", true));
  assert.throws(() => sessionVerificationReport(order, [{ ...source[0]!, version: 2 }], items.slice(0, 1), "", true));
  const mixed = sessionVerificationReport(order, source, [{ ...items[1]!, status: "missing", detail: "missing output" },
    { ...items[0]!, status: "defect", detail: "expected 6, found 8" }], "", true);
  assert.deepEqual(mixed.rows.map(row => row.status), ["defect", "missing"]);
  assert.equal(reusableVerificationRows(order, source).length, items.length);
  assert.deepEqual(reusableVerificationRows(order, [{ ...source[0]!, joint: true }]), []);
  for (const alter of [
    (value: DirectDelivery) => { delete value.verificationVersion; },
    (value: DirectDelivery) => { delete value.jobs[0]!.verificationVersion; },
    (value: DirectDelivery) => { value.jobs.at(-1)!.verificationVersion = 2; },
    (value: DirectDelivery) => { value.verification!.session!.version = 2; },
    (value: DirectDelivery) => { delete value.verificationEvidence!.session; },
  ]) {
    const copy = structuredClone(order);
    alter(copy);
    copy.publication!.reportDigest = deliveryVerificationDigest(copy.verification!, null);
    assert.equal(verificationFormat(copy), "invalid");
  }
  for (const alter of [
    (p: DirectReviewProgress) => { p.packages[0]!.delivered = false; },
    (p: DirectReviewProgress) => { p.packages[0]!.turnId = ""; },
    (p: DirectReviewProgress) => { p.packages[0]!.bytes = 48 * 1024 + 1; },
    (p: DirectReviewProgress) => { p.budgets["AC-1"]!.bytes = 96 * 1024 + 1; },
    (p: DirectReviewProgress) => { p.budgets["AC-1"]!.calls = 13; },
    (p: DirectReviewProgress) => { p.binding.projectId = "foreign"; },
    (p: DirectReviewProgress) => { p.deadline++; },
    (p: DirectReviewProgress) => { p.submissions[0]!.detail = "changed"; },
  ]) {
    const copy = structuredClone(state);
    alter(copy);
    Object.assign(audit, { exploration: sealReview(copy) });
    assert.equal(verificationFormat(order), "invalid");
  }
});

test("V3 missing evidence requires the customer and separate approval against the replayed publication", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-approval-v3-"));
  const { order, audit } = settledReview(true);
  order.projectRoot = root;
  const option = { id: "accept-missing", label: "accept" };
  order.approval = { id: "waive", kind: "issue", summary: "incomplete", options: [option], jobId: audit.id };
  const ledger = createDirectDeliveryLedger(root);
  try { ledger.create(root, order.requestId, order); } finally { ledger.close(); }
  const service = new DirectDeliveryService(root);
  t.after(async () => {
    service.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  const accept = (actor: "customer" | "delegated" | "mcp") => service.decide(order, "waive", option.id, "", actor, value => {
    value.acceptedMissing = { approvalId: "waive", candidate: audit.baseId!, ids: ["AC-1"] };
    value.publication!.reportDigest = deliveryVerificationDigest(value.verification!, value.acceptedMissing);
    value.publication!.digest = directFileDeliveryDigest(value.id, value.contract!.digest, value.publication!.reportDigest, value.publication!.snapshot);
    value.approval = { id: "publish", jobId: audit.id, kind: "delivery", summary: "unverified", options: [{ id: "approve", label: "ok" }] };
  }, () => true, order.publication!.digest);
  assert.throws(() => accept("mcp"));
  assert.throws(() => accept("delegated"));
  const approved = accept("customer");
  assert.notEqual(approved.publication!.digest, order.publication!.digest);
  assert.equal(approved.verification!.rows[0]!.status, "missing");
  assert.deepEqual(DirectDeliveryService.mcpChoices(approved), []);
  const publish = (digest: string) => service.decide(approved, "publish", "approve", "", "customer",
    () => assert.fail("unexpected fallback"), undefined, digest);
  assert.throws(() => publish(order.publication!.digest));
  assert.equal(publish(approved.publication!.digest).jobs.at(-1)!.kind, "delivery");
});

test("V3 only a signed safe interruption may queue one retry on the same job and preserve budgets after restart", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ans-v3-"));
  const project = path.join(root, "project");
  await fs.mkdir(project);
  const first = new DirectDeliveryService(root);
  const second = new DirectDeliveryService(root);
  let restarted: DirectDeliveryService | undefined;
  t.after(async () => {
    restarted?.dispose();
    first.dispose();
    second.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  const uuid = randomUUID();
  const draft: DirectDelivery = { id: "direct-" + uuid.slice(0, 14) + "8" + uuid.slice(15), projectRoot: project,
    identity: "isolated", runtime: "claude", selfTestProfile: "worker-test/v1", verificationVersion: 3, reviewRule: 3,
    requestId: "new", inputs: [{ id: "new", text: "review" }], jobs: [], activity: [], decisions: [] };
  enqueue(draft, "planning", "规划", "起草执行契约");
  const old = createDirectDeliveryLedger(root);
  try { old.create(project, draft.requestId, draft); } finally { old.close(); }
  const created = first.start(project, "isolated", "claude", { id: "new", text: "review" });
  assert.equal(created.flowVersion, undefined);
  assert.equal(created.verificationVersion, 3);
  assert.equal(created.jobs[0]!.verificationVersion, 3);
  assert.throws(() => first.modify(created, value => { delete value.verificationVersion; }));
  assert.throws(() => first.modify(created, value => { delete value.jobs[0]!.verificationVersion; }));
  assert.equal(created.reviewRule, 3);
  assert.throws(() => first.modify(created, value => { delete value.reviewRule; }));
  assert.throws(() => first.modify(created, value => { delete value.jobs[0]!.reviewRule; }));
  // Exercise the original count-limited journal on a pre-existing V3 order.
  first.close(created, "canceled");
  const fixture = reviewFixture();
  const ledger = createDirectDeliveryLedger(root);
  const legacy: DirectDelivery = { ...created, requestId: "legacy", id: "direct-" + randomUUID(), jobs: [] };
  delete legacy.reviewRule;
  enqueue(legacy, "planning", "planner", "origin");
  try { ledger.create(project, legacy.requestId, legacy); } finally { ledger.close(); }
  const queued = first.modify(legacy, value => {
    value.contract = fixture.order.contract;
    value.base = fixture.order.base;
    value.integrated = fixture.order.integrated;
    value.jobs[0]!.status = "done";
    enqueue(value, "verification", "verifier", "review", { baseId: value.integrated!.snapshot.id });
  });
  const claim = (value: DirectDelivery) => {
    const audit = value.jobs.at(-1)!;
    audit.lease = randomUUID();
    audit.status = "active";
    audit.attempt++;
  };
  const active = first.modify(queued, claim);
  const audit = active.jobs.at(-1)!;
  const state = startReview(active, audit);
  assert.ok(state.deadline <= Date.now() + 600_000 && state.deadline > Date.now() + 595_000);
  state.budgets["AC-1"] = { bytes: 500, stalled: 1, lookups: 1, calls: 1 };
  state.packages.push({ id: "AC-1", bytes: 500, delivered: true, turnId: "turn", attempt: 1, digest: frozenDigest("prompt") });
  state.stop = "runtime";
  state.safeToRetry = true;
  const stop = (value: DirectDelivery, progress: DirectReviewProgress) => {
    const job = value.jobs.at(-1)!;
    Object.assign(job, { exploration: sealReview(progress), detail: "offline", status: "attention" });
    delete job.lease;
    (job.failures ??= []).push({ attempt: job.attempt, detail: job.detail!, at: new Date().toISOString() });
    value.approval = { id: receiptDigest([value.id, job.id, "recovery", job.attempt, job.failures.length]), kind: "issue",
      jobId: job.id, summary: job.detail!, options: [{ id: "retry", label: "retry" }], recommendedOption: "retry" };
  };
  const stopped = first.modify(active, value => stop(value, state));
  const other = second.current(project)!;
  assert.ok(DirectDeliveryService.verifierReviewRetry(other, other.jobs.at(-1)!));
  for (const mutation of [
    (s: DirectReviewProgress) => { s.stop = "timeout"; },
    (s: DirectReviewProgress) => { s.stop = "blocked"; },
    (s: DirectReviewProgress) => { s.stop = "revoked"; },
    (s: DirectReviewProgress) => { delete s.safeToRetry; },
    (s: DirectReviewProgress) => { s.budgets["AC-1"]!.calls = 12; },
    (s: DirectReviewProgress) => { s.budgets["AC-1"]!.bytes = 96 * 1024; },
    (s: DirectReviewProgress) => { s.packages[0]!.delivered = false; },
  ]) {
    const copy = structuredClone(state);
    mutation(copy);
    const value = structuredClone(stopped);
    Object.assign(value.jobs.at(-1)!, { exploration: sealReview(copy) });
    assert.ok(!DirectDeliveryService.verifierReviewRetry(value, value.jobs.at(-1)!));
    assert.deepEqual(DirectDeliveryService.mcpChoices(value), []);
  }
  const fallback = () => assert.fail("unexpected issue fallback");
  const card = stopped.approval!.id;
  assert.throws(() => first.retry(stopped, audit.id));
  assert.throws(() => first.decide(stopped, card, "reply", "resume", "customer", fallback));
  assert.throws(() => first.decide(stopped, card, "retry", "", "mcp", fallback, () => true, "wrong"));
  const retry = first.decide(stopped, card, "retry", "", "customer", fallback, undefined, state.seal);
  assert.throws(() => second.decide(other, card, "retry", "", "mcp", fallback, () => true, state.seal));
  assert.equal(retry.decisions.length, 1);
  assert.equal(retry.jobs.at(-1)!.status, "queued");
  assert.equal(retry.jobs.at(-1)!.id, audit.id);
  assert.ok(reviewProgressValid(retry, retry.jobs.at(-1)!));
  restarted = new DirectDeliveryService(root);
  const next = restarted.modify(restarted.current(project)!, claim);
  assert.ok(reviewProgressValid(next, next.jobs.at(-1)!));
  const again = startReview(next, next.jobs.at(-1)!);
  assert.equal(again.attempt, 2);
  assert.deepEqual(next.jobs.at(-1)!.verifierReviewRetry!.previous, state);
  assert.throws(() => restarted!.modify(next, value => stop(value, again)));
  again.packages = state.packages;
  again.budgets = state.budgets;
  again.stop = "runtime";
  again.safeToRetry = true;
  const failed = restarted.modify(next, value => stop(value, again));
  assert.ok(reviewProgressValid(failed, failed.jobs.at(-1)!));
  assert.ok(!DirectDeliveryService.verifierReviewRetry(failed, failed.jobs.at(-1)!));
  assert.throws(() => first.decide(failed, failed.approval!.id, "retry", "", "customer", fallback, undefined, again.seal));
  assert.equal(first.current(project)!.decisions.length, 1);
});

function routedPlan(trigger?: "payment" | "access" | "migration" | "requested" | "joint") {
  const original = orderPlan([helm]);
  const risk = { payment: false, access: false, migration: false, requested: false, basis: "Review module contents" };
  if (trigger && trigger !== "joint") risk[trigger] = true;
  const contract: DurableExecutionContract = { ...original, acceptance: [original.acceptance[3]!],
    ...(trigger === "joint" && { objectives: ["joint/source"] }), reviewRisk: risk, reviewMode: trigger ? "independent" : "execution",
    ...(trigger && { reviewTeams: [{ id: "check-files", duty: "Read files", criterionIds: ["AC-4"] }] }) };
  return { contract, digest: deriveExecutionContract(contract).contractSha256 };
}

function finishPlanning(service: DirectDeliveryService, value: DirectDelivery, plan: ReturnType<typeof routedPlan>) {
  return service.modify(value, current => {
    const job = current.jobs.at(-1)!;
    job.status = "done";
    settlePlanningContract(current, plan, job.id);
  });
}

test("P1.1 V • desktop and external creation, immutable markers, approved team reuse and joint precedence", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vr-"));
  const service = new DirectDeliveryService(root);
  t.after(async () => { service.dispose(); await fs.rm(root, { recursive: true, force: true }); });
  const created = service.start(root, "fixture", "demo", { id: "initial", text: "inspect" });
  assert.equal(created.flowVersion, "two-roles");
  assert.match(created.id, /^direct-[a-f0-9]{8}-[a-f0-9]{4}-7/);
  assert.throws(() => service.modify(created, value => { Reflect.deleteProperty(value, "flowVersion"); }));
  assert.throws(() => service.modify(created, value => { value.id = "direct-" + randomUUID(); Reflect.deleteProperty(value, "flowVersion"); }));
  const ordinary = routedPlan();
  const wrong = { ...ordinary.contract, reviewTeams: routedPlan("access").contract.reviewTeams };
  assert.throws(() => finishPlanning(service, created, { contract: wrong, digest: deriveExecutionContract(wrong).contractSha256 }));
  const pending = finishPlanning(service, created, ordinary);
  assert.equal(service.view(root)?.planning?.contract?.reviewMode, "execution");
  assert.equal(pending.approval?.kind, "contract");
  const approved = service.decide(pending, pending.approval!.id, "approve", "", "customer", () => assert.fail());
  service.close(approved, "canceled");
  for (const trigger of [undefined, "payment", "access", "migration", "requested", "joint"] as const) {
    const external = service.startExternal(root, "fixture", "demo", { id: trigger ?? "ordinary", text: "inspect" });
    assert.ok(external.ok);
    assert.equal(external.value.flowVersion, "two-roles");
    const plan = routedPlan(trigger);
    const result = finishPlanning(service, external.value, plan);
    const view = service.view(root)!;
    assert.equal(view.review!.mode, trigger ? "independent" : "execution");
    assert.equal(view.joint, trigger === "joint");
    assert.deepEqual(view.review!.risk, plan.contract.reviewRisk);
    if (trigger === "joint") {
      assert.equal(result.approval?.kind, "contract");
      assert.equal(result.contract, undefined);
    } else {
      assert.equal(result.approval, undefined);
      assert.ok(result.contract?.roleReuse);
      assert.equal(result.jobs.at(-1)!.kind, "baseline");
      const review = enqueue(structuredClone(result), "verification", "验收", "Check", { baseId: "candidate" });
      assert.equal(review.role, trigger ? "验收" : "执行");
      assert.equal(review.executionRule, trigger ? undefined : 1);
      assert.equal(review.receiptRule, trigger ? 1 : undefined);
    }
    service.close(result, "canceled");
  }
});

test("P1.1 V • split execution batches, competing update, restart and signed publication replay", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vb-"));
  let service = new DirectDeliveryService(root);
  t.after(async () => { service.dispose(); await fs.rm(root, { recursive: true, force: true }); });
  const pending = finishPlanning(service, service.start(root, "fixture", "demo", { id: "inspect", text: "inspect" }), routedPlan());
  const approved = service.decide(pending, pending.approval!.id, "approve", "", "customer", () => assert.fail());
  const candidate = frozenDigest("candidate");
  const queued = service.modify(approved, current => {
    const baseline = current.jobs.at(-1)!;
    baseline.status = "done";
    current.base = { id: "base", operationId: baseline.id, files: [] };
    current.integrated = { itemIds: [helm.id], snapshot: { id: candidate, operationId: "integrate", files: [] } };
    enqueue(current, "verification", "验收", "Inspect", { baseId: candidate });
  });
  const claim = (value: DirectDelivery) => service.modify(value, current => {
    Object.assign(current.jobs.at(-1)!, { status: "active", lease: randomUUID(), attempt: 1 });
  });
  const active = claim(queued);
  for (const key of ["executionRule", "executionSeal", "reviewRule", "verificationVersion"])
    assert.throws(() => service.modify(active, current => { Reflect.deleteProperty(current.jobs.at(-1)!, key); }));
  const id = "AC-4";
  const batch = (line: number) => ({ turnId: "actual-" + line, items: [id], promptDigest: frozenDigest("prompt" + line),
    responseDigest: frozenDigest("reply" + line), ranges: [{ id: "range-" + line, criterionId: id, path: "helm.js",
      line, end: line, sha256: frozenDigest("line" + line), use: "implementation" as const, proofId: frozenDigest("evidence") }],
    notes: [{ id, refs: ["range-" + line], detail: "line " + line }] });
  const next: Omit<DirectExecutionProgress, "seal"> = { version: 1, fingerprints: { [id]: frozenDigest("input") },
    batches: [batch(1)], rows: [] };
  const save = (order: DirectDelivery, seal?: string) => service.modify(order, current => {
    DirectDeliveryService.saveExecutionProgress(current, current.jobs.at(-1)!, next, seal);
  });
  const partial = save(active);
  assert.throws(() => save(active));
  assert.throws(() => DirectDeliveryService.executionReport(partial, partial.jobs.at(-1)!));
  assert.throws(() => service.modify(partial, current => { delete current.jobs.at(-1)!.executionProgress; }));
  service.dispose();
  service = new DirectDeliveryService(root);
  const resumed = claim(service.modify(service.current(root)!, current => {
    const audit = current.jobs.at(-1)!;
    audit.status = "queued";
    delete audit.lease;
  }));
  const seal = resumed.jobs.at(-1)!.executionProgress!.seal;
  next.batches.push(batch(2));
  next.batches[1]!.notes[0]!.detail = "Both lines";
  next.rows.push({ id, status: "pass", detail: "Both lines", evidence: [frozenDigest("evidence")] });
  next.batches[1]!.notes[0]!.refs = ["unsent"];
  assert.throws(() => save(resumed, seal));
  next.batches[1]!.notes[0]!.refs = ["range-1", "range-2"];
  const complete = save(resumed, seal);
  const signed = service.modify(complete, current => {
    const job = current.jobs.at(-1)!;
    const report = DirectDeliveryService.executionReport(current, job);
    job.status = "done";
    delete job.lease;
    const digest = current.contract!.digest;
    current.verification = report;
    current.verificationEvidence = { execution: report.execution, rows: report.rows, contractDigest: digest, fingerprints: next.fingerprints };
    const snapshot = { baselineId: "base", candidateId: candidate, digest: frozenDigest("snapshot"), changes: [] };
    const reportDigest = deliveryVerificationDigest(report, null);
    current.publication = { reportDigest, snapshot, digest: directFileDeliveryDigest(current.id, digest, reportDigest, snapshot) };
    current.approval = { kind: "delivery", id: receiptDigest([current.id, job.id, current.publication.digest]), jobId: job.id,
      summary: report.summary, options: [{ id: "approve", label: "approve" }] };
  });
  assert.equal(verificationFormat(signed), "v3");
  assert.equal(service.view(root)?.verification?.judge, "convener");
  assert.equal(service.view(root)?.review?.judged, 1);
  for (const mutate of [
    (value: DirectDelivery) => { value.jobs.at(-1)!.executionProgress!.batches[0]!.ranges[0]!.line++; },
    (value: DirectDelivery) => { value.verification!.session = { version: 3, submissions: [] }; },
    (value: DirectDelivery) => { delete value.verification!.execution; },
    (value: DirectDelivery) => { value.verificationEvidence!.fingerprints[id] = frozenDigest("changed"); },
    (value: DirectDelivery) => { value.publication!.digest = frozenDigest("changed"); },
    (value: DirectDelivery) => { value.verification!.rows[0]!.detail = "edited"; },
    (value: DirectDelivery) => { value.jobs.at(-1)!.role = "验收"; },
  ]) {
    const copy = structuredClone(signed);
    mutate(copy);
    assert.equal(verificationFormat(copy), "invalid");
  }
  const approve = () => service.decide(signed, signed.approval!.id, "approve", "", "customer", () => assert.fail(),
    undefined, signed.publication!.digest);
  assert.throws(() => service.decide(signed, signed.approval!.id, "approve", "", "customer", () => assert.fail()));
  assert.equal(approve().jobs.at(-1)?.kind, "delivery");
  assert.throws(approve);
  assert.equal(service.current(root)?.jobs.filter(job => job.kind === "delivery").length, 1);
});

test("T1.0 V • merge only the current group, reject stale updates, verify the aggregate and original signatures", () => {
  const { order, snapshot } = reviewFixture();
  order.reviewRule = 3;
  order.jobs = [];
  const original = order.contract!.value;
  const ids = original.acceptance.map(row => row.id);
  const groups = [0, 1].map(i => ({ id: "group-" + i, duty: "check " + i, criterionIds: ids.filter((_, j) => j % 2 === i) }));
  const value = { ...original, reviewTeams: groups };
  order.contract = { value, digest: deriveExecutionContract(value).contractSha256, decisionId: "contract" };
  const job = enqueue(order, "verification", "verifier", "check", { baseId: snapshot.id });
  Object.assign(job, { status: "active", lease: "active", attempt: 1, reviewDeadline: 0 });
  const legacyProgress = groups.map(team => {
    const state = startReview(order, job);
    state.rule = 3;
    state.pending = team.criterionIds;
    state.binding = { ...state.binding, version: 3, rule: 3, teamId: team.id, contractDigest: job.contractDigest! };
    return sealReview(state);
  });
  const merge = (row: DirectReviewProgress, seal?: string) => DirectDeliveryService.mergeReviewTeam(order, job, row, seal);
  assert.equal(job.ackRule, 1);
  assert.throws(() => merge(legacyProgress[1]!));
  const ackProgress = legacyProgress.map(legacy => {
    assert.equal(legacy.binding.rule, 3);
    const budgets = Object.fromEntries(legacy.pending.map(id => [id, { bytes: 0, calls: 0, lookups: 0, stalled: 0 }]));
    return sealReview(Object.assign(structuredClone(legacy), { ackRule: job.ackRule,
      binding: { ...legacy.binding, ackRule: job.ackRule }, turns: [], calls: [], budgets }));
  });
  assert.equal(job.receiptRule, 1);
  assert.throws(() => merge(ackProgress[1]!));
  const receiptProgress = ackProgress.map((row, i) => {
    assert.equal(row.binding.rule, 3);
    const startedAt = Date.now() - i * 1000;
    return sealReview({ ...row, receiptRule: job.receiptRule, startedAt, progressAt: startedAt,
      binding: { ...row.binding, receiptRule: job.receiptRule } });
  });
  assert.equal(job.feedbackRule, 1);
  assert.throws(() => merge(receiptProgress[1]!));
  const progress = receiptProgress.map(row => {
    assert.equal(row.binding.rule, 3);
    return sealReview({ ...row, feedbackRule: job.feedbackRule, binding: { ...row.binding, feedbackRule: job.feedbackRule } });
  });
  assert.throws(() => merge(sealReview({ ...progress[1]!, binding: legacyProgress[1]!.binding })));
  const right = progress[1]!, left = progress[0]!;
  const partial = merge(right);
  assert.deepEqual(partial.pending, ids);
  assert.equal(partial.summary, undefined);
  assert.throws(() => merge(right));
  assert.throws(() => merge(sealReview({ ...left, pending: right.pending })));
  assert.deepEqual(merge(left).teams, progress);
  assert.throws(() => merge(sealReview({ ...right, startedAt: left.startedAt, progressAt: left.progressAt }), right.seal));
  assert.throws(() => merge(sealReview({ ...right, progressAt: left.progressAt }), right.seal));
  assert.throws(() => merge(sealReview({ ...right, stop: "timeout" }), right.seal));
  const stop = sealReview({ ...right, stop: "runtime", safeToRetry: true });
  assert.throws(() => merge(stop, "lost"));
  assert.equal(merge(stop, right.seal).safeToRetry, undefined);
  const aggregate = merge(sealReview({ ...left, stop: "runtime", safeToRetry: true }), left.seal);
  assert.equal(aggregate.safeToRetry, true);
  assert.equal(aggregate.stop, "runtime");
  assert.ok(reviewProgressValid(order, job));
  aggregate.teams![1]!.pending.pop();
  sealReview(aggregate);
  assert.ok(!reviewProgressValid(order, job));
  delete job.reviewRule;
  delete order.reviewRule;
  assert.ok(!reviewProgressValid(order, job));
});
