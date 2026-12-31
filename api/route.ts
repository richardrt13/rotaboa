import { extractOrsLegCoordinates, orsProfile, type OrsRouteSegment } from '../src/lib/orsHelpers.js';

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
  const coords = getParam(req, 'coords');
  const meio = getParam(req, 'meio') || 'carro';

  if (!coords) {
    return res.status(400).json({ error: 'Parâmetro coords é obrigatório' });
  }

  const pairs = coords.split(';').filter(Boolean);
  if (pairs.length < 2) {
    return res.status(400).json({ error: 'Informe ao menos dois pontos' });
  }
  if (pairs.length > 50) {
    return res.status(400).json({
      error: `Roteiro com ${pairs.length} pontos excede o limite de 50 waypoints do OpenRouteService Directions. Reduza o número de paradas por dia ou divida em dias menores.`,
    });
  }

  const key = orsKey();
  if (!key) {
    return res.status(500).json({ error: 'Chave ORS_API_KEY não configurada' });
  }

  const waypoints: Array<[number, number]> = [];
  for (const pair of pairs) {
    const [lng, lat] = pair.split(',').map(Number);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return res.status(400).json({ error: 'Coordenadas inválidas no parâmetro coords' });
    }
    waypoints.push([lng, lat]);
  }

  try {
    const profile = orsProfile(meio);
    const url = `https://api.heigit.org/openrouteservice/v2/directions/${profile}/geojson`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify({
        coordinates: waypoints,
        units: 'm',
        instructions: false,
      }),
    });

    if (!response.ok) {
      return res.status(response.status).json({ error: 'Falha ao consultar OpenRouteService Directions' });
    }

    const data = (await response.json()) as {
      features?: Array<{
        geometry?: { type?: string; coordinates?: Array<[number, number]> };
        properties?: {
          summary?: { distance?: number; duration?: number };
          segments?: OrsRouteSegment[];
        };
      }>;
    };

    const feature = data.features?.[0];
    const lineCoords = feature?.geometry?.coordinates;
    const summary = feature?.properties?.summary;
    const segments = feature?.properties?.segments ?? [];

    if (!Array.isArray(lineCoords) || lineCoords.length < 2 || !summary) {
      return res.status(404).json({ error: 'Nenhuma rota encontrada para estes pontos' });
    }

    const durationFactor = meio === 'transporte_publico' ? 1.35 : 1;
    const legCoords = extractOrsLegCoordinates(lineCoords, segments, waypoints);

    return res.status(200).json({
      coordinates: lineCoords,
      distanceM: Math.round(summary.distance ?? 0),
      durationMin: Math.max(1, Math.round(((summary.duration ?? 0) * durationFactor) / 60)),
      legs: segments.map((leg, idx) => ({
        distanceM: Math.round(leg.distance ?? 0),
        durationMin: Math.max(1, Math.round(((leg.duration ?? 0) * durationFactor) / 60)),
        coordinates: legCoords[idx]?.length >= 2 ? legCoords[idx] : [waypoints[idx], waypoints[idx + 1]],
      })),
    });
  } catch {
    return res.status(500).json({ error: 'Falha ao calcular traçado viário' });
  }
}
