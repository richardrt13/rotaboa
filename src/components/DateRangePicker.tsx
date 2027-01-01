import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  HALF_HOUR_OPTIONS,
  applyDateRangeClick,
  buildMonthGrid,
  countRangeDays,
  formatIsoShortPt,
  formatMonthTitlePt,
} from '@/lib/dateRangeHelpers';

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  minDateISO: string;
  onChangeRange: (start: string, end: string) => void;
  onChangeStartTime: (time: string) => void;
  onChangeEndTime: (time: string) => void;
}

const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function parseMonthAnchor(iso: string, fallbackIso: string): { year: number; month: number } {
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : fallbackIso;
  const [y, m] = ref.split('-').map(Number);
  if (Number.isFinite(y) && Number.isFinite(m)) {
    return { year: y, month: m - 1 };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function buildTimeOptions(current: string): string[] {
  if (!current || HALF_HOUR_OPTIONS.includes(current)) return [...HALF_HOUR_OPTIONS];
  return [...HALF_HOUR_OPTIONS, current].sort();
}

export function DateRangePicker({
  startDate,
  endDate,
  startTime,
  endTime,
  minDateISO,
  onChangeRange,
  onChangeStartTime,
  onChangeEndTime,
}: DateRangePickerProps) {
  const startTimeId = useId();
  const endTimeId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  const [aberto, setAberto] = useState(false);
  const [selectingEnd, setSelectingEnd] = useState(false);
  const [hoverIso, setHoverIso] = useState<string | null>(null);
  const [view, setView] = useState(() => parseMonthAnchor(startDate, minDateISO));

  useEffect(() => {
    if (!aberto) return;
    setView(parseMonthAnchor(startDate, minDateISO));
  }, [aberto, startDate, minDateISO]);

  useEffect(() => {
    if (!aberto) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setAberto(false);
        setSelectingEnd(false);
        setHoverIso(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAberto(false);
        setSelectingEnd(false);
        setHoverIso(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [aberto]);

  const minAnchor = useMemo(() => parseMonthAnchor(minDateISO, minDateISO), [minDateISO]);
  const canGoPrev =
    view.year > minAnchor.year || (view.year === minAnchor.year && view.month > minAnchor.month);

  const cells = useMemo(
    () => buildMonthGrid(view.year, view.month, minDateISO),
    [view.year, view.month, minDateISO],
  );

  const effectiveEnd = endDate || (selectingEnd && hoverIso && startDate && hoverIso >= startDate ? hoverIso : '');
  const totalDays = countRangeDays(startDate, endDate);

  const goMonth = (delta: number) => {
    const dt = new Date(view.year, view.month + delta, 1, 12, 0, 0);
    setView({ year: dt.getFullYear(), month: dt.getMonth() });
  };

  const handleDayClick = (iso: string) => {
    const { next, completed } = applyDateRangeClick(
      { start: startDate, end: endDate, selectingEnd },
      iso,
      minDateISO,
    );
    onChangeRange(next.start, next.end);
    setSelectingEnd(next.selectingEnd);
    if (completed) {
      setHoverIso(null);
      setAberto(false);
    }
  };

  const startOptions = useMemo(() => buildTimeOptions(startTime), [startTime]);
  const endOptions = useMemo(() => buildTimeOptions(endTime), [endTime]);

  return (
    <div ref={containerRef} className="space-y-2 min-w-0">
      <div className="space-y-1 min-w-0">
        <span className="block text-xs font-medium text-zinc-700">Datas da viagem</span>
        <button
          type="button"
          aria-expanded={aberto}
          aria-label="Selecionar datas de chegada e partida"
          onClick={() => {
            setAberto((prev) => !prev);
            setSelectingEnd(false);
            setHoverIso(null);
          }}
          className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-full px-3.5 h-10 text-left transition-colors ring-1 ${
            aberto
              ? 'bg-white/95 ring-zinc-900/45 shadow-sm'
              : 'bg-white/74 ring-black/10 hover:bg-white/90'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0 flex-1">
            <Calendar className="size-3.5 text-zinc-500 shrink-0" />
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-[12px]">
              <span className={startDate ? 'font-medium text-zinc-900' : 'text-zinc-500'}>
                {startDate ? formatIsoShortPt(startDate) : 'Chegada'}
              </span>
              <ArrowRight className="size-3 text-zinc-400 shrink-0" />
              <span className={endDate ? 'font-medium text-zinc-900' : 'text-zinc-500'}>
                {endDate ? formatIsoShortPt(endDate) : 'Partida'}
              </span>
            </span>
          </span>
          {totalDays > 0 && (
            <span className="shrink-0 rounded-full bg-zinc-900/8 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
              {totalDays} {totalDays === 1 ? 'dia' : 'dias'}
            </span>
          )}
        </button>
      </div>

      {aberto && (
        <div
          role="dialog"
          aria-label="Calendário de período da viagem"
          className="rounded-[22px] bg-white/95 backdrop-blur-xl p-3 shadow-lg ring-1 ring-black/10 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!canGoPrev}
              onClick={() => goMonth(-1)}
              aria-label="Mês anterior"
              className="flex size-7 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-900/8 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <ChevronLeft className="size-4" />
            </button>
            <div className="text-center">
              <div className="text-[12px] font-semibold text-zinc-900">
                {formatMonthTitlePt(view.year, view.month)}
              </div>
              <div className="text-[10px] text-zinc-500">
                {selectingEnd && startDate
                  ? 'Escolha a data de partida'
                  : 'Escolha a data de chegada'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => goMonth(1)}
              aria-label="Próximo mês"
              className="flex size-7 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-900/8"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-y-0.5 text-center">
            {WEEKDAYS.map((w, i) => (
              <span key={`${w}-${i}`} className="py-1 text-[10px] font-medium text-zinc-400">
                {w}
              </span>
            ))}

            {cells.map((cell) => {
              const isStart = Boolean(startDate && cell.iso === startDate);
              const isEnd = Boolean(effectiveEnd && cell.iso === effectiveEnd);
              const inRange = Boolean(
                startDate &&
                  effectiveEnd &&
                  cell.iso > startDate &&
                  cell.iso < effectiveEnd,
              );
              const isSingleDay = isStart && isEnd;

              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={cell.disabled}
                  onMouseEnter={() => {
                    if (selectingEnd && !cell.disabled) setHoverIso(cell.iso);
                  }}
                  onClick={() => handleDayClick(cell.iso)}
                  aria-label={cell.iso}
                  aria-pressed={isStart || isEnd}
                  className={`relative h-8 w-full text-[11px] font-medium transition-colors ${
                    cell.disabled
                      ? 'text-zinc-300 cursor-not-allowed'
                      : isStart || isEnd
                        ? 'bg-zinc-900 text-zinc-50 rounded-full z-10'
                        : inRange
                          ? 'bg-zinc-900/10 text-zinc-900'
                          : cell.inMonth
                            ? 'text-zinc-800 hover:bg-zinc-900/8 rounded-full'
                            : 'text-zinc-400 hover:bg-zinc-900/5 rounded-full'
                  } ${
                    !isSingleDay && isStart && effectiveEnd ? 'rounded-r-none rounded-l-full' : ''
                  } ${
                    !isSingleDay && isEnd && startDate ? 'rounded-l-none rounded-r-full' : ''
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-900/8">
            <button
              type="button"
              onClick={() => {
                onChangeRange('', '');
                setSelectingEnd(false);
                setHoverIso(null);
              }}
              className="text-[11px] text-zinc-600 hover:text-zinc-900 px-1.5 py-1"
            >
              Limpar datas
            </button>
            <button
              type="button"
              onClick={() => {
                if (startDate && !endDate) {
                  onChangeRange(startDate, startDate);
                }
                setSelectingEnd(false);
                setHoverIso(null);
                setAberto(false);
              }}
              className="rounded-full bg-zinc-900 px-3 py-1 text-[11px] font-medium text-zinc-50 hover:bg-zinc-800"
            >
              Concluir
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 min-w-0">
        <div className="space-y-1 min-w-0">
          <label htmlFor={startTimeId} className="block text-xs font-medium text-zinc-700 truncate">
            Hora de chegada
          </label>
          <select
            id={startTimeId}
            value={startTime}
            onChange={(e) => onChangeStartTime(e.target.value)}
            className="rb-field-pill appearance-none min-w-0"
          >
            {startOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1 min-w-0">
          <label htmlFor={endTimeId} className="block text-xs font-medium text-zinc-700 truncate">
            Hora de partida
          </label>
          <select
            id={endTimeId}
            value={endTime}
            onChange={(e) => onChangeEndTime(e.target.value)}
            className="rb-field-pill appearance-none min-w-0"
          >
            {endOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
