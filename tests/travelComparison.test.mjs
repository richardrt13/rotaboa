import test from 'node:test';
import assert from 'node:assert/strict';
import {
  construirComparativo,
  duracaoRecomendada,
  estimarMinutosModal,
  formatarDistanciaCurta,
  formatarTempoCurto,
  rotuloModal,
} from '../src/lib/travelComparison.ts';

test('recommends walking for short legs (<= 20 min) and driving for long legs', () => {
  const curto = construirComparativo({ distanciaM: 850, carroMinOrs: 5, peMinOrs: 11 });
  assert.equal(curto.recomendado, 'pe');
  assert.equal(duracaoRecomendada(curto), 11);
  assert.equal(curto.fontePe, 'ors');
  assert.equal(curto.fonteCarro, 'ors');
  assert.ok(curto.bikeMin < curto.peMin);

  const longo = construirComparativo({ distanciaM: 8400, carroMinOrs: 22, peMinOrs: 112 });
  assert.equal(longo.recomendado, 'carro');
  assert.equal(duracaoRecomendada(longo), 22);
});

test('falls back cleanly to realistic per-mode estimates when ORS durations are unavailable', () => {
  const comp = construirComparativo({ distanciaM: 1200 });
  assert.equal(comp.fontePe, 'estimativa');
  assert.equal(comp.fonteCarro, 'estimativa');
  assert.equal(comp.peMin, estimarMinutosModal(1200, 'pe'));
  assert.equal(comp.carroMin, estimarMinutosModal(1200, 'carro'));
  assert.equal(comp.bikeMin, estimarMinutosModal(1200, 'bicicleta'));
  assert.ok(comp.peMin > comp.bikeMin && comp.bikeMin > comp.carroMin);
});

test('formats modal labels, durations, and distances in PT-BR', () => {
  assert.equal(rotuloModal('pe'), 'a pé');
  assert.equal(rotuloModal('carro'), 'de carro');
  assert.equal(rotuloModal('bicicleta'), 'de bike');
  assert.equal(formatarTempoCurto(14), '14 min');
  assert.equal(formatarTempoCurto(72), '1 h 12');
  assert.equal(formatarTempoCurto(120), '2 h');
  assert.equal(formatarDistanciaCurta(854), '850 m');
  assert.equal(formatarDistanciaCurta(8420), '8.4 km');
});
