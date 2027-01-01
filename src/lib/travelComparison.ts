export type ModalAtivo = 'pe' | 'carro' | 'bicicleta';

export interface ComparativoDeslocamento {
  distanciaM: number;
  peMin: number;
  carroMin: number;
  bikeMin: number;
  recomendado: ModalAtivo;
  fontePe: 'ors' | 'estimativa';
  fonteCarro: 'ors' | 'estimativa';
}

/** Acima de 20 min a pé, recomenda carro; abaixo ou igual, recomenda ir a pé. */
export const WALK_RECOMMENDED_MAX_MIN = 20;

export function haversineMetros(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export function estimarMinutosModal(distM: number, modal: ModalAtivo): number {
  if (!Number.isFinite(distM) || distM <= 0) return 1;
  if (modal === 'carro' && distM > 15_000) {
    // Trechos intermunicipais (>15 km): saída/entrada urbana a 24 km/h + rodovia a ~65 km/h
    const urbanoMin = ((15 * 1.32) / 24) * 60;
    const rodoviaKm = ((distM - 15_000) * 1.24) / 1000;
    const rodoviaMin = (rodoviaKm / 65) * 60;
    return Math.max(1, Math.round(urbanoMin + rodoviaMin));
  }
  const velocidadeKmh = modal === 'pe' ? 4.5 : modal === 'bicicleta' ? 13 : 24;
  const fatorUrbano = modal === 'pe' ? 1.22 : modal === 'bicicleta' ? 1.28 : 1.32;
  const distKm = (distM * fatorUrbano) / 1000;
  return Math.max(1, Math.round((distKm / velocidadeKmh) * 60));
}

export function recomendarModal(peMin: number): ModalAtivo {
  return peMin <= WALK_RECOMMENDED_MAX_MIN ? 'pe' : 'carro';
}

export function construirComparativo(input: {
  distanciaM: number;
  carroMinOrs?: number | null;
  peMinOrs?: number | null;
}): ComparativoDeslocamento {
  const distanciaM = Math.max(0, Math.round(input.distanciaM));
  const hasCarro = typeof input.carroMinOrs === 'number' && Number.isFinite(input.carroMinOrs) && input.carroMinOrs > 0;
  const hasPe = typeof input.peMinOrs === 'number' && Number.isFinite(input.peMinOrs) && input.peMinOrs > 0;
  const carroMin = hasCarro ? Math.max(1, Math.round(input.carroMinOrs!)) : estimarMinutosModal(distanciaM, 'carro');
  const peMin = hasPe ? Math.max(1, Math.round(input.peMinOrs!)) : estimarMinutosModal(distanciaM, 'pe');
  const bikeMin = estimarMinutosModal(distanciaM, 'bicicleta');

  return {
    distanciaM,
    peMin,
    carroMin,
    bikeMin,
    recomendado: recomendarModal(peMin),
    fontePe: hasPe ? 'ors' : 'estimativa',
    fonteCarro: hasCarro ? 'ors' : 'estimativa',
  };
}

export function duracaoRecomendada(comp: ComparativoDeslocamento): number {
  switch (comp.recomendado) {
    case 'pe':
      return comp.peMin;
    case 'bicicleta':
      return comp.bikeMin;
    case 'carro':
    default:
      return comp.carroMin;
  }
}

export function rotuloModal(modal: ModalAtivo): string {
  switch (modal) {
    case 'pe':
      return 'a pé';
    case 'bicicleta':
      return 'de bike';
    case 'carro':
    default:
      return 'de carro';
  }
}

export function formatarTempoCurto(min: number): string {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const resto = m % 60;
  return resto === 0 ? `${h} h` : `${h} h ${resto}`;
}

export function formatarDistanciaCurta(metros: number): string {
  if (metros < 1000) return `${Math.round(metros / 10) * 10} m`;
  return `${(metros / 1000).toFixed(1)} km`;
}
