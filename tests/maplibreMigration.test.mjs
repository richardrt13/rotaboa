import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('uses MapLibre GL with OpenFreeMap attribution and no active Mapbox API calls', () => {
  const mapCanvas = readFileSync('src/components/MapCanvas.tsx', 'utf8');
  const main = readFileSync('src/main.tsx', 'utf8');
  const routeApi = readFileSync('api/route.ts', 'utf8');
  const matrixApi = readFileSync('api/matrix.ts', 'utf8');
  const placesApi = readFileSync('api/places.ts', 'utf8');
  const geocodeApi = readFileSync('api/geocode.ts', 'utf8');
  const store = readFileSync('src/state/routeStore.ts', 'utf8');

  assert.match(mapCanvas, /from 'maplibre-gl'/);
  assert.match(mapCanvas, /setWorkerUrl\(workerUrl\)/);
  assert.match(mapCanvas, /maplibre-gl-worker\.mjs\?url/);
  assert.match(mapCanvas, /tiles\.openfreemap\.org\/styles\//);
  assert.match(mapCanvas, /attributionControl:/);
  assert.match(main, /maplibre-gl\/dist\/maplibre-gl\.css/);

  for (const [name, content] of [
    ['MapCanvas.tsx', mapCanvas],
    ['api/route.ts', routeApi],
    ['api/matrix.ts', matrixApi],
    ['api/places.ts', placesApi],
    ['api/geocode.ts', geocodeApi],
    ['routeStore.ts', store],
  ]) {
    assert.doesNotMatch(content, /api\.mapbox\.com|mapbox-gl|mapbox:\/\/|api\.openrouteservice\.org/, `${name} still references Mapbox or deprecated ORS URL`);
  }
});

test('vite dev middleware serves raw MapLibre worker without hijacking ?url imports', () => {
  const viteConfig = readFileSync('vite.config.ts', 'utf8');
  assert.match(viteConfig, /\/node_modules\/maplibre-gl\/dist\/maplibre-gl-worker\.mjs/);
  assert.match(viteConfig, /!url\.searchParams\.has\('url'\)/);
});
