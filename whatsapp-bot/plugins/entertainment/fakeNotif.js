'use strict';

/**
 * plugins/entertainment/fakeNotif.js — Authentic iOS 17/18 Notification Generator
 * Supports: wa/whatsapp, ig/instagram, tt/tiktok, x/twitter, dana, gopay
 * Modes: lock (default iOS Lock Screen) | banner (compact floating notification)
 * Themes: dark (default frosted glass) | light (authentic milky frosted glass)
 * Safety: dana & gopay mockups include a subtle inline SIMULASI label next to the time.
 */

const {
  FONT_FAMILY,
  esc,
  wrapByWidth,
  formatCurrentTimeHHMM,
  getBotTimezone,
  extractClockHHMM,
  isHttpUrl,
  splitMockupArgs,
  parseThemeToken,
  parseOrientationToken,
  looksLikeTimeLabel,
  resolveMockupAvatarDataUri,
  renderAvatarSvg,
  svgToPngWithAppleEmoji,
  estimateTextRunWidth,
} = require('./fakeMockupHelpers');

const APP_CONFIGS = {
  wa: {
    key: 'wa',
    label: 'WhatsApp',
    aliases: ['wa', 'whatsapp'],
    isFinancial: false,
    accent: '#25D366',
    wallDark: ['#071f1a', '#0c1c29', '#111122'],
    wallLight: ['#d1fae5', '#e0f2fe', '#eef2ff'],
    orbA: '#10b981',
    orbB: '#0ea5e9',
    defaultTitle: 'Budi Santoso',
    defaultMessage: 'Eh bro, jadi nongkrong malam ini? 😎',
  },
  ig: {
    key: 'ig',
    label: 'Instagram',
    aliases: ['ig', 'instagram', 'insta'],
    isFinancial: false,
    accent: '#E1306C',
    wallDark: ['#2a0f2e', '#1a1230', '#0c111e'],
    wallLight: ['#fce7f3', '#ffedd5', '#e0e7ff'],
    orbA: '#ec4899',
    orbB: '#f97316',
    defaultTitle: 'neara.id',
    defaultMessage: 'menyukai cerita Anda ❤️',
  },
  tt: {
    key: 'tt',
    label: 'TikTok',
    aliases: ['tt', 'tiktok'],
    isFinancial: false,
    accent: '#25F4EE',
    wallDark: ['#091b22', '#170f21', '#07090f'],
    wallLight: ['#cffafe', '#ffe4e6', '#f1f5f9'],
    orbA: '#06b6d4',
    orbB: '#f43f5e',
    defaultTitle: '@nearavibes',
    defaultMessage: 'mengomentari video Anda: "Keren banget! 🔥"',
  },
  x: {
    key: 'x',
    label: 'X',
    aliases: ['x', 'twitter', 'twt'],
    isFinancial: false,
    accent: '#64748B',
    wallDark: ['#0f172a', '#111827', '#060911'],
    wallLight: ['#e2e8f0', '#f1f5f9', '#dbeafe'],
    orbA: '#3b82f6',
    orbB: '#6366f1',
    defaultTitle: 'Neara Updates',
    defaultMessage: 'membalas postingan Anda: "Setuju banget sih 🙌"',
  },
  dana: {
    key: 'dana',
    label: 'DANA',
    aliases: ['dana'],
    isFinancial: true,
    accent: '#118EEA',
    wallDark: ['#07223d', '#0b1e36', '#061121'],
    wallLight: ['#dbeafe', '#e0f2fe', '#eef2ff'],
    orbA: '#0ea5e9',
    orbB: '#2563eb',
    defaultTitle: 'DANA',
    defaultMessage: 'Hai! Saldo DANA kamu masuk sebesar Rp50.000.',
  },
  gopay: {
    key: 'gopay',
    label: 'GoPay',
    aliases: ['gopay', 'go-pay'],
    isFinancial: true,
    accent: '#00AED6',
    wallDark: ['#062936', '#0b1d2b', '#061018'],
    wallLight: ['#cffafe', '#e0f2fe', '#ecfeff'],
    orbA: '#06b6d4',
    orbB: '#0284c7',
    defaultTitle: 'GoPay',
    defaultMessage: 'Saldo GoPay masuk sebesar Rp50.000 berhasil ditambahkan.',
  },
};

function normalizeAppKey(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  for (const cfg of Object.values(APP_CONFIGS)) {
    if (cfg.aliases.includes(clean)) return cfg.key;
  }
  return null;
}

function parseShorthandRupiah(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/^rp\.?\s*/i, '');
  const m = clean.match(/^(\d+(?:[.,]\d+)?)\s*(k|rb|ribu|jt|juta)?$/i);
  if (!m) return null;
  let num = Number(m[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'k' || unit === 'rb' || unit === 'ribu') {
    if (m[1].includes('.') || m[1].includes(',')) num = Number(m[1].replace(',', '.')) * 1000;
    else num *= 1000;
  } else if (unit === 'jt' || unit === 'juta') {
    num = Number(m[1].replace(',', '.')) * 1_000_000;
  }
  if (num < 100) return null;
  return `Rp${Math.round(num).toLocaleString('id-ID')}`;
}

function renderAppIconSvg(appKey, x, y, size = 50) {
  const s = size / 56;
  const r = 13.5;
  if (appKey === 'wa') {
    return `
      <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
        <rect width="56" height="56" rx="${r}" fill="url(#waGrad)"/>
        <!-- Crisp WhatsApp speech bubble outline -->
        <path d="M 12.6 43.2 L 15.1 35.1 A 15.7 15.7 0 1 1 20.6 40.7 Z" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/>
        <!-- Clean solid closed WhatsApp phone handset -->
        <path d="M 22.9 19.6 C 22.3 19.6 21.3 19.9 20.5 20.8 C 19.7 21.7 19.2 22.9 19.2 24.4 C 19.2 26.7 20.6 29.2 22.8 31.6 C 25.2 34.1 28.0 35.7 30.8 36.1 C 32.3 36.3 33.7 35.9 34.8 35.1 C 35.6 34.5 36.2 33.5 36.2 32.5 C 36.2 32.1 36.0 31.8 35.5 31.5 L 31.9 29.6 C 31.4 29.3 30.9 29.5 30.5 29.9 L 29.3 31.2 C 29.0 31.5 28.6 31.6 28.2 31.4 C 27.1 30.9 26.1 30.2 25.2 29.3 C 24.3 28.4 23.6 27.3 23.1 26.2 C 22.9 25.8 23.0 25.4 23.3 25.1 L 24.5 23.9 C 24.9 23.5 25.1 23.0 24.8 22.5 L 23.6 20.1 C 23.4 19.8 23.2 19.6 22.9 19.6 Z" fill="#ffffff"/>
      </g>
    `;
  }
  if (appKey === 'ig') {
    return `
      <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
        <rect width="56" height="56" rx="${r}" fill="url(#igGrad)"/>
        <rect x="13" y="13" width="30" height="30" rx="8.8" fill="none" stroke="#ffffff" stroke-width="3.2"/>
        <circle cx="28" cy="28" r="7.2" fill="none" stroke="#ffffff" stroke-width="3.2"/>
        <circle cx="36.4" cy="19.6" r="2.2" fill="#ffffff"/>
      </g>
    `;
  }
  if (appKey === 'tt') {
    return `
      <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
        <rect width="56" height="56" rx="${r}" fill="#09090b" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1"/>
        <path d="M 31 12 L 31 32.5 A 7 7 0 1 1 25.5 25.6 L 25.5 30.2 A 2.6 2.6 0 1 0 27.5 32.7 L 27.5 12 Z M 31 12 C 32.4 16.5 35.8 19.3 40.5 19.8 L 40.5 24 C 36.8 23.7 33.6 22.2 31 19.7" fill="#25f4ee" transform="translate(-1.8,-1)"/>
        <path d="M 31 12 L 31 32.5 A 7 7 0 1 1 25.5 25.6 L 25.5 30.2 A 2.6 2.6 0 1 0 27.5 32.7 L 27.5 12 Z M 31 12 C 32.4 16.5 35.8 19.3 40.5 19.8 L 40.5 24 C 36.8 23.7 33.6 22.2 31 19.7" fill="#fe2c55" transform="translate(1.8,1)"/>
        <path d="M 31 12 L 31 32.5 A 7 7 0 1 1 25.5 25.6 L 25.5 30.2 A 2.6 2.6 0 1 0 27.5 32.7 L 27.5 12 Z M 31 12 C 32.4 16.5 35.8 19.3 40.5 19.8 L 40.5 24 C 36.8 23.7 33.6 22.2 31 19.7" fill="#ffffff"/>
      </g>
    `;
  }
  if (appKey === 'x') {
    return `
      <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
        <rect width="56" height="56" rx="${r}" fill="#050505" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1"/>
        <path d="M 15.5 14.5 L 22.4 14.5 L 28.8 23.6 L 36.4 14.5 L 39.8 14.5 L 30.5 25.6 L 41 40.5 L 34.1 40.5 L 27.2 30.7 L 19 40.5 L 15.6 40.5 L 25.5 28.7 Z M 19.8 17.1 L 34.6 38 L 36.8 38 L 22 17.1 Z" fill="#ffffff"/>
      </g>
    `;
  }
  if (appKey === 'dana') {
    return `
      <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
        <rect width="56" height="56" rx="${r}" fill="url(#danaGrad)"/>
        <!-- Iconic smooth DANA ribbon wave -->
        <path d="M 10 18.8 C 16.8 14.0 23.0 14.0 29.0 18.4 C 34.6 22.4 39.8 22.4 46 18.2 L 46 29.0 C 39.8 33.2 34.6 33.2 29.0 29.2 C 23.0 24.8 16.8 24.8 10 29.6 Z" fill="#ffffff"/>
        <!-- Clean DANA wordmark with balanced bottom margin -->
        <text x="28" y="43.8" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="10.4" font-weight="800" fill="#ffffff" letter-spacing="0.8">DANA</text>
      </g>
    `;
  }
  return `
    <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
      <rect width="56" height="56" rx="${r}" fill="url(#gopayGrad)"/>
      <!-- Back peeking wallet flap (layered GoPay style) -->
      <path d="M 14.5 19.5 C 14.5 16.8 16.6 14.6 19.3 14.2 L 34.8 12.0 C 37.1 11.7 39.0 13.4 39.0 15.7 L 39.0 19.5 Z" fill="#ffffff" fill-opacity="0.72"/>
      <!-- Bold solid white GoPay wallet body -->
      <rect x="10.5" y="18.5" width="35" height="26.5" rx="7" fill="#ffffff"/>
      <!-- Flush cyan right-hand clasp slot + white dot -->
      <path d="M 36.8 26.5 H 45.5 V 37.0 H 36.8 A 5.25 5.25 0 0 1 36.8 26.5 Z" fill="#009cc4"/>
      <circle cx="37.2" cy="31.75" r="2.75" fill="#ffffff"/>
    </g>
  `;
}

function formatLockDate(timezone = getBotTimezone()) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date());
  } catch {
    return 'Senin, 1 Januari';
  }
}

function renderStatusBarSimple(width, fg) {
  return `
    <text x="42" y="34" font-family="${FONT_FAMILY}" font-size="15" font-weight="600" fill="${fg}" fill-opacity="0.92">Telkomsel</text>
    <rect x="${width / 2 - 58}" y="14" width="116" height="32" rx="16" fill="#000000"/>
    <g fill="${fg}" fill-opacity="0.92" transform="translate(${width - 118}, 22)">
      <rect x="0" y="9" width="3.5" height="5" rx="1"/>
      <rect x="5.5" y="6.5" width="3.5" height="7.5" rx="1"/>
      <rect x="11" y="3.5" width="3.5" height="10.5" rx="1"/>
      <rect x="16.5" y="0" width="3.5" height="14" rx="1"/>
      <path d="M 31 12.5 a 1.8 1.8 0 1 0 3.6 0 a 1.8 1.8 0 1 0 -3.6 0 M 28.2 9.2 a 7 7 0 0 1 9.2 0 M 25.5 6.2 a 11 11 0 0 1 14.6 0" fill="none" stroke="${fg}" stroke-opacity="0.92" stroke-width="1.9" stroke-linecap="round"/>
      <rect x="47" y="1.5" width="24" height="12" rx="3.5" fill="none" stroke="${fg}" stroke-opacity="0.65" stroke-width="1.4"/>
      <rect x="49.5" y="4" width="18" height="7" rx="1.5" fill="${fg}"/>
      <rect x="72.5" y="5" width="2" height="5" rx="1" fill="${fg}" fill-opacity="0.55"/>
    </g>
  `;
}

function renderNotifCardSvg({
  appKey,
  cfg,
  cardX,
  cardY,
  cardW,
  title,
  msgLines,
  timeLabel,
  isLight,
  isFinancial,
  avatarDataUri = null,
}) {
  const iconSize = 50;
  const iconX = cardX + 18;
  const textX = iconX + iconSize + 15;
  const textMaxW = cardX + cardW - textX - 20;
  const lineH = 26;

  const rightReserve = isFinancial
    ? Math.max(150, Math.ceil(estimateTextRunWidth(`simulasi · ${timeLabel}`, 14, false)) + 24)
    : Math.max(88, Math.ceil(estimateTextRunWidth(timeLabel, 14, false)) + 20);
  const titleLines = wrapByWidth(title, Math.max(120, textMaxW - rightReserve), 19, true, 1);
  const titleRendered = titleLines[0] || cfg.defaultTitle;

  const footerPad = 18;
  const cardH = Math.max(iconSize + 30, 18 + 24 + 5 + msgLines.length * lineH + footerPad);
  const iconY = cardY + (msgLines.length <= 2 ? Math.round((cardH - iconSize) / 2) : 20);

  const titleColor = isLight ? '#0f172a' : '#f8fafc';
  const bodyColor = isLight ? '#1e293b' : '#e2e8f0';
  const timeColor = isLight ? '#475569' : '#cbd5e1';
  const cardGradId = isLight ? 'cardGlassLight' : 'cardGlassDark';
  const borderCol = '#ffffff';
  const borderOpacity = isLight ? '0.68' : '0.20';

  const timeX = cardX + cardW - 20;

  const msgSvg = msgLines
    .map(
      (line, idx) =>
        `<text x="${textX}" y="${cardY + 62 + idx * lineH}" font-family="${FONT_FAMILY}" font-size="18.5" font-weight="400" fill="${bodyColor}">${esc(line)}</text>`
    )
    .join('\n');

  const timeHeaderSvg = isFinancial
    ? `<text x="${timeX}" y="${cardY + 33}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="500" fill="${timeColor}" fill-opacity="${isLight ? '0.85' : '0.78'}"><tspan font-size="12" font-weight="600" fill="${timeColor}" fill-opacity="${isLight ? '0.62' : '0.58'}">simulasi</tspan><tspan fill="${timeColor}" fill-opacity="0.45">&#160;·&#160;</tspan>${esc(timeLabel)}</text>`
    : `<text x="${timeX}" y="${cardY + 33}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="500" fill="${timeColor}" fill-opacity="${isLight ? '0.85' : '0.78'}">${esc(timeLabel)}</text>`;

  // When a contact/photo PP is provided on non-financial apps, render iOS-style avatar + mini app badge
  const iconSvg = !isFinancial && avatarDataUri
    ? `
      ${renderAvatarSvg(iconX + iconSize / 2, iconY + iconSize / 2, iconSize / 2, titleRendered, avatarDataUri)}
      <circle cx="${iconX + iconSize - 4}" cy="${iconY + iconSize - 4}" r="12" fill="${isLight ? '#eef2f6' : '#1f2532'}"/>
      ${renderAppIconSvg(appKey, iconX + iconSize - 14, iconY + iconSize - 14, 20)}
    `
    : renderAppIconSvg(appKey, iconX, iconY, iconSize);

  const svg = `
    <!-- Soft layered iOS card shadow -->
    <rect x="${cardX}" y="${cardY + 10}" width="${cardW}" height="${cardH}" rx="26" fill="#000000" fill-opacity="${isLight ? '0.10' : '0.32'}"/>
    <rect x="${cardX}" y="${cardY + 3}" width="${cardW}" height="${cardH}" rx="26" fill="#000000" fill-opacity="${isLight ? '0.06' : '0.18'}"/>
    <!-- Frosted Glass Card Surface -->
    <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="26" fill="url(#${cardGradId})" stroke="${borderCol}" stroke-opacity="${borderOpacity}" stroke-width="1"/>
    <!-- Specular top inner highlight like real iOS glass -->
    <line x1="${cardX + 26}" y1="${cardY + 1}" x2="${cardX + cardW - 26}" y2="${cardY + 1}" stroke="#ffffff" stroke-opacity="${isLight ? '0.85' : '0.26'}" stroke-width="1"/>
    <!-- App Icon / Contact Avatar -->
    ${iconSvg}
    <!-- Header Row -->
    <text x="${textX}" y="${cardY + 35}" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="${titleColor}">${esc(titleRendered)}</text>
    ${timeHeaderSvg}
    <!-- Body -->
    ${msgSvg}
  `;

  return { svg, cardH };
}

async function renderFakeNotifPng({
  app = 'wa',
  title = '',
  message = '',
  timeLabel = 'sekarang',
  theme = 'dark',
  mode = 'lock',
  orientation = 'portrait',
  avatarDataUri = null,
} = {}) {
  const appKey = normalizeAppKey(app) || 'wa';
  const cfg = APP_CONFIGS[appKey];
  const isFinancial = cfg.isFinancial;
  const isLight = String(theme).toLowerCase() === 'light';
  const isBanner = String(mode).toLowerCase() === 'banner';
  const isLandscape = orientation === 'landscape';

  const finalTitle = String(title || cfg.defaultTitle).trim().slice(0, 60) || cfg.defaultTitle;
  const finalMsg = String(message || cfg.defaultMessage).trim().slice(0, 260) || cfg.defaultMessage;
  const rawTime = String(timeLabel || 'sekarang').trim().slice(0, 24) || 'sekarang';
  const parsedClock = extractClockHHMM(rawTime);
  const finalTime = parsedClock && !/\b(?:wib|wita|wit|am|pm)\b/i.test(rawTime) ? parsedClock : rawTime;

  const W = isLandscape ? (isBanner ? 1120 : 1280) : 780;
  const cardW = isBanner
    ? W - 48
    : (isLandscape ? 780 : W - 60);
  const cardX = Math.round((W - cardW) / 2);
  const textMaxW = cardW - (18 + 50 + 15 + 20);
  const msgLines = wrapByWidth(finalMsg, textMaxW, 18.5, false, 4);

  const cardY = isBanner ? 24 : (isLandscape ? 320 : 284);
  const { svg: cardSvg, cardH } = renderNotifCardSvg({
    appKey,
    cfg,
    cardX,
    cardY,
    cardW,
    title: finalTitle,
    msgLines,
    timeLabel: finalTime,
    isLight,
    isFinancial,
    avatarDataUri: isFinancial ? null : avatarDataUri,
  });

  const H = isBanner
    ? cardY + cardH + 28
    : isLandscape
      ? Math.max(720, cardY + cardH + 156)
      : Math.max(580, cardY + cardH + 160);
  const [bgA, bgB, bgC] = isLight ? cfg.wallLight : cfg.wallDark;
  const clockColor = isLight ? '#0f172a' : '#f8fafc';
  const clockStr = parsedClock || formatCurrentTimeHHMM();
  const dateStr = formatLockDate();

  const lockChromeSvg = isBanner
    ? ''
    : `
      ${renderStatusBarSimple(W, clockColor)}
      <!-- Subtle padlock icon like iOS Lock Screen -->
      <g transform="translate(${W / 2 - 9}, ${isLandscape ? 82 : 78})" fill="none" stroke="${clockColor}" stroke-opacity="0.72" stroke-width="2" stroke-linecap="round">
        <path d="M 4 9 V 6 a 5 5 0 0 1 10 0 v 3"/>
        <rect x="2" y="9" width="14" height="11" rx="3" fill="${clockColor}" fill-opacity="0.72" stroke="none"/>
      </g>
      <!-- iOS Lock Screen Date & Clock -->
      <text x="${W / 2}" y="${isLandscape ? 140 : 134}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${isLandscape ? 25 : 22}" font-weight="600" fill="${clockColor}" fill-opacity="0.86">${esc(dateStr)}</text>
      <text x="${W / 2}" y="${isLandscape ? 248 : 228}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${isLandscape ? 124 : 108}" font-weight="700" fill="${clockColor}" fill-opacity="0.92" letter-spacing="-2">${esc(clockStr)}</text>

      <!-- Bottom Flashlight & Camera Lock Screen Action Buttons -->
      <g transform="translate(${isLandscape ? 72 : 56}, ${H - 102})">
        <circle cx="28" cy="28" r="28" fill="${isLight ? '#ffffff' : '#000000'}" fill-opacity="${isLight ? '0.52' : '0.38'}" stroke="#ffffff" stroke-opacity="${isLight ? '0.65' : '0.16'}" stroke-width="1"/>
        <path d="M 22 16 H 34 L 32 24 L 30 27 V 40 H 26 V 27 L 24 24 Z M 22 20 H 34" fill="none" stroke="${clockColor}" stroke-opacity="0.9" stroke-width="2" stroke-linejoin="round"/>
      </g>
      <g transform="translate(${W - (isLandscape ? 128 : 112)}, ${H - 102})">
        <circle cx="28" cy="28" r="28" fill="${isLight ? '#ffffff' : '#000000'}" fill-opacity="${isLight ? '0.52' : '0.38'}" stroke="#ffffff" stroke-opacity="${isLight ? '0.65' : '0.16'}" stroke-width="1"/>
        <path d="M 16 23 H 21 L 23.5 19 H 32.5 L 35 23 H 40 A 2 2 0 0 1 42 25 V 37 A 2 2 0 0 1 40 39 H 16 A 2 2 0 0 1 14 37 V 25 A 2 2 0 0 1 16 23 Z" fill="none" stroke="${clockColor}" stroke-opacity="0.9" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="28" cy="31" r="4.5" fill="none" stroke="${clockColor}" stroke-opacity="0.9" stroke-width="2"/>
      </g>
      <!-- Home Indicator -->
      <rect x="${W / 2 - (isLandscape ? 140 : 84)}" y="${H - 22}" width="${isLandscape ? 280 : 168}" height="5.5" rx="2.75" fill="${clockColor}" fill-opacity="0.38"/>
    `;

  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="wallGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgA}"/>
        <stop offset="50%" stop-color="${bgB}"/>
        <stop offset="100%" stop-color="${bgC}"/>
      </linearGradient>
      <radialGradient id="orbA" cx="18%" cy="16%" r="60%">
        <stop offset="0%" stop-color="${cfg.orbA}" stop-opacity="${isLight ? '0.38' : '0.42'}"/>
        <stop offset="100%" stop-color="${cfg.orbA}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="orbB" cx="84%" cy="74%" r="58%">
        <stop offset="0%" stop-color="${cfg.orbB}" stop-opacity="${isLight ? '0.32' : '0.36'}"/>
        <stop offset="100%" stop-color="${cfg.orbB}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="orbC" cx="55%" cy="40%" r="48%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="${isLight ? '0.35' : '0.07'}"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="cardGlassDark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#2c3342" stop-opacity="0.80"/>
        <stop offset="100%" stop-color="#1b202b" stop-opacity="0.86"/>
      </linearGradient>
      <linearGradient id="cardGlassLight" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.84"/>
        <stop offset="100%" stop-color="#f1f5f9" stop-opacity="0.78"/>
      </linearGradient>
      <linearGradient id="waGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#5cf078"/>
        <stop offset="100%" stop-color="#1ab759"/>
      </linearGradient>
      <linearGradient id="igGrad" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0%" stop-color="#feda75"/>
        <stop offset="28%" stop-color="#fa7e1e"/>
        <stop offset="58%" stop-color="#d62976"/>
        <stop offset="85%" stop-color="#962fbf"/>
        <stop offset="100%" stop-color="#4f5bd5"/>
      </linearGradient>
      <linearGradient id="danaGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#38bdf8"/>
        <stop offset="100%" stop-color="#0284c7"/>
      </linearGradient>
      <linearGradient id="gopayGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#22d3ee"/>
        <stop offset="100%" stop-color="#0088b8"/>
      </linearGradient>
    </defs>

    <!-- Atmospheric iOS Wallpaper -->
    <rect width="${W}" height="${H}" fill="url(#wallGrad)"/>
    <rect width="${W}" height="${H}" fill="url(#orbA)"/>
    <rect width="${W}" height="${H}" fill="url(#orbB)"/>
    <rect width="${W}" height="${H}" fill="url(#orbC)"/>

    ${lockChromeSvg}
    ${cardSvg}
  </svg>`;

  return svgToPngWithAppleEmoji(svg);
}

const HELP_TEXT = [
  '🔔 *Fake Notif iOS*',
  'Format: `.fakenotif app, judul/pengirim, pesan [, waktu] [, light] [, banner] [, portrait/landscape] [, url_pp]`',
  '',
  '*App yang didukung:* `wa`, `ig`, `tt`, `x`, `dana`, `gopay`',
  '*Opsi fleksibel:* `light`, `banner`, `portrait`/`potrait` (default), `landscape`.',
  '',
  '*Contoh:*',
  '• `.fakenotif wa, Budi, Jadi mabar jam 8? 😎, 20:15`',
  '• `.fakenotif wa, Ayang, Udah makan belum?, sekarang, light, landscape`',
  '• `.fakenotif ig, neara.id, menyukai cerita Anda ❤️, 2 mnt`',
  '• `.fakenotif dana, 150k, landscape`',
  '• `.fakenotif gopay, Budi, 50k`',
  '',
  '_Notifikasi DANA & GoPay menampilkan label simulasi kecil di samping waktu. Aplikasi chat/sosmed mendukung PP dari reply pesan/foto atau URL._',
].join('\n');

module.exports = {
  name: 'FakeNotif',
  description: 'Membuat mockup banner / lock screen notifikasi iOS (WA, IG, TikTok, X, serta DANA & GoPay saldo masuk simulasi)',
  command: ['fakenotif'],
  alias: ['notif'],
  category: 'Entertainment',
  permission: 'public',
  cooldown: 5,
  usage: '.fakenotif <wa|ig|tt|x|dana|gopay>, <judul>, <pesan> [, <waktu>] [, light] [, banner] [, portrait/landscape] [, url_pp]',
  renderFakeNotifPng,
  normalizeAppKey,

  async execute(ctx) {
    const rawText = String(ctx.text || '').trim();
    if (!rawText) {
      return HELP_TEXT;
    }

    const { delimiter, parts: rawParts } = splitMockupArgs(rawText);
    const appKey = normalizeAppKey(rawParts[0]);
    if (!appKey) {
      return `⚠️ Aplikasi "${rawParts[0]}" belum didukung.\n\n${HELP_TEXT}`;
    }

    let theme = 'dark';
    let mode = 'lock';
    let orientation = 'portrait';
    let avatarUrl = null;
    const contentParts = [];
    for (let i = 1; i < rawParts.length; i++) {
      const p = rawParts[i];
      if (!p) continue;
      const low = p.toLowerCase();
      const parsedTheme = parseThemeToken(p);
      const parsedOri = parseOrientationToken(p);
      if (!avatarUrl && isHttpUrl(p)) {
        avatarUrl = p;
      } else if (parsedTheme) {
        theme = parsedTheme;
      } else if (parsedOri) {
        orientation = parsedOri;
      } else if (low === 'banner' || low === 'compact' || low === 'ringkas') {
        mode = 'banner';
      } else if (low === 'lock' || low === 'lockscreen' || low === 'penuh') {
        mode = 'lock';
      } else {
        contentParts.push(p);
      }
    }

    const cfg = APP_CONFIGS[appKey];
    let title = cfg.defaultTitle;
    let message = cfg.defaultMessage;
    let timeLabel = 'sekarang';
    const joiner = delimiter === '|' ? ' | ' : ', ';

    // Smart shorthand for DANA / GoPay saldo masuk:
    // `.fakenotif dana, 150k` or `.fakenotif dana, Budi, 150000 [, jam]`
    if (cfg.isFinancial && contentParts.length >= 1) {
      const amountOnly = parseShorthandRupiah(contentParts[0]);
      const amountSecond = contentParts.length >= 2 ? parseShorthandRupiah(contentParts[1]) : null;
      if (amountOnly && contentParts.length === 1) {
        title = cfg.label;
        message = `Hai! Saldo ${cfg.label} masuk sebesar ${amountOnly}.`;
      } else if (amountOnly && contentParts.length >= 2 && looksLikeTimeLabel(contentParts[1])) {
        title = cfg.label;
        message = `Hai! Saldo ${cfg.label} masuk sebesar ${amountOnly}.`;
        timeLabel = contentParts[1];
      } else if (amountOnly && contentParts.length >= 2 && !amountSecond) {
        const sender = contentParts[1];
        title = cfg.label;
        message = `Saldo ${cfg.label} masuk sebesar ${amountOnly} dari ${sender}.`;
        if (contentParts[2] && looksLikeTimeLabel(contentParts[2])) timeLabel = contentParts[2];
      } else if (amountSecond) {
        const sender = contentParts[0];
        title = cfg.label;
        message = `Saldo ${cfg.label} masuk sebesar ${amountSecond} dari ${sender}.`;
        timeLabel = contentParts[2] || 'sekarang';
      } else {
        if (contentParts.length >= 3 && looksLikeTimeLabel(contentParts[contentParts.length - 1])) {
          timeLabel = contentParts.pop();
        }
        title = contentParts[0] || cfg.defaultTitle;
        message = contentParts.slice(1).join(joiner) || cfg.defaultMessage;
      }
    } else {
      if (contentParts.length >= 3 && looksLikeTimeLabel(contentParts[contentParts.length - 1])) {
        timeLabel = contentParts.pop();
      }
      title = contentParts[0] || cfg.defaultTitle;
      message = contentParts.slice(1).join(joiner) || cfg.defaultMessage;
    }

    try {
      const avatarDataUri = !cfg.isFinancial
        ? await resolveMockupAvatarDataUri({
            sock: ctx.sock,
            rawMessage: ctx.rawMessage,
            avatarUrl,
            allowQuotedImageAsAvatar: true,
          })
        : null;
      const png = await renderFakeNotifPng({
        app: appKey,
        title,
        message,
        timeLabel,
        theme,
        mode,
        orientation,
        avatarDataUri,
      });
      const oriLabel = orientation === 'landscape' ? 'Landscape' : 'Portrait';
      const caption = cfg.isFinancial
        ? `🔔 Mockup notifikasi *${cfg.label}* saldo masuk (${oriLabel}, simulasi).`
        : `🔔 Mockup notifikasi *${cfg.label}* (${oriLabel}) berhasil dibuat.`;
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption,
        },
      };
    } catch (err) {
      return `Gagal membuat fake notif: ${err?.message || 'error tidak diketahui'}`;
    }
  },
};
