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
  context?: Array<{ id: string; text: string }>;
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

function translateType(placeType: string | undefined): string {
  switch (placeType) {
    case 'place': return 'Cidade';
    case 'district': return 'Distrito';
    case 'neighborhood': return 'Bairro';
    case 'locality': return 'Localidade';
    case 'address': return 'Endereço';
    case 'poi': return 'Ponto de interesse';
    case 'postcode': return 'CEP';
    case 'region': return 'Estado';
    default: return 'Local';
  }
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const q = getParam(req, 'q')?.trim();
  if (!q || q.length < 2) {
    return res.status(200).json({ sugestoes: [] });
  }

  const token = process.env.VITE_MAPBOX_ACCESS_TOKEN || process.env.MAPBOX_ACCESS_TOKEN;
  if (!token) {
    return res.status(500).json({ error: 'Token do Mapbox não configurado' });
  }

  const types = getParam(req, 'types') || 'place,locality,district,neighborhood,address,poi';
  const proximity = getParam(req, 'proximity');

  try {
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
        coordenadas: feature.center, // [lng, lat]
        tipo: translateType(tipoRaw),
        tipoRaw: tipoRaw ?? 'place',
      };
    });

    return res.status(200).json({ sugestoes });
  } catch {
    return res.status(500).json({ error: 'Falha ao buscar sugestões de lugares' });
  }
}
