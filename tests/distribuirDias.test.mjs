import test from 'node:test';
import assert from 'node:assert/strict';
import { otimizarDia, redistribuirParadasPorProximidade } from '../src/lib/otimizarDia.ts';

const poi = (id, categoria, grupo, lat, lng, refeicao = 'nenhuma') => ({
  id, nome: id, categoria, subtipo: categoria.toLowerCase(), grupo, lat, lng,
  endereco: '', tempoVisitaMin: grupo === 'gastronomia' ? 60 : 45, destaque: 8, refeicao,
});

test('Rio Dia 4: museum, lunch, beach when the museum is open', () => {
  const museum = { ...poi('MAM', 'Museu', 'atracao', -22.91, -43.17), abre: '09:00', fecha: '18:00' };
  const lunch = poi('Almoço', 'Restaurante', 'gastronomia', -22.92, -43.18, 'almoco');
  const beach = poi('Praia', 'Praia', 'atracao', -22.93, -43.19);
  const result = otimizarDia({
    pois: [beach, lunch, museum], inicioMin: 660, fimMin: 1110, data: '2026-01-03', retornaOrigem: false,
    deslocamentoMin: (a, b) => !a || !b ? 5 : a.id === 'MAM' && b.id === 'Almoço' ? 8 : a.id === 'Almoço' && b.id === 'Praia' ? 10 : 80,
  });
  assert.deepEqual(result.map((p) => p.id), ['MAM', 'Almoço', 'Praia']);
});

test('moves an isolated open stop to the nearby day cluster', () => {
  const isolated = poi('Isolada', 'Museu', 'atracao', -22.95, -43.2);
  const cluster = poi('Cluster', 'Museu', 'atracao', -22.951, -43.201);
  const cluster2 = poi('Cluster 2', 'Museu', 'atracao', -22.952, -43.202);
  const result = redistribuirParadasPorProximidade([
    { plan: { data: '2026-01-03' }, pois: [isolated] },
    { plan: { data: '2026-01-04' }, pois: [cluster, cluster2] },
  ]);
  assert.equal(result[0].pois.length, 0);
  assert.deepEqual(result[1].pois.map((p) => p.id).sort(), ['Cluster', 'Cluster 2', 'Isolada']);
});

test('does not move an isolated stop when it is closed on the target day', () => {
  const isolated = { ...poi('Isolada', 'Museu', 'atracao', -22.95, -43.2), openingHoursRaw: 'Mo 10:00-18:00' };
  const cluster = poi('Cluster', 'Museu', 'atracao', -22.951, -43.201);
  const cluster2 = poi('Cluster 2', 'Museu', 'atracao', -22.952, -43.202);
  const result = redistribuirParadasPorProximidade([
    { plan: { data: '2026-01-03' }, pois: [isolated] },
    { plan: { data: '2026-01-04' }, pois: [cluster, cluster2] },
  ]);
  assert.equal(result[0].pois.length, 1);
  assert.equal(result[1].pois.length, 2);
});
