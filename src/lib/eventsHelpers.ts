import type { EventoFixo, POI } from '../types';

export interface EventoDescoberto {
  id: string;
  nome: string;
  data: string; // YYYY-MM-DD
  horaInicio: string; // HH:MM
  inicioMin: number;
  duracaoMin: number;
  local: string;
  endereco: string;
  lat: number;
  lng: number;
  tipo: EventoFixo['tipo'];
  liga?: string;
  descricao?: string;
  url?: string;
  fonteTitulo?: string;
}

export interface RawGroundedEvent {
  nome?: unknown;
  data?: unknown;
  horaInicio?: unknown;
  duracaoMin?: unknown;
  local?: unknown;
  tipo?: unknown;
  liga?: unknown;
  descricao?: unknown;
  url?: unknown;
}

export interface GroundingSource {
  titulo: string;
  url: string;
}

export function parseClockHHMM(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function normalizeEventType(raw: unknown, liga?: string, nome?: string): EventoFixo['tipo'] {
  const text = `${String(raw ?? '')} ${liga ?? ''} ${nome ?? ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/esport|sport|nba|nhl|mlb|mls|nfl|futebol|soccer|basquet|hockey|hoquei|baseball|beisebol|brasileir|libertadores|champions|premier|liga|tenis|tennis|f1/.test(text)) {
    return 'esporte';
  }
  if (/teatro|theatre|theater|musical|opera|ballet|espetacul/.test(text)) {
    return 'teatro';
  }
  if (/show|concert|musica|music|festival|turne|tour/.test(text)) {
    return 'show';
  }
  return 'evento';
}

export function defaultEventDurationMin(tipo: EventoFixo['tipo'], liga?: string): number {
  const l = (liga ?? '').toLowerCase();
  if (/mlb|baseball|beisebol/.test(l)) return 180;
  if (tipo === 'esporte') return 165;
  if (tipo === 'teatro') return 135;
  if (tipo === 'show') return 150;
  return 120;
}

export function extractJsonFromGroundedText(rawText: string): RawGroundedEvent[] {
  if (!rawText?.trim()) return [];
  const trimmed = rawText.trim();
  const candidates: string[] = [];

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(trimmed);

  for (const snippet of candidates) {
    try {
      const parsed = JSON.parse(snippet) as { eventos?: unknown } | unknown[];
      if (Array.isArray(parsed)) return parsed as RawGroundedEvent[];
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { eventos?: unknown }).eventos)) {
        return (parsed as { eventos: RawGroundedEvent[] }).eventos;
      }
    } catch {
      continue;
    }
  }
  return [];
}

export function sanitizeGroundedEvents(
  rawEvents: RawGroundedEvent[],
  dataInicio: string,
  dataFim: string,
): Array<{
  nome: string;
  data: string;
  horaInicio: string;
  inicioMin: number;
  duracaoMin: number;
  local: string;
  tipo: EventoFixo['tipo'];
  liga?: string;
  descricao?: string;
  url?: string;
}> {
  const seen = new Set<string>();
  const out: Array<{
    nome: string;
    data: string;
    horaInicio: string;
    inicioMin: number;
    duracaoMin: number;
    local: string;
    tipo: EventoFixo['tipo'];
    liga?: string;
    descricao?: string;
    url?: string;
  }> = [];

  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') continue;
    const nome = typeof item.nome === 'string' ? item.nome.trim().slice(0, 120) : '';
    const data = typeof item.data === 'string' ? item.data.trim() : '';
    const horaRaw = typeof item.horaInicio === 'string' ? item.horaInicio.trim() : '';
    const local = typeof item.local === 'string' ? item.local.trim().slice(0, 120) : '';

    if (nome.length < 3 || local.length < 2) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
    if (data < dataInicio || data > dataFim) continue;

    const inicioMin = parseClockHHMM(horaRaw);
    if (inicioMin === null) continue;
    const horaInicio = `${String(Math.floor(inicioMin / 60)).padStart(2, '0')}:${String(inicioMin % 60).padStart(2, '0')}`;

    const liga = typeof item.liga === 'string' && item.liga.trim() ? item.liga.trim().slice(0, 40) : undefined;
    const tipo = normalizeEventType(item.tipo, liga, nome);
    const rawDur = typeof item.duracaoMin === 'number' && Number.isFinite(item.duracaoMin)
      ? item.duracaoMin
      : defaultEventDurationMin(tipo, liga);
    const duracaoMin = Math.max(60, Math.min(240, Math.round(rawDur)));

    const descricao = typeof item.descricao === 'string' && item.descricao.trim()
      ? item.descricao.trim().slice(0, 180)
      : undefined;

    let url: string | undefined;
    if (typeof item.url === 'string' && /^https?:\/\//i.test(item.url.trim())) {
      url = item.url.trim();
    }

    const nameSlug = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 28);
    // Evita que múltiplas sessões do mesmo espetáculo (ex.: Cirque du Soleil 12h, 15h, 20h) ocupem todas as vagas
    const dedupeKey = tipo === 'esporte' ? `${data}|${nameSlug}` : nameSlug;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    out.push({
      nome,
      data,
      horaInicio,
      inicioMin,
      duracaoMin,
      local,
      tipo,
      ...(liga ? { liga } : {}),
      ...(descricao ? { descricao } : {}),
      ...(url ? { url } : {}),
    });
  }

  return out.sort((a, b) => a.data.localeCompare(b.data) || a.inicioMin - b.inicioMin);
}

export function criarPoiDeEvento(
  evento: EventoDescoberto,
  opcoes?: { obrigatoria?: boolean },
): POI {
  const categoria =
    evento.tipo === 'esporte'
      ? evento.liga ? `Esporte · ${evento.liga}` : 'Evento esportivo'
      : evento.tipo === 'teatro'
        ? 'Teatro e Espetáculo'
        : evento.tipo === 'show'
          ? 'Show e Música'
          : 'Evento';

  const papel =
    evento.tipo === 'esporte'
      ? `Jogo · ${evento.horaInicio}`
      : `Evento · ${evento.horaInicio}`;

  return {
    id: evento.id,
    nome: evento.nome,
    categoria,
    subtipo: evento.tipo,
    grupo: 'atracao',
    lat: evento.lat,
    lng: evento.lng,
    endereco: evento.endereco || evento.local,
    tempoVisitaMin: evento.duracaoMin,
    fonte: 'osm',
    destaque: 60,
    iconePrincipal: true,
    papel,
    motivo:
      evento.descricao ||
      `${evento.local} (${evento.horaInicio}) — confirme ingressos e horários oficiais antes de ir.`,
    refeicao: 'nenhuma',
    obrigatoria: opcoes?.obrigatoria ?? false,
    eventoFixo: {
      data: evento.data,
      inicioMin: evento.inicioMin,
      duracaoMin: evento.duracaoMin,
      tipo: evento.tipo,
      ...(evento.liga ? { liga: evento.liga } : {}),
      arena: evento.local,
      ...(evento.url ? { url: evento.url } : {}),
    },
  };
}
