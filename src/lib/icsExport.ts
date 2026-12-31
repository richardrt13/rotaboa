import tzlookup from '@photostructure/tz-lookup';
import type { CidadeSelecionada, OrigemSelecionada, ParadaComHorario, ResultadoViagem } from '../types';

export interface IcsExportOptions {
  viagem: ResultadoViagem;
  cidade?: CidadeSelecionada | null;
  origem?: OrigemSelecionada | null;
  timeZone?: string;
  now?: Date;
}

export interface IcsBuildResult {
  ics: string;
  timeZone: string;
  fileName: string;
  eventCount: number;
}

export function resolveDestinationTimeZone(
  viagem: ResultadoViagem,
  cidade?: CidadeSelecionada | null,
  origem?: OrigemSelecionada | null,
  explicitTimeZone?: string,
): string {
  if (explicitTimeZone?.trim()) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: explicitTimeZone.trim() });
      return explicitTimeZone.trim();
    } catch {
      // ignora fuso explicito invalido e usa coordenadas
    }
  }
  const firstStop = viagem.dias.flatMap((d) => d.paradasComHorario)[0];
  const point = firstStop
    ? { lat: firstStop.lat, lng: firstStop.lng }
    : cidade
      ? { lat: cidade.lat, lng: cidade.lng }
      : origem
        ? { lat: origem.lat, lng: origem.lng }
        : null;
  if (point && Number.isFinite(point.lat) && Number.isFinite(point.lng)) {
    try {
      const tz = tzlookup(point.lat, point.lng);
      if (tz) return tz;
    } catch {
      // fallback abaixo
    }
  }
  return 'UTC';
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * RFC 5545 line folding: máximo de 75 octetos UTF-8 por linha,
 * sem partir caracteres multi-byte.
 */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > limit && current.length > 0) {
      parts.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
      limit = 75;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) parts.push(current);
  return parts.join('\r\n');
}

function pad2(n: number): string {
  return String(Math.trunc(n)).padStart(2, '0');
}

function formatOffset(offsetMin: number): string {
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(offsetMin));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${pad2(h)}${pad2(m)}`;
}

function partsForInstant(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

function offsetMinutesAt(date: Date, timeZone: string): number {
  const p = partsForInstant(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

function tzAbbreviationAt(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(date);
    const abbr = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (abbr && /^[A-Za-z0-9+\-]+$/.test(abbr)) return abbr;
  } catch {
    // ignore
  }
  return formatOffset(offsetMinutesAt(date, timeZone));
}

function formatLocalParts(p: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}): string {
  return `${p.year}${pad2(p.month)}${pad2(p.day)}T${pad2(p.hour)}${pad2(p.minute)}${pad2(p.second)}`;
}

function formatUtcStamp(date: Date): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}

function findTransitionMs(startMs: number, endMs: number, timeZone: string): number {
  const startOff = offsetMinutesAt(new Date(startMs), timeZone);
  let lo = startMs;
  let hi = endMs;
  while (hi - lo > 60_000) {
    const mid = Math.floor((lo + hi) / 2 / 60_000) * 60_000;
    if (offsetMinutesAt(new Date(mid), timeZone) === startOff) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

function buildVTimezone(timeZone: string, years: number[]): string[] {
  if (timeZone === 'UTC') {
    return [
      'BEGIN:VTIMEZONE',
      'TZID:UTC',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0000',
      'TZOFFSETTO:+0000',
      'TZNAME:UTC',
      'END:STANDARD',
      'END:VTIMEZONE',
    ];
  }

  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const startMs = Date.UTC(minYear, 0, 1, 0, 0, 0);
  const endMs = Date.UTC(maxYear + 1, 0, 1, 0, 0, 0);
  const stepMs = 86_400_000;

  const transitions: Array<{ atMs: number; fromOff: number; toOff: number }> = [];
  let prevMs = startMs;
  let prevOff = offsetMinutesAt(new Date(prevMs), timeZone);

  for (let ms = startMs + stepMs; ms <= endMs; ms += stepMs) {
    const currOff = offsetMinutesAt(new Date(ms), timeZone);
    if (currOff !== prevOff) {
      const exactMs = findTransitionMs(prevMs, ms, timeZone);
      transitions.push({ atMs: exactMs, fromOff: prevOff, toOff: currOff });
      prevOff = currOff;
    }
    prevMs = ms;
  }

  const lines = ['BEGIN:VTIMEZONE', `TZID:${timeZone}`];

  if (transitions.length === 0) {
    const offStr = formatOffset(offsetMinutesAt(new Date(startMs), timeZone));
    const abbr = tzAbbreviationAt(new Date(startMs), timeZone);
    lines.push(
      'BEGIN:STANDARD',
      `DTSTART:${minYear}0101T000000`,
      `TZOFFSETFROM:${offStr}`,
      `TZOFFSETTO:${offStr}`,
      `TZNAME:${abbr}`,
      'END:STANDARD',
      'END:VTIMEZONE',
    );
    return lines;
  }

  const minOffset = Math.min(
    offsetMinutesAt(new Date(startMs), timeZone),
    ...transitions.map((t) => t.toOff),
  );

  // Primeiro bloco para cobrir datas anteriores à primeira transição do intervalo
  const first = transitions[0];
  const initialKind = first.fromOff > minOffset ? 'DAYLIGHT' : 'STANDARD';
  lines.push(
    `BEGIN:${initialKind}`,
    `DTSTART:${minYear}0101T000000`,
    `TZOFFSETFROM:${formatOffset(first.fromOff)}`,
    `TZOFFSETTO:${formatOffset(first.fromOff)}`,
    `TZNAME:${tzAbbreviationAt(new Date(startMs), timeZone)}`,
    `END:${initialKind}`,
  );

  for (const t of transitions) {
    const kind = t.toOff > t.fromOff ? 'DAYLIGHT' : 'STANDARD';
    // Em RFC 5545, DTSTART da transição é expresso no horário local imediatamente ANTERIOR à mudança
    const localBefore = partsForInstant(new Date(t.atMs - 60_000), timeZone);
    const localOnset = {
      ...localBefore,
      minute: localBefore.minute + 1,
      second: 0,
    };
    const onsetDate = new Date(
      Date.UTC(
        localOnset.year,
        localOnset.month - 1,
        localOnset.day,
        localOnset.hour,
        localOnset.minute,
        0,
      ),
    );
    const onsetParts = {
      year: onsetDate.getUTCFullYear(),
      month: onsetDate.getUTCMonth() + 1,
      day: onsetDate.getUTCDate(),
      hour: onsetDate.getUTCHours(),
      minute: onsetDate.getUTCMinutes(),
      second: 0,
    };
    lines.push(
      `BEGIN:${kind}`,
      `DTSTART:${formatLocalParts(onsetParts)}`,
      `TZOFFSETFROM:${formatOffset(t.fromOff)}`,
      `TZOFFSETTO:${formatOffset(t.toOff)}`,
      `TZNAME:${tzAbbreviationAt(new Date(t.atMs), timeZone)}`,
      `END:${kind}`,
    );
  }

  lines.push('END:VTIMEZONE');
  return lines;
}

function addMinutesToDateISO(dateISO: string, totalMinutes: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const wholeMinutes = Math.round(totalMinutes);
  const dayOffset = Math.floor(wholeMinutes / 1440);
  const minuteOfDay = ((wholeMinutes % 1440) + 1440) % 1440;
  const hh = Math.floor(minuteOfDay / 60);
  const mm = minuteOfDay % 60;
  const dt = new Date(Date.UTC(y, m - 1, d + dayOffset, hh, mm, 0));
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}T${pad2(dt.getUTCHours())}${pad2(dt.getUTCMinutes())}00`;
}

function stopSummary(stop: ParadaComHorario): string {
  const prefixo =
    stop.refeicao === 'almoco'
      ? 'Almoço: '
      : stop.refeicao === 'jantar'
        ? 'Jantar: '
        : stop.refeicao === 'cafe'
          ? 'Café: '
          : '';
  return `${prefixo}${stop.nome}`;
}

function stopDescription(stop: ParadaComHorario, diaNumero: number, diaTitulo: string): string {
  const lines: string[] = [
    `Dia ${diaNumero} — ${diaTitulo}`,
    `Categoria: ${stop.categoria}`,
    `Duração prevista: ${stop.tempoVisitaMin} min`,
  ];
  if (stop.obrigatoria) lines.push('Parada obrigatória');
  if (stop.tempoDeslocamentoMin > 0) {
    const km = (stop.distanciaTrechoM / 1000).toFixed(1);
    lines.push(`Deslocamento anterior: ${stop.tempoDeslocamentoMin} min (${km} km)`);
  }
  if (stop.motivo) lines.push(`Motivo: ${stop.motivo}`);
  if (stop.conferirHorarioFeriado) lines.push('Aviso: confira o horário no feriado.');
  if (stop.horarioDesconhecido) lines.push('Aviso: horário de funcionamento desconhecido.');
  return lines.join('\n');
}

function slugifyFileName(raw: string): string {
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `rotaboa-${normalized || 'roteiro'}.ics`;
}

export function buildTripIcs(options: IcsExportOptions): IcsBuildResult {
  const { viagem, cidade, origem } = options;
  const now = options.now ?? new Date();
  const timeZone = resolveDestinationTimeZone(viagem, cidade, origem, options.timeZone);
  const dtStamp = formatUtcStamp(now);

  const years = Array.from(
    new Set(
      viagem.dias
        .map((d) => Number(d.data.split('-')[0]))
        .filter((y) => Number.isFinite(y) && y >= 1970),
    ),
  );
  if (years.length === 0) years.push(now.getUTCFullYear());

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RotaBoa//Roteiro de Viagem//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(viagem.tituloViagem)}`,
    `X-WR-TIMEZONE:${timeZone}`,
    ...buildVTimezone(timeZone, years),
  ];

  let eventCount = 0;

  for (const dia of viagem.dias) {
    for (const stop of dia.paradasComHorario) {
      const startLocal = addMinutesToDateISO(dia.data, stop.chegadaMin);
      const endMin = Math.max(stop.chegadaMin + 15, stop.saidaMin);
      const endLocal = addMinutesToDateISO(dia.data, endMin);
      const safePoiId = stop.poiId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || String(stop.ordem);
      const uid = `${viagem.id}-d${dia.numeroDia}-s${stop.ordem}-${safePoiId}@rotaboa`;
      const location = stop.endereco?.trim() ? stop.endereco : stop.nome;

      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART;TZID=${timeZone}:${startLocal}`,
        `DTEND;TZID=${timeZone}:${endLocal}`,
        `SUMMARY:${escapeIcsText(stopSummary(stop))}`,
        `LOCATION:${escapeIcsText(location)}`,
        `DESCRIPTION:${escapeIcsText(stopDescription(stop, dia.numeroDia, dia.titulo))}`,
        `GEO:${stop.lat.toFixed(6)};${stop.lng.toFixed(6)}`,
        'STATUS:CONFIRMED',
        'END:VEVENT',
      );
      eventCount++;
    }
  }

  lines.push('END:VCALENDAR');
  const ics = `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
  const fileName = slugifyFileName(cidade?.nome || viagem.tituloViagem);

  return { ics, timeZone, fileName, eventCount };
}

export function downloadIcsFile(result: IcsBuildResult): void {
  const blob = new Blob([result.ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = result.fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
