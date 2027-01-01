export interface ClusterablePoi {
  id: string;
  lat: number;
  lng: number;
  endereco?: string;
  iconePrincipal?: boolean;
}

export interface RegiaoCluster {
  id: string;
  nome: string;
  total: number;
  icones: number;
  centro: { lat: number; lng: number };
}

function distKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function extrairBairro(endereco: string | undefined): string | null {
  if (!endereco?.trim()) return null;
  const partes = endereco
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length >= 3 && !/^\d+[a-z]?$/i.test(p));
  if (partes.length === 0) return null;
  // Em endereços "Rua X, Bairro", o bairro costuma estar na última parte útil.
  const candidato = partes[partes.length - 1];
  if (/^(brasil|brazil|regiao|region|estado|state)/i.test(candidato)) return null;
  return candidato;
}

function nomeDaRegiao(membros: ClusterablePoi[], idx: number): string {
  const contagem = new Map<string, number>();
  for (const m of membros) {
    const bairro = extrairBairro(m.endereco);
    if (!bairro) continue;
    contagem.set(bairro, (contagem.get(bairro) ?? 0) + 1);
  }
  const maisFrequente = Array.from(contagem.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  return maisFrequente ?? `Região ${idx + 1}`;
}

function clusterWithRadius<P extends ClusterablePoi>(
  pois: P[],
  raioKm: number,
): Array<{ centro: { lat: number; lng: number }; membros: P[] }> {
  const ordenados = [...pois].sort(
    (a, b) => Number(Boolean(b.iconePrincipal)) - Number(Boolean(a.iconePrincipal)),
  );
  const clusters: Array<{
    centro: { lat: number; lng: number };
    membros: P[];
  }> = [];

  for (const poi of ordenados) {
    let bestCluster: (typeof clusters)[number] | null = null;
    let bestDist = Infinity;
    for (const c of clusters) {
      const d = distKm(poi, c.centro);
      if (d <= raioKm && d < bestDist) {
        bestDist = d;
        bestCluster = c;
      }
    }
    if (bestCluster) {
      bestCluster.membros.push(poi);
      const n = bestCluster.membros.length;
      bestCluster.centro = {
        lat: bestCluster.membros.reduce((s, p) => s + p.lat, 0) / n,
        lng: bestCluster.membros.reduce((s, p) => s + p.lng, 0) / n,
      };
    } else {
      clusters.push({ centro: { lat: poi.lat, lng: poi.lng }, membros: [poi] });
    }
  }
  return clusters;
}

export function agruparPoisPorRegiao<P extends ClusterablePoi>(
  pois: P[],
  raioKm: number = 2.8,
): {
  regiaoPorPoiId: Map<string, { id: string; nome: string }>;
  regioes: RegiaoCluster[];
} {
  let clusters = clusterWithRadius(pois, raioKm);

  // Em metrópoles densas (ex.: Downtown Toronto), um único cluster de 2,8 km pode engolir
  // mais de 55% dos POIs. Subdividimos esse núcleo denso com raio menor para criar dias distintos.
  if (pois.length >= 24) {
    const refined: typeof clusters = [];
    for (const c of clusters) {
      if (c.membros.length > pois.length * 0.55 && c.membros.length >= 16) {
        refined.push(...clusterWithRadius(c.membros, Math.max(1.2, raioKm * 0.5)));
      } else {
        refined.push(c);
      }
    }
    clusters = refined;
  }

  clusters.sort((a, b) => b.membros.length - a.membros.length);

  const regiaoPorPoiId = new Map<string, { id: string; nome: string }>();
  const regioes: RegiaoCluster[] = clusters.map((c, idx) => {
    const id = `R${idx + 1}`;
    const nome = nomeDaRegiao(c.membros, idx);
    for (const m of c.membros) {
      regiaoPorPoiId.set(m.id, { id, nome });
    }
    return {
      id,
      nome,
      total: c.membros.length,
      icones: c.membros.filter((m) => m.iconePrincipal).length,
      centro: {
        lat: Number(c.centro.lat.toFixed(5)),
        lng: Number(c.centro.lng.toFixed(5)),
      },
    };
  });

  return { regiaoPorPoiId, regioes };
}
