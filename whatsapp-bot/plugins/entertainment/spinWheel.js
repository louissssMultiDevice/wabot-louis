'use strict';

/**
 * plugins/entertainment/spinWheel.js — Roda Putar & Kocokan Arisan (.spin / .arisan)
 * Vibrant SVG->PNG roulette wheel with pointer, confetti burst, winner highlight,
 * Apple Color Emojis, and persistent fair group arisan draw tracking.
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section, kvLines } = require('../../lib/formatter');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';

const SLICE_COLORS = [
  '#ec4899', '#8b5cf6', '#3b82f6', '#06b6d4',
  '#10b981', '#f59e0b', '#f97316', '#ef4444',
  '#a855f7', '#14b8a6', '#eab308', '#6366f1',
];

const SPIN_PRESETS = {
  makan: {
    title: 'Mau Makan Apa Hari Ini?',
    items: ['Nasi Padang', 'Mie Ayam', 'Seblak', 'Bakso', 'Ayam Geprek', 'Sushi', 'Sate', 'Warteg'],
  },
  dare: {
    title: 'Dare Tongkrongan 🔥',
    items: [
      'VN nyanyi 10 dtk',
      'Kirim foto galeri #3',
      'Ganti bio 1 jam',
      'Puji orang di atas',
      'Traktir es teh!',
      'Ketik pakai CAPSLOCK',
      'Cerita momen malu',
      'Spam stiker 3x',
    ],
  },
  truth: {
    title: 'Truth Tongkrongan 👀',
    items: [
      'Crush terakhir siapa?',
      'Kebohongan terbesar?',
      'Pernah ghosting?',
      'Chat paling malu?',
      'Kebiasaan aneh?',
      'Pengen balik ke siapa?',
      'Jajan termahal?',
      'Rahasia di grup ini?',
    ],
  },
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

function polarToCart(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function buildConfettiSvg(width, height, seed = 42) {
  const palette = ['#facc15', '#f472b6', '#38bdf8', '#34d399', '#c084fc', '#fb923c', '#ffffff'];
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const pieces = [];
  for (let i = 0; i < 42; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const w = 8 + Math.round(rand() * 10);
    const h = 4 + Math.round(rand() * 6);
    const rot = Math.round(rand() * 360);
    const col = palette[i % palette.length];
    const op = (0.35 + rand() * 0.55).toFixed(2);
    if (i % 4 === 0) {
      pieces.push(`<circle cx="${x}" cy="${y}" r="${Math.round(h * 0.7)}" fill="${col}" opacity="${op}"/>`);
    } else {
      pieces.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${col}" opacity="${op}" transform="rotate(${rot} ${x} ${y})"/>`);
    }
  }
  return pieces.join('\n');
}

async function renderWheelPng({ title, items, winnerIndex, subtitle = '', badge = '🎰 NEARA SPIN WHEEL' }) {
  const width = 820;
  const height = 880;
  const cx = 410;
  const cy = 446;
  const r = 248;

  const list = items.slice(0, 16);
  const safeWinnerIdx = Math.max(0, Math.min(list.length - 1, Number(winnerIndex) || 0));
  const winnerLabel = String(list[safeWinnerIdx] || '-');
  const sliceAngle = 360 / Math.max(1, list.length);

  // Rotate wheel so the center of the winning slice aligns straight up at 0 deg (under pointer)
  const rotationOffset = -(safeWinnerIdx * sliceAngle + sliceAngle / 2);

  const slicesSvg = list
    .map((label, idx) => {
      const startA = idx * sliceAngle + rotationOffset;
      const endA = (idx + 1) * sliceAngle + rotationOffset;
      const midA = startA + sliceAngle / 2;
      const p1 = polarToCart(cx, cy, r, startA);
      const p2 = polarToCart(cx, cy, r, endA);
      const largeArc = sliceAngle > 180 ? 1 : 0;
      const isWin = idx === safeWinnerIdx;
      const fill = list.length === 1 ? '#f59e0b' : SLICE_COLORS[idx % SLICE_COLORS.length];

      const pathD = list.length === 1
        ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.1} ${cy - r} Z`
        : `M ${cx} ${cy} L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} Z`;

      const textR = r * 0.62;
      const tp = polarToCart(cx, cy, textR, midA);
      let textRot = midA - 90;
      if (textRot > 90 || textRot < -90) textRot += 180;
      const shortLabel = String(label || '').trim().slice(0, list.length > 10 ? 11 : 15);
      const fontSize = list.length > 12 ? 12 : list.length > 8 ? 14 : list.length > 5 ? 16 : 18;

      return `
        <path d="${pathD}" fill="${fill}" stroke="${isWin ? '#fef08a' : '#0f172a'}" stroke-width="${isWin ? 5 : 3}" opacity="${isWin ? 1 : 0.88}"/>
        <text x="${tp.x.toFixed(1)}" y="${tp.y.toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="800" fill="#ffffff" transform="rotate(${textRot.toFixed(1)} ${tp.x.toFixed(1)} ${tp.y.toFixed(1)})">${esc(shortLabel)}</text>
      `;
    })
    .join('\n');

  // Rim bulbs around the roulette circle
  const bulbsSvg = Array.from({ length: 24 }, (_, i) => {
    const bp = polarToCart(cx, cy, r + 15, i * 15);
    const col = i % 2 === 0 ? '#fde047' : '#ffffff';
    return `<circle cx="${bp.x.toFixed(1)}" cy="${bp.y.toFixed(1)}" r="4.5" fill="${col}"/>`;
  }).join('\n');

  const confetti = buildConfettiSvg(width, height, winnerLabel.length * 997 + list.length * 37);

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="spBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e1040"/>
      <stop offset="50%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#16213e"/>
    </linearGradient>
    <radialGradient id="wheelGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#facc15" stop-opacity="0.30"/>
      <stop offset="100%" stop-color="#facc15" stop-opacity="0"/>
    </radialGradient>
    <filter id="drop" x="-10%" y="-10%" width="120%" height="120%">
      <feDropShadow dx="0" dy="10" stdDeviation="16" flood-color="#000000" flood-opacity="0.5"/>
    </filter>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#spBg)"/>
  ${confetti}
  <circle cx="${cx}" cy="${cy}" r="330" fill="url(#wheelGlow)"/>

  <!-- Header -->
  <text x="${cx}" y="58" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#fde047" letter-spacing="2.5">${esc(badge)}</text>
  <text x="${cx}" y="106" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="36" font-weight="800" fill="#f8fafc">${esc(String(title || 'Roda Keberuntungan').slice(0, 32))}</text>
  ${subtitle ? `<text x="${cx}" y="138" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="600" fill="#94a3b8">${esc(subtitle)}</text>` : ''}

  <!-- Outer Wheel Ring -->
  <circle cx="${cx}" cy="${cy}" r="${r + 26}" fill="#0f172a" stroke="#facc15" stroke-width="4" filter="url(#drop)"/>
  ${bulbsSvg}
  ${slicesSvg}

  <!-- Center Hub -->
  <circle cx="${cx}" cy="${cy}" r="42" fill="#0f172a" stroke="#fde047" stroke-width="5"/>
  <circle cx="${cx}" cy="${cy}" r="30" fill="#f59e0b"/>
  <text x="${cx}" y="${cy + 2}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="22">⭐</text>

  <!-- Golden Top Pointer -->
  <polygon points="${cx - 24},${cy - r - 44} ${cx + 24},${cy - r - 44} ${cx},${cy - r + 14}" fill="#facc15" stroke="#78350f" stroke-width="3" filter="url(#drop)"/>
  <circle cx="${cx}" cy="${cy - r - 38}" r="7" fill="#fef9c3"/>

  <!-- Winner Banner -->
  <rect x="76" y="742" width="${width - 152}" height="96" rx="22" fill="#1e1b4b" fill-opacity="0.95" stroke="#facc15" stroke-width="2.5" filter="url(#drop)"/>
  <text x="${cx}" y="776" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#fde047" letter-spacing="2">🎉 TERPILIH! 🎉</text>
  <text x="${cx}" y="816" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="32" font-weight="800" fill="#ffffff">${esc(winnerLabel.slice(0, 28))}</text>

  <text x="${cx}" y="862" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="600" fill="#64748b">NEARA PARTY • RODA PUTAR &amp; ARISAN</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

function getOrInitArisan(chatId) {
  const list = Array.isArray(db.read('arisan')) ? db.read('arisan') : [];
  let entry = list.find((a) => a.chatId === chatId);
  if (!entry) {
    entry = {
      chatId,
      participants: [],
      winners: [], // [{ name, round, drawnAt }]
      round: 0,
      updatedAt: new Date().toISOString(),
    };
  }
  return { list, entry };
}

function saveArisan(list, entry) {
  const idx = list.findIndex((a) => a.chatId === entry.chatId);
  entry.updatedAt = new Date().toISOString();
  if (idx === -1) list.push(entry);
  else list[idx] = entry;
  db.write('arisan', list);
}

function parseListItems(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  const sep = s.includes('|') ? '|' : s.includes('\n') ? '\n' : ',';
  return [...new Set(s.split(sep).map((x) => x.trim()).filter(Boolean))].slice(0, 24);
}

module.exports = {
  name: 'spinwheel',
  description: 'Roda putar roulette visual & kocokan arisan grup adil dengan catatan pemenang dan efek konfeti.',
  command: ['spin', 'arisan'],
  alias: ['wheel', 'roulette', 'kocok'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    spin: '`.spin A | B | C`, `.spin makan`, `.spin dare`, atau `.spin truth`.',
    arisan: '`.arisan set Budi, Siti, Ani` lalu `.arisan kocok`, `.arisan status`, `.arisan reset`.',
  },
  renderWheelPng,
  async execute(ctx) {
    const { command, args, text, prefix, chatId } = ctx;
    const isArisan = String(command || '').toLowerCase() === 'arisan' || String(command || '').toLowerCase() === 'kocok';
    const sub = String(args[0] || '').toLowerCase();

    // ---- ARISAN MODE ----
    if (isArisan) {
      const { list, entry } = getOrInitArisan(chatId);

      if (!text || sub === 'status' || sub === 'list' || sub === 'daftar') {
        if (entry.participants.length === 0) {
          return section('🎰 ARISAN NEARA', [
            'Belum ada daftar peserta arisan di obrolan ini.',
            '',
            '*Cara pakai:*',
            `• \`${prefix}arisan set Budi, Siti, Ani, Rafi\``,
            `• \`${prefix}arisan tambah Dimas\``,
            `• \`${prefix}arisan kocok\` — Putar roda & catat pemenang`,
            `• \`${prefix}arisan reset\` — Mulai periode arisan baru`,
          ].join('\n'));
        }
        const wonSet = new Set(entry.winners.map((w) => w.name.toLowerCase()));
        const remaining = entry.participants.filter((p) => !wonSet.has(p.toLowerCase()));
        const wonLines = entry.winners.length > 0
          ? entry.winners.map((w) => `  • Putaran #${w.round}: *${w.name}*`).join('\n')
          : '  _Belum ada yang keluar_';
        return section('🎰 STATUS ARISAN GRUP', [
          ...kvLines([
            ['Total Peserta', `${entry.participants.length} orang`],
            ['Sudah Menang', `${entry.winners.length} orang`],
            ['Sisa Belum', `${remaining.length} orang`],
          ]),
          '',
          '*Riwayat Pemenang:*',
          wonLines,
          '',
          remaining.length > 0
            ? `Sisa: ${remaining.join(', ')}\nKetik \`${prefix}arisan kocok\` untuk putaran berikutnya!`
            : `Semua peserta sudah menang! Ketik \`${prefix}arisan reset\` untuk periode baru.`,
        ].join('\n'));
      }

      if (sub === 'set' || sub === 'isi') {
        const names = parseListItems(text.slice(args[0].length).trim());
        if (names.length < 2) return `Minimal 2 peserta. Contoh: \`${prefix}arisan set Budi, Siti, Ani, Rafi\``;
        entry.participants = names;
        entry.winners = [];
        entry.round = 0;
        saveArisan(list, entry);
        return section('✅ PESERTA ARISAN DISIMPAN', `${names.length} peserta: ${names.join(', ')}\n\nPutar sekarang: \`${prefix}arisan kocok\``);
      }

      if (sub === 'tambah' || sub === 'add') {
        const names = parseListItems(text.slice(args[0].length).trim());
        if (names.length === 0) return `Contoh: \`${prefix}arisan tambah Dimas\``;
        for (const n of names) {
          if (!entry.participants.some((p) => p.toLowerCase() === n.toLowerCase())) {
            entry.participants.push(n);
          }
        }
        saveArisan(list, entry);
        return `✅ Berhasil ditambahkan. Total peserta arisan sekarang: *${entry.participants.length} orang*.`;
      }

      if (sub === 'hapus' || sub === 'del') {
        const target = args.slice(1).join(' ').trim().toLowerCase();
        if (!target) return `Contoh: \`${prefix}arisan hapus Budi\``;
        entry.participants = entry.participants.filter((p) => p.toLowerCase() !== target);
        entry.winners = entry.winners.filter((w) => w.name.toLowerCase() !== target);
        saveArisan(list, entry);
        return `🗑️ Peserta *${target}* dihapus dari arisan.`;
      }

      if (sub === 'reset') {
        entry.winners = [];
        entry.round = 0;
        saveArisan(list, entry);
        return section('🔄 ARISAN DIRESET', `Semua *${entry.participants.length} peserta* siap dikocok lagi dari Putaran #1!\nKetik \`${prefix}arisan kocok\`.`);
      }

      if (sub === 'kocok' || sub === 'putar' || sub === 'draw' || sub === 'spin') {
        if (entry.participants.length === 0) {
          return `Belum ada peserta. Isi dulu dengan \`${prefix}arisan set Budi, Siti, Ani\`.`;
        }
        const wonSet = new Set(entry.winners.map((w) => w.name.toLowerCase()));
        const remaining = entry.participants.filter((p) => !wonSet.has(p.toLowerCase()));
        if (remaining.length === 0) {
          return section('🎉 ARISAN SELESAI!', `Semua peserta sudah pernah keluar!\nKetik \`${prefix}arisan reset\` untuk memulai putaran baru.`);
        }
        const winIdx = Math.floor(Math.random() * remaining.length);
        const winner = remaining[winIdx];
        entry.round = Number(entry.round || 0) + 1;
        entry.winners.push({ name: winner, round: entry.round, drawnAt: new Date().toISOString() });
        saveArisan(list, entry);

        const png = await renderWheelPng({
          badge: `🎊 KOCOKAN ARISAN • PUTARAN #${entry.round}`,
          title: 'Siapa yang Dapat Hari Ini?',
          subtitle: `${remaining.length - 1} peserta tersisa untuk putaran berikutnya`,
          items: remaining,
          winnerIndex: winIdx,
        });

        return {
          media: {
            type: 'image',
            buffer: png,
            mimeType: 'image/png',
            caption: [
              `🎉 *SELAMAT ${winner.toUpperCase()}!*`,
              `Menang Arisan *Putaran #${entry.round}*!`,
              '',
              remaining.length - 1 > 0
                ? `Sisa belum dapat: *${remaining.length - 1} orang*`
                : '🏁 Semua peserta sudah dapat giliran! Ketik `.arisan reset` untuk periode baru.',
            ].join('\n'),
          },
        };
      }

      return `Perintah arisan: \`${prefix}arisan set\`, \`kocok\`, \`status\`, \`tambah\`, \`hapus\`, atau \`reset\`.`;
    }

    // ---- SPIN WHEEL MODE ----
    if (!text) {
      return section('🎡 RODA PUTAR NEARA', [
        '*Cara pakai:*',
        `• \`${prefix}spin Budi | Siti | Ani | Rafi\``,
        `• \`${prefix}spin Bakso, Mie Ayam, Seblak, Sushi\``,
        '',
        '*Preset Seru:*',
        `• \`${prefix}spin makan\` — Bingung mau makan apa`,
        `• \`${prefix}spin dare\` — Tantangan tongkrongan 🔥`,
        `• \`${prefix}spin truth\` — Pertanyaan jujur 👀`,
        `• \`${prefix}arisan\` — Mode kocokan arisan adil`,
      ].join('\n'));
    }

    let title = 'Roda Keberuntungan';
    let items = [];
    if (SPIN_PRESETS[sub]) {
      title = SPIN_PRESETS[sub].title;
      items = SPIN_PRESETS[sub].items;
    } else {
      items = parseListItems(text);
    }

    if (items.length < 2) {
      return `Masukkan minimal 2 pilihan! Contoh: \`${prefix}spin Kopi | Teh | Boba | Matcha\``;
    }

    const winIdx = Math.floor(Math.random() * items.length);
    const winner = items[winIdx];
    const png = await renderWheelPng({
      title,
      subtitle: `Diputar dari ${items.length} pilihan`,
      items,
      winnerIndex: winIdx,
    });

    return {
      media: {
        type: 'image',
        buffer: png,
        mimeType: 'image/png',
        caption: `🎡 *Roda berhenti di:*\n\n🏆 *${winner}*`,
      },
    };
  },
};
