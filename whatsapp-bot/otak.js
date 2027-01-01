'use strict';

/**
 * otak.js — Main Entry Point & Control Center for Neara Bot
 * Dekat Meski Jauh
 * Owner: Handi (6285800650661) — Main Owner / Super Administrator
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const config = require('./config');
const db = require('./database/db');
const pluginManager = require('./system/pluginManager');
const automation = require('./system/automation');
const logger = require('./system/logger');
const { registerProcessGuards } = require('./system/errorHandler');
const { handleMessage, isBotSentMessage, trackSentMessageId } = require('./Neara');

let activeSocket = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let manualStop = false;
let activeAiClient = null;
let activeListeners = {};
let lastStartOptions = { method: 'qr', pairingNumber: undefined };
let pendingRestartNotify = null;

const connectionState = {
  status: 'idle', // idle | connecting | qr | pairing | open | closed | logged_out | error
  qr: null,
  pairingCode: null,
  pairingNumber: null,
  method: null, // 'qr' | 'pairing' | null
  lastError: null,
  connectedUser: null,
  connectedAt: null,
  updatedAt: new Date().toISOString(),
  reconnectAttempts: 0,
};

function setConnectionState(patch) {
  Object.assign(connectionState, patch, {
    updatedAt: new Date().toISOString(),
    reconnectAttempts,
  });
  if (typeof activeListeners.onStatus === 'function') {
    try {
      activeListeners.onStatus(getConnectionSnapshot());
    } catch {
      // ignore listener error
    }
  }
}

function getConnectionSnapshot() {
  return {
    ...connectionState,
    hasSavedSession: hasSavedSession(),
  };
}

function hasSavedSession() {
  try {
    if (!fs.existsSync(config.paths.sessions)) return false;
    return fs.existsSync(path.join(config.paths.sessions, 'creds.json'));
  } catch {
    return false;
  }
}

function ensureDirectories() {
  for (const dir of [config.paths.database, config.paths.sessions, config.paths.temp, config.paths.assets]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

/**
 * Initialize core subsystems (Database + Plugin Manager + Automation)
 * Used both by the standalone Baileys bot and by Panel Neara / test runners.
 */
function initializeCore({ startAutomation = false, silentLogs = false } = {}) {
  logger.silent = silentLogs;
  ensureDirectories();
  db.init();
  const plugins = pluginManager.loadAll();
  if (startAutomation) {
    automation.start();
  }
  logger.info(
    'OTAK',
    `${settings.botName} (${settings.tagline}) siap — Owner: ${settings.owner.name} (${settings.owner.number}), ${plugins.length} plugin termuat.`
  );
  return {
    settings,
    config,
    db,
    pluginManager,
    automation,
    logger,
    handleMessage,
  };
}

function normalizeWaPhone(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
}

function resolveDefaultPairingNumber() {
  try {
    const s = db.initialized ? db.getSettings() : null;
    const configured = normalizeWaPhone(s?.pairingNumber);
    if (configured.length >= 8 && configured.length <= 15) return configured;
  } catch {
    // fallback to owner
  }
  return normalizeWaPhone(process.env.PAIRING_NUMBER || settings.owner?.number || '');
}

/**
 * Start live WhatsApp connection via Baileys.
 * Supports QR Code or Pairing Code (ideal for Panel Neara & Pterodactyl).
 */
async function startWhatsAppBot(options = {}) {
  if (options.listeners) activeListeners = options.listeners;
  if (typeof options.aiClient === 'function') activeAiClient = options.aiClient;

  clearReconnectTimer();
  manualStop = false;

  if (activeSocket) {
    try {
      activeSocket.end(undefined);
    } catch {
      // ignore
    }
    activeSocket = null;
  }

  registerProcessGuards();
  if (!db.initialized) {
    initializeCore({ startAutomation: true });
  } else {
    ensureDirectories();
  }

  let baileys;
  try {
    baileys = require('@whiskeysockets/baileys');
  } catch (err) {
    const msg = 'Paket @whiskeysockets/baileys belum terpasang. Jalankan "npm install" terlebih dahulu.';
    logger.error('WA', msg);
    setConnectionState({ status: 'error', lastError: msg, qr: null, pairingCode: null });
    return null;
  }

  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
  } = baileys;
  const { Boom } = require('@hapi/boom');
  const pino = require('pino');

  const rawRequested = normalizeWaPhone(options.pairingNumber || process.env.PAIRING_NUMBER || '');
  const method = options.method || (rawRequested ? 'pairing' : 'qr');
  const requestedPairing = method === 'pairing' ? (rawRequested || resolveDefaultPairingNumber()) : '';
  lastStartOptions = { method, pairingNumber: method === 'pairing' ? requestedPairing : undefined };

  setConnectionState({
    status: 'connecting',
    method,
    pairingNumber: method === 'pairing' ? requestedPairing : null,
    pairingCode: null,
    qr: null,
    lastError: null,
  });

  let state;
  let saveCreds;
  let version;
  try {
    const auth = await useMultiFileAuthState(config.paths.sessions);
    state = auth.state;
    saveCreds = auth.saveCreds;
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch (err) {
    const msg = `Gagal menyiapkan koneksi Baileys: ${err.message}`;
    logger.error('WA', msg);
    setConnectionState({ status: 'error', lastError: msg });
    return null;
  }

  const usePairingCode = method === 'pairing' && Boolean(requestedPairing) && !state?.creds?.registered;

  let qrcodeTerminal = null;
  if (require.main === module) {
    try {
      qrcodeTerminal = require('qrcode-terminal');
    } catch {
      qrcodeTerminal = null;
    }
  }

  let sock;
  try {
    sock = makeWASocket({
      version,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      auth: state,
      browser: config.whatsapp.browser,
      syncFullHistory: config.whatsapp.syncFullHistory,
    });
  } catch (err) {
    const msg = `Gagal membuat socket WhatsApp: ${err.message}`;
    logger.error('WA', msg);
    setConnectionState({ status: 'error', lastError: msg });
    return null;
  }

  activeSocket = sock;
  automation.attachSocket(sock);

  if (usePairingCode && typeof sock.requestPairingCode === 'function') {
    setTimeout(async () => {
      if (manualStop || activeSocket !== sock) return;
      try {
        const code = await sock.requestPairingCode(requestedPairing);
        logger.info('WA', `Kode Pairing WhatsApp untuk ${requestedPairing}: ${code}`);
        setConnectionState({
          status: 'pairing',
          pairingCode: code,
          pairingNumber: requestedPairing,
          qr: null,
        });
        if (typeof activeListeners.onPairingCode === 'function') {
          activeListeners.onPairingCode(code, requestedPairing);
        }
      } catch (err) {
        const msg = `Gagal meminta kode pairing: ${err.message}`;
        logger.error('WA', msg);
        setConnectionState({ status: 'error', lastError: msg });
      }
    }, 3000);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    if (activeSocket !== sock) return;
    const { connection, lastDisconnect, qr } = update;
    if (qr && !usePairingCode) {
      setConnectionState({ status: 'qr', qr, pairingCode: null, lastError: null });
      if (typeof activeListeners.onQR === 'function') {
        activeListeners.onQR(qr);
      }
      if (qrcodeTerminal) {
        logger.info('WA', 'Scan QR code berikut menggunakan WhatsApp > Perangkat Tautan:');
        qrcodeTerminal.generate(qr, { small: true });
      }
    }

    if (connection === 'open') {
      reconnectAttempts = 0;
      const rawId = sock.user?.id || '';
      const phone = rawId.split(':')[0].split('@')[0];
      const connectedUser = {
        id: rawId,
        phone,
        name: sock.user?.name || settings.botName,
      };
      logger.info('WA', `Terhubung ke WhatsApp sebagai ${connectedUser.name} (${phone || 'WA'})!`);
      setConnectionState({
        status: 'open',
        qr: null,
        pairingCode: null,
        lastError: null,
        connectedUser,
        connectedAt: new Date().toISOString(),
      });

      if (pendingRestartNotify && pendingRestartNotify.chatId && Date.now() - pendingRestartNotify.requestedAt < 90_000) {
        const targetChat = pendingRestartNotify.chatId;
        pendingRestartNotify = null;
        setTimeout(async () => {
          if (activeSocket !== sock) return;
          try {
            const sent = await sock.sendMessage(targetChat, {
              text: `✅ *${settings.botName}* berhasil direstart dan kembali online!`,
            });
            trackSentMessageId(sent?.key?.id);
          } catch {
            // ignore notification failure
          }
        }, 800);
      } else {
        pendingRestartNotify = null;
      }
    } else if (connection === 'close') {
      activeSocket = null;
      automation.attachSocket(null);

      if (manualStop) {
        logger.info('WA', 'Koneksi WhatsApp dihentikan dari Panel Neara.');
        setConnectionState({
          status: 'closed',
          qr: null,
          pairingCode: null,
          connectedUser: null,
        });
        return;
      }

      const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
      const reasonText = lastDisconnect?.error?.message || `kode ${statusCode || 'unknown'}`;
      const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

      if (isRestartRequired) {
        // Normal Baileys handshake step right after QR scan or pairing code verification
        logger.info('WA', 'Autentikasi berhasil. Memulai ulang socket WhatsApp untuk menyelesaikan koneksi...');
        setConnectionState({
          status: 'connecting',
          qr: null,
          pairingCode: null,
          lastError: null,
        });
        reconnectTimer = setTimeout(() => {
          startWhatsAppBot({
            method: state?.creds?.registered ? 'qr' : method,
            pairingNumber: state?.creds?.registered ? undefined : requestedPairing,
          }).catch((e) => logger.error('WA', e.message));
        }, 300);
        return;
      }

      logger.warn('WA', `Koneksi terputus (${reasonText}).`);

      if (shouldReconnect && reconnectAttempts < config.whatsapp.maxReconnectAttempts) {
        reconnectAttempts++;
        const delay = config.whatsapp.reconnectDelayMs * reconnectAttempts;
        setConnectionState({
          status: 'connecting',
          lastError: `Terputus (${reasonText}). Menghubungkan ulang (${reconnectAttempts})...`,
          connectedUser: null,
        });
        logger.info('WA', `Menghubungkan ulang (${reconnectAttempts}) dalam ${delay / 1000} detik...`);
        reconnectTimer = setTimeout(() => {
          startWhatsAppBot({
            method: state?.creds?.registered ? 'qr' : method,
            pairingNumber: state?.creds?.registered ? undefined : requestedPairing,
          }).catch((e) => logger.error('WA', e.message));
        }, delay);
      } else if (!shouldReconnect) {
        setConnectionState({
          status: 'logged_out',
          qr: null,
          pairingCode: null,
          connectedUser: null,
          lastError: 'Sesi keluar (logged out). Hapus sesi lalu hubungkan ulang.',
        });
        logger.warn('WA', 'Sesi keluar (loggedOut). Hapus folder sessions/ lalu scan QR/pairing ulang.');
      } else {
        setConnectionState({
          status: 'error',
          qr: null,
          pairingCode: null,
          connectedUser: null,
          lastError: `Gagal terhubung ulang setelah ${reconnectAttempts} percobaan (${reasonText}).`,
        });
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (activeSocket !== sock || type !== 'notify') return;
    for (const msg of messages) {
      if (!msg?.message) continue;
      // Ignore messages that were generated/sent by this bot itself to prevent reply loops
      if (msg.key?.fromMe && isBotSentMessage(msg.key.id)) continue;

      const liveSettings = db.getSettings();
      if (!msg.key?.fromMe && liveSettings.mode !== 'self' && liveSettings.autoRead !== false) {
        await sock.readMessages([msg.key]).catch(() => {});
      }
      const res = await handleMessage(msg, { sock, aiClient: activeAiClient });
      if (typeof activeListeners.onIncomingMessage === 'function') {
        activeListeners.onIncomingMessage(msg, res);
      }
    }
  });

  sock.ev.on('group-participants.update', async (event) => {
    if (activeSocket !== sock || !event?.id || !Array.isArray(event.participants)) return;
    const liveSettings = db.getSettings();
    if (liveSettings.mode === 'self') return;

    const { renderEventCard, wasGroupEventRecentlySent, fetchUserAvatarUrl } = require('./lib/canvas');
    const { resolveRole } = require('./system/permissions');
    const { normalizePhone } = require('./lib/helpers');
    const groupId = String(event.id || '').trim();
    const action = event.action;
    if (!['add', 'remove', 'promote', 'demote'].includes(action)) return;

    let groupRecord = db.ensureGroup(groupId, 'Grup WhatsApp');
    if (groupRecord.botEnabled === false) return;
    if (action === 'add' && groupRecord.welcome === false) return;
    if (action === 'remove' && groupRecord.goodbye === false) return;

    let metadata = null;
    try {
      metadata = await sock.groupMetadata(groupId);
    } catch {
      metadata = null;
    }
    const groupName = metadata?.subject || groupRecord.name || 'Grup WhatsApp';
    const memberCount = Array.isArray(metadata?.participants) ? metadata.participants.length : undefined;
    if (metadata?.subject && metadata.subject !== groupRecord.name) {
      groupRecord = db.ensureGroup(groupId, metadata.subject);
      if (groupRecord.botEnabled === false) return;
      if (action === 'add' && groupRecord.welcome === false) return;
      if (action === 'remove' && groupRecord.goodbye === false) return;
    }

    const botIdKey = String(sock.user?.id || '').split(':')[0].split('@')[0];
    const botLidKey = String(sock.user?.lid || '').split(':')[0].split('@')[0];

    const typeMap = {
      add: 'welcome',
      remove: 'goodbye',
      promote: 'promote',
      demote: 'demote',
    };
    const cardType = typeMap[action];

    for (const rawParticipant of event.participants) {
      const pJid = typeof rawParticipant === 'string' ? rawParticipant : rawParticipant?.id || '';
      if (!pJid) continue;
      const pKey = pJid.split(':')[0].split('@')[0];
      if ((botIdKey && pKey === botIdKey) || (botLidKey && pKey === botLidKey)) continue;

      const metaMember = Array.isArray(metadata?.participants)
        ? metadata.participants.find((p) => p.id === pJid || String(p.id || '').split(':')[0].split('@')[0] === pKey)
        : null;
      const digits = normalizePhone(metaMember?.phoneNumber || pJid) || pKey;

      // Skip if the command plugin (.kick/.promote/.demote) already sent a card just moments ago
      if (wasGroupEventRecentlySent(groupId, digits, cardType) || (action === 'remove' && wasGroupEventRecentlySent(groupId, digits, 'kick'))) {
        continue;
      }

      const displayName =
        metaMember?.notify ||
        metaMember?.name ||
        (digits ? db.read('users').find((u) => u.number === digits)?.name : '') ||
        digits;

      const avatarUrl = await fetchUserAvatarUrl(sock, pJid, digits);
      const isGroupAdminNow =
        action === 'promote' ? true : action === 'demote' ? false : Boolean(metaMember?.admin);
      const targetRole = resolveRole(digits, { isGroupAdmin: isGroupAdminNow });

      let caption = '';
      if (action === 'add') {
        const customWelcome = String(groupRecord.welcomeMessage || liveSettings.welcomeMessage || '').trim();
        const welcomeBody = customWelcome
          ? customWelcome.replace(/\{group\}/gi, groupName).replace(/\{user\}/gi, `@${digits}`)
          : `Selamat datang di *${groupName}*, @${digits}! Semoga betah ya.`;
        caption = `◈ *sᴇʟᴀᴍᴀᴛ ᴅᴀᴛᴀɴɢ*\n\n${welcomeBody}`;
      } else if (action === 'remove') {
        const customGoodbye = String(groupRecord.goodbyeMessage || '').trim();
        const goodbyeBody = customGoodbye
          ? customGoodbye.replace(/\{group\}/gi, groupName).replace(/\{user\}/gi, `@${digits}`)
          : `Sampai jumpa @${digits} dari *${groupName}*. Semoga sukses selalu!`;
        caption = `◈ *sᴇʟᴀᴍᴀᴛ ᴛɪɴɢɢᴀʟ*\n\n${goodbyeBody}`;
      } else if (action === 'promote') {
        caption = `◈ *ᴀᴅᴍɪɴ ʙᴀʀᴜ*\n\nSelamat @${digits}! Kamu resmi menjadi Admin di *${groupName}*.`;
      } else if (action === 'demote') {
        caption = `◈ *ɢᴏᴏᴅ ʟᴜᴄᴋ*\n\nGood luck @${digits}, status Admin kamu di *${groupName}* telah dilepas. Terima kasih atas kontribusinya!`;
      }

      try {
        const cardBuf = await renderEventCard({
          type: cardType,
          userName: displayName,
          userTag: digits,
          groupName,
          memberCount,
          roleKey: targetRole.key,
          avatarUrl,
        });
        const sent = await sock.sendMessage(groupId, {
          image: cardBuf,
          caption,
          mentions: [pJid],
        });
        trackSentMessageId(sent?.key?.id);
      } catch (err) {
        logger.warn('CANVAS', `Gagal mengirim kartu ${cardType}: ${err?.message || err}`);
      }
    }
  });

  return sock;
}

async function stopWhatsAppBot() {
  manualStop = true;
  clearReconnectTimer();
  reconnectAttempts = 0;
  if (activeSocket) {
    try {
      activeSocket.end(undefined);
    } catch {
      // ignore
    }
    activeSocket = null;
  }
  automation.attachSocket(null);
  setConnectionState({
    status: 'closed',
    qr: null,
    pairingCode: null,
    connectedUser: null,
    lastError: null,
  });
  logger.info('WA', 'Sesi bot dihentikan oleh administrator.');
  return getConnectionSnapshot();
}

async function resetSession(options = {}) {
  await stopWhatsAppBot();
  const sessionsDir = path.resolve(config.paths.sessions);
  if (fs.existsSync(sessionsDir)) {
    for (const entry of fs.readdirSync(sessionsDir)) {
      if (entry === '.gitkeep') continue;
      const target = path.resolve(sessionsDir, entry);
      if (target.startsWith(sessionsDir + path.sep)) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    }
  }
  setConnectionState({
    status: 'idle',
    qr: null,
    pairingCode: null,
    pairingNumber: null,
    method: null,
    lastError: null,
    connectedUser: null,
    connectedAt: null,
  });
  logger.info('WA', 'Sesi lama dibersihkan (sessions/). Siap untuk sesi baru.');

  if (options?.autoStart) {
    const nextMethod = options.method === 'qr' ? 'qr' : 'pairing';
    const nextNumber =
      nextMethod === 'pairing'
        ? normalizeWaPhone(options.pairingNumber) || resolveDefaultPairingNumber()
        : undefined;
    startWhatsAppBot({
      method: nextMethod,
      pairingNumber: nextNumber,
      aiClient: options.aiClient,
      listeners: options.listeners,
    }).catch((err) => {
      logger.error('WA', `Gagal memulai sesi baru: ${err.message}`);
    });
  }

  return getConnectionSnapshot();
}

async function restartWhatsAppBot(options = {}) {
  const nextMethod = options.method || (hasSavedSession() ? 'qr' : lastStartOptions.method || 'qr');
  const nextPairingNumber =
    nextMethod === 'pairing'
      ? normalizeWaPhone(options.pairingNumber) || lastStartOptions.pairingNumber || resolveDefaultPairingNumber()
      : undefined;

  pendingRestartNotify = options.notifyChatId
    ? { chatId: String(options.notifyChatId), requestedAt: Date.now() }
    : null;

  await stopWhatsAppBot();
  db.reload();
  pluginManager.loadAll();
  logger.info('WA', 'Memulai ulang bot, memuat ulang plugin & database...');

  return await startWhatsAppBot({
    method: nextMethod,
    pairingNumber: nextPairingNumber,
    aiClient: options.aiClient || activeAiClient,
    listeners: options.listeners || activeListeners,
  });
}

if (require.main === module) {
  startWhatsAppBot().catch((err) => {
    logger.error('OTAK', `Gagal memulai Neara Bot: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  initializeCore,
  startWhatsAppBot,
  stopWhatsAppBot,
  restartWhatsAppBot,
  resetSession,
  resolveDefaultPairingNumber,
  getConnectionSnapshot,
  getSocket: () => activeSocket,
  handleMessage,
};
