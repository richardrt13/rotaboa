import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('UI indicates when a stop has unknown opening hours', () => {
  const source = readFileSync('src/App.tsx', 'utf8');
  assert.match(source, /horarioDesconhecido/);
  assert.match(source, /horário desconhecido/);
});
