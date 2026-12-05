import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDirectFilePort, directContractPathAllowed, directFileDeliveryDigest } from "../../app/desktop/direct-delivery-files.ts";
import { fileDigest, maxFileSize, readRegular, stable, writePrivate } from "../../app/desktop/direct-delivery-file-store.ts";
import type { DurableResult } from "../../src/model/durable-workflow.ts";

function unwrap<T>(result: DurableResult<T>): T {
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}

const current = () => true;
const fixturePort = (workRoot: string) => createDirectFilePort(workRoot, { windowsLocalAppData: path.dirname(workRoot) });
const workerMetadata = (profileRoot: string, projectRoot: string, deliveryId: string, operationId: string) => path.join(
  profileRoot, "direct-files", fileDigest(stable([projectRoot, deliveryId])).slice(0, 24), "workers", fileDigest(operationId).slice(0, 24));

test('approved command artifacts are sealed separately from source and exported only for matching candidate bytes', async () => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), 'ans-direct-artifacts-'));
  try {
    const projectRoot = path.join(root, 'project');
    const workRoot = path.join(root, 'private');
    const project = { projectRoot, deliveryId: 'artifact-delivery' };
    await Promise.all([mkdir(projectRoot), mkdir(workRoot)]);
    await writeFile(path.join(projectRoot, 'build.js'), 'const version = 1;');
    const port = fixturePort(workRoot);
    const candidate = unwrap(await port.prepareBaseline({ ...project, operationId: 'artifact-base' }, current));
    const binding = unwrap(await port.prepareWorker({ ...project, base: candidate, taskId: 'packager-job',
      operationId: 'packager-job', paths: ['build.js'] }, current));
    let permitted = true;
    const output = port.commandOutputs({ ...binding, roleId: 'packager' }, () => permitted);
    const outputRoot = await output.prepare();
    const artifact = 'portable.zip';
    const staged = path.join(outputRoot, artifact);
    const size = maxFileSize + 4096;
    const file = await open(staged, 'wx');
    try { await file.truncate(size); } finally { await file.close(); }
    const command = { outputRoot, outputs: [artifact], entries: candidate.files.map(({ path, sha256 }) => ({ path, sha256 })),
      argv: ['node', 'build.js'], transport: { argv: ['build.js'], cwd: binding.workspaceRoot }, roleId: 'packager',
      turnId: 'packager-turn', toolCallId: 'build-command', reviewedBy: 'operator', auditDigest: fileDigest('runtime-audit') };
    permitted = false;
    await assert.rejects(output.collect(command), { code: 'delivery-artifact-authorization-changed' });
    permitted = true;
    await assert.rejects(output.collect({ ...command, outputs: ['../portable.zip'] }), { code: 'delivery-artifact-scope-invalid' });
    const unexpected = path.join(outputRoot, 'unapproved.zip');
    await link(staged, unexpected);
    await assert.rejects(output.collect(command), { code: 'delivery-artifact-output-mismatch' });
    await assert.rejects(output.collect({ ...command, outputs: [artifact, 'unapproved.zip'] }), { code: 'delivery-artifact-file-unsafe' });
    await unlink(unexpected);
    const artifacts = await output.collect(command);
    assert.equal(artifacts[0]?.size, size);
    await output.dispose(outputRoot);
    assert.equal(existsSync(staged), false);
    const restarted = fixturePort(workRoot);
    const request = { ...project, candidate, artifacts };
    assert.deepEqual(unwrap(await restarted.readCommandArtifacts(request, current)), { artifacts, unavailable: [] });
    const stale = { ...request, candidate: { ...candidate, files: candidate.files.map(entry => ({ ...entry, sha256: fileDigest('stale') })) } };
    assert.deepEqual(unwrap(await restarted.readCommandArtifacts(stale, current)).artifacts, []);
    assert.equal((await restarted.publishCommandArtifacts(stale, current)).ok, false);
    const published = unwrap(await restarted.publishCommandArtifacts(request, current));
    assert.deepEqual(unwrap(await restarted.publishCommandArtifacts(request, current)), published);
    assert.equal((await stat(path.join(projectRoot, published[0]!))).size, size);
    assert.deepEqual(unwrap(await restarted.prepareBaseline({ ...project, operationId: 'after-publish' }, current)).files, candidate.files);
    await writeFile(path.join(projectRoot, published[0]!), 'unexpected replacement');
    assert.equal((await restarted.publishCommandArtifacts(request, current)).ok, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("concurrent Workers publish the same private blob without racing the verification read", async () => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "ans-direct-blob-publication-"));
  try {
    const publish = async (group: number) => {
      const bytes = Buffer.from(`// Snapshot evidence ${group}\n` + "shared module\n".repeat(512));
      const destination = path.join(root, fileDigest(bytes));
      const writes = Array.from({ length: 4 }, () => writePrivate(destination, bytes));
      const [observed] = await Promise.all([Promise.all([readRegular(destination, true), readRegular(destination, true)]), ...writes]);
      for (const record of observed) {
        assert.deepEqual(record?.bytes, bytes);
        assert.equal(record?.hash, fileDigest(bytes));
      }
      const conflicting = writePrivate(destination, Buffer.from("different content"));
      const afterConflict = readRegular(destination, true);
      await assert.rejects(conflicting, { code: "delivery-record-drift" });
      assert.deepEqual((await afterConflict)?.bytes, bytes);
    };
    await Promise.all(Array.from({ length: 60 }, (_, group) => publish(group)));
    assert.equal((await readdir(root)).length, 60, "temporary links are removed after publication");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("verification reserves bounded full text for criterion files and explicitly marks verified UTF-8 excerpts", async () => {
  const parent = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(parent, "ans-direct-candidate-text-"));
  const projectRoot = path.join(root, "project");
  const workRoot = path.join(root, "private");
  try {
    await Promise.all([mkdir(projectRoot), mkdir(workRoot)]);
    const rules = "\uFEFF" + "a".repeat(28_422);
    const testBody = "b".repeat(35_372);
    const oversize = Buffer.from("\uFEFF" + "头".repeat(26_000) + "尾");
    const bulkPaths = ["a.js", "b.js", "c.js", "d.js", "e.js"];
    await Promise.all([
      writeFile(path.join(projectRoot, "rules.js"), rules),
      writeFile(path.join(projectRoot, "test.js"), testBody),
      writeFile(path.join(projectRoot, "over.js"), oversize),
      writeFile(path.join(projectRoot, "binary.js"), Buffer.from([0, 1, 2])),
      ...bulkPaths.map(file => writeFile(path.join(projectRoot, file), "q".repeat(60 * 1024))),
    ]);
    const project = { projectRoot, deliveryId: "verification-content" };
    const port = fixturePort(workRoot);
    const snapshot = unwrap(await port.prepareBaseline({ ...project, operationId: "text-baseline" }, current));
    const criterionPaths = ["rules.js", "test.js"];
    const base = { ...project, snapshot };
    const legacy = unwrap(await port.readCandidate({ ...base, paths: criterionPaths }));
    assert.ok(legacy.every(file => file.text === undefined));

    const preferred = unwrap(await port.readCandidate({ ...base, paths: [...bulkPaths, ...criterionPaths],
      evidence: 'verification', prioritizePaths: criterionPaths }));
    const rulesEntry = preferred.find(file => file.path === "rules.js")!;
    assert.equal(rulesEntry.text, rules);
    assert.equal(rulesEntry.size, 28_425);
    assert.equal(createHash("sha256").update(rulesEntry.text!).digest("hex"), rulesEntry.sha256);
    assert.equal(preferred.find(file => file.path === "test.js")!.text, testBody);
    assert.ok(preferred.some(file => file.textOmission === 'request-limit'));
    assert.ok(preferred.reduce((bytes, file) => bytes + Buffer.byteLength(file.text ?? "")
      + (file.textExcerpts ?? []).reduce((partial, item) => partial + Buffer.byteLength(item.text), 0), 0) <= 256 * 1024);
    assert.equal((await port.readCandidate({ ...base, paths: criterionPaths, evidence: 'verification', prioritizePaths: ["a.js"] })).ok, false);

    const excerpted = unwrap(await port.readCandidate({ ...base, paths: ["binary.js", "over.js"], evidence: 'verification' }));
    assert.equal(excerpted[0]!.textOmission, 'not-utf8');
    assert.equal(excerpted[0]!.textExcerpts, undefined);
    const entry = excerpted[1]!;
    assert.equal(entry.sha256, createHash("sha256").update(oversize).digest("hex"));
    assert.equal(entry.text, undefined);
    assert.equal(entry.textOmission, 'file-limit');
    assert.equal(entry.textExcerpts?.length, 2);
    const [head, tail] = entry.textExcerpts!;
    assert.equal(head!.fromByte, 0);
    assert.ok(head!.toByte < tail!.fromByte);
    assert.equal(tail!.toByte, oversize.length);
    for (const excerpt of entry.textExcerpts!) {
      assert.deepEqual(Buffer.from(excerpt.text), oversize.subarray(excerpt.fromByte, excerpt.toByte));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("isolated file copies preserve dependencies, seal Worker evidence and resume the same approved delivery", async () => {
  const parent = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(parent, "ans-direct-files-"));
  const projectRoot = path.join(root, "project");
  const workRoot = path.join(root, "private");
  await Promise.all([mkdir(projectRoot), mkdir(workRoot)]);
  try {
    await Promise.all([mkdir(path.join(projectRoot, ".git")), mkdir(path.join(projectRoot, "node_modules"))]);
    await Promise.all([
      writeFile(path.join(projectRoot, ".git", "HEAD"), "leave Git metadata alone"),
      writeFile(path.join(projectRoot, "node_modules", "dependency.js"), "private dependency"),
      writeFile(path.join(projectRoot, ".env"), "PRIVATE_TOKEN=unavailable"),
      writeFile(path.join(projectRoot, "b.mjs"), "export const b=0;\n"),
      writeFile(path.join(projectRoot, "obsolete.mjs"), "obsolete\n"),
    ]);
    const project = { projectRoot, deliveryId: "test-delivery" };
    const baselineInput = { ...project, operationId: "baseline" };
    let port = fixturePort(workRoot);
    const base = unwrap(await port.prepareBaseline(baselineInput, current));
    assert.deepEqual(base.files.map(file => file.path), ["b.mjs", "obsolete.mjs"]);
    assert.equal(directContractPathAllowed(projectRoot, "../elsewhere", "production-write"), false);
    assert.equal(directContractPathAllowed(projectRoot, "docs/workflows/old.yml", "production-write"), false);
    assert.equal(directContractPathAllowed(projectRoot, ".env", "production-write"), false);
    assert.equal(directContractPathAllowed(projectRoot, "p/q.mjs", "production-write"), true);

    const first = { ...project, base, operationId: "copy-a", taskId: "task-a", paths: ["a.mjs", "obsolete.mjs"] };
    const second = { ...project, base, operationId: "copy-b", taskId: "task-b", paths: ["b.mjs"] };
    const [a, b] = (await Promise.all([port.prepareWorker(first, current), port.prepareWorker(second, current)])).map(unwrap);
    assert.notEqual(a!.workspaceRoot, b!.workspaceRoot);
    assert.equal(await readFile(path.join(a!.workspaceRoot, "b.mjs"), "utf8"), "export const b=0;\n");
    assert.equal(existsSync(path.join(a!.workspaceRoot, ".git")), false);
    assert.equal(existsSync(path.join(b!.workspaceRoot, ".env")), false);
    await writeFile(path.join(a!.workspaceRoot, "b.mjs"), "outside allowed write set\n");
    const outside = await port.settleWorker({ binding: a!, base }, current);
    assert.equal(outside.ok, false);
    if (!outside.ok) assert.equal(outside.code, "delivery-worker-out-of-scope");
    await writeFile(path.join(a!.workspaceRoot, "b.mjs"), "export const b=0;\n");
    await Promise.all([
      writeFile(path.join(a!.workspaceRoot, "a.mjs"), "export const a=1;\n"),
      writeFile(path.join(b!.workspaceRoot, "b.mjs"), "export const b=2;\n"),
      unlink(path.join(a!.workspaceRoot, "obsolete.mjs")),
    ]);
    const [receiptA, receiptB] = (await Promise.all([
      port.settleWorker({ binding: a!, base }, current), port.settleWorker({ binding: b!, base }, current),
    ])).map(unwrap);
    await writeFile(path.join(a!.workspaceRoot, "a.mjs"), "changed after formal handback\n");
    const integrateInput = { ...project, operationId: "wave-1", base, workers: [receiptA!, receiptB!] };
    assert.equal((await port.integrate({ ...integrateInput, workers: [{ ...receiptA!, id: "spoofed" }] }, current)).ok, false);
    const interim = unwrap(await port.integrate(integrateInput, current));
    const c = unwrap(await port.prepareWorker({ ...project, operationId: "copy-c", base: interim, taskId: "task-c", paths: ["c.mjs"] }, current));
    assert.equal(await readFile(path.join(c.workspaceRoot, "a.mjs"), "utf8"), "export const a=1;\n");
    assert.equal(await readFile(path.join(c.workspaceRoot, "b.mjs"), "utf8"), "export const b=2;\n");
    await writeFile(path.join(c.workspaceRoot, "c.mjs"), "import {a} from './a.mjs';\nimport {b} from './b.mjs';\nexport const c=a+b;\n");
    const receiptC = unwrap(await port.settleWorker({ binding: c, base: interim }, current));
    const candidate = unwrap(await port.integrate({ ...project, operationId: "wave-2", base: interim, workers: [receiptC] }, current));
    const firstItem = { id: "item-a", dependsOn: [], paths: first.paths, receipts: [receiptA!] };
    const secondItem = { id: "item-b", dependsOn: [], paths: second.paths, receipts: [receiptB!] };
    const dependentItem = { id: "item-c", dependsOn: [firstItem.id, secondItem.id], paths: ["c.mjs"], receipts: [receiptC] };
    const replay = unwrap(await port.rebase({ ...project, operationId: "replay", base,
      items: [firstItem, secondItem, dependentItem] }, current));
    assert.deepEqual(replay.itemIds, ["item-a", "item-b", "item-c"]);
    assert.deepEqual(replay.taskIds, ["task-a", "task-b", "task-c"]);
    assert.deepEqual(replay.snapshot.files, candidate.files);
    assert.notEqual(replay.snapshot.id, candidate.id);
    const afterRestart = unwrap(await fixturePort(workRoot).rebase({ ...project, operationId: "replay", base,
      items: [firstItem, secondItem, dependentItem] }, current));
    assert.deepEqual(afterRestart, replay);
    const partial = unwrap(await port.rebase({ ...project, operationId: "partial-replay", base,
      items: [{ ...firstItem, receipts: [{ ...receiptA!, id: "spoofed" }] }, secondItem, dependentItem] }, current));
    assert.deepEqual(partial.itemIds, ["item-b"]);
    assert.deepEqual(partial.taskIds, ["task-b"]);
    assert.deepEqual(partial.snapshot.files.map(file => file.path), ["b.mjs", "obsolete.mjs"]);
    const drift = unwrap(await port.rebase({ ...project, operationId: "before-drift", base: interim,
      items: [firstItem] }, current));
    assert.deepEqual(drift, { snapshot: interim, itemIds: [], taskIds: [] });
    const readback = unwrap(await port.readCandidate({ ...project, snapshot: candidate, paths: ["a.mjs", "c.mjs"] }));
    assert.equal(readback[0]!.text, "export const a=1;\n");
    assert.match(readback[1]!.text ?? "", /c=a\+b/);
    assert.equal((await port.readCandidate({ ...project, snapshot: candidate, paths: [".env"] })).ok, false);
    const writePaths = ["a.mjs", "b.mjs", "c.mjs", "obsolete.mjs"];
    const previewInput = { ...project, baseline: base, candidate, writePaths };
    const snapshot = unwrap(await port.preview(previewInput));
    const contractSha256 = "a".repeat(64);
    const reportSha256 = "b".repeat(64);
    const approval = { id: "approved-release", digest: directFileDeliveryDigest(project.deliveryId, contractSha256, reportSha256, snapshot) };
    const publication = { ...previewInput, snapshot, contractSha256, reportSha256, approval };
    assert.equal((await port.publish({ ...publication, reportSha256: "c".repeat(64) }, current)).ok, false);
    await writeFile(path.join(projectRoot, "b.mjs"), "external change after approval\n");
    const conflicted = await port.publish(publication, current);
    assert.equal(conflicted.ok, false);
    if (!conflicted.ok) assert.equal(conflicted.code, "delivery-publish-file-conflict");
    assert.equal(existsSync(path.join(projectRoot, "a.mjs")), false);
    assert.equal(await readFile(path.join(projectRoot, "b.mjs"), "utf8"), "external change after approval\n");
    await writeFile(path.join(projectRoot, "b.mjs"), "export const b=0;\n");
    const interrupted = await port.publish(publication, () => existsSync(path.join(projectRoot, "b.mjs")));
    assert.equal(interrupted.ok, false);
    assert.equal(existsSync(path.join(projectRoot, "a.mjs")), true);
    assert.equal(existsSync(path.join(projectRoot, "b.mjs")), false);
    port = fixturePort(workRoot);
    const receipt = unwrap(await port.publish(publication, current));
    assert.deepEqual(receipt.files, writePaths);
    assert.equal(await readFile(path.join(projectRoot, "b.mjs"), "utf8"), "export const b=2;\n");
    assert.equal(existsSync(path.join(projectRoot, "obsolete.mjs")), false);
    assert.equal(await readFile(path.join(projectRoot, ".git", "HEAD"), "utf8"), "leave Git metadata alone");
    assert.equal(await readFile(path.join(projectRoot, ".env"), "utf8"), "PRIVATE_TOKEN=unavailable");
    assert.deepEqual(unwrap(await port.publish(publication, current)), receipt);
    assert.deepEqual(unwrap(await port.prepareBaseline(baselineInput, current)), base);
  } finally {
    assert.equal(path.dirname(root), parent);
    await rm(root, { recursive: true, force: true });
  }
});

test("file baseline rejects linked source paths and never follows them", async t => {
  const parent = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(parent, "ans-direct-file-links-"));
  const projectRoot = path.join(root, "project");
  const other = path.join(root, "other");
  const workRoot = path.join(root, "private");
  await Promise.all([mkdir(projectRoot), mkdir(other), mkdir(workRoot)]);
  try {
    await writeFile(path.join(other, "data.mjs"), "outside file\n");
    let aliasedPath = "linked/data.mjs";
    try {
      await symlink(other, path.join(projectRoot, "linked"), process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      t.diagnostic("The Windows sandbox denies junction creation. Exercising a real hard-linked file instead.");
      aliasedPath = "linked.mjs";
      await link(path.join(other, "data.mjs"), path.join(projectRoot, aliasedPath));
    }
    assert.equal(directContractPathAllowed(projectRoot, aliasedPath, "production-write"), false);
    const result = await createDirectFilePort(workRoot).prepareBaseline({ projectRoot, deliveryId: "links", operationId: "baseline" }, current);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "delivery-file-unsafe");
    assert.equal(await readFile(path.join(other, "data.mjs"), "utf8"), "outside file\n");
  } finally {
    assert.equal(path.dirname(root), parent);
    await rm(root, { recursive: true, force: true });
  }
});

test("a Worker can restore the recorded bytes and settle after an external edit to its copy", async () => {
  const parent = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(parent, "ans-direct-worker-write-"));
  const project = { projectRoot: path.join(root, "project"), deliveryId: "written-files" };
  const workRoot = path.join(root, "private");
  await Promise.all([mkdir(project.projectRoot), mkdir(workRoot)]);
  try {
    const prior = "export const value=0;\n";
    const previous = "export const value=1;\n";
    const signed = "export const value=2;\n";
    const companion = "export const other=3;\n";
    const digest = (text: string) => createHash("sha256").update(text).digest("hex");
    await writeFile(path.join(project.projectRoot, "entry.mjs"), prior);
    let port = fixturePort(workRoot);
    const base = unwrap(await port.prepareBaseline({ ...project, operationId: "baseline" }, current));
    const binding = unwrap(await port.prepareWorker({ ...project, operationId: "worker-copy", taskId: "worker-one",
      base, paths: ["entry.mjs", "other.mjs"] }, current));
    const entry = path.join(binding.workspaceRoot, "entry.mjs");
    await Promise.all([writeFile(entry, previous), writeFile(path.join(binding.workspaceRoot, "other.mjs"), companion)]);
    const expectedWrites = [
      { path: "entry.mjs", digest: digest(previous) },
      { path: "entry.mjs", digest: digest(signed) },
      { path: "other.mjs", digest: digest(companion) },
    ];
    const settle = { binding, base, expectedWrites };
    const incorrect = await port.settleWorker(settle, current);
    assert.equal(incorrect.ok, false);
    if (!incorrect.ok) assert.equal(incorrect.code, "delivery-worker-write-receipt-drift");
    await writeFile(entry, prior);
    const reverted = await port.settleWorker(settle, current);
    assert.equal(reverted.ok, false);
    if (!reverted.ok) assert.equal(reverted.code, "delivery-worker-write-receipt-drift");
    assert.equal((await port.settleWorker({ binding, base, allowUnchanged: true, expectedWrites: [] }, current)).ok, false);
    assert.equal(existsSync(path.join(workerMetadata(workRoot, project.projectRoot, project.deliveryId, binding.operationId), "settled.json")), false);
    await writeFile(entry, signed);
    port = fixturePort(workRoot);
    const receipt = unwrap(await port.settleWorker(settle, current));
    assert.deepEqual(receipt.changes.map(change => change.after), [digest(signed), digest(companion)]);
    assert.equal((await port.settleWorker({ ...settle, expectedWrites: [expectedWrites[0]!, expectedWrites[2]!] }, current)).ok, false);
    assert.deepEqual(unwrap(await port.settleWorker(settle, current)), receipt);
  } finally {
    assert.equal(path.dirname(root), parent);
    await rm(root, { recursive: true, force: true });
  }
});

test("Windows Worker launches native commands from a short root with a deep profile and reopens the same placement",
  { skip: process.platform !== "win32" }, async () => {
    const parent = await realpath(os.tmpdir());
    const root = await mkdtemp(path.join(parent, "ans-cwd-"));
    const projectRoot = path.join(root, "project");
    const workRoot = path.join(root, "x".repeat(70), "y".repeat(65), "profile");
    const localAppData = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = root;
    await Promise.all([mkdir(projectRoot), mkdir(workRoot, { recursive: true })]);
    try {
      const project = { projectRoot, deliveryId: "deep-profile" };
      const port = createDirectFilePort(workRoot);
      const base = unwrap(await port.prepareBaseline({ ...project, operationId: "base" }, current));
      const work = { ...project, operationId: "operation-one", taskId: "task-one", base, paths: ["one.mjs"] };
      const previousCwd = path.join(workerMetadata(workRoot, projectRoot, project.deliveryId, work.operationId), "workspace");
      assert.ok(previousCwd.length > 259, `legacy cwd length ${previousCwd.length}`);
      const other = { ...work, operationId: "operation-two", taskId: "task-two", paths: ["two.mjs"] };
      const first = unwrap(await port.prepareWorker(work, current));
      const second = unwrap(await port.prepareWorker(other, current));
      assert.ok(first.workspaceRoot.length <= 240, `Worker cwd length ${first.workspaceRoot.length}`);
      assert.ok(first.workspaceRoot.startsWith(path.join(root, "ANSW") + path.sep));
      assert.notEqual(first.workspaceRoot, second.workspaceRoot);
      await Promise.all([
        writeFile(path.join(first.workspaceRoot, "one.mjs"), "export const first = 1;\n"),
        writeFile(path.join(second.workspaceRoot, "two.mjs"), "export const second = 2;\n"),
      ]);
      assert.equal(existsSync(path.join(first.workspaceRoot, "two.mjs")), false);
      assert.equal(existsSync(path.join(second.workspaceRoot, "one.mjs")), false);
      for (const [binding, file] of [[first, "one.mjs"], [second, "two.mjs"]] as const) {
        const result = spawnSync(process.execPath, ["--check", file], { cwd: binding.workspaceRoot, encoding: "utf8", windowsHide: true });
        assert.equal(result.status, 0, String(result.error ?? result.stderr));
      }
      process.env.LOCALAPPDATA = path.join(root, "different-setting-after-restart");
      const reopened = createDirectFilePort(workRoot);
      assert.deepEqual(unwrap(await reopened.prepareWorker(work, current)), first);
      assert.deepEqual(unwrap(await reopened.settleWorker({ binding: first, base }, current)).changes.map(change => change.path), ["one.mjs"]);
      const missingRoot = await reopened.prepareWorker({ ...work, operationId: "operation-without-safe-root" }, current);
      assert.equal(missingRoot.ok, false);
      if (!missingRoot.ok) assert.equal(missingRoot.code, "delivery-worker-local-root-unavailable");

      const displaced = path.join(path.dirname(second.workspaceRoot), "moved");
      await rename(second.workspaceRoot, displaced);
      await mkdir(second.workspaceRoot);
      const substituted = await reopened.prepareWorker(other, current);
      assert.equal(substituted.ok, false);
      if (!substituted.ok) assert.equal(substituted.code, "delivery-worker-binding-drift");

      // The old appData-relative binding remains readable, even with no new safe root available.
      const legacyDir = workerMetadata(workRoot, projectRoot, project.deliveryId, "old-operation");
      const workspaceRoot = path.join(legacyDir, "workspace");
      const legacy = { ...project, operationId: "old-operation", taskId: "task-legacy", paths: ["legacy.mjs"], baseId: base.id, workspaceRoot };
      await mkdir(workspaceRoot, { recursive: true });
      await writeFile(path.join(legacyDir, "binding.json"), stable(legacy));
      assert.deepEqual(unwrap(await reopened.prepareWorker({ ...legacy, base }, current)), legacy);
    } finally {
      if (localAppData === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = localAppData;
      assert.equal(path.dirname(root), parent);
      await rm(root, { recursive: true, force: true });
    }
  });
