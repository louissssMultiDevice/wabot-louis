'use strict';

/**
 * confess.js — Anonymous Confess / Menfess with Sal Priadi "Foto Kita Blur" Canvas
 *
 * Features:
 *   - .confess <nomor>, <pesan>  &  .menfess <nomor>, <pesan>
 *   - Strictly protects sender identity (number, name, JID, avatar are NEVER shared with recipient)
 *   - First message to recipient includes a Sal Priadi style canvas PNG + warm greeting
 *   - Seamless two-way relay without any command prefix (both sender & recipient can reply or send directly)
 *   - Role-based session message limits: User biasa 25, Premium 90, Owner 9999999999999
 *   - Anti-rate-limit cooldown (3.5s per sender) + serialized outgoing send queue with jitter
 *   - Group-safe: confessions are always delivered via DM, and relay only activates in DM
 */

const db = require('../../database/db');
const logger = require('../../system/logger');
const { section, kvLines } = require('../../lib/formatter');
const { normalizePhone, toJid, generateId } = require('../../lib/helpers');
const { renderConfessCard } = require('../../lib/canvas');

const MESSAGE_LIMITS = {
  user: 25,
  premium: 90,
  owner: 9999999999999,
};
const DEFAULT_MAX_MESSAGES = MESSAGE_LIMITS.user;
const MAX_MESSAGE_LENGTH = 1500;
const RELAY_COOLDOWN_MS = 3500;
const OUTGOING_MIN_GAP_MS = 2600;
const OUTGOING_JITTER_MS = 500;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h inactivity expiry
const MAX_STORED_CLOSED = 50;

function resolveSenderTier(role, senderNumber, { isFromMe = false, botDigits = '' } = {}) {
  const isBotAccount = Boolean(isFromMe || (botDigits && normalizePhone(senderNumber) === botDigits));
  if (isBotAccount || role?.isOwner || role?.isMainOwner || db.isOwner(senderNumber)) {
    return {
      tier: 'owner',
      label: isBotAccount && !role?.isMainOwner && !db.isOwner(senderNumber) ? 'Bot / Owner' : 'Owner',
      maxMessages: MESSAGE_LIMITS.owner,
    };
  }
  if (role?.isPremium || db.isPremium(senderNumber)) {
    return { tier: 'premium', label: 'Premium', maxMessages: MESSAGE_LIMITS.premium };
  }
  return { tier: 'user', label: 'User Biasa', maxMessages: MESSAGE_LIMITS.user };
}

// Serialized outgoing queue so live WA bursts never trigger rate limits
let sendQueueChain = Promise.resolve();
let lastQueueSendAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueSafeSend(taskFn, { skipDelay = false } = {}) {
  const run = async () => {
    if (!skipDelay) {
      const now = Date.now();
      const elapsed = now - lastQueueSendAt;
      const targetGap = OUTGOING_MIN_GAP_MS + Math.floor(Math.random() * OUTGOING_JITTER_MS);
      if (lastQueueSendAt > 0 && elapsed < targetGap) {
        await sleep(targetGap - elapsed);
      }
    }
    try {
      return await taskFn();
    } finally {
      lastQueueSendAt = Date.now();
    }
  };
  const next = sendQueueChain.then(run, run);
  sendQueueChain = next.catch(() => {});
  return next;
}

function readSessions() {
  const rows = db.read('confess');
  return Array.isArray(rows) ? rows : [];
}

function writeSessions(list) {
  const active = [];
  const closed = [];
  for (const s of list) {
    if (s && s.status === 'active') active.push(s);
    else if (s) closed.push(s);
  }
  closed.sort((a, b) => String(b.closedAt || b.updatedAt || '').localeCompare(String(a.closedAt || a.updatedAt || '')));
  db.write('confess', [...active, ...closed.slice(0, MAX_STORED_CLOSED)]);
}

function pruneExpiredSessions() {
  const now = Date.now();
  const list = readSessions();
  let changed = false;
  for (const s of list) {
    if (!s || s.status !== 'active') continue;
    const lastMs = new Date(s.updatedAt || s.createdAt || 0).getTime();
    if (!Number.isFinite(lastMs) || now - lastMs > SESSION_TTL_MS) {
      s.status = 'expired';
      s.closedAt = new Date().toISOString();
      s.closeReason = 'timeout';
      changed = true;
    }
  }
  if (changed) writeSessions(list);
  return list;
}

function findActiveSessionByNumber(number) {
  const clean = normalizePhone(number);
  if (!clean) return null;
  const list = pruneExpiredSessions();
  return (
    list.find(
      (s) =>
        s &&
        s.status === 'active' &&
        (normalizePhone(s.senderNumber) === clean || normalizePhone(s.targetNumber) === clean)
    ) || null
  );
}

function getParticipantRole(session, number) {
  const clean = normalizePhone(number);
  if (!session || !clean) return null;
  if (normalizePhone(session.senderNumber) === clean) return 'sender';
  if (normalizePhone(session.targetNumber) === clean) return 'target';
  return null;
}

function hasActiveSession(chatId, senderNumber, isGroup = false) {
  if (isGroup || String(chatId || '').endsWith('@g.us')) return false;
  return Boolean(findActiveSessionByNumber(senderNumber));
}

function getSessionUpdatedAt(chatId, senderNumber) {
  if (String(chatId || '').endsWith('@g.us')) return 0;
  const session = findActiveSessionByNumber(senderNumber);
  if (!session) return 0;
  return new Date(session.updatedAt || session.createdAt || 0).getTime() || 0;
}

function parseConfessInput(rawText) {
  const input = String(rawText || '').trim();
  if (!input) return { target: '', message: '' };

  let rawTarget = '';
  let message = '';

  const commaIdx = input.indexOf(',');
  const pipeIdx = input.indexOf('|');

  if (commaIdx !== -1 && (pipeIdx === -1 || commaIdx < pipeIdx)) {
    rawTarget = input.slice(0, commaIdx).trim();
    message = input.slice(commaIdx + 1).trim();
  } else if (pipeIdx !== -1) {
    rawTarget = input.slice(0, pipeIdx).trim();
    message = input.slice(pipeIdx + 1).trim();
  } else {
    const firstSpace = input.search(/\s/);
    if (firstSpace !== -1) {
      rawTarget = input.slice(0, firstSpace).trim();
      message = input.slice(firstSpace + 1).trim();
    } else {
      rawTarget = input;
      message = '';
    }
  }

  // Allow formatting like +62 812-3456-7890
  const target = normalizePhone(rawTarget);
  return { target, message };
}

function isStopKeyword(text) {
  const clean = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/^[.!/#]+/, '')
    .replace(/[.!?,]+$/g, '');
  return ['stop', 'selesai', 'akhiri', 'tutup', 'stopconfess', 'stopmenfess', 'endconfess', 'tutupconfess', 'tutupmenfess'].includes(clean);
}

function formatRecipientFirstGreeting(kind, message, count, maxCount, { isTargetBot = false } = {}) {
  const label = kind === 'menfess' ? 'menfess' : 'confess';
  const titleLabel = kind === 'menfess' ? 'Menfess Anonim' : 'Confess Anonim';
  const replyHint = isTargetBot
    ? 'Ingin membalas? *Cukup ketik pesanmu langsung di chat ini (Pesan ke Diri Sendiri / Note to Self)* tanpa perintah apa pun.'
    : 'Ingin membalas? *Cukup ketik pesanmu langsung di chat ini* tanpa perintah apa pun.';
  return [
    `Halo! Seseorang baru saja mengirimkan *${label}* rahasia untukmu melalui Neara Bot.`,
    '',
    `◈ *${titleLabel}* (${count}/${maxCount})`,
    '──────────────────',
    `“${message}”`,
    '──────────────────',
    '',
    '_Identitas pengirim dilindungi sepenuhnya._',
    replyHint,
    `_Kalian berdua bisa saling berkirim pesan hingga *${maxCount} pesan* dengan jeda aman. Ketik *selesai* kapan saja untuk mengakhiri._`,
  ].join('\n');
}

function formatRelayedMessage({ kind, fromRole, message, count, maxCount }) {
  const label = kind === 'menfess' ? 'Menfess' : 'Confess';
  const senderHeading = fromRole === 'target' ? `Balasan ${label} Anonim` : `Pesan ${label} Lanjutan`;
  const remaining = Math.max(0, maxCount - count);

  const lines = [
    `◈ *${senderHeading}* (${count}/${maxCount})`,
    '──────────────────',
    message,
    '──────────────────',
  ];
  if (remaining > 0) {
    lines.push(`_Ketik langsung di sini untuk membalas/mengirim pesan tanpa cmd · sisa *${remaining}* pesan · ketik *selesai* untuk berhenti._`);
  } else {
    lines.push(`_Ini adalah pesan terakhir (${maxCount}/${maxCount}). Sesi ${kind} telah berakhir secara otomatis._`);
  }
  return lines.join('\n');
}

function getBotPhoneDigits(sock) {
  const raw = sock?.user?.id || '';
  if (!raw) return '';
  return normalizePhone(String(raw).split(':')[0].split('@')[0]);
}

async function deliverDirectMessage({ sock, toNumber, payload, trackSentMessageId, skipDelay = false }) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    return null;
  }
  const jid = toJid(toNumber);
  if (!jid) return null;
  return await enqueueSafeSend(
    async () => {
      const sent = await sock.sendMessage(jid, payload);
      if (typeof trackSentMessageId === 'function') {
        trackSentMessageId(sent?.key?.id);
      }
      return sent;
    },
    { skipDelay }
  );
}

/**
 * Seamless two-way anonymous relay handler (NO command prefix needed).
 * Strictly runs in private DM only.
 */
async function handleSessionReply({
  text,
  chatId,
  senderNumber,
  isGroup = false,
  sock = null,
  silentSend = false,
  trackSentMessageId = null,
}) {
  if (isGroup || String(chatId || '').endsWith('@g.us')) {
    return { handled: false };
  }

  const incomingText = String(text || '').trim();
  if (!incomingText) {
    return { handled: false };
  }

  const cleanSender = normalizePhone(senderNumber);
  const list = pruneExpiredSessions();
  const idx = list.findIndex(
    (s) =>
      s &&
      s.status === 'active' &&
      (normalizePhone(s.senderNumber) === cleanSender || normalizePhone(s.targetNumber) === cleanSender)
  );
  if (idx === -1) {
    return { handled: false };
  }

  const session = list[idx];
  const role = getParticipantRole(session, cleanSender);
  const recipientNumber = role === 'sender' ? session.targetNumber : session.senderNumber;
  const kind = session.kind === 'menfess' ? 'menfess' : 'confess';
  const maxMessages = Number(session.maxMessages) || DEFAULT_MAX_MESSAGES;

  // Allow either party to close the anonymous chat gracefully
  if (isStopKeyword(incomingText)) {
    session.status = 'closed';
    session.closedAt = new Date().toISOString();
    session.closeReason = role === 'sender' ? 'stopped_by_sender' : 'stopped_by_recipient';
    session.updatedAt = session.closedAt;
    list[idx] = session;
    writeSessions(list);

    const otherNotice =
      `◈ *Sesi ${kind === 'menfess' ? 'Menfess' : 'Confess'} Berakhir*\n\n` +
      `Lawan bicara telah mengakhiri sesi obrolan anonim ini (${session.messageCount}/${maxMessages} pesan).\n` +
      `_Identitas kedua pihak tetap dirahasiakan._`;

    if (sock && !silentSend) {
      try {
        await deliverDirectMessage({
          sock,
          toNumber: recipientNumber,
          payload: { text: otherNotice },
          trackSentMessageId,
        });
      } catch (err) {
        logger.warn('CONFESS', `Gagal mengirim notif tutup sesi ${session.id}: ${err.message}`);
      }
    }

    return {
      handled: true,
      text: section('Sesi Anonim Diakhiri', [
        `Sesi *${kind}* (${session.messageCount}/${maxMessages} pesan) telah ditutup.`,
        'Identitasmu tetap aman dan tidak dibagikan.',
      ]),
      data: {
        sessionId: session.id,
        kind,
        status: 'closed',
        messageCount: session.messageCount,
        maxMessages,
      },
    };
  }

  // Message length guard
  if (incomingText.length > MAX_MESSAGE_LENGTH) {
    return {
      handled: true,
      text: `Pesan terlalu panjang (maksimal *${MAX_MESSAGE_LENGTH} karakter*). Mohon persingkat lalu kirim ulang ya.`,
      data: { sessionId: session.id, blocked: 'too_long' },
    };
  }

  // Enforce per-sender cooldown (anti-spam / anti-rate-limit)
  const now = Date.now();
  const lastFromSenderAt = Number(session.lastSenderSentAt?.[role] || 0);
  if (lastFromSenderAt > 0 && now - lastFromSenderAt < RELAY_COOLDOWN_MS) {
    const waitSec = Math.max(1, Math.ceil((RELAY_COOLDOWN_MS - (now - lastFromSenderAt)) / 1000));
    return {
      handled: true,
      text: `Tahan sebentar ya, mohon tunggu *${waitSec} detik* sebelum mengirim pesan berikutnya agar chat tetap aman dari batas pesan WhatsApp.`,
      data: { sessionId: session.id, blocked: 'cooldown', retryAfterSec: waitSec },
    };
  }

  // Check if max limit was somehow already reached
  if (Number(session.messageCount || 0) >= maxMessages) {
    session.status = 'closed';
    session.closedAt = new Date().toISOString();
    session.closeReason = 'limit_reached';
    list[idx] = session;
    writeSessions(list);
    return {
      handled: true,
      text: `Batas *${maxMessages} pesan* untuk sesi ${kind} ini telah tercapai. Sesi otomatis berakhir.`,
      data: { sessionId: session.id, status: 'closed', messageCount: session.messageCount, maxMessages },
    };
  }

  // Advance message counter & persist atomically BEFORE live socket delivery
  const nextCount = Number(session.messageCount || 0) + 1;
  const reachedLimit = nextCount >= maxMessages;

  session.messageCount = nextCount;
  session.updatedAt = new Date(now).toISOString();
  session.lastSenderSentAt = {
    ...(session.lastSenderSentAt || {}),
    [role]: now,
  };
  if (reachedLimit) {
    session.status = 'closed';
    session.closedAt = session.updatedAt;
    session.closeReason = 'limit_reached';
  }
  list[idx] = session;
  writeSessions(list);

  const relayedText = formatRelayedMessage({
    kind,
    fromRole: role,
    message: incomingText,
    count: nextCount,
    maxCount: maxMessages,
  });

  if (sock && !silentSend) {
    try {
      await deliverDirectMessage({
        sock,
        toNumber: recipientNumber,
        payload: { text: relayedText },
        trackSentMessageId,
      });
    } catch (err) {
      logger.error('CONFESS', `Gagal meneruskan pesan sesi ${session.id}: ${err.message}`);
      return {
        handled: true,
        text: `Maaf, pesan gagal diteruskan sementara. Coba kirim ulang beberapa saat lagi ya.`,
        data: { sessionId: session.id, error: true },
      };
    }
  }

  const remaining = Math.max(0, maxMessages - nextCount);
  const ackLines = [
    role === 'target'
      ? `Balasan anonimmu berhasil dikirim! (*${nextCount}/${maxMessages}*)`
      : `Pesanmu berhasil dikirim ke penerima! (*${nextCount}/${maxMessages}*)`,
  ];
  if (reachedLimit) {
    ackLines.push('', `Batas *${maxMessages} pesan* tercapai — sesi ${kind} otomatis ditutup. Terima kasih sudah berbagi cerita lewat Neara Bot.`);
  } else {
    ackLines.push(`_Ketik langsung tanpa cmd untuk kirim pesan berikutnya · sisa ${remaining} pesan · jeda aman ${Math.ceil(RELAY_COOLDOWN_MS / 1000)} detik · ketik *selesai* untuk berhenti._`);
  }

  return {
    handled: true,
    text: ackLines.join('\n'),
    data: {
      sessionId: session.id,
      kind,
      fromRole: role,
      messageCount: nextCount,
      maxMessages,
      remaining,
      status: session.status,
      // Strict privacy: never expose partner phone number inside web/API response payload
      deliveredPreview: sock && !silentSend ? null : relayedText,
    },
  };
}

module.exports = {
  name: 'confess',
  description:
    'Kirim confess/menfess anonim dengan canvas Sal Priadi ("Foto Kita Blur") dan obrolan 2 arah tanpa command (User 25, Premium 90, Owner 9999999999999 pesan).',
  command: ['confess', 'menfess', 'stopconfess'],
  alias: ['confes', 'menfes', 'fess', 'stopmenfess', 'tutupconfess', 'tutupmenfess', 'statusconfess'],
  category: 'Entertainment',
  permission: 'public',
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  async execute(ctx) {
    const {
      command,
      text,
      prefix,
      senderNumber,
      role,
      isGroup,
      isFromMe = false,
      isSelfChat = false,
      sock,
      silentSend,
      trackSentMessageId,
    } = ctx;

    const cleanSender = normalizePhone(senderNumber);
    const isStopCmd = ['stopconfess', 'stopmenfess', 'tutupconfess', 'tutupmenfess'].includes(command);
    const isStatusCmd = command === 'statusconfess';

    // 1. Check status of current active session
    if (isStatusCmd || String(text || '').trim().toLowerCase() === 'status') {
      const active = findActiveSessionByNumber(cleanSender);
      if (!active) {
        return section('Status Confess / Menfess', [
          'Kamu tidak sedang berada dalam sesi confess/menfess aktif.',
          `Mulai kirim dengan: \`${prefix}confess 628xxx, pesan kamu\``,
        ]);
      }
      const participantRole = getParticipantRole(active, cleanSender);
      const activeMax = Number(active.maxMessages) || DEFAULT_MAX_MESSAGES;
      const remaining = Math.max(0, activeMax - Number(active.messageCount || 0));
      return section('Status Sesi Anonim', [
        ...kvLines([
          ['Jenis', active.kind === 'menfess' ? 'Menfess' : 'Confess'],
          ['Peranmu', participantRole === 'sender' ? 'Pengirim' : 'Penerima'],
          ['Pesan Terpakai', `${active.messageCount} / ${activeMax}`],
          ['Sisa Pesan', `${remaining} pesan`],
          ['Status', 'Aktif (anonim)'],
        ]),
        '',
        `_Ketik pesan langsung tanpa command untuk melanjutkan, atau ketik *selesai* untuk menutup._`,
      ]);
    }

    // 2. Stop active session command
    if (isStopCmd) {
      const active = findActiveSessionByNumber(cleanSender);
      if (!active) {
        return 'Tidak ada sesi confess/menfess aktif yang perlu ditutup.';
      }
      const res = await handleSessionReply({
        text: 'selesai',
        chatId: `${cleanSender}@s.whatsapp.net`,
        senderNumber: cleanSender,
        isGroup: false,
        sock,
        silentSend,
        trackSentMessageId,
      });
      return { text: res.text, data: res.data };
    }

    // 3. Determine kind (confess vs menfess)
    const kind = command === 'menfess' || command === 'menfes' ? 'menfess' : 'confess';
    const cmdLabel = kind === 'menfess' ? 'menfess' : 'confess';

    const { target, message } = parseConfessInput(text);

    if (!target || target.length < 8 || target.length > 15 || !message) {
      return section(`${kind === 'menfess' ? 'Menfess' : 'Confess'} Anonim · Neara Bot`, [
        'Kirim pesan rahasia dengan identitasmu terlindungi penuh.',
        'Pesan pertama akan disertai kartu canvas bergaya *Sal Priadi*.',
        '',
        '*Format:*',
        `\`${prefix}${cmdLabel} nomor, pesan\``,
        '',
        '*Contoh:*',
        `\`${prefix}${cmdLabel} 081234567890, Hai, sebenarnya dari lama aku kagum sama kamu.\``,
        '',
        ...kvLines([
          ['Privasi', 'Nomor & namamu tidak dikirim ke penerima'],
          ['Chat 2 Arah', 'Pengirim & penerima (termasuk nomor bot via *Note to Self*) bisa langsung ketik tanpa cmd'],
          ['Batas User', `${MESSAGE_LIMITS.user} pesan / sesi`],
          ['Batas Premium', `${MESSAGE_LIMITS.premium} pesan / sesi`],
          ['Batas Owner / Bot', `${MESSAGE_LIMITS.owner} pesan / sesi`],
          ['Jeda Aman', `${(RELAY_COOLDOWN_MS / 1000).toFixed(1)} detik (anti-ratelimit)`],
          ['Tutup Sesi', `Balas *selesai* atau \`${prefix}stopconfess\``],
        ]),
      ]);
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return `Pesan terlalu panjang (maksimal *${MAX_MESSAGE_LENGTH} karakter*). Mohon persingkat ya.`;
    }

    if (target === cleanSender) {
      return `Tidak bisa mengirim ${cmdLabel} ke nomormu sendiri.`;
    }

    const botDigits = getBotPhoneDigits(sock);
    const isSenderBot = Boolean(isFromMe || (botDigits && cleanSender === botDigits));
    const isTargetBot = Boolean(botDigits && target === botDigits);

    // Check if sender or target is already in an active anonymous thread
    const existingSenderSession = findActiveSessionByNumber(cleanSender);
    if (existingSenderSession) {
      return section('Sesi Sebelumnya Masih Aktif', [
        `Kamu masih memiliki sesi *${existingSenderSession.kind}* aktif (${existingSenderSession.messageCount}/${existingSenderSession.maxMessages} pesan).`,
        `Ketik *selesai* atau \`${prefix}stopconfess\` terlebih dahulu sebelum mengirim ${cmdLabel} baru.`,
      ]);
    }

    const existingTargetSession = findActiveSessionByNumber(target);
    if (existingTargetSession) {
      return `Maaf, nomor tujuan sedang berada dalam sesi anonim lain saat ini. Coba lagi nanti ya.`;
    }

    // Resolve role-based message quota from sender account (User 25 / Premium 90 / Owner & Bot 9999999999999)
    const senderTierInfo = resolveSenderTier(role, cleanSender, { isFromMe, botDigits });
    const maxMessages = senderTierInfo.maxMessages;

    // Render Sal Priadi "Foto Kita Blur" greeting canvas (STRICTLY NO sender info passed!)
    const cardBuffer = await renderConfessCard({
      kind,
      maxMessages,
    });

    const firstCaption = formatRecipientFirstGreeting(kind, message, 1, maxMessages, { isTargetBot });
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const sessionId = generateId('CF', db.read('confess').map((c) => c.id));

    const newSession = {
      id: sessionId,
      kind,
      senderNumber: cleanSender,
      targetNumber: target,
      senderTier: senderTierInfo.tier,
      involvesBot: isSenderBot || isTargetBot,
      status: 'active',
      messageCount: 1,
      maxMessages,
      lastSenderSentAt: {
        sender: nowMs,
        target: 0,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Deliver first message (Sal Priadi canvas + warm greeting + confession) privately to target
    if (sock && !silentSend) {
      try {
        await deliverDirectMessage({
          sock,
          toNumber: target,
          payload: {
            image: cardBuffer,
            caption: firstCaption,
          },
          trackSentMessageId,
          skipDelay: false,
        });
      } catch (err) {
        logger.error('CONFESS', `Gagal mengirim ${cmdLabel} ke tujuan: ${err.message}`);
        return `Gagal mengirim ${cmdLabel} ke nomor tujuan. Pastikan nomor terdaftar di WhatsApp lalu coba lagi.`;
      }
    }

    // Save session after successful send
    const allSessions = pruneExpiredSessions();
    allSessions.push(newSession);
    writeSessions(allSessions);

    logger.info('CONFESS', `Sesi ${kind} baru (${sessionId}) dimulai (${maxMessages} pesan maks).`);

    // If executed inside a group, keep group response completely neutral (no message or target leaked!)
    if (isGroup) {
      return {
        text: section(`${kind === 'menfess' ? 'Menfess' : 'Confess'} Terkirim`, [
          `Pesan rahasia telah diteruskan secara privat.`,
          '',
          '_Tip: Lain kali kirim lewat *chat pribadi (DM)* bot agar anggota grup lain tidak melihat perintahmu._',
          `_Kamu juga bisa langsung mengetik pesan di DM bot tanpa command (maks ${maxMessages} pesan)._`,
        ]),
        data: {
          sessionId,
          kind,
          messageCount: 1,
          maxMessages,
          sentInGroupWarning: true,
        },
      };
    }

    const senderHint = isSenderBot
      ? 'Balasan penerima akan masuk ke chat *Pesan ke Diri Sendiri (Note to Self)* — cukup ketik balasan langsung di sana tanpa command apa pun.'
      : 'Kamu juga bisa *langsung mengetik pesan atau membalas di chat ini* tanpa command apa pun — sama seperti penerima.';

    const senderReply = section(`${kind === 'menfess' ? 'Menfess' : 'Confess'} Berhasil Dikirim`, [
      ...kvLines([
        ['Status', 'Terkirim secara anonim'],
        ['Kartu Sapaan', 'Canvas style Sal Priadi'],
        ['Batas Pesan', `1 / ${maxMessages} pesan (${senderTierInfo.label})`],
        ['Jeda Aman', `${(RELAY_COOLDOWN_MS / 1000).toFixed(1)} detik (anti-ratelimit)`],
      ]),
      '',
      'Identitasmu (nomor, nama, dan foto profil) *tidak dikirim* ke penerima.',
      senderHint,
      '_Ketik *selesai* kapan saja jika ingin mengakhiri obrolan anonim._',
    ]);

    // Safety: if the bot operator ran .confess from someone else's DM (not self-chat),
    // route the confirmation privately to the bot's self-chat so the recipient never sees it.
    if (isFromMe && !isSelfChat && !isGroup && botDigits && sock && !silentSend) {
      try {
        await deliverDirectMessage({
          sock,
          toNumber: botDigits,
          payload: { text: senderReply },
          trackSentMessageId,
          skipDelay: false,
        });
      } catch (err) {
        logger.warn('CONFESS', `Gagal mengirim konfirmasi ke self-chat bot: ${err.message}`);
      }
      return {
        text: null,
        data: {
          sessionId,
          kind,
          messageCount: 1,
          maxMessages,
          status: 'active',
          sentConfirmationToSelfChat: true,
        },
      };
    }

    return {
      text: senderReply,
      // In web simulator / headless mode, attach the rendered Sal Priadi canvas so owner/tester can inspect it
      media:
        sock && !silentSend
          ? undefined
          : {
              type: 'image',
              buffer: cardBuffer,
              mimeType: 'image/png',
              fileName: `neara-${kind}-salpriadi.png`,
              caption: firstCaption,
            },
      keepTextWithMedia: true,
      data: {
        sessionId,
        kind,
        messageCount: 1,
        maxMessages,
        status: 'active',
        recipientGreeting: sock && !silentSend ? undefined : firstCaption,
      },
    };
  },
};
