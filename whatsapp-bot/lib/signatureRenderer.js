'use strict';

/**
 * signatureRenderer.js — Unified "Neara Signature" Visual Identity Engine
 * Produces unmistakable obsidian-slate / teal architectural PNG cards (via sharp + SVG)
 * with monospace serial stamps, subtle ambient glow, waveform motifs, and optional QR codes.
 */

const crypto = require('crypto');
const sharp = require('sharp');
const QRCode = require('qrcode');

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 640;

const VARIANT_META = {
  vn_summary: {
    eyebrow: 'VOICE INTELLIGENCE · TL;DR',
    accent: '#2dd4bf',
    accentDim: '#0f766e',
    badge: 'VOICE-FIRST',
  },
  memory_card: {
    eyebrow: 'LONG-TERM MEMORY VAULT',
    accent: '#38bdf8',
    accentDim: '#0369a1',
    badge: 'MEMORY NODE',
  },
  session_ticket: {
    eyebrow: 'LIVE INTERACTIVE WEB SESSION',
    accent: '#5eead4',
    accentDim: '#0f766e',
    badge: 'LIVE SYNC',
  },
  ambient_insight: {
    eyebrow: 'ZERO-COMMAND AMBIENT SCAN',
    accent: '#a7f3d0',
    accentDim: '#047857',
    badge: 'AUTO-DETECT',
  },
  signature: {
    eyebrow: 'NEARA SIGNATURE EDITION',
    accent: '#2dd4bf',
    accentDim: '#0f766e',
    badge: 'VERIFIED',
  },
};

function escXml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateSerial(prefix = 'NRA') {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  const yr = String(new Date().getFullYear()).slice(-2);
  return `${prefix}-${token.slice(0, 4)}-${yr}`;
}

function wrapLines(text, maxChars = 48, maxLines = 5) {
  const rawParagraphs = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);

  const lines = [];
  for (const para of rawParagraphs) {
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > maxChars && current) {
        lines.push(current);
        current = word;
        if (lines.length >= maxLines) return lines;
      } else {
        current = next;
      }
    }
    if (current) {
      lines.push(current);
      if (lines.length >= maxLines) return lines;
    }
  }
  return lines.slice(0, maxLines);
}

function buildWaveformSvg(x, y, count = 28, accent = '#2dd4bf') {
  const bars = [];
  const heights = [12, 24, 38, 18, 46, 30, 52, 22, 40, 16, 48, 34, 20, 44, 28, 36, 14, 50, 26, 42, 18, 32, 46, 22, 36, 20, 28, 14];
  for (let i = 0; i < count; i++) {
    const h = heights[i % heights.length];
    const bx = x + i * 14;
    const by = y + (54 - h) / 2;
    const opacity = i % 3 === 0 ? '0.95' : '0.45';
    bars.push(`<rect x="${bx}" y="${by.toFixed(1)}" width="6" height="${h}" rx="3" fill="${accent}" fill-opacity="${opacity}"/>`);
  }
  return bars.join('');
}

async function buildSignatureSvg({
  variant = 'signature',
  title = 'Neara Signature',
  subtitle = 'Dekat Meski Jauh',
  body = '',
  bullets = [],
  metaLeft = 'NEARA.ID',
  metaRight = '',
  serial = '',
  qrUrl = '',
  footerNote = 'Neara Bot · Unified Visual Identity',
} = {}) {
  const v = VARIANT_META[variant] || VARIANT_META.signature;
  const serialCode = serial || generateSerial('NRA');
  const nowLabel = new Date().toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const rightStamp = metaRight || `${nowLabel} WIB`;

  const hasQr = Boolean(qrUrl);
  const textMaxChars = hasQr ? 35 : 52;
  const titleLines = wrapLines(title, hasQr ? 24 : 32, 2);

  let qrDataUrl = '';
  if (hasQr) {
    try {
      qrDataUrl = await QRCode.toDataURL(qrUrl, {
        width: 240,
        margin: 1,
        color: { dark: '#0b1114', light: '#f4f7f6' },
      });
    } catch {
      qrDataUrl = '';
    }
  }

  const contentLines = [];
  if (Array.isArray(bullets) && bullets.length > 0) {
    for (const b of bullets.slice(0, 4)) {
      const wrapped = wrapLines(b, textMaxChars - 2, 2);
      wrapped.forEach((line, idx) => {
        contentLines.push({
          text: idx === 0 ? line : line,
          isBulletStart: idx === 0,
          isBulletCont: idx > 0,
        });
      });
    }
  } else if (body) {
    for (const line of wrapLines(body, textMaxChars, 6)) {
      contentLines.push({ text: line, isBulletStart: false, isBulletCont: false });
    }
  }

  const titleStartY = 200;
  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="72" y="${titleStartY + i * 54}" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="44" fill="#f1f5f9" letter-spacing="-0.8">${escXml(line)}</text>`
    )
    .join('');

  const subY = titleStartY + titleLines.length * 54 + 6;
  const bodyStartY = subY + 46;
  const bodySvg = contentLines
    .slice(0, 6)
    .map((item, idx) => {
      const ly = bodyStartY + idx * 36;
      if (item.isBulletStart) {
        return `<circle cx="80" cy="${ly - 7}" r="4.5" fill="${v.accent}"/>
<text x="98" y="${ly}" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#cbd5e1">${escXml(item.text)}</text>`;
      }
      if (item.isBulletCont) {
        return `<text x="98" y="${ly}" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#94a3b8">${escXml(item.text)}</text>`;
      }
      return `<text x="72" y="${ly}" font-family="DejaVu Sans, Arial, sans-serif" font-size="23" fill="#cbd5e1">${escXml(item.text)}</text>`;
    })
    .join('');

  const decorativeBlock =
    variant === 'vn_summary'
      ? buildWaveformSvg(72, 466, 24, v.accent)
      : '';

  const qrBlock = qrDataUrl
    ? `
    <rect x="756" y="168" width="252" height="296" rx="22" fill="#111a1e" stroke="${v.accent}" stroke-opacity="0.35" stroke-width="1.5"/>
    <rect x="780" y="192" width="204" height="204" rx="14" fill="#f4f7f6"/>
    <image href="${qrDataUrl}" x="790" y="202" width="184" height="184" />
    <text x="882" y="426" text-anchor="middle" font-family="DejaVu Sans Mono, monospace" font-weight="700" font-size="14" fill="${v.accent}" letter-spacing="1.8">SCAN TO OPEN</text>
    <text x="882" y="446" text-anchor="middle" font-family="DejaVu Sans Mono, monospace" font-size="11" fill="#94a3b8">${escXml(metaLeft)}</text>`
    : `
    <line x1="880" y1="150" x2="1008" y2="150" stroke="${v.accent}" stroke-opacity="0.35" stroke-width="1.5"/>
    <text x="1008" y="178" text-anchor="end" font-family="DejaVu Sans Mono, monospace" font-size="12" fill="#64748b" letter-spacing="1.4">${escXml(serialCode)}</text>`;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070c0f"/>
      <stop offset="55%" stop-color="#0b1114"/>
      <stop offset="100%" stop-color="#0e1f22"/>
    </linearGradient>
    <radialGradient id="glowTop" cx="85%" cy="15%" r="55%">
      <stop offset="0%" stop-color="${v.accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#0b1114" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowBot" cx="10%" cy="95%" r="48%">
      <stop offset="0%" stop-color="${v.accentDim}" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0b1114" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="36" height="36" patternUnits="userSpaceOnUse">
      <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#ffffff" stroke-opacity="0.028" stroke-width="1"/>
    </pattern>
  </defs>

  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="32" fill="url(#bgGrad)"/>
  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="32" fill="url(#glowTop)"/>
  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="32" fill="url(#glowBot)"/>
  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="32" fill="url(#grid)"/>

  <!-- Outer hairline border -->
  <rect x="20" y="20" width="${CARD_WIDTH - 40}" height="${CARD_HEIGHT - 40}" rx="24" fill="none" stroke="${v.accent}" stroke-opacity="0.22" stroke-width="1.5"/>

  <!-- Top Header Strip -->
  <g>
    <rect x="72" y="64" width="36" height="36" rx="10" fill="${v.accentDim}"/>
    <text x="90" y="89" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="800" font-size="20" fill="#f8fafc">N</text>
    <text x="122" y="80" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="16" fill="#f8fafc" letter-spacing="1.6">NEARA</text>
    <text x="122" y="96" font-family="DejaVu Sans Mono, monospace" font-size="11" fill="${v.accent}" letter-spacing="1.2">${escXml(v.eyebrow)}</text>

    <rect x="850" y="64" width="158" height="32" rx="8" fill="${v.accent}" fill-opacity="0.12" stroke="${v.accent}" stroke-opacity="0.4" stroke-width="1"/>
    <text x="929" y="85" text-anchor="middle" font-family="DejaVu Sans Mono, monospace" font-weight="700" font-size="12" fill="${v.accent}" letter-spacing="1.5">${escXml(v.badge)}</text>
  </g>

  <line x1="72" y1="126" x2="1008" y2="126" stroke="#334155" stroke-opacity="0.55" stroke-width="1"/>

  <!-- Main Content -->
  ${titleSvg}
  <text x="72" y="${subY}" font-family="DejaVu Sans Mono, monospace" font-size="16" fill="${v.accent}" letter-spacing="0.4">${escXml(subtitle)}</text>
  ${bodySvg}
  ${decorativeBlock}
  ${qrBlock}

  <!-- Footer Strip -->
  <line x1="72" y1="544" x2="1008" y2="544" stroke="#334155" stroke-opacity="0.55" stroke-width="1"/>
  <text x="72" y="578" font-family="DejaVu Sans Mono, monospace" font-size="13" fill="#94a3b8" letter-spacing="0.6">${escXml(footerNote)}</text>
  <text x="540" y="578" text-anchor="middle" font-family="DejaVu Sans Mono, monospace" font-weight="700" font-size="13" fill="${v.accent}" letter-spacing="1.6">${escXml(serialCode)}</text>
  <text x="1008" y="578" text-anchor="end" font-family="DejaVu Sans Mono, monospace" font-size="13" fill="#94a3b8">${escXml(rightStamp)}</text>
</svg>`;

  return { svg, serialCode };
}

async function renderSignatureCard(options = {}) {
  const { svg, serialCode } = await buildSignatureSvg(options);
  const buffer = await sharp(Buffer.from(svg, 'utf8')).png({ compressionLevel: 8 }).toBuffer();
  return { buffer, serialCode, mimeType: 'image/png', fileName: `neara-${serialCode.toLowerCase()}.png` };
}

module.exports = {
  renderSignatureCard,
  buildSignatureSvg,
  generateSerial,
  VARIANT_META,
};
