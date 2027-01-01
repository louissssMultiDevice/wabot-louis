'use strict';

/**
 * plugins/entertainment/gameCanvas.js — Polished SVG->PNG Board Renderer (via sharp)
 * Renders rich tabletop-quality boards for: Ular Tangga, Ludo, Monopoli, UNO, and Texas Hold'em Poker.
 * Works natively on all platforms with zero native canvas binary requirements.
 */

const sharp = require('sharp');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const PLAYER_COLORS = ['#ef4444', '#2563eb', '#16a34a', '#f59e0b', '#9333ea', '#0891b2'];

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortName(name, max = 11) {
  const s = String(name || 'Player').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

function initials(name) {
  const parts = String(name || 'P').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'P').slice(0, 2).toUpperCase();
}

async function svgToPng(svg) {
  const finalSvg = await injectAppleEmojisInSvg(svg);
  return await sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

function drawGlossyToken(x, y, r, color, label, strokeColor = '#ffffff') {
  return `
    <g>
      <circle cx="${x}" cy="${y + 2.5}" r="${r}" fill="#000000" opacity="0.32"/>
      <circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="${strokeColor}" stroke-width="2.4"/>
      <ellipse cx="${x - r * 0.22}" cy="${y - r * 0.34}" rx="${r * 0.42}" ry="${r * 0.22}" fill="#ffffff" opacity="0.38" transform="rotate(-24 ${x - r * 0.22} ${y - r * 0.34})"/>
      <text x="${x}" y="${y + r * 0.32}" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="${Math.round(r * 0.78)}" font-weight="800">${esc(label)}</text>
    </g>
  `;
}

function drawStarPolygon(cx, cy, outerR, innerR, fill, stroke = 'none', sw = 0) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const angle = (-90 + i * 36) * (Math.PI / 180);
    const rad = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + rad * Math.cos(angle)).toFixed(1)},${(cy + rad * Math.sin(angle)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
}

/* ==================== 1. ULAR TANGGA (SINGKAT 6×6) ==================== */
function snlCellCenter(num, ox, oy, cell, grid = 6) {
  const idx = num - 1;
  const rowFromBottom = Math.floor(idx / grid);
  const colInRow = idx % grid;
  const col = rowFromBottom % 2 === 0 ? colInRow : grid - 1 - colInRow;
  const row = grid - 1 - rowFromBottom;
  return {
    x: ox + col * cell + cell / 2,
    y: oy + row * cell + cell / 2,
    left: ox + col * cell,
    top: oy + row * cell,
    row,
    col,
  };
}

const SNL_PASTEL_TILES = ['#fff8e7', '#dff6ea', '#e0f2fe', '#ffe4e6', '#fef3c7'];

async function renderSnakeLadderBoard(room) {
  const grid = Math.max(4, Math.min(10, Number(room.gridSize) || 6));
  const maxTile = grid * grid;
  const W = 780;
  const H = 900;
  const boardSize = 696;
  const ox = Math.round((W - boardSize) / 2);
  const oy = 104;
  const cell = boardSize / grid;
  const isCompact = grid <= 7;
  const parts = [];

  parts.push(`<defs>
    <linearGradient id="snlBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f2926"/>
      <stop offset="50%" stop-color="#132a36"/>
      <stop offset="100%" stop-color="#0c1d24"/>
    </linearGradient>
    <linearGradient id="snlWood" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#b45309"/>
      <stop offset="50%" stop-color="#92400e"/>
      <stop offset="100%" stop-color="#78350f"/>
    </linearGradient>
    <linearGradient id="snlGoldTile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fde047"/>
      <stop offset="100%" stop-color="#f59e0b"/>
    </linearGradient>
    <linearGradient id="snlStartTile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#6ee7b7"/>
      <stop offset="100%" stop-color="#10b981"/>
    </linearGradient>
    <linearGradient id="snlHeaderPill" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#14b8a6" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.18"/>
    </linearGradient>
    <filter id="snlShadow" x="-8%" y="-8%" width="116%" height="118%">
      <feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
    <filter id="snlSoft" x="-10%" y="-10%" width="120%" height="120%">
      <feDropShadow dx="1" dy="3" stdDeviation="2.4" flood-color="#000000" flood-opacity="0.32"/>
    </filter>
  </defs>`);

  // Tabletop background + soft glows
  parts.push(`<rect width="${W}" height="${H}" fill="url(#snlBg)"/>`);
  parts.push(`<circle cx="95" cy="95" r="240" fill="#14b8a6" opacity="0.06"/>`);
  parts.push(`<circle cx="690" cy="800" r="260" fill="#f59e0b" opacity="0.05"/>`);

  // Header
  parts.push(`<text x="${ox}" y="46" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="27" font-weight="800" letter-spacing="0.5">ULAR TANGGA</text>`);
  parts.push(`<rect x="${ox + 236}" y="25" width="76" height="24" rx="12" fill="#0f766e" stroke="#2dd4bf" stroke-width="1"/>`);
  parts.push(`<text x="${ox + 274}" y="41" text-anchor="middle" fill="#ccfbf1" font-family="${FONT_FAMILY}" font-size="11" font-weight="800">NEARA</text>`);
  parts.push(`<rect x="${W - ox - 156}" y="24" width="156" height="26" rx="13" fill="#115e59" stroke="#5eead4" stroke-opacity="0.5" stroke-width="1"/>`);
  parts.push(`<text x="${W - ox - 78}" y="41" text-anchor="middle" fill="#99f6e4" font-family="${FONT_FAMILY}" font-size="11" font-weight="800">SINGKAT · ${maxTile} KOTAK</text>`);

  const turnP = room.players[room.turnIdx];
  const statusText = room.lastEvent || (turnP ? `Giliran: ${turnP.name} · Lempar dadu!` : 'Menunggu pemain');
  parts.push(`<rect x="${ox}" y="58" width="${boardSize}" height="32" rx="10" fill="url(#snlHeaderPill)" stroke="#2dd4bf" stroke-opacity="0.32" stroke-width="1"/>`);
  parts.push(`<text x="${ox + 14}" y="79" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="13" font-weight="600">${esc(shortName(statusText, 64))}</text>`);

  // Outer warm wooden frame
  parts.push(`<rect x="${ox - 12}" y="${oy - 12}" width="${boardSize + 24}" height="${boardSize + 24}" rx="18" fill="url(#snlWood)" filter="url(#snlShadow)"/>`);
  parts.push(`<rect x="${ox - 4}" y="${oy - 4}" width="${boardSize + 8}" height="${boardSize + 8}" rx="11" fill="#fef3c7" opacity="0.92"/>`);

  // Grid tiles
  for (let n = 1; n <= maxTile; n++) {
    const c = snlCellCenter(n, ox, oy, cell, grid);
    const isFinish = n === maxTile;
    const isStart = n === 1;
    const colorIdx = (c.row * 3 + c.col * 2) % SNL_PASTEL_TILES.length;
    const fill = isFinish ? 'url(#snlGoldTile)' : isStart ? 'url(#snlStartTile)' : SNL_PASTEL_TILES[colorIdx];
    const numColor = isFinish ? '#78350f' : isStart ? '#064e3b' : '#475569';

    parts.push(`<rect x="${c.left}" y="${c.top}" width="${cell}" height="${cell}" fill="${fill}" stroke="#cbd5e1" stroke-opacity="0.7" stroke-width="1.2"/>`);
    parts.push(`<text x="${c.left + 10}" y="${c.top + (isCompact ? 26 : 16)}" fill="${numColor}" font-family="${FONT_FAMILY}" font-size="${isCompact ? 18 : 11.5}" font-weight="800">${n}</text>`);

    if (isStart) {
      parts.push(`<text x="${c.x}" y="${c.y + (isCompact ? 26 : 16)}" text-anchor="middle" fill="#065f46" font-family="${FONT_FAMILY}" font-size="${isCompact ? 14 : 10}" font-weight="800" letter-spacing="0.8">START</text>`);
    } else if (isFinish) {
      parts.push(drawStarPolygon(c.x, c.y + 2, isCompact ? 24 : 15, isCompact ? 11 : 7, '#ffffff', '#b45309', 1.8));
      parts.push(`<text x="${c.x}" y="${c.top + cell - (isCompact ? 12 : 7)}" text-anchor="middle" fill="#78350f" font-family="${FONT_FAMILY}" font-size="${isCompact ? 13 : 9}" font-weight="800" letter-spacing="0.8">FINISH</text>`);
    }
  }

  const ladderEntries = Object.entries(room.ladders || {}).filter(([f, t]) => Number(f) <= maxTile && Number(t) <= maxTile);
  const snakeEntries = Object.entries(room.snakes || {}).filter(([f, t]) => Number(f) <= maxTile && Number(t) <= maxTile);

  // 3D bamboo/wood ladders
  parts.push(`<g filter="url(#snlSoft)">`);
  for (const [from, to] of ladderEntries) {
    const a = snlCellCenter(Number(from), ox, oy, cell, grid);
    const b = snlCellCenter(Number(to), ox, oy, cell, grid);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const railGap = isCompact ? 13.5 : 9.5;
    const nx = (-dy / len) * railGap;
    const ny = (dx / len) * railGap;

    const rungs = Math.max(4, Math.floor(len / (isCompact ? 32 : 24)));
    for (let r = 1; r < rungs; r++) {
      const t = r / rungs;
      const rx = a.x + dx * t;
      const ry = a.y + dy * t;
      parts.push(`<line x1="${rx + nx}" y1="${ry + ny}" x2="${rx - nx}" y2="${ry - ny}" stroke="#78350f" stroke-width="${isCompact ? 7 : 5.5}" stroke-linecap="round"/>`);
      parts.push(`<line x1="${rx + nx}" y1="${ry + ny}" x2="${rx - nx}" y2="${ry - ny}" stroke="#fde68a" stroke-width="${isCompact ? 3.4 : 2.6}" stroke-linecap="round"/>`);
    }

    parts.push(`<line x1="${a.x + nx}" y1="${a.y + ny}" x2="${b.x + nx}" y2="${b.y + ny}" stroke="#78350f" stroke-width="${isCompact ? 10 : 7.5}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${a.x - nx}" y1="${a.y - ny}" x2="${b.x - nx}" y2="${b.y - ny}" stroke="#78350f" stroke-width="${isCompact ? 10 : 7.5}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${a.x + nx}" y1="${a.y + ny}" x2="${b.x + nx}" y2="${b.y + ny}" stroke="#fbbf24" stroke-width="${isCompact ? 5 : 3.8}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${a.x - nx}" y1="${a.y - ny}" x2="${b.x - nx}" y2="${b.y - ny}" stroke="#fbbf24" stroke-width="${isCompact ? 5 : 3.8}" stroke-linecap="round"/>`);
    parts.push(`<circle cx="${a.x}" cy="${a.y}" r="${isCompact ? 6.5 : 4.5}" fill="#10b981" stroke="#ffffff" stroke-width="2"/>`);
  }
  parts.push(`</g>`);

  // Glossy S-curve snakes
  const snakePalettes = [
    ['#e11d48', '#fda4af', '#881337'],
    ['#7c3aed', '#ddd6fe', '#4c1d95'],
    ['#ea580c', '#fed7aa', '#7c2d12'],
    ['#0d9488', '#99f6e4', '#134e4a'],
  ];
  parts.push(`<g filter="url(#snlSoft)">`);
  snakeEntries.forEach(([from, to], si) => {
    const [bodyCol, spotCol, darkCol] = snakePalettes[si % snakePalettes.length];
    const a = snlCellCenter(Number(from), ox, oy, cell, grid);
    const b = snlCellCenter(Number(to), ox, oy, cell, grid);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = isCompact ? 38 : 28;
    const nx = (-dy / len) * bend;
    const ny = (dx / len) * bend;
    const c1x = a.x + dx * 0.33 + nx;
    const c1y = a.y + dy * 0.33 + ny;
    const c2x = a.x + dx * 0.67 - nx;
    const c2y = a.y + dy * 0.67 - ny;
    const pathD = `M ${a.x} ${a.y} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${b.x} ${b.y}`;

    parts.push(`<path d="${pathD}" fill="none" stroke="${darkCol}" stroke-width="${isCompact ? 19 : 14.5}" stroke-linecap="round"/>`);
    parts.push(`<path d="${pathD}" fill="none" stroke="${bodyCol}" stroke-width="${isCompact ? 13 : 10}" stroke-linecap="round"/>`);
    parts.push(`<path d="${pathD}" fill="none" stroke="${spotCol}" stroke-width="${isCompact ? 5 : 4}" stroke-dasharray="8,13" stroke-linecap="round" opacity="0.9"/>`);

    const angle = Math.atan2(c1y - a.y, c1x - a.x) * (180 / Math.PI) + 180;
    const headScale = isCompact ? 1.25 : 1;
    parts.push(`
      <g transform="translate(${a.x},${a.y}) rotate(${angle.toFixed(1)}) scale(${headScale})">
        <path d="M 10 0 L 18 -4 M 10 0 L 18 4" stroke="#ef4444" stroke-width="1.8" stroke-linecap="round"/>
        <ellipse cx="0" cy="0" rx="13" ry="10.5" fill="${bodyCol}" stroke="${darkCol}" stroke-width="2.2"/>
        <circle cx="4" cy="-4.2" r="3" fill="#ffffff"/>
        <circle cx="4" cy="4.2" r="3" fill="#ffffff"/>
        <circle cx="5" cy="-4.2" r="1.4" fill="#0f172a"/>
        <circle cx="5" cy="4.2" r="1.4" fill="#0f172a"/>
      </g>
    `);
    parts.push(`<circle cx="${b.x}" cy="${b.y}" r="${isCompact ? 6 : 4}" fill="${darkCol}"/>`);
  });
  parts.push(`</g>`);

  // Player tokens grouped per tile
  const byPos = {};
  room.players.forEach((p, idx) => {
    const pos = Math.max(1, Math.min(maxTile, p.pos || 1));
    if (!byPos[pos]) byPos[pos] = [];
    byPos[pos].push({ p, idx });
  });
  const tokenR = isCompact ? 20 : 14.5;
  for (const [pos, group] of Object.entries(byPos)) {
    const c = snlCellCenter(Number(pos), ox, oy, cell, grid);
    group.forEach(({ p, idx }, gi) => {
      const offX = group.length === 1 ? 0 : (gi % 2 === 0 ? -18 : 18);
      const offY = group.length <= 2 ? 6 : gi < 2 ? -14 : 18;
      const color = p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length];
      parts.push(drawGlossyToken(c.x + offX, c.y + offY, tokenR, color, initials(p.name)));
    });
  }

  // Footer player cards
  const fy = oy + boardSize + 24;
  const pCount = Math.min(4, Math.max(1, room.players.length));
  const cardGap = 12;
  const cardW = Math.floor((boardSize - cardGap * (pCount - 1)) / pCount);
  room.players.slice(0, 4).forEach((p, idx) => {
    const lx = ox + idx * (cardW + cardGap);
    const isTurn = idx === room.turnIdx && room.status === 'playing';
    const col = p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length];
    const progress = Math.max(0, Math.min(maxTile, p.pos || 1));

    parts.push(`<rect x="${lx}" y="${fy}" width="${cardW}" height="58" rx="12" fill="${isTurn ? '#17384d' : '#13222b'}" stroke="${isTurn ? '#2dd4bf' : '#263a47'}" stroke-width="${isTurn ? 2.4 : 1.3}"/>`);
    parts.push(drawGlossyToken(lx + 24, fy + 29, 12.5, col, initials(p.name), isTurn ? '#fde047' : '#ffffff'));
    parts.push(`<text x="${lx + 44}" y="${fy + 22}" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="800">${esc(shortName(p.name, 9))}</text>`);
    if (isTurn) {
      parts.push(`<rect x="${lx + cardW - 44}" y="${fy + 10}" width="36" height="15" rx="7.5" fill="#14b8a6"/>`);
      parts.push(`<text x="${lx + cardW - 26}" y="${fy + 20.5}" text-anchor="middle" fill="#042f2e" font-family="${FONT_FAMILY}" font-size="8.5" font-weight="900">MAIN</text>`);
    }
    parts.push(`<text x="${lx + 44}" y="${fy + 38}" fill="${isTurn ? '#5eead4' : '#94a3b8'}" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="600">Kotak ${progress}/${maxTile}</text>`);
    const bw = cardW - 56;
    parts.push(`<rect x="${lx + 44}" y="${fy + 45}" width="${bw}" height="4" rx="2" fill="#243440"/>`);
    parts.push(`<rect x="${lx + 44}" y="${fy + 45}" width="${Math.max(4, Math.round((bw * progress) / maxTile))}" height="4" rx="2" fill="${col}"/>`);
  });

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

/* ==================== 2. LUDO (PRECISION TABLETOP EDITION) ==================== */
const LUDO_PATH = [
  [1,6],[2,6],[3,6],[4,6],[5,6],
  [6,5],[6,4],[6,3],[6,2],[6,1],[6,0],
  [7,0],[8,0],
  [8,1],[8,2],[8,3],[8,4],[8,5],
  [9,6],[10,6],[11,6],[12,6],[13,6],[14,6],
  [14,7],[14,8],
  [13,8],[12,8],[11,8],[10,8],[9,8],
  [8,9],[8,10],[8,11],[8,12],[8,13],[8,14],
  [7,14],[6,14],
  [6,13],[6,12],[6,11],[6,10],[6,9],
  [5,8],[4,8],[3,8],[2,8],[1,8],[0,8],
  [0,7],[0,6],
];
const LUDO_HOME_LANES = [
  [[1,7],[2,7],[3,7],[4,7],[5,7],[6,7]], // Red (0)
  [[7,1],[7,2],[7,3],[7,4],[7,5],[7,6]], // Green (1)
  [[13,7],[12,7],[11,7],[10,7],[9,7],[8,7]], // Yellow (2)
  [[7,13],[7,12],[7,11],[7,10],[7,9],[7,8]], // Blue (3)
];
// Mathematically centered yard socket coordinates (exact ±0.95 cell offset from yard centers (3,3), (12,3), (12,12), (3,12))
const LUDO_YARD_CENTERS = [[3, 3], [12, 3], [12, 12], [3, 12]];
const LUDO_YARD_SOCKETS = LUDO_YARD_CENTERS.map(([cx, cy]) => [
  [cx - 0.95, cy - 0.95],
  [cx + 0.95, cy - 0.95],
  [cx - 0.95, cy + 0.95],
  [cx + 0.95, cy + 0.95],
]);

// Refined tabletop palette (rich crimson, botanical emerald, marigold gold, royal sapphire)
const LUDO_COLORS = ['#dc2626', '#16a34a', '#eab308', '#2563eb'];
const LUDO_GRAD_TOP = ['#ef4444', '#22c55e', '#facc15', '#3b82f6'];
const LUDO_GRAD_DARK = ['#991b1b', '#14532d', '#a16207', '#1e3a8a'];
const LUDO_LIGHT = ['#fef2f2', '#f0fdf4', '#fefce8', '#eff6ff'];
const LUDO_BORDER_SOFT = ['#fca5a5', '#86efac', '#fde047', '#93c5fd'];
const LUDO_SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

function drawLudoArrow(cx, cy, dir, size, fill) {
  let pts = '';
  if (dir === 'right') pts = `${cx - size * 0.6},${cy - size * 0.72} ${cx + size * 0.75},${cy} ${cx - size * 0.6},${cy + size * 0.72}`;
  else if (dir === 'left') pts = `${cx + size * 0.6},${cy - size * 0.72} ${cx - size * 0.75},${cy} ${cx + size * 0.6},${cy + size * 0.72}`;
  else if (dir === 'down') pts = `${cx - size * 0.72},${cy - size * 0.6} ${cx},${cy + size * 0.75} ${cx + size * 0.72},${cy - size * 0.6}`;
  else pts = `${cx - size * 0.72},${cy + size * 0.6} ${cx},${cy - size * 0.75} ${cx + size * 0.72},${cy + size * 0.6}`;
  return `<polygon points="${pts}" fill="${fill}"/>`;
}

function drawLudoPawn(x, y, r, topCol, mainCol, darkCol, label) {
  return `
    <g filter="url(#ludoPawnShadow)">
      <circle cx="${x}" cy="${y + 2}" r="${r}" fill="#0f172a" opacity="0.28"/>
      <circle cx="${x}" cy="${y}" r="${r}" fill="#ffffff"/>
      <circle cx="${x}" cy="${y}" r="${r - 2.2}" fill="${darkCol}"/>
      <circle cx="${x}" cy="${y - 0.8}" r="${r - 3.6}" fill="${mainCol}"/>
      <ellipse cx="${x - r * 0.2}" cy="${y - r * 0.34}" rx="${r * 0.42}" ry="${r * 0.2}" fill="${topCol}" opacity="0.72" transform="rotate(-24 ${x - r * 0.2} ${y - r * 0.34})"/>
      <ellipse cx="${x - r * 0.22}" cy="${y - r * 0.38}" rx="${r * 0.24}" ry="${r * 0.1}" fill="#ffffff" opacity="0.65" transform="rotate(-24 ${x - r * 0.22} ${y - r * 0.38})"/>
      <text x="${x}" y="${y + r * 0.34}" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="${Math.round(r * 0.82)}" font-weight="900">${esc(label)}</text>
    </g>
  `;
}

function ludoPixelForToken(ox, oy, cell, seatIdx, steps, tokenIdx) {
  if (steps < 0) {
    const [sx, sy] = LUDO_YARD_SOCKETS[seatIdx][tokenIdx % 4];
    return { x: ox + sx * cell, y: oy + sy * cell, key: `y${seatIdx}_${tokenIdx}` };
  }
  if (steps <= 50) {
    const pIdx = (seatIdx * 13 + steps) % 52;
    const [gx, gy] = LUDO_PATH[pIdx];
    return { x: ox + (gx + 0.5) * cell, y: oy + (gy + 0.5) * cell, key: `p${gx}_${gy}` };
  }
  const laneIdx = Math.min(5, steps - 51);
  const [gx, gy] = LUDO_HOME_LANES[seatIdx][laneIdx];
  return { x: ox + (gx + 0.5) * cell, y: oy + (gy + 0.5) * cell, key: `h${seatIdx}_${laneIdx}` };
}

async function renderLudoBoard(room) {
  const W = 760;
  const H = 880;
  const cell = 46;
  const boardSize = cell * 15; // 690
  const ox = Math.round((W - boardSize) / 2); // 35
  const oy = 98;
  const parts = [];

  parts.push(`<defs>
    <radialGradient id="ludoTableBg" cx="50%" cy="40%" r="72%">
      <stop offset="0%" stop-color="#2a2d3a"/>
      <stop offset="65%" stop-color="#181a24"/>
      <stop offset="100%" stop-color="#0f1117"/>
    </radialGradient>
    <linearGradient id="ludoFrameWood" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#6b4423"/>
      <stop offset="50%" stop-color="#4a2e17"/>
      <stop offset="100%" stop-color="#2f1c0d"/>
    </linearGradient>
    <linearGradient id="ludoBrass" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f6d365"/>
      <stop offset="50%" stop-color="#d49b35"/>
      <stop offset="100%" stop-color="#f6d365"/>
    </linearGradient>
    ${LUDO_COLORS.map((c, i) => `
      <linearGradient id="ludoYard${i}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${LUDO_GRAD_TOP[i]}"/>
        <stop offset="60%" stop-color="${c}"/>
        <stop offset="100%" stop-color="${LUDO_GRAD_DARK[i]}"/>
      </linearGradient>
      <radialGradient id="ludoCup${i}" cx="50%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="70%" stop-color="${LUDO_LIGHT[i]}"/>
        <stop offset="100%" stop-color="${LUDO_BORDER_SOFT[i]}"/>
      </radialGradient>
    `).join('')}
    <clipPath id="ludoBoardClip">
      <rect x="${ox}" y="${oy}" width="${boardSize}" height="${boardSize}" rx="14"/>
    </clipPath>
    <filter id="ludoBoardShadow" x="-8%" y="-8%" width="116%" height="118%">
      <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000000" flood-opacity="0.55"/>
    </filter>
    <filter id="ludoBayShadow" x="-8%" y="-8%" width="116%" height="118%">
      <feDropShadow dx="0" dy="3" stdDeviation="3.5" flood-color="#000000" flood-opacity="0.22"/>
    </filter>
    <filter id="ludoPawnShadow" x="-25%" y="-25%" width="150%" height="160%">
      <feDropShadow dx="0" dy="2.5" stdDeviation="2" flood-color="#000000" flood-opacity="0.34"/>
    </filter>
  </defs>`);

  // Luxury dark slate tabletop backdrop
  parts.push(`<rect width="${W}" height="${H}" fill="url(#ludoTableBg)"/>`);

  // Header
  parts.push(`<text x="${ox}" y="44" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="27" font-weight="800" letter-spacing="0.8">LUDO</text>`);
  parts.push(`<rect x="${ox + 100}" y="23" width="76" height="24" rx="12" fill="url(#ludoBrass)"/>`);
  parts.push(`<text x="${ox + 138}" y="39" text-anchor="middle" fill="#2f1c0d" font-family="${FONT_FAMILY}" font-size="11" font-weight="900">NEARA</text>`);

  parts.push(`<rect x="${ox}" y="55" width="${boardSize}" height="30" rx="9" fill="#ffffff" fill-opacity="0.06" stroke="#d49b35" stroke-opacity="0.32" stroke-width="1"/>`);
  parts.push(`<text x="${ox + 14}" y="75" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="600">${esc(shortName(room.lastEvent || 'Mulai bermain Ludo', 66))}</text>`);

  // Crafted walnut bezel + thin gold inlay + warm ivory mat
  parts.push(`<rect x="${ox - 13}" y="${oy - 13}" width="${boardSize + 26}" height="${boardSize + 26}" rx="22" fill="url(#ludoFrameWood)" filter="url(#ludoBoardShadow)"/>`);
  parts.push(`<rect x="${ox - 5}" y="${oy - 5}" width="${boardSize + 10}" height="${boardSize + 10}" rx="16" fill="none" stroke="url(#ludoBrass)" stroke-width="2" opacity="0.85"/>`);
  parts.push(`<rect x="${ox}" y="${oy}" width="${boardSize}" height="${boardSize}" rx="14" fill="#fafaf9"/>`);

  // Seamless clipped board interior (razor-sharp 90° inner junctions, smooth rounded outer corners)
  parts.push(`<g clip-path="url(#ludoBoardClip)">`);

  // 1. Track base cells (clean ivory grid with hairline dividers)
  LUDO_PATH.forEach(([gx, gy], idx) => {
    const startIdx = [0, 13, 26, 39].indexOf(idx);
    const fill = startIdx >= 0 ? `url(#ludoYard${startIdx})` : LUDO_SAFE.has(idx) ? '#f1f5f9' : '#fffdf9';
    parts.push(`<rect x="${ox + gx * cell}" y="${oy + gy * cell}" width="${cell}" height="${cell}" fill="${fill}" stroke="#cbd5e1" stroke-width="1"/>`);

    const ccx = ox + (gx + 0.5) * cell;
    const ccy = oy + (gy + 0.5) * cell;

    // Home-stretch entrance arrows
    if (gx === 0 && gy === 7) parts.push(drawLudoArrow(ccx, ccy, 'right', 11, LUDO_COLORS[0]));
    else if (gx === 7 && gy === 0) parts.push(drawLudoArrow(ccx, ccy, 'down', 11, LUDO_COLORS[1]));
    else if (gx === 14 && gy === 7) parts.push(drawLudoArrow(ccx, ccy, 'left', 11, LUDO_COLORS[2]));
    else if (gx === 7 && gy === 14) parts.push(drawLudoArrow(ccx, ccy, 'up', 11, LUDO_COLORS[3]));
    else if (startIdx >= 0) {
      // Crisp white star inside start shield
      parts.push(`<circle cx="${ccx}" cy="${ccy}" r="14" fill="#ffffff" fill-opacity="0.22"/>`);
      parts.push(drawStarPolygon(ccx, ccy, 9.5, 4.4, '#ffffff'));
    } else if (LUDO_SAFE.has(idx)) {
      // Refined minimalist safe medallion
      parts.push(`<circle cx="${ccx}" cy="${ccy}" r="14.5" fill="none" stroke="#94a3b8" stroke-width="1.3"/>`);
      parts.push(drawStarPolygon(ccx, ccy, 9, 4.2, '#64748b'));
    }
  });

  // 2. Home stretch lanes (5 colored tiles leading inward to crown)
  LUDO_HOME_LANES.forEach((lane, ci) => {
    lane.slice(0, 5).forEach(([gx, gy]) => {
      const tx = ox + gx * cell;
      const ty = oy + gy * cell;
      parts.push(`<rect x="${tx}" y="${ty}" width="${cell}" height="${cell}" fill="url(#ludoYard${ci})" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1.2"/>`);
      parts.push(`<circle cx="${tx + cell / 2}" cy="${ty + cell / 2}" r="4.2" fill="#ffffff" opacity="0.5"/>`);
    });
  });

  // 3. Center 3×3 finish triangles (exact miter lines) + golden medallion
  const cx = ox + 7.5 * cell;
  const cy = oy + 7.5 * cell;
  const x0 = ox + 6 * cell;
  const y0 = oy + 6 * cell;
  const x1 = ox + 9 * cell;
  const y1 = oy + 9 * cell;
  parts.push(`<polygon points="${x0},${y0} ${cx},${cy} ${x0},${y1}" fill="url(#ludoYard0)"/>`);
  parts.push(`<polygon points="${x0},${y0} ${x1},${y0} ${cx},${cy}" fill="url(#ludoYard1)"/>`);
  parts.push(`<polygon points="${x1},${y0} ${x1},${y1} ${cx},${cy}" fill="url(#ludoYard2)"/>`);
  parts.push(`<polygon points="${x0},${y1} ${x1},${y1} ${cx},${cy}" fill="url(#ludoYard3)"/>`);
  parts.push(`<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#ffffff" stroke-width="2.2"/>`);
  parts.push(`<line x1="${x1}" y1="${y0}" x2="${x0}" y2="${y1}" stroke="#ffffff" stroke-width="2.2"/>`);
  parts.push(`<rect x="${x0}" y="${y0}" width="${cell * 3}" height="${cell * 3}" fill="none" stroke="#ffffff" stroke-width="2.2"/>`);
  parts.push(`<circle cx="${cx}" cy="${cy}" r="22" fill="#181a24" stroke="url(#ludoBrass)" stroke-width="3"/>`);
  parts.push(drawStarPolygon(cx, cy, 12.5, 5.8, '#fde047', '#b45309', 1));

  // 4. Four razor-sharp seamless home yards with EXACT mathematically centered inner bays & sockets
  const yardOrigins = [[0, 0, 0], [9, 0, 1], [9, 9, 2], [0, 9, 3]];
  for (const [gx, gy, ci] of yardOrigins) {
    const yx = ox + gx * cell;
    const yy = oy + gy * cell;
    const ySize = cell * 6; // 276

    parts.push(`<rect x="${yx}" y="${yy}" width="${ySize}" height="${ySize}" fill="url(#ludoYard${ci})"/>`);
    parts.push(`<rect x="${yx}" y="${yy}" width="${ySize}" height="${ySize}" fill="none" stroke="#1f2937" stroke-opacity="0.22" stroke-width="2"/>`);

    // Inner white panel — exact 0.8-cell margin on all 4 sides
    const margin = 0.8 * cell;
    const baySize = ySize - margin * 2;
    parts.push(`<rect x="${yx + margin}" y="${yy + margin}" width="${baySize}" height="${baySize}" rx="20" fill="#ffffff" filter="url(#ludoBayShadow)"/>`);
    parts.push(`<rect x="${yx + margin + 7}" y="${yy + margin + 7}" width="${baySize - 14}" height="${baySize - 14}" rx="14" fill="none" stroke="${LUDO_BORDER_SOFT[ci]}" stroke-width="1.6"/>`);

    // 4 EXACT symmetric home sockets around yard center
    for (const [sx, sy] of LUDO_YARD_SOCKETS[ci]) {
      const scx = ox + sx * cell;
      const scy = oy + sy * cell;
      parts.push(`<circle cx="${scx}" cy="${scy}" r="22" fill="url(#ludoCup${ci})" stroke="${LUDO_COLORS[ci]}" stroke-width="2.2"/>`);
      parts.push(`<circle cx="${scx}" cy="${scy}" r="15" fill="none" stroke="#ffffff" stroke-width="1.6" opacity="0.85"/>`);
    }
  }

  parts.push(`</g>`); // end clip-path

  // Clean hairline outer border around the clipped board
  parts.push(`<rect x="${ox}" y="${oy}" width="${boardSize}" height="${boardSize}" rx="14" fill="none" stroke="#1e293b" stroke-opacity="0.35" stroke-width="1.5"/>`);

  // 5. Precision 3D pawn tokens (grouped cleanly if sharing the same cell)
  const cellGroups = {};
  room.players.forEach((p, seat) => {
    (p.tokens || [-1, -1]).forEach((steps, ti) => {
      const pos = ludoPixelForToken(ox, oy, cell, seat % 4, steps, ti);
      if (!cellGroups[pos.key]) cellGroups[pos.key] = [];
      cellGroups[pos.key].push({ ...pos, seat: seat % 4, ti, inYard: steps < 0 });
    });
  });

  for (const group of Object.values(cellGroups)) {
    group.forEach(({ x, y, seat, ti, inYard }, gi) => {
      const offX = group.length === 1 ? 0 : (gi % 2 === 0 ? -9.5 : 9.5);
      const offY = group.length <= 2 ? 0 : (gi < 2 ? -8.5 : 8.5);
      const r = inYard ? 16 : group.length > 1 ? 11.5 : 14;
      parts.push(drawLudoPawn(x + offX, y + offY, r, LUDO_GRAD_TOP[seat], LUDO_COLORS[seat], LUDO_GRAD_DARK[seat], String(ti + 1)));
    });
  }

  // 6. Refined footer player cards
  const fy = oy + boardSize + 24;
  const pCount = Math.min(4, Math.max(1, room.players.length));
  const cardGap = 10;
  const cardW = Math.floor((boardSize - cardGap * (pCount - 1)) / pCount);
  room.players.slice(0, 4).forEach((p, idx) => {
    const lx = ox + idx * (cardW + cardGap);
    const isTurn = idx === room.turnIdx && room.status === 'playing';
    const totalTokens = Math.max(1, (p.tokens || []).length);
    const done = (p.tokens || []).filter((t) => t >= 56).length;

    parts.push(`<rect x="${lx}" y="${fy}" width="${cardW}" height="58" rx="12" fill="${isTurn ? '#242a3d' : '#161923'}" stroke="${isTurn ? '#facc15' : '#2e3345'}" stroke-width="${isTurn ? 2.4 : 1.2}"/>`);
    parts.push(drawLudoPawn(lx + 24, fy + 29, 12.5, LUDO_GRAD_TOP[idx % 4], LUDO_COLORS[idx % 4], LUDO_GRAD_DARK[idx % 4], initials(p.name)));
    parts.push(`<text x="${lx + 44}" y="${fy + 22}" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="12" font-weight="800">${esc(shortName(p.name, 9))}</text>`);
    if (isTurn) {
      parts.push(`<rect x="${lx + cardW - 44}" y="${fy + 10}" width="36" height="15" rx="7.5" fill="#facc15"/>`);
      parts.push(`<text x="${lx + cardW - 26}" y="${fy + 20.5}" text-anchor="middle" fill="#1e1b18" font-family="${FONT_FAMILY}" font-size="8.5" font-weight="900">MAIN</text>`);
    }
    parts.push(`<text x="${lx + 44}" y="${fy + 38}" fill="${isTurn ? '#fde047' : '#94a3b8'}" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="600">Finish ${done}/${totalTokens}</text>`);
    for (let k = 0; k < totalTokens; k++) {
      parts.push(`<circle cx="${lx + 48 + k * 13}" cy="${fy + 48}" r="3.4" fill="${k < done ? '#4ade80' : '#334155'}"/>`);
    }
  });

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

/* ==================== 3. MONOPOLI ==================== */
function monopolyTileRect(idx, ox, oy, tw, th) {
  if (idx <= 5) {
    const col = 5 - idx;
    return { x: ox + col * tw, y: oy + 5 * th, w: tw, h: th };
  }
  if (idx <= 10) {
    const row = 5 - (idx - 5);
    return { x: ox, y: oy + row * th, w: tw, h: th };
  }
  if (idx <= 15) {
    const col = idx - 10;
    return { x: ox + col * tw, y: oy, w: tw, h: th };
  }
  const row = idx - 15;
  return { x: ox + 5 * tw, y: oy + row * th, w: tw, h: th };
}

async function renderMonopolyBoard(room) {
  const W = 820;
  const H = 900;
  const ox = 40;
  const oy = 84;
  const tw = 123;
  const th = 114;
  const boardW = tw * 6;
  const boardH = th * 6;
  const parts = [];

  parts.push(`<defs>
    <linearGradient id="monoBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0d261a"/>
      <stop offset="55%" stop-color="#0b1e16"/>
      <stop offset="100%" stop-color="#081410"/>
    </linearGradient>
    <radialGradient id="monoCenter" cx="50%" cy="46%" r="68%">
      <stop offset="0%" stop-color="#e1f2e3"/>
      <stop offset="70%" stop-color="#c6e4cb"/>
      <stop offset="100%" stop-color="#a8d5b0"/>
    </radialGradient>
    <linearGradient id="monoBanner" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#dc2626"/>
      <stop offset="100%" stop-color="#b91c1c"/>
    </linearGradient>
    <filter id="monoShadow" x="-6%" y="-6%" width="112%" height="114%">
      <feDropShadow dx="0" dy="8" stdDeviation="9" flood-color="#000000" flood-opacity="0.5"/>
    </filter>
    <filter id="monoSoft" x="-8%" y="-8%" width="116%" height="116%">
      <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000000" flood-opacity="0.24"/>
    </filter>
  </defs>`);

  parts.push(`<rect width="${W}" height="${H}" fill="url(#monoBg)"/>`);
  parts.push(`<circle cx="700" cy="120" r="240" fill="#10b981" opacity="0.08"/>`);

  // Header
  parts.push(`<text x="${ox}" y="44" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="27" font-weight="800" letter-spacing="0.5">MONOPOLI</text>`);
  parts.push(`<rect x="${ox + 186}" y="23" width="76" height="24" rx="12" fill="#dc2626" stroke="#fca5a5" stroke-width="1"/>`);
  parts.push(`<text x="${ox + 224}" y="39" text-anchor="middle" fill="#fef2f2" font-family="${FONT_FAMILY}" font-size="11" font-weight="800">NEARA</text>`);

  // Free pot pill
  parts.push(`<rect x="${W - ox - 208}" y="20" width="208" height="36" rx="18" fill="#064e3b" stroke="#34d399" stroke-width="1.8"/>`);
  parts.push(`<text x="${W - ox - 104}" y="43" text-anchor="middle" fill="#fef08a" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="800">Pot Bebas: Rp${(room.freePot || 0).toLocaleString('id-ID')}</text>`);

  parts.push(`<text x="${ox}" y="68" fill="#a7f3d0" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="600">${esc(shortName(room.lastEvent || 'Ketik .monopoli roll untuk melempar dadu', 72))}</text>`);

  // Outer board bezel
  parts.push(`<rect x="${ox - 10}" y="${oy - 10}" width="${boardW + 20}" height="${boardH + 20}" rx="18" fill="#0f172a" stroke="#34d399" stroke-opacity="0.35" stroke-width="2" filter="url(#monoShadow)"/>`);

  // Classic pastel-mint Monopoly center
  const cx = ox + tw;
  const cy = oy + th;
  const cw = tw * 4;
  const ch = th * 4;
  parts.push(`<rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" fill="url(#monoCenter)" stroke="#14532d" stroke-width="2"/>`);
  parts.push(`<rect x="${cx + 16}" y="${cy + 16}" width="${cw - 32}" height="${ch - 32}" fill="none" stroke="#166534" stroke-opacity="0.28" stroke-width="2" stroke-dasharray="6,6"/>`);

  // Diagonal classic Chance / Community Chest card outlines symmetrically at top corners
  parts.push(`<rect x="${cx + 40}" y="${cy + 36}" width="114" height="66" rx="8" fill="#fef3c7" stroke="#d97706" stroke-width="2" transform="rotate(-8 ${cx + 97} ${cy + 69})" filter="url(#monoSoft)"/>`);
  parts.push(`<text x="${cx + 97}" y="${cy + 74}" text-anchor="middle" fill="#b45309" font-family="${FONT_FAMILY}" font-size="11" font-weight="800" transform="rotate(-8 ${cx + 97} ${cy + 69})">KESEMPATAN</text>`);

  parts.push(`<rect x="${cx + cw - 154}" y="${cy + 36}" width="114" height="66" rx="8" fill="#dbeafe" stroke="#2563eb" stroke-width="2" transform="rotate(8 ${cx + cw - 97} ${cy + 69})" filter="url(#monoSoft)"/>`);
  parts.push(`<text x="${cx + cw - 97}" y="${cy + 74}" text-anchor="middle" fill="#1d4ed8" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="800" transform="rotate(8 ${cx + cw - 97} ${cy + 69})">DANA UMUM</text>`);

  // Center angled brand banner
  parts.push(`<g transform="translate(${cx + cw / 2}, ${cy + ch / 2 - 22}) rotate(-10)">`);
  parts.push(`<rect x="-156" y="-32" width="312" height="64" rx="12" fill="url(#monoBanner)" stroke="#fef2f2" stroke-width="3.5" filter="url(#monoSoft)"/>`);
  parts.push(`<text x="0" y="10" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="34" font-weight="900" letter-spacing="3">MONOPOLI</text>`);
  parts.push(`</g>`);

  // Turn pill inside center
  const turnP = room.players[room.turnIdx];
  parts.push(`<rect x="${cx + cw / 2 - 120}" y="${cy + ch / 2 + 40}" width="240" height="36" rx="18" fill="#064e3b" opacity="0.92"/>`);
  parts.push(`<text x="${cx + cw / 2}" y="${cy + ch / 2 + 63}" text-anchor="middle" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="14" font-weight="800">${esc(turnP ? `Giliran: ${shortName(turnP.name, 16)}` : 'Menunggu Pemain')}</text>`);

  if (room.pendingBuy) {
    const t = room.tiles[room.pendingBuy.tileIdx];
    parts.push(`<rect x="${cx + 58}" y="${cy + ch / 2 + 88}" width="${cw - 116}" height="46" rx="12" fill="#fef08a" stroke="#ca8a04" stroke-width="2" filter="url(#monoSoft)"/>`);
    parts.push(`<text x="${cx + cw / 2}" y="${cy + ch / 2 + 109}" text-anchor="middle" fill="#713f12" font-family="${FONT_FAMILY}" font-size="13" font-weight="800">Beli ${esc(t?.name)}? Rp${t?.price}</text>`);
    parts.push(`<text x="${cx + cw / 2}" y="${cy + ch / 2 + 125}" text-anchor="middle" fill="#854d0e" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="700">.monopoli beli  atau  .monopoli skip</text>`);
  }

  // Crisp parchment tiles
  room.tiles.forEach((tile, idx) => {
    const r = monopolyTileRect(idx, ox, oy, tw, th);
    const isCorner = idx % 5 === 0;
    const bg = isCorner ? '#ecfdf5' : '#f8fafc';
    parts.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${bg}" stroke="#1e293b" stroke-width="1.8"/>`);

    if (tile.groupColor) {
      parts.push(`<rect x="${r.x + 2}" y="${r.y + 2}" width="${r.w - 4}" height="24" fill="${tile.groupColor}"/>`);
      parts.push(`<rect x="${r.x + 2}" y="${r.y + 2}" width="${r.w - 4}" height="9" fill="#ffffff" opacity="0.22"/>`);
    } else if (isCorner) {
      parts.push(`<rect x="${r.x + 2}" y="${r.y + 2}" width="${r.w - 4}" height="6" fill="#0f766e"/>`);
    }

    const ownerIdx = tile.ownerId ? room.players.findIndex((p) => p.id === tile.ownerId) : -1;
    if (ownerIdx >= 0) {
      const oc = PLAYER_COLORS[ownerIdx % PLAYER_COLORS.length];
      parts.push(`<circle cx="${r.x + r.w - 14}" cy="${r.y + 14}" r="8" fill="${oc}" stroke="#ffffff" stroke-width="2"/>`);
    }

    const titleY = tile.groupColor ? r.y + 46 : r.y + 42;
    parts.push(`<text x="${r.x + r.w / 2}" y="${titleY}" text-anchor="middle" fill="#0f172a" font-family="${FONT_FAMILY}" font-size="${isCorner ? 12.5 : 12}" font-weight="800">${esc(shortName(tile.name, 13))}</text>`);
    if (tile.price) {
      parts.push(`<rect x="${r.x + r.w / 2 - 30}" y="${r.y + 54}" width="60" height="18" rx="9" fill="#e2e8f0"/>`);
      parts.push(`<text x="${r.x + r.w / 2}" y="${r.y + 66.5}" text-anchor="middle" fill="#0f172a" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="700">Rp${tile.price}</text>`);
    } else if (tile.sub) {
      parts.push(`<text x="${r.x + r.w / 2}" y="${r.y + 62}" text-anchor="middle" fill="#0f766e" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="700">${esc(tile.sub)}</text>`);
    }
    parts.push(`<text x="${r.x + 6}" y="${r.y + r.h - 6}" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="9" font-weight="700">${idx}</text>`);
  });

  // Player tokens
  room.tiles.forEach((_, idx) => {
    const here = room.players.map((p, pi) => ({ p, pi })).filter(({ p }) => !p.bankrupt && p.pos === idx);
    if (here.length === 0) return;
    const r = monopolyTileRect(idx, ox, oy, tw, th);
    here.forEach(({ p, pi }, gi) => {
      const tx = r.x + 28 + (gi % 3) * 32;
      const ty = r.y + r.h - 21;
      parts.push(drawGlossyToken(tx, ty, 12, PLAYER_COLORS[pi % PLAYER_COLORS.length], initials(p.name), '#0f172a'));
    });
  });

  // Footer player cards
  const fy = oy + boardH + 26;
  const pCount = Math.min(4, Math.max(1, room.players.length));
  const cardGap = 12;
  const cardW = Math.floor((boardW - cardGap * (pCount - 1)) / pCount);
  room.players.slice(0, 4).forEach((p, idx) => {
    const lx = ox + idx * (cardW + cardGap);
    const isTurn = idx === room.turnIdx && room.status === 'playing';
    const propCount = room.tiles.filter((t) => t.ownerId === p.id).length;
    const col = PLAYER_COLORS[idx % PLAYER_COLORS.length];

    parts.push(`<rect x="${lx}" y="${fy}" width="${cardW}" height="68" rx="12" fill="${p.bankrupt ? '#3f1d1d' : isTurn ? '#064e3b' : '#10241c'}" stroke="${p.bankrupt ? '#ef4444' : isTurn ? '#fde047' : '#1f4d3b'}" stroke-width="${isTurn ? 2.4 : 1.3}"/>`);
    parts.push(drawGlossyToken(lx + 24, fy + 26, 12.5, col, initials(p.name), isTurn ? '#fde047' : '#ffffff'));
    parts.push(`<text x="${lx + 44}" y="${fy + 23}" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="800">${esc(shortName(p.name, 11))}</text>`);
    parts.push(`<text x="${lx + 44}" y="${fy + 38}" fill="${isTurn ? '#fde047' : '#94a3b8'}" font-family="${FONT_FAMILY}" font-size="10" font-weight="700">${p.bankrupt ? 'BANGKRUT' : isTurn ? 'GILIRAN' : 'AKTIF'}</text>`);
    parts.push(`<text x="${lx + 14}" y="${fy + 58}" fill="${p.bankrupt ? '#fca5a5' : '#6ee7b7'}" font-family="${FONT_FAMILY}" font-size="12" font-weight="800">${p.bankrupt ? 'Keluar' : `Rp${p.money} · ${propCount} properti`}</text>`);
  });

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

/* ==================== 4. UNO ==================== */
const UNO_HEX = { R: '#e11d48', Y: '#f59e0b', G: '#16a34a', B: '#2563eb', W: '#18181b' };
const UNO_DARK = { R: '#9f1239', Y: '#b45309', G: '#166534', B: '#1e40af', W: '#09090b' };
const UNO_NAME = { R: 'MERAH', Y: 'KUNING', G: 'HIJAU', B: 'BIRU', W: 'WILD' };

function drawUnoCardSvg(card, x, y, w, h, rotate = 0) {
  if (!card) return '';
  const key = card.activeColor || card.color || 'W';
  const color = UNO_HEX[key] || '#18181b';
  const dark = UNO_DARK[key] || '#09090b';
  const label =
    card.value === 'S'
      ? '⊘'
      : card.value === 'R'
      ? '⇄'
      : card.value === 'D2'
      ? '+2'
      : card.value === 'D4'
      ? '+4'
      : card.value === 'W'
      ? '★'
      : card.value;

  const isWild = card.color === 'W' || card.value === 'D4' || card.value === 'W';
  const centerFill = isWild ? '#18181b' : color;

  return `
    <g transform="translate(${x + w / 2},${y + h / 2}) rotate(${rotate}) translate(${-w / 2},${-h / 2})" filter="url(#unoShadow)">
      <rect width="${w}" height="${h}" rx="18" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>
      <rect x="8" y="8" width="${w - 16}" height="${h - 16}" rx="12" fill="${centerFill}"/>
      ${isWild && key === 'W' ? `
        <path d="M ${w / 2} 22 L ${w - 14} ${h / 2} L ${w / 2} ${h / 2} Z" fill="#e11d48"/>
        <path d="M ${w / 2} 22 L 14 ${h / 2} L ${w / 2} ${h / 2} Z" fill="#2563eb"/>
        <path d="M 14 ${h / 2} L ${w / 2} ${h - 22} L ${w / 2} ${h / 2} Z" fill="#f59e0b"/>
        <path d="M ${w - 14} ${h / 2} L ${w / 2} ${h - 22} L ${w / 2} ${h / 2} Z" fill="#16a34a"/>
      ` : ''}
      <ellipse cx="${w / 2}" cy="${h / 2}" rx="${w * 0.39}" ry="${h * 0.34}" fill="#ffffff" opacity="0.22" transform="rotate(-18 ${w / 2} ${h / 2})"/>
      <ellipse cx="${w / 2}" cy="${h / 2}" rx="${w * 0.36}" ry="${h * 0.31}" fill="none" stroke="#ffffff" stroke-width="3" opacity="0.7" transform="rotate(-18 ${w / 2} ${h / 2})"/>
      <text x="17" y="34" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="18" font-weight="900">${esc(label)}</text>
      <text x="${w / 2}" y="${h / 2 + 20}" text-anchor="middle" fill="${dark}" font-family="${FONT_FAMILY}" font-size="54" font-weight="900" opacity="0.35">${esc(label)}</text>
      <text x="${w / 2 - 2}" y="${h / 2 + 18}" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="54" font-weight="900">${esc(label)}</text>
      <text x="${w - 17}" y="${h - 17}" text-anchor="end" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="18" font-weight="900">${esc(label)}</text>
      <rect x="8" y="8" width="${w - 16}" height="28" rx="10" fill="#ffffff" opacity="0.12"/>
    </g>
  `;
}

async function renderUnoTable(room) {
  const W = 820;
  const H = 560;
  const parts = [];
  const cKey = room.currentColor || room.topCard?.color || 'B';
  const activeHex = UNO_HEX[cKey] || '#2563eb';

  parts.push(`<defs>
    <radialGradient id="unoBg" cx="50%" cy="42%" r="65%">
      <stop offset="0%" stop-color="${activeHex}" stop-opacity="0.36"/>
      <stop offset="45%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#070b14"/>
    </radialGradient>
    <filter id="unoShadow" x="-20%" y="-20%" width="140%" height="145%">
      <feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#000000" flood-opacity="0.5"/>
    </filter>
    <filter id="unoGlow" x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="${activeHex}" flood-opacity="0.7"/>
    </filter>
  </defs>`);

  parts.push(`<rect width="${W}" height="${H}" fill="url(#unoBg)"/>`);

  // Orbital glowing rings
  parts.push(`<ellipse cx="${W / 2}" cy="248" rx="345" ry="158" fill="none" stroke="${activeHex}" stroke-width="5" opacity="0.45" filter="url(#unoGlow)"/>`);
  parts.push(`<ellipse cx="${W / 2}" cy="248" rx="320" ry="138" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="10,10" opacity="0.16"/>`);

  // Header
  parts.push(`<text x="34" y="44" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="27" font-weight="900" letter-spacing="1">UNO</text>`);
  parts.push(`<rect x="106" y="23" width="76" height="24" rx="12" fill="${activeHex}"/>`);
  parts.push(`<text x="144" y="39" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="11" font-weight="800">NEARA</text>`);

  parts.push(`<rect x="${W - 266}" y="20" width="232" height="32" rx="16" fill="#0f172a" fill-opacity="0.72" stroke="#475569"/>`);
  parts.push(`<text x="${W - 150}" y="40" text-anchor="middle" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="700">Arah: ${room.dir === 1 ? '↻ Searah' : '↺ Balik'}  ·  Deck: ${room.deck.length}</text>`);

  parts.push(`<text x="${W / 2}" y="78" text-anchor="middle" fill="#f1f5f9" font-family="${FONT_FAMILY}" font-size="14.5" font-weight="700">${esc(shortName(room.lastEvent || 'Mulai UNO', 66))}</text>`);

  // Layered 3D draw deck (left)
  for (let s = 2; s >= 1; s--) {
    parts.push(`<rect x="${222 - s * 5}" y="${146 + s * 4}" width="132" height="190" rx="18" fill="#18181b" stroke="#475569" stroke-width="2"/>`);
  }
  parts.push(`
    <g transform="translate(222,146) rotate(-5 66 95)" filter="url(#unoShadow)">
      <rect width="132" height="190" rx="18" fill="#111827" stroke="#f8fafc" stroke-width="3"/>
      <ellipse cx="66" cy="95" rx="48" ry="66" fill="#e11d48" transform="rotate(-18 66 95)"/>
      <text x="66" y="105" text-anchor="middle" fill="#facc15" font-family="${FONT_FAMILY}" font-size="31" font-weight="900" transform="rotate(-12 66 95)">UNO</text>
      <text x="66" y="172" text-anchor="middle" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="700">AMBIL KARTU</text>
    </g>
  `);

  // Ghost previous card + crisp tilted top discard card (right)
  parts.push(`<rect x="444" y="152" width="132" height="190" rx="18" fill="#0f172a" stroke="#64748b" stroke-width="2" transform="rotate(11 510 247)" opacity="0.55"/>`);
  parts.push(drawUnoCardSvg({ ...room.topCard, activeColor: room.currentColor }, 446, 144, 132, 190, 5));

  // Active color badge pill
  parts.push(`<rect x="336" y="362" width="148" height="32" rx="16" fill="${activeHex}" stroke="#ffffff" stroke-width="2" filter="url(#unoShadow)"/>`);
  parts.push(`<text x="410" y="383" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="13" font-weight="900" letter-spacing="1">${esc(UNO_NAME[room.currentColor] || 'WARNA')}</text>`);

  // Player seat strip
  const count = Math.min(4, Math.max(1, room.players.length));
  const cardGap = 12;
  const cardW = Math.floor((W - 68 - cardGap * (count - 1)) / count);
  room.players.slice(0, 4).forEach((p, idx) => {
    const lx = 34 + idx * (cardW + cardGap);
    const ly = 428;
    const isTurn = idx === room.turnIdx && room.status === 'playing';
    const isUno = p.hand.length === 1;
    const accent = isUno ? '#f43f5e' : isTurn ? '#facc15' : '#334155';

    parts.push(`<rect x="${lx}" y="${ly}" width="${cardW}" height="96" rx="14" fill="${isTurn ? '#1e3a5f' : '#0f172a'}" fill-opacity="0.92" stroke="${accent}" stroke-width="${isTurn || isUno ? 2.8 : 1.5}"/>`);
    parts.push(`<text x="${lx + 14}" y="${ly + 26}" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="800">${esc(shortName(p.name, 12))}</text>`);

    // Mini fan card icon
    parts.push(`<rect x="${lx + cardW - 38}" y="${ly + 14}" width="18" height="26" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="1" transform="rotate(-12 ${lx + cardW - 29} ${ly + 27})"/>`);
    parts.push(`<rect x="${lx + cardW - 30}" y="${ly + 14}" width="18" height="26" rx="4" fill="${activeHex}" stroke="#ffffff" stroke-width="1.2" transform="rotate(8 ${lx + cardW - 21} ${ly + 27})"/>`);

    parts.push(`<text x="${lx + 14}" y="${ly + 56}" fill="#7dd3fc" font-family="${FONT_FAMILY}" font-size="19" font-weight="900">${p.hand.length} <tspan font-size="11.5" font-weight="700" fill="#cbd5e1">kartu</tspan></text>`);

    if (isUno) {
      parts.push(`<rect x="${lx + 14}" y="${ly + 66}" width="54" height="20" rx="10" fill="#e11d48"/>`);
      parts.push(`<text x="${lx + 41}" y="${ly + 80}" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="10.5" font-weight="900">UNO!</text>`);
    } else {
      parts.push(`<text x="${lx + 14}" y="${ly + 80}" fill="${isTurn ? '#fde047' : '#94a3b8'}" font-family="${FONT_FAMILY}" font-size="11" font-weight="700">${isTurn ? 'GILIRAN MAIN' : 'Menunggu'}</text>`);
    }
  });

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

/* ==================== 5. POKER ==================== */
const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
const SUIT_COL = { S: '#0f172a', C: '#0f172a', H: '#dc2626', D: '#dc2626' };

function drawPlayingCardSvg(card, x, y, w = 82, h = 116, faceDown = false) {
  if (!card || faceDown) {
    return `
      <g transform="translate(${x},${y})" filter="url(#pkShadow)">
        <rect width="${w}" height="${h}" rx="11" fill="#1e3a8a" stroke="#f8fafc" stroke-width="2.2"/>
        <rect x="7" y="7" width="${w - 14}" height="${h - 14}" rx="7" fill="none" stroke="#93c5fd" stroke-width="1.6" stroke-dasharray="4,3"/>
        <circle cx="${w / 2}" cy="${h / 2}" r="14" fill="#3b82f6" opacity="0.45"/>
      </g>
    `;
  }
  const col = SUIT_COL[card.suit] || '#0f172a';
  const sym = SUIT_SYM[card.suit] || card.suit;
  return `
    <g transform="translate(${x},${y})" filter="url(#pkShadow)">
      <rect width="${w}" height="${h}" rx="11" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>
      <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="8" fill="#f8fafc" opacity="0.45"/>
      <text x="10" y="25" fill="${col}" font-family="${FONT_FAMILY}" font-size="19" font-weight="900">${esc(card.rank)}</text>
      <text x="10" y="42" fill="${col}" font-family="${FONT_FAMILY}" font-size="17">${sym}</text>
      <text x="${w / 2}" y="${h / 2 + 16}" text-anchor="middle" fill="${col}" font-family="${FONT_FAMILY}" font-size="40">${sym}</text>
      <text x="${w - 10}" y="${h - 10}" text-anchor="end" fill="${col}" font-family="${FONT_FAMILY}" font-size="15" font-weight="800">${esc(card.rank)}${sym}</text>
    </g>
  `;
}

function drawMiniChipStack(x, y) {
  return `
    <g>
      <ellipse cx="${x}" cy="${y + 6}" rx="10" ry="4" fill="#b45309"/>
      <ellipse cx="${x}" cy="${y + 2}" rx="10" ry="4" fill="#f59e0b"/>
      <ellipse cx="${x}" cy="${y - 2}" rx="10" ry="4" fill="#fde047" stroke="#b45309" stroke-width="0.9"/>
    </g>
  `;
}

async function renderPokerTable(room) {
  const W = 840;
  const H = 580;
  const parts = [];

  parts.push(`<defs>
    <radialGradient id="pkRoom" cx="50%" cy="42%" r="68%">
      <stop offset="0%" stop-color="#1f2937"/>
      <stop offset="100%" stop-color="#070a10"/>
    </radialGradient>
    <linearGradient id="pkWood" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#92400e"/>
      <stop offset="50%" stop-color="#78350f"/>
      <stop offset="100%" stop-color="#451a03"/>
    </linearGradient>
    <radialGradient id="pkFelt" cx="50%" cy="45%" r="60%">
      <stop offset="0%" stop-color="#16a34a"/>
      <stop offset="58%" stop-color="#15803d"/>
      <stop offset="100%" stop-color="#052e16"/>
    </radialGradient>
    <filter id="pkShadow" x="-16%" y="-16%" width="132%" height="136%">
      <feDropShadow dx="0" dy="6" stdDeviation="5" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
    <filter id="pkTableShadow" x="-8%" y="-8%" width="116%" height="120%">
      <feDropShadow dx="0" dy="12" stdDeviation="12" flood-color="#000000" flood-opacity="0.6"/>
    </filter>
  </defs>`);

  parts.push(`<rect width="${W}" height="${H}" fill="url(#pkRoom)"/>`);

  // Header
  parts.push(`<text x="34" y="42" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="24" font-weight="900" letter-spacing="0.6">TEXAS HOLD'EM POKER</text>`);
  parts.push(`<rect x="${W - 210}" y="19" width="176" height="30" rx="15" fill="#451a03" stroke="#facc15" stroke-width="1.5"/>`);
  parts.push(`<text x="${W - 122}" y="39" text-anchor="middle" fill="#fde047" font-family="${FONT_FAMILY}" font-size="12" font-weight="800">STAGE: ${esc(String(room.stage || 'PREFLOP').toUpperCase())}</text>`);

  // Mahogany rail + brass pinstripe + emerald felt
  parts.push(`<ellipse cx="420" cy="252" rx="372" ry="184" fill="url(#pkWood)" filter="url(#pkTableShadow)"/>`);
  parts.push(`<ellipse cx="420" cy="252" rx="350" ry="164" fill="none" stroke="#f59e0b" stroke-opacity="0.55" stroke-width="2"/>`);
  parts.push(`<ellipse cx="420" cy="252" rx="344" ry="158" fill="url(#pkFelt)" stroke="#052e16" stroke-width="4"/>`);
  parts.push(`<ellipse cx="420" cy="252" rx="295" ry="126" fill="none" stroke="#86efac" stroke-opacity="0.22" stroke-width="1.6" stroke-dasharray="8,6"/>`);

  // Gold POT badge with chip stacks
  parts.push(`<rect x="320" y="122" width="200" height="40" rx="20" fill="#052e16" fill-opacity="0.92" stroke="#facc15" stroke-width="2" filter="url(#pkShadow)"/>`);
  parts.push(drawMiniChipStack(348, 142));
  parts.push(`<text x="432" y="147" text-anchor="middle" fill="#fde047" font-family="${FONT_FAMILY}" font-size="17" font-weight="900">POT: ${room.pot || 0}</text>`);

  // 5 Community card slots
  const cardW = 82;
  const cardH = 116;
  const gap = 14;
  const startX = 420 - (cardW * 5 + gap * 4) / 2;
  for (let i = 0; i < 5; i++) {
    const c = room.community?.[i] || null;
    if (c) {
      parts.push(drawPlayingCardSvg(c, startX + i * (cardW + gap), 184, cardW, cardH, false));
    } else {
      const sx = startX + i * (cardW + gap);
      parts.push(`<rect x="${sx}" y="184" width="${cardW}" height="${cardH}" rx="11" fill="#052e16" fill-opacity="0.48" stroke="#4ade80" stroke-opacity="0.45" stroke-width="1.8" stroke-dasharray="6,5"/>`);
      const slotLabel = i < 3 ? 'FLOP' : i === 3 ? 'TURN' : 'RIVER';
      parts.push(`<text x="${sx + cardW / 2}" y="246" text-anchor="middle" fill="#86efac" fill-opacity="0.55" font-family="${FONT_FAMILY}" font-size="11" font-weight="800">${slotLabel}</text>`);
    }
  }

  parts.push(`<rect x="205" y="324" width="430" height="28" rx="14" fill="#052e16" fill-opacity="0.72"/>`);
  parts.push(`<text x="420" y="343" text-anchor="middle" fill="#dcfce7" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="700">${esc(shortName(room.lastEvent || 'Menunggu aksi pemain', 60))}</text>`);

  // Player seat pods
  const count = Math.min(4, Math.max(1, room.players.length));
  const seatGap = 12;
  const seatW = Math.floor((W - 68 - seatGap * (count - 1)) / count);
  room.players.slice(0, 4).forEach((p, idx) => {
    const lx = 34 + idx * (seatW + seatGap);
    const ly = 450;
    const isTurn = idx === room.turnIdx && room.status === 'playing';
    const isFold = p.folded;
    const badgeCol = isFold ? '#dc2626' : p.allIn ? '#d97706' : isTurn ? '#0284c7' : '#15803d';
    const badgeTxt = isFold ? 'FOLD' : p.allIn ? 'ALL-IN' : isTurn ? 'GILIRAN' : 'AKTIF';

    parts.push(`<rect x="${lx}" y="${ly}" width="${seatW}" height="104" rx="14" fill="${isFold ? '#1f2024' : isTurn ? '#172554' : '#0f172a'}" stroke="${isTurn ? '#facc15' : '#334155'}" stroke-width="${isTurn ? 2.6 : 1.5}"/>`);
    parts.push(`<text x="${lx + 14}" y="${ly + 25}" fill="${isFold ? '#9ca3af' : '#f8fafc'}" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="800">${esc(shortName(p.name, 11))}</text>`);

    if (idx === room.dealerIdx) {
      parts.push(`<circle cx="${lx + seatW - 22}" cy="${ly + 22}" r="11" fill="#fde047" stroke="#b45309" stroke-width="1.8"/>`);
      parts.push(`<text x="${lx + seatW - 22}" y="${ly + 26}" text-anchor="middle" fill="#451a03" font-family="${FONT_FAMILY}" font-size="11" font-weight="900">D</text>`);
    }

    parts.push(`<text x="${lx + 14}" y="${ly + 50}" fill="#fde047" font-family="${FONT_FAMILY}" font-size="14" font-weight="900">Chip: ${p.chips}</text>`);
    parts.push(`<text x="${lx + 14}" y="${ly + 69}" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11.5" font-weight="600">Bet: ${p.bet || 0}</text>`);
    parts.push(`<rect x="${lx + 14}" y="${ly + 77}" width="66" height="19" rx="9.5" fill="${badgeCol}"/>`);
    parts.push(`<text x="${lx + 47}" y="${ly + 90.5}" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="9.5" font-weight="800">${badgeTxt}</text>`);
  });

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

async function renderUnoHandCanvas(player, room) {
  const hand = Array.isArray(player?.hand) ? player.hand : [];
  const count = hand.length;
  const maxCols = count <= 5 ? Math.max(count, 1) : count <= 10 ? 5 : 6;
  const rows = Math.max(1, Math.ceil(count / maxCols));
  const cardW = 112;
  const cardH = 160;
  const gapX = 18;
  const gapY = 44;
  const W = Math.max(760, 72 + maxCols * cardW + (maxCols - 1) * gapX);
  const topSectionH = 178;
  const handStartY = topSectionH + 22;
  const H = handStartY + rows * (cardH + gapY) + 52;

  const cKey = room?.currentColor || room?.topCard?.color || 'B';
  const activeHex = UNO_HEX[cKey] || '#2563eb';
  const activeLabel = UNO_NAME[cKey] || 'WARNA';
  const parts = [];

  parts.push(`<defs>
    <radialGradient id="unoHandBg" cx="50%" cy="22%" r="78%">
      <stop offset="0%" stop-color="${activeHex}" stop-opacity="0.30"/>
      <stop offset="52%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#070b14"/>
    </radialGradient>
    <filter id="unoShadow" x="-20%" y="-20%" width="140%" height="145%">
      <feDropShadow dx="0" dy="6" stdDeviation="5" flood-color="#000000" flood-opacity="0.48"/>
    </filter>
  </defs>`);

  parts.push(`<rect width="${W}" height="${H}" fill="url(#unoHandBg)"/>`);

  // Header
  parts.push(`<text x="36" y="42" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="24" font-weight="900">KARTU UNO PRIBADI</text>`);
  parts.push(`<text x="36" y="66" fill="#cbd5e1" font-family="${FONT_FAMILY}" font-size="14" font-weight="700">${esc(shortName(player?.name || 'Pemain', 24))} · ${count} kartu</text>`);

  // Active color badge
  parts.push(`<rect x="${W - 216}" y="22" width="180" height="36" rx="18" fill="${activeHex}" stroke="#ffffff" stroke-width="2"/>`);
  parts.push(`<text x="${W - 126}" y="45" text-anchor="middle" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="13" font-weight="900">AKTIF: ${esc(activeLabel)}</text>`);

  // Top card preview box
  parts.push(`<rect x="36" y="84" width="${W - 72}" height="82" rx="14" fill="#0f172a" fill-opacity="0.78" stroke="#334155" stroke-width="1.5"/>`);
  if (room?.topCard) {
    const miniTop = { ...room.topCard, activeColor: cKey };
    parts.push(`<g transform="translate(56, 92) scale(0.35)">${drawUnoCardSvg(miniTop, 0, 0, 128, 184, 0)}</g>`);
  }
  const topName = room?.topCard
    ? `${room.topCard.color === 'W' ? (room.topCard.value === 'D4' ? 'WILD +4' : 'WILD') : `${UNO_NAME[room.topCard.color] || room.topCard.color} ${room.topCard.value === 'S' ? 'SKIP' : room.topCard.value === 'R' ? 'REV' : room.topCard.value === 'D2' ? '+2' : room.topCard.value}`}`
    : '-';
  parts.push(`<text x="122" y="118" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11.5" font-weight="700">KARTU DI ATAS MEJA</text>`);
  parts.push(`<text x="122" y="143" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="20" font-weight="900">${esc(topName)}</text>`);

  const curPlayer = room?.players?.[room.turnIdx];
  const isMyTurn = curPlayer && curPlayer.id === player?.id;
  parts.push(`<rect x="${W - 226}" y="106" width="174" height="36" rx="18" fill="${isMyTurn ? '#facc15' : '#1e293b'}" stroke="${isMyTurn ? '#fef08a' : '#475569'}" stroke-width="1.6"/>`);
  parts.push(`<text x="${W - 139}" y="129" text-anchor="middle" fill="${isMyTurn ? '#0f172a' : '#cbd5e1'}" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="900">${isMyTurn ? 'GILIRAN KAMU!' : 'MENUNGGU GILIRAN'}</text>`);

  // Hand cards grid
  if (count === 0) {
    parts.push(`<text x="${W / 2}" y="${handStartY + 80}" text-anchor="middle" fill="#fde047" font-family="${FONT_FAMILY}" font-size="24" font-weight="900">KARTU HABIS — MENANG!</text>`);
  } else {
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / maxCols);
      const c = i % maxCols;
      const itemsInRow = r === rows - 1 ? count - r * maxCols : maxCols;
      const rowWidth = itemsInRow * cardW + (itemsInRow - 1) * gapX;
      const rowStartX = Math.round((W - rowWidth) / 2);
      const x = rowStartX + c * (cardW + gapX);
      const y = handStartY + r * (cardH + gapY);
      const card = hand[i];
      const playable =
        !room?.topCard ||
        card.color === 'W' ||
        card.color === cKey ||
        card.value === room.topCard.value;

      if (playable && isMyTurn) {
        parts.push(`<rect x="${x - 5}" y="${y - 5}" width="${cardW + 10}" height="${cardH + 10}" rx="20" fill="none" stroke="#fde047" stroke-width="3" opacity="0.9"/>`);
      }

      parts.push(`<g opacity="${!isMyTurn || playable ? 1 : 0.56}">${drawUnoCardSvg(card, x, y, cardW, cardH, 0)}</g>`);

      // Number badge below each card
      const badgeCol = playable && isMyTurn ? '#facc15' : '#334155';
      const badgeTxt = playable && isMyTurn ? '#0f172a' : '#f8fafc';
      parts.push(`<rect x="${x + cardW / 2 - 26}" y="${y + cardH + 8}" width="52" height="24" rx="12" fill="${badgeCol}"/>`);
      parts.push(`<text x="${x + cardW / 2}" y="${y + cardH + 24}" text-anchor="middle" fill="${badgeTxt}" font-family="${FONT_FAMILY}" font-size="13" font-weight="900">#${i + 1}</text>`);
    }
  }

  // Footer guide
  const fy = H - 36;
  parts.push(`<rect x="36" y="${fy - 14}" width="${W - 72}" height="32" rx="10" fill="#0f172a" fill-opacity="0.88" stroke="#334155"/>`);
  parts.push(`<text x="${W / 2}" y="${fy + 6}" text-anchor="middle" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="12" font-weight="700">Langsung ketik tanpa perintah:  1  |  2 merah  (Wild)  |  ambil  |  kartu</text>`);

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

async function renderPokerHandCanvas(player, room) {
  const W = 820;
  const H = 520;
  const parts = [];
  const hole = Array.isArray(player?.hand) ? player.hand : [];
  const community = Array.isArray(room?.community) ? room.community : [];
  const toCall = Math.max(0, (room?.currentBet || 0) - (player?.bet || 0));
  const curPlayer = room?.players?.[room.turnIdx];
  const isMyTurn = curPlayer && curPlayer.id === player?.id;

  parts.push(`<defs>
    <radialGradient id="pkHandFelt" cx="50%" cy="40%" r="72%">
      <stop offset="0%" stop-color="#16a34a"/>
      <stop offset="56%" stop-color="#14532d"/>
      <stop offset="100%" stop-color="#052e16"/>
    </radialGradient>
    <filter id="pkShadow" x="-16%" y="-16%" width="132%" height="136%">
      <feDropShadow dx="0" dy="6" stdDeviation="5" flood-color="#000000" flood-opacity="0.5"/>
    </filter>
  </defs>`);

  parts.push(`<rect width="${W}" height="${H}" fill="url(#pkHandFelt)"/>`);
  parts.push(`<rect x="14" y="14" width="${W - 28}" height="${H - 28}" rx="20" fill="none" stroke="#f59e0b" stroke-opacity="0.55" stroke-width="2.5"/>`);

  // Header
  parts.push(`<text x="38" y="48" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="22" font-weight="900">KARTU POKER PRIBADI</text>`);
  parts.push(`<text x="38" y="70" fill="#bbf7d0" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="700">${esc(shortName(player?.name || 'Pemain', 24))} · Chip: ${player?.chips ?? 0} · Bet: ${player?.bet ?? 0}</text>`);

  parts.push(`<rect x="${W - 224}" y="26" width="186" height="34" rx="17" fill="#451a03" stroke="#facc15" stroke-width="1.8"/>`);
  parts.push(`<text x="${W - 131}" y="48" text-anchor="middle" fill="#fde047" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="900">${esc(String(room?.stage || 'PREFLOP').toUpperCase())} · POT ${room?.pot ?? 0}</text>`);

  // Community cards row
  parts.push(`<text x="${W / 2}" y="106" text-anchor="middle" fill="#dcfce7" font-family="${FONT_FAMILY}" font-size="12" font-weight="800" letter-spacing="1.2">KARTU MEJA (COMMUNITY)</text>`);
  const cw = 82;
  const ch = 116;
  const cgap = 14;
  const cStartX = W / 2 - (cw * 5 + cgap * 4) / 2;
  for (let i = 0; i < 5; i++) {
    const c = community[i] || null;
    if (c) {
      parts.push(drawPlayingCardSvg(c, cStartX + i * (cw + cgap), 118, cw, ch, false));
    } else {
      const sx = cStartX + i * (cw + cgap);
      parts.push(`<rect x="${sx}" y="118" width="${cw}" height="${ch}" rx="11" fill="#052e16" fill-opacity="0.52" stroke="#4ade80" stroke-opacity="0.45" stroke-width="1.8" stroke-dasharray="6,5"/>`);
      const slotLabel = i < 3 ? 'FLOP' : i === 3 ? 'TURN' : 'RIVER';
      parts.push(`<text x="${sx + cw / 2}" y="180" text-anchor="middle" fill="#86efac" fill-opacity="0.6" font-family="${FONT_FAMILY}" font-size="11" font-weight="800">${slotLabel}</text>`);
    }
  }

  // Player's private hole cards (large)
  parts.push(`<text x="${W / 2}" y="274" text-anchor="middle" fill="#fde047" font-family="${FONT_FAMILY}" font-size="13" font-weight="900" letter-spacing="1.2">KARTU TANGAN KAMU (RAHASIA)</text>`);
  const hw = 108;
  const hh = 152;
  const hgap = 28;
  const hStartX = W / 2 - (hw * 2 + hgap) / 2;
  for (let i = 0; i < 2; i++) {
    if (hole[i]) {
      parts.push(drawPlayingCardSvg(hole[i], hStartX + i * (hw + hgap), 288, hw, hh, false));
    }
  }

  // Status badge right of hole cards
  const statusCol = player?.folded ? '#dc2626' : isMyTurn ? '#facc15' : '#0f172a';
  const statusTxtCol = isMyTurn && !player?.folded ? '#0f172a' : '#f8fafc';
  const statusLabel = player?.folded
    ? 'SUDAH FOLD'
    : isMyTurn
    ? toCall > 0
      ? `CALL ${toCall}`
      : 'GILIRAN KAMU'
    : 'MENUNGGU';
  parts.push(`<rect x="${W - 210}" y="346" width="166" height="36" rx="18" fill="${statusCol}" stroke="#f8fafc" stroke-opacity="0.4" stroke-width="1.5"/>`);
  parts.push(`<text x="${W - 127}" y="369" text-anchor="middle" fill="${statusTxtCol}" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="900">${esc(statusLabel)}</text>`);

  // Footer guide
  parts.push(`<rect x="36" y="458" width="${W - 72}" height="34" rx="10" fill="#052e16" fill-opacity="0.92" stroke="#4ade80" stroke-opacity="0.4"/>`);
  parts.push(`<text x="${W / 2}" y="479" text-anchor="middle" fill="#dcfce7" font-family="${FONT_FAMILY}" font-size="12" font-weight="700">Ketik tanpa perintah:  check  |  call  |  raise 50  |  fold  |  allin  |  kartu</text>`);

  return await svgToPng(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}

module.exports = {
  isHelper: true,
  PLAYER_COLORS,
  renderSnakeLadderBoard,
  renderLudoBoard,
  renderMonopolyBoard,
  renderUnoTable,
  renderUnoHandCanvas,
  renderPokerTable,
  renderPokerHandCanvas,
};
