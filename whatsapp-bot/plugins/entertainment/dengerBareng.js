'use strict';

/**
 * plugins/entertainment/dengerBareng.js — Real-Time Listening Party (Synced Web Audio Room!)
 * Commands: .dengerbareng [lagu/nama room], .nobar [lagu/nama room], .party [lagu/nama room], .radio
 * - Creates a synced web listening room (sessionHub type: 'listening')
 * - Automatically searches & queues initial song if provided (via music.searchTracks)
 * - Generates QR Signature Card PNG + live web link
 */

const sessionHub = require('../../system/sessionHub');
const { renderSignatureCard } = require('../../lib/signatureRenderer');
const { section } = require('../../lib/formatter');
const { searchTracks } = require('./music');

function resolvePublicBaseUrl() {
  const raw = String(process.env.APP_URL || process.env.SHARED_APP_URL || '').trim().replace(/\/+$/, '');
  return raw || 'http://localhost:3000';
}

function getLatestOpenListeningRoom(chatId) {
  return sessionHub.listSessions({ status: 'open', limit: 30 })
    .find((s) => s.type === 'listening' && s.chatId === chatId) || null;
}

module.exports = {
  name: 'dengerbareng',
  description: 'Room Denger Bareng (Real-Time Listening Party): putar musik tersinkronisasi lewat web bareng satu grup + antrean & reaksi emoji live.',
  command: ['dengerbareng', 'nobar', 'party', 'listening', 'radio'],
  alias: ['dengerin', 'listenparty'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    dengerbareng: '`.dengerbareng [judul lagu / nama room]` | `.dengerbareng tambah <judul>` | `.dengerbareng skip`',
  },
  async execute(ctx) {
    const { args, text, prefix, chatId, senderNumber, senderName } = ctx;
    const first = String(args[0] || '').toLowerCase();
    const rest = args.slice(1).join(' ').trim();

    // Quick add to active room
    if (['tambah', 'add', 'queue', 'q', 'play'].includes(first) && rest) {
      const room = getLatestOpenListeningRoom(chatId);
      if (!room) {
        return `Belum ada room aktif di chat ini. Buat dulu pakai \`${prefix}dengerbareng ${rest}\`.`;
      }
      try {
        const tracks = await searchTracks(rest, 1);
        const track = tracks[0];
        const updated = sessionHub.applyAction(room.id, 'add_track', { track }, senderName, senderNumber || senderName);
        const isNow = updated.state?.currentTrack?.title === track.title && updated.state?.queue?.length === 0;
        return isNow
          ? `🎶 *${track.title}* — ${track.artist} langsung diputar di room \`${room.id}\`!`
          : `➕ *${track.title}* — ${track.artist} masuk antrean #${updated.state.queue.length} di room \`${room.id}\`!`;
      } catch (err) {
        return `Gagal menambahkan lagu: ${err.message}`;
      }
    }

    // Quick skip
    if (first === 'skip' || first === 'next') {
      const room = getLatestOpenListeningRoom(chatId);
      if (!room) return `Belum ada room Denger Bareng aktif di chat ini.`;
      const updated = sessionHub.applyAction(room.id, 'skip', {}, senderName, senderNumber || senderName);
      const now = updated.state?.currentTrack;
      return now
        ? `⏭️ Lanjut memutar: *${now.title}* — ${now.artist}`
        : `⏭️ Antrean kosong. Tambahkan lagu lagi lewat web atau \`${prefix}dengerbareng tambah <judul>\`.`;
    }

    const query = String(text || '').trim();
    let initialTrack = null;
    if (query) {
      try {
        const found = await searchTracks(query, 1);
        if (found[0]) {
          initialTrack = {
            id: `TRK-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
            ...found[0],
            requestedBy: senderName,
            addedAt: Date.now(),
          };
        }
      } catch {
        // still open room with custom title
      }
    }

    const roomTitle = query
      ? (initialTrack ? `Party: ${initialTrack.title}` : query).slice(0, 60)
      : `Denger Bareng · ${senderName}`;

    const session = sessionHub.createSession({
      type: 'listening',
      title: roomTitle,
      chatId,
      createdBy: senderName,
      creatorNumber: senderNumber,
      initialStateOptions: {
        initialTrack,
      },
    });

    const sessionUrl = `${resolvePublicBaseUrl()}/?session=${session.id}`;
    const card = await renderSignatureCard({
      variant: 'session_ticket',
      title: session.title,
      subtitle: 'Denger Bareng · Real-Time Sync',
      body: initialTrack
        ? `Lagu pembuka siap diputar: ${initialTrack.title} — ${initialTrack.artist}. Scan QR atau buka link untuk dengar bareng, tambah antrean & lempar reaksi live.`
        : 'Scan QR atau buka link untuk cari lagu, antre bareng, dan dengarkan musik tersinkron real-time bersama grup.',
      serial: session.id,
      qrUrl: sessionUrl,
      metaLeft: 'LISTENING PARTY',
    });

    const caption = section('Denger Bareng Live Siap', [
      `• *Room*: ${session.title}`,
      `• *ID*: \`${session.id}\``,
      ...(initialTrack ? [`• *Putar Pertama*: ${initialTrack.title} — ${initialTrack.artist}`] : []),
      `• *Link*: ${sessionUrl}`,
      '',
      `_Tambah lagu cepat lewat WA: \`${prefix}dengerbareng tambah <judul>\`_`,
      `_Lewati lagu: \`${prefix}dengerbareng skip\`_`,
    ]);

    return {
      text: caption,
      media: {
        type: 'image',
        buffer: card.buffer,
        mimeType: card.mimeType,
        fileName: card.fileName,
        caption,
      },
      keepTextWithMedia: true,
    };
  },
};
