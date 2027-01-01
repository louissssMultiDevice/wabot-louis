import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ShieldCheck,
  Terminal,
  Package,
  Puzzle,
  MessageSquareText,
} from 'lucide-react';
import type { BotState, NavSection } from '../types';
import type { SettingsTab } from './SettingsView';
import { formatRupiah, formatShortTime } from './Formatters';
import { ToggleSwitch } from './ToggleSwitch';

interface OverviewViewProps {
  state: BotState;
  onNavigate: (section: NavSection, settingsTab?: SettingsTab) => void;
  onQuickCommand: (command: string) => void;
  onUpdateSettings: (patch: Partial<BotState['botSettings']>) => Promise<void>;
}

const EMBLEM_SRC = '/src/assets/images/neara_bot_emblem_1798507650942.jpg';

export function OverviewView({
  state,
  onNavigate,
  onQuickCommand,
  onUpdateSettings,
}: OverviewViewProps) {
  const { identity, summary, botSettings, data } = state;
  const [logScope, setLogScope] = useState<string>('ALL');

  const faqRules = data.faq || [];
  const activeFaqCount = faqRules.filter((r) => r.enabled !== false).length;

  const metrics: Array<{
    label: string;
    value: string;
    note: string;
    onClick: () => void;
  }> = [
    {
      label: 'Pendapatan Terverifikasi',
      value: formatRupiah(summary.verifiedRevenue),
      note: `${summary.paidTransactions} transaksi lunas`,
      onClick: () => onNavigate('business'),
    },
    {
      label: 'Pesanan Menunggu',
      value: String(summary.pendingOrders),
      note: `dari ${summary.totalOrders} total pesanan`,
      onClick: () => onNavigate('business'),
    },
    {
      label: 'Plugin Aktif',
      value: `${summary.activePlugins}/${summary.totalPlugins}`,
      note: 'semua tervalidasi saat boot',
      onClick: () => onNavigate('plugins'),
    },
    {
      label: 'Auto-Reply Aktif',
      value: `${activeFaqCount}/${faqRules.length}`,
      note: `${summary.totalUsers} pengguna · ${summary.totalGroups} grup`,
      onClick: () => onNavigate('settings', 'autoreply'),
    },
  ];

  const wibDateLabel = new Date().toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const quickCommands = [
    { label: 'Katalog Produk', cmd: '.shop' },
    { label: 'Buat Brat Stiker', cmd: '.brat dekat meski jauh' },
    { label: 'Daftar Quotes', cmd: '.quote' },
    { label: 'Daftar QRIS', cmd: '.listqris' },
    { label: 'Statistik Sistem', cmd: '.stats' },
    { label: 'Identitas Owner', cmd: '.owner' },
  ];

  const availableScopes = useMemo(() => {
    const unique = Array.from(new Set(data.logs.map((l) => l.scope).filter(Boolean)));
    return ['ALL', ...unique.slice(0, 5)];
  }, [data.logs]);

  const filteredLogs = useMemo(() => {
    const source = logScope === 'ALL' ? data.logs : data.logs.filter((l) => l.scope === logScope);
    return source.slice(0, 8);
  }, [data.logs, logScope]);

  return (
    <div className="space-y-6 animate-panel-in">
      {/* Top Identity & Actions Hero */}
      <section className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="flex items-start gap-4">
          <div className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-[#F4F7F6] dark:bg-slate-800 shrink-0 flex items-center justify-center">
            <img
              src={EMBLEM_SRC}
              alt="Neara Bot"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="italic font-medium text-[#0F766E] dark:text-[#2DD4BF]">
                {identity.tagline}
              </span>
              <span aria-hidden="true">·</span>
              <span>{wibDateLabel} (WIB)</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">otak.js → Neara.js</span>
            </div>
            <h1 className="font-display mt-1 text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
              {identity.botName}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400 max-w-2xl">
              Bot WhatsApp modular untuk hiburan, produktivitas, administrasi grup, dan toko digital otomatis.
              Klik kartu metrik atau perintah cepat di bawah untuk langsung bekerja.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('whatsapp')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg bg-[#0F766E] text-white hover:bg-[#0D5E58] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Terminal className="w-4 h-4" />
            Panel WhatsApp
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings', 'autoreply')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquareText className="w-4 h-4" />
            Auto-Reply FAQ
          </button>
          <button
            type="button"
            onClick={() => onNavigate('business')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Package className="w-4 h-4" />
            Kelola Toko
          </button>
        </div>
      </section>

      {/* Interactive Metrics Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        {metrics.map((m) => (
          <button
            key={m.label}
            type="button"
            onClick={m.onClick}
            className="group text-left p-5 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{m.label}</p>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-[#0F766E] dark:group-hover:text-[#2DD4BF] transition-colors shrink-0" />
            </div>
            <p className="font-display mt-2 text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-900 dark:text-white tabular-nums">
              {m.value}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{m.note}</p>
          </button>
        ))}
      </section>

      {/* Two-Column Core Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Main Owner & Bot Settings */}
        <section className="lg:col-span-5 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-6">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Owner Utama &amp; Kontrol Cepat
              </h2>
              <ShieldCheck className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
            </div>
            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Nama</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">{identity.owner.name}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Nomor</span>
                <span className="font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums">
                  {identity.owner.number}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Status</span>
                <span className="text-slate-900 dark:text-slate-100">{identity.owner.status} (Dilindungi)</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Peran</span>
                <span className="text-slate-900 dark:text-slate-100">{identity.owner.role}</span>
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3.5">
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-700 dark:text-slate-300">Mode Bot</span>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {(['public', 'self'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateSettings({ mode: m })}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        botSettings.mode === m
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {m === 'public' ? 'Public' : 'Self'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-700 dark:text-slate-300">Prefix Perintah</span>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {['.', '!', '/', '#'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onUpdateSettings({ prefix: p })}
                      className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                        botSettings.prefix === p
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-700 dark:text-slate-300">Auto-Read Pesan</span>
                <ToggleSwitch
                  checked={botSettings.autoRead !== false}
                  onChange={() => onUpdateSettings({ autoRead: !(botSettings.autoRead !== false) })}
                  label="Auto-Read Pesan"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="text-sm text-slate-700 dark:text-slate-300">Auto-Reply FAQ CS</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('settings', 'autoreply')}
                    className="ml-2 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:underline cursor-pointer"
                  >
                    Atur ({activeFaqCount})
                  </button>
                </div>
                <ToggleSwitch
                  checked={botSettings.autoReplyFaq !== false}
                  onChange={() => onUpdateSettings({ autoReplyFaq: !(botSettings.autoReplyFaq !== false) })}
                  label="Auto-Reply FAQ CS"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-700 dark:text-slate-300">Respon Pesan Sendiri</span>
                <ToggleSwitch
                  checked={botSettings.handleSelfMessages !== false}
                  onChange={() =>
                    onUpdateSettings({
                      handleSelfMessages: !(botSettings.handleSelfMessages !== false),
                    })
                  }
                  label="Respon Pesan Sendiri"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-700 dark:text-slate-300">Proteksi Anti-Spam</span>
                <ToggleSwitch
                  checked={botSettings.antiSpam !== false}
                  onChange={() => onUpdateSettings({ antiSpam: !(botSettings.antiSpam !== false) })}
                  label="Proteksi Anti-Spam"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-500 dark:text-slate-400">EXIF Stiker Default</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                  {botSettings.stickerPackname || 'Sticker By'} •{' '}
                  {botSettings.stickerAuthor || 'Neara Bot'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('settings', 'general')}
            className="inline-flex items-center justify-between text-sm font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:text-[#0D5E58] pt-3 border-t border-slate-100 dark:border-slate-800 cursor-pointer"
          >
            <span>Buka pengaturan bot lengkap</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </section>

        {/* Right: Quick Launchers & Filterable Recent Logs */}
        <section className="lg:col-span-7 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col gap-6">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Uji Cepat Perintah Bot
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                prefix: {botSettings.prefix}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {quickCommands.map((item) => {
                const resolvedCmd = item.cmd.replace(/^\./, botSettings.prefix);
                return (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => onQuickCommand(resolvedCmd)}
                    className="group text-left px-3.5 py-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0F766E] dark:hover:border-[#2DD4BF] hover:bg-[#0F766E]/[0.04] dark:hover:bg-[#14B8A6]/10 transition-all duration-150 cursor-pointer"
                  >
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.label}
                    </p>
                    <p className="mt-1 font-mono text-xs text-[#0F766E] dark:text-[#2DD4BF] truncate">
                      {resolvedCmd}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-5 border-t border-slate-100 dark:border-slate-800 flex-1 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Aktivitas Mesin Bot
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('plugins')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <Puzzle className="w-3.5 h-3.5" />
                Lihat {summary.totalPlugins} Plugin
              </button>
            </div>

            {/* Interactive Log Scope Filter */}
            {availableScopes.length > 2 && (
              <div className="flex flex-wrap items-center gap-1 mb-3">
                {availableScopes.map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setLogScope(scope)}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      logScope === scope
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {scope === 'ALL' ? 'Semua' : scope}
                  </button>
                ))}
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {filteredLogs.map((log) => (
                <div key={log.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-medium text-slate-500 dark:text-slate-400 mr-2">
                      {log.scope}
                    </span>
                    <span className="text-slate-700 dark:text-slate-300 break-words">{log.message}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                    {formatShortTime(log.timestamp)}
                  </span>
                </div>
              ))}
              {filteredLogs.length === 0 && (
                <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
                  Belum ada aktivitas tercatat untuk filter ini.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
