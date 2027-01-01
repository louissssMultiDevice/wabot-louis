'use strict';

/**
 * dashboard.js — Owner-only System Dashboard, Telemetry, Backup, Restore, Export & Import DB
 * Commands: .dashboard, .botinfo, .runtime, .serverinfo, .memory, .cpu, .disk,
 *           .database, .backup, .restore, .exportdb, .importdb
 * All data is read live from OS, process, filesystem, and database (no static mock numbers).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const config = require('../../config');
const { MAIN_OWNER } = require('../../settings');
const { section, kvLines, formatDuration, formatDateTime, formatCurrentWib } = require('../../lib/formatter');
const { formatBytes } = require('../../lib/httpSafe');
const { getAttachedMedia, downloadMediaBuffer } = require('../../lib/mediaInput');
const { resolveSafePath } = require('../../system/security');

const BACKUPS_DIR = path.join(config.paths.database, 'backups');
const MAX_BACKUPS_KEEP = 10;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_COLLECTIONS = new Set([
  'users',
  'groups',
  'owners',
  'premium',
  'products',
  'orders',
  'transactions',
  'reminders',
  'promotions',
  'vouchers',
  'faq',
  'qris',
  'calendar',
  'polls',
  'afk',
  'group_stats',
  'settings',
]);

// Pending two-step import confirmation (keyed by owner phone number, 5 min TTL)
const pendingImports = new Map();

function ensureBackupsDir() {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
  return BACKUPS_DIR;
}

function progressBar(percent, length = 12) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const filled = Math.round((clamped / 100) * length);
  return `${'█'.repeat(filled)}${'░'.repeat(length - filled)} ${clamped.toFixed(1)}%`;
}

async function sampleCpuUsagePercent(sampleMs = 160) {
  const snap = () =>
    os.cpus().reduce(
      (acc, cpu) => {
        const t = cpu.times;
        const total = t.user + t.nice + t.sys + t.idle + t.irq;
        return { idle: acc.idle + t.idle, total: acc.total + total };
      },
      { idle: 0, total: 0 }
    );
  const start = snap();
  await new Promise((r) => setTimeout(r, sampleMs));
  const end = snap();
  const totalDiff = end.total - start.total;
  const idleDiff = end.idle - start.idle;
  if (totalDiff <= 0) return 0;
  return Math.max(0, Math.min(100, ((totalDiff - idleDiff) / totalDiff) * 100));
}

function getDirSizeBytes(dirPath) {
  let total = 0;
  if (!fs.existsSync(dirPath)) return 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    try {
      if (entry.isDirectory()) {
        total += getDirSizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    } catch {
      // ignore transient files
    }
  }
  return total;
}

function getDiskStats(targetDir) {
  if (typeof fs.statfsSync !== 'function') return null;
  try {
    const st = fs.statfsSync(targetDir);
    const total = Number(st.blocks) * Number(st.bsize);
    const free = Number(st.bavail) * Number(st.bsize);
    const used = Math.max(0, total - free);
    const percent = total > 0 ? (used / total) * 100 : 0;
    return { total, free, used, percent };
  } catch {
    return null;
  }
}

function inspectDatabaseCollections() {
  const dbDir = config.paths.database;
  const entries = [];
  if (!fs.existsSync(dbDir)) return entries;
  const files = fs
    .readdirSync(dbDir)
    .filter((f) => f.endsWith('.json'))
    .sort();

  for (const file of files) {
    const name = file.replace(/\.json$/i, '');
    const full = path.join(dbDir, file);
    try {
      const st = fs.statSync(full);
      const raw = fs.readFileSync(full, 'utf8');
      const parsed = JSON.parse(raw);
      const count = Array.isArray(parsed)
        ? parsed.length
        : parsed && typeof parsed === 'object'
        ? Object.keys(parsed).length
        : 0;
      entries.push({
        name,
        file,
        size: st.size,
        count,
        kind: Array.isArray(parsed) ? 'array' : 'object',
        valid: true,
        updatedAt: st.mtime.toISOString(),
      });
    } catch (err) {
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch {
        // ignore
      }
      entries.push({
        name,
        file,
        size,
        count: 0,
        kind: 'invalid',
        valid: false,
        error: err.message,
      });
    }
  }
  return entries;
}

function validateCollectionPayload(name, data) {
  if (!ALLOWED_COLLECTIONS.has(name)) {
    return { ok: false, reason: `Koleksi "${name}" tidak dikenal.` };
  }
  if (name === 'settings') {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, reason: 'Koleksi "settings" harus berupa objek JSON.' };
    }
    return { ok: true };
  }
  if (!Array.isArray(data)) {
    return { ok: false, reason: `Koleksi "${name}" harus berupa array JSON.` };
  }
  return { ok: true };
}

function sanitizeBackupId(raw) {
  return String(raw || '')
    .trim()
    .replace(/\.zip$/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

async function createDatabaseBackupZip(label = 'manual') {
  ensureBackupsDir();
  const dbDir = config.paths.database;
  const zip = new JSZip();
  const manifest = {
    app: 'Neara Bot — Dekat Meski Jauh',
    createdAt: new Date().toISOString(),
    label,
    collections: {},
  };

  const entries = inspectDatabaseCollections();
  for (const col of entries) {
    if (!col.valid || !ALLOWED_COLLECTIONS.has(col.name)) continue;
    const raw = fs.readFileSync(path.join(dbDir, col.file), 'utf8');
    zip.file(`${col.name}.json`, raw);
    manifest.collections[col.name] = { count: col.count, size: col.size };
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  // Verify ZIP integrity immediately after creation
  const checkZip = await JSZip.loadAsync(buffer);
  const checkCount = Object.keys(checkZip.files).filter((f) => f.endsWith('.json') && f !== 'manifest.json').length;
  if (checkCount === 0) {
    throw new Error('Backup dibatalkan: tidak ada koleksi database valid yang dapat dicadangkan.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'manual';
  const id = `BKP-${stamp}-${safeLabel}`;
  const targetPath = resolveSafePath(BACKUPS_DIR, `${id}.zip`);
  fs.writeFileSync(targetPath, buffer);

  // Keep only the latest MAX_BACKUPS_KEEP backups
  const allFiles = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => ({ name: f, mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of allFiles.slice(MAX_BACKUPS_KEEP)) {
    try {
      fs.unlinkSync(path.join(BACKUPS_DIR, old.name));
    } catch {
      // ignore
    }
  }

  return { id, fileName: `${id}.zip`, filePath: targetPath, buffer, size: buffer.length, collections: manifest.collections };
}

function listBackups() {
  ensureBackupsDir();
  return fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const full = path.join(BACKUPS_DIR, f);
      const st = fs.statSync(full);
      return {
        id: f.replace(/\.zip$/i, ''),
        fileName: f,
        size: st.size,
        createdAt: st.mtime.toISOString(),
        mtimeMs: st.mtimeMs,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function parseBackupOrExportBuffer(buffer, fileName) {
  const lower = String(fileName || '').toLowerCase();
  const collections = {};

  if (lower.endsWith('.zip') || (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files);
    for (const entryName of names) {
      if (zip.files[entryName].dir) continue;
      const base = path.basename(entryName);
      if (!base.endsWith('.json') || base === 'manifest.json') continue;
      const colName = base.replace(/\.json$/i, '');
      if (!ALLOWED_COLLECTIONS.has(colName)) continue;
      const raw = await zip.files[entryName].async('string');
      if (raw.length > MAX_IMPORT_BYTES) {
        throw new Error(`File "${base}" terlalu besar di dalam arsip ZIP.`);
      }
      const parsed = JSON.parse(raw);
      const check = validateCollectionPayload(colName, parsed);
      if (!check.ok) throw new Error(check.reason);
      collections[colName] = parsed;
    }
  } else {
    const parsed = JSON.parse(buffer.toString('utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.collections && typeof parsed.collections === 'object') {
      for (const [colName, colData] of Object.entries(parsed.collections)) {
        if (!ALLOWED_COLLECTIONS.has(colName)) continue;
        const check = validateCollectionPayload(colName, colData);
        if (!check.ok) throw new Error(check.reason);
        collections[colName] = colData;
      }
    } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.collection && ALLOWED_COLLECTIONS.has(parsed.collection)) {
      const check = validateCollectionPayload(parsed.collection, parsed.data);
      if (!check.ok) throw new Error(check.reason);
      collections[parsed.collection] = parsed.data;
    } else {
      throw new Error(
        'Format JSON tidak dikenali. Gunakan file hasil `.exportdb` / `.backup` (format ZIP atau JSON dengan field `collections`).'
      );
    }
  }

  if (Object.keys(collections).length === 0) {
    throw new Error('Tidak ditemukan koleksi database valid di dalam file.');
  }
  return collections;
}

function applyCollectionsAtomically(db, collections) {
  const applied = [];
  for (const [name, data] of Object.entries(collections)) {
    if (!ALLOWED_COLLECTIONS.has(name)) continue;
    db.write(name, data);
    applied.push({
      name,
      count: Array.isArray(data) ? data.length : Object.keys(data || {}).length,
    });
  }
  db.reload();
  return applied;
}

module.exports = {
  name: 'dashboard',
  description:
    'Dashboard monitoring & manajemen database khusus Owner: metrik server real-time, backup, restore, export, dan import database.',
  command: [
    'dashboard',
    'botinfo',
    'runtime',
    'serverinfo',
    'memory',
    'cpu',
    'disk',
    'database',
    'backup',
    'restore',
    'exportdb',
    'importdb',
  ],
  alias: ['dash', 'ram', 'uptime', 'dbstatus', 'bkp'],
  category: 'Dashboard',
  permission: 'owner',
  async execute(ctx) {
    const { command, args, prefix, db, pluginManager, settings, botSettings, senderNumber, rawMessage } = ctx;

    // 1. .dashboard — ringkasan lengkap kondisi bot
    if (command === 'dashboard' || command === 'dash') {
      const cpuPercent = await sampleCpuUsagePercent(140);
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = totalMem - freeMem;
      const ramPct = totalMem > 0 ? (usedMem / totalMem) * 100 : 0;
      const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
      const disk = getDiskStats(config.paths.database);
      const dbCols = inspectDatabaseCollections();
      const dbSize = dbCols.reduce((s, c) => s + c.size, 0);
      const validCols = dbCols.filter((c) => c.valid).length;
      const plugins = pluginManager.list();
      const enabledPlugins = plugins.filter((p) => p.enabled).length;
      const users = db.read('users').length;
      const groups = db.read('groups').length;
      const orders = db.read('orders').length;
      const products = db.read('products').length;

      return section(`Dashboard · ${settings.botName}`, [
        '*Status Bot*',
        ...kvLines([
          ['Identitas', `${settings.botName} v${settings.version}`],
          ['Owner Utama', `${MAIN_OWNER.name} (${MAIN_OWNER.number})`],
          ['Mode · Prefix', `${botSettings.mode || 'public'} · \`${prefix}\``],
          ['Runtime', formatDuration(process.uptime() * 1000)],
          ['Plugin Aktif', `${enabledPlugins}/${plugins.length} modul`],
          ['Total Command', `${botSettings.stats?.totalCommands || 0} dieksekusi`],
        ]),
        '',
        '*Sumber Daya Server*',
        ...kvLines([
          ['CPU', progressBar(cpuPercent, 10)],
          ['RAM Sistem', `${progressBar(ramPct, 10)} (${formatBytes(usedMem)}/${formatBytes(totalMem)})`],
          ['RSS Bot', `${rssMb} MB`],
          ['Disk', disk ? `${progressBar(disk.percent, 10)} (${formatBytes(disk.free)} bebas)` : 'Tidak tersedia'],
        ]),
        '',
        '*Ringkasan Database*',
        ...kvLines([
          ['Koleksi Valid', `${validCols}/${dbCols.length} file (${formatBytes(dbSize)})`],
          ['Pengguna / Grup', `${users} akun · ${groups} grup`],
          ['Produk / Pesanan', `${products} item · ${orders} pesanan`],
          ['Backup Tersedia', `${listBackups().length} arsip ZIP`],
        ]),
      ]);
    }

    // 2. .botinfo
    if (command === 'botinfo') {
      const plugins = pluginManager.list();
      const enabledPlugins = plugins.filter((p) => p.enabled);
      const totalCmds = enabledPlugins.reduce((acc, p) => acc + p.command.length, 0);
      return section('Informasi Bot', [
        ...kvLines([
          ['Nama Bot', `*${settings.botName}*`],
          ['Tagline', settings.tagline],
          ['Versi', settings.version],
          ['Owner Utama', `${MAIN_OWNER.name} (${MAIN_OWNER.number})`],
          ['Bahasa / TZ', `${settings.language.toUpperCase()} / ${settings.timezone}`],
          ['Prefix Aktif', `\`${prefix}\``],
          ['Mode Operasi', botSettings.mode || 'public'],
          ['Auto Read', botSettings.autoRead !== false ? 'Aktif' : 'Nonaktif'],
          ['Auto Reply FAQ', botSettings.autoReplyFaq !== false ? 'Aktif' : 'Nonaktif'],
          ['Anti-Spam', botSettings.antiSpam !== false ? 'Aktif' : 'Nonaktif'],
          ['Handle Self', botSettings.handleSelfMessages !== false ? 'Aktif' : 'Nonaktif'],
          ['Plugin & Command', `${enabledPlugins.length} plugin · ${totalCmds} command aktif`],
          ['Tanggal Server', formatCurrentWib(settings.timezone)],
        ]),
      ]);
    }

    // 3. .runtime
    if (command === 'runtime' || command === 'uptime') {
      const procUp = process.uptime() * 1000;
      const osUp = os.uptime() * 1000;
      const startedAt = botSettings.stats?.startedAt || new Date(Date.now() - procUp).toISOString();
      return section('Runtime & Uptime', [
        ...kvLines([
          ['Bot Berjalan', `*${formatDuration(procUp)}*`],
          ['Server Uptime', formatDuration(osUp)],
          ['Mulai Sejak', formatDateTime(startedAt, settings.timezone)],
          ['PID Proses', String(process.pid)],
          ['Waktu Sekarang', formatCurrentWib(settings.timezone)],
        ]),
      ]);
    }

    // 4. .serverinfo
    if (command === 'serverinfo') {
      const cpus = os.cpus();
      const load = os.loadavg().map((n) => n.toFixed(2)).join(' / ');
      const ifaces = Object.keys(os.networkInterfaces() || {});
      return section('Informasi Server', [
        ...kvLines([
          ['Hostname', os.hostname()],
          ['Sistem Operasi', `${os.type()} ${os.release()} (${os.platform()})`],
          ['Arsitektur', os.arch()],
          ['Node.js', process.version],
          ['CPU Model', cpus[0]?.model || '-'],
          ['Core CPU', `${cpus.length} core`],
          ['Load Avg (1/5/15m)', load],
          ['RAM Total', formatBytes(os.totalmem())],
          ['RAM Bebas', formatBytes(os.freemem())],
          ['Interface Jaringan', ifaces.join(', ') || '-'],
        ]),
      ]);
    }

    // 5. .memory
    if (command === 'memory' || command === 'ram') {
      const total = os.totalmem();
      const free = os.freemem();
      const used = total - free;
      const pct = total > 0 ? (used / total) * 100 : 0;
      const pm = process.memoryUsage();
      const heapPct = pm.heapTotal > 0 ? (pm.heapUsed / pm.heapTotal) * 100 : 0;
      return section('Penggunaan Memori (RAM)', [
        '*RAM Sistem*',
        progressBar(pct, 16),
        ...kvLines([
          ['Terpakai', formatBytes(used)],
          ['Bebas', formatBytes(free)],
          ['Total', formatBytes(total)],
        ]),
        '',
        '*Memori Proses Bot (Node.js)*',
        ...kvLines([
          ['RSS', formatBytes(pm.rss)],
          ['Heap Used', `${formatBytes(pm.heapUsed)} / ${formatBytes(pm.heapTotal)} (${heapPct.toFixed(1)}%)`],
          ['External', formatBytes(pm.external)],
          ['ArrayBuffers', formatBytes(pm.arrayBuffers || 0)],
        ]),
      ]);
    }

    // 6. .cpu
    if (command === 'cpu') {
      const cpus = os.cpus();
      const pct = await sampleCpuUsagePercent(220);
      const load = os.loadavg().map((n) => n.toFixed(2));
      return section('Penggunaan CPU', [
        progressBar(pct, 16),
        '',
        ...kvLines([
          ['Model', cpus[0]?.model || '-'],
          ['Jumlah Core', `${cpus.length} core`],
          ['Kecepatan', cpus[0]?.speed ? `${cpus[0].speed} MHz` : '-'],
          ['Load Average 1m', load[0]],
          ['Load Average 5m', load[1]],
          ['Load Average 15m', load[2]],
        ]),
      ]);
    }

    // 7. .disk
    if (command === 'disk') {
      const disk = getDiskStats(config.paths.database);
      const dbBytes = getDirSizeBytes(config.paths.database);
      const bkpBytes = getDirSizeBytes(BACKUPS_DIR);
      const tempBytes = getDirSizeBytes(config.paths.temp);
      const lines = [];
      if (disk) {
        lines.push('*Kapasitas Volume*', progressBar(disk.percent, 16), '');
        lines.push(
          ...kvLines([
            ['Total', formatBytes(disk.total)],
            ['Terpakai', formatBytes(disk.used)],
            ['Tersedia', formatBytes(disk.free)],
          ]),
          ''
        );
      } else {
        lines.push('Statistik disk volume tidak didukung pada OS ini.', '');
      }
      lines.push(
        '*Ukuran Folder Bot*',
        ...kvLines([
          ['Database (Total)', formatBytes(dbBytes)],
          ['Folder Backup', formatBytes(bkpBytes)],
          ['Folder Temp', formatBytes(tempBytes)],
        ])
      );
      return section('Penyimpanan & Disk', lines);
    }

    // 8. .database
    if (command === 'database' || command === 'dbstatus') {
      const cols = inspectDatabaseCollections();
      const totalSize = cols.reduce((s, c) => s + c.size, 0);
      const lines = cols.map((c) =>
        c.valid
          ? `• *${c.name}* — ${c.count} ${c.kind === 'array' ? 'entri' : 'kunci'} · ${formatBytes(c.size)}`
          : `• *${c.name}* — RUSAK (${c.error})`
      );
      return section(`Status Database (${cols.length} koleksi)`, [
        ...lines,
        '',
        ...kvLines([
          ['Total Ukuran', formatBytes(totalSize)],
          ['Lokasi', 'whatsapp-bot/database/'],
          ['Arsip Backup', `${listBackups().length} file`],
        ]),
      ]);
    }

    // 9. .backup [list | <label>]
    if (command === 'backup' || command === 'bkp') {
      const sub = String(args[0] || '').toLowerCase();
      if (sub === 'list') {
        const list = listBackups();
        if (list.length === 0) {
          return section('Daftar Backup', [
            'Belum ada file backup.',
            `Buat backup baru dengan \`${prefix}backup\``,
          ]);
        }
        const lines = list.map(
          (b, idx) => `${idx + 1}. \`${b.id}\`\n   Ukuran: ${formatBytes(b.size)} · ${formatDateTime(b.createdAt)}`
        );
        return section(`Daftar Backup (${list.length})`, [
          ...lines,
          '',
          `Pulihkan: \`${prefix}restore <id_backup>\``,
        ]);
      }

      const bkp = await createDatabaseBackupZip(args[0] || 'manual');
      const colSummary = Object.entries(bkp.collections)
        .map(([k, v]) => `${k}(${v.count})`)
        .join(', ');
      const caption = section('Backup Database Berhasil', [
        ...kvLines([
          ['ID Backup', `\`${bkp.id}\``],
          ['File', bkp.fileName],
          ['Ukuran', formatBytes(bkp.size)],
          ['Koleksi', colSummary],
        ]),
        '',
        `Pulihkan nanti dengan: \`${prefix}restore ${bkp.id}\``,
      ]);

      return {
        text: caption,
        media: {
          type: 'document',
          buffer: bkp.buffer,
          mimeType: 'application/zip',
          fileName: bkp.fileName,
          caption: `Backup Neara Bot · ${bkp.id}`,
        },
      };
    }

    // 10. .restore <id_backup> [confirm]
    if (command === 'restore') {
      const rawId = sanitizeBackupId(args[0]);
      const confirmed = String(args[1] || '').toLowerCase() === 'confirm';
      if (!rawId) {
        const list = listBackups();
        const hint = list.length > 0 ? `Backup terbaru: \`${list[0].id}\`` : 'Belum ada backup tersedia.';
        return `Gunakan: \`${prefix}restore <id_backup>\`\nLihat daftar: \`${prefix}backup list\`\n${hint}`;
      }

      ensureBackupsDir();
      const targetPath = resolveSafePath(BACKUPS_DIR, `${rawId}.zip`);
      if (!fs.existsSync(targetPath)) {
        return `Backup \`${rawId}\` tidak ditemukan. Cek daftar dengan \`${prefix}backup list\`.`;
      }

      const zipBuffer = fs.readFileSync(targetPath);
      const collections = await parseBackupOrExportBuffer(zipBuffer, `${rawId}.zip`);
      const previewLines = Object.entries(collections).map(
        ([k, v]) => `• ${k}: ${Array.isArray(v) ? v.length + ' entri' : Object.keys(v || {}).length + ' kunci'}`
      );

      if (!confirmed) {
        return section('Konfirmasi Restore Database', [
          `Backup: \`${rawId}\` (${formatBytes(zipBuffer.length)})`,
          'Isi yang tervalidasi:',
          ...previewLines,
          '',
          '_Restore akan menimpa koleksi di atas. Snapshot pengaman otomatis akan dibuat sebelum pemulihan._',
          `Ketik \`${prefix}restore ${rawId} confirm\` untuk melanjutkan.`,
        ]);
      }

      const safety = await createDatabaseBackupZip('pre-restore');
      const applied = applyCollectionsAtomically(db, collections);
      return section('Restore Database Selesai', [
        ...kvLines([
          ['Sumber', `\`${rawId}\``],
          ['Snapshot Pengaman', `\`${safety.id}\``],
          ['Koleksi Dipulihkan', `${applied.length} koleksi`],
        ]),
        '',
        ...applied.map((a) => `• ${a.name}: ${a.count} data`),
        '',
        `_Main Owner (${MAIN_OWNER.name}) tetap terlindungi secara otomatis._`,
      ]);
    }

    // 11. .exportdb [all | <nama_koleksi>]
    if (command === 'exportdb') {
      const target = String(args[0] || 'all').toLowerCase().trim();
      if (target !== 'all') {
        if (!ALLOWED_COLLECTIONS.has(target)) {
          return `Koleksi \`${target}\` tidak valid.\nTersedia: \`all\`, ${Array.from(ALLOWED_COLLECTIONS)
            .map((c) => `\`${c}\``)
            .join(', ')}`;
        }
        const data = db.read(target);
        const payload = {
          app: 'Neara Bot — Dekat Meski Jauh',
          exportedAt: new Date().toISOString(),
          collection: target,
          data,
        };
        const buf = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
        const fileName = `neara-${target}-${Date.now()}.json`;
        return {
          text: section('Ekspor Koleksi Database', [
            ...kvLines([
              ['Koleksi', `\`${target}\``],
              ['Jumlah', Array.isArray(data) ? `${data.length} entri` : `${Object.keys(data || {}).length} kunci`],
              ['Ukuran', formatBytes(buf.length)],
            ]),
          ]),
          media: {
            type: 'document',
            buffer: buf,
            mimeType: 'application/json',
            fileName,
            caption: `Ekspor database: ${target}`,
          },
        };
      }

      const zip = new JSZip();
      const entries = inspectDatabaseCollections();
      const exported = {};
      for (const col of entries) {
        if (!col.valid || !ALLOWED_COLLECTIONS.has(col.name)) continue;
        exported[col.name] = db.read(col.name);
        zip.file(`${col.name}.json`, JSON.stringify(exported[col.name], null, 2));
      }
      const bundleMeta = {
        app: 'Neara Bot — Dekat Meski Jauh',
        exportedAt: new Date().toISOString(),
        collections: Object.keys(exported),
      };
      zip.file('manifest.json', JSON.stringify(bundleMeta, null, 2));
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const fileName = `neara-database-export-${new Date().toISOString().slice(0, 10)}.zip`;
      return {
        text: section('Ekspor Database Lengkap', [
          ...kvLines([
            ['Total Koleksi', `${Object.keys(exported).length} file`],
            ['Ukuran Arsip', formatBytes(buf.length)],
            ['File', fileName],
          ]),
        ]),
        media: {
          type: 'document',
          buffer: buf,
          mimeType: 'application/zip',
          fileName,
          caption: 'Ekspor Database Neara Bot',
        },
      };
    }

    // 12. .importdb [confirm] (kirim atau balas dokumen .json / .zip)
    if (command === 'importdb') {
      const sub = String(args[0] || '').toLowerCase();
      if (sub === 'cancel') {
        pendingImports.delete(senderNumber);
        return 'Permintaan impor database dibatalkan.';
      }
      if (sub === 'confirm') {
        const staged = pendingImports.get(senderNumber);
        if (!staged || Date.now() - staged.createdAt > 5 * 60_000) {
          pendingImports.delete(senderNumber);
          return `Tidak ada data impor yang menunggu konfirmasi (atau sudah kedaluwarsa).\nBalas dokumen \`.json\` / \`.zip\` dengan \`${prefix}importdb\`.`;
        }
        pendingImports.delete(senderNumber);
        const safety = await createDatabaseBackupZip('pre-import');
        const applied = applyCollectionsAtomically(db, staged.collections);
        return section('Impor Database Selesai', [
          ...kvLines([
            ['File Sumber', staged.fileName],
            ['Snapshot Pengaman', `\`${safety.id}\``],
            ['Koleksi Diimpor', `${applied.length} koleksi`],
          ]),
          '',
          ...applied.map((a) => `• ${a.name}: ${a.count} data`),
        ]);
      }

      const media = getAttachedMedia(rawMessage, ['document']);
      if (!media) {
        return `Kirim atau balas file backup/ekspor (\`.zip\` atau \`.json\`) dengan perintah \`${prefix}importdb\`.\nMaksimal ukuran: ${formatBytes(
          MAX_IMPORT_BYTES
        )}.`;
      }
      const lowerName = String(media.fileName || '').toLowerCase();
      if (!lowerName.endsWith('.zip') && !lowerName.endsWith('.json')) {
        return 'Format file tidak didukung. Gunakan file `.zip` atau `.json` hasil ekspor/backup Neara Bot.';
      }

      const buf = await downloadMediaBuffer(media, MAX_IMPORT_BYTES);
      const collections = await parseBackupOrExportBuffer(buf, media.fileName);
      pendingImports.set(senderNumber, {
        fileName: media.fileName,
        collections,
        createdAt: Date.now(),
      });

      const preview = Object.entries(collections).map(
        ([k, v]) => `• ${k}: ${Array.isArray(v) ? v.length + ' entri' : Object.keys(v || {}).length + ' kunci'}`
      );
      return section('Validasi Impor Database', [
        `File: \`${media.fileName}\` (${formatBytes(buf.length)})`,
        'Koleksi valid ditemukan:',
        ...preview,
        '',
        '_Snapshot pengaman otomatis akan dibuat sebelum database diperbarui._',
        `Ketik \`${prefix}importdb confirm\` dalam 5 menit untuk menerapkan, atau \`${prefix}importdb cancel\` untuk membatalkan.`,
      ]);
    }

    return null;
  },
};
