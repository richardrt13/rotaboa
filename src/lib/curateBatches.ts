export interface BatchDiaPlan {
  numero: number;
  data: string;
  rotulo: string;
  tipoDia: 'unico' | 'chegada' | 'cheio' | 'partida';
  horaInicio: string;
  horaFim: string;
  orcamentoMin: number;
}

export interface BatchPoiBase {
  id: string;
  tempoVisitaMin: number;
}

export interface BatchCuratedStop {
  poiId: string;
  tempoVisitaMin?: number;
  papel: string;
  motivo: string;
  isHiddenGem?: boolean;
  refeicao: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
}

export interface BatchCuratedDay {
  numero: number;
  titulo: string;
  resumo: string;
  paradas: BatchCuratedStop[];
}

export interface BatchCurateResult {
  modelo?: string;
  tituloViagem: string;
  resumoViagem: string;
  dias: BatchCuratedDay[];
}

export type BatchFetchOutcome =
  | { ok: true; data: BatchCurateResult }
  | { ok: false; status: number; error: string };

export interface CuratedDayEntry<P extends BatchPoiBase> {
  plan: BatchDiaPlan;
  titulo: string;
  resumo: string;
  pois: P[];
  manterOrdemCurada: boolean;
}

export interface CurarEmLotesInput<P extends BatchPoiBase> {
  nomeCidade: string;
  diasPlanejados: BatchDiaPlan[];
  pois: P[];
  chunkSize?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  fetchChunk: (lote: BatchDiaPlan[], idsEvitar: string[]) => Promise<BatchFetchOutcome>;
}

export interface CurarEmLotesOutput<P extends BatchPoiBase> {
  tituloViagem: string;
  resumoViagem: string;
  curadoPorIA: boolean;
  modeloIA?: string;
  diasCurados: Array<CuratedDayEntry<P>>;
  diasFallbackLocal: number[];
  aviso?: string;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function shouldRetryStatus(status: number): boolean {
  return status === 0 || status >= 500;
}

function buildFallbackPois<P extends BatchPoiBase>(
  pois: P[],
  usedIdsGlobal: Set<string>,
  targetPerDay: number,
  dayIndex: number,
): P[] {
  const unused = pois.filter((p) => !usedIdsGlobal.has(p.id));
  if (unused.length > 0) {
    const picked = unused.slice(0, targetPerDay);
    picked.forEach((p) => usedIdsGlobal.add(p.id));
    return picked;
  }
  const offset = (dayIndex * targetPerDay) % Math.max(1, pois.length);
  const rotated = [...pois.slice(offset), ...pois.slice(0, offset)];
  return rotated.slice(0, Math.min(targetPerDay, rotated.length));
}

function buildAvisoFallback(diasFallbackLocal: number[], totalDias: number): string | undefined {
  if (diasFallbackLocal.length === 0) return undefined;
  if (diasFallbackLocal.length >= totalDias) {
    return 'A curadoria por IA não respondeu; o roteiro foi montado no modo local com base em horários e proximidade.';
  }
  const lista = diasFallbackLocal.map((d) => `Dia ${d}`).join(', ');
  const verbo = diasFallbackLocal.length === 1 ? 'foi montado' : 'foram montados';
  return `${lista} ${verbo} no modo local porque a IA falhou temporariamente nesse lote.`;
}

export async function curarDiasEmLotes<P extends BatchPoiBase>(
  input: CurarEmLotesInput<P>,
): Promise<CurarEmLotesOutput<P>> {
  const {
    nomeCidade,
    diasPlanejados,
    pois,
    chunkSize = 7,
    maxRetries = 1,
    retryDelayMs = 600,
    fetchChunk,
  } = input;

  let tituloViagem = `Roteiro em ${nomeCidade}`;
  let resumoViagem = 'Sugestão distribuindo atrações e pausas ao longo da sua estadia.';
  let curadoPorIA = false;
  let modeloIA: string | undefined;

  const poiById = new Map(pois.map((p) => [p.id, p]));
  const usedIdsGlobal = new Set<string>();
  const diasCurados: Array<CuratedDayEntry<P>> = [];
  const diasFallbackLocal: number[] = [];
  const targetPerDay = Math.max(3, Math.min(6, Math.ceil(pois.length / Math.max(1, diasPlanejados.length))));

  for (let start = 0; start < diasPlanejados.length; start += chunkSize) {
    const lote = diasPlanejados.slice(start, start + chunkSize);
    let outcome: BatchFetchOutcome = { ok: false, status: 0, error: 'Falha ao consultar curadoria' };

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        outcome = await fetchChunk(lote, Array.from(usedIdsGlobal));
      } catch (err) {
        outcome = {
          ok: false,
          status: 0,
          error: err instanceof Error ? err.message : 'Erro de rede na curadoria',
        };
      }

      if (outcome.ok) break;
      if (attempt < maxRetries && shouldRetryStatus(outcome.status)) {
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      break;
    }

    if (outcome.ok) {
      if (!curadoPorIA) {
        tituloViagem = outcome.data.tituloViagem || tituloViagem;
        resumoViagem = outcome.data.resumoViagem || resumoViagem;
        curadoPorIA = true;
        modeloIA = outcome.data.modelo;
      }

      for (let i = 0; i < lote.length; i++) {
        const plan = lote[i];
        const aiDay = (outcome.data.dias ?? []).find((d) => d.numero === plan.numero);
        const stops: P[] = [];
        for (const item of aiDay?.paradas ?? []) {
          const base = poiById.get(item.poiId);
          if (!base) continue;
          const aindaHaIneditos = pois.some((p) => !usedIdsGlobal.has(p.id));
          if (usedIdsGlobal.has(item.poiId) && aindaHaIneditos) continue;
          usedIdsGlobal.add(item.poiId);
          stops.push({
            ...base,
            tempoVisitaMin: item.tempoVisitaMin || base.tempoVisitaMin,
            papel: item.papel,
            motivo: item.motivo,
            isHiddenGem: Boolean(item.isHiddenGem),
            refeicao: ['almoco', 'jantar', 'cafe'].includes(item.refeicao) ? item.refeicao : 'nenhuma',
          });
        }
        if (stops.length > 0) {
          diasCurados.push({
            plan,
            titulo: aiDay?.titulo || `Dia ${plan.numero} em ${nomeCidade}`,
            resumo: aiDay?.resumo || '',
            pois: stops,
            manterOrdemCurada: true,
          });
        } else {
          const fallbackPois = buildFallbackPois(pois, usedIdsGlobal, targetPerDay, start + i);
          if (fallbackPois.length > 0) {
            diasFallbackLocal.push(plan.numero);
            diasCurados.push({
              plan,
              titulo: `Exploração pelo dia ${plan.numero}`,
              resumo: 'Ordem equilibrando proximidade, horários e limite de refeições por dia.',
              pois: fallbackPois,
              manterOrdemCurada: false,
            });
          }
        }
      }
    } else {
      for (let i = 0; i < lote.length; i++) {
        const plan = lote[i];
        const fallbackPois = buildFallbackPois(pois, usedIdsGlobal, targetPerDay, start + i);
        if (fallbackPois.length > 0) {
          diasFallbackLocal.push(plan.numero);
          diasCurados.push({
            plan,
            titulo: `Exploração pelo dia ${plan.numero}`,
            resumo: 'Ordem equilibrando proximidade, horários e limite de refeições por dia.',
            pois: fallbackPois,
            manterOrdemCurada: false,
          });
        }
      }
    }
  }

  return {
    tituloViagem,
    resumoViagem,
    curadoPorIA,
    modeloIA,
    diasCurados,
    diasFallbackLocal,
    aviso: buildAvisoFallback(diasFallbackLocal, diasPlanejados.length),
  };
}
