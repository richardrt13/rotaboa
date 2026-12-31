import { termosConferem } from '../src/lib/searchTerms.js';

interface VercelLikeReq {
  query: Record<string, string | string[] | undefined>;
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

interface MapboxFeature {
  id: string;
  text?: string;
  place_name: string;
  center: [number, number];
  place_type?: string[];
  context?: Array<{ id: string; text: string; short_code?: string }>;
}

interface SearchContext {
  place?: { name?: string };
  region?: { name?: string; region_code?: string; region_code_full?: string };
  country?: { name?: string; country_code?: string };
}

interface SearchSuggestion {
  name?: string;
  mapbox_id?: string;
  feature_type?: string;
  address?: string;
  full_address?: string;
  place_formatted?: string;
  context?: SearchContext;
}

interface SearchFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    mapbox_id?: string;
    feature_type?: string;
    address?: string;
    full_address?: string;
    place_formatted?: string;
    context?: SearchContext;
    coordinates?: { longitude?: number; latitude?: number };
  };
}

function extractCity(feature: MapboxFeature): string {
  if (feature.place_type?.includes('place')) return feature.text ?? feature.place_name.split(',')[0];
  const ctx = feature.context?.find((c) => c.id.startsWith('place.'));
  return ctx?.text ?? '';
}

function extractContext(feature: MapboxFeature): string {
  const parts = feature.place_name.split(',').slice(1).map((p) => p.trim()).filter(Boolean);
  return parts.join(', ');
}

function extractCountryCode(context?: Array<{ id: string; short_code?: string }>): string | undefined {
  const code = context?.find((c) => c.id.startsWith('country.'))?.short_code?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) ? code : undefined;
}

function extractRegion(context?: Array<{ id: string; text: string }>): string | undefined {
  return context?.find((c) => c.id.startsWith('region.'))?.text?.trim() || undefined;
}

function translateType(placeType: string | undefined): string {
  switch (placeType) {
    case 'place':
    case 'city':
      return 'Cidade';
    case 'district': return 'Distrito';
    case 'neighborhood': return 'Bairro';
    case 'locality': return 'Localidade';
    case 'address': return 'Endereço';
    case 'poi': return 'Ponto de interesse';
    case 'postcode': return 'CEP';
    case 'region': return 'Estado';
    case 'street': return 'Rua';
    default: return 'Local';
  }
}

function mapboxToken(): string | undefined {
  return process.env.VITE_MAPBOX_ACCESS_TOKEN || process.env.MAPBOX_ACCESS_TOKEN;
}

function sessionTokenValido(token: string | undefined): token is string {
  return Boolean(token && /^[0-9a-f-]{16,64}$/i.test(token));
}

function textoSugestao(partes: Array<string | undefined>): string {
  return partes.filter(Boolean).join(' ');
}

async function buscarGeocoding(
  q: string,
  types: string,
  proximity: string | undefined,
  token: string,
  res: VercelLikeRes,
) {
  const params = new URLSearchParams({
    access_token: token,
    language: 'pt-BR',
    limit: '6',
    types,
    autocomplete: 'true',
  });
  if (proximity && /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(proximity)) {
    params.set('proximity', proximity);
  }

  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q)}.json?${params.toString()}`;
  const response = await fetch(url);
  if (!response.ok) {
    return res.status(response.status).json({ error: 'Falha ao consultar Mapbox Geocoding' });
  }

  const data = (await response.json()) as { features?: MapboxFeature[] };
  const sugestoes = (data.features ?? []).map((feature) => {
    const tipoRaw = feature.place_type?.[0];
    return {
      id: feature.id,
      titulo: feature.text ?? feature.place_name.split(',')[0],
      nome: feature.place_name,
      contexto: extractContext(feature),
      cidade: extractCity(feature),
      coordenadas: feature.center,
      tipo: translateType(tipoRaw),
      tipoRaw: tipoRaw ?? 'place',
      pais: extractCountryCode(feature.context),
      estado: extractRegion(feature.context),
    };
  });

  return res.status(200).json({ sugestoes });
}

async function sugerirSearchBox(
  q: string,
  sessionToken: string,
  proximity: string | undefined,
  token: string,
  res: VercelLikeRes,
) {
  const params = new URLSearchParams({
    q,
    access_token: token,
    session_token: sessionToken,
    language: 'pt',
    limit: '8',
    types: 'poi,address',
  });
  if (proximity && /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(proximity)) {
    params.set('proximity', proximity);
  }

  const url = `https://api.mapbox.com/search/searchbox/v1/suggest?${params.toString()}`;
  const response = await fetch(url);
  if (!response.ok) {
    return res.status(response.status).json({ error: 'Falha ao consultar Mapbox Search Box' });
  }

  const data = (await response.json()) as { suggestions?: SearchSuggestion[] };
  const sugestoes = (data.suggestions ?? [])
    .filter((item) => {
      if (!item.mapbox_id || !item.name) return false;
      const texto = textoSugestao([item.name, item.address, item.full_address, item.place_formatted]);
      return termosConferem(q, texto);
    })
    .map((item) => ({
      id: item.mapbox_id as string,
      titulo: item.name as string,
      nome: item.full_address || item.name || '',
      contexto: item.place_formatted || item.address || '',
      cidade: item.context?.place?.name ?? '',
      tipo: translateType(item.feature_type),
      tipoRaw: item.feature_type ?? 'poi',
      pais: item.context?.country?.country_code?.trim().toUpperCase() || undefined,
      estado: item.context?.region?.name?.trim() || undefined,
    }));

  return res.status(200).json({ sugestoes });
}

async function recuperarSearchBox(
  mapboxId: string,
  sessionToken: string,
  q: string,
  token: string,
  res: VercelLikeRes,
) {
  const params = new URLSearchParams({
    access_token: token,
    session_token: sessionToken,
  });
  const url = `https://api.mapbox.com/search/searchbox/v1/retrieve/${encodeURIComponent(mapboxId)}?${params.toString()}`;
  const response = await fetch(url);
  if (!response.ok) {
    return res.status(response.status).json({ error: 'Falha ao recuperar o lugar no Mapbox Search Box' });
  }

  const data = (await response.json()) as { features?: SearchFeature[] };
  const feature = data.features?.[0];
  const props = feature?.properties;
  const lng = feature?.geometry?.coordinates?.[0] ?? props?.coordinates?.longitude;
  const lat = feature?.geometry?.coordinates?.[1] ?? props?.coordinates?.latitude;
  if (!props?.name || !props.mapbox_id || typeof lng !== 'number' || typeof lat !== 'number') {
    return res.status(404).json({ error: 'Lugar sem coordenadas' });
  }

  const texto = textoSugestao([props.name, props.address, props.full_address, props.place_formatted]);
  if (!termosConferem(q, texto)) {
    return res.status(422).json({ error: 'O resultado não confere com os termos buscados' });
  }

  return res.status(200).json({
    sugestao: {
      id: props.mapbox_id,
      titulo: props.name,
      nome: props.full_address || props.name,
      contexto: props.place_formatted || props.address || '',
      cidade: props.context?.place?.name ?? '',
      coordenadas: [lng, lat],
      tipo: translateType(props.feature_type),
      tipoRaw: props.feature_type ?? 'poi',
      pais: props.context?.country?.country_code?.trim().toUpperCase() || undefined,
      estado: props.context?.region?.name?.trim() || undefined,
    },
  });
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  console.log('[api/places] requisicao:', { engine: getParam(req, 'engine'), retrieve: getParam(req, 'retrieve'), q: getParam(req, 'q'), session_token: getParam(req, 'session_token')?.slice(0, 8) });
  const token = mapboxToken();
  if (!token) {
    console.log('[api/places] sem token do Mapbox');
    return res.status(500).json({ error: 'Token do Mapbox não configurado' });
  }

  const engine = getParam(req, 'engine');
  const retrieve = getParam(req, 'retrieve')?.trim();
  const sessionToken = getParam(req, 'session_token')?.trim();
  const proximity = getParam(req, 'proximity');

  try {
    if (retrieve || engine === 'searchbox') {
      if (!sessionTokenValido(sessionToken)) {
        return res.status(400).json({ error: 'session_token inválido' });
      }
      if (retrieve) {
        const q = getParam(req, 'q')?.trim() ?? '';
        if (q.length < 2 || q.length > 256) {
          return res.status(400).json({ error: 'Informe os termos da busca (2 a 256 caracteres)' });
        }
        if (retrieve.length > 512) {
          return res.status(400).json({ error: 'Identificador de lugar inválido' });
        }
        return await recuperarSearchBox(retrieve, sessionToken, q, token, res);
      }

      const q = getParam(req, 'q')?.trim() ?? '';
      if (q.length < 2) {
        return res.status(200).json({ sugestoes: [] });
      }
      if (q.length > 256) {
        return res.status(400).json({ error: 'A busca aceita no máximo 256 caracteres' });
      }
      return await sugerirSearchBox(q, sessionToken, proximity, token, res);
    }

    const q = getParam(req, 'q')?.trim();
    if (!q || q.length < 2) {
      return res.status(200).json({ sugestoes: [] });
    }
    if (q.length > 256) {
      return res.status(400).json({ error: 'A busca aceita no máximo 256 caracteres' });
    }

    const types = getParam(req, 'types') || 'place,locality,district,neighborhood,address,poi';
    return await buscarGeocoding(q, types, proximity, token, res);
  } catch {
    return res.status(500).json({ error: 'Falha ao buscar sugestões de lugares' });
  }
}
