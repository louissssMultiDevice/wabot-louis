'use strict';

const db = require('../../database/db');
const { section } = require('../../lib/formatter');
const { pickRandom } = require('../../lib/helpers');

const CATEGORY_CATALOG = [
  { key: 'islam', label: 'Islam', match: ['Islam', 'Islamic & Spiritual'] },
  { key: 'motivasi', label: 'Motivasi', match: ['Motivasi', 'Motivation & Hope'] },
  { key: 'bisnis', label: 'Bisnis', match: ['Bisnis'] },
  { key: 'semangat', label: 'Semangat', match: ['Semangat', 'Motivation & Hope'] },
  { key: 'moveon', label: 'Move On', match: ['Move On', 'Moving On & Healing'] },
  { key: 'healing', label: 'Healing', match: ['Healing', 'Moving On & Healing'] },
  { key: 'lonely', label: 'Lonely', match: ['Lonely'] },
  { key: 'sad', label: 'Sad', match: ['Sad', 'Sad & Heartbreak'] },
  { key: 'cinta', label: 'Cinta', match: ['Cinta'] },
  { key: 'sahabat', label: 'Persahabatan', match: ['Persahabatan'] },
  { key: 'keluarga', label: 'Keluarga', match: ['Keluarga'] },
  { key: 'refleksi', label: 'Refleksi', match: ['Refleksi', 'Life & Reflection', 'Additional Neara Quotes'] },
  { key: 'music', label: 'Music & Lyrics', match: ['Music & Lyrics'] },
  { key: 'neara', label: 'Additional Neara', match: ['Additional Neara Quotes'] },
];

const EXACT_CATEGORY_ALIASES = {
  'life&reflection': ['Life & Reflection'],
  lifereflection: ['Life & Reflection'],
  life: ['Life & Reflection'],
  'sad&heartbreak': ['Sad & Heartbreak'],
  sadheartbreak: ['Sad & Heartbreak'],
  heartbreak: ['Sad & Heartbreak'],
  'movingon&healing': ['Moving On & Healing'],
  movingonhealing: ['Moving On & Healing'],
  'motivation&hope': ['Motivation & Hope'],
  motivationhope: ['Motivation & Hope'],
  hope: ['Motivation & Hope'],
  'islamic&spiritual': ['Islamic & Spiritual'],
  islamicspiritual: ['Islamic & Spiritual'],
  spiritual: ['Islamic & Spiritual'],
  'music&lyrics': ['Music & Lyrics'],
  musiclyrics: ['Music & Lyrics'],
  lyrics: ['Music & Lyrics'],
  lirik: ['Music & Lyrics'],
  musik: ['Music & Lyrics'],
  lagu: ['Music & Lyrics'],
  additionalnearaquotes: ['Additional Neara Quotes'],
  additional: ['Additional Neara Quotes'],
};

const MAX_HISTORY_KEYS = 200;
const MAX_HISTORY_IDS = 120;
const SESSION_TTL_MS = 10 * 60_000;
const MAX_SESSIONS = 200;

const sessions = new Map();

function getAllQuotes() {
  const rows = db.read('quotes');
  return Array.isArray(rows) ? rows : [];
}

function sessionKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function pruneSessions() {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (!v || now > v.expiresAt) sessions.delete(k);
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest) sessions.delete(oldest);
    else break;
  }
}

function setSession(chatId, senderNumber, patch = {}) {
  pruneSessions();
  const key = sessionKey(chatId, senderNumber);
  const prev = sessions.get(key) || {};
  const now = Date.now();
  sessions.set(key, {
    ...prev,
    ...patch,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

function getSession(chatId, senderNumber) {
  const key = sessionKey(chatId, senderNumber);
  const entry = sessions.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    sessions.delete(key);
    return null;
  }
  return entry;
}

function hasActiveSession(chatId, senderNumber) {
  return Boolean(getSession(chatId, senderNumber));
}

function getSessionUpdatedAt(chatId, senderNumber) {
  return getSession(chatId, senderNumber)?.updatedAt || 0;
}

function clearSession(chatId, senderNumber) {
  sessions.delete(sessionKey(chatId, senderNumber));
}

function getRecentQuoteIds(chatId, senderNumber) {
  const all = db.read('quote_history');
  if (!Array.isArray(all)) return [];
  const key = sessionKey(chatId, senderNumber);
  const entry = all.find((r) => r && r.key === key);
  return Array.isArray(entry?.recentIds) ? entry.recentIds : [];
}

function recordQuoteSent(chatId, senderNumber, quoteId) {
  if (!quoteId) return;
  const all = db.read('quote_history');
  const list = Array.isArray(all) ? [...all] : [];
  const key = sessionKey(chatId, senderNumber);
  const now = new Date().toISOString();
  const idx = list.findIndex((r) => r && r.key === key);

  const prev = idx >= 0 && Array.isArray(list[idx].recentIds) ? list[idx].recentIds : [];
  const next = prev.filter((id) => id !== quoteId);
  next.push(quoteId);
  const trimmed = next.slice(-MAX_HISTORY_IDS);

  if (idx >= 0) {
    list[idx] = { key, recentIds: trimmed, updatedAt: now };
  } else {
    list.push({ key, recentIds: trimmed, updatedAt: now });
  }

  if (list.length > MAX_HISTORY_KEYS) {
    list.sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
    list.splice(0, list.length - MAX_HISTORY_KEYS);
  }
  db.write('quote_history', list);
}

/**
 * Pick a random quote from `pool` while avoiding quotes sent recently to this chat/user.
 * Cooldown scales with pool size (e.g., 2->1, 4->3, 10->7, 86->61) so users never get stuck.
 */
function pickNonRepeatingQuote(pool, chatId, senderNumber) {
  if (!Array.isArray(pool) || pool.length === 0) return null;
  if (pool.length === 1) {
    recordQuoteSent(chatId, senderNumber, pool[0].id);
    return pool[0];
  }

  const recentIds = getRecentQuoteIds(chatId, senderNumber);
  const poolIdSet = new Set(pool.map((q) => q.id));
  const poolHistory = recentIds.filter((id) => poolIdSet.has(id));
  const cooldownCount = Math.min(pool.length - 1, Math.max(1, Math.ceil(pool.length * 0.7)));
  const blocked = new Set(poolHistory.slice(-cooldownCount));

  const available = pool.filter((q) => !blocked.has(q.id));
  let chosen = null;
  if (available.length > 0) {
    chosen = pickRandom(available);
  } else {
    const oldestId = poolHistory[0];
    chosen = pool.find((q) => q.id === oldestId) || pickRandom(pool);
  }

  recordQuoteSent(chatId, senderNumber, chosen.id);
  return chosen;
}

function getUserFavorites(senderNumber) {
  const all = db.read('quote_favorites');
  if (!Array.isArray(all)) return [];
  const row = all.find((r) => r && r.number === senderNumber);
  return Array.isArray(row?.ids) ? row.ids : [];
}

function toggleFavorite(senderNumber, quoteId) {
  const all = db.read('quote_favorites');
  const list = Array.isArray(all) ? [...all] : [];
  const idx = list.findIndex((r) => r && r.number === senderNumber);
  const now = new Date().toISOString();

  if (idx === -1) {
    list.push({ number: senderNumber, ids: [quoteId], updatedAt: now });
    db.write('quote_favorites', list);
    return true;
  }

  const ids = Array.isArray(list[idx].ids) ? [...list[idx].ids] : [];
  const pos = ids.indexOf(quoteId);
  let saved = false;
  if (pos === -1) {
    ids.push(quoteId);
    saved = true;
  } else {
    ids.splice(pos, 1);
    saved = false;
  }
  list[idx] = { ...list[idx], ids, updatedAt: now };
  db.write('quote_favorites', list);
  return saved;
}

function normalizeToken(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

function findCategory(raw) {
  if (!raw) return null;
  const q = normalizeToken(raw);

  const num = Number(q);
  if (Number.isInteger(num) && num >= 1 && num <= CATEGORY_CATALOG.length) {
    return CATEGORY_CATALOG[num - 1];
  }

  if (EXACT_CATEGORY_ALIASES[q]) {
    const names = EXACT_CATEGORY_ALIASES[q];
    return { key: q, label: names[0], match: names };
  }

  return (
    CATEGORY_CATALOG.find(
      (c) =>
        c.key === q ||
        normalizeToken(c.label) === q ||
        c.match.some((m) => normalizeToken(m) === q)
    ) ||
    CATEGORY_CATALOG.find(
      (c) =>
        c.key.includes(q) ||
        normalizeToken(c.label).includes(q) ||
        c.match.some((m) => normalizeToken(m).includes(q))
    ) ||
    null
  );
}

function findCategoryNumberByKey(key) {
  if (!key) return null;
  const idx = CATEGORY_CATALOG.findIndex((c) => c.key === key);
  return idx >= 0 ? idx + 1 : null;
}

function filterQuotesByCategory(quotes, categoryEntry) {
  const targets = new Set(categoryEntry.match.map((m) => String(m).toLowerCase()));
  return quotes.filter((item) => targets.has(String(item.category || '').toLowerCase()));
}

function formatQuoteAttribution(q) {
  const source = String(q.source || q.author || 'NEARA').trim();
  const author = String(q.author || '').trim();
  if (author && source && author !== source && !source.toLowerCase().includes(author.toLowerCase())) {
    return `${author} (${source})`;
  }
  return source || author || 'NEARA';
}

function buildQuoteResponse(q, { label, prefix, senderNumber, chatId, catKey = null, numHint = null }) {
  const favIds = getUserFavorites(senderNumber);
  const isFav = favIds.includes(q.id);
  const attribution = formatQuoteAttribution(q);
  const langBadge = q.language === 'en' ? 'EN' : 'ID';
  const displayNum = numHint || findCategoryNumberByKey(catKey) || (catKey === 'en' ? 16 : 15);
  const displayLabel = label || q.category;

  // Save session so user can immediately type the number again, or fav / copy / share / 0
  setSession(chatId, senderNumber, {
    mode: 'quote',
    lastQuoteId: q.id,
    lastCategoryKey: catKey || 'random',
    lastNumber: displayNum,
    lastLabel: displayLabel,
  });

  const text = section(`Quote · ${displayLabel}`, [
    `"${q.content}"`,
    '',
    `— _${attribution}_`,
    '',
    `_${q.id} · ${langBadge}${isFav ? ' · Favorit' : ''}_`,
    `_Balas *${displayNum}* lagi · *fav* · *copy* · *share* · *0* menu_`,
  ]);

  const buttons = [
    { label: `Lainnya (${displayNum})`, command: String(displayNum) },
    { label: isFav ? 'Hapus Favorit' : 'Favorit', command: `${prefix}quote fav ${q.id}` },
    { label: 'Copy', command: `${prefix}quote copy ${q.id}` },
    { label: 'Share', command: `${prefix}quote share ${q.id}` },
    { label: 'Pilih Kategori', command: `${prefix}quote` },
  ];

  return { text, buttons, data: { quoteId: q.id, category: displayLabel, numHint: displayNum } };
}

function buildCategoryMenu(quotes, prefix, chatId, senderNumber) {
  setSession(chatId, senderNumber, { mode: 'menu' });

  const enCount = quotes.filter((q) => q.language === 'en').length;
  const lines = [
    `Pilih kategori quote — cukup balas angkanya (*1–17*):`,
    '',
    ...CATEGORY_CATALOG.map((c, idx) => {
      const count = filterQuotesByCategory(quotes, c).length;
      return `  ${idx + 1}. *${c.label}* (${count}) — \`${prefix}quote ${c.key}\``;
    }),
    `  15. *Acak Semua* (${quotes.length}) — \`${prefix}quote random\``,
    `  16. *English* (${enCount}) — \`${prefix}quote en\``,
    `  17. *Favorit* — \`${prefix}quote favorites\``,
    '',
    `_Total ${quotes.length} quotes · Cari: \`${prefix}quote cari <kata>\`_`,
  ];

  const buttons = [
    ...CATEGORY_CATALOG.map((c) => ({
      label: c.label,
      command: `${prefix}quote ${c.key}`,
    })),
    { label: 'Acak Semua', command: `${prefix}quote random` },
    { label: 'Favorit', command: `${prefix}quote favorites` },
  ];

  return { text: section('Kategori Quotes', lines), buttons };
}

function buildFavoritesResponse(quotes, prefix, senderNumber) {
  const favIds = getUserFavorites(senderNumber);
  const favQuotes = favIds
    .map((id) => quotes.find((q) => q.id.toLowerCase() === String(id).toLowerCase()))
    .filter(Boolean);

  if (favQuotes.length === 0) {
    return section('Quotes Favorit', [
      'Belum ada quote favorit tersimpan.',
      `Balas *fav* setelah quote muncul, atau \`${prefix}quote fav <ID>\`.`,
    ]);
  }

  const lines = [
    `Total favorit: *${favQuotes.length}*`,
    '',
    ...favQuotes.slice(0, 15).map(
      (q, idx) =>
        `  ${idx + 1}. "${q.content}"\n     — _${formatQuoteAttribution(q)}_ (\`${q.id}\`)`
    ),
    '',
    '_Balas *0* untuk kembali ke kategori._',
  ];
  return {
    text: section('Quotes Favorit', lines),
    buttons: [
      ...favQuotes.slice(0, 4).map((q) => ({
        label: `Share ${q.id}`,
        command: `${prefix}quote share ${q.id}`,
      })),
      { label: 'Pilih Kategori', command: `${prefix}quote` },
    ],
  };
}

function formatCopyText(q) {
  return `"${q.content}" — ${formatQuoteAttribution(q)}`;
}

function formatShareText(q) {
  return [
    `"${q.content}"`,
    '',
    `— ${formatQuoteAttribution(q)}`,
    '',
    `[${q.category}] · Neara Bot — Dekat Meski Jauh`,
  ].join('\n');
}

function searchQuotes(quotes, query) {
  const needle = String(query || '').toLowerCase().trim();
  if (!needle) return [];
  return quotes.filter((q) => {
    const hay = [q.id, q.content, q.author, q.source, q.category, q.language]
      .map((v) => String(v || '').toLowerCase())
      .join(' ');
    return hay.includes(needle);
  });
}

/**
 * Interactive session reply handler so users only need to type:
 * - 1..14  -> quote from that category (non-repeating!)
 * - 15     -> random quote from all 86
 * - 16     -> English quote
 * - 17     -> Favorites list
 * - fav    -> toggle bookmark on the last shown quote
 * - copy   -> clean copy text for the last shown quote
 * - share  -> clean share text for the last shown quote
 * - 0/menu -> reprint numbered category menu
 * - batal  -> close session
 */
async function handleSessionReply({ text, chatId, senderNumber, prefix = '.' }) {
  const session = getSession(chatId, senderNumber);
  if (!session) return { handled: false };

  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return { handled: false };

  const quotes = getAllQuotes();
  if (quotes.length === 0) return { handled: false };

  if (['batal', 'cancel', 'exit', 'stop', 'keluar'].includes(raw)) {
    clearSession(chatId, senderNumber);
    return { handled: true, text: 'Sesi quotes ditutup. Ketik `.quote` kapan saja untuk membuka lagi.' };
  }

  if (['0', 'menu', 'kategori', 'list'].includes(raw)) {
    const menu = buildCategoryMenu(quotes, prefix, chatId, senderNumber);
    return { handled: true, ...menu };
  }

  // Quick actions on the last displayed quote
  if (session.lastQuoteId && ['fav', 'favorit', 'favorite', 'like', '★'].includes(raw)) {
    const target = quotes.find((q) => q.id === session.lastQuoteId);
    if (target) {
      const saved = toggleFavorite(senderNumber, target.id);
      return {
        handled: true,
        text: saved
          ? `Quote \`${target.id}\` disimpan ke favorit. Balas *${session.lastNumber || 15}* untuk lanjut.`
          : `Quote \`${target.id}\` dihapus dari favorit.`,
      };
    }
  }

  if (session.lastQuoteId && ['copy', 'salin'].includes(raw)) {
    const target = quotes.find((q) => q.id === session.lastQuoteId);
    if (target) {
      return { handled: true, text: formatCopyText(target) };
    }
  }

  if (session.lastQuoteId && ['share', 'bagikan'].includes(raw)) {
    const target = quotes.find((q) => q.id === session.lastQuoteId);
    if (target) {
      return { handled: true, text: formatShareText(target) };
    }
  }

  // Numeric selection 1..17
  const matchNum = raw.match(/^(\d{1,2})$/);
  if (!matchNum) return { handled: false };
  const num = Number(matchNum[1]);
  if (!Number.isInteger(num) || num < 1 || num > 17) return { handled: false };

  if (num >= 1 && num <= CATEGORY_CATALOG.length) {
    const cat = CATEGORY_CATALOG[num - 1];
    const pool = filterQuotesByCategory(quotes, cat);
    if (pool.length === 0) return { handled: true, text: `Belum ada quote pada kategori *${cat.label}*.` };
    const chosen = pickNonRepeatingQuote(pool, chatId, senderNumber);
    const res = buildQuoteResponse(chosen, {
      label: cat.label,
      prefix,
      senderNumber,
      chatId,
      catKey: cat.key,
      numHint: num,
    });
    return { handled: true, ...res };
  }

  if (num === 15) {
    const chosen = pickNonRepeatingQuote(quotes, chatId, senderNumber);
    const res = buildQuoteResponse(chosen, {
      label: 'Acak',
      prefix,
      senderNumber,
      chatId,
      catKey: 'random',
      numHint: 15,
    });
    return { handled: true, ...res };
  }

  if (num === 16) {
    const enQuotes = quotes.filter((q) => q.language === 'en');
    const chosen = pickNonRepeatingQuote(enQuotes, chatId, senderNumber);
    const res = buildQuoteResponse(chosen, {
      label: 'English',
      prefix,
      senderNumber,
      chatId,
      catKey: 'en',
      numHint: 16,
    });
    return { handled: true, ...res };
  }

  if (num === 17) {
    const fav = buildFavoritesResponse(quotes, prefix, senderNumber);
    return typeof fav === 'string' ? { handled: true, text: fav } : { handled: true, ...fav };
  }

  return { handled: false };
}

module.exports = {
  name: 'quotes',
  description:
    'NEARA QUOTES interaktif — cukup ketik .quote lalu pilih angka 1–17. Mendukung anti-ulang, pencarian, favorit, copy, dan share.',
  command: ['quote', 'quotes'],
  alias: ['q', 'bijak', 'katabijak'],
  category: 'Entertainment',
  permission: 'public',
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  async execute(ctx) {
    const { args, text, prefix, senderNumber, chatId } = ctx;
    const rawArg = String(text || '').trim();
    const sub = String(args[0] || '').toLowerCase().trim();
    const rest = args.slice(1).join(' ').trim();
    const quotes = getAllQuotes();

    if (quotes.length === 0) {
      return section('NEARA QUOTES', ['Koleksi quote belum tersedia di database.']);
    }

    // .quote search <keyword> / .quote cari <keyword>
    if (['search', 'cari', 'find'].includes(sub)) {
      if (!rest) {
        return section('Cari Quotes', [
          'Masukkan kata kunci (teks, penulis, lagu, kategori, atau bahasa).',
          `Contoh: \`${prefix}quote cari Hindia\``,
        ]);
      }
      const matches = searchQuotes(quotes, rest);
      if (matches.length === 0) {
        return section('Cari Quotes', [
          `Tidak ditemukan quote untuk kata kunci *"${rest}"*.`,
          `Ketik \`${prefix}quote\` lalu pilih angka kategori.`,
        ]);
      }
      const shown = matches.slice(0, 10);
      const lines = [
        `Ditemukan *${matches.length}* quote untuk *"${rest}"*${matches.length > 10 ? ' (10 pertama)' : ''}:`,
        '',
        ...shown.map(
          (q, idx) =>
            `${idx + 1}. "${q.content}"\n   — _${formatQuoteAttribution(q)}_ (\`${q.id}\` · ${q.category})`
        ),
        '',
        `_Salin: \`${prefix}quote copy <ID>\` · Favorit: \`${prefix}quote fav <ID>\`_`,
      ];
      return {
        text: section('Hasil Pencarian Quotes', lines),
        buttons: shown.slice(0, 5).map((q) => ({
          label: `Copy ${q.id}`,
          command: `${prefix}quote copy ${q.id}`,
        })),
      };
    }

    // .quote fav <ID> / .quote favorites
    if (['fav', 'favorite', 'favorit', 'favs', 'favorites', 'like'].includes(sub)) {
      if (!rest || ['favs', 'favorites'].includes(sub)) {
        return buildFavoritesResponse(quotes, prefix, senderNumber);
      }
      const target = quotes.find((q) => q.id.toLowerCase() === rest.toLowerCase());
      if (!target) {
        return section('Quotes Favorit', [
          `Quote dengan ID \`${rest}\` tidak ditemukan.`,
        ]);
      }
      const saved = toggleFavorite(senderNumber, target.id);
      return {
        text: section('Quotes Favorit', [
          saved
            ? `★ Quote \`${target.id}\` berhasil ditambahkan ke favorit!`
            : `☆ Quote \`${target.id}\` dihapus dari favorit.`,
          '',
          `"${target.content}"`,
          `— _${formatQuoteAttribution(target)}_`,
        ]),
        buttons: [
          { label: 'Lihat Favorit', command: `${prefix}quote favorites` },
          { label: 'Copy', command: `${prefix}quote copy ${target.id}` },
          { label: 'Share', command: `${prefix}quote share ${target.id}` },
        ],
      };
    }

    // .quote copy <ID>
    if (['copy', 'salin'].includes(sub)) {
      const target = quotes.find((q) => q.id.toLowerCase() === rest.toLowerCase());
      if (!target) {
        return section('Copy Quote', [`Gunakan ID valid. Contoh: \`${prefix}quote copy NRQ-001\``]);
      }
      return formatCopyText(target);
    }

    // .quote share <ID>
    if (['share', 'bagikan'].includes(sub)) {
      const target = quotes.find((q) => q.id.toLowerCase() === rest.toLowerCase());
      if (!target) {
        return section('Share Quote', [`Gunakan ID valid. Contoh: \`${prefix}quote share NRQ-001\``]);
      }
      return formatShareText(target);
    }

    // .quote id <ID> or direct ID
    const directIdCandidate = sub === 'id' ? rest : rawArg;
    if (/^(nrq|leg)-\d{3}$/i.test(directIdCandidate)) {
      const target = quotes.find((q) => q.id.toLowerCase() === directIdCandidate.toLowerCase());
      if (target) {
        recordQuoteSent(chatId, senderNumber, target.id);
        return buildQuoteResponse(target, {
          label: target.category,
          prefix,
          senderNumber,
          chatId,
        });
      }
    }

    // .quote random / .quote acak
    if (['random', 'acak', 'all'].includes(rawArg.toLowerCase())) {
      const chosen = pickNonRepeatingQuote(quotes, chatId, senderNumber);
      return buildQuoteResponse(chosen, {
        label: 'Acak',
        prefix,
        senderNumber,
        chatId,
        catKey: 'random',
        numHint: 15,
      });
    }

    // .quote en
    if (['en', 'english'].includes(rawArg.toLowerCase())) {
      const enQuotes = quotes.filter((q) => q.language === 'en');
      if (enQuotes.length > 0) {
        const chosen = pickNonRepeatingQuote(enQuotes, chatId, senderNumber);
        return buildQuoteResponse(chosen, {
          label: 'English',
          prefix,
          senderNumber,
          chatId,
          catKey: 'en',
          numHint: 16,
        });
      }
    }

    // Specific category chosen (by name or number)
    if (rawArg) {
      const cat = findCategory(rawArg);
      if (cat) {
        const pool = filterQuotesByCategory(quotes, cat);
        if (pool.length > 0) {
          const chosen = pickNonRepeatingQuote(pool, chatId, senderNumber);
          return buildQuoteResponse(chosen, {
            label: cat.label,
            prefix,
            senderNumber,
            chatId,
            catKey: cat.key,
          });
        }
      }
      const keywordMatches = searchQuotes(quotes, rawArg);
      if (keywordMatches.length > 0) {
        const chosen = pickNonRepeatingQuote(keywordMatches, chatId, senderNumber);
        return buildQuoteResponse(chosen, {
          label: chosen.category,
          prefix,
          senderNumber,
          chatId,
        });
      }
    }

    // No category passed -> Show interactive numbered card menu (1..17)
    return buildCategoryMenu(quotes, prefix, chatId, senderNumber);
  },
};
