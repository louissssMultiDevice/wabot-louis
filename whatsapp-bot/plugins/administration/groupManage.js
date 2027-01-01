'use strict';

/**
 * groupManage.js — Extended Group Management Plugin for Neara Bot
 * Commands: .tagall, .hidetag, .poll, .vote, .groupstats, .groupmember,
 *           .afk, .back, .welcome, .goodbye, .setwelcome, .setgoodbye, .setbotuse, .setrules, .rules
 * Preserves existing administration/group.js without conflicts.
 */

const { section, kvLines, formatDuration, formatDateTime } = require('../../lib/formatter');
const { generateId, normalizePhone, parsePipeArgs } = require('../../lib/helpers');

function stripJidKey(jid) {
  return String(jid || '').split(':')[0].split('@')[0].trim();
}

function getParticipantTag(p) {
  return normalizePhone(p?.phoneNumber || p?.id) || stripJidKey(p?.id);
}

async function fetchGroupParticipants(sock, chatId) {
  if (!sock || typeof sock.groupMetadata !== 'function') {
    return { metadata: null, participants: [] };
  }
  const metadata = await sock.groupMetadata(chatId);
  const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
  return { metadata, participants };
}

function normGroupId(id) {
  return String(id || '').trim().toLowerCase();
}

function updateGroupRecord(db, chatId, groupName, patch) {
  const targetKey = normGroupId(chatId);
  if (!targetKey) return null;
  const groups = db.read('groups');
  const now = new Date().toISOString();
  const matchedIndices = [];
  for (let i = 0; i < groups.length; i++) {
    if (normGroupId(groups[i]?.id) === targetKey) matchedIndices.push(i);
  }
  if (matchedIndices.length === 0) {
    db.ensureGroup(chatId, groupName || 'Grup WhatsApp');
    const refreshed = db.read('groups');
    const idx = refreshed.findIndex((g) => normGroupId(g?.id) === targetKey);
    if (idx === -1) return null;
    refreshed[idx] = { ...refreshed[idx], ...patch, updatedAt: now };
    db.write('groups', refreshed);
    return refreshed[idx];
  }
  for (const idx of matchedIndices) {
    groups[idx] = { ...groups[idx], ...patch, updatedAt: now };
  }
  db.write('groups', groups);
  return groups[matchedIndices[0]];
}

// ---------- Interactive Welcome / Goodbye Toggle Sessions ----------

const SESSION_TTL_MS = 5 * 60 * 1000;
const INVITE_LINK_RE = /chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i;
const welcomeSessions = new Map();

function sessionKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function getActiveSession(chatId, senderNumber) {
  const key = sessionKey(chatId, senderNumber);
  const sess = welcomeSessions.get(key);
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    welcomeSessions.delete(key);
    return null;
  }
  return sess;
}

function setSession(chatId, senderNumber, data) {
  const now = Date.now();
  welcomeSessions.set(sessionKey(chatId, senderNumber), {
    ...data,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

function clearSession(chatId, senderNumber) {
  welcomeSessions.delete(sessionKey(chatId, senderNumber));
}

function hasActiveSession(chatId, senderNumber) {
  return Boolean(getActiveSession(chatId, senderNumber));
}

function getSessionUpdatedAt(chatId, senderNumber) {
  const sess = getActiveSession(chatId, senderNumber);
  return sess ? Number(sess.updatedAt || 1) : 0;
}

function parseToggleChoice(raw, { allowNumbers = false } = {}) {
  const lower = String(raw || '').trim().toLowerCase();
  if (!lower) return null;
  if (allowNumbers) {
    if (lower === '1') return true;
    if (lower === '2') return false;
  }
  if (['on', 'nyala', 'nyalakan', 'aktif', 'aktifkan', 'hidup', 'hidupkan', 'ada', 'ya', 'yes', 'enable', 'true'].includes(lower)) return true;
  if (['off', 'mati', 'matikan', 'nonaktif', 'nonaktifkan', 'tidak', 'no', 'ga', 'gak', 'nggak', 'disable', 'false'].includes(lower)) return false;
  return null;
}

function featureLabel(feature) {
  if (feature === 'goodbye') return 'Goodbye';
  if (feature === 'botuse') return 'Bot di Grup';
  return 'Welcome';
}

function featureFullLabel(feature) {
  if (feature === 'goodbye') return 'pesan perpisahan (goodbye)';
  if (feature === 'botuse') return 'penggunaan bot';
  return 'pesan sambutan (welcome)';
}

function featureField(feature) {
  if (feature === 'goodbye') return 'goodbye';
  if (feature === 'botuse') return 'botEnabled';
  return 'welcome';
}

function featureCommandName(feature) {
  if (feature === 'goodbye') return 'setgoodbye';
  if (feature === 'botuse') return 'setbotuse';
  return 'setwelcome';
}

function isFeatureEnabled(groupRecord, feature) {
  const field = featureField(feature);
  return groupRecord?.[field] !== false;
}

function statusText(enabled) {
  return enabled ? 'Nyala (Aktif)' : 'Mati (Nonaktif)';
}

function extractInviteCode(raw) {
  const m = String(raw || '').match(INVITE_LINK_RE);
  return m ? m[1] : null;
}

function isGroupIdLike(raw) {
  const s = String(raw || '').trim();
  return s.endsWith('@g.us') || /^\d{14,24}$/.test(s);
}

async function loadAvailableGroups(db, sock) {
  if (sock && typeof sock.groupFetchAllParticipating === 'function') {
    try {
      const liveMap = await sock.groupFetchAllParticipating();
      if (liveMap && typeof liveMap === 'object') {
        for (const [gid, meta] of Object.entries(liveMap)) {
          if (!gid || !gid.endsWith('@g.us')) continue;
          const subject = String(meta?.subject || '').trim() || 'Grup WhatsApp';
          db.ensureGroup(gid, subject);
        }
      }
    } catch {
      // Fall back to groups already recorded in database
    }
  }
  const rows = db.read('groups');
  const seen = new Set();
  const list = [];
  for (const g of Array.isArray(rows) ? rows : []) {
    const key = normGroupId(g?.id);
    if (!g || !key || seen.has(key)) continue;
    seen.add(key);
    list.push({
      id: g.id,
      name: String(g.name || 'Grup WhatsApp'),
      welcome: g.welcome !== false,
      goodbye: g.goodbye !== false,
      botEnabled: g.botEnabled !== false,
      welcomeMessage: g.welcomeMessage || null,
      goodbyeMessage: g.goodbyeMessage || null,
      inviteCode: g.inviteCode || null,
    });
  }
  list.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
  return list;
}

function updateGroupRecordsBatch(db, targetGroups, patch) {
  const groups = db.read('groups');
  const now = new Date().toISOString();
  const updatedList = [];

  for (const target of targetGroups) {
    const targetKey = normGroupId(target?.id);
    if (!target || !targetKey) continue;
    const matchedIndices = [];
    for (let i = 0; i < groups.length; i++) {
      if (normGroupId(groups[i]?.id) === targetKey) matchedIndices.push(i);
    }
    if (matchedIndices.length === 0) {
      groups.push({
        id: String(target.id).trim(),
        name: target.name || 'Grup WhatsApp',
        welcome: true,
        goodbye: true,
        botEnabled: true,
        antilink: false,
        antispam: true,
        muted: false,
        createdAt: now,
        ...patch,
        updatedAt: now,
      });
      updatedList.push(groups[groups.length - 1]);
    } else {
      for (const idx of matchedIndices) {
        groups[idx] = { ...groups[idx], ...patch, updatedAt: now };
      }
      updatedList.push(groups[matchedIndices[0]]);
    }
  }

  if (updatedList.length > 0) {
    db.write('groups', groups);
    // Verify persisted state straight from disk (reloads mtimeMs/size/ino cache)
    const persisted = db.read('groups');
    return updatedList.map(
      (u) => persisted.find((g) => normGroupId(g?.id) === normGroupId(u?.id)) || u
    );
  }
  return updatedList;
}

function isAllTarget(raw) {
  const lower = String(raw || '').trim().toLowerCase();
  return lower === 'all' || lower === 'semua' || lower === '*';
}

function looksLikeGroupTargetInput(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return false;
  if (isAllTarget(clean)) return true;
  if (extractInviteCode(clean) || isGroupIdLike(clean)) return true;
  const compactRanges = clean.replace(/\s*-\s*/g, '-');
  const tokens = compactRanges.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.every(
    (tok) =>
      isAllTarget(tok) ||
      /^\d{1,4}$/.test(tok) ||
      /^\d{1,4}-\d{1,4}$/.test(tok) ||
      /^\d{1,4}\.\.\d{1,4}$/.test(tok) ||
      Boolean(extractInviteCode(tok)) ||
      isGroupIdLike(tok)
  );
}

async function resolveSingleGroupTarget(rawTarget, { db, sock, list } = {}) {
  const target = String(rawTarget || '').trim();
  if (!target) return { group: null, error: null };

  // 1. Numeric selection (1..N)
  if (/^\d{1,4}$/.test(target)) {
    const idx = Number(target);
    if (list.length === 0) {
      return { group: null, error: 'Belum ada daftar grup yang tersimpan.' };
    }
    if (idx < 1 || idx > list.length) {
      return {
        group: null,
        error: `Nomor grup tidak valid. Pilih angka *1* sampai *${list.length}*.`,
      };
    }
    const picked = list[idx - 1];
    const fresh = db.read('groups').find((g) => normGroupId(g?.id) === normGroupId(picked.id)) || picked;
    return {
      group: {
        ...fresh,
        welcome: fresh.welcome !== false,
        goodbye: fresh.goodbye !== false,
        botEnabled: fresh.botEnabled !== false,
      },
      error: null,
    };
  }

  // 2. WhatsApp invite link (https://chat.whatsapp.com/...)
  const inviteCode = extractInviteCode(target);
  if (inviteCode) {
    const cachedMatch = list.find(
      (g) => g.inviteCode && String(g.inviteCode).toLowerCase() === inviteCode.toLowerCase()
    );
    if (sock && typeof sock.groupGetInviteInfo === 'function') {
      try {
        const info = await sock.groupGetInviteInfo(inviteCode);
        const gid = info?.id;
        if (gid) {
          const subject = String(info?.subject || cachedMatch?.name || 'Grup WhatsApp').trim();
          const saved = updateGroupRecord(db, gid, subject, { name: subject, inviteCode });
          return {
            group: {
              ...saved,
              welcome: saved.welcome !== false,
              goodbye: saved.goodbye !== false,
              botEnabled: saved.botEnabled !== false,
            },
            error: null,
          };
        }
      } catch (err) {
        if (!cachedMatch) {
          return {
            group: null,
            error: `Gagal membaca link grup (${err?.message || 'link tidak valid atau kedaluwarsa'}). Coba pakai *ID grup* atau ketik *angka* dari daftar.`,
          };
        }
      }
    }
    if (cachedMatch) {
      const fresh = db.read('groups').find((g) => normGroupId(g?.id) === normGroupId(cachedMatch.id)) || cachedMatch;
      return {
        group: {
          ...fresh,
          welcome: fresh.welcome !== false,
          goodbye: fresh.goodbye !== false,
          botEnabled: fresh.botEnabled !== false,
        },
        error: null,
      };
    }
    return {
      group: null,
      error:
        'Untuk membaca *link grup* baru, bot harus sedang terhubung ke WhatsApp.\nKamu tetap bisa pilih grup pakai *angka* dari daftar atau *ID grup*.',
    };
  }

  // 3. Direct Group ID (120363...@g.us or long numeric prefix)
  const lower = target.toLowerCase();
  const matchedById = list.find(
    (g) => g.id.toLowerCase() === lower || g.id.split('@')[0].toLowerCase() === lower
  );
  if (matchedById) {
    const fresh = db.read('groups').find((g) => normGroupId(g?.id) === normGroupId(matchedById.id)) || matchedById;
    return {
      group: {
        ...fresh,
        welcome: fresh.welcome !== false,
        goodbye: fresh.goodbye !== false,
        botEnabled: fresh.botEnabled !== false,
      },
      error: null,
    };
  }

  if (target.endsWith('@g.us')) {
    let subject = 'Grup WhatsApp';
    if (sock && typeof sock.groupMetadata === 'function') {
      try {
        const meta = await sock.groupMetadata(target);
        if (meta?.subject) subject = String(meta.subject).trim();
      } catch {
        // Keep fallback name
      }
    }
    const created = db.ensureGroup(target, subject);
    return {
      group: {
        ...created,
        welcome: created.welcome !== false,
        goodbye: created.goodbye !== false,
        botEnabled: created.botEnabled !== false,
      },
      error: null,
    };
  }

  return { group: null, error: null };
}

async function resolveGroupTargets(rawTarget, { db, sock, groupsList = null } = {}) {
  const target = String(rawTarget || '').trim();
  if (!target) return { groups: [], skipped: [], error: null };

  const list = Array.isArray(groupsList) ? groupsList : await loadAvailableGroups(db, sock);

  if (isAllTarget(target)) {
    if (list.length === 0) {
      return { groups: [], skipped: [], error: 'Belum ada daftar grup yang tersimpan.' };
    }
    const freshRows = db.read('groups');
    const selected = list.map((g) => {
      const fresh = freshRows.find((r) => normGroupId(r?.id) === normGroupId(g.id)) || g;
      return {
        ...fresh,
        welcome: fresh.welcome !== false,
        goodbye: fresh.goodbye !== false,
        botEnabled: fresh.botEnabled !== false,
      };
    });
    return { groups: selected, skipped: [], error: null };
  }

  const compactRanges = target.replace(/\s*-\s*/g, '-');
  const tokens = compactRanges.split(/[\s,]+/).filter(Boolean);
  const selected = [];
  const seenIds = new Set();
  const skipped = [];
  let lastError = null;

  const pushUnique = (grp) => {
    const key = normGroupId(grp?.id);
    if (!grp || !key || seenIds.has(key)) return;
    seenIds.add(key);
    selected.push({
      ...grp,
      welcome: grp.welcome !== false,
      goodbye: grp.goodbye !== false,
      botEnabled: grp.botEnabled !== false,
    });
  };

  for (const tok of tokens) {
    if (isAllTarget(tok)) {
      const freshRows = db.read('groups');
      for (const g of list) {
        pushUnique(freshRows.find((r) => normGroupId(r?.id) === normGroupId(g.id)) || g);
      }
      continue;
    }

    const rangeMatch = tok.match(/^(\d{1,4})(?:-|\.\.)(\d{1,4})$/);
    if (rangeMatch) {
      if (list.length === 0) {
        lastError = 'Belum ada daftar grup yang tersimpan.';
        continue;
      }
      let start = Number(rangeMatch[1]);
      let end = Number(rangeMatch[2]);
      if (start > end) {
        const tmp = start;
        start = end;
        end = tmp;
      }
      const clampedStart = Math.max(1, start);
      const clampedEnd = Math.min(list.length, end);
      if (clampedStart > list.length || clampedEnd < 1) {
        skipped.push(tok);
        continue;
      }
      if (start < 1 || end > list.length) {
        skipped.push(`${tok} (tersedia 1-${list.length})`);
      }
      const freshRows = db.read('groups');
      for (let i = clampedStart; i <= clampedEnd; i++) {
        const picked = list[i - 1];
        if (picked) pushUnique(freshRows.find((r) => normGroupId(r?.id) === normGroupId(picked.id)) || picked);
      }
      continue;
    }

    const { group, error } = await resolveSingleGroupTarget(tok, { db, sock, list });
    if (group) {
      pushUnique(group);
    } else if (error) {
      lastError = error;
      skipped.push(tok);
    } else {
      skipped.push(tok);
    }
  }

  if (selected.length === 0) {
    return {
      groups: [],
      skipped,
      error:
        lastError ||
        (list.length > 0
          ? `Grup tidak ditemukan. Pilih *all*, rentang seperti *1-${Math.min(10, list.length)}*, daftar seperti *1,3,5*, *link grup*, atau *ID grup*.`
          : 'Belum ada daftar grup yang tersimpan.'),
    };
  }

  return { groups: selected, skipped, error: null };
}

function buildGroupPickerReply(feature, groups, prefix) {
  const label = featureLabel(feature);
  const cmdName = featureCommandName(feature);
  const shown = groups.slice(0, 40);
  const onCount = groups.filter((g) => isFeatureEnabled(g, feature)).length;
  const offCount = groups.length - onCount;
  const lines = [
    `Status ringkas: *${onCount} Nyala* · *${offCount} Mati* (total ${groups.length} grup)`,
    `Pilih grup yang ingin diatur *${label}*-nya:`,
    '',
    ...shown.map((g, i) => {
      const enabled = isFeatureEnabled(g, feature);
      return `${i + 1}. *${g.name}* — ${label}: *${enabled ? 'Nyala' : 'Mati'}*\n   ID: \`${g.id}\``;
    }),
  ];
  if (groups.length > shown.length) {
    lines.push(`... dan ${groups.length - shown.length} grup lainnya.`);
  }
  lines.push(
    '',
    '*Cara pilih (bisa lebih dari satu):*',
    '• Satu grup: `1`',
    '• Banyak grup: `1,3,5` atau `1-10`',
    '• Semua grup: `all` atau `semua`',
    ...(feature === 'botuse'
      ? [
          '• *Hanya aktif* di grup tertentu (sisanya mati): `only 1,3`',
          '• *Nonaktif* di grup tertentu (sisanya aktif): `except 2,4`',
        ]
      : []),
    '• Atau langsung kirim *link grup* / *ID grup*',
    feature === 'botuse'
      ? `_Contoh cepat: \`${prefix}${cmdName} all on\` · \`${prefix}${cmdName} only 1,3\` · \`${prefix}${cmdName} except 2\` · Ketik *batal* untuk membatalkan._`
      : `_Contoh cepat: \`${prefix}${cmdName} all off\` · \`${prefix}${cmdName} 1-5 mati\` · Ketik *batal* untuk membatalkan._`
  );
  return section(`Atur ${label} Grup`, lines);
}

function applyExclusiveBotMode(db, allGroups, selectedGroups, mode, skipped = []) {
  const selectedIds = new Set(selectedGroups.map((g) => normGroupId(g?.id)).filter(Boolean));
  const isOnly = mode === 'only';
  const toEnable = isOnly ? selectedGroups : allGroups.filter((g) => !selectedIds.has(normGroupId(g?.id)));
  const toDisable = isOnly ? allGroups.filter((g) => !selectedIds.has(normGroupId(g?.id))) : selectedGroups;

  const enableKeys = new Set(toEnable.map((g) => normGroupId(g?.id)).filter(Boolean));
  const disableKeys = new Set(toDisable.map((g) => normGroupId(g?.id)).filter(Boolean));
  const groups = db.read('groups');
  const now = new Date().toISOString();
  const seenKeys = new Set();

  for (let i = 0; i < groups.length; i++) {
    const key = normGroupId(groups[i]?.id);
    if (!key) continue;
    seenKeys.add(key);
    if (enableKeys.has(key)) {
      groups[i] = { ...groups[i], botEnabled: true, updatedAt: now };
    } else if (disableKeys.has(key)) {
      groups[i] = { ...groups[i], botEnabled: false, updatedAt: now };
    }
  }

  for (const target of [...toEnable, ...toDisable]) {
    const key = normGroupId(target?.id);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    groups.push({
      id: String(target.id).trim(),
      name: target.name || 'Grup WhatsApp',
      welcome: true,
      goodbye: true,
      botEnabled: enableKeys.has(key),
      antilink: false,
      antispam: true,
      muted: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Persist both enabled and disabled sets in one atomic write
  db.write('groups', groups);

  const lines = [
    ...kvLines([
      ['Mode', isOnly ? '*Whitelist (Hanya Grup Terpilih)*' : '*Blacklist (Kecuali Grup Terpilih)*'],
      ['Bot Aktif', `*${toEnable.length} grup*`],
      ['Bot Nonaktif', `*${toDisable.length} grup*`],
    ]),
    '',
    `*Grup Diizinkan (${toEnable.length}):*`,
    ...(toEnable.length > 0 ? toEnable.slice(0, 20).map((g, i) => `${i + 1}. ✅ *${g.name}*`) : ['_Tidak ada_']),
    '',
    `*Grup Dinonaktifkan (${toDisable.length}):*`,
    ...(toDisable.length > 0 ? toDisable.slice(0, 20).map((g, i) => `${i + 1}. ⛔ *${g.name}*`) : ['_Tidak ada_']),
  ];
  if (Array.isArray(skipped) && skipped.length > 0) {
    lines.push('', `_Dilewati: ${skipped.join(', ')}_`);
  }
  lines.push('', '_Owner tetap dapat mengatur bot di semua grup termasuk grup yang dinonaktifkan._');
  return section('Izin Grup Bot Diperbarui', lines);
}

function parseExclusivePrefix(raw) {
  const m = String(raw || '').trim().match(/^(only|hanya|whitelist|except|kecuali|blacklist)\s+(.+)$/i);
  if (!m) return null;
  const kw = m[1].toLowerCase();
  const mode = ['only', 'hanya', 'whitelist'].includes(kw) ? 'only' : 'except';
  return { mode, targetToken: m[2].trim() };
}

function buildStatePromptReply(feature, targetGroups) {
  const label = featureLabel(feature);
  const list = Array.isArray(targetGroups) ? targetGroups : [targetGroups];
  if (list.length === 1) {
    const targetGroup = list[0];
    const enabled = isFeatureEnabled(targetGroup, feature);
    return section(`Atur ${label} · ${targetGroup.name}`, [
      ...kvLines([
        ['Grup', `*${targetGroup.name}*`],
        ['ID', `\`${targetGroup.id}\``],
        ['Status Saat Ini', `*${statusText(enabled)}*`],
      ]),
      '',
      `Mau di-set *${label}* jadi apa? Balas dengan angka atau kata:`,
      '1. *Nyala* (Aktif)',
      '2. *Mati* (Nonaktif)',
      '',
      '_Ketik *batal* untuk membatalkan._',
    ]);
  }

  const preview = list.slice(0, 15).map((g, i) => `${i + 1}. *${g.name}*`);
  if (list.length > 15) {
    preview.push(`... dan ${list.length - 15} grup lainnya`);
  }
  return section(`Atur ${label} · ${list.length} Grup`, [
    `Grup terpilih (*${list.length}*):`,
    ...preview,
    '',
    `Mau di-set *${label}* untuk semua grup terpilih jadi apa? Balas dengan angka atau kata:`,
    '1. *Nyala* (Aktif)',
    '2. *Mati* (Nonaktif)',
    '',
    '_Ketik *batal* untuk membatalkan._',
  ]);
}

function applyToggleAndFormat(db, feature, targetGroups, nextEnabled, skipped = []) {
  const label = featureLabel(feature);
  const list = Array.isArray(targetGroups) ? targetGroups : [targetGroups];
  const field = featureField(feature);
  const patch = { [field]: nextEnabled };
  const updatedList = updateGroupRecordsBatch(db, list, patch);

  const onNote =
    feature === 'botuse'
      ? '_Bot sekarang diizinkan aktif di grup ini._'
      : `_Bot akan mengirim ${featureFullLabel(feature)} di grup ini._`;
  const offNote =
    feature === 'botuse'
      ? '_Bot dinonaktifkan di grup ini (hanya Owner yang tetap bisa mengatur)._'
      : `_Bot tidak akan mengirim ${featureFullLabel(feature)} di grup ini._`;

  if (updatedList.length === 1) {
    const updated = updatedList[0];
    const finalEnabled = isFeatureEnabled(updated, feature);
    return section(`${label} Grup Diperbarui`, [
      ...kvLines([
        ['Grup', `*${updated.name}*`],
        ['ID', `\`${updated.id}\``],
        ['Fitur', label],
        ['Status Baru', `*${statusText(finalEnabled)}*`],
      ]),
      '',
      finalEnabled ? onNote : offNote,
    ]);
  }

  const lines = [
    ...kvLines([
      ['Total Grup', `*${updatedList.length} grup*`],
      ['Fitur', label],
      ['Status Baru', `*${statusText(nextEnabled)}*`],
    ]),
    '',
    '*Grup yang Diperbarui:*',
    ...updatedList.slice(0, 25).map((g, i) => `${i + 1}. *${g.name}*`),
  ];
  if (updatedList.length > 25) {
    lines.push(`... dan ${updatedList.length - 25} grup lainnya.`);
  }
  if (Array.isArray(skipped) && skipped.length > 0) {
    lines.push('', `_Dilewati: ${skipped.join(', ')}_`);
  }
  lines.push(
    '',
    feature === 'botuse'
      ? nextEnabled
        ? '_Bot sekarang diizinkan aktif di grup-grup tersebut._'
        : '_Bot dinonaktifkan di grup-grup tersebut (hanya Owner yang tetap bisa mengatur)._'
      : nextEnabled
        ? `_Bot akan mengirim ${featureFullLabel(feature)} di grup-grup tersebut._`
        : `_Bot tidak akan mengirim ${featureFullLabel(feature)} di grup-grup tersebut._`
  );
  return section(`${label} Massal Diperbarui`, lines);
}

async function handleSessionReply({ text, chatId, senderNumber, db, sock }) {
  const sess = getActiveSession(chatId, senderNumber);
  if (!sess) return { handled: false };

  const clean = String(text || '').trim();
  if (!clean) return { handled: false };
  const lower = clean.toLowerCase();

  if (lower === 'batal' || lower === 'cancel') {
    const label = featureLabel(sess.feature);
    clearSession(chatId, senderNumber);
    return {
      handled: true,
      text: `Pengaturan *${label}* dibatalkan.`,
    };
  }

  if (sess.step === 'pick_group') {
    if (sess.feature === 'botuse') {
      const exclusive = parseExclusivePrefix(clean);
      if (exclusive) {
        const allGroups = Array.isArray(sess.groups) && sess.groups.length > 0
          ? sess.groups
          : await loadAvailableGroups(db, sock);
        const { groups: picked, skipped, error } = await resolveGroupTargets(exclusive.targetToken, {
          db,
          sock,
          groupsList: allGroups,
        });
        if (error) return { handled: true, text: error };
        if (!picked || picked.length === 0) return { handled: true, text: 'Grup tidak ditemukan.' };
        clearSession(chatId, senderNumber);
        return {
          handled: true,
          text: applyExclusiveBotMode(db, allGroups, picked, exclusive.mode, skipped),
          data: {
            mode: exclusive.mode,
            groupIds: picked.map((g) => g.id),
          },
        };
      }
    }

    const parts = clean.split(/\s+/);
    const maybeInlineState = parts.length >= 2 ? parseToggleChoice(parts[parts.length - 1]) : null;
    const targetToken = maybeInlineState !== null ? parts.slice(0, -1).join(' ') : clean;

    if (!looksLikeGroupTargetInput(targetToken)) {
      return { handled: false };
    }

    const { groups: targetGroups, skipped, error } = await resolveGroupTargets(targetToken, {
      db,
      sock,
      groupsList: sess.groups,
    });
    if (error) {
      return { handled: true, text: error };
    }
    if (!targetGroups || targetGroups.length === 0) {
      return { handled: false };
    }

    if (maybeInlineState !== null) {
      clearSession(chatId, senderNumber);
      return {
        handled: true,
        text: applyToggleAndFormat(db, sess.feature, targetGroups, maybeInlineState, skipped),
        data: {
          groupIds: targetGroups.map((g) => g.id),
          feature: sess.feature,
          enabled: maybeInlineState,
        },
      };
    }

    const sanitizedTargets = targetGroups.map((g) => ({
      id: g.id,
      name: g.name,
      welcome: g.welcome !== false,
      goodbye: g.goodbye !== false,
      botEnabled: g.botEnabled !== false,
    }));
    setSession(chatId, senderNumber, {
      step: 'pick_state',
      feature: sess.feature,
      targetGroups: sanitizedTargets,
      skipped,
    });
    return {
      handled: true,
      text: buildStatePromptReply(sess.feature, sanitizedTargets),
      buttons: [
        { label: 'Nyala', value: '1' },
        { label: 'Mati', value: '2' },
        { label: 'Batal', value: 'batal' },
      ],
    };
  }

  if (sess.step === 'pick_state' && Array.isArray(sess.targetGroups) && sess.targetGroups.length > 0) {
    const choice = parseToggleChoice(clean, { allowNumbers: true });
    if (choice === null) {
      if (/^\d+$/.test(clean)) {
        return {
          handled: true,
          text: `Pilihan tidak valid. Ketik *1* (Nyala), *2* (Mati), atau *batal*.`,
        };
      }
      return { handled: false };
    }
    clearSession(chatId, senderNumber);
    return {
      handled: true,
      text: applyToggleAndFormat(db, sess.feature, sess.targetGroups, choice, sess.skipped),
      data: {
        groupIds: sess.targetGroups.map((g) => g.id),
        feature: sess.feature,
        enabled: choice,
      },
    };
  }

  return { handled: false };
}

function buildVoteBar(count, total, length = 10) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const filled = Math.round((pct / 100) * length);
  return `${'█'.repeat(filled)}${'░'.repeat(length - filled)} ${count} (${pct}%)`;
}

function formatPollResult(poll) {
  const voters = poll.votes && typeof poll.votes === 'object' ? poll.votes : {};
  const counts = poll.options.map(() => 0);
  for (const idx of Object.values(voters)) {
    const n = Number(idx);
    if (Number.isInteger(n) && n >= 0 && n < counts.length) counts[n]++;
  }
  const totalVotes = Object.keys(voters).length;
  const lines = [
    `*${poll.question}*`,
    `ID: \`${poll.id}\` · Status: *${poll.closed ? 'Ditutup' : 'Aktif'}* · Total suara: *${totalVotes}*`,
    '',
  ];
  poll.options.forEach((opt, i) => {
    lines.push(`${i + 1}. ${opt}`);
    lines.push(`   ${buildVoteBar(counts[i], totalVotes, 10)}`);
  });
  return section('Hasil Polling', lines);
}

module.exports = {
  name: 'groupmanage',
  description:
    'Manajemen grup lanjutan: tagall, hidetag, polling & voting, statistik grup, daftar anggota, AFK, welcome/goodbye, izin bot per grup (.setbotuse), dan peraturan grup.',
  command: [
    'tagall',
    'hidetag',
    'poll',
    'vote',
    'groupstats',
    'groupmember',
    'afk',
    'back',
    'welcome',
    'goodbye',
    'setwelcome',
    'setgoodbye',
    'setbotuse',
    'setrules',
    'rules',
  ],
  alias: [
    'polling',
    'gcstats',
    'members',
    'peraturan',
    'unafk',
    'setbye',
    'setleft',
    'welcomeset',
    'goodbyeset',
    'botuse',
    'setbot',
    'botgroup',
    'gcbot',
  ],
  category: 'Administration',
  permission: 'admin',
  commandPermissions: {
    setbotuse: 'owner',
    botuse: 'owner',
    setbot: 'owner',
    botgroup: 'owner',
    gcbot: 'owner',
    vote: 'public',
    groupstats: 'public',
    gcstats: 'public',
    groupmember: 'public',
    members: 'public',
    afk: 'public',
    back: 'public',
    unafk: 'public',
    rules: 'public',
    peraturan: 'public',
  },
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  async execute(ctx) {
    const {
      command,
      args,
      text,
      prefix,
      db,
      isGroup,
      chatId,
      group,
      sock,
      senderNumber,
      senderName,
    } = ctx;

    // 1. .afk [alasan] (works in group & private)
    if (command === 'afk') {
      const reason = String(text || 'Sedang sibuk').trim().slice(0, 140);
      const list = db.read('afk');
      const now = new Date().toISOString();
      const idx = list.findIndex((a) => a.number === senderNumber && a.chatId === (isGroup ? chatId : 'global'));
      const entry = {
        number: senderNumber,
        name: senderName || senderNumber,
        chatId: isGroup ? chatId : 'global',
        reason,
        since: now,
      };
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      db.write('afk', list);
      return section('Status AFK Aktif', [
        ...kvLines([
          ['Pengguna', `${entry.name} (${senderNumber})`],
          ['Alasan', reason],
          ['Mulai', formatDateTime(now)],
        ]),
        '',
        `_Ketik \`${prefix}back\` saat sudah kembali aktif._`,
      ]);
    }

    // 2. .back / .unafk
    if (command === 'back' || command === 'unafk') {
      const list = db.read('afk');
      const idx = list.findIndex(
        (a) => a.number === senderNumber && (a.chatId === chatId || a.chatId === 'global' || !isGroup)
      );
      if (idx === -1) {
        return 'Status AFK kamu saat ini tidak aktif.';
      }
      const removed = list[idx];
      list.splice(idx, 1);
      db.write('afk', list);
      const elapsedMs = Math.max(0, Date.now() - new Date(removed.since).getTime());
      return section('Selamat Datang Kembali', [
        ...kvLines([
          ['Pengguna', `*${senderName || removed.name}*`],
          ['Alasan Sebelumnya', removed.reason],
          ['Durasi AFK', formatDuration(elapsedMs)],
        ]),
      ]);
    }

    // 3. .setwelcome / .setgoodbye / .setbotuse / .welcome / .goodbye (works in BOTH DM and group!)
    if (
      [
        'setwelcome',
        'setgoodbye',
        'setbye',
        'setleft',
        'welcomeset',
        'goodbyeset',
        'welcome',
        'goodbye',
        'setbotuse',
        'botuse',
        'setbot',
        'botgroup',
        'gcbot',
      ].includes(command)
    ) {
      const feature = ['setgoodbye', 'setbye', 'setleft', 'goodbyeset', 'goodbye'].includes(command)
        ? 'goodbye'
        : ['setbotuse', 'botuse', 'setbot', 'botgroup', 'gcbot'].includes(command)
          ? 'botuse'
          : 'welcome';
      const cmdName = featureCommandName(feature);
      const isSetCmd = command !== 'welcome' && command !== 'goodbye';
      const label = featureLabel(feature);
      const rawText = String(text || '').trim();
      const lower = rawText.toLowerCase();

      // Custom global default welcome message shortcut: .setwelcome global <pesan>
      if (feature === 'welcome' && /^global\s+/i.test(rawText)) {
        const msgText = rawText.replace(/^global\s+/i, '').trim().slice(0, 600);
        db.updateSettings({ welcomeMessage: msgText });
        return section('Pesan Welcome Global Diperbarui', [msgText]);
      }

      // No args:
      // - .setwelcome / .setgoodbye / .setbotuse -> ALWAYS send group list & ask which group by number
      // - .welcome / .goodbye inside group -> show status + hint; in DM -> send group list
      if (!rawText) {
        if (!isSetCmd && isGroup && group) {
          const enabled = isFeatureEnabled(group, feature);
          const customMsg = feature === 'goodbye' ? group.goodbyeMessage : group.welcomeMessage;
          return section(`Pengaturan ${label} Grup`, [
            ...kvLines([
              ['Grup', `*${group.name || 'Grup WhatsApp'}*`],
              ['Status', `*${statusText(enabled)}*`],
              ['Pesan Kustom', customMsg || '(default sistem)'],
            ]),
            '',
            `Ubah cepat: \`${prefix}${feature} on\` · \`${prefix}${feature} off\` · \`${prefix}${feature} reset\` · \`${prefix}${feature} <pesan>\``,
            `Atur grup lain: \`${prefix}${cmdName}\` (pilih pakai angka/link/ID)`,
          ]);
        }

        const groups = await loadAvailableGroups(db, sock);
        if (groups.length === 0) {
          return section(
            `Atur ${label} Grup`,
            'Belum ada grup yang terhubung atau tercatat di database. Pastikan bot sudah dimasukkan ke grup terlebih dahulu.'
          );
        }
        setSession(chatId, senderNumber, {
          step: 'pick_group',
          feature,
          groups,
        });
        return {
          text: buildGroupPickerReply(feature, groups, prefix),
        };
      }

      // Direct toggle for current group when running inside a group (e.g. .setwelcome off / .setbotuse off)
      const directState = parseToggleChoice(lower);
      if (directState !== null && args.length === 1) {
        if (!isGroup) {
          const groups = await loadAvailableGroups(db, sock);
          if (groups.length === 0) {
            return 'Belum ada grup tercatat. Masukkan bot ke grup terlebih dahulu.';
          }
          setSession(chatId, senderNumber, {
            step: 'pick_group',
            feature,
            groups,
          });
          return {
            text: `Kirim *angka*, *link grup*, atau *ID grup* dulu untuk mengatur *${label}* ke *${statusText(directState)}*.\n\n${buildGroupPickerReply(feature, groups, prefix)}`,
          };
        }
        const currentGroup = db.read('groups').find((g) => normGroupId(g?.id) === normGroupId(chatId)) || group || { id: chatId, name: 'Grup WhatsApp' };
        return applyToggleAndFormat(db, feature, currentGroup, directState);
      }

      // Custom message reset / update inside group (welcome & goodbye only)
      if (feature !== 'botuse' && isGroup && lower === 'reset') {
        const patch =
          feature === 'goodbye'
            ? { goodbye: true, goodbyeMessage: null }
            : { welcome: true, welcomeMessage: null };
        updateGroupRecord(db, chatId, group?.name, patch);
        return `Pesan ${feature} grup dikembalikan ke default sistem.`;
      }

      if (feature !== 'botuse' && /^msg\s+/i.test(rawText) && isGroup) {
        const customText = rawText.replace(/^msg\s+/i, '').trim().slice(0, 600);
        const patch =
          feature === 'goodbye'
            ? { goodbye: true, goodbyeMessage: customText }
            : { welcome: true, welcomeMessage: customText };
        updateGroupRecord(db, chatId, group?.name, patch);
        return section(`Pesan ${label} Disimpan`, [customText]);
      }

      // Whitelist / Blacklist mode for .setbotuse: .setbotuse only 1,3 | .setbotuse except 2,4
      if (feature === 'botuse') {
        const exclusive = parseExclusivePrefix(rawText);
        if (exclusive) {
          const prevSess = getActiveSession(chatId, senderNumber);
          const allGroups =
            prevSess?.step === 'pick_group' && Array.isArray(prevSess.groups) && prevSess.groups.length > 0
              ? prevSess.groups
              : await loadAvailableGroups(db, sock);
          if (allGroups.length === 0) {
            return 'Belum ada grup tercatat. Masukkan bot ke grup terlebih dahulu.';
          }
          const { groups: picked, skipped, error } = await resolveGroupTargets(exclusive.targetToken, {
            db,
            sock,
            groupsList: allGroups,
          });
          if (error) return error;
          if (!picked || picked.length === 0) {
            return `Grup \`${exclusive.targetToken}\` tidak ditemukan. Ketik \`${prefix}${cmdName}\` untuk melihat daftar grup.`;
          }
          clearSession(chatId, senderNumber);
          return applyExclusiveBotMode(db, allGroups, picked, exclusive.mode, skipped);
        }
      }

      // Parse target group(s): all/semua/* | range (1-10) | list (1,3,5) | link | ID + optional inline state
      const maybeState = args.length >= 2 ? parseToggleChoice(args[args.length - 1]) : null;
      const targetToken = maybeState !== null ? args.slice(0, -1).join(' ') : rawText;

      if (looksLikeGroupTargetInput(targetToken)) {
        const prevSess = getActiveSession(chatId, senderNumber);
        const groupsList =
          prevSess?.step === 'pick_group' && Array.isArray(prevSess.groups) && prevSess.groups.length > 0
            ? prevSess.groups
            : await loadAvailableGroups(db, sock);
        const { groups: targetGroups, skipped, error } = await resolveGroupTargets(targetToken, {
          db,
          sock,
          groupsList,
        });
        if (error) return error;
        if (!targetGroups || targetGroups.length === 0) {
          return `Grup \`${targetToken}\` tidak ditemukan. Ketik \`${prefix}${cmdName}\` untuk melihat daftar grup.`;
        }
        if (maybeState !== null) {
          clearSession(chatId, senderNumber);
          return applyToggleAndFormat(db, feature, targetGroups, maybeState, skipped);
        }
        const sanitizedTargets = targetGroups.map((g) => ({
          id: g.id,
          name: g.name,
          welcome: g.welcome !== false,
          goodbye: g.goodbye !== false,
          botEnabled: g.botEnabled !== false,
        }));
        setSession(chatId, senderNumber, {
          step: 'pick_state',
          feature,
          targetGroups: sanitizedTargets,
          skipped,
        });
        return {
          text: buildStatePromptReply(feature, sanitizedTargets),
          buttons: [
            { label: 'Nyala', value: '1' },
            { label: 'Mati', value: '2' },
            { label: 'Batal', value: 'batal' },
          ],
        };
      }

      // Preserve setting custom welcome/goodbye message inside a group with .welcome <pesan> / .goodbye <pesan>
      if (!isSetCmd && isGroup && feature !== 'botuse') {
        const patch =
          feature === 'goodbye'
            ? { goodbye: true, goodbyeMessage: rawText.slice(0, 600) }
            : { welcome: true, welcomeMessage: rawText.slice(0, 600) };
        updateGroupRecord(db, chatId, group?.name, patch);
        return section(`Pesan ${label} Disimpan`, [rawText.slice(0, 600)]);
      }

      return [
        `Gunakan: \`${prefix}${cmdName}\` untuk memilih grup dari daftar.`,
        `Atau langsung: \`${prefix}${cmdName} <all|1-10|1,3,5|link|idGrup> <on|off>\``,
        isGroup
          ? feature === 'botuse'
            ? `Di grup ini: \`${prefix}${cmdName} on\` / \`off\``
            : `Di grup ini: \`${prefix}${cmdName} on\` / \`off\` / \`msg <pesan>\``
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    }

    // All remaining commands operate inside a group chat
    if (!isGroup) {
      return `Perintah *${prefix}${command}* hanya dapat digunakan di dalam grup WhatsApp.`;
    }

    // 3. .tagall [pesan] (admin)
    if (command === 'tagall') {
      const message = text || 'Perhatian seluruh anggota grup!';
      if (!sock || typeof sock.groupMetadata !== 'function') {
        return `Perintah *${prefix}tagall* memerlukan koneksi WhatsApp aktif di dalam grup.`;
      }
      const { metadata, participants } = await fetchGroupParticipants(sock, chatId);
      if (participants.length === 0) {
        return 'Gagal memuat daftar anggota grup.';
      }
      const mentions = participants.map((p) => p.id).filter(Boolean);
      const lines = participants.map((p, i) => `${i + 1}. @${getParticipantTag(p)}`);
      return {
        text: section(`Tag All · ${metadata?.subject || group?.name || 'Grup'}`, [
          `*Pesan:* ${message}`,
          `Total anggota: ${participants.length}`,
          '',
          ...lines,
        ]),
        mentions,
      };
    }

    // 4. .hidetag <pesan> (admin)
    if (command === 'hidetag') {
      if (!text) return `Gunakan: \`${prefix}hidetag <pesan>\``;
      if (!sock || typeof sock.groupMetadata !== 'function') {
        return `Perintah *${prefix}hidetag* memerlukan koneksi WhatsApp aktif di dalam grup.`;
      }
      const { participants } = await fetchGroupParticipants(sock, chatId);
      const mentions = participants.map((p) => p.id).filter(Boolean);
      return {
        text,
        mentions,
      };
    }

    // 5. .groupmember / .members
    if (command === 'groupmember' || command === 'members') {
      if (sock && typeof sock.groupMetadata === 'function') {
        const { metadata, participants } = await fetchGroupParticipants(sock, chatId);
        const superadmins = participants.filter((p) => p.admin === 'superadmin');
        const admins = participants.filter((p) => p.admin === 'admin');
        const members = participants.filter((p) => !p.admin);
        const displayList = participants.slice(0, 60).map((p, idx) => {
          const badge = p.admin === 'superadmin' ? ' [Pembuat]' : p.admin === 'admin' ? ' [Admin]' : '';
          const tag = getParticipantTag(p);
          return `${idx + 1}. @${tag}${badge}`;
        });
        if (participants.length > 60) {
          displayList.push(`... dan ${participants.length - 60} anggota lainnya`);
        }
        return {
          text: section(`Anggota Grup · ${metadata?.subject || group?.name || 'Grup'}`, [
            ...kvLines([
              ['Total', `${participants.length} anggota`],
              ['Pembuat / Admin', `${superadmins.length} / ${admins.length}`],
              ['Member Biasa', `${members.length}`],
            ]),
            '',
            ...displayList,
          ]),
          mentions: participants.slice(0, 60).map((p) => p.id).filter(Boolean),
        };
      }

      // Fallback to actual DB-tracked group activity members when running in web tester
      const statsList = db.read('group_stats');
      const gs = statsList.find((s) => s.groupId === chatId);
      const tracked = gs?.members ? Object.entries(gs.members) : [];
      if (tracked.length === 0) {
        return section('Anggota Grup', [
          'Koneksi WhatsApp belum aktif dan belum ada riwayat anggota tercatat di grup ini.',
        ]);
      }
      const lines = tracked.slice(0, 40).map(([num, m], idx) => `${idx + 1}. ${m.name || num} (${num}) — ${m.messages || 0} pesan`);
      return section(`Anggota Tercatat (${tracked.length})`, lines);
    }

    // 6. .groupstats / .gcstats
    if (command === 'groupstats' || command === 'gcstats') {
      const statsList = db.read('group_stats');
      const gs = statsList.find((s) => s.groupId === chatId);
      const pollsCount = db.read('polls').filter((p) => p.groupId === chatId).length;
      if (!gs) {
        return section('Statistik Grup', [
          'Belum ada statistik aktivitas yang tercatat untuk grup ini.',
          `Total polling dibuat: ${pollsCount}`,
        ]);
      }
      const memberEntries = Object.entries(gs.members || {})
        .map(([num, m]) => ({
          number: num,
          name: m.name || num,
          messages: Number(m.messages || 0),
          commands: Number(m.commands || 0),
        }))
        .sort((a, b) => b.messages - a.messages);
      const topLines = memberEntries.slice(0, 5).map(
        (m, i) => `${i + 1}. *${m.name}* — ${m.messages} pesan · ${m.commands} cmd`
      );
      return section(`Statistik Grup · ${group?.name || 'Grup'}`, [
        ...kvLines([
          ['Total Pesan', `${gs.totalMessages || 0} pesan`],
          ['Total Command', `${gs.totalCommands || 0} perintah`],
          ['Anggota Aktif', `${memberEntries.length} orang`],
          ['Total Polling', `${pollsCount} polling`],
          ['Dicatat Sejak', formatDateTime(gs.createdAt)],
          ['Aktivitas Terakhir', formatDateTime(gs.lastActivityAt)],
        ]),
        '',
        '*Anggota Paling Aktif:*',
        ...(topLines.length > 0 ? topLines : ['Belum ada data.']),
      ]);
    }

    // 7. .poll (admin): Pertanyaan | Opsi 1 | Opsi 2 ... | list | result <id> | close <id>
    if (command === 'poll' || command === 'polling') {
      const sub = String(args[0] || '').toLowerCase();
      const polls = db.read('polls');
      const groupPolls = polls.filter((p) => p.groupId === chatId);

      if (sub === 'list') {
        if (groupPolls.length === 0) return section('Daftar Polling', 'Belum ada polling di grup ini.');
        const lines = groupPolls.slice(0, 10).map(
          (p, i) =>
            `${i + 1}. \`${p.id}\` · *${p.closed ? 'Ditutup' : 'Aktif'}*\n   ${p.question} (${
              Object.keys(p.votes || {}).length
            } suara)`
        );
        return section(`Polling Grup (${groupPolls.length})`, lines);
      }

      if (sub === 'result' || sub === 'hasil') {
        const id = String(args[1] || '').toUpperCase();
        const target = id
          ? groupPolls.find((p) => p.id.toUpperCase() === id)
          : groupPolls.find((p) => !p.closed) || groupPolls[0];
        if (!target) return `Polling tidak ditemukan. Lihat daftar: \`${prefix}poll list\``;
        return formatPollResult(target);
      }

      if (sub === 'close' || sub === 'tutup') {
        const id = String(args[1] || '').toUpperCase();
        const target = polls.find((p) => p.groupId === chatId && p.id.toUpperCase() === id);
        if (!target) return `Polling \`${id}\` tidak ditemukan di grup ini.`;
        target.closed = true;
        target.closedAt = new Date().toISOString();
        db.write('polls', polls);
        return formatPollResult(target);
      }

      const parts = parsePipeArgs(text).filter(Boolean);
      if (parts.length < 3) {
        return [
          `Gunakan: \`${prefix}poll Pertanyaan | Opsi 1 | Opsi 2 [| Opsi 3...]\``,
          `Contoh: \`${prefix}poll Makan siang apa? | Nasi Goreng | Bakso | Mie Ayam\``,
          `Sub-perintah: \`list\`, \`result <id>\`, \`close <id>\``,
        ].join('\n');
      }
      const question = parts[0].slice(0, 180);
      const options = parts.slice(1, 11).map((o) => o.slice(0, 80));
      if (options.length < 2) return 'Polling membutuhkan minimal 2 pilihan.';

      const entry = {
        id: generateId('POL', polls.map((p) => p.id)),
        groupId: chatId,
        question,
        options,
        votes: {},
        createdBy: senderNumber,
        createdAt: new Date().toISOString(),
        closed: false,
      };
      polls.unshift(entry);
      db.write('polls', polls);

      // Send native WhatsApp poll when connected via Baileys
      if (sock && typeof sock.sendMessage === 'function') {
        try {
          await sock.sendMessage(chatId, {
            poll: {
              name: question,
              values: options,
              selectableCount: 1,
            },
          });
        } catch {
          // DB-backed .vote still works cleanly even if native poll isn't delivered
        }
      }

      const optLines = options.map((o, i) => `${i + 1}. ${o}`);
      return section('Polling Dibuat', [
        `*${question}*`,
        `ID: \`${entry.id}\``,
        '',
        ...optLines,
        '',
        `_Vote via bot: \`${prefix}vote ${entry.id} <nomor>\` (atau langsung \`${prefix}vote <nomor>\`)_`,
      ]);
    }

    // 8. .vote [id_poll] <nomor_opsi>
    if (command === 'vote') {
      const polls = db.read('polls');
      const activeGroupPolls = polls.filter((p) => p.groupId === chatId && !p.closed);
      if (activeGroupPolls.length === 0) {
        return 'Tidak ada polling aktif di grup ini.';
      }

      let poll = null;
      let rawChoice = '';
      if (args.length >= 2) {
        const maybeId = String(args[0] || '').toUpperCase();
        poll = activeGroupPolls.find((p) => p.id.toUpperCase() === maybeId) || null;
        rawChoice = args[1];
      } else if (args.length === 1) {
        poll = activeGroupPolls[0];
        rawChoice = args[0];
      }

      const choiceNum = Number(rawChoice);
      if (!poll || !Number.isInteger(choiceNum) || choiceNum < 1 || choiceNum > poll.options.length) {
        const ref = poll || activeGroupPolls[0];
        return `Gunakan: \`${prefix}vote ${ref.id} <1-${ref.options.length}>\`\nOpsi:\n${ref.options
          .map((o, i) => `${i + 1}. ${o}`)
          .join('\n')}`;
      }

      const targetPoll = polls.find((p) => p.id === poll.id);
      if (!targetPoll.votes || typeof targetPoll.votes !== 'object') targetPoll.votes = {};
      const previous = targetPoll.votes[senderNumber];
      targetPoll.votes[senderNumber] = choiceNum - 1;
      db.write('polls', polls);

      const note =
        previous !== undefined && previous !== choiceNum - 1
          ? `Pilihan kamu diperbarui menjadi *${choiceNum}. ${targetPoll.options[choiceNum - 1]}*.`
          : `Suara kamu tercatat untuk *${choiceNum}. ${targetPoll.options[choiceNum - 1]}*.`;
      return `${note}\n\n${formatPollResult(targetPoll)}`;
    }

    // (welcome/goodbye/setwelcome/setgoodbye handled above so they work in both DM and group chats)

    // 11. .setrules <peraturan> (admin)
    if (command === 'setrules') {
      if (!text) return `Gunakan: \`${prefix}setrules <isi peraturan grup>\``;
      if (text.length > 2000) return 'Peraturan grup terlalu panjang (maksimal 2.000 karakter).';
      updateGroupRecord(db, chatId, group?.name, {
        rules: text,
        rulesUpdatedAt: new Date().toISOString(),
        rulesUpdatedBy: senderName || senderNumber,
      });
      return section('Peraturan Grup Diperbarui', [
        text,
        '',
        `_Lihat kapan saja dengan \`${prefix}rules\`_`,
      ]);
    }

    // 12. .rules / .peraturan
    if (command === 'rules' || command === 'peraturan') {
      const current = db.read('groups').find((g) => g.id === chatId) || group;
      if (!current?.rules) {
        return section('Peraturan Grup', [
          'Belum ada peraturan yang diatur untuk grup ini.',
          `_Admin dapat mengatur dengan \`${prefix}setrules <peraturan>\`_`,
        ]);
      }
      return section(`Peraturan · ${current.name || 'Grup'}`, [
        current.rules,
        '',
        current.rulesUpdatedAt ? `_Diperbarui: ${formatDateTime(current.rulesUpdatedAt)}_` : '',
      ]);
    }

    return null;
  },
};
