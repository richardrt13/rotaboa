import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  buildTripDays,
  defaultTripDates,
  resolveDestinationMinDate,
  todayInTimeZone,
} from '@/lib/tripDays';
import { curarDiasEmLotes, type BatchCurateResult } from '@/lib/curateBatches';
import { restoreRouteSnapshot } from '@/lib/routePersistence';
import { MAX_PARADAS_DIA, garantirLugaresObrigatoriosNosDias } from '@/lib/routeEditing';
import { criarPoiDeEvento, type EventoDescoberto } from '@/lib/eventsHelpers';
import { clearShareHashFromWindow, type DecodedShareState } from '@/lib/routeShare';
import { evalOpeningHoursForDay, isHorarioDesconhecido } from '@/lib/openingHours';
import { otimizarDia, redistribuirParadasPorProximidade } from '@/lib/otimizarDia';
import {
  agruparPrevisaoPorDia,
  detectarMudancaClima,
  redistribuirDiasPorClima,
  type OpenMeteoRawResponse,
  type PrevisaoDia,
} from '@/lib/weatherPlanning';
import { calcularRotaOtima } from '@/lib/routeCore';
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
  const index = (poi: POI | null) => {
    if (!poi) return 0;
    const found = pool.findIndex((p) => p.id === poi.id);
    return found >= 0 ? found + 1 : -1;
  };
  return (a: POI | null, b: POI | null) => {
    const i = index(a);
    const j = index(b);
    const distM = haversineMetros(a ?? origin, b ?? origin);
    if (i < 0 || j < 0) {
      return duracaoRecomendada(construirComparativo({ distanciaM: distM }));
    }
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
  const fullPayload = { ...payload, maxParadas: 8 };
  if (typeof Worker === 'undefined') {
    return calcularRotaOtima(fullPayload);
  }
  return new Promise<ResultadoRota>((resolve) => {
    let settled = false;
    const fallbackMainThread = () => {
      if (settled) return;
      settled = true;
      resolve(calcularRotaOtima(fullPayload));
    };
    try {
      const worker = new Worker(new URL('./routeWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent) => {
        if (settled) return;
        settled = true;
        const { type, payload: msg } = e.data as { type: string; payload: unknown };
        worker.terminate();
        if (type === 'sucesso') resolve(msg as ResultadoRota);
        else resolve(calcularRotaOtima(fullPayload));
      };
      worker.onerror = () => {
        worker.terminate();
        fallbackMainThread();
      };
      worker.postMessage(fullPayload);
    } catch {
      fallbackMainThread();
    }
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

  const revalidarComFallback = (): ResultadoRota => {
    let cursor = parseHHMM(diaBase.horaInicio);
    const horaFimMin = parseHHMM(diaBase.horaFim);
    const mealWindows: Record<string, [number, number]> = { almoco: [690, 840], cafe: [900, 1020], jantar: [1110, 1230] };
    const paradasValidas: ResultadoRota['paradasComHorario'] = [];
    const tempoLivreFallback: Array<{ inicioMin: number; fimMin: number }> = [];
    let ultimaComidaFim: number | null = null;
    let teveAtracaoAposComida = false;
    let prevCoord = diaBase.polyline[0];

    for (const parada of diaBase.paradasComHorario) {
      const dist = haversineMetros(prevCoord, { lat: parada.lat, lng: parada.lng });
      const deslocamento = construirComparativo({ distanciaM: dist });
      const desloc = duracaoRecomendada(deslocamento);
      const chegadaBruta = cursor + desloc;
      const eventoFixo = parada.eventoFixo;
      const horarios = !eventoFixo && parada.openingHoursRaw
        ? evalOpeningHoursForDay(parada.openingHoursRaw, diaBase.data, parada.pais ?? '', parada.estado ?? '')
        : null;
      if (horarios?.estado === 'fechado') continue;
      if (eventoFixo && chegadaBruta > eventoFixo.inicioMin + 15) continue;
      const refeicao = eventoFixo ? 'nenhuma' : (parada.refeicao ?? 'nenhuma');
      const janela = refeicao !== 'nenhuma' ? mealWindows[refeicao] : undefined;
      const duracaoEfetiva = eventoFixo ? Math.max(30, eventoFixo.duracaoMin) : parada.tempoVisitaMin;
      const abreMin = !eventoFixo && parada.abre ? parseHHMM(parada.abre) : undefined;
      const fechaMin = !eventoFixo && parada.fecha ? parseHHMM(parada.fecha) : undefined;
      let chegada = eventoFixo
        ? Math.max(chegadaBruta, eventoFixo.inicioMin)
        : Math.max(chegadaBruta, abreMin ?? chegadaBruta, janela?.[0] ?? chegadaBruta);
      let saida = chegada + duracaoEfetiva;
      if (!eventoFixo && horarios?.estado === 'aberto') {
        const slot = horarios.intervalos
          .map((interval) => ({
            start: Math.max(chegadaBruta, janela?.[0] ?? chegadaBruta, parseHHMM(interval.abre)),
            end: parseHHMM(interval.fecha) + (interval.fechaDiaSeguinte ? 1440 : 0),
          }))
          .find((interval) => interval.start <= (janela?.[1] ?? Number.POSITIVE_INFINITY) && interval.start + duracaoEfetiva <= interval.end && interval.start + duracaoEfetiva <= horaFimMin);
        if (!slot) continue;
        chegada = slot.start;
        saida = chegada + duracaoEfetiva;
      }
      const fallbackHoursInvalid = !eventoFixo && (!parada.openingHoursRaw || horarios?.estado === 'desconhecido') && fechaMin !== undefined && saida > fechaMin;
      const comidaAnteriorInvalida = !eventoFixo && parada.grupo === 'gastronomia' && ultimaComidaFim !== null && (chegada - ultimaComidaFim < 90 || !teveAtracaoAposComida);
      if ((janela && chegada > janela[1]) || saida > horaFimMin || fallbackHoursInvalid || comidaAnteriorInvalida) continue;

      if (chegada > chegadaBruta + 45) tempoLivreFallback.push({ inicioMin: chegadaBruta, fimMin: chegada });
      if (parada.grupo === 'gastronomia') { ultimaComidaFim = saida; teveAtracaoAposComida = false; }
      else if (ultimaComidaFim !== null) teveAtracaoAposComida = true;
      cursor = saida;
      prevCoord = { lat: parada.lat, lng: parada.lng };
      paradasValidas.push({
        ...parada,
        ordem: paradasValidas.length + 1,
        tempoDeslocamentoMin: desloc,
        distanciaTrechoM: Math.round(dist),
        deslocamento,
        chegadaMin: chegada,
        saidaMin: saida,
        chegadaFormatada: formatHHMM(chegada),
        saidaFormatada: formatHHMM(saida),
      });
    }

    const origin = diaBase.polyline[0];
    const nextPolyline = [
      origin,
      ...paradasValidas.map((p) => ({ lat: p.lat, lng: p.lng })),
      ...(diaBase.retornaOrigem && paradasValidas.length > 0 ? [origin] : []),
    ];
    const nextTrechos: TrechoRota[] = [];
    for (let i = 0; i < nextPolyline.length - 1; i++) {
      const a = nextPolyline[i];
      const b = nextPolyline[i + 1];
      const isRetorno = diaBase.retornaOrigem && i === nextPolyline.length - 2;
      nextTrechos.push({
        indice: i,
        de: i === 0 ? 'origem' : paradasValidas[i - 1]?.poiId ?? 'origem',
        para: isRetorno ? 'origem' : paradasValidas[i]?.poiId ?? 'origem',
        isRetorno,
        coordinates: [[a.lng, a.lat], [b.lng, b.lat]],
      });
    }
    const retornoDist = diaBase.retornaOrigem && paradasValidas.length > 0
      ? Math.round(haversineMetros(prevCoord, origin))
      : 0;
    const retornoDeslocamento = retornoDist > 0 ? construirComparativo({ distanciaM: retornoDist }) : undefined;
    const tempoRetornoMin = retornoDeslocamento ? duracaoRecomendada(retornoDeslocamento) : 0;
    const tempoDeslocamentoTotalMin = paradasValidas.reduce((s, p) => s + p.tempoDeslocamentoMin, 0) + tempoRetornoMin;
    const tempoVisitaTotalMin = paradasValidas.reduce((s, p) => s + p.tempoVisitaMin, 0);
    const distanciaTotalM = paradasValidas.reduce((s, p) => s + p.distanciaTrechoM, 0) + retornoDist;

    return {
      ...diaBase,
      paradasComHorario: paradasValidas,
      paradasOrdenadas: paradasValidas.map((p) => p.poiId),
      polyline: nextPolyline,
      trechos: nextTrechos,
      tempoLivre: tempoLivreFallback,
      distanciaTotalM,
      tempoDeslocamentoTotalMin,
      tempoVisitaTotalMin,
      tempoTotalMin: tempoDeslocamentoTotalMin + tempoVisitaTotalMin,
      tempoRetornoMin,
      distanciaRetornoM: retornoDist,
      retornoDeslocamento,
      fonteTrajeto: 'estimativa_linear',
    };
  };

  try {
    const coords = diaBase.polyline.map((c) => `${c.lng},${c.lat}`).join(';');
    const dirParams = new URLSearchParams({ coords, meio: 'carro' });
    const locations = diaBase.polyline.map((c) => [c.lng, c.lat] as [number, number]);
    const [dirRes, walkMatrix] = await Promise.all([
      fetch(`/api/route?${dirParams.toString()}`),
      fetchMatrixDurations(locations, 'pe'),
    ]);
    if (!dirRes.ok) return revalidarComFallback();

    const dirData = (await dirRes.json()) as {
      coordinates: Array<[number, number]>;
      distanceM: number;
      durationMin: number;
      legs: Array<{ distanceM: number; durationMin: number; coordinates?: Array<[number, number]> }>;
    };
    if (!dirData.coordinates || dirData.coordinates.length < 2) {
      return revalidarComFallback();
    }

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
      const eventoFixo = parada.eventoFixo;
      const horarios = !eventoFixo && parada.openingHoursRaw
        ? evalOpeningHoursForDay(parada.openingHoursRaw, diaBase.data, parada.pais ?? '', parada.estado ?? '')
        : null;
      const abreMin = !eventoFixo && parada.abre ? parseHHMM(parada.abre) : undefined;
      const refeicao = eventoFixo ? 'nenhuma' : (parada.refeicao ?? 'nenhuma');
      const janela = refeicao !== 'nenhuma' ? mealWindows[refeicao] : undefined;
      const duracaoEfetiva = eventoFixo ? Math.max(30, eventoFixo.duracaoMin) : parada.tempoVisitaMin;
      let chegada = eventoFixo
        ? Math.max(chegadaBruta, eventoFixo.inicioMin)
        : Math.max(chegadaBruta, abreMin ?? chegadaBruta, janela?.[0] ?? chegadaBruta);
      let saida = chegada + duracaoEfetiva;
      const fechaMin = !eventoFixo && parada.fecha ? parseHHMM(parada.fecha) : undefined;
      if (eventoFixo && chegadaBruta > eventoFixo.inicioMin + 15) {
        invalidIds.add(parada.poiId);
        continue;
      }
      if (horarios?.estado === 'fechado') {
        invalidIds.add(parada.poiId);
        continue;
      }
      if (!eventoFixo && horarios?.estado === 'aberto') {
        const slot = horarios.intervalos.map((interval) => ({
          start: Math.max(chegadaBruta, janela?.[0] ?? chegadaBruta, parseHHMM(interval.abre)),
          end: parseHHMM(interval.fecha) + (interval.fechaDiaSeguinte ? 1440 : 0),
        })).find((interval) => interval.start <= (janela?.[1] ?? Number.POSITIVE_INFINITY) && interval.start + duracaoEfetiva <= interval.end && interval.start + duracaoEfetiva <= horaFimMin);
        if (!slot) {
          invalidIds.add(parada.poiId);
          continue;
        }
        chegada = slot.start;
        saida = chegada + duracaoEfetiva;
      }
      const fallbackHoursInvalid = !eventoFixo && (!parada.openingHoursRaw || horarios?.estado === 'desconhecido') && fechaMin !== undefined && saida > fechaMin;
      const comidaAnteriorInvalida = !eventoFixo && parada.grupo === 'gastronomia' && ultimaComidaFim !== null && (chegada - ultimaComidaFim < 90 || !teveAtracaoAposComida);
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
        tempoVisitaMin: duracaoEfetiva,
        papel: eventoFixo ? (parada.papel || 'Evento') : janela ? ({ almoco: 'Almoço', cafe: 'Café', jantar: 'Jantar' } as Record<string, string>)[refeicao] : /almoço|almoco|jantar|café|cafe/i.test(parada.papel ?? '') ? 'Parada' : parada.papel,
        motivo: janela && /almoço|almoco|jantar|café|cafe/i.test(parada.motivo ?? '') ? 'Refeição encaixada no horário calculado do dia.' : parada.motivo,
        tempoDeslocamentoMin: desloc,
        distanciaTrechoM: dist,
        deslocamento,
        chegadaMin: chegada,
        saidaMin: saida,
        chegadaFormatada: formatHHMM(chegada),
        saidaFormatada: formatHHMM(saida),
        horarioDesconhecido: eventoFixo ? false : isHorarioDesconhecido(parada.openingHoursRaw, horarios?.estado, parada.abre, parada.fecha),
        obrigatoria: Boolean(parada.obrigatoria),
        ...(eventoFixo ? { eventoFixo } : {}),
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
    return revalidarComFallback();
  }
}

type RouteSetter = (partial: Partial<RouteState> | ((state: RouteState) => Partial<RouteState>)) => void;

async function fetchPrevisoesPorDia(
  lat: number,
  lng: number,
  datas: string[],
): Promise<Record<string, PrevisaoDia>> {
  try {
    const resp = await fetch(`/api/weather?lat=${lat}&lng=${lng}&tz=auto`);
    if (!resp.ok) return {};
    const raw = (await resp.json()) as OpenMeteoRawResponse;
    return agruparPrevisaoPorDia(raw, datas);
  } catch {
    return {};
  }
}

async function fetchEventosCidade(params: {
  cidade: string;
  inicio: string;
  fim: string;
  lat: number;
  lng: number;
  pais?: string;
  escopo?: 'cidade' | 'estado';
}): Promise<POI[]> {
  try {
    const qs = new URLSearchParams({
      cidade: params.cidade,
      inicio: params.inicio,
      fim: params.fim,
      lat: String(params.lat),
      lng: String(params.lng),
    });
    if (params.pais) qs.set('pais', params.pais);
    if (params.escopo === 'estado') qs.set('escopo', 'estado');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 16000);
    const resp = await fetch(`/api/events?${qs.toString()}`, { signal: controller.signal });
    window.clearTimeout(timer);
    if (!resp.ok) return [];
    const data = (await resp.json()) as { eventos?: EventoDescoberto[] };
    return (data.eventos ?? []).map((ev) => criarPoiDeEvento(ev, { obrigatoria: false }));
  } catch {
    return [];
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
      ...(stop.eventoFixo ? { eventoFixo: stop.eventoFixo } : {}),
    });
  }

  try {
    const travel = await loadMatrixTravel(origin, plannedStops, sourcePois);
    const idsOutrosDias = new Set<string>(
      trip.dias
        .filter((d) => d.id !== baseDay.id)
        .flatMap((d) => d.paradasComHorario.map((p) => p.poiId)),
    );
    const optimized = otimizarDia({
      pois: plannedStops,
      candidatos: sourcePois,
      idsBloqueados: idsOutrosDias,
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
      ...(stop.eventoFixo ? { eventoFixo: stop.eventoFixo } : {}),
    });
  }
  plannedStops.push(novoPoi);

  try {
    const travel = await loadMatrixTravel(origin, plannedStops, sourcePois);
    const idsOutrosDias = new Set<string>(
      trip.dias
        .filter((d) => d.id !== baseDay.id)
        .flatMap((d) => d.paradasComHorario.map((p) => p.poiId)),
    );
    const optimized = otimizarDia({
      pois: plannedStops,
      candidatos: sourcePois,
      idsBloqueados: idsOutrosDias,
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

        const estenderNoiteParaDatas = new Set(
          lugaresObrigatorios
            .filter((p) => p.eventoFixo && p.eventoFixo.inicioMin + p.eventoFixo.duracaoMin > 20 * 60 + 30)
            .map((p) => p.eventoFixo!.data),
        );
        const minDateISO = resolveDestinationMinDate(cidade ?? pontoBase);
        const { dias: diasPlanejados, erro: erroDatas } = buildTripDays(
          dataChegada,
          horaChegada,
          dataPartida,
          horaPartida,
          { minDateISO, estenderNoiteParaDatas },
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
        const escopo: 'cidade' | 'estado' = cidade?.escopo === 'estado' ? 'estado' : 'cidade';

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
          const eventsPromise = fetchEventosCidade({
            cidade: nomeCidade,
            inicio: diasPlanejados[0].data,
            fim: diasPlanejados[diasPlanejados.length - 1].data,
            lat: targetLat,
            lng: targetLng,
            pais: cidade?.pais,
            escopo,
          });

          const poiParams = new URLSearchParams({
            lat: String(targetLat),
            lng: String(targetLng),
            cidade: nomeCidade,
            radius: String(raio),
            dias: String(diasPlanejados.length),
          });
          if (escopo === 'estado') {
            poiParams.set('escopo', 'estado');
            if (origem) {
              poiParams.set('origemLat', String(origem.lat));
              poiParams.set('origemLng', String(origem.lng));
            }
          }
          if (cidade?.pais) poiParams.set('pais', cidade.pais);
          if (cidade?.estado) poiParams.set('estado', cidade.estado);
          if (preferencia.trim()) poiParams.set('pref', preferencia.trim());
          if (dataChegada) poiParams.set('mes', dataChegada.slice(0, 7));
          const [poiRes, eventosPois] = await Promise.all([
            fetch(`/api/pois?${poiParams.toString()}`),
            eventsPromise,
          ]);
          if (!poiRes.ok) {
            let errMsg =
              poiRes.status === 504
                ? 'A busca de lugares desta região demorou demais. Tente novamente agora.'
                : 'Não foi possível consultar os lugares desta região.';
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
          const seenPoolIds = new Set<string>();
          const pois: POI[] = [];
          for (const candidate of [
            ...lugaresObrigatorios.map((p) => ({ ...p, obrigatoria: true, iconePrincipal: true })),
            ...eventosPois,
            ...poisBuscados,
          ]) {
            if (seenPoolIds.has(candidate.id)) continue;
            seenPoolIds.add(candidate.id);
            pois.push(candidate);
          }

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
                  escopo,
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
          const previsoesPorDia = await weatherPromise;
          const diasProximos = redistribuirParadasPorProximidade(curadoriaResultado.diasCurados, {
            minParadasOrigem: 2,
            escopo,
          });
          const prefQuerEvento = /\b(esport|sport|nba|nhl|mlb|mls|futebol|soccer|basquet|hockey|hoquei|baseball|beisebol|jogo|jogos|show|concert|teatro)/i.test(
            preferencia,
          );
          const jaIncluiuEvento = diasProximos.some((d) => d.pois.some((p) => Boolean(p.eventoFixo)));
          const eventoCompativel = eventosPois
            .filter((ev) => {
              const ef = ev.eventoFixo;
              if (!ef) return false;
              const diaAlvo = diasPlanejados.find((d) => d.data === ef.data);
              if (!diaAlvo) return false;
              const inicioDia = parseHHMM(diaAlvo.horaInicio);
              const fimMaxDia = diaAlvo.tipoDia === 'partida' ? parseHHMM(diaAlvo.horaFim) : 23 * 60 + 30;
              return ef.inicioMin >= inicioDia + 25 && ef.inicioMin + ef.duracaoMin <= fimMaxDia;
            })
            .sort((a, b) => Number(b.eventoFixo?.tipo === 'esporte') - Number(a.eventoFixo?.tipo === 'esporte'))[0];
          const eventosAutoIncluir =
            !jaIncluiuEvento && eventoCompativel && (prefQuerEvento || diasPlanejados.length >= 3)
              ? [eventoCompativel]
              : [];
          const diasComObrigatorios = garantirLugaresObrigatoriosNosDias(diasProximos, [
            ...lugaresObrigatorios,
            ...eventosAutoIncluir,
          ]);
          // Estende automaticamente a janela noturna até 23:30 nos dias que contêm jogo/show noturno
          const diasComJanelaEvento = diasComObrigatorios.map((item) => {
            const temEventoNoturno = item.pois.some(
              (p) =>
                p.eventoFixo &&
                p.eventoFixo.data === item.plan.data &&
                p.eventoFixo.inicioMin + p.eventoFixo.duracaoMin > parseHHMM(item.plan.horaFim),
            );
            if (!temEventoNoturno || item.plan.tipoDia === 'partida') return item;
            const novoFimMin = 23 * 60 + 30;
            const inicioMin = parseHHMM(item.plan.horaInicio);
            return {
              ...item,
              plan: {
                ...item.plan,
                horaFim: '23:30',
                orcamentoMin: Math.max(item.plan.orcamentoMin, Math.min(840, novoFimMin - inicioMin)),
              },
            };
          });
          const diasCurados = redistribuirDiasPorClima(
            diasComJanelaEvento,
            previsoesPorDia,
            (poi, dateISO) =>
              Boolean(
                poi.openingHoursRaw &&
                  evalOpeningHoursForDay(poi.openingHoursRaw, dateISO, poi.pais ?? '', poi.estado ?? '').estado === 'fechado',
              ),
          );

          set({ algoritmoStatus: 'calculando' });

          // Evita repetição entre dias: pré-registra todos os POIs já atribuídos aos dias
          // e executa a otimização sequencialmente bloqueando no preenchimento de buracos
          // qualquer POI já usado (ou recém-inserido) em outro dia.
          const idsUsadosGlobal = new Set<string>();
          for (const item of diasCurados) {
            for (const p of item.pois) idsUsadosGlobal.add(p.id);
          }

          const diasOtimizados: Array<{
            item: (typeof diasCurados)[number];
            ordenadas: POI[];
          }> = [];

          const selecionarCandidatosRecuperacao = (
            plan: (typeof diasCurados)[number]['plan'],
            idsEvitar: ReadonlySet<string>,
          ): POI[] => {
            const inicioMin = parseHHMM(plan.horaInicio);
            const fimMin = parseHHMM(plan.horaFim);
            const disp = pois
              .filter((p) => !idsEvitar.has(p.id) && !p.eventoFixo)
              .filter((p) => {
                if (!p.openingHoursRaw) return true;
                return (
                  evalOpeningHoursForDay(p.openingHoursRaw, plan.data, p.pais ?? '', p.estado ?? '').estado !==
                  'fechado'
                );
              })
              .sort((a, b) => {
                const score = (p: POI) =>
                  (p.iconePrincipal ? 30 : 0) +
                  Math.min(p.destaque ?? 0, 20) -
                  haversineMinutes(pontoBase, p) * 0.6;
                return score(b) - score(a);
              });
            const atracoes = disp.filter((p) => p.grupo !== 'gastronomia').slice(0, 4);
            const comidas = disp.filter((p) => p.grupo === 'gastronomia');
            const escolhidos: POI[] = [...atracoes];
            if (comidas[0] && inicioMin <= 840 && fimMin >= 750) {
              escolhidos.push({ ...comidas[0], refeicao: 'almoco', papel: 'Almoço' });
            } else if (comidas[0] && fimMin >= 1170) {
              escolhidos.push({ ...comidas[0], refeicao: 'jantar', papel: 'Jantar' });
            }
            return escolhidos;
          };

          for (const item of diasCurados) {
            const previsaoDia = previsoesPorDia[item.plan.data];
            const matrixTravel = await loadMatrixTravel(pontoBase, item.pois, pois);
            const idsPropriosDia = new Set(item.pois.map((p) => p.id));
            const idsBloqueados = new Set(
              Array.from(idsUsadosGlobal).filter((id) => !idsPropriosDia.has(id)),
            );
            let optimized = otimizarDia({
              pois: item.pois,
              candidatos: pois,
              idsBloqueados,
              inicioMin: parseHHMM(item.plan.horaInicio),
              fimMin: parseHHMM(item.plan.horaFim),
              data: item.plan.data,
              retornaOrigem,
              deslocamentoMin: matrixTravel,
              previsaoDia,
            });
            // Recuperação automática: nunca deixa um dia planejado virar vazio enquanto houver POIs viáveis
            if (optimized.length === 0) {
              const fallbackTravel = (a: POI | null, b: POI | null) =>
                haversineMinutes(a ?? pontoBase, b ?? pontoBase);
              const candidatosIneditos = selecionarCandidatosRecuperacao(item.plan, idsBloqueados);
              if (candidatosIneditos.length > 0) {
                optimized = otimizarDia({
                  pois: candidatosIneditos,
                  candidatos: pois,
                  idsBloqueados,
                  inicioMin: parseHHMM(item.plan.horaInicio),
                  fimMin: parseHHMM(item.plan.horaFim),
                  data: item.plan.data,
                  retornaOrigem,
                  deslocamentoMin: fallbackTravel,
                  previsaoDia,
                });
              }
              if (optimized.length === 0) {
                const candidatosLivres = selecionarCandidatosRecuperacao(item.plan, new Set());
                if (candidatosLivres.length > 0) {
                  optimized = otimizarDia({
                    pois: candidatosLivres,
                    candidatos: pois,
                    inicioMin: parseHHMM(item.plan.horaInicio),
                    fimMin: parseHHMM(item.plan.horaFim),
                    data: item.plan.data,
                    retornaOrigem,
                    deslocamentoMin: fallbackTravel,
                    previsaoDia,
                  });
                }
              }
            }
            for (const stop of optimized) idsUsadosGlobal.add(stop.id);
            const ordenadas = optimized.map((stop) => ({
              ...stop,
              inicioSugeridoMin: stop.inicioMin,
              papel: stop.eventoFixo
                ? (stop.papel || 'Evento')
                : stop.refeicao === 'almoco'
                  ? 'Almoço'
                  : stop.refeicao === 'jantar'
                    ? 'Jantar'
                    : stop.refeicao === 'cafe'
                      ? 'Café'
                      : /almoço|almoco|jantar|café|cafe/i.test(stop.papel ?? '')
                        ? 'Parada'
                        : stop.papel,
            }));
            diasOtimizados.push({ item, ordenadas });
          }

          const montarDiaCalculado = async (
            item: (typeof diasCurados)[number],
            paradasDia: POI[],
          ) => {
            const base = await runDayWorker({
              origem: pontoBase,
              cidade: nomeCidade,
              tempoOrcamentoMin: item.plan.orcamentoMin,
              horaInicio: item.plan.horaInicio,
              data: item.plan.data,
              retornaOrigem,
              manterOrdemCurada: true,
              pois: paradasDia,
              candidatosTotais: pois,
            });

            return enrichWithDirections({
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
          };

          const diasCalculados = await Promise.all(
            diasOtimizados.map(({ item, ordenadas }) => montarDiaCalculado(item, ordenadas)),
          );

          // Recuperação sequencial para qualquer dia que o Directions real tenha esvaziado
          for (let idx = 0; idx < diasCalculados.length; idx++) {
            if (diasCalculados[idx].paradasComHorario.length > 0) continue;
            const { item } = diasOtimizados[idx];
            const fallbackTravel = (a: POI | null, b: POI | null) =>
              haversineMinutes(a ?? pontoBase, b ?? pontoBase);
            const recCandidatos = selecionarCandidatosRecuperacao(item.plan, idsUsadosGlobal);
            const recLista = recCandidatos.length > 0
              ? recCandidatos
              : selecionarCandidatosRecuperacao(item.plan, new Set());
            const recOpt = otimizarDia({
              pois: recLista,
              inicioMin: parseHHMM(item.plan.horaInicio),
              fimMin: parseHHMM(item.plan.horaFim),
              data: item.plan.data,
              retornaOrigem,
              deslocamentoMin: fallbackTravel,
              previsaoDia: previsoesPorDia[item.plan.data],
            });
            if (recOpt.length > 0) {
              for (const stop of recOpt) idsUsadosGlobal.add(stop.id);
              diasCalculados[idx] = await montarDiaCalculado(
                item,
                recOpt.map((stop) => ({ ...stop, inicioSugeridoMin: stop.inicioMin })),
              );
            }
          }

          const diasValidos = diasCalculados
            .filter((d) => d.paradasComHorario.length > 0)
            .map((d, idx) => ({ ...d, numeroDia: idx + 1 }));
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
          cidade: null,
          origem: null,
          dataChegada: '',
          horaChegada: '10:30',
          dataPartida: '',
          horaPartida: '18:00',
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
          rotaCompartilhadaAtiva: false,
        });
      },
    }),
    {
      name: 'rotaboa-route-storage-v5',
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<RouteState> | undefined;
        const restored = restoreRouteSnapshot(persisted);
        const hoje = todayInTimeZone();
        const datasExpiradas =
          !restored.resultadoViagem &&
          typeof persisted?.dataChegada === 'string' &&
          persisted.dataChegada.length > 0 &&
          persisted.dataChegada < hoje;
        const freshDates = datasExpiradas ? defaultTripDates() : null;
        return {
          ...currentState,
          ...persisted,
          ...(freshDates ?? {}),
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
