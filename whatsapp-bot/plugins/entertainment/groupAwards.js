'use strict';

/**
 * plugins/entertainment/groupAwards.js — Malam Penganugerahan Grup (.award / .awards)
 * Create fun award categories, let members vote, and unveil a gold Oscar-stage podium 1-2-3 PNG!
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section, kvLines } = require('../../lib/formatter');
const { generateId, normalizePhone } = require('../../lib/helpers');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(name) {
  const parts = String(name || 'N').replace(/[^a-zA-Z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'N').slice(0, 2).toUpperCase();
}

function tallyAward(award) {
  const counts = new Map();
  if (Array.isArray(award.nominees)) {
    for (const nom of award.nominees) counts.set(nom, 0);
  }
  const votesObj = award.votes && typeof award.votes === 'object' ? award.votes : {};
  for (const choice of Object.values(votesObj)) {
    const clean = String(choice || '').trim();
    if (!clean) continue;
    // Match case-insensitively with existing nominee key
    const existing = [...counts.keys()].find((k) => k.toLowerCase() === clean.toLowerCase());
    const key = existing || clean;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, votes]) => ({ name, votes }))
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
}

async function renderAwardPodiumPng(award, ranking, isFinal = true) {
  const width = 860;
  const height = 740;
  const totalVotes = Object.keys(award.votes || {}).length;
  const first = ranking[0] || { name: '-', votes: 0 };
  const second = ranking[1] || null;
  const third = ranking[2] || null;

  const year = new Date(award.closedAt || award.createdAt || Date.now()).getFullYear();

  // Confetti / golden sparkles
  const confetti = Array.from({ length: 34 }, (_, i) => {
    const x = (i * 73 + 29) % width;
    const y = (i * 119 + 41) % 440;
    const col = i % 3 === 0 ? '#fde047' : i % 3 === 1 ? '#f59e0b' : '#ffffff';
    const r = 2 + (i % 4);
    const op = (0.28 + (i % 5) * 0.12).toFixed(2);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${col}" opacity="${op}"/>`;
  }).join('\n');

  const drawAvatar = (cx, cy, radius, person, ringCol, bgCol, medal) => {
    if (!person) return '';
    return `
      <circle cx="${cx}" cy="${cy}" r="${radius + 5}" fill="${ringCol}" opacity="0.32"/>
      <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${bgCol}" stroke="${ringCol}" stroke-width="4"/>
      <text x="${cx}" y="${cy + 2}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="${Math.round(radius * 0.62)}" font-weight="800" fill="#ffffff">${esc(getInitials(person.name))}</text>
      <text x="${cx}" y="${cy - radius - 14}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${radius > 44 ? 32 : 26}">${medal}</text>
      <text x="${cx}" y="${cy + radius + 28}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${radius > 44 ? 22 : 18}" font-weight="800" fill="#f8fafc">${esc(person.name.slice(0, 14))}</text>
      <text x="${cx}" y="${cy + radius + 50}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="${ringCol}">${person.votes} suara</text>
    `;
  };

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="awBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#09090b"/>
      <stop offset="55%" stop-color="#1c1408"/>
      <stop offset="100%" stop-color="#0f0b05"/>
    </linearGradient>
    <linearGradient id="goldBar" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#facc15"/>
      <stop offset="100%" stop-color="#b45309"/>
    </linearGradient>
    <linearGradient id="silverBar" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#cbd5e1"/>
      <stop offset="100%" stop-color="#475569"/>
    </linearGradient>
    <linearGradient id="bronzeBar" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fb923c"/>
      <stop offset="100%" stop-color="#7c2d12"/>
    </linearGradient>
    <linearGradient id="spot1" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fde047" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#fde047" stop-opacity="0"/>
    </linearGradient>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#awBg)"/>
  <!-- Stage spotlights -->
  <polygon points="180,0 40,740 360,740" fill="url(#spot1)" opacity="0.5"/>
  <polygon points="430,0 240,740 620,740" fill="url(#spot1)"/>
  <polygon points="680,0 500,740 820,740" fill="url(#spot1)" opacity="0.5"/>
  ${confetti}

  <!-- Border frame -->
  <rect x="26" y="26" width="${width - 52}" height="${height - 52}" rx="28" fill="none" stroke="#f59e0b" stroke-opacity="0.5" stroke-width="2"/>

  <!-- Header -->
  <text x="${width / 2}" y="76" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#facc15" letter-spacing="3">${isFinal ? '🏆 NEARA AWARDS • ' + year : '📊 KLASEMEN SEMENTARA AWARDS'}</text>
  <text x="${width / 2}" y="128" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="38" font-weight="800" fill="#fef3c7">${esc(String(award.title || 'Award Grup').slice(0, 30))}</text>
  <text x="${width / 2}" y="162" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="17" font-weight="500" fill="#d6d3d1">${esc(award.groupName || 'Grup WhatsApp')}  •  ${totalVotes} suara terkumpul</text>

  <!-- Podium avatars -->
  ${drawAvatar(430, 290, 52, first, '#facc15', '#854d0e', '👑')}
  ${second ? drawAvatar(210, 366, 42, second, '#cbd5e1', '#334155', '🥈') : ''}
  ${third ? drawAvatar(650, 396, 38, third, '#fb923c', '#7c2d12', '🥉') : ''}

  <!-- Podium pillars -->
  <rect x="120" y="486" width="180" height="176" rx="16" fill="url(#silverBar)" opacity="0.92"/>
  <text x="210" y="556" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="56" font-weight="800" fill="#0f172a" opacity="0.38">2</text>

  <rect x="330" y="424" width="200" height="238" rx="18" fill="url(#goldBar)"/>
  <text x="430" y="510" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="68" font-weight="800" fill="#451a03" opacity="0.32">1</text>
  <text x="430" y="632" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#451a03" letter-spacing="1.5">${isFinal ? 'JUARA UTAMA' : 'MEMIMPIN'}</text>

  <rect x="560" y="516" width="180" height="146" rx="16" fill="url(#bronzeBar)" opacity="0.92"/>
  <text x="650" y="582" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="52" font-weight="800" fill="#431407" opacity="0.40">3</text>

  <!-- Stage floor -->
  <rect x="64" y="656" width="${width - 128}" height="12" rx="6" fill="#78350f"/>

  <!-- Footer -->
  <text x="${width / 2}" y="696" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13" font-weight="700" fill="#a8a29e" letter-spacing="2">NEARA MALAM PENGANUGERAHAN ✨</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  name: 'groupawards',
  description: 'Malam Penganugerahan Grup (.award): bikin nominasi kocak, voting bareng, dan rilis poster podium emas 1-2-3.',
  command: ['award'],
  alias: ['awards', 'penganugerahan'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    award: '`.award buat <Kategori> | <Nama1>, <Nama2>, <Nama3>`, `.award vote <nama/no>`, `.award status`, `.award tutup`, `.award riwayat`.',
  },
  renderAwardPodiumPng,
  tallyAward,
  async execute(ctx) {
    const { args, text, prefix, chatId, groupName, senderNumber, senderName, isAdmin, isOwner } = ctx;
    const sub = String(args[0] || '').toLowerCase();
    const list = Array.isArray(db.read('awards')) ? db.read('awards') : [];
    const activeIdx = list.findIndex((a) => a.chatId === chatId && a.status === 'open');
    const active = activeIdx >= 0 ? list[activeIdx] : null;

    // 1. Default status / help
    if (!text || sub === 'status' || sub === 'cek' || sub === 'list') {
      if (!active) {
        return section('🏆 MALAM PENGANUGERAHAN GRUP', [
          'Belum ada sesi voting award yang sedang berjalan.',
          '',
          '*Mulai acara:*',
          `• \`${prefix}award buat Si Paling Ngaret | Budi, Siti, Ani, Rafi\``,
          `• \`${prefix}award buat Terkocak 2026\` _(bebas vote nama siapa saja!)_`,
          '',
          `Lihat arsip pemenang: \`${prefix}award riwayat\``,
        ].join('\n'));
      }
      const ranking = tallyAward(active);
      const totalVotes = Object.keys(active.votes || {}).length;
      const lines = ranking.length > 0
        ? ranking.map((r, i) => `${i + 1}. *${r.name}* — ${r.votes} suara`)
        : ['_Belum ada suara masuk_'];
      return section(`🏆 ${active.title.toUpperCase()}`, [
        ...lines,
        '',
        `Total voting: *${totalVotes} suara*`,
        `Vote: \`${prefix}award vote <nomor/nama>\``,
        `Tutup & rilis podium: \`${prefix}award tutup\``,
      ].join('\n'));
    }

    // 2. Create award session
    if (sub === 'buat' || sub === 'mulai' || sub === 'create' || sub === 'new') {
      if (active) {
        return `Masih ada award aktif: *${active.title}*. Tutup dulu dengan \`${prefix}award tutup\` sebelum membuat yang baru.`;
      }
      const rest = text.slice(args[0].length).trim();
      const [rawTitle, rawNoms] = rest.split('|').map((s) => s.trim());
      if (!rawTitle) {
        return `Contoh: \`${prefix}award buat Si Paling Ngaret | Budi, Siti, Ani\``;
      }
      const nominees = rawNoms
        ? [...new Set(rawNoms.split(',').map((n) => n.trim()).filter(Boolean))].slice(0, 12)
        : [];
      const award = {
        id: generateId('AW').slice(0, 9).toUpperCase(),
        chatId,
        groupName: groupName || 'Grup WhatsApp',
        title: rawTitle.slice(0, 42),
        nominees,
        votes: {},
        createdBy: normalizePhone(senderNumber),
        createdByName: senderName || 'Member',
        status: 'open',
        createdAt: new Date().toISOString(),
        closedAt: null,
      };
      list.push(award);
      db.write('awards', list);

      const nomText = nominees.length > 0
        ? nominees.map((n, i) => `${i + 1}. ${n}`).join('\n')
        : '_Mode bebas: member bisa vote nama siapa saja!_';

      return section('🏆 VOTING AWARD DIBUKA!', [
        `Kategori: *${award.title}*`,
        '',
        '*Nominasi:*',
        nomText,
        '',
        `Cara vote: \`${prefix}award vote <${nominees.length > 0 ? 'nomor/nama' : 'nama'}>\``,
        `Umumkan pemenang: \`${prefix}award tutup\``,
      ].join('\n'));
    }

    // 3. Cast vote
    if (sub === 'vote' || sub === 'pilih') {
      if (!active) {
        return `Belum ada voting award aktif. Buat dengan \`${prefix}award buat <Kategori> | <Nama1>, <Nama2>\`.`;
      }
      const choiceRaw = args.slice(1).join(' ').trim();
      if (!choiceRaw) return `Contoh: \`${prefix}award vote ${active.nominees[0] || 'Budi'}\``;

      let chosen = choiceRaw;
      const numIdx = parseInt(choiceRaw, 10);
      if (Number.isFinite(numIdx) && numIdx >= 1 && numIdx <= active.nominees.length && /^\d+$/.test(choiceRaw)) {
        chosen = active.nominees[numIdx - 1];
      } else if (active.nominees.length > 0) {
        const matched = active.nominees.find((n) => n.toLowerCase() === choiceRaw.toLowerCase());
        if (!matched) {
          return `Nominasi *"${choiceRaw}"* tidak ada di daftar.\nPilih nomor 1–${active.nominees.length} atau tulis persis namanya.`;
        }
        chosen = matched;
      }

      const voterKey = normalizePhone(senderNumber) || senderName || 'anon';
      const hadPrev = Boolean(active.votes[voterKey]);
      active.votes[voterKey] = chosen.slice(0, 28);
      list[activeIdx] = active;
      db.write('awards', list);

      const totalVotes = Object.keys(active.votes).length;
      return `✅ ${hadPrev ? 'Suaramu diubah ke' : 'Suara masuk untuk'} *${chosen}* di kategori *${active.title}*!\n_Total suara terkumpul: ${totalVotes}_`;
    }

    // 4. Preview current podium PNG
    if (sub === 'podium' || sub === 'klasemen') {
      if (!active) return `Belum ada voting award aktif.`;
      const ranking = tallyAward(active);
      const png = await renderAwardPodiumPng(active, ranking, false);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `📊 Klasemen sementara *${active.title}*`,
        },
      };
    }

    // 5. Close award & unveil gold podium poster!
    if (sub === 'tutup' || sub === 'selesai' || sub === 'close' || sub === 'umumkan') {
      if (!active) return `Tidak ada voting award aktif untuk ditutup.`;
      const canClose = isOwner || isAdmin || normalizePhone(active.createdBy) === normalizePhone(senderNumber);
      if (!canClose) return 'Hanya pembuat acara, admin grup, atau owner yang bisa menutup voting ini.';

      const ranking = tallyAward(active);
      active.status = 'closed';
      active.closedAt = new Date().toISOString();
      active.winner = ranking[0]?.name || '-';
      active.winnerVotes = ranking[0]?.votes || 0;
      list[activeIdx] = active;
      db.write('awards', list);

      const png = await renderAwardPodiumPng(active, ranking, true);
      const summaryLines = ranking.slice(0, 3).map((r, i) => `${['🥇', '🥈', '🥉'][i]} *${r.name}* (${r.votes} suara)`);

      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: [
            `🏆 *PEMENANG ${active.title.toUpperCase()}!*`,
            '',
            ...summaryLines,
            '',
            `Total suara: *${Object.keys(active.votes || {}).length}* 🎉`,
          ].join('\n'),
        },
      };
    }

    // 6. History / Hall of Fame
    if (sub === 'riwayat' || sub === 'arsip' || sub === 'hof') {
      const closed = list.filter((a) => a.chatId === chatId && a.status === 'closed').slice(-10).reverse();
      if (closed.length === 0) return section('🏛️ HALL OF FAME', 'Belum ada pemenang award tercatat di obrolan ini.');
      const lines = closed.map((a, i) => `${i + 1}. 🏆 *${a.title}* — dimenangkan *${a.winner}* (${a.winnerVotes} suara)`);
      return section('🏛️ HALL OF FAME AWARDS', lines.join('\n'));
    }

    return section('🏆 MALAM PENGANUGERAHAN', `Perintah: \`buat\`, \`vote\`, \`status\`, \`podium\`, \`tutup\`, \`riwayat\`.\nContoh: \`${prefix}award buat Terkocak 2026 | Budi, Siti, Ani\``);
  },
};
