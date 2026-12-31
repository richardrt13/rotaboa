import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { buildTripDays, defaultTripDates } from '@/lib/tripDays';
import { curarDiasEmLotes, type BatchCurateResult } from '@/lib/curateBatches';
import { restoreRouteSnapshot } from '@/lib/routePersistence';
import { MAX_PARADAS_DIA, garantirLugaresObrigatoriosNosDias } from '@/lib/routeEditing';
import { clearShareHashFromWindow, type DecodedShareState } from '@/lib/routeShare';
import {
  construirComparativo,
  duracaoRecomendada,
  haversineMetros,
} from '@/lib/travelComparison';
import { ORS_MATRIX_MAX_POINTS } from '@/lib/orsHelpers';
import type {
  AlgoritmoStatus,
  CidadeSelecionada,
  CuriosidadeCidade,
  FaseAnimacao,
  OrigemSelecionada,
  POI,
  ResultadoRota,
  ResultadoViagem,
  TrechoRota,
} from '@/types';

interface RouteState {
  cidade: CidadeSelecionada | null;
  origem: OrigemSelecionada | null;
  dataChegada: string;
  horaChegada: string;
  dataPartida: string;
  horaPartida: string;
  retornaOrigem: boolean;
  preferencia: string;

  pois: POI[];
  lugaresObrigatorios: POI[];
  paradaFocadaId: string | null;

  curiosidades: CuriosidadeCidade[];
  curiosidadesCarregando: boolean;

  algoritmoStatus: AlgoritmoStatus;
  algoritmoErro: string | null;
  resultadoViagem: ResultadoViagem | null;
  diaAtivoIdx: number;
  resultadoAlgoritmo: ResultadoRota | null;
  faseAnimacao: FaseAnimacao;
  animacaoToken: number;
  rotaCompartilhadaAtiva: boolean;

  setCidade: (cidade: CidadeSelecionada | null) => void;
  setOrigem: (origem: OrigemSelecionada | null) => void;
  setDataChegada: (valor: string) => void;
  setHoraChegada: (valor: string) => void;
  setDataPartida: (valor: string) => void;
  setHoraPartida: (valor: string) => void;
  setRetornaOrigem: (valor: boolean) => void;
  setPreferencia: (valor: string) => void;
  setParadaFocadaId: (id: string | null) => void;
  setFaseAnimacao: (fase: FaseAnimacao) => void;
  adicionarLugarObrigatorio: (poi: POI) => void;
  removerLugarObrigatorio: (poiId: string) => void;
  selecionarDia: (idx: number) => void;
  adicionarParada: (poi: POI) => Promise<{ ok: boolean; erro?: string }>;
  removerParada: (poiId: string) => Promise<boolean>;
  trocarParada: (poiId: string, replacementPoiId: string) => Promise<boolean>;
  aplicarRoteiroCompartilhado: (snapshot: DecodedShareState) => void;
  atualizarClima: () => Promise<void>;
  aceitarSugestaoClima: () => Promise<boolean>;
  descartarSugestaoClima: () => void;
  repetirAnimacao: () => void;
  gerarRoteiro: () => Promise<boolean>;
  reiniciar: () => void;
}

function formatHHMM(totalMin: number): string {
  const wrapped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseHHMM(raw: string): number {
  const [h, m] = raw.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 570;
  return h * 60 + m;
}

function haversineMinutes(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const meters = haversineMetros(a, b);
  return duracaoRecomendada(construirComparativo({ distanciaM: meters }));
}

async function fetchMatrixDurations(
  locations: Array<[number, number]>,
  meio: 'carro' | 'pe',
): Promise<Array<Array<number | null>> | null> {
  if (locations.length < 2 || locations.length > 50) return null;
  try {
    const response = await fetch('/api/matrix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locations, meio }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { durations?: Array<Array<number | null>> };
    return data.durations && data.durations.length === locations.length ? data.durations : null;
  } catch {
    return null;
  }
}

async function loadMatrixTravel(origin: OrigemSelecionada, pois: POI[], candidates = pois) {
  const maxPois = ORS_MATRIX_MAX_POINTS - 1;
  const obrigatorias = pois.slice(0, maxPois);
  const adicionais = candidates
    .filter((candidate) => !obrigatorias.some((poi) => poi.id === candidate.id))
    .sort((a, b) => {
      const score = (p: POI) =>
        (p.iconePrincipal ? 40 : 0) + (p.destaque ?? 0) - haversineMinutes(origin, p) * 0.4;
      return score(b) - score(a);
    });
  const pool = [...obrigatorias, ...adicionais].slice(0, maxPois);
  const points = [origin, ...pool];
  const fallback = (a: POI | null, b: POI | null) => haversineMinutes(a ?? origin, b ?? origin);
  const locations = points.map((p) => [p.lng, p.lat] as [number, number]);
  const [driveDurations, walkDurations] = await Promise.all([
    fetchMatrixDurations(locations, 'carro'),
    fetchMatrixDurations(locations, 'pe'),
  ]);
  if (!driveDurations && !walkDurations) return fallback;
  const index = (poi: POI | null) => (poi ? pool.findIndex((p) => p.id === poi.id) + 1 : 0);
  return (a: POI | null, b: POI | null) => {
    const i = index(a);
    const j = index(b);
    const distM = haversineMetros(a ?? origin, b ?? origin);
    const carroSec = driveDurations?.[i]?.[j];
    const peSec = walkDurations?.[i]?.[j];
    return duracaoRecomendada(
      construirComparativo({
        distanciaM: distM,
        carroMinOrs: carroSec != null ? Math.max(1, Math.round(carroSec / 60)) : null,
        peMinOrs: peSec != null ? Math.max(1, Math.round(peSec / 60)) : null,
      }),
    );
  };
}

async function runDayWorker(payload: {
  origem: OrigemSelecionada;
  cidade: string;
  tempoOrcamentoMin: number;
  horaInicio: string;
  data?: string;
  retornaOrigem: boolean;
  manterOrdemCurada: boolean;
  pois: POI[];
  candidatosTotais: POI[];
}): Promise<ResultadoRota> {
  return new Promise<ResultadoRota>((resolve, reject) => {
    const worker = new Worker(new URL('./routeWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      const { type, payload: msg } = e.data as { type: string; payload: unknown };
      worker.terminate();
      if (type === 'sucesso') resolve(msg as ResultadoRota);
      else reject(new Error(String(msg)));
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('Falha ao calcular sequência e horários do dia.'));
    };
    worker.postMessage({
      ...payload,
      maxParadas: 8,
    });
  });
}

async function enrichWithDirections(diaBase: ResultadoRota): Promise<ResultadoRota> {
  if (diaBase.polyline.length < 2) return diaBase;

  const fallbackTrechos: TrechoRota[] = [];
  for (let i = 0; i < diaBase.polyline.length - 1; i++) {
    const a = diaBase.polyline[i];
    const b = diaBase.polyline[i + 1];
    const isRetorno = diaBase.retornaOrigem && i === diaBase.polyline.length - 2;
    const de = i === 0 ? 'origem' : diaBase.paradasComHorario[i - 1]?.poiId ?? 'origem';
    const para = isRetorno ? 'origem' : diaBase.paradasComHorario[i]?.poiId ?? 'origem';
    fallbackTrechos.push({
      indice: i,
      de,
      para,
      isRetorno,
      coordinates: [
        [a.lng, a.lat],
        [b.lng, b.lat],
      ],
    });
  }

  try {
    const coords = diaBase.polyline.map((c) => `${c.lng},${c.lat}`).join(';');
    const dirParams = new URLSearchParams({ coords, meio: 'carro' });
    const locations = diaBase.polyline.map((c) => [c.lng, c.lat] as [number, number]);
    const [dirRes, walkMatrix] = await Promise.all([
      fetch(`/api/route?${dirParams.toString()}`),
      fetchMatrixDurations(locations, 'pe'),
    ]);
    if (!dirRes.ok) return { ...diaBase, trechos: fallbackTrechos };

    const dirData = (await dirRes.json()) as {
      coordinates: Array<[number, number]>;
      distanceM: number;
      durationMin: number;
      legs: Array<{ distanceM: number; durationMin: number; coordinates?: Array<[number, number]> }>;
    };
    if (!dirData.coordinates || dirData.coordinates.length < 2) {
      return { ...diaBase, trechos: fallbackTrechos };
    }

    const { evalOpeningHoursForDay, isHorarioDesconhecido } = await import('@/lib/openingHours');

    let cursor = parseHHMM(diaBase.horaInicio);
    const horaFimMin = parseHHMM(diaBase.horaFim);
    const mealWindows: Record<string, [number, number]> = { almoco: [690, 840], cafe: [900, 1020], jantar: [1110, 1230] };
    const paradasAtualizadas: ResultadoRota['paradasComHorario'] = [];
    const invalidIds = new Set<string>();
    const tempoLivre: Array<{ inicioMin: number; fimMin: number }> = [];
    let ultimaComidaFim: number | null = null;
    let teveAtracaoAposComida = false;
    for (let idx = 0; idx < diaBase.paradasComHorario.length; idx++) {
      const parada = diaBase.paradasComHorario[idx];
      const leg = dirData.legs?.[idx];
      const dist = leg ? leg.distanceM : parada.distanciaTrechoM;
      const peSec = walkMatrix?.[idx]?.[idx + 1];
      const deslocamento = construirComparativo({
        distanciaM: dist,
        carroMinOrs: leg?.durationMin ?? null,
        peMinOrs: peSec != null ? Math.max(1, Math.round(peSec / 60)) : null,
      });
      const desloc = duracaoRecomendada(deslocamento);
      const chegadaBruta = cursor + desloc;
      const horarios = parada.openingHoursRaw
        ? evalOpeningHoursForDay(parada.openingHoursRaw, diaBase.data, parada.pais ?? '', parada.estado ?? '')
        : null;
      const abreMin = parada.abre ? parseHHMM(parada.abre) : undefined;
      const refeicao = parada.refeicao ?? 'nenhuma';
      const janela = refeicao !== 'nenhuma' ? mealWindows[refeicao] : undefined;
      let chegada = Math.max(chegadaBruta, abreMin ?? chegadaBruta, janela?.[0] ?? chegadaBruta);
      let saida = chegada + parada.tempoVisitaMin;
      const fechaMin = parada.fecha ? parseHHMM(parada.fecha) : undefined;
      if (horarios?.estado === 'fechado') {
        invalidIds.add(parada.poiId);
        continue;
      }
      if (horarios?.estado === 'aberto') {
        const slot = horarios.intervalos.map((interval) => ({
          start: Math.max(chegadaBruta, janela?.[0] ?? chegadaBruta, parseHHMM(interval.abre)),
          end: parseHHMM(interval.fecha) + (interval.fechaDiaSeguinte ? 1440 : 0),
        })).find((interval) => interval.start <= (janela?.[1] ?? Number.POSITIVE_INFINITY) && interval.start + parada.tempoVisitaMin <= interval.end && interval.start + parada.tempoVisitaMin <= horaFimMin);
        if (!slot) {
          invalidIds.add(parada.poiId);
          continue;
        }
        chegada = slot.start;
        saida = chegada + parada.tempoVisitaMin;
      }
      const fallbackHoursInvalid = (!parada.openingHoursRaw || horarios?.estado === 'desconhecido') && fechaMin !== undefined && saida > fechaMin;
      const comidaAnteriorInvalida = parada.grupo === 'gastronomia' && ultimaComidaFim !== null && (chegada - ultimaComidaFim < 90 || !teveAtracaoAposComida);
      if ((janela && chegada > janela[1]) || saida > horaFimMin || fallbackHoursInvalid || comidaAnteriorInvalida) {
        invalidIds.add(parada.poiId);
        continue;
      }
      if (chegada > chegadaBruta + 45) tempoLivre.push({ inicioMin: chegadaBruta, fimMin: chegada });
      if (parada.grupo === 'gastronomia') { ultimaComidaFim = saida; teveAtracaoAposComida = false; }
      else if (ultimaComidaFim !== null) teveAtracaoAposComida = true;
      cursor = saida;
      paradasAtualizadas.push({
        ...parada,
        ordem: paradasAtualizadas.length + 1,
        papel: janela ? ({ almoco: 'Almoço', cafe: 'Café', jantar: 'Jantar' } as Record<string, string>)[refeicao] : /almoço|almoco|jantar|café|cafe/i.test(parada.papel ?? '') ? 'Parada' : parada.papel,
        motivo: janela && /almoço|almoco|jantar|café|cafe/i.test(parada.motivo ?? '') ? 'Refeição encaixada no horário calculado do dia.' : parada.motivo,
        tempoDeslocamentoMin: desloc,
        distanciaTrechoM: dist,
        deslocamento,
        chegadaMin: chegada,
        saidaMin: saida,
        chegadaFormatada: formatHHMM(chegada),
        saidaFormatada: formatHHMM(saida),
        horarioDesconhecido: isHorarioDesconhecido(parada.openingHoursRaw, horarios?.estado, parada.abre, parada.fecha),
        obrigatoria: Boolean(parada.obrigatoria),
      });
    }
    if (invalidIds.size) {
      const stops = diaBase.paradasComHorario.filter((p) => !invalidIds.has(p.poiId));
      if (stops.length < diaBase.paradasComHorario.length) {
        const byId = new Map(diaBase.paradasComHorario.map((p) => [p.poiId, p]));
        const origin = diaBase.polyline[0];
        const remaining = stops
          .map((p) => byId.get(p.poiId)!)
          .filter(Boolean)
          .map((p, idx) => ({ ...p, ordem: idx + 1 }));
        const nextBase = {
          ...diaBase,
          paradasComHorario: remaining,
          paradasOrdenadas: remaining.map((p) => p.poiId),
          polyline: [origin, ...remaining.map((p) => ({ lat: p.lat, lng: p.lng })), ...(diaBase.retornaOrigem ? [origin] : [])],
          tempoVisitaTotalMin: remaining.reduce((sum, p) => sum + p.tempoVisitaMin, 0),
        };
        return remaining.length ? enrichWithDirections(nextBase) : { ...nextBase, tempoLivre: [], trechos: [] };
      }
    }

    const trechos: TrechoRota[] = fallbackTrechos.map((t, idx) => {
      const legCoords = dirData.legs?.[idx]?.coordinates;
      return {
        ...t,
        coordinates: legCoords && legCoords.length >= 2 ? legCoords : t.coordinates,
      };
    });

    const lastLegIdx = paradasAtualizadas.length;
    const lastLeg = diaBase.retornaOrigem ? dirData.legs?.[lastLegIdx] : undefined;
    const retornoPeSec = diaBase.retornaOrigem ? walkMatrix?.[lastLegIdx]?.[lastLegIdx + 1] : null;
    const retornoDist = lastLeg ? lastLeg.distanceM : diaBase.distanciaRetornoM;
    const retornoDeslocamento = diaBase.retornaOrigem && retornoDist > 0
      ? construirComparativo({
          distanciaM: retornoDist,
          carroMinOrs: lastLeg?.durationMin ?? null,
          peMinOrs: retornoPeSec != null ? Math.max(1, Math.round(retornoPeSec / 60)) : null,
        })
      : undefined;
    const tempoRetornoMin = retornoDeslocamento ? duracaoRecomendada(retornoDeslocamento) : 0;
    const tempoDeslocamentoTotalMin =
      paradasAtualizadas.reduce((sum, p) => sum + p.tempoDeslocamentoMin, 0) + tempoRetornoMin;
    const tempoVisitaTotalMin = paradasAtualizadas.reduce((sum, p) => sum + p.tempoVisitaMin, 0);

    return {
      ...diaBase,
      paradasComHorario: paradasAtualizadas,
      tempoLivre,
      rotaViaria: dirData.coordinates,
      trechos,
      distanciaTotalM: dirData.distanceM,
      tempoDeslocamentoTotalMin,
      tempoVisitaTotalMin,
      tempoTotalMin: tempoDeslocamentoTotalMin + tempoVisitaTotalMin,
      tempoRetornoMin,
      distanciaRetornoM: retornoDist,
      retornoDeslocamento,
      fonteTrajeto: 'ors_directions',
    };
  } catch {
    return { ...diaBase, trechos: fallbackTrechos };
  }
}

type RouteSetter = (partial: Partial<RouteState> | ((state: RouteState) => Partial<RouteState>)) => void;

async function fetchPrevisoesPorDia(
  lat: number,
  lng: number,
  datas: string[],
): Promise<Record<string, import('@/lib/weatherPlanning').PrevisaoDia>> {
  try {
    const resp = await fetch(`/api/weather?lat=${lat}&lng=${lng}&tz=auto`);
    if (!resp.ok) return {};
    const raw = (await resp.json()) as import('@/lib/weatherPlanning').OpenMeteoRawResponse;
    const { agruparPrevisaoPorDia } = await import('@/lib/weatherPlanning');
    return agruparPrevisaoPorDia(raw, datas);
  } catch {
    return {};
  }
}

async function editarParadaAtiva(input: {
  get: () => RouteState;
  set: RouteSetter;
  poiId: string;
  replacementPoiId?: string;
}): Promise<boolean> {
  const state = input.get();
  const trip = state.resultadoViagem;
  const baseDay = state.resultadoAlgoritmo;
  if (!trip || !baseDay) return false;
  const sourcePois = state.pois;
  const origin = state.origem ?? (state.cidade ? { lat: state.cidade.lat, lng: state.cidade.lng, nome: state.cidade.nomeCompleto } : null);
  if (!origin) return false;
  const targetStop = baseDay.paradasComHorario.find((stop) => stop.poiId === input.poiId);
  if (!targetStop) return false;
  const replacement = input.replacementPoiId ? sourcePois.find((poi) => poi.id === input.replacementPoiId) : undefined;
  if (input.replacementPoiId && (!replacement || replacement.categoria !== targetStop.categoria)) return false;

  const plannedStops: POI[] = [];
  for (const stop of baseDay.paradasComHorario) {
    if (stop.poiId === input.poiId && !replacement) continue;
    const source = stop.poiId === input.poiId && replacement
      ? replacement
      : sourcePois.find((poi) => poi.id === stop.poiId);
    if (!source) continue;
    plannedStops.push({
      ...source,
      tempoVisitaMin: stop.tempoVisitaMin,
      papel: stop.poiId === input.poiId && replacement ? 'Parada' : stop.papel,
      motivo: stop.poiId === input.poiId && replacement ? '' : stop.motivo,
      isHiddenGem: stop.poiId === input.poiId && replacement ? Boolean(source.potencialJoia) : stop.isHiddenGem,
      refeicao: stop.refeicao ?? 'nenhuma',
      obrigatoria: Boolean(stop.obrigatoria),
    });
  }

  try {
    const [{ otimizarDia }, travel] = await Promise.all([
      import('@/lib/otimizarDia'),
      loadMatrixTravel(origin, plannedStops, sourcePois),
    ]);
    const optimized = otimizarDia({
      pois: plannedStops,
      candidatos: sourcePois,
      inicioMin: parseHHMM(baseDay.horaInicio),
      fimMin: parseHHMM(baseDay.horaFim),
      data: baseDay.data,
      retornaOrigem: baseDay.retornaOrigem,
      deslocamentoMin: travel,
    });
    const ordered = optimized.map((poi) => ({ ...poi, inicioSugeridoMin: poi.inicioMin }));
    const workerResult = await runDayWorker({
      origem: origin,
      cidade: state.cidade?.nome ?? origin.nome,
      tempoOrcamentoMin: parseHHMM(baseDay.horaFim) - parseHHMM(baseDay.horaInicio),
      horaInicio: baseDay.horaInicio,
      data: baseDay.data,
      retornaOrigem: baseDay.retornaOrigem,
      manterOrdemCurada: true,
      pois: ordered,
      candidatosTotais: sourcePois,
    });
    const recalculated = await enrichWithDirections({
      ...workerResult,
      numeroDia: baseDay.numeroDia,
      data: baseDay.data,
      rotuloDia: baseDay.rotuloDia,
      tipoDia: baseDay.tipoDia,
      horaInicio: baseDay.horaInicio,
      horaFim: baseDay.horaFim,
      titulo: baseDay.titulo,
      resumo: baseDay.resumo,
      curadoPorIA: baseDay.curadoPorIA,
      modeloIA: baseDay.modeloIA,
      fontePois: baseDay.fontePois,
    });

    input.set((current) => {
      const activeIndex = current.diaAtivoIdx;
      const dias = [...(current.resultadoViagem?.dias ?? [])];
      const dayIndex = dias.findIndex((day) => day.id === baseDay.id);
      if (dayIndex < 0) return {};
      dias[dayIndex] = recalculated;
      const nextTrip = { ...current.resultadoViagem!, dias };
      return {
        resultadoViagem: nextTrip,
        resultadoAlgoritmo: dias[activeIndex] ?? recalculated,
        paradaFocadaId: null,
        faseAnimacao: 'executando',
        animacaoToken: current.animacaoToken + 1,
      };
    });
    return true;
  } catch {
    return false;
  }
}

async function adicionarParadaAtiva(input: {
  get: () => RouteState;
  set: RouteSetter;
  poi: POI;
}): Promise<{ ok: boolean; erro?: string }> {
  const state = input.get();
  const trip = state.resultadoViagem;
  const baseDay = state.resultadoAlgoritmo;
  if (!trip || !baseDay) {
    return { ok: false, erro: 'Gere um roteiro antes de adicionar uma parada.' };
  }
  if (baseDay.paradasComHorario.length >= MAX_PARADAS_DIA) {
    return {
      ok: false,
      erro: `Limite de ${MAX_PARADAS_DIA} paradas neste dia. Remova ou troque uma parada antes de adicionar outra.`,
    };
  }
  if (baseDay.paradasComHorario.some((stop) => stop.poiId === input.poi.id)) {
    return { ok: false, erro: 'Este lugar já está no roteiro deste dia.' };
  }
  const origin =
    state.origem ??
    (state.cidade ? { lat: state.cidade.lat, lng: state.cidade.lng, nome: state.cidade.nomeCompleto } : null);
  if (!origin) {
    return { ok: false, erro: 'Ponto de partida indefinido para recalcular o dia.' };
  }

  const novoPoi: POI = {
    ...input.poi,
    obrigatoria: true,
    iconePrincipal: true,
    refeicao: input.poi.refeicao ?? 'nenhuma',
  };
  const sourcePois = state.pois.some((p) => p.id === novoPoi.id)
    ? state.pois.map((p) => (p.id === novoPoi.id ? { ...p, ...novoPoi } : p))
    : [...state.pois, novoPoi];

  const plannedStops: POI[] = [];
  for (const stop of baseDay.paradasComHorario) {
    const source = sourcePois.find((poi) => poi.id === stop.poiId);
    if (!source) continue;
    plannedStops.push({
      ...source,
      tempoVisitaMin: stop.tempoVisitaMin,
      papel: stop.papel,
      motivo: stop.motivo,
      isHiddenGem: stop.isHiddenGem,
      refeicao: stop.refeicao ?? 'nenhuma',
      obrigatoria: Boolean(stop.obrigatoria),
    });
  }
  plannedStops.push(novoPoi);

  try {
    const [{ otimizarDia }, travel] = await Promise.all([
      import('@/lib/otimizarDia'),
      loadMatrixTravel(origin, plannedStops, sourcePois),
    ]);
    const optimized = otimizarDia({
      pois: plannedStops,
      candidatos: sourcePois,
      inicioMin: parseHHMM(baseDay.horaInicio),
      fimMin: parseHHMM(baseDay.horaFim),
      data: baseDay.data,
      retornaOrigem: baseDay.retornaOrigem,
      deslocamentoMin: travel,
      previsaoDia: baseDay.clima,
    });
    if (!optimized.some((stop) => stop.id === novoPoi.id)) {
      return {
        ok: false,
        erro: 'Não foi possível encaixar este lugar na janela de horários deste dia. Tente outro dia ou remova uma parada.',
      };
    }
    const ordered = optimized.map((poi) => ({
      ...poi,
      inicioSugeridoMin: poi.inicioMin,
      obrigatoria: Boolean(poi.obrigatoria || poi.id === novoPoi.id),
    }));
    const workerResult = await runDayWorker({
      origem: origin,
      cidade: state.cidade?.nome ?? origin.nome,
      tempoOrcamentoMin: parseHHMM(baseDay.horaFim) - parseHHMM(baseDay.horaInicio),
      horaInicio: baseDay.horaInicio,
      data: baseDay.data,
      retornaOrigem: baseDay.retornaOrigem,
      manterOrdemCurada: true,
      pois: ordered,
      candidatosTotais: sourcePois,
    });
    const recalculated = await enrichWithDirections({
      ...workerResult,
      numeroDia: baseDay.numeroDia,
      data: baseDay.data,
      rotuloDia: baseDay.rotuloDia,
      tipoDia: baseDay.tipoDia,
      horaInicio: baseDay.horaInicio,
      horaFim: baseDay.horaFim,
      titulo: baseDay.titulo,
      resumo: baseDay.resumo,
      curadoPorIA: baseDay.curadoPorIA,
      modeloIA: baseDay.modeloIA,
      fontePois: baseDay.fontePois,
      ...(baseDay.clima ? { clima: baseDay.clima } : {}),
    });

    if (!recalculated.paradasComHorario.some((stop) => stop.poiId === novoPoi.id)) {
      return {
        ok: false,
        erro: 'Com os tempos reais de deslocamento, este lugar não coube nos horários deste dia.',
      };
    }

    input.set((current) => {
      const activeIndex = current.diaAtivoIdx;
      const dias = [...(current.resultadoViagem?.dias ?? [])];
      const dayIndex = dias.findIndex((day) => day.id === baseDay.id);
      if (dayIndex < 0) return {};
      dias[dayIndex] = recalculated;
      const nextTrip = { ...current.resultadoViagem!, dias };
      const jaObrigatorio = current.lugaresObrigatorios.some((p) => p.id === novoPoi.id);
      return {
        pois: sourcePois,
        lugaresObrigatorios: jaObrigatorio ? current.lugaresObrigatorios : [...current.lugaresObrigatorios, novoPoi],
        resultadoViagem: nextTrip,
        resultadoAlgoritmo: dias[activeIndex] ?? recalculated,
        paradaFocadaId: novoPoi.id,
        faseAnimacao: 'executando',
        animacaoToken: current.animacaoToken + 1,
      };
    });
    return { ok: true };
  } catch {
    return { ok: false, erro: 'Falha ao recalcular o dia com o novo lugar.' };
  }
}

const defaults = defaultTripDates();

export const useRouteStore = create<RouteState>()(
  persist(
    (set, get) => ({
      cidade: null,
      origem: null,
      dataChegada: defaults.dataChegada,
      horaChegada: defaults.horaChegada,
      dataPartida: defaults.dataPartida,
      horaPartida: defaults.horaPartida,
      retornaOrigem: true,
      preferencia: '',

      pois: [],
      lugaresObrigatorios: [],
      paradaFocadaId: null,

      curiosidades: [],
      curiosidadesCarregando: false,

      algoritmoStatus: 'ocioso',
      algoritmoErro: null,
      resultadoViagem: null,
      diaAtivoIdx: 0,
      resultadoAlgoritmo: null,
      faseAnimacao: 'parado',
      animacaoToken: 0,
      rotaCompartilhadaAtiva: false,

      setCidade: (cidade) => set({ cidade }),
      setOrigem: (origem) => set({ origem }),
      setDataChegada: (dataChegada) => set({ dataChegada }),
      setHoraChegada: (horaChegada) => set({ horaChegada }),
      setDataPartida: (dataPartida) => set({ dataPartida }),
      setHoraPartida: (horaPartida) => set({ horaPartida }),
      setRetornaOrigem: (retornaOrigem) => set({ retornaOrigem }),
      setPreferencia: (preferencia) => set({ preferencia }),
      setParadaFocadaId: (paradaFocadaId) => set({ paradaFocadaId }),
      setFaseAnimacao: (faseAnimacao) => set({ faseAnimacao }),

      adicionarLugarObrigatorio: (poi) => {
        const marcado: POI = { ...poi, obrigatoria: true, iconePrincipal: true };
        set((s) => {
          if (s.lugaresObrigatorios.some((item) => item.id === marcado.id)) return {};
          return { lugaresObrigatorios: [...s.lugaresObrigatorios, marcado] };
        });
      },

      removerLugarObrigatorio: (poiId) => {
        set((s) => ({
          lugaresObrigatorios: s.lugaresObrigatorios.filter((item) => item.id !== poiId),
        }));
      },

      selecionarDia: (idx) => {
        const { resultadoViagem } = get();
        if (!resultadoViagem) return;
        const dia = resultadoViagem.dias[idx];
        if (!dia) return;
        const reducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        set((s) => ({
          diaAtivoIdx: idx,
          resultadoAlgoritmo: dia,
          paradaFocadaId: null,
          faseAnimacao: reducedMotion ? 'concluido' : 'executando',
          animacaoToken: s.animacaoToken + 1,
        }));
      },

      adicionarParada: async (poi) => adicionarParadaAtiva({ get, set, poi }),
      removerParada: async (poiId) => editarParadaAtiva({ get, set, poiId }),
      trocarParada: async (poiId, replacementPoiId) => editarParadaAtiva({ get, set, poiId, replacementPoiId }),

      aplicarRoteiroCompartilhado: (snapshot) => {
        set({
          cidade: snapshot.cidade,
          origem: snapshot.origem,
          dataChegada: snapshot.dataChegada,
          horaChegada: snapshot.horaChegada,
          dataPartida: snapshot.dataPartida,
          horaPartida: snapshot.horaPartida,
          retornaOrigem: snapshot.retornaOrigem,
          preferencia: snapshot.preferencia,
          pois: snapshot.pois,
          lugaresObrigatorios: snapshot.lugaresObrigatorios,
          resultadoViagem: snapshot.resultadoViagem,
          diaAtivoIdx: snapshot.diaAtivoIdx,
          resultadoAlgoritmo: snapshot.resultadoViagem.dias[snapshot.diaAtivoIdx] ?? snapshot.resultadoViagem.dias[0] ?? null,
          paradaFocadaId: null,
          algoritmoStatus: 'concluido',
          algoritmoErro: null,
          curiosidades: [],
          curiosidadesCarregando: false,
          faseAnimacao: 'concluido',
          rotaCompartilhadaAtiva: true,
        });
      },

      atualizarClima: async () => {
        const state = get();
        const trip = state.resultadoViagem;
        const baseDay = state.resultadoAlgoritmo;
        const ponto = state.cidade ?? state.origem;
        if (!trip || !baseDay || !ponto) return;
        const datas = trip.dias.map((d) => d.data);
        const previsoes = await fetchPrevisoesPorDia(ponto.lat, ponto.lng, datas);
        if (Object.keys(previsoes).length === 0) return;
        const { detectarMudancaClima } = await import('@/lib/weatherPlanning');

        set((current) => {
          if (!current.resultadoViagem) return {};
          const dias = current.resultadoViagem.dias.map((dia) => {
            const nova = previsoes[dia.data];
            if (!nova) return { ...dia, clima: undefined, sugestaoClima: null };
            const idsNoDia = new Set(dia.paradasComHorario.map((p) => p.poiId));
            const sugestao = detectarMudancaClima(
              dia.paradasComHorario.map((p) => ({
                poiId: p.poiId,
                nome: p.nome,
                categoria: p.categoria,
                grupo: p.grupo,
              })),
              dia.clima,
              nova,
              current.pois,
              idsNoDia,
            );
            return sugestao
              ? { ...dia, sugestaoClima: sugestao }
              : { ...dia, clima: nova, sugestaoClima: null };
          });
          const nextTrip = { ...current.resultadoViagem, dias };
          return {
            resultadoViagem: nextTrip,
            resultadoAlgoritmo: dias[current.diaAtivoIdx] ?? dias[0] ?? null,
          };
        });
      },

      aceitarSugestaoClima: async () => {
        const state = get();
        const baseDay = state.resultadoAlgoritmo;
        const sugestao = baseDay?.sugestaoClima;
        if (!baseDay || !sugestao) return false;

        let ok = true;
        if (sugestao.paradaRemoverId && sugestao.paradaSugeridaId) {
          ok = await editarParadaAtiva({
            get,
            set,
            poiId: sugestao.paradaRemoverId,
            replacementPoiId: sugestao.paradaSugeridaId,
          });
        }
        set((current) => {
          if (!current.resultadoViagem) return {};
          const dias = current.resultadoViagem.dias.map((dia) =>
            dia.id === baseDay.id
              ? { ...dia, clima: sugestao.novaPrevisao, sugestaoClima: null }
              : dia,
          );
          return {
            resultadoViagem: { ...current.resultadoViagem, dias },
            resultadoAlgoritmo: dias[current.diaAtivoIdx] ?? null,
          };
        });
        return ok;
      },

      descartarSugestaoClima: () => {
        set((current) => {
          if (!current.resultadoViagem || !current.resultadoAlgoritmo) return {};
          const baseDay = current.resultadoAlgoritmo;
          const novaPrevisao = baseDay.sugestaoClima?.novaPrevisao ?? baseDay.clima;
          const dias = current.resultadoViagem.dias.map((dia) =>
            dia.id === baseDay.id
              ? { ...dia, clima: novaPrevisao, sugestaoClima: null }
              : dia,
          );
          return {
            resultadoViagem: { ...current.resultadoViagem, dias },
            resultadoAlgoritmo: dias[current.diaAtivoIdx] ?? null,
          };
        });
      },

      repetirAnimacao: () => {
        const { resultadoAlgoritmo } = get();
        if (!resultadoAlgoritmo || resultadoAlgoritmo.passos.length === 0) return;
        set((s) => ({
          faseAnimacao: 'executando',
          animacaoToken: s.animacaoToken + 1,
        }));
      },

      gerarRoteiro: async () => {
        const {
          origem,
          cidade,
          dataChegada,
          horaChegada,
          dataPartida,
          horaPartida,
          retornaOrigem,
          preferencia,
          lugaresObrigatorios,
        } = get();

        const pontoBase =
          origem ??
          (cidade ? { lat: cidade.lat, lng: cidade.lng, nome: cidade.nomeCompleto } : null);

        if (!pontoBase) {
          set({
            algoritmoStatus: 'erro',
            algoritmoErro: 'Selecione uma cidade ou defina seu ponto de partida antes de planejar.',
            faseAnimacao: 'parado',
          });
          return false;
        }

        const { dias: diasPlanejados, erro: erroDatas } = buildTripDays(
          dataChegada,
          horaChegada,
          dataPartida,
          horaPartida,
        );
        if (erroDatas || diasPlanejados.length === 0) {
          set({
            algoritmoStatus: 'erro',
            algoritmoErro: erroDatas || 'Revise as datas e horários da estadia.',
            faseAnimacao: 'parado',
          });
          return false;
        }

        if (!origem && cidade) {
          set({ origem: pontoBase });
        }

        const nomeCidade = cidade?.nome || pontoBase.nome.split(',')[0] || 'seu destino';

        clearShareHashFromWindow();
        set({
          algoritmoStatus: 'buscando_pois',
          algoritmoErro: null,
          resultadoViagem: null,
          resultadoAlgoritmo: null,
          diaAtivoIdx: 0,
          pois: [],
          paradaFocadaId: null,
          faseAnimacao: 'parado',
          curiosidades: [],
          curiosidadesCarregando: true,
          rotaCompartilhadaAtiva: false,
        });

        // Dispara em paralelo o modelo leve para curiosidades da cidade durante o carregamento
        const curiositiesPromise = fetch('/api/curiosities', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cidade: nomeCidade, dias: diasPlanejados.length }),
        })
          .then(async (r) => {
            if (!r.ok) return;
            const d = (await r.json()) as { curiosidades?: CuriosidadeCidade[] };
            if (Array.isArray(d.curiosidades) && d.curiosidades.length > 0) {
              set({ curiosidades: d.curiosidades, curiosidadesCarregando: false });
            } else {
              set({ curiosidadesCarregando: false });
            }
          })
          .catch(() => {
            set({ curiosidadesCarregando: false });
          });

        void curiositiesPromise;

        try {
          const raio = diasPlanejados.length >= 6 ? 13000 : 10000;
          const targetLat = cidade?.lat ?? pontoBase.lat;
          const targetLng = cidade?.lng ?? pontoBase.lng;
          const weatherPromise = fetchPrevisoesPorDia(
            targetLat,
            targetLng,
            diasPlanejados.map((d) => d.data),
          );

          const poiParams = new URLSearchParams({
            lat: String(targetLat),
            lng: String(targetLng),
            cidade: nomeCidade,
            radius: String(raio),
            dias: String(diasPlanejados.length),
          });
          if (cidade?.pais) poiParams.set('pais', cidade.pais);
          if (cidade?.estado) poiParams.set('estado', cidade.estado);
          if (preferencia.trim()) poiParams.set('pref', preferencia.trim());
          const poiRes = await fetch(`/api/pois?${poiParams.toString()}`);
          if (!poiRes.ok) {
            let errMsg = 'Não foi possível consultar os lugares desta região.';
            try {
              const errBody = (await poiRes.json()) as { error?: string };
              if (errBody?.error) errMsg = errBody.error;
            } catch {
              // mantem mensagem padrao
            }
            throw new Error(errMsg);
          }
          const poiData = (await poiRes.json()) as { pois?: POI[]; fonte?: 'osm' | 'mapbox' };
          const poisBuscados = poiData.pois ?? [];
          const obrigatoriosIds = new Set(lugaresObrigatorios.map((p) => p.id));
          const pois = [
            ...lugaresObrigatorios.map((p) => ({ ...p, obrigatoria: true, iconePrincipal: true })),
            ...poisBuscados.filter((p) => !obrigatoriosIds.has(p.id)),
          ];

          if (pois.length === 0) {
            set({
              algoritmoStatus: 'erro',
              algoritmoErro:
                'Nenhum ponto encontrado neste raio. Tente escolher o centro da cidade ou outro ponto de partida.',
              faseAnimacao: 'parado',
            });
            return false;
          }

          set({ pois, algoritmoStatus: 'curando_ia' });

          const curadoriaResultado = await curarDiasEmLotes<POI>({
            nomeCidade,
            diasPlanejados,
            pois,
            chunkSize: 7,
            maxRetries: 1,
            retryDelayMs: 600,
            fetchChunk: async (lote, idsEvitar) => {
              const curateRes = await fetch('/api/curate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  cidade: nomeCidade,
                  origem: pontoBase,
                  dias: lote,
                  totalDiasViagem: diasPlanejados.length,
                  idsEvitar,
                  retornaOrigem,
                  preferencia,
                  pois,
                }),
              });

              if (!curateRes.ok) {
                return {
                  ok: false,
                  status: curateRes.status,
                  error: `Curadoria retornou HTTP ${curateRes.status}`,
                };
              }

              const curadoria = (await curateRes.json()) as BatchCurateResult;
              return { ok: true, data: curadoria };
            },
          });

          const { tituloViagem, resumoViagem, curadoPorIA, modeloIA, aviso } = curadoriaResultado;
          const [{ otimizarDia, redistribuirParadasPorProximidade }, { redistribuirDiasPorClima }, { evalOpeningHoursForDay }, previsoesPorDia] =
            await Promise.all([
              import('@/lib/otimizarDia'),
              import('@/lib/weatherPlanning'),
              import('@/lib/openingHours'),
              weatherPromise,
            ]);
          const diasProximos = redistribuirParadasPorProximidade(curadoriaResultado.diasCurados);
          const diasComObrigatorios = garantirLugaresObrigatoriosNosDias(diasProximos, lugaresObrigatorios);
          const diasCurados = redistribuirDiasPorClima(
            diasComObrigatorios,
            previsoesPorDia,
            (poi, dateISO) =>
              Boolean(
                poi.openingHoursRaw &&
                  evalOpeningHoursForDay(poi.openingHoursRaw, dateISO, poi.pais ?? '', poi.estado ?? '').estado === 'fechado',
              ),
          );

          set({ algoritmoStatus: 'calculando' });

          const diasCalculados = await Promise.all(
            diasCurados.map(async (item) => {
              const previsaoDia = previsoesPorDia[item.plan.data];
              const matrixTravel = await loadMatrixTravel(pontoBase, item.pois, pois);
              const optimized = otimizarDia({
                pois: item.pois,
                candidatos: pois,
                inicioMin: parseHHMM(item.plan.horaInicio),
                fimMin: parseHHMM(item.plan.horaFim),
                data: item.plan.data,
                retornaOrigem,
                deslocamentoMin: matrixTravel,
                previsaoDia,
              });
              const ordenadas = optimized.map((stop) => ({
                ...stop,
                inicioSugeridoMin: stop.inicioMin,
                papel: stop.refeicao === 'almoco' ? 'Almoço' : stop.refeicao === 'jantar' ? 'Jantar' : stop.refeicao === 'cafe' ? 'Café' : /almoço|almoco|jantar|café|cafe/i.test(stop.papel ?? '') ? 'Parada' : stop.papel,
              }));
              const base = await runDayWorker({
                origem: pontoBase,
                cidade: nomeCidade,
                tempoOrcamentoMin: item.plan.orcamentoMin,
                horaInicio: item.plan.horaInicio,
                data: item.plan.data,
                retornaOrigem,
                manterOrdemCurada: item.manterOrdemCurada,
                pois: ordenadas,
                candidatosTotais: pois,
              });

              const enriched = await enrichWithDirections({
                ...base,
                numeroDia: item.plan.numero,
                data: item.plan.data,
                rotuloDia: item.plan.rotulo,
                tipoDia: item.plan.tipoDia,
                horaInicio: item.plan.horaInicio,
                horaFim: item.plan.horaFim,
                titulo: item.titulo,
                resumo: item.resumo,
                curadoPorIA,
                modeloIA,
                fontePois: poiData.fonte ?? base.fontePois,
                ...(previsoesPorDia[item.plan.data] ? { clima: previsoesPorDia[item.plan.data] } : {}),
              });

              return enriched;
            }),
          );

          const diasValidos = diasCalculados.filter((d) => d.paradasComHorario.length > 0);
          if (diasValidos.length === 0) {
            set({
              algoritmoStatus: 'erro',
              algoritmoErro:
                'Não foi possível encaixar os locais nos horários informados. Tente ampliar a estadia.',
              faseAnimacao: 'parado',
            });
            return false;
          }

          const viagem: ResultadoViagem = {
            id: crypto.randomUUID(),
            tituloViagem,
            resumoViagem,
            curadoPorIA,
            modeloIA,
            fontePois: poiData.fonte ?? 'osm',
            ...(aviso ? { aviso } : {}),
            dias: diasValidos,
          };

          const reducedMotion =
            typeof window !== 'undefined' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;

          set((s) => ({
            algoritmoStatus: 'concluido',
            resultadoViagem: viagem,
            diaAtivoIdx: 0,
            resultadoAlgoritmo: diasValidos[0],
            faseAnimacao: reducedMotion ? 'concluido' : 'executando',
            animacaoToken: s.animacaoToken + 1,
          }));
          return true;
        } catch (err) {
          set({
            algoritmoStatus: 'erro',
            algoritmoErro:
              err instanceof Error ? err.message : 'Erro inesperado ao montar os roteiros.',
            faseAnimacao: 'parado',
          });
          return false;
        }
      },

      reiniciar: () => {
        clearShareHashFromWindow();
        set({
          pois: [],
          lugaresObrigatorios: [],
          paradaFocadaId: null,
          curiosidades: [],
          curiosidadesCarregando: false,
          algoritmoStatus: 'ocioso',
          algoritmoErro: null,
          resultadoViagem: null,
          diaAtivoIdx: 0,
          resultadoAlgoritmo: null,
          faseAnimacao: 'parado',
          rotaCompartilhadaAtiva: false,
        });
      },
    }),
    {
      name: 'rotaboa-route-storage-v5',
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<RouteState> | undefined;
        const restored = restoreRouteSnapshot(persisted);
        return {
          ...currentState,
          ...persisted,
          ...restored,
          algoritmoStatus: restored.resultadoViagem ? 'concluido' : 'ocioso',
          algoritmoErro: null,
          curiosidadesCarregando: false,
          faseAnimacao: restored.resultadoViagem ? 'concluido' : 'parado',
        };
      },
      partialize: (state) => ({
        cidade: state.cidade,
        origem: state.origem,
        dataChegada: state.dataChegada,
        horaChegada: state.horaChegada,
        dataPartida: state.dataPartida,
        horaPartida: state.horaPartida,
        retornaOrigem: state.retornaOrigem,
        preferencia: state.preferencia,
        resultadoViagem: state.resultadoViagem,
        diaAtivoIdx: state.diaAtivoIdx,
        pois: state.pois,
        lugaresObrigatorios: state.lugaresObrigatorios,
      }),
    },
  ),
);
