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
  place_type?: string[];
  center: [number, number];
  context?: Array<{ id: string; text: string; short_code?: string }>;
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const latStr = getParam(req, 'lat');
  const lngStr = getParam(req, 'lng');
  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!latStr || !lngStr || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Parâmetros lat e lng são obrigatórios' });
  }

  const token = process.env.VITE_MAPBOX_ACCESS_TOKEN || process.env.MAPBOX_ACCESS_TOKEN;
  if (!token) {
    return res.status(500).json({ error: 'Token do Mapbox não configurado' });
  }

  try {
    const addrParams = new URLSearchParams({
      access_token: token,
      language: 'pt-BR',
      limit: '1',
    });
    const cityParams = new URLSearchParams({
      access_token: token,
      language: 'pt-BR',
      types: 'place',
      limit: '1',
    });

    const [addrResp, cityResp] = await Promise.all([
      fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?${addrParams.toString()}`),
      fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?${cityParams.toString()}`),
    ]);

    if (!addrResp.ok) {
      return res.status(addrResp.status).json({ error: 'Falha no geocoding reverso' });
    }

    const addrData = (await addrResp.json()) as { features?: MapboxFeature[] };
    const cityData = cityResp.ok
      ? ((await cityResp.json()) as { features?: MapboxFeature[] })
      : { features: [] };

    const addressFeature = addrData.features?.[0];
    const cityFeature = cityData.features?.[0];

    const cidadeFromCtx = addressFeature?.context?.find((c) => c.id.startsWith('place.'))?.text;
    const cidade = cityFeature?.text ?? cidadeFromCtx ?? '';
    const cidadeNome = cityFeature?.place_name ?? cidade;
    const cidadeCentro = cityFeature?.center ?? ([lng, lat] as [number, number]);
    const endereco = addressFeature?.place_name ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const countryCtx = (cityFeature?.context ?? addressFeature?.context)?.find((c) => c.id.startsWith('country.'));
    const regionCtx = (cityFeature?.context ?? addressFeature?.context)?.find((c) => c.id.startsWith('region.'));
    const paisRaw = countryCtx?.short_code?.trim().toUpperCase();
    const pais = paisRaw && /^[A-Z]{2}$/.test(paisRaw) ? paisRaw : undefined;
    const estado = regionCtx?.text?.trim() || undefined;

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
