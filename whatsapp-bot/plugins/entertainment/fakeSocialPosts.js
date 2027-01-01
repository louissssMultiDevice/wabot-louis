'use strict';

/**
 * plugins/entertainment/fakeSocialPosts.js — Fake Threads (.threads) & Fake X/Twitter (.fakex)
 * Authentic dark/light post mockups with optional attached photo, verified badge, and Apple emojis.
 */

const { section } = require('../../lib/formatter');
const {
  FONT_FAMILY,
  esc,
  wrapByWidth,
  sanitizeHandle,
  formatCurrentTimeHHMM,
  getBotTimezone,
  extractClockHHMM,
  isHttpUrl,
  splitMockupArgs,
  parseVerifiedToken,
  parseThemeToken,
  parseOrientationToken,
  looksLikeTimeLabel,
  getAttachedImageBuffer,
  bufferToRoundedDataUri,
  resolveMockupAvatarDataUri,
  renderAvatarSvg,
  renderVerifiedBadgeSvg,
  svgToPngWithAppleEmoji,
  estimateTextRunWidth,
} = require('./fakeMockupHelpers');

function parseSocialPostArgs(rawText, isX = false, fallbackName = 'Neara User') {
  const { delimiter, parts: rawParts } = splitMockupArgs(rawText);
  let avatarUrl = null;
  let theme = 'dark';
  let orientation = 'portrait';
  let verified = false;
  let timeLabel = isX ? null : '2j';
  const rem = [];

  for (const p of rawParts) {
    if (!p) continue;
    if (!avatarUrl && isHttpUrl(p)) {
      avatarUrl = p;
      continue;
    }
    const parsedTheme = parseThemeToken(p);
    if (parsedTheme) {
      theme = parsedTheme;
      continue;
    }
    const parsedOri = parseOrientationToken(p);
    if (parsedOri) {
      orientation = parsedOri;
      continue;
    }
    rem.push(p);
  }

  // Extract trailing timeLabel & standalone verified flag (centang/gak)
  let verifiedCaptured = false;
  let timeCaptured = false;
  for (let i = rem.length - 1; i >= 1; i--) {
    const tok = rem[i];
    if (!timeCaptured && looksLikeTimeLabel(tok)) {
      const norm = extractClockHHMM(tok);
      timeLabel = norm && !/\b(?:wib|wita|wit|am|pm)\b/i.test(tok) ? norm : tok.slice(0, 16);
      timeCaptured = true;
      rem.splice(i, 1);
      continue;
    }
    const vt = parseVerifiedToken(tok);
    if (!verifiedCaptured && vt !== null) {
      verified = vt;
      verifiedCaptured = true;
      rem.splice(i, 1);
      continue;
    }
  }

  const joiner = delimiter === '|' ? ' | ' : ', ';
  if (isX) {
    let name = fallbackName;
    let handle = sanitizeHandle(name, 'neara_x');
    let body = '';
    if (rem.length >= 3) {
      name = rem[0];
      handle = rem[1];
      body = rem.slice(2).join(joiner);
    } else if (rem.length === 2) {
      name = rem[0];
      handle = rem[0];
      body = rem[1];
    } else {
      body = rem[0] || '';
    }
    if (!body) return null;
    return { name, handle, body, verified, timeLabel, theme, orientation, avatarUrl };
  }

  const username = rem[0] || sanitizeHandle(fallbackName, 'neara.threads');
  const body = rem.slice(1).join(joiner);
  if (!body) return null;
  return { username, body, verified, timeLabel: timeLabel || '2j', theme, orientation, avatarUrl };
}

function highlightXTokensXml(line) {
  // Highlight #hashtags and @mentions in authentic X blue
  return esc(line).replace(/([#@][a-zA-Z0-9_]+)/g, '<tspan fill="#1d9bf0">$1</tspan>');
}

async function renderFakeThreadsPng({
  username,
  text,
  timeLabel = '2j',
  likes = '4,2 rb',
  replies = '318',
  verified = false,
  theme = 'dark',
  orientation = 'portrait',
  photoBuf = null,
  avatarDataUri = null,
}) {
  const isLandscape = orientation === 'landscape';
  const isLight = theme === 'light';
  const bg = isLight ? '#ffffff' : '#101010';
  const outerBg = isLight ? '#eef2f6' : '#050507';
  const fg = isLight ? '#000000' : '#f3f5f7';
  const sub = isLight ? '#737373' : '#777777';
  const lineCol = isLight ? '#e5e5e5' : '#262626';
  const handle = sanitizeHandle(username, 'neara.threads');
  const nameW = estimateTextRunWidth(handle, 20, true);

  if (isLandscape) {
    const W = 1280;
    const H = 720;
    const cardW = 1080;
    const cardX = (W - cardW) / 2;
    const textMaxW = photoBuf ? 470 : 880;
    const fontSize = photoBuf ? 25 : 29;
    const lineH = photoBuf ? 36 : 42;
    const bodyLines = wrapByWidth(text, textMaxW, fontSize, false, 8);
    const bodyH = bodyLines.length * lineH;
    const contentH = Math.max(photoBuf ? 340 : 0, 76 + bodyH + 92);
    const cardH = Math.min(600, Math.max(photoBuf ? 430 : 320, contentH + 76));
    const cardY = Math.round((H - cardH) / 2);
    const innerX = cardX + 44;
    const contentX = innerX + 72;
    const bodyStartY = cardY + 116;
    const actionsY = cardY + cardH - 96;

    const photoSvg = photoBuf
      ? `<image href="${await bufferToRoundedDataUri(photoBuf, 410, cardH - 80, 20)}" x="${cardX + cardW - 450}" y="${cardY + 40}" width="410" height="${cardH - 80}" preserveAspectRatio="xMidYMid slice"/>`
      : '';

    const timeRightX = photoBuf ? cardX + cardW - 486 : cardX + cardW - 44;

    const svg = `
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${W}" height="${H}" fill="${outerBg}"/>
  <circle cx="180" cy="140" r="240" fill="#ec4899" opacity="${isLight ? '0.07' : '0.10'}"/>
  <circle cx="1100" cy="580" r="260" fill="#0ea5e9" opacity="${isLight ? '0.08' : '0.11'}"/>
  <rect x="${cardX}" y="${cardY + 12}" width="${cardW}" height="${cardH}" rx="32" fill="#000000" fill-opacity="${isLight ? '0.08' : '0.45'}"/>
  <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="32" fill="${bg}" stroke="${lineCol}" stroke-width="1.5"/>

  ${renderAvatarSvg(innerX + 28, cardY + 64, 28, handle, avatarDataUri)}
  <line x1="${innerX + 28}" y1="${cardY + 102}" x2="${innerX + 28}" y2="${actionsY + 16}" stroke="${lineCol}" stroke-width="2.5" stroke-linecap="round"/>
  <circle cx="${innerX + 20}" cy="${actionsY + 40}" r="10" fill="#ec4899" stroke="${bg}" stroke-width="2"/>
  <circle cx="${innerX + 36}" cy="${actionsY + 40}" r="11" fill="#0ea5e9" stroke="${bg}" stroke-width="2"/>

  <text x="${contentX}" y="${cardY + 56}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="22" font-weight="700" fill="${fg}">${esc(handle)}</text>
  ${verified ? renderVerifiedBadgeSvg(contentX + estimateTextRunWidth(handle, 22, true) + 8, cardY + 46, 20, '#0095f6') : ''}
  <text x="${timeRightX}" y="${cardY + 56}" text-anchor="end" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="${sub}">${esc(timeLabel)}</text>

  ${bodyLines.map((ln, i) => `<text x="${contentX}" y="${bodyStartY + i * lineH}" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="400" fill="${fg}">${esc(ln)}</text>`).join('\n')}
  ${photoSvg}

  <g transform="translate(${contentX}, ${actionsY})" fill="none" stroke="${fg}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M 10 18 C -2 8, -2 -2, 6 -4 C 10 -5, 12 -1, 14 2 C 16 -1, 18 -5, 22 -4 C 30 -2, 30 8, 18 18 L 14 21 Z" transform="translate(0, 2)"/>
    <path d="M 62 12 A 12 10 0 1 1 82 18 L 86 24 L 76 22 A 12 10 0 0 1 62 12 Z"/>
    <path d="M 118 8 H 138 V 20 H 124 M 133 4 L 138 8 L 133 12 M 138 20 H 118 V 8"/>
    <path d="M 172 6 L 198 6 L 182 24 L 180 14 Z"/>
  </g>
  <text x="${contentX}" y="${actionsY + 46}" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="${sub}">${esc(replies)} balasan · ${esc(likes)} suka</text>
  ${photoBuf ? '' : `<text x="${cardX + cardW - 44}" y="${actionsY + 46}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="24" font-weight="800" fill="${fg}" opacity="0.22">@</text>`}
</svg>`.trim();
    return svgToPngWithAppleEmoji(svg);
  }

  const width = 800;
  const fontSize = 23;
  const lineH = 33;
  const bodyLines = wrapByWidth(text, 620, fontSize, false, 10);
  const bodyH = bodyLines.length * lineH;
  const photoH = photoBuf ? 340 : 0;
  const photoGap = photoBuf ? 18 : 0;
  const actionsY = 92 + bodyH + photoGap + photoH + 26;
  const height = actionsY + 86;

  const photoSvg = photoBuf
    ? `<image href="${await bufferToRoundedDataUri(photoBuf, 636, photoH, 18)}" x="108" y="${92 + bodyH + 14}" width="636" height="${photoH}" preserveAspectRatio="xMidYMid slice"/>`
    : '';

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${width}" height="${height}" fill="${bg}"/>

  <!-- Left Avatar & Thread Line -->
  ${renderAvatarSvg(60, 62, 28, handle, avatarDataUri)}
  <line x1="60" y1="100" x2="60" y2="${actionsY + 18}" stroke="${lineCol}" stroke-width="2.5" stroke-linecap="round"/>

  <!-- Mini Reply Avatars under thread line -->
  <circle cx="52" cy="${actionsY + 42}" r="10" fill="#ec4899" stroke="${bg}" stroke-width="2"/>
  <circle cx="68" cy="${actionsY + 42}" r="11" fill="#0ea5e9" stroke="${bg}" stroke-width="2"/>

  <!-- Header Row -->
  <text x="108" y="54" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" fill="${fg}">${esc(handle)}</text>
  ${verified ? renderVerifiedBadgeSvg(108 + nameW + 8, 45, 18, '#0095f6') : ''}
  <text x="${width - 102}" y="54" text-anchor="end" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="${sub}">${esc(timeLabel)}</text>
  <g fill="${sub}">
    <circle cx="${width - 74}" cy="54" r="2.6"/>
    <circle cx="${width - 64}" cy="54" r="2.6"/>
    <circle cx="${width - 54}" cy="54" r="2.6"/>
  </g>

  <!-- Post Text -->
  ${bodyLines.map((ln, i) => `<text x="108" y="${96 + i * lineH}" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="400" fill="${fg}">${esc(ln)}</text>`).join('\n')}

  ${photoSvg}

  <!-- Action Icons Row (Heart, Comment, Repost, Send) -->
  <g transform="translate(108, ${actionsY})" fill="none" stroke="${fg}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <!-- Heart -->
    <path d="M 10 18 C -2 8, -2 -2, 6 -4 C 10 -5, 12 -1, 14 2 C 16 -1, 18 -5, 22 -4 C 30 -2, 30 8, 18 18 L 14 21 Z" transform="translate(0, 2)"/>
    <!-- Comment -->
    <path d="M 62 12 A 12 10 0 1 1 82 18 L 86 24 L 76 22 A 12 10 0 0 1 62 12 Z"/>
    <!-- Repost -->
    <path d="M 118 8 H 138 V 20 H 124 M 133 4 L 138 8 L 133 12 M 138 20 H 118 V 8"/>
    <!-- Send -->
    <path d="M 172 6 L 198 6 L 182 24 L 180 14 Z"/>
  </g>

  <!-- Counts -->
  <text x="108" y="${actionsY + 46}" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="${sub}">${esc(replies)} balasan · ${esc(likes)} suka</text>

  <!-- Subtle Threads Mark (bottom right) -->
  <text x="${width - 50}" y="${actionsY + 46}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="${fg}" opacity="0.24">@</text>
</svg>`.trim();

  return svgToPngWithAppleEmoji(svg);
}

async function renderFakeXPng({
  name,
  handle,
  text,
  timeLabel = null,
  views = '128,4 rb',
  replies = '428',
  reposts = '2,1 rb',
  likes = '14,8 rb',
  verified = false,
  theme = 'dark',
  orientation = 'portrait',
  photoBuf = null,
  avatarDataUri = null,
}) {
  const isLandscape = orientation === 'landscape';
  const isLight = theme === 'light';
  const bg = isLight ? '#ffffff' : '#000000';
  const outerBg = isLight ? '#eff3f4' : '#06070a';
  const fg = isLight ? '#0f1419' : '#e7e9ea';
  const sub = isLight ? '#536471' : '#71767b';
  const lineCol = isLight ? '#eff3f4' : '#2f3336';
  const cleanHandle = sanitizeHandle(handle || name, 'neara_x');
  const displayName = String(name || cleanHandle).slice(0, 26);
  const nameW = estimateTextRunWidth(displayName, 22, true);
  const nowDate = new Date().toLocaleDateString('id-ID', {
    timeZone: getBotTimezone(),
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });
  const dispTime = timeLabel || formatCurrentTimeHHMM();

  if (isLandscape) {
    const W = 1280;
    const H = 720;
    const cardW = 1080;
    const cardX = (W - cardW) / 2;
    const leftW = photoBuf ? 540 : cardW - 96;
    const fontSize = photoBuf ? 26 : 31;
    const lineH = photoBuf ? 38 : 44;
    const bodyLines = wrapByWidth(text, leftW, fontSize, false, 8);
    const bodyH = bodyLines.length * lineH;
    const cardH = Math.min(600, Math.max(photoBuf ? 440 : 380, 260 + bodyH));
    const cardY = Math.round((H - cardH) / 2);
    const innerX = cardX + 48;
    const metaY = cardY + cardH - 126;

    const photoSvg = photoBuf
      ? `<image href="${await bufferToRoundedDataUri(photoBuf, 416, cardH - 80, 20)}" x="${cardX + cardW - 460}" y="${cardY + 40}" width="416" height="${cardH - 80}" preserveAspectRatio="xMidYMid slice"/>`
      : '';

    const textSvg = bodyLines
      .map((ln, i) => {
        const hasNonAscii = /[^\x00-\x7F]/.test(ln);
        const rendered = hasNonAscii ? esc(ln) : highlightXTokensXml(ln);
        return `<text x="${innerX}" y="${cardY + 148 + i * lineH}" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="400" fill="${fg}">${rendered}</text>`;
      })
      .join('\n');

    const lineRightX = photoBuf ? innerX + leftW : cardX + cardW - 48;
    const logoRightX = photoBuf ? innerX + leftW : cardX + cardW - 48;

    const svg = `
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${W}" height="${H}" fill="${outerBg}"/>
  <circle cx="190" cy="140" r="240" fill="#1d9bf0" opacity="${isLight ? '0.07' : '0.11'}"/>
  <circle cx="1100" cy="580" r="260" fill="#6366f1" opacity="${isLight ? '0.07' : '0.10'}"/>
  <rect x="${cardX}" y="${cardY + 12}" width="${cardW}" height="${cardH}" rx="32" fill="#000000" fill-opacity="${isLight ? '0.08' : '0.45'}"/>
  <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="32" fill="${bg}" stroke="${lineCol}" stroke-width="1.5"/>

  ${renderAvatarSvg(innerX + 32, cardY + 68, 32, displayName, avatarDataUri)}
  <text x="${innerX + 80}" y="${cardY + 57}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="22" font-weight="700" fill="${fg}">${esc(displayName)}</text>
  ${verified ? renderVerifiedBadgeSvg(innerX + 80 + nameW + 8, cardY + 47, 20, '#1d9bf0') : ''}
  <text x="${innerX + 80}" y="${cardY + 84}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" font-weight="400" fill="${sub}">@${esc(cleanHandle)}</text>
  <text x="${logoRightX}" y="${cardY + 68}" text-anchor="end" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="30" font-weight="800" fill="${fg}">𝕏</text>

  ${textSvg}
  ${photoSvg}

  <text x="${innerX}" y="${metaY}" font-family="${FONT_FAMILY}" font-size="18" font-weight="400" fill="${sub}">${esc(dispTime)} · ${esc(nowDate)} · <tspan font-weight="700" fill="${fg}">${esc(views)}</tspan> Tayangan</text>
  <line x1="${innerX}" y1="${metaY + 22}" x2="${lineRightX}" y2="${metaY + 22}" stroke="${lineCol}" stroke-width="1.5"/>
  <g transform="translate(${innerX}, ${metaY + 54})" font-family="${FONT_FAMILY}" font-size="18" fill="${sub}">
    <text x="0" y="0"><tspan font-weight="700" fill="${fg}">${esc(reposts)}</tspan> Repost</text>
    <text x="160" y="0"><tspan font-weight="700" fill="${fg}">${esc(likes)}</tspan> Suka</text>
    <text x="315" y="0"><tspan font-weight="700" fill="${fg}">${esc(replies)}</tspan> Balasan</text>
  </g>
  <line x1="${innerX}" y1="${metaY + 74}" x2="${lineRightX}" y2="${metaY + 74}" stroke="${lineCol}" stroke-width="1.5"/>
  <g transform="translate(${innerX + 12}, ${metaY + 98})" fill="none" stroke="${sub}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M 0 0 A 11 9 0 1 1 20 6 L 23 12 L 14 10 A 11 9 0 0 1 0 0 Z"/>
    <path d="M ${photoBuf ? 120 : 210} 2 H ${photoBuf ? 140 : 230} V 14 H ${photoBuf ? 126 : 216} M ${photoBuf ? 135 : 225} -2 L ${photoBuf ? 140 : 230} 2 L ${photoBuf ? 135 : 225} 6"/>
    <path d="M ${photoBuf ? 256 : 446} 10 C ${photoBuf ? 244 : 434} 0, ${photoBuf ? 244 : 434} -8, ${photoBuf ? 252 : 442} -10 C ${photoBuf ? 256 : 446} -11, ${photoBuf ? 258 : 448} -7, ${photoBuf ? 260 : 450} -4 C ${photoBuf ? 262 : 452} -7, ${photoBuf ? 264 : 454} -11, ${photoBuf ? 268 : 458} -10 C ${photoBuf ? 276 : 466} -8, ${photoBuf ? 276 : 466} 0, ${photoBuf ? 264 : 454} 10 L ${photoBuf ? 260 : 450} 13 Z" transform="translate(0, 2)"/>
    <path d="M ${photoBuf ? 390 : 680} -8 H ${photoBuf ? 406 : 696} V 14 L ${photoBuf ? 398 : 688} 8 L ${photoBuf ? 390 : 680} 14 Z"/>
    <path d="M ${photoBuf ? 500 : 880} 10 V -4 M ${photoBuf ? 494 : 874} 2 L ${photoBuf ? 500 : 880} -4 L ${photoBuf ? 506 : 886} 2 M ${photoBuf ? 490 : 870} 12 H ${photoBuf ? 510 : 890}"/>
  </g>
</svg>`.trim();
    return svgToPngWithAppleEmoji(svg);
  }

  const width = 800;
  const fontSize = 26;
  const lineH = 37;
  const bodyLines = wrapByWidth(text, 704, fontSize, false, 10);
  const bodyH = bodyLines.length * lineH;
  const photoH = photoBuf ? 360 : 0;
  const photoGap = photoBuf ? 20 : 0;
  const metaY = 128 + bodyH + photoGap + photoH + 28;
  const height = metaY + 128;

  const photoSvg = photoBuf
    ? `<image href="${await bufferToRoundedDataUri(photoBuf, 712, photoH, 20)}" x="44" y="${128 + bodyH + 12}" width="712" height="${photoH}" preserveAspectRatio="xMidYMid slice"/>`
    : '';

  const textSvg = bodyLines
    .map((ln, i) => {
      // Only use tspan highlighting when line has no emoji so Apple emoji injector runs cleanly
      const hasNonAscii = /[^\x00-\x7F]/.test(ln);
      const rendered = hasNonAscii ? esc(ln) : highlightXTokensXml(ln);
      return `<text x="44" y="${132 + i * lineH}" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="400" fill="${fg}">${rendered}</text>`;
    })
    .join('\n');

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${width}" height="${height}" fill="${bg}"/>

  <!-- Profile Header -->
  ${renderAvatarSvg(76, 68, 32, displayName, avatarDataUri)}
  <text x="124" y="57" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="22" font-weight="700" fill="${fg}">${esc(displayName)}</text>
  ${verified ? renderVerifiedBadgeSvg(124 + nameW + 8, 47, 20, '#1d9bf0') : ''}
  <text x="124" y="84" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" font-weight="400" fill="${sub}">@${esc(cleanHandle)}</text>

  <!-- Crisp X Logo -->
  <text x="${width - 48}" y="68" text-anchor="end" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="30" font-weight="800" fill="${fg}">𝕏</text>

  <!-- Body Text -->
  ${textSvg}

  ${photoSvg}

  <!-- Timestamp & Views -->
  <text x="44" y="${metaY}" font-family="${FONT_FAMILY}" font-size="18" font-weight="400" fill="${sub}">${esc(dispTime)} · ${esc(nowDate)} · <tspan font-weight="700" fill="${fg}">${esc(views)}</tspan> Tayangan</text>
  <line x1="44" y1="${metaY + 22}" x2="${width - 44}" y2="${metaY + 22}" stroke="${lineCol}" stroke-width="1.5"/>

  <!-- Stats Bar -->
  <g transform="translate(44, ${metaY + 54})" font-family="${FONT_FAMILY}" font-size="18" fill="${sub}">
    <text x="0" y="0"><tspan font-weight="700" fill="${fg}">${esc(reposts)}</tspan> Repost</text>
    <text x="170" y="0"><tspan font-weight="700" fill="${fg}">${esc(likes)}</tspan> Suka</text>
    <text x="330" y="0"><tspan font-weight="700" fill="${fg}">${esc(replies)}</tspan> Balasan</text>
  </g>
  <line x1="44" y1="${metaY + 74}" x2="${width - 44}" y2="${metaY + 74}" stroke="${lineCol}" stroke-width="1.5"/>

  <!-- Bottom Action Icons -->
  <g transform="translate(76, ${metaY + 98})" fill="none" stroke="${sub}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M 0 0 A 11 9 0 1 1 20 6 L 23 12 L 14 10 A 11 9 0 0 1 0 0 Z"/>
    <path d="M 160 2 H 180 V 14 H 166 M 175 -2 L 180 2 L 175 6"/>
    <path d="M 332 10 C 320 0, 320 -8, 328 -10 C 332 -11, 334 -7, 336 -4 C 338 -7, 340 -11, 344 -10 C 352 -8, 352 0, 340 10 L 336 13 Z" transform="translate(0, 2)"/>
    <path d="M 498 -8 H 514 V 14 L 506 8 L 498 14 Z"/>
    <path d="M 650 10 V -4 M 644 2 L 650 -4 L 656 2 M 640 12 H 660"/>
  </g>
</svg>`.trim();

  return svgToPngWithAppleEmoji(svg);
}

module.exports = {
  name: 'fakesocialposts',
  description: 'Membuat mockup postingan Fake Threads (.threads) dan Fake X / Twitter (.fakex) lengkap dengan foto opsional & emoji iPhone.',
  command: ['fakethreads', 'fakex'],
  alias: ['threads', 'faketweet', 'tweet'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    fakethreads: '`.threads username, isi post [, centang/gak] [, jam] [, light/dark] [, portrait/landscape] [, url_pp]` (bisa reply kontak/foto!).',
    fakex: '`.fakex nama, username, isi tweet [, centang/gak] [, jam] [, light/dark] [, portrait/landscape] [, url_pp]` (bisa reply kontak/foto!).',
  },
  renderFakeThreadsPng,
  renderFakeXPng,
  parseSocialPostArgs,
  async execute(ctx) {
    const { command, text, prefix, senderName, sock, rawMessage } = ctx;
    const isX = String(command || '').toLowerCase().includes('x') || String(command || '').toLowerCase().includes('tweet');

    if (!text) {
      return isX
        ? section('𝕏 FAKE X / TWITTER POST', [
            `\`${prefix}fakex Handi, handi_dev, Baru bangun langsung pengen ngopi ☕🔥, centang, 21:40\``,
            `\`${prefix}fakex Neara, neara_bot, Info mabar malam ini! #theboys, gak, 20:00, light, landscape\``,
            '_Tersedia mode `portrait` & `landscape` (16:9). PP bisa dari reply/mention kontak atau URL._',
          ].join('\n'))
        : section('🧵 FAKE THREADS POST', [
            `\`${prefix}threads handi.id, Kadang rencana matang kalah sama kasur 😭, centang, 2j\``,
            `\`${prefix}threads neara.bot, Ada yang masih melek?, gak, 15m, light, landscape\``,
            '_Tersedia mode `portrait` & `landscape` (16:9). PP bisa dari reply/mention kontak atau URL._',
          ].join('\n'));
    }

    const parsed = parseSocialPostArgs(text, isX, senderName || 'Neara User');
    if (!parsed) {
      return isX
        ? `Format: \`${prefix}fakex nama, username, isi tweet, centang/gak, jam [, portrait/landscape]\``
        : `Format: \`${prefix}threads username, isi post, centang/gak, jam [, portrait/landscape]\``;
    }

    const [photoBuf, avatarDataUri] = await Promise.all([
      getAttachedImageBuffer(rawMessage),
      resolveMockupAvatarDataUri({ sock, rawMessage, avatarUrl: parsed.avatarUrl }),
    ]);

    const oriLabel = parsed.orientation === 'landscape' ? 'Landscape' : 'Portrait';
    if (isX) {
      const png = await renderFakeXPng({
        name: parsed.name,
        handle: parsed.handle,
        text: parsed.body,
        timeLabel: parsed.timeLabel,
        verified: parsed.verified,
        theme: parsed.theme,
        orientation: parsed.orientation,
        photoBuf,
        avatarDataUri,
      });
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `𝕏 Fake Post *@${sanitizeHandle(parsed.handle)}* (${oriLabel})`,
        },
      };
    }

    const png = await renderFakeThreadsPng({
      username: parsed.username,
      text: parsed.body,
      timeLabel: parsed.timeLabel,
      verified: parsed.verified,
      theme: parsed.theme,
      orientation: parsed.orientation,
      photoBuf,
      avatarDataUri,
    });
    return {
      media: {
        type: 'image',
        buffer: png,
        mimeType: 'image/png',
        caption: `🧵 Fake Threads *@${sanitizeHandle(parsed.username)}* (${oriLabel})`,
      },
    };
  },
};
