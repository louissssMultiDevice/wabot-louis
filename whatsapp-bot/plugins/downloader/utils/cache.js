'use strict';

/**
 * cache.js — Bounded in-memory TTL cache for downloader METADATA ONLY.
 * Media binaries/buffers are NEVER stored permanently in cache.
 */

const MAX_ENTRIES = 150;
const store = new Map();

function pruneExpired() {
  const now = Date.now();
  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt <= now) {
      store.delete(key);
    }
  }
}

function get(key) {
  pruneExpired();
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  return entry.value;
}

function set(key, value, ttlMs = 5 * 60_000) {
  pruneExpired();
  if (store.size >= MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) store.delete(oldestKey);
  }
  store.set(key, {
    value,
    expiresAt: Date.now() + Math.max(1000, Number(ttlMs) || 300_000),
  });
}

function clear() {
  store.clear();
}

module.exports = {
  get,
  set,
  clear,
  pruneExpired,
};
