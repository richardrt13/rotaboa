import test from 'node:test';
import assert from 'node:assert/strict';
import { otimizarDia } from '../src/lib/otimizarDia.ts';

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

