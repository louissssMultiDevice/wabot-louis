'use strict';

/**
 * gameSessionEngine.js — Server-Authoritative Multiplayer Game Engine for Live Web Sessions
 * Supports:
 *  - catur (Chess via chess.js with clocks, increments, AI opponent, draw/resign/rematch)
 *  - ulartangga (Snakes & Ladders 6x6)
 *  - ludo (4-seat Ludo, 2 tokens each)
 *  - monopoli (20-tile Nusantara Monopoly)
 *  - uno (2-6 players, private hands per viewer)
 *  - poker (Texas Hold'em 2-6 players, private hole cards per viewer)
 */

const { Chess } = require('chess.js');

const PLAYER_COLORS = ['#ef4444', '#2563eb', '#16a34a', '#f59e0b', '#9333ea', '#0891b2'];

const VALID_GAMES = new Set(['catur', 'ulartangga', 'ludo', 'monopoli', 'uno', 'poker']);

const GAME_LABELS = {
  catur: 'Catur',
  ulartangga: 'Ular Tangga',
  ludo: 'Ludo',
  monopoli: 'Monopoli',
  uno: 'UNO',
  poker: 'Poker',
};

const TIME_CONTROLS = {
  bullet_1_0: { key: 'bullet_1_0', label: '1+0 Bullet', initialMs: 60_000, incrementMs: 0 },
  blitz_3_2: { key: 'blitz_3_2', label: '3+2 Blitz', initialMs: 180_000, incrementMs: 2_000 },
  rapid_5_3: { key: 'rapid_5_3', label: '5+3 Rapid', initialMs: 300_000, incrementMs: 3_000 },
  classic_10_0: { key: 'classic_10_0', label: '10+0 Santai', initialMs: 600_000, incrementMs: 0 },
  unlimited: { key: 'unlimited', label: 'Tanpa Jam', initialMs: 0, incrementMs: 0 },
};

function normalizeGameType(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (['catur', 'chess', 'ch', 'grandmaster', 'skak'].includes(s)) return 'catur';
  if (['ulartangga', 'snakes', 'ut', 'snakeladder'].includes(s)) return 'ulartangga';
  if (['ludo'].includes(s)) return 'ludo';
  if (['monopoli', 'monopoly'].includes(s)) return 'monopoli';
  if (['uno'].includes(s)) return 'uno';
  if (['poker', 'holdem', 'texas'].includes(s)) return 'poker';
  return null;
}

function normId(id) {
  return String(id || '').split('@')[0].split(':')[0].trim().toLowerCase();
}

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

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function maxPlayersFor(game) {
  if (game === 'catur') return 2;
  if (game === 'uno' || game === 'poker') return 6;
  return 4;
}

/* ==================== CHESS (CATUR) ENGINE ==================== */

const PIECE_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

// Lightweight piece-square tables (from White's perspective, index 0 = a8 ... 63 = h1)
const PST_PAWN = [
  0,  0,  0,  0,  0,  0,  0,  0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
  5,  5, 10, 27, 27, 10,  5,  5,
  0,  0,  0, 22, 22,  0,  0,  0,
  5, -5,-10,  0,  0,-10, -5,  5,
  5, 10, 10,-20,-20, 10, 10,  5,
  0,  0,  0,  0,  0,  0,  0,  0,
];
const PST_KNIGHT = [
  -50,-40,-30,-30,-30,-30,-40,-50,
  -40,-20,  0,  0,  0,  0,-20,-40,
  -30,  0, 10, 15, 15, 10,  0,-30,
  -30,  5, 15, 20, 20, 15,  5,-30,
  -30,  0, 15, 20, 20, 15,  0,-30,
  -30,  5, 10, 15, 15, 10,  5,-30,
  -40,-20,  0,  5,  5,  0,-20,-40,
  -50,-40,-30,-30,-30,-30,-40,-50,
];
const PST_BISHOP = [
  -20,-10,-10,-10,-10,-10,-10,-20,
  -10,  0,  0,  0,  0,  0,  0,-10,
  -10,  0,  5, 10, 10,  5,  0,-10,
  -10,  5,  5, 10, 10,  5,  5,-10,
  -10,  0, 10, 10, 10, 10,  0,-10,
  -10, 10, 10, 10, 10, 10, 10,-10,
  -10,  5,  0,  0,  0,  0,  5,-10,
  -20,-10,-10,-10,-10,-10,-10,-20,
];

function evaluateChessBoard(chess) {
  if (chess.isCheckmate()) {
    return chess.turn() === 'w' ? -99999 : 99999;
  }
  if (chess.isDraw()) return 0;

  let score = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq) continue;
      let val = PIECE_VALUES[sq.type] || 0;
      const idx = sq.color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
      if (sq.type === 'p') val += PST_PAWN[idx];
      else if (sq.type === 'n') val += PST_KNIGHT[idx];
      else if (sq.type === 'b') val += PST_BISHOP[idx];
      score += sq.color === 'w' ? val : -val;
    }
  }
  return score;
}

function chooseAiChessMove(fen) {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;

  const isMax = chess.turn() === 'w';
  // Sort captures/checks first for faster pruning
  moves.sort((a, b) => {
    const sa = (a.captured ? PIECE_VALUES[a.captured] : 0) + (a.promotion ? 600 : 0);
    const sb = (b.captured ? PIECE_VALUES[b.captured] : 0) + (b.promotion ? 600 : 0);
    return sb - sa;
  });

  function minimax(depth, alpha, beta, maximizing) {
    if (depth === 0 || chess.isGameOver()) {
      return evaluateChessBoard(chess);
    }
    const list = chess.moves({ verbose: true });
    if (maximizing) {
      let best = -Infinity;
      for (const m of list) {
        chess.move(m);
        const val = minimax(depth - 1, alpha, beta, false);
        chess.undo();
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const m of list) {
        chess.move(m);
        const val = minimax(depth - 1, alpha, beta, true);
        chess.undo();
        if (val < best) best = val;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  let bestScore = isMax ? -Infinity : Infinity;
  let candidates = [];
  const depth = moves.length > 35 ? 1 : 2;

  for (const m of moves.slice(0, 40)) {
    chess.move(m);
    const val = minimax(depth - 1, -Infinity, Infinity, !isMax);
    chess.undo();
    if (isMax) {
      if (val > bestScore + 12) {
        bestScore = val;
        candidates = [m];
      } else if (Math.abs(val - bestScore) <= 12) {
        candidates.push(m);
      }
    } else {
      if (val < bestScore - 12) {
        bestScore = val;
        candidates = [m];
      } else if (Math.abs(val - bestScore) <= 12) {
        candidates.push(m);
      }
    }
  }

  const pick = candidates.length > 0 ? pickRandom(candidates) : moves[0];
  return { from: pick.from, to: pick.to, promotion: pick.promotion || 'q' };
}

function findKingSquare(chess, color) {
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq && sq.type === 'k' && sq.color === color) {
        return `${'abcdefgh'[c]}${8 - r}`;
      }
    }
  }
  return null;
}

function computeCapturedPieces(history = []) {
  const captured = { w: [], b: [] }; // w = captured by White (black pieces)
  for (const m of history) {
    if (m && m.captured) {
      if (m.color === 'w') captured.w.push(m.captured);
      else captured.b.push(m.captured);
    }
  }
  const order = { q: 5, r: 4, b: 3, n: 2, p: 1 };
  captured.w.sort((a, b) => (order[b] || 0) - (order[a] || 0));
  captured.b.sort((a, b) => (order[b] || 0) - (order[a] || 0));
  return captured;
}

function buildChessState({ hostId = '', hostName = 'Putih', mode = 'online', timeControlKey = 'blitz_3_2' } = {}) {
  const tc = TIME_CONTROLS[timeControlKey] || TIME_CONTROLS.blitz_3_2;
  const chess = new Chess();
  const isAi = mode === 'ai';
  const isLocal = mode === 'local';
  const now = Date.now();

  const seats = {
    w: hostId ? { id: hostId, name: hostName || 'Putih', isBot: false } : null,
    b: isAi
      ? { id: 'BOT-CHESS', name: 'Neara AI', isBot: true }
      : isLocal
        ? { id: hostId || 'LOCAL-B', name: 'Hitam (Lokal)', isBot: false }
        : null,
  };

  const status = isAi || isLocal ? 'playing' : 'lobby';
  return {
    gameType: 'catur',
    status,
    mode, // 'online' | 'local' | 'ai'
    hostId: hostId || '',
    players: Object.values(seats).filter(Boolean).map((s, idx) => ({
      id: s.id,
      name: s.name,
      color: idx === 0 ? '#f4f0e6' : '#262320',
      seat: idx === 0 ? 'w' : 'b',
      isBot: Boolean(s.isBot),
    })),
    seats,
    turnIdx: 0,
    fen: chess.fen(),
    turn: 'w',
    history: [],
    lastMove: null,
    inCheck: false,
    checkSquare: null,
    isGameOver: false,
    result: null,
    resultReason: null,
    winner: null,
    drawOfferBy: null,
    captured: { w: [], b: [] },
    timeControl: tc,
    clocks: { w: tc.initialMs, b: tc.initialMs },
    lastTickAt: status === 'playing' && tc.initialMs > 0 ? now : null,
    moveCount: 0,
    lastEvent:
      status === 'playing'
        ? isAi
          ? `Pertandingan Catur dimulai vs Neara AI (${tc.label}). Giliran Putih!`
          : `Mode Lokal 2P dimulai (${tc.label}). Giliran Putih!`
        : `Lobby Catur dibuat oleh ${hostName}. Menunggu pemain Hitam bergabung!`,
  };
}

function syncChessPlayersFromSeats(state) {
  state.players = [];
  if (state.seats?.w) {
    state.players.push({
      id: state.seats.w.id,
      name: state.seats.w.name,
      color: '#f4f0e6',
      seat: 'w',
      isBot: Boolean(state.seats.w.isBot),
    });
  }
  if (state.seats?.b) {
    state.players.push({
      id: state.seats.b.id,
      name: state.seats.b.name,
      color: '#262320',
      seat: 'b',
      isBot: Boolean(state.seats.b.isBot),
    });
  }
  state.turnIdx = state.turn === 'w' ? 0 : state.seats?.w && state.seats?.b ? 1 : 0;
}

function deductChessClock(state, nowMs) {
  if (!state || state.status !== 'playing' || state.isGameOver) return false;
  const tc = state.timeControl || TIME_CONTROLS.unlimited;
  if (!tc.initialMs || !state.lastTickAt) return false;
  // Clock starts after White's first move (or immediately if moves exist)
  if (state.history.length === 0) {
    state.lastTickAt = nowMs;
    return false;
  }
  const elapsed = Math.max(0, nowMs - state.lastTickAt);
  const turn = state.turn || 'w';
  state.clocks[turn] = Math.max(0, (state.clocks[turn] || 0) - elapsed);
  state.lastTickAt = nowMs;

  if (state.clocks[turn] <= 0) {
    state.isGameOver = true;
    state.status = 'finished';
    const winnerColor = turn === 'w' ? 'b' : 'w';
    state.result = winnerColor === 'w' ? '1-0' : '0-1';
    state.resultReason = 'Waktu habis (timeout)';
    state.winner = state.seats?.[winnerColor]?.name || (winnerColor === 'w' ? 'Putih' : 'Hitam');
    state.lastEvent = `Waktu ${turn === 'w' ? 'Putih' : 'Hitam'} habis! ${state.winner} menang!`;
    state.lastTickAt = null;
    return true;
  }
  return false;
}

function applySingleChessMove(state, { from, to, promotion = 'q' }, nowMs) {
  const chess = new Chess(state.fen);
  let move;
  try {
    move = chess.move({ from: String(from || '').toLowerCase(), to: String(to || '').toLowerCase(), promotion: String(promotion || 'q').toLowerCase() });
  } catch {
    throw new Error(`Langkah tidak legal: ${from}-${to}.`);
  }
  if (!move) throw new Error(`Langkah tidak legal: ${from}-${to}.`);

  const tc = state.timeControl || TIME_CONTROLS.unlimited;
  // Add Fischer increment to mover if clock is active
  if (tc.initialMs > 0 && tc.incrementMs > 0 && state.history.length > 0) {
    state.clocks[move.color] = (state.clocks[move.color] || 0) + tc.incrementMs;
  }

  const entry = {
    ply: state.history.length + 1,
    san: move.san,
    from: move.from,
    to: move.to,
    color: move.color,
    piece: move.piece,
    captured: move.captured || null,
    promotion: move.promotion || null,
    flags: move.flags || '',
    ts: nowMs,
  };
  state.history.push(entry);
  state.moveCount = state.history.length;
  state.fen = chess.fen();
  state.turn = chess.turn();
  state.lastMove = {
    from: move.from,
    to: move.to,
    san: move.san,
    color: move.color,
    piece: move.piece,
    captured: move.captured || null,
    flags: move.flags || '',
    ts: nowMs,
  };
  state.captured = computeCapturedPieces(state.history);
  state.drawOfferBy = null;
  state.inCheck = chess.isCheck();
  state.checkSquare = state.inCheck ? findKingSquare(chess, state.turn) : null;
  state.lastTickAt = tc.initialMs > 0 ? nowMs : null;

  const moverName = state.seats?.[move.color]?.name || (move.color === 'w' ? 'Putih' : 'Hitam');
  if (chess.isCheckmate()) {
    state.isGameOver = true;
    state.status = 'finished';
    state.result = move.color === 'w' ? '1-0' : '0-1';
    state.resultReason = 'Skakmat (Checkmate)';
    state.winner = moverName;
    state.lastTickAt = null;
    state.lastEvent = `Skakmat! ${moverName} (${move.san}) menang!`;
  } else if (chess.isStalemate()) {
    state.isGameOver = true;
    state.status = 'finished';
    state.result = '1/2-1/2';
    state.resultReason = 'Seri (Stalemate)';
    state.winner = 'Seri';
    state.lastTickAt = null;
    state.lastEvent = `Permainan berakhir seri (Stalemate)!`;
  } else if (chess.isThreefoldRepetition()) {
    state.isGameOver = true;
    state.status = 'finished';
    state.result = '1/2-1/2';
    state.resultReason = 'Seri (Pengulangan 3 kali)';
    state.winner = 'Seri';
    state.lastTickAt = null;
    state.lastEvent = `Permainan berakhir seri (3-fold repetition).`;
  } else if (chess.isInsufficientMaterial()) {
    state.isGameOver = true;
    state.status = 'finished';
    state.result = '1/2-1/2';
    state.resultReason = 'Seri (Material tidak cukup)';
    state.winner = 'Seri';
    state.lastTickAt = null;
    state.lastEvent = `Permainan berakhir seri (material tidak cukup).`;
  } else if (chess.isDraw()) {
    state.isGameOver = true;
    state.status = 'finished';
    state.result = '1/2-1/2';
    state.resultReason = 'Seri (Aturan 50 langkah)';
    state.winner = 'Seri';
    state.lastTickAt = null;
    state.lastEvent = `Permainan berakhir seri.`;
  } else {
    state.lastEvent = `${moverName} memainkan ${move.san}${state.inCheck ? ' (Skak!)' : ''}`;
  }
  syncChessPlayersFromSeats(state);
  return move;
}

function applyChessAction(state, action, payload, actor, actorId) {
  const nowMs = Date.now();
  const safeActor = String(actor || 'Tamu').trim().slice(0, 36) || 'Tamu';
  const aid = String(actorId || normId(safeActor) || safeActor);

  if (action === 'set_time_control') {
    if (state.status !== 'lobby') throw new Error('Pengaturan waktu hanya bisa diubah saat di lobby.');
    const tc = TIME_CONTROLS[payload.timeControlKey];
    if (!tc) throw new Error('Pilihan waktu tidak valid.');
    state.timeControl = tc;
    state.clocks = { w: tc.initialMs, b: tc.initialMs };
    state.lastEvent = `Kontrol waktu diatur ke ${tc.label}.`;
    return state;
  }

  if (action === 'set_mode') {
    if (state.status !== 'lobby') throw new Error('Mode hanya bisa diubah saat di lobby.');
    const nextMode = ['online', 'local', 'ai'].includes(payload.mode) ? payload.mode : 'online';
    state.mode = nextMode;
    if (nextMode === 'ai') {
      state.seats.b = { id: 'BOT-CHESS', name: 'Neara AI', isBot: true };
      state.lastEvent = `Mode diubah ke Lawan Neara AI.`;
    } else if (nextMode === 'local') {
      state.seats.b = { id: state.seats.w?.id || 'LOCAL-B', name: 'Hitam (Lokal)', isBot: false };
      state.lastEvent = `Mode diubah ke Lokal 2 Pemain.`;
    } else {
      if (state.seats.b?.isBot || state.seats.b?.name === 'Hitam (Lokal)') state.seats.b = null;
      state.lastEvent = `Mode diubah ke Online Multiplayer.`;
    }
    syncChessPlayersFromSeats(state);
    return state;
  }

  if (action === 'claim_seat' || action === 'join') {
    const requested = payload.color === 'w' || payload.color === 'b' ? payload.color : null;
    if (requested) {
      if (state.seats[requested] && !state.seats[requested].isBot && normId(state.seats[requested].id) !== normId(aid)) {
        throw new Error(`Kursi ${requested === 'w' ? 'Putih' : 'Hitam'} sudah ditempati.`);
      }
      // Vacate previous seat if moving seats in lobby
      const other = requested === 'w' ? 'b' : 'w';
      if (state.status === 'lobby' && state.seats[other] && !state.seats[other].isBot && normId(state.seats[other].id) === normId(aid)) {
        state.seats[other] = null;
      }
      state.seats[requested] = { id: aid, name: safeActor, isBot: false };
      state.lastEvent = `${safeActor} memilih ${requested === 'w' ? 'Putih' : 'Hitam'}.`;
    } else {
      if (!state.seats.w) {
        state.seats.w = { id: aid, name: safeActor, isBot: false };
        state.lastEvent = `${safeActor} duduk sebagai Putih.`;
      } else if (!state.seats.b || state.seats.b.isBot) {
        state.seats.b = { id: aid, name: safeActor, isBot: false };
        state.lastEvent = `${safeActor} duduk sebagai Hitam.`;
      } else {
        throw new Error('Kedua kursi sudah penuh. Kamu tetap bisa menonton secara live!');
      }
    }
    syncChessPlayersFromSeats(state);
    if (state.status === 'lobby' && state.seats.w && state.seats.b && !payload.wait) {
      state.status = 'playing';
      state.lastTickAt = state.timeControl?.initialMs > 0 ? nowMs : null;
      state.lastEvent = `Permainan dimulai! ${state.seats.w.name} (Putih) vs ${state.seats.b.name} (Hitam).`;
    }
    return state;
  }

  if (action === 'add_bot') {
    if (state.status !== 'lobby') throw new Error('Bot hanya bisa ditambah saat lobby.');
    state.mode = 'ai';
    if (!state.seats.w) {
      state.seats.w = { id: 'BOT-CHESS', name: 'Neara AI', isBot: true };
    } else {
      state.seats.b = { id: 'BOT-CHESS', name: 'Neara AI', isBot: true };
    }
    state.status = 'playing';
    state.lastTickAt = state.timeControl?.initialMs > 0 ? nowMs : null;
    syncChessPlayersFromSeats(state);
    state.lastEvent = `Permainan dimulai melawan Neara AI!`;
    // If Neara AI is White, make opening move immediately
    if (state.seats.w?.isBot) {
      const aiMove = chooseAiChessMove(state.fen);
      if (aiMove) applySingleChessMove(state, aiMove, nowMs);
    }
    return state;
  }

  if (action === 'start') {
    if (state.status !== 'lobby') return state;
    if (!state.seats.w) {
      state.seats.w = { id: aid, name: safeActor, isBot: false };
    }
    if (!state.seats.b) {
      state.mode = state.mode === 'local' ? 'local' : 'ai';
      state.seats.b = state.mode === 'local'
        ? { id: state.seats.w.id, name: 'Hitam (Lokal)', isBot: false }
        : { id: 'BOT-CHESS', name: 'Neara AI', isBot: true };
    }
    state.status = 'playing';
    state.lastTickAt = state.timeControl?.initialMs > 0 ? nowMs : null;
    syncChessPlayersFromSeats(state);
    state.lastEvent = `Permainan Catur dimulai! Giliran ${state.seats.w.name} (Putih).`;
    if (state.seats.w?.isBot) {
      const aiMove = chooseAiChessMove(state.fen);
      if (aiMove) applySingleChessMove(state, aiMove, nowMs);
    }
    return state;
  }

  if (action === 'move') {
    if (state.status !== 'playing' || state.isGameOver) {
      throw new Error('Permainan tidak sedang berlangsung.');
    }
    if (deductChessClock(state, nowMs)) {
      return state;
    }
    const activeColor = state.turn || 'w';
    const seat = state.seats?.[activeColor];
    // Verify seat ownership for online multiplayer games
    if (state.mode === 'online' && seat && !seat.isBot) {
      const isSeatOwner =
        normId(seat.id) === normId(aid) ||
        normId(seat.name) === normId(safeActor);
      // Allow if coming from WhatsApp host/system bridge (payload.trusted)
      if (!isSeatOwner && !payload.trusted) {
        throw new Error(`Sekarang giliran ${seat.name} (${activeColor === 'w' ? 'Putih' : 'Hitam'}).`);
      }
    }

    if (payload.san) {
      const chess = new Chess(state.fen);
      const parsed = chess.move(String(payload.san).trim());
      if (!parsed) throw new Error(`Notasi langkah "${payload.san}" tidak valid.`);
      applySingleChessMove(state, { from: parsed.from, to: parsed.to, promotion: parsed.promotion || 'q' }, nowMs);
    } else {
      applySingleChessMove(state, {
        from: payload.from,
        to: payload.to,
        promotion: payload.promotion || 'q',
      }, nowMs);
    }

    // If next player is Neara AI, respond immediately on server
    if (!state.isGameOver && state.seats?.[state.turn]?.isBot) {
      const aiMove = chooseAiChessMove(state.fen);
      if (aiMove) {
        applySingleChessMove(state, aiMove, nowMs + 120);
      }
    }
    return state;
  }

  if (action === 'claim_timeout') {
    if (state.status === 'playing' && !state.isGameOver) {
      deductChessClock(state, nowMs);
    }
    return state;
  }

  if (action === 'offer_draw') {
    if (state.status !== 'playing' || state.isGameOver) throw new Error('Permainan sudah selesai.');
    const offerColor = state.turn;
    if (state.mode === 'ai') {
      throw new Error('Tidak dapat menawarkan remis ke Neara AI.');
    }
    state.drawOfferBy = normId(state.seats?.w?.id) === normId(aid) ? 'w' : normId(state.seats?.b?.id) === normId(aid) ? 'b' : offerColor;
    state.lastEvent = `${safeActor} menawarkan remis (draw).`;
    return state;
  }

  if (action === 'accept_draw') {
    if (state.status !== 'playing' || !state.drawOfferBy) return state;
    state.isGameOver = true;
    state.status = 'finished';
    state.result = '1/2-1/2';
    state.resultReason = 'Seri (Kesepakatan kedua pemain)';
    state.winner = 'Seri';
    state.drawOfferBy = null;
    state.lastTickAt = null;
    state.lastEvent = 'Kedua pemain sepakat berakhir seri.';
    return state;
  }

  if (action === 'decline_draw') {
    state.drawOfferBy = null;
    state.lastEvent = `${safeActor} menolak tawaran remis.`;
    return state;
  }

  if (action === 'resign') {
    if (state.status !== 'playing' || state.isGameOver) throw new Error('Permainan tidak sedang berlangsung.');
    let loserColor = state.turn;
    if (state.seats?.w && !state.seats.w.isBot && normId(state.seats.w.id) === normId(aid)) loserColor = 'w';
    else if (state.seats?.b && !state.seats.b.isBot && normId(state.seats.b.id) === normId(aid)) loserColor = 'b';
    const winnerColor = loserColor === 'w' ? 'b' : 'w';
    state.isGameOver = true;
    state.status = 'finished';
    state.result = winnerColor === 'w' ? '1-0' : '0-1';
    state.resultReason = `${state.seats?.[loserColor]?.name || (loserColor === 'w' ? 'Putih' : 'Hitam')} menyerah`;
    state.winner = state.seats?.[winnerColor]?.name || (winnerColor === 'w' ? 'Putih' : 'Hitam');
    state.lastTickAt = null;
    state.lastEvent = `${state.seats?.[loserColor]?.name || 'Pemain'} menyerah. ${state.winner} menang!`;
    return state;
  }

  if (action === 'rematch' || action === 'reset') {
    const oldW = state.seats?.w;
    const oldB = state.seats?.b;
    const tc = state.timeControl || TIME_CONTROLS.blitz_3_2;
    const chess = new Chess();
    // Swap colors on rematch
    const swappedW = oldB ? { ...oldB } : null;
    const swappedB = oldW ? { ...oldW } : null;
    state.seats = { w: swappedW || oldW, b: swappedB || oldB };
    state.status = state.seats.w && state.seats.b ? 'playing' : 'lobby';
    state.fen = chess.fen();
    state.turn = 'w';
    state.history = [];
    state.lastMove = null;
    state.inCheck = false;
    state.checkSquare = null;
    state.isGameOver = false;
    state.result = null;
    state.resultReason = null;
    state.winner = null;
    state.drawOfferBy = null;
    state.captured = { w: [], b: [] };
    state.clocks = { w: tc.initialMs, b: tc.initialMs };
    state.lastTickAt = state.status === 'playing' && tc.initialMs > 0 ? nowMs : null;
    state.moveCount = 0;
    syncChessPlayersFromSeats(state);
    state.lastEvent = `Rematch dimulai! Posisi warna ditukar. Giliran ${state.seats.w?.name || 'Putih'}.`;
    if (state.status === 'playing' && state.seats.w?.isBot) {
      const aiMove = chooseAiChessMove(state.fen);
      if (aiMove) applySingleChessMove(state, aiMove, nowMs);
    }
    return state;
  }

  throw new Error(`Aksi "${action}" tidak valid untuk Catur.`);
}

/* ==================== CLASSIC MULTIPLAYER GAMES ENGINE ==================== */

const SNL_GRID = 6;
const SNL_MAX = 36;
const SNL_LADDERS = { 3: 15, 8: 22, 14: 26, 20: 32 };
const SNL_SNAKES = { 18: 6, 24: 11, 30: 16, 34: 21 };

const LUDO_SAFE_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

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

function drawUnoCard(state) {
  if (!state.deck || state.deck.length === 0) {
    const top = (state.discard || []).pop();
    state.deck = shuffle(state.discard || []);
    state.discard = top ? [top] : [];
  }
  return state.deck.pop() || null;
}

function canPlayUnoCard(card, topCard, currentColor) {
  if (!card) return false;
  if (card.color === 'W') return true;
  if (card.color === currentColor) return true;
  if (topCard && card.value === topCard.value) return true;
  return false;
}

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_VAL = Object.fromEntries(RANKS.map((r, i) => [r, i + 2]));
const SUITS = ['S', 'H', 'D', 'C'];

function buildPokerDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ rank: r, suit: s });
  return shuffle(deck);
}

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
  vals.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
  const groups = Object.entries(counts)
    .map(([v, cnt]) => ({ v: Number(v), cnt }))
    .sort((a, b) => b.cnt - a.cnt || b.v - a.v);
  if (isStraight && isFlush) return { cat: straightHigh === 14 ? 9 : 8, tie: [straightHigh], name: straightHigh === 14 ? 'Royal Flush' : 'Straight Flush' };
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
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const ev = evalFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || compareEval(ev, best) > 0) best = ev;
          }
  return best || { cat: 0, tie: [], name: 'High Card' };
}

function initClassicGame(state) {
  const g = state.gameType;
  state.status = 'playing';
  state.winner = null;
  state.turnIdx = 0;
  state.lastDie = null;
  state.logs = [];

  if (g === 'ulartangga') {
    state.gridSize = SNL_GRID;
    state.maxTile = SNL_MAX;
    state.ladders = { ...SNL_LADDERS };
    state.snakes = { ...SNL_SNAKES };
    state.players.forEach((p, idx) => {
      p.pos = 1;
      p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
    });
    state.lastEvent = `Ular Tangga dimulai! Giliran ${state.players[0].name}.`;
  } else if (g === 'ludo') {
    state.players.forEach((p, idx) => {
      p.seat = idx;
      p.tokens = [-1, -1];
      p.color = ['#ef4444', '#22c55e', '#eab308', '#3b82f6'][idx % 4];
    });
    state.lastEvent = `Ludo dimulai! Giliran ${state.players[0].name}.`;
  } else if (g === 'monopoli') {
    state.freePot = 0;
    state.pendingBuy = null;
    state.tiles = MONOPOLY_TILES.map((t) => ({ ...t, ownerId: null }));
    state.players.forEach((p, idx) => {
      p.pos = 0;
      p.money = 1000;
      p.bankrupt = false;
      p.jailTurns = 0;
      p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
    });
    state.lastEvent = `Monopoli dimulai! Modal Rp1000 per pemain.`;
  } else if (g === 'uno') {
    state.deck = buildUnoDeck();
    state.discard = [];
    state.dir = 1;
    state.players.forEach((p, idx) => {
      p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
      p.hand = [];
      for (let i = 0; i < 7; i++) {
        const card = drawUnoCard(state);
        if (card) p.hand.push(card);
      }
    });
    let starter = drawUnoCard(state);
    while (starter && starter.color === 'W') {
      state.deck.unshift(starter);
      starter = drawUnoCard(state);
    }
    state.topCard = starter || { color: 'R', value: '0' };
    state.discard.push(state.topCard);
    state.currentColor = state.topCard.color;
    state.lastEvent = `UNO dimulai! Giliran ${state.players[0].name}.`;
  } else if (g === 'poker') {
    state.deck = buildPokerDeck();
    state.community = [];
    state.stage = 'preflop';
    state.pot = 0;
    state.currentBet = 20;
    state.actedThisRound = [];
    state.showdownSummary = null;
    state.players.forEach((p, idx) => {
      p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
      p.chips = p.chips > 0 ? p.chips : 1000;
      p.hand = [state.deck.pop(), state.deck.pop()];
      const ante = Math.min(20, p.chips);
      p.chips -= ante;
      p.bet = ante;
      p.folded = false;
      p.allIn = p.chips === 0;
      state.pot += ante;
    });
    state.lastEvent = `Poker Preflop dimulai! Ante 20 chip · Giliran ${state.players[0].name}.`;
  }
}

function advanceTurnAlive(state) {
  const n = state.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (state.turnIdx + step) % n;
    if (!state.players[idx].bankrupt && !state.players[idx].folded) {
      state.turnIdx = idx;
      return;
    }
  }
}

function runClassicBotTurns(state) {
  let safety = 0;
  while (state.status === 'playing' && safety < 6) {
    safety += 1;
    const cur = state.players[state.turnIdx];
    if (!cur || !cur.isBot) break;
    if (state.gameType === 'ulartangga') {
      const die = rollDie();
      state.lastDie = die;
      let next = cur.pos + die;
      let note = `${cur.name} lempar ${die}`;
      if (next > SNL_MAX) next = SNL_MAX - (next - SNL_MAX);
      if (state.ladders[next]) { next = state.ladders[next]; note += ` · naik tangga ke ${next}`; }
      else if (state.snakes[next]) { next = state.snakes[next]; note += ` · turun ular ke ${next}`; }
      cur.pos = next;
      state.logs.unshift(note);
      if (next === SNL_MAX) { state.status = 'finished'; state.winner = cur.name; state.lastEvent = `${cur.name} menang!`; break; }
      if (die !== 6) state.turnIdx = (state.turnIdx + 1) % state.players.length;
    } else if (state.gameType === 'ludo') {
      const die = rollDie();
      state.lastDie = die;
      const elig = [];
      cur.tokens.forEach((t, i) => {
        if ((t === -1 && die === 6) || (t >= 0 && t < 56 && t + die <= 56)) elig.push(i);
      });
      if (elig.length > 0) {
        const ti = elig[0];
        cur.tokens[ti] = cur.tokens[ti] === -1 ? 0 : cur.tokens[ti] + die;
        state.logs.unshift(`${cur.name} lempar ${die} (bidak #${ti + 1} → ${cur.tokens[ti]})`);
        if (cur.tokens.every((t) => t === 56)) { state.status = 'finished'; state.winner = cur.name; break; }
      } else {
        state.logs.unshift(`${cur.name} lempar ${die} (lewat)`);
      }
      if (die !== 6) state.turnIdx = (state.turnIdx + 1) % state.players.length;
    } else if (state.gameType === 'monopoli') {
      if (cur.bankrupt) { advanceTurnAlive(state); continue; }
      const die = rollDie() + rollDie();
      state.lastDie = die;
      const prev = cur.pos;
      const next = (prev + die) % state.tiles.length;
      if (next < prev) cur.money += 200;
      cur.pos = next;
      const tile = state.tiles[next];
      let note = `${cur.name} → ${tile.name}`;
      if (tile.type === 'prop' && !tile.ownerId && cur.money >= tile.price) {
        cur.money -= tile.price;
        tile.ownerId = cur.id;
        note += ` (beli Rp${tile.price})`;
      } else if (tile.type === 'prop' && tile.ownerId && tile.ownerId !== cur.id) {
        const owner = state.players.find((p) => p.id === tile.ownerId);
        if (owner) { cur.money -= tile.rent; owner.money += tile.rent; note += ` (sewa Rp${tile.rent})`; }
      } else if (tile.type === 'tax') {
        const tax = tile.name === 'Pajak II' ? 120 : 100;
        cur.money -= tax;
        state.freePot += tax;
      } else if (tile.type === 'parking' && state.freePot > 0) {
        cur.money += state.freePot;
        state.freePot = 0;
      } else if (tile.type === 'gotojail') {
        cur.pos = 5;
        cur.jailTurns = 1;
      }
      if (cur.money <= 0) cur.bankrupt = true;
      state.logs.unshift(note);
      const alive = state.players.filter((p) => !p.bankrupt);
      if (alive.length === 1) { state.status = 'finished'; state.winner = alive[0].name; break; }
      advanceTurnAlive(state);
    } else if (state.gameType === 'uno') {
      const idx = cur.hand.findIndex((c) => canPlayUnoCard(c, state.topCard, state.currentColor));
      if (idx >= 0) {
        playUnoCardInState(state, cur, idx, pickRandom(UNO_COLORS));
      } else {
        const dc = drawUnoCard(state);
        if (dc) cur.hand.push(dc);
        state.logs.unshift(`${cur.name} ambil 1 kartu`);
        const n = state.players.length;
        state.turnIdx = ((state.turnIdx + state.dir) % n + n) % n;
      }
    } else if (state.gameType === 'poker') {
      const toCall = Math.max(0, state.currentBet - (cur.bet || 0));
      if (!Array.isArray(state.actedThisRound)) state.actedThisRound = [];
      if (toCall === 0) {
        state.logs.unshift(`${cur.name} Check`);
      } else if (cur.chips >= toCall && Math.random() < 0.85) {
        cur.chips -= toCall;
        cur.bet = (cur.bet || 0) + toCall;
        state.pot += toCall;
        state.logs.unshift(`${cur.name} Call ${toCall}`);
      } else {
        cur.folded = true;
        state.logs.unshift(`${cur.name} Fold`);
      }
      if (!state.actedThisRound.includes(cur.id)) state.actedThisRound.push(cur.id);
      checkPokerAdvance(state);
    }
  }
  state.logs = (state.logs || []).slice(0, 20);
}

function playUnoCardInState(state, player, cardIdx, chosenColor) {
  const card = player.hand[cardIdx];
  if (!card) throw new Error('Kartu tidak ditemukan.');
  if (!canPlayUnoCard(card, state.topCard, state.currentColor)) {
    throw new Error('Kartu tidak cocok warna maupun angka.');
  }
  player.hand.splice(cardIdx, 1);
  state.topCard = card;
  state.discard.push(card);
  let skipSteps = 1;
  if (card.color === 'W') {
    state.currentColor = UNO_COLORS.includes(chosenColor) ? chosenColor : pickRandom(UNO_COLORS);
    if (card.value === 'D4') {
      const ni = ((state.turnIdx + state.dir) % state.players.length + state.players.length) % state.players.length;
      const target = state.players[ni];
      for (let i = 0; i < 4; i++) { const dc = drawUnoCard(state); if (dc) target.hand.push(dc); }
      skipSteps = 2;
    }
  } else {
    state.currentColor = card.color;
    if (card.value === 'S') skipSteps = 2;
    else if (card.value === 'R') { state.dir *= -1; if (state.players.length === 2) skipSteps = 2; }
    else if (card.value === 'D2') {
      const ni = ((state.turnIdx + state.dir) % state.players.length + state.players.length) % state.players.length;
      const target = state.players[ni];
      for (let i = 0; i < 2; i++) { const dc = drawUnoCard(state); if (dc) target.hand.push(dc); }
      skipSteps = 2;
    }
  }
  state.logs.unshift(`${player.name} main ${card.color}${card.value}`);
  if (player.hand.length === 0) {
    state.status = 'finished';
    state.winner = player.name;
    state.lastEvent = `${player.name} menang UNO!`;
  } else {
    const n = state.players.length;
    state.turnIdx = ((state.turnIdx + state.dir * skipSteps) % n + n) % n;
    state.lastEvent = `Giliran ${state.players[state.turnIdx].name}`;
  }
}

function checkPokerAdvance(state) {
  const alive = state.players.filter((p) => !p.folded);
  if (alive.length === 1) {
    alive[0].chips += state.pot;
    state.pot = 0;
    state.status = 'finished';
    state.winner = alive[0].name;
    state.stage = 'showdown';
    state.lastEvent = `${alive[0].name} menang (lawan fold)!`;
    return;
  }
  const acted = new Set(state.actedThisRound || []);
  const ready = alive.filter((p) => !p.allIn);
  if (ready.every((p) => acted.has(p.id) && (p.bet || 0) === state.currentBet)) {
    state.actedThisRound = [];
    state.currentBet = 0;
    state.players.forEach((p) => { p.bet = 0; });
    if (state.stage === 'preflop') {
      state.stage = 'flop';
      state.community.push(state.deck.pop(), state.deck.pop(), state.deck.pop());
    } else if (state.stage === 'flop') {
      state.stage = 'turn';
      state.community.push(state.deck.pop());
    } else if (state.stage === 'turn') {
      state.stage = 'river';
      state.community.push(state.deck.pop());
    } else {
      while (state.community.length < 5 && state.deck.length > 0) state.community.push(state.deck.pop());
      const scored = alive.map((p) => ({ player: p, eval: bestPokerHand([...p.hand, ...state.community]) }));
      scored.sort((a, b) => compareEval(b.eval, a.eval));
      const win = scored[0].player;
      win.chips += state.pot;
      state.showdownSummary = scored.map((s) => ({ name: s.player.name, handName: s.eval.name, cards: s.player.hand }));
      state.pot = 0;
      state.stage = 'showdown';
      state.status = 'finished';
      state.winner = win.name;
      state.lastEvent = `${win.name} menang (${scored[0].eval.name})!`;
      return;
    }
    state.turnIdx = 0;
    while (state.players[state.turnIdx]?.folded || state.players[state.turnIdx]?.allIn) {
      state.turnIdx = (state.turnIdx + 1) % state.players.length;
    }
    state.lastEvent = `Ronde ${state.stage.toUpperCase()} · Giliran ${state.players[state.turnIdx].name}`;
  } else {
    advanceTurnAlive(state);
  }
}

function buildDefaultGameState(gameType, opts = {}) {
  const safeGame = VALID_GAMES.has(gameType) ? gameType : 'catur';
  if (safeGame === 'catur') {
    return buildChessState(opts);
  }
  const hostId = opts.hostId || '';
  const hostName = opts.hostName || 'Pemain 1';
  const state = {
    gameType: safeGame,
    status: 'lobby',
    hostId,
    players: hostId
      ? [{ id: hostId, name: hostName, color: PLAYER_COLORS[0], isBot: false }]
      : [],
    turnIdx: 0,
    winner: null,
    logs: [],
    lastEvent: `Lobby ${GAME_LABELS[safeGame]} dibuat oleh ${hostName}.`,
  };
  if (opts.autoBot) {
    state.players.push({ id: 'BOT-1', name: 'Neara AI', color: PLAYER_COLORS[1], isBot: true });
    initClassicGame(state);
  }
  return state;
}

function applyGameAction(state, action, payload = {}, actor = 'Tamu', actorId = '') {
  if (!state) throw new Error('State game tidak ditemukan.');
  if (state.gameType === 'catur') {
    return applyChessAction(state, action, payload, actor, actorId || payload.viewerId || actor);
  }

  const safeActor = String(actor || 'Tamu').trim().slice(0, 36) || 'Tamu';
  const aid = String(actorId || payload.viewerId || safeActor);

  if (action === 'join') {
    if (state.status !== 'lobby') throw new Error('Game sudah berjalan.');
    if (state.players.some((p) => normId(p.id) === normId(aid))) return state;
    if (state.players.length >= maxPlayersFor(state.gameType)) throw new Error('Lobby penuh.');
    state.players.push({
      id: aid,
      name: safeActor,
      color: PLAYER_COLORS[state.players.length % PLAYER_COLORS.length],
      isBot: false,
    });
    state.lastEvent = `${safeActor} bergabung ke lobby!`;
    return state;
  }

  if (action === 'add_bot') {
    if (state.status !== 'lobby') throw new Error('Game sudah berjalan.');
    if (state.players.length >= maxPlayersFor(state.gameType)) throw new Error('Lobby penuh.');
    const num = state.players.filter((p) => p.isBot).length + 1;
    state.players.push({
      id: `BOT-${num}`,
      name: `Neara AI ${num}`,
      color: PLAYER_COLORS[state.players.length % PLAYER_COLORS.length],
      isBot: true,
    });
    state.lastEvent = `Neara AI ${num} bergabung!`;
    return state;
  }

  if (action === 'start') {
    if (state.players.length < 2) {
      state.players.push({ id: 'BOT-1', name: 'Neara AI', color: PLAYER_COLORS[1], isBot: true });
    }
    initClassicGame(state);
    return state;
  }

  if (action === 'reset' || action === 'rematch') {
    initClassicGame(state);
    return state;
  }

  if (state.status !== 'playing') throw new Error('Permainan belum dimulai atau sudah selesai.');
  const cur = state.players[state.turnIdx];
  if (!cur) throw new Error('Pemain aktif tidak ditemukan.');

  if (state.gameType === 'ulartangga') {
    if (action !== 'roll') throw new Error('Aksi tidak valid.');
    const die = rollDie();
    state.lastDie = die;
    const prev = cur.pos;
    let next = prev + die;
    let note = `${cur.name} lempar ${die} (${prev} → `;
    if (next > SNL_MAX) { next = SNL_MAX - (next - SNL_MAX); note += `pantul ${next})`; }
    else note += `${next})`;
    if (state.ladders[next]) { next = state.ladders[next]; note += ` · Tangga → ${next}!`; }
    else if (state.snakes[next]) { next = state.snakes[next]; note += ` · Ular → ${next}!`; }
    cur.pos = next;
    state.logs.unshift(note);
    state.lastEvent = note;
    if (next === SNL_MAX) { state.status = 'finished'; state.winner = cur.name; }
    else if (die !== 6) state.turnIdx = (state.turnIdx + 1) % state.players.length;
  } else if (state.gameType === 'ludo') {
    if (action !== 'roll') throw new Error('Aksi tidak valid.');
    const die = rollDie();
    state.lastDie = die;
    const elig = [];
    cur.tokens.forEach((t, i) => {
      if ((t === -1 && die === 6) || (t >= 0 && t < 56 && t + die <= 56)) elig.push(i);
    });
    if (elig.length === 0) {
      state.lastEvent = `${cur.name} lempar ${die} — belum bisa jalan.`;
      state.logs.unshift(state.lastEvent);
    } else {
      const pref = Number(payload.tokenIdx);
      const ti = Number.isInteger(pref) && elig.includes(pref) ? pref : elig[0];
      const prev = cur.tokens[ti];
      const next = prev === -1 ? 0 : prev + die;
      cur.tokens[ti] = next;
      let note = `${cur.name} lempar ${die} · Bidak #${ti + 1} → ${next === 56 ? 'FINISH' : next}`;
      if (next <= 50) {
        const gp = (cur.seat * 13 + next) % 52;
        if (!LUDO_SAFE_INDICES.has(gp)) {
          state.players.forEach((opp, oIdx) => {
            if (oIdx === cur.seat) return;
            opp.tokens.forEach((os, oti) => {
              if (os >= 0 && os <= 50 && (opp.seat * 13 + os) % 52 === gp) {
                opp.tokens[oti] = -1;
                note += ` (makan bidak ${opp.name}!)`;
              }
            });
          });
        }
      }
      state.lastEvent = note;
      state.logs.unshift(note);
      if (cur.tokens.every((t) => t === 56)) { state.status = 'finished'; state.winner = cur.name; }
    }
    if (state.status === 'playing' && die !== 6) state.turnIdx = (state.turnIdx + 1) % state.players.length;
  } else if (state.gameType === 'monopoli') {
    if (state.pendingBuy) {
      const tile = state.tiles[state.pendingBuy.tileIdx];
      if (action === 'buy') {
        if (cur.money >= tile.price) { cur.money -= tile.price; tile.ownerId = cur.id; state.lastEvent = `${cur.name} beli ${tile.name}!`; }
      } else if (action === 'skip') {
        state.lastEvent = `${cur.name} skip ${tile.name}.`;
      } else throw new Error('Pilih beli atau skip.');
      state.logs.unshift(state.lastEvent);
      state.pendingBuy = null;
      advanceTurnAlive(state);
    } else if (action === 'roll') {
      const die = rollDie() + rollDie();
      state.lastDie = die;
      if (cur.jailTurns > 0) {
        cur.jailTurns -= 1;
        state.lastEvent = `${cur.name} di Penjara.`;
        advanceTurnAlive(state);
      } else {
        const prev = cur.pos;
        const next = (prev + die) % state.tiles.length;
        if (next < prev) cur.money += 200;
        cur.pos = next;
        const tile = state.tiles[next];
        let awaiting = false;
        let note = `${cur.name} lempar ${die} → ${tile.name}`;
        if (tile.type === 'prop') {
          if (!tile.ownerId && cur.money >= tile.price) {
            state.pendingBuy = { playerId: cur.id, tileIdx: next };
            awaiting = true;
            note += ` (bisa dibeli Rp${tile.price})`;
          } else if (tile.ownerId && tile.ownerId !== cur.id) {
            const owner = state.players.find((p) => p.id === tile.ownerId);
            if (owner) { cur.money -= tile.rent; owner.money += tile.rent; note += ` (bayar sewa Rp${tile.rent})`; }
          }
        } else if (tile.type === 'tax') {
          const tax = tile.name === 'Pajak II' ? 120 : 100;
          cur.money -= tax;
          state.freePot += tax;
          note += ` (pajak Rp${tax})`;
        } else if (tile.type === 'parking') {
          cur.money += state.freePot;
          state.freePot = 0;
        } else if (tile.type === 'gotojail') {
          cur.pos = 5;
          cur.jailTurns = 1;
        } else if (tile.type === 'chance') {
          const card = pickRandom(CHANCE_CARDS);
          cur.money += card.delta;
          if (card.toPot) state.freePot += Math.abs(card.delta);
          note += ` · ${card.text}`;
        }
        if (cur.money <= 0) cur.bankrupt = true;
        state.lastEvent = note;
        state.logs.unshift(note);
        const alive = state.players.filter((p) => !p.bankrupt);
        if (alive.length === 1) { state.status = 'finished'; state.winner = alive[0].name; }
        else if (!awaiting) advanceTurnAlive(state);
      }
    }
  } else if (state.gameType === 'uno') {
    if (action === 'draw_card') {
      const dc = drawUnoCard(state);
      if (dc) cur.hand.push(dc);
      state.lastEvent = `${cur.name} ambil 1 kartu.`;
      state.logs.unshift(state.lastEvent);
      const n = state.players.length;
      state.turnIdx = ((state.turnIdx + state.dir) % n + n) % n;
    } else if (action === 'play_card') {
      playUnoCardInState(state, cur, Number(payload.cardIdx), String(payload.color || 'R').toUpperCase());
    } else {
      throw new Error('Aksi UNO tidak valid.');
    }
  } else if (state.gameType === 'poker') {
    if (!Array.isArray(state.actedThisRound)) state.actedThisRound = [];
    const toCall = Math.max(0, state.currentBet - (cur.bet || 0));
    if (action === 'check') {
      if (toCall > 0) throw new Error(`Harus call ${toCall} chip atau fold.`);
      state.logs.unshift(`${cur.name} Check`);
    } else if (action === 'call') {
      const pay = Math.min(toCall, cur.chips);
      cur.chips -= pay;
      cur.bet = (cur.bet || 0) + pay;
      state.pot += pay;
      if (cur.chips === 0) cur.allIn = true;
      state.logs.unshift(`${cur.name} Call ${pay}`);
    } else if (action === 'raise') {
      const amt = Math.max(10, Math.round(Number(payload.amount) || 20));
      const total = Math.min(cur.chips, toCall + amt);
      cur.chips -= total;
      cur.bet = (cur.bet || 0) + total;
      state.currentBet = cur.bet;
      state.pot += total;
      if (cur.chips === 0) cur.allIn = true;
      state.actedThisRound = [cur.id];
      state.logs.unshift(`${cur.name} Raise +${amt}`);
    } else if (action === 'allin') {
      const pay = cur.chips;
      cur.chips = 0;
      cur.bet = (cur.bet || 0) + pay;
      state.pot += pay;
      cur.allIn = true;
      if (cur.bet > state.currentBet) { state.currentBet = cur.bet; state.actedThisRound = [cur.id]; }
      state.logs.unshift(`${cur.name} All-In ${pay}`);
    } else if (action === 'fold') {
      cur.folded = true;
      state.logs.unshift(`${cur.name} Fold`);
    }
    if (action !== 'raise' && !state.actedThisRound.includes(cur.id)) state.actedThisRound.push(cur.id);
    checkPokerAdvance(state);
  }

  state.logs = (state.logs || []).slice(0, 20);
  if (state.status === 'playing' && !state.pendingBuy) {
    runClassicBotTurns(state);
  }
  return state;
}

/**
 * Strip private deck & opponents' hands for UNO/Poker so web multiplayer stays fair.
 */
function sanitizeGameStateForViewer(state, viewerId = '') {
  if (!state) return state;
  if (state.gameType !== 'uno' && state.gameType !== 'poker') {
    return state;
  }
  const clone = JSON.parse(JSON.stringify(state));
  const vid = normId(viewerId);
  const revealAll = state.status === 'finished';

  if (Array.isArray(clone.players)) {
    clone.players = clone.players.map((p) => {
      const isMe = vid && (normId(p.id) === vid || normId(p.name) === vid);
      const handCount = Array.isArray(p.hand) ? p.hand.length : 0;
      if (revealAll || isMe || (state.players.filter((x) => !x.isBot).length === 1 && !p.isBot)) {
        return { ...p, handCount };
      }
      return { ...p, hand: [], handCount };
    });
  }
  // Never leak remaining draw deck to browsers
  delete clone.deck;
  return clone;
}

module.exports = {
  VALID_GAMES,
  GAME_LABELS,
  TIME_CONTROLS,
  PLAYER_COLORS,
  UNO_COLOR_ID,
  normalizeGameType,
  buildDefaultGameState,
  applyGameAction,
  sanitizeGameStateForViewer,
  deductChessClock,
  chooseAiChessMove,
};
