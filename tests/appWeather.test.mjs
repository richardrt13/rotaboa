import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('UI displays Open-Meteo attribution and user-confirmed weather swap controls', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const config = readFileSync('src/lib/weatherConfig.ts', 'utf8');
  assert.match(config, /Open-Meteo\.com/);
  assert.match(app, /OPEN_METEO_ATTRIBUTION_TEXT/);
  assert.match(app, /OPEN_METEO_ATTRIBUTION_URL/);
  assert.match(app, /Aceitar troca/);
  assert.match(app, /Manter como está/);
  assert.match(app, /Atualizar previsão do tempo/);
});

test('enrichWithDirections renumbers stops sequentially after removing invalid ones', () => {
  const store = readFileSync('src/state/routeStore.ts', 'utf8');
  assert.match(store, /ordem: paradasAtualizadas\.length \+ 1/);
  assert.match(store, /\.map\(\(p, idx\) => \(\{ \.\.\.p, ordem: idx \+ 1 \}\)\)/);
});
