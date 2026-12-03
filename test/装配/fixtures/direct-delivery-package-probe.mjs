import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const [application, scratch] = process.argv.slice(2);
const temporary = await realpath(await mkdtemp(path.join(scratch, 'desktop-package-probe-')));
const projectRoot = path.join(temporary, 'project');
const workerRoot = path.join(temporary, 'worker');
const profile = path.join(temporary, 'profile');
await Promise.all([mkdir(projectRoot), mkdir(workerRoot)]);
registerHooks({ resolve(specifier, context, nextResolve) {
  assert.ok(specifier !== '@dapr/dapr' && !specifier.startsWith('@dapr/dapr/'), 'Desktop startup must not load the retired workflow SDK');
  return nextResolve(specifier, context);
} });
const fromPackage = relative => import(pathToFileURL(path.join(application, relative)).href);
const { DesktopDirectDelivery } = await fromPackage('app/desktop/direct-delivery.ts');
const { runDirectRole } = await fromPackage('app/desktop/direct-delivery-roles.ts');
const { createEventQueue } = await fromPackage('src/common/pi-adapter/event-queue.ts');
const { createDesktopInterface } = await fromPackage('app/desktop/interface.ts');
const { query } = await fromPackage('node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs');
assert.equal(typeof createDesktopInterface, 'function');

const host = new DesktopDirectDelivery({ root: profile });
try {
  assert.deepEqual(await host.read(projectRoot), { ok: true, value: null });
  assert.ok(existsSync(path.join(profile, 'direct-delivery.sqlite')));
} finally {
  await host.close();
}

const sent = [];
let bridge;
runInNewContext(await readFile(path.join(application, 'app/preload.cjs'), 'utf8'), {
  require(name) {
    assert.equal(name, 'electron');
    return {
      contextBridge: { exposeInMainWorld(key, value) { assert.equal(key, 'desktop'); bridge = value; } },
      ipcRenderer: { on() {}, invoke(channel, input) { sent.push(channel); return input; } },
    };
  },
});
const methods = ['directDeliveryStart', 'directDeliveryRead', 'directDeliveryRetry', 'directDeliveryDecide'];
for (const method of methods) assert.equal(bridge[method](projectRoot), projectRoot);
assert.deepEqual(sent, methods.map(method => 'ans:' + method));
assert.ok(Object.keys(bridge).every(key => !/durableWorkflow|workflowStartProposal/i.test(key)));

const source = 'throw new Error("syntax checks must not evaluate source");\n';
await writeFile(path.join(workerRoot, 'smoke.mjs'), source);
const checks = [];
const reply = await runDirectRole({
  project: { projectRoot, skillRoot: projectRoot, roles: {} }, roleId: 'packaging-probe', runtime: 'demo',
  prompt: 'Check a syntax fixture',
  worker: { root: workerRoot, paths: ['smoke.mjs'], duty: 'Check approved syntax', isCurrent: () => true,
    claimFileWrite: async () => { assert.fail('A syntax check cannot claim a write'); } },
  shellOperatorChannel: async () => ({ outcome: 'allow', operatorId: 'isolated packaging probe' }),
  onSelfTest: observation => { checks.push(observation); },
  runtimeOptions: { providerFactories: { demo(options) {
    options.registerToolDisplayProfile({ credentials: [] });
    const events = createEventQueue();
    return { composeContext: async role => ({ systemPrompt: role.cardText }), async bindRole() {
      return { async prompt() {
        const shell = options.tools.find(tool => tool.name === 'run_shell');
        assert.ok(shell);
        const call = command => shell.handler({ name: 'run_shell', toolCallId: randomUUID(), args: { command } });
        assert.equal((await call('git --version')).ok, false);
        const checked = await call('node --check smoke.mjs');
        assert.equal(checked.ok, true, checked.message);
        events.push({ kind: 'message', summary: 'checked' });
        events.push({ kind: 'settled', summary: 'complete', detail: { outcome: 'completed' } });
      }, events: () => events.stream, async dispose() { events.close(); } };
    } };
  } } },
});
assert.equal(reply, 'checked');
assert.equal(checks.length, 1);
assert.equal(checks[0].outcome.exitCode, 0);
assert.equal(checks[0].inputSha256, createHash('sha256').update(source).digest('hex'));
assert.equal(checks[0].process.transport.executable, process.execPath);

// Initialize the actual CLI chosen by the SDK. Keeping input open and empty sends no model prompt.
const controller = new AbortController();
const inputFinished = Promise.withResolvers();
async function* noPrompt() { await inputFinished.promise; }
const session = query({ prompt: noPrompt(), options: {
  cwd: projectRoot, abortController: controller, tools: [], strictMcpConfig: true, persistSession: false,
  settingSources: [], skills: [], plugins: [], settings: { disableAllHooks: true },
  env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(temporary, 'claude-profile'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1', DISABLE_ERROR_REPORTING: '1' },
} });
const drain = (async () => { try { for await (const _ of session) { /* Consume control messages. */ } } catch { /* Initialization reports startup failures. */ } })();
const timeout = setTimeout(() => controller.abort(), 12_000);
try {
  assert.ok(await session.initializationResult());
} finally {
  clearTimeout(timeout);
  session.close();
  inputFinished.resolve();
  await drain;
}

console.log(JSON.stringify({ desktopInterfaceLoaded: true, sqliteReady: true, bundledSyntaxCheck: true, preloadDirectOnly: true,
  claudeSdkInitialized: true }));
