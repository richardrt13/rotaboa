import test from 'node:test';
import assert from 'node:assert/strict';
import { classificarBucketAtracao, selecionarPoolBalanceado } from '../src/lib/poiSelection.ts';

test('Toronto pool balancing keeps parks, libraries, and sports arenas alongside museums', () => {
  const mk = (id, nome, categoria, subtipo, extra = {}) => ({
    id,
    nome,
    categoria,
    subtipo,
    grupo: 'atracao',
    ...extra,
  });

  // Simula 30 museus/monumentos no topo do ranking do centro (como acontece em metrópoles)
  const manyMuseums = Array.from({ length: 30 }, (_, i) =>
    mk(`m-${i}`, `Downtown Museum ${i}`, 'Museu', 'museu'),
  );
  const torontoVariety = [
    mk('park-riverdale', 'Riverdale Park East', 'Parque', 'parque'),
    mk('lib-trl', 'Toronto Reference Library', 'Biblioteca', 'biblioteca'),
    mk('arena-scotia', 'Scotiabank Arena', 'Estádio / Arena', 'estadio'),
    mk('arena-rogers', 'Rogers Centre', 'Estádio / Arena', 'estadio'),
    mk('theatre-massey', 'Massey Hall', 'Teatro e Cultura', 'theatre'),
  ];

  const pool = selecionarPoolBalanceado({
    icones: [mk('icon-cn', 'CN Tower', 'Torre', 'icone', { iconePrincipal: true })],
    atracoesOsm: [...manyMuseums, ...torontoVariety],
    gastronomiaOsm: [
      { id: 'g1', nome: 'Peameal Bacon', categoria: 'Restaurante', subtipo: 'restaurante', grupo: 'gastronomia' },
    ],
    dias: 5,
  });

  const ids = new Set(pool.map((p) => p.id));
  assert.equal(ids.has('park-riverdale'), true);
  assert.equal(ids.has('lib-trl'), true);
  assert.equal(ids.has('arena-scotia'), true);
  assert.equal(ids.has('arena-rogers'), true);
  assert.equal(ids.has('theatre-massey'), true);
  assert.equal(classificarBucketAtracao(torontoVariety[0]), 'parque_mirante');
  assert.equal(classificarBucketAtracao(torontoVariety[1]), 'biblioteca_cultura');
  assert.equal(classificarBucketAtracao(torontoVariety[2]), 'esporte_arena');
});
