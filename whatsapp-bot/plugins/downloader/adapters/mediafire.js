'use strict';

/**
 * adapters/mediafire.js — MediaFire public direct download adapter
 * Supports standard downloadButton, aria-label button, data-scrambled-url (base64), and direct download host links.
 */

const { fetchText, fetchBuffer } = require('../../../lib/httpSafe');
const { HOST_ALLOWLISTS } = require('../config');
const {
  validateUrl,
  sanitizeFileName,
  decodeHtmlEntities,
  parseFilenameFromDisposition,
} = require('../validator');

function canHandle(url) {
  try {
    validateUrl(url, 'mediafire');
    return true;
  } catch {
    return false;
  }
}

function extractDirectUrlFromHtml(html) {
  const patterns = [
    /id="downloadButton"[^>]*href="(https?:\/\/[^"]+)"/i,
    /aria-label="Download file"[^>]*href="(https?:\/\/[^"]+)"/i,
    /href="(https?:\/\/download\d+\.mediafire\.com\/[^"]+)"/i,
    /data-scrambled-url="([A-Za-z0-9+/=]+)"/i,
    /"(https?:\/\/download\d+\.mediafire\.com\/[^"]+)"/i,
  ];

  for (let i = 0; i < patterns.length; i++) {
    const m = html.match(patterns[i]);
    if (!m || !m[1]) continue;
    if (i === 3) {
      try {
        const decoded = Buffer.from(m[1], 'base64').toString('utf8').trim();
        if (/^https?:\/\/download\d*\.mediafire\.com\//i.test(decoded)) {
          return decoded;
        }
      } catch {
        continue;
      }
    } else {
      const candidate = decodeHtmlEntities(m[1]).trim();
      if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
        return candidate;
      }
    }
  }
  return null;
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'mediafire');
  const { text: html, finalUrl } = await fetchText(parsed.toString(), {
    timeoutMs: 18_000,
    redirectAllowedHosts: HOST_ALLOWLISTS.mediafire,
  });

  const directUrl = extractDirectUrlFromHtml(html);
  if (!directUrl) {
    throw new Error('Tautan unduhan langsung MediaFire tidak ditemukan. Pastikan file masih aktif dan publik.');
  }

  const titleMatch =
    html.match(/class="filename"[^>]*>([^<]+)</i) ||
    html.match(/<div class="dl-btn-label"[^>]*title="([^"]+)"/i);
  const sizeMatch = html.match(/File size:\s*<span>([^<]+)<\/span>/i);

  return {
    platform: 'mediafire',
    title: titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : 'mediafire-file',
    sizeLabel: sizeMatch ? sizeMatch[1].trim() : null,
    directUrl,
    url: finalUrl,
  };
}

async function download(url, options = {}) {
  const timeoutMs = options.timeoutMs || 35_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const info = await getInfo(url);

  const dl = await fetchBuffer(info.directUrl, {
    timeoutMs,
    maxBytes,
  });

  if (dl.contentType.includes('text/html')) {
    throw new Error('MediaFire mengembalikan halaman web (bukan file langsung). Coba tautan manual di browser.');
  }

  const fileName = sanitizeFileName(
    parseFilenameFromDisposition(dl.contentDisposition) || info.title || 'mediafire-file',
    'bin'
  );

  return {
    platform: 'mediafire',
    provider: 'MediaFire Direct',
    type: 'document',
    title: fileName,
    buffer: dl.buffer,
    mimeType: dl.contentType || 'application/octet-stream',
    fileName,
  };
}

module.exports = {
  platform: 'mediafire',
  name: 'MediaFire',
  canHandle,
  getInfo,
  download,
};
