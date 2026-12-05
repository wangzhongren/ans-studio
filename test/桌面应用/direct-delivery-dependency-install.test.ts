import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import type { ProjectDependencyReceipt } from "../../src/model/runtime.ts";
import { makeDirectDependencyInstaller } from "../../app/desktop/direct-delivery-dependency-install.ts";
import { buildShellConfirmRequest, describeShellCommand, plainReasonFor } from "../../app/desktop/operator-channel.ts";

for (const scenario of ["allow", "manual", "deny", "stale", "collision", "redirect", "resume-published"] as const) {
  test(`direct dependency approval publishes only verified work-order output (${scenario})`, async t => {
    const temporary = await realpath(await mkdtemp(path.join(tmpdir(), "ans-dep-install-")));
    t.after(() => rm(temporary, { recursive: true, force: true }));
    const root = path.join(temporary, "worker");
    const outside = path.join(temporary, "outside");
    await mkdir(root);
    const manifest = Buffer.from('{"name":"example","dependencies":{"demo":"1.0.0"}}');
    await writeFile(path.join(root, "package.json"), manifest);
    if (scenario === "collision") {
      await mkdir(path.join(root, "assets"));
      await writeFile(path.join(root, "assets/demo.js"), "existing bytes");
    }
    if (scenario === "redirect") await mkdir(outside);
    const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
    const output = (file: string, body: string) => {
      const bytes = Buffer.from(body);
      return { path: file, bytes, sha256: digest(bytes) };
    };
    const lock = output("package-lock.json", '{"lockfileVersion":3}');
    const asset = { ...output("assets/demo.js", "// installed asset"), package: "demo", version: "1.0.0", source: "dist/demo.js" };
    if (scenario === "resume-published") {
      await mkdir(path.join(root, "assets"));
      await writeFile(path.join(root, asset.path), asset.bytes);
      await writeFile(path.join(root, lock.path), lock.bytes);
    }
    const seen: string[] = [];
    const settled: string[] = [];
    let live = true;
    let approvedBy: string | undefined;
    let failure: string | undefined;
    const install = makeDirectDependencyInstaller({
      root, paths: ["package.json", "package-lock.json", "assets/demo.js"], projectRoot: temporary,
      roleId: "package-owner", runtime: "claude", signal: new AbortController().signal,
      current: turnId => live && turnId === "turn-1",
      review: async (prompt, metadata) => {
        seen.push("review");
        assert.match(prompt.reason!, /demo@1\.0\.0/);
        assert.match(prompt.reason!, /npm.*ci/);
        assert.match(prompt.reason!, /ignore-scripts/);
        assert.equal(prompt.cwd, root);
        assert.equal(metadata?.directWorkerRoot, root);
        const card = buildShellConfirmRequest("sc-dependency", describeShellCommand(prompt), undefined,
          { projectDependencyInstall: metadata?.projectDependencyInstall });
        assert.match(card.reasonRaw ?? "", /--fetch-timeout/);
        assert.notEqual(card.reasonPlain, plainReasonFor("timeout"));
        const judgeRequest = { command: prompt.command, argv: prompt.argv, cwd: prompt.cwd, toolCallId: prompt.toolCallId,
          roleId: "package-owner", projectRoot: temporary, runtime: "claude", policy: "project", tier: null } as const;
        if (scenario === "manual") {
          assert.equal(prompt.manualOnly, true);
          assert.equal(metadata?.judge, undefined);
        } else {
          assert.equal(prompt.manualOnly, undefined);
          assert.equal((await metadata?.judge?.(judgeRequest))?.verdict, "allow");
          assert.equal((await metadata?.judge?.({ ...judgeRequest, argv: ["npm", "install"] }))?.verdict, "deny");
        }
        if (scenario === "stale") live = false;
        return scenario === "deny" ? { outcome: "deny", reason: "Operator declined this package." } : { outcome: "allow", operatorId: "reviewer" };
      },
      claimWrite: async claim => {
        const file = path.relative(root, claim.targetPath).split(path.sep).join("/");
        seen.push("claim:" + file);
        if (scenario === "redirect") {
          await rmdir(path.join(root, "assets"));
          try {
            await symlink(outside, path.join(root, "assets"), "junction");
          } catch (error) {
            if (process.platform !== "win32" || !["EPERM", "EACCES", "UNKNOWN"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
            await writeFile(path.join(root, "assets"), "the output directory was replaced");
          }
        }
        return { ok: true, value: { finish: async result => { settled.push(file + ":" + result); } } };
      },
      record: receipt => {
        seen.push("record");
        approvedBy = receipt.approvedBy;
        assert.equal(receipt.manifestSha256, digest(manifest));
        assert.equal(receipt.lockSha256, lock.sha256);
        assert.deepEqual(receipt.files.map(file => file.path), [lock.path, asset.path]);
        assert.equal(receipt.files[1]?.version, "1.0.0");
      },
      recordFailure: error => { failure = error.message; },
    }, async () => ({ ok: true, value: {
      manager: "npm", packages: ["demo@1.0.0"], cwd: path.join(temporary, "isolated"),
      manifestPath: "package.json", manifestSha256: digest(manifest), lockPath: "package-lock.json",
      ...(scenario === "manual" ? {} : { automaticApproval: { reviewNotes: ["Test policy is eligible for automatic approval."] } }),
      commands: [["npm", "install", "--package-lock-only", "--ignore-scripts", "--fetch-timeout=10000"], ["npm", "ci", "--ignore-scripts"]],
      isCurrent: async () => true,
      execute: async () => {
        seen.push("execute");
        return { ok: true, value: { lockSha256: lock.sha256, files: [lock, asset] } };
      },
      dispose: async () => { seen.push("dispose"); },
    } }));
    const request = { manager: "npm", exports: [{ package: "demo", source: "dist/demo.js", target: asset.path }] };
    const publishedIdentity = scenario === "resume-published" ? (await lstat(path.join(root, asset.path))).ino : undefined;
    const result = await install(request, { roleId: "package-owner", turnId: "turn-1", toolCallId: "call-1" });
    const finishes = scenario === "allow" || scenario === "manual" || scenario === "resume-published";
    assert.equal(result.ok, finishes, result.message);
    if (finishes) {
      assert.deepEqual(seen, ["review", "execute", "claim:assets/demo.js", "claim:package-lock.json", "record", "dispose"]);
      assert.deepEqual(settled, ["assets/demo.js:succeeded", "package-lock.json:succeeded"]);
      assert.equal(approvedBy, "reviewer");
      assert.deepEqual(await readFile(path.join(root, "package-lock.json")), lock.bytes);
      assert.deepEqual(await readFile(path.join(root, "assets/demo.js")), asset.bytes);
      if (publishedIdentity !== undefined) assert.equal((await lstat(path.join(root, asset.path))).ino, publishedIdentity);
    } else {
      const steps = scenario === "redirect" ? ["review", "execute", "claim:assets/demo.js", "dispose"]
        : scenario === "collision" ? ["review", "execute", "dispose"] : ["review", "dispose"];
      assert.deepEqual(seen, steps);
      assert.deepEqual(settled, scenario === "redirect" ? ["assets/demo.js:not-started"] : []);
      if (scenario === "deny") assert.equal(failure, "Operator declined this package.");
      await assert.rejects(lstat(path.join(root, "package-lock.json")), { code: "ENOENT" });
      if (scenario === "collision") assert.equal(await readFile(path.join(root, "assets/demo.js"), "utf8"), "existing bytes");
      if (scenario === "redirect") await assert.rejects(lstat(path.join(outside, "demo.js")), { code: "ENOENT" });
    }
  });
}

test("approved public PyPI wheel flows through the installer and imports in a governed Python self-test",
  { skip: process.env.ANS_TEST_LIVE_PIP !== "1", timeout: 240_000 }, async t => {
    const temporary = await realpath(await mkdtemp(path.join(tmpdir(), "ans-pip-delivery-")));
    t.after(() => rm(temporary, { recursive: true, force: true }));
    const root = path.join(temporary, "worker");
    const projectRoot = path.join(temporary, "project");
    await Promise.all([mkdir(root), mkdir(projectRoot)]);
    await writeFile(path.join(root, "requirements.txt"), "six==1.17.0\n");
    const paths = ["requirements.txt", "requirements.lock", "six.py", "licenses/six.txt"];
    const request = { manager: "pip", exports: [
      { package: "six", source: "six.py", target: "six.py" },
      { package: "six", source: "six-1.17.0.dist-info/LICENSE", target: "licenses/six.txt" },
    ] };
    let python = "";
    const receipts: ProjectDependencyReceipt[] = [];
    let failure: string | undefined;
    let approved = false;
    const writes: string[] = [];
    const install = makeDirectDependencyInstaller({
      root, paths, projectRoot, roleId: "python-owner", runtime: "claude", signal: t.signal,
      current: turnId => turnId === "python-turn",
      review: async (prompt, meta) => {
        python = prompt.argv[0]!;
        assert.deepEqual(await readdir(root), ["requirements.txt"], "network resolution and publication follow approval");
        assert.match(prompt.reason!, /six==1\.17\.0/);
        assert.match(prompt.reason!, /https:\/\/pypi.org\/simple\//);
        assert.match(prompt.reason!, /--only-binary=:all:/);
        assert.match(prompt.reason!, /--no-deps/);
        assert.match(prompt.reason!, /--require-hashes/);
        if (!approved) return { outcome: "deny", reason: "Python install denied." };
        const challenge = { command: prompt.command, argv: prompt.argv, cwd: prompt.cwd, toolCallId: prompt.toolCallId,
          roleId: "python-owner", projectRoot, runtime: "claude", policy: "project", tier: null } as const;
        assert.equal((await meta?.judge?.(challenge))?.verdict, "allow");
        assert.equal((await meta?.judge?.({ ...challenge, argv: [python, "-m", "pip", "install", "six"] }))?.verdict, "deny");
        return { outcome: "allow", operatorId: "python-approver" };
      },
      claimWrite: async claim => {
        const file = path.relative(root, claim.targetPath).split(path.sep).join("/");
        return { ok: true, value: { finish: async result => { assert.equal(result, "succeeded"); writes.push(file); } } };
      },
      record: value => { receipts.push(value); },
      recordFailure: value => { failure = value.message; },
    });
    const call = { roleId: "python-owner", turnId: "python-turn" };
    const denied = await install(request, { ...call, toolCallId: "denied" });
    assert.equal(denied.ok, false);
    assert.equal(failure, "Python install denied.");
    assert.deepEqual([...receipts], []);
    assert.deepEqual(writes, []);
    approved = true;
    const installed = await install(request, { ...call, toolCallId: "approved" });
    assert.equal(installed.ok, true, installed.message);
    assert.equal(receipts.length, 1);
    const receipt = receipts[0]!;
    assert.equal(receipt.manager, "pip");
    assert.equal(receipt.approvedBy, "python-approver");
    assert.deepEqual(writes, ["six.py", "licenses/six.txt", "requirements.lock"]);
    assert.match(await readFile(path.join(root, "requirements.lock"), "utf8"), /^six==1\.17\.0 --hash=sha256:[a-f0-9]{64}\n$/);
    assert.match(await readFile(path.join(root, "licenses/six.txt"), "utf8"), /Permission is hereby granted/);
    for (const file of receipt.files) {
      assert.equal(createHash("sha256").update(await readFile(path.join(root, file.path))).digest("hex"), file.sha256);
    }
    assert.deepEqual(await readdir(projectRoot), []);
    const script = path.join(root, "self-test.py");
    await writeFile(script, [
      "from pathlib import Path",
      "import six",
      "assert Path(six.__file__).resolve() == Path.cwd() / 'six.py'",
      "assert six.__version__ == '1.17.0'",
      "assert six.ensure_text(b'approved') == 'approved'",
      "print('six imported from approved project files')",
    ].join("\n"));
    const testResult = await promisify(execFile)(python, ["-B", "-S", script], {
      cwd: root, env: { PYTHONPATH: root, SystemRoot: process.env.SystemRoot }, timeout: 15_000, signal: t.signal,
    });
    assert.match(testResult.stdout, /six imported from approved project files/);
  });
