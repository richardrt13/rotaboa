import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { horaTerminoRota } from '../src/lib/routeSummary.ts';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('includes return travel in the route end time and formats HH:MM', () => {
  assert.equal(horaTerminoRota({
    paradasComHorario: [{ saidaMin: 1035 }],
    retornaOrigem: true,
    tempoRetornoMin: 27,
  }), '17:42');
});

test('uses the final stop time when there is no return and omits empty routes', () => {
  assert.equal(horaTerminoRota({
    paradasComHorario: [{ saidaMin: 20 * 60 + 5 }],
    retornaOrigem: false,
    tempoRetornoMin: 50,
  }), '20:05');
  assert.equal(horaTerminoRota({ paradasComHorario: [], retornaOrigem: true, tempoRetornoMin: 10 }), null);
});

test('shows dynamic multi-modal travel labels and clamps stop names to two lines', () => {
  assert.match(app, /line-clamp-2/);
  assert.match(app, /rotuloModal\(desloc\.recomendado\)/);
  assert.match(app, /Retorno à base em \{formatarTempoCurto\(resultadoAlgoritmo\.tempoRetornoMin\)\} \{rotuloModal\(retorno\.recomendado\)\}/);
  assert.match(app, /Termina às \{terminoRota\}/);
});
