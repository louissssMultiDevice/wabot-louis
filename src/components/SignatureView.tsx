import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Sparkles,
  Brain,
  Mic,
  Link2,
  CreditCard,
  Plus,
  Trash2,
  Copy,
  ExternalLink,
  Download,
  Upload,
  CheckCircle2,
  Volume2,
  RefreshCw,
} from 'lucide-react';
import { adminFetch } from '../lib/adminFetch';
import { ToggleSwitch } from './ToggleSwitch';
import type { SignatureOverview, WebSessionRecord } from '../types';

interface SignatureViewProps {
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  onUpdateSettings: (patch: Record<string, unknown>) => Promise<void>;
}

export function SignatureView({ onNotify, onUpdateSettings }: SignatureViewProps) {
  const [data, setData] = useState<SignatureOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'overview' | 'memory' | 'sessions' | 'voice' | 'card'>('overview');

  // Memory state
  const [memContent, setMemContent] = useState('');
  const [memScope, setMemScope] = useState('user:6285800650661');
  const [memQuery, setMemQuery] = useState('');

  // Session state
  const [sessTitle, setSessTitle] = useState('');
  const [sessType, setSessType] = useState<'game:catur' | 'game:ulartangga' | 'game:ludo' | 'game:monopoli' | 'game:uno' | 'game:poker' | 'splitbill' | 'bracket' | 'collab'>('game:catur');

  // Voice lab state
  const [ttsText, setTtsText] = useState('Halo! Ini suara natural Neara yang siap menemani obrolan grup kamu.');
  const [ttsVoice, setTtsVoice] = useState('Kore');
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [sttLoading, setSttLoading] = useState(false);
  const [sttResult, setSttResult] = useState<{ transcript: string; bullets: string[]; cardDataUrl?: string } | null>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  // Signature card studio state
  const [cardVariant, setCardVariant] = useState('signature');
  const [cardTitle, setCardTitle] = useState('Neara Signature');
  const [cardSubtitle, setCardSubtitle] = useState('Dekat Meski Jauh');
  const [cardBody, setCardBody] = useState('Satu sistem desain visual seragam dengan nomor seri unik untuk seluruh output Neara.');
  const [cardQrUrl, setCardQrUrl] = useState('');
  const [cardPreview, setCardPreview] = useState<{ dataUrl: string; serialCode: string; fileName: string } | null>(null);
  const [cardBusy, setCardBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/signature/overview');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memuat Neara Signature.');
      setData(json);
      if (json.settings?.voicePersona) setTtsVoice(json.settings.voicePersona);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal memuat data.');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleSetting = async (key: 'ambientMode' | 'autoVnSummary', value: boolean) => {
    await onUpdateSettings({ [key]: value });
    setData((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, [key]: value } } : prev
    );
  };

  const handleVoiceChange = async (voice: string) => {
    setTtsVoice(voice);
    await onUpdateSettings({ voicePersona: voice });
    setData((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, voicePersona: voice } } : prev
    );
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memContent.trim()) return;
    try {
      const res = await adminFetch('/api/signature/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: memScope.trim() || 'user:6285800650661', content: memContent.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menambah memori.');
      setMemContent('');
      setData((prev) => (prev ? { ...prev, memories: json.memories } : prev));
      onNotify('ok', `Memori ${json.entry.id} tersimpan.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menyimpan memori.');
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      const res = await adminFetch(`/api/signature/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus memori.');
      setData((prev) => (prev ? { ...prev, memories: json.memories } : prev));
      onNotify('ok', `Memori ${id} dihapus.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menghapus.');
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const isGame = sessType.startsWith('game:');
      const payloadType = isGame ? 'game' : sessType;
      const gameType = isGame ? sessType.split(':')[1] : '';
      const res = await adminFetch('/api/signature/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: payloadType,
          gameType,
          title: sessTitle.trim() || (isGame ? `${gameType.toUpperCase()} Live` : `Sesi ${sessType.toUpperCase()}`),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membuat sesi live.');
      setSessTitle('');
      setData((prev) => (prev ? { ...prev, sessions: json.sessions } : prev));
      onNotify('ok', `Sesi ${json.session.id} siap dibuka!`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal membuat sesi.');
    }
  };

  const handleCloseSession = async (id: string) => {
    try {
      const res = await adminFetch(`/api/signature/sessions/${encodeURIComponent(id)}/close`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menutup sesi.');
      setData((prev) => (prev ? { ...prev, sessions: json.sessions } : prev));
      onNotify('ok', `Sesi ${id} ditutup.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menutup sesi.');
    }
  };

  const handleGenerateTts = async () => {
    if (!ttsText.trim()) return;
    setTtsLoading(true);
    setTtsAudioUrl(null);
    try {
      const res = await adminFetch('/api/signature/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: ttsText.trim(), voice: ttsVoice }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membuat suara.');
      setTtsAudioUrl(json.dataUrl);
      onNotify('ok', `Voice note (${json.voice}) siap diputar!`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal membuat TTS.');
    } finally {
      setTtsLoading(false);
    }
  };

  const handleUploadAudio = async (file: File) => {
    setSttLoading(true);
    setSttResult(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca file audio.'));
        reader.readAsDataURL(file);
      });
      const res = await adminFetch('/api/signature/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal meringkas audio.');
      setSttResult({ transcript: json.transcript, bullets: json.bullets || [], cardDataUrl: json.cardDataUrl });
      onNotify('ok', 'Voice note berhasil diringkas!');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal memproses audio.');
    } finally {
      setSttLoading(false);
    }
  };

  const handleRenderCard = async () => {
    setCardBusy(true);
    try {
      const res = await adminFetch('/api/signature/card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          variant: cardVariant,
          title: cardTitle,
          subtitle: cardSubtitle,
          body: cardBody,
          qrUrl: cardQrUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal merender kartu.');
      setCardPreview({ dataUrl: json.dataUrl, serialCode: json.serialCode, fileName: json.fileName });
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal merender kartu.');
    } finally {
      setCardBusy(false);
    }
  };

  useEffect(() => {
    if (tab === 'card' && !cardPreview && !cardBusy) {
      handleRenderCard();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const filteredMemories = (data?.memories || []).filter((m) => {
    const q = memQuery.trim().toLowerCase();
    if (!q) return true;
    return `${m.id} ${m.content} ${m.scope} ${m.authorName}`.toLowerCase().includes(q);
  });

  const tabs = [
    { id: 'overview', label: '5 Pilar', icon: Sparkles },
    { id: 'memory', label: 'Memory Vault', icon: Brain },
    { id: 'sessions', label: 'Live Sessions', icon: Link2 },
    { id: 'voice', label: 'Voice Lab', icon: Mic },
    { id: 'card', label: 'Signature Card', icon: CreditCard },
  ] as const;

  return (
    <div className="space-y-6 animate-panel-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Neara Signature Suite
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Zero-Command Ambient, Memori Jangka Panjang, Sesi Web Interaktif, Voice-First, dan Identitas Visual Paten.
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11191D] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Muat Ulang
        </button>
      </div>

      {/* Navigation tabs */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition ${
                active
                  ? 'bg-[#0F766E] border-[#0F766E] text-white'
                  : 'bg-white dark:bg-[#11191D] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && data && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider">Pilar 1</p>
                <h3 className="font-display font-semibold text-base mt-0.5">Zero-Command Ambient</h3>
              </div>
              <ToggleSwitch
                checked={data.settings.ambientMode}
                onChange={() => {
                  void handleToggleSetting('ambientMode', !data.settings.ambientMode);
                }}
                label="Aktifkan Zero-Command Ambient Mode"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Menangkap otomatis pesan <em>“ingat ya...”</em>, voice note, dan screenshot ber-konteks tanpa prefix titik.
            </p>
            <p className="font-mono text-[11px] text-slate-400">Command: .ambient on/off</p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider">Pilar 2</p>
                <h3 className="font-display font-semibold text-base mt-0.5">Voice-First Companion</h3>
              </div>
              <ToggleSwitch
                checked={data.settings.autoVnSummary}
                onChange={() => {
                  void handleToggleSetting('autoVnSummary', !data.settings.autoVnSummary);
                }}
                label="Aktifkan Auto-Ringkas Voice Note"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ringkas voice note panjang menjadi 3 poin inti dan balas pakai suara natural.
            </p>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">Suara Default:</span>
              <select
                value={ttsVoice}
                onChange={(e) => handleVoiceChange(e.target.value)}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs"
              >
                {data.voices.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-3">
            <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider">Pilar 3</p>
            <h3 className="font-display font-semibold text-base">Long-Term Memory</h3>
            <p className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
              {data.memories.length}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Catatan konteks terisolasi per user & grup yang otomatis disuntik ke <code>.ai</code> dan <code>.ngobrolvn</code>.
            </p>
            <button onClick={() => setTab('memory')} className="text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF] hover:underline">
              Kelola Memory Vault →
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-3">
            <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider">Pilar 4</p>
            <h3 className="font-display font-semibold text-base">Interactive Web Sessions</h3>
            <p className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
              {data.sessions.filter((s) => s.status === 'open').length}
              <span className="text-sm font-normal text-slate-400 ml-1">aktif</span>
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sesi live real-time (Split Bill, Bracket Turnamen, Papan Bareng) tersinkron ke WhatsApp.
            </p>
            <button onClick={() => setTab('sessions')} className="text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF] hover:underline">
              Buka & Buat Sesi →
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-3 md:col-span-2">
            <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider">Pilar 5</p>
            <h3 className="font-display font-semibold text-base">Identitas Visual Paten (“Neara Signature”)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Semua kartu output Signature (Memory Card, Auto-VN TL;DR, Tiket QR Live Session, Ambient Scan) memakai satu bahasa visual obsidian-teal dengan serial number unik <code>NRA-XXXX-YY</code>.
            </p>
            <button onClick={() => setTab('card')} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF] hover:underline">
              <CreditCard className="w-3.5 h-3.5" /> Buka Signature Card Studio →
            </button>
          </div>
        </div>
      )}

      {/* MEMORY VAULT */}
      {tab === 'memory' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddMemory}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-4 grid grid-cols-1 md:grid-cols-12 gap-3"
          >
            <input
              value={memScope}
              onChange={(e) => setMemScope(e.target.value)}
              placeholder="Scope (mis. user:62858... atau group:120363...@g.us)"
              className="md:col-span-4 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs font-mono"
            />
            <input
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder="Tulis fakta/preferensi yang ingin diingat Neara..."
              className="md:col-span-6 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-sm"
            />
            <button
              type="submit"
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold py-2"
            >
              <Plus className="w-4 h-4" /> Simpan
            </button>
          </form>

          <input
            value={memQuery}
            onChange={(e) => setMemQuery(e.target.value)}
            placeholder="Cari memori berdasarkan ID, isi, atau scope..."
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] text-xs"
          />

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredMemories.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-400">Belum ada memori tersimpan.</p>
            ) : (
              filteredMemories.map((m) => (
                <div key={m.id} className="p-4 flex items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#0F766E] dark:text-[#2DD4BF]">{m.id}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                        {m.scope}
                      </span>
                      <span className="text-[10px] text-slate-400">{m.source}</span>
                    </div>
                    <p className="text-sm text-slate-800 dark:text-slate-100">{m.content}</p>
                    <p className="text-[11px] text-slate-400">Oleh {m.authorName}</p>
                  </div>
                  <button
                    onClick={() => handleDeleteMemory(m.id)}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* LIVE SESSIONS */}
      {tab === 'sessions' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateSession}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-4 grid grid-cols-1 md:grid-cols-12 gap-3"
          >
            <select
              value={sessType}
              onChange={(e) => setSessType(e.target.value as typeof sessType)}
              className="md:col-span-3 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs font-medium"
            >
              <option value="game:catur">Game · Catur Live (Canvas)</option>
              <option value="game:ulartangga">Game · Ular Tangga Live</option>
              <option value="game:ludo">Game · Ludo Live</option>
              <option value="game:monopoli">Game · Monopoli Live</option>
              <option value="game:uno">Game · UNO Live</option>
              <option value="game:poker">Game · Poker Live</option>
              <option value="splitbill">Patungan Live (Split Bill)</option>
              <option value="bracket">Bracket Turnamen Live</option>
              <option value="collab">Papan Catatan Bareng</option>
            </select>
            <input
              value={sessTitle}
              onChange={(e) => setSessTitle(e.target.value)}
              placeholder="Judul sesi (mis. Duel Catur Malam / Futsal Cup)"
              className="md:col-span-6 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-sm"
            />
            <button
              type="submit"
              className="md:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold py-2"
            >
              <Plus className="w-4 h-4" /> Buat Sesi Live
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(data?.sessions || []).length === 0 ? (
              <div className="md:col-span-2 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-400">
                Belum ada sesi live. Buat di atas atau ketik <code>.sesi splitbill Judul</code> di WhatsApp.
              </div>
            ) : (
              (data?.sessions || []).map((s) => {
                const url = `${window.location.origin}/?session=${s.id}`;
                return (
                  <div
                    key={s.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#0F766E] dark:text-[#2DD4BF]">{s.id}</span>
                          <span className={`text-[10px] uppercase font-mono px-1.5 py-0.5 rounded ${
                            s.status === 'open'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                          }`}>
                            {s.status}
                          </span>
                        </div>
                        <h4 className="font-display font-semibold text-base truncate mt-0.5">{s.title}</h4>
                        <p className="text-[11px] text-slate-400 uppercase font-mono">
                          {s.type === 'game' ? `GAME · ${s.gameType || 'catur'}` : s.type} · Oleh {s.createdBy}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={`/?session=${s.id}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Buka Live
                      </a>
                      <button
                        onClick={() => navigator.clipboard?.writeText(url).then(() => onNotify('ok', 'Link sesi disalin!'))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-3.5 h-3.5" /> Salin Link
                      </button>
                      {s.status === 'open' && (
                        <button
                          onClick={() => handleCloseSession(s.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 text-xs hover:bg-rose-50 dark:hover:bg-rose-900/20"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Tutup
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* VOICE LAB */}
      {tab === 'voice' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
              <h3 className="font-display font-semibold text-base">Test Voice Note Natural (TTS)</h3>
            </div>
            <select
              value={ttsVoice}
              onChange={(e) => setTtsVoice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs"
            >
              {(data?.voices || ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).map((v) => (
                <option key={v} value={v}>Suara: {v}</option>
              ))}
            </select>
            <textarea
              rows={4}
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-sm"
            />
            <button
              onClick={handleGenerateTts}
              disabled={ttsLoading}
              className="w-full py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold disabled:opacity-60"
            >
              {ttsLoading ? 'Menyusun suara natural...' : 'Buat & Putar Voice Note'}
            </button>
            {ttsAudioUrl && <audio controls src={ttsAudioUrl} className="w-full" />}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
              <h3 className="font-display font-semibold text-base">Auto-Ringkas Voice Note (STT + TL;DR)</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload file audio (.mp3, .wav, .ogg, .m4a) untuk menguji transkrip otomatis + ringkasan 3 poin + kartu Signature.
            </p>
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUploadAudio(file);
              }}
            />
            <button
              onClick={() => audioInputRef.current?.click()}
              disabled={sttLoading}
              className="w-full py-6 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0F766E] text-sm text-slate-600 dark:text-slate-300 flex flex-col items-center gap-2"
            >
              <Upload className="w-5 h-5 text-[#0F766E] dark:text-[#2DD4BF]" />
              {sttLoading ? 'Mentranskrip & merangkum...' : 'Pilih File Voice Note (maks 10 MB)'}
            </button>
            {sttResult && (
              <div className="space-y-3 pt-2">
                {sttResult.cardDataUrl && (
                  <img src={sttResult.cardDataUrl} alt="Ringkasan VN Signature" className="w-full rounded-xl border border-slate-800" />
                )}
                <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-200 list-disc pl-4">
                  {sttResult.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
                <p className="text-[11px] text-slate-400 italic">“{sttResult.transcript}”</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SIGNATURE CARD STUDIO */}
      {tab === 'card' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] p-5 space-y-3">
            <h3 className="font-display font-semibold text-base">Konfigurasi Kartu Visual</h3>
            <select
              value={cardVariant}
              onChange={(e) => setCardVariant(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs"
            >
              <option value="signature">Signature Edition</option>
              <option value="vn_summary">Voice-First TL;DR (Waveform)</option>
              <option value="memory_card">Memory Vault Receipt</option>
              <option value="session_ticket">Live Session Ticket</option>
              <option value="ambient_insight">Ambient Auto-Scan</option>
            </select>
            <input
              value={cardTitle}
              onChange={(e) => setCardTitle(e.target.value)}
              placeholder="Judul utama"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-sm"
            />
            <input
              value={cardSubtitle}
              onChange={(e) => setCardSubtitle(e.target.value)}
              placeholder="Subjudul"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs font-mono"
            />
            <textarea
              rows={3}
              value={cardBody}
              onChange={(e) => setCardBody(e.target.value)}
              placeholder="Isi kartu"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-sm"
            />
            <input
              value={cardQrUrl}
              onChange={(e) => setCardQrUrl(e.target.value)}
              placeholder="Link QR opsional (mis. https://...)"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-xs font-mono"
            />
            <button
              onClick={handleRenderCard}
              disabled={cardBusy}
              className="w-full py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-semibold disabled:opacity-60"
            >
              {cardBusy ? 'Merender PNG...' : 'Render Signature Card'}
            </button>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#0B1114] p-4 flex flex-col items-center justify-center gap-4 min-h-[320px]">
            {cardPreview ? (
              <>
                <img
                  src={cardPreview.dataUrl}
                  alt={cardPreview.serialCode}
                  className="w-full rounded-xl shadow-2xl border border-slate-800"
                />
                <div className="w-full flex items-center justify-between text-xs text-slate-400">
                  <span className="font-mono text-[#2DD4BF]">{cardPreview.serialCode}</span>
                  <a
                    href={cardPreview.dataUrl}
                    download={cardPreview.fileName}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] text-white font-medium hover:bg-[#0D5E58]"
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh PNG
                  </a>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">Klik render untuk melihat preview kartu Signature.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
