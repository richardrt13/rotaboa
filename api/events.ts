import { ipRateLimit, clientIp } from './_lib/ipRateLimit.js';
import { nominatimCacheGet, nominatimCacheSet, nominatimRateLimited } from './_lib/nominatimCache.js';
import { eventsCacheGet, eventsCacheSet } from './_lib/eventsCache.js';
import {
  extractJsonFromGroundedText,
  sanitizeGroundedEvents,
  type EventoDescoberto,
  type GroundingSource,
} from '../src/lib/eventsHelpers.js';

interface VercelLikeReq {
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeRes {
  status: (code: number) => VercelLikeRes;
  json: (body: unknown) => unknown;
}

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
}

const EXTRACT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

const MONTHS_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTHS_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

const EVENTS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    eventos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nome: { type: 'STRING' },
          data: { type: 'STRING' },
          horaInicio: { type: 'STRING' },
          duracaoMin: { type: 'INTEGER' },
          local: { type: 'STRING' },
          tipo: { type: 'STRING' },
          liga: { type: 'STRING' },
          descricao: { type: 'STRING' },
          url: { type: 'STRING' },
        },
        required: ['nome', 'data', 'horaInicio', 'local', 'tipo'],
      },
    },
  },
  required: ['eventos'],
};

function getParam(req: VercelLikeReq, key: string): string | undefined {
  const val = req.query?.[key];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function tavilySearch(apiKey: string, query: string, maxResults = 7): Promise<TavilyResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: maxResults,
        include_answer: false,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const errText = await resp.text();
      console.warn(`[events] Tavily HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      return [];
    }
    const data = (await resp.json()) as { results?: TavilyResult[] };
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    clearTimeout(timer);
    return [];
  }
}

async function geocodeVenue(
  local: string,
  cidade: string,
  centerLat: number,
  centerLng: number,
  escopo: 'cidade' | 'estado' = 'cidade',
): Promise<{ lat: number; lng: number; endereco: string } | null> {
  const maxDistM = escopo === 'estado' ? 450000 : 45000;
  const cacheKey = `ev-venue-v2|${escopo}|${normKey(local)}|${normKey(cidade)}`;
  const cached = nominatimCacheGet(cacheKey);
  if (cached) {
    if (haversineM(centerLat, centerLng, cached.lat, cached.lon) > maxDistM) return null;
    const endereco = (cached.display_name ?? '').split(',').map((s) => s.trim()).slice(0, 3).join(', ');
    return { lat: cached.lat, lng: cached.lon, endereco: endereco || local };
  }

  const params = new URLSearchParams({
    q: `${local}, ${cidade}`,
    format: 'jsonv2',
    limit: '3',
    addressdetails: '1',
  });
  if (escopo === 'cidade') {
    const latDelta = 0.45;
    const lngDelta = 0.55;
    const viewbox = [
      (centerLng - lngDelta).toFixed(4),
      (centerLat + latDelta).toFixed(4),
      (centerLng + lngDelta).toFixed(4),
      (centerLat - latDelta).toFixed(4),
    ].join(',');
    params.set('viewbox', viewbox);
    params.set('bounded', '1');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await nominatimRateLimited(async () =>
      fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
        headers: {
          'User-Agent': 'RotaBoa/1.0 (+https://rotaboa-rust.vercel.app)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      }),
    );
    clearTimeout(timer);
    if (!resp.ok) return null;
    const arr = (await resp.json()) as Array<{ lat?: string; lon?: string; display_name?: string; type?: string }>;
    const first = Array.isArray(arr) ? arr[0] : null;
    if (!first) return null;
    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (haversineM(centerLat, centerLng, lat, lng) > maxDistM) return null;

    nominatimCacheSet(cacheKey, {
      lat,
      lon: lng,
      display_name: first.display_name ?? local,
      type: first.type ?? 'venue',
    });
    const endereco = (first.display_name ?? '').split(',').map((s) => s.trim()).slice(0, 3).join(', ');
    return { lat, lng, endereco: endereco || local };
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function buildSearchQueries(cidade: string, dataInicio: string, dataFim: string, pais?: string): string[] {
  const [yStr, mStr] = dataInicio.split('-');
  const monthIdx = Math.max(0, Math.min(11, Number(mStr) - 1));
  const monthEn = MONTHS_EN[monthIdx];
  const monthPt = MONTHS_PT[monthIdx];
  const isPt = pais?.toUpperCase() === 'BR' || pais?.toUpperCase() === 'PT';

  if (isPt) {
    return [
      `jogos futebol ${cidade} ${monthPt} ${yStr} calendário estádio horário ${dataInicio} ${dataFim}`,
      `shows eventos teatro ${cidade} ${monthPt} ${yStr} agenda ingressos`,
    ];
  }

  return [
    `${cidade} home games schedule ${monthEn} ${yStr} NBA NHL MLB MLS football soccer arena`,
    `${cidade} concerts shows theatre events ${monthEn} ${yStr} ${dataInicio} ${dataFim}`,
  ];
}

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  const ip = clientIp(req);
  const limit = ipRateLimit(ip, { scope: 'events', maxRequests: 25 });
  if (!limit.allowed) {
    return res.status(429).json({
      error: 'Muitas buscas de eventos. Tente novamente em instantes.',
      resetInSec: limit.resetInSec,
    });
  }

  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.VITE_GOOGLE_GEMINI)?.trim();
  if (!tavilyKey || !geminiKey) {
    return res.status(200).json({ eventos: [], fontes: [], disponivel: false });
  }

  const cidade = getParam(req, 'cidade')?.trim() ?? '';
  const dataInicio = getParam(req, 'inicio')?.trim() ?? '';
  const dataFim = getParam(req, 'fim')?.trim() ?? '';
  const pais = getParam(req, 'pais')?.trim() ?? '';
  const escopo: 'cidade' | 'estado' = getParam(req, 'escopo') === 'estado' ? 'estado' : 'cidade';
  const lat = Number(getParam(req, 'lat'));
  const lng = Number(getParam(req, 'lng'));

  if (!cidade || !/^\d{4}-\d{2}-\d{2}$/.test(dataInicio) || !/^\d{4}-\d{2}-\d{2}$/.test(dataFim)) {
    return res.status(400).json({ error: 'Informe cidade, inicio e fim (YYYY-MM-DD).' });
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Parâmetros lat e lng são obrigatórios.' });
  }

  const cacheKey = `v1|${normKey(cidade)}|${dataInicio}|${dataFim}`;
  const cached = eventsCacheGet(cacheKey);
  if (cached) {
    return res.status(200).json({
      eventos: cached.eventos,
      fontes: cached.fontes,
      disponivel: true,
      modelo: cached.modelo,
      cache: true,
    });
  }

  const queries = buildSearchQueries(cidade, dataInicio, dataFim, pais);
  const searchBatches = await Promise.all(queries.map((q) => tavilySearch(tavilyKey, q, 7)));
  const seenUrls = new Set<string>();
  const snippets: Array<{ title: string; url: string; content: string }> = [];

  for (const batch of searchBatches) {
    for (const item of batch) {
      const url = item.url?.trim() ?? '';
      const content = item.content?.trim() ?? '';
      if (!url || !content || seenUrls.has(url)) continue;
      seenUrls.add(url);
      snippets.push({
        title: (item.title ?? '').trim().slice(0, 120),
        url,
        content: content.slice(0, 750),
      });
    }
  }

  if (snippets.length === 0) {
    return res.status(200).json({ eventos: [], fontes: [], disponivel: true });
  }

  const fontes: GroundingSource[] = snippets
    .slice(0, 6)
    .map((s) => ({ titulo: s.title || 'Fonte web', url: s.url }));

  const extractPrompt = `Você é um extrator rigoroso de agenda de eventos reais.
Analise EXCLUSIVAMENTE os resultados de pesquisa abaixo sobre ${cidade} e extraia jogos esportivos (NBA, NHL, MLB, MLS, futebol, etc.), shows, musicais ou teatro que aconteçam EM ${cidade} entre ${dataInicio} e ${dataFim}.

REGRAS RÍGIDAS:
- Extraia SOMENTE eventos explicitamente confirmados nos trechos abaixo, com data dentro de ${dataInicio} a ${dataFim}.
- NUNCA invente jogos, datas, adversários ou horários que não estejam nos trechos.
- Para jogos esportivos, inclua SOMENTE partidas disputadas EM CASA em ${cidade} (descarte jogos fora de casa).
- Converta horários para o fuso LOCAL de ${cidade} no formato HH:MM (24h). Se o trecho mencionar um jogo confirmado na data mas sem hora explícita, use "19:30" para jogos noturnos/shows ou "16:00" para fim de semana e mencione na descrição "confira o horário oficial".
- Em "local", coloque o nome oficial do estádio, arena ou casa de show (ex.: "Scotiabank Arena", "Rogers Centre", "Maracanã", "Allianz Parque").
- Em "url", copie a URL exata do resultado que confirmou aquele evento.
- Se nenhum evento confirmado estiver dentro de ${dataInicio} a ${dataFim}, retorne {"eventos": []}.

RESULTADOS DE PESQUISA:
${JSON.stringify(snippets.slice(0, 12))}`;

  let rawText = '';
  let modelUsed = '';

  for (const model of EXTRACT_MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: extractPrompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
            responseSchema: EVENTS_SCHEMA,
          },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const errText = await resp.text();
        console.warn(`[events] ${model} HTTP ${resp.status}: ${errText.slice(0, 200)}`);
        continue;
      }
      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const text = [...parts].reverse().find((p) => !p.thought && typeof p.text === 'string')?.text ?? '';
      if (text.trim()) {
        rawText = text;
        modelUsed = `tavily+${model}`;
        break;
      }
    } catch {
      clearTimeout(timer);
    }
  }

  if (!rawText) {
    return res.status(200).json({ eventos: [], fontes, disponivel: true });
  }

  const parsed = extractJsonFromGroundedText(rawText);
  const sanitized = sanitizeGroundedEvents(parsed, dataInicio, dataFim).slice(0, 6);

  const eventos: EventoDescoberto[] = [];
  for (const ev of sanitized) {
    const geo = await geocodeVenue(ev.local, cidade, lat, lng, escopo);
    if (!geo) continue;
    const safeSlug = normKey(`${ev.data}-${ev.nome}`).replace(/\s+/g, '-').slice(0, 40);
    const matchingSource = fontes.find((f) => f.url === ev.url) ?? fontes[0];
    eventos.push({
      id: `ev-${safeSlug}`,
      nome: ev.nome,
      data: ev.data,
      horaInicio: ev.horaInicio,
      inicioMin: ev.inicioMin,
      duracaoMin: ev.duracaoMin,
      local: ev.local,
      endereco: geo.endereco,
      lat: geo.lat,
      lng: geo.lng,
      tipo: ev.tipo,
      ...(ev.liga ? { liga: ev.liga } : {}),
      ...(ev.descricao ? { descricao: ev.descricao } : {}),
      ...(ev.url ? { url: ev.url } : matchingSource ? { url: matchingSource.url } : {}),
      ...(matchingSource ? { fonteTitulo: matchingSource.titulo } : {}),
    });
  }

  eventsCacheSet(cacheKey, { eventos, fontes, modelo: modelUsed });
  console.info(
    `[events] ${cidade} (${dataInicio}..${dataFim}) via ${modelUsed}: ${snippets.length} snippets -> ${eventos.length} eventos`,
  );

  return res.status(200).json({
    eventos,
    fontes,
    disponivel: true,
    modelo: modelUsed,
  });
}
