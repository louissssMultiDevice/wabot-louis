'use strict';

/**
 * plugins/entertainment/music.js — Universal Music & MP3 Request Plugin
 * Commands: .musik, .music, .mp3, .lagu
 * - Shows curated artist menu (Hindia, Panasea, The Jeblogs, .Feast, Perunggu, Reality Club,
 *   One Direction, Rex Orange County, Nadin Amizah, Tulus, Kunto Aji, Daniel Caesar)
 * - Supports universal direct search & MP3 delivery (no URL copy-paste needed!)
 * - Engine: SoundCloud full-length stream -> FFmpeg MP3 (primary), iTunes AAC -> FFmpeg MP3 (fallback)
 */

const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { section } = require('../../lib/formatter');
const { fetchJson, fetchText, fetchBuffer } = require('../../lib/httpSafe');
const { createTempFilePath, removeTempFile } = require('../downloader/utils/cleanup');
const { sanitizeFileName } = require('../downloader/validator');

const execFileAsync = promisify(execFile);

const MAX_AUDIO_BYTES = 18 * 1024 * 1024;
const MAX_DURATION_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 10 * 60 * 1000;

const CURATED_ARTISTS = [
  { key: 'hindia', name: 'Hindia', query: 'Hindia' },
  { key: 'panasea', name: 'Panasea', query: 'Panasea' },
  { key: 'the jeblogs', name: 'The Jeblogs', query: 'The Jeblogs' },
  { key: 'feast', name: '.Feast', query: 'Feast band Indonesia' },
  { key: 'perunggu', name: 'Perunggu', query: 'Perunggu band' },
  { key: 'reality club', name: 'Reality Club', query: 'Reality Club' },
  { key: 'one direction', name: 'One Direction', query: 'One Direction' },
  { key: 'rex orange county', name: 'Rex Orange County', query: 'Rex Orange County' },
  { key: 'nadin amizah', name: 'Nadin Amizah', query: 'Nadin Amizah' },
  { key: 'tulus', name: 'Tulus', query: 'Tulus' },
  { key: 'kunto aji', name: 'Kunto Aji', query: 'Kunto Aji' },
  { key: 'daniel caesar', name: 'Daniel Caesar', query: 'Daniel Caesar' },
];

const sessions = new Map();
let cachedSoundCloudClientId = { value: null, expiresAt: 0 };

function sessionKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function pruneSessions() {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (!v || now > v.expiresAt) sessions.delete(k);
  }
}

function setSession(chatId, senderNumber, data) {
  pruneSessions();
  const now = Date.now();
  sessions.set(sessionKey(chatId, senderNumber), {
    ...data,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

function getSession(chatId, senderNumber) {
  pruneSessions();
  return sessions.get(sessionKey(chatId, senderNumber)) || null;
}

function hasActiveSession(chatId, senderNumber) {
  return Boolean(getSession(chatId, senderNumber));
}

function getSessionUpdatedAt(chatId, senderNumber) {
  return getSession(chatId, senderNumber)?.updatedAt || 0;
}

function clearSession(chatId, senderNumber) {
  sessions.delete(sessionKey(chatId, senderNumber));
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000));
  if (!totalSec) return '-';
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function titleFromPermalink(permalink, fallback) {
  if (!permalink || typeof permalink !== 'string') return fallback;
  return permalink
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function searchSoundCloud(query, limit = 8) {
  const { data } = await fetchJson(
    `https://api.siputzx.my.id/api/s/soundcloud?query=${encodeURIComponent(query)}`,
    { timeoutMs: 12_000 }
  );
  const list = Array.isArray(data?.data) ? data.data : [];
  const tracks = [];
  for (const item of list) {
    const url = String(item?.permalink_url || '').trim();
    if (!url.startsWith('https://soundcloud.com/')) continue;
    const durationMs = Number(item?.duration || 0);
    if (durationMs > 0 && durationMs < 25_000) continue; // skip tiny snippets
    if (durationMs > MAX_DURATION_MS) continue; // skip full albums/hour-long mixes
    const rawUser = url.replace(/^https:\/\/soundcloud\.com\//i, '').split('/')[0] || '';
    const title = String(item?.title || titleFromPermalink(item?.permalink, query)).slice(0, 90);
    tracks.push({
      source: 'soundcloud',
      title,
      artist: String(item?.artist || item?.user?.username || titleFromPermalink(rawUser, 'SoundCloud')).slice(0, 50),
      durationMs,
      duration: formatDuration(durationMs),
      permalinkUrl: url,
      artworkUrl: item?.artwork_url || null,
      fullTrack: true,
    });
    if (tracks.length >= limit) break;
  }
  return tracks;
}

async function searchItunes(query, limit = 8) {
  const { data } = await fetchJson(
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`,
    { timeoutMs: 12_000 }
  );
  const list = Array.isArray(data?.results) ? data.results : [];
  const tracks = [];
  for (const item of list) {
    if (!item?.previewUrl) continue;
    tracks.push({
      source: 'itunes',
      title: String(item.trackName || query).slice(0, 90),
      artist: String(item.artistName || 'Artist').slice(0, 50),
      durationMs: 30_000,
      duration: '0:30 (preview)',
      previewUrl: item.previewUrl,
      artworkUrl: item.artworkUrl100 || null,
      fullTrack: false,
    });
    if (tracks.length >= limit) break;
  }
  return tracks;
}

async function searchTracks(query, limit = 8) {
  try {
    const sc = await searchSoundCloud(query, limit);
    if (sc.length > 0) return sc;
  } catch {
    // fallback below
  }
  const it = await searchItunes(query, limit);
  if (it.length > 0) return it;
  throw new Error(`Lagu untuk "${query}" tidak ditemukan.`);
}

async function extractSoundCloudClientId(html) {
  if (cachedSoundCloudClientId.value && Date.now() < cachedSoundCloudClientId.expiresAt) {
    return cachedSoundCloudClientId.value;
  }
  const scripts = [...new Set(html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [])].slice(-4);
  for (const scriptUrl of scripts) {
    try {
      const js = await fetchText(scriptUrl, { timeoutMs: 9_000 });
      const m = js.text.match(/client_id:"([a-zA-Z0-9]{20,40})"/);
      if (m && m[1]) {
        cachedSoundCloudClientId = {
          value: m[1],
          expiresAt: Date.now() + 6 * 60 * 60 * 1000,
        };
        return m[1];
      }
    } catch {
      // try next bundle
    }
  }
  return null;
}

async function convertStreamOrFileToMp3(inputSource, isRemoteUrl = false) {
  const outPath = createTempFilePath('mp3');
  try {
    const args = ['-y'];
    if (isRemoteUrl) {
      args.push('-loglevel', 'error', '-i', inputSource);
    } else {
      args.push('-loglevel', 'error', '-i', inputSource);
    }
    args.push('-vn', '-t', '600', '-codec:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', outPath);
    await execFileAsync('ffmpeg', args, { timeout: 60_000 });
    const buf = await fs.promises.readFile(outPath);
    if (!buf || buf.length < 4096) {
      throw new Error('Hasil konversi audio MP3 terlalu kecil atau rusak.');
    }
    if (buf.length > MAX_AUDIO_BYTES) {
      throw new Error('Ukuran file MP3 melebihi batas kirim WhatsApp (18 MB).');
    }
    return buf;
  } finally {
    await removeTempFile(outPath);
  }
}

async function downloadSoundCloudMp3(permalinkUrl) {
  if (!/^https:\/\/soundcloud\.com\//i.test(String(permalinkUrl || ''))) {
    throw new Error('URL SoundCloud tidak valid.');
  }
  const page = await fetchText(permalinkUrl, { timeoutMs: 12_000 });
  const transcodings =
    page.text.match(/https:\/\/api-v2\.soundcloud\.com\/media\/soundcloud:tracks:\d+\/[^"']+\/stream\/(?:progressive|hls)/g) || [];
  if (transcodings.length === 0) {
    throw new Error('Stream audio track tidak tersedia pada halaman SoundCloud.');
  }

  // Prefer progressive MP3 first, otherwise HLS AAC
  const sorted = [...new Set(transcodings)].sort((a, b) => {
    const aProg = a.includes('/progressive') ? 0 : 1;
    const bProg = b.includes('/progressive') ? 0 : 1;
    return aProg - bProg;
  });

  let clientId = await extractSoundCloudClientId(page.text);
  if (!clientId) {
    throw new Error('Tidak dapat memperoleh akses stream SoundCloud.');
  }

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const transcodeUrl of sorted.slice(0, 3)) {
      try {
        const info = await fetchJson(`${transcodeUrl}?client_id=${encodeURIComponent(clientId)}`, {
          timeoutMs: 10_000,
        });
        const streamUrl = info.data?.url;
        if (typeof streamUrl !== 'string' || !streamUrl.startsWith('https://')) continue;

        if (transcodeUrl.includes('/progressive')) {
          const dl = await fetchBuffer(streamUrl, { timeoutMs: 30_000, maxBytes: MAX_AUDIO_BYTES });
          if (dl.buffer.length > 4096 && !dl.contentType.includes('text/html')) {
            return dl.buffer;
          }
        } else {
          return await convertStreamOrFileToMp3(streamUrl, true);
        }
      } catch (err) {
        lastErr = err;
        if (String(err.message || '').includes('401')) {
          cachedSoundCloudClientId = { value: null, expiresAt: 0 };
        }
      }
    }
    if (attempt === 0 && !cachedSoundCloudClientId.value) {
      clientId = await extractSoundCloudClientId(page.text);
      if (!clientId) break;
    } else {
      break;
    }
  }

  throw lastErr || new Error('Gagal mengunduh stream SoundCloud.');
}

async function downloadItunesMp3(previewUrl) {
  const dl = await fetchBuffer(previewUrl, { timeoutMs: 15_000, maxBytes: 8 * 1024 * 1024 });
  if (!dl.buffer || dl.buffer.length < 2048) {
    throw new Error('Preview audio tidak tersedia.');
  }
  const inPath = createTempFilePath('m4a');
  try {
    await fs.promises.writeFile(inPath, dl.buffer);
    return await convertStreamOrFileToMp3(inPath, false);
  } finally {
    await removeTempFile(inPath);
  }
}

async function fetchTrackMp3(track) {
  if (track.source === 'soundcloud' && track.permalinkUrl) {
    try {
      const mp3Buf = await downloadSoundCloudMp3(track.permalinkUrl);
      return { buffer: mp3Buf, note: 'Full Audio MP3 (SoundCloud)' };
    } catch {
      // Fallback to iTunes preview for the same title+artist (or bare title) so user still gets playable MP3
      let fallbackList = await searchItunes(`${track.artist} ${track.title}`, 2);
      if (!fallbackList[0]?.previewUrl) {
        fallbackList = await searchItunes(track.title, 2);
      }
      if (fallbackList[0]?.previewUrl) {
        const mp3Buf = await downloadItunesMp3(fallbackList[0].previewUrl);
        return { buffer: mp3Buf, note: 'Preview 30 detik MP3 (iTunes)' };
      }
      throw new Error('Audio track ini sedang tidak bisa diunduh. Coba pilih lagu lain.');
    }
  }
  if (track.previewUrl) {
    const mp3Buf = await downloadItunesMp3(track.previewUrl);
    return { buffer: mp3Buf, note: 'Preview 30 detik MP3 (iTunes)' };
  }
  throw new Error('Sumber audio tidak tersedia untuk lagu ini.');
}

function buildArtistMenuText(prefix) {
  const lines = [
    'Pilih artis/band favoritmu atau langsung ketik judul lagu apa saja:',
    '',
    ...CURATED_ARTISTS.map((a, idx) => `  *${idx + 1}.* ${a.name}`),
    '',
    `Balas *1–${CURATED_ARTISTS.length}* atau nama artis (mis. *Hindia*).`,
    `Request bebas: \`${prefix}mp3 <judul lagu / band>\``,
    `Cari pilihan: \`${prefix}musik cari <judul>\``,
    'Ketik *batal* untuk menutup menu.',
  ];
  return section('Neara Musik · MP3', lines);
}

function buildTrackListText(label, tracks) {
  const lines = [
    `Hasil untuk *${label}*:`,
    '',
    ...tracks.map(
      (t, idx) => `  *${idx + 1}.* ${t.title}\n      ${t.artist} · ${t.duration}`
    ),
    '',
    `Balas angka *1–${tracks.length}* untuk langsung kirim MP3.`,
    'Ketik *kembali* untuk daftar artis atau *batal* untuk keluar.',
  ];
  return section('Pilih Lagu MP3', lines);
}

function buildTrackResultPayload(track, mp3Buf, note) {
  const fileName = sanitizeFileName(`${track.artist} - ${track.title}.mp3`, 'mp3');
  const caption = section('MP3 Siap Diputar', [
    `• *Judul*  : ${track.title}`,
    `• *Artis*  : ${track.artist}`,
    `• *Durasi* : ${track.duration}`,
    `• *Sumber* : ${note}`,
    `• *Ukuran* : ${(mp3Buf.length / (1024 * 1024)).toFixed(2)} MB`,
  ]);
  return {
    text: caption,
    media: {
      type: 'audio',
      buffer: mp3Buf,
      mimeType: 'audio/mpeg',
      fileName,
      caption,
      ptt: false,
    },
    data: { title: track.title, artist: track.artist, source: note },
  };
}

function findCuratedArtist(input, { exactOnly = false } = {}) {
  const clean = String(input || '').trim().toLowerCase().replace(/^\.+/, '');
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    const idx = Number(clean) - 1;
    return CURATED_ARTISTS[idx] || null;
  }
  const exact = CURATED_ARTISTS.find(
    (a) =>
      a.key === clean ||
      a.name.toLowerCase().replace(/^\.+/, '') === clean
  );
  if (exact || exactOnly) return exact || null;
  return (
    CURATED_ARTISTS.find(
      (a) => a.key.includes(clean) || clean.includes(a.key)
    ) || null
  );
}

async function handleSessionReply({ text, chatId, senderNumber, prefix = '.' }) {
  const session = getSession(chatId, senderNumber);
  if (!session) return { handled: false };

  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();

  if (lower === 'batal' || lower === 'cancel' || lower === '0') {
    clearSession(chatId, senderNumber);
    return { handled: true, text: 'Menu musik ditutup.' };
  }

  if (session.stage === 'artists') {
    const artist = findCuratedArtist(raw);
    const searchQuery = artist ? artist.query : null;
    if (!searchQuery) return { handled: false };

    const label = artist.name;
    const tracks = await searchTracks(searchQuery, 8);
    setSession(chatId, senderNumber, { stage: 'tracks', label, tracks });
    return { handled: true, text: buildTrackListText(label, tracks) };
  }

  if (session.stage === 'tracks') {
    if (lower === 'kembali' || lower === 'back' || lower === 'menu') {
      setSession(chatId, senderNumber, { stage: 'artists' });
      return { handled: true, text: buildArtistMenuText(prefix) };
    }
    if (!/^\d+$/.test(lower)) return { handled: false };
    const idx = Number(lower) - 1;
    const track = session.tracks?.[idx];
    if (!track) {
      return {
        handled: true,
        text: `Pilih angka antara *1* sampai *${session.tracks?.length || 0}*, atau ketik *batal*.`,
      };
    }
    const { buffer, note } = await fetchTrackMp3(track);
    clearSession(chatId, senderNumber);
    return { handled: true, ...buildTrackResultPayload(track, buffer, note) };
  }

  return { handled: false };
}

module.exports = {
  name: 'music',
  description: 'Request & kirim MP3 musik langsung di WhatsApp: menu artis (Hindia, Panasea, The Jeblogs, dll.) atau pencarian bebas.',
  command: ['musik', 'music', 'mp3', 'lagu'],
  alias: ['song', 'carilagu'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    musik: '`.musik` (daftar artis) atau `.musik <judul lagu/band>`',
    mp3: '`.mp3 <judul lagu/band>` (langsung kirim audio MP3)',
    lagu: '`.lagu cari <judul>` (tampilkan 8 pilihan lagu)',
  },
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  searchTracks,
  fetchTrackMp3,
  async execute(ctx) {
    const { args, text, prefix, chatId, senderNumber } = ctx;
    const raw = String(text || '').trim();

    // No arguments -> show interactive curated artist list
    if (!raw) {
      setSession(chatId, senderNumber, { stage: 'artists' });
      return buildArtistMenuText(prefix);
    }

    const first = String(args[0] || '').toLowerCase();
    const rest = args.slice(1).join(' ').trim();

    // .musik cari <query> -> numbered search picker
    if ((first === 'cari' || first === 'search' || first === 'list') && rest) {
      try {
        const tracks = await searchTracks(rest, 8);
        setSession(chatId, senderNumber, { stage: 'tracks', label: rest, tracks });
        return buildTrackListText(rest, tracks);
      } catch (err) {
        return section('Musik Tidak Ditemukan', err.message);
      }
    }

    // If user typed just a curated artist name (e.g. ".mp3 Hindia", ".musik The Jeblogs", ".mp3 Panasea") -> show track list!
    const matchedArtist = findCuratedArtist(raw, { exactOnly: true });
    if (matchedArtist && !/^\d+$/.test(raw)) {
      try {
        const tracks = await searchTracks(matchedArtist.query, 8);
        setSession(chatId, senderNumber, { stage: 'tracks', label: matchedArtist.name, tracks });
        return buildTrackListText(matchedArtist.name, tracks);
      } catch (err) {
        return section('Musik Tidak Ditemukan', err.message);
      }
    }

    // Universal direct request (.mp3 <judul lagu / band>) -> immediately download & send MP3!
    try {
      const tracks = await searchTracks(raw, 4);
      const best = tracks[0];
      const { buffer, note } = await fetchTrackMp3(best);
      return buildTrackResultPayload(best, buffer, note);
    } catch (err) {
      return section('Gagal Mengirim MP3', [
        err.message,
        '',
        `Coba cari opsi lain dengan \`${prefix}musik cari ${raw}\` atau buka daftar artis dengan \`${prefix}musik\`.`,
      ]);
    }
  },
};
