export interface IconicSeedForMatch {
  nome: string;
  categoria: string;
  grupo: 'atracao' | 'gastronomia';
}

export interface OverpassElementForMatch {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface IconicOverpassMatch {
  lat: number;
  lng: number;
  display_name: string;
  type: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  endereco?: string;
}

const FOOD_AMENITIES = new Set(['restaurant', 'cafe', 'bakery', 'bar', 'pub', 'ice_cream']);
const TOURISM_TYPES = new Set(['attraction', 'museum', 'viewpoint', 'gallery', 'aquarium', 'zoo', 'theme_park']);
const HISTORIC_TYPES = new Set(['monument', 'memorial', 'castle', 'ruins', 'fort']);
const CULTURE_AMENITIES = new Set(['library', 'theatre', 'arts_centre', 'music_venue', 'place_of_worship']);
const SPORT_LEISURE = new Set(['stadium', 'sports_centre', 'arena']);

function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function typeCompatible(seed: IconicSeedForMatch, tags: Record<string, string>): boolean {
  const categoria = normalizeName(`${seed.categoria} ${seed.nome}`);
  if (/\bpraia\b|\bbeach\b/.test(categoria)) return tags.natural === 'beach';
  if (/\brestaurante\b|\brestaurant\b/.test(categoria) || seed.grupo === 'gastronomia') {
    return FOOD_AMENITIES.has(tags.amenity ?? '');
  }
  if (/\bbiblioteca\b|\blibrary\b/.test(categoria)) {
    return tags.amenity === 'library' || TOURISM_TYPES.has(tags.tourism ?? '');
  }
  if (/\bestadio\b|\bstadium\b|\barena\b/.test(categoria)) {
    return SPORT_LEISURE.has(tags.leisure ?? '') || tags.building === 'stadium' || TOURISM_TYPES.has(tags.tourism ?? '');
  }
  if (/\bmuseu\b|\bmuseum\b/.test(categoria)) return tags.tourism === 'museum';

  return (
    TOURISM_TYPES.has(tags.tourism ?? '') ||
    HISTORIC_TYPES.has(tags.historic ?? '') ||
    CULTURE_AMENITIES.has(tags.amenity ?? '') ||
    SPORT_LEISURE.has(tags.leisure ?? '') ||
    tags.building === 'stadium' ||
    tags.leisure === 'park' ||
    tags.leisure === 'garden' ||
    tags.natural === 'beach' ||
    FOOD_AMENITIES.has(tags.amenity ?? '') ||
    tags.amenity === 'marketplace'
  );
}

export function matchIconWithOverpass(
  seed: IconicSeedForMatch,
  elements: OverpassElementForMatch[],
  centerLat: number,
  centerLng: number,
): IconicOverpassMatch | null {
  const seedNorm = normalizeName(seed.nome);
  if (!seedNorm) return null;

  const matches = elements.flatMap((el) => {
    const tags = el.tags ?? {};
    const names = [tags.name, tags['name:pt'], tags.official_name, ...(tags.alt_name ?? '').split(';')]
      .filter((name): name is string => Boolean(name?.trim()));
    if (!names.some((name) => normalizeName(name) === seedNorm) || !typeCompatible(seed, tags)) return [];
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') return [];
    return [{ el, lat, lng, hasWikidata: Boolean(tags.wikidata), dist: haversineM(centerLat, centerLng, lat, lng) }];
  });

  matches.sort((a, b) => Number(b.hasWikidata) - Number(a.hasWikidata) || a.dist - b.dist);
  const best = matches[0];
  if (!best) return null;
  const tags = best.el.tags ?? {};
  const street = tags['addr:street'];
  const number = tags['addr:housenumber'];
  const suburb = tags['addr:suburb'] || tags['addr:neighbourhood'];
  const endereco = street && number ? `${street}, ${number}` : street || suburb || '';
  const paisRaw = tags['addr:country']?.trim().toUpperCase();
  const pais = paisRaw && /^[A-Z]{2}$/.test(paisRaw) ? paisRaw : undefined;
  return {
    lat: best.lat,
    lng: best.lng,
    display_name: tags.name ?? tags['name:pt'] ?? tags.official_name ?? seed.nome,
    type: tags.type ?? tags.tourism ?? tags.natural ?? tags.amenity ?? tags.leisure ?? 'osm_match',
    openingHoursRaw: tags.opening_hours?.trim() || undefined,
    pais,
    estado: tags['addr:state']?.trim() || undefined,
    endereco,
  };
}
