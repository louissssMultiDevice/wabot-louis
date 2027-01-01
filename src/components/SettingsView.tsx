import React, { useEffect, useState } from 'react';
import {
  SlidersHorizontal,
  Sun,
  Moon,
  Save,
  RefreshCw,
  Sparkles,
  Send,
  MessageSquareText,
  Palette,
} from 'lucide-react';
import type { AiSettings, BotState, FaqRule } from '../types';
import { AutoReplyManager } from './AutoReplyManager';
import { ToggleSwitch } from './ToggleSwitch';
import { adminFetch } from '../lib/adminFetch';

export type SettingsTab = 'general' | 'autoreply' | 'ai' | 'appearance';

const PERSONA_PRESETS: Array<{
  key: AiSettings['personaPreset'];
  label: string;
  instruction: string;
}> = [
  {
    key: 'friendly',
    label: 'Ramah',
    instruction:
      'Kamu adalah Neara (Neara Bot — Dekat Meski Jauh), asisten WhatsApp ramah berbahasa Indonesia yang ringkas, jelas, dan membantu. Gunakan format WhatsApp yang rapi (*tebal* seperlunya) tanpa markdown berlebihan.',
  },
  {
    key: 'professional',
    label: 'Profesional',
    instruction:
      'Kamu adalah Neara, asisten resmi WhatsApp yang sopan, terstruktur, dan profesional dalam Bahasa Indonesia. Jawab langsung ke inti permasalahan dengan format yang rapi.',
  },
  {
    key: 'concise',
    label: 'Singkat',
    instruction:
      'Kamu adalah Neara, asisten cepat berbahasa Indonesia. Berikan jawaban super singkat, padat, dan langsung bisa dipakai (maksimal 3-5 kalimat).',
  },
];

const MODEL_OPTIONS: Array<{
  value: AiSettings['model'];
  label: string;
  desc: string;
}> = [
  { value: 'gemini-helium', label: 'Gemini Helium (Rekomendasi)', desc: 'Cepat, cerdas, cocok untuk obrolan harian.' },
  { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', desc: 'Analisis seimbang untuk pertanyaan lebih detail.' },
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', desc: 'Paling ringan & respons instan.' },
];

const DEFAULT_AI: AiSettings = {
  enabled: true,
  displayName: 'Neara',
  model: 'gemini-helium',
  thinkingLevel: 'low',
  personaPreset: 'friendly',
  systemInstruction: PERSONA_PRESETS[0].instruction,
  totalRequests: 0,
  lastUsedAt: null,
  lastModel: 'gemini-helium',
  lastLatencyMs: null,
  lastStatus: 'siap',
  updatedAt: null,
};

interface SettingsViewProps {
  state: BotState;
  darkMode: boolean;
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onToggleDarkMode: (next: boolean) => void;
  onUpdateSettings: (patch: Partial<BotState['botSettings']>) => Promise<void>;
  onRefreshState: () => Promise<void>;
  onCreateFaq: (payload: Omit<FaqRule, 'id' | 'updatedAt'>) => Promise<void>;
  onUpdateFaq: (id: string, payload: Partial<Omit<FaqRule, 'id' | 'updatedAt'>>) => Promise<void>;
  onDeleteFaq: (id: string) => Promise<void>;
}

export function SettingsView({
  state,
  darkMode,
  activeTab,
  onTabChange,
  onToggleDarkMode,
  onUpdateSettings,
  onRefreshState,
  onCreateFaq,
  onUpdateFaq,
  onDeleteFaq,
}: SettingsViewProps) {
  const { botSettings } = state;
  const faqRules = state.data.faq || [];
  const activeFaqCount = faqRules.filter((r) => r.enabled !== false).length;

  const [customPrefix, setCustomPrefix] = useState(botSettings.prefix || '.');
  const [pairingNumberInput, setPairingNumberInput] = useState(botSettings.pairingNumber || '');
  const [packname, setPackname] = useState(botSettings.stickerPackname || 'Sticker By');
  const [author, setAuthor] = useState(botSettings.stickerAuthor || 'Neara Bot');
  const [welcomeMsg, setWelcomeMsg] = useState(botSettings.welcomeMessage || '');
  const [saving, setSaving] = useState(false);

  const liveAi: AiSettings = { ...DEFAULT_AI, ...(botSettings.ai || {}) };
  const [aiDisplayName, setAiDisplayName] = useState(liveAi.displayName);
  const [aiModel, setAiModel] = useState<AiSettings['model']>(liveAi.model);
  const [aiThinking, setAiThinking] = useState<AiSettings['thinkingLevel']>(liveAi.thinkingLevel);
  const [aiPreset, setAiPreset] = useState<AiSettings['personaPreset']>(liveAi.personaPreset);
  const [aiInstruction, setAiInstruction] = useState(liveAi.systemInstruction);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTestPrompt, setAiTestPrompt] = useState('Halo, siapa kamu?');
  const [aiTestLoading, setAiTestLoading] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    text: string;
    meta?: string;
  } | null>(null);

  // Sync local inputs whenever WhatsApp changes settings in real time
  useEffect(() => {
    setCustomPrefix(botSettings.prefix || '.');
  }, [botSettings.prefix]);

  useEffect(() => {
    setPairingNumberInput(botSettings.pairingNumber || '');
  }, [botSettings.pairingNumber]);

  useEffect(() => {
    setPackname(botSettings.stickerPackname || 'Sticker By');
    setAuthor(botSettings.stickerAuthor || 'Neara Bot');
  }, [botSettings.stickerPackname, botSettings.stickerAuthor]);

  useEffect(() => {
    setWelcomeMsg(botSettings.welcomeMessage || '');
  }, [botSettings.welcomeMessage]);

  useEffect(() => {
    if (!botSettings.ai) return;
    setAiDisplayName(botSettings.ai.displayName || 'Neara');
    setAiModel(botSettings.ai.model || 'gemini-helium');
    setAiThinking(botSettings.ai.thinkingLevel || 'low');
    setAiPreset(botSettings.ai.personaPreset || 'friendly');
    setAiInstruction(botSettings.ai.systemInstruction || PERSONA_PRESETS[0].instruction);
  }, [
    botSettings.ai?.displayName,
    botSettings.ai?.model,
    botSettings.ai?.thinkingLevel,
    botSettings.ai?.personaPreset,
    botSettings.ai?.systemInstruction,
  ]);

  const handleSavePrefix = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customPrefix.trim().slice(0, 2);
    if (!cleaned) return;
    setSaving(true);
    try {
      await onUpdateSettings({ prefix: cleaned });
    } finally {
      setSaving(false);
    }
  };

  const handleSavePairingNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateSettings({ pairingNumber: pairingNumberInput.trim() });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveExif = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!packname.trim() || !author.trim()) return;
    setSaving(true);
    try {
      await onUpdateSettings({
        stickerPackname: packname.trim(),
        stickerAuthor: author.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWelcome = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateSettings({ welcomeMessage: welcomeMsg.trim() });
    } finally {
      setSaving(false);
    }
  };

  const handleSelectPersona = (preset: (typeof PERSONA_PRESETS)[number]) => {
    setAiPreset(preset.key);
    setAiInstruction(preset.instruction.replace(/Neara(?!\sBot)/, aiDisplayName.trim() || 'Neara'));
  };

  const handleSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiSaving(true);
    try {
      const nextThinking =
        aiThinking === 'minimal' && aiModel === 'gemini-4-hydrogen' ? 'low' : aiThinking;
      await onUpdateSettings({
        ai: {
          ...liveAi,
          displayName: aiDisplayName.trim() || 'Neara',
          model: aiModel,
          thinkingLevel: nextThinking,
          personaPreset: aiPreset,
          systemInstruction: aiInstruction.trim() || PERSONA_PRESETS[0].instruction,
        },
      });
    } finally {
      setAiSaving(false);
    }
  };

  const handleTestAi = async () => {
    const prompt = aiTestPrompt.trim();
    if (!prompt) return;
    setAiTestLoading(true);
    setAiTestResult(null);
    try {
      const res = await adminFetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiTestResult({ ok: false, text: data.error || 'Gagal menguji Neara AI.' });
      } else {
        setAiTestResult({
          ok: true,
          text: data.reply,
          meta: `${data.displayName} · ${data.model} · ${data.latencyMs} ms`,
        });
      }
      await onRefreshState();
    } catch (err) {
      setAiTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Koneksi ke server gagal.',
      });
    } finally {
      setAiTestLoading(false);
    }
  };

  const formatShortTime = (iso: string | null) => {
    if (!iso) return 'Belum pernah';
    try {
      return new Date(iso).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const toggleRows: Array<{
    key: 'autoRead' | 'autoReplyFaq' | 'handleSelfMessages' | 'antiSpam';
    title: string;
    desc: string;
    waCmd: string;
    active: boolean;
    extraLink?: { label: string; onClick: () => void };
  }> = [
    {
      key: 'autoRead',
      title: 'Auto-Read Pesan Masuk',
      desc: 'Centang biru otomatis setiap ada pesan baru yang diterima bot.',
      waCmd: `${botSettings.prefix}autoread on|off`,
      active: botSettings.autoRead !== false,
    },
    {
      key: 'autoReplyFaq',
      title: 'Auto-Reply FAQ CS',
      desc: 'Menjawab otomatis pertanyaan umum pelanggan tanpa prefix command.',
      waCmd: `${botSettings.prefix}autoreply on|off`,
      active: botSettings.autoReplyFaq !== false,
      extraLink: {
        label: `Kelola ${activeFaqCount} rule`,
        onClick: () => onTabChange('autoreply'),
      },
    },
    {
      key: 'handleSelfMessages',
      title: 'Respon Pesan Sendiri (fromMe)',
      desc: 'Izinkan bot mengeksekusi command saat diketik langsung dari akun bot.',
      waCmd: `${botSettings.prefix}handleself on|off`,
      active: botSettings.handleSelfMessages !== false,
    },
    {
      key: 'antiSpam',
      title: 'Proteksi Anti-Spam',
      desc: 'Batasi kecepatan perintah beruntun dari pengguna biasa (owner dikecualikan).',
      waCmd: 'Terhubung real-time',
      active: botSettings.antiSpam !== false,
    },
  ];

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof SlidersHorizontal; count?: string }> = [
    { id: 'general', label: 'Umum & Otomatisasi', icon: SlidersHorizontal },
    { id: 'autoreply', label: 'Auto-Reply & FAQ', icon: MessageSquareText, count: `${activeFaqCount}/${faqRules.length}` },
    { id: 'ai', label: `${liveAi.displayName || 'Neara'} AI`, icon: Sparkles },
    { id: 'appearance', label: 'Tampilan & Stiker', icon: Palette },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Pengaturan Bot
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
            Atur perilaku WhatsApp, kelola keyword balasan otomatis, persona AI, dan tampilan dashboard dalam satu tempat.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshState}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Sinkron Sekarang
        </button>
      </section>

      {/* Segmented Sub-Tab Navigation */}
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/65 dark:bg-slate-800/80 rounded-xl min-w-max">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#11191D] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#0F766E] dark:text-[#2DD4BF]' : ''}`} />
                <span>{tab.label}</span>
                {tab.count && (
                  <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: General & Automation */}
      {activeTab === 'general' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-panel-in">
          <section className="lg:col-span-7 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Kontrol Utama &amp; Otomatisasi
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Perubahan langsung aktif di WhatsApp tanpa perlu restart server.
              </p>
            </div>

            {/* Mode Bot */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Mode Bot</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Public (semua pengguna) atau Self (khusus owner). WA:{' '}
                  <span className="font-mono">{botSettings.prefix}botmode</span>
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['public', 'self'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateSettings({ mode: m })}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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

            {/* Prefix */}
            <form
              onSubmit={handleSavePrefix}
              className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800"
            >
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Prefix Perintah
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Pilih cepat atau isi 1–2 karakter. WA:{' '}
                  <span className="font-mono">{botSettings.prefix}setprefix</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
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
                <input
                  type="text"
                  maxLength={2}
                  value={customPrefix}
                  onChange={(e) => setCustomPrefix(e.target.value)}
                  className="w-14 px-2 py-1.5 text-center text-xs font-mono bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
                  aria-label="Prefix kustom"
                />
                <button
                  type="submit"
                  disabled={saving || !customPrefix.trim()}
                  className="px-3.5 py-1.5 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Simpan
                </button>
              </div>
            </form>

            {/* Panel Pairing Number */}
            <form
              onSubmit={handleSavePairingNumber}
              className="flex flex-col gap-3 pb-4 border-b border-slate-100 dark:border-slate-800"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Nomor Pairing Panel WhatsApp
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Otomatis memakai nomor Owner (<span className="font-mono">{state.identity.owner.number}</span>)
                    jika dikosongkan.
                  </p>
                </div>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {botSettings.pairingNumber?.trim()
                    ? `Kustom: ${botSettings.pairingNumber.trim()}`
                    : `Otomatis Owner: ${state.identity.owner.number}`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="tel"
                  value={pairingNumberInput}
                  onChange={(e) => setPairingNumberInput(e.target.value)}
                  placeholder={`${state.identity.owner.number} (Otomatis Owner)`}
                  className="flex-1 min-w-[200px] px-3 py-1.5 text-xs font-mono bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
                  aria-label="Nomor pairing panel WhatsApp"
                />
                {botSettings.pairingNumber?.trim() && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setPairingNumberInput('');
                      setSaving(true);
                      try {
                        await onUpdateSettings({ pairingNumber: '' });
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    Pakai Owner
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1.5 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Simpan
                </button>
              </div>
            </form>

            {/* Real-time Feature Toggles */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {toggleRows.map((row) => (
                <div key={row.key} className="py-4 first:pt-0 last:pb-0 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      {row.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {row.desc} <span className="font-mono opacity-80">({row.waCmd})</span>
                      {row.extraLink && (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={row.extraLink.onClick}
                            className="font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:underline cursor-pointer"
                          >
                            {row.extraLink.label}
                          </button>
                        </>
                      )}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={row.active}
                    onChange={() => onUpdateSettings({ [row.key]: !row.active })}
                    label={row.title}
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Group Welcome Message */}
          <form
            onSubmit={handleSaveWelcome}
            className="lg:col-span-5 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Pesan Sambutan Grup
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Gunakan variabel <span className="font-mono">{'{user}'}</span> dan{' '}
                <span className="font-mono">{'{group}'}</span> untuk personalisasi otomatis.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['{user}', '{group}'].map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() => setWelcomeMsg((prev) => (prev ? `${prev} ${token}` : token))}
                  className="px-2.5 py-1 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0F766E] dark:hover:border-[#2DD4BF] hover:text-[#0F766E] dark:hover:text-[#2DD4BF] transition-colors cursor-pointer"
                >
                  + {token}
                </button>
              ))}
            </div>
            <textarea
              rows={4}
              value={welcomeMsg}
              onChange={(e) => setWelcomeMsg(e.target.value)}
              placeholder="Selamat datang {user} di {group}!"
              className="w-full p-3.5 text-sm leading-relaxed bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Pesan Welcome
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tab 2: Auto-Reply & FAQ Manager */}
      {activeTab === 'autoreply' && (
        <AutoReplyManager
          rules={faqRules}
          globalEnabled={botSettings.autoReplyFaq !== false}
          prefix={botSettings.prefix}
          onToggleGlobal={() => onUpdateSettings({ autoReplyFaq: !(botSettings.autoReplyFaq !== false) })}
          onCreateRule={onCreateFaq}
          onUpdateRule={onUpdateFaq}
          onDeleteRule={onDeleteFaq}
        />
      )}

      {/* Tab 3: Neara AI Settings */}
      {activeTab === 'ai' && (
        <form
          onSubmit={handleSaveAi}
          className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 max-w-4xl animate-panel-in"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Pengaturan {liveAi.displayName || 'Neara'} AI
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Menggunakan mesin Gemini server-side dengan identitas resmi{' '}
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {liveAi.displayName || 'Neara'}
                </span>
                . Perintah WA: <span className="font-mono">{botSettings.prefix}ai</span>
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {liveAi.enabled ? 'Aktif' : 'Nonaktif'}
              </span>
              <ToggleSwitch
                checked={liveAi.enabled}
                onChange={() =>
                  onUpdateSettings({
                    ai: { ...liveAi, enabled: !liveAi.enabled },
                  })
                }
                label="Aktifkan Neara AI"
              />
            </div>
          </div>

          {/* Live AI Status Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border-y border-slate-100 dark:border-slate-800 py-4 gap-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Status Server</p>
              <p className="font-display text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                {state.summary.aiConfigured ? 'Siap' : 'Perlu Kunci'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Total Pertanyaan</p>
              <p className="font-display text-base font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {liveAi.totalRequests || 0} kali
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Respons Terakhir</p>
              <p className="font-mono text-sm font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {liveAi.lastLatencyMs != null ? `${liveAi.lastLatencyMs} ms` : '-'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Update Terakhir</p>
              <p className="text-sm font-medium text-slate-900 dark:text-white mt-1 truncate">
                {formatShortTime(liveAi.updatedAt || liveAi.lastUsedAt)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Nama Identitas AI
              </label>
              <input
                value={aiDisplayName}
                onChange={(e) => setAiDisplayName(e.target.value)}
                maxLength={32}
                placeholder="Neara"
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Model Gemini
              </label>
              <select
                value={aiModel}
                onChange={(e) => {
                  const next = e.target.value as AiSettings['model'];
                  setAiModel(next);
                  if (next === 'gemini-4-hydrogen' && aiThinking === 'minimal') {
                    setAiThinking('low');
                  }
                }}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {MODEL_OPTIONS.find((o) => o.value === aiModel)?.desc}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Kedalaman Berpikir
              </label>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['minimal', 'low', 'medium', 'high'] as const).map((lvl) => {
                  const disabled = lvl === 'minimal' && aiModel === 'gemini-4-hydrogen';
                  return (
                    <button
                      key={lvl}
                      type="button"
                      disabled={disabled}
                      onClick={() => setAiThinking(lvl)}
                      className={`flex-1 px-2 py-1.5 text-xs font-medium capitalize rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        aiThinking === lvl
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Gaya Bicara Neara
              </label>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {PERSONA_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => handleSelectPersona(preset)}
                    className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      aiPreset === preset.key
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Instruksi Persona (mengatasnamakan {aiDisplayName.trim() || 'Neara'})
            </label>
            <textarea
              rows={3}
              value={aiInstruction}
              onChange={(e) => {
                setAiInstruction(e.target.value);
                setAiPreset('custom');
              }}
              className="w-full p-3.5 text-sm leading-relaxed bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={aiSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {aiSaving ? 'Menyimpan...' : `Simpan Pengaturan ${aiDisplayName.trim() || 'Neara'} AI`}
            </button>
          </div>

          {/* Quick Live AI Test */}
          <div className="pt-5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Uji Cepat {liveAi.displayName || 'Neara'} AI
            </p>
            <div className="flex gap-2">
              <input
                value={aiTestPrompt}
                onChange={(e) => setAiTestPrompt(e.target.value)}
                placeholder="Tulis pertanyaan uji..."
                className="flex-1 px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
              <button
                type="button"
                onClick={handleTestAi}
                disabled={aiTestLoading || !aiTestPrompt.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#0F766E]/35 dark:border-[#2DD4BF]/35 bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] hover:bg-[#0F766E]/15 dark:hover:bg-[#14B8A6]/25 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {aiTestLoading ? 'Menguji...' : 'Uji'}
              </button>
            </div>
            {aiTestResult && (
              <div
                className={`p-3.5 rounded-lg border text-xs leading-relaxed whitespace-pre-wrap ${
                  aiTestResult.ok
                    ? 'bg-[#F3FAF8] dark:bg-[#0B1114] border-[#0F766E]/25 dark:border-[#2DD4BF]/25 text-slate-800 dark:text-slate-200'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
                }`}
              >
                {aiTestResult.text}
                {aiTestResult.meta && (
                  <p className="mt-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {aiTestResult.meta}
                  </p>
                )}
              </div>
            )}
          </div>
        </form>
      )}

      {/* Tab 4: Theme & Sticker EXIF */}
      {activeTab === 'appearance' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-panel-in">
          {/* Theme Mode Card */}
          <section className="lg:col-span-5 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Tema Dashboard
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tersimpan otomatis di browser Anda.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onToggleDarkMode(false)}
                className={`flex items-center justify-center gap-2 px-4 py-3.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                  !darkMode
                    ? 'border-[#0F766E] bg-[#0F766E]/8 text-[#0F766E]'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Sun className="w-4 h-4" />
                Mode Terang
              </button>
              <button
                type="button"
                onClick={() => onToggleDarkMode(true)}
                className={`flex items-center justify-center gap-2 px-4 py-3.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                  darkMode
                    ? 'border-[#14B8A6] bg-[#14B8A6]/15 text-[#2DD4BF]'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Moon className="w-4 h-4" />
                Mode Gelap
              </button>
            </div>
          </section>

          {/* Sticker EXIF Card */}
          <form
            onSubmit={handleSaveExif}
            className="lg:col-span-7 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Watermark EXIF Stiker Default
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Berlaku untuk <span className="font-mono">.sticker</span>,{' '}
                <span className="font-mono">.brat</span>, dan{' '}
                <span className="font-mono">.bratvid</span>. WA:{' '}
                <span className="font-mono">{botSettings.prefix}setexif</span>
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Packname (kiri)
                </label>
                <input
                  required
                  value={packname}
                  onChange={(e) => setPackname(e.target.value)}
                  placeholder="Sticker By"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Author (kanan)
                </label>
                <input
                  required
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="Neara Bot"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>
            </div>

            <div className="px-4 py-3 rounded-lg bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Pratinjau Metadata WhatsApp</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                {packname || 'Sticker By'} • {author || 'Neara Bot'}
              </span>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving || !packname.trim() || !author.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan EXIF Stiker
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
