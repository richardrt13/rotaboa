import { ipRateLimit, clientIp } from './_lib/ipRateLimit.js';

interface VercelLikeReq {
  query: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeRes {
  status: (code: number) => VercelLikeRes;
  json: (body: unknown) => unknown;
}

function getParam(req: VercelLikeReq, key: string): string | undefined {
  const val = req.query?.[key];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface PoiResult {
  id: string;
  nome: string;
  categoria: string;
  subtipo: string;
  grupo: 'atracao' | 'gastronomia';
  lat: number;
  lng: number;
  endereco: string;
  tempoVisitaMin: number;
  abre?: string;
  fecha?: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  fonte: 'osm' | 'mapbox';
  destaque: number;
  potencialJoia?: boolean;
  iconePrincipal?: boolean;
}

interface IconicSeed {
  nome: string;
  categoria: string;
  grupo: 'atracao' | 'gastronomia';
  tempoVisitaMin: number;
  cidadeLocal?: string;
}

const OVERPASS_ENDPOINTS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

import { evalOpeningHoursForDay } from '../src/lib/openingHours.js';
import { matchIconWithOverpass } from '../src/lib/iconicOverpassMatch.js';
import { buildOsmAddress, mergeOverpassTagsIntoIcon, normalizeCountryCode } from '../src/lib/poiIconMerge.js';
import {
  ICON_MAX_DISTANCE_M,
  shouldRecenterOverpass,
} from '../src/lib/poiCentroid.js';
import {
  pickBestNominatimIconCandidate,
  type NominatimCandidate,
} from '../src/lib/nominatimIconMatch.js';
import { calcularBonusPreferencia } from '../src/lib/preferenceScoring.js';
import { classificarBucketAtracao, selecionarPoolBalanceado } from '../src/lib/poiSelection.js';

const ICONIC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    locais: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nome: { type: 'STRING' },
          categoria: { type: 'STRING' },
          grupo: { type: 'STRING' },
          tempoVisitaMin: { type: 'INTEGER' },
          cidadeLocal: { type: 'STRING' },
        },
        required: ['nome', 'categoria', 'grupo', 'tempoVisitaMin'],
      },
    },
  },
  required: ['locais'],
};

const STATE_MAX_DISTANCE_M = 850_000;

const NOISE_NAME_RE =
  /\b(secretaria|minist[eé]rio|prefeitura|tribunal|business center|edif[ií]cio comercial|condom[ií]nio|estacionamento|hospital|cl[ií]nica|farm[aá]cia|supermercado|lot[eé]rica|cart[oó]rio|banco\b|ag[eê]ncia|f[oó]rum|delegacia|ghost bike|subway|mcdonald|burger king|habib's|starbucks|tim hortons)\b/i;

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

function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Avalia opening_hours para uma data de referência (hoje) usando país/região
 * reais do local ou destino. A avaliação exata por dia do roteiro ocorre
 * em /api/curate e no routeWorker via evalOpeningHoursForDay.
 */
function evalHoursReference(
  raw: string | undefined,
  pais?: string,
  estado?: string,
  dateISO?: string,
): { abre?: string; fecha?: string } {
  if (!raw?.trim()) return {};
  const ref = dateISO ?? new Date().toISOString().slice(0, 10);
  const avaliado = evalOpeningHoursForDay(raw, ref, pais ?? '', estado ?? '');
  return avaliado.estado === 'aberto' ? avaliado.intervalos[0] ?? {} : {};
}

function categorize(tags: Record<string, string>): {
  categoria: string;
  subtipo: string;
  grupo: 'atracao' | 'gastronomia';
  tempoVisitaMin: number;
} {
  if (tags.natural === 'beach') {
    return { categoria: 'Praia', subtipo: 'praia', grupo: 'atracao', tempoVisitaMin: 70 };
  }

  const amenity = tags.amenity ?? '';
  if (['restaurant', 'cafe', 'bakery', 'bar', 'pub', 'ice_cream'].includes(amenity)) {
    switch (amenity) {
      case 'restaurant':
        return {
          categoria: 'Restaurante',
          subtipo: tags.cuisine?.split(';')[0] || 'restaurante',
          grupo: 'gastronomia',
          tempoVisitaMin: 60,
        };
      case 'cafe':
        return { categoria: 'Café', subtipo: 'cafe', grupo: 'gastronomia', tempoVisitaMin: 30 };
      case 'bakery':
        return { categoria: 'Padaria', subtipo: 'padaria', grupo: 'gastronomia', tempoVisitaMin: 25 };
      case 'bar':
      case 'pub':
        return { categoria: 'Bar', subtipo: amenity, grupo: 'gastronomia', tempoVisitaMin: 50 };
      case 'ice_cream':
        return { categoria: 'Sorveteria', subtipo: 'sorveteria', grupo: 'gastronomia', tempoVisitaMin: 20 };
    }
  }

  if (amenity === 'marketplace') {
    return { categoria: 'Mercado', subtipo: 'mercado', grupo: 'atracao', tempoVisitaMin: 50 };
  }
  if (amenity === 'library') {
    return { categoria: 'Biblioteca', subtipo: 'biblioteca', grupo: 'atracao', tempoVisitaMin: 45 };
  }
  if (amenity === 'theatre' || amenity === 'arts_centre' || amenity === 'music_venue') {
    return { categoria: 'Teatro e Cultura', subtipo: amenity, grupo: 'atracao', tempoVisitaMin: 60 };
  }
  if (amenity === 'place_of_worship') {
    return { categoria: 'Patrimônio', subtipo: 'igreja', grupo: 'atracao', tempoVisitaMin: 35 };
  }

  const tourism = tags.tourism ?? '';
  const historic = tags.historic ?? '';
  if (tags.leisure === 'stadium' || tags.building === 'stadium') {
    return { categoria: 'Estádio / Arena', subtipo: 'estadio', grupo: 'atracao', tempoVisitaMin: 70 };
  }
  if (tourism === 'museum') return { categoria: 'Museu', subtipo: 'museu', grupo: 'atracao', tempoVisitaMin: 65 };
  if (tourism === 'gallery') return { categoria: 'Galeria', subtipo: 'galeria', grupo: 'atracao', tempoVisitaMin: 45 };
  if (tourism === 'viewpoint') return { categoria: 'Mirante', subtipo: 'mirante', grupo: 'atracao', tempoVisitaMin: 30 };
  if (tourism === 'aquarium' || tourism === 'zoo' || tourism === 'theme_park') {
    return {
      categoria: tourism === 'zoo' ? 'Zoológico' : tourism === 'theme_park' ? 'Parque temático' : 'Aquário',
      subtipo: tourism,
      grupo: 'atracao',
      tempoVisitaMin: 75,
    };
  }
  if (tags.leisure === 'park') {
    return { categoria: 'Parque', subtipo: 'parque', grupo: 'atracao', tempoVisitaMin: 50 };
  }
  if (tags.leisure === 'garden') {
    return { categoria: 'Jardim', subtipo: 'jardim', grupo: 'atracao', tempoVisitaMin: 45 };
  }
  if (tourism === 'attraction') return { categoria: 'Atração', subtipo: 'atracao', grupo: 'atracao', tempoVisitaMin: 45 };
  if (historic === 'monument' || historic === 'memorial') {
    return { categoria: 'Monumento', subtipo: historic, grupo: 'atracao', tempoVisitaMin: 25 };
  }
  if (historic === 'castle' || historic === 'ruins' || historic === 'fort') {
    return { categoria: 'Patrimônio', subtipo: historic, grupo: 'atracao', tempoVisitaMin: 50 };
  }
  return { categoria: 'Ponto turístico', subtipo: 'turismo', grupo: 'atracao', tempoVisitaMin: 35 };
}

const ATR_OUT_LIMIT = 900;
const FOOD_OUT_LIMIT = 450;
const FOOD_AMENITIES = new Set(['restaurant', 'cafe', 'bakery', 'bar', 'pub', 'ice_cream']);

function buildOverpassQuery(lat: number, lng: number, radiusM: number): string {
  const foodRadius = Math.min(8500, Math.round(radiusM * 0.78));
  // Dois conjuntos com limite próprio. Um único `out` ordena por id e corta
  // o resto: nós de comida enchiam a cota antes das vias (museus em área).
  // https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL
  return `
    [out:json][timeout:25];
    (
      nwr["tourism"~"^(attraction|museum|viewpoint|gallery|aquarium|zoo|theme_park)$"]["name"](around:${radiusM},${lat},${lng});
      nwr["historic"~"^(monument|memorial|castle|ruins|fort)$"]["name"](around:${radiusM},${lat},${lng});
      nwr["amenity"="marketplace"]["name"](around:${radiusM},${lat},${lng});
      nwr["amenity"="library"]["name"]["wikipedia"](around:${radiusM},${lat},${lng});
      nwr["amenity"="library"]["name"]["wikidata"](around:${radiusM},${lat},${lng});
      nwr["amenity"="library"]["name"]["website"](around:${radiusM},${lat},${lng});
      nwr["leisure"="stadium"]["name"](around:${radiusM},${lat},${lng});
      nwr["building"="stadium"]["name"](around:${radiusM},${lat},${lng});
      nwr["amenity"~"^(theatre|arts_centre|music_venue)$"]["name"]["wikipedia"](around:${radiusM},${lat},${lng});
      nwr["amenity"~"^(theatre|arts_centre|music_venue)$"]["name"]["wikidata"](around:${radiusM},${lat},${lng});
      nwr["amenity"="place_of_worship"]["name"]["wikipedia"](around:${radiusM},${lat},${lng});
      nwr["amenity"="place_of_worship"]["name"]["wikidata"](around:${radiusM},${lat},${lng});
      nwr["leisure"="park"]["name"]["wikipedia"](around:${radiusM},${lat},${lng});
      nwr["leisure"="park"]["name"]["wikidata"](around:${radiusM},${lat},${lng});
      nwr["leisure"="park"]["name"]["website"](around:${radiusM},${lat},${lng});
      nwr["leisure"="garden"]["name"]["wikipedia"](around:${radiusM},${lat},${lng});
      nwr["leisure"="garden"]["name"]["wikidata"](around:${radiusM},${lat},${lng});
      nwr["natural"="beach"]["name"](around:${radiusM},${lat},${lng});
    )->.atr;
    (
      nwr["amenity"~"^(restaurant|cafe|bakery|bar|pub|ice_cream)$"]["name"](around:${foodRadius},${lat},${lng});
    )->.food;
    .atr out center ${ATR_OUT_LIMIT};
    .food out center ${FOOD_OUT_LIMIT};
  `.trim();
}

function logOverpassLimits(elements: OverpassElement[]): void {
  let atr = 0;
  let food = 0;
  for (const el of elements) {
    const amenity = el.tags?.amenity ?? '';
    if (FOOD_AMENITIES.has(amenity)) food += 1;
    else atr += 1;
  }
  if (atr >= ATR_OUT_LIMIT) {
    console.warn(`[pois] limite Overpass de atrações atingido (${ATR_OUT_LIMIT})`);
  }
  if (food >= FOOD_OUT_LIMIT) {
    console.warn(`[pois] limite Overpass de comida atingido (${FOOD_OUT_LIMIT})`);
  }
}

async function fetchOverpass(query: string, timeoutMs = 12000, deadlineMs?: number): Promise<OverpassElement[]> {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const remaining = deadlineMs ? deadlineMs - Date.now() : timeoutMs;
    if (remaining < 3500) break;
    const perTryTimeout = Math.min(timeoutMs, remaining - 500);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), perTryTimeout);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'RotaBoa/1.0 (+https://rotaboa.app)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) continue;
      const data = (await response.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(data.elements) && data.elements.length > 0) {
        return data.elements;
      }
    } catch {
      continue;
    }
  }
  return [];
}

async function fetchIconicSeeds(
  cidade: string,
  dias: number,
  preferencia?: string,
  mes?: string,
  escopo: 'cidade' | 'estado' = 'cidade',
): Promise<IconicSeed[]> {
  const key = process.env.GEMINI_API_KEY || process.env.VITE_GOOGLE_GEMINI;
  if (!key || !cidade) return [];

  const targetCount = escopo === 'estado'
    ? (dias >= 6 ? 24 : dias >= 3 ? 20 : 14)
    : (dias >= 6 ? 26 : dias >= 3 ? 20 : 14);
  const prefLine = preferencia?.trim()
    ? `\n- Considere fortemente estas preferências do viajante: "${preferencia.trim()}".`
    : '';
  const mesLine = mes?.trim()
    ? `\n- A viagem acontece em ${mes.trim()}: inclua atrações que fazem sentido nessa época do ano.`
    : '';

  const prompt = escopo === 'estado'
    ? `Liste os ${targetCount} pontos turísticos, cidades históricas, parques naturais, praias, museus, bibliotecas, estádios/arenas e clássicos gastronômicos mais icônicos espalhados pelo ESTADO/PROVÍNCIA de ${cidade} (roteiro estadual / road trip):
- Distribua os pontos pelos 3 a 6 principais polos turísticos de ${cidade} (agrupando 3 a 5 atrações + 1 restaurante típico por polo, para formar dias coerentes em cada cidade/região do estado)
- Inclua parques naturais/mirantes, centros históricos, museus/bibliotecas emblemáticos, arenas/cultura e 3 a 5 clássicos gastronômicos regionais${prefLine}${mesLine}

Use o nome oficial local exatamente como aparece no OpenStreetMap. Não repita lugares nem invente nomes.
Para cada item informe:
- "nome": nome oficial local do ponto turístico ou restaurante
- "cidadeLocal": nome da cidade específica dentro de ${cidade} onde esse ponto fica
- "categoria": ex: Parque, Mirante, Museu, Biblioteca, Estádio / Arena, Patrimônio, Praia, Bairro histórico, Restaurante, Café
- "grupo": exatamente "atracao" ou "gastronomia"
- "tempoVisitaMin": duração realista (30 a 150)`
    : `Liste os ${targetCount} pontos turísticos, culturais, esportivos e experiências mais icônicos e memoráveis de ${cidade}, garantindo DIVERSIDADE real de categorias:
- Grandes marcos/torres/museus principais
- Parques icônicos e melhores mirantes de skyline/pôr do sol (ex.: em Toronto, "Riverdale Park East", "High Park", "Toronto Islands")
- Bibliotecas arquitetônicas, livrarias históricas ou centros culturais famosos (ex.: "Toronto Reference Library", "Thomas Fisher Rare Book Library")
- Bairros históricos/culturais e mercados famosos (ex.: "Distillery District", "Kensington Market", "St. Lawrence Market")
- Estádios, arenas e museus esportivos emblemáticos da cidade (ex.: "Scotiabank Arena", "Rogers Centre", "Hockey Hall of Fame", "Maracanã", "Santiago Bernabéu")
- 3 a 5 clássicos gastronômicos locais (restaurantes, cafés ou mercados gastronômicos reais)${prefLine}${mesLine}

Use o nome oficial local exatamente como aparece nos mapas (OpenStreetMap). Não repita lugares nem invente nomes.
Para cada item informe:
- "nome": nome oficial local
- "categoria": ex: Torre, Ilha, Museu, Biblioteca, Estádio / Arena, Teatro, Mercado, Parque, Mirante, Bairro histórico, Restaurante, Café
- "grupo": exatamente "atracao" ou "gastronomia"
- "tempoVisitaMin": duração realista (25 a 150)`;

  for (const model of FAST_MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            responseMimeType: 'application/json',
            responseSchema: ICONIC_SCHEMA,
          },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const rawText = [...parts].reverse().find((p) => !p.thought && typeof p.text === 'string')?.text;
      if (!rawText) continue;
      const parsed = JSON.parse(rawText) as { locais?: IconicSeed[] };
      const list = (parsed.locais ?? []).filter((l) => l?.nome && l.nome.trim().length >= 2);
      if (list.length > 0) return list.slice(0, targetCount);
    } catch {
      clearTimeout(timer);
    }
  }
  return [];
}

import { nominatimCacheGet, nominatimCacheSet, nominatimRateLimited } from './_lib/nominatimCache.js';

async function resolveDestinationRegion(
  lat: number,
  lng: number,
  paramPais?: string,
  paramEstado?: string,
): Promise<{ pais?: string; estado?: string }> {
  const paisParam = normalizeCountryCode(paramPais);
  const estadoParam = paramEstado?.trim() || undefined;
  if (paisParam) return { pais: paisParam, estado: estadoParam };

  const cacheKey = `reverse-v1|${lat.toFixed(2)}|${lng.toFixed(2)}`;
  const cached = nominatimCacheGet(cacheKey);
  if (cached?.pais) {
    return { pais: normalizeCountryCode(cached.pais), estado: cached.estado || estadoParam };
  }

  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: 'jsonv2',
    addressdetails: '1',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await nominatimRateLimited(async () => {
      return fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
        headers: {
          'User-Agent': 'RotaBoa/1.0 (+https://rotaboa-rust.vercel.app)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    });
    clearTimeout(timer);
    if (!resp.ok) return { pais: undefined, estado: estadoParam };
    const data = (await resp.json()) as {
      display_name?: string;
      type?: string;
      address?: { country_code?: string; state?: string; region?: string };
    };
    const pais = normalizeCountryCode(data.address?.country_code);
    const estado = data.address?.state?.trim() || data.address?.region?.trim() || estadoParam;
    if (pais) {
      nominatimCacheSet(cacheKey, {
        lat,
        lon: lng,
        display_name: data.display_name ?? '',
        type: data.type ?? 'reverse',
        pais,
        estado,
      });
    }
    return { pais, estado };
  } catch {
    clearTimeout(timer);
    return { pais: undefined, estado: estadoParam };
  }
}

async function geocodeNominatim(
  seed: IconicSeed,
  cidade: string,
  centerLat: number,
  centerLng: number,
  destinoPais?: string,
  destinoEstado?: string,
  escopo: 'cidade' | 'estado' = 'cidade',
): Promise<PoiResult | null> {
  const maxDistM = escopo === 'estado' ? STATE_MAX_DISTANCE_M : ICON_MAX_DISTANCE_M;
  const localQuery =
    escopo === 'estado' && seed.cidadeLocal?.trim()
      ? `${seed.nome}, ${seed.cidadeLocal.trim()}, ${cidade}`
      : `${seed.nome}, ${cidade}`;
  const cacheKey = `v5|${escopo}|${normalizeName(seed.nome)}|${normalizeName(seed.cidadeLocal ?? '')}|${normalizeName(cidade)}`;
  const cached = nominatimCacheGet(cacheKey);
  if (cached) {
    const lat = cached.lat;
    const lng = cached.lon;
    if (haversineM(centerLat, centerLng, lat, lng) > maxDistM) return null;
    const addrParts = (cached.display_name ?? '').split(',').map((s) => s.trim()).slice(1, 3).join(', ');
    const grupo: 'atracao' | 'gastronomia' = seed.grupo === 'gastronomia' ? 'gastronomia' : 'atracao';
    const pais = normalizeCountryCode(cached.pais) ?? destinoPais;
    const estado = cached.estado?.trim() || destinoEstado || '';
    const openingHoursRaw = cached.openingHoursRaw?.trim() || undefined;
    const { abre, fecha } = evalHoursReference(openingHoursRaw, pais, estado);
    return {
      id: `icon-${cached.lat}-${cached.lon}`,
      nome: seed.nome.trim(),
      categoria: seed.categoria.trim() || (grupo === 'gastronomia' ? 'Restaurante' : 'Atração'),
      subtipo: cached.type || 'icone',
      grupo,
      lat,
      lng,
      endereco: seed.cidadeLocal?.trim() && !addrParts.toLowerCase().includes(seed.cidadeLocal.trim().toLowerCase())
        ? `${addrParts ? `${addrParts}, ` : ''}${seed.cidadeLocal.trim()}`
        : addrParts,
      tempoVisitaMin: Math.min(180, Math.max(25, Math.round(seed.tempoVisitaMin || 55))),
      abre,
      fecha,
      openingHoursRaw,
      pais,
      estado,
      fonte: 'osm',
      destaque: 25,
      potencialJoia: false,
      iconePrincipal: true,
    };
  }

  const params = new URLSearchParams({
    q: localQuery,
    format: 'jsonv2',
    limit: '5',
    addressdetails: '1',
    extratags: '1',
  });
  if (escopo === 'cidade') {
    const latDelta = 0.55; // ~61km (cobre metrópoles com centroide afastado)
    const lngDelta = 0.65;
    const viewbox = [
      (centerLng - lngDelta).toFixed(4),
      (centerLat + latDelta).toFixed(4),
      (centerLng + lngDelta).toFixed(4),
      (centerLat - latDelta).toFixed(4),
    ].join(',');
    params.set('viewbox', viewbox);
    params.set('bounded', '1');
  } else if (destinoPais) {
    params.set('countrycodes', destinoPais.toLowerCase());
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await nominatimRateLimited(async () => {
      return fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
        headers: {
          'User-Agent': 'RotaBoa/1.0 (+https://rotaboa-rust.vercel.app)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const arr = (await resp.json()) as NominatimCandidate[];
    const item = pickBestNominatimIconCandidate(
      Array.isArray(arr) ? arr : [],
      seed,
      cidade,
      escopo,
    );
    if (!item) return null;
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (haversineM(centerLat, centerLng, lat, lng) > maxDistM) return null;

    const openingHoursRaw = item.extratags?.opening_hours?.trim() || undefined;
    const pais = normalizeCountryCode(item.address?.country_code) ?? destinoPais;
    const estado = item.address?.state?.trim() || item.address?.region?.trim() || destinoEstado || '';

    nominatimCacheSet(cacheKey, {
      lat,
      lon: lng,
      display_name: item.display_name ?? '',
      type: item.type ?? '',
      openingHoursRaw,
      pais,
      estado,
    });

    const addrParts = (item.display_name ?? '').split(',').map((s) => s.trim()).slice(1, 3).join(', ');
    const grupo: 'atracao' | 'gastronomia' = seed.grupo === 'gastronomia' ? 'gastronomia' : 'atracao';
    const { abre, fecha } = evalHoursReference(openingHoursRaw, pais, estado);

    return {
      id: `icon-${item.place_id}`,
      nome: seed.nome.trim(),
      categoria: seed.categoria.trim() || (grupo === 'gastronomia' ? 'Restaurante' : 'Atração'),
      subtipo: item.type || 'icone',
      grupo,
      lat,
      lng,
      endereco: seed.cidadeLocal?.trim() && !addrParts.toLowerCase().includes(seed.cidadeLocal.trim().toLowerCase())
        ? `${addrParts ? `${addrParts}, ` : ''}${seed.cidadeLocal.trim()}`
        : addrParts,
      tempoVisitaMin: Math.min(180, Math.max(25, Math.round(seed.tempoVisitaMin || 55))),
      abre,
      fecha,
      openingHoursRaw,
      pais,
      estado,
      fonte: 'osm',
      destaque: 25,
      potencialJoia: false,
      iconePrincipal: true,
    };
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function resolveIconicPois(
  cidade: string,
  centerLat: number,
  centerLng: number,
  seeds: IconicSeed[],
  elements: OverpassElement[],
  destinoPais?: string,
  destinoEstado?: string,
  geocodeDeadlineMs?: number,
  escopo: 'cidade' | 'estado' = 'cidade',
): Promise<PoiResult[]> {
  if (seeds.length === 0) return [];

  const results: PoiResult[] = [];
  const notFound: string[] = [];
  const MAX_UNCACHED_NOMINATIM = escopo === 'estado' ? 16 : 10;
  let uncachedCalls = 0;

  // 1) Primeiro tenta casar todos com o Overpass pelo nome ou pelo cache do Nominatim (0 ms de rede)
  const pendingNominatim: IconicSeed[] = [];

  for (const seed of seeds) {
    const match = escopo === 'cidade' ? matchIconWithOverpass(seed, elements, centerLat, centerLng) : null;
    if (match) {
      const lat = match.lat;
      const lng = match.lng;
      if (haversineM(centerLat, centerLng, lat, lng) <= ICON_MAX_DISTANCE_M) {
        const grupo: 'atracao' | 'gastronomia' = seed.grupo === 'gastronomia' ? 'gastronomia' : 'atracao';
        const pais = normalizeCountryCode(match.pais) ?? destinoPais;
        const estado = match.estado?.trim() || destinoEstado || '';
        const openingHoursRaw = match.openingHoursRaw?.trim() || undefined;
        const { abre, fecha } = evalHoursReference(openingHoursRaw, pais, estado);
        results.push({
          id: `icon-osm-${normalizeName(seed.nome)}`,
          nome: seed.nome.trim(),
          categoria: seed.categoria.trim() || (grupo === 'gastronomia' ? 'Restaurante' : 'Atração'),
          subtipo: match.type || 'icone',
          grupo,
          lat,
          lng,
          endereco: match.endereco ?? '',
          tempoVisitaMin: Math.min(180, Math.max(25, Math.round(seed.tempoVisitaMin || 55))),
          abre,
          fecha,
          openingHoursRaw,
          pais,
          estado,
          fonte: 'osm',
          destaque: 25,
          potencialJoia: false,
          iconePrincipal: true,
        });
        continue;
      }
    }

    const cacheKey = `v5|${escopo}|${normalizeName(seed.nome)}|${normalizeName(seed.cidadeLocal ?? '')}|${normalizeName(cidade)}`;
    if (nominatimCacheGet(cacheKey)) {
      const geo = await geocodeNominatim(seed, cidade, centerLat, centerLng, destinoPais, destinoEstado, escopo);
      if (geo) results.push(geo);
      else notFound.push(seed.nome);
      continue;
    }

    pendingNominatim.push(seed);
  }

  // 2) Geocodifica via Nominatim apenas os que faltarem, respeitando orçamento de tempo para nunca dar 504 na Vercel
  for (const seed of pendingNominatim) {
    if (uncachedCalls >= MAX_UNCACHED_NOMINATIM) {
      notFound.push(seed.nome);
      continue;
    }
    if (geocodeDeadlineMs && Date.now() >= geocodeDeadlineMs) {
      notFound.push(seed.nome);
      continue;
    }
    uncachedCalls += 1;
    const geo = await geocodeNominatim(seed, cidade, centerLat, centerLng, destinoPais, destinoEstado, escopo);
    if (geo) {
      results.push(geo);
    } else {
      notFound.push(seed.nome);
    }
  }

  if (notFound.length > 0) {
    console.warn(`[pois] ícones do Gemini não resolvidos via Overpass/Nominatim: ${notFound.join(', ')}`);
  }

  return results;
}

function scorePoi(p: PoiResult, originLat: number, originLng: number, preferencia?: string): number {
  const distKm = haversineM(originLat, originLng, p.lat, p.lng) / 1000;
  const bonusPref = calcularBonusPreferencia(p, preferencia);
  return p.destaque + bonusPref - distKm * 0.25;
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const ip = clientIp(req);
  const limit = ipRateLimit(ip, { scope: 'pois', maxRequests: 30 });
  if (!limit.allowed) {
    return res.status(429).json({
      error: 'Muitas requisições. Tente novamente mais tarde.',
      resetInSec: limit.resetInSec,
    });
  }

  const latStr = getParam(req, 'lat');
  const lngStr = getParam(req, 'lng');
  const cidade = getParam(req, 'cidade')?.trim() ?? '';
  const paisParam = getParam(req, 'pais');
  const estadoParam = getParam(req, 'estado');
  const prefParam = getParam(req, 'pref')?.trim() ?? '';
  const mesParam = getParam(req, 'mes')?.trim() ?? '';
  const escopo: 'cidade' | 'estado' = getParam(req, 'escopo') === 'estado' ? 'estado' : 'cidade';
  const origemLatParam = Number(getParam(req, 'origemLat'));
  const origemLngParam = Number(getParam(req, 'origemLng'));
  const diasParam = Math.min(30, Math.max(1, Math.round(Number(getParam(req, 'dias') || 1))));
  const radiusParam = Number(getParam(req, 'radius') || 10000);
  const radiusM = Math.min(14000, Math.max(4000, Number.isFinite(radiusParam) ? radiusParam : 10000));

  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!latStr || !lngStr || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Parâmetros lat e lng são obrigatórios' });
  }

  try {
    const startedAt = Date.now();
    const hardDeadlineMs = startedAt + 38000;
    const geocodeDeadlineMs = startedAt + (escopo === 'estado' ? 28000 : 24000);
    const overpassLat =
      escopo === 'estado' && Number.isFinite(origemLatParam) && Number.isFinite(origemLngParam)
        ? origemLatParam
        : lat;
    const overpassLng =
      escopo === 'estado' && Number.isFinite(origemLatParam) && Number.isFinite(origemLngParam)
        ? origemLngParam
        : lng;

    // Resolve país/região reais do destino, Overpass inicial e lista de ícones do Gemini em paralelo
    const [destino, initialElements, seeds] = await Promise.all([
      resolveDestinationRegion(lat, lng, paisParam, estadoParam),
      escopo === 'estado' && !(Number.isFinite(origemLatParam) && Number.isFinite(origemLngParam))
        ? Promise.resolve([] as OverpassElement[])
        : fetchOverpass(buildOverpassQuery(overpassLat, overpassLng, radiusM), 12000, startedAt + 20000),
      cidade ? fetchIconicSeeds(cidade, diasParam, prefParam, mesParam, escopo) : Promise.resolve([]),
    ]);
    const destinoPais = destino.pais;
    const destinoEstado = destino.estado ?? '';
    logOverpassLimits(initialElements);

    // Âncoras icônicas: casa com Overpass e cache primeiro; geocodifica no Nominatim dentro do orçamento de tempo
    const icones = cidade
      ? await resolveIconicPois(
          cidade,
          lat,
          lng,
          seeds,
          initialElements,
          destinoPais,
          destinoEstado,
          geocodeDeadlineMs,
          escopo,
        )
      : [];

    // Em modo cidade: se o centro recebido estiver longe do eixo real dos ícones, recentra Overpass.
    // Em modo estado sem origem explícita: busca Overpass complementar no polo turístico principal dos ícones.
    const recenter = shouldRecenterOverpass({ lat: overpassLat, lng: overpassLng }, icones);
    let activeLat = overpassLat;
    let activeLng = overpassLng;
    let elements = initialElements;
    const needStateHubOverpass = escopo === 'estado' && elements.length === 0 && icones.length > 0;
    if ((recenter || needStateHubOverpass) && Date.now() < hardDeadlineMs - 6000) {
      const targetLat = recenter ? recenter.lat : icones[0].lat;
      const targetLng = recenter ? recenter.lng : icones[0].lng;
      console.info(
        `[pois] ${escopo === 'estado' ? 'complementando polo estadual' : 'recentrando Overpass'} (${targetLat.toFixed(4)}, ${targetLng.toFixed(4)})`,
      );
      const recenteredElements = await fetchOverpass(
        buildOverpassQuery(targetLat, targetLng, radiusM),
        10000,
        hardDeadlineMs,
      );
      if (recenteredElements.length > 0) {
        logOverpassLimits(recenteredElements);
        elements = recenteredElements;
        activeLat = targetLat;
        activeLng = targetLng;
      }
    }

    const seenNames = new Set<string>();
    const mergedIcones: PoiResult[] = [];
    const iconByNormName = new Map<string, PoiResult>();

    for (const ic of icones) {
      const norm = normalizeName(ic.nome);
      if (!norm || seenNames.has(norm)) continue;
      seenNames.add(norm);
      mergedIcones.push(ic);
      iconByNormName.set(norm, ic);
    }

    const atracoesOsm: PoiResult[] = [];
    const gastronomiaOsm: PoiResult[] = [];

    for (const el of elements) {
      const tags = el.tags ?? {};
      const nome = tags.name?.trim();
      if (!nome || nome.length < 2) continue;
      if (tags.memorial === 'ghost_bike' || tags.memorial === 'bench') continue;
      if (NOISE_NAME_RE.test(nome)) continue;
      if (tags.office || tags.government) continue;

      const elLat = el.lat ?? el.center?.lat;
      const elLng = el.lon ?? el.center?.lon;
      if (typeof elLat !== 'number' || typeof elLng !== 'number') continue;

      const norm = normalizeName(nome);
      const existingIconByName = iconByNormName.get(norm);
      if (existingIconByName) {
        mergeOverpassTagsIntoIcon(existingIconByName, tags, evalHoursReference, destinoPais, destinoEstado);
        continue;
      }
      if (seenNames.has(norm)) continue;
      // Evita duplicata com ícone muito próximo (150m), preservando opening_hours/endereço/país do elemento OSM
      const dupIcon = mergedIcones.find(
        (ic) =>
          haversineM(ic.lat, ic.lng, elLat, elLng) < 150 &&
          (norm.includes(normalizeName(ic.nome)) || normalizeName(ic.nome).includes(norm)),
      );
      if (dupIcon) {
        mergeOverpassTagsIntoIcon(dupIcon, tags, evalHoursReference, destinoPais, destinoEstado);
        continue;
      }
      seenNames.add(norm);

      const cat = categorize(tags);
      const pais = normalizeCountryCode(tags['addr:country']) ?? destinoPais;
      const estado = tags['addr:state']?.trim() || destinoEstado || '';
      const openingHoursRaw = tags.opening_hours?.trim() || undefined;
      const { abre, fecha } = evalHoursReference(openingHoursRaw, pais, estado);
      const temWiki = Boolean(tags.wikipedia || tags.wikidata);
      const destaque =
        (tags.wikipedia ? 6 : 0) +
        (tags.wikidata ? 5 : 0) +
        (tags.website ? 2 : 0) +
        (tags.opening_hours ? 2 : 0) +
        (tags.cuisine ? 1 : 0) +
        (tags.leisure === 'stadium' || tags.building === 'stadium' ? 5 : 0) +
        (tags.amenity === 'library' && (tags.wikipedia || tags.wikidata) ? 4 : 0) +
        (tags.tourism === 'museum' ||
        tags.leisure === 'park' ||
        tags.leisure === 'garden' ||
        tags.tourism === 'viewpoint' ||
        tags.amenity === 'marketplace' ||
        tags.amenity === 'theatre' ||
        tags.amenity === 'arts_centre'
          ? 2
          : 0);

      const potencialJoia =
        !temWiki &&
        (Boolean(tags.website) ||
          Boolean(tags.opening_hours) ||
          tags.tourism === 'gallery' ||
          tags.tourism === 'viewpoint' ||
          tags.amenity === 'library' ||
          tags.leisure === 'park' ||
          tags.leisure === 'garden' ||
          tags.amenity === 'cafe' ||
          tags.amenity === 'bakery');

      const poi: PoiResult = {
        id: `${el.type}-${el.id}`,
        nome,
        categoria: cat.categoria,
        subtipo: cat.subtipo,
        grupo: cat.grupo,
        lat: elLat,
        lng: elLng,
        endereco: buildOsmAddress(tags),
        tempoVisitaMin: cat.tempoVisitaMin,
        abre,
        fecha,
        openingHoursRaw,
        pais,
        estado,
        fonte: 'osm',
        destaque,
        potencialJoia,
      };

      if (cat.grupo === 'gastronomia') gastronomiaOsm.push(poi);
      else atracoesOsm.push(poi);
    }

    atracoesOsm.sort((a, b) => scorePoi(b, activeLat, activeLng, prefParam) - scorePoi(a, activeLat, activeLng, prefParam));
    gastronomiaOsm.sort((a, b) => scorePoi(b, activeLat, activeLng, prefParam) - scorePoi(a, activeLat, activeLng, prefParam));

    const pois = selecionarPoolBalanceado({
      icones: mergedIcones,
      atracoesOsm,
      gastronomiaOsm,
      dias: diasParam,
      maxTotal: 108,
    });

    const bucketCounts: Record<string, number> = {};
    for (const p of pois) {
      const k = p.grupo === 'gastronomia' ? 'gastronomia' : classificarBucketAtracao(p);
      bucketCounts[k] = (bucketCounts[k] ?? 0) + 1;
    }
    console.info(
      `[pois] ${cidade || 'coord'} (${diasParam}d): total=${pois.length}, icones=${mergedIcones.length}, buckets=${JSON.stringify(bucketCounts)}`,
    );

    return res.status(200).json({
      pois,
      fonte: 'osm',
      iconesEncontrados: mergedIcones.length,
      totalEncontrado: mergedIcones.length + atracoesOsm.length + gastronomiaOsm.length,
      centroUsado: {
        lat: activeLat,
        lng: activeLng,
        recentralizado: Boolean(recenter && activeLat === recenter.lat && activeLng === recenter.lng),
      },
    });
  } catch {
    return res.status(500).json({ error: 'Falha ao buscar pontos de interesse' });
  }
}
