'use strict';

/**
 * gemini.js — Shared server-side Gemini API client for Neara Bot
 * Provides:
 *  - getGeminiClient(): shared client for text, vision, translation & grounded search (gemini-helium)
 *  - getGeminiAudioClient(): dedicated v1beta client for TTS (gemini-3.8-flash-lite-tts) & STT (gemini-3.5-transcribe)
 *  - extractSources(interaction): collects url_citation annotations from grounded outputs
 *  - formatGeminiError(err, featureLabel): user-friendly Indonesian error formatting
 */

const config = require('../config');

let cachedDefaultClient = null;
let cachedDefaultKey = null;
let cachedAudioClient = null;
let cachedAudioKey = null;

function getApiKey() {
  return String(config.ai.apiKey || process.env.GEMINI_API_KEY || '').trim();
}

function hasGeminiKey() {
  return Boolean(getApiKey());
}

function getGeminiClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi pada server. Atur di Secrets / file .env terlebih dahulu.'
    );
  }
  if (!cachedDefaultClient || cachedDefaultKey !== apiKey) {
    const { GoogleGenAI } = require('@google/genai');
    cachedDefaultClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedDefaultKey = apiKey;
  }
  return cachedDefaultClient;
}

function getGeminiAudioClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi pada server. Atur di Secrets / file .env terlebih dahulu.'
    );
  }
  if (!cachedAudioClient || cachedAudioKey !== apiKey) {
    const { GoogleGenAI } = require('@google/genai');
    cachedAudioClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedAudioKey = apiKey;
  }
  return cachedAudioClient;
}

function extractSources(interaction) {
  const seen = new Set();
  const sources = [];
  for (const step of interaction?.steps || []) {
    if (step?.type !== 'model_output') continue;
    for (const block of step.content || []) {
      if (block?.type !== 'text') continue;
      for (const ann of block.annotations || []) {
        if (ann?.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
          seen.add(ann.url);
          sources.push({ url: ann.url, title: ann.title || ann.url });
        }
      }
    }
  }
  return sources;
}

function formatGeminiError(err, featureLabel = 'Fitur Gemini') {
  const msg = String(err?.message || err || '');
  const lower = msg.toLowerCase();
  if (lower.includes('gemini_api_key belum dikonfigurasi')) {
    return msg;
  }
  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('403')) {
    return `${featureLabel} gagal: kunci Gemini API tidak valid atau tidak memiliki izin. Periksa GEMINI_API_KEY di Settings > Secrets.`;
  }
  if (lower.includes('resource_exhausted') || lower.includes('429')) {
    return `${featureLabel} gagal: kuota Gemini API sedang penuh (429). Coba lagi beberapa saat atau periksa kuota API key.`;
  }
  return `${featureLabel} gagal: ${msg}`;
}

module.exports = {
  hasGeminiKey,
  getGeminiClient,
  getGeminiAudioClient,
  extractSources,
  formatGeminiError,
};
