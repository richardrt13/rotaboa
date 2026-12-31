import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCompactPoisForCurate } from '../src/lib/curateHours.ts';
import { evalOpeningHoursForDay } from '../src/lib/openingHours.ts';

test('sends opening status for every day of the trip, not just the first day', () => {
  const pois = [
    {
      id: 'osm-1',
      nome: 'Museu Teste',
      categoria: 'Museu',
      subtipo: 'museu',
      grupo: 'atracao',
      lat: 40.4138,
      lng: -3.6921,
      tempoVisitaMin: 65,
      openingHoursRaw: 'Tu-Su 10:00-20:00; Mo off',
      pais: 'ES',
      estado: 'Madrid',
    },
    {
      id: 'osm-2',
      nome: 'Mirante Sem Horário',
      categoria: 'Mirante',
      subtipo: 'mirante',
      grupo: 'atracao',
      lat: 40.42,
      lng: -3.70,
      tempoVisitaMin: 30,
    },
    {
      id: 'osm-3',
      nome: 'Bar Noturno',
      categoria: 'Bar',
      subtipo: 'bar',
      grupo: 'gastronomia',
      lat: 40.415,
      lng: -3.702,
      tempoVisitaMin: 50,
      openingHoursRaw: 'Fr,Sa 18:00-02:00; PH off',
    },
  ];
  // 2026-06-22 = Monday, 2026-06-23 = Tuesday, 2026-06-26 = Friday
  const dias = [{ data: '2026-06-22' }, { data: '2026-06-23' }, { data: '2026-06-26' }];
  const result = buildCompactPoisForCurate(pois, dias, new Set(), evalOpeningHoursForDay);

  assert.equal(result[0].horariosPorDia['2026-06-22'], 'fechado');
  assert.equal(result[0].horariosPorDia['2026-06-23'], '10:00-20:00');
  assert.equal(result[0].horariosPorDia['2026-06-26'], '10:00-20:00');
  assert.equal(result[0].horarioDesconhecido, undefined);

  assert.equal(result[1].horarioDesconhecido, true);
  assert.equal(result[1].horariosPorDia, undefined);

  assert.equal(result[2].horariosPorDia['2026-06-22'], 'fechado (feriado?)');
  assert.equal(result[2].horariosPorDia['2026-06-26'], '18:00-02:00(+1) (feriado?)');
  assert.equal(result[2].conferirHorarioFeriado, true);
});
