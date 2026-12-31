export interface CurateCandidateInput {
  id: string;
  nome: string;
  categoria: string;
  subtipo: string;
  grupo: 'atracao' | 'gastronomia';
  lat: number;
  lng: number;
  tempoVisitaMin: number;
  abre?: string;
  fecha?: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  destaque?: number;
  potencialJoia?: boolean;
  iconePrincipal?: boolean;
}

export interface CurateDayInput {
  data: string;
}

export interface EvalDayHoursResult {
  estado: 'aberto' | 'fechado' | 'desconhecido';
  intervalos: Array<{ abre: string; fecha: string; fechaDiaSeguinte?: boolean }>;
  feriado: boolean;
}

export type EvalDayHoursFn = (
  raw: string | undefined,
  dateISO: string,
  country?: string,
  state?: string,
) => EvalDayHoursResult;

export function formatDayHoursSummary(
  avaliado: EvalDayHoursResult,
): string {
  const sufixoFeriado = avaliado.feriado ? ' (feriado?)' : '';
  if (avaliado.estado === 'fechado') {
    return `fechado${sufixoFeriado}`;
  }
  if (avaliado.estado === 'aberto') {
    const intervalos = avaliado.intervalos
      .map((it) => `${it.abre}-${it.fecha}${it.fechaDiaSeguinte ? '(+1)' : ''}`)
      .join(', ');
    return `${intervalos}${sufixoFeriado}`;
  }
  return `desconhecido${sufixoFeriado}`;
}

export function buildCompactPoisForCurate(
  pois: CurateCandidateInput[],
  dias: CurateDayInput[],
  evitarSet: Set<string>,
  evalDay: EvalDayHoursFn,
) {
  return pois.slice(0, 80).map((p) => {
    const hasRaw = Boolean(p.openingHoursRaw?.trim());
    const horariosPorDia: Record<string, string> = {};
    let todosDesconhecidos = true;
    let algumFeriado = false;

    if (hasRaw) {
      for (const dia of dias) {
        const avaliado = evalDay(p.openingHoursRaw, dia.data, p.pais ?? '', p.estado ?? '');
        horariosPorDia[dia.data] = formatDayHoursSummary(avaliado);
        if (avaliado.estado !== 'desconhecido') todosDesconhecidos = false;
        if (avaliado.feriado) algumFeriado = true;
      }
    }

    const horarioDesconhecido = !hasRaw || todosDesconhecidos;

    return {
      id: p.id,
      nome: p.nome,
      categoria: p.categoria,
      grupo: p.grupo,
      subtipo: p.subtipo,
      lat: Number(p.lat.toFixed(5)),
      lng: Number(p.lng.toFixed(5)),
      visitaSugeridaMin: p.tempoVisitaMin,
      ...(hasRaw ? { horariosPorDia } : {}),
      ...(horarioDesconhecido ? { horarioDesconhecido: true } : {}),
      ...(horarioDesconhecido && (p.abre || p.fecha) ? { abre: p.abre ?? null, fecha: p.fecha ?? null } : {}),
      ...(algumFeriado ? { conferirHorarioFeriado: true } : {}),
      openingHoursRaw: p.openingHoursRaw ?? null,
      relevancia: p.destaque ?? 0,
      ...(p.iconePrincipal ? { iconePrincipal: true } : {}),
      potencialJoia: Boolean(p.potencialJoia),
      ...(evitarSet.has(p.id) ? { jaUsadoEmDiaAnterior: true } : {}),
    };
  });
}
