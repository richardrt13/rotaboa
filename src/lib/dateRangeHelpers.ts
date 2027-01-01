export interface CalendarCell {
  iso: string;
  day: number;
  inMonth: boolean;
  disabled: boolean;
}

export interface RangeSelectionState {
  start: string;
  end: string;
  selectingEnd: boolean;
}

const SHORT_MONTHS_PT = [
  'jan', 'fev', 'mar', 'abr', 'mai', 'jun',
  'jul', 'ago', 'set', 'out', 'nov', 'dez',
];

const LONG_MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export function formatIsoShortPt(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [, mStr, dStr] = iso.split('-');
  const m = Number(mStr) - 1;
  const d = Number(dStr);
  if (m < 0 || m > 11 || !Number.isFinite(d)) return iso;
  return `${d} ${SHORT_MONTHS_PT[m]}`;
}

export function formatMonthTitlePt(year: number, monthIndex: number): string {
  const safeMonth = ((monthIndex % 12) + 12) % 12;
  return `${LONG_MONTHS_PT[safeMonth]} ${year}`;
}

export function toIso(year: number, monthIndex: number, day: number): string {
  const dt = new Date(year, monthIndex, day, 12, 0, 0);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildMonthGrid(year: number, monthIndex: number, minDateISO: string): CalendarCell[] {
  const firstDay = new Date(year, monthIndex, 1, 12, 0, 0);
  const startWeekday = firstDay.getDay(); // 0 = Domingo
  const daysInMonth = new Date(year, monthIndex + 1, 0, 12, 0, 0).getDate();
  const cells: CalendarCell[] = [];

  // Dias do mês anterior para completar a primeira semana
  for (let i = startWeekday - 1; i >= 0; i--) {
    const dt = new Date(year, monthIndex, -i, 12, 0, 0);
    const iso = toIso(dt.getFullYear(), dt.getMonth(), dt.getDate());
    cells.push({
      iso,
      day: dt.getDate(),
      inMonth: false,
      disabled: iso < minDateISO,
    });
  }

  // Dias do mês atual
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = toIso(year, monthIndex, d);
    cells.push({
      iso,
      day: d,
      inMonth: true,
      disabled: iso < minDateISO,
    });
  }

  // Completa até múltiplo de 7 (máx 42 células)
  let nextDay = 1;
  while (cells.length % 7 !== 0) {
    const dt = new Date(year, monthIndex + 1, nextDay++, 12, 0, 0);
    const iso = toIso(dt.getFullYear(), dt.getMonth(), dt.getDate());
    cells.push({
      iso,
      day: dt.getDate(),
      inMonth: false,
      disabled: iso < minDateISO,
    });
  }

  return cells;
}

/**
 * Comportamento padrão Google Flights / Airbnb:
 * - 1º clique (ou clique em data anterior ao início): inicia novo intervalo.
 * - 2º clique (>= início): conclui o intervalo (mesma data = bate-volta de 1 dia).
 * - Datas anteriores a minDateISO são ignoradas.
 */
export function applyDateRangeClick(
  current: RangeSelectionState,
  clickedIso: string,
  minDateISO: string,
): { next: RangeSelectionState; completed: boolean } {
  if (!clickedIso || clickedIso < minDateISO) {
    return { next: current, completed: false };
  }

  if (!current.selectingEnd || !current.start || clickedIso < current.start) {
    return {
      next: { start: clickedIso, end: '', selectingEnd: true },
      completed: false,
    };
  }

  return {
    next: { start: current.start, end: clickedIso, selectingEnd: false },
    completed: true,
  };
}

export function countRangeDays(startIso: string, endIso: string): number {
  if (!startIso || !endIso || endIso < startIso) return 0;
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const sMs = Date.UTC(sy, sm - 1, sd);
  const eMs = Date.UTC(ey, em - 1, ed);
  return Math.round((eMs - sMs) / 86_400_000) + 1;
}

export const HALF_HOUR_OPTIONS: readonly string[] = Array.from({ length: 36 }, (_, idx) => {
  const totalMin = 6 * 60 + idx * 30; // 06:00 até 23:30
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
});
