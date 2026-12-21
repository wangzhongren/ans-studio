import test from 'node:test';

const { exercise } = await import(new URL('./evidence-review-replay.mjs', import.meta.url).href);

for (const scenario of ['nineteen', 'joint', 'revoked', 'mixed', 'blocked', 'retry', 'budget', 'interrupted',
  'correction', 'duplicate', 'rotation'])
  test('v3 audited delivery / ' + scenario, async t => exercise(t, scenario));
