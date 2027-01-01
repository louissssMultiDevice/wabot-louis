'use strict';

/**
 * plugins/entertainment/tournament.js — Turnamen Bracket / Sistem Gugur (.turnamen / .bracket)
 * Supports 4-player and 8-player knockout voting tournaments with live SVG->PNG bracket tree!
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section } = require('../../lib/formatter');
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

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildMatches(participants) {
  const count = participants.length; // 4 or 8
  const matches = [];
  if (count === 8) {
    for (let i = 0; i < 4; i++) {
      matches.push({ round: 'QF', label: `Perempat Final ${i + 1}`, a: participants[i * 2], b: participants[i * 2 + 1], winner: null, votes: {} });
    }
    matches.push({ round: 'SF', label: 'Semifinal 1', a: null, b: null, winner: null, votes: {} });
    matches.push({ round: 'SF', label: 'Semifinal 2', a: null, b: null, winner: null, votes: {} });
    matches.push({ round: 'F', label: 'Grand Final', a: null, b: null, winner: null, votes: {} });
  } else {
    matches.push({ round: 'SF', label: 'Semifinal 1', a: participants[0], b: participants[1], winner: null, votes: {} });
    matches.push({ round: 'SF', label: 'Semifinal 2', a: participants[2], b: participants[3], winner: null, votes: {} });
    matches.push({ round: 'F', label: 'Grand Final', a: null, b: null, winner: null, votes: {} });
  }
  return matches;
}

function countVotes(match) {
  let va = 0;
  let vb = 0;
  for (const v of Object.values(match.votes || {})) {
    if (v === 1) va++;
    else if (v === 2) vb++;
  }
  return { va, vb, total: va + vb };
}

function advanceWinnerIntoNextMatch(t, matchIdx, winner) {
  const is8 = t.size === 8;
  if (is8) {
    if (matchIdx === 0) t.matches[4].a = winner;
    else if (matchIdx === 1) t.matches[4].b = winner;
    else if (matchIdx === 2) t.matches[5].a = winner;
    else if (matchIdx === 3) t.matches[5].b = winner;
    else if (matchIdx === 4) t.matches[6].a = winner;
    else if (matchIdx === 5) t.matches[6].b = winner;
    else if (matchIdx === 6) {
      t.champion = winner;
      t.status = 'finished';
      t.finishedAt = new Date().toISOString();
    }
  } else {
    if (matchIdx === 0) t.matches[2].a = winner;
    else if (matchIdx === 1) t.matches[2].b = winner;
    else if (matchIdx === 2) {
      t.champion = winner;
      t.status = 'finished';
      t.finishedAt = new Date().toISOString();
    }
  }
}

function drawSlotBox(x, y, w, h, label, votes, isWinner, isActive, isPending = false) {
  const bg = isWinner ? '#064e3b' : isActive ? '#312e81' : '#1e293b';
  const stroke = isWinner ? '#34d399' : isActive ? '#facc15' : '#334155';
  const textCol = isPending ? '#64748b' : isWinner ? '#a7f3d0' : '#f8fafc';
  const display = label ? String(label).slice(0, 14) : 'TBD';
  const voteChip = votes !== null && votes !== undefined
    ? `<text x="${x + w - 12}" y="${y + h / 2 + 1}" text-anchor="end" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="${isWinner ? '#34d399' : '#facc15'}">${votes}</text>`
    : '';
  return `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${bg}" stroke="${stroke}" stroke-width="${isActive || isWinner ? 2.2 : 1.2}"/>
    <text x="${x + 12}" y="${y + h / 2 + 1}" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="${isWinner || isActive ? 800 : 600}" fill="${textCol}">${esc(display)}</text>
    ${voteChip}
  `;
}

async function renderBracketPng(t) {
  const is8 = t.size === 8;
  const width = is8 ? 960 : 860;
  const height = is8 ? 640 : 540;
  const boxW = 180;
  const boxH = 38;
  const gapY = 8;

  const lines = [];
  const boxes = [];

  const drawMatch = (m, idx, x, topY) => {
    const isActive = t.status === 'open' && t.currentMatchIndex === idx;
    const { va, vb, total } = countVotes(m);
    const showVotes = isActive || m.winner !== null;
    boxes.push(
      drawSlotBox(x, topY, boxW, boxH, m.a, showVotes && total >= 0 ? va : null, m.winner && m.winner === m.a, isActive, !m.a)
    );
    boxes.push(
      drawSlotBox(x, topY + boxH + gapY, boxW, boxH, m.b, showVotes && total >= 0 ? vb : null, m.winner && m.winner === m.b, isActive, !m.b)
    );
    if (isActive) {
      boxes.push(`<text x="${x + boxW / 2}" y="${topY - 10}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="800" fill="#facc15">🔥 VOTING AKTIF</text>`);
    }
    return topY + boxH + gapY / 2;
  };

  if (is8) {
    // 4 QF matches on far left -> 2 SF -> 1 Final -> Champion
    const qfYs = [132, 248, 364, 480];
    const qfMids = qfYs.map((y, i) => drawMatch(t.matches[i], i, 36, y));
    const sf1Mid = (qfMids[0] + qfMids[1]) / 2;
    const sf2Mid = (qfMids[2] + qfMids[3]) / 2;
    drawMatch(t.matches[4], 4, 272, sf1Mid - (boxH + gapY / 2));
    drawMatch(t.matches[5], 5, 272, sf2Mid - (boxH + gapY / 2));
    const fMid = (sf1Mid + sf2Mid) / 2;
    drawMatch(t.matches[6], 6, 508, fMid - (boxH + gapY / 2));

    // Connectors QF -> SF
    lines.push(`<path d="M ${36 + boxW} ${qfMids[0]} H 244 V ${qfMids[1]} H ${36 + boxW} M 244 ${sf1Mid} H 272" fill="none" stroke="#475569" stroke-width="2"/>`);
    lines.push(`<path d="M ${36 + boxW} ${qfMids[2]} H 244 V ${qfMids[3]} H ${36 + boxW} M 244 ${sf2Mid} H 272" fill="none" stroke="#475569" stroke-width="2"/>`);
    // Connectors SF -> F
    lines.push(`<path d="M ${272 + boxW} ${sf1Mid} H 480 V ${sf2Mid} H ${272 + boxW} M 480 ${fMid} H 508" fill="none" stroke="#475569" stroke-width="2"/>`);
    // Connector F -> Champion
    lines.push(`<path d="M ${508 + boxW} ${fMid} H 736" fill="none" stroke="${t.champion ? '#facc15' : '#475569'}" stroke-width="2.5"/>`);

    // Champion Box
    const champBg = t.champion ? '#451a03' : '#0f172a';
    const champStroke = t.champion ? '#facc15' : '#334155';
    boxes.push(`
      <rect x="736" y="${fMid - 54}" width="188" height="108" rx="16" fill="${champBg}" stroke="${champStroke}" stroke-width="2.5"/>
      <text x="830" y="${fMid - 22}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#fde047">👑 JUARA</text>
      <text x="830" y="${fMid + 16}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#ffffff">${esc(t.champion ? t.champion.slice(0, 14) : '???')}</text>
    `);
  } else {
    // 4-player bracket
    const sfYs = [170, 336];
    const sfMids = sfYs.map((y, i) => drawMatch(t.matches[i], i, 56, y));
    const fMid = (sfMids[0] + sfMids[1]) / 2;
    drawMatch(t.matches[2], 2, 326, fMid - (boxH + gapY / 2));

    lines.push(`<path d="M ${56 + boxW} ${sfMids[0]} H 284 V ${sfMids[1]} H ${56 + boxW} M 284 ${fMid} H 326" fill="none" stroke="#475569" stroke-width="2.5"/>`);
    lines.push(`<path d="M ${326 + boxW} ${fMid} H 592" fill="none" stroke="${t.champion ? '#facc15' : '#475569'}" stroke-width="2.5"/>`);

    const champBg = t.champion ? '#451a03' : '#0f172a';
    const champStroke = t.champion ? '#facc15' : '#334155';
    boxes.push(`
      <rect x="592" y="${fMid - 58}" width="212" height="116" rx="18" fill="${champBg}" stroke="${champStroke}" stroke-width="2.5"/>
      <text x="698" y="${fMid - 24}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#fde047">👑 JUARA SEJATI</text>
      <text x="698" y="${fMid + 16}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#ffffff">${esc(t.champion ? t.champion.slice(0, 15) : '???')}</text>
    `);
  }

  const activeMatch = t.status === 'open' ? t.matches[t.currentMatchIndex] : null;
  const subTitle = t.champion
    ? `Turnamen selesai! Juara: ${t.champion} 🎉`
    : activeMatch
    ? `Babak sekarang: ${activeMatch.label} — ${activeMatch.a} vs ${activeMatch.b}`
    : '';

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="trBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0b1120"/>
      <stop offset="55%" stop-color="#171e38"/>
      <stop offset="100%" stop-color="#0c1a2e"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#trBg)"/>
  <circle cx="${width - 90}" cy="90" r="180" fill="#6366f1" opacity="0.14"/>
  <circle cx="90" cy="${height - 80}" r="160" fill="#facc15" opacity="0.08"/>

  <rect x="20" y="20" width="${width - 40}" height="${height - 40}" rx="24" fill="none" stroke="#334155" stroke-width="1.5"/>

  <text x="${width / 2}" y="58" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#38bdf8" letter-spacing="2.5">⚔️ NEARA TURNAMEN BRACKET (${t.size} PESERTA)</text>
  <text x="${width / 2}" y="96" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="32" font-weight="800" fill="#f8fafc">${esc(String(t.title || 'Turnamen Grup').slice(0, 34))}</text>
  <text x="${width / 2}" y="${height - 36}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="${t.champion ? '#fde047' : '#94a3b8'}">${esc(subTitle)}</text>

  ${lines.join('\n')}
  ${boxes.join('\n')}
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  name: 'tournament',
  description: 'Turnamen sistem gugur (4 atau 8 peserta) dengan bagan pohon visual & voting antar babak.',
  command: ['turnamen'],
  alias: ['bracket', 'bagan'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    turnamen: '`.turnamen buat <Judul> | <P1>, <P2>, <P3>, <P4>` (4 atau 8 peserta), `.turnamen vote 1|2`, `.turnamen next`, `.turnamen bagan`.',
  },
  renderBracketPng,
  async execute(ctx) {
    const { args, text, prefix, chatId, senderNumber, senderName, isAdmin, isOwner } = ctx;
    const sub = String(args[0] || '').toLowerCase();
    const list = Array.isArray(db.read('tournaments')) ? db.read('tournaments') : [];
    const activeIdx = list.findIndex((t) => t.chatId === chatId && t.status === 'open');
    const active = activeIdx >= 0 ? list[activeIdx] : null;

    if (!text || sub === 'bagan' || sub === 'status' || sub === 'cek') {
      if (!active) {
        return section('⚔️ TURNAMEN BRACKET NEARA', [
          'Belum ada turnamen aktif di obrolan ini.',
          '',
          '*Mulai turnamen (4 atau 8 peserta):*',
          `• \`${prefix}turnamen buat Makanan Terbaik | Nasi Padang, Bakso, Seblak, Mie Ayam\``,
          `• \`${prefix}turnamen buat Raja Grup | A, B, C, D, E, F, G, H\``,
        ].join('\n'));
      }
      const png = await renderBracketPng(active);
      const m = active.matches[active.currentMatchIndex];
      const { va, vb } = countVotes(m);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: [
            `⚔️ *${active.title}*`,
            `Babak: *${m.label}*`,
            `1️⃣ *${m.a}* (${va} suara)  vs  2️⃣ *${m.b}* (${vb} suara)`,
            '',
            `Vote: \`${prefix}turnamen vote 1\` atau \`${prefix}turnamen vote 2\``,
            `Lanjut babak: \`${prefix}turnamen next\``,
          ].join('\n'),
        },
      };
    }

    if (sub === 'buat' || sub === 'mulai' || sub === 'create') {
      if (active) return `Masih ada turnamen aktif: *${active.title}*. Selesaikan dulu atau \`${prefix}turnamen batal\`.`;
      const rest = text.slice(args[0].length).trim();
      const [rawTitle, rawParts] = rest.split('|').map((s) => s.trim());
      if (!rawTitle || !rawParts) {
        return `Contoh: \`${prefix}turnamen buat Makanan Favorit | Bakso, Seblak, Mie Ayam, Nasi Padang\``;
      }
      const participants = [...new Set(rawParts.split(',').map((p) => p.trim()).filter(Boolean))];
      if (participants.length !== 4 && participants.length !== 8) {
        return `Jumlah peserta wajib tepat *4 atau 8* agar bagan simetris (kamu memasukkan *${participants.length}* peserta).`;
      }
      const shuffled = shuffle(participants);
      const tournament = {
        id: generateId('TR').slice(0, 9).toUpperCase(),
        chatId,
        title: rawTitle.slice(0, 38),
        size: shuffled.length,
        matches: buildMatches(shuffled),
        currentMatchIndex: 0,
        champion: null,
        createdBy: normalizePhone(senderNumber),
        createdByName: senderName || 'Member',
        status: 'open',
        createdAt: new Date().toISOString(),
        finishedAt: null,
      };
      list.push(tournament);
      db.write('tournaments', list);

      const png = await renderBracketPng(tournament);
      const m = tournament.matches[0];
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: [
            `⚔️ *TURNAMEN DIMULAI: ${tournament.title}!*`,
            `Pertandingan Pembuka (*${m.label}*):`,
            `1️⃣ *${m.a}*  vs  2️⃣ *${m.b}*`,
            '',
            `Vote sekarang: \`${prefix}turnamen vote 1\` / \`${prefix}turnamen vote 2\``,
          ].join('\n'),
        },
      };
    }

    if (sub === 'vote' || sub === 'pilih') {
      if (!active) return `Belum ada turnamen aktif.`;
      const choice = String(args[1] || '').trim();
      const m = active.matches[active.currentMatchIndex];
      let side = 0;
      if (choice === '1' || choice.toLowerCase() === m.a.toLowerCase()) side = 1;
      else if (choice === '2' || choice.toLowerCase() === m.b.toLowerCase()) side = 2;
      else return `Pilih \`1\` (*${m.a}*) atau \`2\` (*${m.b}*).`;

      const voter = normalizePhone(senderNumber) || senderName || 'anon';
      m.votes[voter] = side;
      list[activeIdx] = active;
      db.write('tournaments', list);
      const { va, vb } = countVotes(m);
      return `✅ Vote masuk untuk *${side === 1 ? m.a : m.b}*!\nSkor sementara *${m.label}*: ${m.a} *${va}* — *${vb}* ${m.b}`;
    }

    if (sub === 'next' || sub === 'lanjut' || sub === 'tutup') {
      if (!active) return `Tidak ada turnamen aktif.`;
      const canAdvance = isOwner || isAdmin || normalizePhone(active.createdBy) === normalizePhone(senderNumber);
      if (!canAdvance) return 'Hanya pembuat turnamen, admin grup, atau owner yang bisa memajukan babak.';

      const idx = active.currentMatchIndex;
      const m = active.matches[idx];
      const { va, vb } = countVotes(m);
      let note = '';
      let winner = m.a;
      if (vb > va) winner = m.b;
      else if (va === vb) {
        winner = Math.random() < 0.5 ? m.a : m.b;
        note = ' _(imbang — ditentukan koin acak!)_';
      }
      m.winner = winner;
      advanceWinnerIntoNextMatch(active, idx, winner);
      if (active.status === 'open') {
        active.currentMatchIndex = idx + 1;
      }
      list[activeIdx] = active;
      db.write('tournaments', list);

      const png = await renderBracketPng(active);
      if (active.status === 'finished') {
        return {
          media: {
            type: 'image',
            buffer: png,
            mimeType: 'image/png',
            caption: `👑 *JUARA ${active.title.toUpperCase()}!*\n\n🏆 *${active.champion}*${note}\nSkor Final: ${m.a} ${va} — ${vb} ${m.b} 🎉`,
          },
        };
      }

      const nextM = active.matches[active.currentMatchIndex];
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: [
            `✅ *${m.label}* selesai! Pemenang: *${winner}*${note}`,
            '',
            `Lanjut ke *${nextM.label}*:`,
            `1️⃣ *${nextM.a}*  vs  2️⃣ *${nextM.b}*`,
            `Vote: \`${prefix}turnamen vote 1\` / \`${prefix}turnamen vote 2\``,
          ].join('\n'),
        },
      };
    }

    if (sub === 'batal' || sub === 'hapus' || sub === 'cancel') {
      if (!active) return `Tidak ada turnamen aktif.`;
      const canDel = isOwner || isAdmin || normalizePhone(active.createdBy) === normalizePhone(senderNumber);
      if (!canDel) return 'Hanya pembuat turnamen, admin grup, atau owner yang bisa membatalkan.';
      list.splice(activeIdx, 1);
      db.write('tournaments', list);
      return `🗑️ Turnamen *${active.title}* dibatalkan.`;
    }

    return `Perintah: \`buat\`, \`vote 1|2\`, \`next\`, \`bagan\`, \`batal\`.`;
  },
};
