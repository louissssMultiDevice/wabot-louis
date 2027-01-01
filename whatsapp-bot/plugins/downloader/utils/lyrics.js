'use strict';

/**
 * plugins/downloader/utils/lyrics.js — Fast Song Lyrics Fetcher
 * Primary: lrclib.net (free, no key needed)
 * Fallback: api.siputzx.my.id lyrics endpoint
 */

const { fetchJson } = require('../../../lib/httpSafe');

async function fetchFromLrclib(query) {
  const { data } = await fetchJson(
    `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
    { timeoutMs: 9_000 }
  );
  if (!Array.isArray(data) || data.length === 0) return null;
  const match = data.find((it) => it && typeof it.plainLyrics === 'string' && it.plainLyrics.trim().length > 20);
  if (!match) return null;
  return {
    title: String(match.trackName || match.name || query).trim(),
    artist: String(match.artistName || 'Unknown Artist').trim(),
    album: String(match.albumName || '').trim(),
    lyrics: match.plainLyrics.trim(),
    source: 'LRCLIB',
  };
}

async function fetchFromSiputzx(query) {
  const { data } = await fetchJson(
    `https://api.siputzx.my.id/api/s/lyrics?query=${encodeURIComponent(query)}`,
    { timeoutMs: 9_000 }
  );
  const items = Array.isArray(data?.data) ? data.data : (data?.data ? [data.data] : []);
  const hit = items.find((it) => it && typeof (it.lyrics || it.plainLyrics) === 'string');
  if (!hit) return null;
  const raw = String(hit.lyrics || hit.plainLyrics || '').trim();
  if (raw.length < 20) return null;
  return {
    title: String(hit.title || hit.song || query).trim(),
    artist: String(hit.artist || 'Unknown Artist').trim(),
    album: '',
    lyrics: raw,
    source: 'Lyrics API',
  };
}

async function fetchLyrics(query) {
  const clean = String(query || '').trim();
  if (!clean) return null;
  try {
    const res = await fetchFromLrclib(clean);
    if (res) return res;
  } catch {
    // fall through
  }
  try {
    const res = await fetchFromSiputzx(clean);
    if (res) return res;
  } catch {
    // fall through
  }
  return null;
}

module.exports = { fetchLyrics };
