'use strict';

/**
 * voice.js — Voice-First Companion Plugin for Neara Bot
 * Commands:
 *  - .vn <teks>       : Balas pakai voice note suara natural (Gemini 3.8 TTS)
 *  - .ringkasvn       : Reply ke voice note untuk transkrip + 3 poin inti + kartu Signature
 *  - .ngobrolvn <q>   : Tanya Neara AI (+ Memori Jangka Panjang) lalu balas dengan VN natural + teks
 */

const { getGeminiAudioClient, formatGeminiError } = require('../../lib/gemini');
const { getAttachedMedia, downloadMediaBuffer } = require('../../lib/mediaInput');
const { renderSignatureCard } = require('../../lib/signatureRenderer');
const { transcribeAndSummarizeAudio } = require('../../system/ambientRouter');
const memoryStore = require('../../system/memoryStore');
const { resolveAiSettings, callGemini } = require('./ai');
const { section } = require('../../lib/formatter');

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

async function synthesizeNaturalVoice(text, voiceName = 'Kore') {
  const cleanText = String(text || '').trim().slice(0, 700);
  if (!cleanText) throw new Error('Teks suara tidak boleh kosong.');
  const safeVoice = ALLOWED_VOICES.has(voiceName) ? voiceName : 'Kore';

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
            style: 'Santai, hangat, natural seperti teman dekat yang mengirim voice note WhatsApp Bahasa Indonesia',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: 'id-ID',
          voice: safeVoice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Model suara tidak mengembalikan audio.');
  }
  return {
    buffer: Buffer.from(audio.data, 'base64'),
    mimeType: audio.mime_type || 'audio/wav',
    fileName: `neara-vn-${safeVoice.toLowerCase()}.wav`,
    voice: safeVoice,
  };
}

function parseVoiceFlag(rawText, defaultVoice = 'Kore') {
  let voice = ALLOWED_VOICES.has(defaultVoice) ? defaultVoice : 'Kore';
  let body = String(rawText || '').trim();
  const m = body.match(/^--voice=([a-zA-Z]+)\s+([\s\S]+)$/);
  if (m && ALLOWED_VOICES.has(m[1][0].toUpperCase() + m[1].slice(1).toLowerCase())) {
    voice = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    body = m[2].trim();
  }
  return { voice, body };
}

module.exports = {
  name: 'voice',
  description: 'Voice-First Companion: ringkas VN otomatis & balas suara natural lewat Gemini TTS.',
  command: ['vn', 'ringkasvn', 'ngobrolvn'],
  alias: ['suara', 'transkrip', 'vnai', 'voice'],
  category: 'Productivity',
  permission: 'public',
  synthesizeNaturalVoice,
  ALLOWED_VOICES: Array.from(ALLOWED_VOICES),
  async execute(ctx) {
    const { command, text, prefix, rawMessage, sock, db, botSettings, chatId, senderNumber, senderName, isGroup, aiClient } = ctx;
    const defaultVoice = botSettings?.voicePersona || 'Kore';

    if (command === 'vn') {
      const { voice, body } = parseVoiceFlag(text, defaultVoice);
      if (!body) {
        return `Gunakan: *${prefix}vn <pesan yang ingin diucapkan>*\nPilihan suara: \`${Array.from(ALLOWED_VOICES).join(', ')}\`\nContoh: *${prefix}vn --voice=Puck Halo, jangan lupa minum air ya!*`;
      }
      try {
        const audio = await synthesizeNaturalVoice(body, voice);
        return {
          text: `🎙️ Voice Note Neara (${audio.voice})`,
          media: {
            type: 'audio',
            buffer: audio.buffer,
            mimeType: audio.mimeType,
            fileName: audio.fileName,
            ptt: true,
          },
          silentTextOnLive: true,
        };
      } catch (err) {
        return formatGeminiError(err, 'Voice Note Neara');
      }
    }

    if (command === 'ringkasvn') {
      const audioInfo = getAttachedMedia(rawMessage, ['audio']);
      if (!audioInfo) {
        return `Balas/reply sebuah *Voice Note* atau kirim file audio dengan caption *${prefix}ringkasvn*.`;
      }
      try {
        const audioBuffer = await downloadMediaBuffer(audioInfo, 12 * 1024 * 1024);
        if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
          throw new Error('Audio tidak dapat diunduh dari pesan ini.');
        }
        const { transcript, bullets } = await transcribeAndSummarizeAudio({
          buffer: audioBuffer,
          mimeType: audioInfo.mimeType || 'audio/ogg',
        });
        const card = await renderSignatureCard({
          variant: 'vn_summary',
          title: 'Ringkasan Voice Note',
          subtitle: `Diminta oleh ${senderName} · Transkrip + Inti`,
          bullets,
          metaLeft: 'VOICE-FIRST',
        });
        return {
          text: section(
            'Ringkasan Voice Note',
            `${bullets.map((b) => `• ${b}`).join('\n')}\n\n_Transkrip penuh:_\n"${transcript.slice(0, 700)}${transcript.length > 700 ? '…' : ''}"`
          ),
          media: {
            type: 'image',
            buffer: card.buffer,
            mimeType: card.mimeType,
            fileName: card.fileName,
            caption: `Voice Intelligence · ${card.serialCode}`,
          },
          keepTextWithMedia: true,
        };
      } catch (err) {
        return formatGeminiError(err, 'Ringkas Voice Note');
      }
    }

    if (command === 'ngobrolvn') {
      const { voice, body } = parseVoiceFlag(text, defaultVoice);
      if (!body) {
        return `Gunakan: *${prefix}ngobrolvn <pertanyaan/curhat>*\nNeara bakal menjawab dengan *memori jangka panjang* sekaligus mengirim balasan suara natural.`;
      }
      try {
        const aiCfg = resolveAiSettings(db);
        const memCtx = memoryStore.buildMemoryContextBlock({ chatId, senderNumber, isGroup });
        const sysPrompt =
          `${aiCfg.systemInstruction}${memCtx}\n\nPENTING: Jawaban ini akan dibacakan sebagai Voice Note WhatsApp yang hangat dan santai. Buat maksimal 2–3 kalimat padat, natural, tanpa bullet/markdown simbol.`;
        const answer = await callGemini({
          prompt: body,
          systemInstruction: sysPrompt,
          model: aiCfg.model,
          thinkingLevel: aiCfg.thinkingLevel,
          aiClient,
        });
        const spokenClean = String(answer).replace(/[*_`~#]/g, '').trim();
        const audio = await synthesizeNaturalVoice(spokenClean, voice);
        return {
          text: section(`${aiCfg.displayName} Voice (${audio.voice})`, answer),
          media: {
            type: 'audio',
            buffer: audio.buffer,
            mimeType: audio.mimeType,
            fileName: audio.fileName,
            ptt: true,
          },
        };
      } catch (err) {
        return formatGeminiError(err, 'Ngobrol VN Neara');
      }
    }

    return null;
  },
};
