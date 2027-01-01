import React, { useMemo, useState } from 'react';
import { ShieldCheck, Trash2, Plus, Users, Check, Ban } from 'lucide-react';
import type { BotState } from '../types';
import { formatRupiah } from './Formatters';
import { ToggleSwitch } from './ToggleSwitch';

export interface GroupAccessPayload {
  mode: 'all' | 'selected' | 'only' | 'except';
  enabled?: boolean;
  selector?: string;
  groupIds?: string[];
}

interface AccessViewProps {
  state: BotState;
  onAddOwner: (number: string, name: string, role: string) => Promise<void>;
  onRemoveOwner: (number: string) => Promise<void>;
  onUpdateGroupAccess: (payload: GroupAccessPayload) => Promise<void>;
}

export function AccessView({ state, onAddOwner, onRemoveOwner, onUpdateGroupAccess }: AccessViewProps) {
  const [form, setForm] = useState({ number: '', name: '', role: 'Administrator' });
  const [selector, setSelector] = useState('');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [busyGroupAccess, setBusyGroupAccess] = useState(false);

  const { owners, premium, users, groups } = state.data;

  // Match exact sorting used by WhatsApp .setbotuse so numeric indices align 1:1
  const sortedGroups = useMemo(() => {
    const seen = new Set<string>();
    const list = groups.filter((g) => {
      if (!g || !g.id || seen.has(g.id)) return false;
      seen.add(g.id);
      return true;
    });
    return [...list].sort((a, b) =>
      String(a.name || 'Grup WhatsApp').localeCompare(String(b.name || 'Grup WhatsApp'), 'id', {
        sensitivity: 'base',
      })
    );
  }, [groups]);

  const enabledCount = sortedGroups.filter((g) => g.botEnabled !== false).length;
  const disabledCount = sortedGroups.length - enabledCount;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.number.trim()) return;
    await onAddOwner(form.number.trim(), form.name.trim(), form.role.trim());
    setForm({ number: '', name: '', role: 'Administrator' });
  };

  const runGroupAction = async (payload: GroupAccessPayload, clearSelection = false) => {
    if (busyGroupAccess) return;
    setBusyGroupAccess(true);
    try {
      await onUpdateGroupAccess(payload);
      if (clearSelection) {
        setSelector('');
        setCheckedIds([]);
      }
    } finally {
      setBusyGroupAccess(false);
    }
  };

  const toggleCheckedGroup = (groupId: string) => {
    const next = checkedIds.includes(groupId)
      ? checkedIds.filter((id) => id !== groupId)
      : [...checkedIds, groupId];
    setCheckedIds(next);

    const indices = next
      .map((id) => sortedGroups.findIndex((g) => g.id === id) + 1)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    setSelector(indices.join(','));
  };

  const handleTargetedAction = async (mode: 'selected' | 'only' | 'except', enabled?: boolean) => {
    const trimmed = selector.trim();
    if (!trimmed && checkedIds.length === 0) return;
    await runGroupAction(
      trimmed ? { mode, enabled, selector: trimmed } : { mode, enabled, groupIds: checkedIds },
      true
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Owners List */}
        <section className="lg:col-span-7 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Daftar Owner Bot ({owners.length})</h2>
            <ShieldCheck className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Akun Main Owner ({state.identity.owner.name} · {state.identity.owner.number}) dilindungi
            dan tidak dapat dihapus atau diturunkan statusnya.
          </p>

          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800/80">
            {owners.map((o) => (
              <div key={o.number} className="py-3 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{o.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono tabular-nums">{o.number}</span> · {o.status} · {o.role}
                  </p>
                </div>
                {o.protected ? (
                  <span className="text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] whitespace-nowrap shrink-0">
                    Dilindungi
                  </span>
                ) : (
                  <button
                    onClick={() => onRemoveOwner(o.number)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Add Additional Owner */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Tambah Owner Tambahan</h3>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Nomor WhatsApp</label>
            <input
              required
              value={form.number}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
              placeholder="628111222333"
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1114] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Nama</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Budi Santoso"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1114] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Peran</label>
            <input
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              placeholder="Administrator"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1114] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
            />
          </div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambahkan Owner
          </button>
        </form>
      </div>

      {/* Group Bot Access (.setbotuse) */}
      <section className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Izin Grup Bot (.setbotuse)
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Atur grup mana yang boleh memakai Neara Bot. Urutan nomor sama persis dengan perintah WhatsApp{' '}
              <span className="font-mono text-slate-700 dark:text-slate-300">.setbotuse</span>.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs tabular-nums">
            <span className="font-medium text-[#0F766E] dark:text-[#2DD4BF]">{enabledCount} aktif</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-medium text-slate-500 dark:text-slate-400">{disabledCount} nonaktif</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-500 dark:text-slate-400">Total {sortedGroups.length} grup</span>
          </div>
        </div>

        {/* Selector & Bulk Action Toolbar */}
        <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-[#0B1114]/60 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
            <input
              type="text"
              value={selector}
              onChange={(e) => {
                setSelector(e.target.value);
                if (!e.target.value.trim()) setCheckedIds([]);
              }}
              placeholder="Pilih grup: all, 1, 1,3,5, atau 1-3"
              className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white dark:bg-[#11191D] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyGroupAccess || (!selector.trim() && checkedIds.length === 0)}
                onClick={() => {
                  void handleTargetedAction('selected', true);
                }}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                Aktifkan
              </button>
              <button
                type="button"
                disabled={busyGroupAccess || (!selector.trim() && checkedIds.length === 0)}
                onClick={() => {
                  void handleTargetedAction('selected', false);
                }}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11191D] rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
                Nonaktifkan
              </button>
              <button
                type="button"
                disabled={busyGroupAccess || (!selector.trim() && checkedIds.length === 0)}
                onClick={() => {
                  void handleTargetedAction('only');
                }}
                title="Whitelist: hanya grup yang dipilih yang bisa memakai bot, grup lain otomatis nonaktif"
                className="px-3 py-2 text-xs font-medium border border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF] bg-white dark:bg-[#11191D] rounded-lg hover:bg-[#0F766E]/5 dark:hover:bg-[#2DD4BF]/10 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                Hanya Ini (Whitelist)
              </button>
              <button
                type="button"
                disabled={busyGroupAccess || (!selector.trim() && checkedIds.length === 0)}
                onClick={() => {
                  void handleTargetedAction('except');
                }}
                title="Blacklist: semua grup aktif kecuali grup yang dipilih"
                className="px-3 py-2 text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 bg-white dark:bg-[#11191D] rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                Kecuali Ini (Blacklist)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="leading-relaxed">
              Contoh di WA: <span className="font-mono text-slate-700 dark:text-slate-300">.setbotuse all on</span> ·{' '}
              <span className="font-mono text-slate-700 dark:text-slate-300">.setbotuse only 1,3</span> ·{' '}
              <span className="font-mono text-slate-700 dark:text-slate-300">.setbotuse except 2</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busyGroupAccess || sortedGroups.length === 0}
                onClick={() => {
                  void runGroupAction({ mode: 'all', enabled: true }, true);
                }}
                className="px-2.5 py-1 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:bg-[#0F766E]/10 dark:hover:bg-[#2DD4BF]/10 rounded-md disabled:opacity-45 cursor-pointer transition-colors"
              >
                Aktifkan Semua
              </button>
              <button
                type="button"
                disabled={busyGroupAccess || sortedGroups.length === 0}
                onClick={() => {
                  void runGroupAction({ mode: 'all', enabled: false }, true);
                }}
                className="px-2.5 py-1 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md disabled:opacity-45 cursor-pointer transition-colors"
              >
                Matikan Semua
              </button>
            </div>
          </div>
        </div>

        {/* Numbered Group List */}
        {sortedGroups.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada grup WhatsApp yang tercatat. Hubungkan bot dan kirim pesan di grup terlebih dahulu.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-96 overflow-y-auto">
            {sortedGroups.map((g, idx) => {
              const isEnabled = g.botEnabled !== false;
              const isChecked = checkedIds.includes(g.id);
              const groupName = g.name || 'Grup WhatsApp';
              return (
                <div
                  key={g.id}
                  className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleCheckedGroup(g.id)}
                      aria-label={`Pilih grup ${idx + 1}: ${groupName}`}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-[#0F766E] cursor-pointer shrink-0"
                    />
                    <span className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-xs font-semibold tabular-nums flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {groupName}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {g.id}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-xs font-medium whitespace-nowrap ${
                        isEnabled
                          ? 'text-[#0F766E] dark:text-[#2DD4BF]'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {isEnabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                    <ToggleSwitch
                      checked={isEnabled}
                      disabled={busyGroupAccess}
                      label={`Izin bot untuk ${groupName}`}
                      onChange={() => {
                        void runGroupAction({
                          mode: 'selected',
                          enabled: !isEnabled,
                          groupIds: [g.id],
                        });
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Users & Premium */}
      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pengguna Terdaftar ({users.length})
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {premium.length} premium · {enabledCount}/{sortedGroups.length} grup aktif
          </span>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
              <th className="py-3 px-4">Nama</th>
              <th className="py-3 px-4">Nomor</th>
              <th className="py-3 px-4 text-right">Level / XP</th>
              <th className="py-3 px-4 text-right">Saldo Game</th>
              <th className="py-3 px-4">Izin Promo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
            {users.map((u) => (
              <tr key={u.number} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{u.name}</td>
                <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {u.number}
                </td>
                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-700 dark:text-slate-300">
                  Lv.{u.level} · {u.xp} XP
                </td>
                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-700 dark:text-slate-300">
                  {formatRupiah(u.balance)}
                </td>
                <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                  {u.promoOptIn ? 'Opt-in' : 'Tidak'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

