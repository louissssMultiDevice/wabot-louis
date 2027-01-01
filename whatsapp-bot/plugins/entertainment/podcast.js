'use strict';

/**
 * plugins/entertainment/podcast.js — Podcast Gosip Grup (2 Host, 2 Suara!)
 * Commands: .podcast [topik], .gosip [topik], .pod [topik]
 * - Reads recent group chat history (or custom topic)
 * - Generates witty 2-host Indonesian banter script (Raka & Naya) via gemini-helium
 * - Synthesizes dual-speaker audio via gemini-3.8-flash-tts (speech_config.speakers)
 * - Converts to WhatsApp-friendly OGG/Opus PTT + renders Spotify-style cover PNG
 */

const sharp = require('sharp');
const { getGeminiClient, hasGeminiKey, formatGeminiError } = require('../../lib/gemini');
const { synthesizePodcastAudio, wavBufferToOpus, wavBufferToMp3 } = require('../../lib/ttsAudio');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');
const { section } = require('../../lib/formatter');
const { esc, wrapByWidth, FONT_FAMILY } = require('./fakeMockupHelpers');
const { getGroupHistory } = require('../administration/groupAssistant');

const HOSTS = [
  { speaker: 'Raka', voice: 'Puck' },
  { speaker: 'Naya', voice: 'Kore' },
];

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

async function generatePodcastScript({ topic, transcript, groupName }) {
  const ai = getGeminiClient();
  const hasChat = Boolean(transcript && transcript.trim().length > 20);
  const prompt = hasChat
    ? `Kamu adalah penulis skrip podcast komedi gosip grup WhatsApp berbahasa Indonesia bernama "NEARA FM".
Nama grup: "${groupName || 'Grup Ini'}".
${topic ? `Fokus topik tambahan: "${topic}".\n` : ''}Berikut potongan obrolan terakhir di grup:
---
${transcript.slice(0, 4200)}
---
Tugas:
Buat skrip obrolan podcast seru, kocak, santai, dan relate antara dua host:
- Raka (cowok antusias, suka nyeletuk & heboh)
- Naya (cewek tajam, witty, suka ngebahas detail kecil)
WAJIB sebut nama asli member yang muncul di chat (tanpa kasar/toxic berlebihan).
Buat tepat 8 giliran dialog (bergantian Raka dan Naya), masing-masing 1–2 kalimat pendek padat (maks 28 kata per giliran) biar enak didengar ~40 detik.
Boleh pakai tag ekspresi natural seperti <laugh> atau <gasp> seperlunya (maks 1 per beberapa kalimat).

Balas HANYA dalam JSON valid format:
{
  "title": "Judul Episode Catchy (maks 48 karakter)",
  "episodeTag": "EPISODE SPESIAL",
  "summary": "Teaser 1 kalimat lucu",
  "turns": [
    { "speaker": "Raka", "style": "Antusias, hangat, gaya host radio", "text": "..." },
    { "speaker": "Naya", "style": "Witty, santai, suka ngegoda", "text": "..." }
  ]
}`
    : `Kamu adalah penulis skrip podcast komedi santai berbahasa Indonesia bernama "NEARA FM".
Nama grup/ruang: "${groupName || 'Sobat Neara'}".
Topik yang diminta: "${topic}".
Buat skrip obrolan seru, lucu, dan relatable antara dua host:
- Raka (cowok antusias, suka nyeletuk & heboh)
- Naya (cewek tajam, witty, suka ngasih plot twist)
Buat tepat 8 giliran dialog (bergantian Raka dan Naya), masing-masing 1–2 kalimat pendek padat (maks 28 kata per giliran) biar enak didengar ~40 detik.
Boleh pakai tag ekspresi natural seperti <laugh> atau <gasp> seperlunya.

Balas HANYA dalam JSON valid format:
{
  "title": "Judul Episode Catchy (maks 48 karakter)",
  "episodeTag": "NEARA FM ORIGINAL",
  "summary": "Teaser 1 kalimat lucu",
  "turns": [
    { "speaker": "Raka", "style": "Antusias, hangat, gaya host radio", "text": "..." },
    { "speaker": "Naya", "style": "Witty, santai, suka ngasih twist", "text": "..." }
  ]
}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction: 'Kamu adalah produser kreatif podcast Indonesia. Balas hanya dengan JSON murni tanpa penjelasan.',
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const parsed = extractJsonObject(interaction.output_text);
  if (!parsed || !Array.isArray(parsed.turns) || parsed.turns.length < 4) {
    throw new Error('Gagal menyusun naskah podcast dari Gemini.');
  }
  const turns = parsed.turns
    .map((t, i) => ({
      speaker: i % 2 === 0 ? (t.speaker === 'Naya' ? 'Naya' : 'Raka') : (t.speaker === 'Raka' ? 'Raka' : 'Naya'),
      style: String(t.style || 'Santai, akrab, ekspresif seperti podcaster Indonesia').slice(0, 120),
      text: String(t.text || '').replace(/[*_`#]/g, '').trim().slice(0, 280),
    }))
    .filter((t) => t.text.length > 0)
    .slice(0, 10);

  if (turns.length < 2) {
    throw new Error('Dialog podcast kosong.');
  }

  return {
    title: String(parsed.title || topic || `Gosip Panas ${groupName || 'Grup'}`).slice(0, 58),
    episodeTag: String(parsed.episodeTag || 'NEARA FM').toUpperCase().slice(0, 24),
    summary: String(parsed.summary || 'Obrolan seru bareng Raka & Naya.').slice(0, 160),
    turns,
  };
}

async function renderPodcastCover({ title, episodeTag = 'NEARA FM', groupName = 'Grup WhatsApp', summary = '', durationLabel = '0:42' }) {
  const W = 1080;
  const H = 1080;
  const titleLines = wrapByWidth(title, 820, 68, true, 3);
  const summaryLines = wrapByWidth(summary, 820, 28, false, 2);

  // Decorative studio waveform bars
  const heights = [34, 56, 84, 48, 102, 74, 114, 62, 92, 124, 78, 54, 106, 72, 46, 88, 66, 38, 76, 52, 96, 42, 64, 34];
  const barsSvg = heights
    .map((bh, i) => {
      const bx = 110 + i * 36;
      const by = 708 - Math.round(bh / 2);
      const opacity = (0.35 + (i % 4) * 0.15).toFixed(2);
      const color = i % 3 === 0 ? '#f59e0b' : '#2dd4bf';
      return `<rect x="${bx}" y="${by}" width="16" height="${bh}" rx="8" fill="${color}" fill-opacity="${opacity}"/>`;
    })
    .join('\n');

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="96" y="${308 + idx * 78}" font-family="${FONT_FAMILY}" font-size="66" font-weight="900" fill="#ffffff" letter-spacing="-1">${esc(line)}</text>`
    )
    .join('\n');

  const sumY = 308 + titleLines.length * 78 + 14;
  const summarySvg = summaryLines
    .map(
      (line, idx) =>
        `<text x="96" y="${sumY + idx * 38}" font-family="${FONT_FAMILY}" font-size="26" font-weight="500" fill="#cbd5e1">${esc(line)}</text>`
    )
    .join('\n');

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="podBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#071618"/>
      <stop offset="52%" stop-color="#0c2627"/>
      <stop offset="100%" stop-color="#1d1810"/>
    </linearGradient>
    <radialGradient id="podGlow1" cx="0.18" cy="0.2" r="0.58">
      <stop offset="0%" stop-color="#14b8a6" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#14b8a6" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="podGlow2" cx="0.86" cy="0.78" r="0.5">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="barLine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#2dd4bf"/>
      <stop offset="65%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#334155"/>
    </linearGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#podBg)"/>
  <rect width="${W}" height="${H}" fill="url(#podGlow1)"/>
  <rect width="${W}" height="${H}" fill="url(#podGlow2)"/>

  <!-- Subtle vinyl arcs -->
  <circle cx="960" cy="180" r="240" fill="none" stroke="#2dd4bf" stroke-opacity="0.09" stroke-width="2"/>
  <circle cx="960" cy="180" r="320" fill="none" stroke="#f59e0b" stroke-opacity="0.07" stroke-width="2"/>

  <!-- Outer studio frame -->
  <rect x="44" y="44" width="${W - 88}" height="${H - 88}" rx="44" fill="none" stroke="#99f6e4" stroke-opacity="0.18" stroke-width="2"/>

  <!-- Header Brand -->
  <rect x="96" y="100" width="60" height="60" rx="18" fill="#0f766e"/>
  <circle cx="126" cy="126" r="10" fill="none" stroke="#ffffff" stroke-width="4"/>
  <path d="M 110 144 C 114 134, 138 134, 142 144" fill="none" stroke="#2dd4bf" stroke-width="4" stroke-linecap="round"/>
  <text x="176" y="128" font-family="${FONT_FAMILY}" font-size="30" font-weight="900" fill="#ffffff" letter-spacing="3">NEARA FM</text>
  <text x="176" y="156" font-family="${FONT_FAMILY}" font-size="20" font-weight="600" fill="#5eead4" letter-spacing="1">${esc(episodeTag)} · ${esc(groupName.slice(0, 26))}</text>

  <!-- Live ON AIR dot -->
  <rect x="794" y="106" width="190" height="46" rx="23" fill="#dc2626" fill-opacity="0.18" stroke="#f87171" stroke-opacity="0.55" stroke-width="1.5"/>
  <circle cx="826" cy="129" r="7" fill="#ef4444"/>
  <text x="844" y="136" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#fecaca" letter-spacing="2">PODCAST</text>

  <!-- Title & Summary -->
  ${titleSvg}
  ${summarySvg}

  <!-- Waveform -->
  ${barsSvg}

  <!-- Player progress line -->
  <rect x="96" y="804" width="888" height="10" rx="5" fill="#1e293b"/>
  <rect x="96" y="804" width="520" height="10" rx="5" fill="url(#barLine)"/>
  <circle cx="616" cy="809" r="14" fill="#fef3c7" stroke="#f59e0b" stroke-width="4"/>
  <text x="96" y="844" font-family="${FONT_FAMILY}" font-size="21" font-weight="700" fill="#94a3b8">0:00</text>
  <text x="984" y="844" text-anchor="end" font-family="${FONT_FAMILY}" font-size="21" font-weight="700" fill="#94a3b8">${esc(durationLabel)}</text>

  <!-- Divider -->
  <line x1="96" y1="876" x2="984" y2="876" stroke="#334155" stroke-width="1.5"/>

  <!-- Hosts Footer -->
  <g transform="translate(96, 904)">
    <circle cx="32" cy="32" r="32" fill="#0d9488"/>
    <text x="32" y="43" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="28" font-weight="900" fill="#ffffff">R</text>
    <text x="78" y="28" font-family="${FONT_FAMILY}" font-size="23" font-weight="800" fill="#ffffff">Raka</text>
    <text x="78" y="53" font-family="${FONT_FAMILY}" font-size="17" font-weight="500" fill="#5eead4">Host 1 · Puck</text>
  </g>
  <g transform="translate(360, 904)">
    <circle cx="32" cy="32" r="32" fill="#d97706"/>
    <text x="32" y="43" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="28" font-weight="900" fill="#ffffff">N</text>
    <text x="78" y="28" font-family="${FONT_FAMILY}" font-size="23" font-weight="800" fill="#ffffff">Naya</text>
    <text x="78" y="53" font-family="${FONT_FAMILY}" font-size="17" font-weight="500" fill="#fcd34d">Host 2 · Kore</text>
  </g>

  <text x="984" y="944" text-anchor="end" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="#64748b">Neara Bot · Dekat Meski Jauh</text>
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png({ compressionLevel: 7 }).toBuffer();
}

module.exports = {
  name: 'podcast',
  description: 'Podcast Gosip Grup 2 Host 2 Suara (Raka & Naya) otomatis dari chat terakhir atau topik bebas lengkap dengan Cover Spotify-style.',
  command: ['podcast', 'gosip', 'pod'],
  alias: ['nearafm', 'podcastgrup'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    podcast: '`.podcast` (gosipin chat terakhir grup) atau `.podcast <topik seru>`',
    gosip: '`.gosip` atau `.gosip drama begadang`',
  },
  renderPodcastCover,
  generatePodcastScript,
  async execute(ctx) {
    const { text, prefix, chatId, group, isGroup } = ctx;
    if (!hasGeminiKey()) {
      return `Fitur Podcast Gosip Grup memerlukan *GEMINI_API_KEY* yang aktif di server.`;
    }

    const topic = String(text || '').trim();
    const history = typeof getGroupHistory === 'function' ? getGroupHistory(chatId, 50) : [];
    const transcript = history.map((m) => `${m.name}: ${m.text}`).join('\n');

    if (!topic && history.length < 3) {
      return section('Podcast Gosip Grup (NEARA FM)', [
        `Obrolan terbaru belum cukup (minimal 3 pesan teks di memori).`,
        '',
        `Kamu bisa langsung kasih topik bebas:`,
        `• \`${prefix}podcast kenapa orang suka ghosting\``,
        `• \`${prefix}gosip siapa paling sering telat nongkrong\``,
      ]);
    }

    try {
      const groupName = isGroup ? (group?.name || 'Grup Ini') : 'Obrolan Pribadi';
      const script = await generatePodcastScript({ topic, transcript, groupName });

      const wav = await synthesizePodcastAudio(script.turns, { speakers: HOSTS });
      let audioBuffer = wav.buffer;
      let audioMime = wav.mimeType || 'audio/wav';
      let audioFile = 'neara-podcast.wav';
      let isPtt = false;

      try {
        audioBuffer = await wavBufferToOpus(wav.buffer);
        audioMime = 'audio/ogg; codecs=opus';
        audioFile = 'neara-podcast.ogg';
        isPtt = true;
      } catch {
        try {
          audioBuffer = await wavBufferToMp3(wav.buffer, '96k');
          audioMime = 'audio/mpeg';
          audioFile = 'neara-podcast.mp3';
          isPtt = false;
        } catch {
          // fallback raw wav
        }
      }

      const estimatedSec = Math.max(15, Math.min(95, Math.round(script.turns.reduce((s, t) => s + t.text.split(/\s+/).length, 0) / 2.4)));
      const durationLabel = `${Math.floor(estimatedSec / 60)}:${String(estimatedSec % 60).padStart(2, '0')}`;

      const coverBuffer = await renderPodcastCover({
        title: script.title,
        episodeTag: script.episodeTag,
        groupName,
        summary: script.summary,
        durationLabel,
      });

      const caption = section(`NEARA FM · ${script.title}`, [
        `_${script.summary}_`,
        '',
        `Host: *Raka* (Puck) & *Naya* (Kore)`,
        history.length >= 3 && !topic
          ? `Sumber: *${history.length} chat terakhir* di ${groupName}`
          : `Topik: *${topic}*`,
        `Segera putar audio podcast di bawah ini!`,
      ]);

      return {
        text: caption,
        media: {
          type: 'image',
          buffer: coverBuffer,
          mimeType: 'image/png',
          fileName: 'neara-podcast-cover.png',
          caption,
        },
        extraMedia: [
          {
            type: 'audio',
            buffer: audioBuffer,
            mimeType: audioMime,
            fileName: audioFile,
            ptt: isPtt,
          },
        ],
        keepTextWithMedia: false,
      };
    } catch (err) {
      return formatGeminiError(err, 'Podcast Gosip Grup');
    }
  },
};
