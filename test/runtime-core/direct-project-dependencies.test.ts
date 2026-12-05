import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { GovernedToolsOptions, ProjectDependencyInstallFn } from "../../src/model/runtime.ts";
import { buildGovernedTools } from "../../src/provider/runtime/tools.ts";
import { allow } from "./fixtures.ts";

const name = "install_project_dependencies";
const artifact = { package: "phaser", source: "dist/phaser.min.js", target: "third-party/phaser.min.js" };
const input = { manager: "npm", exports: [artifact] };
const request = { name, args: input, toolCallId: "install-call" };

async function fixture(run: (options: GovernedToolsOptions) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ans-dependency-tool-")));
  try {
    await run({
      projectRoot: root, skillRoot: root, readRoot: root, writeRoot: root, shellCwd: root,
      directDeliveryWorker: { paths: ["package.json", "package-lock.json", "third-party/"], isCurrent: () => true, selfTestProfile: "worker-test/v1" },
      roleId: "dependency-owner",
      currentTurnId: () => "work-order-turn",
      fileGateProtocol: "host-facts-v1",
      fileGateProtection: { projectRoot: root, coverage: "complete", basisDigest: "a".repeat(64), protectedGitRoots: [], reasons: [] },
      claimFileWrite: async () => { throw new Error("This transport must delegate application-owned file effects."); },
      installProjectDependencies: async () => ({ ok: true, message: "Installed and verified." }),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const tool = (options: GovernedToolsOptions) => buildGovernedTools(allow, options).find(entry => entry.name === name);

test("dependency installation is exposed only for a formal direct Worker with the host capability", async () => {
  await fixture(async options => {
    const action = tool(options);
    assert.ok(action);
    assert.equal(action.executionMode, "sequential");
    assert.equal(action.inputSchema.additionalProperties, false);
    assert.deepEqual(action.inputSchema.required, ["manager"]);
    const cases: Partial<GovernedToolsOptions>[] = [
      { installProjectDependencies: undefined }, { directDeliveryWorker: undefined },
      { directDeliveryWorker: { ...options.directDeliveryWorker!, selfTestProfile: undefined } },
      { directDeliveryReadOnly: "project" }, { claimFileWrite: undefined }, { roleId: undefined },
    ];
    for (const override of cases) assert.equal(tool({ ...options, ...override }), undefined);
  });
});

test("malformed arguments, unowned paths, inactive turns and revoked jobs never invoke installation", async () => {
  await fixture(async options => {
    let current = true;
    let turnId: string | undefined = "work-order-turn";
    let calls = 0;
    const action = tool({
      ...options,
      currentTurnId: () => turnId,
      directDeliveryWorker: { ...options.directDeliveryWorker!, isCurrent: () => current },
      installProjectDependencies: async () => { calls++; return { ok: true, message: "Installed." }; },
    })!;
    for (const args of [
      {}, { ...input, command: "npm install" }, { ...input, cwd: "." }, { ...input, toolCallId: "forged" },
      { manager: "npm --global" }, { manager: "npm", exports: null }, { manager: "npm", exports: [artifact, artifact] },
      { manager: "npm", exports: [null] }, { manager: "npm", exports: Array.from({ length: 17 }, () => artifact) },
      ...["../outside.txt", "/outside.txt", "third-party/../outside.txt", "C:\\outside.txt", "outside.txt"]
        .map(target => ({ manager: "npm", exports: [{ ...artifact, target }] })),
      { manager: "npm", exports: [{ ...artifact, source: "../wrong", actualVersion: "3.90" }] },
      { manager: "npm", exports: [{ ...artifact, package: "x".repeat(215) }] },
    ]) assert.equal((await action.handler({ ...request, args })).ok, false, JSON.stringify(args));
    assert.equal((await action.handler({ ...request, toolCallId: undefined })).ok, false);
    assert.equal((await action.handler({ ...request, signal: AbortSignal.abort() })).ok, false);
    current = false;
    assert.equal((await action.handler(request)).ok, false);
    current = true;
    turnId = undefined;
    assert.equal((await action.handler(request)).ok, false);
    assert.equal(calls, 0);
  });
});

test("a trusted turn and signal reach the app once; a completed effect is reported even if the signal then aborts", async () => {
  await fixture(async options => {
    const controller = new AbortController();
    const calls: Parameters<ProjectDependencyInstallFn>[] = [];
    const events: string[] = [];
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const active = new Promise<void>(resolve => { started = resolve; });
    const action = tool({
      ...options,
      interactionGate: { begin: () => events.push("begin"), end: () => events.push("end"), isWaiting: () => false, onChange: () => () => {} },
      installProjectDependencies: async (request, context) => {
        calls.push([request, context]);
        started();
        await pending;
        controller.abort();
        return { ok: true, message: "Installed and verified." };
      },
    })!;
    const task = action.handler({ ...request, signal: controller.signal });
    await active;
    try {
      assert.equal((await action.handler({ ...request, toolCallId: "parallel-call" })).ok, false);
    } finally {
      release();
    }
    assert.deepEqual(await task, { ok: true, message: "Installed and verified." });
    assert.deepEqual(calls, [[input, { roleId: "dependency-owner", turnId: "work-order-turn", toolCallId: "install-call", signal: controller.signal }]]);
    assert.deepEqual(events, ["begin", "end"]);
  });
});
