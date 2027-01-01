import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import crypto from 'crypto';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

// Boot the REAL Neara WhatsApp Bot CommonJS engine (otak.js -> Neara.js -> PluginManager -> DB)
const BOT_ROOT = path.resolve(__dirname, 'whatsapp-bot');
const otak = require(path.join(BOT_ROOT, 'otak.js'));
const core = otak.initializeCore({ startAutomation: true, silentLogs: false });
const { db, pluginManager, settings, config, logger, handleMessage } = core;
const panelManager = require(path.join(BOT_ROOT, 'system', 'panelManager.js'));
const { nextSequentialId } = require(path.join(BOT_ROOT, 'lib', 'helpers.js'));
const featureCatalog = require(path.join(BOT_ROOT, 'lib', 'featureCatalog.js'));
const memoryStore = require(path.join(BOT_ROOT, 'system', 'memoryStore.js'));
const sessionHub = require(path.join(BOT_ROOT, 'system', 'sessionHub.js'));
const { renderSignatureCard } = require(path.join(BOT_ROOT, 'lib', 'signatureRenderer.js'));
const { transcribeAndSummarizeAudio } = require(path.join(BOT_ROOT, 'system', 'ambientRouter.js'));
const { synthesizeNaturalVoice, ALLOWED_VOICES } = require(path.join(BOT_ROOT, 'plugins', 'productivity', 'voice.js'));
const musicPlugin = require(path.join(BOT_ROOT, 'plugins', 'entertainment', 'music.js'));
const sidangPlugin = require(path.join(BOT_ROOT, 'plugins', 'entertainment', 'sidang.js'));
const tarotDeck = require(path.join(BOT_ROOT, 'lib', 'tarotDeck.js'));
const { synthesizeStyledVoice, wavBufferToMp3 } = require(path.join(BOT_ROOT, 'lib', 'ttsAudio.js'));

// Small in-memory LRU cache for streamed party tracks (avoids re-downloading on seek/multi-listener)
const partyAudioCache = new Map<string, { buffer: Buffer; ts: number }>();
const PARTY_AUDIO_CACHE_MAX = 10;

let cachedQrRaw: string | null = null;
let cachedQrDataUrl: string | null = null;

async function buildWhatsAppPayload() {
  const snap = otak.getConnectionSnapshot();
  if (snap.qr && snap.qr !== cachedQrRaw) {
    try {
      cachedQrRaw = snap.qr;
      cachedQrDataUrl = await QRCode.toDataURL(snap.qr, {
        width: 280,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
    } catch {
      cachedQrDataUrl = null;
    }
  } else if (!snap.qr) {
    cachedQrRaw = null;
    cachedQrDataUrl = null;
  }

  return {
    ...snap,
    qrDataUrl: cachedQrDataUrl,
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
    nodeVersion: process.version,
  };
}

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '18mb' }));

const QRIS_DIR = path.resolve(BOT_ROOT, 'database', 'qris');

function ensureQrisDir() {
  if (!fs.existsSync(QRIS_DIR)) {
    fs.mkdirSync(QRIS_DIR, { recursive: true });
  }
}

function resolveConfinedQrisFile(fileName: string): string {
  ensureQrisDir();
  const safe = path.basename(String(fileName || ''));
  const resolved = path.resolve(QRIS_DIR, safe);
  if (!resolved.startsWith(QRIS_DIR + path.sep)) {
    throw new Error('Akses file QRIS ditolak.');
  }
  return resolved;
}

function getQrisWithPreviews() {
  const list = db.read('qris') as Array<{
    id: string;
    name: string;
    description?: string;
    imageFile?: string | null;
    imageUrl?: string | null;
    mimeType?: string;
    isPrimary?: boolean;
    addedBy?: string;
    createdAt?: string;
  }>;
  return list.map((q) => {
    let previewUrl: string | null = q.imageUrl || null;
    if (q.imageFile) {
      try {
        const target = resolveConfinedQrisFile(q.imageFile);
        if (fs.existsSync(target) && fs.statSync(target).isFile()) {
          const buf = fs.readFileSync(target);
          previewUrl = `data:${q.mimeType || 'image/png'};base64,${buf.toString('base64')}`;
        }
      } catch {
        previewUrl = q.imageUrl || null;
      }
    }
    return { ...q, previewUrl };
  });
}

// Shared server-side Gemini client (only called server-side when GEMINI_API_KEY is present)
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const ALLOWED_AI_MODELS = new Set(['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
const MINIMAL_THINKING_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);
const ALLOWED_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high']);
const ALLOWED_PERSONA_PRESETS = new Set(['friendly', 'professional', 'concise', 'custom']);

async function runAiPrompt({
  prompt,
  systemInstruction,
  model,
  thinkingLevel,
}: {
  prompt: string;
  systemInstruction?: string;
  model?: string;
  thinkingLevel?: string;
}): Promise<string> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'Layanan Neara AI belum aktif karena GEMINI_API_KEY belum tersedia di Settings > Secrets.'
    );
  }
  const chosenModel = model && ALLOWED_AI_MODELS.has(model) ? model : 'gemini-helium';
  let chosenThinking =
    thinkingLevel && ALLOWED_THINKING_LEVELS.has(thinkingLevel) ? thinkingLevel : 'low';
  if (chosenThinking === 'minimal' && !MINIMAL_THINKING_MODELS.has(chosenModel)) {
    chosenThinking = 'low';
  }
  const interaction = await ai.interactions.create({
    model: chosenModel,
    input: prompt,
    system_instruction: systemInstruction || config.ai.systemInstruction,
    generation_config: {
      thinking_level: chosenThinking as 'minimal' | 'low' | 'medium' | 'high',
    },
    store: false,
  });
  return interaction.output_text || 'Maaf, Neara belum dapat menyusun jawaban teks saat ini.';
}

function buildStatePayload() {
  const botSettings = db.getSettings();
  const products = db.read('products');
  const orders = db.read('orders');
  const transactions = db.read('transactions');
  const users = db.read('users');
  const groups = db.read('groups');
  const owners = db.read('owners');
  const premium = db.read('premium');
  const reminders = db.read('reminders');
  const promotions = db.read('promotions');
  const vouchers = db.read('vouchers');
  const faq = db.read('faq');
  const qris = getQrisWithPreviews();
  const plugins = pluginManager.list();

  const verifiedRevenue = transactions
    .filter((t: { paymentStatus?: string }) => t.paymentStatus === 'Lunas')
    .reduce((sum: number, t: { amount?: number }) => sum + Number(t.amount || 0), 0);
  const pendingOrdersCount = orders.filter(
    (o: { paymentStatus?: string }) => o.paymentStatus === 'Belum Dibayar'
  ).length;

  return {
    identity: {
      botName: settings.botName,
      tagline: settings.tagline,
      version: settings.version,
      owner: settings.owner,
      business: settings.business,
    },
    botSettings,
    summary: {
      totalProducts: products.length,
      totalOrders: orders.length,
      pendingOrders: pendingOrdersCount,
      verifiedRevenue,
      totalTransactions: transactions.length,
      paidTransactions: transactions.filter((t: { paymentStatus?: string }) => t.paymentStatus === 'Lunas').length,
      totalUsers: users.length,
      totalGroups: groups.length,
      totalOwners: owners.length,
      totalPremium: premium.length,
      activePlugins: plugins.filter((p: { enabled: boolean }) => p.enabled).length,
      totalPlugins: plugins.length,
      totalCommands: botSettings.stats?.totalCommands || 0,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      paymentGatewayConfigured: Boolean(process.env.PAYMENT_GATEWAY_SERVER_KEY),
    },
    data: {
      products,
      orders,
      transactions,
      users,
      groups,
      owners,
      premium,
      reminders,
      promotions,
      vouchers,
      faq,
      qris,
      plugins,
      logs: logger.getRecent(40),
    },
  };
}

const EXCLUDED_DIRS = new Set(['node_modules', '.git', '.backups', 'sessions', 'temp']);

function listFilesRecursive(baseDir: string, currentDir = baseDir): Array<{ path: string; size: number; dir: string }> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: Array<{ path: string; size: number; dir: string }> = [];
  for (const entry of entries) {
    if (EXCLUDED_DIRS.has(entry.name)) {
      continue;
    }
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(baseDir, full));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (rel.endsWith('.tmp')) continue;
      try {
        const stat = fs.statSync(full);
        results.push({
          path: rel,
          size: stat.size,
          dir: path.dirname(rel).replace(/^\.$/, 'root'),
        });
      } catch {
        // Skip files deleted mid-scan
      }
    }
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

function resolveConfinedBotFile(relativePath: string): string {
  const normalized = String(relativePath || '').replace(/^\/+/, '');
  const resolved = path.resolve(BOT_ROOT, normalized);
  if (!resolved.startsWith(BOT_ROOT + path.sep)) {
    throw new Error('Akses file di luar direktori whatsapp-bot/ ditolak.');
  }
  if (normalized.startsWith('.backups/') || normalized === '.backups') {
    throw new Error('Direktori backup internal tidak dapat diakses langsung.');
  }
  return resolved;
}

const BACKUPS_ROOT = path.resolve(BOT_ROOT, '.backups');
const MAX_BACKUPS_PER_FILE = 15;
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.mp4', '.mp3', '.wav', '.ogg', '.zip', '.pdf', '.ttf', '.otf', '.woff', '.woff2',
]);

function isEditableTextFile(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  if (normalized.startsWith('sessions/') || normalized.startsWith('.backups/') || normalized.startsWith('node_modules/')) {
    return false;
  }
  const ext = path.extname(normalized).toLowerCase();
  return !BINARY_EXTENSIONS.has(ext);
}

function getFileBackupDir(relPath: string): string {
  const hash = crypto.createHash('sha256').update(relPath.replace(/\\/g, '/')).digest('hex').slice(0, 16);
  const dir = path.join(BACKUPS_ROOT, hash);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

interface BackupMeta {
  id: string;
  createdAt: string;
  size: number;
  note: string;
}

function readBackupIndex(relPath: string): BackupMeta[] {
  const dir = getFileBackupDir(relPath);
  const idxPath = path.join(dir, 'index.json');
  if (!fs.existsSync(idxPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFileBackup(relPath: string, content: string, note = 'Sebelum disimpan'): BackupMeta {
  const dir = getFileBackupDir(relPath);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const bakFile = path.join(dir, `${id}.bak`);
  fs.writeFileSync(bakFile, content, 'utf8');

  const meta: BackupMeta = {
    id,
    createdAt: new Date().toISOString(),
    size: Buffer.byteLength(content, 'utf8'),
    note,
  };

  const index = [meta, ...readBackupIndex(relPath)];
  const trimmed = index.slice(0, MAX_BACKUPS_PER_FILE);
  const dropped = index.slice(MAX_BACKUPS_PER_FILE);
  for (const old of dropped) {
    const oldPath = path.join(dir, `${old.id}.bak`);
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(trimmed, null, 2), 'utf8');
  return meta;
}

function validateTextFileSyntax(relPath: string, content: string): { valid: boolean; error?: string; line?: number } {
  const ext = path.extname(relPath).toLowerCase();
  try {
    if (ext === '.js' || ext === '.cjs') {
      // Syntax-only check via vm.Script (never executes the script)
      new vm.Script(content, { filename: relPath });
    } else if (ext === '.json') {
      JSON.parse(content);
    }
    return { valid: true };
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error && err.stack ? err.stack : '';
    const lineMatch = stack.match(new RegExp(`${relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`));
    return {
      valid: false,
      error: raw,
      line: lineMatch ? Number(lineMatch[1]) : undefined,
    };
  }
}

function writeFileAtomic(targetPath: string, content: string) {
  const tmpPath = `${targetPath}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

// ============================================================================
// Panel Session Auth Helpers & Dashboard API Gate
// ============================================================================

interface PanelSession {
  idUser: string;
  createdAt: number;
  expiresAt: number;
}

const PANEL_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const panelSessions = new Map<string, PanelSession>();
const PANEL_MAX_ZIP_ENTRIES = 250;
const PANEL_MAX_ZIP_BYTES = 25 * 1024 * 1024;

function prunePanelSessions() {
  const now = Date.now();
  for (const [token, session] of panelSessions.entries()) {
    if (session.expiresAt <= now) {
      panelSessions.delete(token);
    }
  }
}

function revokeUserSessions(idUser: string) {
  for (const [token, session] of panelSessions.entries()) {
    if (session.idUser === idUser) {
      panelSessions.delete(token);
    }
  }
}

function extractBearerToken(req: Request): string {
  const header = String(req.headers.authorization || '');
  if (!header.toLowerCase().startsWith('bearer ')) return '';
  return header.slice(7).trim();
}

function getAuthenticatedPanelUser(req: Request) {
  prunePanelSessions();
  const token = extractBearerToken(req);
  if (!token) return null;
  const session = panelSessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) panelSessions.delete(token);
    return null;
  }
  const user = panelManager.getUserById(session.idUser);
  if (!user || user.status === 'suspended') {
    panelSessions.delete(token);
    return null;
  }
  return { user, token };
}

function requirePanelAuth(req: Request, res: Response) {
  const auth = getAuthenticatedPanelUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Silakan login ke Panel Hosting terlebih dahulu.' });
    return null;
  }
  return auth;
}

function requirePanelAdmin(req: Request, res: Response) {
  const auth = requirePanelAuth(req, res);
  if (!auth) return null;
  if (auth.user.role !== 'admin') {
    res.status(403).json({ error: 'Akses khusus Admin Panel.' });
    return null;
  }
  return auth;
}

function requirePanelServerAccess(req: Request, res: Response) {
  const auth = requirePanelAuth(req, res);
  if (!auth) return null;
  const idPanel = String(req.params.idPanel || '').trim();
  const server = panelManager.getServerById(idPanel);
  if (!server) {
    res.status(404).json({ error: 'Panel server tidak ditemukan.' });
    return null;
  }
  if (auth.user.role !== 'admin' && server.ownerUserId !== auth.user.idUser) {
    res.status(403).json({ error: 'Kamu tidak memiliki akses ke panel ini.' });
    return null;
  }
  return { ...auth, server };
}

// Protect all non-panel dashboard API routes so only authenticated Admin Panel users can access them.
// /api/panel/* and /api/features/* handle their own per-route/per-feature authorization,
// and /api/canvas/file/:token uses opaque single-purpose random tokens.
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (
    req.path.startsWith('/panel/') ||
    req.path.startsWith('/canvas/file/') ||
    req.path.startsWith('/features/') ||
    req.path.startsWith('/sessions/')
  ) {
    next();
    return;
  }
  const auth = requirePanelAdmin(req, res);
  if (!auth) return;
  next();
});

// ---- API Routes ----
app.get('/api/state', (_req: Request, res: Response) => {
  try {
    res.json(buildStatePayload());
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membaca status bot.';
    res.status(500).json({ error: message });
  }
});

// Panel Neara — Native WhatsApp Connection & Process Controls
app.get('/api/whatsapp/status', async (_req: Request, res: Response) => {
  try {
    const whatsapp = await buildWhatsAppPayload();
    res.json({
      whatsapp,
      logs: logger.getRecent(50),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membaca status WhatsApp.';
    res.status(500).json({ error: message });
  }
});

function normalizeWaPhoneInput(raw: unknown): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
}

function getEffectivePanelPairingNumber(): string {
  const configured = normalizeWaPhoneInput(db.getSettings()?.pairingNumber);
  if (configured.length >= 8 && configured.length <= 15) return configured;
  return normalizeWaPhoneInput(settings.owner.number) || settings.owner.number;
}

app.post('/api/whatsapp/start', async (req: Request, res: Response) => {
  try {
    const method = req.body?.method === 'pairing' ? 'pairing' : 'qr';
    const explicitNumber = normalizeWaPhoneInput(req.body?.pairingNumber);
    const normalizedNumber = explicitNumber || getEffectivePanelPairingNumber();

    if (method === 'pairing' && (normalizedNumber.length < 8 || normalizedNumber.length > 15)) {
      res.status(400).json({
        error: 'Nomor WhatsApp untuk Pairing Code tidak valid. Gunakan format 628xxxxxxxxxx.',
      });
      return;
    }

    // Start asynchronously so the request responds immediately while QR/Pairing arrives
    otak
      .startWhatsAppBot({
        method,
        pairingNumber: method === 'pairing' ? normalizedNumber : undefined,
        aiClient: runAiPrompt,
        listeners: {
          onStatus: () => {},
          onQR: () => {},
          onPairingCode: () => {},
        },
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error('WA', `Gagal memulai sesi WhatsApp: ${msg}`);
      });

    // Brief wait so fast errors or immediate state changes are reflected
    await new Promise((resolve) => setTimeout(resolve, 400));
    const whatsapp = await buildWhatsAppPayload();
    res.json({ whatsapp, logs: logger.getRecent(50) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan koneksi WhatsApp.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/whatsapp/stop', async (_req: Request, res: Response) => {
  try {
    await otak.stopWhatsAppBot();
    const whatsapp = await buildWhatsAppPayload();
    res.json({ whatsapp, logs: logger.getRecent(50) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghentikan koneksi WhatsApp.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/whatsapp/reset', async (req: Request, res: Response) => {
  try {
    const recreate = req.body?.recreate === true;
    const method = req.body?.method === 'qr' ? 'qr' : 'pairing';
    const explicitNumber = normalizeWaPhoneInput(req.body?.pairingNumber);
    const normalizedNumber = explicitNumber || getEffectivePanelPairingNumber();

    if (recreate && method === 'pairing' && (normalizedNumber.length < 8 || normalizedNumber.length > 15)) {
      res.status(400).json({
        error: 'Nomor WhatsApp untuk sesi baru tidak valid. Periksa pengaturan di Admin > Settings.',
      });
      return;
    }

    await otak.resetSession({
      autoStart: recreate,
      method,
      pairingNumber: method === 'pairing' ? normalizedNumber : undefined,
      aiClient: runAiPrompt,
      listeners: {
        onStatus: () => {},
        onQR: () => {},
        onPairingCode: () => {},
      },
    });
    if (recreate) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    const whatsapp = await buildWhatsAppPayload();
    res.json({ whatsapp, logs: logger.getRecent(50) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus sesi WhatsApp.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/command', async (req: Request, res: Response) => {
  try {
    const message = String(req.body?.message || '').trim();
    const senderNumber = String(req.body?.senderNumber || settings.owner.number).trim();
    const senderName = String(req.body?.senderName || '').trim();
    const isGroup = Boolean(req.body?.isGroup);
    const isGroupAdmin = Boolean(req.body?.isGroupAdmin);

    if (!message) {
      res.status(400).json({ error: 'Pesan atau command tidak boleh kosong.' });
      return;
    }

    const result = await handleMessage(message, {
      senderNumber,
      senderName: senderName || undefined,
      chatId: isGroup ? '120363000000000001@g.us' : `${senderNumber}@s.whatsapp.net`,
      isGroup,
      isGroupAdmin,
      aiClient: runAiPrompt,
      silentSend: true,
    });

    res.json({
      result,
      state: buildStatePayload(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memproses command.';
    res.status(500).json({ error: message });
  }
});

// Canvas & Photobooth Studio API (live tester + manual photo editor)
function decodeImageDataUrl(raw: unknown, maxBytes = 6 * 1024 * 1024): Buffer | null {
  if (typeof raw !== 'string' || !raw.startsWith('data:image/')) return null;
  const match = raw.match(/^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const buf = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0 || buf.length > maxBytes) return null;
  return buf;
}

// Ephemeral binary cache for Canvas Studio previews & downloads (avoids multi-MB base64 JSON)
interface CachedCanvasFile {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  expiresAt: number;
}
const CANVAS_CACHE_TTL_MS = 15 * 60 * 1000;
const CANVAS_CACHE_MAX = 40;
const canvasFileCache = new Map<string, CachedCanvasFile>();

function storeCanvasFile(buffer: Buffer, mimeType: string, fileName: string): string {
  const now = Date.now();
  for (const [k, v] of canvasFileCache.entries()) {
    if (v.expiresAt <= now) canvasFileCache.delete(k);
  }
  while (canvasFileCache.size >= CANVAS_CACHE_MAX) {
    const oldestKey = canvasFileCache.keys().next().value;
    if (!oldestKey) break;
    canvasFileCache.delete(oldestKey);
  }
  const token = crypto.randomBytes(12).toString('hex');
  const safeName = path.basename(String(fileName || 'canvas.png')).replace(/[^a-zA-Z0-9._-]/g, '_');
  canvasFileCache.set(token, {
    buffer,
    mimeType,
    fileName: safeName,
    expiresAt: now + CANVAS_CACHE_TTL_MS,
  });
  return token;
}

async function makeCanvasPreviewWebp(pngBuffer: Buffer): Promise<Buffer> {
  try {
    const sharp = require('sharp');
    return await sharp(pngBuffer).webp({ quality: 88, effort: 2 }).toBuffer();
  } catch {
    return pngBuffer;
  }
}

app.get('/api/canvas/file/:token', (req: Request, res: Response) => {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{24}$/.test(token)) {
    res.status(400).json({ error: 'Token file tidak valid.' });
    return;
  }
  const entry = canvasFileCache.get(token);
  if (!entry || entry.expiresAt <= Date.now()) {
    canvasFileCache.delete(token);
    res.status(404).json({ error: 'File preview sudah kedaluwarsa. Silakan render ulang.' });
    return;
  }
  res.setHeader('Content-Type', entry.mimeType);
  res.setHeader('Content-Length', String(entry.buffer.length));
  res.setHeader('Cache-Control', 'private, max-age=600');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${entry.fileName}"`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename="${entry.fileName}"`);
  }
  res.send(entry.buffer);
});

app.post('/api/canvas/render', async (req: Request, res: Response) => {
  try {
    const mode = String(req.body?.mode || 'booth').toLowerCase();
    const prefix = db.getSettings().prefix || '.';
    const canvasLib = require(path.join(BOT_ROOT, 'lib', 'canvas.js'));
    const boothLib = require(path.join(BOT_ROOT, 'lib', 'boothRenderer.js'));

    if (mode === 'booth') {
      const slots = Math.min(4, Math.max(1, Number(req.body?.slots) || 4));
      const stripMode = req.body?.stripMode === '2strip' ? '2strip' : 'single';
      const styleKey = boothLib.resolveBoothStyle(req.body?.style) || 'salpriadi';
      const format = String(req.body?.format || 'png').toLowerCase() === 'pdf' ? 'pdf' : 'png';
      const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 32) : '';

      const rawPhotos = Array.isArray(req.body?.photos) ? req.body.photos.slice(0, slots) : [];
      const photoBuffers = rawPhotos.map((item: unknown) => decodeImageDataUrl(item));
      const hasAnyPhoto = photoBuffers.some((b: Buffer | null) => Boolean(b));

      const rawTransforms = Array.isArray(req.body?.photoTransforms) ? req.body.photoTransforms.slice(0, slots) : [];
      const rendered = await boothLib.renderPhotobooth({
        slots,
        stripMode,
        style: styleKey,
        format,
        caption: caption || undefined,
        photoBuffers,
        photoTransforms: rawTransforms,
      });

      const fileName = `neara-booth-${styleKey}-${slots}-${stripMode}.${rendered.ext}`;
      const previewSource = rendered.previewPngBuffer || rendered.buffer;
      const previewWebp = await makeCanvasPreviewWebp(previewSource);
      const previewMime = previewWebp === previewSource ? 'image/png' : 'image/webp';
      const previewToken = storeCanvasFile(previewWebp, previewMime, `preview-${styleKey}-${slots}.webp`);
      const downloadToken = storeCanvasFile(rendered.buffer, rendered.mimeType, fileName);
      const command = `${prefix}booth ${slots} ${stripMode} ${styleKey} ${format}${hasAnyPhoto ? '' : ' demo'}`;

      res.json({
        mode: 'booth',
        previewUrl: `/api/canvas/file/${previewToken}`,
        downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        mimeType: rendered.mimeType,
        fileName,
        size: rendered.buffer.length,
        width: rendered.width,
        height: rendered.height,
        command,
      });
      return;
    }

    if (mode === 'testcard') {
      const allowedTypes = new Set(['welcome', 'leave', 'promote', 'demote', 'bot']);
      const type = allowedTypes.has(String(req.body?.eventType || '')) ? String(req.body.eventType) : 'welcome';
      const allowedRoles = new Set(['owner', 'admin', 'premium', 'user', 'bot']);
      const auraRole = allowedRoles.has(String(req.body?.auraRole || '')) ? String(req.body.auraRole) : 'user';
      const avatarBuffer = decodeImageDataUrl(req.body?.avatarDataUrl);

      const cardBuf: Buffer = await canvasLib.renderEventCard({
        type,
        auraRole,
        userName: String(req.body?.userName || 'Neara Member').trim().slice(0, 32),
        userTag: String(req.body?.userTag || '6281234567890').trim().slice(0, 24),
        groupName: String(req.body?.groupName || 'Komunitas Neara Bot').trim().slice(0, 32),
        headline: typeof req.body?.headline === 'string' && req.body.headline.trim() ? req.body.headline.trim().slice(0, 40) : undefined,
        subtitle: typeof req.body?.subtitle === 'string' && req.body.subtitle.trim() ? req.body.subtitle.trim().slice(0, 64) : undefined,
        avatarBuffer: avatarBuffer || undefined,
      });

      const fileName = `neara-card-${type}-${auraRole}.png`;
      const previewWebp = await makeCanvasPreviewWebp(cardBuf);
      const previewMime = previewWebp === cardBuf ? 'image/png' : 'image/webp';
      const previewToken = storeCanvasFile(previewWebp, previewMime, `preview-${type}.webp`);
      const downloadToken = storeCanvasFile(cardBuf, 'image/png', fileName);
      const command = type === 'bot' ? `${prefix}testcard bot` : `${prefix}testcard ${type} ${auraRole}`;
      res.json({
        mode: 'testcard',
        previewUrl: `/api/canvas/file/${previewToken}`,
        downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        mimeType: 'image/png',
        fileName,
        size: cardBuf.length,
        width: 1024,
        height: 512,
        command,
      });
      return;
    }

    if (mode === 'profile') {
      const allowedRoles = new Set(['owner', 'admin', 'premium', 'user', 'bot']);
      const auraRole = allowedRoles.has(String(req.body?.auraRole || '')) ? String(req.body.auraRole) : 'owner';
      const avatarBuffer = decodeImageDataUrl(req.body?.avatarDataUrl);
      const numRaw = String(req.body?.number || settings.owner.number).trim().slice(0, 24);
      const roleLabels: Record<string, string> = {
        owner: 'MAIN OWNER',
        admin: 'ADMIN GRUP',
        premium: 'PREMIUM',
        user: 'CUSTOMER',
        bot: 'NEARABOT',
      };

      const cardBuf: Buffer = await canvasLib.renderProfileCard({
        auraRole,
        roleKey: auraRole === 'owner' ? 'mainowner' : auraRole,
        roleBadge: roleLabels[auraRole] || 'USER',
        name: String(req.body?.name || settings.owner.name).trim().slice(0, 28),
        number: numRaw,
        bio: String(req.body?.bio || 'Dekat Meski Jauh — Neara Bot').trim().slice(0, 64),
        level: Math.max(1, Math.min(999, Number(req.body?.level) || 12)),
        xp: Math.max(0, Number(req.body?.xp) || 140),
        balanceText: String(req.body?.balanceText || 'Rp250.000').trim().slice(0, 18),
        commandCount: Math.max(0, Number(req.body?.commandCount) || 48),
        gameWins: Math.max(0, Number(req.body?.gameWins) || 9),
        promoOptIn: Boolean(req.body?.promoOptIn),
        joinedAt: req.body?.joinedAt || new Date().toISOString(),
        avatarBuffer: avatarBuffer || undefined,
      });

      const fileName = `neara-profile-${auraRole}.png`;
      const previewWebp = await makeCanvasPreviewWebp(cardBuf);
      const previewMime = previewWebp === cardBuf ? 'image/png' : 'image/webp';
      const previewToken = storeCanvasFile(previewWebp, previewMime, `preview-profile-${auraRole}.webp`);
      const downloadToken = storeCanvasFile(cardBuf, 'image/png', fileName);
      res.json({
        mode: 'profile',
        previewUrl: `/api/canvas/file/${previewToken}`,
        downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        mimeType: 'image/png',
        fileName,
        size: cardBuf.length,
        width: 1024,
        height: 580,
        command: `${prefix}profile`,
      });
      return;
    }

    if (mode === 'booth_syarat') {
      const cardBuf: Buffer = await boothLib.renderBoothRequirementCard({
        userName: String(req.body?.userName || 'Kak').trim().slice(0, 28),
        ownerIg: String(req.body?.ownerIg || boothLib.BOOTH_IG_ACCOUNTS.owner).trim().slice(0, 32),
        botIg: String(req.body?.botIg || boothLib.BOOTH_IG_ACCOUNTS.bot).trim().slice(0, 32),
      });
      const fileName = 'neara-booth-syarat.png';
      const previewWebp = await makeCanvasPreviewWebp(cardBuf);
      const previewMime = previewWebp === cardBuf ? 'image/png' : 'image/webp';
      const previewToken = storeCanvasFile(previewWebp, previewMime, 'preview-syarat.webp');
      const downloadToken = storeCanvasFile(cardBuf, 'image/png', fileName);
      res.json({
        mode: 'booth_syarat',
        previewUrl: `/api/canvas/file/${previewToken}`,
        downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        mimeType: 'image/png',
        fileName,
        size: cardBuf.length,
        width: 1024,
        height: 600,
        command: `${prefix}booth syarat`,
      });
      return;
    }

    if (mode === 'confess') {
      const kind = String(req.body?.kind || 'confess').toLowerCase() === 'menfess' ? 'menfess' : 'confess';
      const allowedLimits = [25, 90, 9999999999999];
      const requestedMax = Number(req.body?.maxMessages);
      const maxMessages = allowedLimits.includes(requestedMax) ? requestedMax : 25;
      const cardBuf: Buffer = await canvasLib.renderConfessCard({
        kind,
        maxMessages,
      });
      const fileName = `neara-${kind}-salpriadi.png`;
      const previewWebp = await makeCanvasPreviewWebp(cardBuf);
      const previewMime = previewWebp === cardBuf ? 'image/png' : 'image/webp';
      const previewToken = storeCanvasFile(previewWebp, previewMime, `preview-${kind}.webp`);
      const downloadToken = storeCanvasFile(cardBuf, 'image/png', fileName);
      res.json({
        mode: 'confess',
        previewUrl: `/api/canvas/file/${previewToken}`,
        downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        mimeType: 'image/png',
        fileName,
        size: cardBuf.length,
        width: 1024,
        height: 580,
        command: `${prefix}${kind} 081234567890, Hai, ada pesan rahasia buat kamu!`,
      });
      return;
    }

    res.status(400).json({ error: 'Mode canvas tidak dikenali.' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal merender canvas.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/preview/game', async (req: Request, res: Response) => {
  try {
    const game = String(req.body?.game || 'ulartangga').toLowerCase().trim();
    const prefix = db.getSettings().prefix || '.';
    const gameCanvas = require(path.join(BOT_ROOT, 'plugins', 'entertainment', 'gameCanvas.js'));
    const colors = gameCanvas.PLAYER_COLORS;

    let pngBuf: Buffer;
    const fileName = `neara-game-${game}.png`;
    let command = `${prefix}${game}`;
    let width = 780;
    let height = 900;
    let description = '';

    if (game === 'ulartangga') {
      const sampleRoom = {
        status: 'playing',
        gridSize: 6,
        maxTile: 36,
        turnIdx: 1,
        lastEvent: 'Raka naik tangga 14 → 26! Giliran: Nadia',
        ladders: { 3: 15, 8: 22, 14: 26, 20: 32 },
        snakes: { 18: 6, 24: 11, 30: 16, 34: 21 },
        players: [
          { id: '1', name: 'Raka', pos: 26, color: colors[0] },
          { id: '2', name: 'Nadia', pos: 19, color: colors[1] },
          { id: '3', name: 'Bima', pos: 12, color: colors[2] },
          { id: '4', name: 'Salsa', pos: 5, color: colors[3] },
        ],
      };
      pngBuf = await gameCanvas.renderSnakeLadderBoard(sampleRoom);
      command = `${prefix}ulartangga`;
      description = 'Mode singkat 6x6 (36 kotak) — cepat selesai dengan 4 tangga, 4 ular, dan bidak besar.';
    } else if (game === 'ludo') {
      const sampleRoom = {
        status: 'playing',
        turnIdx: 0,
        lastEvent: 'Giliran Handi · lempar dadu dengan .ludo roll',
        players: [
          { id: '1', name: 'Handi', tokens: [12, 52] },
          { id: '2', name: 'Ndii', tokens: [6, -1] },
          { id: '3', name: 'Rina', tokens: [24, 38] },
          { id: '4', name: 'Dito', tokens: [-1, 45] },
        ],
      };
      pngBuf = await gameCanvas.renderLudoBoard(sampleRoom);
      width = 760;
      height = 880;
      command = `${prefix}ludo`;
      description = 'Papan Ludo 4 warna klasik lengkap dengan jalur aman, rumah, dan progres bidak.';
    } else if (game === 'monopoli') {
      const sampleTiles = [
        { name: 'MULAI', sub: '+Rp200' },
        { name: 'Bandung', price: 100, groupColor: '#8b5cf6', ownerId: '1' },
        { name: 'Dana Umum', sub: 'Kartu' },
        { name: 'Jakarta', price: 140, groupColor: '#8b5cf6', ownerId: '1' },
        { name: 'Pajak', sub: '-Rp100' },
        { name: 'PENJARA', sub: 'Mampir' },
        { name: 'Jogja', price: 160, groupColor: '#ec4899', ownerId: '2' },
        { name: 'Kesempatan', sub: 'Kartu' },
        { name: 'Surabaya', price: 180, groupColor: '#ec4899', ownerId: null },
        { name: 'Malang', price: 190, groupColor: '#ec4899', ownerId: '3' },
        { name: 'PARKIR', sub: 'Pot Bebas' },
        { name: 'Bali', price: 240, groupColor: '#f59e0b', ownerId: '2' },
        { name: 'Stasiun', price: 200, groupColor: '#64748b', ownerId: null },
        { name: 'Lombok', price: 260, groupColor: '#f59e0b', ownerId: '4' },
        { name: 'Dana Umum', sub: 'Kartu' },
        { name: 'KE PENJARA', sub: 'Masuk' },
        { name: 'Medan', price: 280, groupColor: '#10b981', ownerId: null },
        { name: 'Makassar', price: 300, groupColor: '#10b981', ownerId: '3' },
        { name: 'Pajak Mewah', sub: '-Rp150' },
        { name: 'SCBD', price: 360, groupColor: '#3b82f6', ownerId: '1' },
      ];
      const sampleRoom = {
        status: 'playing',
        turnIdx: 1,
        freePot: 350,
        lastEvent: 'Ndii mendarat di Surabaya · siap dibeli!',
        pendingBuy: { tileIdx: 8 },
        tiles: sampleTiles,
        players: [
          { id: '1', name: 'Handi', pos: 19, money: 1120 },
          { id: '2', name: 'Ndii', pos: 8, money: 980 },
          { id: '3', name: 'Alya', pos: 13, money: 1250 },
          { id: '4', name: 'Zaki', pos: 4, money: 840 },
        ],
      };
      pngBuf = await gameCanvas.renderMonopolyBoard(sampleRoom);
      width = 820;
      height = 900;
      command = `${prefix}monopoli`;
      description = 'Papan Monopoli kota Indonesia dengan kepemilikan properti, Pot Bebas, dan saldo.';
    } else if (game === 'uno') {
      const sampleRoom = {
        status: 'playing',
        dir: 1,
        turnIdx: 2,
        currentColor: 'B',
        topCard: { color: 'B', value: '7' },
        deck: new Array(64).fill(null),
        lastEvent: 'Raka melempar Biru 7 · giliran Maya',
        players: [
          { id: '1', name: 'Raka', hand: new Array(4) },
          { id: '2', name: 'Dina', hand: new Array(6) },
          { id: '3', name: 'Maya', hand: new Array(1) },
          { id: '4', name: 'Fajar', hand: new Array(5) },
        ],
      };
      pngBuf = await gameCanvas.renderUnoTable(sampleRoom);
      width = 820;
      height = 560;
      command = `${prefix}uno`;
      description = 'Meja UNO gelap dengan warna aktif, tumpukan deck, arah giliran, dan kartu tangan lewat DM.';
    } else if (game === 'poker') {
      const sampleRoom = {
        status: 'playing',
        stage: 'turn',
        pot: 480,
        dealerIdx: 0,
        turnIdx: 2,
        lastEvent: 'Turn dibuka: 7♣ · Raise / Call / Fold',
        community: [
          { rank: 'A', suit: 'S' },
          { rank: 'K', suit: 'H' },
          { rank: 'Q', suit: 'S' },
          { rank: '7', suit: 'C' },
          null,
        ],
        players: [
          { id: '1', name: 'Handi', chips: 920, bet: 120, folded: false, allIn: false },
          { id: '2', name: 'Rama', chips: 760, bet: 120, folded: false, allIn: false },
          { id: '3', name: 'Sinta', chips: 1050, bet: 120, folded: false, allIn: false },
          { id: '4', name: 'Aldi', chips: 640, bet: 40, folded: true, allIn: false },
        ],
      };
      pngBuf = await gameCanvas.renderPokerTable(sampleRoom);
      width = 840;
      height = 580;
      command = `${prefix}poker`;
      description = "Meja Texas Hold'em Poker dengan 5 kartu komunitas, pot, chip, dan status fold/all-in.";
    } else {
      res.status(400).json({ error: 'Jenis game tidak dikenal.' });
      return;
    }

    const previewWebp = await makeCanvasPreviewWebp(pngBuf);
    const previewMime = previewWebp === pngBuf ? 'image/png' : 'image/webp';
    const previewToken = storeCanvasFile(previewWebp, previewMime, `preview-game-${game}.webp`);
    const downloadToken = storeCanvasFile(pngBuf, 'image/png', fileName);

    res.json({
      game,
      previewUrl: `/api/canvas/file/${previewToken}`,
      downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
      mimeType: 'image/png',
      fileName,
      size: pngBuf.length,
      width,
      height,
      command,
      description,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal merender preview game.';
    res.status(500).json({ error: message });
  }
});

// ---- Fitur Neara: Interactive API Catalog & Safe Feature Runner (Admin & User) ----
const FEATURE_RATE_WINDOW_MS = 60 * 1000;
const FEATURE_RATE_MAX_PUBLIC = 30;
const featureRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkPublicFeatureRateLimit(req: Request): boolean {
  const ip = String(req.ip || req.socket?.remoteAddress || 'anon').slice(0, 64);
  const now = Date.now();
  const bucket = featureRateBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    if (featureRateBuckets.size > 500) {
      for (const [k, v] of featureRateBuckets.entries()) {
        if (v.resetAt <= now) featureRateBuckets.delete(k);
      }
    }
    featureRateBuckets.set(ip, { count: 1, resetAt: now + FEATURE_RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= FEATURE_RATE_MAX_PUBLIC) return false;
  bucket.count += 1;
  return true;
}

async function renderSampleGameBoard(gameKey: string) {
  const gameCanvas = require(path.join(BOT_ROOT, 'plugins', 'entertainment', 'gameCanvas.js'));
  const colors = gameCanvas.PLAYER_COLORS;
  if (gameKey === 'ulartangga') {
    const buf = await gameCanvas.renderSnakeLadderBoard({
      status: 'playing',
      gridSize: 6,
      maxTile: 36,
      turnIdx: 1,
      lastEvent: 'Raka naik tangga 14 → 26! Giliran: Nadia',
      ladders: { 3: 15, 8: 22, 14: 26, 20: 32 },
      snakes: { 18: 6, 24: 11, 30: 16, 34: 21 },
      players: [
        { id: '1', name: 'Raka', pos: 26, color: colors[0] },
        { id: '2', name: 'Nadia', pos: 19, color: colors[1] },
        { id: '3', name: 'Bima', pos: 12, color: colors[2] },
        { id: '4', name: 'Salsa', pos: 5, color: colors[3] },
      ],
    });
    return { buffer: buf, width: 780, height: 900, caption: 'Mode singkat 6×6 (36 petak) — 4 tangga, 4 ular.' };
  }
  if (gameKey === 'ludo') {
    const buf = await gameCanvas.renderLudoBoard({
      status: 'playing',
      turnIdx: 0,
      lastEvent: 'Giliran Handi · lempar dadu dengan .ludo roll',
      players: [
        { id: '1', name: 'Handi', tokens: [12, 52] },
        { id: '2', name: 'Ndii', tokens: [6, -1] },
        { id: '3', name: 'Rina', tokens: [24, 38] },
        { id: '4', name: 'Dito', tokens: [-1, 45] },
      ],
    });
    return { buffer: buf, width: 760, height: 880, caption: 'Papan Ludo 4 warna presisi lengkap dengan jalur aman.' };
  }
  if (gameKey === 'monopoli') {
    const buf = await gameCanvas.renderMonopolyBoard({
      status: 'playing',
      turnIdx: 1,
      freePot: 350,
      lastEvent: 'Ndii mendarat di Surabaya · siap dibeli!',
      pendingBuy: { tileIdx: 8 },
      tiles: [
        { name: 'MULAI', sub: '+Rp200' },
        { name: 'Bandung', price: 100, groupColor: '#8b5cf6', ownerId: '1' },
        { name: 'Dana Umum', sub: 'Kartu' },
        { name: 'Jakarta', price: 140, groupColor: '#8b5cf6', ownerId: '1' },
        { name: 'Pajak', sub: '-Rp100' },
        { name: 'PENJARA', sub: 'Mampir' },
        { name: 'Jogja', price: 160, groupColor: '#ec4899', ownerId: '2' },
        { name: 'Kesempatan', sub: 'Kartu' },
        { name: 'Surabaya', price: 180, groupColor: '#ec4899', ownerId: null },
        { name: 'Malang', price: 190, groupColor: '#ec4899', ownerId: '3' },
        { name: 'PARKIR', sub: 'Pot Bebas' },
        { name: 'Bali', price: 240, groupColor: '#f59e0b', ownerId: '2' },
        { name: 'Stasiun', price: 200, groupColor: '#64748b', ownerId: null },
        { name: 'Lombok', price: 260, groupColor: '#f59e0b', ownerId: '4' },
        { name: 'Dana Umum', sub: 'Kartu' },
        { name: 'KE PENJARA', sub: 'Masuk' },
        { name: 'Medan', price: 280, groupColor: '#10b981', ownerId: null },
        { name: 'Makassar', price: 300, groupColor: '#10b981', ownerId: '3' },
        { name: 'Pajak Mewah', sub: '-Rp150' },
        { name: 'SCBD', price: 360, groupColor: '#3b82f6', ownerId: '1' },
      ],
      players: [
        { id: '1', name: 'Handi', pos: 19, money: 1120 },
        { id: '2', name: 'Ndii', pos: 8, money: 980 },
        { id: '3', name: 'Alya', pos: 13, money: 1250 },
        { id: '4', name: 'Zaki', pos: 4, money: 840 },
      ],
    });
    return { buffer: buf, width: 820, height: 900, caption: 'Papan Monopoli kota Indonesia dengan properti & Pot Bebas.' };
  }
  if (gameKey === 'uno') {
    const buf = await gameCanvas.renderUnoTable({
      status: 'playing',
      dir: 1,
      turnIdx: 2,
      currentColor: 'B',
      topCard: { color: 'B', value: '7' },
      deck: new Array(64).fill(null),
      lastEvent: 'Raka melempar Biru 7 · giliran Maya',
      players: [
        { id: '1', name: 'Raka', hand: new Array(4) },
        { id: '2', name: 'Dina', hand: new Array(6) },
        { id: '3', name: 'Maya', hand: new Array(1) },
        { id: '4', name: 'Fajar', hand: new Array(5) },
      ],
    });
    return { buffer: buf, width: 820, height: 560, caption: 'Meja kartu UNO dengan warna aktif, arah putaran & jumlah kartu.' };
  }
  const buf = await gameCanvas.renderPokerTable({
    status: 'playing',
    stage: 'turn',
    pot: 480,
    dealerIdx: 0,
    turnIdx: 2,
    lastEvent: 'Turn dibuka: 7♣ · Raise / Call / Fold',
    community: [
      { rank: 'A', suit: 'S' },
      { rank: 'K', suit: 'H' },
      { rank: 'Q', suit: 'S' },
      { rank: '7', suit: 'C' },
      null,
    ],
    players: [
      { id: '1', name: 'Handi', chips: 920, bet: 120, folded: false, allIn: false },
      { id: '2', name: 'Rama', chips: 760, bet: 120, folded: false, allIn: false },
      { id: '3', name: 'Sinta', chips: 1050, bet: 120, folded: false, allIn: false },
      { id: '4', name: 'Aldi', chips: 640, bet: 40, folded: true, allIn: false },
    ],
  });
  return { buffer: buf, width: 840, height: 580, caption: "Meja Texas Hold'em Poker dengan 5 kartu komunitas & pot." };
}

app.get('/api/features/catalog', (req: Request, res: Response) => {
  const auth = getAuthenticatedPanelUser(req);
  const isAdmin = Boolean(auth && auth.user.role === 'admin');
  const catalog = featureCatalog.getPublicCatalog();
  const prefix = String(db.getSettings().prefix || '.');
  res.json({
    ...catalog,
    prefix,
    isAdmin,
    viewerRole: isAdmin ? 'admin' : auth ? 'user' : 'guest',
  });
});

async function handleRunFeature(req: Request, res: Response) {
  const startedAt = Date.now();
  const method = req.method.toUpperCase() === 'GET' ? 'GET' : 'POST';
  const featureId = String(req.params.featureId || '').trim();
  const feature = featureCatalog.getFeatureById(featureId);

  if (!feature) {
    res.status(404).json({ ok: false, error: 'Fitur tidak ditemukan dalam katalog.' });
    return;
  }

  if (Array.isArray(feature.methods) && !feature.methods.includes(method)) {
    res.status(405).json({
      ok: false,
      error: `Fitur ini hanya mendukung metode ${feature.methods.join(' / ')}.`,
    });
    return;
  }

  const auth = getAuthenticatedPanelUser(req);
  const isAdmin = Boolean(auth && auth.user.role === 'admin');

  if (feature.access !== 'public' && !isAdmin) {
    res.status(403).json({
      ok: false,
      error: `Fitur ini khusus ${feature.access === 'owner' ? 'Owner' : 'Admin'}. Silakan login sebagai Admin di Panel Hosting.`,
    });
    return;
  }

  if (!isAdmin && !checkPublicFeatureRateLimit(req)) {
    res.status(429).json({
      ok: false,
      error: 'Terlalu banyak percobaan dalam 1 menit. Tunggu sebentar lalu coba lagi.',
    });
    return;
  }

  const rawParams: Record<string, unknown> =
    method === 'GET' ? (req.query as Record<string, unknown>) : (req.body && typeof req.body === 'object' ? req.body : {});

  const validatedParams: Record<string, string> = {};
  for (const field of feature.fields || []) {
    const rawVal = rawParams[field.name];
    const strVal =
      rawVal === undefined || rawVal === null
        ? String(field.defaultValue ?? '')
        : String(rawVal).trim();

    if (field.required && !strVal) {
      res.status(400).json({
        ok: false,
        error: `Field "${field.label}" wajib diisi.`,
      });
      return;
    }

    if (field.type === 'url' && strVal && !featureCatalog.isSafeHttpUrl(strVal)) {
      res.status(400).json({
        ok: false,
        error: `Field "${field.label}" harus berupa URL publik http:// atau https:// yang valid.`,
      });
      return;
    }

    if (field.type === 'select' && Array.isArray(field.options) && strVal) {
      const allowedValues = new Set(field.options.map((o: { value: string }) => String(o.value)));
      if (!allowedValues.has(strVal)) {
        res.status(400).json({
          ok: false,
          error: `Pilihan untuk "${field.label}" tidak valid.`,
        });
        return;
      }
    }

    validatedParams[field.name] =
      field.type === 'textarea'
        ? featureCatalog.cleanMultiLine(strVal, 500)
        : featureCatalog.cleanSingleLine(strVal, field.type === 'url' ? 350 : 220);
  }

  const prefix = String(db.getSettings().prefix || '.');
  const commandText = feature.buildCommand(validatedParams, prefix);

  try {
    if (feature.specialRenderer === 'photobooth') {
      const boothLib = require(path.join(BOT_ROOT, 'lib', 'boothRenderer.js'));
      const style = validatedParams.style || 'salpriadi';
      const slots = Math.min(4, Math.max(1, Number(validatedParams.slots) || 4));
      const stripMode = validatedParams.stripMode === '2strip' ? '2strip' : 'single';
      const caption = validatedParams.caption || '@nearahost.id';
      const rendered = await boothLib.renderPhotobooth({ style, slots, stripMode, format: 'png', caption });
      const fileName = `neara-pbooth-${style}-${slots}slot-${stripMode}.png`;
      const downloadToken = storeCanvasFile(rendered.buffer, 'image/png', fileName);
      const previewToken = storeCanvasFile(rendered.buffer, 'image/png', `preview-${fileName}`);
      res.json({
        ok: true,
        featureId: feature.id,
        method,
        command: commandText,
        access: feature.access,
        durationMs: Date.now() - startedAt,
        reply: `Preview Photobooth berhasil dirender (${style}, ${slots} foto, ${stripMode}, ${rendered.width}×${rendered.height}px).\nKirim foto di WhatsApp dengan caption ${commandText} untuk memasukkan fotomu.`,
        media: {
          type: 'image',
          mimeType: 'image/png',
          fileName,
          size: rendered.buffer.length,
          dataUrl: `/api/canvas/file/${previewToken}`,
          downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        },
        buttons: [],
      });
      return;
    }

    if (feature.specialRenderer === 'confess_preview') {
      const canvasLib = require(path.join(BOT_ROOT, 'lib', 'canvas.js'));
      const cardBuf = await canvasLib.renderConfessCard({ kind: 'confess', maxMessages: 25 });
      const fileName = 'neara-confess-preview.png';
      const previewToken = storeCanvasFile(cardBuf, 'image/png', fileName);
      const downloadToken = storeCanvasFile(cardBuf, 'image/png', fileName);
      const alias = validatedParams.alias || 'Pengagum Rahasia';
      const pesan = validatedParams.pesan || '';
      res.json({
        ok: true,
        featureId: feature.id,
        method,
        command: commandText,
        access: feature.access,
        durationMs: Date.now() - startedAt,
        reply: `PESAN ANONIM (PREVIEW)\nDari: ${alias} (identitas disembunyikan)\n\n"${pesan}"\n\nDi WhatsApp, gunakan: ${prefix}confess <nomor>, <pesan>`,
        media: {
          type: 'image',
          mimeType: 'image/png',
          fileName,
          size: cardBuf.length,
          dataUrl: `/api/canvas/file/${previewToken}`,
          downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        },
        buttons: [],
      });
      return;
    }

    if (feature.specialRenderer === 'game_board') {
      const gameKey = String(feature.gameKey || 'ulartangga');
      const rendered = await renderSampleGameBoard(gameKey);
      const fileName = `neara-game-${gameKey}.png`;
      const previewToken = storeCanvasFile(rendered.buffer, 'image/png', fileName);
      const downloadToken = storeCanvasFile(rendered.buffer, 'image/png', fileName);
      res.json({
        ok: true,
        featureId: feature.id,
        method,
        command: commandText,
        access: feature.access,
        durationMs: Date.now() - startedAt,
        reply: `${rendered.caption}\nMulai main bersama teman di grup WhatsApp dengan perintah ${commandText}.`,
        media: {
          type: 'image',
          mimeType: 'image/png',
          fileName,
          size: rendered.buffer.length,
          dataUrl: `/api/canvas/file/${previewToken}`,
          downloadUrl: `/api/canvas/file/${downloadToken}?download=1`,
        },
        buttons: [],
      });
      return;
    }

    // Run real Neara Bot command handler (sandboxed non-privileged identity for non-admin callers)
    const senderNumber = isAdmin ? settings.owner.number : '6289900000099';
    const senderName = isAdmin
      ? auth?.user.name || settings.owner.name
      : auth?.user.name || 'Pengunjung Web';

    const result = await handleMessage(commandText, {
      senderNumber,
      senderName,
      chatId: `${senderNumber}@s.whatsapp.net`,
      isGroup: false,
      isGroupAdmin: false,
      aiClient: runAiPrompt,
      silentSend: true,
    });

    res.json({
      ok: true,
      featureId: feature.id,
      method,
      command: commandText,
      access: feature.access,
      durationMs: Date.now() - startedAt,
      reply: String(result?.reply || 'Command selesai tanpa balasan teks.'),
      media: result?.media || null,
      buttons: Array.isArray(result?.buttons) ? result.buttons : [],
      plugin: result?.plugin || null,
    });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      featureId: feature.id,
      method,
      command: commandText,
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Gagal menjalankan fitur.',
    });
  }
}

app.get('/api/features/run/:featureId', handleRunFeature);
app.post('/api/features/run/:featureId', handleRunFeature);

// Plugin Management API
app.post('/api/plugins/:name/toggle', (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || '');
    const enabled = Boolean(req.body?.enabled);
    const updated = pluginManager.setEnabled(name, enabled);
    res.json({ plugin: updated, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengubah status plugin.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/plugins/:name/reload', (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || 'all');
    const result = pluginManager.reload(name);
    res.json({ result, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memuat ulang plugin.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/plugins/:name/source', (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || '');
    const data = pluginManager.getSource(name);
    res.json(data);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Plugin tidak ditemukan.';
    res.status(404).json({ error: message });
  }
});

app.post('/api/plugins/install', (req: Request, res: Response) => {
  try {
    const category = String(req.body?.category || 'custom');
    const filename = String(req.body?.filename || '');
    const sourceCode = String(req.body?.sourceCode || '');
    const installed = pluginManager.install(category, filename, sourceCode);
    res.json({ plugin: installed, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memasang plugin.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/plugins/:name', (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || '');
    const removed = pluginManager.remove(name);
    res.json({ removed, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus plugin.';
    res.status(400).json({ error: message });
  }
});

// Direct Business Management APIs (wired through real Neara.js plugins or DB)
app.post('/api/products', (req: Request, res: Response) => {
  try {
    const requestedId = String(req.body?.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const name = String(req.body?.name || '').trim();
    const price = Number(req.body?.price);
    const stock = req.body?.stock !== undefined && req.body?.stock !== '' ? Number(req.body.stock) : 10;
    const category = String(req.body?.category || 'Hosting').trim() || 'Hosting';
    const description = String(req.body?.description || '').trim() || 'Produk digital resmi Neara Store.';

    if (!name || !Number.isFinite(price) || price < 0) {
      res.status(400).json({ error: 'Nama produk dan harga valid (>= 0) wajib diisi.' });
      return;
    }
    if (!Number.isFinite(stock) || stock < 0) {
      res.status(400).json({ error: 'Stok harus berupa angka 0 atau lebih.' });
      return;
    }

    const products = db.read('products') as Array<{ id: string }>;
    const finalId =
      !requestedId || requestedId.toLowerCase() === 'auto'
        ? nextSequentialId('PXNH', products.map((p) => p.id), 2)
        : requestedId.toUpperCase();

    if (products.some((p) => p.id.toLowerCase() === finalId.toLowerCase())) {
      res.status(400).json({ error: `ID produk "${finalId}" sudah digunakan. Silakan edit produk tersebut.` });
      return;
    }

    const now = new Date().toISOString();
    const entry = {
      id: finalId,
      name,
      category,
      price: Math.round(price),
      discountPercent: 0,
      stock: Math.round(stock),
      description,
      active: true,
      createdBy: settings.owner.number,
      createdAt: now,
      updatedAt: now,
    };
    products.push(entry);
    db.write('products', products);
    res.json({ product: entry, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menambah produk.';
    res.status(400).json({ error: message });
  }
});

app.patch('/api/products/:id', (req: Request, res: Response) => {
  try {
    const prodId = String(req.params.id || '').toLowerCase();
    const products = db.read('products');
    const idx = products.findIndex((p: { id: string }) => p.id.toLowerCase() === prodId);
    if (idx === -1) {
      res.status(404).json({ error: 'Produk tidak ditemukan.' });
      return;
    }
    const current = products[idx];
    if (req.body?.name !== undefined) current.name = String(req.body.name).trim();
    if (req.body?.price !== undefined) current.price = Math.max(0, Math.round(Number(req.body.price) || 0));
    if (req.body?.stock !== undefined) current.stock = Math.max(0, Math.round(Number(req.body.stock) || 0));
    if (req.body?.discountPercent !== undefined) {
      current.discountPercent = Math.min(95, Math.max(0, Math.round(Number(req.body.discountPercent) || 0)));
    }
    if (req.body?.category !== undefined) current.category = String(req.body.category).trim();
    if (req.body?.description !== undefined) current.description = String(req.body.description).trim();
    current.updatedAt = new Date().toISOString();
    products[idx] = current;
    db.write('products', products);
    res.json({ product: current, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui produk.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/products/:id', async (req: Request, res: Response) => {
  try {
    const prodId = String(req.params.id || '').trim();
    const result = await handleMessage(`.delproduct ${prodId}`, {
      senderNumber: settings.owner.number,
      senderName: settings.owner.name,
      silentSend: true,
    });
    res.json({ result, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus produk.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/orders/:id/confirm', async (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.id || '').trim();
    const ref = String(req.body?.reference || '').trim();
    const result = await handleMessage(`.confirmtx ${orderId}|${ref}`, {
      senderNumber: settings.owner.number,
      senderName: settings.owner.name,
      silentSend: true,
    });
    res.json({ result, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memverifikasi pembayaran.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/orders/:id/status', (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.id || '').toUpperCase();
    const nextStatus = String(req.body?.status || '').trim();
    const allowed = ['Menunggu Pembayaran', 'Diproses', 'Selesai', 'Dibatalkan'];
    if (!allowed.includes(nextStatus)) {
      res.status(400).json({ error: 'Status pesanan tidak valid.' });
      return;
    }
    const orders = db.read('orders');
    const idx = orders.findIndex((o: { id: string }) => o.id.toUpperCase() === orderId);
    if (idx === -1) {
      res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
      return;
    }
    orders[idx].status = nextStatus;
    orders[idx].updatedAt = new Date().toISOString();
    db.write('orders', orders);
    res.json({ order: orders[idx], state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui status pesanan.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/orders/completed/all', (_req: Request, res: Response) => {
  try {
    const orders = db.read('orders') as Array<{ id: string; status?: string }>;
    const remaining = orders.filter((o) => o.status !== 'Selesai');
    const removedCount = orders.length - remaining.length;
    if (removedCount === 0) {
      res.status(400).json({ error: 'Tidak ada pesanan selesai untuk dihapus.' });
      return;
    }
    db.write('orders', remaining);
    res.json({ removedCount, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus pesanan selesai.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/orders/:id', (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.id || '').toUpperCase();
    const orders = db.read('orders') as Array<{ id: string; status?: string }>;
    const idx = orders.findIndex((o) => o.id.toUpperCase() === orderId);
    if (idx === -1) {
      res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
      return;
    }
    if (orders[idx].status !== 'Selesai') {
      res.status(400).json({ error: 'Hanya pesanan berstatus Selesai yang dapat dihapus.' });
      return;
    }
    const [removed] = orders.splice(idx, 1);
    db.write('orders', orders);
    res.json({ removed, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus pesanan.';
    res.status(400).json({ error: message });
  }
});

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

app.get('/api/transactions/export', (req: Request, res: Response) => {
  try {
    const format = String(req.query.format || 'csv').toLowerCase() === 'json' ? 'json' : 'csv';
    const transactions = db.read('transactions') as Array<Record<string, unknown>>;
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'json') {
      const fileName = `neara-transaksi-${stamp}.json`;
      const payload = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          total: transactions.length,
          transactions,
        },
        null,
        2
      );
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(payload);
      return;
    }

    const fileName = `neara-transaksi-${stamp}.csv`;
    const headers = [
      'ID Transaksi',
      'ID Pesanan',
      'Metode',
      'Referensi Gateway',
      'Nominal (IDR)',
      'Status Pembayaran',
      'Verifikator',
      'Waktu Dibuat',
    ];
    const rows = transactions.map((t) =>
      [
        t.id,
        t.orderId,
        t.method,
        t.gatewayRef || '',
        t.amount ?? 0,
        t.paymentStatus || '',
        t.verifiedBy || '',
        t.createdAt || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csv);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengekspor transaksi.';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/transactions', (_req: Request, res: Response) => {
  try {
    const transactions = db.read('transactions') as Array<Record<string, unknown>>;
    const removedCount = transactions.length;
    if (removedCount === 0) {
      res.status(400).json({ error: 'Tidak ada transaksi untuk dihapus.' });
      return;
    }
    db.write('transactions', []);
    res.json({ removedCount, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus semua transaksi.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/transactions/:id', (req: Request, res: Response) => {
  try {
    const txId = String(req.params.id || '').toUpperCase();
    const transactions = db.read('transactions') as Array<{ id: string }>;
    const idx = transactions.findIndex((t) => String(t.id || '').toUpperCase() === txId);
    if (idx === -1) {
      res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      return;
    }
    const [removed] = transactions.splice(idx, 1);
    db.write('transactions', transactions);
    res.json({ removed, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus transaksi.';
    res.status(400).json({ error: message });
  }
});

// Owners API (strict Main Owner protection)
app.post('/api/owners', (req: Request, res: Response) => {
  try {
    const added = db.addOwner({
      number: req.body?.number,
      name: req.body?.name,
      role: req.body?.role || 'Administrator',
      addedBy: settings.owner.number,
    });
    res.json({ owner: added, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menambahkan owner.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/owners/:number', (req: Request, res: Response) => {
  try {
    const removed = db.removeOwner(String(req.params.number || ''));
    res.json({ removed, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Owner tidak dapat dihapus.';
    res.status(403).json({ error: message });
  }
});

// Group Bot Access API (synced with WhatsApp .setbotuse)
function parseGroupSelectorIndices(rawSelector: string, sortedGroups: Array<{ id: string }>): {
  ids: string[];
  skipped: string[];
  isAll: boolean;
} {
  const cleaned = String(rawSelector || '').trim();
  if (!cleaned) return { ids: [], skipped: [], isAll: false };

  const lower = cleaned.toLowerCase();
  if (lower === 'all' || lower === 'semua' || lower === '*') {
    return { ids: sortedGroups.map((g) => g.id), skipped: [], isAll: true };
  }

  const tokens = cleaned
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const matchedSet = new Set<string>();
  const skipped: string[] = [];

  for (const token of tokens) {
    const tLower = token.toLowerCase();
    if (tLower === 'all' || tLower === 'semua' || tLower === '*') {
      for (const g of sortedGroups) matchedSet.add(g.id);
      return { ids: Array.from(matchedSet), skipped, isAll: true };
    }
    if (/^\d+-\d+$/.test(token)) {
      const [startStr, endStr] = token.split('-');
      const start = Math.max(1, Number(startStr));
      const end = Math.min(sortedGroups.length, Number(endStr));
      if (start <= end && Number.isFinite(start) && Number.isFinite(end)) {
        for (let i = start; i <= end; i += 1) {
          if (sortedGroups[i - 1]) matchedSet.add(sortedGroups[i - 1].id);
        }
      } else {
        skipped.push(token);
      }
      continue;
    }
    if (/^\d+$/.test(token)) {
      const idx = Number(token);
      if (idx >= 1 && idx <= sortedGroups.length && sortedGroups[idx - 1]) {
        matchedSet.add(sortedGroups[idx - 1].id);
      } else {
        skipped.push(token);
      }
      continue;
    }
    if (token.endsWith('@g.us')) {
      const found = sortedGroups.find((g) => g.id === token);
      if (found) matchedSet.add(found.id);
      else skipped.push(token);
      continue;
    }
    skipped.push(token);
  }

  return { ids: Array.from(matchedSet), skipped, isAll: false };
}

app.patch('/api/groups/bot-access', (req: Request, res: Response) => {
  try {
    const mode = String(req.body?.mode || 'selected').toLowerCase();
    if (!['all', 'selected', 'only', 'except'].includes(mode)) {
      res.status(400).json({ error: 'Mode tidak valid. Gunakan: all, selected, only, atau except.' });
      return;
    }

    const rawGroups = db.read('groups');
    const groups = Array.isArray(rawGroups) ? rawGroups : [];
    if (groups.length === 0) {
      res.status(400).json({ error: 'Belum ada grup WhatsApp yang tercatat di database.' });
      return;
    }

    // Match exact sorting used by WhatsApp .setbotuse so numeric indices align 1:1
    const sortedGroups = [...groups]
      .filter((g) => g && g.id)
      .sort((a, b) =>
        String(a.name || 'Grup WhatsApp').localeCompare(String(b.name || 'Grup WhatsApp'), 'id', {
          sensitivity: 'base',
        })
      );

    const enabledFlag = typeof req.body?.enabled === 'boolean' ? req.body.enabled : true;
    const now = new Date().toISOString();

    if (mode === 'all') {
      for (const g of groups) {
        if (!g || !g.id) continue;
        g.botEnabled = enabledFlag;
        g.updatedAt = now;
      }
      db.write('groups', groups);
      const enabledCount = groups.filter((g) => g && g.id && g.botEnabled !== false).length;
      const disabledCount = groups.filter((g) => g && g.id && g.botEnabled === false).length;
      res.json({
        ok: true,
        mode,
        updatedCount: sortedGroups.length,
        enabledCount,
        disabledCount,
        skipped: [],
        state: buildStatePayload(),
      });
      return;
    }

    const normGroupId = (id: unknown) => String(id || '').trim().toLowerCase();
    const targetIds = new Set<string>();
    const skipped: string[] = [];

    if (Array.isArray(req.body?.groupIds)) {
      for (const rawId of req.body.groupIds) {
        const key = normGroupId(rawId);
        if (!key) continue;
        if (sortedGroups.some((g) => normGroupId(g.id) === key)) {
          targetIds.add(key);
        } else {
          skipped.push(String(rawId || '').trim());
        }
      }
    }

    if (typeof req.body?.selector === 'string' && req.body.selector.trim()) {
      const parsed = parseGroupSelectorIndices(req.body.selector, sortedGroups);
      for (const id of parsed.ids) targetIds.add(normGroupId(id));
      for (const s of parsed.skipped) skipped.push(s);
    }

    if (targetIds.size === 0) {
      res.status(400).json({
        error: 'Target grup tidak ditemukan. Pilih grup dari daftar atau masukkan all / angka (contoh: 1,3,5 atau 1-3).',
      });
      return;
    }

    let updatedCount = 0;
    for (const g of groups) {
      if (!g || !g.id) continue;
      const gKey = normGroupId(g.id);
      if (mode === 'selected') {
        if (targetIds.has(gKey)) {
          g.botEnabled = enabledFlag;
          g.updatedAt = now;
          updatedCount += 1;
        }
      } else if (mode === 'only') {
        const nextVal = targetIds.has(gKey);
        g.botEnabled = nextVal;
        g.updatedAt = now;
        updatedCount += 1;
      } else if (mode === 'except') {
        const nextVal = !targetIds.has(gKey);
        g.botEnabled = nextVal;
        g.updatedAt = now;
        updatedCount += 1;
      }
    }

    db.write('groups', groups);
    const enabledCount = groups.filter((g) => g && g.id && g.botEnabled !== false).length;
    const disabledCount = groups.filter((g) => g && g.id && g.botEnabled === false).length;
    res.json({
      ok: true,
      mode,
      updatedCount,
      enabledCount,
      disabledCount,
      skipped,
      state: buildStatePayload(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui izin grup bot.';
    res.status(500).json({ error: message });
  }
});

// Project Settings API
app.patch('/api/settings', (req: Request, res: Response) => {
  try {
    const patch: Record<string, unknown> = {};
    if (req.body?.prefix !== undefined) {
      const p = String(req.body.prefix).trim();
      if (p.length >= 1 && p.length <= 2) patch.prefix = p;
    }
    if (req.body?.mode === 'public' || req.body?.mode === 'self') {
      patch.mode = req.body.mode;
    }
    if (typeof req.body?.autoRead === 'boolean') {
      patch.autoRead = req.body.autoRead;
    }
    if (typeof req.body?.autoReplyFaq === 'boolean') {
      patch.autoReplyFaq = req.body.autoReplyFaq;
    }
    if (typeof req.body?.antiSpam === 'boolean') {
      patch.antiSpam = req.body.antiSpam;
    }
    if (typeof req.body?.handleSelfMessages === 'boolean') {
      patch.handleSelfMessages = req.body.handleSelfMessages;
    }
    if (typeof req.body?.ambientMode === 'boolean') {
      patch.ambientMode = req.body.ambientMode;
    }
    if (typeof req.body?.autoVnSummary === 'boolean') {
      patch.autoVnSummary = req.body.autoVnSummary;
    }
    if (typeof req.body?.voicePersona === 'string' && ALLOWED_VOICES.includes(req.body.voicePersona)) {
      patch.voicePersona = req.body.voicePersona;
    }
    if (typeof req.body?.stickerPackname === 'string' && req.body.stickerPackname.trim()) {
      patch.stickerPackname = req.body.stickerPackname.trim().slice(0, 64);
    }
    if (typeof req.body?.stickerAuthor === 'string' && req.body.stickerAuthor.trim()) {
      patch.stickerAuthor = req.body.stickerAuthor.trim().slice(0, 64);
    }
    if (typeof req.body?.welcomeMessage === 'string') {
      patch.welcomeMessage = req.body.welcomeMessage.trim().slice(0, 600);
    }
    if (req.body?.pairingNumber !== undefined) {
      const rawPairing = String(req.body.pairingNumber ?? '').trim();
      if (!rawPairing) {
        patch.pairingNumber = '';
      } else {
        const normalizedPairing = normalizeWaPhoneInput(rawPairing);
        if (normalizedPairing.length < 8 || normalizedPairing.length > 15) {
          res.status(400).json({
            error: 'Nomor WhatsApp Pairing Panel tidak valid. Gunakan format 628xxxxxxxxxx atau kosongkan untuk memakai nomor Owner.',
          });
          return;
        }
        patch.pairingNumber = normalizedPairing;
      }
    }
    if (req.body?.ai && typeof req.body.ai === 'object') {
      const incoming = req.body.ai as Record<string, unknown>;
      const aiPatch: Record<string, unknown> = {
        updatedAt: new Date().toISOString(),
      };
      if (typeof incoming.enabled === 'boolean') {
        aiPatch.enabled = incoming.enabled;
      }
      if (typeof incoming.displayName === 'string' && incoming.displayName.trim()) {
        aiPatch.displayName = incoming.displayName.trim().slice(0, 32);
      }
      if (typeof incoming.model === 'string' && ALLOWED_AI_MODELS.has(incoming.model)) {
        aiPatch.model = incoming.model;
      }
      if (typeof incoming.thinkingLevel === 'string' && ALLOWED_THINKING_LEVELS.has(incoming.thinkingLevel)) {
        aiPatch.thinkingLevel = incoming.thinkingLevel;
      }
      if (typeof incoming.personaPreset === 'string' && ALLOWED_PERSONA_PRESETS.has(incoming.personaPreset)) {
        aiPatch.personaPreset = incoming.personaPreset;
      }
      if (typeof incoming.systemInstruction === 'string') {
        aiPatch.systemInstruction = incoming.systemInstruction.trim().slice(0, 1200);
      }
      const nextModel = String(aiPatch.model || db.getSettings().ai?.model || 'gemini-helium');
      if (aiPatch.thinkingLevel === 'minimal' && !MINIMAL_THINKING_MODELS.has(nextModel)) {
        aiPatch.thinkingLevel = 'low';
      }
      patch.ai = aiPatch;
    }
    db.updateSettings(patch);
    res.json({ state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.';
    res.status(400).json({ error: message });
  }
});

// Auto-Reply / FAQ Management API
function normalizeKeywords(raw: unknown): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[,\n]/)
    : [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of arr) {
    const kw = String(item || '').trim().toLowerCase().slice(0, 60);
    if (kw && !seen.has(kw)) {
      seen.add(kw);
      cleaned.push(kw);
    }
  }
  return cleaned.slice(0, 25);
}

app.post('/api/faq', (req: Request, res: Response) => {
  try {
    const question = String(req.body?.question || '').trim().slice(0, 140);
    const answer = String(req.body?.answer || '').trim().slice(0, 2000);
    const keywords = normalizeKeywords(req.body?.keywords);
    const matchMode = req.body?.matchMode === 'exact' ? 'exact' : 'contains';
    const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : true;

    if (!question) {
      res.status(400).json({ error: 'Judul / pertanyaan FAQ wajib diisi.' });
      return;
    }
    if (!answer) {
      res.status(400).json({ error: 'Teks balasan otomatis wajib diisi.' });
      return;
    }
    if (keywords.length === 0) {
      res.status(400).json({ error: 'Tambahkan minimal 1 keyword pemicu.' });
      return;
    }

    const faqs = db.read('faq') as Array<{ id: string }>;
    const id = nextSequentialId('FAQNH', faqs.map((f) => f.id), 2);

    const rule = {
      id,
      keywords,
      question,
      answer,
      matchMode,
      enabled,
      updatedAt: new Date().toISOString(),
    };
    faqs.push(rule);
    db.write('faq', faqs);
    logger.info('FAQ', `Auto-Reply baru ditambahkan: "${question}" (${keywords.length} keyword).`);
    res.status(201).json({ rule, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menambah Auto-Reply FAQ.';
    res.status(400).json({ error: message });
  }
});

app.patch('/api/faq/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const faqs = db.read('faq');
    const idx = faqs.findIndex((f: { id: string }) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Rule Auto-Reply tidak ditemukan.' });
      return;
    }
    const existing = faqs[idx];
    const nextQuestion =
      req.body?.question !== undefined
        ? String(req.body.question).trim().slice(0, 140)
        : existing.question;
    const nextAnswer =
      req.body?.answer !== undefined
        ? String(req.body.answer).trim().slice(0, 2000)
        : existing.answer;
    const nextKeywords =
      req.body?.keywords !== undefined
        ? normalizeKeywords(req.body.keywords)
        : existing.keywords;
    const nextMatchMode =
      req.body?.matchMode === 'exact' || req.body?.matchMode === 'contains'
        ? req.body.matchMode
        : existing.matchMode === 'exact'
        ? 'exact'
        : 'contains';
    const nextEnabled =
      typeof req.body?.enabled === 'boolean'
        ? req.body.enabled
        : existing.enabled !== false;

    if (!nextQuestion || !nextAnswer || nextKeywords.length === 0) {
      res.status(400).json({ error: 'Judul, balasan, dan minimal 1 keyword wajib diisi.' });
      return;
    }

    const updated = {
      ...existing,
      question: nextQuestion,
      answer: nextAnswer,
      keywords: nextKeywords,
      matchMode: nextMatchMode,
      enabled: nextEnabled,
      updatedAt: new Date().toISOString(),
    };
    faqs[idx] = updated;
    db.write('faq', faqs);
    logger.info('FAQ', `Auto-Reply diperbarui: "${nextQuestion}".`);
    res.json({ rule: updated, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui Auto-Reply FAQ.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/faq/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const faqs = db.read('faq');
    const idx = faqs.findIndex((f: { id: string }) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Rule Auto-Reply tidak ditemukan.' });
      return;
    }
    const [removed] = faqs.splice(idx, 1);
    db.write('faq', faqs);
    logger.info('FAQ', `Auto-Reply dihapus: "${removed.question}".`);
    res.json({ removed, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus Auto-Reply FAQ.';
    res.status(400).json({ error: message });
  }
});

// Live Neara AI quick-test endpoint (runs server-side using current dashboard settings)
app.post('/api/ai/test', async (req: Request, res: Response) => {
  try {
    const prompt = String(req.body?.prompt || 'Halo, perkenalkan dirimu secara singkat!').trim().slice(0, 800);
    if (!prompt) {
      res.status(400).json({ error: 'Pertanyaan uji tidak boleh kosong.' });
      return;
    }
    const aiPlugin = require(path.join(BOT_ROOT, 'plugins', 'productivity', 'ai.js'));
    const aiCfg = aiPlugin.resolveAiSettings(db);
    if (!aiCfg.enabled) {
      res.status(400).json({ error: `${aiCfg.displayName} AI sedang nonaktif. Aktifkan terlebih dahulu.` });
      return;
    }
    const startedAt = Date.now();
    const reply = await runAiPrompt({
      prompt,
      systemInstruction: aiCfg.systemInstruction,
      model: aiCfg.model,
      thinkingLevel: aiCfg.thinkingLevel,
    });
    const latencyMs = Date.now() - startedAt;
    db.updateSettings({
      ai: {
        totalRequests: aiCfg.totalRequests + 1,
        lastUsedAt: new Date().toISOString(),
        lastModel: aiCfg.model,
        lastLatencyMs: latencyMs,
        lastStatus: 'ok',
      },
    });
    res.json({
      reply,
      displayName: aiCfg.displayName,
      model: aiCfg.model,
      thinkingLevel: aiCfg.thinkingLevel,
      latencyMs,
      state: buildStatePayload(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghubungi layanan Neara AI.';
    db.updateSettings({
      ai: {
        lastUsedAt: new Date().toISOString(),
        lastStatus: 'error',
      },
    });
    res.status(502).json({ error: message, state: buildStatePayload() });
  }
});

// Multi-QRIS Management API
app.post('/api/qris', (req: Request, res: Response) => {
  try {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || 'Scan QRIS untuk pembayaran resmi').trim();
    const imageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const imageUrlRaw = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';

    if (!name) {
      res.status(400).json({ error: 'Nama QRIS wajib diisi.' });
      return;
    }

    const existingQris = db.read('qris') as Array<{ id: string }>;
    const id = nextSequentialId('QRSNH', existingQris.map((q) => q.id), 2);
    let imageFile: string | null = null;
    let imageUrl: string | null = null;
    let mimeType = 'image/png';

    if (imageDataUrl) {
      const match = imageDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Format gambar harus PNG, JPG, atau WEBP.' });
        return;
      }
      mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
      const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
      if (buffer.length > 4 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran gambar QRIS maksimal 4 MB.' });
        return;
      }
      ensureQrisDir();
      imageFile = `${id}.${ext}`;
      fs.writeFileSync(resolveConfinedQrisFile(imageFile), buffer);
    } else if (imageUrlRaw) {
      let parsed: URL;
      try {
        parsed = new URL(imageUrlRaw);
      } catch {
        res.status(400).json({ error: 'URL gambar QRIS tidak valid.' });
        return;
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        res.status(400).json({ error: 'URL gambar QRIS harus menggunakan http:// atau https://.' });
        return;
      }
      imageUrl = parsed.toString();
    } else {
      res.status(400).json({ error: 'Upload file gambar QRIS atau isi URL gambar terlebih dahulu.' });
      return;
    }

    const qrisList = db.read('qris');
    const isFirst = qrisList.length === 0;
    const entry = {
      id,
      name,
      description,
      imageFile,
      imageUrl,
      mimeType,
      isPrimary: isFirst,
      addedBy: settings.owner.number,
      createdAt: new Date().toISOString(),
    };
    qrisList.push(entry);
    db.write('qris', qrisList);

    res.json({ qris: entry, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menambahkan QRIS.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/qris/:id/primary', (req: Request, res: Response) => {
  try {
    const targetId = String(req.params.id || '').toLowerCase();
    const qrisList = db.read('qris');
    const found = qrisList.find((q: { id: string }) => q.id.toLowerCase() === targetId);
    if (!found) {
      res.status(404).json({ error: 'QRIS tidak ditemukan.' });
      return;
    }
    for (const q of qrisList) {
      q.isPrimary = q.id.toLowerCase() === targetId;
    }
    db.write('qris', qrisList);
    res.json({ qris: found, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengatur QRIS utama.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/qris/:id', (req: Request, res: Response) => {
  try {
    const targetId = String(req.params.id || '').toLowerCase();
    const qrisList = db.read('qris');
    const target = qrisList.find((q: { id: string }) => q.id.toLowerCase() === targetId);
    if (!target) {
      res.status(404).json({ error: 'QRIS tidak ditemukan.' });
      return;
    }
    if (target.imageFile) {
      try {
        const filePath = resolveConfinedQrisFile(target.imageFile);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore missing file
      }
    }
    const remaining = qrisList.filter((q: { id: string }) => q.id.toLowerCase() !== targetId);
    if (target.isPrimary && remaining.length > 0) {
      remaining[0].isPrimary = true;
    }
    db.write('qris', remaining);
    res.json({ removed: target, state: buildStatePayload() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus QRIS.';
    res.status(400).json({ error: message });
  }
});

// Real File Explorer (confined strictly inside whatsapp-bot/)
app.get('/api/files', (_req: Request, res: Response) => {
  try {
    const files = listFilesRecursive(BOT_ROOT);
    res.json({ root: 'whatsapp-bot', files });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membaca daftar file.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/files/content', (req: Request, res: Response) => {
  try {
    const relPath = String(req.query.path || '').replace(/^\/+/, '');
    if (!relPath) {
      res.status(400).json({ error: 'Parameter path wajib diisi.' });
      return;
    }
    const target = resolveConfinedBotFile(relPath);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }
    const editable = isEditableTextFile(relPath);
    const content = editable ? fs.readFileSync(target, 'utf8') : '';
    const backups = editable ? readBackupIndex(relPath) : [];
    res.json({ path: relPath, content, editable, backups });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Akses file ditolak.';
    res.status(403).json({ error: message });
  }
});

app.get('/api/files/history', (req: Request, res: Response) => {
  try {
    const relPath = String(req.query.path || '').replace(/^\/+/, '');
    if (!relPath) {
      res.status(400).json({ error: 'Parameter path wajib diisi.' });
      return;
    }
    resolveConfinedBotFile(relPath);
    res.json({ path: relPath, backups: readBackupIndex(relPath) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membaca riwayat file.';
    res.status(403).json({ error: message });
  }
});

app.put('/api/files/content', (req: Request, res: Response) => {
  try {
    const relPath = String(req.body?.path || '').replace(/^\/+/, '').replace(/\\/g, '/');
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!relPath || content === null) {
      res.status(400).json({ error: 'Parameter path dan content wajib diisi.' });
      return;
    }
    if (!isEditableTextFile(relPath)) {
      res.status(403).json({ error: 'File ini tidak dapat diedit melalui editor web.' });
      return;
    }
    const target = resolveConfinedBotFile(relPath);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }
    if (Buffer.byteLength(content, 'utf8') > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Ukuran file melebihi batas maksimal 2MB.' });
      return;
    }

    const check = validateTextFileSyntax(relPath, content);
    if (!check.valid) {
      res.status(400).json({
        error: `Error sintaks${check.line ? ` di baris ${check.line}` : ''}: ${check.error}`,
        validationError: true,
        line: check.line || null,
      });
      return;
    }

    const prevContent = fs.readFileSync(target, 'utf8');
    if (prevContent !== content) {
      saveFileBackup(relPath, prevContent, 'Sebelum diedit');
    }

    writeFileAtomic(target, content);

    let reloadedPlugins = false;
    if (relPath.startsWith('plugins/') && relPath.endsWith('.js')) {
      try {
        pluginManager.loadAll();
        reloadedPlugins = true;
      } catch (reloadErr: unknown) {
        // Auto-restore immediately if plugin fails to load at runtime
        writeFileAtomic(target, prevContent);
        pluginManager.loadAll();
        const detail = reloadErr instanceof Error ? reloadErr.message : String(reloadErr);
        res.status(400).json({
          error: `Plugin gagal dimuat (${detail}). File otomatis dikembalikan ke versi sebelumnya.`,
          autoRolledBack: true,
        });
        return;
      }
    }

    logger.info('FILES', `File disimpan: ${relPath}${reloadedPlugins ? ' (plugin dimuat ulang)' : ''}`);
    res.json({
      ok: true,
      path: relPath,
      size: Buffer.byteLength(content, 'utf8'),
      backups: readBackupIndex(relPath),
      reloadedPlugins,
      state: buildStatePayload(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan file.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/files/rollback', (req: Request, res: Response) => {
  try {
    const relPath = String(req.body?.path || '').replace(/^\/+/, '').replace(/\\/g, '/');
    const backupId = typeof req.body?.backupId === 'string' ? req.body.backupId.trim() : '';
    if (!relPath) {
      res.status(400).json({ error: 'Parameter path wajib diisi.' });
      return;
    }
    if (!isEditableTextFile(relPath)) {
      res.status(403).json({ error: 'File ini tidak dapat dipulihkan.' });
      return;
    }
    const target = resolveConfinedBotFile(relPath);
    const backups = readBackupIndex(relPath);
    if (backups.length === 0) {
      res.status(404).json({ error: 'Belum ada versi backup sebelumnya untuk file ini.' });
      return;
    }
    const chosen = backupId ? backups.find((b) => b.id === backupId) : backups[0];
    if (!chosen || !/^[a-zA-Z0-9-]+$/.test(chosen.id)) {
      res.status(404).json({ error: 'Versi backup yang dipilih tidak ditemukan.' });
      return;
    }
    const backupFile = path.join(getFileBackupDir(relPath), `${chosen.id}.bak`);
    if (!fs.existsSync(backupFile)) {
      res.status(404).json({ error: 'File backup tidak ditemukan di disk.' });
      return;
    }

    const restoredContent = fs.readFileSync(backupFile, 'utf8');
    const currentContent = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (currentContent && currentContent !== restoredContent) {
      saveFileBackup(relPath, currentContent, 'Sebelum rollback');
    }

    writeFileAtomic(target, restoredContent);

    let reloadedPlugins = false;
    if (relPath.startsWith('plugins/') && relPath.endsWith('.js')) {
      pluginManager.loadAll();
      reloadedPlugins = true;
    }

    logger.info('FILES', `Rollback file berhasil: ${relPath} -> ${chosen.id}`);
    res.json({
      ok: true,
      path: relPath,
      restoredFrom: chosen,
      content: restoredContent,
      backups: readBackupIndex(relPath),
      reloadedPlugins,
      state: buildStatePayload(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengembalikan file.';
    res.status(400).json({ error: message });
  }
});

// Download entire standalone whatsapp-bot/ project as .zip
app.get('/api/export', async (_req: Request, res: Response) => {
  try {
    const zip = new JSZip();
    const files = listFilesRecursive(BOT_ROOT);
    for (const file of files) {
      const fullPath = resolveConfinedBotFile(file.path);
      zip.file(`whatsapp-bot/${file.path}`, fs.readFileSync(fullPath));
    }
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="neara-whatsapp-bot.zip"');
    res.send(buffer);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membuat arsip ZIP.';
    res.status(500).json({ error: message });
  }
});

// ============================================================================
// Pterodactyl-Style Hosting Panel API (Session helpers hoisted above /api gate)
// ============================================================================

function buildPanelBootstrapPayload(user: Record<string, unknown>) {
  const servers = panelManager.listServersForUser(user);
  const isAdmin = user.role === 'admin';
  const users = isAdmin ? panelManager.listUsers() : [];
  const totalRevenueMonthly = servers.reduce(
    (sum: number, s: { priceMonthly?: number; status?: string }) =>
      sum + (s.status !== 'suspended' ? Number(s.priceMonthly || 0) : 0),
    0
  );
  return {
    user,
    presets: panelManager.PLAN_PRESETS,
    servers,
    users,
    summary: isAdmin
      ? {
          totalServers: servers.length,
          runningServers: servers.filter((s: { status?: string }) => s.status === 'running').length,
          suspendedServers: servers.filter((s: { status?: string }) => s.status === 'suspended').length,
          totalUsers: users.filter((u: { role?: string }) => u.role !== 'admin').length,
          totalAdmins: users.filter((u: { role?: string }) => u.role === 'admin').length,
          estimatedMonthlyRevenue: totalRevenueMonthly,
        }
      : {
          totalServers: servers.length,
          runningServers: servers.filter((s: { status?: string }) => s.status === 'running').length,
        },
  };
}

// Simple per-IP login & role-check attempt limiters
const panelLoginAttempts = new Map<string, { count: number; resetAt: number }>();
const panelRoleCheckAttempts = new Map<string, { count: number; resetAt: number }>();

app.post('/api/panel/auth/check-role', (req: Request, res: Response) => {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  const now = Date.now();
  const bucket = panelRoleCheckAttempts.get(ip);
  if (bucket && bucket.resetAt > now && bucket.count >= 60) {
    res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
    return;
  }
  const next =
    !bucket || bucket.resetAt <= now
      ? { count: 1, resetAt: now + 60_000 }
      : { count: bucket.count + 1, resetAt: bucket.resetAt };
  panelRoleCheckAttempts.set(ip, next);

  const identifier = String(req.body?.identifier || req.body?.email || '').trim();
  const requiresSecretCode = Boolean(identifier && panelManager.isAdminIdentifier(identifier));
  res.json({ requiresSecretCode });
});

app.post('/api/panel/auth/login', (req: Request, res: Response) => {
  try {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const bucket = panelLoginAttempts.get(ip);
    if (bucket && bucket.resetAt > now && bucket.count >= 15) {
      res.status(429).json({ error: 'Terlalu banyak percobaan login. Tunggu 1 menit lalu coba lagi.' });
      return;
    }

    const identifier = String(req.body?.identifier || req.body?.email || '').trim();
    const password = String(req.body?.password ?? '');
    const adminSecretCode = String(req.body?.adminSecretCode ?? '');
    if (!identifier) {
      res.status(400).json({ error: 'Email / ID User dan password wajib diisi.' });
      return;
    }

    // Passwordless stealth admin login: code entered directly in the username field with blank password
    if (!password) {
      const codeAdmin = panelManager.authenticateAdminByCode(identifier);
      if (codeAdmin) {
        panelLoginAttempts.delete(ip);
        const token = crypto.randomBytes(32).toString('hex');
        panelSessions.set(token, {
          idUser: codeAdmin.idUser,
          createdAt: now,
          expiresAt: now + PANEL_SESSION_TTL_MS,
        });
        res.json({
          token,
          ...buildPanelBootstrapPayload(codeAdmin),
        });
        return;
      }

      const next =
        !bucket || bucket.resetAt <= now
          ? { count: 1, resetAt: now + 60_000 }
          : { count: bucket.count + 1, resetAt: bucket.resetAt };
      panelLoginAttempts.set(ip, next);
      res.status(400).json({ error: 'Email / ID User dan password wajib diisi.' });
      return;
    }

    const user = panelManager.authenticateUser(identifier, password);
    if (!user) {
      const next = !bucket || bucket.resetAt <= now ? { count: 1, resetAt: now + 60_000 } : { count: bucket.count + 1, resetAt: bucket.resetAt };
      panelLoginAttempts.set(ip, next);
      res.status(401).json({ error: 'Email / ID User atau password salah.' });
      return;
    }

    if (user.role === 'admin') {
      if (!adminSecretCode || !panelManager.verifyAdminSecretCode(adminSecretCode)) {
        const next =
          !bucket || bucket.resetAt <= now
            ? { count: 1, resetAt: now + 60_000 }
            : { count: bucket.count + 1, resetAt: bucket.resetAt };
        panelLoginAttempts.set(ip, next);
        res.status(403).json({
          requiresSecretCode: true,
          error: adminSecretCode
            ? 'Code rahasia admin salah.'
            : 'Masukkan code rahasia admin terlebih dahulu.',
        });
        return;
      }
    }

    panelLoginAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    panelSessions.set(token, {
      idUser: user.idUser,
      createdAt: now,
      expiresAt: now + PANEL_SESSION_TTL_MS,
    });

    res.json({
      token,
      ...buildPanelBootstrapPayload(user),
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    const message = err instanceof Error ? err.message : 'Gagal login.';
    res.status(code === 'SUSPENDED' ? 403 : 400).json({ error: message });
  }
});

app.post('/api/panel/auth/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) panelSessions.delete(token);
  res.json({ ok: true });
});

app.get('/api/panel/auth/me', (req: Request, res: Response) => {
  const auth = requirePanelAuth(req, res);
  if (!auth) return;
  res.json(buildPanelBootstrapPayload(auth.user));
});

app.post('/api/panel/auth/password', (req: Request, res: Response) => {
  try {
    const auth = requirePanelAuth(req, res);
    if (!auth) return;
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (!newPassword || newPassword.length < 4 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password baru harus minimal 4 karakter.' });
      return;
    }
    const verified = panelManager.authenticateUser(auth.user.email || auth.user.idUser, currentPassword);
    if (!verified) {
      res.status(401).json({ error: 'Password lama tidak sesuai.' });
      return;
    }
    const updated = panelManager.updatePanelUser(auth.user.idUser, { password: newPassword });
    // Keep current session valid while revoking all other sessions
    for (const [tok, sess] of panelSessions.entries()) {
      if (sess.idUser === auth.user.idUser && tok !== auth.token) {
        panelSessions.delete(tok);
      }
    }
    res.json({ ok: true, user: updated });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengubah password.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/panel/presets', (req: Request, res: Response) => {
  const auth = requirePanelAuth(req, res);
  if (!auth) return;
  res.json({ presets: panelManager.PLAN_PRESETS });
});

// Admin: Users management
app.get('/api/panel/users', (req: Request, res: Response) => {
  const auth = requirePanelAdmin(req, res);
  if (!auth) return;
  res.json({ users: panelManager.listUsers() });
});

function getPanelLoginUrlForRequest(req: Request): string {
  const configured = panelManager.resolvePanelLoginUrl('', settings);
  if (configured) return configured;
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  if (!hostHeader) return '';
  return panelManager.resolvePanelLoginUrl(`${protoHeader}://${hostHeader}`, settings);
}

app.post('/api/panel/users', (req: Request, res: Response) => {
  try {
    const auth = requirePanelAdmin(req, res);
    if (!auth) return;
    const {
      name,
      password,
      email,
      username,
      notes,
      createServer = false,
      serverName,
      ramMb,
      cpuPercent,
      diskMb,
      planLabel,
      botMode,
      priceMonthly,
      node,
      location,
    } = req.body || {};

    const adminLabel = String(auth.user.idAdmin || auth.user.name || 'Handi');
    const user = panelManager.createPanelUser({
      name,
      password,
      email,
      username,
      role: 'user',
      notes,
      createdBy: adminLabel,
    });

    let server = null;
    if (createServer) {
      server = panelManager.createPanelServer({
        name: serverName || `Panel ${user.name}`,
        ownerUserId: user.idUser,
        ramMb: ramMb !== undefined ? Number(ramMb) : 2048,
        cpuPercent: cpuPercent !== undefined ? Number(cpuPercent) : 100,
        diskMb: diskMb !== undefined ? Number(diskMb) : 5120,
        planLabel: planLabel || '',
        botMode: botMode === 'custom' ? 'custom' : 'neara',
        durationDays: 30,
        priceMonthly: Number(priceMonthly) || 0,
        node: node || 'SG-Node-01',
        location: location || 'Singapore',
        createdBy: adminLabel,
      });
    }
    const panelUrl = getPanelLoginUrlForRequest(req);
    const receipt = panelManager.formatPanelReceipt({
      user,
      server,
      plainPassword: String(password),
      appUrl: panelUrl,
      settings,
    });

    logger.info('PANEL', `Admin ${adminLabel} membuat user ${user.idUser}${server ? ` + panel ${server.idPanel}` : ''}.`);
    const bootstrap = buildPanelBootstrapPayload(auth.user);
    res.status(201).json({
      ...bootstrap,
      createdUser: user,
      server,
      panelUrl,
      receipt,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membuat user panel.';
    res.status(400).json({ error: message });
  }
});

app.patch('/api/panel/users/:idUser', (req: Request, res: Response) => {
  try {
    const auth = requirePanelAdmin(req, res);
    if (!auth) return;
    const idUser = String(req.params.idUser || '').trim();
    const updated = panelManager.updatePanelUser(idUser, req.body || {});
    if (updated.status === 'suspended' || req.body?.password) {
      revokeUserSessions(idUser);
    }
    res.json({ updated, ...buildPanelBootstrapPayload(auth.user) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui user panel.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/panel/users/:idUser', (req: Request, res: Response) => {
  try {
    const auth = requirePanelAdmin(req, res);
    if (!auth) return;
    const idUser = String(req.params.idUser || '').trim();
    const deleted = panelManager.deletePanelUser(idUser);
    revokeUserSessions(idUser);
    // Clean up servers owned by deleted user if requested
    if (req.query.deleteServers !== 'false') {
      const owned = panelManager.listServersForUser(deleted);
      for (const s of owned) {
        panelManager.deletePanelServer(s.idPanel);
      }
    }
    res.json({ deleted, ...buildPanelBootstrapPayload(auth.user) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus user panel.';
    res.status(400).json({ error: message });
  }
});

// Servers CRUD & Control
app.get('/api/panel/servers', (req: Request, res: Response) => {
  const auth = requirePanelAuth(req, res);
  if (!auth) return;
  res.json({ servers: panelManager.listServersForUser(auth.user) });
});

app.post('/api/panel/servers', (req: Request, res: Response) => {
  try {
    const auth = requirePanelAdmin(req, res);
    if (!auth) return;
    const adminLabel = String(auth.user.idAdmin || auth.user.name || 'Handi');
    const server = panelManager.createPanelServer({
      ...(req.body || {}),
      createdBy: adminLabel,
    });
    const panelUrl = getPanelLoginUrlForRequest(req);
    const owner = panelManager.getUserById(server.ownerUserId);
    const receipt = owner
      ? panelManager.formatPanelReceipt({
          user: owner,
          server,
          plainPassword: null,
          appUrl: panelUrl,
          settings,
        })
      : null;
    res.status(201).json({ server, panelUrl, receipt, ...buildPanelBootstrapPayload(auth.user) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membuat panel server.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/panel/servers/:idPanel', (req: Request, res: Response) => {
  const access = requirePanelServerAccess(req, res);
  if (!access) return;
  res.json({ server: access.server });
});

app.patch('/api/panel/servers/:idPanel/settings', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const server = panelManager.updatePanelServer(access.server.idPanel, req.body || {}, {
      isAdmin: access.user.role === 'admin',
    });
    res.json({ server, ...buildPanelBootstrapPayload(access.user) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan panel.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/panel/servers/:idPanel/power', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const action = String(req.body?.action || '').trim().toLowerCase();
    const server = panelManager.powerAction(access.server.idPanel, action);
    res.json({ server, ...buildPanelBootstrapPayload(access.user) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan aksi power panel.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/panel/servers/:idPanel/console', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const command = String(req.body?.command || '').trim();
    const server = panelManager.runConsoleCommand(access.server.idPanel, command);
    res.json({ server });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan perintah console.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/panel/servers/:idPanel', (req: Request, res: Response) => {
  try {
    const auth = requirePanelAdmin(req, res);
    if (!auth) return;
    const idPanel = String(req.params.idPanel || '').trim();
    const deleted = panelManager.deletePanelServer(idPanel);
    res.json({ deleted, ...buildPanelBootstrapPayload(auth.user) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus panel server.';
    res.status(400).json({ error: message });
  }
});

// Panel > Files (strictly confined per panel workspace)
app.get('/api/panel/servers/:idPanel/files', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const dir = String(req.query.dir || '');
    const listing = panelManager.listServerFiles(access.server.idPanel, dir);
    res.json(listing);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memuat file panel.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/panel/servers/:idPanel/files/content', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const relPath = String(req.query.path || '');
    const file = panelManager.readServerFile(access.server.idPanel, relPath);
    res.json(file);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membaca file panel.';
    res.status(400).json({ error: message });
  }
});

app.put('/api/panel/servers/:idPanel/files/content', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const relPath = String(req.body?.path || '');
    const content = String(req.body?.content ?? '');
    const saved = panelManager.writeServerFile(access.server.idPanel, relPath, content);
    res.json({ ok: true, ...saved });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan file panel.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/panel/servers/:idPanel/files/folder', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const relPath = String(req.body?.path || '');
    const created = panelManager.createServerFolder(access.server.idPanel, relPath);
    res.status(201).json({ ok: true, ...created });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membuat folder panel.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/panel/servers/:idPanel/files/upload', async (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const targetDir = String(req.body?.dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const rawName = path.basename(String(req.body?.fileName || '').replace(/\\/g, '/'));
    const contentBase64 = String(req.body?.contentBase64 || '');
    const extractZip = Boolean(req.body?.extractZip);

    if (!rawName || !contentBase64) {
      res.status(400).json({ error: 'File upload tidak lengkap.' });
      return;
    }

    const rawBuf = Buffer.from(contentBase64, 'base64');
    if (rawBuf.length > 12 * 1024 * 1024) {
      res.status(413).json({ error: 'Ukuran upload maksimal 12 MB.' });
      return;
    }

    if (extractZip && rawName.toLowerCase().endsWith('.zip')) {
      const zip = await JSZip.loadAsync(rawBuf);
      const entries = Object.values(zip.files);
      if (entries.length > PANEL_MAX_ZIP_ENTRIES) {
        res.status(400).json({ error: `Arsip ZIP terlalu banyak file (maks ${PANEL_MAX_ZIP_ENTRIES} entri).` });
        return;
      }

      // Detect single wrapping root folder inside zip so extraction lands cleanly
      const fileEntries = entries.filter((e) => !e.dir);
      let stripPrefix = '';
      if (fileEntries.length > 0) {
        const firstSegs = fileEntries.map((e) => e.name.replace(/\\/g, '/').split('/')[0]);
        if (firstSegs.length > 0 && firstSegs.every((s) => s === firstSegs[0] && fileEntries[0].name.includes('/'))) {
          stripPrefix = `${firstSegs[0]}/`;
        }
      }

      let extractedCount = 0;
      let extractedBytes = 0;
      for (const entry of fileEntries) {
        let entryName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
        if (stripPrefix && entryName.startsWith(stripPrefix)) {
          entryName = entryName.slice(stripPrefix.length);
        }
        if (!entryName || entryName.includes('\0')) continue;
        const segments = entryName.split('/').filter(Boolean);
        if (segments.some((s) => s === '..' || s === '.' || s === 'node_modules' || s === '.git' || s === '__MACOSX')) {
          continue;
        }
        const safeRel = targetDir ? `${targetDir}/${segments.join('/')}` : segments.join('/');
        const data = await entry.async('nodebuffer');
        extractedBytes += data.length;
        if (extractedBytes > PANEL_MAX_ZIP_BYTES) {
          res.status(400).json({ error: 'Total isi arsip ZIP melebihi batas 25 MB.' });
          return;
        }
        panelManager.writeServerFile(access.server.idPanel, safeRel, data, { isBuffer: true });
        extractedCount++;
      }

      // Switch panel to custom SC mode when uploading a ZIP script archive
      panelManager.updatePanelServer(access.server.idPanel, { botMode: 'custom' }, { isAdmin: false });
      const listing = panelManager.listServerFiles(access.server.idPanel, targetDir);
      res.json({ ok: true, extractedCount, extractedBytes, ...listing });
      return;
    }

    const safeRel = targetDir ? `${targetDir}/${rawName}` : rawName;
    const saved = panelManager.writeServerFile(access.server.idPanel, safeRel, rawBuf, { isBuffer: true });
    const listing = panelManager.listServerFiles(access.server.idPanel, targetDir);
    res.json({ ok: true, saved, ...listing });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengunggah file ke panel.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/panel/servers/:idPanel/files/download', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const relPath = String(req.query.path || '');
    const { resolved, relative } = panelManager.resolveServerFilePath(access.server.idPanel, relPath);
    if (!relative || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }
    const fileName = path.basename(resolved).replace(/[\r\n"]/g, '');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.sendFile(resolved);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengunduh file panel.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/panel/servers/:idPanel/files', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const relPath = String(req.query.path || req.body?.path || '');
    const removed = panelManager.deleteServerEntry(access.server.idPanel, relPath);
    res.json({ ok: true, ...removed });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus file panel.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/panel/servers/:idPanel/files/deploy-neara', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    const listing = panelManager.deployNearaTemplate(access.server.idPanel);
    const server = panelManager.updatePanelServer(
      access.server.idPanel,
      {
        botMode: 'neara',
        startupCmd: 'node otak.js',
        entryFile: 'otak.js',
      },
      { isAdmin: access.user.role === 'admin' }
    );
    res.json({ ok: true, server, ...listing });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memasang template Neara Bot.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/panel/servers/:idPanel/files/reset', (req: Request, res: Response) => {
  try {
    const access = requirePanelServerAccess(req, res);
    if (!access) return;
    panelManager.resetServerFiles(access.server.idPanel);
    const listing = panelManager.listServerFiles(access.server.idPanel, '');
    res.json({ ok: true, ...listing });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mereset folder panel.';
    res.status(400).json({ error: message });
  }
});

// ---- Public Live Interactive Web Session Routes (/api/sessions/:id) ----
app.get('/api/sessions/:id', (req: Request, res: Response) => {
  const session = sessionHub.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Sesi tidak ditemukan.' });
    return;
  }
  const viewerId = String(req.query.viewer || '').trim();
  const safeSession = sessionHub.getPublicSession(session, viewerId);
  res.json({ session: safeSession, summaryText: sessionHub.formatSessionSummaryText(session) });
});

app.get('/api/sessions/:id/stream', (req: Request, res: Response) => {
  const session = sessionHub.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Sesi tidak ditemukan.' });
    return;
  }
  const viewerId = String(req.query.viewer || '').trim();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (data: unknown) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  sendEvent({
    session: sessionHub.getPublicSession(session, viewerId),
    summaryText: sessionHub.formatSessionSummaryText(session),
  });

  const eventName = `update:${session.id}`;
  const onUpdate = (updated: unknown) => {
    sendEvent({
      session: sessionHub.getPublicSession(updated, viewerId),
      summaryText: sessionHub.formatSessionSummaryText(updated),
    });
  };
  sessionHub.sessionEvents.on(eventName, onUpdate);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sessionHub.sessionEvents.off(eventName, onUpdate);
  });
});

app.post('/api/sessions/:id/action', (req: Request, res: Response) => {
  try {
    const action = String(req.body?.action || '').trim();
    const payload = (req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {}) as Record<string, unknown>;
    const actor = String(req.body?.actor || 'Tamu').trim().slice(0, 40);
    const actorId = String(req.body?.actorId || payload.viewerId || actor).trim().slice(0, 64);
    const viewerId = String(req.body?.viewerId || payload.viewerId || actorId).trim();
    const updated = sessionHub.applyAction(req.params.id, action, payload, actor, actorId);
    res.json({
      session: sessionHub.getPublicSession(updated, viewerId),
      summaryText: sessionHub.formatSessionSummaryText(updated),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui sesi.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/sessions/:id/sync-wa', async (req: Request, res: Response) => {
  try {
    const session = sessionHub.getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Sesi tidak ditemukan.' });
      return;
    }
    const summaryText = sessionHub.formatSessionSummaryText(session);
    const sock = otak.getSocket();
    let sentLive = false;
    if (sock && typeof sock.sendMessage === 'function' && session.chatId) {
      await sock.sendMessage(session.chatId, { text: summaryText });
      sentLive = true;
    }
    const updated = sessionHub.markSyncedToWa(session.id);
    res.json({ ok: true, sentLive, summaryText, session: sessionHub.getPublicSession(updated, '') });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mengirim hasil sesi ke WhatsApp.';
    res.status(400).json({ error: message });
  }
});

// Close interactive courtroom session, synthesize Judge VN + Mugshot Vonis PNG, and optionally push to WA
app.post('/api/sessions/:id/verdict', async (req: Request, res: Response) => {
  try {
    const session = sessionHub.getSession(req.params.id);
    if (!session || session.type !== 'sidang') {
      res.status(404).json({ error: 'Sesi sidang tidak ditemukan.' });
      return;
    }
    const result = await sidangPlugin.deliverVerdictForSession(session);
    const sock = otak.getSocket();
    let sentLive = false;
    if (sock && typeof sock.sendMessage === 'function' && session.chatId) {
      const verdictCaption =
        `⚖️ *VONIS SIDANG · ${result.session.state.caseNo}*\n` +
        `Terdakwa: *${result.session.state.defendantName}*\n` +
        `Putusan: *${result.verdict === 'guilty' ? 'BERSALAH' : 'BEBAS MURNI'}*\n` +
        `Suara Juri: Bersalah *${result.guiltyCount}* vs Bebas *${result.innocentCount}*\n\n` +
        `_"${result.verdictText}"_`;
      await sock.sendMessage(session.chatId, {
        image: result.cardBuffer,
        caption: verdictCaption,
      });
      if (result.audio?.buffer) {
        await sock.sendMessage(session.chatId, {
          audio: result.audio.buffer,
          mimetype: result.audio.mimeType,
          ptt: Boolean(result.audio.ptt),
        });
      }
      sentLive = true;
    }
    res.json({
      ok: true,
      sentLive,
      verdict: result.verdict,
      verdictText: result.verdictText,
      guiltyCount: result.guiltyCount,
      innocentCount: result.innocentCount,
      session: sessionHub.getPublicSession(result.session, ''),
      summaryText: sessionHub.formatSessionSummaryText(result.session),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menjatuhkan vonis.';
    res.status(400).json({ error: message });
  }
});

// Generate AI Tarot reading once 3 cards are selected in the interactive session
app.post('/api/sessions/:id/tarot-read', async (req: Request, res: Response) => {
  try {
    const session = sessionHub.getSession(req.params.id);
    if (!session || session.type !== 'tarot') {
      res.status(404).json({ error: 'Sesi tarot tidak ditemukan.' });
      return;
    }
    const st = session.state || {};
    const picked = Array.isArray(st.picked) ? st.picked : [];
    if (picked.length < 3) {
      res.status(400).json({ error: 'Pilih 3 kartu tarot terlebih dahulu.' });
      return;
    }
    const reading = await tarotDeck.generateTarotReading({
      topic: st.topic || 'umum',
      question: st.question || '',
      seekerName: st.seekerName || session.createdBy || 'Sahabat Neara',
      picked,
    });
    const updated = sessionHub.applyAction(
      session.id,
      'save_reading',
      { reading },
      'Neara Oracle',
      'NEARA-ORACLE'
    );
    res.json({
      ok: true,
      reading,
      session: sessionHub.getPublicSession(updated, ''),
      summaryText: sessionHub.formatSessionSummaryText(updated),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menyusun ramalan tarot.';
    res.status(400).json({ error: message });
  }
});

// Synthesize spoken Oracle Voice reading for a completed Tarot spread
app.post('/api/sessions/:id/tarot-voice', async (req: Request, res: Response) => {
  try {
    const session = sessionHub.getSession(req.params.id);
    if (!session || session.type !== 'tarot') {
      res.status(404).json({ error: 'Sesi tarot tidak ditemukan.' });
      return;
    }
    const reading = session.state?.reading;
    if (!reading) {
      res.status(400).json({ error: 'Klik Baca Ramalan Lengkap terlebih dahulu.' });
      return;
    }
    const spoken = `${reading.headline}. ${reading.summary} ${reading.advice}`;
    const wav = await synthesizeStyledVoice(spoken, {
      voice: 'Zephyr',
      style: 'Pembaca kartu tarot Indonesia yang tenang, hangat, elegan, dan sedikit jenaka',
    });
    let mimeType = wav.mimeType || 'audio/wav';
    let finalBuf = wav.buffer;
    try {
      finalBuf = await wavBufferToMp3(wav.buffer, '96k');
      mimeType = 'audio/mpeg';
    } catch {
      // fall back to WAV if mp3 conversion unavailable
    }
    res.json({
      ok: true,
      audioDataUrl: `data:${mimeType};base64,${finalBuf.toString('base64')}`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Suara peramal tidak tersedia.';
    res.status(400).json({ error: message });
  }
});

// ---- Listening Party Music Search & SSRF-Safe Audio Stream Proxy ----
app.get('/api/music/search', async (req: Request, res: Response) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 120);
    if (!q) {
      res.status(400).json({ error: 'Kata kunci lagu wajib diisi.' });
      return;
    }
    const tracks = await musicPlugin.searchTracks(q, 8);
    res.json({ tracks });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Lagu tidak ditemukan.';
    res.status(404).json({ error: message, tracks: [] });
  }
});

app.get('/api/music/stream', async (req: Request, res: Response) => {
  try {
    const source = String(req.query.source || 'soundcloud').toLowerCase() === 'itunes' ? 'itunes' : 'soundcloud';
    const rawUrl = String(req.query.url || '').trim();
    const title = String(req.query.title || 'Track').trim().slice(0, 90);
    const artist = String(req.query.artist || 'Artist').trim().slice(0, 60);

    // Strict host allowlist to prevent SSRF
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'URL audio tidak valid.' });
      return;
    }
    if (parsed.protocol !== 'https:') {
      res.status(400).json({ error: 'Hanya URL HTTPS yang diizinkan.' });
      return;
    }
    const host = parsed.hostname.toLowerCase();
    const validSoundCloud = source === 'soundcloud' && (host === 'soundcloud.com' || host === 'www.soundcloud.com' || host === 'm.soundcloud.com');
    const validItunes = source === 'itunes' && (host === 'audio-ssl.itunes.apple.com' || host.endsWith('.itunes.apple.com') || host.endsWith('.apple.com'));
    if (!validSoundCloud && !validItunes) {
      res.status(403).json({ error: 'Sumber audio tidak diizinkan.' });
      return;
    }

    const cacheKey = `${source}:${parsed.toString()}`;
    let entry = partyAudioCache.get(cacheKey);
    if (!entry || Date.now() - entry.ts > 20 * 60 * 1000) {
      const trackPayload = source === 'soundcloud'
        ? { source: 'soundcloud', permalinkUrl: parsed.toString(), title, artist }
        : { source: 'itunes', previewUrl: parsed.toString(), title, artist };
      const fetched = await musicPlugin.fetchTrackMp3(trackPayload);
      entry = { buffer: fetched.buffer, ts: Date.now() };
      partyAudioCache.set(cacheKey, entry);
      if (partyAudioCache.size > PARTY_AUDIO_CACHE_MAX) {
        const oldestKey = partyAudioCache.keys().next().value;
        if (oldestKey) partyAudioCache.delete(oldestKey);
      }
    }

    const audioBuf = entry.buffer;
    const total = audioBuf.length;
    const range = req.headers.range;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=600');

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range));
      if (!match) {
        res.status(416).end();
        return;
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.end(audioBuf.subarray(start, end + 1));
      return;
    }

    res.setHeader('Content-Length', String(total));
    res.end(audioBuf);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memutar stream audio.';
    if (!res.headersSent) res.status(502).json({ error: message });
  }
});

// ---- Admin Neara Signature Control Center APIs ----
app.get('/api/signature/overview', (_req: Request, res: Response) => {
  try {
    const botSettings = db.getSettings();
    res.json({
      settings: {
        ambientMode: botSettings.ambientMode !== false,
        autoVnSummary: botSettings.autoVnSummary !== false,
        voicePersona: botSettings.voicePersona || 'Kore',
      },
      voices: ALLOWED_VOICES,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      memories: memoryStore.listMemories(),
      sessions: sessionHub.listSessions({ limit: 50 }),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memuat data Signature.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/signature/memories', (req: Request, res: Response) => {
  try {
    const scope = String(req.body?.scope || `user:${settings.owner.number}`).trim();
    const content = String(req.body?.content || '').trim();
    const authorName = String(req.body?.authorName || settings.owner.name).trim();
    const { entry, duplicated } = memoryStore.addMemory({
      scope,
      content,
      authorName,
      authorNumber: settings.owner.number,
      source: 'dashboard',
    });
    res.json({ entry, duplicated, memories: memoryStore.listMemories() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan memori.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/signature/memories/:id', (req: Request, res: Response) => {
  try {
    const scope = typeof req.query.scope === 'string' && req.query.scope.trim() ? req.query.scope.trim() : null;
    const result = memoryStore.deleteMemory(req.params.id, scope);
    res.json({ ...result, memories: memoryStore.listMemories() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus memori.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/signature/sessions', async (req: Request, res: Response) => {
  try {
    const type = String(req.body?.type || 'collab').trim();
    const gameType = String(req.body?.gameType || '').trim();
    const gameOptions = req.body?.gameOptions && typeof req.body.gameOptions === 'object' ? req.body.gameOptions : {};
    const title = String(req.body?.title || 'Sesi Live Neara').trim();
    const chatId = String(req.body?.chatId || '').trim();
    const session = sessionHub.createSession({
      type,
      gameType,
      gameOptions,
      title,
      chatId,
      createdBy: settings.owner.name,
      creatorNumber: settings.owner.number,
    });
    res.json({ session, sessions: sessionHub.listSessions({ limit: 50 }) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membuat sesi live.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/signature/sessions/:id/close', (req: Request, res: Response) => {
  try {
    const session = sessionHub.closeSession(req.params.id);
    res.json({ session, sessions: sessionHub.listSessions({ limit: 50 }) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menutup sesi.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/signature/card', async (req: Request, res: Response) => {
  try {
    const variant = String(req.body?.variant || 'signature');
    const title = String(req.body?.title || 'Neara Signature').trim().slice(0, 80);
    const subtitle = String(req.body?.subtitle || 'Dekat Meski Jauh').trim().slice(0, 80);
    const body = String(req.body?.body || '').trim().slice(0, 320);
    const bullets = Array.isArray(req.body?.bullets)
      ? req.body.bullets.map((b: unknown) => String(b || '').trim()).filter(Boolean).slice(0, 4)
      : [];
    const qrUrl = String(req.body?.qrUrl || '').trim().slice(0, 300);
    const metaLeft = String(req.body?.metaLeft || 'NEARA EDITION').trim().slice(0, 24);
    const card = await renderSignatureCard({ variant, title, subtitle, body, bullets, qrUrl, metaLeft });
    res.json({
      serialCode: card.serialCode,
      fileName: card.fileName,
      mimeType: card.mimeType,
      dataUrl: `data:${card.mimeType};base64,${card.buffer.toString('base64')}`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal merender kartu Signature.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/signature/voice/tts', async (req: Request, res: Response) => {
  try {
    const text = String(req.body?.text || '').trim();
    const voice = String(req.body?.voice || db.getSettings().voicePersona || 'Kore').trim();
    if (!text) {
      res.status(400).json({ error: 'Teks suara wajib diisi.' });
      return;
    }
    const audio = await synthesizeNaturalVoice(text, voice);
    res.json({
      voice: audio.voice,
      mimeType: audio.mimeType,
      fileName: audio.fileName,
      dataUrl: `data:${audio.mimeType};base64,${audio.buffer.toString('base64')}`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal membuat suara natural.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/signature/voice/transcribe', async (req: Request, res: Response) => {
  try {
    const rawDataUrl = String(req.body?.dataUrl || '').trim();
    const match = rawDataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) {
      res.status(400).json({ error: 'Format file audio tidak valid.' });
      return;
    }
    const mimeType = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Ukuran audio maksimal 10 MB.' });
      return;
    }
    const result = await transcribeAndSummarizeAudio({ buffer, mimeType });
    const card = await renderSignatureCard({
      variant: 'vn_summary',
      title: 'Ringkasan Voice Note',
      subtitle: 'Voice Intelligence · Auto TL;DR',
      bullets: result.bullets,
      metaLeft: 'VOICE-FIRST',
    });
    res.json({
      ...result,
      cardDataUrl: `data:${card.mimeType};base64,${card.buffer.toString('base64')}`,
      serialCode: card.serialCode,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal meringkas audio.';
    res.status(502).json({ error: message });
  }
});

// Mount Vite middleware in dev, static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist'));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    logger.info('SERVER', `Neara Bot Control Deck berjalan di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
