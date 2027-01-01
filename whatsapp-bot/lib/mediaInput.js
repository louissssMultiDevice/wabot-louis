'use strict';

/**
 * mediaInput.js — Shared helper for unwrapping & downloading attached or quoted WhatsApp media.
 * Works with both real Baileys messages and simulator test payloads containing raw buffers.
 */

const { DEFAULT_MAX_BYTES } = require('./httpSafe');

function unwrapContent(rawMessage) {
  let m = rawMessage?.message || rawMessage;
  for (let i = 0; i < 6 && m && typeof m === 'object'; i++) {
    if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return m && typeof m === 'object' ? m : null;
}

function toThumbnailBuffer(thumb) {
  if (!thumb) return null;
  if (Buffer.isBuffer(thumb)) return thumb.length > 64 ? thumb : null;
  if (thumb instanceof Uint8Array) {
    const b = Buffer.from(thumb);
    return b.length > 64 ? b : null;
  }
  if (typeof thumb === 'string' && thumb.length > 64) {
    try {
      const b = Buffer.from(thumb, 'base64');
      return b.length > 64 ? b : null;
    } catch {
      return null;
    }
  }
  return null;
}

function inspectMessage(msg, key, allowedKinds) {
  if (!msg || typeof msg !== 'object') return null;
  const allow = (kind) => !allowedKinds || allowedKinds.includes(kind);

  if (allow('image') && msg.imageMessage) {
    return {
      kind: 'image',
      baileysType: 'image',
      mimeType: msg.imageMessage.mimetype || 'image/jpeg',
      fileName: 'image.jpg',
      caption: String(msg.imageMessage.caption || '').trim(),
      target: { key, message: { imageMessage: msg.imageMessage } },
      rawMsgObj: msg.imageMessage,
      rawBuffer: Buffer.isBuffer(msg.imageMessage._buffer) ? msg.imageMessage._buffer : null,
      thumbnailBuffer: toThumbnailBuffer(msg.imageMessage.jpegThumbnail),
    };
  }
  if (allow('image') && msg.documentMessage) {
    const docMime = String(msg.documentMessage.mimetype || '').toLowerCase();
    const docName = String(msg.documentMessage.fileName || '').toLowerCase();
    if (docMime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(docName)) {
      return {
        kind: 'image',
        baileysType: 'document',
        mimeType: docMime || 'image/jpeg',
        fileName: msg.documentMessage.fileName || 'image.jpg',
        caption: String(msg.documentMessage.caption || '').trim(),
        fileLength: Number(msg.documentMessage.fileLength || 0) || 0,
        target: { key, message: { documentMessage: msg.documentMessage } },
        rawMsgObj: msg.documentMessage,
        rawBuffer: Buffer.isBuffer(msg.documentMessage._buffer) ? msg.documentMessage._buffer : null,
        thumbnailBuffer: toThumbnailBuffer(msg.documentMessage.jpegThumbnail),
      };
    }
  }
  if (allow('image') && msg.stickerMessage && !msg.stickerMessage.isAnimated) {
    return {
      kind: 'image',
      baileysType: 'sticker',
      mimeType: msg.stickerMessage.mimetype || 'image/webp',
      fileName: 'sticker.webp',
      caption: '',
      target: { key, message: { stickerMessage: msg.stickerMessage } },
      rawMsgObj: msg.stickerMessage,
      rawBuffer: Buffer.isBuffer(msg.stickerMessage._buffer) ? msg.stickerMessage._buffer : null,
      thumbnailBuffer: null,
    };
  }
  if (allow('audio') && msg.audioMessage) {
    return {
      kind: 'audio',
      baileysType: 'audio',
      mimeType: msg.audioMessage.mimetype || 'audio/ogg',
      fileName: 'audio.ogg',
      caption: '',
      target: { key, message: { audioMessage: msg.audioMessage } },
      rawMsgObj: msg.audioMessage,
      rawBuffer: Buffer.isBuffer(msg.audioMessage._buffer) ? msg.audioMessage._buffer : null,
      thumbnailBuffer: null,
    };
  }
  if (allow('video') && msg.videoMessage) {
    return {
      kind: 'video',
      baileysType: 'video',
      mimeType: msg.videoMessage.mimetype || 'video/mp4',
      fileName: 'video.mp4',
      caption: String(msg.videoMessage.caption || '').trim(),
      target: { key, message: { videoMessage: msg.videoMessage } },
      rawMsgObj: msg.videoMessage,
      rawBuffer: Buffer.isBuffer(msg.videoMessage._buffer) ? msg.videoMessage._buffer : null,
      thumbnailBuffer: toThumbnailBuffer(msg.videoMessage.jpegThumbnail),
    };
  }
  if (allow('document') && msg.documentMessage) {
    return {
      kind: 'document',
      baileysType: 'document',
      mimeType: msg.documentMessage.mimetype || 'application/octet-stream',
      fileName: msg.documentMessage.fileName || 'document',
      caption: String(msg.documentMessage.caption || '').trim(),
      fileLength: Number(msg.documentMessage.fileLength || 0) || 0,
      target: { key, message: { documentMessage: msg.documentMessage } },
      rawMsgObj: msg.documentMessage,
      rawBuffer: Buffer.isBuffer(msg.documentMessage._buffer) ? msg.documentMessage._buffer : null,
      thumbnailBuffer: toThumbnailBuffer(msg.documentMessage.jpegThumbnail),
    };
  }
  return null;
}

function extractContextInfo(rawMessage) {
  const m = unwrapContent(rawMessage);
  if (!m) return null;
  const known =
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    m.stickerMessage?.contextInfo ||
    m.buttonsResponseMessage?.contextInfo ||
    m.templateButtonReplyMessage?.contextInfo ||
    null;
  if (known) return known;
  for (const val of Object.values(m)) {
    if (val && typeof val === 'object' && val.contextInfo) {
      return val.contextInfo;
    }
  }
  return null;
}

function getAttachedMedia(rawMessage, allowedKinds = ['image', 'audio', 'video', 'document']) {
  const root = unwrapContent(rawMessage);
  if (!root) return null;

  const direct = inspectMessage(root, rawMessage?.key || {}, allowedKinds);
  if (direct) return direct;

  const ctxInfo = extractContextInfo(rawMessage);
  if (ctxInfo?.quotedMessage) {
    const qKey = {
      remoteJid: ctxInfo.remoteJid || rawMessage?.key?.remoteJid,
      id: ctxInfo.stanzaId,
      participant: ctxInfo.participant,
      fromMe: false,
    };
    const quoted = unwrapContent(ctxInfo.quotedMessage);
    return inspectMessage(quoted, qKey, allowedKinds);
  }
  return null;
}

function getAttachedMediaCaption(rawMessage, allowedKinds = ['image']) {
  const media = getAttachedMedia(rawMessage, allowedKinds);
  if (media?.caption) return media.caption;
  const ctxInfo = extractContextInfo(rawMessage);
  const quoted = ctxInfo?.quotedMessage ? unwrapContent(ctxInfo.quotedMessage) : null;
  if (!quoted) return '';
  return String(
    quoted.imageMessage?.caption ||
      quoted.documentMessage?.caption ||
      quoted.videoMessage?.caption ||
      ''
  ).trim();
}

async function downloadMediaBuffer(mediaInfo, maxBytes = DEFAULT_MAX_BYTES, sock = null) {
  if (!mediaInfo) throw new Error('Media tidak ditemukan.');
  if (mediaInfo.rawBuffer && Buffer.isBuffer(mediaInfo.rawBuffer)) {
    if (mediaInfo.rawBuffer.length > maxBytes) {
      throw new Error(`Ukuran media melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`);
    }
    return mediaInfo.rawBuffer;
  }
  if (mediaInfo.fileLength && mediaInfo.fileLength > maxBytes) {
    throw new Error(`Ukuran media melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`);
  }
  if (!mediaInfo.target || !mediaInfo.target.message) {
    throw new Error('Metadata media tidak lengkap untuk diunduh dari WhatsApp.');
  }

  const baileys = require('@whiskeysockets/baileys');
  const silentLogger = {
    info() {},
    warn() {},
    error() {},
    debug() {},
    trace() {},
    child() {
      return this;
    },
  };

  try {
    const opts = { logger: silentLogger };
    if (sock && typeof sock.updateMediaMessage === 'function') {
      opts.reuploadRequest = sock.updateMediaMessage;
    }
    const buf = await baileys.downloadMediaMessage(
      { ...mediaInfo.target, key: mediaInfo.target.key || {} },
      'buffer',
      {},
      opts
    );
    if (Buffer.isBuffer(buf) && buf.length > 0) {
      if (buf.length > maxBytes) {
        throw new Error(`Ukuran media melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`);
      }
      return buf;
    }
  } catch (err) {
    if (String(err?.message || '').includes('melebihi batas')) throw err;
  }

  if (mediaInfo.rawMsgObj && mediaInfo.baileysType && typeof baileys.downloadContentFromMessage === 'function') {
    try {
      const stream = await baileys.downloadContentFromMessage(mediaInfo.rawMsgObj, mediaInfo.baileysType);
      const chunks = [];
      let total = 0;
      for await (const chunk of stream) {
        total += chunk.length;
        if (total > maxBytes) {
          throw new Error(`Ukuran media melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`);
        }
        chunks.push(chunk);
      }
      const streamBuf = Buffer.concat(chunks);
      if (streamBuf.length > 0) return streamBuf;
    } catch (err) {
      if (String(err?.message || '').includes('melebihi batas')) throw err;
    }
  }

  if (mediaInfo.thumbnailBuffer && Buffer.isBuffer(mediaInfo.thumbnailBuffer)) {
    return mediaInfo.thumbnailBuffer;
  }

  throw new Error('Gagal mengunduh media dari WhatsApp.');
}

module.exports = {
  unwrapContent,
  getAttachedMedia,
  getAttachedMediaCaption,
  downloadMediaBuffer,
  extractContextInfo,
};
