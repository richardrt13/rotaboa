import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBestNominatimIconCandidate } from '../src/lib/nominatimIconMatch.ts';

test('rejects Mercado Municipal de Duque de Caxias supermarket when searching Rio de Janeiro', () => {
  const candidates = [
    {
      place_id: 1,
      lat: '-22.7892683',
      lon: '-43.3091034',
      name: 'Mercado Municipal de Duque de Caxias',
      display_name: 'Mercado Municipal de Duque de Caxias, Duque de Caxias, Rio de Janeiro, Brasil',
      category: 'shop',
      type: 'supermarket',
      address: { city: 'Duque de Caxias', state: 'Rio de Janeiro', country_code: 'br' },
    },
  ];
  const result = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Mercado Municipal do Rio de Janeiro', categoria: 'Mercado', grupo: 'atracao' },
    'Rio de Janeiro',
  );
  assert.equal(result, null);
});

test('rejects bus stops and accepts the real attraction inside the target city', () => {
  const candidates = [
    {
      place_id: 10,
      lat: '-22.95',
      lon: '-43.21',
      name: 'Cristo Redentor',
      category: 'highway',
      type: 'bus_stop',
      address: { city: 'Rio de Janeiro', state: 'Rio de Janeiro', country_code: 'br' },
    },
    {
      place_id: 11,
      lat: '-22.9519',
      lon: '-43.2105',
      name: 'Cristo Redentor',
      category: 'tourism',
      type: 'attraction',
      address: { city: 'Rio de Janeiro', state: 'Rio de Janeiro', country_code: 'br' },
    },
  ];
  const result = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Cristo Redentor', categoria: 'Monumento', grupo: 'atracao' },
    'Rio de Janeiro',
  );
  assert.equal(result?.place_id, 11);
});

test('accepts marketplace matching city name when generic title has no extra distinctive token', () => {
  const candidates = [
    {
      place_id: 20,
      lat: '-22.893',
      lon: '-43.237',
      name: 'Mercado Municipal do Rio de Janeiro',
      category: 'amenity',
      type: 'marketplace',
      address: { city: 'Rio de Janeiro', state: 'Rio de Janeiro', country_code: 'br' },
    },
  ];
  const result = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Mercado Municipal do Rio de Janeiro', categoria: 'Mercado', grupo: 'atracao' },
    'Rio de Janeiro',
  );
  assert.equal(result?.place_id, 20);
});

test('accepts cultural neighbourhood/district icons like Distillery District and Kensington Market', () => {
  const candidates = [
    {
      place_id: 30,
      lat: '43.6503',
      lon: '-79.3596',
      name: 'Distillery District',
      display_name: 'Distillery District, Toronto, Ontario, Canada',
      category: 'place',
      type: 'neighbourhood',
      address: { city: 'Toronto', state: 'Ontario', country_code: 'ca' },
    },
  ];
  const result = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Distillery District', categoria: 'Bairro histórico', grupo: 'atracao' },
    'Toronto',
  );
  assert.equal(result?.place_id, 30);
});

test('rejects bicycle_rental stations sharing a landmark name like Château Frontenac', () => {
  const candidates = [
    {
      place_id: 40,
      lat: '46.8113',
      lon: '-71.2050',
      name: 'Château Frontenac',
      category: 'amenity',
      type: 'bicycle_rental',
      address: { city: 'Québec', state: 'Québec', country_code: 'ca' },
    },
    {
      place_id: 41,
      lat: '46.8121',
      lon: '-71.2053',
      name: 'Fairmont Le Château Frontenac',
      category: 'tourism',
      type: 'hotel',
      address: { city: 'Québec', state: 'Québec', country_code: 'ca' },
    },
  ];
  const result = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Château Frontenac', categoria: 'Marco histórico', grupo: 'atracao' },
    'Québec',
  );
  assert.equal(result?.place_id, 41);
});
