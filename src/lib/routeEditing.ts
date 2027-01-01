import type { POI, ParadaComHorario, SugestaoLugar } from '../types';

export const MAX_PARADAS_DIA = 8;

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (n: number) => n * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export function alternativasProximas(parada: ParadaComHorario, pois: POI[], limite = 3): POI[] {
  return pois
    .filter((poi) => poi.id !== parada.poiId && poi.categoria === parada.categoria)
    .sort((a, b) => distanceM(parada, a) - distanceM(parada, b))
    .slice(0, limite);
}

export function sugestoesParaAdicionar(
  pois: POI[],
  idsJaNoDia: ReadonlySet<string>,
  referencia: { lat: number; lng: number } | null,
  limite = 5,
): POI[] {
  return pois
    .filter((poi) => !idsJaNoDia.has(poi.id))
    .sort((a, b) => {
      const scoreA = (a.iconePrincipal ? 30 : 0) + Math.min(a.destaque ?? 0, 20);
      const scoreB = (b.iconePrincipal ? 30 : 0) + Math.min(b.destaque ?? 0, 20);
      if (!referencia) return scoreB - scoreA;
      return (distanceM(referencia, a) / 1000 - scoreA * 0.25) - (distanceM(referencia, b) / 1000 - scoreB * 0.25);
    })
    .slice(0, limite);
}

function inferirGrupo(texto: string): 'atracao' | 'gastronomia' {
  if (/restaurante|bistro|bistrô|churrasc|pizzar|hamburg|caf[eé]|padaria|confeitar|sorvet|gelat|bar\b|pub\b|lanchonete/i.test(texto)) {
    return 'gastronomia';
  }
  return 'atracao';
}

export function criarPoiObrigatorio(
  sugestao: SugestaoLugar,
  opcoes?: {
    tempoVisitaMin?: number;
    refeicao?: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
    grupo?: 'atracao' | 'gastronomia';
  },
): POI {
  const [lng, lat] = sugestao.coordenadas;
  const textoTipo = `${sugestao.titulo} ${sugestao.tipo} ${sugestao.tipoRaw}`;
  const grupo = opcoes?.grupo ?? inferirGrupo(textoTipo);
  const refeicao = opcoes?.refeicao ?? 'nenhuma';
  const defaultMin = grupo === 'gastronomia'
    ? (refeicao === 'cafe' ? 40 : 65)
    : 60;
  const tempoVisitaMin = Math.max(15, Math.min(240, Math.round(opcoes?.tempoVisitaMin ?? defaultMin)));
  const safeId = sugestao.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `${lat.toFixed(4)}_${lng.toFixed(4)}`;

  return {
    id: `obr-${safeId}`,
    nome: sugestao.titulo || sugestao.nome,
    categoria: sugestao.tipo && sugestao.tipo !== 'Local' ? sugestao.tipo : (grupo === 'gastronomia' ? 'Gastronomia' : 'Atração'),
    subtipo: sugestao.tipoRaw || 'obrigatoria',
    grupo,
    lat,
    lng,
    endereco: sugestao.contexto || sugestao.nome,
    tempoVisitaMin,
    pais: sugestao.pais,
    estado: sugestao.estado,
    fonte: 'osm',
    destaque: 50,
    iconePrincipal: true,
    papel: refeicao === 'almoco' ? 'Almoço' : refeicao === 'jantar' ? 'Jantar' : refeicao === 'cafe' ? 'Café' : 'Obrigatória',
    motivo: 'Adicionado por você como parada obrigatória.',
    refeicao,
    obrigatoria: true,
  };
}

export function garantirLugaresObrigatoriosNosDias<T extends { plan?: { data: string }; pois: POI[] }>(
  dias: T[],
  obrigatorios: POI[],
): T[] {
  if (!dias.length || !obrigatorios.length) return dias;
  const result = dias.map((dia) => ({ ...dia, pois: [...dia.pois] }));

  for (const obr of obrigatorios) {
    const marcado: POI = { ...obr, obrigatoria: true, iconePrincipal: true };
    const existingIdx = result.findIndex((dia) => dia.pois.some((p) => p.id === obr.id));
    if (existingIdx >= 0) {
      result[existingIdx].pois = result[existingIdx].pois.map((p) =>
        p.id === obr.id
          ? {
              ...p,
              obrigatoria: true,
              iconePrincipal: true,
              refeicao: p.refeicao ?? obr.refeicao ?? 'nenhuma',
              ...(obr.eventoFixo ? { eventoFixo: obr.eventoFixo } : {}),
            }
          : p,
      );
      continue;
    }

    // Se for um evento com data fixa (ex.: jogo da NBA), encaixa exatamente no dia correspondente
    if (obr.eventoFixo?.data) {
      const exactDayIdx = result.findIndex((dia) => dia.plan?.data === obr.eventoFixo?.data);
      if (exactDayIdx >= 0) {
        const targetDay = result[exactDayIdx];
        if (targetDay.pois.length < MAX_PARADAS_DIA) {
          targetDay.pois.push(marcado);
        } else {
          const replaceIdx = targetDay.pois.findIndex(
            (p) => !p.obrigatoria && !p.eventoFixo && p.refeicao !== 'almoco' && p.refeicao !== 'jantar',
          );
          if (replaceIdx >= 0) targetDay.pois[replaceIdx] = marcado;
          else targetDay.pois.push(marcado);
        }
        continue;
      }
      // Se a data do evento não está dentro da viagem, não força em outro dia
      continue;
    }

    const candidates = result
      .map((dia, idx) => {
        const hasRoom = dia.pois.length < MAX_PARADAS_DIA;
        const center = dia.pois.length
          ? {
              lat: dia.pois.reduce((sum, p) => sum + p.lat, 0) / dia.pois.length,
              lng: dia.pois.reduce((sum, p) => sum + p.lng, 0) / dia.pois.length,
            }
          : null;
        const dist = center ? distanceM(center, obr) : 0;
        const optionalCount = dia.pois.filter((p) => !p.obrigatoria).length;
        return { idx, hasRoom, dist, count: dia.pois.length, optionalCount };
      })
      .sort((a, b) => {
        if (a.hasRoom !== b.hasRoom) return a.hasRoom ? -1 : 1;
        if (Math.abs(a.dist - b.dist) > 1000) return a.dist - b.dist;
        return a.count - b.count;
      });

    const target = candidates[0];
    if (!target) continue;
    const targetDay = result[target.idx];
    if (targetDay.pois.length < MAX_PARADAS_DIA) {
      targetDay.pois.push(marcado);
    } else {
      const replaceIdx = targetDay.pois.findIndex((p) => !p.obrigatoria && !p.eventoFixo && p.refeicao !== 'almoco' && p.refeicao !== 'jantar');
      if (replaceIdx >= 0) {
        targetDay.pois[replaceIdx] = marcado;
      } else {
        targetDay.pois.push(marcado);
      }
    }
  }

  return result;
}
