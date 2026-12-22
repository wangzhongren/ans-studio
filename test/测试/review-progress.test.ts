import test from 'node:test';

const { exercise } = await import(new URL('./evidence-review-replay.mjs', import.meta.url).href);
const { originalCard, delegation } = await import(new URL('./review-progress-replay.mjs', import.meta.url).href);

for (const duplicate of [false, true]) {
  const scenario = duplicate ? 'old card / four repeats' : 'old card / 27 items delivered';
  test(scenario, async t => exercise(t, scenario, originalCard(duplicate)));
}
for (const enabled of [false, true]) {
  const scenario = 'independent defect / delegated=' + enabled;
  test(scenario, async t => exercise(t, scenario, delegation(enabled)));
}
