'use strict';

/**
 * processor.js — Orchestrates validation, platform detection, rate limiting, concurrency,
 * optional Cobalt integration, temp file verification, and automatic cleanup.
 */

const fs = require('fs');
const { fetchJson, fetchBuffer } = require('../../lib/httpSafe');
const { getRuntimeConfig } = require('./config');
const {
  validateUrl,
  verifyPublicDestination,
  validateFileResult,
  sanitizeFileName,
  parseFilenameFromDisposition,
} = require('./validator');
const { detectAdapter, getAdapterByPlatform } = require('./detector');
const cache = require('./utils/cache');
const { createTempFilePath, removeTempFile, sweepStaleTempFiles } = require('./utils/cleanup');

const { ensureJpegBuffer } = require('./utils/contactSheet');

let activeDownloads = 0;
const activeUsers = new Set();
const cooldowns = new Map();

function runWithTimeout(promise, timeoutMs) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Waktu proses habis (${Math.round(timeoutMs / 1000)} detik). Silakan coba lagi.`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function checkDownloadCooldown(senderNumber, role, runtime) {
  if (role?.isOwner) return { allowed: true };
  const now = Date.now();
  const key = String(senderNumber || 'unknown');
  const limitMs = role?.isPremium ? runtime.premiumCooldownMs : runtime.userCooldownMs;
  const lastAt = cooldowns.get(key) || 0;
  const remaining = limitMs - (now - lastAt);
  if (remaining > 0) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(remaining / 1000)),
    };
  }
  cooldowns.set(key, now);
  return { allowed: true };
}

/**
 * Optional Cobalt client (only invoked when COBALT_API_URL is configured by the owner).
 */
async function callOptionalCobalt(targetUrl, { audioOnly = false, videoQuality = '720' } = {}) {
  const runtime = getRuntimeConfig();
  if (!runtime.cobaltUrl) return null;

  const baseParsed = validateUrl(runtime.cobaltUrl);
  await verifyPublicDestination(baseParsed);

  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (runtime.cobaltKey) {
    headers.Authorization = `Api-Key ${runtime.cobaltKey}`;
  }

  const { data } = await fetchJson(`${runtime.cobaltUrl}/`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      url: targetUrl,
      downloadMode: audioOnly ? 'audio' : 'auto',
      audioFormat: 'mp3',
      videoQuality,
      filenameStyle: 'pretty',
    }),
    timeoutMs: Math.min(runtime.timeoutMs, 30_000),
  });

  if (data?.status === 'error') {
    throw new Error(data.error?.code || 'Cobalt gagal memproses tautan.');
  }

  let downloadUrl = null;
  let fileName = data?.filename || null;

  if ((data?.status === 'tunnel' || data?.status === 'redirect') && data?.url) {
    downloadUrl = data.url;
  } else if (data?.status === 'picker' && Array.isArray(data?.picker) && data.picker.length > 0) {
    const photoItems = !audioOnly ? data.picker.filter((p) => p?.type === 'photo' && p?.url) : [];
    if (photoItems.length > 1) {
      const sliced = photoItems.slice(0, 12);
      const downloaded = [];
      for (const item of sliced) {
        try {
          const itemDl = await fetchBuffer(item.url, {
            timeoutMs: Math.min(runtime.timeoutMs, 20_000),
            maxBytes: runtime.maxBytes,
          });
          if (!itemDl.contentType.includes('text/html') && itemDl.buffer.length >= 400) {
            let outBuf = itemDl.buffer;
            let outMime = String(itemDl.contentType || 'image/jpeg').split(';')[0].trim().toLowerCase();
            let ext = outMime.includes('png') ? 'png' : 'jpg';
            if (outMime.includes('webp') || !outMime.startsWith('image/')) {
              try {
                outBuf = await ensureJpegBuffer(itemDl.buffer, { maxWidth: 1600, quality: 90 });
                outMime = 'image/jpeg';
                ext = 'jpg';
              } catch {
                // Keep original
              }
            }
            downloaded.push({ buffer: outBuf, mimeType: outMime, ext });
          }
        } catch {
          // Skip failed item
        }
      }
      if (downloaded.length > 0) {
        const first = downloaded[0];
        return {
          provider: 'Cobalt API',
          type: 'image',
          buffer: first.buffer,
          mimeType: first.mimeType,
          fileName: sanitizeFileName(`cobalt-slide-1.${first.ext}`, first.ext),
          slideCount: downloaded.length,
          totalSlides: photoItems.length,
          extraMedia: downloaded.slice(1).map((slide, idx) => ({
            type: 'image',
            buffer: slide.buffer,
            mimeType: slide.mimeType,
            fileName: sanitizeFileName(`cobalt-slide-${idx + 2}.${slide.ext}`, slide.ext),
            caption: `Slide ${idx + 2}/${downloaded.length}`,
          })),
        };
      }
    }
    downloadUrl = data.picker[0].url || null;
    fileName = fileName || (data.picker[0].type === 'photo' ? 'media.jpg' : 'media.mp4');
  }

  if (!downloadUrl) {
    throw new Error('Cobalt tidak mengembalikan tautan media.');
  }

  const dl = await fetchBuffer(downloadUrl, {
    timeoutMs: runtime.timeoutMs,
    maxBytes: runtime.maxBytes,
  });

  const isAudio = audioOnly || dl.contentType.startsWith('audio/');
  const isImage = dl.contentType.startsWith('image/');
  return {
    provider: 'Cobalt API',
    type: isAudio ? 'audio' : isImage ? 'image' : 'video',
    buffer: dl.buffer,
    mimeType: dl.contentType || (isAudio ? 'audio/mpeg' : isImage ? 'image/jpeg' : 'video/mp4'),
    fileName: sanitizeFileName(
      fileName || parseFilenameFromDisposition(dl.contentDisposition),
      isAudio ? 'mp3' : isImage ? 'jpg' : 'mp4'
    ),
  };
}

/**
 * Process a download request end-to-end with validation, temp storage verification, and cleanup.
 */
async function processDownload({ url, expectedPlatform = null, mode = 'video', senderNumber, role }) {
  const runtime = getRuntimeConfig();

  // Sweep expired temp files lazily
  sweepStaleTempFiles().catch(() => {});

  // Per-user cooldown (owners exempt, premium shorter cooldown)
  const cd = checkDownloadCooldown(senderNumber, role, runtime);
  if (!cd.allowed) {
    throw new Error(`Terlalu banyak permintaan unduhan. Tunggu *${cd.retryAfterSec} detik* lalu coba lagi.`);
  }

  // URL syntax + SSRF + optional platform domain check
  const parsedUrl = validateUrl(url, expectedPlatform);
  const adapter = expectedPlatform ? getAdapterByPlatform(expectedPlatform) : detectAdapter(parsedUrl.toString());
  if (!adapter) {
    throw new Error(`Platform untuk domain "${parsedUrl.hostname}" belum didukung.`);
  }

  // Per-user lock and global concurrency cap
  const userKey = String(senderNumber || 'unknown');
  if (activeUsers.has(userKey)) {
    throw new Error('Permintaan unduhan sebelumnya masih diproses. Mohon tunggu hingga selesai.');
  }
  if (activeDownloads >= runtime.concurrentLimit) {
    throw new Error(
      `Server downloader sedang sibuk (batas ${runtime.concurrentLimit} proses bersamaan). Coba kembali sebentar lagi.`
    );
  }

  activeUsers.add(userKey);
  activeDownloads++;
  let tempFilePath = null;

  try {
    const adapterResult = await runWithTimeout(
      adapter.download(parsedUrl.toString(), {
        mode,
        maxBytes: runtime.maxBytes,
        timeoutMs: runtime.timeoutMs,
        cobaltDownload: runtime.cobaltUrl ? callOptionalCobalt : null,
      }),
      runtime.timeoutMs
    );

    // Check file size and MIME format
    validateFileResult(adapterResult, runtime.maxBytes);

    if (Array.isArray(adapterResult.extraMedia)) {
      adapterResult.extraMedia = adapterResult.extraMedia.filter(
        (item) => item && Buffer.isBuffer(item.buffer) && item.buffer.length > 0 && item.buffer.length <= runtime.maxBytes
      );
    }

    // Stage briefly in whatsapp-bot/temp/ for integrity verification, then clean immediately
    const ext = String(adapterResult.fileName || '').split('.').pop() || 'bin';
    tempFilePath = createTempFilePath(ext);
    await fs.promises.writeFile(tempFilePath, adapterResult.buffer);
    const stat = await fs.promises.stat(tempFilePath);
    if (stat.size <= 0 || stat.size > runtime.maxBytes) {
      throw new Error(`Ukuran file tidak valid (${stat.size} bytes).`);
    }

    // Cache metadata ONLY (never cache binary buffers permanently)
    cache.set(
      `${adapter.platform}:${parsedUrl.toString()}`,
      {
        platform: adapter.platform,
        title: adapterResult.title,
        mimeType: adapterResult.mimeType,
        sizeBytes: stat.size,
        provider: adapterResult.provider,
      },
      runtime.cacheTtlMs
    );

    return {
      ...adapterResult,
      platform: adapter.platform,
      sizeBytes: stat.size,
    };
  } finally {
    activeUsers.delete(userKey);
    activeDownloads = Math.max(0, activeDownloads - 1);
    await removeTempFile(tempFilePath);
  }
}

async function getCachedInfo(url, expectedPlatform = null) {
  const runtime = getRuntimeConfig();
  const parsedUrl = validateUrl(url, expectedPlatform);
  const adapter = expectedPlatform ? getAdapterByPlatform(expectedPlatform) : detectAdapter(parsedUrl.toString());
  if (!adapter) throw new Error('Platform belum didukung.');

  const key = `info:${adapter.platform}:${parsedUrl.toString()}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const info = await runWithTimeout(adapter.getInfo(parsedUrl.toString()), Math.min(runtime.timeoutMs, 20_000));
  cache.set(key, info, runtime.cacheTtlMs);
  return info;
}

module.exports = {
  processDownload,
  getCachedInfo,
  callOptionalCobalt,
  checkDownloadCooldown,
};
