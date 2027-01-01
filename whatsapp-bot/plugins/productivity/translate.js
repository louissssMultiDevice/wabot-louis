'use strict';

const config = require('../../config');
const { section } = require('../../lib/formatter');
const { fetchJson } = require('../../lib/httpSafe');
const { getGeminiClient, formatGeminiError } = require('../../lib/gemini');

const LANG_NAMES = {
  id: 'Bahasa Indonesia',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  ar: 'Arabic',
  zh: 'Chinese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  jw: 'Bahasa Jawa',
  su: 'Bahasa Sunda',
  ms: 'Bahasa Melayu',
  th: 'Thai',
  vi: 'Vietnamese',
  ru: 'Russian',
  hi: 'Hindi',
  pt: 'Portuguese',
  it: 'Italian',
  nl: 'Dutch',
};

async function translateViaSiputzx(text, targetCode) {
  const api = `https://api.siputzx.my.id/api/tools/translate?text=${encodeURIComponent(text)}&source=auto&target=${encodeURIComponent(targetCode)}`;
  const { data } = await fetchJson(api, { timeoutMs: 10_000 });
  const out = String(data?.data?.translatedText || '').trim();
  if (!out) throw new Error('Siputzx translate tidak mengembalikan hasil.');
  return { text: out, provider: 'Siputzx Translate' };
}

async function translateViaMyMemory(text, targetCode) {
  const sourceCode = targetCode === 'id' ? 'en' : 'id';
  const api = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${sourceCode}|${targetCode}`)}`;
  const { data } = await fetchJson(api, { timeoutMs: 10_000 });
  const out = String(data?.responseData?.translatedText || '').trim();
  if (!out || Number(data?.responseStatus) >= 400) {
    throw new Error('MyMemory translate gagal.');
  }
  return { text: out, provider: 'MyMemory' };
}

module.exports = {
  name: 'translate',
  description: 'Penerjemah teks multi-bahasa cepat dengan fallback berlapis.',
  command: ['translate', 'tr'],
  alias: ['terjemah'],
  category: 'Utilities',
  permission: 'public',
  async execute(ctx) {
    const { args, prefix, aiClient } = ctx;
    const targetCode = String(args[0] || '').toLowerCase();
    const content = args.slice(1).join(' ').trim();

    if (!targetCode || !content) {
      return [
        `Gunakan: *${prefix}translate <kode_bahasa> <teks>*`,
        `Contoh: *${prefix}translate en Selamat pagi semuanya*`,
        `Kode tersedia: ${Object.keys(LANG_NAMES).join(', ')}`,
      ].join('\n');
    }

    if (content.length > 1500) {
      return 'Teks terlalu panjang untuk diterjemahkan (maksimal 1.500 karakter).';
    }

    const langLabel = LANG_NAMES[targetCode] || targetCode;
    const systemInstruction = `Terjemahkan teks pengguna ke ${langLabel} secara akurat dan natural. Balas hanya hasil terjemahannya saja tanpa penjelasan tambahan.`;

    let translated = '';
    const errors = [];

    if (typeof aiClient === 'function') {
      try {
        translated = await aiClient({
          prompt: content,
          systemInstruction,
          model: config.ai.model || 'gemini-helium',
        });
      } catch (err) {
        throw new Error(formatGeminiError(err, 'Terjemahan'));
      }
    } else {
      try {
        const res = await translateViaSiputzx(content, targetCode);
        translated = res.text;
      } catch (err) {
        errors.push(`siputzx: ${err.message}`);
      }

      if (!translated) {
        try {
          const res = await translateViaMyMemory(content, targetCode);
          translated = res.text;
        } catch (err) {
          errors.push(`mymemory: ${err.message}`);
        }
      }

      if (!translated) {
        try {
          const ai = getGeminiClient();
          const interaction = await ai.interactions.create({
            model: config.ai.model || 'gemini-helium',
            input: content,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          });
          translated = interaction.output_text || '';
        } catch (err) {
          errors.push(`gemini: ${formatGeminiError(err, 'Terjemahan')}`);
        }
      }
    }

    const cleanResult = String(translated || '').trim();
    if (!cleanResult) {
      throw new Error(
        `Terjemahan sedang gagal (${errors.join(' | ') || 'tidak ada respons'}). Silakan coba lagi.`
      );
    }

    return section(`Terjemahan (${langLabel})`, [
      `Sumber: ${content}`,
      `Hasil: *${cleanResult}*`,
    ]);
  },
};
