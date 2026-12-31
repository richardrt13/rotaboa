import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agruparPrevisaoPorDia,
  antecedenciaDiasNoFuso,
  detectarMudancaClima,
  modoClimaPorAntecedencia,
  penalidadeHorarioClima,
  redistribuirDiasPorClima,
} from '../src/lib/weatherPlanning.ts';
import { DEFAULT_WEATHER_THRESHOLDS } from '../src/lib/weatherConfig.ts';

function buildHourly(dateISO, fn) {
  const time = [];
  const temperature_2m = [];
  const apparent_temperature = [];
  const precipitation_probability = [];
  const precipitation = [];
  const cloud_cover = [];
  const weather_code = [];
  for (let h = 0; h < 24; h++) {
    const v = fn(h);
    time.push(`${dateISO}T${String(h).padStart(2, '0')}:00`);
    temperature_2m.push(v.temp ?? 24);
    apparent_temperature.push(v.app ?? v.temp ?? 24);
    precipitation_probability.push(v.prob ?? 10);
    precipitation.push(v.mm ?? 0);
    cloud_cover.push(v.cloud ?? 20);
    weather_code.push(v.code ?? 0);
  }
  return {
    timezone: 'America/Sao_Paulo',
    hourly: {
      time,
      temperature_2m,
      apparent_temperature,
      precipitation_probability,
      precipitation,
      cloud_cover,
      weather_code,
    },
  };
}

test('classifies weather lead-time modes using destination timezone', () => {
  assert.equal(modoClimaPorAntecedencia(0), 'ajustar_horarios');
  assert.equal(modoClimaPorAntecedencia(3), 'ajustar_horarios');
  assert.equal(modoClimaPorAntecedencia(4), 'redistribuir_dias');
  assert.equal(modoClimaPorAntecedencia(7), 'redistribuir_dias');
  assert.equal(modoClimaPorAntecedencia(8), 'apenas_aviso');
  assert.equal(modoClimaPorAntecedencia(16), 'apenas_aviso');
  assert.equal(modoClimaPorAntecedencia(17), 'sem_previsao');
  assert.equal(modoClimaPorAntecedencia(-1), 'sem_previsao');

  // 2026-12-31T23:30 UTC = 2027-01-01 08:30 in Tokyo, 2026-12-31 20:30 in Sao Paulo
  const now = new Date('2026-12-31T23:30:00Z');
  assert.equal(antecedenciaDiasNoFuso('2027-01-01', 'Asia/Tokyo', now), 0);
  assert.equal(antecedenciaDiasNoFuso('2027-01-01', 'America/Sao_Paulo', now), 1);
});

test('groups hourly forecast and applies configurable rain, heat, and cloud penalties', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const raw = buildHourly('2027-01-01', (h) => ({
    temp: h >= 12 && h <= 14 ? 35 : 26,
    app: h >= 12 && h <= 14 ? 38 : 26,
    prob: h >= 16 && h <= 18 ? 80 : 10,
    mm: h >= 16 && h <= 18 ? 2.5 : 0,
    cloud: h >= 9 && h <= 11 ? 90 : 30,
  }));

  const map = agruparPrevisaoPorDia(raw, ['2027-01-01', '2027-02-01'], 'America/Sao_Paulo', DEFAULT_WEATHER_THRESHOLDS, now);
  assert.equal(map['2027-02-01'], undefined); // > 16 days omitted
  const dia = map['2027-01-01'];
  assert.equal(dia.modo, 'ajustar_horarios');
  assert.equal(dia.chuva, true);
  assert.equal(dia.calorForte, true);

  const parque = { categoria: 'Parque', subtipo: 'parque', grupo: 'atracao' };
  const mirante = { categoria: 'Mirante', subtipo: 'mirante', grupo: 'atracao' };
  const museu = { categoria: 'Museu', subtipo: 'museu', grupo: 'atracao' };

  assert.ok(penalidadeHorarioClima(parque, 16 * 60, 17 * 60, dia, DEFAULT_WEATHER_THRESHOLDS) > 0);
  assert.ok(penalidadeHorarioClima(parque, 12 * 60, 13 * 60, dia, DEFAULT_WEATHER_THRESHOLDS) > 0);
  assert.ok(penalidadeHorarioClima(mirante, 9 * 60, 10 * 60, dia, DEFAULT_WEATHER_THRESHOLDS) > 0);
  assert.equal(penalidadeHorarioClima(museu, 16 * 60, 17 * 60, dia, DEFAULT_WEATHER_THRESHOLDS), 0);
});

test('redistributes outdoor and indoor stops across 4-7 day window respecting closures', () => {
  const chuva = {
    data: '2027-01-05',
    timeZone: 'America/Sao_Paulo',
    diasAntecedencia: 5,
    modo: 'redistribuir_dias',
    chuva: true,
    calorForte: false,
    muitoNublado: false,
    tempMinC: 20,
    tempMaxC: 24,
    sensacaoMaxC: 24,
    probChuvaMax: 85,
    precipitacaoTotalMm: 12,
    nebulosidadeMedia: 85,
    resumo: 'chuva',
    horas: [],
  };
  const sol = {
    ...chuva,
    data: '2027-01-06',
    diasAntecedencia: 6,
    chuva: false,
    probChuvaMax: 10,
    precipitacaoTotalMm: 0,
    nebulosidadeMedia: 20,
    resumo: 'sol',
  };

  const praia = { id: 'praia', nome: 'Praia', categoria: 'Praia', grupo: 'atracao' };
  const museu = { id: 'museu', nome: 'Museu', categoria: 'Museu', grupo: 'atracao' };
  const dias = [
    { plan: { data: '2027-01-05' }, pois: [praia] },
    { plan: { data: '2027-01-06' }, pois: [museu] },
  ];

  const swapped = redistribuirDiasPorClima(dias, { '2027-01-05': chuva, '2027-01-06': sol });
  assert.equal(swapped[0].pois[0].id, 'museu');
  assert.equal(swapped[1].pois[0].id, 'praia');

  // Does not swap if museum is closed on the rainy day
  const blocked = redistribuirDiasPorClima(
    dias,
    { '2027-01-05': chuva, '2027-01-06': sol },
    (poi, date) => poi.id === 'museu' && date === '2027-01-05',
  );
  assert.equal(blocked[0].pois[0].id, 'praia');
  assert.equal(blocked[1].pois[0].id, 'museu');
});

test('detects forecast change to rain and suggests an indoor swap without auto-mutating', () => {
  const antes = {
    data: '2027-01-02',
    timeZone: 'America/Sao_Paulo',
    diasAntecedencia: 2,
    modo: 'ajustar_horarios',
    chuva: false,
    calorForte: false,
    muitoNublado: false,
    tempMinC: 22,
    tempMaxC: 28,
    sensacaoMaxC: 29,
    probChuvaMax: 10,
    precipitacaoTotalMm: 0,
    nebulosidadeMedia: 20,
    resumo: 'tempo firme',
    horas: [],
  };
  const depois = { ...antes, chuva: true, probChuvaMax: 85, resumo: 'chuva provável' };

  const sugestao = detectarMudancaClima(
    [{ poiId: 'praia-1', nome: 'Praia de Ipanema', categoria: 'Praia', grupo: 'atracao' }],
    antes,
    depois,
    [{ id: 'museu-1', nome: 'Museu do Amanhã', categoria: 'Museu', grupo: 'atracao' }],
    new Set(['praia-1']),
  );

  assert.ok(sugestao);
  assert.equal(sugestao.paradaRemoverId, 'praia-1');
  assert.equal(sugestao.paradaSugeridaId, 'museu-1');
  assert.match(sugestao.motivo, /Praia de Ipanema/);
  assert.match(sugestao.motivo, /Museu do Amanhã/);
});
