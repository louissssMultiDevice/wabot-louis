'use strict';

/**
 * plugins/entertainment/timeCapsule.js — Kapsul Waktu Grup (.kapsul)
 * Seal text messages & optional photos to be automatically unsealed in the future.
 * Storage: db collection "capsules" + optional photo files in database/capsules/.
 */

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../../config');
const db = require('../../database/db');
const { section, kvLines } = require('../../lib/formatter');
const { generateId, normalizePhone, toJid } = require('../../lib/helpers');
const { getAttachedMedia, downloadMediaBuffer } = require('../../lib/mediaInput');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const CAPSULE_MEDIA_DIR = path.join(config.paths.database || path.join(__dirname, '..', '..', 'database'), 'capsules');
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MIN_DURATION_MS = 60 * 1000; // 1 minute
const MAX_DURATION_MS = 5 * 365 * 24 * 60 * 60 * 1000; // 5 years

const MONTH_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

function ensureMediaDir() {
  if (!fs.existsSync(CAPSULE_MEDIA_DIR)) {
    fs.mkdirSync(CAPSULE_MEDIA_DIR, { recursive: true });
  }
}

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapText(text, maxChars = 44, maxLines = 8) {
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
      if (!cur) {
        cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
      } else if ((cur + ' ' + w).length <= maxChars) {
        cur += ' ' + w;
      } else {
        lines.push(cur);
        if (lines.length >= maxLines) break;
        cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length >= maxLines) break;
  }
  return lines.length > 0 ? lines : ['(Pesan kosong)'];
}

function formatDateId(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTH_ID[d.getMonth()]} ${d.getFullYear()} • ${hh}:${mm}`;
}

function formatCountdown(targetIso) {
  const diff = new Date(targetIso).getTime() - Date.now();
  if (diff <= 0) return 'Siap dibuka!';
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 365) {
    const yrs = Math.floor(days / 365);
    const remD = days % 365;
    return remD > 0 ? `${yrs} thn ${remD} hari lagi` : `${yrs} tahun lagi`;
  }
  if (days > 0) {
    const remH = hours % 24;
    return remH > 0 ? `${days} hari ${remH} jam lagi` : `${days} hari lagi`;
  }
  if (hours > 0) {
    const remM = mins % 60;
    return remM > 0 ? `${hours} jam ${remM} mnt lagi` : `${hours} jam lagi`;
  }
  return `${Math.max(1, mins)} menit lagi`;
}

function formatStoredDuration(createdIso, openedIso) {
  const diff = Math.max(0, new Date(openedIso).getTime() - new Date(createdIso).getTime());
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 365) return `${Math.floor(days / 365)} tahun ${days % 365} hari`;
  if (days > 0) return `${days} hari`;
  if (hours > 0) return `${hours} jam`;
  return `${Math.max(1, mins)} menit`;
}

function parseOpenAt(rawSpec) {
  const clean = String(rawSpec || '').trim().toLowerCase();
  if (!clean) return { error: 'Waktu buka kapsul belum diisi.' };
  const now = new Date();

  // Named Indonesian shortcuts
  if (clean === 'besok') {
    const d = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    d.setHours(9, 0, 0, 0);
    return { date: d };
  }
  if (clean === 'lusa') {
    const d = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    d.setHours(9, 0, 0, 0);
    return { date: d };
  }
  if (clean === 'tahunbaru' || clean === 'newyear') {
    const d = new Date(now.getFullYear() + 1, 0, 1, 0, 0, 0, 0);
    return { date: d };
  }

  // Relative durations (supports e.g. 10m, 2jam, 3hari, 1minggu, 1bln, 1thn)
  const relMatch = clean.match(/^(\d+)\s*(m|mnt|menit|min|j|jam|h|hr|hari|d|day|mg|mgg|minggu|w|week|bln|bulan|mo|month|th|thn|tahun|y|year)$/i);
  if (relMatch) {
    const n = parseInt(relMatch[1], 10);
    const unit = relMatch[2].toLowerCase();
    if (!Number.isFinite(n) || n <= 0) return { error: 'Durasi harus berupa angka lebih dari 0.' };
    let ms = 0;
    if (/^(m|mnt|menit|min)$/.test(unit)) ms = n * 60 * 1000;
    else if (/^(j|jam|h|hr)$/.test(unit) && unit === 'j' || unit === 'jam') ms = n * 60 * 60 * 1000;
    else if (/^(h|hr|hari|d|day)$/.test(unit)) ms = n * 24 * 60 * 60 * 1000;
    else if (/^(mg|mgg|minggu|w|week)$/.test(unit)) ms = n * 7 * 24 * 60 * 60 * 1000;
    else if (/^(bln|bulan|mo|month)$/.test(unit)) ms = n * 30 * 24 * 60 * 60 * 1000;
    else if (/^(th|thn|tahun|y|year)$/.test(unit)) ms = n * 365 * 24 * 60 * 60 * 1000;
    if (ms < MIN_DURATION_MS) return { error: 'Durasi minimal 1 menit ke depan.' };
    if (ms > MAX_DURATION_MS) return { error: 'Durasi maksimal 5 tahun ke depan.' };
    return { date: new Date(now.getTime() + ms) };
  }

  // Absolute date: DD/MM/YYYY [HH:MM] or DD-MM-YYYY [HH:MM]
  let m = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    const year = Number(m[3]);
    const hh = m[4] !== undefined ? Number(m[4]) : 9;
    const mm = m[5] !== undefined ? Number(m[5]) : 0;
    const d = new Date(year, month, day, hh, mm, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
      return { error: 'Tanggal tidak valid.' };
    }
    const diff = d.getTime() - now.getTime();
    if (diff < MIN_DURATION_MS) return { error: 'Tanggal buka harus minimal 1 menit di masa depan.' };
    if (diff > MAX_DURATION_MS) return { error: 'Tanggal buka maksimal 5 tahun ke depan.' };
    return { date: d };
  }

  // ISO date: YYYY-MM-DD [HH:MM]
  m = clean.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const hh = m[4] !== undefined ? Number(m[4]) : 9;
    const mm = m[5] !== undefined ? Number(m[5]) : 0;
    const d = new Date(year, month, day, hh, mm, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
      return { error: 'Tanggal tidak valid.' };
    }
    const diff = d.getTime() - now.getTime();
    if (diff < MIN_DURATION_MS) return { error: 'Tanggal buka harus minimal 1 menit di masa depan.' };
    if (diff > MAX_DURATION_MS) return { error: 'Tanggal buka maksimal 5 tahun ke depan.' };
    return { date: d };
  }

  return {
    error: 'Format waktu tidak dikenali. Contoh valid: `30m`, `6jam`, `7hari`, `1minggu`, `1bulan`, `1tahun`, `besok`, `tahunbaru`, atau `31/12/2027 09:00`.',
  };
}

function getQuotedText(rawMessage) {
  const ctx =
    rawMessage?.message?.extendedTextMessage?.contextInfo ||
    rawMessage?.message?.imageMessage?.contextInfo ||
    rawMessage?.message?.videoMessage?.contextInfo ||
    null;
  const qm = ctx?.quotedMessage;
  if (!qm) return '';
  return (
    qm.conversation ||
    qm.extendedTextMessage?.text ||
    qm.imageMessage?.caption ||
    qm.videoMessage?.caption ||
    ''
  ).trim();
}

function safeMediaPath(fileName) {
  if (!fileName) return null;
  const clean = path.basename(String(fileName));
  const full = path.resolve(CAPSULE_MEDIA_DIR, clean);
  if (!full.startsWith(path.resolve(CAPSULE_MEDIA_DIR) + path.sep)) return null;
  return full;
}

async function renderCapsuleSealCard(capsule) {
  const width = 800;
  const height = 520;
  const openLabel = formatDateId(capsule.openAt);
  const countdown = formatCountdown(capsule.openAt);
  const previewHint = capsule.hasMedia ? 'Berisi pesan rahasia + 1 foto tersegel' : 'Berisi pesan rahasia tersegel';
  const groupTitle = String(capsule.groupName || 'Chat Pribadi').slice(0, 34);
  const authorName = String(capsule.creatorName || capsule.creatorNumber || 'Member').slice(0, 26);

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0b1020"/>
      <stop offset="50%" stop-color="#17142e"/>
      <stop offset="100%" stop-color="#0c1824"/>
    </linearGradient>
    <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#f59e0b"/>
      <stop offset="50%" stop-color="#fde68a"/>
      <stop offset="100%" stop-color="#d97706"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="40%" r="45%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <rect width="${width}" height="${height}" fill="url(#glow)"/>
  <circle cx="710" cy="80" r="140" fill="#6366f1" opacity="0.10"/>
  <circle cx="80" cy="460" r="120" fill="#f59e0b" opacity="0.09"/>

  <rect x="34" y="34" width="${width - 68}" height="${height - 68}" rx="28" fill="#12182b" fill-opacity="0.88" stroke="url(#gold)" stroke-width="2.2"/>
  <rect x="50" y="50" width="${width - 100}" height="${height - 100}" rx="20" fill="none" stroke="#fde68a" stroke-opacity="0.20" stroke-dasharray="8 6"/>

  <text x="400" y="106" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#fcd34d" letter-spacing="3">⏳ KAPSUL WAKTU NEARA</text>
  <text x="400" y="148" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#f8fafc">🔒 Tersegel untuk Masa Depan</text>
  <text x="400" y="182" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="#94a3b8">${esc(groupTitle)}</text>

  <!-- Wax seal emblem -->
  <circle cx="400" cy="252" r="44" fill="#92400e" stroke="#fde68a" stroke-width="3"/>
  <circle cx="400" cy="252" r="35" fill="#b45309"/>
  <text x="400" y="264" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#fef3c7">💌</text>

  <!-- Info cards -->
  <rect x="78" y="324" width="310" height="86" rx="16" fill="#1e243d" stroke="#334155" stroke-width="1"/>
  <text x="102" y="356" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#fcd34d">📅 DIBUKA OTOMATIS</text>
  <text x="102" y="388" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" fill="#f8fafc">${esc(openLabel)}</text>

  <rect x="412" y="324" width="310" height="86" rx="16" fill="#1e243d" stroke="#334155" stroke-width="1"/>
  <text x="436" y="356" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#a78bfa">✨ DISEGEL OLEH</text>
  <text x="436" y="388" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" fill="#f8fafc">${esc(authorName)}</text>

  <text x="400" y="438" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#fbbf24">${esc(countdown)}  •  ${esc(previewHint)}</text>
  <text x="400" y="460" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="600" fill="#64748b">ID: ${esc(capsule.id)}  •  Jangan lupa momen ini sampai waktunya tiba</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function renderCapsuleOpenCard(capsule) {
  const width = 800;
  const msgLines = wrapText(capsule.message, 46, 9);
  const lineHeight = 32;
  const boxHeight = Math.max(120, msgLines.length * lineHeight + 56);
  const height = 340 + boxHeight + 110;
  const durationLabel = formatStoredDuration(capsule.createdAt, capsule.openedAt || new Date().toISOString());
  const sealedDate = formatDateId(capsule.createdAt);
  const authorName = String(capsule.creatorName || capsule.creatorNumber || 'Member').slice(0, 28);
  const groupTitle = String(capsule.groupName || 'Chat Pribadi').slice(0, 34);

  const linesSvg = msgLines
    .map((line, idx) => {
      const y = 266 + idx * lineHeight;
      return `<text x="96" y="${y}" font-family="${FONT_FAMILY}" font-size="22" font-weight="500" fill="#1e293b">${esc(line)}</text>`;
    })
    .join('\n');

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgOpen" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fff8eb"/>
      <stop offset="55%" stop-color="#fef3c7"/>
      <stop offset="100%" stop-color="#fde68a"/>
    </linearGradient>
    <linearGradient id="accentOpen" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d97706"/>
      <stop offset="100%" stop-color="#ea580c"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bgOpen)"/>
  <circle cx="720" cy="60" r="140" fill="#f59e0b" opacity="0.16"/>
  <circle cx="80" cy="${height - 40}" r="130" fill="#ea580c" opacity="0.10"/>

  <rect x="34" y="34" width="${width - 68}" height="${height - 68}" rx="28" fill="#ffffff" fill-opacity="0.92" stroke="#f59e0b" stroke-width="2.5"/>
  <rect x="34" y="34" width="${width - 68}" height="10" rx="5" fill="url(#accentOpen)"/>

  <text x="400" y="96" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#b45309" letter-spacing="3">🔓 SEGEL KAPSUL WAKTU TERBUKA 🎉</text>
  <text x="400" y="142" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#1c1917">Pesan dari Masa Lalu</text>
  <text x="400" y="176" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="17" font-weight="600" fill="#78716c">${esc(groupTitle)}  •  Tersimpan selama ${esc(durationLabel)}</text>

  <!-- Message card -->
  <rect x="68" y="212" width="${width - 136}" height="${boxHeight}" rx="20" fill="#fffbeb" stroke="#fcd34d" stroke-width="1.5"/>
  <rect x="68" y="212" width="8" height="${boxHeight}" rx="4" fill="#d97706"/>
  ${linesSvg}

  <!-- Metadata footer -->
  <text x="72" y="${212 + boxHeight + 48}" font-family="${FONT_FAMILY}" font-size="17" font-weight="700" fill="#44403c">💌 Ditulis oleh: ${esc(authorName)}</text>
  <text x="72" y="${212 + boxHeight + 76}" font-family="${FONT_FAMILY}" font-size="15" font-weight="500" fill="#78716c">Disegel pada ${esc(sealedDate)}  •  ID: ${esc(capsule.id)}</text>
  <text x="${width - 72}" y="${212 + boxHeight + 62}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#b45309">NEARA CAPSULE ✨</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function checkDueCapsules(sock) {
  if (!sock || typeof sock.sendMessage !== 'function') return 0;
  const now = Date.now();
  const list = Array.isArray(db.read('capsules')) ? db.read('capsules') : [];
  let modified = false;
  let openedCount = 0;

  for (const cap of list) {
    if (cap.status !== 'sealed') continue;
    const targetMs = new Date(cap.openAt).getTime();
    if (!Number.isFinite(targetMs) || targetMs > now) continue;

    cap.status = 'opened';
    cap.openedAt = new Date().toISOString();
    modified = true;

    try {
      const cardPng = await renderCapsuleOpenCard(cap);
      const authorTag = cap.creatorNumber ? `@${normalizePhone(cap.creatorNumber)}` : cap.creatorName || 'Member';
      const mentions = cap.creatorNumber ? [toJid(cap.creatorNumber)] : [];
      const caption = [
        '🔓 *KAPSUL WAKTU TERBUKA!*',
        '',
        `Halo ${cap.isGroup ? 'semua' : authorTag}! Pesan yang disegel *${authorTag}* pada *${formatDateId(cap.createdAt)}* akhirnya terbuka hari ini.`,
        '',
        `> ${String(cap.message || '').replace(/\n/g, '\n> ')}`,
        '',
        `_Tersimpan selama ${formatStoredDuration(cap.createdAt, cap.openedAt)} • ID: ${cap.id}_`,
      ].join('\n');

      await sock.sendMessage(cap.chatId, {
        image: cardPng,
        caption,
        ...(mentions.length > 0 ? { mentions } : {}),
      });

      if (cap.mediaFile) {
        const mediaPath = safeMediaPath(cap.mediaFile);
        if (mediaPath && fs.existsSync(mediaPath)) {
          const mediaBuf = fs.readFileSync(mediaPath);
          await sock.sendMessage(cap.chatId, {
            image: mediaBuf,
            caption: `📸 Lampiran foto dari kapsul *${cap.id}* (${authorTag})`,
            ...(mentions.length > 0 ? { mentions } : {}),
          });
        }
      }
      openedCount++;
    } catch {
      // Mark opened only after attempt; keep non-fatal so other capsules still process
    }
  }

  if (modified) {
    db.write('capsules', list);
  }
  return openedCount;
}

module.exports = {
  name: 'timecapsule',
  description: 'Kapsul waktu grup: kunci pesan atau foto untuk dibuka otomatis di masa depan.',
  command: ['kapsul'],
  alias: ['timecapsule', 'kw'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    kapsul: '`.kapsul <durasi/tanggal> | <pesan>` atau `.kapsul list` / `.kapsul cek <id>` / `.kapsul batal <id>` / `.kapsul arsip`.',
  },
  renderCapsuleSealCard,
  renderCapsuleOpenCard,
  checkDueCapsules,
  parseOpenAt,
  async execute(ctx) {
    const {
      args,
      text,
      prefix,
      chatId,
      isGroup,
      groupName,
      senderNumber,
      senderName,
      isAdmin,
      isOwner,
      rawMessage,
    } = ctx;

    const sub = String(args[0] || '').toLowerCase();
    const list = Array.isArray(db.read('capsules')) ? db.read('capsules') : [];

    // 1. List active capsules (default when no args or `list`)
    if (!text || sub === 'list' || sub === 'daftar') {
      const active = list
        .filter((c) => c.chatId === chatId && c.status === 'sealed')
        .sort((a, b) => new Date(a.openAt).getTime() - new Date(b.openAt).getTime());

      if (active.length === 0) {
        return section('⏳ KAPSUL WAKTU GRUP', [
          'Belum ada kapsul waktu yang tersegel di obrolan ini.',
          '',
          '*Cara membuat:*',
          `• \`${prefix}kapsul 7hari | Semoga kita masih solid terus!\``,
          `• \`${prefix}kapsul 31/12/2027 | Target tahun depan!\``,
          `• \`${prefix}kapsul tahunbaru\` _(sambil reply pesan/foto)_`,
          '',
          `Cek arsip lama: \`${prefix}kapsul arsip\``,
        ].join('\n'));
      }

      const lines = active.map((c, idx) =>
        `${idx + 1}. *${c.id}* — dibuka *${formatDateId(c.openAt)}* (${formatCountdown(c.openAt)})\n   Oleh: ${c.creatorName}${c.hasMedia ? ' • 📷 Ada foto' : ''}`
      );
      return section(`⏳ KAPSUL TERSEGEL (${active.length})`, [
        ...lines,
        '',
        `Cek kartu: \`${prefix}kapsul cek <id>\``,
        `Batalkan: \`${prefix}kapsul batal <id>\``,
      ].join('\n'));
    }

    // 2. Archive of opened capsules
    if (sub === 'arsip' || sub === 'history' || sub === 'riwayat') {
      const opened = list
        .filter((c) => c.chatId === chatId && c.status === 'opened')
        .sort((a, b) => new Date(b.openedAt || b.openAt).getTime() - new Date(a.openedAt || a.openAt).getTime())
        .slice(0, 10);

      if (opened.length === 0) {
        return section('📜 ARSIP KAPSUL WAKTU', 'Belum ada kapsul waktu yang pernah terbuka di obrolan ini.');
      }

      const lines = opened.map((c, i) => {
        const snippet = String(c.message || '').replace(/\s+/g, ' ').slice(0, 48);
        return `${i + 1}. *${c.id}* (${formatDateId(c.openedAt || c.openAt)})\n   "${snippet}${c.message.length > 48 ? '…' : ''}" — _${c.creatorName}_`;
      });
      return section(`📜 ARSIP KAPSUL (${opened.length})`, lines.join('\n'));
    }

    // 3. View seal card of a specific capsule
    if (sub === 'cek' || sub === 'lihat' || sub === 'info') {
      const targetId = String(args[1] || '').trim().toUpperCase();
      if (!targetId) return `Sebutkan ID kapsul. Contoh: \`${prefix}kapsul cek CAP-XXXX\``;
      const cap = list.find((c) => c.chatId === chatId && c.id.toUpperCase() === targetId);
      if (!cap) return `Kapsul dengan ID *${targetId}* tidak ditemukan di obrolan ini.`;

      if (cap.status === 'opened') {
        const openCard = await renderCapsuleOpenCard(cap);
        return {
          media: {
            type: 'image',
            buffer: openCard,
            mimeType: 'image/png',
            caption: `🔓 Kapsul *${cap.id}* sudah terbuka pada ${formatDateId(cap.openedAt || cap.openAt)}.`,
          },
        };
      }

      const sealCard = await renderCapsuleSealCard(cap);
      return {
        media: {
          type: 'image',
          buffer: sealCard,
          mimeType: 'image/png',
          caption: `⏳ Kapsul *${cap.id}* masih tersegel! Dibuka *${formatCountdown(cap.openAt)}*.`,
        },
      };
    }

    // 4. Cancel / delete capsule
    if (sub === 'batal' || sub === 'hapus' || sub === 'del') {
      const targetId = String(args[1] || '').trim().toUpperCase();
      if (!targetId) return `Sebutkan ID kapsul. Contoh: \`${prefix}kapsul batal CAP-XXXX\``;
      const idx = list.findIndex((c) => c.chatId === chatId && c.id.toUpperCase() === targetId);
      if (idx === -1) return `Kapsul *${targetId}* tidak ditemukan di obrolan ini.`;
      const target = list[idx];
      const canDelete = isOwner || isAdmin || normalizePhone(target.creatorNumber) === normalizePhone(senderNumber);
      if (!canDelete) {
        return 'Hanya pembuat kapsul, admin grup, atau owner yang dapat membatalkan kapsul ini.';
      }
      if (target.mediaFile) {
        const mediaPath = safeMediaPath(target.mediaFile);
        if (mediaPath && fs.existsSync(mediaPath)) {
          try { fs.unlinkSync(mediaPath); } catch {}
        }
      }
      list.splice(idx, 1);
      db.write('capsules', list);
      return section('🗑️ KAPSUL DIBATALKAN', kvLines([
        ['ID', target.id],
        ['Status', 'Dihapus & segel dibuka'],
      ]).join('\n'));
    }

    // 5. Create new sealed capsule
    const pipeIdx = text.indexOf('|');
    let timeSpec = '';
    let message = '';
    if (pipeIdx !== -1) {
      timeSpec = text.slice(0, pipeIdx).trim();
      message = text.slice(pipeIdx + 1).trim();
    } else {
      timeSpec = String(args[0] || '').trim();
      message = args.slice(1).join(' ').trim();
    }

    const quotedText = getQuotedText(rawMessage);
    if (!message && quotedText) {
      message = quotedText;
    }

    const parsedDate = parseOpenAt(timeSpec);
    if (parsedDate.error) {
      return section('⏳ KAPSUL WAKTU GRUP', `${parsedDate.error}\n\nContoh: \`${prefix}kapsul 30hari | Semoga tahun depan makin sukses!\``);
    }

    const attachedImage = getAttachedMedia(rawMessage, ['image']);
    if (!message && !attachedImage) {
      return `Tulis pesan untuk disegel atau balas pesan/foto. Contoh:\n\`${prefix}kapsul 7hari | Jangan lupa traktiran habis gajian!\``;
    }

    const capId = generateId('CAP').slice(0, 10).toUpperCase();
    let mediaFile = null;
    if (attachedImage) {
      try {
        const buf = await downloadMediaBuffer(attachedImage, MAX_PHOTO_BYTES);
        if (buf && buf.length > 0) {
          ensureMediaDir();
          const outName = `${capId}.jpg`;
          const outPath = safeMediaPath(outName);
          if (outPath) {
            const jpgBuf = await sharp(buf).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
            fs.writeFileSync(outPath, jpgBuf);
            mediaFile = outName;
          }
        }
      } catch {
        // Non-fatal: save text capsule if photo download fails
      }
    }

    const capsule = {
      id: capId,
      chatId,
      isGroup: Boolean(isGroup),
      groupName: isGroup ? (groupName || 'Grup WhatsApp') : 'Chat Pribadi',
      creatorNumber: normalizePhone(senderNumber),
      creatorName: String(senderName || senderNumber || 'Member').slice(0, 32),
      message: (message || '📸 Foto kenangan tersegel').slice(0, 1200),
      hasMedia: Boolean(mediaFile),
      mediaFile,
      status: 'sealed',
      createdAt: new Date().toISOString(),
      openAt: parsedDate.date.toISOString(),
      openedAt: null,
    };

    list.push(capsule);
    db.write('capsules', list);

    const cardPng = await renderCapsuleSealCard(capsule);
    return {
      media: {
        type: 'image',
        buffer: cardPng,
        mimeType: 'image/png',
        caption: [
          '🔒 *Kapsul Waktu Berhasil Disegel!*',
          ...kvLines([
            ['ID', capsule.id],
            ['Dibuka', `${formatDateId(capsule.openAt)} (${formatCountdown(capsule.openAt)})`],
            ['Lampiran', capsule.hasMedia ? 'Teks + 1 Foto' : 'Teks Rahasia'],
          ]),
          '',
          '_Neara akan membuka segelnya secara otomatis tepat pada waktunya._',
        ].join('\n'),
      },
    };
  },
};
