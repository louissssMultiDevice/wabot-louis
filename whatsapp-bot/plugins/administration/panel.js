'use strict';

/**
 * panel.js — Owner-only Pterodactyl-style Hosting Panel Management Commands
 *
 * Commands (STRICTLY permission: 'owner'):
 *   - .createpanel / .cp <nama> | <password> | <preset_atau_ramMb> | [cpu%] | [diskMb] | [namaPanel] | [neara/custom]
 *   - .cpanel (interactive manager: pilih 1 / banyak / rentang / all -> info / suspend / aktifkan / start / restart / stop / hapus)
 *   - .listpanel (daftar bernomor seluruh user & panel)
 *   - .panelinfo [all|1-10|1,3,5|idPanel|idUser]
 *   - .suspendpanel [all|1-10|1,3,5|idPanel|idUser]
 *   - .unsuspendpanel [all|1-10|1,3,5|idPanel|idUser]
 *   - .delpanel [all|1-10|1,3,5|idPanel|idUser] [ya]
 */

const panelManager = require('../../system/panelManager');
const { section, kvLines } = require('../../lib/formatter');
const { parsePipeArgs, toJid } = require('../../lib/helpers');

const SESSION_TTL_MS = 5 * 60 * 1000;
const panelSessions = new Map();

function sessionKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function getActiveSession(chatId, senderNumber) {
  const key = sessionKey(chatId, senderNumber);
  const sess = panelSessions.get(key);
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    panelSessions.delete(key);
    return null;
  }
  return sess;
}

function setSession(chatId, senderNumber, data) {
  const now = Date.now();
  panelSessions.set(sessionKey(chatId, senderNumber), {
    ...data,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

function clearSession(chatId, senderNumber) {
  panelSessions.delete(sessionKey(chatId, senderNumber));
}

function hasActiveSession(chatId, senderNumber) {
  return Boolean(getActiveSession(chatId, senderNumber));
}

function getSessionUpdatedAt(chatId, senderNumber) {
  const sess = getActiveSession(chatId, senderNumber);
  return sess ? Number(sess.updatedAt || 1) : 0;
}

function resolveAdminLabel(senderName, senderNumber, settings) {
  const cleanName = String(senderName || '').trim();
  if (cleanName.toLowerCase().includes('ndii')) return 'Ndii';
  if (cleanName.toLowerCase().includes('handi')) return 'Handi';
  if (senderNumber && settings?.owner?.number && senderNumber.includes(settings.owner.number.slice(-6))) {
    return settings.owner.name || 'Handi';
  }
  return cleanName || 'Handi';
}

function getPanelUrl(settings) {
  return panelManager.resolvePanelLoginUrl('', settings);
}

function listAllServersSnapshot() {
  return panelManager.listServersForUser({ role: 'admin' }).map((s) => ({
    ...s,
  }));
}

function isAllTarget(raw) {
  const lower = String(raw || '').trim().toLowerCase();
  return lower === 'all' || lower === 'semua' || lower === '*';
}

function isConfirmWord(raw) {
  const lower = String(raw || '').trim().toLowerCase();
  return ['ya', 'y', 'yes', 'iya', 'ok', 'oke', 'confirm', 'konfirmasi', 'gas', 'hapus'].includes(lower);
}

function isCancelWord(raw) {
  const lower = String(raw || '').trim().toLowerCase();
  return ['batal', 'cancel', 'tidak', 'no', 'n', 'gak', 'ga', 'nggak'].includes(lower);
}

function parseActionToken(raw, { allowNumbers = false } = {}) {
  const lower = String(raw || '').trim().toLowerCase();
  if (!lower) return null;
  if (allowNumbers) {
    if (lower === '1') return 'info';
    if (lower === '2') return 'suspend';
    if (lower === '3') return 'unsuspend';
    if (lower === '4') return 'start';
    if (lower === '5') return 'restart';
    if (lower === '6') return 'stop';
    if (lower === '7') return 'delete';
  }
  if (['info', 'detail', 'cek', 'lihat'].includes(lower)) return 'info';
  if (['suspend', 'bekukan', 'freeze', 'lock'].includes(lower)) return 'suspend';
  if (['unsuspend', 'aktifkan', 'aktif', 'unfreeze', 'unlock', 'open'].includes(lower)) return 'unsuspend';
  if (['start', 'nyala', 'nyalakan', 'hidupkan', 'run', 'on'].includes(lower)) return 'start';
  if (['restart', 'reboot', 'reload', 'ulang'].includes(lower)) return 'restart';
  if (['stop', 'mati', 'matikan', 'kill', 'off'].includes(lower)) return 'stop';
  if (['hapus', 'del', 'delete', 'rm', 'remove', 'delpanel'].includes(lower)) return 'delete';
  return null;
}

function actionLabel(action) {
  switch (action) {
    case 'info':
      return 'Info / Detail';
    case 'suspend':
      return 'Suspend';
    case 'unsuspend':
      return 'Aktifkan (Unsuspend)';
    case 'start':
      return 'Start';
    case 'restart':
      return 'Restart';
    case 'stop':
      return 'Stop';
    case 'delete':
      return 'Hapus Permanen';
    default:
      return String(action || 'Aksi');
  }
}

function isPanelIdLike(tok) {
  const clean = String(tok || '').trim();
  if (!clean) return false;
  if (/^NH\d+$/i.test(clean)) return true;
  if (/^SRV\d+(?:-\d+)?$/i.test(clean)) return true;
  if (/^(pnl|usr|adm)-[a-z0-9_-]+$/i.test(clean)) return true;
  if (clean.includes('@')) return true;
  return false;
}

function looksLikePanelTargetInput(raw, knownServers = []) {
  const clean = String(raw || '').trim();
  if (!clean) return false;
  if (isAllTarget(clean)) return true;
  const compactRanges = clean.replace(/\s*-\s*/g, '-');
  const tokens = compactRanges.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return false;

  const knownMatch = (tok) => {
    const lower = tok.toLowerCase();
    return knownServers.some(
      (s) =>
        String(s.idPanel || '').toLowerCase() === lower ||
        String(s.ownerUserId || '').toLowerCase() === lower ||
        String(s.ownerUsername || '').toLowerCase() === lower ||
        String(s.ownerEmail || '').toLowerCase() === lower
    );
  };

  return tokens.every(
    (tok) =>
      isAllTarget(tok) ||
      /^\d{1,4}$/.test(tok) ||
      /^\d{1,4}-\d{1,4}$/.test(tok) ||
      /^\d{1,4}\.\.\d{1,4}$/.test(tok) ||
      isPanelIdLike(tok) ||
      knownMatch(tok)
  );
}

function resolvePanelTargets(rawTarget, serversList = null) {
  const target = String(rawTarget || '').trim();
  const list = Array.isArray(serversList) ? serversList : listAllServersSnapshot();
  if (!target) return { panels: [], skipped: [], error: null };

  if (list.length === 0) {
    return { panels: [], skipped: [], error: 'Belum ada server panel yang dibuat.' };
  }

  if (isAllTarget(target)) {
    return { panels: list.map((s) => ({ ...s })), skipped: [], error: null };
  }

  const compactRanges = target.replace(/\s*-\s*/g, '-');
  const tokens = compactRanges.split(/[\s,]+/).filter(Boolean);
  const selected = [];
  const seenIds = new Set();
  const skipped = [];

  const pushUnique = (srv) => {
    if (!srv || !srv.idPanel || seenIds.has(srv.idPanel)) return;
    seenIds.add(srv.idPanel);
    selected.push({ ...srv });
  };

  for (const tok of tokens) {
    if (isAllTarget(tok)) {
      list.forEach(pushUnique);
      continue;
    }

    const rangeMatch = tok.match(/^(\d{1,4})(?:-|\.\.)(\d{1,4})$/);
    if (rangeMatch) {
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
      for (let i = clampedStart; i <= clampedEnd; i++) {
        if (list[i - 1]) pushUnique(list[i - 1]);
      }
      continue;
    }

    if (/^\d{1,4}$/.test(tok)) {
      const idx = Number(tok);
      if (idx < 1 || idx > list.length) {
        skipped.push(`${tok} (tersedia 1-${list.length})`);
        continue;
      }
      pushUnique(list[idx - 1]);
      continue;
    }

    const lower = tok.toLowerCase();
    const byId = list.find((s) => String(s.idPanel || '').toLowerCase() === lower);
    if (byId) {
      pushUnique(byId);
      continue;
    }

    const byOwner = list.filter(
      (s) =>
        String(s.ownerUserId || '').toLowerCase() === lower ||
        String(s.ownerUsername || '').toLowerCase() === lower ||
        String(s.ownerEmail || '').toLowerCase() === lower
    );
    if (byOwner.length > 0) {
      byOwner.forEach(pushUnique);
      continue;
    }

    skipped.push(tok);
  }

  if (selected.length === 0) {
    return {
      panels: [],
      skipped,
      error: `Panel tidak ditemukan. Pilih *all*, rentang seperti *1-${Math.min(10, list.length)}*, daftar seperti *1,3,5*, atau *ID Panel / ID User*.`,
    };
  }

  return { panels: selected, skipped, error: null };
}

function buildPanelPickerReply(mode, servers, prefix, settings) {
  const modeMeta = {
    manage: { title: 'Kelola Panel Hosting (CPanel)', verb: 'dikelola', cmd: 'cpanel' },
    delete: { title: 'Hapus Panel Hosting', verb: 'dihapus', cmd: 'delpanel' },
    suspend: { title: 'Suspend Panel Hosting', verb: 'disuspend', cmd: 'suspendpanel' },
    unsuspend: { title: 'Aktifkan Panel Hosting', verb: 'diaktifkan kembali', cmd: 'unsuspendpanel' },
    info: { title: 'Detail Panel Hosting', verb: 'dilihat detailnya', cmd: 'panelinfo' },
  };
  const meta = modeMeta[mode] || modeMeta.manage;
  const shown = servers.slice(0, 35);
  const lines = [
    `Pilih panel yang ingin *${meta.verb}*:`,
    '',
    ...shown.map((s, i) => {
      const exp = s.expiresAt ? new Date(s.expiresAt).toLocaleDateString('id-ID') : '-';
      return `${i + 1}. *${s.name}* (\`${s.idPanel}\`) — *${s.status}*\n   Owner: ${s.ownerName} (\`${s.ownerUserId}\`) · ${s.specs?.planLabel || 'Custom'} · s/d ${exp}`;
    }),
  ];
  if (servers.length > shown.length) {
    lines.push(`... dan ${servers.length - shown.length} panel lainnya.`);
  }
  lines.push(
    '',
    '*Cara pilih (bisa lebih dari satu):*',
    '• Satu panel: `1`',
    '• Banyak panel: `1,3,5` atau `1-10`',
    '• Semua panel: `all` atau `semua`',
    '• Atau langsung kirim *ID Panel* / *ID User* / *username*'
  );
  if (mode === 'delete') {
    lines.push(`_Contoh cepat: \`${prefix}delpanel all ya\` · \`${prefix}delpanel 1-5\` · Ketik *batal* untuk membatalkan._`);
  } else {
    lines.push(`_Contoh cepat: \`${prefix}${meta.cmd} 1-5\` · \`${prefix}${meta.cmd} all\` · Ketik *batal* untuk membatalkan._`);
  }
  const panelUrl = getPanelUrl(settings);
  if (panelUrl) {
    lines.push('', `• *Link Panel:* ${panelUrl}`);
  }
  return section(meta.title, lines);
}

function formatSelectedPreview(panels, limit = 15) {
  const lines = panels
    .slice(0, limit)
    .map((s, i) => `${i + 1}. *${s.name}* (\`${s.idPanel}\`) — ${s.ownerName} · *${s.status}*`);
  if (panels.length > limit) {
    lines.push(`... dan ${panels.length - limit} panel lainnya`);
  }
  return lines;
}

function buildActionPromptReply(panels) {
  const header = panels.length === 1 ? `Kelola Panel · ${panels[0].name}` : `Kelola ${panels.length} Panel`;
  return section(header, [
    `Panel terpilih (*${panels.length}*):`,
    ...formatSelectedPreview(panels),
    '',
    'Mau diapain? Balas dengan angka atau kata:',
    '1. *Info / Detail*',
    '2. *Suspend*',
    '3. *Aktifkan (Unsuspend)*',
    '4. *Start*',
    '5. *Restart*',
    '6. *Stop*',
    '7. *Hapus Permanen*',
    '',
    '_Ketik *batal* untuk membatalkan._',
  ]);
}

function buildConfirmPromptReply(action, panels, skipped = []) {
  const label = actionLabel(action);
  const title = action === 'delete' ? `Konfirmasi Hapus (${panels.length} Panel)` : `Konfirmasi ${label} (${panels.length} Panel)`;
  const lines = [
    `Kamu akan menjalankan *${label}* pada *${panels.length}* panel:`,
    ...formatSelectedPreview(panels),
  ];
  if (action === 'delete') {
    lines.push('', '_Peringatan: seluruh file workspace panel yang dihapus tidak bisa dikembalikan._');
  }
  if (Array.isArray(skipped) && skipped.length > 0) {
    lines.push('', `_Dilewati: ${skipped.join(', ')}_`);
  }
  lines.push(
    '',
    'Lanjutkan?',
    action === 'delete' ? '1. *Ya, Hapus Permanen*' : `1. *Ya, ${label}*`,
    '2. *Batal*'
  );
  return section(title, lines);
}

function executePanelActionBatch(action, targets, { adminLabel, settings, skipped = [] }) {
  const freshList = listAllServersSnapshot();
  const validTargets = [];
  const missing = [...skipped];

  for (const t of targets) {
    const found = freshList.find((s) => s.idPanel === t.idPanel);
    if (found) validTargets.push(found);
    else missing.push(t.idPanel);
  }

  if (validTargets.length === 0) {
    return {
      text: 'Panel yang dipilih sudah tidak tersedia atau telah dihapus sebelumnya.',
      data: { action, count: 0, results: [], failed: missing },
    };
  }

  const panelUrl = getPanelUrl(settings);

  if (action === 'info') {
    if (validTargets.length === 1) {
      const server = validTargets[0];
      const user = panelManager.getUserById(server.ownerUserId) || {
        idUser: server.ownerUserId,
        name: server.ownerName,
        username: server.ownerUsername,
        email: server.ownerEmail,
      };
      return {
        text: panelManager.formatPanelReceipt({
          user,
          server,
          plainPassword: null,
          appUrl: panelUrl,
          settings,
        }),
        data: { action, user, server, panelUrl },
      };
    }

    const lines = [
      `*Total Ditampilkan:* ${validTargets.length} panel`,
      '',
    ];
    for (const [i, s] of validTargets.slice(0, 20).entries()) {
      const spec = panelManager.formatSpecText(s.specs);
      const exp = s.expiresAt ? new Date(s.expiresAt).toLocaleDateString('id-ID') : '-';
      lines.push(
        `${i + 1}. *${s.name}* (\`${s.idPanel}\`)`,
        `   Owner: ${s.ownerName} (\`${s.ownerUserId}\`) · Status: *${s.status}*`,
        `   Spec: ${spec.ram} RAM | ${spec.cpu} CPU | ${spec.disk} Disk · Mode: ${s.botMode} · s/d ${exp}`
      );
    }
    if (validTargets.length > 20) {
      lines.push(`_...dan ${validTargets.length - 20} panel lainnya._`);
    }
    if (missing.length > 0) {
      lines.push('', `_Dilewati: ${missing.join(', ')}_`);
    }
    if (panelUrl) lines.push('', `• *Link Panel:* ${panelUrl}`);
    return {
      text: section(`Detail ${validTargets.length} Panel`, lines),
      data: { action, count: validTargets.length, panels: validTargets, panelUrl },
    };
  }

  const succeeded = [];
  const failed = [];

  for (const srv of validTargets) {
    try {
      if (action === 'delete') {
        panelManager.deletePanelServer(srv.idPanel);
        succeeded.push(srv);
      } else if (action === 'suspend' || action === 'unsuspend') {
        const nextStatus = action === 'suspend' ? 'suspended' : 'offline';
        const updated = panelManager.updatePanelServer(srv.idPanel, { status: nextStatus }, { isAdmin: true });
        succeeded.push(updated);
      } else if (action === 'start' || action === 'restart' || action === 'stop') {
        const updated = panelManager.powerAction(srv.idPanel, action);
        succeeded.push(updated);
      }
    } catch (err) {
      failed.push(`${srv.idPanel}: ${err?.message || 'gagal'}`);
    }
  }

  if (succeeded.length === 1 && failed.length === 0 && missing.length === 0) {
    const s = succeeded[0];
    if (action === 'delete') {
      return {
        text: section('Panel Dihapus', [
          ...kvLines([
            ['ID Panel', s.idPanel],
            ['Nama', s.name],
            ['Owner', `${s.ownerName} (${s.ownerUserId})`],
            ['Oleh', adminLabel],
          ]),
          '_Seluruh file workspace panel telah dibersihkan._',
        ]),
        data: { action, count: 1, deleted: [s.idPanel] },
      };
    }
    return {
      text: section('Status Panel Diperbarui', [
        ...kvLines([
          ['ID Panel', s.idPanel],
          ['Nama', s.name],
          ['Aksi', actionLabel(action)],
          ['Status Baru', s.status],
          ['Diubah oleh', adminLabel],
        ]),
      ]),
      data: { action, count: 1, server: s },
    };
  }

  const title = action === 'delete' ? 'Hapus Panel Massal' : `${actionLabel(action)} Panel Massal`;
  const lines = [
    ...kvLines([
      ['Aksi', actionLabel(action)],
      ['Berhasil', `*${succeeded.length} panel*`],
      ['Oleh', adminLabel],
    ]),
  ];
  if (succeeded.length > 0) {
    lines.push('', '*Panel Diproses:*');
    for (const [i, s] of succeeded.slice(0, 25).entries()) {
      const statusSuffix = action === 'delete' ? 'Dihapus' : s.status;
      lines.push(`${i + 1}. *${s.name}* (\`${s.idPanel}\`) — *${statusSuffix}*`);
    }
    if (succeeded.length > 25) {
      lines.push(`... dan ${succeeded.length - 25} panel lainnya.`);
    }
  }
  if (action === 'delete' && succeeded.length > 0) {
    lines.push('', '_Seluruh file workspace panel yang dihapus telah dibersihkan._');
  }
  if (failed.length > 0) {
    lines.push('', `*Gagal (${failed.length}):*`, ...failed.slice(0, 10).map((f) => `• ${f}`));
  }
  if (missing.length > 0) {
    lines.push('', `_Dilewati: ${missing.join(', ')}_`);
  }
  return {
    text: section(title, lines),
    data: {
      action,
      count: succeeded.length,
      panelIds: succeeded.map((s) => s.idPanel),
      failed,
      skipped: missing,
    },
  };
}

async function handleSessionReply({ text, chatId, senderNumber, senderName, role, settings }) {
  const sess = getActiveSession(chatId, senderNumber);
  if (!sess) return { handled: false };
  // Strict owner guard as defense-in-depth
  if (!role?.isOwner) return { handled: false };

  const clean = String(text || '').trim();
  if (!clean) return { handled: false };
  const adminLabel = resolveAdminLabel(senderName, senderNumber, settings);

  if (isCancelWord(clean)) {
    clearSession(chatId, senderNumber);
    return {
      handled: true,
      text: 'Operasi panel dibatalkan.',
    };
  }

  // Step 1: Pick panel(s)
  if (sess.step === 'pick_panel') {
    const parts = clean.split(/\s+/);
    let targetToken = clean;
    let inlineAction = null;
    let inlineConfirm = false;

    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      if (isConfirmWord(last)) {
        inlineConfirm = true;
        targetToken = parts.slice(0, -1).join(' ');
        const restParts = targetToken.split(/\s+/);
        if (restParts.length >= 2) {
          const maybeAct = parseActionToken(restParts[restParts.length - 1]);
          if (maybeAct) {
            inlineAction = maybeAct;
            targetToken = restParts.slice(0, -1).join(' ');
          }
        }
      } else {
        const maybeAct = parseActionToken(last);
        if (maybeAct) {
          inlineAction = maybeAct;
          targetToken = parts.slice(0, -1).join(' ');
        }
      }
    }

    if (!looksLikePanelTargetInput(targetToken, sess.servers || [])) {
      return { handled: false };
    }

    const { panels, skipped, error } = resolvePanelTargets(targetToken, sess.servers);
    if (error) {
      return { handled: true, text: error };
    }
    if (!panels.length) return { handled: false };

    const effectiveAction = inlineAction || (sess.mode === 'manage' ? null : sess.mode);

    if (!effectiveAction) {
      setSession(chatId, senderNumber, {
        step: 'pick_action',
        panels,
        skipped,
      });
      return {
        handled: true,
        text: buildActionPromptReply(panels),
        buttons: [
          { label: 'Info', value: '1' },
          { label: 'Suspend', value: '2' },
          { label: 'Aktifkan', value: '3' },
          { label: 'Hapus', value: '7' },
          { label: 'Batal', value: 'batal' },
        ],
      };
    }

    if (effectiveAction === 'delete' && !inlineConfirm) {
      setSession(chatId, senderNumber, {
        step: 'confirm_action',
        action: 'delete',
        panels,
        skipped,
      });
      return {
        handled: true,
        text: buildConfirmPromptReply('delete', panels, skipped),
        buttons: [
          { label: 'Ya, Hapus', value: '1' },
          { label: 'Batal', value: '2' },
        ],
      };
    }

    if ((effectiveAction === 'suspend' || effectiveAction === 'unsuspend') && sess.mode !== 'manage' && !inlineConfirm) {
      setSession(chatId, senderNumber, {
        step: 'confirm_action',
        action: effectiveAction,
        panels,
        skipped,
      });
      return {
        handled: true,
        text: buildConfirmPromptReply(effectiveAction, panels, skipped),
        buttons: [
          { label: `Ya, ${actionLabel(effectiveAction)}`, value: '1' },
          { label: 'Batal', value: '2' },
        ],
      };
    }

    clearSession(chatId, senderNumber);
    return {
      handled: true,
      ...executePanelActionBatch(effectiveAction, panels, { adminLabel, settings, skipped }),
    };
  }

  // Step 2: Pick action for selected panel(s)
  if (sess.step === 'pick_action' && Array.isArray(sess.panels) && sess.panels.length > 0) {
    const action = parseActionToken(clean, { allowNumbers: true });
    if (!action) {
      if (/^\d+$/.test(clean)) {
        return {
          handled: true,
          text: 'Pilihan tidak valid. Ketik angka *1-7* (Info/Suspend/Aktifkan/Start/Restart/Stop/Hapus) atau *batal*.',
        };
      }
      return { handled: false };
    }

    if (action === 'delete') {
      setSession(chatId, senderNumber, {
        step: 'confirm_action',
        action: 'delete',
        panels: sess.panels,
        skipped: sess.skipped || [],
      });
      return {
        handled: true,
        text: buildConfirmPromptReply('delete', sess.panels, sess.skipped),
        buttons: [
          { label: 'Ya, Hapus', value: '1' },
          { label: 'Batal', value: '2' },
        ],
      };
    }

    clearSession(chatId, senderNumber);
    return {
      handled: true,
      ...executePanelActionBatch(action, sess.panels, {
        adminLabel,
        settings,
        skipped: sess.skipped || [],
      }),
    };
  }

  // Step 3: Confirmation step
  if (sess.step === 'confirm_action' && sess.action && Array.isArray(sess.panels) && sess.panels.length > 0) {
    const lower = clean.toLowerCase();
    if (lower === '2' || isCancelWord(lower)) {
      clearSession(chatId, senderNumber);
      return {
        handled: true,
        text: `Aksi *${actionLabel(sess.action)}* dibatalkan.`,
      };
    }
    if (lower === '1' || isConfirmWord(lower)) {
      clearSession(chatId, senderNumber);
      return {
        handled: true,
        ...executePanelActionBatch(sess.action, sess.panels, {
          adminLabel,
          settings,
          skipped: sess.skipped || [],
        }),
      };
    }
    if (/^\d+$/.test(clean)) {
      return {
        handled: true,
        text: 'Pilihan tidak valid. Ketik *1* (Ya) atau *2* (Batal).',
      };
    }
    return { handled: false };
  }

  return { handled: false };
}

function formatCreateUsage(prefix) {
  return section('Buat & Kelola Panel Hosting (Owner)', [
    'Buat akun penyewa dan server panel sekaligus dalam satu perintah.',
    '',
    '*Format Cepat (Preset):*',
    `\`${prefix}cp nama | password | paket | [nama_panel] | [neara/custom]\``,
    `_(Alias singkat dari \`${prefix}createpanel\` · Masa aktif otomatis *30 hari / 1 bulan*)_`,
    'Paket: `1gb`, `2gb`, `3gb`, `4gb`, `8gb`, `unli`',
    '',
    '*Format Spesifikasi Manual:*',
    `\`${prefix}cp nama | password | ram_mb | cpu_% | disk_mb | [nama_panel] | [neara/custom]\``,
    '',
    '*Kelola & Hapus Massal (Interaktif):*',
    `• \`${prefix}cpanel\` — pilih 1, banyak (\`1,3,5\`), rentang (\`1-10\`), atau \`all\` lalu pilih aksi`,
    `• \`${prefix}delpanel\` — hapus panel satuan atau massal`,
    `• \`${prefix}suspendpanel\` — suspend panel satuan atau massal`,
    `• \`${prefix}unsuspendpanel\` — aktifkan panel satuan atau massal`,
    `• \`${prefix}panelinfo\` — lihat detail panel satuan atau massal`,
    `• \`${prefix}listpanel\` — daftar bernomor seluruh user & panel`,
  ]);
}

function parseCreatePanelArgs(rawText) {
  const parts = parsePipeArgs(rawText);
  if (parts.length < 2) return null;

  const name = parts[0];
  const password = parts[1];
  const third = String(parts[2] || '2gb').trim();

  const isManualNumeric =
    parts.length >= 5 &&
    /^\d+$/.test(third) &&
    /^\d+$/.test(String(parts[3] || '').trim()) &&
    /^\d+$/.test(String(parts[4] || '').trim());

  if (isManualNumeric) {
    const ramMb = Number(third);
    const cpuPercent = Number(parts[3]);
    const diskMb = Number(parts[4]);
    const panelName = parts[5] || `Panel ${name}`;
    const modeCandidate = String(parts[7] || parts[6] || 'neara').trim().toLowerCase();
    const botMode = modeCandidate === 'custom' || modeCandidate === 'sc' || modeCandidate === 'manual' ? 'custom' : 'neara';
    return {
      name,
      password,
      ramMb,
      cpuPercent,
      diskMb,
      planLabel: ramMb === 0 && diskMb === 0 ? 'Unlimited' : `Custom ${Math.round((ramMb / 1024) * 10) / 10} GB`,
      priceMonthly: 0,
      panelName,
      durationDays: 30,
      botMode,
    };
  }

  const preset = panelManager.parsePlanOrSpecs(third);
  const panelName = parts[3] || `Panel ${name}`;
  const modeCandidate = String(parts[5] || parts[4] || 'neara').trim().toLowerCase();
  const botMode = modeCandidate === 'custom' || modeCandidate === 'sc' || modeCandidate === 'manual' ? 'custom' : 'neara';
  return {
    name,
    password,
    ramMb: preset.ramMb,
    cpuPercent: preset.cpuPercent,
    diskMb: preset.diskMb,
    planLabel: preset.label,
    priceMonthly: preset.priceMonthly || 0,
    panelName,
    durationDays: 30,
    botMode,
  };
}

module.exports = {
  name: 'panel',
  description:
    'Manajemen user & server panel hosting ala Pterodactyl khusus Owner (createpanel, cp, cpanel interaktif, listpanel, panelinfo, suspendpanel, unsuspendpanel, delpanel massal).',
  command: ['createpanel', 'cpanel', 'listpanel', 'panelinfo', 'suspendpanel', 'unsuspendpanel', 'delpanel'],
  alias: [
    'cp',
    'buatpanel',
    'addpanel',
    'newpanel',
    'createuserpanel',
    'adduserpanel',
    'panels',
    'daftarpanel',
    'panelusers',
    'infopanel',
    'cekpanel',
    'hapuspanel',
    'kelolapanel',
    'managepanel',
    'panelmenu',
  ],
  category: 'Administration',
  permission: 'owner',
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  async execute(ctx) {
    const { command, args, text, prefix, senderName, senderNumber, chatId, isGroup, sock, settings, trackSentMessageId } = ctx;
    const adminLabel = resolveAdminLabel(senderName, senderNumber, settings);
    const rawText = String(text || '').trim();

    // 1. Create User + Panel Server (.cp, .createpanel, or .cpanel nama | pw | paket)
    const isCreateCmd =
      ['createpanel', 'cp', 'buatpanel', 'addpanel', 'newpanel', 'createuserpanel', 'adduserpanel'].includes(command) ||
      (command === 'cpanel' && rawText.includes('|'));

    if (isCreateCmd) {
      const parsed = parseCreatePanelArgs(rawText);
      if (!parsed || !parsed.name || !parsed.password) {
        return formatCreateUsage(prefix);
      }

      try {
        const user = panelManager.createPanelUser({
          name: parsed.name,
          password: parsed.password,
          role: 'user',
          createdBy: adminLabel,
          notes: `Dibuat via WhatsApp Bot oleh ${adminLabel}`,
        });

        const server = panelManager.createPanelServer({
          name: parsed.panelName,
          ownerUserId: user.idUser,
          ramMb: parsed.ramMb,
          cpuPercent: parsed.cpuPercent,
          diskMb: parsed.diskMb,
          planLabel: parsed.planLabel,
          botMode: parsed.botMode,
          durationDays: parsed.durationDays,
          priceMonthly: parsed.priceMonthly,
          createdBy: adminLabel,
        });

        const panelUrl = getPanelUrl(settings);
        const receipt = panelManager.formatPanelReceipt({
          user,
          server,
          plainPassword: parsed.password,
          appUrl: panelUrl,
          settings,
        });

        if (isGroup && sock && typeof sock.sendMessage === 'function') {
          const ownerJid = toJid(senderNumber);
          if (ownerJid) {
            const sent = await sock.sendMessage(ownerJid, { text: receipt });
            if (typeof trackSentMessageId === 'function') trackSentMessageId(sent?.key?.id);
          }
          const summaryKv = [
            ['ID User', user.idUser],
            ['ID Panel', server.idPanel],
            ['Paket', server.specs.planLabel],
          ];
          if (panelUrl) summaryKv.push(['Link Panel', panelUrl]);
          return {
            text: section('Panel Berhasil Dibuat', [
              ...kvLines(summaryKv),
              '',
              '_Detail nama, password, dan spesifikasi telah dikirim ke DM kamu agar tetap rahasia._',
            ]),
            data: { user, server, panelUrl, sentToOwnerDm: true },
          };
        }

        return {
          text: receipt,
          data: {
            user,
            server,
            idUser: user.idUser,
            idPanel: server.idPanel,
            ispanel: server.idPanel,
            panelUrl,
          },
        };
      } catch (err) {
        return `Gagal membuat panel: ${err.message}`;
      }
    }

    // 2. List all panels & users (numbered so owner can immediately use .delpanel/.cpanel numbers)
    if (['listpanel', 'panels', 'daftarpanel', 'panelusers'].includes(command)) {
      const users = panelManager.listUsers();
      const servers = listAllServersSnapshot();
      const lines = [
        `*Total User:* ${users.length}  ·  *Total Panel:* ${servers.length}`,
        '',
      ];
      if (servers.length === 0) {
        lines.push('_Belum ada server panel yang dibuat._');
        lines.push(`Gunakan \`${prefix}cp nama | password | 2gb\` untuk membuat panel pertama.`);
      } else {
        servers.slice(0, 30).forEach((s, idx) => {
          const spec = panelManager.formatSpecText(s.specs);
          const exp = s.expiresAt ? new Date(s.expiresAt).toLocaleDateString('id-ID') : '-';
          lines.push(
            `${idx + 1}. *${s.name}* (\`${s.idPanel}\`)`,
            `   Owner: ${s.ownerName} (\`${s.ownerUserId}\`) · Status: *${s.status}*`,
            `   Spec: ${spec.ram} RAM | ${spec.cpu} CPU | ${spec.disk} Disk · Mode: ${s.botMode} · s/d ${exp}`
          );
        });
        if (servers.length > 30) {
          lines.push(`_...dan ${servers.length - 30} panel lainnya._`);
        }
        lines.push(
          '',
          `_Kelola massal: \`${prefix}cpanel\` · Hapus: \`${prefix}delpanel all\` / \`${prefix}delpanel 1-5\`_`
        );
      }
      const panelUrl = getPanelUrl(settings);
      if (panelUrl) {
        lines.push('', `• *Link Panel:* ${panelUrl}`);
      }
      return {
        text: section('Daftar Panel Hosting', lines),
        data: { totalUsers: users.length, totalServers: servers.length, panelUrl, servers },
      };
    }

    // 3. Interactive & Bulk Panel Management (.cpanel, .panelinfo, .suspendpanel, .unsuspendpanel, .delpanel)
    const modeMap = {
      cpanel: 'manage',
      kelolapanel: 'manage',
      managepanel: 'manage',
      panelmenu: 'manage',
      panelinfo: 'info',
      infopanel: 'info',
      cekpanel: 'info',
      suspendpanel: 'suspend',
      unsuspendpanel: 'unsuspend',
      delpanel: 'delete',
      hapuspanel: 'delete',
    };
    const mode = modeMap[command] || 'manage';

    const servers = listAllServersSnapshot();
    if (servers.length === 0) {
      return section('Kelola Panel Hosting', [
        '_Belum ada server panel yang dibuat._',
        `Gunakan \`${prefix}cp nama | password | 2gb\` untuk membuat panel pertama.`,
      ]);
    }

    // No args -> launch numbered interactive panel picker
    if (!rawText || (mode === 'manage' && ['manage', 'list', 'menu'].includes(rawText.toLowerCase()))) {
      setSession(chatId, senderNumber, {
        step: 'pick_panel',
        mode,
        servers,
      });
      return {
        text: buildPanelPickerReply(mode, servers, prefix, settings),
      };
    }

    // Parse optional trailing action/confirm token
    let targetToken = rawText;
    let inlineAction = null;
    let inlineConfirm = false;

    if (args.length >= 2) {
      const last = args[args.length - 1];
      if (isConfirmWord(last)) {
        inlineConfirm = true;
        targetToken = args.slice(0, -1).join(' ');
        if (mode === 'manage') {
          const restParts = targetToken.split(/\s+/);
          if (restParts.length >= 2) {
            const maybeAct = parseActionToken(restParts[restParts.length - 1]);
            if (maybeAct) {
              inlineAction = maybeAct;
              targetToken = restParts.slice(0, -1).join(' ');
            }
          }
        }
      } else if (mode === 'manage') {
        const maybeAct = parseActionToken(last);
        if (maybeAct) {
          inlineAction = maybeAct;
          targetToken = args.slice(0, -1).join(' ');
        }
      }
    }

    const prevSess = getActiveSession(chatId, senderNumber);
    const referenceList =
      prevSess?.step === 'pick_panel' && Array.isArray(prevSess.servers) && prevSess.servers.length > 0
        ? prevSess.servers
        : servers;

    const { panels, skipped, error } = resolvePanelTargets(targetToken, referenceList);
    if (error) {
      return error;
    }
    if (panels.length === 0) {
      return `Panel \`${targetToken}\` tidak ditemukan. Ketik \`${prefix}${command}\` untuk melihat daftar bernomor.`;
    }

    const effectiveAction = inlineAction || (mode === 'manage' ? null : mode);

    if (!effectiveAction) {
      setSession(chatId, senderNumber, {
        step: 'pick_action',
        panels,
        skipped,
      });
      return {
        text: buildActionPromptReply(panels),
        buttons: [
          { label: 'Info', value: '1' },
          { label: 'Suspend', value: '2' },
          { label: 'Aktifkan', value: '3' },
          { label: 'Hapus', value: '7' },
          { label: 'Batal', value: 'batal' },
        ],
      };
    }

    // Safety confirmation for bulk/multi delete unless user explicitly appended confirm keyword ("ya"/"confirm"/"hapus")
    const isExactSinglePanelId =
      panels.length === 1 &&
      skipped.length === 0 &&
      String(targetToken).trim().toLowerCase() === String(panels[0].idPanel).toLowerCase();

    if (effectiveAction === 'delete' && !inlineConfirm && !isExactSinglePanelId) {
      setSession(chatId, senderNumber, {
        step: 'confirm_action',
        action: 'delete',
        panels,
        skipped,
      });
      return {
        text: buildConfirmPromptReply('delete', panels, skipped),
        buttons: [
          { label: 'Ya, Hapus', value: '1' },
          { label: 'Batal', value: '2' },
        ],
      };
    }

    clearSession(chatId, senderNumber);
    return executePanelActionBatch(effectiveAction, panels, { adminLabel, settings, skipped });
  },
};
