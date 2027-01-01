'use strict';

/**
 * chessSvgRenderer.js — Crisp Neara Signature PNG snapshot for WhatsApp .catur
 * Renders a warm walnut & maple chessboard using sharp + SVG.
 */

const sharp = require('sharp');
const { Chess } = require('chess.js');

const UNICODE_PIECES = {
  wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕', wk: '♔',
  bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛', bk: '♚',
};

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function fmtClock(ms) {
  if (!ms && ms !== 0) return '∞';
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function renderChessCardPng(state, { title = 'Neara Chess', sessionUrl = '' } = {}) {
  const chess = new Chess(state.fen);
  const board = chess.board();
  const size = 64;
  const margin = 48;
  const boardPx = size * 8;
  const width = boardPx + margin * 2;
  const height = boardPx + margin * 2 + 116;
  const bx = margin;
  const by = 82;

  const lastFrom = state.lastMove?.from || '';
  const lastTo = state.lastMove?.to || '';
  const checkSq = state.checkSquare || '';

  const rects = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sqName = `${'abcdefgh'[c]}${8 - r}`;
      const isLight = (r + c) % 2 === 0;
      let fill = isLight ? '#E8DCC4' : '#8C6239';
      if (sqName === lastFrom || sqName === lastTo) fill = isLight ? '#E8D58A' : '#B89643';
      if (sqName === checkSq) fill = '#C84B31';

      const x = bx + c * size;
      const y = by + r * size;
      rects.push(`<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="${fill}"/>`);

      const piece = board[r][c];
      if (piece) {
        const glyph = UNICODE_PIECES[`${piece.color}${piece.type}`];
        const fillCol = piece.color === 'w' ? '#FFFDF7' : '#1F1A17';
        const strokeCol = piece.color === 'w' ? '#2E1E12' : '#E8DCC4';
        rects.push(
          `<text x="${x + size / 2}" y="${y + size / 2 + 16}" font-size="44" text-anchor="middle" fill="${fillCol}" stroke="${strokeCol}" stroke-width="1.2" font-family="DejaVu Sans, serif">${glyph}</text>`
        );
      }

      if (c === 0) {
        rects.push(
          `<text x="${x + 5}" y="${y + 15}" font-size="11" font-weight="700" fill="${isLight ? '#7A5430' : '#E8DCC4'}" font-family="sans-serif">${8 - r}</text>`
        );
      }
      if (r === 7) {
        rects.push(
          `<text x="${x + size - 10}" y="${y + size - 5}" font-size="11" font-weight="700" fill="${isLight ? '#7A5430' : '#E8DCC4'}" font-family="sans-serif">${'abcdefgh'[c]}</text>`
        );
      }
    }
  }

  const wName = esc(state.seats?.w?.name || 'Putih');
  const bName = esc(state.seats?.b?.name || 'Hitam');
  const tcLabel = esc(state.timeControl?.label || '3+2 Blitz');
  const wClock = state.timeControl?.initialMs ? fmtClock(state.clocks?.w) : '∞';
  const bClock = state.timeControl?.initialMs ? fmtClock(state.clocks?.b) : '∞';
  const footerInfo = state.isGameOver
    ? `${state.result} · ${esc(state.resultReason || 'Selesai')}`
    : `Giliran: ${state.turn === 'w' ? 'Putih' : 'Hitam'} · ${tcLabel}`;

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#0D1316"/>
    <rect x="${bx - 12}" y="${by - 12}" width="${boardPx + 24}" height="${boardPx + 24}" rx="10" fill="#2E1E12" stroke="#B8935A" stroke-width="2"/>
    <text x="${bx}" y="38" font-size="22" font-weight="700" fill="#F8FAFC" font-family="sans-serif">${esc(title)}</text>
    <text x="${bx}" y="60" font-size="13" fill="#CBD5E1" font-family="monospace">${bName} (${bClock})  vs  ${wName} (${wClock})</text>
    ${rects.join('\n')}
    <text x="${bx}" y="${by + boardPx + 42}" font-size="14" font-weight="600" fill="#2DD4BF" font-family="sans-serif">${footerInfo}</text>
    <text x="${bx}" y="${by + boardPx + 66}" font-size="12" fill="#94A3B8" font-family="monospace">${esc(sessionUrl || 'Main interaktif dengan canvas halus di web session Neara')}</text>
  </svg>`;

  return await sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { renderChessCardPng };
