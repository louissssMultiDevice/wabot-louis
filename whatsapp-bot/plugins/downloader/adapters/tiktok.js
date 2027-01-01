'use strict';

/**
 * adapters/tiktok.js — TikTok public video, photo/slideshow, audio adapter + keyword search
 * Download: TikWM -> Siputzx /api/d/tiktok -> Siputzx /api/d/socialdl -> Optional Cobalt
 * Search: TikWM challenge/search -> challenge/posts (returns real playable TikTok videos & photo slideshows)
 */

const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { fetchJson, fetchBuffer } = require('../../../lib/httpSafe');
const { validateUrl, sanitizeFileName } = require('../validator');
const { ensureJpegBuffer } = require('../utils/contactSheet');
const { createTempFilePath, removeTempFile } = require('../utils/cleanup');

const execFileAsync = promisify(execFile);
const MAX_SLIDESHOW_IMAGES = 12;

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
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `https://www.tikwm.com${trimmed}`;
  return null;
}

function isHtmlResponse(dl) {
  return String(dl?.contentType || '').toLowerCase().includes('text/html');
}

function isAudioResponse(dl, rawUrl = '') {
  const ct = String(dl?.contentType || '').toLowerCase();
  if (ct.startsWith('audio/')) return true;
  return /\.(mp3|m4a|aac|ogg|wav)(\?|$)/i.test(String(rawUrl || dl?.finalUrl || ''));
}

function extractImageUrlList(rawList) {
  const arr = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
  const seen = new Set();
  const out = [];
  for (const entry of arr) {
    const raw =
      typeof entry === 'string'
        ? entry
        : entry?.url || entry?.source || entry?.image || entry?.download || entry?.src || null;
    const normalized = normalizePlayUrl(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

async function normalizeSlideImage(dl, sourceUrl) {
  if (!dl || isHtmlResponse(dl) || !Buffer.isBuffer(dl.buffer) || dl.buffer.length < 400) {
    return null;
  }
  const cleanMime = String(dl.contentType || '').split(';')[0].trim().toLowerCase();
  const lowerUrl = String(sourceUrl || dl.finalUrl || '').toLowerCase();
  const isGif = cleanMime === 'image/gif' || /\.gif(\?|$)/i.test(lowerUrl);
  if (isGif) {
    return { buffer: dl.buffer, mimeType: 'image/gif', ext: 'gif' };
  }
  const needsJpegConversion =
    cleanMime.includes('webp') ||
    cleanMime.includes('avif') ||
    cleanMime.includes('heic') ||
    cleanMime === 'application/octet-stream' ||
    !cleanMime.startsWith('image/') ||
    /\.(webp|avif|heic)(\?|$)/i.test(lowerUrl);

  if (needsJpegConversion) {
    try {
      const jpgBuf = await ensureJpegBuffer(dl.buffer, { maxWidth: 1600, quality: 90 });
      return { buffer: jpgBuf, mimeType: 'image/jpeg', ext: 'jpg' };
    } catch {
      if (!cleanMime.startsWith('image/')) return null;
    }
  }

  if (cleanMime === 'image/png') {
    return { buffer: dl.buffer, mimeType: 'image/png', ext: 'png' };
  }
  return {
    buffer: dl.buffer,
    mimeType: cleanMime.startsWith('image/') ? cleanMime : 'image/jpeg',
    ext: cleanMime.includes('png') ? 'png' : 'jpg',
  };
}

async function downloadSlideshow(rawImageUrls, { timeoutMs, maxBytes, title, author, id, provider }) {
  const uniqueUrls = extractImageUrlList(rawImageUrls);
  if (uniqueUrls.length === 0) return null;

  const targetUrls = uniqueUrls.slice(0, MAX_SLIDESHOW_IMAGES);
  const slides = new Array(targetUrls.length).fill(null);
  const batchSize = 4;

  for (let i = 0; i < targetUrls.length; i += batchSize) {
    const chunk = targetUrls.slice(i, i + batchSize);
    await Promise.all(
      chunk.map(async (imgUrl, offset) => {
        try {
          const dl = await fetchBuffer(imgUrl, {
            timeoutMs: Math.min(timeoutMs, 20_000),
            maxBytes,
          });
          const normalized = await normalizeSlideImage(dl, imgUrl);
          if (normalized && normalized.buffer.length <= maxBytes) {
            slides[i + offset] = normalized;
          }
        } catch {
          // Skip broken slide without aborting remaining slides
        }
      })
    );
  }

  const validSlides = slides.filter(Boolean);
  if (validSlides.length === 0) return null;

  const totalFound = uniqueUrls.length;
  const shownCount = validSlides.length;
  const first = validSlides[0];
  const baseId = id || Date.now();

  const extraMedia = validSlides.slice(1).map((slide, idx) => {
    const slideNum = idx + 2;
    const isLast = slideNum === shownCount;
    const capSuffix =
      isLast && totalFound > shownCount ? ` (menampilkan ${shownCount} dari ${totalFound} foto)` : '';
    return {
      type: 'image',
      buffer: slide.buffer,
      mimeType: slide.mimeType,
      fileName: sanitizeFileName(`tiktok-${baseId}-slide-${slideNum}.${slide.ext}`, slide.ext),
      caption: `Slide ${slideNum}/${shownCount}${capSuffix}`,
    };
  });

  return {
    platform: 'tiktok',
    provider,
    type: 'image',
    title: String(title || 'TikTok Slide').trim().slice(0, 140),
    author: String(author || '').trim().slice(0, 60),
    buffer: first.buffer,
    mimeType: first.mimeType,
    fileName: sanitizeFileName(`tiktok-${baseId}-slide-1.${first.ext}`, first.ext),
    slideCount: shownCount,
    totalSlides: totalFound,
    extraMedia,
  };
}

async function tryVideoCandidates(rawCandidates, { timeoutMs, maxBytes, title, author, id, provider }) {
  const seen = new Set();
  for (const raw of rawCandidates) {
    const mediaUrl = normalizePlayUrl(raw);
    if (!mediaUrl || seen.has(mediaUrl)) continue;
    seen.add(mediaUrl);
    try {
      const dl = await fetchBuffer(mediaUrl, { timeoutMs, maxBytes });
      if (isHtmlResponse(dl) || isAudioResponse(dl, mediaUrl) || dl.buffer.length <= 1000) {
        continue;
      }
      return {
        platform: 'tiktok',
        provider,
        type: 'video',
        title: String(title || 'TikTok Video').trim().slice(0, 140),
        author: String(author || '').trim().slice(0, 60),
        buffer: dl.buffer,
        mimeType: 'video/mp4',
        fileName: sanitizeFileName(`tiktok-${id || Date.now()}.mp4`, 'mp4'),
      };
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function convertVideoBufferToMp3(inputBuffer, maxBytes) {
  const inPath = createTempFilePath('mp4');
  const outPath = createTempFilePath('mp3');
  try {
    await fs.promises.writeFile(inPath, inputBuffer);
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', inPath, '-vn', '-codec:a', 'libmp3lame', '-b:a', '128k', outPath],
      { timeout: 45_000 }
    );
    const buf = await fs.promises.readFile(outPath);
    if (!buf.length || buf.length > maxBytes) {
      throw new Error('Ukuran MP3 hasil konversi tidak valid.');
    }
    return buf;
  } finally {
    await removeTempFile(inPath);
    await removeTempFile(outPath);
  }
}

async function tryAudioCandidates(rawCandidates, { timeoutMs, maxBytes, title, author, id, provider }) {
  const seen = new Set();
  for (const raw of rawCandidates) {
    const audioUrl = normalizePlayUrl(raw);
    if (!audioUrl || seen.has(audioUrl)) continue;
    seen.add(audioUrl);
    try {
      const dl = await fetchBuffer(audioUrl, { timeoutMs, maxBytes });
      if (isHtmlResponse(dl) || dl.buffer.length <= 1000) continue;
      const cleanMime = String(dl.contentType || '').split(';')[0].trim().toLowerCase();
      if (cleanMime.startsWith('video/')) {
        const mp3Buf = await convertVideoBufferToMp3(dl.buffer, maxBytes);
        return {
          platform: 'tiktok',
          provider: `${provider} (Audio)`,
          type: 'audio',
          title: String(title || 'TikTok Audio').trim().slice(0, 140),
          author: String(author || '').trim().slice(0, 60),
          buffer: mp3Buf,
          mimeType: 'audio/mpeg',
          fileName: sanitizeFileName(`tiktok-${id || Date.now()}.mp3`, 'mp3'),
        };
      }
      return {
        platform: 'tiktok',
        provider: `${provider} (Audio)`,
        type: 'audio',
        title: String(title || 'TikTok Audio').trim().slice(0, 140),
        author: String(author || '').trim().slice(0, 60),
        buffer: dl.buffer,
        mimeType: cleanMime.startsWith('audio/') ? cleanMime : 'audio/mpeg',
        fileName: sanitizeFileName(`tiktok-${id || Date.now()}.mp3`, 'mp3'),
      };
    } catch {
      // Try next audio candidate
    }
  }
  return null;
}

function normalizeTikWmVideo(v) {
  const id = String(v?.video_id || v?.id || '');
  const author = String(v?.author?.unique_id || v?.author?.nickname || '').trim();
  const images = extractImageUrlList(v?.images);
  const isPhoto = images.length > 0;
  const url =
    author && id
      ? `https://www.tiktok.com/@${author}/${isPhoto ? 'photo' : 'video'}/${id}`
      : id
        ? `https://www.tiktok.com/video/${id}`
        : null;
  return {
    platform: 'tiktok',
    id,
    isPhoto,
    images,
    title: String(v?.title || (isPhoto ? 'TikTok Slide' : 'TikTok Video')).trim().slice(0, 140),
    author: author || 'tiktok',
    nickname: String(v?.author?.nickname || author || 'TikTok').trim(),
    duration: Number(v?.duration || 0),
    views: Number(v?.play_count || 0),
    likes: Number(v?.digg_count || 0),
    coverUrl: normalizePlayUrl(v?.cover || v?.origin_cover || v?.ai_dynamic_cover || images[0]),
    playUrl: isPhoto ? null : normalizePlayUrl(v?.play || v?.hdplay || v?.wmplay),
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
 * Search public TikTok videos/slides with real cursor pagination & strict deduplication across pages.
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
        if (!video.id || (!video.playUrl && !video.isPhoto && !video.url)) continue;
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
        title: data.title || 'TikTok Media',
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
    const isPhoto = Array.isArray(data.data.images) && data.data.images.length > 0;
    return {
      platform: 'tiktok',
      title: data.data.title || (isPhoto ? 'TikTok Slide' : 'TikTok Video'),
      author: data.data.author?.unique_id || data.data.author?.nickname || '',
      duration: data.data.duration ? `${data.data.duration}s` : null,
      isPhoto,
      slideCount: isPhoto ? data.data.images.length : 0,
      url: parsed.toString(),
    };
  }
  throw new Error('Metadata TikTok publik tidak dapat diakses.');
}

async function download(url, options = {}) {
  const parsed = validateUrl(url, 'tiktok');
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const mode = options.mode === 'audio' ? 'audio' : 'auto';
  const errors = [];

  // 1. TikWM (supports both video and photo slideshow posts; prioritizes images before play audio)
  try {
    const { data } = await fetchJson(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 25_000) }
    );
    if (data?.code === 0 && data?.data) {
      const item = data.data;
      const author = item.author?.unique_id || item.author?.nickname || '';

      if (mode === 'audio') {
        const audioRes = await tryAudioCandidates(
          [item.music, item.music_info?.play, item.play, item.wmplay],
          { timeoutMs, maxBytes, title: item.title, author, id: item.id, provider: 'TikWM' }
        );
        if (audioRes) return audioRes;
      } else {
        if (Array.isArray(item.images) && item.images.length > 0) {
          const slideRes = await downloadSlideshow(item.images, {
            timeoutMs,
            maxBytes,
            title: item.title || 'TikTok Slide',
            author,
            id: item.id,
            provider: 'TikWM (Foto)',
          });
          if (slideRes) return slideRes;
        }

        const videoRes = await tryVideoCandidates(
          [item.play, item.hdplay, item.wmplay],
          {
            timeoutMs,
            maxBytes,
            title: item.title || 'TikTok Video',
            author,
            id: item.id,
            provider: 'TikWM',
          }
        );
        if (videoRes) return videoRes;
      }
    }
    errors.push(data?.msg || 'media publik tidak ditemukan');
  } catch (err) {
    errors.push(`TikWM: ${err.message}`);
  }

  // 2. Siputzx /api/d/tiktok (handles both photo slides and video streams)
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/tiktok?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 20_000) }
    );
    const d = data?.data;
    if (d) {
      const videoObj = d?.video && typeof d.video === 'object' ? d.video : null;
      const audioObj = d?.audio && typeof d.audio === 'object' ? d.audio : null;
      const title = String(d?.title || d?.description || 'TikTok Media').slice(0, 140);
      const author = String(d?.username || d?.author?.unique_id || d?.author?.nickname || d?.author || '').slice(0, 60);

      if (mode === 'audio') {
        const audioRes = await tryAudioCandidates(
          [
            typeof d?.audio === 'string' ? d.audio : null,
            audioObj?.url,
            audioObj?.source,
            d?.music,
            d?.music_info?.play,
            d?.video_nowm,
            d?.play,
          ],
          { timeoutMs, maxBytes, title, author, id: d?.id, provider: 'Siputzx TikTok' }
        );
        if (audioRes) return audioRes;
      } else {
        const slideUrls = extractImageUrlList(
          d?.images || d?.photos || d?.slides || (d?.photo ? [d.photo] : [])
        );
        if (slideUrls.length > 0) {
          const slideRes = await downloadSlideshow(slideUrls, {
            timeoutMs,
            maxBytes,
            title: title || 'TikTok Slide',
            author,
            id: d?.id,
            provider: 'Siputzx TikTok (Foto)',
          });
          if (slideRes) return slideRes;
        }

        const videoCandidates = [
          d?.video_nowm,
          typeof d?.video === 'string' ? d.video : null,
          videoObj?.sd?.url,
          videoObj?.sd?.source,
          videoObj?.noWatermark?.url,
          videoObj?.hd?.url,
          videoObj?.hd?.source,
          videoObj?.watermark?.url,
          d?.play,
          ...(Array.isArray(d?.videos) ? d.videos.map((v) => v?.url || v) : []),
        ];
        const videoRes = await tryVideoCandidates(videoCandidates, {
          timeoutMs,
          maxBytes,
          title,
          author,
          id: d?.id,
          provider: 'Siputzx TikTok',
        });
        if (videoRes) return videoRes;
      }
    }
    errors.push('Siputzx TikTok: tautan media tidak tersedia');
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
    if (d) {
      const title = d?.title || 'TikTok Media';
      const author = d?.author?.username || d?.author?.nickname || '';

      if (mode === 'audio') {
        const audioRes = await tryAudioCandidates(
          [d?.audio, d?.music, d?.audios?.[0]?.url || d?.audios?.[0], d?.videos?.[0]?.url],
          { timeoutMs, maxBytes, title, author, id: d?.id, provider: 'SocialDL' }
        );
        if (audioRes) return audioRes;
      } else {
        const slideUrls = extractImageUrlList(d?.images || d?.photos || d?.slides);
        if (slideUrls.length > 0) {
          const slideRes = await downloadSlideshow(slideUrls, {
            timeoutMs,
            maxBytes,
            title,
            author,
            id: d?.id,
            provider: 'SocialDL (Foto)',
          });
          if (slideRes) return slideRes;
        }

        const videoRes = await tryVideoCandidates(
          Array.isArray(d?.videos) ? d.videos.map((v) => v?.url || v) : [],
          { timeoutMs, maxBytes, title, author, id: d?.id, provider: 'SocialDL' }
        );
        if (videoRes) return videoRes;
      }
    }
  } catch (err) {
    errors.push(`SocialDL: ${err.message}`);
  }

  // 4. Optional Cobalt
  if (typeof options.cobaltDownload === 'function') {
    try {
      const cobalt = await options.cobaltDownload(parsed.toString(), { audioOnly: mode === 'audio' });
      if (cobalt) return { ...cobalt, platform: 'tiktok' };
    } catch (err) {
      errors.push(`Cobalt: ${err.message}`);
    }
  }

  throw new Error(`Media TikTok publik tidak dapat diunduh (${errors.join(' | ')}).`);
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
