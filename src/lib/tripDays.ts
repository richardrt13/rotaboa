import tzlookup from '@photostructure/tz-lookup';
import type { DiaPlanejado } from '@/types';

const DIA_CHEIO_INICIO_MIN = 9 * 60 + 30; // 09:30
const DIA_CHEIO_FIM_MIN = 20 * 60 + 30; // 20:30
const DIA_EVENTO_NOITE_FIM_MIN = 23 * 60 + 30; // 23:30 (jogos NBA/NHL/shows)
const MARGEM_POS_CHEGADA_MIN = 30;
const MARGEM_ANTES_PARTIDA_MIN = 45;

export function todayInTimeZone(now: Date = new Date(), timeZone?: string): string {
  if (timeZone?.trim()) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone.trim(),
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // fallback abaixo
    }
  }
  return toDateInputValue(now);
}

export function resolveDestinationMinDate(
  coords?: { lat: number; lng: number } | null,
  now: Date = new Date(),
): string {
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
    try {
      const tz = tzlookup(coords.lat, coords.lng);
      if (tz) return todayInTimeZone(now, tz);
    } catch {
      // fallback abaixo
    }
  }
  return todayInTimeZone(now);
}

export function parseTimeMin(raw: string, fallbackMin: number): number {
  const [h, m] = raw.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallbackMin;
  return h * 60 + m;
}

export function formatTimeMin(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultTripDates(): {
  dataChegada: string;
  horaChegada: string;
  dataPartida: string;
  horaPartida: string;
} {
  const arrival = new Date();
  arrival.setDate(arrival.getDate() + 1);
  const departure = new Date(arrival);
  departure.setDate(departure.getDate() + 2);
  return {
    dataChegada: toDateInputValue(arrival),
    horaChegada: '10:30',
    dataPartida: toDateInputValue(departure),
    horaPartida: '18:00',
  };
}

function parseLocalDate(iso: string): Date | null {
  const [y, m, d] = iso.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return new Date(y, m - 1, d, 12, 0, 0);
}

function formatDayLabel(date: Date): string {
  const raw = date.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
  return raw.replace(/\./g, '').replace(/^./, (c) => c.toUpperCase());
}

export interface BuildTripDaysOptions {
  /** Data mínima permitida (YYYY-MM-DD), normalmente "hoje" no fuso do destino. */
  minDateISO?: string;
  /** Datas (YYYY-MM-DD) que possuem evento noturno fixo (ex.: jogo NBA/NHL) e podem ir até 23:30. */
  estenderNoiteParaDatas?: ReadonlySet<string>;
}

export function buildTripDays(
  dataChegada: string,
  horaChegada: string,
  dataPartida: string,
  horaPartida: string,
  options?: BuildTripDaysOptions,
): { dias: DiaPlanejado[]; erro?: string } {
  const startDate = parseLocalDate(dataChegada);
  const endDate = parseLocalDate(dataPartida);
  if (!startDate || !endDate) {
    return { dias: [], erro: 'Informe datas válidas de chegada e partida.' };
  }

  const minDateISO = options?.minDateISO;
  if (minDateISO) {
    const minDate = parseLocalDate(minDateISO);
    if (minDate) {
      const minMs = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate()).getTime();
      const arrivalDayMs = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate()).getTime();
      const departureDayMs = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate()).getTime();
      if (arrivalDayMs < minMs || departureDayMs < minMs) {
        return {
          dias: [],
          erro: 'Não é possível planejar datas no passado. Escolha a partir de hoje no destino.',
        };
      }
    }
  }

  const startMs = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate()).getTime();
  const endMs = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate()).getTime();
  const diffDays = Math.round((endMs - startMs) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return { dias: [], erro: 'A data de partida precisa ser igual ou posterior à chegada.' };
  }

  const totalDias = diffDays + 1;
  const arrivalMin = parseTimeMin(horaChegada, 10 * 60);
  const departureMin = parseTimeMin(horaPartida, 18 * 60);

  if (totalDias === 1 && departureMin <= arrivalMin + 60) {
    return {
      dias: [],
      erro: 'Reserve pelo menos 1 hora entre o horário de chegada e o de partida.',
    };
  }

  const dias: DiaPlanejado[] = [];

  for (let i = 0; i < totalDias; i++) {
    const current = new Date(startDate);
    current.setDate(startDate.getDate() + i);
    const dataIso = toDateInputValue(current);
    const rotulo = formatDayLabel(current);

    let tipoDia: DiaPlanejado['tipoDia'];
    let inicioMin: number;
    let fimMin: number;

    const estenderNoite = Boolean(options?.estenderNoiteParaDatas?.has(dataIso));
    const fimPadraoDia = estenderNoite ? DIA_EVENTO_NOITE_FIM_MIN : DIA_CHEIO_FIM_MIN;

    if (totalDias === 1) {
      tipoDia = 'unico';
      inicioMin = Math.min(21 * 60, arrivalMin + MARGEM_POS_CHEGADA_MIN);
      fimMin = Math.max(inicioMin + 60, departureMin - Math.min(MARGEM_ANTES_PARTIDA_MIN, 30));
      if (fimMin > departureMin) fimMin = departureMin;
    } else if (i === 0) {
      tipoDia = 'chegada';
      inicioMin = Math.min(22 * 60, arrivalMin + MARGEM_POS_CHEGADA_MIN);
      fimMin = Math.max(fimPadraoDia, inicioMin + 90);
      fimMin = Math.min(estenderNoite ? DIA_EVENTO_NOITE_FIM_MIN : 22 * 60 + 30, fimMin);
    } else if (i === totalDias - 1) {
      tipoDia = 'partida';
      inicioMin = DIA_CHEIO_INICIO_MIN;
      fimMin = Math.max(0, departureMin - MARGEM_ANTES_PARTIDA_MIN);
    } else {
      tipoDia = 'cheio';
      inicioMin = DIA_CHEIO_INICIO_MIN;
      fimMin = fimPadraoDia;
    }

    const orcamentoMin = Math.max(0, fimMin - inicioMin);
    // Pula dias inviáveis (ex: chegada às 22h ou saída às 08h) somente se houver outros dias úteis
    if (orcamentoMin < 75 && totalDias > 1) {
      continue;
    }

    const maxOrcamento = estenderNoite ? 840 : 660;
    dias.push({
      numero: dias.length + 1,
      data: dataIso,
      rotulo,
      tipoDia,
      horaInicio: formatTimeMin(inicioMin),
      horaFim: formatTimeMin(fimMin),
      orcamentoMin: Math.min(maxOrcamento, Math.max(75, orcamentoMin)),
    });
  }

  if (dias.length === 0) {
    return {
      dias: [],
      erro: 'Os horários informados deixaram tempo insuficiente para passeios.',
    };
  }

  return { dias };
}
