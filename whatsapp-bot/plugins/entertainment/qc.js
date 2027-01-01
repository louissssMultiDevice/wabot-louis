'use strict';

/**
 * plugins/entertainment/qc.js — Quote Chat (.qc), Meme Generator (.meme), & Sticker Pack (.stcpack)
 * Uses sharp SVG->PNG->WebP so it runs natively with zero extra native binaries.
 */

const sharp = require('sharp');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { section, kvLines } = require('../../lib/formatter');
const { generateId, normalizePhone, toJid } = require('../../lib/helpers');
const { writeExifToWebp, DEFAULT_PACKNAME, DEFAULT_AUTHOR } = require('../../lib/exif');
const { fetchUserAvatarUrl } = require('../../lib/canvas');
const { injectAppleEmojisInSvg, estimateTextRunWidth } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';

// Temporary per-user sticker pack collector
const packDrafts = new Map();

const QC_THEMES = {
  dark: { bg: '#111b21', bubble: '#202c33', border: '#2a3942', name: '#38bdf8', text: '#f1f5f9', time: '#94a3b8' },
  light: { bg: '#e5ddd5', bubble: '#ffffff', border: '#e2e8f0', name: '#0f766e', text: '#0f172a', time: '#64748b' },
  pink: { bg: '#2b1224', bubble: '#4c1d3d', border: '#831843', name: '#f9a8d4', text: '#fdf2f8', time: '#f472b6' },
  blue: { bg: '#0c192c', bubble: '#172a45', border: '#1d4ed8', name: '#60a5fa', text: '#eff6ff', time: '#93c5fd' },
  green: { bg: '#0b2219', bubble: '#134e3a', border: '#047857', name: '#6ee7b7', text: '#ecfdf5', time: '#a7f3d0' },
};

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(name) {
  const parts = String(name || 'U').replace(/[^a-zA-Z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'U').slice(0, 2).toUpperCase();
}

function wrapLines(text, maxChars) {
  const rawParagraphs = String(text || '').split(/\r?\n/);
  const out = [];
  for (const para of rawParagraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (out.length > 0) out.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      if (!cur) {
        cur = w;
      } else if ((cur + ' ' + w).length <= maxChars) {
        cur += ' ' + w;
      } else {
        out.push(cur);
        cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

function extractTextFromMsg(msg) {
  if (!msg || typeof msg !== 'object') return '';
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    ''
  ).trim();
}

function getQuotedContext(rawMessage) {
  const ctxInfo =
    rawMessage?.message?.extendedTextMessage?.contextInfo ||
    rawMessage?.message?.imageMessage?.contextInfo ||
    rawMessage?.message?.videoMessage?.contextInfo ||
    null;
  if (!ctxInfo || !ctxInfo.quotedMessage) return null;
  return {
    quotedMessage: ctxInfo.quotedMessage,
    participant: ctxInfo.participant || null,
  };
}

async function downloadStreamBuffer(msgObj, mediaType) {
  const stream = await downloadContentFromMessage(msgObj, mediaType);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function getAttachedImage(rawMessage) {
  const root = rawMessage?.message || {};
  const quoted = getQuotedContext(rawMessage)?.quotedMessage || {};
  if (root.imageMessage) return { msg: root.imageMessage, type: 'image' };
  if (quoted.imageMessage) return { msg: quoted.imageMessage, type: 'image' };
  if (root.stickerMessage) return { msg: root.stickerMessage, type: 'sticker' };
  if (quoted.stickerMessage) return { msg: quoted.stickerMessage, type: 'sticker' };
  return null;
}

async function urlToCircularDataUri(url, size = 84) {
  if (!url) return null;
  try {
    let rawBuf = null;
    if (String(url).startsWith('data:image/')) {
      const base64 = String(url).split(',')[1];
      if (!base64) return null;
      rawBuf = Buffer.from(base64, 'base64');
    } else if (/^https?:\/\//i.test(String(url))) {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      rawBuf = Buffer.from(await res.arrayBuffer());
    }
    if (!rawBuf || rawBuf.length < 100) return null;
    const png = await sharp(rawBuf)
      .resize(size, size, { fit: 'cover' })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  }
}

function estimateTextWidth(str, fontSize, isBold = false) {
  return estimateTextRunWidth(str, fontSize, isBold);
}

function wrapLinesByWidth(text, maxWidthPx, fontSize) {
  const rawParagraphs = String(text || '').split(/\r?\n/);
  const out = [];
  for (const para of rawParagraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (out.length > 0) out.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const candidate = cur ? `${cur} ${w}` : w;
      if (!cur) {
        cur = w;
      } else if (estimateTextWidth(candidate, fontSize) <= maxWidthPx) {
        cur = candidate;
      } else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

async function renderQuoteCardWebp({ name, text, theme = 'dark', avatarUrl = null, meta = {} }) {
  const palette = QC_THEMES[theme] || QC_THEMES.dark;
  const cleanName = String(name || 'Neara User').trim().slice(0, 26);
  const cleanText = String(text || '').trim().slice(0, 280);
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const timeLabel = `${timeStr} ✓✓`;

  const padL = 20;
  const padR = 20;
  const nameFontSize = 20;
  const timeFontSize = 13.5;
  const timeW = estimateTextWidth(timeLabel, timeFontSize) + 4;
  const maxBubbleW = 392;
  const minBubbleW = 136;
  const maxTextW = maxBubbleW - padL - padR;

  // Choose natural font size so short texts look crisp and long texts fit cleanly
  let fontSize = 27;
  let lines = wrapLinesByWidth(cleanText, maxTextW, fontSize);
  if (lines.length > 6) {
    fontSize = 22;
    lines = wrapLinesByWidth(cleanText, maxTextW, fontSize);
  } else if (lines.length > 4) {
    fontSize = 24;
    lines = wrapLinesByWidth(cleanText, maxTextW, fontSize);
  }
  lines = lines.slice(0, 9);

  const nameW = estimateTextWidth(cleanName, nameFontSize, true);
  const lineWidths = lines.map((l) => estimateTextWidth(l, fontSize));
  const maxLineW = Math.max(0, ...lineWidths);
  const lastLineW = lineWidths.length > 0 ? lineWidths[lineWidths.length - 1] : 0;

  // Place timestamp inline on the same row as the last line when there's comfortable room (just like real WhatsApp!)
  const inlineGap = 14;
  const canInlineTime =
    lines.length >= 1 && lastLineW + inlineGap + timeW <= maxTextW;

  const contentW = canInlineTime
    ? Math.max(maxLineW, lastLineW + inlineGap + timeW)
    : Math.max(maxLineW, timeW);

  const bubbleW = Math.round(
    Math.min(maxBubbleW, Math.max(minBubbleW, padL + Math.max(nameW, contentW) + padR))
  );

  const lineHeight = Math.round(fontSize * 1.30);
  const topToNameY = 31;
  const nameToTextGap = 12;
  const firstTextY = topToNameY + nameToTextGap + Math.round(fontSize * 0.78);
  const textBlockH = Math.max(1, lines.length) * lineHeight;
  const bottomPad = canInlineTime ? 18 : 28;
  const bubbleH = Math.round(
    Math.min(440, Math.max(94, firstTextY - Math.round(fontSize * 0.78) + textBlockH + bottomPad))
  );

  const avatarR = 30;
  const avatarGap = 14;
  const groupW = avatarR * 2 + avatarGap + bubbleW;
  const groupLeft = Math.round((512 - groupW) / 2);
  const avatarCx = groupLeft + avatarR;
  const bubbleX = groupLeft + avatarR * 2 + avatarGap;
  const bubbleY = Math.round((512 - bubbleH) / 2);
  const avatarCy = bubbleY + Math.min(avatarR + 2, Math.round(bubbleH / 2));

  const avatarDataUri = await urlToCircularDataUri(avatarUrl, 96);

  const textSvg = lines
    .map(
      (line, idx) =>
        `<text x="${bubbleX + padL}" y="${bubbleY + firstTextY + idx * lineHeight}" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="500" fill="${palette.text}">${esc(line)}</text>`
    )
    .join('\n');

  const timeY = canInlineTime
    ? bubbleY + firstTextY + (lines.length - 1) * lineHeight + 4
    : bubbleY + bubbleH - 12;

  const avatarSvg = avatarDataUri
    ? `<defs><clipPath id="qcAvatarClip"><circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR}"/></clipPath></defs>
       <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR + 2}" fill="${palette.name}" opacity="0.6"/>
       <image href="${avatarDataUri}" x="${avatarCx - avatarR}" y="${avatarCy - avatarR}" width="${avatarR * 2}" height="${avatarR * 2}" clip-path="url(#qcAvatarClip)"/>`
    : `<circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR}" fill="${palette.name}"/>
       <text x="${avatarCx}" y="${avatarCy + 8}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#0f172a">${esc(getInitials(cleanName))}</text>`;

  const tailY = Math.min(bubbleY + 20, bubbleY + Math.round(bubbleH / 2) - 8);

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="transparent"/>
  <!-- Soft drop shadow -->
  <rect x="${bubbleX + 2}" y="${bubbleY + 5}" width="${bubbleW}" height="${bubbleH}" rx="22" fill="#000000" opacity="0.26"/>
  <!-- Bubble tail -->
  <polygon points="${bubbleX + 2},${tailY} ${bubbleX - 13},${tailY - 6} ${bubbleX + 2},${tailY + 20}" fill="${palette.bubble}"/>
  <!-- Bubble body -->
  <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="22" fill="${palette.bubble}" stroke="${palette.border}" stroke-width="1.8"/>
  <!-- Sender name -->
  <text x="${bubbleX + padL}" y="${bubbleY + topToNameY}" font-family="${FONT_FAMILY}" font-size="${nameFontSize}" font-weight="800" fill="${palette.name}">${esc(cleanName)}</text>
  <!-- Message lines -->
  ${textSvg}
  <!-- Timestamp + double check -->
  <text x="${bubbleX + bubbleW - padR + 4}" y="${timeY}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="${timeFontSize}" font-weight="600" fill="${palette.time}">${esc(timeLabel)}</text>
  <!-- Avatar -->
  ${avatarSvg}
</svg>`;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  const webp = await sharp(Buffer.from(finalSvg))
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 92 })
    .toBuffer();

  return writeExifToWebp(webp, {
    packname: meta.packname || DEFAULT_PACKNAME,
    author: meta.author || DEFAULT_AUTHOR,
    emojis: ['💬'],
  });
}

async function renderMemeBuffer({ imageBuffer = null, topText = '', bottomText = '', asSticker = false, meta = {} }) {
  const size = asSticker ? 512 : 768;
  let bgBuf;
  if (imageBuffer && imageBuffer.length > 100) {
    bgBuf = await sharp(imageBuffer)
      .resize(size, size, { fit: 'cover', position: 'center' })
      .png()
      .toBuffer();
  } else {
    const templateSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <defs>
        <linearGradient id="mg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#1e293b"/>
          <stop offset="50%" stop-color="#312e81"/>
          <stop offset="100%" stop-color="#0f172a"/>
        </linearGradient>
      </defs>
      <rect width="${size}" height="${size}" fill="url(#mg)"/>
      <circle cx="${size * 0.25}" cy="${size * 0.3}" r="${size * 0.22}" fill="#6366f1" opacity="0.25"/>
      <circle cx="${size * 0.78}" cy="${size * 0.7}" r="${size * 0.25}" fill="#ec4899" opacity="0.2"/>
    </svg>`;
    bgBuf = await sharp(Buffer.from(templateSvg)).png().toBuffer();
  }

  const maxChars = asSticker ? 16 : 20;
  const topLines = topText ? wrapLines(topText.toUpperCase(), maxChars).slice(0, 3) : [];
  const botLines = bottomText ? wrapLines(bottomText.toUpperCase(), maxChars).slice(0, 3) : [];
  const fs = asSticker ? 44 : 62;
  const lh = Math.round(fs * 1.1);
  const strokeW = Math.round(fs * 0.14);

  const renderMemeLines = (lines, startY) =>
    lines
      .map(
        (l, idx) =>
          `<text x="${size / 2}" y="${startY + idx * lh}" text-anchor="middle" font-family="Impact, DejaVu Sans, Arial Black, sans-serif" font-size="${fs}" font-weight="900" fill="#ffffff" stroke="#000000" stroke-width="${strokeW}" paint-order="stroke fill" stroke-linejoin="round">${esc(l)}</text>`
      )
      .join('\n');

  const topSvg = renderMemeLines(topLines, fs + Math.round(size * 0.04));
  const botStartY = size - Math.round(size * 0.05) - (botLines.length - 1) * lh;
  const botSvg = renderMemeLines(botLines, botStartY);

  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    ${topSvg}
    ${botSvg}
  </svg>`;

  const finalOverlaySvg = await injectAppleEmojisInSvg(overlaySvg);
  const composed = sharp(bgBuf).composite([{ input: Buffer.from(finalOverlaySvg), top: 0, left: 0 }]);

  if (asSticker) {
    const webp = await composed.webp({ quality: 90 }).toBuffer();
    return writeExifToWebp(webp, {
      packname: meta.packname || DEFAULT_PACKNAME,
      author: meta.author || DEFAULT_AUTHOR,
      emojis: ['😂'],
    });
  }
  return await composed.png({ compressionLevel: 7 }).toBuffer();
}

async function toPackStickerWebp(imgBuf, mediaType, meta) {
  let rawWebp;
  if (mediaType === 'sticker') {
    rawWebp = imgBuf;
  } else {
    rawWebp = await sharp(imgBuf)
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 90 })
      .toBuffer();
  }
  return writeExifToWebp(rawWebp, {
    packname: meta.packname || DEFAULT_PACKNAME,
    author: meta.author || DEFAULT_AUTHOR,
    emojis: ['✨'],
  });
}

function getUserMeta(db, senderNumber) {
  const saved = db?.ensureUser?.(senderNumber)?.stickerMeta || {};
  return {
    packname: saved.packname || DEFAULT_PACKNAME,
    author: saved.author || DEFAULT_AUTHOR,
  };
}

module.exports = {
  name: 'qc',
  description: 'Quote Chat stiker bubble (.qc), Meme Generator (.meme), dan Sticker Pack kolektif (.stcpack).',
  command: ['qc', 'quotechat', 'fakec', 'meme', 'memestc', 'stcpack'],
  alias: ['fakechat', 'quoteimg', 'packstc'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    qc: '`.qc <teks>` atau reply pesan dengan `.qc [dark|light|pink|blue|green]`',
    meme: '`.meme <teks atas>|<teks bawah>` (bisa reply foto)',
    memestc: '`.memestc <teks atas>|<teks bawah>` (hasil jadi stiker)',
    stcpack: '`.stcpack <nama>|<author>`, reply foto/stiker `.stcpack add`, lalu `.stcpack kirim`',
  },
  renderQuoteCardWebp,
  renderMemeBuffer,
  async execute(ctx) {
    const { command, args, text, prefix, senderNumber, senderName, db, sock, rawMessage } = ctx;
    const meta = getUserMeta(db, senderNumber);
    const id = generateId('QC');

    // 1. .qc / .quotechat / .fakec
    if (command === 'qc' || command === 'quotechat' || command === 'fakec' || command === 'fakechat' || command === 'quoteimg') {
      const quoted = getQuotedContext(rawMessage);
      const firstWord = String(args[0] || '').toLowerCase();
      const hasThemeArg = Object.prototype.hasOwnProperty.call(QC_THEMES, firstWord);
      const theme = hasThemeArg ? firstWord : 'dark';
      const customText = (hasThemeArg ? args.slice(1).join(' ') : text).trim();
      const quoteText = customText || (quoted ? extractTextFromMsg(quoted.quotedMessage) : '');

      if (!quoteText) {
        return section('Quote Chat Sticker (.qc)', [
          'Ubah pesan jadi stiker bubble chat WhatsApp asli!',
          '',
          ...kvLines([
            ['Cepat', `\`${prefix}qc Halo semua!\``],
            ['Reply pesan', `balas pesan orang lalu ketik \`${prefix}qc\``],
            ['Tema warna', `\`${prefix}qc light|dark|pink|blue|green <teks>\``],
          ]),
        ]);
      }

      let targetName = senderName || 'User';
      let targetNumber = senderNumber;
      let targetJid = toJid(senderNumber);
      if (quoted?.participant) {
        targetNumber = normalizePhone(quoted.participant) || senderNumber;
        targetJid = quoted.participant;
        const dbUser = db?.read?.('users')?.find?.((u) => normalizePhone(u.number) === targetNumber);
        targetName = dbUser?.name || targetNumber;
      }

      const avatarUrl = await fetchUserAvatarUrl(sock, targetJid, targetNumber).catch(() => null);
      const webpBuffer = await renderQuoteCardWebp({
        name: targetName,
        text: quoteText,
        theme,
        avatarUrl,
        meta,
      });

      return {
        text: `Quote card *${targetName}* (${theme}) dibuat · *${meta.packname} • ${meta.author}*`,
        silentTextOnLive: true,
        media: {
          type: 'sticker',
          buffer: webpBuffer,
          mimeType: 'image/webp',
          fileName: `${id}.webp`,
        },
        data: { style: 'qc', theme, targetName },
      };
    }

    // 2. .meme / .memestc
    if (command === 'meme' || command === 'memestc') {
      const asSticker = command === 'memestc';
      const [rawTop, rawBottom] = String(text || '').split('|').map((s) => s.trim());
      if (!rawTop && !rawBottom) {
        return section('Meme Generator', [
          `Gunakan: \`${prefix}${command} <teks atas>|<teks bawah>\``,
          `Contoh: \`${prefix}${command} PAS NGODING|ERROR MULU\``,
          '_Bisa juga sambil reply foto atau stiker!_',
        ]);
      }

      let imageBuffer = null;
      const attached = getAttachedImage(rawMessage);
      if (attached) {
        try {
          imageBuffer = await downloadStreamBuffer(attached.msg, attached.type);
        } catch {
          imageBuffer = null;
        }
      }

      const outBuf = await renderMemeBuffer({
        imageBuffer,
        topText: rawTop || '',
        bottomText: rawBottom || '',
        asSticker,
        meta,
      });

      if (asSticker) {
        return {
          text: `Stiker meme dibuat · *${meta.packname} • ${meta.author}*`,
          silentTextOnLive: true,
          media: {
            type: 'sticker',
            buffer: outBuf,
            mimeType: 'image/webp',
            fileName: `${id}-meme.webp`,
          },
        };
      }

      return {
        text: 'Meme siap dibagikan!',
        media: {
          type: 'image',
          buffer: outBuf,
          mimeType: 'image/png',
          fileName: `${id}-meme.png`,
          caption: 'Meme Generator · Neara Bot',
        },
      };
    }

    // 3. .stcpack — multi-sticker pack builder & batch sender
    const sub = String(args[0] || '').toLowerCase();
    const draft = packDrafts.get(senderNumber) || {
      packname: meta.packname,
      author: meta.author,
      items: [],
    };

    if (sub === 'hapus' || sub === 'clear' || sub === 'reset') {
      packDrafts.delete(senderNumber);
      return 'Draft sticker pack dibersihkan.';
    }

    if (sub === 'kirim' || sub === 'send') {
      if (draft.items.length === 0) {
        return `Sticker pack masih kosong. Reply foto/stiker dengan \`${prefix}stcpack add\` terlebih dahulu.`;
      }
      const items = [...draft.items];
      const packInfo = { packname: draft.packname, author: draft.author };
      packDrafts.delete(senderNumber);

      const first = items[0];
      const rest = items.slice(1).map((buf, idx) => ({
        type: 'sticker',
        buffer: buf,
        mimeType: 'image/webp',
        fileName: `${id}-pack-${idx + 2}.webp`,
      }));

      return {
        text: `Mengirim Sticker Pack *${packInfo.packname} • ${packInfo.author}* (${items.length} stiker)!`,
        silentTextOnLive: true,
        media: {
          type: 'sticker',
          buffer: first,
          mimeType: 'image/webp',
          fileName: `${id}-pack-1.webp`,
        },
        ...(rest.length > 0 ? { extraMedia: rest } : {}),
        data: { packname: packInfo.packname, author: packInfo.author, count: items.length },
      };
    }

    if (sub === 'add' || sub === 'tambah') {
      const attached = getAttachedImage(rawMessage);
      if (!attached) {
        return `Balas foto atau stiker dengan \`${prefix}stcpack add\` untuk menambahkan ke pack *${draft.packname}*.`;
      }
      if (draft.items.length >= 10) {
        return `Maksimal 10 stiker per pack. Ketik \`${prefix}stcpack kirim\` untuk mengirim pack sekarang.`;
      }
      const rawBuf = await downloadStreamBuffer(attached.msg, attached.type);
      const webp = await toPackStickerWebp(rawBuf, attached.type, {
        packname: draft.packname,
        author: draft.author,
      });
      draft.items.push(webp);
      packDrafts.set(senderNumber, draft);
      return section('Ditambahkan ke Sticker Pack', [
        `Pack: *${draft.packname} • ${draft.author}*`,
        `Isi sekarang: *${draft.items.length}/10 stiker*`,
        '',
        `Ketik \`${prefix}stcpack kirim\` untuk mengirim semuanya sekaligus.`,
      ]);
    }

    if (text && text.includes('|')) {
      const [rawPack, rawAuth] = text.split('|').map((s) => s.trim());
      draft.packname = (rawPack || DEFAULT_PACKNAME).slice(0, 32);
      draft.author = (rawAuth || DEFAULT_AUTHOR).slice(0, 32);
      packDrafts.set(senderNumber, draft);
      return section('Sticker Pack Siap Diisi', [
        `Nama Pack: *${draft.packname}*`,
        `Author: *${draft.author}*`,
        `Isi saat ini: *${draft.items.length}/10 stiker*`,
        '',
        `Balas foto/stiker dengan \`${prefix}stcpack add\`, lalu \`${prefix}stcpack kirim\`.`,
      ]);
    }

    return section('Sticker Pack Builder', [
      `Draft aktif: *${draft.packname} • ${draft.author}* (${draft.items.length}/10 stiker)`,
      '',
      ...kvLines([
        ['Buat/ganti nama', `\`${prefix}stcpack <nama pack>|<author>\``],
        ['Tambah stiker', `reply foto/stiker dengan \`${prefix}stcpack add\``],
        ['Kirim pack', `\`${prefix}stcpack kirim\``],
        ['Hapus draft', `\`${prefix}stcpack hapus\``],
      ]),
    ]);
  },
};
