'use strict';

/**
 * adapters/tiktok.js — TikTok public video adapter + keyword search
 * Download: TikWM -> Siputzx /api/d/tiktok -> Siputzx /api/d/socialdl -> Optional Cobalt
 * Search: TikWM challenge/search -> challenge/posts (returns real playable TikTok videos)
 */

const { fetchJson, fetchBuffer } = require('../../../lib/httpSafe');
const { validateUrl, sanitizeFileName } = require('../validator');

function canHandle(url) {
  try {
    validateUrl(url, 'tiktok');
    return true;
  } catch {
    return false;
  }
}

function normalizePlayUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
  if (rawUrl.startsWith('//')) return `https:${rawUrl}`;
  if (rawUrl.startsWith('/')) return `https://www.tikwm.com${rawUrl}`;
  return null;
}

function normalizeTikWmVideo(v) {
  const id = String(v?.video_id || v?.id || '');
  const author = String(v?.author?.unique_id || v?.author?.nickname || '').trim();
  const url =
    author && id
      ? `https://www.tiktok.com/@${author}/video/${id}`
      : id
        ? `https://www.tiktok.com/video/${id}`
        : null;
  return {
    platform: 'tiktok',
    id,
    title: String(v?.title || 'TikTok Video').trim().slice(0, 140),
    author: author || 'tiktok',
    nickname: String(v?.author?.nickname || author || 'TikTok').trim(),
    duration: Number(v?.duration || 0),
    views: Number(v?.play_count || 0),
    likes: Number(v?.digg_count || 0),
    coverUrl: normalizePlayUrl(v?.cover || v?.origin_cover || v?.ai_dynamic_cover),
    playUrl: normalizePlayUrl(v?.play || v?.hdplay || v?.wmplay),
    url,
  };
}

function tiktokItemKeys(item) {
  const keys = [];
  if (item?.id) keys.push(`id:${item.id}`);
  if (item?.url) keys.push(`url:${String(item.url).toLowerCase()}`);
  return keys;
}

function isTikTokSeen(item, seenSet) {
  return tiktokItemKeys(item).some((k) => seenSet.has(k));
}

function markTikTokSeen(item, seenSet) {
  for (const k of tiktokItemKeys(item)) {
    seenSet.add(k);
  }
}

async function discoverChallenges(query) {
  const discovered = [];
  const seenCh = new Set();
  const pushCh = (id, name) => {
    const cid = String(id || '').trim();
    if (!cid || seenCh.has(cid)) return;
    seenCh.add(cid);
    discovered.push({ id: cid, name: String(name || ''), cursor: 0, hasMore: true });
  };

  // Strategy 1: direct challenge/search
  try {
    const { data } = await fetchJson(
      `https://www.tikwm.com/api/challenge/search?keywords=${encodeURIComponent(query)}&count=10`,
      { timeoutMs: 15_000 }
    );
    const list = Array.isArray(data?.data?.challenge_list) ? data.data.challenge_list : [];
    for (const ch of list) pushCh(ch?.id, ch?.cha_name);
  } catch {
    // continue
  }

  // Strategy 2: collapsed hashtag lookup (e.g. "kucing lucu" -> "kucinglucu")
  const tag = query.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (tag && discovered.length < 3) {
    try {
      const info = await fetchJson(
        `https://www.tikwm.com/api/challenge/info?challenge_name=${encodeURIComponent(tag)}`,
        { timeoutMs: 12_000 }
      );
      if (info.data?.data?.id) pushCh(info.data.data.id, info.data.data.title || tag);
    } catch {
      // continue
    }
  }

  // Strategy 3: individual significant keywords
  if (discovered.length < 3) {
    const words = query
      .split(/\s+/)
      .map((w) => w.replace(/[^a-zA-Z0-9_]/g, ''))
      .filter((w) => w.length >= 3);
    for (const word of words.slice(0, 3)) {
      try {
        const { data } = await fetchJson(
          `https://www.tikwm.com/api/challenge/search?keywords=${encodeURIComponent(word)}&count=5`,
          { timeoutMs: 12_000 }
        );
        const list = Array.isArray(data?.data?.challenge_list) ? data.data.challenge_list : [];
        for (const ch of list.slice(0, 3)) pushCh(ch?.id, ch?.cha_name);
      } catch {
        // continue
      }
    }
  }

  return discovered;
}

/**
 * Search public TikTok videos with real cursor pagination & strict deduplication across pages.
 * Returns { items, pool, cursorState, exhausted }.
 */
async function searchMore(query, options = {}) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Kata kunci pencarian TikTok tidak boleh kosong.');
  const maxItems = Math.min(10, Math.max(1, Number(options.limit) || 10));
  const excludeIds = options.excludeKeys instanceof Set ? options.excludeKeys : new Set(options.excludeKeys || []);
  const workingSeen = new Set(excludeIds);
  const items = [];
  const remainingPool = [];

  // 1. Drain any unseen videos from cached pool
  const inputPool = Array.isArray(options.pool) ? options.pool : [];
  for (const candidate of inputPool) {
    if (isTikTokSeen(candidate, workingSeen)) continue;
    markTikTokSeen(candidate, workingSeen);
    if (items.length < maxItems) items.push(candidate);
    else remainingPool.push(candidate);
  }

  // 2. Initialize or clone cursorState
  let cursorState = options.cursorState
    ? {
        challenges: (options.cursorState.challenges || []).map((c) => ({ ...c })),
        challengeIdx: Number(options.cursorState.challengeIdx || 0),
        expanded: Boolean(options.cursorState.expanded),
      }
    : { challenges: [], challengeIdx: 0, expanded: false };

  if (cursorState.challenges.length === 0) {
    cursorState.challenges = await discoverChallenges(q);
  }

  // 3. Page through challenges using TikWM cursor until maxItems unique videos collected
  let fetches = 0;
  while (items.length < maxItems && fetches < 6) {
    if (cursorState.challengeIdx >= cursorState.challenges.length) {
      if (!cursorState.expanded) {
        cursorState.expanded = true;
        const extraCh = await discoverChallenges(`${q} viral`);
        const existingIds = new Set(cursorState.challenges.map((c) => c.id));
        for (const ch of extraCh) {
          if (!existingIds.has(ch.id)) cursorState.challenges.push(ch);
        }
      }
      if (cursorState.challengeIdx >= cursorState.challenges.length) break;
    }

    const ch = cursorState.challenges[cursorState.challengeIdx];
    if (!ch || !ch.hasMore) {
      cursorState.challengeIdx += 1;
      continue;
    }

    fetches += 1;
    try {
      const posts = await fetchJson(
        `https://www.tikwm.com/api/challenge/posts?challenge_id=${encodeURIComponent(ch.id)}&count=20&cursor=${encodeURIComponent(String(ch.cursor || 0))}`,
        { timeoutMs: 15_000 }
      );
      const videos = Array.isArray(posts.data?.data?.videos) ? posts.data.data.videos : [];
      const nextCursor = posts.data?.data?.cursor;
      const hasMore = Boolean(posts.data?.data?.hasMore) && videos.length > 0 && nextCursor !== undefined && String(nextCursor) !== String(ch.cursor);
      ch.cursor = hasMore ? nextCursor : ch.cursor;
      ch.hasMore = hasMore;

      for (const raw of videos) {
        const video = normalizeTikWmVideo(raw);
        if (!video.id || (!video.playUrl && !video.url)) continue;
        if (isTikTokSeen(video, workingSeen)) continue;
        markTikTokSeen(video, workingSeen);
        if (items.length < maxItems) items.push(video);
        else remainingPool.push(video);
      }

      if (!hasMore) {
        cursorState.challengeIdx += 1;
      }
    } catch {
      ch.hasMore = false;
      cursorState.challengeIdx += 1;
    }
  }

  return {
    items,
    pool: remainingPool,
    cursorState,
    exhausted: items.length === 0 && cursorState.challengeIdx >= cursorState.challenges.length,
  };
}

/**
 * Search public TikTok videos by keyword via TikWM hashtag/challenge endpoints.
 */
async function search(query, limit = 10) {
  const res = await searchMore(query, { limit });
  if (res.items.length === 0) {
    throw new Error(`Tidak ditemukan video TikTok untuk pencarian "${String(query || '').trim()}".`);
  }
  return res.items;
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'tiktok');
  try {
    const { data } = await fetchJson(
      `https://www.tiktok.com/oembed?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: 12_000 }
    );
    if (data?.title || data?.author_name) {
      return {
        platform: 'tiktok',
        title: data.title || 'TikTok Video',
        author: data.author_name || '',
        url: parsed.toString(),
      };
    }
  } catch {
    // Fallback to TikWM metadata
  }

  const { data } = await fetchJson(
    `https://www.tikwm.com/api/?url=${encodeURIComponent(parsed.toString())}`,
    { timeoutMs: 15_000 }
  );
  if (data?.code === 0 && data?.data) {
    return {
      platform: 'tiktok',
      title: data.data.title || 'TikTok Video',
      author: data.data.author?.unique_id || data.data.author?.nickname || '',
      duration: data.data.duration ? `${data.data.duration}s` : null,
      url: parsed.toString(),
    };
  }
  throw new Error('Metadata video TikTok publik tidak dapat diakses.');
}

async function download(url, options = {}) {
  const parsed = validateUrl(url, 'tiktok');
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const errors = [];

  // 1. TikWM
  try {
    const { data } = await fetchJson(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 25_000) }
    );
    if (data?.code === 0 && data?.data) {
      const item = data.data;
      const mediaUrl = normalizePlayUrl(item.play || item.wmplay);
      if (mediaUrl) {
        const dl = await fetchBuffer(mediaUrl, { timeoutMs, maxBytes });
        if (!dl.contentType.includes('text/html')) {
          return {
            platform: 'tiktok',
            provider: 'TikWM',
            type: 'video',
            title: item.title || 'TikTok Video',
            author: item.author?.unique_id || item.author?.nickname || '',
            buffer: dl.buffer,
            mimeType: 'video/mp4',
            fileName: sanitizeFileName(`tiktok-${item.id || Date.now()}.mp4`, 'mp4'),
          };
        }
      }
      if (Array.isArray(item.images) && item.images.length > 0) {
        const dl = await fetchBuffer(item.images[0], { timeoutMs, maxBytes });
        return {
          platform: 'tiktok',
          provider: 'TikWM (Foto)',
          type: 'image',
          title: item.title || 'TikTok Slide',
          author: item.author?.unique_id || '',
          buffer: dl.buffer,
          mimeType: dl.contentType || 'image/jpeg',
          fileName: sanitizeFileName(`tiktok-${item.id || Date.now()}.jpg`, 'jpg'),
        };
      }
    }
    errors.push(data?.msg || 'media publik tidak ditemukan');
  } catch (err) {
    errors.push(`TikWM: ${err.message}`);
  }

  // 2. Siputzx /api/d/tiktok (handles both legacy flat strings and new nested { sd, hd, watermark } schema)
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/tiktok?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 20_000) }
    );
    const d = data?.data;
    const pickStr = (...vals) => vals.find((v) => typeof v === 'string' && /^https?:\/\//i.test(v)) || null;
    const videoObj = d?.video && typeof d.video === 'object' ? d.video : null;
    const mediaUrl = pickStr(
      d?.video_nowm,
      typeof d?.video === 'string' ? d.video : null,
      videoObj?.sd?.url,
      videoObj?.sd?.source,
      videoObj?.noWatermark?.url,
      videoObj?.hd?.url,
      videoObj?.hd?.source,
      videoObj?.watermark?.url,
      d?.play,
      Array.isArray(d?.videos) ? d.videos[0]?.url || d.videos[0] : null
    );
    if (mediaUrl) {
      const dl = await fetchBuffer(mediaUrl, { timeoutMs, maxBytes });
      if (!dl.contentType.includes('text/html') && dl.buffer.length > 1000) {
        return {
          platform: 'tiktok',
          provider: 'Siputzx TikTok',
          type: 'video',
          title: String(d?.title || d?.description || 'TikTok Video').slice(0, 120),
          author: String(d?.username || d?.author || '').slice(0, 60),
          buffer: dl.buffer,
          mimeType: 'video/mp4',
          fileName: sanitizeFileName(`tiktok-${d?.id || Date.now()}.mp4`, 'mp4'),
        };
      }
    }
    const imgItem = Array.isArray(d?.images) ? d.images[0] : null;
    const imageUrl = pickStr(typeof imgItem === 'string' ? imgItem : imgItem?.url || imgItem?.source);
    if (imageUrl) {
      const dl = await fetchBuffer(imageUrl, { timeoutMs, maxBytes });
      if (!dl.contentType.includes('text/html') && dl.buffer.length > 1000) {
        return {
          platform: 'tiktok',
          provider: 'Siputzx TikTok (Foto)',
          type: 'image',
          title: String(d?.title || d?.description || 'TikTok Slide').slice(0, 120),
          author: String(d?.username || d?.author || '').slice(0, 60),
          buffer: dl.buffer,
          mimeType: dl.contentType.split(';')[0].trim() || 'image/jpeg',
          fileName: sanitizeFileName(`tiktok-${d?.id || Date.now()}.jpg`, 'jpg'),
        };
      }
    }
    errors.push('Siputzx TikTok: tautan video tidak tersedia');
  } catch (err) {
    errors.push(`Siputzx TikTok: ${err.message}`);
  }

  // 3. Siputzx /api/d/socialdl
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/socialdl?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 20_000) }
    );
    const d = data?.data;
    const videoUrl = d?.videos?.[0]?.url || null;
    const imageUrl = d?.images?.[0]?.url || d?.images?.[0] || null;
    if (videoUrl) {
      const dl = await fetchBuffer(videoUrl, { timeoutMs, maxBytes });
      if (!dl.contentType.includes('text/html') && dl.buffer.length > 1000) {
        return {
          platform: 'tiktok',
          provider: 'SocialDL',
          type: 'video',
          title: d?.title || 'TikTok Video',
          author: d?.author?.username || d?.author?.nickname || '',
          buffer: dl.buffer,
          mimeType: 'video/mp4',
          fileName: sanitizeFileName(`tiktok-${d?.id || Date.now()}.mp4`, 'mp4'),
        };
      }
    } else if (typeof imageUrl === 'string' && imageUrl.startsWith('http')) {
      const dl = await fetchBuffer(imageUrl, { timeoutMs, maxBytes });
      return {
        platform: 'tiktok',
        provider: 'SocialDL (Foto)',
        type: 'image',
        title: d?.title || 'TikTok Slide',
        author: d?.author?.username || '',
        buffer: dl.buffer,
        mimeType: dl.contentType || 'image/jpeg',
        fileName: sanitizeFileName(`tiktok-${d?.id || Date.now()}.jpg`, 'jpg'),
      };
    }
  } catch (err) {
    errors.push(`SocialDL: ${err.message}`);
  }

  // 4. Optional Cobalt
  if (typeof options.cobaltDownload === 'function') {
    try {
      const cobalt = await options.cobaltDownload(parsed.toString(), { audioOnly: false });
      if (cobalt) return { ...cobalt, platform: 'tiktok' };
    } catch (err) {
      errors.push(`Cobalt: ${err.message}`);
    }
  }

  throw new Error(`Video TikTok publik tidak dapat diunduh (${errors.join(' | ')}).`);
}

module.exports = {
  platform: 'tiktok',
  name: 'TikTok',
  canHandle,
  search,
  searchMore,
  tiktokItemKeys,
  getInfo,
  download,
};
