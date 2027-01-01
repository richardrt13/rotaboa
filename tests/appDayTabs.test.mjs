import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('day tabs stay outside the scrolling panel and are limited to multi-day itineraries', () => {
  const tabs = app.indexOf('aria-label="Selecionar dia da estadia"');
  const scrollArea = app.indexOf('ref={conteudoPainelRef}');
  assert.notEqual(tabs, -1);
  assert.ok(tabs < scrollArea);
  assert.match(app, /abaPainel === 'itinerario' && diasOpcoes\.length > 1/);
  assert.match(app, /max-h-\[72vh\].*overflow-hidden/);
  assert.match(app, /className="w-full grid grid-cols-5"/);
  assert.doesNotMatch(app, /aria-label="Selecionar dia da estadia"[\s\S]{0,300}overflow-x-auto/);
});

test('changing the selected day resets the itinerary scroll position', () => {
  assert.match(app, /const onSelecionarDia = \(valor: string\) => \{/);
  assert.match(app, /conteudoPainelRef\.current\?\.scrollTo\(\{ top: 0, behavior: 'smooth' \}\)/);
});

test('GlassTabs does not let inline-flex override grid layout for multi-row day selectors', () => {
  const glassTabs = readFileSync(new URL('../src/components/liquid-glass/glass-tabs.tsx', import.meta.url), 'utf8');
  assert.match(glassTabs, /const isGrid = /);
  assert.match(glassTabs, /isGrid \? 'grid' : `inline-flex/);
});
