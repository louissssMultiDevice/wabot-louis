'use strict';

/**
 * liveSession.js — Interactive Web Session Launcher & Signature Visual Card Generator
 * Commands:
 *  - .sesi <splitbill|bracket|board> <judul> : Buat link web interaktif + kartu QR Neara Signature
 *  - .sesilist                               : Daftar sesi web aktif
 *  - .sesitutup <ID>                         : Tutup sesi & kirim rekap akhir
 *  - .sigcard <judul>|<isi>                  : Render kartu identitas visual Neara Signature
 */

const sessionHub = require('../../system/sessionHub');
const { renderSignatureCard } = require('../../lib/signatureRenderer');
const { parsePipeArgs, resolvePublicBaseUrl } = require('../../lib/helpers');
const { section } = require('../../lib/formatter');

function normalizeSessionType(raw) {
  const t = String(raw || '').toLowerCase().trim();
  if (['split', 'splitbill', 'patungan', 'bill', 'nota'].includes(t)) return { type: 'splitbill', gameType: '' };
  if (['bracket', 'turnamen', 'bagan', 'cup'].includes(t)) return { type: 'bracket', gameType: '' };
  if (['board', 'collab', 'papan', 'notes', 'catatan', 'checklist'].includes(t)) return { type: 'collab', gameType: '' };
  if (['catur', 'chess', 'ch', 'grandmaster', 'skak'].includes(t)) return { type: 'game', gameType: 'catur' };
  if (['ulartangga', 'snakes', 'ut', 'snakeladder'].includes(t)) return { type: 'game', gameType: 'ulartangga' };
  if (['ludo'].includes(t)) return { type: 'game', gameType: 'ludo' };
  if (['monopoli', 'monopoly'].includes(t)) return { type: 'game', gameType: 'monopoli' };
  if (['uno'].includes(t)) return { type: 'game', gameType: 'uno' };
  if (['poker', 'holdem', 'texas'].includes(t)) return { type: 'game', gameType: 'poker' };
  if (['sidang', 'court', 'pengadilan', 'vonis'].includes(t)) return { type: 'sidang', gameType: '' };
  if (['dengerbareng', 'listening', 'nobar', 'party', 'music', 'musik', 'radio'].includes(t)) return { type: 'listening', gameType: '' };
  if (['tarot', 'ramalan', 'peramal', 'kartu'].includes(t)) return { type: 'tarot', gameType: '' };
  if (['game', 'main'].includes(t)) return { type: 'game', gameType: 'catur' };
  return null;
}

const TYPE_LABEL = {
  splitbill: 'Patungan Live (Split Bill)',
  bracket: 'Bracket Turnamen Live',
  collab: 'Papan Catatan Bareng',
  game: 'Multiplayer Game Live',
  sidang: 'Sidang Grup Interaktif',
  listening: 'Denger Bareng Live',
  tarot: 'Neara Tarot Interaktif',
};

const GAME_LABEL = {
  catur: 'Catur Live (Canvas)',
  ulartangga: 'Ular Tangga Live',
  ludo: 'Ludo Live',
  monopoli: 'Monopoli Live',
  uno: 'UNO Live',
  poker: 'Poker Live',
};

module.exports = {
  name: 'livesession',
  description: 'Sesi web interaktif real-time (game multiplayer, catur, split bill, bracket, board) + kartu visual paten Neara Signature.',
  command: ['sesi', 'sesilist', 'sesitutup', 'sigcard'],
  alias: ['session', 'liveboard', 'nearacard'],
  category: 'Utilities',
  permission: 'public',
  async execute(ctx) {
    const { command, args, text, prefix, chatId, senderNumber, senderName } = ctx;

    if (command === 'sigcard') {
      const [title, body, subtitle] = parsePipeArgs(text);
      if (!title) {
        return `Gunakan: *${prefix}sigcard Judul | Isi ringkas | Subjudul (opsional)*`;
      }
      const card = await renderSignatureCard({
        variant: 'signature',
        title,
        subtitle: subtitle || `Issued for ${senderName}`,
        body: body || 'Identitas visual terverifikasi dari Neara Bot — Dekat Meski Jauh.',
        metaLeft: 'NEARA EDITION',
      });
      return {
        text: `◈ *Neara Signature Card* · \`${card.serialCode}\``,
        media: {
          type: 'image',
          buffer: card.buffer,
          mimeType: card.mimeType,
          fileName: card.fileName,
          caption: `${title} · ${card.serialCode}`,
        },
      };
    }

    if (command === 'sesilist') {
      const list = sessionHub.listSessions({ status: 'open', limit: 12 });
      if (list.length === 0) {
        return section(
          'Sesi Web Interaktif',
          `Belum ada sesi aktif.\nBuat baru dengan:\n• *${prefix}sesi catur Duel Malam*\n• *${prefix}sesi uno Nongkrong*\n• *${prefix}sesi splitbill Makan Malam*\n• *${prefix}sesi bracket Cup Futsal*`
        );
      }
      const base = resolvePublicBaseUrl();
      const lines = list.map(
        (s) => `• \`${s.id}\` — *${s.title}* (${s.type === 'game' ? (GAME_LABEL[s.gameType] || s.gameType) : (TYPE_LABEL[s.type] || s.type)})\n  ${base}/?session=${s.id}`
      );
      return section(`Sesi Aktif (${list.length})`, lines.join('\n\n'));
    }

    if (command === 'sesitutup') {
      const targetId = String(args[0] || '').trim().toUpperCase();
      if (!targetId) {
        return `Gunakan: *${prefix}sesitutup <ID_SESI>*`;
      }
      try {
        const closed = sessionHub.closeSession(targetId);
        return section('Sesi Ditutup', sessionHub.formatSessionSummaryText(closed));
      } catch (err) {
        return `Gagal menutup sesi: ${err.message}`;
      }
    }

    // .sesi <type> <title> or .sesi game <gameType> <title>
    const rawType = args[0] || '';
    let parsed = normalizeSessionType(rawType);
    let titleArgs = args.slice(1);
    if (String(rawType).toLowerCase() === 'game' && args[1]) {
      const subGame = normalizeSessionType(args[1]);
      if (subGame && subGame.type === 'game') {
        parsed = subGame;
        titleArgs = args.slice(2);
      }
    }
    if (parsed && parsed.type === 'tarot') {
      return `Tarot sekarang langsung kirim Canvas & Voice Note Peramal di chat tanpa perlu web! Ketik *${prefix}tarot ${titleArgs.join(' ').trim() || 'cinta'}*`;
    }
    if (!parsed) {
      return section(
        'Sesi Web Interaktif (WA ↔ Browser)',
        [
          'Buat link interaktif real-time yang hasilnya bisa langsung disinkronkan balik ke WhatsApp:',
          '',
          `• *${prefix}sesi catur <judul>* — Catur canvas halus + jam catur`,
          `• *${prefix}sesi ulartangga / ludo / monopoli / uno / poker <judul>*`,
          `• *${prefix}sesi splitbill <judul>* — Checklist patungan & status lunas`,
          `• *${prefix}sesi bracket <judul>* — Bagan turnamen klik pemenang`,
          `• *${prefix}sesi board <judul>* — Papan checklist & ide bareng`,
          `• *${prefix}sesi sidang <kasus>* — Sidang grup interaktif + vonis`,
          `• *${prefix}sesi dengerbareng <room>* — Listening party real-time`,
          '',
          `Cek sesi aktif: *${prefix}sesilist*`,
        ].join('\n')
      );
    }

    const sessionType = parsed.type;
    const gameType = parsed.gameType;
    const labelText = sessionType === 'game' ? (GAME_LABEL[gameType] || TYPE_LABEL.game) : TYPE_LABEL[sessionType];
    const title = titleArgs.join(' ').trim() || `${labelText} · ${senderName}`;
    const session = sessionHub.createSession({
      type: sessionType,
      gameType,
      title,
      chatId,
      createdBy: senderName,
      creatorNumber: senderNumber,
    });
    const sessionUrl = `${resolvePublicBaseUrl()}/?session=${session.id}`;
    const card = await renderSignatureCard({
      variant: 'session_ticket',
      title: session.title,
      subtitle: `${labelText} · Live Sync`,
      body:
        sessionType === 'game'
          ? 'Scan QR atau buka link untuk main langsung lewat canvas web secara real-time bersama teman atau Neara AI.'
          : 'Scan QR di samping atau buka link untuk ikut mengedit secara real-time bersama grup. Hasil akhir bisa langsung dikirim balik ke WhatsApp.',
      serial: session.id,
      qrUrl: sessionUrl,
      metaLeft: session.id,
    });

    return {
      text: section(
        'Live Web Session Siap',
        [
          `• *Judul*: ${session.title}`,
          `• *Mode*: ${TYPE_LABEL[sessionType]}`,
          `• *ID Sesi*: \`${session.id}\``,
          `• *Link*: ${sessionUrl}`,
          '',
          `_Semua perubahan di browser tersinkron real-time. Ketik *${prefix}sesitutup ${session.id}* untuk mengunci hasil akhir._`,
        ].join('\n')
      ),
      media: {
        type: 'image',
        buffer: card.buffer,
        mimeType: card.mimeType,
        fileName: card.fileName,
        caption: `Scan QR untuk buka sesi live: ${sessionUrl}`,
      },
      keepTextWithMedia: true,
    };
  },
};
