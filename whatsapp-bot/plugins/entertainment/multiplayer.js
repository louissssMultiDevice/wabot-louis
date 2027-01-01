'use strict';

/**
 * plugins/entertainment/multiplayer.js — Canvas Multiplayer Games Plugin
 * Games: .ulartangga, .ludo, .monopoli, .uno, .poker (rendered with crisp PNG boards via gameCanvas.js)
 * Supports multiplayer lobbies (2-6 players) AND optional bot AI opponent (.game bot / solo start).
 */

const { section, formatRupiah } = require('../../lib/formatter');
const { pickRandom } = require('../../lib/helpers');
const {
  PLAYER_COLORS,
  renderSnakeLadderBoard,
  renderLudoBoard,
  renderMonopolyBoard,
  renderUnoTable,
  renderUnoHandCanvas,
  renderPokerTable,
  renderPokerHandCanvas,
} = require('./gameCanvas');
const sessionHub = require('../../system/sessionHub');
const gameEngine = require('../../system/gameSessionEngine');
const { renderChessCardPng } = require('../../lib/chessSvgRenderer');

function resolvePublicBaseUrl() {
  const raw = String(process.env.APP_URL || process.env.SHARED_APP_URL || '').trim().replace(/\/+$/, '');
  return raw || 'http://localhost:3000';
}

function makeWebSessionForRoom(room, actorName, actorNumber) {
  try {
    const label = gameEngine.GAME_LABELS[room.game] || room.game.toUpperCase();
    const sess = sessionHub.createSession({
      type: 'game',
      gameType: room.game,
      title: `${label} · ${actorName || 'Grup'}`,
      chatId: room.chatId,
      createdBy: actorName || 'Pemain 1',
      creatorNumber: actorNumber || '',
    });
    room.sessionId = sess.id;
    room.sessionUrl = `${resolvePublicBaseUrl()}/?session=${sess.id}`;
    syncRoomToWebSession(room, actorName || 'WhatsApp');
    return sess;
  } catch {
    return null;
  }
}

function serializeRoomForWeb(room) {
  if (!room) return null;
  if (room.game === 'catur' && room.chessState) {
    return room.chessState;
  }
  const copy = {
    gameType: room.game,
    status: room.status,
    hostId: room.hostId,
    turnIdx: room.turnIdx || 0,
    lastEvent: room.lastEvent || '',
    lastDie: room.lastDie || null,
    winner: room.winnerName || null,
    logs: Array.isArray(room.webLogs) ? room.webLogs.slice(0, 20) : [],
    players: (room.players || []).map((p) => ({
      ...p,
      hand: Array.isArray(p.hand) ? p.hand.map((c) => ({ ...c })) : undefined,
      tokens: Array.isArray(p.tokens) ? [...p.tokens] : undefined,
    })),
  };
  if (room.game === 'ulartangga') {
    copy.gridSize = room.gridSize || 6;
    copy.maxTile = room.maxTile || 36;
    copy.ladders = room.ladders || {};
    copy.snakes = room.snakes || {};
  } else if (room.game === 'monopoli') {
    copy.freePot = room.freePot || 0;
    copy.pendingBuy = room.pendingBuy || null;
    copy.tiles = (room.tiles || []).map((t) => ({ ...t }));
  } else if (room.game === 'uno') {
    copy.topCard = room.topCard || null;
    copy.currentColor = room.currentColor || 'R';
    copy.dir = room.dir || 1;
    copy.deck = Array.isArray(room.deck) ? room.deck : [];
    copy.discard = Array.isArray(room.discard) ? room.discard : [];
  } else if (room.game === 'poker') {
    copy.community = Array.isArray(room.community) ? room.community : [];
    copy.stage = room.stage || 'preflop';
    copy.pot = room.pot || 0;
    copy.currentBet = room.currentBet || 0;
    copy.actedThisRound = room.actedThisRound instanceof Set ? Array.from(room.actedThisRound) : [];
    copy.deck = Array.isArray(room.deck) ? room.deck : [];
  }
  return copy;
}

function syncRoomToWebSession(room, actorName = 'WhatsApp') {
  if (!room || !room.sessionId) return;
  try {
    const webState = serializeRoomForWeb(room);
    if (webState) {
      sessionHub.replaceSessionState(room.sessionId, webState, actorName);
    }
  } catch {
    // non-fatal sync
  }
}

// Active game rooms keyed by chatId
const rooms = new Map();

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function rollDie() {
  return Math.floor(Math.random() * 6) + 1;
}

function awardWinner(db, winner, reward) {
  if (!db || !winner || winner.isBot) return;
  try {
    const u = db.ensureUser(winner.id, winner.name);
    db.updateUser(winner.id, {
      balance: (u.balance || 0) + reward,
      gameWins: (u.gameWins || 0) + 1,
    });
  } catch {
    // non-fatal
  }
}

function normalizeUserId(id) {
  return String(id || '').split('@')[0].split(':')[0].trim();
}

function findHumanPlayer(room, senderNumber) {
  if (!room || !Array.isArray(room.players)) return null;
  const target = normalizeUserId(senderNumber);
  return room.players.find((p) => !p.isBot && normalizeUserId(p.id) === target) || null;
}

function touchRoom(room) {
  if (room) room.updatedAt = Date.now();
}

async function sendPrivateDm(sock, userId, payload, trackSentMessageId) {
  if (!sock || typeof sock.sendMessage !== 'function' || !userId || String(userId).startsWith('BOT-')) {
    return false;
  }
  try {
    const cleanId = normalizeUserId(userId);
    const jid = String(userId).includes('@') ? String(userId) : `${cleanId}@s.whatsapp.net`;
    const msg = typeof payload === 'string' ? { text: payload } : payload;
    const sent = await sock.sendMessage(jid, msg);
    if (typeof trackSentMessageId === 'function' && sent?.key?.id) {
      trackSentMessageId(sent.key.id);
    }
    return true;
  } catch {
    return false;
  }
}

async function sendPlayerHandDm(sock, room, player, prefix, extraCaption = '', trackSentMessageId) {
  if (!player || player.isBot || !room) return false;
  const game = room.game;
  if (game !== 'uno' && game !== 'poker') return false;

  const captionLines = [];
  if (extraCaption) captionLines.push(extraCaption);
  if (game === 'uno') {
    captionLines.push(
      `🎴 *Kartu UNO Kamu* (${player.hand.length} kartu)`,
      `Warna aktif: *${UNO_COLOR_ID[room.currentColor] || room.currentColor}* · Kartu meja: *${formatUnoCard(room.topCard)}*`,
      `Langsung ketik tanpa perintah: *1* (atau *2 merah* untuk Wild) · *ambil* · *kartu*`
    );
  } else {
    const toCall = Math.max(0, (room.currentBet || 0) - (player.bet || 0));
    captionLines.push(
      `🃏 *Kartu Poker Kamu* (${String(room.stage || 'preflop').toUpperCase()})`,
      `Chip: *${player.chips}* · Bet: *${player.bet || 0}* · Pot: *${room.pot || 0}*${toCall > 0 ? ` · Call: *${toCall}*` : ''}`,
      `Langsung ketik tanpa perintah: *check* · *call* · *raise 50* · *fold* · *allin* · *kartu*`
    );
  }
  const caption = captionLines.join('\n');

  try {
    const imgBuf =
      game === 'uno'
        ? await renderUnoHandCanvas(player, room)
        : await renderPokerHandCanvas(player, room);
    if (imgBuf && imgBuf.length > 0) {
      return await sendPrivateDm(
        sock,
        player.id,
        { image: imgBuf, mimetype: 'image/png', caption },
        trackSentMessageId
      );
    }
  } catch {
    // Fallback to plain text DM if image rendering fails
  }

  const fallbackText =
    game === 'uno'
      ? `${caption}\n\n${formatUnoHand(player.hand)}`
      : `${caption}\n\nKartu tangan: *${player.hand.map(fmtCard).join('  ')}*`;
  return await sendPrivateDm(sock, player.id, fallbackText, trackSentMessageId);
}

function normalizeUnoColorInput(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (['r', 'red', 'merah', 'm'].includes(s)) return 'R';
  if (['y', 'yellow', 'kuning', 'k'].includes(s)) return 'Y';
  if (['g', 'green', 'hijau', 'h'].includes(s)) return 'G';
  if (['b', 'blue', 'biru'].includes(s)) return 'B';
  return '';
}

function normalizeGameKey(cmd) {
  if (['catur', 'chess', 'ch', 'grandmaster', 'skak'].includes(cmd)) return 'catur';
  if (['ulartangga', 'snakes', 'ut', 'snakeladder'].includes(cmd)) return 'ulartangga';
  if (cmd === 'ludo') return 'ludo';
  if (['monopoli', 'monopoly'].includes(cmd)) return 'monopoli';
  if (cmd === 'uno') return 'uno';
  if (['poker', 'holdem', 'texas'].includes(cmd)) return 'poker';
  return null;
}

function makeLobby(game, chatId, hostId, hostName) {
  const now = Date.now();
  return {
    game,
    chatId,
    status: 'lobby',
    hostId,
    players: [
      {
        id: hostId,
        name: hostName || 'Pemain 1',
        color: PLAYER_COLORS[0],
        isBot: false,
      },
    ],
    turnIdx: 0,
    lastEvent: `Lobby ${game.toUpperCase()} dibuat oleh ${hostName}`,
    createdAt: now,
    updatedAt: now,
  };
}

function maxPlayersFor(game) {
  if (game === 'catur') return 2;
  if (game === 'uno' || game === 'poker') return 6;
  return 4;
}

/* ==================== 1. ULAR TANGGA (SINGKAT 6×6) ==================== */
const SNL_GRID = 6;
const SNL_MAX = SNL_GRID * SNL_GRID; // 36 kotak — cepat & seru
const SNL_LADDERS = { 3: 15, 8: 22, 14: 26, 20: 32 };
const SNL_SNAKES = { 18: 6, 24: 11, 30: 16, 34: 21 };

function initSnakeLadder(room) {
  room.status = 'playing';
  room.gridSize = SNL_GRID;
  room.maxTile = SNL_MAX;
  room.ladders = { ...SNL_LADDERS };
  room.snakes = { ...SNL_SNAKES };
  room.turnIdx = 0;
  room.players.forEach((p, idx) => {
    p.pos = 1;
    p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
  });
  room.lastEvent = `Mode singkat (${SNL_MAX} kotak)! Giliran ${room.players[0].name}`;
}

function stepSnakeLadder(room, player) {
  const maxTile = room.maxTile || SNL_MAX;
  const die = rollDie();
  const prev = player.pos;
  let next = prev + die;
  let note = `${player.name} lempar dadu *${die}* (${prev} → `;
  if (next > maxTile) {
    next = maxTile - (next - maxTile);
    note += `pantul ke ${next})`;
  } else {
    note += `${next})`;
  }
  if (room.ladders[next]) {
    const dest = room.ladders[next];
    note += ` · Naik tangga ke *${dest}*!`;
    next = dest;
  } else if (room.snakes[next]) {
    const dest = room.snakes[next];
    note += ` · Kena ular turun ke *${dest}*!`;
    next = dest;
  }
  player.pos = next;
  const won = next === maxTile;
  const extraTurn = !won && die === 6;
  if (extraTurn) note += ' · Dapat 6, lempar lagi!';
  room.lastEvent = note.replace(/\*/g, '');
  return { die, note, won, extraTurn };
}

/* ==================== 2. LUDO ==================== */
const LUDO_SAFE_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

function initLudo(room) {
  room.status = 'playing';
  room.turnIdx = 0;
  room.players.forEach((p, idx) => {
    p.seat = idx;
    p.tokens = [-1, -1]; // 2 bidak per pemain agar cepat & seru di WhatsApp
    p.color = ['#ef4444', '#22c55e', '#eab308', '#3b82f6'][idx % 4];
  });
  room.lastEvent = `Ludo dimulai! Giliran ${room.players[0].name}`;
}

function stepLudo(room, player, preferredToken = null) {
  const die = rollDie();
  const seat = player.seat;
  const eligible = [];
  player.tokens.forEach((steps, ti) => {
    if (steps === -1 && die === 6) eligible.push(ti);
    else if (steps >= 0 && steps < 56 && steps + die <= 56) eligible.push(ti);
  });

  if (eligible.length === 0) {
    const note = `${player.name} lempar *${die}* — belum ada bidak yang bisa jalan.`;
    room.lastEvent = note.replace(/\*/g, '');
    return { die, note, won: false, extraTurn: false };
  }

  let pickTi = eligible[0];
  if (preferredToken !== null && eligible.includes(preferredToken)) {
    pickTi = preferredToken;
  } else {
    // Smart pick: prefer moving out if die===6, otherwise furthest token
    pickTi = eligible.sort((a, b) => player.tokens[b] - player.tokens[a])[0];
  }

  const prev = player.tokens[pickTi];
  let note = `${player.name} lempar *${die}* · `;
  if (prev === -1) {
    player.tokens[pickTi] = 0;
    note += `Bidak #${pickTi + 1} keluar ke START!`;
  } else {
    const next = prev + die;
    player.tokens[pickTi] = next;
    if (next === 56) {
      note += `Bidak #${pickTi + 1} sampai FINISH!`;
    } else {
      note += `Bidak #${pickTi + 1} maju ke langkah ${next}.`;
    }

    // Check capture on outer track (0..50)
    if (next <= 50) {
      const globalPos = (seat * 13 + next) % 52;
      if (!LUDO_SAFE_INDICES.has(globalPos)) {
        room.players.forEach((opp, oIdx) => {
          if (oIdx === seat) return;
          opp.tokens.forEach((os, oti) => {
            if (os >= 0 && os <= 50) {
              const oppGlobal = (opp.seat * 13 + os) % 52;
              if (oppGlobal === globalPos) {
                opp.tokens[oti] = -1;
                note += ` MEMAKAN bidak #${oti + 1} ${opp.name}!`;
              }
            }
          });
        });
      }
    }
  }

  const won = player.tokens.every((t) => t === 56);
  const extraTurn = !won && die === 6;
  if (extraTurn) note += ' Dapat 6, jalan lagi!';
  room.lastEvent = note.replace(/\*/g, '');
  return { die, note, won, extraTurn };
}

/* ==================== 3. MONOPOLI ==================== */
const MONOPOLY_TILES = [
  { name: 'START', type: 'start', sub: '+Rp200' },
  { name: 'Sudirman', type: 'prop', price: 120, rent: 30, groupColor: '#8b5cf6' },
  { name: 'Dana Umum', type: 'chance', sub: 'Kartu' },
  { name: 'Thamrin', type: 'prop', price: 140, rent: 35, groupColor: '#8b5cf6' },
  { name: 'Pajak', type: 'tax', sub: '-Rp100' },
  { name: 'Penjara', type: 'jail', sub: 'Lewat' },
  { name: 'Dago', type: 'prop', price: 160, rent: 40, groupColor: '#3b82f6' },
  { name: 'Stasiun', type: 'prop', price: 180, rent: 45, groupColor: '#475569' },
  { name: 'Kesempatan', type: 'chance', sub: 'Kartu' },
  { name: 'Malioboro', type: 'prop', price: 200, rent: 50, groupColor: '#3b82f6' },
  { name: 'Parkir', type: 'parking', sub: 'Ambil Pot' },
  { name: 'Kuta', type: 'prop', price: 220, rent: 55, groupColor: '#10b981' },
  { name: 'Toba', type: 'prop', price: 240, rent: 60, groupColor: '#10b981' },
  { name: 'Pajak II', type: 'tax', sub: '-Rp120' },
  { name: 'Seminyak', type: 'prop', price: 260, rent: 65, groupColor: '#f59e0b' },
  { name: 'Masuk Bui', type: 'gotojail', sub: 'Ke Penjara' },
  { name: 'Bromo', type: 'prop', price: 280, rent: 70, groupColor: '#f59e0b' },
  { name: 'Kesempatan', type: 'chance', sub: 'Kartu' },
  { name: 'SCBD', type: 'prop', price: 320, rent: 85, groupColor: '#ef4444' },
  { name: 'Menteng', type: 'prop', price: 360, rent: 95, groupColor: '#ef4444' },
];

const CHANCE_CARDS = [
  { text: 'Bonus proyek! Terima Rp150.', delta: 150 },
  { text: 'Menang undian kecil! Terima Rp100.', delta: 100 },
  { text: 'Biaya servis kendaraan! Bayar Rp80 ke pot.', delta: -80, toPot: true },
  { text: 'Donasi komunitas! Bayar Rp60 ke pot.', delta: -60, toPot: true },
  { text: 'Cashback hosting! Terima Rp120.', delta: 120 },
];

function initMonopoly(room) {
  room.status = 'playing';
  room.turnIdx = 0;
  room.freePot = 0;
  room.pendingBuy = null;
  room.tiles = MONOPOLY_TILES.map((t) => ({ ...t, ownerId: null }));
  room.players.forEach((p, idx) => {
    p.pos = 0;
    p.money = 1000;
    p.bankrupt = false;
    p.jailTurns = 0;
    p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
  });
  room.lastEvent = `Monopoli dimulai! Modal Rp1000 per pemain.`;
}

function advanceTurnAlive(room) {
  const n = room.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (room.turnIdx + step) % n;
    if (!room.players[idx].bankrupt && !room.players[idx].folded) {
      room.turnIdx = idx;
      return;
    }
  }
}

function checkMonopolyWinner(room) {
  const alive = room.players.filter((p) => !p.bankrupt);
  if (alive.length === 1) return alive[0];
  return null;
}

function stepMonopolyRoll(room, player) {
  const die = rollDie() + rollDie();
  if (player.jailTurns > 0) {
    player.jailTurns -= 1;
    const note = `${player.name} di Penjara (sisa ${player.jailTurns} giliran).`;
    room.lastEvent = note;
    return { die, note, awaitingBuy: false, won: null };
  }
  const prev = player.pos;
  const next = (prev + die) % room.tiles.length;
  let note = `${player.name} lempar *${die}* → *${room.tiles[next].name}*. `;
  if (next < prev) {
    player.money += 200;
    note += 'Lewat START (+Rp200)! ';
  }
  player.pos = next;
  const tile = room.tiles[next];
  let awaitingBuy = false;

  if (tile.type === 'prop') {
    if (!tile.ownerId) {
      if (player.money >= tile.price) {
        if (player.isBot) {
          player.money -= tile.price;
          tile.ownerId = player.id;
          note += `Membeli ${tile.name} (Rp${tile.price}).`;
        } else {
          room.pendingBuy = { playerId: player.id, tileIdx: next };
          awaitingBuy = true;
          note += `Ketik *.monopoli beli* (Rp${tile.price}) atau *.monopoli skip*.`;
        }
      } else {
        note += `Uang kurang untuk beli ${tile.name} (Rp${tile.price}).`;
      }
    } else if (tile.ownerId !== player.id) {
      const owner = room.players.find((p) => p.id === tile.ownerId);
      if (owner && !owner.bankrupt) {
        const pay = Math.min(player.money, tile.rent);
        player.money -= tile.rent;
        owner.money += pay;
        note += `Bayar sewa Rp${tile.rent} ke ${owner.name}.`;
        if (player.money <= 0) {
          player.bankrupt = true;
          room.tiles.forEach((t) => {
            if (t.ownerId === player.id) t.ownerId = null;
          });
          note += ` *${player.name} BANGKRUT!*`;
        }
      }
    } else {
      note += 'Properti milik sendiri.';
    }
  } else if (tile.type === 'tax') {
    const tax = tile.name === 'Pajak II' ? 120 : 100;
    player.money -= tax;
    room.freePot += tax;
    note += `Bayar pajak Rp${tax} ke Pot Bebas.`;
    if (player.money <= 0) {
      player.bankrupt = true;
      note += ` *${player.name} BANGKRUT!*`;
    }
  } else if (tile.type === 'parking') {
    if (room.freePot > 0) {
      note += `Ambil Pot Bebas Rp${room.freePot}!`;
      player.money += room.freePot;
      room.freePot = 0;
    } else {
      note += 'Parkir santai (pot kosong).';
    }
  } else if (tile.type === 'gotojail') {
    player.pos = 5;
    player.jailTurns = 1;
    note += 'Masuk Penjara (lewat 1 giliran)!';
  } else if (tile.type === 'chance') {
    const card = pickRandom(CHANCE_CARDS);
    player.money += card.delta;
    if (card.toPot) room.freePot += Math.abs(card.delta);
    note += card.text;
    if (player.money <= 0) {
      player.bankrupt = true;
      note += ` *${player.name} BANGKRUT!*`;
    }
  }

  room.lastEvent = note.replace(/\*/g, '');
  const winner = checkMonopolyWinner(room);
  return { die, note, awaitingBuy, winner };
}

/* ==================== 4. UNO ==================== */
const UNO_COLORS = ['R', 'Y', 'G', 'B'];
const UNO_COLOR_ID = { R: 'Merah', Y: 'Kuning', G: 'Hijau', B: 'Biru', W: 'Wild' };

function buildUnoDeck() {
  const deck = [];
  for (const c of UNO_COLORS) {
    deck.push({ color: c, value: '0' });
    for (const v of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'S', 'R', 'D2']) {
      deck.push({ color: c, value: v }, { color: c, value: v });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ color: 'W', value: 'W' }, { color: 'W', value: 'D4' });
  }
  return shuffle(deck);
}

function drawUnoCard(room) {
  if (room.deck.length === 0) {
    const top = room.discard.pop();
    room.deck = shuffle(room.discard);
    room.discard = top ? [top] : [];
  }
  return room.deck.pop() || null;
}

function formatUnoCard(c) {
  if (!c) return '-';
  if (c.color === 'W') return c.value === 'D4' ? 'WILD+4' : 'WILD';
  const v = c.value === 'S' ? 'SKIP' : c.value === 'R' ? 'REV' : c.value === 'D2' ? '+2' : c.value;
  return `${c.color}${v}`;
}

function canPlayUnoCard(card, topCard, currentColor) {
  if (!card) return false;
  if (card.color === 'W') return true;
  if (card.color === currentColor) return true;
  if (topCard && card.value === topCard.value) return true;
  return false;
}

function formatUnoHand(hand) {
  return hand.map((c, i) => `${i + 1}. ${formatUnoCard(c)} (${UNO_COLOR_ID[c.color]})`).join('\n');
}

function initUno(room) {
  room.status = 'playing';
  room.deck = buildUnoDeck();
  room.discard = [];
  room.dir = 1;
  room.turnIdx = 0;
  room.players.forEach((p, idx) => {
    p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
    p.hand = [];
    for (let i = 0; i < 7; i++) {
      const card = drawUnoCard(room);
      if (card) p.hand.push(card);
    }
  });
  let starter = drawUnoCard(room);
  while (starter && starter.color === 'W') {
    room.deck.unshift(starter);
    starter = drawUnoCard(room);
  }
  room.topCard = starter || { color: 'R', value: '0' };
  room.discard.push(room.topCard);
  room.currentColor = room.topCard.color;
  room.lastEvent = `UNO dimulai! Kartu awal: ${formatUnoCard(room.topCard)} · Giliran ${room.players[0].name}`;
}

function advanceUnoTurn(room, steps = 1) {
  const n = room.players.length;
  room.turnIdx = ((room.turnIdx + room.dir * steps) % n + n) % n;
}

function playUnoCard(room, player, cardIdx, chosenColor) {
  const card = player.hand[cardIdx];
  if (!card) return { ok: false, error: 'Nomor kartu tidak ditemukan.' };
  if (!canPlayUnoCard(card, room.topCard, room.currentColor)) {
    return {
      ok: false,
      error: `Kartu *${formatUnoCard(card)}* tidak cocok dengan *${formatUnoCard(room.topCard)}* (warna aktif: *${UNO_COLOR_ID[room.currentColor]}*).`,
    };
  }
  player.hand.splice(cardIdx, 1);
  room.topCard = card;
  room.discard.push(card);

  let note = `${player.name} mainkan *${formatUnoCard(card)}*`;
  let skipSteps = 1;
  let penalizedTarget = null;

  if (card.color === 'W') {
    const valid = UNO_COLORS.includes(chosenColor) ? chosenColor : pickRandom(UNO_COLORS);
    room.currentColor = valid;
    note += ` → warna *${UNO_COLOR_ID[valid]}*`;
    if (card.value === 'D4') {
      const nextIdx = ((room.turnIdx + room.dir) % room.players.length + room.players.length) % room.players.length;
      const target = room.players[nextIdx];
      for (let i = 0; i < 4; i++) {
        const dc = drawUnoCard(room);
        if (dc) target.hand.push(dc);
      }
      penalizedTarget = { player: target, amount: 4 };
      note += ` · ${target.name} ambil +4 & dilewati!`;
      skipSteps = 2;
    }
  } else {
    room.currentColor = card.color;
    if (card.value === 'S') {
      note += ' · Pemain berikutnya dilewati!';
      skipSteps = 2;
    } else if (card.value === 'R') {
      room.dir *= -1;
      note += ' · Arah putaran berbalik!';
      if (room.players.length === 2) skipSteps = 2;
    } else if (card.value === 'D2') {
      const nextIdx = ((room.turnIdx + room.dir) % room.players.length + room.players.length) % room.players.length;
      const target = room.players[nextIdx];
      for (let i = 0; i < 2; i++) {
        const dc = drawUnoCard(room);
        if (dc) target.hand.push(dc);
      }
      penalizedTarget = { player: target, amount: 2 };
      note += ` · ${target.name} ambil +2 & dilewati!`;
      skipSteps = 2;
    }
  }

  if (player.hand.length === 1) {
    note += ' · *UNO!*';
  }
  const won = player.hand.length === 0;
  if (!won) advanceUnoTurn(room, skipSteps);
  room.lastEvent = note.replace(/\*/g, '');
  return { ok: true, note, won, penalizedTarget };
}

/* ==================== 5. POKER (Texas Hold'em) ==================== */
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_VAL = Object.fromEntries(RANKS.map((r, i) => [r, i + 2]));
const SUITS = ['S', 'H', 'D', 'C'];
const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };

function buildPokerDeck() {
  const deck = [];
  for (const s of SUITS) {
    for (const r of RANKS) deck.push({ rank: r, suit: s });
  }
  return shuffle(deck);
}

function fmtCard(c) {
  return `${c.rank}${SUIT_SYM[c.suit] || c.suit}`;
}

// Evaluate best 5-card hand from 5-7 cards
function evalFive(cards) {
  const vals = cards.map((c) => RANK_VAL[c.rank]).sort((a, b) => b - a);
  const suits = cards.map((c) => c.suit);
  const isFlush = suits.every((s) => s === suits[0]);

  const uniq = [...new Set(vals)];
  let isStraight = false;
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) {
      isStraight = true;
      straightHigh = uniq[0];
    } else if (uniq.join(',') === '14,5,4,3,2') {
      isStraight = true;
      straightHigh = 5;
    }
  }

  const counts = {};
  vals.forEach((v) => {
    counts[v] = (counts[v] || 0) + 1;
  });
  const groups = Object.entries(counts)
    .map(([v, cnt]) => ({ v: Number(v), cnt }))
    .sort((a, b) => b.cnt - a.cnt || b.v - a.v);

  if (isStraight && isFlush) {
    return { cat: straightHigh === 14 ? 9 : 8, tie: [straightHigh], name: straightHigh === 14 ? 'Royal Flush' : 'Straight Flush' };
  }
  if (groups[0].cnt === 4) return { cat: 7, tie: [groups[0].v, groups[1].v], name: 'Four of a Kind' };
  if (groups[0].cnt === 3 && groups[1].cnt === 2) return { cat: 6, tie: [groups[0].v, groups[1].v], name: 'Full House' };
  if (isFlush) return { cat: 5, tie: vals, name: 'Flush' };
  if (isStraight) return { cat: 4, tie: [straightHigh], name: 'Straight' };
  if (groups[0].cnt === 3) return { cat: 3, tie: [groups[0].v, ...groups.slice(1).map((g) => g.v)], name: 'Three of a Kind' };
  if (groups[0].cnt === 2 && groups[1].cnt === 2) return { cat: 2, tie: [groups[0].v, groups[1].v, groups[2].v], name: 'Two Pair' };
  if (groups[0].cnt === 2) return { cat: 1, tie: [groups[0].v, ...groups.slice(1).map((g) => g.v)], name: 'One Pair' };
  return { cat: 0, tie: vals, name: 'High Card' };
}

function compareEval(a, b) {
  if (a.cat !== b.cat) return a.cat - b.cat;
  for (let i = 0; i < Math.max(a.tie.length, b.tie.length); i++) {
    const d = (a.tie[i] || 0) - (b.tie[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function bestPokerHand(cards) {
  let best = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const ev = evalFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || compareEval(ev, best) > 0) best = ev;
          }
        }
      }
    }
  }
  return best || { cat: 0, tie: [], name: 'High Card' };
}

function initPoker(room) {
  room.status = 'playing';
  room.deck = buildPokerDeck();
  room.community = [];
  room.stage = 'preflop';
  room.pot = 0;
  room.currentBet = 20;
  room.dealerIdx = 0;
  room.turnIdx = 0;
  room.actedThisRound = new Set();
  room.players.forEach((p, idx) => {
    p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
    p.chips = p.chips > 0 ? p.chips : 1000;
    p.hand = [room.deck.pop(), room.deck.pop()];
    const ante = Math.min(20, p.chips);
    p.chips -= ante;
    p.bet = ante;
    p.totalBet = ante;
    p.folded = false;
    p.allIn = p.chips === 0;
    room.pot += ante;
  });
  room.lastEvent = `Preflop dimulai! Ante 20 chip · Giliran ${room.players[0].name}`;
}

function activePokerPlayers(room) {
  return room.players.filter((p) => !p.folded);
}

function resolvePokerShowdown(room) {
  while (room.community.length < 5 && room.deck.length > 0) {
    room.community.push(room.deck.pop());
  }
  const contenders = activePokerPlayers(room);
  const scored = contenders.map((p) => ({
    player: p,
    eval: bestPokerHand([...p.hand, ...room.community]),
  }));
  scored.sort((a, b) => compareEval(b.eval, a.eval));
  const winner = scored[0].player;
  winner.chips += room.pot;
  const winPot = room.pot;
  room.pot = 0;
  room.stage = 'showdown';
  room.status = 'finished';
  const lines = scored.map(
    (s) => `• ${s.player.name}: ${s.player.hand.map(fmtCard).join(' ')} — *${s.eval.name}*`
  );
  room.lastEvent = `${winner.name} MENANG ${winPot} chip (${scored[0].eval.name})!`;
  return { winner, winPot, winHand: scored[0].eval.name, summary: lines.join('\n') };
}

function advancePokerStage(room) {
  room.actedThisRound = new Set();
  room.currentBet = 0;
  room.players.forEach((p) => {
    p.bet = 0;
  });

  if (room.stage === 'preflop') {
    room.stage = 'flop';
    room.community.push(room.deck.pop(), room.deck.pop(), room.deck.pop());
  } else if (room.stage === 'flop') {
    room.stage = 'turn';
    room.community.push(room.deck.pop());
  } else if (room.stage === 'turn') {
    room.stage = 'river';
    room.community.push(room.deck.pop());
  } else {
    return resolvePokerShowdown(room);
  }
  room.turnIdx = 0;
  while (room.players[room.turnIdx]?.folded || room.players[room.turnIdx]?.allIn) {
    room.turnIdx = (room.turnIdx + 1) % room.players.length;
  }
  room.lastEvent = `Stage ${room.stage.toUpperCase()} · Giliran ${room.players[room.turnIdx].name}`;
  return null;
}

async function renderBoard(room) {
  if (room.game === 'catur' && room.chessState) {
    return await renderChessCardPng(room.chessState, {
      title: `Neara Chess · ${room.sessionId || 'LIVE'}`,
      sessionUrl: room.sessionUrl || '',
    });
  }
  if (room.game === 'ulartangga') return await renderSnakeLadderBoard(room);
  if (room.game === 'ludo') return await renderLudoBoard(room);
  if (room.game === 'monopoli') return await renderMonopolyBoard(room);
  if (room.game === 'uno') return await renderUnoTable(room);
  if (room.game === 'poker') return await renderPokerTable(room);
  return null;
}

async function runBotTurnsIfNeeded(room, db, dmEvents = []) {
  const logs = [];
  let safety = 0;
  let winner = null;

  while (room.status === 'playing' && safety < 6) {
    safety += 1;
    const cur = room.players[room.turnIdx];
    if (!cur || !cur.isBot) break;

    if (room.game === 'ulartangga') {
      const r = stepSnakeLadder(room, cur);
      logs.push(`🤖 ${r.note}`);
      if (r.won) {
        winner = cur;
        room.status = 'finished';
        break;
      }
      if (!r.extraTurn) room.turnIdx = (room.turnIdx + 1) % room.players.length;
    } else if (room.game === 'ludo') {
      const r = stepLudo(room, cur);
      logs.push(`🤖 ${r.note}`);
      if (r.won) {
        winner = cur;
        room.status = 'finished';
        break;
      }
      if (!r.extraTurn) room.turnIdx = (room.turnIdx + 1) % room.players.length;
    } else if (room.game === 'monopoli') {
      if (cur.bankrupt) {
        advanceTurnAlive(room);
        continue;
      }
      const r = stepMonopolyRoll(room, cur);
      logs.push(`🤖 ${r.note}`);
      if (r.winner) {
        winner = r.winner;
        room.status = 'finished';
        break;
      }
      advanceTurnAlive(room);
    } else if (room.game === 'uno') {
      const playableIdx = cur.hand.findIndex((c) => canPlayUnoCard(c, room.topCard, room.currentColor));
      if (playableIdx >= 0) {
        const res = playUnoCard(room, cur, playableIdx, pickRandom(UNO_COLORS));
        logs.push(`🤖 ${res.note}`);
        if (res.penalizedTarget?.player && !res.penalizedTarget.player.isBot) {
          dmEvents.push({
            player: res.penalizedTarget.player,
            note: `⚠️ Kamu kena kartu +${res.penalizedTarget.amount} dari ${cur.name}!`,
          });
        }
        if (res.won) {
          winner = cur;
          room.status = 'finished';
          break;
        }
      } else {
        const dc = drawUnoCard(room);
        if (dc) cur.hand.push(dc);
        logs.push(`🤖 ${cur.name} mengambil 1 kartu.`);
        room.lastEvent = `${cur.name} mengambil 1 kartu.`;
        advanceUnoTurn(room, 1);
      }
    } else if (room.game === 'poker') {
      if (cur.folded || cur.allIn) {
        advanceTurnAlive(room);
        continue;
      }
      const toCall = Math.max(0, room.currentBet - (cur.bet || 0));
      if (toCall === 0) {
        logs.push(`🤖 ${cur.name} *CHECK*.`);
        room.actedThisRound.add(cur.id);
      } else if (cur.chips >= toCall && Math.random() < 0.85) {
        cur.chips -= toCall;
        cur.bet = (cur.bet || 0) + toCall;
        room.pot += toCall;
        logs.push(`🤖 ${cur.name} *CALL* ${toCall}.`);
        room.actedThisRound.add(cur.id);
      } else {
        cur.folded = true;
        logs.push(`🤖 ${cur.name} *FOLD*.`);
        room.actedThisRound.add(cur.id);
      }
      const alive = activePokerPlayers(room);
      if (alive.length === 1) {
        winner = alive[0];
        winner.chips += room.pot;
        room.status = 'finished';
        logs.push(`🏆 ${winner.name} menang ${room.pot} chip (lawan fold)!`);
        room.pot = 0;
        break;
      }
      const ready = alive.filter((p) => !p.allIn);
      if (ready.every((p) => room.actedThisRound.has(p.id) && (p.bet || 0) === room.currentBet)) {
        const sd = advancePokerStage(room);
        if (sd) {
          winner = sd.winner;
          logs.push(`\n*SHOWDOWN!*\n${sd.summary}\n🏆 Pemenang: *${sd.winner.name}* (+${sd.winPot} chip)`);
          break;
        }
        logs.push(`🃏 Masuk ronde *${room.stage.toUpperCase()}*.`);
        for (const hp of activePokerPlayers(room)) {
          if (!hp.isBot) {
            dmEvents.push({ player: hp, note: `🃏 Kartu meja baru dibuka: *${room.stage.toUpperCase()}*` });
          }
        }
      } else {
        advanceTurnAlive(room);
      }
    }
  }

  if (winner) awardWinner(db, winner, 500);
  return { logs, winner };
}

function gameControlsHelp(game, prefix) {
  if (game === 'catur') return `Main halus via web session di atas, atau langsung ketik langkah (mis. *e4*, *e2e4*, *Nf3*) · *menyerah* · *batal*`;
  if (game === 'ulartangga') return `Langsung ketik tanpa perintah: *roll* · *batal*`;
  if (game === 'ludo') return `Langsung ketik tanpa perintah: *roll* · *roll 2* (bidak #2) · *batal*`;
  if (game === 'monopoli') return `Langsung ketik tanpa perintah: *roll* · *beli* / *skip* · *batal*`;
  if (game === 'uno') return `Langsung ketik tanpa perintah: *<no>* (mis. *1* / *2 merah*) · *ambil* · *kartu* · *batal*\n📩 Kartu pribadi dikirim sebagai gambar lewat DM.`;
  if (game === 'poker') return `Langsung ketik tanpa perintah: *check* · *call* · *raise <chip>* · *fold* · *allin* · *kartu* · *batal*\n📩 Kartu pribadi dikirim sebagai gambar lewat DM.`;
  return `Gunakan \`${prefix}${game}\``;
}

function hasActiveSession(chatId) {
  const room = rooms.get(chatId);
  return Boolean(room && (room.status === 'lobby' || room.status === 'playing'));
}

function getSessionUpdatedAt(chatId) {
  const room = rooms.get(chatId);
  return room ? room.updatedAt || room.createdAt || 1 : 0;
}

function parseNoPrefixMove(room, rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const parts = text.split(/\s+/);
  const first = parts[0].toLowerCase();
  const second = parts[1] || '';

  if (room.status === 'lobby') {
    if (['join', 'gabung'].includes(first) && parts.length === 1) return { action: 'join', args: ['join'] };
    if (['bot', 'ai'].includes(first) && parts.length === 1) return { action: 'bot', args: ['bot'] };
    if (['mulai', 'start'].includes(first) && parts.length === 1) return { action: 'mulai', args: ['mulai'] };
    if (['batal', 'stop', 'end'].includes(first) && parts.length === 1) return { action: 'batal', args: ['batal'] };
    return null;
  }

  // Playing state
  if (['kartu', 'hand', 'liat', 'lihat', 'cek'].includes(first) && parts.length === 1) {
    return { action: 'kartu', args: ['kartu'] };
  }
  if (['status', 'papan', 'board', 'meja'].includes(first) && parts.length === 1) {
    return { action: 'status', args: ['status'] };
  }
  if (['batal', 'stop', 'end'].includes(first) && parts.length === 1) {
    return { action: 'batal', args: ['batal'] };
  }

  if (room.game === 'uno') {
    if (/^\d+$/.test(first) && parts.length <= 2) {
      const col = normalizeUnoColorInput(second);
      return { action: 'main', args: col ? ['main', first, col] : ['main', first] };
    }
    if (['main', 'play', 'buang'].includes(first) && /^\d+$/.test(second)) {
      const col = normalizeUnoColorInput(parts[2] || '');
      return { action: 'main', args: col ? ['main', second, col] : ['main', second] };
    }
    if (['ambil', 'draw', 'tarik'].includes(first) && parts.length === 1) {
      return { action: 'ambil', args: ['ambil'] };
    }
    return null;
  }

  if (room.game === 'poker') {
    if (first === 'check' && parts.length === 1) return { action: 'check', args: ['check'] };
    if (first === 'call' && parts.length === 1) return { action: 'call', args: ['call'] };
    if (first === 'fold' && parts.length === 1) return { action: 'fold', args: ['fold'] };
    if (['allin', 'all-in'].includes(first) && parts.length === 1) return { action: 'allin', args: ['allin'] };
    if (first === 'all' && second.toLowerCase() === 'in' && parts.length === 2) return { action: 'allin', args: ['allin'] };
    if (['raise', 'bet', 'r'].includes(first) && /^\d+$/.test(second) && parts.length === 2) {
      return { action: 'raise', args: ['raise', second] };
    }
    return null;
  }

  if (room.game === 'catur') {
    if (['menyerah', 'resign', 'ff'].includes(first) && parts.length === 1) {
      return { action: 'resign', args: ['resign'] };
    }
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(first) && parts.length === 1) {
      return { action: 'move', args: ['move', first] };
    }
    if (/^([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?[+#]?|O-O(-O)?)$/i.test(first) && parts.length === 1) {
      return { action: 'move', args: ['move', first] };
    }
    return null;
  }

  if (['roll', 'kocok', 'dadu'].includes(first) && parts.length <= 2) {
    return { action: 'roll', args: second ? ['roll', second] : ['roll'] };
  }
  if (room.game === 'monopoli' && ['beli', 'buy', 'skip', 'lewat'].includes(first) && parts.length === 1) {
    return { action: first, args: [first] };
  }
  return null;
}

async function processRoomAction({ room, action, args, prefix, chatId, senderNumber, senderName, role, sock, db, trackSentMessageId }) {
  const game = room.game;
  const isOwner = Boolean(role?.isOwner);
  const me = findHumanPlayer(room, senderNumber);
  const isHost = normalizeUserId(room.hostId) === normalizeUserId(senderNumber);

  // Cancel / stop room (only host, registered player, or owner)
  if (['batal', 'stop', 'reset', 'keluar', 'end'].includes(action)) {
    if (!me && !isHost && !isOwner) {
      return { handled: true, text: 'Hanya pemain terdaftar atau host yang bisa menghentikan permainan ini.' };
    }
    rooms.delete(chatId);
    return { handled: true, text: `Permainan *${room.game.toUpperCase()}* dihentikan.` };
  }

  // Lobby actions
  if (room.status === 'lobby') {
    if (['join', 'gabung'].includes(action)) {
      if (me) {
        return { handled: true, text: `Kamu sudah bergabung di lobby *${game.toUpperCase()}*.` };
      }
      if (room.players.length >= maxPlayersFor(game)) {
        return { handled: true, text: `Lobby *${game.toUpperCase()}* sudah penuh (${maxPlayersFor(game)} pemain).` };
      }
      room.players.push({
        id: senderNumber,
        name: senderName || `Pemain ${room.players.length + 1}`,
        color: PLAYER_COLORS[room.players.length % PLAYER_COLORS.length],
        isBot: false,
      });
      touchRoom(room);
      return {
        handled: true,
        text: section(`Pemain Bergabung (${room.players.length}/${maxPlayersFor(game)})`, [
          room.players.map((p, i) => `  ${i + 1}. ${p.name}`).join('\n'),
          '',
          `Ketik *mulai* (atau \`${prefix}${game} mulai\`) jika semua sudah siap.`,
        ]),
      };
    }

    if (action === 'bot' || action === 'ai') {
      if (!me && !isHost && !isOwner) {
        return { handled: true, text: 'Gabung dulu ke lobby sebelum menambahkan bot.' };
      }
      if (room.players.length >= maxPlayersFor(game)) {
        return { handled: true, text: `Lobby sudah penuh (${maxPlayersFor(game)} pemain).` };
      }
      const botNum = room.players.filter((p) => p.isBot).length + 1;
      room.players.push({
        id: `BOT-${botNum}`,
        name: `Neara AI ${botNum}`,
        color: PLAYER_COLORS[room.players.length % PLAYER_COLORS.length],
        isBot: true,
      });
      touchRoom(room);
      return {
        handled: true,
        text: `Bot *Neara AI ${botNum}* bergabung! Total pemain: ${room.players.length}. Ketik *mulai* untuk bermain.`,
      };
    }

    if (['mulai', 'start'].includes(action)) {
      if (!me && !isHost && !isOwner) {
        return { handled: true, text: 'Hanya pemain di lobby yang bisa memulai permainan.' };
      }
      if (room.players.length < 2) {
        room.players.push({
          id: 'BOT-1',
          name: 'Neara AI',
          color: PLAYER_COLORS[1],
          isBot: true,
        });
      }
      if (game === 'catur') {
        room.status = 'playing';
        room.chessState = gameEngine.buildDefaultGameState('catur', {
          hostId: room.players[0].id,
          hostName: room.players[0].name,
          mode: room.players[1].isBot ? 'ai' : 'online',
        });
        if (!room.players[1].isBot) {
          room.chessState.seats.b = { id: room.players[1].id, name: room.players[1].name, isBot: false };
          room.chessState.status = 'playing';
          room.chessState.lastTickAt = room.chessState.timeControl?.initialMs > 0 ? Date.now() : null;
        }
        room.turnIdx = 0;
        room.lastEvent = room.chessState.lastEvent;
      } else if (game === 'ulartangga') initSnakeLadder(room);
      else if (game === 'ludo') initLudo(room);
      else if (game === 'monopoli') initMonopoly(room);
      else if (game === 'uno') initUno(room);
      else if (game === 'poker') initPoker(room);
      touchRoom(room);
      syncRoomToWebSession(room, senderName);

      const notes = [];
      if (game === 'uno' || game === 'poker') {
        let sentAny = false;
        for (const p of room.players) {
          if (p.isBot) continue;
          const sent = await sendPlayerHandDm(
            sock,
            room,
            p,
            prefix,
            `🎮 Permainan *${game.toUpperCase()}* dimulai!`,
            trackSentMessageId
          );
          if (sent) sentAny = true;
          else if (!sock) {
            notes.push(`Kartu ${p.name}: ${game === 'uno' ? '\n' + formatUnoHand(p.hand) : p.hand.map(fmtCard).join('  ')}`);
          } else {
            notes.push(`⚠️ DM ke *${p.name}* gagal — ketik *kartu* setelah mengirim chat ke bot.`);
          }
        }
        if (sentAny) notes.push('📩 Gambar kartu pribadi setiap pemain sudah dikirim lewat chat pribadi (DM).');
      }

      const img = await renderBoard(room);
      const caption = section(`${game.toUpperCase()} Dimulai!`, [
        `Pemain: ${room.players.map((p) => `*${p.name}*`).join(', ')}`,
        `Giliran pertama: *${room.players[room.turnIdx].name}*`,
        ...(room.sessionUrl ? [`🌐 *Main Live di Web:* ${room.sessionUrl}`] : []),
        gameControlsHelp(game, prefix),
        ...notes,
      ]);
      return {
        handled: true,
        text: caption,
        media: img ? { type: 'image', buffer: img, mimeType: 'image/png', fileName: `${game}.png`, caption } : null,
      };
    }

    return {
      handled: true,
      text: section(`Lobby ${game.toUpperCase()}`, [
        room.players.map((p, i) => `  ${i + 1}. ${p.name}`).join('\n'),
        '',
        `• *join* — gabung`,
        `• *bot* — tambah bot AI`,
        `• *mulai* — mulai main`,
        `• *batal* — batalkan`,
      ]),
    };
  }

  // Playing state: strictly verify player membership for private hand / moves
  if (['kartu', 'hand', 'liat', 'lihat', 'cek'].includes(action) && (game === 'uno' || game === 'poker')) {
    if (!me) {
      return { handled: true, text: 'Kamu tidak terdaftar di permainan ini.' };
    }
    const sent = await sendPlayerHandDm(sock, room, me, prefix, '', trackSentMessageId);
    if (sent) {
      return { handled: true, text: `📩 Gambar kartu ${game.toUpperCase()} kamu sudah dikirim lewat DM.` };
    }
    const fallbackText =
      game === 'uno'
        ? `Kartu UNO kamu:\n${formatUnoHand(me.hand)}`
        : `Kartu Poker kamu: *${me.hand.map(fmtCard).join('  ')}*`;
    return { handled: true, text: fallbackText };
  }

  // Show board status
  if (!action || action === 'status' || action === 'board' || action === 'papan' || action === 'meja') {
    const img = await renderBoard(room);
    const cur = room.players[room.turnIdx];
    const caption = section(`${game.toUpperCase()} · Status`, [
      `Giliran: *${cur ? cur.name : '-'}*`,
      room.lastEvent || '',
      gameControlsHelp(game, prefix),
    ]);
    return {
      handled: true,
      text: caption,
      media: img ? { type: 'image', buffer: img, mimeType: 'image/png', fileName: `${game}.png`, caption } : null,
    };
  }

  // Active game turn validation — only registered players can play!
  if (!me) {
    return { handled: true, text: 'Hanya pemain yang terdaftar di permainan ini yang bisa bermain.' };
  }

  const cur = room.players[room.turnIdx];
  if (!cur || normalizeUserId(cur.id) !== normalizeUserId(senderNumber)) {
    return { handled: true, text: `Sekarang giliran *${cur ? cur.name : '-'}*. Mohon tunggu giliranmu.` };
  }

  let turnLogs = [];
  let winner = null;
  const dmEvents = [];

  if (game === 'catur') {
    if (!room.chessState) {
      room.chessState = gameEngine.buildDefaultGameState('catur', {
        hostId: room.players[0].id,
        hostName: room.players[0].name,
        mode: room.players[1]?.isBot ? 'ai' : 'online',
      });
    }
    try {
      if (action === 'resign') {
        gameEngine.applyGameAction(room.chessState, 'resign', { trusted: true }, senderName, senderNumber);
      } else {
        const moveToken = String(args[1] || args[0] || '').trim();
        const uciMatch = moveToken.match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/i);
        const payload = uciMatch
          ? { from: uciMatch[1], to: uciMatch[2], promotion: uciMatch[3] || 'q', trusted: true }
          : { san: moveToken, trusted: true };
        gameEngine.applyGameAction(room.chessState, 'move', payload, senderName, senderNumber);
      }
      room.turnIdx = room.chessState.turn === 'w' ? 0 : 1;
      room.lastEvent = room.chessState.lastEvent;
      turnLogs.push(room.chessState.lastEvent);
      if (room.chessState.isGameOver) {
        room.status = 'finished';
        winner = room.players.find((p) => p.name === room.chessState.winner) || null;
      }
    } catch (err) {
      return { handled: true, text: `⚠️ ${err.message}` };
    }
  } else if (game === 'ulartangga') {
    if (!['roll', 'kocok', 'r', 'dadu', 'main'].includes(action)) {
      return { handled: true, text: gameControlsHelp(game, prefix) };
    }
    const res = stepSnakeLadder(room, cur);
    turnLogs.push(res.note);
    if (res.won) {
      winner = cur;
      room.status = 'finished';
    } else if (!res.extraTurn) {
      room.turnIdx = (room.turnIdx + 1) % room.players.length;
    }
  } else if (game === 'ludo') {
    if (!['roll', 'kocok', 'r', 'dadu', 'main'].includes(action)) {
      return { handled: true, text: gameControlsHelp(game, prefix) };
    }
    const tokNum = args[1] ? Number(args[1]) - 1 : null;
    const res = stepLudo(room, cur, Number.isInteger(tokNum) ? tokNum : null);
    turnLogs.push(res.note);
    if (res.won) {
      winner = cur;
      room.status = 'finished';
    } else if (!res.extraTurn) {
      room.turnIdx = (room.turnIdx + 1) % room.players.length;
    }
  } else if (game === 'monopoli') {
    if (room.pendingBuy && normalizeUserId(room.pendingBuy.playerId) === normalizeUserId(cur.id)) {
      const tile = room.tiles[room.pendingBuy.tileIdx];
      if (['beli', 'buy', 'ya'].includes(action)) {
        cur.money -= tile.price;
        tile.ownerId = cur.id;
        turnLogs.push(`*${cur.name}* membeli *${tile.name}* seharga Rp${tile.price}.`);
        room.lastEvent = `${cur.name} beli ${tile.name}`;
      } else if (['skip', 'lewat', 'tidak', 'no'].includes(action)) {
        turnLogs.push(`*${cur.name}* melewati pembelian *${tile.name}*.`);
        room.lastEvent = `${cur.name} skip ${tile.name}`;
      } else {
        return { handled: true, text: `Balas *beli* (Rp${tile.price}) atau *skip*.` };
      }
      room.pendingBuy = null;
      advanceTurnAlive(room);
    } else {
      if (!['roll', 'kocok', 'r', 'dadu', 'main'].includes(action)) {
        return { handled: true, text: gameControlsHelp(game, prefix) };
      }
      const res = stepMonopolyRoll(room, cur);
      turnLogs.push(res.note);
      if (res.winner) {
        winner = res.winner;
        room.status = 'finished';
      } else if (!res.awaitingBuy) {
        advanceTurnAlive(room);
      }
    }
  } else if (game === 'uno') {
    if (['ambil', 'draw', 'tarik'].includes(action)) {
      const dc = drawUnoCard(room);
      if (dc) cur.hand.push(dc);
      turnLogs.push(`*${cur.name}* mengambil 1 kartu (${cur.hand.length} kartu di tangan).`);
      room.lastEvent = `${cur.name} ambil 1 kartu`;
      if (dc) {
        dmEvents.push({ player: cur, note: `➕ Kartu baru diambil: *${formatUnoCard(dc)}*` });
      }
      advanceUnoTurn(room, 1);
    } else if (['main', 'play', 'buang'].includes(action)) {
      const idx = Number(args[1]) - 1;
      const chosenCol = normalizeUnoColorInput(args[2] || '') || String(args[2] || '').toUpperCase();
      if (!Number.isInteger(idx) || idx < 0) {
        return { handled: true, text: `Gunakan nomor kartu (mis. *1* atau *2 merah* untuk Wild).` };
      }
      const res = playUnoCard(room, cur, idx, chosenCol);
      if (!res.ok) return { handled: true, text: res.error };
      turnLogs.push(res.note);
      if (res.penalizedTarget?.player && !res.penalizedTarget.player.isBot) {
        dmEvents.push({
          player: res.penalizedTarget.player,
          note: `⚠️ Kamu kena kartu +${res.penalizedTarget.amount} dari ${cur.name}!`,
        });
      }
      if (res.won) {
        winner = cur;
        room.status = 'finished';
      } else if (!cur.isBot) {
        dmEvents.push({ player: cur, note: `✅ Sisa kartu UNO kamu (${cur.hand.length}):` });
      }
    } else {
      return { handled: true, text: gameControlsHelp(game, prefix) };
    }
  } else if (game === 'poker') {
    const toCall = Math.max(0, room.currentBet - (cur.bet || 0));
    if (action === 'check') {
      if (toCall > 0) return { handled: true, text: `Tidak bisa check, butuh *${toCall}* chip untuk call (atau *fold*).` };
      turnLogs.push(`*${cur.name}* CHECK.`);
      room.actedThisRound.add(cur.id);
    } else if (action === 'call') {
      const pay = Math.min(toCall, cur.chips);
      cur.chips -= pay;
      cur.bet = (cur.bet || 0) + pay;
      room.pot += pay;
      if (cur.chips === 0) cur.allIn = true;
      turnLogs.push(`*${cur.name}* CALL ${pay} chip.`);
      room.actedThisRound.add(cur.id);
    } else if (action === 'raise' || action === 'bet') {
      const amt = Number(args[1] || 0);
      if (!Number.isInteger(amt) || amt <= 0) return { handled: true, text: `Gunakan: *raise <jumlah_chip>*` };
      const total = toCall + amt;
      if (total > cur.chips) return { handled: true, text: `Chip tidak cukup (sisa: ${cur.chips}).` };
      cur.chips -= total;
      cur.bet = (cur.bet || 0) + total;
      room.currentBet = cur.bet;
      room.pot += total;
      if (cur.chips === 0) cur.allIn = true;
      room.actedThisRound = new Set([cur.id]);
      turnLogs.push(`*${cur.name}* RAISE +${amt} (bet: ${cur.bet}).`);
    } else if (action === 'allin') {
      const pay = cur.chips;
      cur.chips = 0;
      cur.bet = (cur.bet || 0) + pay;
      room.pot += pay;
      cur.allIn = true;
      if (cur.bet > room.currentBet) {
        room.currentBet = cur.bet;
        room.actedThisRound = new Set([cur.id]);
      } else {
        room.actedThisRound.add(cur.id);
      }
      turnLogs.push(`*${cur.name}* ALL-IN ${pay} chip!`);
    } else if (action === 'fold') {
      cur.folded = true;
      room.actedThisRound.add(cur.id);
      turnLogs.push(`*${cur.name}* FOLD.`);
    } else {
      return { handled: true, text: gameControlsHelp(game, prefix) };
    }

    const alive = activePokerPlayers(room);
    if (alive.length === 1) {
      winner = alive[0];
      winner.chips += room.pot;
      turnLogs.push(`🏆 *${winner.name}* memenangkan pot ${room.pot} chip (lawan fold)!`);
      room.pot = 0;
      room.status = 'finished';
    } else {
      const ready = alive.filter((p) => !p.allIn);
      if (ready.every((p) => room.actedThisRound.has(p.id) && (p.bet || 0) === room.currentBet)) {
        const sd = advancePokerStage(room);
        if (sd) {
          winner = sd.winner;
          turnLogs.push(`\n*SHOWDOWN!*\n${sd.summary}\n🏆 Pemenang: *${sd.winner.name}* (+${sd.winPot} chip)`);
        } else {
          turnLogs.push(`🃏 Lanjut ke ronde *${room.stage.toUpperCase()}*.`);
          for (const hp of activePokerPlayers(room)) {
            if (!hp.isBot) {
              dmEvents.push({ player: hp, note: `🃏 Kartu meja baru dibuka: *${room.stage.toUpperCase()}*` });
            }
          }
        }
      } else {
        advanceTurnAlive(room);
      }
    }
  }

  if (winner) {
    awardWinner(db, winner, 500);
  }

  // Auto-run bot turns so solo/bot matches flow smoothly in 1 message
  let botRes = { logs: [], winner: null };
  if (room.status === 'playing' && !room.pendingBuy) {
    botRes = await runBotTurnsIfNeeded(room, db, dmEvents);
    if (botRes.winner) winner = botRes.winner;
  }

  if (winner) {
    room.winnerName = winner.name;
  }
  touchRoom(room);
  room.webLogs = [...turnLogs, ...botRes.logs, ...(room.webLogs || [])].map((s) => String(s).replace(/\*/g, '')).slice(0, 20);
  syncRoomToWebSession(room, senderName);

  // Send updated private hand canvas DMs (deduplicated per player, keeping latest note)
  if (room.status === 'playing' && (game === 'uno' || game === 'poker') && dmEvents.length > 0) {
    const byPlayer = new Map();
    for (const ev of dmEvents) {
      if (ev?.player && !ev.player.isBot) {
        byPlayer.set(ev.player.id, ev);
      }
    }
    for (const ev of byPlayer.values()) {
      await sendPlayerHandDm(sock, room, ev.player, prefix, ev.note, trackSentMessageId);
    }
  }

  const img = await renderBoard(room);
  const allLogs = [...turnLogs, ...botRes.logs];
  const nextPlayer = room.players[room.turnIdx];
  const footerLines = winner
    ? ['', `🏆 *PEMENANG: ${winner.name}*${winner.isBot ? '' : ` (+${formatRupiah(500)} saldo game)`}`, `Mulai baru: \`${prefix}${game}\``]
    : [
        '',
        `Giliran berikutnya: *${nextPlayer ? nextPlayer.name : '-'}*`,
        ...(room.sessionUrl ? [`🌐 *Web Session:* ${room.sessionUrl}`] : []),
        gameControlsHelp(game, prefix),
      ];

  if (winner) {
    rooms.delete(chatId);
  }

  const caption = section(`${game.toUpperCase()} · Update`, [...allLogs, ...footerLines]);
  return {
    handled: true,
    text: caption,
    media: img ? { type: 'image', buffer: img, mimeType: 'image/png', fileName: `${game}.png`, caption } : null,
    data: { game, winner: winner ? winner.name : null, sessionId: room.sessionId || null, sessionUrl: room.sessionUrl || null },
  };
}

async function handleSessionReply(ctx) {
  const { text, chatId, senderNumber, senderName, role, prefix, db, sock, trackSentMessageId } = ctx;
  const room = rooms.get(chatId);
  if (!room || (room.status !== 'lobby' && room.status !== 'playing')) {
    return { handled: false };
  }

  const parsed = parseNoPrefixMove(room, text);
  if (!parsed) return { handled: false };

  // In active game, strictly ignore non-players typing game keywords/numbers
  if (room.status === 'playing' && !findHumanPlayer(room, senderNumber)) {
    return { handled: false };
  }

  // In lobby, ignore non-players typing start/batal/bot (allow join)
  if (room.status === 'lobby' && parsed.action !== 'join' && !findHumanPlayer(room, senderNumber) && !role?.isOwner) {
    return { handled: false };
  }

  return await processRoomAction({
    room,
    action: parsed.action,
    args: parsed.args,
    prefix: prefix || '.',
    chatId,
    senderNumber,
    senderName,
    role,
    sock,
    db,
    trackSentMessageId,
  });
}

module.exports = {
  name: 'multiplayer',
  description: 'Game multiplayer live web session + canvas PNG: Catur, UNO, Ludo, Monopoli, Ular Tangga, dan Poker (Texas Hold\'em).',
  command: ['catur', 'ulartangga', 'ludo', 'monopoli', 'uno', 'poker'],
  alias: ['chess', 'ch', 'grandmaster', 'skak', 'snakes', 'ut', 'monopoly', 'holdem', 'texas'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    catur: '`.catur` → buka live canvas web session atau lawan bot `.catur bot`',
    ulartangga: '`.ulartangga` → buka live web session / `join` / `bot` / `mulai` / `roll`',
    ludo: '`.ludo` → buka live web session / `join` / `bot` / `mulai` / `roll`',
    monopoli: '`.monopoli` → buka live web session / `join` / `bot` / `mulai` / `roll` / `beli`',
    uno: '`.uno` → buka live web session / `join` / `bot` / `mulai` → `1`, `2 merah`, `ambil`, `kartu`',
    poker: '`.poker` → buka live web session / `join` / `bot` / `mulai` → `check`, `call`, `raise 50`, `fold`',
  },
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  async execute(ctx) {
    const { command, args, prefix, chatId, senderNumber, senderName, role, sock, db, trackSentMessageId } = ctx;
    const game = normalizeGameKey(command);
    if (!game) return null;

    const action = String(args[0] || '').toLowerCase();
    const room = rooms.get(chatId);

    // No room -> create lobby + Live Web Session (or quick start vs bot if user typed .<game> bot)
    if (!room) {
      if (['batal', 'stop', 'reset', 'keluar', 'end'].includes(action)) {
        return `Tidak ada ruang permainan aktif di chat ini.`;
      }

      const newRoom = makeLobby(game, chatId, senderNumber, senderName || 'Pemain 1');
      rooms.set(chatId, newRoom);
      makeWebSessionForRoom(newRoom, senderName || 'Pemain 1', senderNumber);

      if (action === 'bot' || action === 'solo') {
        newRoom.players.push({
          id: 'BOT-1',
          name: 'Neara AI',
          color: PLAYER_COLORS[1],
          isBot: true,
        });
        if (game === 'catur') {
          newRoom.status = 'playing';
          newRoom.chessState = gameEngine.buildDefaultGameState('catur', {
            hostId: senderNumber,
            hostName: senderName || 'Pemain 1',
            mode: 'ai',
          });
          newRoom.lastEvent = newRoom.chessState.lastEvent;
        } else if (game === 'ulartangga') initSnakeLadder(newRoom);
        else if (game === 'ludo') initLudo(newRoom);
        else if (game === 'monopoli') initMonopoly(newRoom);
        else if (game === 'uno') initUno(newRoom);
        else if (game === 'poker') initPoker(newRoom);
        touchRoom(newRoom);
        syncRoomToWebSession(newRoom, senderName || 'Pemain 1');

        const dmInfo = [];
        if (game === 'uno' || game === 'poker') {
          const host = newRoom.players[0];
          const sent = await sendPlayerHandDm(
            sock,
            newRoom,
            host,
            prefix,
            `🎮 Permainan *${game.toUpperCase()}* solo dimulai!`,
            trackSentMessageId
          );
          if (!sent && !sock) {
            dmInfo.push(`\n_(Kartu kamu: ${game === 'uno' ? '\n' + formatUnoHand(host.hand) : host.hand.map(fmtCard).join('  ')})_`);
          } else if (sent) {
            dmInfo.push('\n📩 Gambar kartu pribadi sudah dikirim lewat chat pribadi (DM).');
          } else {
            dmInfo.push('\n⚠️ DM gagal — kirim chat ke bot lalu ketik *kartu*.');
          }
        }

        const img = await renderBoard(newRoom);
        const caption = section(`${game.toUpperCase()} · Solo vs Neara AI`, [
          `Pemain: *${newRoom.players.map((p) => p.name).join(' vs ')}*`,
          `Giliran pertama: *${newRoom.players[newRoom.turnIdx].name}*`,
          ...(newRoom.sessionUrl ? [`🌐 *Main Live di Web:* ${newRoom.sessionUrl}`] : []),
          gameControlsHelp(game, prefix),
          ...dmInfo,
        ]);
        return {
          text: caption,
          media: img ? { type: 'image', buffer: img, mimeType: 'image/png', fileName: `${game}.png`, caption } : null,
          data: { sessionId: newRoom.sessionId, sessionUrl: newRoom.sessionUrl },
        };
      }

      const lobbyCaption = section(`Lobby ${game.toUpperCase()} Live Session`, [
        `Host: *${senderName || 'Pemain 1'}* (1/${maxPlayersFor(game)})`,
        ...(newRoom.sessionId ? [`ID Sesi: \`${newRoom.sessionId}\``] : []),
        ...(newRoom.sessionUrl ? [`🌐 *Main via Web:* ${newRoom.sessionUrl}`] : []),
        '',
        `• Buka link di atas untuk bermain interaktif dengan canvas halus`,
        `• Atau main di chat: *join* · *bot* · *mulai* · *batal*`,
      ]);
      const lobbyPreview = game === 'catur'
        ? await renderChessCardPng(gameEngine.buildDefaultGameState('catur', { hostId: senderNumber, hostName: senderName || 'Pemain 1', mode: 'online' }), {
            title: `Lobby Catur · ${newRoom.sessionId || 'LIVE'}`,
            sessionUrl: newRoom.sessionUrl || '',
          })
        : null;
      return lobbyPreview
        ? {
            text: lobbyCaption,
            media: { type: 'image', buffer: lobbyPreview, mimeType: 'image/png', fileName: 'catur-lobby.png', caption: lobbyCaption },
            data: { sessionId: newRoom.sessionId, sessionUrl: newRoom.sessionUrl },
          }
        : lobbyCaption;
    }

    // Room exists for another game
    if (room.game !== game) {
      return `Di chat ini masih ada permainan *${room.game.toUpperCase()}* yang aktif. Selesaikan atau ketik \`${prefix}${room.game} batal\` dulu.`;
    }

    const res = await processRoomAction({
      room,
      action,
      args,
      prefix,
      chatId,
      senderNumber,
      senderName,
      role,
      sock,
      db,
      trackSentMessageId,
    });

    if (res.media) {
      return { text: res.text, media: res.media, data: res.data };
    }
    return res.text;
  },
};
