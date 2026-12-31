export type OrsProfile = 'driving-car' | 'foot-walking' | 'cycling-regular';

/**
 * OpenRouteService Matrix v2 permite até 3.500 elementos por requisição (50x50 = 2.500).
 * Fonte: https://giscience.github.io/openrouteservice/api-reference/endpoints/matrix/
 */
export const ORS_MATRIX_MAX_POINTS = 50;

export interface OrsGeocodeFeature {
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
  };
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
