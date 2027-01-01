'use strict';

/**
 * adapters/facebook.js — Facebook public video adapter
 * Primary: Siputzx /api/d/socialdl | Fallback 1: Siputzx /api/d/facebook
 * Fallback 2: Siputzx /api/d/savefrom | Fallback 3: Direct HTML | Optional: COBALT_API_URL
 */

const { fetchJson, fetchText, fetchBuffer } = require('../../../lib/httpSafe');
const { validateUrl, sanitizeFileName, decodeHtmlEntities, extractMetaTag } = require('../validator');

function canHandle(url) {
  try {
    validateUrl(url, 'facebook');
    return true;
  } catch {
    return false;
  }
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'facebook');
  const { text: html } = await fetchText(parsed.toString(), {
    timeoutMs: 18_000,
    headers: { 'Accept-Language': 'en-US,en;q=0.9' },
  });
  const hdMatch = html.match(/"hd_src":"(https:[^"]+)"/) || html.match(/"browser_native_hd_url":"(https:[^"]+)"/);
  const sdMatch = html.match(/"sd_src":"(https:[^"]+)"/) || html.match(/"browser_native_sd_url":"(https:[^"]+)"/);
  const ogVideo = extractMetaTag(html, 'og:video');
  const title = extractMetaTag(html, 'og:title') || 'Facebook Video';
  const rawMediaUrl = decodeHtmlEntities((hdMatch && hdMatch[1]) || (sdMatch && sdMatch[1]) || ogVideo || '');
  return {
    platform: 'facebook',
    title,
    mediaUrl: rawMediaUrl || null,
    url: parsed.toString(),
  };
}

async function tryDownloadVideo(videoUrl, { timeoutMs, maxBytes, provider, title }) {
  if (!videoUrl || typeof videoUrl !== 'string' || !videoUrl.startsWith('http')) return null;
  const dl = await fetchBuffer(videoUrl, { timeoutMs, maxBytes });
  if (dl.contentType.includes('text/html') || dl.buffer.length < 1000) return null;
  return {
    platform: 'facebook',
    provider,
    type: 'video',
    title: String(title || 'Facebook Video').slice(0, 120),
    buffer: dl.buffer,
    mimeType: 'video/mp4',
    fileName: sanitizeFileName(`facebook-${Date.now()}.mp4`, 'mp4'),
  };
}

async function download(url, options = {}) {
  const parsed = validateUrl(url, 'facebook');
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const errors = [];

  // 1. Siputzx /api/d/facebook (verified fast & reliable)
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/facebook?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 22_000) }
    );
    const list = Array.isArray(data?.data?.downloads) ? data.data.downloads : [];
    const pick = list.find((x) => /360|480|sd/i.test(x?.quality || '')) || list[0];
    const result = await tryDownloadVideo(pick?.url, {
      timeoutMs,
      maxBytes,
      provider: 'Siputzx Facebook',
      title: data?.data?.title,
    });
    if (result) return result;
    errors.push('Siputzx FB: tautan video tidak tersedia');
  } catch (err) {
    errors.push(`Siputzx FB: ${err.message}`);
  }

  // 2. Siputzx /api/d/socialdl
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/socialdl?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 22_000) }
    );
    const d = data?.data;
    const videos = Array.isArray(d?.videos) ? d.videos : [];
    const pick = videos.find((v) => /sd/i.test(v?.quality || '')) || videos[0];
    const mediaUrl = pick?.url || videos[0]?.url;
    const result = await tryDownloadVideo(mediaUrl, {
      timeoutMs,
      maxBytes,
      provider: 'SocialDL',
      title: d?.title,
    });
    if (result) return result;
    errors.push('SocialDL: tautan video tidak valid');
  } catch (err) {
    errors.push(`SocialDL: ${err.message}`);
  }

  // 3. Siputzx /api/d/savefrom
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/savefrom?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 22_000) }
    );
    const entry = data?.data?.[0]?.data?.[0];
    const urls = Array.isArray(entry?.url) ? entry.url : [];
    const pick = urls.find((u) => /sd/i.test(u?.subname || '')) || urls[0];
    const result = await tryDownloadVideo(pick?.url, {
      timeoutMs,
      maxBytes,
      provider: 'SaveFrom API',
      title: entry?.meta?.title,
    });
    if (result) return result;
    errors.push('SaveFrom: tautan video tidak tersedia');
  } catch (err) {
    errors.push(`SaveFrom: ${err.message}`);
  }

  // 4. Optional Cobalt
  if (typeof options.cobaltDownload === 'function') {
    try {
      const cobalt = await options.cobaltDownload(parsed.toString(), { audioOnly: false });
      if (cobalt) return { ...cobalt, platform: 'facebook' };
    } catch (err) {
      errors.push(`Cobalt: ${err.message}`);
    }
  }

  // 5. Direct HTML fallback
  try {
    const info = await getInfo(parsed.toString());
    const result = await tryDownloadVideo(info.mediaUrl, {
      timeoutMs,
      maxBytes,
      provider: 'Facebook Public',
      title: info.title,
    });
    if (result) return result;
    errors.push('tautan video publik tidak ditemukan');
  } catch (err) {
    errors.push(err.message);
  }

  throw new Error(`Video Facebook publik tidak dapat diunduh (${errors.join(' | ')}).`);
}

module.exports = {
  platform: 'facebook',
  name: 'Facebook',
  canHandle,
  getInfo,
  download,
};
