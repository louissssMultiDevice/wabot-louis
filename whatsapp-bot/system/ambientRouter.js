'use strict';

/**
 * ambientRouter.js — Zero-Command Ambient Mode for Neara Bot
 * Understands incoming non-prefix messages without requiring users to memorize commands:
 *   1. Natural memory phrases ("ingat ya...", "catat ini...", "jangan lupa...")
 *   2. Voice Notes / audioMessage -> auto transcribe & 3-point TL;DR + Signature Card
 *   3. Images with helpful caption (or screenshot context) -> quick AI insight & suggested action
 */

const { getAttachedMedia, downloadMediaBuffer } = require('../lib/mediaInput');
const { hasGeminiKey, getGeminiClient, getGeminiAudioClient } = require('../lib/gemini');
const { renderSignatureCard } = require('../lib/signatureRenderer');
const memoryStore = require('./memoryStore');
const { section } = require('../lib/formatter');

const AMBIENT_IMAGE_CAPTION_RE = /^(?:ini\s+apa|baca|jelasin|jelaskan|ringkas|rangkum|translate|terjemah|jadwal|catat|cek|error|kenapa|hitung|struk)/i;

function isAmbientEnabled(group, botSettings) {
  if (group && typeof group.ambientMode === 'boolean') return group.ambientMode;
  return botSettings?.ambientMode !== false;
}

async function transcribeAndSummarizeAudio({ buffer, mimeType = 'audio/ogg' }) {
  const audioAi = getGeminiAudioClient();
  const cleanMime = String(mimeType || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
  const b64 = buffer.toString('base64');

  const tr = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      { type: 'audio', data: b64, mime_type: cleanMime },
      { type: 'text', text: 'Transkripsikan audio ini secara akurat dalam bahasa aslinya.' },
    ],
    store: false,
  });
  const transcript = String(tr.output_text || '').trim();
  if (!transcript) {
    throw new Error('Transkrip audio kosong atau suara tidak terdengar jelas.');
  }

  let bullets = [];
  let summary = '';
  try {
    const ai = getGeminiClient();
    const sum = await ai.interactions.create({
      model: 'gemini-helium',
      input:
        `Ringkas transkrip voice note ini menjadi maksimal 3 poin singkat yang langsung ke inti (gunakan Bahasa Indonesia natural, tanpa markdown berlebih, pisahkan tiap poin dengan baris baru diawali "- "):\n\n"${transcript.slice(0, 4000)}"`,
      system_instruction: 'Kamu adalah Neara, perangkum voice note yang super ringkas, jelas, dan akurat.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    summary = String(sum.output_text || '').trim();
    bullets = summary
      .split('\n')
      .map((l) => l.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
  } catch {
    bullets = [transcript.slice(0, 140) + (transcript.length > 140 ? '…' : '')];
    summary = bullets[0];
  }

  return { transcript, summary, bullets };
}

async function analyzeAmbientImage({ buffer, mimeType = 'image/jpeg', caption = '' }) {
  const ai = getGeminiClient();
  const cleanMime = String(mimeType || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
  const b64 = buffer.toString('base64');
  const prompt = caption
    ? `Pengguna mengirim gambar dengan pesan: "${caption}". Berikan analisis singkat (maks 3 poin jelas) dan sebutkan 1 langkah praktis berikutnya.`
    : 'Pindai gambar/screenshot ini secara ringkas: apa isinya, informasi terpentingnya, dan 1 aksi yang disarankan. Maks 3 poin singkat Bahasa Indonesia.';

  const res = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      { type: 'image', mime_type: cleanMime, data: b64 },
      { type: 'text', text: prompt },
    ],
    system_instruction: 'Kamu adalah Neara Ambient Scanner. Jawab singkat, tajam, dan siap pakai di WhatsApp.',
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const text = String(res.output_text || '').trim();
  const bullets = text
    .split('\n')
    .map((l) => l.replace(/^[-•*\d.]+\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return { text, bullets };
}

/**
 * Handles non-prefix ambient intents. Returns { handled, text?, media?, buttons?, action? } or null.
 */
async function tryHandleAmbient({
  text,
  rawMessage,
  sock,
  chatId,
  senderNumber,
  senderName,
  isGroup,
  group,
  botSettings,
  prefix = '.',
}) {
  if (!isAmbientEnabled(group, botSettings)) return null;

  // 1. Natural language memory capture ("ingat ya...", "catat ini...", "jangan lupa...")
  const memPhrase = memoryStore.detectNaturalMemoryPhrase(text);
  if (memPhrase) {
    const scope = memoryStore.getScopeKey({ chatId, senderNumber, isGroup });
    const { entry, duplicated } = memoryStore.addMemory({
      scope,
      content: memPhrase,
      authorNumber: senderNumber,
      authorName: senderName,
      source: 'ambient',
      tag: 'auto',
    });
    const card = await renderSignatureCard({
      variant: 'memory_card',
      title: duplicated ? 'Memori Sudah Tersimpan' : 'Tersimpan di Memori Neara',
      subtitle: `${isGroup ? 'Memori Grup' : 'Memori Pribadi'} · ${entry.id}`,
      body: entry.content,
      serial: entry.id.replace('MEM-', 'NRA-M'),
      metaLeft: 'MEMORY VAULT',
    });
    return {
      handled: true,
      action: 'ambient_memory',
      text: duplicated
        ? `ℹ️ Catatan ini sudah ada di memori Neara (*${entry.id}*).\n_${entry.content}_`
        : section('Memori Tersimpan', `Siap, aku ingat ya!\n\n• *ID*: \`${entry.id}\`\n• *Isi*: ${entry.content}\n\n_Ketik *${prefix}lupakan ${entry.id}* untuk menghapus._`),
      media: card,
    };
  }

  // 2. Voice Note / Audio automatic TL;DR (only when Gemini key is available & live media exists)
  const audioInfo = getAttachedMedia(rawMessage, ['audio']);
  const audioMsg = audioInfo?.target?.message?.audioMessage;
  if (
    audioInfo &&
    botSettings?.autoVnSummary !== false &&
    hasGeminiKey() &&
    (audioMsg?.url || audioMsg?.directPath || audioInfo.rawBuffer)
  ) {
    const audioBuffer = await downloadMediaBuffer(audioInfo, 10 * 1024 * 1024);
    if (Buffer.isBuffer(audioBuffer) && audioBuffer.length > 256) {
      const { transcript, bullets } = await transcribeAndSummarizeAudio({
        buffer: audioBuffer,
        mimeType: audioInfo.mimeType || 'audio/ogg',
      });
      const card = await renderSignatureCard({
        variant: 'vn_summary',
        title: 'Ringkasan Voice Note',
        subtitle: `Dari ${senderName} · Transkrip Otomatis`,
        bullets,
        metaLeft: 'AUTO-VN',
      });
      const bulletLines = bullets.map((b) => `• ${b}`).join('\n');
      return {
        handled: true,
        action: 'ambient_vn_summary',
        text: section('Ringkasan VN', `${bulletLines}\n\n_Transkrip penuh:_ "${transcript.slice(0, 500)}${transcript.length > 500 ? '…' : ''}"`),
        media: card,
        buttons: [
          { label: 'Balas Suara', command: `${prefix}ngobrolvn tanggapi ini: ${bullets[0] || ''}`.slice(0, 120) },
          { label: 'Simpan Memori', command: `${prefix}ingat ${bullets[0] || transcript.slice(0, 120)}`.slice(0, 140) },
        ],
      };
    }
  }

  // 3. Ambient Image Scan (when caption signals intent, or direct DM screenshot)
  const imgInfo = getAttachedMedia(rawMessage, ['image']);
  const imgMsg = imgInfo?.target?.message?.imageMessage;
  if (
    imgInfo &&
    hasGeminiKey() &&
    (imgMsg?.url || imgMsg?.directPath || imgInfo.rawBuffer) &&
    (AMBIENT_IMAGE_CAPTION_RE.test(String(text || '').trim()) || (!isGroup && !text))
  ) {
    const imgBuffer = await downloadMediaBuffer(imgInfo, 10 * 1024 * 1024);
    if (Buffer.isBuffer(imgBuffer) && imgBuffer.length > 256) {
      const insight = await analyzeAmbientImage({
        buffer: imgBuffer,
        mimeType: imgInfo.mimeType || 'image/jpeg',
        caption: text,
      });
      const card = await renderSignatureCard({
        variant: 'ambient_insight',
        title: 'Ambient Scan',
        subtitle: text ? `"${text.slice(0, 38)}"` : 'Analisis Gambar Otomatis',
        bullets: insight.bullets.length > 0 ? insight.bullets : [insight.text.slice(0, 140)],
        metaLeft: 'ZERO-CMD',
      });
      return {
        handled: true,
        action: 'ambient_image',
        text: section('Neara Ambient Scan', insight.text),
        media: card,
        buttons: [
          { label: 'Baca Teks (OCR)', command: `${prefix}ocr` },
          { label: 'Simpan Memori', command: `${prefix}ingat ${(insight.bullets[0] || '').slice(0, 110)}` },
        ],
      };
    }
  }

  return null;
}

module.exports = {
  isAmbientEnabled,
  transcribeAndSummarizeAudio,
  analyzeAmbientImage,
  tryHandleAmbient,
};
