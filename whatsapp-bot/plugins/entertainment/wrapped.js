'use strict';

/**
 * plugins/entertainment/wrapped.js — Neara Wrapped (.wrapped)
 * Spotify-Wrapped style weekly/monthly group recap poster PNG with Apple Color Emojis.
 * Tracks hourly/daily message counts, replies, words, emojis, and member archetypes.
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section } = require('../../lib/formatter');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

const STOP_WORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'ada', 'yg', 'ga', 'gak', 'nggak', 'enggak',
  'ya', 'iya', 'aja', 'nih', 'sih', 'dong', 'kan', 'udah', 'dah', 'mau', 'bisa', 'juga', 'lagi',
  'aku', 'kamu', 'dia', 'kita', 'kalian', 'mereka', 'nya', 'buat', 'kalo', 'kalau', 'tapi',
  'atau', 'sama', 'dengan', 'untuk', 'pada', 'bgt', 'banget', 'the', 'and', 'for', 'are', 'you',
  'apa', 'saja', 'kok', 'mah', 'tuh', 'lah', 'deh', 'yah', 'sini', 'situ', 'sana', 'gitu', 'gini',
  'bukan', 'tidak', 'belum', 'sudah', 'jadi', 'biar', 'kayak', 'seperti', 'cuma', 'hanya',
  'orang', 'masa', 'padahal', 'kenapa', 'gimana', 'kapan', 'dimana', 'mana', 'siapa', 'berapa',
]);

const EMOJI_RE =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*))/gu;

// Debounced disk flush so high-activity groups stay fast
let flushTimer = null;
let cachedStats = null;

function getPeriodKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function getDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatPeriodLabel(periodKey) {
  const m = String(periodKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return String(periodKey || 'Bulan Ini');
  const yr = m[1];
  const mo = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${MONTH_NAMES_ID[mo]} ${yr}`;
}

function formatShortDate(dateKey) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '-';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${d.getDate()} ${MONTH_NAMES_ID[d.getMonth()].slice(0, 3)}`;
}

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadWrappedCache() {
  if (!cachedStats) {
    const raw = db.read('wrapped_stats');
    cachedStats = Array.isArray(raw) ? raw : [];
  }
  return cachedStats;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (cachedStats) {
      try {
        db.write('wrapped_stats', cachedStats);
      } catch {
        // Non-fatal
      }
    }
  }, 1500);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function resetWrappedStats(groupId = null) {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const current = loadWrappedCache();
  let removed = 0;
  if (groupId) {
    const kept = current.filter((b) => b.groupId !== groupId);
    removed = current.length - kept.length;
    cachedStats = kept;
  } else {
    removed = current.length;
    cachedStats = [];
  }
  db.write('wrapped_stats', cachedStats);
  return removed;
}

function trimTopMap(obj, maxKeys = 160) {
  const entries = Object.entries(obj || {});
  if (entries.length <= maxKeys) return obj;
  entries.sort((a, b) => b[1] - a[1]);
  const kept = {};
  for (const [k, v] of entries.slice(0, Math.floor(maxKeys * 0.7))) {
    kept[k] = v;
  }
  return kept;
}

function recordWrappedActivity({
  chatId,
  groupName = 'Grup WhatsApp',
  senderNumber,
  senderName = 'Member',
  text = '',
  isReply = false,
  isCommand = false,
  timestamp = new Date(),
}) {
  if (!chatId || !senderNumber) return;
  const dt = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(dt.getTime())) return;

  const list = loadWrappedCache();
  const periodKey = getPeriodKey(dt);
  const dateKey = getDateKey(dt);
  const hour = dt.getHours();
  const dow = dt.getDay();

  let bucket = list.find((b) => b.groupId === chatId && b.periodKey === periodKey);
  if (!bucket) {
    bucket = {
      groupId: chatId,
      groupName,
      periodKey,
      totalMessages: 0,
      totalCommands: 0,
      totalReplies: 0,
      totalWords: 0,
      hourly: new Array(24).fill(0),
      dow: new Array(7).fill(0),
      days: {},
      emojis: {},
      words: {},
      members: {},
      updatedAt: dt.toISOString(),
    };
    list.push(bucket);
  }

  if (groupName && groupName !== 'Grup WhatsApp') bucket.groupName = groupName;
  bucket.totalMessages = Number(bucket.totalMessages || 0) + 1;
  if (isCommand) bucket.totalCommands = Number(bucket.totalCommands || 0) + 1;
  if (isReply) bucket.totalReplies = Number(bucket.totalReplies || 0) + 1;

  if (!Array.isArray(bucket.hourly) || bucket.hourly.length !== 24) bucket.hourly = new Array(24).fill(0);
  if (!Array.isArray(bucket.dow) || bucket.dow.length !== 7) bucket.dow = new Array(7).fill(0);
  bucket.hourly[hour] = Number(bucket.hourly[hour] || 0) + 1;
  bucket.dow[dow] = Number(bucket.dow[dow] || 0) + 1;

  if (!bucket.days || typeof bucket.days !== 'object') bucket.days = {};
  bucket.days[dateKey] = Number(bucket.days[dateKey] || 0) + 1;

  if (!bucket.members || typeof bucket.members !== 'object') bucket.members = {};
  const mem = bucket.members[senderNumber] || {
    name: senderName || senderNumber,
    msgs: 0,
    cmds: 0,
    replies: 0,
    nightMsgs: 0,
    morningMsgs: 0,
    words: 0,
    emojis: 0,
    lastSeen: dt.toISOString(),
  };
  mem.name = senderName || mem.name || senderNumber;
  mem.msgs = Number(mem.msgs || 0) + 1;
  if (isCommand) mem.cmds = Number(mem.cmds || 0) + 1;
  if (isReply) mem.replies = Number(mem.replies || 0) + 1;
  if (hour >= 22 || hour < 5) mem.nightMsgs = Number(mem.nightMsgs || 0) + 1;
  if (hour >= 5 && hour < 11) mem.morningMsgs = Number(mem.morningMsgs || 0) + 1;
  mem.lastSeen = dt.toISOString();

  const cleanText = String(text || '').trim();
  if (cleanText && !isCommand) {
    // Track emojis
    EMOJI_RE.lastIndex = 0;
    const foundEmojis = cleanText.match(EMOJI_RE) || [];
    if (foundEmojis.length > 0) {
      if (!bucket.emojis || typeof bucket.emojis !== 'object') bucket.emojis = {};
      for (const em of foundEmojis.slice(0, 8)) {
        bucket.emojis[em] = Number(bucket.emojis[em] || 0) + 1;
      }
      mem.emojis = Number(mem.emojis || 0) + Math.min(8, foundEmojis.length);
      if (Object.keys(bucket.emojis).length > 100) bucket.emojis = trimTopMap(bucket.emojis, 80);
    }

    // Track meaningful words
    const tokens = cleanText
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && w.length <= 18 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

    bucket.totalWords = Number(bucket.totalWords || 0) + tokens.length;
    mem.words = Number(mem.words || 0) + tokens.length;

    if (tokens.length > 0) {
      if (!bucket.words || typeof bucket.words !== 'object') bucket.words = {};
      for (const w of tokens.slice(0, 20)) {
        bucket.words[w] = Number(bucket.words[w] || 0) + 1;
      }
      if (Object.keys(bucket.words).length > 220) bucket.words = trimTopMap(bucket.words, 160);
    }
  }

  bucket.members[senderNumber] = mem;
  bucket.updatedAt = dt.toISOString();

  // Keep only last 18 buckets per group max to prevent file bloat
  const sameGroup = list.filter((b) => b.groupId === chatId).sort((a, b) => String(b.periodKey).localeCompare(String(a.periodKey)));
  if (sameGroup.length > 18) {
    const dropKeys = new Set(sameGroup.slice(18).map((b) => b.periodKey));
    cachedStats = list.filter((b) => !(b.groupId === chatId && dropKeys.has(b.periodKey)));
  }

  scheduleFlush();
}

function flushNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (cachedStats) {
    try {
      db.write('wrapped_stats', cachedStats);
    } catch {
      // ignore
    }
  }
}

function buildSummaryFromBucket(bucket, periodLabel) {
  const membersArr = Object.entries(bucket.members || {}).map(([number, m]) => ({
    number,
    name: String(m.name || number).slice(0, 20),
    msgs: Number(m.msgs || 0),
    cmds: Number(m.cmds || 0),
    replies: Number(m.replies || 0),
    nightMsgs: Number(m.nightMsgs || 0),
    morningMsgs: Number(m.morningMsgs || 0),
    words: Number(m.words || 0),
    emojis: Number(m.emojis || 0),
  }));
  membersArr.sort((a, b) => b.msgs - a.msgs);

  const hourly = Array.isArray(bucket.hourly) && bucket.hourly.length === 24 ? bucket.hourly.map(Number) : new Array(24).fill(0);
  let peakHour = 0;
  let peakHourCount = 0;
  hourly.forEach((v, i) => {
    if (v > peakHourCount) {
      peakHourCount = v;
      peakHour = i;
    }
  });

  const dow = Array.isArray(bucket.dow) && bucket.dow.length === 7 ? bucket.dow.map(Number) : new Array(7).fill(0);
  let peakDow = 0;
  let peakDowCount = 0;
  dow.forEach((v, i) => {
    if (v > peakDowCount) {
      peakDowCount = v;
      peakDow = i;
    }
  });

  const dayEntries = Object.entries(bucket.days || {}).sort((a, b) => b[1] - a[1]);
  const busiestDay = dayEntries[0] ? { date: dayEntries[0][0], label: formatShortDate(dayEntries[0][0]), count: dayEntries[0][1] } : { date: '-', label: '-', count: 0 };

  const topEmojis = Object.entries(bucket.emojis || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([emoji, count]) => ({ emoji, count }));

  const topWords = Object.entries(bucket.words || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([word, count]) => ({ word, count }));

  // Compute unique Indonesian archetypes
  const topActive = membersArr[0] || null;
  const nightOwl = [...membersArr].sort((a, b) => b.nightMsgs - a.nightMsgs)[0] || null;
  const replyKing = [...membersArr].sort((a, b) => b.replies - a.replies)[0] || null;
  const earlyBird = [...membersArr].sort((a, b) => b.morningMsgs - a.morningMsgs)[0] || null;
  const ghoster = membersArr.length >= 3 ? membersArr[membersArr.length - 1] : null;

  const archetypes = [
    {
      badge: '⚡ SI PALING GERCEP',
      name: topActive ? topActive.name : '-',
      stat: topActive ? `${topActive.msgs} pesan` : 'Belum ada',
      accent: '#f59e0b',
    },
    {
      badge: '🦉 BURUNG HANTU',
      name: nightOwl && nightOwl.nightMsgs > 0 ? nightOwl.name : '-',
      stat: nightOwl && nightOwl.nightMsgs > 0 ? `${nightOwl.nightMsgs} chat malam` : 'Pada tidur cepat',
      accent: '#818cf8',
    },
    {
      badge: '💬 RAJA REPLY',
      name: replyKing && replyKing.replies > 0 ? replyKing.name : earlyBird ? earlyBird.name : '-',
      stat: replyKing && replyKing.replies > 0 ? `${replyKing.replies} balasan` : earlyBird && earlyBird.morningMsgs > 0 ? `${earlyBird.morningMsgs} chat pagi` : 'Santai',
      accent: '#2dd4bf',
    },
    {
      badge: ghoster ? '👻 SI GHOSTING' : '☀️ SI PALING PAGI',
      name: ghoster ? ghoster.name : earlyBird ? earlyBird.name : '-',
      stat: ghoster ? `${ghoster.msgs} pesan saja` : earlyBird ? `${earlyBird.morningMsgs} chat pagi` : 'Belum cukup data',
      accent: ghoster ? '#f472b6' : '#38bdf8',
    },
  ];

  return {
    groupName: String(bucket.groupName || 'Grup WhatsApp').slice(0, 30),
    periodLabel,
    totalMessages: Number(bucket.totalMessages || 0),
    totalCommands: Number(bucket.totalCommands || 0),
    totalWords: Number(bucket.totalWords || 0),
    activeMembers: membersArr.length,
    hourly,
    peakHour,
    peakHourLabel: `${String(peakHour).padStart(2, '0')}:00`,
    peakDowLabel: DAY_NAMES_ID[peakDow] || '-',
    busiestDay,
    topMembers: membersArr.slice(0, 5),
    topEmojis,
    topWords,
    archetypes,
  };
}

function buildFallbackFromGroupStats(chatId, groupName) {
  const list = Array.isArray(db.read('group_stats')) ? db.read('group_stats') : [];
  const gs = list.find((g) => g.groupId === chatId);
  if (!gs || !gs.members || Object.keys(gs.members).length === 0) return null;

  const members = {};
  for (const [num, m] of Object.entries(gs.members)) {
    members[num] = {
      name: m.name || num,
      msgs: Number(m.messages || 0),
      cmds: Number(m.commands || 0),
      replies: 0,
      nightMsgs: 0,
      morningMsgs: 0,
      words: 0,
      emojis: 0,
    };
  }
  const pseudo = {
    groupId: chatId,
    groupName: groupName || 'Grup WhatsApp',
    totalMessages: Number(gs.totalMessages || 0),
    totalCommands: Number(gs.totalCommands || 0),
    totalWords: 0,
    hourly: new Array(24).fill(0),
    dow: new Array(7).fill(0),
    days: {},
    emojis: {},
    words: {},
    members,
  };
  return buildSummaryFromBucket(pseudo, 'Sepanjang Waktu');
}

async function renderWrappedPosterPng(summary) {
  const width = 760;
  const height = 1140;

  // 24-hour heatmap bars
  const maxHour = Math.max(1, ...summary.hourly);
  const barChartX = 56;
  const barChartY = 442;
  const barChartH = 82;
  const barSlotW = (width - 112) / 24;
  const barsSvg = summary.hourly
    .map((val, idx) => {
      const h = val > 0 ? Math.max(8, Math.round((val / maxHour) * barChartH)) : 4;
      const x = barChartX + idx * barSlotW + 2;
      const y = barChartY + barChartH - h;
      const isPeak = idx === summary.peakHour && val > 0;
      const fill = isPeak ? '#facc15' : val > 0 ? '#a78bfa' : '#334155';
      const label = idx % 6 === 0 ? `<text x="${x + (barSlotW - 4) / 2}" y="${barChartY + barChartH + 18}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="600" fill="#94a3b8">${String(idx).padStart(2, '0')}</text>` : '';
      return `<rect x="${x.toFixed(1)}" y="${y}" width="${(barSlotW - 5).toFixed(1)}" height="${h}" rx="4" fill="${fill}"/>${label}`;
    })
    .join('\n');

  // Top 5 members leaderboard
  const maxMsg = Math.max(1, summary.topMembers[0]?.msgs || 1);
  const rankColors = ['#facc15', '#cbd5e1', '#fb923c', '#38bdf8', '#a78bfa'];
  const membersSvg = summary.topMembers.length > 0
    ? summary.topMembers
        .map((m, idx) => {
          const y = 616 + idx * 44;
          const pct = Math.max(0.06, m.msgs / maxMsg);
          const barMaxW = 290;
          const barW = Math.round(pct * barMaxW);
          return `
            <text x="58" y="${y}" font-family="${FONT_FAMILY}" font-size="17" font-weight="800" fill="${rankColors[idx] || '#e2e8f0'}">#${idx + 1}</text>
            <text x="98" y="${y}" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#f8fafc">${esc(m.name)}</text>
            <rect x="316" y="${y - 14}" width="${barMaxW}" height="16" rx="8" fill="#1e293b"/>
            <rect x="316" y="${y - 14}" width="${barW}" height="16" rx="8" fill="${rankColors[idx] || '#818cf8'}"/>
            <text x="702" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" fill="#e2e8f0">${m.msgs}</text>
          `;
        })
        .join('\n')
    : `<text x="380" y="690" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" fill="#94a3b8">Mulai ngobrol di grup agar ranking terisi!</text>`;

  // Signature emojis & words
  const emojiRowSvg = summary.topEmojis.length > 0
    ? summary.topEmojis
        .map((e, i) => {
          const cx = 104 + i * 62;
          return `
            <circle cx="${cx}" cy="906" r="24" fill="#1e1b4b" stroke="#4c1d95" stroke-width="1.5"/>
            <text x="${cx}" y="914" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22">${e.emoji}</text>
            <text x="${cx}" y="948" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="700" fill="#cbd5e1">${e.count}x</text>
          `;
        })
        .join('\n')
    : `<text x="220" y="915" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" fill="#94a3b8">Belum ada emoji tercatat</text>`;

  const wordsList = summary.topWords.slice(0, 5);
  const wordsRowsSvg = wordsList.length > 0
    ? wordsList
        .slice(0, 4)
        .map((w, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const wx = 458 + col * 126;
          const wy = 900 + row * 34;
          const label = `${w.word.slice(0, 10)}`;
          return `
            <rect x="${wx}" y="${wy - 18}" width="118" height="26" rx="8" fill="#1e293b" stroke="#334155" stroke-width="1"/>
            <text x="${wx + 10}" y="${wy}" font-family="${FONT_FAMILY}" font-size="12" font-weight="700" fill="#fde047">${esc(label)}</text>
            <text x="${wx + 108}" y="${wy}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" font-weight="600" fill="#a5f3fc">${w.count}</text>
          `;
        })
        .join('\n')
    : `<text x="458" y="914" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="#94a3b8">Obrolan santai berjalan!</text>`;

  // 4 Archetype award cards (2x2 grid)
  const archCoords = [
    { x: 44, y: 988 },
    { x: 388, y: 988 },
    { x: 44, y: 1052 },
    { x: 388, y: 1052 },
  ];
  const archSvg = summary.archetypes
    .map((a, i) => {
      const c = archCoords[i];
      if (!c) return '';
      return `
        <rect x="${c.x}" y="${c.y}" width="328" height="54" rx="14" fill="#131933" stroke="${a.accent}" stroke-opacity="0.55" stroke-width="1.4"/>
        <text x="${c.x + 14}" y="${c.y + 22}" font-family="${FONT_FAMILY}" font-size="11" font-weight="800" fill="${a.accent}">${esc(a.badge)}</text>
        <text x="${c.x + 14}" y="${c.y + 42}" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" fill="#f8fafc">${esc(a.name)}</text>
        <text x="${c.x + 314}" y="${c.y + 42}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="12" font-weight="600" fill="#94a3b8">${esc(a.stat)}</text>
      `;
    })
    .join('\n');

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="wBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#190d38"/>
      <stop offset="48%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#091f2c"/>
    </linearGradient>
    <linearGradient id="heroGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#c084fc"/>
      <stop offset="50%" stop-color="#f472b6"/>
      <stop offset="100%" stop-color="#facc15"/>
    </linearGradient>
    <linearGradient id="cardGlow" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.09"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.03"/>
    </linearGradient>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#wBg)"/>
  <circle cx="680" cy="110" r="220" fill="#ec4899" opacity="0.16"/>
  <circle cx="80" cy="300" r="190" fill="#7c3aed" opacity="0.18"/>
  <circle cx="680" cy="840" r="190" fill="#06b6d4" opacity="0.12"/>

  <!-- Header -->
  <text x="46" y="72" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#facc15" letter-spacing="2.5">✨ NEARA WRAPPED • ${esc(summary.periodLabel.toUpperCase())}</text>
  <text x="46" y="132" font-family="${FONT_FAMILY}" font-size="44" font-weight="800" fill="url(#heroGrad)">${esc(summary.groupName)}</text>
  <text x="46" y="168" font-family="${FONT_FAMILY}" font-size="18" font-weight="500" fill="#cbd5e1">Rekap cerita, kebiasaan, dan momen paling seru circle ini 🎉</text>

  <!-- KPI 2x2 Cards -->
  <rect x="44" y="200" width="328" height="88" rx="20" fill="url(#cardGlow)" stroke="#ffffff" stroke-opacity="0.14"/>
  <text x="68" y="232" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#c084fc">TOTAL OBROLAN</text>
  <text x="68" y="270" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#f8fafc">${summary.totalMessages.toLocaleString('id-ID')}</text>
  <text x="348" y="268" text-anchor="end" font-family="${FONT_FAMILY}" font-size="22">💬</text>

  <rect x="388" y="200" width="328" height="88" rx="20" fill="url(#cardGlow)" stroke="#ffffff" stroke-opacity="0.14"/>
  <text x="412" y="232" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#38bdf8">MEMBER AKTIF</text>
  <text x="412" y="270" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#f8fafc">${summary.activeMembers}</text>
  <text x="692" y="268" text-anchor="end" font-family="${FONT_FAMILY}" font-size="22">👥</text>

  <rect x="44" y="302" width="328" height="88" rx="20" fill="url(#cardGlow)" stroke="#ffffff" stroke-opacity="0.14"/>
  <text x="68" y="334" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#facc15">JAM PALING RAME</text>
  <text x="68" y="372" font-family="${FONT_FAMILY}" font-size="32" font-weight="800" fill="#f8fafc">${esc(summary.peakHourLabel)}</text>
  <text x="348" y="370" text-anchor="end" font-family="${FONT_FAMILY}" font-size="22">🔥</text>

  <rect x="388" y="302" width="328" height="88" rx="20" fill="url(#cardGlow)" stroke="#ffffff" stroke-opacity="0.14"/>
  <text x="412" y="334" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#f472b6">HARI TERHEBOH</text>
  <text x="412" y="372" font-family="${FONT_FAMILY}" font-size="28" font-weight="800" fill="#f8fafc">${esc(summary.busiestDay.label !== '-' ? summary.busiestDay.label : summary.peakDowLabel)}</text>
  <text x="692" y="370" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#f9a8d4">${summary.busiestDay.count > 0 ? summary.busiestDay.count + ' chat' : ''}</text>

  <!-- 24-Hour Activity Chart -->
  <rect x="44" y="408" width="672" height="148" rx="20" fill="#0f172a" fill-opacity="0.72" stroke="#334155" stroke-width="1"/>
  <text x="64" y="432" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#cbd5e1">🕒 RITME NONGKRONG 24 JAM</text>
  ${barsSvg}

  <!-- Top 5 Leaderboard -->
  <rect x="44" y="572" width="672" height="252" rx="20" fill="#0f172a" fill-opacity="0.72" stroke="#334155" stroke-width="1"/>
  <text x="64" y="596" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#cbd5e1">🏆 TOP 5 PENGGERAK GRUP</text>
  ${membersSvg}

  <!-- Emojis & Signature Words -->
  <rect x="44" y="840" width="380" height="130" rx="20" fill="#0f172a" fill-opacity="0.72" stroke="#334155" stroke-width="1"/>
  <text x="64" y="868" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#cbd5e1">😍 EMOJI ANDALAN CIRCLE</text>
  ${emojiRowSvg}

  <rect x="438" y="840" width="278" height="130" rx="20" fill="#0f172a" fill-opacity="0.72" stroke="#334155" stroke-width="1"/>
  <text x="458" y="868" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#cbd5e1">🗣️ KATA PALING SERING</text>
  ${wordsRowsSvg}

  <!-- Archetypes -->
  ${archSvg}

  <!-- Footer -->
  <text x="380" y="1126" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="700" fill="#64748b" letter-spacing="2">NEARA WRAPPED • DIBUAT OTOMATIS DARI AKTIVITAS GRUP</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  name: 'wrapped',
  description: 'Neara Wrapped: poster rekap gaya Spotify untuk aktivitas grup (jam ramai, emoji, kata khas & julukan member).',
  command: ['wrapped'],
  alias: ['rekapgrup', 'nearawrapped'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    wrapped: '`.wrapped` (bulan ini), `.wrapped lalu` (bulan lalu), atau `.wrapped 2026-11`.',
  },
  recordWrappedActivity,
  flushNow,
  resetWrappedStats,
  renderWrappedPosterPng,
  buildSummaryFromBucket,
  async execute(ctx) {
    const { args, chatId, isGroup, groupName, prefix } = ctx;
    if (!isGroup) {
      return section('✨ NEARA WRAPPED', `Fitur ini paling seru dipakai di dalam *grup WhatsApp*.\n\nMasukkan Neara ke grup lalu ketik \`${prefix}wrapped\` untuk melihat rekap circle kalian!`);
    }

    flushNow();
    const list = loadWrappedCache();
    const sub = String(args[0] || '').trim().toLowerCase();

    const now = new Date();
    let targetPeriod = getPeriodKey(now);
    if (sub === 'lalu' || sub === 'bulanlalu' || sub === 'prev') {
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      targetPeriod = getPeriodKey(prev);
    } else if (/^\d{4}-\d{2}$/.test(sub)) {
      targetPeriod = sub;
    }

    const bucket = list.find((b) => b.groupId === chatId && b.periodKey === targetPeriod);
    let summary = null;
    if (bucket && Number(bucket.totalMessages || 0) > 0) {
      summary = buildSummaryFromBucket(bucket, formatPeriodLabel(targetPeriod));
    } else if (!sub) {
      summary = buildFallbackFromGroupStats(chatId, groupName);
    }

    if (!summary) {
      return section('✨ NEARA WRAPPED', [
        `Belum ada data obrolan tercatat untuk periode *${formatPeriodLabel(targetPeriod)}*.`,
        '',
        'Terus ngobrol santai di grup — Neara otomatis merekam ritme jam ramai, emoji favorit, kata khas, dan julukan member setiap hari!',
      ].join('\n'));
    }

    const poster = await renderWrappedPosterPng(summary);
    const captionLines = [
      `✨ *NEARA WRAPPED — ${summary.periodLabel}*`,
      `Grup: *${summary.groupName}*`,
      '',
      `💬 *${summary.totalMessages.toLocaleString('id-ID')}* pesan dari *${summary.activeMembers}* member aktif`,
      `🔥 Jam paling ramai: *${summary.peakHourLabel}*`,
      summary.topMembers[0] ? `👑 Teraktif: *${summary.topMembers[0].name}* (${summary.topMembers[0].msgs} pesan)` : '',
      summary.topEmojis[0] ? `😍 Emoji khas: ${summary.topEmojis.map((e) => e.emoji).join(' ')}` : '',
      '',
      `_Ketik \`${prefix}wrapped lalu\` untuk melihat bulan sebelumnya._`,
    ].filter(Boolean);

    return {
      media: {
        type: 'image',
        buffer: poster,
        mimeType: 'image/png',
        caption: captionLines.join('\n'),
      },
    };
  },
};
