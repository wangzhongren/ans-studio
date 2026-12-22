import test from 'node:test';

const { exercise } = await import(new URL('./evidence-review-replay.mjs', import.meta.url).href);
const { binding } = await import(new URL('./review-binding-replay.mjs', import.meta.url).href);
test('27 original criteria / conflict, revoked grant, one replacement, recheck and publication', t =>
  exercise(t, 'binding', binding()));
