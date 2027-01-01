import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Trash2, Check, ChevronRight, Loader2 } from 'lucide-react';

interface HoldToDeleteButtonProps {
  onConfirm: () => void | Promise<void>;
  holdMs?: number;
  variant?: 'button' | 'icon';
  label?: string;
  holdingLabel?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Requires a continuous press-and-hold (default 3000ms) with mouse, touch,
 * or keyboard (Space/Enter) before triggering destructive delete actions.
 */
export function HoldToDeleteButton({
  onConfirm,
  holdMs = 3000,
  variant = 'icon',
  label = 'Hapus',
  holdingLabel,
  title = 'Tekan tahan 3 detik untuk menghapus',
  disabled = false,
  className = '',
}: HoldToDeleteButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [busy, setBusy] = useState(false);
  const [justReleasedShort, setJustReleasedShort] = useState(false);

  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const completedRef = useRef<boolean>(false);
  const activePointerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const stopHold = useCallback((showHint = false) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const wasHolding = !completedRef.current && startTimeRef.current > 0;
    startTimeRef.current = 0;
    activePointerRef.current = null;
    setHolding(false);
    setProgress(0);

    if (showHint && wasHolding) {
      setJustReleasedShort(true);
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = window.setTimeout(() => setJustReleasedShort(false), 1400);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    };
  }, []);

  const startHold = useCallback(() => {
    if (disabled || busy) return;
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    setJustReleasedShort(false);
    completedRef.current = false;
    startTimeRef.current = performance.now();
    setHolding(true);
    setProgress(0);

    const tick = (now: number) => {
      if (startTimeRef.current === 0) return;
      const elapsed = now - startTimeRef.current;
      const pct = Math.min(1, elapsed / holdMs);
      setProgress(pct);

      if (pct >= 1) {
        completedRef.current = true;
        stopHold(false);
        try {
          navigator.vibrate?.(40);
        } catch {
          // ignore vibration unsupported
        }
        setBusy(true);
        Promise.resolve(onConfirm()).finally(() => setBusy(false));
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, busy, holdMs, onConfirm, stopHold]);

  const remainingSec = Math.max(0.1, ((1 - progress) * holdMs) / 1000);

  if (variant === 'icon') {
    const r = 13;
    const circumference = 2 * Math.PI * r;
    const dashOffset = circumference * (1 - progress);

    return (
      <button
        type="button"
        disabled={disabled || busy}
        title={title}
        aria-label={title}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          e.currentTarget.setPointerCapture(e.pointerId);
          activePointerRef.current = e.pointerId;
          startHold();
        }}
        onPointerUp={(e) => {
          if (activePointerRef.current === e.pointerId) {
            stopHold(progress < 1 && progress > 0.04);
          }
        }}
        onPointerCancel={() => stopHold(false)}
        onKeyDown={(e) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
            e.preventDefault();
            startHold();
          }
        }}
        onKeyUp={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            stopHold(progress < 1 && progress > 0.04);
          }
        }}
        onBlur={() => stopHold(false)}
        className={`relative inline-flex items-center justify-center w-8 h-8 rounded-full select-none touch-none transition-colors cursor-pointer disabled:opacity-40 ${
          holding
            ? 'bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 scale-105'
            : 'text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
        } ${className}`}
      >
        {/* SVG circular 3-second countdown ring */}
        <svg
          className="absolute inset-0 w-8 h-8 -rotate-90 pointer-events-none"
          viewBox="0 0 32 32"
        >
          {holding && (
            <circle
              cx="16"
              cy="16"
              r={r}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.2"
              strokeWidth="2.5"
            />
          )}
          <circle
            cx="16"
            cy="16"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>

        {busy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : holding ? (
          <span className="text-[10px] font-mono font-bold tabular-nums leading-none">
            {Math.ceil(remainingSec)}
          </span>
        ) : (
          <Trash2 className="w-4 h-4" />
        )}

        {justReleasedShort && !holding && (
          <span className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[10px] font-medium shadow pointer-events-none z-20">
            Tahan 3 dtk
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled || busy}
      title={title}
      aria-label={title}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        activePointerRef.current = e.pointerId;
        startHold();
      }}
      onPointerUp={(e) => {
        if (activePointerRef.current === e.pointerId) {
          stopHold(progress < 1 && progress > 0.04);
        }
      }}
      onPointerCancel={() => stopHold(false)}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          stopHold(progress < 1 && progress > 0.04);
        }
      }}
      onBlur={() => stopHold(false)}
      className={`relative overflow-hidden inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border select-none touch-none whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
        holding
          ? 'border-red-500 dark:border-red-500 text-red-700 dark:text-red-200 bg-red-50 dark:bg-red-950/50'
          : 'border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 bg-white dark:bg-[#11191D] hover:bg-red-50 dark:hover:bg-red-950/40'
      } ${className}`}
    >
      {/* Smooth horizontal 3-second progress fill */}
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 bg-red-500/20 dark:bg-red-500/35 pointer-events-none"
        style={{ width: `${Math.round(progress * 1000) / 10}%` }}
      />
      <span className="relative z-10 inline-flex items-center gap-1.5">
        {busy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Trash2 className="w-3.5 h-3.5" />
        )}
        <span>
          {busy
            ? 'Menghapus...'
            : holding
              ? holdingLabel || `Tahan ${remainingSec.toFixed(1)} dtk`
              : justReleasedShort
                ? 'Tahan 3 detik penuh'
                : label}
        </span>
      </span>
    </button>
  );
}

interface SwipeActionButtonProps {
  onComplete: () => void | Promise<void>;
  label: string;
  doneLabel?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Tactile swipe/slide button (mouse or touch finger) that triggers `onComplete`
 * once dragged to the right end of the track.
 */
export function SwipeActionButton({
  onComplete,
  label,
  doneLabel = 'Berhasil Diekspor!',
  disabled = false,
  className = '',
}: SwipeActionButtonProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragX, setDragX] = useState(0);
  const [maxTravel, setMaxTravel] = useState(180);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState<'idle' | 'busy' | 'done'>('idle');

  const pointerRef = useRef<{ id: number; startX: number; baseDrag: number } | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  const THUMB_SIZE = 34;
  const PADDING = 3;

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) {
        setMaxTravel(Math.max(40, w - THUMB_SIZE - PADDING * 2));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const progress = maxTravel > 0 ? Math.min(1, Math.max(0, dragX / maxTravel)) : 0;

  const triggerComplete = async () => {
    setDragX(maxTravel);
    setStatus('busy');
    try {
      navigator.vibrate?.(35);
    } catch {
      // ignore
    }
    try {
      await onComplete();
      setStatus('done');
    } catch {
      setStatus('idle');
      setDragX(0);
      return;
    }
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => {
      setStatus('idle');
      setDragX(0);
    }, 1700);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || status !== 'idle') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    pointerRef.current = { id: e.pointerId, startX: e.clientX, baseDrag: dragX };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== e.pointerId) return;
    const next = Math.min(maxTravel, Math.max(0, p.baseDrag + (e.clientX - p.startX)));
    setDragX(next);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== e.pointerId) return;
    pointerRef.current = null;
    setDragging(false);

    if (maxTravel > 0 && dragX / maxTravel >= 0.8) {
      void triggerComplete();
    } else {
      setDragX(0);
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (!disabled && status === 'idle' && (e.key === 'Enter' || e.key === 'ArrowRight')) {
          e.preventDefault();
          void triggerComplete();
        }
      }}
      className={`relative h-10 min-w-[230px] rounded-full border select-none touch-none overflow-hidden transition-colors ${
        disabled
          ? 'opacity-45 cursor-not-allowed bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          : status === 'done'
            ? 'bg-emerald-600 border-emerald-600'
            : 'bg-[#F0FAF8] dark:bg-[#0D1E1D] border-[#0F766E]/35 dark:border-[#2DD4BF]/40'
      } ${className}`}
    >
      {/* Progress fill trailing the thumb */}
      <div
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 pointer-events-none ${
          status === 'done' ? 'bg-emerald-600' : 'bg-[#0F766E]/18 dark:bg-[#2DD4BF]/20'
        } ${dragging ? '' : 'transition-all duration-200 ease-out'}`}
        style={{ width: `${dragX + THUMB_SIZE + PADDING}px` }}
      />

      {/* Directional label */}
      <div
        className={`absolute inset-0 flex items-center justify-center pl-8 pr-3 text-xs font-semibold pointer-events-none ${
          status === 'done'
            ? 'text-white'
            : 'text-[#0F766E] dark:text-[#2DD4BF]'
        }`}
        style={{ opacity: status === 'done' ? 1 : Math.max(0.15, 1 - progress * 1.35) }}
      >
        <span className="truncate">
          {status === 'done' ? doneLabel : status === 'busy' ? 'Menyiapkan file...' : label}
        </span>
      </div>

      {/* Draggable thumb */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className={`absolute top-[2px] left-[2px] w-[34px] h-[34px] rounded-full flex items-center justify-center shadow-sm ${
          status === 'done'
            ? 'bg-white text-emerald-600'
            : 'bg-[#0F766E] text-white'
        } ${
          disabled || status !== 'idle'
            ? ''
            : dragging
              ? 'cursor-grabbing scale-105'
              : 'cursor-grab hover:bg-[#0D5E58]'
        } ${dragging ? '' : 'transition-transform duration-200 ease-out'}`}
        style={{ transform: `translateX(${dragX}px)` }}
      >
        {status === 'busy' ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : status === 'done' ? (
          <Check className="w-4 h-4" />
        ) : (
          <ChevronRight className="w-4 h-4" />
        )}
      </div>
    </div>
  );
}
