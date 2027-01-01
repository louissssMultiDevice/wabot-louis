import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  RotateCcw,
  Volume2,
  VolumeX,
  Flag,
  Handshake,
  FlipVertical2,
  Cpu,
  Users,
  Dices,
  Trophy,
  Play,
  Palette,
  Clock,
} from 'lucide-react';
import { ChessCanvas, BOARD_THEMES, type BoardThemeKey } from './ChessCanvas';
import { chessAudio } from '../lib/chessAudio';
import type { WebSessionRecord } from '../types';

interface GameSessionViewProps {
  session: WebSessionRecord;
  actor: string;
  viewerId: string;
  isClosed: boolean;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
}

const CAPTURE_GLYPHS: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
};
const CAPTURE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

const TIME_CONTROL_OPTIONS = [
  { key: 'bullet_1_0', label: '1+0 Bullet' },
  { key: 'blitz_3_2', label: '3+2 Blitz' },
  { key: 'rapid_5_3', label: '5+3 Rapid' },
  { key: 'classic_10_0', label: '10+0 Santai' },
  { key: 'unlimited', label: 'Tanpa Jam' },
];

const SUIT_SYMBOL: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

const UNO_COLOR_HEX: Record<string, string> = {
  R: '#DC2626',
  Y: '#CA8A04',
  G: '#16A34A',
  B: '#2563EB',
  W: '#1E293B',
};

const UNO_COLOR_NAME: Record<string, string> = {
  R: 'Merah',
  Y: 'Kuning',
  G: 'Hijau',
  B: 'Biru',
  W: 'Wild',
};

function fmtClockSmooth(ms: number, unlimited: boolean): string {
  if (unlimited) return '∞';
  const clamped = Math.max(0, ms);
  const totalTenths = Math.floor(clamped / 100);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (clamped < 20_000) {
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function normalizeViewerKey(v: string): string {
  return String(v || '').split('@')[0].split(':')[0].trim().toLowerCase();
}

/* ==================== SMOOTH CHESS CLOCK BAR ==================== */
interface SmoothClockProps {
  name: string;
  color: 'w' | 'b';
  ms: number;
  initialMs: number;
  isActive: boolean;
  isBot?: boolean;
  captured: string[];
  materialAdv: number;
}

function PlayerClockStrip({
  name,
  color,
  ms,
  initialMs,
  isActive,
  isBot,
  captured,
  materialAdv,
}: SmoothClockProps) {
  const unlimited = !initialMs;
  const ratio = unlimited ? 1 : Math.max(0, Math.min(1, ms / initialMs));
  const isLow = !unlimited && ms < 30_000;
  const isCrit = !unlimited && ms < 10_000;

  return (
    <div
      className={`rounded-xl border transition-colors duration-200 overflow-hidden ${
        isActive
          ? 'bg-[#172126] border-[#C29B5E]/60'
          : 'bg-[#11191D] border-slate-800/80'
      }`}
    >
      <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-md flex items-center justify-center text-base shrink-0 border ${
              color === 'w'
                ? 'bg-[#F0E6D2] text-[#261B12] border-[#C29B5E]/50'
                : 'bg-[#26211D] text-[#EADDC7] border-slate-600/60'
            }`}
          >
            {color === 'w' ? '♔' : '♚'}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold text-slate-100 truncate">{name}</p>
              {isBot && <span className="text-[11px] text-[#2DD4BF]">AI</span>}
              {isActive && (
                <span className="text-[11px] text-[#D4A359] whitespace-nowrap">Giliran</span>
              )}
            </div>
            <div className="flex items-center gap-1 text-xs leading-none min-h-[14px] text-slate-400">
              {captured.map((p, i) => (
                <span key={`${p}-${i}`} className="opacity-85">
                  {CAPTURE_GLYPHS[p] || p}
                </span>
              ))}
              {materialAdv > 0 && (
                <span className="font-mono text-[11px] text-[#EADDC7] ml-1 tabular-nums">
                  +{materialAdv}
                </span>
              )}
            </div>
          </div>
        </div>

        <div
          className={`px-3 py-1.5 rounded-lg font-mono text-lg sm:text-xl font-bold tabular-nums tracking-tight shrink-0 transition-colors duration-200 ${
            isActive
              ? isCrit
                ? 'bg-red-950/80 text-red-300 border border-red-500/40'
                : isLow
                  ? 'bg-amber-950/70 text-amber-200 border border-amber-500/40'
                  : 'bg-[#2A1B11] text-[#FFFDF7] border border-[#C29B5E]/50'
              : 'bg-[#0B1114] text-slate-400 border border-slate-800'
          }`}
        >
          {fmtClockSmooth(ms, unlimited)}
        </div>
      </div>

      {/* Smooth compositor-only scaleX depletion bar */}
      {!unlimited && (
        <div className="h-[3px] w-full bg-slate-800/80 overflow-hidden">
          <div
            className={`h-full w-full origin-left ${
              isCrit
                ? 'bg-red-500'
                : isLow
                  ? 'bg-amber-400'
                  : isActive
                    ? 'bg-[#C29B5E]'
                    : 'bg-slate-600/60'
            }`}
            style={{
              transform: `scaleX(${ratio})`,
              willChange: 'transform',
            }}
          />
        </div>
      )}
    </div>
  );
}

/* ==================== SNAKES & LADDERS CANVAS ==================== */
function SnakeLadderCanvas({ state }: { state: Record<string, any> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gridSize = state.gridSize || 6;
  const ladders: Record<string, number> = state.ladders || {};
  const snakes: Record<string, number> = state.snakes || {};
  const players: Array<{ id: string; name: string; color: string; pos?: number }> = Array.isArray(state.players)
    ? state.players
    : [];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = 480;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const pad = 20;
    const boardPx = size - pad * 2;
    const cell = boardPx / gridSize;

    const tileCenter = (n: number) => {
      const idx = Math.max(0, Math.min(gridSize * gridSize - 1, n - 1));
      const rowFromBottom = Math.floor(idx / gridSize);
      const colRaw = idx % gridSize;
      const col = rowFromBottom % 2 === 0 ? colRaw : gridSize - 1 - colRaw;
      const row = gridSize - 1 - rowFromBottom;
      return { x: pad + col * cell + cell / 2, y: pad + row * cell + cell / 2 };
    };

    ctx.fillStyle = '#182226';
    ctx.fillRect(0, 0, size, size);

    for (let n = 1; n <= gridSize * gridSize; n++) {
      const idx = n - 1;
      const rb = Math.floor(idx / gridSize);
      const cr = idx % gridSize;
      const col = rb % 2 === 0 ? cr : gridSize - 1 - cr;
      const row = gridSize - 1 - rb;
      const x = pad + col * cell;
      const y = pad + row * cell;
      ctx.fillStyle = (row + col) % 2 === 0 ? '#E8DCC4' : '#C9B79C';
      if (n === gridSize * gridSize) ctx.fillStyle = '#D4A359';
      if (n === 1) ctx.fillStyle = '#8FB9A8';
      ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = 'rgba(42,27,17,0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, cell, cell);

      ctx.fillStyle = '#3B2B1D';
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.fillText(String(n), x + 6, y + 16);
    }

    // Draw wooden ladders
    Object.entries(ladders).forEach(([fromStr, to]) => {
      const a = tileCenter(Number(fromStr));
      const b = tileCenter(Number(to));
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const perpX = Math.cos(angle + Math.PI / 2) * 8;
      const perpY = Math.sin(angle + Math.PI / 2) * 8;

      ctx.strokeStyle = '#6B4226';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x + perpX, a.y + perpY);
      ctx.lineTo(b.x + perpX, b.y + perpY);
      ctx.moveTo(a.x - perpX, a.y - perpY);
      ctx.lineTo(b.x - perpX, b.y - perpY);
      ctx.stroke();

      ctx.lineWidth = 3;
      const steps = 5;
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const rx = a.x + (b.x - a.x) * t;
        const ry = a.y + (b.y - a.y) * t;
        ctx.beginPath();
        ctx.moveTo(rx + perpX, ry + perpY);
        ctx.lineTo(rx - perpX, ry - perpY);
        ctx.stroke();
      }
    });

    // Draw smooth emerald snakes
    Object.entries(snakes).forEach(([fromStr, to]) => {
      const a = tileCenter(Number(fromStr));
      const b = tileCenter(Number(to));
      const mx = (a.x + b.x) / 2 + 26;
      const my = (a.y + b.y) / 2;
      ctx.strokeStyle = '#15803D';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx, my, b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = '#4ADE80';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 8]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.arc(a.x, a.y, 7, 0, Math.PI * 2);
      ctx.fill();
    });

    // Draw player tokens
    players.forEach((p, idx) => {
      const center = tileCenter(p.pos || 1);
      const offsetX = ((idx % 2) - 0.5) * 18;
      const offsetY = (Math.floor(idx / 2) - 0.5) * 16;
      ctx.beginPath();
      ctx.arc(center.x + offsetX, center.y + offsetY + 3, 12, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(center.x + offsetX, center.y + offsetY, 12, 0, Math.PI * 2);
      ctx.fillStyle = p.color || '#0F766E';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(p.name || 'P').slice(0, 1).toUpperCase(), center.x + offsetX, center.y + offsetY + 0.5);
    });
  }, [gridSize, ladders, snakes, players]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full max-w-[480px] aspect-square mx-auto rounded-xl border border-[#C29B5E]/40 shadow-2xl"
    />
  );
}

/* ==================== MAIN GAME SESSION VIEW ==================== */
export function GameSessionView({ session, actor, viewerId, isClosed, onAction }: GameSessionViewProps) {
  const state = session.state || {};
  const gameType = String(session.gameType || state.gameType || 'catur').toLowerCase();

  const [muted, setMuted] = useState(false);
  const [boardTheme, setBoardTheme] = useState<BoardThemeKey>('walnut');
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [confirmResign, setConfirmResign] = useState(false);
  const [raiseAmt, setRaiseAmt] = useState(40);
  const [wildPickIdx, setWildPickIdx] = useState<number | null>(null);
  const [displayClocks, setDisplayClocks] = useState<{ w: number; b: number }>({ w: 0, b: 0 });
  const prevMoveCountRef = useRef<number | null>(null);
  const prevGameOverRef = useRef<boolean>(false);
  const timeoutClaimedRef = useRef<boolean>(false);
  const moveLogEndRef = useRef<HTMLDivElement>(null);

  const myKey = normalizeViewerKey(viewerId || actor);

  // Determine player's chess seat
  const myChessColor: 'w' | 'b' | 'both' | 'spectator' = useMemo(() => {
    if (gameType !== 'catur') return 'spectator';
    if (state.mode === 'local') return 'both';
    const wSeat = state.seats?.w;
    const bSeat = state.seats?.b;
    const isW = wSeat && !wSeat.isBot && (normalizeViewerKey(wSeat.id) === myKey || normalizeViewerKey(wSeat.name) === normalizeViewerKey(actor));
    const isB = bSeat && !bSeat.isBot && (normalizeViewerKey(bSeat.id) === myKey || normalizeViewerKey(bSeat.name) === normalizeViewerKey(actor));
    if (isW && isB) return 'both';
    if (isW) return 'w';
    if (isB) return 'b';
    if (state.mode === 'ai' && wSeat && !wSeat.isBot) return 'w';
    return 'spectator';
  }, [actor, gameType, myKey, state.mode, state.seats]);

  // Auto-orient board to Black if user claimed Black seat
  useEffect(() => {
    if (myChessColor === 'b') setOrientation('b');
    else if (myChessColor === 'w') setOrientation('w');
  }, [myChessColor]);

  // Audio feedback for chess moves
  useEffect(() => {
    if (gameType !== 'catur') return;
    const count = Array.isArray(state.history) ? state.history.length : 0;
    if (prevMoveCountRef.current === null) {
      prevMoveCountRef.current = count;
      prevGameOverRef.current = Boolean(state.isGameOver);
      return;
    }
    if (count > prevMoveCountRef.current) {
      const last = state.lastMove;
      if (state.isGameOver) chessAudio.gameOver(muted);
      else if (state.inCheck) chessAudio.check(muted);
      else if (last?.flags && (last.flags.includes('k') || last.flags.includes('q'))) chessAudio.castle(muted);
      else if (last?.captured) chessAudio.capture(muted);
      else chessAudio.move(muted);
    } else if (state.isGameOver && !prevGameOverRef.current) {
      chessAudio.gameOver(muted);
    }
    prevMoveCountRef.current = count;
    prevGameOverRef.current = Boolean(state.isGameOver);
    moveLogEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [gameType, muted, state.history, state.inCheck, state.isGameOver, state.lastMove]);

  // Butter-smooth 60fps requestAnimationFrame chess clock synced to server lastTickAt
  useEffect(() => {
    if (gameType !== 'catur') return;
    const initialMs = Number(state.timeControl?.initialMs || 0);
    const serverW = Number(state.clocks?.w || 0);
    const serverB = Number(state.clocks?.b || 0);
    const lastTickAt = Number(state.lastTickAt || 0);
    const hasStarted = Array.isArray(state.history) && state.history.length > 0;
    const running = state.status === 'playing' && !state.isGameOver && initialMs > 0 && lastTickAt > 0 && hasStarted;

    if (!running) {
      setDisplayClocks({ w: serverW, b: serverB });
      timeoutClaimedRef.current = false;
      return;
    }

    let rafId = 0;
    const tick = () => {
      const elapsed = Math.max(0, Date.now() - lastTickAt);
      const nextW = state.turn === 'w' ? Math.max(0, serverW - elapsed) : serverW;
      const nextB = state.turn === 'b' ? Math.max(0, serverB - elapsed) : serverB;
      setDisplayClocks({ w: nextW, b: nextB });

      if ((nextW <= 0 || nextB <= 0) && !timeoutClaimedRef.current) {
        timeoutClaimedRef.current = true;
        void onAction('claim_timeout');
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [gameType, onAction, state.clocks, state.history, state.isGameOver, state.lastTickAt, state.status, state.timeControl, state.turn]);

  const handleChessMove = useCallback(
    (from: string, to: string, promotion?: string) => {
      void onAction('move', { from, to, promotion: promotion || 'q', viewerId });
    },
    [onAction, viewerId]
  );

  /* ==================== CATUR (CHESS) UI ==================== */
  if (gameType === 'catur') {
    const tcInitial = Number(state.timeControl?.initialMs || 0);
    const capW: string[] = Array.isArray(state.captured?.w) ? state.captured.w : [];
    const capB: string[] = Array.isArray(state.captured?.b) ? state.captured.b : [];
    const matW = capW.reduce((s, p) => s + (CAPTURE_VAL[p] || 0), 0);
    const matB = capB.reduce((s, p) => s + (CAPTURE_VAL[p] || 0), 0);
    const wAdv = Math.max(0, matW - matB);
    const bAdv = Math.max(0, matB - matW);

    const wSeat = state.seats?.w;
    const bSeat = state.seats?.b;
    const topColor: 'w' | 'b' = orientation === 'w' ? 'b' : 'w';
    const bottomColor: 'w' | 'b' = orientation;

    const seatInfo = (c: 'w' | 'b') => (c === 'w' ? wSeat : bSeat);
    const canInteract =
      !isClosed &&
      state.status === 'playing' &&
      !state.isGameOver &&
      (myChessColor === 'both' || myChessColor === state.turn);

    const history: Array<{ ply: number; san: string; color: string }> = Array.isArray(state.history)
      ? state.history
      : [];
    const movePairs: Array<{ num: number; w?: string; b?: string }> = [];
    for (let i = 0; i < history.length; i += 2) {
      movePairs.push({
        num: Math.floor(i / 2) + 1,
        w: history[i]?.san,
        b: history[i + 1]?.san,
      });
    }

    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Dominant Canvas Chess Board + Smooth Clocks */}
        <div className="lg:col-span-8 space-y-3">
          <PlayerClockStrip
            name={seatInfo(topColor)?.name || (topColor === 'w' ? 'Menunggu Putih...' : 'Menunggu Hitam...')}
            color={topColor}
            ms={displayClocks[topColor]}
            initialMs={tcInitial}
            isActive={state.status === 'playing' && !state.isGameOver && state.turn === topColor}
            isBot={Boolean(seatInfo(topColor)?.isBot)}
            captured={topColor === 'w' ? capW : capB}
            materialAdv={topColor === 'w' ? wAdv : bAdv}
          />

          <div className="relative py-1">
            <ChessCanvas
              fen={state.fen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'}
              orientation={orientation}
              themeKey={boardTheme}
              lastMove={state.lastMove || null}
              checkSquare={state.checkSquare || null}
              canInteract={canInteract}
              allowedColor={myChessColor === 'spectator' ? 'w' : myChessColor}
              onMove={handleChessMove}
            />

            {/* Game Over Overlay Card (compact, non-jarring) */}
            {state.isGameOver && (
              <div className="absolute inset-x-4 bottom-4 sm:inset-x-10 sm:bottom-6 rounded-xl bg-[#0D1316]/94 backdrop-blur-md border border-[#C29B5E]/60 p-4 shadow-2xl flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[#2A1B11] border border-[#C29B5E]/50 flex items-center justify-center text-[#EADDC7] shrink-0">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-display font-bold text-base text-[#FFFDF7] truncate">
                      {state.result === '1/2-1/2' ? 'Pertandingan Seri' : `${state.winner} Menang`}
                    </p>
                    <p className="text-xs text-slate-300">
                      {state.result} · {state.resultReason}
                    </p>
                  </div>
                </div>
                {!isClosed && (
                  <button
                    type="button"
                    onClick={() => void onAction('rematch', { viewerId })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Rematch (Tukar Warna)
                  </button>
                )}
              </div>
            )}
          </div>

          <PlayerClockStrip
            name={seatInfo(bottomColor)?.name || (bottomColor === 'w' ? 'Menunggu Putih...' : 'Menunggu Hitam...')}
            color={bottomColor}
            ms={displayClocks[bottomColor]}
            initialMs={tcInitial}
            isActive={state.status === 'playing' && !state.isGameOver && state.turn === bottomColor}
            isBot={Boolean(seatInfo(bottomColor)?.isBot)}
            captured={bottomColor === 'w' ? capW : capB}
            materialAdv={bottomColor === 'w' ? wAdv : bAdv}
          />
        </div>

        {/* Right: Lobby Controls, Theme, Move Notation & Match Actions */}
        <aside className="lg:col-span-4 space-y-4">
          {/* Status Summary */}
          <div className="rounded-xl border border-slate-800 bg-[#11191D] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-slate-400">
                {state.timeControl?.label || '3+2 Blitz'} ·{' '}
                {state.mode === 'ai' ? 'vs Neara AI' : state.mode === 'local' ? 'Lokal 2P' : 'Online 2P'}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                  title="Putar papan"
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  <FlipVertical2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  title={muted ? 'Nyalakan suara' : 'Bisukan suara'}
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <p className="text-sm text-slate-200 leading-snug">{state.lastEvent}</p>

            {/* Theme Selector */}
            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Palette className="w-3.5 h-3.5" /> Tema Papan
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(Object.keys(BOARD_THEMES) as BoardThemeKey[]).map((k) => {
                  const t = BOARD_THEMES[k];
                  const active = boardTheme === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setBoardTheme(k)}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1D282E] border-[#C29B5E] text-[#FFFDF7]'
                          : 'bg-[#0B1114] border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-xs shrink-0 border border-black/30"
                        style={{ background: `linear-gradient(135deg, ${t.light} 50%, ${t.dark} 50%)` }}
                      />
                      <span className="truncate">{k === 'walnut' ? 'Walnut' : k === 'emerald' ? 'Emerald' : 'Slate'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* LOBBY PANEL */}
          {state.status === 'lobby' && !isClosed && (
            <div className="rounded-xl border border-[#C29B5E]/40 bg-[#11191D] p-4 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#EADDC7]">
                  <Clock className="w-3.5 h-3.5" /> Kontrol Waktu
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {TIME_CONTROL_OPTIONS.map((tc) => (
                    <button
                      key={tc.key}
                      type="button"
                      onClick={() => void onAction('set_time_control', { timeControlKey: tc.key, viewerId })}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-mono transition-colors cursor-pointer ${
                        state.timeControl?.key === tc.key
                          ? 'bg-[#2A1B11] border-[#C29B5E] text-[#FFFDF7]'
                          : 'bg-[#0B1114] border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tc.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#EADDC7]">Mode Bermain</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'online', label: 'Online' },
                    { id: 'local', label: 'Lokal 2P' },
                    { id: 'ai', label: 'vs AI' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => void onAction('set_mode', { mode: m.id, viewerId })}
                      className={`py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        state.mode === m.id
                          ? 'bg-[#0F766E] border-[#2DD4BF]/50 text-white'
                          : 'bg-[#0B1114] border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void onAction('claim_seat', { color: 'w', viewerId, wait: true })}
                  className="py-2 rounded-lg border border-slate-700 bg-[#0B1114] hover:border-[#C29B5E] text-xs text-slate-100 font-medium cursor-pointer"
                >
                  ♔ Duduk Putih
                </button>
                <button
                  type="button"
                  onClick={() => void onAction('claim_seat', { color: 'b', viewerId, wait: true })}
                  className="py-2 rounded-lg border border-slate-700 bg-[#0B1114] hover:border-[#C29B5E] text-xs text-slate-100 font-medium cursor-pointer"
                >
                  ♚ Duduk Hitam
                </button>
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void onAction('start', { viewerId })}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold cursor-pointer"
                >
                  <Play className="w-4 h-4" /> Mulai Pertandingan
                </button>
                <button
                  type="button"
                  onClick={() => void onAction('add_bot', { viewerId })}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5" /> Lawan Neara AI Sekarang
                </button>
              </div>
            </div>
          )}

          {/* DRAW OFFER BANNER */}
          {state.status === 'playing' && !state.isGameOver && state.drawOfferBy && state.drawOfferBy !== myChessColor && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3.5 space-y-2.5">
              <p className="text-xs text-amber-200 font-medium">Lawan menawarkan hasil seri (remis).</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void onAction('accept_draw', { viewerId })}
                  className="flex-1 py-1.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold cursor-pointer"
                >
                  Terima Seri
                </button>
                <button
                  type="button"
                  onClick={() => void onAction('decline_draw', { viewerId })}
                  className="flex-1 py-1.5 rounded-lg border border-slate-700 text-slate-300 text-xs cursor-pointer"
                >
                  Tolak
                </button>
              </div>
            </div>
          )}

          {/* MOVE HISTORY */}
          <div className="rounded-xl border border-slate-800 bg-[#11191D] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-slate-200">Notasi Langkah</span>
              <span className="font-mono tabular-nums">{history.length} ply</span>
            </div>
            <div className="max-h-60 overflow-y-auto px-2 py-2">
              {movePairs.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Belum ada langkah. Geser atau klik pion untuk memulai.
                </p>
              ) : (
                <table className="w-full text-xs font-mono tabular-nums">
                  <tbody>
                    {movePairs.map((pair) => (
                      <tr key={pair.num} className="hover:bg-slate-800/40">
                        <td className="w-10 px-2 py-1 text-slate-500">{pair.num}.</td>
                        <td className="px-2 py-1 text-slate-100">{pair.w || ''}</td>
                        <td className="px-2 py-1 text-slate-300">{pair.b || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div ref={moveLogEndRef} />
            </div>
          </div>

          {/* MATCH CONTROLS */}
          {state.status === 'playing' && !state.isGameOver && !isClosed && myChessColor !== 'spectator' && (
            <div className="flex flex-wrap gap-2">
              {state.mode !== 'ai' && (
                <button
                  type="button"
                  onClick={() => void onAction('offer_draw', { viewerId })}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 font-medium cursor-pointer"
                >
                  <Handshake className="w-3.5 h-3.5" /> Tawarkan Seri
                </button>
              )}
              {confirmResign ? (
                <div className="flex-1 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmResign(false);
                      void onAction('resign', { viewerId });
                    }}
                    className="flex-1 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Ya, Menyerah
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResign(false)}
                    className="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResign(true)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-red-900/60 hover:bg-red-950/40 text-xs text-red-300 font-medium cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" /> Menyerah
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    );
  }

  /* ==================== CLASSIC MULTIPLAYER GAMES UI ==================== */
  const players: Array<Record<string, any>> = Array.isArray(state.players) ? state.players : [];
  const activePlayer = players[state.turnIdx || 0] || null;
  const logs: string[] = Array.isArray(state.logs) ? state.logs : [];
  const myPlayer = players.find(
    (p) => !p.isBot && (normalizeViewerKey(p.id) === myKey || normalizeViewerKey(p.name) === normalizeViewerKey(actor))
  ) || (players.filter((p) => !p.isBot).length === 1 ? players.find((p) => !p.isBot) : null);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 space-y-4">
        {/* Lobby Card */}
        {state.status === 'lobby' && (
          <div className="rounded-xl border border-slate-800 bg-[#11191D] p-6 space-y-4 text-center">
            <h2 className="font-display text-2xl font-bold text-white uppercase tracking-tight">
              Lobby {gameType}
            </h2>
            <p className="text-sm text-slate-400">{state.lastEvent}</p>
            <div className="flex flex-wrap justify-center gap-2 py-2">
              {players.map((p, idx) => (
                <div
                  key={`${p.id}-${idx}`}
                  className="px-3.5 py-2 rounded-lg bg-[#0B1114] border border-slate-800 flex items-center gap-2 text-sm"
                >
                  <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: p.color || '#2DD4BF' }} />
                  <span className="text-slate-100">{p.name}</span>
                </div>
              ))}
            </div>
            {!isClosed && (
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void onAction('join', { viewerId })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-white cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" /> Gabung
                </button>
                <button
                  type="button"
                  onClick={() => void onAction('add_bot', { viewerId })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-white cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5" /> Tambah AI
                </button>
                <button
                  type="button"
                  onClick={() => void onAction('start', { viewerId })}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-xs font-semibold text-white cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Mulai Main
                </button>
              </div>
            )}
          </div>
        )}

        {/* Active / Finished Game Boards */}
        {state.status !== 'lobby' && (
          <div className="rounded-xl border border-slate-800 bg-[#11191D] p-5 space-y-4">
            {state.winner && (
              <div className="rounded-lg border border-[#C29B5E]/50 bg-[#2A1B11]/80 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-[#FFFDF7]">
                  <Trophy className="w-5 h-5 text-[#D4A359]" />
                  <span className="font-display font-bold">Pemenang: {state.winner}</span>
                </div>
                {!isClosed && (
                  <button
                    type="button"
                    onClick={() => void onAction('rematch', { viewerId })}
                    className="px-3.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold cursor-pointer"
                  >
                    Main Lagi
                  </button>
                )}
              </div>
            )}

            {/* ULAR TANGGA */}
            {gameType === 'ulartangga' && (
              <div className="space-y-4">
                <SnakeLadderCanvas state={state} />
                {state.status === 'playing' && !isClosed && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        chessAudio.dice(muted);
                        void onAction('roll', { viewerId });
                      }}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold cursor-pointer"
                    >
                      <Dices className="w-4 h-4" /> Lempar Dadu {state.lastDie ? `(Terakhir: ${state.lastDie})` : ''}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* LUDO */}
            {gameType === 'ludo' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {players.map((p, idx) => (
                    <div
                      key={`${p.id}-${idx}`}
                      className={`p-3.5 rounded-lg border ${
                        state.turnIdx === idx && state.status === 'playing'
                          ? 'bg-[#172126] border-[#C29B5E]/60'
                          : 'bg-[#0B1114] border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="w-3.5 h-3.5 rounded-full" style={{ backgroundColor: p.color }} />
                          <span className="text-sm font-semibold text-white">{p.name}</span>
                        </div>
                        <span className="text-xs font-mono text-slate-400">
                          {state.turnIdx === idx ? 'Giliran' : ''}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        {(p.tokens || []).map((t: number, ti: number) => (
                          <div
                            key={ti}
                            className="flex-1 px-2.5 py-2 rounded-md bg-[#11191D] border border-slate-800 text-xs font-mono text-slate-200 flex items-center justify-between"
                          >
                            <span>Bidak {ti + 1}</span>
                            <span className="text-[#2DD4BF] font-bold">
                              {t === -1 ? 'HOME' : t === 56 ? 'FINISH' : `${t}/56`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                {state.status === 'playing' && !isClosed && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        chessAudio.dice(muted);
                        void onAction('roll', { viewerId, tokenIdx: 0 });
                      }}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold cursor-pointer"
                    >
                      <Dices className="w-4 h-4" /> Lempar (Bidak 1)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        chessAudio.dice(muted);
                        void onAction('roll', { viewerId, tokenIdx: 1 });
                      }}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-white text-sm font-medium cursor-pointer"
                    >
                      <Dices className="w-4 h-4" /> Lempar (Bidak 2)
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* MONOPOLI */}
            {gameType === 'monopoli' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2">
                  {(state.tiles || []).map((t: Record<string, any>, idx: number) => {
                    const here = players.filter((p) => (p.pos || 0) === idx);
                    const owner = players.find((p) => p.id === t.ownerId);
                    return (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-800 bg-[#0B1114] p-2 space-y-1 min-h-[72px]"
                        style={{
                          borderTopWidth: t.groupColor ? 3 : 1,
                          borderTopColor: t.groupColor || undefined,
                        }}
                      >
                        <p className="text-[11px] font-semibold text-slate-100 truncate">{t.name}</p>
                        <p className="text-[10px] font-mono text-slate-400">
                          {t.price ? `Rp${t.price}` : t.sub || ''}
                        </p>
                        {owner && (
                          <p className="text-[10px] truncate" style={{ color: owner.color }}>
                            Milik: {owner.name}
                          </p>
                        )}
                        {here.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {here.map((p, hi) => (
                              <span
                                key={hi}
                                className="w-4 h-4 rounded-full text-[9px] font-bold text-white flex items-center justify-center"
                                style={{ backgroundColor: p.color }}
                              >
                                {String(p.name || 'P').slice(0, 1).toUpperCase()}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {state.status === 'playing' && !isClosed && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    {state.pendingBuy ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void onAction('buy', { viewerId })}
                          className="px-5 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold cursor-pointer"
                        >
                          Beli Properti
                        </button>
                        <button
                          type="button"
                          onClick={() => void onAction('skip', { viewerId })}
                          className="px-5 py-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 text-sm font-medium cursor-pointer"
                        >
                          Lewati
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          chessAudio.dice(muted);
                          void onAction('roll', { viewerId });
                        }}
                        className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold cursor-pointer"
                      >
                        <Dices className="w-4 h-4" /> Lempar 2 Dadu
                      </button>
                    )}
                    <span className="text-xs font-mono text-slate-400 ml-2">
                      Pot Bebas: Rp{state.freePot || 0}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* UNO */}
            {gameType === 'uno' && (
              <div className="rounded-xl bg-[#0F3D2E] border border-[#C29B5E]/35 p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-center gap-6">
                  <div className="text-center space-y-1">
                    <p className="text-[11px] text-emerald-100/75">Kartu Meja</p>
                    <div
                      className="w-24 h-36 rounded-xl border-2 border-white/80 shadow-xl flex flex-col items-center justify-center text-white font-display font-bold text-3xl"
                      style={{ backgroundColor: UNO_COLOR_HEX[state.topCard?.color] || '#1E293B' }}
                    >
                      {state.topCard?.value || '-'}
                    </div>
                  </div>
                  <div className="space-y-2 text-sm text-emerald-50">
                    <p>
                      Warna aktif:{' '}
                      <strong className="font-mono">{UNO_COLOR_NAME[state.currentColor] || state.currentColor}</strong>
                    </p>
                    <p>Giliran: <strong>{activePlayer?.name || '-'}</strong></p>
                    {state.status === 'playing' && !isClosed && (
                      <button
                        type="button"
                        onClick={() => void onAction('draw_card', { viewerId })}
                        className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold text-white cursor-pointer"
                      >
                        + Ambil 1 Kartu
                      </button>
                    )}
                  </div>
                </div>

                {/* Wild color picker */}
                {wildPickIdx !== null && (
                  <div className="flex items-center justify-center gap-2 bg-black/40 p-3 rounded-xl">
                    <span className="text-xs text-white mr-2">Pilih warna Wild:</span>
                    {(['R', 'Y', 'G', 'B'] as const).map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => {
                          const ci = wildPickIdx;
                          setWildPickIdx(null);
                          void onAction('play_card', { cardIdx: ci, color: col, viewerId });
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                        style={{ backgroundColor: UNO_COLOR_HEX[col] }}
                      >
                        {UNO_COLOR_NAME[col]}
                      </button>
                    ))}
                  </div>
                )}

                {/* My private hand */}
                <div className="space-y-2">
                  <p className="text-xs text-emerald-100/80 text-center">
                    Kartu Kamu ({myPlayer?.hand?.length || 0})
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {(myPlayer?.hand || []).map((c: { color: string; value: string }, idx: number) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          if (c.color === 'W') setWildPickIdx(idx);
                          else void onAction('play_card', { cardIdx: idx, viewerId });
                        }}
                        className="w-14 h-22 sm:w-16 sm:h-24 rounded-lg border-2 border-white/85 shadow-lg text-white font-display font-bold text-lg sm:text-xl flex items-center justify-center transition-transform hover:-translate-y-2 active:scale-95 cursor-pointer"
                        style={{ backgroundColor: UNO_COLOR_HEX[c.color] || '#1E293B' }}
                      >
                        {c.value}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* POKER */}
            {gameType === 'poker' && (
              <div className="rounded-xl bg-[#0F5132] border-4 border-[#3E2723] p-5 space-y-5 shadow-inner">
                <div className="flex items-center justify-between text-xs text-emerald-100/85 font-mono">
                  <span>Stage: {String(state.stage || 'preflop').toUpperCase()}</span>
                  <span>POT: {state.pot || 0} chip</span>
                  <span>Bet: {state.currentBet || 0}</span>
                </div>

                {/* Community Cards */}
                <div className="flex justify-center gap-2 min-h-[88px] items-center">
                  {(state.community || []).length === 0 ? (
                    <span className="text-xs text-emerald-100/60">Belum ada kartu meja (Preflop)</span>
                  ) : (
                    (state.community || []).map((c: { rank: string; suit: string }, i: number) => {
                      const isRed = c.suit === 'H' || c.suit === 'D';
                      return (
                        <div
                          key={i}
                          className={`w-14 h-20 rounded-lg bg-white border border-slate-300 shadow-lg flex flex-col items-center justify-center font-bold ${
                            isRed ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          <span className="text-lg leading-none">{c.rank}</span>
                          <span className="text-xl leading-none">{SUIT_SYMBOL[c.suit] || c.suit}</span>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* My Private Hole Cards */}
                {myPlayer && (
                  <div className="text-center space-y-2">
                    <p className="text-xs text-emerald-100/80">
                      Kartu Kamu · Chip: <strong className="font-mono">{myPlayer.chips}</strong>
                    </p>
                    <div className="flex justify-center gap-2">
                      {(myPlayer.hand || []).map((c: { rank: string; suit: string }, i: number) => {
                        const isRed = c.suit === 'H' || c.suit === 'D';
                        return (
                          <div
                            key={i}
                            className={`w-14 h-20 rounded-lg bg-white border border-slate-300 shadow-lg flex flex-col items-center justify-center font-bold ${
                              isRed ? 'text-red-600' : 'text-slate-900'
                            }`}
                          >
                            <span className="text-lg leading-none">{c.rank}</span>
                            <span className="text-xl leading-none">{SUIT_SYMBOL[c.suit] || c.suit}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {state.status === 'playing' && !isClosed && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onAction('check', { viewerId })}
                      className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
                    >
                      Check
                    </button>
                    <button
                      type="button"
                      onClick={() => void onAction('call', { viewerId })}
                      className="px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold cursor-pointer"
                    >
                      Call
                    </button>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={10}
                        step={10}
                        value={raiseAmt}
                        onChange={(e) => setRaiseAmt(Number(e.target.value) || 20)}
                        className="w-16 px-2 py-1.5 rounded-lg bg-black/35 border border-white/25 text-xs font-mono text-white text-center"
                      />
                      <button
                        type="button"
                        onClick={() => void onAction('raise', { amount: raiseAmt, viewerId })}
                        className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Raise
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onAction('allin', { viewerId })}
                      className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      All-In
                    </button>
                    <button
                      type="button"
                      onClick={() => void onAction('fold', { viewerId })}
                      className="px-4 py-2 rounded-lg border border-white/30 hover:bg-white/10 text-white text-xs font-medium cursor-pointer"
                    >
                      Fold
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Side Panel: Players & Live Log */}
      <aside className="lg:col-span-4 space-y-4">
        <div className="rounded-xl border border-slate-800 bg-[#11191D] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Pemain ({players.length})</h3>
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
          <div className="space-y-2">
            {players.map((p, idx) => (
              <div
                key={`${p.id}-${idx}`}
                className={`px-3 py-2 rounded-lg border flex items-center justify-between text-xs ${
                  state.turnIdx === idx && state.status === 'playing'
                    ? 'bg-[#172126] border-[#C29B5E]/60 text-white'
                    : 'bg-[#0B1114] border-slate-800 text-slate-300'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color || '#2DD4BF' }} />
                  <span className="truncate font-medium">{p.name}</span>
                </div>
                <span className="font-mono text-slate-400 tabular-nums shrink-0">
                  {gameType === 'monopoli' && `Rp${p.money ?? 1000}`}
                  {gameType === 'poker' && `${p.chips ?? 0}${p.folded ? ' · FOLD' : ''}`}
                  {gameType === 'uno' && `${p.handCount ?? p.hand?.length ?? 0} kartu`}
                  {gameType === 'ulartangga' && `#${p.pos ?? 1}`}
                  {gameType === 'ludo' && (p.tokens ? p.tokens.filter((t: number) => t === 56).length + '/2' : '-')}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#11191D] p-4 space-y-2">
          <p className="text-xs font-medium text-slate-300">Riwayat Permainan</p>
          <div className="max-h-60 overflow-y-auto space-y-1.5 text-xs text-slate-400">
            {logs.length === 0 ? (
              <p className="text-slate-500">Belum ada aksi.</p>
            ) : (
              logs.map((line, i) => (
                <p key={i} className="leading-snug border-b border-slate-800/60 pb-1.5 last:border-0">
                  {line}
                </p>
              ))
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
