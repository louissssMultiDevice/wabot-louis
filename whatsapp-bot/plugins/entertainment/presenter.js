'use strict';

/**
 * plugins/entertainment/presenter.js — Pembawa Acara / MC / Host Video Studio (MP4)
 * Commands: .presenter [mode] <teks/topik>, .mc <teks/topik>, .host <teks/topik>, .acara <teks/topik>
 * - Animated 2D anime host matching the requested reference look
 * - Audio-driven lip-sync, blinking, brow/head expressions, torso breathing, & multi-pose professional hand gestures
 * - Supports verbatim scripts or "buat <topik>" AI MC scriptwriting + optional attached/replied stage slide image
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
  bufferToRoundedDataUri,
} = require('./fakeMockupHelpers');

const execFileAsync = promisify(execFile);

const MODE_PRESETS = {
  formal: {
    label: 'MC FORMAL',
    voice: 'Charon',
    accent: '#38bdf8',
    ttsStyle: 'Pembawa acara formal Indonesia yang berwibawa, artikulasi jelas, hangat, dan profesional',
  },
  santai: {
    label: 'HOST SANTAI',
    voice: 'Puck',
    accent: '#2dd4bf',
    ttsStyle: 'Host acara anak muda Indonesia yang ramah, enerjik, santai namun tetap profesional dan ekspresif',
  },
  semangat: {
    label: 'HYPEMAN / EVENT',
    voice: 'Puck',
    accent: '#f59e0b',
    ttsStyle: 'MC panggung acara besar Indonesia yang antusias, penuh energi, karismatik, dan mengundang tepuk tangan',
  },
  berita: {
    label: 'NEWS PRESENTER',
    voice: 'Fenrir',
    accent: '#ef4444',
    ttsStyle: 'Presenter berita televisi Indonesia yang tegas, lugas, dan sangat profesional',
  },
};

function parsePresenterInput(rawText) {
  const tokens = String(rawText || '').trim().split(/\s+/).filter(Boolean);
  let mode = 'formal';
  if (tokens[0] && MODE_PRESETS[tokens[0].toLowerCase()]) {
    mode = tokens.shift().toLowerCase();
  }
  const rest = tokens.join(' ').trim();
  const isGenerateTopic = /^(buat|topik|acara|tentang)\b/i.test(rest) || (rest.length > 0 && rest.split(/\s+/).length <= 4);
  const cleanTopic = rest.replace(/^(buat|topik|acara|tentang)\s+/i, '').trim();
  return { mode, rawScript: rest, cleanTopic, isGenerateTopic };
}

async function prepareHostPresentation({ mode, rawScript, cleanTopic, isGenerateTopic, groupName }) {
  const preset = MODE_PRESETS[mode] || MODE_PRESETS.formal;
  const fallbackTitle = (cleanTopic || rawScript || 'Presentasi Neara Stage').slice(0, 44).toUpperCase();

  if (!isGenerateTopic && rawScript.length >= 20) {
    // Speak user's text faithfully, extract concise stage slide title
    let title = fallbackTitle;
    let bullets = wrapByWidth(rawScript, 440, 20, false, 3);
    if (hasGeminiKey()) {
      try {
        const ai = getGeminiClient();
        const res = await ai.interactions.create({
          model: 'gemini-helium',
          input: `Ringkas pesan pembawa acara ini menjadi judul panggung singkat (maks 34 karakter) dan 3 poin singkat untuk layar LED di belakang host:\n"${rawScript}"\nBalas HANYA JSON: {"title":"...","bullets":["...","...","..."]}`,
          system_instruction: 'Ringkas cepat tanpa mengubah makna. Balas JSON murni.',
          generation_config: { thinking_level: 'low' },
          store: false,
        });
        const raw = String(res.output_text || '');
        const s = raw.indexOf('{');
        const e = raw.lastIndexOf('}');
        if (s !== -1 && e > s) {
          const parsed = JSON.parse(raw.slice(s, e + 1));
          if (parsed?.title) title = String(parsed.title).toUpperCase().slice(0, 38);
          if (Array.isArray(parsed?.bullets) && parsed.bullets.length > 0) {
            bullets = parsed.bullets.map((b) => String(b).slice(0, 56)).slice(0, 3);
          }
        }
      } catch {
        // ignore summary polish error, keep exact user script
      }
    }
    return {
      preset,
      title,
      bullets,
      spokenScript: rawScript.slice(0, 420),
    };
  }

  // Generate polished MC/Host speech from short topic
  const topicText = cleanTopic || rawScript || `pembukaan acara ${groupName}`;
  const fallbackSpeech = `Halo semuanya, selamat datang di acara ${topicText}. Saya pemandu acara kalian hari ini. Mari kita nikmati momen kebersamaan yang seru, hangat, dan berkesan bersama seluruh rekan di ${groupName}.`;

  if (!hasGeminiKey()) {
    return {
      preset,
      title: topicText.toUpperCase().slice(0, 38),
      bullets: [topicText.slice(0, 52), `Diselenggarakan di ${groupName}`, 'Dipandu oleh Neara Host'],
      spokenScript: fallbackSpeech,
    };
  }

  try {
    const ai = getGeminiClient();
    const res = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Buat naskah pembawa acara / MC Bahasa Indonesia yang elegan, natural, dan profesional (35-52 kata, siap diucapkan lisan tanpa markdown/emoji) untuk topik berikut:
Mode: ${preset.label}
Ruang/Grup: ${groupName}
Topik/Acara: "${topicText}"

Balas HANYA JSON valid:
{
  "title": "JUDUL LAYAR PANGGUNG MAKS 34 KARAKTER",
  "bullets": ["Poin highlight 1", "Poin highlight 2", "Poin highlight 3"],
  "spokenScript": "Naskah ucapan pembawa acara 35-52 kata natural"
}`,
      system_instruction: 'Kamu adalah penulis naskah MC & host profesional Indonesia. Balas JSON murni.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    const raw = String(res.output_text || '');
    const s = raw.indexOf('{');
    const e = raw.lastIndexOf('}');
    if (s !== -1 && e > s) {
      const parsed = JSON.parse(raw.slice(s, e + 1));
      if (parsed?.spokenScript) {
        return {
          preset,
          title: String(parsed.title || fallbackTitle).toUpperCase().slice(0, 38),
          bullets: Array.isArray(parsed.bullets)
            ? parsed.bullets.map((b) => String(b).slice(0, 56)).slice(0, 3)
            : [topicText],
          spokenScript: String(parsed.spokenScript).replace(/[*_`#]/g, '').trim().slice(0, 460),
        };
      }
    }
  } catch {
    // fallback
  }

  return {
    preset,
    title: topicText.toUpperCase().slice(0, 38),
    bullets: [topicText.slice(0, 52), `Ruang: ${groupName}`, 'Neara Live Stage'],
    spokenScript: fallbackSpeech,
  };
}

async function renderPresenterStageBackground({ title, bullets = [], modeLabel = 'MC FORMAL', accent = '#38bdf8', slideImageUri = null }) {
  const W = 1280;
  const H = 720;
  const clock = `${formatCurrentTimeHHMM()} WIB`;
  const titleLines = wrapByWidth(title, 520, 34, true, 2);
  const titleSvg = titleLines
    .map((line, i) => `<text x="646" y="${214 + i * 42}" font-family="${FONT_FAMILY}" font-size="34" font-weight="900" fill="#ffffff">${esc(line)}</text>`)
    .join('\n');

  const rightPanelSvg = slideImageUri
    ? `
      <defs>
        <clipPath id="stageSlideClip">
          <rect x="646" y="294" width="540" height="252" rx="18"/>
        </clipPath>
      </defs>
      <rect x="642" y="290" width="548" height="260" rx="22" fill="#020617" stroke="${accent}" stroke-opacity="0.45" stroke-width="2.5"/>
      <image href="${slideImageUri}" x="646" y="294" width="540" height="252" preserveAspectRatio="xMidYMid slice" clip-path="url(#stageSlideClip)"/>
    `
    : `
      <line x1="646" y1="298" x2="1176" y2="298" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1.5"/>
      ${bullets
        .slice(0, 3)
        .map((b, i) => {
          const y = 348 + i * 62;
          return `
            <circle cx="660" cy="${y - 7}" r="6" fill="${accent}"/>
            <text x="684" y="${y}" font-family="${FONT_FAMILY}" font-size="24" font-weight="600" fill="#e2e8f0">${esc(b.slice(0, 44))}</text>
          `;
        })
        .join('\n')}
    `;

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="stBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#070d19"/>
      <stop offset="55%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#172038"/>
    </linearGradient>
    <radialGradient id="stageSpot" cx="0.24" cy="0.38" r="0.42">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#stBg)"/>
  <rect width="${W}" height="${H}" fill="url(#stageSpot)"/>

  <!-- Architectural studio backdrop vertical pillars -->
  <rect x="64" y="0" width="2" height="${H}" fill="#ffffff" fill-opacity="0.05"/>
  <rect x="536" y="0" width="2" height="${H}" fill="#ffffff" fill-opacity="0.06"/>
  <polygon points="100,0 440,0 530,720 10,720" fill="${accent}" fill-opacity="0.05"/>

  <!-- Top header bar -->
  <rect x="44" y="34" width="248" height="44" rx="10" fill="#0b1220" stroke="${accent}" stroke-opacity="0.5" stroke-width="1.5"/>
  <circle cx="70" cy="56" r="6" fill="#22c55e"/>
  <text x="90" y="63" font-family="${FONT_FAMILY}" font-size="18" font-weight="800" fill="#f8fafc" letter-spacing="1.5">ON AIR · STAGE</text>

  <rect x="1032" y="34" width="204" height="44" rx="10" fill="#0b1220" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.5"/>
  <text x="1134" y="63" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="800" fill="#cbd5e1">${esc(clock)}</text>

  <!-- Right LED Stage Screen -->
  <rect x="604" y="114" width="632" height="464" rx="28" fill="#0b1324" fill-opacity="0.88" stroke="${accent}" stroke-opacity="0.34" stroke-width="2"/>
  <rect x="646" y="148" width="174" height="32" rx="8" fill="${accent}" fill-opacity="0.18"/>
  <text x="733" y="170" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="${accent}" letter-spacing="2">${esc(modeLabel)}</text>
  ${titleSvg}
  ${rightPanelSvg}
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function renderPresenterStageForeground({ title, modeLabel = 'MC FORMAL', accent = '#38bdf8' }) {
  const W = 1280;
  const H = 720;
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="podiumGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e293b"/>
    </linearGradient>
  </defs>

  <!-- Sleek Stage Desk Rim -->
  <rect x="0" y="608" width="${W}" height="112" fill="url(#podiumGrad)"/>
  <rect x="0" y="608" width="${W}" height="4" fill="${accent}"/>

  <!-- Host Lower-third Nameplate -->
  <rect x="48" y="628" width="380" height="68" rx="14" fill="#020617" fill-opacity="0.82" stroke="${accent}" stroke-opacity="0.45" stroke-width="1.5"/>
  <rect x="64" y="644" width="6" height="36" rx="3" fill="${accent}"/>
  <text x="86" y="660" font-family="${FONT_FAMILY}" font-size="22" font-weight="900" fill="#ffffff">NEARA HOST</text>
  <text x="86" y="684" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="${accent}" letter-spacing="1.5">${esc(modeLabel)} · LIVE PRESENTER</text>

  <!-- Right bottom topic pill -->
  <text x="1232" y="670" text-anchor="end" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" fill="#cbd5e1">${esc(title.slice(0, 44))}</text>
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function renderPresenterVideo({ title, bullets, modeLabel, accent = '#38bdf8', slideImageUri = null, wavBuffer = null, durationSec = 8 }) {
  const bgPath = createTempFilePath('png');
  const fgPath = createTempFilePath('png');
  const audioPath = wavBuffer ? createTempFilePath('wav') : null;
  const outPath = createTempFilePath('mp4');
  const seqDir = path.join(os.tmpdir(), `neara-host-seq-${crypto.randomBytes(6).toString('hex')}`);

  try {
    let finalDuration = Math.max(4, Math.min(35, Number(durationSec) || 8));
    if (wavBuffer) {
      const probed = await getWavDurationSec(wavBuffer);
      if (probed > 0) finalDuration = Math.max(4, Math.min(35, probed + 0.6));
    }

    const FPS = 20;
    const [bgPng, fgPng, presenterSeq] = await Promise.all([
      renderPresenterStageBackground({ title, bullets, modeLabel, accent, slideImageUri }),
      renderPresenterStageForeground({ title, modeLabel, accent }),
      renderPresenterSequence({
        outputDir: seqDir,
        wavBuffer,
        durationSec: finalDuration,
        fps: FPS,
        width: 500,
        height: 520,
        accentColor: accent,
        outfitVariant: 'stage',
        hasRightVisual: true,
      }),
    ]);

    await Promise.all([
      fs.promises.writeFile(bgPath, bgPng),
      fs.promises.writeFile(fgPath, fgPng),
      ...(audioPath ? [fs.promises.writeFile(audioPath, wavBuffer)] : []),
    ]);

    const args = [
      '-y',
      '-loglevel', 'error',
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', bgPath,
      '-framerate', String(presenterSeq.fps), '-i', presenterSeq.pattern,
      '-loop', '1', '-t', finalDuration.toFixed(2), '-i', fgPath,
    ];
    if (audioPath) {
      args.push('-i', audioPath);
    } else {
      args.push('-f', 'lavfi', '-t', finalDuration.toFixed(2), '-i', 'anullsrc=channel_layout=mono:sample_rate=24000');
    }

    const filter = [
      '[0:v][1:v]overlay=x=46:y=116:shortest=1[v_host]',
      '[v_host][2:v]overlay=x=0:y=0:shortest=1[vout]',
    ].join(';');

    args.push(
      '-filter_complex', filter,
      '-map', '[vout]',
      '-map', '3:a',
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
      throw new Error('Hasil render video Presenter terlalu kecil atau rusak.');
    }
    return { buffer: mp4Buf, durationSec: finalDuration };
  } finally {
    await removeTempFile(bgPath);
    await removeTempFile(fgPath);
    if (audioPath) await removeTempFile(audioPath);
    await removeTempFile(outPath);
    await fs.promises.rm(seqDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  name: 'presenter',
  description: 'Pembawa Acara / MC Video Studio (MP4): host animasi berbicara dengan gestur muka, badan & tangan profesional!',
  command: ['presenter', 'mc'],
  alias: ['host', 'acara'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    presenter: '`.presenter [formal|santai|semangat|berita] <naskah atau buat topik>` (bisa reply gambar untuk slide)',
  },
  renderPresenterVideo,
  async execute(ctx) {
    const { text, prefix, rawMessage, sock, group, isGroup } = ctx;
    const raw = String(text || '').trim();
    if (!raw) {
      return [
        `Gunakan: \`${prefix}presenter [mode] <naskah atau topik>\``,
        'Mode tersedia: `formal`, `santai`, `semangat`, `berita`',
        '',
        'Contoh:',
        `• \`${prefix}presenter Selamat malam teman-teman, mari kita mulai rapat nongkrong malam ini!\``,
        `• \`${prefix}mc semangat buat pembukaan turnamen futsal mingguan\``,
        'Tips: Reply foto atau kontak untuk menampilkan gambar di layar panggung!',
      ].join('\n');
    }

    if (!hasGeminiKey()) {
      return 'Fitur Pembawa Acara Video (berbicara & gestur) membutuhkan *GEMINI_API_KEY* yang aktif di server.';
    }

    try {
      const parsed = parsePresenterInput(raw);
      const groupName = isGroup ? (group?.name || 'Grup Ini') : 'Neara Studio';

      let slideImageUri = null;
      const attachedBuf = await getAttachedImageBuffer(rawMessage);
      if (attachedBuf) {
        slideImageUri = await bufferToRoundedDataUri(attachedBuf, 540, 260, 18);
      } else {
        slideImageUri = await resolveMockupAvatarDataUri({
          rawMessage,
          sock,
          allowQuotedImageAsAvatar: true,
        });
      }

      const plan = await prepareHostPresentation({ ...parsed, groupName });
      const voice = await synthesizeStyledVoice(plan.spokenScript, {
        voice: plan.preset.voice,
        style: plan.preset.ttsStyle,
      });

      const { buffer, durationSec } = await renderPresenterVideo({
        title: plan.title,
        bullets: plan.bullets,
        modeLabel: plan.preset.label,
        accent: plan.preset.accent,
        slideImageUri,
        wavBuffer: voice.buffer,
      });

      const caption = `🎙️ *NEARA LIVE PRESENTER · ${plan.preset.label}*\n_${plan.title}_\n\n⏱️ ${Math.round(durationSec)} detik`;
      return {
        text: caption,
        media: {
          type: 'video',
          buffer,
          mimeType: 'video/mp4',
          fileName: 'neara-presenter.mp4',
          caption,
        },
      };
    } catch (err) {
      return formatGeminiError(err, 'Neara Presenter Studio');
    }
  },
};
