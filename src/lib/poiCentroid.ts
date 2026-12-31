export const ICON_MAX_DISTANCE_M = 60_000;
export const RECENTER_THRESHOLD_M = 5_000;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export function haversineDistanceM(a: GeoPoint, b: GeoPoint): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function computeMedianCenter(points: GeoPoint[]): GeoPoint | null {
  if (points.length === 0) return null;
  return {
    lat: median(points.map((p) => p.lat)),
    lng: median(points.map((p) => p.lng)),
  };
}

/**
 * Em metrópoles de grande área territorial (ex.: Rio de Janeiro), geocodificadores
 * podem retornar o centroide geométrico do município longe do eixo turístico.
 * Se a mediana dos ícones encontrados ficar além de `thresholdM` do centro recebido,
 * recomenda recentralizar a consulta Overpass nesse eixo real.
 */
export function shouldRecenterOverpass(
  inputCenter: GeoPoint,
  iconPoints: GeoPoint[],
  thresholdM: number = RECENTER_THRESHOLD_M,
  minIcons: number = 3,
): (GeoPoint & { shiftM: number }) | null {
  if (iconPoints.length < minIcons) return null;
  const center = computeMedianCenter(iconPoints);
  if (!center) return null;
  const shiftM = haversineDistanceM(inputCenter, center);
  if (shiftM <= thresholdM) return null;
  return { lat: center.lat, lng: center.lng, shiftM: Math.round(shiftM) };
}
