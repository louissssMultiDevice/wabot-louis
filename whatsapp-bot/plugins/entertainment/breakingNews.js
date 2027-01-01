'use strict';

/**
 * plugins/entertainment/breakingNews.js — Siaran TV Breaking News Video (MP4 + Running Ticker + Anchor Voiceover!)
 * Commands: .breaking <headline>, .beritatv <headline>, .tv <headline>
 * - Renders broadcast studio PNG (1280x720) + scrolling transparent ticker strip PNG via sharp + Apple emojis
 * - Synthesizes serious Indonesian TV news anchor voiceover via gemini-3.8-flash-lite-tts (Fenrir)
 * - Muxes into real H.264/AAC MP4 with ffmpeg (pulsing LIVE dot + smooth running ticker!)
 */

const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');
const { getGeminiClient, hasGeminiKey, formatGeminiError } = require('../../lib/gemini');
const { synthesizeStyledVoice, getWavDurationSec } = require('../../lib/ttsAudio');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');
const { createTempFilePath, removeTempFile } = require('../downloader/utils/cleanup');
const {
  esc,
  wrapByWidth,
  FONT_FAMILY,
  formatCurrentTimeHHMM,
  resolveMockupAvatarDataUri,
  getAttachedImageBuffer,
  bufferToRoundedDataUri,
} = require('./fakeMockupHelpers');

const execFileAsync = promisify(execFile);

async function generateAnchorScript(headline) {
  const cleanHead = String(headline || '').trim();
  const fallbackScript = `Selamat malam pemirsa, Breaking News Neara TV. ${cleanHead}. Redaksi masih memantau perkembangan terbaru dari lokasi kejadian. Tetap bersama kami di Neara TV.`;
  const fallbackTicker = [
    cleanHead.toUpperCase(),
    'TIM REDAKSI NEARA TV TERUS MEMANTAU PERKEMBANGAN TERKINI',
    'SIMULASI HIBURAN GRUP — DEKAT MESKI JAUH',
  ].join('   •   ');

  if (!hasGeminiKey()) {
    return { script: fallbackScript, ticker: fallbackTicker, tag: 'BREAKING NEWS', location: 'STUDIO JAKARTA' };
  }

  try {
    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Buat naskah siaran TV Breaking News Indonesia yang SUPER SERIUS, dramatis, dan singkat (maks 32 kata!) untuk berita lucu/viral berikut:
Headline: "${cleanHead}"

Balas HANYA JSON valid:
{
  "script": "Kalimat pembawa berita TV serius maks 32 kata",
  "ticker": "TEKS RUNNING TICKER HURUF BESAR SINGKAT • FAKTA TAMBAHAN • KOMENTAR NETIZEN",
  "tag": "BREAKING NEWS",
  "location": "LOKASI SINGKAT"
}`,
      system_instruction: 'Kamu adalah penulis redaksi berita TV Indonesia yang lihai membuat parodi berita serius.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    const raw = String(interaction.output_text || '');
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (parsed?.script) {
        return {
          script: String(parsed.script).replace(/[*_`#]/g, '').trim().slice(0, 320),
          ticker: String(parsed.ticker || fallbackTicker).toUpperCase().slice(0, 260),
          tag: String(parsed.tag || 'BREAKING NEWS').toUpperCase().slice(0, 20),
          location: String(parsed.location || 'LIVE REPORT').toUpperCase().slice(0, 24),
        };
      }
    }
  } catch {
    // use fallback script
  }
  return { script: fallbackScript, ticker: fallbackTicker, tag: 'BREAKING NEWS', location: 'STUDIO JAKARTA' };
}

async function renderBreakingBaseFrame({ headline, tag = 'BREAKING NEWS', location = 'LIVE REPORT', photoDataUri = null, timeStr = null }) {
  const W = 1280;
  const H = 720;
  const clock = timeStr || `${formatCurrentTimeHHMM()} WIB`;
  const lines = wrapByWidth(headline.toUpperCase(), photoDataUri ? 770 : 1040, 44, true, 2);
  const headlineSvg = lines
    .map(
      (line, idx) =>
        `<text x="58" y="${lines.length === 1 ? 610 : 588 + idx * 48}" font-family="${FONT_FAMILY}" font-size="44" font-weight="900" fill="#0f172a" letter-spacing="0.5">${esc(line)}</text>`
    )
    .join('\n');

  const photoSvg = photoDataUri
    ? `
      <defs>
        <clipPath id="bnPhotoClip">
          <rect x="742" y="96" width="486" height="392" rx="18"/>
        </clipPath>
      </defs>
      <rect x="738" y="92" width="494" height="400" rx="22" fill="#020617" stroke="#f8fafc" stroke-opacity="0.35" stroke-width="3"/>
      <image href="${photoDataUri}" x="742" y="96" width="486" height="392" preserveAspectRatio="xMidYMid slice" clip-path="url(#bnPhotoClip)"/>
      <rect x="758" y="114" width="150" height="34" rx="8" fill="#0f172a" fill-opacity="0.82"/>
      <text x="833" y="137" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#fde047" letter-spacing="1.5">DOK. WARGA</text>
    `
    : `
      <!-- Studio globe graphic when no photo attached -->
      <circle cx="980" cy="288" r="170" fill="none" stroke="#38bdf8" stroke-opacity="0.22" stroke-width="2"/>
      <circle cx="980" cy="288" r="120" fill="none" stroke="#ef4444" stroke-opacity="0.32" stroke-width="3" stroke-dasharray="14 10"/>
      <ellipse cx="980" cy="288" rx="170" ry="74" fill="none" stroke="#38bdf8" stroke-opacity="0.18" stroke-width="2"/>
      <ellipse cx="980" cy="288" rx="84" ry="170" fill="none" stroke="#38bdf8" stroke-opacity="0.18" stroke-width="2"/>
      <text x="980" y="299" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="38" font-weight="900" fill="#ffffff" fill-opacity="0.9" letter-spacing="4">NEARA</text>
      <text x="980" y="330" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="700" fill="#fca5a5" letter-spacing="5">NEWS DESK</text>
    `;

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="tvBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#091529"/>
      <stop offset="52%" stop-color="#172554"/>
      <stop offset="100%" stop-color="#3b0a14"/>
    </linearGradient>
    <linearGradient id="redBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#991b1b"/>
      <stop offset="55%" stop-color="#dc2626"/>
      <stop offset="100%" stop-color="#b91c1c"/>
    </linearGradient>
    <linearGradient id="whiteBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#e2e8f0"/>
    </linearGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#tvBg)"/>

  <!-- Subtle diagonal broadcast stripes -->
  <polygon points="0,0 560,0 320,720 0,720" fill="#1e3a8a" fill-opacity="0.28"/>
  <polygon points="620,0 820,0 540,720 340,720" fill="#ef4444" fill-opacity="0.08"/>

  <!-- Left studio headline accent -->
  <text x="58" y="210" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#fca5a5" letter-spacing="5">LAPORAN KHUSUS</text>
  <rect x="58" y="232" width="140" height="7" rx="3.5" fill="#ef4444"/>
  <text x="58" y="308" font-family="${FONT_FAMILY}" font-size="68" font-weight="900" fill="#ffffff" letter-spacing="-1">NEARA TV</text>
  <text x="58" y="354" font-family="${FONT_FAMILY}" font-size="26" font-weight="700" fill="#93c5fd" letter-spacing="2">SIARAN LANGSUNG · ${esc(location)}</text>
  <text x="58" y="400" font-family="${FONT_FAMILY}" font-size="20" font-weight="600" fill="#cbd5e1">Sumber: Redaksi Grup · Simulasi Hiburan</text>

  <!-- Photo frame / Studio Globe -->
  ${photoSvg}

  <!-- Top-left LIVE badge (dot animated separately by ffmpeg!) -->
  <rect x="44" y="34" width="140" height="46" rx="10" fill="#b91c1c"/>
  <circle cx="72" cy="57" r="9" fill="#450a0a"/>
  <text x="92" y="65" font-family="${FONT_FAMILY}" font-size="24" font-weight="900" fill="#ffffff" letter-spacing="2">LIVE</text>

  <!-- Top-right TV bug & clock -->
  <rect x="976" y="34" width="260" height="46" rx="10" fill="#020617" fill-opacity="0.72" stroke="#ffffff" stroke-opacity="0.2" stroke-width="1.5"/>
  <text x="1002" y="65" font-family="${FONT_FAMILY}" font-size="20" font-weight="900" fill="#facc15">NEARA</text>
  <text x="1086" y="65" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#f8fafc">${esc(clock)}</text>

  <!-- Lower-third BREAKING NEWS red label -->
  <polygon points="36,488 358,488 380,536 36,536" fill="url(#redBar)"/>
  <text x="56" y="521" font-family="${FONT_FAMILY}" font-size="25" font-weight="900" fill="#ffffff" letter-spacing="2">${esc(tag)}</text>

  <!-- Lower-third headline plate -->
  <rect x="36" y="536" width="1208" height="114" fill="url(#whiteBar)"/>
  <rect x="36" y="536" width="14" height="114" fill="#dc2626"/>
  ${headlineSvg}

  <!-- Ticker track background -->
  <rect x="0" y="650" width="${W}" height="70" fill="#0f172a"/>
  <rect x="0" y="650" width="${W}" height="4" fill="#facc15"/>
  <!-- Left ticker label anchor (drawn after scrolling layer in ffmpeg) -->
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function renderTickerStripPng(tickerText) {
  const clean = `${String(tickerText || 'BREAKING NEWS NEARA TV').toUpperCase()}   •   `;
  const width = Math.max(1280, Math.min(4400, clean.length * 20 + 180));
  const height = 56;
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <text x="20" y="38" font-family="${FONT_FAMILY}" font-size="28" font-weight="900" fill="#fef08a" letter-spacing="1.5">${esc(clean)}</text>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function renderBreakingBadgeOverlay() {
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="180" height="70" viewBox="0 0 180 70">
  <rect x="0" y="4" width="176" height="66" fill="#dc2626"/>
  <text x="88" y="46" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="900" fill="#ffffff" letter-spacing="2">TERKINI</text>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function renderLiveDotOverlay() {
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="9" fill="#ff453a"/>
  <circle cx="12" cy="12" r="11" fill="#ff453a" fill-opacity="0.3"/>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function renderBreakingNewsVideo({ headline, tag = 'BREAKING NEWS', location = 'LIVE REPORT', tickerText = '', photoDataUri = null, anchorWavBuffer = null, durationSec = 8 }) {
  const basePath = createTempFilePath('png');
  const tickerPath = createTempFilePath('png');
  const badgePath = createTempFilePath('png');
  const dotPath = createTempFilePath('png');
  const audioPath = anchorWavBuffer ? createTempFilePath('wav') : null;
  const outPath = createTempFilePath('mp4');

  try {
    const [basePng, tickerPng, badgePng, dotPng] = await Promise.all([
      renderBreakingBaseFrame({ headline, tag, location, photoDataUri }),
      renderTickerStripPng(tickerText || headline),
      renderBreakingBadgeOverlay(),
      renderLiveDotOverlay(),
    ]);
    await Promise.all([
      fs.promises.writeFile(basePath, basePng),
      fs.promises.writeFile(tickerPath, tickerPng),
      fs.promises.writeFile(badgePath, badgePng),
      fs.promises.writeFile(dotPath, dotPng),
      ...(audioPath ? [fs.promises.writeFile(audioPath, anchorWavBuffer)] : []),
    ]);

    let finalDuration = Math.max(5, Math.min(35, Number(durationSec) || 8));
    if (audioPath) {
      const probed = await getWavDurationSec(anchorWavBuffer);
      if (probed > 0) finalDuration = Math.max(4, Math.min(35, probed + 0.6));
    }

    const args = [
      '-y',
      '-loglevel', 'error',
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', basePath,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', tickerPath,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', badgePath,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', dotPath,
    ];
    if (audioPath) {
      args.push('-i', audioPath);
    } else {
      args.push('-f', 'lavfi', '-t', finalDuration.toFixed(2), '-i', 'anullsrc=channel_layout=mono:sample_rate=24000');
    }

    // Filter complex:
    // 1) Crisp circular pulsing LIVE red dot
    // 2) Scrolling ticker text across the bottom dark bar
    // 3) Left static crimson TERKINI label so ticker slides cleanly out from under it
    const filter = [
      "[0:v][3:v]overlay=x=60:y=45:shortest=1:enable='lt(mod(t,1.1),0.65)'[v0]",
      "[v0][1:v]overlay=x='W-mod(t*175,W+w)':y=660:shortest=1[v1]",
      '[v1][2:v]overlay=x=0:y=650:shortest=1[vout]',
    ].join(';');

    args.push(
      '-filter_complex', filter,
      '-map', '[vout]',
      '-map', '4:a',
      '-r', '25',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-shortest',
      '-movflags', '+faststart',
      outPath
    );

    await execFileAsync('ffmpeg', args, { timeout: 60_000 });
    const mp4Buf = await fs.promises.readFile(outPath);
    if (!mp4Buf || mp4Buf.length < 4096) {
      throw new Error('Hasil render video Breaking News terlalu kecil atau rusak.');
    }
    return { buffer: mp4Buf, durationSec: finalDuration };
  } finally {
    await removeTempFile(basePath);
    await removeTempFile(tickerPath);
    await removeTempFile(badgePath);
    await removeTempFile(dotPath);
    if (audioPath) await removeTempFile(audioPath);
    await removeTempFile(outPath);
  }
}

module.exports = {
  name: 'breakingnews',
  description: 'Siaran TV Breaking News MP4 asli lengkap dengan running text ticker, badge LIVE berkedip, foto/PP & suara anchor TV serius!',
  command: ['breaking', 'beritatv', 'tv'],
  alias: ['breakingnews', 'news'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    breaking: '`.breaking <headline>` (bisa reply foto atau tag/reply kontak untuk pakai PP)',
  },
  renderBreakingBaseFrame,
  renderBreakingNewsVideo,
  async execute(ctx) {
    const { text, prefix, rawMessage, sock, chatId } = ctx;
    const headline = String(text || '').trim().slice(0, 140);
    if (!headline) {
      return `Gunakan: \`${prefix}breaking <judul berita heboh>\`\nTips: Reply foto atau pesan seseorang untuk menampilkan fotonya di layar TV!\nContoh: \`${prefix}breaking Warga grup geger karena Dimas ketiduran saat meeting\``;
    }

    if (!hasGeminiKey()) {
      return 'Fitur Breaking News Video dengan suara anchor TV membutuhkan *GEMINI_API_KEY* yang aktif di server.';
    }

    try {
      let photoDataUri = null;
      const attachedBuf = await getAttachedImageBuffer(rawMessage);
      if (attachedBuf) {
        photoDataUri = await bufferToRoundedDataUri(attachedBuf, 540, 440, 18);
      } else {
        photoDataUri = await resolveMockupAvatarDataUri({
          rawMessage,
          sock,
          allowQuotedImageAsAvatar: true,
        });
      }

      const news = await generateAnchorScript(headline);
      const voice = await synthesizeStyledVoice(news.script, {
        voice: 'Fenrir',
        style: 'Pembawa berita TV Breaking News Indonesia yang serius, tegas, artikulasi cepat, berwibawa, dan dramatis',
      });

      const { buffer, durationSec } = await renderBreakingNewsVideo({
        headline,
        tag: news.tag,
        location: news.location,
        tickerText: news.ticker,
        photoDataUri,
        anchorWavBuffer: voice.buffer,
      });

      const caption = `📺 *BREAKING NEWS · NEARA TV*\n_${headline}_\n\n⏱️ ${Math.round(durationSec)} detik · Suara Anchor: Fenrir`;
      return {
        text: caption,
        media: {
          type: 'video',
          buffer,
          mimeType: 'video/mp4',
          fileName: 'neara-breaking-news.mp4',
          caption,
        },
      };
    } catch (err) {
      return formatGeminiError(err, 'Breaking News TV');
    }
  },
};
