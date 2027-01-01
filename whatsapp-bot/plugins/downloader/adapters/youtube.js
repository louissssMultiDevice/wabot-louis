'use strict';

/**
 * adapters/youtube.js — YouTube adapter
 * Search (.play): yt-search (local, fast)
 * Download (.ytmp3 / .ytmp4): Optional COBALT_API_URL -> Siputzx /api/d/savefrom proxy streams
 * Converts MP4 -> MP3 via ffmpeg when audio mode receives an MP4 stream.
 */

const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const ytSearch = require('yt-search');
const { fetchJson, fetchBuffer } = require('../../../lib/httpSafe');
const { validateUrl, sanitizeFileName } = require('../validator');
const { createTempFilePath, removeTempFile } = require('../utils/cleanup');

const execFileAsync = promisify(execFile);

function canHandle(url) {
  try {
    validateUrl(url, 'youtube');
    return true;
  } catch {
    return false;
  }
}

async function search(query) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Kata kunci pencarian tidak boleh kosong.');
  const res = await ytSearch(q);
  const videos = Array.isArray(res?.videos) ? res.videos : [];
  if (videos.length === 0) {
    throw new Error(`Tidak ditemukan hasil YouTube untuk "${q}".`);
  }
  const top = videos[0];
  return {
    platform: 'youtube',
    id: top.videoId,
    title: top.title,
    author: top.author?.name || 'YouTube',
    duration: top.timestamp || '-',
    seconds: Number(top.seconds || 0),
    views: Number(top.views || 0),
    url: top.url,
    thumbnail: top.thumbnail || top.image || null,
  };
}

async function getInfo(url) {
  const parsed = validateUrl(url, 'youtube');
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.toString())}&format=json`;
  const { data } = await fetchJson(oembedUrl, { timeoutMs: 12_000 });
  return {
    platform: 'youtube',
    title: data?.title || 'YouTube Media',
    author: data?.author_name || 'YouTube',
    duration: null,
    url: parsed.toString(),
    thumbnail: data?.thumbnail_url || null,
  };
}

async function convertBufferToMp3(inputBuffer, maxBytes) {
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
      throw new Error('Ukuran file MP3 hasil konversi tidak valid atau melebihi batas.');
    }
    return buf;
  } finally {
    await removeTempFile(inPath);
    await removeTempFile(outPath);
  }
}

function collectSaveFromCandidates(entry, mode = 'video') {
  const candidates = [];
  const seen = new Set();
  const push = (url, isAudio, label, rank) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    candidates.push({ url, isAudio, label, rank });
  };

  const isIpLocked = (url) => /googlevideo\.com/i.test(url);
  const qualityRank = (qRaw) => {
    const q = String(qRaw || '').toLowerCase();
    if (mode === 'audio') {
      if (q.includes('360')) return 10;
      if (q.includes('480')) return 12;
      if (q.includes('240')) return 15;
      if (q.includes('720')) return 30;
      if (q.includes('1080')) return 50;
      return 25;
    }
    if (q.includes('480')) return 10;
    if (q.includes('720')) return 12;
    if (q.includes('360')) return 15;
    if (q.includes('240')) return 25;
    if (q.includes('1080')) return 40;
    return 20;
  };

  // Converter proxy map (when present)
  const mp4Map = entry?.converter?.mp4;
  if (mp4Map && typeof mp4Map === 'object') {
    for (const q of Object.keys(mp4Map)) {
      const streamUrl = mp4Map[q]?.stream?.[0]?.url;
      if (streamUrl) {
        push(streamUrl, false, `SaveFrom Proxy (${q})`, qualityRank(q) + (isIpLocked(streamUrl) ? 100 : 0));
      }
    }
  }

  // Standard url list (includes du.sf-converter.com proxy URLs)
  const urls = Array.isArray(entry?.url) ? entry.url : [];
  for (const u of urls) {
    if (!u?.url || typeof u.url !== 'string' || !u.url.startsWith('http')) continue;
    if (u.no_audio === true) continue;
    const isAudio = u.ext === 'mp3' || u.ext === 'm4a' || u.type === 'audio';
    const base = isAudio ? 0 : qualityRank(u.subname || u.quality);
    const penalty = isIpLocked(u.url) ? 100 : 0;
    push(u.url, isAudio, `SaveFrom (${u.subname || u.ext || 'mp4'})`, base + penalty);
  }

  candidates.sort((a, b) => a.rank - b.rank);
  return candidates;
}

async function download(url, options = {}) {
  const parsed = validateUrl(url, 'youtube');
  const mode = options.mode === 'audio' ? 'audio' : 'video';
  const timeoutMs = options.timeoutMs || 55_000;
  const maxBytes = options.maxBytes || 25 * 1024 * 1024;
  const errors = [];

  // 1. Optional owner-configured Cobalt API
  if (typeof options.cobaltDownload === 'function') {
    try {
      const result = await options.cobaltDownload(parsed.toString(), {
        audioOnly: mode === 'audio',
        videoQuality: '720',
      });
      if (result) {
        let info = null;
        try {
          info = await getInfo(parsed.toString());
        } catch {
          info = null;
        }
        return {
          ...result,
          platform: 'youtube',
          title: info?.title || result.title || 'YouTube Media',
          author: info?.author || null,
        };
      }
    } catch (err) {
      errors.push(`Cobalt: ${err.message}`);
    }
  }

  // 2. Siputzx /api/d/savefrom proxy streams (with ffmpeg MP3 conversion for audio mode)
  try {
    const { data } = await fetchJson(
      `https://api.siputzx.my.id/api/d/savefrom?url=${encodeURIComponent(parsed.toString())}`,
      { timeoutMs: Math.min(timeoutMs, 25_000) }
    );
    const entry = data?.data?.[0]?.data?.[0];
    const title = String(entry?.meta?.title || 'YouTube Media').slice(0, 120);
    const candidates = collectSaveFromCandidates(entry, mode);
    const candidateErrors = [];

    for (const c of candidates.slice(0, 5)) {
      try {
        const dl = await fetchBuffer(c.url, { timeoutMs: Math.min(timeoutMs, 45_000), maxBytes });
        if (dl.contentType.includes('text/html') || dl.buffer.length < 2048) {
          candidateErrors.push(`${c.label}: respons bukan media`);
          continue;
        }
        if (mode === 'audio') {
          if (c.isAudio || dl.contentType.startsWith('audio/')) {
            return {
              platform: 'youtube',
              provider: c.label,
              type: 'audio',
              title,
              buffer: dl.buffer,
              mimeType: dl.contentType.split(';')[0].trim() || 'audio/mpeg',
              fileName: sanitizeFileName(`${title}.mp3`, 'mp3'),
            };
          }
          const mp3Buf = await convertBufferToMp3(dl.buffer, maxBytes);
          return {
            platform: 'youtube',
            provider: `${c.label} + FFmpeg MP3`,
            type: 'audio',
            title,
            buffer: mp3Buf,
            mimeType: 'audio/mpeg',
            fileName: sanitizeFileName(`${title}.mp3`, 'mp3'),
          };
        }
        return {
          platform: 'youtube',
          provider: c.label,
          type: 'video',
          title,
          buffer: dl.buffer,
          mimeType: 'video/mp4',
          fileName: sanitizeFileName(`${title}.mp4`, 'mp4'),
        };
      } catch (candErr) {
        candidateErrors.push(`${c.label}: ${candErr.message}`);
        continue;
      }
    }
    errors.push(
      candidateErrors.length > 0
        ? `SaveFrom (${candidateErrors.slice(0, 2).join('; ')})`
        : 'SaveFrom: tidak ada stream video/audio tersedia'
    );
  } catch (err) {
    errors.push(`SaveFrom: ${err.message}`);
  }

  throw new Error(
    `Unduhan langsung YouTube (${mode === 'audio' ? 'MP3' : 'MP4'}) belum berhasil (${errors.join(' | ')}). ` +
      `Atur \`COBALT_API_URL\` jika Anda memiliki instance Cobalt pribadi.`
  );
}

module.exports = {
  platform: 'youtube',
  name: 'YouTube',
  canHandle,
  search,
  getInfo,
  download,
};
