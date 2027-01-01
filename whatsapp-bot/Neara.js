'use strict';

/**
 * Neara.js — Message Handler & Command Processing Center (replaces case.js)
 * Pipeline: otak.js -> Neara.js -> Plugin Manager -> Plugins -> Database
 */

const settings = require('./settings');
const db = require('./database/db');
const pluginManager = require('./system/pluginManager');
const { resolveRole, hasPermission, permissionDeniedMessage } = require('./system/permissions');
const { checkRateLimit, containsWhatsAppInviteLink } = require('./system/security');
const { formatUserError } = require('./system/errorHandler');
const logger = require('./system/logger');
const { normalizePhone, extractCommandText } = require('./lib/helpers');
const { formatDuration } = require('./lib/formatter');
const { extractContextInfo } = require('./lib/mediaInput');

function recordGroupActivity(groupId, senderNumber, senderName, isCommand = false) {
  if (!groupId || !senderNumber) return;
  try {
    const list = db.read('group_stats');
    const now = new Date().toISOString();
    let entry = list.find((s) => s.groupId === groupId);
    if (!entry) {
      entry = {
        groupId,
        totalMessages: 0,
        totalCommands: 0,
        members: {},
        createdAt: now,
        lastActivityAt: now,
      };
      list.push(entry);
    }
    entry.totalMessages = Number(entry.totalMessages || 0) + 1;
    if (isCommand) entry.totalCommands = Number(entry.totalCommands || 0) + 1;
    entry.lastActivityAt = now;
    if (!entry.members || typeof entry.members !== 'object') entry.members = {};
    const prev = entry.members[senderNumber] || { name: senderName || senderNumber, messages: 0, commands: 0 };
    entry.members[senderNumber] = {
      name: senderName || prev.name || senderNumber,
      messages: Number(prev.messages || 0) + 1,
      commands: Number(prev.commands || 0) + (isCommand ? 1 : 0),
      lastSeen: now,
    };
    db.write('group_stats', list);
  } catch {
    // non-fatal stats error
  }
}

function findMentionedAfkUsers(rawMessage, chatId, senderNumber) {
  try {
    const afkList = db.read('afk');
    if (!Array.isArray(afkList) || afkList.length === 0) return [];
    const ctxInfo = extractContextInfo(rawMessage);
    const targets = new Set();
    if (Array.isArray(ctxInfo?.mentionedJid)) {
      ctxInfo.mentionedJid.forEach((j) => {
        const num = normalizePhone(j);
        if (num) targets.add(num);
      });
    }
    if (ctxInfo?.participant) {
      const num = normalizePhone(ctxInfo.participant);
      if (num) targets.add(num);
    }
    if (targets.size === 0) return [];
    return afkList.filter(
      (a) =>
        a &&
        a.number !== senderNumber &&
        targets.has(a.number) &&
        (a.chatId === chatId || a.chatId === 'global')
    );
  } catch {
    return [];
  }
}

const MAX_TRACKED_SENT_IDS = 500;
const sentMessageIds = new Set();

function trackSentMessageId(id) {
  if (!id) return;
  sentMessageIds.add(String(id));
  if (sentMessageIds.size > MAX_TRACKED_SENT_IDS) {
    const oldest = sentMessageIds.values().next().value;
    if (oldest) sentMessageIds.delete(oldest);
  }
}

function isBotSentMessage(id) {
  return Boolean(id) && sentMessageIds.has(String(id));
}

function matchPrefix(text, activePrefix) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  if (activePrefix && trimmed.startsWith(activePrefix)) {
    return { prefix: activePrefix, withoutPrefix: trimmed.slice(activePrefix.length).trim() };
  }
  return null;
}

function matchFaqAutoReply(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || lower.length < 2) return null;
  const faqs = db.read('faq');
  for (const item of faqs) {
    if (item && item.enabled === false) continue;
    if (!Array.isArray(item.keywords) || item.keywords.length === 0) continue;
    const mode = item.matchMode === 'exact' ? 'exact' : 'contains';
    const matched = item.keywords.some((kw) => {
      const normalized = String(kw || '').toLowerCase().trim();
      if (!normalized) return false;
      return mode === 'exact' ? lower === normalized : lower.includes(normalized);
    });
    if (matched) {
      return `*Auto-Reply CS · ${item.question}*\n\n${item.answer}\n\n_Neara Bot · Dekat Meski Jauh_`;
    }
  }
  return null;
}

/**
 * Handle an incoming WhatsApp message (works for both real Baileys events and headless web/test calls).
 * @returns {Promise<{ handled: boolean, reply: string|null, command?: string, plugin?: string, meta?: object }>}
 */
async function handleMessage(rawMessage, runtime = {}) {
  const {
    senderNumber: overrideSender,
    senderName: overrideName,
    chatId: overrideChatId,
    isGroup: overrideIsGroup,
    isGroupAdmin = false,
    sock = null,
    aiClient = null,
    silentSend = false,
  } = runtime;

  const text = extractCommandText(rawMessage);
  const rootMsg = rawMessage?.message || {};
  const quotedMsg = rootMsg.extendedTextMessage?.contextInfo?.quotedMessage || {};
  const hasIncomingMedia = Boolean(
    rootMsg.imageMessage ||
      rootMsg.audioMessage ||
      rootMsg.videoMessage ||
      rootMsg.documentMessage ||
      quotedMsg.imageMessage ||
      quotedMsg.audioMessage ||
      quotedMsg.videoMessage ||
      quotedMsg.documentMessage
  );
  if (!text && !hasIncomingMedia) {
    return { handled: false, reply: null };
  }

  // Extract sender & chat metadata from Baileys message or runtime override
  const key = rawMessage?.key || {};
  const isFromMe = Boolean(key.fromMe);

  // Prevent infinite loops: never re-process messages sent by this bot itself
  if (isFromMe && isBotSentMessage(key.id)) {
    return { handled: false, reply: null, meta: { skipped: 'bot_echo' } };
  }

  const chatId = overrideChatId || key.remoteJid || '6285800650661@s.whatsapp.net';
  const isGroup = overrideIsGroup !== undefined ? Boolean(overrideIsGroup) : String(chatId).endsWith('@g.us');
  const connectedPhone = sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0] : '';
  const connectedLid = sock?.user?.lid ? sock.user.lid.split(':')[0].split('@')[0] : '';
  const participantCandidate = key.participantAlt || key.participant;
  const dmCandidate = key.remoteJidAlt || key.remoteJid;
  const rawSender =
    overrideSender ||
    (isFromMe ? connectedPhone || settings.mainOwnerNumber : isGroup ? participantCandidate : dmCandidate) ||
    settings.mainOwnerNumber;
  const senderDigits = normalizePhone(rawSender);
  const isConnectedLid = Boolean(connectedLid && String(rawSender).split(':')[0].split('@')[0] === connectedLid);
  const senderNumber = isConnectedLid && connectedPhone ? normalizePhone(connectedPhone) : senderDigits;
  const connectedPhoneDigits = connectedPhone ? normalizePhone(connectedPhone) : '';
  const chatIdDigits = String(chatId || '').split(':')[0].split('@')[0];
  const isBotSelfChat =
    !isGroup &&
    Boolean(
      (connectedPhoneDigits && normalizePhone(chatIdDigits) === connectedPhoneDigits) ||
        (connectedLid && chatIdDigits === connectedLid) ||
        (!sock && chatIdDigits === senderNumber)
    );
  const senderName =
    overrideName ||
    (isFromMe ? sock?.user?.name || settings.botName : rawMessage?.pushName) ||
    senderNumber;

  const sendReply = async (replyText) => {
    if (!replyText) return;
    if (sock && !silentSend && typeof sock.sendMessage === 'function') {
      const sent = await sock.sendMessage(
        chatId,
        { text: replyText },
        rawMessage?.key ? { quoted: rawMessage } : undefined
      );
      trackSentMessageId(sent?.key?.id);
    }
  };

  const sendMedia = async (payload) => {
    if (!payload) return null;
    if (sock && !silentSend && typeof sock.sendMessage === 'function') {
      const normalized = { ...payload };
      if (typeof normalized.mimetype === 'string') {
        normalized.mimetype = normalized.mimetype.split(';')[0].trim() || normalized.mimetype;
      }
      if (normalized.audio && (!normalized.mimetype || normalized.mimetype === 'application/octet-stream')) {
        normalized.mimetype = 'audio/mpeg';
      }
      if (normalized.video && (!normalized.mimetype || normalized.mimetype === 'application/octet-stream')) {
        normalized.mimetype = 'video/mp4';
      }
      const sent = await sock.sendMessage(
        chatId,
        normalized,
        rawMessage?.key ? { quoted: rawMessage } : undefined
      );
      trackSentMessageId(sent?.key?.id);
      return sent;
    }
    return null;
  };

  // Register/touch user & group in database
  const user = db.ensureUser(senderNumber, senderName);
  const group = isGroup ? db.ensureGroup(chatId, runtime.groupName || 'Grup WhatsApp') : null;
  const role = resolveRole(senderNumber, { isGroupAdmin });
  const botSettings = db.getSettings();
  const activePrefix = botSettings.prefix || settings.prefix;

  // Respect owner-configurable handleSelfMessages toggle
  if (isFromMe && botSettings.handleSelfMessages === false) {
    return { handled: false, reply: null, meta: { skipped: 'self_disabled' } };
  }

  // Strict SELF mode guard: silently ignore ALL non-owner traffic on live WhatsApp
  // (prevents FAQ auto-reply spam, anti-link spam, unknown-command spam, and "mode self" reply loops)
  const isAuthorizedInSelf = isFromMe || role.isOwner;
  if (botSettings.mode === 'self' && !isAuthorizedInSelf) {
    if (sock && !silentSend) {
      return { handled: false, reply: null, meta: { skipped: 'self_mode', senderNumber } };
    }
  }

  // Per-group bot access control (.setbotuse): silently ignore non-owner messages when bot is disabled in this group
  if (isGroup && group && group.botEnabled === false && !role.isOwner && !isFromMe) {
    if (sock && !silentSend) {
      return { handled: false, reply: null, meta: { skipped: 'group_bot_disabled', chatId } };
    }
    const disabledMsg = 'Bot sedang dinonaktifkan untuk grup ini oleh Owner.';
    return { handled: true, reply: disabledMsg, meta: { blocked: 'group_bot_disabled', chatId } };
  }

  // Group anti-link check for non-admin/non-owner (skip bot's own messages & self mode)
  if (
    botSettings.mode !== 'self' &&
    !isFromMe &&
    isGroup &&
    group?.antilink &&
    !role.isAdmin &&
    !role.isOwner &&
    containsWhatsAppInviteLink(text)
  ) {
    const warnMsg =
      `*Keamanan Grup*\n\nTautan undangan grup terdeteksi dari ${senderName} (${senderNumber}). Mohon patuhi aturan grup.`;
    await sendReply(warnMsg);
    return {
      handled: true,
      reply: warnMsg,
      meta: { action: 'antilink_warning', senderNumber },
    };
  }

  // Group bad-word auto-mod filter (.filterkata) for non-admin/non-owner
  if (
    botSettings.mode !== 'self' &&
    !isFromMe &&
    isGroup &&
    group?.badwordFilter &&
    !role.isAdmin &&
    !role.isOwner &&
    text
  ) {
    try {
      const gaMod = require('./plugins/administration/groupAssistant');
      const hitWord = typeof gaMod.checkBadWord === 'function' ? gaMod.checkBadWord(group, text) : null;
      if (hitWord) {
        if (sock && !silentSend && typeof sock.sendMessage === 'function' && rawMessage?.key) {
          try {
            await sock.sendMessage(chatId, { delete: rawMessage.key });
          } catch {
            // Bot may not be group admin; still warn politely
          }
        }
        const warnMsg = `*Moderasi Grup*\n\nMohon jaga bahasa ya, ${senderName}. Kata terlarang terdeteksi.`;
        await sendReply(warnMsg);
        return {
          handled: true,
          reply: warnMsg,
          meta: { action: 'badword_warning', senderNumber, word: hitWord },
        };
      }
    } catch {
      // non-fatal
    }
  }

  // Parse command prefix
  const parsed = matchPrefix(text, activePrefix);
  const isCommandCall = Boolean(parsed && parsed.withoutPrefix);
  if (isGroup && !isFromMe) {
    recordGroupActivity(chatId, senderNumber, senderName, isCommandCall);
    try {
      const wrappedMod = require('./plugins/entertainment/wrapped');
      if (wrappedMod && typeof wrappedMod.recordWrappedActivity === 'function') {
        const ctxInfo = extractContextInfo(rawMessage);
        const isReply = Boolean(ctxInfo?.quotedMessage);
        wrappedMod.recordWrappedActivity({
          chatId,
          groupName: group?.name || 'Grup WhatsApp',
          senderNumber,
          senderName,
          text,
          isReply,
          isCommand: isCommandCall,
        });
      }
    } catch {
      // non-fatal
    }
    if (!isCommandCall && text) {
      try {
        const gaMod = require('./plugins/administration/groupAssistant');
        if (typeof gaMod.recordGroupMessage === 'function') {
          gaMod.recordGroupMessage(chatId, senderName, senderNumber, text);
        }
      } catch {
        // non-fatal
      }
    }
  }
  // Track daily streak, chat XP & daily quest progress
  if (!isFromMe && senderNumber) {
    try {
      const rankMod = require('./plugins/system/rank');
      if (typeof rankMod.grantActivityXp === 'function') {
        rankMod.grantActivityXp(db, senderNumber, senderName, isCommandCall);
      }
    } catch {
      // non-fatal
    }
  }
  if (!parsed || !parsed.withoutPrefix) {
    // Notify politely if someone mentions or replies to an AFK user in a group
    if (isGroup && !isFromMe && botSettings.mode !== 'self') {
      const mentionedAfk = findMentionedAfkUsers(rawMessage, chatId, senderNumber);
      if (mentionedAfk.length > 0) {
        const lines = mentionedAfk.map((a) => {
          const elapsed = formatDuration(Math.max(0, Date.now() - new Date(a.since).getTime()));
          return `• *${a.name}* sedang AFK (${elapsed} lalu)\n  Alasan: _${a.reason}_`;
        });
        await sendReply(lines.join('\n'));
      }
    }

    // Anonymous confess/menfess seamless two-way relay (NO command prefix needed, DM & bot self-chat only)
    // Normal outgoing DMs from the bot phone to unrelated chats are NEVER intercepted.
    if (!isGroup && (!isFromMe || isBotSelfChat) && text) {
      const confessEntry = pluginManager.get('confess');
      if (confessEntry && confessEntry.enabled) {
        let confessMod = null;
        try {
          confessMod = require(confessEntry.filePath);
        } catch {
          confessMod = null;
        }
        if (
          confessMod &&
          typeof confessMod.hasActiveSession === 'function' &&
          confessMod.hasActiveSession(chatId, senderNumber, isGroup)
        ) {
          try {
            const relayRes = await confessMod.handleSessionReply({
              text,
              chatId,
              senderNumber,
              isGroup,
              isFromMe,
              isSelfChat: isBotSelfChat,
              sock,
              silentSend,
              trackSentMessageId,
            });
            if (relayRes && relayRes.handled) {
              if (relayRes.text) {
                await sendReply(relayRes.text);
              }
              return {
                handled: true,
                reply: relayRes.text || null,
                command: 'confess',
                plugin: 'confess',
                meta: {
                  role: role.key,
                  action: 'confess_relay',
                  data: relayRes.data || null,
                },
              };
            }
          } catch (err) {
            logger.error('CONFESS', `Gagal memproses balasan confess: ${err.message}`);
            const errMsg = 'Terjadi kendala saat meneruskan pesan anonim. Coba lagi sebentar ya.';
            await sendReply(errMsg);
            return {
              handled: true,
              reply: errMsg,
              command: 'confess',
              plugin: 'confess',
              meta: { error: err.message },
            };
          }
        }
      }
    }

    // Interactive .booth wizard replies (numbers, style choices, format switch, cancel, or raw photos)
    const boothEntry = pluginManager.get('booth');
    if (boothEntry && boothEntry.enabled) {
      let boothMod = null;
      try {
        boothMod = require(boothEntry.filePath);
      } catch {
        boothMod = null;
      }
      if (boothMod && typeof boothMod.hasActiveSession === 'function' && boothMod.hasActiveSession(senderNumber)) {
        try {
          const wizardRes = await boothMod.handleSessionReply({
            text,
            rawMessage,
            senderNumber,
            senderName,
            prefix: activePrefix,
            botSettings,
            db,
          });
          if (wizardRes && wizardRes.handled) {
            let replyText = typeof wizardRes.text === 'string' ? wizardRes.text : null;
            let mediaPreview = null;
            if (wizardRes.media && wizardRes.media.buffer) {
              const { type, buffer, mimeType, fileName, caption } = wizardRes.media;
              const mediaCaption = caption || replyText || null;
              if (type === 'image') {
                await sendMedia({ image: buffer, caption: mediaCaption || undefined });
                if (mediaCaption) replyText = null;
              } else if (type === 'document') {
                await sendMedia({
                  document: buffer,
                  mimetype: mimeType || 'application/octet-stream',
                  fileName: fileName || 'file',
                  caption: mediaCaption || undefined,
                });
              }
              if (Buffer.isBuffer(buffer) && buffer.length <= 4 * 1024 * 1024) {
                mediaPreview = {
                  type,
                  mimeType: mimeType || 'application/octet-stream',
                  fileName: fileName || 'file',
                  size: buffer.length,
                  dataUrl: `data:${mimeType || 'application/octet-stream'};base64,${buffer.toString('base64')}`,
                  ...(mediaCaption ? { caption: mediaCaption } : {}),
                };
              }
            }
            if (replyText) {
              await sendReply(replyText);
            }
            return {
              handled: true,
              reply: replyText || wizardRes.media?.caption || null,
              command: 'booth',
              plugin: 'booth',
              media: mediaPreview,
              buttons: Array.isArray(wizardRes.buttons) ? wizardRes.buttons : null,
              meta: { role: role.key, action: 'booth_wizard', data: wizardRes.data || null },
            };
          }
        } catch (err) {
          logger.error('BOOTH', `Gagal memproses sesi booth: ${err.message}`);
          const errMsg = `Terjadi kendala saat memproses photobooth: ${err.message}`;
          await sendReply(errMsg);
          return { handled: true, reply: errMsg, command: 'booth', plugin: 'booth', meta: { error: err.message } };
        }
      }
    }

    // Interactive numeric/shortcut session replies (downloader .pin/.tiktok, .quote 1-17, .menu 1-7)
    // Always prioritize whichever interactive session was opened/updated most recently.
    const interactiveCandidates = [];
    const loadEnabled = (name) => {
      const entry = pluginManager.get(name);
      if (!entry || !entry.enabled) return null;
      try {
        return require(entry.filePath);
      } catch {
        return null;
      }
    };

    const dlMod = loadEnabled('downloader');
    if (dlMod && typeof dlMod.hasActiveSession === 'function' && dlMod.hasActiveSession(chatId, senderNumber)) {
      interactiveCandidates.push({
        name: 'downloader',
        updatedAt: typeof dlMod.getSessionUpdatedAt === 'function' ? dlMod.getSessionUpdatedAt(chatId, senderNumber) : 1,
        run: () => dlMod.handleSessionReply({ text, chatId, senderNumber, senderName, role, prefix: activePrefix }),
      });
    }

    const quotesMod = loadEnabled('quotes');
    if (quotesMod && typeof quotesMod.hasActiveSession === 'function' && quotesMod.hasActiveSession(chatId, senderNumber)) {
      interactiveCandidates.push({
        name: 'quotes',
        updatedAt: typeof quotesMod.getSessionUpdatedAt === 'function' ? quotesMod.getSessionUpdatedAt(chatId, senderNumber) : 1,
        run: () => quotesMod.handleSessionReply({ text, chatId, senderNumber, senderName, role, prefix: activePrefix }),
      });
    }

    const sysMod = loadEnabled('system');
    if (sysMod && typeof sysMod.hasActiveMenuSession === 'function' && sysMod.hasActiveMenuSession(chatId, senderNumber)) {
      interactiveCandidates.push({
        name: 'system',
        updatedAt: typeof sysMod.getMenuSessionUpdatedAt === 'function' ? sysMod.getMenuSessionUpdatedAt(chatId, senderNumber) : 1,
        run: () =>
          sysMod.handleMenuSessionReply({
            text,
            chatId,
            senderNumber,
            senderName,
            role,
            prefix: activePrefix,
            db,
            pluginManager,
            settings,
            botSettings,
          }),
      });
    }

    const groupManageMod = loadEnabled('groupmanage');
    if (
      groupManageMod &&
      typeof groupManageMod.hasActiveSession === 'function' &&
      groupManageMod.hasActiveSession(chatId, senderNumber)
    ) {
      interactiveCandidates.push({
        name: 'groupmanage',
        updatedAt:
          typeof groupManageMod.getSessionUpdatedAt === 'function'
            ? groupManageMod.getSessionUpdatedAt(chatId, senderNumber)
            : 1,
        run: () => groupManageMod.handleSessionReply({ text, chatId, senderNumber, db, sock }),
      });
    }

    const panelMod = loadEnabled('panel');
    if (
      panelMod &&
      typeof panelMod.hasActiveSession === 'function' &&
      panelMod.hasActiveSession(chatId, senderNumber)
    ) {
      interactiveCandidates.push({
        name: 'panel',
        updatedAt:
          typeof panelMod.getSessionUpdatedAt === 'function'
            ? panelMod.getSessionUpdatedAt(chatId, senderNumber)
            : 1,
        run: () =>
          panelMod.handleSessionReply({
            text,
            chatId,
            senderNumber,
            senderName,
            role,
            settings,
          }),
      });
    }

    const randomMod = loadEnabled('random');
    if (
      randomMod &&
      typeof randomMod.hasActiveSession === 'function' &&
      randomMod.hasActiveSession(chatId, senderNumber)
    ) {
      interactiveCandidates.push({
        name: 'random',
        updatedAt:
          typeof randomMod.getSessionUpdatedAt === 'function'
            ? randomMod.getSessionUpdatedAt(chatId, senderNumber)
            : 1,
        run: () => randomMod.handleSessionReply({ text, chatId, senderNumber, prefix: activePrefix }),
      });
    }

    const musicMod = loadEnabled('music');
    if (
      musicMod &&
      typeof musicMod.hasActiveSession === 'function' &&
      musicMod.hasActiveSession(chatId, senderNumber)
    ) {
      interactiveCandidates.push({
        name: 'music',
        updatedAt:
          typeof musicMod.getSessionUpdatedAt === 'function'
            ? musicMod.getSessionUpdatedAt(chatId, senderNumber)
            : 1,
        run: () => musicMod.handleSessionReply({ text, chatId, senderNumber, prefix: activePrefix }),
      });
    }

    const multiplayerMod = loadEnabled('multiplayer');
    if (
      multiplayerMod &&
      typeof multiplayerMod.hasActiveSession === 'function' &&
      multiplayerMod.hasActiveSession(chatId, senderNumber)
    ) {
      interactiveCandidates.push({
        name: 'multiplayer',
        updatedAt:
          typeof multiplayerMod.getSessionUpdatedAt === 'function'
            ? multiplayerMod.getSessionUpdatedAt(chatId, senderNumber)
            : 1,
        run: () =>
          multiplayerMod.handleSessionReply({
            text,
            chatId,
            senderNumber,
            senderName,
            role,
            prefix: activePrefix,
            db,
            sock,
            silentSend,
            trackSentMessageId,
          }),
      });
    }

    const socialGamesMod = loadEnabled('socialgames');
    if (
      socialGamesMod &&
      typeof socialGamesMod.hasActiveSession === 'function' &&
      socialGamesMod.hasActiveSession(chatId, senderNumber)
    ) {
      interactiveCandidates.push({
        name: 'socialgames',
        updatedAt:
          typeof socialGamesMod.getSessionUpdatedAt === 'function'
            ? socialGamesMod.getSessionUpdatedAt(chatId, senderNumber)
            : 1,
        run: () =>
          socialGamesMod.handleSessionReply({
            text,
            chatId,
            senderNumber,
            senderName,
            role,
            prefix: activePrefix,
            db,
            sock,
            trackSentMessageId,
          }),
      });
    }

    const kuisMod = loadEnabled('kuisrebutan');
    if (
      kuisMod &&
      typeof kuisMod.hasActiveSession === 'function' &&
      kuisMod.hasActiveSession(chatId)
    ) {
      interactiveCandidates.push({
        name: 'kuisrebutan',
        updatedAt:
          typeof kuisMod.getSessionUpdatedAt === 'function'
            ? kuisMod.getSessionUpdatedAt(chatId)
            : 1,
        run: () =>
          kuisMod.handleSessionReply({
            text,
            chatId,
            senderNumber,
            senderName,
            sock,
            silentSend,
            trackSentMessageId,
          }),
      });
    }

    interactiveCandidates.sort((a, b) => b.updatedAt - a.updatedAt);

    for (const candidate of interactiveCandidates) {
      try {
        const sRes = await candidate.run();
        if (sRes && sRes.handled) {
          let replyText = typeof sRes.text === 'string' ? sRes.text : null;
          let mediaPreview = null;
          if (sRes.media && sRes.media.buffer) {
            const { type, buffer, mimeType, fileName, caption } = sRes.media;
            const mediaCaption = caption || replyText || null;
            const cleanMime = String(mimeType || '').split(';')[0].trim() || undefined;
            if (type === 'image') {
              await sendMedia({ image: buffer, caption: mediaCaption || undefined });
              if (mediaCaption) replyText = null;
            } else if (type === 'video') {
              await sendMedia({
                video: buffer,
                mimetype: cleanMime || 'video/mp4',
                caption: mediaCaption || undefined,
              });
              if (mediaCaption) replyText = null;
            } else if (type === 'audio') {
              await sendMedia({
                audio: buffer,
                mimetype: cleanMime || 'audio/mpeg',
                ptt: Boolean(sRes.media.ptt),
              });
            } else if (type === 'document') {
              await sendMedia({
                document: buffer,
                mimetype: cleanMime || 'application/octet-stream',
                fileName: fileName || 'file',
                caption: mediaCaption || undefined,
              });
            }
            if (Buffer.isBuffer(buffer) && buffer.length <= 4 * 1024 * 1024) {
              mediaPreview = {
                type,
                mimeType: mimeType || 'application/octet-stream',
                fileName: fileName || 'file',
                size: buffer.length,
                dataUrl: `data:${mimeType || 'application/octet-stream'};base64,${buffer.toString('base64')}`,
                ...(mediaCaption ? { caption: mediaCaption } : {}),
              };
            }
          }
          if (replyText) {
            await sendReply(replyText);
          }
          return {
            handled: true,
            reply: replyText || sRes.media?.caption || null,
            command: candidate.name,
            plugin: candidate.name,
            media: mediaPreview,
            buttons: Array.isArray(sRes.buttons) ? sRes.buttons : null,
            meta: { role: role.key, action: `${candidate.name}_session`, data: sRes.data || null },
          };
        }
      } catch (err) {
        logger.error(candidate.name.toUpperCase(), `Gagal memproses pilihan sesi: ${err.message}`);
        const errMsg = `Gagal memproses pilihan: ${err.message}`;
        await sendReply(errMsg);
        return {
          handled: true,
          reply: errMsg,
          command: candidate.name,
          plugin: candidate.name,
          meta: { error: err.message },
        };
      }
    }

    // Auto-send keyword sticker (database/stc) when owner/bot sends an exact saved keyword
    if (text && (role.isOwner || isFromMe)) {
      const autoStcMod = loadEnabled('autostc');
      if (autoStcMod && typeof autoStcMod.matchAndGetSticker === 'function') {
        const hit = autoStcMod.matchAndGetSticker(text);
        if (hit && hit.buffer) {
          await sendMedia({ sticker: hit.buffer });
          const stcPreview =
            hit.buffer.length <= 4 * 1024 * 1024
              ? {
                  type: 'sticker',
                  mimeType: 'image/webp',
                  fileName: hit.fileName,
                  size: hit.buffer.length,
                  dataUrl: `data:image/webp;base64,${hit.buffer.toString('base64')}`,
                }
              : null;
          return {
            handled: true,
            reply: null,
            command: 'autostc',
            plugin: 'autostc',
            media: stcPreview,
            meta: { action: 'auto_sticker', keyword: hit.keyword },
          };
        }
      }
    }

    // Auto-detect bare media URLs (TikTok/YouTube/Instagram/Pinterest/X) and offer 1-step download
    if (text && botSettings.mode !== 'self' && !isFromMe && dlMod && typeof dlMod.detectAutoDownloadUrl === 'function') {
      let autoDlOn = true;
      try {
        const gaMod = require('./plugins/administration/groupAssistant');
        if (typeof gaMod.isAutoDlEnabled === 'function') {
          autoDlOn = gaMod.isAutoDlEnabled(group, botSettings);
        }
      } catch {
        autoDlOn = true;
      }
      if (autoDlOn) {
        const detected = dlMod.detectAutoDownloadUrl(text);
        if (detected) {
          const offer = dlMod.openAutoDownloadOffer({
            ...detected,
            chatId,
            senderNumber,
          });
          await sendReply(offer.text);
          return {
            handled: true,
            reply: offer.text,
            command: 'autodl',
            plugin: 'downloader',
            buttons: offer.buttons || null,
            meta: { action: 'autodl_offer', platform: detected.platform },
          };
        }
      }
    }

    // Zero-Command Ambient Mode (natural memory phrases, auto-VN TL;DR, smart screenshot scan)
    if (!isFromMe && botSettings.mode !== 'self') {
      try {
        const ambientRouter = require('./system/ambientRouter');
        const ambRes = await ambientRouter.tryHandleAmbient({
          text,
          rawMessage,
          sock,
          chatId,
          senderNumber,
          senderName,
          isGroup,
          group,
          botSettings,
          prefix: activePrefix,
        });
        if (ambRes && ambRes.handled) {
          let mediaPreview = null;
          let replyText = ambRes.text || null;
          if (ambRes.media && ambRes.media.buffer) {
            await sendMedia({
              image: ambRes.media.buffer,
              caption: replyText || undefined,
            });
            if (Buffer.isBuffer(ambRes.media.buffer) && ambRes.media.buffer.length <= 4 * 1024 * 1024) {
              mediaPreview = {
                type: 'image',
                mimeType: ambRes.media.mimeType || 'image/png',
                fileName: ambRes.media.fileName || 'neara-signature.png',
                size: ambRes.media.buffer.length,
                dataUrl: `data:${ambRes.media.mimeType || 'image/png'};base64,${ambRes.media.buffer.toString('base64')}`,
                ...(replyText ? { caption: replyText } : {}),
              };
            }
            replyText = null;
          } else if (replyText) {
            await sendReply(replyText);
          }
          return {
            handled: true,
            reply: ambRes.text || null,
            command: 'ambient',
            plugin: 'memory',
            media: mediaPreview,
            buttons: Array.isArray(ambRes.buttons) ? ambRes.buttons : null,
            meta: { action: ambRes.action || 'ambient', senderNumber },
          };
        }
      } catch (err) {
        logger.warn('AMBIENT', `Ambient handler dilewati: ${err?.message || err}`);
      }
    }

    // Customer Service auto-reply FAQ (public mode & non-command incoming messages only)
    if (text && botSettings.mode !== 'self' && !isFromMe && botSettings.autoReplyFaq !== false) {
      const faqReply = matchFaqAutoReply(text);
      if (faqReply) {
        await sendReply(faqReply);
        return {
          handled: true,
          reply: faqReply,
          meta: { action: 'faq_autoreply', senderNumber },
        };
      }
    }
    return { handled: false, reply: null };
  }

  // Split command and arguments
  const tokens = parsed.withoutPrefix.split(/\s+/);
  const command = tokens[0].toLowerCase();
  const args = tokens.slice(1);
  const q = parsed.withoutPrefix.slice(tokens[0].length).trim();

  // Check bot mode (self = owner/fromMe only; silent on live WA, explicit notice in web simulator)
  if (botSettings.mode === 'self' && !isAuthorizedInSelf) {
    const selfMsg = 'Neara Bot sedang dalam mode *self* (hanya dapat diakses oleh Owner).';
    if (!sock) {
      return { handled: true, reply: selfMsg, command, meta: { blocked: 'self_mode' } };
    }
    return { handled: false, reply: null, command, meta: { skipped: 'self_mode' } };
  }

  // Check banned user
  if (db.isBanned(senderNumber)) {
    const banMsg = 'Akun Anda sedang dibatasi oleh administrator Neara Bot.';
    await sendReply(banMsg);
    return { handled: true, reply: banMsg, command, meta: { blocked: 'banned' } };
  }

  // Check rate limit (exempt owners)
  if (botSettings.antiSpam !== false && !role.isOwner) {
    const rl = checkRateLimit(senderNumber);
    if (!rl.allowed) {
      const msg = `Terlalu banyak permintaan. Mohon tunggu *${rl.retryAfterSec} detik* lalu coba kembali.`;
      await sendReply(msg);
      return { handled: true, reply: msg, command, meta: { blocked: 'rate_limit' } };
    }
  }

  // Resolve plugin via Plugin Manager
  const { plugin, disabled } = pluginManager.findByCommand(command);
  if (!plugin) {
    const unknownMsg = `Perintah *${activePrefix}${command}* tidak ditemukan.\nKetik *${activePrefix}menu* untuk melihat seluruh fitur yang tersedia.`;
    await sendReply(unknownMsg);
    return { handled: true, reply: unknownMsg, command, meta: { unknownCommand: true } };
  }

  if (disabled) {
    const disabledMsg = `Plugin *${plugin.name}* sedang dinonaktifkan sementara oleh administrator.`;
    await sendReply(disabledMsg);
    return { handled: true, reply: disabledMsg, command, plugin: plugin.name, meta: { disabled: true } };
  }

  // Check per-command or plugin-level permission
  const requiredPerm = (plugin.commandPermissions && plugin.commandPermissions[command]) || plugin.permission;
  if (!hasPermission(requiredPerm, role)) {
    const denied = permissionDeniedMessage(requiredPerm);
    await sendReply(denied);
    return {
      handled: true,
      reply: denied,
      command,
      plugin: plugin.name,
      meta: { blocked: 'permission_denied', requiredPerm },
    };
  }

  // Update XP & command count stats
  db.incrementCommandStat();
  const nextXp = (user.xp || 0) + 10;
  const nextLevel = Math.floor(nextXp / 200) + 1;
  db.updateUser(senderNumber, {
    xp: nextXp,
    level: Math.max(user.level || 1, nextLevel),
    commandCount: (user.commandCount || 0) + 1,
    lastSeen: new Date().toISOString(),
  });

  // Build execution context for the plugin
  const ctx = {
    command,
    args,
    text: q,
    prefix: activePrefix,
    senderNumber,
    senderName,
    chatId,
    isGroup,
    isGroupAdmin,
    isFromMe,
    isSelfChat: isBotSelfChat,
    role,
    user: db.ensureUser(senderNumber, senderName),
    group,
    settings,
    botSettings,
    db,
    pluginManager,
    logger,
    sock,
    aiClient,
    rawMessage,
    reply: sendReply,
    sendMedia,
    trackSentMessageId,
  };

  try {
    logger.info('COMMAND', `${senderName} (${role.key}) -> ${activePrefix}${command} ${q}`.trim());
    const result = await plugin.execute(ctx);

    let replyText = null;
    let mediaPreview = null;
    let contactsPreview = null;
    let buttons = null;

    if (typeof result === 'string') {
      replyText = result;
      await sendReply(replyText);
    } else if (result && typeof result === 'object') {
      replyText = typeof result.text === 'string' ? result.text : null;
      buttons = Array.isArray(result.buttons) ? result.buttons : null;

      // Deliver native WhatsApp contact card (vCard) when returned by plugin (e.g. .owner)
      if (result.contacts && Array.isArray(result.contacts.contacts) && result.contacts.contacts.length > 0) {
        const contactItems = result.contacts.contacts
          .filter((c) => c && typeof c.vcard === 'string')
          .map((c) => ({ vcard: c.vcard }));
        if (contactItems.length > 0) {
          await sendMedia({
            contacts: {
              displayName: String(result.contacts.displayName || 'Kontak Neara Bot'),
              contacts: contactItems,
            },
          });
          contactsPreview = {
            displayName: String(result.contacts.displayName || 'Kontak Neara Bot'),
            contacts: result.contacts.contacts.map((c) => ({
              displayName: String(c.displayName || c.name || 'Kontak'),
              number: String(c.number || ''),
              role: String(c.role || ''),
              vcard: String(c.vcard || ''),
            })),
          };
        }
      }

      // Deliver actual WhatsApp file/sticker/image/video/document when returned by plugin
      const mentionList = Array.isArray(result.mentions) ? result.mentions.filter(Boolean) : undefined;
      let mediaCaption = null;
      if (result.media && result.media.buffer) {
        const { type, buffer, mimeType, fileName, caption } = result.media;
        mediaCaption = caption || replyText || null;
        const cleanMime = String(mimeType || '').split(';')[0].trim() || undefined;
        if (type === 'sticker') {
          await sendMedia({
            sticker: buffer,
            ...(result.media.sound ? { sound: result.media.sound } : {}),
          });
        } else if (type === 'image') {
          await sendMedia({
            image: buffer,
            caption: mediaCaption || undefined,
            ...(mentionList ? { mentions: mentionList } : {}),
          });
          if (mediaCaption) replyText = result.keepTextWithMedia ? replyText : null;
        } else if (type === 'video') {
          await sendMedia({
            video: buffer,
            mimetype: cleanMime || 'video/mp4',
            caption: mediaCaption || undefined,
            ...(mentionList ? { mentions: mentionList } : {}),
          });
          if (mediaCaption) replyText = result.keepTextWithMedia ? replyText : null;
        } else if (type === 'audio') {
          await sendMedia({
            audio: buffer,
            mimetype: cleanMime || 'audio/mpeg',
            ptt: Boolean(result.media.ptt),
          });
        } else if (type === 'document') {
          await sendMedia({
            document: buffer,
            mimetype: cleanMime || 'application/octet-stream',
            fileName: fileName || 'file',
            caption: mediaCaption || undefined,
            ...(mentionList ? { mentions: mentionList } : {}),
          });
        }

        // Only serialize safe preview data for the web control panel
        if (Buffer.isBuffer(buffer) && buffer.length <= 4 * 1024 * 1024) {
          mediaPreview = {
            type,
            mimeType: mimeType || 'application/octet-stream',
            fileName: fileName || (type === 'sticker' ? 'sticker.webp' : type === 'audio' ? 'audio.mp3' : 'file'),
            size: buffer.length,
            dataUrl: `data:${mimeType || 'application/octet-stream'};base64,${buffer.toString('base64')}`,
            ...(mediaCaption ? { caption: mediaCaption } : {}),
          };
        }
      }

      // Optional follow-up media items (e.g. .stcaudio sending WebP sticker followed by paired MP3 audio)
      if (Array.isArray(result.extraMedia)) {
        for (const extra of result.extraMedia) {
          if (!extra || !extra.buffer) continue;
          const cleanExtraMime = String(extra.mimeType || '').split(';')[0].trim() || undefined;
          if (extra.type === 'sticker') {
            await sendMedia({
              sticker: extra.buffer,
              ...(extra.sound ? { sound: extra.sound } : {}),
            });
          } else if (extra.type === 'image') {
            await sendMedia({ image: extra.buffer, caption: extra.caption || undefined });
          } else if (extra.type === 'video') {
            await sendMedia({
              video: extra.buffer,
              mimetype: cleanExtraMime || 'video/mp4',
              caption: extra.caption || undefined,
            });
          } else if (extra.type === 'audio') {
            await sendMedia({
              audio: extra.buffer,
              mimetype: cleanExtraMime || 'audio/mpeg',
              ptt: Boolean(extra.ptt),
            });
          } else if (extra.type === 'document') {
            await sendMedia({
              document: extra.buffer,
              mimetype: cleanExtraMime || 'application/octet-stream',
              fileName: extra.fileName || 'file',
              caption: extra.caption || undefined,
            });
          }
        }
      }

      if (replyText) {
        const skipTextOnLive =
          Boolean(result.skipTextOnLive && sock && !silentSend) ||
          Boolean(result.silentTextOnLive && sock && !silentSend && result.media);
        if (!skipTextOnLive) {
          if (mentionList && sock && !silentSend && typeof sock.sendMessage === 'function') {
            const sent = await sock.sendMessage(
              chatId,
              { text: replyText, mentions: mentionList },
              rawMessage?.key ? { quoted: rawMessage } : undefined
            );
            trackSentMessageId(sent?.key?.id);
          } else {
            await sendReply(replyText);
          }
        }
      }

      return {
        handled: true,
        reply: replyText || mediaCaption || null,
        command,
        plugin: plugin.name,
        media: mediaPreview,
        contacts: contactsPreview,
        buttons,
        ...(mentionList ? { mentions: mentionList } : {}),
        meta: {
          role: role.key,
          permission: requiredPerm,
          data: result && typeof result === 'object' ? result.data || null : null,
        },
      };
    }

    return {
      handled: true,
      reply: replyText,
      command,
      plugin: plugin.name,
      media: mediaPreview,
      contacts: contactsPreview,
      buttons,
      meta: {
        role: role.key,
        permission: requiredPerm,
        data: result && typeof result === 'object' ? result.data || null : null,
      },
    };
  } catch (err) {
    const errReply = formatUserError(err, command);
    await sendReply(errReply);
    return {
      handled: true,
      reply: errReply,
      command,
      plugin: plugin.name,
      meta: { error: true, message: err?.message || String(err) },
    };
  }
}

module.exports = {
  handleMessage,
  matchPrefix,
  matchFaqAutoReply,
  trackSentMessageId,
  isBotSentMessage,
};
