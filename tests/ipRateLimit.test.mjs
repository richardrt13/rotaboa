import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('API endpoints use isolated rate-limit scopes so matrix/weather do not exhaust pois', () => {
  assert.match(readFileSync('api/pois.ts', 'utf8'), /scope:\s*'pois'/);
  assert.match(readFileSync('api/curate.ts', 'utf8'), /scope:\s*'curate'/);
  assert.match(readFileSync('api/curiosities.ts', 'utf8'), /scope:\s*'curiosities'/);
  assert.match(readFileSync('api/weather.ts', 'utf8'), /scope:\s*'weather'/);
  assert.match(readFileSync('api/matrix.ts', 'utf8'), /scope:\s*'matrix'/);
  assert.match(readFileSync('api/trips.ts', 'utf8'), /scope:\s*'trips'/);
  assert.match(readFileSync('api/trips.ts', 'utf8'), /scope:\s*'trips_read'/);
  assert.match(readFileSync('api/events.ts', 'utf8'), /scope:\s*'events'/);
});
