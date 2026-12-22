import test from 'node:test';

const { renewal, compiled } = await import(new URL('./review-receipts-replay.mjs', import.meta.url).href);
test('receipt-v1 / local C# modules with one compiled run', { timeout: 240000 }, t => compiled(t, true));
test('receipt-v1 / full history and 27 new judgments', { timeout: 240000 }, t => renewal(t, true));
test('receipt-v1 / standalone expired job', { timeout: 120000 }, t => renewal(t, false));
test('receipt-v1 / compiled cross-item checks', { timeout: 180000 }, t => compiled(t));
