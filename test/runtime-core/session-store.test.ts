import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdtemp, rm, readdir, readFile, realpath, writeFile, symlink, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRuntimeSessionStore, readRuntimeSessionHistory, readRuntimeDocumentRevisionRejections,
  verifyClaudeNativeSessionIsolation } from "../../src/provider/runtime/session-store.ts";
import type { RuntimeKind, RuntimeSessionRecord } from "../../src/model/runtime.ts";
const record = (roleId: string, runtime: RuntimeKind, contextSource: RuntimeSessionRecord["contextSource"] = "fresh"): RuntimeSessionRecord => ({ version: 1, id: "ans-id", roleId, runtime, contextSource, nativeSessionId: "native-id", createdAt: "2026-10-14T00:00:00.000Z", updatedAt: "2026-10-14T00:00:00.000Z" });
const temp = async () => mkdtemp(path.join(await realpath(os.tmpdir()), "ans-store-"));

test("legacy Claude draft reader requires the exact closed delivery and paired tool rejection", async t => {
  const root = await temp();
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectRoot = await realpath(await mkdtemp(path.join(root, "project-")));
  const options = { projectRoot, roleId: "verifier", runtime: "claude" as const, claudeNativeRoot: path.join(root, "native") };
  const store = createRuntimeSessionStore(options);
  const nativeSessionId = randomUUID();
  await store.saveSession({ ...record(options.roleId, options.runtime), nativeSessionId });
  const directory = path.join(store.nativeDirectory, "projects", "test-project");
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, nativeSessionId + ".jsonl");
  const stamp = (second: number) => `2026-10-14T00:00:${String(second).padStart(2, "0")}.000Z`;
  const wire = (text: string, second: number) => {
    const uuid = randomUUID();
    return { type: "user", uuid, timestamp: stamp(second), message: { role: "user", content: `[ANS_INPUT_CONTEXT:${uuid}]\n${text}` } };
  };
  const rejected = (toolUseId: string, content: string, second: number, falseAssistant = false) => {
    const uuid = randomUUID();
    return [{ type: "assistant", uuid, timestamp: stamp(second), message: { role: "assistant", content: [{
      type: "tool_use", name: "mcp__ans__submit_document_revision", id: toolUseId, input: { content },
    }] } }, { type: "user", sourceToolAssistantUUID: falseAssistant ? randomUUID() : uuid, timestamp: stamp(second),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: true,
        content: "submit_document_revision：document-revision-candidate-evidence · 独立审计项须明确实际行为、允许的来源及需核对的交付文件。",
      }] } }];
  };
  const rows = [wire("previous delivery", 1), ...rejected("old", "old draft", 2), wire("exact delivery", 3),
    ...rejected("wrong pair", "invalid pairing", 5, true), ...rejected("first", "first rejected draft", 6),
    ...rejected("last", "last rejected draft", 10), wire("other delivery", 11), ...rejected("other", "other draft", 12)];
  const publish = (lines: typeof rows) => writeFile(file, lines.map(row => JSON.stringify({
    cwd: projectRoot, sessionId: nativeSessionId, isSidechain: false, ...row,
  })).join("\n") + "\n");
  const criteria = { ...options, deliveryInputDigest: createHash("sha256").update("exact delivery").digest("hex"),
    deniedAt: stamp(10), endedAt: stamp(13) };
  await publish(rows);
  assert.deepEqual((await readRuntimeDocumentRevisionRejections(criteria)).map(({ toolUseId, content, nativeSessionId: session }) =>
    [toolUseId, content, session]), [["first", "first rejected draft", nativeSessionId], ["last", "last rejected draft", nativeSessionId]]);
  assert.deepEqual(await readRuntimeDocumentRevisionRejections({ ...criteria, deniedAt: stamp(2) }), []);
  assert.deepEqual(await readRuntimeDocumentRevisionRejections({ ...criteria, deniedAt: stamp(13) }), []);
  assert.deepEqual(await readRuntimeDocumentRevisionRejections({ ...criteria, endedAt: stamp(9) }), []);
  assert.deepEqual(await readRuntimeDocumentRevisionRejections({ ...criteria, deliveryInputDigest: "a".repeat(64) }), []);
  await publish([...rows, wire("exact delivery", 13)]);
  assert.deepEqual(await readRuntimeDocumentRevisionRejections(criteria), []);
});

/** K4（2026-11-16，KR-33）：目录链接能力适配——优先真实符号链接；Windows 无
 *  SeCreateSymbolicLinkPrivilege 时 EPERM，改用 junction（lstat().isSymbolicLink() 同样为 true，
 *  store 的「非普通目录」拒绝语义不变）。返回实际链接种类供诊断；非 Windows/非 EPERM 如实抛出。 */
async function directoryLink(target: string, link: string): Promise<"symlink" | "junction"> {
  try { await symlink(target, link, "dir"); return "symlink"; }
  catch (error) {
    if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    await symlink(target, link, "junction"); return "junction";
  }
}

test("store: creation/read stay lazy; roles/runtimes never share index or replay", async () => {
  const root = await temp();
  try {
    const codex = createRuntimeSessionStore({ projectRoot: root, roleId: "role", runtime: "codex" });
    assert.equal(await codex.readLatest(), undefined); assert.deepEqual(await codex.readReplay(), []);
    assert.deepEqual(await readdir(root), []);
    await codex.saveSession(record("role", "codex", "recovered"));
    await codex.appendReplay([{ kind: "user", text: "past input", at: "now" }]);
    const reopened = await readRuntimeSessionHistory({ projectRoot: root, roleId: "role", runtime: "codex" });
    assert.equal(reopened.record?.nativeSessionId, "native-id");
    assert.equal(reopened.record?.contextSource, "recovered");
    assert.equal(reopened.entries[0]?.text, "past input");
    for (const [roleId, runtime] of [["other", "codex"], ["role", "claude"], ["role", "pi"]] as const) {
      const other = createRuntimeSessionStore({ projectRoot: root, roleId, runtime });
      assert.equal(await other.readLatest(), undefined); assert.deepEqual(await other.readReplay(), []);
      assert.equal(other.legacyDirectory !== undefined, runtime === "pi");
    }
    await assert.rejects(codex.saveSession(record("role", "claude")), /不匹配/);
    assert.equal(JSON.parse(await readFile(path.join(codex.directory, "ans", "index.json"), "utf8")).runtime, "codex");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("store: concurrent writes serialize; corrupt history fails honestly", async () => {
  const root = await temp();
  try {
    const store = createRuntimeSessionStore({ projectRoot: root, roleId: "role", runtime: "claude" });
    await Promise.all(Array.from({ length: 25 }, (_, index) => store.appendReplay([{ at: "now", kind: "user", text: String(index) }])));
    assert.equal((await store.readReplay()).length, 25);
    await writeFile(path.join(store.directory, "ans", "replay.jsonl"), "{broken}\n");
    await assert.rejects(store.readReplay(), /第 1 行/);
    await store.appendReplay([{ at: "now", kind: "user", text: "append does not parse all previous records" }]);
    await assert.rejects(store.readReplay(), /第 1 行/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("store: traversal, mismatched scope and symlinked runtime directories rejected", async (t) => {
  const root = await temp(); const outside = await temp();
  try {
    assert.throws(() => createRuntimeSessionStore({ projectRoot: root, roleId: "../other", runtime: "codex" }), /roleId/);
    const parent = path.join(root, ".ans", "sessions", "role"); await mkdir(parent, { recursive: true });
    t.diagnostic(JSON.stringify({ linkKind: await directoryLink(outside, path.join(parent, "codex")), platform: process.platform }));
    const store = createRuntimeSessionStore({ projectRoot: root, roleId: "role", runtime: "codex" });
    await assert.rejects(store.saveSession(record("role", "codex")), /不是普通目录/);
    assert.deepEqual(await readdir(outside), []);
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test("store: native validation stays lazy and native symlink is rejected before effects", async (t) => {
  const root = await temp(); const outside = await temp();
  try {
    const store = createRuntimeSessionStore({ projectRoot: root, roleId: "core", runtime: "codex" });
    await store.validateNativeDirectory?.(); assert.deepEqual(await readdir(root), []);
    await mkdir(store.directory, { recursive: true });
    t.diagnostic(JSON.stringify({ linkKind: await directoryLink(outside, store.nativeDirectory), platform: process.platform }));
    await assert.rejects(store.prepareNativeDirectory!(), /不是普通目录/);
    await assert.rejects(store.readLatest(), /不是普通目录/);
    assert.deepEqual(await readdir(outside), []);
    await rm(store.nativeDirectory); await store.prepareNativeDirectory?.();
    assert.deepEqual(await readdir(store.nativeDirectory), []);
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test("store: Claude cache is stable outside the audited project and separate for each project and role", async t => {
  const host = await temp();
  t.after(() => rm(host, { recursive: true, force: true }));
  const root = path.join(host, "project");
  const otherRoot = path.join(host, "other-project");
  const claudeNativeRoot = path.join(host, "app-data");
  await mkdir(root);
  await mkdir(otherRoot);
  const options = { projectRoot: root, roleId: "core", runtime: "claude" as const, claudeNativeRoot };
  const store = createRuntimeSessionStore(options);
  await store.validateNativeDirectory?.();
  assert.equal(await store.readLatest(), undefined);
  assert.deepEqual((await readdir(host)).sort(), ["other-project", "project"]);
  assert.equal(path.dirname(store.nativeDirectory), claudeNativeRoot);
  assert.equal(createRuntimeSessionStore({ ...options, projectRoot: path.join(root, ".") }).nativeDirectory, store.nativeDirectory);
  assert.notEqual(createRuntimeSessionStore({ ...options, projectRoot: otherRoot }).nativeDirectory, store.nativeDirectory);
  assert.notEqual(createRuntimeSessionStore({ ...options, roleId: "other" }).nativeDirectory, store.nativeDirectory);
  assert.equal(createRuntimeSessionStore({ ...options, runtime: "pi" }).nativeDirectory,
    path.join(root, ".ans", "sessions", "core", "pi", "native"));
  assert.throws(() => createRuntimeSessionStore({ ...options, claudeNativeRoot: path.join(root, ".ans", "cache") }), /项目外/);
  await store.prepareNativeDirectory?.();
  await mkdir(path.join(store.nativeDirectory, "plugins"));
  await writeFile(path.join(store.nativeDirectory, "plugins", "plugin-directory-cache-v2.json"), "{}");
  assert.deepEqual(await readdir(root), []);
  await store.saveSession(record("core", "claude"));
  assert.deepEqual(await readdir(store.directory), ["ans"]);
  assert.equal((await createRuntimeSessionStore(options).readLatest())?.nativeSessionId, "native-id");
});

test("store: Claude migrates only the indexed transcript and keeps the latest copy through reopen", async t => {
  const host = await temp();
  t.after(() => rm(host, { recursive: true, force: true }));
  const projectRoot = path.join(host, "project");
  await mkdir(projectRoot);
  const options = { projectRoot, runtime: "claude" as const, roleId: "core", claudeNativeRoot: path.join(host, "app-data") };
  const store = createRuntimeSessionStore(options);
  const id = "01234567-89ab-4cde-8fed-0123456789ab";
  const other = "12345678-9abc-4def-8123-123456789abc";
  const legacy = path.join(store.directory, "native");
  const legacyProject = path.join(legacy, "projects", "the-project");
  await mkdir(legacyProject, { recursive: true });
  await mkdir(path.join(legacy, "plugins"));
  await writeFile(path.join(legacy, "plugins", "plugin-directory-cache-v2.json"), "old cache");
  await writeFile(path.join(legacy, ".claude.json"), "old settings");
  await writeFile(path.join(legacyProject, `${id}.jsonl`), "old transcript\n");
  await writeFile(path.join(legacyProject, `${other}.jsonl`), "not selected\n");
  await store.saveSession({ ...record("core", "claude"), nativeSessionId: id });
  await store.prepareNativeDirectory?.();
  const project = path.join(store.nativeDirectory, "projects", "the-project");
  const target = path.join(project, `${id}.jsonl`);
  assert.deepEqual(await readdir(store.nativeDirectory), ["projects"]);
  assert.deepEqual(await readdir(project), [`${id}.jsonl`]);
  assert.equal(await readFile(target, "utf8"), "old transcript\n");
  assert.equal(await readFile(path.join(legacyProject, `${id}.jsonl`), "utf8"), "old transcript\n");
  await writeFile(target, "newer SDK transcript\n");
  // Recover a restart between publishing the complete transcript and removing its staging name.
  const temporary = path.join(project, `.ans-migrate-${id}-${other}`);
  await link(target, temporary);
  const reopened = createRuntimeSessionStore(options);
  await reopened.prepareNativeDirectory?.();
  assert.deepEqual(await readdir(project), [`${id}.jsonl`]);
  assert.equal(await readFile(target, "utf8"), "newer SDK transcript\n");
  assert.equal((await reopened.readLatest())?.nativeSessionId, id);
});

test("store: Claude rejects a linked app-data root before creating any SDK state", async t => {
  const host = await temp();
  t.after(() => rm(host, { recursive: true, force: true }));
  const projectRoot = path.join(host, "project");
  const claudeNativeRoot = path.join(host, "host-alias");
  await mkdir(projectRoot);
  await directoryLink(projectRoot, claudeNativeRoot);
  const store = createRuntimeSessionStore({ projectRoot, roleId: "core", runtime: "claude", claudeNativeRoot });
  await assert.rejects(store.prepareNativeDirectory!(), /不是普通目录/);
  assert.deepEqual(await readdir(projectRoot), []);
});

test("store: Claude isolation proof is read-only, stable, and bound to the project and role", async t => {
  const root = await temp();
  const other = await temp();
  t.after(() => Promise.all([root, other].map(dir => rm(dir, { recursive: true, force: true }))));
  const proof = await verifyClaudeNativeSessionIsolation(root, "core");
  assert.match(proof, /^[a-f0-9]{64}$/);
  assert.equal(await verifyClaudeNativeSessionIsolation(path.join(root, "."), "core"), proof);
  assert.equal(await verifyClaudeNativeSessionIsolation(root, "core", other), proof);
  assert.notEqual(await verifyClaudeNativeSessionIsolation(root, "other"), proof);
  assert.notEqual(await verifyClaudeNativeSessionIsolation(other, "core"), proof);
  const store = createRuntimeSessionStore({ projectRoot: root, roleId: "core", runtime: "claude" });
  for (const skillRoot of [path.dirname(store.nativeDirectory), store.nativeDirectory, path.join(store.nativeDirectory, "skills")]) {
    await assert.rejects(verifyClaudeNativeSessionIsolation(root, "core", skillRoot), /技能目录重叠/);
  }
  assert.deepEqual(await readdir(root), []);
  assert.deepEqual(await readdir(other), []);
});

test("store: Claude isolation proof resolves parent junctions of an audited skill root", async t => {
  const root = await temp();
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectRoot = path.join(root, "project");
  const alias = path.join(root, "home-alias");
  const home = await realpath(os.homedir());
  await mkdir(projectRoot);
  await directoryLink(home, alias);
  const store = createRuntimeSessionStore({ projectRoot, roleId: "core", runtime: "claude" });
  const aliasedNativeDirectory = path.join(alias, path.relative(home, store.nativeDirectory));
  for (const skillRoot of [path.dirname(aliasedNativeDirectory), path.join(aliasedNativeDirectory, "skills")]) {
    await assert.rejects(verifyClaudeNativeSessionIsolation(projectRoot, "core", skillRoot), /技能目录重叠/);
  }
  assert.deepEqual(await readdir(projectRoot), []);
});
