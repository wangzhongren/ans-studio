// test/桌面应用/acceptance-evidence.test.ts
// 2026-10-30（3.4/P4.1/P4.5）：验收事实 priority 由 criteria 派生；P0 缺 sidecar/mismatch 不通过；
// sidecar/角色 p0 自报不改变档位；P1 未校验明确标记。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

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
import { DirectDeliveryService, criterionFingerprints, settlePlanningContract } from "../../src/pipeline/orchestration/direct-delivery.ts";
import * as revisions from "../../app/desktop/direct-delivery-change.ts";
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

async function mcpFixture(t: import("node:test").TestContext) {
  let service!: DirectDeliveryService;
  let host: DesktopDirectDelivery | undefined;
  t.after(async () => { await host?.close(); service?.dispose(); });
  const { order, project, profile, port } = await orderFixture(t, (root, projectRoot) => {
    service = new DirectDeliveryService(root);
    const created = service.startExternal(projectRoot, directDeliveryWorkspace(projectRoot).identity, "claude",
      { id: "original-request", text: "Check the original work order." });
    assert.ok(created.ok);
    return created.value.id;
  });
  const { projectRoot, deliveryId: taskId } = project;
  const { identity } = directDeliveryWorkspace(projectRoot);
  const scope = { client: "test-client", target: identity, projects: new Map([[identity, "project"]]) };
  let live = true;
  const mode = { enabled: true, revision: 1 };
  const ports = { project: { projectRoot, skillRoot: projectRoot, roles: {} }, decisionMode: () => mode };
  const selection: ExternalAiSelection = { projectRoot, identity, canonicalRoot: projectRoot, selectedAt: "now",
    selectionId: "selection", contractScope: scope, decisionAccess: { id: "grant", active: () => live } };
  let duringRead: (() => void) | undefined;
  const desktop = host = new DesktopDirectDelivery({ root: profile, contractScope: () => scope, runRole: async () => { throw Error("offline"); },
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
  return { current, edit, card, choose, delivery, host, ports, order, service, selection, profile, projectRoot, mode,
    revoke: () => { live = false; }, onRead: (fn: () => void) => { duringRead = fn; } };
}

function failedWith(result: DurableResult<unknown>, code: string) {
  assert.equal(result.ok, false);
  assert.equal(result.code, code);
}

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
  const renewed = { ...h.selection, decisionAccess: { id: "new-grant", active: () => true } };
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
  if (retry) failedWith(await h.choose(card, action), "invalid-arguments");
  assert.ok((await h.choose(card, action, "Check the update")).ok);
  assert.equal(h.current().decisions.at(-1)?.option, action);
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
