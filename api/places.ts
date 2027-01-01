import {
  buildOrsLayersParam,
  mapOrsFeatureToSuggestion,
  mergeRegionSuggestions,
  type OrsGeocodeFeature,
} from '../src/lib/orsHelpers.js';
import { filtrarSugestoesRelevantes } from '../src/lib/searchTerms.js';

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
  const fetchPelias = async (ep: 'autocomplete' | 'search', overrideParams?: URLSearchParams) => {
    const queryParams = overrideParams ?? params;
    const url = `https://api.heigit.org/pelias/v1/${ep}?${queryParams.toString()}`;
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return { ok: false as const, status: response.status, features: [] as OrsGeocodeFeature[] };
    }
    const data = (await response.json()) as { features?: OrsGeocodeFeature[] };
    return { ok: true as const, status: 200, features: data.features ?? [] };
  };

  const includesRegion = !isAutocomplete && Boolean(layers?.split(',').includes('region'));

  try {
    const regionPromise = includesRegion
      ? (() => {
          const regionParams = new URLSearchParams(params);
          regionParams.set('layers', 'region');
          regionParams.set('size', '3');
          return fetchPelias('search', regionParams).catch(() => ({
            ok: false as const,
            status: 500,
            features: [] as OrsGeocodeFeature[],
          }));
        })()
      : null;

    const [result, regionResult] = await Promise.all([
      fetchPelias(endpoint),
      regionPromise ?? Promise.resolve(null),
    ]);
    if (!result.ok) {
      return res.status(result.status).json({ error: 'Falha ao consultar OpenRouteService Geocoding' });
    }

    let mapeadas = result.features
      .map(mapOrsFeatureToSuggestion)
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

    if (regionResult?.ok && regionResult.features.length > 0) {
      const regioes = regionResult.features
        .map(mapOrsFeatureToSuggestion)
        .filter((s): s is NonNullable<typeof s> => Boolean(s));
      mapeadas = mergeRegionSuggestions(mapeadas, regioes, 7);
    }

    let sugestoes = isAutocomplete ? filtrarSugestoesRelevantes(q, mapeadas) : mapeadas;

    // Fallback: Pelias /autocomplete falha quando o número da porta não está indexado;
    // /search encontra a rua correspondente com coordenadas reais.
    if (isAutocomplete && sugestoes.length === 0) {
      const searchResult = await fetchPelias('search');
      if (searchResult.ok) {
        mapeadas = searchResult.features
          .map(mapOrsFeatureToSuggestion)
          .filter((s): s is NonNullable<typeof s> => Boolean(s));
        sugestoes = filtrarSugestoesRelevantes(q, mapeadas);
      }
    }

    return res.status(200).json({ sugestoes });
  } catch {
    return res.status(500).json({ error: 'Falha ao buscar sugestões de lugares' });
  }
}
