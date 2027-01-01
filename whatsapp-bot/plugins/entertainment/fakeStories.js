'use strict';

/**
 * plugins/entertainment/fakeStories.js — Fake Instagram Story (.fakeigstory) & TikTok Story (.fakettstory)
 * Supports optional attached/replied photo or stylish text-only gradient backgrounds (9:16 vertical PNG).
 */

const { section } = require('../../lib/formatter');
const {
  FONT_FAMILY,
  esc,
  wrapByWidth,
  sanitizeHandle,
  isHttpUrl,
  splitMockupArgs,
  parseVerifiedToken,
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

function parseStoryInput(rawText, isTiktok = false, fallbackName = 'neara.user') {
  const { delimiter, parts: rawParts } = splitMockupArgs(rawText);
  let avatarUrl = null;
  let orientation = 'portrait';
  const parts = [];
  for (const p of rawParts) {
    if (!avatarUrl && isHttpUrl(p)) {
      avatarUrl = p;
      continue;
    }
    const parsedOri = parseOrientationToken(p);
    if (parsedOri) {
      orientation = parsedOri;
      continue;
    }
    if (p) parts.push(p);
  }
  if (parts.length === 0) return null;

  const username = parts[0] || sanitizeHandle(fallbackName, 'neara.user');
  const rest = parts.slice(1);
  let verified = false;
  let timeLabel = isTiktok ? '1j' : '2j';
  let likes = '18,4 rb';
  let caption = '';

  const looksLikeLikesCount = (s) => /^\d+(?:[.,]\d+)?\s*(?:rb|ribu|jt|juta|k|m)?$/i.test(String(s || '').trim());

  if (rest.length > 0 && parseVerifiedToken(rest[0]) !== null) {
    // New format: `.igstory username, centang/gak, jam [, caption]`
    verified = parseVerifiedToken(rest[0]);
    const after = rest.slice(1);
    if (after.length >= 1) {
      if (looksLikeTimeLabel(after[0])) {
        timeLabel = after[0].slice(0, 16);
        caption = after.slice(1).join(delimiter === '|' ? ' | ' : ', ');
      } else if (isTiktok && looksLikeLikesCount(after[0])) {
        likes = after[0];
        caption = after.slice(1).join(delimiter === '|' ? ' | ' : ', ');
      } else if (after.length === 1 && after[0].length <= 12 && /\d/.test(after[0])) {
        timeLabel = after[0];
      } else {
        caption = after.join(delimiter === '|' ? ' | ' : ', ');
      }
    }
  } else {
    // Flexible/legacy format: `.igstory username, caption, jam, centang/gak`
    const after = [...rest];
    for (let i = after.length - 1; i >= 0; i--) {
      const vt = parseVerifiedToken(after[i]);
      if (vt !== null) {
        verified = vt;
        after.splice(i, 1);
        break;
      }
    }
    if (after.length >= 1) {
      const last = after[after.length - 1];
      if (looksLikeTimeLabel(last)) {
        timeLabel = last.slice(0, 16);
        after.pop();
      } else if (isTiktok && after.length >= 2 && looksLikeLikesCount(last)) {
        likes = last;
        after.pop();
      }
    }
    caption = after.join(delimiter === '|' ? ' | ' : ', ');
  }

  return { username, caption, timeLabel, likes, verified, avatarUrl, orientation };
}

async function renderFakeIgStoryPng({
  username,
  caption,
  timeLabel = '2j',
  verified = false,
  orientation = 'portrait',
  photoBuf = null,
  avatarDataUri = null,
}) {
  const isLandscape = orientation === 'landscape';
  const width = isLandscape ? 1280 : 720;
  const height = isLandscape ? 720 : 1280;
  const handle = sanitizeHandle(username, 'neara.circle');

  const bgContent = photoBuf
    ? `<image href="${await bufferToRoundedDataUri(photoBuf, width, height, 0)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>
       <rect x="0" y="0" width="${width}" height="${isLandscape ? 170 : 210}" fill="url(#topScrim)"/>
       <rect x="0" y="${height - (isLandscape ? 180 : 230)}" width="${width}" height="${isLandscape ? 180 : 230}" fill="url(#botScrim)"/>`
    : `<rect width="${width}" height="${height}" fill="url(#igGrad)"/>
       <circle cx="${isLandscape ? 1100 : 620}" cy="${isLandscape ? 170 : 240}" r="240" fill="#fbbf24" opacity="0.18"/>
       <circle cx="${isLandscape ? 180 : 100}" cy="${isLandscape ? 580 : 960}" r="260" fill="#ec4899" opacity="0.22"/>`;

  const maxCapW = isLandscape ? 920 : 540;
  const capFont = photoBuf ? 32 : (isLandscape ? 46 : 42);
  const lineH = photoBuf ? 44 : (isLandscape ? 60 : 58);
  const lines = caption ? wrapByWidth(caption, maxCapW, capFont, true, isLandscape ? 5 : 8) : [];
  const blockH = lines.length * lineH;
  const startY = photoBuf
    ? (isLandscape ? 470 - blockH / 2 : 840 - blockH / 2)
    : (height - blockH) / 2 + 12;

  let captionSvg = '';
  if (lines.length > 0) {
    if (photoBuf) {
      const boxH = blockH + 40;
      const boxX = isLandscape ? 140 : 64;
      captionSvg = `
        <rect x="${boxX}" y="${startY - 34}" width="${width - boxX * 2}" height="${boxH}" rx="22" fill="#000000" fill-opacity="0.56"/>
        ${lines.map((ln, i) => `<text x="${width / 2}" y="${startY + 6 + i * lineH}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${capFont}" font-weight="700" fill="#ffffff">${esc(ln)}</text>`).join('\n')}
      `;
    } else {
      captionSvg = lines
        .map((ln, i) => `<text x="${width / 2}" y="${startY + i * lineH}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${capFont}" font-weight="800" fill="#ffffff">${esc(ln)}</text>`)
        .join('\n');
    }
  }

  const verifiedOffset = Math.min(340, Math.round(estimateTextRunWidth(handle, 22, true)) + 10);
  const segGap = 10;
  const segW = Math.floor((width - 40 - segGap * 2) / 3);
  const replyBarW = width - 182;

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="igGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#4f46e5"/>
      <stop offset="48%" stop-color="#db2777"/>
      <stop offset="100%" stop-color="#f97316"/>
    </linearGradient>
    <linearGradient id="igRing" x1="0%" y1="100%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#facc15"/>
      <stop offset="50%" stop-color="#ec4899"/>
      <stop offset="100%" stop-color="#8b5cf6"/>
    </linearGradient>
    <linearGradient id="topScrim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.65"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="botScrim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.72"/>
    </linearGradient>
  </defs>

  ${bgContent}

  <!-- Top Progress Bars -->
  <rect x="20" y="34" width="${segW}" height="4" rx="2" fill="#ffffff" fill-opacity="0.95"/>
  <rect x="${20 + segW + segGap}" y="34" width="${segW}" height="4" rx="2" fill="#ffffff" fill-opacity="0.45"/>
  <rect x="${20 + (segW + segGap) * 2}" y="34" width="${segW}" height="4" rx="2" fill="#ffffff" fill-opacity="0.45"/>
  <rect x="${20 + segW + segGap}" y="34" width="${Math.round(segW * 0.5)}" height="4" rx="2" fill="#ffffff"/>

  <!-- Profile Header -->
  <circle cx="52" cy="84" r="26" fill="url(#igRing)"/>
  <circle cx="52" cy="84" r="23" fill="#000000"/>
  ${renderAvatarSvg(52, 84, 21, handle, avatarDataUri)}
  <text x="90" y="85" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="22" font-weight="700" fill="#ffffff">${esc(handle)}</text>
  ${verified ? renderVerifiedBadgeSvg(90 + verifiedOffset, 75, 20, '#0095f6') : ''}
  <text x="${90 + (verified ? verifiedOffset + 32 : verifiedOffset)}" y="85" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="20" font-weight="500" fill="#ffffff" fill-opacity="0.75">${esc(timeLabel)}</text>

  <!-- More (...) & Close (X) -->
  <g fill="#ffffff">
    <circle cx="${width - 96}" cy="84" r="3"/>
    <circle cx="${width - 84}" cy="84" r="3"/>
    <circle cx="${width - 72}" cy="84" r="3"/>
  </g>
  <path d="M ${width - 42} 72 L ${width - 22} 92 M ${width - 22} 72 L ${width - 42} 92" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>

  ${captionSvg}

  <!-- Bottom Reply Bar -->
  <rect x="24" y="${height - 100}" width="${replyBarW}" height="62" rx="31" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="2"/>
  <text x="54" y="${height - 69}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="22" fill="#ffffff" fill-opacity="0.92">Kirim pesan</text>

  <!-- Heart Icon -->
  <g transform="translate(${width - 108}, ${height - 68})">
    <path d="M -8 12 C -22 0, -28 -14, -16 -20 C -9 -23, -3 -18, 0 -12 C 3 -18, 9 -23, 16 -20 C 28 -14, 22 0, 8 12 L 0 20 Z" fill="none" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"/>
  </g>

  <!-- Send Plane Icon -->
  <g transform="translate(${width - 44}, ${height - 68})">
    <path d="M -20 -18 L 20 -18 L -4 19 L -8 0 Z M -8 0 L 20 -18" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round"/>
  </g>

  <!-- Home Indicator -->
  <rect x="${width / 2 - 110}" y="${height - 20}" width="220" height="6" rx="3" fill="#ffffff" fill-opacity="0.5"/>
</svg>`.trim();

  return svgToPngWithAppleEmoji(svg);
}

async function renderFakeTtStoryPng({
  username,
  caption,
  timeLabel = '1j',
  verified = false,
  orientation = 'portrait',
  likes = '12,4 rb',
  comments = '348',
  shares = '1,1 rb',
  photoBuf = null,
  avatarDataUri = null,
}) {
  const isLandscape = orientation === 'landscape';
  const width = isLandscape ? 1280 : 720;
  const height = isLandscape ? 720 : 1280;
  const handle = sanitizeHandle(username, 'neara.tok');

  const bgContent = photoBuf
    ? `<image href="${await bufferToRoundedDataUri(photoBuf, width, height, 0)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>
       <rect x="0" y="0" width="${width}" height="${isLandscape ? 150 : 180}" fill="url(#ttTop)"/>
       <rect x="0" y="${height - (isLandscape ? 250 : 340)}" width="${width}" height="${isLandscape ? 250 : 340}" fill="url(#ttBot)"/>`
    : `<rect width="${width}" height="${height}" fill="url(#ttGrad)"/>
       <circle cx="${isLandscape ? 240 : 140}" cy="${isLandscape ? 200 : 300}" r="220" fill="#25f4ee" opacity="0.16"/>
       <circle cx="${isLandscape ? 1050 : 590}" cy="${isLandscape ? 500 : 860}" r="240" fill="#fe2c55" opacity="0.20"/>`;

  const centerTextLines = caption ? wrapByWidth(caption, isLandscape ? 820 : 500, photoBuf ? 34 : (isLandscape ? 42 : 40), true, isLandscape ? 5 : 7) : [];
  const cLineH = photoBuf ? 46 : 54;
  const cStartY = photoBuf ? (isLandscape ? 320 : 720) : (height - centerTextLines.length * cLineH) / 2 - (isLandscape ? 30 : 0);

  const captionOverlay = !photoBuf && centerTextLines.length > 0
    ? centerTextLines.map((ln, i) => `<text x="${width / 2}" y="${cStartY + i * cLineH}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${isLandscape ? 42 : 40}" font-weight="800" fill="#ffffff">${esc(ln)}</text>`).join('\n')
    : '';

  const bottomCaptionLines = wrapByWidth(caption || 'Story baru hari ini ✨', isLandscape ? 920 : 470, 22, false, 3);
  const railScale = isLandscape ? 0.88 : 1;
  const railY = isLandscape ? 185 : 700;

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="ttGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0a0a0c"/>
      <stop offset="50%" stop-color="#171722"/>
      <stop offset="100%" stop-color="#0d1117"/>
    </linearGradient>
    <linearGradient id="ttTop" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.62"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="ttBot" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.82"/>
    </linearGradient>
  </defs>

  ${bgContent}

  <!-- Top TikTok Story Bar -->
  <rect x="20" y="34" width="${width - 40}" height="4" rx="2" fill="#ffffff" fill-opacity="0.4"/>
  <rect x="20" y="34" width="${Math.round((width - 40) * 0.56)}" height="4" rx="2" fill="#ffffff"/>
  <rect x="24" y="58" width="${Math.max(114, Math.round(estimateTextRunWidth(`Cerita · ${timeLabel}`, 16, true)) + 30)}" height="34" rx="17" fill="#000000" fill-opacity="0.45"/>
  <text x="${24 + Math.max(114, Math.round(estimateTextRunWidth(`Cerita · ${timeLabel}`, 16, true)) + 30) / 2}" y="76" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#ffffff">Cerita · ${esc(timeLabel)}</text>

  <path d="M ${width - 42} 66 L ${width - 24} 84 M ${width - 24} 66 L ${width - 42} 84" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>

  ${captionOverlay}

  <!-- Right Action Rail -->
  <g transform="translate(${width - 62}, ${railY}) scale(${railScale})">
    <circle cx="0" cy="0" r="32" fill="#25f4ee" opacity="0.9"/>
    ${renderAvatarSvg(0, 0, 29, handle, avatarDataUri)}
    <circle cx="0" cy="30" r="12" fill="#fe2c55"/>
    <path d="M -5 30 H 5 M 0 25 V 35" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round"/>

    <!-- Like -->
    <g transform="translate(0, 108)">
      <path d="M 0 18 C -20 4, -26 -16, -12 -22 C -4 -26, 0 -18, 0 -14 C 0 -18, 4 -26, 12 -22 C 26 -16, 20 4, 0 18 Z" fill="#fe2c55"/>
      <text x="0" y="42" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#ffffff">${esc(likes)}</text>
    </g>

    <!-- Comment -->
    <g transform="translate(0, 208)">
      <path d="M -20 -4 A 20 17 0 1 1 20 -4 C 20 8, 8 15, -4 14 L -16 20 L -12 8 C -17 4, -20 0, -20 -4 Z" fill="#ffffff"/>
      <text x="0" y="42" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#ffffff">${esc(comments)}</text>
    </g>

    <!-- Share -->
    <g transform="translate(0, 304)">
      <path d="M -18 14 C -16 -2, -4 -10, 6 -10 V -20 L 24 -2 L 6 16 V 6 C -4 6, -12 8, -18 14 Z" fill="#ffffff"/>
      <text x="0" y="38" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#ffffff">${esc(shares)}</text>
    </g>

    <!-- Spinning Vinyl Disc -->
    <g transform="translate(0, 412)">
      <circle cx="0" cy="0" r="28" fill="#18181b" stroke="#3f3f46" stroke-width="2"/>
      <circle cx="0" cy="0" r="14" fill="#fe2c55"/>
      <circle cx="0" cy="0" r="5" fill="#18181b"/>
    </g>
  </g>

  <!-- Bottom Left User & Caption -->
  <text x="28" y="${height - 208}" font-family="${FONT_FAMILY}" font-size="26" font-weight="800" fill="#ffffff">@${esc(handle)}</text>
  ${verified ? renderVerifiedBadgeSvg(28 + Math.round(estimateTextRunWidth(`@${handle}`, 26, true)) + 10, height - 226, 20, '#20d5ec') : ''}
  ${bottomCaptionLines.map((ln, i) => `<text x="28" y="${height - 170 + i * 30}" font-family="${FONT_FAMILY}" font-size="22" font-weight="500" fill="#f4f4f5">${esc(ln)}</text>`).join('\n')}
  <text x="28" y="${height - 110}" font-family="${FONT_FAMILY}" font-size="18" font-weight="600" fill="#e4e4e7">🎵 Suara asli - ${esc(handle)}</text>

  <!-- Bottom Comment Input -->
  <rect x="24" y="${height - 84}" width="${width - 48}" height="52" rx="26" fill="#ffffff" fill-opacity="0.16"/>
  <text x="52" y="${height - 58}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="19" fill="#f4f4f5" fill-opacity="0.88">Tambah komentar...</text>

  <!-- Home Indicator -->
  <rect x="${width / 2 - 110}" y="${height - 16}" width="220" height="5" rx="2.5" fill="#ffffff" fill-opacity="0.5"/>
</svg>`.trim();

  return svgToPngWithAppleEmoji(svg);
}

module.exports = {
  name: 'fakestories',
  description: 'Membuat mockup Fake Instagram Story (.fakeigstory) & Fake TikTok Story (.fakettstory) 9:16 lengkap dengan foto opsional & emoji iPhone.',
  command: ['fakeigstory', 'fakettstory'],
  alias: ['igstory', 'ttstory'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    fakeigstory: '`.igstory username, centang/gak, jam [, caption] [, portrait/landscape] [, url_pp]` (bisa reply kontak/foto!).',
    fakettstory: '`.ttstory username, centang/gak, jam [, caption] [, portrait/landscape] [, url_pp]` (bisa reply kontak/foto!).',
  },
  renderFakeIgStoryPng,
  renderFakeTtStoryPng,
  parseStoryInput,
  async execute(ctx) {
    const { command, text, prefix, senderName, sock, rawMessage } = ctx;
    const isTiktok = String(command || '').toLowerCase().includes('tt');

    if (!text) {
      return isTiktok
        ? section('🎵 FAKE TIKTOK STORY', [
            `\`${prefix}ttstory neara.tok, centang, 1j, Lagi gabut malam 🔥\``,
            `\`${prefix}ttstory handi, gak, 2j, landscape, Liburan bareng circle\``,
            `\`${prefix}ttstory handi, Liburan seru, 45,2 rb, https://.../pp.jpg\``,
            '_Tersedia mode `portrait` (9:16) & `landscape` (16:9). PP bisa dari reply/mention kontak atau URL._',
          ].join('\n'))
        : section('📸 FAKE INSTAGRAM STORY', [
            `\`${prefix}igstory neara.circle, centang, 2j\``,
            `\`${prefix}igstory handi, gak, 15m, landscape, Weekend vibes ✨\``,
            `\`${prefix}igstory handi, centang, 1j, https://.../pp.jpg\``,
            '_Tersedia mode `portrait` (9:16) & `landscape` (16:9). PP bisa dari reply/mention kontak atau URL._',
          ].join('\n'));
    }

    const parsed = parseStoryInput(text, isTiktok, senderName || 'neara.user');
    if (!parsed) {
      return isTiktok
        ? `Format: \`${prefix}ttstory username, centang/gak, jam [, caption] [, portrait/landscape]\``
        : `Format: \`${prefix}igstory username, centang/gak, jam [, caption] [, portrait/landscape]\``;
    }

    const [photoBuf, avatarDataUri] = await Promise.all([
      getAttachedImageBuffer(rawMessage),
      resolveMockupAvatarDataUri({ sock, rawMessage, avatarUrl: parsed.avatarUrl }),
    ]);

    const oriLabel = parsed.orientation === 'landscape' ? 'Landscape' : 'Portrait';
    if (isTiktok) {
      const png = await renderFakeTtStoryPng({
        username: parsed.username,
        caption: parsed.caption,
        timeLabel: parsed.timeLabel,
        verified: parsed.verified,
        orientation: parsed.orientation,
        likes: parsed.likes,
        photoBuf,
        avatarDataUri,
      });
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `🎵 Fake TikTok Story *@${sanitizeHandle(parsed.username)}* (${oriLabel})`,
        },
      };
    }

    const png = await renderFakeIgStoryPng({
      username: parsed.username,
      caption: parsed.caption,
      timeLabel: parsed.timeLabel,
      verified: parsed.verified,
      orientation: parsed.orientation,
      photoBuf,
      avatarDataUri,
    });
    return {
      media: {
        type: 'image',
        buffer: png,
        mimeType: 'image/png',
        caption: `📸 Fake IG Story *@${sanitizeHandle(parsed.username)}* (${oriLabel})`,
      },
    };
  },
};
