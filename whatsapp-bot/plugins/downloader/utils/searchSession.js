'use strict';

/**
 * utils/searchSession.js — Short-lived per-user search result session store
 * Powers numeric reply selection (1..10) after .pin <query> or .tiktok <query> / .ttsearch <query>
 */

const SESSION_TTL_MS = 10 * 60_000; // 10 minutes
const MAX_SESSIONS = 200;

const sessions = new Map();

function buildKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function pruneExpired() {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (!entry || now > entry.expiresAt) {
      sessions.delete(key);
    }
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest) sessions.delete(oldest);
    else break;
  }
}

function setSession(chatId, senderNumber, data) {
  pruneExpired();
  const key = buildKey(chatId, senderNumber);
  const now = Date.now();
  sessions.set(key, {
    ...data,
    createdAt: now,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

function getSession(chatId, senderNumber) {
  const key = buildKey(chatId, senderNumber);
  const entry = sessions.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    sessions.delete(key);
    return null;
  }
  return entry;
}

function updateSession(chatId, senderNumber, patch) {
  const existing = getSession(chatId, senderNumber);
  if (!existing) return null;
  const now = Date.now();
  const updated = {
    ...existing,
    ...patch,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(buildKey(chatId, senderNumber), updated);
  return updated;
}

function hasActiveSession(chatId, senderNumber) {
  return Boolean(getSession(chatId, senderNumber));
}

function clearSession(chatId, senderNumber) {
  sessions.delete(buildKey(chatId, senderNumber));
}

/**
 * Parse a reply text into either:
 * - { action: 'select', index: 0..9 }
 * - { action: 'more' }
 * - { action: 'cancel' }
 * - null (not meant for the search session)
 */
function parseSelectionInput(text, itemCount) {
  const trimmed = String(text || '').trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === 'batal' || trimmed === 'cancel' || trimmed === '0') {
    return { action: 'cancel' };
  }
  if (['lainnya', 'lagi', 'more', 'next', 'lanjut', 'selanjutnya'].includes(trimmed)) {
    return { action: 'more' };
  }
  const match = trimmed.match(/^(\d{1,2})$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isInteger(num) || num < 1 || num > itemCount) {
    return null;
  }
  return { action: 'select', index: num - 1 };
}

function getSessionUpdatedAt(chatId, senderNumber) {
  return getSession(chatId, senderNumber)?.updatedAt || 0;
}

module.exports = {
  setSession,
  updateSession,
  getSession,
  hasActiveSession,
  getSessionUpdatedAt,
  clearSession,
  parseSelectionInput,
};
