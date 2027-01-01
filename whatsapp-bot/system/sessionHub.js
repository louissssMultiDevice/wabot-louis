'use strict';

/**
 * sessionHub.js — Interactive Web Session Engine (WhatsApp <-> Live Browser Sync)
 * Modes:
 *  - splitbill: real-time checklist patungan (items, paid toggle, per-person split)
 *  - bracket: live tournament bracket (add players, advance winners, champion)
 *  - collab: shared checklist & moodboard notes for groups
 */

const crypto = require('crypto');
const EventEmitter = require('events');
const db = require('../database/db');
const gameEngine = require('./gameSessionEngine');
const tarotDeck = require('../lib/tarotDeck');

const sessionEvents = new EventEmitter();
sessionEvents.setMaxListeners(100);

const VALID_TYPES = new Set(['splitbill', 'bracket', 'collab', 'game', 'sidang', 'listening', 'tarot']);

function makeSessionId() {
  return `NRA-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function makeItemId(prefix = 'IT') {
  return `${prefix}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function readAll() {
  const rows = db.read('web_sessions');
  return Array.isArray(rows) ? rows : [];
}

function writeAll(rows) {
  db.write('web_sessions', rows);
}

function buildDefaultState(type, opts = {}) {
  if (type === 'splitbill') {
    return {
      participants: ['Kamu'],
      taxPercent: 0,
      items: [],
      paidByParticipant: {},
    };
  }
  if (type === 'bracket') {
    return {
      players: ['Tim A', 'Tim B', 'Tim C', 'Tim D'],
      matches: buildBracketMatches(['Tim A', 'Tim B', 'Tim C', 'Tim D']),
      champion: null,
    };
  }
  if (type === 'game') {
    return gameEngine.buildDefaultGameState(opts.gameType || 'catur', opts);
  }
  if (type === 'sidang') {
    return {
      caseNo: opts.caseNo || `NR-${Math.floor(1000 + Math.random() * 9000)}/PN-GRUP`,
      defendantName: String(opts.defendantName || 'Terdakwa').slice(0, 50),
      defendantJid: String(opts.defendantJid || ''),
      defendantAvatar: String(opts.defendantAvatar || ''),
      charge: String(opts.charge || 'Melakukan tindakan mencurigakan di grup').slice(0, 240),
      prosecutor: String(opts.prosecutor || opts.hostName || 'Jaksa Grup').slice(0, 50),
      lawyer: String(opts.lawyer || 'Pembela Netizen').slice(0, 50),
      votes: {},
      arguments: [],
      verdict: null,
      verdictText: '',
      closedAt: null,
    };
  }
  if (type === 'listening') {
    const seedQueue = Array.isArray(opts.initialQueue) ? opts.initialQueue.slice(0, 25) : [];
    const first = opts.initialTrack || (seedQueue.length > 0 ? seedQueue.shift() : null);
    return {
      currentTrack: first,
      queue: seedQueue,
      isPlaying: Boolean(first),
      startedAt: first ? Date.now() : 0,
      pausedAtSec: 0,
      reactions: [],
      listeners: {},
      history: [],
    };
  }
  if (type === 'tarot') {
    return {
      topic: tarotDeck.normalizeTopic(opts.topic || 'umum'),
      question: String(opts.question || '').trim().slice(0, 180),
      seekerName: String(opts.seekerName || opts.hostName || 'Sahabat Neara').slice(0, 50),
      shuffledIds: tarotDeck.createShuffledDeckIds(),
      picked: [],
      reading: null,
    };
  }
  return {
    items: [],
  };
}

function buildBracketMatches(rawPlayers) {
  const players = (Array.isArray(rawPlayers) ? rawPlayers : [])
    .map((p) => String(p || '').trim())
    .filter(Boolean);
  // Pad to next power of 2 (min 4, max 8)
  const targetSize = players.length <= 4 ? 4 : 8;
  const padded = players.slice(0, targetSize);
  while (padded.length < targetSize) padded.push('BYE');

  const matches = [];
  const totalRounds = Math.log2(targetSize);
  let countInRound = targetSize / 2;

  for (let r = 1; r <= totalRounds; r++) {
    for (let i = 0; i < countInRound; i++) {
      const id = `R${r}-M${i + 1}`;
      const slotA = r === 1 ? padded[i * 2] : null;
      const slotB = r === 1 ? padded[i * 2 + 1] : null;
      let winner = null;
      if (r === 1) {
        if (slotA !== 'BYE' && slotB === 'BYE') winner = slotA;
        else if (slotA === 'BYE' && slotB !== 'BYE') winner = slotB;
      }
      matches.push({ id, round: r, index: i, a: slotA, b: slotB, winner });
    }
    countInRound /= 2;
  }

  // Propagate automatic BYE winners into round 2
  for (const m of matches.filter((x) => x.round === 1 && x.winner)) {
    propagateWinner(matches, m);
  }
  return matches;
}

function propagateWinner(matches, match) {
  const nextRound = match.round + 1;
  const nextIndex = Math.floor(match.index / 2);
  const nextMatch = matches.find((m) => m.round === nextRound && m.index === nextIndex);
  if (!nextMatch) return;
  if (match.index % 2 === 0) nextMatch.a = match.winner;
  else nextMatch.b = match.winner;
}

function createSession({
  type = 'collab',
  gameType = '',
  gameOptions = {},
  initialStateOptions = {},
  title = 'Sesi Live Neara',
  chatId = '',
  createdBy = 'Pengguna',
  creatorNumber = '',
}) {
  const safeType = VALID_TYPES.has(String(type).toLowerCase()) ? String(type).toLowerCase() : 'collab';
  const normalizedGame = safeType === 'game' ? (gameEngine.normalizeGameType(gameType) || 'catur') : '';
  const now = new Date().toISOString();
  const state = buildDefaultState(safeType, {
    ...gameOptions,
    ...initialStateOptions,
    gameType: normalizedGame,
    hostId: creatorNumber || createdBy || 'HOST',
    hostName: createdBy || 'Pemain 1',
  });

  const session = {
    id: makeSessionId(),
    type: safeType,
    ...(safeType === 'game' ? { gameType: normalizedGame } : {}),
    title: String(title || 'Sesi Live Neara').trim().slice(0, 80),
    chatId: String(chatId || ''),
    createdBy: String(createdBy || 'Pengguna').slice(0, 60),
    creatorNumber: String(creatorNumber || ''),
    status: 'open',
    state,
    lastUpdatedBy: String(createdBy || 'Pengguna').slice(0, 60),
    createdAt: now,
    updatedAt: now,
    syncedToWaAt: null,
  };

  const rows = readAll();
  rows.unshift(session);
  writeAll(rows.slice(0, 120));
  sessionEvents.emit(`update:${session.id}`, session);
  return session;
}

function listSessions({ status = null, limit = 40 } = {}) {
  return readAll()
    .filter((s) => s && (!status || s.status === status))
    .slice(0, limit);
}

function getSession(id) {
  const clean = String(id || '').trim().toUpperCase();
  return readAll().find((s) => s && String(s.id || '').toUpperCase() === clean) || null;
}

function getPublicSession(session, viewerId = '') {
  if (!session) return null;
  if (session.type !== 'game') return session;
  return {
    ...session,
    state: gameEngine.sanitizeGameStateForViewer(session.state, viewerId),
  };
}

function replaceSessionState(id, nextState, actor = 'WhatsApp') {
  const rows = readAll();
  const cleanId = String(id || '').trim().toUpperCase();
  const idx = rows.findIndex((s) => s && String(s.id || '').toUpperCase() === cleanId);
  if (idx === -1) return null;
  rows[idx].state = nextState;
  rows[idx].lastUpdatedBy = String(actor || 'WhatsApp').slice(0, 40);
  rows[idx].updatedAt = new Date().toISOString();
  writeAll(rows);
  sessionEvents.emit(`update:${rows[idx].id}`, rows[idx]);
  return rows[idx];
}

function applyAction(id, action, payload = {}, actor = 'Tamu', actorId = '') {
  const rows = readAll();
  const cleanId = String(id || '').trim().toUpperCase();
  const idx = rows.findIndex((s) => s && String(s.id || '').toUpperCase() === cleanId);
  if (idx === -1) throw new Error('Sesi tidak ditemukan.');
  const session = rows[idx];
  if (session.status !== 'open' && action !== 'reopen') {
    throw new Error('Sesi ini sudah ditutup.');
  }

  const safeActor = String(actor || 'Tamu').trim().slice(0, 40) || 'Tamu';
  const state = session.state || buildDefaultState(session.type, { gameType: session.gameType });

  if (session.type === 'game') {
    gameEngine.applyGameAction(state, action, payload, safeActor, actorId || payload.viewerId || safeActor);
  } else if (session.type === 'splitbill') {
    if (action === 'add_participant') {
      const name = String(payload.name || '').trim().slice(0, 32);
      if (!name) throw new Error('Nama peserta wajib diisi.');
      if (!state.participants.some((p) => p.toLowerCase() === name.toLowerCase())) {
        state.participants.push(name);
      }
    } else if (action === 'remove_participant') {
      const name = String(payload.name || '').trim();
      state.participants = state.participants.filter((p) => p !== name);
      if (state.paidByParticipant) delete state.paidByParticipant[name];
    } else if (action === 'toggle_paid') {
      const name = String(payload.name || '').trim();
      if (!state.paidByParticipant) state.paidByParticipant = {};
      state.paidByParticipant[name] = !state.paidByParticipant[name];
    } else if (action === 'set_tax') {
      state.taxPercent = Math.max(0, Math.min(30, Number(payload.taxPercent) || 0));
    } else if (action === 'add_item') {
      const name = String(payload.name || '').trim().slice(0, 60);
      const price = Math.max(0, Math.round(Number(payload.price) || 0));
      const qty = Math.max(1, Math.round(Number(payload.qty) || 1));
      if (!name || price <= 0) throw new Error('Nama item dan harga valid wajib diisi.');
      const assigned = Array.isArray(payload.assignedTo) && payload.assignedTo.length > 0
        ? payload.assignedTo.filter((p) => state.participants.includes(p))
        : [...state.participants];
      state.items.push({ id: makeItemId('SB'), name, price, qty, assignedTo: assigned });
    } else if (action === 'remove_item') {
      state.items = state.items.filter((it) => it.id !== payload.itemId);
    } else {
      throw new Error(`Aksi "${action}" tidak valid untuk sesi splitbill.`);
    }
  } else if (session.type === 'bracket') {
    if (action === 'set_players') {
      const list = Array.isArray(payload.players)
        ? payload.players.map((p) => String(p || '').trim().slice(0, 32)).filter(Boolean)
        : String(payload.playersText || '')
            .split(/[,\n]/)
            .map((p) => p.trim().slice(0, 32))
            .filter(Boolean);
      if (list.length < 2) throw new Error('Minimal 2 peserta untuk membuat bracket.');
      state.players = list.slice(0, 8);
      state.matches = buildBracketMatches(state.players);
      state.champion = null;
    } else if (action === 'pick_winner') {
      const match = state.matches.find((m) => m.id === payload.matchId);
      if (!match) throw new Error('Match tidak ditemukan.');
      const winner = String(payload.winner || '').trim();
      if (!winner || (winner !== match.a && winner !== match.b)) {
        throw new Error('Pemenang harus salah satu dari peserta match.');
      }
      match.winner = winner;
      // Clear downstream matches if changed
      const maxRound = Math.max(...state.matches.map((m) => m.round));
      if (match.round === maxRound) {
        state.champion = winner;
      } else {
        propagateWinner(state.matches, match);
      }
    } else if (action === 'reset_bracket') {
      state.matches = buildBracketMatches(state.players);
      state.champion = null;
    } else {
      throw new Error(`Aksi "${action}" tidak valid untuk sesi bracket.`);
    }
  } else if (session.type === 'sidang') {
    const voterKey = String(actorId || payload.viewerId || safeActor).trim().slice(0, 64) || safeActor;
    if (!state.votes || typeof state.votes !== 'object') state.votes = {};
    if (!Array.isArray(state.arguments)) state.arguments = [];

    if (action === 'vote') {
      const choice = String(payload.choice || '').toLowerCase();
      if (choice !== 'guilty' && choice !== 'innocent') {
        throw new Error('Pilihan vonis harus "guilty" (bersalah) atau "innocent" (bebas).');
      }
      state.votes[voterKey] = {
        name: safeActor,
        choice,
        ts: Date.now(),
      };
    } else if (action === 'add_argument') {
      const side = String(payload.side || 'prosecution').toLowerCase() === 'defense' ? 'defense' : 'prosecution';
      const argText = String(payload.text || '').trim().slice(0, 220);
      if (!argText) throw new Error('Isi argumen tidak boleh kosong.');
      state.arguments.unshift({
        id: makeItemId('ARG'),
        side,
        author: safeActor,
        text: argText,
        ts: Date.now(),
      });
      state.arguments = state.arguments.slice(0, 30);
    } else if (action === 'claim_role') {
      const role = String(payload.role || '').toLowerCase();
      if (role === 'prosecutor') state.prosecutor = safeActor;
      else if (role === 'lawyer') state.lawyer = safeActor;
      else throw new Error('Peran tidak valid.');
    } else if (action === 'close_verdict') {
      const votesArr = Object.values(state.votes || {});
      const guilty = votesArr.filter((v) => v && v.choice === 'guilty').length;
      const innocent = votesArr.filter((v) => v && v.choice === 'innocent').length;
      const verdict = payload.verdict === 'guilty' || payload.verdict === 'innocent'
        ? payload.verdict
        : (guilty >= innocent ? 'guilty' : 'innocent');
      state.verdict = verdict;
      state.verdictText = String(payload.verdictText || state.verdictText || '').slice(0, 900);
      state.closedAt = new Date().toISOString();
      session.status = 'closed';
    } else if (action === 'reopen') {
      state.verdict = null;
      state.closedAt = null;
    } else {
      throw new Error(`Aksi "${action}" tidak valid untuk sesi sidang.`);
    }
  } else if (session.type === 'listening') {
    if (!Array.isArray(state.queue)) state.queue = [];
    if (!Array.isArray(state.reactions)) state.reactions = [];
    if (!Array.isArray(state.history)) state.history = [];
    if (!state.listeners || typeof state.listeners !== 'object') state.listeners = {};

    const listenerKey = String(actorId || payload.viewerId || safeActor).slice(0, 64);
    state.listeners[listenerKey] = { name: safeActor, lastSeen: Date.now() };
    // Prune stale listeners older than 5 minutes
    const cutoff = Date.now() - 5 * 60 * 1000;
    for (const [k, v] of Object.entries(state.listeners)) {
      if (!v || Number(v.lastSeen || 0) < cutoff) delete state.listeners[k];
    }

    const sanitizeTrack = (t) => {
      if (!t || typeof t !== 'object') return null;
      const source = t.source === 'itunes' ? 'itunes' : 'soundcloud';
      const title = String(t.title || '').trim().slice(0, 90);
      if (!title) return null;
      const permalinkUrl = source === 'soundcloud' && /^https:\/\/soundcloud\.com\//i.test(String(t.permalinkUrl || ''))
        ? String(t.permalinkUrl).trim().slice(0, 300)
        : '';
      const previewUrl = source === 'itunes' && /^https:\/\/[a-z0-9.-]*apple\.com\//i.test(String(t.previewUrl || ''))
        ? String(t.previewUrl).trim().slice(0, 400)
        : '';
      if (!permalinkUrl && !previewUrl) return null;
      return {
        id: makeItemId('TRK'),
        source,
        title,
        artist: String(t.artist || 'Artist').trim().slice(0, 60),
        durationMs: Math.max(0, Number(t.durationMs || 0)),
        duration: String(t.duration || '-').slice(0, 24),
        permalinkUrl: permalinkUrl || null,
        previewUrl: previewUrl || null,
        artworkUrl: /^https:\/\//i.test(String(t.artworkUrl || '')) ? String(t.artworkUrl).slice(0, 400) : null,
        requestedBy: safeActor,
        addedAt: Date.now(),
      };
    };

    if (action === 'add_track') {
      const clean = sanitizeTrack(payload.track);
      if (!clean) throw new Error('Data lagu tidak valid atau sumber tidak didukung.');
      if (!state.currentTrack) {
        state.currentTrack = clean;
        state.isPlaying = true;
        state.startedAt = Date.now();
        state.pausedAtSec = 0;
      } else {
        if (state.queue.length >= 30) throw new Error('Antrean penuh (maks 30 lagu).');
        state.queue.push(clean);
      }
    } else if (action === 'play_now') {
      const clean = sanitizeTrack(payload.track);
      if (!clean) throw new Error('Data lagu tidak valid.');
      if (state.currentTrack) {
        state.history.unshift(state.currentTrack);
        state.history = state.history.slice(0, 15);
      }
      state.currentTrack = clean;
      state.isPlaying = true;
      state.startedAt = Date.now();
      state.pausedAtSec = 0;
    } else if (action === 'remove_track') {
      const trackId = String(payload.trackId || '');
      state.queue = state.queue.filter((x) => x.id !== trackId);
    } else if (action === 'play') {
      if (state.currentTrack && !state.isPlaying) {
        const resumeSec = Math.max(0, Number(state.pausedAtSec || 0));
        state.isPlaying = true;
        state.startedAt = Date.now() - Math.round(resumeSec * 1000);
      }
    } else if (action === 'pause') {
      if (state.currentTrack && state.isPlaying) {
        const elapsedSec = Math.max(0, (Date.now() - Number(state.startedAt || Date.now())) / 1000);
        state.pausedAtSec = Number(elapsedSec.toFixed(2));
        state.isPlaying = false;
      }
    } else if (action === 'seek') {
      const targetSec = Math.max(0, Math.min(600, Number(payload.positionSec || 0)));
      state.pausedAtSec = Number(targetSec.toFixed(2));
      if (state.isPlaying) {
        state.startedAt = Date.now() - Math.round(targetSec * 1000);
      }
    } else if (action === 'skip') {
      if (state.currentTrack) {
        state.history.unshift(state.currentTrack);
        state.history = state.history.slice(0, 15);
      }
      const next = state.queue.shift() || null;
      state.currentTrack = next;
      state.isPlaying = Boolean(next);
      state.startedAt = next ? Date.now() : 0;
      state.pausedAtSec = 0;
    } else if (action === 'react') {
      const allowedEmoji = new Set(['🔥', '❤️', '😭', '🎤', '🕺', '👏', '✨', '🫠']);
      const emoji = allowedEmoji.has(String(payload.emoji || '')) ? String(payload.emoji) : '🔥';
      state.reactions.push({
        id: makeItemId('RX'),
        emoji,
        author: safeActor,
        ts: Date.now(),
      });
      state.reactions = state.reactions.slice(-20);
    } else if (action === 'ping') {
      // heartbeat to keep listener presence fresh
    } else {
      throw new Error(`Aksi "${action}" tidak valid untuk sesi denger bareng.`);
    }
  } else if (session.type === 'tarot') {
    if (!Array.isArray(state.shuffledIds) || state.shuffledIds.length !== 22) {
      state.shuffledIds = tarotDeck.createShuffledDeckIds();
    }
    if (!Array.isArray(state.picked)) state.picked = [];

    if (action === 'set_topic') {
      state.topic = tarotDeck.normalizeTopic(payload.topic || state.topic);
      if (typeof payload.question === 'string') {
        state.question = payload.question.trim().slice(0, 180);
      }
      if (payload.resetCards) {
        state.shuffledIds = tarotDeck.createShuffledDeckIds();
        state.picked = [];
        state.reading = null;
      }
    } else if (action === 'pick_card') {
      if (state.picked.length >= 3) {
        throw new Error('Sudah 3 kartu ditarik. Klik Acak Ulang untuk sesi baru.');
      }
      const deckIndex = Number(payload.deckIndex);
      if (!Number.isInteger(deckIndex) || deckIndex < 0 || deckIndex >= state.shuffledIds.length) {
        throw new Error('Posisi kartu tidak valid.');
      }
      const cardId = state.shuffledIds[deckIndex];
      if (state.picked.some((p) => Number(p.id) === cardId)) {
        throw new Error('Kartu ini sudah ditarik.');
      }
      const position = tarotDeck.SPREAD_POSITIONS[state.picked.length] || 'Masa Depan';
      const reversed = Math.random() < 0.32;
      const enriched = tarotDeck.enrichPickedCard({
        id: cardId,
        position,
        reversed,
        pickedBy: safeActor,
      });
      state.picked.push({
        id: enriched.id,
        deckIndex,
        roman: enriched.roman,
        name: enriched.name,
        idName: enriched.idName,
        keyword: enriched.keyword,
        symbol: enriched.symbol,
        position,
        reversed,
        orientationLabel: enriched.orientationLabel,
        meaning: enriched.meaning,
        pickedBy: safeActor,
      });
    } else if (action === 'save_reading') {
      if (payload.reading && typeof payload.reading === 'object') {
        state.reading = payload.reading;
      }
    } else if (action === 'reset_spread') {
      state.shuffledIds = tarotDeck.createShuffledDeckIds();
      state.picked = [];
      state.reading = null;
    } else {
      throw new Error(`Aksi "${action}" tidak valid untuk sesi tarot.`);
    }
  } else {
    // collab board
    if (action === 'add_note') {
      const text = String(payload.text || '').trim().slice(0, 220);
      if (!text) throw new Error('Catatan tidak boleh kosong.');
      state.items.unshift({
        id: makeItemId('NB'),
        text,
        done: false,
        author: safeActor,
        createdAt: new Date().toISOString(),
      });
    } else if (action === 'toggle_note') {
      const it = state.items.find((x) => x.id === payload.itemId);
      if (it) it.done = !it.done;
    } else if (action === 'remove_note') {
      state.items = state.items.filter((x) => x.id !== payload.itemId);
    } else {
      throw new Error(`Aksi "${action}" tidak valid untuk sesi collab.`);
    }
  }

  if (action === 'reopen') {
    session.status = 'open';
  }

  session.state = state;
  session.lastUpdatedBy = safeActor;
  session.updatedAt = new Date().toISOString();
  rows[idx] = session;
  writeAll(rows);
  sessionEvents.emit(`update:${session.id}`, session);
  return session;
}

function closeSession(id) {
  const rows = readAll();
  const cleanId = String(id || '').trim().toUpperCase();
  const idx = rows.findIndex((s) => s && String(s.id || '').toUpperCase() === cleanId);
  if (idx === -1) throw new Error('Sesi tidak ditemukan.');
  rows[idx].status = 'closed';
  rows[idx].updatedAt = new Date().toISOString();
  writeAll(rows);
  sessionEvents.emit(`update:${rows[idx].id}`, rows[idx]);
  return rows[idx];
}

function markSyncedToWa(id) {
  const rows = readAll();
  const cleanId = String(id || '').trim().toUpperCase();
  const idx = rows.findIndex((s) => s && String(s.id || '').toUpperCase() === cleanId);
  if (idx === -1) return null;
  rows[idx].syncedToWaAt = new Date().toISOString();
  rows[idx].updatedAt = new Date().toISOString();
  writeAll(rows);
  sessionEvents.emit(`update:${rows[idx].id}`, rows[idx]);
  return rows[idx];
}

function formatSessionSummaryText(session) {
  if (!session) return '';
  const fmtRp = (n) => `Rp${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
  if (session.type === 'splitbill') {
    const { participants = [], items = [], taxPercent = 0, paidByParticipant = {} } = session.state || {};
    const subtotal = items.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.qty || 1), 0);
    const grandTotal = subtotal + subtotal * (Number(taxPercent) / 100);
    const perPerson = {};
    participants.forEach((p) => { perPerson[p] = 0; });
    for (const it of items) {
      const cost = Number(it.price || 0) * Number(it.qty || 1) * (1 + Number(taxPercent) / 100);
      const targets = Array.isArray(it.assignedTo) && it.assignedTo.length > 0 ? it.assignedTo : participants;
      if (targets.length === 0) continue;
      const share = cost / targets.length;
      targets.forEach((p) => { perPerson[p] = (perPerson[p] || 0) + share; });
    }
    const lines = [
      `◈ *REKAP SPLIT BILL · ${session.title}*`,
      `ID Sesi: \`${session.id}\` · Total: *${fmtRp(grandTotal)}*`,
      '',
      ...participants.map((p) => `${paidByParticipant[p] ? '✅' : '⏳'} *${p}* — ${fmtRp(perPerson[p] || 0)}`),
    ];
    return lines.join('\n');
  }
  if (session.type === 'bracket') {
    const { matches = [], champion } = session.state || {};
    const lines = [
      `◈ *UPDATE BRACKET · ${session.title}*`,
      `ID Sesi: \`${session.id}\``,
      champion ? `🏆 Juara: *${champion}*` : `Status: Sedang berlangsung (${matches.filter((m) => m.winner).length}/${matches.length} match selesai)`,
    ];
    return lines.join('\n');
  }
  if (session.type === 'game') {
    const st = session.state || {};
    const label = gameEngine.GAME_LABELS[session.gameType || st.gameType] || 'Game Multiplayer';
    if (st.gameType === 'catur') {
      const wName = st.seats?.w?.name || 'Putih';
      const bName = st.seats?.b?.name || 'Hitam';
      const statusLine = st.isGameOver
        ? `Hasil: *${st.result}* · ${st.resultReason || 'Selesai'} (${st.winner || '-'})`
        : `Giliran: *${st.turn === 'w' ? `${wName} (Putih)` : `${bName} (Hitam)`}* · Langkah ke-${Math.ceil((st.history?.length || 0) / 2) + 1}`;
      return [
        `◈ *CATUR LIVE · ${session.title}*`,
        `ID Sesi: \`${session.id}\` · ${st.timeControl?.label || '3+2 Blitz'}`,
        `Putih: *${wName}* vs Hitam: *${bName}*`,
        statusLine,
        st.lastEvent ? `Update: ${st.lastEvent}` : '',
      ].filter(Boolean).join('\n');
    }
    const playerNames = Array.isArray(st.players) ? st.players.map((p) => p.name).join(', ') : '-';
    return [
      `◈ *${label.toUpperCase()} LIVE · ${session.title}*`,
      `ID Sesi: \`${session.id}\``,
      `Pemain: ${playerNames}`,
      st.winner ? `Juara: *${st.winner}*` : `Status: ${st.lastEvent || st.status || 'aktif'}`,
    ].join('\n');
  }
  if (session.type === 'sidang') {
    const st = session.state || {};
    const votes = Object.values(st.votes || {});
    const guilty = votes.filter((v) => v?.choice === 'guilty').length;
    const innocent = votes.filter((v) => v?.choice === 'innocent').length;
    const verdictLine = st.verdict
      ? `🔨 Vonis Akhir: *${st.verdict === 'guilty' ? 'BERSALAH' : 'BEBAS'}*`
      : `⚖️ Status: Sidang terbuka — vote berlangsung`;
    return [
      `◈ *SIDANG GRUP · ${st.caseNo || session.id}*`,
      `Terdakwa: *${st.defendantName || '-'}*`,
      `Dakwaan: _${st.charge || '-'}_`,
      `Juri: Bersalah *${guilty}* vs Bebas *${innocent}*`,
      verdictLine,
    ].join('\n');
  }
  if (session.type === 'listening') {
    const st = session.state || {};
    const nowTitle = st.currentTrack ? `${st.currentTrack.title} — ${st.currentTrack.artist}` : 'Belum ada lagu';
    const listeners = Object.keys(st.listeners || {}).length;
    return [
      `◈ *DENGER BARENG · ${session.title}*`,
      `ID Room: \`${session.id}\` · Pendengar aktif: *${listeners}*`,
      `Now Playing: *${nowTitle}*`,
      `Antrean: *${(st.queue || []).length}* lagu`,
    ].join('\n');
  }
  if (session.type === 'tarot') {
    const st = session.state || {};
    const topicLabel = tarotDeck.TOPIC_LABELS[st.topic] || 'Perjalanan Hidup';
    const picked = Array.isArray(st.picked) ? st.picked : [];
    const cardLines = picked.map((c, i) => `${i + 1}. *${c.position}*: ${c.roman} ${c.name} (${c.reversed ? 'Terbalik' : 'Tegak'})`);
    return [
      `◈ *NEARA TAROT · ${topicLabel.toUpperCase()}*`,
      `ID Sesi: \`${session.id}\` · Penanya: *${st.seekerName || session.createdBy}*`,
      ...(st.question ? [`Pertanyaan: _"${st.question}"_`] : []),
      ...(cardLines.length > 0 ? ['', ...cardLines] : ['', '_Belum menarik kartu._']),
      ...(st.reading?.advice ? ['', `✨ *Saran*: ${st.reading.advice}`] : []),
    ].join('\n');
  }
  const { items = [] } = session.state || {};
  const doneCount = items.filter((i) => i.done).length;
  const preview = items.slice(0, 6).map((i) => `${i.done ? '☑️' : '▫️'} ${i.text}`);
  return [
    `◈ *PAPAN BARENG · ${session.title}*`,
    `ID Sesi: \`${session.id}\` · Progres: *${doneCount}/${items.length}*`,
    '',
    ...(preview.length > 0 ? preview : ['_Belum ada catatan._']),
  ].join('\n');
}

module.exports = {
  sessionEvents,
  createSession,
  listSessions,
  getSession,
  getPublicSession,
  replaceSessionState,
  applyAction,
  closeSession,
  markSyncedToWa,
  formatSessionSummaryText,
};

