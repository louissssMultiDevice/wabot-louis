'use strict';

/**
 * utils/contactSheet.js — Builds a universal numbered thumbnail grid (JPEG)
 * so Pinterest & TikTok search results render cleanly on ALL WhatsApp clients
 * without relying on InteractiveMessage.CarouselMessage.
 */

const sharp = require('sharp');
const { injectAppleEmojisInSvg } = require('../../../lib/appleEmoji');
const { fetchBuffer } = require('../../../lib/httpSafe');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(str, maxLen = 20) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Convert an arbitrary image buffer (webp, png, gif, jpg) into a universal JPEG buffer.
 */
async function ensureJpegBuffer(buffer, { maxWidth = 1280, quality = 86 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Buffer gambar kosong.');
  }
  return await sharp(buffer, { failOnError: false })
    .rotate()
    .resize({ width: maxWidth, height: maxWidth, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .jpeg({ quality, mozjpeg: false })
    .toBuffer();
}

/**
 * Download up to items.length thumbnails concurrently and composite them into a
 * clean dark-mode numbered grid image (JPEG).
 */
async function buildSearchContactSheet({ platformLabel, query, items }) {
  if (!Array.isArray(items) || items.length === 0) return null;

  const maxItems = Math.min(items.length, 10);
  const sliced = items.slice(0, maxItems);

  const thumbBuffers = await Promise.all(
    sliced.map(async (item) => {
      if (!item?.imageUrl) return null;
      try {
        const dl = await fetchBuffer(item.imageUrl, {
          timeoutMs: 6_000,
          maxBytes: 4 * 1024 * 1024,
        });
        if (!dl || dl.contentType.includes('text/html') || dl.buffer.length < 400) {
          return null;
        }
        return dl.buffer;
      } catch {
        return null;
      }
    })
  );

  // If zero thumbnails downloaded, let caller fall back to clean text
  const validCount = thumbBuffers.filter(Boolean).length;
  if (validCount === 0) return null;

  const cols = maxItems <= 4 ? 2 : maxItems <= 6 ? 3 : 5;
  const rows = Math.ceil(maxItems / cols);

  const tileW = cols === 5 ? 200 : 260;
  const tileH = cols === 5 ? 220 : 250;
  const imgH = tileH - 42;
  const gap = 14;
  const padX = 20;
  const headerH = 74;
  const footerH = 38;

  const width = padX * 2 + cols * tileW + (cols - 1) * gap;
  const height = headerH + rows * tileH + (rows - 1) * gap + footerH;

  const bgSvg = `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="100%" stop-color="#1e293b"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      <text x="${padX}" y="36" fill="#f8fafc" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700">${escapeXml(platformLabel.toUpperCase())} SEARCH</text>
      <text x="${padX}" y="59" fill="#94a3b8" font-family="DejaVu Sans, Arial, sans-serif" font-size="14">${escapeXml(truncateText(query, 56))} · ${maxItems} pilihan</text>
      <text x="${width - padX}" y="${height - 14}" text-anchor="end" fill="#64748b" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">Ketik angka 1-${maxItems} untuk mengunduh</text>
    </svg>
  `;

  const composites = [];

  for (let i = 0; i < maxItems; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (tileW + gap);
    const y = headerH + row * (tileH + gap);
    const num = i + 1;
    const title = truncateText(sliced[i].title || `Pilihan ${num}`, cols === 5 ? 18 : 24);
    const rawBuf = thumbBuffers[i];

    // Prepare resized tile image (or dark placeholder if this one thumbnail failed)
    let tileImg = null;
    if (rawBuf) {
      try {
        tileImg = await sharp(rawBuf, { failOnError: false })
          .rotate()
          .resize(tileW, imgH, { fit: 'cover', position: 'centre' })
          .flatten({ background: { r: 30, g: 41, b: 59 } })
          .toBuffer();
      } catch {
        tileImg = null;
      }
    }

    const cardBgSvg = `
      <svg width="${tileW}" height="${tileH}" xmlns="http://www.w3.org/2000/svg">
        <rect width="${tileW}" height="${tileH}" rx="12" ry="12" fill="#0b1220" stroke="#334155" stroke-width="1.5"/>
        ${tileImg ? '' : `<text x="${tileW / 2}" y="${imgH / 2 + 5}" text-anchor="middle" fill="#64748b" font-family="DejaVu Sans, Arial, sans-serif" font-size="14">Preview #${num}</text>`}
        <text x="10" y="${imgH + 26}" fill="#e2e8f0" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="600">${escapeXml(title)}</text>
      </svg>
    `;

    composites.push({ input: Buffer.from(cardBgSvg), left: x, top: y });
    if (tileImg) {
      // Mask rounded top corners using simple overlay
      composites.push({ input: tileImg, left: x, top: y });
    }

    const badgeSvg = `
      <svg width="40" height="32" xmlns="http://www.w3.org/2000/svg">
        <rect width="40" height="32" rx="8" ry="8" fill="#10b981" stroke="#0b1220" stroke-width="2"/>
        <text x="20" y="21" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="700">${num}</text>
      </svg>
    `;
    composites.push({ input: Buffer.from(badgeSvg), left: x + 8, top: y + 8 });
  }

  const finalBgSvg = await injectAppleEmojisInSvg(bgSvg);
  return await sharp(Buffer.from(finalBgSvg))
    .composite(composites)
    .jpeg({ quality: 82, mozjpeg: false })
    .toBuffer();
}

module.exports = {
  buildSearchContactSheet,
  ensureJpegBuffer,
};
