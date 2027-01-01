import { useEffect, useState } from 'react';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import type { CuriosidadeCidade } from '@/types';

interface CuriositiesCardProps {
  cidade: string;
  etapaTexto: string;
  segundos: number;
  curiosidades: CuriosidadeCidade[];
  carregandoCuriosidades: boolean;
}

function formatarCronometro(seg: number): string {
  const m = Math.floor(seg / 60);
  const s = seg % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const CURIOSITY_INTERVAL_MS = 10500;

export function CuriositiesCard({
  cidade,
  etapaTexto,
  segundos,
  curiosidades,
  carregandoCuriosidades,
}: CuriositiesCardProps) {
  const [indice, setIndice] = useState(0);
  const [pausado, setPausado] = useState(false);

  useEffect(() => {
    setIndice(0);
  }, [curiosidades.length]);

  useEffect(() => {
    if (curiosidades.length <= 1 || pausado) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const timer = window.setTimeout(() => {
      setIndice((prev) => (prev + 1) % curiosidades.length);
    }, CURIOSITY_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [indice, curiosidades.length, pausado]);

  const atual = curiosidades[indice];

  return (
    <div
      data-rb-ui="true"
      className="pointer-events-none fixed top-5 left-1/2 z-40 w-[calc(100%-32px)] max-w-[460px] -translate-x-1/2"
    >
      <GlassCard
        surface="frosted"
        tintAmount={0.28}
        onMouseEnter={() => setPausado(true)}
        onMouseLeave={() => setPausado(false)}
        className="rb-panel-surface rb-glass-sheen pointer-events-auto w-full rounded-[26px] px-5 py-4 text-zinc-900 bg-white/55"
      >
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[16px] font-medium tracking-tight text-zinc-900 truncate">
              {cidade || 'Seu próximo destino'}
            </h2>
            <p className="text-[11px] text-zinc-700 mt-0.5">{etapaTexto}</p>
          </div>
          <span className="font-mono text-[11px] text-zinc-600 shrink-0">
            {formatarCronometro(segundos)}
          </span>
        </div>

        <div className="my-3 rb-liquid-progress" aria-hidden />

        <div className="min-h-[60px] flex flex-col justify-center">
          {atual ? (
            <div key={`${indice}-${atual.titulo}`} className="rb-curiosity-in space-y-1">
              <h3 className="text-[13px] font-medium text-zinc-900 leading-snug">
                {atual.titulo}
              </h3>
              <p className="text-[12px] leading-relaxed text-zinc-800">{atual.texto}</p>
            </div>
          ) : carregandoCuriosidades ? (
            <div className="space-y-1.5">
              <div className="h-3 w-2/5 rounded-full bg-zinc-900/12" />
              <div className="h-2.5 w-full rounded-full bg-zinc-900/8" />
            </div>
          ) : (
            <p className="text-[12px] leading-relaxed text-zinc-700">
              Separando as atrações principais e organizando cada dia com calma.
            </p>
          )}
        </div>

        {curiosidades.length > 1 && (
          <div className="mt-3 pt-2.5 border-t border-zinc-900/10 flex items-center justify-between gap-3">
            <div
              className="flex items-center gap-1.5 flex-1"
              role="tablist"
              aria-label="Curiosidades da cidade"
            >
              {curiosidades.map((item, i) => (
                <button
                  key={item.titulo}
                  type="button"
                  role="tab"
                  aria-selected={i === indice}
                  aria-label={`Ver curiosidade ${i + 1}`}
                  onClick={() => setIndice(i)}
                  className={`h-1 flex-1 rounded-full transition-colors cursor-pointer ${
                    i === indice ? 'bg-zinc-900' : 'bg-zinc-900/20 hover:bg-zinc-900/40'
                  }`}
                />
              ))}
            </div>
            <span className="font-mono text-[10px] text-zinc-600 shrink-0">
              {indice + 1}/{curiosidades.length}
            </span>
          </div>
        )}
      </GlassCard>
    </div>
  );
}
