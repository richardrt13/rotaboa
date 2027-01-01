export interface WeatherThresholdsLike {
  chuva: { probabilidadeMin: number; precipitacaoMmMin: number };
  calorForte: {
    temperaturaCMin: number;
    sensacaoCMin: number;
    meioDiaInicioMin: number;
    meioDiaFimMin: number;
  };
  muitoNublado: { nebulosidadeMin: number };
}

export const WEATHER_DEFAULTS: WeatherThresholdsLike = {
  chuva: { probabilidadeMin: 60, precipitacaoMmMin: 1.0 },
  calorForte: { temperaturaCMin: 33, sensacaoCMin: 35, meioDiaInicioMin: 690, meioDiaFimMin: 930 },
  muitoNublado: { nebulosidadeMin: 80 },
};

export type ModoClima = 'ajustar_horarios' | 'redistribuir_dias' | 'apenas_aviso' | 'sem_previsao';
export type AmbientePoi = 'ar_livre' | 'mirante' | 'coberto' | 'neutro';

export interface HoraClima {
  hora: number; // 0..23
  temperaturaC: number;
  sensacaoC: number;
  probChuva: number; // 0..100
  precipitacaoMm: number;
  nebulosidade: number; // 0..100
  codigoWmo: number;
}

export interface PrevisaoDia {
  data: string; // YYYY-MM-DD
  timeZone: string;
  diasAntecedencia: number;
  modo: Exclude<ModoClima, 'sem_previsao'>;
  chuva: boolean;
  calorForte: boolean;
  muitoNublado: boolean;
  tempMinC: number;
  tempMaxC: number;
  sensacaoMaxC: number;
  probChuvaMax: number;
  precipitacaoTotalMm: number;
  nebulosidadeMedia: number;
  resumo: string;
  aviso?: string;
  horas: HoraClima[];
}

export interface SugestaoTrocaClima {
  paradaRemoverId?: string;
  paradaRemoverNome?: string;
  paradaSugeridaId?: string;
  paradaSugeridaNome?: string;
  motivo: string;
  novaPrevisao: PrevisaoDia;
}

export interface OpenMeteoRawResponse {
  timezone?: string;
  hourly?: {
    time?: string[];
    temperature_2m?: Array<number | null>;
    apparent_temperature?: Array<number | null>;
    precipitation_probability?: Array<number | null>;
    precipitation?: Array<number | null>;
    cloud_cover?: Array<number | null>;
    weather_code?: Array<number | null>;
  };
}

export interface WeatherPoiLike {
  id: string;
  nome?: string;
  categoria: string;
  subtipo?: string;
  grupo?: 'atracao' | 'gastronomia';
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
}

export function classificarAmbientePoi(poi: Pick<WeatherPoiLike, 'categoria' | 'subtipo' | 'grupo'>): AmbientePoi {
  const txt = `${poi.categoria} ${poi.subtipo ?? ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/\bmirante\b|\bviewpoint\b/.test(txt)) return 'mirante';
  if (/\bmuseu\b|\bmuseum\b|\bgaleria\b|\bgallery\b|\baquario\b|\baquarium\b|\bmercado\b|\bmarketplace\b|\bshopping\b|\bteatro\b|\bbiblioteca\b/.test(txt)) {
    return 'coberto';
  }
  if (poi.grupo === 'gastronomia' || /\brestaurante\b|\bcafe\b|\bpadaria\b|\bbar\b|\bsorveteria\b/.test(txt)) {
    return 'coberto';
  }
  if (/\bpraia\b|\bbeach\b|\bparque\b|\bpark\b|\bjardim\b|\bzoologico\b|\bzoo\b|\bilha\b|\btrilha\b|\bpasseio\b/.test(txt)) {
    return 'ar_livre';
  }
  return 'neutro';
}

export function antecedenciaDiasNoFuso(
  dataISO: string,
  timeZone: string,
  nowDate: Date = new Date(),
): number {
  let hojeISO: string;
  try {
    hojeISO = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(nowDate);
  } catch {
    hojeISO = nowDate.toISOString().slice(0, 10);
  }
  const [hy, hm, hd] = hojeISO.split('-').map(Number);
  const [ty, tm, td] = dataISO.split('-').map(Number);
  const hojeUtc = Date.UTC(hy, hm - 1, hd);
  const alvoUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((alvoUtc - hojeUtc) / 86_400_000);
}

export function modoClimaPorAntecedencia(diasAntecedencia: number): ModoClima {
  if (!Number.isFinite(diasAntecedencia) || diasAntecedencia < 0 || diasAntecedencia > 16) {
    return 'sem_previsao';
  }
  if (diasAntecedencia <= 3) return 'ajustar_horarios';
  if (diasAntecedencia <= 7) return 'redistribuir_dias';
  return 'apenas_aviso';
}

export function horaTemChuva(hora: HoraClima, thresholds: WeatherThresholdsLike = WEATHER_DEFAULTS): boolean {
  return (
    hora.probChuva >= thresholds.chuva.probabilidadeMin ||
    hora.precipitacaoMm >= thresholds.chuva.precipitacaoMmMin
  );
}

export function horaTemCalorForte(hora: HoraClima, thresholds: WeatherThresholdsLike = WEATHER_DEFAULTS): boolean {
  const minHora = Math.floor(thresholds.calorForte.meioDiaInicioMin / 60);
  const maxHora = Math.ceil(thresholds.calorForte.meioDiaFimMin / 60);
  if (hora.hora < minHora || hora.hora > maxHora) return false;
  return (
    hora.temperaturaC >= thresholds.calorForte.temperaturaCMin ||
    hora.sensacaoC >= thresholds.calorForte.sensacaoCMin
  );
}

export function horaMuitoNublada(hora: HoraClima, thresholds: WeatherThresholdsLike = WEATHER_DEFAULTS): boolean {
  return hora.nebulosidade >= thresholds.muitoNublado.nebulosidadeMin;
}

function buildResumoDia(
  chuva: boolean,
  calorForte: boolean,
  muitoNublado: boolean,
  tempMinC: number,
  tempMaxC: number,
  probChuvaMax: number,
): string {
  const partes = [`${Math.round(tempMinC)}°–${Math.round(tempMaxC)}°C`];
  if (chuva) partes.push(`chuva provável (${Math.round(probChuvaMax)}%)`);
  else if (muitoNublado) partes.push('muito nublado');
  else partes.push('tempo firme');
  if (calorForte) partes.push('calor forte no meio do dia');
  return partes.join(' · ');
}

function buildAvisoDia(
  modo: Exclude<ModoClima, 'sem_previsao'>,
  chuva: boolean,
  calorForte: boolean,
  muitoNublado: boolean,
): string | undefined {
  if (modo === 'apenas_aviso') {
    if (chuva) return 'Previsão de longo prazo indica chuva — pode mudar perto da viagem.';
    if (calorForte) return 'Previsão de longo prazo indica calor forte no meio do dia — pode mudar perto da viagem.';
    if (muitoNublado) return 'Previsão de longo prazo indica céu muito nublado — pode mudar perto da viagem.';
    return 'Previsão de longo prazo (8–16 dias): sujeita a alterações.';
  }
  if (chuva && modo === 'ajustar_horarios') {
    return 'Chuva prevista: priorizamos museus e locais cobertos nos horários chuvosos.';
  }
  if (calorForte && modo === 'ajustar_horarios') {
    return 'Calor forte entre 11:30 e 15:30: evitamos áreas abertas no meio do dia.';
  }
  if (muitoNublado && modo === 'ajustar_horarios') {
    return 'Céu muito nublado: tentamos posicionar mirantes em horários mais abertos.';
  }
  if (modo === 'redistribuir_dias' && (chuva || calorForte || muitoNublado)) {
    return 'Passeios ao ar livre e cobertos foram balanceados entre os dias pela previsão.';
  }
  return undefined;
}

export function agruparPrevisaoPorDia(
  raw: OpenMeteoRawResponse,
  datasDesejadas: string[],
  fallbackTimeZone = 'UTC',
  thresholds: WeatherThresholdsLike = WEATHER_DEFAULTS,
  nowDate: Date = new Date(),
): Record<string, PrevisaoDia> {
  const hourly = raw.hourly;
  if (!hourly?.time || hourly.time.length === 0) return {};
  const timeZone = raw.timezone?.trim() || fallbackTimeZone;
  const targetSet = new Set(datasDesejadas);
  const byDate = new Map<string, HoraClima[]>();

  for (let i = 0; i < hourly.time.length; i++) {
    const ts = hourly.time[i];
    if (typeof ts !== 'string' || ts.length < 13) continue;
    const date = ts.slice(0, 10);
    if (!targetSet.has(date)) continue;
    const hora = Number(ts.slice(11, 13));
    if (!Number.isFinite(hora)) continue;
    const list = byDate.get(date) ?? [];
    list.push({
      hora,
      temperaturaC: Number(hourly.temperature_2m?.[i] ?? 0),
      sensacaoC: Number(hourly.apparent_temperature?.[i] ?? hourly.temperature_2m?.[i] ?? 0),
      probChuva: Number(hourly.precipitation_probability?.[i] ?? 0),
      precipitacaoMm: Number(hourly.precipitation?.[i] ?? 0),
      nebulosidade: Number(hourly.cloud_cover?.[i] ?? 0),
      codigoWmo: Number(hourly.weather_code?.[i] ?? 0),
    });
    byDate.set(date, list);
  }

  const out: Record<string, PrevisaoDia> = {};
  for (const data of datasDesejadas) {
    const diasAntecedencia = antecedenciaDiasNoFuso(data, timeZone, nowDate);
    const modo = modoClimaPorAntecedencia(diasAntecedencia);
    if (modo === 'sem_previsao') continue;
    const horas = byDate.get(data);
    if (!horas || horas.length === 0) continue;

    // Avalia as condições dentro da janela turística típica (08:00–21:00)
    const horasPasseio = horas.filter((h) => h.hora >= 8 && h.hora <= 21);
    const ref = horasPasseio.length > 0 ? horasPasseio : horas;

    const tempMinC = Math.min(...ref.map((h) => h.temperaturaC));
    const tempMaxC = Math.max(...ref.map((h) => h.temperaturaC));
    const sensacaoMaxC = Math.max(...ref.map((h) => h.sensacaoC));
    const probChuvaMax = Math.max(...ref.map((h) => h.probChuva));
    const precipitacaoTotalMm = Number(ref.reduce((sum, h) => sum + h.precipitacaoMm, 0).toFixed(1));
    const nebulosidadeMedia = Math.round(ref.reduce((sum, h) => sum + h.nebulosidade, 0) / ref.length);

    const horasComChuva = ref.filter((h) => horaTemChuva(h, thresholds)).length;
    const chuva = horasComChuva >= 2 || precipitacaoTotalMm >= 3.0;
    const calorForte = ref.some((h) => horaTemCalorForte(h, thresholds));
    const muitoNublado = nebulosidadeMedia >= thresholds.muitoNublado.nebulosidadeMin;

    out[data] = {
      data,
      timeZone,
      diasAntecedencia,
      modo,
      chuva,
      calorForte,
      muitoNublado,
      tempMinC,
      tempMaxC,
      sensacaoMaxC,
      probChuvaMax,
      precipitacaoTotalMm,
      nebulosidadeMedia,
      resumo: buildResumoDia(chuva, calorForte, muitoNublado, tempMinC, tempMaxC, probChuvaMax),
      aviso: buildAvisoDia(modo, chuva, calorForte, muitoNublado),
      horas,
    };
  }
  return out;
}

/**
 * Penalidade (em minutos equivalentes) para posicionar uma parada no intervalo
 * [inicioMin, fimMin] sob a previsão de um dia em antecedência de 0–3 dias.
 */
export function penalidadeHorarioClima(
  poi: Pick<WeatherPoiLike, 'categoria' | 'subtipo' | 'grupo'>,
  inicioMin: number,
  fimMin: number,
  previsao: PrevisaoDia | undefined,
  thresholds: WeatherThresholdsLike = WEATHER_DEFAULTS,
): number {
  if (!previsao || previsao.modo !== 'ajustar_horarios') return 0;
  const ambiente = classificarAmbientePoi(poi);
  if (ambiente === 'coberto' || ambiente === 'neutro') return 0;

  const hInicio = Math.floor(inicioMin / 60);
  const hFim = Math.floor(Math.max(inicioMin, fimMin - 1) / 60);
  const horas = previsao.horas.filter((h) => h.hora >= hInicio && h.hora <= hFim);
  if (horas.length === 0) return 0;

  let penalty = 0;
  const temChuva = horas.some((h) => horaTemChuva(h, thresholds));
  const temCalor =
    fimMin > thresholds.calorForte.meioDiaInicioMin &&
    inicioMin < thresholds.calorForte.meioDiaFimMin &&
    horas.some((h) => horaTemCalorForte(h, thresholds));
  const nublado = horas.some((h) => horaMuitoNublada(h, thresholds));

  if (temChuva) penalty += 120;
  if (temCalor) penalty += 70;
  if (ambiente === 'mirante' && nublado) penalty += 55;
  return penalty;
}

/**
 * Para dias com previsão de 4–7 dias, redistribui passeios ao ar livre / mirantes
 * de dias ruins (chuva, calor forte ou muito nublado) trocando com locais cobertos
 * (museus/galerias) de dias mais favoráveis, respeitando disponibilidade opcional.
 */
export function redistribuirDiasPorClima<
  P extends WeatherPoiLike,
  D extends { plan: { data: string }; pois: P[] },
>(
  dias: D[],
  previsoes: Record<string, PrevisaoDia>,
  isClosedOnDay?: (poi: P, dateISO: string) => boolean,
): D[] {
  const result = dias.map((d) => ({ ...d, pois: [...d.pois] }));
  const elegiveis = result
    .map((d, idx) => ({ idx, clima: previsoes[d.plan.data] }))
    .filter((x): x is { idx: number; clima: PrevisaoDia } => Boolean(x.clima && x.clima.modo === 'redistribuir_dias'));

  if (elegiveis.length < 2) return result;

  const isOutdoorRuim = (poi: P, clima: PrevisaoDia) => {
    const amb = classificarAmbientePoi(poi);
    if (amb === 'mirante') return clima.chuva || clima.muitoNublado || clima.calorForte;
    if (amb === 'ar_livre') return clima.chuva || clima.calorForte;
    return false;
  };

  const isDiaMelhor = (poi: P, origem: PrevisaoDia, destino: PrevisaoDia) => {
    const amb = classificarAmbientePoi(poi);
    if (destino.chuva && !origem.chuva) return false;
    if (amb === 'mirante') {
      if (origem.chuva && !destino.chuva) return true;
      if (origem.muitoNublado && !destino.muitoNublado && !destino.chuva) return true;
      return origem.calorForte && !destino.calorForte && !destino.chuva;
    }
    if (amb === 'ar_livre') {
      if (origem.chuva && !destino.chuva) return true;
      return origem.calorForte && !destino.calorForte && !destino.chuva;
    }
    return false;
  };

  const isIndoorAtracao = (poi: P) =>
    poi.grupo !== 'gastronomia' && classificarAmbientePoi(poi) === 'coberto';

  for (const ruim of elegiveis) {
    const diaRuim = result[ruim.idx];
    for (let i = 0; i < diaRuim.pois.length; i++) {
      const outdoor = diaRuim.pois[i];
      if ((outdoor as { eventoFixo?: unknown }).eventoFixo) continue;
      if (!isOutdoorRuim(outdoor, ruim.clima)) continue;

      let trocou = false;
      for (const bom of elegiveis) {
        if (bom.idx === ruim.idx) continue;
        if (!isDiaMelhor(outdoor, ruim.clima, bom.clima)) continue;
        const diaBom = result[bom.idx];
        const j = diaBom.pois.findIndex(
          (cand) =>
            !(cand as { eventoFixo?: unknown }).eventoFixo &&
            isIndoorAtracao(cand) &&
            !isClosedOnDay?.(cand, diaRuim.plan.data) &&
            !isClosedOnDay?.(outdoor, diaBom.plan.data),
        );
        if (j < 0) continue;
        const indoor = diaBom.pois[j];
        diaRuim.pois[i] = indoor;
        diaBom.pois[j] = outdoor;
        trocou = true;
        break;
      }
      if (trocou) continue;
    }
  }

  return result;
}

/**
 * Detecta mudança relevante na previsão de um dia salvo e sugere uma troca
 * (sem alterar o roteiro sem o consentimento do usuário).
 */
export function detectarMudancaClima<P extends WeatherPoiLike & { nome: string }>(
  paradasDoDia: Array<{ poiId: string; nome: string; categoria: string; subtipo?: string; grupo?: 'atracao' | 'gastronomia' }>,
  climaAnterior: PrevisaoDia | undefined,
  novaPrevisao: PrevisaoDia | undefined,
  candidatos: P[],
  idsJaNoDia: Set<string>,
): SugestaoTrocaClima | null {
  if (!novaPrevisao) return null;

  const piorouChuva = Boolean(!climaAnterior?.chuva && novaPrevisao.chuva);
  const piorouCalor = Boolean(!climaAnterior?.calorForte && novaPrevisao.calorForte);
  const piorouNublado = Boolean(!climaAnterior?.muitoNublado && novaPrevisao.muitoNublado);
  if (!piorouChuva && !piorouCalor && !piorouNublado) return null;

  const afetada = paradasDoDia.find((p) => {
    const amb = classificarAmbientePoi(p);
    if (piorouChuva && (amb === 'ar_livre' || amb === 'mirante')) return true;
    if (piorouNublado && amb === 'mirante') return true;
    if (piorouCalor && (amb === 'ar_livre' || amb === 'mirante')) return true;
    return false;
  });

  if (!afetada) return null;

  const alternativa = candidatos.find(
    (c) =>
      !idsJaNoDia.has(c.id) &&
      c.grupo !== 'gastronomia' &&
      classificarAmbientePoi(c) === 'coberto',
  );

  const condicao = piorouChuva
    ? 'chuva prevista'
    : piorouNublado
      ? 'céu muito nublado'
      : 'calor forte previsto';

  const motivo = alternativa
    ? `Previsão atualizada (${condicao}): sugerimos trocar ${afetada.nome} por ${alternativa.nome}.`
    : `Previsão atualizada (${condicao}): considere reorganizar ${afetada.nome} para outro horário ou dia.`;

  return {
    paradaRemoverId: afetada.poiId,
    paradaRemoverNome: afetada.nome,
    paradaSugeridaId: alternativa?.id,
    paradaSugeridaNome: alternativa?.nome,
    motivo,
    novaPrevisao,
  };
}
