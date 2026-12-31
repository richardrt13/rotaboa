import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORS_MATRIX_MAX_POINTS,
  buildOrsLayersParam,
  extractOrsLegCoordinates,
  mapOrsFeatureToSuggestion,
  orsProfile,
  validateOrsMatrixDurations,
} from '../src/lib/orsHelpers.ts';

test('maps RotaBoa transport modes to OpenRouteService v2 profiles', () => {
  assert.equal(orsProfile('carro'), 'driving-car');
  assert.equal(orsProfile('pe'), 'foot-walking');
  assert.equal(orsProfile('bicicleta'), 'cycling-regular');
  assert.equal(orsProfile('desconhecido'), 'driving-car');
});

test('maps search types to ORS Pelias layers', () => {
  assert.equal(buildOrsLayersParam('place'), 'locality,localadmin');
  assert.equal(buildOrsLayersParam('poi,address'), 'venue,address,street');
  assert.equal(buildOrsLayersParam(undefined), undefined);
});

test('maps ORS geocode feature to suggestion without passing alpha-3 as alpha-2 pais', () => {
  const result = mapOrsFeatureToSuggestion({
    geometry: { coordinates: [-43.1729, -22.9068] },
    properties: {
      gid: 'whosonfirst:locality:1',
      name: 'Rio de Janeiro',
      label: 'Rio de Janeiro, RJ, Brasil',
      layer: 'locality',
      locality: 'Rio de Janeiro',
      region: 'Rio de Janeiro',
      country: 'Brasil',
      country_a: 'BRA',
    },
  });
  assert.equal(result?.titulo, 'Rio de Janeiro');
  assert.equal(result?.cidade, 'Rio de Janeiro');
  assert.deepEqual(result?.coordenadas, [-43.1729, -22.9068]);
  assert.equal(result?.tipo, 'Cidade');
  assert.equal(result?.pais, undefined);
  assert.equal(result?.estado, 'Rio de Janeiro');
});

test('extracts exact leg coordinates using ORS segment way_points with fallback', () => {
  const coords = [
    [-43.1, -22.9],
    [-43.15, -22.91],
    [-43.2, -22.92],
    [-43.25, -22.93],
  ];
  const segments = [
    { distance: 1000, duration: 120, way_points: [0, 2] },
    { distance: 500, duration: 60, way_points: [2, 3] },
  ];
  const legs = extractOrsLegCoordinates(coords, segments, [coords[0], coords[2], coords[3]]);
  assert.deepEqual(legs[0], [coords[0], coords[1], coords[2]]);
  assert.deepEqual(legs[1], [coords[2], coords[3]]);

  const fallback = extractOrsLegCoordinates(coords, [{ distance: 100, duration: 10 }], [coords[0], coords[3]]);
  assert.deepEqual(fallback[0], [coords[0], coords[3]]);
});

test('validates ORS matrix duration grid dimensions', () => {
  assert.equal(ORS_MATRIX_MAX_POINTS, 50);
  assert.ok(ORS_MATRIX_MAX_POINTS * ORS_MATRIX_MAX_POINTS <= 3500);
  assert.deepEqual(validateOrsMatrixDurations([[0, 120], [130, 0]], 2), [[0, 120], [130, 0]]);
  assert.equal(validateOrsMatrixDurations([[0, 120]], 2), null);
  assert.equal(validateOrsMatrixDurations([[0], [130, 0]], 2), null);
  assert.equal(validateOrsMatrixDurations(null, 2), null);
});
