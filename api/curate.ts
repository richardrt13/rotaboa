import { ipRateLimit, clientIp, validateBodySize } from './lib/ipRateLimit.js';

interface VercelLikeReq {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeRes {
  status: (code: number) => VercelLikeRes;
  json: (body: unknown) => unknown;
}

import { evalOpeningHoursForDay } from '../src/lib/openingHours.js';
import { buildGeminiHeliumRequest } from '../src/lib/geminiHeliumRequest.js';

interface CandidatePOI {
  id: string;
  nome: string;
  categoria: string;
  subtipo: string;
  grupo: 'atracao' | 'gastronomia';
  lat: number;
  lng: number;
  tempoVisitaMin: number;
  abre?: string;
  fecha?: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  destaque?: number;
  potencialJoia?: boolean;
  iconePrincipal?: boolean;
}

interface DiaPlanejado {
  numero: number;
  data: string;
  rotulo: string;
  tipoDia: 'unico' | 'chegada' | 'cheio' | 'partida';
  horaInicio: string;
  horaFim: string;
  orcamentoMin: number;
}

interface CurateBody {
  cidade?: string;
  origem?: { lat: number; lng: number; nome: string };
  dias: DiaPlanejado[];
  totalDiasViagem?: number;
  idsEvitar?: string[];
  retornaOrigem?: boolean;
  preferencia?: string;
  pois: CandidatePOI[];
}

interface CuratedStop {
  poiId: string;
  tempoVisitaMin: number;
  papel: string;
  motivo: string;
  isHiddenGem?: boolean;
  refeicao: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
}

interface CuratedDay {
  numero: number;
  titulo: string;
  resumo: string;
  paradas: CuratedStop[];
}

interface CuratedTripResponse {
  tituloViagem: string;
  resumoViagem: string;
  dias: CuratedDay[];
}

const MODEL_CHAIN: Array<{ name: string; timeoutMs: number }> = [
  { name: 'gemini-helium', timeoutMs: 80000 },
  { name: 'gemini-3.5-flash-lite', timeoutMs: 30000 },
  { name: 'gemini-3.1-flash-lite', timeoutMs: 30000 },
];

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    tituloViagem: { type: 'STRING' },
    resumoViagem: { type: 'STRING' },
    dias: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          numero: { type: 'INTEGER' },
          titulo: { type: 'STRING' },
          resumo: { type: 'STRING' },
          paradas: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                poiId: { type: 'STRING' },
                tempoVisitaMin: { type: 'INTEGER' },
                papel: { type: 'STRING' },
                motivo: { type: 'STRING' },
                isHiddenGem: { type: 'BOOLEAN' },
                refeicao: { type: 'STRING', enum: ['almoco', 'jantar', 'cafe', 'nenhuma'] },
              },
              required: ['poiId', 'tempoVisitaMin', 'papel', 'motivo', 'isHiddenGem', 'refeicao'],
            },
          },
        },
        required: ['numero', 'titulo', 'resumo', 'paradas'],
      },
    },
  },
  required: ['tituloViagem', 'resumoViagem', 'dias'],
};

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  const ip = clientIp(req);
  const limit = ipRateLimit(ip);
  if (!limit.allowed) {
    return res.status(429).json({
      error: 'Muitas requisições. Tente novamente mais tarde.',
      resetInSec: limit.resetInSec,
    });
  }

  const key = process.env.GEMINI_API_KEY || process.env.VITE_GOOGLE_GEMINI;
  if (!key) {
    return res.status(500).json({ error: 'Chave GEMINI_API_KEY não configurada' });
  }

  const body = (req.body ?? {}) as CurateBody;
  if (!Array.isArray(body.pois) || body.pois.length === 0) {
    return res.status(400).json({ error: 'Lista de pontos vazia' });
  }
  if (!Array.isArray(body.dias) || body.dias.length === 0) {
    return res.status(400).json({ error: 'Lista de dias vazia' });
  }

  const sizeCheck = validateBodySize(body, 200 * 1024);
  if (!sizeCheck.ok) {
    return res.status(400).json({ error: sizeCheck.error });
  }

  const validIds = new Set(body.pois.map((p) => p.id));
  const totalDias = body.totalDiasViagem ?? body.dias.length;
  const evitarSet = new Set(body.idsEvitar ?? []);

  // Avalia abertura/fechamento por dia do roteiro usando opening_hours do OSM.
  const horariosPorDia = new Map<string, Array<{ intervalos: Array<{ abre: string; fecha: string }>; estado: string; feriado: boolean } | null>>();
  for (const dia of body.dias) {
    const lista: Array<{ intervalos: Array<{ abre: string; fecha: string }>; estado: string; feriado: boolean } | null> = [];
    for (const p of body.pois.slice(0, 80)) {
      const avaliado =
        p.openingHoursRaw
          ? evalOpeningHoursForDay(p.openingHoursRaw, dia.data, p.pais ?? 'BR', p.estado ?? '')
          : null;
      lista.push(avaliado);
    }
    horariosPorDia.set(dia.data, lista);
  }

  const primeiroDia = body.dias[0]?.data ?? '';
  const horariosPrimeiroDia = horariosPorDia.get(primeiroDia) ?? [];

  const compactPois = body.pois.slice(0, 80).map((p, idx) => {
      const h = horariosPrimeiroDia[idx];
      const intervalo = h?.estado === 'aberto' ? h.intervalos[0] : undefined;
      const horarioDesconhecido = !p.openingHoursRaw || h?.estado === 'desconhecido';
    return {
      id: p.id,
      nome: p.nome,
      categoria: p.categoria,
      grupo: p.grupo,
      subtipo: p.subtipo,
      lat: Number(p.lat.toFixed(5)),
      lng: Number(p.lng.toFixed(5)),
      visitaSugeridaMin: p.tempoVisitaMin,
      abre: intervalo?.abre ?? (horarioDesconhecido ? p.abre ?? null : null),
      fecha: intervalo?.fecha ?? (horarioDesconhecido ? p.fecha ?? null : null),
      fechadoNoDia: h?.estado === 'fechado',
      conferirHorarioFeriado: Boolean(h?.feriado),
      openingHoursRaw: p.openingHoursRaw ?? null,
      relevancia: p.destaque ?? 0,
      ...(p.iconePrincipal ? { iconePrincipal: true } : {}),
      potencialJoia: Boolean(p.potencialJoia),
      ...(evitarSet.has(p.id) ? { jaUsadoEmDiaAnterior: true } : {}),
    };
  });

  const sistema = `
Você é um curador local sênior do RotaBoa criando roteiros DIA A DIA coerentes, memoráveis e humanos.

Objetivo principal:
- Garanta que o visitante conheça TODOS os grandes ícones marcados com "iconePrincipal": true nos primeiros dias da estadia (não limite o roteiro ao entorno caminhável — o viajante decide como se deslocar pela cidade, seja metrô, balsa, carro ou caminhada).
- Em viagens de 3 dias ou mais (${totalDias >= 3 ? 'ESTADIA LONGA — após cobrir os ícones principais, inclua joias menos óbvias/hidden gems marcando isHiddenGem=true' : 'estadia curta — foque nos ícones essenciais e marque isHiddenGem=false'}), mescle também descobertas locais menos óbvias ("potencialJoia": true) para enriquecer a experiência.

Regras obrigatórias:
1. Priorize diversidade máxima: ${totalDias <= 7 ? 'NUNCA repita um mesmo poiId em dias diferentes.' : 'evite repetir poiIds já marcados com "jaUsadoEmDiaAnterior": true sempre que houver candidatos inéditos suficientes; só revisite parques ou grandes polos se os inéditos se esgotarem.'}
2. Respeite estritamente a janela de cada dia (horaInicio, horaFim, orcamentoMin):
   - Em dias de "chegada", considere o horário de entrada na cidade e comece com ritmo mais leve e acolhedor.
   - Em dias de "partida", garanta um programa curto e próximo que termine com folga antes do horário de saída.
   - Em dias "cheio", distribua o passeio com fôlego entre manhã, almoço, tarde e fim de tarde/noite.
   - Aproveite entre 68% e 92% do orcamentoMin de cada dia (considerando deslocamentos urbanos médios${body.retornaOrigem !== false ? ' e retorno à base' : ''}).
3. Bom senso gastronômico em CADA dia:
   - Janela <= 2h30: no máximo 1 parada leve (café/padaria/sorveteria) ou 1 refeição se coincidir com almoço/jantar.
   - Janela 3h–5h: no máximo 1 refeição principal e, opcionalmente, 1 pausa rápida de café/bar.
   - Janela 6h+: no máximo 2 refeições principais (almoço e jantar) e 1 pausa leve de café/sobremesa/bar.
   - Nunca marque almoço às 09:00 nem bar noturno de manhã. Respeite "abre" e "fecha" quando informados.
   - Em cada parada, informe "refeicao" como "almoco", "jantar", "cafe" ou "nenhuma". Use "nenhuma" para atrações; marque restaurantes, cafés, bares, padarias e sorveterias conforme o papel de refeição, inclusive bares.
   - O código calcula horário e rótulo final da refeição; não determine isso pelo campo "papel".
   - Se "conferirHorarioFeriado" for true, inclua "confira o horário no feriado" no motivo.
4. Agrupe geograficamente as paradas de cada dia (um bairro/eixo por dia ou bloco) para evitar zigue-zague.
5. Descarte qualquer local administrativo, comercial sem graça ou rede genérica.
6. Use EXCLUSIVAMENTE poiIds da lista fornecida. Retorne TODOS os dias solicitados com o mesmo "numero".
7. Idioma: português do Brasil, tom natural e direto. Nunca use as palavras "quiet", "real", "truly", "genuinely", "seamless". Não use "·".
   - "tituloViagem": 3 a 6 palavras.
   - "resumoViagem": 1 frase curta sobre a narrativa da estadia.
   - "titulo" do dia: 3 a 5 palavras (sem numeração).
   - "resumo" do dia: 1 frase curta explicando o ritmo e foco do dia.
   - "papel": rótulo curto (ex: "Abertura", "Ícone", "Almoço", "Pausa para café", "Joia escondida", "Fim de tarde", "Jantar", "Despedida").
   - "motivo": 1 frase objetiva explicando por que faz sentido neste dia e horário.
`.trim();

  const promptUsuario = JSON.stringify({
    cidade: body.cidade || 'Não especificada',
    baseDeHospedagemOuPartida: body.origem
      ? {
          nome: body.origem.nome,
          lat: Number(body.origem.lat.toFixed(5)),
          lng: Number(body.origem.lng.toFixed(5)),
        }
      : null,
    retornarAoPontoDePartida: body.retornaOrigem !== false,
    preferenciasDoUsuario:
      body.preferencia?.trim() || 'Atrações icônicas da cidade mescladas com gastronomia local e ritmo equilibrado',
    diasDaViagem: body.dias,
    candidatosReais: compactPois,
  });

  let lastError = 'Falha ao consultar Gemini';

  for (const candidate of MODEL_CHAIN) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), candidate.timeoutMs);

    try {
      const isHelium = candidate.name === 'gemini-helium';
      const apiUrl = isHelium
        ? 'https://generativelanguage.googleapis.com/v1beta/interactions'
        : `https://generativelanguage.googleapis.com/v1beta/models/${candidate.name}:generateContent?key=${encodeURIComponent(key)}`;
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: isHelium
          ? { 'Content-Type': 'application/json', 'x-goog-api-key': key }
          : { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isHelium
            ? buildGeminiHeliumRequest(sistema, promptUsuario, RESPONSE_SCHEMA)
            : {
                systemInstruction: { parts: [{ text: sistema }] },
                contents: [{ role: 'user', parts: [{ text: promptUsuario }] }],
                generationConfig: {
                  temperature: 0.45,
                  responseMimeType: 'application/json',
                  responseSchema: RESPONSE_SCHEMA,
                },
              },
        ),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text();
        console.error(`[curate] ${candidate.name} retornou HTTP ${response.status}: ${errorBody}`);
        lastError = `${candidate.name} retornou HTTP ${response.status}`;
        clearTimeout(timer);
        continue;
      }

      const data = (await response.json()) as {
        output_text?: string;
        steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      clearTimeout(timer);

      const interactionOutput = data.steps
        ?.filter((step) => step.type === 'model_output')
        .flatMap((step) => step.content ?? [])
        .find((part) => part.type === 'text' && typeof part.text === 'string')?.text;
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const rawText =
        data.output_text ??
        interactionOutput ??
        [...parts].reverse().find((p) => !p.thought && typeof p.text === 'string')?.text;
      if (!rawText) {
        lastError = `Resposta vazia de ${candidate.name}`;
        continue;
      }

      const parsed = JSON.parse(rawText) as CuratedTripResponse;
      const usedGlobal = new Set<string>(body.idsEvitar ?? []);
      const cleanedDays: CuratedDay[] = [];

      for (const reqDay of body.dias) {
        const aiDay = (parsed.dias ?? []).find((d) => d.numero === reqDay.numero);
        const stops: CuratedStop[] = [];
        const usedInDay = new Set<string>();
        for (const s of aiDay?.paradas ?? []) {
          if (!validIds.has(s.poiId) || usedInDay.has(s.poiId)) continue;
          if (totalDias <= 7 && usedGlobal.has(s.poiId)) continue;
          usedInDay.add(s.poiId);
          usedGlobal.add(s.poiId);
          stops.push({
            poiId: s.poiId,
            tempoVisitaMin: Math.min(120, Math.max(15, Math.round(s.tempoVisitaMin || 40))),
            papel: String(s.papel || 'Parada').trim().slice(0, 28),
            motivo: String(s.motivo || '').trim().slice(0, 180),
            isHiddenGem: Boolean(s.isHiddenGem),
            refeicao: ['almoco', 'jantar', 'cafe'].includes(s.refeicao) ? s.refeicao : 'nenhuma',
          });
        }
        cleanedDays.push({
          numero: reqDay.numero,
          titulo: String(aiDay?.titulo || `Dia ${reqDay.numero} pela cidade`).trim().slice(0, 64),
          resumo: String(aiDay?.resumo || '').trim().slice(0, 220),
          paradas: stops,
        });
      }

      const totalParadas = cleanedDays.reduce((acc, d) => acc + d.paradas.length, 0);
      if (totalParadas === 0) {
        lastError = `${candidate.name} não retornou paradas válidas da lista`;
        continue;
      }

      return res.status(200).json({
        modelo: candidate.name,
        tituloViagem: String(parsed.tituloViagem || 'Viagem planejada pela cidade').trim().slice(0, 72),
        resumoViagem: String(parsed.resumoViagem || '').trim().slice(0, 260),
        dias: cleanedDays,
      });
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err.message : `Falha em ${candidate.name}`;
      console.error(`[curate] ${candidate.name} falhou: ${lastError}`);
    }
  }

  return res.status(502).json({ error: lastError });
}
