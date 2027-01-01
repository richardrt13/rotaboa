import test from 'node:test';
import assert from 'node:assert/strict';
import { otimizarDia, porDoSolMinutos } from '../src/lib/otimizarDia.ts';

const poi = (id, categoria, grupo, lat, refeicao = 'nenhuma') => ({
  id, nome: id, categoria, subtipo: categoria.toLowerCase(), grupo,
  lat, lng: -43.2 + lat / 1000, endereco: '', tempoVisitaMin: grupo === 'gastronomia' ? 60 : 45,
  destaque: 5, refeicao,
});

test('Rio arrival day 11:00-20:30 keeps meals apart and places lunch and dinner in their start windows', () => {
  const origin = { lat: -22.95, lng: -43.2 };
  const pois = [
    poi('Praia', 'Praia', 'atracao', -22.94),
    poi('Almoço', 'Restaurante', 'gastronomia', -22.96, 'almoco'),
    poi('Museu', 'Museu', 'atracao', -22.97),
    poi('Jantar', 'Restaurante', 'gastronomia', -22.98, 'jantar'),
    poi('Mirante', 'Mirante', 'atracao', -22.99),
  ];
  const result = otimizarDia({
    pois, inicioMin: 660, fimMin: 1230, data: '2026-01-03', retornaOrigem: true,
    deslocamentoMin: (a, b) => a && b ? 12 : 10,
  });
  const meals = result.filter((p) => p.grupo === 'gastronomia');
  assert.equal(meals.length, 2);
  assert.ok(meals[0].refeicao === 'almoco' && meals[0].inicioMin <= 840);
  assert.ok(meals[1].refeicao === 'jantar' && meals[1].inicioMin >= 1110);
  assert.ok(result.every((p, i) => i === 0 || p.grupo !== 'gastronomia' || result[i - 1].grupo !== 'gastronomia'));
  assert.ok(meals[1].inicioMin - meals[0].fimMin >= 90);
});

test('porDoSolMinutos uses destination IANA timezone and DST (Madrid 2026-06-21 ≈ 21:48)', () => {
  const madridSummer = porDoSolMinutos('2026-06-21', 40.4168, -3.7038);
  assert.ok(Math.abs(madridSummer - (21 * 60 + 48)) <= 2, `Expected Madrid sunset near 21:48 (1308), got ${madridSummer}`);

  const madridExplicit = porDoSolMinutos('2026-06-21', 40.4168, -3.7038, 'Europe/Madrid');
  assert.equal(madridExplicit, madridSummer);

  const madridWinter = porDoSolMinutos('2026-12-21', 40.4168, -3.7038);
  assert.ok(Math.abs(madridWinter - (17 * 60 + 50)) <= 5, `Expected Madrid winter sunset near 17:50, got ${madridWinter}`);

  // Tokyo UTC+9: sunset in late June is ~19:00 JST (10:00 UTC)
  const tokyoSummer = porDoSolMinutos('2026-06-21', 35.6762, 139.6503);
  assert.ok(Math.abs(tokyoSummer - (19 * 60)) <= 5, `Expected Tokyo sunset near 19:00, got ${tokyoSummer}`);

  // Rio de Janeiro UTC-3: sunset in late June is ~17:17 BRT
  const rioWinter = porDoSolMinutos('2026-06-21', -22.9068, -43.1729);
  assert.ok(Math.abs(rioWinter - (17 * 60 + 17)) <= 5, `Expected Rio winter sunset near 17:17, got ${rioWinter}`);
});

test('balances relevance and travel when filling day gaps (icons beat nearby low-relevance fillers)', () => {
  const base = [
    { ...poi('Copa', 'Praia', 'atracao', -22.9711), lng: -43.1822, destaque: 25, iconePrincipal: true },
    { ...poi('Colombo', 'Restaurante', 'gastronomia', -22.9052, 'almoco'), lng: -43.1787, destaque: 25, iconePrincipal: true },
    { ...poi('Garota', 'Restaurante', 'gastronomia', -22.9852, 'jantar'), lng: -43.2030, destaque: 25, iconePrincipal: true },
  ];
  const candidatos = [
    ...base,
    { ...poi('BustoLocalA', 'Monumento', 'atracao', -22.9680), lng: -43.1800, destaque: 1, tempoVisitaMin: 25 },
    { ...poi('BustoLocalB', 'Monumento', 'atracao', -22.9690), lng: -43.1810, destaque: 1, tempoVisitaMin: 25 },
    { ...poi('PlacaCentro', 'Monumento', 'atracao', -22.9060), lng: -43.1790, destaque: 1, tempoVisitaMin: 25 },
    { ...poi('PaoDeAcucar', 'Mirante', 'atracao', -22.9495), lng: -43.1562, destaque: 25, iconePrincipal: true, tempoVisitaMin: 60 },
    { ...poi('Selaron', 'Monumento', 'atracao', -22.9154), lng: -43.1795, destaque: 25, iconePrincipal: true, tempoVisitaMin: 30 },
    { ...poi('MAR', 'Museu', 'atracao', -22.8964), lng: -43.1818, destaque: 25, iconePrincipal: true, tempoVisitaMin: 45 },
    { ...poi('MuseuAmanha', 'Museu', 'atracao', -22.8941), lng: -43.1794, destaque: 25, iconePrincipal: true, tempoVisitaMin: 60 },
    { ...poi('Cristo', 'Monumento', 'atracao', -22.9519), lng: -43.2105, destaque: 25, iconePrincipal: true, tempoVisitaMin: 60 },
  ];
  const origin = { lat: -22.9669, lng: -43.1791 };
  const rad = (n) => (n * Math.PI) / 180;
  const distM = (a, b) => {
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  };
  const travel = (a, b) => Math.max(2, Math.round((distM(a ?? origin, b ?? origin) / 1000 / 24) * 60 * 1.32));
  const result = otimizarDia({
    pois: base,
    candidatos,
    inicioMin: 540,
    fimMin: 1200,
    data: '2026-06-21',
    retornaOrigem: true,
    deslocamentoMin: travel,
  });
  const iconCount = result.filter((p) => p.iconePrincipal).length;
  assert.ok(iconCount >= 7, `Expected >=7 icons, got ${iconCount}: ${result.map((p) => p.id).join(', ')}`);
  assert.ok(!result.some((p) => /Busto|Placa/.test(p.id)));
});

test('multi-day Toronto gap-filling with idsBloqueados produces zero repeated attractions across days', () => {
  const mkToronto = (id, categoria, grupo, lat, lng, extra = {}) => ({
    id,
    nome: id,
    categoria,
    subtipo: categoria.toLowerCase(),
    grupo,
    lat,
    lng,
    endereco: 'Toronto',
    tempoVisitaMin: grupo === 'gastronomia' ? 60 : 50,
    destaque: 20,
    refeicao: 'nenhuma',
    ...extra,
  });

  const pool = [
    mkToronto('cn-tower', 'Torre', 'atracao', 43.6426, -79.3871, { iconePrincipal: true, destaque: 25 }),
    mkToronto('rom', 'Museu', 'atracao', 43.6677, -79.3948, { iconePrincipal: true, destaque: 25 }),
    mkToronto('st-lawrence', 'Mercado', 'atracao', 43.6487, -79.3715, { iconePrincipal: true, destaque: 25 }),
    mkToronto('distillery', 'Bairro histórico', 'atracao', 43.6503, -79.3596, { iconePrincipal: true, destaque: 25 }),
    mkToronto('riverdale', 'Parque', 'atracao', 43.6665, -79.3547, { iconePrincipal: true, destaque: 22 }),
    mkToronto('ref-library', 'Biblioteca', 'atracao', 43.6718, -79.3868, { iconePrincipal: true, destaque: 22 }),
    mkToronto('hockey-hof', 'Museu', 'atracao', 43.6472, -79.3773, { iconePrincipal: true, destaque: 22 }),
    mkToronto('ago', 'Museu', 'atracao', 43.6536, -79.3925, { iconePrincipal: true, destaque: 22 }),
    mkToronto('kensington', 'Bairro histórico', 'atracao', 43.6547, -79.4005, { iconePrincipal: true, destaque: 20 }),
    mkToronto('scotiabank', 'Estádio / Arena', 'atracao', 43.6435, -79.3791, { iconePrincipal: true, destaque: 20 }),
    mkToronto('lunch-1', 'Restaurante', 'gastronomia', 43.648, -79.38, { refeicao: 'almoco' }),
    mkToronto('lunch-2', 'Restaurante', 'gastronomia', 43.667, -79.39, { refeicao: 'almoco' }),
    mkToronto('lunch-3', 'Restaurante', 'gastronomia', 43.651, -79.36, { refeicao: 'almoco' }),
    mkToronto('dinner-1', 'Restaurante', 'gastronomia', 43.646, -79.382, { refeicao: 'jantar' }),
    mkToronto('dinner-2', 'Restaurante', 'gastronomia', 43.664, -79.388, { refeicao: 'jantar' }),
    mkToronto('dinner-3', 'Restaurante', 'gastronomia', 43.652, -79.362, { refeicao: 'jantar' }),
  ];

  const curatedDays = [
    { data: '2027-01-10', pois: [pool[0], pool[10], pool[13]] },
    { data: '2027-01-11', pois: [pool[1], pool[11], pool[14]] },
    { data: '2027-01-12', pois: [pool[3], pool[12], pool[15]] },
  ];

  const usedGlobal = new Set(curatedDays.flatMap((d) => d.pois.map((p) => p.id)));
  const seenAcrossDays = new Set();

  for (const day of curatedDays) {
    const own = new Set(day.pois.map((p) => p.id));
    const blocked = new Set(Array.from(usedGlobal).filter((id) => !own.has(id)));
    const result = otimizarDia({
      pois: day.pois,
      candidatos: pool,
      idsBloqueados: blocked,
      inicioMin: 570,
      fimMin: 1200,
      data: day.data,
      retornaOrigem: true,
      deslocamentoMin: () => 12,
    });
    for (const stop of result) {
      assert.equal(seenAcrossDays.has(stop.id), false, `Duplicate POI across days: ${stop.id}`);
      seenAcrossDays.add(stop.id);
      usedGlobal.add(stop.id);
    }
  }
  assert.ok(seenAcrossDays.size >= 8);
});

test('Riverdale Park East fits Toronto sunset golden/blue hour instead of being rejected', () => {
  // Toronto em janeiro: pôr do sol ~16:50 (1010 min). Visita começando às 16:30 e terminando 17:20 deve caber.
  const riverdale = {
    id: 'riverdale-park-east',
    nome: 'Riverdale Park East',
    categoria: 'Parque',
    subtipo: 'parque',
    grupo: 'atracao',
    lat: 43.6665,
    lng: -79.3547,
    endereco: '550 Broadview Ave, Toronto',
    tempoVisitaMin: 50,
    destaque: 22,
    refeicao: 'nenhuma',
  };
  const result = otimizarDia({
    pois: [riverdale],
    inicioMin: 16 * 60 + 20, // 16:20 + 10 min desloc = 16:30..17:20
    fimMin: 20 * 60 + 30,
    data: '2027-01-05',
    retornaOrigem: false,
    deslocamentoMin: () => 10,
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'riverdale-park-east');
});

test('anchors fixed-time evening NBA game at 19:30 with dinner scheduled before tip-off', () => {
  const raptors = {
    id: 'ev-raptors',
    nome: 'Toronto Raptors x Celtics',
    categoria: 'Esporte · NBA',
    subtipo: 'esporte',
    grupo: 'atracao',
    lat: 43.6435,
    lng: -79.3791,
    endereco: 'Scotiabank Arena',
    tempoVisitaMin: 165,
    destaque: 60,
    refeicao: 'nenhuma',
    obrigatoria: true,
    eventoFixo: {
      data: '2027-01-12',
      inicioMin: 19 * 60 + 30, // 19:30
      duracaoMin: 165, // termina 22:15
      tipo: 'esporte',
      liga: 'NBA',
      arena: 'Scotiabank Arena',
    },
  };
  const dinner = {
    id: 'dinner',
    nome: 'Jantar perto da Arena',
    categoria: 'Restaurante',
    subtipo: 'restaurante',
    grupo: 'gastronomia',
    lat: 43.644,
    lng: -79.38,
    endereco: 'Downtown',
    tempoVisitaMin: 50,
    destaque: 15,
    refeicao: 'jantar',
  };
  const result = otimizarDia({
    pois: [raptors, dinner],
    inicioMin: 17 * 60,
    fimMin: 23 * 60 + 30,
    data: '2027-01-12',
    retornaOrigem: true,
    deslocamentoMin: () => 10,
  });
  const game = result.find((p) => p.id === 'ev-raptors');
  assert.ok(game, 'NBA game must be scheduled');
  assert.equal(game.inicioMin, 19 * 60 + 30);
  assert.equal(game.fimMin, 22 * 60 + 15);
});

test('does not wipe out Day 1 when a fixed-time event starts before arrival or meals conflict', () => {
  const earlyEvent = {
    id: 'ev-early',
    nome: 'Morning Event',
    categoria: 'Evento',
    subtipo: 'evento',
    grupo: 'atracao',
    lat: 43.678,
    lng: -79.409,
    endereco: 'Toronto',
    tempoVisitaMin: 90,
    destaque: 60,
    refeicao: 'nenhuma',
    eventoFixo: {
      data: '2027-01-02',
      inicioMin: 9 * 60 + 30, // 09:30 — antes da chegada às 11:00
      duracaoMin: 90,
      tipo: 'evento',
    },
  };
  const atr = {
    id: 'cn-tower',
    nome: 'CN Tower',
    categoria: 'Torre',
    subtipo: 'icone',
    grupo: 'atracao',
    lat: 43.6426,
    lng: -79.3871,
    endereco: 'Toronto',
    tempoVisitaMin: 60,
    destaque: 25,
    refeicao: 'nenhuma',
  };
  const almoco = {
    id: 'lunch',
    nome: 'Almoço',
    categoria: 'Restaurante',
    subtipo: 'restaurante',
    grupo: 'gastronomia',
    lat: 43.645,
    lng: -79.385,
    endereco: 'Toronto',
    tempoVisitaMin: 60,
    destaque: 15,
    refeicao: 'almoco',
  };

  const result = otimizarDia({
    pois: [earlyEvent, atr, almoco],
    inicioMin: 11 * 60, // chegada às 11:00
    fimMin: 20 * 60 + 30,
    data: '2027-01-02',
    retornaOrigem: true,
    deslocamentoMin: () => 15,
  });

  assert.ok(result.length >= 2, `Expected Day 1 to keep valid stops, got ${result.length}`);
  assert.equal(result.some((p) => p.id === 'ev-early'), false);
  assert.equal(result.some((p) => p.id === 'cn-tower'), true);
});

