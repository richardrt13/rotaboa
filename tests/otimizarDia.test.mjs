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

