import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { buildTripDays, defaultTripDates } from '@/lib/tripDays';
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
  velocidadeAnimacao: number;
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
  setVelocidadeAnimacao: (v: number) => void;
  selecionarDia: (idx: number) => void;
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
    const paradasAtualizadas = diaBase.paradasComHorario.map((parada, idx) => {
      const leg = dirData.legs?.[idx];
      const desloc = leg ? leg.durationMin : parada.tempoDeslocamentoMin;
      const dist = leg ? leg.distanceM : parada.distanciaTrechoM;
      const chegadaBruta = cursor + desloc;
      const abreMin = parada.abre ? parseHHMM(parada.abre) : undefined;
      const chegada = abreMin !== undefined ? Math.max(chegadaBruta, abreMin) : chegadaBruta;
      const saida = chegada + parada.tempoVisitaMin;
      cursor = saida;
      return {
        ...parada,
        tempoDeslocamentoMin: desloc,
        distanciaTrechoM: dist,
        chegadaMin: chegada,
        saidaMin: saida,
        chegadaFormatada: formatHHMM(chegada),
        saidaFormatada: formatHHMM(saida),
      };
    });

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
      velocidadeAnimacao: 2,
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
      setVelocidadeAnimacao: (velocidadeAnimacao) => set({ velocidadeAnimacao }),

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

          set({ algoritmoStatus: 'calculando' });

          const diasCalculados = await Promise.all(
            diasCurados.map(async (item) => {
              const base = await runDayWorker({
                origem: pontoBase,
                cidade: nomeCidade,
                tempoOrcamentoMin: item.plan.orcamentoMin,
                horaInicio: item.plan.horaInicio,
                data: item.plan.data,
                retornaOrigem,
                manterOrdemCurada: item.manterOrdemCurada,
                pois: item.pois,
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
      partialize: (state) => ({
        cidade: state.cidade,
        origem: state.origem,
        dataChegada: state.dataChegada,
        horaChegada: state.horaChegada,
        dataPartida: state.dataPartida,
        horaPartida: state.horaPartida,
        retornaOrigem: state.retornaOrigem,
        preferencia: state.preferencia,
      }),
    },
  ),
);
