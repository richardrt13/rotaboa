import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularBonusPreferencia, extrairTemasPreferencia } from '../src/lib/preferenceScoring.ts';

test('extracts preference themes and boosts matching POIs with bounded bonus', () => {
  const pref = 'museus de arte, arquitetura e cafés';
  const temas = extrairTemasPreferencia(pref);
  assert.ok(temas.includes('museus_arte'));
  assert.ok(temas.includes('historia_arquitetura'));
  assert.ok(temas.includes('cafes_padarias'));

  const museu = { nome: 'Museu de Arte', categoria: 'Museu', subtipo: 'museu', grupo: 'atracao' };
  const cafe = { nome: 'Café Histórico', categoria: 'Café', subtipo: 'cafe', grupo: 'gastronomia' };
  const praia = { nome: 'Praia', categoria: 'Praia', subtipo: 'praia', grupo: 'atracao' };

  assert.ok(calcularBonusPreferencia(museu, pref) >= 6);
  assert.ok(calcularBonusPreferencia(cafe, pref) >= 6);
  assert.ok(calcularBonusPreferencia(museu, pref) <= 8);
  assert.equal(calcularBonusPreferencia(praia, pref), 0);
  assert.equal(calcularBonusPreferencia(museu, ''), 0);
});
