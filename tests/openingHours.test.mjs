import test from 'node:test';
import assert from 'node:assert/strict';
import { evalOpeningHoursForDay, isHorarioDesconhecido } from '../src/lib/openingHours.ts';

test('distinguishes closed from unknown and returns each daily opening interval', () => {
  assert.equal(evalOpeningHoursForDay('Mo 10:00-18:00', '2026-01-06').estado, 'fechado');
  assert.equal(evalOpeningHoursForDay(undefined, '2026-01-06').estado, 'desconhecido');
  const result = evalOpeningHoursForDay('12:00-14:00,19:00-23:00', '2026-01-06');
  assert.equal(result.estado, 'aberto');
  assert.deepEqual(result.intervalos.map((x) => [x.abre, x.fecha]), [['12:00', '14:00'], ['19:00', '23:00']]);
});

test('keeps overnight closing on the following day and applies country/state context', () => {
  const result = evalOpeningHoursForDay('Fr,Sa 18:00-02:00; PH off', '2026-01-02', 'BR', 'Rio de Janeiro');
  assert.equal(result.estado, 'aberto');
  assert.equal(result.intervalos[0].fechaDiaSeguinte, true);
});

test('evaluates opening hours with PH even when country is unknown without defaulting to BR', () => {
  const result = evalOpeningHoursForDay('Mo-Fr 10:00-18:00; PH off', '2026-06-22', '');
  assert.equal(result.estado, 'aberto');
  assert.equal(result.feriado, true);
});

test('isHorarioDesconhecido flags missing or unparseable hours', () => {
  assert.equal(isHorarioDesconhecido(undefined, undefined, undefined, undefined), true);
  assert.equal(isHorarioDesconhecido(undefined, 'desconhecido', '09:00', '18:00'), false);
  assert.equal(isHorarioDesconhecido('invalid-expr', 'desconhecido', '09:00', '18:00'), true);
  assert.equal(isHorarioDesconhecido('Mo-Fr 10:00-18:00', 'aberto', undefined, undefined), false);
});
