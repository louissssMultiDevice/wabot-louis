'use strict';

/**
 * utilities.js — Neara Bot Utilities Suite
 * Commands: .qr, .readqr, .shorturl, .tts, .stt, .weather, .time, .calendar
 * Uses Gemini API server-side for .tts, .stt, and grounded real-time .weather.
 * Local/offline libraries handle .qr, .readqr, .time, and .calendar (.ocr in plugins/ocr.js).
 * .shorturl uses real URL-redirect services (is.gd / tinyurl.com) since redirect hosting requires a web shortener.
 */

const QRCode = require('qrcode');
const jsQR = require('jsqr');
const sharp = require('sharp');
const config = require('../../config');
const { section, kvLines, codeBlock } = require('../../lib/formatter');
const { generateId, parsePipeArgs } = require('../../lib/helpers');
const { getAttachedMedia, downloadMediaBuffer } = require('../../lib/mediaInput');
const { parseAndValidateUrl, fetchJson, fetchText, fetchBuffer } = require('../../lib/httpSafe');
const {
  getGeminiClient,
  getGeminiAudioClient,
  extractSources,
  formatGeminiError,
} = require('../../lib/gemini');

const MAX_MEDIA_BYTES = 12 * 1024 * 1024; // 12 MB for QR/OCR/STT input media

const TIMEZONE_ALIASES = {
  wib: 'Asia/Jakarta',
  jakarta: 'Asia/Jakarta',
  bandung: 'Asia/Jakarta',
  surabaya: 'Asia/Jakarta',
  jogja: 'Asia/Jakarta',
  yogyakarta: 'Asia/Jakarta',
  medan: 'Asia/Jakarta',
  wita: 'Asia/Makassar',
  makassar: 'Asia/Makassar',
  bali: 'Asia/Makassar',
  denpasar: 'Asia/Makassar',
  balikpapan: 'Asia/Makassar',
  wit: 'Asia/Jayapura',
  jayapura: 'Asia/Jayapura',
  ambon: 'Asia/Jayapura',
  singapore: 'Asia/Singapore',
  singapura: 'Asia/Singapore',
  kl: 'Asia/Kuala_Lumpur',
  malaysia: 'Asia/Kuala_Lumpur',
  tokyo: 'Asia/Tokyo',
  jepang: 'Asia/Tokyo',
  japan: 'Asia/Tokyo',
  seoul: 'Asia/Seoul',
  korea: 'Asia/Seoul',
  bangkok: 'Asia/Bangkok',
  dubai: 'Asia/Dubai',
  riyadh: 'Asia/Riyadh',
  mekkah: 'Asia/Riyadh',
  makkah: 'Asia/Riyadh',
  london: 'Europe/London',
  paris: 'Europe/Paris',
  berlin: 'Europe/Berlin',
  amsterdam: 'Europe/Amsterdam',
  utc: 'UTC',
  gmt: 'UTC',
  newyork: 'America/New_York',
  ny: 'America/New_York',
  la: 'America/Los_Angeles',
  sydney: 'Australia/Sydney',
};

const TTS_LANGS = new Map([
  ['id', 'id-ID'],
  ['en', 'en-US'],
  ['ja', 'ja-JP'],
  ['ko', 'ko-KR'],
  ['ar', 'ar-EG'],
  ['zh', 'zh-CN'],
  ['zh-cn', 'zh-CN'],
  ['es', 'es-ES'],
  ['fr', 'fr-FR'],
  ['de', 'de-DE'],
  ['pt', 'pt-BR'],
  ['ru', 'ru-RU'],
  ['hi', 'hi-IN'],
  ['th', 'th-TH'],
  ['vi', 'vi-VN'],
  ['ms', 'ms-MY'],
]);

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function resolveTimezone(input) {
  const raw = String(input || '').trim();
  if (!raw) return 'Asia/Jakarta';
  const compact = raw.toLowerCase().replace(/\s+/g, '');
  if (TIMEZONE_ALIASES[compact]) return TIMEZONE_ALIASES[compact];
  try {
    new Intl.DateTimeFormat('id-ID', { timeZone: raw }).format(new Date());
    return raw;
  } catch {
    return null;
  }
}

function buildCalendarGrid(year, monthIndex, highlightedDays = new Set(), todayDay = null) {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const header = 'Min Sen Sel Rab Kam Jum Sab';
  const lines = [header];
  let row = [];

  for (let i = 0; i < firstDay; i++) {
    row.push('   ');
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const label = String(d).padStart(2, ' ');
    if (d === todayDay) {
      row.push(`${label}*`);
    } else if (highlightedDays.has(d)) {
      row.push(`${label}•`);
    } else {
      row.push(`${label} `);
    }
    if (row.length === 7) {
      lines.push(row.join(' ').trimEnd());
      row = [];
    }
  }
  if (row.length > 0) {
    lines.push(row.join(' ').trimEnd());
  }
  return lines.join('\n');
}

function parseIsoDate(raw) {
  const m = String(raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const test = new Date(Date.UTC(year, month - 1, day));
  if (test.getUTCFullYear() !== year || test.getUTCMonth() !== month - 1 || test.getUTCDate() !== day) {
    return null;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function getTodayJakartaParts() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = fmt.formatToParts(new Date());
  const pick = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  return { year: pick('year'), month: pick('month'), day: pick('day') };
}

async function shortenUrlWithFallback(targetUrl) {
  const errors = [];

  try {
    const api = `https://is.gd/create.php?format=json&url=${encodeURIComponent(targetUrl)}`;
    const { data } = await fetchJson(api, { timeoutMs: 12_000 });
    if (data && typeof data.shorturl === 'string' && data.shorturl.startsWith('https://')) {
      return { shortUrl: data.shorturl, provider: 'is.gd' };
    }
    if (data?.errormessage) errors.push(`is.gd: ${data.errormessage}`);
  } catch (err) {
    errors.push(`is.gd: ${err.message}`);
  }

  try {
    const api = `https://tinyurl.com/api-create.php?url=${encodeURIComponent(targetUrl)}`;
    const { text } = await fetchText(api, { timeoutMs: 12_000 });
    const cleaned = text.trim();
    if (cleaned.startsWith('https://tinyurl.com/')) {
      return { shortUrl: cleaned, provider: 'tinyurl.com' };
    }
    errors.push('tinyurl: respons tidak valid');
  } catch (err) {
    errors.push(`tinyurl: ${err.message}`);
  }

  throw new Error(`Semua layanan pemendek URL sedang tidak tersedia (${errors.join(' | ')}).`);
}

async function generateTtsWithGemini(text, langCode) {
  const cleanText = String(text || '').trim().slice(0, 600);
  if (!cleanText) throw new Error('Teks tidak boleh kosong.');
  const bcp47 = TTS_LANGS.get(langCode) || 'id-ID';

  try {
    const audioAi = getGeminiAudioClient();
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Jelas, natural, ramah, dan artikulasi rapi',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: bcp47,
            voice: 'Kore',
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('Server tidak mengembalikan data audio.');
    }
    return {
      buffer: Buffer.from(audio.data, 'base64'),
      mimeType: audio.mime_type || 'audio/wav',
      ext: 'wav',
      provider: 'Gemini TTS',
    };
  } catch (err) {
    // Free fallback: Google Translate TTS MP3 when Gemini TTS quota is full or unavailable
    try {
      const shortLang = String(langCode || bcp47.split('-')[0] || 'id').toLowerCase().split('-')[0];
      const ttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(cleanText.slice(0, 200))}&tl=${encodeURIComponent(shortLang)}&client=tw-ob`;
      const res = await fetchBuffer(ttsUrl, { timeoutMs: 12_000 });
      if (res?.buffer && res.buffer.length > 500) {
        return {
          buffer: res.buffer,
          mimeType: 'audio/mpeg',
          ext: 'mp3',
          provider: 'Google TTS',
        };
      }
    } catch {
      // Fall through to Gemini formatted error below
    }
    throw new Error(formatGeminiError(err, 'Text-to-Speech (TTS)'));
  }
}

async function transcribeAudioWithGemini(audioBuf, mimeType) {
  try {
    const audioAi = getGeminiAudioClient();
    const safeMime = String(mimeType || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBuf.toString('base64'),
          mime_type: safeMime,
        },
        {
          type: 'text',
          text: 'Transkripsikan audio ini secara akurat sesuai bahasa yang diucapkan. Kembalikan hanya teks transkripsinya saja.',
        },
      ],
      store: false,
    });
    const transcript = String(interaction.output_text || '').trim();
    if (!transcript) {
      throw new Error('Audio tidak berisi ucapan yang dapat dikenali.');
    }
    return transcript;
  } catch (err) {
    throw new Error(formatGeminiError(err, 'Transkripsi Audio (STT)'));
  }
}

const WMO_WEATHER_ID = Object.freeze({
  0: 'Cerah ☀️',
  1: 'Cerah Berawan 🌤️',
  2: 'Berawan Sebagian ⛅',
  3: 'Berawan / Mendung ☁️',
  45: 'Berkabut 🌫️',
  48: 'Kabut Tebal 🌫️',
  51: 'Gerimis Ringan 🌦️',
  53: 'Gerimis Sedang 🌦️',
  55: 'Gerimis Lebat 🌧️',
  56: 'Gerimis Beku Ringan 🌧️',
  57: 'Gerimis Beku Lebat 🌧️',
  61: 'Hujan Ringan 🌦️',
  63: 'Hujan Sedang 🌧️',
  65: 'Hujan Lebat 🌧️',
  66: 'Hujan Beku Ringan 🌧️',
  67: 'Hujan Beku Lebat 🌧️',
  71: 'Salju Ringan 🌨️',
  73: 'Salju Sedang 🌨️',
  75: 'Salju Lebat ❄️',
  77: 'Butiran Salju 🌨️',
  80: 'Hujan Lokal Ringan 🌦️',
  81: 'Hujan Lokal Sedang 🌧️',
  82: 'Hujan Lokal Deras ⛈️',
  85: 'Hujan Salju Ringan 🌨️',
  86: 'Hujan Salju Lebat ❄️',
  95: 'Hujan Petir ⛈️',
  96: 'Badai Petir & Es Ringan ⛈️',
  99: 'Badai Petir & Es Lebat ⛈️',
});

function describeWindDirection(deg) {
  const d = Number(deg);
  if (!Number.isFinite(d)) return '';
  const dirs = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
  return dirs[Math.round((((d % 360) + 360) % 360) / 45) % 8];
}

function formatDayShortId(isoDate) {
  try {
    const dt = new Date(`${isoDate}T12:00:00Z`);
    return dt.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  } catch {
    return isoDate;
  }
}

async function fetchWeatherOpenMeteo(city) {
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=id&format=json`;
  const { data: geo } = await fetchJson(geoUrl, { timeoutMs: 12_000 });
  const loc = Array.isArray(geo?.results) ? geo.results[0] : null;
  if (!loc || !Number.isFinite(Number(loc.latitude)) || !Number.isFinite(Number(loc.longitude))) {
    throw new Error(`Lokasi "${city}" tidak ditemukan.`);
  }

  const wxUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(loc.latitude)}&longitude=${encodeURIComponent(loc.longitude)}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=3`;
  const { data: wx } = await fetchJson(wxUrl, { timeoutMs: 12_000 });
  const cur = wx?.current;
  if (!cur) throw new Error('Data cuaca saat ini tidak tersedia dari Open-Meteo.');

  const locationParts = [loc.name, loc.admin1, loc.country].filter(Boolean);
  const fullLocation = [...new Set(locationParts)].join(', ');
  const condition = WMO_WEATHER_ID[Number(cur.weather_code)] || 'Bervariasi';
  const windDir = describeWindDirection(cur.wind_direction_10m);
  const rainProbToday = Array.isArray(wx?.daily?.precipitation_probability_max)
    ? wx.daily.precipitation_probability_max[0]
    : null;

  const lines = [
    ...kvLines([
      ['Lokasi', fullLocation],
      ['Kondisi', `*${condition}*`],
      ['Suhu', `*${cur.temperature_2m}°C* (terasa ${cur.apparent_temperature}°C)`],
      ['Kelembapan', `${cur.relative_humidity_2m}%`],
      ['Tutupan Awan', `${cur.cloud_cover ?? '-'}%`],
      ['Angin', `${cur.wind_speed_10m} km/j${windDir ? ` (${windDir})` : ''}`],
      ['Curah Hujan', `${cur.precipitation ?? 0} mm${rainProbToday !== null ? ` · peluang ${rainProbToday}%` : ''}`],
    ]),
  ];

  const days = wx?.daily?.time;
  if (Array.isArray(days) && days.length > 0) {
    lines.push('', '*Prakiraan 3 Hari:*');
    for (let i = 0; i < Math.min(3, days.length); i++) {
      const dLabel = i === 0 ? 'Hari ini' : formatDayShortId(days[i]);
      const dCond = WMO_WEATHER_ID[Number(wx.daily.weather_code?.[i])] || '-';
      const tMin = wx.daily.temperature_2m_min?.[i];
      const tMax = wx.daily.temperature_2m_max?.[i];
      const pMax = wx.daily.precipitation_probability_max?.[i];
      lines.push(`• *${dLabel}*: ${dCond} · ${tMin}°–${tMax}°C${pMax !== undefined && pMax !== null ? ` · hujan ${pMax}%` : ''}`);
    }
  }

  return {
    text: lines.join('\n'),
    sources: [{ title: 'Open-Meteo Real-Time', url: 'https://open-meteo.com/' }],
  };
}

async function fetchWeatherWttr(city) {
  const { data } = await fetchJson(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
    timeoutMs: 12_000,
    headers: { 'Accept-Language': 'id,en;q=0.8' },
  });
  const cur = data?.current_condition?.[0];
  if (!cur) throw new Error('Data cuaca wttr.in tidak tersedia.');
  const area = data?.nearest_area?.[0];
  const areaName = [
    area?.areaName?.[0]?.value,
    area?.region?.[0]?.value,
    area?.country?.[0]?.value,
  ]
    .filter(Boolean)
    .join(', ') || city;
  const desc = cur.lang_id?.[0]?.value || cur.weatherDesc?.[0]?.value || '-';
  const today = data?.weather?.[0];

  const lines = [
    ...kvLines([
      ['Lokasi', areaName],
      ['Kondisi', `*${desc}*`],
      ['Suhu', `*${cur.temp_C}°C* (terasa ${cur.FeelsLikeC}°C)`],
      ['Kelembapan', `${cur.humidity}%`],
      ['Tutupan Awan', `${cur.cloudcover ?? '-'}%`],
      ['Angin', `${cur.windspeedKmph} km/j (${cur.winddir16Point || '-'})`],
      ['Curah Hujan', `${cur.precipMM ?? 0} mm`],
      ...(today ? [['Rentang Hari Ini', `${today.mintempC}°–${today.maxtempC}°C`]] : []),
    ]),
  ];

  return {
    text: lines.join('\n'),
    sources: [{ title: 'wttr.in Weather', url: `https://wttr.in/${encodeURIComponent(city)}` }],
  };
}

async function fetchWeatherWithGemini(city) {
  const cleanCity = String(city || '').trim().slice(0, 80);
  if (!cleanCity) throw new Error('Nama kota tidak boleh kosong.');
  const errors = [];

  // 1. Primary: Open-Meteo (real-time, free, no API key / quota)
  try {
    return await fetchWeatherOpenMeteo(cleanCity);
  } catch (err) {
    errors.push(`Open-Meteo: ${err.message}`);
  }

  // 2. Fallback 1: wttr.in (free, no API key / quota)
  try {
    return await fetchWeatherWttr(cleanCity);
  } catch (err) {
    errors.push(`wttr.in: ${err.message}`);
  }

  // 3. Fallback 2: Gemini + Google Search Grounding (only when configured)
  try {
    const ai = getGeminiClient();
    const todayWib = new Date().toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const interaction = await ai.interactions.create({
      model: config.ai.model || 'gemini-helium',
      input:
        `Berikan laporan cuaca real-time saat ini (${todayWib}) untuk lokasi: "${cleanCity}". ` +
        `Tulis secara ringkas dan rapi dalam Bahasa Indonesia mencakup: lokasi lengkap, kondisi cuaca, suhu (°C), terasa seperti, kelembapan (%), kecepatan angin, dan perkiraan hujan hari ini. Jangan mengarang angka jika tidak ditemukan di hasil pencarian.`,
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    const text = String(interaction.output_text || '').trim();
    if (!text) {
      throw new Error(`Informasi cuaca untuk "${cleanCity}" belum tersedia.`);
    }
    const sources = extractSources(interaction);
    return { text, sources };
  } catch (err) {
    errors.push(formatGeminiError(err, 'Gemini Weather'));
  }

  throw new Error(`Gagal mengambil cuaca untuk "${cleanCity}" (${errors.join(' | ')}).`);
}

async function decodeQrFromImage(imgBuf) {
  const attempts = [null, 1024, 600];
  for (const targetSize of attempts) {
    let pipe = sharp(imgBuf).ensureAlpha();
    if (targetSize) {
      pipe = pipe.resize(targetSize, targetSize, { fit: 'inside', withoutEnlargement: false });
    }
    const { data, info } = await pipe.raw().toBuffer({ resolveWithObject: true });
    const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (decoded && decoded.data) {
      return decoded.data;
    }
  }
  return null;
}

module.exports = {
  name: 'utilities',
  description:
    'Utilitas harian: QR Code, pembaca QR, pemendek URL, TTS, STT, cuaca real-time (Gemini), waktu dunia, dan kalender jadwal.',
  command: ['qr', 'readqr', 'shorturl', 'tts', 'stt', 'weather', 'time', 'calendar'],
  alias: ['qrcode', 'scanqr', 'short', 'cuaca', 'waktu', 'jam', 'kalender', 'jadwal'],
  category: 'Utilities',
  permission: 'public',
  async execute(ctx) {
    const { command, args, text, prefix, rawMessage, db, senderNumber, role } = ctx;

    // 1. .qr <teks atau URL> (offline)
    if (command === 'qr' || command === 'qrcode') {
      if (!text) {
        return section('Pembuat QR Code', [
          `Gunakan: \`${prefix}qr <teks atau URL>\``,
          `Contoh: \`${prefix}qr https://example.com\``,
        ]);
      }
      if (text.length > 1000) {
        return 'Teks QR Code terlalu panjang (maksimal 1.000 karakter).';
      }
      const qrBuffer = await QRCode.toBuffer(text, {
        type: 'png',
        width: 560,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      const caption = section('QR Code Siap', [
        `Isi: ${text.length > 140 ? text.slice(0, 140) + '...' : text}`,
      ]);
      return {
        text: caption,
        media: {
          type: 'image',
          buffer: qrBuffer,
          mimeType: 'image/png',
          fileName: `${generateId('QR')}.png`,
          caption,
        },
      };
    }

    // 2. .readqr (offline via sharp + jsQR)
    if (command === 'readqr' || command === 'scanqr') {
      const media = getAttachedMedia(rawMessage, ['image']);
      if (!media) {
        return `Kirim atau balas gambar berisi QR Code dengan perintah *${prefix}readqr*.`;
      }
      const imgBuf = await downloadMediaBuffer(media, MAX_MEDIA_BYTES);
      const decoded = await decodeQrFromImage(imgBuf);
      if (!decoded) {
        return 'QR Code tidak terdeteksi pada gambar. Pastikan QR Code terlihat jelas, tidak terpotong, dan cukup pencahayaan.';
      }
      return section('Hasil Baca QR Code', [decoded]);
    }

    // 3. .shorturl <url> (real HTTP redirect service)
    if (command === 'shorturl' || command === 'short') {
      if (!text) {
        return section('Pemendek URL', [
          `Gunakan: \`${prefix}shorturl <url>\``,
          `Contoh: \`${prefix}shorturl https://example.com/halaman-panjang\``,
        ]);
      }
      const parsed = parseAndValidateUrl(args[0] || text);
      const { shortUrl, provider } = await shortenUrlWithFallback(parsed.toString());
      return section('URL Berhasil Dipendekkan', [
        ...kvLines([
          ['Asli', parsed.toString().length > 80 ? parsed.toString().slice(0, 80) + '...' : parsed.toString()],
          ['Pendek', shortUrl],
          ['Provider', provider],
        ]),
      ]);
    }

    // 4. .tts [kode_bahasa] <teks> (Gemini TTS v1beta)
    if (command === 'tts') {
      if (!text) {
        return section('Text to Speech (TTS)', [
          `Gunakan: \`${prefix}tts <teks>\` atau \`${prefix}tts <kode_bahasa> <teks>\``,
          `Contoh: \`${prefix}tts Halo, selamat datang di Neara Bot\``,
          `Contoh English: \`${prefix}tts en Good morning everyone\``,
          `Bahasa: ${Array.from(TTS_LANGS.keys()).slice(0, 12).join(', ')}`,
        ]);
      }
      const maybeLang = String(args[0] || '').toLowerCase();
      const hasExplicitLang = args.length >= 2 && TTS_LANGS.has(maybeLang);
      const langCode = hasExplicitLang ? maybeLang : 'id';
      const spokenText = hasExplicitLang ? args.slice(1).join(' ').trim() : text;
      if (!spokenText) {
        return `Masukkan teks yang ingin diubah menjadi audio setelah kode bahasa \`${langCode}\`.`;
      }
      if (spokenText.length > 600) {
        return 'Teks terlalu panjang untuk TTS (maksimal 600 karakter).';
      }
      const audio = await generateTtsWithGemini(spokenText, langCode);
      const id = generateId('TTS');
      return {
        text: section('Audio TTS Dibuat', [
          ...kvLines([
            ['Bahasa', langCode.toUpperCase()],
            ['Provider', audio.provider],
            ['Teks', spokenText.length > 100 ? spokenText.slice(0, 100) + '...' : spokenText],
          ]),
        ]),
        silentTextOnLive: true,
        media: {
          type: 'audio',
          buffer: audio.buffer,
          mimeType: audio.mimeType,
          fileName: `${id}.${audio.ext}`,
          ptt: false,
        },
      };
    }

    // 5. .stt (Gemini Transcribe v1beta)
    if (command === 'stt') {
      const media = getAttachedMedia(rawMessage, ['audio']);
      if (!media) {
        return `Kirim atau balas pesan suara/audio dengan perintah *${prefix}stt* untuk mengubahnya menjadi teks.`;
      }
      const audioBuf = await downloadMediaBuffer(media, MAX_MEDIA_BYTES);
      const transcript = await transcribeAudioWithGemini(audioBuf, media.mimeType);
      return section('Transkripsi Audio (STT)', [transcript]);
    }

    // 6. .weather <kota> (Gemini + Google Search Grounding)
    if (command === 'weather' || command === 'cuaca') {
      const city = text || 'Jakarta';
      if (city.length > 80) return 'Nama kota terlalu panjang.';
      const wx = await fetchWeatherWithGemini(city);
      const lines = [wx.text];
      if (wx.sources.length > 0) {
        lines.push('', '*Sumber:*');
        for (const s of wx.sources.slice(0, 3)) {
          lines.push(`• ${s.title ? `${s.title} — ` : ''}${s.url}`);
        }
      }
      return section(`Cuaca Real-Time · ${city}`, lines);
    }

    // 8. .time [zona_waktu / kota] (offline via Intl)
    if (command === 'time' || command === 'waktu' || command === 'jam') {
      const now = new Date();
      if (!text) {
        const formatTz = (tz) =>
          now.toLocaleString('id-ID', {
            timeZone: tz,
            weekday: 'short',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
        return section('Waktu Indonesia & Dunia', [
          ...kvLines([
            ['WIB (Jakarta)', formatTz('Asia/Jakarta')],
            ['WITA (Makassar)', formatTz('Asia/Makassar')],
            ['WIT (Jayapura)', formatTz('Asia/Jayapura')],
            ['UTC', formatTz('UTC')],
            ['Tokyo', formatTz('Asia/Tokyo')],
            ['London', formatTz('Europe/London')],
          ]),
          '',
          `_Tip: Ketik \`${prefix}time Asia/Tokyo\` atau \`${prefix}time London\`._`,
        ]);
      }

      const tz = resolveTimezone(text);
      if (!tz) {
        return `Zona waktu *"${text}"* tidak dikenali.\nContoh: \`${prefix}time WIB\`, \`${prefix}time Asia/Tokyo\`, \`${prefix}time Europe/London\`, \`${prefix}time America/New_York\``;
      }
      const formatted = now.toLocaleString('id-ID', {
        timeZone: tz,
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      return section('Informasi Waktu', [
        ...kvLines([
          ['Zona Waktu', `\`${tz}\``],
          ['Waktu Saat Ini', `*${formatted}*`],
        ]),
      ]);
    }

    // 9. .calendar (offline + persistent database/calendar.json)
    if (command === 'calendar' || command === 'kalender' || command === 'jadwal') {
      const sub = String(args[0] || '').toLowerCase();
      const events = db.read('calendar');

      if (sub === 'add') {
        const payload = args.slice(1).join(' ').trim();
        const [rawDate, rawTime, ...titleParts] = parsePipeArgs(payload);
        const dateIso = parseIsoDate(rawDate);
        const title = titleParts.join(' | ').trim();
        const timeText = /^\d{2}:\d{2}$/.test(rawTime || '') ? rawTime : '09:00';
        if (!dateIso || !title) {
          return [
            `Format jadwal tidak valid.`,
            `Gunakan: \`${prefix}calendar add YYYY-MM-DD|HH:mm|Judul jadwal\``,
            `Contoh: \`${prefix}calendar add 2026-12-31|20:00|Meeting akhir tahun\``,
          ].join('\n');
        }
        if (title.length > 120) return 'Judul jadwal terlalu panjang (maksimal 120 karakter).';
        const entry = {
          id: generateId('CAL', events.map((e) => e.id)),
          userNumber: senderNumber,
          date: dateIso,
          time: timeText,
          title,
          createdAt: new Date().toISOString(),
        };
        events.push(entry);
        events.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
        db.write('calendar', events);
        return section('Jadwal Ditambahkan', [
          ...kvLines([
            ['ID', `\`${entry.id}\``],
            ['Tanggal', entry.date],
            ['Waktu', `${entry.time} WIB`],
            ['Agenda', entry.title],
          ]),
        ]);
      }

      if (sub === 'list') {
        const mine =
          role.isOwner && String(args[1] || '').toLowerCase() === 'all'
            ? events
            : events.filter((e) => e.userNumber === senderNumber);
        if (mine.length === 0) {
          return section('Daftar Jadwal', [
            'Belum ada jadwal tersimpan.',
            `Tambah jadwal: \`${prefix}calendar add 2026-12-31|20:00|Judul agenda\``,
          ]);
        }
        const lines = mine.slice(0, 20).map(
          (e, idx) => `${idx + 1}. \`${e.id}\` · *${e.date}* ${e.time}\n   ${e.title}`
        );
        return section(`Daftar Jadwal (${mine.length})`, lines);
      }

      if (sub === 'del' || sub === 'hapus') {
        const targetId = String(args[1] || '').trim().toUpperCase();
        if (!targetId) return `Gunakan: \`${prefix}calendar del <id_jadwal>\``;
        const found = events.find((e) => String(e.id || '').toUpperCase() === targetId);
        if (!found) return `Jadwal \`${targetId}\` tidak ditemukan.`;
        if (!role.isOwner && found.userNumber !== senderNumber) {
          return 'Akses ditolak. Anda hanya dapat menghapus jadwal milik sendiri.';
        }
        db.write('calendar', events.filter((e) => String(e.id || '').toUpperCase() !== targetId));
        return `Jadwal \`${targetId}\` (*${found.title}*) berhasil dihapus.`;
      }

      const today = getTodayJakartaParts();
      let month = today.month;
      let year = today.year;
      if (args[0] && /^\d{1,2}$/.test(args[0])) {
        const m = Number(args[0]);
        if (m >= 1 && m <= 12) month = m;
      }
      if (args[1] && /^\d{4}$/.test(args[1])) {
        const y = Number(args[1]);
        if (y >= 1970 && y <= 2100) year = y;
      }

      const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
      const monthEvents = events.filter(
        (e) => (e.userNumber === senderNumber || role.isOwner) && String(e.date || '').startsWith(monthPrefix)
      );
      const markedDays = new Set(monthEvents.map((e) => Number(String(e.date).slice(8, 10))));
      const todayDay = year === today.year && month === today.month ? today.day : null;
      const grid = buildCalendarGrid(year, month - 1, markedDays, todayDay);

      const lines = [codeBlock(grid), `Keterangan: \`*\` = hari ini  ·  \`•\` = ada jadwal`];
      if (monthEvents.length > 0) {
        lines.push('', '*Agenda Bulan Ini:*');
        for (const ev of monthEvents.slice(0, 6)) {
          lines.push(`• \`${ev.id}\` ${ev.date} ${ev.time} — ${ev.title}`);
        }
      }
      lines.push(
        '',
        `Kelola jadwal: \`${prefix}calendar add YYYY-MM-DD|HH:mm|Judul\` · \`${prefix}calendar list\` · \`${prefix}calendar del <id>\``
      );

      return section(`Kalender · ${MONTH_NAMES_ID[month - 1]} ${year}`, lines);
    }

    return null;
  },
};
