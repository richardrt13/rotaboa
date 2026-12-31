import type { POI, ResultadoRota, ResultadoViagem } from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validPoi(value: unknown): value is POI {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.nome === 'string' &&
    Number.isFinite(value.lat) && Number.isFinite(value.lng) &&
    typeof value.categoria === 'string' && typeof value.subtipo === 'string';
}

function validStop(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return typeof value.poiId === 'string' && typeof value.nome === 'string' &&
    Number.isFinite(value.lat) && Number.isFinite(value.lng) &&
    Number.isFinite(value.chegadaMin) && Number.isFinite(value.saidaMin) &&
    typeof value.chegadaFormatada === 'string' && typeof value.saidaFormatada === 'string';
}

function validDay(value: unknown): value is ResultadoRota {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.data === 'string' &&
    typeof value.horaInicio === 'string' && typeof value.horaFim === 'string' &&
    typeof value.titulo === 'string' && Array.isArray(value.paradasComHorario) &&
    value.paradasComHorario.every(validStop) && Array.isArray(value.polyline) &&
    value.polyline.every((point) => isRecord(point) && Number.isFinite(point.lat) && Number.isFinite(point.lng));
}

export interface RestoredRouteSnapshot {
  pois: POI[];
  lugaresObrigatorios: POI[];
  resultadoViagem: ResultadoViagem | null;
  diaAtivoIdx: number;
  resultadoAlgoritmo: ResultadoRota | null;
}

export function restoreRouteSnapshot(value: unknown): RestoredRouteSnapshot {
  const snapshot = isRecord(value) ? value : {};
  const pois = Array.isArray(snapshot.pois) ? snapshot.pois.filter(validPoi) : [];
  const lugaresObrigatorios = Array.isArray(snapshot.lugaresObrigatorios)
    ? snapshot.lugaresObrigatorios.filter(validPoi).map((poi) => ({ ...poi, obrigatoria: true }))
    : [];
  const rawTrip = snapshot.resultadoViagem;
  const tripValid = isRecord(rawTrip) && typeof rawTrip.id === 'string' &&
    typeof rawTrip.tituloViagem === 'string' && Array.isArray(rawTrip.dias) &&
    rawTrip.dias.length > 0 && rawTrip.dias.every(validDay);
  const resultadoViagem = tripValid ? rawTrip as unknown as ResultadoViagem : null;
  const maxIdx = Math.max(0, (resultadoViagem?.dias.length ?? 1) - 1);
  const requestedIdx = Number.isInteger(snapshot.diaAtivoIdx) ? Number(snapshot.diaAtivoIdx) : 0;
  const diaAtivoIdx = resultadoViagem ? Math.min(maxIdx, Math.max(0, requestedIdx)) : 0;
  return {
    pois,
    lugaresObrigatorios,
    resultadoViagem,
    diaAtivoIdx,
    resultadoAlgoritmo: resultadoViagem?.dias[diaAtivoIdx] ?? null,
  };
}
