import React, { useState, useEffect, useCallback } from 'react';
import {
  Camera,
  CreditCard,
  UserSquare2,
  Gamepad2,
  MessageSquareHeart,
  Monitor,
  ShieldCheck,
  Users,
  RefreshCw,
  Copy,
  Check,
  Download,
  Server,
  LayoutDashboard,
  Terminal,
  ShoppingBag,
  Puzzle,
  SlidersHorizontal,
  FolderCode,
  Eye,
  Minus,
  ArrowRight,
  Lock,
  Smartphone,
} from 'lucide-react';
import type { BotState } from '../types';
import { adminFetch } from '../lib/adminFetch';

interface PreviewViewProps {
  state: BotState;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

type MainTab = 'cmd' | 'web';
type CmdKind = 'booth' | 'testcard' | 'profile' | 'confess' | 'game';
type WebFocus = 'split' | 'user' | 'admin';

interface RenderResult {
  previewUrl: string;
  downloadUrl: string;
  fileName: string;
  size: number;
  width: number;
  height: number;
  command: string;
  description?: string;
}

const BOOTH_STYLE_OPTIONS = [
  { key: 'salpriadi', label: 'Sal Priadi', desc: 'Foto Kita Blur (Owner)' },
  { key: 'alkateri', label: 'Alkateri', desc: 'Kontemplasi (Premium)' },
  { key: 'hindia', label: 'Hindia', desc: 'everything u are (Member)' },
  { key: 'rumahsakit', label: 'rumahsakit', desc: 'Pop Halftone (Admin)' },
];

const EVENT_TYPE_OPTIONS = [
  { key: 'welcome', label: 'Welcome' },
  { key: 'leave', label: 'Goodbye' },
  { key: 'promote', label: 'Promote' },
  { key: 'demote', label: 'Demote' },
  { key: 'bot', label: 'Status Bot' },
];

const AURA_ROLE_OPTIONS = [
  { key: 'owner', label: 'Owner' },
  { key: 'admin', label: 'Admin' },
  { key: 'premium', label: 'Premium' },
  { key: 'user', label: 'User' },
  { key: 'bot', label: 'Bot' },
];

const GAME_OPTIONS = [
  { key: 'ulartangga', label: 'Ular Tangga' },
  { key: 'ludo', label: 'Ludo' },
  { key: 'monopoli', label: 'Monopoli' },
  { key: 'uno', label: 'UNO' },
  { key: 'poker', label: 'Poker' },
];

function formatKb(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 100) / 100} MB`;
}

export function PreviewView({ state, onNotify }: PreviewViewProps) {
  const [mainTab, setMainTab] = useState<MainTab>('cmd');
  const [cmdKind, setCmdKind] = useState<CmdKind>('booth');
  const [webFocus, setWebFocus] = useState<WebFocus>('split');

  // Booth options
  const [boothStyle, setBoothStyle] = useState('salpriadi');
  const [boothSlots, setBoothSlots] = useState(4);
  const [boothStripMode, setBoothStripMode] = useState<'single' | '2strip'>('single');
  const [boothCaption, setBoothCaption] = useState('NEARA MOMENTS');

  // Event card options
  const [eventType, setEventType] = useState('welcome');
  const [eventRole, setEventRole] = useState('user');

  // Profile card options
  const [profileRole, setProfileRole] = useState('owner');

  // Confess card options
  const [confessKind, setConfessKind] = useState<'confess' | 'menfess'>('confess');

  // Game canvas options
  const [gameKey, setGameKey] = useState('ulartangga');

  // Output state
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RenderResult | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const prefix = state.botSettings.prefix || '.';

  const generatePreview = useCallback(async () => {
    setLoading(true);
    setRenderError(null);
    try {
      let res: Response;
      if (cmdKind === 'game') {
        res = await adminFetch('/api/preview/game', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ game: gameKey }),
        });
      } else if (cmdKind === 'booth') {
        res = await adminFetch('/api/canvas/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'booth',
            style: boothStyle,
            slots: boothSlots,
            stripMode: boothStripMode,
            caption: boothCaption,
            format: 'png',
          }),
        });
      } else if (cmdKind === 'testcard') {
        res = await adminFetch('/api/canvas/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'testcard',
            eventType,
            auraRole: eventRole,
            userName: 'Nadia Pratama',
            userTag: '6281234567890',
            groupName: 'Komunitas Neara Bot',
          }),
        });
      } else if (cmdKind === 'profile') {
        res = await adminFetch('/api/canvas/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'profile',
            auraRole: profileRole,
            name: state.identity.owner.name || 'Owner Neara',
            number: state.identity.owner.number || '6281234567890',
            bio: state.identity.tagline || 'Dekat Meski Jauh',
            level: 18,
            xp: 320,
            balanceText: 'Rp250.000',
            commandCount: state.summary.totalCommands || 48,
            gameWins: 12,
            promoOptIn: true,
          }),
        });
      } else {
        res = await adminFetch('/api/canvas/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'confess',
            kind: confessKind,
            maxMessages: 25,
          }),
        });
      }

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Gagal memuat preview.');
      }

      setResult({
        previewUrl: json.previewUrl,
        downloadUrl: json.downloadUrl,
        fileName: json.fileName,
        size: json.size || 0,
        width: json.width || 0,
        height: json.height || 0,
        command: json.command || `${prefix}${cmdKind}`,
        description: json.description,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal merender preview.';
      setRenderError(msg);
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [
    cmdKind,
    boothStyle,
    boothSlots,
    boothStripMode,
    boothCaption,
    eventType,
    eventRole,
    profileRole,
    confessKind,
    gameKey,
    prefix,
    state.identity.owner.name,
    state.identity.owner.number,
    state.identity.tagline,
    state.summary.totalCommands,
  ]);

  useEffect(() => {
    if (mainTab === 'cmd') {
      generatePreview();
    }
  }, [mainTab, generatePreview]);

  const handleCopyCommand = async () => {
    if (!result?.command) return;
    try {
      await navigator.clipboard.writeText(result.command);
      setCopiedCmd(true);
      onNotify('ok', `Command "${result.command}" disalin.`);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      onNotify('err', 'Gagal menyalin command.');
    }
  };

  const cmdCategories: Array<{ id: CmdKind; label: string; icon: typeof Camera; hint: string }> = [
    { id: 'booth', label: 'Photobooth', icon: Camera, hint: `${prefix}booth` },
    { id: 'testcard', label: 'Event Card', icon: CreditCard, hint: `${prefix}testcard` },
    { id: 'profile', label: 'Kartu Profil', icon: UserSquare2, hint: `${prefix}profile` },
    { id: 'confess', label: 'Confess / Menfess', icon: MessageSquareHeart, hint: `${prefix}confess` },
    { id: 'game', label: 'Board Game', icon: Gamepad2, hint: `${prefix}uno / ludo` },
  ];

  const comparisonRows = [
    { area: 'Halaman Masuk', desc: 'Form login email / username / ID User & password', user: true, admin: true },
    { area: 'Ringkasan Bot', desc: 'Statistik user, grup, command, order, dan status sistem', user: false, admin: true },
    { area: 'Panel WhatsApp', desc: 'Pairing QR/Code, status sesi WA, dan restart bot', user: false, admin: true },
    { area: 'Terminal Bot', desc: 'Simulator command WhatsApp langsung dari web', user: false, admin: true },
    { area: 'Panel Hosting (Milik Sendiri)', desc: 'Console Start/Restart/Stop & file manager terisolasi', user: true, admin: true },
    { area: 'Panel Hosting (Semua User & Server)', desc: 'Buat user + panel, suspend, reset PW, hapus server', user: false, admin: true },
    { area: 'Bisnis & Toko', desc: 'Produk, stok, pesanan, transaksi, dan QRIS', user: false, admin: true },
    { area: 'Manajemen Plugin', desc: 'Aktifkan/matikan, reload, pasang, dan hapus plugin', user: false, admin: true },
    { area: 'Owner & Akses', desc: 'Kelola daftar nomor owner & peran akses bot', user: false, admin: true },
    { area: 'Pengaturan Bot & FAQ', desc: 'Prefix, mode, auto-reply FAQ, AI, dan pesan welcome', user: false, admin: true },
    { area: 'File & Editor', desc: 'Akses langsung seluruh file source code bot', user: false, admin: true },
    { area: 'Halaman Preview', desc: 'Preview hasil command canvas & perbandingan tampilan web', user: false, admin: true },
  ];

  const adminMenuPreview = [
    { icon: LayoutDashboard, label: 'Ringkasan' },
    { icon: Smartphone, label: 'Panel WhatsApp' },
    { icon: Terminal, label: 'Terminal Bot' },
    { icon: Server, label: 'Panel Hosting' },
    { icon: ShoppingBag, label: 'Bisnis & Toko' },
    { icon: Puzzle, label: 'Manajemen Plugin' },
    { icon: Users, label: 'Owner & Akses' },
    { icon: SlidersHorizontal, label: 'Pengaturan Bot' },
    { icon: FolderCode, label: 'File & Editor' },
    { icon: Eye, label: 'Preview' },
  ];

  return (
    <div className="space-y-6 animate-panel-in">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Preview Hasil Bot & Web
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Lihat contoh output visual dari command bot serta perbedaan tampilan User Biasa dan Admin Panel.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D]">
          <button
            type="button"
            onClick={() => setMainTab('cmd')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              mainTab === 'cmd'
                ? 'bg-[#0F766E] text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            Preview CMD
          </button>
          <button
            type="button"
            onClick={() => setMainTab('web')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              mainTab === 'web'
                ? 'bg-[#0F766E] text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Preview Web
          </button>
        </div>
      </div>

      {/* TAB 1: PREVIEW CMD */}
      {mainTab === 'cmd' && (
        <div className="space-y-5">
          {/* Category switcher */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {cmdCategories.map((cat) => {
              const Icon = cat.icon;
              const active = cmdKind === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCmdKind(cat.id)}
                  className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF]'
                      : 'bg-white dark:bg-[#11191D] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="text-sm font-semibold truncate">{cat.label}</span>
                  </div>
                  <p className="font-mono text-[11px] opacity-75 truncate">{cat.hint}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left controls */}
            <div className="lg:col-span-4 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Pengaturan Output
                </h2>
                <button
                  type="button"
                  onClick={generatePreview}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:underline disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Render Ulang
                </button>
              </div>

              {cmdKind === 'booth' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Gaya Photobooth
                    </label>
                    <div className="space-y-1.5">
                      {BOOTH_STYLE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setBoothStyle(opt.key)}
                          className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                            boothStyle === opt.key
                              ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <p className="font-semibold">{opt.label}</p>
                          <p className="text-[11px] opacity-75">{opt.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                        Jumlah Slot
                      </label>
                      <select
                        value={boothSlots}
                        onChange={(e) => setBoothSlots(Number(e.target.value))}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-slate-900 dark:text-white"
                      >
                        <option value={1}>1 Foto</option>
                        <option value={2}>2 Foto</option>
                        <option value={3}>3 Foto</option>
                        <option value={4}>4 Foto</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                        Mode Strip
                      </label>
                      <select
                        value={boothStripMode}
                        onChange={(e) => setBoothStripMode(e.target.value === '2strip' ? '2strip' : 'single')}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-slate-900 dark:text-white"
                      >
                        <option value="single">Single Strip</option>
                        <option value="2strip">2 Strip (Grid)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Caption Footer
                    </label>
                    <input
                      type="text"
                      maxLength={32}
                      value={boothCaption}
                      onChange={(e) => setBoothCaption(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-slate-900 dark:text-white"
                      placeholder="NEARA MOMENTS"
                    />
                  </div>
                </div>
              )}

              {cmdKind === 'testcard' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Jenis Kartu Event
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {EVENT_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setEventType(opt.key)}
                          className={`px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                            eventType === opt.key
                              ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Tema Aura Role
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {AURA_ROLE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setEventRole(opt.key)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                            eventRole === opt.key
                              ? 'bg-[#0F766E] border-[#0F766E] text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {cmdKind === 'profile' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Pilih Role Aura Profil
                  </label>
                  <div className="space-y-1.5">
                    {AURA_ROLE_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setProfileRole(opt.key)}
                        className={`w-full text-left px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                          profileRole === opt.key
                            ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {cmdKind === 'confess' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Jenis Kartu Pesan Anonim
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['confess', 'menfess'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setConfessKind(k)}
                        className={`px-3 py-2.5 rounded-lg border text-xs font-semibold capitalize cursor-pointer ${
                          confessKind === k
                            ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {cmdKind === 'game' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Pilih Papan Game Multiplayer
                  </label>
                  {GAME_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setGameKey(opt.key)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        gameKey === opt.key
                          ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 border-[#0F766E]/40 dark:border-[#2DD4BF]/40 text-[#0F766E] dark:text-[#2DD4BF]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="font-mono text-[11px] opacity-75">{prefix}{opt.key}</span>
                    </button>
                  ))}
                </div>
              )}

              <p className="pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Gambar di samping dirender langsung oleh mesin canvas yang sama dengan yang dipakai bot WhatsApp saat melayani pengguna.
              </p>
            </div>

            {/* Right preview stage */}
            <div className="lg:col-span-8 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {result?.command || `${prefix}${cmdKind}`}
                  </p>
                  {result && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {result.width}×{result.height} px · {formatKb(result.size)}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyCommand}
                    disabled={!result}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    Salin CMD
                  </button>
                  {result && (
                    <a
                      href={result.downloadUrl}
                      download={result.fileName}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh PNG
                    </a>
                  )}
                </div>
              </div>

              <div className="p-6 bg-[#F4F7F6] dark:bg-[#0B1114] min-h-[380px] flex flex-col items-center justify-center">
                {loading && (
                  <div className="text-center space-y-2 py-12">
                    <RefreshCw className="w-6 h-6 text-[#0F766E] dark:text-[#2DD4BF] animate-spin mx-auto" />
                    <p className="text-xs text-slate-500 dark:text-slate-400">Merender hasil preview...</p>
                  </div>
                )}

                {!loading && renderError && (
                  <div className="text-center space-y-2 py-10 max-w-sm">
                    <p className="text-sm font-semibold text-red-600 dark:text-red-400">Gagal merender preview</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{renderError}</p>
                    <button
                      type="button"
                      onClick={generatePreview}
                      className="mt-2 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] text-white cursor-pointer"
                    >
                      Coba Lagi
                    </button>
                  </div>
                )}

                {!loading && !renderError && result && (
                  <div className="w-full flex flex-col items-center gap-3">
                    <img
                      src={result.previewUrl}
                      alt={result.fileName}
                      className="max-h-[540px] w-auto max-w-full rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm object-contain bg-white dark:bg-slate-900"
                    />
                    {result.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 text-center max-w-lg">
                        {result.description}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PREVIEW WEB (USER BIASA VS ADMIN PANEL) */}
      {mainTab === 'web' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bandingkan tampilan web saat dibuka sebagai penyewa biasa (<span className="font-mono">?mode=panel</span>) vs sebagai Admin Panel.
            </p>
            <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D]">
              {(
                [
                  { id: 'split', label: 'Berdampingan' },
                  { id: 'user', label: 'User Biasa' },
                  { id: 'admin', label: 'Admin Panel' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setWebFocus(m.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    webFocus === m.id
                      ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF]'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`grid gap-5 ${
              webFocus === 'split' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {/* USER BIASA */}
            {(webFocus === 'split' || webFocus === 'user') && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F4F7F6] dark:bg-[#0B1114] overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold">
                    <Users className="w-3.5 h-3.5 text-slate-300" />
                    User Biasa (Penyewa Panel)
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-300">
                    <Lock className="w-3 h-3" />
                    Terbatas
                  </span>
                </div>

                {/* Minimal topbar */}
                <div className="px-4 py-3 bg-white dark:bg-[#11191D] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                    <Server className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
                    Neara Panel Hosting
                  </span>
                  <span className="text-[11px] text-slate-400">Gelap / Terang</span>
                </div>

                <div className="p-5 space-y-4">
                  <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">Raka Penyewa</p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">NH01 · raka@email.com</p>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 shrink-0">
                      <span className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700">Ubah PW</span>
                      <span className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700">Keluar</span>
                    </div>
                  </div>

                  <div className="border-b border-slate-200 dark:border-slate-800">
                    <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]">
                      <Server className="w-3.5 h-3.5" />
                      Servers (1)
                    </span>
                  </div>

                  <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">Bot Grup Raka</p>
                        </div>
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">SRV01 · Neara Bot</p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400" />
                    </div>
                    <div className="flex items-center gap-4 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      <span>2 GB RAM</span>
                      <span>100% CPU</span>
                      <span>5 GB Disk</span>
                    </div>
                  </div>

                  <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 pt-1">
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      Hanya melihat server miliknya sendiri.
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      File manager terkunci di folder panel miliknya.
                    </li>
                    <li className="flex items-center gap-2">
                      <Minus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      Tidak ada sidebar admin, statistik bisnis, atau kontrol user lain.
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {/* ADMIN PANEL */}
            {(webFocus === 'split' || webFocus === 'admin') && (
              <div className="rounded-2xl border border-[#0F766E]/35 dark:border-[#2DD4BF]/35 bg-[#F4F7F6] dark:bg-[#0B1114] overflow-hidden">
                <div className="px-4 py-2.5 bg-[#0F766E] text-white flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Admin Panel (Dashboard Penuh)
                  </span>
                  <span className="text-[11px] font-mono text-teal-100">Full Access</span>
                </div>

                <div className="flex min-h-[380px]">
                  <div className="w-40 shrink-0 bg-white dark:bg-[#11191D] border-r border-slate-200 dark:border-slate-800 p-2.5 space-y-0.5">
                    {adminMenuPreview.map((item) => {
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.label}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[11px] truncate ${
                            item.label === 'Preview'
                              ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] font-semibold'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex-1 p-4 space-y-3.5 min-w-0">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                        <p className="text-[10px] text-slate-400">Plugin Aktif</p>
                        <p className="font-mono text-lg font-semibold text-slate-900 dark:text-white">
                          {state.summary.activePlugins}
                        </p>
                      </div>
                      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                        <p className="text-[10px] text-slate-400">Total Grup</p>
                        <p className="font-mono text-lg font-semibold text-slate-900 dark:text-white">
                          {state.summary.totalGroups}
                        </p>
                      </div>
                      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                        <p className="text-[10px] text-slate-400">Command</p>
                        <p className="font-mono text-lg font-semibold text-[#0F766E] dark:text-[#2DD4BF]">
                          {state.summary.totalCommands}
                        </p>
                      </div>
                    </div>

                    <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">Panel Hosting & Kontrol Global</p>
                        <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-[#0F766E] text-white">
                          + User + Panel
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Akses penuh ke semua server penyewa, tabel Users & Akun, Preview User Biasa, log WhatsApp real-time, bisnis/QRIS, dan editor file bot.
                      </p>
                    </div>

                    <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 pt-1">
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                        Kelola seluruh bot, plugin, dan file source dari satu dashboard.
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                        Kontrol penuh buat/suspend/reset/hapus akun & server penyewa.
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                        Tersedia halaman Preview CMD & Preview Web untuk inspeksi cepat.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Full Matrix Table */}
          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Matriks Perbedaan Akses Web
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">Fitur / Halaman</th>
                    <th className="px-5 py-3 font-medium">Keterangan</th>
                    <th className="px-5 py-3 font-medium text-center">User Biasa</th>
                    <th className="px-5 py-3 font-medium text-center">Admin Panel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {comparisonRows.map((row) => (
                    <tr key={row.area} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {row.area}
                      </td>
                      <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">{row.desc}</td>
                      <td className="px-5 py-2.5 text-center">
                        {row.user ? (
                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                        ) : (
                          <Minus className="w-4 h-4 text-slate-300 dark:text-slate-600 mx-auto" />
                        )}
                      </td>
                      <td className="px-5 py-2.5 text-center">
                        {row.admin ? (
                          <Check className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] mx-auto" />
                        ) : (
                          <Minus className="w-4 h-4 text-slate-300 dark:text-slate-600 mx-auto" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
