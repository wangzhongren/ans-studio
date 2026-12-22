import test from 'node:test';

const { exercise } = await import(new URL('./evidence-review-replay.mjs', import.meta.url).href);
const { grouped } = await import(new URL('./review-team-replay.mjs', import.meta.url).href);

test('parallel planning / joint module invocation and receipt', t => exercise(t, 'chain', grouped(false)));
test('mixed findings / repair, retest and zero-session team reuse', t => exercise(t, 'repair', grouped(true, t)));
test('receipt-v1 / retest changes evidence and reopens the import review', t => exercise(t, 'repair', grouped(true)));
test('receipt-v1 / isolated inspection keeps its entire team sealed', t => exercise(t, 'repair', grouped(true, null, true)));

const { planningFence, revision } = await import(new URL('./review-team-replay.mjs', import.meta.url).href);
for (const mode of ['timeout', 'revoke', 'lease', 'cancel'])
  test('planning fence / ' + mode, t => exercise(t, mode, planningFence(t, mode)));
test('simple plan, answer, specialist revision and original approval', t => exercise(t, 'revision', revision()));
