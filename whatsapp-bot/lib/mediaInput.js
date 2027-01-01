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

function inspectMessage(msg, key, allowedKinds) {
  if (!msg || typeof msg !== 'object') return null;
  const allow = (kind) => !allowedKinds || allowedKinds.includes(kind);

  if (allow('image') && msg.imageMessage) {
    return {
      kind: 'image',
      mimeType: msg.imageMessage.mimetype || 'image/jpeg',
      fileName: 'image.jpg',
      target: { key, message: { imageMessage: msg.imageMessage } },
      rawBuffer: Buffer.isBuffer(msg.imageMessage._buffer) ? msg.imageMessage._buffer : null,
    };
  }
  if (allow('audio') && msg.audioMessage) {
    return {
      kind: 'audio',
      mimeType: msg.audioMessage.mimetype || 'audio/ogg',
      fileName: 'audio.ogg',
      target: { key, message: { audioMessage: msg.audioMessage } },
      rawBuffer: Buffer.isBuffer(msg.audioMessage._buffer) ? msg.audioMessage._buffer : null,
    };
  }
  if (allow('video') && msg.videoMessage) {
    return {
      kind: 'video',
      mimeType: msg.videoMessage.mimetype || 'video/mp4',
      fileName: 'video.mp4',
      target: { key, message: { videoMessage: msg.videoMessage } },
      rawBuffer: Buffer.isBuffer(msg.videoMessage._buffer) ? msg.videoMessage._buffer : null,
    };
  }
  if (allow('document') && msg.documentMessage) {
    return {
      kind: 'document',
      mimeType: msg.documentMessage.mimetype || 'application/octet-stream',
      fileName: msg.documentMessage.fileName || 'document',
      fileLength: Number(msg.documentMessage.fileLength || 0) || 0,
      target: { key, message: { documentMessage: msg.documentMessage } },
      rawBuffer: Buffer.isBuffer(msg.documentMessage._buffer) ? msg.documentMessage._buffer : null,
    };
  }
  return null;
}

function getAttachedMedia(rawMessage, allowedKinds = ['image', 'audio', 'video', 'document']) {
  const root = unwrapContent(rawMessage);
  if (!root) return null;

  const direct = inspectMessage(root, rawMessage?.key || {}, allowedKinds);
  if (direct) return direct;

  const ctxInfo =
    root.extendedTextMessage?.contextInfo ||
    root.imageMessage?.contextInfo ||
    root.videoMessage?.contextInfo ||
    root.audioMessage?.contextInfo ||
    root.documentMessage?.contextInfo;

  if (ctxInfo?.quotedMessage) {
    const qKey = {
      remoteJid: rawMessage?.key?.remoteJid,
      id: ctxInfo.stanzaId,
      participant: ctxInfo.participant,
    };
    const quoted = unwrapContent(ctxInfo.quotedMessage);
    return inspectMessage(quoted, qKey, allowedKinds);
  }
  return null;
}

async function downloadMediaBuffer(mediaInfo, maxBytes = DEFAULT_MAX_BYTES) {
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
  const buf = await baileys.downloadMediaMessage(
    { ...mediaInfo.target, key: mediaInfo.target.key || {} },
    'buffer',
    {},
    {
      logger: {
        info() {},
        warn() {},
        error() {},
        debug() {},
        trace() {},
        child() {
          return this;
        },
      },
    }
  );
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new Error('Gagal mengunduh media dari WhatsApp.');
  }
  if (buf.length > maxBytes) {
    throw new Error(`Ukuran media melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`);
  }
  return buf;
}

function extractContextInfo(rawMessage) {
  const m = unwrapContent(rawMessage);
  if (!m) return null;
  return (
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    null
  );
}

module.exports = {
  unwrapContent,
  getAttachedMedia,
  downloadMediaBuffer,
  extractContextInfo,
};
