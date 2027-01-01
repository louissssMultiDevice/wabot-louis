'use strict';

/**
 * plugins/system/rank.js — Aesthetic Rank Card (.rank), Daily Streak (.streak), Badges & Daily Quest (.quest)
 * Renders a crisp dark-neon PNG Rank Card via sharp SVG->PNG using the user's real avatar & DB stats.
 */

const sharp = require('sharp');
const { formatRupiah, section, kvLines } = require('../../lib/formatter');
const { fetchUserAvatarUrl } = require('../../lib/canvas');
const { normalizePhone, toJid } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const XP_PER_LEVEL = 200;
const CHAT_XP_COOLDOWN_MS = 30 * 1000;
const chatXpCooldowns = new Map();

const DAILY_QUESTS = [
  { key: 'chat', label: 'Kirim 10 pesan obrolan', field: 'dailyMsgs', target: 10, coins: 350, xp: 40 },
  { key: 'cmd', label: 'Gunakan 5 perintah bot', field: 'dailyCmds', target: 5, coins: 400, xp: 50 },
  { key: 'daily', label: 'Klaim hadiah .daily hari ini', field: 'dailyClaimedToday', target: 1, coins: 500, xp: 60 },
];

const ROLE_ACCENTS = {
  mainowner: { primary: '#c084fc', secondary: '#ec4899', label: 'MAIN OWNER' },
  owner: { primary: '#a855f7', secondary: '#6366f1', label: 'OWNER' },
  admin: { primary: '#f59e0b', secondary: '#fde047', label: 'ADMIN' },
  premium: { primary: '#38bdf8', secondary: '#3b82f6', label: 'PREMIUM' },
  user: { primary: '#2dd4bf', secondary: '#38bdf8', label: 'MEMBER' },
};

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortName(name, max = 20) {
  const s = String(name || 'User').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function getInitials(name) {
  const parts = String(name || 'U').replace(/[^a-zA-Z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'U').slice(0, 2).toUpperCase();
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function yesterdayKey() {
  const d = new Date(Date.now() - 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ensureDailyQuestState(user) {
  const today = todayKey();
  const base = user.questState && user.questState.date === today
    ? { ...user.questState }
    : { date: today, dailyMsgs: 0, dailyCmds: 0, claimed: [] };
  const lastDailyStr = user.lastDaily ? new Date(user.lastDaily).toISOString().slice(0, 10) : '';
  const todayIso = new Date().toISOString().slice(0, 10);
  base.dailyClaimedToday = lastDailyStr === todayIso ? 1 : 0;
  return base;
}

/**
 * Lightweight hook called by Neara.js on incoming messages & commands.
 */
function grantActivityXp(db, senderNumber, senderName, isCommand = false) {
  if (!db || !senderNumber) return null;
  try {
    const now = Date.now();
    const user = db.ensureUser(senderNumber, senderName);
    const today = todayKey();
    const yest = yesterdayKey();

    const qs = ensureDailyQuestState(user);
    if (isCommand) qs.dailyCmds = (qs.dailyCmds || 0) + 1;
    else qs.dailyMsgs = (qs.dailyMsgs || 0) + 1;

    let streakDays = Number(user.streakDays || 0);
    let lastStreakDate = user.lastStreakDate || '';
    if (lastStreakDate !== today) {
      streakDays = lastStreakDate === yest ? streakDays + 1 : 1;
      lastStreakDate = today;
    }

    const patch = {
      questState: qs,
      streakDays,
      lastStreakDate,
      lastSeen: new Date(now).toISOString(),
    };

    if (!isCommand) {
      const lastGain = chatXpCooldowns.get(senderNumber) || 0;
      if (now - lastGain >= CHAT_XP_COOLDOWN_MS) {
        chatXpCooldowns.set(senderNumber, now);
        const bonusXp = streakDays >= 7 ? 5 : 3;
        const nextXp = (user.xp || 0) + bonusXp;
        patch.xp = nextXp;
        patch.level = Math.max(user.level || 1, Math.floor(nextXp / XP_PER_LEVEL) + 1);
      }
    }

    return db.updateUser(senderNumber, patch);
  } catch {
    return null;
  }
}

function computeBadges(user, roleKey = 'user') {
  const badges = [];
  if (roleKey === 'mainowner' || roleKey === 'owner') badges.push('OWNER');
  else if (roleKey === 'admin') badges.push('ADMIN');
  else if (roleKey === 'premium') badges.push('PREMIUM');
  if ((user.streakDays || 0) >= 7) badges.push('STREAK 7H+');
  else if ((user.streakDays || 0) >= 3) badges.push('AKTIF 3H+');
  if ((user.gameWins || 0) >= 5) badges.push('JUARA GAME');
  if ((user.balance || 0) >= 25000) badges.push('SULTAN');
  if ((user.commandCount || 0) >= 50) badges.push('MASTER CMD');
  if (badges.length === 0) badges.push('PENDATANG');
  return badges.slice(0, 4);
}

async function urlToDataUri(url, size = 148) {
  if (!url) return null;
  try {
    let rawBuf = null;
    if (String(url).startsWith('data:image/')) {
      const b64 = String(url).split(',')[1];
      if (b64) rawBuf = Buffer.from(b64, 'base64');
    } else if (/^https?:\/\//i.test(String(url))) {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) rawBuf = Buffer.from(await res.arrayBuffer());
    }
    if (!rawBuf || rawBuf.length < 100) return null;
    const png = await sharp(rawBuf).resize(size, size, { fit: 'cover' }).png().toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  }
}

async function renderRankCard({ user, rankPosition, totalUsers, roleKey = 'user', avatarUrl = null }) {
  const W = 820;
  const H = 340;
  const accent = ROLE_ACCENTS[roleKey] || ROLE_ACCENTS.user;
  const level = Math.max(1, Number(user.level || 1));
  const xp = Math.max(0, Number(user.xp || 0));
  const currentLevelBase = (level - 1) * XP_PER_LEVEL;
  const xpInLevel = Math.max(0, Math.min(XP_PER_LEVEL, xp - currentLevelBase));
  const progressRatio = Math.max(0.03, Math.min(1, xpInLevel / XP_PER_LEVEL));
  const barW = 500;
  const fillW = Math.round(barW * progressRatio);
  const badges = computeBadges(user, roleKey);
  const avatarDataUri = await urlToDataUri(avatarUrl, 160);

  const badgeSvg = badges
    .map((b, idx) => {
      const x = 266 + idx * 124;
      return `
        <rect x="${x}" y="138" width="114" height="28" rx="14" fill="${accent.primary}" fill-opacity="0.18" stroke="${accent.primary}" stroke-opacity="0.6" stroke-width="1.2"/>
        <text x="${x + 57}" y="157" text-anchor="middle" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="11.5" font-weight="800">${esc(b)}</text>
      `;
    })
    .join('\n');

  const avatarSvg = avatarDataUri
    ? `<defs><clipPath id="rkAv"><circle cx="132" cy="170" r="76"/></clipPath></defs>
       <circle cx="132" cy="170" r="88" fill="${accent.primary}" opacity="0.18"/>
       <circle cx="132" cy="170" r="81" fill="none" stroke="url(#rkRing)" stroke-width="5"/>
       <image href="${avatarDataUri}" x="56" y="94" width="152" height="152" clip-path="url(#rkAv)"/>`
    : `<circle cx="132" cy="170" r="88" fill="${accent.primary}" opacity="0.18"/>
       <circle cx="132" cy="170" r="81" fill="#1e293b" stroke="url(#rkRing)" stroke-width="5"/>
       <text x="132" y="186" text-anchor="middle" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="48" font-weight="900">${esc(getInitials(user.name))}</text>`;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="rkBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090d16"/>
      <stop offset="55%" stop-color="#111827"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
    <linearGradient id="rkRing" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${accent.primary}"/>
      <stop offset="100%" stop-color="${accent.secondary}"/>
    </linearGradient>
    <linearGradient id="rkBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${accent.primary}"/>
      <stop offset="100%" stop-color="${accent.secondary}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="28" fill="url(#rkBg)"/>
  <circle cx="720" cy="40" r="190" fill="${accent.primary}" opacity="0.12"/>
  <circle cx="120" cy="310" r="170" fill="${accent.secondary}" opacity="0.1"/>
  <rect x="14" y="14" width="${W - 28}" height="${H - 28}" rx="20" fill="none" stroke="${accent.primary}" stroke-opacity="0.32" stroke-width="1.5"/>

  ${avatarSvg}

  <!-- Top Right Rank & Level -->
  <text x="266" y="64" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" letter-spacing="1.6">NEARA RANK CARD · ${esc(accent.label)}</text>
  <text x="${W - 44}" y="66" text-anchor="end" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="18" font-weight="800">RANK #${rankPosition}<tspan fill="#64748b" font-size="13"> / ${totalUsers}</tspan></text>

  <!-- Name -->
  <text x="266" y="114" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="38" font-weight="900">${esc(shortName(user.name, 18))}</text>

  <!-- Badges -->
  ${badgeSvg}

  <!-- XP Progress Bar -->
  <text x="266" y="206" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="17" font-weight="800">LEVEL ${level}</text>
  <text x="766" y="206" text-anchor="end" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="14" font-weight="700">${xpInLevel} / ${XP_PER_LEVEL} XP (Total: ${xp})</text>
  <rect x="266" y="218" width="${barW}" height="18" rx="9" fill="#1f2937" stroke="#334155" stroke-width="1"/>
  <rect x="266" y="218" width="${fillW}" height="18" rx="9" fill="url(#rkBar)"/>

  <!-- Bottom Stats Row -->
  <rect x="266" y="256" width="118" height="52" rx="12" fill="#000000" fill-opacity="0.32" stroke="#334155"/>
  <text x="280" y="276" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11" font-weight="700">STREAK</text>
  <text x="280" y="297" fill="#fbbf24" font-family="${FONT_FAMILY}" font-size="17" font-weight="900">${user.streakDays || 1} Hari</text>

  <rect x="394" y="256" width="142" height="52" rx="12" fill="#000000" fill-opacity="0.32" stroke="#334155"/>
  <text x="408" y="276" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11" font-weight="700">SALDO GAME</text>
  <text x="408" y="297" fill="#34d399" font-family="${FONT_FAMILY}" font-size="16" font-weight="900">${esc(shortName(formatRupiah(user.balance || 0), 14))}</text>

  <rect x="546" y="256" width="106" height="52" rx="12" fill="#000000" fill-opacity="0.32" stroke="#334155"/>
  <text x="560" y="276" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11" font-weight="700">MENANG</text>
  <text x="560" y="297" fill="#38bdf8" font-family="${FONT_FAMILY}" font-size="17" font-weight="900">${user.gameWins || 0}x</text>

  <rect x="662" y="256" width="104" height="52" rx="12" fill="#000000" fill-opacity="0.32" stroke="#334155"/>
  <text x="676" y="276" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11" font-weight="700">PERINTAH</text>
  <text x="676" y="297" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="17" font-weight="900">${user.commandCount || 0}x</text>
</svg>`;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  return await sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

module.exports = {
  name: 'rank',
  description: 'Kartu Rank & Level Canvas (.rank), Daily Streak (.streak), badge, dan Misi Harian (.quest).',
  command: ['rank', 'card', 'level', 'quest', 'misi', 'streak'],
  alias: ['rankcard', 'xp'],
  category: 'System',
  permission: 'public',
  usage: {
    rank: '`.rank` (tampilkan kartu rank, level, XP, streak & badge)',
    quest: '`.quest` atau `.quest klaim` (selesaikan misi harian untuk koin & XP)',
    streak: '`.streak` (cek rentetan hari aktif)',
  },
  grantActivityXp,
  computeBadges,
  renderRankCard,
  async execute(ctx) {
    const { command, args, prefix, db, senderNumber, user, role, sock } = ctx;

    // 1. .streak
    if (command === 'streak') {
      const s = Number(user.streakDays || 1);
      return section('Daily Streak Kamu', [
        `Streak Aktif: *${s} hari berturut-turut*`,
        `Bonus XP Chat: *${s >= 7 ? '+5 XP / pesan' : '+3 XP / pesan'}*`,
        `Badge Aktif: *${computeBadges(user, role.key).join(', ')}*`,
        '',
        '_Terus aktif setiap hari untuk menjaga streak & membuka badge STREAK 7H+!_',
      ]);
    }

    // 2. .quest / .misi
    if (command === 'quest' || command === 'misi') {
      const qs = ensureDailyQuestState(user);
      const sub = String(args[0] || '').toLowerCase();
      if (sub === 'klaim' || sub === 'claim') {
        const claimed = Array.isArray(qs.claimed) ? [...qs.claimed] : [];
        let totalCoins = 0;
        let totalXp = 0;
        const newlyDone = [];

        for (const q of DAILY_QUESTS) {
          const val = Number(qs[q.field] || 0);
          if (val >= q.target && !claimed.includes(q.key)) {
            claimed.push(q.key);
            totalCoins += q.coins;
            totalXp += q.xp;
            newlyDone.push(q.label);
          }
        }
        if (newlyDone.length === 0) {
          return `Belum ada hadiah misi baru yang bisa diklaim. Cek progres dengan \`${prefix}quest\`.`;
        }
        qs.claimed = claimed;
        const nextXp = (user.xp || 0) + totalXp;
        db.updateUser(senderNumber, {
          questState: qs,
          balance: (user.balance || 0) + totalCoins,
          xp: nextXp,
          level: Math.max(user.level || 1, Math.floor(nextXp / XP_PER_LEVEL) + 1),
        });
        return section('Hadiah Misi Diklaim!', [
          ...newlyDone.map((l) => `✅ ${l}`),
          '',
          `Bonus Saldo: *+${formatRupiah(totalCoins)}*`,
          `Bonus XP: *+${totalXp} XP*`,
        ]);
      }

      const claimed = Array.isArray(qs.claimed) ? qs.claimed : [];
      const lines = DAILY_QUESTS.map((q) => {
        const val = Math.min(q.target, Number(qs[q.field] || 0));
        const done = claimed.includes(q.key);
        const ready = val >= q.target && !done;
        const icon = done ? '☑️' : ready ? '🎁' : '⬜';
        return `${icon} *${q.label}*\n   Progres: ${val}/${q.target} · Hadiah: +${formatRupiah(q.coins)} & +${q.xp} XP`;
      });
      return section(`Misi Harian (${qs.date})`, [
        ...lines,
        '',
        `Ketik \`${prefix}quest klaim\` untuk mengambil hadiah yang sudah selesai!`,
      ]);
    }

    // 3. .rank / .card / .level / .rankcard / .xp
    const allUsers = Array.isArray(db.read('users')) ? db.read('users') : [];
    const sorted = [...allUsers].sort((a, b) => (Number(b.xp || 0) - Number(a.xp || 0)));
    const myNorm = normalizePhone(senderNumber);
    const rankIdx = sorted.findIndex((u) => normalizePhone(u.number) === myNorm);
    const rankPosition = rankIdx >= 0 ? rankIdx + 1 : 1;
    const totalUsers = Math.max(1, sorted.length);
    const avatarUrl = await fetchUserAvatarUrl(sock, toJid(senderNumber), senderNumber).catch(() => null);

    const cardBuf = await renderRankCard({
      user,
      rankPosition,
      totalUsers,
      roleKey: role.key,
      avatarUrl,
    });

    const caption = section('Rank Card Neara Bot', kvLines([
      ['Nama', `*${user.name}*`],
      ['Peringkat', `*#${rankPosition}* dari ${totalUsers} user`],
      ['Level', `*${user.level || 1}* (${user.xp || 0} XP)`],
      ['Streak', `*${user.streakDays || 1} hari*`],
      ['Badge', computeBadges(user, role.key).join(' · ')],
      ['Saldo Game', formatRupiah(user.balance || 0)],
    ]));

    return {
      text: caption,
      media: {
        type: 'image',
        buffer: cardBuf,
        mimeType: 'image/png',
        fileName: `neara-rank-${senderNumber}.png`,
        caption,
      },
    };
  },
};
