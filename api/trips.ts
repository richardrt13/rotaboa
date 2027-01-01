import { ipRateLimit, clientIp, validateBodySize } from './_lib/ipRateLimit.js';
import {
  expandCompactPayload,
  toCompactPayload,
  type ShareableRouteState,
} from '../src/lib/routeShare.js';

interface VercelLikeReq {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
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

function normalizeSupabaseUrl(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return raw.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '') || null;
  }
}

function supabaseConfig(): { url: string; key: string } | null {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
  const key = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !key) return null;
  return { url, key };
}

function supabaseHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: key,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  // Chaves JWT legadas (eyJ...) aceitam Bearer; chaves publishable/secret (sb_*) funcionam via apikey.
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function isValidCode(code: string | undefined): code is string {
  return Boolean(code && /^[A-Za-z0-9_-]{6,16}$/.test(code));
}

function isMigrationMissing(status: number, bodyText: string): boolean {
  return (
    status === 404 ||
    bodyText.includes('PGRST202') ||
    bodyText.includes('PGRST205') ||
    bodyText.includes('Could not find the function') ||
    bodyText.includes('Could not find the table')
  );
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const cfg = supabaseConfig();
  if (!cfg) {
    return res.status(503).json({
      error: 'Supabase não configurado neste ambiente.',
      code: 'SUPABASE_NOT_CONFIGURED',
    });
  }

  const ip = clientIp(req);

  if (req.method === 'GET') {
    const limit = ipRateLimit(ip, { scope: 'trips_read', maxRequests: 60 });
    if (!limit.allowed) {
      return res.status(429).json({
        error: 'Muitas consultas. Tente novamente em instantes.',
        resetInSec: limit.resetInSec,
      });
    }

    const code = getParam(req, 'code')?.trim();
    if (!isValidCode(code)) {
      return res.status(400).json({ error: 'Código de roteiro inválido.' });
    }

    try {
      const resp = await fetch(`${cfg.url}/rest/v1/rpc/get_trip_by_short_code`, {
        method: 'POST',
        headers: supabaseHeaders(cfg.key),
        body: JSON.stringify({ p_code: code }),
      });

      if (!resp.ok) {
        const text = await resp.text();
        if (isMigrationMissing(resp.status, text)) {
          return res.status(503).json({
            error: 'Migração 002_trips_snapshot.sql ainda não foi aplicada no Supabase.',
            code: 'MIGRATION_PENDING',
          });
        }
        return res.status(502).json({ error: 'Falha ao buscar roteiro no Supabase.' });
      }

      const rows = (await resp.json()) as Array<{
        id: string;
        short_code: string;
        title: string;
        snapshot: unknown;
        created_at: string;
        updated_at: string;
      }>;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) {
        return res.status(404).json({ error: 'Roteiro não encontrado.' });
      }

      const decoded = expandCompactPayload(row.snapshot);
      if (!decoded) {
        return res.status(422).json({ error: 'Snapshot do roteiro salvo está inválido.' });
      }

      return res.status(200).json({
        id: row.id,
        shortCode: row.short_code,
        title: row.title,
        state: decoded,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    } catch {
      return res.status(500).json({ error: 'Erro interno ao consultar roteiro compartilhado.' });
    }
  }

  if (req.method === 'POST') {
    const limit = ipRateLimit(ip, { scope: 'trips', maxRequests: 20 });
    if (!limit.allowed) {
      return res.status(429).json({
        error: 'Muitos salvamentos seguidos. Tente novamente em instantes.',
        resetInSec: limit.resetInSec,
      });
    }

    const sizeCheck = validateBodySize(req.body ?? {}, 200 * 1024);
    if (!sizeCheck.ok) {
      return res.status(400).json({ error: sizeCheck.error });
    }

    const body = (req.body ?? {}) as { state?: ShareableRouteState; snapshot?: unknown };
    let compactSnapshot: unknown = null;
    let title = 'Roteiro RotaBoa';

    if (body.state && body.state.resultadoViagem && Array.isArray(body.state.resultadoViagem.dias)) {
      compactSnapshot = toCompactPayload(body.state);
      title = body.state.resultadoViagem.tituloViagem || title;
    } else if (body.snapshot) {
      compactSnapshot = body.snapshot;
    }

    const validated = expandCompactPayload(compactSnapshot);
    if (!validated) {
      return res.status(400).json({ error: 'Roteiro inválido para compartilhamento.' });
    }
    title = (validated.resultadoViagem.tituloViagem || title).slice(0, 200);

    try {
      const resp = await fetch(`${cfg.url}/rest/v1/rpc/create_shared_trip`, {
        method: 'POST',
        headers: supabaseHeaders(cfg.key),
        body: JSON.stringify({
          p_title: title,
          p_snapshot: compactSnapshot,
        }),
      });

      if (!resp.ok) {
        const text = await resp.text();
        if (isMigrationMissing(resp.status, text)) {
          return res.status(503).json({
            error: 'Migração 002_trips_snapshot.sql ainda não foi aplicada no Supabase.',
            code: 'MIGRATION_PENDING',
          });
        }
        return res.status(502).json({ error: 'Falha ao salvar roteiro no Supabase.' });
      }

      const rows = (await resp.json()) as Array<{
        id: string;
        short_code: string;
        created_at: string;
      }>;
      const created = Array.isArray(rows) ? rows[0] : null;
      if (!created?.short_code) {
        return res.status(502).json({ error: 'Resposta inesperada do Supabase ao salvar roteiro.' });
      }

      return res.status(201).json({
        id: created.id,
        shortCode: created.short_code,
        createdAt: created.created_at,
      });
    } catch {
      return res.status(500).json({ error: 'Erro interno ao salvar roteiro compartilhado.' });
    }
  }

  return res.status(405).json({ error: 'Método não permitido. Use GET ou POST.' });
}
