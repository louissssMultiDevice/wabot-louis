'use strict';

const os = require('os');
const {
  DIVIDER,
  THIN_DIVIDER,
  toSmallCaps,
  formatCurrentWib,
  formatDuration,
  kvLines,
  codeBlock,
  section,
  formatRupiah,
} = require('../../lib/formatter');
const { normalizePhone, parsePipeArgs, toJid } = require('../../lib/helpers');

const CATEGORY_ORDER = [
  'Business & Marketplace',
  'Utilities',
  'Downloader',
  'Administration',
  'Productivity',
  'Entertainment',
  'Dashboard',
  'System',
];

const MENU_SHORTCUTS = [
  { num: 1, label: 'Utilities', target: 'utilities' },
  { num: 2, label: 'Downloader', target: 'downloader' },
  { num: 3, label: 'Bisnis & Toko', target: 'business' },
  { num: 4, label: 'Admin Grup', target: 'administration' },
  { num: 5, label: 'Dashboard', target: 'dashboard' },
  { num: 6, label: 'Sticker', target: 'sticker' },
  { num: 7, label: 'Semua Menu', target: 'all' },
];

const menuSessions = new Map();
const MENU_SESSION_TTL_MS = 10 * 60_000;

function menuKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function hasActiveMenuSession(chatId, senderNumber) {
  const entry = menuSessions.get(menuKey(chatId, senderNumber));
  if (!entry) return false;
  if (Date.now() > entry.expiresAt) {
    menuSessions.delete(menuKey(chatId, senderNumber));
    return false;
  }
  return true;
}

function getMenuSessionUpdatedAt(chatId, senderNumber) {
  return menuSessions.get(menuKey(chatId, senderNumber))?.updatedAt || 0;
}

function touchMenuSession(chatId, senderNumber) {
  const now = Date.now();
  menuSessions.set(menuKey(chatId, senderNumber), { updatedAt: now, expiresAt: now + MENU_SESSION_TTL_MS });
  if (menuSessions.size > 200) {
    const oldest = menuSessions.keys().next().value;
    if (oldest) menuSessions.delete(oldest);
  }
}

module.exports = {
  name: 'system',
  description:
    'Menu utama, statistik sistem, konfigurasi bot, dan manajemen penuh plugin (list/get/install/delete/enable/disable/reload).',
  command: [
    'menu',
    'help',
    'stats',
    'ping',
    'listplugin',
    'getplugin',
    'installplugin',
    'deleteplugin',
    'enableplugin',
    'disableplugin',
    'reloadplugin',
    'setprefix',
    'botmode',
    'self',
    'public',
    'autoreply',
    'autoread',
    'handleself',
    'reset',
    'resetleaderboard',
    'resetlb',
    'resetlv',
    'resetlevel',
    'resetxp',
    'resetcoin',
    'resetsaldo',
    'restart',
    'stopbot',
  ],
  alias: ['allmenu', 'info', 'status', 'reboot', 'restartbot', 'stop', 'shutdown', 'matikanbot', 'resetwin', 'resetstreak'],
  category: 'System',
  permission: 'owner',
  commandPermissions: {
    menu: 'public',
    help: 'public',
    allmenu: 'public',
    ping: 'public',
    info: 'public',
  },
  hasActiveMenuSession,
  getMenuSessionUpdatedAt,
  async handleMenuSessionReply(ctx) {
    const { text, chatId, senderNumber } = ctx;
    if (!hasActiveMenuSession(chatId, senderNumber)) return { handled: false };
    const raw = String(text || '').trim().toLowerCase();
    if (['batal', 'cancel', '0', 'tutup'].includes(raw)) {
      menuSessions.delete(menuKey(chatId, senderNumber));
      return { handled: true, text: 'Pintasan menu ditutup.' };
    }
    const m = raw.match(/^([1-7])$/);
    if (!m) return { handled: false };
    const chosen = MENU_SHORTCUTS[Number(m[1]) - 1];
    if (!chosen) return { handled: false };
    const res = await this.execute({
      ...ctx,
      command: 'menu',
      args: [chosen.target],
      text: chosen.target,
    });
    if (!res) return { handled: false };
    return typeof res === 'string' ? { handled: true, text: res } : { handled: true, ...res };
  },
  async execute(ctx) {
    const {
      command,
      args,
      text,
      prefix,
      db,
      pluginManager,
      settings,
      botSettings,
      role,
      chatId,
      isGroup,
      senderNumber,
      sock,
      rawMessage,
    } = ctx;

    if (command === 'menu' || command === 'help' || command === 'allmenu' || command === 'info') {
      const plugins = pluginManager.list().filter((p) => p.enabled);
      const grouped = new Map();
      for (const p of plugins) {
        if (!grouped.has(p.category)) grouped.set(p.category, []);
        grouped.get(p.category).push(p);
      }

      const orderedCategories = Array.from(grouped.keys()).sort((a, b) => {
        const ia = CATEGORY_ORDER.indexOf(a);
        const ib = CATEGORY_ORDER.indexOf(b);
        if (ia === -1 && ib === -1) return a.localeCompare(b);
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });

      const filterQuery = String(text || '').trim().toLowerCase();
      const filteredPlugin =
        filterQuery && !['all', 'semua'].includes(filterQuery)
          ? plugins.find((p) => p.name.toLowerCase() === filterQuery)
          : null;
      const filteredCategory =
        filterQuery && !['all', 'semua'].includes(filterQuery) && !filteredPlugin
          ? orderedCategories.find((c) => c.toLowerCase().includes(filterQuery))
          : null;

      const buildVerticalPluginLines = (item) => {
        const title = item.name.charAt(0).toUpperCase() + item.name.slice(1);
        const cmdLines = item.command.map((c) => `${prefix}${c}`);
        return [`◈ *${title}*`, ...cmdLines];
      };

      const menuLines = [
        `╭─ *${toSmallCaps('System Overview')}*`,
        ...kvLines([
          ['Tanggal', formatCurrentWib(settings.timezone)],
          ['Owner', `${settings.owner.name} (${settings.owner.number})`],
          ['Akses', role.label],
          ['Prefix · Mode', `\`${prefix}\` · ${botSettings.mode || 'public'}`],
          [
            'Auto Read / Reply',
            `${botSettings.autoRead !== false ? 'On' : 'Off'} / ${
              botSettings.autoReplyFaq !== false ? 'On' : 'Off'
            }`,
          ],
          ['Plugin Aktif', `${plugins.length} modul`],
        ]),
        '╰────────────────────',
      ];

      if (filteredPlugin) {
        menuLines.push('', THIN_DIVIDER, ...buildVerticalPluginLines(filteredPlugin));
      } else if (filteredCategory) {
        menuLines.push('', `╔══ ✦ *${toSmallCaps(filteredCategory)}*`, DIVIDER);
        for (const item of grouped.get(filteredCategory)) {
          menuLines.push(...buildVerticalPluginLines(item), '');
        }
        if (menuLines[menuLines.length - 1] === '') menuLines.pop();
      } else {
        for (const category of orderedCategories) {
          const items = grouped.get(category);
          menuLines.push('', `╔══ ✦ *${toSmallCaps(category)}*`, THIN_DIVIDER);
          items.forEach((item, idx) => {
            menuLines.push(...buildVerticalPluginLines(item));
            if (idx < items.length - 1) menuLines.push('');
          });
        }
      }

      // Single clean quick-pick tip line at the very bottom
      menuLines.push(
        '',
        THIN_DIVIDER,
        `_Tip: Balas *1* Utilities · *2* Downloader · *3* Bisnis · *4* Admin · *5* Dashboard · *6* Sticker · *7* Semua, atau \`${prefix}menu <nama>\`._`
      );

      touchMenuSession(chatId, senderNumber);

      const categoryButtons = MENU_SHORTCUTS.map((s) => ({
        label: s.label,
        command: `${prefix}menu ${s.target}`,
      }));

      return {
        text: section(`${settings.botName} — ${settings.tagline}`, menuLines),
        buttons: categoryButtons,
      };
    }

    if (command === 'ping') {
      const memMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
      return section(
        'Status Respons',
        kvLines([
          ['Uptime', formatDuration(process.uptime() * 1000)],
          ['Memori RSS', `${memMb} MB`],
          ['Runtime', `Node.js ${process.version}`],
          ['Mode', botSettings.mode || 'public'],
        ])
      );
    }

    if (command === 'stats' || command === 'status') {
      const users = db.read('users');
      const groups = db.read('groups');
      const products = db.read('products');
      const orders = db.read('orders');
      const txs = db.read('transactions');
      const plugins = pluginManager.list();
      const enabledCount = plugins.filter((p) => p.enabled).length;
      const memMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);

      return section('Statistik Sistem', [
        '*Identitas*',
        ...kvLines([
          ['Bot', `${settings.botName} · ${settings.tagline}`],
          ['Tanggal', formatCurrentWib(settings.timezone)],
          ['Owner Utama', `${settings.owner.name} (${settings.owner.number})`],
        ]),
        '',
        '*Data Tersimpan*',
        ...kvLines([
          ['Pengguna', `${users.length} akun`],
          ['Grup', `${groups.length} grup`],
          ['Produk', `${products.length} item`],
          ['Pesanan', `${orders.length} pesanan`],
          ['Transaksi', `${txs.length} catatan`],
        ]),
        '',
        '*Mesin & Sumber Daya*',
        ...kvLines([
          ['Plugin Aktif', `${enabledCount} dari ${plugins.length}`],
          ['Perintah Dijalankan', `${botSettings.stats?.totalCommands || 0} kali`],
          ['Platform', `${os.platform()} (${os.arch()})`],
          ['Memori Proses', `${memMb} MB`],
          ['Uptime', formatDuration(process.uptime() * 1000)],
        ]),
      ]);
    }

    // ---- Plugin Management Commands (Owner Only) ----
    if (command === 'listplugin') {
      const plugins = pluginManager.list();
      const grouped = new Map();
      for (const p of plugins) {
        if (!grouped.has(p.category)) grouped.set(p.category, []);
        grouped.get(p.category).push(p);
      }

      const lines = [];
      for (const [category, items] of grouped.entries()) {
        lines.push(`*${category}*`);
        for (const p of items) {
          const stateText = p.enabled ? 'Aktif' : 'Nonaktif';
          const cmds = p.command.slice(0, 4).map((c) => `\`${prefix}${c}\``).join('  ');
          lines.push(`  ◦ *${p.name}*  ·  ${stateText}  ·  ${p.permission}`);
          lines.push(`    ${cmds}`);
        }
        lines.push('');
      }
      return section(`Daftar Plugin (${plugins.length})`, lines);
    }

    if (command === 'getplugin') {
      const name = args[0];
      if (!name) return `Gunakan: \`${prefix}getplugin <nama_plugin>\``;
      const data = pluginManager.getSource(name);
      const fileName = `${data.name}.js`;
      const fileBuffer = Buffer.from(data.source, 'utf8');
      const preview =
        data.source.length > 1400
          ? data.source.slice(0, 1400) + '\n// ... (file lengkap terlampir)'
          : data.source;

      return {
        text: section(`Plugin · ${data.name}`, [
          ...kvLines([
            ['File', `\`${fileName}\``],
            ['Kategori', data.category],
            ['Izin', data.permission],
            ['Status', data.enabled ? 'Aktif' : 'Nonaktif'],
            ['Ukuran', `${(fileBuffer.length / 1024).toFixed(1)} KB`],
          ]),
          '',
          codeBlock(preview, 'js'),
        ]),
        media: {
          type: 'document',
          buffer: fileBuffer,
          mimeType: 'application/javascript',
          fileName,
          caption: `Source plugin ${data.name} (${data.category})`,
        },
        silentTextOnLive: true,
      };
    }

    if (command === 'installplugin') {
      const [category, filename, ...rest] = parsePipeArgs(text);
      const code = rest.join('|').trim();
      if (!category || !filename || !code) {
        return `Gunakan: \`${prefix}installplugin <kategori>|<namafile.js>|<kode_plugin_commonjs>\``;
      }
      const installed = pluginManager.install(category, filename, code);
      return section(
        'Plugin Berhasil Dipasang',
        kvLines([
          ['Nama', `*${installed.name}*`],
          ['Kategori', installed.category],
          ['Command', installed.command.map((c) => `\`${prefix}${c}\``).join('  ')],
          ['Izin', installed.permission],
        ])
      );
    }

    if (command === 'deleteplugin') {
      const name = args[0];
      if (!name) return `Gunakan: \`${prefix}deleteplugin <nama_plugin>\``;
      const removed = pluginManager.remove(name);
      return section('Plugin Dihapus', [
        `Plugin *${removed.name}* telah dihapus dari sistem.`,
      ]);
    }

    if (command === 'enableplugin') {
      const name = args[0];
      if (!name) return `Gunakan: \`${prefix}enableplugin <nama_plugin>\``;
      const updated = pluginManager.setEnabled(name, true);
      return `Plugin *${updated.name}* berhasil *diaktifkan*.`;
    }

    if (command === 'disableplugin') {
      const name = args[0];
      if (!name) return `Gunakan: \`${prefix}disableplugin <nama_plugin>\``;
      const updated = pluginManager.setEnabled(name, false);
      return `Plugin *${updated.name}* berhasil *dinonaktifkan*.`;
    }

    if (command === 'reloadplugin') {
      const target = args[0] || 'all';
      const result = pluginManager.reload(target);
      if (Array.isArray(result)) {
        return `Seluruh plugin (*${result.length}*) berhasil dimuat ulang.`;
      }
      return `Plugin *${result.name}* berhasil dimuat ulang.`;
    }

    if (command === 'setprefix') {
      const next = String(args[0] || '').trim();
      if (!next || next.length > 2) {
        return `Gunakan: \`${prefix}setprefix <prefix_1_2_karakter>\` (mis. \`.\`, \`!\`, \`/\`)`;
      }
      db.updateSettings({ prefix: next });
      return `Prefix bot diubah menjadi \`${next}\`.`;
    }

    if (command === 'self') {
      db.updateSettings({ mode: 'self' });
      return `Mode bot diubah menjadi *self*.\nPesan non-owner (termasuk FAQ & anti-spam) kini diabaikan secara senyap.`;
    }

    if (command === 'public') {
      db.updateSettings({ mode: 'public' });
      return `Mode bot diubah menjadi *public*.\nSemua pengguna kini dapat menggunakan perintah bot.`;
    }

    if (command === 'botmode') {
      const nextMode = String(args[0] || '').toLowerCase();
      if (!['public', 'self'].includes(nextMode)) {
        return `Gunakan: \`${prefix}botmode public\`, \`${prefix}botmode self\`, atau langsung \`${prefix}self\` / \`${prefix}public\``;
      }
      db.updateSettings({ mode: nextMode });
      return nextMode === 'self'
        ? `Mode bot diubah menjadi *self*.\nPesan non-owner (termasuk FAQ & anti-spam) kini diabaikan secara senyap.`
        : `Mode bot berhasil diubah menjadi *public*.`;
    }

    if (command === 'autoreply') {
      const next = String(args[0] || '').toLowerCase();
      if (!['on', 'off'].includes(next)) {
        return `Gunakan: \`${prefix}autoreply on\` atau \`${prefix}autoreply off\``;
      }
      db.updateSettings({ autoReplyFaq: next === 'on' });
      return `Auto-reply FAQ pelanggan diubah menjadi *${next === 'on' ? 'Aktif' : 'Nonaktif'}*.`;
    }

    if (command === 'autoread') {
      const next = String(args[0] || '').toLowerCase();
      if (!['on', 'off'].includes(next)) {
        return `Gunakan: \`${prefix}autoread on\` atau \`${prefix}autoread off\``;
      }
      db.updateSettings({ autoRead: next === 'on' });
      return `Auto-read pesan masuk diubah menjadi *${next === 'on' ? 'Aktif' : 'Nonaktif'}*.`;
    }

    if (command === 'handleself') {
      const next = String(args[0] || '').toLowerCase();
      if (!['on', 'off'].includes(next)) {
        return `Gunakan: \`${prefix}handleself on\` atau \`${prefix}handleself off\``;
      }
      db.updateSettings({ handleSelfMessages: next === 'on' });
      return `Mode respon perintah dari akun bot sendiri (\`fromMe\`) diubah menjadi *${
        next === 'on' ? 'Aktif' : 'Nonaktif'
      }*.`;
    }

    // ---- Bot Lifecycle Commands (Owner Only): .restart & .stopbot (.stop) ----
    if (['restart', 'reboot', 'restartbot'].includes(command)) {
      const otak = require('../../otak');
      const snap = typeof otak.getConnectionSnapshot === 'function' ? otak.getConnectionSnapshot() : null;
      if (sock && typeof otak.restartWhatsAppBot === 'function') {
        setTimeout(() => {
          otak.restartWhatsAppBot({ notifyChatId: chatId }).catch(() => {});
        }, 1200);
        return section('Restart Bot', [
          '🔄 *Neara Bot* sedang dimulai ulang...',
          'Database & seluruh plugin akan dimuat ulang dan koneksi WhatsApp akan tersambung kembali dalam beberapa detik.',
        ]);
      }

      db.reload();
      const reloaded = pluginManager.loadAll();
      if (snap && ['open', 'connecting', 'qr', 'pairing'].includes(snap.status) && typeof otak.restartWhatsAppBot === 'function') {
        setTimeout(() => {
          otak.restartWhatsAppBot().catch(() => {});
        }, 300);
        return section('Restart Bot', [
          `🔄 Database & *${reloaded.length} plugin* dimuat ulang.`,
          'Koneksi WhatsApp aktif juga sedang disambungkan kembali.',
        ]);
      }
      return section('Reload & Restart Core', [
        `✅ Database & *${reloaded.length} plugin* berhasil dimuat ulang.`,
        '_Catatan: Koneksi WhatsApp sedang idle/off; gunakan Panel Neara jika ingin menyalakan koneksi WA._',
      ]);
    }

    if (['stopbot', 'stop', 'shutdown', 'matikanbot'].includes(command)) {
      const otak = require('../../otak');
      if (sock && typeof otak.stopWhatsAppBot === 'function') {
        setTimeout(() => {
          otak.stopWhatsAppBot().catch(() => {});
        }, 1200);
        return section('Stop Bot', [
          '🛑 *Neara Bot* sedang dihentikan oleh Owner...',
          'Koneksi WhatsApp akan diputus dengan aman (file sesi tetap tersimpan).',
          '_Untuk menyalakan kembali, klik *Start Bot* di Panel Neara._',
        ]);
      }
      if (typeof otak.stopWhatsAppBot === 'function') {
        await otak.stopWhatsAppBot();
      }
      return section('Stop Bot', [
        '🛑 Layanan bot WhatsApp telah dihentikan (status: *closed*).',
        '_File sesi tetap tersimpan. Gunakan Panel Neara untuk menyalakan kembali._',
      ]);
    }

    // ---- Owner Reset Suite (.reset, .resetlb, .resetlv, .resetcoin, etc.) ----
    const shortcutMap = {
      resetleaderboard: 'leaderboard',
      resetlb: 'leaderboard',
      resetlv: 'lv',
      resetlevel: 'lv',
      resetxp: 'xp',
      resetcoin: 'coin',
      resetsaldo: 'coin',
      resetwin: 'win',
      resetstreak: 'streak',
    };
    const isResetCommand = command === 'reset' || Boolean(shortcutMap[command]);
    if (isResetCommand) {
      const rawArgs = shortcutMap[command] ? [shortcutMap[command], ...args] : [...args];
      const sub = String(rawArgs[0] || '').toLowerCase().trim();

      if (!sub || sub === 'help') {
        return {
          text: section('Menu Reset Owner', [
            'Gunakan perintah berikut untuk mereset data bot (khusus Owner):',
            '',
            '*Peringkat & Progres Pengguna:*',
            `• \`${prefix}reset leaderboard\` — Reset XP, Level, Coin, Kemenangan & Streak semua user`,
            `• \`${prefix}reset lv\` — Reset Level (1) & XP (0)`,
            `• \`${prefix}reset coin [jumlah]\` — Reset Coin/Saldo game ke 0 (atau nominal tertentu)`,
            `• \`${prefix}reset win\` — Reset jumlah menang game (0)`,
            `• \`${prefix}reset streak\` — Reset Daily Streak (0)`,
            `• \`${prefix}reset quest\` — Reset progres Misi Harian`,
            `• \`${prefix}reset cooldown\` — Reset cooldown .daily & .work`,
            `• \`${prefix}reset rpg\` — Reset seluruh data game/RPG user`,
            '',
            '*Target User Spesifik (opsional):*',
            `Tambahkan nomor atau @mention, misal: \`${prefix}reset lv @628xxx\` atau \`${prefix}reset coin 628xxx 500\``,
            '',
            '*Statistik & Fitur Grup:*',
            `• \`${prefix}reset stats\` — Reset total perintah sistem & user`,
            `• \`${prefix}reset wrapped [all]\` — Reset data Neara Wrapped`,
            `• \`${prefix}reset groupstats [all]\` — Reset statistik aktivitas grup`,
            `• \`${prefix}reset awards [all]\` — Reset data Group Awards`,
            `• \`${prefix}reset turnamen [all]\` — Reset riwayat turnamen game`,
            `• \`${prefix}reset afk\` — Hapus seluruh status AFK`,
            `• \`${prefix}reset confess\` — Hapus riwayat confess`,
            `• \`${prefix}reset all confirm\` — Reset semua progres, statistik & aktivitas sekaligus`,
          ]),
          buttons: [
            { label: 'Reset Leaderboard', command: `${prefix}reset leaderboard` },
            { label: 'Reset Level', command: `${prefix}reset lv` },
            { label: 'Reset Coin', command: `${prefix}reset coin` },
            { label: 'Reset Streak', command: `${prefix}reset streak` },
            { label: 'Reset Quest', command: `${prefix}reset quest` },
            { label: 'Reset Stats', command: `${prefix}reset stats` },
          ],
        };
      }

      const tailArgs = rawArgs.slice(1);
      const isConfirmed = tailArgs.some((a) => ['confirm', 'ya', 'yes', 'yakin'].includes(String(a || '').toLowerCase()));
      const isAllFlag = tailArgs.some((a) => String(a || '').toLowerCase() === 'all');

      // Extract explicit target phone number if specified (@mention, digits >= 8, or 'me')
      const mentionedJids = rawMessage?.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
      let targetNumber = null;
      if (Array.isArray(mentionedJids) && mentionedJids.length > 0 && !isAllFlag) {
        const mNum = normalizePhone(mentionedJids[0]);
        if (mNum && mNum.length >= 8) targetNumber = mNum;
      }
      if (!targetNumber && !isAllFlag) {
        for (const tok of tailArgs) {
          const lowTok = String(tok || '').toLowerCase();
          if (lowTok === 'me' || lowTok === 'saya') {
            targetNumber = senderNumber;
            break;
          }
          const cleaned = String(tok || '').replace(/^@/, '');
          if (/^\+?[0-9]{8,16}$/.test(cleaned)) {
            targetNumber = normalizePhone(cleaned);
            break;
          }
        }
      }

      const applyUsersReset = (mutatorFn) => {
        const users = db.read('users');
        if (targetNumber) {
          const idx = users.findIndex((u) => normalizePhone(u.number) === targetNumber);
          if (idx === -1) {
            return { found: false, count: 0, targetUser: null };
          }
          mutatorFn(users[idx]);
          db.write('users', users);
          return { found: true, count: 1, targetUser: users[idx] };
        }
        for (const u of users) {
          mutatorFn(u);
        }
        db.write('users', users);
        return { found: true, count: users.length, targetUser: null };
      };

      const targetSuffix = (res) =>
        targetNumber && res.targetUser
          ? `pengguna *@${res.targetUser.number}* (${res.targetUser.name})`
          : `*${res.count}* pengguna`;
      const mentionObj = (res) =>
        targetNumber && res.targetUser ? { mentions: [toJid(res.targetUser.number)] } : {};

      if (['leaderboard', 'lb', 'peringkat'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.xp = 0;
          u.level = 1;
          u.balance = 0;
          u.gameWins = 0;
          u.streakDays = 0;
          u.lastStreakDate = '';
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Leaderboard Berhasil', [
            `Leaderboard (XP, Level, Coin, Menang Game, & Streak) untuk ${targetSuffix(res)} telah direset ke *0 / Lv.1*.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['lv', 'level', 'xp'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.xp = 0;
          u.level = 1;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Level & XP Berhasil', [
            `Level & XP untuk ${targetSuffix(res)} telah direset ke *Level 1 (0 XP)*.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['coin', 'koin', 'saldo', 'bal', 'balance', 'uang'].includes(sub)) {
        // Check if owner passed an explicit non-phone amount (e.g. .reset coin 1000 or .reset coin @user 500)
        let targetBalance = 0;
        for (const tok of tailArgs) {
          const clean = String(tok || '').trim();
          if (/^\d{1,7}$/.test(clean)) {
            targetBalance = Math.max(0, Math.floor(Number(clean)));
            break;
          }
        }
        const res = applyUsersReset((u) => {
          u.balance = targetBalance;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Coin / Saldo Berhasil', [
            `Saldo game untuk ${targetSuffix(res)} telah direset menjadi *${formatRupiah(targetBalance)}*.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['win', 'wins', 'game', 'menang'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.gameWins = 0;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Kemenangan Game Berhasil', [
            `Jumlah menang game untuk ${targetSuffix(res)} telah direset menjadi *0*.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (sub === 'streak') {
        const res = applyUsersReset((u) => {
          u.streakDays = 0;
          u.lastStreakDate = '';
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Daily Streak Berhasil', [
            `Daily Streak untuk ${targetSuffix(res)} telah direset menjadi *0 hari*.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['quest', 'misi'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.questState = null;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Misi Harian Berhasil', [
            `Progres Misi Harian (.quest) untuk ${targetSuffix(res)} telah direset.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['cooldown', 'cd', 'daily', 'work'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.lastDaily = null;
          u.lastWork = null;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Cooldown Berhasil', [
            `Cooldown .daily & .work untuk ${targetSuffix(res)} telah direset.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['cmd', 'command', 'stats'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.commandCount = 0;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        if (!targetNumber) {
          db.updateSettings({
            stats: { totalCommands: 0, startedAt: new Date().toISOString() },
          });
        }
        return {
          text: section('Reset Statistik Perintah Berhasil', [
            `Hitungan perintah untuk ${targetSuffix(res)}${
              !targetNumber ? ' serta statistik total sistem' : ''
            } telah direset ke *0*.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['rpg', 'progres', 'progress'].includes(sub)) {
        const res = applyUsersReset((u) => {
          u.xp = 0;
          u.level = 1;
          u.balance = 0;
          u.gameWins = 0;
          u.streakDays = 0;
          u.lastStreakDate = '';
          u.questState = null;
          u.commandCount = 0;
          u.lastDaily = null;
          u.lastWork = null;
        });
        if (!res.found) return `Pengguna dengan nomor *${targetNumber}* belum terdaftar di database.`;
        return {
          text: section('Reset Progres RPG & Game Berhasil', [
            `Seluruh progres (Level, XP, Coin, Menang, Streak, Quest, Cooldown, & Total Perintah) untuk ${targetSuffix(res)} telah direset.`,
          ]),
          ...mentionObj(res),
        };
      }

      if (['groupstats', 'statgrup', 'statistikgrup'].includes(sub)) {
        const current = db.read('group_stats');
        if (isGroup && !isAllFlag) {
          const filtered = current.filter((g) => g.groupId !== chatId);
          db.write('group_stats', filtered);
          return section('Reset Statistik Grup Berhasil', [
            'Statistik aktivitas grup ini telah direset ke *0*.',
          ]);
        }
        db.write('group_stats', []);
        return section('Reset Statistik Grup Berhasil', [
          `Seluruh statistik grup (*${current.length}* grup) telah direset.`,
        ]);
      }

      if (sub === 'wrapped') {
        const wrappedMod = require('../entertainment/wrapped');
        const scopeGroup = isGroup && !isAllFlag ? chatId : null;
        const removed = typeof wrappedMod.resetWrappedStats === 'function' ? wrappedMod.resetWrappedStats(scopeGroup) : 0;
        return section('Reset Neara Wrapped Berhasil', [
          scopeGroup
            ? `Data Neara Wrapped untuk grup ini (*${removed}* periode) telah dibersihkan.`
            : `Seluruh data Neara Wrapped (*${removed}* catatan) telah dibersihkan.`,
        ]);
      }

      if (['awards', 'award'].includes(sub)) {
        const current = db.read('awards');
        if (isGroup && !isAllFlag) {
          db.write('awards', current.filter((a) => a.groupId !== chatId));
          return 'Data Group Awards untuk grup ini telah direset.';
        }
        db.write('awards', []);
        return `Seluruh data Group Awards (*${current.length}* entri) telah direset.`;
      }

      if (['turnamen', 'tournament'].includes(sub)) {
        const current = db.read('tournaments');
        if (isGroup && !isAllFlag) {
          db.write('tournaments', current.filter((t) => t.groupId !== chatId));
          return 'Riwayat turnamen untuk grup ini telah direset.';
        }
        db.write('tournaments', []);
        return `Seluruh riwayat turnamen (*${current.length}* entri) telah direset.`;
      }

      if (sub === 'afk') {
        const count = db.read('afk').length;
        db.write('afk', []);
        return `Seluruh status AFK (*${count}* pengguna) telah dihapus.`;
      }

      if (sub === 'confess') {
        const count = db.read('confess').length;
        db.write('confess', []);
        return `Seluruh riwayat confess (*${count}* entri) telah dihapus.`;
      }

      if (['all', 'semua'].includes(sub)) {
        if (!isConfirmed) {
          return section('Konfirmasi Reset Menyeluruh', [
            'Perintah ini akan mereset seluruh progres pengguna (Level, XP, Coin, Menang, Streak, Quest, Statistik Perintah), statistik grup, Wrapped, Awards, Turnamen, dan AFK.',
            '_Data pemilik (Owner), grup, produk toko, pesanan, dan pengaturan bot tetap dipertahankan._',
            '',
            `Ketik \`${prefix}reset all confirm\` untuk melanjutkan.`,
          ]);
        }
        const res = applyUsersReset((u) => {
          u.xp = 0;
          u.level = 1;
          u.balance = 0;
          u.gameWins = 0;
          u.streakDays = 0;
          u.lastStreakDate = '';
          u.questState = null;
          u.commandCount = 0;
          u.lastDaily = null;
          u.lastWork = null;
        });
        db.write('group_stats', []);
        db.write('awards', []);
        db.write('tournaments', []);
        db.write('afk', []);
        db.updateSettings({
          stats: { totalCommands: 0, startedAt: new Date().toISOString() },
        });
        const wrappedMod = require('../entertainment/wrapped');
        if (typeof wrappedMod.resetWrappedStats === 'function') {
          wrappedMod.resetWrappedStats(null);
        }
        return section('Reset Menyeluruh Selesai', [
          `✅ Progres *${res.count}* pengguna, leaderboard, statistik perintah, statistik grup, Wrapped, Awards, Turnamen, dan AFK telah direset.`,
          '_Konfigurasi Owner, Grup, dan Pengaturan bot tetap aman._',
        ]);
      }

      return `Kategori reset \`${sub}\` tidak dikenali.\nKetik \`${prefix}reset\` untuk melihat daftar lengkap perintah reset.`;
    }

    return null;
  },
};
