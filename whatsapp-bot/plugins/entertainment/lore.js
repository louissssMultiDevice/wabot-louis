'use strict';

/**
 * plugins/entertainment/lore.js — Kamus Circle & Arsip Lore Grup (.kamus / .lore)
 * Archive inside jokes, slang terms, and legendary group moments with quote evidence.
 * Renders KBBI-style editorial definition card PNGs with Apple Color Emojis.
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section, kvLines } = require('../../lib/formatter');
const { generateId, normalizePhone } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const MONTH_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapText(text, maxChars = 46, maxLines = 7) {
  const paras = String(text || '').split(/\r?\n/);
  const lines = [];
  for (const para of paras) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (lines.length > 0 && lines.length < maxLines) lines.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      if (!cur) cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
      else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
      else {
        lines.push(cur);
        if (lines.length >= maxLines) break;
        cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length >= maxLines) break;
  }
  return lines;
}

function formatDateId(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getDate()} ${MONTH_ID[d.getMonth()]} ${d.getFullYear()}`;
}

function syllabifyTerm(term) {
  const clean = String(term || '').trim().toLowerCase();
  if (clean.includes(' ') || clean.length <= 4) return `/${clean}/`;
  // Gentle Indonesian-friendly syllable separator for visual KBBI flair
  const split = clean.replace(/([aeiou])([bcdfghjklmnpqrstvwxyz])(?=[aeiou])/gi, '$1·$2');
  return `/${split}/`;
}

function getQuotedEvidence(rawMessage) {
  const ctx =
    rawMessage?.message?.extendedTextMessage?.contextInfo ||
    rawMessage?.message?.imageMessage?.contextInfo ||
    rawMessage?.message?.videoMessage?.contextInfo ||
    null;
  const qm = ctx?.quotedMessage;
  if (!qm) return null;
  const qText = (
    qm.conversation ||
    qm.extendedTextMessage?.text ||
    qm.imageMessage?.caption ||
    qm.videoMessage?.caption ||
    ''
  ).trim();
  if (!qText) return null;
  const senderNum = normalizePhone(ctx?.participant || '');
  return {
    text: qText.slice(0, 260),
    sender: senderNum ? senderNum : 'Member',
  };
}

function findFuzzyMatches(entries, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  return entries
    .map((e) => {
      const k = String(e.term || '').toLowerCase();
      let score = 0;
      if (k === q) score = 100;
      else if (k.startsWith(q)) score = 70;
      else if (k.includes(q)) score = 50;
      else if (q.includes(k)) score = 40;
      else if (String(e.definition || '').toLowerCase().includes(q)) score = 20;
      return { entry: e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.entry);
}

async function renderLoreCardPng(entry, entryNumber = 1) {
  const width = 800;
  const defLines = wrapText(entry.definition, 46, 7);
  const defH = defLines.length * 32;

  const hasQuote = Boolean(entry.quote && entry.quote.trim());
  const quoteLines = hasQuote ? wrapText(`"${entry.quote}"`, 44, 4) : [];
  const quoteBoxH = hasQuote ? quoteLines.length * 26 + 54 : 0;

  const defStartY = 272;
  const quoteBoxY = defStartY + defH + 28;
  const footerY = (hasQuote ? quoteBoxY + quoteBoxH + 46 : defStartY + defH + 54);
  const height = Math.max(460, footerY + 52);

  const isLegend = entry.category === 'legenda';
  const badgeBg = isLegend ? '#fef3c7' : '#e0e7ff';
  const badgeColor = isLegend ? '#92400e' : '#3730a3';
  const badgeText = isLegend ? '🏆 ARSIP LEGENDA' : entry.category === 'kutipan' ? '💬 KUTIPAN IKONIK' : '📖 KAMUS CIRCLE';
  const accentCol = isLegend ? '#b45309' : '#4338ca';
  const year = new Date(entry.createdAt || Date.now()).getFullYear();

  const defSvg = defLines
    .map((line, i) => `<text x="72" y="${defStartY + i * 32}" font-family="${FONT_FAMILY}" font-size="22" font-weight="500" fill="#1e293b">${esc(line)}</text>`)
    .join('\n');

  const quoteSvg = hasQuote
    ? `
      <rect x="68" y="${quoteBoxY}" width="${width - 136}" height="${quoteBoxH}" rx="16" fill="#f5efe2" stroke="#d6ccb8" stroke-width="1.2"/>
      <rect x="68" y="${quoteBoxY}" width="6" height="${quoteBoxH}" rx="3" fill="${accentCol}"/>
      <text x="92" y="${quoteBoxY + 28}" font-family="${FONT_FAMILY}" font-size="12" font-weight="800" fill="#78716c" letter-spacing="1">💬 BUKTI CHAT • ${esc(entry.quoteAuthor || 'Anonim').toUpperCase()}</text>
      ${quoteLines.map((ql, idx) => `<text x="92" y="${quoteBoxY + 56 + idx * 26}" font-family="${FONT_FAMILY}" font-size="17" font-style="italic" font-weight="500" fill="#44403c">${esc(ql)}</text>`).join('\n')}
    `
    : '';

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="paperBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fcf8ef"/>
      <stop offset="100%" stop-color="#f3ecdc"/>
    </linearGradient>
    <filter id="cardDrop" x="-5%" y="-5%" width="110%" height="110%">
      <feDropShadow dx="0" dy="8" stdDeviation="14" flood-color="#0f172a" flood-opacity="0.28"/>
    </filter>
  </defs>

  <!-- Outer rich dark editorial frame -->
  <rect width="${width}" height="${height}" fill="#1c1917"/>
  <circle cx="720" cy="70" r="140" fill="${accentCol}" opacity="0.22"/>
  <circle cx="80" cy="${height - 50}" r="130" fill="#d97706" opacity="0.16"/>

  <!-- Archival cream dictionary card -->
  <rect x="28" y="28" width="${width - 56}" height="${height - 56}" rx="22" fill="url(#paperBg)" filter="url(#cardDrop)"/>
  <rect x="28" y="28" width="${width - 56}" height="8" rx="4" fill="${accentCol}"/>

  <!-- Header row -->
  <rect x="68" y="64" width="188" height="32" rx="16" fill="${badgeBg}" stroke="${accentCol}" stroke-opacity="0.3"/>
  <text x="162" y="85" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="800" fill="${badgeColor}" letter-spacing="1">${esc(badgeText)}</text>

  <text x="${width - 68}" y="86" text-anchor="end" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#a8a29e">ENTRI #${String(entryNumber).padStart(3, '0')}</text>

  <!-- Term title & phonetic pill -->
  <text x="68" y="156" font-family="${FONT_FAMILY}" font-size="44" font-weight="800" fill="#0f172a">${esc(entry.term)}</text>
  <text x="68" y="190" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="${accentCol}">${esc(syllabifyTerm(entry.term))}   •   k. ${esc(entry.category === 'legenda' ? 'legenda circle' : entry.category === 'kutipan' ? 'kutipan ikonik' : 'bahasa circle')}</text>

  <line x1="68" y1="214" x2="${width - 68}" y2="214" stroke="#d6ccb8" stroke-width="1.5"/>

  <!-- Definition label + body -->
  <text x="68" y="238" font-family="${FONT_FAMILY}" font-size="12" font-weight="800" fill="#78716c" letter-spacing="1.2">1. ARTI / KISAH</text>
  ${defSvg}

  <!-- Optional Quote Evidence -->
  ${quoteSvg}

  <!-- Archival Footer -->
  <line x1="68" y1="${footerY - 18}" x2="${width - 68}" y2="${footerY - 18}" stroke="#d6ccb8" stroke-width="1.2"/>
  <text x="68" y="${footerY + 8}" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#57534e">✍️ Dicatat oleh ${esc(entry.addedByName || 'Member')} • ${esc(formatDateId(entry.createdAt))}</text>
  <text x="${width - 68}" y="${footerY + 8}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="${accentCol}">NEARA LORE • ${year} ✨</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  name: 'lore',
  description: 'Kamus bahasa circle & arsip lore/inside joke grup lengkap dengan bukti chat dan kartu definisi ala KBBI.',
  command: ['kamus', 'lore'],
  alias: ['arsip', 'kbbi'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    kamus: '`.kamus <istilah>`, `.kamus tambah <istilah> | <arti> [| <contoh>]`, `.kamus acak`, `.kamus list`, `.kamus hapus <istilah>`.',
    lore: '`.lore tambah <judul> | <kisah singkat>` (sambil reply chat untuk bukti!), `.lore <judul>`, `.lore acak`, `.lore list`.',
  },
  renderLoreCardPng,
  async execute(ctx) {
    const {
      command,
      args,
      text,
      prefix,
      chatId,
      groupName,
      senderNumber,
      senderName,
      isAdmin,
      isOwner,
      rawMessage,
    } = ctx;

    const isLoreCmd = String(command || '').toLowerCase() === 'lore' || String(command || '').toLowerCase() === 'arsip';
    const sub = String(args[0] || '').toLowerCase();
    const list = Array.isArray(db.read('lore')) ? db.read('lore') : [];
    const groupEntries = list.filter((e) => e.chatId === chatId);

    // 1. Show guide if empty
    if (!text) {
      return section(isLoreCmd ? '🏆 ARSIP LORE GRUP' : '📖 KAMUS CIRCLE NEARA', [
        `Tersimpan *${groupEntries.length} istilah & lore* di obrolan ini.`,
        '',
        '*Perintah:*',
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} <istilah>\` — Buka kartu definisi ala KBBI`,
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} tambah <istilah> | <arti/kisah>\` — Simpan baru _(reply chat untuk bukti otomatis!)_`,
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} acak\` — Munculkan 1 lore/istilah random`,
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} list\` — Daftar semua entri`,
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} cari <kata>\` — Cari istilah atau isi`,
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} edit <istilah> | <arti baru>\``,
        `• \`${prefix}${isLoreCmd ? 'lore' : 'kamus'} hapus <istilah>\``,
      ].join('\n'));
    }

    // 2. List entries (paginated)
    if (sub === 'list' || sub === 'daftar') {
      if (groupEntries.length === 0) {
        return section('📖 KAMUS CIRCLE', `Belum ada entri tersimpan. Tambah yang pertama:\n\`${prefix}kamus tambah wacana | Janji nongkrong yang tak pernah jadi.\``);
      }
      const page = Math.max(1, parseInt(args[1], 10) || 1);
      const perPage = 15;
      const totalPages = Math.max(1, Math.ceil(groupEntries.length / perPage));
      const safePage = Math.min(page, totalPages);
      const slice = groupEntries.slice((safePage - 1) * perPage, safePage * perPage);
      const lines = slice.map((e, i) => {
        const icon = e.category === 'legenda' ? '🏆' : e.category === 'kutipan' ? '💬' : '📖';
        return `${(safePage - 1) * perPage + i + 1}. ${icon} *${e.term}* — _${e.definition.slice(0, 42)}${e.definition.length > 42 ? '…' : ''}_`;
      });
      return section(`📖 KAMUS CIRCLE (${groupEntries.length} entri • Hal ${safePage}/${totalPages})`, [
        ...lines,
        '',
        totalPages > 1 ? `Halaman lain: \`${prefix}kamus list ${safePage < totalPages ? safePage + 1 : 1}\`` : `Buka kartu: \`${prefix}kamus <istilah>\``,
      ].join('\n'));
    }

    // 3. Random entry
    if (sub === 'acak' || sub === 'random') {
      if (groupEntries.length === 0) {
        return `Belum ada entri di kamus circle ini. Tambah dulu pakai \`${prefix}kamus tambah <istilah> | <arti>\`.`;
      }
      const idx = Math.floor(Math.random() * groupEntries.length);
      const picked = groupEntries[idx];
      const png = await renderLoreCardPng(picked, idx + 1);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `🎲 *${picked.term}* — ${picked.definition}`,
        },
      };
    }

    // 4. Add entry
    if (sub === 'tambah' || sub === 'add' || sub === 'simpan' || sub === 'catat') {
      const rest = text.slice(args[0].length).trim();
      const parts = rest.split('|').map((s) => s.trim());
      const term = (parts[0] || '').slice(0, 42);
      const definition = (parts[1] || '').slice(0, 420);
      const extraQuote = (parts[2] || '').slice(0, 220);

      if (!term || !definition) {
        return `Format kurang lengkap. Contoh:\n\`${prefix}${isLoreCmd ? 'lore' : 'kamus'} tambah ${isLoreCmd ? 'Insiden Sandal' : 'mager akut'} | ${isLoreCmd ? 'Waktu Budi pulang naik ojek cuma pakai satu sandal.' : 'Kondisi rebahan ekstrem hingga lupa jadwal makan.'}\`\n\n_Tips: Sambil reply pesan asli biar otomatis masuk sebagai Bukti Chat!_`;
      }

      const existing = groupEntries.find((e) => e.term.toLowerCase() === term.toLowerCase());
      if (existing) {
        return `Istilah *${existing.term}* sudah ada di kamus! Gunakan \`${prefix}kamus edit ${existing.term} | <arti baru>\` jika ingin memperbarui.`;
      }

      const quoted = getQuotedEvidence(rawMessage);
      const quoteText = extraQuote || quoted?.text || '';
      const quoteAuthor = extraQuote
        ? (senderName || 'Circle')
        : quoted?.sender
        ? (quoted.sender.length > 6 ? `Member ${quoted.sender.slice(-4)}` : quoted.sender)
        : '';

      const category = isLoreCmd ? 'legenda' : quoted ? 'kutipan' : 'slang';
      const entry = {
        id: generateId('LORE').slice(0, 10).toUpperCase(),
        chatId,
        groupName: groupName || 'Chat Pribadi',
        term,
        definition,
        category,
        quote: quoteText,
        quoteAuthor: quoteText ? quoteAuthor : '',
        addedBy: normalizePhone(senderNumber),
        addedByName: String(senderName || senderNumber || 'Member').slice(0, 26),
        createdAt: new Date().toISOString(),
      };

      list.push(entry);
      db.write('lore', list);

      const newNum = groupEntries.length + 1;
      const png = await renderLoreCardPng(entry, newNum);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `✅ *Berhasil dicatat ke ${isLoreCmd ? 'Arsip Lore' : 'Kamus Circle'}!*\nEntri #${String(newNum).padStart(3, '0')}: *${entry.term}*`,
        },
      };
    }

    // 5. Edit entry
    if (sub === 'edit' || sub === 'ubah' || sub === 'update') {
      const rest = text.slice(args[0].length).trim();
      const parts = rest.split('|').map((s) => s.trim());
      const term = parts[0] || '';
      const newDef = (parts[1] || '').slice(0, 420);
      if (!term || !newDef) return `Format: \`${prefix}kamus edit <istilah> | <definisi baru>\``;

      const idx = list.findIndex((e) => e.chatId === chatId && e.term.toLowerCase() === term.toLowerCase());
      if (idx === -1) return `Istilah *${term}* tidak ditemukan.`;
      const target = list[idx];
      const canEdit = isOwner || isAdmin || normalizePhone(target.addedBy) === normalizePhone(senderNumber);
      if (!canEdit) return 'Hanya pencatat asli, admin grup, atau owner yang dapat mengubah entri ini.';

      target.definition = newDef;
      if (parts[2]) {
        target.quote = parts[2].slice(0, 220);
        target.quoteAuthor = senderName || target.quoteAuthor;
      }
      target.updatedAt = new Date().toISOString();
      db.write('lore', list);

      const gIdx = list.filter((e) => e.chatId === chatId).findIndex((e) => e.id === target.id);
      const png = await renderLoreCardPng(target, Math.max(1, gIdx + 1));
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `✏️ Entri *${target.term}* berhasil diperbarui.`,
        },
      };
    }

    // 6. Delete entry
    if (sub === 'hapus' || sub === 'del' || sub === 'remove') {
      const term = args.slice(1).join(' ').trim();
      if (!term) return `Sebutkan istilah yang mau dihapus. Contoh: \`${prefix}kamus hapus ${groupEntries[0]?.term || 'istilah'}\``;

      const idx = list.findIndex((e) => e.chatId === chatId && e.term.toLowerCase() === term.toLowerCase());
      if (idx === -1) return `Istilah *${term}* tidak ditemukan di kamus ini.`;
      const target = list[idx];
      const canDelete = isOwner || isAdmin || normalizePhone(target.addedBy) === normalizePhone(senderNumber);
      if (!canDelete) return 'Hanya pencatat asli, admin grup, atau owner yang dapat menghapus entri ini.';

      list.splice(idx, 1);
      db.write('lore', list);
      return section('🗑️ ENTRI DIHAPUS', kvLines([
        ['Istilah', target.term],
        ['Status', 'Berhasil dihapus dari arsip'],
      ]).join('\n'));
    }

    // 7. Search entries
    if (sub === 'cari' || sub === 'search') {
      const q = args.slice(1).join(' ').trim();
      if (!q) return `Contoh: \`${prefix}kamus cari nongkrong\``;
      const matches = findFuzzyMatches(groupEntries, q);
      if (matches.length === 0) return `Tidak ada istilah/lore yang cocok dengan *"${q}"*.`;
      const lines = matches.map((e, i) => `${i + 1}. *${e.term}* — _${e.definition.slice(0, 60)}${e.definition.length > 60 ? '…' : ''}_`);
      return section(`🔎 HASIL PENCARIAN "${q}"`, [
        ...lines,
        '',
        `Buka kartu: \`${prefix}kamus <istilah>\``,
      ].join('\n'));
    }

    // 8. Default lookup term -> render KBBI card!
    const query = text.trim();
    const exactIdx = groupEntries.findIndex((e) => e.term.toLowerCase() === query.toLowerCase());
    if (exactIdx !== -1) {
      const found = groupEntries[exactIdx];
      const png = await renderLoreCardPng(found, exactIdx + 1);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `📖 *${found.term}*${found.quote ? `\n> "${found.quote}"` : ''}`,
        },
      };
    }

    const fuzzy = findFuzzyMatches(groupEntries, query);
    if (fuzzy.length === 1) {
      const found = fuzzy[0];
      const idx = groupEntries.findIndex((e) => e.id === found.id);
      const png = await renderLoreCardPng(found, Math.max(1, idx + 1));
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `📖 *${found.term}* _(hasil terdekat untuk "${query}")_`,
        },
      };
    }

    if (fuzzy.length > 1) {
      const suggestions = fuzzy.map((e) => `• *${e.term}*`).join('\n');
      return section('📖 ISTILAH TIDAK PERSIS DITEMUKAN', `Mungkin maksudmu salah satu dari ini?\n\n${suggestions}`);
    }

    return section('📖 BELUM ADA DI KAMUS', `Istilah *"${query}"* belum tercatat di circle ini.\n\nTambahkan sekarang:\n\`${prefix}kamus tambah ${query} | <artinya>\``);
  },
};
