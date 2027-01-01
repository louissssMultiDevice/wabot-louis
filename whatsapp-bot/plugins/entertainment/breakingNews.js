'use strict';

/**
 * plugins/entertainment/breakingNews.js — Siaran TV Breaking News Video (MP4 + Animated Presenter + Running Ticker + Anchor Voiceover!)
 * Commands: .breaking <headline>, .beritatv <headline>, .tv <headline>
 * - Renders broadcast studio background + lower-third desk foreground via sharp + Apple emojis
 * - Renders animated 2D anime presenter (audio lip-sync, facial/body/hand gestures) via presenterAnimator
 * - Synthesizes serious Indonesian TV news anchor voiceover via gemini-3.8-flash-lite-tts (Fenrir)
 * - Muxes into real H.264/AAC MP4 with ffmpeg (pulsing LIVE dot + smooth running ticker!)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');
const { getGeminiClient, hasGeminiKey, formatGeminiError } = require('../../lib/gemini');
const { synthesizeStyledVoice, getWavDurationSec } = require('../../lib/ttsAudio');
const { renderPresenterSequence } = require('../../lib/presenterAnimator');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');
const { createTempFilePath, removeTempFile } = require('../downloader/utils/cleanup');
const {
  esc,
  wrapByWidth,
  FONT_FAMILY,
  formatCurrentTimeHHMM,
  resolveMockupAvatarDataUri,
  getAttachedImageBuffer,
  getAttachedMediaCaption,
} = require('./fakeMockupHelpers');

const execFileAsync = promisify(execFile);

async function bufferToBroadcastDocDataUri(imgBuf, width = 484, height = 370, radius = 18) {
  const baseImg = sharp(imgBuf).rotate();
  const [backdrop, foreground] = await Promise.all([
    baseImg
      .clone()
      .resize(width, height, { fit: 'cover', position: 'centre' })
      .blur(18)
      .modulate({ brightness: 0.42, saturation: 0.85 })
      .png()
      .toBuffer(),
    baseImg
      .clone()
      .resize(Math.max(120, width - 16), Math.max(120, height - 16), {
        fit: 'inside',
        withoutEnlargement: false,
      })
      .png()
      .toBuffer(),
  ]);

  const composed = await sharp(backdrop)
    .composite([{ input: foreground, gravity: 'centre' }])
    .png()
    .toBuffer();

  if (!radius) {
    return `data:image/png;base64,${composed.toString('base64')}`;
  }

  const mask = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="${width}" height="${height}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`
  );
  const rounded = await sharp(composed)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  return `data:image/png;base64,${rounded.toString('base64')}`;
}

async function generateAnchorScript(headline, docImageBuf = null, quotedCaption = '') {
  const userHeadline = String(headline || '').trim();
  const seedHeadline = userHeadline || String(quotedCaption || '').trim() || 'Momen Terkini Tertangkap Kamera Warga';
  const fallbackScript = docImageBuf
    ? `Selamat malam pemirsa, Breaking News Neara TV. ${seedHeadline}. Seperti terlihat pada dokumentasi yang diterima redaksi, tim kami masih memantau perkembangan terbaru di lapangan.`
    : `Selamat malam pemirsa, Breaking News Neara TV. ${seedHeadline}. Redaksi masih memantau perkembangan terbaru dari lokasi kejadian. Tetap bersama kami di Neara TV.`;
  const fallbackTicker = [
    seedHeadline.toUpperCase(),
    docImageBuf ? 'DOKUMENTASI VISUAL RESMI DITERIMA REDAKSI NEARA TV' : 'TIM REDAKSI NEARA TV TERUS MEMANTAU PERKEMBANGAN TERKINI',
    'SIMULASI HIBURAN GRUP — DEKAT MESKI JAUH',
  ].join('   •   ');

  if (!hasGeminiKey()) {
    return { headline: seedHeadline, script: fallbackScript, ticker: fallbackTicker, tag: 'BREAKING NEWS', location: 'STUDIO JAKARTA' };
  }

  try {
    const ai = getGeminiClient();
    const promptText = userHeadline
      ? `Buat naskah siaran TV Breaking News Indonesia yang SUPER SERIUS, dramatis, dan singkat (maks 34 kata!) untuk berita lucu/viral berikut:
Headline: "${userHeadline}"${docImageBuf ? '\nCatatan: Ada foto DOKUMENTASI yang sedang ditampilkan di layar samping presenter — bahas atau rujuk detail visual foto tersebut secara natural!' : ''}

Balas HANYA JSON valid:
{
  "headline": "${userHeadline.replace(/"/g, '\\"')}",
  "script": "Kalimat pembawa berita TV serius maks 34 kata",
  "ticker": "TEKS RUNNING TICKER HURUF BESAR SINGKAT • FAKTA TAMBAHAN • KOMENTAR NETIZEN",
  "tag": "BREAKING NEWS",
  "location": "LOKASI SINGKAT"
}`
      : `Amati foto dokumentasi berikut${quotedCaption ? ` (caption asli: "${quotedCaption}")` : ''}, lalu buat paket berita parodi TV Breaking News Indonesia yang SUPER SERIUS, dramatis, dan jenaka!
Balas HANYA JSON valid:
{
  "headline": "Judul headline berita TV singkat padat maks 10 kata",
  "script": "Kalimat pembawa berita TV serius maks 34 kata yang merujuk dokumentasi di layar",
  "ticker": "TEKS RUNNING TICKER HURUF BESAR SINGKAT • DETAIL FOTO DOKUMENTASI • REAKSI WARGA",
  "tag": "BREAKING NEWS",
  "location": "LOKASI SINGKAT"
}`;

    let inputPayload = promptText;
    if (docImageBuf) {
      try {
        const visionJpeg = await sharp(docImageBuf)
          .rotate()
          .resize(768, 768, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
        inputPayload = [
          {
            type: 'image',
            mime_type: 'image/jpeg',
            data: visionJpeg.toString('base64'),
          },
          {
            type: 'text',
            text: promptText,
          },
        ];
      } catch {
        inputPayload = promptText;
      }
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: inputPayload,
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
        const resolvedHeadline = userHeadline || String(parsed.headline || seedHeadline).replace(/[*_`#"]/g, '').trim().slice(0, 120);
        return {
          headline: resolvedHeadline || seedHeadline,
          script: String(parsed.script).replace(/[*_`#]/g, '').trim().slice(0, 340),
          ticker: String(parsed.ticker || fallbackTicker).toUpperCase().slice(0, 260),
          tag: String(parsed.tag || 'BREAKING NEWS').toUpperCase().slice(0, 20),
          location: String(parsed.location || 'LIVE REPORT').toUpperCase().slice(0, 24),
        };
      }
    }
  } catch {
    // use fallback script
  }
  return { headline: seedHeadline, script: fallbackScript, ticker: fallbackTicker, tag: 'BREAKING NEWS', location: 'STUDIO JAKARTA' };
}

async function renderBreakingBaseFrame({ location = 'LIVE REPORT', photoDataUri = null, docMode = 'documentation', timeStr = null }) {
  const W = 1280;
  const H = 720;
  const clock = timeStr || `${formatCurrentTimeHHMM()} WIB`;
  const isDoc = docMode !== 'avatar';
  const badgeLabel = isDoc ? 'DOKUMENTASI' : 'FOTO SUBJEK';
  const badgeWidth = isDoc ? 174 : 156;

  const photoSvg = photoDataUri
    ? `
      <defs>
        <clipPath id="bnPhotoClip">
          <rect x="744" y="100" width="484" height="370" rx="18"/>
        </clipPath>
      </defs>
      <rect x="740" y="96" width="492" height="378" rx="22" fill="#020617" stroke="${isDoc ? '#facc15' : '#f8fafc'}" stroke-opacity="${isDoc ? '0.52' : '0.38'}" stroke-width="3"/>
      <image href="${photoDataUri}" x="744" y="100" width="484" height="370" preserveAspectRatio="xMidYMid meet" clip-path="url(#bnPhotoClip)"/>
      <rect x="758" y="114" width="${badgeWidth}" height="32" rx="8" fill="#020617" fill-opacity="0.82" stroke="#ffffff" stroke-opacity="0.18" stroke-width="1"/>
      ${isDoc ? '<circle cx="776" cy="130" r="5" fill="#ef4444"/>' : ''}
      <text x="${isDoc ? 790 : 758 + badgeWidth / 2}" y="135" ${isDoc ? '' : 'text-anchor="middle"'} font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#fde047" letter-spacing="1.4">${badgeLabel}</text>
      ${isDoc ? `<rect x="1068" y="434" width="146" height="24" rx="6" fill="#020617" fill-opacity="0.72"/><text x="1141" y="451" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="700" fill="#e2e8f0" letter-spacing="1">REDAKSI NEARA</text>` : ''}
    `
    : `
      <!-- Studio monitor frame + broadcast globe when no photo attached -->
      <rect x="740" y="96" width="492" height="378" rx="22" fill="#081226" fill-opacity="0.72" stroke="#38bdf8" stroke-opacity="0.28" stroke-width="2.5"/>
      <circle cx="986" cy="285" r="144" fill="none" stroke="#38bdf8" stroke-opacity="0.22" stroke-width="2"/>
      <circle cx="986" cy="285" r="102" fill="none" stroke="#ef4444" stroke-opacity="0.35" stroke-width="3" stroke-dasharray="14 10"/>
      <ellipse cx="986" cy="285" rx="144" ry="62" fill="none" stroke="#38bdf8" stroke-opacity="0.2" stroke-width="2"/>
      <ellipse cx="986" cy="285" rx="70" ry="144" fill="none" stroke="#38bdf8" stroke-opacity="0.2" stroke-width="2"/>
      <text x="986" y="294" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="36" font-weight="900" fill="#ffffff" fill-opacity="0.92" letter-spacing="4">NEARA</text>
      <text x="986" y="324" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="17" font-weight="700" fill="#fca5a5" letter-spacing="5">NEWS DESK</text>
    `;

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="tvBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#071122"/>
      <stop offset="52%" stop-color="#172554"/>
      <stop offset="100%" stop-color="#3b0a14"/>
    </linearGradient>
    <radialGradient id="anchorSpot" cx="0.2" cy="0.42" r="0.36">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#tvBg)"/>
  <rect width="${W}" height="${H}" fill="url(#anchorSpot)"/>

  <!-- Subtle diagonal broadcast stripes -->
  <polygon points="0,0 520,0 300,720 0,720" fill="#1e3a8a" fill-opacity="0.24"/>
  <polygon points="560,0 780,0 520,720 300,720" fill="#ef4444" fill-opacity="0.08"/>

  <!-- Center Broadcast Studio Desk Monitor Card (between presenter and right monitor) -->
  <rect x="466" y="132" width="250" height="304" rx="20" fill="#091326" fill-opacity="0.68" stroke="#60a5fa" stroke-opacity="0.25" stroke-width="1.5"/>
  <text x="490" y="176" font-family="${FONT_FAMILY}" font-size="16" font-weight="800" fill="#fca5a5" letter-spacing="4">LAPORAN KHUSUS</text>
  <rect x="490" y="192" width="88" height="5" rx="2.5" fill="#ef4444"/>
  <text x="490" y="246" font-family="${FONT_FAMILY}" font-size="38" font-weight="900" fill="#ffffff" letter-spacing="-0.5">NEARA TV</text>
  <text x="490" y="280" font-family="${FONT_FAMILY}" font-size="17" font-weight="700" fill="#93c5fd" letter-spacing="1.5">${esc(location.slice(0, 18))}</text>
  <line x1="490" y1="304" x2="692" y2="304" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.5"/>
  <text x="490" y="336" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" fill="#e2e8f0">PEMBAWA ACARA</text>
  <text x="490" y="362" font-family="${FONT_FAMILY}" font-size="22" font-weight="900" fill="#fde047">NEARA ANCHOR</text>
  <text x="490" y="398" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="#94a3b8">Sumber: Redaksi Grup</text>
  <text x="490" y="418" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="#94a3b8">Simulasi Hiburan</text>

  <!-- Right Photo frame / Studio Globe -->
  ${photoSvg}

  <!-- Top-left LIVE badge (dot animated separately by ffmpeg) -->
  <rect x="44" y="34" width="140" height="46" rx="10" fill="#b91c1c"/>
  <circle cx="72" cy="57" r="9" fill="#450a0a"/>
  <text x="92" y="65" font-family="${FONT_FAMILY}" font-size="24" font-weight="900" fill="#ffffff" letter-spacing="2">LIVE</text>

  <!-- Top-right TV bug & clock -->
  <rect x="976" y="34" width="260" height="46" rx="10" fill="#020617" fill-opacity="0.72" stroke="#ffffff" stroke-opacity="0.2" stroke-width="1.5"/>
  <text x="1002" y="65" font-family="${FONT_FAMILY}" font-size="20" font-weight="900" fill="#facc15">NEARA</text>
  <text x="1086" y="65" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#f8fafc">${esc(clock)}</text>
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function renderBreakingForegroundPlate({ headline, tag = 'BREAKING NEWS' }) {
  const W = 1280;
  const H = 720;
  const lines = wrapByWidth(headline.toUpperCase(), 1040, 44, true, 2);
  const headlineSvg = lines
    .map(
      (line, idx) =>
        `<text x="58" y="${lines.length === 1 ? 610 : 588 + idx * 48}" font-family="${FONT_FAMILY}" font-size="44" font-weight="900" fill="#0f172a" letter-spacing="0.5">${esc(line)}</text>`
    )
    .join('\n');

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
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

  <!-- Sleek Studio Desk Rim directly in front of anchor waist -->
  <rect x="36" y="476" width="440" height="14" rx="4" fill="#1e293b" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="1.5"/>

  <!-- Lower-third BREAKING NEWS red label -->
  <polygon points="36,488 358,488 380,536 36,536" fill="url(#redBar)"/>
  <text x="56" y="521" font-family="${FONT_FAMILY}" font-size="25" font-weight="900" fill="#ffffff" letter-spacing="2">${esc(tag)}</text>

  <!-- Lower-third headline plate (overlaps presenter lower waist cleanly) -->
  <rect x="36" y="536" width="1208" height="114" fill="url(#whiteBar)"/>
  <rect x="36" y="536" width="14" height="114" fill="#dc2626"/>
  ${headlineSvg}

  <!-- Ticker track background -->
  <rect x="0" y="650" width="${W}" height="70" fill="#0f172a"/>
  <rect x="0" y="650" width="${W}" height="4" fill="#facc15"/>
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

async function renderBreakingNewsVideo({ headline, tag = 'BREAKING NEWS', location = 'LIVE REPORT', tickerText = '', photoDataUri = null, docMode = 'documentation', anchorWavBuffer = null, durationSec = 8 }) {
  const basePath = createTempFilePath('png');
  const fgPath = createTempFilePath('png');
  const tickerPath = createTempFilePath('png');
  const badgePath = createTempFilePath('png');
  const dotPath = createTempFilePath('png');
  const audioPath = anchorWavBuffer ? createTempFilePath('wav') : null;
  const outPath = createTempFilePath('mp4');
  const seqDir = path.join(os.tmpdir(), `neara-bn-seq-${crypto.randomBytes(6).toString('hex')}`);

  try {
    let finalDuration = Math.max(5, Math.min(35, Number(durationSec) || 8));
    if (anchorWavBuffer) {
      const probed = await getWavDurationSec(anchorWavBuffer);
      if (probed > 0) finalDuration = Math.max(4, Math.min(35, probed + 0.6));
    }

    const FPS = 20;
    const [basePng, fgPng, tickerPng, badgePng, dotPng, presenterSeq] = await Promise.all([
      renderBreakingBaseFrame({ location, photoDataUri, docMode }),
      renderBreakingForegroundPlate({ headline, tag }),
      renderTickerStripPng(tickerText || headline),
      renderBreakingBadgeOverlay(),
      renderLiveDotOverlay(),
      renderPresenterSequence({
        outputDir: seqDir,
        wavBuffer: anchorWavBuffer,
        durationSec: finalDuration,
        fps: FPS,
        width: 442,
        height: 459,
        accentColor: '#dc2626',
        outfitVariant: 'anchor',
        hasRightVisual: true,
      }),
    ]);

    await Promise.all([
      fs.promises.writeFile(basePath, basePng),
      fs.promises.writeFile(fgPath, fgPng),
      fs.promises.writeFile(tickerPath, tickerPng),
      fs.promises.writeFile(badgePath, badgePng),
      fs.promises.writeFile(dotPath, dotPng),
      ...(audioPath ? [fs.promises.writeFile(audioPath, anchorWavBuffer)] : []),
    ]);

    const args = [
      '-y',
      '-loglevel', 'error',
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', basePath,
      '-framerate', String(presenterSeq.fps), '-i', presenterSeq.pattern,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', fgPath,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', tickerPath,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', badgePath,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', dotPath,
    ];
    if (audioPath) {
      args.push('-i', audioPath);
    } else {
      args.push('-f', 'lavfi', '-t', finalDuration.toFixed(2), '-i', 'anullsrc=channel_layout=mono:sample_rate=24000');
    }

    // Layer order:
    // 0: Studio base background -> 1: Animated presenter (lip-sync + gestures) -> 2: Lower-third desk/headline plate
    // -> 5: Pulsing LIVE dot -> 3: Scrolling ticker -> 4: Left TERKINI label
    const filter = [
      '[0:v][1:v]overlay=x=24:y=86:shortest=1[v_host]',
      '[v_host][2:v]overlay=x=0:y=0:shortest=1[v_fg]',
      "[v_fg][5:v]overlay=x=60:y=45:shortest=1:enable='lt(mod(t,1.1),0.65)'[v0]",
      "[v0][3:v]overlay=x='W-mod(t*175,W+w)':y=660:shortest=1[v1]",
      '[v1][4:v]overlay=x=0:y=650:shortest=1[vout]',
    ].join(';');

    args.push(
      '-filter_complex', filter,
      '-map', '[vout]',
      '-map', '6:a',
      '-r', String(FPS),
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

    await execFileAsync('ffmpeg', args, { timeout: 90_000 });
    const mp4Buf = await fs.promises.readFile(outPath);
    if (!mp4Buf || mp4Buf.length < 4096) {
      throw new Error('Hasil render video Breaking News terlalu kecil atau rusak.');
    }
    return { buffer: mp4Buf, durationSec: finalDuration };
  } finally {
    await removeTempFile(basePath);
    await removeTempFile(fgPath);
    await removeTempFile(tickerPath);
    await removeTempFile(badgePath);
    await removeTempFile(dotPath);
    if (audioPath) await removeTempFile(audioPath);
    await removeTempFile(outPath);
    await fs.promises.rm(seqDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  name: 'breakingnews',
  description: 'Siaran TV Breaking News MP4 asli lengkap dengan pembawa acara animasi berbicara & gestur profesional, ticker, LIVE badge & suara anchor TV!',
  command: ['breaking', 'beritatv', 'tv'],
  alias: ['breakingnews', 'news'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    breaking: '`.breaking <headline>` (bisa reply foto atau tag/reply kontak untuk pakai PP)',
  },
  renderBreakingBaseFrame,
  renderBreakingForegroundPlate,
  renderBreakingNewsVideo,
  bufferToBroadcastDocDataUri,
  async execute(ctx) {
    const { text, prefix, rawMessage, sock } = ctx;
    const rawHeadline = String(text || '').trim().slice(0, 140);
    const attachedBuf = await getAttachedImageBuffer(rawMessage, sock);
    const quotedCaption = getAttachedMediaCaption(rawMessage, ['image']);

    if (!rawHeadline && !attachedBuf) {
      return `Gunakan: \`${prefix}breaking <judul berita heboh>\`\nTips: Reply gambar (dengan atau tanpa judul) untuk menampilkannya sebagai *DOKUMENTASI* di layar TV!\nContoh: \`${prefix}breaking Warga grup geger karena Dimas ketiduran saat meeting\``;
    }

    if (!hasGeminiKey()) {
      return 'Fitur Breaking News Video dengan pembawa acara berbicara membutuhkan *GEMINI_API_KEY* yang aktif di server.';
    }

    try {
      let photoDataUri = null;
      let docMode = 'documentation';
      if (attachedBuf) {
        photoDataUri = await bufferToBroadcastDocDataUri(attachedBuf, 484, 370, 18);
      } else {
        photoDataUri = await resolveMockupAvatarDataUri({
          rawMessage,
          sock,
          allowQuotedImageAsAvatar: true,
        });
        docMode = 'avatar';
      }

      const news = await generateAnchorScript(rawHeadline, attachedBuf, quotedCaption);
      const finalHeadline = (rawHeadline || news.headline || quotedCaption || 'Momen Terkini Tertangkap Kamera Warga').slice(0, 140);
      const voice = await synthesizeStyledVoice(news.script, {
        voice: 'Fenrir',
        style: 'Pembawa berita TV Breaking News Indonesia yang serius, tegas, artikulasi jelas, berwibawa, dan profesional',
      });

      const { buffer, durationSec } = await renderBreakingNewsVideo({
        headline: finalHeadline,
        tag: news.tag,
        location: news.location,
        tickerText: news.ticker,
        photoDataUri,
        docMode,
        anchorWavBuffer: voice.buffer,
      });

      const caption = `📺 *BREAKING NEWS · NEARA TV*\n_${finalHeadline}_\n\n⏱️ ${Math.round(durationSec)} detik · Anchor Live Video`;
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
