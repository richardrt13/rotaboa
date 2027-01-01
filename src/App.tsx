import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Bike,
  Car,
  Check,
  Clock,
  CloudRain,
  FileDown,
  Footprints,
  LocateFixed,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Share2,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { GlassSurfaceProvider } from '@/components/liquid-glass/glass-surface';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { LocationField } from '@/components/LocationField';
import { buildTripDays, resolveDestinationMinDate } from '@/lib/tripDays';
import {
  MAX_PARADAS_DIA,
  alternativasProximas,
  criarPoiObrigatorio,
  sugestoesParaAdicionar,
} from '@/lib/routeEditing';
import {
  buildShareUrl,
  buildShortShareUrl,
  decodeShareToken,
  extractShareCodeFromSearch,
  extractShareTokenFromHash,
  type DecodedShareState,
  type ShareableRouteState,
} from '@/lib/routeShare';
import { buildTripPdfHtml, openTripPdfPrint } from '@/lib/pdfExport';
import { horaTerminoRota } from '@/lib/routeSummary';
import { OPEN_METEO_ATTRIBUTION_TEXT, OPEN_METEO_ATTRIBUTION_URL } from '@/lib/weatherConfig';
import {
  construirComparativo,
  formatarDistanciaCurta,
  formatarTempoCurto,
  rotuloModal,
} from '@/lib/travelComparison';
import { useRouteStore } from '@/state/routeStore';
import type { SugestaoLugar } from '@/types';

const MapCanvas = lazy(() =>
  import('@/components/MapCanvas').then((m) => ({ default: m.MapCanvas })),
);
const CuriositiesCard = lazy(() =>
  import('@/components/CuriositiesCard').then((m) => ({ default: m.CuriositiesCard })),
);

function formatarDuracao(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export default function App() {
  const prefId = useId();
  const arrDateId = useId();
  const arrTimeId = useId();
  const depDateId = useId();
  const depTimeId = useId();

  const {
    cidade,
    origem,
    dataChegada,
    horaChegada,
    dataPartida,
    horaPartida,
    retornaOrigem,
    preferencia,
    curiosidades,
    curiosidadesCarregando,
    paradaFocadaId,
    algoritmoStatus,
    algoritmoErro,
    resultadoViagem,
    diaAtivoIdx,
    resultadoAlgoritmo,
    pois,
    lugaresObrigatorios,
    faseAnimacao,
    rotaCompartilhadaAtiva,
    setCidade,
    setOrigem,
    setDataChegada,
    setHoraChegada,
    setDataPartida,
    setHoraPartida,
    setRetornaOrigem,
    setPreferencia,
    setParadaFocadaId,
    adicionarLugarObrigatorio,
    removerLugarObrigatorio,
    selecionarDia,
    adicionarParada,
    removerParada,
    trocarParada,
    aplicarRoteiroCompartilhado,
    atualizarClima,
    aceitarSugestaoClima,
    descartarSugestaoClima,
    repetirAnimacao,
    gerarRoteiro,
    reiniciar,
  } = useRouteStore();

  const [abaPainel, setAbaPainel] = useState<'planejar' | 'itinerario'>('planejar');
  const [painelAberto, setPainelAberto] = useState(true);
  const [gpsCarregando, setGpsCarregando] = useState(false);
  const [gpsErro, setGpsErro] = useState<string | null>(null);
  const [actionResetKey, setActionResetKey] = useState(0);
  const [segundosPensando, setSegundosPensando] = useState(0);
  const [trocaAbertaId, setTrocaAbertaId] = useState<string | null>(null);
  const [paradaEditandoId, setParadaEditandoId] = useState<string | null>(null);
  const [adicionandoAberto, setAdicionandoAberto] = useState(false);
  const [adicionandoCarregando, setAdicionandoCarregando] = useState(false);
  const [adicionandoErro, setAdicionandoErro] = useState<string | null>(null);
  const [novoLugarRefeicao, setNovoLugarRefeicao] = useState<'nenhuma' | 'almoco' | 'cafe' | 'jantar'>('nenhuma');
  const [novoLugarDuracao, setNovoLugarDuracao] = useState<number>(60);
  const [statusCompartilhar, setStatusCompartilhar] = useState<string | null>(null);
  const [statusPdf, setStatusPdf] = useState<string | null>(null);
  const [atualizandoClima, setAtualizandoClima] = useState(false);
  const conteudoPainelRef = useRef<HTMLDivElement>(null);
  const shareLoadedRef = useRef(false);

  // Restaura roteiro quando a página é aberta via link curto (?s=...) ou hash (#r=...)
  useEffect(() => {
    if (shareLoadedRef.current || typeof window === 'undefined') return;
    const shortCode = extractShareCodeFromSearch(window.location.search);
    if (shortCode) {
      shareLoadedRef.current = true;
      void (async () => {
        try {
          const resp = await fetch(`/api/trips?code=${encodeURIComponent(shortCode)}`);
          if (!resp.ok) {
            setStatusCompartilhar('Não foi possível abrir o roteiro compartilhado.');
            return;
          }
          const data = (await resp.json()) as { state?: DecodedShareState };
          if (!data.state) {
            setStatusCompartilhar('Roteiro compartilhado inválido.');
            return;
          }
          aplicarRoteiroCompartilhado(data.state);
          setAbaPainel('itinerario');
        } catch {
          setStatusCompartilhar('Falha ao carregar o roteiro compartilhado.');
        }
      })();
      return;
    }

    const token = extractShareTokenFromHash(window.location.hash);
    if (!token) return;
    shareLoadedRef.current = true;
    void (async () => {
      const decoded = await decodeShareToken(token);
      if (!decoded) {
        setStatusCompartilhar('Link compartilhado inválido ou corrompido.');
        return;
      }
      aplicarRoteiroCompartilhado(decoded);
      setAbaPainel('itinerario');
    })();
  }, [aplicarRoteiroCompartilhado]);

  const processando =
    algoritmoStatus === 'buscando_pois' ||
    algoritmoStatus === 'curando_ia' ||
    algoritmoStatus === 'calculando';

  const minDataHoje = useMemo(
    () => resolveDestinationMinDate(cidade ?? origem),
    [cidade, origem],
  );

  const estenderNoiteParaDatas = useMemo(
    () =>
      new Set(
        lugaresObrigatorios
          .filter((p) => p.eventoFixo && p.eventoFixo.inicioMin + p.eventoFixo.duracaoMin > 20 * 60 + 30)
          .map((p) => p.eventoFixo!.data),
      ),
    [lugaresObrigatorios],
  );

  const previsaoEstadia = useMemo(
    () =>
      buildTripDays(dataChegada, horaChegada, dataPartida, horaPartida, {
        minDateISO: minDataHoje,
        estenderNoiteParaDatas,
      }),
    [dataChegada, horaChegada, dataPartida, horaPartida, minDataHoje, estenderNoiteParaDatas],
  );

  useEffect(() => {
    if (resultadoViagem && resultadoViagem.dias.length > 0) {
      setAbaPainel('itinerario');
    }
  }, [resultadoViagem]);

  useEffect(() => {
    if (!processando) {
      setSegundosPensando(0);
      return;
    }
    const inicio = Date.now();
    const timer = window.setInterval(() => {
      setSegundosPensando(Math.floor((Date.now() - inicio) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [processando]);

  const temBaseParaCalcular = Boolean((origem || cidade) && !previsaoEstadia.erro);

  const onSelecionarCidade = (s: SugestaoLugar) => {
    const [lng, lat] = s.coordenadas;
    setCidade({
      nome: s.titulo,
      nomeCompleto: s.nome,
      lat,
      lng,
      pais: s.pais,
      estado: s.estado,
    });
  };

  const onSelecionarOrigem = (s: SugestaoLugar) => {
    const [lng, lat] = s.coordenadas;
    setOrigem({ lat, lng, nome: s.nome });
    if (!cidade && s.cidade) {
      setCidade({
        nome: s.cidade,
        nomeCompleto: s.cidade,
        lat,
        lng,
        pais: s.pais,
        estado: s.estado,
      });
    }
  };

  const usarLocalizacaoAtual = async () => {
    if (!navigator.geolocation) {
      setGpsErro('Seu navegador não permite obter localização.');
      return;
    }

    setGpsCarregando(true);
    setGpsErro(null);

    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0,
        });
      });

      const { latitude, longitude } = pos.coords;
      const resp = await fetch(`/api/geocode?lat=${latitude}&lng=${longitude}`);
      if (!resp.ok) throw new Error('Falha ao converter coordenadas em endereço.');

      const dados = (await resp.json()) as {
        cidade?: string;
        cidadeNome?: string;
        cidadeCentro?: [number, number];
        endereco?: string;
        pais?: string;
        estado?: string;
      };

      if (dados.cidade) {
        const [cLng, cLat] = dados.cidadeCentro ?? [longitude, latitude];
        setCidade({
          nome: dados.cidade,
          nomeCompleto: dados.cidadeNome || dados.cidade,
          lat: cLat,
          lng: cLng,
          pais: dados.pais,
          estado: dados.estado,
        });
      }

      setOrigem({
        lat: latitude,
        lng: longitude,
        nome: dados.endereco ?? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
      });
    } catch {
      setGpsErro('Não foi possível acessar sua localização atual.');
    } finally {
      setGpsCarregando(false);
    }
  };

  const onConfirmarRota = async () => {
    const ok = await gerarRoteiro();
    if (!ok) {
      throw new Error('Não foi possível concluir os roteiros.');
    }
  };

  const onReiniciar = () => {
    reiniciar();
    setActionResetKey((k) => k + 1);
    setAbaPainel('planejar');
    setAdicionandoAberto(false);
    setAdicionandoErro(null);
    setStatusCompartilhar(null);
    setStatusPdf(null);
  };

  const onCompartilhar = async () => {
    if (!resultadoViagem) return;
    const payload: ShareableRouteState = {
      cidade,
      origem,
      dataChegada,
      horaChegada,
      dataPartida,
      horaPartida,
      retornaOrigem,
      preferencia,
      resultadoViagem,
      diaAtivoIdx,
      lugaresObrigatorios,
    };
    setStatusCompartilhar('Gerando link…');
    try {
      let shareUrl: string | null = null;
      let label = 'Link copiado!';
      try {
        const resp = await fetch('/api/trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: payload }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { shortCode?: string };
          if (data.shortCode) {
            shareUrl = buildShortShareUrl(data.shortCode);
            label = 'Link curto copiado!';
          }
        }
      } catch {
        // Fallback automático para link comprimido em hash (#r=...)
      }

      if (!shareUrl) {
        shareUrl = await buildShareUrl(payload);
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setStatusCompartilhar(label);
      } else {
        window.history.replaceState(null, '', shareUrl);
        setStatusCompartilhar('Link atualizado na barra de endereço.');
      }
      window.setTimeout(() => setStatusCompartilhar(null), 3500);
    } catch {
      setStatusCompartilhar('Não foi possível gerar o link.');
      window.setTimeout(() => setStatusCompartilhar(null), 3500);
    }
  };

  const onBaixarPdf = () => {
    if (!resultadoViagem) return;
    try {
      const result = buildTripPdfHtml({
        viagem: resultadoViagem,
        cidade,
        origem,
        dataChegada,
        dataPartida,
      });
      openTripPdfPrint(result);
      setStatusPdf('PDF pronto — escolha "Salvar como PDF" na janela.');
      window.setTimeout(() => setStatusPdf(null), 4500);
    } catch {
      setStatusPdf('Não foi possível preparar o PDF.');
      window.setTimeout(() => setStatusPdf(null), 4000);
    }
  };

  const onAdicionarObrigatorioPlanejar = (s: SugestaoLugar) => {
    const novoPoi = criarPoiObrigatorio(s);
    adicionarLugarObrigatorio(novoPoi);
  };

  const onAdicionarParadaNoDia = async (poi: ReturnType<typeof criarPoiObrigatorio>) => {
    setAdicionandoCarregando(true);
    setAdicionandoErro(null);
    const res = await adicionarParada(poi);
    setAdicionandoCarregando(false);
    if (!res.ok) {
      setAdicionandoErro(res.erro || 'Não foi possível adicionar este lugar.');
      return;
    }
    setAdicionandoAberto(false);
    setAdicionandoErro(null);
  };

  const onSelecionarDia = (valor: string) => {
    selecionarDia(Number(valor));
    setAdicionandoAberto(false);
    setAdicionandoErro(null);
    setTrocaAbertaId(null);
    conteudoPainelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const etapaTexto =
    algoritmoStatus === 'buscando_pois'
      ? 'Buscando ícones e joias locais'
      : algoritmoStatus === 'curando_ia'
        ? 'Montando cada dia da sua estadia'
        : 'Traçando as ruas e horários';

  const statusPillTexto = processando
    ? etapaTexto
    : faseAnimacao === 'executando'
      ? `Animando dia ${resultadoAlgoritmo?.numeroDia ?? 1} no mapa`
      : resultadoViagem
        ? `${resultadoViagem.dias.length} ${resultadoViagem.dias.length === 1 ? 'dia planejado' : 'dias planejados'}`
        : '';

  const diasOpcoes = useMemo(
    () =>
      (resultadoViagem?.dias ?? []).map((d, idx) => ({
        value: String(idx),
        label: `Dia ${d.numeroDia}`,
      })),
    [resultadoViagem],
  );
  const terminoRota = resultadoAlgoritmo ? horaTerminoRota(resultadoAlgoritmo) : null;
  const idsNoDiaAtivo = useMemo(
    () => new Set((resultadoAlgoritmo?.paradasComHorario ?? []).map((p) => p.poiId)),
    [resultadoAlgoritmo],
  );
  const opcoesAdicionar = useMemo(
    () =>
      sugestoesParaAdicionar(
        pois,
        idsNoDiaAtivo,
        origem ?? (cidade ? { lat: cidade.lat, lng: cidade.lng } : null),
        5,
      ),
    [pois, idsNoDiaAtivo, origem, cidade],
  );
  const diaCheio = (resultadoAlgoritmo?.paradasComHorario.length ?? 0) >= MAX_PARADAS_DIA;

  return (
    <GlassSurfaceProvider surface="hybrid">
      <div className="relative h-screen w-screen overflow-hidden bg-zinc-100 text-zinc-900">
        <Suspense
          fallback={
            <div className="fixed inset-0 z-0 h-full w-full bg-zinc-200" aria-hidden />
          }
        >
          <MapCanvas panelOpen={painelAberto} />
        </Suspense>

        {/* Barra superior direita com status e controles (oculta durante geração para evitar duplicidade) */}
        {!processando && (statusPillTexto || resultadoAlgoritmo) && (
          <div
            data-rb-ui="true"
            className="pointer-events-none fixed top-4 right-4 z-20 flex flex-wrap items-center justify-end gap-2"
          >
            {statusPillTexto && (
              <div className="pointer-events-auto rounded-full bg-white/82 backdrop-blur-md px-4 h-9 inline-flex items-center gap-2.5 text-xs font-medium text-zinc-800 shadow-sm ring-1 ring-black/10">
                <span>{statusPillTexto}</span>
              </div>
            )}

            {resultadoAlgoritmo && (
              <div className="pointer-events-auto flex items-center gap-2">
                {paradaFocadaId && (
                  <GlassButton
                    size="sm"
                    onClick={() => setParadaFocadaId(null)}
                    aria-label="Mostrar todos os trechos"
                  >
                    Restaurar
                  </GlassButton>
                )}
                <GlassButton
                  size="sm"
                  onClick={repetirAnimacao}
                  aria-label="Repetir animação no mapa"
                >
                  Repetir
                </GlassButton>
              </div>
            )}
          </div>
        )}

        {/* Legenda discreta de linha sólida vs retorno tracejado quando o roteiro está pronto */}
        {!processando && resultadoAlgoritmo && (
          <div
            data-rb-ui="true"
            className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-20 hidden sm:inline-flex items-center gap-4 rounded-full bg-white/78 backdrop-blur-md px-4 h-8 text-[11px] text-zinc-700 ring-1 ring-black/8 shadow-sm"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2.5px] w-4 rounded-full bg-zinc-900" aria-hidden />
              Passeio na ordem
            </span>
            {resultadoAlgoritmo.retornaOrigem && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0 w-4 border-t-2 border-dashed border-zinc-500" aria-hidden />
                Retorno à base
              </span>
            )}
          </div>
        )}

        {/* Cartão flutuante de curiosidades em Liquid Glass no centro superior */}
        {processando && (
          <Suspense fallback={null}>
            <CuriositiesCard
              cidade={cidade?.nome || ''}
              etapaTexto={etapaTexto}
              segundos={segundosPensando}
              curiosidades={curiosidades}
              carregandoCuriosidades={curiosidadesCarregando}
            />
          </Suspense>
        )}

        {/* Painel lateral adaptativo — ocultado automaticamente durante a geração */}
        <aside
          data-rb-ui="true"
          className={`fixed z-30 transition-all duration-300 motion-reduce:transition-none sm:top-4 sm:left-4 sm:bottom-auto bottom-3 left-3 right-3 sm:right-auto sm:w-[396px] sm:max-h-[calc(100vh-32px)] flex flex-col pointer-events-none ${
            painelAberto && !processando
              ? 'translate-x-0 opacity-100'
              : 'sm:-translate-x-[calc(100%+20px)] opacity-0 pointer-events-none hidden sm:flex'
          }`}
        >
          <GlassCard
            surface="frosted"
            tintAmount="tinted"
            className={`rb-panel-surface pointer-events-auto flex flex-col min-h-0 max-h-[72vh] sm:max-h-[calc(100vh-32px)] overflow-hidden rounded-[26px] p-4 text-zinc-900 ${
              processando ? 'rb-glass-sheen' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-2.5 min-w-0">
              <h1 className="text-[19px] leading-tight font-medium tracking-tight text-zinc-900 truncate">
                Planeje sua viagem
              </h1>
              <div className="flex items-center gap-1.5 shrink-0">
                {resultadoViagem && (
                  <GlassButton
                    size="sm"
                    onClick={onReiniciar}
                    aria-label="Limpar roteiros atuais"
                    icon={<RotateCcw className="size-3.5" />}
                    iconPosition="start"
                  >
                    Limpar
                  </GlassButton>
                )}
                <GlassButton
                  size="sm"
                  onClick={() => setPainelAberto(false)}
                  aria-label="Recolher painel lateral"
                    className="px-2.5"
                >
                  <PanelLeftClose className="size-4" />
                </GlassButton>
              </div>
            </div>

            <div className="pb-2.5 min-w-0">
              <GlassTabs<'planejar' | 'itinerario'>
                aria-label="Seções do painel"
                size="sm"
                className="w-full grid grid-cols-2"
                value={abaPainel}
                onValueChange={setAbaPainel}
                options={[
                  { value: 'planejar', label: 'Planejar' },
                  { value: 'itinerario', label: 'Itinerário' },
                ]}
              />
            </div>

            {abaPainel === 'itinerario' && diasOpcoes.length > 1 && (
              <div className="pb-2 min-w-0">
                <GlassTabs<string>
                  aria-label="Selecionar dia da estadia"
                  size="sm"
                  value={String(diaAtivoIdx)}
                  onValueChange={onSelecionarDia}
                  options={diasOpcoes}
                  className="w-full grid grid-cols-5"
                />
              </div>
            )}

            <div
              ref={conteudoPainelRef}
              className="flex-1 min-h-0 min-w-0 overflow-x-hidden overflow-y-auto rb-no-scrollbar"
            >
              {abaPainel === 'planejar' ? (
                <div className="space-y-2.5 min-w-0">
                  <LocationField
                    label="Cidade de destino"
                    value={cidade?.nomeCompleto ?? ''}
                    placeholder="Ex: Curitiba, Lisboa, São Paulo"
                    types="place"
                    startIcon={<MapPin className="size-3.5" />}
                    onSelect={onSelecionarCidade}
                    onClear={() => setCidade(null)}
                  />

                  <LocationField
                    label="Hospedagem ou ponto de partida"
                    value={origem?.nome ?? ''}
                    placeholder="Rua, bairro ou hotel"
                    types="poi,address"
                    fonte="searchbox"
                    proximity={cidade ? { lat: cidade.lat, lng: cidade.lng } : null}
                    onSelect={onSelecionarOrigem}
                    onClear={() => setOrigem(null)}
                    trailing={
                      <GlassButton
                        size="md"
                        onClick={usarLocalizacaoAtual}
                        disabled={gpsCarregando}
                        aria-label="Usar localização atual"
                        title="Usar localização atual"
                        className="px-3 shrink-0"
                      >
                        <LocateFixed className="size-4" />
                      </GlassButton>
                    }
                  />

                  {gpsErro && <p className="text-[11px] text-zinc-700">{gpsErro}</p>}

                  {/* Chegada e partida com horários */}
                  <div className="grid grid-cols-[1.35fr_0.9fr] gap-2 min-w-0">
                    <div className="space-y-1 min-w-0">
                      <label htmlFor={arrDateId} className="block text-xs font-medium text-zinc-700">
                        Data de chegada
                      </label>
                      <input
                        id={arrDateId}
                        type="date"
                        value={dataChegada}
                        min={minDataHoje}
                        onChange={(e) => setDataChegada(e.target.value)}
                        className="rb-field-pill"
                      />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <label htmlFor={arrTimeId} className="block text-xs font-medium text-zinc-700">
                        Hora
                      </label>
                      <input
                        id={arrTimeId}
                        type="time"
                        value={horaChegada}
                        onChange={(e) => setHoraChegada(e.target.value)}
                        className="rb-field-pill"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-[1.35fr_0.9fr] gap-2 min-w-0">
                    <div className="space-y-1 min-w-0">
                      <label htmlFor={depDateId} className="block text-xs font-medium text-zinc-700">
                        Data de partida
                      </label>
                      <input
                        id={depDateId}
                        type="date"
                        value={dataPartida}
                        onChange={(e) => setDataPartida(e.target.value)}
                        min={dataChegada >= minDataHoje ? dataChegada : minDataHoje}
                        className="rb-field-pill"
                      />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <label htmlFor={depTimeId} className="block text-xs font-medium text-zinc-700">
                        Hora
                      </label>
                      <input
                        id={depTimeId}
                        type="time"
                        value={horaPartida}
                        onChange={(e) => setHoraPartida(e.target.value)}
                        className="rb-field-pill"
                      />
                    </div>
                  </div>

                  {previsaoEstadia.erro ? (
                    <p className="text-[11px] text-zinc-800">{previsaoEstadia.erro}</p>
                  ) : (
                    <p className="text-[11px] text-zinc-600">
                      {previsaoEstadia.dias.length}{' '}
                      {previsaoEstadia.dias.length === 1 ? 'dia de roteiro' : 'dias de roteiro'}
                      {previsaoEstadia.dias.length >= 3
                        ? ', combinando ícones e joias menos óbvias.'
                        : ', focado nos principais ícones da cidade.'}
                    </p>
                  )}

                  <div className="space-y-1 min-w-0">
                    <label htmlFor={prefId} className="block text-xs font-medium text-zinc-700">
                      Preferências opcionais
                    </label>
                    <GlassInput
                      id={prefId}
                      size="md"
                      value={preferencia}
                      onValueChange={(next) => setPreferencia(next ?? '')}
                      placeholder="Ex: NBA, bibliotecas, parques, arquitetura"
                      clearable
                      clearLabel="Limpar"
                      className="w-full min-w-0"
                    />
                  </div>

                  <div className="space-y-1.5 min-w-0">
                    <LocationField
                      key={`obr-plan-${lugaresObrigatorios.length}`}
                      label="Lugares obrigatórios (opcional)"
                      value=""
                      placeholder="Adicionar atração ou restaurante fixo"
                      types="poi,address"
                      fonte="searchbox"
                      proximity={cidade ? { lat: cidade.lat, lng: cidade.lng } : null}
                      onSelect={onAdicionarObrigatorioPlanejar}
                    />
                    {lugaresObrigatorios.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {lugaresObrigatorios.map((lugar) => (
                          <span
                            key={lugar.id}
                            className="inline-flex items-center gap-1 rounded-full bg-white/75 px-2.5 py-1 text-[11px] font-medium text-zinc-800 ring-1 ring-zinc-900/10"
                          >
                            <span className="truncate max-w-[200px]">{lugar.nome}</span>
                            <button
                              type="button"
                              onClick={() => removerLugarObrigatorio(lugar.id)}
                              aria-label={`Remover ${lugar.nome}`}
                              className="text-zinc-500 hover:text-zinc-900"
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-0.5">
                    <Switch
                      theme="light"
                      checked={retornaOrigem}
                      onChange={setRetornaOrigem}
                      label="Retornar à hospedagem ao fim do dia"
                      size="sm"
                      color="#18181b"
                    />
                  </div>



                  <div className="pt-1 space-y-1.5">
                    <GlassActionButton
                      material="tinted"
                      size="lg"
                      resetKey={actionResetKey}
                      resetAfter={1800}
                      pendingLabel="Criando seus dias"
                      successLabel="Pronto"
                      errorLabel="Tente novamente agora"
                      onAction={onConfirmarRota}
                      disabled={!temBaseParaCalcular || processando}
                      className="w-full justify-between bg-zinc-900 text-zinc-50 font-medium"
                    >
                      Criar meu roteiro
                    </GlassActionButton>
                    {!temBaseParaCalcular && (
                      <p className="text-[11px] text-zinc-700">
                        {previsaoEstadia.erro ??
                          'Informe uma cidade ou use sua localização atual para habilitar.'}
                      </p>
                    )}
                  </div>

                  {algoritmoErro && (
                    <div className="pt-1.5 text-xs text-zinc-800 border-t border-zinc-900/10">
                      {algoritmoErro}
                    </div>
                  )}
                </div>
              ) : resultadoViagem && resultadoAlgoritmo ? (
                <div className="space-y-3 min-w-0">
                  <div className="pb-2 border-b border-zinc-900/10 space-y-1.5">
                    <h2 className="text-[15px] font-medium leading-snug text-zinc-900">
                      {resultadoViagem.tituloViagem}
                    </h2>
                    {resultadoViagem.resumoViagem && (
                      <p className="text-[11px] leading-relaxed text-zinc-600">
                        {resultadoViagem.resumoViagem}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          void onCompartilhar();
                        }}
                        aria-label="Copiar link compartilhável do roteiro"
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/72 px-3 py-1 text-[11px] font-medium text-zinc-800 ring-1 ring-zinc-900/10 hover:bg-white/95 transition-colors"
                      >
                        {statusCompartilhar === 'Link copiado!' || statusCompartilhar === 'Link curto copiado!' ? (
                          <Check className="size-3 text-emerald-700" />
                        ) : (
                          <Share2 className="size-3" />
                        )}
                        {statusCompartilhar === 'Link curto copiado!'
                          ? 'Link curto copiado'
                          : statusCompartilhar === 'Link copiado!'
                            ? 'Link copiado'
                            : 'Compartilhar'}
                      </button>
                      <button
                        type="button"
                        onClick={onBaixarPdf}
                        aria-label="Baixar roteiro em PDF"
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/72 px-3 py-1 text-[11px] font-medium text-zinc-800 ring-1 ring-zinc-900/10 hover:bg-white/95 transition-colors"
                      >
                        <FileDown className="size-3" />
                        Baixar PDF
                      </button>
                    </div>
                    {statusCompartilhar &&
                      statusCompartilhar !== 'Link copiado!' &&
                      statusCompartilhar !== 'Link curto copiado!' && (
                        <p className="text-[10px] text-zinc-700" role="status">{statusCompartilhar}</p>
                      )}
                    {statusPdf && (
                      <p className="text-[10px] text-zinc-700" role="status">{statusPdf}</p>
                    )}
                    {rotaCompartilhadaAtiva && (
                      <p className="text-[10px] text-zinc-600" role="status">
                        Roteiro aberto por link compartilhado (salvo neste navegador ao editar).
                      </p>
                    )}
                    {resultadoViagem.aviso && (
                      <div
                        role="status"
                        className="mt-1.5 rounded-xl bg-amber-50/90 px-2.5 py-2 text-[11px] leading-snug text-amber-900 ring-1 ring-amber-900/15"
                      >
                        {resultadoViagem.aviso}
                      </div>
                    )}
                  </div>

                  {/* Resumo do dia ativo */}
                  <div className="space-y-1 pb-2 border-b border-zinc-900/10">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[13px] font-medium text-zinc-900">
                        {resultadoAlgoritmo.titulo}
                      </span>
                      <span className="text-[10px] text-zinc-500 shrink-0">
                        {resultadoAlgoritmo.rotuloDia}
                      </span>
                    </div>
                    {resultadoAlgoritmo.resumo && (
                      <p className="text-[11px] leading-snug text-zinc-600">
                        {resultadoAlgoritmo.resumo}
                      </p>
                    )}
                    <div className="grid grid-cols-3 gap-2 pt-2">
                      <div>
                        <div className="text-[10px] text-zinc-500">Janela</div>
                        <div className="text-[12px] font-medium text-zinc-900">
                          {resultadoAlgoritmo.horaInicio}–{resultadoAlgoritmo.horaFim}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-zinc-500">Duração</div>
                        <div className="text-[12px] font-medium text-zinc-900">
                          {formatarDuracao(resultadoAlgoritmo.tempoTotalMin)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-zinc-500">Distância</div>
                        <div className="text-[12px] font-medium text-zinc-900">
                          {(resultadoAlgoritmo.distanciaTotalM / 1000).toFixed(1)} km
                        </div>
                      </div>
                    </div>
                    {terminoRota && (
                      <p className="pt-1 text-[11px] text-zinc-600">
                        Termina às {terminoRota}
                      </p>
                    )}
                    {resultadoAlgoritmo.clima && (
                      <div className="mt-2 rounded-xl bg-white/60 px-2.5 py-2 ring-1 ring-zinc-900/8 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-800 min-w-0">
                            {resultadoAlgoritmo.clima.chuva ? (
                              <CloudRain className="size-3.5 shrink-0 text-zinc-700" />
                            ) : (
                              <Sun className="size-3.5 shrink-0 text-zinc-700" />
                            )}
                            <span className="truncate">{resultadoAlgoritmo.clima.resumo}</span>
                          </div>
                          <button
                            type="button"
                            disabled={atualizandoClima}
                            onClick={async () => {
                              setAtualizandoClima(true);
                              await atualizarClima();
                              setAtualizandoClima(false);
                            }}
                            title="Atualizar previsão do tempo"
                            aria-label="Atualizar previsão do tempo"
                            className="shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-zinc-700 ring-1 ring-zinc-900/10 hover:bg-white/80 disabled:opacity-50"
                          >
                            <RefreshCw className={`size-2.5 ${atualizandoClima ? 'animate-spin' : ''}`} />
                            Atualizar
                          </button>
                        </div>
                        {resultadoAlgoritmo.clima.aviso && (
                          <p className="text-[10px] leading-snug text-zinc-700">
                            {resultadoAlgoritmo.clima.aviso}
                          </p>
                        )}
                        <a
                          href={OPEN_METEO_ATTRIBUTION_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-[9px] text-zinc-500 underline hover:text-zinc-800"
                        >
                          {OPEN_METEO_ATTRIBUTION_TEXT}
                        </a>
                      </div>
                    )}
                    {resultadoAlgoritmo.sugestaoClima && (
                      <div
                        role="status"
                        className="mt-2 rounded-xl bg-amber-50/90 px-2.5 py-2 ring-1 ring-amber-900/15 space-y-1.5"
                      >
                        <p className="text-[11px] leading-snug text-amber-950">
                          {resultadoAlgoritmo.sugestaoClima.motivo}
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void aceitarSugestaoClima();
                            }}
                            className="rounded-full bg-zinc-900 px-2.5 py-1 text-[10px] font-medium text-zinc-50 hover:bg-zinc-800"
                          >
                            Aceitar troca
                          </button>
                          <button
                            type="button"
                            onClick={descartarSugestaoClima}
                            className="rounded-full px-2.5 py-1 text-[10px] text-zinc-800 ring-1 ring-zinc-900/15 hover:bg-white/80"
                          >
                            Manter como está
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Lista clicável de paradas do dia */}
                  <ol className="divide-y divide-zinc-900/8">
                    {resultadoAlgoritmo.paradasComHorario.map((parada) => {
                      const ativa = parada.poiId === paradaFocadaId;
                      const alternativas = alternativasProximas(parada, pois);
                      const desloc = parada.deslocamento ?? construirComparativo({
                        distanciaM: parada.distanciaTrechoM,
                        carroMinOrs: parada.tempoDeslocamentoMin,
                      });
                      const ModalIcon =
                        desloc.recomendado === 'pe'
                          ? Footprints
                          : desloc.recomendado === 'bicicleta'
                            ? Bike
                            : Car;
                      const alternativasModal = (
                        desloc.recomendado === 'pe'
                          ? [
                              { label: 'Carro', min: desloc.carroMin },
                              { label: 'Bike', min: desloc.bikeMin },
                            ]
                          : [
                              { label: 'Bike', min: desloc.bikeMin },
                              { label: 'A pé', min: desloc.peMin },
                            ]
                      );
                      return (
                        <li key={parada.poiId} className="py-2">
                          <div className={`rounded-xl px-1.5 ${ativa ? 'bg-zinc-900/8' : ''}`}>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-7 pt-1 text-[10px] text-zinc-500">
                              <span className="inline-flex items-center gap-1 font-medium text-zinc-800">
                                <ModalIcon className="size-3 text-zinc-600" />
                                {formatarTempoCurto(parada.tempoDeslocamentoMin)} {rotuloModal(desloc.recomendado)}
                              </span>
                              <span>· {formatarDistanciaCurta(desloc.distanciaM)}</span>
                              <span className="text-zinc-500">
                                ({alternativasModal.map((m) => `${m.label} ${formatarTempoCurto(m.min)}`).join(' · ')})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setParadaFocadaId(parada.poiId)}
                              className="w-full text-left py-1.5 flex items-start gap-2.5 transition-colors"
                            >
                              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-[10px] font-medium text-zinc-50">
                                {parada.ordem}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-2">
                                  <span className="text-[13px] font-medium text-zinc-900 line-clamp-2">
                                    {parada.nome}
                                  </span>
                                  {parada.eventoFixo ? (
                                    <span className="shrink-0 rounded-full bg-zinc-900 px-2 py-0.5 text-[9px] font-medium text-zinc-50">
                                      Horário fixo
                                    </span>
                                  ) : parada.obrigatoria ? (
                                    <span className="shrink-0 rounded-full bg-zinc-900/8 px-2 py-0.5 text-[9px] font-medium text-zinc-700 ring-1 ring-zinc-900/10">
                                      Obrigatória
                                    </span>
                                  ) : null}
                                </div>
                                <div className="text-[11px] text-zinc-600 mt-0.5">
                                  {parada.isHiddenGem
                                    ? 'Joia escondida — '
                                    : parada.papel
                                      ? `${parada.papel} — `
                                      : ''}
                                  {parada.categoria}
                                  {parada.conferirHorarioFeriado ? ' · confira o horário no feriado' : ''}
                                  {(parada.horarioDesconhecido || (!parada.openingHoursRaw && !parada.abre && !parada.fecha))
                                    ? ' · horário desconhecido'
                                    : ''}
                                </div>
                                {parada.motivo && (
                                  <p className="text-[11px] leading-snug text-zinc-700 mt-0.5">
                                    {parada.motivo}
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-zinc-600 mt-1">
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="size-3 text-zinc-500" />
                                    <span>
                                      {parada.chegadaFormatada} até {parada.saidaFormatada} (
                                      {parada.tempoVisitaMin} min)
                                    </span>
                                  </span>
                                  {parada.eventoFixo?.url && (
                                    <a
                                      href={parada.eventoFixo.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="underline text-zinc-700 hover:text-zinc-950"
                                    >
                                      Ver fonte
                                    </a>
                                  )}
                                </div>
                              </div>
                            </button>
                            <div className="flex gap-2 pb-1.5 pl-7">
                              <button
                                type="button"
                                disabled={paradaEditandoId === parada.poiId}
                                onClick={() => setTrocaAbertaId(trocaAbertaId === parada.poiId ? null : parada.poiId)}
                                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] text-zinc-700 ring-1 ring-zinc-900/10 hover:bg-white/60 disabled:opacity-50"
                              >
                                <Repeat2 className="size-3" /> Trocar
                              </button>
                              <button
                                type="button"
                                disabled={paradaEditandoId === parada.poiId}
                                onClick={async () => {
                                  setParadaEditandoId(parada.poiId);
                                  await removerParada(parada.poiId);
                                  setTrocaAbertaId(null);
                                  setParadaEditandoId(null);
                                }}
                                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] text-zinc-700 ring-1 ring-zinc-900/10 hover:bg-white/60 disabled:opacity-50"
                              >
                                <Trash2 className="size-3" /> Remover
                              </button>
                            </div>
                            {trocaAbertaId === parada.poiId && (
                              <div className="ml-7 mb-2 rounded-xl bg-white/55 p-2 ring-1 ring-black/5">
                                <p className="px-1 pb-1 text-[10px] text-zinc-600">Alternativas próximas · {parada.categoria}</p>
                                {alternativas.length ? alternativas.map((alternativa) => (
                                  <button
                                    key={alternativa.id}
                                    type="button"
                                    disabled={paradaEditandoId === parada.poiId}
                                    onClick={async () => {
                                      setParadaEditandoId(parada.poiId);
                                      await trocarParada(parada.poiId, alternativa.id);
                                      setTrocaAbertaId(null);
                                      setParadaEditandoId(null);
                                    }}
                                    className="block w-full rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-800 hover:bg-white/70 disabled:opacity-50"
                                  >
                                    {alternativa.nome}
                                  </button>
                                )) : <p className="px-1 py-1 text-[11px] text-zinc-500">Nenhuma alternativa próxima disponível.</p>}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>

                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={adicionandoCarregando}
                      onClick={() => {
                        setAdicionandoAberto((prev) => !prev);
                        setAdicionandoErro(null);
                      }}
                      aria-label="Adicionar lugar obrigatório ao dia"
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-white/70 px-3 py-1.5 text-[11px] font-medium text-zinc-800 ring-1 ring-zinc-900/12 hover:bg-white/95 transition-colors disabled:opacity-50"
                    >
                      <Plus className="size-3.5" />
                      {adicionandoAberto ? 'Fechar adição' : 'Adicionar lugar obrigatório'}
                    </button>

                    {adicionandoAberto && (
                      <div className="rounded-2xl bg-white/70 p-3 ring-1 ring-black/8 space-y-2.5">
                        {diaCheio ? (
                          <p className="text-[11px] leading-snug text-zinc-700">
                            Limite de {MAX_PARADAS_DIA} paradas neste dia. Remova ou troque uma parada antes de adicionar outra.
                          </p>
                        ) : (
                          <>
                            <LocationField
                              key={`obr-day-${resultadoAlgoritmo.id}-${resultadoAlgoritmo.paradasComHorario.length}`}
                              label="Buscar lugar obrigatório"
                              value=""
                              placeholder="Atração, museu, restaurante ou endereço"
                              types="poi,address"
                              fonte="searchbox"
                              proximity={
                                cidade
                                  ? { lat: cidade.lat, lng: cidade.lng }
                                  : origem
                                    ? { lat: origem.lat, lng: origem.lng }
                                    : null
                              }
                              onSelect={(sugestao) => {
                                const novoPoi = criarPoiObrigatorio(sugestao, {
                                  tempoVisitaMin: novoLugarDuracao,
                                  refeicao: novoLugarRefeicao,
                                });
                                void onAdicionarParadaNoDia(novoPoi);
                              }}
                            />

                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <span className="block text-[10px] font-medium text-zinc-600">Duração</span>
                                <select
                                  value={novoLugarDuracao}
                                  onChange={(e) => setNovoLugarDuracao(Number(e.target.value))}
                                  aria-label="Duração da parada obrigatória"
                                  className="rb-field-pill !h-8 !text-[11px]"
                                >
                                  <option value={30}>30 min</option>
                                  <option value={45}>45 min</option>
                                  <option value={60}>60 min</option>
                                  <option value={90}>90 min</option>
                                  <option value={120}>120 min</option>
                                </select>
                              </div>
                              <div className="space-y-1">
                                <span className="block text-[10px] font-medium text-zinc-600">Tipo</span>
                                <select
                                  value={novoLugarRefeicao}
                                  onChange={(e) =>
                                    setNovoLugarRefeicao(
                                      e.target.value as 'nenhuma' | 'almoco' | 'cafe' | 'jantar',
                                    )
                                  }
                                  aria-label="Tipo da parada obrigatória"
                                  className="rb-field-pill !h-8 !text-[11px]"
                                >
                                  <option value="nenhuma">Visita</option>
                                  <option value="almoco">Almoço</option>
                                  <option value="cafe">Café</option>
                                  <option value="jantar">Jantar</option>
                                </select>
                              </div>
                            </div>

                            {opcoesAdicionar.length > 0 && (
                              <div className="space-y-1">
                                <p className="text-[10px] font-medium text-zinc-600">
                                  Ou escolha dos pontos já encontrados
                                </p>
                                <div className="space-y-1">
                                  {opcoesAdicionar.map((cand) => (
                                    <button
                                      key={cand.id}
                                      type="button"
                                      disabled={adicionandoCarregando}
                                      onClick={() => {
                                        void onAdicionarParadaNoDia({
                                          ...cand,
                                          tempoVisitaMin: novoLugarDuracao || cand.tempoVisitaMin,
                                          refeicao: novoLugarRefeicao,
                                          obrigatoria: true,
                                          papel:
                                            novoLugarRefeicao === 'almoco'
                                              ? 'Almoço'
                                              : novoLugarRefeicao === 'jantar'
                                                ? 'Jantar'
                                                : novoLugarRefeicao === 'cafe'
                                                  ? 'Café'
                                                  : 'Obrigatória',
                                          motivo: 'Adicionado por você como parada obrigatória.',
                                        });
                                      }}
                                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-800 hover:bg-white/80 disabled:opacity-50"
                                    >
                                      <span className="truncate">{cand.nome}</span>
                                      <span className="shrink-0 text-[10px] text-zinc-500">
                                        {cand.categoria}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </>
                        )}

                        {adicionandoCarregando && (
                          <p className="text-[10px] text-zinc-600">Recalculando o dia…</p>
                        )}
                        {adicionandoErro && (
                          <p className="text-[10px] text-red-700" role="alert">
                            {adicionandoErro}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {(resultadoAlgoritmo.tempoLivre ?? []).map((intervalo, idx) => (
                    <div key={`tempo-livre-${idx}`} className="text-[11px] text-zinc-600">
                      Tempo livre: {formatarDuracao(intervalo.fimMin - intervalo.inicioMin)}
                    </div>
                  ))}

                  {resultadoAlgoritmo.retornaOrigem && resultadoAlgoritmo.tempoRetornoMin > 0 && (() => {
                    const retorno = resultadoAlgoritmo.retornoDeslocamento ?? construirComparativo({
                      distanciaM: resultadoAlgoritmo.distanciaRetornoM,
                      carroMinOrs: resultadoAlgoritmo.tempoRetornoMin,
                    });
                    const retornoAlt =
                      retorno.recomendado === 'pe'
                        ? `Carro ${formatarTempoCurto(retorno.carroMin)} · Bike ${formatarTempoCurto(retorno.bikeMin)}`
                        : `Bike ${formatarTempoCurto(retorno.bikeMin)} · A pé ${formatarTempoCurto(retorno.peMin)}`;
                    return (
                      <div className="pt-2 border-t border-zinc-900/10 text-[11px] text-zinc-600">
                        Retorno à base em {formatarTempoCurto(resultadoAlgoritmo.tempoRetornoMin)} {rotuloModal(retorno.recomendado)} (
                        {formatarDistanciaCurta(resultadoAlgoritmo.distanciaRetornoM)}) · {retornoAlt}.
                      </div>
                    );
                  })()}

                  <div className="pt-0.5 text-[10px] text-zinc-500">
                    {resultadoViagem.curadoPorIA
                      ? `Curadoria via ${resultadoViagem.modeloIA ?? 'gemini-helium'}`
                      : 'Curadoria heurística local'}
                    , dados de OpenStreetMap, OpenFreeMap e{' '}
                    {resultadoAlgoritmo.fonteTrajeto === 'ors_directions'
                      ? 'OpenRouteService'
                      : 'estimativa linear'}.
                  </div>
                </div>
              ) : (
                <div className="py-5 text-center space-y-1.5">
                  <p className="text-sm font-medium text-zinc-800">
                    Nenhum roteiro calculado ainda
                  </p>
                  <p className="text-xs text-zinc-500">
                    Informe cidade, datas e horários de chegada e partida na aba Planejar.
                  </p>
                </div>
              )}
            </div>
          </GlassCard>
        </aside>

        {!painelAberto && !processando && (
          <div data-rb-ui="true" className="fixed top-4 left-4 z-30">
            <GlassButton
              size="md"
              onClick={() => setPainelAberto(true)}
              icon={<PanelLeftOpen className="size-4" />}
              iconPosition="start"
              aria-label="Expandir painel lateral"
            >
              Expandir
            </GlassButton>
          </div>
        )}
      </div>
    </GlassSurfaceProvider>
  );
}
