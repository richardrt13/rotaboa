import { ipRateLimit, clientIp, validateBodySize } from './_lib/ipRateLimit.js';
import { orsProfile, validateOrsMatrixDurations } from '../src/lib/orsHelpers.js';

interface VercelLikeReq {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeRes {
  status: (code: number) => VercelLikeRes;
  json: (body: unknown) => unknown;
}

interface MatrixBody {
  locations?: Array<[number, number]>;
  meio?: string;
}

function orsKey(): string | undefined {
  return process.env.ORS_API_KEY || process.env.OPENROUTESERVICE_API_KEY || process.env.VITE_ORS_API_KEY;
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  const ip = clientIp(req);
  const limit = ipRateLimit(ip, { scope: 'matrix', maxRequests: 120 });
  if (!limit.allowed) {
    return res.status(429).json({
      error: 'Muitas requisições. Tente novamente mais tarde.',
      resetInSec: limit.resetInSec,
    });
  }

  const sizeCheck = validateBodySize(req.body ?? {}, 32 * 1024);
  if (!sizeCheck.ok) {
    return res.status(400).json({ error: sizeCheck.error });
  }

  const key = orsKey();
  if (!key) {
    return res.status(500).json({ error: 'Chave ORS_API_KEY não configurada' });
  }

  const body = (req.body ?? {}) as MatrixBody;
  const locations = body.locations;
  if (!Array.isArray(locations) || locations.length < 2) {
    return res.status(400).json({ error: 'Informe ao menos duas coordenadas em locations' });
  }
  // OpenRouteService Matrix v2 permite até 3.500 elementos (ex.: 50x50 = 2.500)
  if (locations.length > 50) {
    return res.status(400).json({ error: 'Limite de 50 coordenadas por matriz no OpenRouteService' });
  }
  for (const loc of locations) {
    if (!Array.isArray(loc) || loc.length !== 2 || !Number.isFinite(loc[0]) || !Number.isFinite(loc[1])) {
      return res.status(400).json({ error: 'Formato inválido em locations; use [lng, lat]' });
    }
  }

  try {
    const profile = orsProfile(body.meio || 'carro');
    const url = `https://api.heigit.org/openrouteservice/v2/matrix/${profile}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        locations,
        metrics: ['duration'],
      }),
    });

    if (!response.ok) {
      return res.status(response.status).json({ error: 'Falha ao consultar OpenRouteService Matrix' });
    }

    const data = (await response.json()) as { durations?: unknown };
    const durations = validateOrsMatrixDurations(data.durations, locations.length);
    if (!durations) {
      return res.status(502).json({ error: 'Resposta inválida da matriz de tempos' });
    }

    return res.status(200).json({ durations });
  } catch {
    return res.status(500).json({ error: 'Falha ao calcular matriz de tempos' });
  }
}
