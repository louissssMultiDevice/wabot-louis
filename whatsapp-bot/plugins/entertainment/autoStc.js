'use strict';

/**
 * plugins/entertainment/autoStc.js — Auto-Send Sticker by Keyword
 * Storage: whatsapp-bot/database/stc/ (index.json + *.webp files)
 * Commands:
 *  - .setstc <katakunci> (reply stiker/foto atau kirim foto dengan caption)
 *  - .delstc <katakunci>
 *  - .liststc
 * Auto-triggers when owner/bot sends a message matching a saved keyword (no prefix).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const config = require('../../config');
const { section } = require('../../lib/formatter');
const { writeExifToWebp, DEFAULT_PACKNAME, DEFAULT_AUTHOR } = require('../../lib/exif');

const STC_DIR = path.join(config.paths.database, 'stc');
const INDEX_FILE = path.join(STC_DIR, 'index.json');

function ensureStorage() {
  if (!fs.existsSync(STC_DIR)) {
    fs.mkdirSync(STC_DIR, { recursive: true });
  }
  if (!fs.existsSync(INDEX_FILE)) {
    fs.writeFileSync(INDEX_FILE, JSON.stringify([], null, 2), 'utf8');
  }
}

function normalizeKeyword(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function safeFileName(keyword) {
  const slug = normalizeKeyword(keyword)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'stc';
  const hash = crypto.createHash('md5').update(normalizeKeyword(keyword)).digest('hex').slice(0, 8);
  return `${slug}-${hash}.webp`;
}

function readIndex() {
  ensureStorage();
  try {
    const raw = fs.readFileSync(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeIndex(items) {
  ensureStorage();
  fs.writeFileSync(INDEX_FILE, JSON.stringify(items, null, 2), 'utf8');
}

function getQuotedMessage(rawMessage) {
  return (
    rawMessage?.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
    rawMessage?.message?.imageMessage?.contextInfo?.quotedMessage ||
    rawMessage?.message?.stickerMessage?.contextInfo?.quotedMessage ||
    null
  );
}

function getAttachedStickerOrImage(rawMessage) {
  const root = rawMessage?.message || {};
  const quoted = getQuotedMessage(rawMessage) || {};
  if (root.stickerMessage) return { msg: root.stickerMessage, kind: 'sticker' };
  if (quoted.stickerMessage) return { msg: quoted.stickerMessage, kind: 'sticker' };
  if (root.imageMessage) return { msg: root.imageMessage, kind: 'image' };
  if (quoted.imageMessage) return { msg: quoted.imageMessage, kind: 'image' };
  return null;
}

async function downloadStreamBuffer(msgObj, mediaType) {
  const stream = await downloadContentFromMessage(msgObj, mediaType);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function prepareStickerBuffer(rawBuf, kind, meta = {}) {
  if (kind === 'sticker') {
    // Keep original WebP (preserves animated stickers too!)
    return rawBuf;
  }
  const webp = await sharp(rawBuf)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 90 })
    .toBuffer();
  return writeExifToWebp(webp, {
    packname: meta.packname || DEFAULT_PACKNAME,
    author: meta.author || DEFAULT_AUTHOR,
  });
}

function saveStickerEntry({ keyword, buffer, createdBy }) {
  ensureStorage();
  const norm = normalizeKeyword(keyword);
  const list = readIndex();
  const existingIdx = list.findIndex((x) => normalizeKeyword(x.keyword) === norm);
  const fileName = safeFileName(norm);
  const filePath = path.join(STC_DIR, fileName);

  // If replacing an entry with a different filename, remove the old file
  if (existingIdx >= 0 && list[existingIdx].fileName && list[existingIdx].fileName !== fileName) {
    const oldPath = path.join(STC_DIR, path.basename(list[existingIdx].fileName));
    if (fs.existsSync(oldPath)) {
      try { fs.unlinkSync(oldPath); } catch {}
    }
  }

  fs.writeFileSync(filePath, buffer);
  const entry = {
    keyword: norm,
    fileName,
    size: buffer.length,
    hitCount: existingIdx >= 0 ? Number(list[existingIdx].hitCount || 0) : 0,
    createdBy: String(createdBy || 'owner'),
    updatedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) list[existingIdx] = entry;
  else list.push(entry);

  writeIndex(list);
  return { entry, replaced: existingIdx >= 0 };
}

function deleteStickerEntry(keyword) {
  const norm = normalizeKeyword(keyword);
  const list = readIndex();
  const idx = list.findIndex((x) => normalizeKeyword(x.keyword) === norm);
  if (idx === -1) return null;

  const [removed] = list.splice(idx, 1);
  writeIndex(list);
  if (removed?.fileName) {
    const fp = path.join(STC_DIR, path.basename(removed.fileName));
    if (fs.existsSync(fp)) {
      try { fs.unlinkSync(fp); } catch {}
    }
  }
  return removed;
}

function matchAndGetSticker(text) {
  const norm = normalizeKeyword(text);
  if (!norm) return null;
  const list = readIndex();
  const idx = list.findIndex((x) => normalizeKeyword(x.keyword) === norm);
  if (idx === -1) return null;

  const entry = list[idx];
  const filePath = path.join(STC_DIR, path.basename(String(entry.fileName || '')));
  if (!fs.existsSync(filePath)) return null;

  try {
    const buffer = fs.readFileSync(filePath);
    if (!buffer || buffer.length < 100) return null;
    entry.hitCount = Number(entry.hitCount || 0) + 1;
    entry.lastUsedAt = new Date().toISOString();
    list[idx] = entry;
    writeIndex(list);
    return {
      keyword: entry.keyword,
      fileName: entry.fileName,
      buffer,
    };
  } catch {
    return null;
  }
}

module.exports = {
  name: 'autostc',
  description: 'Auto kirim stiker berdasarkan kata kunci (disimpan di database/stc).',
  command: ['setstc', 'delstc', 'liststc'],
  alias: ['addstc', 'hapusstc', 'stcauto'],
  category: 'Entertainment',
  permission: 'public',
  commandPermissions: {
    setstc: 'owner',
    delstc: 'owner',
  },
  usage: {
    setstc: 'Reply stiker/foto dengan `.setstc <katakunci>`',
    delstc: '`.delstc <katakunci>`',
    liststc: '`.liststc`',
  },
  STC_DIR,
  matchAndGetSticker,
  saveStickerEntry,
  deleteStickerEntry,
  readIndex,
  async execute(ctx) {
    const { command, text, prefix, senderNumber, db, rawMessage } = ctx;

    // 1. .liststc
    if (command === 'liststc') {
      const list = readIndex();
      if (list.length === 0) {
        return section('Auto Sticker (database/stc)', [
          'Belum ada stiker kata kunci tersimpan.',
          '',
          `Balas stiker atau foto dengan \`${prefix}setstc <katakunci>\` untuk menambahkan.`,
        ]);
      }
      const lines = list.map((item, idx) => {
        const kb = (Number(item.size || 0) / 1024).toFixed(1);
        return `${idx + 1}. *${item.keyword}* (${kb} KB · dipakai ${item.hitCount || 0}x)`;
      });
      return section(`Daftar Auto Sticker (${list.length})`, [
        ...lines,
        '',
        '_Otomatis terkirim saat owner/bot mengetik kata kunci persis._',
        `Folder: \`database/stc/\``,
      ]);
    }

    // 2. .delstc <katakunci>
    if (command === 'delstc' || command === 'hapusstc') {
      const kw = normalizeKeyword(text);
      if (!kw) {
        return `Gunakan: \`${prefix}delstc <katakunci>\`\nContoh: \`${prefix}delstc haha\``;
      }
      const removed = deleteStickerEntry(kw);
      if (!removed) {
        return `Kata kunci *"${kw}"* tidak ditemukan di database stiker.`;
      }
      return `Auto sticker untuk kata kunci *"${removed.keyword}"* berhasil dihapus dari \`database/stc/\`.`;
    }

    // 3. .setstc <katakunci>
    const kw = normalizeKeyword(text);
    if (!kw) {
      return section('Set Auto Sticker', [
        `Balas stiker atau foto dengan \`${prefix}setstc <katakunci>\``,
        `Contoh: balas stiker ketawa lalu ketik \`${prefix}setstc haha\``,
        '',
        `• Lihat daftar: \`${prefix}liststc\``,
        `• Hapus: \`${prefix}delstc <katakunci>\``,
      ]);
    }

    const attached = getAttachedStickerOrImage(rawMessage);
    if (!attached) {
      return `Balas *stiker* atau *foto* yang ingin disimpan, lalu ketik \`${prefix}setstc ${kw}\`.`;
    }

    const rawBuf = await downloadStreamBuffer(attached.msg, attached.kind);
    const meta = db?.ensureUser?.(senderNumber)?.stickerMeta || {};
    const webpBuf = await prepareStickerBuffer(rawBuf, attached.kind, meta);
    const { entry, replaced } = saveStickerEntry({
      keyword: kw,
      buffer: webpBuf,
      createdBy: senderNumber,
    });

    return section(replaced ? 'Auto Sticker Diperbarui' : 'Auto Sticker Tersimpan', [
      `Kata kunci: *${entry.keyword}*`,
      `File: \`database/stc/${entry.fileName}\``,
      `Ukuran: ${(entry.size / 1024).toFixed(1)} KB`,
      '',
      `_Ketik *${entry.keyword}* (tanpa prefix) sebagai owner/bot untuk auto kirim stiker ini!_`,
    ]);
  },
};
