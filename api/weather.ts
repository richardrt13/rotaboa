import { ipRateLimit, clientIp } from './_lib/ipRateLimit.js';
import { OPEN_METEO_HOURLY_VARS, OPEN_METEO_MAX_DAYS } from '../src/lib/weatherConfig.js';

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

const CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, { ts: number; payload: unknown }>();

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const ip = clientIp(req);
  const limit = ipRateLimit(ip, { scope: 'weather', maxRequests: 60 });
  if (!limit.allowed) {
    return res.status(429).json({
      error: 'Muitas requisições. Tente novamente mais tarde.',
      resetInSec: limit.resetInSec,
    });
  }

  const latStr = getParam(req, 'lat');
  const lngStr = getParam(req, 'lng');
  const tz = getParam(req, 'tz')?.trim() || 'auto';
  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!latStr || !lngStr || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Parâmetros lat e lng são obrigatórios' });
  }

  const cacheKey = `${lat.toFixed(2)}|${lng.toFixed(2)}|${tz}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return res.status(200).json(cached.payload);
  }

  const baseUrl = process.env.OPEN_METEO_API_URL || 'https://api.open-meteo.com/v1/forecast';
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    hourly: OPEN_METEO_HOURLY_VARS.join(','),
    forecast_days: String(OPEN_METEO_MAX_DAYS),
    timezone: tz,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const resp = await fetch(`${baseUrl}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      return res.status(502).json({ error: 'Falha ao consultar previsão do tempo' });
    }
    const data = await resp.json();
    weatherCache.set(cacheKey, { ts: Date.now(), payload: data });
    return res.status(200).json(data);
  } catch {
    clearTimeout(timer);
    return res.status(502).json({ error: 'Previsão do tempo temporariamente indisponível' });
  }
}
