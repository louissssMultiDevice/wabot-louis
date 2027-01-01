'use strict';

const fs = require('fs');
const path = require('path');
const { MAIN_OWNER } = require('../settings');
const config = require('../config');
const { normalizePhone } = require('../lib/helpers');

const DB_DIR = config.paths.database;

const DEFAULT_SCHEMAS = {
  users: [],
  groups: [],
  owners: [
    {
      name: MAIN_OWNER.name,
      number: MAIN_OWNER.number,
      status: MAIN_OWNER.status,
      role: MAIN_OWNER.role,
      protected: true,
      addedBy: 'SYSTEM',
      addedAt: new Date().toISOString(),
    },
  ],
  premium: [],
  products: [],
  orders: [],
  transactions: [],
  reminders: [],
  promotions: [],
  vouchers: [],
  faq: [],
  qris: [],
  calendar: [],
  polls: [],
  afk: [],
  group_stats: [],
  quotes: [],
  quote_favorites: [],
  quote_history: [],
  confess: [],
  panel_users: [],
  panel_servers: [],
  schedules: [],
  capsules: [],
  wrapped_stats: [],
  split_bills: [],
  lore: [],
  arisan: [],
  awards: [],
  tournaments: [],
  stories: [],
  memories: [],
  web_sessions: [],
  settings: {
    prefix: '.',
    mode: 'public',
    autoRead: true,
    autoReplyFaq: true,
    antiSpam: true,
    ambientMode: true,
    autoVnSummary: true,
    voicePersona: 'Kore',
    handleSelfMessages: true,
    pairingNumber: '',
    stickerPackname: 'Sticker By',
    stickerAuthor: 'Neara Bot',
    welcomeMessage: 'Selamat datang di *{group}*! Ketik `.menu` untuk melihat layanan Neara Bot.',
    ai: {
      enabled: true,
      displayName: 'Neara',
      model: 'gemini-helium',
      thinkingLevel: 'low',
      personaPreset: 'friendly',
      systemInstruction:
        'Kamu adalah Neara (Neara Bot — Dekat Meski Jauh), asisten WhatsApp ramah berbahasa Indonesia yang ringkas, jelas, dan membantu. Gunakan format WhatsApp yang rapi (*tebal* seperlunya) tanpa markdown berlebihan.',
      totalRequests: 0,
      lastUsedAt: null,
      lastModel: 'gemini-helium',
      lastLatencyMs: null,
      lastStatus: 'siap',
      updatedAt: null,
    },
    disabledPlugins: [],
    bannedNumbers: [],
    stats: {
      totalCommands: 0,
      startedAt: new Date().toISOString(),
    },
  },
};

const BACKUP_COLLECTIONS = new Set(['panel_users', 'panel_servers', 'owners', 'settings', 'groups']);

class Database {
  constructor(dbDir = DB_DIR) {
    this.dbDir = dbDir;
    this.cache = new Map();
    this.fileStats = new Map();
    this.initialized = false;
  }

  init() {
    if (!fs.existsSync(this.dbDir)) {
      fs.mkdirSync(this.dbDir, { recursive: true });
    }
    for (const [name, fallback] of Object.entries(DEFAULT_SCHEMAS)) {
      this._ensureFile(name, fallback);
    }
    this._enforceMainOwner();
    this.initialized = true;
    return this;
  }

  _filePath(collection) {
    const safeName = String(collection || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeName) throw new Error('Nama koleksi database tidak valid.');
    const resolved = path.resolve(this.dbDir, `${safeName}.json`);
    if (!resolved.startsWith(path.resolve(this.dbDir) + path.sep)) {
      throw new Error('Akses path database ditolak.');
    }
    return resolved;
  }

  _backupPath(filePath) {
    return `${filePath}.bak`;
  }

  _statSig(filePath) {
    try {
      const s = fs.statSync(filePath);
      return `${s.mtimeMs}:${s.size}:${s.ino}`;
    } catch {
      return null;
    }
  }

  _tryReadJsonFile(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  }

  _fsyncDir(dirPath) {
    let dirFd;
    try {
      dirFd = fs.openSync(dirPath, 'r');
      fs.fsyncSync(dirFd);
    } catch {
      // Best-effort: some filesystems do not support fsync on directory descriptors
    } finally {
      if (dirFd !== undefined) {
        try {
          fs.closeSync(dirFd);
        } catch {
          // Ignore close errors
        }
      }
    }
  }

  _tryRecoverFromBackup(collection, file) {
    const bak = this._backupPath(file);
    if (!fs.existsSync(bak)) return { recovered: false, data: null };
    try {
      const parsed = this._tryReadJsonFile(bak);
      console.warn(`[DB] Memulihkan koleksi "${collection}" dari file cadangan ${path.basename(bak)}.`);
      this._writeAtomic(file, parsed, { backup: false });
      this.cache.set(collection, structuredClone(parsed));
      this.fileStats.set(collection, this._statSig(file));
      return { recovered: true, data: parsed };
    } catch {
      return { recovered: false, data: null };
    }
  }

  _ensureFile(collection, fallback) {
    if (!fs.existsSync(this.dbDir)) {
      fs.mkdirSync(this.dbDir, { recursive: true });
    }
    const file = this._filePath(collection);
    const useBackup = BACKUP_COLLECTIONS.has(collection);
    if (!fs.existsSync(file)) {
      const recovered = this._tryRecoverFromBackup(collection, file);
      if (recovered.recovered) return;
      this._writeAtomic(file, fallback, { backup: false });
      this.cache.set(collection, structuredClone(fallback));
      this.fileStats.set(collection, this._statSig(file));
      return;
    }

    let parsed;
    let readOk = false;
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        parsed = this._tryReadJsonFile(file);
        readOk = true;
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (readOk) {
      this.cache.set(collection, parsed);
      this.fileStats.set(collection, this._statSig(file));
      if (useBackup) {
        this._syncBackupIfValid(file, parsed);
      }
      return;
    }

    console.warn(`[DB] Gagal membaca "${collection}.json" (${lastErr?.message || 'parse error'}), mencoba backup.`);
    const recovered = this._tryRecoverFromBackup(collection, file);
    if (recovered.recovered) return;
    this._writeAtomic(file, fallback, { backup: false });
    this.cache.set(collection, structuredClone(fallback));
    this.fileStats.set(collection, this._statSig(file));
  }

  _syncBackupIfValid(filePath, data) {
    const bak = this._backupPath(filePath);
    const isNonEmpty = Array.isArray(data)
      ? data.length > 0
      : data && typeof data === 'object' && Object.keys(data).length > 0;
    if (!isNonEmpty && fs.existsSync(bak)) {
      return;
    }
    try {
      const nonce = Math.random().toString(36).slice(2, 8);
      const tmpBak = `${bak}.${process.pid}.${Date.now()}.${nonce}.tmp`;
      const fd = fs.openSync(tmpBak, 'w');
      try {
        fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n', 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpBak, bak);
      this._fsyncDir(path.dirname(bak));
    } catch {
      // Never break primary persistence if backup write fails
    }
  }

  _writeAtomic(filePath, data, { backup = false } = {}) {
    if (!fs.existsSync(this.dbDir)) {
      fs.mkdirSync(this.dbDir, { recursive: true });
    }
    const nonce = Math.random().toString(36).slice(2, 8);
    const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
    const serialized = JSON.stringify(data, null, 2) + '\n';
    const fd = fs.openSync(tmpFile, 'w');
    try {
      fs.writeFileSync(fd, serialized, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, filePath);
    this._fsyncDir(path.dirname(filePath));
    // Sync backup AFTER committing the new primary file so .bak never lags one write behind
    if (backup) {
      this._syncBackupIfValid(filePath, data);
    }
  }

  read(collection) {
    const file = this._filePath(collection);
    const fallback = DEFAULT_SCHEMAS[collection] ?? [];
    let currentSig = this._statSig(file);
    if (currentSig === null && this.cache.has(collection)) {
      currentSig = this._statSig(file);
    }
    if (!this.cache.has(collection) || currentSig === null || this.fileStats.get(collection) !== currentSig) {
      this._ensureFile(collection, fallback);
    }
    return structuredClone(this.cache.get(collection));
  }

  write(collection, data) {
    const file = this._filePath(collection);
    const useBackup = BACKUP_COLLECTIONS.has(collection);
    this._writeAtomic(file, data, { backup: false });
    if (useBackup) {
      this._syncBackupIfValid(file, data);
    }
    this.cache.set(collection, structuredClone(data));
    this.fileStats.set(collection, this._statSig(file));
    if (collection === 'owners') {
      this._enforceMainOwner();
    }
    return this.read(collection);
  }

  reload(collection) {
    if (collection) {
      this.cache.delete(collection);
      this.fileStats.delete(collection);
      return this.read(collection);
    }
    this.cache.clear();
    this.fileStats.clear();
    return this.init();
  }

  /**
   * Main Owner (Handi / 6285800650661) can NEVER be deleted or demoted.
   */
  _enforceMainOwner() {
    const file = this._filePath('owners');
    let owners = [];
    try {
      const parsed = this._tryReadJsonFile(file);
      owners = Array.isArray(parsed) ? parsed : [];
    } catch {
      const recovered = this._tryRecoverFromBackup('owners', file);
      owners = recovered.recovered && Array.isArray(recovered.data) ? recovered.data : [];
    }

    const idx = owners.findIndex((o) => normalizePhone(o.number) === MAIN_OWNER.number);
    const canonical = {
      name: MAIN_OWNER.name,
      number: MAIN_OWNER.number,
      status: MAIN_OWNER.status,
      role: MAIN_OWNER.role,
      protected: true,
      addedBy: 'SYSTEM',
      addedAt: idx >= 0 && owners[idx].addedAt ? owners[idx].addedAt : new Date().toISOString(),
    };

    let changed = false;
    if (idx === -1) {
      owners.unshift(canonical);
      changed = true;
    } else {
      const cur = owners[idx];
      if (
        cur.name !== canonical.name ||
        cur.number !== canonical.number ||
        cur.status !== canonical.status ||
        cur.role !== canonical.role ||
        cur.protected !== true ||
        cur.addedBy !== 'SYSTEM'
      ) {
        owners[idx] = canonical;
        changed = true;
      }
    }

    if (changed) {
      this._writeAtomic(file, owners, { backup: true });
    }
    this.cache.set('owners', structuredClone(owners));
    this.fileStats.set('owners', this._statSig(file));
  }

  // ---- Users ----
  ensureUser(number, name = 'Pengguna') {
    const clean = normalizePhone(number);
    if (!clean) return null;
    const users = this.read('users');
    let user = users.find((u) => u.number === clean);
    const now = new Date().toISOString();
    if (!user) {
      user = {
        number: clean,
        name: name || clean,
        bio: 'Halo, saya pengguna Neara Bot.',
        balance: 1000,
        xp: 0,
        level: 1,
        commandCount: 0,
        gameWins: 0,
        promoOptIn: false,
        lastDaily: null,
        lastWork: null,
        joinedAt: now,
        lastSeen: now,
      };
      users.push(user);
      this.write('users', users);
    } else {
      let changed = false;
      if (name && name !== clean && user.name === clean) {
        user.name = name;
        changed = true;
      }
      user.lastSeen = now;
      changed = true;
      if (changed) this.write('users', users);
    }
    return user;
  }

  updateUser(number, patch) {
    const clean = normalizePhone(number);
    const users = this.read('users');
    const idx = users.findIndex((u) => u.number === clean);
    if (idx === -1) return null;
    users[idx] = { ...users[idx], ...patch, number: clean };
    this.write('users', users);
    return users[idx];
  }

  // ---- Owners ----
  isMainOwner(number) {
    return normalizePhone(number) === MAIN_OWNER.number;
  }

  isOwner(number) {
    const clean = normalizePhone(number);
    if (clean === MAIN_OWNER.number) return true;
    const owners = this.read('owners');
    return owners.some((o) => normalizePhone(o.number) === clean);
  }

  addOwner({ number, name, role = 'Owner', addedBy = MAIN_OWNER.number }) {
    const clean = normalizePhone(number);
    if (!clean || clean.length < 8) {
      throw new Error('Nomor WhatsApp owner tidak valid.');
    }
    if (clean === MAIN_OWNER.number) {
      throw new Error('Nomor tersebut sudah terdaftar sebagai Main Owner.');
    }
    const owners = this.read('owners');
    if (owners.some((o) => normalizePhone(o.number) === clean)) {
      throw new Error(`Nomor ${clean} sudah terdaftar sebagai owner.`);
    }
    const entry = {
      name: String(name || `Owner ${clean.slice(-4)}`).trim(),
      number: clean,
      status: 'Additional Owner',
      role: String(role || 'Administrator').trim(),
      protected: false,
      addedBy: normalizePhone(addedBy),
      addedAt: new Date().toISOString(),
    };
    owners.push(entry);
    this.write('owners', owners);
    return entry;
  }

  removeOwner(number) {
    const clean = normalizePhone(number);
    if (clean === MAIN_OWNER.number) {
      throw new Error(
        `Akses ditolak: Main Owner ${MAIN_OWNER.name} (${MAIN_OWNER.number}) dilindungi dan tidak dapat dihapus atau diturunkan statusnya.`
      );
    }
    const owners = this.read('owners');
    const target = owners.find((o) => normalizePhone(o.number) === clean);
    if (!target) {
      throw new Error(`Nomor ${clean} tidak ditemukan di daftar owner.`);
    }
    if (target.protected) {
      throw new Error('Akun owner ini dilindungi sistem dan tidak dapat dihapus.');
    }
    const filtered = owners.filter((o) => normalizePhone(o.number) !== clean);
    this.write('owners', filtered);
    return target;
  }

  // ---- Premium ----
  isPremium(number) {
    const clean = normalizePhone(number);
    if (this.isOwner(clean)) return true;
    const list = this.read('premium');
    const entry = list.find((p) => normalizePhone(p.number) === clean);
    if (!entry) return false;
    if (entry.expiresAt && new Date(entry.expiresAt).getTime() < Date.now()) {
      return false;
    }
    return true;
  }

  // ---- Groups ----
  ensureGroup(groupId, name = 'Grup WhatsApp') {
    const cleanId = String(groupId || '').trim();
    if (!cleanId) return null;
    const cleanLower = cleanId.toLowerCase();
    const groups = this.read('groups');
    let grp = groups.find((g) => String(g?.id || '').trim().toLowerCase() === cleanLower);
    if (!grp) {
      grp = {
        id: cleanId,
        name,
        welcome: true,
        goodbye: true,
        botEnabled: true,
        antilink: false,
        antispam: true,
        muted: false,
        createdAt: new Date().toISOString(),
      };
      groups.push(grp);
      this.write('groups', groups);
    } else if (name && name !== 'Grup WhatsApp' && grp.name !== name) {
      grp.name = name;
      grp.updatedAt = new Date().toISOString();
      this.write('groups', groups);
    }
    return grp;
  }

  updateGroup(groupId, patch, fallbackName = 'Grup WhatsApp') {
    const cleanId = String(groupId || '').trim();
    if (!cleanId) return null;
    const cleanLower = cleanId.toLowerCase();
    const groups = this.read('groups');
    const now = new Date().toISOString();
    const idx = groups.findIndex((g) => String(g?.id || '').trim().toLowerCase() === cleanLower);
    if (idx === -1) {
      const created = {
        id: cleanId,
        name: fallbackName || 'Grup WhatsApp',
        welcome: true,
        goodbye: true,
        botEnabled: true,
        antilink: false,
        antispam: true,
        muted: false,
        createdAt: now,
        ...patch,
        updatedAt: now,
      };
      groups.push(created);
      this.write('groups', groups);
      return created;
    }
    groups[idx] = { ...groups[idx], ...patch, updatedAt: now };
    this.write('groups', groups);
    return groups[idx];
  }

  // ---- Settings ----
  getSettings() {
    const raw = this.read('settings');
    return {
      ...DEFAULT_SCHEMAS.settings,
      ...raw,
      ai: {
        ...DEFAULT_SCHEMAS.settings.ai,
        ...(raw?.ai && typeof raw.ai === 'object' ? raw.ai : {}),
      },
    };
  }

  updateSettings(patch) {
    const current = this.getSettings();
    const updated = {
      ...current,
      ...patch,
      ai: patch?.ai
        ? { ...DEFAULT_SCHEMAS.settings.ai, ...(current.ai || {}), ...patch.ai }
        : current.ai,
    };
    return this.write('settings', updated);
  }

  incrementCommandStat() {
    const current = this.read('settings');
    const stats = current.stats || { totalCommands: 0, startedAt: new Date().toISOString() };
    stats.totalCommands = (stats.totalCommands || 0) + 1;
    current.stats = stats;
    this.write('settings', current);
  }

  // ---- Banned check ----
  isBanned(number) {
    const clean = normalizePhone(number);
    if (this.isOwner(clean)) return false;
    const s = this.getSettings();
    return Array.isArray(s.bannedNumbers) && s.bannedNumbers.includes(clean);
  }
}

const db = new Database();

module.exports = db;
module.exports.Database = Database;
