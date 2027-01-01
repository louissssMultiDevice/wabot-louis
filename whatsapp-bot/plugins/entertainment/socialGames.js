'use strict';

/**
 * plugins/entertainment/socialGames.js — Werewolf (.ww) & Sambung Kata (.skata)
 * - Werewolf: Secret role card PNG sent via private DM, village board PNG in group,
 *   no-prefix night actions (serang/cek/jaga) & day voting restricted to alive registered players.
 * - Sambung Kata: Word-chain board PNG, bot AI opponent option, no-prefix turn-based play,
 *   rewards coins/XP/gameWins to db.
 */

const sharp = require('sharp');
const { section, formatRupiah } = require('../../lib/formatter');
const { pickRandom } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const BOT_NAMES = ['Raka (Bot)', 'Dina (Bot)', 'Bagas (Bot)', 'Sinta (Bot)', 'Fajar (Bot)'];

const rooms = new Map(); // keyed by group/chatId
const dmPlayerRoom = new Map(); // keyed by normalized userId -> group chatId for active Werewolf DM actions

const ROLE_INFO = {
  werewolf: {
    label: 'WEREWOLF',
    badge: 'MALAM · PEMBURU',
    bg1: '#450a0a',
    bg2: '#1c1917',
    accent: '#ef4444',
    desc: 'Setiap malam pilih 1 warga untuk dimangsa. Menang jika jumlah Werewolf ≥ Warga.',
    cmd: 'serang <no>',
    icon: '🐺',
  },
  seer: {
    label: 'PENERAWANG',
    badge: 'MALAM · DETEKTIF',
    bg1: '#1e1b4b',
    bg2: '#0f172a',
    accent: '#818cf8',
    desc: 'Setiap malam cek 1 pemain untuk tahu apakah dia Werewolf atau bukan.',
    cmd: 'cek <no>',
    icon: '🔮',
  },
  doctor: {
    label: 'DOKTER',
    badge: 'MALAM · PENYELAMAT',
    bg1: '#064e3b',
    bg2: '#0f172a',
    accent: '#34d399',
    desc: 'Setiap malam jaga 1 pemain agar selamat dari serangan Werewolf.',
    cmd: 'jaga <no>',
    icon: '🩺',
  },
  villager: {
    label: 'WARGA',
    badge: 'SIANG · PENGADILAN',
    bg1: '#1e3a5f',
    bg2: '#0f172a',
    accent: '#38bdf8',
    desc: 'Diskusi & vote pemain yang mencurigakan di siang hari untuk mengeliminasi Werewolf.',
    cmd: 'vote <no>',
    icon: '🛡️',
  },
};

const SKATA_WORDS = [
  'apel', 'emas', 'sapi', 'ikan', 'nasi', 'iklan', 'nanas', 'sate', 'esok', 'kopi',
  'indah', 'hujan', 'nyamuk', 'kucing', 'gajah', 'harimau', 'ular', 'rumah', 'harapan',
  'naga', 'awan', 'negara', 'air', 'roti', 'ibu', 'udara', 'angin', 'nada', 'alam',
  'malam', 'mata', 'taman', 'nanas', 'senja', 'ayam', 'makan', 'novel', 'lampu', 'uang',
  'gunung', 'garam', 'merah', 'hutan', 'bintang', 'gelas', 'sepatu', 'tangan', 'bunga',
  'pelangi', 'cinta', 'lagu', 'kertas', 'kursi', 'meja', 'buku', 'awan', 'bulan', 'surya',
  'dunia', 'pantai', 'laut', 'pulau', 'kapal', 'kereta', 'mobil', 'sepeda', 'jalan',
  'kantor', 'sekolah', 'pasar', 'warung', 'danau', 'sungai', 'batu', 'pasir', 'kayu',
  'daun', 'pohon', 'buah', 'sayur', 'susu', 'roti', 'gula', 'teh', 'jeruk', 'mangga',
  'pisang', 'durian', 'kelapa', 'melon', 'semangka', 'anggrek', 'mawar', 'melati', 'langit',
  'mimpi', 'cerita', 'waktu', 'rasa', 'suara', 'warna', 'karya', 'musik', 'irama', 'tari',
  'teman', 'sahabat', 'keluarga', 'cahaya', 'bayangan', 'langkah', 'perahu', 'angin',
  'ombak', 'karang', 'bambu', 'rotan', 'tanah', 'hujan', 'petir', 'kabut', 'embun',
  'esensi', 'energi', 'edisi', 'ekor', 'enam', 'empat', 'tujuh', 'delapan', 'sepuluh',
  'rindu', 'damai', 'senyum', 'tawa', 'canda', 'lomba', 'juara', 'piala', 'bintang',
  'kunci', 'pintu', 'jendela', 'atap', 'lantai', 'dinding', 'pagar', 'kebun', 'sawah',
  'ladang', 'bukit', 'lembah', 'goa', 'tebing', 'kawah', 'salju', 'gurun', 'oasis',
  'kamera', 'foto', 'video', 'layar', 'pesan', 'surat', 'kabar', 'berita', 'radio',
  'gitar', 'piano', 'drum', 'biola', 'suling', 'angklung', 'gamelan', 'batik', 'wayang',
  'cermin', 'jam', 'gelang', 'cincin', 'topi', 'jaket', 'baju', 'celana', 'kaos', 'tas',
];

const UNIQUE_SKATA_WORDS = Array.from(new Set(SKATA_WORDS.map((w) => w.toLowerCase())));

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortName(name, max = 14) {
  const s = String(name || 'Player').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function normalizeUserId(id) {
  return String(id || '').split('@')[0].split(':')[0].trim();
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function findHumanPlayer(room, senderNumber) {
  if (!room || !Array.isArray(room.players)) return null;
  const target = normalizeUserId(senderNumber);
  return room.players.find((p) => !p.isBot && normalizeUserId(p.id) === target) || null;
}

function awardPlayer(db, player, coins, xp = 35, countWin = true) {
  if (!db || !player || player.isBot) return;
  try {
    const u = db.ensureUser(player.id, player.name);
    const nextXp = (u.xp || 0) + xp;
    const nextLevel = Math.max(u.level || 1, Math.floor(nextXp / 200) + 1);
    db.updateUser(player.id, {
      balance: (u.balance || 0) + coins,
      xp: nextXp,
      level: nextLevel,
      gameWins: (u.gameWins || 0) + (countWin ? 1 : 0),
    });
  } catch {
    // non-fatal
  }
}

async function sendDm(sock, userId, payload, trackSentMessageId) {
  if (!sock || typeof sock.sendMessage !== 'function' || !userId || String(userId).startsWith('BOT-')) return false;
  try {
    const clean = normalizeUserId(userId);
    const jid = String(userId).includes('@') ? String(userId) : `${clean}@s.whatsapp.net`;
    const msg = typeof payload === 'string' ? { text: payload } : payload;
    const sent = await sock.sendMessage(jid, msg);
    if (typeof trackSentMessageId === 'function' && sent?.key?.id) {
      trackSentMessageId(sent.key.id);
    }
    return true;
  } catch {
    return false;
  }
}

function clearWerewolfDmLinks(room) {
  if (!room) return;
  for (const p of room.players || []) {
    if (!p.isBot) {
      const uid = normalizeUserId(p.id);
      if (dmPlayerRoom.get(uid) === room.chatId) {
        dmPlayerRoom.delete(uid);
      }
    }
  }
}

async function svgToPng(svg) {
  const finalSvg = await injectAppleEmojisInSvg(svg);
  return await sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

function wrapLines(text, maxChars) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/* ==================== WEREWOLF CANVAS RENDERERS ==================== */

async function renderWerewolfRoleCard(player, room) {
  const info = ROLE_INFO[player.role] || ROLE_INFO.villager;
  const W = 640;
  const H = 400;
  const descLines = wrapLines(info.desc, 42).slice(0, 3);
  const aliveList = room.players
    .map((p, i) => `${i + 1}. ${shortName(p.name, 10)}${p.alive ? '' : ' (X)'}`)
    .slice(0, 6)
    .join('  ·  ');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="wwRoleBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${info.bg1}"/>
      <stop offset="100%" stop-color="${info.bg2}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="28" fill="url(#wwRoleBg)"/>
  <rect x="18" y="18" width="${W - 36}" height="${H - 36}" rx="20" fill="none" stroke="${info.accent}" stroke-width="2.5" stroke-opacity="0.7"/>
  <circle cx="520" cy="110" r="140" fill="${info.accent}" opacity="0.12"/>
  <text x="48" y="72" fill="${info.accent}" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" letter-spacing="2">KARTU RAHASIA · ${esc(info.badge)}</text>
  <text x="48" y="148" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="52" font-weight="900">${esc(info.label)}</text>
  <text x="48" y="186" fill="#cbd5e1" font-family="${FONT_FAMILY}" font-size="18" font-weight="600">Pemain: ${esc(shortName(player.name, 22))}</text>
  ${descLines
    .map(
      (l, idx) =>
        `<text x="48" y="${234 + idx * 26}" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="17" font-weight="500">${esc(l)}</text>`
    )
    .join('\n')}
  <rect x="48" y="312" width="${W - 96}" height="48" rx="12" fill="#000000" fill-opacity="0.35" stroke="${info.accent}" stroke-opacity="0.5"/>
  <text x="${W / 2}" y="342" text-anchor="middle" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="15" font-weight="700">Aksi tanpa prefix: ${esc(info.cmd)}</text>
  <text x="${W / 2}" y="376" text-anchor="middle" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="11">${esc(shortName(aliveList, 78))}</text>
</svg>`;
  return await svgToPng(svg);
}

async function renderWerewolfBoard(room) {
  const W = 760;
  const rows = Math.ceil(room.players.length / 2);
  const H = 220 + rows * 92;
  const isNight = room.phase === 'night';
  const accent = isNight ? '#818cf8' : '#f59e0b';
  const bg1 = isNight ? '#0f172a' : '#1c2436';
  const bg2 = isNight ? '#1e1b4b' : '#451a03';

  const cards = room.players
    .map((p, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 36 + col * 352;
      const y = 148 + row * 92;
      const cardFill = p.alive ? '#1e293b' : '#18181b';
      const stroke = p.alive ? accent : '#52525b';
      const status = p.alive ? 'HIDUP' : `ELIMINASI (${(ROLE_INFO[p.role]?.label || p.role).toUpperCase()})`;
      const statusColor = p.alive ? '#34d399' : '#f87171';
      return `
        <rect x="${x}" y="${y}" width="336" height="76" rx="14" fill="${cardFill}" stroke="${stroke}" stroke-opacity="${p.alive ? '0.6' : '0.35'}" stroke-width="2"/>
        <circle cx="${x + 36}" cy="${y + 38}" r="22" fill="${p.alive ? accent : '#3f3f46'}" opacity="${p.alive ? '0.9' : '0.6'}"/>
        <text x="${x + 36}" y="${y + 45}" text-anchor="middle" fill="#0f172a" font-family="${FONT_FAMILY}" font-size="20" font-weight="900">${idx + 1}</text>
        <text x="${x + 74}" y="${y + 34}" fill="${p.alive ? '#f8fafc' : '#a1a1aa'}" font-family="${FONT_FAMILY}" font-size="20" font-weight="800">${esc(shortName(p.name, 16))}</text>
        <text x="${x + 74}" y="${y + 57}" fill="${statusColor}" font-family="${FONT_FAMILY}" font-size="13" font-weight="700">${esc(status)}</text>
      `;
    })
    .join('\n');

  const phaseLabel = room.phase === 'ended' ? 'PERMAINAN SELESAI' : isNight ? `MALAM KE-${room.round}` : `SIANG KE-${room.round}`;
  const eventLine = shortName(room.lastEvent || (isNight ? 'Cek PM untuk kartu & aksi rahasia!' : 'Saatnya diskusi & vote: ketik vote <no>'), 64);

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="wwBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#wwBg)"/>
  <text x="36" y="54" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="32" font-weight="900" letter-spacing="1">WEREWOLF DESA</text>
  <rect x="${W - 220}" y="28" width="184" height="34" rx="17" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="1.5"/>
  <text x="${W - 128}" y="50" text-anchor="middle" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="13" font-weight="800">${esc(phaseLabel)}</text>
  <rect x="36" y="76" width="${W - 72}" height="46" rx="12" fill="#000000" fill-opacity="0.32" stroke="${accent}" stroke-opacity="0.4"/>
  <text x="54" y="105" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="16" font-weight="600">${esc(eventLine)}</text>
  ${cards}
  <text x="${W / 2}" y="${H - 22}" text-anchor="middle" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="13">Neara Bot · ${room.phase === 'night' ? 'Aksi malam via PM tanpa prefix' : 'Voting grup: ketik vote <no> atau skip'}</text>
</svg>`;
  return await svgToPng(svg);
}

/* ==================== SAMBUNG KATA CANVAS RENDERER ==================== */

async function renderSambungKataBoard(room) {
  const W = 760;
  const H = 460;
  const turnP = room.players[room.turnIdx];
  const recent = (room.history || []).slice(-6);
  const pills = recent
    .map((item, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = 44 + col * 228;
      const y = 248 + row * 68;
      const isLast = idx === recent.length - 1;
      return `
        <rect x="${x}" y="${y}" width="212" height="52" rx="12" fill="${isLast ? '#0f766e' : '#1e293b'}" stroke="${isLast ? '#5eead4' : '#334155'}" stroke-width="2"/>
        <text x="${x + 14}" y="${y + 24}" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="18" font-weight="800">${esc(item.word.toUpperCase())}</text>
        <text x="${x + 14}" y="${y + 42}" fill="#cbd5e1" font-family="${FONT_FAMILY}" font-size="12">${esc(shortName(item.by, 18))}</text>
      `;
    })
    .join('\n');

  const target = (room.requiredPrefix || '').toUpperCase();
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="skBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#064e3b"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#skBg)"/>
  <text x="44" y="54" fill="#f8fafc" font-family="${FONT_FAMILY}" font-size="30" font-weight="900">SAMBUNG KATA</text>
  <rect x="${W - 210}" y="28" width="166" height="32" rx="16" fill="#10b981" fill-opacity="0.22" stroke="#34d399"/>
  <text x="${W - 127}" y="49" text-anchor="middle" fill="#a7f3d0" font-family="${FONT_FAMILY}" font-size="13" font-weight="800">${room.history.length} KATA TERKUMPUL</text>

  <rect x="44" y="78" width="${W - 88}" height="122" rx="20" fill="#000000" fill-opacity="0.35" stroke="#34d399" stroke-opacity="0.5" stroke-width="2"/>
  <text x="${W / 2}" y="114" text-anchor="middle" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" letter-spacing="1.5">LANJUTKAN KATA BERAWALAN</text>
  <text x="${W / 2}" y="172" text-anchor="middle" fill="#fde047" font-family="${FONT_FAMILY}" font-size="60" font-weight="900" letter-spacing="4">${esc(target || '?')}</text>

  <text x="44" y="232" fill="#e2e8f0" font-family="${FONT_FAMILY}" font-size="15" font-weight="700">Giliran: ${esc(turnP ? shortName(turnP.name, 22) : '-')} · Ketik langsung 1 kata tanpa prefix</text>
  ${pills}
  <text x="${W / 2}" y="${H - 24}" text-anchor="middle" fill="#94a3b8" font-family="${FONT_FAMILY}" font-size="13">Ketik kata berawalan "${esc(target)}" atau "nyerah" untuk menyerah</text>
</svg>`;
  return await svgToPng(svg);
}

/* ==================== WEREWOLF ENGINE ==================== */

function assignWerewolfRoles(players) {
  const n = players.length;
  const roles = ['werewolf', 'seer', 'doctor'];
  if (n >= 6) roles.push('werewolf');
  while (roles.length < n) roles.push('villager');
  const shuffled = shuffle(roles);
  players.forEach((p, idx) => {
    p.role = shuffled[idx];
    p.alive = true;
  });
}

function checkWerewolfWinner(room) {
  const aliveWolves = room.players.filter((p) => p.alive && p.role === 'werewolf');
  const aliveOthers = room.players.filter((p) => p.alive && p.role !== 'werewolf');
  if (aliveWolves.length === 0) return 'villager';
  if (aliveWolves.length >= aliveOthers.length) return 'werewolf';
  return null;
}

function fillBotNightActions(room) {
  room.nightActions = room.nightActions || {};
  const alive = room.players
    .map((p, idx) => ({ p, idx }))
    .filter((x) => x.p.alive);

  for (const { p, idx } of alive) {
    if (!p.isBot) continue;
    if (p.role === 'werewolf' && !room.nightActions.wolfTarget) {
      const targets = alive.filter((x) => x.p.role !== 'werewolf');
      if (targets.length > 0) room.nightActions.wolfTarget = pickRandom(targets).idx;
    } else if (p.role === 'doctor' && room.nightActions.doctorTarget === undefined) {
      room.nightActions.doctorTarget = pickRandom(alive).idx;
    } else if (p.role === 'seer' && room.nightActions.seerTarget === undefined) {
      const others = alive.filter((x) => x.idx !== idx);
      if (others.length > 0) room.nightActions.seerTarget = pickRandom(others).idx;
    }
  }
}

function isNightReady(room) {
  const aliveHumanWolf = room.players.some((p) => p.alive && !p.isBot && p.role === 'werewolf');
  const aliveHumanDoc = room.players.some((p) => p.alive && !p.isBot && p.role === 'doctor');
  const aliveHumanSeer = room.players.some((p) => p.alive && !p.isBot && p.role === 'seer');
  const a = room.nightActions || {};
  if (aliveHumanWolf && a.wolfTarget === undefined) return false;
  if (aliveHumanDoc && a.doctorTarget === undefined) return false;
  if (aliveHumanSeer && a.seerTarget === undefined) return false;
  return true;
}

async function resolveWerewolfNight(room, db, sock, trackSentMessageId) {
  fillBotNightActions(room);
  const a = room.nightActions || {};
  const wolfTarget = a.wolfTarget !== undefined ? room.players[a.wolfTarget] : null;
  const docTarget = a.doctorTarget !== undefined ? room.players[a.doctorTarget] : null;
  const seerTarget = a.seerTarget !== undefined ? room.players[a.seerTarget] : null;
  const aliveHumanSeer = room.players.find((p) => p.alive && !p.isBot && p.role === 'seer');

  if (aliveHumanSeer && seerTarget) {
    const isWolf = seerTarget.role === 'werewolf';
    await sendDm(
      sock,
      aliveHumanSeer.id,
      `🔮 *Hasil Penerawangan Malam ${room.round}:*\n${seerTarget.name} adalah *${isWolf ? 'WEREWOLF! 🐺' : 'BUKAN Werewolf (aman).'}*`,
      trackSentMessageId
    );
  }

  let eventText = 'Malam berlalu tenang — tidak ada korban jiwa.';
  if (wolfTarget && wolfTarget.alive) {
    if (docTarget && docTarget.id === wolfTarget.id) {
      eventText = `Dokter berhasil menyelamatkan seseorang dari serangan Werewolf!`;
    } else {
      wolfTarget.alive = false;
      eventText = `${wolfTarget.name} ditemukan gugur! Perannya: ${ROLE_INFO[wolfTarget.role]?.label || wolfTarget.role}.`;
    }
  }

  room.nightActions = {};
  room.votes = {};
  room.lastEvent = eventText;
  room.updatedAt = Date.now();

  const winner = checkWerewolfWinner(room);
  if (winner) {
    return await finishWerewolf(room, winner, db, eventText);
  }

  room.phase = 'day';
  const board = await renderWerewolfBoard(room);
  const aliveLines = room.players
    .map((p, i) => `${i + 1}. ${p.name} — ${p.alive ? 'HIDUP' : 'GUGUR'}`)
    .join('\n');
  const caption = section(`Siang ke-${room.round} · Werewolf`, [
    eventText,
    '',
    aliveLines,
    '',
    'Pemain yang hidup langsung ketik *vote <no>* atau *skip* (tanpa prefix)!',
  ]);
  return {
    handled: true,
    text: caption,
    media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'werewolf-day.png', caption },
  };
}

async function finishWerewolf(room, winner, db, prefixEvent = '') {
  room.phase = 'ended';
  room.lastEvent = winner === 'villager' ? 'Tim Warga MENANG! Semua Werewolf tertangkap!' : 'Tim Werewolf MENANG! Desa jatuh!';
  const reward = 1500;
  for (const p of room.players) {
    const isWin = winner === 'werewolf' ? p.role === 'werewolf' : p.role !== 'werewolf';
    if (isWin) awardPlayer(db, p, reward, 60, true);
  }
  const board = await renderWerewolfBoard(room);
  clearWerewolfDmLinks(room);
  rooms.delete(room.chatId);

  const reveal = room.players.map((p, i) => `${i + 1}. ${p.name} — *${ROLE_INFO[p.role]?.label || p.role}*`).join('\n');
  const caption = section('Werewolf Selesai!', [
    prefixEvent ? `${prefixEvent}\n` : '',
    winner === 'villager' ? '🎉 *TIM WARGA MENANG!*' : '🐺 *TIM WEREWOLF MENANG!*',
    `Hadiah pemenang: *+${formatRupiah(reward)}* & *+60 XP*`,
    '',
    reveal,
  ]);
  return {
    handled: true,
    text: caption,
    media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'werewolf-end.png', caption },
  };
}

async function sendAllWerewolfDms(room, sock, trackSentMessageId) {
  let sentCount = 0;
  for (const p of room.players) {
    if (p.isBot) continue;
    dmPlayerRoom.set(normalizeUserId(p.id), room.chatId);
    const card = await renderWerewolfRoleCard(p, room);
    const aliveList = room.players.map((pl, idx) => `${idx + 1}. ${pl.name}`).join('\n');
    const info = ROLE_INFO[p.role] || ROLE_INFO.villager;
    const cap = [
      `🐺 *PERAN RAHASIA KAMU: ${info.label}*`,
      info.desc,
      '',
      'Daftar pemain:',
      aliveList,
      '',
      p.role === 'villager'
        ? 'Tunggu siang hari lalu ketik *vote <no>* di grup.'
        : `Balas *PM ini* tanpa prefix: *${info.cmd}*`,
    ].join('\n');
    const ok = await sendDm(sock, p.id, { image: card, mimetype: 'image/png', caption: cap }, trackSentMessageId);
    if (ok) sentCount++;
  }
  return sentCount;
}

function buildWerewolfLobbyText(room, prefix) {
  return section('Lobby Werewolf · Neara Bot', [
    `Pemain (${room.players.length}/8):`,
    ...room.players.map((p, i) => `  ${i + 1}. ${p.name}${p.isBot ? ' (Bot)' : ''}`),
    '',
    `• Gabung: \`${prefix}ww join\``,
    `• Tambah bot AI: \`${prefix}ww bot\``,
    `• Mulai (min 4 pemain): \`${prefix}ww mulai\``,
    `• Batal: \`${prefix}ww batal\``,
  ]);
}

/* ==================== SAMBUNG KATA ENGINE ==================== */

function getNextPrefix(word) {
  const clean = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 'a';
  return clean.slice(-1);
}

function pickBotWord(requiredPrefix, usedSet) {
  const candidates = UNIQUE_SKATA_WORDS.filter(
    (w) => w.startsWith(requiredPrefix) && !usedSet.has(w)
  );
  if (candidates.length === 0) return null;
  return pickRandom(candidates);
}

function buildSkataLobbyText(room, prefix) {
  return section('Lobby Sambung Kata', [
    `Pemain (${room.players.length}/8):`,
    ...room.players.map((p, i) => `  ${i + 1}. ${p.name}${p.isBot ? ' (Bot)' : ''}`),
    '',
    `• Gabung: \`${prefix}skata join\``,
    `• Lawan Bot: \`${prefix}skata bot\``,
    `• Mulai: \`${prefix}skata mulai\``,
    `• Batal: \`${prefix}skata batal\``,
  ]);
}

/* ==================== INTERACTIVE SESSION DISPATCH ==================== */

function hasActiveSession(chatId, senderNumber) {
  const uid = normalizeUserId(senderNumber);
  const directRoom = rooms.get(chatId);
  if (directRoom && directRoom.status === 'playing') {
    if (findHumanPlayer(directRoom, senderNumber)) return true;
  }
  // Check DM route for Werewolf night actions
  const wwGroupId = dmPlayerRoom.get(uid);
  if (wwGroupId && wwGroupId !== chatId) {
    const wwRoom = rooms.get(wwGroupId);
    if (wwRoom && wwRoom.game === 'werewolf' && wwRoom.phase === 'night' && findHumanPlayer(wwRoom, senderNumber)?.alive) {
      return true;
    }
  }
  return false;
}

function getSessionUpdatedAt(chatId, senderNumber) {
  const uid = normalizeUserId(senderNumber);
  const r = rooms.get(chatId) || rooms.get(dmPlayerRoom.get(uid));
  return r ? Number(r.updatedAt || 1) : 0;
}

async function handleSessionReply({ text, chatId, senderNumber, db, sock, trackSentMessageId }) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  const uid = normalizeUserId(senderNumber);

  // Locate either room in current chat or linked Werewolf group (when player replies in PM)
  let room = rooms.get(chatId);
  let isDmAction = false;
  if (!room || room.status !== 'playing') {
    const linked = dmPlayerRoom.get(uid);
    if (linked && rooms.has(linked)) {
      room = rooms.get(linked);
      isDmAction = true;
    }
  }
  if (!room || room.status !== 'playing') return { handled: false };

  const player = findHumanPlayer(room, senderNumber);
  if (!player) return { handled: false };

  // === WEREWOLF ===
  if (room.game === 'werewolf') {
    if (!player.alive) return { handled: false };

    if (room.phase === 'night') {
      const m = lower.match(/^(serang|bunuh|cek|terawang|jaga|lindungi)\s+(\d+)$/);
      if (!m) return { handled: false };
      const verb = m[1];
      const targetIdx = Number(m[2]) - 1;
      const target = room.players[targetIdx];
      if (!target || !target.alive) {
        return { handled: true, text: `Target tidak valid atau sudah gugur. Pilih nomor pemain yang masih hidup (1–${room.players.length}).` };
      }

      room.nightActions = room.nightActions || {};
      if ((verb === 'serang' || verb === 'bunuh') && player.role === 'werewolf') {
        room.nightActions.wolfTarget = targetIdx;
      } else if ((verb === 'cek' || verb === 'terawang') && player.role === 'seer') {
        room.nightActions.seerTarget = targetIdx;
      } else if ((verb === 'jaga' || verb === 'lindungi') && player.role === 'doctor') {
        room.nightActions.doctorTarget = targetIdx;
      } else {
        return { handled: false };
      }

      room.updatedAt = Date.now();
      const ack = `Aksi malam tercatat: *${verb} ${target.name}*.`;

      if (isNightReady(room)) {
        const res = await resolveWerewolfNight(room, db, sock, trackSentMessageId);
        if (isDmAction && sock && typeof sock.sendMessage === 'function') {
          await sock.sendMessage(room.chatId, res.media ? { image: res.media.buffer, caption: res.media.caption } : { text: res.text });
          return { handled: true, text: `${ack}\nSemua aksi malam selesai — hasil sudah dikirim ke grup!` };
        }
        return res;
      }
      return { handled: true, text: `${ack}\nMenunggu pemain peran lain...` };
    }

    if (room.phase === 'day' && !isDmAction) {
      let choice = null;
      if (lower === 'skip' || lower === 'lewat') {
        choice = 'skip';
      } else {
        const mv = lower.match(/^(?:vote\s+)?(\d+)$/);
        if (mv) {
          const idx = Number(mv[1]) - 1;
          if (room.players[idx]?.alive) choice = idx;
          else return { handled: true, text: 'Nomor pemain tidak valid atau sudah gugur.' };
        }
      }
      if (choice === null) return { handled: false };

      room.votes = room.votes || {};
      room.votes[uid] = choice;
      room.updatedAt = Date.now();

      // Auto-vote bots once at least 1 human votes if all humans have voted
      const aliveHumans = room.players.filter((p) => p.alive && !p.isBot);
      const allHumansVoted = aliveHumans.every((p) => room.votes[normalizeUserId(p.id)] !== undefined);
      if (!allHumansVoted) {
        const votedCount = Object.keys(room.votes).length;
        return {
          handled: true,
          text: `${player.name} telah memilih (${votedCount}/${aliveHumans.length} pemain aktif sudah vote).`,
        };
      }

      const aliveTargets = room.players.map((p, i) => ({ p, i })).filter((x) => x.p.alive);
      for (const b of room.players.filter((p) => p.alive && p.isBot)) {
        room.votes[normalizeUserId(b.id)] = pickRandom(aliveTargets).i;
      }

      const tally = new Map();
      for (const v of Object.values(room.votes)) {
        if (v === 'skip') continue;
        tally.set(v, (tally.get(v) || 0) + 1);
      }
      let topIdx = null;
      let topCount = 0;
      let tie = false;
      for (const [idx, count] of tally.entries()) {
        if (count > topCount) {
          topCount = count;
          topIdx = idx;
          tie = false;
        } else if (count === topCount) {
          tie = true;
        }
      }

      let dayEvent = 'Voting seri / dilewati — tidak ada yang dieksekusi.';
      if (!tie && topIdx !== null && room.players[topIdx]) {
        const target = room.players[topIdx];
        target.alive = false;
        dayEvent = `${target.name} dieksekusi oleh desa! Ternyata dia: ${ROLE_INFO[target.role]?.label || target.role}.`;
      }

      const winner = checkWerewolfWinner(room);
      if (winner) return await finishWerewolf(room, winner, db, dayEvent);

      room.round += 1;
      room.phase = 'night';
      room.votes = {};
      room.nightActions = {};
      room.lastEvent = `${dayEvent} Kini malam ke-${room.round}!`;
      const board = await renderWerewolfBoard(room);
      const caption = section(`Malam ke-${room.round} · Werewolf`, [
        dayEvent,
        '',
        'Werewolf, Dokter, dan Penerawang silakan kirim aksi malam di *PM bot* tanpa prefix!',
      ]);
      return {
        handled: true,
        text: caption,
        media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'werewolf-night.png', caption },
      };
    }
    return { handled: false };
  }

  // === SAMBUNG KATA ===
  if (room.game === 'skata') {
    const turnP = room.players[room.turnIdx];
    if (!turnP || normalizeUserId(turnP.id) !== uid) return { handled: false };

    if (lower === 'nyerah' || lower === 'menyerah' || lower === 'skip') {
      const others = room.players.filter((p) => normalizeUserId(p.id) !== uid);
      const winner = others[0] || null;
      rooms.delete(room.chatId);
      if (winner && !winner.isBot) awardPlayer(db, winner, 1000, 45, true);
      return {
        handled: true,
        text: section('Sambung Kata Selesai', [
          `${player.name} menyerah!`,
          winner ? `Pemenang: *${winner.name}* (+${formatRupiah(1000)} & +45 XP)` : '',
        ]),
      };
    }

    // Accept single alphabetic word only (no spaces/commands)
    if (!/^[a-zA-Z]{2,24}$/.test(raw)) return { handled: false };
    const word = lower;

    if (!word.startsWith(room.requiredPrefix)) {
      return {
        handled: true,
        text: `Salah! Kata harus diawali huruf *${room.requiredPrefix.toUpperCase()}*. Coba lagi, ${player.name}!`,
      };
    }
    if (room.used.has(word)) {
      return {
        handled: true,
        text: `Kata *${word}* sudah pernah dipakai! Cari kata lain berawalan *${room.requiredPrefix.toUpperCase()}*.`,
      };
    }

    room.used.add(word);
    room.history.push({ word, by: player.name });
    room.requiredPrefix = getNextPrefix(word);
    room.turnIdx = (room.turnIdx + 1) % room.players.length;
    room.updatedAt = Date.now();

    let botNote = '';
    const nextP = room.players[room.turnIdx];
    if (nextP && nextP.isBot) {
      const botWord = pickBotWord(room.requiredPrefix, room.used);
      if (!botWord) {
        rooms.delete(room.chatId);
        awardPlayer(db, player, 1000, 50, true);
        const board = await renderSambungKataBoard(room);
        const caption = section('Sambung Kata · Kamu Menang!', [
          `Kata terakhir: *${word.toUpperCase()}*`,
          `${nextP.name} kehabisan kata berawalan *${room.requiredPrefix.toUpperCase()}*!`,
          `Hadiah: *+${formatRupiah(1000)}* & *+50 XP*`,
        ]);
        return {
          handled: true,
          text: caption,
          media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'skata-win.png', caption },
        };
      }
      room.used.add(botWord);
      room.history.push({ word: botWord, by: nextP.name });
      room.requiredPrefix = getNextPrefix(botWord);
      room.turnIdx = (room.turnIdx + 1) % room.players.length;
      botNote = `\n🤖 ${nextP.name} menjawab: *${botWord.toUpperCase()}*`;
    }

    const activeTurn = room.players[room.turnIdx];
    const board = await renderSambungKataBoard(room);
    const caption = section('Sambung Kata', [
      `✅ ${player.name}: *${word.toUpperCase()}*${botNote}`,
      `Huruf berikutnya: *${room.requiredPrefix.toUpperCase()}*`,
      `Giliran: *${activeTurn.name}* (langsung ketik 1 kata tanpa prefix)`,
    ]);
    return {
      handled: true,
      text: caption,
      media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'skata-board.png', caption },
    };
  }

  return { handled: false };
}

module.exports = {
  name: 'socialgames',
  description: 'Game grup sosial Canvas: Werewolf (kartu peran rahasia dikirim ke PM) dan Sambung Kata visual.',
  command: ['werewolf', 'ww', 'sambungkata', 'skata'],
  alias: ['mafia', 'kataberantai'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    werewolf: '`.ww`, `.ww join`, `.ww bot`, `.ww mulai`, `.ww batal`',
    sambungkata: '`.skata`, `.skata join`, `.skata bot`, `.skata mulai`, `.skata batal`',
  },
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  renderWerewolfRoleCard,
  renderWerewolfBoard,
  renderSambungKataBoard,
  async execute(ctx) {
    const { command, args, prefix, chatId, senderNumber, senderName, sock, trackSentMessageId } = ctx;
    const isWW = command === 'werewolf' || command === 'ww' || command === 'mafia';
    const game = isWW ? 'werewolf' : 'skata';
    const sub = String(args[0] || '').toLowerCase();

    if (sub === 'batal' || sub === 'stop' || sub === 'end') {
      const existing = rooms.get(chatId);
      if (!existing) return 'Tidak ada room game aktif di chat ini.';
      if (existing.game === 'werewolf') clearWerewolfDmLinks(existing);
      rooms.delete(chatId);
      return `Room *${existing.game === 'werewolf' ? 'Werewolf' : 'Sambung Kata'}* berhasil ditutup.`;
    }

    let room = rooms.get(chatId);
    if (!room || room.game !== game) {
      if (room && room.game === 'werewolf') clearWerewolfDmLinks(room);
      room = {
        game,
        chatId,
        hostId: normalizeUserId(senderNumber),
        status: 'lobby',
        phase: 'lobby',
        round: 1,
        players: [{ id: normalizeUserId(senderNumber), name: senderName || 'Pemain', isBot: false, alive: true }],
        votes: {},
        nightActions: {},
        history: [],
        used: new Set(),
        requiredPrefix: '',
        turnIdx: 0,
        updatedAt: Date.now(),
      };
      rooms.set(chatId, room);
      return isWW ? buildWerewolfLobbyText(room, prefix) : buildSkataLobbyText(room, prefix);
    }

    if (sub === 'join' || sub === 'masuk') {
      if (room.status !== 'lobby') return 'Permainan sudah dimulai. Tunggu ronde berikutnya!';
      const uid = normalizeUserId(senderNumber);
      if (room.players.some((p) => normalizeUserId(p.id) === uid)) {
        return 'Kamu sudah terdaftar di lobby ini.';
      }
      if (room.players.length >= 8) return 'Room sudah penuh (maks 8 pemain).';
      room.players.push({ id: uid, name: senderName || 'Pemain', isBot: false, alive: true });
      room.updatedAt = Date.now();
      return isWW ? buildWerewolfLobbyText(room, prefix) : buildSkataLobbyText(room, prefix);
    }

    if (sub === 'bot') {
      if (room.status !== 'lobby') return 'Permainan sudah dimulai.';
      const targetCount = isWW ? Math.max(4, room.players.length + 1) : Math.max(2, room.players.length + 1);
      while (room.players.length < Math.min(8, targetCount)) {
        const idx = room.players.filter((p) => p.isBot).length;
        const botName = BOT_NAMES[idx % BOT_NAMES.length];
        room.players.push({ id: `BOT-${idx + 1}`, name: botName, isBot: true, alive: true });
      }
      room.updatedAt = Date.now();
      return isWW ? buildWerewolfLobbyText(room, prefix) : buildSkataLobbyText(room, prefix);
    }

    if (sub === 'mulai' || sub === 'start') {
      if (room.status === 'playing') return 'Permainan sudah berlangsung!';
      if (isWW) {
        if (room.players.length < 4) {
          return `Minimal *4 pemain* untuk mulai Werewolf! Saat ini ${room.players.length}. Ketik \`${prefix}ww bot\` untuk mengisi dengan bot AI.`;
        }
        assignWerewolfRoles(room.players);
        room.status = 'playing';
        room.phase = 'night';
        room.round = 1;
        room.lastEvent = 'Malam pertama tiba! Cek PM untuk kartu peran rahasia.';
        room.updatedAt = Date.now();

        const dmCount = await sendAllWerewolfDms(room, sock, trackSentMessageId);
        const board = await renderWerewolfBoard(room);
        const caption = section('Werewolf Dimulai · Malam ke-1', [
          `Kartu peran rahasia dikirim ke PM (*${dmCount}* pemain manusia).`,
          'Werewolf, Dokter, dan Penerawang silakan balas *PM bot* tanpa prefix!',
          '',
          ...room.players.map((p, i) => `${i + 1}. ${p.name}`),
        ]);
        return {
          text: caption,
          media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'werewolf-start.png', caption },
        };
      }

      // Sambung Kata start
      if (room.players.length < 2) {
        return `Minimal *2 pemain* untuk Sambung Kata! Ketik \`${prefix}skata bot\` untuk main melawan bot AI.`;
      }
      const startWord = pickRandom(UNIQUE_SKATA_WORDS);
      room.status = 'playing';
      room.history = [{ word: startWord, by: 'Neara' }];
      room.used = new Set([startWord]);
      room.requiredPrefix = getNextPrefix(startWord);
      room.turnIdx = 0;
      room.updatedAt = Date.now();

      const board = await renderSambungKataBoard(room);
      const caption = section('Sambung Kata Dimulai!', [
        `Kata pembuka: *${startWord.toUpperCase()}*`,
        `Huruf wajib: *${room.requiredPrefix.toUpperCase()}*`,
        `Giliran pertama: *${room.players[0].name}* (langsung ketik 1 kata tanpa prefix)`,
      ]);
      return {
        text: caption,
        media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: 'skata-start.png', caption },
      };
    }

    if (room.status === 'playing') {
      const board = isWW ? await renderWerewolfBoard(room) : await renderSambungKataBoard(room);
      return {
        text: isWW ? 'Status Werewolf saat ini:' : 'Status Sambung Kata saat ini:',
        media: { type: 'image', buffer: board, mimeType: 'image/png', fileName: `${game}-status.png` },
      };
    }

    return isWW ? buildWerewolfLobbyText(room, prefix) : buildSkataLobbyText(room, prefix);
  },
};
