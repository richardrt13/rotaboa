export function normalizarTermos(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Cada termo digitado (2+ caracteres) precisa aparecer no texto do resultado. */
export function termosConferem(consulta: string, texto: string): boolean {
  const tokens = normalizarTermos(consulta)
    .split(' ')
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  const alvo = normalizarTermos(texto);
  return tokens.every((token) => alvo.includes(token));
}

/**
 * Mantém resultados exatos (incluindo número da porta quando disponível).
 * Se nenhum resultado tiver o número exato (comum no OSM/Pelias), aceita
 * correspondências que contenham todos os termos não numéricos da rua/local.
 */
export function filtrarSugestoesRelevantes<T extends { titulo: string; nome: string; contexto: string }>(
  consulta: string,
  sugestoes: T[],
): T[] {
  const textoDe = (s: T) => `${s.titulo} ${s.nome} ${s.contexto}`;
  const exatos = sugestoes.filter((s) => termosConferem(consulta, textoDe(s)));
  if (exatos.length > 0) return exatos;

  const tokens = normalizarTermos(consulta)
    .split(' ')
    .filter((t) => t.length >= 2);
  const temNumero = tokens.some((t) => /^\d+$/.test(t));
  const semNumeros = tokens.filter((t) => !/^\d+$/.test(t));
  if (!temNumero || semNumeros.length === 0) return [];

  return sugestoes.filter((s) => {
    const alvo = normalizarTermos(textoDe(s));
    return semNumeros.every((token) => alvo.includes(token));
  });
}
