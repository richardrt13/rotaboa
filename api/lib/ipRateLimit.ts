import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const CACHE_DIR = '/tmp/rotaboa-ratelimit';
const CACHE_FILE = join(CACHE_DIR, 'ipRateLimit.json');
const WINDOW_MS = 60 * 60 * 1000; // 1 hora
const MAX_REQUESTS = 30; // 30 requisicoes por IP por hora

interface IpRecord {
  count: number;
  windowStart: number;
}

let ipMap: Map<string, IpRecord> | null = null;

function loadIpMap(): Map<string, IpRecord> {
  if (ipMap) return ipMap;
  ipMap = new Map();
  try {
    if (existsSync(CACHE_FILE)) {
      const raw = readFileSync(CACHE_FILE, 'utf-8');
      const arr: Array<{ ip: string; value: IpRecord }> = JSON.parse(raw);
      const now = Date.now();
      for (const { ip, value } of arr) {
        if (now - value.windowStart < WINDOW_MS) {
          ipMap.set(ip, value);
        }
      }
    }
  } catch {
    // invalido, comeca vazio
  }
  return ipMap;
}

function saveIpMap(map: Map<string, IpRecord>): void {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    const arr = Array.from(map.entries()).map(([ip, value]) => ({ ip, value }));
    writeFileSync(CACHE_FILE, JSON.stringify(arr));
  } catch {
    // ignorar
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetInSec: number;
  limited?: boolean;
}

export interface RateLimitOptions {
  scope?: string;
  maxRequests?: number;
}

export function ipRateLimit(ip: string, options: RateLimitOptions = {}): RateLimitResult {
  const scope = options.scope?.trim() || 'global';
  const maxRequests = options.maxRequests ?? MAX_REQUESTS;
  const bucketKey = `${scope}|${ip}`;
  const map = loadIpMap();
  const now = Date.now();
  const record = map.get(bucketKey);

  if (!record || now - record.windowStart >= WINDOW_MS) {
    map.set(bucketKey, { count: 1, windowStart: now });
    saveIpMap(map);
    return { allowed: true, remaining: maxRequests - 1, resetInSec: Math.round(WINDOW_MS / 1000) };
  }

  if (record.count >= maxRequests) {
    const resetInSec = Math.max(0, Math.round((record.windowStart + WINDOW_MS - now) / 1000));
    return { allowed: false, remaining: 0, resetInSec, limited: true };
  }

  record.count += 1;
  saveIpMap(map);
  return { allowed: true, remaining: maxRequests - record.count, resetInSec: Math.round(WINDOW_MS / 1000) };
}

export function clientIp(req: { headers?: Record<string, string | string[] | undefined> }): string {
  const headers = req.headers ?? {};
  const forwarded = headers['x-forwarded-for'];
  const realIp = headers['x-real-ip'];
  const cfConnecting = headers['cf-connecting-ip'];

  const pick = (v: string | string[] | undefined): string | undefined => {
    if (!v) return undefined;
    if (Array.isArray(v)) return v[0];
    return v;
  };

  const firstForwarded = pick(forwarded)?.split(',')[0]?.trim();
  if (firstForwarded) return firstForwarded;
  if (pick(realIp)) return pick(realIp)!;
  if (pick(cfConnecting)) return pick(cfConnecting)!;
  return 'unknown';
}

export function validateBodySize(body: unknown, maxBytes: number): { ok: boolean; error?: string } {
  const json = JSON.stringify(body);
  if (json.length > maxBytes) {
    return { ok: false, error: `Payload excede ${Math.round(maxBytes / 1024)} KB` };
  }
  return { ok: true };
}
