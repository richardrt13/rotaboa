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

function mapboxProfile(meio: string): 'driving' | 'walking' | 'cycling' {
  switch (meio) {
    case 'pe': return 'walking';
    case 'bicicleta': return 'cycling';
    case 'carro':
    case 'transporte_publico':
    default: return 'driving';
  }
}

function distSq(a: [number, number], b: [number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function splitCoordinatesByWaypoints(
  coords: Array<[number, number]>,
  waypoints: Array<[number, number]>,
): Array<Array<[number, number]>> {
  if (waypoints.length < 2 || coords.length < 2) return [];

  const splitIndices: number[] = [0];
  let searchStart = 0;

  for (let w = 1; w < waypoints.length - 1; w++) {
    const target = waypoints[w];
    let bestIdx = searchStart;
    let bestD = Infinity;
    const maxIdx = Math.max(searchStart, coords.length - (waypoints.length - w));

    for (let i = searchStart; i <= maxIdx; i++) {
      const d = distSq(coords[i], target);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    splitIndices.push(bestIdx);
    searchStart = bestIdx;
  }
  splitIndices.push(coords.length - 1);

  const segments: Array<Array<[number, number]>> = [];
  for (let i = 0; i < splitIndices.length - 1; i++) {
    const start = splitIndices[i];
    const end = splitIndices[i + 1];
    const slice = coords.slice(start, end + 1);
    if (slice.length >= 2) {
      segments.push(slice);
    } else {
      segments.push([waypoints[i], waypoints[i + 1]]);
    }
  }
  return segments;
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
  if (pairs.length > 25) {
    return res.status(400).json({
      error: `Roteiro com ${pairs.length} pontos excede o limite de 25 waypoints do Mapbox Directions. Reduza o número de paradas por dia ou divida em dias menores.`,
    });
  }

  const token = process.env.VITE_MAPBOX_ACCESS_TOKEN || process.env.MAPBOX_ACCESS_TOKEN;
  if (!token) {
    return res.status(500).json({ error: 'Token do Mapbox não configurado' });
  }

  try {
    const profile = mapboxProfile(meio);
    const trimmedPairs = pairs.slice(0, 25);
    const waypoints: Array<[number, number]> = trimmedPairs.map((pair) => {
      const [lng, lat] = pair.split(',').map(Number);
      return [lng, lat];
    });

    const params = new URLSearchParams({
      access_token: token,
      geometries: 'geojson',
      overview: 'full',
      steps: 'false',
    });
    const url = `https://api.mapbox.com/directions/v5/mapbox/${profile}/${trimmedPairs.join(';')}?${params.toString()}`;
    const response = await fetch(url);
    if (!response.ok) {
      return res.status(response.status).json({ error: 'Falha ao consultar Mapbox Directions' });
    }

    const data = (await response.json()) as {
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { type: 'LineString'; coordinates: Array<[number, number]> };
        legs: Array<{ distance: number; duration: number }>;
      }>;
    };

    const route = data.routes?.[0];
    if (!route) {
      return res.status(404).json({ error: 'Nenhuma rota encontrada para estes pontos' });
    }

    const durationFactor = meio === 'transporte_publico' ? 1.35 : 1;
    const segments = splitCoordinatesByWaypoints(route.geometry.coordinates, waypoints);

    return res.status(200).json({
      coordinates: route.geometry.coordinates,
      distanceM: Math.round(route.distance),
      durationMin: Math.max(1, Math.round((route.duration * durationFactor) / 60)),
      legs: route.legs.map((leg, idx) => ({
        distanceM: Math.round(leg.distance),
        durationMin: Math.max(1, Math.round((leg.duration * durationFactor) / 60)),
        coordinates: segments[idx] ?? [waypoints[idx], waypoints[idx + 1]],
      })),
    });
  } catch {
    return res.status(500).json({ error: 'Falha ao calcular traçado viário' });
  }
}
