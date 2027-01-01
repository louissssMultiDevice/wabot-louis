'use strict';

/**
 * ocr.js — Offline Optical Character Recognition Plugin for Neara Bot
 * Engine: tesseract.js (v7) + sharp image preprocessing (no external API keys required)
 * Supported commands:
 *   .ocr      -> Indonesia + Inggris (ind+eng)
 *   .ocr id   -> Indonesia (ind)
 *   .ocr en   -> Inggris (eng)
 * Supports both images sent with caption and replied/quoted images.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');
const config = require('../config');
const { getAttachedMedia, downloadMediaBuffer } = require('../lib/mediaInput');

const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB
const OCR_TIMEOUT_MS = 45_000; // 45 seconds
const MAX_CONCURRENT_JOBS = 2;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/tiff',
]);

const LANG_CONFIG = {
  both: { code: 'ind+eng', label: 'Indonesia + Inggris' },
  id: { code: 'ind', label: 'Indonesia' },
  en: { code: 'eng', label: 'Inggris' },
};

const TEMP_DIR = path.resolve(config.paths.temp);
const TESSDATA_DIR = path.resolve(config.paths.assets, 'tessdata');

// Cached Tesseract workers keyed by language string so workers are reused across requests
const workerCache = new Map();
const activeUsers = new Set();
let activeJobs = 0;

function ensureDirectories() {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
  if (!fs.existsSync(TESSDATA_DIR)) {
    fs.mkdirSync(TESSDATA_DIR, { recursive: true });
  }
}

function buildSafeTempPath(prefix, ext) {
  ensureDirectories();
  const safeName = `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const fullPath = path.resolve(TEMP_DIR, safeName);
  if (!fullPath.startsWith(TEMP_DIR + path.sep)) {
    throw new Error('Path file sementara tidak valid.');
  }
  return fullPath;
}

async function removeFileQuietly(filePath) {
  if (!filePath) return;
  try {
    if (filePath.startsWith(TEMP_DIR + path.sep) && fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
    }
  } catch {
    // ignore cleanup failures
  }
}

function resolveLanguage(args) {
  const token = String(args[0] || '').trim().toLowerCase();
  if (token === 'id' || token === 'ind' || token === 'indonesia') return LANG_CONFIG.id;
  if (token === 'en' || token === 'eng' || token === 'english' || token === 'inggris') return LANG_CONFIG.en;
  return LANG_CONFIG.both;
}

async function getOrCreateWorker(langCode) {
  ensureDirectories();
  if (workerCache.has(langCode)) {
    return workerCache.get(langCode);
  }
  const workerPromise = createWorker(langCode, 1, {
    cachePath: TESSDATA_DIR,
    errorHandler: () => {},
  }).catch((err) => {
    workerCache.delete(langCode);
    throw err;
  });
  workerCache.set(langCode, workerPromise);
  return workerPromise;
}

async function resetWorker(langCode) {
  const pending = workerCache.get(langCode);
  workerCache.delete(langCode);
  if (!pending) return;
  try {
    const worker = await pending;
    await worker.terminate();
  } catch {
    // ignore termination errors
  }
}

/**
 * Preprocess image with Sharp for cleaner OCR accuracy:
 * - auto-orient using EXIF metadata
 * - upscale small images / cap overly huge images to save RAM on Pterodactyl
 * - grayscale + normalize contrast + gentle sharpen
 */
async function preprocessImage(rawPath, processedPath) {
  const meta = await sharp(rawPath).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;

  let pipeline = sharp(rawPath).rotate().flatten({ background: '#FFFFFF' });

  if (width > 0 && height > 0) {
    if (width < 1000 && height < 1000) {
      const targetWidth = Math.min(1800, Math.max(width * 2, 1000));
      pipeline = pipeline.resize({ width: targetWidth, withoutEnlargement: false });
    } else if (width > 2600 || height > 2600) {
      pipeline = pipeline.resize({
        width: 2400,
        height: 2400,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
  }

  await pipeline
    .grayscale()
    .normalize()
    .sharpen({ sigma: 1.0 })
    .png({ compressionLevel: 6 })
    .toFile(processedPath);
}

function runWithTimeout(promise, timeoutMs) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Proses OCR melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik).`);
      err.code = 'OCR_TIMEOUT';
      reject(err);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function formatOcrResponse(langLabel, text) {
  return [
    '「 NEARA OCR 」',
    'Status: Berhasil',
    `Bahasa: ${langLabel}`,
    'Hasil pembacaan:',
    text,
  ].join('\n');
}

function formatOcrError(reason) {
  return ['「 NEARA OCR 」', 'Status: Gagal', `Keterangan: ${reason}`].join('\n');
}

module.exports = {
  name: 'ocr',
  description: 'Membaca tulisan dari gambar secara offline menggunakan Tesseract.js dan Sharp (Indonesia & Inggris).',
  command: ['ocr'],
  alias: ['readtext', 'imagetotext'],
  category: 'Utilities',
  permission: 'public',
  usage: {
    ocr: 'Kirim atau balas gambar dengan `.ocr` (Indonesia + Inggris), `.ocr id`, atau `.ocr en`.',
  },
  async execute(ctx) {
    const { args, prefix, rawMessage, senderNumber } = ctx;
    const lang = resolveLanguage(args);

    const media = getAttachedMedia(rawMessage, ['image']);
    if (!media) {
      return formatOcrError(
        `Gambar tidak ditemukan. Kirim gambar dengan caption *${prefix}ocr* atau balas gambar menggunakan *${prefix}ocr* (opsional: *${prefix}ocr id* / *${prefix}ocr en*).`
      );
    }

    const mimeBase = String(media.mimeType || '').split(';')[0].trim().toLowerCase();
    if (mimeBase && !ALLOWED_MIME_TYPES.has(mimeBase)) {
      return formatOcrError(
        `Format file "${mimeBase}" tidak didukung. Gunakan gambar JPG, PNG, WebP, GIF, BMP, atau TIFF.`
      );
    }

    if (activeUsers.has(senderNumber)) {
      return formatOcrError('Masih ada gambar kamu yang sedang dibaca. Mohon tunggu hingga proses selesai.');
    }
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      return formatOcrError('Antrean OCR sedang sibuk. Mohon coba kembali beberapa detik lagi.');
    }

    activeUsers.add(senderNumber);
    activeJobs++;

    let rawTempPath = null;
    let processedTempPath = null;

    try {
      const buffer = await downloadMediaBuffer(media, MAX_IMAGE_BYTES);
      if (!buffer || buffer.length === 0) {
        return formatOcrError('Data gambar kosong atau gagal diunduh dari WhatsApp.');
      }
      if (buffer.length > MAX_IMAGE_BYTES) {
        return formatOcrError('Ukuran gambar melebihi batas maksimal 25 MB.');
      }

      rawTempPath = buildSafeTempPath('ocr-raw', 'bin');
      processedTempPath = buildSafeTempPath('ocr-clean', 'png');

      await fs.promises.writeFile(rawTempPath, buffer);
      await preprocessImage(rawTempPath, processedTempPath);

      const recognizeTask = async () => {
        const worker = await getOrCreateWorker(lang.code);
        const result = await worker.recognize(processedTempPath);
        return String(result?.data?.text || '').trim();
      };

      const extractedText = await runWithTimeout(recognizeTask(), OCR_TIMEOUT_MS);
      if (!extractedText) {
        return formatOcrError(
          'Tulisan pada gambar tidak berhasil dikenali. Pastikan gambar terang, fokus, tidak miring berlebihan, dan teks cukup jelas.'
        );
      }

      return formatOcrResponse(lang.label, extractedText);
    } catch (err) {
      if (err?.code === 'OCR_TIMEOUT') {
        await resetWorker(lang.code);
        return formatOcrError(err.message);
      }
      const msg = String(err?.message || 'Terjadi kesalahan saat membaca gambar.');
      if (msg.toLowerCase().includes('unsupported image format') || msg.toLowerCase().includes('input buffer')) {
        return formatOcrError('File gambar tidak valid atau format tidak didukung.');
      }
      return formatOcrError(msg);
    } finally {
      activeUsers.delete(senderNumber);
      activeJobs = Math.max(0, activeJobs - 1);
      await removeFileQuietly(rawTempPath);
      await removeFileQuietly(processedTempPath);
    }
  },
  async extractTextFromImageBuffer(buffer, langKey = 'both') {
    if (!buffer || buffer.length === 0) {
      throw new Error('Data gambar kosong.');
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new Error('Ukuran gambar melebihi batas maksimal 25 MB.');
    }
    const lang = LANG_CONFIG[langKey] || LANG_CONFIG.both;
    const rawTempPath = buildSafeTempPath('ocr-sb-raw', 'bin');
    const processedTempPath = buildSafeTempPath('ocr-sb-clean', 'png');
    try {
      await fs.promises.writeFile(rawTempPath, buffer);
      await preprocessImage(rawTempPath, processedTempPath);
      const recognizeTask = async () => {
        const worker = await getOrCreateWorker(lang.code);
        const result = await worker.recognize(processedTempPath);
        return String(result?.data?.text || '').trim();
      };
      return await runWithTimeout(recognizeTask(), OCR_TIMEOUT_MS);
    } catch (err) {
      if (err?.code === 'OCR_TIMEOUT') {
        await resetWorker(lang.code);
      }
      throw err;
    } finally {
      await removeFileQuietly(rawTempPath);
      await removeFileQuietly(processedTempPath);
    }
  },
};
