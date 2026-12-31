import {
  buildOrsLayersParam,
  mapOrsFeatureToSuggestion,
  type OrsGeocodeFeature,
} from '../src/lib/orsHelpers.js';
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

function orsKey(): string | undefined {
  return process.env.ORS_API_KEY || process.env.OPENROUTESERVICE_API_KEY || process.env.VITE_ORS_API_KEY;
}

function parseProximity(proximity: string | undefined): { lon: string; lat: string } | null {
  if (!proximity || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(proximity)) return null;
  const [lon, lat] = proximity.split(',');
  return { lon, lat };
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const key = orsKey();
  if (!key) {
    return res.status(500).json({ error: 'Chave ORS_API_KEY não configurada' });
  }

  const engine = getParam(req, 'engine');
  const q = getParam(req, 'q')?.trim() ?? '';
  if (q.length < 2) {
    return res.status(200).json({ sugestoes: [] });
  }
  if (q.length > 256) {
    return res.status(400).json({ error: 'A busca aceita no máximo 256 caracteres' });
  }

  const proximity = parseProximity(getParam(req, 'proximity'));
  const isAutocomplete = engine === 'searchbox' || engine === 'autocomplete';
  const types = getParam(req, 'types') || (isAutocomplete ? 'poi,address,neighborhood' : 'place');
  const layers = buildOrsLayersParam(types);

  const params = new URLSearchParams({
    api_key: key,
    text: q,
    size: isAutocomplete ? '8' : '6',
    lang: 'pt',
  });
  if (layers) params.set('layers', layers);
  if (proximity) {
    params.set('focus.point.lon', proximity.lon);
    params.set('focus.point.lat', proximity.lat);
  }

  const endpoint = isAutocomplete ? 'autocomplete' : 'search';
  const url = `https://api.openrouteservice.org/geocode/${endpoint}?${params.toString()}`;

  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return res.status(response.status).json({ error: 'Falha ao consultar OpenRouteService Geocoding' });
    }

    const data = (await response.json()) as { features?: OrsGeocodeFeature[] };
    const sugestoes = (data.features ?? [])
      .map(mapOrsFeatureToSuggestion)
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .filter((s) => !isAutocomplete || termosConferem(q, `${s.titulo} ${s.nome} ${s.contexto}`));

    return res.status(200).json({ sugestoes });
  } catch {
    return res.status(500).json({ error: 'Falha ao buscar sugestões de lugares' });
  }
}
