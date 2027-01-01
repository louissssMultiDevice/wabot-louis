'use strict';

/**
 * plugins/entertainment/roast.js — AI Voice Roast (Stand-Up Comedy Voice Note + Stage Poster PNG)
 * Commands: .roast [@target / topik], .roasting [@target / topik], .standup, .bakar
 * - Analyzes recent group chat history (and replied/mentioned member lines if present) via gemini-helium
 * - Writes sharp, playful Indonesian stand-up comedy set (safe, zero hate speech)
 * - Synthesizes stand-up comedian Voice Note via gemini-3.8-flash-lite-tts (Puck) + OGG/Opus PTT
 * - Renders NEARA COMEDY CLUB Stage Poster PNG featuring target avatar & punchline
 */

const sharp = require('sharp');
const { getGeminiClient, hasGeminiKey, formatGeminiError } = require('../../lib/gemini');
const { synthesizeStyledVoice, wavBufferToOpus, wavBufferToMp3 } = require('../../lib/ttsAudio');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');
const { section } = require('../../lib/formatter');
const { getGroupHistory } = require('../administration/groupAssistant');
const {
  esc,
  wrapByWidth,
  FONT_FAMILY,
  resolveMockupAvatarDataUri,
  extractContextInfo,
  renderAvatarSvg,
} = require('./fakeMockupHelpers');

function extractJsonObject(raw) {
  const txt = String(raw || '').trim();
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : txt;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function generateRoastSet({ targetName, contextHint, targetMessages, groupTranscript, groupName }) {
  const ai = getGeminiClient();
  const prompt = `Kamu adalah komika stand-up comedy Indonesia yang tajam, sarkas halus, Jaksel-relate, dan BIKIN NGAKAK (bukan hate speech, dilarang menghina fisik/SARA/keluarga, fokus ke kebiasaan chat, gaya ngomong, jam online, alasan telat, atau topik yang diberikan).

Target roast: "${targetName}"
Ruang/grup: "${groupName}"
${contextHint ? `Konteks/bahan tambahan dari user: "${contextHint}"\n` : ''}${
    targetMessages.length > 0
      ? `Chat terbaru dari ${targetName}:\n${targetMessages.slice(-15).join('\n')}\n\n`
      : ''
  }${
    groupTranscript
      ? `Suasana obrolan grup terakhir:\n${groupTranscript.slice(0, 2600)}\n`
      : ''
  }
Tugas:
Buat 1 bit stand-up comedy Voice Note singkat Bahasa Indonesia (~20–30 detik pas dibacakan) yang langsung nge-roast "${targetName}".
- Kalimat pembuka langsung nyelekit lucu, ada callback/plot twist komedi di tengah, dan punchline penutup yang ngena.
- Panjang spokenScript: 55–80 kata, kalimat natural lisan tanpa bullet/markdown/emoji teks. Boleh sisipkan maks 1 tag <laugh> jika pas.

Balas HANYA JSON valid:
{
  "stageTitle": "Judul Poster Komedi (maks 34 karakter)",
  "heatLabel": "LABEL PEDAS (mis. ROAST LEVEL: GOSONG)",
  "punchline": "1 kalimat punchline paling tajam untuk dicetak di poster (maks 105 karakter)",
  "spokenScript": "Teks stand-up voice note lengkap 55-80 kata dalam Bahasa Indonesia natural"
}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction: 'Kamu adalah penulis materi stand-up comedy Indonesia papan atas. Balas hanya JSON murni.',
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const parsed = extractJsonObject(interaction.output_text);
  if (!parsed || !parsed.spokenScript) {
    throw new Error('Gagal meracik materi roasting dari Gemini.');
  }

  return {
    stageTitle: String(parsed.stageTitle || `ROASTING ${targetName.toUpperCase()}`).slice(0, 44),
    heatLabel: String(parsed.heatLabel || 'STAND-UP SPECIAL').toUpperCase().slice(0, 28),
    punchline: String(parsed.punchline || parsed.spokenScript).replace(/[*_`#"]/g, '').trim().slice(0, 120),
    spokenScript: String(parsed.spokenScript).replace(/[*_`#]/g, '').trim().slice(0, 650),
  };
}

async function renderRoastPoster({ targetName, stageTitle, heatLabel, punchline, avatarDataUri = null, groupName = 'Neara Club' }) {
  const W = 1080;
  const H = 1080;
  const titleLines = wrapByWidth(stageTitle, 820, 56, true, 2);
  const punchLines = wrapByWidth(`"${punchline}"`, 820, 32, false, 3);

  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="540" y="${234 + i * 64}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="56" font-weight="900" fill="#fffbeb" letter-spacing="-0.5">${esc(line)}</text>`
    )
    .join('\n');

  const punchSvg = punchLines
    .map(
      (line, i) =>
        `<text x="540" y="${796 + i * 44}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="32" font-weight="600" fill="#fef3c7">${esc(line)}</text>`
    )
    .join('\n');

  const avatarSvg = renderAvatarSvg(540, 476, 118, targetName, avatarDataUri, '#f59e0b');

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="rstBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1a0808"/>
      <stop offset="48%" stop-color="#270e0a"/>
      <stop offset="100%" stop-color="#0d0908"/>
    </linearGradient>
    <radialGradient id="spotGlow" cx="0.5" cy="0.44" r="0.46">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#dc2626" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#dc2626" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#rstBg)"/>
  <rect width="${W}" height="${H}" fill="url(#spotGlow)"/>

  <!-- Stage spotlight cone -->
  <polygon points="360,0 720,0 920,760 160,760" fill="#fbbf24" fill-opacity="0.06"/>

  <!-- Brick / Comedy Club Subtle Frame -->
  <rect x="44" y="44" width="${W - 88}" height="${H - 88}" rx="36" fill="none" stroke="#f59e0b" stroke-opacity="0.36" stroke-width="2.5"/>

  <!-- Club Header -->
  <text x="540" y="114" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#fbbf24" letter-spacing="6">NEARA COMEDY CLUB</text>
  <text x="540" y="150" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="#fca5a5" letter-spacing="3">${esc(heatLabel)} · ${esc(groupName.slice(0, 24))}</text>

  <!-- Stage Title -->
  ${titleSvg}

  <!-- Target Spotlight Avatar -->
  <circle cx="540" cy="476" r="144" fill="none" stroke="#fbbf24" stroke-opacity="0.22" stroke-width="2" stroke-dasharray="10 8"/>
  ${avatarSvg}

  <!-- Mic silhouette badge below avatar -->
  <rect x="330" y="616" width="420" height="64" rx="16" fill="#dc2626"/>
  <text x="540" y="657" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="30" font-weight="900" fill="#ffffff">${esc(targetName.slice(0, 24))}</text>

  <!-- Punchline Box -->
  <rect x="86" y="724" width="908" height="218" rx="26" fill="#1c120e" fill-opacity="0.9" stroke="#f59e0b" stroke-opacity="0.28" stroke-width="2"/>
  ${punchSvg}

  <text x="540" y="996" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="#a8a29e" letter-spacing="2">PUTAR VOICE NOTE DI BAWAH · HIBURAN SEMATA</text>
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png({ compressionLevel: 7 }).toBuffer();
}

module.exports = {
  name: 'roast',
  description: 'AI Voice Roast (Stand-Up Comedy Voice Note): analisis gaya chat member atau topik lalu kirim VN komika + Poster Comedy Club!',
  command: ['roast', 'roasting'],
  alias: ['standup', 'bakar'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    roast: '`.roast @target [konteks]` | reply pesan `.roast` | `.roast <topik>`',
  },
  renderRoastPoster,
  generateRoastSet,
  async execute(ctx) {
    const { text, rawMessage, sock, chatId, group, isGroup, senderName } = ctx;
    if (!hasGeminiKey()) {
      return 'Fitur AI Voice Roast membutuhkan *GEMINI_API_KEY* yang aktif di server.';
    }

    const ctxInfo = extractContextInfo(rawMessage);
    const mentioned = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid[0] : '';
    const repliedJid = ctxInfo?.participant || '';
    const targetJid = mentioned || repliedJid || '';

    let targetName = '';
    if (targetJid) {
      targetName = targetJid.split('@')[0];
      if (isGroup && sock && typeof sock.groupMetadata === 'function') {
        try {
          const meta = await sock.groupMetadata(chatId);
          const found = (meta?.participants || []).find(
            (p) => p.id === targetJid || p.jid === targetJid || p.lid === targetJid
          );
          if (found?.notify || found?.name) targetName = found.notify || found.name;
        } catch {
          // ignore
        }
      }
    }

    const cleanHint = String(text || '').replace(/@\d+/g, '').trim();
    if (!targetName) {
      if (cleanHint) {
        const firstToken = cleanHint.split(/\s+/)[0];
        targetName = cleanHint.length <= 28 ? cleanHint : firstToken;
      } else {
        targetName = isGroup ? (group?.name || 'Warga Grup') : (senderName || 'Kamu');
      }
    }

    const history = typeof getGroupHistory === 'function' ? getGroupHistory(chatId, 60) : [];
    const targetMsgs = history
      .filter((m) => m.name && m.name.toLowerCase().includes(targetName.toLowerCase()))
      .map((m) => `${m.name}: ${m.text}`);
    const groupTranscript = history.map((m) => `${m.name}: ${m.text}`).join('\n');

    try {
      const groupName = isGroup ? (group?.name || 'Grup Ini') : 'Obrolan Neara';
      const set = await generateRoastSet({
        targetName,
        contextHint: cleanHint,
        targetMessages: targetMsgs,
        groupTranscript,
        groupName,
      });

      const avatarDataUri = await resolveMockupAvatarDataUri({
        rawMessage,
        sock,
        allowQuotedImageAsAvatar: true,
      });

      const posterBuffer = await renderRoastPoster({
        targetName,
        stageTitle: set.stageTitle,
        heatLabel: set.heatLabel,
        punchline: set.punchline,
        avatarDataUri,
        groupName,
      });

      const wav = await synthesizeStyledVoice(set.spokenScript, {
        voice: 'Puck',
        style: 'Stand-up comedian Indonesia yang santai, sarkas halus, jenaka, ekspresif, dan timing komedinya pas',
      });

      let audioPayload;
      try {
        const ogg = await wavBufferToOpus(wav.buffer);
        audioPayload = { type: 'audio', buffer: ogg, mimeType: 'audio/ogg; codecs=opus', fileName: 'neara-roast.ogg', ptt: true };
      } catch {
        try {
          const mp3 = await wavBufferToMp3(wav.buffer, '96k');
          audioPayload = { type: 'audio', buffer: mp3, mimeType: 'audio/mpeg', fileName: 'neara-roast.mp3', ptt: false };
        } catch {
          audioPayload = { type: 'audio', buffer: wav.buffer, mimeType: 'audio/wav', fileName: 'neara-roast.wav', ptt: false };
        }
      }

      const caption = section(`NEARA COMEDY CLUB · ${set.stageTitle}`, [
        `Target: *${targetName}*`,
        `_"${set.punchline}"_`,
        '',
        'Putar voice note stand-up di bawah ini!',
      ]);

      return {
        text: caption,
        media: {
          type: 'image',
          buffer: posterBuffer,
          mimeType: 'image/png',
          fileName: 'neara-roast-poster.png',
          caption,
        },
        extraMedia: [audioPayload],
        keepTextWithMedia: false,
      };
    } catch (err) {
      return formatGeminiError(err, 'AI Voice Roast');
    }
  },
};
