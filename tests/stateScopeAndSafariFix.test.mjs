import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickBestNominatimIconCandidate } from '../src/lib/nominatimIconMatch.ts';
import { mapOrsFeatureToSuggestion, mergeRegionSuggestions } from '../src/lib/orsHelpers.ts';
import { otimizarDia, redistribuirParadasPorProximidade } from '../src/lib/otimizarDia.ts';
import { estimarMinutosModal } from '../src/lib/travelComparison.ts';

test('state-wide scope accepts attractions across cities within the selected state and rejects other states', () => {
  const candidates = [
    {
      place_id: 100,
      lat: '-20.3855',
      lon: '-43.5035',
      name: 'Igreja de São Francisco de Assis',
      display_name: 'Igreja de São Francisco de Assis, Ouro Preto, Minas Gerais, Brasil',
      category: 'amenity',
      type: 'place_of_worship',
      address: { city: 'Ouro Preto', state: 'Minas Gerais', country_code: 'br' },
    },
  ];

  const matchInState = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Igreja de São Francisco de Assis', categoria: 'Patrimônio', grupo: 'atracao' },
    'Minas Gerais',
    'estado',
  );
  assert.equal(matchInState?.place_id, 100);

  const rejectOtherState = pickBestNominatimIconCandidate(
    candidates,
    { nome: 'Igreja de São Francisco de Assis', categoria: 'Patrimônio', grupo: 'atracao' },
    'Bahia',
    'estado',
  );
  assert.equal(rejectOtherState, null);
});

test('prevents Safari module-script failure via static store imports, worker fallback, and assets rewrite exclusion', () => {
  const store = readFileSync('src/state/routeStore.ts', 'utf8');
  const vercel = readFileSync('vercel.json', 'utf8');
  const main = readFileSync('src/main.tsx', 'utf8');

  assert.doesNotMatch(store, /\bawait import\(/);
  assert.match(store, /calcularRotaOtima/);
  assert.match(vercel, /\(?!api\/\|assets\//);
  assert.match(main, /vite:preloadError/);
});

test('Limpar clears itinerary, destination, origin, dates, preferences, and mandatory places', () => {
  const store = readFileSync('src/state/routeStore.ts', 'utf8');
  const app = readFileSync('src/App.tsx', 'utf8');
  const reiniciarBlock = store.slice(store.indexOf('reiniciar: () => {'), store.indexOf('reiniciar: () => {') + 600);

  assert.match(reiniciarBlock, /cidade:\s*null/);
  assert.match(reiniciarBlock, /origem:\s*null/);
  assert.match(reiniciarBlock, /dataChegada:\s*''/);
  assert.match(reiniciarBlock, /dataPartida:\s*''/);
  assert.match(reiniciarBlock, /preferencia:\s*''/);
  assert.match(reiniciarBlock, /lugaresObrigatorios:\s*\[\]/);
  assert.match(app, /types="place,region"/);
  assert.match(app, /<DateRangePicker/);
});

test('state suggestions preserve bbox and MapCanvas frames state scope without street-level zoom', () => {
  const suggestion = mapOrsFeatureToSuggestion({
    bbox: [-73.801558, -9.818046, -56.097558, 2.246631],
    geometry: { coordinates: [-65.362877, -4.249313] },
    properties: {
      gid: 'whosonfirst:region:85681885',
      name: 'Amazonas',
      label: 'Amazonas, Brasil',
      layer: 'region',
      region: 'Amazonas',
      country: 'Brasil',
    },
  });
  assert.deepEqual(suggestion?.bbox, [-73.801558, -9.818046, -56.097558, 2.246631]);

  const mapCanvas = readFileSync('src/components/MapCanvas.tsx', 'utf8');
  assert.match(mapCanvas, /cidade\.escopo === 'estado'/);
  assert.match(mapCanvas, /map\.fitBounds\(/);
});

test('mergeRegionSuggestions places homonym state right below matching capital and deduplicates', () => {
  const primary = [
    { id: 'loc-rj-br', titulo: 'Rio de Janeiro', nome: 'Rio de Janeiro, Brasil', contexto: 'Brasil', tipoRaw: 'locality' },
    { id: 'loc-rj-co', titulo: 'Rio de Janeiro', nome: 'Rio de Janeiro, Colômbia', contexto: 'Risaralda, Colômbia', tipoRaw: 'locality' },
  ];
  const regions = [
    { id: 'reg-rj-br', titulo: 'Rio de Janeiro', nome: 'Rio de Janeiro, Brasil', contexto: 'Brasil', tipoRaw: 'region' },
  ];

  const merged = mergeRegionSuggestions(primary, regions, 7);
  assert.deepEqual(
    merged.map((s) => `${s.id}:${s.tipoRaw}`),
    ['loc-rj-br:locality', 'reg-rj-br:region', 'loc-rj-co:locality'],
  );

  // Deduplicates when region already present in primary
  const deduped = mergeRegionSuggestions([regions[0]], regions, 7);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'reg-rj-br');
});

test('otimizarDia keeps valid stops when a high-priority icon is closed or unreachable on that day', () => {
  const closedIcon = {
    id: 'closed-icon',
    nome: 'Museu Fechado',
    categoria: 'Museu',
    subtipo: 'museu',
    grupo: 'atracao',
    lat: -3.13,
    lng: -60.02,
    endereco: 'Manaus',
    tempoVisitaMin: 60,
    destaque: 25,
    iconePrincipal: true,
    openingHoursRaw: 'Mo 10:00-17:00',
    refeicao: 'nenhuma',
  };
  const openStop = {
    id: 'open-stop',
    nome: 'Palácio Aberto',
    categoria: 'Museu',
    subtipo: 'museu',
    grupo: 'atracao',
    lat: -3.14,
    lng: -60.02,
    endereco: 'Manaus',
    tempoVisitaMin: 60,
    destaque: 5,
    refeicao: 'nenhuma',
  };

  // 2027-10-08 é sexta-feira: closedIcon está fechado, mas openStop deve permanecer no dia
  const result = otimizarDia({
    pois: [closedIcon, openStop],
    inicioMin: 9 * 60 + 30,
    fimMin: 20 * 60 + 30,
    data: '2027-10-08',
    retornaOrigem: true,
    deslocamentoMin: () => 15,
  });
  assert.deepEqual(result.map((p) => p.id), ['open-stop']);
});

test('redistribuirParadasPorProximidade never drains days in state scope or below minParadasOrigem', () => {
  const mk = (id, lat, lng) => ({
    id, nome: id, categoria: 'Museu', subtipo: 'museu', grupo: 'atracao',
    lat, lng, endereco: '', tempoVisitaMin: 50, destaque: 10, refeicao: 'nenhuma',
  });
  const days = [
    { plan: { data: '2027-10-06' }, pois: [mk('a1', -3.13, -60.02), mk('a2', -3.131, -60.021)] },
    { plan: { data: '2027-10-07' }, pois: [mk('b1', -3.14, -60.02), mk('b2', -3.18, -60.02)] },
  ];

  const stateRes = redistribuirParadasPorProximidade(days, { minParadasOrigem: 2, escopo: 'estado' });
  assert.equal(stateRes[1].pois.length, 2);

  const cityRes = redistribuirParadasPorProximidade(days, { minParadasOrigem: 2, escopo: 'cidade' });
  assert.equal(cityRes[1].pois.length, 2);
});

test('intercity driving estimates are realistic and loadMatrixTravel never aliases out-of-pool POIs to origin', () => {
  // 74.2 km deve estimar ~1h30-1h50 (não 4h05 a velocidade urbana de 24 km/h)
  const highwayMin = estimarMinutosModal(74_200, 'carro');
  assert.ok(highwayMin >= 75 && highwayMin <= 130, `Expected 75-130 min for 74.2 km, got ${highwayMin}`);

  const store = readFileSync('src/state/routeStore.ts', 'utf8');
  assert.match(store, /found >= 0 \? found \+ 1 : -1/);
  assert.match(store, /if \(i < 0 \|\| j < 0\)/);
  assert.match(store, /revalidarComFallback/);
  assert.match(store, /selecionarCandidatosRecuperacao/);
});
