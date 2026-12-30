import type { ResultadoRota } from '../types';

export function horaTerminoRota(dia: Pick<ResultadoRota, 'paradasComHorario' | 'retornaOrigem' | 'tempoRetornoMin'>): string | null {
  const ultimaParada = dia.paradasComHorario.at(-1);
  if (!ultimaParada) return null;
  const terminoMin = ultimaParada.saidaMin + (dia.retornaOrigem ? dia.tempoRetornoMin : 0);
  const minutoDoDia = ((Math.round(terminoMin) % 1440) + 1440) % 1440;
  const hora = Math.floor(minutoDoDia / 60);
  const minuto = minutoDoDia % 60;
  return `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
}
