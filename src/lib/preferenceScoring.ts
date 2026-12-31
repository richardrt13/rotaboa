export interface PreferenciaPoiLike {
  nome?: string;
  categoria: string;
  subtipo?: string;
  grupo?: 'atracao' | 'gastronomia';
  potencialJoia?: boolean;
}

interface TemaRegra {
  tema: string;
  queryRe: RegExp;
  match: (poi: PreferenciaPoiLike, text: string) => boolean;
  bonus: number;
}

const TEMA_REGRAS: TemaRegra[] = [
  {
    tema: 'museus_arte',
    queryRe: /\b(museu|museum|arte|art|galeria|gallery|cultura|exposic|quadro|pintura)/i,
    match: (_p, t) => /museu|museum|galeria|gallery|arte|art/.test(t),
    bonus: 6,
  },
  {
    tema: 'historia_arquitetura',
    queryRe: /\b(histor|arquitet|architect|patrimon|monument|castelo|castle|igreja|church|ruin|forte|fort)/i,
    match: (_p, t) => /patrimon|monument|castel|fort|ruin|histor|memorial|igreja|church/.test(t),
    bonus: 6,
  },
  {
    tema: 'natureza_praia',
    queryRe: /\b(praia|beach|parque|park|naturez|nature|trilha|hike|verde|jardim|garden|lago)/i,
    match: (_p, t) => /praia|beach|parque|park|jardim|zoo|aquar|ilha/.test(t),
    bonus: 6,
  },
  {
    tema: 'mirantes',
    queryRe: /\b(mirante|viewpoint|vista|panoram|por do sol|sunset)/i,
    match: (_p, t) => /mirante|viewpoint/.test(t),
    bonus: 6,
  },
  {
    tema: 'cafes_padarias',
    queryRe: /\b(cafe|coffee|padaria|bakery|doce|confeitar|sorvet|ice cream|brunch)/i,
    match: (_p, t) => /cafe|padaria|bakery|sorvet|ice_cream/.test(t),
    bonus: 6,
  },
  {
    tema: 'gastronomia',
    queryRe: /\b(gastron|comida|food|restaur|jantar|almoc|culinar|tipic)/i,
    match: (p) => p.grupo === 'gastronomia',
    bonus: 5,
  },
  {
    tema: 'vida_noturna',
    queryRe: /\b(bar|pub|noite|night|drink|cervej|boteco|musica)/i,
    match: (_p, t) => /\bbar\b|\bpub\b|cervej|boteco/.test(t),
    bonus: 6,
  },
  {
    tema: 'mercados_compras',
    queryRe: /\b(mercad|market|feira|compra|shop|artesan)/i,
    match: (_p, t) => /mercad|market/.test(t),
    bonus: 5,
  },
  {
    tema: 'joias_locais',
    queryRe: /\b(joia|escondid|hidden|autentic|local|alternativ|menos obvio)/i,
    match: (p) => Boolean(p.potencialJoia),
    bonus: 5,
  },
];

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function extrairTemasPreferencia(preferencia: string | undefined): string[] {
  if (!preferencia?.trim()) return [];
  const norm = normalizeText(preferencia);
  return TEMA_REGRAS.filter((r) => r.queryRe.test(norm)).map((r) => r.tema);
}

export function calcularBonusPreferencia(
  poi: PreferenciaPoiLike,
  preferencia: string | undefined,
): number {
  if (!preferencia?.trim()) return 0;
  const prefNorm = normalizeText(preferencia);
  const poiNorm = normalizeText(`${poi.nome ?? ''} ${poi.categoria} ${poi.subtipo ?? ''}`);

  let bonus = 0;
  for (const regra of TEMA_REGRAS) {
    if (regra.queryRe.test(prefNorm) && regra.match(poi, poiNorm)) {
      bonus += regra.bonus;
    }
  }
  return Math.min(8, bonus);
}
