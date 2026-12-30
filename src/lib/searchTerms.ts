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
