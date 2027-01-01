'use strict';

/**
 * plugins/administration/groupAssistant.js — Smart Group Assistant
 * Commands:
 *  - .rangkum [jumlah] / .summary    : Ringkas obrolan grup terakhir (AI Gemini + fallback ekstraktif)
 *  - .jadwalsholat [kota] / .sholat  : Poster jadwal sholat PNG live (MyQuran / Aladhan API)
 *  - .setsholat <kota|off>           : Pengingat waktu sholat otomatis per grup
 *  - .jadwalgrup <HH:MM>|<pesan>     : Pengumuman harian otomatis per grup
 *  - .listjadwal / .deljadwal <id>   : Kelola jadwal otomatis grup
 *  - .filterkata on|off|add|del|list : Auto-moderasi kata kasar per grup
 *  - .autodl on|off                  : Toggle deteksi otomatis link TikTok/YT/IG/Pin/X
 */

const sharp = require('sharp');
const { section, kvLines } = require('../../lib/formatter');
const { fetchJson } = require('../../lib/httpSafe');
const { generateId } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const MAX_HISTORY_PER_GROUP = 120;
const groupMessageHistory = new Map(); // chatId -> [{ name, number, text, ts }]

const DEFAULT_BAD_WORDS = ['anjing', 'bangsat', 'kontol', 'memek', 'babi', 'tolol'];

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function recordGroupMessage(chatId, senderName, senderNumber, text) {
  const clean = String(text || '').trim();
  if (!chatId || !clean || clean.length < 2) return;
  if (clean.startsWith('.') || clean.startsWith('!') || clean.startsWith('/')) return;
  const arr = groupMessageHistory.get(chatId) || [];
  arr.push({
    name: String(senderName || senderNumber || 'Member').slice(0, 24),
    number: String(senderNumber || ''),
    text: clean.slice(0, 260),
    ts: Date.now(),
  });
  if (arr.length > MAX_HISTORY_PER_GROUP) {
    arr.splice(0, arr.length - MAX_HISTORY_PER_GROUP);
  }
  groupMessageHistory.set(chatId, arr);
}

function getGroupHistory(chatId, limit = 60) {
  const arr = groupMessageHistory.get(chatId) || [];
  return arr.slice(-Math.max(5, Math.min(MAX_HISTORY_PER_GROUP, Number(limit) || 60)));
}

function normGroupId(id) {
  return String(id || '').trim().toLowerCase();
}

function updateGroupRecord(db, chatId, groupName, patch) {
  const targetKey = normGroupId(chatId);
  if (!targetKey) return null;
  const groups = db.read('groups');
  const now = new Date().toISOString();
  const matchedIndices = [];
  for (let i = 0; i < groups.length; i++) {
    if (normGroupId(groups[i]?.id) === targetKey) matchedIndices.push(i);
  }
  if (matchedIndices.length === 0) {
    db.ensureGroup(chatId, groupName || 'Grup WhatsApp');
    const refreshed = db.read('groups');
    const idx = refreshed.findIndex((g) => normGroupId(g?.id) === targetKey);
    if (idx === -1) return null;
    refreshed[idx] = { ...refreshed[idx], ...patch, updatedAt: now };
    db.write('groups', refreshed);
    return refreshed[idx];
  }
  for (const idx of matchedIndices) {
    groups[idx] = { ...groups[idx], ...patch, updatedAt: now };
  }
  db.write('groups', groups);
  return groups[matchedIndices[0]];
}

function checkBadWord(group, text) {
  if (!group || !group.badwordFilter) return null;
  const words = Array.isArray(group.badWords) && group.badWords.length > 0
    ? group.badWords
    : DEFAULT_BAD_WORDS;
  const lower = String(text || '').toLowerCase();
  for (const w of words) {
    const clean = String(w || '').trim().toLowerCase();
    if (!clean) continue;
    const re = new RegExp(`\\b${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(lower)) return clean;
  }
  return null;
}

function isAutoDlEnabled(group, botSettings) {
  if (group && typeof group.autoDl === 'boolean') return group.autoDl;
  if (botSettings && typeof botSettings.autoDl === 'boolean') return botSettings.autoDl;
  return true; // Default ON for standalone bare URLs
}

function extractiveSummary(msgs) {
  const counts = new Map();
  const stopWords = new Set(['yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'ada', 'yg', 'ga', 'gak', 'nggak', 'ya', 'iya', 'aja', 'nih', 'sih', 'dong', 'kan', 'udah', 'mau', 'bisa', 'juga', 'lagi', 'aku', 'kamu', 'dia', 'kita', 'nya', 'buat', 'kalo', 'kalau', 'tapi', 'atau', 'sama', 'dengan', 'untuk', 'pada', 'bgt', 'banget', 'the', 'and', 'for']);
  const keywordCounts = new Map();

  for (const m of msgs) {
    counts.set(m.name, (counts.get(m.name) || 0) + 1);
    const words = m.text.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/);
    for (const w of words) {
      if (w.length >= 4 && !stopWords.has(w)) {
        keywordCounts.set(w, (keywordCounts.get(w) || 0) + 1);
      }
    }
  }

  const topMembers = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, c]) => `${name} (${c} pesan)`);

  const topTopics = [...keywordCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w);

  const highlights = msgs.filter((m) => m.text.length >= 25).slice(-3).map((m) => `• *${m.name}*: "${m.text.slice(0, 90)}"`);

  return [
    `Total dirangkum: *${msgs.length} pesan*`,
    `Paling aktif: ${topMembers.join(', ')}`,
    topTopics.length ? `Topik yang sering dibahas: *${topTopics.join(', ')}*` : '',
    '',
    'Cuplikan terbaru:',
    ...(highlights.length ? highlights : msgs.slice(-3).map((m) => `• *${m.name}*: "${m.text.slice(0, 90)}"`)),
  ].filter(Boolean).join('\n');
}

async function fetchPrayerSchedule(city = 'Jakarta') {
  const cleanCity = String(city || 'Jakarta').trim();
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  // Primary: MyQuran Indonesia API (accurate Kemenag RI times)
  try {
    const search = await fetchJson(
      `https://api.myquran.com/v2/sholat/kota/cari/${encodeURIComponent(cleanCity)}`,
      { timeoutMs: 9_000 }
    );
    const cityItem = Array.isArray(search.data?.data) ? search.data.data[0] : null;
    if (cityItem?.id) {
      const sched = await fetchJson(
        `https://api.myquran.com/v2/sholat/jadwal/${cityItem.id}/${yyyy}/${mm}/${dd}`,
        { timeoutMs: 9_000 }
      );
      const j = sched.data?.data?.jadwal;
      if (j && j.subuh) {
        return {
          city: String(sched.data?.data?.lokasi || cityItem.lokasi || cleanCity),
          date: String(j.tanggal || `${dd}/${mm}/${yyyy}`),
          times: {
            Imsak: j.imsak || '-',
            Subuh: j.subuh || '-',
            Dzuhur: j.dzuhur || '-',
            Ashar: j.ashar || '-',
            Maghrib: j.maghrib || '-',
            Isya: j.isya || '-',
          },
          source: 'Kemenag RI (MyQuran)',
        };
      }
    }
  } catch {
    // Fallback below
  }

  // Fallback: Aladhan API
  const al = await fetchJson(
    `https://api.aladhan.com/v1/timingsByCity/${dd}-${mm}-${yyyy}?city=${encodeURIComponent(cleanCity)}&country=Indonesia&method=20`,
    { timeoutMs: 10_000 }
  );
  const t = al.data?.data?.timings;
  if (!t || !t.Fajr) {
    throw new Error(`Jadwal sholat untuk kota "${cleanCity}" tidak ditemukan.`);
  }
  const cleanT = (v) => String(v || '-').split(' ')[0];
  return {
    city: cleanCity.toUpperCase(),
    date: String(al.data?.data?.date?.readable || `${dd}/${mm}/${yyyy}`),
    times: {
      Imsak: cleanT(t.Imsak),
      Subuh: cleanT(t.Fajr),
      Dzuhur: cleanT(t.Dhuhr),
      Ashar: cleanT(t.Asr),
      Maghrib: cleanT(t.Maghrib),
      Isya: cleanT(t.Isha),
    },
    source: 'Aladhan API (Kemenag)',
  };
}

async function renderPrayerScheduleCard(data) {
  const W = 740;
  const H = 500;
  const entries = Object.entries(data.times || {});
  const cards = entries
    .map(([label, time], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 44 + col * 334;
      const y = 178 + row * 86;
      return `
        <rect x="${x}" y="${y}" width="318" height="70" rx="16" fill="#0f2f2b" stroke="#2dd4bf" stroke-opacity="0.45" stroke-width="1.5"/>
        <text x="${x + 24}" y="${y + 42}" fill="#cbd5e1" font-family="${FONT_FAMILY}" font-size="22" font-weight="700">${esc(label)}</text>
        <text x="${x + 294}" y="${y + 44}" text-anchor="end" fill="#fde047" font-family="${FONT_FAMILY}" font-size="28" font-weight="900">${esc(time)}</text>
      `;
    })
    .join('\n');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="prBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#052e2b"/>
      <stop offset="55%" stop-color="#0b3b36"/>
      <stop offset="100%" stop-color="#042220"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="28" fill="url(#prBg)"/>
  <circle cx="640" cy="84" r="160" fill="#14b8a6" opacity="0.12"/>
  <circle cx="100" cy="440" r="140" fill="#facc15" opacity="0.08"/>
  <rect x="18" y="18" width="${W - 36}" height="${H - 36}" rx="22" fill="none" stroke="#5eead4" stroke-opacity="0.28" stroke-width="1.5"/>

  <!-- Crescent accent -->
  <circle cx="72" cy="78" r="24" fill="#fde047"/>
  <circle cx="82" cy="72" r="20" fill="#06312e"/>

  <text x="114" y="76" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="30" font-weight="900" letter-spacing="1">JADWAL SHOLAT</text>
  <text x="114" y="106" fill="#99f6e4" font-family="${FONT_FAMILY}" font-size="18" font-weight="700">${esc(data.city)} · ${esc(data.date)}</text>
  <line x1="44" y1="142" x2="${W - 44}" y2="142" stroke="#5eead4" stroke-opacity="0.3" stroke-width="1.5"/>

  ${cards}
  <text x="${W / 2}" y="${H - 30}" text-anchor="middle" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="13">${esc(data.source)} · Neara Bot</text>
</svg>`;
  const finalSvg = await injectAppleEmojisInSvg(svg);
  return await sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

module.exports = {
  name: 'groupassistant',
  description: 'Asisten Grup Pintar: ringkas chat (.rangkum), jadwal sholat poster (.sholat), pengumuman rutin (.jadwalgrup), filter kata kasar (.filterkata), & toggle auto-download (.autodl).',
  command: ['rangkum', 'summary', 'jadwalsholat', 'sholat', 'setsholat', 'jadwalgrup', 'listjadwal', 'deljadwal', 'filterkata', 'autodl'],
  alias: ['ringkas', 'tldr', 'prayertime', 'badword'],
  category: 'Administration',
  permission: 'public',
  commandPermissions: {
    setsholat: 'admin',
    jadwalgrup: 'admin',
    deljadwal: 'admin',
    filterkata: 'admin',
    autodl: 'admin',
  },
  usage: {
    rangkum: '`.rangkum [jumlah]` (default 60 pesan terakhir)',
    sholat: '`.sholat <kota>` (contoh: `.sholat Bandung`)',
    setsholat: '`.setsholat <kota>` atau `.setsholat off`',
    jadwalgrup: '`.jadwalgrup HH:MM|<pesan>`',
    filterkata: '`.filterkata on|off|add <kata>|del <kata>|list`',
    autodl: '`.autodl on|off`',
  },
  recordGroupMessage,
  getGroupHistory,
  checkBadWord,
  isAutoDlEnabled,
  fetchPrayerSchedule,
  renderPrayerScheduleCard,
  async execute(ctx) {
    const { command, args, text, prefix, chatId, isGroup, group, db, botSettings, aiClient } = ctx;

    // 1. .rangkum / .summary / .ringkas / .tldr
    if (command === 'rangkum' || command === 'summary' || command === 'ringkas' || command === 'tldr') {
      const limit = Math.max(5, Math.min(120, Number(args[0]) || 60));
      const msgs = getGroupHistory(chatId, limit);
      if (msgs.length < 3) {
        return section('Rangkuman Chat', [
          'Belum cukup obrolan teks terbaru untuk dirangkum (minimal 3 pesan).',
          '_Bot otomatis menyimpan 120 pesan teks terakhir di memori selama aktif._',
        ]);
      }

      const transcript = msgs.map((m) => `${m.name}: ${m.text}`).join('\n').slice(0, 6500);
      try {
        const aiMod = require('../productivity/ai');
        if (aiMod && typeof aiMod.callGemini === 'function') {
          const aiCfg = aiMod.resolveAiSettings(db);
          const summary = await aiMod.callGemini({
            prompt: `Rangkum percakapan grup WhatsApp berikut dalam Bahasa Indonesia yang santai, padat, maksimal 5 poin singkat + highlight keputusan penting (jika ada):\n\n${transcript}`,
            systemInstruction: aiCfg.systemInstruction,
            model: aiCfg.model,
            thinkingLevel: 'low',
            aiClient,
          });
          return section(`Rangkuman ${msgs.length} Pesan Terakhir`, summary);
        }
      } catch {
        // Fall through to fast offline extractive summary
      }
      return section(`Rangkuman ${msgs.length} Pesan Terakhir`, extractiveSummary(msgs));
    }

    // 2. .jadwalsholat / .sholat / .prayertime
    if (command === 'jadwalsholat' || command === 'sholat' || command === 'prayertime') {
      const city = text || group?.prayerCity || 'Jakarta';
      const data = await fetchPrayerSchedule(city);
      const card = await renderPrayerScheduleCard(data);
      const caption = section(`Jadwal Sholat · ${data.city}`, [
        data.date,
        '',
        ...kvLines(Object.entries(data.times)),
        '',
        `_Sumber: ${data.source}_`,
      ]);
      return {
        text: caption,
        media: {
          type: 'image',
          buffer: card,
          mimeType: 'image/png',
          fileName: `jadwal-sholat-${city.toLowerCase().replace(/[^a-z0-9]/g, '-')}.png`,
          caption,
        },
      };
    }

    // 3. .setsholat <kota|off>
    if (command === 'setsholat') {
      if (!isGroup) return 'Perintah ini khusus digunakan di dalam grup.';
      const val = String(text || '').trim();
      if (!val) return `Gunakan: \`${prefix}setsholat <kota>\` atau \`${prefix}setsholat off\``;
      if (val.toLowerCase() === 'off' || val.toLowerCase() === 'mati') {
        updateGroupRecord(db, chatId, group?.name, { prayerAutoEnabled: false });
        return 'Pengingat otomatis jadwal sholat untuk grup ini dinonaktifkan.';
      }
      const check = await fetchPrayerSchedule(val);
      updateGroupRecord(db, chatId, group?.name, { prayerCity: check.city, prayerAutoEnabled: true });
      return section('Pengingat Sholat Aktif', [
        `Kota: *${check.city}*`,
        `Jadwal hari ini: Subuh ${check.times.Subuh} · Dzuhur ${check.times.Dzuhur} · Ashar ${check.times.Ashar} · Maghrib ${check.times.Maghrib} · Isya ${check.times.Isya}`,
        '',
        '_Bot akan otomatis mengirim pengingat saat masuk waktu sholat._',
      ]);
    }

    // 4. .jadwalgrup HH:MM|<pesan>
    if (command === 'jadwalgrup') {
      const [rawTime, rawMsg] = String(text || '').split('|').map((s) => s.trim());
      if (!/^\d{1,2}:\d{2}$/.test(rawTime || '') || !rawMsg) {
        return section('Jadwal Pengumuman Grup', [
          `Gunakan: \`${prefix}jadwalgrup HH:MM|<pesan>\``,
          `Contoh: \`${prefix}jadwalgrup 08:00|Selamat pagi! Jangan lupa absen.\``,
          `Kelola: \`${prefix}listjadwal\` · \`${prefix}deljadwal <id>\``,
        ]);
      }
      const [hh, mm] = rawTime.split(':').map(Number);
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
        return 'Format jam tidak valid. Gunakan HH:MM (contoh 07:30 atau 21:00).';
      }
      const timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      const schedules = Array.isArray(db.read('schedules')) ? db.read('schedules') : [];
      const entry = {
        id: generateId('SCH', schedules.map((s) => s.id)),
        chatId,
        time: timeStr,
        message: rawMsg.slice(0, 500),
        lastRunDate: '',
        createdAt: new Date().toISOString(),
      };
      schedules.push(entry);
      db.write('schedules', schedules);
      return section('Jadwal Otomatis Tersimpan', [
        `ID: \`${entry.id}\``,
        `Jam Harian: *${entry.time}*`,
        `Pesan: ${entry.message}`,
      ]);
    }

    // 5. .listjadwal
    if (command === 'listjadwal') {
      const schedules = (Array.isArray(db.read('schedules')) ? db.read('schedules') : [])
        .filter((s) => s.chatId === chatId);
      if (schedules.length === 0) {
        return `Belum ada jadwal otomatis di chat ini. Buat dengan \`${prefix}jadwalgrup 08:00|Pesan\`.`;
      }
      return section(`Jadwal Otomatis (${schedules.length})`, schedules.map((s, i) => `${i + 1}. \`${s.id}\` · *${s.time}* — ${s.message}`));
    }

    // 6. .deljadwal <id>
    if (command === 'deljadwal') {
      const id = String(args[0] || '').trim().toUpperCase();
      if (!id) return `Gunakan: \`${prefix}deljadwal <id>\``;
      const schedules = Array.isArray(db.read('schedules')) ? db.read('schedules') : [];
      const next = schedules.filter((s) => !(s.id.toUpperCase() === id && s.chatId === chatId));
      if (next.length === schedules.length) return `Jadwal \`${id}\` tidak ditemukan di chat ini.`;
      db.write('schedules', next);
      return `Jadwal \`${id}\` berhasil dihapus.`;
    }

    // 7. .filterkata on|off|add|del|list
    if (command === 'filterkata' || command === 'badword') {
      if (!isGroup) return 'Perintah ini khusus digunakan di dalam grup.';
      const sub = String(args[0] || '').toLowerCase();
      const currentWords = Array.isArray(group?.badWords) && group.badWords.length > 0
        ? [...group.badWords]
        : [...DEFAULT_BAD_WORDS];

      if (sub === 'on' || sub === 'aktif') {
        updateGroupRecord(db, chatId, group?.name, { badwordFilter: true, badWords: currentWords });
        return `Filter kata kasar *diaktifkan* (${currentWords.length} kata terpantau).`;
      }
      if (sub === 'off' || sub === 'mati') {
        updateGroupRecord(db, chatId, group?.name, { badwordFilter: false });
        return 'Filter kata kasar *dinonaktifkan*.';
      }
      if (sub === 'add' || sub === 'tambah') {
        const w = args.slice(1).join(' ').trim().toLowerCase();
        if (!w) return `Gunakan: \`${prefix}filterkata add <kata>\``;
        if (!currentWords.includes(w)) currentWords.push(w);
        updateGroupRecord(db, chatId, group?.name, { badwordFilter: true, badWords: currentWords });
        return `Kata *"${w}"* ditambahkan ke daftar filter (${currentWords.length} kata).`;
      }
      if (sub === 'del' || sub === 'hapus') {
        const w = args.slice(1).join(' ').trim().toLowerCase();
        const next = currentWords.filter((x) => x !== w);
        updateGroupRecord(db, chatId, group?.name, { badWords: next });
        return `Kata *"${w}"* dihapus dari daftar filter.`;
      }
      return section('Filter Kata Kasar', [
        `Status: *${group?.badwordFilter ? 'AKTIF' : 'NONAKTIF'}*`,
        `Daftar (${currentWords.length}): ${currentWords.join(', ')}`,
        '',
        `Atur: \`${prefix}filterkata on|off|add <kata>|del <kata>\``,
      ]);
    }

    // 8. .autodl on|off
    if (command === 'autodl') {
      const sub = String(args[0] || '').toLowerCase();
      const current = isAutoDlEnabled(group, botSettings);
      if (sub === 'on' || sub === 'aktif') {
        if (isGroup) updateGroupRecord(db, chatId, group?.name, { autoDl: true });
        else db.updateSettings({ autoDl: true });
        return 'Auto-download link (TikTok/YouTube/IG/Pinterest/X) *diaktifkan*.';
      }
      if (sub === 'off' || sub === 'mati') {
        if (isGroup) updateGroupRecord(db, chatId, group?.name, { autoDl: false });
        else db.updateSettings({ autoDl: false });
        return 'Auto-download link *dinonaktifkan*.';
      }
      return `Status auto-download link: *${current ? 'AKTIF' : 'NONAKTIF'}*. Ubah dengan \`${prefix}autodl on\` atau \`${prefix}autodl off\`.`;
    }

    return null;
  },
};
