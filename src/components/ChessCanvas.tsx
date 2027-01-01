import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Chess, type Square, type PieceSymbol, type Color } from 'chess.js';

export type BoardThemeKey = 'walnut' | 'emerald' | 'obsidian';

export interface BoardTheme {
  key: BoardThemeKey;
  label: string;
  light: string;
  dark: string;
  frameOuter: string;
  frameInner: string;
  brass: string;
  coordOnLight: string;
  coordOnDark: string;
  lastLight: string;
  lastDark: string;
  selectOverlay: string;
}

export const BOARD_THEMES: Record<BoardThemeKey, BoardTheme> = {
  walnut: {
    key: 'walnut',
    label: 'Walnut & Maple',
    light: '#EADDC7',
    dark: '#8C6239',
    frameOuter: '#2A1B11',
    frameInner: '#3E291A',
    brass: '#C29B5E',
    coordOnLight: '#734F2C',
    coordOnDark: '#EADDC7',
    lastLight: 'rgba(222, 184, 72, 0.48)',
    lastDark: 'rgba(222, 184, 72, 0.38)',
    selectOverlay: 'rgba(45, 212, 191, 0.36)',
  },
  emerald: {
    key: 'emerald',
    label: 'Emerald Club',
    light: '#EEEDD2',
    dark: '#4B7B5B',
    frameOuter: '#17281F',
    frameInner: '#233A2E',
    brass: '#A7C4B5',
    coordOnLight: '#3F694E',
    coordOnDark: '#EEEDD2',
    lastLight: 'rgba(234, 199, 77, 0.46)',
    lastDark: 'rgba(234, 199, 77, 0.36)',
    selectOverlay: 'rgba(45, 212, 191, 0.36)',
  },
  obsidian: {
    key: 'obsidian',
    label: 'Obsidian Slate',
    light: '#CBD5E1',
    dark: '#3D4F63',
    frameOuter: '#11191D',
    frameInner: '#1E293B',
    brass: '#2DD4BF',
    coordOnLight: '#334155',
    coordOnDark: '#CBD5E1',
    lastLight: 'rgba(45, 212, 191, 0.32)',
    lastDark: 'rgba(45, 212, 191, 0.28)',
    selectOverlay: 'rgba(212, 163, 89, 0.42)',
  },
};

interface LastMoveInfo {
  from: string;
  to: string;
  flags?: string;
  color?: Color;
  piece?: PieceSymbol;
  captured?: PieceSymbol | null;
  ts?: number;
}

interface ChessCanvasProps {
  fen: string;
  orientation?: 'w' | 'b';
  themeKey?: BoardThemeKey;
  lastMove?: LastMoveInfo | null;
  checkSquare?: string | null;
  canInteract: boolean;
  allowedColor?: 'w' | 'b' | 'both';
  onMove: (from: string, to: string, promotion?: string) => void;
}

interface ActiveAnim {
  piece: PieceSymbol;
  color: Color;
  fromFile: number;
  fromRank: number;
  toFile: number;
  toRank: number;
  startTime: number;
  duration: number;
}

interface DragState {
  piece: PieceSymbol;
  color: Color;
  fromSq: string;
  pointerX: number;
  pointerY: number;
  active: boolean;
}

const FILES = 'abcdefgh';
const ANIM_MS = 235;

function sqToCoords(sq: string): { file: number; rank: number } {
  const file = FILES.indexOf(sq[0]);
  const rank = Number(sq[1]) - 1; // 0 = rank 1, 7 = rank 8
  return { file, rank };
}

function coordsToSq(file: number, rank: number): string {
  return `${FILES[file]}${rank + 1}`;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Draw sculpted Staunton-inspired vector chess pieces cleanly on Canvas 2D.
 * Normalized to a 100x100 bounding box centered at (50, 50).
 */
function drawStauntonPiece(
  ctx: CanvasRenderingContext2D,
  type: PieceSymbol,
  color: Color,
  cx: number,
  cy: number,
  size: number,
  lift = 0
) {
  ctx.save();
  const scaleFactor = (size / 100) * (1 + lift * 0.11);
  ctx.translate(cx, cy - lift * size * 0.12);

  // Soft grounded contact shadow
  ctx.save();
  ctx.translate(size * (0.02 + lift * 0.05), size * (0.06 + lift * 0.11));
  ctx.scale(scaleFactor, scaleFactor);
  ctx.beginPath();
  ctx.ellipse(0, 34, 27 + lift * 3, 9.5 + lift * 1.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = lift > 0.05 ? `rgba(10, 8, 6, ${0.34 - lift * 0.08})` : 'rgba(10, 8, 6, 0.28)';
  ctx.fill();
  ctx.restore();

  ctx.scale(scaleFactor, scaleFactor);
  ctx.translate(-50, -50);

  // Piece materials: warm ivory vs rich smoked ebony
  const grad = ctx.createLinearGradient(22, 16, 78, 86);
  if (color === 'w') {
    grad.addColorStop(0, '#FFFDF7');
    grad.addColorStop(0.55, '#F0E6D2');
    grad.addColorStop(1, '#CFC0A6');
  } else {
    grad.addColorStop(0, '#4B443E');
    grad.addColorStop(0.45, '#2A2521');
    grad.addColorStop(1, '#14110F');
  }
  const stroke = color === 'w' ? '#2C2017' : '#D9CCB8';
  const detail = color === 'w' ? '#5C4634' : '#CFC2AE';
  ctx.fillStyle = grad;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = color === 'w' ? 3.2 : 2.3;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawBase = (halfW = 28) => {
    ctx.beginPath();
    ctx.moveTo(50 - halfW, 84);
    ctx.quadraticCurveTo(50, 90, 50 + halfW, 84);
    ctx.lineTo(50 + halfW - 3, 76);
    ctx.quadraticCurveTo(50, 72, 50 - halfW + 3, 76);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };

  if (type === 'p') {
    drawBase(25);
    ctx.beginPath();
    ctx.moveTo(30, 77);
    ctx.quadraticCurveTo(37, 62, 41, 47);
    ctx.lineTo(59, 47);
    ctx.quadraticCurveTo(63, 62, 70, 77);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Collar
    ctx.beginPath();
    ctx.ellipse(50, 46, 13, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Head
    ctx.beginPath();
    ctx.arc(50, 31, 13.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Specular highlight
    ctx.beginPath();
    ctx.arc(45.5, 26, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = color === 'w' ? 'rgba(255,255,255,0.68)' : 'rgba(255,248,232,0.16)';
    ctx.fill();
  } else if (type === 'r') {
    drawBase(29);
    // Tower body
    ctx.beginPath();
    ctx.moveTo(28, 76);
    ctx.lineTo(33, 38);
    ctx.lineTo(67, 38);
    ctx.lineTo(72, 76);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Battlements
    ctx.beginPath();
    ctx.moveTo(24, 38);
    ctx.lineTo(24, 19);
    ctx.lineTo(34, 19);
    ctx.lineTo(34, 27);
    ctx.lineTo(43, 27);
    ctx.lineTo(43, 19);
    ctx.lineTo(57, 19);
    ctx.lineTo(57, 27);
    ctx.lineTo(66, 27);
    ctx.lineTo(66, 19);
    ctx.lineTo(76, 19);
    ctx.lineTo(76, 38);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Architectural masonry accents
    ctx.strokeStyle = detail;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(32, 43);
    ctx.lineTo(68, 43);
    ctx.moveTo(30, 68);
    ctx.lineTo(70, 68);
    ctx.stroke();
  } else if (type === 'n') {
    drawBase(29);
    ctx.beginPath();
    ctx.moveTo(28, 77);
    ctx.quadraticCurveTo(28, 56, 40, 44);
    ctx.quadraticCurveTo(28, 46, 22, 50);
    ctx.quadraticCurveTo(18, 44, 24, 36);
    ctx.lineTo(36, 25);
    ctx.lineTo(34, 14);
    ctx.lineTo(47, 21);
    ctx.quadraticCurveTo(64, 18, 72, 34);
    ctx.quadraticCurveTo(78, 52, 70, 77);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Mane contour
    ctx.strokeStyle = detail;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(49, 25);
    ctx.quadraticCurveTo(65, 34, 62, 68);
    ctx.stroke();

    // Eye
    ctx.fillStyle = detail;
    ctx.beginPath();
    ctx.arc(38, 32, 2.8, 0, Math.PI * 2);
    ctx.fill();
    // Nostril
    ctx.beginPath();
    ctx.arc(24, 43, 1.9, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'b') {
    drawBase(28);
    ctx.beginPath();
    ctx.moveTo(30, 77);
    ctx.quadraticCurveTo(37, 63, 41, 52);
    ctx.lineTo(59, 52);
    ctx.quadraticCurveTo(63, 63, 70, 77);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Collar ring
    ctx.beginPath();
    ctx.ellipse(50, 51, 14, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Mitre dome
    ctx.beginPath();
    ctx.moveTo(50, 15);
    ctx.bezierCurveTo(68, 25, 67, 44, 58, 50);
    ctx.lineTo(42, 50);
    ctx.bezierCurveTo(33, 44, 32, 25, 50, 15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Finial knob
    ctx.beginPath();
    ctx.arc(50, 14, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Diagonal sash slit
    ctx.strokeStyle = detail;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(57, 27);
    ctx.lineTo(46, 39);
    ctx.stroke();
  } else if (type === 'q') {
    drawBase(31);
    // Flowing royal body
    ctx.beginPath();
    ctx.moveTo(27, 77);
    ctx.quadraticCurveTo(31, 61, 34, 49);
    ctx.lineTo(66, 49);
    ctx.quadraticCurveTo(69, 61, 73, 77);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crown points
    ctx.beginPath();
    ctx.moveTo(31, 50);
    ctx.lineTo(18, 27);
    ctx.lineTo(35, 41);
    ctx.lineTo(36, 20);
    ctx.lineTo(45, 39);
    ctx.lineTo(50, 16);
    ctx.lineTo(55, 39);
    ctx.lineTo(64, 20);
    ctx.lineTo(65, 41);
    ctx.lineTo(82, 27);
    ctx.lineTo(69, 50);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crown pearls
    const pearls = [[18, 25], [36, 18], [50, 14], [64, 18], [82, 25]];
    for (const [px, py] of pearls) {
      ctx.beginPath();
      ctx.arc(px, py, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Band
    ctx.strokeStyle = detail;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(32, 53);
    ctx.quadraticCurveTo(50, 57, 68, 53);
    ctx.stroke();
  } else if (type === 'k') {
    drawBase(31);
    // Cross finial
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(50, 8);
    ctx.lineTo(50, 26);
    ctx.moveTo(42, 15);
    ctx.lineTo(58, 15);
    ctx.stroke();

    // Imperial body
    ctx.beginPath();
    ctx.moveTo(27, 77);
    ctx.quadraticCurveTo(30, 58, 34, 48);
    ctx.lineTo(66, 48);
    ctx.quadraticCurveTo(70, 58, 73, 77);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Lobes
    ctx.beginPath();
    ctx.moveTo(34, 50);
    ctx.bezierCurveTo(18, 42, 18, 25, 34, 24);
    ctx.quadraticCurveTo(45, 24, 50, 34);
    ctx.quadraticCurveTo(55, 24, 66, 24);
    ctx.bezierCurveTo(82, 25, 82, 42, 66, 50);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Collar & center arch
    ctx.strokeStyle = detail;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(50, 34);
    ctx.lineTo(50, 51);
    ctx.moveTo(33, 52);
    ctx.quadraticCurveTo(50, 56, 67, 52);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Create a cached procedural wood-grain / stone overlay canvas for warm board tactility.
 */
function buildGrainCanvas(size: number, themeKey: BoardThemeKey): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  ctx.clearRect(0, 0, size, size);
  const alpha = themeKey === 'obsidian' ? 0.025 : 0.055;
  for (let y = 0; y < size; y += 2) {
    const wave = Math.sin(y * 0.14) * 0.5 + Math.cos(y * 0.037) * 0.5;
    ctx.fillStyle = wave > 0 ? `rgba(255,245,225,${alpha * wave})` : `rgba(20,12,6,${alpha * -wave})`;
    ctx.fillRect(0, y, size, 1.5);
  }
  return c;
}

export function ChessCanvas({
  fen,
  orientation = 'w',
  themeKey = 'walnut',
  lastMove = null,
  checkSquare = null,
  canInteract,
  allowedColor = 'both',
  onMove,
}: ChessCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const grainRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);

  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [legalTargets, setLegalTargets] = useState<Array<{ to: string; isCapture: boolean; isPromo: boolean }>>([]);
  const [promoPending, setPromoPending] = useState<{ from: string; to: string; color: Color } | null>(null);
  const [hoverSq, setHoverSq] = useState<string | null>(null);

  const animsRef = useRef<ActiveAnim[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const prevLastMoveTsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const theme = BOARD_THEMES[themeKey] || BOARD_THEMES.walnut;
  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  // Clear selection when turn/fen changes
  useEffect(() => {
    setSelectedSq(null);
    setLegalTargets([]);
    setPromoPending(null);
  }, [fen]);

  // Trigger smooth sliding animation whenever a new lastMove arrives (own, opponent SSE, or AI!)
  useEffect(() => {
    if (!lastMove || !lastMove.from || !lastMove.to) return;
    const marker = lastMove.ts || 0;
    if (prevLastMoveTsRef.current === marker) return;
    const wasFirstMount = prevLastMoveTsRef.current === null;
    prevLastMoveTsRef.current = marker;
    if (wasFirstMount) return;

    const now = performance.now();
    const { file: ff, rank: fr } = sqToCoords(lastMove.from);
    const { file: tf, rank: tr } = sqToCoords(lastMove.to);
    const pieceType: PieceSymbol = lastMove.piece || chess.get(lastMove.to as Square)?.type || 'p';
    const pieceColor: Color = lastMove.color || chess.get(lastMove.to as Square)?.color || 'w';

    const nextAnims: ActiveAnim[] = [
      {
        piece: pieceType,
        color: pieceColor,
        fromFile: ff,
        fromRank: fr,
        toFile: tf,
        toRank: tr,
        startTime: now,
        duration: ANIM_MS,
      },
    ];

    // Also animate rook during castling!
    if (lastMove.flags && (lastMove.flags.includes('k') || lastMove.flags.includes('q'))) {
      const rankIdx = pieceColor === 'w' ? 0 : 7;
      if (lastMove.flags.includes('k')) {
        nextAnims.push({
          piece: 'r',
          color: pieceColor,
          fromFile: 7,
          fromRank: rankIdx,
          toFile: 5,
          toRank: rankIdx,
          startTime: now,
          duration: ANIM_MS + 20,
        });
      } else {
        nextAnims.push({
          piece: 'r',
          color: pieceColor,
          fromFile: 0,
          fromRank: rankIdx,
          toFile: 3,
          toRank: rankIdx,
          startTime: now,
          duration: ANIM_MS + 20,
        });
      }
    }

    animsRef.current = nextAnims;
  }, [lastMove, chess]);

  const boardToCanvas = useCallback(
    (file: number, rank: number, boardPx: number, pad: number) => {
      const sqSize = boardPx / 8;
      const col = orientation === 'w' ? file : 7 - file;
      const row = orientation === 'w' ? 7 - rank : rank;
      return { x: pad + col * sqSize, y: pad + row * sqSize, sqSize };
    },
    [orientation]
  );

  const pointerToSquare = useCallback(
    (clientX: number, clientY: number): { sq: string | null; x: number; y: number } => {
      const canvas = canvasRef.current;
      if (!canvas) return { sq: null, x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const pad = rect.width * 0.032;
      const boardPx = rect.width - pad * 2;
      const col = Math.floor((x - pad) / (boardPx / 8));
      const row = Math.floor((y - pad) / (boardPx / 8));
      if (col < 0 || col > 7 || row < 0 || row > 7) return { sq: null, x, y };
      const file = orientation === 'w' ? col : 7 - col;
      const rank = orientation === 'w' ? 7 - row : row;
      return { sq: coordsToSq(file, rank), x, y };
    },
    [orientation]
  );

  const drawFrame = useCallback(
    (now: number) => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;

      const cssSize = Math.floor(Math.min(wrap.clientWidth || 560, 660));
      if (cssSize < 120) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.floor(cssSize * dpr) || canvas.height !== Math.floor(cssSize * dpr)) {
        canvas.width = Math.floor(cssSize * dpr);
        canvas.height = Math.floor(cssSize * dpr);
        canvas.style.width = `${cssSize}px`;
        canvas.style.height = `${cssSize}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const pad = cssSize * 0.032;
      const boardPx = cssSize - pad * 2;
      const sqSize = boardPx / 8;

      // Outer wooden / obsidian bevel frame
      const frameGrad = ctx.createLinearGradient(0, 0, cssSize, cssSize);
      frameGrad.addColorStop(0, theme.frameInner);
      frameGrad.addColorStop(1, theme.frameOuter);
      ctx.fillStyle = frameGrad;
      ctx.beginPath();
      ctx.roundRect(0, 0, cssSize, cssSize, 12);
      ctx.fill();

      // Hairline brass inlay around the 8x8 board
      ctx.strokeStyle = theme.brass;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad - 2, pad - 2, boardPx + 4, boardPx + 4);
      ctx.globalAlpha = 1;

      // Prune completed animations
      animsRef.current = animsRef.current.filter((a) => now - a.startTime < a.duration);
      const activeDestSet = new Set(animsRef.current.map((a) => coordsToSq(a.toFile, a.toRank)));
      const dragFrom = dragRef.current?.active ? dragRef.current.fromSq : null;

      // Draw 64 squares
      for (let rank = 0; rank < 8; rank++) {
        for (let file = 0; file < 8; file++) {
          const { x, y } = boardToCanvas(file, rank, boardPx, pad);
          const isLight = (file + rank) % 2 === 1;
          const sq = coordsToSq(file, rank);

          ctx.fillStyle = isLight ? theme.light : theme.dark;
          ctx.fillRect(x, y, sqSize, sqSize);

          // Last move highlight
          if (lastMove && (lastMove.from === sq || lastMove.to === sq)) {
            ctx.fillStyle = isLight ? theme.lastLight : theme.lastDark;
            ctx.fillRect(x, y, sqSize, sqSize);
          }

          // Selected square highlight
          if (selectedSq === sq) {
            ctx.fillStyle = theme.selectOverlay;
            ctx.fillRect(x, y, sqSize, sqSize);
          }

          // Subtle hover border when interacting
          if (canInteract && hoverSq === sq && !selectedSq) {
            ctx.strokeStyle = 'rgba(255,255,255,0.28)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 1, y + 1, sqSize - 2, sqSize - 2);
          }

          // King in check radial crimson glow
          if (checkSquare === sq) {
            const rad = ctx.createRadialGradient(
              x + sqSize / 2,
              y + sqSize / 2,
              sqSize * 0.08,
              x + sqSize / 2,
              y + sqSize / 2,
              sqSize * 0.62
            );
            rad.addColorStop(0, 'rgba(220, 38, 38, 0.85)');
            rad.addColorStop(0.55, 'rgba(220, 38, 38, 0.35)');
            rad.addColorStop(1, 'rgba(220, 38, 38, 0)');
            ctx.fillStyle = rad;
            ctx.fillRect(x, y, sqSize, sqSize);
          }
        }
      }

      // Overlay subtle procedural wood/stone grain for salon tactility
      const grainKey = `${themeKey}-${Math.round(boardPx)}`;
      if (!grainRef.current || grainRef.current.key !== grainKey) {
        grainRef.current = { key: grainKey, canvas: buildGrainCanvas(Math.max(64, Math.round(boardPx)), themeKey) };
      }
      ctx.drawImage(grainRef.current.canvas, pad, pad, boardPx, boardPx);

      // Subtle inner vignette shadow for depth
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 3;
      ctx.strokeRect(pad + 1, pad + 1, boardPx - 2, boardPx - 2);

      // Coordinates inside outer rank/file squares
      ctx.font = `700 ${Math.max(9, Math.round(sqSize * 0.17))}px "JetBrains Mono", ui-monospace, monospace`;
      for (let i = 0; i < 8; i++) {
        // Rank labels on left column
        const rankIdx = orientation === 'w' ? 7 - i : i;
        const fileForRank = orientation === 'w' ? 0 : 7;
        const { x: rx, y: ry } = boardToCanvas(fileForRank, rankIdx, boardPx, pad);
        const isLightR = (fileForRank + rankIdx) % 2 === 1;
        ctx.fillStyle = isLightR ? theme.coordOnLight : theme.coordOnDark;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(String(rankIdx + 1), rx + 4, ry + 3);

        // File labels on bottom row
        const fileIdx = orientation === 'w' ? i : 7 - i;
        const rankForFile = orientation === 'w' ? 0 : 7;
        const { x: fx, y: fy } = boardToCanvas(fileIdx, rankForFile, boardPx, pad);
        const isLightF = (fileIdx + rankForFile) % 2 === 1;
        ctx.fillStyle = isLightF ? theme.coordOnLight : theme.coordOnDark;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(FILES[fileIdx], fx + sqSize - 4, fy + sqSize - 2.5);
      }

      // Draw legal move hints (under pieces)
      for (const target of legalTargets) {
        const { file, rank } = sqToCoords(target.to);
        const { x, y } = boardToCanvas(file, rank, boardPx, pad);
        const cx = x + sqSize / 2;
        const cy = y + sqSize / 2;
        if (target.isCapture) {
          ctx.beginPath();
          ctx.arc(cx, cy, sqSize * 0.43, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(20, 24, 28, 0.34)';
          ctx.lineWidth = Math.max(3, sqSize * 0.08);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, sqSize * 0.16, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(20, 24, 28, 0.28)';
          ctx.fill();
        }
      }

      // Draw static pieces (skipping dragged or animating destination pieces)
      const boardMatrix = chess.board();
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const piece = boardMatrix[r][c];
          if (!piece) continue;
          const rank = 7 - r;
          const file = c;
          const sq = coordsToSq(file, rank);
          if (dragFrom === sq || activeDestSet.has(sq)) continue;

          const { x, y } = boardToCanvas(file, rank, boardPx, pad);
          drawStauntonPiece(ctx, piece.type, piece.color, x + sqSize / 2, y + sqSize / 2, sqSize * 0.88, 0);
        }
      }

      // Draw gliding animated pieces (ease-out cubic + subtle arc lift!)
      for (const anim of animsRef.current) {
        const rawT = Math.min(1, Math.max(0, (now - anim.startTime) / anim.duration));
        const t = easeOutCubic(rawT);
        const lift = Math.sin(rawT * Math.PI) * 0.85;
        const fromPt = boardToCanvas(anim.fromFile, anim.fromRank, boardPx, pad);
        const toPt = boardToCanvas(anim.toFile, anim.toRank, boardPx, pad);
        const cx = fromPt.x + (toPt.x - fromPt.x) * t + sqSize / 2;
        const cy = fromPt.y + (toPt.y - fromPt.y) * t + sqSize / 2;
        drawStauntonPiece(ctx, anim.piece, anim.color, cx, cy, sqSize * 0.88, lift);
      }

      // Draw actively dragged piece on top
      if (dragRef.current && dragRef.current.active) {
        drawStauntonPiece(
          ctx,
          dragRef.current.piece,
          dragRef.current.color,
          dragRef.current.pointerX,
          dragRef.current.pointerY,
          sqSize * 0.96,
          1.1
        );
      }

      ctx.restore();

      // Keep RAF running only while animating or dragging (energy efficient!)
      if (animsRef.current.length > 0 || dragRef.current?.active) {
        rafRef.current = window.requestAnimationFrame(drawFrame);
      } else {
        rafRef.current = null;
      }
    },
    [boardToCanvas, canInteract, checkSquare, chess, hoverSq, lastMove, legalTargets, orientation, selectedSq, theme, themeKey]
  );

  const scheduleDraw = useCallback(() => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(drawFrame);
    }
  }, [drawFrame]);

  useEffect(() => {
    scheduleDraw();
  }, [fen, orientation, themeKey, selectedSq, legalTargets, hoverSq, lastMove, checkSquare, scheduleDraw]);

  useEffect(() => {
    const onResize = () => scheduleDraw();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scheduleDraw]);

  const canMovePiece = useCallback(
    (pieceColor: Color) => {
      if (!canInteract) return false;
      if (chess.turn() !== pieceColor) return false;
      if (allowedColor !== 'both' && allowedColor !== pieceColor) return false;
      return true;
    },
    [allowedColor, canInteract, chess]
  );

  const selectSquare = useCallback(
    (sq: string) => {
      const piece = chess.get(sq as Square);
      if (!piece || !canMovePiece(piece.color)) {
        setSelectedSq(null);
        setLegalTargets([]);
        return false;
      }
      const moves = chess.moves({ square: sq as Square, verbose: true });
      setSelectedSq(sq);
      setLegalTargets(
        moves.map((m) => ({
          to: m.to,
          isCapture: Boolean(m.captured),
          isPromo: Boolean(m.promotion),
        }))
      );
      return true;
    },
    [canMovePiece, chess]
  );

  const attemptMove = useCallback(
    (from: string, to: string) => {
      const target = legalTargets.find((t) => t.to === to);
      if (!target) {
        const piece = chess.get(to as Square);
        if (piece && canMovePiece(piece.color)) {
          selectSquare(to);
        } else {
          setSelectedSq(null);
          setLegalTargets([]);
        }
        return false;
      }
      if (target.isPromo) {
        setPromoPending({ from, to, color: chess.turn() });
        setSelectedSq(null);
        setLegalTargets([]);
        return true;
      }
      setSelectedSq(null);
      setLegalTargets([]);
      onMove(from, to);
      return true;
    },
    [canMovePiece, chess, legalTargets, onMove, selectSquare]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canInteract || promoPending) return;
    const { sq, x, y } = pointerToSquare(e.clientX, e.clientY);
    if (!sq) return;

    if (selectedSq && selectedSq !== sq) {
      const moved = attemptMove(selectedSq, sq);
      if (moved) return;
    }

    const piece = chess.get(sq as Square);
    if (piece && canMovePiece(piece.color)) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      selectSquare(sq);
      dragRef.current = {
        piece: piece.type,
        color: piece.color,
        fromSq: sq,
        pointerX: x,
        pointerY: y,
        active: true,
      };
      scheduleDraw();
    } else {
      setSelectedSq(null);
      setLegalTargets([]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { sq, x, y } = pointerToSquare(e.clientX, e.clientY);
    if (dragRef.current?.active) {
      dragRef.current.pointerX = x;
      dragRef.current.pointerY = y;
      scheduleDraw();
    } else if (sq !== hoverSq) {
      setHoverSq(sq);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current?.active) return;
    const drag = dragRef.current;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);

    const { sq } = pointerToSquare(e.clientX, e.clientY);
    if (sq && sq !== drag.fromSq) {
      attemptMove(drag.fromSq, sq);
    } else {
      scheduleDraw();
    }
  };

  return (
    <div ref={wrapRef} className="relative w-full max-w-[640px] mx-auto select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoverSq(null);
          if (dragRef.current) {
            dragRef.current = null;
            scheduleDraw();
          }
        }}
        className={`block w-full rounded-xl shadow-[0_22px_50px_-18px_rgba(0,0,0,0.72)] touch-none ${
          canInteract ? 'cursor-pointer' : 'cursor-default'
        }`}
        aria-label="Papan Catur Interaktif"
      />

      {/* Promotion Picker Overlay */}
      {promoPending && (
        <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px] rounded-xl flex items-center justify-center p-4 z-10">
          <div className="bg-[#141B1F] border border-[#C29B5E]/60 rounded-xl p-4 shadow-2xl space-y-3 text-center">
            <p className="text-xs font-medium text-[#EADDC7]">Pilih Promosi Pion</p>
            <div className="flex items-center gap-2">
              {([
                { p: 'q', label: 'Menteri', glyph: promoPending.color === 'w' ? '♕' : '♛' },
                { p: 'r', label: 'Benteng', glyph: promoPending.color === 'w' ? '♖' : '♜' },
                { p: 'b', label: 'Gajah', glyph: promoPending.color === 'w' ? '♗' : '♝' },
                { p: 'n', label: 'Kuda', glyph: promoPending.color === 'w' ? '♘' : '♞' },
              ] as const).map((item) => (
                <button
                  key={item.p}
                  type="button"
                  onClick={() => {
                    const { from, to } = promoPending;
                    setPromoPending(null);
                    onMove(from, to, item.p);
                  }}
                  className="w-16 h-16 rounded-lg bg-[#2A1B11] hover:bg-[#3E291A] border border-[#C29B5E]/40 text-amber-50 flex flex-col items-center justify-center gap-0.5 transition-transform active:scale-95 cursor-pointer"
                >
                  <span className="text-2xl leading-none">{item.glyph}</span>
                  <span className="text-[10px] text-amber-100/80">{item.label}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPromoPending(null)}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
