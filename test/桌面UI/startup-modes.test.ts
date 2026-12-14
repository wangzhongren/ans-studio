import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const here = fileURLToPath(import.meta.url);
if (!process.versions.electron) {
  test("startup preferences and tray actions on an isolated built workbench", {
    skip: process.env.ANS_STARTUP_RENDERER_SMOKE !== "1",
  }, async () => {
    const electron = (await import("electron")).default as unknown as string;
    const profile = await mkdtemp(join(tmpdir(), "ans-startup-ui-"));
    try {
      const { stdout } = await promisify(execFile)(electron, [here, profile], {
        cwd: repo, timeout: 60_000, windowsHide: true,
      });
      assert.match(stdout, /Startup settings renderer passed/);
      console.log(stdout.trim());
    } catch (error) {
      const failure = error as { stderr?: string; stdout?: string };
      throw new Error([failure.stderr, failure.stdout].filter(Boolean).join("\n") || String(error));
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  });
} else {
  const { app, BrowserWindow, ipcMain } = await import("electron");
  const profile = process.argv[2]!;
  app.setPath("userData", profile);
  const local = join(profile, "project-a");
  const other = join(profile, "project-b");
  let mode = "ask";
  let accepted = true;
  let recovery = Promise.withResolvers<object>();
  let picker = Promise.withResolvers<string | null>();
  let pickCount = 0;
  const imported: string[] = [];
  const saved: string[] = [];
  const unrelated: string[] = [];
  const listing = (projectRoot: string, viewGeneration: number) => ({
    projectRoot, viewGeneration, primaryRoleId: "chief", hasRoles: true, governanceModel: "trio",
    roles: [{ roleId: "chief", displayName: "Planning", builtIn: true, governanceFunction: "chief" }],
  });
  ipcMain.handle("preferences:get", () => ({ version: 1, locale: "zh-CN", supported: ["zh-CN", "en-US"] }));
  ipcMain.handle("preferences:get-startup-mode", () => mode);
  ipcMain.handle("preferences:set-startup-mode", (_, value) => {
    saved.push(value);
    if (accepted) mode = value;
    return accepted;
  });
  ipcMain.handle("app:recovery-state", () => recovery.promise);
  ipcMain.handle("app:pick-project", () => { pickCount++; return picker.promise; });
  ipcMain.handle("app:list-project", (_, { projectRoot }) => {
    imported.push(projectRoot);
    return listing(projectRoot, imported.length);
  });
  ipcMain.handle("runtime-config:get", (_, { runtime }) => ({ runtime, fields: [], missingKeys: [] }));
  ipcMain.handle("mcp:workbench-read", () => ({ projects: [], selection: null }));
  ipcMain.handle("ans:directDeliveryRead", () => ({ ok: true, value: null }));
  ipcMain.handle("ans:directDeliveryHistory", () => ({ ok: true, value: { deliveries: [] } }));
  for (const name of ["ans:externalAiAccess", "ans:externalAiLaunchAccess"]) {
    ipcMain.handle(name, (_, request) => {
      if (request.action !== "status") unrelated.push(name);
      return { ok: true, value: { enabled: false, serverEnabled: false, available: true, projectAvailable: true } };
    });
  }
  for (const name of ["runtime-config:save", "preferences:set-locale", "app:pick-project-in-new-window",
    "decision:judge-set", "shell:judge-set", "ans:directDeliveryDecide"]) {
    ipcMain.handle(name, () => { unrelated.push(name); return false; });
  }
  for (const name of ["shell:judge-get", "decision:judge-get"]) {
    ipcMain.handle(name, () => ({ version: 1, ok: true, enabled: false, available: true, revision: 0 }));
  }
  for (const name of ["app:recovery-ready", "app:renderer-diagnostic", "window:is-maximized", "session:role-states",
    "session:live", "session:live-views", "network:get-state", "background-tasks:list", "tasks:list"]) ipcMain.handle(name, () => ({}));

  const run = async () => {
    await app.whenReady();
    const renderer = join(repo, "app/renderer/dist/index.html");
    const createWindow = (preload: string) => new BrowserWindow({ show: false, width: 660, height: 760,
      webPreferences: { preload, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    const win = createWindow(join(repo, "app/preload.cjs"));
    const js = <T>(source: string): Promise<T> => win.webContents.executeJavaScript(source);
    const wait = async (predicate: () => Promise<boolean> | boolean, message: string) => {
      for (let i = 0; i < 150; i++) {
        if (await predicate()) return;
        await delay(35);
      }
      assert.fail(message);
    };
    const until = (source: string) => wait(() => js<boolean>(`Boolean(${source})`), source);
    const el = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
    const click = async (selector: string) => {
      await until(`${el(selector)} && !${el(selector)}.disabled`);
      await js(`${el(selector)}.click()`);
    };
    const capture = async (name: string) => {
      const directory = process.env.ANS_STARTUP_VISUAL_DIR;
      if (!directory) return;
      await mkdir(directory, { recursive: true });
      await delay(550);
      await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      await writeFile(join(directory, "studio-sm2-" + name + ".png"), (await win.webContents.capturePage()).toPNG());
    };
    const action = (value: string) => win.webContents.send("tray:action", value);
    const select = el("#startup-mode-select");
    const status = el("#startup-mode-status");
    const opened = `${el("#right-drawer")}?.dataset.open === 'true' && !${el("#pi-panel")}.hidden`;
    const ready = (value: string) => until(`${opened} && ${select}?.disabled === false && ${select}.value === '${value}'`);
    const choose = async (value: string) => {
      await js(`{ const input = ${select}; input.value = '${value}'; input.dispatchEvent(new Event('change', { bubbles: true })); }`);
      await ready(accepted ? value : mode);
      await until(`${status}.getAttribute('role') === '${accepted ? "status" : "alert"}'`);
    };
    await win.loadFile(renderer);
    action("settings");
    recovery.resolve({});
    await ready("ask");
    assert.deepEqual(await js(`Array.from(${select}.options, x => x.value)`), ["ask", "standalone", "background"]);
    assert.equal(await js(`${el("#tab-pi")}.disabled`), false);
    assert.equal(await js(el("#external-ai-access, #external-ai-launch-access, #pi-engine-panel, #pi-save")), null);
    assert.equal(await js(`${el("#runtime-select")}.disabled`), true);
    await capture("empty");
    await choose("standalone");
    await choose("background");
    await choose("ask");
    assert.deepEqual(saved, ["standalone", "background", "ask"]);
    accepted = false;
    await choose("background");
    assert.equal(mode, "ask");
    assert.match(await js<string>(`${status}.textContent`), /未能保存/);
    await capture("save-error");
    accepted = true;
    await choose("standalone");
    console.log("Cold settings, no project: three modes saved, failed write restored ask, no project controls");

    recovery = Promise.withResolvers<object>();
    await win.loadFile(renderer);
    action("import");
    recovery.resolve({});
    await wait(() => pickCount === 1, "cold import did not reach the native picker");
    picker.resolve(local);
    await until(`${el("[data-project-directory]")}?.title === ${JSON.stringify(local)}`);
    assert.deepEqual(imported, [local]);
    action("settings");
    await ready("standalone");
    assert.equal(await js(`${el("#drawer-title")}.textContent`), "设置");
    await capture("project");
    for (const engine of ["claude", "codex", "pi"]) {
      await click("#pi-engine-tab-" + engine);
      await until(`${el("#pi-engine-tab-" + engine)}.getAttribute("aria-selected") === "true"`);
      await ready("standalone");
    }
    await choose("background");
    await click("#drawer-close");
    await click("#tab-pi");
    await ready("background");
    win.webContents.send("preferences:locale-changed", { locale: "en-US" });
    await until(`${select}.options[0].textContent === "Ask every time"`);
    await click("#drawer-close");
    console.log("Cold import once; same global preference on Claude, Codex, Pi and reopened Settings");

    picker = Promise.withResolvers<string | null>();
    action("import");
    await wait(() => pickCount === 2, "cancel import");
    picker.resolve(null);
    await delay(100);
    assert.deepEqual(imported, [local]);
    picker = Promise.withResolvers<string | null>();
    action("import");
    await wait(() => pickCount === 3, "pending import");
    win.webContents.send("app:project-changed", listing(other, 2));
    await until(`${el("[data-project-directory]")}?.title === ${JSON.stringify(other)}`);
    picker.resolve(local);
    action("unknown");
    await delay(200);
    assert.deepEqual(imported, [local]);
    assert.equal(pickCount, 3);
    assert.deepEqual(unrelated, []);
    mode = "unknown";
    action("settings");
    await ready("ask");
    assert.equal(mode, "unknown", "Reading an invalid preference must not write any setting");
    assert.deepEqual(saved, ["standalone", "background", "ask", "background", "standalone", "background"]);
    assert.deepEqual(await js("window.__ansCspViolations ?? []"), []);

    const legacyPreload = join(profile, "legacy.cjs");
    await writeFile(legacyPreload, 'require("electron").contextBridge.exposeInMainWorld("desktop", { directDeliveryStart: () => {} });');
    const old = createWindow(legacyPreload);
    await old.loadFile(renderer);
    await wait(() => old.webContents.executeJavaScript("document.querySelector('#tab-pi')?.disabled === true"), "legacy settings");
    assert.equal(await old.webContents.executeJavaScript("document.querySelector('#startup-mode-section')"), null);
    old.destroy();
    win.destroy();
    console.log("Cancel and stale picker ignored; invalid preference fell back without writing; legacy bridge compatible");
    console.log("Startup settings renderer passed");
  };
  void run().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
}
