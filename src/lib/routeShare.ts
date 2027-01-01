import type {
  CidadeSelecionada,
  OrigemSelecionada,
  POI,
  ParadaComHorario,
  ResultadoRota,
  ResultadoViagem,
} from '../types';

export const SHARE_HASH_KEY = 'r';
export const SHARE_QUERY_KEY = 's';

export interface ShareableRouteState {
  cidade: CidadeSelecionada | null;
  origem: OrigemSelecionada | null;
  dataChegada: string;
  horaChegada: string;
  dataPartida: string;
  horaPartida: string;
  retornaOrigem: boolean;
  preferencia: string;
  resultadoViagem: ResultadoViagem;
  diaAtivoIdx: number;
  lugaresObrigatorios?: POI[];
}

export interface DecodedShareState {
  cidade: CidadeSelecionada | null;
  origem: OrigemSelecionada | null;
  dataChegada: string;
  horaChegada: string;
  dataPartida: string;
  horaPartida: string;
  retornaOrigem: boolean;
  preferencia: string;
  resultadoViagem: ResultadoViagem;
  diaAtivoIdx: number;
  pois: POI[];
  lugaresObrigatorios: POI[];
}

interface CompactStop {
  id: string;
  n: string;
  c: string;
  g?: 'a' | 'g';
  e?: string;
  la: number;
  ln: number;
  o: number;
  cm: number;
  sm: number;
  cf: string;
  sf: string;
  tv: number;
  td: number;
  dt: number;
  pa?: string;
  mo?: string;
  hg?: 1;
  rf?: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
  ob?: 1;
  ef?: { d: string; i: number; du: number; t: 'esporte' | 'show' | 'teatro' | 'evento'; l?: string; a?: string; u?: string };
  ch?: 1;
  hd?: 1;
  ab?: string;
  fe?: string;
  oh?: string;
  ps?: string;
  es?: string;
}

interface CompactDay {
  id: string;
  nd: number;
  d: string;
  rd: string;
  td: 'unico' | 'chegada' | 'cheio' | 'partida';
  hi: string;
  hf: string;
  ti: string;
  rs: string;
  ci: 1 | 0;
  mi?: string;
  tt: number;
  tdt: number;
  tvt: number;
  dm: number;
  tr: number;
  dr: number;
  ro: 1 | 0;
  fp: 'osm' | 'mapbox';
  ft: 'ors_directions' | 'estimativa_linear';
  s: CompactStop[];
  tl?: Array<[number, number]>;
}

interface CompactPayload {
  v: 1;
  c?: { n: string; nc: string; la: number; ln: number; p?: string; e?: string; s?: 'e' };
  o?: { n: string; la: number; ln: number };
  dc: string;
  hc: string;
  dp: string;
  hp: string;
  ro: 1 | 0;
  pr?: string;
  di: number;
  tv: string;
  rv: string;
  cp: 1 | 0;
  mi?: string;
  fp: 'osm' | 'mapbox';
  av?: string;
  id: string;
  d: CompactDay[];
}

function roundCoord(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(raw: string): Uint8Array {
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressBytes(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    await writer.write(new Uint8Array(input));
    await writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function decompressBytes(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(input));
    await writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export function toCompactPayload(state: ShareableRouteState): CompactPayload {
  const trip = state.resultadoViagem;
  return {
    v: 1,
    ...(state.cidade
      ? {
          c: {
            n: state.cidade.nome,
            nc: state.cidade.nomeCompleto,
            la: roundCoord(state.cidade.lat),
            ln: roundCoord(state.cidade.lng),
            ...(state.cidade.pais ? { p: state.cidade.pais } : {}),
            ...(state.cidade.estado ? { e: state.cidade.estado } : {}),
            ...(state.cidade.escopo === 'estado' ? { s: 'e' as const } : {}),
          },
        }
      : {}),
    ...(state.origem
      ? {
          o: {
            n: state.origem.nome,
            la: roundCoord(state.origem.lat),
            ln: roundCoord(state.origem.lng),
          },
        }
      : {}),
    dc: state.dataChegada,
    hc: state.horaChegada,
    dp: state.dataPartida,
    hp: state.horaPartida,
    ro: state.retornaOrigem ? 1 : 0,
    ...(state.preferencia ? { pr: state.preferencia } : {}),
    di: state.diaAtivoIdx,
    id: trip.id,
    tv: trip.tituloViagem,
    rv: trip.resumoViagem,
    cp: trip.curadoPorIA ? 1 : 0,
    ...(trip.modeloIA ? { mi: trip.modeloIA } : {}),
    fp: trip.fontePois,
    ...(trip.aviso ? { av: trip.aviso } : {}),
    d: trip.dias.map((day) => ({
      id: day.id,
      nd: day.numeroDia,
      d: day.data,
      rd: day.rotuloDia,
      td: day.tipoDia,
      hi: day.horaInicio,
      hf: day.horaFim,
      ti: day.titulo,
      rs: day.resumo,
      ci: day.curadoPorIA ? 1 : 0,
      ...(day.modeloIA ? { mi: day.modeloIA } : {}),
      tt: Math.round(day.tempoTotalMin),
      tdt: Math.round(day.tempoDeslocamentoTotalMin),
      tvt: Math.round(day.tempoVisitaTotalMin),
      dm: Math.round(day.distanciaTotalM),
      tr: Math.round(day.tempoRetornoMin),
      dr: Math.round(day.distanciaRetornoM),
      ro: day.retornaOrigem ? 1 : 0,
      fp: day.fontePois,
      ft: day.fonteTrajeto,
      ...(day.tempoLivre && day.tempoLivre.length > 0
        ? { tl: day.tempoLivre.map((slot) => [Math.round(slot.inicioMin), Math.round(slot.fimMin)] as [number, number]) }
        : {}),
      s: day.paradasComHorario.map((stop): CompactStop => ({
        id: stop.poiId,
        n: stop.nome,
        c: stop.categoria,
        ...(stop.grupo ? { g: stop.grupo === 'gastronomia' ? 'g' : 'a' } : {}),
        ...(stop.endereco ? { e: stop.endereco } : {}),
        la: roundCoord(stop.lat),
        ln: roundCoord(stop.lng),
        o: stop.ordem,
        cm: Math.round(stop.chegadaMin),
        sm: Math.round(stop.saidaMin),
        cf: stop.chegadaFormatada,
        sf: stop.saidaFormatada,
        tv: Math.round(stop.tempoVisitaMin),
        td: Math.round(stop.tempoDeslocamentoMin),
        dt: Math.round(stop.distanciaTrechoM),
        ...(stop.papel ? { pa: stop.papel } : {}),
        ...(stop.motivo ? { mo: stop.motivo } : {}),
        ...(stop.isHiddenGem ? { hg: 1 } : {}),
        ...(stop.refeicao && stop.refeicao !== 'nenhuma' ? { rf: stop.refeicao } : {}),
        ...(stop.obrigatoria ? { ob: 1 } : {}),
        ...(stop.eventoFixo
          ? {
              ef: {
                d: stop.eventoFixo.data,
                i: Math.round(stop.eventoFixo.inicioMin),
                du: Math.round(stop.eventoFixo.duracaoMin),
                t: stop.eventoFixo.tipo,
                ...(stop.eventoFixo.liga ? { l: stop.eventoFixo.liga } : {}),
                ...(stop.eventoFixo.arena ? { a: stop.eventoFixo.arena } : {}),
                ...(stop.eventoFixo.url ? { u: stop.eventoFixo.url } : {}),
              },
            }
          : {}),
        ...(stop.conferirHorarioFeriado ? { ch: 1 } : {}),
        ...(stop.horarioDesconhecido ? { hd: 1 } : {}),
        ...(stop.abre ? { ab: stop.abre } : {}),
        ...(stop.fecha ? { fe: stop.fecha } : {}),
        ...(stop.openingHoursRaw ? { oh: stop.openingHoursRaw } : {}),
        ...(stop.pais ? { ps: stop.pais } : {}),
        ...(stop.estado ? { es: stop.estado } : {}),
      })),
    })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function expandStop(raw: unknown): ParadaComHorario | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.id !== 'string' ||
    typeof raw.n !== 'string' ||
    typeof raw.c !== 'string' ||
    !isFiniteNum(raw.la) ||
    !isFiniteNum(raw.ln) ||
    !isFiniteNum(raw.cm) ||
    !isFiniteNum(raw.sm) ||
    typeof raw.cf !== 'string' ||
    typeof raw.sf !== 'string'
  ) {
    return null;
  }
  const refeicao =
    raw.rf === 'almoco' || raw.rf === 'jantar' || raw.rf === 'cafe' ? raw.rf : 'nenhuma';
  return {
    poiId: raw.id,
    nome: raw.n,
    categoria: raw.c,
    grupo: raw.g === 'g' ? 'gastronomia' : raw.g === 'a' ? 'atracao' : undefined,
    endereco: typeof raw.e === 'string' ? raw.e : '',
    lat: raw.la,
    lng: raw.ln,
    ordem: isFiniteNum(raw.o) ? raw.o : 1,
    chegadaMin: raw.cm,
    saidaMin: raw.sm,
    chegadaFormatada: raw.cf,
    saidaFormatada: raw.sf,
    tempoVisitaMin: isFiniteNum(raw.tv) ? raw.tv : Math.max(15, raw.sm - raw.cm),
    tempoDeslocamentoMin: isFiniteNum(raw.td) ? raw.td : 0,
    distanciaTrechoM: isFiniteNum(raw.dt) ? raw.dt : 0,
    papel: typeof raw.pa === 'string' ? raw.pa : undefined,
    motivo: typeof raw.mo === 'string' ? raw.mo : undefined,
    isHiddenGem: raw.hg === 1,
    refeicao,
    obrigatoria: raw.ob === 1,
    ...(isRecord(raw.ef) &&
    typeof raw.ef.d === 'string' &&
    isFiniteNum(raw.ef.i) &&
    isFiniteNum(raw.ef.du) &&
    (raw.ef.t === 'esporte' || raw.ef.t === 'show' || raw.ef.t === 'teatro' || raw.ef.t === 'evento')
      ? {
          eventoFixo: {
            data: raw.ef.d,
            inicioMin: raw.ef.i,
            duracaoMin: raw.ef.du,
            tipo: raw.ef.t,
            ...(typeof raw.ef.l === 'string' ? { liga: raw.ef.l } : {}),
            ...(typeof raw.ef.a === 'string' ? { arena: raw.ef.a } : {}),
            ...(typeof raw.ef.u === 'string' ? { url: raw.ef.u } : {}),
          },
        }
      : {}),
    conferirHorarioFeriado: raw.ch === 1,
    horarioDesconhecido: raw.hd === 1,
    abre: typeof raw.ab === 'string' ? raw.ab : undefined,
    fecha: typeof raw.fe === 'string' ? raw.fe : undefined,
    openingHoursRaw: typeof raw.oh === 'string' ? raw.oh : undefined,
    pais: typeof raw.ps === 'string' ? raw.ps : undefined,
    estado: typeof raw.es === 'string' ? raw.es : undefined,
  };
}

function expandPayload(raw: unknown): DecodedShareState | null {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.d) || raw.d.length === 0) {
    return null;
  }
  if (
    typeof raw.id !== 'string' ||
    typeof raw.tv !== 'string' ||
    typeof raw.dc !== 'string' ||
    typeof raw.hc !== 'string' ||
    typeof raw.dp !== 'string' ||
    typeof raw.hp !== 'string'
  ) {
    return null;
  }

  const cidade: CidadeSelecionada | null =
    isRecord(raw.c) &&
    typeof raw.c.n === 'string' &&
    typeof raw.c.nc === 'string' &&
    isFiniteNum(raw.c.la) &&
    isFiniteNum(raw.c.ln)
      ? {
          nome: raw.c.n,
          nomeCompleto: raw.c.nc,
          lat: raw.c.la,
          lng: raw.c.ln,
          ...(typeof raw.c.p === 'string' ? { pais: raw.c.p } : {}),
          ...(typeof raw.c.e === 'string' ? { estado: raw.c.e } : {}),
          ...(raw.c.s === 'e' ? { escopo: 'estado' as const } : {}),
        }
      : null;

  const origem: OrigemSelecionada | null =
    isRecord(raw.o) && typeof raw.o.n === 'string' && isFiniteNum(raw.o.la) && isFiniteNum(raw.o.ln)
      ? { nome: raw.o.n, lat: raw.o.la, lng: raw.o.ln }
      : cidade
        ? { nome: cidade.nomeCompleto, lat: cidade.lat, lng: cidade.lng }
        : null;

  const dias: ResultadoRota[] = [];
  const poiMap = new Map<string, POI>();
  const obrigatoriosMap = new Map<string, POI>();

  for (const dayRaw of raw.d) {
    if (!isRecord(dayRaw) || typeof dayRaw.id !== 'string' || typeof dayRaw.d !== 'string' || !Array.isArray(dayRaw.s)) {
      return null;
    }
    const stops = dayRaw.s.map(expandStop);
    if (stops.some((s) => !s)) return null;
    const paradasComHorario = stops as ParadaComHorario[];
    const retornaOrigem = dayRaw.ro === 1;
    const anchor = origem ?? (paradasComHorario[0] ? { lat: paradasComHorario[0].lat, lng: paradasComHorario[0].lng } : { lat: 0, lng: 0 });
    const polyline = [
      { lat: anchor.lat, lng: anchor.lng },
      ...paradasComHorario.map((s) => ({ lat: s.lat, lng: s.lng })),
      ...(retornaOrigem && paradasComHorario.length > 0 ? [{ lat: anchor.lat, lng: anchor.lng }] : []),
    ];

    const tipoDia =
      dayRaw.td === 'unico' || dayRaw.td === 'chegada' || dayRaw.td === 'partida' ? dayRaw.td : 'cheio';
    const tempoLivre = Array.isArray(dayRaw.tl)
      ? dayRaw.tl
          .filter((slot): slot is [number, number] => Array.isArray(slot) && slot.length === 2 && isFiniteNum(slot[0]) && isFiniteNum(slot[1]))
          .map(([inicioMin, fimMin]) => ({ inicioMin, fimMin }))
      : [];

    for (const stop of paradasComHorario) {
      const poi: POI = {
        id: stop.poiId,
        nome: stop.nome,
        categoria: stop.categoria,
        subtipo: stop.categoria.toLowerCase(),
        grupo: stop.grupo,
        lat: stop.lat,
        lng: stop.lng,
        endereco: stop.endereco,
        tempoVisitaMin: stop.tempoVisitaMin,
        abre: stop.abre,
        fecha: stop.fecha,
        openingHoursRaw: stop.openingHoursRaw,
        pais: stop.pais,
        estado: stop.estado,
        fonte: dayRaw.fp === 'mapbox' ? 'mapbox' : 'osm',
        papel: stop.papel,
        motivo: stop.motivo,
        isHiddenGem: stop.isHiddenGem,
        refeicao: stop.refeicao,
        conferirHorarioFeriado: stop.conferirHorarioFeriado,
        obrigatoria: stop.obrigatoria,
        ...(stop.eventoFixo ? { eventoFixo: stop.eventoFixo } : {}),
      };
      if (!poiMap.has(poi.id)) poiMap.set(poi.id, poi);
      if (stop.obrigatoria && !obrigatoriosMap.has(poi.id)) obrigatoriosMap.set(poi.id, poi);
    }

    dias.push({
      id: dayRaw.id,
      numeroDia: isFiniteNum(dayRaw.nd) ? dayRaw.nd : dias.length + 1,
      data: dayRaw.d,
      rotuloDia: typeof dayRaw.rd === 'string' ? dayRaw.rd : dayRaw.d,
      tipoDia,
      horaInicio: typeof dayRaw.hi === 'string' ? dayRaw.hi : '09:30',
      horaFim: typeof dayRaw.hf === 'string' ? dayRaw.hf : '20:30',
      titulo: typeof dayRaw.ti === 'string' ? dayRaw.ti : `Dia ${dias.length + 1}`,
      resumo: typeof dayRaw.rs === 'string' ? dayRaw.rs : '',
      curadoPorIA: dayRaw.ci === 1,
      ...(typeof dayRaw.mi === 'string' ? { modeloIA: dayRaw.mi } : {}),
      paradasOrdenadas: paradasComHorario.map((s) => s.poiId),
      tempoTotalMin: isFiniteNum(dayRaw.tt) ? dayRaw.tt : 0,
      tempoDeslocamentoTotalMin: isFiniteNum(dayRaw.tdt) ? dayRaw.tdt : 0,
      tempoVisitaTotalMin: isFiniteNum(dayRaw.tvt) ? dayRaw.tvt : 0,
      distanciaTotalM: isFiniteNum(dayRaw.dm) ? dayRaw.dm : 0,
      tempoRetornoMin: isFiniteNum(dayRaw.tr) ? dayRaw.tr : 0,
      distanciaRetornoM: isFiniteNum(dayRaw.dr) ? dayRaw.dr : 0,
      retornaOrigem,
      passos: [],
      polyline,
      rotaViaria: null,
      paradasComHorario,
      tempoLivre,
      fontePois: dayRaw.fp === 'mapbox' ? 'mapbox' : 'osm',
      fonteTrajeto: 'estimativa_linear',
    });
  }

  const maxIdx = Math.max(0, dias.length - 1);
  const diaAtivoIdx = isFiniteNum(raw.di) ? Math.min(maxIdx, Math.max(0, Math.trunc(raw.di))) : 0;

  return {
    cidade,
    origem,
    dataChegada: raw.dc,
    horaChegada: raw.hc,
    dataPartida: raw.dp,
    horaPartida: raw.hp,
    retornaOrigem: raw.ro === 1,
    preferencia: typeof raw.pr === 'string' ? raw.pr : '',
    diaAtivoIdx,
    resultadoViagem: {
      id: raw.id,
      tituloViagem: raw.tv,
      resumoViagem: typeof raw.rv === 'string' ? raw.rv : '',
      curadoPorIA: raw.cp === 1,
      ...(typeof raw.mi === 'string' ? { modeloIA: raw.mi } : {}),
      fontePois: raw.fp === 'mapbox' ? 'mapbox' : 'osm',
      ...(typeof raw.av === 'string' ? { aviso: raw.av } : {}),
      dias,
    },
    pois: Array.from(poiMap.values()),
    lugaresObrigatorios: Array.from(obrigatoriosMap.values()),
  };
}

export function expandCompactPayload(raw: unknown): DecodedShareState | null {
  return expandPayload(raw);
}

export async function encodeShareToken(state: ShareableRouteState): Promise<string> {
  const json = JSON.stringify(toCompactPayload(state));
  const rawBytes = new TextEncoder().encode(json);
  const compressed = await compressBytes(rawBytes);
  if (compressed && compressed.length < rawBytes.length) {
    return `z1.${bytesToBase64Url(compressed)}`;
  }
  return `j1.${bytesToBase64Url(rawBytes)}`;
}

export async function decodeShareToken(token: string): Promise<DecodedShareState | null> {
  try {
    const trimmed = token.trim();
    if (!trimmed) return null;
    let jsonBytes: Uint8Array | null = null;
    if (trimmed.startsWith('z1.')) {
      const decoded = base64UrlToBytes(trimmed.slice(3));
      jsonBytes = await decompressBytes(decoded);
    } else if (trimmed.startsWith('j1.')) {
      jsonBytes = base64UrlToBytes(trimmed.slice(3));
    } else {
      return null;
    }
    if (!jsonBytes) return null;
    const text = new TextDecoder().decode(jsonBytes);
    const parsed: unknown = JSON.parse(text);
    return expandPayload(parsed);
  } catch {
    return null;
  }
}

export async function buildShareUrl(state: ShareableRouteState, baseUrl?: string): Promise<string> {
  const token = await encodeShareToken(state);
  const rawBase = baseUrl ?? (typeof window !== 'undefined' ? window.location.href : 'https://rotaboa.app/');
  const url = new URL(rawBase);
  url.hash = `${SHARE_HASH_KEY}=${token}`;
  return url.toString();
}

export function buildShortShareUrl(shortCode: string, baseUrl?: string): string {
  const rawBase = baseUrl ?? (typeof window !== 'undefined' ? window.location.href : 'https://rotaboa.app/');
  const url = new URL(rawBase);
  url.hash = '';
  url.searchParams.set(SHARE_QUERY_KEY, shortCode);
  return url.toString();
}

export function extractShareCodeFromSearch(search: string): string | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const code = params.get(SHARE_QUERY_KEY)?.trim();
  if (!code || !/^[A-Za-z0-9_-]{6,16}$/.test(code)) return null;
  return code;
}

export function extractShareTokenFromHash(hash: string): string | null {
  if (!hash) return null;
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);
  const token = params.get(SHARE_HASH_KEY);
  return token && token.length > 0 ? token : null;
}

export function clearShareHashFromWindow(): void {
  if (typeof window === 'undefined') return;
  const hasHash = Boolean(extractShareTokenFromHash(window.location.hash));
  const hasQuery = Boolean(extractShareCodeFromSearch(window.location.search));
  if (!hasHash && !hasQuery) return;
  const url = new URL(window.location.href);
  if (hasQuery) url.searchParams.delete(SHARE_QUERY_KEY);
  if (hasHash) url.hash = '';
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}
