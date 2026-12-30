import OpeningHours from 'opening_hours';

export interface IntervaloAbertura { abre: string; fecha: string; fechaDiaSeguinte?: boolean }
export interface HorariosAbertura { estado: 'aberto' | 'fechado' | 'desconhecido'; intervalos: IntervaloAbertura[]; feriado: boolean }

function localDate(dateISO: string, hh = 0, mm = 0): Date {
  const [y, m, d] = dateISO.split('-').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}
function hhmm(date: Date): string { return `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`; }

export function evalOpeningHoursForDay(raw: string | undefined, dateISO: string, country = 'BR', state = ''): HorariosAbertura {
  if (!raw?.trim()) return { estado: 'desconhecido', intervalos: [], feriado: false };
  try {
    const oh = new OpeningHours(raw.trim(), { address: { country_code: country.toLowerCase(), state } });
    const from = localDate(dateISO);
    const to = localDate(dateISO, 23, 59);
    to.setDate(to.getDate() + 1);
    to.setHours(3, 0, 0, 0);
    const intervals = oh.getOpenIntervals(from, to).filter(([a]) => a.getDate() === from.getDate()).map(([a, b]) => ({
      abre: hhmm(a), fecha: hhmm(b), fechaDiaSeguinte: b.getDate() !== a.getDate(),
    }));
    return { estado: intervals.length ? 'aberto' : 'fechado', intervalos: intervals, feriado: /PH/.test(raw) };
  } catch {
    return { estado: 'desconhecido', intervalos: [], feriado: /PH/.test(raw) };
  }
}
