import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runDirectRole } from "../../app/desktop/direct-delivery-roles.ts";
import { createEventQueue } from "../../src/common/pi-adapter/event-queue.ts";
import type { SessionEvent } from "../../src/model/runtime.ts";
import { neutralProjectRoot, registerControlledDisplayProfile } from "./fixtures.ts";

test("direct governance uses scoped tools for an empty directory and a project with unavailable legacy Git metadata", async t => {
  const { root, cleanup } = await neutralProjectRoot();
  t.after(cleanup);
  const project = { projectRoot: root, skillRoot: root, roles: {} };
  let starts = 0;
  for (const roleId of ["chief", "convener", "verifier"]) {
    if (roleId === "convener") {
      await writeFile(path.join(root, ".git"), "gitdir: absent-external-repository\n");
      await writeFile(path.join(root, "data.js"), "export const testValue = 1;\n");
      await writeFile(path.join(root, ".env"), "FIXTURE=private\n");
    }
    const output = await runDirectRole({ roleId, project, runtime: "demo", prompt: "Report current work",
      onStart: () => { starts++; }, runtimeOptions: { providerFactories: { demo: options => {
        registerControlledDisplayProfile(options);
        assert.equal(options.storage, undefined);
        assert.equal(options.projectSkills, false);
        assert.equal(options.webSearch, false);
        assert.deepEqual(options.installedMcpServers, []);
        assert.deepEqual(options.tools.map(tool => tool.name), roleId === "verifier" ? [] : ["read_file", "list_dir"]);
        const events = createEventQueue<SessionEvent>();
        return { composeContext: async role => ({ systemPrompt: role.cardText }), async bindRole() {
          return { async prompt() {
            if (roleId === "convener") {
              const read = options.tools.find(tool => tool.name === "read_file")!;
              assert.equal((await read.handler({ name: "read_file", args: { path: "data.js" } })).ok, true);
              for (const input of [path.join(root, "data.js"), ".git", ".env", "../data.js"]) {
                assert.equal((await read.handler({ name: "read_file", args: { path: input } })).ok, false, input);
              }
            }
            events.push({ kind: "message", summary: '{"complete":true}' });
            events.push({ kind: "settled", summary: "complete", detail: { outcome: "completed" } });
          }, events: () => events.stream, async dispose() { events.close(); } };
        } };
      } } },
    });
    assert.equal(output, '{"complete":true}');
  }
  assert.equal(starts, 3);
});
