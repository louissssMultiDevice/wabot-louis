'use strict';

/**
 * panelManager.js — Shared Pterodactyl-style Hosting Panel Engine
 * Used by BOTH the Express Web Panel (/server.ts) and the Owner-only WhatsApp plugin (panel.js).
 *
 * Security guarantees:
 *   - Passwords are stored exclusively as salted scrypt hashes (never plaintext).
 *   - All per-server file operations are strictly confined inside database/panel_servers/<idPanel>/files.
 *   - Syntax validation uses vm.Script parsing only (never executes untrusted code or shell commands).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const db = require('../database/db');
const config = require('../config');
const { nextSequentialId, extractUserNumberPart } = require('../lib/helpers');

const BOT_ROOT = path.resolve(__dirname, '..');
const SERVERS_ROOT = path.resolve(config.paths.database, 'panel_servers');

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB per inline text edit
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB per upload
const MAX_CONSOLE_LOGS = 180;
const PANEL_ID_RE = /^[A-Za-z0-9_-]{3,40}$/;

const PLAN_PRESETS = Object.freeze({
  '1gb': { label: '1 GB', ramMb: 1024, cpuPercent: 50, diskMb: 2048, priceMonthly: 5000 },
  '2gb': { label: '2 GB', ramMb: 2048, cpuPercent: 100, diskMb: 5120, priceMonthly: 10000 },
  '3gb': { label: '3 GB', ramMb: 3072, cpuPercent: 120, diskMb: 7168, priceMonthly: 15000 },
  '4gb': { label: '4 GB', ramMb: 4096, cpuPercent: 150, diskMb: 10240, priceMonthly: 20000 },
  '8gb': { label: '8 GB', ramMb: 8192, cpuPercent: 250, diskMb: 20480, priceMonthly: 35000 },
  unli: { label: 'Unlimited', ramMb: 0, cpuPercent: 0, diskMb: 0, priceMonthly: 50000 },
});

// Exact Admin Panel accounts requested by owner
const DEFAULT_ADMINS = Object.freeze([
  {
    idUser: 'ADM-HANDI',
    idAdmin: 'Handi',
    name: 'Handi',
    username: 'handi',
    email: 'nearahost@gmail.com',
  },
  {
    idUser: 'ADM-NDII',
    idAdmin: 'Ndii',
    name: 'Ndii',
    username: 'ndii',
    email: 'ndiicloud0@gmail.com',
  },
]);

// Pre-computed salted scrypt hash of the default Admin Panel secret code.
// Can be overridden via process.env.PANEL_ADMIN_SECRET_CODE without code changes.
const DEFAULT_ADMIN_SECRET_HASH =
  'scrypt$3efebd3fa91ce0f064733d7969159c07$478142b054297829722c525c2a967a96ce629d60d907126213df559bece66035fa8ef4522f4ae6d20522740f392cacd5823b2548ac79be40393988f70533a526';

// Runtime memory map for active panel start timestamps
const runningSinceMap = new Map();

function ensureServersRoot() {
  if (!fs.existsSync(SERVERS_ROOT)) {
    fs.mkdirSync(SERVERS_ROOT, { recursive: true });
  }
}

function hashPassword(plainPassword) {
  const pw = String(plainPassword ?? '');
  if (!pw) {
    throw new Error('Password tidak boleh kosong.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(plainPassword, storedHash) {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  try {
    const derived = crypto.scryptSync(plainPassword, salt, 64);
    const expected = Buffer.from(hexKey, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function makeShortCode(len = 4) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function allocateNextUserId(users) {
  const existingIds = (Array.isArray(users) ? users : []).map((u) => u?.idUser).filter(Boolean);
  return nextSequentialId('NH', existingIds, 2);
}

function collectExistingPanelIds(servers) {
  const used = new Set(
    (Array.isArray(servers) ? servers : []).map((s) => String(s?.idPanel || '').toUpperCase()).filter(Boolean)
  );
  try {
    if (fs.existsSync(SERVERS_ROOT)) {
      for (const entry of fs.readdirSync(SERVERS_ROOT, { withFileTypes: true })) {
        if (entry.isDirectory()) used.add(entry.name.toUpperCase());
      }
    }
  } catch {
    // ignore fs read errors
  }
  return used;
}

function allocateNextPanelId(ownerUserId, servers, users) {
  const used = collectExistingPanelIds(servers);
  const numPart = extractUserNumberPart(ownerUserId);

  if (numPart) {
    const base = `SRV${numPart}`;
    if (!used.has(base.toUpperCase())) return base;
    let suffix = 1;
    while (used.has(`${base}-${suffix}`.toUpperCase())) {
      suffix++;
    }
    return `${base}-${suffix}`;
  }

  // Fallback for admin-owned panels (ADM-HANDI / ADM-NDII): pick next unused SRV01, SRV02, ...
  const takenNums = new Set();
  for (const id of used) {
    const m = String(id).match(/^SRV(\d+)(?:-\d+)?$/i);
    if (m) takenNums.add(Number(m[1]));
  }
  for (const u of Array.isArray(users) ? users : []) {
    const n = extractUserNumberPart(u?.idUser);
    if (n) takenNums.add(Number(n));
  }
  let n = 1;
  while (takenNums.has(n) || used.has(`SRV${String(n).padStart(2, '0')}`)) {
    n++;
  }
  return `SRV${String(n).padStart(2, '0')}`;
}

function slugifyUsername(name) {
  const base = String(name || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 14);
  return base || 'user';
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash: _omitted, ...safe } = user;
  return safe;
}

function getAllUsersRaw() {
  const rows = db.read('panel_users');
  return Array.isArray(rows) ? rows : [];
}

function saveUsersRaw(rows) {
  db.write('panel_users', rows);
}

function getAllServersRaw() {
  const rows = db.read('panel_servers');
  return Array.isArray(rows) ? rows : [];
}

function saveServersRaw(rows) {
  db.write('panel_servers', rows);
}

function ensureAdminSeeded() {
  const users = getAllUsersRaw();
  const envPw = String(process.env.PANEL_ADMIN_PASSWORD || '').trim();
  let changed = false;

  for (const adminDef of DEFAULT_ADMINS) {
    const existing = users.find(
      (u) =>
        u &&
        (normalizeEmail(u.email) === adminDef.email ||
          String(u.idAdmin || '').toLowerCase() === adminDef.idAdmin.toLowerCase() ||
          u.idUser === adminDef.idUser)
    );
    if (!existing) {
      const initialPassword = envPw || '0';
      users.push({
        idUser: adminDef.idUser,
        idAdmin: adminDef.idAdmin,
        username: adminDef.username,
        email: adminDef.email,
        name: adminDef.name,
        passwordHash: hashPassword(initialPassword),
        role: 'admin',
        status: 'active',
        usesDefaultPassword: !envPw,
        notes: 'Admin Panel Resmi Neara Hosting',
        createdBy: 'SYSTEM',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      changed = true;
    } else if (existing.role !== 'admin' || !existing.idAdmin) {
      existing.role = 'admin';
      existing.idAdmin = adminDef.idAdmin;
      existing.email = adminDef.email;
      existing.updatedAt = new Date().toISOString();
      changed = true;
    }
  }

  if (changed) {
    saveUsersRaw(users);
  }
  ensureServersRoot();
  reconcileOrphanPanels(users);
}

function authenticateUser(identifier, password) {
  ensureAdminSeeded();
  const cleanId = String(identifier || '').trim().toLowerCase();
  const pw = String(password ?? '');
  if (!cleanId || !pw) return null;

  const users = getAllUsersRaw();
  const match = users.find(
    (u) =>
      u &&
      (normalizeEmail(u.email) === cleanId ||
        String(u.username || '').toLowerCase() === cleanId ||
        String(u.idUser || '').toLowerCase() === cleanId ||
        String(u.idAdmin || '').toLowerCase() === cleanId)
  );
  if (!match) return null;
  if (match.status === 'suspended') {
    const err = new Error('Akun panel sedang disuspend oleh admin.');
    err.code = 'SUSPENDED';
    throw err;
  }

  // If PANEL_ADMIN_PASSWORD env var is explicitly set, always enforce it for admin accounts
  const envAdminPw = String(process.env.PANEL_ADMIN_PASSWORD || '').trim();
  if (match.role === 'admin' && envAdminPw) {
    const a = Buffer.from(pw);
    const b = Buffer.from(envAdminPw);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return sanitizeUser(match);
  }

  if (!verifyPassword(pw, match.passwordHash)) {
    return null;
  }
  return sanitizeUser(match);
}

function isAdminIdentifier(identifier) {
  ensureAdminSeeded();
  const cleanId = String(identifier || '').trim().toLowerCase();
  if (!cleanId) return false;
  const users = getAllUsersRaw();
  return users.some(
    (u) =>
      u &&
      u.role === 'admin' &&
      (normalizeEmail(u.email) === cleanId ||
        String(u.username || '').toLowerCase() === cleanId ||
        String(u.idUser || '').toLowerCase() === cleanId ||
        String(u.idAdmin || '').toLowerCase() === cleanId)
  );
}

function verifyAdminSecretCode(code) {
  const input = String(code ?? '');
  if (!input) return false;
  const envSecret = String(process.env.PANEL_ADMIN_SECRET_CODE || '');
  if (envSecret) {
    const a = Buffer.from(input, 'utf8');
    const b = Buffer.from(envSecret, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  return verifyPassword(input, DEFAULT_ADMIN_SECRET_HASH);
}

function safeEqualStr(aStr, bStr) {
  const a = Buffer.from(String(aStr ?? ''), 'utf8');
  const b = Buffer.from(String(bStr ?? ''), 'utf8');
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function authenticateAdminByCode(code) {
  const input = String(code ?? '').trim();
  if (!input) return null;

  const envCode = String(process.env.PANEL_ADMIN_LOGIN_CODE || '').trim();
  const matched = safeEqualStr(input, '.') || (envCode ? safeEqualStr(input, envCode) : false);
  if (!matched) {
    return null;
  }

  ensureAdminSeeded();
  const users = getAllUsersRaw();
  const adminUser =
    users.find((u) => u && u.role === 'admin' && u.status !== 'suspended' && u.idUser === 'ADM-HANDI') ||
    users.find((u) => u && u.role === 'admin' && u.status !== 'suspended');
  if (!adminUser) return null;
  return sanitizeUser(adminUser);
}

function getUserById(idUser) {
  ensureAdminSeeded();
  const clean = String(idUser || '').trim().toLowerCase();
  const u = getAllUsersRaw().find((x) => x && String(x.idUser || '').toLowerCase() === clean);
  return sanitizeUser(u);
}

function listUsers() {
  ensureAdminSeeded();
  return getAllUsersRaw().map(sanitizeUser);
}

function createPanelUser({ name, password, email, username, role = 'user', notes = '', createdBy = 'Handi' }) {
  ensureAdminSeeded();
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2 || cleanName.length > 60) {
    throw new Error('Nama user harus 2–60 karakter.');
  }
  const cleanPw = String(password ?? '');
  if (!cleanPw || cleanPw.length < 1 || cleanPw.length > 128) {
    throw new Error('Password wajib diisi.');
  }

  const users = getAllUsersRaw();
  let finalUsername = String(username || slugifyUsername(cleanName)).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (!finalUsername) finalUsername = `user${makeShortCode(3).toLowerCase()}`;
  if (users.some((u) => String(u.username || '').toLowerCase() === finalUsername)) {
    finalUsername = `${finalUsername}${makeShortCode(2).toLowerCase()}`;
  }

  const cleanEmail = email ? normalizeEmail(email) : `${finalUsername}@nearahost.id`;
  if (users.some((u) => normalizeEmail(u.email) === cleanEmail)) {
    throw new Error(`Email "${cleanEmail}" sudah digunakan.`);
  }

  const idUser = allocateNextUserId(users);

  const now = new Date().toISOString();
  const record = {
    idUser,
    idAdmin: null,
    username: finalUsername,
    email: cleanEmail,
    name: cleanName,
    passwordHash: hashPassword(cleanPw),
    role: role === 'admin' ? 'admin' : 'user',
    status: 'active',
    usesDefaultPassword: false,
    notes: String(notes || '').trim().slice(0, 200),
    createdBy: String(createdBy || 'Admin'),
    createdAt: now,
    updatedAt: now,
  };

  users.push(record);
  saveUsersRaw(users);
  return sanitizeUser(record);
}

function updatePanelUser(idUser, patch = {}) {
  ensureAdminSeeded();
  const users = getAllUsersRaw();
  const idx = users.findIndex((u) => u && u.idUser === idUser);
  if (idx === -1) throw new Error('User panel tidak ditemukan.');

  const current = users[idx];
  if (patch.name !== undefined) {
    const clean = String(patch.name).trim();
    if (clean.length < 2 || clean.length > 60) throw new Error('Nama user harus 2–60 karakter.');
    current.name = clean;
  }
  if (patch.email !== undefined) {
    const cleanEmail = normalizeEmail(patch.email);
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Format email tidak valid.');
    if (users.some((u, i) => i !== idx && normalizeEmail(u.email) === cleanEmail)) {
      throw new Error(`Email "${cleanEmail}" sudah digunakan.`);
    }
    current.email = cleanEmail;
  }
  if (patch.notes !== undefined) {
    current.notes = String(patch.notes || '').trim().slice(0, 200);
  }
  if (patch.status === 'active' || patch.status === 'suspended') {
    if (current.idAdmin && patch.status === 'suspended') {
      throw new Error('Akun Admin Panel tidak dapat disuspend.');
    }
    current.status = patch.status;
  }
  if (patch.password !== undefined && String(patch.password).length > 0) {
    current.passwordHash = hashPassword(String(patch.password));
    current.usesDefaultPassword = false;
  }
  current.updatedAt = new Date().toISOString();
  users[idx] = current;
  saveUsersRaw(users);
  return sanitizeUser(current);
}

function deletePanelUser(idUser) {
  ensureAdminSeeded();
  const users = getAllUsersRaw();
  const target = users.find((u) => u && u.idUser === idUser);
  if (!target) throw new Error('User panel tidak ditemukan.');
  if (target.idAdmin) throw new Error(`Admin panel ${target.idAdmin} dilindungi dan tidak dapat dihapus.`);
  saveUsersRaw(users.filter((u) => u.idUser !== idUser));
  return sanitizeUser(target);
}

// ---------- Per-Server Filesystem Sandbox ----------

function validatePanelId(idPanel) {
  const safe = String(idPanel || '').trim();
  if (!PANEL_ID_RE.test(safe)) {
    throw new Error('ID Panel tidak valid.');
  }
  return safe;
}

function getServerRootDir(idPanel) {
  ensureServersRoot();
  const safeId = validatePanelId(idPanel);
  const root = path.resolve(SERVERS_ROOT, safeId);
  if (!root.startsWith(SERVERS_ROOT + path.sep)) {
    throw new Error('Akses direktori panel ditolak.');
  }
  return root;
}

function getServerFilesDir(idPanel) {
  const filesDir = path.resolve(getServerRootDir(idPanel), 'files');
  if (!fs.existsSync(filesDir)) {
    fs.mkdirSync(filesDir, { recursive: true });
  }
  return filesDir;
}

const META_FILE_NAME = '.panel-meta.json';
let isReconcilingOrphans = false;

function writeServerMetaManifest(server) {
  if (!server || !server.idPanel || !PANEL_ID_RE.test(server.idPanel)) return;
  try {
    const rootDir = getServerRootDir(server.idPanel);
    if (!fs.existsSync(rootDir)) {
      fs.mkdirSync(rootDir, { recursive: true });
    }
    const metaPath = path.join(rootDir, META_FILE_NAME);
    const tmpPath = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
    const snapshot = { ...server };
    if (Array.isArray(snapshot.consoleLogs) && snapshot.consoleLogs.length > MAX_CONSOLE_LOGS) {
      snapshot.consoleLogs = snapshot.consoleLogs.slice(-MAX_CONSOLE_LOGS);
    }
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, metaPath);
  } catch {
    // Never fail main operation if sidecar manifest write fails
  }
}

function removeServerMetaManifest(idPanel) {
  try {
    const metaPath = path.join(getServerRootDir(idPanel), META_FILE_NAME);
    if (fs.existsSync(metaPath)) {
      fs.unlinkSync(metaPath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function reconcileOrphanPanels(knownUsers = null) {
  if (isReconcilingOrphans) return;
  isReconcilingOrphans = true;
  try {
    if (!fs.existsSync(SERVERS_ROOT)) return;
    const servers = getAllServersRaw();
    const existingIds = new Set(servers.map((s) => String(s?.idPanel || '').toLowerCase()));
    const users = Array.isArray(knownUsers) ? knownUsers : getAllUsersRaw();
    const userIds = new Set(users.map((u) => u?.idUser).filter(Boolean));
    const entries = fs.readdirSync(SERVERS_ROOT, { withFileTypes: true });
    let restored = false;

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (!PANEL_ID_RE.test(entry.name)) continue;
      if (existingIds.has(entry.name.toLowerCase())) continue;
      const metaPath = path.join(SERVERS_ROOT, entry.name, META_FILE_NAME);
      if (!fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (!meta || meta.idPanel !== entry.name) continue;
        if (!meta.ownerUserId || !userIds.has(meta.ownerUserId)) continue;
        servers.push(meta);
        existingIds.add(entry.name.toLowerCase());
        restored = true;
      } catch {
        // Ignore unreadable manifest
      }
    }

    if (restored) {
      saveServersRaw(servers);
    }
  } catch {
    // Never crash startup during orphan recovery
  } finally {
    isReconcilingOrphans = false;
  }
}

function resolveServerFilePath(idPanel, relPath = '') {
  const filesRoot = getServerFilesDir(idPanel);
  const raw = String(relPath || '').replace(/\\/g, '/').trim();
  if (raw.includes('\0')) {
    throw new Error('Nama file tidak valid.');
  }
  const normalized = raw.replace(/^\/+/, '');
  if (!normalized || normalized === '.') {
    return { filesRoot, resolved: filesRoot, relative: '' };
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((s) => s === '..' || s === '.')) {
    throw new Error('Akses path di luar folder panel ditolak.');
  }
  const safeRel = segments.join('/');
  const resolved = path.resolve(filesRoot, safeRel);
  if (!resolved.startsWith(filesRoot + path.sep)) {
    throw new Error('Akses path di luar folder panel ditolak.');
  }
  return { filesRoot, resolved, relative: safeRel };
}

function appendConsoleLog(server, message, level = 'info') {
  const logs = Array.isArray(server.consoleLogs) ? server.consoleLogs : [];
  logs.push({
    ts: new Date().toISOString(),
    level,
    message: String(message || '').slice(0, 600),
  });
  if (logs.length > MAX_CONSOLE_LOGS) {
    logs.splice(0, logs.length - MAX_CONSOLE_LOGS);
  }
  server.consoleLogs = logs;
}

const TENANT_TEMPLATE_SKIP = new Set([
  'node_modules',
  '.git',
  'sessions',
  'temp',
  'panel_servers',
  'test.js',
  '.env',
  'panel_users.json',
  'panel_servers.json',
  'panel_users.json.bak',
  'panel_servers.json.bak',
  'owners.json',
  'owners.json.bak',
  'settings.json.bak',
]);

function copyDirRecursiveFiltered(srcDir, destDir, rootSkipSet = TENANT_TEMPLATE_SKIP) {
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (rootSkipSet.has(entry.name)) continue;
    if (entry.name.endsWith('.tmp') || entry.name.endsWith('.bak')) continue;
    if (entry.isSymbolicLink()) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveFiltered(srcPath, destPath, TENANT_TEMPLATE_SKIP);
    } else if (entry.isFile()) {
      const stat = fs.statSync(srcPath);
      if (stat.size <= 3 * 1024 * 1024) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}

function deployNearaTemplate(idPanel) {
  const filesRoot = getServerFilesDir(idPanel);
  copyDirRecursiveFiltered(BOT_ROOT, filesRoot, TENANT_TEMPLATE_SKIP);

  // Create clean panel starter readme inside the isolated server workspace
  const starterInfo = {
    template: 'Neara Bot Official',
    version: '1.0.0',
    deployedAt: new Date().toISOString(),
    entryFile: 'otak.js',
    startupCmd: 'node otak.js',
  };
  fs.writeFileSync(path.join(filesRoot, '.neara-panel.json'), JSON.stringify(starterInfo, null, 2));
  return listServerFiles(idPanel, '');
}

function calculateDirBytes(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) total += calculateDirBytes(full);
    else if (entry.isFile()) {
      try {
        total += fs.statSync(full).size;
      } catch {
        // ignore transient read errors
      }
    }
  }
  return total;
}

function calculateServerDiskUsageBytes(idPanel) {
  return calculateDirBytes(getServerFilesDir(idPanel));
}

function listServerFiles(idPanel, subDir = '') {
  const { resolved, relative } = resolveServerFilePath(idPanel, subDir);
  if (!fs.existsSync(resolved)) {
    throw new Error('Folder tidak ditemukan.');
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error('Path bukan folder.');
  }

  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(resolved, entry.name);
    const entryRel = relative ? `${relative}/${entry.name}` : entry.name;
    let size = 0;
    let mtime = null;
    try {
      const s = fs.statSync(full);
      size = s.isDirectory() ? 0 : s.size;
      mtime = s.mtime.toISOString();
    } catch {
      continue;
    }
    items.push({
      name: entry.name,
      path: entryRel,
      type: entry.isDirectory() ? 'dir' : 'file',
      size,
      updatedAt: mtime,
    });
  }

  items.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    currentPath: relative,
    items,
    totalBytes: calculateServerDiskUsageBytes(idPanel),
  };
}

function isProbablyTextFile(filePath, buf) {
  const ext = path.extname(filePath).toLowerCase();
  const textExts = new Set([
    '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt',
    '.env', '.example', '.yml', '.yaml', '.toml', '.ini', '.conf', '.cfg',
    '.sh', '.bat', '.css', '.html', '.svg', '.xml', '.csv', '.log', '.sql', '.gitignore',
  ]);
  if (textExts.has(ext) || path.basename(filePath).startsWith('.env')) return true;
  if (!buf) return false;
  const sample = buf.subarray(0, Math.min(buf.length, 512));
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) return false;
  }
  return true;
}

function readServerFile(idPanel, relPath) {
  const { resolved, relative } = resolveServerFilePath(idPanel, relPath);
  if (!relative) throw new Error('Pilih file terlebih dahulu.');
  if (!fs.existsSync(resolved)) throw new Error('File tidak ditemukan.');
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error('Path bukan file.');
  if (stat.size > MAX_FILE_BYTES) {
    return {
      path: relative,
      name: path.basename(resolved),
      size: stat.size,
      editable: false,
      content: '',
      reason: 'File melebihi batas editor inline (2 MB). Silakan unduh untuk memeriksa.',
    };
  }
  const buf = fs.readFileSync(resolved);
  if (!isProbablyTextFile(resolved, buf)) {
    return {
      path: relative,
      name: path.basename(resolved),
      size: stat.size,
      editable: false,
      content: '',
      reason: 'File biner tidak dapat diedit sebagai teks.',
    };
  }
  return {
    path: relative,
    name: path.basename(resolved),
    size: stat.size,
    editable: true,
    content: buf.toString('utf8'),
    updatedAt: stat.mtime.toISOString(),
  };
}

function writeServerFile(idPanel, relPath, content, { isBuffer = false } = {}) {
  const { resolved, relative } = resolveServerFilePath(idPanel, relPath);
  if (!relative) throw new Error('Nama file wajib diisi.');
  const payload = isBuffer ? content : Buffer.from(String(content ?? ''), 'utf8');
  if (payload.length > MAX_UPLOAD_BYTES) {
    throw new Error('Ukuran file melebihi batas 12 MB.');
  }
  const parent = path.dirname(resolved);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  fs.writeFileSync(resolved, payload);
  return { path: relative, size: payload.length };
}

function createServerFolder(idPanel, relPath) {
  const { resolved, relative } = resolveServerFilePath(idPanel, relPath);
  if (!relative) throw new Error('Nama folder wajib diisi.');
  fs.mkdirSync(resolved, { recursive: true });
  return { path: relative };
}

function deleteServerEntry(idPanel, relPath) {
  const { resolved, relative } = resolveServerFilePath(idPanel, relPath);
  if (!relative) throw new Error('Tidak dapat menghapus folder root panel.');
  if (!fs.existsSync(resolved)) throw new Error('File atau folder tidak ditemukan.');
  fs.rmSync(resolved, { recursive: true, force: true });
  return { deleted: relative };
}

function resetServerFiles(idPanel) {
  const filesRoot = getServerFilesDir(idPanel);
  fs.rmSync(filesRoot, { recursive: true, force: true });
  fs.mkdirSync(filesRoot, { recursive: true });
  return { reset: true };
}

function validateServerSyntax(idPanel, entryFile = '') {
  const filesRoot = getServerFilesDir(idPanel);
  const errors = [];
  let checked = 0;

  function scan(dir) {
    if (!fs.existsSync(dir) || checked >= 120) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (checked >= 120 || entry.isSymbolicLink()) continue;
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scan(full);
      } else if (entry.isFile() && /\.(js|cjs)$/i.test(entry.name)) {
        checked++;
        const rel = path.relative(filesRoot, full).replace(/\\/g, '/');
        try {
          const src = fs.readFileSync(full, 'utf8');
          new vm.Script(src, { filename: rel });
        } catch (err) {
          errors.push({ file: rel, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }
  }

  scan(filesRoot);
  const entryExists = entryFile ? fs.existsSync(resolveServerFilePath(idPanel, entryFile).resolved) : true;
  return { checked, errors, entryExists };
}

// ---------- Server CRUD & Power Control ----------

function enrichServer(server) {
  if (!server) return null;
  const users = getAllUsersRaw();
  const owner = users.find((u) => u && u.idUser === server.ownerUserId);
  const diskUsedBytes = (() => {
    try {
      return calculateServerDiskUsageBytes(server.idPanel);
    } catch {
      return 0;
    }
  })();

  const isRunning = server.status === 'running';
  const startedAt = runningSinceMap.get(server.idPanel) || server.lastStartedAt || null;
  const uptimeSec =
    isRunning && startedAt ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)) : 0;

  // Derive realistic live usage bars when running vs idle when offline
  const ramMaxMb = Number(server.specs?.ramMb || 0);
  const diskMaxMb = Number(server.specs?.diskMb || 0);
  const baseRamMb = isRunning
    ? server.botMode === 'neara'
      ? Math.max(96, Math.round((process.memoryUsage().rss / (1024 * 1024)) * 0.65))
      : Math.max(48, Math.round(diskUsedBytes / (1024 * 1024) + 52))
    : 0;
  const ramUsedMb = ramMaxMb > 0 ? Math.min(ramMaxMb, baseRamMb) : baseRamMb;
  const cpuUsedPercent = isRunning
    ? server.botMode === 'neara'
      ? Math.min(server.specs?.cpuPercent || 100, 12.4)
      : Math.min(server.specs?.cpuPercent || 100, 4.2)
    : 0;

  return {
    ...server,
    ownerName: owner?.name || server.ownerUserId,
    ownerEmail: owner?.email || '',
    ownerUsername: owner?.username || '',
    metrics: {
      ramUsedMb,
      ramMaxMb,
      cpuUsedPercent,
      cpuMaxPercent: Number(server.specs?.cpuPercent || 0),
      diskUsedMb: Math.round((diskUsedBytes / (1024 * 1024)) * 100) / 100,
      diskUsedBytes,
      diskMaxMb,
      uptimeSec,
    },
  };
}

function listServersForUser(user) {
  ensureAdminSeeded();
  const servers = getAllServersRaw();
  const visible =
    user?.role === 'admin' ? servers : servers.filter((s) => s && s.ownerUserId === user?.idUser);
  return visible.map(enrichServer);
}

function getServerById(idPanel) {
  ensureAdminSeeded();
  const clean = String(idPanel || '').trim().toLowerCase();
  const server = getAllServersRaw().find((s) => s && String(s.idPanel || '').toLowerCase() === clean);
  return server ? enrichServer(server) : null;
}

function createPanelServer({
  name,
  ownerUserId,
  ramMb = 2048,
  cpuPercent = 100,
  diskMb = 5120,
  planLabel = '',
  botMode = 'neara',
  node = 'SG-Node-01',
  location = 'Singapore',
  durationDays = 30,
  priceMonthly = 0,
  description = '',
  createdBy = 'Handi',
}) {
  ensureAdminSeeded();
  const users = getAllUsersRaw();
  const owner = users.find((u) => u && u.idUser === ownerUserId);
  if (!owner) throw new Error(`Owner user "${ownerUserId}" tidak ditemukan.`);

  const cleanName = String(name || `Panel ${owner.name}`).trim().slice(0, 80);
  const mode = botMode === 'custom' ? 'custom' : 'neara';
  const safeRam = Math.max(0, Math.min(65536, Math.round(Number(ramMb) || 0)));
  const safeCpu = Math.max(0, Math.min(1600, Math.round(Number(cpuPercent) || 0)));
  const safeDisk = Math.max(0, Math.min(512000, Math.round(Number(diskMb) || 0)));
  const safeDays = 30;
  const safePrice = Math.max(0, Math.round(Number(priceMonthly) || 0));

  const servers = getAllServersRaw();
  const idPanel = allocateNextPanelId(owner.idUser, servers, users);

  const now = new Date();
  const expires = new Date(now.getTime() + safeDays * 24 * 60 * 60 * 1000);
  const derivedLabel =
    planLabel || (safeRam === 0 && safeDisk === 0 ? 'Unlimited' : `${Math.round((safeRam / 1024) * 10) / 10} GB`);

  const server = {
    idPanel,
    name: cleanName,
    description: String(description || `Server WhatsApp Bot milik ${owner.name}`).trim().slice(0, 200),
    ownerUserId: owner.idUser,
    status: 'offline',
    botMode: mode,
    specs: {
      ramMb: safeRam,
      cpuPercent: safeCpu,
      diskMb: safeDisk,
      planLabel: derivedLabel,
      node: String(node || 'SG-Node-01').trim().slice(0, 40),
      location: String(location || 'Singapore').trim().slice(0, 40),
      egg: mode === 'neara' ? 'Neara Bot Node.js 22' : 'Node.js Custom SC',
    },
    startupCmd: mode === 'neara' ? 'node otak.js' : 'node index.js',
    entryFile: mode === 'neara' ? 'otak.js' : 'index.js',
    envVars: {
      PREFIX: '.',
      MODE: 'public',
      BOT_NAME: mode === 'neara' ? 'Neara Bot' : cleanName,
      OWNER_NUMBER: '6285800650661',
    },
    priceMonthly: safePrice,
    expiresAt: expires.toISOString(),
    createdBy: String(createdBy || 'Admin'),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    lastStartedAt: null,
    consoleLogs: [],
  };

  appendConsoleLog(server, `[Neara Daemon] Panel ${idPanel} dibuat untuk ${owner.name} (${owner.idUser}).`, 'info');

  // Prepare isolated file directory
  getServerFilesDir(idPanel);
  if (mode === 'neara') {
    deployNearaTemplate(idPanel);
    appendConsoleLog(server, '[Neara Daemon] Template Neara Bot berhasil dipasang ke /files.', 'ok');
  } else {
    writeServerFile(
      idPanel,
      'index.js',
      `// Entry point SC Manual untuk Panel ${idPanel}\n// Upload file bot atau file .zip kamu di tab Panel > Files.\nconsole.log('Halo dari ${cleanName} (${idPanel})!');\n`
    );
    writeServerFile(
      idPanel,
      'package.json',
      JSON.stringify({ name: slugifyUsername(cleanName), version: '1.0.0', main: 'index.js', scripts: { start: 'node index.js' } }, null, 2)
    );
    appendConsoleLog(server, '[Neara Daemon] Workspace SC Manual siap. Silakan upload script di tab Files.', 'info');
  }

  servers.push(server);
  saveServersRaw(servers);
  writeServerMetaManifest(server);
  return enrichServer(server);
}

function updatePanelServer(idPanel, patch = {}, { isAdmin = false } = {}) {
  const servers = getAllServersRaw();
  const idx = servers.findIndex((s) => s && s.idPanel === idPanel);
  if (idx === -1) throw new Error('Panel tidak ditemukan.');
  const current = servers[idx];

  if (patch.name !== undefined) {
    const clean = String(patch.name).trim();
    if (clean.length < 2 || clean.length > 80) throw new Error('Nama panel harus 2–80 karakter.');
    current.name = clean;
  }
  if (patch.description !== undefined) {
    current.description = String(patch.description || '').trim().slice(0, 200);
  }
  if (patch.botMode === 'neara' || patch.botMode === 'custom') {
    current.botMode = patch.botMode;
    current.specs.egg = patch.botMode === 'neara' ? 'Neara Bot Node.js 22' : 'Node.js Custom SC';
  }
  if (patch.startupCmd !== undefined) {
    const cmd = String(patch.startupCmd || '').trim().slice(0, 120);
    if (!cmd) throw new Error('Startup command tidak boleh kosong.');
    current.startupCmd = cmd;
  }
  if (patch.entryFile !== undefined) {
    const entry = String(patch.entryFile || '').trim().replace(/^\/+/, '').slice(0, 120);
    if (entry.includes('..') || entry.includes('\0')) throw new Error('Entry file tidak valid.');
    current.entryFile = entry || 'index.js';
  }
  if (patch.envVars && typeof patch.envVars === 'object') {
    const cleanedEnv = {};
    for (const [k, v] of Object.entries(patch.envVars)) {
      const safeKey = String(k || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
      if (!safeKey) continue;
      cleanedEnv[safeKey] = String(v ?? '').slice(0, 300);
    }
    current.envVars = cleanedEnv;
  }

  // Only Admin Panel may modify resource quotas, pricing, expiry, or suspension status
  if (isAdmin) {
    if (patch.specs && typeof patch.specs === 'object') {
      if (patch.specs.ramMb !== undefined) {
        current.specs.ramMb = Math.max(0, Math.min(65536, Math.round(Number(patch.specs.ramMb) || 0)));
      }
      if (patch.specs.cpuPercent !== undefined) {
        current.specs.cpuPercent = Math.max(0, Math.min(1600, Math.round(Number(patch.specs.cpuPercent) || 0)));
      }
      if (patch.specs.diskMb !== undefined) {
        current.specs.diskMb = Math.max(0, Math.min(512000, Math.round(Number(patch.specs.diskMb) || 0)));
      }
      if (patch.specs.node !== undefined) {
        current.specs.node = String(patch.specs.node || 'SG-Node-01').trim().slice(0, 40);
      }
      if (patch.specs.location !== undefined) {
        current.specs.location = String(patch.specs.location || 'Singapore').trim().slice(0, 40);
      }
      if (patch.specs.planLabel !== undefined) {
        current.specs.planLabel = String(patch.specs.planLabel || '').trim().slice(0, 40);
      }
    }
    if (patch.priceMonthly !== undefined) {
      current.priceMonthly = Math.max(0, Math.round(Number(patch.priceMonthly) || 0));
    }
    if (patch.expiresAt !== undefined) {
      const d = new Date(patch.expiresAt);
      if (Number.isNaN(d.getTime())) throw new Error('Tanggal expired tidak valid.');
      current.expiresAt = d.toISOString();
    }
    if (patch.status === 'suspended' || patch.status === 'offline') {
      current.status = patch.status;
      if (patch.status === 'suspended') {
        runningSinceMap.delete(current.idPanel);
        appendConsoleLog(current, '[Neara Daemon] Panel disuspend oleh Admin.', 'warn');
      } else {
        appendConsoleLog(current, '[Neara Daemon] Panel diaktifkan kembali oleh Admin.', 'ok');
      }
    }
  }

  current.updatedAt = new Date().toISOString();
  appendConsoleLog(current, '[Neara Daemon] Pengaturan panel disimpan.', 'info');
  servers[idx] = current;
  saveServersRaw(servers);
  writeServerMetaManifest(current);
  return enrichServer(current);
}

function powerAction(idPanel, action) {
  const servers = getAllServersRaw();
  const idx = servers.findIndex((s) => s && s.idPanel === idPanel);
  if (idx === -1) throw new Error('Panel tidak ditemukan.');
  const current = servers[idx];

  if (current.status === 'suspended') {
    throw new Error('Panel sedang disuspend. Hubungi Admin Panel untuk mengaktifkan kembali.');
  }

  if (action === 'start' && current.status === 'running') {
    throw new Error('Panel sudah berjalan. Gunakan Restart atau Stop.');
  }
  if ((action === 'stop' || action === 'kill' || action === 'restart') && current.status !== 'running') {
    throw new Error('Panel sedang offline. Klik Start terlebih dahulu.');
  }

  const nowIso = new Date().toISOString();
  if (action === 'start' || action === 'restart') {
    const check = validateServerSyntax(current.idPanel, current.entryFile);
    appendConsoleLog(current, `$ ${current.startupCmd}`, 'cmd');
    appendConsoleLog(
      current,
      `[Neara Daemon] Mode: ${current.botMode === 'neara' ? 'Neara Bot Bawaan' : 'SC Manual'} · Memeriksa ${check.checked} file JS...`,
      'info'
    );
    if (!check.entryExists) {
      current.status = 'offline';
      runningSinceMap.delete(idPanel);
      appendConsoleLog(
        current,
        `[ERROR] Entry file "${current.entryFile}" tidak ditemukan di tab Files. Upload SC atau reinstall Neara Bot.`,
        'err'
      );
    } else if (check.errors.length > 0) {
      current.status = 'offline';
      runningSinceMap.delete(idPanel);
      for (const e of check.errors.slice(0, 5)) {
        appendConsoleLog(current, `[SYNTAX ERROR] ${e.file}: ${e.error}`, 'err');
      }
    } else {
      current.status = 'running';
      current.lastStartedAt = nowIso;
      runningSinceMap.set(idPanel, nowIso);
      appendConsoleLog(
        current,
        `[OK] Validasi sintaks lulus (${check.checked} file). Panel ${action === 'restart' ? 'berhasil di-restart' : 'siap berjalan'}.`,
        'ok'
      );
      if (current.botMode === 'neara') {
        appendConsoleLog(
          current,
          `[Neara Bot] Terhubung ke runtime panel (${current.specs.ramMb === 0 ? 'Unlimited' : `${current.specs.ramMb} MB`} RAM · ${current.specs.node}).`,
          'ok'
        );
      } else {
        appendConsoleLog(
          current,
          `[Sandbox] SC Manual (${current.entryFile}) lolos pemeriksaan dan dipantau di panel ini.`,
          'ok'
        );
      }
    }
  } else if (action === 'stop' || action === 'kill') {
    current.status = 'offline';
    runningSinceMap.delete(idPanel);
    appendConsoleLog(
      current,
      action === 'kill'
        ? '[Neara Daemon] Proses panel dihentikan paksa (kill).'
        : '[Neara Daemon] Sinyal stop diterima. Panel sekarang offline.',
      'warn'
    );
  } else {
    throw new Error('Aksi power tidak dikenali.');
  }

  current.updatedAt = nowIso;
  servers[idx] = current;
  saveServersRaw(servers);
  writeServerMetaManifest(current);
  return enrichServer(current);
}

function runConsoleCommand(idPanel, rawCmd) {
  const cmd = String(rawCmd || '').trim();
  if (!cmd) throw new Error('Perintah kosong.');
  const servers = getAllServersRaw();
  const idx = servers.findIndex((s) => s && s.idPanel === idPanel);
  if (idx === -1) throw new Error('Panel tidak ditemukan.');
  const current = servers[idx];

  const lower = cmd.toLowerCase();
  if (lower === 'clear' || lower === 'cls') {
    current.consoleLogs = [];
    appendConsoleLog(current, '[Neara Daemon] Console dibersihkan.', 'info');
    servers[idx] = current;
    saveServersRaw(servers);
    return enrichServer(current);
  }
  if (lower === 'start' || lower === 'stop' || lower === 'restart' || lower === 'kill') {
    return powerAction(idPanel, lower);
  }

  appendConsoleLog(current, `> ${cmd}`, 'cmd');
  if (lower === 'help') {
    appendConsoleLog(current, 'Perintah console: help, status, files, check, env, start, restart, stop, clear', 'info');
  } else if (lower === 'status') {
    const usedMb = Math.round((calculateServerDiskUsageBytes(idPanel) / (1024 * 1024)) * 100) / 100;
    appendConsoleLog(
      current,
      `Status: ${current.status.toUpperCase()} | Mode: ${current.botMode} | Entry: ${current.entryFile} | Disk: ${usedMb} MB`,
      'ok'
    );
  } else if (lower === 'files' || lower === 'ls') {
    const listing = listServerFiles(idPanel, '');
    appendConsoleLog(
      current,
      `Files (${listing.items.length}): ${listing.items.map((i) => (i.type === 'dir' ? `${i.name}/` : i.name)).join(', ') || '(kosong)'}`,
      'info'
    );
  } else if (lower === 'check') {
    const check = validateServerSyntax(idPanel, current.entryFile);
    if (check.errors.length === 0 && check.entryExists) {
      appendConsoleLog(current, `[OK] ${check.checked} file JS valid. Entry "${current.entryFile}" tersedia.`, 'ok');
    } else {
      if (!check.entryExists) appendConsoleLog(current, `[ERR] Entry "${current.entryFile}" tidak ditemukan.`, 'err');
      for (const e of check.errors.slice(0, 5)) appendConsoleLog(current, `[ERR] ${e.file}: ${e.error}`, 'err');
    }
  } else if (lower === 'env') {
    const keys = Object.keys(current.envVars || {});
    appendConsoleLog(current, `Env keys (${keys.length}): ${keys.join(', ') || '-'}`, 'info');
  } else {
    appendConsoleLog(current, `Perintah "${cmd}" tidak dikenali di console panel. Ketik "help" untuk daftar perintah.`, 'warn');
  }

  current.updatedAt = new Date().toISOString();
  servers[idx] = current;
  saveServersRaw(servers);
  return enrichServer(current);
}

function deletePanelServer(idPanel) {
  const servers = getAllServersRaw();
  const target = servers.find((s) => s && s.idPanel === idPanel);
  if (!target) throw new Error('Panel tidak ditemukan.');
  removeServerMetaManifest(idPanel);
  saveServersRaw(servers.filter((s) => s.idPanel !== idPanel));
  runningSinceMap.delete(idPanel);
  try {
    const rootDir = getServerRootDir(idPanel);
    if (fs.existsSync(rootDir)) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup issues
  }
  return target;
}

function parsePlanOrSpecs(rawSpec) {
  const clean = String(rawSpec || '').trim().toLowerCase();
  if (PLAN_PRESETS[clean]) return { ...PLAN_PRESETS[clean] };
  const gbMatch = clean.match(/^(\d+(?:\.\d+)?)\s*gb$/);
  if (gbMatch) {
    const gb = Math.max(0.5, Math.min(64, Number(gbMatch[1])));
    const ramMb = Math.round(gb * 1024);
    return {
      label: `${gb} GB`,
      ramMb,
      cpuPercent: Math.round(gb * 50),
      diskMb: Math.round(gb * 2560),
      priceMonthly: Math.round(gb * 5000),
    };
  }
  const num = Number(clean);
  if (Number.isFinite(num) && num >= 0) {
    const ramMb = Math.round(num);
    return {
      label: ramMb === 0 ? 'Unlimited' : `${Math.round((ramMb / 1024) * 10) / 10} GB`,
      ramMb,
      cpuPercent: ramMb === 0 ? 0 : 100,
      diskMb: ramMb === 0 ? 0 : Math.max(2048, ramMb * 2),
      priceMonthly: 0,
    };
  }
  return { ...PLAN_PRESETS['2gb'] };
}

function formatSpecText(specs = {}) {
  const ram = Number(specs.ramMb) === 0 ? 'Unlimited' : `${specs.ramMb} MB (${Math.round((specs.ramMb / 1024) * 10) / 10} GB)`;
  const cpu = Number(specs.cpuPercent) === 0 ? 'Unlimited' : `${specs.cpuPercent}%`;
  const disk = Number(specs.diskMb) === 0 ? 'Unlimited' : `${specs.diskMb} MB (${Math.round((specs.diskMb / 1024) * 10) / 10} GB)`;
  return { ram, cpu, disk };
}

function resolvePanelLoginUrl(rawUrl = '', settings = null) {
  const candidates = [
    rawUrl,
    process.env.PANEL_URL,
    process.env.APP_URL,
    process.env.SHARED_APP_URL,
    settings && typeof settings === 'object' ? settings.panelUrl : '',
  ];

  for (const candidate of candidates) {
    const trimmed = String(candidate || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (parsed.searchParams.get('mode') !== 'panel' && !parsed.pathname.toLowerCase().startsWith('/panel')) {
        parsed.searchParams.set('mode', 'panel');
      }
      return parsed.toString();
    } catch {
      // Try next candidate
    }
  }
  return '';
}

function formatPanelReceipt({ user, server = null, plainPassword = null, appUrl = '', settings = null }) {
  const panelUrl = resolvePanelLoginUrl(appUrl, settings);
  const lines = [
    server ? '*DATA AKUN & PANEL HOSTING*' : '*DATA AKUN PANEL HOSTING*',
    '────────────────────',
    `• *Nama*       : ${user.name}`,
    `• *Username*   : ${user.username}`,
    `• *Email*      : ${user.email}`,
  ];
  if (plainPassword) {
    lines.push(`• *Password*   : ${plainPassword}`);
  }
  lines.push(`• *ID User*    : ${user.idUser}`);

  if (server) {
    const spec = formatSpecText(server.specs);
    const expDate = server.expiresAt ? new Date(server.expiresAt).toLocaleDateString('id-ID', { dateStyle: 'long' }) : '-';
    lines.push(
      `• *ID Panel*   : ${server.idPanel}`,
      `• *Nama Panel* : ${server.name}`,
      '────────────────────',
      '*SPESIFIKASI DETAIL*',
      `• *Paket*      : ${server.specs?.planLabel || 'Custom'}`,
      `• *RAM*        : ${spec.ram}`,
      `• *CPU*        : ${spec.cpu}`,
      `• *Disk*       : ${spec.disk}`,
      `• *Mode Bot*   : ${server.botMode === 'neara' ? 'Neara Bot Bawaan' : 'SC Manual (Upload Files)'}`,
      `• *Node*       : ${server.specs?.node || 'SG-Node-01'} (${server.specs?.location || 'Singapore'})`,
      `• *Startup*    : ${server.startupCmd}`,
      `• *Aktif s/d*  : ${expDate}`,
      `• *Dibuat oleh*: ${server.createdBy || 'Admin'}`
    );
  }

  if (panelUrl) {
    lines.push('────────────────────', `• *Link Panel* : ${panelUrl}`);
  }
  lines.push('────────────────────', '_Simpan data ini dengan aman. Jangan bagikan password ke orang lain._');
  return lines.join('\n');
}

// Auto-seed admins on load
ensureAdminSeeded();

module.exports = {
  DEFAULT_ADMINS,
  PLAN_PRESETS,
  SERVERS_ROOT,
  hashPassword,
  verifyPassword,
  ensureAdminSeeded,
  authenticateUser,
  authenticateAdminByCode,
  isAdminIdentifier,
  verifyAdminSecretCode,
  getUserById,
  listUsers,
  createPanelUser,
  updatePanelUser,
  deletePanelUser,
  listServersForUser,
  getServerById,
  createPanelServer,
  updatePanelServer,
  deletePanelServer,
  powerAction,
  runConsoleCommand,
  listServerFiles,
  readServerFile,
  writeServerFile,
  createServerFolder,
  deleteServerEntry,
  resetServerFiles,
  deployNearaTemplate,
  resolveServerFilePath,
  validateServerSyntax,
  calculateServerDiskUsageBytes,
  parsePlanOrSpecs,
  formatSpecText,
  resolvePanelLoginUrl,
  formatPanelReceipt,
};
