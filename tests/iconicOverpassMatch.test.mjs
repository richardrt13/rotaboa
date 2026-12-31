import test from 'node:test';
import assert from 'node:assert/strict';
import { matchIconWithOverpass } from '../src/lib/iconicOverpassMatch.ts';

const center = [-22.97, -43.18];

test('a praia does not match a bar whose name contains the beach name', () => {
  const result = matchIconWithOverpass(
    { nome: 'Copacabana', categoria: 'Praia', grupo: 'atracao' },
    [{ type: 'node', id: 1, lat: center[0], lon: center[1], tags: { name: 'Bar Copacabana', amenity: 'bar' } }],
    ...center,
  );
  assert.equal(result, null);
});

test('a restaurant does not match a park with the same name', () => {
  const result = matchIconWithOverpass(
    { nome: 'Garota de Ipanema', categoria: 'Restaurante', grupo: 'gastronomia' },
    [{ type: 'way', id: 2, center: { lat: center[0], lon: center[1] }, tags: { name: 'Garota de Ipanema', leisure: 'park' } }],
    ...center,
  );
  assert.equal(result, null);
});

test('only exact normalized aliases with a compatible type match; wikidata wins ties', () => {
  const result = matchIconWithOverpass(
    { nome: 'Museu de Arte', categoria: 'Museu', grupo: 'atracao' },
    [
      { type: 'node', id: 3, lat: center[0], lon: center[1], tags: { 'name:pt': 'Museu de Arte', tourism: 'museum' } },
      { type: 'way', id: 4, center: { lat: center[0] + 0.02, lon: center[1] }, tags: { alt_name: 'Museu de Arte', tourism: 'museum', wikidata: 'Q42' } },
      { type: 'node', id: 5, lat: center[0], lon: center[1], tags: { name: 'Museu de Arte Moderna', tourism: 'museum' } },
    ],
    ...center,
  );
  assert.equal(result?.lat, center[0] + 0.02);
});

test('preserves opening_hours, country, state, and address from matched Overpass element', () => {
  const result = matchIconWithOverpass(
    { nome: 'Museo del Prado', categoria: 'Museu', grupo: 'atracao' },
    [
      {
        type: 'way',
        id: 10,
        center: { lat: 40.4138, lon: -3.6921 },
        tags: {
          name: 'Museo del Prado',
          tourism: 'museum',
          opening_hours: 'Mo-Sa 10:00-20:00; Su 10:00-19:00',
          'addr:country': 'es',
          'addr:state': 'Madrid',
          'addr:street': 'Calle de Ruiz de Alarcón',
          'addr:housenumber': '23',
        },
      },
    ],
    40.4168,
    -3.7038,
  );
  assert.equal(result?.openingHoursRaw, 'Mo-Sa 10:00-20:00; Su 10:00-19:00');
  assert.equal(result?.pais, 'ES');
  assert.equal(result?.estado, 'Madrid');
  assert.equal(result?.endereco, 'Calle de Ruiz de Alarcón, 23');
});
