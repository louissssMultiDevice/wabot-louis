'use strict';

/**
 * plugins/entertainment/tarot.js — Neara Tarot Canvas & Suara Peramal Langsung di Chat (Tanpa Web)
 * Commands:
 *  - .tarot [cinta|karier|keuangan|umum|pertanyaan] [@teman]
 *  - .ramal [topik / pertanyaan]
 *  - Alias: .ramalan, .peramal
 * Langsung tarik 3 kartu Major Arcana (Masa Lalu, Masa Kini, Masa Depan), kirim Canvas PNG + bacain via Voice Note!
 */

const sharp = require('sharp');
const tarotDeck = require('../../lib/tarotDeck');
const { hasGeminiKey } = require('../../lib/gemini');
const { synthesizeStyledVoice, wavBufferToOpus, wavBufferToMp3 } = require('../../lib/ttsAudio');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');
const { section } = require('../../lib/formatter');
const { esc, wrapByWidth, extractContextInfo, FONT_FAMILY } = require('./fakeMockupHelpers');

function renderTarotGlyphSvg(symbol, cx, cy, color = '#d4af37', reversed = false) {
  const rot = reversed ? ` transform="rotate(180 ${cx} ${cy})"` : '';
  let inner = '';

  switch (symbol) {
    case 'crescent':
    case 'moon':
      inner = `<path d="M ${cx + 14} ${cy - 32} C ${cx - 12} ${cy - 28}, ${cx - 26} ${cy - 10}, ${cx - 26} ${cy} C ${cx - 26} ${cy + 14}, ${cx - 12} ${cy + 28}, ${cx + 14} ${cy + 32} C ${cx - 2} ${cy + 24}, ${cx - 8} ${cy + 13}, ${cx - 8} ${cy} C ${cx - 8} ${cy - 13}, ${cx - 2} ${cy - 24}, ${cx + 14} ${cy - 32} Z" fill="${color}"/>`;
      break;
    case 'sun':
    case 'sun_spiral':
      inner = `
        <circle cx="${cx}" cy="${cy}" r="18" fill="none" stroke="${color}" stroke-width="3.2"/>
        <circle cx="${cx}" cy="${cy}" r="6.5" fill="${color}"/>
        ${[0, 45, 90, 135, 180, 225, 270, 315]
          .map((deg) => {
            const rad = (deg * Math.PI) / 180;
            const x1 = cx + Math.cos(rad) * 24;
            const y1 = cy + Math.sin(rad) * 24;
            const x2 = cx + Math.cos(rad) * 36;
            const y2 = cy + Math.sin(rad) * 36;
            return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.8" stroke-linecap="round"/>`;
          })
          .join('')}
      `;
      break;
    case 'star':
      inner = `<polygon points="${cx},${cy - 36} ${cx + 9},${cy - 9} ${cx + 36},${cy} ${cx + 9},${cy + 9} ${cx},${cy + 36} ${cx - 9},${cy + 9} ${cx - 36},${cy} ${cx - 9},${cy - 9}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/><circle cx="${cx}" cy="${cy}" r="4.5" fill="${color}"/>`;
      break;
    case 'twin_hearts':
      inner = `<circle cx="${cx - 13}" cy="${cy}" r="17" fill="none" stroke="${color}" stroke-width="2.8"/><circle cx="${cx + 13}" cy="${cy}" r="17" fill="none" stroke="${color}" stroke-width="2.8"/><circle cx="${cx}" cy="${cy}" r="4" fill="${color}"/>`;
      break;
    case 'scales':
      inner = `<line x1="${cx}" y1="${cy - 30}" x2="${cx}" y2="${cy + 30}" stroke="${color}" stroke-width="3"/><line x1="${cx - 28}" y1="${cy - 15}" x2="${cx + 28}" y2="${cy - 15}" stroke="${color}" stroke-width="3"/><polygon points="${cx - 28},${cy - 15} ${cx - 38},${cy + 11} ${cx - 18},${cy + 11}" fill="none" stroke="${color}" stroke-width="2.4"/><polygon points="${cx + 28},${cy - 15} ${cx + 18},${cy + 11} ${cx + 38},${cy + 11}" fill="none" stroke="${color}" stroke-width="2.4"/>`;
      break;
    case 'lightning':
      inner = `<polygon points="${cx + 6},${cy - 34} ${cx - 17},${cy + 2} ${cx},${cy + 2} ${cx - 10},${cy + 34} ${cx + 19},${cy - 4} ${cx + 2},${cy - 4}" fill="${color}"/>`;
      break;
    case 'infinity':
      inner = `<path d="M ${cx} ${cy} C ${cx - 12} ${cy - 20}, ${cx - 34} ${cy - 18}, ${cx - 34} ${cy} C ${cx - 34} ${cy + 18}, ${cx - 12} ${cy + 20}, ${cx} ${cy} C ${cx + 12} ${cy - 20}, ${cx + 34} ${cy - 18}, ${cx + 34} ${cy} C ${cx + 34} ${cy + 18}, ${cx + 12} ${cy + 20}, ${cx} ${cy} Z" fill="none" stroke="${color}" stroke-width="3.2"/>`;
      break;
    case 'venus':
      inner = `<circle cx="${cx}" cy="${cy - 10}" r="18" fill="none" stroke="${color}" stroke-width="3"/><line x1="${cx}" y1="${cy + 8}" x2="${cx}" y2="${cy + 34}" stroke="${color}" stroke-width="3"/><line x1="${cx - 12}" y1="${cy + 22}" x2="${cx + 12}" y2="${cy + 22}" stroke="${color}" stroke-width="3"/>`;
      break;
    case 'crown':
      inner = `<polygon points="${cx - 30},${cy + 18} ${cx - 32},${cy - 12} ${cx - 14},${cy + 2} ${cx},${cy - 22} ${cx + 14},${cy + 2} ${cx + 32},${cy - 12} ${cx + 30},${cy + 18}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/><line x1="${cx - 30}" y1="${cy + 26}" x2="${cx + 30}" y2="${cy + 26}" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`;
      break;
    case 'keys':
      inner = `<circle cx="${cx - 14}" cy="${cy - 12}" r="11" fill="none" stroke="${color}" stroke-width="2.8"/><line x1="${cx - 6}" y1="${cy - 4}" x2="${cx + 22}" y2="${cy + 24}" stroke="${color}" stroke-width="3"/><line x1="${cx + 14}" y1="${cy + 16}" x2="${cx + 24}" y2="${cy + 6}" stroke="${color}" stroke-width="2.8"/><circle cx="${cx + 14}" cy="${cy - 12}" r="11" fill="none" stroke="${color}" stroke-width="2.8"/><line x1="${cx + 6}" y1="${cy - 4}" x2="${cx - 22}" y2="${cy + 24}" stroke="${color}" stroke-width="3"/>`;
      break;
    case 'chariot':
      inner = `<circle cx="${cx}" cy="${cy}" r="26" fill="none" stroke="${color}" stroke-width="2.8"/><polygon points="${cx},${cy - 34} ${cx + 16},${cy - 14} ${cx - 16},${cy - 14}" fill="${color}"/><line x1="${cx - 26}" y1="${cy}" x2="${cx + 26}" y2="${cy}" stroke="${color}" stroke-width="2.4"/><line x1="${cx}" y1="${cy - 26}" x2="${cx}" y2="${cy + 26}" stroke="${color}" stroke-width="2.4"/>`;
      break;
    case 'lion':
      inner = `<circle cx="${cx}" cy="${cy}" r="24" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="6 4"/><circle cx="${cx}" cy="${cy}" r="14" fill="none" stroke="${color}" stroke-width="2.6"/><circle cx="${cx}" cy="${cy}" r="4.5" fill="${color}"/>`;
      break;
    case 'lantern':
      inner = `<polygon points="${cx},${cy - 30} ${cx + 18},${cy - 12} ${cx + 14},${cy + 22} ${cx - 14},${cy + 22} ${cx - 18},${cy - 12}" fill="none" stroke="${color}" stroke-width="2.8"/><circle cx="${cx}" cy="${cy + 2}" r="6" fill="${color}"/><line x1="${cx - 18}" y1="${cy + 28}" x2="${cx + 18}" y2="${cy + 28}" stroke="${color}" stroke-width="2.8"/>`;
      break;
    case 'wheel':
      inner = `<circle cx="${cx}" cy="${cy}" r="28" fill="none" stroke="${color}" stroke-width="3"/><circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="${color}" stroke-width="2.2"/><line x1="${cx}" y1="${cy - 28}" x2="${cx}" y2="${cy + 28}" stroke="${color}" stroke-width="2"/><line x1="${cx - 28}" y1="${cy}" x2="${cx + 28}" y2="${cy}" stroke="${color}" stroke-width="2"/><line x1="${cx - 20}" y1="${cy - 20}" x2="${cx + 20}" y2="${cy + 20}" stroke="${color}" stroke-width="2"/><line x1="${cx + 20}" y1="${cy - 20}" x2="${cx - 20}" y2="${cy + 20}" stroke="${color}" stroke-width="2"/>`;
      break;
    case 'halo':
      inner = `<ellipse cx="${cx}" cy="${cy - 18}" rx="24" ry="8" fill="none" stroke="${color}" stroke-width="2.8"/><line x1="${cx}" y1="${cy - 10}" x2="${cx}" y2="${cy + 28}" stroke="${color}" stroke-width="3"/><line x1="${cx - 16}" y1="${cy + 8}" x2="${cx + 16}" y2="${cy + 8}" stroke="${color}" stroke-width="2.8"/>`;
      break;
    case 'eclipse':
      inner = `<circle cx="${cx}" cy="${cy}" r="25" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="3"/><circle cx="${cx + 7}" cy="${cy - 4}" r="18" fill="#131c31" stroke="${color}" stroke-width="2"/>`;
      break;
    case 'chalice':
      inner = `<path d="M ${cx - 22} ${cy - 22} Q ${cx - 22} ${cy + 6} ${cx} ${cy + 6} Q ${cx + 22} ${cy + 6} ${cx + 22} ${cy - 22} Z" fill="none" stroke="${color}" stroke-width="3"/><line x1="${cx}" y1="${cy + 6}" x2="${cx}" y2="${cy + 28}" stroke="${color}" stroke-width="3"/><line x1="${cx - 16}" y1="${cy + 28}" x2="${cx + 16}" y2="${cy + 28}" stroke="${color}" stroke-width="3"/>`;
      break;
    case 'chains':
      inner = `<rect x="${cx - 26}" y="${cy - 12}" width="26" height="16" rx="8" fill="none" stroke="${color}" stroke-width="3" transform="rotate(-25 ${cx - 13} ${cy - 4})"/><rect x="${cx}" y="${cy - 4}" width="26" height="16" rx="8" fill="none" stroke="${color}" stroke-width="3" transform="rotate(-25 ${cx + 13} ${cy + 4})"/>`;
      break;
    case 'trumpet':
      inner = `<polygon points="${cx - 24},${cy - 8} ${cx + 24},${cy - 26} ${cx + 24},${cy + 26} ${cx - 24},${cy + 8}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linejoin="round"/><line x1="${cx}" y1="${cy + 14}" x2="${cx}" y2="${cy + 32}" stroke="${color}" stroke-width="2.6"/>`;
      break;
    case 'wreath':
      inner = `<ellipse cx="${cx}" cy="${cy}" rx="23" ry="30" fill="none" stroke="${color}" stroke-width="3.2" stroke-dasharray="8 4"/><circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="${color}" stroke-width="2.5"/>`;
      break;
    default:
      inner = `<circle cx="${cx}" cy="${cy}" r="28" fill="none" stroke="${color}" stroke-width="2.5"/><polygon points="${cx},${cy - 24} ${cx + 21},${cy + 15} ${cx - 21},${cy + 15}" fill="none" stroke="${color}" stroke-width="2.5"/><circle cx="${cx}" cy="${cy}" r="4.5" fill="${color}"/>`;
      break;
  }

  return `<g${rot}>${inner}</g>`;
}

async function renderTarotSpreadCard({ topicLabel, question, seekerName, cards = [], reading = null }) {
  const W = 1080;
  const headlineLines = wrapByWidth(reading?.headline || 'Tebaran Kartu Takdir', 840, 40, true, 1);
  const sumLines = wrapByWidth(reading?.summary || '', 740, 22, false, 3);
  const pastLines = wrapByWidth(reading?.past || '', 740, 19, false, 2);
  const presentLines = wrapByWidth(reading?.present || '', 740, 19, false, 2);
  const futureLines = wrapByWidth(reading?.future || '', 740, 19, false, 2);
  const advLines = wrapByWidth(`Saran: ${reading?.advice || ''}`, 740, 21, false, 3);
  const qHint = question ? ` · "${question.slice(0, 44)}${question.length > 44 ? '…' : ''}"` : '';

  const cardBoxes = cards.slice(0, 3).map((c, idx) => {
    const cx = 216 + idx * 324;
    const cy = 414;
    const glyphColor = c.reversed ? '#f59e0b' : '#fde68a';
    const glyph = renderTarotGlyphSvg(c.symbol, cx, cy - 18, glyphColor, c.reversed);
    return `
      <g>
        <rect x="${cx - 134}" y="${cy - 182}" width="268" height="364" rx="22" fill="#131c31" stroke="#d4af37" stroke-width="2.5"/>
        <rect x="${cx - 122}" y="${cy - 170}" width="244" height="340" rx="15" fill="none" stroke="#d4af37" stroke-opacity="0.28" stroke-width="1.5"/>
        <!-- Corner filigree dots -->
        <circle cx="${cx - 110}" cy="${cy - 158}" r="2.5" fill="#d4af37" fill-opacity="0.6"/>
        <circle cx="${cx + 110}" cy="${cy - 158}" r="2.5" fill="#d4af37" fill-opacity="0.6"/>
        <circle cx="${cx - 110}" cy="${cy + 158}" r="2.5" fill="#d4af37" fill-opacity="0.6"/>
        <circle cx="${cx + 110}" cy="${cy + 158}" r="2.5" fill="#d4af37" fill-opacity="0.6"/>

        <text x="${cx}" y="${cy - 134}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#94a3b8" letter-spacing="2">${esc(c.position.toUpperCase())}</text>
        <text x="${cx}" y="${cy - 98}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="900" fill="#d4af37">${esc(c.roman)}</text>
        ${glyph}
        <text x="${cx}" y="${cy + 74}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="21" font-weight="800" fill="#ffffff">${esc(c.name)}</text>
        <text x="${cx}" y="${cy + 102}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="600" fill="#cbd5e1">${esc(c.idName)}</text>
        <rect x="${cx - 56}" y="${cy + 124}" width="112" height="28" rx="8" fill="${c.reversed ? '#451a03' : '#064e3b'}" stroke="${c.reversed ? '#f59e0b' : '#10b981'}" stroke-opacity="0.6" stroke-width="1.2"/>
        <text x="${cx}" y="${cy + 143}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="${c.reversed ? '#fbbf24' : '#34d399'}" letter-spacing="1">${c.reversed ? 'TERBALIK' : 'TEGAK'}</text>
      </g>
    `;
  }).join('\n');

  // Dynamic Y layout so multi-line interpretations never overlap or clip
  let cursorY = 684;
  const sumSvg = sumLines.map((l) => {
    const y = cursorY;
    cursorY += 32;
    return `<text x="120" y="${y}" font-family="${FONT_FAMILY}" font-size="22" font-weight="600" fill="#f8fafc">${esc(l)}</text>`;
  }).join('\n');

  const div1Y = cursorY + 10;
  cursorY = div1Y + 40;

  const sections = [
    { label: `01 · MASA LALU — ${cards[0]?.name || ''}`, lines: pastLines },
    { label: `02 · MASA KINI — ${cards[1]?.name || ''}`, lines: presentLines },
    { label: `03 · MASA DEPAN — ${cards[2]?.name || ''}`, lines: futureLines },
  ];

  const posSvg = sections.map((sec) => {
    const titleY = cursorY;
    cursorY += 30;
    const rows = sec.lines.map((l) => {
      const y = cursorY;
      cursorY += 27;
      return `<text x="120" y="${y}" font-family="${FONT_FAMILY}" font-size="19" font-weight="500" fill="#cbd5e1">${esc(l)}</text>`;
    }).join('\n');
    cursorY += 16;
    return `<text x="120" y="${titleY}" font-family="${FONT_FAMILY}" font-size="19" font-weight="800" fill="#d4af37">${esc(sec.label)}</text>\n${rows}`;
  }).join('\n');

  const div2Y = cursorY + 4;
  cursorY = div2Y + 40;

  const advSvg = advLines.map((l) => {
    const y = cursorY;
    cursorY += 30;
    return `<text x="120" y="${y}" font-family="${FONT_FAMILY}" font-size="21" font-weight="600" fill="#fde68a">${esc(l)}</text>`;
  }).join('\n');

  const voiceHintY = cursorY + 18;
  const boxBottom = voiceHintY + 34;
  const boxHeight = boxBottom - 636;
  const footerY = boxBottom + 44;
  const H = Math.max(1380, footerY + 68);

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="trResBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#090d16"/>
      <stop offset="50%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#070a12"/>
    </linearGradient>
    <radialGradient id="trAurora" cx="0.5" cy="0.34" r="0.5">
      <stop offset="0%" stop-color="#d4af37" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#d4af37" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#trResBg)"/>
  <rect width="${W}" height="${H}" fill="url(#trAurora)"/>
  <rect x="40" y="40" width="${W - 80}" height="${H - 80}" rx="34" fill="none" stroke="#d4af37" stroke-opacity="0.4" stroke-width="2"/>
  <rect x="54" y="54" width="${W - 108}" height="${H - 108}" rx="26" fill="none" stroke="#d4af37" stroke-opacity="0.14" stroke-width="1.2"/>

  <text x="540" y="106" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#d4af37" letter-spacing="5">NEARA TAROT · ${esc(topicLabel.toUpperCase())}</text>
  <text x="540" y="158" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="40" font-weight="900" fill="#fef3c7">${esc(headlineLines[0])}</text>
  <text x="540" y="196" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="19" font-weight="600" fill="#94a3b8">Untuk ${esc(seekerName)}${esc(qHint)}</text>

  ${cardBoxes}

  <rect x="82" y="636" width="916" height="${boxHeight}" rx="26" fill="#0d1322" fill-opacity="0.94" stroke="#d4af37" stroke-opacity="0.28" stroke-width="2"/>
  ${sumSvg}
  <line x1="120" y1="${div1Y}" x2="960" y2="${div1Y}" stroke="#334155" stroke-width="1.5"/>
  ${posSvg}
  <line x1="120" y1="${div2Y}" x2="960" y2="${div2Y}" stroke="#334155" stroke-width="1.5"/>
  ${advSvg}
  <text x="120" y="${voiceHintY}" font-family="${FONT_FAMILY}" font-size="16" font-weight="600" fill="#94a3b8">🎙️ Putar voice note di bawah untuk mendengar pembacaan Peramal Neara.</text>

  <text x="540" y="${footerY}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="700" fill="#64748b" letter-spacing="2">NEARA ORACLE · HIBURAN &amp; REFLEKSI DIRI</text>
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png({ compressionLevel: 7 }).toBuffer();
}

module.exports = {
  name: 'tarot',
  description: 'Neara Tarot & Ramalan Cinta/Karier langsung di chat: kirim Canvas 3 kartu Major Arcana + Voice Note pembacaan Peramal (tanpa web).',
  command: ['tarot', 'ramal'],
  alias: ['ramalan', 'peramal'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    tarot: '`.tarot [cinta|karier|keuangan|umum|pertanyaan]` (bisa tag/reply teman untuk meramalkannya)',
  },
  renderTarotSpreadCard,
  async execute(ctx) {
    const { text, rawMessage, sock, chatId, isGroup, senderName } = ctx;

    // Optional target member if mentioned or replied
    const ctxInfo = extractContextInfo(rawMessage);
    const mentioned = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid[0] : '';
    const repliedJid = ctxInfo?.participant || '';
    const targetJid = mentioned || repliedJid || '';

    let seekerName = senderName || 'Sahabat Neara';
    if (targetJid) {
      seekerName = targetJid.split('@')[0];
      if (isGroup && sock && typeof sock.groupMetadata === 'function') {
        try {
          const meta = await sock.groupMetadata(chatId);
          const found = (meta?.participants || []).find(
            (p) => p.id === targetJid || p.jid === targetJid || p.lid === targetJid
          );
          if (found?.notify || found?.name) seekerName = found.notify || found.name;
        } catch {
          // ignore lookup failure
        }
      }
    }

    // Strip mentions and legacy 'cepat'/'instant'/'langsung' keyword if user still types it
    const cleanedRaw = String(text || '')
      .replace(/@\d+/g, '')
      .replace(/^(cepat|instant|langsung)\s*/i, '')
      .trim();

    const topic = tarotDeck.normalizeTopic(cleanedRaw || 'umum');
    const topicLabel = tarotDeck.TOPIC_LABELS[topic] || 'Perjalanan Hidup';
    const isJustKeyword = ['cinta', 'asmara', 'jodoh', 'karier', 'kerja', 'keuangan', 'uang', 'cuan', 'umum'].includes(cleanedRaw.toLowerCase());
    const question = isJustKeyword ? '' : cleanedRaw;

    const deckIds = tarotDeck.createShuffledDeckIds().slice(0, 3);
    const picked = deckIds.map((id, idx) =>
      tarotDeck.enrichPickedCard({
        id,
        position: tarotDeck.SPREAD_POSITIONS[idx],
        reversed: Math.random() < 0.32,
        pickedBy: seekerName,
      })
    );

    const reading = await tarotDeck.generateTarotReading({
      topic,
      question,
      seekerName,
      picked,
    });

    const imgBuffer = await renderTarotSpreadCard({
      topicLabel,
      question,
      seekerName,
      cards: picked,
      reading,
    });

    let audioExtra = null;
    if (hasGeminiKey()) {
      try {
        const spoken = [
          `Halo ${seekerName}, ini pembacaan kartu tarot untuk ${topicLabel}.`,
          `Kartu Masa Lalu: ${picked[0].name}, ${picked[0].reversed ? 'terbalik' : 'tegak'}. ${reading.past}`,
          `Kartu Masa Kini: ${picked[1].name}, ${picked[1].reversed ? 'terbalik' : 'tegak'}. ${reading.present}`,
          `Kartu Masa Depan: ${picked[2].name}, ${picked[2].reversed ? 'terbalik' : 'tegak'}. ${reading.future}`,
          reading.advice,
        ].join(' ');
        const wav = await synthesizeStyledVoice(spoken, {
          voice: 'Zephyr',
          style: 'Pembaca kartu tarot Indonesia yang tenang, hangat, misterius elegan, namun jenaka dan akrab',
          maxChars: 900,
        });
        try {
          const ogg = await wavBufferToOpus(wav.buffer);
          audioExtra = { type: 'audio', buffer: ogg, mimeType: 'audio/ogg; codecs=opus', fileName: 'tarot-oracle.ogg', ptt: true };
        } catch {
          const mp3 = await wavBufferToMp3(wav.buffer, '96k');
          audioExtra = { type: 'audio', buffer: mp3, mimeType: 'audio/mpeg', fileName: 'tarot-oracle.mp3', ptt: false };
        }
      } catch {
        audioExtra = null;
      }
    }

    const caption = section(`NEARA TAROT · ${reading.headline}`, [
      `Penanya: *${seekerName}* · Fokus: *${topicLabel}*`,
      ...(question ? [`Pertanyaan: _"${question}"_`] : []),
      '',
      ...picked.map((c, i) => `${i + 1}. *${c.position}*: ${c.roman} ${c.name} (${c.reversed ? 'Terbalik' : 'Tegak'})`),
      '',
      reading.summary,
      '',
      `• *Masa Lalu*: ${reading.past}`,
      `• *Masa Kini*: ${reading.present}`,
      `• *Masa Depan*: ${reading.future}`,
      '',
      `✨ *Saran*: ${reading.advice}`,
    ]);

    return {
      text: caption,
      media: {
        type: 'image',
        buffer: imgBuffer,
        mimeType: 'image/png',
        fileName: 'neara-tarot-spread.png',
        caption,
      },
      ...(audioExtra ? { extraMedia: [audioExtra] } : {}),
      keepTextWithMedia: true,
    };
  },
};
