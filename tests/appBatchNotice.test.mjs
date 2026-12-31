import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('App lazy-loads MapCanvas and CuriositiesCard and displays batch fallback notices', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  assert.match(app, /lazy\(\(\) =>\s*import\('@\/components\/MapCanvas'\)/);
  assert.match(app, /lazy\(\(\) =>\s*import\('@\/components\/CuriositiesCard'\)/);
  assert.match(app, /resultadoViagem\.aviso/);
});
