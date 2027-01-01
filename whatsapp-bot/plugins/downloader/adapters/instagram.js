'use strict';

/**
 * adapters/instagram.js — Instagram public media adapter
 * Primary: Siputzx /api/d/socialdl | Fallback 1: Siputzx /api/d/savefrom
 * Fallback 2: Public OpenGraph metadata | Optional: COBALT_API_URL
 */

const { fetchJson, fetchText, fetchBuffer } = require('../../../lib/httpSafe');
const { validateUrl, sanitizeFileName, extractMetaTag } = require('../validator');

function canHandle(url) {
  try {
    validateUrl(url, 'instagram');
    return true;
  } catch {
    return false;
  }
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'instagram');
  const { text: html } = await fetchText(parsed.toString(), {
    timeoutMs: 15_000,
    headers: { 'Accept-Language': 'en-US,en;q=0.9' },
  });
  const title = extractMetaTag(html, 'og:title');
  const ogVideo = extractMetaTag(html, 'og:video') || extractMetaTag(html, 'og:video:secure_url');
  const ogImage = extractMetaTag(html, 'og:image');
  return {
    platform: 'instagram',
    title: title || 'Instagram Media',
    mediaUrl: ogVideo || ogImage || null,
    isVideo: Boolean(ogVideo),
    url: parsed.toString(),
  };
}

async function download(url, options = {}) {
  const parsed = validateUrl(url, 'instagram');
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const errors = [];

  // 1. Siputzx /api/d/socialdl
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/socialdl?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 22_000) }
    );
    const d = data?.data;
    const videoUrl = d?.videos?.[0]?.url || (typeof d?.videos?.[0] === 'string' ? d.videos[0] : null);
    const imageUrl = d?.images?.[0]?.url || (typeof d?.images?.[0] === 'string' ? d.images[0] : null);
    const targetUrl = videoUrl || imageUrl;
    if (targetUrl && targetUrl.startsWith('http')) {
      const dl = await fetchBuffer(targetUrl, { timeoutMs, maxBytes });
      if (!dl.contentType.includes('text/html') && dl.buffer.length > 1000) {
        const isVideo = Boolean(videoUrl) || dl.contentType.startsWith('video/');
        return {
          platform: 'instagram',
          provider: 'SocialDL',
          type: isVideo ? 'video' : 'image',
          title: String(d?.title || `Postingan @${d?.author?.username || 'instagram'}`).slice(0, 120),
          author: d?.author?.username || d?.author?.nickname || '',
          buffer: dl.buffer,
          mimeType: dl.contentType || (isVideo ? 'video/mp4' : 'image/jpeg'),
          fileName: sanitizeFileName(`instagram-${d?.id || Date.now()}.${isVideo ? 'mp4' : 'jpg'}`),
        };
      }
    }
    errors.push('SocialDL: media tidak ditemukan');
  } catch (err) {
    errors.push(`SocialDL: ${err.message}`);
  }

  // 2. Siputzx /api/d/savefrom
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/savefrom?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 22_000) }
    );
    const entry = data?.data?.[0]?.data?.[0];
    const items = Array.isArray(entry?.url) ? entry.url : [];
    const pick =
      items.find((u) => u?.url && u.ext === 'mp4') ||
      items.find((u) => u?.url && /^https?:\/\//i.test(u.url));
    if (pick?.url) {
      const dl = await fetchBuffer(pick.url, { timeoutMs, maxBytes });
      if (!dl.contentType.includes('text/html') && dl.buffer.length > 1000) {
        const isVideo = pick.ext === 'mp4' || dl.contentType.startsWith('video/');
        return {
          platform: 'instagram',
          provider: 'SaveFrom API',
          type: isVideo ? 'video' : 'image',
          title: String(entry?.meta?.title || 'Instagram Media').slice(0, 120),
          buffer: dl.buffer,
          mimeType: dl.contentType || (isVideo ? 'video/mp4' : 'image/jpeg'),
          fileName: sanitizeFileName(`instagram-${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`),
        };
      }
    }
    errors.push('SaveFrom: tautan media tidak tersedia');
  } catch (err) {
    errors.push(`SaveFrom: ${err.message}`);
  }

  // 3. Optional Cobalt
  if (typeof options.cobaltDownload === 'function') {
    try {
      const cobalt = await options.cobaltDownload(parsed.toString(), { audioOnly: false });
      if (cobalt) return { ...cobalt, platform: 'instagram' };
    } catch (err) {
      errors.push(`Cobalt: ${err.message}`);
    }
  }

  // 4. Direct public OpenGraph fallback
  try {
    const info = await getInfo(parsed.toString());
    if (info.mediaUrl && !info.mediaUrl.includes('static.cdninstagram.com/rsrc.php')) {
      const dl = await fetchBuffer(info.mediaUrl, { timeoutMs, maxBytes });
      const isVideo = info.isVideo || dl.contentType.startsWith('video/');
      return {
        platform: 'instagram',
        provider: 'Instagram Public Meta',
        type: isVideo ? 'video' : 'image',
        title: info.title,
        buffer: dl.buffer,
        mimeType: dl.contentType || (isVideo ? 'video/mp4' : 'image/jpeg'),
        fileName: sanitizeFileName(`instagram-${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`),
      };
    }
    errors.push('halaman memerlukan login/autentikasi atau postingan bersifat privat');
  } catch (err) {
    errors.push(err.message);
  }

  throw new Error(
    `Media Instagram tidak dapat diakses (${errors.join(' | ')}). Pastikan postingan bersifat publik.`
  );
}

module.exports = {
  platform: 'instagram',
  name: 'Instagram',
  canHandle,
  getInfo,
  download,
};
