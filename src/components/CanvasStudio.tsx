import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Camera,
  CreditCard,
  UserCircle2,
  ShieldCheck,
  Upload,
  Trash2,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  Download,
  Copy,
  Check,
  Play,
  SlidersHorizontal,
  Loader2,
  ImagePlus,
  Layers,
  ChevronDown,
  ChevronUp,
  Mail,
} from 'lucide-react';
import type { BotState } from '../types';
import { InteractiveCropPad } from './InteractiveCropPad';
import { adminFetch } from '../lib/adminFetch';
import { downloadFile } from '../lib/download';

type StudioMode = 'booth' | 'testcard' | 'profile' | 'booth_syarat' | 'confess';
type BoothStyleKey = 'salpriadi' | 'alkateri' | 'rumahsakit' | 'hindia';
type AuraRoleKey = 'owner' | 'admin' | 'premium' | 'user' | 'bot';
type EventTypeKey = 'welcome' | 'leave' | 'promote' | 'demote' | 'bot';

interface PhotoTransform {
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotate: number;
  flipX: boolean;
  brightness: number;
  saturation: number;
  blur: number | null; // null = auto per style
}

interface RenderResult {
  mode: StudioMode;
  previewUrl: string;
  downloadUrl: string;
  mimeType: string;
  fileName: string;
  size: number;
  width: number;
  height: number;
  command: string;
}

interface CanvasStudioProps {
  state: BotState;
  onRunCommand: (command: string) => void;
}

const DEFAULT_TRANSFORM: PhotoTransform = {
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  rotate: 0,
  flipX: false,
  brightness: 1,
  saturation: 1,
  blur: null,
};

const BOOTH_STYLES_META: Array<{
  key: BoothStyleKey;
  label: string;
  subtitle: string;
  swatchA: string;
  swatchB: string;
}> = [
  {
    key: 'salpriadi',
    label: 'Sal Priadi',
    subtitle: 'Foto Kita Blur',
    swatchA: '#1A161C',
    swatchB: '#F2ECE1',
  },
  {
    key: 'alkateri',
    label: 'Alkateri',
    subtitle: 'kontemplasi',
    swatchA: '#064A5E',
    swatchB: '#35CBF0',
  },
  {
    key: 'rumahsakit',
    label: 'rumahsakit',
    subtitle: 'bunuh bunuhlah aku',
    swatchA: '#29084D',
    swatchB: '#F2FF3A',
  },
  {
    key: 'hindia',
    label: 'Hindia',
    subtitle: 'Menari dengan Bayangan',
    swatchA: '#1F2227',
    swatchB: '#D8DCE2',
  },
];

const AURA_META: Array<{ key: AuraRoleKey; label: string; dot: string }> = [
  { key: 'owner', label: 'Owner', dot: 'bg-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.8)]' },
  { key: 'admin', label: 'Admin', dot: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]' },
  { key: 'premium', label: 'Premium', dot: 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]' },
  { key: 'user', label: 'Member', dot: 'bg-slate-300 shadow-[0_0_8px_rgba(226,232,240,0.8)]' },
  { key: 'bot', label: 'Bot', dot: 'bg-gradient-to-tr from-rose-500 to-purple-500 shadow-[0_0_8px_rgba(244,63,94,0.75)]' },
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('Gagal membaca file gambar.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

function optimizeImageDataUrl(rawDataUrl: string, maxDim = 1400): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxSide = Math.max(img.width, img.height);
      if (maxSide <= maxDim) {
        resolve(rawDataUrl);
        return;
      }
      const scale = maxDim / maxSide;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.92));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function CanvasStudio({ state, onRunCommand }: CanvasStudioProps) {
  const [mode, setMode] = useState<StudioMode>('booth');

  // Booth state
  const [boothStyle, setBoothStyle] = useState<BoothStyleKey>('salpriadi');
  const [slots, setSlots] = useState<number>(4);
  const [stripMode, setStripMode] = useState<'single' | '2strip'>('2strip');
  const [format, setFormat] = useState<'png' | 'pdf'>('png');
  const [caption, setCaption] = useState<string>('@nearahost.id');
  const [photos, setPhotos] = useState<Array<string | null>>([null, null, null, null]);
  const [transforms, setTransforms] = useState<PhotoTransform[]>([
    { ...DEFAULT_TRANSFORM },
    { ...DEFAULT_TRANSFORM },
    { ...DEFAULT_TRANSFORM },
    { ...DEFAULT_TRANSFORM },
  ]);
  const [activeSlot, setActiveSlot] = useState<number>(0);

  // Event card state
  const [eventType, setEventType] = useState<EventTypeKey>('welcome');
  const [eventAura, setEventAura] = useState<AuraRoleKey>('admin');
  const [eventName, setEventName] = useState<string>('Nadia Putri');
  const [eventTag, setEventTag] = useState<string>('6285711223344');
  const [eventGroup, setEventGroup] = useState<string>('Komunitas Neara Bot');
  const [eventHeadline, setEventHeadline] = useState<string>('');
  const [eventSubtitle, setEventSubtitle] = useState<string>('');
  const [eventAvatar, setEventAvatar] = useState<string | null>(null);

  // Profile card state
  const [profAura, setProfAura] = useState<AuraRoleKey>('owner');
  const [profName, setProfName] = useState<string>(state.identity.owner.name);
  const [profNumber, setProfNumber] = useState<string>(state.identity.owner.number);
  const [profBio, setProfBio] = useState<string>('Dekat Meski Jauh — Neara Bot');
  const [profLevel, setProfLevel] = useState<number>(12);
  const [profXp, setProfXp] = useState<number>(140);
  const [profBalance, setProfBalance] = useState<string>('Rp250.000');
  const [profCommands, setProfCommands] = useState<number>(48);
  const [profWins, setProfWins] = useState<number>(9);
  const [profPromo, setProfPromo] = useState<boolean>(true);
  const [profAvatar, setProfAvatar] = useState<string | null>(null);

  // Booth syarat state
  const [syaratName, setSyaratName] = useState<string>('Budi Santoso');
  const [syaratOwnerIg, setSyaratOwnerIg] = useState<string>('@bukhrrhndi');
  const [syaratBotIg, setSyaratBotIg] = useState<string>('@nearahost.id');

  // Confess / Menfess card state
  const [confessKind, setConfessKind] = useState<'confess' | 'menfess'>('confess');
  const [confessMaxMessages, setConfessMaxMessages] = useState<25 | 90 | 9999999999999>(25);

  // Render state
  const [rendering, setRendering] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RenderResult | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [showToneControls, setShowToneControls] = useState<boolean>(false);
  const reqIdRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  const singleFileInputRef = useRef<HTMLInputElement>(null);
  const multiFileInputRef = useRef<HTMLInputElement>(null);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activeSlot >= slots) {
      setActiveSlot(Math.max(0, slots - 1));
    }
  }, [slots, activeSlot]);

  const buildPayload = useCallback(() => {
    if (mode === 'booth') {
      return {
        mode: 'booth',
        style: boothStyle,
        slots,
        stripMode,
        format,
        caption,
        photos: photos.slice(0, slots),
        photoTransforms: transforms.slice(0, slots),
      };
    }
    if (mode === 'testcard') {
      return {
        mode: 'testcard',
        eventType,
        auraRole: eventAura,
        userName: eventName,
        userTag: eventTag,
        groupName: eventGroup,
        headline: eventHeadline,
        subtitle: eventSubtitle,
        avatarDataUrl: eventAvatar,
      };
    }
    if (mode === 'profile') {
      return {
        mode: 'profile',
        auraRole: profAura,
        name: profName,
        number: profNumber,
        bio: profBio,
        level: profLevel,
        xp: profXp,
        balanceText: profBalance,
        commandCount: profCommands,
        gameWins: profWins,
        promoOptIn: profPromo,
        avatarDataUrl: profAvatar,
      };
    }
    if (mode === 'confess') {
      return {
        mode: 'confess',
        kind: confessKind,
        maxMessages: confessMaxMessages,
      };
    }
    return {
      mode: 'booth_syarat',
      userName: syaratName,
      ownerIg: syaratOwnerIg,
      botIg: syaratBotIg,
    };
  }, [
    mode,
    boothStyle,
    slots,
    stripMode,
    format,
    caption,
    photos,
    transforms,
    eventType,
    eventAura,
    eventName,
    eventTag,
    eventGroup,
    eventHeadline,
    eventSubtitle,
    eventAvatar,
    profAura,
    profName,
    profNumber,
    profBio,
    profLevel,
    profXp,
    profBalance,
    profCommands,
    profWins,
    profPromo,
    profAvatar,
    syaratName,
    syaratOwnerIg,
    syaratBotIg,
    confessKind,
    confessMaxMessages,
  ]);

  const renderNow = useCallback(async () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const id = ++reqIdRef.current;
    const timeoutId = window.setTimeout(() => controller.abort(), 25000);

    setRendering(true);
    setError(null);
    try {
      const res = await adminFetch('/api/canvas/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal merender canvas.');
      if (id === reqIdRef.current) {
        setResult(json as RenderResult);
      }
    } catch (err) {
      if (controller.signal.aborted && id !== reqIdRef.current) {
        return;
      }
      if (id === reqIdRef.current) {
        const msg =
          controller.signal.aborted
            ? 'Waktu render habis. Silakan klik Render Ulang.'
            : err instanceof Error
              ? err.message
              : 'Gagal merender canvas.';
        setError(msg);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (id === reqIdRef.current) {
        setRendering(false);
      }
    }
  }, [buildPayload]);

  // Cancel any in-flight request on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Debounced live preview whenever settings or manual adjustments change
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void renderNow();
    }, 380);
    return () => window.clearTimeout(timer);
  }, [renderNow]);

  const handleDownload = async () => {
    if (!result || downloading) return;
    setDownloading(true);
    try {
      await downloadFile(result.downloadUrl, result.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunduh file.');
    } finally {
      setDownloading(false);
    }
  };

  const updateActiveTransform = (patch: Partial<PhotoTransform>) => {
    setTransforms((prev) =>
      prev.map((tf, idx) => (idx === activeSlot ? { ...tf, ...patch } : tf))
    );
  };

  const resetActiveTransform = () => {
    setTransforms((prev) =>
      prev.map((tf, idx) => (idx === activeSlot ? { ...DEFAULT_TRANSFORM } : tf))
    );
  };

  const resetAllTransforms = () => {
    setTransforms([
      { ...DEFAULT_TRANSFORM },
      { ...DEFAULT_TRANSFORM },
      { ...DEFAULT_TRANSFORM },
      { ...DEFAULT_TRANSFORM },
    ]);
  };

  const applyToneToAll = () => {
    const src = transforms[activeSlot];
    setTransforms((prev) =>
      prev.map((tf) => ({
        ...tf,
        brightness: src.brightness,
        saturation: src.saturation,
        blur: src.blur,
      }))
    );
  };

  const handleUploadSingleSlot = async (slotIdx: number, file: File | null) => {
    if (!file) return;
    try {
      const raw = await readFileAsDataUrl(file);
      const optimized = await optimizeImageDataUrl(raw);
      setPhotos((prev) => prev.map((p, idx) => (idx === slotIdx ? optimized : p)));
      setActiveSlot(slotIdx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah foto.');
    }
  };

  const handleUploadMulti = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    try {
      const picked = Array.from(fileList).slice(0, 4);
      const urls = await Promise.all(
        picked.map(async (f) => optimizeImageDataUrl(await readFileAsDataUrl(f)))
      );
      setPhotos((prev) => {
        const next = [...prev];
        urls.forEach((url, idx) => {
          next[idx] = url;
        });
        return next;
      });
      if (urls.length > slots) setSlots(Math.min(4, urls.length));
      setActiveSlot(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah foto.');
    }
  };

  const handleAvatarUpload = async (file: File | null, target: 'event' | 'profile') => {
    if (!file) return;
    try {
      const raw = await readFileAsDataUrl(file);
      const optimized = await optimizeImageDataUrl(raw, 800);
      if (target === 'event') setEventAvatar(optimized);
      else setProfAvatar(optimized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah foto profil.');
    }
  };

  const handleCopyCommand = async () => {
    if (!result?.command) return;
    try {
      await navigator.clipboard.writeText(result.command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeTransform = transforms[activeSlot] || DEFAULT_TRANSFORM;
  const activePhoto = photos[activeSlot] || null;

  // Match slot aspect ratio exactly with boothRenderer.js
  const isTwoStrip = stripMode === '2strip';
  const stripW = isTwoStrip ? 392 : 472;
  const padX =
    boothStyle === 'salpriadi'
      ? isTwoStrip
        ? 40
        : 48
      : boothStyle === 'rumahsakit'
        ? isTwoStrip
          ? 38
          : 46
        : isTwoStrip
          ? 34
          : 42;
  const slotW = stripW - padX * 2;
  const slotH =
    slots === 1
      ? Math.round(slotW * 1.16)
      : slots === 2
        ? Math.round(slotW * 0.78)
        : slots === 3
          ? Math.round(slotW * 0.7)
          : Math.round(slotW * 0.64);
  const slotAspectRatio = slotW / slotH;

  const stylePreviewFilter =
    boothStyle === 'hindia'
      ? 'grayscale(1) contrast(1.12)'
      : boothStyle === 'salpriadi'
        ? 'sepia(0.12)'
        : boothStyle === 'rumahsakit'
          ? 'contrast(1.06)'
          : '';

  const modeTabs: Array<{ id: StudioMode; label: string; icon: typeof Camera }> = [
    { id: 'booth', label: 'Photobooth', icon: Camera },
    { id: 'confess', label: 'Confess', icon: Mail },
    { id: 'testcard', label: 'Event Card', icon: CreditCard },
    { id: 'profile', label: 'Profil', icon: UserCircle2 },
    { id: 'booth_syarat', label: 'Syarat IG', icon: ShieldCheck },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Panel: Mode Switcher + Controls + Manual Editor */}
      <section className="xl:col-span-5 space-y-4">
        {/* Mode Tabs */}
        <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-1.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1">
          {modeTabs.map((t) => {
            const Icon = t.icon;
            const active = mode === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setMode(t.id)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0F766E] text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* PHOTOBOOTH CONTROLS */}
        {mode === 'booth' && (
          <>
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
                  Konfigurasi Frame Booth
                </h3>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {slots} slot · {stripMode === '2strip' ? '2 strip' : 'single'}
                </span>
              </div>

              {/* Style Picker */}
              <div className="grid grid-cols-2 gap-2">
                {BOOTH_STYLES_META.map((st) => {
                  const active = boothStyle === st.key;
                  return (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => setBoothStyle(st.key)}
                      className={`text-left px-3 py-2.5 rounded-lg border transition-all cursor-pointer ${
                        active
                          ? 'border-[#0F766E] dark:border-[#2DD4BF] bg-[#0F766E]/5 dark:bg-[#14B8A6]/15'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-4 h-4 rounded-sm shrink-0 border border-slate-300/60 dark:border-slate-600"
                          style={{
                            background: `linear-gradient(135deg, ${st.swatchA} 50%, ${st.swatchB} 50%)`,
                          }}
                        />
                        <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {st.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[10.5px] italic text-slate-500 dark:text-slate-400 truncate">
                        {st.subtitle}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Slots / Strip / Format */}
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Jumlah Foto
                  </label>
                  <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setSlots(n)}
                        className={`py-1 text-xs font-semibold rounded-md cursor-pointer ${
                          slots === n
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Susunan Strip
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                    {(['single', '2strip'] as const).map((sm) => (
                      <button
                        key={sm}
                        type="button"
                        onClick={() => setStripMode(sm)}
                        className={`py-1 text-xs font-medium rounded-md cursor-pointer ${
                          stripMode === sm
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {sm === 'single' ? '1' : '2'}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Format Unduh
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                    {(['png', 'pdf'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setFormat(fmt)}
                        className={`py-1 text-xs font-mono uppercase font-semibold rounded-md cursor-pointer ${
                          format === fmt
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {boothStyle === 'alkateri' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Caption Footer (Alkateri)
                  </label>
                  <input
                    type="text"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="@nearahost.id"
                    maxLength={28}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E]"
                  />
                </div>
              )}
            </div>

            {/* Photo Slots + Upload */}
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <ImagePlus className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
                  Foto Slot &amp; Edit Manual
                </h3>
                <button
                  type="button"
                  onClick={() => multiFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] border border-[#0F766E]/30 dark:border-[#2DD4BF]/35 rounded-lg bg-[#F3FAF8] dark:bg-[#14B8A6]/15 hover:bg-[#E6F4F1] dark:hover:bg-[#14B8A6]/25 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Pilih Sekaligus
                </button>
                <input
                  ref={multiFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadMulti(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={singleFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadSingleSlot(activeSlot, e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Slot Thumbnails */}
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: slots }).map((_, idx) => {
                  const thumb = photos[idx];
                  const selected = activeSlot === idx;
                  return (
                    <button
                      key={`slot-${idx}`}
                      type="button"
                      onClick={() => setActiveSlot(idx)}
                      className={`relative aspect-[4/3] rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                        selected
                          ? 'border-[#0F766E] dark:border-[#2DD4BF] ring-2 ring-[#0F766E]/20'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                      } bg-slate-100 dark:bg-slate-800/80 flex flex-col items-center justify-center`}
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={`Foto ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                          Demo {idx + 1}
                        </span>
                      )}
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 text-[9.5px] font-mono font-bold rounded bg-slate-900/75 text-white">
                        0{idx + 1}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Upload / Remove active slot */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => singleFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg hover:opacity-90 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {activePhoto ? `Ganti Foto 0${activeSlot + 1}` : `Unggah Foto 0${activeSlot + 1}`}
                  </button>
                  {activePhoto && (
                    <button
                      type="button"
                      onClick={() =>
                        setPhotos((prev) =>
                          prev.map((p, idx) => (idx === activeSlot ? null : p))
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/60 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={resetActiveTransform}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  title="Reset pengaturan slot aktif"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Slot
                </button>
              </div>

              {/* Interactive Drag / Pinch / Scroll Crop Pad */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Atur Posisi &amp; Zoom — Slot 0{activeSlot + 1}
                  </span>
                  {activeTransform.rotate !== 0 && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {activeTransform.rotate}°
                    </span>
                  )}
                </div>

                <InteractiveCropPad
                  src={activePhoto}
                  aspectRatio={slotAspectRatio}
                  isOval={boothStyle === 'salpriadi'}
                  stylePreviewFilter={stylePreviewFilter}
                  value={activeTransform}
                  onChange={updateActiveTransform}
                  onUploadClick={() => singleFileInputRef.current?.click()}
                  slotNumber={activeSlot + 1}
                />

                {/* One-tap Rotate / Flip / Reset Actions */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveTransform({ rotate: Math.max(-180, activeTransform.rotate - 90) })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> -90°
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveTransform({ rotate: Math.min(180, activeTransform.rotate + 90) })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCw className="w-3 h-3" /> +90°
                  </button>
                  <button
                    type="button"
                    onClick={() => updateActiveTransform({ flipX: !activeTransform.flipX })}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border rounded-md cursor-pointer ${
                      activeTransform.flipX
                        ? 'border-[#0F766E] dark:border-[#2DD4BF] bg-[#0F766E]/10 text-[#0F766E] dark:text-[#2DD4BF]'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <FlipHorizontal2 className="w-3 h-3" /> Flip
                  </button>
                  <button
                    type="button"
                    onClick={resetAllTransforms}
                    className="ml-auto px-2.5 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Reset Semua
                  </button>
                </div>

                {/* Collapsible Optional Tone & Blur Drawer */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowToneControls((prev) => !prev)}
                    className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/50 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />
                      Tone &amp; Blur (Opsional)
                    </span>
                    {showToneControls ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </button>

                  {showToneControls && (
                    <div className="p-3 space-y-3 bg-white dark:bg-[#11191D]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
                        <label className="space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400">
                            <span>Kecerahan</span>
                            <span className="font-mono tabular-nums">
                              {Math.round(activeTransform.brightness * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={1.6}
                            step={0.05}
                            value={activeTransform.brightness}
                            onChange={(e) =>
                              updateActiveTransform({ brightness: Number(e.target.value) })
                            }
                            className="w-full accent-[#0F766E]"
                          />
                        </label>

                        <label className="space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400">
                            <span>Saturasi</span>
                            <span className="font-mono tabular-nums">
                              {Math.round(activeTransform.saturation * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={2}
                            step={0.05}
                            value={activeTransform.saturation}
                            onChange={(e) =>
                              updateActiveTransform({ saturation: Number(e.target.value) })
                            }
                            className="w-full accent-[#0F766E]"
                          />
                        </label>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                          <span>Blur Foto</span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono tabular-nums">
                              {activeTransform.blur === null
                                ? 'Auto (style)'
                                : `${activeTransform.blur.toFixed(1)} px`}
                            </span>
                            {activeTransform.blur !== null && (
                              <button
                                type="button"
                                onClick={() => updateActiveTransform({ blur: null })}
                                className="text-[10.5px] text-[#0F766E] dark:text-[#2DD4BF] hover:underline cursor-pointer"
                              >
                                Auto
                              </button>
                            )}
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={8}
                          step={0.2}
                          value={activeTransform.blur ?? 0}
                          onChange={(e) => updateActiveTransform({ blur: Number(e.target.value) })}
                          className="w-full accent-[#0F766E]"
                        />
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={applyToneToAll}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#0F766E] dark:text-[#2DD4BF] border border-[#0F766E]/25 dark:border-[#2DD4BF]/30 rounded-md hover:bg-[#0F766E]/5 cursor-pointer"
                        >
                          Samakan Tone
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {/* EVENT CARD CONTROLS */}
        {mode === 'testcard' && (
          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Editor Kartu Event (.testcard)
            </h3>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Jenis Event
              </label>
              <div className="grid grid-cols-5 gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                {(['welcome', 'leave', 'promote', 'demote', 'bot'] as const).map((et) => (
                  <button
                    key={et}
                    type="button"
                    onClick={() => {
                      setEventType(et);
                      if (et === 'bot') setEventAura('bot');
                    }}
                    className={`py-1.5 text-[11px] font-medium capitalize rounded-md cursor-pointer ${
                      eventType === et
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {et}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Tema Aura Jabatan
              </label>
              <div className="flex flex-wrap gap-1.5">
                {AURA_META.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    onClick={() => setEventAura(a.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      eventAura === a.key
                        ? 'border-[#0F766E] dark:border-[#2DD4BF] bg-[#0F766E]/5 dark:bg-[#14B8A6]/15 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${a.dot}`} />
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Nama Pengguna
                </label>
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Tag / Nomor
                </label>
                <input
                  type="text"
                  value={eventTag}
                  onChange={(e) => setEventTag(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Nama Grup
              </label>
              <input
                type="text"
                value={eventGroup}
                onChange={(e) => setEventGroup(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Headline Kustom (opsional)
                </label>
                <input
                  type="text"
                  value={eventHeadline}
                  onChange={(e) => setEventHeadline(e.target.value)}
                  placeholder="Otomatis"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Subtitle Kustom (opsional)
                </label>
                <input
                  type="text"
                  value={eventSubtitle}
                  onChange={(e) => setEventSubtitle(e.target.value)}
                  placeholder="Otomatis"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                {eventAvatar ? 'Foto profil kustom aktif' : 'Mode Stickman Melambai (tanpa PP)'}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => avatarFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Unggah PP
                </button>
                {eventAvatar && (
                  <button
                    type="button"
                    onClick={() => setEventAvatar(null)}
                    className="px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/60 rounded-lg cursor-pointer"
                  >
                    Pakai Stickman
                  </button>
                )}
              </div>
              <input
                ref={avatarFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  void handleAvatarUpload(e.target.files?.[0] || null, 'event');
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}

        {/* PROFILE CARD CONTROLS */}
        {mode === 'profile' && (
          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Editor Kartu Profil (.profile / .me)
            </h3>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Aura &amp; Tema Role
              </label>
              <div className="flex flex-wrap gap-1.5">
                {AURA_META.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    onClick={() => setProfAura(a.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      profAura === a.key
                        ? 'border-[#0F766E] dark:border-[#2DD4BF] bg-[#0F766E]/5 dark:bg-[#14B8A6]/15 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${a.dot}`} />
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Nama
                </label>
                <input
                  type="text"
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Nomor
                </label>
                <input
                  type="text"
                  value={profNumber}
                  onChange={(e) => setProfNumber(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Bio
              </label>
              <input
                type="text"
                value={profBio}
                onChange={(e) => setProfBio(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Level
                </label>
                <input
                  type="number"
                  min={1}
                  value={profLevel}
                  onChange={(e) => setProfLevel(Number(e.target.value) || 1)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  XP
                </label>
                <input
                  type="number"
                  min={0}
                  value={profXp}
                  onChange={(e) => setProfXp(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Cmd
                </label>
                <input
                  type="number"
                  min={0}
                  value={profCommands}
                  onChange={(e) => setProfCommands(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Menang
                </label>
                <input
                  type="number"
                  min={0}
                  value={profWins}
                  onChange={(e) => setProfWins(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Saldo
                </label>
                <input
                  type="text"
                  value={profBalance}
                  onChange={(e) => setProfBalance(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profPromo}
                  onChange={(e) => setProfPromo(e.target.checked)}
                  className="accent-[#0F766E]"
                />
                Opt-in Promo Aktif
              </label>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                {profAvatar ? 'Foto profil kustom aktif' : 'Mode Stickman Melambai (tanpa PP)'}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => avatarFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Unggah PP
                </button>
                {profAvatar && (
                  <button
                    type="button"
                    onClick={() => setProfAvatar(null)}
                    className="px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/60 rounded-lg cursor-pointer"
                  >
                    Pakai Stickman
                  </button>
                )}
              </div>
              <input
                ref={avatarFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  void handleAvatarUpload(e.target.files?.[0] || null, 'profile');
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}

        {/* BOOTH SYARAT CONTROLS */}
        {mode === 'booth_syarat' && (
          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Preview Kartu Syarat Instagram (.booth syarat)
            </h3>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Sapaan Pengguna
              </label>
              <input
                type="text"
                value={syaratName}
                onChange={(e) => setSyaratName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  IG Owner
                </label>
                <input
                  type="text"
                  value={syaratOwnerIg}
                  onChange={(e) => setSyaratOwnerIg(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  IG Bot
                </label>
                <input
                  type="text"
                  value={syaratBotIg}
                  onChange={(e) => setSyaratBotIg(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>
        )}

        {/* CONFESS / MENFESS SAL PRIADI CONTROLS */}
        {mode === 'confess' && (
          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
              Kartu Sapaan Confess / Menfess
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Dikirim pertama kali ke penerima dengan gaya dual photostrip <span className="italic">Sal Priadi · Foto Kita Blur</span> tanpa membocorkan nomor, nama, maupun foto profil pengirim.
            </p>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Label Pesan
              </label>
              <div className="grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                {(['confess', 'menfess'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setConfessKind(k)}
                    className={`py-2 text-xs font-semibold capitalize rounded-md cursor-pointer transition-colors ${
                      confessKind === k
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Batas Kuota (Role Pengirim)
              </label>
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                {(
                  [
                    { label: 'User', limit: 25 },
                    { label: 'Premium', limit: 90 },
                    { label: 'Owner', limit: 9999999999999 },
                  ] as const
                ).map((tier) => (
                  <button
                    key={tier.limit}
                    type="button"
                    onClick={() => setConfessMaxMessages(tier.limit)}
                    className={`py-2 px-1 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                      confessMaxMessages === tier.limit
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tier.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex justify-between gap-2">
                <span>Batas pesan 2 arah</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">{confessMaxMessages} pesan</span>
              </div>
              <div className="flex justify-between">
                <span>Jeda anti-ratelimit</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">3.5 detik</span>
              </div>
              <div className="flex justify-between">
                <span>Mode balas 2 pihak</span>
                <span className="font-medium text-[#0F766E] dark:text-[#2DD4BF]">Tanpa command</span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Right Panel: Live Preview Stage */}
      <section className="xl:col-span-7 bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              Preview Langsung
              {rendering && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E] dark:text-[#2DD4BF]" />}
            </h3>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {result
                ? `${result.width}×${result.height}px · ${(result.size / 1024).toFixed(1)} KB · ${
                    result.mimeType === 'application/pdf' ? 'PDF (siap cetak)' : 'PNG'
                  }`
                : 'Menyiapkan hasil render...'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void renderNow()}
              disabled={rendering}
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              Render Ulang
            </button>
            {result && (
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0F766E] text-white hover:bg-[#0D5E58] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {downloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {downloading ? 'Mengunduh...' : `Unduh ${result.mimeType === 'application/pdf' ? 'PDF' : 'PNG'}`}
              </button>
            )}
          </div>
        </div>

        {/* Canvas Preview Area */}
        <div className="relative min-h-[460px] flex-1 flex items-center justify-center p-6 bg-[#EAEEF0] dark:bg-[#0A0F12]">
          {error && (
            <div className="px-4 py-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg max-w-md text-center space-y-2">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void renderNow()}
                className="inline-flex items-center px-3 py-1 text-[11px] font-medium rounded-md bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-950 cursor-pointer"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {!error && result && (
            <img
              key={result.previewUrl}
              src={result.previewUrl}
              alt={result.fileName}
              onError={() => setError('Preview gagal dimuat. Klik Render Ulang.')}
              className={`max-w-full max-h-[68vh] w-auto h-auto rounded-lg shadow-xl border border-slate-300/60 dark:border-slate-700/80 transition-opacity duration-150 ${
                rendering ? 'opacity-70' : 'opacity-100'
              }`}
            />
          )}

          {!error && !result && (
            <div className="flex flex-col items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-[#0F766E]" />
              <span>Merender preview canvas...</span>
            </div>
          )}
        </div>

        {/* Generated Command Footer */}
        {result && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1418] flex flex-wrap items-center justify-between gap-2">
            <code className="text-xs font-mono text-slate-700 dark:text-slate-200 truncate flex-1 min-w-0">
              {result.command}
            </code>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyCommand()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Disalin' : 'Salin'}
              </button>
              <button
                type="button"
                onClick={() => onRunCommand(result.command)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#0F766E]/30 dark:border-[#2DD4BF]/35 bg-[#F3FAF8] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] hover:bg-[#E6F4F1] dark:hover:bg-[#14B8A6]/25 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                Uji di Chat
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
