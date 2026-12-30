import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('the itinerary panel can be collapsed and reopened on mobile', () => {
  assert.match(app, /aria-label="Recolher painel lateral"[\s\S]{0,180}className="px-2\.5"/);
  const reopenControl = app.slice(app.indexOf('{!painelAberto && !processando && ('));
  assert.match(reopenControl, /className="fixed top-4 left-4 z-30"/);
  assert.match(reopenControl, /aria-label="Expandir painel lateral"/);
  assert.doesNotMatch(app, /aria-label="Recolher painel lateral"[\s\S]{0,180}hidden sm:inline-flex/);
  assert.doesNotMatch(app, /fixed top-4 left-4 z-30 hidden sm:block/);
});
