import OpeningHours from 'opening_hours';

function startOfDayLocal(dateISO: string): Date {
  const [y, m, d] = dateISO.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

function endOfDayLocal(dateISO: string): Date {
  const [y, m, d] = dateISO.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999);
}

function hhmmLocal(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

/**
 * Avalia a string opening_hours do OSM para uma data específica e retorna
 * o intervalo de abertura do dia (abre/fecha). Retorna null se fechado o dia todo
 * ou se a string não puder ser interpretada.
 *
 * Exemplos aceitos:
 *   "Tu-Su 09:00-18:00"  -> segunda fechada
 *   "12:00-14:30,19:00-23:00"  -> dois intervalos no mesmo dia
 *   "Fr,Sa 18:00-02:00"  -> passa da meia-noite
 *   "24/7"               -> aberto o dia todo
 */
export function evalOpeningHoursForDay(
  osmString: string | undefined,
  dateISO: string,
): { abre: string; fecha: string } | null {
  if (!osmString) return null;
  const trimmed = osmString.trim();
  if (trimmed === '24/7') {
    return { abre: '00:00', fecha: '23:59' };
  }
  try {
    const oh = new OpeningHours(trimmed);
    const from = startOfDayLocal(dateISO);
    const to = endOfDayLocal(dateISO);
    const intervals = oh.getOpenIntervals(from, to);
    if (!intervals || intervals.length === 0) return null;
    const abre = hhmmLocal(intervals[0][0]);
    const fecha = hhmmLocal(intervals[intervals.length - 1][1]);
    return { abre, fecha };
  } catch {
    return null;
  }
}
