export interface MergeablePoi {
  endereco: string;
  abre?: string;
  fecha?: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
}

export type EvalHoursRefFn = (
  raw: string | undefined,
  pais?: string,
  estado?: string,
  dateISO?: string,
) => { abre?: string; fecha?: string };

export function normalizeCountryCode(raw: string | undefined): string | undefined {
  const code = raw?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) ? code : undefined;
}

export function buildOsmAddress(tags: Record<string, string>): string {
  const street = tags['addr:street'];
  const number = tags['addr:housenumber'];
  const suburb = tags['addr:suburb'] || tags['addr:neighbourhood'];
  if (street && number) return `${street}, ${number}`;
  if (street) return street;
  if (suburb) return suburb;
  return '';
}

export function mergeOverpassTagsIntoIcon(
  icon: MergeablePoi,
  tags: Record<string, string>,
  evalRef: EvalHoursRefFn,
  fallbackPais?: string,
  fallbackEstado?: string,
  dateISO?: string,
): void {
  const tagPais = normalizeCountryCode(tags['addr:country']);
  const tagEstado = tags['addr:state']?.trim() || undefined;
  if (!icon.pais && (tagPais || fallbackPais)) {
    icon.pais = tagPais ?? fallbackPais;
  }
  if (!icon.estado && (tagEstado || fallbackEstado)) {
    icon.estado = tagEstado ?? fallbackEstado;
  }
  if (!icon.endereco) {
    const addr = buildOsmAddress(tags);
    if (addr) icon.endereco = addr;
  }
  const ohRaw = tags.opening_hours?.trim();
  if (!icon.openingHoursRaw && ohRaw) {
    icon.openingHoursRaw = ohRaw;
    const { abre, fecha } = evalRef(ohRaw, icon.pais, icon.estado, dateISO);
    if (abre) icon.abre = abre;
    if (fecha) icon.fecha = fecha;
  }
}
