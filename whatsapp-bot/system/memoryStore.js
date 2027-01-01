'use strict';

/**
 * memoryStore.js — Isolated Long-Term Memory Vault per User & Group
 * Supports explicit saving (.ingat / ambient "ingat ya..."), recall injection for .ai/.ngobrolvn,
 * deletion (.lupakan), and Web Control Deck CRUD.
 */

const crypto = require('crypto');
const db = require('../database/db');

const MAX_MEMORIES_PER_SCOPE = 40;
const MAX_CONTENT_LEN = 320;

function makeMemoryId() {
  return `MEM-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function getScopeKey({ chatId, senderNumber, isGroup, forceScope = null }) {
  if (forceScope === 'group' && chatId) return `group:${String(chatId).trim()}`;
  if (forceScope === 'user' && senderNumber) return `user:${String(senderNumber).trim()}`;
  if (isGroup && chatId) return `group:${String(chatId).trim()}`;
  return `user:${String(senderNumber || chatId || 'global').trim()}`;
}

function listMemories({ scope = null, search = '' } = {}) {
  const rows = Array.isArray(db.read('memories')) ? db.read('memories') : [];
  const q = String(search || '').trim().toLowerCase();
  return rows
    .filter((m) => {
      if (!m) return false;
      if (scope && m.scope !== scope) return false;
      if (q) {
        const hay = `${m.id} ${m.content} ${m.authorName || ''} ${m.scope} ${m.tag || ''}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function addMemory({ scope, content, authorNumber = '', authorName = 'Pengguna', tag = 'note', source = 'command' }) {
  const cleanScope = String(scope || '').trim();
  const cleanContent = String(content || '').trim().replace(/\s+/g, ' ').slice(0, MAX_CONTENT_LEN);
  if (!cleanScope) throw new Error('Scope memori tidak valid.');
  if (cleanContent.length < 3) throw new Error('Isi memori minimal 3 karakter.');

  const rows = Array.isArray(db.read('memories')) ? db.read('memories') : [];
  // Avoid exact duplicate in same scope
  const existing = rows.find(
    (m) => m && m.scope === cleanScope && String(m.content || '').toLowerCase() === cleanContent.toLowerCase()
  );
  if (existing) {
    existing.updatedAt = new Date().toISOString();
    db.write('memories', rows);
    return { entry: existing, duplicated: true };
  }

  const now = new Date().toISOString();
  const entry = {
    id: makeMemoryId(),
    scope: cleanScope,
    scopeType: cleanScope.startsWith('group:') ? 'group' : 'user',
    content: cleanContent,
    tag: String(tag || 'note').slice(0, 24),
    source: String(source || 'command').slice(0, 24),
    authorNumber: String(authorNumber || ''),
    authorName: String(authorName || 'Pengguna').slice(0, 60),
    createdAt: now,
    updatedAt: now,
  };

  rows.unshift(entry);
  // Keep each scope bounded to MAX_MEMORIES_PER_SCOPE
  const scopedCount = {};
  const trimmed = rows.filter((r) => {
    if (!r || !r.scope) return false;
    scopedCount[r.scope] = (scopedCount[r.scope] || 0) + 1;
    return scopedCount[r.scope] <= MAX_MEMORIES_PER_SCOPE;
  });

  db.write('memories', trimmed);
  return { entry, duplicated: false };
}

function deleteMemory(idOrAll, scope = null) {
  const rows = Array.isArray(db.read('memories')) ? db.read('memories') : [];
  const target = String(idOrAll || '').trim();
  if (!target) throw new Error('ID memori wajib diisi.');

  if (target.toLowerCase() === 'all' && scope) {
    const remaining = rows.filter((m) => m && m.scope !== scope);
    const removed = rows.length - remaining.length;
    db.write('memories', remaining);
    return { removedCount: removed };
  }

  const upper = target.toUpperCase();
  const idx = rows.findIndex(
    (m) => m && String(m.id || '').toUpperCase() === upper && (!scope || m.scope === scope)
  );
  if (idx === -1) return { removedCount: 0, entry: null };
  const [entry] = rows.splice(idx, 1);
  db.write('memories', rows);
  return { removedCount: 1, entry };
}

/**
 * Formats relevant user + group memories into a concise system-instruction block
 * so .ai and .ngobrolvn feel continuously aware without leaking across unrelated chats.
 */
function buildMemoryContextBlock({ chatId, senderNumber, isGroup, limit = 10 }) {
  const userScope = `user:${String(senderNumber || '').trim()}`;
  const groupScope = isGroup && chatId ? `group:${String(chatId).trim()}` : null;
  const rows = Array.isArray(db.read('memories')) ? db.read('memories') : [];

  const relevant = [];
  for (const r of rows) {
    if (!r || !r.content) continue;
    if (r.scope === userScope) relevant.push({ ...r, label: 'Pribadi' });
    else if (groupScope && r.scope === groupScope) relevant.push({ ...r, label: 'Grup' });
    if (relevant.length >= limit) break;
  }

  if (relevant.length === 0) return '';
  const lines = relevant.map((m) => `- [${m.label} · ${m.id}] ${m.content}`);
  return (
    `\n\nMemori jangka panjang yang tersimpan (gunakan secara natural jika relevan, jangan sebut ID kecuali diminta):\n` +
    lines.join('\n')
  );
}

/**
 * Detects natural ambient memory phrases (Indonesian) without requiring a prefix.
 */
function detectNaturalMemoryPhrase(text) {
  const trimmed = String(text || '').trim();
  if (trimmed.length < 10 || trimmed.length > 340) return null;
  const patterns = [
    /^(?:neara[,\s]+)?(?:tolong\s+)?ingat(?:\s+ya|\s+baik-baik|\s+dong)?[:\s,]+(.+)$/i,
    /^(?:neara[,\s]+)?(?:tolong\s+)?catat(?:\s+ya|\s+ini|\s+dong)?[:\s,]+(.+)$/i,
    /^(?:neara[,\s]+)?jangan\s+lupa(?:\s+ya)?[:\s,]+(.+)$/i,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m && m[1] && m[1].trim().length >= 4) {
      return m[1].trim().replace(/[.!?]+$/, '');
    }
  }
  return null;
}

module.exports = {
  getScopeKey,
  listMemories,
  addMemory,
  deleteMemory,
  buildMemoryContextBlock,
  detectNaturalMemoryPhrase,
};
