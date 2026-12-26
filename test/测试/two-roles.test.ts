import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, type Options, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { runDirectRole, DirectRoleRunError } from '../../app/desktop/direct-delivery-roles.ts';
import { buildProjectConfig } from '../../app/desktop/project.ts';
import { registerHooks } from 'node:module';
import type { RuntimeModelFailure } from '../../src/model/runtime.ts';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
async function until(check: () => boolean) {
  for (let i = 0; i < 10000; i++) {
    if (check()) return;
    await flush();
  }
  assert.fail('Claude fixture did not reach the expected phase');
}

// Exercise the desktop role and real runtime/Claude adapter. Only the SDK query is controlled.
for (const end of ['recover','cancel','deadline'] as const)
  test('Claude direct role / HTTP 500 while the SDK is closing / ' + end, { timeout: 15000 }, async t => {
    const root = await mkdtemp(join(tmpdir(), 'two-roles-'));
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
    const project = buildProjectConfig({
      projectRoot: root, roles: [{ roleId: 'chief', builtIn: true, cardPath: '', boundaryPath: '', cardText: 'chief',
        boundary: { entries: [], boundarySource: 'fixture', acceptance: { accepted: false, source: 'fixture' } } }],
      warnings: [], hasRoles: true, primaryRoleId: 'chief', governanceModel: 'trio',
    }, { accepted: false, source: 'fixture' }, {});
    const now = Date.now(), controller = new AbortController(), release = Promise.withResolvers<void>();
    const starts: number[] = [], drains: number[] = [], turns: string[] = [], inputs: string[] = [];
    const failures: RuntimeModelFailure[] = [], observations: RuntimeModelFailure[] = [];
    const beforeClose: number[] = [];
    const fault = { version: 1, category: 'busy', status: 500, attempts: 1, replaySafe: false, at: now };
    let active = 0, maximum = 0, closing = 0;
    const query = ({ prompt, options }: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }): Query => {
      const id = randomUUID();
      maximum = Math.max(maximum, ++active);
      const stream = (async function* () {
        try {
          for await (const input of prompt as AsyncIterable<SDKUserMessage>) {
            const n = starts.push(Date.now() - now);
            const content = String(input.message.content);
            inputs.push(content.slice(content.indexOf('\n') + 1));
            await options!.hooks!.UserPromptSubmit![0]!.hooks[0]!({
              hook_event_name: 'UserPromptSubmit', session_id: id, cwd: root, prompt_id: randomUUID(),
              transcript_path: 'isolated', prompt: content,
            }, undefined, { signal: options!.abortController!.signal });
            const frame = (fields: object) => ({ uuid: randomUUID(), session_id: id, parent_tool_use_id: null,
              user_message_uuids: [input.uuid], ...fields }) as unknown as SDKMessage;
            const text = n === 1 ? 'private-500-fixture' : 'done';
            yield frame({ type: 'assistant', ...(n === 1 && { error: 'unknown' }),
              message: { content: [{ type: 'text', text }] } });
            yield frame({ type: 'result', subtype: 'success', result: text, is_error: n === 1, api_error_status: n === 1 ? 500 : null });
            if (n === 1) await release.promise;
          }
        } finally {
          --active;
          drains.push(Date.now() - now);
        }
      })();
      return Object.assign(stream, { async interrupt() {}, close() { ++closing; } }) as unknown as Query;
    };
    // A custom provider cannot attest disposal. Keep the default factory and replace
    // only the SDK import, in this isolated test process, before starting the role.
    const key = 'Q_FIXTURE_' + randomUUID().replaceAll('-', '');
    Object.defineProperty(globalThis, key, { configurable: true, value: { query, createSdkMcpServer } });
    process.env[key] = 'synthetic-fixture';
    const stub = 'data:text/javascript,' + encodeURIComponent(
      'export const { query, createSdkMcpServer } = globalThis.' + key);
    const hooks = registerHooks({ resolve(name, context, next) {
      return name === '@anthropic-ai/claude-agent-sdk'
        ? { shortCircuit: true, url: stub } : next(name, context);
    } });
    t.after(() => {
      hooks.deregister();
      Reflect.deleteProperty(globalThis, key);
      delete process.env[key];
    });
    assert.equal((await import('@anthropic-ai/claude-agent-sdk')).query, query);
    t.mock.timers.enable({ apis: ['Date','setTimeout'], now });
    const call = runDirectRole({
      project, runtime: 'claude', roleId: 'chief', prompt: 'controlled input',
      runtimeOptions: { apiKeyEnvVar: key, baseUrl: 'https://controlled.invalid' },
      onStart: ({ turnId }) => turns.push(turnId),
      modelRecovery: { signal: controller.signal, deadlineAt: now + (end === 'recover' ? 600000 : 1250),
        isCurrent: () => true,
        onObservation: fact => { observations.push(fact); beforeClose.push(closing); },
        onFailure: fact => { failures.push(fact); } },
    }).catch(error => error);
    try {
      await until(() => closing === 1);
      assert.deepEqual(beforeClose, [0]);
      assert.deepEqual(observations, [{ ...fault, stopReason: 'unsafe' }]);
      t.mock.timers.tick(1000);
      await flush();
      assert.deepEqual([starts.length, drains.length, failures.length], [1,0,0]);
      if (end === 'recover') {
        t.mock.timers.tick(1);
        release.resolve();
        await until(() => failures.length === 1);
        assert.deepEqual(drains, [1001]);
        t.mock.timers.tick(999);
        await flush();
        assert.equal(starts.length, 1);
        t.mock.timers.tick(1);
        assert.equal(await call, 'done');
        assert.deepEqual(starts, [0,2001]);
        assert.deepEqual(failures.map(f => [f.status, f.stopReason, f.attempts]), [[500,'retrying',1],[500,'recovered',2]]);
      } else {
        t.mock.timers.tick(100);
        if (end === 'cancel') controller.abort();
        else t.mock.timers.tick(150);
        const error = await call;
        assert.ok(error instanceof DirectRoleRunError);
        assert.equal(error.facts.delegationUnsafe, true);
        assert.doesNotMatch(JSON.stringify(error.facts) + error.message, /private-500-fixture|synthetic-fixture|controlled\.invalid|controlled input/);
        assert.deepEqual([starts.length, drains.length], [1,0]);
        assert.deepEqual(failures, [{ ...fault, stopReason: end === 'cancel' ? 'cancelled' : 'deadline' }]);
        const saved = structuredClone(failures);
        release.resolve();
        await until(() => drains.length === 1);
        await flush();
        assert.deepEqual(failures, saved);
        assert.deepEqual(starts, [0]);
      }
      assert.deepEqual(observations, [{ ...fault, stopReason: 'unsafe' }]);
      assert.doesNotMatch(JSON.stringify({ failures, observations }), /private-500-fixture|synthetic-fixture|controlled\.invalid|controlled input/);
      assert.equal(turns.length, 1);
      assert.equal(maximum, 1);
      assert.deepEqual(inputs, starts.map(() => 'controlled input'));
      t.diagnostic(JSON.stringify({ end, starts, drains, observations, beforeClose, turns: turns.length, maximum, failures, elapsed: Date.now() - now }));
    } finally {
      release.resolve();
      await flush();
    }
  });


const { ordinary, jointOrder } = await import(new URL('./two-roles-replay.mjs', import.meta.url).href);
for (const [runtime, scenario] of [['claude', 'single'], ['codex', 'cross'], ['pi', 'repair'],
  ...['supplement', 'waive', 'refuse', 'omit', 'duplicate', 'forged', 'long'].map(name => ['codex', name]),
  ...['payment', 'access', 'migration', 'requested'].map(flag => ['claude', flag])])
  test('two roles / ' + scenario + ' / ' + runtime, t => ordinary(t, runtime, scenario));

for (const mode of ['joint', 'revoked'])
  test('two roles / fresh joint / ' + mode, t => jointOrder(t, mode));
