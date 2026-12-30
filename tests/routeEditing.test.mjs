import test from 'node:test';
import assert from 'node:assert/strict';
import { alternativasProximas } from '../src/lib/routeEditing.ts';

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
