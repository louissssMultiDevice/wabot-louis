import React, { useRef, useState, useEffect, useCallback } from 'react';
import { ZoomIn, ZoomOut, Move, Upload } from 'lucide-react';

export interface CropTransformValue {
  zoom: number;
  offsetX: number; // -100..100
  offsetY: number; // -100..100
  rotate: number; // -180..180
  flipX: boolean;
  brightness: number;
  saturation: number;
  blur: number | null;
}

interface InteractiveCropPadProps {
  src: string | null;
  aspectRatio: number; // slotW / slotH
  isOval?: boolean;
  stylePreviewFilter?: string;
  value: CropTransformValue;
  onChange: (patch: Partial<CropTransformValue>) => void;
  onUploadClick: () => void;
  slotNumber: number;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function InteractiveCropPad({
  src,
  aspectRatio,
  isOval = false,
  stylePreviewFilter = '',
  value,
  onChange,
  onUploadClick,
  slotNumber,
}: InteractiveCropPadProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 320, h: 240 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
  } | null>(null);

  // Measure rendered crop pad dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBoxSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspectRatio]);

  // Compute exact image geometry matching Sharp's rotate -> coverScale * zoom -> extract(left, top)
  const rad = (Math.abs(value.rotate) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const rotW = Math.max(1, naturalSize.w * cos + naturalSize.h * sin);
  const rotH = Math.max(1, naturalSize.w * sin + naturalSize.h * cos);

  const coverScale = Math.max(boxSize.w / rotW, boxSize.h / rotH) * value.zoom;
  const scaledRotW = Math.max(boxSize.w, rotW * coverScale);
  const scaledRotH = Math.max(boxSize.h, rotH * coverScale);

  const maxShiftX = Math.max(0, scaledRotW - boxSize.w);
  const maxShiftY = Math.max(0, scaledRotH - boxSize.h);

  const cropLeft = maxShiftX > 0 ? (maxShiftX / 2) * (1 + value.offsetX / 100) : 0;
  const cropTop = maxShiftY > 0 ? (maxShiftY / 2) * (1 + value.offsetY / 100) : 0;

  // Image center relative to crop box top-left
  const imgW = naturalSize.w * coverScale;
  const imgH = naturalSize.h * coverScale;
  const centerX = scaledRotW / 2 - cropLeft;
  const centerY = scaledRotH / 2 - cropTop;

  // Keep latest values in refs for wheel listener (needs passive: false)
  const stateRef = useRef({ value, maxShiftX, maxShiftY, onChange });
  stateRef.current = { value, maxShiftX, maxShiftY, onChange };

  // Mouse wheel zoom (non-passive so page doesn't scroll)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !src) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { value: v, onChange: emit } = stateRef.current;
      const step = e.deltaY < 0 ? 0.12 : -0.12;
      const nextZoom = clamp(Number((v.zoom + step).toFixed(2)), 1, 3);
      emit({ zoom: nextZoom });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [src]);

  // Two-finger pinch zoom for touchscreens
  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!src) return;
      if (e.touches.length === 2) {
        dragRef.current = null;
        setDragging(false);
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        pinchRef.current = { active: true, startDist: Math.max(10, dist), startZoom: value.zoom };
      }
    },
    [src, value.zoom]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!pinchRef.current?.active || e.touches.length !== 2) return;
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchRef.current.startDist;
      const nextZoom = clamp(Number((pinchRef.current.startZoom * ratio).toFixed(2)), 1, 3);
      onChange({ zoom: nextZoom });
    },
    [onChange]
  );

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  }, []);

  // Single pointer drag (mouse or single touch finger)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!src) return;
    if (e.pointerType === 'touch' && pinchRef.current?.active) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: value.offsetX,
      startOffsetY: value.offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !drag.active || drag.pointerId !== e.pointerId) return;
    if (pinchRef.current?.active) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const patch: Partial<CropTransformValue> = {};
    if (maxShiftX > 0.5) {
      patch.offsetX = Math.round(clamp(drag.startOffsetX - (dx / (maxShiftX / 2)) * 100, -100, 100));
    }
    if (maxShiftY > 0.5) {
      patch.offsetY = Math.round(clamp(drag.startOffsetY - (dy / (maxShiftY / 2)) * 100, -100, 100));
    }
    if (Object.keys(patch).length > 0) {
      onChange(patch);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  // Double-click / double-tap zooms nicely between 1x and 1.8x
  const handleDoubleClick = () => {
    if (!src) return;
    if (value.zoom > 1.2) {
      onChange({ zoom: 1, offsetX: 0, offsetY: 0 });
    } else {
      onChange({ zoom: 1.8 });
    }
  };

  const filterCss = [
    `brightness(${value.brightness})`,
    `saturate(${value.saturation})`,
    stylePreviewFilter,
    value.blur && value.blur > 0.2 ? `blur(${(value.blur * 0.6).toFixed(1)}px)` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="space-y-2.5">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onDoubleClick={handleDoubleClick}
        style={{ aspectRatio: `${aspectRatio}` }}
        className={`relative w-full overflow-hidden rounded-xl border-2 select-none touch-none bg-[#12161A] ${
          src
            ? dragging
              ? 'border-[#0F766E] dark:border-[#2DD4BF] cursor-grabbing shadow-md'
              : 'border-slate-300 dark:border-slate-700 cursor-grab hover:border-[#0F766E]/70'
            : 'border-dashed border-slate-300 dark:border-slate-700'
        }`}
      >
        {src ? (
          <>
            <img
              src={src}
              alt={`Edit Foto 0${slotNumber}`}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
              style={{
                position: 'absolute',
                width: `${imgW}px`,
                height: `${imgH}px`,
                left: `${centerX - imgW / 2}px`,
                top: `${centerY - imgH / 2}px`,
                transform: `rotate(${value.rotate}deg) scaleX(${value.flipX ? -1 : 1})`,
                transformOrigin: 'center center',
                filter: filterCss,
                maxWidth: 'none',
                pointerEvents: 'none',
              }}
            />

            {/* Subtle rule-of-thirds framing lines while dragging */}
            {dragging && (
              <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                <div className="border-r border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-b border-white/25" />
                <div className="border-r border-white/25" />
                <div className="border-r border-white/25" />
                <div />
              </div>
            )}

            {/* Oval mask preview guide for Sal Priadi */}
            {isOval && (
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background:
                    'radial-gradient(ellipse 50% 50% at 50% 50%, transparent 98%, rgba(12,10,16,0.58) 100%)',
                }}
              >
                <div className="w-full h-full rounded-[50%] border border-dashed border-white/65" />
              </div>
            )}

            {/* Compact corner gesture hint */}
            <div className="absolute top-2 left-2 pointer-events-none inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/60 text-white text-[10.5px] font-medium backdrop-blur-xs">
              <Move className="w-3 h-3" />
              <span>Geser &amp; Zoom</span>
            </div>

            <div className="absolute bottom-2 right-2 pointer-events-none px-2 py-0.5 rounded-md bg-black/60 text-white text-[10.5px] font-mono tabular-nums backdrop-blur-xs">
              {value.zoom.toFixed(1)}×
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={onUploadClick}
            className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer px-4 text-center"
          >
            <Upload className="w-6 h-6" />
            <span className="text-xs font-medium">Unggah Foto 0{slotNumber} untuk digeser &amp; dizoom</span>
            <span className="text-[11px] text-slate-500">Bisa seret pakai mouse atau cubit di HP</span>
          </button>
        )}
      </div>

      {/* One-tap Zoom Controls */}
      {src && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChange({ zoom: clamp(Number((value.zoom - 0.2).toFixed(2)), 1, 3) })}
              disabled={value.zoom <= 1}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChange({ zoom: clamp(Number((value.zoom + 0.2).toFixed(2)), 1, 3) })}
              disabled={value.zoom >= 3}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {maxShiftX <= 0.5 && maxShiftY <= 0.5
              ? 'Zoom in dulu untuk menggeser bebas'
              : 'Seret foto · Scroll / cubit untuk zoom · 2× klik reset'}
          </p>
        </div>
      )}
    </div>
  );
}
