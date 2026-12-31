import type { POI } from '../types';
import tzlookup from '@photostructure/tz-lookup';
import { evalOpeningHoursForDay } from './openingHours.ts';
import { penalidadeHorarioClima, type PrevisaoDia } from './weatherPlanning.ts';

export type Refeicao = 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
export type MinutosPorTrecho = (a: POI | null, b: POI | null) => number;

export interface ParadaOtimizada extends POI {
  refeicao: Refeicao;
  inicioMin: number;
  fimMin: number;
}

export interface OpcoesOtimizacao {
  pois: POI[];
  candidatos?: POI[];
  inicioMin: number;
  fimMin: number;
  retornaOrigem: boolean;
  deslocamentoMin: MinutosPorTrecho;
  data?: string;
  previsaoDia?: PrevisaoDia;
}

const JANELAS: Record<Exclude<Refeicao, 'nenhuma'>, [number, number]> = {
  almoco: [690, 840],
  cafe: [900, 1020],
  jantar: [1110, 1230],
};

function resolveTimeZone(lat: number, lng: number): string | undefined {
  try {
    return tzlookup(lat, lng);
  } catch {
    return undefined;
  }
}

function utcMinutesToTimeZoneMinutes(
  year: number,
  month: number,
  day: number,
  utcHours: number,
  timeZone: string | undefined,
  fallbackOffsetHours: number,
): number {
  if (timeZone) {
    try {
      const utcMs = Date.UTC(year, month - 1, day, 0, Math.round(utcHours * 60), 0);
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(utcMs));
      const hour = Number(parts.find((p) => p.type === 'hour')?.value);
      const minute = Number(parts.find((p) => p.type === 'minute')?.value);
      if (Number.isFinite(hour) && Number.isFinite(minute)) {
        return (hour % 24) * 60 + minute;
      }
    } catch {
      // fallback abaixo se o identificador IANA for invalido
    }
  }
  return Math.round((((utcHours + fallbackOffsetHours) % 24) + 24) % 24 * 60);
}

export function porDoSolMinutos(data: string, lat: number, lng: number, timeZone?: string): number {
  const [year, month, day] = data.split('-').map(Number);
  const n = Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 0)) / 86400000);
  const longitudeHour = lng / 15;
  const t = n + (18 - longitudeHour) / 24;
  const M = 0.9856 * t - 3.289;
  const rad = (v: number) => v * Math.PI / 180;
  let L = M + 1.916 * Math.sin(rad(M)) + 0.020 * Math.sin(2 * rad(M)) + 282.634;
  L = (L + 360) % 360;
  let RA = Math.atan(0.91764 * Math.tan(rad(L))) * 180 / Math.PI;
  RA = (RA + 360) % 360;
  RA += Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90;
  RA /= 15;
  const sinDec = 0.39782 * Math.sin(rad(L));
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(rad(90.833)) - sinDec * Math.sin(rad(lat))) / (cosDec * Math.cos(rad(lat)));
  if (cosH >= 1) return 0;
  if (cosH <= -1) return 1439;
  const H = (Math.acos(cosH) * 180 / Math.PI) / 15;
  const utcHours = H + RA - 0.06571 * t - 6.622 - longitudeHour;
  const tz = timeZone?.trim() || resolveTimeZone(lat, lng);
  return utcMinutesToTimeZoneMinutes(year, month, day, utcHours, tz, Math.round(lng / 15));
}

export function redistribuirParadasPorProximidade<T extends { plan: { data: string }; pois: POI[] }>(dias: T[]): T[] {
  if (dias.length < 2) return dias;
  const result = dias.map((dia) => ({ ...dia, pois: [...dia.pois] }));
  const distance = (a: POI, b: POI) => {
    const rad = (n: number) => n * Math.PI / 180;
    const dLat = rad(b.lat - a.lat); const dLng = rad(b.lng - a.lng);
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  };
  for (let dayIdx = 0; dayIdx < result.length; dayIdx++) {
    const day = result[dayIdx];
    for (const poi of [...day.pois]) {
      const closePeers = day.pois.filter((other) => other.id !== poi.id && distance(other, poi) <= 3000);
      if (closePeers.length) continue;
      const options = result.flatMap((target, targetIdx) => {
        if (targetIdx === dayIdx || target.pois.length < 2 || target.pois.length >= 8) return [];
        const center = target.pois.length ? {
          lat: target.pois.reduce((sum, p) => sum + p.lat, 0) / target.pois.length,
          lng: target.pois.reduce((sum, p) => sum + p.lng, 0) / target.pois.length,
        } : null;
        if (!center) return [];
        const meters = distance(poi, { ...poi, ...center });
        if (meters > 5000) return [];
        const opening = poi.openingHoursRaw ? evalOpeningHoursForDay(poi.openingHoursRaw, target.plan.data, poi.pais ?? '', poi.estado ?? '') : null;
        if (opening?.estado === 'fechado') return [];
        return [{ targetIdx, meters }];
      }).sort((a, b) => a.meters - b.meters);
      if (options.length) {
        result[dayIdx].pois = result[dayIdx].pois.filter((item) => item.id !== poi.id);
        result[options[0].targetIdx].pois.push(poi);
      }
    }
  }
  return result;
}

function isSunsetSensitive(poi: POI): boolean {
  const value = `${poi.categoria} ${poi.subtipo}`.toLowerCase();
  return /parque|praia|mirante|viewpoint/.test(value);
}

function comida(poi: POI): boolean {
  return poi.grupo === 'gastronomia';
}

function permutacoes<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutacoes([...items.slice(0, i), ...items.slice(i + 1)]).map((tail) => [item, ...tail]));
}

function calcularOrdem(pois: POI[], options: OpcoesOtimizacao): ParadaOtimizada[] | null {
  let melhor: ParadaOtimizada[] | null = null;
  let melhorCusto = Infinity;
  for (const ordem of permutacoes(pois)) {
    let cursor = options.inicioMin;
    let prev: POI | null = null;
    let custo = 0;
    let comidaAnterior: ParadaOtimizada | null = null;
    let atracaoEntreComidas = false;
    const agenda: ParadaOtimizada[] = [];
    let valida = true;
    for (const poi of ordem) {
      const desloc = options.deslocamentoMin(prev, poi);
      const chegada = cursor + desloc;
      const refeicao = (poi.refeicao ?? 'nenhuma') as Refeicao;
      let inicio = chegada;
      let janelaRefeicao: [number, number] | undefined;
      if (refeicao !== 'nenhuma') {
        const [min, max] = JANELAS[refeicao];
        janelaRefeicao = [min, max];
        if (options.fimMin < min || chegada > max) { valida = false; break; }
        inicio = Math.max(chegada, min);
        if (inicio > max) { valida = false; break; }
      }
      const horarios = poi.openingHoursRaw ? evalOpeningHoursForDay(poi.openingHoursRaw, options.data ?? new Date().toISOString().slice(0, 10), poi.pais ?? '', poi.estado ?? '') : null;
      if (horarios?.estado === 'fechado') { valida = false; break; }
      const duracao = Math.max(15, poi.tempoVisitaMin || 35);
      let fim = inicio + duracao;
      if (horarios?.estado === 'aberto') {
        const fitting = horarios.intervalos.map((intervalo) => {
          const open = parseClock(intervalo.abre) ?? options.inicioMin;
          const close = (parseClock(intervalo.fecha) ?? options.fimMin) + (intervalo.fechaDiaSeguinte ? 1440 : 0);
          const start = Math.max(inicio, open);
          return { start, close };
        }).find((intervalo) => intervalo.start + duracao <= intervalo.close && intervalo.start + duracao <= options.fimMin && (!janelaRefeicao || intervalo.start <= janelaRefeicao[1]));
        if (!fitting) { valida = false; break; }
        inicio = fitting.start;
        fim = inicio + duracao;
      } else {
        const open = poi.abre ? parseClock(poi.abre) : undefined;
        const close = poi.fecha ? parseClock(poi.fecha) : undefined;
        if (open !== undefined) inicio = Math.max(inicio, open);
        fim = inicio + duracao;
        if (close !== undefined && fim > close) { valida = false; break; }
      }
      if (fim > options.fimMin || (janelaRefeicao && inicio > janelaRefeicao[1])) { valida = false; break; }
      if (isSunsetSensitive(poi) && options.data && fim > porDoSolMinutos(options.data, poi.lat, poi.lng)) { valida = false; break; }
      if (comida(poi) && comidaAnterior && (inicio - comidaAnterior.fimMin < 90 || !atracaoEntreComidas)) { valida = false; break; }
      if (comida(poi)) { comidaAnterior = { ...poi, refeicao, inicioMin: inicio, fimMin: fim }; atracaoEntreComidas = false; }
      else if (comidaAnterior) atracaoEntreComidas = true;
      agenda.push({ ...poi, refeicao, inicioMin: inicio, fimMin: fim });
      custo += desloc * 1.15 + (inicio - chegada) * 0.6 + penalidadeHorarioClima(poi, inicio, fim, options.previsaoDia);
      cursor = fim;
      prev = poi;
    }
    if (!valida) continue;
    if (options.retornaOrigem) custo += options.deslocamentoMin(prev, null);
    if (custo < melhorCusto) { melhor = agenda; melhorCusto = custo; }
  }
  return melhor;
}

function parseClock(value: string): number | undefined {
  const [h, m] = value.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : undefined;
}

function priorizarObrigatorias(pois: POI[], limite = 8): POI[] {
  if (pois.length <= limite) return [...pois];
  const obrigatorias = pois.filter((p) => p.obrigatoria);
  const opcionais = pois.filter((p) => !p.obrigatoria);
  return [...obrigatorias, ...opcionais].slice(0, limite);
}

export function otimizarDia(options: OpcoesOtimizacao): ParadaOtimizada[] {
  let selected = priorizarObrigatorias(options.pois, 8);
  const mealsThatCannotStart = (items: POI[]) => items.filter((p) => {
    const refeicao = p.refeicao;
    if (!refeicao || refeicao === 'nenhuma') return false;
    const [, end] = JANELAS[refeicao];
    return options.inicioMin > end || options.fimMin < JANELAS[refeicao][0] + Math.max(15, p.tempoVisitaMin || 35);
  });
  selected = selected.filter((p) => p.obrigatoria || !mealsThatCannotStart([p]).length);
  let result = calcularOrdem(selected, options);
  if (!result && selected.some((poi) => poi.refeicao === 'cafe' && !poi.obrigatoria)) {
    selected = selected.filter((poi) => poi.refeicao !== 'cafe' || poi.obrigatoria);
    result = calcularOrdem(selected, options);
  }
  while (!result && selected.length > 1) {
    const removable = selected
      .filter((p) => p.refeicao !== 'almoco' && p.refeicao !== 'jantar' && !p.obrigatoria)
      .sort(
        (a, b) =>
          (Number(Boolean(a.iconePrincipal)) * 100 + (a.destaque ?? 0)) -
          (Number(Boolean(b.iconePrincipal)) * 100 + (b.destaque ?? 0)),
      )[0];
    if (!removable) break;
    selected = selected.filter((p) => p.id !== removable.id);
    result = calcularOrdem(selected, options);
  }
  if (!result) return [];
  const candidates = (options.candidatos ?? []).filter((p) => !selected.some((s) => s.id === p.id) && p.grupo !== 'gastronomia');
  while (result.length < 8) {
    let bestInsertion: { index: number; candidate: POI; score: number } | null = null;
    for (let i = 0; i < result.length; i++) {
      const previous = i === 0 ? null : result[i - 1];
      const next = result[i];
      const previousEnd = previous?.fimMin ?? options.inicioMin;
      const baseTravel = options.deslocamentoMin(previous, next);
      const gap = next.inicioMin - previousEnd - baseTravel;
      if (gap <= 45) continue;
      for (const candidate of candidates) {
        const travelIn = options.deslocamentoMin(previous, candidate);
        const travelOut = options.deslocamentoMin(candidate, next);
        const extraDesloc = travelIn + travelOut - baseTravel;
        if (!candidate.iconePrincipal && extraDesloc > 25) continue;
        const start = previousEnd + travelIn;
        const end = start + candidate.tempoVisitaMin + travelOut;
        if (end > next.inicioMin || isSunsetSensitive(candidate) && options.data && start + candidate.tempoVisitaMin > porDoSolMinutos(options.data, candidate.lat, candidate.lng)) continue;
        const hours = candidate.openingHoursRaw ? evalOpeningHoursForDay(candidate.openingHoursRaw, options.data ?? new Date().toISOString().slice(0, 10), candidate.pais ?? '', candidate.estado ?? '') : null;
        if (hours?.estado === 'fechado') continue;
        if (hours?.estado === 'aberto' && !hours.intervalos.some((slot) => start >= (parseClock(slot.abre) ?? 0) && start + candidate.tempoVisitaMin <= (parseClock(slot.fecha) ?? 1440) + (slot.fechaDiaSeguinte ? 1440 : 0))) continue;
        const valorRelevancia = Math.min(candidate.destaque ?? 0, 25) * 1.6 + (candidate.iconePrincipal ? 18 : 0);
        const penalidadeClima = penalidadeHorarioClima(candidate, start, start + candidate.tempoVisitaMin, options.previsaoDia);
        const score = extraDesloc + penalidadeClima - valorRelevancia;
        if (!bestInsertion || score < bestInsertion.score) {
          bestInsertion = { index: i, candidate, score };
        }
      }
    }
    if (!bestInsertion) break;
    const { index: i, candidate } = bestInsertion;
    const candIdx = candidates.findIndex((p) => p.id === candidate.id);
    candidates.splice(candIdx, 1);
    selected.splice(Math.min(i, selected.length), 0, candidate);
    const recalculated = calcularOrdem(selected, options);
    if (recalculated) {
      result = recalculated;
    } else {
      selected = selected.filter((p) => p.id !== candidate.id);
    }
  }
  return result;
}
