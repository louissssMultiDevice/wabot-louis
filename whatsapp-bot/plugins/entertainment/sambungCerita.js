'use strict';

/**
 * plugins/entertainment/sambungCerita.js — Sambung Cerita Gantian (.cerita)
 * Collaborative storytelling game where members take turns adding one absurd sentence,
 * then Neara compiles the full story into an editorial story-script poster PNG!
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section } = require('../../lib/formatter');
const { generateId, normalizePhone } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const MAX_LINES = 18;

const STARTER_PROMPTS = [
  'Tengah malam di depan Indomaret, tiba-tiba seekor kucing oranye membawa map cokelat dan memanggil namaku.',
  'Waktu buka grup jam 3 pagi, ternyata semua member sudah sepakat mendirikan kerajaan di Bekasi.',
  'Niatnya cuma beli galon, tapi pas pulang aku malah jadi kapten kapal pesiar mini.',
  'Suatu sore hujan deras, tiba-tiba paket misterius bertuliskan "Jangan dibuka sebelum gajian" muncul di teras.',
  'Hari itu ujian dimulai, tapi dosen malah masuk kelas sambil menenteng gitar dan bilang mau audisi.',
];

const AUTHOR_COLORS = [
  '#f472b6', '#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#fb923c', '#f87171', '#2dd4bf',
];

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapText(text, maxChars = 54, maxLines = 4) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      out.push(cur);
      if (out.length >= maxLines) break;
      cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
    }
  }
  if (cur && out.length < maxLines) out.push(cur);
  return out;
}

async function renderStoryPosterPng(story) {
  const width = 820;
  const entries = Array.isArray(story.lines) ? story.lines.slice(0, MAX_LINES) : [];

  // Assign stable color per author
  const colorMap = new Map();
  let cIdx = 0;
  for (const e of entries) {
    const key = e.authorName || 'Anonim';
    if (!colorMap.has(key)) {
      colorMap.set(key, AUTHOR_COLORS[cIdx % AUTHOR_COLORS.length]);
      cIdx++;
    }
  }

  // Pre-layout every entry dynamically
  const laidOut = [];
  let cursorY = 186;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const wrapped = wrapText(e.text, 54, 4);
    const blockH = 30 + wrapped.length * 25 + 18;
    laidOut.push({
      num: i + 1,
      author: e.authorName || 'Anonim',
      color: colorMap.get(e.authorName || 'Anonim') || '#a78bfa',
      lines: wrapped,
      y: cursorY,
      h: blockH,
    });
    cursorY += blockH + 12;
  }

  const uniqueAuthors = colorMap.size;
  const height = Math.max(460, cursorY + 86);

  const blocksSvg = laidOut
    .map((b) => {
      const textSvg = b.lines
        .map((ln, li) => `<text x="98" y="${b.y + 46 + li * 25}" font-family="${FONT_FAMILY}" font-size="17" font-weight="500" fill="#1e293b">${esc(ln)}</text>`)
        .join('\n');
      return `
        <rect x="52" y="${b.y}" width="${width - 104}" height="${b.h}" rx="16" fill="#ffffff" fill-opacity="0.94" stroke="#e2d9c8" stroke-width="1.2"/>
        <rect x="52" y="${b.y}" width="8" height="${b.h}" rx="4" fill="${b.color}"/>
        <circle cx="78" cy="${b.y + 24}" r="12" fill="${b.color}"/>
        <text x="78" y="${b.y + 25}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="11" font-weight="800" fill="#ffffff">${b.num}</text>
        <text x="98" y="${b.y + 24}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="${b.color}">${esc(b.author)}</text>
        ${textSvg}
      `;
    })
    .join('\n');

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="stBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fdf6e7"/>
      <stop offset="50%" stop-color="#f8edda"/>
      <stop offset="100%" stop-color="#efe2c6"/>
    </linearGradient>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#stBg)"/>
  <circle cx="${width - 70}" cy="60" r="150" fill="#f472b6" opacity="0.11"/>
  <circle cx="70" cy="${height - 40}" r="150" fill="#38bdf8" opacity="0.11"/>

  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="26" fill="none" stroke="#c7b699" stroke-width="1.8"/>

  <text x="${width / 2}" y="68" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#9a3412" letter-spacing="2.5">📖 SAMBUNG CERITA NEARA</text>
  <text x="${width / 2}" y="114" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#1c1917">${esc(String(story.title || 'Cerita Seru Circle').slice(0, 32))}</text>
  <text x="${width / 2}" y="148" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="15" font-weight="600" fill="#78716c">${entries.length} kalimat  •  ${uniqueAuthors} penulis kolaborasi  •  ${esc(story.groupName || 'Circle WhatsApp')}</text>

  <line x1="60" y1="166" x2="${width - 60}" y2="166" stroke="#d6c6ac" stroke-width="1.4"/>

  ${blocksSvg}

  <text x="${width / 2}" y="${height - 42}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#a8987c" letter-spacing="1.8">✨ TAMAT • KARYA BARENG CIRCLE NEARA ✨</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  name: 'sambungcerita',
  description: 'Sambung cerita gantian bareng grup, lalu cetak menjadi poster skrip cerita visual ber-emoji iPhone.',
  command: ['cerita'],
  alias: ['sambungcerita', 'story'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    cerita: '`.cerita mulai [judul/pembuka]`, `.cerita <kalimat lanjutan>`, `.cerita lihat`, `.cerita selesai`, `.cerita arsip`.',
  },
  renderStoryPosterPng,
  async execute(ctx) {
    const { args, text, prefix, chatId, groupName, senderNumber, senderName, isAdmin, isOwner } = ctx;
    const sub = String(args[0] || '').toLowerCase();
    const list = Array.isArray(db.read('stories')) ? db.read('stories') : [];
    const activeIdx = list.findIndex((s) => s.chatId === chatId && s.status === 'open');
    const active = activeIdx >= 0 ? list[activeIdx] : null;

    if (!text) {
      if (active) {
        const preview = active.lines.map((l, i) => `${i + 1}. *${l.authorName}:* ${l.text}`).join('\n');
        return section(`📖 ${active.title}`, [
          preview,
          '',
          `Lanjutkan: \`${prefix}cerita <1 kalimat seru>\``,
          `Cetak poster & tamatkan: \`${prefix}cerita selesai\``,
        ].join('\n'));
      }
      return section('📖 SAMBUNG CERITA GRUP', [
        'Bikin cerita absurd bareng member lalu cetak jadi poster visual!',
        '',
        `• \`${prefix}cerita mulai\` — Pembuka acak seru`,
        `• \`${prefix}cerita mulai Judul | Kalimat pembuka\``,
        `• \`${prefix}cerita <kalimat>\` — Sambung 1 kalimat`,
        `• \`${prefix}cerita selesai\` — Tamatkan & cetak poster PNG`,
        `• \`${prefix}cerita arsip\` — Lihat cerita terdahulu`,
      ].join('\n'));
    }

    if (sub === 'mulai' || sub === 'start' || sub === 'baru') {
      if (active) {
        return `Masih ada cerita berjalan: *${active.title}* (${active.lines.length} kalimat). Tamatkan dulu dengan \`${prefix}cerita selesai\`.`;
      }
      const rest = text.slice(args[0].length).trim();
      let title = 'Petualangan Random Circle';
      let opener = STARTER_PROMPTS[Math.floor(Math.random() * STARTER_PROMPTS.length)];
      if (rest) {
        if (rest.includes('|')) {
          const [t, o] = rest.split('|').map((s) => s.trim());
          if (t) title = t.slice(0, 38);
          if (o) opener = o.slice(0, 200);
        } else {
          opener = rest.slice(0, 200);
        }
      }
      const story = {
        id: generateId('ST').slice(0, 9).toUpperCase(),
        chatId,
        groupName: groupName || 'Circle WhatsApp',
        title,
        lines: [{ authorNumber: normalizePhone(senderNumber), authorName: String(senderName || 'Pembuka').slice(0, 20), text: opener }],
        createdBy: normalizePhone(senderNumber),
        status: 'open',
        createdAt: new Date().toISOString(),
        finishedAt: null,
      };
      list.push(story);
      db.write('stories', list);

      return section('📖 SAMBUNG CERITA DIMULAI!', [
        `*${story.title}*`,
        '',
        `1. *${story.lines[0].authorName}:* ${opener}`,
        '',
        `Ayo sambung 1 kalimat: \`${prefix}cerita <lanjutanmu>\``,
        `Tamatkan & cetak poster: \`${prefix}cerita selesai\``,
      ].join('\n'));
    }

    if (sub === 'lihat' || sub === 'status' || sub === 'cek') {
      if (!active) return `Belum ada cerita aktif. Ketik \`${prefix}cerita mulai\`.`;
      const lines = active.lines.map((l, i) => `${i + 1}. *${l.authorName}:* ${l.text}`).join('\n');
      return section(`📖 ${active.title} (${active.lines.length}/${MAX_LINES})`, [
        lines,
        '',
        `Sambung: \`${prefix}cerita <kalimatmu>\``,
      ].join('\n'));
    }

    if (sub === 'arsip' || sub === 'riwayat') {
      const done = list.filter((s) => s.chatId === chatId && s.status === 'finished').slice(-8).reverse();
      if (done.length === 0) return section('📚 ARSIP CERITA', 'Belum ada cerita yang tamat di obrolan ini.');
      const lines = done.map((s, i) => `${i + 1}. *${s.id}* — ${s.title} (${s.lines.length} kalimat)`);
      return section('📚 ARSIP CERITA', [
        ...lines,
        '',
        `Cetak ulang: \`${prefix}cerita cetak <id>\``,
      ].join('\n'));
    }

    if (sub === 'cetak' || sub === 'poster') {
      const targetId = String(args[1] || '').trim().toUpperCase();
      const found = targetId
        ? list.find((s) => s.chatId === chatId && s.id.toUpperCase() === targetId)
        : active;
      if (!found) return `Cerita tidak ditemukan.`;
      const png = await renderStoryPosterPng(found);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `📖 Poster cerita *${found.title}* (${found.lines.length} kalimat)`,
        },
      };
    }

    if (sub === 'batal' || sub === 'hapus') {
      if (!active) return `Tidak ada cerita aktif.`;
      const canDel = isOwner || isAdmin || normalizePhone(active.createdBy) === normalizePhone(senderNumber);
      if (!canDel) return 'Hanya pembuat cerita, admin, atau owner yang dapat membatalkan.';
      list.splice(activeIdx, 1);
      db.write('stories', list);
      return `🗑️ Cerita *${active.title}* dibatalkan.`;
    }

    if (sub === 'selesai' || sub === 'tamat' || sub === 'finish') {
      if (!active) return `Tidak ada cerita aktif untuk ditamatkan.`;
      active.status = 'finished';
      active.finishedAt = new Date().toISOString();
      list[activeIdx] = active;
      db.write('stories', list);
      const png = await renderStoryPosterPng(active);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `🎉 *CERITA TAMAT: ${active.title}*\nTotal *${active.lines.length} kalimat* dari karya bareng circle! ID: \`${active.id}\``,
        },
      };
    }

    // Default: append next sentence to the active story!
    if (!active) {
      return `Belum ada cerita aktif! Mulai dulu dengan \`${prefix}cerita mulai\`.`;
    }
    if (active.lines.length >= MAX_LINES) {
      return `Cerita sudah mencapai batas ${MAX_LINES} kalimat! Ketik \`${prefix}cerita selesai\` untuk mencetak posternya.`;
    }

    const lineText = (sub === 'tambah' || sub === 'add' ? text.slice(args[0].length) : text).trim().slice(0, 190);
    if (!lineText) return `Tulis kalimat lanjutannya! Contoh: \`${prefix}cerita Lalu kucing itu mengeluarkan kacamata hitam.\``;

    active.lines.push({
      authorNumber: normalizePhone(senderNumber),
      authorName: String(senderName || 'Member').slice(0, 20),
      text: lineText,
    });
    list[activeIdx] = active;
    db.write('stories', list);

    const prev = active.lines[active.lines.length - 2];
    const autoEndNote = active.lines.length >= MAX_LINES
      ? `\n\n_Batas ${MAX_LINES} kalimat tercapai! Ketik \`${prefix}cerita selesai\` untuk mencetak poster._`
      : `\n\n_Siapa berikutnya? Ketik \`${prefix}cerita <1 kalimat>\` (${active.lines.length}/${MAX_LINES})_`;

    return section(`📖 #${active.lines.length} — ${active.title}`, [
      prev ? `_...${prev.text}_` : '',
      `*${senderName || 'Member'}:* ${lineText}`,
      autoEndNote,
    ].filter(Boolean).join('\n'));
  },
};
