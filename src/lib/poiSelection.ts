export interface SelectablePoi {
  id: string;
  nome: string;
  categoria: string;
  subtipo: string;
  grupo: 'atracao' | 'gastronomia';
  potencialJoia?: boolean;
  iconePrincipal?: boolean;
}

export type BucketAtracao = 'parque_mirante' | 'biblioteca_cultura' | 'esporte_arena' | 'museu_patrimonio' | 'outros';

export function classificarBucketAtracao(poi: Pick<SelectablePoi, 'categoria' | 'subtipo' | 'nome'>): BucketAtracao {
  const txt = `${poi.categoria} ${poi.subtipo} ${poi.nome}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/estadio|stadium|arena|esport|sport|hockey|nba|nhl|mlb|futebol|hall of fame/.test(txt)) {
    return 'esporte_arena';
  }
  if (/biblioteca|library|teatro|theatre|theater|arts_centre|music_venue|concert|opera|cinema|centro cultural/.test(txt)) {
    return 'biblioteca_cultura';
  }
  if (/parque|park|mirante|viewpoint|praia|beach|jardim|garden|ilha|island/.test(txt)) {
    return 'parque_mirante';
  }
  if (/museu|museum|galeria|gallery|monument|patrimon|castel|fort|igreja|catedral|worship|mercado|market/.test(txt)) {
    return 'museu_patrimonio';
  }
  return 'outros';
}

export interface BalancedPoolInput<P extends SelectablePoi> {
  icones: P[];
  atracoesOsm: P[];
  gastronomiaOsm: P[];
  dias: number;
  maxTotal?: number;
}

/**
 * Seleciona um pool balanceado de POIs para a curadoria.
 * Garante cotas mínimas por categoria (parques/mirantes, bibliotecas/teatros,
 * estádios/arenas e joias locais) para que museus e monumentos do centro não
 * expulsem outras experiências relevantes do pool.
 */
export function selecionarPoolBalanceado<P extends SelectablePoi>(
  input: BalancedPoolInput<P>,
): P[] {
  const { icones, atracoesOsm, gastronomiaOsm, dias, maxTotal = 108 } = input;
  const maxAtrOsm = dias >= 7 ? 48 : dias >= 4 ? 38 : 26;
  const maxGasOsm = dias >= 7 ? 32 : dias >= 4 ? 26 : 18;

  const pickedAtr: P[] = [];
  const pickedIds = new Set<string>(icones.map((p) => p.id));

  const tryPick = (list: P[], limit: number) => {
    let added = 0;
    for (const poi of list) {
      if (added >= limit || pickedAtr.length >= maxAtrOsm) break;
      if (pickedIds.has(poi.id)) continue;
      pickedIds.add(poi.id);
      pickedAtr.push(poi);
      added++;
    }
  };

  // Cotas garantidas por diversidade de experiência
  const byBucket = (bucket: BucketAtracao) =>
    atracoesOsm.filter((p) => classificarBucketAtracao(p) === bucket);

  tryPick(byBucket('parque_mirante'), dias >= 4 ? 9 : 6);
  tryPick(byBucket('biblioteca_cultura'), dias >= 4 ? 8 : 5);
  tryPick(byBucket('esporte_arena'), dias >= 4 ? 5 : 3);
  if (dias >= 3) {
    tryPick(
      atracoesOsm.filter((p) => p.potencialJoia),
      dias >= 7 ? 10 : 6,
    );
  }
  // Preenche o restante das vagas de atrações pela ordem global de score
  tryPick(atracoesOsm, maxAtrOsm - pickedAtr.length);

  const pickedGas: P[] = [];
  const tryPickGas = (list: P[], limit: number) => {
    let added = 0;
    for (const poi of list) {
      if (added >= limit || pickedGas.length >= maxGasOsm) break;
      if (pickedIds.has(poi.id)) continue;
      pickedIds.add(poi.id);
      pickedGas.push(poi);
      added++;
    }
  };

  if (dias >= 3) {
    tryPickGas(
      gastronomiaOsm.filter((p) => p.potencialJoia),
      dias >= 7 ? 8 : 5,
    );
  }
  tryPickGas(gastronomiaOsm, maxGasOsm - pickedGas.length);

  return [...icones, ...pickedAtr, ...pickedGas].slice(0, maxTotal);
}
