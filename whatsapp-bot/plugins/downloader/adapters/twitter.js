'use strict';

/**
 * adapters/twitter.js — Twitter/X public post media adapter
 * Primary: Siputzx /api/d/twitter | Fallback 1: Siputzx /api/d/socialdl
 * Fallback 2: api.vxtwitter.com / api.fxtwitter.com | Optional: COBALT_API_URL
 */

const { fetchJson, fetchBuffer } = require('../../../lib/httpSafe');
const { validateUrl, sanitizeFileName } = require('../validator');

function canHandle(url) {
  try {
    validateUrl(url, 'twitter');
    return true;
  } catch {
    return false;
  }
}

function extractTweetId(parsedUrl) {
  const m = parsedUrl.pathname.match(/\/(?:[^/]+\/)?status\/(\d+)/i);
  if (!m) {
    throw new Error('Format tautan Twitter/X tidak valid. Contoh: https://x.com/user/status/123456789');
  }
  return m[1];
}

async function tryFetchMedia(mediaUrl, { timeoutMs, maxBytes, provider, title, author, tweetId, isVideoHint }) {
  if (!mediaUrl || typeof mediaUrl !== 'string' || !mediaUrl.startsWith('http')) return null;
  const dl = await fetchBuffer(mediaUrl, { timeoutMs, maxBytes });
  if (dl.contentType.includes('text/html') || dl.buffer.length < 1000) return null;
  const isVideo = Boolean(isVideoHint) || dl.contentType.startsWith('video/') || /\.mp4(\?|$)/i.test(mediaUrl);
  return {
    platform: 'twitter',
    provider,
    type: isVideo ? 'video' : 'image',
    title: String(title || 'Post Twitter/X').slice(0, 120),
    author: author || '',
    buffer: dl.buffer,
    mimeType: dl.contentType || (isVideo ? 'video/mp4' : 'image/jpeg'),
    fileName: sanitizeFileName(`twitter-${tweetId}.${isVideo ? 'mp4' : 'jpg'}`),
  };
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'twitter');
  const tweetId = extractTweetId(parsed);

  try {
    const { data } = await fetchJson(`https://api.fxtwitter.com/i/status/${tweetId}`, { timeoutMs: 12_000 });
    const list = data?.tweet?.media?.all || data?.tweet?.media?.videos || data?.tweet?.media?.photos || [];
    if (data?.tweet || list.length > 0) {
      return {
        platform: 'twitter',
        provider: 'fxtwitter',
        title: String(data?.tweet?.text || 'Post Twitter/X').slice(0, 120),
        author: data?.tweet?.author?.screen_name || '',
        mediaUrl: list[0]?.url || null,
        mediaType: list[0]?.type || null,
        tweetId,
        url: parsed.toString(),
      };
    }
  } catch {
    // fallback to vxtwitter
  }

  const { data } = await fetchJson(`https://api.vxtwitter.com/i/status/${tweetId}`, { timeoutMs: 12_000 });
  const list = Array.isArray(data?.media_extended) ? data.media_extended : [];
  return {
    platform: 'twitter',
    provider: 'vxtwitter',
    title: String(data?.text || 'Post Twitter/X').slice(0, 120),
    author: data?.user_screen_name || data?.user_name || '',
    mediaUrl: list[0]?.url || null,
    mediaType: list[0]?.type || null,
    tweetId,
    url: parsed.toString(),
  };
}

async function download(url, options = {}) {
  const parsed = validateUrl(url, 'twitter');
  const tweetId = extractTweetId(parsed);
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const errors = [];

  // 1. fxtwitter / vxtwitter (direct JSON, fastest & most reliable)
  try {
    const info = await getInfo(parsed.toString());
    if (info.mediaUrl) {
      const res = await tryFetchMedia(info.mediaUrl, {
        timeoutMs,
        maxBytes,
        provider: info.provider,
        title: info.title,
        author: info.author,
        tweetId,
        isVideoHint: info.mediaType === 'video' || info.mediaType === 'gif',
      });
      if (res) return res;
    }
    errors.push('postingan tidak berisi media gambar/video');
  } catch (err) {
    errors.push(`fx/vxtwitter: ${err.message}`);
  }

  // 2. Siputzx /api/d/socialdl (pick balanced quality first so large 1080p clips stay under WA cap)
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/socialdl?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 20_000) }
    );
    const d = data?.data;
    const videos = Array.isArray(d?.videos) ? d.videos : [];
    const preferred =
      videos.find((v) => /720|640|480/i.test(v?.quality || '')) || videos[videos.length - 1] || videos[0];
    const targetUrl = preferred?.url || d?.images?.[0]?.url || null;
    const res = await tryFetchMedia(targetUrl, {
      timeoutMs,
      maxBytes,
      provider: 'SocialDL',
      title: d?.title || `Post @${d?.author?.username || 'x'}`,
      author: d?.author?.username || d?.author?.nickname || '',
      tweetId,
      isVideoHint: Boolean(preferred?.url),
    });
    if (res) return res;
    errors.push('SocialDL: tautan media tidak tersedia');
  } catch (err) {
    errors.push(`SocialDL: ${err.message}`);
  }

  // 3. Siputzx /api/d/twitter
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/twitter?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 15_000) }
    );
    const d = data?.data;
    const targetUrl = d?.downloadLink || (typeof d?.video === 'string' ? d.video : d?.video?.url) || d?.media?.[0]?.url || null;
    const res = await tryFetchMedia(targetUrl, {
      timeoutMs,
      maxBytes,
      provider: 'Siputzx Twitter',
      title: d?.videoDescription || d?.videoTitle,
      author: d?.videoTitle,
      tweetId,
      isVideoHint: Boolean(targetUrl && /\.mp4/i.test(targetUrl)),
    });
    if (res) return res;
    errors.push('Siputzx Twitter: tautan media tidak tersedia');
  } catch (err) {
    errors.push(`Siputzx Twitter: ${err.message}`);
  }

  // 4. Optional Cobalt
  if (typeof options.cobaltDownload === 'function') {
    try {
      const cobalt = await options.cobaltDownload(parsed.toString(), { audioOnly: false });
      if (cobalt) return { ...cobalt, platform: 'twitter' };
    } catch (err) {
      errors.push(`Cobalt: ${err.message}`);
    }
  }

  throw new Error(`Media Twitter/X gagal diambil (${errors.join(' | ')}).`);
}

module.exports = {
  platform: 'twitter',
  name: 'Twitter/X',
  canHandle,
  getInfo,
  download,
};
