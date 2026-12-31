import { useEffect, useId, useRef, useState } from 'react';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { termosConferem } from '@/lib/searchTerms';
import type { SugestaoLugar } from '@/types';

type SugestaoLista = Omit<SugestaoLugar, 'coordenadas'> & {
  coordenadas?: [number, number];
};

interface LocationFieldProps {
  label: string;
  value: string;
  placeholder: string;
  types: string;
  /** Cidade segue no Geocoding v5. Hospedagem usa Search Box (suggest + retrieve). */
  fonte?: 'geocoding' | 'searchbox';
  proximity?: { lat: number; lng: number } | null;
  onSelect: (sugestao: SugestaoLugar) => void;
  onClear?: () => void;
  startIcon?: React.ReactNode;
  trailing?: React.ReactNode;
}

export function LocationField({
  label,
  value,
  placeholder,
  types,
  fonte = 'geocoding',
  proximity,
  onSelect,
  onClear,
  startIcon,
  trailing,
}: LocationFieldProps) {
  const fieldId = useId();
  const [query, setQuery] = useState(value);
  const [sugestoes, setSugestoes] = useState<SugestaoLista[]>([]);
  const [aberta, setAberta] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const [indiceAtivo, setIndiceAtivo] = useState(-1);

  const userTypedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef(crypto.randomUUID());

  const proximityKey = proximity ? `${proximity.lng},${proximity.lat}` : '';

  // Sincroniza quando o valor externo muda (ex: preenchimento via GPS, seleção ou persistência)
  useEffect(() => {
    userTypedRef.current = false;
    setQuery(value);
    setSugestoes([]);
    setAberta(false);
    setErroBusca(null);
  }, [value]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setAberta(false);
        userTypedRef.current = false;
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!userTypedRef.current) {
      return;
    }

    const texto = query.trim();
    if (texto.length < 2) {
      setSugestoes([]);
      setAberta(false);
      setErroBusca(null);
      setBuscando(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (!userTypedRef.current) return;
      setBuscando(true);
      setErroBusca(null);
      try {
        const params = new URLSearchParams({ q: texto });
        if (fonte === 'searchbox') {
          params.set('engine', 'searchbox');
          params.set('types', types);
        } else {
          params.set('types', types);
        }
        if (proximityKey) {
          params.set('proximity', proximityKey);
        }
        const resp = await fetch(`/api/places?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!resp.ok) {
          let errMsg = 'Falha ao buscar sugestões.';
          try {
            const errBody = (await resp.json()) as { error?: string };
            if (errBody?.error) errMsg = errBody.error;
          } catch {
            // mantem mensagem padrao
          }
          throw new Error(errMsg);
        }
        const dados = (await resp.json()) as { sugestoes?: SugestaoLista[] };
        if (!userTypedRef.current || texto !== query.trim()) return;
        const lista = (dados.sugestoes ?? []).filter((s) =>
          termosConferem(texto, `${s.titulo} ${s.nome} ${s.contexto}`),
        );
        setSugestoes(lista);
        setIndiceAtivo(lista.length > 0 ? 0 : -1);
        setAberta(true);
      } catch (err) {
        console.error('[LocationField] erro ao buscar sugestões:', err);
        if ((err as Error).name !== 'AbortError' && userTypedRef.current) {
          const msg = err instanceof Error ? err.message : 'Erro desconhecido';
          setErroBusca(`Erro ao buscar sugestões: ${msg}`);
          setSugestoes([]);
          setAberta(true);
        }
      } finally {
        setBuscando(false);
      }
    }, 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, types, fonte, proximityKey]);

  const confirmarSugestao = async (sugestao: SugestaoLista) => {
    userTypedRef.current = false;
    setAberta(false);
    setErroBusca(null);

    if (fonte === 'searchbox' && !sugestao.coordenadas) {
      setBuscando(true);
      try {
        const params = new URLSearchParams({
          retrieve: sugestao.id,
          session_token: sessionRef.current,
          q: query.trim(),
        });
        const resp = await fetch(`/api/places?${params.toString()}`);
        const dados = (await resp.json()) as { sugestao?: SugestaoLugar; error?: string };
        const escolhida = dados.sugestao;
        const texto = escolhida ? `${escolhida.titulo} ${escolhida.nome} ${escolhida.contexto}` : '';
        if (!resp.ok || !escolhida || !termosConferem(query.trim(), texto)) {
          setErroBusca(dados.error || 'Não foi possível confirmar esse lugar.');
          setAberta(true);
          return;
        }
        sessionRef.current = crypto.randomUUID();
        setQuery(escolhida.nome);
        setSugestoes([]);
        onSelect(escolhida);
      } catch (err) {
        console.error('[LocationField] erro ao confirmar sugestão:', err);
        setErroBusca('Não foi possível confirmar esse lugar.');
        setAberta(true);
      } finally {
        setBuscando(false);
      }
      return;
    }

    if (!sugestao.coordenadas) return;
    setQuery(sugestao.nome);
    setSugestoes([]);
    onSelect({ ...sugestao, coordenadas: sugestao.coordenadas });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!aberta || sugestoes.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndiceAtivo((prev) => (prev + 1) % sugestoes.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndiceAtivo((prev) => (prev - 1 + sugestoes.length) % sugestoes.length);
    } else if (e.key === 'Enter' && indiceAtivo >= 0) {
      e.preventDefault();
      confirmarSugestao(sugestoes[indiceAtivo]);
    } else if (e.key === 'Escape') {
      setAberta(false);
    }
  };

  return (
    <div ref={containerRef} className="relative space-y-1 min-w-0" onKeyDown={handleKeyDown}>
      <label htmlFor={fieldId} className="block text-xs font-medium text-zinc-700">
        {label}
      </label>
      <div className="flex items-center gap-2 min-w-0">
        <GlassInput
          id={fieldId}
          size="md"
          value={query}
          onValueChange={(next) => {
            const val = next ?? '';
            userTypedRef.current = true;
            setQuery(val);
            if (!val) {
              userTypedRef.current = false;
              setSugestoes([]);
              setAberta(false);
              onClear?.();
            }
          }}
          onFocus={() => {
            if (userTypedRef.current && sugestoes.length > 0) setAberta(true);
          }}
          placeholder={placeholder}
          start={startIcon}
          clearable
          clearLabel="Limpar"
          autoComplete="off"
          className="flex-1 w-full min-w-0"
        />
        {trailing}
      </div>

      {aberta && (buscando || erroBusca || sugestoes.length > 0 || query.trim().length >= 2) && (
        <div
          role="listbox"
          className="relative z-50 mt-1 max-h-40 overflow-y-auto rb-no-scrollbar rounded-2xl bg-white/95 backdrop-blur-xl shadow-md ring-1 ring-black/8"
        >
          {buscando && (
            <div className="px-3.5 py-2.5 text-xs text-zinc-500">Buscando sugestões…</div>
          )}
          {!buscando && erroBusca && (
            <div className="px-3.5 py-2.5 text-xs text-zinc-700">{erroBusca}</div>
          )}
          {!buscando && !erroBusca && sugestoes.length === 0 && (
            <div className="px-3.5 py-2.5 text-xs text-zinc-500">
              Nenhum lugar encontrado para esta busca.
            </div>
          )}
          {!buscando &&
            !erroBusca &&
            sugestoes.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={idx === indiceAtivo}
                onMouseDown={(e) => {
                  e.preventDefault();
                  confirmarSugestao(s);
                }}
                onMouseEnter={() => setIndiceAtivo(idx)}
                className={`w-full text-left px-3.5 py-2.5 transition-colors border-b border-zinc-100 last:border-b-0 ${
                  idx === indiceAtivo ? 'bg-zinc-100' : 'hover:bg-zinc-50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-zinc-900 truncate">{s.titulo}</span>
                  <span className="text-[11px] text-zinc-500 shrink-0">{s.tipo}</span>
                </div>
                {s.contexto && (
                  <div className="text-xs text-zinc-500 truncate mt-0.5">{s.contexto}</div>
                )}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
