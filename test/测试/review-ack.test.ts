import test from 'node:test';

const { ackCase } = await import(new URL('./review-ack-replay.mjs', import.meta.url).href);
for (const mode of ['terminal', 'new', 'linked', 'delegated', 'stalled', 'unsigned', 'attached', 'conflict', 'mismatch', 'submission', 'unsettled'])
  test('ack-v1 desktop / ' + mode, { timeout: 180_000 }, t => ackCase(t, mode));
