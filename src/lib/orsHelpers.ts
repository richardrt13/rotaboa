export type OrsProfile = 'driving-car' | 'foot-walking' | 'cycling-regular';

/**
 * OpenRouteService Matrix v2 permite até 3.500 elementos por requisição (50x50 = 2.500).
 * Fonte: https://giscience.github.io/openrouteservice/api-reference/endpoints/matrix/
 */
export const ORS_MATRIX_MAX_POINTS = 50;

export interface OrsGeocodeFeature {
  bbox?: [number, number, number, number];
  geometry?: { coordinates?: [number, number] };
  properties?: {
    id?: string;
    gid?: string;
    name?: string;
    label?: string;
    layer?: string;
    locality?: string;
    county?: string;
    region?: string;
    country?: string;
    country_a?: string;
    street?: string;
    housenumber?: string;
    neighbourhood?: string;
  };
}

export interface OrsRouteSegment {
  distance: number;
  duration: number;
  way_points?: [number, number];
}

export function orsProfile(meio: string): OrsProfile {
  switch (meio) {
    case 'pe':
      return 'foot-walking';
    case 'bicicleta':
      return 'cycling-regular';
    case 'carro':
    default:
      return 'driving-car';
  }
}

export function translateOrsLayer(layer: string | undefined): string {
  switch (layer) {
    case 'locality':
    case 'localadmin':
      return 'Cidade';
    case 'county':
      return 'Município';
    case 'region':
    case 'macroregion':
      return 'Estado';
    case 'neighbourhood':
    case 'borough':
      return 'Bairro';
    case 'address':
      return 'Endereço';
    case 'venue':
      return 'Ponto de interesse';
    case 'street':
      return 'Rua';
    case 'postalcode':
      return 'CEP';
    case 'country':
      return 'País';
    default:
      return 'Local';
  }
}

export function buildOrsLayersParam(types: string | undefined): string | undefined {
  if (!types?.trim()) return undefined;
  const raw = types.split(',').map((s) => s.trim()).filter(Boolean);
  const out = new Set<string>();
  for (const t of raw) {
    if (t === 'place') {
      out.add('locality');
      out.add('localadmin');
    } else if (t === 'poi') {
      out.add('venue');
    } else if (t === 'address') {
      out.add('address');
      out.add('street');
    } else if (t === 'neighborhood') {
      out.add('neighbourhood');
    } else if (t === 'district') {
      out.add('borough');
    } else if (t === 'region') {
      out.add('region');
    } else if (t === 'locality') {
      out.add('locality');
    }
  }
  return out.size > 0 ? Array.from(out).join(',') : undefined;
}

export function mapOrsFeatureToSuggestion(feature: OrsGeocodeFeature) {
  const coords = feature.geometry?.coordinates;
  const props = feature.properties ?? {};
  if (!coords || coords.length < 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) {
    return null;
  }
  const titulo = props.name?.trim() || props.label?.split(',')[0]?.trim() || '';
  if (!titulo) return null;
  const nome = props.label?.trim() || titulo;
  const contextoPartes = [
    props.neighbourhood,
    props.locality !== titulo ? props.locality : undefined,
    props.region !== titulo ? props.region : undefined,
    props.country !== titulo ? props.country : undefined,
  ].filter((p): p is string => Boolean(p?.trim()));
  const contexto = Array.from(new Set(contextoPartes)).join(', ');
  const cidade =
    props.layer === 'locality' || props.layer === 'localadmin'
      ? titulo
      : props.locality?.trim() || props.county?.trim() || '';
  const tipoRaw = props.layer || 'venue';

  // ORS/Pelias retorna country_a em ISO alpha-3 (ex.: BRA, ESP).
  // Mantemos pais undefined quando nao for alpha-2 para que /api/pois resolva via Nominatim /reverse.
  const countryAlpha2 =
    props.country_a && /^[A-Za-z]{2}$/.test(props.country_a.trim())
      ? props.country_a.trim().toUpperCase()
      : undefined;

  const bbox =
    Array.isArray(feature.bbox) &&
    feature.bbox.length === 4 &&
    feature.bbox.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    feature.bbox[2] > feature.bbox[0] &&
    feature.bbox[3] > feature.bbox[1]
      ? ([feature.bbox[0], feature.bbox[1], feature.bbox[2], feature.bbox[3]] as [
          number,
          number,
          number,
          number,
        ])
      : undefined;

  return {
    id: props.gid || props.id || `${coords[0]},${coords[1]}`,
    titulo,
    nome,
    contexto,
    cidade,
    coordenadas: [coords[0], coords[1]] as [number, number],
    tipo: translateOrsLayer(tipoRaw),
    tipoRaw,
    pais: countryAlpha2,
    estado: props.region?.trim() || undefined,
    ...(bbox ? { bbox } : {}),
  };
}

function normalizePlaceKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Mescla sugestões de estados/regiões (`layers=region`) com a busca principal
 * (`locality,localadmin,region`), garantindo que estados homônimos à capital
 * (ex.: Rio de Janeiro, São Paulo, Québec, New York) apareçam logo abaixo da
 * cidade correspondente em vez de ficarem fora do corte por `confidence` menor.
 */
export function mergeRegionSuggestions<
  T extends { id: string; titulo: string; nome: string; contexto: string; tipoRaw: string },
>(primary: T[], regionResults: T[], maxTotal = 7): T[] {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const dedupeKey = (item: T) =>
    `${normalizePlaceKey(item.titulo)}|${item.tipoRaw}|${normalizePlaceKey(item.contexto)}`;

  const out: T[] = [];
  for (const item of primary) {
    const key = dedupeKey(item);
    if (seenIds.has(item.id) || seenKeys.has(key)) continue;
    seenIds.add(item.id);
    seenKeys.add(key);
    out.push(item);
  }

  for (const region of regionResults) {
    if (region.tipoRaw !== 'region' && region.tipoRaw !== 'macroregion') continue;
    const key = dedupeKey(region);
    if (seenIds.has(region.id) || seenKeys.has(key)) continue;
    seenIds.add(region.id);
    seenKeys.add(key);

    const regionTitle = normalizePlaceKey(region.titulo);
    const regionCtx = normalizePlaceKey(region.contexto);

    // Procura cidade/localidade com mesmo nome e mesmo país/contexto para posicionar logo abaixo dela
    let insertAt = out.findIndex((item) => {
      if (item.tipoRaw === 'region' || item.tipoRaw === 'macroregion') return false;
      if (normalizePlaceKey(item.titulo) !== regionTitle) return false;
      const itemCtx = normalizePlaceKey(item.contexto);
      if (!regionCtx || !itemCtx) return true;
      return itemCtx === regionCtx || itemCtx.endsWith(regionCtx) || regionCtx.endsWith(itemCtx);
    });

    if (insertAt >= 0) {
      out.splice(insertAt + 1, 0, region);
    } else {
      // Sem cidade homônima correspondente: posiciona após o primeiro resultado ou no início
      const fallbackIdx = out.length > 0 ? Math.min(1, out.length) : 0;
      out.splice(fallbackIdx, 0, region);
    }
  }

  return out.slice(0, maxTotal);
}

export function extractOrsLegCoordinates(
  allCoords: Array<[number, number]>,
  segments: OrsRouteSegment[],
  waypoints: Array<[number, number]>,
): Array<Array<[number, number]>> {
  return segments.map((seg, idx) => {
    const wp = seg.way_points;
    if (
      Array.isArray(wp) &&
      wp.length === 2 &&
      Number.isInteger(wp[0]) &&
      Number.isInteger(wp[1]) &&
      wp[0] >= 0 &&
      wp[1] >= wp[0] &&
      wp[1] < allCoords.length
    ) {
      const slice = allCoords.slice(wp[0], wp[1] + 1);
      if (slice.length >= 2) return slice;
    }
    const a = waypoints[idx];
    const b = waypoints[idx + 1];
    return a && b ? [a, b] : [];
  });
}

export function validateOrsMatrixDurations(
  durations: unknown,
  expectedLength: number,
): Array<Array<number | null>> | null {
  if (!Array.isArray(durations) || durations.length !== expectedLength) return null;
  for (const row of durations) {
    if (!Array.isArray(row) || row.length !== expectedLength) return null;
  }
  return durations as Array<Array<number | null>>;
}
