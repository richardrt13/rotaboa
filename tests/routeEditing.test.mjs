import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alternativasProximas,
  criarPoiObrigatorio,
  garantirLugaresObrigatoriosNosDias,
  sugestoesParaAdicionar,
} from '../src/lib/routeEditing.ts';
import { otimizarDia } from '../src/lib/otimizarDia.ts';

const stop = { poiId: 'current', categoria: 'Museu', lat: -22.9, lng: -43.2 };
const poi = (id, categoria, lat, lng) => ({ id, categoria, lat, lng });

test('returns up to three nearest alternatives from the same category', () => {
  const pois = [
    poi('other-category', 'Praia', -22.90001, -43.2),
    poi('far', 'Museu', -23.2, -43.2),
    poi('nearest', 'Museu', -22.9001, -43.2),
    poi('current', 'Museu', -22.9, -43.2),
    poi('middle', 'Museu', -22.91, -43.2),
    poi('fourth', 'Museu', -22.92, -43.2),
  ];

  assert.deepEqual(alternativasProximas(stop, pois).map((item) => item.id), [
    'nearest', 'middle', 'fourth',
  ]);
});

test('returns fewer than three when the category has no more alternatives', () => {
  assert.deepEqual(alternativasProximas(stop, [poi('current', 'Museu', -22.9, -43.2)]), []);
});

test('creates mandatory POI from search suggestion with sensible defaults', () => {
  const created = criarPoiObrigatorio(
    {
      id: 'osm:123',
      titulo: 'Confeitaria Colombo',
      nome: 'Confeitaria Colombo, Centro',
      contexto: 'Centro, Rio de Janeiro',
      cidade: 'Rio de Janeiro',
      coordenadas: [-43.178, -22.905],
      tipo: 'Café',
      tipoRaw: 'venue',
    },
    { refeicao: 'cafe', tempoVisitaMin: 50 },
  );

  assert.equal(created.obrigatoria, true);
  assert.equal(created.iconePrincipal, true);
  assert.equal(created.grupo, 'gastronomia');
  assert.equal(created.refeicao, 'cafe');
  assert.equal(created.tempoVisitaMin, 50);
  assert.equal(created.lat, -22.905);
  assert.equal(created.lng, -43.178);
});

test('filters out already scheduled POIs in quick add suggestions', () => {
  const list = sugestoesParaAdicionar(
    [
      { ...poi('a', 'Museu', -22.9, -43.2), iconePrincipal: true },
      { ...poi('b', 'Parque', -22.91, -43.2), destaque: 10 },
    ],
    new Set(['a']),
    { lat: -22.9, lng: -43.2 },
  );
  assert.deepEqual(list.map((p) => p.id), ['b']);
});

test('injects missing mandatory places into the nearest day with room', () => {
  const obr = { id: 'obr-1', nome: 'Cristo Redentor', lat: -22.9519, lng: -43.2105, obrigatoria: true };
  const dias = [
    { pois: [{ id: 'd1-a', lat: -22.89, lng: -43.18 }] },
    { pois: [{ id: 'd2-a', lat: -22.96, lng: -43.20 }] },
  ];
  const result = garantirLugaresObrigatoriosNosDias(dias, [obr]);
  assert.equal(result[0].pois.some((p) => p.id === 'obr-1'), false);
  assert.equal(result[1].pois.some((p) => p.id === 'obr-1' && p.obrigatoria === true), true);
});

test('otimizarDia preserves mandatory stops ahead of optional ones when pruning is needed', () => {
  const basePoi = (id, extra = {}) => ({
    id,
    nome: id,
    categoria: 'Museu',
    subtipo: 'museu',
    grupo: 'atracao',
    lat: -22.9,
    lng: -43.18,
    endereco: 'Centro',
    tempoVisitaMin: 90,
    refeicao: 'nenhuma',
    destaque: 5,
    ...extra,
  });
  const result = otimizarDia({
    pois: [
      basePoi('optional-1', { destaque: 30, iconePrincipal: true }),
      basePoi('optional-2', { destaque: 20 }),
      basePoi('mandatory-1', { obrigatoria: true, destaque: 1 }),
    ],
    inicioMin: 600, // 10:00
    fimMin: 720, // 12:00 (cabe só 1 parada de 90 min + deslocamento)
    retornaOrigem: false,
    deslocamentoMin: () => 10,
  });

  assert.equal(result.some((p) => p.id === 'mandatory-1'), true);
});
