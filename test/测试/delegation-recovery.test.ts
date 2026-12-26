import test from 'node:test';

const { oldCard } = await import(new URL('./delegation-recovery-replay.mjs', import.meta.url).href);

for (const route of ['automatic', 'mcp', 'explicit'])
  test('legacy review / ' + route, { timeout: 240000 }, t => oldCard(t, route));
