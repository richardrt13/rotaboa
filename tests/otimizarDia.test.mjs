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

