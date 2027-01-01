'use strict';

/**
 * plugins/entertainment/kuisRebutan.js — Cerdas Cermat / Kuis Rebutan Live (.kuis)
 * Live group TV-show style quiz with PNG question cards, no-prefix A/B/C/D buzz-in answers,
 * combo streak bonuses, and final golden podium scoreboard PNG!
 */

const sharp = require('sharp');
const { section } = require('../../lib/formatter');
const { normalizePhone } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const LETTERS = ['A', 'B', 'C', 'D'];
const activeQuizzes = new Map(); // chatId -> session

const QUESTION_BANK = [
  // Indonesia
  { cat: 'indonesia', q: 'Apa nama danau vulkanik terbesar di Indonesia dan dunia?', opts: ['Danau Toba', 'Danau Singkarak', 'Danau Poso', 'Danau Sentani'], ans: 0 },
  { cat: 'indonesia', q: 'Suku yang terkenal dengan rumah adat Tongkonan adalah?', opts: ['Minangkabau', 'Toraja', 'Sasak', 'Dayak'], ans: 1 },
  { cat: 'indonesia', q: 'Ibu kota Provinsi Kalimantan Timur adalah?', opts: ['Balikpapan', 'Banjarmasin', 'Samarinda', 'Pontianak'], ans: 2 },
  { cat: 'indonesia', q: 'Makanan khas Palembang berbahan dasar ikan & sagu adalah?', opts: ['Rendang', 'Gudeg', 'Papeda', 'Pempek'], ans: 3 },
  { cat: 'indonesia', q: 'Pulau tempat habitat asli komodo berada di provinsi?', opts: ['NTB', 'NTT', 'Bali', 'Maluku'], ans: 1 },
  { cat: 'indonesia', q: 'Pahlawan nasional pencipta lagu Indonesia Raya adalah?', opts: ['W.R. Supratman', 'Ismail Marzuki', 'C. Simanjuntak', 'Ibu Sud'], ans: 0 },
  { cat: 'indonesia', q: 'Candi Buddha terbesar di dunia yang terletak di Magelang?', opts: ['Prambanan', 'Mendut', 'Borobudur', 'Sewu'], ans: 2 },
  { cat: 'indonesia', q: 'Jembatan Suramadu menghubungkan Pulau Jawa dengan?', opts: ['Bali', 'Sumatera', 'Lombok', 'Madura'], ans: 3 },
  { cat: 'indonesia', q: 'Julukan Kota Kembang dimiliki oleh kota?', opts: ['Bogor', 'Bandung', 'Malang', 'Solo'], ans: 1 },
  { cat: 'indonesia', q: 'Tanggal berapakah Hari Sumpah Pemuda diperingati?', opts: ['17 Agustus', '10 November', '28 Oktober', '2 Mei'], ans: 2 },
  { cat: 'indonesia', q: 'Alat musik tradisional sasando berasal dari?', opts: ['Pulau Rote', 'Sumatera Barat', 'Papua', 'Sulawesi Utara'], ans: 0 },
  { cat: 'indonesia', q: 'Gunung tertinggi di Pulau Jawa adalah?', opts: ['Merapi', 'Rinjani', 'Slamet', 'Semeru'], ans: 3 },

  // Umum & Geografi
  { cat: 'umum', q: 'Negara yang terkenal dengan julukan Negeri Matahari Terbit?', opts: ['Korea Selatan', 'Jepang', 'Thailand', 'China'], ans: 1 },
  { cat: 'umum', q: 'Berapa jumlah pemain satu tim sepak bola di lapangan?', opts: ['9 orang', '10 orang', '11 orang', '12 orang'], ans: 2 },
  { cat: 'umum', q: 'Benua terkecil di dunia berdasarkan luas daratannya?', opts: ['Australia', 'Eropa', 'Antartika', 'Amerika Selatan'], ans: 0 },
  { cat: 'umum', q: 'Menara Eiffel berada di kota mana?', opts: ['London', 'Roma', 'Madrid', 'Paris'], ans: 3 },
  { cat: 'umum', q: 'Mata uang resmi negara Korea Selatan adalah?', opts: ['Yen', 'Won', 'Yuan', 'Baht'], ans: 1 },
  { cat: 'umum', q: 'Sungai terpanjang di dunia yang melintasi Mesir?', opts: ['Amazon', 'Yangtze', 'Nil', 'Mississippi'], ans: 2 },
  { cat: 'umum', q: 'Simbol unsur kimia emas dalam tabel periodik adalah?', opts: ['Au', 'Ag', 'Fe', 'Cu'], ans: 0 },
  { cat: 'umum', q: 'Dalam 1 tahun kabisat terdapat berapa hari?', opts: ['364 hari', '365 hari', '366 hari', '367 hari'], ans: 2 },
  { cat: 'umum', q: 'Kota paling ramai dengan kanal air & gondola di Italia?', opts: ['Milan', 'Venesia', 'Napoli', 'Turin'], ans: 1 },
  { cat: 'umum', q: 'Berapa warna utama pada pelangi klasik (MeJiKuHiBiNiU)?', opts: ['5 warna', '6 warna', '7 warna', '8 warna'], ans: 2 },
  { cat: 'umum', q: 'Negara dengan jumlah populasi penduduk terbanyak saat ini?', opts: ['China', 'Amerika Serikat', 'Indonesia', 'India'], ans: 3 },
  { cat: 'umum', q: 'Olahraga yang menggunakan kok dan raket disebut?', opts: ['Tenis', 'Bulu Tangkis', 'Squash', 'Padel'], ans: 1 },

  // Sains
  { cat: 'sains', q: 'Planet terdekat dengan Matahari adalah?', opts: ['Merkurius', 'Venus', 'Mars', 'Bumi'], ans: 0 },
  { cat: 'sains', q: 'Gas terbesar yang menyusun atmosfer Bumi (±78%)?', opts: ['Oksigen', 'Karbon Dioksida', 'Nitrogen', 'Helium'], ans: 2 },
  { cat: 'sains', q: 'Hewan mamalia terbesar yang pernah hidup di Bumi?', opts: ['Gajah Afrika', 'Paus Biru', 'Hiu Paus', 'Jerapah'], ans: 1 },
  { cat: 'sains', q: 'Organ tubuh manusia yang memompa darah adalah?', opts: ['Paru-paru', 'Hati', 'Ginjal', 'Jantung'], ans: 3 },
  { cat: 'sains', q: 'Pada suhu berapa air murni mendidih (tekanan normal)?', opts: ['80°C', '90°C', '100°C', '120°C'], ans: 2 },
  { cat: 'sains', q: 'Planet yang terkenal dengan sistem cincin paling mencolok?', opts: ['Saturnus', 'Jupiter', 'Neptunus', 'Uranus'], ans: 0 },
  { cat: 'sains', q: 'Vitamin yang diproduksi kulit saat terkena sinar matahari?', opts: ['Vitamin A', 'Vitamin B', 'Vitamin C', 'Vitamin D'], ans: 3 },
  { cat: 'sains', q: 'Berapa jumlah kaki yang dimiliki laba-laba?', opts: ['6 kaki', '8 kaki', '10 kaki', '12 kaki'], ans: 1 },
  { cat: 'sains', q: 'Satu-satunya mamalia yang benar-benar bisa terbang?', opts: ['Sugar glider', 'Tupai terbang', 'Kelelawar', 'Penguin'], ans: 2 },
  { cat: 'sains', q: 'Alat untuk mengukur gempa bumi disebut?', opts: ['Seismograf', 'Barometer', 'Termometer', 'Anemometer'], ans: 0 },

  // Hiburan / Pop Culture
  { cat: 'hiburan', q: 'Karakter tikus kuning ikonik dari waralaba Pokémon?', opts: ['Eevee', 'Pikachu', 'Meowth', 'Snorlax'], ans: 1 },
  { cat: 'hiburan', q: 'Studio animasi Jepang pembuat film "Spirited Away"?', opts: ['Toei', 'MAPPA', 'Studio Ghibli', 'Ufotable'], ans: 2 },
  { cat: 'hiburan', q: 'Dalam game Minecraft, makhluk hijau yang meledak disebut?', opts: ['Zombie', 'Enderman', 'Skeleton', 'Creeper'], ans: 3 },
  { cat: 'hiburan', q: 'Grup musik legendaris pelantun "Bohemian Rhapsody"?', opts: ['Queen', 'The Beatles', 'Coldplay', 'Oasis'], ans: 0 },
  { cat: 'hiburan', q: 'Siapa tokoh utama ninja bertubuh oranye dari Konoha?', opts: ['Sasuke', 'Naruto', 'Kakashi', 'Boruto'], ans: 1 },
  { cat: 'hiburan', q: 'Nama pulau rumah bagi SpongeBob SquarePants?', opts: ['Jellyfish Fields', 'Rock Bottom', 'Bikini Bottom', 'Shell City'], ans: 2 },
  { cat: 'hiburan', q: 'Serial Netflix populer asal Korea tentang permainan anak?', opts: ['All of Us Are Dead', 'Kingdom', 'Sweet Home', 'Squid Game'], ans: 3 },
  { cat: 'hiburan', q: 'Siapa kapten bajak laut Topi Jerami di anime One Piece?', opts: ['Luffy', 'Zoro', 'Sanji', 'Shanks'], ans: 0 },
  { cat: 'hiburan', q: 'Platform musik dengan fitur rekap tahunan "Wrapped"?', opts: ['Apple Music', 'Spotify', 'YouTube Music', 'Joox'], ans: 1 },
  { cat: 'hiburan', q: 'Film animasi Pixar tentang robot pembersih bumi?', opts: ['Cars', 'Up', 'WALL-E', 'Coco'], ans: 2 },
];

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shuffle(arr) {
  const c = [...arr];
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

function wrapText(text, maxChars = 40, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      out.push(cur);
      if (out.length >= maxLines) break;
      cur = w;
    }
  }
  if (cur && out.length < maxLines) out.push(cur);
  return out;
}

function getSortedScores(session) {
  return Object.entries(session.scores || {})
    .map(([num, data]) => ({
      number: num,
      name: String(data.name || num).slice(0, 18),
      points: Number(data.points || 0),
      correct: Number(data.correct || 0),
      streak: Number(data.streak || 0),
    }))
    .sort((a, b) => b.points - a.points || b.correct - a.correct);
}

async function renderQuestionCardPng(session) {
  const width = 840;
  const height = 560;
  const q = session.questions[session.index];
  const qLines = wrapText(q.q, 38, 3);
  const catLabel = String(q.cat || 'UMUM').toUpperCase();
  const topLeader = getSortedScores(session)[0];

  const qSvg = qLines
    .map((ln, i) => `<text x="${width / 2}" y="${182 + i * 38}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="28" font-weight="800" fill="#f8fafc">${esc(ln)}</text>`)
    .join('\n');

  const optColors = ['#ef4444', '#3b82f6', '#f59e0b', '#10b981'];
  const optPos = [
    { x: 48, y: 316 },
    { x: 432, y: 316 },
    { x: 48, y: 406 },
    { x: 432, y: 406 },
  ];

  const optsSvg = q.opts
    .map((opt, i) => {
      const p = optPos[i];
      const col = optColors[i];
      return `
        <rect x="${p.x}" y="${p.y}" width="360" height="72" rx="18" fill="#1e293b" stroke="${col}" stroke-width="2.2"/>
        <circle cx="${p.x + 36}" cy="${p.y + 36}" r="20" fill="${col}"/>
        <text x="${p.x + 36}" y="${p.y + 37}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" font-weight="800" fill="#ffffff">${LETTERS[i]}</text>
        <text x="${p.x + 70}" y="${p.y + 37}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="18" font-weight="700" fill="#f1f5f9">${esc(String(opt).slice(0, 22))}</text>
      `;
    })
    .join('\n');

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="qzBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e1b4b"/>
      <stop offset="50%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#16213e"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#qzBg)"/>
  <circle cx="780" cy="60" r="180" fill="#7c3aed" opacity="0.22"/>
  <circle cx="60" cy="520" r="150" fill="#06b6d4" opacity="0.16"/>

  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="28" fill="none" stroke="#6366f1" stroke-opacity="0.55" stroke-width="2"/>

  <!-- Top bar -->
  <rect x="48" y="48" width="210" height="36" rx="18" fill="#312e81" stroke="#818cf8" stroke-width="1.2"/>
  <text x="153" y="67" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#fde047">⚡ SOAL ${session.index + 1} / ${session.questions.length}</text>

  <rect x="${width - 248}" y="48" width="200" height="36" rx="18" fill="#1e293b" stroke="#475569" stroke-width="1.2"/>
  <text x="${width - 148}" y="67" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#38bdf8">🧠 ${esc(catLabel)}</text>

  <!-- Question box -->
  <rect x="48" y="114" width="${width - 96}" height="176" rx="22" fill="#0f172a" fill-opacity="0.78" stroke="#4f46e5" stroke-opacity="0.45" stroke-width="1.5"/>
  ${qSvg}

  <!-- A B C D options -->
  ${optsSvg}

  <!-- Footer -->
  <text x="${width / 2}" y="514" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" fill="#cbd5e1">${topLeader ? `👑 Pemimpin: ${esc(topLeader.name)} (${topLeader.points} poin)  •  ` : ''}Ketik A, B, C, atau D langsung di chat!</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

async function renderQuizScoreboardPng(session) {
  const width = 820;
  const height = 640;
  const ranking = getSortedScores(session);
  const first = ranking[0] || { name: 'Belum ada', points: 0, correct: 0 };
  const second = ranking[1] || null;
  const third = ranking[2] || null;

  const rest = ranking.slice(3, 6);
  const restSvg = rest
    .map((r, i) => {
      const y = 472 + i * 38;
      return `
        <rect x="92" y="${y}" width="${width - 184}" height="32" rx="10" fill="#1e293b" stroke="#334155" stroke-width="1"/>
        <text x="112" y="${y + 17}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#94a3b8">#${i + 4}</text>
        <text x="150" y="${y + 17}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#f8fafc">${esc(r.name)}</text>
        <text x="${width - 112}" y="${y + 17}" text-anchor="end" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#38bdf8">${r.points} poin</text>
      `;
    })
    .join('\n');

  const drawSlot = (cx, y, w, h, p, color, medal, rankNum) => {
    if (!p) return '';
    return `
      <rect x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" rx="18" fill="${color}" fill-opacity="0.92"/>
      <text x="${cx}" y="${y - 48}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="34">${medal}</text>
      <text x="${cx}" y="${y - 16}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${rankNum === 1 ? 22 : 18}" font-weight="800" fill="#f8fafc">${esc(p.name.slice(0, 13))}</text>
      <text x="${cx}" y="${y + 34}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#0f172a">${p.points}</text>
      <text x="${cx}" y="${y + 56}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="700" fill="#1e293b">POIN (${p.correct} benar)</text>
      <text x="${cx}" y="${y + h - 22}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="36" font-weight="800" fill="#0f172a" opacity="0.28">#${rankNum}</text>
    `;
  };

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="sbBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e1040"/>
      <stop offset="55%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#0c1b2b"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#sbBg)"/>
  <circle cx="410" cy="180" r="240" fill="#facc15" opacity="0.11"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="28" fill="none" stroke="#facc15" stroke-opacity="0.45" stroke-width="2"/>

  <text x="${width / 2}" y="70" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#fde047" letter-spacing="3">🏆 HASIL AKHIR KUIS REBUTAN</text>
  <text x="${width / 2}" y="114" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="36" font-weight="800" fill="#f8fafc">Podium Juara! 🎉</text>

  ${second ? drawSlot(200, 290, 176, 150, second, '#cbd5e1', '🥈', 2) : ''}
  ${drawSlot(410, 240, 196, 200, first, '#facc15', '👑', 1)}
  ${third ? drawSlot(620, 320, 176, 120, third, '#fb923c', '🥉', 3) : ''}

  <rect x="78" y="438" width="${width - 156}" height="10" rx="5" fill="#475569"/>
  ${restSvg}

  <text x="${width / 2}" y="602" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="700" fill="#64748b" letter-spacing="2">NEARA CERDAS CERMAT • ${session.questions.length} RONDE</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

function hasActiveSession(chatId) {
  return activeQuizzes.has(chatId);
}

function getSessionUpdatedAt(chatId) {
  return activeQuizzes.get(chatId)?.updatedAt || 0;
}

async function handleSessionReply({ text, chatId, senderNumber, senderName, sock, silentSend, trackSentMessageId }) {
  const session = activeQuizzes.get(chatId);
  if (!session) return { handled: false };

  const clean = String(text || '').trim().toLowerCase();
  const q = session.questions[session.index];
  if (!q) return { handled: false };

  let picked = -1;
  if (clean === 'a' || clean === 'b' || clean === 'c' || clean === 'd') {
    picked = LETTERS.findIndex((l) => l.toLowerCase() === clean);
  } else {
    picked = q.opts.findIndex((opt) => opt.toLowerCase() === clean);
  }

  if (picked === -1) return { handled: false };

  session.updatedAt = Date.now();
  const num = normalizePhone(senderNumber) || senderName || 'anon';

  // Prevent spam guessing same question wrong twice by same user
  if (session.wrongThisRound.has(num)) {
    return { handled: true, reply: null, meta: { action: 'quiz_already_missed' } };
  }

  if (picked !== q.ans) {
    session.wrongThisRound.add(num);
    // Reset streak for wrong answer
    if (session.scores[num]) session.scores[num].streak = 0;
    const msg = `❌ Belum tepat, *${senderName}*! Kesempatan berpindah ke yang lain.`;
    if (sock && !silentSend && typeof sock.sendMessage === 'function') {
      const sent = await sock.sendMessage(chatId, { text: msg });
      if (sent?.key?.id && typeof trackSentMessageId === 'function') trackSentMessageId(sent.key.id);
    }
    return { handled: true, reply: msg, meta: { action: 'quiz_wrong' } };
  }

  // Correct answer! Award points + streak bonus!
  const prev = session.scores[num] || { name: senderName || num, points: 0, correct: 0, streak: 0 };
  prev.name = senderName || prev.name;
  prev.correct += 1;
  prev.streak = session.lastWinner === num ? prev.streak + 1 : 1;
  const bonus = prev.streak >= 3 ? 100 : prev.streak === 2 ? 50 : 0;
  const gained = 100 + bonus;
  prev.points += gained;
  session.scores[num] = prev;
  session.lastWinner = num;
  session.wrongThisRound.clear();
  session.index += 1;

  const ansLabel = `${LETTERS[q.ans]}. ${q.opts[q.ans]}`;
  const streakNote = prev.streak >= 2 ? ` 🔥 *Combo ${prev.streak}x (+${bonus} bonus!)*` : '';

  if (session.index >= session.questions.length) {
    activeQuizzes.delete(chatId);
    const png = await renderQuizScoreboardPng(session);
    const winner = getSortedScores(session)[0];
    const caption = [
      `✅ *BENAR!* (*${senderName}* +${gained} poin)${streakNote}`,
      `Jawaban: *${ansLabel}*`,
      '',
      `🏁 *KUIS SELESAI!*`,
      winner ? `👑 Juara: *${winner.name}* (${winner.points} poin)` : '',
    ].filter(Boolean).join('\n');

    if (sock && !silentSend && typeof sock.sendMessage === 'function') {
      const sent = await sock.sendMessage(chatId, { image: png, caption });
      if (sent?.key?.id && typeof trackSentMessageId === 'function') trackSentMessageId(sent.key.id);
    }
    return { handled: true, reply: caption, meta: { action: 'quiz_finish' } };
  }

  const nextPng = await renderQuestionCardPng(session);
  const caption = [
    `✅ *BENAR!* *${senderName}* dapat *+${gained} poin*!${streakNote}`,
    `Jawaban sebelumnya: *${ansLabel}*`,
    '',
    `⚡ Lanjut ke *Soal ${session.index + 1}/${session.questions.length}*! Ketik *A / B / C / D* langsung di chat!`,
  ].join('\n');

  if (sock && !silentSend && typeof sock.sendMessage === 'function') {
    const sent = await sock.sendMessage(chatId, { image: nextPng, caption });
    if (sent?.key?.id && typeof trackSentMessageId === 'function') trackSentMessageId(sent.key.id);
  }
  return { handled: true, reply: caption, meta: { action: 'quiz_correct' } };
}

module.exports = {
  name: 'kuisrebutan',
  description: 'Cerdas Cermat / Kuis Rebutan live ala TV show dengan kartu soal PNG, jawab A/B/C/D tanpa prefix, combo streak & podium juara.',
  command: ['kuis'],
  alias: ['quiz', 'cerdascermat', 'trivia'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    kuis: '`.kuis [jumlah] [umum|indonesia|sains|hiburan]`, `.kuis skip`, `.kuis stop`.',
  },
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  renderQuestionCardPng,
  renderQuizScoreboardPng,
  async execute(ctx) {
    const { args, prefix, chatId, senderNumber, senderName, isAdmin, isOwner } = ctx;
    const sub = String(args[0] || '').toLowerCase();
    const existing = activeQuizzes.get(chatId);

    if (sub === 'stop' || sub === 'selesai' || sub === 'akhiri') {
      if (!existing) return 'Tidak ada sesi kuis yang sedang berjalan.';
      const canStop = isOwner || isAdmin || existing.host === normalizePhone(senderNumber);
      if (!canStop) return 'Hanya pembuat kuis, admin grup, atau owner yang bisa menghentikan sesi.';
      activeQuizzes.delete(chatId);
      const png = await renderQuizScoreboardPng(existing);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: '🏁 *Kuis Rebutan Dihentikan!* Berikut klasemen akhirnya.',
        },
      };
    }

    if (sub === 'skip' || sub === 'lewati') {
      if (!existing) return 'Tidak ada sesi kuis yang sedang berjalan.';
      const prevQ = existing.questions[existing.index];
      existing.wrongThisRound.clear();
      existing.index += 1;
      existing.updatedAt = Date.now();
      if (existing.index >= existing.questions.length) {
        activeQuizzes.delete(chatId);
        const png = await renderQuizScoreboardPng(existing);
        return {
          media: {
            type: 'image',
            buffer: png,
            mimeType: 'image/png',
            caption: `⏭️ Dilewati! Jawaban: *${LETTERS[prevQ.ans]}. ${prevQ.opts[prevQ.ans]}*\n\n🏁 Kuis selesai!`,
          },
        };
      }
      const nextPng = await renderQuestionCardPng(existing);
      return {
        media: {
          type: 'image',
          buffer: nextPng,
          mimeType: 'image/png',
          caption: `⏭️ Dilewati! Jawaban tadi: *${LETTERS[prevQ.ans]}. ${prevQ.opts[prevQ.ans]}*\n\nLanjut soal berikutnya!`,
        },
      };
    }

    if (existing) {
      const png = await renderQuestionCardPng(existing);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `Masih ada kuis berjalan (*Soal ${existing.index + 1}/${existing.questions.length}*)! Langsung ketik *A / B / C / D* di chat.\nAtau \`${prefix}kuis skip\` / \`${prefix}kuis stop\`.`,
        },
      };
    }

    // Parse count & category flexibly (e.g. `.kuis 7 indonesia` or `.kuis sains`)
    let count = 5;
    let cat = 'campur';
    const validCats = new Set(['umum', 'indonesia', 'sains', 'hiburan', 'campur']);
    for (const tok of args) {
      const low = String(tok || '').toLowerCase();
      if (/^\d+$/.test(low)) count = Math.max(3, Math.min(10, Number(low)));
      else if (validCats.has(low)) cat = low;
    }

    const pool = cat === 'campur' ? QUESTION_BANK : QUESTION_BANK.filter((item) => item.cat === cat);
    const chosen = shuffle(pool).slice(0, Math.min(count, pool.length));

    const session = {
      chatId,
      host: normalizePhone(senderNumber),
      hostName: senderName || 'Host',
      questions: chosen,
      index: 0,
      scores: {},
      wrongThisRound: new Set(),
      lastWinner: null,
      updatedAt: Date.now(),
    };
    activeQuizzes.set(chatId, session);

    const png = await renderQuestionCardPng(session);
    return {
      media: {
        type: 'image',
        buffer: png,
        mimeType: 'image/png',
        caption: [
          `⚡ *KUIS REBUTAN DIMULAI!* (${chosen.length} Soal • Kategori: *${cat.toUpperCase()}*)`,
          'Siapa paling cepat jawab benar dapat *+100 poin* + bonus *combo streak*!',
          '',
          `Langsung ketik *A*, *B*, *C*, atau *D* tanpa prefix!`,
          `_Kontrol: \`${prefix}kuis skip\` atau \`${prefix}kuis stop\`_`,
        ].join('\n'),
      },
    };
  },
};
