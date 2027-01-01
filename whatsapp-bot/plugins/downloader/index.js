'use strict';

/**
 * plugins/downloader/index.js — Neara Modular Downloader Engine Plugin
 * Commands: .play, .ytmp3, .ytmp4, .tiktok (.tt), .ttsearch, .instagram (.ig), .facebook (.fb),
 *           .pinterest (.pin), .mediafire (.mf), .twitter (.tw, .x)
 * Features universal numbered preview grid + numeric 1-10 reply selection for Pinterest & TikTok search!
 */

const youtubeAdapter = require('./adapters/youtube');
const tiktokAdapter = require('./adapters/tiktok');
const pinterestAdapter = require('./adapters/pinterest');
const { processDownload } = require('./processor');
const { formatSuccess, formatError, formatSearchInfo } = require('./utils/formatter');
const { getRuntimeConfig, MANUAL_WEB_REFERENCES } = require('./config');
const { fetchBuffer } = require('../../lib/httpSafe');
const { sanitizeFileName } = require('./validator');
const {
  setSession,
  updateSession,
  getSession,
  hasActiveSession,
  getSessionUpdatedAt,
  clearSession,
  parseSelectionInput,
} = require('./utils/searchSession');
const { buildSearchContactSheet, ensureJpegBuffer } = require('./utils/contactSheet');
const { fetchLyrics } = require('./utils/lyrics');

const PLAY_VERSION_VARIANTS = ['acoustic', 'live', 'cover', 'sped up', 'slowed', 'remix'];
const AUTO_DL_URL_RE =
  /^(?:https?:\/\/)?(?:www\.|m\.|vt\.|vm\.|t\.|music\.)?(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|twitter\.com|x\.com|pinterest\.com|pin\.it)\/\S+$/i;

function detectAutoDownloadUrl(text) {
  const s = String(text || '').trim();
  if (!s || /\s/.test(s)) return null;
  if (!AUTO_DL_URL_RE.test(s)) return null;
  const url = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  const lower = url.toLowerCase();
  if (lower.includes('tiktok.com')) return { url, platform: 'tiktok', label: 'TikTok' };
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return { url, platform: 'youtube', label: 'YouTube' };
  if (lower.includes('instagram.com') || lower.includes('instagr.am')) return { url, platform: 'instagram', label: 'Instagram' };
  if (lower.includes('facebook.com') || lower.includes('fb.watch')) return { url, platform: 'facebook', label: 'Facebook' };
  if (lower.includes('pinterest.com') || lower.includes('pin.it')) return { url, platform: 'pinterest', label: 'Pinterest' };
  if (lower.includes('twitter.com') || lower.includes('x.com')) return { url, platform: 'twitter', label: 'Twitter/X' };
  return null;
}

function openAutoDownloadOffer({ url, platform, label, chatId, senderNumber }) {
  setSession(chatId, senderNumber, {
    platform: 'autodl',
    url,
    targetPlatform: platform,
    targetLabel: label,
    items: [{ url, title: label }],
  });
  const isPin = platform === 'pinterest';
  const isTikTok = platform === 'tiktok';
  return {
    handled: true,
    text: [
      `🔗 *Link ${label} terdeteksi!*`,
      isPin
        ? 'Balas *foto* / *unduh* untuk mengambil media, atau *batal* untuk mengabaikan.'
        : isTikTok
          ? 'Balas *video* / *foto* untuk mengunduh media, *mp3* untuk audio, atau *batal* untuk mengabaikan.'
          : 'Balas *video* (MP4) atau *mp3* (audio), atau *batal* untuk mengabaikan.',
    ].join('\n'),
    buttons: isPin
      ? [{ label: 'Unduh', command: 'unduh' }, { label: 'Batal', command: 'batal' }]
      : isTikTok
        ? [{ label: 'Video / Foto', command: 'unduh' }, { label: 'Audio MP3', command: 'mp3' }, { label: 'Batal', command: 'batal' }]
        : [{ label: 'Video MP4', command: 'video' }, { label: 'Audio MP3', command: 'mp3' }, { label: 'Batal', command: 'batal' }],
  };
}

function formatLyricsReply(res) {
  const maxLen = 3500;
  const body = res.lyrics.length > maxLen ? `${res.lyrics.slice(0, maxLen)}\n\n_(lirik dipotong karena terlalu panjang)_` : res.lyrics;
  return [
    `「 NEARA LIRIK 」`,
    `Judul  : *${res.title}*`,
    `Artis  : ${res.artist}${res.album ? ` (${res.album})` : ''}`,
    `Sumber : ${res.source}`,
    '',
    body,
  ].join('\n');
}

const COMMAND_PLATFORM_MAP = {
  ytmp3: { platform: 'youtube', mode: 'audio', label: 'YouTube' },
  ytmp4: { platform: 'youtube', mode: 'video', label: 'YouTube' },
  yt: { platform: 'youtube', mode: 'video', label: 'YouTube' },
  tiktok: { platform: 'tiktok', mode: 'auto', label: 'TikTok' },
  tt: { platform: 'tiktok', mode: 'auto', label: 'TikTok' },
  instagram: { platform: 'instagram', mode: 'video', label: 'Instagram' },
  ig: { platform: 'instagram', mode: 'video', label: 'Instagram' },
  facebook: { platform: 'facebook', mode: 'video', label: 'Facebook' },
  fb: { platform: 'facebook', mode: 'video', label: 'Facebook' },
  pinterest: { platform: 'pinterest', mode: 'auto', label: 'Pinterest' },
  pin: { platform: 'pinterest', mode: 'auto', label: 'Pinterest' },
  mediafire: { platform: 'mediafire', mode: 'document', label: 'MediaFire' },
  mf: { platform: 'mediafire', mode: 'document', label: 'MediaFire' },
  twitter: { platform: 'twitter', mode: 'video', label: 'Twitter/X' },
  tw: { platform: 'twitter', mode: 'video', label: 'Twitter/X' },
  x: { platform: 'twitter', mode: 'video', label: 'Twitter/X' },
};

const KNOWN_URL_HOST_RE =
  /^(?:www\.|m\.|vt\.|vm\.|t\.|music\.)?(?:youtube\.com|youtu\.be|tiktok\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|fb\.gg|twitter\.com|x\.com|t\.co|pinterest\.com|pin\.it|mediafire\.com)\/\S+/i;

function normalizePossibleUrl(input) {
  const s = String(input || '')
    .trim()
    .replace(/^[<("']+|[>)"',]+$/g, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (KNOWN_URL_HOST_RE.test(s)) return `https://${s}`;
  return s;
}

function looksLikeUrl(input) {
  return /^https?:\/\/[^\s/$.?#].\S*$/i.test(normalizePossibleUrl(input));
}

function extractUrlFromInput(args, text) {
  const tokens = Array.isArray(args) && args.length > 0 ? args : String(text || '').trim().split(/\s+/);
  for (const token of tokens) {
    const candidate = normalizePossibleUrl(token);
    if (looksLikeUrl(candidate)) return candidate;
  }
  const inlineMatch = String(text || '').match(
    /(?:https?:\/\/|(?:www\.|m\.|vt\.|vm\.|t\.|music\.)?(?:youtube\.com|youtu\.be|tiktok\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|fb\.gg|twitter\.com|x\.com|t\.co|pinterest\.com|pin\.it|mediafire\.com)\/)\S+/i
  );
  if (inlineMatch) {
    const candidate = normalizePossibleUrl(inlineMatch[0]);
    if (looksLikeUrl(candidate)) return candidate;
  }
  return '';
}

function buildNumberedSearchText(platformLabel, query, items, page = 1) {
  const lines = [
    `「 NEARA ${platformLabel.toUpperCase()} SEARCH 」`,
    `Kata kunci : ${query}`,
    `Halaman    : ${page} (${items.length} pilihan baru)`,
    '',
  ];
  items.forEach((item, idx) => {
    const title = String(item.title || 'Media').replace(/\s+/g, ' ').trim().slice(0, 65);
    const meta = item.subtitle ? `\n   ${item.subtitle}` : '';
    lines.push(`${idx + 1}. ${title}${meta}`);
  });
  lines.push(
    '',
    `Ketik angka *1* sampai *${items.length}* untuk mengunduh pilihanmu.`,
    'Ketik *lainnya* untuk menampilkan hasil lain yang berbeda.',
    'Ketik *batal* (atau *0*) untuk menutup pilihan.'
  );
  return lines.join('\n');
}

function buildSelectionButtons(count) {
  const buttons = [];
  for (let i = 1; i <= Math.min(count, 10); i++) {
    buttons.push({ label: String(i), command: String(i) });
  }
  buttons.push({ label: 'Lainnya', command: 'lainnya' });
  return buttons;
}

function getKeysForItem(platform, item) {
  if (platform === 'pinterest' && typeof pinterestAdapter.itemKeys === 'function') {
    return pinterestAdapter.itemKeys(item);
  }
  if (platform === 'tiktok' && typeof tiktokAdapter.tiktokItemKeys === 'function') {
    return tiktokAdapter.tiktokItemKeys(item);
  }
  const out = [];
  if (item?.id) out.push(`id:${item.id}`);
  if (item?.imageUrl) out.push(`url:${String(item.imageUrl).toLowerCase()}`);
  if (item?.url) out.push(`url:${String(item.url).toLowerCase()}`);
  return out;
}

function mapPinterestItems(pins) {
  return pins.map((p) => ({
    ...p,
    subtitle: p.board ? `Board: ${p.board}` : 'Pinterest',
    imageUrl: p.imageUrl,
  }));
}

function mapTikTokItems(videos) {
  return videos.map((v) => ({
    ...v,
    subtitle: `@${v.author} · ${
      v.isPhoto ? `Foto (${v.images?.length || 1} slide)` : v.duration ? `${v.duration}s` : 'video'
    }${v.views ? ` · ${v.views.toLocaleString('id-ID')} views` : ''}`,
    imageUrl: v.coverUrl,
  }));
}

async function runInteractiveSearch({
  platform,
  platformLabel,
  query,
  items,
  ctx,
  page = 1,
  seenKeys = [],
  pool = [],
  variantOffset = 0,
  cursorState = null,
}) {
  const { chatId, senderNumber } = ctx;
  const mergedSeen = new Set(seenKeys instanceof Set ? seenKeys : seenKeys);
  for (const item of items) {
    for (const k of getKeysForItem(platform, item)) {
      mergedSeen.add(k);
    }
  }

  const sessionPayload = {
    platform,
    query,
    items,
    page,
    seenKeys: [...mergedSeen],
    pool,
    variantOffset,
    cursorState,
  };

  if (page > 1 && getSession(chatId, senderNumber)) {
    updateSession(chatId, senderNumber, sessionPayload);
  } else {
    setSession(chatId, senderNumber, sessionPayload);
  }

  const listText = buildNumberedSearchText(platformLabel, query, items, page);
  const buttons = buildSelectionButtons(items.length);

  // Build universal numbered thumbnail contact-sheet JPEG (works on ALL WhatsApp clients: Android, iOS, Web, Desktop)
  let media = null;
  try {
    const gridBuf = await buildSearchContactSheet({
      platformLabel: page > 1 ? `${platformLabel} #${page}` : platformLabel,
      query,
      items,
    });
    if (gridBuf && gridBuf.length > 500) {
      media = {
        type: 'image',
        buffer: gridBuf,
        mimeType: 'image/jpeg',
        fileName: `${platform}-search-p${page}.jpg`,
        caption: listText,
      };
    }
  } catch {
    media = null;
  }

  return {
    text: listText,
    media,
    buttons,
    data: { platform, query, page, count: items.length, contactSheet: Boolean(media) },
  };
}

/**
 * Handle numeric reply (1..10), pagination ("lainnya"), or cancel (0/batal)
 * after .pin <query> or .tiktok <query> / .ttsearch <query>.
 */
async function handleSessionReply({ text, chatId, senderNumber, role }) {
  const session = getSession(chatId, senderNumber);
  if (!session) return { handled: false };

  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();

  // Auto-download offer session (bare URL detected in chat)
  if (session.platform === 'autodl') {
    if (['batal', 'cancel', '0', 'no', 'skip', 'tidak'].includes(lower)) {
      clearSession(chatId, senderNumber);
      return { handled: true, text: 'Auto-download dibatalkan.' };
    }
    let mode = null;
    if (['video', 'mp4', 'vid', 'unduh', 'download', 'foto', 'gambar', 'slide', 'ya', 'yes', '1'].includes(lower)) {
      mode = session.targetPlatform === 'pinterest' || session.targetPlatform === 'tiktok' ? 'auto' : 'video';
    } else if (['mp3', 'audio', 'lagu', 'musik', 'sound', '2'].includes(lower)) {
      mode = 'audio';
    }
    if (!mode) return { handled: false };
    clearSession(chatId, senderNumber);
    const result = await processDownload({
      url: session.url,
      expectedPlatform: session.targetPlatform,
      mode,
      senderNumber,
      role,
    });
    const caption = formatSuccess({
      platform: result.platform,
      title: result.title,
      mimeType: result.mimeType,
      fileName: result.fileName,
      type: result.type,
      sizeBytes: result.sizeBytes,
      provider: result.provider,
      slideCount: result.slideCount,
      totalSlides: result.totalSlides,
    });
    return {
      handled: true,
      text: caption,
      media: {
        type: result.type,
        buffer: result.buffer,
        mimeType: result.mimeType,
        fileName: result.fileName,
        caption,
        ...(result.type === 'audio' ? { ptt: false } : {}),
      },
      ...(Array.isArray(result.extraMedia) && result.extraMedia.length > 0 ? { extraMedia: result.extraMedia } : {}),
      data: { platform: result.platform, autoDownload: true, mode },
    };
  }

  // .play interactive follow-up ("lirik", "lainnya" alternate versions, or pick "1..6")
  if (session.platform === 'play') {
    if (['batal', 'cancel', '0'].includes(lower)) {
      clearSession(chatId, senderNumber);
      return { handled: true, text: 'Pilihan lagu ditutup.' };
    }
    if (['lirik', 'lyrics', 'lyric'].includes(lower)) {
      const lyr = await fetchLyrics(session.query || session.title);
      if (!lyr) {
        return { handled: true, text: `Lirik untuk *"${session.title || session.query}"* belum ditemukan.` };
      }
      return { handled: true, text: formatLyricsReply(lyr) };
    }
    if (['lainnya', 'lagi', 'more', 'next', 'versi'].includes(lower)) {
      const musicMod = require('../entertainment/music');
      const offset = Number(session.versionOffset || 0);
      const variant = PLAY_VERSION_VARIANTS[offset % PLAY_VERSION_VARIANTS.length];
      const searchQ = `${session.query} ${variant}`;
      let altTracks = [];
      try {
        altTracks = await musicMod.searchTracks(searchQ, 6);
      } catch {
        altTracks = [];
      }
      if (!altTracks.length) {
        altTracks = await musicMod.searchTracks(session.query, 6);
      }
      if (!altTracks.length) {
        return { handled: true, text: `Belum ada versi lain untuk *"${session.query}"*.` };
      }
      updateSession(chatId, senderNumber, {
        tracks: altTracks,
        items: altTracks,
        versionOffset: offset + 1,
      });
      const lines = [
        `「 VERSI LAIN: ${String(session.query).toUpperCase()} (${variant.toUpperCase()}) 」`,
        '',
        ...altTracks.map((t, i) => `${i + 1}. ${t.title}\n   ${t.artist} · ${t.duration}`),
        '',
        `Balas *1–${altTracks.length}* untuk putar versi ini.`,
        'Ketik *lainnya* untuk versi lain, *lirik* untuk teks lagu, atau *batal*.',
      ];
      return {
        handled: true,
        text: lines.join('\n'),
        buttons: [
          ...altTracks.slice(0, 4).map((_, i) => ({ label: String(i + 1), command: String(i + 1) })),
          { label: 'Lainnya', command: 'lainnya' },
          { label: 'Lirik', command: 'lirik' },
        ],
      };
    }
    if (/^\d+$/.test(lower) && Array.isArray(session.tracks) && session.tracks.length > 0) {
      const idx = Number(lower) - 1;
      const track = session.tracks[idx];
      if (!track) return { handled: true, text: `Pilih angka *1* sampai *${session.tracks.length}*.` };
      const musicMod = require('../entertainment/music');
      const { buffer, note } = await musicMod.fetchTrackMp3(track);
      const safeTitle = `${track.artist} - ${track.title}`;
      const fileName = sanitizeFileName(`${safeTitle}.mp3`, 'mp3');
      const caption = formatSuccess({
        platform: 'youtube',
        title: safeTitle,
        mimeType: 'audio/mpeg',
        fileName,
        type: 'audio',
        sizeBytes: buffer.length,
        provider: note,
      });
      updateSession(chatId, senderNumber, { title: safeTitle });
      return {
        handled: true,
        text: `${caption}\n\n_Ketik *lirik* untuk lirik lagu atau *lainnya* untuk versi lain._`,
        media: {
          type: 'audio',
          buffer,
          mimeType: 'audio/mpeg',
          fileName,
          caption,
          ptt: false,
        },
      };
    }
    return { handled: false };
  }

  if (!Array.isArray(session.items) || session.items.length === 0) {
    return { handled: false };
  }

  const parsed = parseSelectionInput(text, session.items.length);
  if (!parsed) return { handled: false };

  if (parsed.action === 'cancel') {
    clearSession(chatId, senderNumber);
    return {
      handled: true,
      text: `Pencarian ${session.platform === 'pinterest' ? 'Pinterest' : 'TikTok'} dibatalkan.`,
    };
  }

  if (parsed.action === 'more') {
    const seenSet = new Set(session.seenKeys || []);
    const nextPage = (Number(session.page) || 1) + 1;

    if (session.platform === 'pinterest') {
      const res = await pinterestAdapter.searchMore(session.query, {
        limit: 10,
        excludeKeys: seenSet,
        pool: session.pool || [],
        variantOffset: session.variantOffset || 0,
      });
      if (!res.items || res.items.length === 0) {
        return {
          handled: true,
          text: `Tidak ada hasil Pinterest baru lainnya untuk *"${session.query}"*. Semua hasil yang tersedia sudah ditampilkan. Coba kata kunci lain!`,
        };
      }
      const mapped = mapPinterestItems(res.items);
      const rendered = await runInteractiveSearch({
        platform: 'pinterest',
        platformLabel: 'Pinterest',
        query: session.query,
        items: mapped,
        ctx: { chatId, senderNumber },
        page: nextPage,
        seenKeys: seenSet,
        pool: res.pool,
        variantOffset: res.nextVariantOffset,
      });
      return { handled: true, ...rendered };
    }

    if (session.platform === 'tiktok') {
      const res = await tiktokAdapter.searchMore(session.query, {
        limit: 10,
        excludeKeys: seenSet,
        pool: session.pool || [],
        cursorState: session.cursorState || null,
      });
      if (!res.items || res.items.length === 0) {
        return {
          handled: true,
          text: `Tidak ada video TikTok baru lainnya untuk *"${session.query}"*. Semua hasil yang tersedia sudah ditampilkan. Coba kata kunci lain!`,
        };
      }
      const mapped = mapTikTokItems(res.items);
      const rendered = await runInteractiveSearch({
        platform: 'tiktok',
        platformLabel: 'TikTok',
        query: session.query,
        items: mapped,
        ctx: { chatId, senderNumber },
        page: nextPage,
        seenKeys: seenSet,
        pool: res.pool,
        cursorState: res.cursorState,
      });
      return { handled: true, ...rendered };
    }

    return { handled: false };
  }

  const chosen = session.items[parsed.index];
  const runtime = getRuntimeConfig();

  if (session.platform === 'pinterest') {
    let dl = null;
    const candidates = [chosen.imageUrl];
    if (/\/originals\//i.test(chosen.imageUrl)) {
      candidates.push(chosen.imageUrl.replace('/originals/', '/736x/'));
    }
    let lastErr = null;
    for (const candidateUrl of candidates) {
      try {
        const res = await fetchBuffer(candidateUrl, {
          timeoutMs: runtime.timeoutMs,
          maxBytes: runtime.maxBytes,
        });
        if (!res.contentType.includes('text/html') && res.buffer.length >= 500) {
          dl = res;
          break;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    if (!dl) {
      throw new Error(
        `Gambar Pinterest yang dipilih tidak dapat diunduh${lastErr ? ` (${lastErr.message})` : ''}. Silakan pilih nomor lain.`
      );
    }
    const cleanMime = String(dl.contentType || '').split(';')[0].trim().toLowerCase();
    const isGif = chosen.isGif || cleanMime.includes('gif');
    let outBuf = dl.buffer;
    let outMime = cleanMime || (isGif ? 'image/gif' : 'image/jpeg');
    let ext = isGif ? 'gif' : dl.contentType.includes('png') ? 'png' : 'jpg';

    // Convert WebP (common on Pinterest originals) to universal JPEG so all WhatsApp clients render it as a photo
    if (!isGif && (dl.contentType.includes('webp') || /\.webp(\?|$)/i.test(chosen.imageUrl))) {
      try {
        outBuf = await ensureJpegBuffer(dl.buffer);
        outMime = 'image/jpeg';
        ext = 'jpg';
      } catch {
        // Keep original buffer if conversion fails
      }
    }

    const caption = formatSuccess({
      platform: 'pinterest',
      title: chosen.title,
      mimeType: outMime,
      fileName: `pinterest-${parsed.index + 1}.${ext}`,
      type: 'image',
      sizeBytes: outBuf.length,
      provider: 'Pinterest Search',
    });
    return {
      handled: true,
      text: caption,
      media: {
        type: 'image',
        buffer: outBuf,
        mimeType: outMime,
        fileName: sanitizeFileName(`pinterest-${parsed.index + 1}.${ext}`, ext),
        caption,
      },
      data: { platform: 'pinterest', index: parsed.index + 1, title: chosen.title },
    };
  }

  if (session.platform === 'tiktok') {
    // Prefer direct playUrl for non-photo videos from search result, otherwise route through full downloader pipeline
    if (chosen.playUrl && !chosen.isPhoto) {
      try {
        const dl = await fetchBuffer(chosen.playUrl, {
          timeoutMs: runtime.timeoutMs,
          maxBytes: runtime.maxBytes,
        });
        if (!dl.contentType.includes('text/html') && !dl.contentType.startsWith('audio/') && dl.buffer.length > 1000) {
          const caption = formatSuccess({
            platform: 'tiktok',
            title: chosen.title,
            mimeType: 'video/mp4',
            fileName: `tiktok-${chosen.id || parsed.index + 1}.mp4`,
            type: 'video',
            sizeBytes: dl.buffer.length,
            provider: 'TikTok Search (TikWM)',
          });
          return {
            handled: true,
            text: caption,
            media: {
              type: 'video',
              buffer: dl.buffer,
              mimeType: 'video/mp4',
              fileName: sanitizeFileName(`tiktok-${chosen.id || parsed.index + 1}.mp4`, 'mp4'),
              caption,
            },
            data: { platform: 'tiktok', index: parsed.index + 1, title: chosen.title },
          };
        }
      } catch {
        // Fallback below via chosen.url
      }
    }

    if (chosen.url) {
      const result = await processDownload({
        url: chosen.url,
        expectedPlatform: 'tiktok',
        mode: 'auto',
        senderNumber,
        role,
      });
      const caption = formatSuccess({
        platform: 'tiktok',
        title: result.title || chosen.title,
        mimeType: result.mimeType,
        fileName: result.fileName,
        type: result.type,
        sizeBytes: result.sizeBytes,
        provider: result.provider,
        slideCount: result.slideCount,
        totalSlides: result.totalSlides,
      });
      return {
        handled: true,
        text: caption,
        media: {
          type: result.type,
          buffer: result.buffer,
          mimeType: result.mimeType,
          fileName: result.fileName,
          caption,
        },
        ...(Array.isArray(result.extraMedia) && result.extraMedia.length > 0 ? { extraMedia: result.extraMedia } : {}),
        data: { platform: 'tiktok', index: parsed.index + 1, title: chosen.title },
      };
    }

    throw new Error('Media TikTok pilihan tidak lagi tersedia. Silakan pilih nomor lain.');
  }

  return { handled: false };
}

module.exports = {
  name: 'downloader',
  description:
    'Downloader & Search Engine: YouTube, TikTok (search + download), Instagram, Facebook, Pinterest (grid preview 1-10), Twitter/X, dan MediaFire.',
  command: [
    'play',
    'lirik',
    'lyrics',
    'ytmp3',
    'ytmp4',
    'tiktok',
    'ttsearch',
    'instagram',
    'facebook',
    'pinterest',
    'mediafire',
    'twitter',
  ],
  alias: ['tt', 'tiktoksearch', 'ig', 'fb', 'pin', 'mf', 'tw', 'x', 'yt', 'lyric'],
  category: 'Downloader',
  permission: 'public',
  usage: {
    play: '`.play <judul lagu atau video>` (lalu ketik `lirik` atau `lainnya`)',
    lirik: '`.lirik <judul lagu>`',
    ytmp3: '`.ytmp3 <url_youtube>`',
    ytmp4: '`.ytmp4 <url_youtube>`',
    tiktok: '`.tiktok <url_tiktok_video_atau_foto | kata kunci>`',
    ttsearch: '`.ttsearch <kata kunci>`',
    instagram: '`.instagram <url_instagram>`',
    facebook: '`.facebook <url_facebook>`',
    pinterest: '`.pinterest <url_pin atau kata kunci pencarian>`',
    mediafire: '`.mediafire <url_mediafire>`',
    twitter: '`.twitter <url_x_atau_twitter>`',
  },
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  detectAutoDownloadUrl,
  openAutoDownloadOffer,
  async execute(ctx) {
    const { command, args, text, prefix, senderNumber, chatId, role } = ctx;
    const rawFirst = extractUrlFromInput(args, text) || normalizePossibleUrl(args[0] || text || '');
    const hasExtractedUrl = looksLikeUrl(rawFirst);

    // 0. .lirik / .lyrics <judul lagu>
    if (command === 'lirik' || command === 'lyrics' || command === 'lyric') {
      if (!text) {
        return `Gunakan: \`${prefix}lirik <judul lagu atau artis>\`\nContoh: \`${prefix}lirik Hindia Evaluasi\``;
      }
      const lyr = await fetchLyrics(text);
      if (!lyr) {
        return `Maaf, lirik untuk *"${text}"* belum ditemukan. Coba tulis judul + nama artis lebih spesifik.`;
      }
      return formatLyricsReply(lyr);
    }

    // 1. .play <judul atau url> — reliable MP3 delivery on WhatsApp (YouTube + SoundCloud/iTunes fallback)
    if (command === 'play') {
      if (!text) {
        return formatError(
          'youtube',
          `Masukkan judul lagu atau tautan YouTube.\nContoh: \`${prefix}play Hindia Evaluasi\``,
          { showManualRefs: false }
        );
      }

      // Support direct URL passed to .play <url>
      if (hasExtractedUrl) {
        try {
          const result = await processDownload({
            url: rawFirst,
            expectedPlatform: 'youtube',
            mode: 'audio',
            senderNumber,
            role,
          });
          const caption = formatSuccess({
            platform: 'youtube',
            title: result.title,
            mimeType: 'audio/mpeg',
            fileName: sanitizeFileName(`${result.title || 'audio'}.mp3`, 'mp3'),
            type: 'audio',
            sizeBytes: result.sizeBytes,
            provider: result.provider,
          });
          return {
            text: caption,
            media: {
              type: 'audio',
              buffer: result.buffer,
              mimeType: 'audio/mpeg',
              fileName: sanitizeFileName(`${result.title || 'audio'}.mp3`, 'mp3'),
              caption,
              ptt: false,
            },
          };
        } catch (err) {
          return formatError('youtube', err.message, { refKey: 'ytmp3' });
        }
      }

      const tryMusicFallback = async (queryText, displayTitle) => {
        const musicMod = require('../entertainment/music');
        if (typeof musicMod.searchTracks !== 'function' || typeof musicMod.fetchTrackMp3 !== 'function') {
          return null;
        }
        const tracks = await musicMod.searchTracks(queryText, 5);
        for (const track of tracks.slice(0, 4)) {
          try {
            const { buffer, note } = await musicMod.fetchTrackMp3(track);
            if (!buffer || buffer.length < 4096) continue;
            const safeTitle = displayTitle || `${track.artist} - ${track.title}`;
            const fileName = sanitizeFileName(`${safeTitle}.mp3`, 'mp3');
            const caption = formatSuccess({
              platform: 'youtube',
              title: safeTitle,
              mimeType: 'audio/mpeg',
              fileName,
              type: 'audio',
              sizeBytes: buffer.length,
              provider: note,
            });
            return {
              text: caption,
              media: {
                type: 'audio',
                buffer,
                mimeType: 'audio/mpeg',
                fileName,
                caption,
                ptt: false,
              },
            };
          } catch {
            // Try next candidate track
          }
        }
        return null;
      };

      try {
        let info = null;
        try {
          info = await youtubeAdapter.search(text);
        } catch {
          info = null;
        }

        // Primary: Fast SoundCloud / iTunes MP3 using clean user query (typically 3-10s & clean ID3 MP3 for WA)
        try {
          const scRes = await tryMusicFallback(text, info?.title || text);
          if (scRes) {
            setSession(chatId, senderNumber, {
              platform: 'play',
              query: text,
              title: info?.title || text,
              tracks: [],
              items: [{ title: info?.title || text }],
              versionOffset: 0,
            });
            return {
              ...scRes,
              text: `${scRes.text}\n\n_Ketik *lirik* untuk lirik lagu atau *lainnya* untuk versi lain (akustik/cover/live)._`,
              buttons: [
                { label: 'Lirik', command: 'lirik' },
                { label: 'Lainnya', command: 'lainnya' },
              ],
            };
          }
        } catch {
          // Fall through to YouTube SaveFrom audio extraction
        }

        // Fallback: YouTube SaveFrom audio stream -> FFmpeg MP3
        if (info?.url) {
          try {
            const result = await processDownload({
              url: info.url,
              expectedPlatform: 'youtube',
              mode: 'audio',
              senderNumber,
              role,
            });
            const fileName = sanitizeFileName(`${info.title}.mp3`, 'mp3');
            const caption = formatSuccess({
              platform: 'youtube',
              title: info.title,
              mimeType: 'audio/mpeg',
              fileName,
              type: 'audio',
              sizeBytes: result.sizeBytes,
              provider: result.provider,
            });
            return {
              text: caption,
              media: {
                type: 'audio',
                buffer: result.buffer,
                mimeType: 'audio/mpeg',
                fileName,
                caption,
                ptt: false,
              },
            };
          } catch (dlErr) {
            return formatSearchInfo({
              ...info,
              note: `Audio belum bisa diunduh otomatis dari server ini (${dlErr.message}). Putar langsung lewat tautan resmi YouTube di atas.`,
              manualRefs: MANUAL_WEB_REFERENCES.ytmp3,
            });
          }
        }

        return formatError('youtube', `Lagu "${text}" belum ditemukan atau belum bisa diunduh saat ini.`, {
          showManualRefs: false,
        });
      } catch (err) {
        return formatError('youtube', err.message, { showManualRefs: false });
      }
    }

    // 2. .pin / .pinterest <keyword> — numbered contact-sheet search (1..10) + "lainnya" pagination
    if ((command === 'pinterest' || command === 'pin') && text && !hasExtractedUrl) {
      try {
        const res = await pinterestAdapter.searchMore(text, { limit: 10 });
        if (!res.items || res.items.length === 0) {
          return formatError('pinterest', `Tidak ditemukan hasil Pinterest untuk "${text}".`, {
            showManualRefs: false,
          });
        }
        return await runInteractiveSearch({
          platform: 'pinterest',
          platformLabel: 'Pinterest',
          query: text,
          items: mapPinterestItems(res.items),
          ctx,
          page: 1,
          seenKeys: [],
          pool: res.pool,
          variantOffset: res.nextVariantOffset,
        });
      } catch (err) {
        return formatError('pinterest', err.message, { showManualRefs: false });
      }
    }

    // 3. .ttsearch / .tiktoksearch / .tiktok <keyword> — TikTok search (1..10) + "lainnya" pagination
    if (
      command === 'ttsearch' ||
      command === 'tiktoksearch' ||
      ((command === 'tiktok' || command === 'tt') && text && !hasExtractedUrl)
    ) {
      if (!text) {
        return formatError('tiktok', `Masukkan kata kunci pencarian.\nContoh: \`${prefix}ttsearch kucing lucu\``, {
          showManualRefs: false,
        });
      }
      try {
        const res = await tiktokAdapter.searchMore(text, { limit: 10 });
        if (!res.items || res.items.length === 0) {
          return formatError('tiktok', `Tidak ditemukan video TikTok untuk pencarian "${text}".`, {
            showManualRefs: false,
          });
        }
        return await runInteractiveSearch({
          platform: 'tiktok',
          platformLabel: 'TikTok',
          query: text,
          items: mapTikTokItems(res.items),
          ctx,
          page: 1,
          seenKeys: [],
          pool: res.pool,
          cursorState: res.cursorState,
        });
      } catch (err) {
        return formatError('tiktok', err.message, { showManualRefs: false });
      }
    }

    // 4. Platform URL commands (supports both video and photo/slide URLs directly for TikTok/Pinterest)
    const spec = COMMAND_PLATFORM_MAP[command];
    if (!spec) return null;

    if (!rawFirst) {
      const hint =
        spec.platform === 'pinterest'
          ? `Sertakan URL pin atau kata kunci.\nContoh: \`${prefix}pin kucing aesthetic\``
          : spec.platform === 'tiktok'
            ? `Sertakan URL TikTok (video/foto) atau kata kunci.\nContoh:\n• \`${prefix}tiktok https://vt.tiktok.com/...\`\n• \`${prefix}tiktok kucing lucu\``
            : `Sertakan URL ${spec.label}.\nContoh: \`${prefix}${command} <url>\``;
      return formatError(spec.platform, hint, { showManualRefs: false });
    }

    const wantAudio =
      spec.platform === 'tiktok' &&
      Array.isArray(args) &&
      args.some((a) => ['mp3', 'audio'].includes(String(a || '').toLowerCase()));
    const downloadMode = wantAudio ? 'audio' : spec.mode;

    try {
      const result = await processDownload({
        url: rawFirst,
        expectedPlatform: spec.platform,
        mode: downloadMode,
        senderNumber,
        role,
      });
      const caption = formatSuccess({
        platform: result.platform,
        title: result.title,
        mimeType: result.mimeType,
        fileName: result.fileName,
        type: result.type,
        sizeBytes: result.sizeBytes,
        provider: result.provider,
        slideCount: result.slideCount,
        totalSlides: result.totalSlides,
      });
      return {
        text: caption,
        media: {
          type: result.type,
          buffer: result.buffer,
          mimeType: result.mimeType,
          fileName: result.fileName,
          caption,
          ...(result.type === 'audio' ? { ptt: false } : {}),
        },
        ...(Array.isArray(result.extraMedia) && result.extraMedia.length > 0 ? { extraMedia: result.extraMedia } : {}),
        silentTextOnLive: result.type === 'audio',
      };
    } catch (err) {
      const refKey = command === 'ytmp3' ? 'ytmp3' : spec.platform === 'youtube' ? 'ytmp4' : spec.platform;
      return formatError(spec.platform, err.message, { refKey });
    }
  },
};
