'use strict';

/**
 * lib/ttsAudio.js — Shared Gemini TTS + FFmpeg audio conversion helpers
 * Supports:
 *  - synthesizePodcastAudio(turns): dual-speaker WAV via gemini-3.8-flash-tts
 *  - synthesizeStyledVoice(text, opts): single-speaker WAV via gemini-3.8-flash-lite-tts
 *  - wavBufferToOpus(wavBuf): WhatsApp-friendly OGG/Opus voice note (ptt: true)
 *  - wavBufferToMp3(wavBuf): MP3 audio file
 *  - probeAudioDurationSec(filePath): ffprobe duration helper
 */

const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { getGeminiAudioClient } = require('./gemini');
const { createTempFilePath, removeTempFile } = require('../plugins/downloader/utils/cleanup');

const execFileAsync = promisify(execFile);

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

async function synthesizeStyledVoice(text, { voice = 'Charon', style = '', language = 'id-ID', maxChars = 900 } = {}) {
  const cleanText = String(text || '').trim().slice(0, maxChars);
  if (!cleanText) throw new Error('Teks suara tidak boleh kosong.');
  const safeVoice = ALLOWED_VOICES.has(voice) ? voice : 'Charon';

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
            style: style || 'Jelas, ekspresif, natural dalam Bahasa Indonesia',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language,
          voice: safeVoice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction?.output_audio;
  if (!audio?.data) {
    throw new Error('Model suara tidak mengembalikan audio.');
  }
  return {
    buffer: Buffer.from(audio.data, 'base64'),
    mimeType: audio.mime_type || 'audio/wav',
    voice: safeVoice,
  };
}

async function synthesizePodcastAudio(turns, { speakers } = {}) {
  const safeSpeakers = Array.isArray(speakers) && speakers.length === 2
    ? speakers
    : [
        { speaker: 'Raka', voice: 'Puck' },
        { speaker: 'Naya', voice: 'Kore' },
      ];
  const validNames = new Set(safeSpeakers.map((s) => s.speaker));

  const cleanTurns = (Array.isArray(turns) ? turns : [])
    .map((t) => ({
      speaker: validNames.has(t?.speaker) ? t.speaker : safeSpeakers[0].speaker,
      text: String(t?.text || '').trim().slice(0, 320),
      style: String(t?.style || 'Santai, akrab, ekspresif seperti host podcast gosip Indonesia').trim().slice(0, 120),
    }))
    .filter((t) => t.text.length > 0)
    .slice(0, 12);

  if (cleanTurns.length < 2) {
    throw new Error('Naskah podcast terlalu pendek untuk disintesis.');
  }

  const audioAi = getGeminiAudioClient();
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-tts',
    input: cleanTurns.map((turn) => ({
      type: 'text',
      text: `${turn.speaker}: ${turn.text}`,
      annotations: [
        {
          type: 'speech_metadata',
          speaker: turn.speaker,
          style: turn.style,
        },
      ],
    })),
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: {
        speakers: safeSpeakers.map((s) => ({
          speaker: s.speaker,
          voice: ALLOWED_VOICES.has(s.voice) ? s.voice : 'Puck',
        })),
      },
    },
    store: false,
  });

  const audio = interaction?.output_audio;
  if (!audio?.data) {
    throw new Error('Model podcast suara tidak mengembalikan audio.');
  }
  return {
    buffer: Buffer.from(audio.data, 'base64'),
    mimeType: audio.mime_type || 'audio/wav',
  };
}

async function convertAudioBuffer(inputBuffer, inputExt, outExt, ffmpegArgs) {
  const inPath = createTempFilePath(inputExt);
  const outPath = createTempFilePath(outExt);
  try {
    await fs.promises.writeFile(inPath, inputBuffer);
    await execFileAsync('ffmpeg', ['-y', '-loglevel', 'error', '-i', inPath, ...ffmpegArgs, outPath], {
      timeout: 45_000,
    });
    const outBuf = await fs.promises.readFile(outPath);
    if (!outBuf || outBuf.length < 512) {
      throw new Error(`Konversi audio ke .${outExt} gagal.`);
    }
    return outBuf;
  } finally {
    await removeTempFile(inPath);
    await removeTempFile(outPath);
  }
}

async function wavBufferToOpus(wavBuffer) {
  return convertAudioBuffer(wavBuffer, 'wav', 'ogg', [
    '-vn',
    '-c:a', 'libopus',
    '-b:a', '32k',
    '-ar', '24000',
    '-ac', '1',
    '-application', 'voip',
    '-f', 'ogg',
  ]);
}

async function wavBufferToMp3(wavBuffer, bitrate = '96k') {
  return convertAudioBuffer(wavBuffer, 'wav', 'mp3', [
    '-vn',
    '-c:a', 'libmp3lame',
    '-b:a', bitrate,
    '-ar', '44100',
    '-ac', '1',
  ]);
}

async function probeAudioDurationSec(filePath) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 10_000 }
    );
    const val = Number.parseFloat(String(stdout || '').trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

async function getWavDurationSec(wavBuffer) {
  const inPath = createTempFilePath('wav');
  try {
    await fs.promises.writeFile(inPath, wavBuffer);
    return await probeAudioDurationSec(inPath);
  } finally {
    await removeTempFile(inPath);
  }
}

module.exports = {
  ALLOWED_VOICES,
  synthesizeStyledVoice,
  synthesizePodcastAudio,
  wavBufferToOpus,
  wavBufferToMp3,
  probeAudioDurationSec,
  getWavDurationSec,
};
