import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ICON_MAX_DISTANCE_M,
  computeMedianCenter,
  haversineDistanceM,
  shouldRecenterOverpass,
} from '../src/lib/poiCentroid.ts';

test('recenters Rio de Janeiro from Pelias Campo Grande centroid to the real tourist axis', () => {
  const peliasRio = { lat: -22.935024, lng: -43.518246 };
  const rioIcons = [
    { lat: -22.9519, lng: -43.2105 }, // Cristo Redentor
    { lat: -22.9493, lng: -43.1546 }, // Pão de Açúcar
    { lat: -22.9711, lng: -43.1822 }, // Copacabana
    { lat: -22.8940, lng: -43.1795 }, // Museu do Amanhã
    { lat: -22.9153, lng: -43.1792 }, // Escadaria Selarón
  ];

  // Every iconic landmark is within the expanded max distance from the Pelias centroid
  for (const icon of rioIcons) {
    assert.ok(haversineDistanceM(peliasRio, icon) < ICON_MAX_DISTANCE_M);
  }

  const recenter = shouldRecenterOverpass(peliasRio, rioIcons);
  assert.ok(recenter, 'Expected Overpass to recenter for Rio de Janeiro');
  assert.ok(recenter.shiftM > 30_000, `Expected >30km shift, got ${recenter.shiftM}`);
  assert.ok(recenter.lat < -22.91 && recenter.lat > -22.96);
  assert.ok(recenter.lng > -43.22 && recenter.lng < -43.16);
});

test('does not recenter when the input center is already near the tourist icons', () => {
  const lisboaCenter = { lat: 38.7223, lng: -9.1393 };
  const lisboaIcons = [
    { lat: 38.7139, lng: -9.1334 }, // Castelo de São Jorge
    { lat: 38.7107, lng: -9.1369 }, // Alfama / Sé
    { lat: 38.7078, lng: -9.1366 }, // Praça do Comércio
    { lat: 38.6916, lng: -9.2160 }, // Torre de Belém
  ];
  assert.equal(shouldRecenterOverpass(lisboaCenter, lisboaIcons), null);
});

test('median center resists a single distant outlier and skips recenter with fewer than 3 icons', () => {
  const points = [
    { lat: -22.95, lng: -43.18 },
    { lat: -22.94, lng: -43.17 },
    { lat: -22.96, lng: -43.19 },
    { lat: -22.99, lng: -43.55 }, // distant outlier
  ];
  const center = computeMedianCenter(points);
  assert.ok(center && center.lng > -43.25);
  assert.equal(shouldRecenterOverpass({ lat: -22.935, lng: -43.518 }, points.slice(0, 2)), null);
});
