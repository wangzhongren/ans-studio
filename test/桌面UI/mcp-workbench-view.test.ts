import assert from "node:assert/strict";
import test from "node:test";
import { createMcpWorkbenchView, sameMcpWorkbenchToken } from "../../app/renderer/src/chat/mcp-workbench-view.ts";
import type { McpWorkbenchSelection, McpWorkbenchView } from "../../app/renderer/src/lib/platform.ts";

const projects = [
  { projectId: "A", name: "Project A", status: "execution", runtime: "claude" },
  { projectId: "B", name: "Project B", status: "attention", runtime: "codex" },
] as const;

const pick = (index: number, viewGeneration: number): McpWorkbenchSelection => {
  const { projectId, runtime } = projects[index]!;
  return { projectId, runtime, viewGeneration, snapshot: { projectRoot: projectId, runtime,
    listing: { projectRoot: projectId, viewGeneration, roles: [] }, delivery: null } };
};
const view = (selection: McpWorkbenchSelection | null): McpWorkbenchView => ({ projects, selection });

test("an accepted-project event supersedes the initial empty read without opening a decision drawer", async () => {
  const read = Promise.withResolvers<McpWorkbenchView>();
  let emit: (value: McpWorkbenchView) => void = () => {};
  const applied: (McpWorkbenchSelection | null)[] = [];
  const ready: unknown[] = [];
  const explicit: unknown[] = [];
  const coordinator = createMcpWorkbenchView({
    read: () => read.promise, select: async () => view(null),
    subscribe: (callback) => { emit = callback; return () => {}; },
    applySelection: (selection) => { applied.push(selection); return true; },
    ready: async (scope) => { ready.push(scope); return true; },
    show() {}, afterSelect: (snapshot) => explicit.push(snapshot),
  });
  const initial = coordinator.refresh();
  const a = pick(0, 1);
  emit(view(a));
  read.resolve(view(null));
  await initial;
  emit({ projects: [{ ...projects[0], status: "verification" }, projects[1]], selection: a });
  assert.deepEqual(applied, [a]);
  assert.deepEqual(ready, [{ projectId: "A", viewGeneration: 1 }]);
  assert.deepEqual(explicit, []);
  coordinator.stop();
});

test("late replies cannot reselect B after A, and the local return replays local pending cards", async () => {
  const requests = new Map<string | null, ReturnType<typeof Promise.withResolvers<McpWorkbenchView>>>();
  const ready: unknown[] = [];
  const shown: (string | null)[] = [];
  const coordinator = createMcpWorkbenchView({
    read: async () => view(null),
    select: (id) => {
      const deferred = Promise.withResolvers<McpWorkbenchView>();
      requests.set(id, deferred);
      return deferred.promise;
    },
    applySelection: () => true,
    ready: async (scope) => { ready.push(scope); return true; },
    show: ({ selection }) => shown.push(selection?.projectId ?? null),
  });
  const selectingB = coordinator.select("B");
  const selectingA = coordinator.select("A");
  requests.get("A")!.resolve(view(pick(0, 4)));
  assert.equal(await selectingA, true);
  requests.get("B")!.resolve(view(pick(1, 3)));
  assert.equal(await selectingB, false);

  const returning = coordinator.select(null);
  requests.get(null)!.resolve(view(null));
  assert.equal(await returning, true);

  const stale = coordinator.select("A");
  requests.get("A")!.resolve(view(pick(0, 4)));
  assert.equal(await stale, false);
  assert.deepEqual(shown, ["A", null]);
  assert.deepEqual(ready, [{ projectId: "A", viewGeneration: 4 }, null]);
  coordinator.stop();
});

test("approval tokens never follow a new view of the same project or cross the local view", () => {
  const a = { projectId: "A", viewGeneration: 2 };
  assert.equal(sameMcpWorkbenchToken({ ...a }, a), true);
  assert.equal(sameMcpWorkbenchToken({ ...a, viewGeneration: 4 }, a), false);
  assert.equal(sameMcpWorkbenchToken({ ...a, projectId: "B" }, a), false);
  assert.equal(sameMcpWorkbenchToken(undefined, a), false);
  assert.equal(sameMcpWorkbenchToken(a, null), false);
  assert.equal(sameMcpWorkbenchToken(undefined, null), true);
});
