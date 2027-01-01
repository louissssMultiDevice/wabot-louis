'use strict';

/**
 * memory.js — Long-Term Memory Vault & Zero-Command Ambient Control Plugin
 * Commands: .ingat, .memori, .lupakan, .konteks, .ambient
 */

const memoryStore = require('../../system/memoryStore');
const { renderSignatureCard } = require('../../lib/signatureRenderer');
const { section } = require('../../lib/formatter');

module.exports = {
  name: 'memory',
  description: 'Memori jangka panjang terisolasi per user/grup & kontrol Zero-Command Ambient Mode.',
  command: ['ingat', 'memori', 'lupakan', 'konteks', 'ambient'],
  alias: ['ingatan', 'memory', 'forget', 'remember'],
  category: 'System',
  permission: 'public',
  commandPermissions: {
    ambient: 'admin',
  },
  async execute(ctx) {
    const { command, text, args, prefix, chatId, senderNumber, senderName, isGroup, group, db, botSettings, role } = ctx;
    const scope = memoryStore.getScopeKey({ chatId, senderNumber, isGroup });

    if (command === 'ambient') {
      const sub = String(args[0] || 'status').toLowerCase();
      if (sub === 'on' || sub === 'off') {
        const enabled = sub === 'on';
        if (isGroup && group) {
          db.updateGroup(chatId, { ambientMode: enabled }, group.name);
          return section(
            'Zero-Command Ambient Mode',
            `Mode Ambient untuk grup ini sekarang *${enabled ? 'AKTIF' : 'NONAKTIF'}*.\n\nSaat aktif, Neara otomatis menangkap frasa *"ingat ya..."*, meringkas Voice Note, dan memindai gambar/screenshot yang punya konteks tanpa perlu prefix *${prefix}*.`
          );
        }
        if (!role.isOwner) {
          return 'Untuk mengubah status Ambient global, gunakan akun Owner atau atur di dalam grup.';
        }
        db.updateSettings({ ambientMode: enabled });
        return section(
          'Zero-Command Ambient Mode',
          `Mode Ambient global sekarang *${enabled ? 'AKTIF' : 'NONAKTIF'}*.`
        );
      }

      const active =
        isGroup && group && typeof group.ambientMode === 'boolean'
          ? group.ambientMode
          : botSettings?.ambientMode !== false;
      return section(
        'Status Ambient Mode',
        [
          `• Status ${isGroup ? 'grup ini' : 'global'}: *${active ? 'AKTIF' : 'NONAKTIF'}*`,
          `• Auto-Ringkas VN: *${botSettings?.autoVnSummary !== false ? 'AKTIF' : 'NONAKTIF'}*`,
          `• Suara Default: *${botSettings?.voicePersona || 'Kore'}*`,
          '',
          `Gunakan *${prefix}ambient on* atau *${prefix}ambient off* untuk mengubah.`,
        ].join('\n')
      );
    }

    if (command === 'ingat') {
      if (!text) {
        return `Gunakan: *${prefix}ingat <fakta atau catatan>*\nContoh: *${prefix}ingat besok kumpul kelompok jam 19.00 di kafe selatan*`;
      }
      const { entry, duplicated } = memoryStore.addMemory({
        scope,
        content: text,
        authorNumber: senderNumber,
        authorName: senderName,
        source: 'command',
      });
      const card = await renderSignatureCard({
        variant: 'memory_card',
        title: duplicated ? 'Memori Sudah Ada' : 'Memori Tersimpan',
        subtitle: `${isGroup ? 'Memori Grup' : 'Memori Pribadi'} · ${entry.id}`,
        body: entry.content,
        serial: entry.id.replace('MEM-', 'NRA-M'),
        metaLeft: 'MEMORY VAULT',
      });
      return {
        text: section(
          'Memory Vault',
          duplicated
            ? `Catatan ini sudah tercatat sebagai *${entry.id}*.\n_${entry.content}_`
            : `Siap, sudah disimpan ke memori ${isGroup ? 'grup' : 'pribadi'}!\n\n• *ID*: \`${entry.id}\`\n• *Isi*: ${entry.content}\n\n_Otomatis terbaca saat kamu pakai *${prefix}ai* atau *${prefix}ngobrolvn*._`
        ),
        media: {
          type: 'image',
          buffer: card.buffer,
          mimeType: card.mimeType,
          fileName: card.fileName,
          caption: `Memory Vault · ${entry.id}`,
        },
        keepTextWithMedia: true,
      };
    }

    if (command === 'memori' || command === 'konteks') {
      const list = memoryStore.listMemories({ scope });
      if (list.length === 0) {
        return section(
          'Memory Vault',
          `Belum ada memori tersimpan untuk ${isGroup ? 'grup ini' : 'akun kamu'}.\nCoba ketik *${prefix}ingat <catatan>* atau kirim pesan alami seperti *"ingat ya besok deadline laporan"*.`
        );
      }
      const lines = list.slice(0, 15).map((m) => `• \`${m.id}\` — ${m.content} _(${m.authorName})_`);
      return section(
        `Memori ${isGroup ? 'Grup' : 'Pribadi'} (${list.length})`,
        `${lines.join('\n')}\n\n_Hapus satu: *${prefix}lupakan <ID>* · Hapus semua: *${prefix}lupakan all*_`
      );
    }

    if (command === 'lupakan') {
      if (!text) {
        return `Gunakan: *${prefix}lupakan <ID>* atau *${prefix}lupakan all*\nCek daftar ID lewat *${prefix}memori*.`;
      }
      const result = memoryStore.deleteMemory(text, scope);
      if (result.removedCount === 0) {
        return `Memori \`${text}\` tidak ditemukan di ${isGroup ? 'grup ini' : 'memori pribadi kamu'}.`;
      }
      return section(
        'Memory Vault',
        text.toLowerCase() === 'all'
          ? `Sebanyak *${result.removedCount}* memori berhasil dibersihkan dari scope ${isGroup ? 'grup' : 'pribadi'}.`
          : `Memori \`${result.entry.id}\` berhasil dilupakan.\n_${result.entry.content}_`
      );
    }

    return null;
  },
};
