import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const CACHE_DIR = '/tmp/rotaboa-nominatim';
const CACHE_FILE = join(CACHE_DIR, 'cache.json');
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias

interface CacheEntry {
  lat: number;
  lon: number;
  display_name: string;
  type: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  ts: number;
}

let cacheMap: Map<string, CacheEntry> | null = null;

function loadCache(): Map<string, CacheEntry> {
  if (cacheMap) return cacheMap;
  cacheMap = new Map();
  try {
    if (existsSync(CACHE_FILE)) {
      const raw = readFileSync(CACHE_FILE, 'utf-8');
      const arr: Array<{ key: string; value: CacheEntry }> = JSON.parse(raw);
      const now = Date.now();
      for (const { key, value } of arr) {
        if (now - value.ts < CACHE_TTL_MS) {
          cacheMap.set(key, value);
        }
      }
    }
  } catch {
    // cache invalido, comeca vazio
  }
  return cacheMap;
}

function saveCache(map: Map<string, CacheEntry>): void {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    const arr = Array.from(map.entries()).map(([key, value]) => ({ key, value }));
    writeFileSync(CACHE_FILE, JSON.stringify(arr));
  } catch {
    // ignorar erros de gravacao
  }
}

export function nominatimCacheGet(key: string): CacheEntry | null {
  const map = loadCache();
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts >= CACHE_TTL_MS) {
    map.delete(key);
    saveCache(map);
    return null;
  }
  return entry;
}

export function nominatimCacheSet(key: string, value: Omit<CacheEntry, 'ts'>): void {
  const map = loadCache();
  map.set(key, { ...value, ts: Date.now() });
  saveCache(map);
}

/**
 * Rate limiter: garante no maximo 1 requisicao por segundo ao Nominatim.
 * Chamadas sequenciais aguardam o tempo necessario desde a ultima requisicao.
 */
let lastRequestTs = 0;

export async function nominatimRateLimited<T>(
  fn: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const minInterval = 1100; // 1 req/s com margem
  const wait = Math.max(0, minInterval - (now - lastRequestTs));
  if (wait > 0) {
    await new Promise((r) => setTimeout(r, wait));
  }
  lastRequestTs = Date.now();
  return fn();
}
