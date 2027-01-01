'use strict';

/**
 * validator.js — URL, domain, SSRF, file size, and MIME validation for Neara Downloader Engine
 */

const {
  parseAndValidateUrl,
  assertPublicHost,
  isPrivateOrLoopbackIp,
  formatBytes,
} = require('../../lib/httpSafe');
const { HOST_ALLOWLISTS, ALLOWED_MEDIA_PREFIXES } = require('./config');

function validateUrl(rawUrl, expectedPlatform = null) {
  const allowedHosts = expectedPlatform ? HOST_ALLOWLISTS[expectedPlatform] || null : null;
  return parseAndValidateUrl(rawUrl, { allowedHosts });
}

async function verifyPublicDestination(parsedUrl) {
  await assertPublicHost(parsedUrl);
}

function validateFileResult(result, maxBytes) {
  if (!result || !Buffer.isBuffer(result.buffer) || result.buffer.length === 0) {
    throw new Error('Hasil unduhan kosong atau tidak valid.');
  }
  if (result.buffer.length > maxBytes) {
    throw new Error(
      `Ukuran file (${formatBytes(result.buffer.length)}) melebihi batas maksimal ${formatBytes(maxBytes)}.`
    );
  }
  const mime = String(result.mimeType || 'application/octet-stream').toLowerCase();
  const allowed = ALLOWED_MEDIA_PREFIXES.some((prefix) => mime.startsWith(prefix));
  if (!allowed) {
    throw new Error(`Format media "${mime}" tidak didukung.`);
  }
  return true;
}

function sanitizeFileName(rawName, fallbackExt = 'bin') {
  const cleaned = String(rawName || 'neara-media')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim()
    .slice(0, 80);
  if (!cleaned) return `neara-media.${fallbackExt}`;
  return cleaned.includes('.') ? cleaned : `${cleaned}.${fallbackExt}`;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x2F;/gi, '/')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\\//g, '/');
}

function extractMetaTag(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i');
  const m = String(html || '').match(re1) || String(html || '').match(re2);
  return m ? decodeHtmlEntities(m[1]) : null;
}

function parseFilenameFromDisposition(disposition) {
  const raw = String(disposition || '');
  const utf8 = raw.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // ignore invalid URI encoding
    }
  }
  const plain = raw.match(/filename=["']?([^"';]+)["']?/i);
  return plain ? plain[1].trim() : null;
}

module.exports = {
  validateUrl,
  verifyPublicDestination,
  validateFileResult,
  sanitizeFileName,
  decodeHtmlEntities,
  extractMetaTag,
  parseFilenameFromDisposition,
  isPrivateOrLoopbackIp,
};
