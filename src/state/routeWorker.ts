import { evalOpeningHoursForDay, isHorarioDesconhecido } from '@/lib/openingHours';
import {
  construirComparativo,
  duracaoRecomendada,
  haversineMetros,
} from '@/lib/travelComparison';

interface POI {
  id: string;
  nome: string;
  categoria: string;
  subtipo: string;
  grupo?: 'atracao' | 'gastronomia';
  lat: number;
  lng: number;
  endereco: string;
  tempoVisitaMin: number;
  abre?: string;
  fecha?: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  refeicao?: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
  conferirHorarioFeriado?: boolean;
  inicioSugeridoMin?: number;
  obrigatoria?: boolean;
  eventoFixo?: import('@/types').EventoFixo;
  fonte?: 'osm' | 'mapbox';
  destaque?: number;
  papel?: string;
  motivo?: string;
  isHiddenGem?: boolean;
}

interface AlgoritmoEntrada {
  origem: { lat: number; lng: number; nome: string };
  cidade: string;
  tempoOrcamentoMin: number;
  horaInicio: string;
  data?: string;
  maxParadas?: number;
  retornaOrigem?: boolean;
  manterOrdemCurada?: boolean;
  pois: POI[];
  candidatosTotais?: POI[];
}

interface PassoAnimacao {
  id: number;
  tipo: 'explorando' | 'selecionado' | 'otimizando' | 'concluido';
  de: string;
  para: string;
  distanciaM: number;
  tempoMin: number;
  ordem?: number;
}

interface ParadaComHorario {
  poiId: string;
  nome: string;
  categoria: string;
  grupo?: 'atracao' | 'gastronomia';
  endereco: string;
  lat: number;
  lng: number;
  ordem: number;
  chegadaMin: number;
  saidaMin: number;
  chegadaFormatada: string;
  saidaFormatada: string;
  tempoVisitaMin: number;
  tempoDeslocamentoMin: number;
  distanciaTrechoM: number;
  deslocamento?: import('@/lib/travelComparison').ComparativoDeslocamento;
  abre?: string;
  fecha?: string;
  papel?: string;
  motivo?: string;
  isHiddenGem?: boolean;
  refeicao?: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
  conferirHorarioFeriado?: boolean;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  horarioDesconhecido?: boolean;
  obrigatoria?: boolean;
  eventoFixo?: import('@/types').EventoFixo;
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return haversineMetros({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
}

function minutosInteligentes(distM: number): number {
  return duracaoRecomendada(construirComparativo({ distanciaM: distM }));
}

function parseHHMM(raw: string | undefined, fallbackMin?: number): number | undefined {
  if (!raw) return fallbackMin;
  const parts = raw.split(':').map(Number);
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return fallbackMin;
  }
  return parts[0] * 60 + parts[1];
}

function formatHHMM(totalMin: number): string {
  const wrapped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function isMainMeal(poi: POI): boolean {
  const cat = poi.categoria.toLowerCase();
  return cat.includes('restaurante');
}

function isLightFood(poi: POI): boolean {
  const cat = poi.categoria.toLowerCase();
  return cat.includes('café') || cat.includes('padaria') || cat.includes('sorvet') || cat.includes('bar');
}

function calcularRotaOtima(entrada: AlgoritmoEntrada) {
  const {
    origem,
    pois,
    candidatosTotais = pois,
    tempoOrcamentoMin,
    horaInicio,
    maxParadas = 7,
    retornaOrigem = true,
    manterOrdemCurada = false,
  } = entrada;

  const tempoInicioMin = parseHHMM(horaInicio, 9 * 60) ?? 540;
  const raizId = 'origem';

  interface Ponto {
    id: string;
    lat: number;
    lng: number;
    tempoVisitaMin: number;
    abreMin?: number;
    fechaMin?: number;
    destaque: number;
    poi?: POI;
  }

  const dataRef = entrada.data ?? new Date().toISOString().slice(0, 10);

  const pontos: Ponto[] = [
    { id: raizId, lat: origem.lat, lng: origem.lng, tempoVisitaMin: 0, destaque: 0 },
    ...pois.map((p) => {
      const horariosDoDia =
        p.openingHoursRaw
          ? evalOpeningHoursForDay(p.openingHoursRaw, dataRef, p.pais ?? '', p.estado ?? '')
          : (p.abre && p.fecha ? { abre: p.abre, fecha: p.fecha } : null);
      const intervalo = horariosDoDia && 'intervalos' in horariosDoDia ? horariosDoDia.intervalos[0] : horariosDoDia;
      const fechado = horariosDoDia && 'estado' in horariosDoDia && horariosDoDia.estado === 'fechado';
      return {
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        tempoVisitaMin: Math.max(15, p.tempoVisitaMin || 35),
        abreMin: fechado ? undefined : parseHHMM(intervalo?.abre ?? p.abre),
        fechaMin: fechado ? -1 : parseHHMM(intervalo?.fecha ?? p.fecha),
        destaque: p.destaque ?? 0,
        poi: p,
      };
    }),
  ];

  const n = pontos.length;
  const distM: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  const tempoMin: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = haversineM(pontos[i].lat, pontos[i].lng, pontos[j].lat, pontos[j].lng);
      distM[i][j] = d;
      tempoMin[i][j] = minutosInteligentes(d);
    }
  }

  const passos: PassoAnimacao[] = [];
  let passoId = 0;
  const ordemIdx: number[] = [];

  if (manterOrdemCurada) {
    // Preserva a sequência curada pelo gemini-helium, mas anima a exploração entre candidatos reais
    let prev = 0;
    const poolExtras = candidatosTotais.filter((c) => !pois.some((p) => p.id === c.id));

    for (let i = 1; i < n; i++) {
      // Emite até 3 linhas exploratórias curtas até candidatos vizinhos antes de cravar a escolha curada
      const vizinhos = poolExtras
        .map((c) => ({
          c,
          d: haversineM(pontos[prev].lat, pontos[prev].lng, c.lat, c.lng),
        }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);

      vizinhos.forEach(({ c, d }) => {
        passos.push({
          id: passoId++,
          tipo: 'explorando',
          de: pontos[prev].id,
          para: c.id,
          distanciaM: d,
          tempoMin: minutosInteligentes(d),
        });
      });

      passos.push({
        id: passoId++,
        tipo: 'selecionado',
        de: pontos[prev].id,
        para: pontos[i].id,
        distanciaM: distM[prev][i],
        tempoMin: tempoMin[prev][i],
        ordem: i,
      });

      ordemIdx.push(i);
      prev = i;
    }
  } else {
    // Fallback heurístico racional com limite humano de refeições
    const maxMainMeals = tempoOrcamentoMin >= 360 ? 2 : tempoOrcamentoMin >= 180 ? 1 : 0;
    const maxLightFood = tempoOrcamentoMin >= 150 ? 1 : 0;
    let mainMeals = 0;
    let lightFood = 0;

    const visitado = Array<boolean>(n).fill(false);
    visitado[0] = true;
    let atual = 0;
    let relogioMin = tempoInicioMin;

    while (ordemIdx.length < maxParadas) {
      let melhorIdx: number | null = null;
      let melhorScore = Infinity;
      const candidatos: Array<{ j: number; score: number; desloc: number }> = [];

      for (let j = 1; j < n; j++) {
        if (visitado[j]) continue;
        const ponto = pontos[j];
        const poi = ponto.poi!;

        if (isMainMeal(poi) && mainMeals >= maxMainMeals) continue;
        if (isLightFood(poi) && lightFood >= maxLightFood) continue;

        const desloc = tempoMin[atual][j];
        const chegada = relogioMin + desloc;
        const espera = ponto.abreMin !== undefined && chegada < ponto.abreMin ? ponto.abreMin - chegada : 0;
        const chegadaEfetiva = chegada + espera;
        const saida = chegadaEfetiva + ponto.tempoVisitaMin;

        if (ponto.fechaMin !== undefined && saida > ponto.fechaMin) continue;
        if (espera > 45) continue;

        const retorno = retornaOrigem ? tempoMin[j][0] : 0;
        if (saida + retorno - tempoInicioMin > tempoOrcamentoMin) continue;

        // Evita almoço/jantar fora de horário no fallback
        const horaChegada = ((chegadaEfetiva % 1440) + 1440) % 1440;
        if (isMainMeal(poi)) {
          const isAlmoco = horaChegada >= 11 * 60 + 30 && horaChegada <= 14 * 60 + 30;
          const isJantar = horaChegada >= 18 * 60 + 30 && horaChegada <= 22 * 60;
          if (!isAlmoco && !isJantar) continue;
        }

        const score = desloc + espera * 0.5 - Math.min(ponto.destaque, 10) * 0.85;
        candidatos.push({ j, score, desloc });

        if (score < melhorScore) {
          melhorScore = score;
          melhorIdx = j;
        }
      }

      candidatos
        .sort((a, b) => a.score - b.score)
        .slice(0, 4)
        .forEach((cand) => {
          passos.push({
            id: passoId++,
            tipo: 'explorando',
            de: pontos[atual].id,
            para: pontos[cand.j].id,
            distanciaM: distM[atual][cand.j],
            tempoMin: cand.desloc,
          });
        });

      if (melhorIdx === null) break;

      const chosenPoi = pontos[melhorIdx].poi!;
      if (isMainMeal(chosenPoi)) mainMeals++;
      if (isLightFood(chosenPoi)) lightFood++;

      const desloc = tempoMin[atual][melhorIdx];
      const chegada = relogioMin + desloc;
      const chegadaEfetiva =
        pontos[melhorIdx].abreMin !== undefined
          ? Math.max(chegada, pontos[melhorIdx].abreMin!)
          : chegada;
      const saida = chegadaEfetiva + pontos[melhorIdx].tempoVisitaMin;

      passos.push({
        id: passoId++,
        tipo: 'selecionado',
        de: pontos[atual].id,
        para: pontos[melhorIdx].id,
        distanciaM: distM[atual][melhorIdx],
        tempoMin: desloc,
        ordem: ordemIdx.length + 1,
      });

      visitado[melhorIdx] = true;
      ordemIdx.push(melhorIdx);
      relogioMin = saida;
      atual = melhorIdx;
    }
  }

  if (ordemIdx.length > 0) {
    const ultimo = ordemIdx[ordemIdx.length - 1];
    passos.push({
      id: passoId++,
      tipo: 'concluido',
      de: pontos[ultimo].id,
      para: retornaOrigem ? raizId : pontos[ultimo].id,
      distanciaM: retornaOrigem ? distM[ultimo][0] : 0,
      tempoMin: retornaOrigem ? tempoMin[ultimo][0] : 0,
    });
  }

  const paradasComHorario: ParadaComHorario[] = [];
  const tempoLivre: Array<{ inicioMin: number; fimMin: number }> = [];
  let cursorMin = tempoInicioMin;
  let prevIdx = 0;
  let distanciaTotalM = 0;
  let tempoDeslocamentoTotalMin = 0;
  let tempoVisitaTotalMin = 0;

  ordemIdx.forEach((idx, i) => {
    const ponto = pontos[idx];
    const poi = ponto.poi!;
    const dist = distM[prevIdx][idx];
    const deslocComp = construirComparativo({
      distanciaM: dist,
      peMinOrs: null,
      carroMinOrs: null,
    });
    const desloc = duracaoRecomendada(deslocComp);
    const chegadaBruta = cursorMin + desloc;
    let chegadaEfetiva = ponto.abreMin !== undefined ? Math.max(chegadaBruta, ponto.abreMin) : chegadaBruta;
    const mealWindows: Record<string, [number, number]> = { almoco: [690, 840], cafe: [900, 1020], jantar: [1110, 1230] };
    const meal = poi.refeicao && poi.refeicao !== 'nenhuma' ? mealWindows[poi.refeicao] : undefined;
    if (meal) chegadaEfetiva = Math.max(chegadaEfetiva, meal[0]);
    if (poi.eventoFixo) chegadaEfetiva = Math.max(chegadaEfetiva, poi.eventoFixo.inicioMin);
    if (poi.inicioSugeridoMin !== undefined) chegadaEfetiva = Math.max(chegadaEfetiva, poi.inicioSugeridoMin);
    if (chegadaEfetiva - chegadaBruta > 45) tempoLivre.push({ inicioMin: chegadaBruta, fimMin: chegadaEfetiva });
    const duracaoEfetiva = poi.eventoFixo ? Math.max(30, poi.eventoFixo.duracaoMin) : ponto.tempoVisitaMin;
    const saida = chegadaEfetiva + duracaoEfetiva;

    distanciaTotalM += dist;
    tempoDeslocamentoTotalMin += desloc;
    tempoVisitaTotalMin += ponto.tempoVisitaMin;

    const avaliado = poi.openingHoursRaw
      ? evalOpeningHoursForDay(poi.openingHoursRaw, dataRef, poi.pais ?? '', poi.estado ?? '')
      : null;

    paradasComHorario.push({
      poiId: poi.id,
      nome: poi.nome,
      categoria: poi.categoria,
      grupo: poi.grupo,
      endereco: poi.endereco,
      lat: poi.lat,
      lng: poi.lng,
      ordem: i + 1,
      chegadaMin: chegadaEfetiva,
      saidaMin: saida,
      chegadaFormatada: formatHHMM(chegadaEfetiva),
      saidaFormatada: formatHHMM(saida),
      tempoVisitaMin: duracaoEfetiva,
      tempoDeslocamentoMin: desloc,
      distanciaTrechoM: Math.round(dist),
      deslocamento: deslocComp,
      abre: poi.abre,
      fecha: poi.fecha,
      papel: meal ? ({ almoco: 'Almoço', cafe: 'Café', jantar: 'Jantar' } as Record<string, string>)[poi.refeicao ?? ''] ?? poi.papel : poi.papel,
      motivo: meal && /almoço|almoco|jantar|café|cafe/i.test(poi.motivo ?? '') ? 'Pausa para refeição encaixada no horário calculado do dia.' : poi.motivo,
      isHiddenGem: poi.isHiddenGem,
      refeicao: poi.refeicao ?? 'nenhuma',
      conferirHorarioFeriado: avaliado?.feriado ?? false,
      openingHoursRaw: poi.openingHoursRaw,
      pais: poi.pais,
      estado: poi.estado,
      horarioDesconhecido: isHorarioDesconhecido(poi.openingHoursRaw, avaliado?.estado, poi.abre, poi.fecha),
      obrigatoria: Boolean(poi.obrigatoria),
      ...(poi.eventoFixo ? { eventoFixo: poi.eventoFixo } : {}),
    });

    cursorMin = saida;
    prevIdx = idx;
  });

  const distanciaRetornoM = retornaOrigem && ordemIdx.length > 0 ? Math.round(distM[prevIdx][0]) : 0;
  const retornoDeslocamento =
    retornaOrigem && ordemIdx.length > 0
      ? construirComparativo({ distanciaM: distanciaRetornoM })
      : undefined;
  const tempoRetornoMin = retornoDeslocamento ? duracaoRecomendada(retornoDeslocamento) : 0;
  distanciaTotalM += distanciaRetornoM;
  tempoDeslocamentoTotalMin += tempoRetornoMin;

  const polyline = [
    { lat: origem.lat, lng: origem.lng },
    ...ordemIdx.map((idx) => ({ lat: pontos[idx].lat, lng: pontos[idx].lng })),
    ...(retornaOrigem && ordemIdx.length > 0 ? [{ lat: origem.lat, lng: origem.lng }] : []),
  ];

  return {
    id: crypto.randomUUID(),
    titulo: 'Roteiro pela cidade',
    resumo: 'Ordem equilibrando distância, horários e ritmo de paradas.',
    curadoPorIA: manterOrdemCurada,
    paradasOrdenadas: ordemIdx.map((idx) => pontos[idx].id),
    tempoTotalMin: tempoDeslocamentoTotalMin + tempoVisitaTotalMin,
    tempoDeslocamentoTotalMin,
    tempoVisitaTotalMin,
    distanciaTotalM: Math.round(distanciaTotalM),
    tempoRetornoMin,
    distanciaRetornoM,
    retornoDeslocamento,
    retornaOrigem,
    passos,
    polyline,
    rotaViaria: null,
    paradasComHorario,
    tempoLivre,
    fontePois: (pois[0]?.fonte ?? 'osm') as 'osm' | 'mapbox',
    fonteTrajeto: 'estimativa_linear' as const,
  };
}

self.onmessage = (e: MessageEvent<AlgoritmoEntrada>) => {
  try {
    const resultado = calcularRotaOtima(e.data);
    self.postMessage({ type: 'sucesso', payload: resultado });
  } catch (error) {
    self.postMessage({
      type: 'erro',
      payload: error instanceof Error ? error.message : String(error),
    });
  }
};
