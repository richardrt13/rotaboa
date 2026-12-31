import type { OrsGeocodeFeature } from '../src/lib/orsHelpers.js';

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

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const latStr = getParam(req, 'lat');
  const lngStr = getParam(req, 'lng');
  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!latStr || !lngStr || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Parâmetros lat e lng são obrigatórios' });
  }

  const key = orsKey();
  if (!key) {
    return res.status(500).json({ error: 'Chave ORS_API_KEY não configurada' });
  }

  try {
    const params = new URLSearchParams({
      api_key: key,
      'point.lon': String(lng),
      'point.lat': String(lat),
      size: '1',
      lang: 'pt',
    });

    const resp = await fetch(`https://api.openrouteservice.org/geocode/reverse?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });

    if (!resp.ok) {
      return res.status(resp.status).json({ error: 'Falha no geocoding reverso' });
    }

    const data = (await resp.json()) as { features?: OrsGeocodeFeature[] };
    const feature = data.features?.[0];
    const props = feature?.properties ?? {};
    const cidade = props.locality?.trim() || props.county?.trim() || '';
    const estado = props.region?.trim() || undefined;
    const paisNome = props.country?.trim() || '';
    const cidadeNome = [cidade, estado, paisNome].filter(Boolean).join(', ') || cidade;
    const cidadeCentro = feature?.geometry?.coordinates ?? ([lng, lat] as [number, number]);
    const endereco = props.label?.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

    // ORS/Pelias retorna country_a em alpha-3; só envia pais se já vier em alpha-2.
    const pais =
      props.country_a && /^[A-Za-z]{2}$/.test(props.country_a.trim())
        ? props.country_a.trim().toUpperCase()
        : undefined;

    return res.status(200).json({
      lat,
      lng,
      cidade,
      cidadeNome,
      cidadeCentro,
      endereco,
      nome: endereco,
      pais,
      estado,
    });
  } catch {
    return res.status(500).json({ error: 'Falha ao obter endereço para as coordenadas' });
  }
}
