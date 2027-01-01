import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const CACHE_DIR = '/tmp/rotaboa-events';
const CACHE_FILE = join(CACHE_DIR, 'cache.json');
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

export interface CachedEventsPayload {
  eventos: unknown[];
  fontes: Array<{ titulo: string; url: string }>;
  modelo?: string;
  ts: number;
}

let cacheMap: Map<string, CachedEventsPayload> | null = null;

function loadCache(): Map<string, CachedEventsPayload> {
  if (cacheMap) return cacheMap;
  cacheMap = new Map();
  try {
    if (existsSync(CACHE_FILE)) {
      const raw = readFileSync(CACHE_FILE, 'utf-8');
      const arr = JSON.parse(raw) as Array<{ key: string; value: CachedEventsPayload }>;
      const now = Date.now();
      for (const { key, value } of arr) {
        if (now - value.ts < CACHE_TTL_MS) {
          cacheMap.set(key, value);
        }
      }
    }
  } catch {
    // ignora cache corrompido
  }
  return cacheMap;
}

function saveCache(map: Map<string, CachedEventsPayload>): void {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    const arr = Array.from(map.entries()).slice(-60).map(([key, value]) => ({ key, value }));
    writeFileSync(CACHE_FILE, JSON.stringify(arr));
  } catch {
    // ignora falha de escrita em ambiente read-only
  }
}

export function eventsCacheGet(key: string): CachedEventsPayload | null {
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

export function eventsCacheSet(key: string, value: Omit<CachedEventsPayload, 'ts'>): void {
  const map = loadCache();
  map.set(key, { ...value, ts: Date.now() });
  saveCache(map);
}
