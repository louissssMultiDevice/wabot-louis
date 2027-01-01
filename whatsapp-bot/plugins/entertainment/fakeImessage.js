'use strict';

/**
 * plugins/entertainment/fakeImessage.js — Fake iPhone iMessage Generator (.fakei / .imsg)
 * Renders authentic iOS dark/light iMessage chat mockup PNGs with Apple Color Emojis.
 */

const { section } = require('../../lib/formatter');
const {
  FONT_FAMILY,
  esc,
  wrapByWidth,
  formatCurrentTimeHHMM,
  extractClockHHMM,
  isHttpUrl,
  splitMockupArgs,
  parseThemeToken,
  parseOrientationToken,
  looksLikeTimeLabel,
  resolveMockupAvatarDataUri,
  renderAvatarSvg,
  renderIosStatusBarSvg,
  svgToPngWithAppleEmoji,
  estimateTextRunWidth,
} = require('./fakeMockupHelpers');

const THEMES = {
  dark: {
    bg: '#000000',
    headerBg: '#111113',
    border: '#2c2c2e',
    text: '#ffffff',
    sub: '#8e8e93',
    inBubble: '#262629',
    inText: '#ffffff',
    outBubble: '#0a84ff',
    outText: '#ffffff',
    inputBg: '#000000',
    inputBorder: '#3a3a3c',
    pillBg: '#2c2c2e',
  },
  light: {
    bg: '#ffffff',
    headerBg: '#f6f6f6',
    border: '#d1d1d6',
    text: '#000000',
    sub: '#6e6e73',
    inBubble: '#e9e9eb',
    inText: '#000000',
    outBubble: '#007aff',
    outText: '#ffffff',
    inputBg: '#ffffff',
    inputBorder: '#c7c7cc',
    pillBg: '#e9e9eb',
  },
};

function parseImessageInput(rawText, fallbackName = 'Ayang') {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  let theme = 'dark';
  let orientation = 'portrait';
  let name = fallbackName;
  let timeLabel = formatCurrentTimeHHMM();
  let avatarUrl = null;
  const messages = [];

  // Single-line shorthand: `.fakei namakontak, chat, jam [, light/dark] [, portrait/landscape] [, ppUrl]` (or pipe `|`)
  if (lines.length === 1 && (lines[0].includes('|') || lines[0].includes(','))) {
    const { delimiter, parts } = splitMockupArgs(lines[0]);
    const work = parts.filter((p, idx) => idx < 2 || p.length > 0);
    if (work.length >= 2) {
      let timeCaptured = false;
      // Pop optional trailing flags (URL, theme, orientation, time) while keeping name + at least one message chunk
      while (work.length > 2) {
        const last = work[work.length - 1];
        if (!last) {
          work.pop();
          continue;
        }
        if (!avatarUrl && isHttpUrl(last)) {
          avatarUrl = last;
          work.pop();
          continue;
        }
        const parsedTheme = parseThemeToken(last);
        if (parsedTheme) {
          theme = parsedTheme;
          work.pop();
          continue;
        }
        const parsedOri = parseOrientationToken(last);
        if (parsedOri) {
          orientation = parsedOri;
          work.pop();
          continue;
        }
        if (!timeCaptured && looksLikeTimeLabel(last)) {
          const norm = extractClockHHMM(last);
          timeLabel = norm && !/\b(?:wib|wita|wit|am|pm)\b/i.test(last) ? norm : last.slice(0, 16);
          timeCaptured = true;
          work.pop();
          continue;
        }
        break;
      }

      name = (work[0] || fallbackName).slice(0, 26);
      const body = work
        .slice(1)
        .join(delimiter === '|' ? ' | ' : ', ')
        .trim();
      if (!body) return null;
      if (/^(?:out|aku|me|saya|kanan)\s*:/i.test(body)) {
        messages.push({ side: 'out', text: body.replace(/^(?:out|aku|me|saya|kanan)\s*:/i, '').trim() });
      } else {
        messages.push({ side: 'in', text: body.replace(/^(?:in|dia|kiri)\s*:/i, '').trim() });
      }
      return { name, theme, orientation, timeLabel, avatarUrl, messages };
    }
  }

  // Multi-line conversation format
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (isHttpUrl(ln) && !avatarUrl) {
      avatarUrl = ln;
      continue;
    }
    const lineTheme = parseThemeToken(ln);
    if (lineTheme) {
      theme = lineTheme;
      continue;
    }
    const lineOri = parseOrientationToken(ln);
    if (lineOri) {
      orientation = lineOri;
      continue;
    }
    if (/^(?:out|aku|me|saya|kanan)\s*:/i.test(ln)) {
      messages.push({ side: 'out', text: ln.replace(/^(?:out|aku|me|saya|kanan)\s*:/i, '').trim() });
    } else if (/^(?:in|dia|kiri)\s*:/i.test(ln)) {
      messages.push({ side: 'in', text: ln.replace(/^(?:in|dia|kiri)\s*:/i, '').trim() });
    } else if (i === 0 && messages.length === 0) {
      const { parts: headerParts } = splitMockupArgs(ln);
      name = (headerParts[0] || fallbackName).slice(0, 26);
      for (let h = 1; h < headerParts.length; h++) {
        const tok = headerParts[h];
        if (!tok) continue;
        if (!avatarUrl && isHttpUrl(tok)) {
          avatarUrl = tok;
          continue;
        }
        const ht = parseThemeToken(tok);
        if (ht) {
          theme = ht;
          continue;
        }
        const ho = parseOrientationToken(tok);
        if (ho) {
          orientation = ho;
          continue;
        }
        if (looksLikeTimeLabel(tok) || h === 1) {
          const norm = extractClockHHMM(tok);
          timeLabel = norm && !/\b(?:wib|wita|wit|am|pm)\b/i.test(tok) ? norm : tok.slice(0, 16);
        }
      }
    } else {
      messages.push({ side: 'in', text: ln });
    }
  }

  const validMsgs = messages.filter((m) => m.text).slice(0, 12);
  if (validMsgs.length === 0) return null;
  return { name, theme, orientation, timeLabel, avatarUrl, messages: validMsgs };
}

async function renderFakeImessagePng({
  name,
  theme = 'dark',
  orientation = 'portrait',
  timeLabel,
  messages,
  avatarDataUri = null,
}) {
  const isLandscape = orientation === 'landscape';
  const width = isLandscape ? 1280 : 720;
  const pal = THEMES[theme] || THEMES.dark;
  const fontSize = isLandscape ? 25 : 24;
  const lineHeight = isLandscape ? 34 : 32;
  const maxBubbleTextW = isLandscape ? 680 : 420;
  const sideMargin = isLandscape ? 48 : 28;
  const padX = 22;
  const padY = 14;

  // Measure every bubble dynamically
  let cursorY = 198;
  const laidOut = [];
  let lastOutIndex = -1;

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const wrapped = wrapByWidth(m.text, maxBubbleTextW, fontSize, false, 8);
    const maxLineW = Math.max(
      28,
      ...wrapped.map((ln) => estimateTextRunWidth(ln, fontSize, false))
    );
    const bubbleW = Math.min(maxBubbleTextW + padX * 2 + 12, Math.max(76, Math.ceil(maxLineW) + padX * 2 + 8));
    const bubbleH = Math.max(52, wrapped.length * lineHeight + padY * 2 - 4);
    const isLastOfGroup = i === messages.length - 1 || messages[i + 1].side !== m.side;
    const x = m.side === 'out' ? width - sideMargin - bubbleW : sideMargin;
    if (m.side === 'out') lastOutIndex = i;

    laidOut.push({
      ...m,
      wrapped,
      x,
      y: cursorY,
      w: bubbleW,
      h: bubbleH,
      isLastOfGroup,
    });
    cursorY += bubbleH + (isLastOfGroup ? 16 : 6);
  }

  const showDelivered = lastOutIndex >= 0;
  const messagesEndY = cursorY + (showDelivered ? 20 : 8);
  const composerY = isLandscape
    ? Math.max(messagesEndY + 24, 720 - 116)
    : Math.max(messagesEndY + 24, 340);
  const height = composerY + 116;

  const bubblesSvg = laidOut
    .map((b, i) => {
      const bg = b.side === 'out' ? pal.outBubble : pal.inBubble;
      const fg = b.side === 'out' ? pal.outText : pal.inText;
      const tail = b.isLastOfGroup
        ? b.side === 'out'
          ? `<path d="M ${b.x + b.w - 14} ${b.y + b.h - 2} Q ${b.x + b.w + 4} ${b.y + b.h + 2} ${b.x + b.w + 8} ${b.y + b.h - 2} Q ${b.x + b.w - 1} ${b.y + b.h - 10} ${b.x + b.w - 2} ${b.y + b.h - 18} Z" fill="${bg}"/>`
          : `<path d="M ${b.x + 14} ${b.y + b.h - 2} Q ${b.x - 4} ${b.y + b.h + 2} ${b.x - 8} ${b.y + b.h - 2} Q ${b.x + 1} ${b.y + b.h - 10} ${b.x + 2} ${b.y + b.h - 18} Z" fill="${bg}"/>`
        : '';

      const linesSvg = b.wrapped
        .map((ln, li) => {
          const ly = b.y + padY + 22 + li * lineHeight;
          return `<text x="${b.x + padX}" y="${ly}" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="400" fill="${fg}">${esc(ln)}</text>`;
        })
        .join('\n');

      const deliveredSvg = i === lastOutIndex && i === laidOut.length - 1
        ? `<text x="${b.x + b.w - 4}" y="${b.y + b.h + 18}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="${pal.sub}">Delivered</text>`
        : '';

      return `
        <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="24" fill="${bg}"/>
        ${tail}
        ${linesSvg}
        ${deliveredSvg}
      `;
    })
    .join('\n');

  const displayTime = timeLabel || formatCurrentTimeHHMM();
  const statusBarClock = extractClockHHMM(displayTime) || formatCurrentTimeHHMM();
  const headerStamp = extractClockHHMM(displayTime) ? `iMessage · Hari Ini ${displayTime}` : `iMessage · ${displayTime}`;

  const pillNameW = Math.max(96, Math.ceil(estimateTextRunWidth(`${name} ›`, 16, true)) + 28);
  const pillNameX = Math.round((width - pillNameW) / 2);

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="imsgHeaderGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${pal.headerBg}" stop-opacity="0.98"/>
      <stop offset="100%" stop-color="${pal.headerBg}" stop-opacity="0.92"/>
    </linearGradient>
    <linearGradient id="imsgOutGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${theme === 'light' ? '#1c8fff' : '#2494ff'}"/>
      <stop offset="100%" stop-color="${pal.outBubble}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="${pal.bg}"/>

  <!-- Frosted Header Surface -->
  <rect x="0" y="0" width="${width}" height="158" fill="url(#imsgHeaderGrad)"/>
  <line x1="0" y1="158" x2="${width}" y2="158" stroke="${pal.border}" stroke-opacity="0.85" stroke-width="0.9"/>

  ${renderIosStatusBarSvg(width, pal.text, statusBarClock)}

  <!-- Back Chevron + Unread Pill -->
  <path d="M 38 82 L 24 96 L 38 110" fill="none" stroke="#0a84ff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="44" y="84" width="32" height="24" rx="12" fill="#0a84ff"/>
  <text x="60" y="96.5" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#ffffff">3</text>

  <!-- Video Call (FaceTime) Icon -->
  <g transform="translate(${width - 66}, 86)" fill="none" stroke="#0a84ff" stroke-width="2.4" stroke-linejoin="round">
    <rect x="0" y="4" width="23" height="16" rx="4.5"/>
    <path d="M 23 9 L 32 4 L 32 20 L 23 15 Z"/>
  </g>

  <!-- Contact Avatar & iOS 17/18 Name Pill -->
  ${renderAvatarSvg(width / 2, 85, 29, name, avatarDataUri)}
  <rect x="${pillNameX}" y="121" width="${pillNameW}" height="26" rx="13" fill="${pal.pillBg}" fill-opacity="${theme === 'light' ? '0.88' : '0.78'}"/>
  <text x="${width / 2}" y="134.5" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="15.5" font-weight="600" fill="${pal.text}">${esc(name)} ›</text>

  <!-- Timestamp Header -->
  <text x="${width / 2}" y="182" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="500" fill="${pal.sub}">${esc(headerStamp)}</text>

  <!-- Message Bubbles -->
  ${bubblesSvg}

  <!-- Bottom Composer Bar -->
  <circle cx="48" cy="${composerY + 26}" r="21" fill="${pal.pillBg}"/>
  <path d="M 48 ${composerY + 17} V ${composerY + 35} M 39 ${composerY + 26} H ${57}" stroke="${pal.sub}" stroke-width="2.8" stroke-linecap="round"/>

  <rect x="82" y="${composerY + 4}" width="${width - 110}" height="44" rx="22" fill="${pal.inputBg}" stroke="${pal.inputBorder}" stroke-width="1.3"/>
  <text x="104" y="${composerY + 26.5}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" fill="${pal.sub}">iMessage</text>
  <!-- iOS Audio Message Waveform Icon -->
  <g transform="translate(${width - 62}, ${composerY + 15})" stroke="${pal.sub}" stroke-width="2.2" stroke-linecap="round">
    <line x1="0" y1="8" x2="0" y2="14"/>
    <line x1="5" y1="4" x2="5" y2="18"/>
    <line x1="10" y1="1" x2="10" y2="21"/>
    <line x1="15" y1="5" x2="15" y2="17"/>
    <line x1="20" y1="8" x2="20" y2="14"/>
  </g>

  <!-- iOS Home Indicator -->
  <rect x="${width / 2 - 112}" y="${height - 20}" width="224" height="5.5" rx="2.75" fill="${pal.text}" opacity="0.34"/>
</svg>`.trim();

  return svgToPngWithAppleEmoji(svg);
}

module.exports = {
  name: 'fakeimessage',
  description: 'Membuat screenshot fake iPhone iMessage realistis (dark/light mode, multi-bubble, emoji iPhone presisi).',
  command: ['fakei'],
  alias: ['imsg', 'imessage'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    fakei: '`.fakei namakontak, chat, jam [, light/dark] [, portrait/landscape] [, url_pp]` (bisa reply kontak/foto untuk PP).',
  },
  renderFakeImessagePng,
  parseImessageInput,
  async execute(ctx) {
    const { text, prefix, senderName, sock, rawMessage } = ctx;
    if (!text) {
      return section('💬 FAKE iPHONE iMESSAGE', [
        '*1. Format Cepat:*',
        `\`${prefix}fakei Ayang, Lagi dimana nih? 🥺, 21:40\``,
        `\`${prefix}fakei Budi, Gas nongkrong!, 20:15, light, landscape\``,
        `\`${prefix}fakei Budi, Halo!, 21:40, potrait, https://.../pp.jpg\``,
        '',
        '*2. Obrolan Multi-Bubble:*',
        '```',
        `${prefix}fakei Ayang, 21:40, dark, landscape`,
        'in: Lagi dimana?',
        'out: Lagi di jalan bentar lagi nyampe!',
        'in: Oke hati-hati ya ❤️',
        '```',
        '_Tersedia mode `portrait` (default) & `landscape`. PP otomatis dari reply pesan/foto/mention atau URL gambar._',
      ].join('\n'));
    }

    const parsed = parseImessageInput(text, senderName || 'Ayang');
    if (!parsed) {
      return `Format belum lengkap. Contoh: \`${prefix}fakei Ayang, Lagi ngapain? ❤️, 21:40\``;
    }

    const avatarDataUri = await resolveMockupAvatarDataUri({
      sock,
      rawMessage,
      avatarUrl: parsed.avatarUrl,
      allowQuotedImageAsAvatar: true,
    });

    const png = await renderFakeImessagePng({ ...parsed, avatarDataUri });
    return {
      media: {
        type: 'image',
        buffer: png,
        mimeType: 'image/png',
        caption: `💬 Fake iMessage *${parsed.name}* (${parsed.theme === 'light' ? 'Light' : 'Dark'} · ${parsed.orientation === 'landscape' ? 'Landscape' : 'Portrait'})`,
      },
    };
  },
};
