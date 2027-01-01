'use strict';

/**
 * adapters/pinterest.js — Pinterest public pin media adapter + keyword search
 * Search: api.siputzx.my.id/api/s/pinterest -> returns up to 10 high-res pins
 * Download: Direct HTML/OG extraction for pin URLs
 */

const { fetchJson, fetchText, fetchBuffer } = require('../../../lib/httpSafe');
const { HOST_ALLOWLISTS } = require('../config');
const { validateUrl, sanitizeFileName, decodeHtmlEntities, extractMetaTag } = require('../validator');

function canHandle(url) {
  try {
    validateUrl(url, 'pinterest');
    return true;
  } catch {
    return false;
  }
}

const PINTEREST_VARIANTS = [
  '',
  'aesthetic',
  'hd',
  'wallpaper',
  'photo',
  'ideas',
  'art',
  'style',
  'inspo',
  'collage',
  'minimalist',
  'cute',
  'cool',
  'reference',
  'portrait',
];

function canonicalPinKey(itemOrUrl) {
  const rawUrl = typeof itemOrUrl === 'string' ? itemOrUrl : itemOrUrl?.imageUrl || '';
  return String(rawUrl || '')
    .split('?')[0]
    .toLowerCase()
    .replace(/\/(?:236x|474x|564x|736x|1200x|originals)\//i, '/_/');
}

function itemKeys(item) {
  const keys = [];
  const urlKey = canonicalPinKey(item);
  if (urlKey) keys.push(`url:${urlKey}`);
  const id = String(item?.id || '').trim();
  if (id && !/^\d{1,2}$/.test(id)) keys.push(`id:${id}`);
  return keys;
}

function isSeen(item, excludeSet) {
  if (!excludeSet || excludeSet.size === 0) return false;
  return itemKeys(item).some((k) => excludeSet.has(k));
}

function markSeen(item, targetSet) {
  for (const k of itemKeys(item)) {
    targetSet.add(k);
  }
}

async function fetchPinsForQuery(q) {
  const fetched = [];
  const localSeen = new Set();

  // Primary: Siputzx Pinterest search API (returns ~40+ pins per call)
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/s/pinterest?query=${encodeURIComponent(q)}`,
      { timeoutMs: 18_000 }
    );
    const items = Array.isArray(data?.data) ? data.data : [];
    for (const item of items) {
      const mediaUrl = item?.image_url || item?.images_url || item?.gif_url || item?.image || null;
      if (!mediaUrl || typeof mediaUrl !== 'string' || !mediaUrl.startsWith('http')) continue;
      const rawTitle = item?.grid_title || item?.title || item?.description || item?.board?.name || q;
      const cleanTitle = String(rawTitle).replace(/\s+/g, ' ').trim().slice(0, 100) || q;
      const entry = {
        platform: 'pinterest',
        id: String(item?.id || '').trim() || String(fetched.length + 1),
        title: cleanTitle,
        board: String(item?.board?.name || '').trim(),
        imageUrl: mediaUrl,
        isGif: Boolean(item?.gif_url || /\.gif(\?|$)/i.test(mediaUrl)),
        pinUrl: typeof item?.pin === 'string' ? item.pin : null,
      };
      if (isSeen(entry, localSeen)) continue;
      markSeen(entry, localSeen);
      fetched.push(entry);
    }
  } catch {
    // Fallback below
  }

  // Fallback: Direct Pinterest search HTML extraction (high-res i.pinimg.com images)
  if (fetched.length === 0) {
    try {
      const { text: html } = await fetchText(
        `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(q)}`,
        {
          timeoutMs: 18_000,
          headers: { 'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8' },
          redirectAllowedHosts: HOST_ALLOWLISTS.pinterest,
        }
      );
      const matches = html.match(/https:\/\/i\.pinimg\.com\/(?:736x|originals|564x)\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp)/gi) || [];
      for (const mediaUrl of matches) {
        const entry = {
          platform: 'pinterest',
          id: String(fetched.length + 1),
          title: `${q} #${fetched.length + 1}`,
          board: 'Pinterest',
          imageUrl: mediaUrl,
          isGif: false,
          pinUrl: null,
        };
        if (isSeen(entry, localSeen)) continue;
        markSeen(entry, localSeen);
        fetched.push(entry);
      }
    } catch {
      // Fall through
    }
  }

  return fetched;
}

/**
 * Search public Pinterest pins with deduplication and pagination support.
 * Returns { items, pool, nextVariantOffset, exhausted }.
 */
async function searchMore(query, options = {}) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Kata kunci pencarian Pinterest tidak boleh kosong.');
  const maxItems = Math.min(10, Math.max(1, Number(options.limit) || 10));
  const excludeKeys = options.excludeKeys instanceof Set ? options.excludeKeys : new Set(options.excludeKeys || []);
  let variantOffset = Math.max(0, Number(options.variantOffset) || 0);
  const pool = Array.isArray(options.pool) ? [...options.pool] : [];
  const workingSeen = new Set(excludeKeys);
  const items = [];

  // 1. Drain unseen items from cached pool first
  const remainingPool = [];
  for (const candidate of pool) {
    if (isSeen(candidate, workingSeen)) continue;
    if (items.length < maxItems) {
      markSeen(candidate, workingSeen);
      items.push(candidate);
    } else {
      remainingPool.push(candidate);
    }
  }

  // 2. Fetch additional query variants until we have maxItems unique pins (up to 4 variant calls per turn)
  let attempts = 0;
  while (items.length < maxItems && variantOffset < PINTEREST_VARIANTS.length && attempts < 4) {
    const suffix = PINTEREST_VARIANTS[variantOffset];
    variantOffset += 1;
    attempts += 1;
    const variantQuery = suffix ? `${q} ${suffix}` : q;
    const fetched = await fetchPinsForQuery(variantQuery);
    for (const candidate of fetched) {
      if (isSeen(candidate, workingSeen)) continue;
      markSeen(candidate, workingSeen);
      if (items.length < maxItems) {
        items.push(candidate);
      } else {
        remainingPool.push(candidate);
      }
    }
  }

  return {
    items,
    pool: remainingPool,
    nextVariantOffset: variantOffset,
    exhausted: items.length === 0 && variantOffset >= PINTEREST_VARIANTS.length,
  };
}

/**
 * Search public Pinterest pins by keyword (returns up to 10 results with imageUrl & title).
 */
async function search(query, limit = 10) {
  const res = await searchMore(query, { limit });
  if (res.items.length === 0) {
    throw new Error(`Tidak ditemukan hasil Pinterest untuk "${String(query || '').trim()}".`);
  }
  return res.items;
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'pinterest');
  const { text: html, finalUrl } = await fetchText(parsed.toString(), {
    timeoutMs: 18_000,
    redirectAllowedHosts: HOST_ALLOWLISTS.pinterest,
  });

  const videoMatch = html.match(/"contentUrl":"(https:\/\/v\d*\.pinimg\.com\/[^"]+\.mp4)"/i);
  const ogVideo = extractMetaTag(html, 'og:video');
  const ogImage = extractMetaTag(html, 'og:image');
  const imgMatch = html.match(/https:\/\/i\.pinimg\.com\/originals\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp|gif)/i);
  const title = extractMetaTag(html, 'og:title') || 'Pinterest Media';
  const mediaUrl = decodeHtmlEntities(
    (videoMatch && videoMatch[1]) || ogVideo || (imgMatch && imgMatch[0]) || ogImage || ''
  );

  return {
    platform: 'pinterest',
    title,
    mediaUrl: mediaUrl || null,
    isVideo: Boolean(videoMatch || ogVideo),
    url: finalUrl,
  };
}

async function download(url, options = {}) {
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const info = await getInfo(url);

  if (!info.mediaUrl) {
    throw new Error('Media publik Pinterest tidak ditemukan pada tautan tersebut.');
  }

  const dl = await fetchBuffer(info.mediaUrl, { timeoutMs, maxBytes });
  const isVideo = info.isVideo || dl.contentType.startsWith('video/') || /\.mp4(\?|$)/i.test(info.mediaUrl);
  const ext = isVideo ? 'mp4' : dl.contentType.includes('png') ? 'png' : 'jpg';
  return {
    platform: 'pinterest',
    provider: 'Pinterest Public',
    type: isVideo ? 'video' : 'image',
    title: info.title,
    buffer: dl.buffer,
    mimeType: dl.contentType || (isVideo ? 'video/mp4' : 'image/jpeg'),
    fileName: sanitizeFileName(`pinterest-${Date.now()}.${ext}`, ext),
  };
}

module.exports = {
  platform: 'pinterest',
  name: 'Pinterest',
  canHandle,
  search,
  searchMore,
  canonicalPinKey,
  itemKeys,
  getInfo,
  download,
};
