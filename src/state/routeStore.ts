import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { buildTripDays, defaultTripDates } from '@/lib/tripDays';
import { otimizarDia, redistribuirParadasPorProximidade } from '@/lib/otimizarDia';
import { evalOpeningHoursForDay, isHorarioDesconhecido } from '@/lib/openingHours';
import { restoreRouteSnapshot } from '@/lib/routePersistence';
import type {
  AlgoritmoStatus,
  CidadeSelecionada,
  CuriosidadeCidade,
  DiaPlanejado,
  FaseAnimacao,
  OrigemSelecionada,
  POI,
  ResultadoRota,
  ResultadoViagem,
  TrechoRota,
} from '@/types';

interface CurateTripApiResult {
  modelo?: string;
  tituloViagem: string;
  resumoViagem: string;
  dias: Array<{
    numero: number;
    titulo: string;
    resumo: string;
    paradas: Array<{
      poiId: string;
      tempoVisitaMin: number;
      papel: string;
      motivo: string;
      isHiddenGem?: boolean;
      refeicao: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
    }>;
  }>;
}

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
  selecionarDia: (idx: number) => void;
  removerParada: (poiId: string) => Promise<boolean>;
  trocarParada: (poiId: string, replacementPoiId: string) => Promise<boolean>;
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
  const rad = (n: number) => n * Math.PI / 180;
  const dLat = rad(b.lat - a.lat); const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  const meters = 6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  return Math.max(2, Math.round(meters / 1000 / 24 * 60 * 1.32));
}

async function loadMatrixTravel(origin: OrigemSelecionada, pois: POI[], candidates = pois) {
  const obrigatorias = pois.slice(0, 24);
  const adicionais = candidates
    .filter((candidate) => !obrigatorias.some((poi) => poi.id === candidate.id))
    .sort((a, b) => haversineMinutes(origin, a) - haversineMinutes(origin, b));
  const pool = [...obrigatorias, ...adicionais].slice(0, 24);
  const points = [origin, ...pool];
  const fallback = (a: POI | null, b: POI | null) => haversineMinutes(a ?? origin, b ?? origin);
  const token = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN as string | undefined;
  if (!token || points.length < 2 || points.length > 25) return fallback;
  try {
    const coordinates = points.map((p) => `${p.lng},${p.lat}`).join(';');
    const params = new URLSearchParams({ access_token: token, annotations: 'duration' });
    const response = await fetch(`https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coordinates}?${params}`);
    if (!response.ok) return fallback;
    const data = await response.json() as { durations?: Array<Array<number | null>> };
    if (!data.durations || data.durations.length !== points.length) return fallback;
    const index = (poi: POI | null) => poi ? pool.findIndex((p) => p.id === poi.id) + 1 : 0;
    return (a: POI | null, b: POI | null) => {
      const value = data.durations?.[index(a)]?.[index(b)];
      return value == null ? fallback(a, b) : Math.max(1, Math.round(value / 60));
    };
  } catch {
    return fallback;
  }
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
      meio: 'carro',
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
    const dirParams = new URLSearchParams({ coords });
    const dirRes = await fetch(`/api/route?${dirParams.toString()}`);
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
      const desloc = leg ? leg.durationMin : parada.tempoDeslocamentoMin;
      const dist = leg ? leg.distanceM : parada.distanciaTrechoM;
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
        papel: janela ? ({ almoco: 'Almoço', cafe: 'Café', jantar: 'Jantar' } as Record<string, string>)[refeicao] : /almoço|almoco|jantar|café|cafe/i.test(parada.papel ?? '') ? 'Parada' : parada.papel,
        motivo: janela && /almoço|almoco|jantar|café|cafe/i.test(parada.motivo ?? '') ? 'Refeição encaixada no horário calculado do dia.' : parada.motivo,
        tempoDeslocamentoMin: desloc,
        distanciaTrechoM: dist,
        chegadaMin: chegada,
        saidaMin: saida,
        chegadaFormatada: formatHHMM(chegada),
        saidaFormatada: formatHHMM(saida),
        horarioDesconhecido: isHorarioDesconhecido(parada.openingHoursRaw, horarios?.estado, parada.abre, parada.fecha),
      });
    }
    if (invalidIds.size) {
      const stops = diaBase.paradasComHorario.filter((p) => !invalidIds.has(p.poiId));
      if (stops.length < diaBase.paradasComHorario.length) {
        const byId = new Map(diaBase.paradasComHorario.map((p) => [p.poiId, p]));
        const origin = diaBase.polyline[0];
        const remaining = stops.map((p) => byId.get(p.poiId)!).filter(Boolean);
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

    const lastLeg = diaBase.retornaOrigem
      ? dirData.legs?.[paradasAtualizadas.length]
      : undefined;

    return {
      ...diaBase,
      paradasComHorario: paradasAtualizadas,
      tempoLivre,
      rotaViaria: dirData.coordinates,
      trechos,
      distanciaTotalM: dirData.distanceM,
      tempoDeslocamentoTotalMin: dirData.durationMin,
      tempoTotalMin: dirData.durationMin + diaBase.tempoVisitaTotalMin,
      tempoRetornoMin: lastLeg ? lastLeg.durationMin : diaBase.tempoRetornoMin,
      distanciaRetornoM: lastLeg ? lastLeg.distanceM : diaBase.distanciaRetornoM,
      fonteTrajeto: 'mapbox_directions',
    };
  } catch {
    return { ...diaBase, trechos: fallbackTrechos };
  }
}

type RouteSetter = (partial: Partial<RouteState> | ((state: RouteState) => Partial<RouteState>)) => void;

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
    });
  }

  try {
    const travel = await loadMatrixTravel(origin, plannedStops, sourcePois);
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
      meio: 'carro',

      pois: [],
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

      removerParada: async (poiId) => editarParadaAtiva({ get, set, poiId }),
      trocarParada: async (poiId, replacementPoiId) => editarParadaAtiva({ get, set, poiId, replacementPoiId }),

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
          const poiParams = new URLSearchParams({
            lat: String(cidade?.lat ?? pontoBase.lat),
            lng: String(cidade?.lng ?? pontoBase.lng),
            cidade: nomeCidade,
            radius: String(raio),
            dias: String(diasPlanejados.length),
          });
          if (cidade?.pais) poiParams.set('pais', cidade.pais);
          if (cidade?.estado) poiParams.set('estado', cidade.estado);
          const poiRes = await fetch(`/api/pois?${poiParams.toString()}`);
          if (!poiRes.ok) {
            throw new Error('Não foi possível consultar os lugares desta região.');
          }
          const poiData = (await poiRes.json()) as { pois?: POI[]; fonte?: 'osm' | 'mapbox' };
          const pois = poiData.pois ?? [];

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

          let tituloViagem = `Roteiro em ${nomeCidade}`;
          let resumoViagem = 'Sugestão distribuindo atrações e pausas ao longo da sua estadia.';
          let curadoPorIA = false;
          let modeloIA: string | undefined;

          let diasCurados: Array<{
            plan: DiaPlanejado;
            titulo: string;
            resumo: string;
            pois: POI[];
            manterOrdemCurada: boolean;
          }> = [];

          try {
            const CHUNK_SIZE = 7;
            const poiById = new Map(pois.map((p) => [p.id, p]));
            const usedIdsGlobal = new Set<string>();
            const collected: typeof diasCurados = [];

            for (let start = 0; start < diasPlanejados.length; start += CHUNK_SIZE) {
              const lote = diasPlanejados.slice(start, start + CHUNK_SIZE);
              const curateRes = await fetch('/api/curate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  cidade: nomeCidade,
                  origem: pontoBase,
                  dias: lote,
                  totalDiasViagem: diasPlanejados.length,
                  idsEvitar: Array.from(usedIdsGlobal),
                  retornaOrigem,
                  preferencia,
                  pois,
                }),
              });

              if (!curateRes.ok) continue;

              const curadoria = (await curateRes.json()) as CurateTripApiResult;
              if (start === 0) {
                tituloViagem = curadoria.tituloViagem || tituloViagem;
                resumoViagem = curadoria.resumoViagem || resumoViagem;
                curadoPorIA = true;
                modeloIA = curadoria.modelo;
              }

              for (const plan of lote) {
                const aiDay = (curadoria.dias ?? []).find((d) => d.numero === plan.numero);
                const stops: POI[] = [];
                for (const item of aiDay?.paradas ?? []) {
                  const base = poiById.get(item.poiId);
                  if (!base) continue;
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
                  collected.push({
                    plan,
                    titulo: aiDay?.titulo || `Dia ${plan.numero} em ${nomeCidade}`,
                    resumo: aiDay?.resumo || '',
                    pois: stops,
                    manterOrdemCurada: true,
                  });
                }
              }
            }

            diasCurados = collected;
          } catch {
            // Fallback heurístico abaixo
          }

          if (diasCurados.length === 0) {
            // Fallback local dividindo os POIs sem repetir entre os dias
            const perDay = Math.max(3, Math.ceil(pois.length / diasPlanejados.length));
            diasCurados = diasPlanejados.map((plan, idx) => ({
              plan,
              titulo: `Exploração pelo dia ${plan.numero}`,
              resumo: 'Ordem equilibrando proximidade, horários e limite de refeições por dia.',
              pois: pois.slice(idx * perDay, (idx + 1) * perDay),
              manterOrdemCurada: false,
            })).filter((d) => d.pois.length > 0);
          }

          diasCurados = redistribuirParadasPorProximidade(diasCurados);

          set({ algoritmoStatus: 'calculando' });

          const diasCalculados = await Promise.all(
            diasCurados.map(async (item) => {
              const matrixTravel = await loadMatrixTravel(pontoBase, item.pois, pois);
              const optimized = otimizarDia({
                pois: item.pois,
                candidatos: pois,
                inicioMin: parseHHMM(item.plan.horaInicio),
                fimMin: parseHHMM(item.plan.horaFim),
                data: item.plan.data,
                retornaOrigem,
                deslocamentoMin: matrixTravel,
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
        set({
          pois: [],
          paradaFocadaId: null,
          curiosidades: [],
          curiosidadesCarregando: false,
          algoritmoStatus: 'ocioso',
          algoritmoErro: null,
          resultadoViagem: null,
          diaAtivoIdx: 0,
          resultadoAlgoritmo: null,
          faseAnimacao: 'parado',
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
      }),
    },
  ),
);
