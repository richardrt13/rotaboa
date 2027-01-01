import { ipRateLimit, clientIp, validateBodySize } from './_lib/ipRateLimit.js';

interface VercelLikeReq {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeRes {
  status: (code: number) => VercelLikeRes;
  json: (body: unknown) => unknown;
}

interface CuriositiesBody {
  cidade?: string;
  dias?: number;
}

interface CuriosityItem {
  titulo: string;
  texto: string;
}

const FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    curiosidades: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          titulo: { type: 'STRING' },
          texto: { type: 'STRING' },
        },
        required: ['titulo', 'texto'],
      },
    },
  },
  required: ['curiosidades'],
};

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  const ip = clientIp(req);
  const limit = ipRateLimit(ip, { scope: 'curiosities', maxRequests: 30 });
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

  const body = (req.body ?? {}) as CuriositiesBody;
  const cidade = String(body.cidade ?? '').trim();
  if (!cidade) {
    return res.status(400).json({ error: 'Cidade é obrigatória' });
  }

  const sizeCheck = validateBodySize(body, 10 * 1024);
  if (!sizeCheck.ok) {
    return res.status(400).json({ error: sizeCheck.error });
  }

  const prompt = `Escreva exatamente 5 curiosidades fascinantes, verdadeiras e pouco óbvias sobre ${cidade} (arquitetura, história, cultura, gastronomia local ou geografia urbana).
Regras:
- Português do Brasil, tom elegante e direto.
- "titulo": 3 a 5 palavras (sem ponto final, sem emojis).
- "texto": 1 frase curta e envolvente (máximo 155 caracteres).
- Evite as palavras "quiet", "real", "truly", "genuinely", "seamless". Não use "·".`;

  let lastError = 'Falha ao buscar curiosidades';

  for (const model of FAST_MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.65,
            responseMimeType: 'application/json',
            responseSchema: SCHEMA,
          },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!response.ok) {
        lastError = `${model} HTTP ${response.status}`;
        continue;
      }

      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const rawText = [...parts].reverse().find((p) => !p.thought && typeof p.text === 'string')?.text;
      if (!rawText) continue;

      const parsed = JSON.parse(rawText) as { curiosidades?: CuriosityItem[] };
      const curiosidades = (parsed.curiosidades ?? [])
        .filter((c) => c?.titulo && c?.texto)
        .slice(0, 5)
        .map((c) => ({
          titulo: String(c.titulo).trim().slice(0, 64),
          texto: String(c.texto).trim().slice(0, 200),
        }));

      if (curiosidades.length > 0) {
        return res.status(200).json({ modelo: model, curiosidades });
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err.message : lastError;
    }
  }

  return res.status(502).json({ error: lastError });
}
