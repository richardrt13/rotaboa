export interface NominatimCandidate {
  place_id: number;
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  category?: string;
  class?: string;
  type?: string;
  address?: {
    city?: string;
    town?: string;
    municipality?: string;
    village?: string;
    suburb?: string;
    state?: string;
    region?: string;
    country_code?: string;
  };
  extratags?: {
    opening_hours?: string;
  };
}

const IGNORED_TYPES = new Set([
  'bus_stop',
  'bus_station',
  'subway_entrance',
  'platform',
  'halt',
  'tram_stop',
  'parking',
  'parking_space',
  'fuel',
  'atm',
  'bank',
  'bicycle_rental',
  'car_rental',
  'charging_station',
  'toilets',
  'bench',
  'waste_basket',
  'administrative',
  'suburb',
  'neighbourhood',
  'quarter',
  'residential',
  'service',
  'tertiary',
  'secondary',
  'primary',
]);

const GENERIC_TOKENS = new Set([
  'de', 'do', 'da', 'dos', 'das', 'the', 'of', 'la', 'el', 'le', 'les', 'in', 'at', 'e', 'y',
  'mercado', 'municipal', 'praia', 'beach', 'museu', 'museum', 'parque', 'park', 'mirante',
  'viewpoint', 'igreja', 'church', 'catedral', 'cathedral', 'praca', 'plaza', 'square',
  'restaurante', 'restaurant', 'cafe', 'bar', 'bairro', 'historico', 'centro', 'nacional',
]);

function norm(raw: string | undefined): string {
  return (raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function candidateMatchesCity(
  candidate: NominatimCandidate,
  cidade: string,
  escopo: 'cidade' | 'estado' = 'cidade',
): boolean {
  const target = norm(cidade);
  if (!target) return true;
  const addr = candidate.address;
  if (!addr) return true;
  if (escopo === 'estado') {
    const regionFields = [addr.state, addr.region, candidate.display_name]
      .map(norm)
      .filter(Boolean);
    if (regionFields.length === 0) return true;
    return regionFields.some((r) => r === target || r.includes(target) || target.includes(r));
  }
  const cityFields = [addr.city, addr.town, addr.municipality, addr.village]
    .map(norm)
    .filter(Boolean);
  if (cityFields.length === 0) return true;
  return cityFields.some((c) => c === target || c.includes(target) || target.includes(c));
}

const DISTRICT_TYPES = new Set(['suburb', 'neighbourhood', 'quarter']);
const DISTRICT_SEED_RE = /\b(bairro|distrito|district|quarter|neighborhood|neighbourhood|chinatown|market|alley|vila|centro historico|old town|soho|west|east)\b/;

export function candidateHasValidType(
  candidate: NominatimCandidate,
  categoria: string,
  grupo: 'atracao' | 'gastronomia',
  seedNome = '',
): boolean {
  const type = (candidate.type ?? '').toLowerCase();
  const category = (candidate.category ?? candidate.class ?? '').toLowerCase();
  const seedHint = norm(`${categoria} ${seedNome}`);
  const permiteBairro = grupo === 'atracao' && DISTRICT_SEED_RE.test(seedHint);
  if (IGNORED_TYPES.has(type) && !(permiteBairro && DISTRICT_TYPES.has(type))) return false;
  if (category === 'highway' || category === 'railway' || category === 'public_transport') return false;
  const catNorm = norm(categoria);
  if (/\bmercado\b|\bmarket\b/.test(catNorm) && type === 'supermarket') return false;
  if (grupo === 'atracao' && (type === 'supermarket' || type === 'convenience')) return false;
  return true;
}

export function candidateMatchesSeedName(
  candidate: NominatimCandidate,
  seedNome: string,
  cidade: string,
): boolean {
  const candName = norm(candidate.name || candidate.display_name?.split(',')[0]);
  const seedNorm = norm(seedNome);
  const cityNorm = norm(cidade);
  if (!candName || !seedNorm) return false;
  if (candName === seedNorm) return true;

  const cityTokens = new Set(cityNorm.split(' ').filter(Boolean));
  const seedDistinct = seedNorm
    .split(' ')
    .filter((t) => t.length >= 3 && !GENERIC_TOKENS.has(t) && !cityTokens.has(t));

  // Se o ícone tem termos distintivos além do nome da cidade (ex.: "cristo redentor", "colombo"),
  // pelo menos todos eles devem aparecer no nome do candidato.
  if (seedDistinct.length > 0) {
    return seedDistinct.every((t) => candName.includes(t));
  }

  // Caso contrário (ex.: "Mercado Municipal do Rio de Janeiro"), exige igualdade de núcleo
  // ou presença explícita do nome da cidade no próprio nome do local (evitando "de Duque de Caxias").
  if (cityNorm && candName.includes(cityNorm)) return true;
  return false;
}

export function pickBestNominatimIconCandidate(
  candidates: NominatimCandidate[],
  seed: { nome: string; categoria: string; grupo: 'atracao' | 'gastronomia' },
  cidade: string,
  escopo: 'cidade' | 'estado' = 'cidade',
): NominatimCandidate | null {
  for (const cand of candidates) {
    if (!candidateMatchesCity(cand, cidade, escopo)) continue;
    if (!candidateHasValidType(cand, seed.categoria, seed.grupo, seed.nome)) continue;
    if (!candidateMatchesSeedName(cand, seed.nome, cidade)) continue;
    return cand;
  }
  return null;
}
