# RotaBoa

Planejador de roteiros turísticos dia a dia com curadoria por IA, mapa interativo e componentes em Liquid Glass.

## Funcionalidades

- Busca de cidade e hospedagem/ponto de partida (autocomplete via Mapbox Geocoding + localização atual)
- Planejamento multi-dia baseado em **data e hora de chegada e partida** (sem limite fixo de dias, com lotes automáticos)
- Pool híbrido de pontos reais: **ícones principais** (Gemini + Nominatim OpenStreetMap) + **gastronomia e joias locais** (Overpass API)
- Curadoria inteligente por IA (`gemini-helium` com fallback rápido para `gemini-3.5-flash-lite` e `gemini-3.1-flash-lite`) respeitando horários, ritmo humano de refeições e joias escondidas em viagens mais longas
- Curiosidades da cidade exibidas em paralelo em card Liquid Glass durante a geração
- Mapa Mapbox GL JS com trechos individuais, setas direcionais, retorno tracejado e destaque interativo por parada

## Stack

- React 19 + TypeScript + Vite + Tailwind CSS v4
- Liquid Glass (`src/components/liquid-glass/`)
- Mapbox GL JS + Directions API
- Overpass API + Nominatim (OpenStreetMap)
- Google Gemini API (via funções serverless em `/api/`)
- Zustand + TanStack Query

## Desenvolvimento local

1. Instale dependências:
   ```bash
   npm install
   ```

2. Configure variáveis de ambiente:
   ```bash
   cp .env.example .env.local
   ```
   Preencha `VITE_MAPBOX_ACCESS_TOKEN` e `VITE_GOOGLE_GEMINI`.

3. Rode o projeto (o `vite.config.ts` expõe `/api/*` localmente):
   ```bash
   npm run dev
   ```

## Deploy na Vercel

Configure as variáveis de ambiente no painel da Vercel:
- `VITE_MAPBOX_ACCESS_TOKEN`
- `VITE_GOOGLE_GEMINI`
- `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` *(opcionais por enquanto)*

As rotas serverless em `/api/` (`places`, `geocode`, `pois`, `curate`, `curiosities`, `route`) sobem automaticamente junto com o build Vite definido em `vercel.json`.
