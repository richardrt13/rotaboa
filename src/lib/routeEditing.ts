import type { POI, ParadaComHorario } from '../types';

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
