import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { availableDirectDependencyManagers, prepareDirectProjectDependencies } from "../../app/desktop/direct-delivery-dependency-managers.ts";
import { fileDigest } from "../../app/desktop/direct-delivery-file-store.ts";

const manifest = { name: "ans-dependency-test", version: "1.0.0", dependencies: { phaser: "3.90.0" } };
const ownerPaths = ["package.json", "package-lock.json", "third-party/phaser/"];
const request = { manager: "npm", exports: [
  { package: "phaser", source: "dist/phaser.min.js", target: "third-party/phaser/phaser.min.js" },
  { package: "phaser", source: "LICENSE.md", target: "third-party/phaser/LICENSE.md" },
] };

async function workspace(t: TestContext, value: unknown = manifest): Promise<string> {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), "ans-dependency-project-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), JSON.stringify(value));
  return root;
}

test("dependency registration exposes only managers whose manifest and lock the Worker owns", () => {
  assert.deepEqual(availableDirectDependencyManagers(["package.json"]), []);
  assert.deepEqual(availableDirectDependencyManagers(["package-lock.json"]), []);
  assert.deepEqual(availableDirectDependencyManagers(["third-party/phaser/"]), []);
  const [npm] = availableDirectDependencyManagers(ownerPaths);
  assert.equal(npm?.manager, "npm");
  assert.equal(npm?.manifestPath, "package.json");
  assert.equal(npm?.lockPath, "package-lock.json");
  assert.ok(npm?.automaticApproval);
});

test("npm approval preparation fixes commands and stages only sanitized inputs", async t => {
  const root = await workspace(t, { ...manifest, scripts: { postinstall: "forbidden sentinel" }, config: { credential: "sentinel" } });
  await writeFile(path.join(root, ".npmrc"), "registry=https://example.invalid/");
  const result = await prepareDirectProjectDependencies(root, request, ownerPaths);
  if (!result.ok) assert.fail(result.message);
  const app = result.value;
  t.after(() => app.dispose());
  assert.equal(app.manager, "npm");
  assert.deepEqual(app.packages, ["phaser@3.90.0"]);
  assert.equal(app.manifestSha256, fileDigest(await readFile(path.join(root, "package.json"))));
  assert.equal(app.lockPath, "package-lock.json");
  assert.notEqual(app.cwd, root);
  assert.equal(await app.isCurrent(), true);
  assert.deepEqual((await readdir(app.cwd)).sort(), ["global.npmrc", "package.json", "user.npmrc"]);
  assert.equal(await readFile(path.join(app.cwd, "user.npmrc"), "utf8"), "");
  assert.equal(await readFile(path.join(app.cwd, "global.npmrc"), "utf8"), "");
  assert.deepEqual(JSON.parse(await readFile(path.join(app.cwd, "package.json"), "utf8")), manifest);
  assert.deepEqual(app.commands.map(argv => argv.slice(0, 2)), [["npm", "install"], ["npm", "ci"]]);
  assert.deepEqual(app.commands.map(argv => argv.find(option => option.startsWith("--fetch-timeout="))),
    ["--fetch-timeout=20000", "--fetch-timeout=45000"]);
  for (const argv of app.commands) {
    for (const option of ["--ignore-scripts", "--workspaces=false", "--allow-directory=none", "--allow-file=none",
      "--allow-git=none", "--allow-remote=none", "--registry=https://registry.npmjs.org/", "--fetch-retries=1", `--prefix=${app.cwd}`]) {
      assert.ok(argv.includes(option), option);
    }
  }
  await writeFile(path.join(root, "package.json"), JSON.stringify({ ...manifest, description: "changed" }));
  const stale = await app.execute();
  assert.equal(stale.ok, false);
  assert.equal(!stale.ok && stale.code, "dependency-inputs-changed");
  assert.deepEqual((await readdir(app.cwd)).sort(), ["global.npmrc", "package.json", "user.npmrc"]);
  assert.deepEqual((await readdir(root)).sort(), [".npmrc", "package.json"]);
});

test("unsupported managers, aliases and out-of-scope outputs fail before approval", async t => {
  const root = await workspace(t);
  const unsupported = await prepareDirectProjectDependencies(root, { manager: "pip" }, ownerPaths);
  assert.equal(!unsupported.ok && unsupported.code, "dependency-manager-unsupported");
  for (const [changes, paths] of [
    [{}, ["package-lock.json", "third-party/phaser/"]],
    [{}, ["package.json", "third-party/phaser/"]],
    [{}, ["third-party/phaser/"]],
    [{}, ["package.json", "package-lock.json"]],
    [{ exports: [{ ...request.exports[0]!, source: "../package.json" }] }, ownerPaths],
    [{ exports: [{ ...request.exports[0]!, package: "undeclared" }] }, ownerPaths],
    [{ exports: [...request.exports, { ...request.exports[0]!, target: "third-party/phaser/PHASER.MIN.JS" }] }, ownerPaths],
  ] as const) {
    const denied = await prepareDirectProjectDependencies(root, { ...request, ...changes }, paths);
    assert.equal(!denied.ok && denied.code, "dependency-input-invalid");
  }
  for (const selector of ["npm:other@3.90.0", "^3.90.0", "file:../phaser"]) {
    await writeFile(path.join(root, "package.json"), JSON.stringify({ ...manifest, dependencies: { phaser: selector } }));
    const denied = await prepareDirectProjectDependencies(root, request, ownerPaths);
    assert.equal(!denied.ok && denied.code, "dependency-input-invalid", selector);
  }
  assert.deepEqual(await readdir(root), ["package.json"]);
});

test("a lockfile cannot redirect a pinned package to a different public archive", async t => {
  const root = await workspace(t);
  await writeFile(path.join(root, "package-lock.json"), JSON.stringify({
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    packages: {
      "": manifest,
      "node_modules/phaser": {
        version: "3.90.0",
        integrity: "sha512-YWJj",
        resolved: "https://registry.npmjs.org/unrelated/-/unrelated-3.90.0.tgz",
      },
    },
  }));
  const result = await prepareDirectProjectDependencies(root, request, ownerPaths);
  assert.equal(!result.ok && result.code, "dependency-input-invalid");
  if (!result.ok) assert.match(result.message, /expected public registry archive/);
  assert.deepEqual((await readdir(root)).sort(), ["package-lock.json", "package.json"]);
});

test("one approved npm installation produces verified Phaser bytes and a reusable lockfile",
  { skip: process.env.ANS_TEST_LIVE_NPM !== "1", timeout: 185_000 }, async t => {
    const root = await workspace(t);
    const result = await prepareDirectProjectDependencies(root, request, ownerPaths);
    if (!result.ok) assert.fail(result.message);
    const app = result.value;
    t.after(() => app.dispose());
    const installed = await app.execute(t.signal);
    if (!installed.ok) assert.fail(installed.message);
    const [library, license, lock] = installed.value.files;
    assert.equal(library!.package, "phaser");
    assert.equal(library!.version, "3.90.0");
    assert.equal(library!.path, "third-party/phaser/phaser.min.js");
    assert.equal(library!.sha256, "e92ddef111ba42e92d316979c732311757093688ea1810591cb7aa2858eba7a7");
    assert.match(license!.bytes.toString("utf8"), /MIT License|Permission is hereby granted/);
    assert.equal(lock!.path, "package-lock.json");
    assert.equal(lock!.sha256, installed.value.lockSha256);
    assert.deepEqual(await readdir(root), ["package.json"], "npm and its artifacts stay outside the worker directory");
    const replay = await app.execute();
    assert.equal(!replay.ok && replay.code, "dependency-npm-inputs-changed");
    await writeFile(path.join(root, "package-lock.json"), lock!.bytes);
    const again = await prepareDirectProjectDependencies(root, request, ownerPaths);
    if (!again.ok) assert.fail(again.message);
    t.after(() => again.value.dispose());
    assert.deepEqual(again.value.commands.map(argv => argv.slice(0, 2)), [["npm", "ci"]]);
  });
