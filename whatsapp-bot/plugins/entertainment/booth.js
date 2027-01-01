'use strict';

const { section, kvLines } = require('../../lib/formatter');
const { generateId, normalizePhone } = require('../../lib/helpers');
const {
  BOOTH_IG_ACCOUNTS,
  BOOTH_STYLES,
  resolveBoothStyle,
  renderPhotobooth,
  renderBoothRequirementCard,
} = require('../../lib/boothRenderer');

// Per-user interactive wizard & photo queue (auto-expires after 15 minutes)
const SESSION_TTL_MS = 15 * 60 * 1000;
const userBoothSessions = new Map();

const STYLE_CHOICES = [
  { num: '1', key: 'alkateri', label: 'Alkateri', desc: 'kontemplasi · langit biru & kertas lipat' },
  { num: '2', key: 'hindia', label: 'Hindia', desc: 'monokrom doves' },
  { num: '3', key: 'salpriadi', label: 'Sal Priadi', desc: 'Foto Kita Blur · hitam & krem' },
  { num: '4', key: 'rumahsakit', label: 'rumahsakit', desc: 'Y2K halftone zine' },
];

const LAYOUT_CHOICES = [
  { num: '1', slots: 1, stripMode: 'single', label: '1 Foto · Single' },
  { num: '2', slots: 2, stripMode: 'single', label: '2 Foto · Single' },
  { num: '3', slots: 2, stripMode: '2strip', label: '2 Foto · 2 Strip' },
  { num: '4', slots: 3, stripMode: 'single', label: '3 Foto · Single' },
  { num: '5', slots: 3, stripMode: '2strip', label: '3 Foto · 2 Strip' },
  { num: '6', slots: 4, stripMode: 'single', label: '4 Foto · Single' },
  { num: '7', slots: 4, stripMode: '2strip', label: '4 Foto · 2 Strip' },
];

function getAttachedOrQuotedImage(rawMessage) {
  const msg = rawMessage?.message;
  if (!msg) return null;
  if (msg.imageMessage) {
    return { key: rawMessage.key, message: { imageMessage: msg.imageMessage } };
  }
  const ctxInfo = msg.extendedTextMessage?.contextInfo;
  if (ctxInfo?.quotedMessage?.imageMessage) {
    return {
      key: {
        remoteJid: rawMessage.key.remoteJid,
        id: ctxInfo.stanzaId,
        participant: ctxInfo.participant,
      },
      message: { imageMessage: ctxInfo.quotedMessage.imageMessage },
    };
  }
  return null;
}

async function downloadImageBuffer(target) {
  const baileys = require('@whiskeysockets/baileys');
  return await baileys.downloadMediaMessage(
    target,
    'buffer',
    {},
    {
      logger: {
        info() {},
        warn() {},
        error() {},
        debug() {},
        trace() {},
        child() {
          return this;
        },
      },
    }
  );
}

function getActiveSession(senderNumber) {
  const existing = userBoothSessions.get(senderNumber);
  if (!existing) return null;
  if (Date.now() - existing.updatedAt > SESSION_TTL_MS) {
    userBoothSessions.delete(senderNumber);
    return null;
  }
  return existing;
}

function hasActiveSession(senderNumber) {
  return Boolean(getActiveSession(senderNumber));
}

function parseTargetDigits(rawArg, rawMessage) {
  const mentioned = rawMessage?.message?.extendedTextMessage?.contextInfo?.mentionedJid;
  if (Array.isArray(mentioned) && mentioned.length > 0) {
    const d = normalizePhone(mentioned[0]);
    if (d.length >= 8) return d;
  }
  const quotedParticipant = rawMessage?.message?.extendedTextMessage?.contextInfo?.participant;
  if (!rawArg && quotedParticipant) {
    const d = normalizePhone(quotedParticipant);
    if (d.length >= 8) return d;
  }
  const digits = normalizePhone(rawArg || '');
  return digits.length >= 8 ? digits : '';
}

function isValidWebUrl(raw) {
  const s = String(raw || '').trim();
  if (!/^https?:\/\/\S+$/i.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseStyleSelection(text) {
  const tok = String(text || '').trim().toLowerCase();
  const byNum = STYLE_CHOICES.find((c) => c.num === tok);
  if (byNum) return byNum.key;
  return resolveBoothStyle(tok);
}

function parseLayoutSelection(text) {
  const clean = String(text || '').trim().toLowerCase();
  const tokens = clean.split(/[\s+]+/).filter(Boolean);
  let format = null;
  for (const t of tokens) {
    if (t === 'pdf' || t === 'doc' || t === 'dokumen') format = 'pdf';
    if (t === 'png' || t === 'img' || t === 'image' || t === 'foto') format = 'png';
  }

  // Exact menu number 1-7
  const firstNum = tokens.find((t) => /^[1-7]$/.test(t));
  if (firstNum && tokens.length <= 2) {
    const hit = LAYOUT_CHOICES.find((c) => c.num === firstNum);
    if (hit) return { slots: hit.slots, stripMode: hit.stripMode, format };
  }

  // Natural phrases like "4 2strip", "3 single", "2 2 strip"
  let slots = null;
  let stripMode = null;
  for (const t of tokens) {
    if (['1', '2', '3', '4'].includes(t) && slots === null) slots = Number(t);
    if (['2strip', '2-strip', 'strip2', 'double', 'duo', 'pair', 'dua', 'dual'].includes(t)) {
      stripMode = '2strip';
    }
    if (['single', '1strip', '1-strip', 'strip1', 'solo', 'satu'].includes(t)) {
      stripMode = 'single';
    }
  }
  if (!stripMode && /\b(2|dua)\s+strip\b/.test(clean)) stripMode = '2strip';
  if (!stripMode && /\b(1|satu)\s+strip\b/.test(clean)) stripMode = 'single';

  if (slots) {
    return {
      slots,
      stripMode: stripMode || (slots === 1 ? 'single' : '2strip'),
      format,
    };
  }
  return null;
}

function parseBoothArgs(args = []) {
  const expanded = [];
  for (const a of args) {
    const parts = String(a || '')
      .split('+')
      .map((p) => p.trim())
      .filter(Boolean);
    expanded.push(...parts);
  }

  let slots = null;
  let stripMode = null;
  let style = null;
  let format = null;
  let isDemo = false;
  let action = null;

  for (const raw of expanded) {
    const tok = raw.toLowerCase();
    if (['reset', 'cancel', 'batal', 'hapus', 'clear'].includes(tok)) {
      action = 'reset';
      continue;
    }
    if (['syarat', 'rules', 'ig', 'follow', 'info'].includes(tok)) {
      action = 'syarat';
      continue;
    }
    if (['acc', 'verify', 'verif', 'approve'].includes(tok)) {
      action = 'acc';
      continue;
    }
    if (['unacc', 'unverify', 'revoke'].includes(tok)) {
      action = 'unacc';
      continue;
    }
    if (['help', 'panduan', 'cara'].includes(tok)) {
      action = 'help';
      continue;
    }
    if (['demo', 'preview', 'contoh', 'test'].includes(tok)) {
      isDemo = true;
      continue;
    }
    if (['1', '2', '3', '4'].includes(tok)) {
      slots = Number(tok);
      continue;
    }
    if (['2strip', '2-strip', 'strip2', 'double', 'duo', 'pair', 'dua', 'dual'].includes(tok)) {
      stripMode = '2strip';
      continue;
    }
    if (['single', '1strip', '1-strip', 'strip1', 'solo', 'satu'].includes(tok)) {
      stripMode = 'single';
      continue;
    }
    if (tok === 'pdf' || tok === 'doc' || tok === 'dokumen') {
      format = 'pdf';
      continue;
    }
    if (tok === 'png' || tok === 'img' || tok === 'image' || tok === 'foto' || tok === 'gambar') {
      format = 'png';
      continue;
    }
    const resolvedStyle = resolveBoothStyle(tok);
    if (resolvedStyle) style = resolvedStyle;
  }

  const joined = args.join(' ').toLowerCase();
  if (!stripMode && /\b(2|dua)\s+strip\b/.test(joined)) stripMode = '2strip';
  else if (!stripMode && /\b(1|satu)\s+strip\b/.test(joined)) stripMode = 'single';

  return { action, slots, stripMode, style, format, isDemo };
}

function isNegativeFollowReply(text) {
  const clean = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[!.,?]+/g, '')
    .replace(/\s+/g, ' ');
  if (!clean) return false;
  if (
    [
      '2',
      'belum',
      'blm',
      'belum follow',
      'blm follow',
      'belom',
      'belom follow',
      'tidak',
      'tdk',
      'gak',
      'ga',
      'ngga',
      'nggak',
      'gk',
      'no',
      'n',
      'not yet',
    ].includes(clean)
  ) {
    return true;
  }
  return /^(belum|blm|belom|tidak|tdk|nggak|ngga)\b/.test(clean);
}

function isPositiveFollowReply(text) {
  if (isNegativeFollowReply(text)) return false;
  const clean = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[!.,?]+/g, '')
    .replace(/\s+/g, ' ');
  if (!clean) return false;
  if (
    [
      '1',
      'ya',
      'iya',
      'iy',
      'y',
      'yes',
      'yap',
      'yup',
      'ok',
      'oke',
      'okay',
      'done',
      'sudah',
      'sudah follow',
      'sudah follow semua',
      'sdh',
      'sdh follow',
      'udah',
      'udah follow',
      'udh',
      'udh follow',
      'uda',
      'uda follow',
      'follow',
      'followed',
      'done follow',
    ].includes(clean)
  ) {
    return true;
  }
  return /\b(sudah|udah|udh|sdh)\s*(follow|foll|flw|semua)?\b/.test(clean);
}

function buildRequirementButtons() {
  return [
    { label: 'Sudah Follow (Ya)', command: 'sudah follow' },
    { label: 'Belum', command: 'belum' },
    { label: 'Batal', command: 'batal' },
  ];
}

function buildRequirementText(prefix, userName, { isPreview = false } = {}) {
  const lines = [
    `Halo *${userName}*! ${isPreview ? 'Berikut syarat menggunakan' : 'Sebelum pertama kali memakai'} fitur \`${prefix}booth\`, wajib follow kedua akun Instagram ini dulu ya:`,
    '',
    `  • Owner : *${BOOTH_IG_ACCOUNTS.owner}* (https://instagram.com/${BOOTH_IG_ACCOUNTS.owner.slice(1)})`,
    `  • Bot   : *${BOOTH_IG_ACCOUNTS.bot}* (https://instagram.com/${BOOTH_IG_ACCOUNTS.bot.slice(1)})`,
    '',
    'Sudah follow kedua akun Instagram di atas?',
    '  *1.* Sudah follow / *Ya* — langsung mulai step-by-step booth',
    '  *2.* *Belum* — follow dulu, lalu balas lagi',
    '',
    isPreview
      ? `_Syarat ini otomatis muncul sekali saja saat user pertama kali mengetik \`${prefix}booth\`._`
      : '_Syarat ini hanya muncul sekali di awal. Admin & Owner bebas syarat._',
  ];
  return section('Syarat Umum Photobooth · Neara Bot', lines);
}

function buildStylePrompt(prefix) {
  return {
    text: section('Photobooth Neara Bot · Langkah 1/3', [
      'Mau pilih *style photobooth* apa?',
      '',
      ...STYLE_CHOICES.map((c) => `  *${c.num}.* ${c.label} — _${c.desc}_`),
      '',
      'Balas cukup angkanya (*1–4*) atau nama stylenya ya.',
      `Ketik *batal* untuk berhenti · \`${prefix}booth help\` untuk perintah cepat.`,
    ]),
    buttons: STYLE_CHOICES.map((c) => ({
      label: `${c.num}. ${c.label}`,
      command: c.num,
    })),
    data: { stage: 'style' },
  };
}

function buildLayoutPrompt(session) {
  const styleInfo = BOOTH_STYLES[session.style] || BOOTH_STYLES.salpriadi;
  return {
    text: section('Photobooth Neara Bot · Langkah 2/3', [
      `Style dipilih: *${styleInfo.label}* (_${styleInfo.subtitle}_)`,
      '',
      'Sekarang mau *tipe foto & berapa strip*?',
      '',
      ...LAYOUT_CHOICES.map((c) => `  *${c.num}.* ${c.label}`),
      '',
      'Balas cukup angkanya (*1–7*). Default format *PNG*.',
      'Mau file PDF? Tambahkan *pdf*, contoh: *7 pdf*',
      '',
      '_Ketik *ganti style* untuk kembali atau *batal* untuk berhenti._',
    ]),
    buttons: LAYOUT_CHOICES.map((c) => ({
      label: `${c.num}. ${c.label}`,
      command: c.num,
    })),
    data: { stage: 'layout', style: session.style },
  };
}

function buildPhotosPrompt(session, prefix) {
  const styleInfo = BOOTH_STYLES[session.style] || BOOTH_STYLES.salpriadi;
  const remaining = Math.max(0, session.slots - session.photos.length);
  const stripLabel = session.stripMode === '2strip' ? '2 Strip' : 'Single';

  return {
    text: section('Photobooth Neara Bot · Langkah 3/3', [
      ...kvLines([
        ['Style', `${styleInfo.label} (${styleInfo.subtitle})`],
        ['Layout', `${session.slots} Foto · ${stripLabel}`],
        ['Format', session.format.toUpperCase()],
        ['Progres', `${session.photos.length} / ${session.slots} foto`],
      ]),
      '',
      `Kirim *${remaining} foto* langsung ke chat ini ya (tidak perlu ketik \`${prefix}booth\` lagi).`,
      'Bisa kirim 1 per 1 atau sekaligus beberapa foto.',
      '',
      `_Ketik *pdf*/*png* untuk ganti format, *ganti style*, *ganti layout*, atau *batal*._`,
    ]),
    buttons: [
      { label: 'Lihat Contoh (Demo)', command: `${prefix}booth ${session.slots} ${session.stripMode} ${session.style} ${session.format} demo` },
      { label: session.format === 'pdf' ? 'Ubah ke PNG' : 'Ubah ke PDF', command: session.format === 'pdf' ? 'png' : 'pdf' },
      { label: 'Ganti Style', command: 'ganti style' },
      { label: 'Batal', command: 'batal' },
    ],
    data: {
      stage: 'photos',
      style: session.style,
      slots: session.slots,
      stripMode: session.stripMode,
      format: session.format,
      collected: session.photos.length,
    },
  };
}

function buildAdjustFooter(prefix, botSettings) {
  const webUrl = String(botSettings?.boothWebUrl || '').trim();
  const lines = [
    '',
    'Kalau hasilnya kurang sesuai:',
    `  • Ubah lewat perintah: \`${prefix}booth\` (pilih ulang) atau \`${prefix}booth <1-4> <single|2strip> <style> <png|pdf>\``,
  ];
  if (webUrl) {
    lines.push(`  • Atau edit langsung di web: ${webUrl}`);
  } else {
    lines.push(`  • Web editor owner belum diatur (_atur dengan \`${prefix}setboothweb https://...\`)_`);
  }
  return lines.join('\n');
}

function buildQuickUsageText(prefix, botSettings) {
  const webUrl = String(botSettings?.boothWebUrl || '').trim();
  return section('Panduan Cepat · Photobooth Neara Bot', [
    `Paling mudah: cukup ketik \`${prefix}booth\`, lalu ikuti langkah dari bot (pilih style → pilih strip → kirim foto).`,
    '',
    '*Perintah Langsung (Opsional):*',
    `  \`${prefix}booth <1/2/3/4> [single|2strip] <style> [png|pdf]\``,
    `  Contoh: \`${prefix}booth 4 2strip salpriadi pdf demo\``,
    '',
    '*Style tersedia:* `alkateri`, `hindia`, `salpriadi`, `rumahsakit`',
    '*Web editor:* ' + (webUrl || `_belum diatur · atur dengan \`${prefix}setboothweb https://...\`_`),
    '',
    ...kvLines([
      ['Reset sesi', `\`${prefix}booth batal\``],
      ['Syarat IG', `\`${prefix}booth syarat\``],
      ['Atur web (Owner)', `\`${prefix}setboothweb https://...\``],
    ]),
  ]);
}

async function finalizeAndRenderBooth(session, { prefix, senderName, botSettings, isDemo = false, senderNumber }) {
  const result = await renderPhotobooth({
    slots: session.slots,
    stripMode: session.stripMode,
    style: session.style,
    format: session.format,
    photoBuffers: isDemo ? [] : session.photos.slice(0, session.slots),
    caption: senderName || BOOTH_IG_ACCOUNTS.bot,
  });

  if (!isDemo) {
    userBoothSessions.delete(senderNumber);
  }

  const styleInfo = BOOTH_STYLES[result.styleKey] || BOOTH_STYLES.hindia;
  const id = generateId('PB');
  const fileName = `neara-booth-${result.styleKey}-${result.slots}x-${result.stripMode}-${id}.${result.ext}`;
  const header =
    `Photobooth *${styleInfo.label}* · ${result.slots} foto (${result.stripMode === '2strip' ? '2 Strip' : 'Single'}) · ${result.ext.toUpperCase()}${isDemo ? ' · _Mode Pratinjau_' : ''}` +
    `\nIG: ${BOOTH_IG_ACCOUNTS.owner} & ${BOOTH_IG_ACCOUNTS.bot}` +
    buildAdjustFooter(prefix, botSettings);

  return {
    text: header,
    silentTextOnLive: result.type === 'image',
    media: {
      type: result.type,
      buffer: result.buffer,
      mimeType: result.mimeType,
      fileName,
      caption: header,
    },
    data: {
      boothId: id,
      style: result.styleKey,
      slots: result.slots,
      stripMode: result.stripMode,
      format: result.ext,
      demo: isDemo,
      size: result.buffer.length,
    },
  };
}

/**
 * Handle non-command replies (numbers, style choices, format changes, cancel, or raw photos)
 * when a user is currently inside the interactive .booth wizard.
 */
async function handleSessionReply({ text, rawMessage, senderNumber, senderName, prefix, botSettings, db }) {
  const session = getActiveSession(senderNumber);
  if (!session) return { handled: false };

  const clean = String(text || '').trim().toLowerCase();
  const attached = getAttachedOrQuotedImage(rawMessage);

  // Cancel anytime
  if (['batal', 'cancel', 'reset', 'stop', 'keluar', 'exit'].includes(clean)) {
    userBoothSessions.delete(senderNumber);
    return {
      handled: true,
      text: `Oke, sesi photobooth dibatalkan. Ketik \`${prefix}booth\` kapan saja kalau mau mulai lagi.`,
    };
  }

  // Go back to style / layout picker
  if (['ganti style', 'ubah style', 'style', 'kembali'].includes(clean)) {
    session.stage = 'style';
    session.updatedAt = Date.now();
    userBoothSessions.set(senderNumber, session);
    return { handled: true, ...buildStylePrompt(prefix) };
  }
  if (['ganti layout', 'ubah layout', 'ganti strip', 'ubah strip', 'layout'].includes(clean) && session.style) {
    session.stage = 'layout';
    session.updatedAt = Date.now();
    userBoothSessions.set(senderNumber, session);
    return { handled: true, ...buildLayoutPrompt(session) };
  }

  // Quick format switch while collecting photos
  if (session.stage === 'photos' && (clean === 'pdf' || clean === 'png' || clean === 'ganti pdf' || clean === 'ganti png')) {
    session.format = clean.includes('pdf') ? 'pdf' : 'png';
    session.updatedAt = Date.now();
    userBoothSessions.set(senderNumber, session);
    return { handled: true, ...buildPhotosPrompt(session, prefix) };
  }

  // Stage 0: First-time IG follow confirmation
  if (session.stage === 'syarat') {
    if (isNegativeFollowReply(clean)) {
      session.updatedAt = Date.now();
      userBoothSessions.set(senderNumber, session);
      return {
        handled: true,
        text: section('Follow Dulu Yuk', [
          'Tidak apa-apa! Silakan follow kedua akun Instagram ini dulu ya:',
          `  • Owner : *${BOOTH_IG_ACCOUNTS.owner}* (https://instagram.com/${BOOTH_IG_ACCOUNTS.owner.slice(1)})`,
          `  • Bot   : *${BOOTH_IG_ACCOUNTS.bot}* (https://instagram.com/${BOOTH_IG_ACCOUNTS.bot.slice(1)})`,
          '',
          'Kalau sudah selesai, tinggal balas *sudah follow* / *ya*.',
          '_Atau ketik *batal* untuk berhenti._',
        ]),
        buttons: buildRequirementButtons(),
        data: { stage: 'syarat', confirmed: false },
      };
    }

    if (isPositiveFollowReply(clean)) {
      if (db && typeof db.ensureUser === 'function' && typeof db.updateUser === 'function') {
        db.ensureUser(senderNumber, senderName);
        db.updateUser(senderNumber, {
          boothIgVerified: true,
          boothIgSelfConfirmed: true,
          boothIgVerifiedAt: new Date().toISOString(),
        });
      }

      const pending = session.pendingParsed || {};
      const ackPrefix = `Terima kasih sudah follow *${BOOTH_IG_ACCOUNTS.owner}* & *${BOOTH_IG_ACCOUNTS.bot}*! Sekarang kita mulai photobooth ya.\n\n`;

      // If user originally ran ".booth 4 2strip salpriadi demo", run it right away
      if (pending.isDemo) {
        const demoSession = {
          stage: 'photos',
          style: pending.style || 'salpriadi',
          slots: pending.slots || 4,
          stripMode: pending.stripMode || (pending.slots === 1 ? 'single' : '2strip'),
          format: pending.format || 'png',
          photos: [],
          updatedAt: Date.now(),
        };
        const rendered = await finalizeAndRenderBooth(demoSession, {
          prefix,
          senderName,
          botSettings,
          isDemo: true,
          senderNumber,
        });
        return { handled: true, ...rendered };
      }

      // If user originally picked style + layout, jump straight to Step 3 (upload photos)
      if (pending.style && (pending.slots || pending.stripMode)) {
        const nextSession = {
          stage: 'photos',
          style: pending.style,
          slots: pending.slots || 4,
          stripMode: pending.stripMode || (pending.slots === 1 ? 'single' : '2strip'),
          format: pending.format || 'png',
          photos: [],
          updatedAt: Date.now(),
        };
        userBoothSessions.set(senderNumber, nextSession);
        const prompt = buildPhotosPrompt(nextSession, prefix);
        return { handled: true, ...prompt, text: ackPrefix + prompt.text };
      }

      // If user originally picked style only, jump to Step 2 (layout)
      if (pending.style) {
        const nextSession = {
          stage: 'layout',
          style: pending.style,
          slots: null,
          stripMode: null,
          format: pending.format || 'png',
          photos: [],
          updatedAt: Date.now(),
        };
        userBoothSessions.set(senderNumber, nextSession);
        const prompt = buildLayoutPrompt(nextSession);
        return { handled: true, ...prompt, text: ackPrefix + prompt.text };
      }

      // Default: start full step-by-step wizard from Step 1 (pick style)
      const nextSession = {
        stage: 'style',
        style: null,
        slots: null,
        stripMode: null,
        format: pending.format || 'png',
        photos: [],
        updatedAt: Date.now(),
      };
      userBoothSessions.set(senderNumber, nextSession);
      const prompt = buildStylePrompt(prefix);
      return { handled: true, ...prompt, text: ackPrefix + prompt.text };
    }

    if (attached) {
      session.updatedAt = Date.now();
      userBoothSessions.set(senderNumber, session);
      return {
        handled: true,
        text: `Konfirmasi follow Instagram dulu ya sebelum kirim foto.\nBalas *sudah follow* / *ya* kalau sudah, atau *belum* kalau belum.`,
        buttons: buildRequirementButtons(),
        data: { stage: 'syarat' },
      };
    }

    return { handled: false };
  }

  // Stage 1: Picking style
  if (session.stage === 'style') {
    if (attached) {
      return {
        handled: true,
        text: `Pilih style dulu ya sebelum kirim foto!\n\n${buildStylePrompt(prefix).text}`,
        buttons: buildStylePrompt(prefix).buttons,
      };
    }
    const pickedStyle = parseStyleSelection(clean);
    if (!pickedStyle) {
      return { handled: false };
    }
    session.style = pickedStyle;
    session.stage = 'layout';
    session.updatedAt = Date.now();
    userBoothSessions.set(senderNumber, session);
    return { handled: true, ...buildLayoutPrompt(session) };
  }

  // Stage 2: Picking layout & strip count
  if (session.stage === 'layout') {
    if (attached) {
      return {
        handled: true,
        text: `Pilih tipe & jumlah strip dulu ya sebelum kirim foto!\n\n${buildLayoutPrompt(session).text}`,
        buttons: buildLayoutPrompt(session).buttons,
      };
    }
    const pickedLayout = parseLayoutSelection(clean);
    if (!pickedLayout) {
      return { handled: false };
    }
    session.slots = pickedLayout.slots;
    session.stripMode = pickedLayout.stripMode;
    if (pickedLayout.format) session.format = pickedLayout.format;
    session.stage = 'photos';
    session.photos = [];
    session.updatedAt = Date.now();
    userBoothSessions.set(senderNumber, session);
    return { handled: true, ...buildPhotosPrompt(session, prefix) };
  }

  // Stage 3: Receiving photos
  if (session.stage === 'photos') {
    if (clean === 'demo' || clean === 'preview' || clean === 'contoh') {
      const rendered = await finalizeAndRenderBooth(session, {
        prefix,
        senderName,
        botSettings,
        isDemo: true,
        senderNumber,
      });
      return { handled: true, ...rendered };
    }

    if (!attached) {
      return { handled: false };
    }

    const buf = await downloadImageBuffer(attached);
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      return {
        handled: true,
        text: 'Foto gagal diunduh. Coba kirim ulang fotonya ya.',
      };
    }

    session.photos.push(buf);
    session.updatedAt = Date.now();

    if (session.photos.length < session.slots) {
      userBoothSessions.set(senderNumber, session);
      const remaining = session.slots - session.photos.length;
      return {
        handled: true,
        text: `Foto *${session.photos.length} / ${session.slots}* diterima!\nKirim *${remaining} foto lagi* ya.`,
        data: { stage: 'photos', collected: session.photos.length, needed: session.slots },
      };
    }

    const rendered = await finalizeAndRenderBooth(session, {
      prefix,
      senderName,
      botSettings,
      isDemo: false,
      senderNumber,
    });
    return { handled: true, ...rendered };
  }

  return { handled: false };
}

module.exports = {
  name: 'booth',
  description:
    'Photobooth interaktif (.pbooth / .booth) 1-4 foto (single/2strip) dengan 4 style canvas (alkateri, hindia, salpriadi, rumahsakit), format PNG/PDF, dan perintah .setboothweb.',
  command: ['booth', 'photobooth', 'setboothweb'],
  alias: ['pb', 'pbooth'],
  category: 'Entertainment',
  permission: 'public',
  commandPermissions: {
    setboothweb: 'owner',
  },
  hasActiveSession,
  handleSessionReply,
  async execute(ctx) {
    const { command, args, text, prefix, senderNumber, senderName, role, isGroupAdmin, db, botSettings, rawMessage } = ctx;
    const isExempt = Boolean(role?.isOwner || role?.isMainOwner || role?.isAdmin || isGroupAdmin);

    // 0. Owner command: .setboothweb https://...
    if (command === 'setboothweb') {
      const rawUrl = String(text || '').trim();
      const currentUrl = String(db.getSettings()?.boothWebUrl || '').trim();

      if (!rawUrl) {
        return section('Pengaturan Web Editor Photobooth', [
          ...kvLines([
            ['URL saat ini', currentUrl || 'Belum diatur'],
            ['Set URL baru', `\`${prefix}setboothweb https://domainmu.com\``],
            ['Hapus URL', `\`${prefix}setboothweb off\``],
          ]),
          '',
          '_Tautan ini akan otomatis tampil di hasil photobooth agar user bisa mengedit desain lewat web._',
        ]);
      }

      if (['off', 'hapus', 'reset', 'clear', 'none'].includes(rawUrl.toLowerCase())) {
        db.updateSettings({ boothWebUrl: '' });
        return section('Web Editor Photobooth Dihapus', [
          'Tautan web editor photobooth sudah dikosongkan.',
          `Atur ulang kapan saja dengan \`${prefix}setboothweb https://...\``,
        ]);
      }

      if (!isValidWebUrl(rawUrl)) {
        return `URL tidak valid. Pastikan dimulai dengan \`https://\` atau \`http://\`.\nContoh: \`${prefix}setboothweb https://booth.nearahost.id\``;
      }

      db.updateSettings({ boothWebUrl: rawUrl });
      return section('Web Editor Photobooth Diperbarui', [
        `URL aktif: *${rawUrl}*`,
        'Tautan ini akan otomatis ditampilkan pada hasil `.booth`.',
      ]);
    }

    const parsed = parseBoothArgs(args);

    // 1. Preview IG requirement canvas + text (.booth syarat)
    if (parsed.action === 'syarat') {
      const cardBuf = await renderBoothRequirementCard({
        ownerIg: BOOTH_IG_ACCOUNTS.owner,
        botIg: BOOTH_IG_ACCOUNTS.bot,
        userName: senderName,
      });
      const captionText = buildRequirementText(prefix, senderName, { isPreview: true });
      return {
        text: captionText,
        keepTextWithMedia: false,
        media: {
          type: 'image',
          buffer: cardBuf,
          mimeType: 'image/png',
          fileName: 'syarat-photobooth-neara.png',
          caption: captionText,
        },
        buttons: buildRequirementButtons(),
        data: { action: 'booth_syarat', ownerIg: BOOTH_IG_ACCOUNTS.owner, botIg: BOOTH_IG_ACCOUNTS.bot },
      };
    }

    // 2. Quick command guide (.booth help)
    if (parsed.action === 'help') {
      return buildQuickUsageText(prefix, botSettings);
    }

    // 3. Admin/Owner verify user after following both IG accounts (.booth acc <nomor/@tag>)
    if (parsed.action === 'acc' || parsed.action === 'unacc') {
      if (!isExempt) {
        return `Maaf, hanya *Admin* atau *Owner* yang dapat memverifikasi status follow IG photobooth.`;
      }
      const targetArg = args.find(
        (a) => !['acc', 'verify', 'verif', 'approve', 'unacc', 'unverify', 'revoke'].includes(a.toLowerCase())
      );
      const targetDigits = parseTargetDigits(targetArg, rawMessage);
      if (!targetDigits) {
        return `Gunakan: \`${prefix}booth ${parsed.action} <nomor/@tag>\` atau balas pesan pengguna.`;
      }
      const verified = parsed.action === 'acc';
      db.ensureUser(targetDigits, `User ${targetDigits.slice(-4)}`);
      db.updateUser(targetDigits, {
        boothIgVerified: verified,
        boothIgVerifiedBy: senderNumber,
        boothIgVerifiedAt: new Date().toISOString(),
      });
      return section(verified ? 'Verifikasi Booth Disetujui' : 'Verifikasi Booth Dicabut', [
        `Pengguna : *@${targetDigits}*`,
        `Status   : *${verified ? 'Boleh pakai .booth' : 'Wajib follow IG ulang'}*`,
        `Oleh     : ${senderName}`,
      ]);
    }

    // 4. First-time IG follow requirement for non-admin/non-owner users
    const userRecord = db.ensureUser(senderNumber, senderName);
    if (!isExempt && !userRecord.boothIgVerified && parsed.action !== 'reset') {
      const cardBuf = await renderBoothRequirementCard({
        ownerIg: BOOTH_IG_ACCOUNTS.owner,
        botIg: BOOTH_IG_ACCOUNTS.bot,
        userName: senderName,
      });
      const captionText = buildRequirementText(prefix, senderName, { isPreview: false });
      userBoothSessions.set(senderNumber, {
        stage: 'syarat',
        style: null,
        slots: null,
        stripMode: null,
        format: parsed.format || 'png',
        photos: [],
        pendingParsed: parsed,
        updatedAt: Date.now(),
      });
      return {
        text: captionText,
        media: {
          type: 'image',
          buffer: cardBuf,
          mimeType: 'image/png',
          fileName: 'syarat-photobooth-neara.png',
          caption: captionText,
        },
        buttons: buildRequirementButtons(),
        data: {
          stage: 'syarat',
          firstTime: true,
          ownerIg: BOOTH_IG_ACCOUNTS.owner,
          botIg: BOOTH_IG_ACCOUNTS.bot,
        },
      };
    }

    // 5. Reset / cancel active wizard session
    if (parsed.action === 'reset') {
      userBoothSessions.delete(senderNumber);
      return `Sesi & antrean foto photobooth sudah dibersihkan. Ketik \`${prefix}booth\` untuk mulai lagi.`;
    }

    const attached = getAttachedOrQuotedImage(rawMessage);
    const existing = getActiveSession(senderNumber);
    const hasConfigArgs = Boolean(parsed.slots || parsed.stripMode || parsed.style || parsed.format || parsed.isDemo);

    // 6. Plain ".booth" with no args -> Start friendly step-by-step wizard (Step 1: pick style!)
    if (!hasConfigArgs && !attached) {
      const session = {
        stage: 'style',
        style: null,
        slots: null,
        stripMode: null,
        format: 'png',
        photos: [],
        updatedAt: Date.now(),
      };
      userBoothSessions.set(senderNumber, session);
      return buildStylePrompt(prefix);
    }

    // 7. Partial args (e.g. ".booth alkateri") -> jump cleanly into next wizard step
    if (!parsed.isDemo && !attached && parsed.style && !parsed.slots && !parsed.stripMode) {
      const session = {
        stage: 'layout',
        style: parsed.style,
        slots: null,
        stripMode: null,
        format: parsed.format || 'png',
        photos: [],
        updatedAt: Date.now(),
      };
      userBoothSessions.set(senderNumber, session);
      return buildLayoutPrompt(session);
    }

    // 8. Full or ongoing session (power-user command OR attaching photo with .booth)
    const session = existing || {
      stage: 'photos',
      slots: parsed.slots || 4,
      stripMode: parsed.stripMode || (parsed.slots === 1 ? 'single' : '2strip'),
      style: parsed.style || 'salpriadi',
      format: parsed.format || 'png',
      photos: [],
      updatedAt: Date.now(),
    };

    if (parsed.slots) session.slots = parsed.slots;
    if (parsed.stripMode) session.stripMode = parsed.stripMode;
    else if (parsed.slots === 1 && !existing) session.stripMode = 'single';
    if (parsed.style) session.style = parsed.style;
    if (parsed.format) session.format = parsed.format;
    if (!session.style) {
      session.stage = 'style';
      session.updatedAt = Date.now();
      userBoothSessions.set(senderNumber, session);
      return buildStylePrompt(prefix);
    }
    if (!session.slots) {
      session.stage = 'layout';
      session.updatedAt = Date.now();
      userBoothSessions.set(senderNumber, session);
      return buildLayoutPrompt(session);
    }

    session.stage = 'photos';
    session.updatedAt = Date.now();

    if (attached) {
      const buf = await downloadImageBuffer(attached);
      if (Buffer.isBuffer(buf) && buf.length > 0) {
        session.photos.push(buf);
      }
    }

    const shouldRender = parsed.isDemo || session.photos.length >= session.slots;
    if (!shouldRender) {
      userBoothSessions.set(senderNumber, session);
      return buildPhotosPrompt(session, prefix);
    }

    return await finalizeAndRenderBooth(session, {
      prefix,
      senderName,
      botSettings,
      isDemo: parsed.isDemo,
      senderNumber,
    });
  },
};
