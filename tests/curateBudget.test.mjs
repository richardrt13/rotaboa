import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CURATE_MODEL_CHAIN,
  CURATE_TOTAL_BUDGET_MS,
  VERCEL_CURATE_MAX_DURATION_MS,
  computeModelTimeoutMs,
} from '../src/lib/curateBudget.ts';

test('model timeout chain fits inside Vercel maxDuration with safety reserve', () => {
  const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const configuredMs = vercel.functions['api/curate.ts'].maxDuration * 1000;
  assert.equal(configuredMs, VERCEL_CURATE_MAX_DURATION_MS);

  const totalModelTime = CURATE_MODEL_CHAIN.reduce((acc, m) => acc + m.timeoutMs, 0);
  assert.ok(totalModelTime <= CURATE_TOTAL_BUDGET_MS, `Expected ${totalModelTime}ms <= ${CURATE_TOTAL_BUDGET_MS}ms`);
  assert.ok(VERCEL_CURATE_MAX_DURATION_MS - totalModelTime >= 10_000, 'Need at least 10s safety margin');
});

test('computeModelTimeoutMs caps candidate timeout to remaining budget and stops when exhausted', () => {
  assert.equal(computeModelTimeoutMs(0, 0, 60_000), 60_000);
  assert.equal(computeModelTimeoutMs(0, 95_000, 25_000), 15_000);
  assert.equal(computeModelTimeoutMs(0, 109_000, 20_000), 0);
});
