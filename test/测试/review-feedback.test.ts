import test from 'node:test';
const { feedbackCase } = await import(new URL('./review-feedback-replay.mjs', import.meta.url).href);

for (const mode of ['standalone', 'linked', 'delegated', 'native'])
  test('feedback / ' + mode, { timeout: 240000 }, t => feedbackCase(t, mode));
